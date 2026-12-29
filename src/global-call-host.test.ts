// #6997 PR1 — Real-hook + model tests for global persistent voice call hosting across chat & tab switches.
// Run: bun src/global-call-host.test.ts
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { mock } from 'bun:test';
import { act, createElement } from 'react';
import { createRoot } from 'react-dom/client';
import { isCallAudioLocked } from './call-audio-lock';
import {
  detectCallSwitchConflict,
  isSameCallTarget,
  sameCallAccount,
  shouldShowFloatingCallPill,
  type GlobalCallSnapshot,
} from './global-call-model';
import type { CallProps } from './useAgentCall';

const noop = () => {};
const doc = { addEventListener: noop };
Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true, window: { document: doc, HTMLIFrameElement: class {} } });
const root = createRoot({ nodeType: 1, tagName: 'DIV', ownerDocument: doc, addEventListener: noop } as unknown as Element);

const cfgA = { serverUrl: 'https://hub.example.invalid', profileId: 'p1', networkId: 'net_1', username: 'admin', token: 'tok_a' };
const cfgB = { ...cfgA, profileId: 'p2', token: 'tok_b' };
const nodes: Record<string, { node_id: string; alias: string }> = {
  alpha: { node_id: 'n_alpha', alias: 'alpha' },
  beta: { node_id: 'n_beta', alias: 'beta' },
};

let foreground = true;
let speechCurrent = true;
let opened = 0, stopped = 0, created = 0, closed = 0;
let fgCalls: boolean[] = [];
let muteCalls: boolean[] = [];
const visibility = new Set<() => void>();
const credentials = new Set<() => void>();
const subscribe = (set: Set<() => void>) => (fn: () => void) => { set.add(fn); return () => set.delete(fn); };

mock.module('react-native', () => ({ Platform: { OS: 'ios' } }));
mock.module('expo-audio', () => ({
  AudioModule: {}, getRecordingPermissionsAsync: async () => ({ granted: true }), requestRecordingPermissionsAsync: noop,
}));
mock.module('../modules/anet-call-audio', () => ({
  iosCallAvailable: true, androidCallAvailable: false,
  openNativeCall(_feed: unknown, _interrupted: unknown, _mute: boolean, _opts: { onHangup(): void }) {
    opened++;
    return { ready: Promise.resolve({}), stop: () => { stopped++; } };
  },
}));
mock.module('./api', () => ({
  fetchHubNode: async (_cfg: unknown, q: { alias: string }) => {
    const node = nodes[q.alias];
    return node ? { node, matches: [node] } : { node: null, matches: [] };
  },
  peekCachedHubNode: (_cfg: unknown, q: { alias: string }) => nodes[q.alias] ?? null,
  createDashboardRequestId: noop, controlVoiceTask: noop, fetchTaskInspection: noop, fetchTasks: noop, sendTaskInCurrentNetwork: noop,
}));
mock.module('./hub-voice', () => ({
  getHubVoiceSnapshot: () => ({ loaded: true, voiceRealtimeV1: true }), subscribeHubVoice: () => noop, refreshHubVoiceConfig: noop,
}));
mock.module('./chat-foreground', () => ({
  chatForeground: () => foreground, useChatForeground: () => foreground, subscribeChatForeground: subscribe(visibility),
}));
mock.module('./voice-credentials', () => ({ subscribeVoiceCredentials: subscribe(credentials) }));
mock.module('./voice-prefs', () => ({ loadPrimarySpeakerOnly: async () => false, loadSpeakerProfile: async () => null }));
mock.module('./call-media', () => ({
  getCallSpeech: async () => ({
    current: () => speechCurrent,
    usesPersonalCredentials: false,
    personalCredentialsCurrent: () => true,
  }),
}));
mock.module('./call-task-queue', () => ({ createCallQueueSources: noop }));
mock.module('./attachment-audio-model', () => ({ stopAllAudioPlayback: noop }));
mock.module('./SpeechPlayback', () => ({ unlockWebSpeechAudio: noop }));
mock.module('./voice-realtime-client', () => ({ streamVoiceRealtime: noop }));
mock.module('./mic-device', () => ({ micApiAvailable: noop, openMicStream: noop, stopStream: noop }));
mock.module('./call-session', () => ({
  initialLive: { since: 0, muted: false },
  CallSession: class {
    private events: { show(view: any, prev?: any): void };
    private view: { since: number; muted: boolean };
    constructor(_t: unknown, _s: unknown, _n: unknown, events: { show(view: any, prev?: any): void }) {
      created++;
      this.events = events;
      this.view = { since: Date.now() - 5000, muted: false };
      events.show({ ...this.view });
    }
    mute() {
      const m = !this.view.muted;
      muteCalls.push(m);
      const prev = { ...this.view };
      this.view = { ...this.view, muted: m };
      this.events.show({ ...this.view }, prev);
    }
    close() { closed++; }
    setForeground(v: boolean) { fgCalls.push(v); }
  },
}));

const {
  useAgentCall,
  canResumeCall,
  releaseUnclaimedCall,
  setGlobalCallHostEnabled,
  getGlobalCallSnapshot,
  subscribeGlobalCall,
  toggleGlobalCallMute,
  endGlobalCall,
  endGlobalCallForAccountChange,
} = await import('./useAgentCall');

// ── 1. Pure model checks ──────────────────────────────────────────────────
{
  const snap: GlobalCallSnapshot = {
    target: { cfg: cfgA, alias: 'alpha', nodeId: 'n_alpha', networkId: 'net_1', since: 1000 },
    mounted: false,
    minimized: false,
    view: { since: 1000, muted: false } as any,
  };
  assert.equal(sameCallAccount(cfgA, { ...cfgA }), true);
  assert.equal(sameCallAccount(cfgA, cfgB), false);
  assert.equal(isSameCallTarget(snap.target, cfgA, 'alpha', 'n_alpha'), true);
  assert.equal(isSameCallTarget(snap.target, cfgA, 'beta', 'n_beta'), false);
  assert.equal(detectCallSwitchConflict(snap, cfgA, 'alpha', 'n_alpha'), null);
  assert.deepEqual(detectCallSwitchConflict(snap, cfgA, 'beta', 'n_beta'), { currentAlias: 'alpha', currentNodeId: 'n_alpha' });
  assert.equal(detectCallSwitchConflict(snap, cfgB, 'beta', 'n_beta'), null);
  assert.equal(shouldShowFloatingCallPill(snap, { screen: 'tasks' }), true);
  assert.equal(shouldShowFloatingCallPill({ ...snap, mounted: true }, { screen: 'chat', alias: 'alpha' }), false);
  assert.equal(shouldShowFloatingCallPill({ ...snap, mounted: true, minimized: true }, { screen: 'chat', alias: 'alpha' }), true);
}

// ── 2. Real hook persistent hosting across tab & chat switches ────────────
let call: ReturnType<typeof useAgentCall>;
function Host(props: CallProps) { call = useAgentCall(props); return null; }
const baseProps: CallProps = {
  cfg: cfgA, alias: 'alpha', nodeId: 'n_alpha', desktop: true, collapsed: false,
  onCollapse: noop, onEnd: noop, onDraft: noop, onRefresh: noop,
};
async function mount(overrides: Partial<CallProps> = {}) {
  await act(async () => { root.render(createElement(Host, { ...baseProps, ...overrides })); });
}
async function unmount() { await act(async () => { root.render(null); }); }

setGlobalCallHostEnabled(true);
let notifications = 0;
const offSub = subscribeGlobalCall(() => { notifications++; });

try {
  // Start live call with alpha
  await mount();
  assert.equal(call.stage, 'ready');
  await act(() => call.start());
  assert.equal(call.stage, 'live');
  const originalSession = call.session;
  const originalSince = call.live.since;
  assert.equal(getGlobalCallSnapshot()?.target.alias, 'alpha');
  assert.equal(getGlobalCallSnapshot()?.mounted, true);

  // Switch away to Org / Tasks tab (ChatScreen unmounts)
  await unmount();
  assert.equal(getGlobalCallSnapshot()?.target.alias, 'alpha');
  assert.equal(getGlobalCallSnapshot()?.mounted, false);
  assert.equal(isCallAudioLocked(), true);
  assert.equal(stopped, 0);
  assert.equal(closed, 0);

  // Wait longer than legacy 2500ms handoff timeout -> call MUST stay alive!
  await new Promise(resolve => setTimeout(resolve, 2650));
  assert.equal(getGlobalCallSnapshot()?.target.alias, 'alpha', 'global call survives beyond legacy 2.5s handoff TTL');
  assert.equal(isCallAudioLocked(), true);
  assert.equal(stopped, 0);
  assert.equal(closed, 0);

  // App backgrounding while unmounted forwards setForeground(false) without killing call
  fgCalls = [];
  foreground = false;
  for (const fn of visibility) fn();
  assert.deepEqual(fgCalls, [false]);
  assert.equal(getGlobalCallSnapshot()?.target.alias, 'alpha');
  foreground = true;
  for (const fn of visibility) fn();
  assert.deepEqual(fgCalls, [false, true]);

  // Toggle mute while hosted in background (ready for PR2 floating pill)
  toggleGlobalCallMute();
  assert.equal(getGlobalCallSnapshot()?.view.muted, true);
  assert.deepEqual(muteCalls, [true]);

  // Opening another chat (beta) calls releaseUnclaimedCall() -> MUST NOT kill alpha's global call!
  assert.equal(canResumeCall(cfgA, 'beta', true, 'n_beta'), false);
  releaseUnclaimedCall();
  assert.equal(getGlobalCallSnapshot()?.target.alias, 'alpha');
  assert.equal(isCallAudioLocked(), true);

  // Returning to alpha resumes the EXACT SAME CallSession, timer & mute state
  assert.equal(canResumeCall(cfgA, 'alpha', true, 'n_alpha'), true);
  await mount({ alias: 'alpha', nodeId: 'n_alpha' });
  assert.equal(call.stage, 'live');
  assert.equal(call.session, originalSession);
  assert.equal(call.live.since, originalSince);
  assert.equal(call.live.muted, true);
  assert.equal(getGlobalCallSnapshot()?.mounted, true);
  assert.deepEqual([opened, created, stopped, closed], [1, 1, 0, 0]);

  // Confirmed switch from alpha to beta: leave alpha, endGlobalCall() frees lock, beta dials cleanly
  await unmount();
  assert.deepEqual(detectCallSwitchConflict(getGlobalCallSnapshot(), cfgA, 'beta', 'n_beta'), { currentAlias: 'alpha', currentNodeId: 'n_alpha' });
  endGlobalCall();
  assert.equal(getGlobalCallSnapshot(), null);
  assert.equal(isCallAudioLocked(), false);
  assert.equal(stopped, 1);
  assert.equal(closed, 1);

  await mount({ alias: 'beta', nodeId: 'n_beta' });
  assert.equal(call.stage, 'ready');
  await act(() => call.start());
  assert.equal(call.stage, 'live');
  assert.equal(getGlobalCallSnapshot()?.target.alias, 'beta');

  // Account switch / logout tears down the active global call cleanly
  await unmount();
  endGlobalCallForAccountChange(cfgB);
  assert.equal(getGlobalCallSnapshot(), null);
  assert.equal(isCallAudioLocked(), false);
  assert.equal(stopped, 2);
  assert.equal(closed, 2);
  assert.ok(notifications > 0);
} finally {
  offSub();
  setGlobalCallHostEnabled(false);
  await act(() => root.unmount());
}

// ── 3. Static wiring & guardrail contracts ────────────────────────────────
const ROOT = join(import.meta.dir, '..');
const read = (rel: string) => readFileSync(join(ROOT, rel), 'utf8').replace(/\r\n?/g, '\n');
const hostSrc = read('src/GlobalCallHost.tsx');
const chatSrc = read('src/ChatScreen.tsx');
const appSrc = read('App.tsx');

assert.ok(hostSrc.includes('<DialogFrame') && !hostSrc.includes('<Modal'), 'GlobalCallHost uses DialogFrame, zero raw Modal');
assert.ok(hostSrc.includes('global-call-switch-dialog') && hostSrc.includes('global-call-switch-confirm'), 'GlobalCallHost renders switch confirm dialog');
assert.ok(chatSrc.includes('useGlobalCall') && chatSrc.includes('requestSwitchCall'), 'ChatScreen wires global call conflict confirmation');
assert.ok(appSrc.includes('GlobalCallProvider'), 'App.tsx mounts GlobalCallProvider at top level');
for (const f of ['src/global-call-model.ts', 'src/GlobalCallHost.tsx']) {
  assert.ok(!/\bconsole\.(log|info|warn|error|debug)\s*\(/.test(read(f)), `${f} has zero console.* logging`);
}

console.log('PASS #6997 PR1: global call hosting, >2.5s persistence, tab/chat switch, conflict switch & account cleanup verified');
