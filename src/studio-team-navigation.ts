import type { StudioCanvasGroup, StudioCanvasNode } from './studio-canvas-model';
import type { StudioOrgOption, StudioMember } from './studio-model';
import { placeStudioSiblings, studioGatewayPair } from './studio-team-presentation';
import type { OrgData } from './org-model';

export function findStudioTeams(options: readonly StudioOrgOption[], query: string, current: string) {
  const q = query.trim().toLowerCase();
  if (!q) return [];
  const rank = (name: string) => name === q ? 0 : name.startsWith(q) ? 1 : 2;
  const score = (team: StudioOrgOption) => Math.min(rank(team.name.toLowerCase()),
    team.displayAlias ? rank(team.displayAlias.toLowerCase()) : 2);
  // A parent's name is present in every descendant path. Don't bury the parent in those hits.
  return options.filter(t => !t.isAll && t.id !== current && (t.name.toLowerCase().includes(q) || t.displayAlias?.toLowerCase().includes(q)))
    .sort((a, b) => score(a) - score(b) || a.depth - b.depth)
    .slice(0, 4);
}

/** Only navigate to an actual child of this department. External feeds also
 * group people by role, and their bucket IDs need not be organization IDs. */
export function studioTeamLinks(org: OrgData | null, current: string, groups: readonly StudioCanvasGroup[]) {
  const departments = org?.departments ?? [];
  const parentId = departments.find(d => d.id === current)?.parent_id;
  const parent = departments.find(d => d.id === parentId && d.id !== current);
  const children = departments.filter(d => d.parent_id === current && d.id !== current);
  const groupTargets = new Map<string, string>();
  for (const group of groups) {
    const ids = new Set(group.nodes.map(n => n.member.departmentId).filter(Boolean));
    if (ids.size > 1) continue;
    const target = children.find(d => ids.has(d.id) || (!ids.size && group.id === d.id));
    if (target) groupTargets.set(group.id, target.id);
    else if (!ids.size || ids.has(current)) {
      const byName = children.filter(d => d.name.trim() === group.name.trim());
      if (byName.length === 1) groupTargets.set(group.id, byName[0].id);
    }
  }
  const pair = studioGatewayPair(departments);
  const siblings = parent ? departments.filter(d => d.parent_id === parent.id)
    .map(d => d.id === pair?.gateway ? { ...d, name: pair.caption } : d) : [];
  placeStudioSiblings(siblings, pair);
  const quickPeers = pair && (current === pair.work || current === pair.gateway)
    ? siblings.filter(d => d.id === pair.work || d.id === pair.gateway) : [];
  // Keep the full list on leaf teams without repeating the shortcuts.
  const peers = !children.length && siblings.length > 1 ? siblings.filter(d => !quickPeers.includes(d)) : [];
  return { parent, groupTargets, peers, quickPeers };
}

export function studioMemberLabel(member: Pick<StudioMember, 'displayName' | 'alias'>) {
  return member.displayName.replace(/^[^\s-]{2,16}[-－](?=[\u3400-\u9fff])/, '') || member.alias;
}

/** Avoid a single CJK character falling onto a second line in dense groups. */
export function studioRoleLines(name: string) {
  if (!/^[\u3400-\u9fff]{6,8}$/u.test(name)) return name;
  const suffix = name.match(/(?:工程师|开发|前端|后端|设计|分析|脚本)$/u)?.[0];
  const split = suffix ? name.length - suffix.length : Math.ceil(name.length / 2);
  return name.slice(0, split) + '\n' + name.slice(split);
}

/** Only shorten a repeated namespace in the drawing. Full accessible names,
 * member details, search, event resolution and payloads keep the originals. */
export function studioMapNames(nodes: readonly Pick<StudioCanvasNode, 'nodeId' | 'displayName'>[]) {
  const labels = new Map<string, string>();
  const prefix = nodes[0]?.displayName.match(/^[^\s-]{2,16}[-－]/u)?.[0];
  if (!prefix || nodes.length < 2 || !nodes.every(n => n.displayName.startsWith(prefix))) return labels;
  const names = nodes.map(n => n.displayName.slice(prefix.length).trim());
  if (names.some(name => !name) || new Set(names).size !== names.length) return labels;
  nodes.forEach((node, i) => labels.set(node.nodeId, names[i]));
  return labels;
}
