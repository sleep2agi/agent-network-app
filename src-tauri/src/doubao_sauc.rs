// Desktop Volcengine Doubao SAUC (2.0 / 1.0) WebSocket ASR fallback (#6679).
//
// Browser/WebView `WebSocket` cannot attach custom `X-Api-*` auth headers during handshake,
// so desktop normally calls the HTTP flash endpoint (`volc.bigasr.auc_turbo`). Newly issued
// Doubao API keys often have ONLY 2.0 streaming (`volc.seedasr.sauc.duration` /
// `volc.seedasr.sauc.concurrent`) enabled, causing HTTP 403 `45000030` on flash.
//
// This command performs the RFC 6455 WebSocket handshake with the exact `X-Api-*` headers
// in Rust over TLS (`wss://`, or loopback `ws://` for local test mocks), speaks the Doubao
// SAUC binary framing protocol (`src/doubao-stream-protocol.ts`), and auto-falls back across
// candidate SAUC resource IDs on HTTP 403 / in-band 45000030.
//
// Security: NEVER log API keys, headers, audio bytes, or raw upstream response bodies.

use base64::Engine as _;
use flate2::{read::GzDecoder, write::GzEncoder, Compression};
use native_tls::{TlsConnector, TlsStream};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use sha1::{Digest, Sha1};
use std::io::{self, Read, Write};
use std::net::{TcpStream, ToSocketAddrs};
use std::time::{Duration, Instant};
use url::Url;
use uuid::Uuid;

const DEFAULT_STREAM_ENDPOINT: &str = "wss://openspeech.bytedance.com/api/v3/sauc/bigmodel_async";
const WS_ACCEPT_GUID: &str = "258EAFA5-E914-47DA-95CA-C5AB0DC85B11";

const KNOWN_RESOURCE_IDS: [&str; 4] = [
    "volc.seedasr.sauc.duration",
    "volc.seedasr.sauc.concurrent",
    "volc.bigasr.sauc.duration",
    "volc.bigasr.sauc.concurrent",
];

const DEFAULT_FALLBACK_CANDIDATES: [&str; 3] = [
    "volc.seedasr.sauc.duration",
    "volc.seedasr.sauc.concurrent",
    "volc.bigasr.sauc.duration",
];

// 16 kHz * 16-bit * mono: 200 ms = 6400 bytes; 60 s = 1,920,000 bytes (cap 2.5 MB).
const CHUNK_BYTES: usize = 6400;
const MAX_PCM_BYTES: usize = 2_500_000;
const MAX_HANDSHAKE_BYTES: usize = 16 * 1024;
const MAX_WS_MESSAGE_BYTES: usize = 2 * 1024 * 1024;
const MAX_GZIP_DECOMPRESSED_BYTES: u64 = 4 * 1024 * 1024;

const CONNECT_TIMEOUT: Duration = Duration::from_secs(6);
const TOTAL_TIMEOUT: Duration = Duration::from_secs(25);

const PROTOCOL_VERSION: u8 = 0b0001;
const HEADER_SIZE_WORDS: u8 = 0b0001;

const MSG_FULL_CLIENT_REQUEST: u8 = 0b0001;
const MSG_AUDIO_ONLY_REQUEST: u8 = 0b0010;
const MSG_FULL_SERVER_RESPONSE: u8 = 0b1001;
const MSG_SERVER_ERROR: u8 = 0b1111;

const FLAG_POS_SEQUENCE: u8 = 0b0001;
const FLAG_LAST_WITH_NEG_SEQUENCE: u8 = 0b0011;

const SERIAL_NONE: u8 = 0b0000;
const SERIAL_JSON: u8 = 0b0001;
const COMPRESS_NONE: u8 = 0b0000;
const COMPRESS_GZIP: u8 = 0b0001;

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DoubaoSaucRequest {
    pub stream_endpoint: Option<String>,
    pub auth_mode: String,
    pub app_id: Option<String>,
    pub access_token: String,
    pub preferred_resource_id: Option<String>,
    pub pcm_base64: String,
}

#[derive(Debug, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct DoubaoSaucResponse {
    pub text: String,
    pub resource_id: String,
}

#[tauri::command]
pub async fn doubao_sauc_transcribe(
    req: DoubaoSaucRequest,
) -> Result<DoubaoSaucResponse, String> {
    tauri::async_runtime::spawn_blocking(move || transcribe_blocking(req))
        .await
        .map_err(|_| "asr:network".to_string())?
}

struct ParsedEndpoint {
    use_tls: bool,
    connect_host: String,
    tls_domain: String,
    host_header: String,
    port: u16,
    request_target: String,
}

fn is_loopback_host(host: &str) -> bool {
    matches!(host, "localhost" | "127.0.0.1" | "::1" | "[::1]")
}

fn is_safe_header_value(val: &str) -> bool {
    !val.bytes().any(|b| b == b'\r' || b == b'\n' || b == 0)
}

fn parse_endpoint(raw: Option<&str>) -> Result<ParsedEndpoint, String> {
    let trimmed = raw.map(str::trim).filter(|s| !s.is_empty());
    let target = trimmed.unwrap_or(DEFAULT_STREAM_ENDPOINT);
    let url = Url::parse(target).map_err(|_| "asr:bad_endpoint".to_string())?;
    if !url.username().is_empty() || url.password().is_some() {
        return Err("asr:bad_endpoint".to_string());
    }
    let host_raw = url.host_str().ok_or_else(|| "asr:bad_endpoint".to_string())?;
    let (use_tls, default_port) = match url.scheme() {
        "wss" => (true, 443u16),
        "ws" => {
            if !is_loopback_host(host_raw) {
                return Err("asr:bad_endpoint".to_string());
            }
            (false, 80u16)
        }
        _ => return Err("asr:bad_endpoint".to_string()),
    };
    let port = url.port().unwrap_or(default_port);
    let connect_host = host_raw
        .strip_prefix('[')
        .and_then(|s| s.strip_suffix(']'))
        .unwrap_or(host_raw)
        .to_string();
    let host_header = if port == default_port {
        host_raw.to_string()
    } else {
        format!("{host_raw}:{port}")
    };
    let mut request_target = url.path().to_string();
    if request_target.is_empty() {
        request_target.push('/');
    }
    if let Some(q) = url.query() {
        request_target.push('?');
        request_target.push_str(q);
    }
    Ok(ParsedEndpoint {
        use_tls,
        tls_domain: connect_host.clone(),
        connect_host,
        host_header,
        port,
        request_target,
    })
}

fn build_candidates(preferred: Option<&str>) -> Vec<&'static str> {
    let mut out: Vec<&'static str> = Vec::with_capacity(4);
    if let Some(pref) = preferred.map(str::trim).filter(|s| !s.is_empty()) {
        if let Some(&known) = KNOWN_RESOURCE_IDS.iter().find(|&&id| id == pref) {
            out.push(known);
        }
    }
    for &id in &DEFAULT_FALLBACK_CANDIDATES {
        if !out.contains(&id) {
            out.push(id);
        }
    }
    out
}

/// Extract raw 16-bit PCM bytes from either a RIFF/WAVE buffer or raw PCM bytes.
fn extract_pcm(input: &[u8]) -> Result<&[u8], String> {
    if input.is_empty() {
        return Err("asr:too_short".to_string());
    }
    let pcm = if input.len() >= 12 && &input[0..4] == b"RIFF" && &input[8..12] == b"WAVE" {
        let mut off = 12usize;
        let mut found: Option<&[u8]> = None;
        while off + 8 <= input.len() {
            let chunk_id = &input[off..off + 4];
            let chunk_size = u32::from_le_bytes([
                input[off + 4],
                input[off + 5],
                input[off + 6],
                input[off + 7],
            ]) as usize;
            off += 8;
            let end = off.saturating_add(chunk_size);
            if chunk_id == b"data" {
                let clamped_end = end.min(input.len());
                found = Some(&input[off..clamped_end]);
                break;
            }
            if end > input.len() {
                return Err("asr:bad_audio".to_string());
            }
            // RIFF chunks are padded to an even byte boundary.
            off = end + (chunk_size & 1);
        }
        found.ok_or_else(|| "asr:bad_audio".to_string())?
    } else {
        input
    };
    if pcm.len() < 2 {
        return Err("asr:too_short".to_string());
    }
    if pcm.len() > MAX_PCM_BYTES {
        return Err("asr:too_long".to_string());
    }
    if pcm.len() % 2 != 0 {
        return Err("asr:bad_audio".to_string());
    }
    Ok(pcm)
}

enum Transport {
    Plain(TcpStream),
    Tls(TlsStream<TcpStream>),
}

impl Transport {
    fn set_io_timeout(&self, timeout: Option<Duration>) -> io::Result<()> {
        let tcp = match self {
            Transport::Plain(s) => s,
            Transport::Tls(s) => s.get_ref(),
        };
        tcp.set_read_timeout(timeout)?;
        tcp.set_write_timeout(timeout)
    }
}

impl Read for Transport {
    fn read(&mut self, buf: &mut [u8]) -> io::Result<usize> {
        match self {
            Transport::Plain(s) => s.read(buf),
            Transport::Tls(s) => s.read(buf),
        }
    }
}

impl Write for Transport {
    fn write(&mut self, buf: &[u8]) -> io::Result<usize> {
        match self {
            Transport::Plain(s) => s.write(buf),
            Transport::Tls(s) => s.write(buf),
        }
    }

    fn flush(&mut self) -> io::Result<()> {
        match self {
            Transport::Plain(s) => s.flush(),
            Transport::Tls(s) => s.flush(),
        }
    }
}

/// Wrapper preserving any bytes already read past `\r\n\r\n` during the HTTP Upgrade handshake.
struct WsConn {
    stream: Transport,
    buf: Vec<u8>,
    pos: usize,
    deadline: Instant,
}

impl WsConn {
    fn new(stream: Transport, leftover: Vec<u8>, deadline: Instant) -> Self {
        Self {
            stream,
            buf: leftover,
            pos: 0,
            deadline,
        }
    }

    fn refresh_timeout(&self) -> Result<(), String> {
        let now = Instant::now();
        if now >= self.deadline {
            return Err("asr:timeout".to_string());
        }
        let rem = self.deadline.saturating_duration_since(now);
        self.stream
            .set_io_timeout(Some(rem))
            .map_err(|_| "asr:network".to_string())
    }

    fn read_exact_bytes(&mut self, dst: &mut [u8]) -> Result<(), String> {
        let mut written = 0usize;
        if self.pos < self.buf.len() {
            let avail = self.buf.len() - self.pos;
            let take = avail.min(dst.len());
            dst[..take].copy_from_slice(&self.buf[self.pos..self.pos + take]);
            self.pos += take;
            written += take;
            if self.pos == self.buf.len() {
                self.buf.clear();
                self.pos = 0;
            }
        }
        while written < dst.len() {
            self.refresh_timeout()?;
            match self.stream.read(&mut dst[written..]) {
                Ok(0) => return Err("asr:network".to_string()),
                Ok(n) => written += n,
                Err(e) if e.kind() == io::ErrorKind::Interrupted => continue,
                Err(e)
                    if e.kind() == io::ErrorKind::TimedOut
                        || e.kind() == io::ErrorKind::WouldBlock =>
                {
                    return Err("asr:timeout".to_string());
                }
                Err(_) => return Err("asr:network".to_string()),
            }
        }
        Ok(())
    }

    fn write_all_bytes(&mut self, src: &[u8]) -> Result<(), String> {
        self.refresh_timeout()?;
        self.stream.write_all(src).map_err(|e| {
            if e.kind() == io::ErrorKind::TimedOut || e.kind() == io::ErrorKind::WouldBlock {
                "asr:timeout".to_string()
            } else {
                "asr:network".to_string()
            }
        })?;
        self.stream.flush().map_err(|_| "asr:network".to_string())
    }

    fn send_frame(&mut self, opcode: u8, payload: &[u8]) -> Result<(), String> {
        let mut frame = Vec::with_capacity(14 + payload.len());
        frame.push(0x80 | (opcode & 0x0f));
        let len = payload.len();
        if len < 126 {
            frame.push(0x80 | (len as u8));
        } else if len <= 65_535 {
            frame.push(0x80 | 126);
            frame.extend_from_slice(&(len as u16).to_be_bytes());
        } else {
            frame.push(0x80 | 127);
            frame.extend_from_slice(&(len as u64).to_be_bytes());
        }
        let mask_uuid = Uuid::new_v4();
        let mask = &mask_uuid.as_bytes()[..4];
        frame.extend_from_slice(mask);
        for (i, &b) in payload.iter().enumerate() {
            frame.push(b ^ mask[i & 3]);
        }
        self.write_all_bytes(&frame)
    }

    fn read_message(&mut self) -> Result<WsMessage, String> {
        let mut assembled: Vec<u8> = Vec::new();
        let mut msg_opcode: Option<u8> = None;

        loop {
            let mut hdr = [0u8; 2];
            self.read_exact_bytes(&mut hdr)?;
            let fin = (hdr[0] & 0x80) != 0;
            let opcode = hdr[0] & 0x0f;
            let masked = (hdr[1] & 0x80) != 0;
            let len_code = hdr[1] & 0x7f;

            let payload_len: usize = if len_code < 126 {
                len_code as usize
            } else if len_code == 126 {
                let mut ext = [0u8; 2];
                self.read_exact_bytes(&mut ext)?;
                u16::from_be_bytes(ext) as usize
            } else {
                let mut ext = [0u8; 8];
                self.read_exact_bytes(&mut ext)?;
                let n = u64::from_be_bytes(ext);
                usize::try_from(n).map_err(|_| "asr:network".to_string())?
            };

            if payload_len > MAX_WS_MESSAGE_BYTES
                || assembled.len().saturating_add(payload_len) > MAX_WS_MESSAGE_BYTES
            {
                return Err("asr:network".to_string());
            }

            let mut mask = [0u8; 4];
            if masked {
                self.read_exact_bytes(&mut mask)?;
            }

            let mut payload = vec![0u8; payload_len];
            if payload_len > 0 {
                self.read_exact_bytes(&mut payload)?;
                if masked {
                    for (i, b) in payload.iter_mut().enumerate() {
                        *b ^= mask[i & 3];
                    }
                }
            }

            match opcode {
                0x8 => {
                    // Close frame
                    let _ = self.send_frame(0x8, &[]);
                    return Ok(WsMessage::Close);
                }
                0x9 => {
                    // Ping -> reply with Pong carrying identical payload
                    let _ = self.send_frame(0xA, &payload);
                    continue;
                }
                0xA => {
                    // Pong -> ignore
                    continue;
                }
                0x1 | 0x2 => {
                    if msg_opcode.is_some() {
                        return Err("asr:network".to_string());
                    }
                    if fin {
                        return Ok(if opcode == 0x2 {
                            WsMessage::Binary(payload)
                        } else {
                            WsMessage::Text
                        });
                    }
                    msg_opcode = Some(opcode);
                    assembled.extend_from_slice(&payload);
                }
                0x0 => {
                    // Continuation
                    let Some(base_op) = msg_opcode else {
                        return Err("asr:network".to_string());
                    };
                    assembled.extend_from_slice(&payload);
                    if fin {
                        return Ok(if base_op == 0x2 {
                            WsMessage::Binary(assembled)
                        } else {
                            WsMessage::Text
                        });
                    }
                }
                _ => return Err("asr:network".to_string()),
            }
        }
    }
}

enum WsMessage {
    Binary(Vec<u8>),
    Text,
    Close,
}

enum AttemptOutcome {
    Ok(String),
    TryNext(String),
    Fatal(String),
}

fn connect_transport(ep: &ParsedEndpoint, deadline: Instant) -> Result<Transport, String> {
    let addrs: Vec<_> = (ep.connect_host.as_str(), ep.port)
        .to_socket_addrs()
        .map_err(|_| "asr:network".to_string())?
        .collect();
    if addrs.is_empty() {
        return Err("asr:network".to_string());
    }
    let mut last_timeout = false;
    let mut tcp_opt: Option<TcpStream> = None;
    for addr in addrs {
        let rem = deadline.saturating_duration_since(Instant::now());
        if rem.is_zero() {
            return Err("asr:timeout".to_string());
        }
        let step_timeout = CONNECT_TIMEOUT.min(rem);
        match TcpStream::connect_timeout(&addr, step_timeout) {
            Ok(s) => {
                tcp_opt = Some(s);
                break;
            }
            Err(e) if e.kind() == io::ErrorKind::TimedOut => {
                last_timeout = true;
            }
            Err(_) => {}
        }
    }
    let tcp = tcp_opt.ok_or_else(|| {
        if last_timeout {
            "asr:timeout".to_string()
        } else {
            "asr:network".to_string()
        }
    })?;
    let _ = tcp.set_nodelay(true);
    let rem = deadline.saturating_duration_since(Instant::now());
    if rem.is_zero() {
        return Err("asr:timeout".to_string());
    }
    tcp.set_read_timeout(Some(rem))
        .map_err(|_| "asr:network".to_string())?;
    tcp.set_write_timeout(Some(rem))
        .map_err(|_| "asr:network".to_string())?;

    if !ep.use_tls {
        return Ok(Transport::Plain(tcp));
    }
    let connector = TlsConnector::new().map_err(|_| "asr:network".to_string())?;
    let tls = connector
        .connect(&ep.tls_domain, tcp)
        .map_err(|_| "asr:network".to_string())?;
    Ok(Transport::Tls(tls))
}

fn compute_ws_accept(sec_ws_key: &str) -> String {
    let mut hasher = Sha1::new();
    hasher.update(sec_ws_key.as_bytes());
    hasher.update(WS_ACCEPT_GUID.as_bytes());
    base64::engine::general_purpose::STANDARD.encode(hasher.finalize())
}

fn find_header_end(buf: &[u8]) -> Option<usize> {
    buf.windows(4).position(|w| w == b"\r\n\r\n").map(|i| i + 4)
}

fn handshake_ws(
    ep: &ParsedEndpoint,
    auth_mode: &str,
    app_id: Option<&str>,
    access_token: &str,
    resource_id: &str,
    deadline: Instant,
) -> Result<WsConn, AttemptOutcome> {
    let mut stream = connect_transport(ep, deadline).map_err(AttemptOutcome::Fatal)?;

    let key_uuid = Uuid::new_v4();
    let sec_ws_key = base64::engine::general_purpose::STANDARD.encode(key_uuid.as_bytes());
    let req_id = Uuid::new_v4().to_string();
    let conn_id = Uuid::new_v4().to_string();

    let mut req_buf = String::with_capacity(512);
    req_buf.push_str(&format!(
        "GET {} HTTP/1.1\r\n\
         Host: {}\r\n\
         Upgrade: websocket\r\n\
         Connection: Upgrade\r\n\
         Sec-WebSocket-Key: {}\r\n\
         Sec-WebSocket-Version: 13\r\n\
         X-Api-Resource-Id: {}\r\n\
         X-Api-Request-Id: {}\r\n\
         X-Api-Connect-Id: {}\r\n\
         X-Api-Sequence: -1\r\n",
        ep.request_target, ep.host_header, sec_ws_key, resource_id, req_id, conn_id
    ));
    if auth_mode == "app-token" {
        let app = app_id.unwrap_or("");
        req_buf.push_str(&format!(
            "X-Api-App-Key: {app}\r\nX-Api-Access-Key: {access_token}\r\n"
        ));
    } else {
        req_buf.push_str(&format!("X-Api-Key: {access_token}\r\n"));
    }
    req_buf.push_str("\r\n");

    stream
        .write_all(req_buf.as_bytes())
        .and_then(|_| stream.flush())
        .map_err(|e| {
            if e.kind() == io::ErrorKind::TimedOut || e.kind() == io::ErrorKind::WouldBlock {
                AttemptOutcome::Fatal("asr:timeout".to_string())
            } else {
                AttemptOutcome::Fatal("asr:network".to_string())
            }
        })?;

    let mut raw = Vec::with_capacity(512);
    let mut tmp = [0u8; 1024];
    let header_end = loop {
        if let Some(pos) = find_header_end(&raw) {
            break pos;
        }
        if raw.len() >= MAX_HANDSHAKE_BYTES {
            return Err(AttemptOutcome::Fatal("asr:network".to_string()));
        }
        let rem = deadline.saturating_duration_since(Instant::now());
        if rem.is_zero() {
            return Err(AttemptOutcome::Fatal("asr:timeout".to_string()));
        }
        let _ = stream.set_io_timeout(Some(rem));
        match stream.read(&mut tmp) {
            Ok(0) => return Err(AttemptOutcome::Fatal("asr:network".to_string())),
            Ok(n) => raw.extend_from_slice(&tmp[..n]),
            Err(e) if e.kind() == io::ErrorKind::Interrupted => continue,
            Err(e)
                if e.kind() == io::ErrorKind::TimedOut || e.kind() == io::ErrorKind::WouldBlock =>
            {
                return Err(AttemptOutcome::Fatal("asr:timeout".to_string()));
            }
            Err(_) => return Err(AttemptOutcome::Fatal("asr:network".to_string())),
        }
    };

    let head_str = String::from_utf8_lossy(&raw[..header_end]);
    let mut lines = head_str.split("\r\n");
    let status_line = lines.next().unwrap_or("");
    let status_code: u16 = status_line
        .split_whitespace()
        .nth(1)
        .and_then(|s| s.parse().ok())
        .ok_or_else(|| AttemptOutcome::Fatal("asr:network".to_string()))?;

    match status_code {
        101 => {
            let expected = compute_ws_accept(&sec_ws_key);
            let mut accept_ok = false;
            for line in lines {
                if let Some((k, v)) = line.split_once(':') {
                    if k.trim().eq_ignore_ascii_case("sec-websocket-accept")
                        && v.trim() == expected
                    {
                        accept_ok = true;
                        break;
                    }
                }
            }
            if !accept_ok {
                return Err(AttemptOutcome::Fatal("asr:network".to_string()));
            }
            let leftover = raw[header_end..].to_vec();
            Ok(WsConn::new(stream, leftover, deadline))
        }
        401 => Err(AttemptOutcome::Fatal("asr:auth_failed:401".to_string())),
        403 => Err(AttemptOutcome::TryNext("asr:not_enabled:403".to_string())),
        429 => Err(AttemptOutcome::Fatal("asr:rate_limited:429".to_string())),
        code => Err(AttemptOutcome::Fatal(format!("asr:upstream_error:{code}"))),
    }
}

fn gzip_compress(data: &[u8]) -> Result<Vec<u8>, String> {
    let mut enc = GzEncoder::new(Vec::new(), Compression::default());
    enc.write_all(data)
        .map_err(|_| "asr:network".to_string())?;
    enc.finish().map_err(|_| "asr:network".to_string())
}

fn gzip_decompress(data: &[u8]) -> Result<Vec<u8>, String> {
    let dec = GzDecoder::new(data);
    let mut out = Vec::new();
    dec.take(MAX_GZIP_DECOMPRESSED_BYTES + 1)
        .read_to_end(&mut out)
        .map_err(|_| "asr:upstream_error".to_string())?;
    if out.len() as u64 > MAX_GZIP_DECOMPRESSED_BYTES {
        return Err("asr:upstream_error".to_string());
    }
    Ok(out)
}

fn header_bytes(msg_type: u8, flags: u8, serial: u8, compression: u8) -> [u8; 4] {
    [
        (PROTOCOL_VERSION << 4) | HEADER_SIZE_WORDS,
        ((msg_type & 0x0f) << 4) | (flags & 0x0f),
        ((serial & 0x0f) << 4) | (compression & 0x0f),
        0x00,
    ]
}

fn encode_sauc_frame(header: [u8; 4], sequence: i32, payload: &[u8]) -> Vec<u8> {
    let mut out = Vec::with_capacity(12 + payload.len());
    out.extend_from_slice(&header);
    out.extend_from_slice(&sequence.to_be_bytes());
    out.extend_from_slice(&(payload.len() as u32).to_be_bytes());
    out.extend_from_slice(payload);
    out
}

fn encode_full_client_request(sequence: i32) -> Result<Vec<u8>, String> {
    let params = json!({
        "user": { "uid": "agent-network-desktop", "platform": "agent-network-app" },
        "audio": { "format": "pcm", "codec": "raw", "rate": 16000, "bits": 16, "channel": 1 },
        "request": {
            "model_name": "bigmodel",
            "enable_itn": true,
            "enable_punc": true,
            "result_type": "full"
        }
    });
    let raw = serde_json::to_vec(&params).map_err(|_| "asr:network".to_string())?;
    let gz = gzip_compress(&raw)?;
    Ok(encode_sauc_frame(
        header_bytes(
            MSG_FULL_CLIENT_REQUEST,
            FLAG_POS_SEQUENCE,
            SERIAL_JSON,
            COMPRESS_GZIP,
        ),
        sequence,
        &gz,
    ))
}

fn encode_audio_request(pcm_chunk: &[u8], sequence: i32, last: bool) -> Result<Vec<u8>, String> {
    let gz = gzip_compress(pcm_chunk)?;
    let seq = sequence.abs();
    let (flags, wire_seq) = if last {
        (FLAG_LAST_WITH_NEG_SEQUENCE, -seq)
    } else {
        (FLAG_POS_SEQUENCE, seq)
    };
    Ok(encode_sauc_frame(
        header_bytes(MSG_AUDIO_ONLY_REQUEST, flags, SERIAL_NONE, COMPRESS_GZIP),
        wire_seq,
        &gz,
    ))
}

enum DecodedServerFrame {
    Response { last: bool, text: Option<String> },
    Error { code: u32 },
}

fn extract_result_text(v: &Value) -> Option<String> {
    let r = v.get("result")?;
    match r {
        Value::Object(map) => map.get("text").and_then(Value::as_str).map(String::from),
        Value::Array(arr) => {
            let mut joined = String::new();
            for item in arr {
                if let Some(t) = item.get("text").and_then(Value::as_str) {
                    joined.push_str(t);
                }
            }
            if joined.is_empty() {
                None
            } else {
                Some(joined)
            }
        }
        _ => None,
    }
}

fn decode_server_frame(b: &[u8]) -> Result<DecodedServerFrame, String> {
    if b.len() < 4 {
        return Err("asr:upstream_error".to_string());
    }
    if (b[0] >> 4) != PROTOCOL_VERSION {
        return Err("asr:upstream_error".to_string());
    }
    let header_len = ((b[0] & 0x0f) as usize) * 4;
    if header_len < 4 || b.len() < header_len {
        return Err("asr:upstream_error".to_string());
    }
    let msg_type = b[1] >> 4;
    let flags = b[1] & 0x0f;
    let serialization = b[2] >> 4;
    let compression = b[2] & 0x0f;
    let mut off = header_len;

    if msg_type == MSG_SERVER_ERROR {
        if b.len() < off + 4 {
            return Err("asr:upstream_error".to_string());
        }
        let code = u32::from_be_bytes([b[off], b[off + 1], b[off + 2], b[off + 3]]);
        return Ok(DecodedServerFrame::Error { code });
    }
    if msg_type != MSG_FULL_SERVER_RESPONSE {
        return Err("asr:upstream_error".to_string());
    }

    let mut sequence: Option<i32> = None;
    if (flags & 0b0001) != 0 {
        if b.len() < off + 4 {
            return Err("asr:upstream_error".to_string());
        }
        sequence = Some(i32::from_be_bytes([
            b[off],
            b[off + 1],
            b[off + 2],
            b[off + 3],
        ]));
        off += 4;
    }
    if (flags & 0b0100) != 0 {
        // Optional event number field
        if b.len() < off + 4 {
            return Err("asr:upstream_error".to_string());
        }
        off += 4;
    }
    let last = (flags & 0b0010) != 0 || sequence.is_some_and(|s| s < 0);
    if b.len() < off + 4 {
        return Err("asr:upstream_error".to_string());
    }
    let size = u32::from_be_bytes([b[off], b[off + 1], b[off + 2], b[off + 3]]) as usize;
    off += 4;
    if b.len() < off + size {
        return Err("asr:upstream_error".to_string());
    }
    let payload_slice = &b[off..off + size];
    if size == 0 || serialization != SERIAL_JSON {
        return Ok(DecodedServerFrame::Response { last, text: None });
    }

    let json_bytes: std::borrow::Cow<[u8]> = match compression {
        COMPRESS_NONE => std::borrow::Cow::Borrowed(payload_slice),
        COMPRESS_GZIP => std::borrow::Cow::Owned(gzip_decompress(payload_slice)?),
        _ => return Err("asr:upstream_error".to_string()),
    };
    let val: Value =
        serde_json::from_slice(&json_bytes).map_err(|_| "asr:upstream_error".to_string())?;
    Ok(DecodedServerFrame::Response {
        last,
        text: extract_result_text(&val),
    })
}

fn map_sauc_error_code(code: u32) -> AttemptOutcome {
    match code {
        45000030 => AttemptOutcome::TryNext("asr:not_enabled:45000030".to_string()),
        45000010 => AttemptOutcome::Fatal("asr:auth_failed:45000010".to_string()),
        45000002 => AttemptOutcome::Ok(String::new()),
        55000031 => AttemptOutcome::Fatal("asr:rate_limited:55000031".to_string()),
        _ => AttemptOutcome::Fatal(format!("asr:upstream_error:{code}")),
    }
}

fn run_single_attempt(
    ep: &ParsedEndpoint,
    auth_mode: &str,
    app_id: Option<&str>,
    access_token: &str,
    resource_id: &str,
    pcm: &[u8],
    deadline: Instant,
) -> AttemptOutcome {
    let mut ws = match handshake_ws(ep, auth_mode, app_id, access_token, resource_id, deadline) {
        Ok(conn) => conn,
        Err(outcome) => return outcome,
    };

    // 1. Send full client request (seq = 1)
    let init_frame = match encode_full_client_request(1) {
        Ok(f) => f,
        Err(e) => return AttemptOutcome::Fatal(e),
    };
    if let Err(e) = ws.send_frame(0x2, &init_frame) {
        return AttemptOutcome::Fatal(e);
    }

    // 2. Read initial server ack before streaming audio so in-band 45000030 triggers fallback cleanly.
    let mut latest_text = String::new();
    loop {
        match ws.read_message() {
            Ok(WsMessage::Binary(data)) => match decode_server_frame(&data) {
                Ok(DecodedServerFrame::Error { code }) => return map_sauc_error_code(code),
                Ok(DecodedServerFrame::Response { last, text }) => {
                    if let Some(t) = text {
                        latest_text = t;
                    }
                    if last {
                        let _ = ws.send_frame(0x8, &[]);
                        return AttemptOutcome::Ok(latest_text);
                    }
                    break;
                }
                Err(e) => return AttemptOutcome::Fatal(e),
            },
            Ok(WsMessage::Text) => continue,
            Ok(WsMessage::Close) => return AttemptOutcome::Fatal("asr:network".to_string()),
            Err(e) => return AttemptOutcome::Fatal(e),
        }
    }

    // 3. Stream PCM in 6400-byte (200ms) gzip chunks; final chunk uses flags=0x03 and negative seq.
    let total_chunks = pcm.chunks(CHUNK_BYTES).len();
    for (idx, chunk) in pcm.chunks(CHUNK_BYTES).enumerate() {
        let seq = (idx as i32) + 2;
        let is_last = idx + 1 == total_chunks;
        let frame = match encode_audio_request(chunk, seq, is_last) {
            Ok(f) => f,
            Err(e) => return AttemptOutcome::Fatal(e),
        };
        if let Err(e) = ws.send_frame(0x2, &frame) {
            return AttemptOutcome::Fatal(e);
        }
    }

    // 4. Read server frames until final packet (flags & 0x02 or negative sequence).
    loop {
        match ws.read_message() {
            Ok(WsMessage::Binary(data)) => match decode_server_frame(&data) {
                Ok(DecodedServerFrame::Error { code }) => return map_sauc_error_code(code),
                Ok(DecodedServerFrame::Response { last, text }) => {
                    if let Some(t) = text {
                        latest_text = t;
                    }
                    if last {
                        let _ = ws.send_frame(0x8, &[]);
                        return AttemptOutcome::Ok(latest_text);
                    }
                }
                Err(e) => return AttemptOutcome::Fatal(e),
            },
            Ok(WsMessage::Text) => continue,
            Ok(WsMessage::Close) => {
                if !latest_text.is_empty() {
                    return AttemptOutcome::Ok(latest_text);
                }
                return AttemptOutcome::Fatal("asr:network".to_string());
            }
            Err(e) => return AttemptOutcome::Fatal(e),
        }
    }
}

fn transcribe_blocking(req: DoubaoSaucRequest) -> Result<DoubaoSaucResponse, String> {
    let ep = parse_endpoint(req.stream_endpoint.as_deref())?;
    let auth_mode = req.auth_mode.trim();
    if auth_mode != "api-key" && auth_mode != "app-token" {
        return Err("asr:not_configured".to_string());
    }
    let access_token = req.access_token.trim();
    if access_token.is_empty() || !is_safe_header_value(access_token) {
        return Err("asr:not_configured".to_string());
    }
    let app_id = req.app_id.as_deref().map(str::trim);
    if auth_mode == "app-token" {
        let Some(id) = app_id.filter(|s| !s.is_empty()) else {
            return Err("asr:not_configured".to_string());
        };
        if !is_safe_header_value(id) {
            return Err("asr:not_configured".to_string());
        }
    }

    let raw_bytes = base64::engine::general_purpose::STANDARD
        .decode(req.pcm_base64.trim().as_bytes())
        .map_err(|_| "asr:bad_audio".to_string())?;
    let pcm = extract_pcm(&raw_bytes)?;

    let candidates = build_candidates(req.preferred_resource_id.as_deref());
    let deadline = Instant::now() + TOTAL_TIMEOUT;
    let mut last_not_enabled = "asr:not_enabled:403".to_string();

    for resource_id in candidates {
        match run_single_attempt(
            &ep,
            auth_mode,
            app_id,
            access_token,
            resource_id,
            pcm,
            deadline,
        ) {
            AttemptOutcome::Ok(text) => {
                return Ok(DoubaoSaucResponse {
                    text: text.trim().to_string(),
                    resource_id: resource_id.to_string(),
                });
            }
            AttemptOutcome::TryNext(err) => {
                last_not_enabled = err;
            }
            AttemptOutcome::Fatal(err) => return Err(err),
        }
    }

    Err(last_not_enabled)
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::net::TcpListener;
    use std::sync::{
        atomic::{AtomicUsize, Ordering},
        Arc, Mutex,
    };
    use std::thread;

    fn read_http_request(stream: &mut TcpStream) -> String {
        let mut buf = Vec::new();
        let mut tmp = [0u8; 1024];
        loop {
            let n = stream.read(&mut tmp).expect("read http req");
            assert!(n > 0, "unexpected eof during handshake");
            buf.extend_from_slice(&tmp[..n]);
            if find_header_end(&buf).is_some() {
                break;
            }
        }
        String::from_utf8_lossy(&buf).into_owned()
    }

    fn header_value<'a>(req: &'a str, name: &str) -> Option<&'a str> {
        for line in req.split("\r\n").skip(1) {
            if let Some((k, v)) = line.split_once(':') {
                if k.trim().eq_ignore_ascii_case(name) {
                    return Some(v.trim());
                }
            }
        }
        None
    }

    fn server_read_ws_binary(stream: &mut TcpStream) -> Vec<u8> {
        let mut hdr = [0u8; 2];
        stream.read_exact(&mut hdr).expect("ws hdr");
        assert_eq!(hdr[0] & 0x0f, 0x2, "expected binary frame");
        assert_ne!(hdr[1] & 0x80, 0, "client frame must be masked");
        let len_code = hdr[1] & 0x7f;
        let len: usize = if len_code < 126 {
            len_code as usize
        } else if len_code == 126 {
            let mut ext = [0u8; 2];
            stream.read_exact(&mut ext).expect("ws len16");
            u16::from_be_bytes(ext) as usize
        } else {
            let mut ext = [0u8; 8];
            stream.read_exact(&mut ext).expect("ws len64");
            u64::from_be_bytes(ext) as usize
        };
        let mut mask = [0u8; 4];
        stream.read_exact(&mut mask).expect("ws mask");
        let mut payload = vec![0u8; len];
        if len > 0 {
            stream.read_exact(&mut payload).expect("ws payload");
            for (i, b) in payload.iter_mut().enumerate() {
                *b ^= mask[i & 3];
            }
        }
        payload
    }

    fn server_send_ws_binary(stream: &mut TcpStream, payload: &[u8]) {
        let mut out = Vec::with_capacity(10 + payload.len());
        out.push(0x82); // FIN + Binary, unmasked
        if payload.len() < 126 {
            out.push(payload.len() as u8);
        } else if payload.len() <= 65_535 {
            out.push(126);
            out.extend_from_slice(&(payload.len() as u16).to_be_bytes());
        } else {
            out.push(127);
            out.extend_from_slice(&(payload.len() as u64).to_be_bytes());
        }
        out.extend_from_slice(payload);
        stream.write_all(&out).expect("send ws binary");
        stream.flush().expect("flush ws binary");
    }

    fn encode_mock_server_response(json_val: &Value, seq: i32, last: bool, gzip: bool) -> Vec<u8> {
        let raw = serde_json::to_vec(json_val).unwrap();
        let (comp, payload) = if gzip {
            (COMPRESS_GZIP, gzip_compress(&raw).unwrap())
        } else {
            (COMPRESS_NONE, raw)
        };
        let (flags, wire_seq) = if last {
            (FLAG_LAST_WITH_NEG_SEQUENCE, -seq.abs())
        } else {
            (FLAG_POS_SEQUENCE, seq.abs())
        };
        encode_sauc_frame(
            header_bytes(MSG_FULL_SERVER_RESPONSE, flags, SERIAL_JSON, comp),
            wire_seq,
            &payload,
        )
    }

    fn encode_mock_server_error(code: u32) -> Vec<u8> {
        let msg = b"requested resource not granted";
        let mut out = Vec::with_capacity(12 + msg.len());
        out.extend_from_slice(&header_bytes(MSG_SERVER_ERROR, 0, SERIAL_JSON, COMPRESS_NONE));
        out.extend_from_slice(&code.to_be_bytes());
        out.extend_from_slice(&(msg.len() as u32).to_be_bytes());
        out.extend_from_slice(msg);
        out
    }

    fn build_wav(pcm: &[u8]) -> Vec<u8> {
        let mut wav = Vec::with_capacity(44 + pcm.len());
        wav.extend_from_slice(b"RIFF");
        wav.extend_from_slice(&((36 + pcm.len()) as u32).to_le_bytes());
        wav.extend_from_slice(b"WAVE");
        wav.extend_from_slice(b"fmt ");
        wav.extend_from_slice(&16u32.to_le_bytes());
        wav.extend_from_slice(&1u16.to_le_bytes()); // PCM
        wav.extend_from_slice(&1u16.to_le_bytes()); // mono
        wav.extend_from_slice(&16000u32.to_le_bytes()); // sample rate
        wav.extend_from_slice(&32000u32.to_le_bytes()); // byte rate
        wav.extend_from_slice(&2u16.to_le_bytes()); // block align
        wav.extend_from_slice(&16u16.to_le_bytes()); // bits per sample
        wav.extend_from_slice(b"data");
        wav.extend_from_slice(&(pcm.len() as u32).to_le_bytes());
        wav.extend_from_slice(pcm);
        wav
    }

    #[test]
    fn fallback_403_to_2_0_duration_and_gzip_roundtrip() {
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let addr = listener.local_addr().unwrap();
        let seen_resources = Arc::new(Mutex::new(Vec::<String>::new()));
        let seen_clone = Arc::clone(&seen_resources);

        // Prepare WAV containing 10,000 bytes of PCM (2 chunks: 6400 + 3600)
        let pcm: Vec<u8> = (0..10_000).map(|i| (i % 251) as u8).collect();
        let expected_pcm = pcm.clone();
        let wav = build_wav(&pcm);

        let handle = thread::spawn(move || {
            // Attempt 1: preferred 1.0 resource -> 403
            let (mut s1, _) = listener.accept().unwrap();
            let req1 = read_http_request(&mut s1);
            let rid1 = header_value(&req1, "x-api-resource-id").unwrap().to_string();
            seen_clone.lock().unwrap().push(rid1);
            assert_eq!(header_value(&req1, "x-api-key"), Some("secret-api-key-1234"));
            assert_eq!(header_value(&req1, "x-api-sequence"), Some("-1"));
            s1.write_all(b"HTTP/1.1 403 Forbidden\r\nContent-Length: 0\r\n\r\n")
                .unwrap();
            drop(s1);

            // Attempt 2: 2.0 duration -> 101 + full SAUC exchange
            let (mut s2, _) = listener.accept().unwrap();
            let req2 = read_http_request(&mut s2);
            let rid2 = header_value(&req2, "x-api-resource-id").unwrap().to_string();
            seen_clone.lock().unwrap().push(rid2);
            let ws_key = header_value(&req2, "sec-websocket-key").unwrap();
            let accept = compute_ws_accept(ws_key);
            let resp = format!(
                "HTTP/1.1 101 Switching Protocols\r\n\
                 Upgrade: websocket\r\n\
                 Connection: Upgrade\r\n\
                 Sec-WebSocket-Accept: {accept}\r\n\r\n"
            );
            s2.write_all(resp.as_bytes()).unwrap();
            s2.flush().unwrap();

            // Read full client request (seq = 1, gzipped JSON)
            let f1 = server_read_ws_binary(&mut s2);
            assert_eq!(f1[0], 0x11);
            assert_eq!(f1[1], 0x11);
            assert_eq!(f1[2], 0x11);
            let seq1 = i32::from_be_bytes([f1[4], f1[5], f1[6], f1[7]]);
            assert_eq!(seq1, 1);
            let len1 = u32::from_be_bytes([f1[8], f1[9], f1[10], f1[11]]) as usize;
            let json_bytes = gzip_decompress(&f1[12..12 + len1]).unwrap();
            let parsed: Value = serde_json::from_slice(&json_bytes).unwrap();
            assert_eq!(parsed["audio"]["rate"], 16000);
            assert_eq!(parsed["request"]["model_name"], "bigmodel");

            // Send ack (uncompressed)
            let ack = encode_mock_server_response(&json!({}), 1, false, false);
            server_send_ws_binary(&mut s2, &ack);

            // Read 2 audio chunks and reassemble PCM
            let mut got_pcm = Vec::new();
            let mut saw_last = false;
            for expected_seq in [2i32, -3i32] {
                let fa = server_read_ws_binary(&mut s2);
                assert_eq!(fa[1] >> 4, MSG_AUDIO_ONLY_REQUEST);
                let seq = i32::from_be_bytes([fa[4], fa[5], fa[6], fa[7]]);
                assert_eq!(seq, expected_seq);
                if seq < 0 {
                    assert_eq!(fa[1] & 0x0f, FLAG_LAST_WITH_NEG_SEQUENCE);
                    saw_last = true;
                }
                let plen = u32::from_be_bytes([fa[8], fa[9], fa[10], fa[11]]) as usize;
                let chunk = gzip_decompress(&fa[12..12 + plen]).unwrap();
                got_pcm.extend_from_slice(&chunk);
            }
            assert!(saw_last);
            assert_eq!(got_pcm, expected_pcm);

            // Send interim + final gzipped server response
            let interim = encode_mock_server_response(
                &json!({ "result": { "text": "你好" } }),
                2,
                false,
                true,
            );
            server_send_ws_binary(&mut s2, &interim);
            let final_msg = encode_mock_server_response(
                &json!({ "result": { "text": "你好，世界！" } }),
                3,
                true,
                true,
            );
            server_send_ws_binary(&mut s2, &final_msg);
        });

        let res = transcribe_blocking(DoubaoSaucRequest {
            stream_endpoint: Some(format!("ws://{addr}/api/v3/sauc/bigmodel_async")),
            auth_mode: "api-key".to_string(),
            app_id: None,
            access_token: "secret-api-key-1234".to_string(),
            preferred_resource_id: Some("volc.bigasr.sauc.duration".to_string()),
            pcm_base64: base64::engine::general_purpose::STANDARD.encode(&wav),
        })
        .expect("sauc fallback should succeed");

        handle.join().unwrap();
        assert_eq!(res.text, "你好，世界！");
        assert_eq!(res.resource_id, "volc.seedasr.sauc.duration");
        assert_eq!(
            *seen_resources.lock().unwrap(),
            vec![
                "volc.bigasr.sauc.duration".to_string(),
                "volc.seedasr.sauc.duration".to_string()
            ]
        );
    }

    #[test]
    fn in_band_45000030_triggers_fallback_to_concurrent() {
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let addr = listener.local_addr().unwrap();
        let pcm = vec![0u8; 3200];

        let handle = thread::spawn(move || {
            // Attempt 1: 2.0 duration accepts WS but immediately sends in-band 45000030
            let (mut s1, _) = listener.accept().unwrap();
            let req1 = read_http_request(&mut s1);
            assert_eq!(
                header_value(&req1, "x-api-resource-id"),
                Some("volc.seedasr.sauc.duration")
            );
            let accept1 = compute_ws_accept(header_value(&req1, "sec-websocket-key").unwrap());
            s1.write_all(
                format!(
                    "HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: {accept1}\r\n\r\n"
                )
                .as_bytes(),
            )
            .unwrap();
            let _ = server_read_ws_binary(&mut s1);
            server_send_ws_binary(&mut s1, &encode_mock_server_error(45000030));
            drop(s1);

            // Attempt 2: 2.0 concurrent succeeds
            let (mut s2, _) = listener.accept().unwrap();
            let req2 = read_http_request(&mut s2);
            assert_eq!(
                header_value(&req2, "x-api-resource-id"),
                Some("volc.seedasr.sauc.concurrent")
            );
            assert_eq!(header_value(&req2, "x-api-app-key"), Some("app-999"));
            assert_eq!(header_value(&req2, "x-api-access-key"), Some("tok-888"));
            let accept2 = compute_ws_accept(header_value(&req2, "sec-websocket-key").unwrap());
            s2.write_all(
                format!(
                    "HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: {accept2}\r\n\r\n"
                )
                .as_bytes(),
            )
            .unwrap();
            let _ = server_read_ws_binary(&mut s2);
            server_send_ws_binary(&mut s2, &encode_mock_server_response(&json!({}), 1, false, false));
            let _ = server_read_ws_binary(&mut s2);
            server_send_ws_binary(
                &mut s2,
                &encode_mock_server_response(&json!({ "result": [{ "text": "并发版成功" }] }), 2, true, false),
            );
        });

        let res = transcribe_blocking(DoubaoSaucRequest {
            stream_endpoint: Some(format!("ws://{addr}/sauc")),
            auth_mode: "app-token".to_string(),
            app_id: Some("app-999".to_string()),
            access_token: "tok-888".to_string(),
            preferred_resource_id: None,
            pcm_base64: base64::engine::general_purpose::STANDARD.encode(&pcm),
        })
        .expect("in-band 45000030 should fall back to 2.0 concurrent");

        handle.join().unwrap();
        assert_eq!(res.text, "并发版成功");
        assert_eq!(res.resource_id, "volc.seedasr.sauc.concurrent");
    }

    #[test]
    fn http_401_short_circuits_without_retrying() {
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let addr = listener.local_addr().unwrap();
        let hits = Arc::new(AtomicUsize::new(0));
        let hits_clone = Arc::clone(&hits);

        let handle = thread::spawn(move || {
            let (mut s, _) = listener.accept().unwrap();
            hits_clone.fetch_add(1, Ordering::SeqCst);
            let _ = read_http_request(&mut s);
            s.write_all(b"HTTP/1.1 401 Unauthorized\r\nContent-Length: 0\r\n\r\n")
                .unwrap();
        });

        let err = transcribe_blocking(DoubaoSaucRequest {
            stream_endpoint: Some(format!("ws://{addr}/sauc")),
            auth_mode: "api-key".to_string(),
            app_id: None,
            access_token: "bad-key".to_string(),
            preferred_resource_id: None,
            pcm_base64: base64::engine::general_purpose::STANDARD.encode(&[0u8; 640]),
        })
        .unwrap_err();

        handle.join().unwrap();
        assert_eq!(err, "asr:auth_failed:401");
        assert_eq!(hits.load(Ordering::SeqCst), 1);
    }

    #[test]
    fn all_403_returns_not_enabled() {
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let addr = listener.local_addr().unwrap();
        let hits = Arc::new(AtomicUsize::new(0));
        let hits_clone = Arc::clone(&hits);

        let handle = thread::spawn(move || {
            for _ in 0..3 {
                let (mut s, _) = listener.accept().unwrap();
                hits_clone.fetch_add(1, Ordering::SeqCst);
                let _ = read_http_request(&mut s);
                s.write_all(b"HTTP/1.1 403 Forbidden\r\nContent-Length: 0\r\n\r\n")
                    .unwrap();
            }
        });

        let err = transcribe_blocking(DoubaoSaucRequest {
            stream_endpoint: Some(format!("ws://{addr}/sauc")),
            auth_mode: "api-key".to_string(),
            app_id: None,
            access_token: "valid-key-but-none-enabled".to_string(),
            preferred_resource_id: None,
            pcm_base64: base64::engine::general_purpose::STANDARD.encode(&[0u8; 640]),
        })
        .unwrap_err();

        handle.join().unwrap();
        assert_eq!(err, "asr:not_enabled:403");
        assert_eq!(hits.load(Ordering::SeqCst), 3);
    }

    #[test]
    fn rejects_non_loopback_ws_and_header_injection() {
        assert_eq!(
            parse_endpoint(Some("ws://openspeech.bytedance.com/api/v3/sauc/bigmodel_async"))
                .err()
                .as_deref(),
            Some("asr:bad_endpoint")
        );
        assert!(parse_endpoint(None).is_ok());
        assert!(parse_endpoint(Some("ws://127.0.0.1:8080/test")).is_ok());

        let err = transcribe_blocking(DoubaoSaucRequest {
            stream_endpoint: Some("ws://127.0.0.1:1/test".to_string()),
            auth_mode: "api-key".to_string(),
            app_id: None,
            access_token: "bad\r\nX-Injected: 1".to_string(),
            preferred_resource_id: None,
            pcm_base64: base64::engine::general_purpose::STANDARD.encode(&[0u8; 640]),
        })
        .unwrap_err();
        assert_eq!(err, "asr:not_configured");
    }

    #[test]
    fn extract_pcm_strips_wav_and_handles_extra_chunks() {
        let raw_pcm = vec![1u8, 2, 3, 4, 5, 6];
        let mut wav = Vec::new();
        wav.extend_from_slice(b"RIFF");
        wav.extend_from_slice(&0u32.to_le_bytes());
        wav.extend_from_slice(b"WAVE");
        wav.extend_from_slice(b"JUNK");
        wav.extend_from_slice(&3u32.to_le_bytes()); // odd size -> 1 pad byte
        wav.extend_from_slice(&[9u8, 8, 7, 0]);
        wav.extend_from_slice(b"data");
        wav.extend_from_slice(&(raw_pcm.len() as u32).to_le_bytes());
        wav.extend_from_slice(&raw_pcm);

        assert_eq!(extract_pcm(&wav).unwrap(), raw_pcm.as_slice());
        assert_eq!(extract_pcm(&raw_pcm).unwrap(), raw_pcm.as_slice());
        assert_eq!(extract_pcm(&[]).unwrap_err(), "asr:too_short");
        assert_eq!(extract_pcm(&[1u8, 2, 3]).unwrap_err(), "asr:bad_audio");
    }
}
