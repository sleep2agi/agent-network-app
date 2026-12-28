import { strict as assert } from 'node:assert';
import { readFileSync } from 'node:fs';
import { CallSession, type LiveView } from './call-session';
import type { CallSpeech } from './call-media';
import type { CallTarget, CallTransport } from './call-tasks';
import {
  CallTaskQueue,
  formatQueueTiming,
  formatQueueActivity,
  groupCallQueueItems,
  isCancelledCallTask,
  isInboundStoppable,
  resolveCallQueueLayout,
  type CallQueueItem,
} from './call-task-queue';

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

const read = (rel: string) => readFileSync(new URL(rel, import.meta.url), 'utf8');
const viewsSrc = read('./CallTaskQueueViews.tsx');
const fsSrc = read('./AgentCallFullscreen.tsx');
const hostSrc = read('./AgentCall.tsx');
const chatSrc = read('./ChatScreen.tsx');
const sessSrc = read('./call-session.ts');

const baseItem: CallQueueItem = {
  taskId: 't_1',
  title: '检查发版状态',
  status: 'working',
  queuePosition: null,
  progress: null,
  stage: 'tool',
  stageDetail: '运行单测',
  stepCount: 3,
  stageLabel: '调用工具(3)',
  stageUpdatedAtMs: 1_766_500_010_000,
  direction: 'inbound',
  targetNodeId: 'n_pigeon',
  targetAlias: '通信鸽',
  fromAlias: 'admin',
  createdAtMs: 1_766_500_000_000,
  startedAtMs: 1_766_500_005_000,
  completedAtMs: null,
};

check('call activity keeps counts and real progress without raw tool output or repeated status', () => {
  const active = { ...baseItem, stageDetail: 'File ../../.gemini/example.txt', stepCount: 19 };
  assert.equal(formatQueueActivity(active), '已调用工具 19 次');
  assert.equal(formatQueueActivity({ ...active, progress: 0 }, 'en'), 'Tool calls: 19 · 0%');
  assert.equal(formatQueueActivity({ ...active, progress: 62 }, 'zh', 'compact'), '工具 19 次 · 62%');
  assert.equal(formatQueueActivity({ ...active, progress: 0 }, 'en', 'compact'), 'Tool calls: 19 · 0%');
  assert.equal(formatQueueActivity({ ...active, stage: 'responding', progress: 68 }), '正在回复 · 68%');
  assert.equal(formatQueueActivity({ ...active, status: 'queued', stepCount: null }), '');
  assert.equal(formatQueueActivity({ ...active, status: 'done' }), '');
  assert.equal(formatQueueActivity({ ...active, stage: null }), '');
  assert.ok(!viewsSrc.includes('call-queue-progress-pulse'), 'no fake full progress bar for unknown percentages');
});

// 1. Honest timing distinction: startedAtMs != null vs startedAtMs === null (queued) vs terminal
check('formatQueueTiming distinguishes started elapsed vs queued wait vs completed in zh and en', () => {
  const now = baseItem.createdAtMs + 70_000; // +70s
  const workZh = formatQueueTiming(baseItem, now, 'zh');
  const workEn = formatQueueTiming(baseItem, now, 'en');
  assert.ok(workZh.includes('开始 · 已用 01:05'), `expected elapsed 01:05, got: ${workZh}`);
  assert.ok(workEn.includes('started · 01:05'), `expected en elapsed, got: ${workEn}`);

  const queuedItem: CallQueueItem = { ...baseItem, taskId: 't_q', status: 'queued', queuePosition: 2, startedAtMs: null };
  const qZh = formatQueueTiming(queuedItem, now, 'zh');
  const qEn = formatQueueTiming(queuedItem, now, 'en');
  assert.ok(qZh.includes('入队 · 已等 01:10'), `expected queued wait 01:10, got: ${qZh}`);
  assert.ok(qEn.includes('queued · 01:10'), `expected en queued wait, got: ${qEn}`);

  const doneItem: CallQueueItem = { ...baseItem, taskId: 't_d', status: 'done', completedAtMs: baseItem.startedAtMs! + 45_000 };
  const dZh = formatQueueTiming(doneItem, now, 'zh');
  assert.ok(dZh.includes('结束 · 用时 00:45'), `expected done duration 00:45, got: ${dZh}`);
  const undated = { ...doneItem, completedAtMs: null };
  assert.equal(formatQueueTiming(undated, now), formatQueueTiming(undated, now + 60_000));
  assert.match(formatQueueTiming(undated, now), /创建$/);
  assert.match(formatQueueTiming({ ...baseItem, startedAtMs: null }, now, 'en'), /created$/);
});

check('stopping one task keeps its history separate from failures, even before a Hub refresh', () => {
  const queue = new CallTaskQueue({ target: {
    cfg: { networkId: 'net_1', serverUrl: 'https://hub.example', token: 'test', username: 'admin' },
    nodeId: 'n_pigeon', alias: '通信鸽',
  } });
  queue.ingestLocalSubmit('first', 'Check the plan', false);
  queue.ingestLocalSubmit('next', 'Check inventory', true);
  queue.ingestTaskCompleted('first', 'cancelled');
  queue.ingestTaskCompleted('first', 'error');
  const { inboundActive, recentDone } = groupCallQueueItems(queue.getSnapshot().items);
  assert.deepEqual(inboundActive.map(item => item.taskId), ['next']);
  assert.equal(recentDone.length, 1);
  assert.ok(isCancelledCallTask(recentDone[0]));
  assert.ok(isCancelledCallTask({ ...recentDone[0], rawStatus: 'canceled' }));
  assert.ok(!isInboundStoppable(recentDone[0]));
  queue.ingestTaskCompleted('next', 'error');
  const ended = groupCallQueueItems(queue.getSnapshot().items).recentDone;
  assert.deepEqual(ended.filter(item => !isCancelledCallTask(item)).map(item => item.taskId), ['next']);
  queue.close();
});

// 2. Grouping & tiered action boundary (outbound is strictly read-only)
check('groupCallQueueItems & isInboundStoppable enforce 3 groups and read-only outbound boundary', () => {
  const inWork = { ...baseItem, taskId: 'in_1', status: 'working' as const, direction: 'inbound' as const };
  const inQueue = { ...baseItem, taskId: 'in_2', status: 'queued' as const, direction: 'inbound' as const, startedAtMs: null };
  const outWork = { ...baseItem, taskId: 'out_1', status: 'working' as const, direction: 'outbound' as const, targetAlias: '通信鸽3号' };
  const doneIn = { ...baseItem, taskId: 'done_1', status: 'done' as const, direction: 'inbound' as const };
  const groups = groupCallQueueItems([inWork, inQueue, outWork, doneIn]);
  assert.deepEqual(groups.inboundActive.map(i => i.taskId), ['in_1', 'in_2']);
  assert.deepEqual(groups.outboundActive.map(i => i.taskId), ['out_1']);
  assert.deepEqual(groups.recentDone.map(i => i.taskId), ['done_1']);

  assert.equal(isInboundStoppable(inWork), true);
  assert.equal(isInboundStoppable(inQueue), true);
  assert.equal(isInboundStoppable(outWork), false, 'outbound sub-task must NEVER expose local stop');
  assert.equal(isInboundStoppable(doneIn), false, 'terminal task cannot be stopped');
});

// 3. Layout resolution across portrait phone, landscape phone, and wide desktop
check('resolveCallQueueLayout picks spotlight / phone_drawer / split_board across viewports', () => {
  assert.equal(resolveCallQueueLayout({ desktop: false, width: 390, height: 844, drawerOpen: false }), 'spotlight');
  assert.equal(resolveCallQueueLayout({ desktop: false, width: 390, height: 844, drawerOpen: true }), 'phone_drawer');
  assert.equal(resolveCallQueueLayout({ desktop: false, width: 844, height: 390, drawerOpen: true }), 'split_board');
  assert.equal(resolveCallQueueLayout({ desktop: true, width: 1280, height: 800, drawerOpen: true }), 'split_board');
  assert.equal(resolveCallQueueLayout({ desktop: true, width: 520, height: 800, drawerOpen: true }), 'phone_drawer');
});

// 4. Foreground-only sync pause fix: foreground muted call keeps 8s reconciliation active; background pauses it
await checkAsync('CallSession keeps 8s queue reconciliation active while muted in foreground and pauses only on background', async () => {
  let fg = true;
  let fetches = 0;
  const target: CallTarget = {
    cfg: { networkId: 'net_1', serverUrl: 'https://hub.example', token: 'test', username: 'admin' },
    nodeId: 'n_pigeon',
    alias: '通信鸽',
  };
  let live!: LiveView;
  const speech: CallSpeech = {
    current: () => true, input: 'test', output: 'test', canSend: true,
    listen: () => ({ push: () => {}, cancel: () => {}, finish: async () => '' }),
    speak: async () => {},
  };
  const net: CallTransport = {
    identify: async () => 'n_pigeon', requestId: () => 'req_1',
    send: async () => ({ ok: true, task_id: 't1' }),
    recent: async () => [], inspect: async () => ({ task: null, diagnostic: null }),
  };
  const session = new CallSession(
    target, speech, net,
    { show: v => { live = v; }, refresh: () => {}, end: () => {}, lost: () => assert.fail() },
    true, undefined, undefined,
    {
      isForeground: () => fg,
      guardIntervalMs: 50,
      taskQueueSources: {
        fetchQueue: async () => {
          fetches++;
          return {
            ok: true,
            data: {
              ok: true,
              node_alias: '通信鸽',
              items: [{ task_id: 'out_1', title: '子单', direction: 'outbound', queue_state: 'working', target_alias: '通信鸽3号', started_at: '2026-12-23T10:00:00Z' }],
            },
          };
        },
      },
    },
  );
  // Shorten reconcile interval by verifying setSyncPaused behavior directly via CallSession hooks
  session.feed(new Int16Array(320).fill(0), 16000, 1);
  await new Promise(r => setTimeout(r, 30));
  assert.equal(fetches, 1);
  assert.equal(live.taskQueue?.summary.outboundCount, 1);

  // Mute while foreground -> reconcileNow() MUST still execute (sync not paused!)
  session.mute();
  assert.equal(live.muted, true);
  await session.taskQueue.reconcileNow();
  assert.equal(fetches, 2, 'foreground muted call keeps active queue reconciliation unpaused');

  // Switch to background -> reconcileNow() is paused (no fetch)
  fg = false;
  session.setForeground(false);
  await session.taskQueue.reconcileNow();
  assert.equal(fetches, 2, 'background pauses queue reconciliation');

  // Return to foreground (still muted) -> unpauses
  fg = true;
  session.setForeground(true);
  await session.taskQueue.reconcileNow();
  assert.equal(fetches, 3, 'returning to foreground resumes reconciliation even while muted');
  session.close();

  assert.ok(!sessSrc.includes('this.view.muted || !'), 'call-session.ts no longer pauses taskQueue sync on mute');
});

// 5. Fullscreen spotlight, adaptive phone drawer, desktop split board + vision partition, tiered row actions & bar capsule contracts
check('UI views satisfy #6647 spotlight, adaptive drawer, split board, tiered actions, legacy notice, bar capsule & hygiene rules', () => {
  // Spotlight: 0-task hide, compactPill during confirm, 1/N switcher, real progress without fake %
  assert.ok(viewsSrc.includes('if (!snapshot || items.length === 0) return null;'), 'spotlight hides completely when 0 tasks');
  assert.ok(viewsSrc.includes('testID="call-spotlight-pill"'), 'spotlight collapses to 1-line pill during manual confirmation');
  assert.ok(viewsSrc.includes('testID="call-spotlight-prev"') && viewsSrc.includes('testID="call-spotlight-next"'), 'spotlight supports prev/next task switching');
  assert.ok(viewsSrc.includes('if (item.progress != null)'), 'deterministic progress bar only rendered when real progress != null');
  assert.ok(viewsSrc.includes('testID="call-queue-legacy-notice"'), 'legacy Hub endpointUnsupported honest notice rendered');
  assert.ok(viewsSrc.includes("item.direction === 'outbound'") && viewsSrc.includes('isInboundStoppable(item)'), 'outbound rows are read-only with Open chat while inbound active rows offer Stop with 2nd confirm');
  assert.ok(viewsSrc.includes('testID={`call-queue-stop-confirm-${item.taskId}`}'), 'per-task stop requires inline 2nd confirmation');
  assert.ok(viewsSrc.includes('testID="call-bar-queue-capsule"'), 'bar mode renders 1-line 5-element summary capsule');

  // Fullscreen layout: compact phone drawer + desktop split board with vision partition/tabs
  assert.ok(fsSrc.includes('testID="call-fs-phone-drawer"') && /drawerTop: \{[^}]*maxHeight: 118/.test(fsSrc) && /drawerSheet: \{ flex: 6/.test(fsSrc), 'compact identity must leave the remaining height to the task list');
  assert.ok(fsSrc.includes('testID="call-fs-drawer-cut"'), 'phone drawer keeps quick interrupt button');
  assert.ok(fsSrc.includes("'call-fs-split-board'") && fsSrc.includes('testID="call-fs-right-board"'), 'desktop/landscape renders 2-column split stage');
  assert.ok(fsSrc.includes('testID="call-fs-right-tabs"') && fsSrc.includes('testID="call-fs-right-vision"'), 'desktop right column partitions or tabs Vision preview and Task Queue with zero overlap');

  // Host wiring: per-task stop targets item.taskId (never blanket interruptTurn), locates task & opens target chat
  assert.ok(hostSrc.includes('<CallQueueBarCapsule'), 'AgentCall bar mode renders CallQueueBarCapsule');
  assert.ok(hostSrc.includes('recallTask(props.cfg, item.taskId)') && !hostSrc.includes('interruptTurn('), 'per-task stop targets exact taskId without blanket node-wide interruptTurn');
  assert.ok(chatSrc.includes('onLocateTask={taskId => locateKey(taskId, \'top\')}') && chatSrc.includes('onOpenTargetChat='), 'ChatScreen wires origin message locate and target chat navigation');

  // Hygiene
  assert.ok(!/\bconsole\.(log|warn|error|debug|info)\b/.test(viewsSrc), 'CallTaskQueueViews has zero console.*');
  assert.ok(!/<Modal\b/.test(viewsSrc), 'CallTaskQueueViews has no extra raw <Modal>');
  assert.ok(!/fontWeight:\s*['"](?:700|800|900|bold)['"]/.test(viewsSrc), 'CallTaskQueueViews respects max fontWeight 600');
});

console.log(`call-task-queue-ui: ${passed}/${total} checks passed`);
if (passed !== total) process.exit(1);
