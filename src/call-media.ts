import { Platform } from 'react-native';
import type { HubConfig } from './api';
import { claimAudioPlayback, releaseAudioPlayback } from './attachment-audio-model';
import { currentLanguage, t } from './i18n';
import { captureSpeech, ensureHubVoiceCredentials, getHubVoiceSnapshot,
  hubVoiceReady, sameVoiceAccount, speechForAccount } from './hub-voice';
import { runSpeechModel, type SpeechUse } from './hub-speech-api';
import { loadVoiceCredentials } from './voice-credentials';
import type { VoiceCredentials } from './voice-credentials-model';
import { currentRoute, nativeWsFactory, transcribeCaptured } from './useVoiceInput';
import { StreamingAsrSession } from './doubao-stream';
import { Utterance } from './voice-utterance';
import { pcmChunksToWav, bytesToBase64 } from './voice-wav';
import { playSpeech } from './SpeechPlayback';
import type { PlayableClip } from './sentence-tts-queue';
import { formatCallSystemOutputLabel } from './system-voice-rank';
import { resolveSystemVoice } from './system-voice';
import {
  canUsePersonalDoubaoTts, DoubaoTtsError, markPersonalDoubaoTtsUnavailable, synthesizeDoubaoTts,
} from './doubao-tts';
import './i18n-hub-voice';

export type CallSpeech = {
  canSend: boolean;
  input: string;
  output: string;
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
  const personal = await loadVoiceCredentials();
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
  const personalTts = !tts && personal && canUsePersonalDoubaoTts(personal) ? personal : null;
  const resolvedSystem = tts || personalTts ? null : await resolveSystemVoice(language).catch(() => null);
  return {
    canSend,
    input: personal ? t('call.personal') : (asr?.grant.label || t('call.network')),
    output: tts?.grant.label
      || (personalTts ? t('speech.personalDoubaoOutput') : formatCallSystemOutputLabel(resolvedSystem?.voice, t('call.system'), uiLang)),
    current,
    listen(interim) {
      const stop = new AbortController();
      const chunks: Int16Array[] = [];
      const u = new Utterance({
        route: asr ? 'flash' : currentRoute(),
        loadCreds: async () => direct,
        openSession: (creds, cb) => new StreamingAsrSession(creds, { wsFactory: nativeWsFactory, onInterim: cb }),
        onInterim: interim,
        onCancel: () => stop.abort(),
      });
      u.start();
      return {
        push(pcm) {
          if (!current() || stop.signal.aborted) return;
          chunks.push(pcm);
          u.onChunk(pcm, 16000, 1);
        },
        async finish() {
          const { text } = await u.finish(async () => {
            if (stop.signal.aborted || !current()) throw Error('cancelled');
            if (!asr) return transcribeCaptured(direct, { chunks, sampleRate: 16000, channels: 1 }, stop.signal);
            const { wav } = pcmChunksToWav(chunks, 16000, 1);
            return runSpeechModel(asr, bytesToBase64(wav), stop.signal);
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
            const audio = await synthesizeDoubaoTts(personalTts, text, { signal, timeoutMs: 7000 });
            return signal.aborted ? null : { audio };
          } catch (err) {
            if (err instanceof DoubaoTtsError && (err.code === 'not_enabled' || err.code === 'auth_failed')) {
              markPersonalDoubaoTtsUnavailable(personalTts);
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
      timeout = setTimeout(() => finish(true), 55000);
      playing();
    };
    if (signal.aborted) { cancel(); return; }
    signal.addEventListener('abort', cancel, { once: true });
    claimAudioPlayback(id, cancel);
    void playSpeech(audio, playback.signal, finish, start).catch(() => finish(true));
  });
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
      timeout = setTimeout(() => finish(true), 55000);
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
        const phrase = new SpeechSynthesisUtterance(text);
        phrase.lang = resolved.voice?.lang || language;
        if (resolved.webVoice) phrase.voice = resolved.webVoice;
        phrase.onstart = start;
        phrase.onend = () => { endSystem = undefined; finish(!started); };
        phrase.onerror = () => finish(true);
        endSystem = () => engine.cancel();
        engine.speak(phrase);
      } else {
        const [speech, resolved] = await Promise.all([import('expo-speech'), resolveSystemVoice(language)]);
        if (stopped) return;
        endSystem = () => { void speech.stop().catch(() => {}); };
        speech.speak(text, {
          language: resolved.voice?.lang || language,
          ...(resolved.voice?.id ? { voice: resolved.voice.id } : {}),
          useApplicationAudioSession: true, onStart: start, onError: () => finish(true),
          onDone: () => { endSystem = undefined; finish(!started); }, onStopped: cancel,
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
          const data = await synthesizeDoubaoTts(personalTts, text, { signal: playback.signal, timeoutMs: 7000 });
          if (stopped) return;
          await playSpeech(data, playback.signal, finish, start);
        } catch (err) {
          if (stopped || signal.aborted) return;
          if (err instanceof DoubaoTtsError && (err.code === 'not_enabled' || err.code === 'auth_failed')) {
            markPersonalDoubaoTtsUnavailable(personalTts);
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
