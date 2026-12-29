// #5997 Local 体验 ⑥｜桌面端「本机创建节点」一屏极速创建纯逻辑。
//
// 严格遵循 ANet负责人 审定口径与 3 条硬标准：
// 1. 本机 daemon 自动识别并置顶为「这台电脑（本机）」默认主机；
// 2. 自动探测并按就绪态排序本机可用 AI 运行时；
// 3. 默认名按 AI + 序号自动生成（符合 checkNodeName 无空格规则，如 Claude助手1 / Claude助手2），预填可回车直建；
// 4. 工作目录默认自动创建，原生系统文件夹选择框（tauri-plugin-dialog open）与最近目录记忆收在「更多选项」；
// 5. 首次安装本机后台服务前弹 1 句人话确认（LOCAL_DAEMON_CONFIRM_TEXT），确认后记住不再询问；
// 6. 本机已装 daemon 时 2 次点击直达新节点聊天页。
// 纯逻辑，不 import react-native。

import type { HostSupervisorDaemon } from './api';
import { isTauriDesktop } from './desktop-download';
import type { LocalDaemonScan } from './local-daemon';
import { checkNodeName, normalizeNodeName, NODE_NAME_HINT, type NodeNameCheck } from './node-name';
import { readinessFor, type ReadinessState } from './runtime-readiness';
import { INSTALLABLE_CODEX_RUNTIME_ID } from './runtime-install-api';
import {
  evaluateCodexInstallEligibility,
  isCodexInstallUnconfirmedGate,
  type OperatorInstallAuth,
  type RuntimeInstallEntry,
} from './runtime-install-model';
import { unavailableAiCommand } from './unavailable-ai-reason';
import { daemonHostPlatform, daemonWindowsRuntimeBoundaries } from './windows-runtime-boundaries';

export const LOCAL_DAEMON_CONFIRM_TEXT = '将在这台电脑上安装 ANet 后台服务，用于运行 AI';
export const LOCAL_DAEMON_CONFIRMED_KEY = 'anet_local_daemon_install_confirmed_v1';
const RECENT_WORKDIRS_KEY_PREFIX = 'anet_quick_create_recent_workdirs_v1:';
const RECENT_WORKDIRS_MAX = 5;

export interface QuickCreateRuntimeDef {
  id: string;
  label: string;
  /** 自动起名前缀（无空格，确保满足 Hub checkNodeName 规则）。 */
  namePrefix: string;
  models: string[];
  subtitle: string;
  /** 收拢到「更多选项 → 高级 / 兼容模式」的旧/兼容运行时（不与主推荐项并列）。 */
  advanced?: boolean;
  advancedOf?: string;
}

/** 一屏创建的 AI 运行时目录（主路径扶正 codex-app-server，旧 codex-sdk 收进高级/兼容折叠）。 */
export const QUICK_CREATE_RUNTIMES: readonly QuickCreateRuntimeDef[] = [
  { id: 'claude-agent-sdk', label: 'Claude Agent SDK', namePrefix: 'Claude', models: ['deepseek-v4-pro', 'MiniMax-M3', 'claude-sonnet-4-6', 'claude-opus-4-x'], subtitle: '托管 API / 密钥模式' },
  { id: 'claude-code-cli', label: 'Claude Code', namePrefix: 'Claude', models: [], subtitle: '复用本机 Claude 登录' },
  { id: 'codex-app-server', label: 'Codex（推荐）', namePrefix: 'Codex', models: [], subtitle: '支持流式过程 / 停止 / 插话 / 登录管理' },
  { id: 'antigravity-acp', label: 'Antigravity', namePrefix: 'Antigravity', models: ['gemini-4-neon-high', 'gemini-4-neon-xhigh', 'gemini-4-neon-medium', 'gemini-4-neon-low', 'gemini-4-carbon-medium', 'gemini-4-carbon-high', 'gemini-4-carbon-low', 'gemini-4-argon-medium', 'gemini-4-argon-high', 'gemini-4-argon-low', 'gemini-4-hydrogen-high', 'gemini-4-hydrogen-xhigh', 'gemini-4-hydrogen-medium', 'gemini-4-hydrogen-low', 'gemini-pro-orchestrator', 'gemini-pro-orchestrator-neon', 'gemini-pro-orchestrator-argon', 'gemini-3.8-flash-high', 'gemini-3.8-flash-medium', 'gemini-3.8-flash-low', 'claude-opus-5-5-low', 'claude-opus-5-5-medium', 'claude-opus-5-5-high', 'claude-sonnet-5-5-low', 'claude-sonnet-5-5-medium', 'claude-sonnet-5-5-high', 'gpt-oss-120b-medium'], subtitle: 'Google 账号登录（ACP）' },
  { id: 'opencode-cli', label: 'OpenCode', namePrefix: 'OpenCode', models: ['opencode/mimo-v2.6-flash-free', 'opencode/north-mini-code-free'], subtitle: '自带免费模型，开箱即用' },
  { id: 'grok-build-acp', label: 'Grok', namePrefix: 'Grok', models: ['grok-build'], subtitle: 'Grok ACP 运行时' },
  { id: 'pi-cli', label: 'Pi', namePrefix: 'Pi', models: [], subtitle: 'Pi Coding Agent（轻量多模型编码代理）' },
  { id: 'codex-sdk', label: 'Codex SDK（兼容模式）', namePrefix: 'Codex', models: [], subtitle: '无停止、无本机实时流；模型可留空跟随账号默认或手填', advanced: true, advancedOf: 'codex-app-server' },
];

export function primaryQuickCreateRuntimes<T extends { advanced?: boolean }>(list: readonly T[]): T[] {
  return list.filter(r => !r.advanced);
}

export function advancedQuickCreateRuntimes<T extends { advanced?: boolean }>(list: readonly T[]): T[] {
  return list.filter(r => !!r.advanced);
}

export interface OrderedDaemonItem {
  daemon: HostSupervisorDaemon;
  isLocal: boolean;
  readyToCreate: boolean;
  displayLabel: string;
}

function normalizeHost(host: string | null | undefined): string {
  return (host ?? '').trim().toLowerCase().replace(/\.local$/i, '');
}

/** 判定某台 host_supervisor 是否就是当前这台电脑（本机）。 */
export function isLocalDaemonMatch(
  daemon: Pick<HostSupervisorDaemon, 'daemon_node_id' | 'alias' | 'hostname'>,
  scan: Pick<LocalDaemonScan, 'nodeId' | 'daemonName' | 'hostname' | 'localDaemonIds'> | null | undefined,
): boolean {
  if (!scan) return false;
  if (scan.nodeId && daemon.daemon_node_id === scan.nodeId) return true;
  if (Array.isArray(scan.localDaemonIds) && scan.localDaemonIds.includes(daemon.daemon_node_id)) return true;
  const localHost = normalizeHost(scan.hostname);
  const daemonHost = normalizeHost(daemon.hostname);
  if (localHost && daemonHost && localHost === daemonHost) return true;
  if (scan.daemonName && daemon.alias === scan.daemonName && !daemonHost) return true;
  return false;
}

/** 将本机 daemon 置顶，其次按「在线可建 > 在线 > 名称」排序。 */
export function orderDaemonsLocalFirst(
  daemons: readonly HostSupervisorDaemon[],
  scan: Pick<LocalDaemonScan, 'nodeId' | 'daemonName' | 'hostname' | 'localDaemonIds'> | null | undefined,
): OrderedDaemonItem[] {
  const items: OrderedDaemonItem[] = daemons.map(daemon => {
    const isLocal = isLocalDaemonMatch(daemon, scan);
    const readyToCreate = daemon.online === true && daemon.can_create_nodes !== false;
    const displayLabel = isLocal
      ? '这台电脑（本机）'
      : daemon.alias || daemon.hostname || daemon.daemon_node_id;
    return { daemon, isLocal, readyToCreate, displayLabel };
  });
  return items.sort((a, b) => {
    if (a.isLocal !== b.isLocal) return a.isLocal ? -1 : 1;
    if (a.readyToCreate !== b.readyToCreate) return a.readyToCreate ? -1 : 1;
    const aOnline = a.daemon.online === true ? 1 : 0;
    const bOnline = b.daemon.online === true ? 1 : 0;
    if (aOnline !== bOnline) return bOnline - aOnline;
    return (a.daemon.alias || '').localeCompare(b.daemon.alias || '');
  });
}

/** 默认首选主机：优先本机可建 → 本机 → 远程可建 → 第一台。 */
export function pickDefaultDaemon(ordered: readonly OrderedDaemonItem[]): OrderedDaemonItem | null {
  return (
    ordered.find(x => x.isLocal && x.readyToCreate)
    ?? ordered.find(x => x.isLocal)
    ?? ordered.find(x => x.readyToCreate)
    ?? ordered[0]
    ?? null
  );
}

export type QuickRuntimeStatus = 'ready' | 'available' | 'unavailable';

export interface ClassifiedQuickRuntime {
  def: QuickCreateRuntimeDef;
  status: QuickRuntimeStatus;
  selectable: boolean;
  badgeText: string;
  reason: string | null;
  /** Whether the host declares support for this runtime (or omitted runtimes_supported). */
  supported: boolean;
  /** Normalized runtime_readiness state when reported; null when unmeasured or unsupported. */
  readinessState: ReadinessState | null;
  /** #6240: True when host reports OpenCode V2 only (never send legacy V1 quick-create request). */
  opencodeV2Only?: boolean;
}

// ── #6240: OpenCode V1/V2 代际识别 + Codex 显式执行权限选择 ──

export interface OpenCodeV2OnlyInfo {
  detectedVersion: string | null;
  isSharedV2Only: boolean;
  title: string;
  detail: string;
}

/**
 * #6240 — 判断宿主机是否仅检测到 OpenCode V2（或 Windows 共享 V2 Server），而非兼容 V1。
 * 只要命中 V2-only 特征，本机快速创建绝不向该主机发送旧 V1 创建请求，也不自动放宽授权，
 * 而是解释 V1/V2 代际差异并导向完整高级向导。
 */
export function detectOpenCodeV2Only(
  daemon: HostSupervisorDaemon | null | undefined,
): OpenCodeV2OnlyInfo | null {
  if (!daemon) return null;
  const winBoundaries = daemonWindowsRuntimeBoundaries(daemon);
  const winOpencode = winBoundaries?.['opencode-cli'];
  const raw = daemon.runtime_readiness?.['opencode-cli'];
  const version = typeof raw?.version === 'string' && raw.version.trim() ? raw.version.trim() : null;
  const reason = typeof raw?.reason === 'string' ? raw.reason.trim() : '';

  const isSharedV2Only = winOpencode?.kind === 'cli_shared_v2_only';
  const versionIsV2 = Boolean(version && /^v?2(?:\.|$)/i.test(version));
  const reasonMentionsV2Only = Boolean(
    reason
    && (
      /\bopencode\s*v2\b/i.test(reason)
      || /仅.*v2|v2\s*only|共享.*v2|opencode-shared-server|shared\s*v2/i.test(reason)
      || (/\bv2\b/i.test(reason) && !/\bv1\b/i.test(reason))
    ),
  );

  if (!isSharedV2Only && !versionIsV2 && !reasonMentionsV2Only) return null;

  if (isSharedV2Only) {
    return {
      detectedVersion: version,
      isSharedV2Only: true,
      title: '当前主机仅支持 OpenCode V2 共享服务',
      detail: '本机快速创建仅支持旧版 OpenCode V1；当前 Windows 主机不支持 V1 或自动托管启动，请前往高级向导查看 V2 接入说明（需显式确认本地工具权限，不会自动授权）。',
    };
  }
  const verLabel = version ? `（检测到 ${version}）` : '';
  return {
    detectedVersion: version,
    isSharedV2Only: false,
    title: `检测到 OpenCode V2${verLabel}，不混用旧版 V1`,
    detail: '本机快速创建仅发送 OpenCode V1 兼容请求；当前主机为 OpenCode V2 代际，为避免协议混用或静默放宽本地工具授权，请前往高级向导显式选择 V2 并确认权限。',
  };
}

export type QuickCreateCodexPermissionMode = 'safe' | 'auto_execute';

/** #6240 — Codex 快速创建默认使用安全受限模式，取消静默自动执行权限。 */
export const DEFAULT_QUICK_CREATE_CODEX_PERMISSION: QuickCreateCodexPermissionMode = 'safe';

export function isCodexQuickCreateRuntime(runtimeId: string | null | undefined): boolean {
  return runtimeId === 'codex-app-server' || runtimeId === 'codex-sdk';
}

export function codexAutoExecuteForMode(mode: QuickCreateCodexPermissionMode): boolean {
  return mode === 'auto_execute';
}

export interface QuickCreateCodexPermissionOption {
  mode: QuickCreateCodexPermissionMode;
  label: string;
  scopeDescription: string;
}

export const QUICK_CREATE_CODEX_PERMISSION_OPTIONS: readonly QuickCreateCodexPermissionOption[] = [
  {
    mode: 'safe',
    label: '安全模式（默认）',
    scopeDescription: '按受限权限运行，不附加跳过确认或完全访问参数；适合首次验证与常规对话。',
  },
  {
    mode: 'auto_execute',
    label: '自动执行（完全访问）',
    scopeDescription: '允许 Codex 自动读写工作目录并执行本地命令、无需逐次确认（danger-full-access）；请仅在可信目录勾选。',
  },
];

export function codexPermissionScopeDescription(mode: QuickCreateCodexPermissionMode): string {
  return (
    QUICK_CREATE_CODEX_PERMISSION_OPTIONS.find(o => o.mode === mode)?.scopeDescription
    ?? QUICK_CREATE_CODEX_PERMISSION_OPTIONS[0]!.scopeDescription
  );
}

/** 自动探测并按就绪度排序当前主机的可用 AI 运行时。 */
export function classifyRuntimesForDaemon(
  daemon: HostSupervisorDaemon | null | undefined,
  catalog: readonly QuickCreateRuntimeDef[] = QUICK_CREATE_RUNTIMES,
  install?: Pick<RuntimeInstallEntry, 'phase'>,
): ClassifiedQuickRuntime[] {
  if (!daemon) {
    return catalog.map(def => ({
      def,
      status: 'available',
      selectable: true,
      badgeText: '可选',
      reason: null,
      supported: true,
      readinessState: null,
    }));
  }
  const supported = daemon.runtimes_supported;
  const declared = Array.isArray(supported) && supported.length > 0;
  const boundaries = daemonWindowsRuntimeBoundaries(daemon);
  const opencodeV2Info = detectOpenCodeV2Only(daemon);
  const rows: ClassifiedQuickRuntime[] = catalog.map(def => {
    // The host's explicit create restriction takes precedence over stale readiness,
    // including the install/login paths and the compatible Codex SDK row.
    const isSupported = (!declared || supported!.includes(def.id))
      && boundaries?.[def.id]?.daemon_create_supported !== false
      && daemon.runtime_readiness?.[def.id]?.state !== 'unsupported_version';
    if (!isSupported) {
      return {
        def,
        status: 'unavailable',
        selectable: false,
        badgeText: '未支持',
        reason: '该主机暂不支持此运行时',
        supported: false,
        readinessState: null,
      };
    }
    if (def.id === 'opencode-cli' && opencodeV2Info) {
      return {
        def,
        status: 'unavailable',
        selectable: false,
        badgeText: '仅 V2',
        reason: opencodeV2Info.detail,
        supported: true,
        readinessState: readinessFor(daemon, def.id).state,
        opencodeV2Only: true,
      };
    }
    const r = readinessFor(daemon, def.id);
    // A stale host list must not turn an unconfirmed install into a selectable radio.
    if (def.id === INSTALLABLE_CODEX_RUNTIME_ID && isCodexInstallUnconfirmedGate(install)) {
      return {
        def, status: 'unavailable', selectable: false, badgeText: '确认中',
        supported: true, reason: '安装结果待确认', readinessState: r.state,
      };
    }
    if (!r.selectable) {
      return {
        def,
        status: 'unavailable',
        selectable: false,
        badgeText: r.state === 'not_logged_in' ? '未登录' : '未就绪',
        reason: r.note ?? '本机未安装或未登录',
        supported: true,
        readinessState: r.state,
      };
    }
    if (r.state === 'ready') {
      return {
        def,
        status: 'ready',
        selectable: true,
        badgeText: '已就绪',
        reason: r.sharedLoginWarning ?? null,
        supported: true,
        readinessState: r.state,
      };
    }
    if (r.cliDetected) {
      return {
        def,
        status: 'ready',
        selectable: true,
        badgeText: '已检测到',
        reason: r.sharedLoginWarning ?? null,
        supported: true,
        readinessState: r.state,
      };
    }
    return {
      def,
      status: 'available',
      selectable: true,
      badgeText: '可用',
      reason: r.note ?? null,
      supported: true,
      readinessState: r.state,
    };
  });
  const rank: Record<QuickRuntimeStatus, number> = { ready: 0, available: 1, unavailable: 2 };
  return rows.sort((a, b) => rank[a.status] - rank[b.status]);
}

/** A legacy desktop scan may identify Windows for guidance only. Never grant or
 * revoke a runtime based on the client OS, hostname, or a shared daemon alias. */
export function windowsQuickCreateAlternatives(
  daemon: HostSupervisorDaemon | null,
  classified: readonly ClassifiedQuickRuntime[],
  scan: Pick<LocalDaemonScan, 'nodeId' | 'localDaemonIds'> | null,
  windowsDesktop: boolean,
): string[] {
  if (!daemon) return [];
  const platform = daemonHostPlatform(daemon);
  const id = daemon.daemon_node_id;
  const localMatch = windowsDesktop && !!id && (scan?.nodeId === id || scan?.localDaemonIds?.includes(id));
  if (platform ? platform !== 'win32' : !localMatch && !daemonWindowsRuntimeBoundaries(daemon)) return [];
  const missing = (id: string) => classified.some(row => row.def.id === id && !row.supported);
  const tools: string[] = [];
  if (missing('codex-app-server') && missing('codex-sdk')) tools.push('Codex');
  if (missing('opencode-cli')) tools.push('OpenCode');
  return tools;
}

export function pickRecommendedRuntime(classified: readonly ClassifiedQuickRuntime[]): ClassifiedQuickRuntime | null {
  const primary = classified.filter(x => !x.def.advanced);
  return (
    primary.find(x => x.status === 'ready')
    ?? primary.find(x => x.selectable)
    ?? classified.find(x => x.status === 'ready')
    ?? classified.find(x => x.selectable)
    ?? primary.find(x => x.supported)
    ?? classified.find(x => x.supported)
    ?? null
  );
}

/**
 * ANet负责人 硬标准 1：按 AI 加序号自动生成默认名（如「Claude助手1」「Claude助手2」），
 * 避开已有节点别名（大小写不敏感），且严格通过 Hub checkNodeName（不含空格）。
 */
export function suggestDefaultNodeName(
  runtimeId: string,
  existingAliases: readonly string[],
  catalog: readonly QuickCreateRuntimeDef[] = QUICK_CREATE_RUNTIMES,
): string {
  const def = catalog.find(r => r.id === runtimeId);
  const prefix = `${def?.namePrefix ?? 'AI'}助手`;
  const used = new Set(existingAliases.map(a => normalizeNodeName(a).toLowerCase()).filter(Boolean));
  for (let n = 1; n <= 999; n++) {
    const candidate = `${prefix}${n}`;
    if (!used.has(candidate.toLowerCase()) && checkNodeName(candidate).ok) {
      return candidate;
    }
  }
  return `${prefix}${Date.now() % 10000}`;
}

/**
 * ANet负责人 硬标准 2：首次安装本机后台服务前弹 1 句人话确认；
 * 若已安装过 profile 或已确认过，则不再重复询问。
 */
export function needsLocalDaemonInstallConfirm(
  scan: Pick<LocalDaemonScan, 'profileExists'> | null | undefined,
  alreadyConfirmed: boolean,
): boolean {
  if (scan?.profileExists) return false;
  return !alreadyConfirmed;
}

export function loadLocalDaemonInstallConfirmed(): boolean {
  try {
    return globalThis.localStorage?.getItem(LOCAL_DAEMON_CONFIRMED_KEY) === '1';
  } catch {
    return false;
  }
}

export function markLocalDaemonInstallConfirmed(): void {
  try {
    globalThis.localStorage?.setItem(LOCAL_DAEMON_CONFIRMED_KEY, '1');
  } catch { /* ignore storage unavailable */ }
}

/** 人话解释本机 daemon 启动/安装失败原因与下一步建议。 */
export function friendlyLocalDaemonError(rawError: string | null | undefined): { summary: string; nextStep: string } {
  const raw = (rawError ?? '').trim();
  const lower = raw.toLowerCase();
  if (!raw) {
    return {
      summary: '本机后台服务暂时没有响应',
      nextStep: '请点击「重试」再次拉起；若仍失败可展开详情查看日志。',
    };
  }
  if (lower.includes('incompatible') || lower.includes('hub >=')) {
    return {
      summary: '当前服务器 Hub 版本较旧，暂不支持桌面端一键拉起本机服务',
      nextStep: '请先将服务器 Hub 升级到最新版本，或切换其他可用服务器。',
    };
  }
  if (lower.includes('timeout') || lower.includes('超时') || lower.includes('etimedout') || lower.includes('enotfound') || lower.includes('network')) {
    return {
      summary: '下载组件或连接服务器超时',
      nextStep: '请检查网络连接或代理设置后点击「重试」。',
    };
  }
  if (lower.includes('正在安装')) {
    return {
      summary: '本机后台服务正在安装中',
      nextStep: '请稍等当前安装完成后再试。',
    };
  }
  if (lower.includes('401') || lower.includes('403') || lower.includes('unauthorized') || lower.includes('凭据')) {
    return {
      summary: '当前账号登录态已过期或无权限注册本机服务',
      nextStep: '请重新登录当前账号后点击「重试」。',
    };
  }
  if (lower.includes('90 秒内') || lower.includes('未确认在线')) {
    return {
      summary: '本机服务已安装，但 90 秒内尚未成功连上服务器',
      nextStep: '请检查当前网络是否能访问服务器地址，然后点击「重试」或展开日志排查。',
    };
  }
  return {
    summary: raw.length > 90 ? `${raw.slice(0, 90)}…` : raw,
    nextStep: '可以点击「重试」，或展开下方详细日志查看具体报错步骤。',
  };
}

// ── 原生系统文件夹选择器 + 最近目录记忆（收在「更多选项」）──

type DirectoryPickerFn = (defaultPath?: string) => Promise<string | null>;
let testDirectoryPicker: DirectoryPickerFn | null = null;

export function setDirectoryPickerForTest(fn: DirectoryPickerFn | null): void {
  testDirectoryPicker = fn;
}

export async function pickNativeDirectory(defaultPath?: string): Promise<string | null> {
  if (testDirectoryPicker) return testDirectoryPicker(defaultPath);
  if (!isTauriDesktop()) return null;
  try {
    const { open } = await import('@tauri-apps/plugin-dialog');
    const selected = await open({
      directory: true,
      multiple: false,
      defaultPath: defaultPath?.trim() || undefined,
      title: '选择节点工作目录',
    });
    if (typeof selected === 'string' && selected.trim()) return selected.trim();
    if (Array.isArray(selected) && typeof selected[0] === 'string' && selected[0].trim()) {
      return selected[0].trim();
    }
    return null;
  } catch {
    return null;
  }
}

export function loadRecentWorkdirs(scopeKey: string): string[] {
  try {
    const raw = globalThis.localStorage?.getItem(`${RECENT_WORKDIRS_KEY_PREFIX}${scopeKey}`);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter((x): x is string => typeof x === 'string' && x.trim().length > 0).slice(0, RECENT_WORKDIRS_MAX);
  } catch {
    return [];
  }
}

export function rememberRecentWorkdir(scopeKey: string, dir: string): string[] {
  const clean = dir.trim();
  const prev = loadRecentWorkdirs(scopeKey);
  if (!clean) return prev;
  const next = [clean, ...prev.filter(x => x !== clean)].slice(0, RECENT_WORKDIRS_MAX);
  try {
    globalThis.localStorage?.setItem(`${RECENT_WORKDIRS_KEY_PREFIX}${scopeKey}`, JSON.stringify(next));
  } catch { /* ignore */ }
  return next;
}

// ── #6166 Apple-minimal LocalQuickCreate pure display, state, keyboard, and WCAG helpers ──

/** Seven permanent noise phrases removed by #6166 (guarded by unit tests & Playwright drive). */
export const QUICK_CREATE_FORBIDDEN_NOISE_PHRASES: readonly string[] = [
  '选好 AI 直接创建，上线后自动进入聊天',
  '无需敲终端命令',
  '无需敲任何终端命令',
  '已自动优先勾选本机就绪的运行时',
  '已自动起好名字，可直接回车创建',
  NODE_NAME_HINT,
  '工作目录默认自动创建',
  '默认自动创建此目录',
  '本机优先',
];

/** Only a supported primary Codex row opens setup. The form may already be ready for a different AI. */
export function quickCodexSetupAction(
  item: ClassifiedQuickRuntime,
  install: Pick<RuntimeInstallEntry, 'phase'>,
  setup: Pick<QuickCreatePrimaryAction, 'canOneClickCodexInstall' | 'canInAppCodexLogin'>,
) {
  if (item.def.id !== INSTALLABLE_CODEX_RUNTIME_ID || !item.supported || item.selectable) return null;
  if (install.phase === 'unconfirmed') return 'setup.cli.refresh';
  if (isCodexInstallUnconfirmedGate(install)) return 'setup.cli.installing';
  if (item.readinessState === 'not_logged_in') return setup.canInAppCodexLogin ? 'setup.cli.loginAction' : 'setup.cli.loginGuide';
  if (item.readinessState !== 'missing_cli') return null;
  if (!setup.canOneClickCodexInstall) return 'setup.cli.installGuide';
  return install.phase === 'failed' ? 'setup.cli.retryInstall' : 'setup.cli.installAction';
}

/** Concise 13/18 short reason shown for unavailable runtime rows (no green ready pills). */
export function shortUnavailableRuntimeReason(item: ClassifiedQuickRuntime): string {
  if (item.opencodeV2Only || item.badgeText === '仅 V2') return '仅 V2 · 请用高级向导';
  if (item.badgeText === '未登录') return '需登录';
  const raw = (item.reason ?? '').trim();
  if (/登录|login|auth|未认证/i.test(raw)) return '需登录';
  if (/未安装|missing|找不到|not found|未检测到|command not found/i.test(raw)) return '未安装';
  if (item.badgeText === '未支持' || /不支持/.test(raw)) return '暂不支持';
  if (raw.length > 0 && raw.length <= 12) return raw;
  return '暂不可用';
}

export interface PartitionedQuickCreateRuntimes {
  /** Primary (non-advanced) runtimes supported by this host; codex-sdk never mixes here. */
  primaryItems: ClassifiedQuickRuntime[];
  /** Selectable advanced/compatible runtimes (e.g. codex-sdk). */
  advancedSelectable: ClassifiedQuickRuntime[];
  /** True when zero primary runtimes are selectable and at least one compatible runtime is selectable. */
  onlyCompatibleSelectable: boolean;
}

/**
 * Split classified runtimes into the primary single-column list and advanced/compatible section.
 * - Unsupported runtimes (`badgeText === '未支持'`) are excluded so 4/5/6 host declarations map cleanly.
 * - `advanced` runtimes (`codex-sdk`) are NEVER mixed into `primaryItems`.
 * - When `onlyCompatibleSelectable` is true, the UI explicitly expands the compatible section
 *   so the user sees the real `Codex SDK（兼容模式）` option instead of a hidden selection.
 */
export function partitionQuickCreateRuntimes(
  classified: readonly ClassifiedQuickRuntime[],
): PartitionedQuickCreateRuntimes {
  const primaryItems = classified.filter(r => !r.def.advanced && r.supported);
  const advancedSelectable = classified.filter(r => !!r.def.advanced && r.selectable);
  const hasSelectablePrimary = primaryItems.some(r => r.selectable);
  const onlyCompatibleSelectable = !hasSelectablePrimary && advancedSelectable.length > 0;
  return { primaryItems, advancedSelectable, onlyCompatibleSelectable };
}

export type QuickCreateHostPhase =
  | 'loading'
  | 'load_error'
  | 'ready'
  | 'local_offline'
  | 'online_blocked'
  | 'remote_offline';

export interface QuickCreateHostView {
  phase: QuickCreateHostPhase;
  screenTitle: '在本机新建节点' | '新建节点';
  hostRowLabel: string;
  showHostSwitch: boolean;
  readyRemoteAlternatives: OrderedDaemonItem[];
  otherReadyAlternatives: OrderedDaemonItem[];
  canShowForm: boolean;
}

export function resolveQuickCreateHostView(input: {
  loading: boolean;
  loadError: string | null;
  selectedItem: OrderedDaemonItem | null;
  orderedDaemons: readonly OrderedDaemonItem[];
}): QuickCreateHostView {
  const { loading, loadError, selectedItem, orderedDaemons } = input;
  const isRemoteSelected = Boolean(selectedItem && !selectedItem.isLocal);
  const screenTitle: '在本机新建节点' | '新建节点' = isRemoteSelected ? '新建节点' : '在本机新建节点';
  const hostRowLabel = selectedItem
    ? (selectedItem.isLocal ? '这台电脑' : selectedItem.displayLabel)
    : '这台电脑';
  const showHostSwitch = orderedDaemons.length > 1;
  const readyRemoteAlternatives = orderedDaemons.filter(x => !x.isLocal && x.readyToCreate);
  const otherReadyAlternatives = orderedDaemons.filter(
    x => x.readyToCreate && (!selectedItem || x.daemon.daemon_node_id !== selectedItem.daemon.daemon_node_id),
  );

  let phase: QuickCreateHostPhase;
  if (loading) {
    phase = 'loading';
  } else if (loadError) {
    phase = 'load_error';
  } else if (!selectedItem) {
    phase = 'local_offline';
  } else if (selectedItem.daemon.online === true && selectedItem.daemon.can_create_nodes !== false) {
    phase = 'ready';
  } else if (selectedItem.daemon.online === true && selectedItem.daemon.can_create_nodes === false) {
    phase = 'online_blocked';
  } else if (selectedItem.isLocal) {
    phase = 'local_offline';
  } else {
    phase = 'remote_offline';
  }

  return {
    phase,
    screenTitle,
    hostRowLabel,
    showHostSwitch,
    readyRemoteAlternatives,
    otherReadyAlternatives,
    canShowForm: phase === 'ready',
  };
}

// ── #6237: Actionable next-step CTA when host is ready but zero AIs are selectable ──

export type QuickCreatePrimaryActionKind = 'create' | 'login' | 'install' | 'ways';

export interface QuickCreateRecoveryStep {
  runtimeId: string;
  label: string;
  state: ReadinessState | null;
  reason: string;
  command: string | null;
  canOneClickInstall: boolean;
  canInAppCodexLogin: boolean;
}

export interface QuickCreatePrimaryAction {
  kind: QuickCreatePrimaryActionKind;
  /** Visible primary CTA text: 「创建节点」|「登录」|「安装」|「查看可用方式」. */
  label: '创建节点' | '登录' | '安装' | '查看可用方式';
  /** Best unready runtime to address first when kind is 'login' or 'install'. */
  targetRuntime: ClassifiedQuickRuntime | null;
  /** True only when Codex one-click install satisfies all #6197 eligibility gates. */
  canOneClickCodexInstall: boolean;
  /** True when Codex is a login target and transport allows managed device-auth login. */
  canInAppCodexLogin: boolean;
  /** Short human-readable heading displayed inside the inline recovery panel. */
  headline: string;
  /** Ordered concrete recovery steps for the unready runtimes. */
  steps: QuickCreateRecoveryStep[];
}

const LOGIN_PRIORITY = ['codex-app-server', 'claude-code-cli', 'antigravity-acp', 'grok-build-acp', 'pi-cli', 'codex-sdk'] as const;
const INSTALL_PRIORITY = ['codex-app-server', 'claude-code-cli', 'opencode-cli', 'antigravity-acp', 'grok-build-acp', 'pi-cli', 'codex-sdk'] as const;

function pickPrioritizedRuntime(
  candidates: readonly ClassifiedQuickRuntime[],
  priority: readonly string[],
): ClassifiedQuickRuntime | null {
  for (const id of priority) {
    const hit = candidates.find(item => item.def.id === id);
    if (hit) return hit;
  }
  return candidates.find(item => !item.def.advanced) ?? candidates[0] ?? null;
}

/**
 * #6237 — Resolve the primary CTA & executable next-step recovery plan.
 * - Whenever at least one AI runtime is selectable, keeps the standard 「创建节点」 CTA.
 * - When the host is online & ready to create but ZERO AIs are selectable, replaces the dead
 *   「创建节点」 button with 「登录」, 「安装」, or 「查看可用方式」 based on measured readiness.
 */
export function resolveQuickCreatePrimaryAction(input: {
  classified: readonly ClassifiedQuickRuntime[];
  daemon?: HostSupervisorDaemon | null;
  auth?: OperatorInstallAuth | null;
  installEntry?: Pick<RuntimeInstallEntry, 'phase'> | null;
  allowInAppCodexLogin?: boolean;
}): QuickCreatePrimaryAction {
  const { classified, daemon, auth, installEntry, allowInAppCodexLogin = false } = input;
  if (classified.some(item => item.selectable)) {
    return {
      kind: 'create',
      label: '创建节点',
      targetRuntime: null,
      canOneClickCodexInstall: false,
      canInAppCodexLogin: false,
      headline: '',
      steps: [],
    };
  }

  const supportedUnready = classified.filter(item => item.supported && !item.selectable);
  const primarySupportedUnready = supportedUnready.filter(item => !item.def.advanced);
  const pool = primarySupportedUnready.length > 0 ? primarySupportedUnready : supportedUnready;

  const loginCandidates = pool.filter(item => item.readinessState === 'not_logged_in');
  const installCandidates = pool.filter(item => item.readinessState === 'missing_cli');
  const otherCandidates = pool.filter(item => item.readinessState !== 'not_logged_in' && item.readinessState !== 'missing_cli');

  const codexInstallItem = installCandidates.find(item => item.def.id === INSTALLABLE_CODEX_RUNTIME_ID) ?? null;
  const canOneClickCodexInstall = Boolean(
    daemon
    && codexInstallItem
    && auth
    && evaluateCodexInstallEligibility({
      runtimeId: INSTALLABLE_CODEX_RUNTIME_ID,
      daemon,
      supported: true,
      readinessState: 'missing_cli',
      auth,
      installEntry,
    }).canInstall,
  );

  const buildStep = (item: ClassifiedQuickRuntime): QuickCreateRecoveryStep => ({
    runtimeId: item.def.id,
    label: item.def.label,
    state: item.readinessState,
    reason: (item.reason ?? '').trim() || shortUnavailableRuntimeReason(item),
    command: item.opencodeV2Only ? null : (unavailableAiCommand(item.def.id, item.readinessState) ?? null),
    canOneClickInstall: item.def.id === INSTALLABLE_CODEX_RUNTIME_ID && canOneClickCodexInstall,
    canInAppCodexLogin: allowInAppCodexLogin
      && item.readinessState === 'not_logged_in'
      && (item.def.id === 'codex-app-server' || item.def.id === 'codex-sdk'),
  });

  if (loginCandidates.length > 0) {
    const target = pickPrioritizedRuntime(loginCandidates, LOGIN_PRIORITY);
    const ordered = target
      ? [target, ...loginCandidates.filter(x => x.def.id !== target.def.id)]
      : loginCandidates;
    const canInAppCodexLogin = Boolean(
      allowInAppCodexLogin
      && ordered.some(x => x.def.id === 'codex-app-server' || x.def.id === 'codex-sdk'),
    );
    return {
      kind: 'login',
      label: '登录',
      targetRuntime: target,
      canOneClickCodexInstall: false,
      canInAppCodexLogin,
      headline: target ? `先登录 ${target.def.label}，授权后即可创建节点` : '先登录已安装的 AI，授权后即可创建节点',
      steps: ordered.map(buildStep),
    };
  }

  if (installCandidates.length > 0) {
    const target = pickPrioritizedRuntime(installCandidates, INSTALL_PRIORITY);
    const ordered = target
      ? [target, ...installCandidates.filter(x => x.def.id !== target.def.id)]
      : installCandidates;
    return {
      kind: 'install',
      label: '安装',
      targetRuntime: target,
      canOneClickCodexInstall,
      canInAppCodexLogin: false,
      headline: canOneClickCodexInstall
        ? '可一键安装 Codex（推荐），完成后即可创建节点'
        : target
          ? `先在本机安装 ${target.def.label}，完成后重新检测`
          : '先在本机安装一个 AI 工具，完成后重新检测',
      steps: ordered.map(buildStep),
    };
  }

  const target = otherCandidates[0] ?? null;
  const opencodeV2Only = pool.some(item => item.opencodeV2Only);
  return {
    kind: 'ways',
    label: '查看可用方式',
    targetRuntime: target,
    canOneClickCodexInstall: false,
    canInAppCodexLogin: false,
    headline: opencodeV2Only
      ? '检测到仅 OpenCode V2（不混用 V1），请前往高级向导显式选择 V2 并确认授权'
      : '当前主机暂无可直接使用的 AI，可通过以下方式继续',
    steps: pool.map(buildStep),
  };
}

/** Show concrete name validation error ONLY after blur or failed submit attempt. */
export function shouldShowNameError(input: {
  nameTouched: boolean;
  submitAttempted: boolean;
  nameCheck: NodeNameCheck;
}): boolean {
  return (input.nameTouched || input.submitAttempted) && !input.nameCheck.ok;
}

/** Keyboard ArrowUp/ArrowDown/ArrowLeft/ArrowRight radio cycling across selectable runtimes. */
export function nextSelectableRuntimeId(
  items: readonly ClassifiedQuickRuntime[],
  currentId: string | null | undefined,
  delta: 1 | -1,
): string | null {
  const selectable = items.filter(r => r.selectable);
  if (selectable.length === 0) return null;
  const idx = selectable.findIndex(r => r.def.id === currentId);
  if (idx < 0) return selectable[0]!.def.id;
  const nextIdx = (idx + delta + selectable.length) % selectable.length;
  return selectable[nextIdx]!.def.id;
}

// ── WCAG 2.1 contrast math & deterministic high-contrast semantic fallback (DoD 5) ──

interface RgbTuple { r: number; g: number; b: number }

function parseHexColor(hex: string): RgbTuple | null {
  const m = /^#([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(hex.trim());
  if (!m) return null;
  const raw = m[1]!;
  const full = raw.length === 3
    ? `${raw[0]}${raw[0]}${raw[1]}${raw[1]}${raw[2]}${raw[2]}`
    : raw;
  return {
    r: Number.parseInt(full.slice(0, 2), 16),
    g: Number.parseInt(full.slice(2, 4), 16),
    b: Number.parseInt(full.slice(4, 6), 16),
  };
}

function rgbToHex(rgb: RgbTuple): string {
  const clamp = (n: number) => Math.max(0, Math.min(255, Math.round(n)));
  return `#${[rgb.r, rgb.g, rgb.b].map(c => clamp(c).toString(16).padStart(2, '0')).join('')}`;
}

function relativeLuminance(hex: string): number | null {
  const rgb = parseHexColor(hex);
  if (!rgb) return null;
  const ch = (v: number) => {
    const s = v / 255;
    return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * ch(rgb.r) + 0.7152 * ch(rgb.g) + 0.0722 * ch(rgb.b);
}

export function wcagContrastRatioHex(fg: string, bg: string): number {
  const l1 = relativeLuminance(fg);
  const l2 = relativeLuminance(bg);
  if (l1 === null || l2 === null) return 1;
  const hi = Math.max(l1, l2);
  const lo = Math.min(l1, l2);
  return (hi + 0.05) / (lo + 0.05);
}

function blendHex(a: string, b: string, t: number): string {
  const ca = parseHexColor(a);
  const cb = parseHexColor(b);
  if (!ca || !cb) return b;
  return rgbToHex({
    r: ca.r + (cb.r - ca.r) * t,
    g: ca.g + (cb.g - ca.g) * t,
    b: ca.b + (cb.b - ca.b) * t,
  });
}

function minContrastOn(fg: string, surfaces: readonly string[]): number {
  let min = Number.POSITIVE_INFINITY;
  for (const s of surfaces) {
    const r = wcagContrastRatioHex(fg, s);
    if (r < min) min = r;
  }
  return Number.isFinite(min) ? min : 1;
}

function ensureContrastWithBlend(
  candidate: string,
  surfaces: readonly string[],
  fallback: string,
  minRatio: number,
  blendTarget?: string,
): string {
  if (minContrastOn(candidate, surfaces) >= minRatio) return candidate;
  if (blendTarget) {
    for (let step = 1; step <= 12; step++) {
      const mixed = blendHex(candidate, blendTarget, step / 12);
      if (minContrastOn(mixed, surfaces) >= minRatio) return mixed;
    }
  }
  if (minContrastOn(fallback, surfaces) >= minRatio) return fallback;
  return minContrastOn('#ffffff', surfaces) >= minContrastOn('#0b0b0d', surfaces) ? '#ffffff' : '#0b0b0d';
}

export interface QuickCreateThemeInput {
  bg: string;
  card: string;
  subtleFill: string;
  railActiveBg: string;
  rowHover: string;
  text: string;
  textSecondary: string;
  accent: string;
  onAccent: string;
  failed: string;
  running: string;
  border: string;
}

export interface QuickCreateContrastPalette {
  text: string;
  textSecondary: string;
  errorText: string;
  successText: string;
  onAccent: string;
  checkmark: string;
  icon: string;
  focusRing: string;
  link: string;
}

/**
 * Synthesize contrast-verified semantic colors for LocalQuickCreateScreen across all
 * 5 themes x light/dark (DoD 5):
 * - text / textSecondary / errorText / unavailableReason on card, subtleFill, railActiveBg, rowHover, bg >= 4.5:1
 * - onAccent on accent >= 4.5:1
 * - checkmark / icon / focusRing >= 3.0:1 (fallback to high-contrast semantic color when below threshold).
 */
export function resolveQuickCreateContrastPalette(p: QuickCreateThemeInput): QuickCreateContrastPalette {
  const allSurfaces = [p.card, p.subtleFill, p.railActiveBg, p.rowHover, p.bg];
  const isLightBg = (relativeLuminance(p.card) ?? 1) > 0.5;
  const errorShiftTarget = isLightBg ? '#7f1d1d' : '#fecaca';
  const successShiftTarget = isLightBg ? '#14532d' : '#bbf7d0';

  const text = ensureContrastWithBlend(p.text, allSurfaces, isLightBg ? '#111113' : '#f4f4f5', 4.5);
  const textSecondary = ensureContrastWithBlend(p.textSecondary, allSurfaces, text, 4.5, text);
  const errorText = ensureContrastWithBlend(p.failed, allSurfaces, text, 4.5, errorShiftTarget);
  const successText = ensureContrastWithBlend(p.running, allSurfaces, text, 4.5, successShiftTarget);
  const onAccent = ensureContrastWithBlend(p.onAccent, [p.accent], isLightBg ? '#ffffff' : '#0b0b0d', 4.5);
  const checkmark = ensureContrastWithBlend(p.accent, [p.card, p.railActiveBg, p.rowHover], text, 3.0);
  const icon = ensureContrastWithBlend(p.textSecondary, [p.bg, p.card, p.subtleFill, p.rowHover], text, 3.0);
  const focusRing = ensureContrastWithBlend(p.accent, allSurfaces, text, 3.0);
  const link = ensureContrastWithBlend(p.accent, [p.bg, p.card, p.subtleFill], text, 4.5, text);

  return {
    text,
    textSecondary,
    errorText,
    successText,
    onAccent,
    checkmark,
    icon,
    focusRing,
    link,
  };
}

export interface QuickCreateContrastCheckRow {
  pair: string;
  fg: string;
  bg: string;
  ratio: number;
  min: number;
  pass: boolean;
}

export function auditQuickCreateThemeContrast(p: QuickCreateThemeInput): {
  resolved: QuickCreateContrastPalette;
  checks: QuickCreateContrastCheckRow[];
  allPass: boolean;
} {
  const resolved = resolveQuickCreateContrastPalette(p);
  const surfaces: Array<[string, string]> = [
    ['card', p.card],
    ['subtleFill', p.subtleFill],
    ['railActiveBg', p.railActiveBg],
    ['rowHover', p.rowHover],
  ];
  const checks: QuickCreateContrastCheckRow[] = [];
  const push = (pair: string, fg: string, bg: string, min: number) => {
    const ratio = wcagContrastRatioHex(fg, bg);
    checks.push({ pair, fg, bg, ratio: Math.round(ratio * 100) / 100, min, pass: ratio >= min });
  };
  for (const [name, bg] of surfaces) {
    push(`text/${name}`, resolved.text, bg, 4.5);
    push(`textSecondary/${name}`, resolved.textSecondary, bg, 4.5);
    push(`errorText/${name}`, resolved.errorText, bg, 4.5);
    push(`unavailableReason/${name}`, resolved.textSecondary, bg, 4.5);
  }
  push('onAccent/accent', resolved.onAccent, p.accent, 4.5);
  push('checkmark/railActiveBg', resolved.checkmark, p.railActiveBg, 3.0);
  push('checkmark/card', resolved.checkmark, p.card, 3.0);
  push('icon/card', resolved.icon, p.card, 3.0);
  push('icon/subtleFill', resolved.icon, p.subtleFill, 3.0);
  push('focusRing/card', resolved.focusRing, p.card, 3.0);
  push('focusRing/subtleFill', resolved.focusRing, p.subtleFill, 3.0);
  push('focusRing/railActiveBg', resolved.focusRing, p.railActiveBg, 3.0);
  push('focusRing/rowHover', resolved.focusRing, p.rowHover, 3.0);
  return { resolved, checks, allPass: checks.every(c => c.pass) };
}
