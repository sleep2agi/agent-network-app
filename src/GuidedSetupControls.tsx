import { useState, type ComponentProps, type ReactNode } from 'react';
import { ActivityIndicator, Pressable, View } from 'react-native';
import { Text, TextInput } from './ui-text';
import { Ionicons } from './icons';
import { colors, radius } from './theme';
import { t } from './i18n';
import './i18n-guided-setup';

type Icon = ComponentProps<typeof Ionicons>['name'];

export function GuideEntry({ onPress, compact }: { onPress: () => void; compact?: boolean }) {
  return (
    <Pressable testID="setup-entry" accessibilityRole="button" accessibilityLabel={t('setup.entry')} onPress={onPress}
      style={({ pressed }) => ({ flexDirection: 'row', alignItems: 'center', gap: 12, padding: compact ? 12 : 15,
        maxWidth: 586, width: '100%', borderRadius: radius.surface, backgroundColor: pressed ? colors.railActiveBg : colors.tonalBg })}>
      <View style={{ width: 34, height: 34, alignItems: 'center', justifyContent: 'center', backgroundColor: colors.card, borderRadius: radius.control }}>
        <Ionicons name="sparkles-outline" size={19} color={colors.accent} />
      </View>
      <View style={{ flex: 1, gap: 3 }}>
        <Text style={{ color: colors.text, fontWeight: '600', fontSize: 15 }}>{t('setup.entry')}</Text>
        {!compact && <Text style={{ color: colors.textSecondary, fontSize: 13, lineHeight: 18 }}>{t('setup.entryHint')}</Text>}
      </View>
      <Ionicons name="chevron-forward" size={16} color={colors.accent} />
    </Pressable>
  );
}

export function Action({ id, label, onPress, primary, disabled, busy, icon }: {
  id: string; label: string; onPress: () => void; primary?: boolean; disabled?: boolean; busy?: boolean; icon?: Icon;
}) {
  const fg = primary ? colors.onAccent : colors.accent;
  return (
    <Pressable testID={'setup-' + id} accessibilityRole="button" disabled={disabled || busy}
      accessibilityState={{ disabled: !!(disabled || busy), busy: !!busy }} onPress={onPress}
      style={({ pressed }) => ({ minHeight: 46, borderRadius: radius.control, paddingHorizontal: 12, paddingVertical: 10,
        backgroundColor: primary ? colors.accent : pressed ? colors.railActiveBg : 'transparent',
        flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 9, opacity: disabled ? 0.52 : pressed ? 0.82 : 1 })}>
      {busy ? <ActivityIndicator color={fg} /> : icon && <Ionicons name={icon} color={fg} size={18} />}
      <Text style={{ fontSize: 15, fontWeight: '600', flexShrink: 1, textAlign: 'center', color: fg }}>{label}</Text>
    </Pressable>
  );
}

export function Choice({ id, label, selected, onPress, icon, detail, pill }: {
  id: string; label: string; selected: boolean; onPress: () => void; icon?: Icon; detail?: string; pill?: boolean;
}) {
  return (
    <Pressable testID={'setup-' + id} accessibilityRole="radio" accessibilityState={{ checked: selected }}
      onPress={onPress} style={({ pressed }) => ({ minHeight: 44, flexGrow: pill ? 1 : 0, flexBasis: pill ? '44%' : undefined, maxWidth: '100%',
        flexDirection: 'row', justifyContent: pill ? 'center' : 'flex-start', alignItems: 'center', gap: 10,
        paddingHorizontal: 12, paddingVertical: 10, borderWidth: 1, borderRadius: radius.control,
        borderColor: selected ? colors.accent : colors.border, backgroundColor: selected ? colors.tonalBg : pressed ? colors.rowHover : colors.card })}>
      {icon && <Ionicons name={icon} size={19} color={selected ? colors.accent : colors.textSecondary} />}
      <View style={{ flexShrink: 1, flexGrow: pill ? 0 : 1, gap: 4 }}>
        <Text style={{ fontSize: 15, fontWeight: selected ? '600' : '500', color: selected ? colors.accent : colors.text }}>{label}</Text>
        {!!detail && <Text style={{ fontSize: 13, lineHeight: 19, color: colors.textSecondary }}>{detail}</Text>}
      </View>
      {!pill && <Ionicons name={selected ? 'checkmark-circle' : 'ellipse-outline'} size={18} color={selected ? colors.accent : colors.textMuted} />}
    </Pressable>
  );
}

export function Field({ id, title, hideLabel, ...input }: ComponentProps<typeof TextInput> & { id: string; title: string; hideLabel?: boolean }) {
  const [focus, setFocus] = useState(false);
  return (
    <View style={{ gap: 7 }}>
      {!hideLabel && <Text style={{ fontSize: 13, color: colors.textSecondary, fontWeight: '600' }}>{title}</Text>}
      <TextInput testID={'setup-' + id} accessibilityLabel={title} autoCorrect={false} autoCapitalize="none"
        autoComplete="off" importantForAutofill="no" placeholderTextColor={colors.textMuted} selectionColor={colors.accent}
        onFocus={() => setFocus(true)} onBlur={() => setFocus(false)}
        style={{ color: colors.text, fontSize: 16, lineHeight: 22, minHeight: input.multiline ? 78 : 46,
          textAlignVertical: input.multiline ? 'top' : 'center', borderRadius: radius.control, paddingHorizontal: 13, paddingVertical: 11,
          backgroundColor: colors.card, borderWidth: 1, borderColor: focus ? colors.accent : colors.border }} {...input} />
    </View>
  );
}

export function Note({ children, error = false }: { children: ReactNode; error?: boolean }) {
  return <Text accessibilityRole={error ? 'alert' : undefined} style={{ color: error ? colors.failed : colors.textSecondary, fontSize: 14, lineHeight: 21 }}>{children}</Text>;
}

export function Heading({ children }: { children: ReactNode }) {
  return <Text accessibilityRole="header" style={{ color: colors.text, fontSize: 24, fontWeight: '600', lineHeight: 33 }}>{children}</Text>;
}

export function Panel({ children }: { children: ReactNode }) {
  return <View style={{ gap: 12, padding: 16, borderRadius: radius.surface, backgroundColor: colors.card, borderColor: colors.border, borderWidth: 1 }}>{children}</View>;
}
