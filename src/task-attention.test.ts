import assert from 'node:assert/strict';
import type { Requirement } from './requirements-model';
import { attentionComment, attentionGroups, firstOpenStep, recentReplies } from './task-attention';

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
const event = { type: 'comment', field: null, actor: null, actorName: null, at: '2026-02-02T11:00:00Z', summary: '**Ready**\n  for review' };
assert.equal(attentionComment(row('reply', { lastEvent: event, updatedAt: '2026-02-02T10:30:00Z' })), 'Ready for review');
assert.equal(attentionComment(row('stale', { lastEvent: event, updatedAt: '2026-02-02T11:10:00Z' })), undefined);
assert.equal(attentionComment(row('edited', { lastEvent: { ...event, type: 'changed' } })), undefined);
assert.equal(attentionComment(row('empty', { lastEvent: { ...event, summary: ' ' } })), undefined);
assert.equal(attentionComment(undefined), undefined);
const reply = (id: string, text: string) => ({ id, kind: 'comment', requirement_id: 'a', at: event.at, new: { text } });
assert.deepEqual(recentReplies({ events: [
  { ...reply('8', 'tag'), kind: 'changed', field: 'tags' }, { ...reply('7', 'private'), requirement_id: 'b' },
  reply('6', ''), reply('5', '**Confirmed**'), reply('4', 'Needs\n review'), reply('2', 'Old'),
] }, 'a').map(it => it.text), ['Confirmed', 'Needs review']);
assert.deepEqual(recentReplies(undefined, 'a'), []);
console.log('task attention OK');
