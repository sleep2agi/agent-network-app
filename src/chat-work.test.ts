import assert from 'node:assert/strict';
import { myTasks, type MyMessage } from './chat-my-tasks';
import { chatTaskTitle, chatWork, taskDisplayState } from './chat-work';
import { sessionSlots, taskRef, type SessionCapacity } from './parallel-sessions';
import { taskUpdate } from './task-update';

const now = new Date('2026-12-27T08:00:00Z');
const time = (minutes: number) => new Date(+now + minutes * 60000).toISOString();
const scope = { alias: 'planner', nodeId: 'p', network: 'n', currentUsername: 'owner', currentUserId: '1' };
const main: MyMessage = {
  task_id: 'a', network_id: 'n', to_name: 'planner', to_node_id: 'p', from_name: 'owner', from_user_id: '1',
  content: '/main 核对交期', status: 'running', stage: 'thinking', created_at: time(-5), step_count: 3,
};
const file: MyMessage = { ...main, task_id: 'b', content: '📎 附件 排班表.csv（text/csv）' };
const receipt: MyMessage = { ...main, task_id: 'q', content: '/主会话 更新周报', stage: undefined,
  status: 'delivered', queue: { version: 1, phase: 'waiting', queued_at: time(-3), reported_at: time(-1), deadline_at: time(12) } };
const state: SessionCapacity = {
  enabled: true, max_slots: 8, live_resize_max: 8, supervised: true, can_manage: true, waiting: 1,
  slots: [{ slot: 8, phase: 'verifying', task_ref: taskRef('b') },
    { slot: 1, phase: 'running', task_ref: taskRef('a') }, { slot: 4, phase: 'repairing' }],
};
function read(messages: MyMessage[], snapshot = state) {
  const tasks = myTasks(messages, [], scope, now);
  const rows = tasks.filter(t => t.state === 'running' || t.state === 'waiting').map(t => t.row);
  return chatWork(snapshot, sessionSlots(snapshot, rows), tasks, messages, scope);
}
const all = read([receipt, file, main, receipt, main]);
assert.deepEqual(all.items.map(i => [chatTaskTitle(i.row), i.phase]), [
  ['核对交期', 'running'], ['排班表.csv', 'verifying'], ['更新周报', 'queued'],
]);
assert.equal(all.items[0].row.stepCount, 3);
const pending = { state: 'queued' as const, row: all.items[2].row };
assert.equal(taskDisplayState(pending, now), 'queued');
assert.equal(taskDisplayState(pending, new Date(time(13))), 'stale');
assert.equal(pending.state, 'queued');
assert.equal(all.items[2].primaryWait, true);
assert.equal(all.otherRunning, 1);
assert.equal(all.otherWaiting, 0);
assert.equal(taskUpdate({ row: all.items[2].row, state: 'queued' }, now, 'zh').now, '已等 3 分钟');
assert.equal(read([main, { ...receipt, content: '新任务' }]).items[1].primaryWait, false);
assert.equal(read([file], { ...state, max_slots: 2 }).items[0].phase, 'verifying');
assert.deepEqual(read([main, file], { ...state, slots: [], waiting: 0 }), { items: [], otherRunning: 0, otherWaiting: 0 });
for (const change of [{ from_user_id: '2' }, { from_name: 'other' }, { to_node_id: 'p2' }, { network_id: 'other' },
  { meta_json: '{"recalled":true}' }, { status: 'replied' }]) {
  assert.deepEqual(read([{ ...main, ...change }, { ...receipt, ...change }]), { items: [], otherRunning: 3, otherWaiting: 1 });
}
assert.equal(read([{ ...receipt, queue: undefined }]).items.length, 0);
assert.equal(read([receipt], { ...state, waiting: 0 }).items.length, 0);
// If counts disagree there is no evidence which queued task is still waiting.
assert.equal(read([receipt, { ...receipt, task_id: 'second' }]).otherWaiting, 1);
const started = read([receipt], { ...state, slots: [{ slot: 2, phase: 'running', task_ref: taskRef('q') }] });
assert.equal(started.items.length, 0);
assert.equal(started.otherRunning, 1);
assert.equal(started.otherWaiting, 1);
console.log('PASS chat work list, scoped tasks, queue evidence, stale snapshots and draining');
