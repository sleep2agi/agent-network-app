import React, { useState } from 'react';
import { ActivityIndicator, Pressable, StyleSheet, View } from 'react-native';
import Svg, { Circle, G, Path, Rect } from 'react-native-svg';
import { Ionicons } from './icons';
import { useTranslation } from './i18n-react';
import { Text } from './ui-text';
import type { SecretsView } from './hub-secrets';
import { colors, onThemeChange, radius, spacing, type, weight } from './theme';
import './i18n-hub-token-management';

type Status = Exclude<SecretsView, { kind: 'list' }>;

/** The same vault with a different foreground symbol for each recovery path. */
function VaultIllustration({ symbol }: { symbol: 'access' | 'key' | 'offline' | 'upgrade' }) {
  const ink = colors.accent;
  return (
    <View accessible={false} importantForAccessibility="no-hide-descendants" pointerEvents="none">
      <Svg width={176} height={122} viewBox="0 0 176 122">
        <Circle cx={86} cy={60} r={57} fill={colors.tonalBg} />
        <G stroke={ink} strokeLinecap="round" strokeLinejoin="round" fill="none">
          <Path d="M23 48h8m-4-4v8m108-31h10m-5-5v10M39 95h6m-3-3v6" opacity={0.52} strokeWidth={2} />
          <Circle cx={149} cy={62} r={2.7} strokeWidth={1.7} opacity={0.46} />
          <Circle cx={55} cy={17} r={2} fill={ink} opacity={0.5} />
          <G transform="rotate(-7 84 61)" strokeWidth={2}>
            <Rect x={49} y={34} width={76} height={65} rx={13} fill={ink} stroke="none" opacity={0.13} />
            <Rect x={47} y={28} width={76} height={65} rx={13} fill={colors.card} />
            <Rect x={54} y={35} width={62} height={51} rx={8} fill={colors.tonalBg} strokeOpacity={0.32} strokeWidth={1.5} />
            <Path d="M54 46v7m0 14v7" strokeWidth={4} />
            <Circle cx={84} cy={60} r={15} fill={colors.card} />
            <Path d="M80 69l1.5-7a5 5 0 1 1 5 0l1.5 7z" fill={ink} stroke="none" />
          </G>
          <Circle cx={121} cy={86} r={21} fill={ink} stroke={colors.bg} strokeWidth={4} />
          <G stroke={colors.onAccent} strokeWidth={2.2}>
            {symbol === 'offline' ? (
              <Path d="M111 76l20 20m-16-14-3 3a6 6 0 0 0 8 9l3-3m-4-10 2-2a6 6 0 0 1 9 8l-2 2" />
            ) : symbol === 'key' ? (
              <Path d="M122 86a5.6 5.6 0 1 0-2-2l-8 8v3h4v-3h3l4-4" />
            ) : symbol === 'upgrade' ? (
              <Path d="M121 95V77m-7 7 7-7 7 7" />
            ) : (
              <Path d="M116 84v-3a5 5 0 1 1 10 0v3m-12 0h14v11h-14z" />
            )}
          </G>
        </G>
      </Svg>
    </View>
  );
}

export function HubSecretStatus({ view, onRetry, onAdd }: {
  view: Status;
  onRetry: () => void;
  onAdd?: () => void;
}) {
  const { t } = useTranslation();
  if (view.kind === 'loading') return (
    <View style={s.center} accessibilityLiveRegion="polite">
      <ActivityIndicator testID="hub-secrets-loading" color={colors.accent} />
      <Text style={s.hint}>{t('keyAccess.loading')}</Text>
    </View>
  );
  const empty = view.kind === 'empty';
  const reason = empty ? 'empty' : view.reason;
  const access = reason === 'forbidden' || reason === 'signIn';
  const action = empty ? onAdd : view.retryable ? onRetry : undefined;
  const label = t(empty ? 'keyAccess.add' : reason === 'forbidden' ? 'keyAccess.check' : 'keyAccess.retry');
  return (
    <View style={s.center}>
      <VaultIllustration symbol={empty ? 'key' : access ? 'access' : reason === 'unsupported' ? 'upgrade' : 'offline'} />
      <View style={s.copy} accessibilityLiveRegion="polite" testID={empty ? 'hub-secrets-empty' : 'hub-secrets-error'}>
        <Text accessibilityRole="header" style={s.title}>{t('keyAccess.' + reason + '.title')}</Text>
        <Text style={s.hint}>
          {t(empty && onAdd ? 'keyAccess.empty.owner' : 'keyAccess.' + reason + '.hint')}
        </Text>
      </View>
      {action ? (
        <Pressable
          testID={empty ? 'hub-secrets-add' : 'hub-secrets-retry'}
          accessibilityRole="button" accessibilityLabel={label} onPress={action}
          style={({ pressed }) => [s.button, pressed && { opacity: 0.8 }]}
        >
          <Ionicons name={empty ? 'add' : 'refresh-outline'} color={colors.onAccent} size={18} />
          <Text style={s.buttonText}>{label}</Text>
        </Pressable>
      ) : null}
    </View>
  );
}

export function HubSecretHelp({ onReveal }: { onReveal: () => void }) {
  const [open, setOpen] = useState(false);
  const { t } = useTranslation();
  return (
    <View style={s.help}>
      <Pressable testID="hub-secrets-help" accessibilityRole="button" accessibilityState={{ expanded: open }}
        onPress={() => setOpen(current => !current)} style={s.helpToggle}>
        <Ionicons name="shield-checkmark-outline" size={16} color={colors.textSecondary} />
        <Text dense style={s.caption}>{t('keyAccess.private')}</Text>
        <Text dense style={[s.caption, s.helpLink]}>{t('keyAccess.about')}</Text>
        <Ionicons name={open ? 'chevron-up' : 'chevron-down'} size={13} color={colors.accent} />
      </Pressable>
      {open ? (
        <View testID="hub-secrets-help-details" onLayout={onReveal} style={s.details}>
          <Text style={s.note}>{t('keyAccess.help.grant')}</Text>
          <Text style={s.note}>{t('keyAccess.help.vault')}</Text>
        </View>
      ) : null}
    </View>
  );
}

const makeStyles = () => StyleSheet.create({
  center: { flexGrow: 1, alignItems: 'center', justifyContent: 'center', paddingTop: 20, paddingBottom: 44 },
  copy: { width: '100%', maxWidth: 350, marginTop: 20, alignItems: 'center' },
  title: { color: colors.text, fontSize: 21, lineHeight: 29, fontWeight: weight.strong, textAlign: 'center' },
  hint: { color: colors.textSecondary, fontSize: type.body, lineHeight: 22, textAlign: 'center', marginTop: 8, maxWidth: 310 },
  button: { backgroundColor: colors.accent, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8, marginTop: 24,
    paddingVertical: 11, paddingHorizontal: 24, minWidth: 152, minHeight: 46, maxWidth: '100%', borderRadius: radius.control },
  buttonText: { color: colors.onAccent, fontSize: 15, lineHeight: 21, fontWeight: weight.strong, flexShrink: 1, textAlign: 'center' },
  help: { alignSelf: 'center', maxWidth: 480, width: '100%' },
  helpToggle: { minHeight: 44, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 5, paddingVertical: 8 },
  caption: { color: colors.textSecondary, fontSize: type.small, lineHeight: 18, flexShrink: 1, textAlign: 'center' },
  helpLink: { color: colors.accent, marginLeft: spacing.xs },
  details: { backgroundColor: colors.card, borderColor: colors.border, padding: 14, gap: 8, borderWidth: 1, borderRadius: radius.control },
  note: { color: colors.textSecondary, fontSize: 13, lineHeight: 20 },
});

let s = makeStyles();
onThemeChange(() => {
  s = makeStyles();
});
