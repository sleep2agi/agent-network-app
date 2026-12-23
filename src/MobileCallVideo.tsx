import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { AppState, Linking, Pressable, StyleSheet, View } from 'react-native';
import type { CameraType, CameraView } from 'expo-camera';
import type { HubConfig } from './api';
import type { CallSession } from './call-session';
import { chatForeground, useChatForeground } from './chat-foreground';
import { useTranslation } from './i18n-react';
import { Ionicons } from './icons';
import { bindMobileCamera } from './mobile-call-camera';
import { colors, onThemeChange, radius } from './theme';
import { Text } from './ui-text';

type Phase = 'intro' | 'permission' | 'denied' | 'settings' | 'starting' | 'active' | 'error';
type Props = {
  cfg: HubConfig;
  session: CallSession;
  maxHeight: number;
  requestOnOpen?: boolean;
  onClose(): void;
  notice?: string;
  blocked?: string;
};

// The permission prompt and camera exist only inside an explicitly opened phone
// preview. Neither mounting the chat screen nor starting an audio call asks for them.
export default function MobileCallVideo(p: Props) {
  const { t } = useTranslation();
  const [phase, setPhase] = useState<Phase>('intro');
  const [facing, setFacing] = useState<CameraType>('back');
  const [missed, setMissed] = useState(0);
  const [lens, setLens] = useState(0);
  const generation = useRef(0);
  const preview = useRef<CameraView | null>(null);
  const cameraApi = useRef<typeof import('expo-camera') | null>(null);
  const bridge = useRef<ReturnType<typeof bindMobileCamera> | null>(null);
  const foreground = useChatForeground();
  const close = useRef(p.onClose);
  close.current = p.onClose;

  const detach = () => {
    generation.current++;
    if (bridge.current) {
      bridge.current.close();
      bridge.current = null;
      p.session.setVision(undefined);
    }
  };
  const leave = () => { detach(); close.current(); };
  useLayoutEffect(() => {
    const sub = AppState.addEventListener('change', state => {
      // A permission dialog can transiently make iOS inactive before capture starts.
      if (state === 'background' || (state !== 'active' && preview.current)) leave();
    });
    return () => { sub.remove(); detach(); };
  }, [p.session]);
  useEffect(() => {
    if (phase !== 'starting' || !foreground) return;
    const id = setTimeout(() => {
      if (generation.current === lens && !bridge.current) { detach(); setPhase('error'); }
    }, 8000);
    return () => clearTimeout(id);
  }, [phase, foreground, lens]);

  useEffect(() => {
    if (!missed) return;
    const id = setTimeout(() => setMissed(0), 4000);
    return () => clearTimeout(id);
  }, [missed]);

  const enable = async () => {
    if (p.blocked || phase === 'permission' || !chatForeground()) return;
    setPhase('permission');
    const turn = ++generation.current;
    try {
      const api = require('expo-camera') as typeof import('expo-camera');
      const result = await api.Camera.requestCameraPermissionsAsync();
      if (generation.current !== turn) return;
      if (!result.granted) { setPhase(result.canAskAgain ? 'denied' : 'settings'); return; }
      cameraApi.current = api;
      setLens(turn);
      setPhase('starting');
    } catch {
      if (generation.current === turn) setPhase('error');
    }
  };

  useEffect(() => {
    if (!p.requestOnOpen || p.blocked) return;
    let disposed = false;
    queueMicrotask(() => { if (!disposed) void enable(); });
    return () => { disposed = true; };
  }, []);

  const ready = () => {
    const camera = preview.current;
    if (!camera || generation.current !== lens || bridge.current || !chatForeground()) return;
    const isCurrent = () => generation.current === lens && preview.current === camera && chatForeground();
    bridge.current = bindMobileCamera(p.cfg, camera, isCurrent, () => setMissed(value => value + 1));
    p.session.setVision(bridge.current);
    setMissed(0);
    setPhase('active');
  };
  const flip = () => {
    detach();
    setFacing(v => v === 'front' ? 'back' : 'front');
    setLens(generation.current);
    setPhase('starting');
  };
  const Camera = cameraApi.current?.CameraView;
  const live = phase === 'active';
  if (!p.blocked && Camera && foreground && (live || phase === 'starting')) {
    return (
      <View testID="call-mobile-preview" style={[s.preview, { height: p.maxHeight }]}>
        <Camera key={lens} ref={preview} style={StyleSheet.absoluteFill} facing={facing} mode="picture"
          mute animateShutter={false} pictureSize="1280x720" ratio="16:9" onCameraReady={ready}
          onMountError={() => { if (generation.current === lens) { detach(); setPhase('error'); } }} />
        <View style={s.overlay}>
          <View style={[s.label, s.glass]}>
            <View style={[s.dot, { backgroundColor: live ? '#74e6a5' : '#f3cf82' }]} />
            <Text numberOfLines={2} style={s.white}>{!live ? t('call.video.starting') :
              p.notice || (missed ? t('call.video.missed') : t('call.video.on'))}</Text>
          </View>
          <Pressable testID="call-camera-flip" accessibilityRole="button" disabled={!live}
            accessibilityLabel={t('call.video.flip')} onPress={flip} style={[s.glass, s.flip]}>
            <Ionicons name="camera-reverse-outline" size={23} color="#fff" />
          </Pressable>
        </View>
      </View>
    );
  }
  const blocked = p.blocked;
  const settings = phase === 'settings';
  const pending = phase === 'permission';
  const text = blocked || t(settings || phase === 'denied' ? 'call.video.denied' :
    phase === 'error' ? 'call.vision.cameraUnavailable' : 'call.video.info');
  return (
    <View style={[s.prompt, { backgroundColor: colors.card, borderColor: colors.border }]}>
      <Text style={[s.copy, { color: colors.text }]}>{text}</Text>
      <View style={s.actions}>
        <Pressable testID="call-camera-cancel" accessibilityRole="button" style={s.action} onPress={leave}>
          <Text style={[s.button, { color: colors.textSecondary }]}>{t('call.video.voiceOnly')}</Text>
        </Pressable>
        {!blocked && <Pressable testID="call-camera-allow" accessibilityRole="button" disabled={pending}
          onPress={settings ? () => { leave(); void Linking.openSettings().catch(() => {}); } : () => void enable()}
          style={[s.action, { backgroundColor: colors.solidBrand }]}>
          <Text style={[s.button, { color: colors.onSolid }]}>{t(settings ? 'call.permissions' :
            pending ? 'call.video.starting' : 'call.vision.cameraOn')}</Text>
        </Pressable>}
      </View>
    </View>
  );
}

const makeStyles = () => StyleSheet.create({
  preview: { width: '100%', alignSelf: 'center', maxWidth: 600, borderRadius: radius.surface, overflow: 'hidden',
    backgroundColor: '#15181a', marginTop: 6 },
  overlay: { position: 'absolute', bottom: 8, left: 10, right: 10, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 6 },
  glass: { backgroundColor: 'rgba(14,16,18,0.72)', borderRadius: radius.pill, flexDirection: 'row', alignItems: 'center' },
  label: { flexShrink: 1, paddingVertical: 7, paddingHorizontal: 10, gap: 6 },
  dot: { width: 7, height: 7, borderRadius: radius.pill },
  white: { color: '#fff', fontSize: 12, lineHeight: 16, flexShrink: 1, fontWeight: '500' },
  flip: { width: 44, height: 44, justifyContent: 'center' },
  prompt: { width: '100%', maxWidth: 520, alignSelf: 'center', marginTop: 6, padding: 12, borderWidth: StyleSheet.hairlineWidth, borderRadius: radius.surface, gap: 10 },
  copy: { fontSize: 14, lineHeight: 21 },
  actions: { flexDirection: 'row', alignItems: 'center', justifyContent: 'flex-end', gap: 4 },
  action: { minHeight: 44, paddingHorizontal: 12, justifyContent: 'center', borderRadius: radius.pill },
  button: { fontSize: 14, fontWeight: '600' },
});
let s = makeStyles();
onThemeChange(() => { s = makeStyles(); });
