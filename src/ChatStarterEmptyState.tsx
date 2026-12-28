import { useChatTheme } from './chat-theme';
import { useMemo, useState, useSyncExternalStore } from 'react';
import { composerDrafts } from './composer-drafts';
import { Pressable, ScrollView, StyleSheet, View } from 'react-native';
import { Text } from './ui-text';
import { Ionicons } from './icons';
import { useTranslation } from './i18n-react';
import DialogFrame from './DialogFrame';
import './i18n-guided-setup';
import { starterActions, starterTaskForLanguage, type StarterAccess } from './first-chat-starter';
import { colors as appColors, radius } from './theme';

interface ChatStarterEmptyStateProps {
  alias: string;
  status: string;
  composing: boolean;
  access: StarterAccess;
  onExample: (text: string) => void;
  onSendStarter: () => void;
}

export function ChatStarterEmptyState({ alias, status, composing, access, onExample, onSendStarter }: ChatStarterEmptyStateProps) {
  const { colors } = useChatTheme();
  const { language, t } = useTranslation();
  const [guide, setGuide] = useState(false);
  const [highlight, setHighlight] = useState('');
  const s = useMemo(() => makeStyles(colors), [colors]);
  const spec = starterTaskForLanguage(language, alias);
  const hydrated = useSyncExternalStore(composerDrafts.subscribe, composerDrafts.isHydrated, composerDrafts.isHydrated);
  const actions = starterActions(status, composing, access);
  if (!hydrated) return <View style={{ flex: 1 }} />;
  const icon = actions.hint === 'offline' ? 'cloud-offline-outline'
    : actions.hint === 'busy' ? 'time-outline' : 'chatbubble-ellipses-outline';
  return (
    <ScrollView style={{ flex: 1 }} contentContainerStyle={s.container}
      keyboardShouldPersistTaps="handled" testID="chat-starter-empty">
      <Pressable testID="chat-starter-help" accessibilityRole="button" accessibilityLabel={t('setup.chatGuide')}
        accessibilityState={{ expanded: guide }} onPress={() => setGuide(true)}
        style={({ pressed }) => [s.help, pressed && { backgroundColor: colors.tonalBg }]}>
        <Ionicons name="help-circle-outline" size={22} color={colors.textSecondary} />
      </Pressable>
      {guide && <DialogFrame compact trapFocus testID="chat-starter-guide" title={t('setup.chatGuide')}
        closeLabel={t('setup.close')} onClose={() => setGuide(false)}>
        <View style={{ gap: 20 }}>
          {(['create-outline', 'send-outline', 'chatbubbles-outline'] as const).map((name, i) =>
            <View key={name} style={{ flexDirection: 'row', gap: 12 }}>
              <Ionicons name={name} size={20} color={colors.accent} />
              <View style={{ flex: 1, gap: 4 }}>
                <Text style={s.label}>{t('setup.chat.' + i)}</Text>
                <Text style={s.preview}>{t('setup.chat.' + i + '.hint')}</Text>
              </View>
            </View>)}
          {actions.hint !== 'subtitle' && <Text style={s.preview}>{spec[actions.hint]}</Text>}
        </View>
      </DialogFrame>}
      <View style={s.body}>
        <View style={s.icon}>
          <Ionicons name={icon} size={24} color={colors.accent} />
        </View>
        <Text accessibilityRole="header" testID="chat-starter-title" numberOfLines={2}
          style={s.title}>{spec.title}</Text>
        <Text testID="chat-starter-hint" accessibilityLiveRegion="polite" style={s.hint}>
          {actions.hint === 'editing' ? t('setup.chatDraft') : spec[actions.hint]}
        </Text>
        {actions.examples && <View style={s.panel}>
          {spec.examples.map(({ id, label, text }) => (
            <Pressable key={id} testID={`chat-starter-example-${id}`} accessibilityRole="button"
              accessibilityLabel={label + ' · ' + text} accessibilityHint={spec.subtitle} onPress={() => onExample(text)}
              onHoverIn={() => setHighlight(id)} onHoverOut={() => setHighlight('')}
              onFocus={() => setHighlight(id)} onBlur={() => setHighlight('')}
              style={({ pressed }) => [s.row, (pressed || highlight === id) && { backgroundColor: colors.tonalBg, borderColor: colors.accent },
                pressed && { transform: [{ scale: 0.985 }] }]}>
              <Ionicons name={id === 'plan' ? 'list-outline' : 'create-outline'} size={20} color={colors.accent} />
              <View style={{ flex: 1, gap: 3 }}>
                <Text style={s.label}>{label}</Text>
                <Text style={s.preview}>{text}</Text>
              </View>
              <Ionicons name="arrow-down-outline" size={17} color={highlight === id ? colors.accent : colors.textSecondary} />
            </Pressable>
          ))}
        </View>}
        {actions.check && <Pressable testID="chat-starter-readonly-send" accessibilityRole="button"
          accessibilityLabel={spec.ctaLabel} accessibilityHint={t('setup.chatCheck')} onPress={onSendStarter}
          style={({ pressed }) => [s.check, pressed && { opacity: 0.65 }]}>
          <View style={s.action}>
            <Ionicons name="shield-checkmark-outline" size={16} color={colors.accent} />
            <Text style={[s.label, { color: colors.accent }]}>{spec.ctaLabel}</Text>
          </View>
          <Text testID="chat-starter-task-preview" style={[s.hint, s.preview]}>{t('setup.chatCheck')}</Text>
        </Pressable>}
      </View>
    </ScrollView>
  );
}

const makeStyles = (colors = appColors) => StyleSheet.create({
  container: { flexGrow: 1, paddingHorizontal: 16, paddingTop: 52, paddingBottom: 38, alignItems: 'center', justifyContent: 'center' },
  help: { position: 'absolute', top: 6, right: 6, width: 44, height: 44, borderRadius: radius.pill, alignItems: 'center', justifyContent: 'center' },
  body: { width: '100%', maxWidth: 444, gap: 8, alignItems: 'center' },
  icon: { backgroundColor: colors.tonalBg, width: 46, height: 46, borderRadius: radius.pill, alignItems: 'center', justifyContent: 'center', marginBottom: 4 },
  title: { color: colors.text, fontSize: 21, lineHeight: 28, fontWeight: '600', textAlign: 'center' },
  hint: { color: colors.textSecondary, fontSize: 14, lineHeight: 21, textAlign: 'center', maxWidth: 360 },
  panel: { width: '100%', marginTop: 12, gap: 10 },
  row: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingHorizontal: 15, paddingVertical: 13,
    backgroundColor: colors.card, borderColor: colors.border, borderWidth: 1, borderRadius: radius.bubble, borderBottomRightRadius: radius.mark },
  label: { color: colors.text, fontSize: 15, lineHeight: 21, fontWeight: '600', flexShrink: 1 },
  preview: { color: colors.textSecondary, fontSize: 13, lineHeight: 19 },
  check: { alignItems: 'center', paddingVertical: 12, gap: 5, maxWidth: '100%' },
  action: { flexDirection: 'row', alignItems: 'center', gap: 6 },
});
