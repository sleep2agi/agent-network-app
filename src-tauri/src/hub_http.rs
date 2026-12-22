// App HTTP (hub + everything else appFetch reaches) over ONE long-lived client, so requests
// reuse connections. JS side: src/app-fetch.ts.
//
// tauri-plugin-http builds a new reqwest Client for every fetch (commands.rs,
// `reqwest::ClientBuilder::new()` … `builder.build()?` per call, still so in 2.8.0), so every
// hub request paid a fresh TCP + TLS handshake. From China to the US hub that is ~0.5 s on top
// of the ~0.22 s round trip — a cold request cost 0.7–0.8 s, and every screen is a few of them.
// This command is the same request with a process-wide pool: after the first request to a hub,
// the rest ride warm connections (HTTP/2 multiplexed where the hub's front end speaks it).
//
// Same reqwest line (0.12) and features as the plugin (rustls, http2, charset, macOS system
// proxy, gzip), so TLS, proxy and decompression behave as before. No cookie jar: the hub
// authenticates with a bearer header and sets no cookies.
//
// #6176 / #6235 — Half-open HTTP/2 connection hardening:
// Without HTTP/2 PING keep-alive, a pooled H2 connection silently dropped by a NAT/proxy/sleep
// stalls every multiplexed request until JS aborts with `Request cancelled` (12 s) and flips
// the offline indicator red. Keep HTTP/2 keep-alive strictly below the 12 s JS request timeout
// (6 s interval + 4 s ack timeout = 10 s worst-case eviction, including while idle) + 30 s TCP
// keep-alive + 60 s idle pool reaping + 10 s connect timeout so dead sockets are evicted before
// JS aborts while leaving healthy long uploads/downloads (up to 300 s) intact.
//
// Wire format in BOTH directions (raw IPC bytes, no JSON array of numbers):
//   Request (`pooled_fetch_bin`):  [u32 big-endian meta length][meta JSON {method,url,headers,timeoutMs?}][body bytes]
//   Response (`pooled_fetch*`):    [u32 big-endian meta length][meta JSON {status,statusText,url,headers}][body bytes]

use serde::{Deserialize, Serialize};
use std::error::Error as StdError;
use std::sync::LazyLock;
use std::time::Duration;

// Attachments / images come through here too: the default cap is 300s for a stuck body, while
// explicit per-request `timeout_ms` may request up to 900s (aligned with Hub 900s presign TTL
// for 137MB–500MB direct external storage uploads).
pub(crate) const REQUEST_TIMEOUT: Duration = Duration::from_secs(300);
pub(crate) const MAX_EXPLICIT_REQUEST_TIMEOUT: Duration = Duration::from_secs(900);
pub(crate) const MIN_REQUEST_TIMEOUT: Duration = Duration::from_secs(1);
pub(crate) const CONNECT_TIMEOUT: Duration = Duration::from_secs(10);
pub(crate) const POOL_IDLE_TIMEOUT: Duration = Duration::from_secs(60);
pub(crate) const TCP_KEEPALIVE: Duration = Duration::from_secs(30);
pub(crate) const HTTP2_KEEP_ALIVE_INTERVAL: Duration = Duration::from_secs(6);
pub(crate) const HTTP2_KEEP_ALIVE_TIMEOUT: Duration = Duration::from_secs(4);
pub(crate) const HTTP2_KEEP_ALIVE_WHILE_IDLE: bool = true;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) struct HubHttpConfig {
    pub connect_timeout: Duration,
    pub request_timeout: Duration,
    pub pool_idle_timeout: Duration,
    pub tcp_keepalive: Duration,
    pub http2_keep_alive_interval: Duration,
    pub http2_keep_alive_timeout: Duration,
    pub http2_keep_alive_while_idle: bool,
}

impl Default for HubHttpConfig {
    fn default() -> Self {
        Self {
            connect_timeout: CONNECT_TIMEOUT,
            request_timeout: REQUEST_TIMEOUT,
            pool_idle_timeout: POOL_IDLE_TIMEOUT,
            tcp_keepalive: TCP_KEEPALIVE,
            http2_keep_alive_interval: HTTP2_KEEP_ALIVE_INTERVAL,
            http2_keep_alive_timeout: HTTP2_KEEP_ALIVE_TIMEOUT,
            http2_keep_alive_while_idle: HTTP2_KEEP_ALIVE_WHILE_IDLE,
        }
    }
}

pub(crate) fn build_client_builder(config: HubHttpConfig) -> reqwest_pool::ClientBuilder {
    reqwest_pool::Client::builder()
        .connect_timeout(config.connect_timeout)
        .timeout(config.request_timeout)
        .pool_idle_timeout(Some(config.pool_idle_timeout))
        .tcp_keepalive(Some(config.tcp_keepalive))
        .http2_keep_alive_interval(Some(config.http2_keep_alive_interval))
        .http2_keep_alive_timeout(config.http2_keep_alive_timeout)
        .http2_keep_alive_while_idle(config.http2_keep_alive_while_idle)
        .user_agent(concat!("agent-network-desktop/", env!("CARGO_PKG_VERSION")))
}

pub(crate) fn build_client(config: HubHttpConfig) -> Result<reqwest_pool::Client, String> {
    build_client_builder(config)
        .build()
        .map_err(|error| sanitize_error_text(&error.to_string()))
}

static CLIENT: LazyLock<Result<reqwest_pool::Client, String>> =
    LazyLock::new(|| build_client(HubHttpConfig::default()));

/// Process-wide pooled HTTP client (with rustls, HTTP/2 keep-alive, macOS system proxy, and gzip)
/// shared between JS `pooled_fetch` and Rust local-node Hub visibility verification (#5985).
pub(crate) fn shared_client() -> Result<&'static reqwest_pool::Client, &'static str> {
    CLIENT.as_ref().map_err(String::as_str)
}

// Every error says whether the request can have reached the server, so the JS side knows when
// retrying through the plugin is safe: `not_sent` → always; `maybe_sent` → only idempotent methods
// (a POST that may have landed must not be sent twice).
const NOT_SENT: &str = "pooled_fetch/not_sent: ";
const MAYBE_SENT: &str = "pooled_fetch/maybe_sent: ";

fn not_sent(message: impl std::fmt::Display) -> String {
    format!("{NOT_SENT}{message}")
}

fn strip_url_sensitive_parts(url_token: &str) -> String {
    let Some(scheme_pos) = url_token.find("://") else {
        return url_token.to_string();
    };
    let scheme_end = scheme_pos + 3;
    let scheme_prefix = &url_token[..scheme_end];
    let rest = &url_token[scheme_end..];
    // Drop query string and fragment (may carry `?token=...`, `?api_key=...`, etc.).
    let without_query = rest.split(['?', '#']).next().unwrap_or(rest);
    // Drop embedded `userinfo@` in authority if present.
    let (authority, path) = match without_query.find('/') {
        Some(slash) => (&without_query[..slash], &without_query[slash..]),
        None => (without_query, ""),
    };
    let clean_authority = match authority.rfind('@') {
        Some(at) => &authority[at + 1..],
        None => authority,
    };
    format!("{scheme_prefix}{clean_authority}{path}")
}

fn scrub_urls(input: &str) -> String {
    let mut out = String::with_capacity(input.len());
    let mut rest = input;
    while !rest.is_empty() {
        let next_http = rest.find("http://");
        let next_https = rest.find("https://");
        let start = match (next_http, next_https) {
            (Some(a), Some(b)) => a.min(b),
            (Some(a), None) | (None, Some(a)) => a,
            (None, None) => {
                out.push_str(rest);
                break;
            }
        };
        out.push_str(&rest[..start]);
        let after = &rest[start..];
        let end = after
            .char_indices()
            .find(|&(_, c)| c.is_whitespace() || matches!(c, ')' | ']' | '}' | '"' | '\'' | ',' | ';'))
            .map(|(idx, _)| idx)
            .unwrap_or(after.len());
        out.push_str(&strip_url_sensitive_parts(&after[..end]));
        rest = &after[end..];
    }
    out
}

fn is_token_char(b: u8) -> bool {
    b.is_ascii_alphanumeric() || matches!(b, b'_' | b'-' | b'.' | b'+' | b'/' | b'=')
}

/// Scrub URL query/userinfo, Authorization/Cookie header values, and known token prefixes
/// before returning transport errors to JS or diagnostics.
pub(crate) fn sanitize_error_text(raw: &str) -> String {
    let url_scrubbed = scrub_urls(raw);
    // `to_ascii_lowercase` preserves exact byte length and UTF-8 char boundaries.
    let lower = url_scrubbed.to_ascii_lowercase();
    let bytes = url_scrubbed.as_bytes();
    let lower_bytes = lower.as_bytes();

    const HEADER_PREFIXES: &[&str] = &[
        "proxy-authorization:",
        "authorization:",
        "set-cookie:",
        "cookie:",
    ];
    const AUTH_SCHEMES: &[&str] = &["bearer ", "basic "];
    const TOKEN_PREFIXES: &[&str] = &[
        "utok_",
        "ntok_",
        "atok_",
        "stok_",
        "ghp_",
        "github_pat_",
        "xai-",
    ];

    let mut out = String::with_capacity(url_scrubbed.len());
    let mut i = 0;
    while i < bytes.len() {
        let rem_lower = &lower[i..];

        if let Some(&prefix) = HEADER_PREFIXES.iter().find(|&&p| rem_lower.starts_with(p)) {
            let at_boundary = i == 0 || !lower_bytes[i - 1].is_ascii_alphanumeric();
            if at_boundary {
                let prefix_len = prefix.len();
                out.push_str(&url_scrubbed[i..i + prefix_len]);
                out.push_str(" [REDACTED]");
                let mut j = i + prefix_len;
                while j < bytes.len() && !matches!(bytes[j], b'\r' | b'\n' | b',' | b';') {
                    j += 1;
                }
                i = j;
                continue;
            }
        }

        if let Some(&scheme) = AUTH_SCHEMES.iter().find(|&&p| rem_lower.starts_with(p)) {
            let at_boundary = i == 0 || !lower_bytes[i - 1].is_ascii_alphanumeric();
            if at_boundary {
                let scheme_len = scheme.len();
                out.push_str(&url_scrubbed[i..i + scheme_len]);
                out.push_str("[REDACTED]");
                let mut j = i + scheme_len;
                while j < bytes.len()
                    && !bytes[j].is_ascii_whitespace()
                    && !matches!(bytes[j], b')' | b']' | b'}' | b'"' | b'\'' | b',' | b';')
                {
                    j += 1;
                }
                i = j;
                continue;
            }
        }

        if let Some(&tok) = TOKEN_PREFIXES.iter().find(|&&p| rem_lower.starts_with(p)) {
            let at_boundary = i == 0 || !(lower_bytes[i - 1].is_ascii_alphanumeric() || lower_bytes[i - 1] == b'_');
            if at_boundary {
                out.push_str("[REDACTED]");
                let mut j = i + tok.len();
                while j < bytes.len() && is_token_char(bytes[j]) {
                    j += 1;
                }
                i = j;
                continue;
            }
        }

        let ch = url_scrubbed[i..].chars().next().unwrap();
        out.push(ch);
        i += ch.len_utf8();
    }
    out
}

fn deepest_source_summary(error: &reqwest_pool::Error) -> Option<String> {
    let mut cur: Option<&(dyn StdError + 'static)> = StdError::source(error);
    let mut last: Option<String> = None;
    let mut depth = 0;
    while let Some(src) = cur {
        if depth >= 6 {
            break;
        }
        let text = src.to_string();
        if !text.trim().is_empty() {
            last = Some(text);
        }
        cur = src.source();
        depth += 1;
    }
    last
}

fn looks_like_connection_closed(text: &str) -> bool {
    let lower = text.to_ascii_lowercase();
    lower.contains("keep-alive")
        || lower.contains("keepalive")
        || lower.contains("connection closed")
        || lower.contains("connection reset")
        || lower.contains("broken pipe")
        || lower.contains("unexpected eof")
        || lower.contains("end of file before message length reached")
        || lower.contains("closed before message completed")
        || lower.contains("goaway")
        || lower.contains("stream closed")
        || lower.contains("channel closed")
}

fn looks_like_timeout(text: &str) -> bool {
    let lower = text.to_ascii_lowercase();
    lower.contains("timed out") || lower.contains("timeout")
}

pub(crate) fn classify_transport_error(error: &reqwest_pool::Error, source_detail: Option<&str>) -> &'static str {
    if error.is_builder() {
        return "invalid_request";
    }
    if error.is_timeout() || source_detail.is_some_and(looks_like_timeout) {
        return "timeout";
    }
    if error.is_connect() {
        return "connect";
    }
    if error.is_body() {
        return "body_read";
    }
    if source_detail.is_some_and(looks_like_connection_closed) {
        return if error.is_decode() { "body_read" } else { "connection_closed" };
    }
    if error.is_decode() {
        return "decode";
    }
    if error.is_request() {
        return "request";
    }
    "transport"
}

fn format_transport_error(prefix: &str, error: &reqwest_pool::Error) -> String {
    let source_detail = deepest_source_summary(error);
    let kind = classify_transport_error(error, source_detail.as_deref());
    let base = sanitize_error_text(&error.to_string());
    match source_detail {
        Some(detail) => {
            let clean_detail = sanitize_error_text(&detail);
            if clean_detail.is_empty() || base.contains(&clean_detail) {
                format!("{prefix}[{kind}] {base}")
            } else {
                format!("{prefix}[{kind}] {base}: {clean_detail}")
            }
        }
        None => format!("{prefix}[{kind}] {base}"),
    }
}

pub fn send_error(error: &reqwest_pool::Error) -> String {
    // Connect / builder errors fail before a single request byte is written.
    if error.is_connect() || error.is_builder() {
        format_transport_error(NOT_SENT, error)
    } else {
        format_transport_error(MAYBE_SENT, error)
    }
}

pub(crate) fn body_error(error: &reqwest_pool::Error) -> String {
    // Headers were already received from the server, so body read/decode failures are always maybe_sent.
    format_transport_error(MAYBE_SENT, error)
}

pub(crate) fn resolve_request_timeout(timeout_ms: Option<u64>) -> Option<Duration> {
    let ms = timeout_ms?;
    if ms == 0 {
        return None;
    }
    Some(Duration::from_millis(ms).clamp(MIN_REQUEST_TIMEOUT, MAX_EXPLICIT_REQUEST_TIMEOUT))
}

pub(crate) fn is_managed_hop_header(name: &str) -> bool {
    // reqwest / h2 owns these on a pooled HTTP/1.1 or HTTP/2 connection; a caller's copy would
    // conflict or trigger an HTTP/2 PROTOCOL_ERROR stream reset.
    name.eq_ignore_ascii_case("host")
        || name.eq_ignore_ascii_case("content-length")
        || name.eq_ignore_ascii_case("connection")
        || name.eq_ignore_ascii_case("keep-alive")
        || name.eq_ignore_ascii_case("proxy-connection")
        || name.eq_ignore_ascii_case("transfer-encoding")
}

#[derive(Deserialize)]
pub struct HubFetchRequest {
    method: String,
    url: String,
    headers: Vec<(String, String)>,
    data: Option<Vec<u8>>,
    #[serde(default, alias = "timeoutMs")]
    timeout_ms: Option<u64>,
}

#[derive(Deserialize)]
struct HubFetchRequestMeta {
    method: String,
    url: String,
    headers: Vec<(String, String)>,
    #[serde(default, alias = "timeoutMs")]
    timeout_ms: Option<u64>,
}

/// Decode a raw binary request frame (`[u32 BE meta_len][meta JSON][raw body bytes]`)
/// produced by JS `encodePooledRequest` without JSON number-array expansion.
pub(crate) fn decode_request_frame(raw: &[u8]) -> Result<HubFetchRequest, String> {
    if raw.len() < 4 {
        return Err(not_sent("invalid binary request frame: truncated header"));
    }
    let meta_len = u32::from_be_bytes([raw[0], raw[1], raw[2], raw[3]]) as usize;
    let body_offset = 4usize
        .checked_add(meta_len)
        .ok_or_else(|| not_sent("invalid binary request frame: meta length overflow"))?;
    if body_offset > raw.len() {
        return Err(not_sent("invalid binary request frame: truncated meta"));
    }
    // Never include serde_json error details verbatim so Authorization/Cookie header values in
    // malformed meta JSON cannot leak into diagnostic error strings.
    let meta: HubFetchRequestMeta = serde_json::from_slice(&raw[4..body_offset])
        .map_err(|_| not_sent("invalid binary request frame: bad meta json"))?;
    let data = if body_offset < raw.len() {
        Some(raw[body_offset..].to_vec())
    } else {
        None
    };
    Ok(HubFetchRequest {
        method: meta.method,
        url: meta.url,
        headers: meta.headers,
        data,
        timeout_ms: meta.timeout_ms,
    })
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct ResponseMeta {
    status: u16,
    status_text: String,
    url: String,
    headers: Vec<(String, String)>,
}

pub fn frame(meta: &[u8], body: &[u8]) -> Vec<u8> {
    let mut out = Vec::with_capacity(4 + meta.len() + body.len());
    out.extend_from_slice(&(meta.len() as u32).to_be_bytes());
    out.extend_from_slice(meta);
    out.extend_from_slice(body);
    out
}

async fn execute_pooled_fetch(request: HubFetchRequest) -> Result<tauri::ipc::Response, String> {
    let client = CLIENT.as_ref().map_err(not_sent)?;
    let url = reqwest_pool::Url::parse(&request.url).map_err(|_| not_sent("invalid URL"))?;
    if !matches!(url.scheme(), "http" | "https") {
        return Err(not_sent("URL must use http or https"));
    }
    let method = reqwest_pool::Method::from_bytes(request.method.as_bytes())
        .map_err(|_| not_sent("invalid method"))?;
    let mut builder = client.request(method.clone(), url);
    if let Some(timeout) = resolve_request_timeout(request.timeout_ms) {
        builder = builder.timeout(timeout);
    }
    for (name, value) in &request.headers {
        if is_managed_hop_header(name) {
            continue;
        }
        builder = builder.header(name.as_str(), value.as_str());
    }
    match request.data {
        Some(data) => builder = builder.body(data),
        // Same rule as the plugin: a body-less POST / PUT still sends Content-Length: 0.
        None if matches!(method, reqwest_pool::Method::POST | reqwest_pool::Method::PUT) => {
            builder = builder.header("content-length", "0")
        }
        None => {}
    }
    let response = builder.send().await.map_err(|error| send_error(&error))?;
    let status = response.status();
    let meta = ResponseMeta {
        status: status.as_u16(),
        status_text: status.canonical_reason().unwrap_or("").to_string(),
        url: response.url().to_string(),
        headers: response
            .headers()
            .iter()
            .filter_map(|(name, value)| value.to_str().ok().map(|v| (name.to_string(), v.to_string())))
            .collect(),
    };
    let body = response.bytes().await.map_err(|error| body_error(&error))?;
    let meta = serde_json::to_vec(&meta).map_err(|error| format!("{MAYBE_SENT}{error}"))?;
    Ok(tauri::ipc::Response::new(frame(&meta, &body)))
}

#[tauri::command]
pub async fn pooled_fetch(request: HubFetchRequest) -> Result<tauri::ipc::Response, String> {
    execute_pooled_fetch(request).await
}

#[tauri::command]
pub async fn pooled_fetch_bin(request: tauri::ipc::Request<'_>) -> Result<tauri::ipc::Response, String> {
    let parsed = match request.body() {
        tauri::ipc::InvokeBody::Raw(bytes) => decode_request_frame(bytes)?,
        tauri::ipc::InvokeBody::Json(_) => {
            return Err(not_sent("pooled_fetch_bin requires raw binary IPC body"));
        }
    };
    execute_pooled_fetch(parsed).await
}

#[cfg(test)]
mod tests {
    use super::{
        body_error, build_client, build_client_builder, decode_request_frame, frame,
        is_managed_hop_header, resolve_request_timeout, sanitize_error_text, send_error,
        HubFetchRequest, HubHttpConfig, CONNECT_TIMEOUT, HTTP2_KEEP_ALIVE_INTERVAL,
        HTTP2_KEEP_ALIVE_TIMEOUT, HTTP2_KEEP_ALIVE_WHILE_IDLE, MAX_EXPLICIT_REQUEST_TIMEOUT,
        MAYBE_SENT, MIN_REQUEST_TIMEOUT, NOT_SENT, POOL_IDLE_TIMEOUT, REQUEST_TIMEOUT,
        TCP_KEEPALIVE,
    };
    use std::io::{Read, Write};
    use std::net::TcpListener;
    use std::sync::mpsc;
    use std::thread;
    use std::time::Duration;

    #[test]
    fn pooled_fetch_frame_is_length_prefixed_meta_then_body() {
        let out = frame(b"{\"status\":200}", b"hello");
        assert_eq!(&out[..4], &14u32.to_be_bytes());
        assert_eq!(&out[4..18], b"{\"status\":200}");
        assert_eq!(&out[18..], b"hello");
    }

    #[test]
    fn pooled_fetch_connect_failure_is_marked_not_sent() {
        // Nothing listens on port 9 (discard) of loopback in CI; the connect fails before sending.
        let error = tauri::async_runtime::block_on(reqwest_pool::Client::new().get("http://127.0.0.1:9/").send())
            .unwrap_err();
        let message = send_error(&error);
        assert!(message.starts_with(NOT_SENT), "{message}");
        assert!(!message.starts_with(MAYBE_SENT));
        assert!(message.contains("[connect]"), "{message}");
    }

    #[test]
    fn default_http_config_hardens_keepalive_and_preserves_long_transfer_budget() {
        let cfg = HubHttpConfig::default();
        assert_eq!(cfg.connect_timeout, CONNECT_TIMEOUT);
        assert_eq!(cfg.connect_timeout, Duration::from_secs(10));
        assert_eq!(cfg.request_timeout, REQUEST_TIMEOUT);
        assert_eq!(cfg.request_timeout, Duration::from_secs(300));
        assert_eq!(cfg.pool_idle_timeout, POOL_IDLE_TIMEOUT);
        assert_eq!(cfg.pool_idle_timeout, Duration::from_secs(60));
        assert_eq!(cfg.tcp_keepalive, TCP_KEEPALIVE);
        assert_eq!(cfg.tcp_keepalive, Duration::from_secs(30));
        assert_eq!(cfg.http2_keep_alive_interval, HTTP2_KEEP_ALIVE_INTERVAL);
        assert_eq!(cfg.http2_keep_alive_interval, Duration::from_secs(6));
        assert_eq!(cfg.http2_keep_alive_timeout, HTTP2_KEEP_ALIVE_TIMEOUT);
        assert_eq!(cfg.http2_keep_alive_timeout, Duration::from_secs(4));
        // #6235: keep worst-case dead H2 eviction strictly below JS TIMEOUT_MS (12 s).
        assert!(cfg.http2_keep_alive_interval + cfg.http2_keep_alive_timeout < Duration::from_secs(12));
        assert_eq!(cfg.http2_keep_alive_while_idle, HTTP2_KEEP_ALIVE_WHILE_IDLE);
        assert!(cfg.http2_keep_alive_while_idle);
        assert!(build_client(cfg).is_ok());
    }

    #[test]
    fn resolve_request_timeout_clamps_and_keeps_legacy_default() {
        assert_eq!(resolve_request_timeout(None), None);
        assert_eq!(resolve_request_timeout(Some(0)), None);
        assert_eq!(resolve_request_timeout(Some(250)), Some(MIN_REQUEST_TIMEOUT));
        assert_eq!(resolve_request_timeout(Some(12_000)), Some(Duration::from_secs(12)));
        assert_eq!(resolve_request_timeout(Some(600_000)), Some(Duration::from_secs(600)));
        assert_eq!(resolve_request_timeout(Some(999_999)), Some(MAX_EXPLICIT_REQUEST_TIMEOUT));
        assert_eq!(MAX_EXPLICIT_REQUEST_TIMEOUT, Duration::from_secs(900));
    }

    #[test]
    fn decode_request_frame_parses_binary_body_empty_body_and_rejects_malformed_without_leaks() {
        let meta = br#"{"method":"PUT","url":"https://bucket.s3-accelerate.amazonaws.com/k","headers":[["content-type","application/vnd.openxmlformats-officedocument.presentationml.presentation"]],"timeoutMs":600000}"#;
        let payload = vec![0x50u8, 0x4b, 0x03, 0x04, 0xff, 0x00, 0x7f];
        let encoded = frame(meta, &payload);
        let parsed = decode_request_frame(&encoded).expect("valid binary request frame");
        assert_eq!(parsed.method, "PUT");
        assert_eq!(parsed.url, "https://bucket.s3-accelerate.amazonaws.com/k");
        assert_eq!(parsed.timeout_ms, Some(600_000));
        assert_eq!(parsed.data.as_deref(), Some(payload.as_slice()));

        let empty_meta = br#"{"method":"GET","url":"https://hub.example.com/api/status","headers":[]}"#;
        let empty = decode_request_frame(&frame(empty_meta, b"")).expect("empty body frame");
        assert_eq!(empty.method, "GET");
        assert_eq!(empty.data, None);
        assert_eq!(empty.timeout_ms, None);

        let err_short = decode_request_frame(&[0, 1]).err().unwrap();
        assert!(err_short.starts_with(NOT_SENT), "{err_short}");

        let err_trunc = decode_request_frame(&[0, 0, 0, 99, b'{']).err().unwrap();
        assert!(err_trunc.starts_with(NOT_SENT), "{err_trunc}");

        let bad_json_with_secret = br#"{"Authorization":"Bearer utok_LEAK_GUARD_999""#;
        let err_bad = decode_request_frame(&frame(bad_json_with_secret, b"abc")).err().unwrap();
        assert!(err_bad.starts_with(NOT_SENT), "{err_bad}");
        assert!(!err_bad.contains("utok_LEAK_GUARD_999"), "{err_bad}");
    }

    #[test]
    fn hub_fetch_request_deserializes_legacy_and_timeout_ms_variants() {
        let legacy: HubFetchRequest = serde_json::from_str(
            r#"{"method":"GET","url":"https://hub.example.com/api/nodes","headers":[],"data":null}"#,
        )
        .expect("legacy payload");
        assert_eq!(legacy.timeout_ms, None);

        let camel: HubFetchRequest = serde_json::from_str(
            r#"{"method":"GET","url":"https://hub.example.com/api/nodes","headers":[],"data":null,"timeoutMs":15000}"#,
        )
        .expect("camelCase timeoutMs payload");
        assert_eq!(camel.timeout_ms, Some(15_000));

        let snake: HubFetchRequest = serde_json::from_str(
            r#"{"method":"POST","url":"https://hub.example.com/api/tasks","headers":[],"data":[123,125],"timeout_ms":25000}"#,
        )
        .expect("snake_case timeout_ms payload");
        assert_eq!(snake.timeout_ms, Some(25_000));
    }

    #[test]
    fn managed_hop_headers_are_filtered_while_app_headers_pass_through() {
        for blocked in [
            "Host",
            "content-length",
            "Connection",
            "Keep-Alive",
            "Proxy-Connection",
            "Transfer-Encoding",
        ] {
            assert!(is_managed_hop_header(blocked), "{blocked} must be filtered");
        }
        for allowed in ["Authorization", "Accept", "Content-Type", "If-None-Match", "Cookie"] {
            assert!(!is_managed_hop_header(allowed), "{allowed} must pass through");
        }
    }

    #[test]
    fn sanitize_error_text_strips_url_secrets_and_auth_headers() {
        let raw = "error sending request for url (https://alice:hunter2@hub.example.com/api/nodes?token=utok_SECRET_123&x=1): Authorization: Bearer utok_HEADER_456, Cookie: sid=COOKIE_789, ntok_NODE_000";
        let clean = sanitize_error_text(raw);
        assert!(clean.contains("https://hub.example.com/api/nodes"), "{clean}");
        for secret in ["hunter2", "utok_SECRET_123", "utok_HEADER_456", "COOKIE_789", "ntok_NODE_000"] {
            assert!(!clean.contains(secret), "leaked secret {secret} in: {clean}");
        }
    }

    #[test]
    fn stalled_peer_fails_with_structured_timeout_without_leaking_headers_or_query() {
        let listener = TcpListener::bind("127.0.0.1:0").expect("bind loopback");
        let addr = listener.local_addr().expect("local addr");
        let (done_tx, done_rx) = mpsc::channel::<()>();
        let server = thread::spawn(move || {
            if let Ok((_stream, _)) = listener.accept() {
                // Hold the socket open without writing bytes to simulate a half-open dead link.
                let _ = done_rx.recv_timeout(Duration::from_secs(5));
            }
        });

        let url = format!("http://{addr}/api/nodes?token=utok_QUERY_SECRET");
        let error = tauri::async_runtime::block_on(async {
            let client = build_client_builder(HubHttpConfig {
                request_timeout: Duration::from_millis(200),
                ..HubHttpConfig::default()
            })
            .no_proxy()
            .build()
            .expect("build test client");
            client
                .get(&url)
                .header("Authorization", "Bearer utok_HEADER_SECRET")
                .header("Cookie", "sid=COOKIE_SECRET")
                .send()
                .await
        })
        .unwrap_err();
        let _ = done_tx.send(());
        let _ = server.join();

        let message = send_error(&error);
        assert!(message.starts_with(MAYBE_SENT), "{message}");
        assert!(message.contains("[timeout]"), "{message}");
        assert!(!message.contains("utok_QUERY_SECRET"), "{message}");
        assert!(!message.contains("utok_HEADER_SECRET"), "{message}");
        assert!(!message.contains("COOKIE_SECRET"), "{message}");
    }

    #[test]
    fn dropped_socket_and_truncated_body_fail_fast_with_classified_errors() {
        // Case 1: peer accepts and drops before writing any HTTP status line.
        let listener = TcpListener::bind("127.0.0.1:0").expect("bind loopback");
        let addr = listener.local_addr().expect("local addr");
        let server = thread::spawn(move || {
            if let Ok((mut stream, _)) = listener.accept() {
                let mut buf = [0u8; 512];
                let _ = stream.read(&mut buf);
                // Drop immediately without sending response.
            }
        });

        let send_err = tauri::async_runtime::block_on(async {
            let client = build_client_builder(HubHttpConfig::default())
                .no_proxy()
                .build()
                .expect("build test client");
            client.get(format!("http://{addr}/api/health")).send().await
        })
        .unwrap_err();
        let _ = server.join();

        let send_msg = send_error(&send_err);
        assert!(send_msg.starts_with(MAYBE_SENT), "{send_msg}");
        assert!(
            send_msg.contains("[connection_closed]") || send_msg.contains("[request]"),
            "{send_msg}"
        );

        // Case 2: peer sends headers claiming 1024 bytes, writes 7 bytes, then drops mid-body.
        let listener2 = TcpListener::bind("127.0.0.1:0").expect("bind loopback");
        let addr2 = listener2.local_addr().expect("local addr");
        let server2 = thread::spawn(move || {
            if let Ok((mut stream, _)) = listener2.accept() {
                let mut buf = [0u8; 512];
                let _ = stream.read(&mut buf);
                let _ = stream.write_all(b"HTTP/1.1 200 OK\r\nContent-Length: 1024\r\n\r\npartial");
                let _ = stream.flush();
            }
        });

        let body_err = tauri::async_runtime::block_on(async {
            let client = build_client_builder(HubHttpConfig::default())
                .no_proxy()
                .build()
                .expect("build test client");
            let resp = client
                .get(format!("http://{addr2}/api/files/1?token=utok_BODY_SECRET"))
                .send()
                .await
                .expect("headers should arrive");
            resp.bytes().await.unwrap_err()
        });
        let _ = server2.join();

        let body_msg = body_error(&body_err);
        assert!(body_msg.starts_with(MAYBE_SENT), "{body_msg}");
        assert!(body_msg.contains("[body_read]"), "{body_msg}");
        assert!(!body_msg.contains("utok_BODY_SECRET"), "{body_msg}");
    }
}
