// #6022 — Antigravity (`agy`) 周额度与 5 小时剩余额度可视化卡片 + 轻量角标。
//
// 设计原则：
//   - 克制、低噪音、明暗主题自动适配（走 theme.ts 语义色 token）。
//   - 仅当存在有效 `agy_quota` 快照时渲染；老节点 / 非 agy 节点静默返回 null，不占位不闪烁。
//   - 低额度预警色：<= 5% 红（colors.failed）、<= 20% 琥珀（colors.blocked）、正常绿（colors.running）。
import { useEffect, useState } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';
import { Text } from './ui-text';
import { Ionicons } from './icons';
import { colors, onThemeChange, radius, spacing, type as typeScale, weight } from './theme';
import { useTranslation } from './i18n-react';
import './i18n-chat';
import { fullTextTitleRef } from './full-text-title';
import {
  agyQuotaTone,
  formatAgyQuotaBadge,
  formatAgyQuotaObservedAge,
  formatAgyQuotaReset,
  orderAgyQuotaGroups,
  parseAgyQuotaSnapshot,
  type AgyQuotaBucket,
  type AgyQuotaSnapshot,
  type AgyQuotaTone,
} from './agy-quota-model';

function toneColor(tone: AgyQuotaTone): string {
  if (tone === 'critical') return colors.failed;
  if (tone === 'warning') return colors.blocked;
  return colors.running;
}

function BucketRow({
  bucket,
  language,
  testIDPrefix,
}: {
  bucket: AgyQuotaBucket;
  language: 'zh' | 'en';
  testIDPrefix: string;
}) {
  const { t } = useTranslation();
  const pct = Math.round(bucket.remaining_pct);
  const tone = agyQuotaTone(pct);
  const barColor = toneColor(tone);
  const reset = formatAgyQuotaReset(bucket.reset_at, Date.now(), language);
  const resetLine = reset.started
    ? (reset.isDue ? reset.text : t('agy.quota.resetsAt', { time: reset.text }))
    : t('agy.quota.notStarted');
  const pctColor = tone === 'healthy' ? colors.text : barColor;

  return (
    <View style={styles.bucketRow} testID={`${testIDPrefix}-${bucket.window}`}>
      <View style={styles.bucketHeader}>
        <Text style={[styles.bucketLabel, { color: colors.textSecondary }]} numberOfLines={1}>
          {t(bucket.window === 'weekly' ? 'agy.quota.window.weekly' : 'agy.quota.window.5h')}
        </Text>
        <Text
          style={[styles.bucketPct, { color: pctColor }]}
          numberOfLines={1}
          testID={`${testIDPrefix}-${bucket.window}-pct`}
        >
          {`${pct}%`}
        </Text>
      </View>
      <View style={[styles.track, { backgroundColor: colors.subtleFill }]}>
        <View
          style={[
            styles.fill,
            {
              width: `${pct}%`,
              backgroundColor: barColor,
            },
          ]}
        />
      </View>
      <Text
        style={[styles.resetText, { color: colors.textMuted }]}
        numberOfLines={1}
        testID={`${testIDPrefix}-${bucket.window}-reset`}
      >
        {resetLine}
      </Text>
    </View>
  );
}

export default function AgyQuotaCard({
  quota,
  variant = 'card',
  onOpenLogin,
  testID = 'agy-quota-card',
}: {
  quota: AgyQuotaSnapshot | null | undefined;
  /** 'card' for NodeDetailScreen; 'panel' for ChatInfoPanel grouped surface. */
  variant?: 'card' | 'panel';
  /** Optional sign-in trigger rendered when `status === 'needs_login'`. */
  onOpenLogin?: () => void;
  testID?: string;
}) {
  const { t, language } = useTranslation();
  const [, setThemeTick] = useState(0);
  useEffect(() => onThemeChange(() => setThemeTick(v => v + 1)), []);

  const parsed = parseAgyQuotaSnapshot(quota);
  if (!parsed) return null;

  const observedAge = formatAgyQuotaObservedAge(parsed.observed_at, Date.now(), language);
  const orderedGroups = parsed.status === 'ok'
    ? orderAgyQuotaGroups(parsed.groups, parsed.active_group)
    : [];

  // Fallback synthetic buckets if Hub reported top-level percentages without detailed groups.
  const fallbackBuckets: AgyQuotaBucket[] = [];
  if (parsed.status === 'ok' && !orderedGroups.length) {
    if (parsed.weekly_remaining_pct !== null) {
      fallbackBuckets.push({
        id: 'weekly',
        window: 'weekly',
        remaining_pct: parsed.weekly_remaining_pct,
        remaining_fraction: parsed.weekly_remaining_pct / 100,
        reset_at: parsed.weekly_reset_at,
      });
    }
    if (parsed.five_hour_remaining_pct !== null) {
      fallbackBuckets.push({
        id: '5h',
        window: '5h',
        remaining_pct: parsed.five_hour_remaining_pct,
        remaining_fraction: parsed.five_hour_remaining_pct / 100,
        reset_at: parsed.five_hour_reset_at,
      });
    }
  }

  return (
    <View
      testID={testID}
      style={[
        styles.card,
        variant === 'panel' ? styles.cardPanel : styles.cardStandalone,
        {
          backgroundColor: colors.card,
          borderColor: colors.border,
        },
      ]}
    >
      <View style={styles.header}>
        <View style={styles.headerLeft}>
          <Ionicons name="speedometer-outline" size={15} color={colors.accent} />
          <Text style={[styles.title, { color: colors.text }]} numberOfLines={1}>
            {t('agy.quota.title')}
          </Text>
        </View>
        {observedAge ? (
          <Text style={[styles.observed, { color: colors.textMuted }]} numberOfLines={1} testID={`${testID}-observed`}>
            {observedAge}
          </Text>
        ) : null}
      </View>

      {parsed.status === 'needs_login' ? (
        <View style={styles.noticeWrap} testID={`${testID}-needs-login`}>
          <View style={styles.noticeRow}>
            <Ionicons name="log-in-outline" size={16} color={colors.blocked} style={styles.noticeIcon} />
            <Text style={[styles.noticeText, { color: colors.textSecondary }]}>
              {t('agy.quota.needsLogin')}
            </Text>
          </View>
          {onOpenLogin ? (
            <Pressable
              testID={`${testID}-login-btn`}
              accessibilityRole="button"
              onPress={onOpenLogin}
              style={({ pressed }) => [
                styles.actionBtn,
                {
                  borderColor: colors.blocked + '66',
                  backgroundColor: pressed ? colors.blocked + '24' : colors.blocked + '14',
                },
              ]}
            >
              <Text style={[styles.actionBtnText, { color: colors.blocked }]}>
                {t('agy.quota.openLogin')}
              </Text>
            </Pressable>
          ) : null}
        </View>
      ) : null}

      {parsed.status === 'unavailable' ? (
        <View style={styles.noticeRow} testID={`${testID}-unavailable`}>
          <Ionicons name="cloud-offline-outline" size={16} color={colors.textMuted} style={styles.noticeIcon} />
          <Text style={[styles.noticeText, { color: colors.textMuted }]}>
            {t('agy.quota.unavailable')}
          </Text>
        </View>
      ) : null}

      {parsed.status === 'ok' ? (
        orderedGroups.length > 0 ? (
          <View style={styles.groupsWrap} testID={`${testID}-groups`}>
            {orderedGroups.map((group, idx) => {
              const isActive = parsed.active_group !== null && group.name === parsed.active_group;
              return (
                <View
                  key={group.name}
                  style={[
                    styles.groupBlock,
                    idx > 0 && { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colors.border, paddingTop: spacing.md },
                  ]}
                  testID={`${testID}-group-${idx}`}
                >
                  <View style={styles.groupHeader}>
                    <Text style={[styles.groupName, { color: colors.text }]} numberOfLines={1}>
                      {group.name}
                    </Text>
                    {isActive ? (
                      <View style={[styles.activeTag, { backgroundColor: colors.tonalBg }]} testID={`${testID}-active-tag`}>
                        <Text style={[styles.activeTagText, { color: colors.accent }]} numberOfLines={1}>
                          {t('agy.quota.activeGroup')}
                        </Text>
                      </View>
                    ) : null}
                  </View>
                  <View style={styles.bucketsWrap}>
                    {group.buckets.map(bucket => (
                      <BucketRow
                        key={bucket.id}
                        bucket={bucket}
                        language={language}
                        testIDPrefix={`${testID}-g${idx}`}
                      />
                    ))}
                  </View>
                </View>
              );
            })}
          </View>
        ) : fallbackBuckets.length > 0 ? (
          <View style={styles.bucketsWrap} testID={`${testID}-fallback`}>
            {fallbackBuckets.map(bucket => (
              <BucketRow
                key={bucket.id}
                bucket={bucket}
                language={language}
                testIDPrefix={`${testID}-fb`}
              />
            ))}
          </View>
        ) : (
          <Text style={[styles.noticeText, { color: colors.textMuted }]} testID={`${testID}-empty`}>
            {t('agy.quota.emptyBuckets')}
          </Text>
        )
      ) : null}
    </View>
  );
}

/**
 * Compact weekly quota pill for Chat header & Agents list rows.
 * Renders ONLY when `status === 'ok'` and `weekly_remaining_pct !== null`.
 */
export function AgyQuotaBadge({
  quota,
  compact = false,
  size = 'sm',
  testID,
}: {
  quota: AgyQuotaSnapshot | null | undefined;
  compact?: boolean;
  size?: 'sm' | 'xs';
  testID?: string;
}) {
  const { language } = useTranslation();
  const [, setThemeTick] = useState(0);
  useEffect(() => onThemeChange(() => setThemeTick(v => v + 1)), []);

  const badge = formatAgyQuotaBadge(quota, { compact, lang: language });
  if (!badge) return null;

  const dotColor = toneColor(badge.tone);
  const bg = badge.tone === 'healthy' ? colors.subtleFill : `${dotColor}18`;
  const border = badge.tone === 'healthy' ? colors.border : `${dotColor}55`;
  const textColor = badge.tone === 'healthy' ? colors.textSecondary : dotColor;

  return (
    <View
      testID={testID}
      accessibilityLabel={badge.tooltip}
      ref={fullTextTitleRef(badge.tooltip) as any}
      style={[
        styles.pill,
        size === 'xs' && styles.pillXs,
        { backgroundColor: bg, borderColor: border },
      ]}
    >
      <View style={[styles.pillDot, { backgroundColor: dotColor }]} />
      <Text
        dense
        selectable={false}
        numberOfLines={1}
        ref={fullTextTitleRef(badge.tooltip) as any}
        style={[
          styles.pillText,
          size === 'xs' && styles.pillTextXs,
          { color: textColor },
        ]}
      >
        {badge.text}
      </Text>
    </View>
  );
}

const makeStyles = () => StyleSheet.create({
  card: {
    borderRadius: radius.md,
    borderWidth: StyleSheet.hairlineWidth,
    padding: spacing.md,
    gap: spacing.md,
  },
  cardStandalone: {
    marginTop: spacing.md,
  },
  cardPanel: {
    marginBottom: spacing.md,
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: spacing.sm,
  },
  headerLeft: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    flexShrink: 1,
    minWidth: 0,
  },
  title: {
    fontSize: typeScale.small,
    fontWeight: weight.strong,
    flexShrink: 1,
  },
  observed: {
    fontSize: typeScale.caption,
    flexShrink: 0,
  },
  groupsWrap: {
    gap: spacing.md,
  },
  groupBlock: {
    gap: spacing.sm,
  },
  groupHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: spacing.xs,
  },
  groupName: {
    fontSize: typeScale.small,
    fontWeight: weight.strong,
    flexShrink: 1,
    minWidth: 0,
  },
  activeTag: {
    paddingHorizontal: 6,
    paddingVertical: 1.5,
    borderRadius: radius.sm,
    flexShrink: 0,
  },
  activeTagText: {
    fontSize: 10.5,
    fontWeight: weight.strong,
  },
  bucketsWrap: {
    gap: spacing.sm,
  },
  bucketRow: {
    gap: 4,
  },
  bucketHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: spacing.sm,
  },
  bucketLabel: {
    fontSize: typeScale.caption,
    flexShrink: 1,
  },
  bucketPct: {
    fontSize: typeScale.small,
    fontWeight: weight.strong,
    fontVariant: ['tabular-nums'],
    flexShrink: 0,
  },
  track: {
    height: 6,
    borderRadius: radius.pill,
    overflow: 'hidden',
  },
  fill: {
    height: '100%',
    borderRadius: radius.pill,
  },
  resetText: {
    fontSize: 11,
  },
  noticeWrap: {
    gap: spacing.sm,
  },
  noticeRow: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 6,
  },
  noticeIcon: {
    marginTop: 1,
    flexShrink: 0,
  },
  noticeText: {
    fontSize: typeScale.small,
    lineHeight: 18,
    flex: 1,
  },
  actionBtn: {
    alignSelf: 'flex-start',
    paddingHorizontal: spacing.md,
    paddingVertical: 6,
    borderRadius: radius.sm,
    borderWidth: StyleSheet.hairlineWidth,
  },
  actionBtnText: {
    fontSize: typeScale.small,
    fontWeight: weight.strong,
  },
  pill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: 6,
    paddingVertical: 1.5,
    borderRadius: radius.pill,
    borderWidth: StyleSheet.hairlineWidth,
    flexShrink: 0,
  },
  pillXs: {
    paddingHorizontal: 5,
    paddingVertical: 1,
    gap: 3,
  },
  pillDot: {
    width: 5,
    height: 5,
    borderRadius: radius.pill,
    flexShrink: 0,
  },
  pillText: {
    fontSize: 11,
    fontWeight: weight.strong,
    fontVariant: ['tabular-nums'],
  },
  pillTextXs: {
    fontSize: 10,
  },
});
let styles = makeStyles();
onThemeChange(() => { styles = makeStyles(); });
