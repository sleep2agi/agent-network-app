// #6329 (parent #6289) — Independent live data hook for StudioScreen.
// Connects directly to CommHub department/node/requirement APIs with automatic live polling,
// plus optional external snapshot adapters that degrade gracefully to generic CommHub mode.
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { fetchHubNodes, fetchNodeStatus, type HubConfig, type HubNode, type Session } from './api';
import { fetchDepartmentNodes, fetchDepartmentRequirements, fetchOrg, type DepartmentNode } from './org-api';
import { fetchOrgLiveFlow, type OrgLiveFlowEdge, type OrgLiveFlowEvent, type OrgLiveFlowSnapshot } from './org-live-flow';
import type { OrgData } from './org-model';
import { listRequirementsFull } from './requirements-hub';
import type { Requirement } from './requirements-model';
import {
  STUDIO_ALL_ORG_ID,
  buildStudioOrgOptions,
  computeStudioMetrics,
  normalizeStudioMembers,
  normalizeStudioRequirements,
  type StudioExternalAdapter,
  type StudioExternalSnapshot,
  type StudioMember,
  type StudioMetrics,
  type StudioOrgOption,
  type StudioPageAtResult,
  type StudioRequirementItem,
} from './studio-model';

const DEFAULT_POLL_MS = 15_000;

export interface UseStudioDataOptions {
  allLabel: string;
  pollMs?: number;
  externalAdapters?: readonly StudioExternalAdapter[];
}

export interface StudioDataState {
  selectedOrgId: string;
  setSelectedOrgId: (orgId: string) => void;
  orgOptions: StudioOrgOption[];
  selectedOrg: StudioOrgOption;
  orgData: OrgData | null;
  members: StudioMember[];
  requirements: StudioRequirementItem[];
  liveFlowEvents: OrgLiveFlowEvent[];
  liveFlowEdges: OrgLiveFlowEdge[];
  metrics: StudioMetrics;
  externalSnapshot: StudioExternalSnapshot | null;
  /** Optional legion-v4 page-at lookup on the active external adapter (returns null on fallback). */
  fetchPageAt: (screen: string, ts: string, signal: AbortSignal) => Promise<StudioPageAtResult | null>;
  loading: boolean;
  refreshing: boolean;
  error: string | null;
  lastUpdatedAt: number | null;
  refresh: () => void;
}

export function useStudioData(cfg: HubConfig, opts: UseStudioDataOptions): StudioDataState {
  const pollMs = opts.pollMs ?? DEFAULT_POLL_MS;
  const adapters = opts.externalAdapters ?? [];

  const [selectedOrgId, setSelectedOrgId] = useState<string>(STUDIO_ALL_ORG_ID);
  const [orgData, setOrgData] = useState<OrgData | null>(null);
  const [nodes, setNodes] = useState<HubNode[]>([]);
  const [sessions, setSessions] = useState<Session[]>([]);
  const [allRequirements, setAllRequirements] = useState<Requirement[]>([]);
  const [deptNodeIds, setDeptNodeIds] = useState<ReadonlySet<string> | null>(null);
  const [degradedByNodeId, setDegradedByNodeId] = useState<ReadonlyMap<string, DepartmentNode['degraded']> | null>(null);
  const [deptRequirements, setDeptRequirements] = useState<Requirement[] | null>(null);
  const [liveFlow, setLiveFlow] = useState<OrgLiveFlowSnapshot | null>(null);
  const liveFlowRef = useRef<OrgLiveFlowSnapshot | null>(null);
  const [externalSnapshot, setExternalSnapshot] = useState<StudioExternalSnapshot | null>(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [lastUpdatedAt, setLastUpdatedAt] = useState<number | null>(null);

  const epochRef = useRef(0);
  const abortRef = useRef<AbortController | null>(null);

  // Reset scope cleanly when network or server changes.
  useEffect(() => {
    setSelectedOrgId(STUDIO_ALL_ORG_ID);
    setOrgData(null);
    setNodes([]);
    setSessions([]);
    setAllRequirements([]);
    setDeptNodeIds(null);
    setDegradedByNodeId(null);
    setDeptRequirements(null);
    setLiveFlow(null);
    liveFlowRef.current = null;
    setExternalSnapshot(null);
    setLoading(true);
  }, [cfg.serverUrl, cfg.networkId]);

  const orgOptions = useMemo(
    () => buildStudioOrgOptions(orgData, {
      allLabel: opts.allLabel,
      totalNodeCount: nodes.length || undefined,
      externalAdapters: adapters,
    }),
    [orgData, opts.allLabel, nodes.length, adapters],
  );

  const selectedOrg = useMemo(
    () => orgOptions.find(o => o.id === selectedOrgId) ?? orgOptions[0],
    [orgOptions, selectedOrgId],
  );

  const loadBase = useCallback(async (isManual: boolean) => {
    const run = epochRef.current + 1;
    epochRef.current = run;
    abortRef.current?.abort();
    const ctrl = new AbortController();
    abortRef.current = ctrl;

    if (isManual) setRefreshing(true);
    try {
      const networkId = cfg.networkId ?? '';
      const [orgRes, nodesRes, statusRes, reqsRes, flowRes] = await Promise.allSettled([
        networkId ? fetchOrg(cfg, networkId) : Promise.resolve(null),
        fetchHubNodes(cfg, { light: true }),
        fetchNodeStatus(cfg),
        listRequirementsFull(cfg, { summary: true }),
        fetchOrgLiveFlow(cfg, { prev: liveFlowRef.current, signal: ctrl.signal }),
      ]);
      if (ctrl.signal.aborted || epochRef.current !== run) return;

      if (orgRes.status === 'fulfilled') setOrgData(orgRes.value);
      if (nodesRes.status === 'fulfilled') setNodes(nodesRes.value.nodes ?? []);
      if (statusRes.status === 'fulfilled') setSessions(statusRes.value.sessions ?? []);
      if (reqsRes.status === 'fulfilled') setAllRequirements(reqsRes.value.rows ?? []);
      if (flowRes.status === 'fulfilled' && flowRes.value.kind === 'ok') {
        liveFlowRef.current = flowRes.value.snapshot;
        setLiveFlow(flowRes.value.snapshot);
      }

      const allFailed = orgRes.status === 'rejected'
        && nodesRes.status === 'rejected'
        && statusRes.status === 'rejected'
        && reqsRes.status === 'rejected';
      setError(allFailed ? 'fetch_failed' : null);
      setLastUpdatedAt(Date.now());
    } finally {
      if (!ctrl.signal.aborted && epochRef.current === run) {
        setLoading(false);
        setRefreshing(false);
      }
    }
  }, [cfg]);

  useEffect(() => {
    void loadBase(false);
    if (pollMs <= 0) return () => { abortRef.current?.abort(); };
    const id = setInterval(() => { void loadBase(false); }, pollMs);
    return () => {
      clearInterval(id);
      abortRef.current?.abort();
    };
  }, [loadBase, pollMs]);

  const matchedAdapter = useMemo(
    () => adapters.find(a => a.matchDepartment(selectedOrg)) ?? null,
    [adapters, selectedOrg],
  );

  // Fetch department-scoped live nodes/requirements and optional external adapter on org switch.
  useEffect(() => {
    const ctrl = new AbortController();
    const networkId = cfg.networkId ?? '';
    setDeptNodeIds(null);
    setDegradedByNodeId(null);
    setDeptRequirements(null);
    setExternalSnapshot(null);

    if (selectedOrgId !== STUDIO_ALL_ORG_ID && networkId) {
      void Promise.allSettled([
        fetchDepartmentNodes(cfg, networkId, selectedOrgId),
        fetchDepartmentRequirements(cfg, networkId, selectedOrgId),
      ]).then(([dNodes, dReqs]) => {
        if (ctrl.signal.aborted) return;
        if (dNodes.status === 'fulfilled') {
          setDeptNodeIds(new Set(dNodes.value.map(n => n.node_id)));
          const degMap = new Map<string, DepartmentNode['degraded']>();
          for (const dn of dNodes.value) {
            if (dn.degraded.length > 0) degMap.set(dn.node_id, dn.degraded);
          }
          setDegradedByNodeId(degMap);
        }
        if (dReqs.status === 'fulfilled') {
          setDeptRequirements(dReqs.value);
        }
      });
    }

    if (matchedAdapter) {
      void matchedAdapter.fetchSnapshot(ctrl.signal).then(snap => {
        if (!ctrl.signal.aborted) setExternalSnapshot(snap);
      });
    }

    return () => { ctrl.abort(); };
  }, [cfg, selectedOrgId, matchedAdapter]);

  const fetchPageAt = useCallback(
    async (screen: string, ts: string, signal: AbortSignal): Promise<StudioPageAtResult | null> => {
      if (!matchedAdapter?.fetchPageAt) return null;
      return matchedAdapter.fetchPageAt(screen, ts, signal);
    },
    [matchedAdapter],
  );

  const members = useMemo(
    () => normalizeStudioMembers(nodes, sessions, orgData, selectedOrgId, deptNodeIds ?? undefined, degradedByNodeId ?? undefined),
    [nodes, sessions, orgData, selectedOrgId, deptNodeIds, degradedByNodeId],
  );

  const requirements = useMemo(() => {
    if (selectedOrgId !== STUDIO_ALL_ORG_ID && deptRequirements !== null) {
      return normalizeStudioRequirements(deptRequirements, members, false, orgData);
    }
    return normalizeStudioRequirements(allRequirements, members, selectedOrgId !== STUDIO_ALL_ORG_ID, orgData);
  }, [allRequirements, deptRequirements, members, selectedOrgId, orgData]);

  const metrics = useMemo(
    () => computeStudioMetrics(members, requirements, externalSnapshot),
    [members, requirements, externalSnapshot],
  );

  const refresh = useCallback(() => { void loadBase(true); }, [loadBase]);

  return {
    selectedOrgId,
    setSelectedOrgId,
    orgOptions,
    selectedOrg,
    orgData,
    members,
    requirements,
    liveFlowEvents: liveFlow?.events ?? [],
    liveFlowEdges: liveFlow?.edges ?? [],
    metrics,
    externalSnapshot,
    fetchPageAt,
    loading,
    refreshing,
    error,
    lastUpdatedAt,
    refresh,
  };
}
