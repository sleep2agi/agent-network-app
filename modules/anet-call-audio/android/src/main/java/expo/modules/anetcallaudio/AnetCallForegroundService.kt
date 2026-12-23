package expo.modules.anetcallaudio

import android.Manifest
import android.app.*
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.content.pm.ServiceInfo
import android.net.wifi.WifiManager
import android.os.Build
import android.os.PowerManager
import android.os.IBinder
import androidx.core.app.NotificationCompat
import androidx.core.content.ContextCompat
import com.facebook.react.bridge.Arguments
import com.facebook.react.bridge.ReactContext
import com.facebook.react.jstasks.HeadlessJsTaskConfig
import com.facebook.react.jstasks.HeadlessJsTaskContext

// RN's HeadlessJsTaskService shares a process-wide wake lock and doesn't finish
// its tasks on destruction. Own this call's task id and locks explicitly.
class AnetCallForegroundService : Service() {
  class Lease(val id: String, val react: ReactContext, val ended: () -> Unit)
  companion object {
    private const val CHANNEL = "anet-voice-call"
    private const val NOTICE = 4201
    @Volatile private var desired: Lease? = null
    private var promoted: Lease? = null
    @Synchronized fun start(lease: Lease) {
      desired = lease
      try {
        ContextCompat.startForegroundService(lease.react, Intent(lease.react, AnetCallForegroundService::class.java).putExtra("id", lease.id))
      } catch (e: RuntimeException) { desired = null; throw e }
    }
    @Synchronized fun stop(lease: Lease) {
      if (desired !== lease) return
      desired = null
      // A pending start still owes Android a foreground notification. Its
      // onStartCommand will promote first and then observe the cancellation.
      if (promoted === lease) {
        promoted = null
        lease.react.stopService(Intent(lease.react, AnetCallForegroundService::class.java))
      }
    }
  }
  private var owner: Lease? = null
  private var task: Int? = null
  private var wake: PowerManager.WakeLock? = null
  private var wifi: WifiManager.WifiLock? = null
  override fun onBind(intent: Intent?): IBinder? = null

  override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
    val lease = desired
    try {
      if (Build.VERSION.SDK_INT >= 26) checkNotNull(getSystemService(NotificationManager::class.java)).createNotificationChannel(
        NotificationChannel(CHANNEL, "实时语音通话", NotificationManager.IMPORTANCE_LOW))
      val launch = checkNotNull(packageManager.getLaunchIntentForPackage(packageName))
      val notification = NotificationCompat.Builder(this, CHANNEL).setSmallIcon(applicationInfo.icon)
        .setContentTitle("ANet 实时语音通话中").setContentText("后台持续收发语音 · 点击返回通话")
        .setOngoing(true).setSilent(true).setCategory(NotificationCompat.CATEGORY_CALL)
        .setContentIntent(PendingIntent.getActivity(this, NOTICE, launch, PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE)).build()
      val mic = ContextCompat.checkSelfPermission(this, Manifest.permission.RECORD_AUDIO) == PackageManager.PERMISSION_GRANTED
      if (Build.VERSION.SDK_INT >= 29) {
        val type = ServiceInfo.FOREGROUND_SERVICE_TYPE_MEDIA_PLAYBACK or
          (if (Build.VERSION.SDK_INT >= 30 && mic && desired != null) ServiceInfo.FOREGROUND_SERVICE_TYPE_MICROPHONE else 0)
        startForeground(NOTICE, notification, type)
      } else startForeground(NOTICE, notification)
      synchronized(Companion) {
        if (lease == null || desired !== lease || intent?.getStringExtra("id") != lease.id) {
          if (desired == null) { release(); stopSelf(startId) }
          return START_NOT_STICKY
        }
        promoted = lease
      }
      if (lease == null || owner === lease) return START_NOT_STICKY
      release(removeNotification = false)
      owner = lease
      check(mic) // A revoked mic must also end capture.
      wake = checkNotNull(getSystemService(PowerManager::class.java)).newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "anet:voice-call-wake")
      wake?.acquire(4 * 60 * 60 * 1000L)
      val mode = if (Build.VERSION.SDK_INT >= 29) WifiManager.WIFI_MODE_FULL_LOW_LATENCY else WifiManager.WIFI_MODE_FULL_HIGH_PERF
      wifi = applicationContext.getSystemService(WifiManager::class.java)?.createWifiLock(mode, "anet:voice-call-wifi")
      wifi?.acquire()
      task = HeadlessJsTaskContext.getInstance(lease.react).startTask(HeadlessJsTaskConfig(
        "AnetVoiceCall", Arguments.createMap().apply { putString("id", lease.id) }, 0, true))
    } catch (e: RuntimeException) {
      release(); lease?.ended?.invoke(); stopSelf(startId)
    }
    return START_NOT_STICKY
  }

  private fun release(removeNotification: Boolean = true) {
    val lease = owner
    val id = task
    task = null; owner = null
    if (lease != null && id != null) HeadlessJsTaskContext.getInstance(lease.react).let { if (it.isTaskRunning(id)) it.finishTask(id) }
    wifi?.let { if (it.isHeld) it.release() }; wifi = null
    wake?.let { if (it.isHeld) it.release() }; wake = null
    if (removeNotification) stopForeground(STOP_FOREGROUND_REMOVE)
  }
  override fun onDestroy() {
    val lease = owner
    try { release() } finally {
      if (lease != null && desired === lease) lease.ended()
      super.onDestroy()
    }
  }
}
