import { plainTextForNotification } from './notify-text';
import { placeStudioSiblings, studioGatewayPair } from './studio-team-presentation';
import type { OrgData } from './org-model';
import { compareStudioMembersByGrade, type StudioMember } from './studio-model';

export interface StudioTeam {
  id: string | null;
  name: string;
  parent?: StudioTeam;
  children: StudioTeam[];
  direct: StudioMember[];
  people: StudioMember[];
  working: number;
  online: number;
}

export function teamPath(team: StudioTeam) {
  const path: StudioTeam[] = [];
  for (let it: StudioTeam | undefined = team; it; it = it.parent) path.unshift(it);
  return path;
}

/** Use exactly the visible roster. Department.member_count includes other types of accounts.
 * A person with a missing/private parent placement stays visible without guessing a reporting line. */
export function studioOrganization(org: OrgData | null, members: readonly StudioMember[], ungrouped: string) {
  const make = (id: string | null, name: string): StudioTeam =>
    ({ id, name, children: [], direct: [], people: [], working: 0, online: 0 });
  const roots: StudioTeam[] = [];
  const teams = new Map<string, StudioTeam>();
  const parents = new Map<string, string | null>();
  const placements = new Map<string, StudioTeam>();
  const other = make(null, ungrouped);
  for (const d of [...(org?.departments ?? [])].sort((a, b) => a.sort - b.sort)) {
    if (!d.id || teams.has(d.id)) continue;
    teams.set(d.id, make(d.id, d.name));
    parents.set(d.id, d.parent_id);
  }
  for (const [id, team] of teams) {
    const parent = teams.get(parents.get(id) ?? '');
    if (!parent || teamPath(parent).includes(team)) roots.push(team);
    else { team.parent = parent; parent.children.push(team); }
  }
  const pair = studioGatewayPair(org?.departments ?? []);
  if (pair) {
    const gateway = teams.get(pair.gateway);
    if (gateway?.parent) {
      gateway.name = pair.caption;
      placeStudioSiblings(gateway.parent.children, pair);
    }
  }
  for (const member of members) {
    if (!member.nodeId || placements.has(member.nodeId)) continue;
    const team = teams.get(member.departmentId ?? '') ?? other;
    placements.set(member.nodeId, team);
    team.direct.push(member);
    for (const branch of teamPath(team)) {
      branch.people.push(member);
      if (member.status === 'working') branch.working++;
      if (member.status === 'online' || member.status === 'working') branch.online++;
    }
  }
  for (const team of [...teams.values(), other]) {
    team.direct.sort(compareStudioMembersByGrade);
    team.people.sort(compareStudioMembersByGrade);
  }
  if (other.people.length) roots.push(other);
  return { roots, teams, placements, other };
}

export type StudioOrganizationTree = ReturnType<typeof studioOrganization>;

export interface StudioOrgStatusCounts {
  total: number;
  working: number;
  /** Online or idle/standby (non-working, non-offline). */
  ready: number;
  offline: number;
}

export interface StudioOrgOverviewSummary extends StudioOrgStatusCounts {
  teamCount: number;
  ungroupedCount: number;
  busyTeamCount: number;
}

export type StudioTeamActivityTier = 'busy' | 'ready' | 'quiet' | 'empty';

export interface StudioTeamDensityBar {
  total: number;
  workingPct: number;
  readyPct: number;
  offlinePct: number;
  tier: StudioTeamActivityTier;
}

export interface StudioTeamHierarchyMeta extends StudioOrgStatusCounts {
  directCount: number;
  subteamCount: number;
  activeMember: StudioMember | null;
  scheduled: boolean;
  activeTaskPreview: string | null;
}

export type StudioRosterGroupKey = 'working' | 'ready' | 'offline';

export interface StudioRosterGroup {
  key: StudioRosterGroupKey;
  members: StudioMember[];
}

const STATUS_SORT_RANK: Record<StudioMember['status'], number> = {
  working: 0,
  online: 1,
  idle: 2,
  offline: 3,
};

/** Partition a deduplicated member list into non-overlapping working / ready / offline counts. */
export function summarizeMembersStatus(members: readonly StudioMember[]): StudioOrgStatusCounts {
  let working = 0;
  let ready = 0;
  let offline = 0;
  for (const m of members) {
    if (m.status === 'working') working += 1;
    else if (m.status === 'offline') offline += 1;
    else ready += 1;
  }
  return { total: members.length, working, ready, offline };
}

/** Single-source top summary across all visible roots (never double-counts across nested departments). */
export function summarizeStudioOrganization(tree: StudioOrganizationTree): StudioOrgOverviewSummary {
  let total = 0;
  let working = 0;
  let ready = 0;
  let offline = 0;
  for (const root of tree.roots) {
    const counts = summarizeMembersStatus(root.people);
    total += counts.total;
    working += counts.working;
    ready += counts.ready;
    offline += counts.offline;
  }
  let busyTeamCount = 0;
  for (const team of tree.teams.values()) {
    if (team.working > 0) busyTeamCount += 1;
  }
  return {
    total,
    working,
    ready,
    offline,
    teamCount: tree.teams.size,
    ungroupedCount: tree.other.people.length,
    busyTeamCount,
  };
}

/** Bounded proportional busy/ready/offline bar metrics replacing the 500-dot SVG matrix at scale. */
export function studioTeamDensity(team: StudioTeam): StudioTeamDensityBar {
  const counts = summarizeMembersStatus(team.people);
  if (counts.total === 0) {
    return { total: 0, workingPct: 0, readyPct: 0, offlinePct: 0, tier: 'empty' };
  }
  const tier: StudioTeamActivityTier = counts.working > 0 ? 'busy' : counts.ready > 0 ? 'ready' : 'quiet';
  let workingPct = (counts.working / counts.total) * 100;
  let readyPct = (counts.ready / counts.total) * 100;
  let offlinePct = (counts.offline / counts.total) * 100;
  // Keep a small active working slice visually discernible inside large 400+ person teams.
  if (counts.working > 0 && workingPct < 4) {
    const boost = 4 - workingPct;
    workingPct = 4;
    const otherTotal = readyPct + offlinePct;
    if (otherTotal > 0) {
      const scale = Math.max(0, (otherTotal - boost) / otherTotal);
      readyPct *= scale;
      offlinePct *= scale;
    }
  }
  return { total: counts.total, workingPct, readyPct, offlinePct, tier };
}

/** Rank sibling teams so active/busy teams stand out immediately instead of uniform grey boxes. */
export function orderStudioTeamsForReadability(teams: readonly StudioTeam[]): StudioTeam[] {
  return teams
    .map((team, index) => ({ team, index, counts: summarizeMembersStatus(team.people) }))
    .sort((a, b) => {
      const aNonEmpty = a.counts.total > 0 ? 1 : 0;
      const bNonEmpty = b.counts.total > 0 ? 1 : 0;
      if (aNonEmpty !== bNonEmpty) return bNonEmpty - aNonEmpty;
      if (a.counts.working !== b.counts.working) return b.counts.working - a.counts.working;
      if (a.counts.ready !== b.counts.ready) return b.counts.ready - a.counts.ready;
      if (a.counts.total !== b.counts.total) return b.counts.total - a.counts.total;
      return a.index - b.index;
    })
    .map(entry => entry.team);
}

/** Extract concise hierarchy & activity metadata for subteam cards (direct vs subtree + active work preview). */
export function describeTeamHierarchyMeta(team: StudioTeam): StudioTeamHierarchyMeta {
  const counts = summarizeMembersStatus(team.people);
  const workingMember = team.people.find(m => m.status === 'working' && (m.statusDetail ?? '').trim().length > 0)
    ?? team.people.find(m => m.status === 'working');
  // A supervisor can be idle while someone else is handling a task. Keep
  // the name, avatar and task together, even when the Hub clipped a prefix.
  const raw = workingMember?.statusDetail?.trim() ?? '';
  const prefix = /^\[scheduled by agent\b[^\]]*(?:\]|$)\s*/i;
  const detail = plainTextForNotification(raw.replace(prefix, ''), 80);
  return {
    ...counts,
    directCount: team.direct.length,
    subteamCount: team.children.length,
    activeMember: workingMember ?? null,
    scheduled: prefix.test(raw),
    activeTaskPreview: detail ? detail : null,
  };
}

/** Sort roster members by busy/ready/offline priority while preserving grade order inside each group. */
export function orderStudioRosterByStatus(members: readonly StudioMember[]): StudioMember[] {
  return [...members].sort((a, b) => {
    const rankDiff = STATUS_SORT_RANK[a.status] - STATUS_SORT_RANK[b.status];
    if (rankDiff !== 0) return rankDiff;
    return compareStudioMembersByGrade(a, b);
  });
}

/** Group visible roster members into non-empty status sections (working -> ready -> offline). */
export function groupStudioRosterByStatus(members: readonly StudioMember[]): StudioRosterGroup[] {
  const buckets: Record<StudioRosterGroupKey, StudioMember[]> = {
    working: [],
    ready: [],
    offline: [],
  };
  for (const m of members) {
    if (m.status === 'working') buckets.working.push(m);
    else if (m.status === 'offline') buckets.offline.push(m);
    else buckets.ready.push(m);
  }
  const order: StudioRosterGroupKey[] = ['working', 'ready', 'offline'];
  return order
    .filter(key => buckets[key].length > 0)
    .map(key => ({ key, members: buckets[key] }));
}

/** Measure the actual Studio pane. An inspector or a fold can take away a full column. */
export function studioDirectoryLayout(width: number, hasDirectAndSubteams: boolean) {
  const rail = width >= 920 ? Math.max(230, Math.min(292, Math.round(width * .18))) : 0;
  const inset = width < 600 ? 12 : width >= 1550 ? 30 : 20;
  const mainWidth = Math.max(1, width - rail - inset * 2);
  const rosterWidth = rail > 0 && hasDirectAndSubteams && mainWidth >= 846
    ? Math.max(238, Math.min(320, Math.round(mainWidth * .23))) : 0;
  const branchesWidth = mainWidth - (rosterWidth ? rosterWidth + 24 : 0);
  const gridCols = Math.max(1, Math.floor((mainWidth + 10) / (width < 600 ? 174 : 226)));
  const gridWidth = Math.floor((mainWidth + 10) / gridCols - 10);
  return { rail, inset, rosterWidth, mainWidth, branchesWidth, gridCols, gridWidth };
}
