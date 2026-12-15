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
}

export interface StudioRequirementItem {
  id: string;
  seq?: number;
  title: string;
  column: string;
  priority: string;
  progressPct: number;
  ownerLabel: string;
  departmentId: string | null;
}

export interface StudioExternalPageRef {
  id: string;
  name: string;
  path?: string;
  revisions?: string[];
}

export interface StudioExternalSnapshot {
  source: 'external';
  adapterId: string;
  title?: string;
  totalCommits?: number;
  totalHandoffs?: number;
  totalArtifacts?: number;
  screenCount?: number;
  revisionCount?: number;
  members?: StudioMember[];
  items?: StudioRequirementItem[];
  pages?: StudioExternalPageRef[];
}

export interface StudioExternalAdapter {
  id: string;
  matchDepartment: (opt: Pick<StudioOrgOption, 'id' | 'name' | 'pathLabel' | 'isAll'>) => boolean;
  fetchSnapshot: (signal: AbortSignal) => Promise<StudioExternalSnapshot | null>;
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

/** Merge Hub nodes + live status sessions and filter by the selected organization subtree. */
export function normalizeStudioMembers(
  nodes: readonly HubNode[],
  sessions: readonly Session[],
  org: OrgData | null,
  orgId: string,
  extraDeptNodeIds?: ReadonlySet<string>,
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
  for (const n of nodes) {
    const deptId = n.department_id ?? (n.owner_user_id ? ownerDept.get(n.owner_user_id) ?? null : null);
    if (filterByOrg) {
      const inSubtree = Boolean(deptId && subtree.has(deptId));
      const inExtra = Boolean(extraDeptNodeIds && extraDeptNodeIds.has(n.node_id));
      if (!inSubtree && !inExtra) continue;
    }
    const sess = sessionById.get(n.node_id) ?? sessionByAlias.get(n.alias);
    const status = classifyStatus(n.lifecycle_state, sess?.status);
    const progressPct = status === 'working' ? 75 : status === 'online' ? 100 : status === 'idle' ? 40 : 0;
    out.push({
      nodeId: n.node_id,
      alias: n.alias,
      displayName: (n.node_name && n.node_name.trim()) || n.alias,
      status,
      departmentId: deptId,
      runtime: n.runtime ?? null,
      model: n.model ?? sess?.model ?? null,
      progressPct,
    });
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
): StudioRequirementItem[] {
  const memberNodeIds = new Set(members.map(m => m.nodeId));
  const memberAliases = new Set(members.map(m => m.alias));
  const out: StudioRequirementItem[] = [];
  for (const r of rows) {
    if (r.archived || r.column === 'abandoned') continue;
    if (filterByMembers && memberNodeIds.size > 0) {
      const ownerNodeId = r.agentOwner?.kind === 'node' ? r.agentOwner.id : null;
      const matchesNode = Boolean(ownerNodeId && memberNodeIds.has(ownerNodeId));
      const matchesAssignee = Boolean(r.assignee && memberAliases.has(r.assignee));
      if (!matchesNode && !matchesAssignee) continue;
    }
    out.push({
      id: r.id,
      seq: typeof r.seq === 'number' ? r.seq : undefined,
      title: r.name,
      column: r.column,
      priority: r.priority ?? 'normal',
      progressPct: requirementProgressPct(r),
      ownerLabel: r.assignee || (r.agentOwner?.kind === 'node' ? r.agentOwner.id : ''),
      departmentId: null,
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
  const overallProgressPct = effectiveItems.length > 0
    ? Math.round(effectiveItems.reduce((sum, item) => sum + item.progressPct, 0) / effectiveItems.length)
    : totalMembers > 0
      ? Math.round((onlineCount / totalMembers) * 100)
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
        return {
          source: 'external',
          adapterId: opts.id,
          title: typeof raw.title === 'string' ? raw.title : undefined,
          totalCommits: typeof ledger.commits === 'number' ? ledger.commits : undefined,
          totalHandoffs: typeof ledger.handoffs === 'number' ? ledger.handoffs : undefined,
          totalArtifacts: typeof ledger.artifacts === 'number' ? ledger.artifacts : undefined,
          screenCount: pages?.length,
          revisionCount: pages?.reduce((n, p) => n + (p.revisions?.length ?? 0), 0),
          pages,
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
