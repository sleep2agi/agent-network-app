package expo.modules.anetcallaudio

import android.annotation.SuppressLint
import android.app.ActivityManager
import android.media.AudioAttributes
import android.media.AudioFocusRequest
import android.media.AudioManager
import android.os.Build
import expo.modules.kotlin.Promise
import android.media.AudioFormat
import android.media.AudioRecord
import android.media.MediaRecorder
import android.media.audiofx.AcousticEchoCanceler
import android.media.audiofx.AudioEffect
import android.media.audiofx.AutomaticGainControl
import android.media.audiofx.NoiseSuppressor
import android.util.Base64
import expo.modules.kotlin.functions.Queues
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import kotlin.concurrent.thread

// Each call owns its recorder and effect. Never change global audio mode or
// assume that requesting VOICE_COMMUNICATION actually enabled processing.
class AnetCallAudioModule : Module() {
  private class Capture(
    val id: String,
    val mic: AudioRecord,
    val aec: AcousticEchoCanceler?,
    val ns: NoiseSuppressor?,
    val agc: AutomaticGainControl?,
    val realtime: Boolean
  ) {
    var output: CallPlayout? = null
    var lease: AnetCallForegroundService.Lease? = null
    var abandonFocus: (() -> Unit)? = null
    val waiters = mutableListOf<Promise>()
    @Volatile var paused = false

    fun release() {
      runCatching { lease?.let { AnetCallForegroundService.stop(it) } }
      runCatching { abandonFocus?.invoke() }
      waiters.forEach { runCatching { it.resolve(null) } }; waiters.clear()
      output?.clear(release = true)
      runCatching { mic.stop() }
      runCatching { aec?.release() }
      runCatching { ns?.release() }
      runCatching { agc?.release() }
      mic.release()
    }
  }

  @Volatile private var active: Capture? = null

  override fun definition() = ModuleDefinition {
    Name("AnetCallAudio")
    Events("onCallSamples", "onCallEnded", "onCallPlayed", "onCallInterrupted")
    AsyncFunction("waitForCallEnd") { id: String, promise: Promise ->
      synchronized(this@AnetCallAudioModule) {
        val call = active
        if (call == null || call.id != id) promise.resolve(null) else call.waiters.add(promise)
        Unit
      }
    }
    AsyncFunction("start") { id: String -> start(id, false) }
    AsyncFunction("startRealtime") { id: String -> start(id, true) }
    AsyncFunction("playPcm") { id: String, seq: Int, data: String ->
      val call = active?.takeIf { it.id == id } ?: error("call_output_unavailable")
      if (call.paused) {
        sendEvent("onCallPlayed", mapOf("id" to id, "seq" to seq))
        return@AsyncFunction
      }
      val output = call.output ?: error("call_output_unavailable")
      output.enqueue(seq, Base64.decode(data, Base64.NO_WRAP))
    }.runOnQueue(Queues.MAIN)
    AsyncFunction("clearPcm") { id: String ->
      active?.takeIf { it.id == id }?.output?.clear()
      Unit
    }.runOnQueue(Queues.MAIN)
    AsyncFunction("stop") { id: String -> stop(id) }
    OnDestroy { stop(null) }
  }

  // JS has just obtained RECORD_AUDIO. A revoked permission still fails
  // closed. If the device rejects this source, let JS use its Expo recorder.
  @SuppressLint("MissingPermission")
  @Synchronized
  private fun start(id: String, realtime: Boolean): Map<String, Any> {
    check(active == null && id.isNotEmpty())
    val fallback = mapOf("unsupported" to true)
    val rate = 16000
    val channel = AudioFormat.CHANNEL_IN_MONO
    val format = AudioFormat.ENCODING_PCM_16BIT
    val min = AudioRecord.getMinBufferSize(rate, channel, format)
    if (min <= 0) return fallback
    val mic = try {
      AudioRecord(MediaRecorder.AudioSource.VOICE_COMMUNICATION, rate, channel, format, maxOf(min, 5120))
    } catch (_: IllegalArgumentException) {
      return fallback
    }
    if (mic.state != AudioRecord.STATE_INITIALIZED) {
      mic.release()
      return fallback
    }
    val aec = runCatching {
      if (AcousticEchoCanceler.isAvailable()) AcousticEchoCanceler.create(mic.audioSessionId) else null
    }.getOrNull()
    val ns = runCatching {
      if (NoiseSuppressor.isAvailable()) NoiseSuppressor.create(mic.audioSessionId) else null
    }.getOrNull()
    val agc = runCatching {
      if (AutomaticGainControl.isAvailable()) AutomaticGainControl.create(mic.audioSessionId) else null
    }.getOrNull()
    val call = Capture(id, mic, aec, ns, agc, realtime)
    val enabled = runCatching { aec?.setEnabled(true) == AudioEffect.SUCCESS }.getOrDefault(false)
    runCatching { ns?.setEnabled(true) }
    runCatching { agc?.setEnabled(true) }
    try {
      val ctx = checkNotNull(appContext.reactContext as? com.facebook.react.bridge.ReactContext)
      val activity = checkNotNull(appContext.currentActivity) { "call_requires_foreground" }
      val proc = ActivityManager.RunningAppProcessInfo().also { ActivityManager.getMyMemoryState(it) }
      check(!activity.isFinishing && !activity.isDestroyed &&
        proc.importance <= ActivityManager.RunningAppProcessInfo.IMPORTANCE_VISIBLE) { "call_requires_foreground" }
      if (realtime) {
        call.output = CallPlayout(
          { seq -> if (active === call) sendEvent("onCallPlayed", mapOf("id" to id, "seq" to seq)) },
          { finish(call, true) }
        )
      }
      mic.startRecording()
      check(mic.recordingState == AudioRecord.RECORDSTATE_RECORDING)
      active = call
      requestFocus(call, checkNotNull(ctx.getSystemService(AudioManager::class.java)))
      call.lease = AnetCallForegroundService.Lease(id, ctx) { finish(call, true) }
      AnetCallForegroundService.start(checkNotNull(call.lease))
      thread(name = "ANetCallMic") { read(call, enabled) }
      return mapOf("input" to (mic.routedDevice?.productName?.toString() ?: ""), "output" to "")
    } catch (error: Exception) {
      active = null
      call.release()
      if (error is IllegalStateException) return fallback
      throw error
    }
  }

  private fun read(call: Capture, enabled: Boolean) {
    val bytes = ByteArray(1280) // 40 ms, mono PCM16
    val mic = call.mic
    val aec = call.aec
    var firstDevice: Int? = null
    var changed = false
    try {
      while (active === call) {
        val n = mic.read(bytes, 0, bytes.size, AudioRecord.READ_BLOCKING)
        if (n <= 0 || active !== call) break
        if (call.paused) continue
        val device = mic.routedDevice?.id
        if (firstDevice == null) firstDevice = device
        if (device != firstDevice) changed = true
        // Standard calls play TTS via expo-audio / expo-speech on STREAM_MUSIC rather than
        // CallPlayout's VOICE_COMMUNICATION reference, so hardware AEC cannot cancel playback.
        val processed = call.realtime && enabled && !changed && device != null && aec != null &&
          runCatching { aec.hasControl() && aec.enabled }.getOrDefault(false)
        sendEvent("onCallSamples", mapOf(
          "id" to call.id, "pcm" to Base64.encodeToString(bytes, 0, n, Base64.NO_WRAP),
          "rate" to 16000, "echoCancellation" to processed
        ))
      }
    } catch (_: Exception) {
      // Recording can be interrupted by another app, a permission or a route change.
    } finally {
      finish(call, true)
    }
  }

  @Synchronized
  private fun stop(id: String?) {
    val call = active ?: return
    if (id == null || id == call.id) finish(call, id == null)
  }

  @Suppress("DEPRECATION")
  private fun requestFocus(call: Capture, manager: AudioManager) {
    val listener = AudioManager.OnAudioFocusChangeListener { change ->
      synchronized(this) {
        if (active !== call) return@OnAudioFocusChangeListener
        if (change == AudioManager.AUDIOFOCUS_LOSS) { finish(call, true); return@OnAudioFocusChangeListener }
        val paused = when (change) {
          AudioManager.AUDIOFOCUS_LOSS_TRANSIENT -> true
          AudioManager.AUDIOFOCUS_GAIN -> false
          else -> return@OnAudioFocusChangeListener
        }
        if (paused != call.paused) {
          call.paused = paused
          if (paused) call.output?.clear(ackPending = true)
          sendEvent("onCallInterrupted", mapOf("id" to call.id, "paused" to paused))
        }
      }
    }
    val result = if (Build.VERSION.SDK_INT >= 26) {
      val req = AudioFocusRequest.Builder(AudioManager.AUDIOFOCUS_GAIN)
        .setAudioAttributes(AudioAttributes.Builder().setUsage(AudioAttributes.USAGE_VOICE_COMMUNICATION)
          .setContentType(AudioAttributes.CONTENT_TYPE_SPEECH).build())
        .setWillPauseWhenDucked(false).setOnAudioFocusChangeListener(listener).build()
      call.abandonFocus = { manager.abandonAudioFocusRequest(req); Unit }
      manager.requestAudioFocus(req)
    } else {
      call.abandonFocus = { manager.abandonAudioFocus(listener); Unit }
      manager.requestAudioFocus(listener, AudioManager.STREAM_VOICE_CALL, AudioManager.AUDIOFOCUS_GAIN)
    }
    check(result == AudioManager.AUDIOFOCUS_REQUEST_GRANTED) { "call_focus_denied" }
  }

  @Synchronized
  private fun finish(call: Capture, notify: Boolean) {
    if (active !== call) return
    active = null
    call.release()
    if (notify) sendEvent("onCallEnded", mapOf("id" to call.id))
  }
}
