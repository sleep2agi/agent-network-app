package expo.modules.anethtmlpreview

import android.annotation.SuppressLint
import android.content.Context
import android.content.Intent
import android.graphics.Color
import android.net.Uri
import android.view.ViewGroup
import android.webkit.WebResourceRequest
import android.webkit.WebView
import android.webkit.WebViewClient
import expo.modules.kotlin.AppContext
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import expo.modules.kotlin.views.ExpoView

class AnetHtmlPreviewModule : Module() {
  override fun definition() = ModuleDefinition {
    Name("AnetHtmlPreview")

    View(AnetHtmlPreviewView::class) {
      Prop("html") { view: AnetHtmlPreviewView, html: String? ->
        view.setHtml(html ?: "")
      }
    }
  }
}

@SuppressLint("SetJavaScriptEnabled")
class AnetHtmlPreviewView(
  context: Context,
  appContext: AppContext
) : ExpoView(context, appContext) {
  private val webView: WebView = WebView(context)
  private var loadedHtml: String? = null

  init {
    webView.setBackgroundColor(Color.TRANSPARENT)
    webView.layoutParams = LayoutParams(
      ViewGroup.LayoutParams.MATCH_PARENT,
      ViewGroup.LayoutParams.MATCH_PARENT
    )
    webView.settings.apply {
      javaScriptEnabled = true
      domStorageEnabled = false
      databaseEnabled = false
      allowFileAccess = false
      allowContentAccess = false
      @Suppress("DEPRECATION")
      allowFileAccessFromFileURLs = false
      @Suppress("DEPRECATION")
      allowUniversalAccessFromFileURLs = false
      setSupportMultipleWindows(false)
      builtInZoomControls = true
      displayZoomControls = false
      loadWithOverviewMode = true
      useWideViewPort = true
    }
    webView.webViewClient = object : WebViewClient() {
      override fun shouldOverrideUrlLoading(view: WebView, request: WebResourceRequest): Boolean {
        val url = request.url ?: return true
        val scheme = url.scheme?.lowercase() ?: ""
        if (request.isForMainFrame && request.hasGesture() && (scheme == "http" || scheme == "https")) {
          runCatching {
            val intent = Intent(Intent.ACTION_VIEW, Uri.parse(url.toString()))
            intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
            context.startActivity(intent)
          }
        }
        // Block all top-level in-WebView navigations (file://, javascript:, custom schemes, redirects).
        return true
      }
    }
    addView(webView)
  }

  fun setHtml(html: String) {
    if (loadedHtml == html) return
    loadedHtml = html
    webView.loadDataWithBaseURL(null, html, "text/html", "UTF-8", null)
  }

  override fun onDetachedFromWindow() {
    webView.stopLoading()
    super.onDetachedFromWindow()
  }
}
