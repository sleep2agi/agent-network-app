import { useEffect } from 'react';
import { Platform, Pressable, StyleSheet, View } from 'react-native';
import { useTranslation } from './i18n-react';
import { Ionicons } from './icons';
import { Text } from './ui-text';
import { colors, onThemeChange, radius } from './theme';
import type { CallSession, LiveView } from './call-session';

export function PickupSwitch({ enabled, toggle, disabled }: {
  enabled: boolean; toggle(): void; disabled?: boolean;
}) {
  const { t } = useTranslation();
  return (
    <Pressable testID="call-hold-mode" accessibilityRole="switch" accessibilityState={{ checked: enabled, disabled }} aria-checked={enabled}
      accessibilityLabel={t('call.noisy')} accessibilityHint={t('call.holdHint')} disabled={disabled}
      onPress={toggle} style={[s.toggle, { opacity: disabled ? 0.55 : 1 }]}>
      <Ionicons name={enabled ? 'mic' : 'mic-outline'} size={17} color={enabled ? colors.accent : colors.textSecondary} />
      <Text numberOfLines={1} style={[s.label, { color: colors.text }]}>{t('call.noisy')}</Text>
      <View style={[s.track, { backgroundColor: enabled ? colors.solidBrand : colors.textMuted,
        alignItems: enabled ? 'flex-end' : 'flex-start' }]}>
        <View style={s.thumb} />
      </View>
    </Pressable>
  );
}

export function HeldMic({ live, session }: { live: LiveView; session?: CallSession }) {
  const { t } = useTranslation();
  useEffect(() => {
    const cancel = () => session?.cancelHold();
    if (Platform.OS === 'web') window.addEventListener('blur', cancel);
    return () => {
      if (Platform.OS === 'web') window.removeEventListener('blur', cancel);
      cancel();
    };
  }, [session]);
  if (!live.pushToTalk || !session || live.stopTarget || (live.pending && live.retake !== 'active')) return null;
  const pressing = !!live.holding;
  const disabled = live.muted || (!pressing && live.input !== 'listening');
  const label = t(live.muted ? 'chat.call.muted' : pressing ? 'call.holdRelease' :
    live.input === 'recognizing' ? 'call.recognizing' : 'call.hold');
  const color = disabled ? colors.textSecondary : pressing ? colors.onSolid : colors.accent;
  return (
    <Pressable testID="call-hold-button" accessibilityRole="button" accessibilityLabel={label}
      accessibilityHint={t('call.holdHint')} disabled={disabled}
      onPressIn={() => session.startHold()} onPressOut={() => session.finishHold()}
      onTouchCancel={() => session.cancelHold()} onBlur={() => session.cancelHold()}
      style={[s.hold, { backgroundColor: pressing ? colors.solidBrand : colors.tonalBg }]}>
      <Ionicons name={live.muted ? 'mic-off' : pressing ? 'radio' : 'mic'} size={19} color={color} />
      <Text numberOfLines={1} selectable={false} style={[s.action, { color }]}>{label}</Text>
    </Pressable>
  );
}

const makeStyles = () => StyleSheet.create({
  toggle: { minHeight: 44, flexDirection: 'row', alignItems: 'center', alignSelf: 'center', gap: 8, paddingHorizontal: 4, flexShrink: 1 },
  label: { fontSize: 13, fontWeight: '500', flexShrink: 1 },
  track: { width: 34, height: 20, borderRadius: radius.pill, padding: 2 },
  thumb: { backgroundColor: colors.onSolid, width: 16, height: 16, borderRadius: radius.pill },
  hold: { flexDirection: 'row', gap: 8, alignItems: 'center', justifyContent: 'center', width: '100%', maxWidth: 384,
    minHeight: 46, paddingHorizontal: 14, borderRadius: radius.pill, alignSelf: 'center' },
  action: { fontSize: 15, fontWeight: '600', flexShrink: 1 },
});
let s = makeStyles();
onThemeChange(() => { s = makeStyles(); });
