package expo.modules.anetshare

import android.content.Intent
import expo.modules.kotlin.functions.Coroutine
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import java.io.File
import java.lang.ref.WeakReference
import java.util.UUID

// singleTask sends a second share via onNewIntent; Activity.intent can still point
// to the launch payload. Claim once, even if JS mounts after the activity resumed.
internal object Inbox {
  private var launch = WeakReference<Intent>(null)
  private var unread: Pair<String, Intent>? = null

  @Synchronized
  fun capture(intent: Intent?): Boolean {
    if (intent == null || (intent.action != Intent.ACTION_SEND && intent.action != Intent.ACTION_SEND_MULTIPLE)
      || intent.flags and Intent.FLAG_ACTIVITY_LAUNCHED_FROM_HISTORY != 0) return false
    unread = UUID.randomUUID().toString() to Intent(intent)
    return true
  }

  @Synchronized
  fun pending(intent: Intent?): String? {
    if (intent != null && intent !== launch.get()) {
      launch = WeakReference(intent)
      if (unread == null) capture(intent)
    }
    return unread?.first
  }

  @Synchronized
  fun take(id: String): Intent? = unread?.takeIf { it.first == id }?.second?.also { unread = null }
}

class AnetShareModule : Module() {
  override fun definition() = ModuleDefinition {
    Name("AnetShare")
    Events("onShare")
    OnNewIntent { intent ->
      if (Inbox.capture(intent)) sendEvent("onShare")
    }
    OnActivityEntersForeground {
      if (Inbox.pending(appContext.currentActivity?.intent) != null) sendEvent("onShare")
    }
    Function("pendingId") { Inbox.pending(appContext.currentActivity?.intent) }
    Function("dismiss") { id: String -> Inbox.take(id) != null }
    AsyncFunction("takeAsync") Coroutine { id: String ->
      val context = appContext.reactContext ?: return@Coroutine null
      val intent = Inbox.take(id) ?: return@Coroutine null
      withContext(Dispatchers.IO) {
        val root = File(context.cacheDir, "anet-incoming")
        val dir = File(root, id)
        try {
          // As with document picking, keep drafts in the app cache only.
          val cutoff = System.currentTimeMillis() - 7L * 24 * 60 * 60 * 1000
          root.listFiles()?.filter { it.lastModified() < cutoff }?.forEach { it.deleteRecursively() }
          readShare(context, intent, dir)
        } catch (e: Exception) {
          dir.deleteRecursively()
          mapOf("error" to ((e as? ShareFailure)?.reason ?: "read"))
        }
      }
    }
    AsyncFunction("discardAsync") Coroutine { id: String ->
      val context = appContext.reactContext ?: return@Coroutine
      if (runCatching { UUID.fromString(id).toString() }.getOrNull() == id) {
        withContext(Dispatchers.IO) { File(context.cacheDir, "anet-incoming/$id").deleteRecursively() }
      }
    }
  }
}
