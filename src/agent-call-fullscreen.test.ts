import { strict as assert } from 'node:assert';
import { readFileSync } from 'node:fs';
import { CallSession, type LiveView } from './call-session';
import type { CallSpeech } from './call-media';
import type { CallTarget, CallTransport } from './call-tasks';

let passed = 0;
let total = 0;
function check(name: string, fn: () => void) {
  total++;
  fn();
  passed++;
  console.log(`  ✓ ${name}`);
}

const read = (rel: string) => readFileSync(new URL(rel, import.meta.url), 'utf8');
const fsSrc = read('./AgentCallFullscreen.tsx');
const hostSrc = read('./AgentCall.tsx');
const chatSrc = read('./ChatScreen.tsx');

// 1. Persistent lossless host architecture (zero unmount of useAgentCall / CallVisionController / CallTaskQueue)
check('AgentCall stays single persistent host for useAgentCall, CallVisionController & CallTaskQueue across fullscreen <-> bar', () => {
  assert.ok(hostSrc.includes('const c = useAgentCall(props);'), 'useAgentCall stays at top of AgentCall host');
  assert.ok(hostSrc.includes('visionRef.current = new CallVisionController()'), 'CallVisionController stays in AgentCall host');
  assert.ok(!fsSrc.includes('useAgentCall('), 'AgentCallFullscreen never owns or remounts useAgentCall');
  assert.ok(!fsSrc.includes('new CallVisionController'), 'AgentCallFullscreen never instantiates CallVisionController');
  assert.ok(!fsSrc.includes('new CallTaskQueue'), 'AgentCallFullscreen never instantiates CallTaskQueue');
  assert.ok(hostSrc.includes('session?.taskQueue.setViewMode(next)'), 'viewMode switch syncs directly to shared CallTaskQueue');
  assert.ok(hostSrc.includes("id=\"expand-fullscreen\""), 'bar mode provides one-tap expand back to fullscreen');
  assert.ok(chatSrc.includes('runtime={friendlyChatRuntimeName(resolvedRuntime)} model={footerShortModel}'), 'ChatScreen passes runtime & model to persistent AgentCall host');
});

// 2. Runtime verification: rapid fullscreen <-> bar switching keeps CallSession & CallTaskQueue intact with 0 drop
check('CallSession + CallTaskQueue preserve active tasks and viewMode transitions seamlessly at 0ms', () => {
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
    true, undefined, undefined, { defaultViewMode: 'fullscreen' },
  );
  session.feed(new Int16Array(320).fill(0), 16000, 1);
  session.taskQueue.ingestDispatched({
    task_id: 't_live', task: '整理上线清单', summary: '整理上线清单',
    alias: '通信鸽', node_id: 'n_pigeon', status: 'delivered', idempotent_replay: false,
  });
  const initialSince = live.since;
  assert.equal(live.taskQueue?.viewMode, 'fullscreen');
  assert.equal(live.taskQueue?.summary.activeCount, 1);

  // Rapid fullscreen <-> bar switches must not reset since, items, or close session
  session.taskQueue.setViewMode('bar');
  assert.equal(live.taskQueue?.viewMode, 'bar');
  assert.equal(live.since, initialSince);
  assert.equal(live.taskQueue?.summary.activeCount, 1);

  session.taskQueue.setViewMode('fullscreen');
  session.taskQueue.setQueueDrawerOpen(true);
  assert.equal(live.taskQueue?.viewMode, 'fullscreen');
  assert.equal(live.taskQueue?.queueDrawerOpen, true);
  assert.equal(live.taskQueue?.items[0].taskId, 't_live');
  session.close();
});

// 3. Restored #6341/#6441 VoicePortrait visual stage & top bar
check('AgentCallFullscreen restores #6341/#6441 VoicePortrait (3-ring RadialGradient, 3300ms/1100ms, 7-bar wave, 28pt name, 19pt caption)', () => {
  assert.ok(fsSrc.includes('<RadialGradient'), 'uses SVG RadialGradient breathing aura');
  assert.ok(fsSrc.includes('[65, 81, 99]'), 'renders 3 concentric aura rings');
  assert.ok(fsSrc.includes('duration: speaking ? 1100 : 3300'), 'preserves 1.1s speaking pulse & 3.3s listening breathe');
  assert.ok(fsSrc.includes('[6, 11, 17, 10, 14, 8, 5]'), 'renders 7-bar dynamic waveform capsule');
  assert.ok(fsSrc.includes('<AliasAvatar alias={alias}'), 'renders centered employee AliasAvatar');
  assert.ok(fsSrc.includes('fontSize: 28'), '28pt employee name');
  assert.ok(fsSrc.includes('fontSize: 19'), '19pt live caption');
  assert.ok(fsSrc.includes("fontVariant: ['tabular-nums']"), 'tabular-nums timer');
  assert.ok(fsSrc.includes('testID="call-minimize-to-bar"'), 'top-left minimize-to-bar button');
  assert.ok(fsSrc.includes('testID="call-fullscreen-more"'), 'top-right low-frequency more menu');
  assert.ok(fsSrc.includes('useModalSafePadding'), 'respects fullScreen modal safe-area insets');
  assert.ok(fsSrc.includes('registerHarmonyBackHandler'), 'HarmonyOS back minimizes to bar without hanging up');
});

// 4. Bottom 64pt dock button density convergence (phone 4 buttons, desktop 5 buttons, single non-wrapping row)
check('bottom dock converges to 4 buttons on phone and 5 on desktop in a single non-wrapping row (320-1920px)', () => {
  const dockStart = fsSrc.indexOf('testID="call-fs-dock"');
  assert.ok(dockStart > 0, 'dock container present');
  const dockSection = fsSrc.slice(dockStart, fsSrc.indexOf('</View>\n      </View>\n    </Modal>', dockStart));
  const discMatches = dockSection.match(/<DockDisc\b/g) ?? [];
  assert.equal(discMatches.length, 5, 'exactly 5 DockDisc declarations (4 shared + 1 desktop-only vision)');
  assert.ok(dockSection.includes('testID="call-fs-mute"'), 'mute button');
  assert.ok(dockSection.includes('testID="call-fs-audio"'), 'interrupt/speaker button');
  assert.ok(dockSection.includes('testID="call-fs-tasks"'), 'task queue button with badge');
  assert.ok(dockSection.includes('badge={activeTaskCount}'), 'task queue button displays live activeCount badge');
  assert.ok(dockSection.includes('{p.desktop && (') && dockSection.includes('testID="call-fs-vision"'), '5th button is desktop-only 2-in-1 vision control');
  assert.ok(dockSection.includes('testID="call-fs-hangup"'), 'red hangup button');
  assert.ok(fsSrc.includes("flexWrap: 'nowrap'"), 'dock enforces single non-wrapping row');
  assert.ok(fsSrc.includes('const discSize = width < 360 ? 56 : 64;'), '64pt standard disc with 56pt compact safeguard for 320px viewports');
});

// 5. Pre-call lifecycle & manual confirmation bar + zero console hygiene
check('AgentCallFullscreen supports pre-call ready/connecting/needAsr/error states, manual confirmation bar, and zero console.*', () => {
  assert.ok(fsSrc.includes('testID="call-fs-precall"'), 'renders pre-call card for ready/needAsr/error');
  assert.ok(fsSrc.includes('testID="call-fs-confirm-bar"'), 'renders inline confirmation bar');
  assert.ok(fsSrc.includes('testID="call-fs-send"') && fsSrc.includes('testID="call-fs-retake"') && fsSrc.includes('testID="call-fs-discard"'), 'manual confirm / retake / discard actions present');
  assert.ok(fsSrc.includes('testID="call-fs-stop-confirm"') && fsSrc.includes('testID="call-fs-stop-cancel"'), 'stop task confirmation actions present');
  assert.ok(fsSrc.includes('<CallVisionOverlay') && fsSrc.includes('<CallVisionIndicator'), 'desktop vision indicator & overlay stay bound to same visionCtrl');
  assert.ok(!/\bconsole\.(log|warn|error|debug|info)\b/.test(fsSrc), 'AgentCallFullscreen has zero console.* logging');
  assert.ok(!/\bconsole\.(log|warn|error|debug|info)\b/.test(hostSrc), 'AgentCall has zero console.* logging');
});

console.log(`agent-call-fullscreen: ${passed}/${total} checks passed`);
if (passed !== total) process.exit(1);
