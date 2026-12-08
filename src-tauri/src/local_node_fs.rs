//! 桌面端同机节点只读资源零 Hub 受控直读（#5994）：
//!
//! 覆盖三类高频只读面板，打开耗时 ≤ 100ms（含按账号隔离的内存缓存）：
//! 1. 规则文件（`CLAUDE.md` / `AGENTS.md`）
//! 2. 节点技能列表与正文（`SKILL.md`）
//! 3. 项目文件夹目录浏览与文件预览
//!
//! 安全与多账号隔离硬红线（完全沿用 #5987 `local_logs.rs` 口径）：
//! - 前端仅传 `node_id` + 受控相对名/相对路径，绝不传任何绝对路径；
//! - Rust 侧先经 `ensure_hub_authorized` + `resolve_local_node_by_id` 双重核验（`config.json` 强匹配 `node_id`）；
//! - 整条路径逐段拒绝符号链接与 `..` 逃逸，canonicalize 必须严格落在受控根目录内；
//! - 所有输出文本复用 `LocalLogRedactor` 同口径脱敏；凭据文件（`.env*`/`secrets.env`/`*.pem` 等）直接标 `secret` 不读字节；
//! - 内存缓存严格以 `sha256(server_url|token|network_id)` 为键前缀，切账号零串台。

use crate::local_logs::{
    auth_scope_fingerprint, ensure_hub_authorized, has_no_symlink_along_path,
    home_dir, now_epoch_secs, read_bounded_utf8, resolve_local_node_by_id, validate_node_id,
    LocalLogRedactor, VerifiedNode,
};
use base64::Engine as _;
use chrono::Local;
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::{
    collections::{HashMap, HashSet},
    fs::{self, File, OpenOptions},
    io::{Read, Write},
    path::{Path, PathBuf},
    sync::{LazyLock, Mutex},
    time::UNIX_EPOCH,
};
use tauri_plugin_opener::OpenerExt;
use uuid::Uuid;

const MAX_RULES_BYTES: u64 = 512 * 1024;
const MAX_SKILL_BYTES: u64 = 512 * 1024;
const MAX_FILE_PREVIEW_BYTES: u64 = 256 * 1024;
const MAX_LOCAL_STAGE_BYTES: u64 = 200 * 1024 * 1024;
const MAX_LOCAL_BINARY_READ_BYTES: u64 = 25 * 1024 * 1024;
const MAX_ACTIVE_STAGE_SESSIONS: usize = 16;
const STAGE_SESSION_TTL_SECS: u64 = 600;
const LOCAL_ATTACHMENTS_DIR: &str = "local-attachments";
const MAX_DIR_ENTRIES: usize = 500;
const MAX_SKILLS_PER_ROOT: usize = 200;
const RESOURCE_CACHE_TTL_SECS: u64 = 5;
const RESOURCE_CACHE_MAX_ENTRIES: usize = 128;

#[derive(Clone, Debug, Deserialize)]
#[serde(tag = "op", rename_all = "snake_case")]
pub enum LocalNodeResourceRequest {
    ReadRules {
        node_id: String,
        server_url: String,
        token: String,
        network_id: Option<String>,
    },
    ListSkills {
        node_id: String,
        server_url: String,
        token: String,
        network_id: Option<String>,
    },
    ReadSkill {
        node_id: String,
        server_url: String,
        token: String,
        network_id: Option<String>,
        name: String,
    },
    ListFiles {
        node_id: String,
        server_url: String,
        token: String,
        network_id: Option<String>,
        #[serde(default)]
        path: String,
    },
    ReadFile {
        node_id: String,
        server_url: String,
        token: String,
        network_id: Option<String>,
        path: String,
    },
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize)]
pub struct LocalSkillSummary {
    pub name: String,
    pub scope: String,
    pub path_rel: String,
    pub description: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub origin: Option<String>,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize)]
pub struct LocalSkillDetail {
    pub name: String,
    pub scope: String,
    pub path_rel: String,
    pub description: String,
    pub content: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub origin: Option<String>,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize)]
pub struct LocalFileEntry {
    pub name: String,
    #[serde(rename = "type")]
    pub entry_type: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub size: Option<u64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub mtime: Option<u64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub hidden_reason: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub no_descend: Option<bool>,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize)]
pub struct LocalFilesListing {
    pub path: String,
    pub entries: Vec<LocalFileEntry>,
    pub truncated: bool,
    pub total: usize,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize)]
pub struct LocalFileContent {
    pub path: String,
    pub name: String,
    pub kind: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub size: Option<u64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub mtime: Option<u64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub content: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub hidden_reason: Option<String>,
}

#[derive(Clone, Debug, Serialize)]
#[serde(tag = "op", rename_all = "snake_case")]
pub enum LocalNodeResourceResponse {
    ReadRules {
        matched: bool,
        file_name: Option<String>,
        exists: bool,
        content: String,
        error: Option<String>,
    },
    ListSkills {
        matched: bool,
        skills: Vec<LocalSkillSummary>,
        roots: Vec<String>,
        warnings: Vec<String>,
        error: Option<String>,
    },
    ReadSkill {
        matched: bool,
        skill: Option<LocalSkillDetail>,
        error: Option<String>,
    },
    ListFiles {
        matched: bool,
        listing: Option<LocalFilesListing>,
        error: Option<String>,
    },
    ReadFile {
        matched: bool,
        file: Option<LocalFileContent>,
        error: Option<String>,
    },
}

// ── 按账号作用域严格隔离的内存只读缓存（TTL = 5s，避免重复扫描目录）──

#[derive(Clone, Debug)]
struct CachedResourceEntry {
    cached_at: u64,
    payload: LocalNodeResourceResponse,
}

static RESOURCE_CACHE: LazyLock<Mutex<HashMap<String, CachedResourceEntry>>> =
    LazyLock::new(|| Mutex::new(HashMap::new()));

fn cache_key(scope: &str, node_id: &str, op: &str, sub: &str) -> String {
    format!("{scope}|{node_id}|{op}|{sub}")
}

fn peek_resource_cache(key: &str, now: u64) -> Option<LocalNodeResourceResponse> {
    let guard = RESOURCE_CACHE.lock().unwrap_or_else(|e| e.into_inner());
    let hit = guard.get(key)?;
    if now.saturating_sub(hit.cached_at) <= RESOURCE_CACHE_TTL_SECS {
        Some(hit.payload.clone())
    } else {
        None
    }
}

fn put_resource_cache(key: String, now: u64, payload: &LocalNodeResourceResponse) {
    let mut guard = RESOURCE_CACHE.lock().unwrap_or_else(|e| e.into_inner());
    if guard.len() >= RESOURCE_CACHE_MAX_ENTRIES && !guard.contains_key(&key) {
        if let Some(oldest) = guard
            .iter()
            .min_by_key(|(_, v)| v.cached_at)
            .map(|(k, _)| k.clone())
        {
            guard.remove(&oldest);
        }
    }
    guard.insert(
        key,
        CachedResourceEntry {
            cached_at: now,
            payload: payload.clone(),
        },
    );
}

#[cfg(test)]
fn clear_resource_cache() {
    RESOURCE_CACHE
        .lock()
        .unwrap_or_else(|e| e.into_inner())
        .clear();
}

// ── 路径与文件名安全校验 ──

fn redact_multiline(redactor: &LocalLogRedactor, text: &str) -> String {
    let normalized = text.replace("\r\n", "\n");
    normalized
        .split('\n')
        .map(|line| redactor.redact(line))
        .collect::<Vec<_>>()
        .join("\n")
}

fn mtime_ms(meta: &fs::Metadata) -> Option<u64> {
    meta.modified()
        .ok()
        .and_then(|t| t.duration_since(UNIX_EPOCH).ok())
        .map(|d| d.as_millis() as u64)
}

fn is_valid_skill_name(name: &str) -> bool {
    let n = name.trim();
    !n.is_empty()
        && n.len() <= 64
        && n != "."
        && n != ".."
        && n.bytes()
            .all(|b| b.is_ascii_alphanumeric() || matches!(b, b'.' | b'_' | b'-'))
}

pub(crate) fn normalize_rel_path(raw: &str) -> Option<String> {
    if raw.bytes().any(|b| b < 0x20 || b == 0x7f) {
        return None;
    }
    let trimmed = raw.trim();
    if raw.contains('\\')
        || trimmed.starts_with("//")
        || trimmed.starts_with('/')
        || trimmed.starts_with('~')
        || (trimmed.len() >= 2
            && trimmed.as_bytes()[0].is_ascii_alphabetic()
            && trimmed.as_bytes()[1] == b':')
    {
        return None;
    }
    let mut segs: Vec<&str> = Vec::new();
    for seg in trimmed.split('/') {
        if seg.is_empty() || seg == "." {
            continue;
        }
        if seg == ".." {
            return None;
        }
        segs.push(seg);
    }
    Some(segs.join("/"))
}

/// 在 `canonical_root` 下逐段拼接相对路径，每一步都拒绝符号链接，最终 `canonicalize` 必须仍在 `canonical_root` 之内。
fn resolve_confined_rel_path(canonical_root: &Path, rel: &str) -> Option<PathBuf> {
    let norm = normalize_rel_path(rel)?;
    let mut cur = canonical_root.to_path_buf();
    if !norm.is_empty() {
        for seg in norm.split('/') {
            cur.push(seg);
            let meta = fs::symlink_metadata(&cur).ok()?;
            if meta.file_type().is_symlink() {
                return None;
            }
        }
    }
    let canon = fs::canonicalize(&cur).ok()?;
    if !canon.starts_with(canonical_root) {
        return None;
    }
    Some(canon)
}

/// 与 `agent-node/src/runtime/node-files.ts` 1:1 对齐的敏感目录清单（大小写不敏感）。
const SECRET_DIRS: &[&str] = &[
    ".git",
    "codex-home",
    ".codex",
    ".grok",
    ".claude",
    ".ssh",
    ".gnupg",
    ".aws",
];
/// 仅列出但不允许进入的目录（不算凭据）。
const SKIPPED_DIRS: &[&str] = &["node_modules"];
/// 与 `agent-node/src/runtime/node-files.ts` 1:1 对齐的精确凭据基名清单（大小写不敏感）。
const SECRET_EXACT: &[&str] = &[
    "auth.json",
    "token.json",
    "tokens.json",
    ".token",
    "credentials",
    ".npmrc",
    ".netrc",
    ".pypirc",
    ".pgpass",
    ".git-credentials",
    "passwd",
];
/// 安全环境变量模板白名单（大小写不敏感），与 `agent-node/src/runtime/node-files.ts` 1:1 对齐。
const SAFE_ENV_TEMPLATES: &[&str] = &[
    ".env.example",
    ".env.sample",
    ".env.template",
    ".envrc.example",
    ".envrc.sample",
    ".envrc.template",
];
/// 仅在无扩展名或最终扩展名属于凭据/数据/配置/备份集合时启用词段完整匹配（明确排除 `.ts`/`.tsx`/`.js`/`.jsx`/`.mjs`/`.cjs`/`.rs`/`.py`/`.go`/`.md` 等源码与文档）。
const CREDENTIAL_DATA_EXTS: &[&str] = &[
    ".env",
    ".json",
    ".yaml",
    ".yml",
    ".toml",
    ".ini",
    ".cfg",
    ".conf",
    ".properties",
    ".txt",
    ".csv",
    ".tsv",
    ".xml",
    ".bak",
    ".old",
    ".backup",
    ".orig",
    ".save",
    ".swp",
    ".swo",
];
/// 剥离后可重新判定的常见备份扩展名（覆盖 `auth.json.backup` / `server.pem.orig` / `.npmrc.bak` 等）。
const BACKUP_STRIP_EXTS: &[&str] = &[".bak", ".old", ".backup", ".orig", ".save"];
/// 凭据/数据/无扩展名文件的完整词段凭据关键字（按非字母数字拆分，同时识别相邻 `api`+`key(s)` 与 `private|priv`+`key(s)`，绝不做宽泛子串匹配）。
const CREDENTIAL_WORD_TOKENS: &[&str] = &[
    "secret",
    "secrets",
    "credential",
    "credentials",
    "token",
    "tokens",
    "password",
    "passwords",
    "passwd",
    "passwds",
    "apikey",
    "apikeys",
    "privatekey",
    "privatekeys",
    "privkey",
    "privkeys",
];
/// 节点目录（`.anet/` 下）里与 config.json 并列的私有文件：节点 token、节点密钥、vault 授权、
/// 本机 IPC token（#5995）。按前缀匹配，备份/临时副本同样隐藏。与 agent-node node-files.ts 一致。
const ANET_PRIVATE_FILES: [&str; 4] = ["config.json", "secrets.env", "vault-grants.json", "local-ipc.json"];

fn split_segs_lower(p: &str) -> Vec<String> {
    p.split(|c| c == '/' || c == '\\')
        .filter(|s| !s.is_empty() && *s != ".")
        .map(|s| s.to_ascii_lowercase())
        .collect()
}

fn path_to_posix(p: &Path) -> String {
    p.to_string_lossy().replace('\\', "/")
}

fn rel_posix_from_root(canonical_root: &Path, canonical_target: &Path) -> String {
    match canonical_target.strip_prefix(canonical_root) {
        Ok(rel) => path_to_posix(rel),
        Err(_) => String::new(),
    }
}

fn is_hex_str(s: &str) -> bool {
    !s.is_empty() && s.bytes().all(|b| b.is_ascii_hexdigit())
}

/// 剥离 `.anet/local-attachments/` 暂存文件名的 `<uuid>_<orig>` 前缀（兼容 32 位无横线与 36 位带横线 UUID）。
fn strip_staged_uuid_prefix(base: &str) -> Option<&str> {
    if let Some(rest) = base.get(33..) {
        if base.as_bytes().get(32) == Some(&b'_') && is_hex_str(&base[..32]) && !rest.is_empty() {
            return Some(rest);
        }
    }
    if let Some(rest) = base.get(37..) {
        if base.as_bytes().get(36) == Some(&b'_') && !rest.is_empty() {
            let prefix = &base[..36];
            let bytes = prefix.as_bytes();
            if bytes[8] == b'-'
                && bytes[13] == b'-'
                && bytes[18] == b'-'
                && bytes[23] == b'-'
                && is_hex_str(&prefix[0..8])
                && is_hex_str(&prefix[9..13])
                && is_hex_str(&prefix[14..18])
                && is_hex_str(&prefix[19..23])
                && is_hex_str(&prefix[24..36])
            {
                return Some(rest);
            }
        }
    }
    None
}

fn is_inside_local_attachments(root_segs: &[String], parent_segs: &[String]) -> bool {
    let mut all = root_segs.iter().chain(parent_segs.iter());
    while let Some(seg) = all.next() {
        if seg == ".anet" {
            if let Some(next) = all.next() {
                if next == LOCAL_ATTACHMENTS_DIR {
                    return true;
                }
            }
        }
    }
    false
}

fn split_stem_and_ext(base: &str) -> (&str, Option<&str>) {
    match base.rfind('.') {
        Some(dot) if dot > 0 && dot + 1 < base.len() => (&base[..dot], Some(&base[dot..])),
        _ => (base, None),
    }
}

fn matches_credential_data_file(base: &str) -> bool {
    let (stem, ext) = split_stem_and_ext(base);
    if let Some(e) = ext {
        if !CREDENTIAL_DATA_EXTS.contains(&e) {
            return false;
        }
    }
    let words: Vec<&str> = stem
        .split(|c: char| !c.is_ascii_alphanumeric())
        .filter(|w| !w.is_empty())
        .collect();
    for (idx, word) in words.iter().enumerate() {
        if CREDENTIAL_WORD_TOKENS.contains(word) {
            return true;
        }
        let next = words.get(idx + 1).copied();
        if *word == "api" && matches!(next, Some("key" | "keys")) {
            return true;
        }
        if matches!(*word, "private" | "priv") && matches!(next, Some("key" | "keys")) {
            return true;
        }
    }
    false
}

fn matches_secret_basename_core(base: &str, parent_has_anet: bool) -> bool {
    if SAFE_ENV_TEMPLATES.contains(&base) {
        return false;
    }
    if base == ".env"
        || base.starts_with(".env.")
        || base == ".envrc"
        || base.starts_with(".envrc.")
        || base.ends_with(".env")
    {
        return true;
    }
    if SECRET_EXACT.contains(&base) {
        return true;
    }
    if base.ends_with(".secret") || base.ends_with(".secrets") || base.ends_with(".token") {
        return true;
    }
    if base.ends_with(".npmrc") || base.ends_with(".netrc") {
        return true;
    }
    if base.starts_with("id_") {
        return true;
    }
    if base.ends_with(".pem")
        || base.ends_with(".key")
        || base.ends_with(".p12")
        || base.ends_with(".pfx")
        || base.ends_with(".jks")
        || base.ends_with(".keystore")
    {
        return true;
    }
    if parent_has_anet && ANET_PRIVATE_FILES.iter().any(|name| base.starts_with(name)) {
        return true;
    }
    matches_credential_data_file(base)
}

/// 剥离常见编辑器自动保存/备份/交换文件包装（如 `#.env#`、`.#.env`、`.env~`、`..env.swp`、`auth.json.backup`），返回待复判的候选基名。
fn unwrap_editor_backup_basenames(base: &str) -> Vec<&str> {
    let mut candidates: Vec<&str> = Vec::new();
    let mut cur = base;
    if cur.len() > 2 && cur.starts_with('#') && cur.ends_with('#') {
        cur = &cur[1..cur.len() - 1];
        candidates.push(cur);
    }
    if cur.len() > 2 && cur.starts_with(".#") {
        cur = &cur[2..];
        candidates.push(cur);
    }
    if cur.len() > 1 && cur.ends_with('~') {
        cur = cur.trim_end_matches('~');
        if !cur.is_empty() {
            candidates.push(cur);
        }
    }
    if let Some(without_swap) = cur.strip_suffix(".swp").or_else(|| cur.strip_suffix(".swo")) {
        if !without_swap.is_empty() {
            candidates.push(without_swap);
            if let Some(no_dot) = without_swap.strip_prefix('.') {
                if !no_dot.is_empty() {
                    candidates.push(no_dot);
                }
            }
            cur = without_swap;
        }
    }
    for ext in BACKUP_STRIP_EXTS {
        if let Some(stripped) = cur.strip_suffix(ext) {
            if !stripped.is_empty() {
                candidates.push(stripped);
                break;
            }
        }
    }
    candidates
}

fn matches_secret_basename(base: &str, parent_has_anet: bool) -> bool {
    if matches_secret_basename_core(base, parent_has_anet) {
        return true;
    }
    unwrap_editor_backup_basenames(base)
        .into_iter()
        .any(|cand| matches_secret_basename_core(cand, parent_has_anet))
}

/// 1:1 对齐 `agent-node/src/runtime/node-files.ts#secretReasonFor`（精确基名/模式匹配，绝不误杀正常源码文件）：
/// - `root_abs` 仅作为祖先目录段参与判定（如工作目录位于 `.claude/`、`.ssh/` 下时内部一切均标 `secret`；位于 `.anet/` 下时 `config.json*` / `secrets.env*` / `vault-grants.json*` / `local-ipc.json*` 标 `secret`）；
/// - `rel_posix` 任一段（含末段）命中 `SECRET_DIRS` → `Some("secret")`；
/// - 末段按明确文件名/模式（大小写不敏感）匹配凭据规则；位于 `.anet/local-attachments/` 下时同步剥离 `<uuid>_` 前缀再复检。
pub(crate) fn secret_reason_for(rel_posix: &str, root_abs: &str) -> Option<&'static str> {
    let root_segs = split_segs_lower(root_abs);
    let lower = split_segs_lower(rel_posix);
    if root_segs.iter().any(|s| SECRET_DIRS.contains(&s.as_str())) {
        return Some("secret");
    }
    if lower.is_empty() {
        return None;
    }
    if lower.iter().any(|s| SECRET_DIRS.contains(&s.as_str())) {
        return Some("secret");
    }
    let parent_segs = &lower[..lower.len().saturating_sub(1)];
    let parent_has_anet = root_segs.iter().any(|s| s == ".anet")
        || parent_segs.iter().any(|s| s == ".anet");
    let base = lower.last().map(|s| s.as_str()).unwrap_or("");
    if matches_secret_basename(base, parent_has_anet) {
        return Some("secret");
    }
    if is_inside_local_attachments(&root_segs, parent_segs) {
        if let Some(orig) = strip_staged_uuid_prefix(base) {
            if matches_secret_basename(orig, parent_has_anet) {
                return Some("secret");
            }
        }
    }
    None
}

/// 1:1 对齐 `agent-node/src/runtime/node-files.ts#noDescendReasonFor`：
/// 凭据目录/路径 → `Some("secret")`；`node_modules`（任一段命中）→ `Some("skipped")`。
pub(crate) fn no_descend_reason_for(rel_posix: &str, root_abs: &str) -> Option<&'static str> {
    if secret_reason_for(rel_posix, root_abs).is_some() {
        return Some("secret");
    }
    let segs = split_segs_lower(rel_posix);
    if segs.iter().any(|s| SKIPPED_DIRS.contains(&s.as_str())) {
        return Some("skipped");
    }
    None
}

// ── 1. 规则文件直读 ──

fn expected_rules_file_name(runtime: Option<&str>) -> &'static str {
    match runtime {
        Some(rt) if rt.to_ascii_lowercase().contains("claude") => "CLAUDE.md",
        _ => "AGENTS.md",
    }
}

fn read_rules_inner(verified: &VerifiedNode) -> LocalNodeResourceResponse {
    let Some(ref workdir) = verified.workdir else {
        return LocalNodeResourceResponse::ReadRules {
            matched: false,
            file_name: None,
            exists: false,
            content: String::new(),
            error: None,
        };
    };
    let file_name = expected_rules_file_name(verified.runtime.as_deref()).to_owned();
    let target = workdir.join(&file_name);
    match fs::symlink_metadata(&target) {
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => LocalNodeResourceResponse::ReadRules {
            matched: true,
            file_name: Some(file_name),
            exists: false,
            content: String::new(),
            error: None,
        },
        Err(_) => LocalNodeResourceResponse::ReadRules {
            matched: true,
            file_name: Some(file_name),
            exists: false,
            content: String::new(),
            error: Some("无法读取该节点的规则文件，请检查本机目录权限后重试".to_owned()),
        },
        Ok(meta) => {
            if meta.file_type().is_symlink() || !meta.is_file() {
                return LocalNodeResourceResponse::ReadRules {
                    matched: true,
                    file_name: Some(file_name),
                    exists: false,
                    content: String::new(),
                    error: Some("规则文件指向受限目录外部（符号链接已拦截），请检查工作目录".to_owned()),
                };
            }
            let Ok(canon) = fs::canonicalize(&target) else {
                return LocalNodeResourceResponse::ReadRules {
                    matched: true,
                    file_name: Some(file_name),
                    exists: false,
                    content: String::new(),
                    error: Some("规则文件无法定位，请检查本机目录状态".to_owned()),
                };
            };
            if !canon.starts_with(workdir) || canon.parent() != Some(workdir.as_path()) {
                return LocalNodeResourceResponse::ReadRules {
                    matched: true,
                    file_name: Some(file_name),
                    exists: false,
                    content: String::new(),
                    error: Some("规则文件超出工作目录安全范围，已拒绝读取".to_owned()),
                };
            }
            let Some(raw) = read_bounded_utf8(&canon, MAX_RULES_BYTES) else {
                return LocalNodeResourceResponse::ReadRules {
                    matched: true,
                    file_name: Some(file_name),
                    exists: true,
                    content: String::new(),
                    error: Some("规则文件过大或不是有效的 UTF-8 文本，无法直接预览".to_owned()),
                };
            };
            LocalNodeResourceResponse::ReadRules {
                matched: true,
                file_name: Some(file_name),
                exists: true,
                content: redact_multiline(&verified.redactor, &raw),
                error: None,
            }
        }
    }
}

// ── 2. 技能列表与正文直读 ──

struct SkillRootSpec {
    dir: PathBuf,
    display_root: String,
    scope: &'static str,
    origin: Option<&'static str>,
}

fn collect_skill_roots(verified: &VerifiedNode, home: Option<&Path>) -> Vec<SkillRootSpec> {
    let mut roots = Vec::new();
    if let Some(ref wd) = verified.workdir {
        for (rel, display, origin) in [
            (".agents/skills", ".agents/skills", None),
            (".agents/team-skills", ".agents/team-skills", Some("team")),
            (".claude/skills", ".claude/skills", None),
            (".codex/skills", ".codex/skills", None),
        ] {
            if let Some(canon) = resolve_confined_rel_path(wd, rel) {
                if canon.is_dir() {
                    roots.push(SkillRootSpec {
                        dir: canon,
                        display_root: display.to_owned(),
                        scope: "project",
                        origin,
                    });
                }
            }
        }
    }
    if let Some(home_p) = home {
        if has_no_symlink_along_path(home_p) {
            if let Ok(canon_home) = fs::canonicalize(home_p) {
                for (rel, display) in [
                    (".agents/skills", "~/.agents/skills"),
                    (".claude/skills", "~/.claude/skills"),
                    (".codex/skills", "~/.codex/skills"),
                ] {
                    if let Some(canon) = resolve_confined_rel_path(&canon_home, rel) {
                        if canon.is_dir() {
                            roots.push(SkillRootSpec {
                                dir: canon,
                                display_root: display.to_owned(),
                                scope: "user",
                                origin: None,
                            });
                        }
                    }
                }
            }
        }
    }
    roots
}

fn parse_skill_frontmatter_description(raw: &str) -> String {
    let trimmed = raw.trim_start_matches('\u{feff}');
    if !trimmed.starts_with("---") {
        return String::new();
    }
    let mut lines = trimmed.lines();
    if lines.next().map(str::trim) != Some("---") {
        return String::new();
    }
    for line in lines {
        let t = line.trim();
        if t == "---" {
            break;
        }
        if let Some(rest) = t.strip_prefix("description:") {
            let mut val = rest.trim();
            if (val.starts_with('"') && val.ends_with('"') && val.len() >= 2)
                || (val.starts_with('\'') && val.ends_with('\'') && val.len() >= 2)
            {
                val = &val[1..val.len() - 1];
            }
            return val.chars().take(240).collect();
        }
    }
    String::new()
}

fn read_confined_skill_file(root: &Path, dir_name: &str) -> Option<String> {
    if !is_valid_skill_name(dir_name) {
        return None;
    }
    let skill_dir = root.join(dir_name);
    let dir_meta = fs::symlink_metadata(&skill_dir).ok()?;
    if dir_meta.file_type().is_symlink() || !dir_meta.is_dir() {
        return None;
    }
    let canon_dir = fs::canonicalize(&skill_dir).ok()?;
    if !canon_dir.starts_with(root) || canon_dir.parent() != Some(root) {
        return None;
    }
    let skill_md = canon_dir.join("SKILL.md");
    let md_meta = fs::symlink_metadata(&skill_md).ok()?;
    if md_meta.file_type().is_symlink() || !md_meta.is_file() {
        return None;
    }
    let canon_md = fs::canonicalize(&skill_md).ok()?;
    if !canon_md.starts_with(&canon_dir) || canon_md.parent() != Some(canon_dir.as_path()) {
        return None;
    }
    read_bounded_utf8(&canon_md, MAX_SKILL_BYTES)
}

fn list_skills_inner(verified: &VerifiedNode, home: Option<&Path>) -> LocalNodeResourceResponse {
    if verified.workdir.is_none() {
        return LocalNodeResourceResponse::ListSkills {
            matched: false,
            skills: Vec::new(),
            roots: Vec::new(),
            warnings: Vec::new(),
            error: None,
        };
    }
    let root_specs = collect_skill_roots(verified, home);
    let mut skills = Vec::new();
    let mut seen = HashSet::new();
    let mut roots = Vec::new();
    for spec in &root_specs {
        roots.push(spec.display_root.clone());
        let Ok(entries) = fs::read_dir(&spec.dir) else {
            continue;
        };
        let mut names: Vec<String> = entries
            .flatten()
            .take(MAX_SKILLS_PER_ROOT)
            .filter_map(|e| e.file_name().into_string().ok())
            .filter(|n| is_valid_skill_name(n))
            .collect();
        names.sort();
        for name in names {
            if seen.contains(&name) {
                continue;
            }
            let Some(raw) = read_confined_skill_file(&spec.dir, &name) else {
                continue;
            };
            seen.insert(name.clone());
            let desc = verified
                .redactor
                .redact(&parse_skill_frontmatter_description(&raw));
            skills.push(LocalSkillSummary {
                path_rel: format!("{}/{}/SKILL.md", spec.display_root, name),
                name,
                scope: spec.scope.to_owned(),
                description: desc,
                origin: spec.origin.map(ToOwned::to_owned),
            });
        }
    }
    skills.sort_by(|a, b| a.name.cmp(&b.name));
    LocalNodeResourceResponse::ListSkills {
        matched: true,
        skills,
        roots,
        warnings: Vec::new(),
        error: None,
    }
}

fn read_skill_inner(
    verified: &VerifiedNode,
    home: Option<&Path>,
    name: &str,
) -> LocalNodeResourceResponse {
    if verified.workdir.is_none() {
        return LocalNodeResourceResponse::ReadSkill {
            matched: false,
            skill: None,
            error: None,
        };
    }
    if !is_valid_skill_name(name) {
        return LocalNodeResourceResponse::ReadSkill {
            matched: true,
            skill: None,
            error: Some("技能名称格式不合法，已拒绝读取".to_owned()),
        };
    }
    let root_specs = collect_skill_roots(verified, home);
    for spec in &root_specs {
        if let Some(raw) = read_confined_skill_file(&spec.dir, name) {
            let description = verified
                .redactor
                .redact(&parse_skill_frontmatter_description(&raw));
            let content = redact_multiline(&verified.redactor, &raw);
            return LocalNodeResourceResponse::ReadSkill {
                matched: true,
                skill: Some(LocalSkillDetail {
                    name: name.to_owned(),
                    scope: spec.scope.to_owned(),
                    path_rel: format!("{}/{}/SKILL.md", spec.display_root, name),
                    description,
                    content,
                    origin: spec.origin.map(ToOwned::to_owned),
                }),
                error: None,
            };
        }
    }
    LocalNodeResourceResponse::ReadSkill {
        matched: true,
        skill: None,
        error: Some("未在节点受控技能目录中找到该技能，请刷新技能列表后重试".to_owned()),
    }
}

// ── 3. 项目文件夹目录与文件预览直读 ──

fn list_files_inner(verified: &VerifiedNode, rel_path: &str) -> LocalNodeResourceResponse {
    let Some(ref workdir) = verified.workdir else {
        return LocalNodeResourceResponse::ListFiles {
            matched: false,
            listing: None,
            error: None,
        };
    };
    let Some(norm_path) = normalize_rel_path(rel_path) else {
        return LocalNodeResourceResponse::ListFiles {
            matched: true,
            listing: None,
            error: Some("目录路径不合法，仅允许浏览节点工作目录以内的相对路径".to_owned()),
        };
    };
    let root_abs = path_to_posix(workdir);
    if let Some(reason) = no_descend_reason_for(&norm_path, &root_abs) {
        let msg = if reason == "secret" {
            "该目录属于敏感凭据目录，不允许浏览"
        } else {
            "该目录为跳过目录，不允许进入浏览"
        };
        return LocalNodeResourceResponse::ListFiles {
            matched: true,
            listing: None,
            error: Some(msg.to_owned()),
        };
    }
    let Some(target_dir) = resolve_confined_rel_path(workdir, &norm_path) else {
        return LocalNodeResourceResponse::ListFiles {
            matched: true,
            listing: None,
            error: Some("目标目录不存在或指向工作目录外部（符号链接已拦截）".to_owned()),
        };
    };
    let rel_real = rel_posix_from_root(workdir, &target_dir);
    if let Some(reason) = no_descend_reason_for(&rel_real, &root_abs) {
        let msg = if reason == "secret" {
            "该目录属于敏感凭据目录，不允许浏览"
        } else {
            "该目录为跳过目录，不允许进入浏览"
        };
        return LocalNodeResourceResponse::ListFiles {
            matched: true,
            listing: None,
            error: Some(msg.to_owned()),
        };
    }
    if !target_dir.is_dir() {
        return LocalNodeResourceResponse::ListFiles {
            matched: true,
            listing: None,
            error: Some("目标不是可浏览的目录，请返回上一级重试".to_owned()),
        };
    }
    let Ok(read_dir) = fs::read_dir(&target_dir) else {
        return LocalNodeResourceResponse::ListFiles {
            matched: true,
            listing: None,
            error: Some("没有权限读取该目录，请检查本机目录权限".to_owned()),
        };
    };

    let mut all_entries: Vec<LocalFileEntry> = Vec::new();
    for entry in read_dir.flatten() {
        let Ok(name) = entry.file_name().into_string() else {
            continue;
        };
        if name.is_empty() || name == "." || name == ".." || name.contains('/') || name.contains('\0') {
            continue;
        }
        let Ok(meta) = fs::symlink_metadata(entry.path()) else {
            continue;
        };
        let ft = meta.file_type();
        let entry_type = if ft.is_symlink() {
            "symlink"
        } else if ft.is_dir() {
            "dir"
        } else if ft.is_file() {
            "file"
        } else {
            "other"
        };
        let child_rel = if norm_path.is_empty() {
            name.clone()
        } else {
            format!("{norm_path}/{name}")
        };
        let is_secret = secret_reason_for(&child_rel, &root_abs).is_some();
        let is_skipped = !is_secret
            && entry_type == "dir"
            && no_descend_reason_for(&child_rel, &root_abs).is_some();
        let hidden_reason = if is_secret {
            Some("secret".to_owned())
        } else if is_skipped {
            Some("skipped".to_owned())
        } else {
            None
        };
        let no_descend = if entry_type == "dir" && (is_secret || is_skipped) {
            Some(true)
        } else {
            None
        };
        all_entries.push(LocalFileEntry {
            name,
            entry_type: entry_type.to_owned(),
            size: if entry_type == "file" && !is_secret {
                Some(meta.len())
            } else {
                None
            },
            mtime: mtime_ms(&meta),
            hidden_reason,
            no_descend,
        });
    }

    all_entries.sort_by(|a, b| {
        let rank = |t: &str| if t == "dir" { 0u8 } else { 1u8 };
        rank(&a.entry_type)
            .cmp(&rank(&b.entry_type))
            .then_with(|| a.name.to_ascii_lowercase().cmp(&b.name.to_ascii_lowercase()))
            .then_with(|| a.name.cmp(&b.name))
    });
    let total = all_entries.len();
    let truncated = total > MAX_DIR_ENTRIES;
    all_entries.truncate(MAX_DIR_ENTRIES);

    LocalNodeResourceResponse::ListFiles {
        matched: true,
        listing: Some(LocalFilesListing {
            path: norm_path,
            entries: all_entries,
            truncated,
            total,
        }),
        error: None,
    }
}

fn read_file_inner(verified: &VerifiedNode, rel_path: &str) -> LocalNodeResourceResponse {
    let Some(ref workdir) = verified.workdir else {
        return LocalNodeResourceResponse::ReadFile {
            matched: false,
            file: None,
            error: None,
        };
    };
    let Some(norm_path) = normalize_rel_path(rel_path).filter(|p| !p.is_empty()) else {
        return LocalNodeResourceResponse::ReadFile {
            matched: true,
            file: None,
            error: Some("文件路径不合法，仅允许查看工作目录以内的文件".to_owned()),
        };
    };
    let root_abs = path_to_posix(workdir);
    let file_name = norm_path.rsplit('/').next().unwrap_or(&norm_path).to_owned();
    if secret_reason_for(&norm_path, &root_abs).is_some() {
        return LocalNodeResourceResponse::ReadFile {
            matched: true,
            file: Some(LocalFileContent {
                path: norm_path,
                name: file_name,
                kind: "secret".to_owned(),
                size: None,
                mtime: None,
                content: None,
                hidden_reason: Some("secret".to_owned()),
            }),
            error: None,
        };
    }
    if no_descend_reason_for(&norm_path, &root_abs).is_some() {
        return LocalNodeResourceResponse::ReadFile {
            matched: true,
            file: None,
            error: Some("该文件位于禁止进入的目录内，不允许读取".to_owned()),
        };
    }
    let Some(target_file) = resolve_confined_rel_path(workdir, &norm_path) else {
        return LocalNodeResourceResponse::ReadFile {
            matched: true,
            file: None,
            error: Some("文件不存在或指向工作目录外部（符号链接已拦截）".to_owned()),
        };
    };
    let rel_real = rel_posix_from_root(workdir, &target_file);
    if secret_reason_for(&rel_real, &root_abs).is_some() {
        return LocalNodeResourceResponse::ReadFile {
            matched: true,
            file: Some(LocalFileContent {
                path: norm_path,
                name: file_name,
                kind: "secret".to_owned(),
                size: None,
                mtime: None,
                content: None,
                hidden_reason: Some("secret".to_owned()),
            }),
            error: None,
        };
    }
    if no_descend_reason_for(&rel_real, &root_abs).is_some() {
        return LocalNodeResourceResponse::ReadFile {
            matched: true,
            file: None,
            error: Some("该文件位于禁止进入的目录内，不允许读取".to_owned()),
        };
    }
    let Ok(meta) = fs::symlink_metadata(&target_file) else {
        return LocalNodeResourceResponse::ReadFile {
            matched: true,
            file: None,
            error: Some("无法读取该文件信息，请刷新目录后重试".to_owned()),
        };
    };
    if meta.file_type().is_symlink() || !meta.is_file() {
        return LocalNodeResourceResponse::ReadFile {
            matched: true,
            file: None,
            error: Some("该条目不是可预览的普通文件".to_owned()),
        };
    }
    let size = meta.len();
    let mtime = mtime_ms(&meta);
    if size > MAX_FILE_PREVIEW_BYTES {
        return LocalNodeResourceResponse::ReadFile {
            matched: true,
            file: Some(LocalFileContent {
                path: norm_path,
                name: file_name,
                kind: "too_large".to_owned(),
                size: Some(size),
                mtime,
                content: None,
                hidden_reason: None,
            }),
            error: None,
        };
    }
    let Ok(mut f) = File::open(&target_file) else {
        return LocalNodeResourceResponse::ReadFile {
            matched: true,
            file: None,
            error: Some("没有权限打开该文件，请检查本机文件权限".to_owned()),
        };
    };
    let mut buf = Vec::with_capacity(size as usize);
    if f.take(MAX_FILE_PREVIEW_BYTES + 1).read_to_end(&mut buf).is_err() {
        return LocalNodeResourceResponse::ReadFile {
            matched: true,
            file: None,
            error: Some("读取文件内容失败，请重试".to_owned()),
        };
    }
    if buf.len() as u64 > MAX_FILE_PREVIEW_BYTES {
        return LocalNodeResourceResponse::ReadFile {
            matched: true,
            file: Some(LocalFileContent {
                path: norm_path,
                name: file_name,
                kind: "too_large".to_owned(),
                size: Some(buf.len() as u64),
                mtime,
                content: None,
                hidden_reason: None,
            }),
            error: None,
        };
    }
    if buf.contains(&0) {
        return LocalNodeResourceResponse::ReadFile {
            matched: true,
            file: Some(LocalFileContent {
                path: norm_path,
                name: file_name,
                kind: "binary".to_owned(),
                size: Some(size),
                mtime,
                content: None,
                hidden_reason: None,
            }),
            error: None,
        };
    }
    let Ok(raw_text) = String::from_utf8(buf) else {
        return LocalNodeResourceResponse::ReadFile {
            matched: true,
            file: Some(LocalFileContent {
                path: norm_path,
                name: file_name,
                kind: "binary".to_owned(),
                size: Some(size),
                mtime,
                content: None,
                hidden_reason: None,
            }),
            error: None,
        };
    };

    LocalNodeResourceResponse::ReadFile {
        matched: true,
        file: Some(LocalFileContent {
            path: norm_path,
            name: file_name,
            kind: "text".to_owned(),
            size: Some(size),
            mtime,
            content: Some(redact_multiline(&verified.redactor, &raw_text)),
            hidden_reason: None,
        }),
        error: None,
    }
}

fn unmatched_for(req: &LocalNodeResourceRequest) -> LocalNodeResourceResponse {
    match req {
        LocalNodeResourceRequest::ReadRules { .. } => LocalNodeResourceResponse::ReadRules {
            matched: false,
            file_name: None,
            exists: false,
            content: String::new(),
            error: None,
        },
        LocalNodeResourceRequest::ListSkills { .. } => LocalNodeResourceResponse::ListSkills {
            matched: false,
            skills: Vec::new(),
            roots: Vec::new(),
            warnings: Vec::new(),
            error: None,
        },
        LocalNodeResourceRequest::ReadSkill { .. } => LocalNodeResourceResponse::ReadSkill {
            matched: false,
            skill: None,
            error: None,
        },
        LocalNodeResourceRequest::ListFiles { .. } => LocalNodeResourceResponse::ListFiles {
            matched: false,
            listing: None,
            error: None,
        },
        LocalNodeResourceRequest::ReadFile { .. } => LocalNodeResourceResponse::ReadFile {
            matched: false,
            file: None,
            error: None,
        },
    }
}

fn req_meta(req: &LocalNodeResourceRequest) -> (&str, &str, &str, Option<&str>, &'static str, &str) {
    match req {
        LocalNodeResourceRequest::ReadRules {
            node_id,
            server_url,
            token,
            network_id,
        } => (node_id, server_url, token, network_id.as_deref(), "rules", ""),
        LocalNodeResourceRequest::ListSkills {
            node_id,
            server_url,
            token,
            network_id,
        } => (node_id, server_url, token, network_id.as_deref(), "skills_list", ""),
        LocalNodeResourceRequest::ReadSkill {
            node_id,
            server_url,
            token,
            network_id,
            name,
        } => (node_id, server_url, token, network_id.as_deref(), "skill_read", name),
        LocalNodeResourceRequest::ListFiles {
            node_id,
            server_url,
            token,
            network_id,
            path,
        } => (node_id, server_url, token, network_id.as_deref(), "files_list", path),
        LocalNodeResourceRequest::ReadFile {
            node_id,
            server_url,
            token,
            network_id,
            path,
        } => (node_id, server_url, token, network_id.as_deref(), "file_read", path),
    }
}

/// 单一受控只读直读命令：覆盖规则文件、技能列表/正文、项目文件夹目录/文件预览。
/// 前端绝不传绝对路径，仅传 `node_id` 与相对名/路径，由 Rust 侧双重核验 + 禁软链逃逸 + 脱敏 + 按账号缓存。
#[tauri::command]
pub async fn read_local_node_resource(
    req: LocalNodeResourceRequest,
) -> Result<LocalNodeResourceResponse, String> {
    let (node_id, server_url, token, network_id, op_name, sub_key) = req_meta(&req);
    if validate_node_id(node_id).is_err() || token.trim().is_empty() || server_url.trim().is_empty() {
        return Ok(unmatched_for(&req));
    }
    let home = home_dir();
    let Some(hub_config_path) =
        ensure_hub_authorized(server_url, token, network_id, node_id, home.as_deref()).await
    else {
        return Ok(unmatched_for(&req));
    };
    let scope = auth_scope_fingerprint(server_url, token, network_id);
    let ckey = cache_key(&scope, node_id, op_name, sub_key);
    let now = now_epoch_secs();
    if let Some(hit) = peek_resource_cache(&ckey, now) {
        return Ok(hit);
    }
    let Some(verified) = resolve_local_node_by_id(node_id, hub_config_path.as_deref(), home.as_deref())
    else {
        return Ok(unmatched_for(&req));
    };
    let res = match &req {
        LocalNodeResourceRequest::ReadRules { .. } => read_rules_inner(&verified),
        LocalNodeResourceRequest::ListSkills { .. } => list_skills_inner(&verified, home.as_deref()),
        LocalNodeResourceRequest::ReadSkill { name, .. } => {
            read_skill_inner(&verified, home.as_deref(), name)
        }
        LocalNodeResourceRequest::ListFiles { path, .. } => list_files_inner(&verified, path),
        LocalNodeResourceRequest::ReadFile { path, .. } => read_file_inner(&verified, path),
    };
    put_resource_cache(ckey, now, &res);
    Ok(res)
}

// ── 4. #6012 本机节点文件双向直传与本机直开（零 Hub/S3 绕行 + 突破 12MB）──

#[derive(Clone, Debug, Deserialize)]
pub struct StageLocalAttachmentRequest {
    pub node_id: String,
    pub server_url: String,
    pub token: String,
    pub network_id: Option<String>,
    pub file_name: String,
    #[serde(default)]
    pub mime: Option<String>,
    /// 单次提交（中小文件或剪贴板截图）。
    #[serde(default)]
    pub bytes_base64: Option<String>,
    /// WebView 拖放/选中的大文件分片流式落盘会话 ID（配合 `chunk_base64` + `finish`）。
    #[serde(default)]
    pub stage_session_id: Option<String>,
    #[serde(default)]
    pub chunk_base64: Option<String>,
    #[serde(default)]
    pub finish: Option<bool>,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize)]
pub struct StageLocalAttachmentResponse {
    pub matched: bool,
    pub ok: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub local_rel_path: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub local_node_id: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub name: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub mime: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub size: Option<u64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub sha256: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub error: Option<String>,
}

#[derive(Clone, Debug, Deserialize)]
pub struct LocalNodeFilePathRequest {
    pub node_id: String,
    pub server_url: String,
    pub token: String,
    pub network_id: Option<String>,
    pub local_rel_path: String,
    #[serde(default)]
    pub max_bytes: Option<u64>,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize)]
pub struct LocalNodeBinaryResponse {
    pub matched: bool,
    pub ok: bool,
    pub exists: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub name: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub mime: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub size: Option<u64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub bytes_base64: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub error: Option<String>,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize)]
pub struct LocalNodeFileActionResponse {
    pub matched: bool,
    pub ok: bool,
    pub exists: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub blocked_reason: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub error: Option<String>,
}

pub(crate) const OPEN_BLOCKED_SAFETY_MSG: &str = "为了安全，这类文件不能直接打开，可以在文件夹中查看";

/// macOS 可执行文件、脚本与应用包扩展名（大小写不敏感）。
const EXEC_EXTS_MACOS: &[&str] = &[
    "command",
    "app",
    "workflow",
    "action",
    "scpt",
    "scptd",
    "applescript",
    "osascript",
    "pkg",
    "mpkg",
    "dmg",
    "tool",
    "terminal",
    "inetloc",
    "webloc",
    "macho",
    "dylib",
    "bundle",
    "prefpane",
    "kext",
    "plugin",
];

/// Windows 可执行文件、批处理、脚本与快捷方式扩展名（大小写不敏感）。
const EXEC_EXTS_WINDOWS: &[&str] = &[
    "exe",
    "msi",
    "msp",
    "msu",
    "bat",
    "cmd",
    "com",
    "scr",
    "pif",
    "ps1",
    "psm1",
    "psd1",
    "ps1xml",
    "vbs",
    "vbe",
    "js",
    "jse",
    "wsf",
    "wsh",
    "msc",
    "lnk",
    "url",
    "hta",
    "cpl",
    "inf",
    "ins",
    "isp",
    "reg",
    "dll",
    "ocx",
    "sys",
    "drv",
    "scf",
    "sct",
    "shb",
    "shs",
    "chm",
    "application",
    "gadget",
    "appref-ms",
    "diagcab",
    "settingcontent-ms",
    "library-ms",
];

/// Linux 与跨平台脚本/可执行包扩展名（大小写不敏感）。
const EXEC_EXTS_LINUX: &[&str] = &[
    "sh",
    "bash",
    "zsh",
    "csh",
    "tcsh",
    "ksh",
    "fish",
    "dash",
    "desktop",
    "appimage",
    "run",
    "bin",
    "elf",
    "out",
    "so",
    "deb",
    "rpm",
    "flatpak",
    "snap",
    "jar",
    "jnlp",
    "war",
    "ear",
    "py",
    "pyc",
    "pyo",
    "pyw",
    "rb",
    "pl",
    "pm",
    "php",
    "lua",
    "tcl",
    "awk",
    "sed",
    "mjs",
    "cjs",
    "ts",
    "tsx",
    "jsx",
];

/// 目录型应用包后缀（任一路径段命中即禁止系统直接打开，如 `Evil.app` 或 `Evil.app/Contents/...`）。
const BUNDLE_DIR_EXTS: &[&str] = &[
    "app",
    "workflow",
    "action",
    "scptd",
    "bundle",
    "pkg",
    "mpkg",
    "prefpane",
    "kext",
    "plugin",
];

fn extension_lower(name: &str) -> Option<String> {
    let trimmed = name.trim().trim_end_matches(|c: char| c == '.' || c.is_whitespace());
    let dot = trimmed.rfind('.')?;
    if dot == 0 || dot + 1 >= trimmed.len() {
        return None;
    }
    Some(trimmed[dot + 1..].to_ascii_lowercase())
}

pub(crate) fn is_blocked_open_rel_path(rel_posix: &str) -> bool {
    let segs: Vec<&str> = rel_posix
        .split(['/', '\\'])
        .filter(|s| !s.is_empty() && *s != ".")
        .collect();
    if segs.is_empty() {
        return false;
    }
    for seg in &segs {
        if let Some(ext) = extension_lower(seg) {
            if BUNDLE_DIR_EXTS.contains(&ext.as_str()) {
                return true;
            }
        }
    }
    let last = segs[segs.len() - 1];
    if let Some(ext) = extension_lower(last) {
        let e = ext.as_str();
        if EXEC_EXTS_MACOS.contains(&e)
            || EXEC_EXTS_WINDOWS.contains(&e)
            || EXEC_EXTS_LINUX.contains(&e)
        {
            return true;
        }
    }
    false
}

#[cfg(unix)]
fn has_unix_executable_bit(meta: &fs::Metadata) -> bool {
    use std::os::unix::fs::PermissionsExt;
    (meta.permissions().mode() & 0o111) != 0
}

#[cfg(not(unix))]
fn has_unix_executable_bit(_meta: &fs::Metadata) -> bool {
    false
}

#[cfg(windows)]
mod win_hardlink {
    use std::ffi::c_void;
    use std::fs::File;
    use std::mem::MaybeUninit;
    use std::os::windows::io::AsRawHandle;
    use std::path::Path;

    #[repr(C)]
    #[allow(dead_code)]
    struct FileTime {
        dw_low_date_time: u32,
        dw_high_date_time: u32,
    }

    #[repr(C)]
    #[allow(dead_code)]
    struct ByHandleFileInformation {
        dw_file_attributes: u32,
        ft_creation_time: FileTime,
        ft_last_access_time: FileTime,
        ft_last_write_time: FileTime,
        dw_volume_serial_number: u32,
        n_file_size_high: u32,
        n_file_size_low: u32,
        n_number_of_links: u32,
        n_file_index_high: u32,
        n_file_index_low: u32,
    }

    #[link(name = "kernel32")]
    extern "system" {
        fn GetFileInformationByHandle(
            h_file: *mut c_void,
            lp_file_information: *mut ByHandleFileInformation,
        ) -> i32;
    }

    /// Fail-closed：查询成功返回 `Ok(nNumberOfLinks > 1)`；打开或 API 调用失败返回 `Err(())` 直接拒绝。
    pub(crate) fn file_has_multiple_hardlinks(path: &Path) -> Result<bool, ()> {
        let file = File::open(path).map_err(|_| ())?;
        let mut info = MaybeUninit::<ByHandleFileInformation>::zeroed();
        let ok = unsafe {
            GetFileInformationByHandle(file.as_raw_handle() as *mut c_void, info.as_mut_ptr())
        };
        if ok == 0 {
            return Err(());
        }
        let info = unsafe { info.assume_init() };
        Ok(info.n_number_of_links > 1)
    }
}

/// 跨平台硬链接校验：Unix 查 `meta.nlink() > 1`，Windows 调 `GetFileInformationByHandle` 查
/// `nNumberOfLinks > 1`；查询失败或非支持平台一律 fail-closed 拒绝。
fn check_not_hardlinked(path: &Path, meta: &fs::Metadata) -> Result<(), &'static str> {
    if !meta.is_file() {
        return Ok(());
    }
    #[cfg(unix)]
    {
        let _ = path;
        use std::os::unix::fs::MetadataExt;
        if meta.nlink() > 1 {
            return Err("hardlink");
        }
        Ok(())
    }
    #[cfg(windows)]
    {
        match win_hardlink::file_has_multiple_hardlinks(path) {
            Ok(false) => Ok(()),
            Ok(true) => Err("hardlink"),
            Err(()) => Err("hardlink_check_failed"),
        }
    }
    #[cfg(not(any(unix, windows)))]
    {
        let _ = path;
        Err("hardlink_check_unsupported")
    }
}

/// 拒绝 `\\server\...` 与 `//server/...`（含 `\\?\UNC\...`）网络共享 UNC 路径，防止触发远程 SMB 凭据泄露。
pub(crate) fn is_unc_path(path: &Path) -> bool {
    let clean = strip_windows_verbatim_prefix(path);
    let raw = clean.to_string_lossy();
    let trimmed = raw.trim();
    trimmed.starts_with(r"\\") || trimmed.starts_with("//")
}

fn verify_staged_temp_file_safe(path: &Path) -> bool {
    let Ok(meta) = fs::symlink_metadata(path) else {
        return false;
    };
    !meta.file_type().is_symlink()
        && meta.is_file()
        && check_not_hardlinked(path, &meta).is_ok()
}

/// 校验 `open_local_node_file` 目标：除常规沙箱/凭据/无软链检查外，一律拦截可执行与脚本类文件
/// （三端扩展名黑名单 + `.app` 等包目录 + Unix 执行位），被拦文件只允许「在文件夹中显示」。
pub(crate) fn validate_open_local_file_target(
    verified: &VerifiedNode,
    rel_path: &str,
) -> Result<PathBuf, (&'static str, String)> {
    // 先允许目录解析，以便 `.app` 目录明确返回 `blocked_executable` 安全提示而非泛化错误
    let (target, rel_real, meta) = resolve_authorized_local_file(verified, rel_path, true)?;
    if is_blocked_open_rel_path(&rel_real) {
        return Err(("blocked_executable", OPEN_BLOCKED_SAFETY_MSG.to_owned()));
    }
    if !meta.is_file() {
        return Err(("forbidden", "目标不是可打开的普通文件".to_owned()));
    }
    if has_unix_executable_bit(&meta) {
        return Err(("blocked_executable", OPEN_BLOCKED_SAFETY_MSG.to_owned()));
    }
    Ok(target)
}

struct StageSessionEntry {
    temp_path: PathBuf,
    final_path: PathBuf,
    local_rel_path: String,
    safe_name: String,
    mime: String,
    written_bytes: u64,
    hasher: Sha256,
    created_at: u64,
}

static STAGE_SESSIONS: LazyLock<Mutex<HashMap<String, StageSessionEntry>>> =
    LazyLock::new(|| Mutex::new(HashMap::new()));

fn sha256_hex(digest: &[u8]) -> String {
    let mut out = String::with_capacity(digest.len() * 2);
    for b in digest {
        out.push_str(&format!("{b:02x}"));
    }
    out
}

fn is_valid_stage_session_id(id: &str) -> bool {
    let s = id.trim();
    !s.is_empty()
        && s.len() <= 64
        && s.bytes()
            .all(|b| b.is_ascii_alphanumeric() || matches!(b, b'-' | b'_'))
}

fn guess_mime_from_name(name: &str) -> &'static str {
    let lower = name.to_ascii_lowercase();
    let ext = lower.rsplit('.').next().unwrap_or("");
    match ext {
        "png" => "image/png",
        "jpg" | "jpeg" => "image/jpeg",
        "gif" => "image/gif",
        "webp" => "image/webp",
        "bmp" => "image/bmp",
        "svg" => "image/svg+xml",
        "ico" => "image/x-icon",
        "heic" => "image/heic",
        "heif" => "image/heif",
        "avif" => "image/avif",
        "pdf" => "application/pdf",
        "md" | "markdown" => "text/markdown",
        "txt" | "log" => "text/plain",
        "json" => "application/json",
        "csv" => "text/csv",
        "html" | "htm" => "text/html",
        "xml" => "application/xml",
        "yaml" | "yml" => "text/yaml",
        "mp4" => "video/mp4",
        "mov" => "video/quicktime",
        "webm" => "video/webm",
        "mkv" => "video/x-matroska",
        "mp3" => "audio/mpeg",
        "m4a" => "audio/mp4",
        "wav" => "audio/wav",
        "ogg" => "audio/ogg",
        "zip" => "application/zip",
        "gz" => "application/gzip",
        "tar" => "application/x-tar",
        "7z" => "application/x-7z-compressed",
        "doc" => "application/msword",
        "docx" => "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
        "xls" => "application/vnd.ms-excel",
        "xlsx" => "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        "ppt" => "application/vnd.ms-powerpoint",
        "pptx" => "application/vnd.openxmlformats-officedocument.presentationml.presentation",
        _ => "application/octet-stream",
    }
}

/// 去除 Windows `fs::canonicalize()` 产生的 `\\?\` 扩展路径前缀（保留常规盘符如 `F:\anet_tmwork\README.md`），
/// 避免 Windows Explorer `/select,` 与部分默认应用不认 `\\?\` 前缀。
pub(crate) fn strip_windows_verbatim_prefix(path: &Path) -> PathBuf {
    let raw = path.to_string_lossy();
    if let Some(rest) = raw.strip_prefix(r"\\?\") {
        // 仅转换常规盘符路径 `\\?\F:\...`；UNC 路径保持原样（后续路径守卫不放行 UNC）。
        let bytes = rest.as_bytes();
        if bytes.len() >= 2 && bytes[0].is_ascii_alphabetic() && bytes[1] == b':' {
            return PathBuf::from(rest);
        }
    }
    path.to_path_buf()
}

fn is_windows_reserved_stem(stem: &str) -> bool {
    let upper = stem.to_ascii_uppercase();
    matches!(
        upper.as_str(),
        "CON"
            | "PRN"
            | "AUX"
            | "NUL"
            | "COM1"
            | "COM2"
            | "COM3"
            | "COM4"
            | "COM5"
            | "COM6"
            | "COM7"
            | "COM8"
            | "COM9"
            | "LPT1"
            | "LPT2"
            | "LPT3"
            | "LPT4"
            | "LPT5"
            | "LPT6"
            | "LPT7"
            | "LPT8"
            | "LPT9"
    )
}

pub(crate) fn sanitize_attachment_filename(raw: &str) -> String {
    let base = raw.rsplit(['/', '\\']).next().unwrap_or("").trim();
    let cleaned: String = base
        .chars()
        .map(|c| {
            if c.is_control() || matches!(c, '<' | '>' | ':' | '"' | '/' | '\\' | '|' | '?' | '*') {
                '_'
            } else {
                c
            }
        })
        .collect();
    let trimmed = cleaned.trim().trim_end_matches(['.', ' ']);
    if trimmed.is_empty() || trimmed == "." || trimmed == ".." {
        return "attachment.bin".to_owned();
    }
    // 拆分 stem / ext，保留扩展名并将总字符数收口在 96 以内
    let (stem_raw, ext_raw) = match trimmed.rfind('.') {
        Some(idx) if idx > 0 && trimmed.len() - idx <= 16 => (&trimmed[..idx], &trimmed[idx..]),
        _ => (trimmed, ""),
    };
    let stem_safe = if is_windows_reserved_stem(stem_raw) {
        format!("_{stem_raw}")
    } else {
        stem_raw.to_owned()
    };
    let max_stem_chars = 96usize.saturating_sub(ext_raw.chars().count()).max(8);
    let stem_clamped: String = stem_safe.chars().take(max_stem_chars).collect();
    let out = format!("{stem_clamped}{ext_raw}");
    if out.is_empty() || out == "." || out == ".." {
        "attachment.bin".to_owned()
    } else {
        out
    }
}

#[cfg(unix)]
fn set_private_dir_mode(path: &Path) {
    use std::os::unix::fs::PermissionsExt;
    let _ = fs::set_permissions(path, fs::Permissions::from_mode(0o700));
}

#[cfg(not(unix))]
fn set_private_dir_mode(_path: &Path) {}

fn create_private_file(path: &Path) -> std::io::Result<File> {
    let mut opts = OpenOptions::new();
    opts.write(true).create_new(true);
    #[cfg(unix)]
    {
        use std::os::unix::fs::OpenOptionsExt;
        opts.mode(0o600);
    }
    opts.open(path)
}

/// 在 `canonical_root` 下逐段确保受控目录存在：每一段都拒绝 symlink，且最终 `canonicalize` 必须严格落在 `canonical_root` 之内。
fn ensure_confined_dir_chain(canonical_root: &Path, segs: &[&str]) -> Result<PathBuf, String> {
    let mut cur = canonical_root.to_path_buf();
    for (idx, seg) in segs.iter().enumerate() {
        if seg.is_empty() || *seg == "." || *seg == ".." || seg.contains('/') || seg.contains('\\') {
            return Err("受控目录段不合法".to_owned());
        }
        cur.push(seg);
        match fs::symlink_metadata(&cur) {
            Ok(meta) => {
                if meta.file_type().is_symlink() || !meta.is_dir() {
                    return Err("本机附件目录存在符号链接或同名文件冲突，已拒绝写入".to_owned());
                }
            }
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => {
                fs::create_dir(&cur).map_err(|_| "无法创建本机附件受控目录，请检查目录权限".to_owned())?;
                if idx >= 1 {
                    set_private_dir_mode(&cur);
                }
            }
            Err(_) => {
                return Err("无法检查本机附件受控目录，请检查目录权限".to_owned());
            }
        }
    }
    let canon = fs::canonicalize(&cur).map_err(|_| "无法定位本机附件受控目录".to_owned())?;
    if !canon.starts_with(canonical_root) {
        return Err("本机附件目录超出节点工作目录安全边界，已拒绝写入".to_owned());
    }
    Ok(canon)
}

fn resolve_authorized_local_file(
    verified: &VerifiedNode,
    rel_path: &str,
    allow_dir: bool,
) -> Result<(PathBuf, String, fs::Metadata), (&'static str, String)> {
    let Some(ref workdir) = verified.workdir else {
        return Err(("unmatched", String::new()));
    };
    if is_unc_path(workdir) {
        return Err(("forbidden", "已拦截 UNC 网络共享路径，禁止本机直读或打开".to_owned()));
    }
    let Some(norm_path) = normalize_rel_path(rel_path).filter(|p| !p.is_empty() || allow_dir) else {
        return Err(("invalid_path", "文件路径不合法，仅允许访问节点工作目录以内的相对路径".to_owned()));
    };
    let root_abs = path_to_posix(workdir);
    if secret_reason_for(&norm_path, &root_abs).is_some() {
        return Err(("secret", "该文件属于敏感凭据，已禁止本机直读或打开".to_owned()));
    }
    if no_descend_reason_for(&norm_path, &root_abs).is_some() {
        return Err(("forbidden", "该文件位于受限目录内，不允许直接访问".to_owned()));
    }
    // 先区分 NotFound 与符号链接/越界
    let mut probe = workdir.to_path_buf();
    if !norm_path.is_empty() {
        for seg in norm_path.split('/') {
            probe.push(seg);
            match fs::symlink_metadata(&probe) {
                Ok(meta) => {
                    if meta.file_type().is_symlink() {
                        return Err(("forbidden", "已拦截指向受控目录外部的符号链接".to_owned()));
                    }
                }
                Err(e) if e.kind() == std::io::ErrorKind::NotFound => {
                    return Err(("not_found", "本机工作目录中未找到该文件，可能已被移动或删除".to_owned()));
                }
                Err(_) => {
                    return Err(("forbidden", "无法读取该文件的本机权限信息".to_owned()));
                }
            }
        }
    }
    let Some(target) = resolve_confined_rel_path(workdir, &norm_path) else {
        return Err(("forbidden", "文件路径超出节点工作目录安全边界（符号链接已拦截）".to_owned()));
    };
    if is_unc_path(&target) {
        return Err(("forbidden", "已拦截 UNC 网络共享路径，禁止本机直读或打开".to_owned()));
    }
    let rel_real = rel_posix_from_root(workdir, &target);
    if secret_reason_for(&rel_real, &root_abs).is_some() {
        return Err(("secret", "该文件属于敏感凭据，已禁止本机直读或打开".to_owned()));
    }
    if no_descend_reason_for(&rel_real, &root_abs).is_some() {
        return Err(("forbidden", "该文件位于受限目录内，不允许直接访问".to_owned()));
    }
    let meta = fs::symlink_metadata(&target)
        .map_err(|_| ("not_found", "本机文件已不可访问".to_owned()))?;
    if meta.file_type().is_symlink() {
        return Err(("forbidden", "已拦截符号链接文件".to_owned()));
    }
    if check_not_hardlinked(&target, &meta).is_err() {
        return Err(("forbidden", "已拦截硬链接文件或无法确认链接数，不允许本机直读或打开".to_owned()));
    }
    if !allow_dir && !meta.is_file() {
        return Err(("forbidden", "目标不是可打开的普通文件".to_owned()));
    }
    Ok((target, rel_real, meta))
}

fn stage_err(matched: bool, msg: impl Into<String>) -> StageLocalAttachmentResponse {
    StageLocalAttachmentResponse {
        matched,
        ok: false,
        local_rel_path: None,
        local_node_id: None,
        name: None,
        mime: None,
        size: None,
        sha256: None,
        error: Some(msg.into()),
    }
}

fn stage_local_attachment_inner(
    verified: &VerifiedNode,
    scope: &str,
    node_id: &str,
    req: &StageLocalAttachmentRequest,
) -> StageLocalAttachmentResponse {
    let Some(ref workdir) = verified.workdir else {
        return StageLocalAttachmentResponse {
            matched: false,
            ok: false,
            local_rel_path: None,
            local_node_id: None,
            name: None,
            mime: None,
            size: None,
            sha256: None,
            error: None,
        };
    };
    if is_unc_path(workdir) {
        return stage_err(true, "已拦截 UNC 网络共享工作目录，禁止本机直传");
    }

    let safe_name = sanitize_attachment_filename(&req.file_name);
    let root_abs = path_to_posix(workdir);
    let resolved_mime = req
        .mime
        .as_deref()
        .map(str::trim)
        .filter(|m| !m.is_empty() && m.len() <= 100)
        .unwrap_or_else(|| guess_mime_from_name(&safe_name))
        .to_owned();

    // 分片流式落盘模式（供 WebView 拖放/选中的 >4MB 大文件，防 JS 内存峰值过大）
    if let Some(ref raw_sid) = req.stage_session_id {
        if !is_valid_stage_session_id(raw_sid) {
            return stage_err(true, "本机直传分片会话标识不合法");
        }
        let session_key = format!("{scope}|{node_id}|{}", raw_sid.trim());
        let chunk_bytes = match req.chunk_base64.as_deref() {
            Some(b64) if !b64.is_empty() => match base64::engine::general_purpose::STANDARD.decode(b64.as_bytes()) {
                Ok(b) => b,
                Err(_) => return stage_err(true, "附件分片编码无效，请重试"),
            },
            _ => Vec::new(),
        };
        let finish = req.finish.unwrap_or(false);
        let now = now_epoch_secs();

        let mut guard = STAGE_SESSIONS.lock().unwrap_or_else(|e| e.into_inner());
        // 清理超时临时会话
        let expired_keys: Vec<String> = guard
            .iter()
            .filter(|(_, entry)| now.saturating_sub(entry.created_at) > STAGE_SESSION_TTL_SECS)
            .map(|(k, _)| k.clone())
            .collect();
        for k in expired_keys {
            if let Some(stale) = guard.remove(&k) {
                let _ = fs::remove_file(&stale.temp_path);
            }
        }

        if !guard.contains_key(&session_key) {
            if guard.len() >= MAX_ACTIVE_STAGE_SESSIONS {
                return stage_err(true, "当前并发本机直传任务过多，请稍后重试");
            }
            let day = Local::now().format("%Y%m%d").to_string();
            let day_dir = match ensure_confined_dir_chain(workdir, &[".anet", LOCAL_ATTACHMENTS_DIR, &day]) {
                Ok(d) => d,
                Err(e) => return stage_err(true, e),
            };
            let id = Uuid::new_v4().simple().to_string();
            let final_name = format!("{id}_{safe_name}");
            let local_rel_path = format!(".anet/{LOCAL_ATTACHMENTS_DIR}/{day}/{final_name}");
            if secret_reason_for(&safe_name, &root_abs).is_some()
                || secret_reason_for(&local_rel_path, &root_abs).is_some()
            {
                return stage_err(true, "涉及敏感凭据文件名，已拒绝本机直传");
            }
            let temp_path = day_dir.join(format!(".{id}.part"));
            let final_path = day_dir.join(&final_name);
            if create_private_file(&temp_path).is_err() {
                return stage_err(true, "无法在本机附件目录创建临时文件，请检查目录权限");
            }
            guard.insert(
                session_key.clone(),
                StageSessionEntry {
                    temp_path,
                    final_path,
                    local_rel_path,
                    safe_name: safe_name.clone(),
                    mime: resolved_mime.clone(),
                    written_bytes: 0,
                    hasher: Sha256::new(),
                    created_at: now,
                },
            );
        }

        let mut entry = guard.remove(&session_key).unwrap();
        let next_total = entry.written_bytes.saturating_add(chunk_bytes.len() as u64);
        if next_total > MAX_LOCAL_STAGE_BYTES {
            let _ = fs::remove_file(&entry.temp_path);
            return stage_err(
                true,
                format!("文件超过本机直传 {}MB 上限", MAX_LOCAL_STAGE_BYTES / (1024 * 1024)),
            );
        }
        if !verify_staged_temp_file_safe(&entry.temp_path) {
            let _ = fs::remove_file(&entry.temp_path);
            return stage_err(true, "本机附件临时文件存在硬链接或符号链接异常，已中止写入");
        }
        if !chunk_bytes.is_empty() {
            let write_res = OpenOptions::new()
                .append(true)
                .open(&entry.temp_path)
                .and_then(|mut f| f.write_all(&chunk_bytes));
            if write_res.is_err() {
                let _ = fs::remove_file(&entry.temp_path);
                return stage_err(true, "写入本机附件分片失败，请检查磁盘空间与权限");
            }
            entry.hasher.update(&chunk_bytes);
            entry.written_bytes = next_total;
        }

        if !finish {
            let written = entry.written_bytes;
            guard.insert(session_key, entry);
            return StageLocalAttachmentResponse {
                matched: true,
                ok: true,
                local_rel_path: None,
                local_node_id: Some(node_id.to_owned()),
                name: Some(safe_name),
                mime: Some(resolved_mime),
                size: Some(written),
                sha256: None,
                error: None,
            };
        }

        drop(guard);
        if !verify_staged_temp_file_safe(&entry.temp_path) {
            let _ = fs::remove_file(&entry.temp_path);
            return stage_err(true, "本机附件临时文件存在硬链接或符号链接异常，已拒绝落盘");
        }
        if fs::rename(&entry.temp_path, &entry.final_path).is_err() {
            let _ = fs::remove_file(&entry.temp_path);
            return stage_err(true, "完成本机附件落盘失败，请重试");
        }
        let digest = sha256_hex(&entry.hasher.finalize());
        return StageLocalAttachmentResponse {
            matched: true,
            ok: true,
            local_rel_path: Some(entry.local_rel_path),
            local_node_id: Some(node_id.to_owned()),
            name: Some(entry.safe_name),
            mime: Some(entry.mime),
            size: Some(entry.written_bytes),
            sha256: Some(digest),
            error: None,
        };
    }

    // 单次直写模式（仅接收受控 bytes_base64，绝不接受网页层传来的磁盘绝对路径）
    let day = Local::now().format("%Y%m%d").to_string();
    let day_dir = match ensure_confined_dir_chain(workdir, &[".anet", LOCAL_ATTACHMENTS_DIR, &day]) {
        Ok(d) => d,
        Err(e) => return stage_err(true, e),
    };
    let id = Uuid::new_v4().simple().to_string();
    let final_name = format!("{id}_{safe_name}");
    let local_rel_path = format!(".anet/{LOCAL_ATTACHMENTS_DIR}/{day}/{final_name}");
    if secret_reason_for(&safe_name, &root_abs).is_some()
        || secret_reason_for(&local_rel_path, &root_abs).is_some()
    {
        return stage_err(true, "涉及敏感凭据文件名，已拒绝本机直传");
    }
    let temp_path = day_dir.join(format!(".{id}.part"));
    let final_path = day_dir.join(&final_name);

    let (written_size, sha256) = if let Some(ref b64) = req.bytes_base64 {
        let bytes = match base64::engine::general_purpose::STANDARD.decode(b64.as_bytes()) {
            Ok(b) => b,
            Err(_) => return stage_err(true, "附件数据编码无效，请重试"),
        };
        if bytes.len() as u64 > MAX_LOCAL_STAGE_BYTES {
            return stage_err(
                true,
                format!("文件超过本机直传 {}MB 上限", MAX_LOCAL_STAGE_BYTES / (1024 * 1024)),
            );
        }
        let Ok(mut writer) = create_private_file(&temp_path) else {
            return stage_err(true, "无法创建本机附件临时文件，请检查目录权限");
        };
        if writer.write_all(&bytes).is_err() {
            drop(writer);
            let _ = fs::remove_file(&temp_path);
            return stage_err(true, "写入本机附件失败，请检查磁盘空间");
        }
        drop(writer);
        let mut hasher = Sha256::new();
        hasher.update(&bytes);
        (bytes.len() as u64, sha256_hex(&hasher.finalize()))
    } else {
        return stage_err(true, "缺少待落盘的附件数据");
    };

    if !verify_staged_temp_file_safe(&temp_path) {
        let _ = fs::remove_file(&temp_path);
        return stage_err(true, "本机附件临时文件存在硬链接或符号链接异常，已拒绝落盘");
    }
    if fs::rename(&temp_path, &final_path).is_err() {
        let _ = fs::remove_file(&temp_path);
        return stage_err(true, "完成本机附件落盘失败，请重试");
    }

    StageLocalAttachmentResponse {
        matched: true,
        ok: true,
        local_rel_path: Some(local_rel_path),
        local_node_id: Some(node_id.to_owned()),
        name: Some(safe_name),
        mime: Some(resolved_mime),
        size: Some(written_size),
        sha256: Some(sha256),
        error: None,
    }
}

fn read_local_node_binary_inner(
    verified: &VerifiedNode,
    rel_path: &str,
    max_bytes: Option<u64>,
) -> LocalNodeBinaryResponse {
    let cap = max_bytes
        .unwrap_or(MAX_LOCAL_BINARY_READ_BYTES)
        .min(MAX_LOCAL_BINARY_READ_BYTES);
    let (target, rel_real, meta) = match resolve_authorized_local_file(verified, rel_path, false) {
        Ok(ok) => ok,
        Err(("unmatched", _)) => {
            return LocalNodeBinaryResponse {
                matched: false,
                ok: false,
                exists: false,
                name: None,
                mime: None,
                size: None,
                bytes_base64: None,
                error: None,
            };
        }
        Err(("not_found", msg)) => {
            return LocalNodeBinaryResponse {
                matched: true,
                ok: false,
                exists: false,
                name: None,
                mime: None,
                size: None,
                bytes_base64: None,
                error: Some(msg),
            };
        }
        Err((_, msg)) => {
            return LocalNodeBinaryResponse {
                matched: true,
                ok: false,
                exists: true,
                name: None,
                mime: None,
                size: None,
                bytes_base64: None,
                error: Some(msg),
            };
        }
    };

    let size = meta.len();
    let name = rel_real.rsplit('/').next().unwrap_or(&rel_real).to_owned();
    let mime = guess_mime_from_name(&name).to_owned();
    if size > cap {
        return LocalNodeBinaryResponse {
            matched: true,
            ok: false,
            exists: true,
            name: Some(name),
            mime: Some(mime),
            size: Some(size),
            bytes_base64: None,
            error: Some(format!("文件体积超过直显上限（{}MB），请点击「打开」直接查看", cap / (1024 * 1024))),
        };
    }

    let Ok(mut f) = File::open(&target) else {
        return LocalNodeBinaryResponse {
            matched: true,
            ok: false,
            exists: true,
            name: Some(name),
            mime: Some(mime),
            size: Some(size),
            bytes_base64: None,
            error: Some("无法打开该本机文件，请检查读取权限".to_owned()),
        };
    };
    let mut buf = Vec::with_capacity(size as usize);
    if f.take(cap + 1).read_to_end(&mut buf).is_err() {
        return LocalNodeBinaryResponse {
            matched: true,
            ok: false,
            exists: true,
            name: Some(name),
            mime: Some(mime),
            size: Some(size),
            bytes_base64: None,
            error: Some("读取本机文件失败，请重试".to_owned()),
        };
    }
    if buf.len() as u64 > cap {
        return LocalNodeBinaryResponse {
            matched: true,
            ok: false,
            exists: true,
            name: Some(name),
            mime: Some(mime),
            size: Some(buf.len() as u64),
            bytes_base64: None,
            error: Some("文件体积超过直显上限，请点击「打开」直接查看".to_owned()),
        };
    }
    let bytes_base64 = base64::engine::general_purpose::STANDARD.encode(&buf);
    LocalNodeBinaryResponse {
        matched: true,
        ok: true,
        exists: true,
        name: Some(name),
        mime: Some(mime),
        size: Some(buf.len() as u64),
        bytes_base64: Some(bytes_base64),
        error: None,
    }
}

/// #6012：将桌面端发送的附件受控直落盘到 `<project_dir>/.anet/local-attachments/<YYYYMMDD>/<uuid>_<safe_name>`。
#[tauri::command]
pub async fn stage_local_node_attachment(
    req: StageLocalAttachmentRequest,
) -> Result<StageLocalAttachmentResponse, String> {
    if validate_node_id(&req.node_id).is_err()
        || req.token.trim().is_empty()
        || req.server_url.trim().is_empty()
    {
        return Ok(StageLocalAttachmentResponse {
            matched: false,
            ok: false,
            local_rel_path: None,
            local_node_id: None,
            name: None,
            mime: None,
            size: None,
            sha256: None,
            error: None,
        });
    }
    let home = home_dir();
    let Some(hub_config_path) = ensure_hub_authorized(
        &req.server_url,
        &req.token,
        req.network_id.as_deref(),
        &req.node_id,
        home.as_deref(),
    )
    .await
    else {
        return Ok(StageLocalAttachmentResponse {
            matched: false,
            ok: false,
            local_rel_path: None,
            local_node_id: None,
            name: None,
            mime: None,
            size: None,
            sha256: None,
            error: None,
        });
    };
    let scope = auth_scope_fingerprint(&req.server_url, &req.token, req.network_id.as_deref());
    let Some(verified) =
        resolve_local_node_by_id(&req.node_id, hub_config_path.as_deref(), home.as_deref())
    else {
        return Ok(StageLocalAttachmentResponse {
            matched: false,
            ok: false,
            local_rel_path: None,
            local_node_id: None,
            name: None,
            mime: None,
            size: None,
            sha256: None,
            error: None,
        });
    };
    let node_id = req.node_id.clone();
    tauri::async_runtime::spawn_blocking(move || {
        stage_local_attachment_inner(&verified, &scope, &node_id, &req)
    })
    .await
    .map_err(|e| e.to_string())
}

/// #6012：受控读取本机节点项目内图片/小文件字节（带 25MB 体积上限与凭据拦截），零走 Hub/S3。
#[tauri::command]
pub async fn read_local_node_binary(
    req: LocalNodeFilePathRequest,
) -> Result<LocalNodeBinaryResponse, String> {
    if validate_node_id(&req.node_id).is_err()
        || req.token.trim().is_empty()
        || req.server_url.trim().is_empty()
    {
        return Ok(LocalNodeBinaryResponse {
            matched: false,
            ok: false,
            exists: false,
            name: None,
            mime: None,
            size: None,
            bytes_base64: None,
            error: None,
        });
    }
    let home = home_dir();
    let Some(hub_config_path) = ensure_hub_authorized(
        &req.server_url,
        &req.token,
        req.network_id.as_deref(),
        &req.node_id,
        home.as_deref(),
    )
    .await
    else {
        return Ok(LocalNodeBinaryResponse {
            matched: false,
            ok: false,
            exists: false,
            name: None,
            mime: None,
            size: None,
            bytes_base64: None,
            error: None,
        });
    };
    let Some(verified) =
        resolve_local_node_by_id(&req.node_id, hub_config_path.as_deref(), home.as_deref())
    else {
        return Ok(LocalNodeBinaryResponse {
            matched: false,
            ok: false,
            exists: false,
            name: None,
            mime: None,
            size: None,
            bytes_base64: None,
            error: None,
        });
    };
    let rel_path = req.local_rel_path.clone();
    let max_bytes = req.max_bytes;
    tauri::async_runtime::spawn_blocking(move || {
        read_local_node_binary_inner(&verified, &rel_path, max_bytes)
    })
    .await
    .map_err(|e| e.to_string())
}

/// #6012：受控用系统默认应用直接打开本机节点项目内文件（零下载、零另存；拦截可执行与脚本类文件）。
#[tauri::command]
pub async fn open_local_node_file(
    app: tauri::AppHandle,
    req: LocalNodeFilePathRequest,
) -> Result<LocalNodeFileActionResponse, String> {
    if validate_node_id(&req.node_id).is_err()
        || req.token.trim().is_empty()
        || req.server_url.trim().is_empty()
    {
        return Ok(LocalNodeFileActionResponse {
            matched: false,
            ok: false,
            exists: false,
            blocked_reason: None,
            error: None,
        });
    }
    let home = home_dir();
    let Some(hub_config_path) = ensure_hub_authorized(
        &req.server_url,
        &req.token,
        req.network_id.as_deref(),
        &req.node_id,
        home.as_deref(),
    )
    .await
    else {
        return Ok(LocalNodeFileActionResponse {
            matched: false,
            ok: false,
            exists: false,
            blocked_reason: None,
            error: None,
        });
    };
    let Some(verified) =
        resolve_local_node_by_id(&req.node_id, hub_config_path.as_deref(), home.as_deref())
    else {
        return Ok(LocalNodeFileActionResponse {
            matched: false,
            ok: false,
            exists: false,
            blocked_reason: None,
            error: None,
        });
    };
    let target = match validate_open_local_file_target(&verified, &req.local_rel_path) {
        Ok(ok) => ok,
        Err(("unmatched", _)) => {
            return Ok(LocalNodeFileActionResponse {
                matched: false,
                ok: false,
                exists: false,
                blocked_reason: None,
                error: None,
            });
        }
        Err(("not_found", msg)) => {
            return Ok(LocalNodeFileActionResponse {
                matched: true,
                ok: false,
                exists: false,
                blocked_reason: None,
                error: Some(msg),
            });
        }
        Err(("blocked_executable", msg)) => {
            return Ok(LocalNodeFileActionResponse {
                matched: true,
                ok: false,
                exists: true,
                blocked_reason: Some("executable".to_owned()),
                error: Some(msg),
            });
        }
        Err((_, msg)) => {
            return Ok(LocalNodeFileActionResponse {
                matched: true,
                ok: false,
                exists: true,
                blocked_reason: None,
                error: Some(msg),
            });
        }
    };
    let clean = strip_windows_verbatim_prefix(&target);
    match app
        .opener()
        .open_path(clean.to_string_lossy().into_owned(), None::<String>)
    {
        Ok(()) => Ok(LocalNodeFileActionResponse {
            matched: true,
            ok: true,
            exists: true,
            blocked_reason: None,
            error: None,
        }),
        Err(e) => Ok(LocalNodeFileActionResponse {
            matched: true,
            ok: false,
            exists: true,
            blocked_reason: None,
            error: Some(format!("无法用系统应用打开该文件：{e}")),
        }),
    }
}

/// #6012：受控在系统文件管理器（macOS Finder / Windows Explorer）中定位显示本机节点项目内文件。
#[tauri::command]
pub async fn reveal_local_node_file(
    app: tauri::AppHandle,
    req: LocalNodeFilePathRequest,
) -> Result<LocalNodeFileActionResponse, String> {
    if validate_node_id(&req.node_id).is_err()
        || req.token.trim().is_empty()
        || req.server_url.trim().is_empty()
    {
        return Ok(LocalNodeFileActionResponse {
            matched: false,
            ok: false,
            exists: false,
            blocked_reason: None,
            error: None,
        });
    }
    let home = home_dir();
    let Some(hub_config_path) = ensure_hub_authorized(
        &req.server_url,
        &req.token,
        req.network_id.as_deref(),
        &req.node_id,
        home.as_deref(),
    )
    .await
    else {
        return Ok(LocalNodeFileActionResponse {
            matched: false,
            ok: false,
            exists: false,
            blocked_reason: None,
            error: None,
        });
    };
    let Some(verified) =
        resolve_local_node_by_id(&req.node_id, hub_config_path.as_deref(), home.as_deref())
    else {
        return Ok(LocalNodeFileActionResponse {
            matched: false,
            ok: false,
            exists: false,
            blocked_reason: None,
            error: None,
        });
    };
    let (target, _, _) = match resolve_authorized_local_file(&verified, &req.local_rel_path, true) {
        Ok(ok) => ok,
        Err(("unmatched", _)) => {
            return Ok(LocalNodeFileActionResponse {
                matched: false,
                ok: false,
                exists: false,
                blocked_reason: None,
                error: None,
            });
        }
        Err(("not_found", msg)) => {
            return Ok(LocalNodeFileActionResponse {
                matched: true,
                ok: false,
                exists: false,
                blocked_reason: None,
                error: Some(msg),
            });
        }
        Err((_, msg)) => {
            return Ok(LocalNodeFileActionResponse {
                matched: true,
                ok: false,
                exists: true,
                blocked_reason: None,
                error: Some(msg),
            });
        }
    };
    let clean = strip_windows_verbatim_prefix(&target);
    match app.opener().reveal_item_in_dir(&clean) {
        Ok(()) => Ok(LocalNodeFileActionResponse {
            matched: true,
            ok: true,
            exists: true,
            blocked_reason: None,
            error: None,
        }),
        Err(e) => Ok(LocalNodeFileActionResponse {
            matched: true,
            ok: false,
            exists: true,
            blocked_reason: None,
            error: Some(format!("无法在文件夹中显示该文件：{e}")),
        }),
    }
}

const LOCAL_REPLY_INDEX_FILENAME: &str = "reply-index.json";
const MAX_LOCAL_REPLY_INDEX_BYTES: u64 = 512 * 1024;
const MAX_LOCAL_REPLY_INDEX_TASKS: usize = 200;
const MAX_LOCAL_REPLY_INDEX_ATTACHMENTS_PER_TASK: usize = 20;

#[derive(Clone, Debug, Deserialize)]
pub struct ReadLocalReplyIndexRequest {
    pub node_id: String,
    pub server_url: String,
    pub token: String,
    pub network_id: Option<String>,
    #[serde(default)]
    pub task_ids: Option<Vec<String>>,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct LocalReplyAttachmentEntry {
    #[serde(rename = "type")]
    pub kind: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub file_id: Option<String>,
    pub name: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub mime: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub size: Option<u64>,
    pub local_rel_path: String,
    pub local_node_id: String,
    pub local_only: bool,
}

#[derive(Clone, Debug, Serialize)]
pub struct ReadLocalReplyIndexResponse {
    pub matched: bool,
    pub ok: bool,
    pub tasks: HashMap<String, Vec<LocalReplyAttachmentEntry>>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub error: Option<String>,
}

fn is_valid_hub_file_id(raw: &str) -> bool {
    let s = raw.trim();
    s.len() >= 8
        && s.len() <= 64
        && !s.starts_with("local_")
        && s.bytes()
            .all(|b| b.is_ascii_alphanumeric() || matches!(b, b'_' | b'-'))
}

fn reply_index_err(matched: bool, msg: impl Into<String>) -> ReadLocalReplyIndexResponse {
    ReadLocalReplyIndexResponse {
        matched,
        ok: false,
        tasks: HashMap::new(),
        error: Some(msg.into()),
    }
}

fn read_local_node_reply_attachments_inner(
    verified: &VerifiedNode,
    expected_node_id: &str,
    task_ids: Option<&[String]>,
) -> ReadLocalReplyIndexResponse {
    let Some(ref workdir) = verified.workdir else {
        return ReadLocalReplyIndexResponse {
            matched: false,
            ok: false,
            tasks: HashMap::new(),
            error: None,
        };
    };
    if is_unc_path(workdir) {
        return reply_index_err(true, "已拦截 UNC 网络共享工作目录");
    }
    let expected_nid = expected_node_id.trim();
    if expected_nid.is_empty() {
        return reply_index_err(false, "节点标识无效");
    }

    // 逐段校验 `.anet` -> `local-attachments` -> `reply-index.json`：零软链、文件不存在静默返回空映射
    let chain = [".anet", LOCAL_ATTACHMENTS_DIR, LOCAL_REPLY_INDEX_FILENAME];
    let mut probe = workdir.to_path_buf();
    let mut final_meta: Option<fs::Metadata> = None;
    for (idx, seg) in chain.iter().enumerate() {
        probe.push(seg);
        match fs::symlink_metadata(&probe) {
            Ok(meta) => {
                if meta.file_type().is_symlink() {
                    return reply_index_err(true, "本机回复附件索引路径存在符号链接，已拒绝读取");
                }
                if idx + 1 < chain.len() {
                    if !meta.is_dir() {
                        return reply_index_err(true, "本机附件索引父目录异常，已拒绝读取");
                    }
                } else {
                    if !meta.is_file() {
                        return reply_index_err(true, "本机回复附件索引不是普通文件，已拒绝读取");
                    }
                    final_meta = Some(meta);
                }
            }
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => {
                return ReadLocalReplyIndexResponse {
                    matched: true,
                    ok: true,
                    tasks: HashMap::new(),
                    error: None,
                };
            }
            Err(_) => {
                return reply_index_err(true, "无法检查本机回复附件索引权限");
            }
        }
    }

    let Some(meta) = final_meta else {
        return ReadLocalReplyIndexResponse {
            matched: true,
            ok: true,
            tasks: HashMap::new(),
            error: None,
        };
    };
    if meta.len() > MAX_LOCAL_REPLY_INDEX_BYTES {
        return reply_index_err(true, "本机回复附件索引超过 512 KiB 上限，已拒绝读取");
    }
    let Ok(canon) = fs::canonicalize(&probe) else {
        return reply_index_err(true, "无法定位本机回复附件索引");
    };
    if !canon.starts_with(workdir) || is_unc_path(&canon) {
        return reply_index_err(true, "本机回复附件索引超出节点工作目录安全边界");
    }
    if check_not_hardlinked(&canon, &meta).is_err() {
        return reply_index_err(true, "本机回复附件索引存在硬链接或无法确认链接数，已拒绝读取");
    }

    let Ok(f) = File::open(&canon) else {
        return reply_index_err(true, "无法打开本机回复附件索引");
    };
    let mut buf = Vec::new();
    if f.take(MAX_LOCAL_REPLY_INDEX_BYTES + 1)
        .read_to_end(&mut buf)
        .is_err()
    {
        return reply_index_err(true, "读取本机回复附件索引失败");
    }
    if buf.len() as u64 > MAX_LOCAL_REPLY_INDEX_BYTES {
        return reply_index_err(true, "本机回复附件索引超过 512 KiB 上限，已拒绝读取");
    }

    let Ok(parsed) = serde_json::from_slice::<serde_json::Value>(&buf) else {
        return reply_index_err(true, "本机回复附件索引 JSON 格式无效");
    };
    if parsed.get("version").and_then(|v| v.as_u64()) != Some(1) {
        return reply_index_err(true, "本机回复附件索引版本不受支持");
    }
    if parsed
        .get("node_id")
        .and_then(|v| v.as_str())
        .map(str::trim)
        != Some(expected_nid)
    {
        return reply_index_err(true, "本机回复附件索引 node_id 与目标节点不匹配");
    }

    let filter: Option<HashSet<&str>> = task_ids.and_then(|ids| {
        let s: HashSet<&str> = ids
            .iter()
            .map(|id| id.trim())
            .filter(|id| !id.is_empty())
            .collect();
        if s.is_empty() {
            None
        } else {
            Some(s)
        }
    });

    let root_abs = path_to_posix(workdir);
    let mut out: HashMap<String, Vec<LocalReplyAttachmentEntry>> = HashMap::new();
    let Some(tasks_obj) = parsed.get("tasks").and_then(|v| v.as_object()) else {
        return ReadLocalReplyIndexResponse {
            matched: true,
            ok: true,
            tasks: out,
            error: None,
        };
    };

    for (raw_tid, task_val) in tasks_obj {
        if out.len() >= MAX_LOCAL_REPLY_INDEX_TASKS {
            break;
        }
        let tid = raw_tid.trim();
        if tid.is_empty() {
            continue;
        }
        if let Some(ref wanted) = filter {
            if !wanted.contains(tid) {
                continue;
            }
        }
        let Some(atts_arr) = task_val.get("attachments").and_then(|v| v.as_array()) else {
            continue;
        };
        let mut valid_entries = Vec::new();
        let mut seen_rel = HashSet::new();
        for item in atts_arr
            .iter()
            .take(MAX_LOCAL_REPLY_INDEX_ATTACHMENTS_PER_TASK)
        {
            let Some(obj) = item.as_object() else {
                continue;
            };
            let item_nid = obj
                .get("local_node_id")
                .and_then(|v| v.as_str())
                .map(str::trim)
                .unwrap_or("");
            if item_nid != expected_nid {
                continue;
            }
            let Some(raw_rel) = obj.get("local_rel_path").and_then(|v| v.as_str()) else {
                continue;
            };
            let Some(norm_rel) = normalize_rel_path(raw_rel).filter(|p| !p.is_empty()) else {
                continue;
            };
            if secret_reason_for(&norm_rel, &root_abs).is_some()
                || no_descend_reason_for(&norm_rel, &root_abs).is_some()
            {
                continue;
            }
            if !seen_rel.insert(norm_rel.clone()) {
                continue;
            }
            let file_id = obj
                .get("file_id")
                .and_then(|v| v.as_str())
                .map(str::trim)
                .filter(|s| is_valid_hub_file_id(s))
                .map(str::to_owned);
            let fallback_name = norm_rel.rsplit('/').next().unwrap_or("attachment");
            let name = obj
                .get("name")
                .and_then(|v| v.as_str())
                .map(str::trim)
                .filter(|s| !s.is_empty() && !s.bytes().any(|b| b < 0x20 || b == 0x7f))
                .unwrap_or(fallback_name)
                .to_owned();
            let mime = obj
                .get("mime")
                .and_then(|v| v.as_str())
                .map(str::trim)
                .filter(|s| !s.is_empty() && s.len() <= 100 && !s.bytes().any(|b| b < 0x20 || b == 0x7f))
                .map(str::to_owned);
            let size = obj.get("size").and_then(|v| v.as_u64());
            let local_only = obj
                .get("local_only")
                .and_then(|v| v.as_bool())
                .unwrap_or(file_id.is_none());
            valid_entries.push(LocalReplyAttachmentEntry {
                kind: "file".to_owned(),
                file_id,
                name,
                mime,
                size,
                local_rel_path: norm_rel,
                local_node_id: expected_nid.to_owned(),
                local_only,
            });
        }
        if !valid_entries.is_empty() {
            out.insert(tid.to_owned(), valid_entries);
        }
    }

    ReadLocalReplyIndexResponse {
        matched: true,
        ok: true,
        tasks: out,
        error: None,
    }
}

/// #6012：受控直读本机节点 `<project_dir>/.anet/local-attachments/reply-index.json`（前端绝不传路径）。
#[tauri::command]
pub async fn read_local_node_reply_attachments(
    req: ReadLocalReplyIndexRequest,
) -> Result<ReadLocalReplyIndexResponse, String> {
    if validate_node_id(&req.node_id).is_err()
        || req.token.trim().is_empty()
        || req.server_url.trim().is_empty()
    {
        return Ok(ReadLocalReplyIndexResponse {
            matched: false,
            ok: false,
            tasks: HashMap::new(),
            error: None,
        });
    }
    let home = home_dir();
    let Some(hub_config_path) = ensure_hub_authorized(
        &req.server_url,
        &req.token,
        req.network_id.as_deref(),
        &req.node_id,
        home.as_deref(),
    )
    .await
    else {
        return Ok(ReadLocalReplyIndexResponse {
            matched: false,
            ok: false,
            tasks: HashMap::new(),
            error: None,
        });
    };
    let Some(verified) =
        resolve_local_node_by_id(&req.node_id, hub_config_path.as_deref(), home.as_deref())
    else {
        return Ok(ReadLocalReplyIndexResponse {
            matched: false,
            ok: false,
            tasks: HashMap::new(),
            error: None,
        });
    };
    let node_id = req.node_id.clone();
    let task_ids = req.task_ids.clone();
    tauri::async_runtime::spawn_blocking(move || {
        read_local_node_reply_attachments_inner(&verified, &node_id, task_ids.as_deref())
    })
    .await
    .map_err(|e| e.to_string())
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::time::Instant;
    use tempfile::TempDir;

    fn setup_node_workspace_at(runtime: &str, workdir_rel: &str) -> (TempDir, VerifiedNode) {
        let tmp = TempDir::new().unwrap();
        let home = tmp.path().join("home");
        let proj = tmp.path().join(workdir_rel);
        let node_dir = home.join(".anet").join("nodes").join("n_local_1");
        fs::create_dir_all(&node_dir).unwrap();
        fs::create_dir_all(&proj).unwrap();
        let cfg = serde_json::json!({
            "node_id": "n_local_1",
            "alias": "本机节点1",
            "runtime": runtime,
            "workdir": proj.to_string_lossy(),
            "token": "ntok_secret_value_1234567890",
        });
        fs::write(node_dir.join("config.json"), cfg.to_string()).unwrap();
        let verified = resolve_local_node_by_id("n_local_1", None, Some(&home)).unwrap();
        (tmp, verified)
    }

    fn setup_node_workspace(runtime: &str) -> (TempDir, VerifiedNode) {
        setup_node_workspace_at(runtime, "project")
    }

    #[test]
    fn reads_rules_redacts_secrets_and_blocks_symlink_escape() {
        let (_tmp, verified) = setup_node_workspace("claude-code-cli");
        let wd = verified.workdir.as_ref().unwrap();
        fs::write(
            wd.join("CLAUDE.md"),
            "# 规则\nAuthorization: Bearer super_secret_tok_987654\nntok_secret_value_1234567890\n",
        )
        .unwrap();

        let res = read_rules_inner(&verified);
        match res {
            LocalNodeResourceResponse::ReadRules {
                matched,
                file_name,
                exists,
                content,
                error,
            } => {
                assert!(matched && exists && error.is_none());
                assert_eq!(file_name.as_deref(), Some("CLAUDE.md"));
                assert!(!content.contains("super_secret_tok_987654"));
                assert!(!content.contains("ntok_secret_value_1234567890"));
                assert!(content.contains("[REDACTED]"));
            }
            _ => panic!("unexpected variant"),
        }

        // Symlink escape on CLAUDE.md must be rejected
        #[cfg(unix)]
        {
            let outside = _tmp.path().join("outside.txt");
            fs::write(&outside, "leaked").unwrap();
            fs::remove_file(wd.join("CLAUDE.md")).unwrap();
            std::os::unix::fs::symlink(&outside, wd.join("CLAUDE.md")).unwrap();
            match read_rules_inner(&verified) {
                LocalNodeResourceResponse::ReadRules { exists, content, error, .. } => {
                    assert!(!exists);
                    assert!(content.is_empty());
                    assert!(error.is_some());
                }
                _ => panic!("unexpected variant"),
            }
        }
    }

    #[test]
    fn lists_and_reads_skills_blocks_traversal_and_symlinks() {
        let (tmp, verified) = setup_node_workspace("codex-app-server");
        let wd = verified.workdir.as_ref().unwrap();
        let home = tmp.path().join("home");
        let good_skill = wd.join(".agents").join("skills").join("clean-ui");
        fs::create_dir_all(&good_skill).unwrap();
        fs::write(
            good_skill.join("SKILL.md"),
            "---\nname: clean-ui\ndescription: 打磨极简 UI\n---\n\n正文 api_key=sk-ant-1234567890abcdef1234\n",
        )
        .unwrap();

        #[cfg(unix)]
        {
            let outside_dir = tmp.path().join("outside-skill");
            fs::create_dir_all(&outside_dir).unwrap();
            fs::write(outside_dir.join("SKILL.md"), "should not escape").unwrap();
            std::os::unix::fs::symlink(
                &outside_dir,
                wd.join(".agents").join("skills").join("evil-link"),
            )
            .unwrap();
        }

        match list_skills_inner(&verified, Some(&home)) {
            LocalNodeResourceResponse::ListSkills { matched, skills, roots, .. } => {
                assert!(matched);
                assert_eq!(skills.len(), 1);
                assert_eq!(skills[0].name, "clean-ui");
                assert_eq!(skills[0].description, "打磨极简 UI");
                assert!(roots.iter().any(|r| r == ".agents/skills"));
            }
            _ => panic!("unexpected variant"),
        }

        match read_skill_inner(&verified, Some(&home), "clean-ui") {
            LocalNodeResourceResponse::ReadSkill { matched, skill, error } => {
                assert!(matched && error.is_none());
                let s = skill.unwrap();
                assert!(!s.content.contains("sk-ant-1234567890abcdef1234"));
                assert!(s.content.contains("[REDACTED]"));
            }
            _ => panic!("unexpected variant"),
        }

        // Reject traversal name
        match read_skill_inner(&verified, Some(&home), "../outside") {
            LocalNodeResourceResponse::ReadSkill { skill, error, .. } => {
                assert!(skill.is_none() && error.is_some());
            }
            _ => panic!("unexpected variant"),
        }
    }

    #[test]
    fn lists_and_reads_files_handles_secrets_skipped_redaction_and_symlinks() {
        let (_tmp, verified) = setup_node_workspace("antigravity-acp");
        let wd = verified.workdir.as_ref().unwrap();
        fs::create_dir_all(wd.join("src")).unwrap();
        fs::create_dir_all(wd.join("node_modules")).unwrap();
        fs::write(wd.join(".env"), "SECRET=super_secret_env_val").unwrap();
        fs::write(
            wd.join("src").join("app.ts"),
            "export const x = 'ok';\n// token=ghp_123456789012345678901234567890123456\n",
        )
        .unwrap();
        fs::write(wd.join("bin.dat"), [0u8, 1, 2, 3]).unwrap();

        #[cfg(unix)]
        {
            let outside = _tmp.path().join("outside.txt");
            fs::write(&outside, "secret-outside").unwrap();
            std::os::unix::fs::symlink(&outside, wd.join("src").join("escape.txt")).unwrap();
        }

        match list_files_inner(&verified, "") {
            LocalNodeResourceResponse::ListFiles { matched, listing, error } => {
                assert!(matched && error.is_none());
                let l = listing.unwrap();
                let nm = l.entries.iter().find(|e| e.name == "node_modules").unwrap();
                assert_eq!(nm.hidden_reason.as_deref(), Some("skipped"));
                assert_eq!(nm.no_descend, Some(true));
                let env = l.entries.iter().find(|e| e.name == ".env").unwrap();
                assert_eq!(env.hidden_reason.as_deref(), Some("secret"));
                assert!(env.size.is_none());
            }
            _ => panic!("unexpected variant"),
        }

        // Secret file returns kind=secret without reading bytes
        match read_file_inner(&verified, ".env") {
            LocalNodeResourceResponse::ReadFile { file, error, .. } => {
                assert!(error.is_none());
                let f = file.unwrap();
                assert_eq!(f.kind, "secret");
                assert!(f.content.is_none());
            }
            _ => panic!("unexpected variant"),
        }

        // Normal text file is redacted
        match read_file_inner(&verified, "src/app.ts") {
            LocalNodeResourceResponse::ReadFile { file, error, .. } => {
                assert!(error.is_none());
                let f = file.unwrap();
                assert_eq!(f.kind, "text");
                let c = f.content.unwrap();
                assert!(!c.contains("ghp_123456789012345678901234567890123456"));
                assert!(c.contains("[REDACTED]"));
            }
            _ => panic!("unexpected variant"),
        }

        // Binary file
        match read_file_inner(&verified, "bin.dat") {
            LocalNodeResourceResponse::ReadFile { file, .. } => {
                assert_eq!(file.unwrap().kind, "binary");
            }
            _ => panic!("unexpected variant"),
        }

        // Path traversal & symlink escape rejected
        match read_file_inner(&verified, "../outside.txt") {
            LocalNodeResourceResponse::ReadFile { file, error, .. } => {
                assert!(file.is_none() && error.is_some());
            }
            _ => panic!("unexpected variant"),
        }
        #[cfg(unix)]
        match read_file_inner(&verified, "src/escape.txt") {
            LocalNodeResourceResponse::ReadFile { file, error, .. } => {
                assert!(file.is_none() && error.is_some());
            }
            _ => panic!("unexpected variant"),
        }
    }

    #[test]
    fn resource_cache_isolates_accounts_and_hits_under_100ms() {
        clear_resource_cache();
        let (_tmp, verified) = setup_node_workspace("antigravity-acp");
        let wd = verified.workdir.as_ref().unwrap();
        fs::write(wd.join("AGENTS.md"), "# Agent Rules").unwrap();

        let scope_a = auth_scope_fingerprint("https://hub.a", "utok_account_a", Some("net_1"));
        let scope_b = auth_scope_fingerprint("https://hub.a", "utok_account_b", Some("net_1"));
        assert_ne!(scope_a, scope_b);

        let now = now_epoch_secs();
        let key_a = cache_key(&scope_a, "n_local_1", "rules", "");
        let key_b = cache_key(&scope_b, "n_local_1", "rules", "");
        let res_a = read_rules_inner(&verified);
        put_resource_cache(key_a.clone(), now, &res_a);

        // Account B must NEVER see Account A's cached entry
        assert!(peek_resource_cache(&key_b, now).is_none());

        // Cache hit for Account A must be well under 100ms
        let t0 = Instant::now();
        let hit = peek_resource_cache(&key_a, now);
        let elapsed_ms = t0.elapsed().as_millis();
        assert!(hit.is_some());
        assert!(elapsed_ms < 100, "cache hit took {}ms", elapsed_ms);
    }

    #[derive(Deserialize)]
    struct SecretFixtureCase {
        name: String,
        root_abs: String,
        rel_posix: String,
        secret: Option<String>,
        no_descend: Option<String>,
    }

    #[test]
    fn secret_and_no_descend_match_shared_fixtures() {
        let raw = include_str!("../../src/node-files-secret-fixtures.json");
        let cases: Vec<SecretFixtureCase> =
            serde_json::from_str(raw).expect("valid node-files-secret-fixtures.json");
        assert_eq!(cases.len(), 134, "expected 134 shared fixture cases aligned with #4096");
        for c in &cases {
            assert_eq!(
                secret_reason_for(&c.rel_posix, &c.root_abs),
                c.secret.as_deref(),
                "secret_reason_for mismatch on case={} (root={}, rel={})",
                c.name,
                c.root_abs,
                c.rel_posix
            );
            assert_eq!(
                no_descend_reason_for(&c.rel_posix, &c.root_abs),
                c.no_descend.as_deref(),
                "no_descend_reason_for mismatch on case={} (root={}, rel={})",
                c.name,
                c.root_abs,
                c.rel_posix
            );
        }
        // 精确凭据规则正例（含数据/文本扩展名词段完整匹配与 .anet/local-attachments/<date>/<uuid>_<orig> 剥离前缀复检）
        for blocked in [
            ".env",
            "secrets.env",
            "secrets.yaml",
            "app.secret",
            "prod.secrets",
            "token.json",
            "tokens.json",
            "api_token.json",
            "token.txt",
            "db_password.txt",
            "user_passwd.csv",
            "service-api-key.yaml",
            "apikey.toml",
            ".token",
            "api.token",
            ".pypirc",
            ".pgpass",
            "passwd",
            "credentials",
            "credentials.json",
            "id_ed25519",
            "certs/store.jks",
            "certs/app.keystore",
            ".anet/local-attachments/20261208/0123456789abcdef0123456789abcdef_token.json",
            ".anet/local-attachments/20261208/0123456789abcdef0123456789abcdef_api_token.json",
            ".anet/local-attachments/20261208/0123456789abcdef0123456789abcdef_db_password.txt",
            ".anet/local-attachments/20261208/0123456789abcdef0123456789abcdef_user_passwd.csv",
            ".anet/local-attachments/20261208/0123456789abcdef0123456789abcdef_secrets.yaml",
            ".anet/local-attachments/20261208/0123456789abcdef0123456789abcdef_.env",
        ] {
            assert_eq!(
                secret_reason_for(blocked, "/work/proj"),
                Some("secret"),
                "expected exact secret rule to block {blocked}"
            );
        }
        // 反例：绝不误杀正常源码、测试与安全模板文件（含 .anet/local-attachments/ 暂存路径）
        for allowed in [
            "tokenizer.json",
            "src/TokenService.ts",
            "src/password-reset.tsx",
            "src/credentials.test.ts",
            "src/secrets.test.ts",
            "docs/secret-guide.md",
            "src/my-tokens-demo.ts",
            ".env.example",
            ".env.sample",
            ".env.template",
            ".anet/local-attachments/20261208/0123456789abcdef0123456789abcdef_tokenizer.json",
            ".anet/local-attachments/20261208/0123456789abcdef0123456789abcdef_TokenService.ts",
            ".anet/local-attachments/20261208/0123456789abcdef0123456789abcdef_password-reset.tsx",
            ".anet/local-attachments/20261208/0123456789abcdef0123456789abcdef_credentials.test.ts",
            ".anet/local-attachments/20261208/0123456789abcdef0123456789abcdef_secrets.test.ts",
            ".anet/local-attachments/20261208/0123456789abcdef0123456789abcdef_.env.example",
        ] {
            assert_eq!(
                secret_reason_for(allowed, "/work/proj"),
                None,
                "expected normal source/template file to be allowed: {allowed}"
            );
        }
    }

    #[test]
    fn blocks_secret_dirs_anet_config_and_no_descend_on_fs() {
        // 1) workdir = home 目录：拦截 .ssh/.aws/.git/.claude、id_*、credentials*、.git-credentials、.anet/**/config.json*、node_modules
        let (_tmp1, home_verified) = setup_node_workspace_at("antigravity-acp", "fake_home");
        let wd = home_verified.workdir.as_ref().unwrap();
        fs::create_dir_all(wd.join(".ssh")).unwrap();
        fs::create_dir_all(wd.join(".aws")).unwrap();
        fs::create_dir_all(wd.join(".git")).unwrap();
        fs::create_dir_all(wd.join(".claude")).unwrap();
        fs::create_dir_all(wd.join("node_modules").join("pkg")).unwrap();
        fs::create_dir_all(wd.join(".anet").join("nodes").join("foo")).unwrap();

        fs::write(wd.join(".ssh").join("config"), "Host prod\nIdentityFile ~/.ssh/id_deploy").unwrap();
        fs::write(wd.join(".aws").join("config"), "[default]\nregion=us-east-1").unwrap();
        fs::write(wd.join(".git").join("config"), "[remote \"origin\"]\nurl = https://tok@host/r").unwrap();
        fs::write(wd.join("id_deploy"), "PRIVATE KEY MATERIAL").unwrap();
        fs::write(wd.join("credentials.json"), "{\"client_secret\":\"xyz\"}").unwrap();
        fs::write(wd.join(".git-credentials"), "https://user:pass@github.com").unwrap();
        fs::write(wd.join("node_modules").join("pkg").join("index.js"), "module.exports = 1;").unwrap();
        fs::write(wd.join(".anet").join("nodes").join("foo").join("config.json"), "{\"token\":\"ntok_raw\"}").unwrap();
        fs::write(wd.join(".anet").join("nodes").join("foo").join("config.json.bak"), "{\"token\":\"ntok_bak\"}").unwrap();
        fs::write(wd.join(".anet").join("nodes").join("foo").join("AGENTS.md"), "# Node Rules").unwrap();
        fs::write(wd.join("config.json"), "{\"theme\":\"light\"}").unwrap();

        // 根目录列举：敏感目录标 secret+no_descend，node_modules 标 skipped+no_descend，敏感文件不泄露 size
        match list_files_inner(&home_verified, "") {
            LocalNodeResourceResponse::ListFiles { matched, listing, error } => {
                assert!(matched && error.is_none());
                let l = listing.unwrap();
                for dir in [".ssh", ".aws", ".git", ".claude"] {
                    let e = l.entries.iter().find(|x| x.name == dir).expect(dir);
                    assert_eq!(e.hidden_reason.as_deref(), Some("secret"), "{dir}");
                    assert_eq!(e.no_descend, Some(true), "{dir}");
                }
                let nm = l.entries.iter().find(|x| x.name == "node_modules").unwrap();
                assert_eq!(nm.hidden_reason.as_deref(), Some("skipped"));
                assert_eq!(nm.no_descend, Some(true));
                for sf in ["id_deploy", "credentials.json", ".git-credentials"] {
                    let e = l.entries.iter().find(|x| x.name == sf).expect(sf);
                    assert_eq!(e.hidden_reason.as_deref(), Some("secret"), "{sf}");
                    assert!(e.size.is_none(), "secret file {sf} must not expose size");
                }
            }
            _ => panic!("unexpected variant"),
        }

        // 禁止进入敏感目录与 node_modules
        for blocked_dir in [".ssh", ".aws", ".git", ".claude", "node_modules"] {
            match list_files_inner(&home_verified, blocked_dir) {
                LocalNodeResourceResponse::ListFiles { listing, error, .. } => {
                    assert!(listing.is_none() && error.is_some(), "must refuse list_files({blocked_dir})");
                }
                _ => panic!("unexpected variant"),
            }
        }

        // 敏感文件与敏感目录下文件直接返回 kind="secret"，不回内容/大小/mtime
        for secret_file in [
            ".ssh/config",
            ".aws/config",
            ".git/config",
            "id_deploy",
            "credentials.json",
            ".git-credentials",
            ".anet/nodes/foo/config.json",
            ".anet/nodes/foo/config.json.bak",
        ] {
            match read_file_inner(&home_verified, secret_file) {
                LocalNodeResourceResponse::ReadFile { file, error, .. } => {
                    assert!(error.is_none(), "expected secret payload for {secret_file}");
                    let f = file.expect(secret_file);
                    assert_eq!(f.kind, "secret", "{secret_file}");
                    assert_eq!(f.hidden_reason.as_deref(), Some("secret"), "{secret_file}");
                    assert!(f.content.is_none() && f.size.is_none() && f.mtime.is_none(), "{secret_file}");
                }
                _ => panic!("unexpected variant"),
            }
        }

        // node_modules 内文件拒绝读取
        match read_file_inner(&home_verified, "node_modules/pkg/index.js") {
            LocalNodeResourceResponse::ReadFile { file, error, .. } => {
                assert!(file.is_none() && error.is_some());
            }
            _ => panic!("unexpected variant"),
        }

        // 正常文件（非 .anet 下的 config.json、.anet 下非 config.json 的 AGENTS.md）仍可正常读取
        for ok_file in ["config.json", ".anet/nodes/foo/AGENTS.md"] {
            match read_file_inner(&home_verified, ok_file) {
                LocalNodeResourceResponse::ReadFile { file, error, .. } => {
                    assert!(error.is_none(), "expected ok for {ok_file}");
                    assert_eq!(file.unwrap().kind, "text", "{ok_file}");
                }
                _ => panic!("unexpected variant"),
            }
        }

        // 2) workdir 本身位于 .anet/nodes/foo 下：读 rel="config.json" 必须直接返 kind="secret"
        let (_tmp2, anet_verified) = setup_node_workspace_at("antigravity-acp", "root/.anet/nodes/foo");
        let anet_wd = anet_verified.workdir.as_ref().unwrap();
        fs::write(anet_wd.join("config.json"), "{\"token\":\"ntok_in_root\"}").unwrap();
        fs::write(anet_wd.join("config.json.bak"), "{\"token\":\"ntok_in_root_bak\"}").unwrap();
        for rel in ["config.json", "config.json.bak"] {
            match read_file_inner(&anet_verified, rel) {
                LocalNodeResourceResponse::ReadFile { file, error, .. } => {
                    assert!(error.is_none());
                    let f = file.unwrap();
                    assert_eq!(f.kind, "secret");
                    assert_eq!(f.hidden_reason.as_deref(), Some("secret"));
                    assert!(f.content.is_none() && f.size.is_none());
                }
                _ => panic!("unexpected variant"),
            }
        }

        // 3) workdir 本身位于 .claude 下：列根目录与读文件全部拦截
        let (_tmp3, claude_verified) = setup_node_workspace_at("claude-code-cli", "home/.claude");
        let claude_wd = claude_verified.workdir.as_ref().unwrap();
        fs::write(claude_wd.join("notes.md"), "private session notes").unwrap();
        match list_files_inner(&claude_verified, "") {
            LocalNodeResourceResponse::ListFiles { listing, error, .. } => {
                assert!(listing.is_none() && error.is_some());
            }
            _ => panic!("unexpected variant"),
        }
        match read_file_inner(&claude_verified, "notes.md") {
            LocalNodeResourceResponse::ReadFile { file, error, .. } => {
                assert!(error.is_none());
                let f = file.unwrap();
                assert_eq!(f.kind, "secret");
                assert_eq!(f.hidden_reason.as_deref(), Some("secret"));
                assert!(f.content.is_none());
            }
            _ => panic!("unexpected variant"),
        }
    }

    #[test]
    fn strip_windows_verbatim_prefix_handles_drive_and_unix_paths() {
        assert_eq!(
            strip_windows_verbatim_prefix(Path::new(r"\\?\F:\anet_tmwork\README.md")),
            PathBuf::from(r"F:\anet_tmwork\README.md")
        );
        assert_eq!(
            strip_windows_verbatim_prefix(Path::new(r"F:\anet_tmwork\README.md")),
            PathBuf::from(r"F:\anet_tmwork\README.md")
        );
        assert_eq!(
            strip_windows_verbatim_prefix(Path::new("/tmp/project/README.md")),
            PathBuf::from("/tmp/project/README.md")
        );
    }

    #[test]
    fn sanitize_attachment_filename_strips_paths_and_reserved_names() {
        assert_eq!(sanitize_attachment_filename("../../evil/README.md"), "README.md");
        assert_eq!(sanitize_attachment_filename(r"C:\Users\bob\demo:1*2?.png"), "demo_1_2_.png");
        assert_eq!(sanitize_attachment_filename("CON.txt"), "_CON.txt");
        assert_eq!(sanitize_attachment_filename("..."), "attachment.bin");
        let long_name = format!("{}.pdf", "a".repeat(150));
        let safe = sanitize_attachment_filename(&long_name);
        assert!(safe.ends_with(".pdf"));
        assert!(safe.chars().count() <= 96);
    }

    #[test]
    fn stage_local_attachment_single_and_chunked_work_with_security_guards() {
        let (_tmp, verified) = setup_node_workspace_at("antigravity-acp", "project_6012");
        let wd = verified.workdir.as_ref().unwrap().clone();

        // 1) 单次 base64 直落盘 + 0600 权限 + SHA256
        let payload = b"hello local attachment 6012!";
        let req1 = StageLocalAttachmentRequest {
            node_id: "n_local_1".to_owned(),
            server_url: "https://hub.example.com".to_owned(),
            token: "utok_1".to_owned(),
            network_id: Some("net_1".to_owned()),
            file_name: "notes/README.md".to_owned(),
            mime: Some("text/markdown".to_owned()),
            bytes_base64: Some(base64::engine::general_purpose::STANDARD.encode(payload)),
            stage_session_id: None,
            chunk_base64: None,
            finish: None,
        };
        let res1 = stage_local_attachment_inner(&verified, "scope_1", "n_local_1", &req1);
        assert!(res1.matched && res1.ok, "{res1:?}");
        let rel1 = res1.local_rel_path.clone().unwrap();
        assert!(rel1.starts_with(".anet/local-attachments/"));
        assert!(rel1.ends_with("_README.md"));
        assert_eq!(res1.size, Some(payload.len() as u64));
        assert_eq!(res1.sha256.as_ref().map(|s| s.len()), Some(64));
        let staged_abs = wd.join(rel1.replace('/', std::path::MAIN_SEPARATOR_STR));
        assert_eq!(fs::read(&staged_abs).unwrap(), payload);
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            let mode = fs::metadata(&staged_abs).unwrap().permissions().mode() & 0o777;
            assert_eq!(mode, 0o600);
        }

        // 2) 通过 read_local_node_binary 回读刚才落盘的文件
        let bin1 = read_local_node_binary_inner(&verified, &rel1, None);
        assert!(bin1.matched && bin1.ok && bin1.exists, "{bin1:?}");
        let decoded = base64::engine::general_purpose::STANDARD
            .decode(bin1.bytes_base64.unwrap().as_bytes())
            .unwrap();
        assert_eq!(decoded, payload);

        // 3) 分片流式落盘（模拟大文件分片）
        let part_a = b"chunk-one-";
        let part_b = b"chunk-two-end";
        let req_c1 = StageLocalAttachmentRequest {
            node_id: "n_local_1".to_owned(),
            server_url: "https://hub.example.com".to_owned(),
            token: "utok_1".to_owned(),
            network_id: Some("net_1".to_owned()),
            file_name: "big_video.mp4".to_owned(),
            mime: Some("video/mp4".to_owned()),
            bytes_base64: None,
            stage_session_id: Some("sess_chunk_1".to_owned()),
            chunk_base64: Some(base64::engine::general_purpose::STANDARD.encode(part_a)),
            finish: Some(false),
        };
        let r_c1 = stage_local_attachment_inner(&verified, "scope_1", "n_local_1", &req_c1);
        assert!(r_c1.matched && r_c1.ok && r_c1.local_rel_path.is_none());
        let req_c2 = StageLocalAttachmentRequest {
            chunk_base64: Some(base64::engine::general_purpose::STANDARD.encode(part_b)),
            finish: Some(true),
            ..req_c1
        };
        let r_c2 = stage_local_attachment_inner(&verified, "scope_1", "n_local_1", &req_c2);
        assert!(r_c2.matched && r_c2.ok, "{r_c2:?}");
        let rel_c = r_c2.local_rel_path.unwrap();
        assert_eq!(
            fs::read(wd.join(rel_c.replace('/', std::path::MAIN_SEPARATOR_STR))).unwrap(),
            b"chunk-one-chunk-two-end"
        );

        // 4) 安全拦截：敏感凭据文件名、路径逃逸、不存在文件与软链
        let req_secret = StageLocalAttachmentRequest {
            file_name: ".env.production".to_owned(),
            bytes_base64: Some(base64::engine::general_purpose::STANDARD.encode(b"SECRET=1")),
            stage_session_id: None,
            chunk_base64: None,
            finish: None,
            ..req1
        };
        let r_secret = stage_local_attachment_inner(&verified, "scope_1", "n_local_1", &req_secret);
        assert!(!r_secret.ok && r_secret.error.is_some());

        let bad_escape = read_local_node_binary_inner(&verified, "../outside.txt", None);
        assert!(!bad_escape.ok);
        let missing = read_local_node_binary_inner(&verified, "does-not-exist.png", None);
        assert!(missing.matched && !missing.ok && !missing.exists);
        fs::write(wd.join(".env"), "API_KEY=123").unwrap();
        let secret_read = read_local_node_binary_inner(&verified, ".env", None);
        assert!(secret_read.matched && !secret_read.ok && secret_read.bytes_base64.is_none());
        assert!(resolve_authorized_local_file(&verified, ".env", false).is_err());

        #[cfg(unix)]
        {
            let outside = _tmp.path().join("outside_secret.txt");
            fs::write(&outside, "outside").unwrap();
            std::os::unix::fs::symlink(&outside, wd.join("link.txt")).unwrap();
            let sym_read = read_local_node_binary_inner(&verified, "link.txt", None);
            assert!(!sym_read.ok && sym_read.bytes_base64.is_none());
        }
    }

    #[test]
    fn open_local_node_file_blocks_executables_scripts_app_bundles_and_exec_bits() {
        let (_tmp, verified) = setup_node_workspace_at("antigravity-acp", "project_open_guard");
        let wd = verified.workdir.as_ref().unwrap().clone();

        // 1) 普通安全文档允许直接打开
        fs::write(wd.join("README.md"), "# hello").unwrap();
        fs::write(wd.join("report.pdf"), b"%PDF-1.4").unwrap();
        assert!(validate_open_local_file_target(&verified, "README.md").is_ok());
        assert!(validate_open_local_file_target(&verified, "report.pdf").is_ok());

        // 2) macOS / Windows / Linux 可执行与脚本扩展名（大小写不敏感）一律拦截
        for danger in [
            "run.command",
            "INSTALLER.EXE",
            "script.bat",
            "payload.ps1",
            "shortcut.lnk",
            "macro.scpt",
            "tool.jar",
            "init.sh",
            "launcher.desktop",
        ] {
            fs::write(wd.join(danger), b"echo danger").unwrap();
            let err = validate_open_local_file_target(&verified, danger)
                .expect_err(&format!("expected {danger} to be blocked"));
            assert_eq!(err.0, "blocked_executable", "{danger}");
            assert_eq!(err.1, OPEN_BLOCKED_SAFETY_MSG, "{danger}");
        }

        // 3) `.app` 目录及包内文件一律拦截
        fs::create_dir_all(wd.join("Evil.app").join("Contents").join("MacOS")).unwrap();
        fs::write(wd.join("Evil.app").join("Contents").join("MacOS").join("bin"), b"fake").unwrap();
        let app_dir_err = validate_open_local_file_target(&verified, "Evil.app")
            .expect_err("expected .app dir to be blocked");
        assert_eq!(app_dir_err.0, "blocked_executable");
        assert_eq!(app_dir_err.1, OPEN_BLOCKED_SAFETY_MSG);
        let app_inner_err = validate_open_local_file_target(&verified, "Evil.app/Contents/MacOS/bin")
            .expect_err("expected file inside .app bundle to be blocked");
        assert_eq!(app_inner_err.0, "blocked_executable");

        // 4) Unix 上无扩展名但带执行位的文件必须被拦截
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            let exec_file = wd.join("runme_no_ext");
            fs::write(&exec_file, b"#!/bin/sh\necho hi\n").unwrap();
            fs::set_permissions(&exec_file, fs::Permissions::from_mode(0o755)).unwrap();
            let err = validate_open_local_file_target(&verified, "runme_no_ext")
                .expect_err("expected extensionless executable file to be blocked");
            assert_eq!(err.0, "blocked_executable");
            assert_eq!(err.1, OPEN_BLOCKED_SAFETY_MSG);
        }
    }

    #[test]
    fn unc_paths_and_unix_hardlinks_are_rejected() {
        // 1) //server 与 \\server（含 \\?\UNC\... 与带前导空白）以及 ASCII 控制字符 [\x00-\x1f\x7f] 一律拦截
        assert!(normalize_rel_path("//server/share/a.txt").is_none());
        assert!(normalize_rel_path("  //server/share/a.txt").is_none());
        assert!(normalize_rel_path(r"\\server\share\a.txt").is_none());
        assert!(normalize_rel_path("docs/a\nb.txt").is_none());
        assert!(normalize_rel_path("docs/a\rb.txt").is_none());
        assert!(normalize_rel_path("docs/a\tb.txt").is_none());
        assert!(normalize_rel_path("docs/a\x1fb.txt").is_none());
        assert!(normalize_rel_path("docs/a\x7fb.txt").is_none());
        assert!(is_unc_path(Path::new("//server/share/a.txt")));
        assert!(is_unc_path(Path::new(r"\\server\share\a.txt")));
        assert!(is_unc_path(Path::new(r"\\?\UNC\server\share\a.txt")));
        assert!(!is_unc_path(Path::new(r"\\?\F:\anet_tmwork\README.md")));
        assert!(!is_unc_path(Path::new("/home/alice/project/README.md")));

        // 2) Unix 与 Windows 平台均拦截硬链接（nlink > 1）：read / open / reveal / stage temp
        #[cfg(any(unix, windows))]
        {
            let (_tmp, verified) = setup_node_workspace_at("antigravity-acp", "project_hardlink_guard");
            let wd = verified.workdir.as_ref().unwrap().clone();
            let outside = _tmp.path().join("outside_hardlink_source.txt");
            fs::write(&outside, "secret-outside-hardlink").unwrap();
            let linked = wd.join("hardlinked.txt");
            fs::hard_link(&outside, &linked).unwrap();

            let read_res = read_local_node_binary_inner(&verified, "hardlinked.txt", None);
            assert!(read_res.matched && !read_res.ok && read_res.bytes_base64.is_none());
            assert!(validate_open_local_file_target(&verified, "hardlinked.txt").is_err());
            assert!(resolve_authorized_local_file(&verified, "hardlinked.txt", true).is_err());
            assert!(!verify_staged_temp_file_safe(&linked));

            let normal = wd.join("normal_single_link.txt");
            fs::write(&normal, "safe").unwrap();
            assert!(verify_staged_temp_file_safe(&normal));
        }
    }

    #[test]
    fn read_local_node_reply_attachments_validates_schema_node_id_secrets_and_links() {
        let (_tmp, verified) = setup_node_workspace_at("antigravity-acp", "project_reply_index");
        let wd = verified.workdir.as_ref().unwrap().clone();

        // 1) 索引尚未建立时静默返回 ok=true、tasks 为空
        let empty = read_local_node_reply_attachments_inner(&verified, "n_local_1", None);
        assert!(empty.matched && empty.ok && empty.tasks.is_empty());

        // 2) 合法索引 + 过滤非法条目（错 node_id、..、控制字符、.env 凭据）
        let idx_dir = wd.join(".anet").join(LOCAL_ATTACHMENTS_DIR);
        fs::create_dir_all(&idx_dir).unwrap();
        let idx_path = idx_dir.join(LOCAL_REPLY_INDEX_FILENAME);
        let payload = serde_json::json!({
            "version": 1,
            "node_id": "n_local_1",
            "tasks": {
                "t_1": {
                    "updated_at": "2026-12-08T08:00:00Z",
                    "attachments": [
                        {
                            "type": "file",
                            "file_id": "f_real_hub_1234",
                            "name": "report.pdf",
                            "mime": "application/pdf",
                            "size": 4096,
                            "local_rel_path": "outputs/report.pdf",
                            "local_node_id": "n_local_1",
                            "local_only": false
                        },
                        {
                            "type": "file",
                            "name": "big.bin",
                            "mime": "application/octet-stream",
                            "size": 31457280,
                            "local_rel_path": "outputs/big.bin",
                            "local_node_id": "n_local_1",
                            "local_only": true
                        },
                        {
                            "type": "file",
                            "name": "wrong_node.png",
                            "local_rel_path": "outputs/wrong.png",
                            "local_node_id": "n_other",
                            "local_only": true
                        },
                        {
                            "type": "file",
                            "name": "escape.txt",
                            "local_rel_path": "../secret.txt",
                            "local_node_id": "n_local_1",
                            "local_only": true
                        },
                        {
                            "type": "file",
                            "name": "ctrl.txt",
                            "local_rel_path": "outputs/bad\nname.txt",
                            "local_node_id": "n_local_1",
                            "local_only": true
                        },
                        {
                            "type": "file",
                            "name": ".env",
                            "local_rel_path": ".env",
                            "local_node_id": "n_local_1",
                            "local_only": true
                        }
                    ]
                },
                "t_2": {
                    "updated_at": "2026-12-08T08:01:00Z",
                    "attachments": [
                        {
                            "type": "file",
                            "name": "chart.png",
                            "mime": "image/png",
                            "size": 1024,
                            "local_rel_path": "outputs/chart.png",
                            "local_node_id": "n_local_1",
                            "local_only": true
                        }
                    ]
                }
            }
        });
        fs::write(&idx_path, serde_json::to_vec(&payload).unwrap()).unwrap();

        let res_all = read_local_node_reply_attachments_inner(&verified, "n_local_1", None);
        assert!(res_all.matched && res_all.ok);
        assert_eq!(res_all.tasks.len(), 2);
        let t1 = res_all.tasks.get("t_1").unwrap();
        assert_eq!(t1.len(), 2);
        assert_eq!(t1[0].file_id.as_deref(), Some("f_real_hub_1234"));
        assert_eq!(t1[0].local_rel_path, "outputs/report.pdf");
        assert_eq!(t1[1].file_id, None);
        assert!(t1[1].local_only);

        // 按 task_ids 过滤
        let only_t2 = vec!["t_2".to_owned()];
        let res_filtered = read_local_node_reply_attachments_inner(&verified, "n_local_1", Some(&only_t2));
        assert!(res_filtered.matched && res_filtered.ok);
        assert_eq!(res_filtered.tasks.len(), 1);
        assert!(res_filtered.tasks.contains_key("t_2"));

        // 顶层 node_id 不匹配 → 拒绝
        let mismatch = read_local_node_reply_attachments_inner(&verified, "n_other", None);
        assert!(mismatch.matched && !mismatch.ok && mismatch.tasks.is_empty());

        // 超过 512 KiB → 拒绝
        let huge = vec![b' '; (MAX_LOCAL_REPLY_INDEX_BYTES as usize) + 64];
        fs::write(&idx_path, &huge).unwrap();
        let res_huge = read_local_node_reply_attachments_inner(&verified, "n_local_1", None);
        assert!(res_huge.matched && !res_huge.ok);

        // 硬链接（Unix + Windows）→ 拒绝
        #[cfg(any(unix, windows))]
        {
            let outside_idx = _tmp.path().join("outside_reply_index.json");
            fs::write(&outside_idx, serde_json::to_vec(&payload).unwrap()).unwrap();
            fs::remove_file(&idx_path).unwrap();
            fs::hard_link(&outside_idx, &idx_path).unwrap();
            let res_hl = read_local_node_reply_attachments_inner(&verified, "n_local_1", None);
            assert!(res_hl.matched && !res_hl.ok && res_hl.tasks.is_empty());
        }

        // 软链（Unix）→ 拒绝
        #[cfg(unix)]
        {
            let outside_idx = _tmp.path().join("outside_symlink_index.json");
            fs::write(&outside_idx, serde_json::to_vec(&payload).unwrap()).unwrap();
            let _ = fs::remove_file(&idx_path);
            std::os::unix::fs::symlink(&outside_idx, &idx_path).unwrap();
            let res_sym = read_local_node_reply_attachments_inner(&verified, "n_local_1", None);
            assert!(res_sym.matched && !res_sym.ok && res_sym.tasks.is_empty());
        }
    }
}
