import { strict as assert } from 'node:assert';
import { mock } from 'bun:test';
import { clearSpeakerVerifyDiagnostics, enrollSpeakerProfile, getSpeakerVerifyDiagnostics } from './speaker-profile';
import type { HubConfig } from './api';

// Keep the actual listen(), verifier and Utterance. Only substitute platform/provider boundaries.
const voice = (hz: number, harmonics: number[]) => Int16Array.from({ length: 32 * 320 }, (_, i) =>
  harmonics.reduce((s, h) => s + 2500 * Math.sin(i * 2 * Math.PI * hz * h / 16000), 0));
const owner = voice(130, [3, 4, 5, 9, 18]), other = voice(215, [3, 6, 10, 14]);
const profile = enrollSpeakerProfile([owner]);
assert.ok(profile);
let only = true, pushed: number[] = [], captions: string[] = [];
mock.module('react-native', () => ({ Platform: { OS: 'web' } }));
mock.module('./SpeechPlayback', () => ({ playSpeech() {} }));
mock.module('./voice-credentials', () => ({ loadVoiceCredentials: async () => ({}) }));
mock.module('./voice-prefs', () => ({ currentPrimarySpeakerOnly: () => only, currentSpeakerProfile: () => profile,
  currentPersonalDoubaoVoiceId: () => '', loadPersonalDoubaoVoiceId: async () => '' }));
const hub = await import('./hub-voice');
mock.module('./hub-voice', () => ({ ...hub, speechForAccount: () => false, sameVoiceAccount: () => false,
  getHubVoiceSnapshot: () => ({ updatedAt: 0 }) }));
mock.module('./doubao-tts', () => ({ allowPersonalDoubaoTtsReprobeOnNewCall() {}, canUsePersonalDoubaoTts: () => false,
  DOUBAO_TTS_COOLDOWN_MS: 0, DoubaoTtsError: Error, markPersonalDoubaoTtsUnavailable() {}, synthesizeDoubaoTts() {} }));
mock.module('./system-voice', () => ({ resolveSystemVoice: async () => null }));
mock.module('./useVoiceInput', () => ({ currentRoute: () => 'stream', nativeWsFactory() {}, transcribeCaptured() { throw Error('unexpected fallback'); } }));
mock.module('./doubao-sauc-fallback', () => ({ createAutoFallbackStreamSession: (_: unknown, cb: { onInterim(s: string): void }) => ({
  push(pcm: Int16Array) { pushed.push(...pcm); cb.onInterim('partial'); },
  finish: async () => ({ ok: true, text: 'final' }), cancel() {},
}) }));
const { getCallSpeech } = await import('./call-media');
const speech = await getCallSpeech({} as HubConfig);
assert.ok(speech);
const listen = async () => {
  pushed = []; captions = [];
  const session = speech.listen(t => captions.push(t));
  await Promise.resolve(); await Promise.resolve();
  return session;
};
clearSpeakerVerifyDiagnostics();
const own = await listen(); own.push(owner.subarray(0, 5000));
assert.equal(pushed.length, 0); assert.equal(captions.length, 0);
own.push(owner.subarray(5000)); assert.ok(captions.length);
assert.equal(await own.finish(), 'final'); assert.deepEqual(pushed, [...owner]);
assert.equal(getSpeakerVerifyDiagnostics()[0]?.verified, true);
const foreign = await listen(); foreign.push(other);
assert.equal(await foreign.finish(), ''); assert.equal(pushed.length, 0); assert.equal(captions.length, 0);
assert.equal(getSpeakerVerifyDiagnostics()[0]?.reason, 'mismatch');
const switched = await listen(); switched.push(owner); const before = captions.length; switched.push(other);
assert.equal(await switched.finish(), ''); assert.deepEqual(pushed, [...owner]); assert.equal(captions.length, before);
assert.equal(getSpeakerVerifyDiagnostics()[0]?.reason, 'crosstalk');
const overlap = await listen(); overlap.push(owner.map((v, i) => (v + other[i]) / 2));
assert.equal(await overlap.finish(), ''); assert.equal(pushed.length, 0); assert.equal(captions.length, 0);
assert.equal(getSpeakerVerifyDiagnostics()[0]?.crosstalkDetected, true);
only = false;
const bypass = await listen(); bypass.push(other.subarray(0, 100)); assert.equal(pushed.length, 100);
assert.deepEqual(captions, ['partial']); assert.equal(await bypass.finish(), 'final');
console.log('PASS: stream prebuffer, owner, foreign, handoff, overlap, diagnostics and disabled bypass');
