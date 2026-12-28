// 轻量级端侧声学特征分析与本人声纹校验（纯 TypeScript，零第三方依赖，单帧 < 0.2ms）。
//
// 职责：
// 1. 256 点实数 Radix-2 FFT + 300–3400Hz 人声频带能量比 + 13 维梅尔子带谱平坦度，供 call-audio.ts 抑制风噪与稳态底噪；
// 2. 轻量本人声纹特征向量 SpeakerProfile（F0 基频统计 + L2 归一化去均值 13 维对数梅尔包络），仅存本机偏好，绝不上传原始音频；
// 3. 通话中增量校验 SpeakerVerifier，返回 [0, 1] 余弦相似度与通过判定，非本人旁人语音本地拦截不触发自动说完即发。

import { toStreamPcm } from './voice-utterance';

export const SPEAKER_SAMPLE_RATE = 16000;
export const SPEAKER_FRAME_SAMPLES = 320; // 20 ms @ 16 kHz
export const SPEAKER_MEL_BANDS = 13;
export const DEFAULT_SPEAKER_VERIFY_THRESHOLD = 0.68;
export const LEGACY_V1_VERIFY_THRESHOLD = 0.65;
export const SPEAKER_DIAGNOSTICS_MAX = 20;
export const MIN_ENROLL_VOICED_FRAMES = 20; // >= 400 ms effective speech during 3-5s enrollment
export const MIN_VERIFY_VOICED_FRAMES = 8;

const FFT_SIZE = 256;
const HALF_FFT = FFT_SIZE >> 1;
const SPEECH_BIN_LO = 5; // 5 * 62.5 Hz = 312.5 Hz (filters <250Hz wind / plosive rumble)
const SPEECH_BIN_HI = 54; // 54 * 62.5 Hz = 3375 Hz
const F0_MIN_HZ = 75;
const F0_MAX_HZ = 420;
const F0_LAG_MIN = Math.floor(SPEAKER_SAMPLE_RATE / F0_MAX_HZ); // 38
const F0_LAG_MAX = Math.ceil(SPEAKER_SAMPLE_RATE / F0_MIN_HZ); // 214

export type SpeakerProfile = ({ version: 1; legacyV1?: true } | {
  version: 2; mfccMean: number[]; mfccStd: number[]; centroidHz: number; slope: number; relativeFloor?: true;
}) & {
  createdAt: number;
  sampleFrames: number;
  f0Mean: number;
  f0Std: number;
  melMean: number[];
};

export type FrameAcousticStats = {
  rms: number;
  /** Real oscillating waveform vs synthetic constant DC step signal. */
  hasAc: boolean;
  /** Energy fraction in 300-3400Hz telephone speech band over full AC spectrum. */
  speechBandRatio: number;
  /** Geometric / arithmetic mean across 13 speech-band mel filters (0 = tonal/harmonic, 1 = flat white noise). */
  spectralFlatness: number;
};

export type SpeakerVerifyResult = {
  reason: 'verified' | 'too_short' | 'missing_pitch' | 'mismatch' | 'crosstalk';
  ownerWindowRatio?: number;
  crosstalkDetected?: boolean;
  verified: boolean;
  score: number;
  voicedFrames: number;
  f0Mean: number;
};

export type SpeakerVerifyDiagnostic = {
  at: number;
  profileVersion: 1 | 2;
  verified: boolean;
  reason: SpeakerVerifyResult['reason'];
  score: number;
  threshold: number;
  f0Mean: number;
  profileF0Mean: number;
  voicedFrames: number;
  ownerWindowRatio: number;
  crosstalkDetected: boolean;
};

const verifyDiagnostics: SpeakerVerifyDiagnostic[] = [];
const diagnosticListeners = new Set<() => void>();

export function recordSpeakerVerifyDiagnostic(entry: SpeakerVerifyDiagnostic): void {
  verifyDiagnostics.unshift(entry);
  if (verifyDiagnostics.length > SPEAKER_DIAGNOSTICS_MAX) verifyDiagnostics.length = SPEAKER_DIAGNOSTICS_MAX;
  for (const fn of diagnosticListeners) {
    try { fn(); } catch { /* listener errors must not disrupt audio capture */ }
  }
}

export function getSpeakerVerifyDiagnostics(): readonly SpeakerVerifyDiagnostic[] {
  return verifyDiagnostics.slice();
}

export function clearSpeakerVerifyDiagnostics(): void {
  if (!verifyDiagnostics.length) return;
  verifyDiagnostics.length = 0;
  for (const fn of diagnosticListeners) {
    try { fn(); } catch { /* ignore */ }
  }
}

export function subscribeSpeakerVerifyDiagnostics(listener: () => void): () => void {
  diagnosticListeners.add(listener);
  return () => { diagnosticListeners.delete(listener); };
}

export function formatSpeakerVerifyDiagnostics(entries: readonly SpeakerVerifyDiagnostic[] = verifyDiagnostics): string {
  if (!entries.length) return 'speaker-verify: no records';
  return entries.map(e => {
    const ts = new Date(e.at).toISOString().slice(11, 19);
    const verdict = e.verified ? 'PASS' : 'BLOCK';
    return `${ts} ${verdict} reason=${e.reason} v${e.profileVersion} score=${e.score.toFixed(3)}/${e.threshold.toFixed(2)} f0=${e.f0Mean.toFixed(1)}/${e.profileF0Mean.toFixed(1)}Hz frames=${e.voicedFrames} ratio=${e.ownerWindowRatio.toFixed(2)} xtalk=${e.crosstalkDetected ? 1 : 0}`;
  }).join('\n');
}

// ── Precomputed FFT & Mel Filterbank Tables (allocated once, zero per-frame GC) ──

const HANN = new Float64Array(FFT_SIZE);
for (let i = 0; i < FFT_SIZE; i++) {
  HANN[i] = 0.5 * (1 - Math.cos((2 * Math.PI * i) / (FFT_SIZE - 1)));
}

const BIT_REV = new Uint16Array(FFT_SIZE);
for (let i = 0; i < FFT_SIZE; i++) {
  let x = i, r = 0;
  for (let b = 0; b < 8; b++) {
    r = (r << 1) | (x & 1);
    x >>= 1;
  }
  BIT_REV[i] = r;
}

const TWIDDLE_COS = new Float64Array(HALF_FFT);
const TWIDDLE_SIN = new Float64Array(HALF_FFT);
for (let k = 0; k < HALF_FFT; k++) {
  const angle = (-2 * Math.PI * k) / FFT_SIZE;
  TWIDDLE_COS[k] = Math.cos(angle);
  TWIDDLE_SIN[k] = Math.sin(angle);
}

const hzToMel = (hz: number) => 2595 * Math.log10(1 + hz / 700);
const melToHz = (mel: number) => 700 * (10 ** (mel / 2595) - 1);

type MelTap = { bin: number; weight: number };
const MEL_FILTERS: readonly (readonly MelTap[])[] = (() => {
  const melLo = hzToMel(300);
  const melHi = hzToMel(3400);
  const edges = new Float64Array(SPEAKER_MEL_BANDS + 2);
  for (let i = 0; i < edges.length; i++) {
    const hz = melToHz(melLo + ((melHi - melLo) * i) / (SPEAKER_MEL_BANDS + 1));
    edges[i] = (hz * FFT_SIZE) / SPEAKER_SAMPLE_RATE;
  }
  const filters: MelTap[][] = [];
  for (let m = 0; m < SPEAKER_MEL_BANDS; m++) {
    const left = edges[m], center = edges[m + 1], right = edges[m + 2];
    const taps: MelTap[] = [];
    const lo = Math.max(1, Math.floor(left));
    const hi = Math.min(HALF_FFT - 1, Math.ceil(right));
    for (let bin = lo; bin <= hi; bin++) {
      let w = 0;
      if (bin >= left && bin <= center && center > left) w = (bin - left) / (center - left);
      else if (bin > center && bin <= right && right > center) w = (right - bin) / (right - center);
      if (w > 1e-4) taps.push({ bin, weight: w });
    }
    if (!taps.length) {
      const nearest = Math.max(1, Math.min(HALF_FFT - 1, Math.round(center)));
      taps.push({ bin: nearest, weight: 1 });
    }
    filters.push(taps);
  }
  return filters;
})();

// Scratch buffers reused per synchronous call (JS is single-threaded).
const fftRe = new Float64Array(FFT_SIZE);
const fftIm = new Float64Array(FFT_SIZE);
const powerSpec = new Float64Array(HALF_FFT + 1);
const melEnergyBuf = new Float64Array(SPEAKER_MEL_BANDS);
const N = SPEAKER_MEL_BANDS - 1;
const dct = Float64Array.from({ length: N * SPEAKER_MEL_BANDS }, (_, i) =>
  Math.sqrt(2 / SPEAKER_MEL_BANDS) * Math.cos(Math.PI / SPEAKER_MEL_BANDS *
    (1 + Math.floor(i / SPEAKER_MEL_BANDS)) * (0.5 + i % SPEAKER_MEL_BANDS)));

function runFft256(frame: Int16Array, offset: number, mean: number) {
  for (let i = 0; i < FFT_SIZE; i++) {
    const rev = BIT_REV[i];
    const sample = offset + i < frame.length ? (frame[offset + i] - mean) : 0;
    fftRe[rev] = sample * HANN[i];
    fftIm[rev] = 0;
  }
  for (let size = 2; size <= FFT_SIZE; size <<= 1) {
    const half = size >> 1;
    const step = FFT_SIZE / size;
    for (let i = 0; i < FFT_SIZE; i += size) {
      for (let j = 0; j < half; j++) {
        const tw = j * step;
        const wr = TWIDDLE_COS[tw];
        const wi = TWIDDLE_SIN[tw];
        const idx1 = i + j;
        const idx2 = idx1 + half;
        const tr = wr * fftRe[idx2] - wi * fftIm[idx2];
        const ti = wr * fftIm[idx2] + wi * fftRe[idx2];
        fftRe[idx2] = fftRe[idx1] - tr;
        fftIm[idx2] = fftIm[idx1] - ti;
        fftRe[idx1] += tr;
        fftIm[idx1] += ti;
      }
    }
  }
  for (let k = 0; k <= HALF_FFT; k++) {
    const re = fftRe[k], im = fftIm[k];
    powerSpec[k] = re * re + im * im;
  }
}

/**
 * Compute per-frame RMS, 300-3400Hz speech-band energy ratio and 13-band mel spectral flatness.
 * Leaves `melEnergyBuf` populated for optional speaker-embedding extraction without re-running FFT.
 */
export function analyzeAudioFrame(frame: Int16Array): FrameAcousticStats {
  const n = frame.length;
  if (!n) return { rms: 0, hasAc: false, speechBandRatio: 0, spectralFlatness: 1 };
  let sum = 0;
  let totalEnergy = 0;
  for (let i = 0; i < n; i++) {
    const s = frame[i];
    sum += s;
    totalEnergy += s * s;
  }
  const mean = sum / n;
  const rms = Math.sqrt(totalEnergy / n);
  const acEnergy = Math.max(0, totalEnergy - n * mean * mean);
  if (totalEnergy <= 0 || acEnergy <= totalEnergy * 0.01) {
    return { rms, hasAc: false, speechBandRatio: 1, spectralFlatness: 0 };
  }

  const offset = n >= FFT_SIZE ? (n - FFT_SIZE) >> 1 : 0;
  runFft256(frame, offset, mean);

  let fullAcPower = 0;
  let speechPower = 0;
  for (let k = 1; k <= HALF_FFT; k++) {
    const p = powerSpec[k];
    fullAcPower += p;
    if (k >= SPEECH_BIN_LO && k <= SPEECH_BIN_HI) speechPower += p;
  }
  const speechBandRatio = fullAcPower > 0 ? speechPower / fullAcPower : 0;

  let logSum = 0;
  let linSum = 0;
  const eps = 1e-6;
  for (let m = 0; m < SPEAKER_MEL_BANDS; m++) {
    const taps = MEL_FILTERS[m];
    let e = 0;
    for (let j = 0; j < taps.length; j++) e += powerSpec[taps[j].bin] * taps[j].weight;
    melEnergyBuf[m] = e;
    const safe = e + eps;
    logSum += Math.log(safe);
    linSum += safe;
  }
  const geom = Math.exp(logSum / SPEAKER_MEL_BANDS);
  const arith = linSum / SPEAKER_MEL_BANDS;
  const spectralFlatness = arith > 0 ? Math.min(1, Math.max(0, geom / arith)) : 1;

  return { rms, hasAc: true, speechBandRatio, spectralFlatness };
}

/** Extract L2-normalized mean-centered 13-dim log-mel vector from the latest `analyzeAudioFrame` call. */
function extractNormalizedMelFromBuf(): Float64Array | null {
  const vec = new Float64Array(SPEAKER_MEL_BANDS);
  let mean = 0;
  for (let m = 0; m < SPEAKER_MEL_BANDS; m++) {
    const v = Math.log(melEnergyBuf[m] + 1);
    vec[m] = v;
    mean += v;
  }
  mean /= SPEAKER_MEL_BANDS;
  let normSq = 0;
  for (let m = 0; m < SPEAKER_MEL_BANDS; m++) {
    const c = vec[m] - mean;
    vec[m] = c;
    normSq += c * c;
  }
  if (normSq < 1e-6) return null;
  const inv = 1 / Math.sqrt(normSq);
  for (let m = 0; m < SPEAKER_MEL_BANDS; m++) vec[m] *= inv;
  return vec;
}

/** Fast normalized autocorrelation F0 estimator (80-400Hz) on a 16kHz mono 20ms frame. */
export function estimatePitchHz(frame: Int16Array): number {
  const n = frame.length;
  if (n < F0_LAG_MAX + 32) return 0;
  let mean = 0;
  for (let i = 0; i < n; i++) mean += frame[i];
  mean /= n;

  // Coarse search (stride 2 on lag, stride 2 on samples -> ~4k ops) + ±2 fine refinement.
  let bestLag = 0;
  let bestCorr = 0;
  const evalLag = (lag: number, stride: number) => {
    const end = n - lag;
    let num = 0, e1 = 0, e2 = 0;
    for (let i = 0; i < end; i += stride) {
      const a = frame[i] - mean;
      const b = frame[i + lag] - mean;
      num += a * b;
      e1 += a * a;
      e2 += b * b;
    }
    const denom = Math.sqrt(e1 * e2);
    return denom > 1e-6 ? num / denom : 0;
  };
  for (let lag = F0_LAG_MIN; lag <= F0_LAG_MAX; lag += 2) {
    const c = evalLag(lag, 2);
    if (c > bestCorr) { bestCorr = c; bestLag = lag; }
  }
  if (bestLag === 0 || bestCorr < 0.38) return 0;

  let refinedLag = bestLag;
  let refinedCorr = evalLag(bestLag, 1);
  for (let lag = Math.max(F0_LAG_MIN, bestLag - 2); lag <= Math.min(F0_LAG_MAX, bestLag + 2); lag++) {
    if (lag === bestLag) continue;
    const c = evalLag(lag, 1);
    if (c > refinedCorr) { refinedCorr = c; refinedLag = lag; }
  }
  if (refinedCorr < 0.45) return 0;
  return SPEAKER_SAMPLE_RATE / refinedLag;
}

export function clamp01(v: number): number {
  if (!Number.isFinite(v)) return 0;
  return v < 0 ? 0 : v > 1 ? 1 : v;
}

function l2Normalize(arr: number[]): number[] | null {
  let sq = 0;
  for (let i = 0; i < arr.length; i++) sq += arr[i] * arr[i];
  if (!Number.isFinite(sq) || sq < 1e-8) return null;
  const inv = 1 / Math.sqrt(sq);
  return arr.map(v => v * inv);
}

function robustF0Stats(values: number[]): { mean: number; std: number } {
  if (!values.length) return { mean: 0, std: 0 };
  const sorted = [...values].sort((a, b) => a - b);
  // Trim top/bottom 15% to reject pitch-doubling/halving outliers.
  const trim = Math.floor(sorted.length * 0.15);
  const core = sorted.slice(trim, Math.max(trim + 1, sorted.length - trim));
  let sum = 0;
  for (const v of core) sum += v;
  const mean = sum / core.length;
  let varSum = 0;
  for (const v of core) varSum += (v - mean) ** 2;
  const std = Math.sqrt(varSum / core.length);
  return { mean, std };
}

export function compareSpeakerFeatures(
  profile: SpeakerProfile,
  melUnit: readonly number[],
  f0Mean: number,
): number {
  if (profile.melMean.length !== SPEAKER_MEL_BANDS || melUnit.length !== SPEAKER_MEL_BANDS) return 0;
  let dot = 0;
  for (let i = 0; i < SPEAKER_MEL_BANDS; i++) dot += profile.melMean[i] * melUnit[i];
  const melSim = clamp01(dot);
  if (profile.f0Mean >= F0_MIN_HZ && profile.f0Mean <= F0_MAX_HZ && f0Mean >= F0_MIN_HZ && f0Mean <= F0_MAX_HZ) {
    const semitoneDiff = 12 * Math.abs(Math.log2(f0Mean / profile.f0Mean));
    const profileStdSemitones = profile.f0Std > 0
      ? (12 * profile.f0Std) / (profile.f0Mean * Math.LN2)
      : 1.9;
    const sigma = Math.max(3.5, Math.min(5.0, profileStdSemitones * 2.0));
    const f0Sim = Math.exp(-0.5 * (semitoneDiff / sigma) ** 2);
    return clamp01(0.65 * melSim + 0.35 * f0Sim);
  }
  return 0.5 * melSim;
}

/** Incrementally collects voiced frames during an utterance and verifies against an enrolled SpeakerProfile. */
export class SpeakerVerifier {
  constructor(private readonly enrollmentFrame?: (pcm: Int16Array, hz: number) => void) {}
  static windowed(profile: SpeakerProfile) {
    const score = (pcm: Int16Array, minFrames: number) => {
      const verifier = new SpeakerVerifier(); verifier.push(pcm);
      return verifier.classify(profile, DEFAULT_SPEAKER_VERIFY_THRESHOLD, minFrames);
    };
    return new WindowedSpeakerVerifier(profile, score);
  }
  private pending = new Int16Array(0);
  private melSum = new Float64Array(SPEAKER_MEL_BANDS);
  private mfccMean = new Float64Array(N);
  private mfccM2 = new Float64Array(N);
  private centroidSum = 0;
  private slopeSum = 0;
  private voicedFrames = 0;
  private activeFrames = 0;
  private f0Values: number[] = [];

  reset() {
    this.pending = new Int16Array(0);
    this.melSum.fill(0);
    this.mfccMean.fill(0);
    this.mfccM2.fill(0);
    this.centroidSum = this.slopeSum = 0;
    this.voicedFrames = 0;
    this.activeFrames = 0;
    this.f0Values = [];
  }

  push(pcm16kMono: Int16Array) {
    if (!pcm16kMono.length) return;
    let input: Int16Array;
    if (this.pending.length) {
      input = new Int16Array(this.pending.length + pcm16kMono.length);
      input.set(this.pending);
      input.set(pcm16kMono, this.pending.length);
    } else {
      input = pcm16kMono;
    }
    let offset = 0;
    while (offset + SPEAKER_FRAME_SAMPLES <= input.length) {
      const frame = input.subarray(offset, offset + SPEAKER_FRAME_SAMPLES);
      offset += SPEAKER_FRAME_SAMPLES;
      this.pushFrame(frame);
    }
    this.pending = offset < input.length ? input.slice(offset) : new Int16Array(0);
  }

  private pushFrame(frame: Int16Array) {
    const stats = analyzeAudioFrame(frame);
    if (!stats.hasAc || stats.rms < 240) return;
    this.activeFrames++;
    if (stats.speechBandRatio < 0.32 || stats.spectralFlatness > 0.64) return;
    const mel = extractNormalizedMelFromBuf();
    if (!mel) return;
    this.voicedFrames++;
    const f0 = estimatePitchHz(frame);
    if (f0 < F0_MIN_HZ || f0 > F0_MAX_HZ) return;
    // Count unpitched speech for coverage, not for the vocal-tract template.
    this.f0Values.push(f0);
    this.enrollmentFrame?.(frame, f0);
    for (let m = 0; m < SPEAKER_MEL_BANDS; m++) this.melSum[m] += mel[m];
    // DCT-II of log powers. Omit c0 so changing gain does not shift the template.
    let slope = 0;
    const floor = Math.max(1, Math.max(...melEnergyBuf) * 0.002); // -27 dB relative to frame peak (power)
    for (let m = 0; m < SPEAKER_MEL_BANDS; m++) {
      melEnergyBuf[m] = Math.log(Math.max(floor, melEnergyBuf[m]));
      slope += (m - 6) * melEnergyBuf[m];
    }
    this.slopeSum += slope / 182; // regression slope per mel band; sum((m-6)^2) = 182
    let energy = 0, moment = 0;
    for (let k = SPEECH_BIN_LO; k <= SPEECH_BIN_HI; k++) {
      energy += powerSpec[k]; moment += k * powerSpec[k];
    }
    this.centroidSum += (moment / energy) * SPEAKER_SAMPLE_RATE / FFT_SIZE;
    for (let k = 0; k < N; k++) {
      let c = 0;
      for (let m = 0; m < SPEAKER_MEL_BANDS; m++) c += melEnergyBuf[m] * dct[k * SPEAKER_MEL_BANDS + m];
      const delta = c - this.mfccMean[k];
      this.mfccMean[k] += delta / this.f0Values.length;
      this.mfccM2[k] += delta * (c - this.mfccMean[k]);
    }
  }

  buildProfile(now = Date.now()): SpeakerProfile | null {
    if (this.voicedFrames < MIN_ENROLL_VOICED_FRAMES || !this.hasPitch()) return null;
    const melMean = l2Normalize(Array.from(this.melSum));
    if (!melMean) return null;
    const f0 = robustF0Stats(this.f0Values);
    return {
      version: 2,
      relativeFloor: true,
      mfccMean: Array.from(this.mfccMean, v => +v.toFixed(4)),
      mfccStd: Array.from(this.mfccM2, v => +Math.sqrt(Math.max(0, v / this.f0Values.length)).toFixed(4)),
      centroidHz: Math.round(this.centroidSum / this.f0Values.length),
      slope: +(this.slopeSum / this.f0Values.length).toFixed(4),
      createdAt: now,
      sampleFrames: this.voicedFrames,
      f0Mean: Math.round(f0.mean * 10) / 10,
      f0Std: Math.round(f0.std * 10) / 10,
      melMean: melMean.map(v => Math.round(v * 1e5) / 1e5),
    };
  }

  private hasPitch() { return this.f0Values.length >= Math.max(4, Math.ceil(this.voicedFrames * 0.35)); }

  evaluate(profile: SpeakerProfile, threshold = DEFAULT_SPEAKER_VERIFY_THRESHOLD): SpeakerVerifyResult {
    return this.classify(profile, threshold, MIN_VERIFY_VOICED_FRAMES);
  }

  private classify(profile: SpeakerProfile, threshold: number, minFrames: number): SpeakerVerifyResult {
    if (this.activeFrames >= MIN_VERIFY_VOICED_FRAMES && !this.hasPitch()) {
      return { verified: false, reason: 'missing_pitch', score: 0, voicedFrames: this.voicedFrames, f0Mean: 0 };
    }
    if (this.voicedFrames < minFrames) {
      return { verified: false, reason: 'too_short', score: 0, voicedFrames: this.voicedFrames, f0Mean: 0 };
    }
    const melUnit = l2Normalize(Array.from(this.melSum));
    if (!melUnit) {
      return { verified: false, reason: 'mismatch', score: 0, voicedFrames: this.voicedFrames, f0Mean: 0 };
    }
    const f0 = robustF0Stats(this.f0Values);
    const pitchOk = this.hasPitch() && profile.f0Mean >= F0_MIN_HZ && profile.f0Mean <= F0_MAX_HZ;
    let score = compareSpeakerFeatures(profile, melUnit, pitchOk ? f0.mean : 0);
    if (profile.version === 2) {
      let dist = 0, dot = 0, aa = 0, bb = 0;
      for (let k = 0; k < N; k++) {
        const a = this.mfccMean[k], b = profile.mfccMean[k];
        const denom = Math.max(1.6, Math.min(4.8, profile.mfccStd[k] * 1.4));
        dist += ((a - b) / denom) ** 2;
        dot += a * b; aa += a * a; bb += b * b;
      }
      const centroidPenalty = 0.35 * ((this.centroidSum / this.f0Values.length - profile.centroidHz) / 900) ** 2;
      const slopePenalty = 0.35 * ((this.slopeSum / this.f0Values.length - profile.slope) / 1.0) ** 2;
      const shape = Math.exp(-0.5 * (dist / N + centroidPenalty + slopePenalty));
      const mfccCos = aa > 0 && bb > 0 ? clamp01(dot / Math.sqrt(aa * bb)) : 0;
      if (pitchOk) score = 0.45 * score + 0.30 * shape + 0.25 * mfccCos;
    }
    const effectiveThreshold = profile.version === 1 ? Math.min(threshold, LEGACY_V1_VERIFY_THRESHOLD) : threshold;
    const verified = pitchOk && score >= effectiveThreshold;
    return {
      verified,
      reason: verified ? 'verified' : !pitchOk ? 'missing_pitch' : 'mismatch',
      score: Math.round(score * 1000) / 1000,
      voicedFrames: this.voicedFrames,
      f0Mean: Math.round(f0.mean * 10) / 10,
    };
  }
}

// Cancel one periodic component, then look for a substantial independent periodic
// residual. Test both directions: a lone foreign voice also survives an owner comb.
function twoPitches(pcm: Int16Array, ownerHz: number): boolean {
  if (!(ownerHz >= F0_MIN_HZ && ownerHz <= F0_MAX_HZ)) return false;
  const period = SPEAKER_SAMPLE_RATE / ownerHz;
  const diff = (lag: number, output?: Int16Array) => {
    let energy = 0, residual = 0;
    for (let j = 0; j < SPEAKER_FRAME_SAMPLES; j++) {
      const i = pcm.length - SPEAKER_FRAME_SAMPLES + j;
      const a = pcm[i], b = pcm[i - lag], d = a - b;
      energy += a * a + b * b; residual += d * d;
      if (output) output[j] = d / 2;
    }
    return residual / Math.max(1, energy);
  };
  let best = Infinity, lag = 0;
  for (let k = Math.round(period * 0.89); k <= Math.round(period * 1.12); k++) {
    const loss = diff(k);
    if (loss < best) { best = loss; lag = k; }
  }
  if (best < 0.10 || best > 0.9) return false;
  const residual = new Int16Array(SPEAKER_FRAME_SAMPLES);
  diff(lag, residual);
  const hz = estimatePitchHz(residual);
  if (!hz || Math.abs(Math.log2(hz * lag / SPEAKER_SAMPLE_RATE)) < 0.12) return false;
  const second = diff(Math.round(SPEAKER_SAMPLE_RATE / hz), residual);
  const recovered = estimatePitchHz(residual);
  return second > 0.1 && second < 0.9 && Math.abs(Math.log2(recovered / ownerHz)) < 0.17;
}

const LONG_WINDOW_SAMPLES = 32 * SPEAKER_FRAME_SAMPLES; // 640 ms long window
const LONG_HOP_SAMPLES = 16 * SPEAKER_FRAME_SAMPLES; // 320 ms slide hop
const MAX_PENDING_AUDIO_SAMPLES = 30 * SPEAKER_SAMPLE_RATE;

class WindowedSpeakerVerifier {
  private whole = new SpeakerVerifier();
  private analysisBuf = new Int16Array(LONG_WINDOW_SAMPLES);
  private analysisSize = 0;
  private pendingAudio: Int16Array[] = [];
  private pendingSamples = 0;
  private ownerWindows = 0;
  private activeWindows = 0;
  private consecutiveForeign = 0;
  private strongForeignWindows = 0;
  private seenOwner = false;
  private crosstalk = false;
  private allowInterimFlag = false;
  private closed = false;
  private lastResult?: SpeakerVerifyResult;
  private readonly effectiveThreshold: number;

  constructor(private profile: SpeakerProfile, private score: (pcm: Int16Array, minFrames: number) => SpeakerVerifyResult) {
    this.effectiveThreshold = profile.version === 1
      ? Math.min(DEFAULT_SPEAKER_VERIFY_THRESHOLD, LEGACY_V1_VERIFY_THRESHOLD)
      : DEFAULT_SPEAKER_VERIFY_THRESHOLD;
  }

  get status() {
    return {
      ownerWindowRatio: this.activeWindows ? this.ownerWindows / this.activeWindows : 0,
      crosstalkDetected: this.crosstalk,
      allowInterim: this.allowInterimFlag && !this.crosstalk,
    };
  }

  private bufferPending(pcm: Int16Array) {
    if (!pcm.length) return;
    const copy = pcm.slice();
    this.pendingAudio.push(copy);
    this.pendingSamples += copy.length;
    while (this.pendingSamples > MAX_PENDING_AUDIO_SAMPLES && this.pendingAudio.length > 1) {
      const dropped = this.pendingAudio.shift()!;
      this.pendingSamples -= dropped.length;
    }
  }

  private flushPending(emit: (pcm: Int16Array) => void) {
    if (!this.pendingAudio.length) return;
    const batch = this.pendingAudio;
    this.pendingAudio = [];
    this.pendingSamples = 0;
    for (const chunk of batch) emit(chunk);
  }

  private discardPending() {
    this.pendingAudio = [];
    this.pendingSamples = 0;
  }

  private countDualPitch(pcm: Int16Array): { hits: number; total: number } {
    let hits = 0, total = 0;
    for (let i = 0; i + 640 <= pcm.length; i += 640) {
      total++;
      if (twoPitches(pcm.subarray(i, i + 640), this.profile.f0Mean)) hits++;
    }
    return { hits, total };
  }

  push(pcm: Int16Array, emit: (approved: Int16Array) => void) {
    if (this.closed || this.crosstalk || !pcm.length) return;
    this.whole.push(pcm);
    for (let offset = 0; offset < pcm.length && !this.crosstalk;) {
      const n = Math.min(LONG_WINDOW_SAMPLES - this.analysisSize, pcm.length - offset);
      const slice = pcm.subarray(offset, offset + n);
      this.bufferPending(slice);
      this.analysisBuf.set(slice, this.analysisSize);
      offset += n;
      this.analysisSize += n;
      if (this.analysisSize === LONG_WINDOW_SAMPLES) {
        this.inspectLongWindow(emit);
        this.analysisBuf.copyWithin(0, LONG_HOP_SAMPLES);
        this.analysisSize = LONG_WINDOW_SAMPLES - LONG_HOP_SAMPLES;
      }
    }
  }

  private inspectLongWindow(emit: (pcm: Int16Array) => void) {
    const winCheck = this.score(this.analysisBuf, MIN_VERIFY_VOICED_FRAMES);
    const tail = this.analysisBuf.subarray(LONG_WINDOW_SAMPLES - LONG_HOP_SAMPLES);
    const tailCheck = this.score(tail, MIN_VERIFY_VOICED_FRAMES);
    const { hits: dualHits, total: dualTotal } = this.countDualPitch(this.analysisBuf);
    const sustainedOverlap = dualTotal >= 8 && dualHits >= Math.max(6, Math.ceil(dualTotal * 0.35))
      && (!winCheck.verified || winCheck.score < this.effectiveThreshold + 0.08);
    if (sustainedOverlap) {
      this.crosstalk = true;
      this.allowInterimFlag = false;
      this.discardPending();
      return;
    }

    if (winCheck.voicedFrames >= MIN_VERIFY_VOICED_FRAMES || winCheck.reason === 'missing_pitch') {
      this.activeWindows++;
    }
    const tailStrongForeign = tailCheck.reason === 'mismatch' && tailCheck.voicedFrames >= 10 && tailCheck.score < 0.48;
    if (winCheck.verified && !tailStrongForeign) {
      this.seenOwner = true;
      this.ownerWindows++;
      this.consecutiveForeign = 0;
      this.allowInterimFlag = true;
      this.flushPending(emit);
      return;
    }

    this.allowInterimFlag = false;
    const strongForeign = winCheck.reason === 'mismatch' && winCheck.voicedFrames >= 16 && winCheck.score < 0.48 && tailStrongForeign;
    const moderateForeign = (winCheck.reason === 'mismatch' && winCheck.voicedFrames >= 12 && winCheck.score < 0.56) || tailStrongForeign;
    if (strongForeign) {
      this.strongForeignWindows++;
      this.consecutiveForeign++;
    } else if (moderateForeign) {
      this.consecutiveForeign++;
    } else {
      // Unvoiced pause or brief vowel/tone variation: never discard buffered audio or latch crosstalk.
      this.consecutiveForeign = 0;
    }

    if (this.seenOwner && (this.strongForeignWindows >= 1 || this.consecutiveForeign >= 2)) {
      this.crosstalk = true;
      this.discardPending();
    }
  }

  finish(emit: (pcm: Int16Array) => void): SpeakerVerifyResult {
    if (this.closed && this.lastResult) return this.lastResult;
    if (!this.crosstalk && this.analysisSize >= MIN_VERIFY_VOICED_FRAMES * SPEAKER_FRAME_SAMPLES) {
      const tail = this.analysisBuf.subarray(0, this.analysisSize);
      const tailCheck = this.score(tail, MIN_VERIFY_VOICED_FRAMES);
      const { hits: dualHits, total: dualTotal } = this.countDualPitch(tail);
      if (dualTotal >= 6 && dualHits >= Math.max(4, Math.ceil(dualTotal * 0.35)) && (!tailCheck.verified || tailCheck.score < this.effectiveThreshold + 0.08)) {
        this.crosstalk = true;
        this.discardPending();
      } else if (this.seenOwner && tailCheck.reason === 'mismatch' && tailCheck.voicedFrames >= 12 && tailCheck.score < 0.48) {
        this.strongForeignWindows++;
        this.crosstalk = true;
        this.discardPending();
      }
    }
    this.closed = true;
    const check = this.whole.evaluate(this.profile);
    const ownerWindowRatio = this.activeWindows
      ? Math.round((this.ownerWindows / this.activeWindows) * 1000) / 1000
      : (check.verified ? 1 : 0);
    const windowOk = this.activeWindows === 0
      || ownerWindowRatio >= 0.35
      || (this.strongForeignWindows === 0 && check.score >= this.effectiveThreshold);
    const verified = check.verified && !this.crosstalk && windowOk;
    if (verified) {
      this.allowInterimFlag = true;
      this.flushPending(emit);
    } else {
      this.allowInterimFlag = false;
      this.discardPending();
    }
    const result: SpeakerVerifyResult = {
      ...check,
      verified,
      ownerWindowRatio,
      crosstalkDetected: this.crosstalk,
      reason: this.crosstalk ? 'crosstalk' : verified ? 'verified' : check.verified ? 'mismatch' : check.reason,
    };
    this.lastResult = result;
    recordSpeakerVerifyDiagnostic({
      at: Date.now(),
      profileVersion: this.profile.version,
      verified: result.verified,
      reason: result.reason,
      score: result.score,
      threshold: this.effectiveThreshold,
      f0Mean: result.f0Mean,
      profileF0Mean: this.profile.f0Mean,
      voicedFrames: result.voicedFrames,
      ownerWindowRatio,
      crosstalkDetected: this.crosstalk,
    });
    return result;
  }
}

/** Enroll a local SpeakerProfile from 3-5s of recorded PCM chunks (raw audio is discarded immediately). */
export function assessEnrollmentQuality(
  chunks: readonly Int16Array[],
  sampleRate = SPEAKER_SAMPLE_RATE,
  channels = 1,
) {
  let pitchedFrames = 0, samples = 0, signal = 0, residual = 0;
  const pitches: number[] = [];
  const verifier = new SpeakerVerifier((frame, hz) => {
    pitchedFrames++;
    pitches.push(12 * Math.log2(hz));
    const lag = Math.round(SPEAKER_SAMPLE_RATE / hz);
    for (let i = lag; i < frame.length; i++) {
      const a = frame[i], b = frame[i - lag];
      signal += a * a + b * b;
      residual += (a - b) ** 2;
    }
  });
  for (const chunk of chunks) {
    if (!chunk.length) continue;
    const mono16k = sampleRate === SPEAKER_SAMPLE_RATE && channels === 1
      ? chunk
      : toStreamPcm(chunk, sampleRate, channels);
    verifier.push(mono16k);
    samples += mono16k.length;
  }
  // Periodic energy / one-period difference energy: a voicing quality proxy,
  // not a calibrated measurement of ambient sound pressure.
  const estimatedSnrDb = pitchedFrames ? 10 * Math.log10(Math.max(1e-6, signal / Math.max(1, residual) - 1)) : null;
  const pitchSpreadSemitones = robustF0Stats(pitches).std;
  const candidate = verifier.buildProfile();
  const reason = samples < MIN_ENROLL_VOICED_FRAMES * SPEAKER_FRAME_SAMPLES ? 'too_short'
    : !pitchedFrames ? 'missing_pitch' : pitchedFrames < MIN_ENROLL_VOICED_FRAMES ? 'insufficient_voicing'
    : estimatedSnrDb !== null && estimatedSnrDb < 6 ? 'too_noisy'
    : pitchSpreadSemitones > 4 ? 'unstable_pitch' : !candidate ? 'insufficient_voicing' : 'ok';
  return { reason, pitchedFrames, estimatedSnrDb, pitchSpreadSemitones, profile: reason === 'ok' ? candidate : null };
}

export function enrollSpeakerProfile(chunks: readonly Int16Array[], sampleRate = SPEAKER_SAMPLE_RATE, channels = 1): SpeakerProfile | null {
  return assessEnrollmentQuality(chunks, sampleRate, channels).profile;
}

export function parseSpeakerProfile(raw: string | null | undefined): SpeakerProfile | null {
  if (!raw) return null;
  try {
    const v = JSON.parse(raw);
    if (!v || typeof v !== 'object' || (v.version !== 1 && v.version !== 2)) return null;
    if (!Array.isArray(v.melMean) || v.melMean.length !== SPEAKER_MEL_BANDS) return null;
    const mel = v.melMean.map((x: unknown) => Number(x));
    if (mel.some((x: number) => !Number.isFinite(x))) return null;
    const norm = l2Normalize(mel);
    if (!norm) return null;
    const f0Mean = typeof v.f0Mean === 'number' && Number.isFinite(v.f0Mean) && v.f0Mean >= 0 && v.f0Mean <= 500 ? v.f0Mean : 0;
    const f0Std = typeof v.f0Std === 'number' && Number.isFinite(v.f0Std) && v.f0Std >= 0 && v.f0Std <= 200 ? v.f0Std : 0;
    const sampleFrames = typeof v.sampleFrames === 'number' && Number.isFinite(v.sampleFrames) && v.sampleFrames > 0 ? Math.floor(v.sampleFrames) : MIN_ENROLL_VOICED_FRAMES;
    const createdAt = typeof v.createdAt === 'number' && Number.isFinite(v.createdAt) ? v.createdAt : 0;
    const common = { createdAt, sampleFrames, f0Mean, f0Std, melMean: norm };
    if (v.version === 1) return { version: 1, legacyV1: true, ...common };
    const validVector = (a: unknown, min: number) => Array.isArray(a) && a.length === N
      && a.every(x => Number.isFinite(x) && x >= min && x <= 200);
    if (!validVector(v.mfccMean, -200) || !validVector(v.mfccStd, 0) ||
      !Number.isFinite(v.centroidHz) || v.centroidHz < 0 || v.centroidHz > 4000 || !Number.isFinite(v.slope)) return null;
    // Earlier v2 templates stored unfloored log power. Reconstruct their mean envelope
    // (c0 cancels in peak-relative clipping) and project it into the new coordinates once.
    let mfccMean = v.mfccMean as number[], slope = v.slope as number;
    if (v.relativeFloor !== true) {
      const envelope = Array.from({ length: SPEAKER_MEL_BANDS }, (_, m) =>
        mfccMean.reduce((s, x, k) => s + x * dct[k * SPEAKER_MEL_BANDS + m], 0));
      const floor = Math.max(...envelope) + Math.log(0.002);
      const clipped = envelope.map(x => Math.max(x, floor));
      slope = clipped.reduce((s, x, m) => s + (m - 6) * x, 0) / 182;
      mfccMean = mfccMean.map((_, k) => clipped.reduce((s, x, m) => s + x * dct[k * SPEAKER_MEL_BANDS + m], 0));
    }
    return { version: 2, ...common, relativeFloor: true, mfccMean, mfccStd: v.mfccStd, centroidHz: v.centroidHz, slope };
  } catch {
    return null;
  }
}
