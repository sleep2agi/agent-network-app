import type { StudioTopologyLayout } from './studio-canvas-model';
import { buildStudioHandoffFeed } from './studio-hud-board-model';
import { collectDepartmentSubtreeIds, parseStudioGradeRank } from './studio-model';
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

// Keep text in screen pixels, including after a resize. Mirror rows around the
// live handoff and spread the biggest groups out between the two halves.
export function teamMapLayout(groups: StudioTopologyLayout['groups'], width: number, height: number) {
  const w = Math.max(280, width);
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
      const members = [...group.nodes].sort((a, b) =>
        parseStudioGradeRank(b.member.grade) - parseStudioGradeRank(a.member.grade) || a.nodeId.localeCompare(b.nodeId));
      const n = members.length;
      const ry = Math.min(50, Math.sqrt(n) * 10, (rowHeight - 38) / 2);
      const rx = Math.min((step - 20) / 2, Math.sqrt(n) * 15.5);
      const size = Math.min(22, Math.max(8, Math.sqrt(rx * ry / n) * 1.4));
      const people = members.map((node, index) => {
        const theta = index * 2.399963 + first + col * 1.4;
        const r = index === 0 ? 0 : Math.sqrt((index + 1.75) / (n + .75));
        return { node, x: n === 2 ? x + (index ? 10 : -10) : x + r * rx * Math.cos(theta),
          y: y - 14 + (n === 2 ? 0 : r * ry * Math.sin(theta)), size };
      });
      return { group, x, cy: y - 14, y: y - 6 + ry, width: step - 4, people };
    });
  }).flat();
  return { width: w, height: h, band, positions };
}
