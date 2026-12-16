// #6329 (parent #6289) — Pure data model & optional external adapter contract for the
// independent desktop Studio command center. Zero react-native imports for direct Bun tests.
import type { HubNode, Session } from './api';
import { pathTo, type Department, type OrgData } from './org-model';
import type { Requirement } from './requirements-model';

export const STUDIO_ALL_ORG_ID = '__all__';

export type StudioMemberStatus = 'working' | 'online' | 'idle' | 'offline';

export interface StudioOrgOption {
  id: string;
  name: string;
  pathLabel: string;
  depth: number;
  memberCount: number;
  childCount: number;
  isAll: boolean;
  hasExternalAdapter: boolean;
}

export interface StudioMember {
  nodeId: string;
  alias: string;
  displayName: string;
  status: StudioMemberStatus;
  departmentId: string | null;
  runtime: string | null;
  model: string | null;
  progressPct: number;
  /** Optional enriched metadata consumed by PR 2 topology canvas & PR 3 inspector. */
  code?: string | null;
  role?: string | null;
  ownerUserId?: string | null;
  avatarUrl?: string | null;
  groupId?: string | null;
  groupName?: string | null;
  statusDetail?: string | null;
  commits?: number;
  artifactCount?: number;
  faultReason?: string | null;
  isCommander?: boolean;
}

export interface StudioRequirementItem {
  id: string;
  seq?: number;
  code?: string;
  title: string;
  column: string;
  priority: string;
  progressPct: number;
  ownerLabel: string;
  ownerNodeId?: string | null;
  groupName?: string | null;
  evidence?: string | null;
  departmentId: string | null;
}

export interface StudioExternalPageRef {
  id: string;
  name: string;
  path?: string;
  revisions?: string[];
  updatedAt?: string;
}

export interface StudioHourlyBucket {
  hour: string;
  count: number;
  isPeak?: boolean;
}

export interface StudioFileBreakdown {
  docs?: number;
  tests?: number;
  api?: number;
  scripts?: number;
  screens?: number;
  contracts?: number;
}

export interface StudioExternalStage {
  id: string;
  label: string;
  status: 'done' | 'active' | 'pending';
  detail?: string;
}

export interface StudioExternalGroup {
  id: string;
  name: string;
  badge?: string;
  commits?: number;
  artifacts?: number;
  memberIds?: string[];
}

export interface StudioExternalEvent {
  id: string;
  type: string;
  from?: string;
  to?: string;
  status?: string;
  label?: string;
  artifact?: string;
  weight?: number;
  at?: string;
}

export interface StudioExternalEdge {
  from: string;
  to: string;
  weight: number;
  kind?: string;
  label?: string;
}

export interface StudioReplayPlan {
  targetMinutes: number;
  startTs?: string;
  endTs?: string;
  totalEvents?: number;
  compressionRatio?: number;
}

export interface StudioPageAtResult {
  screen: string;
  ts: string;
  url: string;
  commit: string | null;
  pageTs: string | null;
}

export interface StudioExternalSnapshot {
  source: 'external';
  adapterId: string;
  baseUrl?: string;
  title?: string;
  overallProgressPct?: number;
  commanderNodeId?: string;
  totalCommits?: number;
  totalHandoffs?: number;
  totalArtifacts?: number;
  /** Test file/suite count from dev_ledger.files.tests — NEVER equate with passed count. */
  testFileCount?: number;
  /** Only true when telemetry explicitly emits a test-pass confirmation event/field. */
  testsPassedConfirmed?: boolean;
  testsPassedCount?: number;
  fileBreakdown?: StudioFileBreakdown;
  hourlyPulse?: StudioHourlyBucket[];
  screenCount?: number;
  revisionCount?: number;
  replayPlan?: StudioReplayPlan;
  replayEvents?: StudioExternalEvent[];
  stages?: StudioExternalStage[];
  groups?: StudioExternalGroup[];
  members?: StudioMember[];
  items?: StudioRequirementItem[];
  events?: StudioExternalEvent[];
  edges?: StudioExternalEdge[];
  pages?: StudioExternalPageRef[];
}

export interface StudioExternalAdapter {
  id: string;
  matchDepartment: (opt: Pick<StudioOrgOption, 'id' | 'name' | 'pathLabel' | 'isAll'>) => boolean;
  fetchSnapshot: (signal: AbortSignal) => Promise<StudioExternalSnapshot | null>;
  /** Optional legion-v4 page-at endpoint (`GET /api/screen/page-at?screen=&ts=`), returns null on fallback. */
  fetchPageAt?: (screen: string, ts: string, signal: AbortSignal) => Promise<StudioPageAtResult | null>;
}

export interface StudioMetrics {
  totalMembers: number;
  workingCount: number;
  onlineCount: number;
  activeItems: number;
  doneItems: number;
  overallProgressPct: number;
  mode: 'external' | 'generic';
}

const byDeptOrder = (a: Department, b: Department) =>
  a.sort - b.sort || a.name.localeCompare(b.name, 'zh') || a.id.localeCompare(b.id);

/** Collect a department ID and all of its recursive child department IDs. */
export function collectDepartmentSubtreeIds(org: OrgData | null, orgId: string): Set<string> {
  const result = new Set<string>();
  if (!org || !orgId || orgId === STUDIO_ALL_ORG_ID) return result;
  if (!org.departments.some(d => d.id === orgId)) return result;
  const queue = [orgId];
  while (queue.length > 0) {
    const cur = queue.shift()!;
    if (result.has(cur)) continue;
    result.add(cur);
    for (const d of org.departments) {
      if ((d.parent_id ?? null) === cur && !result.has(d.id)) queue.push(d.id);
    }
  }
  return result;
}

/** Build flat ordered org-switcher options from CommHub department tree + All Networks entry. */
export function buildStudioOrgOptions(
  org: OrgData | null,
  opts: {
    allLabel: string;
    totalNodeCount?: number;
    externalAdapters?: readonly StudioExternalAdapter[];
  },
): StudioOrgOption[] {
  const adapters = opts.externalAdapters ?? [];
  const depts = org?.departments ?? [];
  const childCountById = new Map<string, number>();
  for (const d of depts) {
    if (d.parent_id) childCountById.set(d.parent_id, (childCountById.get(d.parent_id) ?? 0) + 1);
  }

  const ordered: StudioOrgOption[] = [];
  const visited = new Set<string>();
  const walk = (parentId: string | null, depth: number) => {
    const kids = depts.filter(d => (d.parent_id ?? null) === parentId).sort(byDeptOrder);
    for (const d of kids) {
      if (visited.has(d.id)) continue;
      visited.add(d.id);
      const chain = pathTo({ departments: depts }, d.id);
      const pathLabel = chain.length > 0 ? chain.map(c => c.name).join(' / ') : d.name;
      const base = { id: d.id, name: d.name, pathLabel, isAll: false };
      ordered.push({
        ...base,
        depth,
        memberCount: d.member_count ?? 0,
        childCount: childCountById.get(d.id) ?? 0,
        hasExternalAdapter: adapters.some(a => a.matchDepartment(base)),
      });
      walk(d.id, depth + 1);
    }
  };
  walk(null, 0);

  // Include any orphan/cyclic departments defensively so nothing disappears.
  for (const d of depts) {
    if (visited.has(d.id)) continue;
    const base = { id: d.id, name: d.name, pathLabel: d.name, isAll: false };
    ordered.push({
      ...base,
      depth: 0,
      memberCount: d.member_count ?? 0,
      childCount: childCountById.get(d.id) ?? 0,
      hasExternalAdapter: adapters.some(a => a.matchDepartment(base)),
    });
  }

  const allOption: StudioOrgOption = {
    id: STUDIO_ALL_ORG_ID,
    name: opts.allLabel,
    pathLabel: opts.allLabel,
    depth: 0,
    memberCount: opts.totalNodeCount ?? ordered.reduce((sum, d) => sum + d.memberCount, 0),
    childCount: depts.length,
    isAll: true,
    hasExternalAdapter: false,
  };

  return [allOption, ...ordered];
}

/** Filter org switcher options by case-insensitive substring on name or full path. */
export function filterStudioOrgOptions(
  options: readonly StudioOrgOption[],
  query: string,
): StudioOrgOption[] {
  const q = query.trim().toLowerCase();
  if (!q) return [...options];
  return options.filter(
    o => o.name.toLowerCase().includes(q) || o.pathLabel.toLowerCase().includes(q) || o.id.toLowerCase().includes(q),
  );
}

function classifyStatus(lifecycle?: string | null, sessionStatus?: string | null): StudioMemberStatus {
  const s = `${sessionStatus ?? ''} ${lifecycle ?? ''}`.toLowerCase();
  if (/\b(working|busy|running|executing|thinking|starting)\b/.test(s)) return 'working';
  if (/\b(online|idle|ready|connected|active)\b/.test(s)) return 'online';
  if (/\b(offline|stopped|error|failed|disconnected)\b/.test(s)) return 'offline';
  return 'idle';
}

function detectFaultReason(lifecycle?: string | null, sessionStatus?: string | null, degraded?: readonly { reason?: string; label?: string }[]): string | null {
  if (degraded && degraded.length > 0) {
    const first = degraded[0];
    return (first.reason || first.label || 'degraded').trim() || 'degraded';
  }
  const s = `${sessionStatus ?? ''} ${lifecycle ?? ''}`.toLowerCase();
  if (/\b(error|failed|crashed|fault|replaced|disconnected)\b/.test(s)) {
    return (sessionStatus || lifecycle || 'fault').trim();
  }
  return null;
}

/** Merge Hub nodes + live status sessions and filter by the selected organization subtree. */
export function normalizeStudioMembers(
  nodes: readonly HubNode[],
  sessions: readonly Session[],
  org: OrgData | null,
  orgId: string,
  extraDeptNodeIds?: ReadonlySet<string>,
  degradedByNodeId?: ReadonlyMap<string, readonly { reason?: string; label?: string }[]>,
): StudioMember[] {
  const sessionById = new Map<string, Session>();
  const sessionByAlias = new Map<string, Session>();
  for (const s of sessions) {
    if (s.node_id) sessionById.set(s.node_id, s);
    if (s.alias) sessionByAlias.set(s.alias, s);
  }
  const ownerDept = new Map<string, string | null>();
  for (const m of org?.members ?? []) ownerDept.set(m.user_id, m.department_id ?? null);

  const subtree = collectDepartmentSubtreeIds(org, orgId);
  const filterByOrg = orgId !== STUDIO_ALL_ORG_ID;

  const out: StudioMember[] = [];
  const seenIds = new Set<string>();
  const seenAliases = new Set<string>();
  for (const n of nodes) {
    const deptId = n.department_id ?? (n.owner_user_id ? ownerDept.get(n.owner_user_id) ?? null : null);
    if (filterByOrg) {
      const inSubtree = Boolean(deptId && subtree.has(deptId));
      const inExtra = Boolean(extraDeptNodeIds && extraDeptNodeIds.has(n.node_id));
      if (!inSubtree && !inExtra) continue;
    }
    const sess = sessionById.get(n.node_id) ?? sessionByAlias.get(n.alias);
    const degraded = degradedByNodeId?.get(n.node_id);
    const faultReason = detectFaultReason(n.lifecycle_state, sess?.status, degraded);
    const status: StudioMemberStatus = faultReason ? 'offline' : classifyStatus(n.lifecycle_state, sess?.status);
    const progressPct = status === 'working' ? 75 : status === 'online' ? 100 : status === 'idle' ? 40 : 0;
    seenIds.add(n.node_id);
    seenAliases.add(n.alias);
    out.push({
      nodeId: n.node_id,
      alias: n.alias,
      displayName: (n.node_name && n.node_name.trim()) || n.alias,
      status,
      departmentId: deptId,
      runtime: n.runtime ?? sess?.runtime ?? null,
      model: n.model ?? sess?.model ?? null,
      progressPct,
      role: n.role ?? null,
      ownerUserId: n.owner_user_id ?? null,
      avatarUrl: n.avatar_url ?? null,
      statusDetail: sess?.task?.trim() ? sess.task.trim().slice(0, 32) : null,
      faultReason,
    });
  }

  // Fallback synthesis from live sessions when `/api/nodes` is empty or lags behind `/api/status?light=1`.
  if (!filterByOrg) {
    for (const s of sessions) {
      const alias = s.alias?.trim();
      const nid = s.node_id?.trim() || (alias ? `sess:${alias}` : '');
      if (!nid || !alias || seenIds.has(nid) || seenAliases.has(alias)) continue;
      seenIds.add(nid);
      seenAliases.add(alias);
      const faultReason = detectFaultReason(null, s.status, s.degraded ?? undefined);
      const status: StudioMemberStatus = faultReason ? 'offline' : classifyStatus(null, s.status);
      const progressPct = status === 'working' ? 75 : status === 'online' ? 100 : status === 'idle' ? 40 : 0;
      out.push({
        nodeId: nid,
        alias,
        displayName: alias,
        status,
        departmentId: null,
        runtime: s.runtime ?? null,
        model: s.model ?? null,
        progressPct,
        role: s.agent ?? null,
        statusDetail: s.task?.trim() ? s.task.trim().slice(0, 32) : null,
        faultReason,
      });
    }
  }

  return out.sort((a, b) => {
    const rank = (s: StudioMemberStatus) => (s === 'working' ? 0 : s === 'online' ? 1 : s === 'idle' ? 2 : 3);
    return rank(a.status) - rank(b.status) || a.displayName.localeCompare(b.displayName, 'zh');
  });
}

function requirementProgressPct(req: Requirement): number {
  if (req.column === 'done') return 100;
  const total = req.checklistCount?.total ?? req.checklist?.length ?? 0;
  const done = req.checklistCount?.done ?? req.checklist?.filter(c => c.done).length ?? 0;
  if (total > 0) return Math.round((done / total) * 100);
  if (req.column === 'doing') return 55;
  return 10;
}

/** Normalize requirements for the selected organization (filtered by node owners or department API rows). */
export function normalizeStudioRequirements(
  rows: readonly Requirement[],
  members: readonly StudioMember[],
  filterByMembers: boolean,
  org?: OrgData | null,
): StudioRequirementItem[] {
  const memberNodeIds = new Set(members.map(m => m.nodeId));
  const memberAliases = new Set(members.map(m => m.alias));
  const memberByNodeId = new Map(members.map(m => [m.nodeId, m]));
  const memberByAlias = new Map(members.map(m => [m.alias, m]));
  const deptNameById = new Map((org?.departments ?? []).map(d => [d.id, d.name]));
  const out: StudioRequirementItem[] = [];
  for (const r of rows) {
    if (r.archived || r.column === 'abandoned') continue;
    const ownerNodeId = r.agentOwner?.kind === 'node' ? r.agentOwner.id : null;
    if (filterByMembers && memberNodeIds.size > 0) {
      const matchesNode = Boolean(ownerNodeId && memberNodeIds.has(ownerNodeId));
      const matchesAssignee = Boolean(r.assignee && memberAliases.has(r.assignee));
      if (!matchesNode && !matchesAssignee) continue;
    }
    const ownerMember = (ownerNodeId ? memberByNodeId.get(ownerNodeId) : undefined)
      ?? (r.assignee ? memberByAlias.get(r.assignee) : undefined);
    const deptId = ownerMember?.departmentId ?? null;
    const groupName = ownerMember?.groupName
      ?? (deptId ? deptNameById.get(deptId) ?? null : null);
    const totalChk = r.checklistCount?.total ?? r.checklist?.length ?? 0;
    const doneChk = r.checklistCount?.done ?? r.checklist?.filter(c => c.done).length ?? 0;
    const evidence = totalChk > 0 ? `${doneChk}/${totalChk}` : null;
    out.push({
      id: r.id,
      seq: typeof r.seq === 'number' ? r.seq : undefined,
      code: typeof r.seq === 'number' ? `#${r.seq}` : undefined,
      title: r.name,
      column: r.column,
      priority: r.priority ?? 'normal',
      progressPct: requirementProgressPct(r),
      ownerLabel: ownerMember?.displayName || r.assignee || ownerNodeId || '',
      ownerNodeId: ownerMember?.nodeId ?? ownerNodeId,
      groupName,
      evidence,
      departmentId: deptId,
    });
  }
  return out;
}

/** Compute live summary metrics for the Studio header, progress strip and HUD skeleton. */
export function computeStudioMetrics(
  members: readonly StudioMember[],
  items: readonly StudioRequirementItem[],
  external?: StudioExternalSnapshot | null,
): StudioMetrics {
  const effectiveMembers = external?.members?.length ? external.members : members;
  const effectiveItems = external?.items?.length ? external.items : items;
  const totalMembers = effectiveMembers.length;
  const workingCount = effectiveMembers.filter(m => m.status === 'working').length;
  const onlineCount = effectiveMembers.filter(m => m.status === 'working' || m.status === 'online').length;
  const doneItems = effectiveItems.filter(i => i.column === 'done').length;
  const activeItems = effectiveItems.filter(i => i.column !== 'done').length;
  const overallProgressPct = typeof external?.overallProgressPct === 'number' && Number.isFinite(external.overallProgressPct)
    ? Math.max(0, Math.min(100, Math.round(external.overallProgressPct)))
    : effectiveItems.length > 0
      ? Math.round(effectiveItems.reduce((sum, item) => sum + item.progressPct, 0) / effectiveItems.length)
      : totalMembers > 0
        ? Math.round(effectiveMembers.reduce((sum, m) => sum + m.progressPct, 0) / totalMembers)
        : 0;
  return {
    totalMembers,
    workingCount,
    onlineCount,
    activeItems,
    doneItems,
    overallProgressPct,
    mode: external ? 'external' : 'generic',
  };
}

/**
 * Create an optional read-only HTTP enhanced adapter (e.g. MES :8811 snapshot/pages).
 * Fails closed to `null` on timeout, network error, or invalid payload so Studio
 * automatically falls back to generic CommHub live mode without error banners.
 */
export function createHttpStudioAdapter(opts: {
  id: string;
  baseUrl: string;
  matchPattern?: RegExp;
  timeoutMs?: number;
  fetcher?: typeof fetch;
}): StudioExternalAdapter {
  const cleanBase = opts.baseUrl.replace(/\/+$/, '');
  const timeoutMs = opts.timeoutMs ?? 2500;
  const pattern = opts.matchPattern ?? /mes/i;
  return {
    id: opts.id,
    matchDepartment: opt => !opt.isAll && (pattern.test(opt.name) || pattern.test(opt.pathLabel)),
    async fetchSnapshot(signal: AbortSignal): Promise<StudioExternalSnapshot | null> {
      const ctrl = new AbortController();
      const onAbort = () => ctrl.abort();
      signal.addEventListener('abort', onAbort, { once: true });
      const timer = setTimeout(() => ctrl.abort(), timeoutMs);
      const doFetch = opts.fetcher ?? globalThis.fetch;
      try {
        const res = await doFetch(`${cleanBase}/api/screen/snapshot`, { signal: ctrl.signal });
        if (!res.ok) return null;
        const raw: any = await res.json();
        if (!raw || typeof raw !== 'object') return null;
        const ledger = raw.dev_ledger ?? raw.ledger ?? {};
        let pages: StudioExternalPageRef[] | undefined;
        try {
          const pagesRes = await doFetch(`${cleanBase}/api/screen/pages`, { signal: ctrl.signal });
          if (pagesRes.ok) {
            const pJson: any = await pagesRes.json();
            const list = Array.isArray(pJson) ? pJson : Array.isArray(pJson?.pages) ? pJson.pages : [];
            pages = list
              .filter((p: any) => p && typeof p.id === 'string')
              .map((p: any) => ({
                id: p.id,
                name: typeof p.name === 'string' ? p.name : p.id,
                path: typeof p.path === 'string' ? p.path : undefined,
                revisions: Array.isArray(p.revisions) ? p.revisions.filter((r: unknown): r is string => typeof r === 'string') : undefined,
              }));
          }
        } catch {
          // Optional pages endpoint: keep snapshot even if pages is unavailable.
        }
        const parseExternalMembers = (src: unknown): StudioMember[] | undefined => {
          if (!Array.isArray(src)) return undefined;
          const mapped: StudioMember[] = [];
          for (const item of src) {
            if (!item || typeof item !== 'object') continue;
            const r = item as Record<string, unknown>;
            const nodeId = typeof r.node_id === 'string' ? r.node_id : typeof r.id === 'string' ? r.id : '';
            const alias = typeof r.alias === 'string' ? r.alias : typeof r.name === 'string' ? r.name : nodeId;
            if (!nodeId && !alias) continue;
            const rawStatus = typeof r.status === 'string' ? r.status : 'online';
            const faultReason = typeof r.fault_reason === 'string' && r.fault_reason.trim()
              ? r.fault_reason.trim()
              : (r.degraded === true || /fault|fail|error|replaced/i.test(rawStatus) ? rawStatus : null);
            const status: StudioMemberStatus = faultReason ? 'offline' : classifyStatus(rawStatus, rawStatus);
            const rawPct = typeof r.progress_pct === 'number' ? r.progress_pct : typeof r.progress === 'number' ? r.progress : undefined;
            const progressPct = typeof rawPct === 'number' && Number.isFinite(rawPct)
              ? Math.max(0, Math.min(100, Math.round(rawPct)))
              : status === 'working' ? 75 : status === 'online' ? 100 : status === 'idle' ? 40 : 0;
            mapped.push({
              nodeId: nodeId || alias,
              alias,
              displayName: (typeof r.display_name === 'string' && r.display_name.trim()) || (typeof r.name === 'string' && r.name.trim()) || alias,
              status,
              departmentId: typeof r.department_id === 'string' ? r.department_id : null,
              runtime: typeof r.runtime === 'string' ? r.runtime : null,
              model: typeof r.model === 'string' ? r.model : null,
              progressPct,
              code: typeof r.code === 'string' ? r.code : null,
              role: typeof r.role === 'string' ? r.role : null,
              avatarUrl: typeof r.avatar_url === 'string' ? r.avatar_url : null,
              groupId: typeof r.group_id === 'string' ? r.group_id : typeof r.group === 'string' ? r.group : null,
              groupName: typeof r.group_name === 'string' ? r.group_name : typeof r.group === 'string' ? r.group : null,
              statusDetail: typeof r.status_line === 'string' ? r.status_line : typeof r.action === 'string' ? r.action : null,
              commits: typeof r.commits === 'number' && Number.isFinite(r.commits) ? r.commits : undefined,
              artifactCount: typeof r.artifacts === 'number' && Number.isFinite(r.artifacts) ? r.artifacts : undefined,
              faultReason,
              isCommander: r.is_commander === true || r.commander === true,
            });
          }
          return mapped.length > 0 ? mapped : undefined;
        };

        const parseExternalStages = (src: unknown): StudioExternalStage[] | undefined => {
          if (!Array.isArray(src)) return undefined;
          const out: StudioExternalStage[] = [];
          for (let i = 0; i < src.length; i++) {
            const item = src[i];
            if (!item || typeof item !== 'object') continue;
            const r = item as Record<string, unknown>;
            const label = typeof r.label === 'string' ? r.label : typeof r.name === 'string' ? r.name : '';
            if (!label.trim()) continue;
            const st = String(r.status ?? '').toLowerCase();
            const status: StudioExternalStage['status'] = /done|pass|complete|finish/.test(st)
              ? 'done'
              : /active|doing|current|sprint|peak|running/.test(st)
                ? 'active'
                : 'pending';
            out.push({
              id: typeof r.id === 'string' && r.id ? r.id : `stage-${i}`,
              label: label.trim(),
              status,
              detail: typeof r.detail === 'string' ? r.detail : undefined,
            });
          }
          return out.length > 0 ? out : undefined;
        };

        const parseExternalGroups = (src: unknown): StudioExternalGroup[] | undefined => {
          if (!Array.isArray(src)) return undefined;
          const out: StudioExternalGroup[] = [];
          for (let i = 0; i < src.length; i++) {
            const item = src[i];
            if (!item || typeof item !== 'object') continue;
            const r = item as Record<string, unknown>;
            const name = typeof r.name === 'string' ? r.name : typeof r.title === 'string' ? r.title : '';
            if (!name.trim()) continue;
            const id = typeof r.id === 'string' && r.id ? r.id : `grp-${i}`;
            const rawMembers = Array.isArray(r.member_ids) ? r.member_ids : Array.isArray(r.members) ? r.members : undefined;
            const memberIds = rawMembers
              ?.map((m: unknown) => (typeof m === 'string' ? m : (m && typeof m === 'object' && typeof (m as any).node_id === 'string' ? (m as any).node_id : (m && typeof m === 'object' && typeof (m as any).id === 'string' ? (m as any).id : ''))))
              .filter(Boolean);
            out.push({
              id,
              name: name.trim(),
              badge: typeof r.badge === 'string' ? r.badge : undefined,
              commits: typeof r.commits === 'number' && Number.isFinite(r.commits) ? r.commits : undefined,
              artifacts: typeof r.artifacts === 'number' && Number.isFinite(r.artifacts) ? r.artifacts : undefined,
              memberIds: memberIds && memberIds.length > 0 ? memberIds : undefined,
            });
          }
          return out.length > 0 ? out : undefined;
        };

        const parseExternalEvents = (src: unknown): StudioExternalEvent[] | undefined => {
          if (!Array.isArray(src)) return undefined;
          const out: StudioExternalEvent[] = [];
          for (let i = 0; i < src.length; i++) {
            const item = src[i];
            if (!item || typeof item !== 'object') continue;
            const r = item as Record<string, unknown>;
            const type = typeof r.type === 'string' ? r.type : typeof r.kind === 'string' ? r.kind : typeof r.action === 'string' ? r.action : '';
            if (!type.trim()) continue;
            out.push({
              id: typeof r.id === 'string' && r.id ? r.id : `ev-${i}`,
              type: type.trim(),
              from: typeof r.from === 'string' ? r.from : typeof r.from_node === 'string' ? r.from_node : typeof r.from_alias === 'string' ? r.from_alias : undefined,
              to: typeof r.to === 'string' ? r.to : typeof r.to_node === 'string' ? r.to_node : typeof r.to_alias === 'string' ? r.to_alias : undefined,
              status: typeof r.status === 'string' ? r.status : undefined,
              label: typeof r.label === 'string' ? r.label : typeof r.summary === 'string' ? r.summary : typeof r.message === 'string' ? r.message : undefined,
              artifact: typeof r.artifact === 'string' ? r.artifact : typeof r.branch === 'string' ? r.branch : undefined,
              weight: typeof r.weight === 'number' && Number.isFinite(r.weight) ? r.weight : undefined,
              at: typeof r.at === 'string'
                ? r.at
                : typeof r.ts === 'string'
                  ? r.ts
                  : typeof r.created_at === 'string'
                    ? r.created_at
                    : undefined,
            });
          }
          return out.length > 0 ? out : undefined;
        };

        const parseExternalEdges = (src: unknown): StudioExternalEdge[] | undefined => {
          if (!Array.isArray(src)) return undefined;
          const out: StudioExternalEdge[] = [];
          for (const item of src) {
            if (!item || typeof item !== 'object') continue;
            const r = item as Record<string, unknown>;
            const from = typeof r.from === 'string' ? r.from : '';
            const to = typeof r.to === 'string' ? r.to : '';
            if (!from || !to) continue;
            const weight = typeof r.weight === 'number' && Number.isFinite(r.weight) ? r.weight : typeof r.count === 'number' && Number.isFinite(r.count) ? r.count : 1;
            out.push({
              from,
              to,
              weight: Math.max(1, weight),
              kind: typeof r.kind === 'string' ? r.kind : undefined,
              label: typeof r.label === 'string' ? r.label : undefined,
            });
          }
          return out.length > 0 ? out : undefined;
        };

        const parseExternalItems = (src: unknown): StudioRequirementItem[] | undefined => {
          if (!Array.isArray(src)) return undefined;
          const out: StudioRequirementItem[] = [];
          for (let i = 0; i < src.length; i++) {
            const item = src[i];
            if (!item || typeof item !== 'object') continue;
            const r = item as Record<string, unknown>;
            const title = typeof r.title === 'string' ? r.title : typeof r.name === 'string' ? r.name : '';
            if (!title.trim()) continue;
            const id = typeof r.id === 'string' && r.id ? r.id : `ext-item-${i}`;
            const rawStatus = String(r.column ?? r.status ?? 'doing').toLowerCase();
            const column = /done|pass|accept|release|complete/.test(rawStatus)
              ? 'done'
              : /todo|queue|pending|plan/.test(rawStatus)
                ? 'todo'
                : 'doing';
            const rawPct = typeof r.progress_pct === 'number' ? r.progress_pct : typeof r.progress === 'number' ? r.progress : undefined;
            const progressPct = typeof rawPct === 'number' && Number.isFinite(rawPct)
              ? Math.max(0, Math.min(100, Math.round(rawPct)))
              : column === 'done' ? 100 : column === 'doing' ? 60 : 10;
            out.push({
              id,
              seq: typeof r.seq === 'number' ? r.seq : undefined,
              code: typeof r.code === 'string' ? r.code : typeof r.seq === 'number' ? `#${r.seq}` : undefined,
              title: title.trim(),
              column,
              priority: typeof r.priority === 'string' ? r.priority : 'normal',
              progressPct,
              ownerLabel: typeof r.owner === 'string' ? r.owner : typeof r.owner_label === 'string' ? r.owner_label : '',
              ownerNodeId: typeof r.owner_node_id === 'string' ? r.owner_node_id : null,
              groupName: typeof r.group === 'string' ? r.group : typeof r.group_name === 'string' ? r.group_name : null,
              evidence: typeof r.evidence === 'string' ? r.evidence : typeof r.delivery === 'string' ? r.delivery : null,
              departmentId: typeof r.department_id === 'string' ? r.department_id : null,
            });
          }
          return out.length > 0 ? out : undefined;
        };

        const parseExternalHourly = (src: unknown): StudioHourlyBucket[] | undefined => {
          if (!Array.isArray(src)) return undefined;
          const out: StudioHourlyBucket[] = [];
          for (const item of src) {
            if (!item || typeof item !== 'object') continue;
            const r = item as Record<string, unknown>;
            const hour = typeof r.hour === 'string' ? r.hour : typeof r.label === 'string' ? r.label : '';
            const count = typeof r.count === 'number' && Number.isFinite(r.count) ? Math.max(0, Math.round(r.count)) : -1;
            if (!hour || count < 0) continue;
            out.push({ hour, count, isPeak: r.is_peak === true || r.peak === true });
          }
          return out.length > 0 ? out : undefined;
        };

        const filesObj = ledger.files && typeof ledger.files === 'object' ? ledger.files as Record<string, unknown> : null;
        const numOrUndef = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? v : undefined);
        const fileBreakdown: StudioFileBreakdown | undefined = filesObj
          ? {
            docs: numOrUndef(filesObj.docs),
            tests: numOrUndef(filesObj.tests),
            api: numOrUndef(filesObj.api),
            scripts: numOrUndef(filesObj.scripts),
            screens: numOrUndef(filesObj.screens),
            contracts: numOrUndef(filesObj.contracts),
          }
          : undefined;
        const parsedEvents = parseExternalEvents(raw.events);
        const passEvent = parsedEvents?.find(e => /test\.pass|tests\.passed/i.test(e.type));
        const testsPassedConfirmed = raw.tests_passed === true || ledger.tests_passed === true || Boolean(passEvent);
        const testsPassedCount = numOrUndef(raw.tests_passed_count ?? ledger.tests_passed_count);

        // Optional legion-v4 compressed replay endpoints (graceful fallback when absent/unreachable).
        let replayPlan: StudioReplayPlan | undefined;
        let replayEvents: StudioExternalEvent[] | undefined;
        try {
          const [planRes, replayEvRes] = await Promise.allSettled([
            doFetch(`${cleanBase}/api/screen/replay-plan?target_minutes=60`, { signal: ctrl.signal }),
            doFetch(`${cleanBase}/api/screen/events?mode=replay&duration_minutes=60`, { signal: ctrl.signal }),
          ]);
          if (planRes.status === 'fulfilled' && planRes.value.ok) {
            const p: any = await planRes.value.json();
            if (p && typeof p === 'object') {
              const tm = numOrUndef(p.target_minutes ?? p.targetMinutes) ?? 60;
              replayPlan = {
                targetMinutes: Math.max(1, Math.round(tm)),
                startTs: typeof (p.start_ts ?? p.startTs ?? p.from) === 'string' ? String(p.start_ts ?? p.startTs ?? p.from) : undefined,
                endTs: typeof (p.end_ts ?? p.endTs ?? p.to) === 'string' ? String(p.end_ts ?? p.endTs ?? p.to) : undefined,
                totalEvents: numOrUndef(p.total_events ?? p.totalEvents),
                compressionRatio: numOrUndef(p.compression_ratio ?? p.compressionRatio),
              };
            }
          }
          if (replayEvRes.status === 'fulfilled' && replayEvRes.value.ok) {
            const evJson: any = await replayEvRes.value.json();
            const list = Array.isArray(evJson) ? evJson : Array.isArray(evJson?.events) ? evJson.events : [];
            replayEvents = parseExternalEvents(list);
          }
        } catch {
          // Optional legion-v4 replay endpoints: keep base snapshot on failure.
        }

        const rawOverall = typeof raw.overall_progress_pct === 'number' ? raw.overall_progress_pct : typeof raw.progress_pct === 'number' ? raw.progress_pct : undefined;
        const commanderNodeId = typeof raw.commander_id === 'string'
          ? raw.commander_id
          : typeof raw.hub_node_id === 'string'
            ? raw.hub_node_id
            : raw.commander && typeof raw.commander === 'object' && typeof raw.commander.node_id === 'string'
              ? raw.commander.node_id
              : undefined;

        return {
          source: 'external',
          adapterId: opts.id,
          baseUrl: cleanBase,
          title: typeof raw.title === 'string' ? raw.title : undefined,
          overallProgressPct: typeof rawOverall === 'number' && Number.isFinite(rawOverall) ? rawOverall : undefined,
          commanderNodeId,
          totalCommits: typeof ledger.commits === 'number' ? ledger.commits : undefined,
          totalHandoffs: typeof ledger.handoffs === 'number' ? ledger.handoffs : undefined,
          totalArtifacts: typeof ledger.artifacts === 'number' ? ledger.artifacts : undefined,
          testFileCount: fileBreakdown?.tests,
          testsPassedConfirmed,
          testsPassedCount,
          fileBreakdown,
          hourlyPulse: parseExternalHourly(raw.hourly_pulse ?? raw.pulse ?? raw.sprint_hours),
          screenCount: pages?.length,
          revisionCount: pages?.reduce((n, p) => n + (p.revisions?.length ?? 0), 0),
          replayPlan,
          replayEvents,
          stages: parseExternalStages(raw.stages ?? raw.milestones),
          groups: parseExternalGroups(raw.groups),
          members: parseExternalMembers(raw.members ?? raw.nodes),
          items: parseExternalItems(raw.items ?? raw.tasks ?? raw.requirements),
          events: parsedEvents,
          edges: parseExternalEdges(raw.edges ?? raw.handoffs),
          pages,
        };
      } catch {
        return null;
      } finally {
        clearTimeout(timer);
        signal.removeEventListener('abort', onAbort);
      }
    },
    async fetchPageAt(screen: string, ts: string, signal: AbortSignal): Promise<StudioPageAtResult | null> {
      if (!screen.trim() || !ts.trim()) return null;
      const ctrl = new AbortController();
      const onAbort = () => ctrl.abort();
      signal.addEventListener('abort', onAbort, { once: true });
      const timer = setTimeout(() => ctrl.abort(), timeoutMs);
      const doFetch = opts.fetcher ?? globalThis.fetch;
      const q = new URLSearchParams({ screen: screen.trim(), ts: ts.trim() });
      const url = `${cleanBase}/api/screen/page-at?${q.toString()}`;
      try {
        const res = await doFetch(url, { signal: ctrl.signal });
        if (!res.ok) return null;
        return {
          screen: screen.trim(),
          ts: ts.trim(),
          url,
          commit: res.headers.get('x-page-commit')?.trim() || null,
          pageTs: res.headers.get('x-page-ts')?.trim() || null,
        };
      } catch {
        return null;
      } finally {
        clearTimeout(timer);
        signal.removeEventListener('abort', onAbort);
      }
    },
  };
}
