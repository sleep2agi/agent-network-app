// #6242 — 空会话首次对话引导卡片（苹果极简视觉，明暗主题与 390px 移动端自适应）。
// 为任意空目录新手提供「一键发送只读验证短任务」入口，不修改任何文件、约 10 秒拿首条有效回复。
import { useEffect, useState } from 'react';
import { ActivityIndicator, Pressable, ScrollView, StyleSheet, View } from 'react-native';
import { Text } from './ui-text';
import { Ionicons } from './icons';
import { useTranslation } from './i18n-react';
import { starterTaskForLanguage } from './first-chat-starter';
import { colors, onThemeChange, radius, spacing, type as typeScale, weight } from './theme';

export interface ChatStarterEmptyStateProps {
  alias: string;
  sending: boolean;
  onSendStarter: () => void;
}

export function ChatStarterEmptyState({
  alias,
  sending,
  onSendStarter,
}: ChatStarterEmptyStateProps) {
  const { language } = useTranslation();
  const [, setThemeTick] = useState(0);
  useEffect(() => onThemeChange(() => setThemeTick(v => v + 1)), []);

  const spec = starterTaskForLanguage(language, alias);

  return (
    <ScrollView
      style={styles.scroll}
      contentContainerStyle={styles.scrollContent}
      keyboardShouldPersistTaps="handled"
      testID="chat-starter-empty"
    >
      <View
        style={[
          styles.card,
          { backgroundColor: colors.card, borderColor: colors.border },
        ]}
      >
        <View style={[styles.iconWrap, { backgroundColor: colors.tonalBg }]}>
          <Ionicons name="sparkles-outline" size={20} color={colors.accent} />
        </View>

        <Text style={[styles.title, { color: colors.text }]} testID="chat-starter-title">
          {spec.title}
        </Text>
        <Text style={[styles.subtitle, { color: colors.textSecondary }]}>
          {spec.subtitle}
        </Text>

        <View
          style={[
            styles.taskBox,
            { backgroundColor: colors.subtleFill, borderColor: colors.border },
          ]}
          testID="chat-starter-task-preview"
        >
          <View style={[styles.badgePill, { backgroundColor: colors.tonalBg }]}>
            <Ionicons name="shield-checkmark-outline" size={13} color={colors.accent} />
            <Text style={[styles.badgeText, { color: colors.accent }]} numberOfLines={1}>
              {spec.badge}
            </Text>
          </View>
          <Text style={[styles.taskTitle, { color: colors.text }]}>
            {spec.taskPreviewTitle}
          </Text>
          <Text style={[styles.taskBody, { color: colors.textSecondary }]}>
            {spec.taskPreviewBody}
          </Text>
        </View>

        <Pressable
          testID="chat-starter-readonly-send"
          accessibilityRole="button"
          accessibilityLabel={spec.ctaLabel}
          disabled={sending}
          onPress={onSendStarter}
          style={({ pressed, hovered, focused }: any) => [
            styles.ctaBtn,
            {
              backgroundColor: colors.accent,
              borderColor: focused ? colors.text : 'transparent',
            },
            sending && styles.ctaBtnDisabled,
            hovered && !sending && { opacity: 0.92 },
            pressed && !sending && { opacity: 0.78 },
          ]}
        >
          {sending ? (
            <ActivityIndicator size="small" color={colors.onAccent} />
          ) : (
            <Ionicons name="paper-plane-outline" size={16} color={colors.onAccent} />
          )}
          <Text style={[styles.ctaText, { color: colors.onAccent }]}>
            {spec.ctaLabel}
          </Text>
        </Pressable>

        <Text style={[styles.footnote, { color: colors.textMuted }]}>
          {spec.footnote}
        </Text>
      </View>
    </ScrollView>
  );
}

const makeStyles = () => StyleSheet.create({
  scroll: {
    flex: 1,
  },
  scrollContent: {
    flexGrow: 1,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: spacing.lg,
    paddingVertical: spacing.xl,
  },
  card: {
    width: '100%',
    maxWidth: 420,
    borderRadius: radius.surface,
    borderWidth: StyleSheet.hairlineWidth,
    paddingHorizontal: spacing.lg,
    paddingVertical: spacing.xl,
    alignItems: 'center',
    gap: spacing.sm,
  },
  iconWrap: {
    width: 42,
    height: 42,
    borderRadius: radius.pill,
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: spacing.xs,
  },
  title: {
    fontSize: typeScale.body,
    fontWeight: weight.strong,
    textAlign: 'center',
  },
  subtitle: {
    fontSize: typeScale.small,
    lineHeight: 19,
    textAlign: 'center',
  },
  taskBox: {
    width: '100%',
    borderRadius: radius.item,
    borderWidth: StyleSheet.hairlineWidth,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.sm + 2,
    gap: spacing.xs,
    marginTop: spacing.xs,
  },
  badgePill: {
    alignSelf: 'flex-start',
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    paddingHorizontal: spacing.sm,
    paddingVertical: 3,
    borderRadius: radius.pill,
    maxWidth: '100%',
  },
  badgeText: {
    fontSize: typeScale.caption,
    fontWeight: weight.medium,
    flexShrink: 1,
  },
  taskTitle: {
    fontSize: typeScale.small,
    fontWeight: weight.strong,
    marginTop: 2,
  },
  taskBody: {
    fontSize: typeScale.caption,
    lineHeight: 18,
  },
  ctaBtn: {
    width: '100%',
    minHeight: 44,
    marginTop: spacing.sm,
    paddingHorizontal: spacing.lg,
    paddingVertical: spacing.sm + 2,
    borderRadius: radius.control,
    borderWidth: 1.5,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: spacing.xs + 2,
  },
  ctaBtnDisabled: {
    opacity: 0.55,
  },
  ctaText: {
    fontSize: typeScale.small,
    fontWeight: weight.strong,
  },
  footnote: {
    fontSize: typeScale.caption,
    textAlign: 'center',
    marginTop: spacing.xs,
  },
});

let styles = makeStyles();
onThemeChange(() => { styles = makeStyles(); });
