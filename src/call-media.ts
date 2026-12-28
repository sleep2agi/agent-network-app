import { Platform } from 'react-native';
import type { HubConfig } from './api';
import { claimAudioPlayback, releaseAudioPlayback } from './attachment-audio-model';
import { currentLanguage, t } from './i18n';
import { captureSpeech, ensureHubVoiceCredentials, getHubVoiceSnapshot,
  hubVoiceReady, sameVoiceAccount, speechForAccount } from './hub-voice';
import { runSpeechModel, type SpeechAsrOptions, type SpeechUse } from './hub-speech-api';
import { retryTransientAsrOnce } from './doubao-asr';
import { SpeakerVerifier } from './speaker-profile';
import { currentPersonalDoubaoVoiceId, currentPrimarySpeakerOnly, currentSpeakerProfile, loadPersonalDoubaoVoiceId } from './voice-prefs';
import * as voiceCredentials from './voice-credentials';
import { sameVoiceCredentials } from './voice-credentials-store';
import type { VoiceCredentials } from './voice-credentials-model';
import { currentRoute, nativeWsFactory, transcribeCaptured } from './useVoiceInput';
import { createAutoFallbackStreamSession } from './doubao-sauc-fallback';
import { Utterance } from './voice-utterance';
import { pcmChunksToWav, bytesToBase64 } from './voice-wav';
import { playSpeech } from './SpeechPlayback';
import type { PlayableClip } from './sentence-tts-queue';
import { formatCallSystemOutputLabel } from './system-voice-rank';
import { resolveSystemVoice } from './system-voice';
import {
  allowPersonalDoubaoTtsReprobeOnNewCall, canUsePersonalDoubaoTts, DOUBAO_TTS_COOLDOWN_MS, DoubaoTtsError,
  markPersonalDoubaoTtsUnavailable, synthesizeDoubaoTts,
} from './doubao-tts';
import './i18n-hub-voice';

export type CallSpeech = {
  canSend: boolean;
  input: string;
  output: string;
  /** Whether this call depends on personal voice credentials (false for Hub-only ASR/TTS). */
  usesPersonalCredentials?: boolean;
  /** Synchronously verifies the personal credentials bound to this call have not changed (#6920). */
  personalCredentialsCurrent?(): boolean;
  current(): boolean;
  listen(interim: (text: string) => void): CallRecognition;
  speak(text: string, signal: AbortSignal, playing: () => void): Promise<void>;
  /** 云端 TTS（Hub / 个人豆包）可选预合成接口，供 SentenceTtsQueue 并行预取下一句。 */
  prefetch?(text: string, signal: AbortSignal): Promise<PlayableClip | null>;
  /** 播放 prefetch 预先拉取就绪的音频分片，实现句间 0ms 无缝衔接。 */
  playClip?(clip: PlayableClip, signal: AbortSignal, playing: () => void): Promise<void>;
};

export type CallRecognition = {
  push(pcm: Int16Array): void;
  finish(): Promise<string>;
  cancel(): void;
};

// Resolve once, *before* opening the microphone. A permission change must never
// redirect audio to a different provider. Only the resulting labels reach JSX.
export async function getCallSpeech(cfg: HubConfig): Promise<CallSpeech | null> {
  const personal = await voiceCredentials.loadVoiceCredentials();
  const delegated = speechForAccount(cfg);
  const asr = !personal && delegated ? captureSpeech('asr') : null;
  const tts = delegated ? captureSpeech('tts') : null;
  const revision = getHubVoiceSnapshot().updatedAt;
  const direct = personal ?? (!asr && sameVoiceAccount(cfg) ? await ensureHubVoiceCredentials(cfg) : null);
  if (!asr && !direct) return null;
  const canSend = (delegated || sameVoiceAccount(cfg)) && getHubVoiceSnapshot().voiceTasks === true;
  const current = () => Boolean(
    (!canSend || ((speechForAccount(cfg) || sameVoiceAccount(cfg)) && getHubVoiceSnapshot().voiceTasks === true)) &&
    (!tts || (speechForAccount(cfg) && tts.current())) &&
    (personal || (asr ? (speechForAccount(cfg) && asr.current()) :
      sameVoiceAccount(cfg) && hubVoiceReady() && !getHubVoiceSnapshot().speech?.asr &&
      getHubVoiceSnapshot().updatedAt === revision))
  );
  if (!current()) return null;
  const uiLang = currentLanguage() === 'zh' ? 'zh' : 'en';
  const language = uiLang === 'zh' ? 'zh-CN' : 'en-US';
  if (!tts && personal) {
    allowPersonalDoubaoTtsReprobeOnNewCall(personal);
    void loadPersonalDoubaoVoiceId().catch(() => {});
  }
  const personalTts = !tts && personal && canUsePersonalDoubaoTts(personal) ? personal : null;
  const resolvedSystem = tts || personalTts ? null : await resolveSystemVoice(language).catch(() => null);
  const usesPersonalCredentials = Boolean(personal);
  const personalCredentialsCurrent = () => {
    if (!usesPersonalCredentials) return true;
    if (typeof voiceCredentials.peekVoiceCredentials !== 'function') return false;
    const latest = voiceCredentials.peekVoiceCredentials();
    return latest !== undefined && sameVoiceCredentials(personal, latest);
  };
  return {
    canSend,
    input: personal ? t('call.personal') : (asr?.grant.label || t('call.network')),
    output: tts?.grant.label
      || (personalTts ? t('speech.personalDoubaoOutput') : formatCallSystemOutputLabel(resolvedSystem?.voice, t('call.system'), uiLang)),
    usesPersonalCredentials,
    personalCredentialsCurrent,
    current,
    listen(interim) {
      const stop = new AbortController();
      const chunks: Int16Array[] = [];
      const primaryOnly = currentPrimarySpeakerOnly();
      const enrolledProfile = primaryOnly ? currentSpeakerProfile() : null;
      const verifier = enrolledProfile ? SpeakerVerifier.windowed(enrolledProfile) : null;
      const u = new Utterance({
        route: asr ? 'flash' : currentRoute(),
        loadCreds: async () => direct,
        openSession: (creds, cb) => createAutoFallbackStreamSession(creds, { wsFactory: nativeWsFactory, onInterim: cb }),
        onInterim: verifier ? text => {
          if (verifier.status.allowInterim && current() && !stop.signal.aborted) interim(text);
        } : interim,
        onCancel: () => stop.abort(),
      });
      u.start();
      const forward = (pcm: Int16Array) => {
        chunks.push(pcm);
        u.onChunk(pcm, 16000, 1);
      };
      return {
        push(pcm) {
          if (!current() || stop.signal.aborted) return;
          if (!verifier) return forward(pcm);
          verifier.push(pcm, forward);
          if (verifier.status.crosstalkDetected) { u.cancel(); chunks.length = 0; }
        },
        async finish() {
          if (verifier && (stop.signal.aborted || !current())) {
            if (verifier.status.crosstalkDetected) verifier.finish(() => {});
            u.cancel();
            return '';
          }
          const check = verifier?.finish(forward);
          if (check && !check.verified) {
            stop.abort();
            u.cancel();
            chunks.length = 0;
            return '';
          }
          const { text } = await u.finish(async () => {
            if (stop.signal.aborted || !current()) throw Error('cancelled');
            return retryTransientAsrOnce(async () => {
              if (stop.signal.aborted || !current()) throw Error('cancelled');
              if (!asr) return transcribeCaptured(direct, { chunks, sampleRate: 16000, channels: 1 }, stop.signal);
              const { wav } = pcmChunksToWav(chunks, 16000, 1);
              const asrOptions: SpeechAsrOptions = {
                denoise_level: primaryOnly ? 'aggressive' : 'standard',
                ...(primaryOnly ? { primary_speaker_only: true } : {}),
                ...(check ? { client_speaker_verified: check.verified, client_speaker_score: check.score } : {}),
              };
              return runSpeechModel(asr, bytesToBase64(wav), stop.signal, asrOptions);
            }, stop.signal, { isCurrent: current });
          }, () => {});
          return current() && !stop.signal.aborted ? text.trim() : '';
        },
        cancel() { stop.abort(); u.cancel(); chunks.length = 0; },
      };
    },
    speak(text, signal, playing) {
      return speakOnce(tts, personalTts, text, signal, playing);
    },
    ...(tts || personalTts ? {
      async prefetch(text: string, signal: AbortSignal): Promise<PlayableClip | null> {
        if (signal.aborted) return null;
        if (tts) {
          if (!tts.current()) return null;
          const audio = await runSpeechModel(tts, text, signal);
          return !signal.aborted && tts.current() ? { audio } : null;
        }
        if (personalTts && canUsePersonalDoubaoTts(personalTts)) {
          try {
            const speaker = currentPersonalDoubaoVoiceId() || undefined;
            const audio = await synthesizeDoubaoTts(personalTts, text, { speaker, signal, timeoutMs: 3500 });
            return signal.aborted ? null : { audio };
          } catch (err) {
            if (err instanceof DoubaoTtsError && (err.code === 'not_enabled' || err.code === 'auth_failed')) {
              markPersonalDoubaoTtsUnavailable(personalTts, Date.now(), DOUBAO_TTS_COOLDOWN_MS, err.code);
            }
            return null;
          }
        }
        return null;
      },
      playClip(clip: PlayableClip, signal: AbortSignal, playing: () => void): Promise<void> {
        return playClipOnce(clip.audio, signal, playing);
      },
    } : {}),
  };
}

export const PLAY_CLIP_ACTIVE_TIMEOUT_MS = 30_000;
export const WEB_SPEECH_START_WATCHDOG_MS = 2500;

export function computeSpeechActiveTimeoutMs(text: string): number {
  return Math.min(28_000, Math.max(8_000, text.length * 450));
}

// Strong-ref active Web SpeechSynthesisUtterance instances so Chromium/WebKit GC
// never drops them mid-utterance and swallows `onend`.
export const activeWebUtterances = new Set<SpeechSynthesisUtterance>();

export type WebSpeechEngineLike = {
  speaking?: boolean;
  pending?: boolean;
  paused?: boolean;
  speak(utterance: SpeechSynthesisUtterance): void;
  cancel(): void;
  resume?(): void;
};

/**
 * Self-healing Web speechSynthesis playback (#6650):
 * - Clears wedged queues (`speaking || pending` -> `cancel()`) and resumes paused engines before speaking;
 * - Holds strong module-level ref to active utterance against GC;
 * - Runs a 2.5s `onstart` watchdog that performs one `cancel() + resume()` retry if speech never starts.
 */
export function speakWebSystemVoice(
  engine: WebSpeechEngineLike,
  UtteranceCtor: typeof SpeechSynthesisUtterance,
  opts: {
    text: string;
    language: string;
    webVoice?: SpeechSynthesisVoice;
    isStopped: () => boolean;
    onStart: () => void;
    onFinish: (failed: boolean) => void;
    startTimeoutMs?: number;
  },
): () => void {
  let started = false;
  let retried = false;
  let generation = 0;
  let startTimer: ReturnType<typeof setTimeout> | undefined;
  let currentPhrase: SpeechSynthesisUtterance | undefined;

  const clearStartTimer = () => {
    if (startTimer !== undefined) {
      clearTimeout(startTimer);
      startTimer = undefined;
    }
  };
  const releasePhrase = (phrase?: SpeechSynthesisUtterance) => {
    const target = phrase ?? currentPhrase;
    if (!target) return;
    target.onstart = null;
    target.onend = null;
    target.onerror = null;
    activeWebUtterances.delete(target);
    if (target === currentPhrase) currentPhrase = undefined;
  };
  const cleanup = () => {
    generation++;
    clearStartTimer();
    releasePhrase();
    try { engine.cancel(); } catch { /* ignore */ }
  };

  const run = () => {
    if (opts.isStopped()) return;
    const gen = ++generation;
    clearStartTimer();
    releasePhrase();
    try {
      if (engine.speaking || engine.pending) engine.cancel();
      if (engine.paused) engine.resume?.();
    } catch { /* ignore engine pre-heal errors */ }

    const phrase = new UtteranceCtor(opts.text);
    phrase.lang = opts.language;
    if (opts.webVoice) phrase.voice = opts.webVoice;
    currentPhrase = phrase;
    activeWebUtterances.add(phrase);

    const retryOrFail = () => {
      if (gen !== generation || opts.isStopped() || started) return;
      clearStartTimer();
      releasePhrase(phrase);
      if (!retried) {
        retried = true;
        try { engine.cancel(); } catch { /* ignore */ }
        try { engine.resume?.(); } catch { /* ignore */ }
        run();
        return;
      }
      opts.onFinish(true);
    };

    startTimer = setTimeout(retryOrFail, opts.startTimeoutMs ?? WEB_SPEECH_START_WATCHDOG_MS);

    phrase.onstart = () => {
      if (gen !== generation || opts.isStopped()) return;
      started = true;
      clearStartTimer();
      opts.onStart();
    };
    phrase.onend = () => {
      if (gen !== generation || opts.isStopped()) return;
      clearStartTimer();
      releasePhrase(phrase);
      if (!started && !retried) {
        retried = true;
        try { engine.cancel(); } catch { /* ignore */ }
        try { engine.resume?.(); } catch { /* ignore */ }
        run();
        return;
      }
      opts.onFinish(!started);
    };
    phrase.onerror = () => {
      if (gen !== generation || opts.isStopped()) return;
      clearStartTimer();
      releasePhrase(phrase);
      if (!started && !retried) {
        retried = true;
        try { engine.cancel(); } catch { /* ignore */ }
        try { engine.resume?.(); } catch { /* ignore */ }
        run();
        return;
      }
      opts.onFinish(true);
    };
    try {
      engine.speak(phrase);
    } catch {
      retryOrFail();
    }
  };

  run();
  return cleanup;
}

function playClipOnce(audio: string, signal: AbortSignal, playing: () => void): Promise<void> {
  return new Promise<void>((resolve, reject) => {
    const id = 'anet-call';
    const playback = new AbortController();
    let started = false;
    let stopped = false;
    const cancel = () => finish(false);
    let timeout = setTimeout(() => finish(true), 14000);
    function finish(failed: boolean) {
      if (stopped) return;
      stopped = true;
      clearTimeout(timeout);
      signal.removeEventListener('abort', cancel);
      playback.abort();
      releaseAudioPlayback(id);
      if (failed) reject(Error('playback_failed'));
      else resolve();
    }
    const start = () => {
      if (stopped || started) return;
      started = true;
      clearTimeout(timeout);
      timeout = setTimeout(() => finish(true), PLAY_CLIP_ACTIVE_TIMEOUT_MS);
      playing();
    };
    if (signal.aborted) { cancel(); return; }
    signal.addEventListener('abort', cancel, { once: true });
    claimAudioPlayback(id, cancel);
    void playSpeech(audio, playback.signal, finish, start).catch(() => finish(true));
  });
}

export type NativeSpeechModule = {
  speak: (text: string, options?: {
    language?: string;
    voice?: string;
    useApplicationAudioSession?: boolean;
    onStart?: () => void;
    onDone?: () => void;
    onStopped?: () => void;
    onError?: (error?: unknown) => void;
  }) => void;
  stop: () => Promise<void>;
};

// On Android OEM ROMs, passing a specific voice ID can error, complete silently
// without onStart, or stall. Retry once without `voice` on the default TTS engine.
export function speakNativeSystemVoice(
  speech: NativeSpeechModule,
  opts: {
    text: string;
    language: string;
    voice?: string;
    isAndroid: boolean;
    isStopped: () => boolean;
    onStart: () => void;
    onFinish: (failed: boolean) => void;
    onCancel: () => void;
    startTimeoutMs?: number;
  },
): () => void {
  let started = false;
  let retried = false;
  let generation = 0;
  let startTimer: ReturnType<typeof setTimeout> | undefined;
  const clearStartTimer = () => {
    if (startTimer !== undefined) {
      clearTimeout(startTimer);
      startTimer = undefined;
    }
  };
  const cleanup = () => {
    generation++;
    clearStartTimer();
    void speech.stop().catch(() => {});
  };
  const run = (voiceId?: string) => {
    if (opts.isStopped()) return;
    const gen = ++generation;
    const canFallback = opts.isAndroid && Boolean(voiceId) && !retried;
    const retryWithoutVoice = () => {
      if (gen !== generation || opts.isStopped() || started || !canFallback) return false;
      retried = true;
      generation++;
      clearStartTimer();
      void speech.stop().catch(() => {});
      run(undefined);
      return true;
    };
    clearStartTimer();
    if (canFallback) {
      startTimer = setTimeout(() => {
        retryWithoutVoice();
      }, opts.startTimeoutMs ?? 2500);
    }
    try {
      speech.speak(opts.text, {
        language: opts.language,
        ...(voiceId ? { voice: voiceId } : {}),
        useApplicationAudioSession: true,
        onStart: () => {
          if (gen !== generation || opts.isStopped()) return;
          started = true;
          clearStartTimer();
          opts.onStart();
        },
        onError: () => {
          if (gen !== generation || opts.isStopped()) return;
          clearStartTimer();
          if (retryWithoutVoice()) return;
          opts.onFinish(true);
        },
        onDone: () => {
          if (gen !== generation || opts.isStopped()) return;
          clearStartTimer();
          if (!started && retryWithoutVoice()) return;
          opts.onFinish(!started);
        },
        onStopped: () => {
          if (gen !== generation || opts.isStopped()) return;
          clearStartTimer();
          opts.onCancel();
        },
      });
    } catch {
      clearStartTimer();
      if (!retryWithoutVoice()) opts.onFinish(true);
    }
  };
  run(opts.voice);
  return cleanup;
}

// Local cancellation disconnects even an already-buffered reply. “Playing” is
// set on the player's real start event. An unavailable system voice is visible.
function speakOnce(
  tts: SpeechUse | null,
  personalTts: VoiceCredentials | null,
  text: string,
  signal: AbortSignal,
  playing: () => void,
) {
  return new Promise<void>((resolve, reject) => {
    const id = 'anet-call';
    const playback = new AbortController();
    let started = false;
    let stopped = false;
    let endSystem: (() => void) | undefined;
    const cancel = () => finish(false);
    let timeout = setTimeout(() => finish(true), 14000);
    function finish(failed: boolean) {
      if (stopped) return;
      stopped = true;
      clearTimeout(timeout);
      signal.removeEventListener('abort', cancel);
      playback.abort();
      endSystem?.();
      releaseAudioPlayback(id);
      if (failed) reject(Error('playback_failed'));
      else resolve();
    }
    const start = () => {
      if (stopped || started) return;
      started = true;
      clearTimeout(timeout);
      timeout = setTimeout(() => finish(true), computeSpeechActiveTimeoutMs(text));
      playing();
    };
    if (signal.aborted) { cancel(); return; }
    signal.addEventListener('abort', cancel, { once: true });
    claimAudioPlayback(id, cancel);
    const language = currentLanguage() === 'zh' ? 'zh-CN' : 'en-US';
    async function speakWithSystemVoice() {
      if (stopped) return;
      if (Platform.OS === 'web') {
        const engine = globalThis.speechSynthesis;
        if (!engine || typeof SpeechSynthesisUtterance === 'undefined') throw Error('no_speaker');
        const resolved = await resolveSystemVoice(language);
        if (stopped) return;
        endSystem = speakWebSystemVoice(engine, SpeechSynthesisUtterance, {
          text,
          language: resolved.voice?.lang || language,
          webVoice: resolved.webVoice,
          isStopped: () => stopped,
          onStart: start,
          onFinish: failed => { endSystem = undefined; finish(failed); },
        });
      } else {
        const [speech, resolved] = await Promise.all([import('expo-speech'), resolveSystemVoice(language)]);
        if (stopped) return;
        const preferred = resolved.voice?.id ? { voice: resolved.voice.id } : {};
        endSystem = speakNativeSystemVoice(speech, {
          text,
          language: resolved.voice?.lang || language,
          ...preferred,
          isAndroid: Platform.OS === 'android',
          isStopped: () => stopped,
          onStart: start,
          onFinish: failed => { endSystem = undefined; finish(failed); },
          onCancel: cancel,
        });
      }
    }
    void (async () => {
      if (tts) {
        const data = await runSpeechModel(tts, text, playback.signal);
        if (!stopped && tts.current()) await playSpeech(data, playback.signal, finish, start);
        else finish(true);
      } else if (personalTts && canUsePersonalDoubaoTts(personalTts)) {
        try {
          const speaker = currentPersonalDoubaoVoiceId() || undefined;
          const data = await synthesizeDoubaoTts(personalTts, text, { speaker, signal: playback.signal, timeoutMs: 3500 });
          if (stopped) return;
          await playSpeech(data, playback.signal, finish, start);
        } catch (err) {
          if (stopped || signal.aborted) return;
          if (err instanceof DoubaoTtsError && (err.code === 'not_enabled' || err.code === 'auth_failed')) {
            markPersonalDoubaoTtsUnavailable(personalTts, Date.now(), DOUBAO_TTS_COOLDOWN_MS, err.code);
          }
          // 个人豆包未开通 TTS 或网络波动时，静默回退 #6555 优选自然系统音色，绝不让通话失声。
          await speakWithSystemVoice();
        }
      } else {
        await speakWithSystemVoice();
      }
    })().catch(() => finish(true));
  });
}
