import assert from 'node:assert/strict';
import { idleRecipients, queueDisplay, readQueueReceipt, type TaskQueueReceipt } from './task-queue-receipt';
import { resolveChatWaitingState } from './chat-waiting-stage';
import { parseTaskStageEvent } from './reply-wake';

const base = Date.UTC(2026, 11, 19, 12);
const stamp = (n: number) => new Date(base + n * 60000).toISOString();
const receipt: TaskQueueReceipt = {
  version: 1, phase: 'delayed', queued_at: stamp(0), reported_at: stamp(3), deadline_at: stamp(30),
  waiting_ahead: 2, next_update_at: stamp(10), guarded: true, receipt_id: '12459f11-cda0-4dab-9d1a-cd03a63eff00',
};
const task = { status: 'running', started_at: stamp(0), queue: receipt, stage: 'starting' as const };
assert.equal(readQueueReceipt(task), receipt);
assert.equal(resolveChatWaitingState({ task, nowMs: base + 240000 })?.stage, 'queued');
assert.equal(resolveChatWaitingState({ task, nowMs: base + 240000 })?.showSlowHint, false);
assert.equal(resolveChatWaitingState({ task, nowMs: base + 1800000 })?.stage, 'awaiting');
assert.equal(queueDisplay(receipt, base + 240000).minutes, 4);
assert.equal(queueDisplay(receipt, base + 240000).time, 'next');
assert.equal(queueDisplay(receipt, base + 240000).cancellation, receipt.receipt_id);
assert.equal(queueDisplay(receipt, base + 600000).time, 'deadline');
assert.equal(queueDisplay(receipt, base + 1800000).cancellation, undefined);
assert.equal(queueDisplay(receipt, base + 1800000).removed, false);
assert.equal(queueDisplay({ ...receipt, phase: 'not_started' }, base).cancellation, undefined);
assert.equal(queueDisplay({ ...receipt, guarded: undefined }, base).cancellation, undefined);
assert.equal(queueDisplay({ ...receipt, receipt_id: 'invalid' }, base).cancellation, undefined);
for (const extra of [
  { status: 'replied' }, { status: 'failed' }, { status: 'cancelled' }, { status: 'expired' },
  { runtime_submitted_at: stamp(1) }, { consumed_at: stamp(1) }, { turn_id: 'a' }, { thread_id: 'b' },
  { stage: 'responding' }, { stage: 'tool' }, { result: 'ok' }, { reply: 'ok' }, { late: true },
  { queue: { ...receipt, waiting_ahead: -1 } }, { queue: { ...receipt, deadline_at: stamp(-1) } },
]) assert.equal(readQueueReceipt({ ...task, ...extra }), undefined);
assert.equal(readQueueReceipt({ ...task, status: 'failed', result: 'test',
  queue: { ...receipt, phase: 'not_started' } })?.phase, 'not_started');
const early: TaskQueueReceipt = { ...receipt, phase: 'attention', actions: ['transfer'] };
assert.equal(queueDisplay(early, base + 600000).waitingTransfer, receipt.receipt_id);
assert.equal(queueDisplay(early, base + 600000).replacement, undefined);
assert.equal(queueDisplay(early, base + 1800000).waitingTransfer, undefined);
for (const extra of [{ phase: 'delayed' }, { phase: 'not_started' }, { guarded: false }, { outcome: 'transferred' },
  { actions: ['retry', 'transfer'] }, { actions: 'transfer' }, { actions: undefined }, { receipt_id: 'wrong' }]) {
  assert.equal(queueDisplay({ ...early, ...extra } as TaskQueueReceipt, base + 600000).waitingTransfer, undefined);
}
const held: TaskQueueReceipt = { ...receipt, phase: 'not_started', actions: ['retry', 'transfer'] };
assert.equal(queueDisplay(held, base).replacement, receipt.receipt_id);
for (const extra of [{ outcome: 'transferred' }, { outcome: 'requeued' }, { guarded: false }, { actions: undefined },
  { actions: 'retry' }, { phase: 'attention' }, { receipt_id: 'bogus' }]) {
  assert.equal(queueDisplay({ ...held, ...extra } as TaskQueueReceipt, base).replacement, undefined);
}
const self = { alias: 'self', network_id: 'one', node_id: 'old', status: 'idle' };
const other = { ...self, alias: 'another', node_id: 'two' };
assert.deepEqual(idleRecipients([self, other, other, { ...other, status: 'busy', node_id: 'bad' },
  { ...other, network_id: 'wrong', node_id: 'wrong' }, { ...other, node_id: null },
  { ...other, node_id: 'old' }, { ...self, node_id: 'new' }], 'one', self), [{ alias: other.alias, node_id: 'two' }]);
const event = { type: 'task_stage', task_id: 'q1', to: 'demo', status: 'running' };
assert.equal(parseTaskStageEvent(event)?.queueChanged, undefined);
const stage = parseTaskStageEvent({ ...event, queue: { ...receipt, ticket: 'never-render' } });
assert.equal(stage?.queueChanged, true);
assert.ok(!JSON.stringify(stage).includes('never-render'));
assert.ok(!JSON.stringify(stage).includes(receipt.receipt_id!));
console.log('PASS queue deadline, real evidence, legacy fallback and scoped read wake');
