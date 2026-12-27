import assert from 'node:assert/strict';
import type { HubTask } from './api';
import { queuedPrimaryRoute, taskRef, type SessionCapacity } from './parallel-sessions';

const scope = { alias: 'Assistant', nodeId: 'a', network: 'network', username: 'tester' };
const busy: SessionCapacity = {
  enabled: true, max_slots: 8, live_resize_max: 8, waiting: 1,
  slots: [{ slot: 1, phase: 'running' }], supervised: true, can_manage: true,
};
const attachments = [{ type: 'file', file_id: 'report-0001', name: 'report.png', mime: 'image/png' }];
const task: HubTask = {
  task_id: 'queued', from_name: 'tester', to_name: 'Assistant', to_node_id: 'a', network_id: 'network',
  content: 'Review the report', meta_json: JSON.stringify({ attachments }),
};
assert.equal(queuedPrimaryRoute(task, busy, scope), 'attachment');
const capable = { ...busy, image_workers: true as const };
const auto = { ...task, meta_json: JSON.stringify({ attachments, parallel_images: { node_id: 'a', count: 1 } }) };
assert.equal(queuedPrimaryRoute(auto, capable, scope), undefined);
assert.equal(queuedPrimaryRoute(auto, busy, scope), 'attachment');
assert.equal(queuedPrimaryRoute(task, capable, scope), 'attachment');
assert.equal(queuedPrimaryRoute({ ...auto, content: '/main keep context' }, capable, scope), 'command');
const fileCapacity = { ...capable, attachment_workers: true as const };
const mixed = [...attachments, { type: 'file', file_id: 'table-0001', name: 'rows.csv', mime: 'text/csv' }];
const autoFiles = { ...task, meta_json: JSON.stringify({ attachments: mixed, parallel_attachments: { node_id: 'a', count: 2 } }) };
assert.equal(queuedPrimaryRoute(autoFiles, fileCapacity, scope), undefined);
assert.equal(queuedPrimaryRoute(autoFiles, capable, scope), 'attachment');
assert.equal(queuedPrimaryRoute({ ...autoFiles, content: '/main continue' }, fileCapacity, scope), 'command');
for (const hint of [{ node_id: 'b', count: 2 }, { node_id: 'a', count: 1 }, null]) {
  const meta_json = JSON.stringify({ attachments: mixed, parallel_attachments: hint });
  assert.equal(queuedPrimaryRoute({ ...task, meta_json }, fileCapacity, scope), 'attachment');
}
for (const command of ['/main', '/主会话']) {
  assert.equal(queuedPrimaryRoute({ ...task, content: command + ' review', meta_json: undefined }, busy, scope), 'command');
}
for (const change of [
  { meta_json: undefined }, { meta_json: '{' }, { meta_json: JSON.stringify({ reply_attachments: attachments }) },
  { content: 'https://example.org/report.png', meta_json: undefined }, { from_name: 'other' },
  { from_node_id: 'agent' }, { to_node_id: 'b' }, { network_id: 'other' }, { to_name: 'other' },
]) assert.equal(queuedPrimaryRoute({ ...task, ...change }, busy, scope), undefined);
assert.equal(queuedPrimaryRoute(task, undefined, scope), undefined);
assert.equal(queuedPrimaryRoute(task, { ...busy, waiting: 0 }, scope), undefined);
assert.equal(queuedPrimaryRoute(task, { ...busy, blocked: 'workspace' }, scope), undefined);
assert.equal(queuedPrimaryRoute(task, { ...busy, slots: [{ slot: 2, phase: 'running' }] }, scope), undefined);
assert.equal(queuedPrimaryRoute(task, { ...busy, slots: [
  { slot: 1, phase: 'running', task_ref: taskRef('queued') },
] }, scope), undefined);
