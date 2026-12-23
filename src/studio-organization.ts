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
