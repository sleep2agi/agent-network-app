// #6025 — 修复消息排队时客户端误报「正在启动 Antigravity」单测
// 覆盖：
//   1. 节点正忙上一条长任务，新消息 pending/queued/delivered + started_at=null 必须判定为 queued，
//      展示「排队中（前方有任务正在处理）」（中英双语 i18n），绝不误报「正在启动 Antigravity / 启动较慢」；
//   2. 新消息转为 running / started_at 非空（或 acked / stage=starting）后正确切到启动态，
//      且耗时与 5s 慢启动阈值以 started_at 起算（不把排队等待时间算成启动耗时）；
//   3. 收到 runtime_submitted_at / consumed_at / 实时步骤或正文输出后正常切换为 thinking / 终态；
//   4. 兼容旧版 Hub / 旧版节点（字段缺省平滑降级，零报错、零闪烁）及接线/i18n 守卫。

import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { setLanguagePreference, t } from './i18n';
import './i18n-chat';
import {
  SLOW_START_HINT_MS,
  applyStageOverlaysToMessages,
  applyTaskStageToMessages,
  hasEarlierActiveTaskInMessages,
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
import { parseTaskStageEvent } from './reply-wake';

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

console.log('queued-vs-starting-6025 (#6025 精确区分排队中与真正启动中)');

const T0 = Date.UTC(2026, 11, 8, 22, 0, 0);
const T0_SQL = '2026-12-08 22:00:00';
const T_LONG_START = '2026-12-08 21:24:00'; // 上一条发版长任务已跑 36 分钟
const T_4M32S = T0 + (4 * 60 + 32) * 1000;
const T_START_SQL = '2026-12-08 22:04:32';
const T_SUB_SQL = '2026-12-08 22:04:36';
const T_STEP_SQL = '2026-12-08 22:04:40';

setLanguagePreference('zh');

// ── 1. 节点正忙上一条长任务，新消息 pending / queued / delivered + started_at=null 必须显示排队态 ──
{
  for (const st of ['pending', 'queued', 'delivered'] as const) {
    const waiting = resolveChatWaitingState({
      task: {
        status: st,
        created_at: T0_SQL,
        delivered_at: st === 'delivered' ? T0_SQL : undefined,
        started_at: undefined,
      },
      runtime: 'antigravity-acp',
      sessionStatus: 'working',
      isLatestWaiting: true,
      nowMs: T_4M32S,
    });
    ck(`节点 working 时新消息 status=${st} 且 started_at=null 判定为 queued 且关闭慢启动提示（4m32s 不误报）`,
      waiting?.stage === 'queued' && waiting.showSlowHint === false, waiting);
  }

  // 即使 sessionStatus 尚未轮询刷新为 working，只要 Hub 下发 queue_ahead > 0 或 status=queued 也必须判定为 queued
  const withQueueAhead = resolveChatWaitingState({
    task: {
      status: 'delivered',
      created_at: T0_SQL,
      delivered_at: T0_SQL,
      queue_ahead: 2,
    },
    runtime: 'antigravity-acp',
    sessionStatus: 'idle',
    isLatestWaiting: true,
    nowMs: T_4M32S,
  });
  ck('Hub 下发 queue_ahead > 0 时即便 sessionStatus 仍为 idle 也精确判定为 queued',
    withQueueAhead?.stage === 'queued' && withQueueAhead.queueAhead === 2 && withQueueAhead.showSlowHint === false, withQueueAhead);

  const queuedStatusOnly = resolveChatWaitingState({
    task: {
      status: 'queued',
      created_at: T0_SQL,
    },
    runtime: 'antigravity-acp',
    sessionStatus: 'idle',
    isLatestWaiting: true,
    nowMs: T0 + 15_000,
  });
  ck('status=queued 时即使无 working/queue_ahead 也判定为 queued 且无慢启动提示',
    queuedStatusOnly?.stage === 'queued' && queuedStatusOnly.showSlowHint === false, queuedStatusOnly);

  // 同会话前方有一条已跑 36 分钟的长任务（messages 按 inverted 序：新消息在前、老长任务在后）
  const longReleaseTask = {
    task_id: 't_release_36m',
    status: 'running',
    created_at: T_LONG_START,
    delivered_at: T_LONG_START,
    started_at: T_LONG_START,
    runtime_submitted_at: T_LONG_START,
  };
  const newFollowUp = {
    task_id: 't_followup_queued',
    status: 'delivered',
    created_at: T0_SQL,
    delivered_at: T0_SQL,
  };
  const hasAhead = hasEarlierActiveTaskInMessages([newFollowUp, longReleaseTask], newFollowUp, T_4M32S);
  const notAheadForSelf = hasEarlierActiveTaskInMessages([newFollowUp, longReleaseTask], longReleaseTask, T_4M32S);
  const waitingByEarlier = resolveChatWaitingState({
    task: newFollowUp,
    runtime: 'antigravity-acp',
    sessionStatus: 'idle',
    isLatestWaiting: true,
    hasEarlierActiveTask: hasAhead,
    nowMs: T_4M32S,
  });
  ck('同会话前方有 36 分钟未完成长任务时 hasEarlierActiveTaskInMessages 命中并判定新消息为 queued',
    hasAhead === true
    && notAheadForSelf === false
    && waitingByEarlier?.stage === 'queued'
    && waitingByEarlier.showSlowHint === false, { hasAhead, notAheadForSelf, waitingByEarlier });

  // 前方已撤回的消息不计为排队阻挡
  const recalledEarlier = {
    task_id: 't_recalled_old',
    status: 'delivered',
    created_at: T_LONG_START,
    meta_json: '{"recalled":true}',
  };
  ck('前方已撤回消息不触发误排队',
    hasEarlierActiveTaskInMessages([newFollowUp, recalledEarlier], newFollowUp, T_4M32S) === false);

  // 排队等待 15 分钟（超过 10 分钟 STALE_WAITING_MS）且节点仍在 working → 依然保持 queued，绝不误报正在启动
  const waiting15m = resolveChatWaitingState({
    task: { status: 'delivered', created_at: T0_SQL, delivered_at: T0_SQL },
    runtime: 'antigravity-acp',
    sessionStatus: 'working',
    isLatestWaiting: true,
    nowMs: T0 + 15 * 60 * 1000,
  });
  ck('长任务排队 15 分钟期间仍保持 queued，绝不误报 starting 或慢启动提示',
    waiting15m?.stage === 'queued' && waiting15m.showSlowHint === false, waiting15m);

  // nextSlowHintDelayMs 绝不为 pending/queued/delivered 未启动任务预约 5s 慢启动唤醒定时器
  const delayQueued = nextSlowHintDelayMs([
    { task_id: 't_q1', status: 'delivered', created_at: T0_SQL, delivered_at: T0_SQL },
    { task_id: 't_q2', status: 'queued', created_at: T0_SQL },
    { task_id: 't_q3', status: 'pending', created_at: T0_SQL },
  ], T0 + 1000);
  ck('nextSlowHintDelayMs 跳过未启动的 pending/queued/delivered 任务（返回 null）',
    delayQueued === null, delayQueued);

  // buildRemoteProcessTurn 防御性守卫：即便被传入 queued 等待态，也绝不输出「正在启动 Antigravity」或 slowStartHint
  const queuedTurn = buildRemoteProcessTurn({
    taskId: 't_followup_queued',
    waiting: waitingByEarlier!,
    task: newFollowUp,
    nowMs: T_4M32S,
  });
  const queuedSummary = formatRunningSummary(queuedTurn, T_4M32S);
  ck('buildRemoteProcessTurn 收到 queued 态时输出排队中文案，绝不出现「正在启动」或 slowStartHint',
    queuedTurn.slowStartHint === false
    && queuedTurn.headline === '排队中（前方有任务正在处理）'
    && !queuedTurn.headline.includes('正在启动')
    && !queuedSummary.includes('正在启动')
    && queuedTurn.steps.every(s => !s.label.includes('正在启动')), { queuedTurn, queuedSummary });
}

// ── 2. 新消息转为 running / started_at 非空后正确切到启动态，且计时/5s 慢启动按 started_at 起算 ──
{
  const startedJustNow = {
    task_id: 't_promoted',
    status: 'running',
    created_at: T0_SQL,
    delivered_at: T0_SQL,
    started_at: T_START_SQL, // 排队 4m32s 后终于开始执行
  };
  const at2sAfterStart = resolveChatWaitingState({
    task: startedJustNow,
    runtime: 'antigravity-acp',
    sessionStatus: 'working',
    isLatestWaiting: true,
    nowMs: T_4M32S + 2_000,
  });
  const at5sAfterStart = resolveChatWaitingState({
    task: startedJustNow,
    runtime: 'antigravity-acp',
    sessionStatus: 'working',
    isLatestWaiting: true,
    nowMs: T_4M32S + SLOW_START_HINT_MS,
  });
  const startTurn = buildRemoteProcessTurn({
    taskId: 't_promoted',
    waiting: at2sAfterStart!,
    task: startedJustNow,
    nowMs: T_4M32S + 2_000,
  });
  const startSummary = formatRunningSummary(startTurn, T_4M32S + 2_000);
  ck('排队 4m32s 后切入 running + started_at：启动耗时从 0s 起算（2s 不弹慢启动，满 5s 才弹）',
    at2sAfterStart?.stage === 'starting'
    && at2sAfterStart.showSlowHint === false
    && at2sAfterStart.elapsedMs === 2_000
    && at5sAfterStart?.stage === 'starting'
    && at5sAfterStart.showSlowHint === true
    && startTurn.headline === '正在启动 Antigravity'
    && startSummary.includes('2s')
    && !startSummary.includes('4m'), { at2sAfterStart, at5sAfterStart, startSummary });

  // 仅 started_at 非空（即使轮询 status 滞后为 delivered）也视为本条已启动
  const startedTimestampOnly = resolveChatWaitingState({
    task: {
      status: 'delivered',
      created_at: T0_SQL,
      delivered_at: T0_SQL,
      started_at: T_START_SQL,
    },
    runtime: 'antigravity-acp',
    sessionStatus: 'working',
    isLatestWaiting: true,
    nowMs: T_4M32S + 1_500,
  });
  ck('started_at 非空即使 status 仍滞后为 delivered 也能准确切到 starting',
    startedTimestampOnly?.stage === 'starting' && startedTimestampOnly.showSlowHint === false, startedTimestampOnly);

  // nextSlowHintDelayMs 对 started_at 非空的启动中任务按 started_at 预约 5s 单次唤醒
  const delayAfterStart = nextSlowHintDelayMs([startedJustNow], T_4M32S + 2_000);
  ck('nextSlowHintDelayMs 按 started_at 计算剩余 3s 唤醒延迟',
    delayAfterStart !== null && delayAfterStart >= 3000 && delayAfterStart <= 3100, delayAfterStart);
}

// ── 3. 收到实时步骤或正文输出后正常切换（单调防倒灌 + 终态清理） ──
{
  clearAllChatProcessHistory();
  activateChatProcessScope('scope_6025');
  const overlays = new Map<string, TaskStagePatch>();
  let msgs: any[] = [{
    task_id: 't_flow_6025',
    status: 'delivered',
    created_at: T0_SQL,
    delivered_at: T0_SQL,
    queue_ahead: 1,
  }];

  // 初始排队
  const wQueued = resolveChatWaitingState({
    task: msgs[0],
    runtime: 'antigravity-acp',
    sessionStatus: 'working',
    isLatestWaiting: true,
    nowMs: T0 + 30_000,
  });

  // 收到 running + started_at SSE
  const evStart = parseTaskStageEvent({
    type: 'task_stage',
    task_id: 't_flow_6025',
    from: 'admin',
    to: '通信客户端欧',
    status: 'running',
    started_at: T_START_SQL,
    queue_ahead: 0,
    runtime_submitted_at: null,
    consumed_at: null,
    stage: 'starting',
  })!;
  recordStageOverlay(overlays, evStart);
  msgs = applyTaskStageToMessages(msgs, evStart);
  const wStarting = resolveChatWaitingState({
    task: msgs[0],
    runtime: 'antigravity-acp',
    sessionStatus: 'working',
    isLatestWaiting: true,
    nowMs: T_4M32S + 1_000,
  });

  // 收到实时工具步骤 SSE
  const evTool = parseTaskStageEvent({
    type: 'task_stage',
    task_id: 't_flow_6025',
    from: 'admin',
    to: '通信客户端欧',
    status: 'running',
    started_at: T_START_SQL,
    runtime_submitted_at: T_SUB_SQL,
    consumed_at: null,
    stage: 'tool',
    detail: '调用工具: read_file',
    step_count: 2,
    stage_updated_at: T_STEP_SQL,
  })!;
  recordStageOverlay(overlays, evTool);
  recordRemoteTaskStageStep('scope_6025', evTool.task_id, evTool);
  msgs = applyTaskStageToMessages(msgs, evTool);
  const wTool = resolveChatWaitingState({
    task: msgs[0],
    runtime: 'antigravity-acp',
    sessionStatus: 'working',
    isLatestWaiting: true,
    nowMs: T_4M32S + 10_000,
  });
  const steps = getRemoteTaskStageSteps('scope_6025', 't_flow_6025');
  const toolTurn = buildRemoteProcessTurn({
    taskId: 't_flow_6025',
    waiting: wTool!,
    task: msgs[0],
    remoteSteps: steps,
    nowMs: T_4M32S + 10_000,
  });

  // 陈旧轮询仍返回 delivered + queue_ahead=1 → 叠加表保持 running + started_at + tool，绝不回退成 queued
  const afterStalePoll = applyStageOverlaysToMessages([{
    task_id: 't_flow_6025',
    status: 'delivered',
    created_at: T0_SQL,
    delivered_at: T0_SQL,
    queue_ahead: 1,
  }], overlays);
  const wAfterStale = resolveChatWaitingState({
    task: afterStalePoll[0],
    runtime: 'antigravity-acp',
    sessionStatus: 'working',
    isLatestWaiting: true,
    nowMs: T_4M32S + 12_000,
  });

  // 收到正文输出 → 等待态归 null
  const wReplied = resolveChatWaitingState({
    task: { ...afterStalePoll[0], status: 'replied', result: '已完成发版复核' },
    runtime: 'antigravity-acp',
    sessionStatus: 'idle',
    isLatestWaiting: true,
    nowMs: T_4M32S + 15_000,
  });

  ck('完整流转：queued → starting → thinking(实时步骤) → 陈旧轮询不回退 → replied 归 null',
    wQueued?.stage === 'queued'
    && wStarting?.stage === 'starting'
    && wTool?.stage === 'thinking'
    && toolTurn.slowStartHint === false
    // #6250: 远程工具步骤 `调用工具: read_file` 人话化为「正在读取文件」
    && toolTurn.headline === '正在读取文件'
    && wAfterStale?.stage === 'thinking'
    && afterStalePoll[0].started_at === T_START_SQL
    && wReplied === null, { wQueued, wStarting, wTool, wAfterStale, wReplied });
  clearAllChatProcessHistory();
}

// ── 4. 旧版 Hub / 旧版节点兼容 + 中英双语 i18n 与组件接线守卫 ──
{
  // 旧 Hub / 旧节点：缺少 started_at / queue_ahead / stage，节点空闲时仅显示 delivered（平滑降级，不报错）
  const legacyIdle = resolveChatWaitingState({
    task: { status: 'delivered', created_at: T0_SQL },
    runtime: undefined,
    sessionStatus: 'idle',
    isLatestWaiting: true,
    nowMs: T0 + 3_000,
  });
  const legacyWorking = resolveChatWaitingState({
    task: { status: 'delivered', created_at: T0_SQL },
    runtime: undefined,
    sessionStatus: 'working',
    isLatestWaiting: true,
    nowMs: T0 + 3_000,
  });
  const legacyParsed = parseTaskStageEvent({
    type: 'task_stage',
    task_id: 't_old_hub',
    from: 'admin',
    to: '旧节点',
    status: 'delivered',
  });
  ck('旧版 Hub/旧节点缺省 started_at/queue_ahead/stage 时平滑降级不报错',
    legacyIdle?.stage === 'delivered'
    && legacyWorking?.stage === 'queued'
    && legacyWorking.showSlowHint === false
    && legacyParsed !== null
    && legacyParsed.started_at === null
    && legacyParsed.queue_ahead === null, { legacyIdle, legacyWorking, legacyParsed });

  // 双语 i18n 文案核验
  setLanguagePreference('zh');
  const zhQueued = t('chat.waiting.queued');
  const zhSubQueued = t('chat.waiting.subtitleQueued');
  setLanguagePreference('en');
  const enQueued = t('chat.waiting.queued');
  const enSubQueued = t('chat.waiting.subtitleQueued');
  setLanguagePreference('zh');
  ck('中英双语 i18n 文案齐备（中文为「排队中（前方有任务正在处理）」、英文无中文漏翻）',
    zhQueued === '排队中（前方有任务正在处理）'
    && zhSubQueued.includes('排队中')
    && enQueued.toLowerCase().includes('queued')
    && !/[\u4e00-\u9fff]/.test(enQueued)
    && enSubQueued.toLowerCase().includes('queued')
    && !/[\u4e00-\u9fff]/.test(enSubQueued), { zhQueued, zhSubQueued, enQueued, enSubQueued });

  const root = join(import.meta.dir, '..');
  const chat = readFileSync(join(root, 'src/ChatScreen.tsx'), 'utf8');
  const notice = readFileSync(join(root, 'src/TaskExecutionNotice.tsx'), 'utf8');
  const panel = readFileSync(join(root, 'src/ChatProcessPanel.tsx'), 'utf8');
  ck('ChatScreen / TaskExecutionNotice / ChatProcessPanel 接线与 i18n 守卫',
    chat.includes('hasEarlierActiveTaskInMessages(')
    && chat.includes('chat.waiting.subtitleQueued')
    && notice.includes("waiting.stage === 'queued'")
    && notice.includes("t('chat.waiting.queued')")
    && panel.includes("t('chat.waiting.slowHint')"));
}

console.log(`${pass}/${total} passed`);
process.exit(pass === total ? 0 : 1);
