// #6920 — Regression tests for desktop Tauri window.focus voice call survival & real credential change handling.
import assert from 'node:assert/strict';
import { mock } from 'bun:test';
import { act, createElement } from 'react';
import { createRoot } from 'react-dom/client';
import { createVoiceCredentialsStore } from './voice-credentials-store';
import type { VoiceCredentials } from './voice-credentials-model';
import type { CallProps } from './useAgentCall';

const noop = () => {};
const doc = { addEventListener: noop };
const focusListeners = new Set<() => void>();
const winMock = {
  document: doc,
  HTMLIFrameElement: class {},
  addEventListener(type: string, fn: () => void) { if (type === 'focus') focusListeners.add(fn); },
  removeEventListener(type: string, fn: () => void) { if (type === 'focus') focusListeners.delete(fn); },
};
Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true, window: winMock });
const root = createRoot({ nodeType: 1, tagName: 'DIV', ownerDocument: doc, addEventListener: noop } as unknown as Element);

const CREDS_A: VoiceCredentials = { appId: 'app-1', accessToken: 'fake-key-alpha-0001', endpoint: '' };
const CREDS_B: VoiceCredentials = { appId: 'app-1', accessToken: 'fake-key-beta-0002', endpoint: '' };

let keychainRaw: string | null = null;
let failRead = false;
const store = createVoiceCredentialsStore({
  async readRaw() {
    if (failRead) throw new Error('keychain temporarily locked');
    return keychainRaw;
  },
  async writeRaw(json) { keychainRaw = json; },
  async deleteRaw() { keychainRaw = null; },
  onFocus: h => { winMock.addEventListener('focus', h); },
});

const fireWindowFocus = async () => {
  for (const fn of [...focusListeners]) fn();
  await new Promise(r => setTimeout(r, 10));
};

const cfg = { serverUrl: 'https://example.invalid', profileId: 'p1', networkId: 'net1', username: 'admin', token: 'utok_test' };
const node = { node_id: 'n1', alias: 'assistant' };
let mockUsesPersonal = false;
let boundPersonal: VoiceCredentials | null = null;
let sessionsClosed = 0;

mock.module('react-native', () => ({ Platform: { OS: 'ios' } }));
mock.module('expo-audio', () => ({
  AudioModule: {}, getRecordingPermissionsAsync: async () => ({ granted: true }), requestRecordingPermissionsAsync: noop,
}));
mock.module('../modules/anet-call-audio', () => ({
  iosCallAvailable: true, androidCallAvailable: false,
  openNativeCall: () => ({ ready: Promise.resolve({}), stop: noop }),
}));
mock.module('./api', () => ({
  fetchHubNode: async () => ({ node, matches: [node] }), peekCachedHubNode: () => node, createDashboardRequestId: noop,
  controlVoiceTask: noop, fetchTaskInspection: noop, fetchTasks: noop, sendTaskInCurrentNetwork: noop,
}));
mock.module('./hub-voice', () => ({
  getHubVoiceSnapshot: () => ({ loaded: true, voiceRealtimeV1: true }), subscribeHubVoice: () => noop, refreshHubVoiceConfig: noop,
}));
mock.module('./chat-foreground', () => ({
  chatForeground: () => true, useChatForeground: () => true, subscribeChatForeground: () => noop,
}));
mock.module('./voice-credentials', () => ({
  subscribeVoiceCredentials: (fn: () => void) => store.subscribe(fn),
  loadVoiceCredentials: () => store.load(),
  peekVoiceCredentials: () => store.peek(),
}));
mock.module('./voice-prefs', () => ({ loadPrimarySpeakerOnly: async () => false, loadSpeakerProfile: async () => null }));
mock.module('./call-media', () => ({
  getCallSpeech: async () => {
    const personal = await store.load();
    boundPersonal = mockUsesPersonal ? personal : null;
    return {
      canSend: true,
      input: mockUsesPersonal ? 'personal' : 'network',
      output: 'system',
      usesPersonalCredentials: mockUsesPersonal,
      personalCredentialsCurrent: () => {
        if (!mockUsesPersonal) return true;
        const latest = store.peek();
        if (latest === undefined) return false;
        return boundPersonal?.appId === latest?.appId
          && boundPersonal?.accessToken === latest?.accessToken
          && boundPersonal?.endpoint === latest?.endpoint
          && boundPersonal?.streamEndpoint === latest?.streamEndpoint
          && boundPersonal?.streamResourceId === latest?.streamResourceId;
      },
      current: () => true,
    };
  },
}));
mock.module('./call-task-queue', () => ({ createCallQueueSources: noop }));
mock.module('./attachment-audio-model', () => ({ stopAllAudioPlayback: noop }));
mock.module('./SpeechPlayback', () => ({ unlockWebSpeechAudio: noop }));
mock.module('./voice-realtime-client', () => ({ streamVoiceRealtime: noop }));
mock.module('./mic-device', () => ({ micApiAvailable: noop, openMicStream: noop, stopStream: noop }));
mock.module('./call-session', () => ({
  initialLive: { since: 0, muted: false },
  CallSession: class {
    constructor(_t: unknown, _s: unknown, _n: unknown, events: { show(view: object): void }) {
      events.show({ since: Date.now() - 1000, muted: false });
    }
    close() { sessionsClosed++; }
    setForeground() {}
  },
}));

const { useAgentCall, releaseUnclaimedCall } = await import('./useAgentCall');
let call: ReturnType<typeof useAgentCall>;
function Host(props: CallProps) { call = useAgentCall(props); return null; }

async function runActiveCall(opts: { usesPersonal: boolean; initialRaw: string | null }) {
  releaseUnclaimedCall();
  mockUsesPersonal = opts.usesPersonal;
  keychainRaw = opts.initialRaw;
  failRead = false;
  store.reset();
  let endedCount = 0;
  const props: CallProps = {
    cfg, alias: node.alias, nodeId: node.node_id, desktop: true, collapsed: false,
    onCollapse: noop, onDraft: noop, onRefresh: noop,
    onEnd: () => { endedCount++; },
  };
  await act(async () => { root.render(createElement(Host, props)); });
  assert.equal(call.stage, 'ready');
  await act(() => call.start());
  assert.equal(call.stage, 'live');
  return {
    getEndedCount: () => endedCount,
    unmount: async () => { await act(async () => { root.render(null); }); },
  };
}

let passed = 0, total = 0;
const check = async (name: string, fn: () => Promise<void>) => {
  total++; await fn(); passed++; console.log(`  ✓ ${name}`);
};

async function main() {
  await check('1. Active Hub-ASR desktop call survives window.focus AND unrelated personal credential save without calling onEnd', async () => {
    const h = await runActiveCall({ usesPersonal: false, initialRaw: null });
    await act(async () => { await fireWindowFocus(); });
    assert.equal(call.stage, 'live', 'Hub-ASR call stays live after window.focus');
    assert.equal(h.getEndedCount(), 0, 'onEnd not called on window.focus');

    // Even if personal credentials are saved in Settings while a Hub-ASR call is active,
    // the Hub-ASR call does not depend on personal credentials and must stay alive.
    await act(async () => { await store.save(CREDS_A); });
    assert.equal(call.stage, 'live', 'Hub-ASR call stays live when unrelated personal key is saved');
    assert.equal(h.getEndedCount(), 0, 'onEnd not called for Hub-ASR call on personal key save');
    await h.unmount();
  });

  await check('2. Active personal-key desktop call survives window.focus (unchanged & transient keychain read error) without calling onEnd', async () => {
    const h = await runActiveCall({ usesPersonal: true, initialRaw: JSON.stringify(CREDS_A) });
    // Normal focus with unchanged credentials
    await act(async () => { await fireWindowFocus(); });
    assert.equal(call.stage, 'live', 'Personal-key call stays live on unchanged window.focus');
    assert.equal(h.getEndedCount(), 0, 'onEnd not called on unchanged window.focus');

    // Transient keychain read failure on window.focus must NOT wipe cache or kill active call
    failRead = true;
    await act(async () => { await fireWindowFocus(); });
    failRead = false;
    assert.equal(call.stage, 'live', 'Personal-key call stays live on transient focus readRaw() failure');
    assert.equal(h.getEndedCount(), 0, 'onEnd not called on transient focus readRaw() failure');
    assert.equal((await store.load())?.accessToken, CREDS_A.accessToken, 'cached credentials preserved');

    // Re-saving identical credentials does not kill active call
    await act(async () => { await store.save({ ...CREDS_A }); });
    assert.equal(call.stage, 'live', 'Personal-key call stays live when identical credentials are re-saved');
    assert.equal(h.getEndedCount(), 0);
    await h.unmount();
  });

  await check('3. Active personal-key desktop call ends cleanly when personal key genuinely changes or is cleared', async () => {
    const h1 = await runActiveCall({ usesPersonal: true, initialRaw: JSON.stringify(CREDS_A) });
    const beforeClosed = sessionsClosed;
    keychainRaw = JSON.stringify(CREDS_B);
    await act(async () => { await fireWindowFocus(); });
    assert.equal(h1.getEndedCount(), 1, 'onEnd called when focus detects real key change');
    assert.ok(sessionsClosed > beforeClosed, 'session closed on real key change');
    await h1.unmount();

    const h2 = await runActiveCall({ usesPersonal: true, initialRaw: JSON.stringify(CREDS_B) });
    await act(async () => { await store.clear(); });
    assert.equal(h2.getEndedCount(), 1, 'onEnd called when personal key is cleared');
    await h2.unmount();
  });

  await act(() => root.unmount());
  console.log(`voice-call-focus-credentials: ${passed}/${total} passed`);
}

void main();
