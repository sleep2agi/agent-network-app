import assert from 'node:assert/strict';
import { codexWaitNotice } from './chat-codex-timeout';

const alias = '示例-A';
const prefix = 'codex-app-server 错误: ';
const legacy = `[${alias}] ${prefix}任务 idem_test123 超时（开始处理后连续 600s 无活动；turn 可能仍在后台运行，请先检查共享线程，勿盲目重复派发）`;
const current = `${prefix}任务超时（开始处理后连续 10 分钟无活动）。Codex 可能仍在执行，请先在节点上检查进度，避免重复执行。`;
const blocked = `${prefix}上个任务超时，尚未确认结束。这条消息未提交给 Codex。请在节点上确认上个任务结束后再发送。`;
const failed = { task_id: 'idem_test123', status: 'failed' };
const parse = (result: string) => codexWaitNotice({ ...failed, result }, alias);
const queued = `[${alias}] ${prefix}任务 idem_test123 在队列中等待 30 分钟仍未开始`;
assert.deepEqual(parse(queued), { kind: 'codexQueue', seconds: 1800 });
assert.deepEqual(parse(queued.replace('30 分钟', '1 秒').slice(alias.length + 3)), { kind: 'codexQueue', seconds: 1 });
for (const other of ['前文' + queued, queued + ' 后文', queued.replace('idem_test123', 'other'), queued.replace(alias, 'Other'),
  queued.replace('30 分钟', '0 分钟'), queued.replace('30 分钟', '30 小时')]) assert.equal(parse(other), null);
for (const override of [{ status: 'replied' }, { late: true }, { runtime_submitted_at: 'now' }, { turn_id: 'started' },
  { consumed_at: 'now' }, { stage: 'tool' }, { step_count: 2 }, { stage_steps: [{}] }, { steps: [{}] }]) {
  assert.equal(codexWaitNotice({ ...failed, result: queued, ...override }, alias), null);
}
for (const message of [legacy, current, current.replace('任务超时', '任务 idem_test123 超时')]) {
  assert.deepEqual(parse(message), { kind: 'idle', seconds: 600 });
}
assert.deepEqual(parse(current.replace('10 分钟', '45 秒')), { kind: 'idle', seconds: 45 });
assert.deepEqual(codexWaitNotice({ ...failed, reply: blocked }, alias), { kind: 'notSubmitted' });
assert.deepEqual(parse(`[${alias}] ${blocked}`), { kind: 'notSubmitted' });

for (const message of [
  '', `引用 ${legacy}`, `${legacy}\n后续回复`, legacy.replace(alias, '别的节点'),
  legacy.replace('idem_test123', 'idem_other'), legacy.replace('600s', '0s'),
  current.replace('任务超时', '任务 other 超时'), current.replace('分钟', '小时'),
  `${prefix}请求超时`, `${blocked} 其他内容`, blocked.replace('未提交', '已提交'),
]) assert.equal(parse(message), null);
for (const status of ['replied', 'delivered', 'cancelled', '']) {
  assert.equal(codexWaitNotice({ ...failed, status, result: legacy }, alias), null);
}
assert.equal(codexWaitNotice({ status: 'failed', result: current }, alias), null);
console.log('PASS Codex idle timeout envelopes, blocked submissions and ordinary messages');
