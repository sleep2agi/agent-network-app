import { strict as assert } from 'node:assert';
import { mock } from 'bun:test';
import { bytesToBase64 } from './voice-wav';

type Listener = (event: { id: string; seq?: number; rate?: number; pcm?: string; echoCancellation?: boolean }) => void;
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
console.log('PASS Android call PCM, AEC, ownership, playout, interruption and stop');
