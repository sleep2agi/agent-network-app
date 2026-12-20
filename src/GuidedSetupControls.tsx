import { Fragment, useState, type ComponentProps, type ReactNode } from 'react';
import { ActivityIndicator, Pressable, ScrollView, View } from 'react-native';
import { Text, TextInput } from './ui-text';
import { Ionicons } from './icons';
import { colors, radius } from './theme';
import { t } from './i18n';
import './i18n-guided-setup';

type Icon = ComponentProps<typeof Ionicons>['name'];

// Explain the route once, in the unused detail pane. Keep it out of the phone list.
export function FirstMessageRoute() {
  const route = [
    ['phone-portrait-outline', 'setup.flowClient'],
    ['git-network-outline', 'setup.flowHub'],
    ['desktop-outline', 'setup.flowAgent'],
  ] as const;
  return (
    <ScrollView testID="first-message-route" style={{ flex: 1 }}
      contentContainerStyle={{ flexGrow: 1, alignItems: 'center', justifyContent: 'center', padding: 24 }}>
      <View style={{ width: '100%', maxWidth: 372 }}>
        <Text accessibilityRole="header" style={{ color: colors.text, fontWeight: '600', fontSize: 22, lineHeight: 30, marginBottom: 24 }}>
          {t('setup.flowTitle')}
        </Text>
        {route.map(([icon, key], i) => (
          <View key={key} style={{ flexDirection: 'row', gap: 15 }}>
            <View style={{ alignItems: 'center' }}>
              <View style={{ backgroundColor: colors.card, borderRadius: radius.control, borderColor: colors.border, borderWidth: 1,
                width: 42, height: 42, alignItems: 'center', justifyContent: 'center' }}>
                <Ionicons name={icon} size={22} color={colors.accent} />
              </View>
              {i < route.length - 1 && <View style={{ flex: 1, width: 1, backgroundColor: colors.border }} />}
            </View>
            <View style={{ flex: 1, gap: 4, paddingBottom: i < route.length - 1 ? 25 : 0 }}>
              <Text style={{ color: colors.text, fontWeight: '600', fontSize: 16 }}>{t(key)}</Text>
              <Text style={{ color: colors.textSecondary, fontSize: 14, lineHeight: 21 }}>{t(key + 'Hint')}</Text>
            </View>
          </View>
        ))}
      </View>
    </ScrollView>
  );
}

// Empty list only. Use the same picker and setup flows as the toolbar.
export function FirstAgentHint({ compact, restricted, canManage, canPlan, refreshing, onGuide, onOpenPicker, onRefresh }: {
  compact?: boolean; restricted: boolean; canManage: boolean; canPlan: boolean; refreshing: boolean;
  onGuide: () => void; onOpenPicker: () => void; onRefresh: () => void;
}) {
  return (
    <View testID={restricted ? 'agents-empty-restricted' : 'agents-empty-none'}
      style={{ alignSelf: 'center', width: '100%', maxWidth: 440, paddingHorizontal: compact ? 8 : 16, paddingTop: compact ? 30 : 40, gap: 16 }}>
      <View style={{ gap: 9, alignItems: 'center', paddingHorizontal: 5 }}>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 5 }}>
          <Ionicons name="checkmark-circle" size={16} color={colors.running} />
          <Text style={{ color: colors.textSecondary, fontWeight: '500', fontSize: 13 }}>{t('setup.connected')}</Text>
        </View>
        <Text accessibilityRole="header" style={{ color: colors.text, fontSize: compact ? 18 : 21, fontWeight: '600', textAlign: 'center' }}>
          {canManage ? t('setup.addFirst') : restricted ? t('setup.assigned') : t('setup.noAgent')}
        </Text>
        <Text style={{ textAlign: 'center', color: colors.textSecondary, fontSize: 14, lineHeight: 21 }}>
          {canManage ? t('setup.addFirstHint') : restricted ? t('setup.assignedHint') : t('setup.noAgentHint')}
        </Text>
      </View>
      {canManage
        ? <>
          <View style={{ flexDirection: 'row', paddingVertical: 6 }}>
            {(['desktop-outline', 'sparkles-outline', 'chatbubble-ellipses-outline'] as const).map((icon, i) =>
              <Fragment key={icon}>
                {i > 0 && <View style={{ marginTop: 13 }}><Ionicons name="chevron-forward" size={14} color={colors.textMuted} /></View>}
                <View style={{ flex: 1, gap: 7, alignItems: 'center' }}>
                  <View style={{ padding: 10, backgroundColor: colors.tonalBg, borderRadius: radius.control }}>
                    <Ionicons name={icon} size={20} color={colors.accent} />
                  </View>
                  <Text style={{ fontSize: 13, fontWeight: '500', textAlign: 'center', color: colors.text }}>{t('setup.start.' + i)}</Text>
                </View>
              </Fragment>)}
          </View>
          <Action id="add-agent" primary icon="add" label={t(compact ? 'setup.createAgent' : 'setup.pickHost')} onPress={onOpenPicker} />
        </>
        : <Action id="refresh-agents" icon="refresh" label={t('setup.refresh')} onPress={onRefresh} busy={refreshing} />}
      {canPlan && (
        <Pressable testID="setup-template-entry" accessibilityRole="button" onPress={onGuide}
          style={({ pressed }) => ({ flexDirection: 'row', alignItems: 'center', gap: 10, padding: 10,
            backgroundColor: pressed ? colors.tonalBg : 'transparent', borderRadius: radius.control })}>
          <Ionicons name="list-outline" size={20} color={colors.textSecondary} />
          <View style={{ flex: 1, gap: 3 }}>
            <Text style={{ color: colors.text, fontWeight: '600', fontSize: 14 }}>{t('setup.tryTemplate')}</Text>
            <Text style={{ color: colors.textSecondary, fontSize: 13, lineHeight: 18 }}>{t('setup.tryTemplateHint')}</Text>
          </View>
          <Ionicons name="chevron-forward" size={15} color={colors.textMuted} />
        </Pressable>
      )}
    </View>
  );
}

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
    <Pressable testID={'setup-' + id} accessibilityRole="radio" accessibilityState={{ checked: selected }} aria-checked={selected}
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

export function Field({ id, title, hideLabel, onFocus, ...input }: ComponentProps<typeof TextInput> & { id: string; title: string; hideLabel?: boolean }) {
  const [focus, setFocus] = useState(false);
  return (
    <View style={{ gap: 7 }}>
      {!hideLabel && <Text style={{ fontSize: 13, color: colors.textSecondary, fontWeight: '600' }}>{title}</Text>}
      <TextInput testID={'setup-' + id} accessibilityLabel={title} autoCorrect={false} autoCapitalize="none"
        autoComplete="off" importantForAutofill="no" placeholderTextColor={colors.textMuted} selectionColor={colors.accent}
        onFocus={event => { setFocus(true); onFocus?.(event); }} onBlur={() => setFocus(false)}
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
