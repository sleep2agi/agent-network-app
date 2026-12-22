//! Desktop live-call visual collaboration native screen/window enumeration & keyframe capture (#6638).
//!
//! Design goals:
//! - Zero additional Cargo dependencies (keeps `--locked` CI & cross-platform builds fast and reliable).
//! - Strict input validation: source IDs are parsed into numeric display/window handles before any OS call.
//! - Hard size & dimension bounds: width <= 1440px, encoded bytes <= 120 KiB (aligned with Hub #4460).
//! - Zero disk residue: RAII `TempFileGuard` always removes temporary capture files on drop.
//! - Privacy-first: no background polling; frames are captured strictly on explicit user-initiated requests.

use base64::Engine as _;
use serde::{Deserialize, Serialize};
use std::fs;
use std::path::{Path, PathBuf};
use std::process::Command;
use std::time::{SystemTime, UNIX_EPOCH};

pub const DEFAULT_MAX_WIDTH: u32 = 1440;
pub const MIN_MAX_WIDTH: u32 = 320;
pub const HARD_MAX_WIDTH: u32 = 1440;

pub const DEFAULT_MAX_BYTES: usize = 90 * 1024;
pub const MIN_MAX_BYTES: usize = 16 * 1024;
pub const HARD_MAX_BYTES: usize = 120 * 1024;

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct VisionSource {
    pub id: String,
    pub kind: String,
    pub title: String,
    pub app_name: Option<String>,
    pub width: Option<u32>,
    pub height: Option<u32>,
    pub is_primary: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct VisionSourceList {
    pub supported: bool,
    pub permission: String,
    pub sources: Vec<VisionSource>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct VisionFramePayload {
    pub mime: String,
    pub data_base64: String,
    pub source: String,
    pub width: u32,
    pub height: u32,
    pub bytes: usize,
    pub captured_at: u64,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum ParsedSourceId {
    Screen(u32),
    Window(u64),
}

impl ParsedSourceId {
    pub fn source_kind(self) -> &'static str {
        match self {
            ParsedSourceId::Screen(_) => "screen",
            ParsedSourceId::Window(_) => "window",
        }
    }
}

/// Strictly parse `"screen:<1..=16>"` or `"window:<1..>"` into numeric handles.
/// Rejects arbitrary strings, whitespace, negative values, or shell metacharacters.
pub fn parse_source_id(raw: &str) -> Result<ParsedSourceId, String> {
    let trimmed = raw.trim();
    if let Some(rest) = trimmed.strip_prefix("screen:") {
        if rest.is_empty() || !rest.bytes().all(|b| b.is_ascii_digit()) {
            return Err("invalid_source_id: screen index must be digits".into());
        }
        let idx: u32 = rest
            .parse()
            .map_err(|_| "invalid_source_id: screen index out of range".to_string())?;
        if idx == 0 || idx > 16 {
            return Err("invalid_source_id: screen index must be 1..=16".into());
        }
        return Ok(ParsedSourceId::Screen(idx));
    }
    if let Some(rest) = trimmed.strip_prefix("window:") {
        if rest.is_empty() || !rest.bytes().all(|b| b.is_ascii_digit()) {
            return Err("invalid_source_id: window id must be digits".into());
        }
        let wid: u64 = rest
            .parse()
            .map_err(|_| "invalid_source_id: window id out of range".to_string())?;
        if wid == 0 {
            return Err("invalid_source_id: window id must be positive".into());
        }
        return Ok(ParsedSourceId::Window(wid));
    }
    Err("invalid_source_id: expected screen:<n> or window:<id>".into())
}

pub fn clamp_capture_limits(max_width: Option<u32>, max_bytes: Option<usize>) -> (u32, usize) {
    let w = max_width
        .unwrap_or(DEFAULT_MAX_WIDTH)
        .clamp(MIN_MAX_WIDTH, HARD_MAX_WIDTH);
    let b = max_bytes
        .unwrap_or(DEFAULT_MAX_BYTES)
        .clamp(MIN_MAX_BYTES, HARD_MAX_BYTES);
    (w, b)
}

pub fn compute_scaled_dimensions(width: u32, height: u32, max_width: u32) -> (u32, u32) {
    if width == 0 || height == 0 {
        return (0, 0);
    }
    if width <= max_width {
        return (width, height);
    }
    let scaled_h = ((u64::from(height) * u64::from(max_width)) + (u64::from(width) / 2))
        / u64::from(width);
    (max_width, (scaled_h as u32).max(1))
}

pub fn detect_image_mime(bytes: &[u8]) -> Option<&'static str> {
    if bytes.len() >= 3 && bytes[0] == 0xFF && bytes[1] == 0xD8 && bytes[2] == 0xFF {
        return Some("image/jpeg");
    }
    if bytes.len() >= 12 && &bytes[0..4] == b"RIFF" && &bytes[8..12] == b"WEBP" {
        return Some("image/webp");
    }
    if bytes.len() >= 8 && &bytes[0..8] == b"\x89PNG\r\n\x1a\n" {
        return Some("image/png");
    }
    None
}

fn now_epoch_ms() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_millis() as u64)
        .unwrap_or(0)
}

struct TempFileGuard {
    path: PathBuf,
}

impl TempFileGuard {
    fn new(ext: &str) -> Result<Self, String> {
        let dir = std::env::temp_dir();
        let name = format!(
            "anet-vision-{}-{}.{}",
            std::process::id(),
            uuid::Uuid::new_v4(),
            ext
        );
        let path = dir.join(name);
        // Pre-create with 0600 on Unix so no other local user can read transient frames.
        let file = fs::OpenOptions::new()
            .write(true)
            .create_new(true)
            .open(&path)
            .map_err(|e| format!("capture_temp_failed: {e}"))?;
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            let _ = file.set_permissions(fs::Permissions::from_mode(0o600));
        }
        drop(file);
        Ok(Self { path })
    }

    fn path(&self) -> &Path {
        &self.path
    }
}

impl Drop for TempFileGuard {
    fn drop(&mut self) {
        let _ = fs::remove_file(&self.path);
    }
}

#[allow(dead_code)]
fn sanitize_label(raw: &str, max_chars: usize) -> String {
    let cleaned: String = raw
        .chars()
        .map(|c| if c.is_control() { ' ' } else { c })
        .collect();
    let collapsed = cleaned.split_whitespace().collect::<Vec<_>>().join(" ");
    if collapsed.chars().count() <= max_chars {
        collapsed
    } else {
        let prefix: String = collapsed.chars().take(max_chars.saturating_sub(1)).collect();
        format!("{prefix}…")
    }
}

#[derive(Debug, Deserialize)]
#[allow(dead_code)]
struct RawOsSourcePayload {
    permission: Option<String>,
    screens: Option<Vec<RawScreenEntry>>,
    windows: Option<Vec<RawWindowEntry>>,
}

#[derive(Debug, Deserialize)]
#[allow(dead_code)]
struct RawScreenEntry {
    index: u32,
    title: Option<String>,
    width: Option<u32>,
    height: Option<u32>,
    is_primary: Option<bool>,
}

#[derive(Debug, Deserialize)]
#[allow(dead_code)]
struct RawWindowEntry {
    id: u64,
    title: Option<String>,
    app_name: Option<String>,
    width: Option<u32>,
    height: Option<u32>,
}

/// Normalize OS screen/window JSON output (used by both macOS JXA and Windows PowerShell backends).
#[allow(dead_code)]
pub fn parse_os_sources_json(json_text: &str) -> Result<VisionSourceList, String> {
    let parsed: RawOsSourcePayload =
        serde_json::from_str(json_text.trim()).map_err(|e| format!("invalid_sources_json: {e}"))?;
    let mut sources = Vec::new();
    if let Some(screens) = parsed.screens {
        for (pos, scr) in screens.into_iter().enumerate() {
            let idx = if scr.index == 0 { (pos + 1) as u32 } else { scr.index };
            if idx > 16 {
                continue;
            }
            let title = scr
                .title
                .map(|t| sanitize_label(&t, 64))
                .filter(|t| !t.is_empty())
                .unwrap_or_else(|| format!("Display {idx}"));
            sources.push(VisionSource {
                id: format!("screen:{idx}"),
                kind: "screen".into(),
                title,
                app_name: None,
                width: scr.width.filter(|&w| w > 0),
                height: scr.height.filter(|&h| h > 0),
                is_primary: scr.is_primary.unwrap_or(idx == 1),
            });
        }
    }
    if let Some(windows) = parsed.windows {
        for win in windows {
            if win.id == 0 {
                continue;
            }
            if win.width.unwrap_or(0) < 120 || win.height.unwrap_or(0) < 80 {
                continue;
            }
            let app = win
                .app_name
                .map(|a| sanitize_label(&a, 48))
                .filter(|a| !a.is_empty());
            let title = win
                .title
                .map(|t| sanitize_label(&t, 80))
                .filter(|t| !t.is_empty())
                .or_else(|| app.clone())
                .unwrap_or_default();
            if title.is_empty() {
                continue;
            }
            sources.push(VisionSource {
                id: format!("window:{}", win.id),
                kind: "window".into(),
                title,
                app_name: app,
                width: win.width,
                height: win.height,
                is_primary: false,
            });
            if sources.len() >= 48 {
                break;
            }
        }
    }
    let permission = match parsed.permission.as_deref() {
        Some("granted") => "granted",
        Some("denied") => "denied",
        Some("prompt") => "prompt",
        _ => "unknown",
    }
    .to_string();
    Ok(VisionSourceList {
        supported: true,
        permission,
        sources,
    })
}

/// Parse `xrandr --listmonitors` text on Linux into screen sources.
#[allow(dead_code)]
pub fn parse_xrandr_monitors(text: &str) -> Vec<VisionSource> {
    let mut out = Vec::new();
    for line in text.lines() {
        let trimmed = line.trim();
        let Some((idx_part, rest)) = trimmed.split_once(':') else {
            continue;
        };
        if idx_part.is_empty() || !idx_part.bytes().all(|b| b.is_ascii_digit()) {
            continue;
        }
        let tokens: Vec<&str> = rest.split_whitespace().collect();
        if tokens.len() < 3 {
            continue;
        }
        let is_primary = tokens[0].contains('*');
        let geom = tokens[1];
        let name = tokens.last().copied().unwrap_or("Display");
        let (width, height) = parse_xrandr_geom(geom);
        let display_num = (out.len() + 1) as u32;
        if display_num > 16 {
            break;
        }
        out.push(VisionSource {
            id: format!("screen:{display_num}"),
            kind: "screen".into(),
            title: sanitize_label(name, 48),
            app_name: None,
            width,
            height,
            is_primary,
        });
    }
    out
}

#[allow(dead_code)]
fn parse_xrandr_geom(geom: &str) -> (Option<u32>, Option<u32>) {
    // Format: 1920/527x1080/296+0+0
    let Some((w_part, after_x)) = geom.split_once('x') else {
        return (None, None);
    };
    let w_str = w_part.split('/').next().unwrap_or("");
    let h_str = after_x
        .split(['/', '+', '-'])
        .next()
        .unwrap_or("");
    let w = w_str.parse::<u32>().ok().filter(|&v| v > 0);
    let h = h_str.parse::<u32>().ok().filter(|&v| v > 0);
    (w, h)
}

fn finalize_frame(
    bytes: Vec<u8>,
    source: ParsedSourceId,
    width: u32,
    height: u32,
    max_bytes: usize,
) -> Result<VisionFramePayload, String> {
    if bytes.is_empty() {
        return Err("capture_empty: captured image was empty".into());
    }
    if bytes.len() > max_bytes || bytes.len() > HARD_MAX_BYTES {
        return Err(format!(
            "vision_frame_too_large: {} bytes exceeds limit {}",
            bytes.len(),
            max_bytes.min(HARD_MAX_BYTES)
        ));
    }
    let mime = detect_image_mime(&bytes)
        .ok_or_else(|| "invalid_vision_frame: unsupported image magic bytes".to_string())?;
    let data_base64 = base64::engine::general_purpose::STANDARD.encode(&bytes);
    Ok(VisionFramePayload {
        mime: mime.to_string(),
        data_base64,
        source: source.source_kind().to_string(),
        width,
        height,
        bytes: bytes.len(),
        captured_at: now_epoch_ms(),
    })
}

// ───────────────────────────── macOS backend ─────────────────────────────

#[cfg(target_os = "macos")]
fn macos_list_sources_inner() -> Result<VisionSourceList, String> {
    let jxa = r#"
ObjC.import('AppKit');
ObjC.import('CoreGraphics');
var granted = true;
try {
  if (typeof $.CGPreflightScreenCaptureAccess === 'function') {
    granted = Boolean($.CGPreflightScreenCaptureAccess());
  }
} catch (e) {}
var screens = [];
var nsScreens = $.NSScreen.screens;
var count = nsScreens ? Number(nsScreens.count) : 0;
for (var i = 0; i < count; i++) {
  var sc = nsScreens.objectAtIndex(i);
  var frame = sc.frame;
  var scale = Number(sc.backingScaleFactor || 1);
  var w = Math.round(Number(frame.size.width) * scale);
  var h = Math.round(Number(frame.size.height) * scale);
  var title = 'Display ' + (i + 1);
  try {
    if (sc.localizedName) title = ObjC.unwrap(sc.localizedName) || title;
  } catch (e) {}
  screens.push({ index: i + 1, title: title, width: w, height: h, is_primary: i === 0 });
}
var windows = [];
try {
  var opts = $.kCGWindowListOptionOnScreenOnly | $.kCGWindowListExcludeDesktopElements;
  var list = $.CGWindowListCopyWindowInfo(opts, 0);
  var wCount = list ? Number(list.count) : 0;
  for (var j = 0; j < wCount; j++) {
    var info = ObjC.deepUnwrap(list.objectAtIndex(j));
    if (!info) continue;
    var layer = Number(info.kCGWindowLayer || 0);
    if (layer !== 0) continue;
    var wid = Number(info.kCGWindowNumber || 0);
    var bounds = info.kCGWindowBounds || {};
    var ww = Math.round(Number(bounds.Width || 0));
    var wh = Math.round(Number(bounds.Height || 0));
    var owner = String(info.kCGWindowOwnerName || '').trim();
    var name = String(info.kCGWindowName || '').trim();
    if (!wid || ww < 120 || wh < 80) continue;
    if (!name && !owner) continue;
    windows.push({ id: wid, title: name || owner, app_name: owner || null, width: ww, height: wh });
  }
} catch (e) {}
JSON.stringify({ permission: granted ? 'granted' : 'denied', screens: screens, windows: windows });
"#;
    let output = Command::new("/usr/bin/osascript")
        .args(["-l", "JavaScript", "-e", jxa])
        .output();
    if let Ok(out) = output {
        if out.status.success() {
            let stdout = String::from_utf8_lossy(&out.stdout);
            if let Ok(mut list) = parse_os_sources_json(&stdout) {
                if list.sources.is_empty() {
                    list.sources.push(VisionSource {
                        id: "screen:1".into(),
                        kind: "screen".into(),
                        title: "Display 1".into(),
                        app_name: None,
                        width: None,
                        height: None,
                        is_primary: true,
                    });
                }
                return Ok(list);
            }
        }
    }
    Ok(VisionSourceList {
        supported: true,
        permission: "unknown".into(),
        sources: vec![VisionSource {
            id: "screen:1".into(),
            kind: "screen".into(),
            title: "Display 1".into(),
            app_name: None,
            width: None,
            height: None,
            is_primary: true,
        }],
    })
}

#[cfg(target_os = "macos")]
fn macos_sips_dimensions(path: &Path) -> (u32, u32) {
    let Ok(out) = Command::new("/usr/bin/sips")
        .args(["-g", "pixelWidth", "-g", "pixelHeight"])
        .arg(path)
        .output()
    else {
        return (0, 0);
    };
    let text = String::from_utf8_lossy(&out.stdout);
    let mut w = 0u32;
    let mut h = 0u32;
    for line in text.lines() {
        let trimmed = line.trim();
        if let Some(v) = trimmed.strip_prefix("pixelWidth:") {
            w = v.trim().parse().unwrap_or(0);
        } else if let Some(v) = trimmed.strip_prefix("pixelHeight:") {
            h = v.trim().parse().unwrap_or(0);
        }
    }
    (w, h)
}

#[cfg(target_os = "macos")]
fn macos_capture_frame_inner(
    source: ParsedSourceId,
    max_width: u32,
    max_bytes: usize,
) -> Result<VisionFramePayload, String> {
    let raw_file = TempFileGuard::new("jpg")?;
    let mut cmd = Command::new("/usr/sbin/screencapture");
    cmd.args(["-x", "-t", "jpg"]);
    match source {
        ParsedSourceId::Screen(idx) => {
            cmd.args(["-D", &idx.to_string()]);
        }
        ParsedSourceId::Window(wid) => {
            cmd.args(["-l", &wid.to_string(), "-o"]);
        }
    }
    cmd.arg(raw_file.path());
    let status = cmd
        .output()
        .map_err(|e| format!("capture_exec_failed: {e}"))?;
    let initial_len = fs::metadata(raw_file.path()).map(|m| m.len()).unwrap_or(0);
    if !status.status.success() || initial_len == 0 {
        let stderr = String::from_utf8_lossy(&status.stderr).to_lowercase();
        if stderr.contains("could not create image")
            || stderr.contains("permission")
            || stderr.contains("not authorized")
            || initial_len == 0
        {
            return Err("permission_denied:screen_recording".into());
        }
        return Err(format!("capture_failed: {}", stderr.trim()));
    }

    let (orig_w, orig_h) = macos_sips_dimensions(raw_file.path());
    let (mut cur_w, mut cur_h) = compute_scaled_dimensions(orig_w, orig_h, max_width);
    let out_file = TempFileGuard::new("jpg")?;

    let width_steps = [max_width, 1080u32.min(max_width), 800u32.min(max_width)];
    let quality_steps = ["76", "62", "48", "36"];
    for target_w in width_steps {
        for q in quality_steps {
            let mut sips = Command::new("/usr/bin/sips");
            sips.args(["-s", "format", "jpeg", "-s", "formatOptions", q]);
            if orig_w == 0 || orig_w > target_w {
                sips.args(["--resampleWidth", &target_w.to_string()]);
            }
            sips.arg(raw_file.path()).arg("--out").arg(out_file.path());
            let Ok(res) = sips.output() else {
                continue;
            };
            if !res.status.success() {
                continue;
            }
            let Ok(bytes) = fs::read(out_file.path()) else {
                continue;
            };
            if !bytes.is_empty() && bytes.len() <= max_bytes {
                let (fw, fh) = macos_sips_dimensions(out_file.path());
                if fw > 0 && fh > 0 {
                    cur_w = fw;
                    cur_h = fh;
                }
                return finalize_frame(bytes, source, cur_w, cur_h, max_bytes);
            }
        }
    }

    // Fallback: return original if already within budget.
    let bytes = fs::read(raw_file.path()).map_err(|e| format!("capture_read_failed: {e}"))?;
    finalize_frame(bytes, source, orig_w.max(cur_w), orig_h.max(cur_h), max_bytes)
}

#[cfg(target_os = "macos")]
fn open_permission_settings_inner(kind: &str) -> Result<(), String> {
    let url = match kind {
        "screen" => "x-apple.systempreferences:com.apple.preference.security?Privacy_ScreenCapture",
        "camera" => "x-apple.systempreferences:com.apple.preference.security?Privacy_Camera",
        _ => return Err("invalid_permission_kind".into()),
    };
    Command::new("/usr/bin/open")
        .arg(url)
        .spawn()
        .map_err(|e| format!("open_settings_failed: {e}"))?;
    Ok(())
}

// ───────────────────────────── Windows backend ─────────────────────────────

#[cfg(target_os = "windows")]
fn windows_powershell_cmd() -> Command {
    use std::os::windows::process::CommandExt;
    const CREATE_NO_WINDOW: u32 = 0x0800_0000;
    let mut cmd = Command::new("powershell.exe");
    cmd.creation_flags(CREATE_NO_WINDOW);
    cmd.args(["-NoProfile", "-NonInteractive", "-WindowStyle", "Hidden", "-Command"]);
    cmd
}

#[cfg(target_os = "windows")]
fn windows_list_sources_inner() -> Result<VisionSourceList, String> {
    let ps = r#"
Add-Type -AssemblyName System.Windows.Forms
Add-Type @"
using System;
using System.Collections.Generic;
using System.Runtime.InteropServices;
using System.Text;
public class ANetWinEnum {
  public delegate bool EnumWindowsProc(IntPtr hWnd, IntPtr lParam);
  [DllImport("user32.dll")] public static extern bool EnumWindows(EnumWindowsProc lpEnumFunc, IntPtr lParam);
  [DllImport("user32.dll")] public static extern bool IsWindowVisible(IntPtr hWnd);
  [DllImport("user32.dll")] public static extern int GetWindowText(IntPtr hWnd, StringBuilder lpString, int nMaxCount);
  [DllImport("user32.dll")] public static extern int GetWindowTextLength(IntPtr hWnd);
  [DllImport("user32.dll")] public static extern bool GetWindowRect(IntPtr hWnd, out RECT lpRect);
  [DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr hWnd, out uint lpdwProcessId);
  [StructLayout(LayoutKind.Sequential)] public struct RECT { public int Left; public int Top; public int Right; public int Bottom; }
  public static List<object> List() {
    var result = new List<object>();
    EnumWindows((hWnd, lParam) => {
      if (!IsWindowVisible(hWnd)) return true;
      int len = GetWindowTextLength(hWnd);
      if (len <= 0) return true;
      var sb = new StringBuilder(len + 1);
      GetWindowText(hWnd, sb, sb.Capacity);
      var title = sb.ToString().Trim();
      if (title.Length == 0) return true;
      RECT r;
      if (!GetWindowRect(hWnd, out r)) return true;
      int w = r.Right - r.Left;
      int h = r.Bottom - r.Top;
      if (w < 120 || h < 80) return true;
      string app = null;
      try {
        uint pid; GetWindowThreadProcessId(hWnd, out pid);
        app = System.Diagnostics.Process.GetProcessById((int)pid).ProcessName;
      } catch {}
      result.Add(new { id = (long)hWnd, title = title, app_name = app, width = w, height = h });
      return result.Count < 40;
    }, IntPtr.Zero);
    return result;
  }
}
"@
$screens = @()
$i = 1
foreach ($s in [System.Windows.Forms.Screen]::AllScreens) {
  $screens += @{ index = $i; title = ("Display " + $i); width = $s.Bounds.Width; height = $s.Bounds.Height; is_primary = $s.Primary }
  $i++
}
$windows = [ANetWinEnum]::List()
@{ permission = "granted"; screens = $screens; windows = $windows } | ConvertTo-Json -Depth 4 -Compress
"#;
    let out = windows_powershell_cmd()
        .arg(ps)
        .output()
        .map_err(|e| format!("list_sources_failed: {e}"))?;
    if !out.status.success() {
        return Ok(VisionSourceList {
            supported: true,
            permission: "granted".into(),
            sources: vec![VisionSource {
                id: "screen:1".into(),
                kind: "screen".into(),
                title: "Display 1".into(),
                app_name: None,
                width: None,
                height: None,
                is_primary: true,
            }],
        });
    }
    let stdout = String::from_utf8_lossy(&out.stdout);
    parse_os_sources_json(&stdout)
}

#[cfg(target_os = "windows")]
fn windows_capture_frame_inner(
    source: ParsedSourceId,
    max_width: u32,
    max_bytes: usize,
) -> Result<VisionFramePayload, String> {
    let out_file = TempFileGuard::new("jpg")?;
    let out_path = out_file.path().to_string_lossy().replace('\'', "''");
    let (mode, target_id) = match source {
        ParsedSourceId::Screen(idx) => ("screen", u64::from(idx)),
        ParsedSourceId::Window(wid) => ("window", wid),
    };
    let ps = format!(
        r#"
Add-Type -AssemblyName System.Windows.Forms
Add-Type -AssemblyName System.Drawing
Add-Type @"
using System;
using System.Runtime.InteropServices;
public class ANetWinCap {{
  [StructLayout(LayoutKind.Sequential)] public struct RECT {{ public int Left; public int Top; public int Right; public int Bottom; }}
  [DllImport("user32.dll")] public static extern bool GetWindowRect(IntPtr hWnd, out RECT lpRect);
  [DllImport("user32.dll")] public static extern bool PrintWindow(IntPtr hWnd, IntPtr hdcBlt, uint nFlags);
}}
"@
$mode = '{mode}'
$targetId = [int64]{target_id}
$maxW = [int]{max_width}
$maxBytes = [int]{max_bytes}
$outPath = '{out_path}'
$bmp = $null
if ($mode -eq 'screen') {{
  $screens = [System.Windows.Forms.Screen]::AllScreens
  $idx = [Math]::Max(0, [Math]::Min($screens.Length - 1, [int]($targetId - 1)))
  $b = $screens[$idx].Bounds
  $bmp = New-Object System.Drawing.Bitmap($b.Width, $b.Height)
  $g = [System.Drawing.Graphics]::FromImage($bmp)
  $g.CopyFromScreen($b.Location, [System.Drawing.Point]::Empty, $b.Size)
  $g.Dispose()
}} else {{
  $rect = New-Object ANetWinCap+RECT
  if (-not [ANetWinCap]::GetWindowRect([IntPtr]$targetId, [ref]$rect)) {{ throw 'window_not_found' }}
  $w = $rect.Right - $rect.Left
  $h = $rect.Bottom - $rect.Top
  if ($w -lt 16 -or $h -lt 16) {{ throw 'window_minimized' }}
  $bmp = New-Object System.Drawing.Bitmap($w, $h)
  $g = [System.Drawing.Graphics]::FromImage($bmp)
  $hdc = $g.GetHdc()
  $ok = [ANetWinCap]::PrintWindow([IntPtr]$targetId, $hdc, 2)
  $g.ReleaseHdc($hdc)
  if (-not $ok) {{ $g.CopyFromScreen($rect.Left, $rect.Top, 0, 0, (New-Object System.Drawing.Size($w, $h))) }}
  $g.Dispose()
}}
$jpeg = [System.Drawing.Imaging.ImageCodecInfo]::GetImageEncoders() | Where-Object {{ $_.MimeType -eq 'image/jpeg' }} | Select-Object -First 1
$widths = @($maxW, [Math]::Min($maxW, 1080), [Math]::Min($maxW, 800))
$quals = @(76, 62, 48, 36)
$finalW = $bmp.Width
$finalH = $bmp.Height
$saved = $false
foreach ($tw in $widths) {{
  $cur = $bmp
  $owned = $false
  if ($bmp.Width -gt $tw) {{
    $nh = [Math]::Max(1, [int][Math]::Round($bmp.Height * ($tw / [double]$bmp.Width)))
    $cur = New-Object System.Drawing.Bitmap($tw, $nh)
    $rg = [System.Drawing.Graphics]::FromImage($cur)
    $rg.InterpolationMode = [System.Drawing.Drawing2D.InterpolationMode]::HighQualityBicubic
    $rg.DrawImage($bmp, 0, 0, $tw, $nh)
    $rg.Dispose()
    $owned = $true
  }}
  foreach ($q in $quals) {{
    $ep = New-Object System.Drawing.Imaging.EncoderParameters(1)
    $ep.Param[0] = New-Object System.Drawing.Imaging.EncoderParameter([System.Drawing.Imaging.Encoder]::Quality, [int64]$q)
    $ms = New-Object System.IO.MemoryStream
    $cur.Save($ms, $jpeg, $ep)
    if ($ms.Length -le $maxBytes) {{
      [System.IO.File]::WriteAllBytes($outPath, $ms.ToArray())
      $finalW = $cur.Width
      $finalH = $cur.Height
      $saved = $true
      $ms.Dispose()
      break
    }}
    $ms.Dispose()
  }}
  if ($owned) {{ $cur.Dispose() }}
  if ($saved) {{ break }}
}}
$bmp.Dispose()
if (-not $saved) {{ throw 'vision_frame_too_large' }}
Write-Output ("$finalW,$finalH")
"#
    );
    let out = windows_powershell_cmd()
        .arg(&ps)
        .output()
        .map_err(|e| format!("capture_exec_failed: {e}"))?;
    if !out.status.success() {
        let stderr = String::from_utf8_lossy(&out.stderr);
        return Err(format!("capture_failed: {}", stderr.trim()));
    }
    let dims = String::from_utf8_lossy(&out.stdout);
    let (w, h) = dims
        .trim()
        .split_once(',')
        .map(|(a, b)| (a.trim().parse().unwrap_or(0), b.trim().parse().unwrap_or(0)))
        .unwrap_or((0, 0));
    let bytes = fs::read(out_file.path()).map_err(|e| format!("capture_read_failed: {e}"))?;
    finalize_frame(bytes, source, w, h, max_bytes)
}

#[cfg(target_os = "windows")]
fn open_permission_settings_inner(kind: &str) -> Result<(), String> {
    let uri = match kind {
        "camera" => "ms-settings:privacy-webcam",
        "screen" => "ms-settings:privacy-graphicsCaptureProgrammatic",
        _ => return Err("invalid_permission_kind".into()),
    };
    windows_powershell_cmd()
        .arg(format!("Start-Process '{uri}'"))
        .spawn()
        .map_err(|e| format!("open_settings_failed: {e}"))?;
    Ok(())
}

// ───────────────────────────── Linux backend ─────────────────────────────

#[cfg(target_os = "linux")]
fn linux_has_cmd(name: &str) -> bool {
    Command::new("sh")
        .args(["-c", &format!("command -v {name} >/dev/null 2>&1")])
        .status()
        .map(|s| s.success())
        .unwrap_or(false)
}

#[cfg(target_os = "linux")]
fn linux_list_sources_inner() -> Result<VisionSourceList, String> {
    let has_tool = linux_has_cmd("grim")
        || linux_has_cmd("gnome-screenshot")
        || linux_has_cmd("scrot")
        || linux_has_cmd("import");
    let mut sources = if let Ok(out) = Command::new("xrandr").arg("--listmonitors").output() {
        if out.status.success() {
            parse_xrandr_monitors(&String::from_utf8_lossy(&out.stdout))
        } else {
            Vec::new()
        }
    } else {
        Vec::new()
    };
    if sources.is_empty() && has_tool {
        sources.push(VisionSource {
            id: "screen:1".into(),
            kind: "screen".into(),
            title: "Display 1".into(),
            app_name: None,
            width: None,
            height: None,
            is_primary: true,
        });
    }
    Ok(VisionSourceList {
        supported: has_tool,
        permission: if has_tool { "granted" } else { "unknown" }.into(),
        sources,
    })
}

#[cfg(target_os = "linux")]
fn linux_capture_frame_inner(
    source: ParsedSourceId,
    max_width: u32,
    max_bytes: usize,
) -> Result<VisionFramePayload, String> {
    let raw_file = TempFileGuard::new("jpg")?;
    let captured = if linux_has_cmd("grim") {
        Command::new("grim")
            .args(["-t", "jpeg", "-q", "72"])
            .arg(raw_file.path())
            .status()
            .map(|s| s.success())
            .unwrap_or(false)
    } else if linux_has_cmd("scrot") {
        Command::new("scrot")
            .args(["-o", "-q", "72"])
            .arg(raw_file.path())
            .status()
            .map(|s| s.success())
            .unwrap_or(false)
    } else if linux_has_cmd("import") {
        Command::new("import")
            .args(["-window", "root", "-quality", "72"])
            .arg(raw_file.path())
            .status()
            .map(|s| s.success())
            .unwrap_or(false)
    } else {
        return Err("unsupported_platform: install grim, scrot, or imagemagick for screen capture".into());
    };
    if !captured {
        return Err("capture_failed: unable to capture screen on Linux".into());
    }
    if linux_has_cmd("convert") {
        let out_file = TempFileGuard::new("jpg")?;
        for q in ["72", "56", "40"] {
            let ok = Command::new("convert")
                .arg(raw_file.path())
                .args(["-resize", &format!("{max_width}x>"), "-quality", q])
                .arg(out_file.path())
                .status()
                .map(|s| s.success())
                .unwrap_or(false);
            if ok {
                if let Ok(bytes) = fs::read(out_file.path()) {
                    if !bytes.is_empty() && bytes.len() <= max_bytes {
                        return finalize_frame(bytes, source, max_width, 0, max_bytes);
                    }
                }
            }
        }
    }
    let bytes = fs::read(raw_file.path()).map_err(|e| format!("capture_read_failed: {e}"))?;
    finalize_frame(bytes, source, max_width, 0, max_bytes)
}

#[cfg(target_os = "linux")]
fn open_permission_settings_inner(kind: &str) -> Result<(), String> {
    if kind != "screen" && kind != "camera" {
        return Err("invalid_permission_kind".into());
    }
    Ok(())
}

// ───────────────────────────── Fallback OS ─────────────────────────────

#[cfg(not(any(target_os = "macos", target_os = "windows", target_os = "linux")))]
fn fallback_list_sources_inner() -> Result<VisionSourceList, String> {
    Ok(VisionSourceList {
        supported: false,
        permission: "unknown".into(),
        sources: Vec::new(),
    })
}

// ───────────────────────────── Tauri Commands ─────────────────────────────

#[tauri::command]
pub async fn vision_list_sources() -> Result<VisionSourceList, String> {
    tauri::async_runtime::spawn_blocking(|| {
        #[cfg(target_os = "macos")]
        {
            macos_list_sources_inner()
        }
        #[cfg(target_os = "windows")]
        {
            windows_list_sources_inner()
        }
        #[cfg(target_os = "linux")]
        {
            linux_list_sources_inner()
        }
        #[cfg(not(any(target_os = "macos", target_os = "windows", target_os = "linux")))]
        {
            fallback_list_sources_inner()
        }
    })
    .await
    .map_err(|e| format!("vision_list_join_failed: {e}"))?
}

#[tauri::command]
pub async fn vision_capture_frame(
    source_id: String,
    max_width: Option<u32>,
    max_bytes: Option<usize>,
) -> Result<VisionFramePayload, String> {
    let parsed = parse_source_id(&source_id)?;
    let (clamped_w, clamped_b) = clamp_capture_limits(max_width, max_bytes);
    tauri::async_runtime::spawn_blocking(move || {
        #[cfg(target_os = "macos")]
        {
            macos_capture_frame_inner(parsed, clamped_w, clamped_b)
        }
        #[cfg(target_os = "windows")]
        {
            windows_capture_frame_inner(parsed, clamped_w, clamped_b)
        }
        #[cfg(target_os = "linux")]
        {
            linux_capture_frame_inner(parsed, clamped_w, clamped_b)
        }
        #[cfg(not(any(target_os = "macos", target_os = "windows", target_os = "linux")))]
        {
            let _ = (parsed, clamped_w, clamped_b);
            Err("unsupported_platform".into())
        }
    })
    .await
    .map_err(|e| format!("vision_capture_join_failed: {e}"))?
}

#[tauri::command]
pub fn vision_open_permission_settings(kind: String) -> Result<(), String> {
    #[cfg(any(target_os = "macos", target_os = "windows", target_os = "linux"))]
    {
        open_permission_settings_inner(&kind)
    }
    #[cfg(not(any(target_os = "macos", target_os = "windows", target_os = "linux")))]
    {
        let _ = kind;
        Err("unsupported_platform".into())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parse_source_id_accepts_valid_and_rejects_injection() {
        assert_eq!(parse_source_id("screen:1").unwrap(), ParsedSourceId::Screen(1));
        assert_eq!(parse_source_id("screen:16").unwrap(), ParsedSourceId::Screen(16));
        assert_eq!(parse_source_id("window:42891").unwrap(), ParsedSourceId::Window(42891));

        for bad in [
            "",
            "screen:0",
            "screen:17",
            "screen:-1",
            "screen:1;rm -rf /",
            "window:0",
            "window:123 && calc",
            "camera:0",
            "../etc/passwd",
        ] {
            assert!(parse_source_id(bad).is_err(), "must reject {bad}");
        }
    }

    #[test]
    fn clamp_limits_enforce_hard_bounds() {
        assert_eq!(clamp_capture_limits(None, None), (1440, 90 * 1024));
        assert_eq!(clamp_capture_limits(Some(4096), Some(500 * 1024)), (1440, 120 * 1024));
        assert_eq!(clamp_capture_limits(Some(100), Some(1024)), (320, 16 * 1024));
    }

    #[test]
    fn scaled_dimensions_preserve_aspect_ratio() {
        assert_eq!(compute_scaled_dimensions(2880, 1800, 1440), (1440, 900));
        assert_eq!(compute_scaled_dimensions(1280, 720, 1440), (1280, 720));
        assert_eq!(compute_scaled_dimensions(0, 100, 1440), (0, 0));
    }

    #[test]
    fn detect_magic_bytes_for_jpeg_webp_png_only() {
        assert_eq!(detect_image_mime(&[0xFF, 0xD8, 0xFF, 0xE0]), Some("image/jpeg"));
        assert_eq!(detect_image_mime(b"RIFF\x24\x00\x00\x00WEBPVP8 "), Some("image/webp"));
        assert_eq!(detect_image_mime(b"\x89PNG\r\n\x1a\n\x00\x00"), Some("image/png"));
        assert_eq!(detect_image_mime(b"<html>not an image</html>"), None);
    }

    #[test]
    fn finalize_frame_enforces_size_and_magic_gates() {
        let valid_jpg = vec![0xFF, 0xD8, 0xFF, 0xE0, 0x00, 0x10];
        let payload = finalize_frame(valid_jpg, ParsedSourceId::Screen(1), 1440, 900, HARD_MAX_BYTES).unwrap();
        assert_eq!(payload.mime, "image/jpeg");
        assert_eq!(payload.source, "screen");
        assert_eq!(payload.width, 1440);
        assert_eq!(payload.height, 900);
        assert_eq!(payload.bytes, 6);
        assert!(!payload.data_base64.is_empty());

        let mut oversized = vec![0xFF, 0xD8, 0xFF, 0xE0];
        oversized.resize(HARD_MAX_BYTES + 1, 0);
        assert!(finalize_frame(oversized, ParsedSourceId::Window(99), 1440, 900, HARD_MAX_BYTES).is_err());

        assert!(finalize_frame(b"plain text".to_vec(), ParsedSourceId::Screen(1), 640, 480, HARD_MAX_BYTES).is_err());
    }

    #[test]
    fn temp_file_guard_removes_file_on_drop() {
        let saved_path = {
            let guard = TempFileGuard::new("jpg").unwrap();
            assert!(guard.path().exists());
            guard.path().to_path_buf()
        };
        assert!(!saved_path.exists(), "TempFileGuard must delete temp file immediately on drop");
    }

    #[test]
    fn parse_os_sources_json_filters_tiny_windows_and_normalizes_screens() {
        let sample = r#"{
            "permission": "granted",
            "screens": [
                {"index": 1, "title": "Built-in Retina Display", "width": 3024, "height": 1964, "is_primary": true},
                {"index": 2, "title": "Studio Display", "width": 5120, "height": 2880, "is_primary": false}
            ],
            "windows": [
                {"id": 101, "title": "agent-network-app — VS Code", "app_name": "Code", "width": 1400, "height": 900},
                {"id": 102, "title": "tiny status dot", "app_name": "System", "width": 40, "height": 24},
                {"id": 0, "title": "zero id", "app_name": "Bad", "width": 800, "height": 600}
            ]
        }"#;
        let list = parse_os_sources_json(sample).unwrap();
        assert_eq!(list.permission, "granted");
        assert_eq!(list.sources.len(), 3);
        assert_eq!(list.sources[0].id, "screen:1");
        assert_eq!(list.sources[1].id, "screen:2");
        assert_eq!(list.sources[2].id, "window:101");
        assert_eq!(list.sources[2].kind, "window");
        assert_eq!(list.sources[2].app_name.as_deref(), Some("Code"));
    }

    #[test]
    fn parse_xrandr_monitors_extracts_displays() {
        let sample = "Monitors: 2\n 0: +*eDP-1 1920/344x1080/193+0+0  eDP-1\n 1: +HDMI-1 2560/597x1440/336+1920+0  HDMI-1\n";
        let list = parse_xrandr_monitors(sample);
        assert_eq!(list.len(), 2);
        assert_eq!(list[0].id, "screen:1");
        assert!(list[0].is_primary);
        assert_eq!(list[0].width, Some(1920));
        assert_eq!(list[0].height, Some(1080));
        assert_eq!(list[1].id, "screen:2");
        assert!(!list[1].is_primary);
    }
}
