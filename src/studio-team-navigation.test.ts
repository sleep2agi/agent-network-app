import assert from 'node:assert/strict';
import { studioOrganization } from './studio-organization';
import { filterStudioOrgOptions, buildStudioOrgOptions, createDefaultStudioExternalAdapters, createHttpStudioAdapter } from './studio-model';
import { findStudioTeams, studioTeamLinks, studioMapNames, studioRoleLines } from './studio-team-navigation';
import type { StudioCanvasGroup } from './studio-canvas-model';
import type { OrgData } from './org-model';

const org: OrgData = {
  members: [],
  departments: [
    ['div', 'Factory', null],
    ['plant', 'MES系统团队', 'div'],
    ['line', 'Line', 'plant'],
    ['qa', 'QA', 'plant'],
    ['other', 'QA', 'div'],
  ].map(([id, name, parent_id], sort) => ({ id: id!, name: name!, parent_id, sort, member_count: 0, leader_user_id: null })),
};
const adapters = createDefaultStudioExternalAdapters({ serverUrl: 'https://hub.example.org', token: 'test' });
const opts = buildStudioOrgOptions(org, { allLabel: 'All', externalAdapters: adapters });
assert.deepEqual(opts.filter(o => o.hasExternalAdapter).map(t => t.id), ['plant']);
assert.deepEqual(findStudioTeams(opts, ' mes ', 'div').map(t => t.id), ['plant']);
assert.equal(findStudioTeams(opts, 'MES', 'plant').length, 0);
assert.equal(findStudioTeams(opts, '  ', 'line').length, 0);
assert.equal(findStudioTeams(opts, 'QA', 'plant').length, 2);
// A product caption must resolve the visible department, including in the switcher.
const paired: OrgData = { ...org, departments: org.departments.map((d, i) =>
  ({ ...d, name: ['TMAI', 'TMWork', '开发组', '测试组', 'TMAI网关团队'][i] })) };
const pairedOptions = buildStudioOrgOptions(paired, { allLabel: 'All' });
for (const query of ['大模型网关', 'TMAI网关团队']) {
  assert.deepEqual(findStudioTeams(pairedOptions, query, 'div').map(t => t.id), ['other']);
  assert.deepEqual(filterStudioOrgOptions(pairedOptions, query).map(t => t.id), ['other']);
}
assert.equal(pairedOptions.find(t => t.id === 'other')?.pathLabel, 'TMAI / TMAI网关团队');
assert.deepEqual(studioTeamLinks(paired, 'plant', []).quickPeers.map(t => t.name), ['TMWork', '大模型网关']);
const more = { ...paired, departments: [...paired.departments, { ...paired.departments[4], id: 'infra', name: '基建' }] };
const back = studioTeamLinks(more, 'other', []);
assert.deepEqual(back.quickPeers.map(t => t.id), ['plant', 'other']);
assert.deepEqual(back.peers.map(t => t.id), ['infra']);
assert.deepEqual(studioTeamLinks(more, 'infra', []).quickPeers, []);
assert.equal(findStudioTeams([{ ...pairedOptions[1], id: 'also', name: '新大模型网关' }, ...pairedOptions],
  '大模型网关', 'plant')[0].id, 'other');
const tree = studioOrganization(paired, [], 'Other');
assert.equal(tree.teams.get('other')?.name, '大模型网关');
assert.deepEqual(tree.teams.get('div')?.children.map(t => t.id), ['plant', 'other']);
const changed = (id: string, name: string) => ({ ...paired, departments: paired.departments.map(d => d.id === id ? { ...d, name } : d) });
for (const separate of [changed('div', 'Factory'), changed('plant', 'TMWork云'), {
  ...paired, departments: [...paired.departments, { ...paired.departments[4], id: 'duplicate' }],
}]) {
  assert(!buildStudioOrgOptions(separate, { allLabel: 'All' }).some(t => t.displayAlias));
  assert.equal(studioTeamLinks(separate, 'plant', []).quickPeers.length, 0);
}
const custom = createHttpStudioAdapter({ id: 'scoped', baseUrl: 'https://hub.example.org', matchPattern: /Factory/ });
assert(custom.matchDepartment(opts.find(t => t.id === 'qa')!));

const group = (id: string, name: string, ...ids: (string | null)[]) =>
  ({ id, name, nodes: ids.map(departmentId => ({ member: { departmentId } })) } as StudioCanvasGroup);
const links = studioTeamLinks(org, 'plant', [
  group('a', 'Line', 'line'), group('b', 'QA', null), group('c', 'QA', 'other'),
  group('d', 'Line', 'line', 'qa'), group('e', 'Unknown', null),
]);
assert.deepEqual([...links.groupTargets], [['a', 'line'], ['b', 'qa']]);
assert.equal(links.parent?.id, 'div');
assert.deepEqual(studioTeamLinks(org, 'line', []).peers.map(t => t.id), ['line', 'qa']);
assert.equal(studioTeamLinks(null, 'plant', []).groupTargets.size, 0);
const labels = (...names: string[]) => [...studioMapNames(names.map((displayName, i) => ({ nodeId: String(i), displayName }))).values()];
assert.deepEqual(labels('MES-工单', 'MES-看板'), ['工单', '看板']);
assert.deepEqual(labels('MES-工单', 'QA-工单'), []);
assert.deepEqual(labels('MES-看板', 'MES-看板'), []);
assert.equal(studioRoleLines('工单追踪前端'), '工单追踪\n前端');
assert.equal(studioRoleLines('数据模型工程师'), '数据模型\n工程师');
assert.equal(studioRoleLines('QA-1'), 'QA-1');
console.log('PASS team entry, scoped adapters, peer navigation and unambiguous labels');
