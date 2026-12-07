// #6006（父卡 #5998）远程等待态「假正在启动」根治 + 远程实时步骤流展示单测
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { parseTaskStageEvent } from './reply-wake';
import {
  applyStageOverlaysToMessages,
  applyTaskStageToMessages,
  nextSlowHintDelayMs,
  recordStageOverlay,
  resolveChatWaitingState,
  type TaskStagePatch,
} from './chat-waiting-stage';
import {
  activateChatProcessScope,
  buildRemoteProcessTurn,
  clearAllChatProcessHistory,
  formatRunningSummary,
  getRemoteTaskStageSteps,
  recordRemoteTaskStageStep,
} from './chat-process';

let pass = 0;
let total = 0;
const ck = (name: string, cond: boolean, detail?: unknown) => {
  total++;
  if (cond) {
    pass++;
    console.log(`  ✓ ${name}`);
  } else {
    console.error(`  ✗ ${name}`, detail ?? '');
  }
};

console.log('remote-waiting-steps-6006 (#6006 消除假正在启动 + 远程步骤流展示)');

const T0 = Date.UTC(2026, 11, 7, 12, 0, 0);
const T0_SQL = '2026-12-07 12:00:00';
const T10_SQL = '2026-12-07 12:00:10';
const T20_SQL = '2026-12-07 12:00:20';
const T35_SQL = '2026-12-07 12:00:35';
const T50_SQL = '2026-12-07 12:00:50';

// 1. 老 .238 节点：runtime_submitted_at 在 10s 落盘、consumed_at 尚未返回、运行到 8m20s（500s）
//    绝不可误显「正在启动 Antigravity」与「这类 AI 启动较慢，通常 10–30 秒」
{
  const taskOld238 = {
    task_id: 't_old_238',
    status: 'running',
    created_at: T0_SQL,
    delivered_at: T0_SQL,
    runtime_submitted_at: T10_SQL,
    consumed_at: undefined,
  };
  const waiting = resolveChatWaitingState({
    task: taskOld238,
    runtime: 'antigravity-acp',
    sessionStatus: 'working',
    isLatestWaiting: true,
    nowMs: T0 + 500_000, // 8m20s
  });
  ck('老 .238 节点 runtime_submitted_at 已落盘但无 consumed_at → 立刻切为 thinking 且关闭慢启动提示',
    waiting?.stage === 'thinking' && waiting.showSlowHint === false, waiting);

  const turn = buildRemoteProcessTurn({
    taskId: 't_old_238',
    waiting: waiting!,
    task: taskOld238,
    nowMs: T0 + 500_000,
  });
  const summary = formatRunningSummary(turn, T0 + 500_000);
  ck('老 .238 节点过程面板在 8m20s 显示「思考 / 执行中…」且绝不出现「正在启动」或慢启动提示',
    turn.slowStartHint === false
    && !turn.headline.includes('正在启动')
    && !summary.includes('正在启动')
    && summary.includes('8m20s')
    && turn.steps.every(s => !s.label.includes('正在启动')), { headline: turn.headline, summary, steps: turn.steps });

  ck('runtime_submitted_at 已落盘时 nextSlowHintDelayMs 返回 null（不预约多余 5s 定时器）',
    nextSlowHintDelayMs([taskOld238], T0 + 1_500) === null);
}

// 2. 真正的启动阶段：delivered/acked 且尚无 runtime_submitted_at → 保留「正在启动」与超 5s 慢启动提示
{
  const startingTask = {
    task_id: 't_real_start',
    status: 'acked',
    created_at: T0_SQL,
    delivered_at: T0_SQL,
  };
  const waiting = resolveChatWaitingState({
    task: startingTask,
    runtime: 'antigravity-acp',
    sessionStatus: 'idle',
    isLatestWaiting: true,
    nowMs: T0 + 6_500,
  });
  const turn = buildRemoteProcessTurn({
    taskId: 't_real_start',
    waiting: waiting!,
    task: startingTask,
    nowMs: T0 + 6_500,
  });
  ck('无 runtime_submitted_at 的真启动阶段超 5s 仍显示「正在启动 Antigravity」与慢启动提示',
    waiting?.stage === 'starting'
    && waiting.showSlowHint === true
    && turn.headline === '正在启动 Antigravity'
    && turn.slowStartHint === true);
}

// 3. 对接 #6007 远程 task_stage 可选字段（stage/detail/step_count/stage_updated_at）+ 实时步骤流 + 抗陈旧轮询
{
  const longDetail = '调用工具: run_command ' + 'x'.repeat(160);
  const parsedTool = parseTaskStageEvent({
    type: 'task_stage',
    task_id: 't_remote_steps',
    from: 'admin',
    to: '模型部署鸽',
    status: 'running',
    runtime_submitted_at: T10_SQL,
    consumed_at: null,
    stage: 'tool',
    detail: `  ${longDetail}\n第二行会被折成单行  `,
    step_count: 3,
    stage_updated_at: T35_SQL,
  });
  ck('parseTaskStageEvent 准确解析新可选字段并将 detail 规范化为 ≤120 字单行',
    parsedTool !== null
    && parsedTool.stage === 'tool'
    && parsedTool.step_count === 3
    && parsedTool.stage_updated_at === T35_SQL
    && typeof parsedTool.detail === 'string'
    && parsedTool.detail.length <= 120
    && !parsedTool.detail.includes('\n'), parsedTool);

  // 老 Hub / 老节点不含新字段时静默降级
  const parsedLegacy = parseTaskStageEvent({
    type: 'task_stage',
    task_id: 't_legacy',
    from: 'admin',
    to: '老节点',
    status: 'running',
    runtime_submitted_at: T10_SQL,
    consumed_at: null,
  });
  ck('老 Hub/老节点不含新字段时静默解析为 null，不报错',
    parsedLegacy !== null
    && parsedLegacy.stage === null
    && parsedLegacy.detail === null
    && parsedLegacy.step_count === null
    && parsedLegacy.stage_updated_at === null);

  // 完整流转：thinking → tool → responding，叠加表抗陈旧轮询
  clearAllChatProcessHistory();
  activateChatProcessScope('scope_remote_6006');
  const overlays = new Map<string, TaskStagePatch>();
  let msgs: any[] = [{ task_id: 't_remote_steps', status: 'delivered', created_at: T0_SQL, delivered_at: T0_SQL }];

  const ev1 = parseTaskStageEvent({
    type: 'task_stage',
    task_id: 't_remote_steps',
    from: 'admin',
    to: '模型部署鸽',
    status: 'running',
    runtime_submitted_at: T10_SQL,
    consumed_at: null,
    stage: 'thinking',
    detail: '正在分析部署配置与 GPU 显存占用…',
    step_count: 1,
    stage_updated_at: T20_SQL,
  })!;
  const ev2 = parseTaskStageEvent({
    type: 'task_stage',
    task_id: 't_remote_steps',
    from: 'admin',
    to: '模型部署鸽',
    status: 'running',
    runtime_submitted_at: T10_SQL,
    consumed_at: null,
    stage: 'tool',
    detail: '调用工具: run_command',
    step_count: 2,
    stage_updated_at: T35_SQL,
  })!;
  // 重复心跳帧（同 stage + detail）应自动去重不刷屏
  const ev2Dup = parseTaskStageEvent({
    type: 'task_stage',
    task_id: 't_remote_steps',
    from: 'admin',
    to: '模型部署鸽',
    status: 'running',
    runtime_submitted_at: T10_SQL,
    consumed_at: null,
    stage: 'tool',
    detail: '调用工具: run_command',
    step_count: 2,
    stage_updated_at: T35_SQL,
  })!;
  const ev3 = parseTaskStageEvent({
    type: 'task_stage',
    task_id: 't_remote_steps',
    from: 'admin',
    to: '模型部署鸽',
    status: 'running',
    runtime_submitted_at: T10_SQL,
    consumed_at: null,
    stage: 'responding',
    detail: '正在整理部署结果…',
    step_count: 5,
    stage_updated_at: T50_SQL,
  })!;

  for (const ev of [ev1, ev2, ev2Dup, ev3]) {
    recordStageOverlay(overlays, ev);
    recordRemoteTaskStageStep('scope_remote_6006', ev.task_id, ev);
    msgs = applyTaskStageToMessages(msgs, ev);
  }

  // 模拟陈旧轮询返回不含新字段的旧任务行 → 叠加表保留最新 stage/detail/step_count
  const afterStalePoll = applyStageOverlaysToMessages(
    [{ task_id: 't_remote_steps', status: 'delivered', created_at: T0_SQL, delivered_at: T0_SQL }],
    overlays,
  );
  ck('陈旧轮询后叠加表完整保留远程 stage/detail/step_count，零阶段倒退',
    afterStalePoll[0].stage === 'responding'
    && afterStalePoll[0].detail === '正在整理部署结果…'
    && afterStalePoll[0].step_count === 5
    && afterStalePoll[0].runtime_submitted_at === T10_SQL, afterStalePoll[0]);

  const remoteSteps = getRemoteTaskStageSteps('scope_remote_6006', 't_remote_steps');
  const waitingNow = resolveChatWaitingState({
    task: afterStalePoll[0],
    runtime: 'antigravity-acp',
    sessionStatus: 'working',
    isLatestWaiting: true,
    nowMs: T0 + 104_000, // 1m44s
  })!;
  const remoteTurn = buildRemoteProcessTurn({
    taskId: 't_remote_steps',
    waiting: waitingNow,
    task: afterStalePoll[0],
    remoteSteps,
    nowMs: T0 + 104_000,
  });
  const runningSummary = formatRunningSummary(remoteTurn, T0 + 104_000);
  ck('远程实时步骤流去重记录 thinking/tool/responding 并透传上报步数与最新摘要',
    remoteSteps.length === 3
    && remoteSteps[0].kind === 'thinking'
    && remoteSteps[0].status === 'done'
    && remoteSteps[1].kind === 'tool'
    && remoteSteps[1].label === '调用工具: run_command'
    && remoteSteps[2].kind === 'stage'
    && remoteSteps[2].status === 'running'
    && remoteTurn.headline === '正在整理部署结果…'
    && remoteTurn.slowStartHint === false
    && runningSummary.includes('5 个步骤')
    && runningSummary.includes('1m44s'), { remoteSteps, runningSummary });

  // 切换作用域立即清空远程步骤缓存
  activateChatProcessScope('scope_other');
  ck('切换账号作用域立即清空远程步骤缓存，零串台',
    getRemoteTaskStageSteps('scope_remote_6006', 't_remote_steps').length === 0);
  clearAllChatProcessHistory();
}

// 4. P1 乱序/SSE 重放单调保护：迟到或重放的 starting / 旧时间戳 / 低步数帧绝不倒灌
{
  clearAllChatProcessHistory();
  activateChatProcessScope('scope_monotonic_6006');
  const ok1 = recordRemoteTaskStageStep('scope_monotonic_6006', 't_ooo', {
    status: 'running',
    runtime_submitted_at: T10_SQL,
    consumed_at: null,
    stage: 'thinking',
    detail: '正在分析日志…',
    step_count: 2,
    stage_updated_at: T20_SQL,
  });
  const ok2 = recordRemoteTaskStageStep('scope_monotonic_6006', 't_ooo', {
    status: 'running',
    runtime_submitted_at: T10_SQL,
    consumed_at: null,
    stage: 'responding',
    detail: '正在整理结论…',
    step_count: 5,
    stage_updated_at: T50_SQL,
  });
  // 迟到/重放的 starting 帧（无论是否带时间戳或 step_count）必须被拦截
  const lateStartWithTs = recordRemoteTaskStageStep('scope_monotonic_6006', 't_ooo', {
    status: 'acked',
    runtime_submitted_at: null,
    consumed_at: null,
    stage: 'starting',
    detail: '正在启动 Antigravity',
    step_count: 1,
    stage_updated_at: T10_SQL,
  });
  const lateStartNoTs = recordRemoteTaskStageStep('scope_monotonic_6006', 't_ooo', {
    status: 'acked',
    runtime_submitted_at: null,
    consumed_at: null,
    stage: 'starting',
    detail: '正在启动 Antigravity',
    step_count: null,
    stage_updated_at: null,
  });
  // 乱序早时间戳的 tool 帧必须被拦截
  const lateOldTool = recordRemoteTaskStageStep('scope_monotonic_6006', 't_ooo', {
    status: 'running',
    runtime_submitted_at: T10_SQL,
    consumed_at: null,
    stage: 'tool',
    detail: '调用工具: old_step',
    step_count: 3,
    stage_updated_at: T35_SQL,
  });
  // 无时间戳但低 step_count 的旧帧必须被拦截
  const lateLowerStep = recordRemoteTaskStageStep('scope_monotonic_6006', 't_ooo', {
    status: 'running',
    runtime_submitted_at: T10_SQL,
    consumed_at: null,
    stage: 'tool',
    detail: '调用工具: lower_step',
    step_count: 4,
    stage_updated_at: null,
  });
  // 已带 runtime_submitted_at 的 starting 帧一开始就必须被忽略
  const submittedStart = recordRemoteTaskStageStep('scope_monotonic_6006', 't_ooo_fresh', {
    status: 'running',
    runtime_submitted_at: T10_SQL,
    consumed_at: null,
    stage: 'starting',
    detail: '正在启动 Antigravity',
    step_count: 1,
    stage_updated_at: T10_SQL,
  });

  const steps = getRemoteTaskStageSteps('scope_monotonic_6006', 't_ooo');
  const turn = buildRemoteProcessTurn({
    taskId: 't_ooo',
    waiting: {
      stage: 'thinking',
      runtimeName: 'Antigravity',
      showSlowHint: false,
      elapsedMs: 60_000,
      remoteStage: 'responding',
      detail: '正在整理结论…',
      stepCount: 5,
    },
    task: {
      created_at: T0_SQL,
      delivered_at: T0_SQL,
      runtime_submitted_at: T10_SQL,
      stage: 'responding',
      detail: '正在整理结论…',
      step_count: 5,
    },
    remoteSteps: steps,
    nowMs: T0 + 60_000,
  });
  ck('乱序/SSE 重放的 starting、旧时间戳与低步数帧全部被丢弃，绝不重新出现「正在启动」',
    ok1 === true
    && ok2 === true
    && lateStartWithTs === false
    && lateStartNoTs === false
    && lateOldTool === false
    && lateLowerStep === false
    && submittedStart === false
    && steps.length === 2
    && turn.headline === '正在整理结论…'
    && !turn.headline.includes('正在启动')
    && turn.steps.every(s => !s.label.includes('正在启动')), { steps, turn });
  clearAllChatProcessHistory();
}

// 5. P1 安全客户端兜底脱敏：凭据/Token/查询串密钥/本机绝对路径绝不直接外显
{
  const parsedSecret = parseTaskStageEvent({
    type: 'task_stage',
    task_id: 't_sec_1',
    from: 'admin',
    to: '远程鸽',
    status: 'running',
    runtime_submitted_at: T10_SQL,
    consumed_at: null,
    stage: 'tool',
    detail: 'Bearer ghp_1234567890abcdefghij token=utok_secret998877 sk-proj-abc123456789012345 /Users/alice/private/src/ChatScreen.tsx',
    step_count: 2,
    stage_updated_at: T20_SQL,
  })!;
  ck('parseTaskStageEvent 客户端兜底脱敏凭据/Token 并将绝对路径收敛为文件名',
    parsedSecret.detail !== null
    && !parsedSecret.detail.includes('ghp_1234567890')
    && !parsedSecret.detail.includes('utok_secret998877')
    && !parsedSecret.detail.includes('sk-proj-abc')
    && !parsedSecret.detail.includes('/Users/alice')
    && parsedSecret.detail.includes('ChatScreen.tsx'), parsedSecret.detail);

  const parsedWinAndUrl = parseTaskStageEvent({
    type: 'task_stage',
    task_id: 't_sec_2',
    from: 'admin',
    to: '远程鸽',
    status: 'running',
    runtime_submitted_at: T10_SQL,
    consumed_at: null,
    stage: 'tool',
    detail: '读取 C:\\Users\\bob\\secrets\\config.json https://admin:pass123@hub.test/api?api_key=xyz987654',
    step_count: 3,
    stage_updated_at: T35_SQL,
  })!;
  ck('Windows 绝对路径与 URL 账号密码/查询串密钥也被客户端安全脱敏',
    parsedWinAndUrl.detail !== null
    && !parsedWinAndUrl.detail.includes('C:\\Users\\bob')
    && !parsedWinAndUrl.detail.includes('pass123')
    && !parsedWinAndUrl.detail.includes('xyz987654')
    && parsedWinAndUrl.detail.includes('config.json'), parsedWinAndUrl.detail);
}

// 6. 源码接线、Local IPC 优先守卫、轮询兜底同步与终态清理（P2）
{
  const root = join(import.meta.dir, '..');
  const chat = readFileSync(join(root, 'src/ChatScreen.tsx'), 'utf8');
  ck('ChatScreen 接入 recordRemoteTaskStageStep / getRemoteTaskStageSteps、轮询兜底同步、终态清理及 Local IPC 优先守卫',
    chat.includes('recordRemoteTaskStageStep(')
    && chat.includes('getRemoteTaskStageSteps(')
    && chat.includes('isTerminalTaskStatus(')
    && chat.includes('const activeProcessTurn = activeLocalTurn ?? (isLatestRow ? activeRemoteProcess : null);'));
}

console.log(`${pass}/${total} passed`);
process.exit(pass === total ? 0 : 1);
