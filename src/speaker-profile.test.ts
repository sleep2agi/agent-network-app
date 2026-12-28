// #6633 单测：抗风噪/稳态噪音 VAD + 本人声纹注册与校验 + 单帧耗时 <0.5ms + Hub ASR options 与旧 Hub 兼容回退。
import { readFileSync } from 'node:fs';
import { performance } from 'node:perf_hooks';
import { CallAudioGate } from './call-audio';
import {
  DEFAULT_SPEAKER_VERIFY_THRESHOLD,
  LEGACY_V1_VERIFY_THRESHOLD,
  SPEAKER_DIAGNOSTICS_MAX,
  SPEAKER_FRAME_SAMPLES,
  SPEAKER_MEL_BANDS,
  SPEAKER_SAMPLE_RATE,
  SpeakerVerifier,
  analyzeAudioFrame,
  clearSpeakerVerifyDiagnostics,
  estimatePitchHz,
  enrollSpeakerProfile,
  formatSpeakerVerifyDiagnostics,
  getSpeakerVerifyDiagnostics,
  parseSpeakerProfile,
  subscribeSpeakerVerifyDiagnostics,
} from './speaker-profile';
import {
  __resetHubSpeechApiForTest,
  runSpeechModel,
  sanitizeSpeechAsrOptions,
} from './hub-speech-api';
import {
  __resetHubVoiceForTest,
  captureSpeech,
  refreshHubVoiceConfig,
  setActiveHubVoiceConfig,
} from './hub-voice';
import { micConstraints } from './mic-device-model';
import type { HubConfig } from './api';

let p = 0, n = 0;
const ck = (name: string, ok: boolean, extra = '') => {
  n++;
  if (ok) { p++; console.log(`  ✓ ${name}`); }
  else console.log(`  ✗ ${name}${extra ? ` (${extra})` : ''}`);
};
const read = (rel: string) => readFileSync(new URL(rel, import.meta.url), 'utf8').replace(/\r\n?/g, '\n');

// Deterministic PRNG for repeatable broadband white noise.
function makeWhiteNoise(frames: number, amp = 2600): Int16Array {
  const out = new Int16Array(SPEAKER_FRAME_SAMPLES * frames);
  let seed = 0x12345678;
  for (let i = 0; i < out.length; i++) {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    const u = (seed / 0xffffffff) * 2 - 1;
    out[i] = Math.round(u * amp);
  }
  return out;
}

// Low-frequency wind / plosive rumble (<200Hz only).
function makeWindNoise(frames: number, amp = 3200): Int16Array {
  const out = new Int16Array(SPEAKER_FRAME_SAMPLES * frames);
  for (let i = 0; i < out.length; i++) {
    const t = i / SPEAKER_SAMPLE_RATE;
    const v = 0.5 * Math.sin(2 * Math.PI * 75 * t)
      + 0.35 * Math.sin(2 * Math.PI * 135 * t)
      + 0.15 * Math.sin(2 * Math.PI * 185 * t);
    out[i] = Math.round(v * amp);
  }
  return out;
}

// Synthetic voiced speaker with configurable fundamental F0 and 3 formant center frequencies (Hz).
function makeVoicedSpeaker(
  frames: number,
  f0: number,
  formants: readonly [number, number, number],
  amp = 3200,
): Int16Array {
  const out = new Int16Array(SPEAKER_FRAME_SAMPLES * frames);
  const bw = 140;
  const maxHarmonic = Math.floor(3300 / f0);
  const weights: Array<{ freq: number; gain: number }> = [];
  for (let h = 1; h <= maxHarmonic; h++) {
    const freq = h * f0;
    let gain = 0.03;
    for (let fi = 0; fi < formants.length; fi++) {
      const df = freq - formants[fi];
      const peak = fi === 0 ? 1.0 : fi === 1 ? 0.72 : 0.45;
      gain += peak / (1 + (df / bw) ** 2);
    }
    weights.push({ freq, gain });
  }
  const norm = weights.reduce((s, w) => s + w.gain, 0) || 1;
  for (let i = 0; i < out.length; i++) {
    const t = i / SPEAKER_SAMPLE_RATE;
    let s = 0;
    for (let k = 0; k < weights.length; k++) {
      s += weights[k].gain * Math.sin(2 * Math.PI * weights[k].freq * t);
    }
    out[i] = Math.max(-32767, Math.min(32767, Math.round((s / norm) * amp * 2.4)));
  }
  return out;
}

// 440Hz oscillator tone matching tests/desktop-call/drive.mjs window.talk().
function makeTone(frames: number, hz: number, amp = 3200): Int16Array {
  const out = new Int16Array(SPEAKER_FRAME_SAMPLES * frames);
  for (let i = 0; i < out.length; i++) {
    out[i] = Math.round(amp * Math.sin((2 * Math.PI * hz * i) / SPEAKER_SAMPLE_RATE));
  }
  return out;
}

async function run() {
  console.log('# 1 帧级抗噪 VAD：<200Hz 风噪与稳态宽带噪底 0 误触发，真实人声 0ms 劣化');
  {
    let opened = 0, closed = 0;
    const gate = new CallAudioGate({
      begin() { opened++; },
      end() { closed++; },
      tooLong() {},
      pcm() {},
    });

    const wind = makeWindNoise(100, 3600);
    gate.feed(wind, SPEAKER_SAMPLE_RATE, 1);
    ck('<200Hz 纯低频风噪 2 秒 0 误触发', opened === 0, `opened=${opened}`);

    const windStats = analyzeAudioFrame(wind.subarray(0, SPEAKER_FRAME_SAMPLES));
    ck('风噪帧 300-3400Hz 能量占比 < 0.2', windStats.speechBandRatio < 0.2, `ratio=${windStats.speechBandRatio.toFixed(3)}`);

    const white = makeWhiteNoise(100, 2200);
    gate.feed(white, SPEAKER_SAMPLE_RATE, 1);
    ck('稳态宽带白噪 2 秒 0 误触发', opened === 0, `opened=${opened}`);

    const whiteStats = analyzeAudioFrame(white.subarray(0, SPEAKER_FRAME_SAMPLES));
    ck('白噪谱平坦度 > 0.62 被识别为非人声', whiteStats.spectralFlatness > 0.62, `flatness=${whiteStats.spectralFlatness.toFixed(3)}`);

    // Silence settles noise floor, then real human voice opens promptly in 5 frames (100ms) and closes in 18 frames (360ms).
    const speechGate = new CallAudioGate({
      begin() { opened++; },
      end() { closed++; },
      tooLong() {},
      pcm() {},
    });
    const userVoice = makeVoicedSpeaker(20, 130, [520, 1180, 2350], 3400);
    speechGate.feed(userVoice.subarray(0, SPEAKER_FRAME_SAMPLES * 5), SPEAKER_SAMPLE_RATE, 1);
    ck('真实人声 5 帧（100ms）即刻起音（0ms 劣化）', opened === 1, `opened=${opened}`);
    speechGate.feed(new Int16Array(SPEAKER_FRAME_SAMPLES * 17), SPEAKER_SAMPLE_RATE, 1);
    ck('17 帧（340ms）静音尚未提前截断', closed === 0);
    speechGate.feed(new Int16Array(SPEAKER_FRAME_SAMPLES * 1), SPEAKER_SAMPLE_RATE, 1);
    ck('18 帧（360ms）静音极速收口保持不变', closed === 1);

    // 440Hz synthetic browser tone (desktop-call/drive.mjs) continues to trigger cleanly.
    let toneOpened = 0;
    const toneGate = new CallAudioGate({ begin() { toneOpened++; }, end() {}, tooLong() {}, pcm() {} });
    toneGate.feed(makeTone(8, 440, 3200), SPEAKER_SAMPLE_RATE, 1);
    ck('440Hz 合成人声（desktop-call drive）正常起音', toneOpened === 1);
  }

  console.log('# 2 轻量本人声纹注册与说话人校验（本人通过 vs 旁人拦截）');
  {
    const silence = new Int16Array(SPEAKER_FRAME_SAMPLES * 150);
    ck('静音无法录入声纹', enrollSpeakerProfile([silence], SPEAKER_SAMPLE_RATE, 1) === null);
    ck('纯风噪无法录入声纹', enrollSpeakerProfile([makeWindNoise(150, 3400)], SPEAKER_SAMPLE_RATE, 1) === null);

    // Enroll Speaker A: F0=130Hz, male formants [520, 1180, 2350].
    const enrollA = makeVoicedSpeaker(150, 130, [520, 1180, 2350], 3200);
    const profile = enrollSpeakerProfile([enrollA], SPEAKER_SAMPLE_RATE, 1);
    ck('3 秒本人清晰语音成功录入 13 维声纹特征',
      !!profile && profile.version === 2 && profile.mfccMean.length === 12 && profile.mfccStd.length === 12 &&
      profile.f0Mean >= 120 && profile.f0Mean <= 140,
      profile ? `f0=${profile.f0Mean}` : 'null');

    const serialized = JSON.stringify(profile);
    const parsed = parseSpeakerProfile(serialized);
    ck('v2 特征模板小于 1 KiB 且反序列化完整',
      serialized.length < 1024 && parsed?.version === 2 && parsed.melMean.length === SPEAKER_MEL_BANDS);

    // Same speaker at lower volume + slight pitch inflection (138Hz).
    const vSameQuiet = new SpeakerVerifier();
    vSameQuiet.push(makeVoicedSpeaker(35, 138, [535, 1210, 2380], 1800));
    const resSame = vSameQuiet.evaluate(parsed!);
    ck('本人换音量+轻度语调变化高分通过',
      resSame.verified && resSame.score >= 0.75 && resSame.score <= 1,
      `score=${resSame.score}, f0=${resSame.f0Mean}`);

    // Different speaker B: female pitch 245Hz + shifted formants [760, 2050, 3050].
    const vOtherPitch = new SpeakerVerifier();
    vOtherPitch.push(makeVoicedSpeaker(35, 245, [760, 2050, 3050], 3400));
    const resOtherPitch = vOtherPitch.evaluate(parsed!);
    ck('异频+异包络旁人说话被准确拦截',
      !resOtherPitch.verified && resOtherPitch.score < DEFAULT_SPEAKER_VERIFY_THRESHOLD,
      `score=${resOtherPitch.score}, f0=${resOtherPitch.f0Mean}`);

    // Different speaker C: similar pitch 135Hz but distinct vocal tract envelope [820, 2150, 3100].
    const vOtherEnv = new SpeakerVerifier();
    vOtherEnv.push(makeVoicedSpeaker(35, 135, [820, 2150, 3100], 3400));
    const resOtherEnv = vOtherEnv.evaluate(parsed!);
    ck('同基频但异共振峰包络的旁人语音同样被拦截',
      !resOtherEnv.verified && resOtherEnv.score < DEFAULT_SPEAKER_VERIFY_THRESHOLD,
      `score=${resOtherEnv.score}`);

    const verify = (pcm: Int16Array) => { const v = new SpeakerVerifier(); v.push(pcm); return v.evaluate(parsed!); };
    const ownerPcm = enrollA.slice(0, 32 * SPEAKER_FRAME_SAMPLES);
    const otherPcm = makeVoicedSpeaker(32, 197, [760, 2050, 3050]);
    const mixedPcm = ownerPcm.map((v, i) => (v + otherPcm[i]) / 2);
    const windowCheck = (pcm: Int16Array) => {
      const gate = SpeakerVerifier.windowed(parsed!);
      const out: number[] = []; const emit = (samples: Int16Array) => out.push(...samples);
      for (let i = 0; i < pcm.length; i += 977) gate.push(pcm.subarray(i, i + 977), emit);
      return { result: gate.finish(emit), out };
    };
    const own = windowCheck(ownerPcm), stranger = windowCheck(otherPcm);
    const handoff = windowCheck(new Int16Array([...ownerPcm, ...otherPcm]));
    const overlap = windowCheck(mixedPcm);
    ck('重叠滑窗不重发也不吞首字', own.result.ownerWindowRatio === 1 && own.out.length === ownerPcm.length && own.out.every((x,i)=>x===ownerPcm[i]));
    ck('旁人零输出', !stranger.result.verified && !stranger.out.length);
    ck('旁人接话锁存串音，未送出旁人 PCM', handoff.result.reason === 'crosstalk' && handoff.out.length === ownerPcm.length);
    ck('同时重叠双基频拒绝且零输出', overlap.result.reason === 'crosstalk' && !overlap.out.length, JSON.stringify(overlap.result));
    // Two vowel nuclei, pitch inflection and additive white noise scaled by RMS (15 dB SNR).
    const noisyPhrase = (shift: number, other: boolean) => {
      const f = 130 * 2 ** (shift / 12);
      const a = makeVoicedSpeaker(36, f, other ? [760, 1670, 2950] : [582, 1298, 2585]);
      const b = makeVoicedSpeaker(24, f, other ? [690, 1820, 2780] : [458, 1062, 2092]);
      const signal = new Int16Array([...a, ...b]);
      const noise = makeWhiteNoise(60);
      const energy = (x: Int16Array) => x.reduce((s, v) => s + v * v, 0);
      const gain = Math.sqrt(energy(signal) / energy(noise)) * 10 ** (-15 / 20);
      return signal.map((v, i) => Math.round(v + gain * noise[i]));
    };
    for (const shift of [-2, -1.5, 1.5, 2]) {
      const same = verify(noisyPhrase(shift, false)), other = verify(noisyPhrase(shift, true));
      ck(`双元音 15dB ${shift} 半音：本人 ${same.score} / 同频旁人 ${other.score}`,
        same.verified && other.reason === 'mismatch' && same.score > other.score);
    }
    // Band-limited aperiodic noise models an unvoiced fricative inside the speech band.
    const white = makeWhiteNoise(40, 8000);
    let y1 = 0, y2 = 0;
    const hiss = white.map(v => {
      const y = 0.16 * v + 2 * 0.90 * Math.cos(2 * Math.PI * 1500 / SPEAKER_SAMPLE_RATE) * y1 - 0.90 ** 2 * y2;
      y2 = y1; y1 = y; return Math.round(y);
    });
    // Keep speech-band frames with no detectable F0, so VAD rejection cannot mask the pitch gate.
    const unpitched: number[] = [];
    for (let i = 0; i < hiss.length; i += SPEAKER_FRAME_SAMPLES) {
      const frame = hiss.subarray(i, i + SPEAKER_FRAME_SAMPLES), stats = analyzeAudioFrame(frame);
      if (stats.speechBandRatio >= 0.32 && stats.spectralFlatness <= 0.64 && !estimatePitchHz(frame)) unpitched.push(...frame);
    }
    for (const pitched of [3, 6, 7, 9]) {
      const mixed = verify(new Int16Array([...enrollA.slice(0, pitched * SPEAKER_FRAME_SAMPLES),
        ...unpitched.slice(0, (20 - pitched) * SPEAKER_FRAME_SAMPLES)]));
      ck(`${pitched}/20 有基频：${mixed.reason} ${mixed.score}`, mixed.voicedFrames === 20 &&
        mixed.reason === (pitched >= 7 ? 'verified' : 'missing_pitch'));
    }
    ck('无基频清擦音及宽带噪拒绝', verify(new Int16Array(unpitched)).reason === 'missing_pitch' &&
      verify(makeWhiteNoise(20)).reason === 'missing_pitch');
    for (const f0 of [128, 130, 134]) {
      const r = verify(makeVoicedSpeaker(80, f0, [700, 1610, 2700]));
      ck(`相近基频 ${f0}Hz 不同共振峰被拒绝`, !r.verified && r.reason === 'mismatch');
    }
    const short = verify(enrollA.slice(0, 7 * SPEAKER_FRAME_SAMPLES));
    ck('7 帧本人短音拒绝，8 帧本人通过', short.reason === 'too_short' && short.voicedFrames === 7 &&
      verify(enrollA.slice(0, 8 * SPEAKER_FRAME_SAMPLES)).verified);
    ck('短噪拒绝', verify(makeWhiteNoise(6)).reason === 'too_short');
    const legacy = parseSpeakerProfile(JSON.stringify({ version: 1, melMean: profile!.melMean,
      f0Mean: profile!.f0Mean, f0Std: profile!.f0Std, createdAt: 1, sampleFrames: 150 }));
    const exact = new SpeakerVerifier(); exact.push(enrollA);
    // Baseline d6a7621f coefficients for this recording before relative-floor extraction.
    const oldV2 = parseSpeakerProfile(JSON.stringify({ ...profile, relativeFloor: undefined,
      mfccMean: [3.2062,-0.1083,0.053,-0.1016,2.1275,-2.4724,-0.3507,-0.2449,-0.0843,0.0641,-0.2626,-0.0051],
      slope: -0.2418 }));
    ck('旧 v2 模板升级后本人通过，序列化后不二次迁移', !!oldV2 && exact.evaluate(oldV2).verified &&
      JSON.stringify(parseSpeakerProfile(JSON.stringify(oldV2))?.melMean.map(x => +x.toFixed(5))) ===
      JSON.stringify(oldV2.melMean.map(x => +x.toFixed(5))) && oldV2.version === 2 &&
      JSON.stringify((parseSpeakerProfile(JSON.stringify(oldV2)) as typeof oldV2)?.mfccMean) === JSON.stringify(oldV2.mfccMean));
    ck('旧模板带 legacyV1 标记，可靠的本人语音仍可通过', legacy?.version === 1 && legacy.legacyV1 === true && exact.evaluate(legacy).verified);
    const noPitch = exact.evaluate({ ...parsed!, f0Mean: 0 }, 0.1);
    ck('缺 F0 时即使频谱吻合也不能放行', !noPitch.verified && noPitch.reason === 'missing_pitch' && noPitch.score <= 0.5);
    ck('损坏 v2 不降级为旧模板', parseSpeakerProfile(JSON.stringify({ ...parsed, mfccStd: [] })) === null);

    // #6918: Realistic continuous human speech (4 tones ±4 semitones + vowel shifts + pauses + 15dB noise)
    // must pass 100% with zero chopped PCM on both v2 and legacy v1 profiles, while distinct speakers stay blocked.
    const makeSyllable = (frames: number, f0Start: number, f0End: number, formants: readonly [number, number, number], amp = 3200) => {
      const out = new Int16Array(SPEAKER_FRAME_SAMPLES * frames);
      let phase = 0;
      for (let i = 0; i < out.length; i++) {
        const f0 = f0Start + ((f0End - f0Start) * i) / out.length;
        phase += (2 * Math.PI * f0) / SPEAKER_SAMPLE_RATE;
        const maxH = Math.floor(3300 / f0);
        let s = 0, norm = 0;
        for (let h = 1; h <= maxH; h++) {
          const freq = h * f0;
          let g = 0.03;
          for (let fi = 0; fi < 3; fi++) g += (fi === 0 ? 1 : fi === 1 ? 0.72 : 0.45) / (1 + ((freq - formants[fi]) / 150) ** 2);
          s += g * Math.sin(h * phase); norm += g;
        }
        out[i] = Math.max(-32767, Math.min(32767, Math.round((s / (norm || 1)) * amp * 2.4)));
      }
      return out;
    };
    const pause = new Int16Array(SPEAKER_FRAME_SAMPLES * 4);
    const realEnroll = new Int16Array([
      ...makeSyllable(40, 128, 132, [520, 1180, 2350]),
      ...makeSyllable(40, 132, 125, [560, 1240, 2400]),
      ...makeSyllable(40, 126, 135, [490, 1120, 2300]),
      ...makeSyllable(40, 130, 128, [530, 1200, 2360]),
    ]);
    const realV2 = enrollSpeakerProfile([realEnroll])!;
    const realV1 = parseSpeakerProfile(JSON.stringify({
      version: 1, createdAt: 1, sampleFrames: realV2.sampleFrames,
      f0Mean: realV2.f0Mean, f0Std: realV2.f0Std, melMean: realV2.melMean,
    }))!;
    const realUtterance = new Int16Array([
      ...makeSyllable(12, 145, 165, [620, 1320, 2450]),
      ...pause,
      ...makeSyllable(12, 160, 112, [420, 1020, 2220]),
      ...pause,
      ...makeSyllable(14, 122, 108, [460, 1460, 2500]),
      ...makeSyllable(14, 138, 152, [580, 1280, 2420]),
      ...pause,
      ...makeSyllable(16, 150, 125, [500, 1160, 2340]),
    ]);
    const realNoisy = (() => {
      const wn = makeWhiteNoise(realUtterance.length / SPEAKER_FRAME_SAMPLES);
      const eSig = realUtterance.reduce((s, v) => s + v * v, 0);
      const eN = wn.reduce((s, v) => s + v * v, 0) || 1;
      const g = Math.sqrt(eSig / eN) * 10 ** (-15 / 20);
      return realUtterance.map((v, i) => Math.max(-32767, Math.min(32767, Math.round(v + g * wn[i]))));
    })();
    const runWindowed = (prof: typeof realV2 | typeof realV1, pcm: Int16Array) => {
      const g = SpeakerVerifier.windowed(prof);
      const out: number[] = [];
      for (let i = 0; i < pcm.length; i += 640) g.push(pcm.subarray(i, i + 640), c => out.push(...c));
      return { res: g.finish(c => out.push(...c)), out };
    };
    clearSpeakerVerifyDiagnostics();
    let diagNotified = 0;
    const offDiag = subscribeSpeakerVerifyDiagnostics(() => { diagNotified++; });
    try {
      const rV2 = runWindowed(realV2, realUtterance);
      const rV2Noisy = runWindowed(realV2, realNoisy);
      const rV1 = runWindowed(realV1, realUtterance);
      const rStrangerOnV1 = runWindowed(realV1, makeVoicedSpeaker(40, 245, [760, 2050, 3050]));
      ck('#6918 真人四声变调+多元音+清辅音停顿（v2）100% 放行且音频零切碎',
        rV2.res.verified && !rV2.res.crosstalkDetected && rV2.out.length === realUtterance.length,
        `${JSON.stringify(rV2.res)} out=${rV2.out.length}/${realUtterance.length}`);
      ck('#6918 真人四声变调+15dB 轻噪（v2）稳定放行且音频零切碎',
        rV2Noisy.res.verified && !rV2Noisy.res.crosstalkDetected && rV2Noisy.out.length === realNoisy.length,
        `${JSON.stringify(rV2Noisy.res)}`);
      ck('#6918 老 v1 模板取消 0.90 死线，本人日常变调语音平滑放行且异人仍拦截',
        LEGACY_V1_VERIFY_THRESHOLD <= 0.68 && rV1.res.verified && rV1.out.length === realUtterance.length && !rStrangerOnV1.res.verified,
        `v1=${JSON.stringify(rV1.res)} stranger=${JSON.stringify(rStrangerOnV1.res)}`);

      for (let i = 0; i < SPEAKER_DIAGNOSTICS_MAX + 5; i++) runWindowed(realV2, realUtterance);
      const diags = getSpeakerVerifyDiagnostics();
      const formatted = formatSpeakerVerifyDiagnostics(diags);
      ck('#6918 脱敏诊断环缓冲上限 20 条、字段齐全、触发订阅且无原始音频',
        diags.length === SPEAKER_DIAGNOSTICS_MAX &&
        diagNotified >= SPEAKER_DIAGNOSTICS_MAX &&
        diags[0].profileVersion === 2 &&
        diags[0].threshold === DEFAULT_SPEAKER_VERIFY_THRESHOLD &&
        diags[0].profileF0Mean === realV2.f0Mean &&
        formatted.includes('PASS reason=verified v2') &&
        !formatted.includes('pcm'),
        `len=${diags.length} notified=${diagNotified}`);
      clearSpeakerVerifyDiagnostics();
      ck('#6918 清除诊断环缓冲生效', getSpeakerVerifyDiagnostics().length === 0);
    } finally {
      offDiag();
    }
  }

  console.log('# 3 性能预算验证：单帧 DSP + 声纹特征提取 < 0.5ms');
  {
    const framesCount = 500;
    const pcm = makeVoicedSpeaker(framesCount, 132, [520, 1180, 2350], 3200);
    // Warmup JIT
    const warm = new SpeakerVerifier();
    warm.push(pcm.subarray(0, SPEAKER_FRAME_SAMPLES * 20));

    const t0 = performance.now();
    for (let i = 0; i < framesCount; i++) {
      analyzeAudioFrame(pcm.subarray(i * SPEAKER_FRAME_SAMPLES, (i + 1) * SPEAKER_FRAME_SAMPLES));
    }
    const vadPerFrameMs = (performance.now() - t0) / framesCount;

    const verifier = new SpeakerVerifier();
    const t1 = performance.now();
    verifier.push(pcm);
    const fullPerFrameMs = (performance.now() - t1) / framesCount;

    ck(`单帧 VAD DSP 耗时 < 0.2ms（实测 ${vadPerFrameMs.toFixed(4)}ms/帧）`, vadPerFrameMs < 0.2);
    ck(`单帧 DSP+声纹特征提取耗时 < 0.5ms（实测 ${fullPerFrameMs.toFixed(4)}ms/帧）`, fullPerFrameMs < 0.5);
  }

  console.log('# 4 hub-speech-api.ts：严格白名单 options 透传 + 旧 Hub 400 invalid_input 自动回退 + 422 静默拦截');
  {
    const clean = sanitizeSpeechAsrOptions({
      denoise_level: 'aggressive',
      primary_speaker_only: true,
      min_speech_snr_db: 45,
      client_speaker_verified: true,
      client_speaker_score: 1.4,
      ...({ extra_bad: 1 } as object),
    });
    ck('options 严格白名单校验、clamp 范围并剥离多余字段',
      clean?.denoise_level === 'aggressive' &&
      clean.primary_speaker_only === true &&
      clean.min_speech_snr_db === 30 &&
      clean.client_speaker_verified === true &&
      clean.client_speaker_score === 1 &&
      !('extra_bad' in (clean as Record<string, unknown>)));

    const badEnum = sanitizeSpeechAsrOptions({
      denoise_level: 'high' as unknown as 'aggressive',
      client_speaker_score: -0.5,
      min_speech_snr_db: -3,
    });
    ck('非法 denoise_level="high" 被丢弃，负数分数安全 clamp 到 0',
      badEnum?.denoise_level === undefined && badEnum?.client_speaker_score === 0 && badEnum?.min_speech_snr_db === 0);

    __resetHubSpeechApiForTest();
    __resetHubVoiceForTest();
    const cfgNew: HubConfig = {
      serverUrl: 'https://hub-new.example.test',
      token: 'tok_new',
      username: 'admin',
      networkId: 'net_1',
      profileId: 'p1',
    };
    const cfgLegacy: HubConfig = {
      serverUrl: 'https://hub-old.example.test',
      token: 'tok_old',
      username: 'admin',
      networkId: 'net_1',
      profileId: 'p2',
    };
    const voiceCfgFetch = async () => ({
      status: 200,
      json: async () => ({
        ok: true, enabled: false, configured: false, voice_tasks_v1: true, network_id: 'net_1',
        speech: { asr: { available: true, label: 'Doubao', model: 'bigmodel', host: 'hub', revision: 'r1' }, tts: null },
      }),
    });

    const realFetch = globalThis.fetch;
    try {
      // 4a) New Hub receives sanitized options and handles 422 no_speech / speaker_filtered silently.
      setActiveHubVoiceConfig(cfgNew, { fetchImpl: voiceCfgFetch });
      await refreshHubVoiceConfig(cfgNew, { fetchImpl: voiceCfgFetch, force: true });
      const asrNew = captureSpeech('asr')!;
      const seenNewBodies: Record<string, unknown>[] = [];
      let newMode: 'ok' | 'no_speech' | 'speaker_filtered' = 'ok';
      globalThis.fetch = (async (_url: unknown, init?: RequestInit) => {
        const body = JSON.parse(String(init?.body));
        seenNewBodies.push(body);
        if (newMode === 'no_speech') return Response.json({ ok: false, error: 'no_speech' }, { status: 422 });
        if (newMode === 'speaker_filtered') return Response.json({ ok: false, error: 'speaker_filtered' }, { status: 422 });
        return Response.json({ ok: true, channel: 'asr', revision: 'r1', network_id: 'net_1', text: ' 查一下日志 ' });
      }) as typeof fetch;

      const text1 = await runSpeechModel(asrNew, 'UklG', undefined, {
        denoise_level: 'aggressive', primary_speaker_only: true, client_speaker_verified: true, client_speaker_score: 0.91,
      });
      ck('新版 Hub 透传合法 options 并返回识别文本',
        text1 === '查一下日志' &&
        (seenNewBodies[0].options as Record<string, unknown>)?.denoise_level === 'aggressive' &&
        (seenNewBodies[0].options as Record<string, unknown>)?.primary_speaker_only === true &&
        (seenNewBodies[0].options as Record<string, unknown>)?.client_speaker_score === 0.91);

      newMode = 'no_speech';
      const emptyNoSpeech = await runSpeechModel(asrNew, 'UklG', undefined, { denoise_level: 'standard' });
      newMode = 'speaker_filtered';
      const emptyFiltered = await runSpeechModel(asrNew, 'UklG', undefined, { primary_speaker_only: true });
      ck('Hub 返回 422 no_speech / speaker_filtered 静默返回空串不抛错',
        emptyNoSpeech === '' && emptyFiltered === '');

      // 4b) Legacy Hub (<= 0.9.14) rejects options with 400 invalid_input -> caches & retries without options.
      setActiveHubVoiceConfig(cfgLegacy, { fetchImpl: voiceCfgFetch });
      await refreshHubVoiceConfig(cfgLegacy, { fetchImpl: voiceCfgFetch, force: true });
      const asrLegacy = captureSpeech('asr')!;
      const seenLegacyBodies: Record<string, unknown>[] = [];
      globalThis.fetch = (async (_url: unknown, init?: RequestInit) => {
        const body = JSON.parse(String(init?.body));
        seenLegacyBodies.push(body);
        if ('options' in body) {
          return Response.json({ ok: false, error: 'invalid_input' }, { status: 400 });
        }
        return Response.json({ ok: true, channel: 'asr', revision: 'r1', network_id: 'net_1', text: '旧版 Hub 识别成功' });
      }) as typeof fetch;

      const legacyText1 = await runSpeechModel(asrLegacy, 'UklG', undefined, {
        denoise_level: 'standard', primary_speaker_only: false,
      });
      const legacyText2 = await runSpeechModel(asrLegacy, 'UklG', undefined, {
        denoise_level: 'aggressive', primary_speaker_only: true,
      });
      ck('旧版 Hub 400 invalid_input 自动剥离 options 立即重试并缓存（第二次直接跳过 options）',
        legacyText1 === '旧版 Hub 识别成功' &&
        legacyText2 === '旧版 Hub 识别成功' &&
        seenLegacyBodies.length === 3 &&
        'options' in seenLegacyBodies[0] &&
        !('options' in seenLegacyBodies[1]) &&
        !('options' in seenLegacyBodies[2]),
        `calls=${seenLegacyBodies.length}`);
    } finally {
      globalThis.fetch = realFetch;
      __resetHubSpeechApiForTest();
      __resetHubVoiceForTest();
    }
  }

  console.log('# 5 硬件采集降噪、设置接线与无 console.* 守卫');
  {
    const kt = read('../modules/anet-call-audio/android/src/main/java/expo/modules/anetcallaudio/AnetCallAudioModule.kt');
    ck('Android AnetCallAudioModule.kt 按能力安全挂载与释放 NoiseSuppressor 和 AutomaticGainControl',
      kt.includes('NoiseSuppressor.isAvailable()') &&
      kt.includes('AutomaticGainControl.isAvailable()') &&
      kt.includes('ns?.setEnabled(true)') &&
      kt.includes('agc?.setEnabled(true)') &&
      kt.includes('ns?.release()') &&
      kt.includes('agc?.release()'));

    const c = micConstraints('');
    ck('Web micConstraints 启用 echoCancellation + noiseSuppression + autoGainControl',
      c.echoCancellation === true && c.noiseSuppression === true && c.autoGainControl === true);

    const settingsSrc = read('./SpeechSettings.tsx');
    ck('SpeechSettings.tsx 提供「只识别本人声音」开关、声纹录入/重录/清除、v1 温和提示与脱敏诊断折叠区',
      settingsSrc.includes('testID="speech-primary-speaker-toggle"') &&
      settingsSrc.includes('testID="speech-speaker-enroll"') &&
      settingsSrc.includes('testID="speech-speaker-clear"') &&
      settingsSrc.includes('speech.speakerV1UpgradeHint') &&
      settingsSrc.includes('testID="speech-speaker-diagnostics-toggle"') &&
      settingsSrc.includes('testID="speech-speaker-diagnostics-panel"') &&
      settingsSrc.includes('testID="speech-speaker-diagnostics-copy"') &&
      settingsSrc.includes('useVoiceRecorder()') &&
      settingsSrc.includes('enrollSpeakerProfile('));

    const callMediaSrc = read('./call-media.ts');
    ck('call-media.ts 接通 SpeakerVerifier 门控与 runSpeechModel options 透传',
      callMediaSrc.includes('SpeakerVerifier.windowed(enrolledProfile)') &&
      callMediaSrc.includes('verifier?.finish(forward)') &&
      callMediaSrc.includes('runSpeechModel(asr, bytesToBase64(wav), stop.signal, asrOptions)'));

    const noConsoleFiles = ['./speaker-profile.ts', './call-audio.ts', './hub-speech-api.ts', './SpeechSettings.tsx', './voice-prefs.ts'];
    ck('新增及修改音频/声纹模块均无 console.*',
      noConsoleFiles.every(f => !/\bconsole\.(log|info|warn|error|debug)\b/.test(read(f))));
  }

  console.log(`\n${p}/${n} passed`);
  process.exit(p === n ? 0 : 1);
}

void run();
