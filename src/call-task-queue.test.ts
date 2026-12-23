import { strict as assert } from 'node:assert';
import { readFileSync } from 'node:fs';
import { CallSession, type LiveView } from './call-session';
import type { CallSpeech } from './call-media';
import type { CallTarget, CallTransport } from './call-tasks';
import {
  CALL_QUEUE_RECONCILE_INTERVAL_MS,
  CallTaskQueue,
  fetchNodeCallQueue,
  formatCallStageLabel,
  parseHubCallQueueItem,
  sanitizeCallTaskTitle,
  type CallQueueFetchResult,
  type HubCallQueueResponse,
} from './call-task-queue';
import type { LocalIpcEvent } from './local-ipc';
import type { TaskStageEvent } from './reply-wake';

let passed = 0;
let total = 0;
function check(name: string, fn: () => void) {
  total++;
  fn();
  passed++;
  console.log(`  ✓ ${name}`);
}
async function checkAsync(name: string, fn: () => Promise<void>) {
  total++;
  await fn();
  passed++;
  console.log(`  ✓ ${name}`);
}

const target: CallTarget = {
  cfg: { networkId: 'net_1', serverUrl: 'https://hub.example', token: 'utok_secret_sample', username: 'admin' },
  nodeId: 'n_pigeon',
  alias: '通信鸽',
};

// 1. Title sanitization & stage labels
check('sanitizeCallTaskTitle strips wrapper header, [alias] tags, bare /api/files/<id>, and caps length', () => {
  assert.equal(
    sanitizeCallTaskTitle('收到来自 通信鸽 的任务：\n[通信鸽] 排查线上 /api/files/f_abc123?network_id=net_1 报错详情'),
    '排查线上 报错详情',
  );
  assert.equal(
    sanitizeCallTaskTitle('[agent] 查看截图 ![图1](https://hub.example/api/files/f_xyz789) 并总结'),
    '查看截图 图1 并总结',
  );
  assert.equal(sanitizeCallTaskTitle('   /api/files/f_only_file  '), '后台任务');
  const long = sanitizeCallTaskTitle('一'.repeat(80));
  assert.equal(Array.from(long).length, 60);
  assert.ok(long.endsWith('…'));
});

check('formatCallStageLabel maps queued, working stages, tool step count, and terminal states', () => {
  assert.equal(formatCallStageLabel({ status: 'queued', stage: null, queuePosition: 2 }), '排队中 #2');
  assert.equal(formatCallStageLabel({ status: 'queued', stage: null, queuePosition: null }), '排队中');
  assert.equal(formatCallStageLabel({ status: 'working', stage: 'starting' }), '启动中');
  assert.equal(formatCallStageLabel({ status: 'working', stage: 'thinking' }), '思考中');
  assert.equal(formatCallStageLabel({ status: 'working', stage: 'tool', stepCount: 4 }), '调用工具(4)');
  assert.equal(formatCallStageLabel({ status: 'working', stage: 'tool', stepCount: null }), '调用工具');
  assert.equal(formatCallStageLabel({ status: 'working', stage: 'responding' }), '生成回复');
  assert.equal(formatCallStageLabel({ status: 'done', stage: null }), '已完成');
  assert.equal(formatCallStageLabel({ status: 'error', stage: null }), '执行失败');
});

// 2. Hub snapshot parsing (#6645 JSON contract 1:1) & queued startedAtMs === null
check('parseHubCallQueueItem & ingestHubSnapshot align with #6645 contract and keep queued startedAtMs === null', () => {
  let clock = 1_766_500_000_000;
  const q = new CallTaskQueue({ target, now: () => clock });
  const payload: HubCallQueueResponse = {
    ok: true,
    node_id: 'n_pigeon',
    node_alias: '通信鸽',
    server_time: '2026-12-23T10:10:00.000Z',
    summary: { active_count: 3, working_count: 2, queued_count: 1, outbound_active_count: 1, recent_done_count: 1 },
    items: [
      {
        task_id: 't_in_work',
        title: '[通信鸽] 整理发版清单 /api/files/f_12345678',
        direction: 'inbound',
        queue_state: 'working',
        raw_status: 'running',
        queue_position: null,
        target_node_id: 'n_pigeon',
        target_alias: '通信鸽',
        from_alias: 'admin',
        created_at: '2026-12-23T10:00:00.000Z',
        started_at: '2026-12-23T10:00:03.000Z',
        completed_at: null,
        stage: 'tool',
        stage_detail: '查询任务列表',
        step_count: 3,
        stage_updated_at: '2026-12-23T10:00:15.000Z',
        progress: 60,
      },
      {
        task_id: 't_in_queue',
        title: '复核 Android 打包日志',
        direction: 'inbound',
        queue_state: 'queued',
        raw_status: 'delivered',
        queue_position: 1,
        target_node_id: 'n_pigeon',
        target_alias: '通信鸽',
        from_alias: 'admin',
        created_at: '2026-12-23T10:01:00.000Z',
        started_at: null,
        completed_at: null,
        stage: null,
        stage_detail: null,
        step_count: null,
        stage_updated_at: null,
        progress: null,
      },
      {
        task_id: 't_out_work',
        title: '实现 CallTaskQueue PR2',
        direction: 'outbound',
        queue_state: 'working',
        raw_status: 'running',
        queue_position: null,
        target_node_id: 'n_pigeon3',
        target_alias: '通信鸽3号',
        from_alias: '通信鸽',
        created_at: '2026-12-23T10:02:00.000Z',
        started_at: '2026-12-23T10:02:04.000Z',
        completed_at: null,
        stage: 'thinking',
        stage_detail: null,
        step_count: 1,
        stage_updated_at: '2026-12-23T10:02:10.000Z',
        progress: null,
      },
      {
        task_id: 't_done',
        title: '检查 CI 状态',
        direction: 'inbound',
        queue_state: 'done',
        raw_status: 'replied',
        queue_position: null,
        target_node_id: 'n_pigeon',
        target_alias: '通信鸽',
        from_alias: 'admin',
        created_at: '2026-12-23T09:58:00.000Z',
        started_at: '2026-12-23T09:58:02.000Z',
        completed_at: '2026-12-23T09:59:00.000Z',
        stage: null,
        stage_detail: null,
        step_count: 2,
        stage_updated_at: '2026-12-23T09:59:00.000Z',
        progress: 100,
      },
    ],
  };

  q.ingestHubSnapshot(payload);
  const snap = q.getSnapshot();
  assert.deepEqual(snap.summary, {
    activeCount: 3,
    workingCount: 2,
    queuedCount: 1,
    outboundCount: 1,
    recentDoneCount: 1,
  });
  assert.equal(snap.items.length, 4);
  const inWork = snap.items.find(i => i.taskId === 't_in_work')!;
  assert.equal(inWork.title, '整理发版清单');
  assert.equal(inWork.stageLabel, '调用工具(3)');
  assert.equal(inWork.progress, 60);
  assert.equal(inWork.startedAtMs, Date.parse('2026-12-23T10:00:03.000Z'));

  const inQueue = snap.items.find(i => i.taskId === 't_in_queue')!;
  assert.equal(inQueue.status, 'queued');
  assert.equal(inQueue.queuePosition, 1);
  assert.equal(inQueue.startedAtMs, null, 'queued task must expose startedAtMs === null');
  assert.equal(inQueue.progress, null, 'never fabricate progress percentage');
  assert.equal(inQueue.stageLabel, '排队中 #1');

  const outWork = snap.items.find(i => i.taskId === 't_out_work')!;
  assert.equal(outWork.direction, 'outbound');
  assert.equal(outWork.targetAlias, '通信鸽3号');
  assert.equal(outWork.stageLabel, '思考中');
  assert.equal(snap.spotlightTaskId, 't_in_work');

  // Even if a broken payload passed started_at for a queued item, parser forces startedAtMs === null.
  const forcedNull = parseHubCallQueueItem({
    task_id: 't_guard',
    queue_state: 'queued',
    queue_position: 2,
    started_at: '2026-12-23T10:00:00.000Z',
  }, '通信鸽', clock)!;
  assert.equal(forcedNull.startedAtMs, null);
  q.close();
});

// 3. Optimistic task_dispatched merge + SSE task_stage + Local IPC real-time progression
check('merges optimistic task_dispatched, /events SSE task_stage, and Local IPC steps monotonically', () => {
  let clock = 1_766_500_000_000;
  let hubHandlers: { onTaskStage: (ev: TaskStageEvent) => void; onTaskCompleted: (id: string, s: 'done' | 'error') => void } | null = null;
  let ipcHandler: ((ev: LocalIpcEvent) => void) | null = null;
  let hubUnsubbed = false;
  let ipcUnsubbed = false;

  const q = new CallTaskQueue({
    target,
    now: () => clock,
    sources: {
      subscribeHubEvents: h => { hubHandlers = h; return () => { hubUnsubbed = true; }; },
      subscribeLocalIpc: h => { ipcHandler = h; return () => { ipcUnsubbed = true; }; },
    },
  });
  q.start(clock);

  // Optimistic queued dispatch
  q.ingestDispatched({
    task_id: 't_opt_1',
    task: '核对今日构建产物',
    summary: '核对今日构建产物',
    alias: '通信鸽',
    node_id: 'n_pigeon',
    status: 'queued',
    idempotent_replay: false,
  });
  let snap = q.getSnapshot();
  assert.equal(snap.items.length, 1);
  assert.equal(snap.items[0].status, 'queued');
  assert.equal(snap.items[0].startedAtMs, null);
  assert.equal(snap.spotlightTaskId, 't_opt_1');

  // Hub snapshot arrives right away before DB catches up -> optimistic grace keeps t_opt_1
  clock += 1_000;
  q.ingestHubSnapshot({ ok: true, node_alias: '通信鸽', items: [] });
  assert.equal(q.getSnapshot().items.length, 1, 'optimistic grace keeps newly dispatched task');

  // SSE task_stage promotes t_opt_1 into working with consumed_at + thinking
  clock += 1_000;
  hubHandlers!.onTaskStage({
    type: 'task_stage',
    task_id: 't_opt_1',
    from: 'admin',
    to: '通信鸽',
    status: 'running',
    runtime_submitted_at: null,
    consumed_at: new Date(clock).toISOString(),
    stage: 'thinking',
    detail: '分析构建日志',
    step_count: 1,
    stage_updated_at: new Date(clock).toISOString(),
  });
  snap = q.getSnapshot();
  assert.equal(snap.items[0].status, 'working');
  assert.equal(snap.items[0].startedAtMs, clock);
  assert.equal(snap.items[0].stageLabel, '思考中');

  // Local IPC advances tool step count and redacts paths/secrets
  clock += 1_000;
  ipcHandler!({
    seq: 1,
    ts: new Date(clock).toISOString(),
    taskId: 't_opt_1',
    kind: 'tool_start',
    data: { tool: 'read_file /Users/alice/secret.env token=utok_abcdef123456' },
  });
  snap = q.getSnapshot();
  assert.equal(snap.items[0].stage, 'tool');
  assert.equal(snap.items[0].stepCount, 2);
  assert.equal(snap.items[0].stageLabel, '调用工具(2)');
  assert.ok(!snap.items[0].stageDetail?.includes('utok_abcdef123456'), 'secret redacted from stageDetail');

  // Stale Hub snapshot with older stage_updated_at must not regress Local IPC stepCount
  q.ingestHubSnapshot({
    ok: true,
    node_alias: '通信鸽',
    items: [{
      task_id: 't_opt_1',
      title: '核对今日构建产物',
      direction: 'inbound',
      queue_state: 'working',
      started_at: new Date(clock - 1_000).toISOString(),
      stage: 'thinking',
      step_count: 1,
      stage_updated_at: new Date(clock - 1_000).toISOString(),
    }],
  });
  assert.equal(q.getSnapshot().items[0].stageLabel, '调用工具(2)');

  // Outbound SSE task_stage creates outbound tracked task
  hubHandlers!.onTaskStage({
    type: 'task_stage',
    task_id: 't_sub_3',
    from: '通信鸽',
    to: '通信鸽3号',
    status: 'delivered',
    queue_ahead: 1,
    runtime_submitted_at: null,
    consumed_at: null,
    stage: null,
    detail: null,
    step_count: null,
    stage_updated_at: new Date(clock).toISOString(),
  });
  snap = q.getSnapshot();
  assert.equal(snap.summary.outboundCount, 1);
  const outItem = snap.items.find(i => i.taskId === 't_sub_3')!;
  assert.equal(outItem.direction, 'outbound');
  assert.equal(outItem.targetAlias, '通信鸽3号');
  assert.equal(outItem.queuePosition, 2);
  assert.equal(outItem.startedAtMs, null);

  // Local IPC text_delta -> responding, then task_completed -> done
  clock += 500;
  ipcHandler!({ seq: 2, ts: new Date(clock).toISOString(), taskId: null, kind: 'text_delta', data: {} });
  assert.equal(q.getSnapshot().items.find(i => i.taskId === 't_opt_1')!.stageLabel, '生成回复');
  clock += 500;
  ipcHandler!({ seq: 3, ts: new Date(clock).toISOString(), taskId: 't_opt_1', kind: 'task_completed', data: { failed: false } });
  assert.equal(q.getSnapshot().items.find(i => i.taskId === 't_opt_1')!.status, 'done');

  // Late non-terminal SSE cannot regress done task back to working
  hubHandlers!.onTaskStage({
    type: 'task_stage',
    task_id: 't_opt_1',
    from: 'admin',
    to: '通信鸽',
    status: 'running',
    runtime_submitted_at: null,
    consumed_at: new Date(clock + 1000).toISOString(),
    stage: 'tool',
    detail: null,
    step_count: 9,
    stage_updated_at: new Date(clock + 1000).toISOString(),
  });
  assert.equal(q.getSnapshot().items.find(i => i.taskId === 't_opt_1')!.status, 'done');

  q.close();
  assert.equal(hubUnsubbed, true);
  assert.equal(ipcUnsubbed, true);
});

// 4. Shared dual-mode view state (fullscreen <-> bar, drawer, smart spotlight & manual pin)
check('maintains shared viewMode, queueDrawerOpen, and smart spotlight across fullscreen and bar modes', () => {
  const q = new CallTaskQueue({ target, defaultViewMode: 'fullscreen' });
  assert.equal(q.getSnapshot().viewMode, 'fullscreen');
  assert.equal(q.getSnapshot().queueDrawerOpen, false);

  q.ingestDispatched({ task_id: 'a', task: '任务A', summary: '任务A', alias: '通信鸽', node_id: 'n_pigeon', status: 'delivered', idempotent_replay: false });
  q.ingestDispatched({ task_id: 'b', task: '任务B', summary: '任务B', alias: '通信鸽', node_id: 'n_pigeon', status: 'queued', idempotent_replay: false });
  assert.equal(q.getSnapshot().spotlightTaskId, 'b', 'newly dispatched task becomes spotlight');

  q.setViewMode('bar');
  q.setQueueDrawerOpen(true);
  assert.equal(q.getSnapshot().viewMode, 'bar');
  assert.equal(q.getSnapshot().queueDrawerOpen, true);
  assert.equal(q.getSnapshot().items.length, 2, 'switching viewMode keeps queue intact');

  q.setSpotlightTaskId('a');
  assert.equal(q.getSnapshot().spotlightTaskId, 'a');
  q.stepSpotlight(1);
  assert.equal(q.getSnapshot().spotlightTaskId, 'b');
  q.stepSpotlight(-1);
  assert.equal(q.getSnapshot().spotlightTaskId, 'a');
  q.close();
});

// 5. Bounded 8s timer start/stop, pause on background/mute, zero polling when activeCount === 0, cleanup on hangup
await checkAsync('bounded 8s reconcile runs only while active & non-terminal, pauses on background/mute, and stops at 0 or hangup', async () => {
  assert.equal(CALL_QUEUE_RECONCILE_INTERVAL_MS, 8_000);
  const sinceSeen: string[] = [];
  let fetchCount = 0;
  let nextResponse: CallQueueFetchResult = {
    ok: true,
    data: {
      ok: true,
      node_alias: '通信鸽',
      items: [{ task_id: 't1', title: '长任务', direction: 'inbound', queue_state: 'working', started_at: '2026-12-23T10:00:01Z' }],
    },
  };

  const q = new CallTaskQueue({
    target,
    reconcileIntervalMs: 500,
    sources: {
      fetchQueue: async sinceIso => {
        fetchCount++;
        sinceSeen.push(sinceIso);
        return nextResponse;
      },
    },
  });

  const startMs = Date.parse('2026-12-23T10:00:00.000Z');
  q.start(startMs);
  await new Promise(r => setTimeout(r, 30));
  assert.equal(fetchCount, 1, 'initial snapshot fetched once on call connect');
  assert.equal(sinceSeen[0], '2026-12-23T10:00:00.000Z');

  // Wait one bounded reconcile tick -> fires 2nd fetch while activeCount > 0
  await new Promise(r => setTimeout(r, 560));
  assert.equal(fetchCount, 2, 'bounded reconcile runs while non-terminal task exists');

  // Pause (background / mute) -> must NOT fetch during wait
  q.setSyncPaused(true);
  await new Promise(r => setTimeout(r, 600));
  assert.equal(fetchCount, 2, 'zero polling while paused (background/mute)');

  // Resume -> schedules bounded tick; next snapshot clears active queue to 0
  nextResponse = {
    ok: true,
    data: {
      ok: true,
      node_alias: '通信鸽',
      items: [{ task_id: 't1', title: '长任务', direction: 'inbound', queue_state: 'done', completed_at: '2026-12-23T10:00:10Z' }],
    },
  };
  q.setSyncPaused(false);
  await new Promise(r => setTimeout(r, 560));
  assert.equal(fetchCount, 3, 'resumed reconcile observed terminal state');
  assert.equal(q.getSnapshot().summary.activeCount, 0);

  // Active count is now 0 -> timer must stay cleared
  await new Promise(r => setTimeout(r, 600));
  assert.equal(fetchCount, 3, 'timer cleared immediately once activeCount reaches 0');

  // New task arrives -> re-arms timer, then hangup close() clears it before firing
  q.ingestDispatched({ task_id: 't2', task: '新任务', summary: '新任务', alias: '通信鸽', node_id: 'n_pigeon', status: 'delivered', idempotent_replay: false });
  q.close();
  await new Promise(r => setTimeout(r, 600));
  assert.equal(fetchCount, 3, 'hangup close() clears timer immediately');
});

// 6. Hub <= 0.9.17 404 / 501 auto-fallback + CallSession integration (keeps LiveView.task scalar intact)
await checkAsync('Hub 404/501/HTML marks endpointUnsupported without retrying (500 stays retryable) and falls back to multi-slot CallTasks + getTask in CallSession', async () => {
  // Direct fetchNodeCallQueue 404, 501, non-JSON HTML, and transient 500 checks
  const mkFetch = (status: number, body: unknown, ct = 'application/json') =>
    (async () => ({ status, ok: status >= 200 && status < 300, headers: new Headers({ 'content-type': ct }), json: async () => body })) as unknown as typeof fetch;
  assert.deepEqual(await fetchNodeCallQueue(target.cfg, target.nodeId, '2026-12-23T10:00:00.000Z', { fetchImpl: mkFetch(404, { error: 'not_found' }) }), { ok: false, unsupported: true, status: 404 });
  assert.deepEqual(await fetchNodeCallQueue(target.cfg, target.nodeId, undefined, { fetchImpl: mkFetch(501, { error: 'not_impl' }) }), { ok: false, unsupported: true, status: 501 });
  assert.deepEqual(await fetchNodeCallQueue(target.cfg, target.nodeId, undefined, { fetchImpl: mkFetch(200, '<html>help</html>', 'text/html') }), { ok: false, unsupported: true, status: 200 });
  assert.deepEqual(await fetchNodeCallQueue(target.cfg, target.nodeId, undefined, { fetchImpl: mkFetch(500, { error: 'boom' }) }), { ok: false, unsupported: false, status: 500 });

  let queueCalls = 0;
  let live!: LiveView;
  const inspectMap: Record<string, Record<string, unknown>> = {
    'bg-1': {
      network_id: 'net_1',
      task_id: 'bg-1',
      from_name: 'admin',
      to_name: '通信鸽',
      to_node_id: 'n_pigeon',
      content: '生成周报摘要',
      status: 'running',
      created_at: '2026-12-23 10:00:00',
      started_at: '2026-12-23 10:00:00',
      consumed_at: '2026-12-23 10:00:02',
      stage: 'tool',
      step_count: 2,
    },
    'bg-2': {
      network_id: 'net_1',
      task_id: 'bg-2',
      from_name: 'admin',
      to_name: '通信鸽',
      to_node_id: 'n_pigeon',
      content: '检查构建产物',
      status: 'delivered',
      created_at: '2026-12-23 10:00:05',
      // SQLite writes started_at on enqueue; fallback MUST keep startedAtMs === null while queued!
      started_at: '2026-12-23 10:00:05',
      queue_ahead: 1,
    },
  };

  let rtIndex = 0;
  const dispatchedTurns = [
    { task_id: 'bg-1', task: '生成周报摘要', summary: '生成周报摘要', alias: '通信鸽', node_id: 'n_pigeon', status: 'delivered' as const, idempotent_replay: false },
    { task_id: 'bg-2', task: '检查构建产物', summary: '检查构建产物', alias: '通信鸽', node_id: 'n_pigeon', status: 'queued' as const, idempotent_replay: false },
  ];
  const turnTexts = ['帮我生成周报', '顺便检查构建产物'];
  const speech: CallSpeech = {
    current: () => true,
    input: 'test',
    output: 'test',
    canSend: true,
    listen: () => ({ push: () => {}, cancel: () => {}, finish: async () => turnTexts.shift() ?? '' }),
    speak: async () => {},
  };
  const net: CallTransport = {
    identify: async () => 'n_pigeon',
    requestId: () => `req_${rtIndex + 1}`,
    send: async () => ({ ok: true, task_id: 'legacy-1' }),
    recent: async () => [],
    inspect: async id => ({ task: (inspectMap[id] as any) ?? null, diagnostic: null }),
    canRealtime: () => true,
    realtime: async (_req, handlers) => {
      const ev = dispatchedTurns[rtIndex++];
      if (ev) handlers.onTaskDispatched?.(ev);
      return { model: 'm', provider: 'p', sentences: 0, dispatched: true, task_id: ev?.task_id };
    },
  };

  const session = new CallSession(
    target,
    speech,
    net,
    { show: v => { live = v; }, refresh: () => {}, end: () => {}, lost: () => assert.fail('unexpected lost') },
    true,
    undefined,
    undefined,
    {
      taskQueueSources: {
        fetchQueue: async () => { queueCalls++; return { ok: false, unsupported: true, status: 404 }; },
      },
    },
  );

  // Trigger initial frame -> starts CallTaskQueue -> hits 404 once
  session.feed(new Int16Array(320).fill(0), 16000, 1);
  await new Promise(r => setTimeout(r, 30));
  assert.equal(queueCalls, 1, 'initial call-queue probe runs once');
  assert.equal(live.taskQueue?.endpointUnsupported, true, '404 marks endpointUnsupported');

  // Speak two utterances through real CallSession -> runRealtime -> onTaskDispatched -> CallTasks + CallTaskQueue
  const speakTurn = async () => {
    session.feed(new Int16Array(320 * 15).fill(3500), 16000, 1);
    session.feed(new Int16Array(320 * 40).fill(0), 16000, 1);
    await new Promise(r => setTimeout(r, 30));
  };
  await speakTurn();
  await speakTurn();

  // CallTasks.check() invokes wrapped net.inspect() for both bg-1 and bg-2
  await session.tasks.check(false);
  await session.taskQueue.reconcileNow();
  assert.equal(queueCalls, 1, 'never retries 404 call-queue endpoint');

  // Both tasks present in multi-task queue while LiveView.task scalar remains intact
  assert.equal(live.task?.id, 'bg-2', 'LiveView.task scalar preserved for compatibility');
  assert.equal(live.taskQueue?.summary.activeCount, 2);
  assert.equal(live.taskQueue?.summary.workingCount, 1);
  assert.equal(live.taskQueue?.summary.queuedCount, 1);
  const qBg1 = live.taskQueue?.items.find(i => i.taskId === 'bg-1')!;
  const qBg2 = live.taskQueue?.items.find(i => i.taskId === 'bg-2')!;
  assert.equal(qBg1.status, 'working');
  assert.equal(qBg1.stageLabel, '调用工具(2)');
  assert.equal(qBg1.startedAtMs, Date.parse('2026-12-23T10:00:02Z'));
  assert.equal(qBg2.status, 'queued');
  assert.equal(qBg2.queuePosition, 2);
  assert.equal(qBg2.startedAtMs, null, 'fallback ignores SQLite enqueue-time started_at for queued tasks');

  // Verify mute & foreground hooks do not throw and close cleans up
  session.mute();
  session.setForeground(false);
  session.setForeground(true);
  session.close();
});

// 7. Terminal cap (<= 5 recent done/error items) & wiring/hygiene checks
check('caps recent terminal items at 5 and keeps call-task-queue.ts free of console.* & react-native', () => {
  const q = new CallTaskQueue({ target });
  q.ingestHubSnapshot({
    ok: true,
    node_alias: '通信鸽',
    items: Array.from({ length: 7 }, (_, i) => ({
      task_id: `done_${i}`,
      title: `完成任务 ${i}`,
      direction: 'inbound',
      queue_state: 'done',
      completed_at: new Date(1_766_500_000_000 + i * 1000).toISOString(),
    })),
  });
  const snap = q.getSnapshot();
  assert.equal(snap.summary.recentDoneCount, 5);
  assert.equal(snap.items.length, 5);
  assert.equal(snap.items[0].taskId, 'done_6', 'most recently completed task ordered first');
  q.close();

  const src = readFileSync(new URL('./call-task-queue.ts', import.meta.url), 'utf8');
  assert.ok(!/\bconsole\.(log|warn|error|debug|info)\b/.test(src), 'no console.* logging');
  assert.ok(!/from\s+['"]react-native['"]/.test(src), 'platform-agnostic (zero react-native imports)');
  const hookSrc = readFileSync(new URL('./useAgentCall.ts', import.meta.url), 'utf8');
  assert.ok(hookSrc.includes('createCallQueueSources'), 'useAgentCall wires live CallTaskQueue sources');
  assert.ok(hookSrc.includes('setForeground(foreground)'), 'useAgentCall propagates foreground pause/resume');
});

console.log(`call-task-queue: ${passed}/${total} checks passed`);
if (passed !== total) process.exit(1);
