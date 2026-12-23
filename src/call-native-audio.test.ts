import { strict as assert } from 'node:assert';
import { readFileSync } from 'node:fs';
import { mock } from 'bun:test';
import { bindAndroidCallFocus, androidCallPlaybackMode } from './call-audio-lock';
import { bytesToBase64 } from './voice-wav';

type Listener = (event: { id: string; seq?: number; rate?: number; pcm?: string; echoCancellation?: boolean; hangup?: boolean }) => void;
let owner = '', stops = 0, ended = 0, clears = 0;
const audio: { seq: number; data: string }[] = [];
const events = new Map<string, Listener>();
const module = {
  addListener(name: string, fn: Listener) {
    events.set(name, fn);
    return { remove: () => events.delete(name) };
  },
  async start(id: string) { owner = id; return { input: 'Test mic', output: '' }; },
  async startRealtime(id: string) { owner = id; return { input: 'Test mic', output: 'Test output' }; },
  async playPcm(id: string, seq: number, data: string) { assert.equal(id, owner); audio.push({ seq, data }); },
  async clearPcm(id: string) { assert.equal(id, owner); clears++; },
  async stop(id: string) { assert.equal(id, owner); stops++; },
};
mock.module('react-native', () => ({ Platform: { OS: 'android' } }));
mock.module('expo', () => ({ requireOptionalNativeModule: (name: string) =>
  name === 'AnetCallAudio' ? module : null }));
const { openNativeCall, androidCallAvailable, iosCallAvailable } = await import('../modules/anet-call-audio');
assert.ok(androidCallAvailable && !iosCallAvailable);
const samples = new Int16Array([0, 1200, -4096, -32768, 32767]);
const packet = { pcm: bytesToBase64(new Uint8Array(samples.buffer)), rate: 16000 };
const states: boolean[] = [];
const capture = openNativeCall((pcm, rate, aec) => {
  assert.deepEqual(pcm, samples);
  assert.equal(rate, 16000);
  states.push(aec);
}, () => ended++);
assert.equal((await capture.ready).input, 'Test mic');
const feed = events.get('onCallSamples')!;
feed({ id: 'previous', ...packet, echoCancellation: true });
feed({ id: owner, ...packet });
feed({ id: owner, ...packet, echoCancellation: true });
feed({ id: owner, ...packet, echoCancellation: false });
const end = events.get('onCallEnded')!;
end({ id: 'previous' });
assert.equal(ended, 0);
end({ id: owner });
capture.stop();
capture.stop();
feed({ id: owner, ...packet, echoCancellation: true });
end({ id: owner });
assert.deepEqual(states, [false, true, false]);
assert.equal(ended, 1);
assert.equal(stops, 1);
assert.equal(events.size, 0);
assert.equal(clears, 0);
const realtime = openNativeCall(() => {}, () => ended++, true);
assert.equal((await realtime.ready).output, 'Test output');
const played = events.get('onCallPlayed')!;
const player = realtime.speaker!;
let started = 0, drained = 0;
player.enqueue(samples, () => started++);
await Promise.resolve();
assert.equal(started, 1);
assert.deepEqual(audio[0], { seq: 1, data: packet.pcm });
const wait = player.drained().then(() => drained++);
played({ id: 'previous', seq: 1 });
await Promise.resolve();
assert.equal(drained, 0);
player.clear();
await wait;
assert.equal(clears, 1);
player.enqueue(samples, () => started++);
const next = player.drained().then(() => drained++);
played({ id: owner, seq: 1 });
await Promise.resolve();
assert.equal(drained, 1);
played({ id: owner, seq: 2 });
await next;
assert.equal(drained, 2);
realtime.stop();
assert.equal(events.size, 0);
assert.equal(stops, 2);
let hangups = 0;
const oldOwner = owner;
const active = openNativeCall(() => {}, () => ended++, false, { onHangup: () => hangups++ });
await active.ready;
const notify = events.get('onCallEnded')!;
notify({ id: oldOwner, hangup: true });
assert.equal(hangups, 0);
notify({ id: owner, hangup: true });
active.stop();
notify({ id: owner, hangup: true });
assert.equal(hangups, 1);
assert.equal(ended, 1);
assert.equal(events.size, 0);
const lost = openNativeCall(() => {}, () => ended++, false, { onHangup: () => hangups++ });
await lost.ready;
events.get('onCallEnded')!({ id: owner, hangup: false });
lost.stop();
assert.equal(hangups, 1);
assert.equal(ended, 2);
const first = new AbortController(), second = new AbortController();
assert.equal(androidCallPlaybackMode(), 'doNotMix');
bindAndroidCallFocus(first.signal);
assert.equal(androidCallPlaybackMode(), 'mixWithOthers');
bindAndroidCallFocus(second.signal);
first.abort();
assert.equal(androidCallPlaybackMode(), 'mixWithOthers');
second.abort();
assert.equal(androidCallPlaybackMode(), 'doNotMix');
console.log('PASS Android notification hangup, interruption, and native focus ownership');
console.log('PASS Android call PCM, AEC, ownership, playout, interruption and stop');

// #6627: Android standard call (!realtime) must never report echoCancellation=true,
// Android playSpeech configures speaker routing & audio focus without touching iOS allowsRecording,
// and Android system TTS falls back once without `voice` on error / silent done / start timeout.
{
  const kt = readFileSync(
    new URL('../modules/anet-call-audio/android/src/main/java/expo/modules/anetcallaudio/AnetCallAudioModule.kt', import.meta.url),
    'utf8',
  );
  assert.ok(
    /val\s+realtime\s*:\s*Boolean/.test(kt) &&
    /val\s+processed\s*=\s*call\.realtime\s*&&\s*enabled/.test(kt),
    'AnetCallAudioModule.kt gates echoCancellation on call.realtime so standard calls never fake AEC',
  );

  const playbackSrc = readFileSync(new URL('./SpeechPlayback.tsx', import.meta.url), 'utf8');
  assert.ok(
    playbackSrc.includes("Platform.OS === 'android'") &&
    /else\s+if\s*\(\s*Platform\.OS\s*===\s*'android'\s*\)[\s\S]*?setAudioModeAsync\(\{[^}]*playsInSilentMode:\s*true[^}]*shouldRouteThroughEarpiece:\s*false[^}]*interruptionMode:\s*androidCallPlaybackMode\(\)[^}]*\}\)/.test(playbackSrc),
    'SpeechPlayback.tsx sets Android speaker routing & audio focus during calls without changing iOS allowsRecording',
  );
  const androidBranch = playbackSrc.slice(playbackSrc.indexOf("Platform.OS === 'android'"));
  assert.ok(
    !androidBranch.slice(0, 260).includes('allowsRecording'),
    'Android call branch does not touch allowsRecording',
  );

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
  const { speakNativeSystemVoice } = await import('./call-media');

  type SpeakCall = { text: string; options?: Record<string, unknown> };

  // 1) Android: voice specified -> onError -> retries once without voice -> succeeds.
  {
    const calls: SpeakCall[] = [];
    let stopCalls = 0, starts = 0;
    const results: boolean[] = [];
    const speechMock = {
      speak(text: string, options?: Record<string, unknown>) {
        calls.push({ text, options });
        if (calls.length === 1) {
          (options?.onError as (() => void) | undefined)?.();
        } else {
          (options?.onStart as (() => void) | undefined)?.();
          (options?.onDone as (() => void) | undefined)?.();
        }
      },
      async stop() { stopCalls++; },
    };
    speakNativeSystemVoice(speechMock, {
      text: '你好，测试语音',
      language: 'zh-CN',
      voice: 'com.oem.bad.voice',
      isAndroid: true,
      isStopped: () => false,
      onStart: () => { starts++; },
      onFinish: failed => { results.push(failed); },
      onCancel: () => assert.fail('unexpected cancel'),
    });
    assert.equal(calls.length, 2);
    assert.equal(calls[0].options?.voice, 'com.oem.bad.voice');
    assert.equal('voice' in (calls[1].options ?? {}), false, 'retry omits voice');
    assert.equal(calls[1].options?.language, 'zh-CN');
    assert.equal(calls[1].options?.useApplicationAudioSession, true);
    assert.equal(stopCalls, 1);
    assert.equal(starts, 1);
    assert.deepEqual(results, [false]);
  }

  // 2) Android: voice specified -> silent onDone (without onStart) -> retries once without voice -> succeeds.
  {
    const calls: SpeakCall[] = [];
    let starts = 0;
    const results: boolean[] = [];
    const speechMock = {
      speak(text: string, options?: Record<string, unknown>) {
        calls.push({ text, options });
        if (calls.length === 1) {
          (options?.onDone as (() => void) | undefined)?.();
        } else {
          (options?.onStart as (() => void) | undefined)?.();
          (options?.onDone as (() => void) | undefined)?.();
        }
      },
      async stop() {},
    };
    speakNativeSystemVoice(speechMock, {
      text: '静默结束降级重试',
      language: 'zh-CN',
      voice: 'com.oem.silent.voice',
      isAndroid: true,
      isStopped: () => false,
      onStart: () => { starts++; },
      onFinish: failed => { results.push(failed); },
      onCancel: () => assert.fail('unexpected cancel'),
    });
    assert.equal(calls.length, 2);
    assert.equal('voice' in (calls[1].options ?? {}), false);
    assert.equal(starts, 1);
    assert.deepEqual(results, [false]);
  }

  // 3) Android: voice specified -> hangs past startTimeoutMs -> stops stale attempt (ignoring onStopped) & retries without voice.
  {
    const calls: SpeakCall[] = [];
    let starts = 0, cancels = 0;
    const results: boolean[] = [];
    let firstOnStopped: (() => void) | undefined;
    const speechMock = {
      speak(text: string, options?: Record<string, unknown>) {
        calls.push({ text, options });
        if (calls.length === 1) {
          firstOnStopped = options?.onStopped as (() => void) | undefined;
        } else {
          (options?.onStart as (() => void) | undefined)?.();
          (options?.onDone as (() => void) | undefined)?.();
        }
      },
      async stop() { firstOnStopped?.(); },
    };
    speakNativeSystemVoice(speechMock, {
      text: '超时降级重试',
      language: 'zh-CN',
      voice: 'com.oem.hang.voice',
      isAndroid: true,
      isStopped: () => false,
      onStart: () => { starts++; },
      onFinish: failed => { results.push(failed); },
      onCancel: () => { cancels++; },
      startTimeoutMs: 20,
    });
    await new Promise(resolve => setTimeout(resolve, 60));
    assert.equal(calls.length, 2);
    assert.equal('voice' in (calls[1].options ?? {}), false);
    assert.equal(cancels, 0, 'stale onStopped from first attempt is ignored');
    assert.equal(starts, 1);
    assert.deepEqual(results, [false]);
  }

  // 4) Android: retry ALSO fails (or finishes without onStart) -> reports failure honestly, no infinite retry.
  {
    const calls: SpeakCall[] = [];
    const results: boolean[] = [];
    const speechMock = {
      speak(text: string, options?: Record<string, unknown>) {
        calls.push({ text, options });
        (options?.onDone as (() => void) | undefined)?.();
      },
      async stop() {},
    };
    speakNativeSystemVoice(speechMock, {
      text: '两次均未出声',
      language: 'zh-CN',
      voice: 'com.oem.broken.voice',
      isAndroid: true,
      isStopped: () => false,
      onStart: () => assert.fail('never started'),
      onFinish: failed => { results.push(failed); },
      onCancel: () => assert.fail('unexpected cancel'),
    });
    assert.equal(calls.length, 2);
    assert.deepEqual(results, [true], 'honestly surfaces playback failure instead of silent success');
  }

  // 5) iOS: does not retry without voice on error.
  {
    const calls: SpeakCall[] = [];
    const results: boolean[] = [];
    const speechMock = {
      speak(text: string, options?: Record<string, unknown>) {
        calls.push({ text, options });
        (options?.onError as (() => void) | undefined)?.();
      },
      async stop() {},
    };
    speakNativeSystemVoice(speechMock, {
      text: 'iOS direct error',
      language: 'zh-CN',
      voice: 'com.apple.voice',
      isAndroid: false,
      isStopped: () => false,
      onStart: () => {},
      onFinish: failed => { results.push(failed); },
      onCancel: () => {},
    });
    assert.equal(calls.length, 1);
    assert.deepEqual(results, [true]);
  }

  console.log('PASS #6627 Android standard call AEC gating, speaker audio mode and system TTS fallback retry');
}
