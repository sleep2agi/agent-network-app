// #6022 / #6027 — Antigravity (`agy`) 周额度与 5 小时剩余额度极简可视化卡片 + 轻量胶囊。
//
// 设计原则（方案 A：苹果 / 微信极简风）：
//   - 克制、留白清晰、明暗主题自动适配；高度压缩约 60%，移动端不再吃掉半屏。
//   - 去掉厚重图标与工业深绿条：4px 超细圆角进度条 + 低饱和薄荷绿 / 琥珀黄 / 珊瑚红语义色。
//   - 当前活跃分组左右双列展示（周额度 + 5 小时）；非活跃分组默认折叠为底部单行弱提示，点击可展开明细。
//   - 仅当存在有效 `agy_quota` 快照时渲染；老节点 / 非 agy 节点静默返回 null，不占位不闪烁。
import { useEffect, useState } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';
import { Text } from './ui-text';
import { Ionicons } from './icons';
import { colors, onThemeChange, radius, spacing, themeMode, type as typeScale, weight } from './theme';
import { useTranslation } from './i18n-react';
import './i18n-chat';
import { fullTextTitleRef } from './full-text-title';
import {
  agyQuotaTone,
  formatAgyQuotaBadge,
  formatAgyQuotaCollapsedGroup,
  formatAgyQuotaCompactReset,
  formatAgyQuotaHeaderSummary,
  formatAgyQuotaObservedAge,
  parseAgyQuotaSnapshot,
  partitionAgyQuotaGroups,
  type AgyQuotaBucket,
  type AgyQuotaSnapshot,
  type AgyQuotaTone,
} from './agy-quota-model';

/** Restrained Apple/WeChat semantic fills: low-saturation mint-teal / amber / coral red. */
function quotaToneColor(tone: AgyQuotaTone): string {
  const dark = themeMode() === 'dark';
  if (tone === 'critical') return dark ? '#E36B6B' : '#D94B4B';
  if (tone === 'warning') return dark ? '#E0A44B' : '#D48A1F';
  return dark ? '#5BBF98' : '#3E9E7A';
}

function quotaTrackColor(): string {
  return themeMode() === 'dark' ? 'rgba(255,255,255,0.09)' : 'rgba(15,23,42,0.07)';
}

function MetricCell({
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
  const barColor = quotaToneColor(tone);
  const reset = formatAgyQuotaCompactReset(bucket.reset_at, Date.now(), language);
  const pctColor = tone === 'healthy' ? colors.text : barColor;
  const labelKey = bucket.window === 'weekly' ? 'agy.quota.window.weekly' : 'agy.quota.window.5hShort';

  return (
    <View
      style={[styles.metricCell, { backgroundColor: colors.subtleFill }]}
      testID={`${testIDPrefix}-${bucket.window}`}
    >
      <View style={styles.metricTop}>
        <Text style={[styles.metricLabel, { color: colors.textSecondary }]} numberOfLines={1}>
          {t(labelKey)}
        </Text>
        <Text
          style={[styles.metricPct, { color: pctColor }]}
          numberOfLines={1}
          testID={`${testIDPrefix}-${bucket.window}-pct`}
        >
          {`${pct}%`}
        </Text>
      </View>
      <View style={[styles.track, { backgroundColor: quotaTrackColor() }]}>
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
        ellipsizeMode="tail"
        testID={`${testIDPrefix}-${bucket.window}-reset`}
      >
        {reset.text}
      </Text>
    </View>
  );
}

function MetricRow({
  buckets,
  language,
  testIDPrefix,
}: {
  buckets: readonly AgyQuotaBucket[];
  language: 'zh' | 'en';
  testIDPrefix: string;
}) {
  return (
    <View style={styles.metricRow}>
      {buckets.map(bucket => (
        <MetricCell
          key={bucket.id}
          bucket={bucket}
          language={language}
          testIDPrefix={testIDPrefix}
        />
      ))}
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
  const [expandedSecondary, setExpandedSecondary] = useState<Record<string, boolean>>({});
  useEffect(() => onThemeChange(() => setThemeTick(v => v + 1)), []);

  const parsed = parseAgyQuotaSnapshot(quota);
  if (!parsed) return null;

  const observedAge = formatAgyQuotaObservedAge(parsed.observed_at, Date.now(), language, { compact: true });
  const { primary, secondary } = parsed.status === 'ok'
    ? partitionAgyQuotaGroups(parsed.groups, parsed.active_group)
    : { primary: null, secondary: [] };

  // Fallback synthetic buckets if Hub reported top-level percentages without detailed groups.
  const fallbackBuckets: AgyQuotaBucket[] = [];
  if (parsed.status === 'ok' && !primary) {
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

  const toggleSecondary = (name: string) => {
    setExpandedSecondary(prev => ({ ...prev, [name]: !prev[name] }));
  };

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
          <Text style={[styles.title, { color: colors.text }]} numberOfLines={1}>
            {t('agy.quota.title')}
          </Text>
          {primary ? (
            <Text style={[styles.groupCaption, { color: colors.textMuted }]} numberOfLines={1} ellipsizeMode="tail" testID={`${testID}-primary-name`}>
              {primary.name}
            </Text>
          ) : null}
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
            <Ionicons name="log-in-outline" size={15} color={colors.blocked} style={styles.noticeIcon} />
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
          <Ionicons name="cloud-offline-outline" size={15} color={colors.textMuted} style={styles.noticeIcon} />
          <Text style={[styles.noticeText, { color: colors.textMuted }]}>
            {t('agy.quota.unavailable')}
          </Text>
        </View>
      ) : null}

      {parsed.status === 'ok' ? (
        primary ? (
          <View style={styles.groupsWrap} testID={`${testID}-groups`}>
            <View testID={`${testID}-group-0`}>
              <MetricRow
                buckets={primary.buckets}
                language={language}
                testIDPrefix={`${testID}-g0`}
              />
            </View>
            {secondary.map((group, sIdx) => {
              const groupIndex = sIdx + 1;
              const isOpen = expandedSecondary[group.name] === true;
              const collapsed = formatAgyQuotaCollapsedGroup(group, language);
              const warnColor = collapsed.tone === 'healthy' ? colors.textMuted : quotaToneColor(collapsed.tone);
              return (
                <View
                  key={group.name}
                  style={[styles.secondaryBlock, { borderTopColor: colors.border }]}
                  testID={`${testID}-group-${groupIndex}`}
                >
                  <Pressable
                    accessibilityRole="button"
                    accessibilityState={{ expanded: isOpen }}
                    accessibilityLabel={t('agy.quota.toggleGroup', { group: group.name })}
                    onPress={() => toggleSecondary(group.name)}
                    hitSlop={4}
                    testID={`${testID}-group-${groupIndex}-toggle`}
                    style={({ pressed }) => [styles.secondaryRow, pressed && { opacity: 0.7 }]}
                  >
                    <Text
                      style={[
                        styles.secondarySummary,
                        { color: collapsed.tone === 'healthy' ? colors.textMuted : warnColor },
                      ]}
                      numberOfLines={1}
                      ellipsizeMode="tail"
                      testID={`${testID}-group-${groupIndex}-summary`}
                    >
                      {collapsed.label}
                    </Text>
                    <Ionicons
                      name={isOpen ? 'chevron-up' : 'chevron-down'}
                      size={12}
                      color={colors.textMuted}
                    />
                  </Pressable>
                  {isOpen ? (
                    <View style={styles.secondaryDetail} testID={`${testID}-group-${groupIndex}-detail`}>
                      <MetricRow
                        buckets={group.buckets}
                        language={language}
                        testIDPrefix={`${testID}-g${groupIndex}`}
                      />
                    </View>
                  ) : null}
                </View>
              );
            })}
          </View>
        ) : fallbackBuckets.length > 0 ? (
          <View testID={`${testID}-fallback`}>
            <MetricRow
              buckets={fallbackBuckets}
              language={language}
              testIDPrefix={`${testID}-fb`}
            />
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

  const dotColor = quotaToneColor(badge.tone);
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

/**
 * First-screen summary pill for NodeDetailScreen's top meta pill bar (#6027),
 * e.g. `● 周余 61% · 5h 94%`. Silently returns null for non-agy / legacy nodes.
 */
export function AgyQuotaSummaryPill({
  quota,
  testID = 'node-header-agy-quota',
}: {
  quota: AgyQuotaSnapshot | null | undefined;
  testID?: string;
}) {
  const { language } = useTranslation();
  const [, setThemeTick] = useState(0);
  useEffect(() => onThemeChange(() => setThemeTick(v => v + 1)), []);

  const summary = formatAgyQuotaHeaderSummary(quota, { lang: language });
  if (!summary) return null;

  const dotColor = quotaToneColor(summary.tone);
  const bg = summary.tone === 'healthy' ? colors.subtleFill : `${dotColor}16`;
  const textColor = summary.tone === 'healthy' ? colors.textSecondary : dotColor;

  return (
    <View
      testID={testID}
      accessibilityLabel={summary.tooltip}
      ref={fullTextTitleRef(summary.tooltip) as any}
      style={[styles.headerSummaryPill, { backgroundColor: bg }]}
    >
      <View style={[styles.headerSummaryDot, { backgroundColor: dotColor }]} />
      <Text
        selectable={false}
        numberOfLines={1}
        ref={fullTextTitleRef(summary.tooltip) as any}
        style={[styles.headerSummaryText, { color: textColor }]}
      >
        {summary.text}
      </Text>
    </View>
  );
}

const makeStyles = () => StyleSheet.create({
  card: {
    borderRadius: radius.surface,
    borderWidth: StyleSheet.hairlineWidth,
    paddingHorizontal: spacing.md + 2,
    paddingVertical: spacing.sm + 4,
    gap: spacing.sm + 2,
  },
  cardStandalone: {
    marginTop: 0,
  },
  cardPanel: {
    marginTop: spacing.md,
    marginHorizontal: spacing.md,
  },
  header: {
    flexDirection: 'row',
    alignItems: 'baseline',
    justifyContent: 'space-between',
    gap: spacing.sm,
  },
  headerLeft: {
    flexDirection: 'row',
    alignItems: 'baseline',
    gap: 6,
    flexShrink: 1,
    minWidth: 0,
  },
  title: {
    fontSize: typeScale.small,
    fontWeight: weight.strong,
    flexShrink: 0,
  },
  groupCaption: {
    fontSize: 11,
    flexShrink: 1,
    minWidth: 0,
  },
  observed: {
    fontSize: 11,
    flexShrink: 0,
  },
  groupsWrap: {
    gap: spacing.sm,
  },
  metricRow: {
    flexDirection: 'row',
    alignItems: 'stretch',
    gap: spacing.sm,
  },
  metricCell: {
    flex: 1,
    minWidth: 0,
    borderRadius: radius.md,
    paddingHorizontal: 10,
    paddingVertical: 8,
    gap: 5,
  },
  metricTop: {
    flexDirection: 'row',
    alignItems: 'baseline',
    justifyContent: 'space-between',
    gap: 4,
  },
  metricLabel: {
    fontSize: 11,
    flexShrink: 1,
  },
  metricPct: {
    fontSize: 17,
    lineHeight: 20,
    fontWeight: weight.strong,
    fontVariant: ['tabular-nums'],
    flexShrink: 0,
  },
  track: {
    height: 4,
    borderRadius: radius.pill,
    overflow: 'hidden',
  },
  fill: {
    height: '100%',
    borderRadius: radius.pill,
  },
  resetText: {
    fontSize: 10.5,
    lineHeight: 14,
  },
  secondaryBlock: {
    borderTopWidth: StyleSheet.hairlineWidth,
    paddingTop: 7,
    gap: spacing.sm,
  },
  secondaryRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: spacing.xs,
    paddingVertical: 1,
  },
  secondarySummary: {
    fontSize: 11.5,
    fontVariant: ['tabular-nums'],
    flexShrink: 1,
    minWidth: 0,
  },
  secondaryDetail: {
    paddingTop: 1,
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
    paddingVertical: 5,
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
  headerSummaryPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    paddingHorizontal: spacing.sm,
    paddingVertical: 3,
    borderRadius: radius.pill,
    flexShrink: 0,
  },
  headerSummaryDot: {
    width: 6,
    height: 6,
    borderRadius: radius.pill,
    flexShrink: 0,
  },
  headerSummaryText: {
    fontSize: typeScale.small,
    fontVariant: ['tabular-nums'],
  },
});
let styles = makeStyles();
onThemeChange(() => { styles = makeStyles(); });
