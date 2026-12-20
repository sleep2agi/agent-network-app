package expo.modules.anetshare

import android.content.ContentResolver
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.net.Uri
import android.os.Process
import android.provider.OpenableColumns
import android.webkit.MimeTypeMap
import java.io.File
import java.io.InputStream
import java.io.OutputStream

// The provider controls the title and may not report a size. Never use its name as a
// path, and enforce the staging limit while streaming. Hub upload limits still apply.
private const val MAX_FILES = 20
private const val BATCH_BYTES = 200L * 1024 * 1024
private val unsafe = Regex("""[\p{Cc}\p{Cf}/\\"]""")
private val mime = Regex("""[\w.+-]+/[\w.+-]+""")

internal class ShareFailure(val reason: String) : Exception(reason)

internal fun displayName(name: String?, fallback: String): String =
  name.orEmpty().replace(unsafe, "_").trim().takeLast(180).takeUnless {
    it.isBlank() || it == "." || it == ".."
  } ?: fallback

internal fun copyBounded(input: InputStream, output: OutputStream, remaining: Long): Long {
  val buffer = ByteArray(64 * 1024)
  var copied = 0L
  while (true) {
    val count = input.read(buffer)
    if (count < 0) return copied
    copied += count
    if (copied > remaining) throw ShareFailure("size")
    output.write(buffer, 0, count)
  }
}

@Suppress("DEPRECATION")
private fun streams(intent: Intent): List<Uri> {
  // Some apps send a .txt as text/plain + EXTRA_STREAM. Others use ClipData
  // exclusively. Android can mirror the same URIs into both locations.
  val streams = when (intent.action) {
    Intent.ACTION_SEND_MULTIPLE -> intent.getParcelableArrayListExtra<Uri>(Intent.EXTRA_STREAM).orEmpty()
    else -> listOfNotNull(intent.getParcelableExtra<Uri>(Intent.EXTRA_STREAM))
  }
  if (streams.isNotEmpty()) return streams
  val clip = intent.clipData ?: return emptyList()
  return (0 until clip.itemCount).mapNotNull { clip.getItemAt(it).uri }
}

private fun readable(context: Context, uri: Uri): Boolean {
  if (uri.scheme != ContentResolver.SCHEME_CONTENT || uri.authority.isNullOrBlank()) return false
  val provider = context.packageManager.resolveContentProvider(uri.authority!!, 0)
  if (provider?.applicationInfo?.uid == Process.myUid()) return false
  return context.checkUriPermission(uri, Process.myPid(), Process.myUid(),
    Intent.FLAG_GRANT_READ_URI_PERMISSION) == PackageManager.PERMISSION_GRANTED
}

internal fun readShare(context: Context, intent: Intent, directory: File): Map<String, Any> {
  val sources = streams(intent)
  if (sources.size > MAX_FILES) throw ShareFailure("count")
  val extra = intent.getCharSequenceExtra(Intent.EXTRA_TEXT)
  val text = (extra ?: intent.clipData?.takeIf { it.itemCount == 1 }?.getItemAt(0)?.text)
    ?.toString().orEmpty()
  if (text.isBlank() && sources.isEmpty()) throw ShareFailure("read")
  val resolver = context.contentResolver
  var remaining = BATCH_BYTES
  val files = sources.mapIndexed { index, uri ->
    if (!readable(context, uri)) throw ShareFailure("read")
    val title = runCatching {
      resolver.query(uri, arrayOf(OpenableColumns.DISPLAY_NAME), null, null, null)
        ?.use { if (it.moveToFirst()) it.getString(0) else null }
    }.getOrNull()
    val type = (resolver.getType(uri) ?: intent.type)?.takeIf { mime.matches(it) }
      ?: "application/octet-stream"
    val ext = MimeTypeMap.getSingleton().getExtensionFromMimeType(type)
      ?.takeIf { it.matches(Regex("[a-zA-Z0-9]{1,12}")) } ?: "bin"
    directory.mkdirs()
    val file = File(directory, "$index.$ext")
    val size = resolver.openInputStream(uri)?.use { input ->
      file.outputStream().use { copyBounded(input, it, remaining) }
    } ?: throw ShareFailure("read")
    remaining -= size
    mapOf("uri" to Uri.fromFile(file).toString(), "fileName" to displayName(title, "file-${index + 1}.$ext"),
      "mimeType" to type, "fileSize" to size)
  }
  return mapOf("text" to text, "files" to files)
}
