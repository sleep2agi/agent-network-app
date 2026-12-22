import { useEffect, useId, useRef, useState, useSyncExternalStore } from 'react';
import { Platform, Pressable, View } from 'react-native';
import { claimAudioPlayback, releaseAudioPlayback } from './attachment-audio-model';
import type { HubConfig } from './api';
import { playWebAudioMp3, unlockWebSpeechAudio } from './call-speaker';
import { runSpeechModel } from './hub-speech-api';
import { captureSpeech, getHubVoiceSnapshot, speechForAccount, subscribeHubVoice } from './hub-voice';
import { Ionicons } from './icons';
import { useTranslation } from './i18n-react';
import './i18n-hub-voice';
import { colors, radius } from './theme';
import { Text } from './ui-text';

type Playback = { stop: () => void };

// Strong-ref active expo-audio AudioPlayer instances until stop()/finish to prevent mid-utterance GC.
const activeNativePlayers = new Set<object>();

export { unlockWebSpeechAudio };

export async function playSpeech(data: string, signal: AbortSignal, finish: (failed: boolean) => void, onPlaying?: () => void): Promise<Playback | null> {
  if (signal.aborted) return null;
  if (Platform.OS === 'web') {
    const viaWebAudio = await playWebAudioMp3(data, signal, finish, onPlaying);
    if (viaWebAudio || signal.aborted) return viaWebAudio;
    const audio = new Audio('data:audio/mpeg;base64,' + data);
    const stop = () => {
      audio.onplaying = null; audio.onended = null; audio.onerror = null;
      audio.pause(); audio.removeAttribute('src'); audio.load();
    };
    signal.addEventListener('abort', stop, { once: true });
    audio.onplaying = () => onPlaying?.();
    audio.onended = () => finish(false);
    audio.onerror = () => finish(true);
    await audio.play();
    return { stop };
  }
  const [audio, files, crypto] = await Promise.all([
    import('expo-audio'), import('expo-file-system/legacy'), import('expo-crypto'),
  ]);
  if (signal.aborted) return null;
  if (!files.cacheDirectory) throw Error('no_audio_cache');
  const uri = files.cacheDirectory + 'anet-speech-' + crypto.randomUUID() + '.mp3';
  let player: ReturnType<typeof audio.createAudioPlayer> | undefined;
  let off: (() => void) | undefined;
  function stop() {
    off?.();
    const ref = player;
    player = undefined;
    if (ref) activeNativePlayers.delete(ref);
    try { ref?.pause(); ref?.remove(); } catch { /* already stopped */ }
    void files.deleteAsync(uri, { idempotent: true }).catch(() => {});
  }
  try {
    await files.writeAsStringAsync(uri, data, { encoding: files.EncodingType.Base64 });
    if (signal.aborted) { stop(); return null; }
    // A call already owns a recording-capable audio session. Switching the iOS
    // category here would interrupt its microphone; on Android, still configure
    // speaker routing and audio focus without touching iOS allowsRecording.
    if (!onPlaying) {
      await audio.setAudioModeAsync({ playsInSilentMode: true, allowsRecording: false, shouldRouteThroughEarpiece: false, interruptionMode: 'doNotMix' });
    } else if (Platform.OS === 'android') {
      await audio.setAudioModeAsync({ playsInSilentMode: true, shouldRouteThroughEarpiece: false, interruptionMode: 'doNotMix' }).catch(() => {});
    }
    if (signal.aborted) { stop(); return null; }
    player = audio.createAudioPlayer(uri, { updateInterval: onPlaying ? 80 : 200, keepAudioSessionActive: !!onPlaying });
    activeNativePlayers.add(player);
    const sub = player.addListener('playbackStatusUpdate', status => {
      if (status.playing) onPlaying?.();
      if (status.didJustFinish) { if (player) activeNativePlayers.delete(player); finish(false); }
      if (status.playbackState === 'error') { if (player) activeNativePlayers.delete(player); finish(true); }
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
  const halt = () => {
    const job = active.current;
    active.current = null;
    job?.abort();
    releaseAudioPlayback(id);
  };
  const stop = () => { halt(); setPhase('idle'); };
  useEffect(() => {
    setPhase('idle');
    return halt;
  }, [text, revision, cfg.serverUrl, cfg.token, cfg.networkId, cfg.profileId]);
  if (!accessible) return null;

  async function start() {
    unlockWebSpeechAudio();
    const session = captureSpeech('tts');
    if (!session || !speechForAccount(cfg) || session.grant.revision !== revision || active.current) return;
    const request = new AbortController();
    const finish = (failed: boolean) => {
      if (request !== active.current) return;
      halt(); setPhase(failed ? 'error' : 'idle');
    };
    active.current = request;
    claimAudioPlayback(id, stop);
    setPhase('loading');
    try {
      const data = await runSpeechModel(session, text.trim(), request.signal);
      const playback = await playSpeech(data, request.signal, finish);
      if (playback && active.current === request) setPhase('playing');
    } catch { finish(true); }
  }
  const tooLong = text.trim().length > 1200;
  const busy = phase === 'loading' || phase === 'playing';
  const label = t(phase === 'loading' ? 'speech.cancel' : busy ? 'speech.stop' : 'speech.listen');
  const disabled = !busy && (!text.trim() || tooLong);
  return <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10, paddingHorizontal: inset, paddingVertical: 8 }}>
    <Pressable testID="speech-play" accessibilityRole="button" accessibilityLabel={label} disabled={disabled}
      onPress={busy ? stop : () => void start()}
      style={({ pressed }) => ({ minHeight: 44, paddingHorizontal: 12, borderRadius: radius.control, backgroundColor: colors.tonalBg,
        opacity: disabled ? 0.5 : pressed ? 0.65 : 1, flexDirection: 'row', alignItems: 'center', gap: 6 })}>
      <Ionicons name={busy ? 'stop' : 'volume-high-outline'} size={17} color={colors.accent} />
      <Text style={{ color: colors.accent, fontWeight: '600', fontSize: 14 }}>{label}</Text>
    </Pressable>
    <Text testID="speech-disclosure" accessibilityLiveRegion="polite"
      style={{ flex: 1, lineHeight: 17, fontSize: 12, color: phase === 'error' || tooLong ? colors.failed : colors.textSecondary }}>
      {tooLong ? t('speech.long') : phase === 'error' ? t('speech.failed') : t('speech.ai', { host: grant.host })}
    </Text>
  </View>;
}
