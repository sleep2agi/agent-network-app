import type { HubTask } from './api';
import { groupNodeTasks } from './node-task-groups';
import { hasStarted, nodeTaskProgress, nodeTaskTimeline, shortSessionId, taskCaption } from './node-task-progress';
import { collapseRepeats } from './node-task-view';
import { confirmedQueueOutcome, readQueueReceipt, type TaskQueueReceipt } from './task-queue-receipt';

let checks = 0;
function check(label: string, ok: unknown) {
  if (!ok) throw new Error(label);
  checks++;
}
const now = new Date('2026-12-19T23:00:00.000Z');
const at = (m: number) => new Date(+now + m * 60000).toISOString();
const queue: TaskQueueReceipt = {
  version: 1, phase: 'delayed', waiting_ahead: 0, queued_at: at(-4), reported_at: at(-1),
  deadline_at: at(26), next_update_at: at(6),
};
const sample: HubTask = { task_id: 'a', status: 'running', queue, delivered_at: at(-5), started_at: at(-4), created_at: at(-6) };
const group = (...items: HubTask[]) => groupNodeTasks(items, 'demo');
const q = group(sample);
check('started_at alone never overrides an actual queue receipt', !q.running.length && q.queue.length === 1);
check('show real elapsed and next check, not a rank', nodeTaskProgress(q.queue[0], now).startsWith('已等 4 分钟 · '));
check('late timer cannot claim removal', nodeTaskProgress(q.queue[0], new Date(at(27))).includes('核实'));
const id = '0199b372-2184-7012-862b-d8e0af4d5500';
const active = group({ ...sample, runtime_submitted_at: at(-2), consumed_at: at(-1), thread_id: id,
  turn_id: 'turn', stage: 'tool', detail: '检查构建', stage_updated_at: at(0) }).running[0];
check('live detail and session come from this task', hasStarted(active) && active.threadId === id && nodeTaskProgress(active, now) === '检查构建');
check('translate tool completion in task progress',
  nodeTaskProgress({ ...active, detail: '工具完成: commhub/requirements_list' }, now) === '已查看需求列表');
check('tool parameters are not shown', !nodeTaskProgress({ ...active, detail: '工具完成: exec_command · npm test --token=example' }, now).includes('example'));
check('session preview only, preserve source', shortSessionId(id) === '0199b372…5500' && shortSessionId('abc') === 'abc' && active.threadId === id);
check('timeline uses only supplied evidence', nodeTaskTimeline(active).length === 5 && nodeTaskTimeline(q.queue[0]).length === 4);
check('turn, task id and sibling session cannot substitute for thread', !group({ ...sample, queue: undefined, turn_id: 'turn' }).running[0].threadId);
check('never display invalid thread', !group({ ...sample, queue: undefined, thread_id: 'invalid\nid' }).running[0].threadId);
check('delivery alone is unconfirmed', !hasStarted(group({ ...sample, queue: undefined }).running[0]));
check('receipt is discarded after submission or cancellation', !readQueueReceipt({...sample,runtime_submitted_at:at(0)}) && !readQueueReceipt({...sample,status:'cancelled'}));
check('untrusted receipt data', !readQueueReceipt({...sample, queue:{...queue,waiting_ahead:-1}}) && !readQueueReceipt({...sample,queue:{...queue,reported_at:'invalid'}}));
const removed: HubTask = { ...sample, status: 'failed', result: 'timeout', queue: { ...queue, phase: 'not_started' } };
for (const outcome of ['requeued', 'transferred'] as const) {
  const replaced = group({ ...removed, queue: { ...removed.queue!, guarded: true, outcome } });
  check(outcome + ' is history, not waiting', replaced.recent.length === 1 && !replaced.queue.length);
  const [row] = replaced.recent;
  check(outcome + ' has a confirmed result', confirmedQueueOutcome(row.queue) === outcome);
  check('same text but separate failure', collapseRepeats([row, { ...row, queue: undefined }]).length === 2);
  check('only confirmed replacements override failed', !confirmedQueueOutcome({ ...removed.queue!, outcome }) &&
    !confirmedQueueOutcome({ ...queue, guarded: true, outcome }));
}
check('retain confirmed removal beyond recent items', group(removed).queue[0]?.queue?.phase === 'not_started' && group(removed).recent.length === 0);
check('late completion clears pending notice', !readQueueReceipt({ ...removed, status: 'replied' }) && !readQueueReceipt({ ...removed, consumed_at: at(0) }));
const caption = taskCaption('检查这张图\n\n📎 附件 示例.jpg（image/jpeg）\n服务器路径: \nAPI: GET /api/files/0123456789abcdef\n第二行');
check('preserve human-written lines', caption.names[0] === '示例.jpg' && caption.text === '检查这张图\n\n第二行');
const text = '服务器路径: /srv/demo\nAPI: GET /api/files/0123456789abcdef';
check('do not strip technical questions with no attachment', taskCaption(text).text === text);
console.log('node task progress: ' + checks + ' passed');
