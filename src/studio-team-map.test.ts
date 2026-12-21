import assert from 'node:assert/strict';
import { teamMapFocus, teamMapLayout, teamMapTargets } from './studio-team-map';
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
