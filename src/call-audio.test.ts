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
assert.ok(retained <= 45 && retained >= 34);
vad.feed(signal(1260), 16000, 1);
vad.reset(); // Session and playback reset the gate synchronously on overflow.
vad.feed(signal(400), 16000, 1);
vad.feed(signal(60, 0), 16000, 1);
assert.equal(clipped, 1);
assert.equal(opened, 2, 'trailing speech never starts a second instruction');
assert.equal(closed, 1, 'truncated command not finalized');

// #6631: while playing (hardware AEC barge-in), ignore speaker bleed (<1150 rms)
// and short coughs (<10 frames / 200ms); open only on sustained loud user speech.
vad.feed(signal(14, 1050), 16000, 1, true);
assert.equal(opened, 2, 'ignore speaker bleed below 1150 rms while playing');
vad.feed(signal(7, 3500), 16000, 1, true);
assert.equal(opened, 2, 'ignore short cough (140ms) while playing');
vad.feed(signal(3, 3500), 16000, 1, true);
assert.equal(opened, 3, 'barge-in opens on sustained user speech (200ms)');
vad.reset();

// Stereo Android buffers: short pause (240ms) stays open; 360ms (18 frames) finalizes.
const stereo = (n: number, level = 6000) => new Int16Array(2 * 960 * n).fill(level);
vad.feed(stereo(8), 48000, 2);
vad.feed(stereo(12, 0), 48000, 2);
assert.equal(closed, 1, '240ms mid-sentence pause does not close');
vad.feed(stereo(8), 48000, 2);
vad.feed(stereo(18, 0), 48000, 2);
assert.equal(opened, 4);
assert.equal(closed, 2, '360ms trailing silence finalizes promptly');

// Non-frame-aligned callbacks preserve the beginning of a quiet instruction and close at 360ms.
const sentence = signal(16, 1200);
for (let i = 0; i < sentence.length; i += 223) vad.feed(sentence.slice(i, i + 223), 16000, 1);
vad.feed(signal(17, 0), 16000, 1);
assert.equal(closed, 2, '340ms is not yet enough to close');
vad.feed(signal(1, 0), 16000, 1);
assert.equal(opened, 5);
assert.equal(closed, 3, '360ms (18 frames) closes utterance');
console.log('PASS call audio: silence, clipped tail, barge-in, stereo, pauses, split buffers');
