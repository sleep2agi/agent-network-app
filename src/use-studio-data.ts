// #6329 + #6349 (parent #6289) — Independent live data hook for StudioScreen.
// Connects directly to CommHub department/node/status/requirement/live-flow APIs with
// resilient network resolution, lightweight `?light=1` status polling, unscoped fallback,
// and optional external snapshot adapters that degrade gracefully to generic CommHub mode.
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import {
  fetchHubNodes,
  fetchScopedStatus,
  fetchStatus,
  type HubConfig,
  type HubNode,
  type Session,
} from './api';
import { fetchDepartmentNodes, fetchDepartmentRequirements, fetchOrg, type DepartmentNode } from './org-api';
import { studioChatDirectory } from './studio-chat';
import { scopeExecution, type ObservedExecution } from './execution-counts';
import { useExecutionCounts } from './use-execution-counts';
import { fetchOrgLiveFlow, type OrgLiveFlowEdge, type OrgLiveFlowEvent, type OrgLiveFlowSnapshot } from './org-live-flow';
import type { OrgData } from './org-model';
import { listRequirementsFull } from './requirements-hub';
import type { Requirement } from './requirements-model';
import {
  STUDIO_ALL_ORG_ID,
  buildStudioOrgOptions,
  computeStudioMetrics,
  normalizeStudioMembers,
  studioDisplayMembers,
  normalizeStudioRequirements,
  type StudioExternalAdapter,
  type StudioExternalAdapterStatus,
  type StudioExternalEvent,
  type StudioExternalSnapshot,
  type StudioMember,
  type StudioMetrics,
  type StudioOrgOption,
  type StudioRequirementItem,
} from './studio-model';
import { mergeStudioEvents } from './studio-live-feed';
import { pickDefaultNetworkId } from './user-admin';
import { fetchAuthMe } from './user-admin-api';

const DEFAULT_POLL_MS = 15_000;
const INITIAL_RETRY_MS = 2_500;

export interface UseStudioDataOptions {
  allLabel: string;
  showModelInfo?: boolean;
  pollMs?: number;
  progressiveMap?: boolean;
  externalAdapters?: readonly StudioExternalAdapter[];
}

interface StudioRosterPreview {
  network: string;
  org: OrgData;
  nodes: HubNode[];
  sessions: Session[];
  requirements?: Requirement[];
  activity?: OrgLiveFlowSnapshot;
}

export interface StudioDataState {
  pendingDetails?: { tasks: boolean; activity: boolean };
  execution?: ObservedExecution | null;
  resolvedNetworkId: string | null;
  selectedOrgId: string;
  setSelectedOrgId: (orgId: string) => void;
  orgOptions: StudioOrgOption[];
  selectedOrg: StudioOrgOption;
  orgData: OrgData | null;
  members: StudioMember[];
  chatAliases: ReadonlyMap<string, string>;
  requirements: StudioRequirementItem[];
  liveFlowEvents: OrgLiveFlowEvent[];
  liveFlowEdges: OrgLiveFlowEdge[];
  metrics: StudioMetrics;
  externalSnapshot: StudioExternalSnapshot | null;
  externalStatus: StudioExternalAdapterStatus;
  retryExternal: () => void;
  loading: boolean;
  refreshing: boolean;
  error: string | null;
  lastUpdatedAt: number | null;
  latencyMs: number | null;
  refresh: () => void;
}

export interface StudioBaseFetchDeps {
  fetchAuthMe: typeof fetchAuthMe;
  fetchOrg: typeof fetchOrg;
  fetchHubNodes: typeof fetchHubNodes;
  fetchScopedStatus: typeof fetchScopedStatus;
  fetchStatus: typeof fetchStatus;
  listRequirementsFull: typeof listRequirementsFull;
  fetchOrgLiveFlow: typeof fetchOrgLiveFlow;
}

export interface StudioBaseFetchResult {
  resolvedNetworkId: string | null;
  orgData: OrgData | null;
  orgOk: boolean;
  nodes: HubNode[];
  nodesOk: boolean;
  rosterNetwork: string | null;
  sessions: Session[];
  sessionsOk: boolean;
  requirements: Requirement[];
  reqsOk: boolean;
  liveFlow: OrgLiveFlowSnapshot | null;
  flowOk: boolean;
  anySucceeded: boolean;
  latencyMs: number;
}

const DEFAULT_FETCH_DEPS: StudioBaseFetchDeps = {
  fetchAuthMe,
  fetchOrg,
  fetchHubNodes,
  fetchScopedStatus,
  fetchStatus,
  listRequirementsFull,
  fetchOrgLiveFlow,
};

async function resolveEffectiveNetworkId(
  cfg: HubConfig,
  deps: Pick<StudioBaseFetchDeps, 'fetchAuthMe'>,
  forceLookup = false,
): Promise<string | null> {
  const explicit = cfg.networkId?.trim() || '';
  if (explicit && !forceLookup) return explicit;
  try {
    const me = await deps.fetchAuthMe(cfg);
    if (!me) return explicit || null;
    const nets = Array.isArray(me.networks) ? me.networks : [];
    const matched = explicit ? nets.find(n => n.network_id === explicit) : undefined;
    if (matched?.network_id) return matched.network_id;
    const picked = pickDefaultNetworkId(me);
    return picked ?? nets[0]?.network_id ?? (explicit || null);
  } catch {
    return explicit || null;
  }
}

/**
 * Pure resilient fetch orchestrator for StudioScreen live data (#6349).
 * Fixes the Windows v0.2.742 "all-0 / unreachable" root causes:
 *  1. Never calls `fetchNodeStatus` (which threw synchronously on empty `networkId`
 *     and pulled full 533KB+ payloads instead of `?light=1`).
 *  2. Resolves missing or stale `networkId` via `/api/auth/me` (same as OrgWorkspace).
 *  3. Falls back to unscoped `/api/status?light=1` + `/api/nodes?light=1` when a stale
 *     `networkId` fails or yields 0 nodes, so any signed-in account sees live nodes.
 */
export async function fetchStudioBaseSnapshot(
  cfg: HubConfig,
  opts: {
    onRoster?: (preview: StudioRosterPreview) => void;
    prevLiveFlow?: OrgLiveFlowSnapshot | null;
    signal?: AbortSignal;
    deps?: Partial<StudioBaseFetchDeps>;
  } = {},
): Promise<StudioBaseFetchResult> {
  const deps: StudioBaseFetchDeps = { ...DEFAULT_FETCH_DEPS, ...opts.deps };
  const startedAt = Date.now();

  let effectiveNetworkId = await resolveEffectiveNetworkId(cfg, deps, false);
  let scopedCfg: HubConfig = effectiveNetworkId
    ? { ...cfg, networkId: effectiveNetworkId }
    : { ...cfg, networkId: undefined };

  const runCoreBatch = async (targetCfg: HubConfig, targetNetId: string | null) => {
    const roster = Promise.allSettled([
      targetNetId ? deps.fetchOrg(targetCfg, targetNetId) : Promise.resolve(null),
      deps.fetchHubNodes(targetCfg, { light: true }),
      targetNetId ? deps.fetchScopedStatus(targetCfg) : deps.fetchStatus(targetCfg),
    ]);
    const ready: Pick<StudioRosterPreview, 'requirements' | 'activity'> = {};
    const details = Promise.allSettled([
      deps.listRequirementsFull(targetCfg, { summary: true }).then(result => {
        if (Array.isArray(result.rows)) ready.requirements = result.rows;
        return result;
      }),
      deps.fetchOrgLiveFlow(targetCfg, { includeExecution: true, prev: opts.prevLiveFlow ?? null, signal: opts.signal }).then(result => {
        if (result.kind === 'ok') ready.activity = result.snapshot;
        return result;
      }),
    ]);
    const [org, people, status] = await roster;
    // Keep the normal five responses in a single render. Only surface a
    // scoped, nonempty roster if the other two requests are actually slow.
    let preview: ReturnType<typeof setTimeout> | undefined;
    if (opts.onRoster && targetNetId && !opts.signal?.aborted &&
        org.status === 'fulfilled' && org.value &&
        people.status === 'fulfilled' && Array.isArray(people.value?.nodes) && people.value.nodes.length &&
        status.status === 'fulfilled' && Array.isArray(status.value?.sessions)) {
      const tree = org.value;
      preview = setTimeout(() => {
        if (!opts.signal?.aborted) opts.onRoster?.({
          network: targetNetId, org: tree, nodes: people.value.nodes, sessions: status.value.sessions, ...ready,
        });
      }, 90);
    }
    const [tasks, flow] = await details;
    clearTimeout(preview);
    return [org, people, status, tasks, flow] as const;
  };

  let [orgRes, nodesRes, statusRes, reqsRes, flowRes] = await runCoreBatch(scopedCfg, effectiveNetworkId);

  let orgData: OrgData | null = orgRes.status === 'fulfilled' ? orgRes.value : null;
  let orgOk = orgRes.status === 'fulfilled' && Boolean(effectiveNetworkId);
  let nodes: HubNode[] = nodesRes.status === 'fulfilled' && Array.isArray(nodesRes.value?.nodes)
    ? nodesRes.value.nodes
    : [];
  let nodesOk = nodesRes.status === 'fulfilled';
  let sessions: Session[] = statusRes.status === 'fulfilled' && Array.isArray(statusRes.value?.sessions)
    ? statusRes.value.sessions
    : [];
  let sessionsOk = statusRes.status === 'fulfilled';
  let requirements: Requirement[] = reqsRes.status === 'fulfilled' && Array.isArray(reqsRes.value?.rows)
    ? reqsRes.value.rows
    : [];
  let reqsOk = reqsRes.status === 'fulfilled';
  let liveFlow: OrgLiveFlowSnapshot | null = flowRes.status === 'fulfilled' && flowRes.value.kind === 'ok'
    ? flowRes.value.snapshot
    : null;
  let flowOk = flowRes.status === 'fulfilled';

  // Recovery pass 1: If explicit `cfg.networkId` was stale/unprivileged (all core failed or
  // returned 0 nodes + 0 sessions), re-verify active network via `/api/auth/me` and retry once.
  const looksEmptyOrBroken = (!nodesOk && !sessionsOk) || (nodes.length === 0 && sessions.length === 0);
  if (looksEmptyOrBroken && !opts.signal?.aborted) {
    const verifiedNetId = await resolveEffectiveNetworkId(cfg, deps, true);
    if (verifiedNetId && verifiedNetId !== effectiveNetworkId && !opts.signal?.aborted) {
      effectiveNetworkId = verifiedNetId;
      scopedCfg = { ...cfg, networkId: verifiedNetId };
      [orgRes, nodesRes, statusRes, reqsRes, flowRes] = await runCoreBatch(scopedCfg, effectiveNetworkId);
      if (orgRes.status === 'fulfilled') {
        orgData = orgRes.value;
        orgOk = true;
      }
      if (nodesRes.status === 'fulfilled' && Array.isArray(nodesRes.value?.nodes)) {
        nodes = nodesRes.value.nodes;
        nodesOk = true;
      }
      if (statusRes.status === 'fulfilled' && Array.isArray(statusRes.value?.sessions)) {
        sessions = statusRes.value.sessions;
        sessionsOk = true;
      }
      if (reqsRes.status === 'fulfilled' && Array.isArray(reqsRes.value?.rows)) {
        requirements = reqsRes.value.rows;
        reqsOk = true;
      }
      if (flowRes.status === 'fulfilled') {
        flowOk = true;
        if (flowRes.value.kind === 'ok') liveFlow = flowRes.value.snapshot;
      }
    }
  }

  // Unscoped recovery rows below are safe to display, never a send target.
  let rosterNetwork = effectiveNetworkId;
  // Recovery pass 2: If scoped queries STILL yielded 0 nodes & 0 sessions (e.g. cross-network
  // desktop session where active nodes live in another network), fall back cleanly to unscoped
  // lightweight `/api/status?light=1` + `/api/nodes?light=1`.
  if (effectiveNetworkId && nodes.length === 0 && sessions.length === 0 && !opts.signal?.aborted) {
    const unscopedCfg: HubConfig = { ...cfg, networkId: undefined };
    const [uNodesRes, uStatusRes, uReqsRes] = await Promise.allSettled([
      deps.fetchHubNodes(unscopedCfg, { light: true }),
      deps.fetchStatus(unscopedCfg),
      reqsOk && requirements.length > 0 ? Promise.resolve(null) : deps.listRequirementsFull(unscopedCfg, { summary: true }),
    ]);
    if (uNodesRes.status === 'fulfilled' && Array.isArray(uNodesRes.value?.nodes) && uNodesRes.value.nodes.length > 0) {
      rosterNetwork = null;
      nodes = uNodesRes.value.nodes;
      nodesOk = true;
    }
    if (uStatusRes.status === 'fulfilled' && Array.isArray(uStatusRes.value?.sessions) && uStatusRes.value.sessions.length > 0) {
      sessions = uStatusRes.value.sessions;
      sessionsOk = true;
      // Adopt networkId from live sessions if orgData is still missing
      if (!orgData) {
        const inferredNet = sessions.find(s => typeof s.network_id === 'string' && s.network_id.trim())?.network_id?.trim();
        if (inferredNet && inferredNet !== effectiveNetworkId) {
          effectiveNetworkId = inferredNet;
          try {
            const recoveredOrg = await deps.fetchOrg({ ...cfg, networkId: inferredNet }, inferredNet);
            if (recoveredOrg) {
              orgData = recoveredOrg;
              orgOk = true;
            }
          } catch {
            // Optional org tree fallback
          }
        }
      }
    }
    if (uReqsRes.status === 'fulfilled' && uReqsRes.value && Array.isArray(uReqsRes.value.rows)) {
      if (requirements.length === 0) requirements = uReqsRes.value.rows;
      reqsOk = true;
    }
  }

  const anySucceeded = orgOk || nodesOk || sessionsOk || reqsOk || flowOk;
  return {
    resolvedNetworkId: effectiveNetworkId,
    orgData,
    orgOk,
    nodes,
    nodesOk,
    rosterNetwork,
    sessions,
    sessionsOk,
    requirements,
    reqsOk,
    liveFlow,
    flowOk,
    anySucceeded,
    latencyMs: Math.max(1, Date.now() - startedAt),
  };
}

export function useStudioData(cfg: HubConfig, opts: UseStudioDataOptions): StudioDataState {
  const pollMs = opts.pollMs ?? DEFAULT_POLL_MS;
  const adapters = opts.externalAdapters ?? [];

  const progressiveMap = useRef(opts.progressiveMap);
  progressiveMap.current = opts.progressiveMap;
  const cfgRef = useRef(cfg);
  cfgRef.current = cfg;
  const { value: execution, begin: beginExecution } = useExecutionCounts(cfg, null);
  const cfgKey = `${cfg.serverUrl}|${cfg.token}|${cfg.networkId ?? ''}|${cfg.profileId ?? ''}`;

  const [selectedOrgId, setSelectedOrgId] = useState<string>(STUDIO_ALL_ORG_ID);
  const [resolvedNetworkId, setResolvedNetworkId] = useState<string | null>(cfg.networkId ?? null);
  const [orgData, setOrgData] = useState<OrgData | null>(null);
  const [nodes, setNodes] = useState<HubNode[]>([]);
  const [rosterScope, setRosterScope] = useState<{ account: string; network: string } | null>(null);
  const [sessions, setSessions] = useState<Session[]>([]);
  const [allRequirements, setAllRequirements] = useState<Requirement[]>([]);
  const [storedDeptNodeIds, setDeptNodeIds] = useState<ReadonlySet<string> | null>(null);
  const [storedDegradedByNodeId, setDegradedByNodeId] = useState<ReadonlyMap<string, DepartmentNode['degraded']> | null>(null);
  const [storedDeptRequirements, setDeptRequirements] = useState<Requirement[] | null>(null);
  const [liveFlow, setLiveFlow] = useState<OrgLiveFlowSnapshot | null>(null);
  const liveFlowRef = useRef<OrgLiveFlowSnapshot | null>(null);
  const hasGoodDataRef = useRef(false);
  const retryDoneRef = useRef(false);
  const retryTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [storedExternalSnapshot, setExternalSnapshot] = useState<StudioExternalSnapshot | null>(null);
  const [storedExternalStatus, setExternalStatus] = useState<StudioExternalAdapterStatus>('idle');
  const [externalRefreshTick, setExternalRefreshTick] = useState(0);
  const [pendingDetails, setPendingDetails] = useState<StudioDataState['pendingDetails']>();
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [lastUpdatedAt, setLastUpdatedAt] = useState<number | null>(null);
  const [latencyMs, setLatencyMs] = useState<number | null>(null);

  const epochRef = useRef(0);
  const abortRef = useRef<AbortController | null>(null);

  // Drop a partial roster before a changed account or network can paint.
  useLayoutEffect(() => {
    abortRef.current?.abort();
    setPendingDetails(undefined);
    setRefreshing(false);
    setSelectedOrgId(STUDIO_ALL_ORG_ID);
    setResolvedNetworkId(cfgRef.current.networkId ?? null);
    setOrgData(null);
    setNodes([]);
    setRosterScope(null);
    setSessions([]);
    setAllRequirements([]);
    setDeptNodeIds(null);
    setDegradedByNodeId(null);
    setDeptRequirements(null);
    setLiveFlow(null);
    liveFlowRef.current = null;
    hasGoodDataRef.current = false;
    retryDoneRef.current = false;
    setExternalSnapshot(null);
    setExternalStatus('idle');
    setError(null);
    setLastUpdatedAt(null);
    setLatencyMs(null);
    setLoading(true);
  }, [cfgKey]);

  const orgOptions = useMemo(
    () => buildStudioOrgOptions(orgData, {
      allLabel: opts.allLabel,
      totalNodeCount: Math.max(nodes.length, sessions.length) || undefined,
      externalAdapters: adapters,
    }),
    [orgData, opts.allLabel, nodes.length, sessions.length, adapters],
  );

  const selectedOrg = useMemo(
    () => orgOptions.find(o => o.id === selectedOrgId) ?? orgOptions[0],
    [orgOptions, selectedOrgId],
  );

  const loadBase = useCallback(async (isManual: boolean) => {
    const activeCfg = cfgRef.current;
    if (!activeCfg.serverUrl?.trim() || !activeCfg.token?.trim()) {
      setLoading(false);
      setRefreshing(false);
      return;
    }

    const run = epochRef.current + 1;
    epochRef.current = run;
    abortRef.current?.abort();
    const ctrl = new AbortController();
    abortRef.current = ctrl;
    if (retryTimerRef.current) {
      clearTimeout(retryTimerRef.current);
      retryTimerRef.current = null;
    }

    if (isManual) setRefreshing(true);
    const acceptExecution = beginExecution();
    try {
      const res = await fetchStudioBaseSnapshot(activeCfg, {
        prevLiveFlow: liveFlowRef.current,
        // The preview is for navigation only. The complete poll below
        // still owns chat/call routing, execution counts and timestamps.
        onRoster: !progressiveMap.current || hasGoodDataRef.current ? undefined : preview => {
          if (ctrl.signal.aborted || epochRef.current !== run || !progressiveMap.current) return;
          setResolvedNetworkId(preview.network);
          setOrgData(preview.org);
          setNodes(preview.nodes);
          setSessions(preview.sessions);
          if (preview.activity) setLiveFlow(preview.activity);
          if (preview.requirements) setAllRequirements(preview.requirements);
          setPendingDetails({ tasks: !preview.requirements, activity: !preview.activity });
        },
        signal: ctrl.signal,
      });
      if (ctrl.signal.aborted || epochRef.current !== run) return;

      if (res.resolvedNetworkId) setResolvedNetworkId(res.resolvedNetworkId);
      if (res.orgOk) setOrgData(res.orgData);
      if (res.nodesOk) {
        setNodes(res.nodes);
        setRosterScope(res.rosterNetwork ? { account: cfgKey, network: res.rosterNetwork } : null);
      }
      if (res.sessionsOk) setSessions(res.sessions);
      if (res.reqsOk) setAllRequirements(res.requirements);
      if (res.liveFlow) {
        liveFlowRef.current = res.liveFlow;
        setLiveFlow(res.liveFlow);
      }

      acceptExecution(res.flowOk ? liveFlowRef.current?.execution : null, res.resolvedNetworkId ?? undefined);
      if (res.anySucceeded) {
        hasGoodDataRef.current = true;
        setError(null);
        setLastUpdatedAt(Date.now());
        setLatencyMs(res.latencyMs);
      } else {
        if (!hasGoodDataRef.current && !isManual && !retryDoneRef.current) {
          retryDoneRef.current = true;
          retryTimerRef.current = setTimeout(() => {
            void loadBase(false);
          }, INITIAL_RETRY_MS);
        } else {
          setError('fetch_failed');
        }
      }
    } catch {
      if (!ctrl.signal.aborted && epochRef.current === run) {
        acceptExecution(null);
        setError('fetch_failed');
      }
    } finally {
      if (!ctrl.signal.aborted && epochRef.current === run) {
        setLoading(false);
        setRefreshing(false);
      }
    }
  }, [cfgKey, beginExecution]);

  useEffect(() => {
    void loadBase(false);
    if (pollMs <= 0) {
      return () => {
        if (retryTimerRef.current) clearTimeout(retryTimerRef.current);
        abortRef.current?.abort();
      };
    }
    const id = setInterval(() => { void loadBase(false); }, pollMs);
    return () => {
      clearInterval(id);
      if (retryTimerRef.current) clearTimeout(retryTimerRef.current);
      abortRef.current?.abort();
    };
  }, [loadBase, pollMs]);

  const matchedAdapter = useMemo(
    () => adapters.find(a => a.matchDepartment(selectedOrg)) ?? null,
    [adapters, selectedOrg],
  );

  // The base poll replaces every org object. Use the scope fields so a
  // refresh of the same team won't clear the preview or start a second poll.
  const scope = useMemo(() => ({
    id: selectedOrg.id,
    name: selectedOrg.name,
    pathLabel: selectedOrg.pathLabel,
    networkId: resolvedNetworkId ?? cfg.networkId,
  }), [selectedOrg.id, selectedOrg.name, selectedOrg.pathLabel, resolvedNetworkId, cfg.networkId]);

  // A layout effect runs after the DOM commit. When leaving an external
  // team, even that one commit used to build a team card for every employee
  // in the network before replacing them with the panorama. Only consume
  // team data belonging to the current selection, even on the first render.
  const teamScope = useMemo(() => ({ cfgKey, scope, selectedOrgId, matchedAdapter }),
    [cfgKey, scope, selectedOrgId, matchedAdapter]);
  const [storedScope, setStoredScope] = useState(teamScope);
  const inScope = storedScope === teamScope;
  const deptNodeIds = inScope ? storedDeptNodeIds : null;
  const degradedByNodeId = inScope ? storedDegradedByNodeId : null;
  const deptRequirements = inScope ? storedDeptRequirements : null;
  const externalSnapshot = inScope ? storedExternalSnapshot : null;
  const initialStatus = matchedAdapter ? 'loading' : 'idle';
  const externalStatus = inScope ? storedExternalStatus : initialStatus;

  useLayoutEffect(() => {
    setStoredScope(teamScope);
    setDeptNodeIds(null);
    setDegradedByNodeId(null);
    setDeptRequirements(null);
    setExternalSnapshot(null);
    setExternalStatus(initialStatus);
  }, [teamScope, initialStatus]);

  useEffect(() => {
    const { networkId } = scope;
    if (selectedOrgId === STUDIO_ALL_ORG_ID || !networkId) return;
    const deptCfg = { ...cfgRef.current, networkId };
    let active = true;
    let loadingDept = false;
    const loadDepartment = async () => {
      if (loadingDept) return;
      loadingDept = true;
      const [dNodes, dReqs] = await Promise.allSettled([
        fetchDepartmentNodes(deptCfg, networkId, selectedOrgId),
        fetchDepartmentRequirements(deptCfg, networkId, selectedOrgId),
      ]);
      loadingDept = false;
      if (!active) return;
      if (dNodes.status === 'fulfilled') {
        setDeptNodeIds(new Set(dNodes.value.map(n => n.node_id)));
        const degMap = new Map<string, DepartmentNode['degraded']>();
        for (const dn of dNodes.value) {
          if (dn.degraded.length > 0) degMap.set(dn.node_id, dn.degraded);
        }
        setDegradedByNodeId(degMap);
      }
      if (dReqs.status === 'fulfilled') setDeptRequirements(dReqs.value);
    };
    void loadDepartment();
    const timer = pollMs > 0 ? setInterval(loadDepartment, pollMs) : null;
    return () => {
      active = false;
      if (timer !== null) clearInterval(timer);
    };
  }, [cfgKey, scope, selectedOrgId, pollMs, externalRefreshTick]);

  useEffect(() => {
    if (!matchedAdapter || scope.id !== selectedOrgId) return;
    let stream: AbortController | undefined;
    let pending = false;
    const run = async () => {
      if (pending) return;
      pending = true;
      stream?.abort();
      const ctrl = new AbortController();
      stream = ctrl;
      let early: StudioExternalEvent[] = [];
      const onEvents = (batch: StudioExternalEvent[]) => {
        if (ctrl.signal.aborted) return;
        if (pending) early = mergeStudioEvents(early, batch);
        else setExternalSnapshot(prev => prev ? { ...prev, events: mergeStudioEvents(prev.events, batch) } : null);
      };
      let snapshot: StudioExternalSnapshot | null = null;
      let status: StudioExternalAdapterStatus = 'offline';
      try {
        if (matchedAdapter.fetchSnapshotWithStatus) {
          const outcome = await matchedAdapter.fetchSnapshotWithStatus(ctrl.signal, scope, onEvents);
          if (outcome.kind === 'ok') snapshot = outcome.snapshot;
          else status = outcome.kind;
        } else {
          snapshot = await matchedAdapter.fetchSnapshot(ctrl.signal, scope);
        }
      } catch {
        // An unavailable feed must not leave a previous page marked as live.
      } finally {
        pending = false;
      }
      if (ctrl.signal.aborted) return;
      if (snapshot && early.length) snapshot = { ...snapshot, events: mergeStudioEvents(snapshot.events, early) };
      setExternalSnapshot(snapshot);
      setExternalStatus(snapshot ? (snapshot.pages?.length ? 'ready' : 'empty') : status);
    };
    void run();
    const timer = pollMs > 0 ? setInterval(run, pollMs) : null;
    return () => {
      if (timer !== null) clearInterval(timer);
      stream?.abort();
    };
  }, [cfgKey, scope, selectedOrgId, matchedAdapter, pollMs, externalRefreshTick]);

  const members = useMemo(
    () => normalizeStudioMembers(nodes, sessions, orgData, selectedOrgId, deptNodeIds ?? undefined, degradedByNodeId ?? undefined, scope.networkId),
    [nodes, sessions, orgData, selectedOrgId, deptNodeIds, degradedByNodeId, scope.networkId],
  );

  const requirements = useMemo(() => {
    if (selectedOrgId !== STUDIO_ALL_ORG_ID && deptRequirements !== null) {
      return normalizeStudioRequirements(deptRequirements, members, false, orgData);
    }
    return normalizeStudioRequirements(allRequirements, members, selectedOrgId !== STUDIO_ALL_ORG_ID, orgData);
  }, [allRequirements, deptRequirements, members, selectedOrgId, orgData]);

  // Hub live flow is network-wide. Keep incoming and outgoing handoffs
  // for this team, and exclude exchanges between two unrelated teams.
  const flow = useMemo(() => {
    // The dedicated team ledger includes its own handoffs. The network
    // summary would repeat messages and double the corresponding edges.
    if (externalSnapshot?.hasTeamFeed) return null;
    if (!liveFlow || selectedOrgId === STUDIO_ALL_ORG_ID) return liveFlow;
    const ids = new Set(members.map(m => m.nodeId));
    const names = new Set(members.flatMap(m => [m.alias, m.displayName]).filter(Boolean));
    const inside = (id: string | null, name: string) => id ? ids.has(id) : names.has(name);
    return {
      events: liveFlow.events.filter(e => inside(e.from_node_id, e.from_name) || inside(e.to_node_id, e.to_name)),
      edges: liveFlow.edges.filter(e => names.has(e.from_name) || names.has(e.to_name)),
    };
  }, [liveFlow, members, selectedOrgId, externalSnapshot?.hasTeamFeed]);

  const metrics = useMemo(
    () => computeStudioMetrics(members, requirements, externalSnapshot),
    [members, requirements, externalSnapshot],
  );

  const retryExternal = useCallback(() => {
    setExternalStatus('loading');
    setExternalRefreshTick(t => t + 1);
  }, []);

  const refresh = useCallback(() => {
    void loadBase(true);
    if (selectedOrgId !== STUDIO_ALL_ORG_ID) setExternalRefreshTick(t => t + 1);
  }, [loadBase, selectedOrgId]);

  const chatNetwork = rosterScope?.account === cfgKey && rosterScope.network === resolvedNetworkId && !externalSnapshot
    ? resolvedNetworkId : null;
  const chatAliases = useMemo(() => studioChatDirectory(nodes, chatNetwork), [nodes, chatNetwork]);
  const showModelInfo = opts.showModelInfo !== false;
  const visibleMembers = useMemo(() => studioDisplayMembers(members, showModelInfo), [members, showModelInfo]);
  const visibleExternal = useMemo(() => showModelInfo || !externalSnapshot?.members ? externalSnapshot
    : { ...externalSnapshot, members: studioDisplayMembers(externalSnapshot.members, false) }, [externalSnapshot, showModelInfo]);

  return {
    execution: externalSnapshot?.hasTeamFeed || execution?.network_id !== resolvedNetworkId
      ? null : scopeExecution(execution, selectedOrgId === STUDIO_ALL_ORG_ID ? undefined : members),
    resolvedNetworkId,
    selectedOrgId,
    setSelectedOrgId,
    orgOptions,
    selectedOrg,
    orgData,
    members: visibleMembers,
    chatAliases,
    requirements,
    liveFlowEvents: flow?.events ?? [],
    liveFlowEdges: flow?.edges ?? [],
    metrics,
    externalSnapshot: visibleExternal,
    externalStatus,
    retryExternal,
    loading,
    pendingDetails: loading ? pendingDetails : undefined,
    refreshing,
    error,
    lastUpdatedAt,
    latencyMs,
    refresh,
  };
}
