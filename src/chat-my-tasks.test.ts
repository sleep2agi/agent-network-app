import assert from 'node:assert/strict';
import { myTasks, type MyMessage } from './chat-my-tasks';
import { nodeTaskProgress } from './node-task-progress';

const now = new Date('2026-12-20T00:30:00Z');
const scope = { alias: 'node-a', currentUsername: 'tester', currentUserId: 'user-1', network: 'net-a', nodeId: 'node-1' };
const task: MyMessage = { task_id: 'a', from_name: 'tester', network_id: 'net-a', to_name: 'node-a', to_node_id: 'node-1',
  content: '整理周报', status: 'running', stage: 'tool', detail: '工具完成: commhub/requirements_list',
  thread_id: 'thread-1', turn_id: 'turn-2', created_at: now.toISOString() };
const read = (row: Partial<MyMessage>) => myTasks([{ ...task, ...row }], [], scope, now);
for (const other of [
  { from_node_id: 'peer' }, { from_name: 'colleague', in_reply_to: 'a' }, { from_name: 'scheduler' },
  { from_user_id: 'user-2' }, { _localId: 'temp' }, { _proactive: true },
  { network_id: 'net-b' }, { network_id: undefined }, { to_name: 'node-b' }, { to_node_id: 'node-b' },
  { meta_json: '{"scheduled":true}' }, { meta_json: '{"recalled":true}' }, { task_id: '' },
]) assert.deepEqual(read(other), []);
assert.deepEqual(myTasks([task], [], { ...scope, currentUsername: '我' }, now), []);
assert.deepEqual(myTasks([task], [], { ...scope, network: undefined }, now), []);
const primary = myTasks([task], [{ ...task, status: 'replied' }], scope, now);
assert.equal(primary.length, 1);
assert.equal(primary[0].state, 'running');
assert.equal(primary[0].row.threadId, 'thread-1');
assert.equal(nodeTaskProgress(primary[0].row, now), '已查看需求列表');
assert.equal(read({ thread_id: undefined })[0].row.threadId, undefined);
assert.equal(read({ stage: undefined, started_at: now.toISOString() })[0].state, 'waiting');
assert.equal(read({ created_at: '2026-12-18T00:00:00Z' })[0].state, 'stale');
assert.equal(read({ status: 'failed' })[0].state, 'failed');
for (const outcome of ['transferred', 'requeued'] as const) {
  assert.equal(read({ status: 'failed', stage: undefined, thread_id: undefined, turn_id: undefined,
    queue: { version: 1, guarded: true, phase: 'not_started', outcome,
      queued_at: now.toISOString(), reported_at: now.toISOString(), deadline_at: now.toISOString() } })[0].state, outcome);
}
assert.deepEqual(myTasks([], [task], { ...scope, currentUsername: 'another' }, now), []);
assert.equal(read({ status: 'queued', stage: undefined })[0].state, 'queued');
assert.deepEqual(myTasks([{ ...task, meta_json: '{"recalled":true}' }], [task], scope, now), []);
assert.deepEqual(myTasks([{ ...task, task_id: 'b', status: 'replied' }], [task], scope, now)
  .map(t => t.state), ['running', 'done']);
console.log('PASS my tasks: owner and network, receipts, history, stale entries and live activity');
