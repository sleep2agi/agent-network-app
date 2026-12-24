/**
 * #6197 — 新建节点 Step 2 未就绪 AI 分组、权限/能力门槛、原行安装状态机与并发防污染存储（零 react-native 依赖）。
 *
 * 严格对齐 R0 `#88437` 全部 5 条 DoD：
 * 1. 分组与排序：可选 AI · N / 尚未启用 · M（Codex 可安装排首位），两组同搜、各 ID 只出现一次、
 *    父被阻断时可用 SDK 独立可选、缺上报不判失败、空组自动隐藏；
 * 2. 严格安装门槛：仅同网有权 owner/admin + 目标在线 host_supervisor + 支持 codex-app-server +
 *    missing_cli + 同一份上报中 runtime_install_capable === true + installable_runtimes 含 "codex"
 *    才显示「一键安装」（SDK 不复制入口）；
 * 3. 单在途去重 + 作用域绑定：以 (serverUrl, token, networkId, daemonNodeId, runtime) + generation 绑定 request_id，
 *    关开向导续查、迟到/错号响应丢弃、超时/5xx 显「结果待确认 · 刷新状态」绝不盲重装；
 * 4. succeeded 先显「已安装，正在检测…」自动 fetchHostSupervisors 回读同一 daemon_node_id：
 *    仅新态确为 ready 才移入上组并播报「Codex 已可用」；not_logged_in / no_network 展新原因且不重复安装；
 *    未更新保持待确认；
 * 5. 老 Daemon / 无权 / 离线 / 白名单缺失 / 网络或登录阻断：0 start，老版 0 安装路由请求；
 *    组头「重新检测」按能力发 recheck 或仅刷新主机列表并注明「仅刷新已上报状态」。
 */
import type { HostSupervisorDaemon, HubConfig } from './api';
import { hasReadiness, readinessFor, readinessSelectable, type ReadinessState } from './runtime-readiness';
import type { AuthMe } from './user-admin';
import { advancedExpanded, advancedRuntimesOf, primaryRuntimes, type WizardRuntime } from './wizard-runtime-groups';
import { runtimeMatchesQuery } from './wizard-choice-filter';
import { unavailableAiCommand } from './unavailable-ai-reason';
import {
  describeRuntimeInstallError,
  INSTALLABLE_CODEX_RUNTIME_ID,
  INSTALLABLE_CODEX_WIRE_RUNTIME,
  type RuntimeInstallCallResult,
} from './runtime-install-api';

export type RuntimeInstallPhase =
  | 'idle'
  | 'installing'
  | 'verifying'
  | 'rechecking'
  | 'unconfirmed'
  | 'failed'
  | 'ready';

export interface RuntimeInstallEntry {
  phase: RuntimeInstallPhase;
  requestId: string | null;
  generation: number;
  errorCode: string | null;
  errorMessage: string | null;
  version: string | null;
  /** 稳定 polite 播报文案，每次阶段变化仅更新一次。 */
  announcement: string;
  updatedAt: number;
}

export interface RuntimeInstallScope {
  serverUrl: string;
  token: string;
  networkId?: string | null;
  daemonNodeId: string;
  runtime?: string;
}

export function runtimeInstallScopeKey(scope: RuntimeInstallScope): string {
  return JSON.stringify([
    scope.serverUrl.replace(/\/+$/, ''),
    scope.token,
    scope.networkId ?? '',
    scope.daemonNodeId,
    scope.runtime ?? INSTALLABLE_CODEX_WIRE_RUNTIME,
  ]);
}

export function idleInstallEntry(generation = 0): RuntimeInstallEntry {
  return {
    phase: 'idle',
    requestId: null,
    generation,
    errorCode: null,
    errorMessage: null,
    version: null,
    announcement: '',
    updatedAt: 0,
  };
}

// ── 权限与能力门槛 ──────────────────────────────────────────────────────

export interface OperatorInstallAuth {
  allowed: boolean;
  reason: 'ok' | 'loading' | 'wrong_network' | 'forbidden';
}

/** 仅同网、有权的 owner / admin 才允许触发宿主机安装或 recheck。 */
export function evaluateOperatorInstallAuth(
  me: AuthMe | null | undefined,
  networkId: string | undefined,
): OperatorInstallAuth {
  if (me === undefined) return { allowed: false, reason: 'loading' };
  if (me === null) return { allowed: false, reason: 'forbidden' };
  const currentNet = typeof me.current_network === 'string'
    ? me.current_network
    : me.current_network?.network_id;
  const targetNet = (networkId && networkId.trim()) ? networkId.trim() : (currentNet?.trim() || '');
  const list = Array.isArray(me.networks) ? me.networks : [];
  if (targetNet && list.length > 0) {
    const row = list.find(n => n.network_id === targetNet);
    if (!row) return { allowed: false, reason: 'wrong_network' };
    const role = row.member_role;
    if (role === 'owner' || role === 'admin') return { allowed: true, reason: 'ok' };
    if (role && role !== 'owner' && role !== 'admin') return { allowed: false, reason: 'forbidden' };
    // row 存在但缺 member_role 时再看 user.role（仅 owner/admin）
    if (me.user?.role === 'owner' || me.user?.role === 'admin') return { allowed: true, reason: 'ok' };
    return { allowed: false, reason: 'forbidden' };
  }
  if (me.user?.role === 'owner' || me.user?.role === 'admin') {
    return { allowed: true, reason: 'ok' };
  }
  return { allowed: false, reason: 'forbidden' };
}

// REST projects these fields onto the host. Only fall back to a nested snapshot
// if neither field was projected, so a stale allowlist can't enable installation.
export function installCapabilities(daemon: HostSupervisorDaemon) {
  return 'runtime_install_capable' in daemon || 'installable_runtimes' in daemon
    ? daemon
    : daemon.daemon_capabilities;
}

export function daemonSupportsRuntimeInstallRoute(daemon: HostSupervisorDaemon): boolean {
  return installCapabilities(daemon)?.runtime_install_capable === true;
}

export function daemonCanRecheckRoute(
  daemon: HostSupervisorDaemon,
  auth: OperatorInstallAuth,
): boolean {
  return auth.allowed && daemon.online === true && daemonSupportsRuntimeInstallRoute(daemon);
}

export type CodexInstallEligibility =
  | { canInstall: true }
  | {
      canInstall: false;
      blockReason:
        | 'not_codex_primary'
        | 'unsupported_runtime'
        | 'not_missing_cli'
        | 'forbidden'
        | 'offline'
        | 'old_daemon'
        | 'not_allowlisted';
      guidance: string;
    };

/** 本次安装已启动且尚未获新 `ready` 确认的 Codex 锁门：仅作用于存在在途/未确认安装态的本次安装，绝不影响无安装历史的老主机。 */
export function isCodexInstallUnconfirmedGate(
  entry: Pick<RuntimeInstallEntry, 'phase'> | null | undefined,
): boolean {
  if (!entry) return false;
  return entry.phase === 'installing'
    || entry.phase === 'verifying'
    || entry.phase === 'rechecking'
    || entry.phase === 'unconfirmed';
}

/** 严格门槛：仅 codex-app-server 满足 6 项条件才返回 canInstall: true；SDK 绝不复制入口。 */
export function evaluateCodexInstallEligibility(input: {
  runtimeId: string;
  daemon: HostSupervisorDaemon;
  supported: boolean;
  readinessState: ReadinessState | null;
  auth: OperatorInstallAuth;
  installEntry?: Pick<RuntimeInstallEntry, 'phase'> | null;
}): CodexInstallEligibility {
  const { runtimeId, daemon, supported, readinessState, auth, installEntry } = input;
  if (runtimeId !== INSTALLABLE_CODEX_RUNTIME_ID) {
    return { canInstall: false, blockReason: 'not_codex_primary', guidance: '' };
  }
  if (!supported) {
    return { canInstall: false, blockReason: 'unsupported_runtime', guidance: '此主机暂不支持，请升级主机服务' };
  }
  if (readinessState === 'not_logged_in') {
    return { canInstall: false, blockReason: 'not_missing_cli', guidance: '先在该主机登录' };
  }
  if (readinessState === 'no_network') {
    return { canInstall: false, blockReason: 'not_missing_cli', guidance: '检查主机网络或代理' };
  }
  // 本次安装已启动但回读缺项或 unknown（unconfirmed）：保留原行进度/刷新状态控件，禁止提前放行或隐藏刷新入口
  const activeInstallLock = isCodexInstallUnconfirmedGate(installEntry);
  if (readinessState !== 'missing_cli' && !activeInstallLock) {
    return { canInstall: false, blockReason: 'not_missing_cli', guidance: '' };
  }
  if (!auth.allowed) {
    return { canInstall: false, blockReason: 'forbidden', guidance: '无权在此主机安装，请联系管理员' };
  }
  if (daemon.online !== true && !activeInstallLock) {
    return { canInstall: false, blockReason: 'offline', guidance: '主机已离线，请恢复连接后再试' };
  }
  if (!daemonSupportsRuntimeInstallRoute(daemon)) {
    return { canInstall: false, blockReason: 'old_daemon', guidance: '请升级主机服务后再安装' };
  }
  const allowlist = installCapabilities(daemon)?.installable_runtimes;
  if (!Array.isArray(allowlist) || !allowlist.includes(INSTALLABLE_CODEX_WIRE_RUNTIME)) {
    return { canInstall: false, blockReason: 'not_allowlisted', guidance: '此主机不支持自动安装' };
  }
  return { canInstall: true };
}

// ── 短句原因与操作建议（#88437 统一人话文案） ────────────────────────────

export function shortUnavailableReason(
  state: ReadinessState | string | null | undefined,
  supported: boolean,
): string {
  if (!supported || state === 'unsupported_version') return '此主机暂不支持';
  switch (state) {
    case 'missing_cli':
      return '未安装 CLI';
    case 'not_logged_in':
      return '未登录';
    case 'no_network':
      return '网络不通';
    default:
      return '暂不可用';
  }
}

export function unavailableGuidanceFor(input: {
  runtimeId: string;
  state: ReadinessState | string | null | undefined;
  supported: boolean;
  daemon: HostSupervisorDaemon;
  auth: OperatorInstallAuth;
}): { text: string; command?: string; extraHint?: string } {
  const { runtimeId, state, supported, daemon, auth } = input;
  if (!supported || state === 'unsupported_version') {
    return { text: '此主机暂不支持，请升级主机服务后再试。' };
  }
  if (runtimeId === INSTALLABLE_CODEX_RUNTIME_ID && state === 'missing_cli') {
    const elig = evaluateCodexInstallEligibility({
      runtimeId,
      daemon,
      supported,
      readinessState: 'missing_cli',
      auth,
    });
    const cmd = unavailableAiCommand(runtimeId, 'missing_cli');
    if (!elig.canInstall) {
      return {
        text: elig.guidance,
        command: cmd,
        extraHint: cmd ? '在目标主机终端执行，并确保主机服务能找到该命令。' : undefined,
      };
    }
  }
  if (state === 'not_logged_in') {
    const cmd = unavailableAiCommand(runtimeId, 'not_logged_in');
    return {
      text: '先在该主机登录，完成后点上方「重新检测」。',
      command: cmd,
      extraHint: runtimeId.startsWith('claude') ? '运行后输入 /login 完成登录。' : undefined,
    };
  }
  if (state === 'no_network') {
    return { text: '检查主机网络或代理，确认连通后点上方「重新检测」。' };
  }
  if (state === 'missing_cli') {
    const cmd = unavailableAiCommand(runtimeId, 'missing_cli');
    return {
      text: '在目标主机终端安装后点上方「重新检测」。',
      command: cmd,
      extraHint: cmd ? '安装后请确认主机服务能找到该命令。' : undefined,
    };
  }
  return { text: '请检查目标主机服务状态后重新检测。' };
}

// ── Step 2 双组拆分、去重、搜索与排序 ───────────────────────────────────

export interface UnavailableRuntimeItem {
  runtime: WizardRuntime;
  supported: boolean;
  readinessState: ReadinessState | null;
  rawState: string | null;
  shortReason: string;
  eligibility: CodexInstallEligibility;
  canOneClickInstall: boolean;
  guidance: { text: string; command?: string; extraHint?: string };
}

export interface AvailablePrimaryGroup {
  primary: WizardRuntime;
  /** true = 独立展示的项（含父被阻断时提升出来的可用 SDK 子项） */
  promoted: boolean;
  showAdvancedToggle: boolean;
  advancedOpen: boolean;
  visibleChildren: WizardRuntime[];
}

export interface WizardRuntimePartition {
  availableGroups: AvailablePrimaryGroup[];
  /** 可选 AI 组头计数：按当前筛选后直接展示的行数（含已展开可见的子项） */
  availableVisibleCount: number;
  /** 全部可用（不受搜索词影响）的 runtime 数量，用于判定「全阻断」 */
  totalAvailableCount: number;
  unavailableItems: UnavailableRuntimeItem[];
  /** 全部未启用（不受搜索词影响）的数量 */
  totalUnavailableCount: number;
  /** 当前有搜索词且上下两组均无命中 */
  searchEmpty: boolean;
}

export function isRuntimeSupportedByDaemon(daemon: HostSupervisorDaemon, id: string): boolean {
  const supported = daemon.runtimes_supported;
  if (!Array.isArray(supported) || supported.length === 0) return true;
  return supported.includes(id);
}

export function isRuntimeSelectableOnDaemon(
  daemon: HostSupervisorDaemon,
  id: string,
  codexInstallEntry?: Pick<RuntimeInstallEntry, 'phase'> | null,
): boolean {
  if (id === INSTALLABLE_CODEX_RUNTIME_ID && isCodexInstallUnconfirmedGate(codexInstallEntry)) {
    return false;
  }
  if (!isRuntimeSupportedByDaemon(daemon, id)) return false;
  const rawState = hasReadiness(daemon) ? daemon.runtime_readiness?.[id]?.state : undefined;
  if (rawState === 'unsupported_version') return false;
  return readinessSelectable(daemon, id);
}

/**
 * 统一拆分 Step 2 的「可选 AI · N」与「尚未启用 · M」：
 * - 遵循 runtime-readiness.ts 的 state 与支持列表（`union(runtimes_supported, keys(runtime_readiness))`）；
 * - 缺上报不判失败，unknown 保留在「可选 AI」；但本次安装未确认（installing/verifying/rechecking/unconfirmed）的 Codex 统一锁定在「尚未启用」；
 * - 各 ID 在两组间全局唯一（最多出现一次）；
 * - 父被阻断时可用的子项（如 codex-sdk）独立提升进「可选 AI」；
 * - 尚未启用组中，Codex 可一键安装时排首位（其次 codex-app-server 缺 CLI 排前，其余保序）。
 */
export function partitionWizardRuntimes(input: {
  runtimes: WizardRuntime[];
  daemon: HostSupervisorDaemon;
  query: string;
  selectedRuntimeId: string;
  advancedOpen: boolean;
  auth: OperatorInstallAuth;
  installEntry?: Pick<RuntimeInstallEntry, 'phase'> | null;
}): WizardRuntimePartition {
  const { runtimes, daemon, query, selectedRuntimeId, advancedOpen, auth, installEntry } = input;
  const declared = Array.isArray(daemon.runtimes_supported) && daemon.runtimes_supported.length > 0;
  const supportedSet = new Set(declared ? daemon.runtimes_supported! : []);
  const readinessObj = hasReadiness(daemon) ? daemon.runtime_readiness! : null;

  const inScope = (id: string): boolean => {
    if (!declared) return true;
    if (supportedSet.has(id)) return true;
    if (readinessObj && Object.prototype.hasOwnProperty.call(readinessObj, id)) return true;
    return false;
  };

  const scopedRuntimes = runtimes.filter(r => inScope(r.id));
  const allowedSet = new Set(
    scopedRuntimes.filter(r => isRuntimeSelectableOnDaemon(daemon, r.id, installEntry)).map(r => r.id),
  );

  const availableGroups: AvailablePrimaryGroup[] = [];
  const seenAvailable = new Set<string>();
  let availableVisibleCount = 0;

  for (const r of primaryRuntimes(scopedRuntimes)) {
    const kids = advancedRuntimesOf(scopedRuntimes, r.id).filter(k => allowedSet.has(k.id));
    if (!allowedSet.has(r.id)) {
      // 父被阻断：其可用子项（例如 codex-sdk）独立提升为上组直接可选项
      for (const k of kids) {
        if (seenAvailable.has(k.id)) continue;
        if (!runtimeMatchesQuery(k, query)) continue;
        seenAvailable.add(k.id);
        availableGroups.push({
          primary: k,
          promoted: true,
          showAdvancedToggle: false,
          advancedOpen: false,
          visibleChildren: [],
        });
        availableVisibleCount += 1;
      }
      continue;
    }
    const toggle = kids.length > 0 && showsAdvancedToggleLocal(scopedRuntimes, r.id, selectedRuntimeId);
    const open = advancedExpanded(scopedRuntimes, r.id, selectedRuntimeId, advancedOpen);
    const visibleChildren = open ? kids.filter(k => runtimeMatchesQuery(k, query)) : [];
    const primaryMatches = runtimeMatchesQuery(r, query);
    if (!primaryMatches && visibleChildren.length === 0) continue;
    if (seenAvailable.has(r.id)) continue;
    seenAvailable.add(r.id);
    availableGroups.push({
      primary: r,
      promoted: false,
      showAdvancedToggle: toggle,
      advancedOpen: open,
      visibleChildren,
    });
    availableVisibleCount += 1 + visibleChildren.length;
    for (const c of visibleChildren) seenAvailable.add(c.id);
  }

  // 统计不受搜索词影响的可用总数
  let totalAvailableCount = 0;
  for (const r of scopedRuntimes) {
    if (allowedSet.has(r.id)) totalAvailableCount += 1;
  }

  // 尚未启用组：所有 inScope 且不在 allowedSet 的项，各 ID 唯一
  const allUnavailable: UnavailableRuntimeItem[] = [];
  const seenUnavailable = new Set<string>();
  for (const r of scopedRuntimes) {
    if (allowedSet.has(r.id) || seenUnavailable.has(r.id)) continue;
    seenUnavailable.add(r.id);
    const supported = isRuntimeSupportedByDaemon(daemon, r.id);
    const rawState = readinessObj?.[r.id]?.state ?? null;
    const readyView = readinessFor(daemon, r.id);
    const effectiveState = rawState === 'unsupported_version' ? null : readyView.state;
    const eligibility = evaluateCodexInstallEligibility({
      runtimeId: r.id,
      daemon,
      supported,
      readinessState: effectiveState,
      auth,
      installEntry: r.id === INSTALLABLE_CODEX_RUNTIME_ID ? installEntry : null,
    });
    const isCodexUnconfirmedRow = r.id === INSTALLABLE_CODEX_RUNTIME_ID
      && isCodexInstallUnconfirmedGate(installEntry)
      && effectiveState !== 'missing_cli'
      && effectiveState !== 'not_logged_in'
      && effectiveState !== 'no_network';
    allUnavailable.push({
      runtime: r,
      supported,
      readinessState: effectiveState,
      rawState,
      shortReason: isCodexUnconfirmedRow ? '安装结果待确认' : shortUnavailableReason(rawState ?? effectiveState, supported),
      eligibility,
      canOneClickInstall: eligibility.canInstall,
      guidance: unavailableGuidanceFor({
        runtimeId: r.id,
        state: rawState ?? effectiveState,
        supported,
        daemon,
        auth,
      }),
    });
  }

  // 排序：Codex 可一键安装排首位（其次 codex-app-server 缺 CLI），再排主列表项，最后排高级子项（如 Codex SDK），各组内保序
  const rank = (item: UnavailableRuntimeItem): number => {
    if (item.canOneClickInstall) return 0;
    if (item.runtime.id === INSTALLABLE_CODEX_RUNTIME_ID && item.readinessState === 'missing_cli') return 1;
    if (!item.runtime.advancedOf) return 2;
    return 3;
  };
  allUnavailable.sort((a, b) => rank(a) - rank(b));

  const unavailableItems = allUnavailable.filter(item => runtimeMatchesQuery(item.runtime, query));
  const hasQuery = query.trim().length > 0;
  const searchEmpty = hasQuery && availableVisibleCount === 0 && unavailableItems.length === 0;

  return {
    availableGroups,
    availableVisibleCount,
    totalAvailableCount,
    unavailableItems,
    totalUnavailableCount: allUnavailable.length,
    searchEmpty,
  };
}

function showsAdvancedToggleLocal(all: WizardRuntime[], parentId: string, selectedId: string): boolean {
  const kids = advancedRuntimesOf(all, parentId);
  if (kids.length === 0) return false;
  return selectedId === parentId || kids.some(k => k.id === selectedId);
}

// ── 状态转移纯函数（供单测与 Store 共用） ────────────────────────────────

export function phaseDisplayLabel(entry: RuntimeInstallEntry): string {
  switch (entry.phase) {
    case 'installing':
      return '正在安装…';
    case 'verifying':
      return '正在验证…';
    case 'rechecking':
      return '已安装，正在检测…';
    case 'unconfirmed':
      return '结果待确认 · 刷新状态';
    case 'failed':
      return '重试';
    case 'ready':
      return 'Codex 已可用';
    default:
      return '一键安装';
  }
}

export function isInstallBusyPhase(phase: RuntimeInstallPhase): boolean {
  return phase === 'installing' || phase === 'verifying' || phase === 'rechecking';
}

/** 处理 POST start 响应，仅当 generation 匹配当前记录才更新。 */
export function reduceStartResult(
  current: RuntimeInstallEntry,
  generation: number,
  result: RuntimeInstallCallResult,
  now = Date.now(),
): RuntimeInstallEntry {
  if (current.generation !== generation) return current;
  if (result.kind === 'ok') {
    if (result.state === 'succeeded') {
      return {
        phase: 'rechecking',
        requestId: result.requestId,
        generation,
        errorCode: null,
        errorMessage: null,
        version: result.version,
        announcement: '已安装，正在检测',
        updatedAt: now,
      };
    }
    if (result.state === 'verifying') {
      return {
        phase: 'verifying',
        requestId: result.requestId,
        generation,
        errorCode: null,
        errorMessage: null,
        version: result.version,
        announcement: '正在验证 Codex CLI',
        updatedAt: now,
      };
    }
    if (result.state === 'failed') {
      const msg = describeRuntimeInstallError(result.errorCode);
      return {
        phase: 'failed',
        requestId: result.requestId,
        generation,
        errorCode: result.errorCode,
        errorMessage: msg,
        version: null,
        announcement: msg,
        updatedAt: now,
      };
    }
    return {
      phase: 'installing',
      requestId: result.requestId,
      generation,
      errorCode: null,
      errorMessage: null,
      version: result.version,
      announcement: '正在安装 Codex CLI',
      updatedAt: now,
    };
  }
  if (result.kind === 'unconfirmed') {
    return {
      phase: 'unconfirmed',
      requestId: result.requestId ?? current.requestId,
      generation,
      errorCode: null,
      errorMessage: null,
      version: null,
      announcement: '安装结果待确认，可刷新状态',
      updatedAt: now,
    };
  }
  if (result.kind === 'forbidden') {
    const msg = describeRuntimeInstallError('forbidden');
    return {
      phase: 'failed',
      requestId: null,
      generation,
      errorCode: 'forbidden',
      errorMessage: msg,
      version: null,
      announcement: msg,
      updatedAt: now,
    };
  }
  if (result.kind === 'unsupported') {
    const msg = '请升级主机服务后再安装';
    return {
      phase: 'failed',
      requestId: null,
      generation,
      errorCode: 'unsupported_runtime',
      errorMessage: msg,
      version: null,
      announcement: msg,
      updatedAt: now,
    };
  }
  const msg = describeRuntimeInstallError(result.errorCode);
  return {
    phase: 'failed',
    requestId: null,
    generation,
    errorCode: result.errorCode,
    errorMessage: msg,
    version: null,
    announcement: msg,
    updatedAt: now,
  };
}

/** 处理串行 GET :requestId 响应；迟到或错号响应严格丢弃。 */
export function reducePollResult(
  current: RuntimeInstallEntry,
  generation: number,
  expectedRequestId: string,
  result: RuntimeInstallCallResult,
  now = Date.now(),
): RuntimeInstallEntry {
  if (current.generation !== generation) return current;
  if (current.requestId && current.requestId !== expectedRequestId) return current;
  if (result.kind === 'ok') {
    // 错号响应丢弃（绝不污染当前安装态）
    if (result.requestId !== expectedRequestId) return current;
    if (result.state === 'installing') {
      return current.phase === 'installing'
        ? { ...current, updatedAt: now }
        : {
            ...current,
            phase: 'installing',
            errorCode: null,
            errorMessage: null,
            announcement: '正在安装 Codex CLI',
            updatedAt: now,
          };
    }
    if (result.state === 'verifying') {
      return current.phase === 'verifying'
        ? { ...current, version: result.version ?? current.version, updatedAt: now }
        : {
            ...current,
            phase: 'verifying',
            version: result.version ?? current.version,
            errorCode: null,
            errorMessage: null,
            announcement: '正在验证 Codex CLI',
            updatedAt: now,
          };
    }
    if (result.state === 'succeeded') {
      return {
        ...current,
        phase: 'rechecking',
        version: result.version ?? current.version,
        errorCode: null,
        errorMessage: null,
        announcement: '已安装，正在检测',
        updatedAt: now,
      };
    }
    const msg = describeRuntimeInstallError(result.errorCode);
    return {
      ...current,
      phase: 'failed',
      errorCode: result.errorCode,
      errorMessage: msg,
      announcement: msg,
      updatedAt: now,
    };
  }
  if (result.kind === 'unconfirmed') {
    // 错号被 readRuntimeInstall 转为 unconfirmed 且 requestId != expectedRequestId 时：忽略错号，保持原态
    if (result.requestId && result.requestId !== expectedRequestId) return current;
    return {
      ...current,
      phase: 'unconfirmed',
      requestId: expectedRequestId,
      announcement: '安装结果待确认，可刷新状态',
      updatedAt: now,
    };
  }
  if (result.kind === 'forbidden') {
    const msg = describeRuntimeInstallError('forbidden');
    return {
      ...current,
      phase: 'failed',
      errorCode: 'forbidden',
      errorMessage: msg,
      announcement: msg,
      updatedAt: now,
    };
  }
  const msg = describeRuntimeInstallError(result.kind === 'error' ? result.errorCode : null);
  return {
    ...current,
    phase: 'failed',
    errorCode: result.kind === 'error' ? result.errorCode : null,
    errorMessage: msg,
    announcement: msg,
    updatedAt: now,
  };
}

/**
 * 安装 succeeded 后自动 fetchHostSupervisors 回读同一 daemon_node_id 的新 readiness 判定：
 * - 新态确为 ready → 落 ready，播报「Codex 已可用」；
 * - 新态变为 not_logged_in / no_network → 清安装态落 idle（上层展示新原因，绝不重复安装或提前放行）；
 * - 未找到同 ID daemon / 回读失败 / 仍是 missing_cli → 落 unconfirmed（保持待确认）。
 */
export function reducePostInstallReadback(
  current: RuntimeInstallEntry,
  generation: number,
  freshDaemon: HostSupervisorDaemon | null,
  now = Date.now(),
): RuntimeInstallEntry {
  if (current.generation !== generation) return current;
  if (!freshDaemon) {
    return {
      ...current,
      phase: 'unconfirmed',
      requestId: null,
      announcement: '安装结果待确认，可刷新状态',
      updatedAt: now,
    };
  }
  const view = readinessFor(freshDaemon, INSTALLABLE_CODEX_RUNTIME_ID);
  if (view.measured && view.state === 'ready') {
    return {
      ...current,
      phase: 'ready',
      requestId: null,
      errorCode: null,
      errorMessage: null,
      announcement: 'Codex 已可用',
      updatedAt: now,
    };
  }
  if (view.measured && (view.state === 'not_logged_in' || view.state === 'no_network')) {
    const nextHint = view.state === 'not_logged_in' ? 'Codex 已安装，还需在该主机登录' : 'Codex 已安装，请检查主机网络或代理';
    return {
      phase: 'idle',
      requestId: null,
      generation,
      errorCode: null,
      errorMessage: null,
      version: current.version,
      announcement: nextHint,
      updatedAt: now,
    };
  }
  return {
    ...current,
    phase: 'unconfirmed',
    requestId: null,
    announcement: '安装结果待确认，可刷新状态',
    updatedAt: now,
  };
}

// ── 进程内作用域持久化存储（支持关开向导续查 & 同名切主机零污染） ───────

const installStore = new Map<string, RuntimeInstallEntry>();
const installListeners = new Map<string, Set<() => void>>();
const activeStartLocks = new Set<string>();

function notifyScope(key: string): void {
  const subs = installListeners.get(key);
  if (!subs) return;
  for (const fn of subs) fn();
}

export function getRuntimeInstallEntry(key: string): RuntimeInstallEntry {
  return installStore.get(key) ?? idleInstallEntry(0);
}

export function setRuntimeInstallEntry(key: string, next: RuntimeInstallEntry): void {
  installStore.set(key, next);
  notifyScope(key);
}

export function subscribeRuntimeInstall(key: string, listener: () => void): () => void {
  let subs = installListeners.get(key);
  if (!subs) {
    subs = new Set();
    installListeners.set(key, subs);
  }
  subs.add(listener);
  return () => {
    subs!.delete(listener);
    if (subs!.size === 0) installListeners.delete(key);
  };
}

/**
 * 同步获取单在途 start 锁并推进 generation；同一 scope 在途或处于 installing/verifying/rechecking 时返回 null（严禁重复 start）。
 */
export function tryAcquireInstallStart(key: string, now = Date.now()): { generation: number } | null {
  if (activeStartLocks.has(key)) return null;
  const cur = getRuntimeInstallEntry(key);
  if (isInstallBusyPhase(cur.phase)) return null;
  activeStartLocks.add(key);
  const generation = cur.generation + 1;
  setRuntimeInstallEntry(key, {
    phase: 'installing',
    requestId: null,
    generation,
    errorCode: null,
    errorMessage: null,
    version: null,
    announcement: '正在安装 Codex CLI',
    updatedAt: now,
  });
  return { generation };
}

export function releaseInstallStartLock(key: string): void {
  activeStartLocks.delete(key);
}

/** 测试辅助：重置内存存储（生产不调用）。 */
export function resetRuntimeInstallStoreForTest(): void {
  installStore.clear();
  installListeners.clear();
  activeStartLocks.clear();
}

export function buildScopeFromConfig(
  cfg: Pick<HubConfig, 'serverUrl' | 'token' | 'networkId'>,
  daemonNodeId: string,
): string {
  return runtimeInstallScopeKey({
    serverUrl: cfg.serverUrl,
    token: cfg.token,
    networkId: cfg.networkId,
    daemonNodeId,
    runtime: INSTALLABLE_CODEX_WIRE_RUNTIME,
  });
}
