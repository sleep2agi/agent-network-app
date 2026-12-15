import assert from 'node:assert/strict';
import { buildRemoteProcessTurn } from './chat-process';
import { openCodeWaitNotice } from './chat-opencode-timeout';
import { resolveChatWaitingState, selectActiveExecutingMessage } from './chat-waiting-stage';

const runtime = 'agent-node:opencode';
const nowMs = Date.parse('2026-12-15T01:45:00Z');
const queuedCopy = {
  task_id: 'second', status: 'running', created_at: '2026-12-15 00:44:45',
  started_at: '2026-12-15 00:46:02',
};
const submitted = {
  task_id: 'first', status: 'delivered', created_at: '2026-12-15 00:42:28',
  runtime_submitted_at: '2026-12-15 01:09:41',
};
const active = {
  ...queuedCopy, runtime_submitted_at: '2026-12-15 01:39:50', consumed_at: '2026-12-15 01:44:55',
};
const state = (task: Parameters<typeof resolveChatWaitingState>[0]['task'], hasEarlierActiveTask = false) =>
  resolveChatWaitingState({ task, runtime, nowMs, hasEarlierActiveTask, sessionStatus: 'working' })!;
assert.equal(selectActiveExecutingMessage([queuedCopy, submitted], runtime)?.task_id, 'first');
assert.equal(selectActiveExecutingMessage([active, submitted], runtime)?.task_id, 'second');
assert.equal(state(queuedCopy, true).stage, 'queued');
assert.equal(state(queuedCopy).stage, 'awaiting');
assert.equal(state({ ...queuedCopy, stage: 'starting' }).stage, 'awaiting');
assert.equal(state({ ...queuedCopy, stage: 'starting', started_at: '2026-12-15 01:44:58' }).stage, 'starting');
assert.equal(state(submitted, true).stage, 'submitted');
assert.equal(state(submitted).showSlowHint, false);
assert.equal(state({ ...submitted, stage: 'tool', detail: '检查文件' }).stage, 'thinking');
assert.equal(state({ ...submitted, status: 'failed' }).stage, 'failed');
assert.equal(state({ ...submitted, status: 'cancelled' }).stage, 'ended');
assert.equal(state(active).stage, 'thinking');
assert.equal(state(active).elapsedMs, 5000);
assert.equal(buildRemoteProcessTurn({ taskId: active.task_id, task: active, waiting: state(active), nowMs }).startedAtMs, nowMs - 5000);
const stale = { ...active, stage: 'starting', detail: '正在准备运行环境…' };
const turn = buildRemoteProcessTurn({ taskId: stale.task_id, task: stale, waiting: state(stale), nowMs });
assert.doesNotMatch(turn.headline, /正在启动|准备运行环境/);
assert.equal(resolveChatWaitingState({ task: submitted, runtime: 'antigravity-acp', nowMs })?.stage, 'thinking');

const alias = 'demo';
const knob = '可用 OPENCODE_TIMEOUT_MS 或 config.json flags.timeout / flags.opencodeTimeoutMs 调整（单位 ms，0 = 不设上限）。';
const queue = `[demo] opencode 任务未提交：共享会话忙，30 分钟 内未获提交 —— 这段时间共享会话一直被 TUI 里的一轮占着（不是节点卡死），本任务没有发出，可稍后重发。排队上限可用 OPENCODE_ADMISSION_CAP_MS 调整（默认 10 分钟，0 = 不额外限制）。${knob}`;
const reply = `⏳ opencode 任务仍在节点的 TUI 会话里运行，没有被中止；bridge 等待回复已达 20 秒 上限，停止等待。这一轮的最终结果不会再自动回传到这里，请到节点 TUI 查看进度和结果。${knob}`;
const parse = (result: string, status = 'failed') => openCodeWaitNotice({ task_id: 'id', result, status }, alias);
assert.deepEqual(parse(queue), { kind: 'openCodeQueue', milliseconds: 1800000 });
assert.deepEqual(parse(reply), { kind: 'openCodeReply', milliseconds: 20000 });
assert.deepEqual(parse(reply.replace('20 秒', '1500ms')), { kind: 'openCodeReply', milliseconds: 1500 });
assert.equal(parse(queue, 'replied'), null);
const exit = '[demo] opencode 错误: OpenCode v2 serve exited while the network turn was pending';
assert.deepEqual(parse(exit), { kind: 'openCodeExited' });
assert.equal(parse(exit, 'replied'), null);
assert.equal(parse(exit.replace('demo', 'other')), null);
assert.equal(parse(exit + ' extra'), null);
for (const raw of [queue + ' extra', '引用 ' + reply, queue.replace('demo', 'other'), reply.replace('没有被中止', '已经中止'), 'queue timeout']) {
  assert.equal(parse(raw), null);
}
console.log('PASS OpenCode queue, active task, duration, error details and negative controls');
