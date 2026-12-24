import assert from 'node:assert/strict';
import { studioDirectoryLayout, studioOrganization, teamPath } from './studio-organization';
import type { Department } from './org-model';
import type { StudioMember } from './studio-model';

const dept = (id: string, parent_id: string | null = null, sort = 0): Department =>
  ({ id, name: id, parent_id, sort, member_count: 999, leader_user_id: null });
const member = (nodeId: string, departmentId: string | null, grade?: string): StudioMember => ({
  nodeId, departmentId, grade, alias: nodeId, displayName: nodeId, runtime: null, model: null,
  status: nodeId === 'w' ? 'working' : nodeId === 'x' ? 'offline' : 'online', progressPct: 0,
});
const org = { departments: [dept('line', 'mes'), dept('mes', 'main'), dept('a', null, 4), dept('main')], members: [] };
const group = studioOrganization(org, [
  member('w', 'line', 'D1'), member('x', 'line', 'D3'), member('w', 'a'), member('y', 'mes'),
  member('z', 'not-visible'), ...Array.from({ length: 505 }, (_, i) => member('other-' + i, null)),
], 'Other');
assert.deepEqual(group.roots.map(t => [t.name, t.people.length]), [['main', 3], ['a', 0], ['Other', 506]]);
assert.equal(group.placements.size, 509);
assert.equal(group.roots[0].working, 1);
assert.equal(group.roots[0].online, 2);
const unknown = studioOrganization(org, [{ ...member('unknown', 'main'), status: 'idle' }], 'Other');
assert.equal(unknown.roots[0].people.length, 1);
assert.equal(unknown.roots[0].online, 0);
assert.equal(group.teams.get('mes')?.direct.length, 1);
assert.deepEqual(teamPath(group.placements.get('w')!).map(t => t.id), ['main', 'mes', 'line']);
assert.deepEqual(group.teams.get('line')!.people.map(m => m.nodeId), ['x', 'w']);
assert.equal(group.teams.get('line')!.people[1].isCommander, undefined);
assert.equal(group.placements.get('z'), group.other);
assert.deepEqual(studioOrganization(null, [], 'Other').roots, []);
const cycle = studioOrganization({ departments: [dept('a', 'b'), dept('b', 'a'), dept('lost', 'missing')], members: [] },
  [member('w', 'a'), member('x', 'b')], 'Other');
assert.equal(cycle.roots.reduce((n, t) => n + t.people.length, 0), 2);
assert.equal(cycle.roots.length, 2);
console.log('PASS organization, actual roster, grades, private and ungrouped, cycles');

for (const width of [320, 389, 699, 700, 804, 919, 920, 1024, 1200, 1392, 1920, 2480]) {
  for (const mixed of [true, false]) {
    const r = studioDirectoryLayout(width, mixed);
    assert.equal(r.rail + r.inset * 2 + r.mainWidth, width);
    assert.equal(r.branchesWidth + (r.rosterWidth ? r.rosterWidth + 24 : 0), r.mainWidth);
    assert(r.gridCols * r.gridWidth + (r.gridCols - 1) * 10 <= r.mainWidth);
    if (!mixed || width < 1100) assert.equal(r.rosterWidth, 0);
    if (width >= 1200 && mixed) assert(r.rosterWidth >= 238 && r.branchesWidth >= 560);
    if (width <= 804) assert.equal(r.rail, 0);
  }
}
