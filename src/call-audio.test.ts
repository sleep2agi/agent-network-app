import { strict as assert } from 'node:assert';
import { CallAudioGate } from './call-audio';

let opened = 0, closed = 0, clipped = 0, retained = 0;
const vad = new CallAudioGate({
  begin() { opened++; }, end() { closed++; }, tooLong() { clipped++; }, pcm() { retained++; },
});
const signal = (ticks: number, level = 3500) => new Int16Array(320 * ticks).fill(level);
vad.feed(signal(100, 0), 16000, 1);
vad.feed(signal(3), 16000, 1);
vad.feed(signal(200, 0), 16000, 1);
assert.equal(opened, 0, 'ignore silence and clicks');
vad.feed(signal(12), 16000, 1);
vad.feed(signal(45, 0), 16000, 1);
assert.equal(opened, 1);
assert.equal(closed, 1);
assert.ok(retained <= 55 && retained >= 43);
vad.feed(signal(1260), 16000, 1);
vad.reset(); // Session and playback reset the gate synchronously on overflow.
vad.feed(signal(400), 16000, 1);
vad.feed(signal(60, 0), 16000, 1);
assert.equal(clipped, 1);
assert.equal(opened, 2, 'trailing speech never starts a second instruction');
assert.equal(closed, 1, 'truncated command not finalized');
vad.feed(signal(5), 16000, 1, true);
assert.equal(opened, 2);
vad.feed(signal(2), 16000, 1, true);
assert.equal(opened, 3, 'barge-in in 140ms');
vad.reset();

// Stereo Android buffers and a short pause mid-sentence.
const stereo = (n: number, level = 6000) => new Int16Array(2 * 960 * n).fill(level);
vad.feed(stereo(8), 48000, 2);
vad.feed(stereo(20, 0), 48000, 2);
assert.equal(closed, 1);
vad.feed(stereo(8), 48000, 2);
vad.feed(stereo(26, 0), 48000, 2);
assert.equal(opened, 4);
assert.equal(closed, 2);

// Non-frame-aligned callbacks preserve the beginning of a quiet instruction.
const sentence = signal(16, 1200);
for (let i = 0; i < sentence.length; i += 223) vad.feed(sentence.slice(i, i + 223), 16000, 1);
vad.feed(signal(26, 0), 16000, 1);
assert.equal(opened, 5);
assert.equal(closed, 3);
console.log('PASS call audio: silence, clipped tail, barge-in, stereo, pauses, split buffers');
