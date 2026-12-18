import { useMemo, useSyncExternalStore } from 'react';
import { composerDrafts } from './composer-drafts';
import { Pressable, ScrollView, StyleSheet, View } from 'react-native';
import { Text } from './ui-text';
import { Ionicons } from './icons';
import { useTranslation } from './i18n-react';
import { starterActions, starterTaskForLanguage, type StarterAccess } from './first-chat-starter';
import { colors, radius } from './theme';

interface ChatStarterEmptyStateProps {
  alias: string;
  status: string;
  composing: boolean;
  access: StarterAccess;
  onExample: (text: string) => void;
  onSendStarter: () => void;
}

export function ChatStarterEmptyState({ alias, status, composing, access, onExample, onSendStarter }: ChatStarterEmptyStateProps) {
  const { language } = useTranslation();
  const s = useMemo(makeStyles, []);
  const spec = starterTaskForLanguage(language, alias);
  const hydrated = useSyncExternalStore(composerDrafts.subscribe, composerDrafts.isHydrated, composerDrafts.isHydrated);
  const actions = starterActions(status, composing, access);
  if (!hydrated) return <View style={{ flex: 1 }} />;
  const icon = actions.hint === 'offline' ? 'cloud-offline-outline'
    : actions.hint === 'busy' ? 'time-outline' : 'chatbubble-ellipses-outline';
  return (
    <ScrollView style={{ flex: 1 }} contentContainerStyle={s.container}
      keyboardShouldPersistTaps="handled" testID="chat-starter-empty">
      <View style={s.body}>
        <View style={s.icon}>
          <Ionicons name={icon} size={24} color={colors.accent} />
        </View>
        <Text accessibilityRole="header" testID="chat-starter-title" numberOfLines={2}
          style={s.title}>{spec.title}</Text>
        <Text testID="chat-starter-hint" style={s.hint}>{spec[actions.hint]}</Text>
        {actions.examples && <View style={s.panel}>
          {spec.examples.map(({ id, label, text }, index) => (
            <Pressable key={id} testID={`chat-starter-example-${id}`} accessibilityRole="button"
              accessibilityLabel={label + ' · ' + text} accessibilityHint={spec.subtitle} onPress={() => onExample(text)}
              style={({ pressed }) => [s.row, index > 0 && { borderTopWidth: StyleSheet.hairlineWidth, borderColor: colors.border },
                pressed && { backgroundColor: colors.tonalBg }]}>
              <Ionicons name={id === 'plan' ? 'list-outline' : 'create-outline'} size={20} color={colors.accent} />
              <View style={{ flex: 1, gap: 3 }}>
                <Text style={s.label}>{label}</Text>
                <Text style={s.preview}>{text}</Text>
              </View>
              <Ionicons name="chevron-forward" size={15} color={colors.textMuted} />
            </Pressable>
          ))}
        </View>}
        {actions.check && <Pressable testID="chat-starter-readonly-send" accessibilityRole="button"
          accessibilityLabel={spec.ctaLabel} accessibilityHint={spec.preview} onPress={onSendStarter}
          style={({ pressed }) => [s.check, pressed && { opacity: 0.65 }]}>
          <View style={s.action}>
            <Ionicons name="shield-checkmark-outline" size={16} color={colors.accent} />
            <Text style={[s.label, { color: colors.accent }]}>{spec.ctaLabel}</Text>
          </View>
          <Text testID="chat-starter-task-preview" style={[s.hint, s.preview]}>{spec.preview}</Text>
        </Pressable>}
      </View>
    </ScrollView>
  );
}

const makeStyles = () => StyleSheet.create({
  container: { flexGrow: 1, paddingHorizontal: 16, paddingVertical: 20, alignItems: 'center', justifyContent: 'center' },
  body: { width: '100%', maxWidth: 444, gap: 8, alignItems: 'center' },
  icon: { backgroundColor: colors.tonalBg, width: 46, height: 46, borderRadius: radius.pill, alignItems: 'center', justifyContent: 'center', marginBottom: 4 },
  title: { color: colors.text, fontSize: 21, lineHeight: 28, fontWeight: '600', textAlign: 'center' },
  hint: { color: colors.textSecondary, fontSize: 14, lineHeight: 21, textAlign: 'center', maxWidth: 360 },
  panel: { backgroundColor: colors.card, borderColor: colors.border, width: '100%', marginTop: 12, borderWidth: 1, borderRadius: radius.surface, overflow: 'hidden' },
  row: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingHorizontal: 15, paddingVertical: 13 },
  label: { color: colors.text, fontSize: 15, lineHeight: 21, fontWeight: '600', flexShrink: 1 },
  preview: { color: colors.textSecondary, fontSize: 13, lineHeight: 19 },
  check: { alignItems: 'center', paddingVertical: 10, gap: 4 },
  action: { flexDirection: 'row', alignItems: 'center', gap: 6 },
});
