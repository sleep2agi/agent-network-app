package expo.modules.anetcallaudio

import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.Service
import android.content.ComponentName
import android.content.Intent
import android.content.IntentFilter
import android.os.Looper
import com.facebook.react.bridge.*
import org.junit.Assert.*
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.*
import org.robolectric.Shadows.shadowOf
import org.robolectric.annotation.*

// Only replace the JNI map factory. The service, broadcast receiver, pending
// intent, notification channel and RN headless task lifecycle are exercised.
@Implements(Arguments::class, isInAndroidSdk = false)
class RnArguments {
  companion object {
    @Implementation @JvmStatic fun createMap(): WritableMap = JavaOnlyMap()
  }
}

@RunWith(RobolectricTestRunner::class)
@Config(sdk = [35], shadows = [RnArguments::class])
class CallLifecycleTest {
  @Test fun appAndChannelPermissionsBothMatter() {
    val app = RuntimeEnvironment.getApplication()
    val manager = app.getSystemService(NotificationManager::class.java)!!
    shadowOf(manager).setNotificationsEnabled(false)
    assertFalse(AnetCallForegroundService.canNotify(app))
    shadowOf(manager).setNotificationsEnabled(true)
    assertTrue(AnetCallForegroundService.canNotify(app))
    manager.createNotificationChannel(NotificationChannel("anet-voice-call", "Calls", NotificationManager.IMPORTANCE_NONE))
    assertFalse(AnetCallForegroundService.canNotify(app))
  }

  @Test fun cancelledStartAndStaleHangupCannotAffectNextCall() = runCall(true)

  @Test fun hiddenNotificationsStillAllowBackgroundCalls() = runCall(false)

  private fun runCall(notifications: Boolean) {
    val app = RuntimeEnvironment.getApplication()
    val react = BridgeReactContext(app)
    val shadow = shadowOf(app)
    shadow.grantPermissions(android.Manifest.permission.RECORD_AUDIO, android.Manifest.permission.POST_NOTIFICATIONS)
    shadowOf(app.getSystemService(NotificationManager::class.java)!!).setNotificationsEnabled(notifications)
    val launcher = ComponentName(app.packageName, app.packageName + ".MainActivity")
    val pm = shadowOf(app.packageManager)
    pm.addActivityIfNotPresent(launcher)
    pm.addIntentFilterForActivity(launcher, IntentFilter(Intent.ACTION_MAIN).apply {
      addCategory(Intent.CATEGORY_LAUNCHER)
    })
    app.applicationInfo.icon = android.R.drawable.sym_action_call
    val life = Robolectric.buildService(AnetCallForegroundService::class.java).create()
    val svc = life.get()
    val record = mutableListOf<String>()
    val first = AnetCallForegroundService.Lease("1", react, { record.add("old") }, { record.add("stale") })
    AnetCallForegroundService.start(first)
    val cancelledIntent = shadow.nextStartedService
    AnetCallForegroundService.stop(first)
    lateinit var curr: AnetCallForegroundService.Lease
    // Reuse the JS id, as can happen after the bridge is recreated.
    curr = AnetCallForegroundService.Lease("1", react, { visible ->
      assertEquals(notifications, visible)
      record.add("active")
    }, {
      record.add(if (it) "hangup" else "lost")
      AnetCallForegroundService.stop(curr)
    })
    AnetCallForegroundService.start(curr)
    val nextIntent = shadow.nextStartedService
    assertEquals(Service.START_NOT_STICKY, svc.onStartCommand(cancelledIntent, 0, 1))
    assertEquals(emptyList<String>(), record)
    assertEquals(Service.START_NOT_STICKY, svc.onStartCommand(nextIntent, 0, 2))
    assertEquals(listOf("active"), record)
    val receiver = AnetCallHangupReceiver()
    receiver.onReceive(app, Intent(first.hangupAction))
    receiver.onReceive(app, Intent())
    assertEquals(listOf("active"), record)
    val notification = shadowOf(svc).lastForegroundNotification
    assertEquals(1, notification.actions.size)
    assertEquals("挂断", notification.actions[0].title)
    assertNotNull(notification.contentIntent)
    assertTrue(notification.actions[0].actionIntent.isImmutable)
    assertTrue(shadowOf(notification.actions[0].actionIntent).isBroadcast)
    if (notifications) {
      notification.actions[0].actionIntent.send()
      shadowOf(Looper.getMainLooper()).idle()
      assertEquals(listOf("active", "hangup"), record)
    }
    life.destroy()
    receiver.onReceive(app, Intent(curr.hangupAction))
    assertEquals(listOf("active", if (notifications) "hangup" else "lost"), record)
  }
}
