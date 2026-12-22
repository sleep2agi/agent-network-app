import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { __resetWebSpeechAudioForTest, playWebAudioMp3, unlockWebSpeechAudio, webCallSpeaker } from './call-speaker';
import { activeAudioPlaybackId, stopAllAudioPlayback } from './attachment-audio-model';

type Part = { onended?: (() => void) | null; stop(): void; disconnect(): void; start(time: number): void; connect(): void };
const parts: Part[] = [];
const starts: number[] = [];
let ended = 0, stopped = 0, lost = 0;
let channel: Float32Array;
const ctx = {
  state: 'running', currentTime: 1, destination: {},
  createBuffer(channels: number, length: number, rate: number) {
    assert.equal(channels, 1);
    assert.equal(rate, 24000);
    channel = new Float32Array(length);
    return { duration: length / rate, getChannelData: () => channel };
  },
  createBufferSource() {
    const source = { stop() { stopped++; }, disconnect() {}, connect() {}, start(time: number) { starts.push(time); } };
    parts.push(source);
    return source;
  },
};
const out = webCallSpeaker(ctx as unknown as AudioContext, () => lost++);
const samples = new Int16Array(2400).fill(-16384);
out.enqueue(samples, () => {});
out.enqueue(samples, () => {});
assert.ok(activeAudioPlaybackId());
assert.equal(channel![0], -0.5);
assert.ok(Math.abs(starts[1] - starts[0] - 0.1) < 1e-7);
const finished = out.drained().then(() => ended++);
parts[0].onended!();
await Promise.resolve();
assert.equal(ended, 0);
const stale = parts[1].onended!;
out.clear();
await finished;
assert.equal(stopped, 1);
assert.equal(lost, 0);
out.enqueue(samples, () => {});
assert.equal(starts[2], starts[0]);
const second = out.drained().then(() => ended++);
stale();
await Promise.resolve();
assert.equal(ended, 1);
parts[2].onended!();
await second;
assert.equal(ended, 2);
assert.equal(activeAudioPlaybackId(), null);
out.enqueue(samples, () => {});
stopAllAudioPlayback();
assert.equal(stopped, 2);
assert.equal(lost, 1);
assert.equal(activeAudioPlaybackId(), null);
assert.throws(() => out.enqueue(new Int16Array(24000 * 30 + 1), () => {}), /speaker_full/);
ctx.state = 'suspended';
assert.throws(() => out.enqueue(samples, () => {}), /speaker_unavailable/);
assert.equal(activeAudioPlaybackId(), null);
console.log('PASS call output: contiguous audio, real drain, interruption, late callbacks and audio focus');

// #6643: WebAudio MP3 playback bypasses Autoplay, handles stop/abort cleanup, and contracts hold across platforms.
{
  const prevAudioCtx = globalThis.AudioContext;
  let resumed = 0, decodedCount = 0, srcStarted = 0, srcStopped = 0, srcDisconnected = 0;
  let lastSource: { onended?: (() => void) | null; buffer?: unknown } | null = null;
  let mockState: 'suspended' | 'running' = 'suspended';
  class FakeAudioContext {
    get state() { return mockState; }
    destination = {};
    async resume() { resumed++; mockState = 'running'; }
    async close() {}
    async decodeAudioData(buf: ArrayBuffer) {
      decodedCount++;
      assert.ok(buf.byteLength >= 4);
      return { duration: 0.25 } as AudioBuffer;
    }
    createBufferSource() {
      const s = {
        buffer: null as unknown,
        onended: null as (() => void) | null,
        connect() {},
        start() { srcStarted++; },
        stop() { srcStopped++; },
        disconnect() { srcDisconnected++; },
      };
      lastSource = s;
      return s as unknown as AudioBufferSourceNode;
    }
  }
  try {
    (globalThis as unknown as { AudioContext: typeof AudioContext }).AudioContext = FakeAudioContext as unknown as typeof AudioContext;
    __resetWebSpeechAudioForTest();
    unlockWebSpeechAudio();
    assert.equal(resumed, 1, 'unlockWebSpeechAudio resumes suspended context inside user gesture');

    const mp3B64 = 'SUQzBAAAAAA=';
    const ctl1 = new AbortController();
    let playing1 = 0;
    const finished1: boolean[] = [];
    const pb1 = await playWebAudioMp3(mp3B64, ctl1.signal, f => finished1.push(f), () => playing1++);
    assert.ok(pb1);
    assert.equal(decodedCount, 1);
    assert.equal(srcStarted, 1);
    assert.equal(playing1, 1);
    lastSource?.onended?.();
    assert.deepEqual(finished1, [false]);
    assert.equal(srcDisconnected, 1);

    // Abort/stop cleanly stops & disconnects without calling finish(true).
    const ctl2 = new AbortController();
    const finished2: boolean[] = [];
    const pb2 = await playWebAudioMp3(mp3B64, ctl2.signal, f => finished2.push(f));
    assert.ok(pb2);
    ctl2.abort();
    assert.equal(srcStopped, 1);
    assert.equal(srcDisconnected, 2);
    lastSource?.onended?.();
    assert.deepEqual(finished2, []);

    const read = (rel: string) => readFileSync(new URL(rel, import.meta.url), 'utf8');
    const playbackSrc = read('./SpeechPlayback.tsx');
    assert.ok(playbackSrc.includes('activeNativePlayers.add(player)') && playbackSrc.includes('playWebAudioMp3('),
      'SpeechPlayback.tsx strong-refs expo-audio players and prefers WebAudio MP3 playback');
    const swiftSrc = read('../modules/anet-call-audio/ios/CallCapture.swift');
    assert.ok(swiftSrc.includes('overrideOutputAudioPort(.speaker)') && swiftSrc.includes('preferSpeakerIfNoExternalRoute'),
      'CallCapture.swift overrides speaker output when no external headphones/Bluetooth route is attached');
    const callUiSrc = read('./AgentCall.tsx');
    assert.ok(callUiSrc.includes('testID="call-playback-error"'),
      'AgentCall.tsx renders visible playback error alert when playbackFailed is true');
    const hookSrc = read('./useAgentCall.ts');
    assert.ok(hookSrc.includes('unlockWebSpeechAudio()'),
      'useAgentCall.ts unlocks Web AudioContext synchronously on call start');
  } finally {
    __resetWebSpeechAudioForTest();
    (globalThis as unknown as { AudioContext: typeof AudioContext }).AudioContext = prevAudioCtx;
  }
  console.log('PASS #6643: WebAudio MP3 playback, stop/abort cleanup, strong player ref, iOS speaker & playback error UI');
}
