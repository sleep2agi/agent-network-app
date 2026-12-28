// #6163 — Unified desktop header 「上下文与用量」 entry button & redesigned Popover / Bottom Sheet.
// Strictly implements design spec #88079:
// - Desktop: one quiet Usage trigger for quota, session, context and recent usage.
//   No placeholder when empty. AGY quota stays by the name.
// - Phone: net header (#6149, no pill in header), opens as bottom Modal Sheet (top corners 20, max 75% height).
// - Popover: title 「上下文与用量」, zero dashed ring / giant dash / legacy engineering copy,
//   4px linear context bar when credible (0% shows 0% & 0px fill), single 「近 24 小时 / 近 7 天」
//   period switcher driving both summary & same-period trend (no cross-period fallback),
//   raw input+output total with cache read isolated on its own secondary line,
//   Tab focus trap, Esc/scrim/close/back dismissal, reduced-motion snap, and 10-combo WCAG contrast.
import { useChatTheme } from './chat-theme';
import { useEffect, useId, useMemo, useRef, useState } from 'react';
import {
  AccessibilityInfo,
  ActivityIndicator,
  Modal,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  useWindowDimensions,
  View,
} from 'react-native';
import Svg, { Defs, LinearGradient as SvgLinearGradient, Path, Stop } from 'react-native-svg';
import { Text } from './ui-text';
import { fullTextTitleRef } from './full-text-title';
import { SessionTokenUsageStrip } from './TurnTokenUsageBar';
import type { SessionTurnTokenUsage } from './turn-token-usage';
import { Ionicons } from './icons';
import { colors as appColors, onThemeChange, radius, spacing, weight } from './theme';
import { useModalSafePadding } from './safe-area-runtime';
import { useTranslation } from './i18n-react';
import './i18n-chat';
import type { AgyQuotaSnapshot, HubConfig } from './api';
import { formatTokenCount, type NodeTokenUsageSummary, type OpencodeUsageSnapshot } from './token-usage-model';
import { useNodeTokenUsageSeriesState } from './token-usage-store';
import { buildHourlyAreaChart, type TokenUsageDailyPoint } from './token-usage-viz-model';
import { HourlyUsageCurve } from './TokenUsageCharts';
import {
  buildChatHeaderUsageEntry,
  computeDesktopPopoverPosition,
  resolveChatContextPopoverModel,
  type ChatUsageQuota,
  type UsagePeriodKey,
} from './chat-context-popover-model';

export interface PopoverAnchorRect {
  x: number;
  y: number;
  width: number;
  height: number;
}

function useReduceMotion(): boolean {
  const [reduce, setReduce] = useState(() => {
    if (Platform.OS !== 'web') return false;
    try {
      const mm = (globalThis as { matchMedia?: (q: string) => { matches: boolean } }).matchMedia;
      return !!mm && mm('(prefers-reduced-motion: reduce)').matches;
    } catch { return false; }
  });
  useEffect(() => {
    let alive = true;
    AccessibilityInfo.isReduceMotionEnabled?.().then(v => { if (alive) setReduce(!!v); }).catch(() => {});
    const sub = AccessibilityInfo.addEventListener?.('reduceMotionChanged', v => { if (alive) setReduce(!!v); });
    return () => { alive = false; sub?.remove?.(); };
  }, []);
  return reduce;
}

const WEB_PRESSABLE_RESET = Platform.OS === 'web'
  ? ({ outlineStyle: 'none', WebkitTapHighlightColor: 'transparent' } as any)
  : null;

function webSpaceKeyProps(onActivate: () => void): Record<string, unknown> {
  if (Platform.OS !== 'web') return {};
  return {
    onKeyDown: (e: { key?: string; repeat?: boolean; preventDefault?: () => void; stopPropagation?: () => void }) => {
      if (e.key === ' ' || e.key === 'Spacebar') {
        e.preventDefault?.();
        e.stopPropagation?.();
        if (!e.repeat) onActivate();
      }
    },
  };
}

// Use the same summary for pointer hover and assistive technology, without
// growing the toolbar when the second time window arrives.
export function ChatContextRingButton({
  opencodeUsage,
  tokenUsage,
  agyQuota,
  quota,
  hasSession,
  expanded,
  onPress,
  testID = 'chat-header-context-ring',
}: {
  opencodeUsage?: OpencodeUsageSnapshot | null;
  tokenUsage?: NodeTokenUsageSummary | null;
  agyQuota?: AgyQuotaSnapshot | null;
  quota: ChatUsageQuota | null;
  hasSession: boolean;
  expanded: boolean;
  onPress: () => void;
  testID?: string;
}) {
  const { colors } = useChatTheme();
  const { t, language } = useTranslation();
  const [themeTick, setThemeTick] = useState(0);
  useEffect(() => onThemeChange(() => setThemeTick(v => v + 1)), []);
  const styles = useMemo(() => makeStyles(colors), [colors, themeTick]);

  const entry = useMemo(
    () => buildChatHeaderUsageEntry({
      opencodeUsage,
      tokenUsage,
      agyQuota,
      compact: false,
      lang: language === 'en' ? 'en' : 'zh',
    }),
    [opencodeUsage, tokenUsage, agyQuota, language],
  );

  if (!entry && !quota && !hasSession) return null;
  const label = [
    entry?.a11yLabel ?? t('token.context.headerCompact'),
    quota?.a11y,
    hasSession && t('turnUsage.detailSessionTitle'),
  ].filter(Boolean).join(' · ');
  const tooltip = [quota?.a11y, entry?.label].filter(Boolean).join(' · ') || label;
  const critical = quota?.exhausted || entry?.context?.tone === 'critical';
  const iconColor = critical ? colors.failed : entry?.context?.tone === 'warning' ? colors.accent : colors.textSecondary;

  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ expanded }}
      ref={fullTextTitleRef(tooltip)}
      {...(Platform.OS === 'web' ? { 'aria-haspopup': 'dialog' as const } : {})}
      onPress={onPress}
      testID={testID}
      {...(webSpaceKeyProps(onPress) as any)}
      style={({ pressed, hovered, focused }: any) => [
        styles.headerHitTarget,
        WEB_PRESSABLE_RESET,
        focused && { borderColor: colors.accent },
        pressed && { opacity: 0.78 },
        hovered && { opacity: 0.95 },
      ]}
    >
      {({ pressed, hovered }: any) => (
        <View
          testID={`${testID}-pill`}
          style={[styles.headerPill, {
            backgroundColor: pressed || expanded ? colors.rowActive : hovered ? colors.rowHover : 'transparent',
          }]}
        >
          <Ionicons testID={critical ? `${testID}-alert` : undefined} name={critical ? 'alert-circle-outline' : 'speedometer-outline'} size={16} color={iconColor} />
          <Text selectable={false} numberOfLines={1} testID={`${testID}-label`}
            style={[styles.headerPillText, { color: colors.textSecondary }]}>
            {t('token.context.headerCompact')}
          </Text>
          <Ionicons name="chevron-down" size={12} color={colors.textSecondary} />
        </View>
      )}
    </Pressable>
  );
}

export const ChatHeaderUsageButton = ChatContextRingButton;

function SevenDayUsageCurve({
  daily,
  height = 56,
  testID = 'chat-context-popover-trend-d7',
}: {
  daily: readonly TokenUsageDailyPoint[];
  height?: number;
  testID?: string;
}) {
  const { colors, mode: chatMode } = useChatTheme();
  const { t } = useTranslation();
  const [themeTick, setThemeTick] = useState(0);
  const [width, setWidth] = useState(280);
  const gradId = useId().replace(/[^a-zA-Z0-9_-]/g, '');
  useEffect(() => onThemeChange(() => setThemeTick(v => v + 1)), []);
  const styles = useMemo(() => makeStyles(colors), [colors, themeTick]);

  const hourlyShape = useMemo(
    () => daily.map(d => ({
      hour: d.date,
      input_tokens: d.input_tokens,
      output_tokens: d.output_tokens,
      total_tokens: d.total_tokens,
      cache_read_tokens: d.cache_read_tokens,
      cost_usd: d.cost_usd,
    })),
    [daily],
  );
  const chart = useMemo(
    () => buildHourlyAreaChart(hourlyShape, { width: Math.max(120, width), height, padX: 3, padTop: 6, padBottom: 3 }),
    [hourlyShape, width, height],
  );
  const accent = colors.accent;

  return (
    <View
      style={styles.trendBlock}
      onLayout={e => {
        const w = Math.round(e.nativeEvent.layout.width);
        if (w > 40 && Math.abs(w - width) > 2) setWidth(w);
      }}
      testID={testID}
    >
      <View style={{ height }}>
        <Svg width={chart.width} height={chart.height} viewBox={`0 0 ${chart.width} ${chart.height}`}>
          <Defs>
            <SvgLinearGradient id={`usage7dArea_${gradId}`} x1="0" y1="0" x2="0" y2="1">
              <Stop offset="0%" stopColor={accent} stopOpacity={chatMode === 'dark' ? '0.26' : '0.20'} />
              <Stop offset="100%" stopColor={accent} stopOpacity="0.01" />
            </SvgLinearGradient>
          </Defs>
          {chart.hasAnyUsage ? (
            <Path d={chart.areaPath} fill={`url(#usage7dArea_${gradId})`} />
          ) : null}
          {chart.linePath ? (
            <Path
              d={chart.linePath}
              fill="none"
              stroke={chart.hasAnyUsage ? accent : colors.subtleFill}
              strokeWidth={chart.hasAnyUsage ? 1.75 : 1.25}
              strokeLinecap="round"
              strokeLinejoin="round"
            />
          ) : null}
        </Svg>
      </View>
      <View style={styles.axisRow}>
        <Text style={[styles.axisText, { color: colors.textSecondary }]} numberOfLines={1}>
          {t('token.viz.tick7dAgo')}
        </Text>
        <Text style={[styles.axisText, { color: colors.textSecondary }]} numberOfLines={1}>
          {chart.hasAnyUsage ? t('token.viz.peak', { value: formatTokenCount(chart.maxTokens) }) : ''}
        </Text>
        <Text style={[styles.axisText, { color: colors.textSecondary }]} numberOfLines={1}>
          {t('token.viz.tickToday')}
        </Text>
      </View>
    </View>
  );
}

export default function ChatContextPopover({
  visible,
  cfg,
  nodeId,
  networkId,
  alias,
  opencodeUsage,
  tokenUsage,
  agyQuota,
  runtime,
  headerHeight = 56,
  desktop = false,
  anchorRect = null,
  quota,
  sessionUsage,
  onOpenQuota,
  onClose,
  onDismiss,
  testID = 'chat-context-popover',
}: {
  visible: boolean;
  cfg: HubConfig;
  nodeId: string | null;
  networkId: string | null;
  alias: string;
  opencodeUsage?: OpencodeUsageSnapshot | null;
  tokenUsage?: NodeTokenUsageSummary | null;
  agyQuota?: AgyQuotaSnapshot | null;
  runtime?: string | null;
  headerHeight?: number;
  desktop?: boolean;
  anchorRect?: PopoverAnchorRect | null;
  quota?: ChatUsageQuota | null;
  sessionUsage?: SessionTurnTokenUsage | null;
  onOpenQuota?: (provider: ChatUsageQuota['provider']) => void;
  onClose: () => void;
  onDismiss?: () => void;
  testID?: string;
}) {
  const { colors } = useChatTheme();
  void runtime;
  const { t } = useTranslation();
  const safe = useModalSafePadding('fullScreen');
  const dims = useWindowDimensions();
  const reduceMotion = useReduceMotion();
  const [themeTick, setThemeTick] = useState(0);
  useEffect(() => onThemeChange(() => setThemeTick(v => v + 1)), []);
  const styles = useMemo(() => makeStyles(colors), [colors, themeTick]);

  const [selectedPeriod, setSelectedPeriod] = useState<UsagePeriodKey>('h24');
  const closeBtnRef = useRef<any>(null);

  // Reset default period to h24 each time the popover opens or switches node.
  useEffect(() => {
    if (visible) setSelectedPeriod('h24');
  }, [visible, nodeId, alias]);

  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;

  // Web keyboard accessibility: Esc closes + Tab/Shift+Tab stays strictly trapped inside the dialog.
  useEffect(() => {
    if (!visible) return;
    const doc = (globalThis as any).document;
    if (!doc?.addEventListener) return;

    const raf = typeof requestAnimationFrame === 'function'
      ? requestAnimationFrame(() => { closeBtnRef.current?.focus?.(); })
      : null;

    const focusables = (): HTMLElement[] => {
      const root = doc.querySelector(`[data-testid="${testID}"]`);
      if (!root) return [];
      return [...root.querySelectorAll('button, [role="button"], [role="tab"], [tabindex="0"]')]
        .filter((el: HTMLElement) => {
          const disabled = el.getAttribute('aria-disabled') === 'true' || (el as HTMLButtonElement).disabled;
          if (disabled) return false;
          const r = el.getBoundingClientRect();
          return r.width > 0 && r.height > 0;
        });
    };

    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation?.();
        onCloseRef.current();
        return;
      }
      if (e.key === 'Tab') {
        const list = focusables();
        if (list.length === 0) return;
        const active = doc.activeElement as HTMLElement | null;
        const idx = active ? list.indexOf(active) : -1;
        e.preventDefault();
        e.stopPropagation?.();
        if (e.shiftKey) {
          const prev = idx <= 0 ? list[list.length - 1] : list[idx - 1];
          prev?.focus();
        } else {
          const next = idx < 0 || idx >= list.length - 1 ? list[0] : list[idx + 1];
          next?.focus();
        }
      }
    };
    doc.addEventListener('keydown', onKey, true);
    return () => {
      if (raf !== null && typeof cancelAnimationFrame === 'function') cancelAnimationFrame(raf);
      doc.removeEventListener('keydown', onKey, true);
    };
  }, [visible, testID]);

  const { series, status: seriesStatus, retry: retrySeries } = useNodeTokenUsageSeriesState(
    cfg,
    nodeId,
    networkId,
    visible,
    alias,
  );

  const model = useMemo(
    () => resolveChatContextPopoverModel({
      opencodeUsage,
      tokenUsage,
      series,
      seriesStatus,
      agyQuota,
      selectedPeriod,
    }),
    [opencodeUsage, tokenUsage, series, seriesStatus, agyQuota, selectedPeriod],
  );

  const desktopPos = useMemo(
    () => computeDesktopPopoverPosition({
      viewportWidth: dims.width || 1280,
      viewportHeight: dims.height || 900,
      headerHeight,
      anchorRect,
      edgeMargin: 12,
      cardWidth: 360,
    }),
    [dims.width, dims.height, headerHeight, anchorRect],
  );

  const activePeriodLabel = model.activePeriod === 'h24'
    ? t('token.context.period24h')
    : t('token.context.period7d');

  const cardShadowStyle = Platform.OS === 'web'
    ? ({ boxShadow: '0px 8px 24px rgba(0, 0, 0, 0.12)' } as any)
    : {
        shadowColor: colors.text,
        shadowOpacity: 0.12,
        shadowOffset: { width: 0, height: 8 },
        shadowRadius: 24,
        elevation: 8,
      };

  const containerStyle = desktop
    ? [
        styles.desktopCard,
        {
          position: 'absolute' as const,
          top: desktopPos.top,
          left: desktopPos.left,
          width: desktopPos.width,
          maxHeight: desktopPos.maxHeight,
          backgroundColor: colors.floatingBg,
          borderColor: colors.floatingBorder,
        },
        cardShadowStyle,
      ]
    : [
        styles.phoneSheet,
        {
          backgroundColor: colors.floatingBg,
          borderColor: colors.floatingBorder,
          maxHeight: Math.round((dims.height || 844) * 0.75),
          paddingBottom: Math.max(16, safe.paddingBottom + 16),
        },
        cardShadowStyle,
      ];

  const padX = desktop ? 20 : 16;
  const quotaTitle = t(quota?.provider === 'codex' ? 'token.context.codexLeft' : 'grok.quota.title');
  const hasSummary = !!((quota && onOpenQuota) || sessionUsage?.has_turn_usage);

  return (
    <Modal
      visible={visible}
      transparent
      animationType={reduceMotion ? 'none' : 'fade'}
      onRequestClose={onClose}
      onDismiss={onDismiss}
    >
      <View
        style={[
          styles.backdrop,
          desktop ? styles.backdropDesktop : styles.backdropPhone,
        ]}
      >
        <Pressable
          style={StyleSheet.absoluteFill}
          onPress={onClose}
          accessibilityRole="button"
          accessibilityLabel={t('token.context.close')}
          testID={`${testID}-scrim`}
        />

        <View
          testID={testID}
          accessibilityViewIsModal
          {...(Platform.OS === 'web' ? ({ role: 'dialog', 'aria-modal': true, 'aria-label': t('token.context.popoverTitle') } as any) : {})}
          style={containerStyle}
        >
          {/* Fixed title row */}
          <View style={[styles.headerRow, { paddingLeft: padX, paddingRight: padX - 8, paddingTop: desktop ? 16 : 12 }]}>
            <Text
              testID={`${testID}-title`}
              style={[styles.titleText, { color: colors.text }]}
              numberOfLines={1}
            >
              {t('token.context.popoverTitle')}
            </Text>
            <Pressable
              ref={closeBtnRef}
              accessibilityRole="button"
              accessibilityLabel={t('token.context.close')}
              onPress={onClose}
              testID={`${testID}-close`}
              {...(webSpaceKeyProps(onClose) as any)}
              style={({ pressed, hovered, focused }: any) => [
                styles.closeBtn,
                WEB_PRESSABLE_RESET,
                hovered && { backgroundColor: colors.rowHover },
                focused && { borderColor: colors.accent },
                pressed && { backgroundColor: colors.rowActive },
              ]}
            >
              <Ionicons name="close" size={18} color={colors.textSecondary} />
            </Pressable>
          </View>

          <ScrollView
            style={styles.scroll}
            contentContainerStyle={[
              styles.scrollContent,
              {
                paddingHorizontal: padX,
                paddingBottom: desktop ? 20 : 8,
              },
            ]}
            showsVerticalScrollIndicator={false}
          >
            {quota && onOpenQuota ? (
              <Pressable
                testID={`chat-header-${quota.provider}-quota`}
                accessibilityRole="button"
                accessibilityLabel={quota.provider === 'codex'
                  ? t('codex.quota.headerA11y', { summary: quota.a11y })
                  : quota.a11y}
                onPress={() => onOpenQuota(quota.provider)}
                {...webSpaceKeyProps(() => onOpenQuota(quota.provider))}
                style={({ hovered, pressed, focused }: any) => [
                  styles.quotaRow, WEB_PRESSABLE_RESET,
                  (hovered || pressed) && { backgroundColor: colors.rowHover },
                  focused && { borderColor: colors.accent },
                ]}
              >
                <Text style={[styles.sectionHeading, { color: colors.text }]}>{quotaTitle}</Text>
                <Text testID={`chat-header-${quota.provider}-quota-label`} style={[styles.quotaValue, { color: quota.exhausted ? colors.failed : colors.textSecondary }]}>
                  {quota.summary}
                </Text>
                <Ionicons name="chevron-forward" size={14} color={colors.textMuted} />
              </Pressable>
            ) : null}
            {sessionUsage?.has_turn_usage ? (
              <SessionTokenUsageStrip key={sessionUsage.session_key} usage={sessionUsage} embedded />
            ) : null}
            {hasSummary && model.panelState === 'content' ? (
              <View style={[styles.divider, { backgroundColor: colors.border }]} />
            ) : null}
            {model.panelState === 'loading' ? (
              <View style={styles.statusRow} testID={`${testID}-loading`}>
                <ActivityIndicator size="small" color={colors.accent} />
                <Text style={[styles.captionText, { color: colors.textSecondary }]}>
                  {t('token.context.loading')}
                </Text>
              </View>
            ) : null}

            {model.panelState === 'error' ? (
              <View style={styles.errorRow} testID={`${testID}-error`}>
                <Text style={[styles.captionText, { color: colors.text }]}>
                  {t('token.context.loadFailed')}
                </Text>
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={t('token.context.retry')}
                  onPress={retrySeries}
                  testID={`${testID}-retry`}
                  {...(webSpaceKeyProps(retrySeries) as any)}
                  style={({ pressed, hovered, focused }: any) => [
                    styles.retryBtn,
                    WEB_PRESSABLE_RESET,
                    hovered && { backgroundColor: colors.rowHover },
                    focused && { borderColor: colors.accent },
                    pressed && { backgroundColor: colors.rowActive },
                  ]}
                >
                  <Text style={[styles.retryText, { color: colors.accent }]}>
                    {t('token.context.retry')}
                  </Text>
                </Pressable>
              </View>
            ) : null}

            {model.panelState === 'empty_all' && !hasSummary ? (
              <Text
                testID={`${testID}-empty-all`}
                style={[styles.captionText, { color: colors.textSecondary }]}
              >
                {t('token.context.emptyAll')}
              </Text>
            ) : null}

            {model.panelState === 'content' ? (
              <>
                {/* Section 1: Turn Context */}
                {model.context ? (
                  <View style={styles.sectionGroup} testID={`${testID}-context`}>
                    <View style={styles.contextTopRow}>
                      <Text style={[styles.captionText, { color: colors.textSecondary }]} numberOfLines={1}>
                        {t('token.context.title')}
                      </Text>
                      <Text
                        testID={`${testID}-context-pct`}
                        style={[styles.pctText, { color: colors.text }]}
                        numberOfLines={1}
                      >
                        {t('token.context.usedPct', { pct: model.context.pctText })}
                      </Text>
                    </View>
                    <View
                      testID={`${testID}-context-track`}
                      accessibilityRole="progressbar"
                      accessibilityValue={{ min: 0, max: 100, now: model.context.pct }}
                      style={[styles.progressTrack, { backgroundColor: colors.subtleFill }]}
                    >
                      <View
                        testID={`${testID}-context-fill`}
                        style={[
                          styles.progressFill,
                          {
                            width: `${model.context.ratio * 100}%`,
                            backgroundColor: colors.accent,
                          },
                        ]}
                      />
                    </View>
                    <Text
                      testID={`${testID}-context-tokens`}
                      accessibilityLabel={`${model.context.contextTokens.toLocaleString()} / ${model.context.contextLimit.toLocaleString()} tokens`}
                      style={[styles.captionText, styles.tabular, { color: colors.textSecondary }]}
                      numberOfLines={1}
                    >
                      {t('token.context.tokensOfLimit', {
                        used: formatTokenCount(model.context.contextTokens),
                        limit: formatTokenCount(model.context.contextLimit),
                      })}
                    </Text>
                  </View>
                ) : (
                  <Text
                    testID={`${testID}-context-empty`}
                    style={[styles.captionText, { color: colors.textSecondary }]}
                  >
                    {t('token.context.noReadingLine')}
                  </Text>
                )}

                {/* Section 2: Node Cumulative Usage (single period switcher drives summary + same-period trend) */}
                {model.hasAnyUsage && model.activeStats ? (
                  <>
                    <View style={[styles.divider, { backgroundColor: colors.border }]} />
                    <View style={styles.sectionGroup} testID={`${testID}-usage`}>
                      <View style={styles.usageHeaderRow}>
                        <Text style={[styles.sectionHeading, { color: colors.textSecondary }]} numberOfLines={1}>
                          {t('token.context.nodeUsage')}
                        </Text>
                        {model.canSwitchPeriod ? (
                          <View
                            accessibilityRole="tablist"
                            accessibilityLabel={t('token.context.periodGroup')}
                            testID={`${testID}-period-switcher`}
                            style={styles.periodRow}
                          >
                            {(['h24', 'd7'] as const).map(key => {
                              const on = model.activePeriod === key;
                              const label = key === 'h24' ? t('token.context.period24h') : t('token.context.period7d');
                              return (
                                <Pressable
                                  key={key}
                                  testID={`${testID}-period-${key}`}
                                  accessibilityRole="tab"
                                  accessibilityState={{ selected: on }}
                                  {...(Platform.OS === 'web'
                                    ? ({
                                        'aria-selected': on,
                                        onKeyDown: (e: any) => {
                                          if (e.key === 'Enter' || e.key === ' ' || e.key === 'Spacebar') {
                                            e.preventDefault?.();
                                            e.stopPropagation?.();
                                            if (!e.repeat) setSelectedPeriod(key);
                                          } else if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
                                            e.preventDefault?.();
                                            e.stopPropagation?.();
                                            const nextKey: UsagePeriodKey = key === 'h24' ? 'd7' : 'h24';
                                            setSelectedPeriod(nextKey);
                                            const doc = (globalThis as any).document;
                                            doc?.querySelector?.(`[data-testid="${testID}-period-${nextKey}"]`)?.focus?.();
                                          }
                                        },
                                      } as any)
                                    : {})}
                                  accessibilityLabel={label}
                                  onPress={() => setSelectedPeriod(key)}
                                  style={({ pressed, hovered, focused }: any) => [
                                    styles.periodBtn,
                                    WEB_PRESSABLE_RESET,
                                    on && { backgroundColor: colors.railActiveBg },
                                    !on && hovered && { backgroundColor: colors.rowHover },
                                    focused && { borderColor: colors.accent },
                                    pressed && { opacity: 0.78 },
                                  ]}
                                >
                                  <Text
                                    selectable={false}
                                    numberOfLines={1}
                                    style={[
                                      styles.periodBtnText,
                                      { color: on ? colors.text : colors.textSecondary },
                                      on && { fontWeight: weight.strong },
                                    ]}
                                  >
                                    {label}
                                  </Text>
                                  <View
                                    style={[
                                      styles.periodIndicator,
                                      { backgroundColor: on ? colors.accent : 'transparent' },
                                    ]}
                                  />
                                </Pressable>
                              );
                            })}
                          </View>
                        ) : (
                          <Text
                            testID={`${testID}-period-static`}
                            style={[styles.captionText, { color: colors.textSecondary }]}
                            numberOfLines={1}
                          >
                            {activePeriodLabel}
                          </Text>
                        )}
                      </View>

                      <Text
                        testID={`${testID}-usage-total`}
                        accessibilityLabel={`${activePeriodLabel} ${model.activeStats.totalRaw.toLocaleString()} tokens`}
                        style={[styles.mainNumber, { color: colors.text }]}
                        numberOfLines={1}
                      >
                        {t('token.context.totalTokens', { value: model.activeStats.totalText })}
                      </Text>

                      <View style={styles.ioRow} testID={`${testID}-usage-io`}>
                        <Text
                          testID={`${testID}-usage-input`}
                          accessibilityLabel={`${activePeriodLabel} ${t('token.viz.input')} ${model.activeStats.inputRaw.toLocaleString()}`}
                          style={[styles.captionText, styles.tabular, { color: colors.textSecondary }]}
                        >
                          {`${t('token.viz.input')} ${model.activeStats.inputText}`}
                        </Text>
                        <Text
                          testID={`${testID}-usage-output`}
                          accessibilityLabel={`${activePeriodLabel} ${t('token.viz.output')} ${model.activeStats.outputRaw.toLocaleString()}`}
                          style={[styles.captionText, styles.tabular, { color: colors.textSecondary }]}
                        >
                          {`${t('token.viz.output')} ${model.activeStats.outputText}`}
                        </Text>
                      </View>

                      {model.activeStats.cacheRaw > 0 ? (
                        <Text
                          testID={`${testID}-usage-cache`}
                          accessibilityLabel={`${activePeriodLabel} ${t('token.viz.cache')} ${model.activeStats.cacheRaw.toLocaleString()}，${t('token.context.cacheExcluded', { value: model.activeStats.cacheText })}`}
                          style={[styles.cacheLine, { color: colors.textSecondary }]}
                        >
                          {t('token.context.cacheExcluded', { value: model.activeStats.cacheText })}
                        </Text>
                      ) : null}

                      {model.trend?.kind === 'h24' ? (
                        <View style={styles.trendWrap}>
                          <HourlyUsageCurve hourly={model.trend.points} testID={`${testID}-trend-h24`} />
                        </View>
                      ) : model.trend?.kind === 'd7' ? (
                        <View style={styles.trendWrap}>
                          <SevenDayUsageCurve daily={model.trend.points} testID={`${testID}-trend-d7`} />
                        </View>
                      ) : null}
                    </View>
                  </>
                ) : null}

                {model.showSeriesLoadingInline ? (
                  <View style={styles.statusRow} testID={`${testID}-loading-inline`}>
                    <ActivityIndicator size="small" color={colors.accent} />
                    <Text style={[styles.captionText, { color: colors.textSecondary }]}>
                      {t('token.context.loading')}
                    </Text>
                  </View>
                ) : null}

                {model.showSeriesErrorInline ? (
                  <View style={styles.errorRow} testID={`${testID}-error-inline`}>
                    <Text style={[styles.captionText, { color: colors.text }]}>
                      {t('token.context.loadFailed')}
                    </Text>
                    <Pressable
                      accessibilityRole="button"
                      accessibilityLabel={t('token.context.retry')}
                      onPress={retrySeries}
                      testID={`${testID}-retry`}
                      {...(webSpaceKeyProps(retrySeries) as any)}
                      style={({ pressed, hovered, focused }: any) => [
                        styles.retryBtn,
                        WEB_PRESSABLE_RESET,
                        hovered && { backgroundColor: colors.rowHover },
                        focused && { borderColor: colors.accent },
                        pressed && { backgroundColor: colors.rowActive },
                      ]}
                    >
                      <Text style={[styles.retryText, { color: colors.accent }]}>
                        {t('token.context.retry')}
                      </Text>
                    </Pressable>
                  </View>
                ) : null}
              </>
            ) : null}
          </ScrollView>
        </View>
      </View>
    </Modal>
  );
}

const makeStyles = (colors = appColors) => StyleSheet.create({
  headerHitTarget: {
    minWidth: 44,
    minHeight: 44,
    justifyContent: 'center',
    alignItems: 'center',
    borderRadius: radius.item,
    borderWidth: 2,
    borderColor: 'transparent',
    flexShrink: 0,
  },
  headerPill: {
    height: 28,
    borderRadius: radius.item,
    paddingHorizontal: 6,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 4,
  },
  headerPillText: {
    fontSize: 13,
    lineHeight: 18,
    fontWeight: weight.medium,
    fontVariant: ['tabular-nums'],
  },
  backdrop: {
    flex: 1,
  },
  backdropDesktop: {
    backgroundColor: 'transparent',
  },
  backdropPhone: {
    backgroundColor: 'rgba(0, 0, 0, 0.36)',
    justifyContent: 'flex-end',
  },
  desktopCard: {
    borderRadius: radius.surface,
    borderWidth: 1,
    overflow: 'hidden',
  },
  phoneSheet: {
    width: '100%',
    borderTopLeftRadius: radius.sheet,
    borderTopRightRadius: radius.sheet,
    borderTopWidth: 1,
    overflow: 'hidden',
  },
  headerRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingBottom: 8,
    gap: 8,
  },
  titleText: {
    fontSize: 16,
    lineHeight: 22,
    fontWeight: weight.strong,
    flex: 1,
    minWidth: 0,
  },
  closeBtn: {
    width: 44,
    height: 44,
    borderRadius: radius.item,
    borderWidth: 2,
    borderColor: 'transparent',
    alignItems: 'center',
    justifyContent: 'center',
    flexShrink: 0,
  },
  scroll: {
    flexGrow: 0,
    flexShrink: 1,
  },
  scrollContent: {
    paddingTop: 4,
    gap: 16,
  },
  quotaRow: {
    minHeight: 44, flexDirection: 'row', alignItems: 'center', gap: 6,
    borderRadius: radius.item, borderWidth: 2, borderColor: 'transparent',
    marginHorizontal: -8, paddingHorizontal: 6,
  },
  quotaValue: {
    flex: 1, minWidth: 0, textAlign: 'right', fontSize: 13, lineHeight: 18, fontVariant: ['tabular-nums'],
  },
  sectionGroup: {
    gap: 8,
  },
  contextTopRow: {
    flexDirection: 'row',
    alignItems: 'baseline',
    justifyContent: 'space-between',
    gap: 8,
  },
  pctText: {
    fontSize: 15,
    lineHeight: 20,
    fontWeight: weight.medium,
    fontVariant: ['tabular-nums'],
    flexShrink: 0,
  },
  progressTrack: {
    width: '100%',
    height: 4,
    borderRadius: radius.mark,
    overflow: 'hidden',
  },
  progressFill: {
    height: 4,
    borderRadius: radius.mark,
  },
  divider: {
    height: StyleSheet.hairlineWidth,
  },
  usageHeaderRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    flexWrap: 'wrap',
    gap: 8,
  },
  sectionHeading: {
    fontSize: 13,
    lineHeight: 18,
    fontWeight: weight.medium,
    flexShrink: 0,
  },
  periodRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    flexShrink: 0,
  },
  periodBtn: {
    minWidth: 44,
    minHeight: 44,
    paddingHorizontal: 10,
    borderRadius: radius.item,
    borderWidth: 2,
    borderColor: 'transparent',
    alignItems: 'center',
    justifyContent: 'center',
    position: 'relative',
  },
  periodBtnText: {
    fontSize: 13,
    lineHeight: 18,
    fontWeight: weight.regular,
  },
  periodIndicator: {
    position: 'absolute',
    left: 8,
    right: 8,
    bottom: 4,
    height: 2,
    borderRadius: radius.inline,
  },
  mainNumber: {
    fontSize: 26,
    lineHeight: 32,
    fontWeight: weight.strong,
    fontVariant: ['tabular-nums'],
  },
  ioRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    columnGap: 16,
    rowGap: 4,
  },
  cacheLine: {
    marginTop: 4,
    fontSize: 13,
    lineHeight: 18,
    fontVariant: ['tabular-nums'],
  },
  captionText: {
    fontSize: 13,
    lineHeight: 18,
  },
  tabular: {
    fontVariant: ['tabular-nums'],
  },
  trendWrap: {
    marginTop: 4,
  },
  trendBlock: {
    gap: 4,
  },
  axisRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: spacing.xs,
  },
  axisText: {
    fontSize: 12,
    lineHeight: 16,
    fontVariant: ['tabular-nums'],
  },
  statusRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    minHeight: 44,
  },
  errorRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 12,
  },
  retryBtn: {
    minWidth: 44,
    minHeight: 44,
    paddingHorizontal: 12,
    borderRadius: radius.item,
    borderWidth: 2,
    borderColor: 'transparent',
    alignItems: 'center',
    justifyContent: 'center',
  },
  retryText: {
    fontSize: 13,
    lineHeight: 18,
    fontWeight: weight.strong,
  },
});
