import assert from 'node:assert/strict';
import type { MyTask } from './chat-my-tasks';
import type { TaskQueueReceipt } from './task-queue-receipt';
import { setLanguagePreference } from './i18n';
import { pendingWork } from './task-card-activity';
import { taskUpdate } from './task-update';

const start = Date.UTC(2026, 11, 19, 12);
const at = (minutes: number) => new Date(start + minutes * 60_000).toISOString();
const queue: TaskQueueReceipt = {
  version: 1, phase: 'delayed', queued_at: at(0), reported_at: at(3), deadline_at: at(30),
  waiting_ahead: 2, next_update_at: at(10),
};
const read = (state: MyTask['state'], fields: Partial<MyTask['row']> = {}, min = 5, lang: 'en' | 'zh' = 'zh') =>
  taskUpdate({ row: { taskId: '1', status: 'running', from: 'user', summary: '', content: '', ...fields }, state }, new Date(at(min)), lang);

assert.equal(read('waiting').now, '还在等对方接收');
assert.match(read('waiting', { deliveredAt: at(3) }).now, /尚未确认开工/);
assert.match(read('waiting', { runtimeSubmittedAt: at(3) }).now, /等待开工/);
assert.match(read('queued', { queue }).now, /已等 5 分钟.*上次更新时前面还有 2 项/);
assert.match(read('queued', { queue }).next, /预计 .* 更新进度/);
assert.match(read('queued', { queue }, 31).next, /不要重复/);
assert.equal(read('held', { queue: { ...queue, phase: 'not_started', reason: 'queue_full' } }).next, '不会自动重发');
assert.equal(read('stale').review, true);
assert.equal(read('failed').review, true);
assert.equal(read('done').now, '');
const running = { stage: 'tool' as const, detail: '工具完成: commhub/requirements_list', stageUpdatedAt: at(1) };
assert.match(read('running', running).now, /已查看需求列表/);
assert.doesNotMatch(read('running', running).now, /commhub|%/);
assert.equal(read('running', running, 5, 'en').next, 'Updated 4 min ago');
assert.equal(read('running').next, '');
setLanguagePreference('zh');
const checklist = [{ id: 'a', done: true, text: 'done' }, { id: 'b', done: false, text: '测试\n  登录' }];
assert.equal(pendingWork({ column: 'doing', checklist }), '待办 · 测试 登录');
assert.equal(pendingWork({ column: 'doing', checklistCount: { total: 5, done: 2 } }), '还剩 3 项检查');
assert.equal(pendingWork({ column: 'doing', checklistCount: { total: 1, done: 1 } }), '');
assert.equal(pendingWork({ column: 'doing', archived: true, checklist }), '');
assert.equal(pendingWork({ column: 'done', checklist }), '');
console.log('task-update: PASS');
