import assert from 'node:assert/strict';
import type { Requirement } from './requirements-model';
import { attentionGroups, firstOpenStep } from './task-attention';

const row = (id: string, extra: Partial<Requirement> = {}): Requirement => ({
  id, name: 'Example', column: 'doing', due: '2026-02-01', priority: 'normal', createdAt: '',
  owner: null, assignee: '', tags: ['待tester'], ...extra,
});
const groups = (rows: Requirement[], user = 'tester', me: string | null = 'u') =>
  attentionGroups(rows, user, me, { today: '2026-02-02' });
const ids = (rows: Requirement[]) => rows.map(it => it.id);

const cards = [
  row('late', { tags: ['待tester2'], agentOwner: { kind: 'node', id: 'u' } }),
  row('today', { due: '2026-02-02', assignee: 'legacy' }),
  row('own', { owner: { kind: 'user', id: 'u' } }),
  row('p0', { priority: 'high' }),
  row('archived', { archived: true }), row('done', { column: 'done' }), row('abandoned', { column: 'abandoned' }),
];
const order = ids(cards);
const result = groups(cards);
assert.deepEqual(ids(result.waiting), ['own', 'p0', 'today']);
assert.deepEqual(ids(result.overdue), ['own', 'p0', 'late']);
assert.deepEqual(ids(result.unassigned), ['p0']);
assert.deepEqual(ids(cards), order);
assert.deepEqual(groups(cards, 'tester', null).waiting, []);
assert.deepEqual(groups(cards, ' ').waiting, []);
assert.deepEqual(groups([row('old', { owner: undefined })]).unassigned, []);
assert.deepEqual(groups([row('empty', { assignee: ' ', agentOwner: null, tags: undefined })]).waiting, []);
assert.equal(firstOpenStep(row('summary')), undefined);
assert.equal(firstOpenStep(row('steps', { checklist: [
  { id: 'done', text: 'Old', done: true }, { id: 'blank', text: ' ', done: false },
  { id: 'todo', text: ' Next\n step  ', done: false }, { id: 'last', text: 'Other', done: false },
] })), 'Next step');
console.log('task attention OK');
