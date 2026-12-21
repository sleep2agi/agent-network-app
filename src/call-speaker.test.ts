import assert from 'node:assert/strict';
import { webCallSpeaker } from './call-speaker';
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
