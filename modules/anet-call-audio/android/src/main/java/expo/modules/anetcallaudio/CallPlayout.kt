package expo.modules.anetcallaudio

import android.media.AudioAttributes
import android.media.AudioFormat
import android.media.AudioTrack
import android.os.Build
import android.os.Handler
import android.os.HandlerThread
import java.util.ArrayDeque

// A foreground call owns this track and handler. All writes are nonblocking,
// so a flush never waits for previously queued speech to finish playing.
internal class CallPlayout(
  private val played: (Int) -> Unit,
  private val lost: () -> Unit
) {
  private data class Chunk(val seq: Int, val bytes: ByteArray, var offset: Int = 0)
  private data class Mark(val seq: Int, val endFrame: Long)
  private val chunks = ArrayDeque<Chunk>()
  private val marks = ArrayDeque<Mark>()
  private val track = createTrack()
  private val thread = HandlerThread("ANetCallOutput").apply { start() }
  private val handler = Handler(thread.looper)
  @Volatile private var closed = false
  private var written = 0L
  private var queued = 0
  private var pumping = false
  private val ticker = Runnable { pump() }

  private fun createTrack(): AudioTrack {
    val mask = AudioFormat.CHANNEL_OUT_MONO
    val encoding = AudioFormat.ENCODING_PCM_16BIT
    val size = AudioTrack.getMinBufferSize(24000, mask, encoding)
    check(size > 0)
    val out = AudioTrack.Builder()
      .setAudioAttributes(AudioAttributes.Builder().setUsage(AudioAttributes.USAGE_VOICE_COMMUNICATION)
        .setContentType(AudioAttributes.CONTENT_TYPE_SPEECH).build())
      .setAudioFormat(AudioFormat.Builder().setChannelMask(mask).setEncoding(encoding).setSampleRate(24000).build())
      .setBufferSizeInBytes(maxOf(size, 4800))
      .setTransferMode(AudioTrack.MODE_STREAM)
      .build()
    if (out.state != AudioTrack.STATE_INITIALIZED) {
      out.release()
      error("call_output_unavailable")
    }
    if (Build.VERSION.SDK_INT >= 31) runCatching { out.setStartThresholdInFrames(480) }
    return out
  }

  @Synchronized
  fun enqueue(seq: Int, bytes: ByteArray) {
    check(!closed && bytes.isNotEmpty() && bytes.size % 2 == 0 && bytes.size <= 196608)
    handler.post {
      if (!closed) {
        queued += bytes.size
        if (queued > 24000 * 2 * 30) { lost(); return@post }
        chunks.add(Chunk(seq, bytes))
        if (!pumping) pump()
      }
    }
  }

  private fun pump() {
    if (closed) return
    try {
      if (track.playState != AudioTrack.PLAYSTATE_PLAYING) track.play()
      while (chunks.isNotEmpty()) {
        val next = chunks.first
        val n = track.write(next.bytes, next.offset, next.bytes.size - next.offset, AudioTrack.WRITE_NON_BLOCKING)
        check(n >= 0)
        if (n == 0) break
        queued -= n
        written += n / 2
        next.offset += n
        if (next.offset == next.bytes.size) {
          chunks.removeFirst()
          marks.add(Mark(next.seq, written))
        }
      }
      val head = track.playbackHeadPosition.toLong() and 0xffffffffL
      while (marks.isNotEmpty() && head >= marks.first.endFrame) played(marks.removeFirst().seq)
      pumping = chunks.isNotEmpty() || marks.isNotEmpty()
      if (pumping) handler.postDelayed(ticker, 10L)
    } catch (_: Exception) {
      lost()
    }
  }

  @Synchronized
  fun clear(release: Boolean = false, ackPending: Boolean = false) {
    if (closed) return
    closed = release
    // Preserve FIFO enqueue callbacks until their sequence numbers are acknowledged.
    if (release) handler.removeCallbacksAndMessages(null)
    handler.post {
      handler.removeCallbacks(ticker)
      pumping = false
      if (ackPending) {
        marks.forEach { played(it.seq) }
        chunks.forEach { played(it.seq) }
      }
      chunks.clear()
      marks.clear()
      written = 0
      queued = 0
      runCatching { track.pause(); track.flush() }.onFailure { if (!release) lost() }
      if (release) {
        track.release()
        thread.quitSafely()
      }
    }
  }
}
