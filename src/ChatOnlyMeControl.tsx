/**
 * #6143 / #6149 — 聊天顶栏「只看与我相关（Only Me）」极简切换开关与防误解空态组件。
 *
 * 形态：
 *   - dismissOnly（手机）：从聊天信息开启，仅筛选时显示「只看我 ×」。
 *   - iconOnly（窄桌面）：44×44 热区，关＝线框人像（person-outline），
 *     开＝实心带勾人像（person + checkmark 角标）+ tonalBg（绝不仅靠颜色区分）。
 *   - 默认/compact（桌面宽屏）：保留图标 + 文本胶囊，开启态同样带勾 + tonalBg + 加粗。
 * 桌面读屏报开关状态，手机已启用时读作「显示全部消息」。
 */
import { useEffect, useState } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';
import { Text } from './ui-text';
import { Ionicons } from './icons';
import { colors, onThemeChange, radius, spacing, type as typeScale, weight } from './theme';
import { ds } from './ui-scale';
import { useTranslation } from './i18n-react';
import './i18n-chat-only-me';

function OnlyMeIcon({ enabled, large }: { enabled: boolean; large: boolean }) {
  if (!enabled) {
    return (
      <Ionicons
        name="person-outline"
        size={large ? 20 : 13}
        color={colors.textSecondary}
        testID="chat-only-me-icon-off"
      />
    );
  }
  return (
    <View
      style={large ? styles.checkedIconWrapLg : styles.checkedIconWrapSm}
      testID="chat-only-me-icon-on"
    >
      <Ionicons name="person" size={large ? 18 : 13} color={colors.accent} />
      <View
        style={[
          large ? styles.checkBadgeLg : styles.checkBadgeSm,
          { backgroundColor: colors.accent, borderColor: colors.tonalBg },
        ]}
        testID="chat-only-me-check-badge"
      >
        <Ionicons name="checkmark" size={large ? 8 : 7} color={colors.onAccent} />
      </View>
    </View>
  );
}

export function ChatOnlyMeToggle({
  enabled,
  compact = false,
  iconOnly = false,
  dismissOnly = false,
  onToggle,
}: {
  enabled: boolean;
  compact?: boolean;
  iconOnly?: boolean;
  dismissOnly?: boolean;
  onToggle: () => void;
}) {
  const { t } = useTranslation();
  const [, setThemeTick] = useState(0);
  useEffect(() => onThemeChange(() => setThemeTick(v => v + 1)), []);

  const label = t(compact ? 'chat.onlyMe.short' : 'chat.onlyMe.label');
  const a11yLabel = t(enabled ? 'chat.onlyMe.a11yOn' : 'chat.onlyMe.a11yOff');
  const hint = t(enabled ? 'chat.onlyMe.hintOn' : 'chat.onlyMe.hintOff');

  if (dismissOnly) {
    return (
      <Pressable onPress={onToggle} testID="chat-only-me-toggle" accessibilityRole="button"
        accessibilityLabel={t('chat.onlyMe.showAll')} accessibilityHint={hint}
        style={({ pressed }) => [styles.clearFilter, pressed && { opacity: 0.72 }]}>
        <View style={styles.filterLabel}>
          <Text dense numberOfLines={1} style={{ color: colors.accent, fontSize: 12, fontWeight: weight.medium }}>
            {t('chat.onlyMe.short')}
          </Text>
          <Ionicons name="close" size={14} color={colors.accent} />
        </View>
      </Pressable>
    );
  }

  if (iconOnly) {
    return (
      <Pressable
        testID="chat-only-me-toggle"
        accessibilityRole="switch"
        accessibilityState={{ checked: enabled }} aria-checked={enabled}
        accessibilityLabel={a11yLabel}
        accessibilityHint={hint}
        onPress={onToggle}
        style={({ pressed, hovered, focused }: any) => [
          styles.iconBtn,
          {
            borderColor: focused ? colors.accent : 'transparent',
            backgroundColor: !enabled && hovered ? colors.rowHover : 'transparent',
          },
          pressed && { opacity: 0.72 },
        ]}
      >
        <View
          style={[
            styles.iconPlate,
            enabled && { backgroundColor: colors.tonalBg },
          ]}
          testID={enabled ? 'chat-only-me-plate-on' : 'chat-only-me-plate-off'}
        >
          <OnlyMeIcon enabled={enabled} large />
        </View>
      </Pressable>
    );
  }

  return (
    <Pressable
      testID="chat-only-me-toggle"
      accessibilityRole="switch"
      accessibilityState={{ checked: enabled }} aria-checked={enabled}
      accessibilityLabel={a11yLabel}
      accessibilityHint={hint}
      onPress={onToggle}
      hitSlop={6}
      style={({ pressed, hovered, focused }: any) => [
        styles.toggle,
        compact && styles.toggleCompact,
        {
          backgroundColor: enabled ? colors.tonalBg : (hovered ? colors.subtleFill : 'transparent'),
          borderColor: focused || enabled ? colors.accent : colors.border,
        },
        focused && { borderWidth: 1.5 },
        pressed && { opacity: 0.72 },
      ]}
    >
      <OnlyMeIcon enabled={enabled} large={false} />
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
          style={({ pressed, hovered, focused }: any) => [
            styles.showAllBtn,
            { backgroundColor: colors.tonalBg, borderColor: focused ? colors.accent : 'transparent' },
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
  clearFilter: { minHeight: 44, minWidth: 44, justifyContent: 'center' },
  filterLabel: {
    flexDirection: 'row', alignItems: 'center', gap: 3, paddingHorizontal: 8, minHeight: 28,
    backgroundColor: colors.tonalBg, borderRadius: radius.pill,
  },
  iconBtn: {
    width: Math.max(44, ds(44)),
    height: Math.max(44, ds(44)),
    borderRadius: radius.item,
    borderWidth: 1.5,
    alignItems: 'center',
    justifyContent: 'center',
    flexShrink: 0,
  },
  iconPlate: {
    width: Math.max(36, ds(36)),
    height: Math.max(36, ds(36)),
    borderRadius: radius.item,
    alignItems: 'center',
    justifyContent: 'center',
  },
  checkedIconWrapLg: {
    width: 22,
    height: 22,
    alignItems: 'center',
    justifyContent: 'center',
  },
  checkedIconWrapSm: {
    width: 16,
    height: 15,
    alignItems: 'center',
    justifyContent: 'center',
  },
  checkBadgeLg: {
    position: 'absolute',
    right: -1,
    bottom: -1,
    width: 12,
    height: 12,
    borderRadius: radius.pill,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  checkBadgeSm: {
    position: 'absolute',
    right: -2,
    bottom: -1,
    width: 10,
    height: 10,
    borderRadius: radius.pill,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  toggle: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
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
    borderWidth: 1.5,
  },
  showAllText: {
    fontSize: typeScale.small,
    fontWeight: weight.strong,
  },
});

let styles = makeStyles();
onThemeChange(() => { styles = makeStyles(); });
