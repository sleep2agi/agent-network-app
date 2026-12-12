/**
 * #6143 — 聊天顶栏「只看与我相关（Only Me）」极简切换开关与防误解空态组件。
 */
import { useEffect, useState } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';
import { Text } from './ui-text';
import { Ionicons } from './icons';
import { colors, onThemeChange, radius, spacing, type as typeScale, weight } from './theme';
import { useTranslation } from './i18n-react';
import './i18n-chat-only-me';

export function ChatOnlyMeToggle({
  enabled,
  compact = false,
  onToggle,
}: {
  enabled: boolean;
  compact?: boolean;
  onToggle: () => void;
}) {
  const { t } = useTranslation();
  const [, setThemeTick] = useState(0);
  useEffect(() => onThemeChange(() => setThemeTick(v => v + 1)), []);

  const label = t(compact ? 'chat.onlyMe.short' : 'chat.onlyMe.label');
  const hint = t(enabled ? 'chat.onlyMe.hintOn' : 'chat.onlyMe.hintOff');

  return (
    <Pressable
      testID="chat-only-me-toggle"
      accessibilityRole="switch"
      accessibilityState={{ checked: enabled }}
      accessibilityLabel={t('chat.onlyMe.label')}
      accessibilityHint={hint}
      onPress={onToggle}
      hitSlop={6}
      style={({ pressed, hovered }: any) => [
        styles.toggle,
        compact && styles.toggleCompact,
        {
          backgroundColor: enabled ? colors.tonalBg : (hovered ? colors.subtleFill : 'transparent'),
          borderColor: enabled ? colors.accent : colors.border,
        },
        pressed && { opacity: 0.72 },
      ]}
    >
      <Ionicons
        name={enabled ? 'person' : 'person-outline'}
        size={13}
        color={enabled ? colors.accent : colors.textSecondary}
      />
      <Text
        numberOfLines={1}
        style={[
          styles.toggleText,
          { color: enabled ? colors.accent : colors.textSecondary },
          enabled && { fontWeight: weight.strong },
        ]}
      >
        {label}
      </Text>
    </Pressable>
  );
}

export function ChatOnlyMeEmptyState({
  hiddenCount,
  onShowAll,
}: {
  hiddenCount: number;
  onShowAll: () => void;
}) {
  const { t } = useTranslation();
  const [, setThemeTick] = useState(0);
  useEffect(() => onThemeChange(() => setThemeTick(v => v + 1)), []);

  return (
    <View style={styles.emptyWrap} testID="chat-only-me-empty">
      <View style={[styles.emptyCard, { backgroundColor: colors.card, borderColor: colors.border }]}>
        <View style={[styles.emptyIconWrap, { backgroundColor: colors.subtleFill }]}>
          <Ionicons name="funnel-outline" size={20} color={colors.textMuted} />
        </View>
        <Text style={[styles.emptyTitle, { color: colors.text }]}>
          {t('chat.onlyMe.emptyTitle')}
        </Text>
        <Text style={[styles.emptyBody, { color: colors.textMuted }]}>
          {t('chat.onlyMe.emptyBody', { count: hiddenCount })}
        </Text>
        <Pressable
          testID="chat-only-me-show-all"
          accessibilityRole="button"
          onPress={onShowAll}
          style={({ pressed, hovered }: any) => [
            styles.showAllBtn,
            { backgroundColor: colors.tonalBg },
            hovered && { opacity: 0.9 },
            pressed && { opacity: 0.72 },
          ]}
        >
          <Text style={[styles.showAllText, { color: colors.accent }]}>
            {t('chat.onlyMe.showAll')}
          </Text>
        </Pressable>
      </View>
    </View>
  );
}

const makeStyles = () => StyleSheet.create({
  toggle: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: spacing.sm,
    paddingVertical: 4,
    borderRadius: radius.pill,
    borderWidth: StyleSheet.hairlineWidth,
    flexShrink: 0,
  },
  toggleCompact: {
    paddingHorizontal: 7,
    paddingVertical: 3,
  },
  toggleText: {
    fontSize: typeScale.caption,
    fontWeight: weight.medium,
  },
  emptyWrap: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    padding: spacing.xl,
  },
  emptyCard: {
    width: '100%',
    maxWidth: 360,
    borderRadius: radius.surface,
    borderWidth: StyleSheet.hairlineWidth,
    padding: spacing.xl,
    alignItems: 'center',
    gap: spacing.sm,
  },
  emptyIconWrap: {
    width: 40,
    height: 40,
    borderRadius: radius.pill,
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: spacing.xs,
  },
  emptyTitle: {
    fontSize: typeScale.body,
    fontWeight: weight.strong,
    textAlign: 'center',
  },
  emptyBody: {
    fontSize: typeScale.small,
    lineHeight: 19,
    textAlign: 'center',
  },
  showAllBtn: {
    marginTop: spacing.sm,
    paddingHorizontal: spacing.lg,
    paddingVertical: spacing.sm,
    borderRadius: radius.control,
  },
  showAllText: {
    fontSize: typeScale.small,
    fontWeight: weight.strong,
  },
});

let styles = makeStyles();
onThemeChange(() => { styles = makeStyles(); });
