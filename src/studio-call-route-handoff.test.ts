// #6738 — Exercise the real hook, React layout cleanup and audio lock with
// a fake capture device. The host renders no DOM and never contacts a Hub.
import assert from 'node:assert/strict';
import { mock } from 'bun:test';
import { act, createElement } from 'react';
import { createRoot } from 'react-dom/client';
import { isCallAudioLocked } from './call-audio-lock';
import { enrichStudioCall, resolveStudioCallPhase, resumeStudioCall, shouldAutoStartStudioCall } from './studio-node-call';
import type { CallProps } from './useAgentCall';
import type { StudioMember } from './studio-model';

const noop = () => {};
const doc = { addEventListener: noop };
Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true, window: { document: doc, HTMLIFrameElement: class {} } });
const root = createRoot({ nodeType: 1, tagName: 'DIV', ownerDocument: doc, addEventListener: noop } as unknown as Element);
const cfg = { serverUrl: 'https://example.invalid', profileId: 'p', networkId: 'net', username: 'me', token: 'test' };
const node = { node_id: 'n1', alias: 'first' };
const target = { alias: node.alias, nodeId: node.node_id };
let foreground = true, current = true, live = true;
let opened = 0, stopped = 0, created = 0, closed = 0;
let hangup = noop;
const visibility = new Set<() => void>();
const credentials = new Set<() => void>();
const subscribe = (set: Set<() => void>) => (fn: () => void) => { set.add(fn); return () => set.delete(fn); };
mock.module('react-native', () => ({ Platform: { OS: 'ios' } }));
mock.module('expo-audio', () => ({
  AudioModule: {}, getRecordingPermissionsAsync: async () => ({ granted: true }), requestRecordingPermissionsAsync: noop,
}));
mock.module('../modules/anet-call-audio', () => ({
  iosCallAvailable: true, androidCallAvailable: false,
  openNativeCall(_feed: unknown, _interrupted: unknown, _mute: boolean, opts: { onHangup(): void }) {
    opened++;
    hangup = opts.onHangup;
    return { ready: Promise.resolve({}), stop: () => { stopped++; } };
  },
}));
mock.module('./api', () => ({
  fetchHubNode: async () => ({ node, matches: [node] }), peekCachedHubNode: () => node, createDashboardRequestId: noop,
  controlVoiceTask: noop, fetchTaskInspection: noop, fetchTasks: noop, sendTaskInCurrentNetwork: noop,
}));
mock.module('./hub-voice', () => ({
  getHubVoiceSnapshot: () => ({ loaded: true, voiceRealtimeV1: true }), subscribeHubVoice: () => noop, refreshHubVoiceConfig: noop,
}));
mock.module('./chat-foreground', () => ({
  chatForeground: () => foreground, useChatForeground: () => foreground, subscribeChatForeground: subscribe(visibility),
}));
mock.module('./voice-credentials', () => ({ subscribeVoiceCredentials: subscribe(credentials) }));
mock.module('./voice-prefs', () => ({ loadPrimarySpeakerOnly: async () => false, loadSpeakerProfile: async () => null }));
mock.module('./call-media', () => ({ getCallSpeech: async () => ({ current: () => current }) }));
mock.module('./call-task-queue', () => ({ createCallQueueSources: noop }));
mock.module('./attachment-audio-model', () => ({ stopAllAudioPlayback: noop }));
mock.module('./SpeechPlayback', () => ({ unlockWebSpeechAudio: noop }));
mock.module('./voice-realtime-client', () => ({ streamVoiceRealtime: noop }));
mock.module('./mic-device', () => ({ micApiAvailable: noop, openMicStream: noop, stopStream: noop }));
mock.module('./call-session', () => ({
  initialLive: { since: 0, muted: false },
  CallSession: class {
    constructor(_t: unknown, _s: unknown, _n: unknown, events: { show(view: object): void }) {
      created++;
      if (live) events.show({ since: Date.now() - 9000, muted: true });
    }
    close() { closed++; }
    setForeground() {}
  },
}));

const { useAgentCall, canResumeCall, peekResumableCall } = await import('./useAgentCall');
let call: ReturnType<typeof useAgentCall>;
function Host(props: CallProps) { call = useAgentCall(props); return null; }
const props: CallProps = { cfg, ...target, desktop: true, collapsed: false, onCollapse: noop,
  onEnd: noop, onDraft: noop, onRefresh: noop };
async function mount(overrides: Partial<CallProps> = {}) {
  await act(async () => { root.render(createElement(Host, { ...props, ...overrides })); });
}
async function leave() { await act(async () => { root.render(null); }); }
async function start() {
  await mount();
  assert.equal(call.stage, 'ready');
  await act(() => call.start());
  assert.equal(isCallAudioLocked(), true);
  assert.equal(call.stage, live ? 'live' : 'connecting');
}
function released() {
  assert.equal(peekResumableCall(cfg), null);
  assert.equal(isCallAudioLocked(), false);
  assert.equal(stopped, opened);
  assert.equal(closed, created);
  assert.equal(visibility.size, 0);
}

await start();
const original = call.session;
const since = call.live.since;
await leave();
await new Promise(resolve => setTimeout(resolve, 20)); // cross Suspense, not just the same commit
const pending = peekResumableCall(cfg);
assert.deepEqual(pending, { ...target, since });
assert.equal(isCallAudioLocked(), true);
assert.equal(canResumeCall(cfg, target.alias, true, target.nodeId), true);
const studio = resumeStudioCall(pending!, cfg.networkId);
await mount({ alias: studio.target!.alias, nodeId: studio.target!.nodeId });
assert.equal(resolveStudioCallPhase(call.stage, call.live.since).phase, 'connected');
assert.equal(shouldAutoStartStudioCall(call.stage, 0, studio.callSeq), false);
assert.equal(call.session, original);
assert.equal(call.live.since, since);
assert.equal(call.live.muted, true);
// The docked chat has nothing to claim while the panel owns the connection.
assert.equal(peekResumableCall(cfg), null);
assert.equal(canResumeCall(cfg, target.alias, true, target.nodeId), false);
const member = { ...target, displayName: 'First', avatarUrl: 'face.png', departmentId: 'd1' } as StudioMember;
const enriched = enrichStudioCall(studio, [member], new Map([['d1', 'MES']]));
assert.equal(enriched.callSeq, studio.callSeq);
assert.equal(enriched.target?.departmentName, 'MES');
assert.equal(enriched.target?.avatarUrl, member.avatarUrl);
assert.equal(enrichStudioCall(studio, [{ ...member, alias: 'changed' }], new Map()), studio);

await leave();
await mount({ nodeId: null }); // cold chat resolves the scoped id before status returns
assert.equal(call.session, original);
assert.equal(call.live.since, since);
assert.equal(call.live.muted, true);
assert.deepEqual([opened, created, stopped, closed], [1, 1, 0, 0]);
await act(() => call.end());
await leave();
released();

for (const change of [
  { alias: 'other' }, { nodeId: 'n2' },
  ...(['serverUrl', 'username', 'profileId', 'networkId', 'token'] as const).map(k => ({ cfg: { ...cfg, [k]: 'other' } })),
]) {
  await start();
  await leave();
  await mount(change);
  assert.equal(call.session, undefined);
  released();
  await leave();
}

// An invalidated transfer must never go through 'ready' on its own. The
// Studio panel's ready effect would otherwise start a second microphone.
await start();
await leave();
assert.ok(peekResumableCall(cfg));
current = false;
await mount();
assert.equal(call.stage, 'closed');
released();
await leave();
current = true;

await start();
await mount({ nodeId: 'changed' });
released();
await leave();

await start();
await leave();
foreground = false;
for (const fn of visibility) fn();
foreground = true;
released();

await start();
await leave();
hangup(); // native end while no React host owns the stream
released();

await start();
await leave();
for (const fn of credentials) fn();
released();

live = false;
await start();
await leave();
released();
live = true;
await start();
await leave();
await new Promise(resolve => setTimeout(resolve, 2550)); // nobody claimed it on Tasks / Settings
released();
await act(() => root.unmount());
console.log('Studio call route handoff: same stream, timer, mute, dock isolation and release paths passed');
