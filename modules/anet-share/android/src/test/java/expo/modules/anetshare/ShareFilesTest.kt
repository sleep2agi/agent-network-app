package expo.modules.anetshare

import android.content.ClipData
import android.content.ContextWrapper
import android.content.Intent
import android.content.pm.PackageManager
import android.net.Uri
import org.junit.Assert.*
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.RuntimeEnvironment
import org.robolectric.Shadows.shadowOf
import org.robolectric.annotation.Config
import java.io.ByteArrayOutputStream
import java.io.File

@RunWith(RobolectricTestRunner::class)
@Config(sdk = [35], manifest = Config.NONE)
class ShareFilesTest {
  @get:Rule val folder = TemporaryFolder()
  private val context = object : ContextWrapper(RuntimeEnvironment.getApplication()) {
    override fun checkUriPermission(uri: Uri, pid: Int, uid: Int, modeFlags: Int): Int =
      if (uri.authority == "example" && modeFlags == Intent.FLAG_GRANT_READ_URI_PERMISSION)
        PackageManager.PERMISSION_GRANTED else PackageManager.PERMISSION_DENIED
  }

  private fun send() = Intent(Intent.ACTION_SEND).setType("text/plain")

  @Test fun coldAndNewIntentAreClaimedOnceAndIgnoredFromHistory() {
    val cold = send().putExtra(Intent.EXTRA_TEXT, "cold")
    val id = requireNotNull(Inbox.pending(cold))
    assertEquals(id, Inbox.pending(cold))
    assertEquals("cold", Inbox.take(id)?.getStringExtra(Intent.EXTRA_TEXT))
    assertNull(Inbox.take(id))
    assertNull(Inbox.pending(cold))
    assertFalse(Inbox.capture(Intent(Intent.ACTION_VIEW)))
    assertFalse(Inbox.capture(send().addFlags(Intent.FLAG_ACTIVITY_LAUNCHED_FROM_HISTORY)))
    assertTrue(Inbox.capture(send().putExtra(Intent.EXTRA_TEXT, "warm")))
    val next = requireNotNull(Inbox.pending(cold))
    assertNotEquals(next, id)
    assertNull(Inbox.take(id))
    assertEquals("warm", Inbox.take(next)?.getStringExtra(Intent.EXTRA_TEXT))
    assertNull(Inbox.pending(cold))
  }

  @Test fun textLinkIsOnlyTextAndTxtWithStreamIsAFile() {
    val link = "https://example.invalid/file"
    val payload = readShare(context, send().putExtra(Intent.EXTRA_TEXT, link), folder.root)
    assertEquals(link, payload["text"])
    assertEquals(emptyList<Any>(), payload["files"])
    val uri = register("a", "notes")
    val intent = send().putExtra(Intent.EXTRA_STREAM, uri).putExtra(Intent.EXTRA_TEXT, "caption")
    intent.clipData = ClipData.newRawUri("same", uri)
    val result = readShare(context, intent, folder.root)
    assertEquals("caption", result["text"])
    assertEquals(listOf("notes"), contents(result))
  }

  @Test fun multipleAndClipOnlyArriveInOrder() {
    val one = register("a", "1")
    val two = register("b", "2")
    val multiple = Intent(Intent.ACTION_SEND_MULTIPLE).setType("*/*")
      .putParcelableArrayListExtra(Intent.EXTRA_STREAM, arrayListOf(two, one))
    assertEquals(listOf("2", "1"), contents(readShare(context, multiple, folder.newFolder())))
    val clip = send().apply { clipData = ClipData.newRawUri("clip", register("c", "3")) }
    assertEquals(listOf("3"), contents(readShare(context, clip, folder.newFolder())))
  }

  @Test fun rejectPrivatePathsRemoteUrisAndMissingGrants() {
    for (source in listOf("file:///data/private", "https://example.invalid/a", "content://denied/a")) {
      val failure = assertThrows(ShareFailure::class.java) {
        readShare(context, send().putExtra(Intent.EXTRA_STREAM, Uri.parse(source)), folder.root)
      }
      assertEquals("read", failure.reason)
    }
    val many = Intent(Intent.ACTION_SEND_MULTIPLE).setType("image/*")
      .putParcelableArrayListExtra(Intent.EXTRA_STREAM, ArrayList(List(21) { Uri.parse("content://example/$it") }))
    assertEquals("count", assertThrows(ShareFailure::class.java) { readShare(context, many, folder.root) }.reason)
    assertTrue(folder.root.listFiles()!!.isEmpty())
  }

  @Test fun ignoreProviderPathAndStopAtByteLimit() {
    assertEquals(".._a__b_.txt", displayName("../a\\\nb\u202e.txt", "fallback"))
    assertEquals("fallback", displayName("..", "fallback"))
    val out = ByteArrayOutputStream()
    assertEquals("size", assertThrows(ShareFailure::class.java) {
      copyBounded("text".byteInputStream(), out, 3L)
    }.reason)
    assertEquals(0, out.size())
  }

  private fun register(id: String, data: String): Uri = Uri.parse("content://example/$id").also {
    shadowOf(context.contentResolver).registerInputStream(it, data.byteInputStream())
  }

  private fun contents(payload: Map<String, Any>) = (payload["files"] as List<*>).map { item ->
    File(Uri.parse((item as Map<*, *>)["uri"] as String).path!!).readText()
  }
}
