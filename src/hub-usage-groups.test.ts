import assert from 'node:assert/strict';
import { allUsage, groupUsage, matchingCounts, scopeUsage, usageTree } from './hub-usage-groups';
import { summarizeUsage, visibleUsageRows, type UsageDirectory, type UsageRow } from './hub-usage-model';

const node = (id: string, unit: number): UsageRow => ({
  id, alias: 'same alias', name: '', counts: { input: unit, output: unit, total: unit * 21, cache: unit * 19, turns: 1 },
});
const directory: UsageDirectory = [
  { node_id: 'a', alias: 'same alias', department_id: 'studio' },
  { node_id: 'b', alias: 'same alias', department_id: 'mobile' },
  { node_id: 'zero', alias: 'Zero', department_id: 'mobile' },
  { node_id: 'missing', alias: 'Waiting', department_id: 'mobile' },
  { node_id: 'other', alias: 'Operations', department_id: 'else' },
  { node_id: 'outside', alias: 'Outside', department_id: 'studio', network_id: 'other' },
  { node_id: 'a', alias: 'Wrong', department_id: 'else', network_id: 'other' },
  { node_id: 'none', alias: 'Unassigned', department_id: null },
  { node_id: 'legacy', alias: 'Legacy' },
];
const full = summarizeUsage([node('a', 2), node('b', 8), node('zero', 0), node('gone', 6), node('other', 12)], directory, 'net');
const group = (id: string, parent_id: string | null, ...ids: string[]) =>
  ({ id, name: id, parent_id, sort: 1, members: ids.map(node_id => ({ node_id })) });
const names = { unassigned: 'None', unknown: 'Unknown', direct: 'Direct' };
const teams = [group('red', null, 'a', 'a', 'missing', 'outside'), group('blue', null, 'zero'),
  { ...group('client', 'red', 'b', 'other'), lead: { node_id: 'zero' } }];
const team = usageTree('team', teams, directory, 'net', full.rows, names);
const org = usageTree('org', [group('studio', null), group('mobile', 'studio'), group('else', null)], directory, 'net', full.rows, names);
const trees = { team, org };
const see = (o: string | null, t: string | null) => scopeUsage(full, trees, { org: o, team: t });
assert.equal(scopeUsage(full, trees, allUsage), full);
assert.equal(team.choices.get('group:red')?.count, 4);
assert.equal(org.choices.get('group:studio')?.count, 4);
assert.equal(team.choices.get('group:blue')?.count, 1);
assert.equal(see('unassigned', null).rows[0].id, 'none');
assert.deepEqual(see('unknown', null).rows.map(r => r.id), ['gone', 'legacy']);
assert.equal(see(null, 'unknown').rows[0].id, 'gone');
assert.deepEqual(see('group:studio', 'group:red').rows.map(r => [r.id, r.rank]), [['b', 1], ['a', 2], ['missing', null]]);
assert.deepEqual(see('group:studio', 'group:red').totals, { input: 10, output: 10, total: 210, cache: 190, turns: 2 });
assert.equal(see('group:mobile', 'group:blue').reported, 1);
assert.equal(see('group:mobile', 'group:blue').totals.total, 0);
assert.equal(see('group:else', 'group:blue').rows.length, 0);
assert.equal(see('group:deleted', null).rows.length, 0);
assert.equal(scopeUsage(full, {}, { team: 'group:red', org: null }).rows.length, 0);
assert.equal(matchingCounts(trees, allUsage, 'team'), null);
assert.equal(matchingCounts(trees, { team: 'group:client', org: null }, 'org')?.get('group:studio'), 1);
assert.equal(matchingCounts(trees, { org: 'group:studio', team: 'group:client' }, 'team')?.get('group:red'), 3);
assert.deepEqual([...team.choices.keys()].slice(0, 4), ['group:blue', 'group:red', 'direct:red', 'group:client']);
const children = groupUsage(see('group:studio', null), org, 'group:studio');
assert.deepEqual(children.map(c => [c.name, c.group?.size, c.group?.reported, c.counts?.total]), [
  ['mobile', 3, 2, 168], ['studio · Direct', 1, 1, 42],
]);
const picked = groupUsage(see('group:mobile', 'group:red'), team, 'group:red');
assert.equal(picked[1].counts, null);
assert.equal(visibleUsageRows(picked, '', true)[1].id, 'direct:red');
for (const [axis, tree] of Object.entries(trees)) {
  for (const parent of [null, ...tree.choices.keys()]) {
    const scoped = scopeUsage(full, trees, { ...allUsage, [axis]: parent });
    const groups = groupUsage(scoped, tree, parent);
    assert.equal(groups.reduce((n, g) => n + g.group!.size, 0), scoped.rows.length);
    assert.equal(groups.reduce((n, g) => n + (g.counts?.total ?? 0), 0), scoped.totals.total);
    for (const g of groups) {
      const drilled = scopeUsage(full, trees, { ...allUsage, [axis]: g.id });
      assert.equal(g.group!.size, drilled.rows.length);
      assert.equal(g.group!.reported, drilled.reported);
      assert.deepEqual(g.counts, drilled.reported ? drilled.totals : null);
    }
  }
}
console.log('PASS scoped rankings, hierarchy, overlapping labels, direct members, zeroes, unknowns and drill-down parity');

// #6429: cache-dominant node elevates its team and org to rank #1 in group rollups
const cacheNodes: UsageRow[] = [
  { id: 'n_io', alias: 'IO', name: '', counts: { input: 800, output: 200, cache: 0, total: 1000, turns: 2 } },
  { id: 'n_cache', alias: 'Cache', name: '', counts: { input: 100, output: 50, cache: 10000, total: 10150, turns: 3 } },
];
const cacheDir: UsageDirectory = [
  { node_id: 'n_io', alias: 'IO', department_id: 'dept_io' },
  { node_id: 'n_cache', alias: 'Cache', department_id: 'dept_cache' },
];
const cacheFull = summarizeUsage(cacheNodes, cacheDir, 'net2');
const cacheTeams = [group('team_io', null, 'n_io'), group('team_cache', null, 'n_cache')];
const cacheOrgs = [group('dept_io', null), group('dept_cache', null)];
const cacheTeamTree = usageTree('team', cacheTeams, cacheDir, 'net2', cacheFull.rows, names);
const cacheOrgTree = usageTree('org', cacheOrgs, cacheDir, 'net2', cacheFull.rows, names);
const rankedTeams = groupUsage(cacheFull, cacheTeamTree, null);
const rankedOrgs = groupUsage(cacheFull, cacheOrgTree, null);
assert.deepEqual(rankedTeams.map(r => [r.name, r.counts?.total, r.rank]), [['team_cache', 10150, 1], ['team_io', 1000, 2]]);
assert.deepEqual(rankedOrgs.map(r => [r.name, r.counts?.total, r.rank]), [['dept_cache', 10150, 1], ['dept_io', 1000, 2]]);
console.log('PASS #6429 cache-inclusive team/org rollups and ranking');
