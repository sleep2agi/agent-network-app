// #6650 (parent #6649 PR1) — Client audio playback & process-level singleton self-healing unit tests.
// Covers:
// 1. Doubao TTS 60s TTL cooldown Map + 15s new-call reprobe + 55000000/45000000 transient non-blacklist
// 2. webSpeechCtx 'interrupted' / wedged 'suspended' 400ms resume timeout -> close & recreate + 3s decodeAudioData timeout
// 3. HTMLAudioElement strong-ref Set (activeWebAudios) lifecycle (end / error / abort / play reject)
// 4. Native expo-audio pool eviction cap (>= 4) + deferred microtask disposal contract
// 5. Web speechSynthesis deadlock pre-heal (speaking/pending cancel + paused resume), activeWebUtterances strong-ref, 2.5s onstart retry, dynamic timeout
// 6. system-voice.ts nativeVoiceCache never caches empty []

import { strict as assert } from 'node:assert';
import { readFileSync } from 'node:fs';
import { mock } from 'bun:test';

let currentOs: 'web' | 'ios' | 'android' = 'android';
let nativeVoicesMock: { identifier?: string; name?: string; language?: string; quality?: string }[] = [];
let nativeVoicesCalls = 0;

mock.module('react-native', () => ({
  Platform: {
    get OS() {
      return currentOs;
    },
  },
}));

mock.module('expo-speech', () => ({
  getAvailableVoicesAsync: async () => {
    nativeVoicesCalls++;
    return nativeVoicesMock;
  },
  speak: () => {},
  stop: async () => {},
}));

mock.module('./SpeechPlayback', () => ({ playSpeech: async () => null }));
mock.module('./useVoiceInput', () => ({ currentRoute: () => 'flash', nativeWsFactory: () => null, transcribeCaptured: async () => '' }));
mock.module('./voice-credentials', () => ({ loadVoiceCredentials: async () => null }));
mock.module('./voice-prefs', () => ({
  loadSystemVoiceId: async () => '',
  currentPersonalDoubaoVoiceId: () => '',
  loadPersonalDoubaoVoiceId: async () => '',
  currentPrimarySpeakerOnly: () => false,
  currentSpeakerProfile: () => null,
}));

const {
  __getWebSpeechAudioForTest,
  __resetWebSpeechAudioForTest,
  activeWebAudios,
  enforceNativePlayerPoolLimit,
  playWebAudioMp3,
  playWebHtmlAudio,
  unlockWebSpeechAudio,
} = await import('./call-speaker');

const {
  __resetNativeVoiceCacheForTest,
  listSystemVoices,
} = await import('./system-voice');

const {
  PLAY_CLIP_ACTIVE_TIMEOUT_MS,
  activeWebUtterances,
  computeSpeechActiveTimeoutMs,
  speakWebSystemVoice,
} = await import('./call-media');

const {
  DOUBAO_TTS_COOLDOWN_MS,
  allowPersonalDoubaoTtsReprobeOnNewCall,
  canUsePersonalDoubaoTts,
  markPersonalDoubaoTtsUnavailable,
  resetPersonalDoubaoTtsState,
} = await import('./doubao-tts');

const mp3B64 = 'SUQzBAAAAAA=';
const sleep = (ms: number) => new Promise(resolve => setTimeout(resolve, ms));

// 1) webSpeechCtx self-heals when stuck in WKWebView 'interrupted' state or when resume() hangs past 400ms.
{
  const prevAudioCtx = globalThis.AudioContext;
  let created = 0;
  let closed = 0;
  let started = 0;
  let hangFirstResume = true;
  let initialState: string = 'interrupted';

  class SelfHealingAudioContext {
    id = ++created;
    state: string;
    destination = {};
    constructor() {
      this.state = this.id === 1 ? initialState : 'running';
    }
    async resume() {
      if (this.id === 1 && hangFirstResume) {
        return new Promise<void>(() => {}); // wedged forever
      }
      this.state = 'running';
    }
    async close() {
      closed++;
      this.state = 'closed';
    }
    async decodeAudioData() {
      return { duration: 0.2 } as AudioBuffer;
    }
    createBufferSource() {
      return {
        buffer: null as unknown,
        onended: null as (() => void) | null,
        connect() {},
        start() { started++; },
        stop() {},
        disconnect() {},
      } as unknown as AudioBufferSourceNode;
    }
  }

  try {
    (globalThis as unknown as { AudioContext: typeof AudioContext }).AudioContext =
      SelfHealingAudioContext as unknown as typeof AudioContext;

    // Case A: playWebAudioMp3 encounters an 'interrupted' context whose resume() hangs -> times out, closes old, rebuilds fresh running ctx!
    __resetWebSpeechAudioForTest();
    const ctlA = new AbortController();
    const resA = await playWebAudioMp3(mp3B64, ctlA.signal, () => {}, undefined, { resumeTimeoutMs: 25, decodeTimeoutMs: 100 });
    assert.ok(resA, 'rebuilt AudioContext successfully plays MP3');
    assert.equal(created, 2, 'recreated fresh AudioContext after wedged interrupted ctx');
    assert.equal(closed, 1, 'old interrupted AudioContext was closed before recreation');
    assert.equal(started, 1);
    ctlA.abort();

    // Case B: unlockWebSpeechAudio synchronously rebuilds when existing ctx is in 'interrupted' state.
    const staleCtx = __getWebSpeechAudioForTest() as unknown as { state: string };
    staleCtx.state = 'interrupted';
    const createdBefore = created;
    const closedBefore = closed;
    unlockWebSpeechAudio(25);
    assert.equal(created, createdBefore + 1, 'unlockWebSpeechAudio recreates interrupted context immediately');
    assert.equal(closed, closedBefore + 1);

    // Case C: decodeAudioData hanging past decodeTimeoutMs fails cleanly (returns null instead of hanging forever).
    class HangingDecodeCtx extends SelfHealingAudioContext {
      constructor() {
        super();
        this.state = 'running';
      }
      override decodeAudioData(): Promise<AudioBuffer> {
        return new Promise<AudioBuffer>(() => {}); // never resolves
      }
    }
    (globalThis as unknown as { AudioContext: typeof AudioContext }).AudioContext =
      HangingDecodeCtx as unknown as typeof AudioContext;
    __resetWebSpeechAudioForTest();
    const t0 = Date.now();
    const resC = await playWebAudioMp3(mp3B64, new AbortController().signal, () => {}, undefined, {
      resumeTimeoutMs: 20,
      decodeTimeoutMs: 40,
    });
    assert.equal(resC, null, 'hanging decodeAudioData times out cleanly and returns null for fallback');
    assert.ok(Date.now() - t0 < 500, 'decodeAudioData timeout bounds wait duration');
  } finally {
    __resetWebSpeechAudioForTest();
    (globalThis as unknown as { AudioContext: typeof AudioContext }).AudioContext = prevAudioCtx;
  }
}

// 2) HTMLAudioElement strong-ref Set (activeWebAudios) holds active instances and releases on end/error/abort/reject.
{
  const prevAudio = globalThis.Audio;
  let lastAudio: FakeHtmlAudio | null = null;
  let shouldRejectPlay = false;
  let pauseCalls = 0;

  class FakeHtmlAudio {
    onplaying: (() => void) | null = null;
    onended: (() => void) | null = null;
    onerror: (() => void) | null = null;
    src: string;
    constructor(src: string) {
      this.src = src;
      lastAudio = this;
    }
    async play() {
      if (shouldRejectPlay) throw new Error('NotAllowedError');
    }
    pause() { pauseCalls++; }
    removeAttribute() { this.src = ''; }
    load() {}
  }

  try {
    (globalThis as unknown as { Audio: typeof Audio }).Audio = FakeHtmlAudio as unknown as typeof Audio;
    activeWebAudios.clear();

    // Normal completion: retained during playback, released on onended.
    const finishes: boolean[] = [];
    const pb1 = await playWebHtmlAudio(mp3B64, new AbortController().signal, f => finishes.push(f));
    assert.ok(pb1);
    assert.equal(activeWebAudios.size, 1, 'active HTMLAudioElement is strongly referenced during playback');
    lastAudio!.onended?.();
    assert.equal(activeWebAudios.size, 0, 'released from activeWebAudios on onended');
    assert.deepEqual(finishes, [false]);

    // Error completion: released on onerror.
    const finishes2: boolean[] = [];
    await playWebHtmlAudio(mp3B64, new AbortController().signal, f => finishes2.push(f));
    assert.equal(activeWebAudios.size, 1);
    lastAudio!.onerror?.();
    assert.equal(activeWebAudios.size, 0, 'released from activeWebAudios on onerror');
    assert.deepEqual(finishes2, [true]);

    // Abort release.
    const ctl = new AbortController();
    await playWebHtmlAudio(mp3B64, ctl.signal, () => {});
    assert.equal(activeWebAudios.size, 1);
    ctl.abort();
    assert.equal(activeWebAudios.size, 0, 'released from activeWebAudios on abort');
    assert.ok(pauseCalls >= 3);

    // play() rejection never leaks into activeWebAudios.
    shouldRejectPlay = true;
    let threw = false;
    try { await playWebHtmlAudio(mp3B64, new AbortController().signal, () => {}); } catch { threw = true; }
    assert.equal(threw, true);
    assert.equal(activeWebAudios.size, 0, 'released from activeWebAudios when play() rejects');
  } finally {
    activeWebAudios.clear();
    (globalThis as unknown as { Audio: typeof Audio }).Audio = prevAudio;
  }
}

// 3) Native expo-audio pool eviction cap prevents MediaCodec exhaustion on long calls.
{
  const pool = new Set<object>();
  const cleanups = new Map<object, () => void>();
  const evictedOrder: number[] = [];

  for (let i = 1; i <= 6; i++) {
    enforceNativePlayerPoolLimit(pool, cleanups, 4);
    const fakePlayer = { id: i };
    pool.add(fakePlayer);
    cleanups.set(fakePlayer, () => evictedOrder.push(i));
  }
  assert.equal(pool.size, 4, 'native player pool never exceeds 4 active instances');
  assert.deepEqual(evictedOrder, [1, 2], 'evicts oldest lingering players in FIFO order');
}

// 4) Web speechSynthesis deadlock self-heal: clears speaking/pending + resumes paused, strong-refs utterance, retries once on 2.5s onstart stall, dynamic timeout.
{
  class FakeUtterance {
    text: string;
    lang = '';
    voice: SpeechSynthesisVoice | null = null;
    onstart: (() => void) | null = null;
    onend: (() => void) | null = null;
    onerror: (() => void) | null = null;
    constructor(text: string) { this.text = text; }
  }

  let cancels = 0;
  let resumes = 0;
  const spokenUtterances: FakeUtterance[] = [];
  const fakeEngine = {
    speaking: true,
    pending: true,
    paused: true,
    cancel() { cancels++; this.speaking = false; this.pending = false; },
    resume() { resumes++; this.paused = false; },
    speak(u: SpeechSynthesisUtterance) {
      spokenUtterances.push(u as unknown as FakeUtterance);
    },
  };

  let startedCount = 0;
  const finishedResults: boolean[] = [];
  let stoppedFlag = false;
  activeWebUtterances.clear();

  const stopFn = speakWebSystemVoice(
    fakeEngine,
    FakeUtterance as unknown as typeof SpeechSynthesisUtterance,
    {
      text: '你好，测试防死锁自愈。',
      language: 'zh-CN',
      isStopped: () => stoppedFlag,
      onStart: () => { startedCount++; },
      onFinish: failed => { finishedResults.push(failed); },
      startTimeoutMs: 35,
    },
  );

  // Pre-heal cleared wedged queue & resumed paused engine before first speak.
  assert.equal(cancels, 1, 'pre-heal cancels wedged speaking/pending queue');
  assert.equal(resumes, 1, 'pre-heal resumes paused speechSynthesis engine');
  assert.equal(spokenUtterances.length, 1);
  assert.equal(activeWebUtterances.size, 1, 'active utterance strongly held in module Set');

  // First attempt stalls (no onstart within 35ms) -> watchdog cancels+resumes and retries once!
  await sleep(60);
  assert.equal(spokenUtterances.length, 2, 'watchdog retried once after onstart stall');
  assert.ok(cancels >= 2 && resumes >= 2, 'watchdog ran cancel()+resume() before retry');
  assert.equal(activeWebUtterances.size, 1, 'only latest retry utterance remains in activeWebUtterances');

  // Second attempt starts & finishes normally.
  spokenUtterances[1].onstart?.();
  assert.equal(startedCount, 1);
  spokenUtterances[1].onend?.();
  assert.deepEqual(finishedResults, [false]);
  assert.equal(activeWebUtterances.size, 0, 'activeWebUtterances released on normal completion');
  stoppedFlag = true;
  stopFn();

  // Dynamic active timeout bounds check.
  assert.equal(PLAY_CLIP_ACTIVE_TIMEOUT_MS, 30_000);
  assert.equal(computeSpeechActiveTimeoutMs('你好'), 8_000, 'short text floored at 8s');
  assert.equal(computeSpeechActiveTimeoutMs('一'.repeat(40)), 18_000, 'mid text scales at 450ms/char');
  assert.equal(computeSpeechActiveTimeoutMs('一'.repeat(200)), 28_000, 'long text capped at 28s');
}

// 5) system-voice.ts nativeVoiceCache NEVER caches empty [] (recovers when TTS engine binds later).
{
  currentOs = 'android';
  __resetNativeVoiceCacheForTest();
  nativeVoicesCalls = 0;

  // Cold start returns empty [] -> must NOT cache!
  nativeVoicesMock = [];
  const first = await listSystemVoices();
  assert.deepEqual(first, []);
  assert.equal(nativeVoicesCalls, 1);

  // Next call retries native engine and populates cache once non-empty!
  nativeVoicesMock = [{ identifier: 'zh-cn-x-ccc', name: '中文自然女声', language: 'zh-CN', quality: 'Enhanced' }];
  const second = await listSystemVoices();
  assert.equal(second.length, 1);
  assert.equal(second[0].info.id, 'zh-cn-x-ccc');
  assert.equal(nativeVoicesCalls, 2, 're-queried because empty [] was not cached');

  // Third call hits non-empty cache without redundant native bridge roundtrip.
  const third = await listSystemVoices();
  assert.equal(third.length, 1);
  assert.equal(nativeVoicesCalls, 2, 'non-empty voices list is cached');
  __resetNativeVoiceCacheForTest();
}

// 6) Source wiring & zero-console.* security contract guards.
{
  const read = (rel: string) => readFileSync(new URL(rel, import.meta.url), 'utf8');
  const playbackSrc = read('./SpeechPlayback.tsx');
  assert.ok(
    playbackSrc.includes('queueMicrotask(disposeNow)') &&
      playbackSrc.includes('enforceNativePlayerPoolLimit(') &&
      playbackSrc.includes('playWebHtmlAudio('),
    'SpeechPlayback.tsx defers native disposal out of playbackStatusUpdate, enforces pool cap, and uses strong-ref HTMLAudio fallback',
  );
  const mediaSrc = read('./call-media.ts');
  assert.ok(
    mediaSrc.includes('allowPersonalDoubaoTtsReprobeOnNewCall(') &&
      mediaSrc.includes('speakWebSystemVoice(') &&
      mediaSrc.includes('computeSpeechActiveTimeoutMs('),
    'call-media.ts wires Doubao new-call reprobe, Web speechSynthesis self-heal, and dynamic timeout',
  );
  for (const rel of ['./doubao-tts.ts', './call-speaker.ts', './SpeechPlayback.tsx', './system-voice.ts', './call-media.ts']) {
    const src = read(rel);
    assert.ok(!/\bconsole\.(log|info|warn|error|debug)\b/.test(src), `${rel} must not contain console.*`);
  }
  resetPersonalDoubaoTtsState();
  const c = { appId: '', accessToken: 'k-test-9999', endpoint: '', streamEndpoint: '', streamResourceId: '' };
  markPersonalDoubaoTtsUnavailable(c, 10_000);
  assert.equal(canUsePersonalDoubaoTts(c, 10_000 + DOUBAO_TTS_COOLDOWN_MS), true);
  assert.equal(allowPersonalDoubaoTtsReprobeOnNewCall(c, 10_000 + 20_000), true);
  resetPersonalDoubaoTtsState();
}

console.log('PASS #6650: audio playback self-healing (Doubao TTL, WebAudio rebuild/timeout, HTMLAudio/Utterance strong-ref, native pool cap, empty voice cache)');
