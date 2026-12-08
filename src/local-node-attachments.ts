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

import type { Session, TaskAttachment } from './api';
import { attachmentDisplayName, type ParsedAttachmentRef } from './attachment-display';
import { bytesToBase64, isTauriDesktop } from './desktop-download';
import { MAX_UPLOAD_BYTES } from './image-draft';
import type { LocalIpcCapabilities, LocalIpcEvent } from './local-ipc';
import type { LocalScopeConfig } from './local-node-direct';
import { normalizeRelPath } from './node-files';
import { SendTaskError } from './send-failure-reason';

export const LOCAL_STAGE_COMMAND = 'stage_local_node_attachment';
export const LOCAL_BINARY_COMMAND = 'read_local_node_binary';
export const LOCAL_OPEN_COMMAND = 'open_local_node_file';
export const LOCAL_REVEAL_COMMAND = 'reveal_local_node_file';
export const LOCAL_REPLY_INDEX_COMMAND = 'read_local_node_reply_attachments';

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
  if (/[\x00-\x1f\x7f]/.test(raw)) return null;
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

/**
 * 判断节点 semver 版本是否已内置 `#6012` 本机直传支持（用于 Windows 等不启本机 IPC 的平台激活 `local_first`）：
 * - `>= 2.5.0-preview.247`
 * - `>= 2.5.0` 正式版（含 `2.5.1+`）
 * - `>= 2.6.0`（含其 preview 版本）
 * 老版本如 `2.5.0-preview.238`、`2.5.0-preview.246`、`2.3.x` 返回 `false`。
 */
export function isLocalAttachmentsCapableVersion(version?: string | null): boolean {
  if (typeof version !== 'string') return false;
  const clean = version.trim().replace(/^v/i, '').split('+')[0] ?? '';
  const m = /^(\d+)\.(\d+)\.(\d+)(?:-([0-9A-Za-z.-]+))?$/.exec(clean);
  if (!m) return false;
  const major = Number(m[1]);
  const minor = Number(m[2]);
  const patch = Number(m[3]);
  const prerelease = m[4];
  if (major > 2) return true;
  if (major < 2) return false;
  if (minor > 5) return true;
  if (minor < 5) return false;
  if (patch > 0) return true;
  if (!prerelease) return true; // 2.5.0 正式版
  const preview = /^preview\.(\d+)$/i.exec(prerelease);
  if (preview) {
    return Number(preview[1]) >= 247;
  }
  return false;
}

export function supportsLocalAttachments(
  session?: Pick<Session, 'local_attachments_capable' | 'version'> | null,
  localIpcCaps?: Pick<LocalIpcCapabilities, 'localAttachments'> | null,
): boolean {
  return (
    Boolean(localIpcCaps?.localAttachments)
    || session?.local_attachments_capable === true
    || isLocalAttachmentsCapableVersion(session?.version)
  );
}

export const nodeSupportsLocalAttachments = supportsLocalAttachments;

/**
 * 决策某条附件在本机/远程、新/老节点场景下的发送路径：
 * - 非 Tauri / 非本机节点：`hub_only`（完全沿用 12MB Hub/S3 路径）；
 * - 本机且节点已声明支持本机直传（IPC `hello.capabilities.localAttachments` 或 `session.local_attachments_capable`）：`local_first`（毫秒级本机直落盘即发，零阻塞 S3，不发孤儿后台上传）；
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
}): LocalAttachmentSendPlan {
  if (!input.isTauriDesktop || !input.isLocalNode || !input.localNodeId?.trim()) {
    return {
      mode: 'hub_only',
      maxBytes: MAX_UPLOAD_BYTES,
    };
  }
  const size = typeof input.fileSize === 'number' && Number.isFinite(input.fileSize) ? input.fileSize : 0;
  if (input.nodeCapable) {
    return {
      mode: 'local_first',
      maxBytes: MAX_LOCAL_STAGE_BYTES,
    };
  }
  if (size > MAX_UPLOAD_BYTES) {
    return {
      mode: 'local_only_large',
      maxBytes: MAX_LOCAL_STAGE_BYTES,
    };
  }
  return {
    mode: 'local_stage_with_hub_compat',
    maxBytes: MAX_LOCAL_STAGE_BYTES,
  };
}

/** 构造 POST `/api/task` 的 `TaskAttachment`：`local_only` 纯本机附件绝不填合成 `file_id`。 */
export function buildTaskAttachment(
  img: { fileName: string },
  up: {
    file_id?: string;
    mime: string;
    size: number;
    local_rel_path?: string;
    local_only?: boolean;
    local_node_id?: string;
  },
): TaskAttachment {
  return {
    type: 'file',
    ...(!up.local_only && up.file_id ? { file_id: up.file_id } : {}),
    name: img.fileName,
    mime: up.mime,
    size: up.size,
    ...(up.local_rel_path ? { local_rel_path: up.local_rel_path } : {}),
    ...(up.local_only ? { local_only: true } : {}),
    ...(up.local_node_id ? { local_node_id: up.local_node_id } : {}),
  };
}

/** 校验某条附件的 `local_rel_path` 是否可安全绑定到当前本机节点（严禁 fail-open：缺失 `local_node_id` 一律拒绝）。 */
export function canUseLocalAttachmentForNode(
  ref: { localRelPath?: string | null; localNodeId?: string | null },
  activeLocalNodeId: string | null | undefined,
  isLocalNode: boolean,
): boolean {
  if (!isLocalNode || !activeLocalNodeId?.trim()) return false;
  if (!normalizeLocalRelPath(ref.localRelPath)) return false;
  const bound = ref.localNodeId?.trim();
  if (!bound || bound !== activeLocalNodeId.trim()) return false;
  return true;
}

/** 判断 `/api/task` 失败是否属于老 Hub `.319` 拒绝 `local_only` / 无 `file_id` / 超 12MB 附件的 400 `bad_attachments`。 */
export function isLocalAttachmentCompatError(err: unknown): boolean {
  const status = err instanceof SendTaskError
    ? err.status
    : typeof (err as any)?.status === 'number'
      ? (err as any).status
      : undefined;
  const code = err instanceof SendTaskError
    ? err.code
    : typeof (err as any)?.code === 'string'
      ? (err as any).code
      : undefined;
  const msg = err instanceof Error ? err.message : String(err ?? '');
  if (code === 'bad_attachments') return true;
  if (status === 400) {
    if (!code || /bad_attachments|attachment|file_id|size|too[_ ]?large|max/i.test(code)) {
      return true;
    }
    if (/bad_attachments|attachment|file_id|size|too[_ ]?large|max/i.test(msg)) {
      return true;
    }
  }
  return /\bbad_attachments\b/i.test(msg)
    || (/HTTP\s*400\b/i.test(msg) && /attachment|file_id|size|too[_ ]?large|max/i.test(msg));
}

/**
 * 老 Hub `.319` 对 `meta.attachments` 返回 400 `bad_attachments` 时构造兼容重试载荷：
 * - 将所有无真实 Hub `file_id`（即 `local_only`）的条目移出顶层 `attachments`（保留已有 Hub `file_id` 的条目）；
 * - 完整保留全部本机条目在 `metaLocalAttachments` 中，随 `meta.local_attachments` 原样透传给节点。
 */
export function buildLocalCompatRetryPayload(attachments?: readonly TaskAttachment[]): {
  shouldRetry: boolean;
  compatAttachments: TaskAttachment[] | undefined;
  metaLocalAttachments: TaskAttachment[];
} {
  if (!attachments?.length) {
    return { shouldRetry: false, compatAttachments: undefined, metaLocalAttachments: [] };
  }
  const hasLocalOnlyOrNoFileId = attachments.some(a => a.local_only === true || !a.file_id);
  if (!hasLocalOnlyOrNoFileId) {
    return { shouldRetry: false, compatAttachments: undefined, metaLocalAttachments: [] };
  }
  const keptHubAttachments = attachments
    .filter(a => Boolean(a.file_id) && !a.local_only && !isSyntheticLocalFileId(a.file_id))
    .map(a => ({
      type: 'file' as const,
      file_id: a.file_id!,
      ...(a.name ? { name: a.name } : {}),
      ...(a.mime ? { mime: a.mime } : {}),
      ...(typeof a.size === 'number' && a.size <= MAX_UPLOAD_BYTES ? { size: a.size } : {}),
    }));
  const metaLocalAttachments = attachments.filter(a => Boolean(a.local_rel_path && a.local_node_id));
  return {
    shouldRetry: true,
    compatAttachments: keptHubAttachments.length ? keptHubAttachments : undefined,
    metaLocalAttachments,
  };
}

const VALID_HUB_FILE_ID_RE = /^[A-Za-z0-9_-]{8,64}$/;

function syntheticUiKeyForLocalRel(rel: string): string {
  let hash = 2166136261;
  for (let i = 0; i < rel.length; i++) {
    hash ^= rel.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return `local_${(hash >>> 0).toString(16).padStart(8, '0')}_${rel.length}`;
}

/**
 * 消费经同 UID / 0600 认证的本机 IPC `task_completed` 事件，提取并强校验回复本机附件：
 * - 仅接受 `event.kind === 'task_completed'`；
 * - 每条必须具备安全 POSIX `local_rel_path` 且 `local_node_id` 严格等于当前认证连接的 `authenticatedNodeId`（严禁 fail-open）。
 */
export function extractLocalIpcTaskCompletedAttachments(
  event: LocalIpcEvent,
  authenticatedNodeId: string | null | undefined,
): { taskId: string; attachments: ParsedAttachmentRef[] } | null {
  if (event.kind !== 'task_completed') return null;
  const authNodeId = typeof authenticatedNodeId === 'string' ? authenticatedNodeId.trim() : '';
  if (!authNodeId) return null;
  const taskId = (event.taskId || (typeof event.data.task_id === 'string' ? event.data.task_id : '')).trim();
  if (!taskId) return null;
  const rawList = Array.isArray(event.data.reply_attachments)
    ? event.data.reply_attachments
    : Array.isArray(event.data.attachments)
      ? event.data.attachments
      : [];
  if (!rawList.length) return null;

  const out: ParsedAttachmentRef[] = [];
  const seenRel = new Set<string>();
  for (const raw of rawList.slice(0, 20)) {
    if (!raw || typeof raw !== 'object') continue;
    const obj = raw as Record<string, unknown>;
    const localRelPath = normalizeLocalRelPath(obj.local_rel_path);
    const localNodeId = typeof obj.local_node_id === 'string' ? obj.local_node_id.trim() : '';
    if (!localRelPath || !localNodeId || localNodeId !== authNodeId) continue;
    if (seenRel.has(localRelPath)) continue;
    seenRel.add(localRelPath);

    const rawFileId = typeof obj.file_id === 'string' ? obj.file_id.trim() : '';
    const validFileId = VALID_HUB_FILE_ID_RE.test(rawFileId) && !isSyntheticLocalFileId(rawFileId)
      ? rawFileId
      : null;
    const mime = typeof obj.mime === 'string' && obj.mime.trim() ? obj.mime.trim() : undefined;
    const size = typeof obj.size === 'number' && Number.isFinite(obj.size) && obj.size >= 0
      ? Math.floor(obj.size)
      : undefined;
    const localOnly = obj.local_only === true || !validFileId ? true : undefined;
    const rawName = typeof obj.name === 'string' && obj.name.trim()
      ? obj.name.trim()
      : (localRelPath.split('/').pop() || 'attachment');
    out.push({
      fileId: validFileId ?? syntheticUiKeyForLocalRel(localRelPath),
      name: attachmentDisplayName(rawName, mime),
      ...(mime ? { mime } : {}),
      ...(size !== undefined ? { size } : {}),
      localRelPath,
      localNodeId,
      ...(localOnly ? { localOnly } : {}),
    });
  }
  return out.length ? { taskId, attachments: out } : null;
}

const MAX_IPC_REPLY_TASKS_PER_SCOPE = 50;
let activeIpcReplyScope = '';
const ipcReplyAttachmentsStore = new Map<string, ParsedAttachmentRef[]>();

/** 切换账号/网络作用域时立即清空本机 IPC `task_completed` 回复附件缓存，杜绝跨账号串台。 */
export function activateLocalIpcReplyAttachmentsScope(scope: string): void {
  const next = scope.trim();
  if (next === activeIpcReplyScope) return;
  activeIpcReplyScope = next;
  ipcReplyAttachmentsStore.clear();
}

/** 写入或合并经同机认证 IPC `task_completed` / `reply-index.json` 校验通过的回复附件，按 `task_id` 绑定（有界 ≤ 50 条）。 */
export function recordLocalIpcReplyAttachments(
  scope: string,
  taskId: string,
  refs: readonly ParsedAttachmentRef[],
): void {
  const cleanScope = scope.trim();
  const cleanTaskId = taskId.trim();
  if (!cleanScope || !cleanTaskId || !refs.length) return;
  if (cleanScope !== activeIpcReplyScope) {
    activeIpcReplyScope = cleanScope;
    ipcReplyAttachmentsStore.clear();
  }
  const existing = ipcReplyAttachmentsStore.get(cleanTaskId) ?? [];
  const merged: ParsedAttachmentRef[] = [...existing];
  for (const ref of refs) {
    const dup = merged.some(
      m =>
        (ref.localRelPath && m.localRelPath === ref.localRelPath && m.localNodeId === ref.localNodeId)
        || (!isSyntheticLocalFileId(ref.fileId) && m.fileId === ref.fileId),
    );
    if (!dup) merged.push(ref);
  }
  ipcReplyAttachmentsStore.delete(cleanTaskId);
  ipcReplyAttachmentsStore.set(cleanTaskId, merged);
  while (ipcReplyAttachmentsStore.size > MAX_IPC_REPLY_TASKS_PER_SCOPE) {
    const oldest = ipcReplyAttachmentsStore.keys().next().value;
    if (oldest === undefined) break;
    ipcReplyAttachmentsStore.delete(oldest);
  }
}

export type ReadLocalReplyIndexResult =
  | { matched: false }
  | { matched: true; ok: true; tasks: Record<string, ParsedAttachmentRef[]> }
  | { matched: true; ok: false; message: string };

/**
 * 5) 受控直读本机节点 `<project_dir>/.anet/local-attachments/reply-index.json`（前端绝不传路径）：
 *    解决老 Hub `.319` + Windows（无本机 IPC）+ 刷新/重启后 node→desktop 回复本机附件不丢失。
 */
export async function readLocalNodeReplyAttachments(
  cfg: LocalScopeConfig,
  nodeId: string | null | undefined,
  taskIds?: readonly string[],
): Promise<ReadLocalReplyIndexResult> {
  if (!canInvokeLocalAttachment(cfg, nodeId)) return { matched: false };
  const cleanNodeId = nodeId.trim();
  const cleanTaskIds = taskIds
    ?.map(id => id.trim())
    .filter(Boolean)
    .slice(0, 200);
  try {
    const raw = await invokeLocalAttachment<Record<string, unknown>>(LOCAL_REPLY_INDEX_COMMAND, {
      node_id: cleanNodeId,
      server_url: cfg.serverUrl,
      token: cfg.token,
      network_id: cfg.networkId ?? null,
      ...(cleanTaskIds?.length ? { task_ids: cleanTaskIds } : {}),
    });
    if (!raw || raw.matched !== true) return { matched: false };
    if (raw.ok !== true) {
      return {
        matched: true,
        ok: false,
        message: sanitizeLocalAttachmentError(raw.error, '无法读取本机回复附件索引'),
      };
    }
    const rawTasks = raw.tasks && typeof raw.tasks === 'object' && !Array.isArray(raw.tasks)
      ? (raw.tasks as Record<string, unknown>)
      : {};
    const tasks: Record<string, ParsedAttachmentRef[]> = {};
    for (const [taskId, entries] of Object.entries(rawTasks)) {
      const tid = taskId.trim();
      if (!tid || !Array.isArray(entries)) continue;
      const parsed = extractLocalIpcTaskCompletedAttachments(
        {
          seq: 0,
          ts: '',
          taskId: tid,
          kind: 'task_completed',
          data: { reply_attachments: entries },
        },
        cleanNodeId,
      );
      if (parsed?.attachments.length) {
        tasks[tid] = parsed.attachments;
      }
    }
    return { matched: true, ok: true, tasks };
  } catch {
    return { matched: false };
  }
}

/** 读取当前作用域下指定 `task_id` 经本机 IPC 收到的回复附件。 */
export function getLocalIpcReplyAttachments(taskId: string | null | undefined): readonly ParsedAttachmentRef[] {
  const clean = typeof taskId === 'string' ? taskId.trim() : '';
  if (!clean) return [];
  return ipcReplyAttachmentsStore.get(clean) ?? [];
}

/** 决定点击 `local_only` 图片时的打开行为：绝不弹出空白 viewer。 */
export function resolveLocalOnlyImageOpenAction(input: {
  key: string;
  name: string;
  mime?: string;
  resolvedUri?: string;
  hasLocalFile: boolean;
}): { kind: 'in_app_viewer'; image: { key: string; name: string; uri: string; mime?: string } } | { kind: 'open_local_file' } | { kind: 'noop' } {
  if (input.resolvedUri && input.resolvedUri.trim()) {
    return {
      kind: 'in_app_viewer',
      image: {
        key: input.key,
        name: input.name,
        uri: input.resolvedUri.trim(),
        ...(input.mime ? { mime: input.mime } : {}),
      },
    };
  }
  if (input.hasLocalFile) {
    return { kind: 'open_local_file' };
  }
  return { kind: 'noop' };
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
