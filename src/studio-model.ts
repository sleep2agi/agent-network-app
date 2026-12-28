// #6329 + #6349 (parent #6289) — Pure live data model & authenticated external live adapter contract
// for the independent desktop Studio command center.
// 100% pure real-time LIVE endpoints ONLY.
// Zero react-native imports for direct deterministic Bun unit tests.
import { placeStudioSiblings, studioGatewayPair } from './studio-team-presentation';
import { appFetch } from './app-fetch';
import {
  currentStudioFrames, mergeStudioEvents, readStudioDocument, readStudioEvents, studioWallTime, type StudioDocument,
} from './studio-live-feed';
import type { HubConfig, HubNode, Session } from './api';
import { pathTo, type Department, type OrgData } from './org-model';
import type { Requirement } from './requirements-model';
import { studioOwnerLookup } from './studio-owner';
import { plainTextForNotification } from './notify-text';

export const STUDIO_ALL_ORG_ID = '__all__';

/** Default Hub trusted read-only proxy prefix aligned with `agent-network@5dfac5ad` (#6355). */
export const DEFAULT_STUDIO_MES_API_PREFIX = '/api/studio/mes';

export type StudioMemberStatus = 'working' | 'online' | 'idle' | 'offline';

export interface StudioOrgOption {
  displayAlias?: string;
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
  /** True only when the feed supplied progress, independent of presence. */
  progressMeasured?: boolean;
  code?: string | null;
  role?: string | null;
  /** Authorized governance grade (e.g. D4/D3/D2/D1) when available; never inferred from message volume. */
  grade?: string | null;
  ownerUserId?: string | null;
  avatarUrl?: string | null;
  groupId?: string | null;
  groupName?: string | null;
  statusDetail?: string | null;
  scheduled?: boolean;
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
  /** Stage weights are used for the overview only. Render percentages on tasks with actual evidence. */
  progressMeasured?: boolean;
  ownerLabel: string;
  ownerNodeId?: string | null;
  /** A human assignee's name is not a reference to a digital employee. */
  ownerIsHuman?: boolean;
  groupName?: string | null;
  evidence?: string | null;
  departmentId: string | null;
}

export interface StudioExternalPageRef {
  id: string;
  name: string;
  path?: string;
  /** Optional direct live page URL or page-at path returned by `/api/studio/mes/now` or `/api/studio/mes/pages`. */
  liveUrl?: string;
  /** Only for a locally constructed, authenticated page-at endpoint. */
  loadDocument?: (signal: AbortSignal) => Promise<StudioDocument>;
  /** Latest live commit / revision hash for cache-busting & display only (never a historical switcher). */
  latestCommit?: string | null;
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
  commit?: string;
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

export interface StudioLiveNowState {
  ts?: string | null;
  displayAt?: string;
  displayScreenIds?: string[];
  pageAtByScreen?: Record<string, string>;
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
  totalMerges?: number;
  totalFiles?: number;
  pulseUnit?: 'commits';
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
  liveNow?: StudioLiveNowState;
  stages?: StudioExternalStage[];
  groups?: StudioExternalGroup[];
  members?: StudioMember[];
  items?: StudioRequirementItem[];
  events?: StudioExternalEvent[];
  /** Dedicated team snapshot already contains this team's activity. */
  hasTeamFeed?: boolean;
  edges?: StudioExternalEdge[];
  pages?: StudioExternalPageRef[];
}

export type StudioExternalAdapterStatus = 'idle' | 'loading' | 'ready' | 'unauthorized' | 'offline' | 'empty';

export type StudioExternalFetchOutcome =
  | { kind: 'ok'; snapshot: StudioExternalSnapshot }
  | { kind: 'unauthorized'; status: number }
  | { kind: 'offline'; reason: string };

type StudioFeedScope = Pick<StudioOrgOption, 'id' | 'name' | 'pathLabel'> & { networkId?: string };

export interface StudioExternalAdapter {
  id: string;
  matchDepartment: (opt: Pick<StudioOrgOption, 'id' | 'name' | 'pathLabel' | 'isAll'>) => boolean;
  fetchSnapshot: (signal: AbortSignal, dept?: StudioFeedScope) => Promise<StudioExternalSnapshot | null>;
  fetchSnapshotWithStatus?: (
    signal: AbortSignal, dept?: StudioFeedScope, onEvents?: (events: StudioExternalEvent[]) => void,
  ) => Promise<StudioExternalFetchOutcome>;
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

  const pair = studioGatewayPair(depts);
  const ordered: StudioOrgOption[] = [];
  const visited = new Set<string>();
  const walk = (parentId: string | null, depth: number) => {
    const kids = depts.filter(d => (d.parent_id ?? null) === parentId).sort(byDeptOrder);
    placeStudioSiblings(kids, pair);
    for (const d of kids) {
      if (visited.has(d.id)) continue;
      visited.add(d.id);
      const chain = pathTo({ departments: depts }, d.id);
      const pathLabel = chain.length > 0 ? chain.map(c => c.name).join(' / ') : d.name;
      const base = { id: d.id, name: d.name, pathLabel, isAll: false };
      ordered.push({
        ...base,
        ...(pair?.gateway === d.id ? { displayAlias: pair.caption } : {}),
        depth,
        memberCount: d.member_count ?? 0,
        childCount: childCountById.get(d.id) ?? 0,
        hasExternalAdapter: adapters.some(a => a.matchDepartment(base)),
      });
      walk(d.id, depth + 1);
    }
  };
  walk(null, 0);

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
    o => o.name.toLowerCase().includes(q) || o.displayAlias?.toLowerCase().includes(q) || o.pathLabel.toLowerCase().includes(q) || o.id.toLowerCase().includes(q),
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
  if (Array.isArray(degraded)) {
    for (const layer of degraded) {
      const reason = typeof layer?.reason === 'string' ? layer.reason.trim() : '';
      const label = typeof layer?.label === 'string' ? layer.label.trim() : '';
      if (reason || label) return reason || label;
    }
  }
  const s = `${sessionStatus ?? ''} ${lifecycle ?? ''}`.toLowerCase();
  if (/\b(error|failed|crashed|fault|replaced|disconnected)\b/.test(s)) {
    return (sessionStatus || lifecycle || 'fault').trim();
  }
  return null;
}

function extractAuthorizedGrade(node: Pick<HubNode, 'grade' | 'governance'>): string | null {
  const raw = (node.governance?.grade ?? node.grade ?? '').trim();
  return raw || null;
}

/** Parse explicit D4/D3/D2/D1 rank (4..1); returns 0 when grade is absent or unrecognized. */
export function parseStudioGradeRank(grade?: string | null): number {
  const m = typeof grade === 'string' ? /\bD([1-4])\b/i.exec(grade.trim()) : null;
  return m ? Number(m[1]) : 0;
}

/** Sort department members by authorized grade D4 -> D3 -> D2 -> D1, leaving ungraded after graded. */
export function compareStudioMembersByGrade(
  a: Pick<StudioMember, 'grade' | 'status' | 'displayName' | 'nodeId'>,
  b: Pick<StudioMember, 'grade' | 'status' | 'displayName' | 'nodeId'>,
): number {
  const ga = parseStudioGradeRank(a.grade);
  const gb = parseStudioGradeRank(b.grade);
  if (ga !== gb) return gb - ga;
  const statusRank = (s: StudioMemberStatus) => (s === 'working' ? 0 : s === 'online' ? 1 : s === 'idle' ? 2 : 3);
  return statusRank(a.status) - statusRank(b.status)
    || a.displayName.localeCompare(b.displayName, 'zh')
    || a.nodeId.localeCompare(b.nodeId);
}

/** Apply only to view data, never to the live node or external adapter caches. */
export function studioDisplayMembers(members: StudioMember[], showModelInfo: boolean): StudioMember[] {
  return showModelInfo ? members : members.map(member => ({ ...member, model: null }));
}

// A scheduler header alone can exceed the entire caption. Strip it before
// shortening the task, including when the Hub has clipped the header itself.
export function studioTaskPreview(task?: string | null) {
  const raw = task?.trim() ?? '';
  const header = /^\[scheduled by agent\b[^\]]*(?:\]|$)\s*/i;
  const body = raw.replace(header, '');
  return {
    scheduled: body !== raw,
    statusDetail: body ? plainTextForNotification(body.slice(0, 320), 80) || null : null,
  };
}

/** Merge Hub nodes + live status sessions and filter by the selected organization subtree. */
export function normalizeStudioMembers(
  nodes: readonly HubNode[],
  sessions: readonly Session[],
  org: OrgData | null,
  orgId: string,
  extraDeptNodeIds?: ReadonlySet<string>,
  degradedByNodeId?: ReadonlyMap<string, readonly { reason?: string; label?: string }[]>,
  networkId?: string | null,
): StudioMember[] {
  const sessionById = new Map<string, Session>();
  // Light status may omit node_id. Only bind such rows by an unambiguous alias
  // in the selected network. A stale ID must not mark a new node as faulty.
  const sessionByAlias = new Map<string, Session | null>();
  for (const s of sessions) {
    if (networkId && s.network_id && s.network_id !== networkId) continue;
    if (s.node_id) sessionById.set(s.node_id, s);
    if (s.alias) sessionByAlias.set(s.alias, sessionByAlias.has(s.alias) ? null : s);
  }
  const aliases = new Set<string>();
  for (const n of nodes) {
    if (aliases.has(n.alias)) sessionByAlias.delete(n.alias);
    aliases.add(n.alias);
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
    const byAlias = sessionByAlias.get(n.alias);
    const sess = sessionById.get(n.node_id) ?? (byAlias?.node_id ? undefined : byAlias);
    const degraded = degradedByNodeId?.get(n.node_id) ?? sess?.degraded ?? undefined;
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
      grade: extractAuthorizedGrade(n),
      ownerUserId: n.owner_user_id ?? null,
      avatarUrl: n.avatar_url ?? null,
      ...studioTaskPreview(sess?.task),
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
        ...studioTaskPreview(s.task),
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
  const ownerFor = studioOwnerLookup(members);
  const deptNameById = new Map((org?.departments ?? []).map(d => [d.id, d.name]));
  const out: StudioRequirementItem[] = [];
  for (const r of rows) {
    if (r.archived || r.column === 'abandoned') continue;
    const owner = r.agentOwner ?? r.owner;
    const ownerNodeId = owner?.kind === 'node' ? owner.id : null;
    const ownerIsHuman = owner?.kind === 'user';
    const ownerMember = ownerFor({ ownerNodeId, ownerLabel: r.assignee || '', ownerIsHuman });
    if (filterByMembers && !ownerMember) continue;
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
      progressMeasured: totalChk > 0 || r.column === 'done',
      ownerLabel: ownerMember?.displayName || r.assignee || ownerNodeId || '',
      ownerNodeId: ownerMember?.nodeId ?? ownerNodeId,
      ...(ownerIsHuman && { ownerIsHuman }),
      groupName,
      evidence,
      departmentId: deptId,
    });
  }
  return out;
}

/** Compute live summary metrics for the Studio header, progress strip and HUD. */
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

function buildScopeQuery(networkId?: string, deptId?: string, extra?: Record<string, string>): string {
  const params = new URLSearchParams();
  if (networkId?.trim()) params.set('network_id', networkId.trim());
  if (deptId?.trim() && deptId !== STUDIO_ALL_ORG_ID) params.set('department_id', deptId.trim());
  if (extra) {
    for (const [k, v] of Object.entries(extra)) {
      if (v) params.set(k, v);
    }
  }
  const qs = params.toString();
  return qs ? `?${qs}` : '';
}

export function parseLiveNowPayload(raw: unknown): StudioLiveNowState | undefined {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return undefined;
  const outer = raw as Record<string, unknown>;
  const hasTopLevelNow =
    outer.display !== undefined ||
    outer.ts !== undefined ||
    outer.now !== undefined ||
    outer.at !== undefined ||
    outer.screens !== undefined ||
    outer.current_screens !== undefined ||
    outer.active_screens !== undefined ||
    outer.active_screen !== undefined ||
    outer.page_at !== undefined;
  let r = outer;
  if (!hasTopLevelNow) {
    if (outer.ok === false) return undefined;
    if (!outer.data || typeof outer.data !== 'object' || Array.isArray(outer.data)) return undefined;
    r = outer.data as Record<string, unknown>;
  }
  const ts = typeof r.ts === 'string' ? r.ts : typeof r.now === 'string' ? r.now : typeof r.at === 'string' ? r.at : null;
  const displayScreenIds: string[] = [];
  const pageAtByScreen: Record<string, string> = {};

  const pushScreen = (entry: unknown) => {
    if (typeof entry === 'string' && entry.trim()) {
      if (!displayScreenIds.includes(entry.trim())) displayScreenIds.push(entry.trim());
      return;
    }
    if (!entry || typeof entry !== 'object') return;
    const rec = entry as Record<string, unknown>;
    const key = typeof rec.id === 'string' && rec.id.trim()
      ? rec.id.trim()
      : typeof rec.screen === 'string' && rec.screen.trim()
        ? rec.screen.trim()
        : typeof rec.path === 'string' && rec.path.trim()
          ? rec.path.trim()
          : '';
    if (!key) return;
    if (!displayScreenIds.includes(key)) displayScreenIds.push(key);
    const pageAt = typeof rec.page_at === 'string'
      ? rec.page_at
      : typeof rec.pageAt === 'string'
        ? rec.pageAt
        : typeof rec.url === 'string'
          ? rec.url
          : '';
    if (pageAt.trim()) pageAtByScreen[key] = pageAt.trim();
  };

  const displaySrc = r.display ?? r.screens ?? r.current_screens ?? r.active_screens;
  if (Array.isArray(displaySrc)) {
    for (const item of displaySrc) pushScreen(item);
  } else if (displaySrc && typeof displaySrc === 'object') {
    const d = displaySrc as Record<string, unknown>;
    if (Array.isArray(d.screens)) {
      for (const item of d.screens) pushScreen(item);
    } else {
      pushScreen(d.primary);
      pushScreen(d.secondary);
      pushScreen(d);
    }
  }
  if (typeof r.active_screen === 'string') pushScreen(r.active_screen);

  if (r.page_at && typeof r.page_at === 'object' && !Array.isArray(r.page_at)) {
    for (const [k, v] of Object.entries(r.page_at as Record<string, unknown>)) {
      if (typeof v === 'string' && v.trim()) pageAtByScreen[k] = v.trim();
    }
  } else if (typeof r.page_at === 'string' && r.page_at.trim() && displayScreenIds[0]) {
    pageAtByScreen[displayScreenIds[0]] = r.page_at.trim();
  }

  const displayAt = typeof r.display === 'string' ? r.display : undefined;
  if (!ts && !displayAt && displayScreenIds.length === 0 && Object.keys(pageAtByScreen).length === 0) return undefined;
  return { ts, displayAt, displayScreenIds, pageAtByScreen };
}

function normalizeStudioApiPrefix(raw?: string): string {
  const trimmed = (raw ?? DEFAULT_STUDIO_MES_API_PREFIX).trim().replace(/\/+$/, '');
  if (!trimmed) return DEFAULT_STUDIO_MES_API_PREFIX;
  return trimmed.startsWith('/') ? trimmed : `/${trimmed}`;
}

function studioDirectory(src: unknown): { items: unknown[]; versioned: boolean } | null {
  const nested = src && typeof src === 'object' && 'data' in src ? src.data : undefined;
  for (const data of [src, nested]) {
    if (Array.isArray(data)) return { items: data, versioned: false };
    if (!data || typeof data !== 'object') continue;
    if ('screens' in data && Array.isArray(data.screens)) return { items: data.screens, versioned: true };
    if ('pages' in data && Array.isArray(data.pages)) return { items: data.pages, versioned: false };
  }
  return null;
}

const VALID_MES_SCREEN_FILE_RE = /^[A-Za-z0-9][A-Za-z0-9._-]{0,122}\.html$/i;

function extractSafeScreenFileName(raw?: string): string | null {
  if (!raw) return null;
  const candidate = raw.trim().replace(/^\/+/, '');
  if (!candidate || candidate.includes('/') || candidate.includes('\\') || candidate.includes('..') || candidate.includes('%')) {
    return null;
  }
  return VALID_MES_SCREEN_FILE_RE.test(candidate) ? candidate : null;
}

function rewritePageUrlPrefix(rawUrl: string, apiPrefix: string): string {
  const trimmed = rawUrl.trim();
  if (!trimmed) return trimmed;
  if (apiPrefix !== '/api/screen' && trimmed.startsWith('/api/screen/')) {
    return `${apiPrefix}/${trimmed.slice('/api/screen/'.length)}`;
  }
  return trimmed;
}

/**
 * Parse external pages directory from multiple upstream shapes:
 * - `{ pages: [...] }`
 * - `{ data: [...] }` or `{ data: { screens: [...] } }` / `{ data: { pages: [...] } }`
 * - `legion-v6` raw `{ screens: [{ screen, revisions: [{ commit, ts }] }] }`
 * - bare array `[...]`
 */
export function parseStudioExternalPages(
  pJson: unknown,
  opts?: {
    liveNow?: StudioLiveNowState;
    apiPrefix?: string;
    networkId?: string;
  },
): StudioExternalPageRef[] {
  const apiPrefix = normalizeStudioApiPrefix(opts?.apiPrefix);
  const liveNow = opts?.liveNow;
  const list = studioDirectory(pJson)?.items ?? [];
  const out: StudioExternalPageRef[] = [];
  for (const item of list) {
    if (!item || typeof item !== 'object') continue;
    const p = item as Record<string, unknown>;
    const rawId = typeof p.id === 'string' && p.id.trim()
      ? p.id.trim()
      : typeof p.screen === 'string' && p.screen.trim()
        ? p.screen.trim()
        : typeof p.file === 'string' && p.file.trim()
          ? p.file.trim()
          : typeof p.path === 'string' && p.path.trim()
            ? p.path.trim()
            : '';
    if (!rawId) continue;

    const rawPath = typeof p.path === 'string' && p.path.trim()
      ? p.path.trim()
      : typeof p.screen === 'string' && p.screen.trim()
        ? p.screen.trim()
        : typeof p.file === 'string' && p.file.trim()
          ? p.file.trim()
          : undefined;
    const screenFile = extractSafeScreenFileName(typeof p.screen === 'string' ? p.screen : rawPath ?? rawId);

    let revisions: string[] | undefined;
    let latestRevTs: string | undefined;
    if (Array.isArray(p.revisions)) {
      const parsedRevs: string[] = [];
      for (const rev of p.revisions) {
        if (typeof rev === 'string' && rev.trim()) {
          parsedRevs.push(rev.trim());
        } else if (rev && typeof rev === 'object') {
          const rObj = rev as Record<string, unknown>;
          const commit = typeof rObj.commit === 'string' && rObj.commit.trim()
            ? rObj.commit.trim()
            : typeof rObj.sha === 'string' && rObj.sha.trim()
              ? rObj.sha.trim()
              : typeof rObj.rev === 'string' && rObj.rev.trim()
                ? rObj.rev.trim()
                : '';
          if (commit) parsedRevs.push(commit);
          const revTs = typeof rObj.ts === 'string' && rObj.ts.trim()
            ? rObj.ts.trim()
            : typeof rObj.updated_at === 'string' && rObj.updated_at.trim()
              ? rObj.updated_at.trim()
              : undefined;
          if (revTs) latestRevTs = revTs;
        }
      }
      if (parsedRevs.length > 0) revisions = parsedRevs;
    }

    const pageAtHit = liveNow?.pageAtByScreen?.[rawId]
      ?? (rawPath ? liveNow?.pageAtByScreen?.[rawPath] : undefined)
      ?? (screenFile ? liveNow?.pageAtByScreen?.[screenFile] : undefined);
    const explicitLive = typeof p.live_url === 'string' && p.live_url.trim()
      ? p.live_url.trim()
      : typeof p.url === 'string' && p.url.trim()
        ? p.url.trim()
        : pageAtHit;

    let liveUrl: string | undefined;
    if (explicitLive) {
      liveUrl = rewritePageUrlPrefix(explicitLive, apiPrefix);
    } else if (screenFile) {
      const q = new URLSearchParams({ screen: screenFile });
      const ts = liveNow?.ts ?? latestRevTs;
      if (ts) q.set('ts', ts);
      if (opts?.networkId?.trim()) q.set('network_id', opts.networkId.trim());
      liveUrl = `${apiPrefix}/page-at?${q.toString()}`;
    }

    const latestCommit = typeof p.commit === 'string' && p.commit.trim()
      ? p.commit.trim()
      : (revisions && revisions.length > 0 ? revisions[revisions.length - 1] : null);
    const name = typeof p.name === 'string' && p.name.trim()
      ? p.name.trim()
      : typeof p.title === 'string' && p.title.trim()
        ? p.title.trim()
        : typeof p.label === 'string' && p.label.trim()
          ? p.label.trim()
          : rawId.replace(/\.html$/i, '').replace(/[_-]+/g, ' ').trim() || rawId;
    const updatedAt = typeof p.updated_at === 'string' && p.updated_at.trim()
      ? p.updated_at.trim()
      : typeof p.ts === 'string' && p.ts.trim()
        ? p.ts.trim()
        : latestRevTs ?? liveNow?.ts ?? undefined;

    out.push({
      id: rawId,
      name,
      path: rawPath,
      liveUrl,
      latestCommit,
      revisions,
      updatedAt,
    });
  }
  return out;
}

/**
 * Create a pure-LIVE authenticated HTTP enhanced adapter.
 * Defaults to Hub trusted read-only proxy endpoints (`agent-network@5dfac5ad`):
 * `/api/studio/mes/snapshot`, `/api/studio/mes/pages`, `/api/studio/mes/now`,
 * `/api/studio/mes/events?mode=live&format=json`.
 * Supports optional `apiPrefix` override (e.g. `/api/screen` for direct-host tests).
 * Strictly ZERO replay endpoints. Distinguishes unauthorized (401/403) vs offline vs ready.
 */
export function createHttpStudioAdapter(opts: {
  id: string;
  baseUrl: string;
  token?: string;
  networkId?: string;
  apiPrefix?: string;
  matchPattern?: RegExp;
  timeoutMs?: number;
  fetcher?: typeof fetch;
}): StudioExternalAdapter {
  const cleanBase = opts.baseUrl.trim().replace(/\/+$/, '');
  const apiPrefix = normalizeStudioApiPrefix(opts.apiPrefix);
  const timeoutMs = opts.timeoutMs ?? 4000;
  const pattern = opts.matchPattern ?? /\bmes\b|mes系统/i;
  const authHeaders: Record<string, string> = {
    Accept: 'application/json',
    ...(opts.token?.trim() ? { Authorization: `Bearer ${opts.token.trim()}` } : {}),
  };

  const fetchSnapshotWithStatus = async (
    signal: AbortSignal,
    dept?: StudioFeedScope,
    onEvents?: (events: StudioExternalEvent[]) => void,
  ): Promise<StudioExternalFetchOutcome> => {
    if (signal.aborted) return { kind: 'offline', reason: 'aborted' };
    if (!/^https?:\/\/[^/\s]+/i.test(cleanBase)) {
      return { kind: 'offline', reason: 'invalid_base_url' };
    }
    const ctrl = new AbortController();
    const onAbort = () => ctrl.abort();
    signal.addEventListener('abort', onAbort, { once: true });
    const timer = setTimeout(() => ctrl.abort(), timeoutMs);
    const doFetch = (opts.fetcher ?? appFetch) as typeof appFetch;
    let eventResponse: Response | undefined;
    // The pooled desktop transport buffers responses. The plugin can stream
    // them and supports disabling redirects, as does the web transport.
    const direct = { bypassPool: true, maxRedirections: 0, redirect: 'error' as const };
    const networkId = dept?.networkId ?? opts.networkId;
    const scopeQs = buildScopeQuery(networkId, dept?.id);
    const liveEventsQs = buildScopeQuery(networkId, dept?.id, { mode: 'live', format: 'json' });

    try {
      const res = await doFetch(`${cleanBase}${apiPrefix}/snapshot${scopeQs}`, {
        headers: authHeaders,
        signal: ctrl.signal,
      });
      if (res.status === 401 || res.status === 403) {
        return { kind: 'unauthorized', status: res.status };
      }
      if (!res.ok) {
        return { kind: 'offline', reason: `http_${res.status}` };
      }
      const raw: any = await res.json();
      if (!raw || typeof raw !== 'object') {
        return { kind: 'offline', reason: 'invalid_payload' };
      }
      if (raw.hub_ok === false) return { kind: 'offline', reason: 'hub_unavailable' };
      const ledger = raw.dev_ledger ?? raw.ledger ?? {};

      // Fetch pure-LIVE companion endpoints in parallel: pages, now (display + page-at), events?mode=live&format=json
      const [pagesRes, nowRes, liveEvRes] = await Promise.allSettled([
        doFetch(`${cleanBase}${apiPrefix}/pages${scopeQs}`, { headers: authHeaders, signal: ctrl.signal }),
        doFetch(`${cleanBase}${apiPrefix}/now${scopeQs}`, { headers: authHeaders, signal: ctrl.signal }),
        doFetch(`${cleanBase}${apiPrefix}/events${liveEventsQs}`, {
          ...direct, headers: authHeaders, signal: ctrl.signal,
        }),
      ]);
      if (liveEvRes.status === 'fulfilled') eventResponse = liveEvRes.value;

      // The catalog can be denied independently of the ledger. Report that
      // state instead of claiming there are no pages or showing a stale frame.
      for (const result of [pagesRes, nowRes, liveEvRes]) {
        if (result.status === 'fulfilled' && [401, 403].includes(result.value.status)) {
          return { kind: 'unauthorized', status: result.value.status };
        }
      }
      if (pagesRes.status === 'rejected' || !pagesRes.value.ok) {
        return { kind: 'offline', reason: 'pages_unavailable' };
      }

      let liveNow: StudioLiveNowState | undefined;
      if (nowRes.status === 'fulfilled' && nowRes.value.ok) {
        try {
          liveNow = parseLiveNowPayload(await nowRes.value.json());
        } catch {
          // Optional live-now endpoint
        }
      }

      const directory = studioDirectory(await pagesRes.value.json());
      if (!directory) return { kind: 'offline', reason: 'invalid_pages' };
      const { items, versioned: hasScreens } = directory;
      const pages = parseStudioExternalPages(items, { liveNow, apiPrefix, networkId });
      if (hasScreens && items.length) {
        // A versioned catalog can contain a future revision, repeated rows or
        // out-of-order changes. Only render the current server-side frame.
        const frames = currentStudioFrames(items, liveNow?.displayAt ?? liveNow?.ts ?? undefined);
        if (!frames) return { kind: 'offline', reason: 'invalid_display_time' };
        const byFile = new Map(pages.map(p => [p.path ?? p.id, p]));
        pages.length = 0;
        for (const { screen, display, commit, at } of frames) {
          if (extractSafeScreenFileName(screen) !== screen) continue;
          const meta = byFile.get(screen);
          const query = buildScopeQuery(networkId, dept?.id, { screen, ts: display });
          const liveUrl = `${apiPrefix}/page-at${query}`;
          pages.push({
            id: screen, name: meta?.name ?? screen, path: screen, latestCommit: commit,
            updatedAt: new Date(at).toISOString(), liveUrl,
            // Never attach the session header to a URL supplied by a screen.
            loadDocument: async pageSignal => readStudioDocument(await doFetch(cleanBase + liveUrl, {
              ...direct, signal: pageSignal, headers: { ...authHeaders, Accept: 'text/html' }, cache: 'no-store',
            }), commit),
          });
        }
      }

      const commitsByAuthor = new Map<string, number>();
      if (Array.isArray(ledger.top_authors)) {
        for (const entry of ledger.top_authors) {
          if (typeof entry?.who === 'string' && Number.isFinite(entry.commits)) commitsByAuthor.set(entry.who, entry.commits);
        }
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
          const reported = [r.state, r.status, r.lifecycle_state].find(
            (value): value is string => typeof value === 'string' && !!value.trim(),
          );
          const rawStatus = r.online === false ? 'offline' : reported?.trim() ?? 'online';
          const faultReason = typeof r.fault_reason === 'string' && r.fault_reason.trim()
            ? r.fault_reason.trim()
            : (r.degraded === true || /fault|fail|error|replaced|离线|故障|异常/i.test(rawStatus) ? rawStatus || 'degraded' : null);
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
            progressMeasured: typeof rawPct === 'number' && Number.isFinite(rawPct),
            code: typeof r.code === 'string' ? r.code : null,
            role: typeof r.role === 'string' ? r.role : null,
            avatarUrl: typeof r.avatar_url === 'string' ? r.avatar_url : null,
            groupId: typeof r.group_id === 'string' ? r.group_id : typeof r.group === 'string' ? r.group : null,
            groupName: typeof r.group_name === 'string' ? r.group_name : typeof r.group === 'string' ? r.group : null,
            statusDetail: typeof r.status_line === 'string' ? r.status_line : typeof r.action === 'string' ? r.action : null,
            commits: typeof r.commits === 'number' && Number.isFinite(r.commits) ? r.commits : commitsByAuthor.get(alias),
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
        const first = (...values: unknown[]) => values.find((v): v is string => typeof v === 'string' && !!v.trim());
        for (let i = 0; i < src.length; i++) {
          const item = src[i];
          if (!item || typeof item !== 'object') continue;
          const r = item as Record<string, unknown>;
          const type = first(r.type, r.event_type, r.kind, r.action) ?? '';
          const artifact = typeof r.artifact === 'object' && r.artifact ? r.artifact as Record<string, unknown> : {};
          const ts = typeof r.ts === 'string' ? studioWallTime(r.ts) : NaN;
          const at = first(r.at, Number.isFinite(ts) ? new Date(ts).toISOString() : r.ts, r.created_at);
          const label = first(r.label, r.summary, r.message, r.title, r.subject, r.task_title, artifact.title);
          if (!type.trim()) continue;
          out.push({
            id: typeof r.id === 'number' ? String(r.id) : first(r.id) ?? [at, type, label, i].join(':'),
            type: type.trim(),
            from: first(r.from, r.from_node, r.from_alias, r.actor),
            to: first(r.to, r.to_node, r.to_alias),
            status: first(r.status, r.to_status),
            label,
            artifact: first(r.artifact, artifact.screen, artifact.path, r.screen, r.branch),
            commit: first(r.commit, r.sha, r.revision, artifact.commit, artifact.sha, artifact.revision),
            weight: typeof r.weight === 'number' && Number.isFinite(r.weight) ? r.weight : undefined,
            at,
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
            progressMeasured: Number.isFinite(rawPct) || column === 'done',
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
          const value = r.count ?? r.commits;
          const count = typeof value === 'number' && Number.isFinite(value) ? Math.max(0, Math.round(value)) : -1;
          if (!hour || count < 0) continue;
          const label = hour.match(/^\d{4}-\d\d-\d\d[ T](\d\d)/)?.[1] ?? hour;
          out.push({ hour: label, count, isPeak: r.is_peak === true || r.peak === true });
        }
        return out.length > 0 ? out : undefined;
      };

      let liveEvents: StudioExternalEvent[] | undefined;
      if (eventResponse?.ok) {
        try {
          const later = onEvents ? (items: unknown[]) => {
            const updates = parseExternalEvents(items);
            if (updates && !signal.aborted) onEvents(updates);
          } : undefined;
          liveEvents = parseExternalEvents(await readStudioEvents(eventResponse, signal, later));
        } catch {
          // The authenticated snapshot still contains recent activity.
        }
      }
      const parsedEvents = mergeStudioEvents(parseExternalEvents(raw.events), liveEvents);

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
      const passEvent = parsedEvents?.find(e => /test\.pass|tests\.passed/i.test(e.type));
      const testsPassedConfirmed = raw.tests_passed === true || ledger.tests_passed === true || Boolean(passEvent);
      const testsPassedCount = numOrUndef(raw.tests_passed_count ?? ledger.tests_passed_count);

      const rawOverall = typeof raw.overall_progress_pct === 'number' ? raw.overall_progress_pct : typeof raw.progress_pct === 'number' ? raw.progress_pct : undefined;
      const commanderNodeId = typeof raw.commander_id === 'string'
        ? raw.commander_id
        : typeof raw.hub_node_id === 'string'
          ? raw.hub_node_id
          : raw.commander && typeof raw.commander === 'object' && typeof raw.commander.node_id === 'string'
            ? raw.commander.node_id
            : undefined;

      const activity = parseExternalHourly(raw.hourly_pulse ?? raw.pulse ?? raw.sprint_hours);
      const commits = activity ? undefined : parseExternalHourly(ledger.hourly);
      const snapshot: StudioExternalSnapshot = {
        source: 'external',
        adapterId: opts.id,
        baseUrl: cleanBase,
        title: typeof raw.title === 'string' ? raw.title : undefined,
        overallProgressPct: typeof rawOverall === 'number' && Number.isFinite(rawOverall) ? rawOverall : undefined,
        commanderNodeId,
        totalCommits: numOrUndef(ledger.commits),
        totalHandoffs: numOrUndef(ledger.handoffs),
        totalMerges: numOrUndef(ledger.merges),
        totalFiles: numOrUndef(filesObj?.total),
        totalArtifacts: numOrUndef(ledger.artifacts),
        testFileCount: fileBreakdown?.tests,
        testsPassedConfirmed,
        testsPassedCount,
        fileBreakdown,
        hourlyPulse: activity ?? commits,
        pulseUnit: commits ? 'commits' : undefined,
        screenCount: pages.length,
        revisionCount: hasScreens ? undefined : pages.reduce((n, p) => n + (p.revisions?.length ?? 0), 0),
        liveNow,
        stages: parseExternalStages(raw.stages ?? raw.milestones),
        groups: parseExternalGroups(raw.groups),
        members: parseExternalMembers(raw.members ?? raw.nodes),
        items: parseExternalItems(raw.items ?? raw.tasks ?? raw.requirements),
        events: parsedEvents.length ? parsedEvents : undefined,
        hasTeamFeed: raw.hub_ok === true && Array.isArray(raw.nodes) && Array.isArray(raw.groups) && Array.isArray(raw.events),
        edges: parseExternalEdges(raw.edges ?? raw.handoffs),
        pages,
      };
      return { kind: 'ok', snapshot };
    } catch (e: unknown) {
      return { kind: 'offline', reason: e instanceof Error ? e.message : 'network_error' };
    } finally {
      if (eventResponse?.body && !eventResponse.body.locked) void eventResponse.body.cancel().catch(() => {});
      clearTimeout(timer);
      signal.removeEventListener('abort', onAbort);
    }
  };

  return {
    id: opts.id,
    // The Hub MES screen has no sub-team filter. Inheriting the parent
    // match would replace a child's people and live flow with the whole team.
    matchDepartment: opt => !opt.isAll && (pattern.test(opt.name) || (opts.matchPattern !== undefined && pattern.test(opt.pathLabel))),
    fetchSnapshotWithStatus,
    async fetchSnapshot(signal: AbortSignal, dept?: StudioFeedScope): Promise<StudioExternalSnapshot | null> {
      const outcome = await fetchSnapshotWithStatus(signal, dept);
      return outcome.kind === 'ok' ? outcome.snapshot : null;
    },
  };
}

/**
 * Build default authenticated Studio live-screen adapters for the signed-in desktop session (#6349 P0).
 * Uses ONLY the trusted authenticated CommHub / Dashboard server URL (`cfg.serverUrl` + Bearer token);
 * NEVER hardcodes unauthenticated direct hosts. Gracefully degrades with explicit status on 401/403/offline.
 */
export function createDefaultStudioExternalAdapters(
  cfg: Pick<HubConfig, 'serverUrl' | 'token' | 'networkId'>,
  opts?: { fetcher?: typeof fetch; apiPrefix?: string },
): StudioExternalAdapter[] {
  const serverUrl = cfg.serverUrl?.trim() ?? '';
  const token = cfg.token?.trim() ?? '';
  if (!/^https?:\/\/[^/\s]+/i.test(serverUrl) || !token) return [];
  return [
    createHttpStudioAdapter({
      id: 'hub-mes-live',
      baseUrl: serverUrl,
      token,
      networkId: cfg.networkId,
      apiPrefix: opts?.apiPrefix ?? DEFAULT_STUDIO_MES_API_PREFIX,
      timeoutMs: 4500,
      fetcher: opts?.fetcher,
    }),
  ];
}
