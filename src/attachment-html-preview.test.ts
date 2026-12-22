// #6622 HTML 渲染预览（PR1）：类型识别、5 MiB 完整不截断解码、视口/编码幂等注入、
// Web iframe 强沙箱（禁 allow-same-origin）、零第三方依赖与原生 iOS/Android 安全契约。
//   run: bun src/attachment-html-preview.test.ts
import { readFileSync } from 'node:fs';
import {
  decodePreviewHtml,
  filePresentation,
  HTML_PREVIEW_MAX_BYTES,
  isHtmlFile,
  isTextPreviewable,
  prepareSandboxedHtml,
  TEXT_PREVIEW_MAX_BYTES,
  TEXT_PREVIEW_MAX_CHARS,
} from './attachment-file-model';

let passed = 0;
let total = 0;
const ck = (name: string, ok: boolean, detail = '') => {
  total++;
  if (ok) passed++;
  else console.log('❌', name, detail);
};

// 1) HTML type detection, badge & 5 MiB size gate
ck('isHtmlFile detects .html/.htm/.xhtml and text/html/xhtml mime',
  isHtmlFile('report.html')
  && isHtmlFile('PAGE.HTM')
  && isHtmlFile('doc.xhtml')
  && isHtmlFile('untitled', 'text/html; charset=utf-8')
  && isHtmlFile('untitled', 'application/xhtml+xml'));
ck('isHtmlFile rejects non-HTML files',
  !isHtmlFile('README.md', 'text/markdown')
  && !isHtmlFile('app.tsx', 'text/typescript')
  && !isHtmlFile('slide.pdf', 'application/pdf'));
ck('filePresentation shows HTML label and badge for .html/.htm/text/html',
  filePresentation('report.html').label === 'HTML'
  && filePresentation('report.html').badge === 'HTML'
  && filePresentation('index.htm').badge === 'HTML'
  && filePresentation('unnamed', 'text/html').badge === 'HTML');
ck('HTML_PREVIEW_MAX_BYTES is 5 MiB while TEXT_PREVIEW_MAX_BYTES remains 1 MiB',
  HTML_PREVIEW_MAX_BYTES === 5 * 1024 * 1024 && TEXT_PREVIEW_MAX_BYTES === 1024 * 1024);
ck('isTextPreviewable allows <=5 MiB HTML and blocks >5 MiB HTML',
  isTextPreviewable('report.html', 'text/html', HTML_PREVIEW_MAX_BYTES)
  && !isTextPreviewable('huge.html', 'text/html', HTML_PREVIEW_MAX_BYTES + 1));
ck('isTextPreviewable keeps 1 MiB cap for non-HTML text/md',
  isTextPreviewable('notes.md', 'text/markdown', TEXT_PREVIEW_MAX_BYTES)
  && !isTextPreviewable('notes.md', 'text/markdown', TEXT_PREVIEW_MAX_BYTES + 1));

// 2) Full 5 MiB decoding without 200k char truncation + binary/size guards
const enc = (s: string) => new TextEncoder().encode(s);
const bomHtml = decodePreviewHtml(enc('\uFEFF<html><body><h1>中文报告</h1></body></html>'));
ck('decodePreviewHtml decodes UTF-8 Chinese and strips BOM',
  bomHtml.ok && bomHtml.html === '<html><body><h1>中文报告</h1></body></html>');

const longBody = 'a'.repeat(TEXT_PREVIEW_MAX_CHARS + 50_000);
const bigHtmlDoc = `<!doctype html><html><body><div>${longBody}</div></body></html>`;
const bigDecoded = decodePreviewHtml(enc(bigHtmlDoc));
ck('decodePreviewHtml preserves full >200k-char HTML without truncating closing tags',
  bigDecoded.ok && bigDecoded.html.length === bigHtmlDoc.length && bigDecoded.html.endsWith('</html>'));

const over5Mb = decodePreviewHtml(new Uint8Array(HTML_PREVIEW_MAX_BYTES + 1).fill(0x61));
ck('decodePreviewHtml rejects >5 MiB HTML as too_large', !over5Mb.ok && over5Mb.reason === 'too_large');

const nulBin = decodePreviewHtml(new Uint8Array([0x3c, 0x68, 0x74, 0x6d, 0x6c, 0x3e, 0x00, 0x01]));
ck('decodePreviewHtml rejects NUL binary payload as binary', !nulBin.ok && nulBin.reason === 'binary');

// 3) prepareSandboxedHtml viewport & charset injection + idempotency
const frag = prepareSandboxedHtml('<h1>日报</h1><svg></svg>');
ck('prepareSandboxedHtml wraps fragment with doctype, charset and responsive viewport',
  frag.startsWith('<!doctype html><html><head>')
  && frag.includes('<meta charset="utf-8">')
  && frag.includes('<meta name="viewport" content="width=device-width, initial-scale=1">')
  && frag.includes('<body><h1>日报</h1><svg></svg></body></html>'));
ck('prepareSandboxedHtml is idempotent on fragments', prepareSandboxedHtml(frag) === frag);

const withHead = prepareSandboxedHtml('<html><head><title>T</title></head><body>Hi</body></html>');
ck('prepareSandboxedHtml injects missing meta tags right after <head>',
  withHead.includes('<head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>T</title></head>'));
ck('prepareSandboxedHtml is idempotent on <head> documents', prepareSandboxedHtml(withHead) === withHead);

const complete = '<!doctype html><html><head><meta charset="UTF-8"><meta name="viewport" content="width=device-width, initial-scale=1"></head><body>ok</body></html>';
ck('prepareSandboxedHtml leaves documents with existing charset and viewport untouched',
  prepareSandboxedHtml(complete) === complete);

// 4) Security & zero-bloat contracts across Web, iOS Swift, Android Kotlin, package.json, and AttachmentTextPreview
const read = (rel: string) => readFileSync(new URL(rel, import.meta.url), 'utf8');
const pkg = JSON.parse(read('../package.json')) as { dependencies?: Record<string, string>; devDependencies?: Record<string, string> };
ck('package.json adds zero third-party WebView/HTML dependencies',
  !pkg.dependencies?.['react-native-webview']
  && !pkg.dependencies?.['react-native-render-html']
  && !pkg.devDependencies?.['react-native-webview']
  && !pkg.devDependencies?.['react-native-render-html']);

const webViewSrc = read('./HtmlPreviewView.web.tsx');
const sandboxMatch = webViewSrc.match(/sandbox\s*:\s*['"]([^'"]+)['"]/);
ck('Web HtmlPreviewView iframe uses sandbox="allow-scripts" WITHOUT allow-same-origin',
  sandboxMatch?.[1] === 'allow-scripts' && !sandboxMatch[1].includes('allow-same-origin'));
ck('Web HtmlPreviewView iframe sets referrerPolicy="no-referrer" and srcDoc',
  /referrerPolicy\s*:\s*['"]no-referrer['"]/.test(webViewSrc) && /srcDoc\s*:\s*html/.test(webViewSrc));

const podspec = read('../modules/anet-html-preview/ios/AnetHtmlPreview.podspec');
ck('iOS podspec depends only on ExpoModulesCore and system WebKit framework',
  podspec.includes("s.dependency 'ExpoModulesCore'")
  && podspec.includes("s.frameworks = 'WebKit'")
  && !podspec.includes('react-native-webview'));

const swiftSrc = read('../modules/anet-html-preview/ios/AnetHtmlPreviewModule.swift');
ck('iOS WKWebView uses nonPersistent data store, disables JS popups, and loads with baseURL: nil',
  swiftSrc.includes('.nonPersistent()')
  && swiftSrc.includes('javaScriptCanOpenWindowsAutomatically = false')
  && swiftSrc.includes('loadHTMLString(html, baseURL: nil)'));
ck('iOS WKWebView registers zero WKScriptMessageHandler native bridges',
  !swiftSrc.includes('WKScriptMessageHandler') && !swiftSrc.includes('userContentController.add('));
ck('iOS WKNavigationDelegate restricts non-about navigations to linkActivated http/https and cancels in-place',
  swiftSrc.includes('WKNavigationDelegate')
  && swiftSrc.includes('navigationAction.navigationType == .linkActivated')
  && swiftSrc.includes('decisionHandler(.cancel)'));

const kotlinSrc = read('../modules/anet-html-preview/android/src/main/java/expo/modules/anethtmlpreview/AnetHtmlPreviewModule.kt');
ck('Android WebView disables file/content access, multiple windows, JS bridge, and loads with null baseUrl',
  kotlinSrc.includes('allowFileAccess = false')
  && kotlinSrc.includes('allowContentAccess = false')
  && kotlinSrc.includes('setSupportMultipleWindows(false)')
  && kotlinSrc.includes('loadDataWithBaseURL(null, html, "text/html", "UTF-8", null)')
  && !kotlinSrc.includes('addJavascriptInterface'));

const previewModalSrc = read('./AttachmentTextPreview.tsx');
ck('AttachmentTextPreview reads HTML up to HTML_PREVIEW_MAX_BYTES, renders HtmlPreviewView outside ScrollView, and supports source/rendered toggle',
  previewModalSrc.includes('HTML_PREVIEW_MAX_BYTES')
  && previewModalSrc.includes('decodePreviewHtml(bytes)')
  && previewModalSrc.includes('prepareSandboxedHtml(decoded.html)')
  && previewModalSrc.includes('htmlFile && !raw ? (')
  && previewModalSrc.includes('<HtmlPreviewView'));

for (const rel of ['./HtmlPreviewView.tsx', './HtmlPreviewView.web.tsx', '../modules/anet-html-preview/index.ts']) {
  ck(`${rel} has zero console.* calls`, !/\bconsole\./.test(read(rel)));
}

console.log(`attachment-html-preview: ${passed}/${total}`);
process.exit(passed === total ? 0 : 1);
