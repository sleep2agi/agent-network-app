import assert from 'node:assert/strict';
import { prefersTeamMap, teamMapFocus, teamMapLayout, teamMapTargets } from './studio-team-map';
import { buildStudioTopology } from './studio-canvas-model';
import { computeStudioMetrics, type StudioMember } from './studio-model';
import type { OrgLiveFlowEvent } from './org-live-flow';

const sizes = [1, 48, 34, ...Array(13).fill(5), ...Array(17).fill(4)];
const departments = sizes.map((_, i) => ({
  id: 'g' + i, name: 'Team ' + i, leader_user_id: null, sort: i,
  parent_id: i === 2 ? 'g1' : i ? 'g0' : null,
}));
const orgData = { departments, members: [] };
const members: StudioMember[] = sizes.flatMap((size, i) => Array.from({ length: size }, (_, j) => ({
  nodeId: i + '-' + j, displayName: 'Employee ' + i + '/' + j, alias: 'user-' + i + '-' + j,
  isCommander: !i, departmentId: 'g' + i, grade: j ? 'D1' : 'D3',
  runtime: null, model: null, status: i === 1 && j === 2 ? 'working' as const : 'online' as const, progressPct: 0,
})));
const layout = buildStudioTopology({ members, orgData, requirements: [], selectedOrgId: 'g0', metrics: computeStudioMetrics(members, []),
  liveFlowEvents: [], liveFlowEdges: [], defaultGroupName: 'Other', deferRouting: true });
const { groups } = layout;
assert.equal(groups.length, 32);
assert.equal(layout.allNodes.length, 216);
const targets = teamMapTargets(orgData, 'g0', groups);
assert.equal(targets.size, 32);
assert.equal(targets.get('g2'), 'g2');
assert.deepEqual([...teamMapTargets(orgData, 'g1', groups)], [['g2', 'g2']]);
assert.equal(teamMapTargets(null, 'g0', groups).size, 0);
assert.equal(teamMapTargets(orgData, 'g0', [{ ...groups[1], id: 'g1' }]).size, 0);

for (const [w, h] of [[1304, 786], [908, 570], [847, 434], [636, 566], [324, 418]]) {
  const { positions, height } = teamMapLayout(groups, w, h);
  if (w >= 636) assert.equal(height, h);
  const nodes = positions.flatMap(p => p.people);
  assert.equal(new Set(nodes.map(v => v.node.nodeId).concat(layout.hub!.node.nodeId)).size, members.length);
  for (const p of positions) {
    assert.ok(p.x >= p.width / 2 && p.x + p.width / 2 <= w && p.y + 28 <= height);
    for (const a of p.people) {
      assert.ok(a.y > 0 && a.y < p.y && a.size >= 8);
      for (const b of p.people) {
        if (a === b) continue;
        assert.ok(Math.max(Math.abs(a.x - b.x), Math.abs(a.y - b.y)) > b.size / 2, `occluded ${w}/${a.node.nodeId} with ${b.node.nodeId}`);
      }
    }
  }
  const reversed = groups.map(g => ({ ...g, nodes: [...g.nodes].reverse().map(n => ({ ...n, isWorkingLive: !n.isWorkingLive })) }));
  assert.deepEqual(teamMapLayout(reversed, w, h).positions.map(p => p.people.map(v => v.node.nodeId)),
    positions.map(p => p.people.map(v => v.node.nodeId)));
}

// A 59-person department used to open with 43 people beyond the viewport.
// Test an uneven staff distribution and all-in-one team as well as narrow screens.
const sample = layout.allNodes.filter(n => n !== layout.hub?.node).slice(0, 58);
// Seven uneven groups and a commander. Keep all 48 labels clear of the handoff.
const seven = [0, 8, 16, 17, 25, 33, 41].map((start, i, starts) => ({
  ...groups[i], nodes: sample.slice(start, starts[i + 1] ?? 48),
}));
assert(teamMapLayout(seven, 330, 360).positions.every(p => p.people.every(n => !n.nameWidth)));
const few = [0, 34, 46, 53].map((start, i, starts) => ({
  ...groups[i], nodes: sample.slice(start, starts[i + 1]),
}));
const department = { groups: few, allNodes: [...sample, layout.hub!.node] };
const empty = { source: 'external' as const, adapterId: 'example', groups: [], members: [], pages: [] };
assert(prefersTeamMap(false, department));
assert(prefersTeamMap(false, department, empty));
assert(!prefersTeamMap(true, department));
assert(!prefersTeamMap(false, { ...department, allNodes: sample.slice(0, 12) }));
assert(!prefersTeamMap(false, department, { ...empty, hasTeamFeed: true }));
assert(!prefersTeamMap(false, department, { ...empty, liveNow: { displayScreenIds: ['line'] } }));

for (const set of [seven, few, [{ ...groups[0], nodes: sample }]]) {
  const sizes = set === seven ? [[1392, 771], [791, 591]] : [[1392, 710], [980, 520], [680, 410], [330, 360]];
  for (const [w, h] of sizes) {
    const { positions, height, center, band } = teamMapLayout(set, w, h);
    assert.equal(height, h);
    const people = positions.flatMap(p => p.people);
    assert.equal(new Set(people.map(p => p.node.nodeId)).size, set === seven ? 48 : 58);
    const rects = people.map(p => {
      const halfW = (p.nameWidth || p.size) / 2, halfH = (p.nameHeight || p.size) / 2;
      assert(p.x - halfW >= 0 && p.x + halfW <= w && p.y - halfH >= 0 && p.y + halfH <= h);
      assert(Math.abs(p.y - center) >= band / 2 + halfH);
      if (set === seven || w >= 980) assert(p.nameWidth >= 84, 'desktop labels fit at 100%');
      return { x: p.x, y: p.y, halfW, halfH };
    });
    for (const a of rects) for (const b of rects) if (a !== b) {
      assert(Math.abs(a.x - b.x) >= a.halfW + b.halfW || Math.abs(a.y - b.y) >= a.halfH + b.halfH);
    }
  }
}

const event: OrgLiveFlowEvent = {
  task_id: '1', from_name: 'one', from_node_id: '1-1', to_name: 'two', to_node_id: '2-1',
  status: 'delivered', created_at: '2026-12-21T01:00:00Z', completed_at: null, message_preview: 'Review', reply_preview: '', deliverables: [],
};
const returned = { ...event, status: 'replied', completed_at: '2026-12-21T02:00:00Z', reply_preview: 'Done' };
const inbound = { ...returned, from_node_id: 'external', from_name: members[2].displayName };
assert.equal(teamMapFocus(layout, [inbound]).handoff, undefined);
assert.equal(teamMapFocus(layout, [event]).from?.nodeId, '1-1');
assert.equal(teamMapFocus(layout, [returned]).from?.nodeId, '2-1');
assert.equal(teamMapFocus(layout, [event], '1-2').handoff, undefined);
assert.equal(teamMapFocus(layout, []).focus?.nodeId, '1-2');
console.log('PASS studio team map, organization boundaries, first-view hit targets and directional handoffs');
