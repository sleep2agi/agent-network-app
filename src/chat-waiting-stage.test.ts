// #5998 — 聊天等待态分阶段提示（已送达 → 启动中 → 思考中 + 超 5 秒耗时说明 + task_stage SSE 实时推进）
import { readFileSync } from 'node:fs';
import {
  SLOW_START_HINT_MS,
  STALE_WAITING_MS,
  applyStageOverlaysToMessages,
  applyTaskStageToMessages,
  friendlyChatRuntimeName,
  hasEarlierActiveTaskInMessages,
  isExecutingWaitingTask,
  nextSlowHintDelayMs,
  parseHubTimestampMs,
  recordStageOverlay,
  resolveChatWaitingState,
  selectActiveExecutingMessage,
} from './chat-waiting-stage';
import {
  onConversationTaskStage,
  parseTaskStageEvent,
  taskStageMatchesConversation,
} from './reply-wake';

let passed = 0;
let total = 0;
function ck(name: string, ok: boolean, detail?: string) {
  total++;
  if (ok) {
    passed++;
    console.log(`PASS: ${name}`);
  } else {
    console.error(`FAIL: ${name}${detail ? ` (${detail})` : ''}`);
  }
}

// ── 1. Friendly runtime name mapping (zero internal IDs) ──
ck('maps antigravity / agy variants to Antigravity',
  friendlyChatRuntimeName('antigravity') === 'Antigravity'
  && friendlyChatRuntimeName('antigravity-acp') === 'Antigravity'
  && friendlyChatRuntimeName('antigravity-sdk') === 'Antigravity'
  && friendlyChatRuntimeName('agy') === 'Antigravity'
  && friendlyChatRuntimeName('agy-acp') === 'Antigravity'
  && friendlyChatRuntimeName('agy_acp') === 'Antigravity');

ck('maps claude / codex / opencode / grok variants to friendly names',
  friendlyChatRuntimeName('claude') === 'Claude'
  && friendlyChatRuntimeName('claude-code') === 'Claude'
  && friendlyChatRuntimeName('codex') === 'Codex'
  && friendlyChatRuntimeName('codex-cli') === 'Codex'
  && friendlyChatRuntimeName('opencode') === 'OpenCode'
  && friendlyChatRuntimeName('opencode-sdk') === 'OpenCode'
  && friendlyChatRuntimeName('grok') === 'Grok'
  && friendlyChatRuntimeName('grok-bot') === 'Grok');

ck('unknown internal runtime IDs return null (never leaked to UI)',
  friendlyChatRuntimeName('custom-internal-acp-v9') === null
  && friendlyChatRuntimeName('node_runner_01') === null
  && friendlyChatRuntimeName('') === null
  && friendlyChatRuntimeName(null) === null
  && friendlyChatRuntimeName(undefined) === null);

// ── 2. Timestamp-first stage resolution (ANet负责人 hard requirement) ──
const T0 = Date.UTC(2026, 11, 6, 13, 20, 0);
const T0_SQL = '2026-12-06 13:20:00';
const T1_SQL = '2026-12-06 13:20:01';
const T2_SQL = '2026-12-06 13:20:09';

// #6824 The consumption receipt can arrive before the next stage push.
for (const runtime of ['codex-sdk', 'codex-app-server', 'antigravity-acp', 'grok-build-acp']) {
  const task = { status: 'running', stage: 'starting' as const, detail: '正在准备副会话 2', started_at: T1_SQL };
  const before = resolveChatWaitingState({ task, runtime, nowMs: T0 + 1200 });
  const active = { ...task, consumed_at: T2_SQL };
  const after = resolveChatWaitingState({ task: active, runtime, nowMs: T0 + 9200 });
  const work = resolveChatWaitingState({
    task: { ...active, stage: 'tool', detail: '正在核对工单' }, runtime, nowMs: T0 + 9400,
  });
  ck(runtime + ' keeps setup before consumption and clears only stale setup after it',
    before?.stage === 'starting' && before.detail === task.detail
      && after?.stage === 'thinking' && after.detail === null && work?.detail === '正在核对工单');
}

ck('parses SQLite UTC and ISO timestamps cleanly',
  parseHubTimestampMs(T0_SQL) === T0
  && parseHubTimestampMs('2026-12-06T13:20:00Z') === T0
  && parseHubTimestampMs('2026-12-06T13:20:00.000Z') === T0
  && parseHubTimestampMs(' ') === null
  && parseHubTimestampMs(undefined) === null);

{
  const r = resolveChatWaitingState({
    task: { status: 'delivered', created_at: T0_SQL, delivered_at: T0_SQL },
    runtime: 'agy-acp',
    sessionStatus: 'idle',
    isLatestWaiting: true,
    nowMs: T0 + 1000,
  });
  ck('fresh delivered task → delivered stage, no slow hint',
    r?.stage === 'delivered' && r.runtimeName === 'Antigravity' && r.showSlowHint === false);
}

{
  const r = resolveChatWaitingState({
    task: { status: 'acked', created_at: T0_SQL, delivered_at: T0_SQL },
    runtime: 'agy-acp',
    sessionStatus: 'idle',
    isLatestWaiting: true,
    nowMs: T0 + 1200,
  });
  ck('acked task → starting stage with friendly runtime name',
    r?.stage === 'starting' && r.runtimeName === 'Antigravity' && r.showSlowHint === false);
}

{
  // #6006 根治假「正在启动」：runtime_submitted_at 已落盘表示冷启动已结束，哪怕老 .238 节点未写 consumed_at 也应切为 thinking 并关闭慢启动提示
  const r = resolveChatWaitingState({
    task: { status: 'delivered', created_at: T0_SQL, delivered_at: T0_SQL, runtime_submitted_at: T1_SQL },
    runtime: 'claude-code',
    sessionStatus: 'idle',
    isLatestWaiting: true,
    nowMs: T0 + 6000,
  });
  ck('runtime_submitted_at overrides stale status=delivered → thinking without slow hint (#6006)',
    r?.stage === 'thinking' && r.runtimeName === 'Claude' && r.showSlowHint === false);
}

{
  // ANet负责人 hard rule: consumed_at overrides stale pre-update status='delivered' or 'acked'
  const r1 = resolveChatWaitingState({
    task: { status: 'delivered', created_at: T0_SQL, runtime_submitted_at: T1_SQL, consumed_at: T2_SQL },
    runtime: 'agy-acp',
    sessionStatus: 'working',
    isLatestWaiting: true,
    nowMs: T0 + 10000,
  });
  const r2 = resolveChatWaitingState({
    task: { status: 'acked', created_at: T0_SQL, consumed_at: T2_SQL },
    runtime: 'agy-acp',
    sessionStatus: 'idle',
    isLatestWaiting: true,
    nowMs: T0 + 3000,
  });
  ck('consumed_at overrides stale status=delivered/acked → thinking without slow hint',
    r1?.stage === 'thinking' && r1.showSlowHint === false
    && r2?.stage === 'thinking' && r2.showSlowHint === false);
}

{
  // showSlowHint strictly limited to true cold-start stage === 'starting' (no runtime_submitted_at yet)
  const deliveredAfter5s = resolveChatWaitingState({
    task: { status: 'delivered', created_at: T0_SQL, delivered_at: T0_SQL },
    runtime: 'agy-acp',
    sessionStatus: 'idle',
    isLatestWaiting: true,
    nowMs: T0 + 12000,
  });
  const startingAfter5s = resolveChatWaitingState({
    task: { status: 'acked', created_at: T0_SQL, delivered_at: T0_SQL },
    runtime: 'agy-acp',
    sessionStatus: 'working',
    isLatestWaiting: true,
    nowMs: T0 + 12000,
  });
  const thinkingAfter5s = resolveChatWaitingState({
    task: { status: 'running', created_at: T0_SQL, runtime_submitted_at: T1_SQL, consumed_at: T2_SQL },
    runtime: 'agy-acp',
    sessionStatus: 'working',
    isLatestWaiting: true,
    nowMs: T0 + 12000,
  });
  ck('showSlowHint only appears in true starting stage (>5s), hidden in delivered and thinking',
    deliveredAfter5s?.stage === 'delivered' && deliveredAfter5s.showSlowHint === false
    && startingAfter5s?.stage === 'starting' && startingAfter5s.showSlowHint === true
    && thinkingAfter5s?.stage === 'thinking' && thinkingAfter5s.showSlowHint === false);
}

{
  // #6006: runtime_submitted_at + working without consumed_at (old .238 node) immediately enters thinking with no slow hint
  const r = resolveChatWaitingState({
    task: { status: 'running', created_at: T0_SQL, runtime_submitted_at: T1_SQL },
    runtime: 'agy-acp',
    sessionStatus: 'working',
    isLatestWaiting: true,
    nowMs: T0 + 7000,
  });
  ck('runtime_submitted_at + working without consumed_at switches to thinking (#6006 old node fix)',
    r?.stage === 'thinking' && r.showSlowHint === false);
}

{
  // #6025: Node working while this message is still delivered + started_at=null means the message is queued, NOT starting
  const latest = resolveChatWaitingState({
    task: { status: 'delivered', created_at: T0_SQL },
    runtime: 'codex-cli',
    sessionStatus: 'working',
    isLatestWaiting: true,
    nowMs: T0 + 2000,
  });
  const older = resolveChatWaitingState({
    task: { status: 'delivered', created_at: T0_SQL },
    runtime: 'codex-cli',
    sessionStatus: 'working',
    isLatestWaiting: false,
    nowMs: T0 + 2000,
  });
  ck('sessionStatus=working marks latest unstarted delivered task as queued (never starting), leaves older tasks delivered (#6025)',
    latest?.stage === 'queued' && latest.showSlowHint === false && latest.runtimeName === 'Codex' && older?.stage === 'delivered');
}

{
  // Slow-start hint boundary (true cold-start before runtime_submitted_at): 4999ms false, 5000ms true, >=10m stale false, offline false
  const at4999 = resolveChatWaitingState({
    task: { status: 'acked', created_at: T0_SQL },
    runtime: 'agy',
    sessionStatus: 'working',
    isLatestWaiting: true,
    nowMs: T0 + SLOW_START_HINT_MS - 1,
  });
  const at5000 = resolveChatWaitingState({
    task: { status: 'acked', created_at: T0_SQL },
    runtime: 'agy',
    sessionStatus: 'working',
    isLatestWaiting: true,
    nowMs: T0 + SLOW_START_HINT_MS,
  });
  const stale = resolveChatWaitingState({
    task: { status: 'running', created_at: T0_SQL },
    runtime: 'agy',
    sessionStatus: 'working',
    isLatestWaiting: true,
    nowMs: T0 + STALE_WAITING_MS + 1000,
  });
  const offline = resolveChatWaitingState({
    task: { status: 'acked', created_at: T0_SQL },
    runtime: 'agy',
    sessionStatus: 'offline',
    isLatestWaiting: true,
    nowMs: T0 + 15000,
  });
  ck('slow-start hint respects 5s floor, 10m stale ceiling, and offline guard',
    at4999?.showSlowHint === false
    && at5000?.showSlowHint === true
    && stale?.showSlowHint === false
    && offline?.showSlowHint === false);
}

{
  // Terminal states
  const replied = resolveChatWaitingState({ task: { status: 'replied', result: 'ok', created_at: T0_SQL }, nowMs: T0 + 10000 });
  const failed = resolveChatWaitingState({ task: { status: 'failed', consumed_at: T2_SQL, created_at: T0_SQL }, nowMs: T0 + 10000 });
  const cancelled = resolveChatWaitingState({ task: { status: 'cancelled', consumed_at: T2_SQL, created_at: T0_SQL }, nowMs: T0 + 10000 });
  ck('terminal tasks return null / failed / ended without slow hint',
    replied === null
    && failed?.stage === 'failed' && failed.showSlowHint === false
    && cancelled?.stage === 'ended' && cancelled.showSlowHint === false);
}

// ── 3. Next slow-hint timer wake delay (zero idle polling) ──
{
  const delay1 = nextSlowHintDelayMs(
    [{ task_id: 't1', status: 'acked', created_at: T0_SQL }],
    T0 + 1200,
  );
  const delay2 = nextSlowHintDelayMs(
    [{ task_id: 't1', status: 'acked', created_at: T0_SQL }],
    T0 + 5500,
  );
  const delay3 = nextSlowHintDelayMs(
    [{ task_id: 't1', status: 'replied', result: 'hi', created_at: T0_SQL }],
    T0 + 1000,
  );
  const delaySubmitted = nextSlowHintDelayMs(
    [{ task_id: 't1', status: 'acked', created_at: T0_SQL, runtime_submitted_at: T1_SQL }],
    T0 + 1200,
  );
  const delayThinking = nextSlowHintDelayMs(
    [{ task_id: 't1', status: 'running', created_at: T0_SQL, runtime_submitted_at: T1_SQL, consumed_at: T2_SQL }],
    T0 + 1200,
  );
  ck('nextSlowHintDelayMs schedules single wakeup before 5s and skips submitted / thinking / >=5s / replied',
    delay1 !== null && delay1 >= 3800 && delay1 <= 3900
    && delay2 === null
    && delay3 === null
    && delaySubmitted === null
    && delayThinking === null);
}

// ── 4. task_stage SSE parsing, subscription, and monotonic message merge ──
{
  const ev = parseTaskStageEvent({
    type: 'task_stage',
    task_id: 't_5998',
    from: 'admin',
    to: '主苹果运维鸽',
    status: 'acked',
    runtime_submitted_at: T1_SQL,
    consumed_at: null,
  });
  ck('parseTaskStageEvent parses valid Hub payload and rejects malformed frames',
    ev !== null
    && ev.task_id === 't_5998'
    && ev.runtime_submitted_at === T1_SQL
    && ev.consumed_at === null
    && parseTaskStageEvent({ type: 'new_reply', task_id: 't1' }) === null
    && parseTaskStageEvent({ type: 'task_stage', task_id: '', to: 'a', status: 'acked' }) === null);

  ck('taskStageMatchesConversation matches by to alias or shown task_id',
    ev !== null
    && taskStageMatchesConversation(ev, '主苹果运维鸽')
    && !taskStageMatchesConversation(ev, '其他节点')
    && taskStageMatchesConversation(ev, '其他节点', id => id === 't_5998'));
}

{
  // Monotonic full sequence: delivered → acked → running → runtime_submitted (stale status='acked') → consumed (stale status='acked')
  const overlays = new Map();
  let msgs: any[] = [{ task_id: 't_seq', status: 'delivered', created_at: T0_SQL, content: 'hello' }];

  const s1 = parseTaskStageEvent({ type: 'task_stage', task_id: 't_seq', from: 'u', to: 'a', status: 'acked', runtime_submitted_at: null, consumed_at: null })!;
  recordStageOverlay(overlays, s1);
  msgs = applyTaskStageToMessages(msgs, s1);
  ck('stage 1 acked updates status monotonically', msgs[0].status === 'acked');

  const s2 = parseTaskStageEvent({ type: 'task_stage', task_id: 't_seq', from: 'u', to: 'a', status: 'running', runtime_submitted_at: null, consumed_at: null })!;
  recordStageOverlay(overlays, s2);
  msgs = applyTaskStageToMessages(msgs, s2);
  ck('stage 2 running updates status', msgs[0].status === 'running');

  const s3 = parseTaskStageEvent({ type: 'task_stage', task_id: 't_seq', from: 'u', to: 'a', status: 'acked', runtime_submitted_at: T1_SQL, consumed_at: null })!;
  recordStageOverlay(overlays, s3);
  msgs = applyTaskStageToMessages(msgs, s3);
  ck('stage 3 runtime_submitted with stale status=acked preserves status=running and stamps runtime_submitted_at',
    msgs[0].status === 'running' && msgs[0].runtime_submitted_at === T1_SQL);

  const s4 = parseTaskStageEvent({ type: 'task_stage', task_id: 't_seq', from: 'u', to: 'a', status: 'acked', runtime_submitted_at: T1_SQL, consumed_at: T2_SQL })!;
  recordStageOverlay(overlays, s4);
  msgs = applyTaskStageToMessages(msgs, s4);
  ck('stage 4 consumed with stale status=acked preserves status=running and stamps consumed_at',
    msgs[0].status === 'running' && msgs[0].runtime_submitted_at === T1_SQL && msgs[0].consumed_at === T2_SQL);

  // Stale poll returning old snapshot must NOT regress timestamps
  const polledStale = [{ task_id: 't_seq', status: 'delivered', created_at: T0_SQL, content: 'hello' }];
  const overlaid = applyStageOverlaysToMessages(polledStale, overlays);
  ck('stale poll overlay preserves monotonic status & runtime timestamps (no backwards flicker)',
    overlaid[0].status === 'running' && overlaid[0].runtime_submitted_at === T1_SQL && overlaid[0].consumed_at === T2_SQL);

  // Terminal reply clears overlay and is never mutated by late task_stage
  const repliedPoll = [{ task_id: 't_seq', status: 'replied', result: 'done!', created_at: T0_SQL, content: 'hello' }];
  const afterReply = applyStageOverlaysToMessages(repliedPoll, overlays);
  const afterLate = applyTaskStageToMessages(afterReply, s4);
  ck('terminal reply ignores late task_stage and cleans overlay',
    afterReply[0].status === 'replied' && afterLate === afterReply && !overlays.has('t_seq'));
}

{
  // Shared SSE stream subscription via onConversationTaskStage
  const opened: any[] = [];
  const fakeOpen = (_cfg: any, netId: string, handlers: any) => {
    const s = { netId, handlers, closed: false };
    opened.push(s);
    return () => { s.closed = true; };
  };
  const seen: any[] = [];
  const off = onConversationTaskStage(
    { serverUrl: 'https://hub.test', token: 'utok_1', networkId: 'net_1' },
    '主苹果运维鸽',
    ev => seen.push(ev),
    { open: fakeOpen },
  );
  opened[0].handlers.onEvent({ type: 'task_stage', task_id: 't1', from: 'u', to: '主苹果运维鸽', status: 'acked', runtime_submitted_at: T1_SQL, consumed_at: null });
  opened[0].handlers.onEvent({ type: 'task_stage', task_id: 't2', from: 'u', to: '其他节点', status: 'acked', runtime_submitted_at: null, consumed_at: null });
  opened[0].handlers.onEvent({ type: 'new_reply', task_id: 't1', from: '主苹果运维鸽' });
  off();
  ck('onConversationTaskStage delivers matching task_stage events and cleans up',
    seen.length === 1 && seen[0].task_id === 't1' && opened[0].closed);
}

// ── 5. Wiring guards ──
{
  const chat = readFileSync(new URL('./ChatScreen.tsx', import.meta.url), 'utf8');
  const notice = readFileSync(new URL('./TaskExecutionNotice.tsx', import.meta.url), 'utf8');
  const i18nChat = readFileSync(new URL('./i18n-chat.ts', import.meta.url), 'utf8');
  ck('ChatScreen wires onConversationTaskStage and chatMode TaskExecutionNotice',
    chat.includes('onConversationTaskStage(')
    && chat.includes('<TaskExecutionNotice')
    && chat.includes('chatMode')
    && !chat.includes('fetchTaskInspection'));
  ck('TaskExecutionNotice supports chatMode staged copy & slow-start hint via i18n',
    notice.includes('resolveChatWaitingState')
    && notice.includes('chat.waiting.slowHint')
    && notice.includes('chat-waiting-stage-'));
  ck('i18n-chat defines all required #5998 waiting copy keys',
    i18nChat.includes("'chat.waiting.delivered'")
    && i18nChat.includes("'chat.waiting.starting'")
    && i18nChat.includes("'chat.waiting.startingGeneric'")
    && i18nChat.includes("'chat.waiting.thinking'")
    && i18nChat.includes("'chat.waiting.slowHint'")
    && i18nChat.includes('这类 AI 启动较慢，通常 10–30 秒'));
}

// ── 6. #6056 解耦「正在执行消息」与「最新排队消息」 ──
{
  const msgA = {
    task_id: 't_exec_1',
    status: 'running',
    created_at: T0_SQL,
    delivered_at: T0_SQL,
    started_at: T0_SQL,
    runtime_submitted_at: T1_SQL,
    consumed_at: T2_SQL,
    stage: 'tool' as const,
    detail: '正在检查构建产物',
    step_count: 6,
  };
  const msgB = {
    task_id: 't_queue_2',
    status: 'delivered',
    created_at: T2_SQL,
    delivered_at: T2_SQL,
    started_at: undefined,
    runtime_submitted_at: undefined,
    consumed_at: undefined,
    stage: null,
    detail: null,
    step_count: null,
  };
  const msgFailedNewer = {
    task_id: 't_failed_3',
    status: 'failed',
    created_at: T2_SQL,
    delivered_at: T2_SQL,
  };

  // Messages are ordered newest-first in ChatScreen
  const picked = selectActiveExecutingMessage([msgB, msgA]);
  ck('#6056 selectActiveExecutingMessage locks onto running msgA even when newer msgB is queued ahead in array',
    isExecutingWaitingTask(msgA) === true
    && isExecutingWaitingTask(msgB) === false
    && picked?.task_id === 't_exec_1');

  const pickedOverTerminal = selectActiveExecutingMessage([msgFailedNewer, msgB, msgA]);
  ck('#6056 selectActiveExecutingMessage ignores newer terminal failed/cancelled rows and keeps running msgA',
    pickedOverTerminal?.task_id === 't_exec_1');

  const msgA2 = {
    task_id: 't_exec_2',
    status: 'running',
    created_at: T1_SQL,
    delivered_at: T1_SQL,
    started_at: T1_SQL,
    runtime_submitted_at: T2_SQL,
  };
  ck('#6056 when multiple tasks are executing, selectActiveExecutingMessage picks the earliest started one',
    selectActiveExecutingMessage([msgA2, msgA])?.task_id === 't_exec_1');

  const msgQ1 = { task_id: 't_q1', status: 'delivered', created_at: T0_SQL, delivered_at: T0_SQL };
  const msgQ2 = { task_id: 't_q2', status: 'delivered', created_at: T1_SQL, delivered_at: T1_SQL };
  ck('#6056 when no task has started yet, selectActiveExecutingMessage falls back to latest waiting message',
    selectActiveExecutingMessage([msgQ2, msgQ1])?.task_id === 't_q2');

  const nowMs = T0 + 20_000;
  const stateA = resolveChatWaitingState({
    task: msgA,
    runtime: 'opencode-cli',
    sessionStatus: 'working',
    isLatestWaiting: true,
    hasEarlierActiveTask: hasEarlierActiveTaskInMessages([msgB, msgA], msgA, nowMs),
    nowMs,
  });
  const stateB = resolveChatWaitingState({
    task: msgB,
    runtime: 'opencode-cli',
    sessionStatus: 'working',
    isLatestWaiting: true,
    hasEarlierActiveTask: hasEarlierActiveTaskInMessages([msgB, msgA], msgB, nowMs),
    nowMs,
  });
  ck('#6056 msgA resolves to thinking with detail while msgB independently resolves to queued',
    stateA?.stage === 'thinking' && stateA.detail === '正在检查构建产物'
    && stateB?.stage === 'queued' && stateB.showSlowHint === false);
}

console.log(`\n${passed}/${total} passed`);
if (passed !== total) process.exit(1);
