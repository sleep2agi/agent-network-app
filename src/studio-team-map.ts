import type { StudioTopologyLayout } from './studio-canvas-model';
import { buildStudioHandoffFeed } from './studio-hud-board-model';
import { collectDepartmentSubtreeIds, parseStudioGradeRank, type StudioExternalSnapshot } from './studio-model';
import type { OrgData } from './org-model';
import type { OrgLiveFlowEvent } from './org-live-flow';

export function teamMapTargets(org: OrgData | null, current: string, groups: StudioTopologyLayout['groups']) {
  const scope = collectDepartmentSubtreeIds(org, current);
  scope.delete(current);
  const targets = new Map<string, string>();
  for (const group of groups) {
    if (scope.has(group.id) && group.nodes.every(n => n.member.departmentId === group.id)) {
      targets.set(group.id, group.id);
    }
  }
  return targets;
}

export function teamMapFocus(topology: StudioTopologyLayout, events: readonly OrgLiveFlowEvent[], selected?: string | null) {
  const roster = new Map(topology.allNodes.map(n => [n.nodeId, n]));
  const person = selected ? roster.get(selected) : undefined;
  const feed = buildStudioHandoffFeed({ liveFlowEvents: events, limit: events.length });
  // The department feed also includes inbound requests from outside the team.
  // Use actual identities, never pair people by alias or organizational rank.
  const handoff = feed.find(e => e.sourceId && e.targetId && e.sourceId !== e.targetId
    && roster.has(e.sourceId) && roster.has(e.targetId)
    && (!person || e.sourceId === selected || e.targetId === selected));
  const from = handoff?.sourceId ? roster.get(handoff.sourceId) : undefined;
  const to = handoff?.targetId ? roster.get(handoff.targetId) : undefined;
  const focus = person ?? topology.allNodes.find(n => n.isWorkingLive) ?? topology.hub?.node ?? topology.allNodes[0];
  return { handoff, from, to, focus, roster };
}

type TeamGroups = StudioTopologyLayout['groups'];

export function prefersTeamMap(
  allTeams: boolean, topology: Pick<StudioTopologyLayout, 'groups' | 'allNodes'>,
  snapshot?: StudioExternalSnapshot | null,
) {
  if (allTeams || !topology.groups.length || topology.allNodes.length < 48) return false;
  // An adapter can answer successfully with no screens or feed. Only keep
  // the specialist canvas when it actually has its own graph or live material.
  return !(snapshot?.hasTeamFeed || snapshot?.members?.length || snapshot?.groups?.length
    || snapshot?.events?.length || snapshot?.edges?.length || snapshot?.pages?.length || snapshot?.liveNow?.displayScreenIds?.length);
}

function ordered(group: TeamGroups[number]) {
  return [...group.nodes].sort((a, b) =>
    parseStudioGradeRank(b.member.grade) - parseStudioGradeRank(a.member.grade)
    || a.nodeId.localeCompare(b.nodeId));
}

// When a department has only a few groups, use the room to show names.
// Divide the roster around the current handoff without splitting a group or
// introducing synthetic departments. Keep the same hit targets on refresh.
function smallGroupMap(groups: TeamGroups, w: number, height: number) {
  const h = Math.max(332, height);
  const band = Math.max(104, Math.min(156, h * .22));
  const room = h - band - 24;
  const weight = (g: TeamGroups[number]) => Math.max(3, g.nodes.length);
  const sum = (list: TeamGroups) => list.reduce((s, g) => s + weight(g), 0);
  const total = sum(groups);
  let split = groups.length > 1 ? 1 : 0;
  for (let i = 2; i < groups.length; i++) {
    if (Math.abs(sum(groups.slice(0, i)) - total / 2) < Math.abs(sum(groups.slice(0, split)) - total / 2)) split = i;
  }
  const top = groups.slice(0, split);
  const topH = split ? room * Math.max(.38, Math.min(.62, sum(top) / total)) : 0;
  const center = 12 + topH + band / 2;
  function place(row: TeamGroups, y: number, rowH: number) {
    const totalWeight = sum(row);
    const gap = w > 640 ? 14 : 4;
    const available = w - (row.length + 1) * gap;
    const minimum = Math.min(154, available / row.length * .64);
    let x = gap;
    return row.map(group => {
      const width = minimum + (available - row.length * minimum) * weight(group) / totalWeight;
      const cx = x + width / 2;
      x += width + gap;
      const members = ordered(group);
      const n = Math.max(1, members.length);
      const gridH = rowH - 36;
      const capacity = Math.max(1, Math.floor(width / 92));
      const fit = Math.ceil(n / capacity);
      const showNames = width >= 88 && gridH / fit >= 25;
      const rows = showNames ? fit : Math.max(1, Math.round(Math.sqrt(n * gridH / width)));
      const cols = Math.ceil(n / rows);
      const stepX = Math.min(showNames ? 164 : 56, width / cols);
      const stepY = Math.min(showNames ? 73 : 38, gridH / rows);
      const cy = y + 31 + gridH / 2;
      const people = members.map((node, i) => {
        const line = Math.floor(i / cols);
        const count = Math.min(cols, n - line * cols);
        return {
          node, x: cx + (i % cols - (count - 1) / 2) * stepX,
          y: cy + (line - (rows - 1) / 2) * stepY,
          size: Math.min(26, stepX * .8, stepY * .8),
          nameWidth: showNames ? stepX - 4 : 0, nameHeight: showNames ? stepY - 2 : 0,
        };
      });
      return { group, x: cx, cy, width, y, people };
    });
  }
  return { width: w, height: h, band, center,
    positions: [...place(top, 12, topH), ...place(groups.slice(split), center + band / 2, room - topH)] };
}

// Keep text in screen pixels, including after a resize. Mirror rows around the
// live handoff and spread the biggest groups out between the two halves.
export function teamMapLayout(groups: StudioTopologyLayout['groups'], width: number, height: number) {
  const w = Math.max(280, width);
  // A sixth group shouldn't turn 50 legible names into anonymous dots on a projector.
  // Fall back to the constellation if even one team can't fit its full roster.
  if (groups.length > 0 && groups.length <= 8) {
    const grid = smallGroupMap(groups, w, height);
    if (groups.length < 6 || (w >= 640 && height >= 410 && grid.positions.every(p =>
      p.width >= 100 && p.people.every(n => n.nameWidth >= 84 && n.nameHeight >= 26)))) return grid;
  }
  const capacity = Math.max(2, Math.floor((w - 12) / 98));
  const rows = 2 * Math.max(1, Math.ceil(groups.length / (capacity * 2)));
  const minRow = 74;
  const band = Math.max(98, Math.min(182, height * .22, height - minRow * rows - 24));
  const rowHeight = Math.max(minRow, (height - band - 24) / rows);
  const h = Math.max(height, rows * rowHeight + band + 24);
  const positions = Array.from({ length: rows }, (_, row) => {
    const top = row < rows / 2;
    const first = top ? row * 2 : 2 * (rows - 1 - row) + 1;
    const count = Math.ceil((groups.length - first) / rows);
    const step = (w - 12) / Math.max(1, count);
    return Array.from({ length: count }, (_, col) => {
      const group = groups[col * rows + first];
      const x = 6 + (col + .5) * step;
      const offset = ((x / w - .5) * 2) ** 2 * Math.min(34, rowHeight * .2);
      const y = 12 + (row + .5) * rowHeight + (top ? offset : band - offset);
      // A live status change must not move a person's hit target. Use a
      // golden-angle spiral, with the highest available grade at its centre.
      const members = ordered(group);
      const n = members.length;
      const ry = Math.min(50, Math.sqrt(n) * 10, (rowHeight - 38) / 2);
      const rx = Math.min((step - 20) / 2, Math.sqrt(n) * 15.5);
      const size = Math.min(22, Math.max(8, Math.sqrt(rx * ry / n) * 1.4));
      const people = members.map((node, index) => {
        const theta = index * 2.399963 + first + col * 1.4;
        const r = index === 0 ? 0 : Math.sqrt((index + 1.75) / (n + .75));
        return { node, x: n === 2 ? x + (index ? 10 : -10) : x + r * rx * Math.cos(theta),
          y: y - 14 + (n === 2 ? 0 : r * ry * Math.sin(theta)), size, nameWidth: 0, nameHeight: 0 };
      });
      return { group, x, cy: y - 14, y: y - 6 + ry, width: step - 4, people };
    });
  }).flat();
  return { width: w, height: h, band, center: h / 2, positions };
}
