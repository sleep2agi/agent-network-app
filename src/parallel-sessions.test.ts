import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import type { NodeConfigRead } from './api';
import { sessionBusy, sessionLimits, visibleSlots, sessionOccupancy, confirmationStillCurrent, currentSetting, readCapacity, sessionBlock, sessionResult, taskRef, type SessionRequest } from './parallel-sessions';

const off = { version: 1, primary_slot: 1, enabled: false, max_slots: 1, waiting: 0, slots: [], can_manage: true, supervised: true };
const three = { ...off, enabled: true, max_slots: 3, slots: [{ slot: 1, phase: 'running' }, { slot: 3, phase: 'repairing' }] };
const node: NodeConfigRead = {
  node_id: 'agent-a', model: null, config_revision: 7, config_update_capable: true, multi_session: readCapacity(off),
};
const request: SessionRequest = { base: 7, at: 100, id: 'A', draft: { enabled: true, maxWriteWorkers: 3 } };
const confirmed: NodeConfigRead = { ...node, config_revision: 8,
  last_update: { update_id: 'A', status: 'applied', terminal: true }, multi_session: readCapacity(three) };

assert.equal(sessionBlock(node), null);
assert.equal(confirmationStillCurrent(node, 7), true);
assert.equal(confirmationStillCurrent(node, 6), false);
assert.equal(confirmationStillCurrent(confirmed, 8), false); // busy beats a stale receipt
assert.equal(sessionOccupancy(readCapacity({ ...three, waiting: 1 })!), 'parallel.on');
assert.equal(sessionOccupancy(readCapacity({ ...three, waiting: 1, slots: [...three.slots, { slot: 2, phase: 'running' }] })!), 'parallel.full');
assert.deepEqual(currentSetting(node), { enabled: false, maxWriteWorkers: 2 });
assert.equal(currentSetting({ ...node, flags: { experimentalMultiSession: { enabled: false, maxWriteWorkers: 4 } } }).maxWriteWorkers, 4);
for (const max_slots of [2, 3, 4]) {
  assert.equal(readCapacity({ ...off, max_slots, enabled: true })?.max_slots, max_slots);
}
for (const malformed of [null, {}, { ...off, enabled: true }, { ...off, version: 2 }, { ...off, primary_slot: 2 },
  { ...three, max_slots: 5 }, { ...three, max_slots: 2 }, { ...three, waiting: -1 }, { ...three, blocked: 'workspace' },
  { ...three, slots: [three.slots[0], three.slots[0]] }, { ...three, slots: [{ slot: 2, phase: 'bogus' }] }]) {
  assert.equal(readCapacity(malformed), undefined);
}
for (const [overrides, reason] of [
  [{ can_manage: false }, 'admin'], [{ supervised: false }, 'supervisor'], [{ blocked: 'runtime' }, 'runtime'],
  [{ blocked: 'workspace' }, 'workspace'], [{ enabled: true, max_slots: 2, waiting: 1 }, 'busy'],
] as const) assert.equal(sessionBlock({ ...node, multi_session: readCapacity({ ...off, ...overrides }) }), reason);
assert.equal(sessionBlock(confirmed), 'busy');
assert.deepEqual(sessionLimits(confirmed.multi_session), [2, 3, 4]);
const live = { ...three, live_resize_max: 8, waiting: 1, slots: [...three.slots, { slot: 2, phase: 'running' }] };
const working: NodeConfigRead = { ...confirmed, multi_session: readCapacity(live) };
assert.equal(sessionBusy(working.multi_session), true);
assert.equal(sessionBlock(working), null);
assert.equal(confirmationStillCurrent(working, 8), true);
assert.deepEqual(sessionLimits(working.multi_session), [2, 3, 4, 5, 6, 7, 8]);
assert.equal(sessionBlock({ ...working, last_update: { status: 'pending', terminal: false } }), 'pending');
for (const max_slots of [2, 3, 4, 5, 6, 7, 8]) assert.equal(readCapacity({ ...live, max_slots })?.max_slots, max_slots);
for (const max_slots of [0, 1, 2.5, 9, '8']) assert.equal(readCapacity({ ...live, max_slots }), undefined);
for (const live_resize_max of [undefined, null, 4, 9, '8', true]) {
  assert.equal(readCapacity({ ...live, live_resize_max, max_slots: 8 }), undefined);
  assert.equal(sessionBlock({ ...node, multi_session: readCapacity({ ...live, live_resize_max }) }), 'busy');
}
assert.equal(readCapacity({ ...live, slots: [{ slot: 9, phase: 'running' }] }), undefined);
assert.equal(readCapacity({ ...live, slots: [live.slots[0], live.slots[0]] }), undefined);
const down = readCapacity({ ...live, max_slots: 2, slots: [...live.slots, { slot: 8, phase: 'running' }] })!;
assert.equal(sessionOccupancy(down), 'parallel.draining');
assert.deepEqual(visibleSlots(down), [1, 2, 3, 8]);
assert.equal(sessionResult({ ...confirmed, multi_session: down },
  { ...request, draft: { enabled: true, maxWriteWorkers: 2 } }, 800), 'applied');
assert.deepEqual(currentSetting({ ...node, flags: { experimentalMultiSession: { maxWriteWorkers: 8 } } }),
  { enabled: false, maxWriteWorkers: 2 });
assert.equal(sessionBlock({ ...node, multi_session: readCapacity({ ...live, can_manage: false }) }), 'admin');
assert.equal(sessionBlock({ ...node, multi_session: readCapacity({ ...live, supervised: false }) }), 'supervisor');
assert.equal(sessionBlock({ ...node, multi_session: undefined }), 'upgrade');
assert.equal(sessionResult(node, request, 1000), 'pending');
assert.equal(sessionResult(node, request, 91000), 'unconfirmed');
assert.equal(sessionResult({ ...node, last_update: { update_id: 'A', status: 'timeout', terminal: true } }, request, 800), 'rejected');
assert.equal(sessionResult({ ...confirmed, multi_session: readCapacity(off) }, request, 800), 'changed');
assert.equal(sessionResult({ ...confirmed, last_update: { update_id: 'B', status: 'applied' } }, request, 800), 'changed');
assert.equal(sessionResult(confirmed, request, 800), 'applied');
assert.equal(sessionResult(confirmed, { ...request, id: undefined }, 800), 'applied');
assert.equal(sessionResult({ ...confirmed, multi_session: undefined }, request, 800), 'changed');
for (const id of ['task-123', '任务-甲']) assert.equal(taskRef(id), createHash('sha256').update(id).digest('hex').slice(0, 16));
const untrusted = readCapacity({ ...three, slots: [{ slot: 1, phase: 'verifying', task_ref: 'not a task', prompt: 'private' }] });
assert.ok(untrusted && !JSON.stringify(untrusted).includes('private'));
assert.equal(untrusted.slots[0].task_ref, undefined);
console.log('PASS parallel task controls, capacity, role, task lookup, config receipt and legacy fallback');
