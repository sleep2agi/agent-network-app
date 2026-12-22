import ExpoModulesCore
import UIKit
import WebKit

public final class AnetHtmlPreviewModule: Module {
  public func definition() -> ModuleDefinition {
    Name("AnetHtmlPreview")

    View(AnetHtmlPreviewView.self) {
      Prop("html") { (view, html: String?) in
        view.setHtml(html ?? "")
      }
    }
  }
}

public final class AnetHtmlPreviewView: ExpoView, WKNavigationDelegate, WKUIDelegate {
  private let webView: WKWebView
  private var loadedHtml: String?

  public required init(appContext: AppContext? = nil) {
    let config = WKWebViewConfiguration()
    config.websiteDataStore = .nonPersistent()
    config.preferences.javaScriptCanOpenWindowsAutomatically = false
    // No JS-to-native message bridge is registered on userContentController.
    config.allowsInlineMediaPlayback = true
    self.webView = WKWebView(frame: .zero, configuration: config)
    super.init(appContext: appContext)

    clipsToBounds = true
    webView.navigationDelegate = self
    webView.uiDelegate = self
    webView.isOpaque = false
    webView.backgroundColor = .clear
    webView.scrollView.backgroundColor = .clear
    webView.scrollView.bounces = true
    webView.scrollView.alwaysBounceVertical = true
    webView.scrollView.contentInsetAdjustmentBehavior = .never
    webView.autoresizingMask = [.flexibleWidth, .flexibleHeight]
    addSubview(webView)
  }

  public override func layoutSubviews() {
    super.layoutSubviews()
    webView.frame = bounds
  }

  public override func willMove(toSuperview newSuperview: UIView?) {
    if newSuperview == nil {
      webView.stopLoading()
    }
    super.willMove(toSuperview: newSuperview)
  }

  func setHtml(_ html: String) {
    if loadedHtml == html { return }
    loadedHtml = html
    // Opaque origin (`baseURL: nil`) blocks file:// access and isolates cookies/storage.
    webView.loadHTMLString(html, baseURL: nil)
  }

  public func webView(
    _ webView: WKWebView,
    decidePolicyFor navigationAction: WKNavigationAction,
    decisionHandler: @escaping (WKNavigationActionPolicy) -> Void
  ) {
    guard let url = navigationAction.request.url else {
      decisionHandler(.cancel)
      return
    }
    let scheme = (url.scheme ?? "").lowercased()
    // Allow only initial opaque document render (`about:blank` / `about:srcdoc`).
    if scheme == "about" && navigationAction.navigationType == .other {
      decisionHandler(.allow)
      return
    }
    // Block file://, javascript:, data:, custom schemes, and automatic top-level redirects.
    guard navigationAction.navigationType == .linkActivated,
          scheme == "http" || scheme == "https" else {
      decisionHandler(.cancel)
      return
    }
    // Hand user-tapped http(s) links to the system browser without leaving the sandboxed preview.
    UIApplication.shared.open(url, options: [:], completionHandler: nil)
    decisionHandler(.cancel)
  }

  public func webView(
    _ webView: WKWebView,
    createWebViewWith configuration: WKWebViewConfiguration,
    for navigationAction: WKNavigationAction,
    windowFeatures: WKWindowFeatures
  ) -> WKWebView? {
    if navigationAction.navigationType == .linkActivated,
       let url = navigationAction.request.url,
       let scheme = url.scheme?.lowercased(),
       scheme == "http" || scheme == "https" {
      UIApplication.shared.open(url, options: [:], completionHandler: nil)
    }
    return nil
  }
}
