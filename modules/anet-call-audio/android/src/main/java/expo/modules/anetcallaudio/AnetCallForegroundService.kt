package expo.modules.anetcallaudio

import android.Manifest
import android.app.*
import android.content.BroadcastReceiver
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
import java.util.UUID
import com.facebook.react.bridge.Arguments
import com.facebook.react.bridge.ReactContext
import com.facebook.react.jstasks.HeadlessJsTaskConfig
import com.facebook.react.jstasks.HeadlessJsTaskContext

// An explicit broadcast never restarts a stopped service. A notification left
// behind by an earlier process or call cannot hang up a newer one.
class AnetCallHangupReceiver : BroadcastReceiver() {
  override fun onReceive(context: Context, intent: Intent) {
    AnetCallForegroundService.hangUp(intent.action)
  }
}

// RN's HeadlessJsTaskService shares a process-wide wake lock and doesn't finish
// its tasks on destruction. Own this call's task id and locks explicitly.
class AnetCallForegroundService : Service() {
  class Lease(val id: String, val react: ReactContext, val ready: (Boolean) -> Unit, val ended: (Boolean) -> Unit) {
    val hangupAction = "expo.modules.anetcallaudio.HANG_UP." + UUID.randomUUID()
  }
  companion object {
    private const val CHANNEL = "anet-voice-call"
    private const val NOTICE = 4201
    @Volatile private var desired: Lease? = null
    @Volatile private var promoted: Lease? = null

    fun canNotify(ctx: Context): Boolean {
      val manager = ctx.getSystemService(NotificationManager::class.java) ?: return false
      return manager.areNotificationsEnabled() && (Build.VERSION.SDK_INT < 26 ||
        manager.getNotificationChannel(CHANNEL)?.importance != NotificationManager.IMPORTANCE_NONE)
    }

    fun hangUp(action: String?) {
      val lease = desired ?: return
      if (promoted === lease && action == lease.hangupAction) lease.ended(true)
    }

    @Synchronized fun start(lease: Lease) {
      desired = lease
      try {
        ContextCompat.startForegroundService(lease.react, Intent(lease.react, AnetCallForegroundService::class.java).putExtra("lease", lease.hangupAction))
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
      launch.addFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP or Intent.FLAG_ACTIVITY_CLEAR_TOP)
      val notification = NotificationCompat.Builder(this, CHANNEL).setSmallIcon(applicationInfo.icon)
        .setContentTitle("ANet 实时语音通话中").setContentText("后台持续收发语音 · 点击返回通话")
        .setForegroundServiceBehavior(NotificationCompat.FOREGROUND_SERVICE_IMMEDIATE)
        .setOnlyAlertOnce(true).setVisibility(NotificationCompat.VISIBILITY_PRIVATE)
        .apply {
          if (lease != null) {
            val hangup = Intent(this@AnetCallForegroundService, AnetCallHangupReceiver::class.java).setAction(lease.hangupAction)
            addAction(android.R.drawable.ic_menu_close_clear_cancel, "挂断", PendingIntent.getBroadcast(
              this@AnetCallForegroundService, NOTICE, hangup, PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_ONE_SHOT))
          }
        }
        .setOngoing(true).setSilent(true).setCategory(NotificationCompat.CATEGORY_CALL)
        .setContentIntent(PendingIntent.getActivity(this, NOTICE, launch, PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE)).build()
      val mic = ContextCompat.checkSelfPermission(this, Manifest.permission.RECORD_AUDIO) == PackageManager.PERMISSION_GRANTED
      if (Build.VERSION.SDK_INT >= 29) {
        val type = ServiceInfo.FOREGROUND_SERVICE_TYPE_MEDIA_PLAYBACK or
          (if (Build.VERSION.SDK_INT >= 30 && mic && desired != null) ServiceInfo.FOREGROUND_SERVICE_TYPE_MICROPHONE else 0)
        startForeground(NOTICE, notification, type)
      } else startForeground(NOTICE, notification)
      synchronized(Companion) {
        if (lease == null || desired !== lease || intent?.getStringExtra("lease") != lease.hangupAction) {
          if (desired == null) { release(); stopSelf(startId) }
          return START_NOT_STICKY
        }
        promoted = lease
      }
      if (lease == null || owner === lease) return START_NOT_STICKY
      release(removeNotification = false)
      owner = lease
      check(mic) // Permission may change while promotion is pending.
      wake = checkNotNull(getSystemService(PowerManager::class.java)).newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "anet:voice-call-wake")
      wake?.acquire(4 * 60 * 60 * 1000L)
      val mode = if (Build.VERSION.SDK_INT >= 29) WifiManager.WIFI_MODE_FULL_LOW_LATENCY else WifiManager.WIFI_MODE_FULL_HIGH_PERF
      // The Wi-Fi optimization is optional on cellular-only devices.
      runCatching {
        wifi = applicationContext.getSystemService(WifiManager::class.java)?.createWifiLock(mode, "anet:voice-call-wifi")
        wifi?.acquire()
      }
      task = HeadlessJsTaskContext.getInstance(lease.react).startTask(HeadlessJsTaskConfig(
        "AnetVoiceCall", Arguments.createMap().apply { putString("id", lease.id) }, 0, true))
      // POST_NOTIFICATIONS affects the drawer action, not microphone service eligibility.
      if (desired === lease) lease.ready(canNotify(this))
    } catch (e: RuntimeException) {
      release(); lease?.ended?.invoke(false); stopSelf(startId)
    }
    return START_NOT_STICKY
  }

  private fun release(removeNotification: Boolean = true) {
    val lease = owner
    val id = task
    task = null; owner = null
    if (lease != null && id != null) runCatching {
      HeadlessJsTaskContext.getInstance(lease.react).let { if (it.isTaskRunning(id)) it.finishTask(id) }
    }
    runCatching { wifi?.let { if (it.isHeld) it.release() } }; wifi = null
    runCatching { wake?.let { if (it.isHeld) it.release() } }; wake = null
    if (removeNotification) stopForeground(STOP_FOREGROUND_REMOVE)
  }
  override fun onDestroy() {
    val lease = owner
    try { release() } finally {
      if (lease != null && desired === lease) lease.ended(false)
      super.onDestroy()
    }
  }
}
