import assert from 'node:assert/strict';
import type { MyMessage } from './chat-my-tasks';
import type { ObservedExecution } from './execution-counts';
import { idleNode, idleReturns, returnPage } from './idle-queue-return';
import type { TaskQueueReceipt } from './task-queue-receipt';

const now = Date.UTC(2026, 11, 20, 3);
const at = (n: number) => new Date(now + 1000 * n).toISOString();
const q: TaskQueueReceipt = {
  version: 1, phase: 'not_started', reason: 'timeout', guarded: true,
  receipt_id: '12459f11-cda0-4dab-9d1a-cd03a63eff00', actions: ['retry'],
  queued_at: at(-1810), deadline_at: at(-10), reported_at: at(-10),
};
const scope = { alias: 'Codex', network: 'net', nodeId: 'node', currentUsername: 'tester', currentUserId: 'me' };
const s = { alias: 'Codex', network_id: 'net', node_id: 'node', status: 'idle' };
const row: MyMessage = { task_id: 'task', content: '整理本周反馈', network_id: 'net', to_name: 'Codex',
  to_node_id: 'node', from_name: 'tester', from_user_id: 'me', status: 'failed', queue: q,
  expires_at: '2026-12-20 03:05:00' };
const sample = idleNode([s], scope.network, 'Codex', now)!;
const page = returnPage([row], now)!;
const counts: ObservedExecution = { version: 1, network_id: 'net', target: 'Codex', partial: false, restricted: false,
  observedAt: now, executing: 0, queued: 0, waiting: 0, nodes: [] };
const read = (edit: Partial<MyMessage> = {}, counter: ObservedExecution | null = counts) =>
  idleReturns([{ ...row, ...edit }], scope, sample, page, counter, now);
assert.deepEqual(read(), [{ taskId: 'task', receipt: q.receipt_id, until: now + 45000 }]);
assert.deepEqual(read({}, null), read());
assert.deepEqual(idleNode([{ ...s, network_id: 'other' }, s], 'net', 'Codex', now), sample);
for (const sessions of [[], [s, s], [{ ...s, status: 'working' }], [{ ...s, status: 'offline' }],
  [{ ...s, node_id: undefined }], [{ ...s, network_id: undefined }], [{ ...s, alias: 'other' }],
  [{ ...s, degraded: [{ layer: 'runtime', label: 'runtime', reason: 'down' }] }]]) {
  assert.equal(idleNode(sessions, 'net', 'Codex', now), null);
}
for (const patch of [{ from_name: 'peer' }, { from_user_id: 'other' }, { from_node_id: 'peer' },
  { network_id: 'elsewhere' }, { to_node_id: 'other' }, { to_node_id: null }, { to_name: 'another' },
  { _localId: 'tmp' }, { _proactive: true }, { meta_json: '{"recalled":true}' }, { task_id: 'old' },
  { content: '' }, { consumed_at: at(-2) }, { runtime_submitted_at: at(-2) }, { thread_id: 'thread' },
  { expires_at: undefined }, { expires_at: at(-1) }, { expires_at: 'bad' }, { expires_at: at(1) },
  { status: 'cancelled' }, { status: 'replied' }, { queue: null }]) {
  assert.deepEqual(read(patch), []);
}
for (const change of [{ guarded: undefined }, { receipt_id: 'bad' }, { receipt_id: q.receipt_id!.slice(0,-1) + '1' },
  { outcome: 'transferred' }, { outcome: 'requeued' }, { actions: [] }, { actions: ['transfer'] }, { phase: 'waiting' }] as Partial<TaskQueueReceipt>[]) {
  assert.deepEqual(read({ queue: { ...q, ...change } }), []);
}
for (const change of [{ executing: 1 }, { queued: 1 }, { waiting: 1 }, { partial: true }, { network_id: 'other' }, { target: 'other' }]) {
  assert.deepEqual(read({}, { ...counts, ...change }), []);
}
assert.equal(returnPage([], now), null);
assert.equal(returnPage([{ ...row, status: 'replied' }], now), null);
assert.deepEqual(idleReturns([row], scope, sample, page, counts, now + 45000), []);
assert.deepEqual(idleReturns([row], { ...scope, nodeId: 'other' }, sample, page, counts, now), []);
assert.deepEqual(idleReturns([row], { ...scope, currentUsername: '我' }, sample, page, counts, now), []);
assert.equal(read({ expires_at: at(4) })[0].until, now + 3000);
console.log('Idle queue return: exact scope, sender, no work, live receipt, expiry and dismissal prerequisites passed');
