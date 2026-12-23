import { useEffect, useId, useRef, useState, useSyncExternalStore } from 'react';
import { Platform, Pressable, View } from 'react-native';
import { androidCallPlaybackMode } from './call-audio-lock';
import { claimAudioPlayback, releaseAudioPlayback } from './attachment-audio-model';
import type { HubConfig } from './api';
import {
  MAX_ACTIVE_NATIVE_PLAYERS,
  enforceNativePlayerPoolLimit,
  playWebAudioMp3,
  playWebHtmlAudio,
  unlockWebSpeechAudio,
} from './call-speaker';
import {
  readSpeechErrorCode,
  runSpeechModel,
  speechPlaybackErrorKey,
  type SpeechPlaybackErrorCode,
} from './hub-speech-api';
import { captureSpeech, getHubVoiceSnapshot, speechForAccount, subscribeHubVoice } from './hub-voice';
import { Ionicons } from './icons';
import { useTranslation } from './i18n-react';
import './i18n-hub-voice';
import { openExternal } from './open-external';
import { colors, radius } from './theme';
import { Text } from './ui-text';
import { VOLC_CONSOLE_URL } from './voice-credentials-model';

type Playback = { stop: () => void };

// Strong-ref active expo-audio AudioPlayer instances + cleanup hooks to prevent mid-utterance GC
// and evict lingering instances before Android MediaCodec decoder pools exhaust (#6650).
const activeNativePlayers = new Set<object>();
const nativePlayerCleanups = new Map<object, () => void>();
let webVisibilityResumeWired = false;
let activeWebSpeechCount = 0;

function ensureWebBackgroundAudioResume(): void {
  if (webVisibilityResumeWired || typeof document === 'undefined' || typeof document.addEventListener !== 'function') return;
  webVisibilityResumeWired = true;
  document.addEventListener('visibilitychange', () => {
    // WebView/desktop windows can suspend Web AudioContext when hidden; auto-resume while speech is active (#6658).
    if (activeWebSpeechCount > 0) unlockWebSpeechAudio();
  });
}

export { unlockWebSpeechAudio };

export async function playSpeech(data: string, signal: AbortSignal, finish: (failed: boolean) => void, onPlaying?: () => void): Promise<Playback | null> {
  if (signal.aborted) return null;
  if (Platform.OS === 'web') {
    ensureWebBackgroundAudioResume();
    unlockWebSpeechAudio();
    let released = false;
    activeWebSpeechCount++;
    const releaseWeb = () => {
      if (released) return;
      released = true;
      activeWebSpeechCount = Math.max(0, activeWebSpeechCount - 1);
    };
    const wrappedFinish = (failed: boolean) => {
      releaseWeb();
      finish(failed);
    };
    try {
      const viaWebAudio = await playWebAudioMp3(data, signal, wrappedFinish, onPlaying);
      if (viaWebAudio) {
        return { stop: () => { releaseWeb(); viaWebAudio.stop(); } };
      }
      if (signal.aborted) { releaseWeb(); return null; }
      const viaHtmlAudio = await playWebHtmlAudio(data, signal, wrappedFinish, onPlaying);
      if (!viaHtmlAudio) { releaseWeb(); return null; }
      return { stop: () => { releaseWeb(); viaHtmlAudio.stop(); } };
    } catch (error) {
      releaseWeb();
      throw error;
    }
  }
  const [audio, files, crypto] = await Promise.all([
    import('expo-audio'), import('expo-file-system/legacy'), import('expo-crypto'),
  ]);
  if (signal.aborted) return null;
  if (!files.cacheDirectory) throw Error('no_audio_cache');
  const uri = files.cacheDirectory + 'anet-speech-' + crypto.randomUUID() + '.mp3';
  let player: ReturnType<typeof audio.createAudioPlayer> | undefined;
  let off: (() => void) | undefined;
  let disposed = false;
  function disposeNow() {
    if (disposed) return;
    disposed = true;
    signal.removeEventListener('abort', stop);
    off?.();
    off = undefined;
    const ref = player;
    player = undefined;
    if (ref) {
      activeNativePlayers.delete(ref);
      nativePlayerCleanups.delete(ref);
    }
    try { ref?.pause(); } catch { /* already stopped */ }
    try { ref?.remove(); } catch { /* already removed */ }
    void files.deleteAsync(uri, { idempotent: true }).catch(() => {});
  }
  function stop() {
    disposeNow();
  }
  // Never re-enter player.remove() synchronously inside playbackStatusUpdate callback stack.
  function deferDispose() {
    const ref = player;
    if (ref) {
      activeNativePlayers.delete(ref);
      nativePlayerCleanups.delete(ref);
    }
    queueMicrotask(disposeNow);
  }
  try {
    await files.writeAsStringAsync(uri, data, { encoding: files.EncodingType.Base64 });
    if (signal.aborted) { stop(); return null; }
    // A call already owns a recording-capable audio session. Switching the iOS
    // category here would interrupt its microphone; on Android, still configure
    // speaker routing and audio focus without touching iOS allowsRecording.
    if (!onPlaying) {
      await audio.setAudioModeAsync({
        playsInSilentMode: true,
        shouldPlayInBackground: true,
        allowsRecording: false,
        shouldRouteThroughEarpiece: false,
        interruptionMode: 'doNotMix',
      });
    } else if (Platform.OS === 'android') {
      await audio.setAudioModeAsync({
        playsInSilentMode: true,
        shouldPlayInBackground: true,
        shouldRouteThroughEarpiece: false,
        interruptionMode: androidCallPlaybackMode(),
      }).catch(() => {});
    }
    if (signal.aborted) { stop(); return null; }
    enforceNativePlayerPoolLimit(activeNativePlayers, nativePlayerCleanups, MAX_ACTIVE_NATIVE_PLAYERS);
    player = audio.createAudioPlayer(uri, { updateInterval: onPlaying ? 80 : 200, keepAudioSessionActive: !!onPlaying });
    activeNativePlayers.add(player);
    nativePlayerCleanups.set(player, disposeNow);
    const sub = player.addListener('playbackStatusUpdate', status => {
      if (status.playing) onPlaying?.();
      if (status.didJustFinish) { deferDispose(); finish(false); }
      else if (status.playbackState === 'error') { deferDispose(); finish(true); }
    });
    off = () => sub.remove();
    signal.addEventListener('abort', stop, { once: true });
    player.play();
    return { stop };
  } catch (error) {
    stop();
    throw error;
  }
}

// Render only on an authorized network. The text leaves the client on a
// deliberate tap, never when a message arrives or its menu opens.
export function SpeechPlayback({ cfg, text, inset = 0 }: { cfg: HubConfig; text: string; inset?: number }) {
  const { t } = useTranslation();
  const id = useId();
  const hub = useSyncExternalStore(subscribeHubVoice, getHubVoiceSnapshot, getHubVoiceSnapshot);
  const grant = hub.speech?.tts;
  const accessible = grant?.available && speechForAccount(cfg);
  const revision = accessible ? grant.revision : '';
  const active = useRef<AbortController | null>(null);
  const [phase, setPhase] = useState<'idle' | 'loading' | 'playing' | 'error'>('idle');
  const [errorCode, setErrorCode] = useState<SpeechPlaybackErrorCode | null>(null);
  const halt = () => {
    const job = active.current;
    active.current = null;
    job?.abort();
    releaseAudioPlayback(id);
  };
  const stop = () => { halt(); setErrorCode(null); setPhase('idle'); };
  useEffect(() => {
    setErrorCode(null);
    setPhase('idle');
    return halt;
  }, [text, revision, cfg.serverUrl, cfg.token, cfg.networkId, cfg.profileId]);
  if (!accessible) return null;

  async function start() {
    unlockWebSpeechAudio();
    const session = captureSpeech('tts');
    if (!session || !speechForAccount(cfg) || session.grant.revision !== revision || active.current) return;
    const request = new AbortController();
    const finish = (failed: boolean, code: SpeechPlaybackErrorCode | null = null) => {
      if (request !== active.current) return;
      halt();
      setErrorCode(failed ? code : null);
      setPhase(failed ? 'error' : 'idle');
    };
    active.current = request;
    claimAudioPlayback(id, stop);
    setErrorCode(null);
    setPhase('loading');
    try {
      const data = await runSpeechModel(session, text.trim(), request.signal);
      const playback = await playSpeech(data, request.signal, failed => finish(failed));
      if (playback && active.current === request) setPhase('playing');
    } catch (error) { finish(true, readSpeechErrorCode(error)); }
  }
  const tooLong = text.trim().length > 1200;
  const busy = phase === 'loading' || phase === 'playing';
  const label = t(phase === 'loading' ? 'speech.cancel' : busy ? 'speech.stop' : 'speech.listen');
  const disabled = !busy && (!text.trim() || tooLong);
  const showVolcConsoleLink = !tooLong && phase === 'error' && errorCode === 'provider_not_enabled';
  return <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10, paddingHorizontal: inset, paddingVertical: 8 }}>
    <Pressable testID="speech-play" accessibilityRole="button" accessibilityLabel={label} disabled={disabled}
      onPress={busy ? stop : () => void start()}
      style={({ pressed }) => ({ minHeight: 44, paddingHorizontal: 12, borderRadius: radius.control, backgroundColor: colors.tonalBg,
        opacity: disabled ? 0.5 : pressed ? 0.65 : 1, flexDirection: 'row', alignItems: 'center', gap: 6 })}>
      <Ionicons name={busy ? 'stop' : 'volume-high-outline'} size={17} color={colors.accent} />
      <Text style={{ color: colors.accent, fontWeight: '600', fontSize: 14 }}>{label}</Text>
    </Pressable>
    <View style={{ flex: 1, gap: 4 }}>
      <Text testID="speech-disclosure" accessibilityLiveRegion="polite"
        style={{ lineHeight: 17, fontSize: 12, color: phase === 'error' || tooLong ? colors.failed : colors.textSecondary }}>
        {tooLong ? t('speech.long') : phase === 'error' ? t(speechPlaybackErrorKey(errorCode)) : t('speech.ai', { host: grant.host })}
      </Text>
      {showVolcConsoleLink ? (
        <Pressable testID="speech-open-volc-console" accessibilityRole="link"
          accessibilityLabel={t('speech.openVolcConsole')}
          onPress={() => { void openExternal(VOLC_CONSOLE_URL).catch(() => {}); }}
          style={({ pressed }) => ({ alignSelf: 'flex-start', paddingVertical: 2, opacity: pressed ? 0.65 : 1 })}>
          <Text style={{ color: colors.accent, fontSize: 12, fontWeight: '600' }}>
            {t('speech.openVolcConsole')}
          </Text>
        </Pressable>
      ) : null}
    </View>
  </View>;
}
