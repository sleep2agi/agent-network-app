import assert from 'node:assert/strict';
import {
  buildRemoteProcessTurn, finalizeProcessTurn, formatProcessSubtitle, formatRunningSummary,
  processActivityRows, processQuietTime, processStepOffset,
} from './chat-process';
import { collaborationAction, commandAction } from './chat-tool-action';

const origin = Date.UTC(2026, 1, 20);
const at = (seconds: number) => new Date(origin + seconds * 1000).toISOString();
function sample(actions: string[], stepCount: number) {
  const steps = actions.map((detail, i) => ({ stage: 'tool' as const, detail, started_at: at(i + 1) }));
  const latest = steps[steps.length - 1]!;
  return buildRemoteProcessTurn({
    taskId: 'example',
    task: { created_at: at(-5), started_at: at(0), consumed_at: at(1), stage: 'tool', detail: latest.detail,
      stage_updated_at: latest.started_at, stage_steps: steps, step_count: stepCount },
    waiting: { stage: 'thinking', remoteStage: 'tool', runtimeName: 'Codex', elapsedMs: 30_000, showSlowHint: false },
    nowMs: origin + 30_000,
  });
}

// A legacy node sends names only. Do not guess a build or invent a percentage.
const pair = ['调用工具: command', '工具完成: command'];
const old = sample([...pair, ...pair, '调用工具: commhub/requirements_get',
  '工具完成: commhub/requirements_get', ...pair, ...pair, ...pair], 332);
assert.equal(formatRunningSummary(old, origin + 1_210_000), '正在思考下一步… · 326 个步骤 · 20m10s');
const snap = processActivityRows(old, false);
assert.equal(snap.total, 6);
assert.equal(snap.canToggle, true);
assert.deepEqual(snap.visible.map(r => [r.step.label, r.repeats]),
  [['执行命令', 2], ['查看需求', 1], ['执行命令', 3]]);
assert.equal(snap.lastTool?.durationMs, 1000);
assert.equal(snap.lastTool?.label, '执行命令');
assert.equal(processActivityRows(old, true).visible.length, 6);
assert.equal(old.steps.length, 7);
assert.equal(processStepOffset(old.steps[0]!, origin), '00:01');
assert.equal(processStepOffset(old.steps[0]!, origin + 3000), null);
assert.equal(processQuietTime(old, origin + 41_999), null);
assert.equal(processQuietTime(old, origin + 42_000), '30s');
assert.equal(processQuietTime({ ...old, lastStageAtMs: null }, origin + 80_000), null);
assert.equal(processQuietTime({ ...old, lastStageAtMs: origin - 1 }, origin + 80_000), null);
assert.equal(processQuietTime(finalizeProcessTurn(old, 'completed', origin + 42_000), origin + 62_000), null);
assert.equal(formatProcessSubtitle(pair[1]!, ''), '完成 · 执行命令');

const rich = sample([
  '调用工具: command · npm test --token SAMPLE_ARGUMENT', '工具异常: command',
  '调用工具: command · npm test --x SAMPLE_ARGUMENT', '工具完成: command',
  '调用工具: command · npm test --x SAMPLE_ARGUMENT', '工具完成: command',
  '调用工具: command · npm run typecheck -- SAMPLE_ARGUMENT',
], 7);
const compact = processActivityRows(rich, false);
assert.deepEqual(compact.visible.map(r => [r.step.status, r.step.label, r.repeats]),
  [['error', '运行测试', 1], ['done', '运行测试', 2], ['running', '正在检查类型', 1]]);
assert.equal(compact.lastTool?.label, '运行测试');
assert.equal(compact.total, 4);
assert.doesNotMatch(JSON.stringify(rich), /SAMPLE_ARGUMENT|npm test|--token/);
assert.equal(formatProcessSubtitle('调用工具: command · npm run typecheck --token X', ''), '正在检查类型');
assert.equal(formatProcessSubtitle('工具异常: command · git diff /home/me/project', ''), '异常 · 检查改动');
assert.equal(formatProcessSubtitle('工具完成: mcp__commhub__requirements_comment · PRIVATE', ''), '完成 · 记录需求进展');
assert.equal(formatProcessSubtitle('正在生成回复…', ''), '正在生成回复…');
assert.deepEqual(collaborationAction('mcp__commhub__requirements_get', '#6432'), { action: '查看需求', target: '#6432' });
assert.deepEqual(collaborationAction('commhub/requirements_get', '#1 PRIVATE'), { action: '查看需求' });
assert.deepEqual(collaborationAction('commhub/unknown', 'PRIVATE'), { action: '同步协作信息' });
assert.equal(collaborationAction('toString'), null);
for (const [command, action] of [
  ['npm run build', '构建项目'], ['npm ci', '安装依赖'], ['git status -sb', '检查改动'],
  ['git push', '推送改动'], ['gh pr checks 12', '查看持续集成状态'], ['rg keyword', '搜索代码'],
  ['python3 -m pytest', '运行测试'], ["bash -lc 'npm test --token X'", '运行测试'],
  ['curl https://example.invalid', '请求网络接口'], ['echo npm test', '执行命令'],
  ['python3 secret.py', '执行命令'], ['python3 /tmp/private.py', '执行命令'],
] as const) assert.deepEqual(commandAction(command), { action });

const files = sample(['调用工具: read · a.ts', '工具完成: read · a.ts',
  '调用工具: read · b.ts', '工具完成: read · b.ts'], 4);
assert.deepEqual(processActivityRows(files, false).visible.map(r => r.step.label), ['读取 a.ts', '读取 b.ts']);
assert.equal(processActivityRows(files, false).canToggle, false);
assert.equal(processActivityRows({ ...old, source: 'local_ipc' }, false).visible.every(row => row.repeats === 1), true);
console.log('PASS #6432: old and new nodes, safe labels, adjacent groups, failures, time offsets, stale updates, scope');
