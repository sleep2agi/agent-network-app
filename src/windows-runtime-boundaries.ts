// #6238 Step 3 — 原生 Windows Daemon 运行时边界解析、向导内说明与拒绝对话文案（纯逻辑，不依赖 react-native）。
//
// 对齐 Step 1（agent-node PR #4286，commit 8c2d7233）约定的可选字段：
//   - host_platform?: string | null（如 "win32" / "darwin" / "linux"）
//   - windows_runtime_boundaries?: Record<string, WindowsRuntimeBoundary> | null
// Hub 转发可能在顶层或 daemon_capabilities 下携带，客户端两处前向兼容读取；
// 老 Hub / 老 Daemon 或 Linux / macOS 缺席时安全降级，零破坏、零猜测。

export type WindowsDaemonRuntimeSupportKind =
  | 'daemon_supported'
  | 'cli_only'
  | 'cli_shared_v2_only'
  | 'opt_in_disabled'
  | 'unsupported';

export interface WindowsRuntimeBoundary {
  runtime: string;
  kind: WindowsDaemonRuntimeSupportKind;
  daemon_create_supported: boolean;
  cli_path_available: boolean;
  reason: string;
  entry_hint?: string;
}

export type WindowsRuntimeBoundariesMap = Record<string, WindowsRuntimeBoundary>;

export interface HostSupervisorWindowsLike {
  runtimes_supported?: string[];
  host_platform?: string | null;
  windows_runtime_boundaries?: WindowsRuntimeBoundariesMap | null;
  daemon_capabilities?: {
    runtime_install_capable?: boolean;
    installable_runtimes?: string[];
    host_platform?: string | null;
    windows_runtime_boundaries?: WindowsRuntimeBoundariesMap | null;
  } | null;
}

const VALID_SUPPORT_KINDS: ReadonlySet<string> = new Set<WindowsDaemonRuntimeSupportKind>([
  'daemon_supported',
  'cli_only',
  'cli_shared_v2_only',
  'opt_in_disabled',
  'unsupported',
]);

const RUNTIME_DISPLAY_NAMES: Record<string, string> = {
  'claude-agent-sdk': 'Claude Agent SDK',
  'codex-app-server': 'Codex（App Server）',
  'codex-sdk': 'Codex SDK（兼容模式）',
  'opencode-cli': 'OpenCode（V1 / V2）',
  'antigravity-acp': 'Antigravity（ACP）',
  'claude-code-cli': 'Claude Code（TUI 共存）',
  'grok-build-acp': 'Grok',
  'grok-build-cli': 'Grok（共存模式）',
};

const DISPLAY_ORDER = [
  'codex-app-server',
  'codex-sdk',
  'opencode-cli',
  'antigravity-acp',
  'claude-code-cli',
  'grok-build-acp',
  'grok-build-cli',
];

const WINDOWS_DEFAULT_BOUNDARY_ROWS: readonly WindowsRuntimeBoundary[] = [
  {
    runtime: 'codex-app-server',
    kind: 'cli_only',
    daemon_create_supported: false,
    cli_path_available: true,
    reason: '原生 Windows Daemon 暂不支持在向导里直接创建 Codex 节点；可在本机终端使用 CLI 共存模式，或改选 Linux / macOS / WSL 服务器。',
    entry_hint: 'anet node create <name> --runtime codex-app-server --copresence',
  },
  {
    runtime: 'opencode-cli',
    kind: 'cli_shared_v2_only',
    daemon_create_supported: false,
    cli_path_available: true,
    reason: '原生 Windows 不支持 OpenCode V1 及节点托管启动；仅支持本机 CLI 连接已运行的共享 OpenCode V2 Server，或改选 Linux / macOS / WSL 服务器。',
    entry_hint: '%USERPROFILE%\\.anet\\opencode-shared-server.json',
  },
];

export function normalizeHostPlatform(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim().toLowerCase();
  if (!trimmed || trimmed.length > 32) return null;
  return trimmed;
}

export function formatHostPlatformLabel(platform: string | null | undefined): string | null {
  const norm = normalizeHostPlatform(platform);
  if (!norm) return null;
  if (norm === 'win32') return 'Windows';
  if (norm === 'darwin') return 'macOS';
  if (norm === 'linux') return 'Linux';
  return norm;
}

function parseSingleBoundary(key: string, value: unknown): WindowsRuntimeBoundary | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  const rec = value as Record<string, unknown>;
  if (typeof rec.daemon_create_supported !== 'boolean') return null;
  const runtime = typeof rec.runtime === 'string' && rec.runtime.trim() ? rec.runtime.trim() : key.trim();
  if (!runtime) return null;
  const rawKind = typeof rec.kind === 'string' ? rec.kind.trim() : '';
  const kind: WindowsDaemonRuntimeSupportKind = VALID_SUPPORT_KINDS.has(rawKind)
    ? (rawKind as WindowsDaemonRuntimeSupportKind)
    : (rec.daemon_create_supported ? 'daemon_supported' : 'unsupported');
  const cli_path_available = typeof rec.cli_path_available === 'boolean' ? rec.cli_path_available : false;
  const reason = typeof rec.reason === 'string' ? rec.reason.trim() : '';
  const entry_hint = typeof rec.entry_hint === 'string' && rec.entry_hint.trim()
    ? rec.entry_hint.trim()
    : undefined;
  return {
    runtime,
    kind,
    daemon_create_supported: rec.daemon_create_supported,
    cli_path_available,
    reason,
    ...(entry_hint ? { entry_hint } : {}),
  };
}

export function parseWindowsRuntimeBoundaries(raw: unknown): WindowsRuntimeBoundariesMap | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const out: WindowsRuntimeBoundariesMap = {};
  let count = 0;
  for (const [key, val] of Object.entries(raw as Record<string, unknown>)) {
    const parsed = parseSingleBoundary(key, val);
    if (!parsed) continue;
    out[parsed.runtime] = parsed;
    count += 1;
  }
  return count > 0 ? out : null;
}

export function daemonHostPlatform(daemon: HostSupervisorWindowsLike | null | undefined): string | null {
  if (!daemon) return null;
  return normalizeHostPlatform(daemon.host_platform)
    ?? normalizeHostPlatform(daemon.daemon_capabilities?.host_platform);
}

export function daemonWindowsRuntimeBoundaries(
  daemon: HostSupervisorWindowsLike | null | undefined,
): WindowsRuntimeBoundariesMap | null {
  if (!daemon) return null;
  return parseWindowsRuntimeBoundaries(daemon.windows_runtime_boundaries)
    ?? parseWindowsRuntimeBoundaries(daemon.daemon_capabilities?.windows_runtime_boundaries);
}

/** 前向兼容归一化 `/api/host-supervisors` 单条 daemon 记录，绝不污染无此字段的老 Hub 数据。 */
export function normalizeHostSupervisorWindowsFields<T extends HostSupervisorWindowsLike>(daemon: T): T {
  const hostPlatform = daemonHostPlatform(daemon);
  const boundaries = daemonWindowsRuntimeBoundaries(daemon);
  const hasTopPlatform = Object.prototype.hasOwnProperty.call(daemon, 'host_platform');
  const hasTopBoundaries = Object.prototype.hasOwnProperty.call(daemon, 'windows_runtime_boundaries');
  if (!hostPlatform && !boundaries && !hasTopPlatform && !hasTopBoundaries) {
    return daemon;
  }
  const next: T = { ...daemon };
  if (hostPlatform) {
    next.host_platform = hostPlatform;
  } else if (hasTopPlatform) {
    next.host_platform = null;
  }
  if (boundaries) {
    next.windows_runtime_boundaries = boundaries;
  } else if (hasTopBoundaries) {
    next.windows_runtime_boundaries = null;
  }
  return next;
}

export function isNativeWindowsDaemon(daemon: HostSupervisorWindowsLike | null | undefined): boolean {
  if (!daemon) return false;
  return daemonHostPlatform(daemon) === 'win32' || daemonWindowsRuntimeBoundaries(daemon) !== null;
}

export function windowsRuntimeBoundaryFor(
  daemon: HostSupervisorWindowsLike | null | undefined,
  runtimeId: string,
): WindowsRuntimeBoundary | null {
  const map = daemonWindowsRuntimeBoundaries(daemon);
  if (!map) return null;
  return map[runtimeId] ?? null;
}

/** 仅当服务端明确上报该 runtime 在原生 Windows Daemon 创建受阻（`daemon_create_supported === false`）时返回 true。 */
export function isRuntimeBlockedByWindowsBoundary(
  daemon: HostSupervisorWindowsLike | null | undefined,
  runtimeId: string,
): boolean {
  const boundary = windowsRuntimeBoundaryFor(daemon, runtimeId);
  return boundary !== null && boundary.daemon_create_supported === false;
}

/**
 * 为向导 Step 2 分组准备 daemon 视图：
 * - 非原生 Windows 或未上报阻断边界时原样返回（Linux / macOS / 老 Hub 零变化）；
 * - 若上报了 `daemon_create_supported === false`，保证分组与 `isRuntimeAllowed` 严格一致，
 *   绝不把受阻 runtime 放进「可选 AI」，也不会触发原生 Windows 上的 Codex 一键安装入口。
 */
export function daemonForWizardPartition<T extends HostSupervisorWindowsLike>(
  daemon: T,
  knownRuntimeIds: readonly string[],
): T {
  const boundaries = daemonWindowsRuntimeBoundaries(daemon);
  if (!boundaries) return daemon;
  const blockedIds = new Set(
    Object.values(boundaries)
      .filter(b => b.daemon_create_supported === false)
      .map(b => b.runtime),
  );
  if (blockedIds.size === 0) return daemon;

  const declared = Array.isArray(daemon.runtimes_supported) && daemon.runtimes_supported.length > 0;
  if (declared) {
    const filtered = daemon.runtimes_supported!.filter(id => !blockedIds.has(id));
    if (filtered.length === daemon.runtimes_supported!.length) return daemon;
    return { ...daemon, runtimes_supported: filtered };
  }
  const derived = knownRuntimeIds.filter(id => !blockedIds.has(id));
  return { ...daemon, runtimes_supported: derived };
}

export interface WindowsBoundaryDisplayRow {
  runtimeId: string;
  label: string;
  kind: WindowsDaemonRuntimeSupportKind;
  shortTag: string;
  detail: string;
  entryHint?: string;
}

export interface WindowsCliGuideItem {
  id: string;
  title: string;
  detail: string;
  command?: string;
}

export interface WindowsWizardGuidance {
  title: string;
  summary: string;
  supportedLabels: string[];
  selectedBlockedReason: string | null;
  unsupportedRows: WindowsBoundaryDisplayRow[];
  canSwitchToClaudeSdk: boolean;
  cliGuides: WindowsCliGuideItem[];
}

function runtimeLabel(runtimeId: string): string {
  return RUNTIME_DISPLAY_NAMES[runtimeId] ?? runtimeId;
}

function boundaryShortTag(kind: WindowsDaemonRuntimeSupportKind): string {
  switch (kind) {
    case 'cli_only':
      return '仅本机 CLI 共存';
    case 'cli_shared_v2_only':
      return '仅共享 V2 CLI';
    case 'opt_in_disabled':
      return '默认关闭（按需开启）';
    case 'unsupported':
      return '向导暂不支持';
    default:
      return '已支持';
  }
}

function boundaryDetailZh(b: WindowsRuntimeBoundary): string {
  if (b.runtime === 'codex-app-server') {
    return '原生 Windows Daemon 向导暂不支持直接创建 Codex 节点；可在本机终端走 CLI 共存模式，或改选 Linux / macOS / WSL 服务器。';
  }
  if (b.runtime === 'codex-sdk') {
    return '原生 Windows 暂不支持无头 Codex SDK；建议改用 Claude Agent SDK、切换 Linux / macOS / WSL 服务器，或本机 CLI 共存模式。';
  }
  if (b.runtime === 'opencode-cli') {
    return '原生 Windows 不支持 OpenCode V1 与节点托管启动；仅支持本机 CLI 连接已运行的共享 OpenCode V2 Server（需私有 ACL 与显式允许本地工具），或改选 Linux / macOS / WSL 服务器。';
  }
  if (b.runtime === 'antigravity-acp' && b.kind === 'opt_in_disabled') {
    const hint = b.entry_hint || 'ANET_ALLOW_ACP_WINDOWS=1';
    return `原生 Windows Daemon 默认关闭 Antigravity（ACP）；需在目标 Windows 主机配置 ${hint} 并重启 Daemon，或改用 Claude Agent SDK / Linux / macOS / WSL 服务器。`;
  }
  if (b.runtime === 'claude-code-cli') {
    return 'Claude Code（TUI 共存）暂不支持原生 Windows Daemon 向导创建；可改用 Claude Agent SDK 或切换 Linux / macOS / WSL 服务器。';
  }
  if (b.runtime === 'grok-build-acp' || b.runtime === 'grok-build-cli') {
    return 'Grok 运行时暂不支持原生 Windows Daemon 向导创建；可改用 Claude Agent SDK 或切换 Linux / macOS / WSL 服务器。';
  }
  return b.reason || '该运行时暂不支持在原生 Windows Daemon 向导中创建，请改用 Claude Agent SDK 或选择 Linux / macOS / WSL 服务器。';
}

export function buildWindowsWizardGuidance(
  daemon: HostSupervisorWindowsLike | null | undefined,
  opts: { selectedRuntimeId: string; canSwitchToClaudeSdk: boolean },
): WindowsWizardGuidance | null {
  if (!isNativeWindowsDaemon(daemon)) return null;
  const boundaries = daemonWindowsRuntimeBoundaries(daemon);
  const entries = boundaries ? Object.values(boundaries) : [];

  const supportedLabels = entries
    .filter(b => b.daemon_create_supported)
    .map(b => runtimeLabel(b.runtime));
  if (supportedLabels.length === 0) {
    supportedLabels.push(runtimeLabel('claude-agent-sdk'));
  }

  const rawUnsupported = entries.length > 0
    ? entries.filter(b => !b.daemon_create_supported)
    : [...WINDOWS_DEFAULT_BOUNDARY_ROWS];

  rawUnsupported.sort((a, b) => {
    const ai = DISPLAY_ORDER.indexOf(a.runtime);
    const bi = DISPLAY_ORDER.indexOf(b.runtime);
    const ar = ai === -1 ? 999 : ai;
    const br = bi === -1 ? 999 : bi;
    return ar - br || a.runtime.localeCompare(b.runtime);
  });

  const unsupportedRows: WindowsBoundaryDisplayRow[] = rawUnsupported.map(b => ({
    runtimeId: b.runtime,
    label: runtimeLabel(b.runtime),
    kind: b.kind,
    shortTag: boundaryShortTag(b.kind),
    detail: boundaryDetailZh(b),
    ...(b.entry_hint ? { entryHint: b.entry_hint } : {}),
  }));

  const selectedBoundary = boundaries?.[opts.selectedRuntimeId];
  const selectedBlockedReason = selectedBoundary && !selectedBoundary.daemon_create_supported
    ? boundaryDetailZh(selectedBoundary)
    : null;

  const cliGuides: WindowsCliGuideItem[] = [
    {
      id: 'codex-cli',
      title: 'Codex：Windows 本机 CLI 共存入口',
      detail: '在 Windows 本机终端创建并启动共存节点（不通过后台 Daemon 向导启动）：',
      command: 'anet node create <name> --runtime codex-app-server --copresence && anet node start <name>',
    },
    {
      id: 'opencode-v2-shared',
      title: 'OpenCode V2：连接已运行的共享 V2 Server',
      detail: '原生 Windows 不支持 V1 与节点自启 V2；请先在本机以受限目录 ACL 启动共享 OpenCode V2 Server，并在配置中显式开启 opencodeUnsafeTools=true 后使用 CLI 接入。',
      command: boundaries?.['opencode-cli']?.entry_hint || '%USERPROFILE%\\.anet\\opencode-shared-server.json',
    },
  ];

  const agyBoundary = boundaries?.['antigravity-acp'];
  if (agyBoundary && agyBoundary.kind === 'opt_in_disabled') {
    cliGuides.push({
      id: 'antigravity-opt-in',
      title: 'Antigravity（ACP）：按需开启环境变量',
      detail: '如确需在原生 Windows Daemon 上启用 Antigravity（ACP），请在宿主机设置环境变量并重启 Daemon：',
      command: agyBoundary.entry_hint || 'ANET_ALLOW_ACP_WINDOWS=1',
    });
  }

  return {
    title: '当前为原生 Windows 服务器（运行时边界说明）',
    summary: `向导可直接创建：${supportedLabels.join('、')}。Codex、OpenCode（V1/V2）等不在此 Windows 后台向导支持范围内，可一键改用 Claude Agent SDK、切回选择 Linux / macOS / WSL 服务器，或展开下方 Windows 本机命令行指引。`,
    supportedLabels,
    selectedBlockedReason,
    unsupportedRows,
    canSwitchToClaudeSdk: opts.canSwitchToClaudeSdk && opts.selectedRuntimeId !== 'claude-agent-sdk',
    cliGuides,
  };
}

/**
 * 将 daemon/Hub 返回的 `runtime_unsupported_on_windows:...` 错误码转换为可读、可操作的中文引导。
 * 非该错误码一律返回 null，保持既有错误链路完全不变。
 */
export function describeWindowsRuntimeRefusalError(errorText: string | null | undefined): string | null {
  if (typeof errorText !== 'string') return null;
  const idx = errorText.toLowerCase().indexOf('runtime_unsupported_on_windows:');
  if (idx === -1) return null;
  const body = errorText.slice(idx + 'runtime_unsupported_on_windows:'.length).trim();
  const lower = body.toLowerCase();

  if (lower.includes('codex-app-server')) {
    return '原生 Windows Daemon 不支持在向导里直接创建 Codex（codex-app-server）节点。建议改用 Claude Agent SDK、返回选择 Linux / macOS / WSL 服务器，或在 Windows 本机终端运行 anet node create <name> --runtime codex-app-server --copresence 与 anet node start <name>。';
  }
  if (lower.includes('codex-sdk')) {
    return '原生 Windows Daemon 不支持创建无头 Codex SDK（codex-sdk）节点。建议改用 Claude Agent SDK、返回选择 Linux / macOS / WSL 服务器，或在 Windows 本机终端使用 Codex CLI 共存模式（--runtime codex-app-server --copresence）。';
  }
  if (lower.includes('opencode')) {
    return '原生 Windows Daemon 不支持创建 OpenCode（V1 或节点托管 V2）节点。建议改用 Claude Agent SDK、返回选择 Linux / macOS / WSL 服务器；如需在 Windows 使用 OpenCode V2，请先启动带受限目录 ACL 的共享 V2 Server，配置 %USERPROFILE%\\.anet\\opencode-shared-server.json 并显式开启 opencodeUnsafeTools=true 后通过 CLI 接入。';
  }
  if (lower.includes('antigravity-acp')) {
    return '原生 Windows Daemon 默认关闭 Antigravity（ACP）。如需启用请在目标 Windows 主机配置 ANET_ALLOW_ACP_WINDOWS=1 并重启 Daemon，或改用 Claude Agent SDK / 返回选择 Linux / macOS / WSL 服务器。';
  }
  return '当前所选运行时不支持在原生 Windows Daemon 向导中直接创建。请改用 Claude Agent SDK，或返回选择 Linux / macOS / WSL 服务器。';
}
