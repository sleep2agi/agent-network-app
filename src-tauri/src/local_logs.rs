//! 桌面端同机节点日志本机直连（#5987）：
//!
//! 安全与体验硬约束：
//! 1. **单一专用命令，前端零路径参数**：仅暴露 `read_node_log(req)`，前端严禁传路径。
//!    Rust 侧仅在受控 anet 节点根目录下按 `node_id` 推导目标目录，且 `canonicalize` 后必须仍位于该根目录内
//!    （彻底阻断 `../` 路径穿越与软链逃逸）。
//! 2. **同机双重核验（#5988 可信本地配置）**：Hub 可见性核验所需的 `server_url` / `token` 严格由 Rust 侧从桌面端
//!    本地登录配置（`~/.anet/app/profiles/index.json` + OS 钥匙串）直接读取，命令入参绝不接受渲染层传入的
//!    `server_url` / `token`（最多接受可选 `profile_id` / `network_id` 标识）；本机节点目录存在匹配 `node_id` 的
//!    `config.json` **且**该 `node_id` 在 Hub 返回的当前登录用户可见节点列表中；看不到的节点即使本机有日志也绝不返回。
//!    断网时仅允许当前登录用户此前经 Hub 核验过的节点使用受限本地授权缓存（按 `sha256(server_url|token|network_id)` 严格隔离）。
//! 3. **Rust 侧统一脱敏**：复用 `agent-node`（`credential-redaction.ts` + `node-logs.ts`）同口径凭据脱敏规则，
//!    读出字节即脱敏，`level` / `grep` 过滤严格在脱敏后执行。
//! 4. **尾部按块分页 + OS 原生零轮询监听**：大日志只读尾部 256 KiB 分块，向上翻页按字节游标 `cursor` 增量前翻，
//!    绝不一次读全文件；实时跟随使用 `notify` crate（macOS FSEvents / Windows ReadDirectoryChangesW / Linux inotify）
//!    按字节偏移增量推 Tauri Event，支持跨零点切换与关闭释放。

use chrono::{Local, NaiveDate, NaiveTime, TimeZone};
use notify::{Event, RecommendedWatcher, RecursiveMode, Watcher};
use regex::{Captures, Regex};
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::{
    collections::{HashMap, HashSet},
    fs::{self, File},
    io::{Read, Seek, SeekFrom, Write},
    path::{Component, Path, PathBuf},
    sync::{
        atomic::{AtomicBool, AtomicU64, Ordering},
        mpsc, Arc, LazyLock, Mutex,
    },
    thread,
    time::{Duration, SystemTime, UNIX_EPOCH},
};
use tauri::Emitter;

pub const LOCAL_LOGS_DEFAULT_LINES: usize = 500;
pub const LOCAL_LOGS_MAX_LINES: usize = 20_000;
pub const LOCAL_LOGS_GREP_MAX: usize = 200;
/// 单次尾部/翻页默认读取块大小（256 KiB），避免大文件一次全读。
pub const LOCAL_LOGS_CHUNK_BYTES: u64 = 256 * 1024;
/// 单次调用在有过滤条件时最多向后扫描的字节上限（2 MiB）。
pub const LOCAL_LOGS_MAX_SCAN_BYTES: u64 = 2 * 1024 * 1024;
/// 最多向前覆盖最近 14 天的日期日志。
pub const LOCAL_LOGS_MAX_DATED_FILES: usize = 14;
/// 单行最长字符数（与 agent-node node-logs.ts 对齐）。
pub const LOGS_LINE_MAX_CHARS: usize = 4_000;
pub const LOG_REDACTED: &str = "[REDACTED]";

const MAX_CONFIG_JSON_BYTES: u64 = 64 * 1024;
const MAX_LOCAL_IPC_JSON_BYTES: u64 = 16 * 1024;
const MAX_SECRETS_ENV_BYTES: u64 = 256 * 1024;
const MAX_SCAN_ENTRIES: usize = 128;
const MAX_ACTIVE_WATCHES: usize = 8;
const ONLINE_VERIFY_TTL_SECS: u64 = 30;
const OFFLINE_GRANT_TTL_SECS: u64 = 7 * 24 * 3600;
pub(crate) const HUB_VERIFY_TIMEOUT_MS: u64 = 8_000;
const LOCAL_LOGS_EVENT_NAME: &str = "local-node-logs-event";

static LINE_RE: LazyLock<Regex> =
    LazyLock::new(|| Regex::new(r"^\[(\d{2}):(\d{2}):(\d{2})\] \[(DEBUG|INFO|WARN|ERROR)\s*\]").unwrap());
static DATED_RE: LazyLock<Regex> =
    LazyLock::new(|| Regex::new(r"^(\d{4})-(\d{2})-(\d{2})\.log$").unwrap());
static START_RE: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"^start-.*\.log$").unwrap());
static SECRET_KEY_RE: LazyLock<Regex> =
    LazyLock::new(|| Regex::new(r"(?i)token|key|secret|password|passwd|pwd").unwrap());

// ── 脱敏正则（复用 agent-node credential-redaction.ts + node-logs.ts 同一套规则）──
const SECRET_KEY_WORD: &str =
    r"(?:token|secret|password|passwd|pwd|api[_-]?key|access[_-]?key|private[_-]?key|client[_-]?key|key)";

static RE_COMMHUB_TOK: LazyLock<Regex> =
    LazyLock::new(|| Regex::new(r"\b(ntok|utok|atok)_[A-Za-z0-9_-]+").unwrap());
static RE_GH_CLASSIC: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"\bghp_[A-Za-z0-9]{36}\b").unwrap());
static RE_GH_FINE: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"\bgithub_pat_[A-Za-z0-9_]{20,}\b").unwrap());
static RE_SLACK: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"\bxox[abprs]-[A-Za-z0-9-]{20,}\b").unwrap());
static RE_AWS_KEY: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"\b(?:AKIA|ASIA)[A-Z0-9]{16}\b").unwrap());
static RE_CONN_URI: LazyLock<Regex> = LazyLock::new(|| {
    Regex::new(r#"(?i)\b(?:postgres(?:ql)?|mysql|mariadb|mongodb(?:\+srv)?|redis|rediss|amqp|amqps)://[^\s:@/]+:[^@\s/]+@[^\s"'<>]+"#).unwrap()
});
static RE_AUTH_DQUOTE: LazyLock<Regex> =
    LazyLock::new(|| Regex::new(r#"(?i)(["']?authorization["']?\s*[:=]\s*)"(?:\\.|[^"\\\r\n])*""#).unwrap());
static RE_AUTH_SQUOTE: LazyLock<Regex> =
    LazyLock::new(|| Regex::new(r#"(?i)(["']?authorization["']?\s*[:=]\s*)'(?:\\.|[^'\\\r\n])*'"#).unwrap());
static RE_AUTH_BARE: LazyLock<Regex> = LazyLock::new(|| {
    Regex::new(r#"(?i)(\bauthorization\s*[:=]\s*)(?:(?:bearer|basic|token|digest)\s+)?([^\s,;}"']+)"#).unwrap()
});
static RE_BEARER: LazyLock<Regex> =
    LazyLock::new(|| Regex::new(r"(?i)\b(bearer)\s+[A-Za-z0-9._~+/=-]+").unwrap());
static RE_JWT: LazyLock<Regex> =
    LazyLock::new(|| Regex::new(r"\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}").unwrap());
static RE_VENDOR_SK: LazyLock<Regex> =
    LazyLock::new(|| Regex::new(r"\b(?:sk-(?:ant-)?|xai-|gsk_)[A-Za-z0-9_-]{16,}").unwrap());
static RE_AIZA: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"\bAIza[0-9A-Za-z_-]{30,}").unwrap());
static RE_KV_DQUOTE: LazyLock<Regex> = LazyLock::new(|| {
    let key = format!(r"[A-Za-z0-9_.-]*{SECRET_KEY_WORD}[A-Za-z0-9_.-]*");
    Regex::new(&format!(r#"(?i)("?{key}"?\s*[:=]\s*)"((?:\\.|[^"\\\r\n])*)""#)).unwrap()
});
static RE_KV_SQUOTE: LazyLock<Regex> = LazyLock::new(|| {
    let key = format!(r"[A-Za-z0-9_.-]*{SECRET_KEY_WORD}[A-Za-z0-9_.-]*");
    Regex::new(&format!(r#"(?i)('?{key}'?\s*[:=]\s*)'((?:\\.|[^'\\\r\n])*)'"#)).unwrap()
});
static RE_KV_BARE: LazyLock<Regex> = LazyLock::new(|| {
    let key = format!(r"[A-Za-z0-9_.-]*{SECRET_KEY_WORD}[A-Za-z0-9_.-]*");
    Regex::new(&format!(r#"(?i)(^|[^A-Za-z0-9_.-])({key})(\s*[:=]\s*)([^\s,;}}\])"']+)"#)).unwrap()
});
static RE_KV_SPACE: LazyLock<Regex> = LazyLock::new(|| {
    let key = format!(r"[A-Za-z0-9_.-]*{SECRET_KEY_WORD}[A-Za-z0-9_.-]*");
    Regex::new(&format!(r"(?i)(^|[^A-Za-z0-9_.-])({key})(\s+)([A-Za-z0-9+/_=-]{{20,}})")).unwrap()
});

#[derive(Clone, Debug, PartialEq, Eq, Serialize)]
pub struct LocalLogLine {
    pub ts: Option<i64>,
    pub level: Option<String>,
    pub text: String,
    pub key: String,
}

/// 单一专用命令 `read_node_log` 的入参：严格不含任何文件路径字段，也不接受前端传入的 `server_url` / `token`（#5988）。
#[derive(Clone, Debug, Deserialize)]
#[serde(tag = "op", rename_all = "snake_case", deny_unknown_fields)]
pub enum ReadNodeLogRequest {
    Read {
        node_id: String,
        #[serde(default)]
        profile_id: Option<String>,
        #[serde(default)]
        network_id: Option<String>,
        #[serde(default)]
        lines: Option<usize>,
        #[serde(default)]
        cursor: Option<u64>,
        #[serde(default)]
        level: Option<String>,
        #[serde(default)]
        grep: Option<String>,
        #[serde(default)]
        since_ts: Option<i64>,
    },
    WatchStart {
        watch_id: String,
        node_id: String,
        #[serde(default)]
        profile_id: Option<String>,
        #[serde(default)]
        network_id: Option<String>,
        #[serde(default)]
        level: Option<String>,
        #[serde(default)]
        grep: Option<String>,
    },
    WatchStop {
        watch_id: String,
    },
    ListAuthorized {
        #[serde(default)]
        profile_id: Option<String>,
        #[serde(default)]
        network_id: Option<String>,
        #[serde(default)]
        refresh: Option<bool>,
    },
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize)]
pub struct AuthorizedLocalNode {
    pub node_id: String,
    pub alias: String,
}

#[derive(Clone, Debug, Serialize)]
#[serde(tag = "op", rename_all = "snake_case")]
pub enum ReadNodeLogResponse {
    Read {
        matched: bool,
        files: Vec<String>,
        lines: Vec<LocalLogLine>,
        truncated: bool,
        matched_count: usize,
        has_more: bool,
        next_cursor: Option<u64>,
        now_ts: i64,
    },
    WatchStarted {
        watch_id: String,
        files: Vec<String>,
    },
    WatchStopped {
        watch_id: String,
    },
    AuthorizedNodes {
        nodes: Vec<AuthorizedLocalNode>,
    },
}

#[derive(Clone, Debug, Serialize)]
#[serde(tag = "kind", rename_all = "snake_case")]
enum LocalLogsEventPayload {
    Lines {
        watch_id: String,
        files: Vec<String>,
        lines: Vec<LocalLogLine>,
        now_ts: i64,
    },
    Error {
        watch_id: String,
        error: String,
    },
}

#[derive(Clone, Debug)]
pub(crate) struct VerifiedNode {
    pub(crate) root_dir: PathBuf,
    pub(crate) node_dir: PathBuf,
    pub(crate) log_dir: PathBuf,
    pub(crate) workdir: Option<PathBuf>,
    pub(crate) runtime: Option<String>,
    pub(crate) config_alias: Option<String>,
    pub(crate) redactor: LocalLogRedactor,
}

#[derive(Clone, Debug, Default)]
pub struct LocalLogFilter {
    pub lines: usize,
    pub level: Option<String>,
    pub grep: Option<String>,
    pub since_ts: Option<i64>,
}

impl LocalLogFilter {
    pub fn from_raw(
        lines: Option<usize>,
        level: Option<String>,
        grep: Option<String>,
        since_ts: Option<i64>,
    ) -> Self {
        let lines = lines
            .filter(|&n| n >= 1)
            .map(|n| n.min(LOCAL_LOGS_MAX_LINES))
            .unwrap_or(LOCAL_LOGS_DEFAULT_LINES);
        let level = level.and_then(|s| match s.as_str() {
            "info" | "warn" | "error" => Some(s),
            _ => None,
        });
        let grep = grep
            .map(|s| s.trim().chars().take(LOCAL_LOGS_GREP_MAX).collect::<String>())
            .filter(|s| !s.is_empty());
        let since_ts = since_ts.filter(|&ts| ts > 0);
        Self {
            lines,
            level,
            grep,
            since_ts,
        }
    }

    fn matches(&self, line: &LocalLogLine) -> bool {
        if let Some(ref lvl) = self.level {
            if line.level.as_deref() != Some(lvl.as_str()) {
                return false;
            }
        }
        if let Some(since) = self.since_ts {
            match line.ts {
                Some(ts) if ts >= since => {}
                _ => return false,
            }
        }
        if let Some(ref needle) = self.grep {
            if !line.text.to_lowercase().contains(&needle.to_lowercase()) {
                return false;
            }
        }
        true
    }
}

fn is_already_redacted_value(val: &str) -> bool {
    matches!(
        val,
        "[REDACTED]"
            | "[REDACTED"
            | "ntok_[REDACTED]"
            | "utok_[REDACTED]"
            | "atok_[REDACTED]"
            | "ntok_[REDACTED"
            | "utok_[REDACTED"
            | "atok_[REDACTED"
    )
}

#[derive(Clone, Debug, Default)]
pub struct LocalLogRedactor {
    known_values: Vec<String>,
}

impl LocalLogRedactor {
    pub fn new(values: impl IntoIterator<Item = String>) -> Self {
        let mut uniq: HashSet<String> = HashSet::new();
        for v in values {
            if v.len() >= 6 {
                uniq.insert(v);
            }
        }
        let mut known_values: Vec<String> = uniq.into_iter().collect();
        known_values.sort_by(|a, b| b.len().cmp(&a.len()).then_with(|| a.cmp(b)));
        Self { known_values }
    }

    pub fn redact(&self, line: &str) -> String {
        let mut text = line.to_owned();
        for secret in &self.known_values {
            if text.contains(secret.as_str()) {
                text = text.replace(secret.as_str(), LOG_REDACTED);
            }
        }
        text = RE_COMMHUB_TOK
            .replace_all(&text, |caps: &Captures| format!("{}_{LOG_REDACTED}", &caps[1]))
            .into_owned();
        text = RE_GH_CLASSIC.replace_all(&text, LOG_REDACTED).into_owned();
        text = RE_GH_FINE.replace_all(&text, LOG_REDACTED).into_owned();
        text = RE_SLACK.replace_all(&text, LOG_REDACTED).into_owned();
        text = RE_AWS_KEY.replace_all(&text, LOG_REDACTED).into_owned();
        text = RE_CONN_URI.replace_all(&text, LOG_REDACTED).into_owned();
        text = RE_AUTH_DQUOTE
            .replace_all(&text, |caps: &Captures| format!("{}\"{LOG_REDACTED}\"", &caps[1]))
            .into_owned();
        text = RE_AUTH_SQUOTE
            .replace_all(&text, |caps: &Captures| format!("{}'{LOG_REDACTED}'", &caps[1]))
            .into_owned();
        text = RE_AUTH_BARE
            .replace_all(&text, |caps: &Captures| {
                let val = &caps[2];
                if val.starts_with('"') || val.starts_with('\'') || is_already_redacted_value(val) {
                    caps[0].to_owned()
                } else {
                    format!("{}{LOG_REDACTED}", &caps[1])
                }
            })
            .into_owned();
        text = RE_BEARER
            .replace_all(&text, |caps: &Captures| format!("{} {LOG_REDACTED}", &caps[1]))
            .into_owned();
        text = RE_JWT.replace_all(&text, LOG_REDACTED).into_owned();
        text = RE_VENDOR_SK.replace_all(&text, LOG_REDACTED).into_owned();
        text = RE_AIZA.replace_all(&text, LOG_REDACTED).into_owned();
        text = RE_KV_DQUOTE
            .replace_all(&text, |caps: &Captures| {
                let val = &caps[2];
                if val.is_empty() || is_already_redacted_value(val) {
                    caps[0].to_owned()
                } else {
                    format!("{}\"{LOG_REDACTED}\"", &caps[1])
                }
            })
            .into_owned();
        text = RE_KV_SQUOTE
            .replace_all(&text, |caps: &Captures| {
                let val = &caps[2];
                if val.is_empty() || is_already_redacted_value(val) {
                    caps[0].to_owned()
                } else {
                    format!("{}'{LOG_REDACTED}'", &caps[1])
                }
            })
            .into_owned();
        text = RE_KV_BARE
            .replace_all(&text, |caps: &Captures| {
                let val = &caps[4];
                if is_already_redacted_value(val) {
                    caps[0].to_owned()
                } else {
                    format!("{}{}{}{LOG_REDACTED}", &caps[1], &caps[2], &caps[3])
                }
            })
            .into_owned();
        text = RE_KV_SPACE
            .replace_all(&text, |caps: &Captures| {
                let val = &caps[4];
                if is_already_redacted_value(val) {
                    caps[0].to_owned()
                } else {
                    format!("{}{}{}{LOG_REDACTED}", &caps[1], &caps[2], &caps[3])
                }
            })
            .into_owned();
        truncate_line(&text, LOGS_LINE_MAX_CHARS)
    }
}

fn truncate_line(text: &str, max_chars: usize) -> String {
    let mut chars = text.chars();
    let prefix: String = chars.by_ref().take(max_chars).collect();
    if chars.next().is_some() {
        format!("{prefix} …(截断)")
    } else {
        text.to_owned()
    }
}

fn now_epoch_ms() -> i64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_millis() as i64)
        .unwrap_or(0)
}

pub(crate) fn now_epoch_secs() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_secs())
        .unwrap_or(0)
}

pub(crate) fn validate_node_id(raw: &str) -> Result<&str, String> {
    let trimmed = raw.trim();
    if trimmed.is_empty()
        || trimmed.len() > 128
        || trimmed.contains('/')
        || trimmed.contains('\\')
        || trimmed.contains('\0')
        || trimmed.contains("..")
        || trimmed.chars().any(|c| c.is_whitespace() || c.is_control())
    {
        return Err("invalid node_id".into());
    }
    Ok(trimmed)
}

pub(crate) fn eq_path_name(name: &str, expected: &str) -> bool {
    #[cfg(windows)]
    {
        name.eq_ignore_ascii_case(expected)
    }
    #[cfg(not(windows))]
    {
        name == expected
    }
}

fn is_config_json_name(path: &Path) -> bool {
    path.file_name()
        .and_then(|n| n.to_str())
        .map(|name| eq_path_name(name, "config.json"))
        .unwrap_or(false)
}

/// 校验整条路径上的所有组件均非符号链接（macOS 仅放行系统根别名 `/var`、`/tmp`、`/etc`）。
pub(crate) fn has_no_symlink_along_path(path: &Path) -> bool {
    let mut cur = PathBuf::new();
    for comp in path.components() {
        match comp {
            Component::Prefix(_) | Component::RootDir => {
                cur.push(comp.as_os_str());
            }
            Component::CurDir => {}
            Component::ParentDir => return false,
            Component::Normal(part) => {
                cur.push(part);
                let Ok(meta) = fs::symlink_metadata(&cur) else {
                    return false;
                };
                if meta.file_type().is_symlink() {
                    #[cfg(target_os = "macos")]
                    {
                        if cur == Path::new("/var")
                            || cur == Path::new("/tmp")
                            || cur == Path::new("/etc")
                        {
                            continue;
                        }
                    }
                    return false;
                }
            }
        }
    }
    true
}

/// 校验规范化后的 Hub `config_path` 形态，并返回受控约束根目录：
/// - `.../.anet/nodes/<dir>/config.json` → 约束根为该节点所在的 `.anet/nodes`；
/// - `.../.anet/config.json` → 约束根为该节点所在的 `.anet`；
/// 其他任何路径形态一律拒绝。
fn extract_hub_config_confinement_root(canonical_cfg: &Path) -> Option<PathBuf> {
    if !is_config_json_name(canonical_cfg) {
        return None;
    }
    let parent = canonical_cfg.parent()?;
    let parent_name = parent.file_name().and_then(|n| n.to_str())?;
    // 形态 1：.../.anet/config.json
    if eq_path_name(parent_name, ".anet") {
        return Some(parent.to_path_buf());
    }
    // 形态 2：.../.anet/nodes/<dir>/config.json
    let nodes_dir = parent.parent()?;
    let nodes_name = nodes_dir.file_name().and_then(|n| n.to_str())?;
    if !eq_path_name(nodes_name, "nodes") {
        return None;
    }
    let anet_dir = nodes_dir.parent()?;
    let anet_name = anet_dir.file_name().and_then(|n| n.to_str())?;
    if !eq_path_name(anet_name, ".anet") {
        return None;
    }
    Some(nodes_dir.to_path_buf())
}

#[derive(Clone, Copy, Debug, Default)]
pub(crate) struct ExpectedNodeScope<'a> {
    pub server_url: Option<&'a str>,
    pub network_id: Option<&'a str>,
}

/// 从 Hub URL 提取规范化的 RFC 6454 HTTP(S) Origin（`scheme://host[:non_default_port]`）：
/// - 仅允许 `http` 与 `https`，且必须具备非空 host；
/// - 自动将主机名转小写、剥除默认端口（http:80 / https:443）、路径、查询串与凭据；
/// - 与 `agent-node/local-ipc-server.ts#extractHubUrlOrigin` 1:1 对齐。
pub(crate) fn extract_canonical_hub_origin(raw_url: &str) -> Option<String> {
    let trimmed = raw_url.trim();
    if trimmed.is_empty() {
        return None;
    }
    let parsed = reqwest_pool::Url::parse(trimmed).ok()?;
    if !matches!(parsed.scheme(), "http" | "https") {
        return None;
    }
    if parsed.host_str().map(str::trim).unwrap_or("").is_empty() {
        return None;
    }
    let origin = parsed.origin().ascii_serialization();
    if origin.is_empty() || origin == "null" {
        None
    } else {
        Some(origin)
    }
}

/// 严格按 RFC 6454 精确比对两个 Hub URL / Origin（`scheme + host + effective_port` 必须完全一致）。
/// 仅兼容同协议默认端口显式写法（如 `https://Y.VANSIN.TOP:443/api` == `https://y.vansin.top`、`http://localhost:80/` == `http://localhost`）；
/// 跨端口（如 `https://y.vansin.top:9300` vs `https://y.vansin.top`、`http://127.0.0.1:19999` vs `http://127.0.0.1:9200`）
/// 与跨协议（`http://y.vansin.top` vs `https://y.vansin.top`）一律拒绝。
#[cfg_attr(not(unix), allow(dead_code))]
pub(crate) fn hub_origins_match_exact(expected_url: &str, candidate_url: &str) -> bool {
    let Some(expected) = extract_canonical_hub_origin(expected_url) else {
        return false;
    };
    let Some(candidate) = extract_canonical_hub_origin(candidate_url) else {
        return false;
    };
    expected == candidate
}

fn resolve_hub_config_path(
    raw_cfg: &str,
    expected_node_id: &str,
    expected_scope: ExpectedNodeScope<'_>,
) -> Option<VerifiedNode> {
    let trimmed = raw_cfg.trim();
    if trimmed.is_empty() {
        return None;
    }
    let cand = PathBuf::from(trimmed);
    if !cand.is_absolute() || !has_no_symlink_along_path(&cand) {
        return None;
    }
    let canonical_cfg = fs::canonicalize(&cand).ok()?;
    let confinement_root = extract_hub_config_confinement_root(&canonical_cfg)?;
    verify_confined_config(&cand, &confinement_root, expected_node_id, expected_scope)
}

pub(crate) fn read_bounded_utf8(path: &Path, max_bytes: u64) -> Option<String> {
    let meta = fs::symlink_metadata(path).ok()?;
    if meta.file_type().is_symlink() || !meta.is_file() || meta.len() > max_bytes {
        return None;
    }
    let file = File::open(path).ok()?;
    let mut buf = Vec::with_capacity(meta.len() as usize);
    file.take(max_bytes + 1).read_to_end(&mut buf).ok()?;
    if buf.len() as u64 > max_bytes {
        return None;
    }
    String::from_utf8(buf).ok()
}

fn collect_config_secrets(obj: &serde_json::Map<String, serde_json::Value>, out: &mut Vec<String>) {
    for (k, v) in obj {
        if let Some(s) = v.as_str() {
            if s.len() >= 6 && (k == "token" || k == "node_token" || k == "hub_token" || SECRET_KEY_RE.is_match(k)) {
                out.push(s.to_owned());
            }
        } else if let Some(nested) = v.as_object() {
            collect_config_secrets(nested, out);
        }
    }
}

fn collect_secrets_env(node_dir: &Path, root_dir: &Path, out: &mut Vec<String>) {
    let secrets_path = node_dir.join("secrets.env");
    let Ok(canonical) = fs::canonicalize(&secrets_path) else {
        return;
    };
    if !canonical.starts_with(root_dir) {
        return;
    }
    let Some(raw) = read_bounded_utf8(&secrets_path, MAX_SECRETS_ENV_BYTES) else {
        return;
    };
    for line in raw.lines() {
        let trimmed = line.trim();
        if trimmed.is_empty() || trimmed.starts_with('#') {
            continue;
        }
        let body = trimmed.strip_prefix("export ").unwrap_or(trimmed);
        let Some((_k, v)) = body.split_once('=') else {
            continue;
        };
        let mut val = v.trim();
        if (val.starts_with('"') && val.ends_with('"') && val.len() >= 2)
            || (val.starts_with('\'') && val.ends_with('\'') && val.len() >= 2)
        {
            val = &val[1..val.len() - 1];
        }
        if val.len() >= 6 {
            out.push(val.to_owned());
        }
    }
}

/// 在会话指定了 `ExpectedNodeScope`（`server_url` / `network_id`）时，强制本地节点配置（`config.json` 与可选同级 `local-ipc.json`）
/// 与当前登录会话保持精确 RFC 6454 `origin`（`scheme + host + port`）+ `network_id` + `node_id` 强一致：
/// - 任何跨端口、跨协议、跨主机或 `network_id` 不一致均立即拒绝；
/// - 缺少可核验的本地 Hub origin 字段（且无匹配的受控 `local-ipc.json`）时一律 fail-closed 拒绝，防止异源 Hub 借裸 `node_id` 越权命中。
fn verify_node_config_scope(
    obj: &serde_json::Map<String, serde_json::Value>,
    canonical_dir: &Path,
    expected_node_id: &str,
    expected_scope: ExpectedNodeScope<'_>,
) -> bool {
    let Some(expected_server_url) = expected_scope.server_url else {
        return true;
    };
    let Some(expected_origin) = extract_canonical_hub_origin(expected_server_url) else {
        return false;
    };
    let expected_net = expected_scope
        .network_id
        .map(str::trim)
        .filter(|s| !s.is_empty());

    let mut has_verified_origin = false;
    for key in ["hub", "hub_url", "server_url", "url"] {
        if let Some(val) = obj.get(key) {
            if val.is_null() {
                continue;
            }
            let Some(raw_hub) = val.as_str().map(str::trim).filter(|s| !s.is_empty()) else {
                return false;
            };
            let Some(cfg_origin) = extract_canonical_hub_origin(raw_hub) else {
                return false;
            };
            if cfg_origin != expected_origin {
                return false;
            }
            has_verified_origin = true;
        }
    }

    let mut local_net: Option<String> = None;
    if let Some(net_val) = obj.get("network_id") {
        if !net_val.is_null() {
            let Some(raw_net) = net_val.as_str().map(str::trim) else {
                return false;
            };
            if !raw_net.is_empty() {
                local_net = Some(raw_net.to_owned());
            }
        }
    }

    let ipc_path = canonical_dir.join("local-ipc.json");
    if let Ok(ipc_meta) = fs::symlink_metadata(&ipc_path) {
        if ipc_meta.file_type().is_symlink() || !ipc_meta.is_file() {
            return false;
        }
        let Some(ipc_raw) = read_bounded_utf8(&ipc_path, MAX_LOCAL_IPC_JSON_BYTES) else {
            return false;
        };
        let Ok(ipc_val) = serde_json::from_str::<serde_json::Value>(&ipc_raw) else {
            return false;
        };
        let Some(ipc_obj) = ipc_val.as_object() else {
            return false;
        };
        if let Some(ipc_nid) = ipc_obj.get("node_id").and_then(|v| v.as_str()).map(str::trim) {
            if !ipc_nid.is_empty() && ipc_nid != expected_node_id {
                return false;
            }
        }
        let Some(ipc_hub) = ipc_obj
            .get("hub_url_origin")
            .and_then(|v| v.as_str())
            .map(str::trim)
            .filter(|s| !s.is_empty())
        else {
            return false;
        };
        if extract_canonical_hub_origin(ipc_hub).as_deref() != Some(expected_origin.as_str()) {
            return false;
        }
        has_verified_origin = true;

        let ipc_net = ipc_obj
            .get("network_id")
            .and_then(|v| v.as_str())
            .map(str::trim)
            .filter(|s| !s.is_empty());
        if ipc_net != expected_net {
            return false;
        }
        if let Some(ref cfg_n) = local_net {
            if Some(cfg_n.as_str()) != ipc_net {
                return false;
            }
        } else {
            local_net = ipc_net.map(ToOwned::to_owned);
        }
    }

    if !has_verified_origin {
        return false;
    }
    local_net.as_deref() == expected_net
}

/// 严格在受控 `canonical_root` 下校验单个候选 `config.json`：
/// - `config.json`、其父目录均非符号链接；
/// - `canonicalize` 后仍严格位于 `canonical_root` 之内（彻底防 `../` 和软链逃逸）；
/// - 文件内 JSON `node_id` 与请求完全一致，且在会话作用域下精确匹配 RFC 6454 `origin` 与 `network_id`；
/// - 若同级 `logs/` 存在，必须非符号链接且 `canonicalize` 后仍在 `canonical_root` 之内。
fn verify_confined_config(
    candidate_cfg: &Path,
    canonical_root: &Path,
    expected_node_id: &str,
    expected_scope: ExpectedNodeScope<'_>,
) -> Option<VerifiedNode> {
    if !is_config_json_name(candidate_cfg) {
        return None;
    }
    let cfg_meta = fs::symlink_metadata(candidate_cfg).ok()?;
    if cfg_meta.file_type().is_symlink() || !cfg_meta.is_file() {
        return None;
    }
    let parent = candidate_cfg.parent()?;
    let parent_meta = fs::symlink_metadata(parent).ok()?;
    if parent_meta.file_type().is_symlink() || !parent_meta.is_dir() {
        return None;
    }
    let canonical_dir = fs::canonicalize(parent).ok()?;
    let canonical_cfg = fs::canonicalize(candidate_cfg).ok()?;
    if !canonical_dir.starts_with(canonical_root)
        || !canonical_cfg.starts_with(canonical_root)
        || canonical_cfg.parent()? != canonical_dir.as_path()
        || !is_config_json_name(&canonical_cfg)
    {
        return None;
    }

    let raw = read_bounded_utf8(&canonical_cfg, MAX_CONFIG_JSON_BYTES)?;
    let parsed: serde_json::Value = serde_json::from_str(&raw).ok()?;
    let obj = parsed.as_object()?;
    if obj.get("node_id").and_then(|v| v.as_str())? != expected_node_id {
        return None;
    }
    if !verify_node_config_scope(obj, &canonical_dir, expected_node_id, expected_scope) {
        return None;
    }

    let log_dir = canonical_dir.join("logs");
    if let Ok(meta) = fs::symlink_metadata(&log_dir) {
        if meta.file_type().is_symlink() || !meta.is_dir() {
            return None;
        }
        let canonical_logs = fs::canonicalize(&log_dir).ok()?;
        if !canonical_logs.starts_with(canonical_root) || !canonical_logs.starts_with(&canonical_dir) {
            return None;
        }
    }

    let config_alias = obj
        .get("alias")
        .and_then(|v| v.as_str())
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(ToOwned::to_owned);

    let runtime = ["runtime", "agent", "adapter"]
        .iter()
        .find_map(|k| {
            obj.get(*k)
                .and_then(|v| v.as_str())
                .map(str::trim)
                .filter(|s| !s.is_empty())
                .map(ToOwned::to_owned)
        });

    let workdir = extract_verified_workdir(obj, &canonical_dir);

    let mut secrets = Vec::new();
    collect_config_secrets(obj, &mut secrets);
    collect_secrets_env(&canonical_dir, canonical_root, &mut secrets);

    Some(VerifiedNode {
        root_dir: canonical_root.to_path_buf(),
        node_dir: canonical_dir,
        log_dir,
        workdir,
        runtime,
        config_alias,
        redactor: LocalLogRedactor::new(secrets),
    })
}

/// 从已核验的 `config.json` 或其所处的 `<project>/.anet/...` 目录安全推导节点工作目录：
/// - 必须为绝对路径、存在目录且整条路径无符号链接（防软链逃逸）；
/// - 绝不信任前端传入路径。
fn extract_verified_workdir(
    obj: &serde_json::Map<String, serde_json::Value>,
    canonical_node_dir: &Path,
) -> Option<PathBuf> {
    for key in ["workdir", "project_dir", "cwd", "workspace"] {
        if let Some(raw) = obj.get(key).and_then(|v| v.as_str()).map(str::trim).filter(|s| !s.is_empty()) {
            let cand = PathBuf::from(raw);
            if cand.is_absolute() && has_no_symlink_along_path(&cand) {
                if let Ok(meta) = fs::symlink_metadata(&cand) {
                    if !meta.file_type().is_symlink() && meta.is_dir() {
                        if let Ok(canon) = fs::canonicalize(&cand) {
                            return Some(canon);
                        }
                    }
                }
            }
        }
    }
    // 兜底：若节点配置位于 `<project>/.anet/nodes/<alias>` 或 `<project>/.anet`，且 `<project>` 不是家目录本身，则取 `<project>`。
    let parent_name = canonical_node_dir.file_name().and_then(|n| n.to_str())?;
    let project_dir = if eq_path_name(parent_name, ".anet") {
        canonical_node_dir.parent().map(Path::to_path_buf)
    } else {
        let maybe_nodes = canonical_node_dir.parent()?;
        let maybe_anet = maybe_nodes.parent()?;
        if maybe_nodes.file_name().and_then(|n| n.to_str()).is_some_and(|n| eq_path_name(n, "nodes"))
            && maybe_anet.file_name().and_then(|n| n.to_str()).is_some_and(|n| eq_path_name(n, ".anet"))
        {
            maybe_anet.parent().map(Path::to_path_buf)
        } else {
            None
        }
    }?;
    if let Some(home) = home_dir().and_then(|h| fs::canonicalize(h).ok()) {
        if project_dir == home {
            return None;
        }
    }
    if project_dir.is_absolute() && has_no_symlink_along_path(&project_dir) && project_dir.is_dir() {
        fs::canonicalize(&project_dir).ok()
    } else {
        None
    }
}

fn scan_confined_nodes_root(
    nodes_root: &Path,
    expected_node_id: &str,
    expected_scope: ExpectedNodeScope<'_>,
) -> Option<VerifiedNode> {
    let root_meta = fs::symlink_metadata(nodes_root).ok()?;
    if root_meta.file_type().is_symlink() || !root_meta.is_dir() {
        return None;
    }
    let canonical_root = fs::canonicalize(nodes_root).ok()?;
    // 优先直查 <root>/<node_id>/config.json，再有限扫描其余直接子目录。
    let direct = canonical_root.join(expected_node_id).join("config.json");
    if let Some(v) = verify_confined_config(&direct, &canonical_root, expected_node_id, expected_scope) {
        return Some(v);
    }
    let entries = fs::read_dir(&canonical_root).ok()?;
    for entry in entries.flatten().take(MAX_SCAN_ENTRIES) {
        let child = entry.path();
        let Ok(meta) = fs::symlink_metadata(&child) else {
            continue;
        };
        if meta.file_type().is_symlink() || !meta.is_dir() {
            continue;
        }
        let cfg_path = child.join("config.json");
        if let Some(v) = verify_confined_config(&cfg_path, &canonical_root, expected_node_id, expected_scope) {
            return Some(v);
        }
    }
    None
}

pub(crate) fn home_dir() -> Option<PathBuf> {
    std::env::var_os("HOME")
        .or_else(|| std::env::var_os("USERPROFILE"))
        .map(PathBuf::from)
        .filter(|p| p.is_absolute())
}

/// 在已认证会话作用域（`server_url` + `network_id`）下按 `node_id` 解析并强核验本机节点目录。
pub(crate) fn resolve_local_node_by_id_scoped(
    node_id: &str,
    hub_config_path: Option<&str>,
    home: Option<&Path>,
    expected_scope: ExpectedNodeScope<'_>,
) -> Option<VerifiedNode> {
    let node_id = validate_node_id(node_id).ok()?;

    // 1. 优先解析 Hub /api/nodes 亲口返回的 config_path（覆盖项目目录 `.anet/nodes/<alias>/config.json` 与 `.anet/config.json`）
    if let Some(raw_cfg) = hub_config_path {
        if let Some(verified) = resolve_hub_config_path(raw_cfg, node_id, expected_scope) {
            return Some(verified);
        }
    }

    // 2. 兜底扫描受控 `~/.anet` 节点根目录（兼容离线/未上报 config_path 的场景）
    if let Some(home) = home {
        let anet = home.join(".anet");
        if let Ok(anet_meta) = fs::symlink_metadata(&anet) {
            if !anet_meta.file_type().is_symlink() && anet_meta.is_dir() {
                if let Ok(canonical_anet) = fs::canonicalize(&anet) {
                    let roots = [
                        canonical_anet.join("nodes"),
                        canonical_anet.join("app").join("local-daemon").join(".anet").join("nodes"),
                        canonical_anet
                            .join("app")
                            .join("local-daemon")
                            .join("home")
                            .join(".anet")
                            .join("nodes"),
                    ];
                    for root in roots {
                        if let Some(verified) = scan_confined_nodes_root(&root, node_id, expected_scope) {
                            if verified.node_dir.starts_with(&canonical_anet) {
                                return Some(verified);
                            }
                        }
                    }
                    let root_cfg = canonical_anet.join("config.json");
                    if let Some(verified) =
                        verify_confined_config(&root_cfg, &canonical_anet, node_id, expected_scope)
                    {
                        return Some(verified);
                    }
                }
            }
        }
    }

    None
}

/// 仅从 Hub `/api/nodes` 亲口返回的 `config_path`（严格形态 + 整条路径无软链 + 约束在对应 `.anet/nodes` 或 `.anet` 根内），
/// 或受控的本机 `~/.anet` 节点根目录兜底按 `node_id` 推导节点目录（前端绝不传路径）。
pub(crate) fn resolve_local_node_by_id(
    node_id: &str,
    hub_config_path: Option<&str>,
    home: Option<&Path>,
) -> Option<VerifiedNode> {
    resolve_local_node_by_id_scoped(node_id, hub_config_path, home, ExpectedNodeScope::default())
}

// ── 双重核验：Hub 当前登录用户可见节点校验 + 断网受限授权缓存 ──

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct HubVisibleNode {
    pub node_id: String,
    pub alias: Option<String>,
    pub hub_config_path: Option<String>,
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub enum HubVisibilityOutcome {
    Visible {
        alias: Option<String>,
        hub_config_path: Option<String>,
    },
    NotVisible,
    Unauthorized,
    NetworkError,
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub enum HubNodesListOutcome {
    Visible(Vec<HubVisibleNode>),
    Unauthorized,
    NetworkError,
}

pub(crate) fn auth_scope_fingerprint(server_url: &str, token: &str, network_id: Option<&str>) -> String {
    let mut hasher = Sha256::new();
    hasher.update(server_url.trim().trim_end_matches('/').as_bytes());
    hasher.update(b"|");
    hasher.update(token.trim().as_bytes());
    hasher.update(b"|");
    hasher.update(network_id.unwrap_or("").trim().as_bytes());
    format!("{:x}", hasher.finalize())
}

#[derive(Clone, Debug, Default, Serialize, Deserialize)]
struct GrantEntry {
    verified_at: u64,
    #[serde(default)]
    alias: Option<String>,
    #[serde(default)]
    hub_config_path: Option<String>,
}

#[derive(Default, Serialize, Deserialize)]
struct PersistedGrants {
    /// scope_fingerprint -> (node_id -> GrantEntry)
    scopes: HashMap<String, HashMap<String, GrantEntry>>,
}

static GRANT_CACHE: LazyLock<Mutex<Option<PersistedGrants>>> = LazyLock::new(|| Mutex::new(None));

fn grant_cache_path(home: Option<&Path>) -> Option<PathBuf> {
    Some(home?.join(".anet").join("app").join("local-log-grants.json"))
}

fn load_grants_from_disk(path: &Path) -> PersistedGrants {
    let Some(raw) = read_bounded_utf8(path, 256 * 1024) else {
        return PersistedGrants::default();
    };
    serde_json::from_str(&raw).unwrap_or_default()
}

fn save_grants_to_disk(path: &Path, grants: &PersistedGrants) {
    if let Some(parent) = path.parent() {
        let _ = fs::create_dir_all(parent);
    }
    let Ok(bytes) = serde_json::to_vec(grants) else {
        return;
    };
    let tmp = path.with_extension("json.tmp");
    if let Ok(mut f) = File::create(&tmp) {
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            let _ = f.set_permissions(fs::Permissions::from_mode(0o600));
        }
        if f.write_all(&bytes).is_ok() {
            let _ = fs::rename(&tmp, path);
        }
    }
}

fn with_grant_cache<R>(home: Option<&Path>, f: impl FnOnce(&mut PersistedGrants, bool) -> R) -> R {
    let path = grant_cache_path(home);
    let mut guard = GRANT_CACHE.lock().unwrap_or_else(|e| e.into_inner());
    let grants = guard.get_or_insert_with(|| {
        path.as_deref()
            .map(load_grants_from_disk)
            .unwrap_or_default()
    });
    let res = f(grants, path.is_some());
    if let Some(ref p) = path {
        save_grants_to_disk(p, grants);
    }
    res
}

fn fresh_online_grant(grants: &PersistedGrants, scope: &str, node_id: &str, now_secs: u64) -> Option<Option<String>> {
    grants
        .scopes
        .get(scope)
        .and_then(|m| m.get(node_id))
        .filter(|e| now_secs.saturating_sub(e.verified_at) <= ONLINE_VERIFY_TTL_SECS)
        .map(|e| e.hub_config_path.clone())
}

fn offline_grant(grants: &PersistedGrants, scope: &str, node_id: &str, now_secs: u64) -> Option<Option<String>> {
    grants
        .scopes
        .get(scope)
        .and_then(|m| m.get(node_id))
        .filter(|e| now_secs.saturating_sub(e.verified_at) <= OFFLINE_GRANT_TTL_SECS)
        .map(|e| e.hub_config_path.clone())
}

/// 构造 Hub 可见节点核验 URL：
/// - 始终附带 `light=1`（省略大模型/Agent 目录数组，保留 `node_id` / `alias` / `config_path`）；
/// - 单节点核验额外附带 `node_id=<id>`（走 Hub 索引点查，响应 < 2 KB）；
/// - 兼容带路径前缀的反代地址（如 `https://host/sub` → `https://host/sub/api/nodes?...`）。
pub(crate) fn build_hub_nodes_verify_url(
    server_url: &str,
    network_id: Option<&str>,
    target_node_id: Option<&str>,
) -> Option<reqwest_pool::Url> {
    let trimmed = server_url.trim().trim_end_matches('/');
    if trimmed.is_empty() {
        return None;
    }
    let with_slash = format!("{trimmed}/");
    let base = reqwest_pool::Url::parse(&with_slash).ok()?;
    if !matches!(base.scheme(), "http" | "https") || base.host_str().map(str::trim).unwrap_or("").is_empty() {
        return None;
    }
    let mut url = base.join("api/nodes").ok()?;
    {
        let mut qp = url.query_pairs_mut();
        qp.append_pair("light", "1");
        if let Some(net) = network_id.map(str::trim).filter(|s| !s.is_empty()) {
            qp.append_pair("network_id", net);
        }
        if let Some(nid) = target_node_id.map(str::trim).filter(|s| !s.is_empty()) {
            qp.append_pair("node_id", nid);
        }
    }
    Some(url)
}

fn parse_hub_visible_nodes_body(body: &serde_json::Value) -> HubNodesListOutcome {
    let Some(arr) = body.get("nodes").and_then(|v| v.as_array()) else {
        return HubNodesListOutcome::NetworkError;
    };
    let mut out = Vec::with_capacity(arr.len());
    for item in arr {
        let Some(node_id) = item
            .get("node_id")
            .and_then(|v| v.as_str())
            .map(str::trim)
            .filter(|s| !s.is_empty())
        else {
            continue;
        };
        let alias = item
            .get("alias")
            .and_then(|v| v.as_str())
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .map(ToOwned::to_owned);
        let hub_config_path = item
            .get("config_path")
            .and_then(|v| v.as_str())
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .map(ToOwned::to_owned);
        out.push(HubVisibleNode {
            node_id: node_id.to_owned(),
            alias,
            hub_config_path,
        });
    }
    HubNodesListOutcome::Visible(out)
}

/// 复用 `hub_http::shared_client()`（同源 `rustls-tls` + `http2` + `macos-system-configuration` 系统代理 + `gzip` + 热连接池，
/// 单次核验超时 8s）向 Hub 查询可见节点。
async fn query_hub_nodes_request(
    server_url: &str,
    token: &str,
    network_id: Option<&str>,
    target_node_id: Option<&str>,
) -> HubNodesListOutcome {
    let trimmed_token = token.trim();
    if trimmed_token.is_empty() {
        return HubNodesListOutcome::Unauthorized;
    }
    let Ok(base) = reqwest_pool::Url::parse(server_url.trim()) else {
        return HubNodesListOutcome::NetworkError;
    };
    if !matches!(base.scheme(), "http" | "https") {
        return HubNodesListOutcome::Unauthorized;
    }
    let Some(url) = build_hub_nodes_verify_url(server_url, network_id, target_node_id) else {
        return HubNodesListOutcome::NetworkError;
    };
    let Ok(client) = crate::hub_http::shared_client() else {
        return HubNodesListOutcome::NetworkError;
    };

    let resp = match client
        .get(url)
        .timeout(Duration::from_millis(HUB_VERIFY_TIMEOUT_MS))
        .header("Authorization", format!("Bearer {trimmed_token}"))
        .header("Accept", "application/json")
        .send()
        .await
    {
        Ok(r) => r,
        Err(_) => return HubNodesListOutcome::NetworkError,
    };

    let status = resp.status().as_u16();
    if status == 401 || status == 403 {
        return HubNodesListOutcome::Unauthorized;
    }
    if !resp.status().is_success() {
        return HubNodesListOutcome::NetworkError;
    }
    let Ok(bytes) = resp.bytes().await else {
        return HubNodesListOutcome::NetworkError;
    };
    let Ok(body) = serde_json::from_slice::<serde_json::Value>(&bytes) else {
        return HubNodesListOutcome::NetworkError;
    };
    parse_hub_visible_nodes_body(&body)
}

/// Rust 侧亲自向 Hub 拉取当前登录用户（`token`）可见的全部节点（`?light=1`，含 `node_id` / `alias` / `config_path`）。
async fn query_hub_visible_nodes(
    server_url: &str,
    token: &str,
    network_id: Option<&str>,
) -> HubNodesListOutcome {
    query_hub_nodes_request(server_url, token, network_id, None).await
}

/// Rust 侧亲自向 Hub 按单节点过滤（`?node_id=<id>&light=1`）校验当前登录用户是否可见目标 `node_id`。
/// 若遇到忽略 `node_id` 参数的老 Hub 返回多行，仍严格按 `n.node_id == node_id` 精确匹配，绝不放宽权限。
async fn query_hub_node_visibility(
    server_url: &str,
    token: &str,
    network_id: Option<&str>,
    node_id: &str,
) -> HubVisibilityOutcome {
    match query_hub_nodes_request(server_url, token, network_id, Some(node_id)).await {
        HubNodesListOutcome::Visible(nodes) => {
            if let Some(item) = nodes.into_iter().find(|n| n.node_id == node_id) {
                HubVisibilityOutcome::Visible {
                    alias: item.alias,
                    hub_config_path: item.hub_config_path,
                }
            } else {
                HubVisibilityOutcome::NotVisible
            }
        }
        HubNodesListOutcome::Unauthorized => HubVisibilityOutcome::Unauthorized,
        HubNodesListOutcome::NetworkError => HubVisibilityOutcome::NetworkError,
    }
}

/// 执行双重核验里的 Hub 可见性判定，并维护按用户指纹隔离的断网授权缓存（含 alias → node_id 与 config_path）：
/// 返回 `Some(hub_config_path)` 表示允许访问，返回 `None` 表示拒绝。
fn authorize_with_outcome(
    grants: &mut PersistedGrants,
    scope: &str,
    node_id: &str,
    now_secs: u64,
    outcome: HubVisibilityOutcome,
) -> Option<Option<String>> {
    match outcome {
        HubVisibilityOutcome::Visible {
            alias,
            hub_config_path,
        } => {
            let scope_map = grants.scopes.entry(scope.to_owned()).or_default();
            let prev = scope_map.get(node_id).cloned();
            let merged_alias = alias.or_else(|| prev.as_ref().and_then(|p| p.alias.clone()));
            let merged_cfg = hub_config_path.or_else(|| prev.as_ref().and_then(|p| p.hub_config_path.clone()));
            scope_map.insert(
                node_id.to_owned(),
                GrantEntry {
                    verified_at: now_secs,
                    alias: merged_alias,
                    hub_config_path: merged_cfg.clone(),
                },
            );
            Some(merged_cfg)
        }
        HubVisibilityOutcome::NotVisible => {
            if let Some(m) = grants.scopes.get_mut(scope) {
                m.remove(node_id);
            }
            None
        }
        HubVisibilityOutcome::Unauthorized => {
            grants.scopes.remove(scope);
            None
        }
        HubVisibilityOutcome::NetworkError => offline_grant(grants, scope, node_id, now_secs),
    }
}

/// 用 Hub `/api/nodes` 权威清单同步当前账号/网络作用域的离线授权缓存：
/// - `Visible(nodes)`：写入全部可见节点（`node_id` / `alias` / `config_path`），并立即剔除已收回可见性的旧节点；
/// - `Unauthorized`：清空整个作用域授权；
/// - `NetworkError`：保留现有未过期的离线授权。
fn sync_grants_with_hub_list(
    grants: &mut PersistedGrants,
    scope: &str,
    now_secs: u64,
    outcome: HubNodesListOutcome,
) {
    match outcome {
        HubNodesListOutcome::Visible(nodes) => {
            let prev_scope = grants.scopes.remove(scope).unwrap_or_default();
            let mut next_scope = HashMap::with_capacity(nodes.len());
            for item in nodes {
                let prev = prev_scope.get(&item.node_id);
                let alias = item
                    .alias
                    .or_else(|| prev.and_then(|p| p.alias.clone()));
                let hub_config_path = item
                    .hub_config_path
                    .or_else(|| prev.and_then(|p| p.hub_config_path.clone()));
                next_scope.insert(
                    item.node_id,
                    GrantEntry {
                        verified_at: now_secs,
                        alias,
                        hub_config_path,
                    },
                );
            }
            grants.scopes.insert(scope.to_owned(), next_scope);
        }
        HubNodesListOutcome::Unauthorized => {
            grants.scopes.remove(scope);
        }
        HubNodesListOutcome::NetworkError => {}
    }
}

/// 列出当前账号/网络作用域下**已有有效离线授权且在本机可核验定位**的节点（含项目目录节点与 `~/.anet` 节点）。
/// 绝不暴露无离线授权或其他账号/网络的本机节点。
fn list_authorized_local_nodes_in_grants_scoped(
    grants: &PersistedGrants,
    scope: &str,
    now_secs: u64,
    home: Option<&Path>,
    expected_scope: ExpectedNodeScope<'_>,
) -> Vec<AuthorizedLocalNode> {
    let Some(scope_map) = grants.scopes.get(scope) else {
        return Vec::new();
    };
    let mut best_by_alias: HashMap<String, (u64, String)> = HashMap::new();
    for (node_id, entry) in scope_map {
        if now_secs.saturating_sub(entry.verified_at) > OFFLINE_GRANT_TTL_SECS {
            continue;
        }
        let Some(verified) =
            resolve_local_node_by_id_scoped(node_id, entry.hub_config_path.as_deref(), home, expected_scope)
        else {
            continue;
        };
        let Some(alias) = entry
            .alias
            .clone()
            .or(verified.config_alias)
            .map(|s| s.trim().to_owned())
            .filter(|s| !s.is_empty())
        else {
            continue;
        };
        let replace = match best_by_alias.get(&alias) {
            None => true,
            Some((prev_ts, prev_id)) => entry.verified_at > *prev_ts || (entry.verified_at == *prev_ts && node_id < prev_id),
        };
        if replace {
            best_by_alias.insert(alias, (entry.verified_at, node_id.clone()));
        }
    }
    let mut out: Vec<AuthorizedLocalNode> = best_by_alias
        .into_iter()
        .map(|(alias, (_ts, node_id))| AuthorizedLocalNode { node_id, alias })
        .collect();
    out.sort_by(|a, b| a.alias.cmp(&b.alias).then_with(|| a.node_id.cmp(&b.node_id)));
    out
}

#[cfg(test)]
fn list_authorized_local_nodes_in_grants(
    grants: &PersistedGrants,
    scope: &str,
    now_secs: u64,
    home: Option<&Path>,
) -> Vec<AuthorizedLocalNode> {
    list_authorized_local_nodes_in_grants_scoped(grants, scope, now_secs, home, ExpectedNodeScope::default())
}

pub(crate) async fn ensure_hub_authorized(
    server_url: &str,
    token: &str,
    network_id: Option<&str>,
    node_id: &str,
    home: Option<&Path>,
) -> Option<Option<String>> {
    if token.trim().is_empty() || server_url.trim().is_empty() {
        return None;
    }
    let scope = auth_scope_fingerprint(server_url, token, network_id);
    let now = now_epoch_secs();
    let fresh = {
        let mut guard = GRANT_CACHE.lock().unwrap_or_else(|e| e.into_inner());
        let grants = guard.get_or_insert_with(|| {
            grant_cache_path(home)
                .as_deref()
                .map(load_grants_from_disk)
                .unwrap_or_default()
        });
        fresh_online_grant(grants, &scope, node_id, now)
    };
    if let Some(cfg_path) = fresh {
        return Some(cfg_path);
    }

    let outcome = query_hub_node_visibility(server_url, token, network_id, node_id).await;
    with_grant_cache(home, |grants, _| {
        authorize_with_outcome(grants, &scope, node_id, now_epoch_secs(), outcome)
    })
}

// ── 日志文件枚举与尾部按块分页读取（绝不一次读全文件）──

fn is_safe_regular_log_file(log_dir: &Path, root_dir: &Path, name: &str) -> Option<(PathBuf, fs::Metadata)> {
    if name.contains('/') || name.contains('\\') || name == "." || name == ".." {
        return None;
    }
    if !DATED_RE.is_match(name) && !START_RE.is_match(name) {
        return None;
    }
    let full = log_dir.join(name);
    if full.parent() != Some(log_dir) {
        return None;
    }
    let meta = fs::symlink_metadata(&full).ok()?;
    if meta.file_type().is_symlink() || !meta.is_file() {
        return None;
    }
    let canonical = fs::canonicalize(&full).ok()?;
    if !canonical.starts_with(root_dir) || canonical.parent()? != log_dir {
        return None;
    }
    Some((canonical, meta))
}

pub fn list_allowed_log_files(log_dir: &Path, root_dir: &Path, max_dated: usize) -> Vec<String> {
    let Ok(dir_meta) = fs::symlink_metadata(log_dir) else {
        return Vec::new();
    };
    if dir_meta.file_type().is_symlink() || !dir_meta.is_dir() {
        return Vec::new();
    }
    let Ok(canonical_dir) = fs::canonicalize(log_dir) else {
        return Vec::new();
    };
    if !canonical_dir.starts_with(root_dir) {
        return Vec::new();
    }
    let Ok(entries) = fs::read_dir(&canonical_dir) else {
        return Vec::new();
    };
    let mut dated: Vec<String> = Vec::new();
    let mut starts: Vec<(String, SystemTime)> = Vec::new();
    for entry in entries.flatten() {
        let Some(name) = entry.file_name().to_str().map(|s| s.to_owned()) else {
            continue;
        };
        let Some((_full, meta)) = is_safe_regular_log_file(&canonical_dir, root_dir, &name) else {
            continue;
        };
        if DATED_RE.is_match(&name) {
            dated.push(name);
        } else if START_RE.is_match(&name) {
            let mtime = meta.modified().unwrap_or(UNIX_EPOCH);
            starts.push((name, mtime));
        }
    }
    if !dated.is_empty() {
        dated.sort();
        if dated.len() > max_dated {
            dated = dated.split_off(dated.len() - max_dated);
        }
        return dated;
    }
    starts.sort_by(|a, b| a.1.cmp(&b.1).then_with(|| a.0.cmp(&b.0)));
    starts.last().map(|(n, _)| vec![n.clone()]).unwrap_or_default()
}

fn parse_file_utc_date(file_name: &str) -> Option<(i32, u32, u32)> {
    let caps = DATED_RE.captures(file_name)?;
    let y = caps[1].parse::<i32>().ok()?;
    let m = caps[2].parse::<u32>().ok()?;
    let d = caps[3].parse::<u32>().ok()?;
    Some((y, m, d))
}

fn line_timestamp(file_utc_date: Option<(i32, u32, u32)>, hh: u32, mm: u32, ss: u32) -> Option<i64> {
    let (y, m, d) = file_utc_date?;
    let base_date = NaiveDate::from_ymd_opt(y, m, d)?;
    let day_start = base_date.and_hms_opt(0, 0, 0)?.and_utc().timestamp_millis();
    let day_end = day_start + 86_400_000;
    let time = NaiveTime::from_hms_opt(hh, mm, ss)?;
    let mut best: Option<i64> = None;
    for off in [0i64, -1, 1] {
        let cand_date = base_date + chrono::Duration::days(off);
        let naive = cand_date.and_time(time);
        let ts = Local
            .from_local_datetime(&naive)
            .earliest()
            .or_else(|| Local.from_local_datetime(&naive).latest())
            .map(|dt| dt.timestamp_millis());
        if let Some(t) = ts {
            if t >= day_start && t < day_end {
                return Some(t);
            }
            if best.is_none() {
                best = Some(t);
            }
        }
    }
    best
}

fn level_of(tag: &str) -> String {
    match tag.to_ascii_lowercase().as_str() {
        "warn" => "warn".into(),
        "error" => "error".into(),
        "debug" => "debug".into(),
        _ => "info".into(),
    }
}

#[derive(Clone, Debug, Default)]
struct ParseCarry {
    prev_ts: Option<i64>,
    prev_level: Option<String>,
}

fn parse_log_chunk(
    file_name: &str,
    chunk: &str,
    start_offset: u64,
    drop_first_partial: bool,
    carry: &mut ParseCarry,
) -> (Vec<LocalLogLine>, u64) {
    let date = parse_file_utc_date(file_name);
    let mut out = Vec::new();
    let mut offset = start_offset;
    let mut slice = chunk;
    if drop_first_partial {
        let Some(nl) = slice.find('\n') else {
            return (out, start_offset + chunk.len() as u64);
        };
        offset += (nl + 1) as u64;
        slice = &slice[nl + 1..];
    }
    let aligned_start = offset;

    for seg in slice.split_inclusive('\n') {
        let seg_len = seg.len() as u64;
        if seg.is_empty() {
            continue;
        }
        let raw = seg.trim_end_matches(['\r', '\n']);
        let key = format!("{file_name}:{offset}");
        offset += seg_len;
        if let Some(caps) = LINE_RE.captures(raw) {
            if let (Ok(hh), Ok(mm), Ok(ss)) = (
                caps[1].parse::<u32>(),
                caps[2].parse::<u32>(),
                caps[3].parse::<u32>(),
            ) {
                carry.prev_ts = line_timestamp(date, hh, mm, ss);
            }
            carry.prev_level = Some(level_of(&caps[4]));
        }
        out.push(LocalLogLine {
            ts: carry.prev_ts,
            level: carry.prev_level.clone(),
            text: raw.to_owned(),
            key,
        });
    }
    (out, aligned_start)
}

fn read_file_range(path: &Path, start: u64, end: u64) -> Option<String> {
    if end <= start {
        return Some(String::new());
    }
    let mut file = File::open(path).ok()?;
    file.seek(SeekFrom::Start(start)).ok()?;
    let to_read = (end - start) as usize;
    let mut buf = vec![0u8; to_read];
    let mut got = 0usize;
    while got < to_read {
        let n = file.read(&mut buf[got..]).ok()?;
        if n == 0 {
            break;
        }
        got += n;
    }
    buf.truncate(got);
    Some(String::from_utf8_lossy(&buf).into_owned())
}

#[derive(Debug)]
struct ChunkedReadResult {
    files: Vec<String>,
    lines: Vec<LocalLogLine>,
    truncated: bool,
    matched_count: usize,
    has_more: bool,
    next_cursor: Option<u64>,
    #[cfg(test)]
    bytes_read: u64,
}

/// 按虚拟字节游标 `cursor` 从尾部按块（256 KiB）向前分页读取，绝不一次读全文件。
/// `cursor = None` 表示从末尾（EOF）读最新一页；向上翻页时传入上次返回的 `next_cursor`。
fn read_verified_node_chunked(
    verified: &VerifiedNode,
    filter: &LocalLogFilter,
    cursor: Option<u64>,
) -> ChunkedReadResult {
    let file_names = list_allowed_log_files(&verified.log_dir, &verified.root_dir, LOCAL_LOGS_MAX_DATED_FILES);
    let mut entries: Vec<(String, PathBuf, u64, u64)> = Vec::new(); // (name, path, virt_start, len)
    let mut total_bytes: u64 = 0;
    for name in &file_names {
        if let Some((full, meta)) = is_safe_regular_log_file(&verified.log_dir, &verified.root_dir, name) {
            let len = meta.len();
            entries.push((name.clone(), full, total_bytes, len));
            total_bytes += len;
        }
    }

    if entries.is_empty() || total_bytes == 0 {
        return ChunkedReadResult {
            files: file_names,
            lines: Vec::new(),
            truncated: false,
            matched_count: 0,
            has_more: false,
            next_cursor: None,
            #[cfg(test)]
            bytes_read: 0,
        };
    }

    let mut pos = cursor.map(|c| c.min(total_bytes)).unwrap_or(total_bytes);
    let mut collected_chunks: Vec<Vec<LocalLogLine>> = Vec::new();
    let mut collected_count: usize = 0;
    let mut scanned_bytes: u64 = 0;
    let mut last_aligned_virt: u64 = pos;

    // 每次只读 256 KiB 分块，满足 requested_lines 或触达 2 MiB 单次扫描上限即停。
    while pos > 0 && collected_count < filter.lines && scanned_bytes < LOCAL_LOGS_MAX_SCAN_BYTES {
        // 找到包含 pos - 1 的那个文件
        let Some((name, full, virt_start, _len)) = entries
            .iter()
            .rev()
            .find(|(_, _, vs, len)| *vs < pos && pos <= *vs + *len)
        else {
            break;
        };
        let end_in_file = pos - *virt_start;
        let budget = (LOCAL_LOGS_MAX_SCAN_BYTES - scanned_bytes).min(LOCAL_LOGS_CHUNK_BYTES);
        let start_in_file = end_in_file.saturating_sub(budget);
        let Some(text) = read_file_range(full, start_in_file, end_in_file) else {
            break;
        };
        scanned_bytes += end_in_file - start_in_file;

        let mut carry = ParseCarry::default();
        let (parsed, aligned_in_file) = parse_log_chunk(name, &text, start_in_file, start_in_file > 0, &mut carry);
        let mut kept: Vec<LocalLogLine> = Vec::new();
        for mut line in parsed {
            // 严格先脱敏，再过滤（grep / level 只能看到脱敏后文本）。
            line.text = verified.redactor.redact(&line.text);
            if filter.matches(&line) {
                kept.push(line);
            }
        }
        collected_count += kept.len();
        collected_chunks.push(kept);

        // 对齐游标：若因半行跳过了开头字节，下次翻页以 aligned_in_file 为右端点，不丢不重。
        let next_pos = if start_in_file > 0 && aligned_in_file > start_in_file && aligned_in_file < end_in_file {
            *virt_start + aligned_in_file
        } else {
            *virt_start + start_in_file
        };
        last_aligned_virt = next_pos;
        if next_pos >= pos {
            // 极端超长单行超过一个 chunk：强制前移避免死循环
            pos = *virt_start + start_in_file;
            last_aligned_virt = pos;
        } else {
            pos = next_pos;
        }
    }

    // 逆序拼回时间正序（旧 → 新）
    collected_chunks.reverse();
    let mut all: Vec<LocalLogLine> = Vec::with_capacity(collected_count);
    for mut chunk in collected_chunks {
        all.append(&mut chunk);
    }

    let matched_count = all.len();
    let mut truncated = last_aligned_virt > 0;
    let mut next_cursor = if last_aligned_virt > 0 {
        Some(last_aligned_virt)
    } else {
        None
    };

    let lines = if matched_count > filter.lines {
        truncated = true;
        let cut_idx = matched_count - filter.lines;
        // 若当前页被 filter.lines 截断，游标回退到本页第一条保留行的精确字节偏移！
        if let Some(first_kept) = all.get(cut_idx) {
            if let Some((fname, off_str)) = first_kept.key.rsplit_once(':') {
                if let Ok(off) = off_str.parse::<u64>() {
                    if let Some((_, _, virt_start, _)) = entries.iter().find(|(n, _, _, _)| n == fname) {
                        next_cursor = Some(*virt_start + off);
                    }
                }
            }
        }
        all.split_off(cut_idx)
    } else {
        all
    };

    let has_more = next_cursor.map(|c| c > 0).unwrap_or(false);
    ChunkedReadResult {
        files: file_names,
        lines,
        truncated,
        matched_count,
        has_more,
        next_cursor,
        #[cfg(test)]
        bytes_read: scanned_bytes,
    }
}

// ── 增量字节偏移状态（OS 原生监听，支持跨零点与半行缓读）──

#[derive(Debug)]
struct FileCursor {
    offset: u64,
    carry: ParseCarry,
}

#[derive(Debug)]
struct IncrementalReader {
    root_dir: PathBuf,
    log_dir: PathBuf,
    redactor: LocalLogRedactor,
    filter: LocalLogFilter,
    cursors: HashMap<String, FileCursor>,
    watching_log_dir: bool,
}

impl IncrementalReader {
    fn new(verified: VerifiedNode, filter: LocalLogFilter) -> Self {
        let mut cursors = HashMap::new();
        let files = list_allowed_log_files(&verified.log_dir, &verified.root_dir, 2);
        for name in &files {
            if let Some((_full, meta)) = is_safe_regular_log_file(&verified.log_dir, &verified.root_dir, name) {
                cursors.insert(
                    name.clone(),
                    FileCursor {
                        offset: meta.len(),
                        carry: ParseCarry::default(),
                    },
                );
            }
        }
        let watching_log_dir = fs::symlink_metadata(&verified.log_dir)
            .map(|m| !m.file_type().is_symlink() && m.is_dir())
            .unwrap_or(false);
        Self {
            root_dir: verified.root_dir,
            log_dir: verified.log_dir,
            redactor: verified.redactor,
            filter,
            cursors,
            watching_log_dir,
        }
    }

    fn current_files(&self) -> Vec<String> {
        list_allowed_log_files(&self.log_dir, &self.root_dir, 2)
    }

    fn drain_new_lines(&mut self) -> (Vec<String>, Vec<LocalLogLine>) {
        let files = list_allowed_log_files(&self.log_dir, &self.root_dir, 2);
        let active_set: HashSet<&str> = files.iter().map(String::as_str).collect();
        self.cursors.retain(|k, _| active_set.contains(k.as_str()));

        let mut emitted = Vec::new();
        for name in &files {
            let Some((full, meta)) = is_safe_regular_log_file(&self.log_dir, &self.root_dir, name) else {
                continue;
            };
            let len = meta.len();
            let cursor = self.cursors.entry(name.clone()).or_insert_with(|| FileCursor {
                offset: 0,
                carry: ParseCarry::default(),
            });
            if len < cursor.offset {
                cursor.offset = 0;
                cursor.carry = ParseCarry::default();
            }
            if len == cursor.offset {
                continue;
            }
            let Ok(mut file) = File::open(&full) else {
                continue;
            };
            if file.seek(SeekFrom::Start(cursor.offset)).is_err() {
                continue;
            }
            let to_read = (len - cursor.offset).min(LOCAL_LOGS_MAX_SCAN_BYTES) as usize;
            let mut buf = vec![0u8; to_read];
            let mut got = 0usize;
            while got < to_read {
                match file.read(&mut buf[got..]) {
                    Ok(0) => break,
                    Ok(n) => got += n,
                    Err(_) => break,
                }
            }
            buf.truncate(got);
            let Some(last_nl) = buf.iter().rposition(|&b| b == b'\n') else {
                continue;
            };
            let complete = &buf[..=last_nl];
            let chunk_start = cursor.offset;
            cursor.offset += complete.len() as u64;
            let text = String::from_utf8_lossy(complete);
            let (parsed, _) = parse_log_chunk(name, &text, chunk_start, false, &mut cursor.carry);
            for mut line in parsed {
                line.text = self.redactor.redact(&line.text);
                if self.filter.matches(&line) {
                    emitted.push(line);
                }
            }
        }
        (files, emitted)
    }
}

struct ActiveWatch {
    _watcher: RecommendedWatcher,
    stop: Arc<AtomicBool>,
    created_seq: u64,
}

static WATCH_SEQ: AtomicU64 = AtomicU64::new(1);
static ACTIVE_WATCHES: LazyLock<Mutex<HashMap<String, ActiveWatch>>> =
    LazyLock::new(|| Mutex::new(HashMap::new()));

pub fn stop_watch_inner(watch_id: &str) {
    if let Ok(mut map) = ACTIVE_WATCHES.lock() {
        if let Some(w) = map.remove(watch_id) {
            w.stop.store(true, Ordering::SeqCst);
        }
    }
}

pub fn stop_all_watches() {
    if let Ok(mut map) = ACTIVE_WATCHES.lock() {
        for (_, w) in map.drain() {
            w.stop.store(true, Ordering::SeqCst);
        }
    }
}

fn start_watch_with_callback<F>(
    watch_id: String,
    verified: VerifiedNode,
    filter: LocalLogFilter,
    mut on_lines: F,
) -> Result<Vec<String>, String>
where
    F: FnMut(Vec<String>, Vec<LocalLogLine>) + Send + 'static,
{
    if watch_id.is_empty() || watch_id.len() > 160 {
        return Err("invalid watch_id".into());
    }

    stop_watch_inner(&watch_id);

    let reader = IncrementalReader::new(verified.clone(), filter);
    let initial_files = reader.current_files();
    let watch_target = if reader.watching_log_dir {
        verified.log_dir.clone()
    } else {
        verified.node_dir.clone()
    };

    let (tx, rx) = mpsc::channel::<notify::Result<Event>>();
    let mut watcher = notify::recommended_watcher(move |res| {
        let _ = tx.send(res);
    })
    .map_err(|e| format!("failed to create file watcher: {e}"))?;

    watcher
        .watch(&watch_target, RecursiveMode::NonRecursive)
        .map_err(|e| format!("failed to watch log directory: {e}"))?;

    let stop = Arc::new(AtomicBool::new(false));
    let stop_worker = Arc::clone(&stop);
    let reader_arc = Arc::new(Mutex::new(reader));
    let reader_worker = Arc::clone(&reader_arc);

    {
        let mut map = ACTIVE_WATCHES
            .lock()
            .map_err(|_| "watch registry poisoned".to_owned())?;
        // 并发监听上限（MAX_ACTIVE_WATCHES = 8）：超限时按 created_seq 淘汰最旧的 watcher，防泄漏。
        while map.len() >= MAX_ACTIVE_WATCHES {
            let oldest = map
                .iter()
                .min_by_key(|(_, w)| w.created_seq)
                .map(|(k, _)| k.clone());
            if let Some(oldest_key) = oldest {
                if let Some(removed) = map.remove(&oldest_key) {
                    removed.stop.store(true, Ordering::SeqCst);
                }
            } else {
                break;
            }
        }
        let seq = WATCH_SEQ.fetch_add(1, Ordering::Relaxed);
        map.insert(
            watch_id.clone(),
            ActiveWatch {
                _watcher: watcher,
                stop,
                created_seq: seq,
            },
        );
    }

    let wid_for_upgrade = watch_id;
    let log_dir_for_upgrade = verified.log_dir;
    let root_for_upgrade = verified.root_dir;

    thread::spawn(move || {
        while let Ok(_first) = rx.recv() {
            if stop_worker.load(Ordering::SeqCst) {
                break;
            }
            while rx.try_recv().is_ok() {
                if stop_worker.load(Ordering::SeqCst) {
                    return;
                }
            }
            if stop_worker.load(Ordering::SeqCst) {
                break;
            }

            let mut need_upgrade = false;
            let batch = {
                let Ok(mut r) = reader_worker.lock() else {
                    break;
                };
                if !r.watching_log_dir
                    && fs::symlink_metadata(&log_dir_for_upgrade)
                        .map(|m| !m.file_type().is_symlink() && m.is_dir())
                        .unwrap_or(false)
                    && fs::canonicalize(&log_dir_for_upgrade)
                        .map(|c| c.starts_with(&root_for_upgrade))
                        .unwrap_or(false)
                {
                    r.watching_log_dir = true;
                    need_upgrade = true;
                }
                r.drain_new_lines()
            };

            if need_upgrade {
                if let Ok(mut map) = ACTIVE_WATCHES.lock() {
                    if let Some(active) = map.get_mut(&wid_for_upgrade) {
                        let _ = active
                            ._watcher
                            .watch(&log_dir_for_upgrade, RecursiveMode::NonRecursive);
                    }
                }
            }

            if !batch.1.is_empty() {
                on_lines(batch.0, batch.1);
            }
        }
    });

    Ok(initial_files)
}

// ── 单一专用 Tauri 命令 ──

const DISCOVERY_CACHE_TTL_SECS: u64 = 15;
const DISCOVERY_CACHE_MAX_SCOPES: usize = 16;

#[derive(Clone, Debug)]
struct CachedDiscovery {
    cached_at: u64,
    nodes: Vec<AuthorizedLocalNode>,
}

static DISCOVERY_CACHE: LazyLock<Mutex<HashMap<String, CachedDiscovery>>> =
    LazyLock::new(|| Mutex::new(HashMap::new()));

fn peek_discovery_cache(scope: &str, now: u64) -> Option<Vec<AuthorizedLocalNode>> {
    let guard = DISCOVERY_CACHE.lock().unwrap_or_else(|e| e.into_inner());
    let entry = guard.get(scope)?;
    if now.saturating_sub(entry.cached_at) <= DISCOVERY_CACHE_TTL_SECS {
        Some(entry.nodes.clone())
    } else {
        None
    }
}

fn put_discovery_cache(scope: &str, now: u64, nodes: &[AuthorizedLocalNode]) {
    let mut guard = DISCOVERY_CACHE.lock().unwrap_or_else(|e| e.into_inner());
    if guard.len() >= DISCOVERY_CACHE_MAX_SCOPES && !guard.contains_key(scope) {
        if let Some(oldest_key) = guard
            .iter()
            .min_by_key(|(_, v)| v.cached_at)
            .map(|(k, _)| k.clone())
        {
            guard.remove(&oldest_key);
        }
    }
    guard.insert(
        scope.to_owned(),
        CachedDiscovery {
            cached_at: now,
            nodes: nodes.to_vec(),
        },
    );
}

fn unmatched_read_response() -> ReadNodeLogResponse {
    ReadNodeLogResponse::Read {
        matched: false,
        files: Vec::new(),
        lines: Vec::new(),
        truncated: false,
        matched_count: 0,
        has_more: false,
        next_cursor: None,
        now_ts: now_epoch_ms(),
    }
}

async fn list_authorized_with_auth(
    auth: Option<crate::TrustedDesktopHubAuth>,
    refresh: bool,
    home: Option<&Path>,
) -> Vec<AuthorizedLocalNode> {
    let Some(auth) = auth else {
        return Vec::new();
    };
    let expected_scope = ExpectedNodeScope {
        server_url: Some(&auth.server_url),
        network_id: auth.network_id.as_deref(),
    };
    let scope = auth_scope_fingerprint(&auth.server_url, &auth.token, auth.network_id.as_deref());
    if refresh {
        let outcome =
            query_hub_visible_nodes(&auth.server_url, &auth.token, auth.network_id.as_deref()).await;
        return with_grant_cache(home, |grants, _| {
            let now = now_epoch_secs();
            sync_grants_with_hub_list(grants, &scope, now, outcome);
            let found = list_authorized_local_nodes_in_grants_scoped(grants, &scope, now, home, expected_scope);
            put_discovery_cache(&scope, now, &found);
            found
        });
    }
    let now = now_epoch_secs();
    if let Some(cached) = peek_discovery_cache(&scope, now) {
        return cached;
    }
    let mut guard = GRANT_CACHE.lock().unwrap_or_else(|e| e.into_inner());
    let grants = guard.get_or_insert_with(|| {
        grant_cache_path(home)
            .as_deref()
            .map(load_grants_from_disk)
            .unwrap_or_default()
    });
    let found = list_authorized_local_nodes_in_grants_scoped(grants, &scope, now, home, expected_scope);
    put_discovery_cache(&scope, now, &found);
    found
}

async fn read_local_node_with_auth(
    auth: Option<crate::TrustedDesktopHubAuth>,
    node_id: &str,
    filter: &LocalLogFilter,
    cursor: Option<u64>,
    home: Option<&Path>,
) -> ReadNodeLogResponse {
    let Some(auth) = auth else {
        return unmatched_read_response();
    };
    // 先做 Hub 可见性双重核验（同时拿 Hub 亲口上报的 config_path，前端零路径与零凭据入参）。
    let Some(hub_config_path) = ensure_hub_authorized(
        &auth.server_url,
        &auth.token,
        auth.network_id.as_deref(),
        node_id,
        home,
    )
    .await
    else {
        return unmatched_read_response();
    };
    let Some(verified) = resolve_local_node_by_id_scoped(
        node_id,
        hub_config_path.as_deref(),
        home,
        ExpectedNodeScope {
            server_url: Some(&auth.server_url),
            network_id: auth.network_id.as_deref(),
        },
    ) else {
        return unmatched_read_response();
    };
    let res = read_verified_node_chunked(&verified, filter, cursor);
    ReadNodeLogResponse::Read {
        matched: true,
        files: res.files,
        lines: res.lines,
        truncated: res.truncated,
        matched_count: res.matched_count,
        has_more: res.has_more,
        next_cursor: res.next_cursor,
        now_ts: now_epoch_ms(),
    }
}

async fn verify_watch_with_auth(
    auth: Option<crate::TrustedDesktopHubAuth>,
    node_id: &str,
    home: Option<&Path>,
) -> Result<VerifiedNode, String> {
    let auth = auth.ok_or_else(|| "local_node_not_verified".to_owned())?;
    let hub_config_path = ensure_hub_authorized(
        &auth.server_url,
        &auth.token,
        auth.network_id.as_deref(),
        node_id,
        home,
    )
    .await
    .ok_or_else(|| "local_node_not_verified".to_owned())?;
    resolve_local_node_by_id_scoped(
        node_id,
        hub_config_path.as_deref(),
        home,
        ExpectedNodeScope {
            server_url: Some(&auth.server_url),
            network_id: auth.network_id.as_deref(),
        },
    )
    .ok_or_else(|| "local_node_not_verified".to_owned())
}

#[tauri::command]
pub async fn read_node_log(
    app: tauri::AppHandle,
    req: ReadNodeLogRequest,
) -> Result<ReadNodeLogResponse, String> {
    let home = home_dir();
    match req {
        ReadNodeLogRequest::WatchStop { watch_id } => {
            stop_watch_inner(&watch_id);
            Ok(ReadNodeLogResponse::WatchStopped { watch_id })
        }
        ReadNodeLogRequest::ListAuthorized {
            profile_id,
            network_id,
            refresh,
        } => {
            let auth = crate::resolve_desktop_hub_auth(
                profile_id.as_deref(),
                network_id.as_deref(),
            );
            let nodes =
                list_authorized_with_auth(auth, refresh == Some(true), home.as_deref()).await;
            Ok(ReadNodeLogResponse::AuthorizedNodes { nodes })
        }
        ReadNodeLogRequest::Read {
            node_id,
            profile_id,
            network_id,
            lines,
            cursor,
            level,
            grep,
            since_ts,
        } => {
            let auth = crate::resolve_desktop_hub_auth(
                profile_id.as_deref(),
                network_id.as_deref(),
            );
            let filter = LocalLogFilter::from_raw(lines, level, grep, since_ts);
            Ok(read_local_node_with_auth(auth, &node_id, &filter, cursor, home.as_deref()).await)
        }
        ReadNodeLogRequest::WatchStart {
            watch_id,
            node_id,
            profile_id,
            network_id,
            level,
            grep,
        } => {
            let auth = crate::resolve_desktop_hub_auth(
                profile_id.as_deref(),
                network_id.as_deref(),
            );
            let verified = verify_watch_with_auth(auth, &node_id, home.as_deref()).await?;
            let filter = LocalLogFilter::from_raw(Some(LOCAL_LOGS_MAX_LINES), level, grep, None);
            let wid = watch_id.clone();
            let wid_err = watch_id.clone();
            let app_cb = app.clone();
            let files = start_watch_with_callback(watch_id.clone(), verified, filter, move |files, lines| {
                let _ = app_cb.emit(
                    LOCAL_LOGS_EVENT_NAME,
                    LocalLogsEventPayload::Lines {
                        watch_id: wid.clone(),
                        files,
                        lines,
                        now_ts: now_epoch_ms(),
                    },
                );
            })
            .map_err(|err| {
                let _ = app.emit(
                    LOCAL_LOGS_EVENT_NAME,
                    LocalLogsEventPayload::Error {
                        watch_id: wid_err,
                        error: err.clone(),
                    },
                );
                err
            })?;
            Ok(ReadNodeLogResponse::WatchStarted { watch_id, files })
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use tempfile::tempdir;

    /// 串行化共用全局 `ACTIVE_WATCHES`（上限 8）的两个 watcher 测试，避免默认多线程 `cargo test` 互相淘汰。
    static WATCH_TEST_LOCK: LazyLock<Mutex<()>> = LazyLock::new(|| Mutex::new(()));

    fn write_home_node(home: &Path, dir_name: &str, node_id: &str, token: &str) -> (PathBuf, PathBuf) {
        let node_dir = home.join(".anet").join("nodes").join(dir_name);
        let logs_dir = node_dir.join("logs");
        fs::create_dir_all(&logs_dir).unwrap();
        let cfg = node_dir.join("config.json");
        fs::write(
            &cfg,
            serde_json::json!({
                "node_id": node_id,
                "token": token,
                "alias": dir_name
            })
            .to_string(),
        )
        .unwrap();
        (cfg, logs_dir)
    }

    #[test]
    fn blocks_path_traversal_and_rejects_mismatched_node_id() {
        let home = tempdir().unwrap();
        let (_cfg, _logs) = write_home_node(home.path(), "alpha", "n_real_1", "ntok_secret_real_123456");

        // 正常推导命中
        assert!(resolve_local_node_by_id("n_real_1", None, Some(home.path())).is_some());
        // 不存在的 node_id 拒绝
        assert!(resolve_local_node_by_id("n_other_2", None, Some(home.path())).is_none());
        // 含 ../ 或路径分隔符的恶意 node_id 全部拒绝
        for bad in ["../alpha", "..\\alpha", "a/b", "n_real_1\0", " ", ""] {
            assert!(
                resolve_local_node_by_id(bad, None, Some(home.path())).is_none(),
                "must reject malicious node_id: {bad:?}"
            );
        }
    }

    #[cfg(unix)]
    #[test]
    fn blocks_symlink_escape_at_node_dir_config_logs_dir_and_log_file() {
        use std::os::unix::fs::symlink;
        let home = tempdir().unwrap();
        let outside = tempdir().unwrap();
        let outside_node = outside.path().join("escaped_node");
        fs::create_dir_all(outside_node.join("logs")).unwrap();
        fs::write(outside_node.join("config.json"), r#"{"node_id":"n_esc_1"}"#).unwrap();
        fs::write(outside_node.join("logs").join("2026-12-05.log"), "[12:00:00] [INFO ] escaped\n").unwrap();

        let nodes_root = home.path().join(".anet").join("nodes");
        fs::create_dir_all(&nodes_root).unwrap();

        // 1. 节点目录是软链指向 anet 外部 → 必须拒绝
        symlink(&outside_node, nodes_root.join("n_esc_1")).unwrap();
        assert!(resolve_local_node_by_id("n_esc_1", None, Some(home.path())).is_none());

        // 2. config.json 是软链 → 必须拒绝
        let link_cfg_dir = nodes_root.join("n_esc_2");
        fs::create_dir_all(&link_cfg_dir).unwrap();
        let outside_cfg = outside.path().join("cfg2.json");
        fs::write(&outside_cfg, r#"{"node_id":"n_esc_2"}"#).unwrap();
        symlink(&outside_cfg, link_cfg_dir.join("config.json")).unwrap();
        assert!(resolve_local_node_by_id("n_esc_2", None, Some(home.path())).is_none());

        // 3. logs/ 目录是软链指向外部 → 整个节点拒绝
        let link_logs_dir = nodes_root.join("n_esc_3");
        fs::create_dir_all(&link_logs_dir).unwrap();
        fs::write(link_logs_dir.join("config.json"), r#"{"node_id":"n_esc_3"}"#).unwrap();
        symlink(outside_node.join("logs"), link_logs_dir.join("logs")).unwrap();
        assert!(resolve_local_node_by_id("n_esc_3", None, Some(home.path())).is_none());

        // 4. logs/ 内单个日志文件是软链指向外部 → 忽略不读
        let (_cfg4, logs4) = write_home_node(home.path(), "n_esc_4", "n_esc_4", "ntok_secret_444");
        symlink(outside_node.join("logs").join("2026-12-05.log"), logs4.join("2026-12-05.log")).unwrap();
        let verified4 = resolve_local_node_by_id("n_esc_4", None, Some(home.path())).unwrap();
        assert!(list_allowed_log_files(&verified4.log_dir, &verified4.root_dir, 14).is_empty());
    }

    #[test]
    fn double_verification_blocks_invisible_node_and_supports_offline_for_authorized_user() {
        let mut grants = PersistedGrants::default();
        let scope_user_a = auth_scope_fingerprint("https://hub.example", "utok_user_a", Some("net_1"));
        let scope_user_b = auth_scope_fingerprint("https://hub.example", "utok_user_b", Some("net_1"));
        let t0 = 1_700_000_000u64;

        // 1. 看不到的节点：即使本机有日志，Hub 返回 NotVisible → 拒绝
        assert!(authorize_with_outcome(&mut grants, &scope_user_a, "n_hidden", t0, HubVisibilityOutcome::NotVisible).is_none());
        // 断网时从未授权过的隐藏节点依然拒绝
        assert!(authorize_with_outcome(&mut grants, &scope_user_a, "n_hidden", t0 + 10, HubVisibilityOutcome::NetworkError).is_none());

        // 2. 用户 A 看得到的节点：Hub 返回 Visible → 放行并记录授权缓存（含 Hub 上报的 alias 与 config_path）
        let ok = authorize_with_outcome(
            &mut grants,
            &scope_user_a,
            "n_mine",
            t0,
            HubVisibilityOutcome::Visible {
                alias: Some("mine".into()),
                hub_config_path: Some("/work/custom/.anet/nodes/mine/config.json".into()),
            },
        );
        assert_eq!(ok, Some(Some("/work/custom/.anet/nodes/mine/config.json".into())));
        assert!(fresh_online_grant(&grants, &scope_user_a, "n_mine", t0 + 10).is_some());

        // 3. 断网后：用户 A 仍可看自己已核验过的同机节点日志
        assert!(authorize_with_outcome(&mut grants, &scope_user_a, "n_mine", t0 + 600, HubVisibilityOutcome::NetworkError).is_some());

        // 4. 换登录用户 B（同台电脑）：绝不能继承用户 A 的缓存授权！
        assert!(authorize_with_outcome(&mut grants, &scope_user_b, "n_mine", t0 + 600, HubVisibilityOutcome::NetworkError).is_none());

        // 5. 权限被回收（Hub 恢复在线并返回 NotVisible）：立刻吊销缓存，再次断网也不再放行
        assert!(authorize_with_outcome(&mut grants, &scope_user_a, "n_mine", t0 + 700, HubVisibilityOutcome::NotVisible).is_none());
        assert!(authorize_with_outcome(&mut grants, &scope_user_a, "n_mine", t0 + 710, HubVisibilityOutcome::NetworkError).is_none());
    }

    #[test]
    fn redacts_all_credential_shapes_and_filters_grep_after_redaction() {
        let home = tempdir().unwrap();
        let (_cfg, logs) = write_home_node(home.path(), "sec", "n_sec_1", "customCfgSecretValue999");
        fs::write(
            home.path().join(".anet").join("nodes").join("sec").join("secrets.env"),
            "GITHUB_PAT=\"envSecretValueABC123\"\n",
        )
        .unwrap();

        let raw_lines = [
            "[12:00:01] [INFO ] [sec] tok=ntok_abc123XYZ and utok_xyz789",
            "[12:00:02] [INFO ] [sec] Authorization: Bearer superSecretBearer999",
            "[12:00:03] [INFO ] [sec] {\"authorization\": \"Basic dXNlcjpwYXNz\"}",
            "[12:00:04] [INFO ] [sec] jwt=eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjM0NTY3OCJ9.SflKxwRJSMeKKF2QT4fwpMeJf36POk6yJV_adQssw5c",
            "[12:00:05] [INFO ] [sec] gh=ghp_1234567890abcdef1234567890abcdef1234 aws=AKIAIOSFODNN7EXAMPLE db=postgres://admin:superpass@db.local:5432/app",
            "[12:00:06] [INFO ] [sec] vendor sk-abcdef1234567890abcd xai-abcdef1234567890abcd AIzaSyD123456789012345678901234567890",
            "[12:00:07] [ERROR] [sec] api_key=myRawApiKey123 password=\"myRawPass\" customCfgSecretValue999 envSecretValueABC123",
        ];
        fs::write(logs.join("2026-12-05.log"), format!("{}\n", raw_lines.join("\n"))).unwrap();

        let verified = resolve_local_node_by_id("n_sec_1", None, Some(home.path())).unwrap();
        let all = read_verified_node_chunked(&verified, &LocalLogFilter::from_raw(Some(500), None, None, None), None);
        assert_eq!(all.lines.len(), 7);
        let joined = all.lines.iter().map(|l| l.text.as_str()).collect::<Vec<_>>().join("\n");
        for leak in [
            "ntok_abc123XYZ",
            "utok_xyz789",
            "superSecretBearer999",
            "dXNlcjpwYXNz",
            "SflKxwRJSMeKKF2QT4fwpMeJf36POk6yJV_adQssw5c",
            "ghp_1234567890abcdef1234567890abcdef1234",
            "AKIAIOSFODNN7EXAMPLE",
            "superpass",
            "sk-abcdef1234567890abcd",
            "xai-abcdef1234567890abcd",
            "AIzaSyD123456789012345678901234567890",
            "myRawApiKey123",
            "myRawPass",
            "customCfgSecretValue999",
            "envSecretValueABC123",
        ] {
            assert!(!joined.contains(leak), "leaked secret: {leak}\n{joined}");
        }

        // grep 在脱敏后运行：搜原始密钥不得命中（防探测神谕）
        let oracle = read_verified_node_chunked(
            &verified,
            &LocalLogFilter::from_raw(Some(500), None, Some("superSecretBearer".into()), None),
            None,
        );
        assert_eq!(oracle.lines.len(), 0);
    }

    #[test]
    fn large_log_reads_only_tail_chunk_and_paginates_upward_by_cursor() {
        let home = tempdir().unwrap();
        let (_cfg, logs) = write_home_node(home.path(), "big", "n_big_1", "ntok_big_secret_123");
        // 写约 1.2 MB（> 4 个 256 KiB 分块），验证首次只读尾部块而不读全文件
        let pad = "p".repeat(380);
        let mut content = String::new();
        for i in 0..3_000 {
            content.push_str(&format!("[12:00:00] [INFO ] [big] line-{i:04} {pad}\n"));
        }
        let file_len = content.len() as u64;
        assert!(file_len > 1_100_000);
        fs::write(logs.join("2026-12-05.log"), &content).unwrap();

        let verified = resolve_local_node_by_id("n_big_1", None, Some(home.path())).unwrap();
        let page1 = read_verified_node_chunked(&verified, &LocalLogFilter::from_raw(Some(300), None, None, None), None);
        assert_eq!(page1.lines.len(), 300);
        assert!(page1.has_more);
        assert!(page1.next_cursor.is_some());
        assert!(page1.bytes_read <= LOCAL_LOGS_CHUNK_BYTES, "must only read tail chunk, read={}", page1.bytes_read);
        assert!(page1.lines.last().unwrap().text.contains("line-2999"));
        assert!(page1.lines.first().unwrap().text.contains("line-2700"));

        // 向上翻页：传入 cursor，读前 300 行（line-2400..line-2699），零重复、零遗漏
        let page2 = read_verified_node_chunked(
            &verified,
            &LocalLogFilter::from_raw(Some(300), None, None, None),
            page1.next_cursor,
        );
        assert_eq!(page2.lines.len(), 300);
        assert!(page2.lines.last().unwrap().text.contains("line-2699"), "got {}", page2.lines.last().unwrap().text);
        assert!(page2.lines.first().unwrap().text.contains("line-2400"), "got {}", page2.lines.first().unwrap().text);
        assert!(page2.bytes_read <= LOCAL_LOGS_CHUNK_BYTES);
    }

    #[test]
    fn prefers_dated_logs_falls_back_to_start_log_and_handles_midnight_rollover() {
        let home = tempdir().unwrap();
        let (_cfg, logs) = write_home_node(home.path(), "roll", "n_roll_1", "ntok_roll_secret_123");
        fs::write(logs.join("start-1.log"), "[09:00:00] [INFO ] [roll] old start\n").unwrap();
        thread::sleep(Duration::from_millis(20));
        fs::write(logs.join("start-2.log"), "[09:01:00] [INFO ] [roll] new start\n").unwrap();
        let verified = resolve_local_node_by_id("n_roll_1", None, Some(home.path())).unwrap();
        let start_res = read_verified_node_chunked(&verified, &LocalLogFilter::from_raw(Some(100), None, None, None), None);
        assert_eq!(start_res.files, vec!["start-2.log"]);
        assert!(start_res.lines[0].text.contains("new start"));

        // 写入日期日志后自动切到日期日志并支持跨零点增量读取
        let day1 = logs.join("2026-12-04.log");
        fs::write(&day1, "[23:59:58] [INFO ] [roll] d1\n").unwrap();
        let mut reader = IncrementalReader::new(verified, LocalLogFilter::from_raw(Some(500), None, None, None));
        {
            let mut f = fs::OpenOptions::new().append(true).open(&day1).unwrap();
            f.write_all(b"[23:59:59] [INFO ] [roll] half-").unwrap();
        }
        assert!(reader.drain_new_lines().1.is_empty());
        {
            let mut f = fs::OpenOptions::new().append(true).open(&day1).unwrap();
            f.write_all(b"done\n").unwrap();
        }
        let (_f, l1) = reader.drain_new_lines();
        assert_eq!(l1.len(), 1);
        assert!(l1[0].text.contains("half-done"));

        let day2 = logs.join("2026-12-05.log");
        fs::write(&day2, "[00:00:01] [WARN ] [roll] midnight\n").unwrap();
        let (f2, l2) = reader.drain_new_lines();
        assert_eq!(f2, vec!["2026-12-04.log", "2026-12-05.log"]);
        assert_eq!(l2.len(), 1);
        assert_eq!(l2[0].key, "2026-12-05.log:0");
    }

    #[test]
    fn native_watcher_emits_redacted_incremental_lines_and_releases_cleanly() {
        let _watch_guard = WATCH_TEST_LOCK.lock().unwrap_or_else(|e| e.into_inner());
        let home = tempdir().unwrap();
        let (_cfg, logs) = write_home_node(home.path(), "live", "n_live_1", "ntok_watch_secret_777");
        let log_file = logs.join("2026-12-05.log");
        fs::write(&log_file, "[12:00:00] [INFO ] [live] boot\n").unwrap();

        let verified = resolve_local_node_by_id("n_live_1", None, Some(home.path())).unwrap();
        let (tx, rx) = mpsc::channel::<Vec<LocalLogLine>>();
        let watch_id = format!("test-watch-{}", now_epoch_ms());
        let files = start_watch_with_callback(
            watch_id.clone(),
            verified,
            LocalLogFilter::from_raw(Some(500), None, None, None),
            move |_files, lines| {
                let _ = tx.send(lines);
            },
        )
        .expect("watcher should start");
        assert_eq!(files, vec!["2026-12-05.log"]);

        thread::sleep(Duration::from_millis(80));
        {
            let mut f = fs::OpenOptions::new().append(true).open(&log_file).unwrap();
            writeln!(f, "[12:00:02] [ERROR] [live] crash token=ntok_watch_secret_777").unwrap();
            f.flush().unwrap();
        }
        let got = rx.recv_timeout(Duration::from_secs(3)).expect("should receive OS notify event");
        assert_eq!(got.len(), 1);
        assert!(got[0].text.contains("crash"));
        assert!(!got[0].text.contains("ntok_watch_secret_777"));
        assert!(got[0].text.contains("[REDACTED]"));

        stop_watch_inner(&watch_id);
        assert!(!ACTIVE_WATCHES.lock().unwrap().contains_key(&watch_id));
    }

    #[test]
    fn evicts_oldest_watcher_when_cap_of_eight_is_exceeded() {
        let _watch_guard = WATCH_TEST_LOCK.lock().unwrap_or_else(|e| e.into_inner());
        let home = tempdir().unwrap();
        let (_cfg, logs) = write_home_node(home.path(), "cap", "n_cap_1", "ntok_cap_secret_123");
        fs::write(logs.join("2026-12-05.log"), "[12:00:00] [INFO ] [cap] ok\n").unwrap();
        let verified = resolve_local_node_by_id("n_cap_1", None, Some(home.path())).unwrap();

        let prefix = format!("cap-test-{}", now_epoch_ms());
        let ids: Vec<String> = (0..=MAX_ACTIVE_WATCHES).map(|i| format!("{prefix}-{i}")).collect();
        for id in &ids {
            start_watch_with_callback(
                id.clone(),
                verified.clone(),
                LocalLogFilter::from_raw(Some(100), None, None, None),
                |_, _| {},
            )
            .expect("watcher should start");
        }
        {
            let map = ACTIVE_WATCHES.lock().unwrap();
            assert!(map.len() <= MAX_ACTIVE_WATCHES);
            assert!(!map.contains_key(&ids[0]), "oldest watcher should be evicted");
            assert!(map.contains_key(&ids[MAX_ACTIVE_WATCHES]), "newest watcher should be retained");
        }
        for id in &ids {
            stop_watch_inner(id);
        }
    }

    #[test]
    fn matches_shared_redaction_fixture() {
        #[derive(Deserialize)]
        struct Case {
            name: String,
            input: String,
            expected: String,
        }
        let raw = include_str!("../../src/log-redaction-fixtures.json");
        let cases: Vec<Case> = serde_json::from_str(raw).expect("valid shared fixture json");
        assert!(cases.len() >= 8);
        let redactor = LocalLogRedactor::default();
        for c in cases {
            assert_eq!(redactor.redact(&c.input), c.expected, "fixture mismatch: {}", c.name);
        }
    }

    #[test]
    fn resolves_project_dir_node_outside_home_and_rejects_bad_shape_or_symlink() {
        let home = tempdir().unwrap();
        let workspace = tempdir().unwrap();

        // 1. 项目目录在 home 之外：<tmp>/proj/.anet/nodes/a/config.json + logs/2026-12-05.log
        let proj_nodes_root = workspace.path().join("proj").join(".anet").join("nodes");
        let proj_node_dir = proj_nodes_root.join("a");
        let proj_logs_dir = proj_node_dir.join("logs");
        fs::create_dir_all(&proj_logs_dir).unwrap();
        let proj_cfg = proj_node_dir.join("config.json");
        fs::write(
            &proj_cfg,
            serde_json::json!({
                "node_id": "n_proj_1",
                "token": "ntok_proj_secret_987654",
                "alias": "a"
            })
            .to_string(),
        )
        .unwrap();
        fs::write(
            proj_logs_dir.join("2026-12-05.log"),
            "[12:00:01] [INFO ] [a] started from project dir\n[12:00:02] [ERROR] [a] auth token=ntok_proj_secret_987654\n",
        )
        .unwrap();

        // 仅扫 home 时找不到（确认确实在 ~/.anet 之外）
        assert!(resolve_local_node_by_id("n_proj_1", None, Some(home.path())).is_none());

        // 通过 Hub /api/nodes 返回的 config_path 命中，且约束根严格为对应的 .anet/nodes 目录
        let proj_cfg_str = proj_cfg.to_string_lossy().into_owned();
        let verified = resolve_local_node_by_id("n_proj_1", Some(&proj_cfg_str), Some(home.path()))
            .expect("project-dir node under .anet/nodes/<dir>/config.json must resolve");
        assert_eq!(verified.root_dir, fs::canonicalize(&proj_nodes_root).unwrap());
        let read = read_verified_node_chunked(&verified, &LocalLogFilter::from_raw(Some(50), None, None, None), None);
        assert_eq!(read.files, vec!["2026-12-05.log"]);
        assert_eq!(read.lines.len(), 2);
        assert!(read.lines[0].text.contains("started from project dir"));
        assert!(!read.lines[1].text.contains("ntok_proj_secret_987654"));
        assert!(read.lines[1].text.contains("[REDACTED]"));

        // 断网恢复：授权缓存里记住的 Hub config_path 断网后仍能解析并读日志
        let mut grants = PersistedGrants::default();
        let scope = auth_scope_fingerprint("https://hub.example", "utok_proj_user", Some("net_1"));
        assert!(authorize_with_outcome(
            &mut grants,
            &scope,
            "n_proj_1",
            1_700_000_000,
            HubVisibilityOutcome::Visible {
                alias: Some("a".into()),
                hub_config_path: Some(proj_cfg_str.clone()),
            },
        )
        .is_some());
        let cached_cfg = authorize_with_outcome(
            &mut grants,
            &scope,
            "n_proj_1",
            1_700_000_600,
            HubVisibilityOutcome::NetworkError,
        )
        .flatten()
        .expect("offline grant must retain Hub config_path");
        assert!(resolve_local_node_by_id("n_proj_1", Some(&cached_cfg), Some(home.path())).is_some());

        // 2. 也接受 .../.anet/config.json 形态（约束根为对应 .anet 目录）
        let flat_anet = workspace.path().join("flat_proj").join(".anet");
        fs::create_dir_all(flat_anet.join("logs")).unwrap();
        let flat_cfg = flat_anet.join("config.json");
        fs::write(&flat_cfg, r#"{"node_id":"n_flat_1"}"#).unwrap();
        fs::write(flat_anet.join("logs").join("2026-12-05.log"), "[12:01:00] [INFO ] flat ok\n").unwrap();
        let flat_verified =
            resolve_local_node_by_id("n_flat_1", Some(&flat_cfg.to_string_lossy()), Some(home.path()))
                .expect(".anet/config.json shape must resolve");
        assert_eq!(flat_verified.root_dir, fs::canonicalize(&flat_anet).unwrap());

        // 3. 负例：同样结构但缺少 .anet/nodes（或路径形态不符）一律拒绝！
        for bad_rel in [
            "bad_no_anet/a",
            "bad_nodes_only/nodes/a",
            "bad_wrong_parent/.anet/other/a",
            "bad_too_deep/.anet/nodes/a/sub",
        ] {
            let dir = workspace.path().join(bad_rel);
            fs::create_dir_all(dir.join("logs")).unwrap();
            let cfg = dir.join("config.json");
            fs::write(&cfg, r#"{"node_id":"n_bad_shape"}"#).unwrap();
            fs::write(dir.join("logs").join("2026-12-05.log"), "[12:02:00] [INFO ] nope\n").unwrap();
            assert!(
                resolve_local_node_by_id("n_bad_shape", Some(&cfg.to_string_lossy()), Some(home.path())).is_none(),
                "must reject non-.anet/nodes path shape: {bad_rel}"
            );
        }

        // 4. 负例（Unix）：路径中间任意一层含软链一律拒绝！
        #[cfg(unix)]
        {
            use std::os::unix::fs::symlink;
            let link_proj = workspace.path().join("link_proj");
            symlink(workspace.path().join("proj"), &link_proj).unwrap();
            let via_proj_link = link_proj.join(".anet").join("nodes").join("a").join("config.json");
            assert!(
                resolve_local_node_by_id("n_proj_1", Some(&via_proj_link.to_string_lossy()), Some(home.path()))
                    .is_none(),
                "must reject Hub config_path with symlink ancestor"
            );

            let holder = workspace.path().join("link_anet_holder");
            fs::create_dir_all(&holder).unwrap();
            symlink(workspace.path().join("proj").join(".anet"), holder.join(".anet")).unwrap();
            let via_anet_link = holder.join(".anet").join("nodes").join("a").join("config.json");
            assert!(
                resolve_local_node_by_id("n_proj_1", Some(&via_anet_link.to_string_lossy()), Some(home.path()))
                    .is_none(),
                "must reject Hub config_path with symlink .anet dir"
            );
        }
    }

    #[test]
    fn cold_start_offline_persists_alias_node_id_isolates_accounts_and_revokes() {
        let home = tempdir().unwrap();
        let workspace = tempdir().unwrap();

        // 本机 3 个节点：1 个在 ~/.anet（已授权），1 个在 home 外项目目录（已授权），1 个在 ~/.anet（未授权）
        let (_cfg_home, logs_home) = write_home_node(home.path(), "home-a", "n_home_a", "ntok_home_secret_123");
        fs::write(logs_home.join("2026-12-05.log"), "[12:00:00] [INFO ] [home-a] home log ok\n").unwrap();
        let (_cfg_unauth, _logs_unauth) = write_home_node(home.path(), "secret-unauth", "n_unauth", "ntok_unauth_123");

        let proj_dir = workspace.path().join("myproj").join(".anet").join("nodes").join("proj-a");
        fs::create_dir_all(proj_dir.join("logs")).unwrap();
        let proj_cfg = proj_dir.join("config.json");
        fs::write(&proj_cfg, r#"{"node_id":"n_proj_a","alias":"proj-a"}"#).unwrap();
        fs::write(proj_dir.join("logs").join("2026-12-05.log"), "[12:01:00] [ERROR] [proj-a] cold start crash\n").unwrap();

        let scope_user_a = auth_scope_fingerprint("https://hub.example", "utok_user_a", Some("net_1"));
        let scope_user_b = auth_scope_fingerprint("https://hub.example", "utok_user_b", Some("net_1"));
        let scope_other_net = auth_scope_fingerprint("https://hub.example", "utok_user_a", Some("net_2"));
        let t0 = 1_700_000_000u64;

        // 1. 在线同步：用户 A 可见 home-a 与 proj-a，落盘持久化
        let cache_file = grant_cache_path(Some(home.path())).unwrap();
        let mut grants = PersistedGrants::default();
        sync_grants_with_hub_list(
            &mut grants,
            &scope_user_a,
            t0,
            HubNodesListOutcome::Visible(vec![
                HubVisibleNode {
                    node_id: "n_home_a".into(),
                    alias: Some("home-a".into()),
                    hub_config_path: None,
                },
                HubVisibleNode {
                    node_id: "n_proj_a".into(),
                    alias: Some("proj-a".into()),
                    hub_config_path: Some(proj_cfg.to_string_lossy().into_owned()),
                },
                HubVisibleNode {
                    node_id: "n_remote_only".into(),
                    alias: Some("remote-b".into()),
                    hub_config_path: None,
                },
            ]),
        );
        save_grants_to_disk(&cache_file, &grants);

        // 2. 模拟 App 冷启动 + Hub 不可达：从磁盘重新加载，绝不依赖内存缓存
        let mut cold_grants = load_grants_from_disk(&cache_file);
        sync_grants_with_hub_list(&mut cold_grants, &scope_user_a, t0 + 300, HubNodesListOutcome::NetworkError);
        let listed = list_authorized_local_nodes_in_grants(&cold_grants, &scope_user_a, t0 + 300, Some(home.path()));
        assert_eq!(
            listed,
            vec![
                AuthorizedLocalNode { node_id: "n_home_a".into(), alias: "home-a".into() },
                AuthorizedLocalNode { node_id: "n_proj_a".into(), alias: "proj-a".into() },
            ],
            "must list only authorized local nodes (both ~/.anet and project-dir), excluding unauth & remote"
        );
        // 通过冷启动拿到的 node_id 能直接离线读出项目目录日志
        let cached_proj_cfg = authorize_with_outcome(&mut cold_grants, &scope_user_a, "n_proj_a", t0 + 300, HubVisibilityOutcome::NetworkError)
            .expect("proj-a must remain authorized offline");
        let verified_proj = resolve_local_node_by_id("n_proj_a", cached_proj_cfg.as_deref(), Some(home.path())).unwrap();
        let read_proj = read_verified_node_chunked(&verified_proj, &LocalLogFilter::from_raw(Some(50), None, None, None), None);
        assert!(read_proj.lines[0].text.contains("cold start crash"));

        // 3. 换账号 / 换网络：绝不继承用户 A 的 alias→node_id 或节点列表
        assert!(list_authorized_local_nodes_in_grants(&cold_grants, &scope_user_b, t0 + 300, Some(home.path())).is_empty());
        assert!(list_authorized_local_nodes_in_grants(&cold_grants, &scope_other_net, t0 + 300, Some(home.path())).is_empty());

        // 4. 收回 proj-a 可见性后落盘，再次冷启动断网：proj-a 不再出现
        sync_grants_with_hub_list(
            &mut cold_grants,
            &scope_user_a,
            t0 + 600,
            HubNodesListOutcome::Visible(vec![HubVisibleNode {
                node_id: "n_home_a".into(),
                alias: Some("home-a".into()),
                hub_config_path: None,
            }]),
        );
        save_grants_to_disk(&cache_file, &cold_grants);
        let reloaded = load_grants_from_disk(&cache_file);
        let after_revoke = list_authorized_local_nodes_in_grants(&reloaded, &scope_user_a, t0 + 900, Some(home.path()));
        assert_eq!(
            after_revoke,
            vec![AuthorizedLocalNode { node_id: "n_home_a".into(), alias: "home-a".into() }]
        );

        // 5. Token 失效（401/403）：整个作用域授权立刻清空
        let mut unauth_grants = reloaded;
        sync_grants_with_hub_list(&mut unauth_grants, &scope_user_a, t0 + 1000, HubNodesListOutcome::Unauthorized);
        assert!(list_authorized_local_nodes_in_grants(&unauth_grants, &scope_user_a, t0 + 1010, Some(home.path())).is_empty());
    }

    #[test]
    fn request_deserialization_accepts_profile_scope_and_rejects_renderer_credentials() {
        // 合法入参（带或不带可选 profile_id / network_id）正常反序列化
        let read_req: ReadNodeLogRequest = serde_json::from_value(serde_json::json!({
            "op": "read",
            "node_id": "n_1",
            "profile_id": "prof-a",
            "network_id": "net_1",
            "lines": 100
        }))
        .expect("valid read request must deserialize");
        assert!(matches!(
            read_req,
            ReadNodeLogRequest::Read {
                ref node_id,
                ref profile_id,
                ref network_id,
                ..
            } if node_id == "n_1" && profile_id.as_deref() == Some("prof-a") && network_id.as_deref() == Some("net_1")
        ));

        let watch_req: ReadNodeLogRequest = serde_json::from_value(serde_json::json!({
            "op": "watch_start",
            "watch_id": "w_1",
            "node_id": "n_1"
        }))
        .expect("minimal watch_start request must deserialize");
        assert!(matches!(
            watch_req,
            ReadNodeLogRequest::WatchStart {
                ref profile_id,
                ref network_id,
                ..
            } if profile_id.is_none() && network_id.is_none()
        ));

        let list_req: ReadNodeLogRequest = serde_json::from_value(serde_json::json!({
            "op": "list_authorized",
            "profile_id": "prof-a",
            "network_id": "net_1",
            "refresh": true
        }))
        .expect("list_authorized request must deserialize");
        assert!(matches!(
            list_req,
            ReadNodeLogRequest::ListAuthorized {
                refresh: Some(true),
                ..
            }
        ));

        // 严禁前端传入 server_url / token / config_path（deny_unknown_fields 立即拒绝）
        for forged in [
            serde_json::json!({ "op": "read", "node_id": "n_1", "server_url": "http://127.0.0.1:9999" }),
            serde_json::json!({ "op": "read", "node_id": "n_1", "token": "utok_forged" }),
            serde_json::json!({ "op": "read", "node_id": "n_1", "config_path": "/etc/passwd" }),
            serde_json::json!({ "op": "watch_start", "watch_id": "w_1", "node_id": "n_1", "server_url": "http://127.0.0.1:9999" }),
            serde_json::json!({ "op": "watch_start", "watch_id": "w_1", "node_id": "n_1", "token": "utok_forged" }),
            serde_json::json!({ "op": "list_authorized", "server_url": "http://127.0.0.1:9999", "token": "utok_forged" }),
        ] {
            assert!(
                serde_json::from_value::<ReadNodeLogRequest>(forged.clone()).is_err(),
                "must reject forged renderer field: {forged}"
            );
        }
    }

    #[test]
    fn trusted_auth_fails_closed_when_missing_and_isolates_accounts_and_networks_online_and_offline() {
        use std::net::{TcpListener, TcpStream};

        let home = tempdir().unwrap();
        let (cfg_file, logs) = write_home_node(home.path(), "alpha-5988", "n_5988_a", "ntok_5988_secret_val");
        fs::write(
            logs.join("2026-12-11.log"),
            "[10:00:00] [INFO ] [alpha-5988] hello 5988 token=ntok_5988_secret_val\n",
        )
        .unwrap();

        let filter = LocalLogFilter::from_raw(Some(50), None, None, None);

        // 1. 缺凭据（None）一律 fail-closed，绝不读取本机日志或暴露已授权节点
        let empty_nodes = tauri::async_runtime::block_on(list_authorized_with_auth(
            None,
            true,
            Some(home.path()),
        ));
        assert!(empty_nodes.is_empty());
        let missing_read = tauri::async_runtime::block_on(read_local_node_with_auth(
            None,
            "n_5988_a",
            &filter,
            None,
            Some(home.path()),
        ));
        assert!(matches!(missing_read, ReadNodeLogResponse::Read { matched: false, .. }));
        assert!(tauri::async_runtime::block_on(verify_watch_with_auth(
            None,
            "n_5988_a",
            Some(home.path()),
        ))
        .is_err());

        // 2. 启动受控 loopback Hub，仅向 token_a + net_1 放行 n_5988_a
        let token_a = format!("utok_5988_a_{}", uuid::Uuid::new_v4().simple());
        let token_b = format!("utok_5988_b_{}", uuid::Uuid::new_v4().simple());
        let listener = TcpListener::bind(("127.0.0.1", 0)).expect("bind loopback mock hub");
        let addr = listener.local_addr().unwrap();
        let server_url = format!("http://{addr}");
        fs::write(
            &cfg_file,
            serde_json::json!({
                "node_id": "n_5988_a",
                "token": "ntok_5988_secret_val",
                "alias": "alpha-5988",
                "hub": server_url,
                "network_id": "net_1"
            })
            .to_string(),
        )
        .unwrap();
        let stop = Arc::new(AtomicBool::new(false));
        let stop_srv = Arc::clone(&stop);
        let expected_auth_header = format!("authorization: bearer {token_a}").to_ascii_lowercase();
        let server_thread = thread::spawn(move || {
            for incoming in listener.incoming() {
                if stop_srv.load(Ordering::SeqCst) {
                    break;
                }
                let Ok(mut stream) = incoming else {
                    break;
                };
                let _ = stream.set_read_timeout(Some(Duration::from_secs(2)));
                let mut buf = Vec::new();
                let mut chunk = [0u8; 1024];
                while !buf.windows(4).any(|w| w == b"\r\n\r\n") && buf.len() < 8192 {
                    match stream.read(&mut chunk) {
                        Ok(0) | Err(_) => break,
                        Ok(n) => buf.extend_from_slice(&chunk[..n]),
                    }
                }
                let req_text = String::from_utf8_lossy(&buf);
                let first_line = req_text.lines().next().unwrap_or("");
                let lower = req_text.to_ascii_lowercase();
                let (status_line, body) = if !lower.contains(&expected_auth_header) {
                    ("HTTP/1.1 401 Unauthorized", r#"{"error":"unauthorized"}"#)
                } else if first_line.contains("network_id=net_1") {
                    (
                        "HTTP/1.1 200 OK",
                        r#"{"nodes":[{"node_id":"n_5988_a","alias":"alpha-5988"}]}"#,
                    )
                } else {
                    ("HTTP/1.1 200 OK", r#"{"nodes":[]}"#)
                };
                let resp = format!(
                    "{status_line}\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{body}",
                    body.len()
                );
                let _ = stream.write_all(resp.as_bytes());
                let _ = stream.flush();
            }
        });

        let auth_a_net1 = crate::TrustedDesktopHubAuth {
            profile_id: "prof-a".into(),
            server_url: server_url.clone(),
            token: token_a.clone(),
            network_id: Some("net_1".into()),
        };
        let auth_a_net2 = crate::TrustedDesktopHubAuth {
            profile_id: "prof-a".into(),
            server_url: server_url.clone(),
            token: token_a,
            network_id: Some("net_2".into()),
        };
        let auth_b_net1 = crate::TrustedDesktopHubAuth {
            profile_id: "prof-b".into(),
            server_url,
            token: token_b,
            network_id: Some("net_1".into()),
        };

        // 在线核验：账号 A + net_1 放行并脱敏日志
        let online_list = tauri::async_runtime::block_on(list_authorized_with_auth(
            Some(auth_a_net1.clone()),
            true,
            Some(home.path()),
        ));
        assert_eq!(
            online_list,
            vec![AuthorizedLocalNode {
                node_id: "n_5988_a".into(),
                alias: "alpha-5988".into()
            }]
        );
        let online_read = tauri::async_runtime::block_on(read_local_node_with_auth(
            Some(auth_a_net1.clone()),
            "n_5988_a",
            &filter,
            None,
            Some(home.path()),
        ));
        match online_read {
            ReadNodeLogResponse::Read { matched, lines, .. } => {
                assert!(matched);
                assert_eq!(lines.len(), 1);
                assert!(lines[0].text.contains("hello 5988"));
                assert!(!lines[0].text.contains("ntok_5988_secret_val"));
                assert!(lines[0].text.contains("[REDACTED]"));
            }
            other => panic!("expected Read response, got {other:?}"),
        }
        assert!(tauri::async_runtime::block_on(verify_watch_with_auth(
            Some(auth_a_net1.clone()),
            "n_5988_a",
            Some(home.path()),
        ))
        .is_ok());

        // 账号 B（401）与账号 A 切到 net_2（不在该网络）在线一律拒绝
        assert!(tauri::async_runtime::block_on(list_authorized_with_auth(
            Some(auth_b_net1.clone()),
            true,
            Some(home.path()),
        ))
        .is_empty());
        assert!(matches!(
            tauri::async_runtime::block_on(read_local_node_with_auth(
                Some(auth_b_net1.clone()),
                "n_5988_a",
                &filter,
                None,
                Some(home.path()),
            )),
            ReadNodeLogResponse::Read { matched: false, .. }
        ));
        assert!(matches!(
            tauri::async_runtime::block_on(read_local_node_with_auth(
                Some(auth_a_net2.clone()),
                "n_5988_a",
                &filter,
                None,
                Some(home.path()),
            )),
            ReadNodeLogResponse::Read { matched: false, .. }
        ));

        // 3. 关闭 mock Hub 模拟断网，并将 auth_a_net1 授权时间戳回拨超过在线 TTL，强制走离线缓存回退
        stop.store(true, Ordering::SeqCst);
        let _ = TcpStream::connect(addr);
        server_thread.join().expect("mock hub server must stop cleanly");

        let scope_a_net1 = auth_scope_fingerprint(
            &auth_a_net1.server_url,
            &auth_a_net1.token,
            auth_a_net1.network_id.as_deref(),
        );
        {
            let mut guard = GRANT_CACHE.lock().unwrap_or_else(|e| e.into_inner());
            if let Some(grants) = guard.as_mut() {
                if let Some(entry) = grants
                    .scopes
                    .get_mut(&scope_a_net1)
                    .and_then(|m| m.get_mut("n_5988_a"))
                {
                    entry.verified_at = entry.verified_at.saturating_sub(ONLINE_VERIFY_TTL_SECS + 30);
                }
            }
        }

        // 断网后：账号 A + net_1 仍命中离线授权缓存；账号 B 与账号 A + net_2 严格隔离拒绝
        let offline_list = tauri::async_runtime::block_on(list_authorized_with_auth(
            Some(auth_a_net1.clone()),
            false,
            Some(home.path()),
        ));
        assert_eq!(offline_list.len(), 1);
        assert!(matches!(
            tauri::async_runtime::block_on(read_local_node_with_auth(
                Some(auth_a_net1),
                "n_5988_a",
                &filter,
                None,
                Some(home.path()),
            )),
            ReadNodeLogResponse::Read { matched: true, .. }
        ));
        assert!(tauri::async_runtime::block_on(list_authorized_with_auth(
            Some(auth_b_net1.clone()),
            false,
            Some(home.path()),
        ))
        .is_empty());
        assert!(matches!(
            tauri::async_runtime::block_on(read_local_node_with_auth(
                Some(auth_b_net1),
                "n_5988_a",
                &filter,
                None,
                Some(home.path()),
            )),
            ReadNodeLogResponse::Read { matched: false, .. }
        ));
        assert!(matches!(
            tauri::async_runtime::block_on(read_local_node_with_auth(
                Some(auth_a_net2),
                "n_5988_a",
                &filter,
                None,
                Some(home.path()),
            )),
            ReadNodeLogResponse::Read { matched: false, .. }
        ));
    }

    #[test]
    fn hub_verify_queries_use_light_projection_single_node_filter_and_legacy_fallback() {
        use std::net::{TcpListener, TcpStream};

        // 1. URL 构造纯逻辑核验：批量带 light=1，单节点带 light=1 & node_id=<id>，支持子路径反代并拒绝非法协议
        let batch_url = build_hub_nodes_verify_url("https://y.vansin.top/", Some("net_prod"), None)
            .expect("valid batch verify url");
        assert_eq!(
            batch_url.as_str(),
            "https://y.vansin.top/api/nodes?light=1&network_id=net_prod"
        );

        let single_url = build_hub_nodes_verify_url("https://hub.example/subpath", Some("net_prod"), Some("n_mac_1"))
            .expect("valid single-node verify url");
        assert_eq!(
            single_url.as_str(),
            "https://hub.example/subpath/api/nodes?light=1&network_id=net_prod&node_id=n_mac_1"
        );
        assert!(build_hub_nodes_verify_url("ftp://y.vansin.top", Some("net_prod"), None).is_none());
        assert!(build_hub_nodes_verify_url("   ", None, None).is_none());

        // 2. 真实 loopback HTTP 核验：确认复用 hub_http 连接池（携带 gzip Accept-Encoding）、传递 light=1 与 node_id=，
        //    且当老 Hub 忽略 node_id= 返回多行时仍严格按 node_id 精确过滤、绝不越权放行其他节点。
        let listener = TcpListener::bind(("127.0.0.1", 0)).expect("bind loopback verify hub");
        let addr = listener.local_addr().unwrap();
        let stop = Arc::new(AtomicBool::new(false));
        let stop_srv = Arc::clone(&stop);
        let seen_requests = Arc::new(Mutex::new(Vec::<(String, bool)>::new()));
        let seen_srv = Arc::clone(&seen_requests);
        let token = format!("utok_5985_{}", uuid::Uuid::new_v4().simple());
        let expected_auth = format!("authorization: bearer {token}").to_ascii_lowercase();

        let srv = thread::spawn(move || {
            for incoming in listener.incoming() {
                if stop_srv.load(Ordering::SeqCst) {
                    break;
                }
                let Ok(mut stream) = incoming else {
                    break;
                };
                let _ = stream.set_read_timeout(Some(Duration::from_secs(2)));
                let mut buf = Vec::new();
                let mut chunk = [0u8; 1024];
                while !buf.windows(4).any(|w| w == b"\r\n\r\n") && buf.len() < 8192 {
                    match stream.read(&mut chunk) {
                        Ok(0) | Err(_) => break,
                        Ok(n) => buf.extend_from_slice(&chunk[..n]),
                    }
                }
                let req_text = String::from_utf8_lossy(&buf);
                let first_line = req_text.lines().next().unwrap_or("").to_owned();
                let lower = req_text.to_ascii_lowercase();
                if first_line.is_empty() {
                    continue;
                }
                let accepts_gzip = lower
                    .lines()
                    .any(|l| l.starts_with("accept-encoding:") && l.contains("gzip"));
                seen_srv.lock().unwrap().push((first_line, accepts_gzip));

                let (status_line, body) = if !lower.contains(&expected_auth) {
                    ("HTTP/1.1 401 Unauthorized", r#"{"error":"unauthorized"}"#)
                } else {
                    // 故意模拟忽略 node_id 参数的老 Hub 返回多行，检验客户端严格按精确 node_id 筛选
                    (
                        "HTTP/1.1 200 OK",
                        r#"{"ok":true,"nodes":[{"node_id":"n_other","alias":"other"},{"node_id":"n_target","alias":"target","config_path":"/work/p/.anet/nodes/target/config.json"}]}"#,
                    )
                };
                let resp = format!(
                    "{status_line}\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{body}",
                    body.len()
                );
                let _ = stream.write_all(resp.as_bytes());
                let _ = stream.flush();
            }
        });

        let server_url = format!("http://{addr}");
        let list_res = tauri::async_runtime::block_on(query_hub_visible_nodes(
            &server_url,
            &token,
            Some("net_5985"),
        ));
        match list_res {
            HubNodesListOutcome::Visible(nodes) => assert_eq!(nodes.len(), 2),
            other => panic!("expected Visible(2), got {other:?}"),
        }

        let hit_res = tauri::async_runtime::block_on(query_hub_node_visibility(
            &server_url,
            &token,
            Some("net_5985"),
            "n_target",
        ));
        assert_eq!(
            hit_res,
            HubVisibilityOutcome::Visible {
                alias: Some("target".into()),
                hub_config_path: Some("/work/p/.anet/nodes/target/config.json".into()),
            }
        );

        let miss_res = tauri::async_runtime::block_on(query_hub_node_visibility(
            &server_url,
            &token,
            Some("net_5985"),
            "n_invisible",
        ));
        assert_eq!(miss_res, HubVisibilityOutcome::NotVisible);

        stop.store(true, Ordering::SeqCst);
        let _ = TcpStream::connect(addr);
        srv.join().expect("verify mock server stops cleanly");

        let recorded = seen_requests.lock().unwrap().clone();
        assert_eq!(recorded.len(), 3);
        assert!(
            recorded.iter().all(|(_, gz)| *gz),
            "pooled hub_http client must advertise gzip Accept-Encoding: {recorded:?}"
        );
        assert!(
            recorded[0].0.starts_with("GET /api/nodes?light=1&network_id=net_5985 ")
                && !recorded[0].0.contains("node_id="),
            "batch list query must pass light=1 without node_id: {}",
            recorded[0].0
        );
        assert!(
            recorded[1]
                .0
                .starts_with("GET /api/nodes?light=1&network_id=net_5985&node_id=n_target "),
            "single-node query must pass light=1 and node_id: {}",
            recorded[1].0
        );
        assert!(
            recorded[2]
                .0
                .starts_with("GET /api/nodes?light=1&network_id=net_5985&node_id=n_invisible "),
            "single-node miss query must pass light=1 and node_id: {}",
            recorded[2].0
        );
    }

    #[test]
    fn verify_confined_config_enforces_exact_rfc6454_origin_and_network_id() {
        let home = tempdir().unwrap();
        let node_dir = home.path().join(".anet").join("nodes").join("mac-mini-ge");
        fs::create_dir_all(node_dir.join("logs")).unwrap();
        let cfg_path = node_dir.join("config.json");
        fs::write(
            &cfg_path,
            serde_json::json!({
                "node_id": "n_mac_5985",
                "alias": "小苹果测试鸽",
                "hub": "https://y.vansin.top",
                "network_id": "net_prod",
                "token": "ntok_mac_secret_5985"
            })
            .to_string(),
        )
        .unwrap();

        // 1. 精确 RFC 6454 origin 匹配（含大写域名 + 显式默认端口 :443 规范化）+ 同 network_id → 放行
        assert!(resolve_local_node_by_id_scoped(
            "n_mac_5985",
            None,
            Some(home.path()),
            ExpectedNodeScope {
                server_url: Some("https://Y.VANSIN.TOP:443/api"),
                network_id: Some("net_prod"),
            },
        )
        .is_some());

        // 2. 同主机跨端口（https://y.vansin.top:9300 vs https://y.vansin.top）、跨协议（http vs https）、跨主机 → 一律拒绝
        for mismatched_url in [
            "https://y.vansin.top:9300",
            "http://y.vansin.top:9300",
            "http://y.vansin.top",
            "https://other-hub.example",
            "ftp://y.vansin.top",
        ] {
            assert!(
                resolve_local_node_by_id_scoped(
                    "n_mac_5985",
                    None,
                    Some(home.path()),
                    ExpectedNodeScope {
                        server_url: Some(mismatched_url),
                        network_id: Some("net_prod"),
                    },
                )
                .is_none(),
                "must reject mismatched hub origin: {mismatched_url}"
            );
        }

        // 3. 精确同源但 network_id 不一致或缺失 → 拒绝
        for bad_net in [Some("net_other"), None] {
            assert!(
                resolve_local_node_by_id_scoped(
                    "n_mac_5985",
                    None,
                    Some(home.path()),
                    ExpectedNodeScope {
                        server_url: Some("https://y.vansin.top"),
                        network_id: bad_net,
                    },
                )
                .is_none(),
                "must reject mismatched network_id: {bad_net:?}"
            );
        }

        // 4. 缺少 hub origin 锚点的裸 config.json（无 hub 且无同级 local-ipc.json）在会话作用域下一律 fail-closed 拒绝
        let (_bare_cfg, _bare_logs) = write_home_node(home.path(), "bare-node", "n_bare_5985", "ntok_bare_123");
        assert!(resolve_local_node_by_id_scoped(
            "n_bare_5985",
            None,
            Some(home.path()),
            ExpectedNodeScope {
                server_url: Some("https://y.vansin.top"),
                network_id: Some("net_prod"),
            },
        )
        .is_none());

        // 5. 同级 local-ipc.json 若存在端口或 network_id 不一致，同样 fail-closed 拒绝
        fs::write(
            node_dir.join("local-ipc.json"),
            serde_json::json!({
                "version": 1,
                "node_id": "n_mac_5985",
                "hub_url_origin": "https://y.vansin.top:9300",
                "network_id": "net_prod"
            })
            .to_string(),
        )
        .unwrap();
        assert!(resolve_local_node_by_id_scoped(
            "n_mac_5985",
            None,
            Some(home.path()),
            ExpectedNodeScope {
                server_url: Some("https://y.vansin.top"),
                network_id: Some("net_prod"),
            },
        )
        .is_none());
    }
}
