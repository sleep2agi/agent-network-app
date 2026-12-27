import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import type { NodeConfigRead } from './api';
import { chatCapacity, sessionBusy, sessionLimits, visibleSlots, parallelMessage, parallelTarget, primaryBody, sessionOccupancy, confirmationStillCurrent, currentSetting,
  parallelAttachmentChoice, readCapacity, sessionBlock, sessionResult, sessionSlots, settingsSlots, taskRef, type SessionRequest } from './parallel-sessions';

const off = { version: 1, primary_slot: 1, enabled: false, max_slots: 1, waiting: 0, slots: [], can_manage: true, supervised: true };
const three = { ...off, enabled: true, max_slots: 3, slots: [{ slot: 1, phase: 'running' }, { slot: 3, phase: 'repairing' }] };
const photoCapacity = readCapacity({ ...three, live_resize_max: 8, image_workers: true });
const files = ['image/jpeg', 'image/png', 'image/webp'].map(mimeType => ({ mimeType }));
assert.equal(parallelAttachmentChoice(photoCapacity, files, false, false), 'images');
for (const unsupported of [three, { ...three, image_workers: true }, { ...off, live_resize_max: 8, image_workers: true },
  { ...three, live_resize_max: 8, image_workers: 'true' }]) {
  assert.equal(parallelAttachmentChoice(readCapacity(unsupported), files, false, false), undefined);
}
for (const batch of [[], [...files, { mimeType: 'application/pdf' }], [{ mimeType: 'image/svg+xml' }], Array(21).fill(files[0])]) {
  assert.equal(parallelAttachmentChoice(photoCapacity, batch, false, false), undefined);
}
assert.equal(parallelAttachmentChoice(photoCapacity, files, true, false), undefined);
assert.equal(parallelAttachmentChoice(photoCapacity, files, false, true), undefined);
const fileCapacity = readCapacity({ ...three, live_resize_max: 8, attachment_workers: true });
const pdf = { fileName: 'report.pdf', mimeType: 'application/pdf' };
const batch = [pdf, ...files, { fileName: 'rows.CSV', mimeType: 'application/octet-stream' },
  { fileName: 'README', mimeType: '' }, { fileName: 'draft.docx', mimeType: '' },
  { fileName: 'notes', mimeType: 'text/markdown; charset=UTF-8' }];
assert.equal(parallelAttachmentChoice(fileCapacity, [pdf], false, false), 'attachments');
assert.equal(parallelAttachmentChoice(fileCapacity, files, false, false), 'attachments');
assert.equal(parallelAttachmentChoice(fileCapacity, batch, false, false), 'attachments');
assert.equal(parallelAttachmentChoice({ ...fileCapacity!, image_workers: true }, files, false, false), 'images');
assert.equal(parallelAttachmentChoice({ ...fileCapacity!, image_workers: true }, batch, false, false), 'attachments');
assert.equal(parallelAttachmentChoice(fileCapacity, batch, true, false), undefined);
assert.equal(parallelAttachmentChoice(fileCapacity, batch, false, true), undefined);
assert.equal(parallelAttachmentChoice(fileCapacity, [], false, false), undefined);
assert.equal(parallelAttachmentChoice(fileCapacity, Array(21).fill(pdf), false, false), undefined);
assert.equal(parallelAttachmentChoice(fileCapacity, Array(20).fill(pdf), false, false), 'attachments');
const localFile = { fileName: 'archive.zip', mimeType: 'application/zip' };
assert.equal(parallelAttachmentChoice(fileCapacity, [pdf, localFile], false, false), undefined);
assert.equal(parallelAttachmentChoice(fileCapacity, [pdf, localFile], false, false, true), 'attachments');
for (const state of [three, { ...three, attachment_workers: true }, { ...off, live_resize_max: 8, attachment_workers: true },
  { ...three, live_resize_max: 8, attachment_workers: 'true' }, { ...three, live_resize_max: 8, attachment_workers: false }]) {
  assert.equal(parallelAttachmentChoice(readCapacity(state), batch, false, false), undefined);
}
const node: NodeConfigRead = {
  node_id: 'agent-a', model: null, config_revision: 7, config_update_capable: true, multi_session: readCapacity(off),
};
const request: SessionRequest = { base: 7, at: 100, id: 'A', draft: { enabled: true, maxWriteWorkers: 3 } };
const confirmed: NodeConfigRead = { ...node, config_revision: 8,
  last_update: { update_id: 'A', status: 'applied', terminal: true }, multi_session: readCapacity(three) };

assert.equal(sessionBlock(node), null);
const mixed = sessionSlots(readCapacity({ ...three, live_resize_max: 8, max_slots: 6,
  slots: [{ slot: 8, phase: 'running' }, { slot: 2, phase: 'verifying' }, { slot: 5, phase: 'repairing' }] })!, []);
assert.deepEqual(settingsSlots(mixed, false).visible.map(s => s.number), [1, 2, 5, 8]);
assert.equal(settingsSlots(mixed, false).idle, 3);
assert.equal(settingsSlots(mixed, true).visible, mixed);
const oneIdle = sessionSlots(readCapacity(three)!, []);
assert.equal(settingsSlots(oneIdle, false).visible, oneIdle);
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
assert.deepEqual(sessionSlots(down, []).map(s => [s.number, !!s.retiring]),
  [[1, false], [2, false], [3, true], [8, true]]);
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

assert.equal(chatCapacity(confirmed, 'agent-a', 'Alice'), confirmed.multi_session);
assert.equal(chatCapacity(confirmed, 'agent-b', 'Alice'), undefined);
assert.equal(chatCapacity({ ...confirmed, alias: 'Bob' }, 'agent-a', 'Alice'), undefined);
assert.equal(chatCapacity(node, 'agent-a', 'Alice')?.enabled, false);
assert.equal(chatCapacity(confirmed, null, 'Alice'), undefined);
assert.equal(chatCapacity(undefined, 'agent-a', 'Alice'), undefined);

const visible = { taskId: 'mine', status: 'running', from: 'tester', summary: 'summary', content: 'body' };
const occupied = readCapacity({ ...three, waiting: 3, slots: [
  { slot: 3, phase: 'verifying', task_ref: taskRef('mine') }, { slot: 1, phase: 'repairing', task_ref: taskRef('other') },
] })!;
assert.deepEqual(sessionSlots(occupied, [visible, { ...visible, taskId: 'unrelated' }]), [
  { number: 1, phase: 'repairing', row: undefined }, { number: 2, phase: 'idle', row: undefined },
  { number: 3, phase: 'verifying', row: visible },
]);
assert.ok(sessionSlots(occupied, []).every(s => !s.row));
assert.equal(sessionSlots(untrusted, [visible])[0].row, undefined);
assert.equal(sessionSlots(readCapacity({ ...three, slots: [] })!, [visible]).filter(s => s.phase === 'idle').length, 3);

assert.equal(parallelTarget('continue', false, false), 'auto');
assert.equal(parallelTarget('continue', false, true), 'primary');
assert.equal(parallelTarget('continue', true, false), 'attachment');
assert.equal(parallelTarget('continue', true, true), 'attachment');
assert.equal(parallelMessage('continue', '', 'auto'), 'continue');
assert.equal(parallelMessage('continue', '', 'primary'), '/main continue');
assert.equal(parallelMessage('file', '', 'attachment'), 'file');
for (const body of ['/MAIN continue', '/主会话  继续', '  /main\nnext', '/main $&']) {
  const target = parallelTarget(body, false, true);
  assert.equal(target, 'command');
  assert.equal(parallelMessage(body, '', target), body);
  assert.equal(primaryBody(parallelMessage(body, '「$&」\n', target)), '「$&」\n' + primaryBody(body));
}
for (const body of ['/main', '/main   ', 'text /main foo', '/mainland road', '/主会话说明', '\\/main hi']) {
  assert.equal(parallelTarget(body, false, false), 'auto');
  assert.equal(primaryBody(body), body);
}
console.log('PASS parallel task controls, scoped slot lookup, message routing, receipts and legacy fallback');
