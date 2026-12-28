import assert from 'node:assert/strict';
import { assessEnrollmentQuality, enrollSpeakerProfile, parseSpeakerProfile, SpeakerVerifier, type SpeakerProfile } from './speaker-profile';

// Synthetic identities, not recordings. Vary pitch contour, starting phase, level and duration per trial.
function voice(frames: number, hz: number, harmonics: number[], seed: number, level = 1800) {
  let phase = seed * 0.34;
  return Int16Array.from({ length: 320 * frames }, (_, i) => {
    phase += 2 * Math.PI * hz / 16000 * (1 + 0.018 * Math.sin(i / 1600 + seed));
    return level * harmonics.reduce((s, h) => s + Math.sin(phase * h + h * 0.03), 0);
  });
}
function mix(a: Int16Array, b: Int16Array, db: number) {
  const energy = (x: Int16Array) => x.reduce((s, v) => s + v * v, 0);
  const gain = Math.sqrt(energy(a) / energy(b)) * 10 ** (-db / 20);
  return a.map((v, i) => (v + gain * b[i]) / (1 + gain));
}
const H = [3, 4, 5, 9, 18], J = [5, 6, 12, 15, 22];
const clean = voice(150, 130, H, 0);
const quality = assessEnrollmentQuality([clean]);
assert.equal(quality.reason, 'ok');
const template = quality.profile!;
const legacy = parseSpeakerProfile(JSON.stringify({ version: 1, createdAt: 1, sampleFrames: 150,
  melMean: template.melMean, f0Mean: template.f0Mean, f0Std: template.f0Std }));
assert.ok(legacy?.version === 1 && legacy.legacyV1);
function verify(pcm: Int16Array, profile: SpeakerProfile = template) {
  const gate = SpeakerVerifier.windowed(profile);
  for (let i = 0; i < pcm.length; i += 320) gate.push(pcm.subarray(i, i + 320), () => {});
  return gate.finish(() => {});
}
const totals = new Map<string, { hits: number; n: number }>();
function count(key: string, hit: boolean) {
  const v = totals.get(key) ?? { hits: 0, n: 0 }; v.n++; v.hits += Number(hit); totals.set(key, v);
}
function noise(frames: number, seed: number) {
  return Int16Array.from({ length: frames * 320 }, () => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return (seed / 2 ** 32 - 0.5) * 12000;
  });
}
assert.equal(assessEnrollmentQuality([clean.subarray(0, 7 * 320)]).reason, 'too_short');
assert.equal(assessEnrollmentQuality([new Int16Array(32000)]).reason, 'missing_pitch');
assert.equal(enrollSpeakerProfile([mix(clean, noise(150, 42), 0)]), null);
for (let i = 0; i < 20; i++) {
  const n = [16, 32, 64, 100][i % 4];
  const own = voice(n, 127 + i % 7, H, i + 1, i % 2 ? 950 : 1800);
  const near = voice(n, 126 + i % 9, J, i + 11);
  const far = voice(n, 207 + i % 15, [3, 6, 10, 14], i + 21);
  count('FAR-near', verify(near).verified); count('FAR-far', verify(far).verified);
  count('FRR-clean', !verify(own).verified); count('FRR-v1', !verify(own, legacy).verified);
  // Real-speech surrogate: ±3.5 semitone pitch swings + multi-syllable unvoiced pause.
  const pause = new Int16Array(320 * 4);
  const tonal = new Int16Array([
    ...voice(14, 150 + (i % 5), H, i + 31, 1600),
    ...pause,
    ...voice(14, 112 + (i % 5), H, i + 41, 1400),
    ...pause,
    ...voice(16, 134 + (i % 7), H, i + 51, 1800),
  ]);
  count('FRR-tonal-v2', !verify(tonal).verified);
  count('FRR-tonal-v1', !verify(tonal, legacy).verified);
  // Foreigner speaks for longer, or is 3 dB louder during overlap.
  count('block-handoff', !verify(new Int16Array([...own.subarray(0, 320 * 12), ...far])).verified);
  count('block-overlap', !verify(mix(own, far, -3)).verified);
  // TV dialogue surrogate and room babble (two voices + broadband floor), not identical white-noise trials.
  for (const [label, bg] of [['TV', far], ['room', mix(mix(near, far, 2), noise(n, i + 42), 4)]] as const) {
    for (const db of [0, 5, 10, 20]) count(`${label}-${db}dB-reject`, !verify(mix(own, bg, db)).verified);
  }
}
for (const [k,v] of totals) console.log(`${k}: ${v.hits}/${v.n} (${100*v.hits/v.n}%)`);
function rate(...keys: string[]) {
  const values = keys.map(k => totals.get(k)!);
  return values.reduce((s,v) => s+v.hits,0) / values.reduce((s,v) => s+v.n,0);
}
const far = rate('FAR-near','FAR-far'), block = rate('block-handoff','block-overlap');
const frr = rate('FRR-clean','FRR-v1','FRR-tonal-v2','FRR-tonal-v1','TV-20dB-reject','room-20dB-reject');
// Median amortized process CPU time, excluding fixture construction and JIT warm-up.
verify(clean); const times: number[] = [];
for (let i = 0; i < 7; i++) {
  const start = process.cpuUsage(); verify(clean); const d = process.cpuUsage(start);
  times.push((d.user + d.system) / 1000 / 150);
}
const ms = times.sort((a,b)=>a-b)[3];
console.log(`FAR=${100*far}% block=${100*block}% FRR=${100*frr}% CPU=${ms.toFixed(4)}ms/frame`);
assert.ok(far <= 0.05 && block >= 0.95 && frr <= 0.10 && ms < 0.5, 'voiceprint regression budget');
