// #6045 (parent #5338, PR1) — Minimalist Apple/WeChat-style Token Usage card & compact badge
// for OpenCode V2 (and any runtime reporting Hub `/api/token-usage` counters).
//
// Visually mirrors `AgyQuotaCard` / `AgyQuotaBadge` while staying strictly mutually exclusive
// with active `agy_quota` snapshots so Antigravity nodes keep their exact existing UI.
import { useEffect, useState } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';
import { Text } from './ui-text';
import { Ionicons } from './icons';
import { colors, onThemeChange, radius, spacing, themeMode, type as typeScale, weight } from './theme';
import { shadowOnly } from './elevation';
import { ds } from './ui-scale';
import { useTranslation } from './i18n-react';
import './i18n-chat';
import { fullTextTitleRef } from './full-text-title';
import type { AgyQuotaSnapshot, HubConfig } from './api';
import {
  formatCostUsd,
  formatOpencodeContext,
  formatTokenCount,
  formatTokenUsageBadge,
  hasRenderableTokenUsage,
  type ContextUsageTone,
  type NodeTokenUsageSummary,
  type OpencodeUsageSnapshot,
  type TokenUsageWindowKey,
} from './token-usage-model';
import { useNodeTokenUsageSeries } from './token-usage-store';
import { TokenUsageVizPanel } from './TokenUsageCharts';

function contextToneColor(tone: ContextUsageTone): string {
  const dark = themeMode() === 'dark';
  if (tone === 'critical') return dark ? '#E36B6B' : '#D94B4B';
  if (tone === 'warning') return dark ? '#E0A44B' : '#D48A1F';
  return dark ? '#5BBF98' : '#3E9E7A';
}

function trackColor(): string {
  return themeMode() === 'dark' ? 'rgba(255,255,255,0.09)' : 'rgba(15,23,42,0.07)';
}

function badgeDotColor(): string {
  return themeMode() === 'dark' ? '#63B3A1' : '#3E9E7A';
}

const PANEL_ROW_MIN = Math.max(48, ds(48));

export default function TokenUsageCard({
  usage,
  opencodeUsage,
  agyQuota,
  cfg,
  nodeId,
  networkId,
  variant = 'card',
  compactSummary = false,
  testID = 'token-usage-card',
}: {
  usage: NodeTokenUsageSummary | null | undefined;
  opencodeUsage?: OpencodeUsageSnapshot | null;
  agyQuota?: AgyQuotaSnapshot | null;
  /** Optional Hub config & node scope for on-demand #6054 24h curve / 30d heatmap visualization. */
  cfg?: HubConfig | null;
  nodeId?: string | null;
  networkId?: string | null;
  /** 'card' for NodeDetailScreen; 'panel' for ChatInfoPanel native WeChat full-bleed collapsible row (#6048). */
  variant?: 'card' | 'panel';
  compactSummary?: boolean;
  testID?: string;
}) {
  const { t, language } = useTranslation();
  const [, setThemeTick] = useState(0);
  const [panelExpanded, setPanelExpanded] = useState(false);
  useEffect(() => onThemeChange(() => setThemeTick(v => v + 1)), []);

  const renderable = hasRenderableTokenUsage(usage, opencodeUsage, agyQuota);
  const resolvedNodeId = nodeId ?? usage?.node_id ?? null;
  const resolvedNetworkId = networkId ?? usage?.network_id ?? cfg?.networkId ?? null;
  const seriesEnabled = renderable && (variant === 'panel' ? panelExpanded : true);
  const series = useNodeTokenUsageSeries(cfg, resolvedNodeId, resolvedNetworkId, seriesEnabled, usage?.alias ?? null);

  const defaultWin: TokenUsageWindowKey = (usage?.h24?.total_tokens ?? 0) > 0
    ? '24h'
    : (usage?.d7?.total_tokens ?? 0) > 0 ? '7d' : '24h';
  const [windowKey, setWindowKey] = useState<TokenUsageWindowKey>(defaultWin);

  // If 24h has no data when first arriving while 7d does, pick 7d automatically once.
  const [userPicked, setUserPicked] = useState(false);
  useEffect(() => {
    if (!userPicked) setWindowKey(defaultWin);
  }, [defaultWin, userPicked]);

  if (!renderable) return null;

  const activeWindow = windowKey === '24h' ? usage?.h24 ?? null : usage?.d7 ?? null;
  const activeWindowReady = windowKey === '24h' ? usage?.h24Ready !== false : usage?.d7Ready !== false;
  const ctx = formatOpencodeContext(opencodeUsage, language);
  const costText = formatCostUsd(activeWindow?.cost_usd);

  const selectWindow = (next: TokenUsageWindowKey) => {
    setUserPicked(true);
    setWindowKey(next);
  };

  const windowSwitcher = usage && (usage.h24 || usage.d7) ? (
    <View style={[styles.segWrap, { backgroundColor: colors.subtleFill }]} testID={`${testID}-window-switch`}>
      {(['24h', '7d'] as const).map(k => {
        const active = windowKey === k;
        return (
          <Pressable
            key={k}
            accessibilityRole="button"
            accessibilityState={{ selected: active }}
            onPress={() => selectWindow(k)}
            testID={`${testID}-tab-${k}`}
            style={[
              styles.segBtn,
              active && [styles.segBtnActive, { backgroundColor: colors.card, borderColor: colors.border }],
            ]}
          >
            <Text
              selectable={false}
              numberOfLines={1}
              style={[
                styles.segText,
                { color: active ? colors.text : colors.textMuted },
                active && styles.segTextActive,
              ]}
            >
              {k}
            </Text>
          </Pressable>
        );
      })}
    </View>
  ) : null;

  const statItems = activeWindow
    ? [
        { key: 'input', testId: `${testID}-input`, label: t('token.usage.input'), value: formatTokenCount(activeWindow.input_tokens), secondary: false },
        { key: 'output', testId: `${testID}-output`, label: t('token.usage.output'), value: formatTokenCount(activeWindow.output_tokens), secondary: false },
        { key: 'cache', testId: `${testID}-cache`, label: t('token.usage.cacheRead'), value: formatTokenCount(activeWindow.cache_read_tokens), secondary: true },
        ...(costText ? [{ key: 'cost', testId: `${testID}-cost`, label: t('token.usage.cost'), value: costText, secondary: false }] : []),
      ]
    : [];

  const renderHeroTotal = () => (
    activeWindow ? (
      <View style={styles.heroWrap} testID={`${testID}-total`}>
        <Text style={[styles.heroValue, { color: colors.text }]} numberOfLines={1} testID={`${testID}-total-value`}>
          {formatTokenCount(activeWindow.total_tokens)}
        </Text>
        <Text style={[styles.heroUnit, { color: colors.textMuted }]} numberOfLines={1}>
          {t('token.usage.unit')}
        </Text>
      </View>
    ) : usage && (usage.h24 || usage.d7) ? (
      <Text style={[styles.emptyWindow, { color: colors.textMuted }]} numberOfLines={1} testID={`${testID}-empty-window`}>
        {activeWindowReady ? t('token.usage.emptyWindow') : t('token.usage.windowUnavailable')}
      </Text>
    ) : null
  );

  const renderDetails = (withInlineSwitcher: boolean) => (
    <>
      {withInlineSwitcher ? (
        <View style={styles.overviewRow} testID={`${testID}-overview`}>
          {renderHeroTotal()}
          {windowSwitcher}
        </View>
      ) : (
        renderHeroTotal()
      )}

      {statItems.length > 0 ? (
        <View style={styles.statStrip} testID={`${testID}-metrics`}>
          {statItems.map((item, idx) => (
            <View key={item.key} style={styles.statSlot}>
              {idx > 0 ? <View style={[styles.statDivider, { backgroundColor: colors.border }]} /> : null}
              <View style={[styles.statCol, idx > 0 && styles.statColIndented]} testID={item.testId}>
                <Text style={[styles.statLabel, { color: colors.textMuted }]} numberOfLines={1}>
                  {item.label}
                </Text>
                <Text
                  style={[styles.statValue, { color: item.secondary ? colors.textSecondary : colors.text }]}
                  numberOfLines={1}
                  testID={`${item.testId}-value`}
                >
                  {item.value}
                </Text>
              </View>
            </View>
          ))}
        </View>
      ) : null}

      {ctx ? (
        <View style={styles.contextBlock} testID={`${testID}-context`}>
          <View style={styles.contextTop}>
            <Text style={[styles.contextLabel, { color: colors.textSecondary }]} numberOfLines={1} testID={`${testID}-context-label`}>
              {ctx.label}
            </Text>
          </View>
          <View style={[styles.track, { backgroundColor: trackColor() }]}>
            <View
              style={[
                styles.fill,
                { width: `${ctx.pct}%`, backgroundColor: contextToneColor(ctx.tone) },
              ]}
            />
          </View>
        </View>
      ) : null}

      <TokenUsageVizPanel series={series} testID={`${testID}-viz`} />
    </>
  );

  // #6145 — Inset rounded collapsible card in ChatInfoPanel (pixel-aligned with ChatInfoPanel.styles.groupCard/row).
  if (variant === 'panel') {
    const summaryBadge = formatTokenUsageBadge(usage, { compact: compactSummary, agyQuota, lang: language });
    const summaryText = summaryBadge?.text ?? ctx?.label ?? null;
    const summaryDot = summaryBadge ? badgeDotColor() : (ctx ? contextToneColor(ctx.tone) : null);

    return (
      <View
        testID={testID}
        style={[styles.panelGroup, { backgroundColor: colors.card, borderColor: colors.border }]}
      >
        <Pressable
          accessibilityRole="button"
          accessibilityState={{ expanded: panelExpanded }}
          accessibilityLabel={t('token.usage.togglePanel')}
          onPress={() => setPanelExpanded(v => !v)}
          testID={`${testID}-panel-toggle`}
          style={({ pressed }) => [styles.panelRow, pressed && { backgroundColor: colors.groupedRowPressed }]}
        >
          <Text style={[styles.panelLabel, { color: colors.text }]} numberOfLines={1}>
            {t('token.usage.title')}
          </Text>
          <View style={styles.panelRight}>
            {summaryText ? (
              <>
                {summaryDot ? <View style={[styles.panelDot, { backgroundColor: summaryDot }]} /> : null}
                <Text
                  style={[styles.panelSummary, { color: colors.textSecondary }]}
                  numberOfLines={1}
                  ellipsizeMode="tail"
                  testID={`${testID}-panel-summary`}
                >
                  {summaryText}
                </Text>
              </>
            ) : null}
            <Ionicons
              name={panelExpanded ? 'chevron-up' : 'chevron-down'}
              size={16}
              color={colors.textMuted}
            />
          </View>
        </Pressable>
        {panelExpanded ? (
          <View style={styles.panelBody} testID={`${testID}-panel-body`}>
            {renderDetails(true)}
          </View>
        ) : null}
      </View>
    );
  }

  return (
    <View
      testID={testID}
      style={[
        styles.card,
        styles.cardStandalone,
        { backgroundColor: colors.card, borderColor: colors.border },
      ]}
    >
      <View style={styles.header}>
        <Text style={[styles.title, { color: colors.text }]} numberOfLines={1}>
          {t('token.usage.title')}
        </Text>
        {windowSwitcher}
      </View>
      {renderDetails(false)}
    </View>
  );
}

/**
 * Compact Token usage pill for Agents list rows, Chat header & NodeDetail header.
 * Silently returns null when `agyQuota` is active or when token usage is empty.
 */
export function TokenUsageBadge({
  usage,
  agyQuota,
  compact = false,
  size = 'sm',
  testID,
}: {
  usage: NodeTokenUsageSummary | null | undefined;
  agyQuota?: AgyQuotaSnapshot | null;
  compact?: boolean;
  size?: 'sm' | 'xs';
  testID?: string;
}) {
  const { language } = useTranslation();
  const [, setThemeTick] = useState(0);
  useEffect(() => onThemeChange(() => setThemeTick(v => v + 1)), []);

  const badge = formatTokenUsageBadge(usage, { compact, agyQuota, lang: language });
  if (!badge) return null;

  return (
    <View
      testID={testID}
      accessibilityLabel={badge.tooltip}
      ref={fullTextTitleRef(badge.tooltip) as any}
      style={[
        styles.pill,
        size === 'xs' && styles.pillXs,
        { backgroundColor: colors.subtleFill, borderColor: colors.border },
      ]}
    >
      <View style={[styles.pillDot, { backgroundColor: badgeDotColor() }]} />
      <Text
        dense
        selectable={false}
        numberOfLines={1}
        ref={fullTextTitleRef(badge.tooltip) as any}
        style={[
          styles.pillText,
          size === 'xs' && styles.pillTextXs,
          { color: colors.textSecondary },
        ]}
      >
        {badge.text}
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
  // #6145 — Inset rounded card matching ChatInfoPanel.styles.groupCard/row pixel-for-pixel.
  panelGroup: {
    marginTop: spacing.md,
    marginHorizontal: spacing.lg,
    backgroundColor: colors.card,
    borderRadius: radius.surface,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: colors.border,
    overflow: 'hidden',
    ...(themeMode() === 'light' ? shadowOnly('raised') : null),
  },
  panelRow: {
    minHeight: PANEL_ROW_MIN,
    paddingHorizontal: spacing.md + 2,
    paddingVertical: spacing.sm + 2,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: spacing.sm,
  },
  panelLabel: {
    fontSize: typeScale.body,
    fontWeight: weight.medium,
    flexShrink: 0,
  },
  panelRight: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    flexShrink: 1,
    minWidth: 0,
  },
  panelDot: {
    width: 6,
    height: 6,
    borderRadius: radius.pill,
    flexShrink: 0,
  },
  panelSummary: {
    fontSize: typeScale.small,
    fontVariant: ['tabular-nums'],
    flexShrink: 1,
  },
  panelBody: {
    paddingHorizontal: spacing.md + 2,
    paddingTop: 2,
    paddingBottom: spacing.md,
    gap: spacing.sm + 2,
  },
  overviewRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: spacing.sm,
  },
  heroWrap: {
    flexDirection: 'row',
    alignItems: 'baseline',
    gap: 5,
    flexShrink: 1,
    minWidth: 0,
  },
  heroValue: {
    fontSize: 22,
    lineHeight: 26,
    fontWeight: weight.strong,
    fontVariant: ['tabular-nums'],
  },
  heroUnit: {
    fontSize: 12,
    lineHeight: 16,
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: spacing.sm,
  },
  title: {
    fontSize: typeScale.small,
    fontWeight: weight.strong,
    flexShrink: 0,
  },
  segWrap: {
    flexDirection: 'row',
    alignItems: 'center',
    padding: 2,
    borderRadius: radius.pill,
    gap: 2,
    flexShrink: 0,
  },
  segBtn: {
    paddingHorizontal: 9,
    paddingVertical: 2.5,
    borderRadius: radius.pill,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: 'transparent',
  },
  segBtnActive: {
    borderWidth: StyleSheet.hairlineWidth,
  },
  segText: {
    fontSize: 11,
    fontVariant: ['tabular-nums'],
  },
  segTextActive: {
    fontWeight: weight.strong,
  },
  statStrip: {
    flexDirection: 'row',
    alignItems: 'stretch',
  },
  statSlot: {
    flex: 1,
    minWidth: 0,
    flexDirection: 'row',
    alignItems: 'stretch',
  },
  statDivider: {
    width: StyleSheet.hairlineWidth,
    marginVertical: 2,
    opacity: 0.75,
  },
  statCol: {
    flex: 1,
    minWidth: 0,
    paddingRight: spacing.sm,
    gap: 2,
  },
  statColIndented: {
    paddingLeft: spacing.sm + 2,
  },
  statLabel: {
    fontSize: 11,
    lineHeight: 14,
  },
  statValue: {
    fontSize: 14,
    lineHeight: 18,
    fontWeight: weight.strong,
    fontVariant: ['tabular-nums'],
  },
  contextBlock: {
    gap: 5,
  },
  contextTop: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  contextLabel: {
    fontSize: 11.5,
    fontVariant: ['tabular-nums'],
  },
  track: {
    height: 3,
    borderRadius: radius.pill,
    overflow: 'hidden',
  },
  fill: {
    height: '100%',
    borderRadius: radius.pill,
  },
  emptyWindow: {
    fontSize: 12,
    paddingVertical: 2,
    flexShrink: 1,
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
