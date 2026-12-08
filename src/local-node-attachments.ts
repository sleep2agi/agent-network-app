// #6012（父卡 #5985）Local 体验 ⑪：桌面端本机节点文件双向直传与本机直开纯逻辑层。
//
// 安全与协议硬红线：
// 1. 仅调用 4 条受控 Tauri 命令（`stage_local_node_attachment` / `read_local_node_binary` /
//    `open_local_node_file` / `reveal_local_node_file`），前端读取/打开只传 `node_id` + 规范化 POSIX 相对路径；
// 2. 严格向后兼容老节点（如 .238 未升新版）与移动端/远程节点：
//    - 远程/非 Tauri：恒走原有 Hub/S3 逻辑（12MB 上限不变）；
//    - 本机新版节点（`local_attachments_capable`）：优先本机毫秒级直落盘并立即发任务（零阻塞 S3），突破 12MB 至 200MB；
//    - 本机老节点（未报 `local_attachments_capable`）：
//      * ≤ 12MB：本机直落盘 + 保底带 Hub `file_id`（桌面零重下直开，老节点多模态/读取零破坏）；
//      * > 12MB（≤ 200MB）：突破 12MB 拦截，直接本机直落盘 `local_only: true` + 相对路径提示！
// 3. 大文件（> 4MB）在 WebView 中自动按 4MB 分片流式写入 Rust，避免 JS Base64 峰值 OOM。
// 纯逻辑，不 import react-native。

import type { Session } from './api';
import { bytesToBase64, isTauriDesktop } from './desktop-download';
import { MAX_UPLOAD_BYTES } from './image-draft';
import type { LocalScopeConfig } from './local-node-direct';
import { normalizeRelPath } from './node-files';

export const LOCAL_STAGE_COMMAND = 'stage_local_node_attachment';
export const LOCAL_BINARY_COMMAND = 'read_local_node_binary';
export const LOCAL_OPEN_COMMAND = 'open_local_node_file';
export const LOCAL_REVEAL_COMMAND = 'reveal_local_node_file';

/** 本机直传单文件上限（200 MiB），防 OOM 与磁盘滥用，彻底突破 Hub 12 MiB 限制。 */
export const MAX_LOCAL_STAGE_BYTES = 200 * 1024 * 1024;
/** 本机图片/文本直显字节上限（25 MiB），超出请点「打开」用系统应用直接查看。 */
export const MAX_LOCAL_BINARY_READ_BYTES = 25 * 1024 * 1024;
/** WebView 大文件分片流式写入单块大小（4 MiB）。 */
export const LOCAL_STAGE_CHUNK_BYTES = 4 * 1024 * 1024;

const SYNTHETIC_LOCAL_FILE_ID_RE = /^local_[A-Za-z0-9_-]{8,58}$/;

export interface LocalNodeFileRef {
  cfg: LocalScopeConfig;
  nodeId: string;
  relPath: string;
}

export type LocalAttachmentSendMode =
  | 'hub_only'
  | 'local_first'
  | 'local_only_large'
  | 'local_stage_with_hub_compat';

export interface LocalAttachmentSendPlan {
  mode: LocalAttachmentSendMode;
  maxBytes: number;
  /** 仅 `local_first` 模式且 ≤ 12MB 时是否允许后台非阻塞补传 Hub 供手机端回看。 */
  allowBackgroundHubSync: boolean;
}

export type StageLocalAttachmentResult =
  | { matched: false }
  | {
      matched: true;
      ok: true;
      localRelPath: string;
      localNodeId: string;
      name: string;
      mime: string;
      size: number;
      sha256: string;
    }
  | { matched: true; ok: false; message: string };

export type ReadLocalBinaryResult =
  | { matched: false }
  | {
      matched: true;
      ok: true;
      exists: true;
      name: string;
      mime: string;
      size: number;
      bytes: Uint8Array;
    }
  | { matched: true; ok: false; exists: boolean; message: string };

export type LocalFileActionResult =
  | { matched: false }
  | { matched: true; ok: true; exists: true }
  | { matched: true; ok: false; exists: boolean; blockedReason?: string; message: string };

export const LOCAL_OPEN_BLOCKED_MESSAGE = '为了安全，这类文件不能直接打开，可以在文件夹中查看';

/** 与 Rust 侧三端可执行/脚本黑名单严格对齐（大小写不敏感），前端提前切为仅「在文件夹中显示」。 */
const BLOCKED_OPEN_EXTS = new Set([
  // macOS
  'command', 'app', 'workflow', 'action', 'scpt', 'scptd', 'applescript', 'osascript',
  'pkg', 'mpkg', 'dmg', 'tool', 'terminal', 'inetloc', 'webloc', 'macho', 'dylib',
  'bundle', 'prefpane', 'kext', 'plugin',
  // Windows
  'exe', 'msi', 'msp', 'msu', 'bat', 'cmd', 'com', 'scr', 'pif',
  'ps1', 'psm1', 'psd1', 'ps1xml', 'vbs', 'vbe', 'js', 'jse', 'wsf', 'wsh',
  'msc', 'lnk', 'url', 'hta', 'cpl', 'inf', 'ins', 'isp', 'reg',
  'dll', 'ocx', 'sys', 'drv', 'scf', 'sct', 'shb', 'shs', 'chm',
  'application', 'gadget', 'appref-ms', 'diagcab', 'settingcontent-ms', 'library-ms',
  // Linux & cross-platform scripts/binaries
  'sh', 'bash', 'zsh', 'csh', 'tcsh', 'ksh', 'fish', 'dash',
  'desktop', 'appimage', 'run', 'bin', 'elf', 'out', 'so', 'deb', 'rpm', 'flatpak', 'snap',
  'jar', 'jnlp', 'war', 'ear', 'py', 'pyc', 'pyo', 'pyw', 'rb', 'pl', 'pm', 'php',
  'lua', 'tcl', 'awk', 'sed', 'mjs', 'cjs', 'ts', 'tsx', 'jsx',
]);

const BLOCKED_BUNDLE_DIR_EXTS = new Set([
  'app', 'workflow', 'action', 'scptd', 'bundle', 'pkg', 'mpkg', 'prefpane', 'kext', 'plugin',
]);

function lowerExtensionOf(seg: string): string | null {
  const trimmed = seg.trim().replace(/[\s.]+$/, '');
  const dot = trimmed.lastIndexOf('.');
  if (dot <= 0 || dot + 1 >= trimmed.length) return null;
  return trimmed.slice(dot + 1).toLowerCase();
}

/** 判定文件名或相对路径是否属于禁止直接「打开」的可执行/脚本/应用包（大小写不敏感）。 */
export function isLocalOpenBlockedByName(nameOrRelPath: string | null | undefined): boolean {
  if (typeof nameOrRelPath !== 'string' || !nameOrRelPath.trim()) return false;
  const segs = nameOrRelPath.split(/[\\/]/).filter(s => s && s !== '.');
  if (segs.length === 0) return false;
  for (const seg of segs) {
    const ext = lowerExtensionOf(seg);
    if (ext && BLOCKED_BUNDLE_DIR_EXTS.has(ext)) return true;
  }
  const lastExt = lowerExtensionOf(segs[segs.length - 1]!);
  return Boolean(lastExt && BLOCKED_OPEN_EXTS.has(lastExt));
}

type LocalAttachmentInvoker = <T>(cmd: string, args: { req: Record<string, unknown> }) => Promise<T>;
let testInvokerOverride: LocalAttachmentInvoker | null = null;

/** 仅单测注入自定义 invoke，生产一律走 Tauri core invoke。 */
export function setLocalAttachmentInvokerForTest(fn: LocalAttachmentInvoker | null): void {
  testInvokerOverride = fn;
}

async function invokeLocalAttachment<T>(cmd: string, req: Record<string, unknown>): Promise<T> {
  if (testInvokerOverride) {
    return testInvokerOverride<T>(cmd, { req });
  }
  const { invoke } = await import('@tauri-apps/api/core');
  return invoke<T>(cmd, { req });
}

function canInvokeLocalAttachment(cfg: LocalScopeConfig, nodeId: string | null | undefined): nodeId is string {
  if (!testInvokerOverride && !isTauriDesktop()) return false;
  return Boolean(nodeId?.trim() && cfg.serverUrl.trim() && cfg.token.trim());
}

function sanitizeLocalAttachmentError(raw: unknown, fallback: string): string {
  if (typeof raw !== 'string') return fallback;
  const s = raw.trim();
  if (!s || s.includes('/home/') || s.includes('/Users/') || /[A-Za-z]:\\/.test(s)) {
    return fallback;
  }
  return s;
}

export function normalizeLocalRelPath(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;
  const norm = normalizeRelPath(trimmed);
  return norm && norm.length > 0 ? norm : null;
}

export function isSyntheticLocalFileId(fileId?: string | null): boolean {
  return typeof fileId === 'string' && SYNTHETIC_LOCAL_FILE_ID_RE.test(fileId.trim());
}

export function buildSyntheticLocalFileId(sha256: string): string {
  const clean = sha256.replace(/[^a-f0-9]/gi, '').toLowerCase();
  const suffix = clean.length >= 16 ? clean.slice(0, 24) : `${Date.now().toString(16)}${Math.random().toString(16).slice(2, 10)}`;
  return `local_${suffix}`;
}

export function nodeSupportsLocalAttachments(
  session?: Pick<Session, 'local_attachments_capable'> | null,
): boolean {
  return session?.local_attachments_capable === true;
}

/**
 * 决策某条附件在本机/远程、新/老节点场景下的发送路径：
 * - 非 Tauri / 非本机节点：`hub_only`（完全沿用 12MB Hub/S3 路径）；
 * - 本机且节点已声明支持 `local_rel_path`：`local_first`（毫秒级本机直落盘即发，零阻塞 S3；≤12MB 可后台非阻塞补传）；
 * - 本机但节点尚未升级（如 .238）：
 *   * >12MB：`local_only_large`（突破 12MB 限制，纯本机直落盘 + 相对路径提示）；
 *   * ≤12MB：`local_stage_with_hub_compat`（先本机直落盘供桌面直开 + 保底附带 Hub `file_id` 避免打挂老节点）。
 */
export function planLocalAttachmentSend(input: {
  isTauriDesktop: boolean;
  isLocalNode: boolean;
  localNodeId: string | null | undefined;
  nodeCapable: boolean;
  fileSize?: number;
  backgroundHubSync?: boolean;
}): LocalAttachmentSendPlan {
  if (!input.isTauriDesktop || !input.isLocalNode || !input.localNodeId?.trim()) {
    return {
      mode: 'hub_only',
      maxBytes: MAX_UPLOAD_BYTES,
      allowBackgroundHubSync: false,
    };
  }
  const size = typeof input.fileSize === 'number' && Number.isFinite(input.fileSize) ? input.fileSize : 0;
  if (input.nodeCapable) {
    return {
      mode: 'local_first',
      maxBytes: MAX_LOCAL_STAGE_BYTES,
      allowBackgroundHubSync: Boolean(input.backgroundHubSync) && size > 0 && size <= MAX_UPLOAD_BYTES,
    };
  }
  if (size > MAX_UPLOAD_BYTES) {
    return {
      mode: 'local_only_large',
      maxBytes: MAX_LOCAL_STAGE_BYTES,
      allowBackgroundHubSync: false,
    };
  }
  return {
    mode: 'local_stage_with_hub_compat',
    maxBytes: MAX_LOCAL_STAGE_BYTES,
    allowBackgroundHubSync: false,
  };
}

/** 校验某条附件的 `local_rel_path` 是否可安全绑定到当前本机节点。 */
export function canUseLocalAttachmentForNode(
  ref: { localRelPath?: string | null; localNodeId?: string | null },
  activeLocalNodeId: string | null | undefined,
  isLocalNode: boolean,
): boolean {
  if (!isLocalNode || !activeLocalNodeId?.trim()) return false;
  if (!normalizeLocalRelPath(ref.localRelPath)) return false;
  const bound = ref.localNodeId?.trim();
  if (bound && bound !== activeLocalNodeId.trim()) return false;
  return true;
}

/** 纯本机直传（`local_only: true`）发给节点的规范相对路径提示（绝不含绝对路径与假 /api/files URL）。 */
export function localAttachmentTextHint(
  fileName: string,
  mime: string,
  localRelPath: string,
  size?: number,
): string {
  const sizeLabel = typeof size === 'number' && size > 0
    ? ` · ${size >= 1024 * 1024 ? `${(size / (1024 * 1024)).toFixed(1)}MB` : `${Math.max(1, Math.round(size / 1024))}KB`}`
    : '';
  return `\n\n📎 附件 ${fileName}（${mime || 'application/octet-stream'}${sizeLabel} · 本机直传）\n本机相对路径: ${localRelPath}`;
}

/** 兼容模式（同时带 Hub file_id 与本机相对路径）时在原附件提示后追加一行规范相对路径。 */
export function appendLocalRelPathHint(baseHint: string, localRelPath?: string | null): string {
  const norm = normalizeLocalRelPath(localRelPath);
  return norm ? `${baseHint}\n本机相对路径: ${norm}` : baseHint;
}

export function base64ToBytes(b64: string): Uint8Array {
  const binary = atob(b64);
  const out = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    out[i] = binary.charCodeAt(i);
  }
  return out;
}

function createStageSessionId(): string {
  return `st_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 10)}`;
}

/**
 * 1) 本机直落盘：写入 `<project_dir>/.anet/local-attachments/<YYYYMMDD>/<uuid>_<safe_name>`。
 *    - 绝不向 Rust 传网页层磁盘路径（仅传受控字节/分片）；
 *    - 若传入 `blob` 且体积 > 4MiB：按 4MiB 切片流式写入 Rust（避免 JS OOM）；
 *    - 其余小文件 / `bytes`：单次提交，毫秒级完成。
 */
export async function stageLocalNodeAttachment(
  cfg: LocalScopeConfig,
  nodeId: string | null | undefined,
  input: {
    fileName: string;
    mime?: string;
    bytes?: Uint8Array;
    blob?: Blob;
  },
): Promise<StageLocalAttachmentResult> {
  if (!canInvokeLocalAttachment(cfg, nodeId)) return { matched: false };
  const id = nodeId.trim();
  const baseReq = {
    node_id: id,
    server_url: cfg.serverUrl,
    token: cfg.token,
    network_id: cfg.networkId ?? null,
    file_name: input.fileName || 'attachment.bin',
    mime: input.mime || null,
  };

  try {
    let raw: Record<string, unknown>;
    if (input.blob && input.blob.size > LOCAL_STAGE_CHUNK_BYTES) {
      if (input.blob.size > MAX_LOCAL_STAGE_BYTES) {
        return {
          matched: true,
          ok: false,
          message: `文件超过本机直传 ${Math.round(MAX_LOCAL_STAGE_BYTES / (1024 * 1024))}MB 上限`,
        };
      }
      const sessionId = createStageSessionId();
      let offset = 0;
      let lastRaw: Record<string, unknown> = { matched: false };
      while (offset < input.blob.size) {
        const end = Math.min(input.blob.size, offset + LOCAL_STAGE_CHUNK_BYTES);
        const sliceBytes = new Uint8Array(await input.blob.slice(offset, end).arrayBuffer());
        const isLast = end >= input.blob.size;
        lastRaw = await invokeLocalAttachment<Record<string, unknown>>(LOCAL_STAGE_COMMAND, {
          ...baseReq,
          stage_session_id: sessionId,
          chunk_base64: bytesToBase64(sliceBytes),
          finish: isLast,
        });
        if (!lastRaw || lastRaw.matched !== true) return { matched: false };
        if (lastRaw.ok !== true) {
          return {
            matched: true,
            ok: false,
            message: sanitizeLocalAttachmentError(lastRaw.error, '本机直传写入失败，请重试'),
          };
        }
        offset = end;
      }
      raw = lastRaw;
    } else {
      const payload = input.bytes
        ?? (input.blob ? new Uint8Array(await input.blob.arrayBuffer()) : null);
      if (!payload) {
        return { matched: true, ok: false, message: '无法读取待发送附件字节' };
      }
      if (payload.byteLength > MAX_LOCAL_STAGE_BYTES) {
        return {
          matched: true,
          ok: false,
          message: `文件超过本机直传 ${Math.round(MAX_LOCAL_STAGE_BYTES / (1024 * 1024))}MB 上限`,
        };
      }
      raw = await invokeLocalAttachment<Record<string, unknown>>(LOCAL_STAGE_COMMAND, {
        ...baseReq,
        bytes_base64: bytesToBase64(payload),
      });
    }

    if (!raw || raw.matched !== true) return { matched: false };
    if (raw.ok !== true) {
      return {
        matched: true,
        ok: false,
        message: sanitizeLocalAttachmentError(raw.error, '本机直传落盘失败，请重试'),
      };
    }
    const localRelPath = normalizeLocalRelPath(raw.local_rel_path);
    const sha256 = typeof raw.sha256 === 'string' ? raw.sha256.trim() : '';
    if (!localRelPath || !sha256) {
      return { matched: true, ok: false, message: '本机直传返回信息不完整，请重试' };
    }
    return {
      matched: true,
      ok: true,
      localRelPath,
      localNodeId: typeof raw.local_node_id === 'string' && raw.local_node_id.trim() ? raw.local_node_id.trim() : id,
      name: typeof raw.name === 'string' && raw.name.trim() ? raw.name.trim() : input.fileName,
      mime: typeof raw.mime === 'string' && raw.mime.trim() ? raw.mime.trim() : (input.mime || 'application/octet-stream'),
      size: typeof raw.size === 'number' && Number.isFinite(raw.size) ? raw.size : 0,
      sha256,
    };
  } catch {
    return { matched: false };
  }
}

/** 2) 本机受控直读图片/小文件字节（≤25MB，零走 Hub/S3）。 */
export async function readLocalNodeBinary(
  cfg: LocalScopeConfig,
  nodeId: string | null | undefined,
  relPath: string,
  maxBytes?: number,
): Promise<ReadLocalBinaryResult> {
  if (!canInvokeLocalAttachment(cfg, nodeId)) return { matched: false };
  const norm = normalizeLocalRelPath(relPath);
  if (!norm) {
    return { matched: true, ok: false, exists: false, message: '本机附件路径不合法' };
  }
  try {
    const raw = await invokeLocalAttachment<Record<string, unknown>>(LOCAL_BINARY_COMMAND, {
      node_id: nodeId.trim(),
      server_url: cfg.serverUrl,
      token: cfg.token,
      network_id: cfg.networkId ?? null,
      local_rel_path: norm,
      max_bytes: typeof maxBytes === 'number' && maxBytes > 0 ? Math.min(maxBytes, MAX_LOCAL_BINARY_READ_BYTES) : null,
    });
    if (!raw || raw.matched !== true) return { matched: false };
    const exists = raw.exists === true;
    if (raw.ok !== true || typeof raw.bytes_base64 !== 'string') {
      return {
        matched: true,
        ok: false,
        exists,
        message: sanitizeLocalAttachmentError(raw.error, exists ? '无法读取本机文件' : '本机文件不存在或已移走'),
      };
    }
    const bytes = base64ToBytes(raw.bytes_base64);
    return {
      matched: true,
      ok: true,
      exists: true,
      name: typeof raw.name === 'string' && raw.name ? raw.name : (norm.split('/').pop() ?? 'file'),
      mime: typeof raw.mime === 'string' && raw.mime ? raw.mime : 'application/octet-stream',
      size: typeof raw.size === 'number' ? raw.size : bytes.byteLength,
      bytes,
    };
  } catch {
    return { matched: false };
  }
}

/** 3) 受控用系统默认应用直接打开本机节点项目内文件。 */
export async function openLocalNodeFile(
  cfg: LocalScopeConfig,
  nodeId: string | null | undefined,
  relPath: string,
): Promise<LocalFileActionResult> {
  if (!canInvokeLocalAttachment(cfg, nodeId)) return { matched: false };
  const norm = normalizeLocalRelPath(relPath);
  if (!norm) {
    return { matched: true, ok: false, exists: false, message: '文件路径不合法，无法打开' };
  }
  try {
    const raw = await invokeLocalAttachment<Record<string, unknown>>(LOCAL_OPEN_COMMAND, {
      node_id: nodeId.trim(),
      server_url: cfg.serverUrl,
      token: cfg.token,
      network_id: cfg.networkId ?? null,
      local_rel_path: norm,
    });
    if (!raw || raw.matched !== true) return { matched: false };
    if (raw.ok === true) return { matched: true, ok: true, exists: true };
    const blockedReason = typeof raw.blocked_reason === 'string' && raw.blocked_reason.trim()
      ? raw.blocked_reason.trim()
      : undefined;
    return {
      matched: true,
      ok: false,
      exists: raw.exists === true,
      ...(blockedReason ? { blockedReason } : {}),
      message: blockedReason === 'executable'
        ? LOCAL_OPEN_BLOCKED_MESSAGE
        : sanitizeLocalAttachmentError(raw.error, '无法用系统默认应用打开该文件'),
    };
  } catch {
    return { matched: false };
  }
}

/** 4) 受控在 Finder（macOS）或资源管理器（Windows）中定位显示本机节点项目内文件。 */
export async function revealLocalNodeFile(
  cfg: LocalScopeConfig,
  nodeId: string | null | undefined,
  relPath: string,
): Promise<LocalFileActionResult> {
  if (!canInvokeLocalAttachment(cfg, nodeId)) return { matched: false };
  const norm = normalizeLocalRelPath(relPath);
  if (!norm) {
    return { matched: true, ok: false, exists: false, message: '文件路径不合法，无法定位' };
  }
  try {
    const raw = await invokeLocalAttachment<Record<string, unknown>>(LOCAL_REVEAL_COMMAND, {
      node_id: nodeId.trim(),
      server_url: cfg.serverUrl,
      token: cfg.token,
      network_id: cfg.networkId ?? null,
      local_rel_path: norm,
    });
    if (!raw || raw.matched !== true) return { matched: false };
    if (raw.ok === true) return { matched: true, ok: true, exists: true };
    return {
      matched: true,
      ok: false,
      exists: raw.exists === true,
      message: sanitizeLocalAttachmentError(raw.error, '无法在文件夹中显示该文件'),
    };
  } catch {
    return { matched: false };
  }
}

/** 非阻塞后台补传（供 `local_first` 模式下 ≤12MB 附件跨端回看；失败静默忽略，绝不影响本机主流程）。 */
export function runBackgroundLocalHubSync(task: () => Promise<unknown>): void {
  void Promise.resolve()
    .then(task)
    .catch(() => { /* best-effort background sync only */ });
}
