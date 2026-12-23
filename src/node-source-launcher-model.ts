// 新建节点 → 「从已有项目或会话创建」的来源挑选、优先级排序、共享探测状态与空态判定（纯逻辑，UI 只负责画）。
//
// 规则（#6151 / #87850 / #87966）：
//   1. 归属只认 Hub 的真实绑定（nodeProviderDaemon），沿用 V2 兼容规则与排除插件；
//      同 hostname 未绑定节点仅计入 unboundOnHost 用于空态解释，绝不自动选。
//   2. 严格区分「初次未知只读探测」与「手动启动未确认」：
//      - `starting` 永远不是 active（绝不误入 browse）。
//      - 正在手动启动或启动超时未确认的节点（unconfirmedStartNodeId），除非 Hub 明确报运行态
//        （active / running / online）或 start 请求确认 `started`，否则即使 lifecycle_state 缺失或仍为 starting
//        也强制按不可选（availability='starting', active=false）处理，守住渲染与默认选择两条路径。
//   3. 多可用候选稳定排序：
//      ① 上次在本机成功读取且仍在线者（lastSuccessSourceId）
//      ② 明确运行者（lifecycle_state ∈ active / running / online，或只读探测已证实可用）
//      ③ 初次状态未知（缺 lifecycle_state，仅作只读探测候选，不排在明确运行者之前）
//      ④ 启动中未确认 / 已停止（active: false，绝不自动选）
//      同档按 alias / node_id 稳定排序。
//   4. 入口与 NodeSourceLauncher 共用按 (serverUrl, token, network_id, daemon_node_id) 分键的探测缓存；
//      切机器或重试立即递增 requestSeq 丢弃旧响应；读取失败绝不误报为零。
//   5. 搜索框阈值：按过滤前可选项数决定，0–4 项隐藏，≥ 5 项显示；输入后匹配变少不撤框，0 匹配可清空恢复。
import {
  fetchHubNodes,
  fetchNodeLifecycleRequest,
  runNodeLifecycleAction,
  type HubConfig,
  type HubNode,
} from './api';
import { isOpenCodeV2Node } from './opencode-v2-model-list';
import { nodeProviderDaemon } from './node-provider-target';
import { startErrorMessage } from './node-danger-actions';

export type SourceAvailability = 'running' | 'unknown' | 'starting' | 'stopped';

export type SourceCandidate = {
  node: HubNode;
  /** 节点工作目录（config_path 里 `/.anet/` 之前的部分）；拿不到就是 null，不编。 */
  workdir: string | null;
  /** true = 可尝试读取（明确运行中，或初次缺 lifecycle_state 可只读探测）；false = 已停止或启动未确认，不可选。 */
  active: boolean;
  /** 明确运行 vs 初次缺 lifecycle_state（仅只读探测）vs 启动中/未确认 vs 已停止。 */
  availability: SourceAvailability;
};

export type SourcePick = {
  sources: SourceCandidate[];
  /** 同一台机器（hostname 与 daemon 一致）上的 OpenCode V2 节点，但没绑到这个 daemon。只用于空态说明。 */
  unboundOnHost: number;
};

export interface SourcePickOptions {
  /** 上次在该 (network, daemon) 成功读取目录且仍在线的来源节点 ID。 */
  lastSuccessSourceId?: string | null;
  /** 缺 lifecycle_state 但本次已通过只读探测或 start='started' 证实可用的节点 ID 列表。 */
  probedAvailableIds?: readonly string[];
  /** 手动启动后尚未确认上线的节点 ID：在确认明确运行前，即使 starting 或缺状态也不得视为 active。 */
  unconfirmedStartNodeId?: string | null;
}

export function nodeWorkdir(configPath: string | null | undefined): string | null {
  if (!configPath) return null;
  const i = configPath.replace(/\\/g, '/').indexOf('/.anet/');
  return i > 0 ? configPath.slice(0, i) : null;
}

export const EXPLICIT_RUNNING_STATES = new Set(['active', 'running', 'online']);
const STOPPED = new Set(['stopped', 'stopping', 'stop_failed', 'start_failed', 'deleted', 'archived', 'offline']);

export function sourceAvailabilityOf(
  n: Pick<HubNode, 'node_id' | 'lifecycle_state'>,
  probedAvailableIds?: readonly string[],
  unconfirmedStartNodeId?: string | null,
): SourceAvailability {
  const ls = (n.lifecycle_state ?? '').trim();
  if (STOPPED.has(ls)) return 'stopped';
  if (EXPLICIT_RUNNING_STATES.has(ls)) return 'running';
  if (ls === 'starting') return 'starting';
  // #87966：手动启动未确认期间，缺失 lifecycle_state 不能按初次只读探测放行，必须继续拦截。
  if (unconfirmedStartNodeId && n.node_id === unconfirmedStartNodeId) return 'starting';
  if (probedAvailableIds?.includes(n.node_id)) return 'running';
  return 'unknown';
}

function candidateRank(c: SourceCandidate, lastSuccessSourceId?: string | null): number {
  if (c.availability === 'running' && lastSuccessSourceId && c.node.node_id === lastSuccessSourceId) return 0;
  if (c.availability === 'running') return 1;
  if (c.availability === 'unknown') return 2;
  if (c.availability === 'starting') return 3;
  return 4;
}

export function sortSourceCandidates(
  sources: readonly SourceCandidate[],
  lastSuccessSourceId?: string | null,
): SourceCandidate[] {
  return [...sources].sort((a, b) =>
    candidateRank(a, lastSuccessSourceId) - candidateRank(b, lastSuccessSourceId)
    || (a.node.alias || '').localeCompare(b.node.alias || '', 'zh')
    || a.node.node_id.localeCompare(b.node.node_id),
  );
}

export function pickSourceNodes(
  nodes: readonly HubNode[],
  daemonNodeId: string,
  options?: SourcePickOptions,
): SourcePick {
  const daemon = nodes.find(n => n.node_id === daemonNodeId);
  const host = daemon?.hostname || null;
  const v2 = nodes.filter(n => n.node_id !== daemonNodeId && isOpenCodeV2Node(n)
    && n.runtime !== 'tmwork-opencode-plugin');
  const mapped: SourceCandidate[] = v2
    .filter(n => nodeProviderDaemon(n) === daemonNodeId)
    .map(node => {
      const availability = sourceAvailabilityOf(
        node,
        options?.probedAvailableIds,
        options?.unconfirmedStartNodeId,
      );
      return {
        node,
        workdir: nodeWorkdir(node.config_path),
        active: availability === 'running' || availability === 'unknown',
        availability,
      };
    });
  const sources = sortSourceCandidates(mapped, options?.lastSuccessSourceId);
  const unboundOnHost = host ? v2.filter(n => nodeProviderDaemon(n) !== daemonNodeId && n.hostname === host).length : 0;
  return { sources, unboundOnHost };
}

/** 选出默认直达浏览的来源节点：仅从真实绑定的可用候选中选首位；停用/启动未确认/跨机/未绑定绝不返回。 */
export function selectDefaultSource(sources: readonly SourceCandidate[]): SourceCandidate | null {
  return sources.find(c => c.active) ?? null;
}

/** 只有明确有权限且具备托管/生命周期控制能力的已停节点，才显示「启动 <alias>」按钮（且须用户手动点击）。 */
export function canStartStoppedSource(
  node: Pick<HubNode, 'lifecycle_controllable' | 'managed' | 'adoption'>,
  daemonOnline = true,
): boolean {
  if (!daemonOnline) return false;
  if (node.lifecycle_controllable === false) return false;
  if (node.managed === 'none' && node.adoption?.status !== 'active') return false;
  return true;
}

export function sourceMatches(c: SourceCandidate, query: string, showModelInfo = true): boolean {
  const q = query.trim().toLowerCase();
  if (!q) return true;
  return `${c.node.alias} ${c.node.node_id} ${c.workdir ?? ''} ${showModelInfo ? c.node.model ?? '' : ''}`.toLowerCase().includes(q);
}

/** 行的第二行：工作目录最后一段 · 模型；没有就省略那一段。 */
export function sourceDetail(c: SourceCandidate, showModelInfo = true): string {
  const dir = c.workdir ? c.workdir.split('/').filter(Boolean).pop() ?? c.workdir : null;
  const stateLabel = c.availability === 'starting' ? '正在启动' : !c.active ? '已停止' : null;
  return [dir, showModelInfo && c.node.model, stateLabel].filter(Boolean).join(' · ');
}

/** 入口副标题的五种状态（#6151 A）。纯函数：给一组来源候选，返回该显示哪一句。 */
export type SourceEntryState = 'checking' | 'available' | 'allStopped' | 'none' | 'failed';

export function sourceEntryState(input: {
  loading: boolean;
  failed: boolean;
  sources: readonly { active: boolean }[];
}): SourceEntryState {
  if (input.failed) return 'failed';
  if (input.loading) return 'checking';
  if (!input.sources.length) return 'none';
  if (input.sources.every(s => !s.active)) return 'allStopped';
  return 'available';
}

/** #6151 D：按过滤前可选项数决定是否展示搜索框（0–4 隐藏，≥ 5 显示；输入后变少不撤框；远程搜索保留）。 */
export const PALETTE_SEARCH_THRESHOLD = 5;

export function shouldShowPaletteSearch(
  unfilteredCount: number,
  query: string,
  options?: { remoteSearch?: boolean },
): boolean {
  if (options?.remoteSearch) return true;
  if (query.trim().length > 0) return true;
  return unfilteredCount >= PALETTE_SEARCH_THRESHOLD;
}

// ── #6151 A/B/DoD2: 按 (serverUrl, token, network_id, daemon_node_id) 分键的共享探测与启动确认缓存 ──

export interface UnconfirmedSourceStart {
  nodeId: string;
  alias: string;
  requestId: string | null;
  status: 'starting' | 'timed_out';
}

export interface SourceProbeState {
  status: 'idle' | 'loading' | 'ready' | 'failed';
  pick: SourcePick | null;
  error: string | null;
  lastSuccessSourceId: string | null;
  probedAvailableIds: string[];
  unconfirmedStart: UnconfirmedSourceStart | null;
  requestSeq: number;
}

const EMPTY_PROBE: SourceProbeState = {
  status: 'idle',
  pick: null,
  error: null,
  lastSuccessSourceId: null,
  probedAvailableIds: [],
  unconfirmedStart: null,
  requestSeq: 0,
};

const probeStore = new Map<string, SourceProbeState>();
const probeListeners = new Map<string, Set<() => void>>();

export function sourceScopeKey(
  cfg: Pick<HubConfig, 'serverUrl' | 'token' | 'networkId'>,
  daemonNodeId: string,
): string {
  return JSON.stringify([cfg.serverUrl, cfg.token, cfg.networkId ?? '', daemonNodeId]);
}

function emitProbe(scopeKey: string): void {
  const set = probeListeners.get(scopeKey);
  if (!set) return;
  for (const fn of [...set]) fn();
}

export function getSourceProbeState(scopeKey: string): SourceProbeState {
  return probeStore.get(scopeKey) ?? EMPTY_PROBE;
}

export function subscribeSourceProbe(scopeKey: string, listener: () => void): () => void {
  let set = probeListeners.get(scopeKey);
  if (!set) {
    set = new Set();
    probeListeners.set(scopeKey, set);
  }
  set.add(listener);
  return () => {
    set!.delete(listener);
    if (set!.size === 0) probeListeners.delete(scopeKey);
  };
}

function reapplyUnconfirmedToPick(
  pick: SourcePick | null,
  lastSuccessSourceId: string | null,
  probedAvailableIds: readonly string[],
  unconfirmedStartNodeId: string | null,
): SourcePick | null {
  if (!pick) return null;
  const remapped: SourceCandidate[] = pick.sources.map(c => {
    const availability = sourceAvailabilityOf(c.node, probedAvailableIds, unconfirmedStartNodeId);
    return {
      ...c,
      availability,
      active: availability === 'running' || availability === 'unknown',
    };
  });
  return { ...pick, sources: sortSourceCandidates(remapped, lastSuccessSourceId) };
}

/**
 * 发起（或强制重试）指定 (network, daemon) 的来源探测。
 * 切机器或再次重试时递增 requestSeq，旧响应到达时严格丢弃，绝不污染当前机器状态。
 * 若存在 unconfirmedStart，且节点尚未进入明确运行态，则继续拦截为不可选（绝不误入 browse）。
 */
export async function loadSourceProbe(
  cfg: HubConfig,
  daemonNodeId: string,
  options?: { force?: boolean; fetchNodes?: typeof fetchHubNodes },
): Promise<SourceProbeState> {
  const key = sourceScopeKey(cfg, daemonNodeId);
  const prev = getSourceProbeState(key);
  if (!options?.force && prev.status === 'ready' && prev.pick) return prev;

  const seq = prev.requestSeq + 1;
  const loadingState: SourceProbeState = {
    ...prev,
    status: 'loading',
    error: null,
    requestSeq: seq,
  };
  probeStore.set(key, loadingState);
  emitProbe(key);

  const fetcher = options?.fetchNodes ?? fetchHubNodes;
  try {
    const result = await fetcher(cfg, { light: true });
    const latest = getSourceProbeState(key);
    if (latest.requestSeq !== seq) return latest;

    let nextUnconfirmed = latest.unconfirmedStart;
    if (nextUnconfirmed) {
      const liveRow = (result.nodes ?? []).find(n => n.node_id === nextUnconfirmed!.nodeId);
      const ls = (liveRow?.lifecycle_state ?? '').trim();
      if (EXPLICIT_RUNNING_STATES.has(ls)) {
        nextUnconfirmed = null;
      }
    }

    const pick = pickSourceNodes(result.nodes ?? [], daemonNodeId, {
      lastSuccessSourceId: latest.lastSuccessSourceId,
      probedAvailableIds: latest.probedAvailableIds,
      unconfirmedStartNodeId: nextUnconfirmed?.nodeId ?? null,
    });
    const next: SourceProbeState = {
      ...latest,
      status: 'ready',
      pick,
      error: null,
      unconfirmedStart: nextUnconfirmed,
    };
    probeStore.set(key, next);
    emitProbe(key);
    return next;
  } catch (e: unknown) {
    const latest = getSourceProbeState(key);
    if (latest.requestSeq !== seq) return latest;
    const next: SourceProbeState = {
      ...latest,
      status: 'failed',
      error: e instanceof Error ? e.message : String(e),
    };
    probeStore.set(key, next);
    emitProbe(key);
    return next;
  }
}

export interface StartStoppedSourceDeps {
  runNodeLifecycleAction: typeof runNodeLifecycleAction;
  fetchNodeLifecycleRequest: typeof fetchNodeLifecycleRequest;
  fetchNodes: typeof fetchHubNodes;
  sleep: (ms: number) => Promise<void>;
  now: () => number;
  pollMs: number;
  deadlineMs: number;
}

export type StartStoppedSourceResult =
  | { status: 'confirmed'; nodeId: string }
  | { status: 'timed_out'; nodeId: string; requestId: string | null }
  | { status: 'failed'; error: string }
  | { status: 'locked' };

/**
 * #6151 DoD 2 (#87966)：手动启动已停节点并轮询确认运行态。
 * - 绝不与超时共用「s.active」出口：仅当 Hub 明确确认 `started` 或节点进入 `active/running/online` 才返回 confirmed。
 * - 超时时（仍 pending + starting/缺状态/stopped）将节点留在 `unconfirmedStart` 锁定态，绝不自动进入 browse，
 *   并阻止重复提交 start_node，直到用户点击「刷新状态」证实运行或终态失败。
 */
export async function startStoppedSourceAndConfirm(
  cfg: HubConfig,
  daemonNodeId: string,
  target: HubNode,
  deps?: Partial<StartStoppedSourceDeps>,
): Promise<StartStoppedSourceResult> {
  const key = sourceScopeKey(cfg, daemonNodeId);
  const cur = getSourceProbeState(key);
  if (cur.unconfirmedStart) return { status: 'locked' };

  const alias = target.alias || target.node_id;
  const runAction = deps?.runNodeLifecycleAction ?? runNodeLifecycleAction;
  const getReq = deps?.fetchNodeLifecycleRequest ?? fetchNodeLifecycleRequest;
  const getNodes = deps?.fetchNodes ?? fetchHubNodes;
  const sleep = deps?.sleep ?? ((ms: number) => new Promise<void>(resolve => setTimeout(resolve, ms)));
  const now = deps?.now ?? Date.now;
  const pollMs = deps?.pollMs ?? 1500;
  const deadlineMs = deps?.deadlineMs ?? 15000;

  const setUnconfirmed = (next: UnconfirmedSourceStart | null, markConfirmedRunning = false) => {
    const latest = getSourceProbeState(key);
    const probed = markConfirmedRunning && !latest.probedAvailableIds.includes(target.node_id)
      ? [...latest.probedAvailableIds, target.node_id]
      : latest.probedAvailableIds;
    probeStore.set(key, {
      ...latest,
      unconfirmedStart: next,
      probedAvailableIds: probed,
      pick: reapplyUnconfirmedToPick(latest.pick, latest.lastSuccessSourceId, probed, next?.nodeId ?? null),
    });
    emitProbe(key);
  };

  setUnconfirmed({ nodeId: target.node_id, alias, requestId: null, status: 'starting' });

  let reqId: string | null = null;
  try {
    const res = await runAction(cfg, 'start_node', target);
    if (!res.ok) {
      if (res.uncertain) {
        setUnconfirmed({ nodeId: target.node_id, alias, requestId: null, status: 'timed_out' });
        return { status: 'timed_out', nodeId: target.node_id, requestId: null };
      }
      setUnconfirmed(null);
      return { status: 'failed', error: startErrorMessage(res.error) };
    }
    reqId = res.request_id ?? null;
    setUnconfirmed({ nodeId: target.node_id, alias, requestId: reqId, status: 'starting' });
  } catch (e: unknown) {
    setUnconfirmed({ nodeId: target.node_id, alias, requestId: null, status: 'timed_out' });
    return { status: 'timed_out', nodeId: target.node_id, requestId: null };
  }

  const deadline = now() + deadlineMs;
  while (now() < deadline) {
    if (reqId) {
      const req = await getReq(cfg, 'start', reqId).catch(() => null);
      if (req && req.node_id === target.node_id) {
        if (req.status === 'started') {
          setUnconfirmed(null, true);
          await loadSourceProbe(cfg, daemonNodeId, { force: true, fetchNodes: getNodes });
          return { status: 'confirmed', nodeId: target.node_id };
        }
        if (req.status !== 'pending' && req.status !== 'delivered') {
          setUnconfirmed(null);
          await loadSourceProbe(cfg, daemonNodeId, { force: true, fetchNodes: getNodes });
          return { status: 'failed', error: startErrorMessage(req.error || req.status) };
        }
      }
    }
    const refreshed = await getNodes(cfg, { light: true }).catch(() => null);
    if (refreshed) {
      const liveRow = (refreshed.nodes ?? []).find(n => n.node_id === target.node_id);
      const ls = (liveRow?.lifecycle_state ?? '').trim();
      if (EXPLICIT_RUNNING_STATES.has(ls)) {
        setUnconfirmed(null, true);
        await loadSourceProbe(cfg, daemonNodeId, { force: true, fetchNodes: async () => refreshed });
        return { status: 'confirmed', nodeId: target.node_id };
      }
      if (ls === 'start_failed') {
        setUnconfirmed(null);
        await loadSourceProbe(cfg, daemonNodeId, { force: true, fetchNodes: async () => refreshed });
        return { status: 'failed', error: startErrorMessage('start_failed') };
      }
    }
    if (now() >= deadline) break;
    await sleep(pollMs);
  }

  // 超时未确认：显式落入 timed_out，绝不复用 s.active 误入 browse！
  setUnconfirmed({ nodeId: target.node_id, alias, requestId: reqId, status: 'timed_out' });
  await loadSourceProbe(cfg, daemonNodeId, { force: true, fetchNodes: getNodes });
  const after = getSourceProbeState(key);
  if (!after.unconfirmedStart && after.pick?.sources.some(s => s.node.node_id === target.node_id && s.availability === 'running')) {
    return { status: 'confirmed', nodeId: target.node_id };
  }
  return { status: 'timed_out', nodeId: target.node_id, requestId: reqId };
}

/**
 * #6151 DoD 2 (#87966)：用户点击「刷新状态」复核未确认的手动启动。
 * - 仅当 Hub 确认 `started` 或节点进入 `active/running/online` 时解除锁定并允许直达 browse。
 * - 仍为 pending + starting/缺状态 时保持锁定，绝不误入列表、绝不重复启动。
 */
export async function recheckUnconfirmedSourceStart(
  cfg: HubConfig,
  daemonNodeId: string,
  deps?: Partial<Pick<StartStoppedSourceDeps, 'fetchNodeLifecycleRequest' | 'fetchNodes'>>,
): Promise<
  | { status: 'none' }
  | { status: 'confirmed'; nodeId: string }
  | { status: 'failed'; error: string }
  | { status: 'still_unconfirmed' }
> {
  const key = sourceScopeKey(cfg, daemonNodeId);
  const cur = getSourceProbeState(key);
  const unconfirmed = cur.unconfirmedStart;
  if (!unconfirmed) return { status: 'none' };

  const getReq = deps?.fetchNodeLifecycleRequest ?? fetchNodeLifecycleRequest;
  const getNodes = deps?.fetchNodes ?? fetchHubNodes;

  if (unconfirmed.requestId) {
    const req = await getReq(cfg, 'start', unconfirmed.requestId).catch(() => null);
    if (req && req.node_id === unconfirmed.nodeId) {
      if (req.status === 'started') {
        const latest = getSourceProbeState(key);
        const probed = latest.probedAvailableIds.includes(unconfirmed.nodeId)
          ? latest.probedAvailableIds
          : [...latest.probedAvailableIds, unconfirmed.nodeId];
        probeStore.set(key, { ...latest, unconfirmedStart: null, probedAvailableIds: probed });
        emitProbe(key);
        await loadSourceProbe(cfg, daemonNodeId, { force: true, fetchNodes: getNodes });
        return { status: 'confirmed', nodeId: unconfirmed.nodeId };
      }
      if (req.status !== 'pending' && req.status !== 'delivered') {
        const latest = getSourceProbeState(key);
        probeStore.set(key, { ...latest, unconfirmedStart: null });
        emitProbe(key);
        await loadSourceProbe(cfg, daemonNodeId, { force: true, fetchNodes: getNodes });
        return { status: 'failed', error: startErrorMessage(req.error || req.status) };
      }
    }
  }

  try {
    const refreshed = await getNodes(cfg, { light: true });
    const liveRow = (refreshed.nodes ?? []).find(n => n.node_id === unconfirmed.nodeId);
    const ls = (liveRow?.lifecycle_state ?? '').trim();
    if (EXPLICIT_RUNNING_STATES.has(ls)) {
      const latest = getSourceProbeState(key);
      const probed = latest.probedAvailableIds.includes(unconfirmed.nodeId)
        ? latest.probedAvailableIds
        : [...latest.probedAvailableIds, unconfirmed.nodeId];
      probeStore.set(key, { ...latest, unconfirmedStart: null, probedAvailableIds: probed });
      emitProbe(key);
      await loadSourceProbe(cfg, daemonNodeId, { force: true, fetchNodes: async () => refreshed });
      return { status: 'confirmed', nodeId: unconfirmed.nodeId };
    }
    if (ls === 'start_failed') {
      const latest = getSourceProbeState(key);
      probeStore.set(key, { ...latest, unconfirmedStart: null });
      emitProbe(key);
      await loadSourceProbe(cfg, daemonNodeId, { force: true, fetchNodes: async () => refreshed });
      return { status: 'failed', error: startErrorMessage('start_failed') };
    }
    // 仍为 starting / 缺状态 / stopped：保持 unconfirmedStart 锁定，刷新快照但不解锁！
    await loadSourceProbe(cfg, daemonNodeId, { force: true, fetchNodes: async () => refreshed });
    return { status: 'still_unconfirmed' };
  } catch {
    return { status: 'still_unconfirmed' };
  }
}

/** 记录某来源节点在本机只读目录读取成功：下次同机默认优先该节点，且记为已证实可用。 */
export function recordSourceReadSuccess(scopeKey: string, sourceNodeId: string): void {
  const prev = getSourceProbeState(scopeKey);
  const probed = prev.probedAvailableIds.includes(sourceNodeId)
    ? prev.probedAvailableIds
    : [...prev.probedAvailableIds, sourceNodeId];
  const pick = prev.pick
    ? {
        ...prev.pick,
        sources: sortSourceCandidates(
          prev.pick.sources.map(c =>
            c.node.node_id === sourceNodeId && c.availability !== 'stopped' && c.availability !== 'starting'
              ? { ...c, availability: 'running' as const, active: true }
              : c,
          ),
          sourceNodeId,
        ),
      }
    : prev.pick;
  probeStore.set(scopeKey, {
    ...prev,
    lastSuccessSourceId: sourceNodeId,
    probedAvailableIds: probed,
    pick,
  });
  emitProbe(scopeKey);
}

export function resetSourceProbeStoreForTest(): void {
  probeStore.clear();
  probeListeners.clear();
}

export type LauncherViewMode =
  | 'loading'
  | 'probe_failed'
  | 'all_stopped'
  | 'unbound_on_host'
  | 'no_compatible'
  | 'switch_source'
  | 'browse';

/** #6151 B/C (#87966)：纯视图状态判定；启动中/超时未确认时严禁自动进入 browse。 */
export function resolveLauncherMode(input: {
  probe: SourceProbeState;
  activeSourceId: string | null;
  switching: boolean;
}): LauncherViewMode {
  const { probe, activeSourceId, switching } = input;
  if (probe.unconfirmedStart) return 'all_stopped';
  if (probe.status === 'failed') return 'probe_failed';
  if (probe.status === 'idle' || probe.status === 'loading' || !probe.pick) return 'loading';
  const { sources, unboundOnHost } = probe.pick;
  if (sources.length === 0) return unboundOnHost > 0 ? 'unbound_on_host' : 'no_compatible';
  const selectable = sources.filter(c => c.active);
  if (selectable.length === 0) return 'all_stopped';
  if (switching && selectable.length > 1) return 'switch_source';
  if (activeSourceId && selectable.some(c => c.node.node_id === activeSourceId)) return 'browse';
  return 'browse';
}
