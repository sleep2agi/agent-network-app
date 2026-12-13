// #6174 (PR 3B) — Grok 诚实额度展示卡片（GrokQuotaCard）、桌面顶栏胶囊（GrokQuotaBadge）与节点页摘要胶囊（GrokQuotaSummaryPill）。
//
// 严格对齐设计师 R0 规格 #88255 与 #6165 单层圆角内嵌卡基线：
//   - 仅当当前 Grok 节点具备有效诚实额度快照时渲染；非 Grok / 老节点 1.0.24 / needs_login / null / 空 unknown / 非法快照静默返回 null（零占位、绝不造假 0% 或 $0）；
//   - 与 AGY / Codex 按 provider 严格互斥；390px 手机顶栏保持洁净隐藏；
//   - 百分比优先（18/24 等宽主数 + 4px accent 条对 subtleFill 轨道按剩余比例填充），金额另列「余额 $X / 上限 $Y」（缺上限隐上限），仅 remaining_usd 时以余额为主不造百分比，仅 limit_usd 不展示；
//   - balance_exhausted=true 优先展示「额度已用尽」；仅 402 无数值耗尽保留文字态（不画条、不补 $0/0%），面板单态无详情时静态展示无假箭头；
//   - 有效 resets_at 按本地时间展示，每分钟与回前台刷新，到点撤读数并触发只读刷新。
import { useEffect, useMemo, useRef, useState } from 'react';
import { AppState, Platform, Pressable, StyleSheet, View } from 'react-native';
import { Text } from './ui-text';
import { Ionicons } from './icons';
import { colors, onThemeChange, radius, spacing, type as typeScale, weight } from './theme';
import { ds, uiScale } from './ui-scale';
import { useTranslation } from './i18n-react';
import './i18n-chat';
import { fullTextTitleRef } from './full-text-title';
import { type AgyQuotaSnapshot } from './agy-quota-model';
import { hasActiveAgyQuota } from './token-usage-model';
import {
  pickAccessibleColor,
  type CodexHeaderPillMode,
  type ParsedCodexQuota,
  type CodexQuotaSnapshot,
} from './codex-quota-model';
import {
  buildGrokQuotaViewModel,
  formatGrokUsd,
  inspectGrokQuotaDue,
  parseGrokQuotaSnapshot,
  type GrokQuotaLang,
  type GrokQuotaSnapshot,
  type GrokQuotaViewModel,
  type ParsedGrokQuota,
} from './grok-quota-model';

const WEB_PRESSABLE_RESET = Platform.OS === 'web'
  ? ({ outlineStyle: 'none', WebkitTapHighlightColor: 'transparent' } as any)
  : null;

function isKeyboardFocusEvent(e: any): boolean {
  if (Platform.OS !== 'web') return true;
  const el = e?.currentTarget ?? e?.target ?? e?.nativeEvent?.target;
  return typeof el?.matches === 'function' ? el.matches(':focus-visible') : true;
}

function webSpaceKeyProps(onPress: () => void): Record<string, unknown> {
  if (Platform.OS !== 'web') return {};
  return {
    onKeyDown: (e: any) => {
      if (e?.key === ' ' || e?.key === 'Spacebar') {
        e.preventDefault?.();
        onPress();
      }
    },
  };
}

function estimateInlineTextPx(text: string, fontSize: number): number {
  let w = 0;
  for (const ch of text) {
    if (/[\u3000-\u9fff\uff00-\uffef]/.test(ch)) w += fontSize;
    else if (/[ilI1.,:·|!'\s]/.test(ch)) w += fontSize * 0.36;
    else if (/[A-Z0-9%$]/.test(ch)) w += fontSize * 0.62;
    else w += fontSize * 0.54;
  }
  return Math.ceil(w);
}

function shouldStackPanelSummary(opts: {
  panelWidth?: number;
  compactSummary: boolean;
  title: string;
  summary: string | null | undefined;
  hasChevron: boolean;
}): boolean {
  if (!opts.summary) return false;
  const fm = uiScale().fontMultiplier;
  const effectiveW = opts.panelWidth && opts.panelWidth > 0
    ? opts.panelWidth
    : opts.compactSummary ? 300 : 360;
  const cardInner = effectiveW - spacing.lg * 2 - 2 - (spacing.md + 2) * 2;
  const avail = cardInner - 30 - spacing.md - (opts.hasChevron ? 22 : 0);
  const titlePx = estimateInlineTextPx(opts.title, typeScale.body * fm);
  const summaryPx = estimateInlineTextPx(opts.summary, 13 * fm);
  return titlePx + spacing.sm + summaryPx > avail;
}

function resolveParsedGrokInput(quota: ParsedGrokQuota | GrokQuotaSnapshot | null | undefined): ParsedGrokQuota | null {
  if (!quota) return null;
  if ('hasNumericMetric' in quota && 'exhausted' in quota) {
    return quota as ParsedGrokQuota;
  }
  return parseGrokQuotaSnapshot(quota);
}

/** R0 #88255: 仅 limit_usd 而无 remaining_usd / display_pct 且非耗尽态时不展示。 */
function hasDisplayableGrokContent(parsed: ParsedGrokQuota | null): parsed is ParsedGrokQuota {
  if (!parsed) return false;
  if (parsed.exhausted) return true;
  if (parsed.display_pct !== null) return true;
  if (parsed.remaining_usd !== null) return true;
  return false;
}

function useGrokQuotaLiveView(
  quota: ParsedGrokQuota | GrokQuotaSnapshot | null | undefined,
  agyQuota: AgyQuotaSnapshot | null | undefined,
  codexQuota: ParsedCodexQuota | CodexQuotaSnapshot | null | undefined,
  lang: GrokQuotaLang,
  onRefreshQuota?: () => void,
): { view: GrokQuotaViewModel | null; parsed: ParsedGrokQuota | null } {
  const parsed = useMemo(() => {
    if (hasActiveAgyQuota(agyQuota) || codexQuota) return null;
    const p = resolveParsedGrokInput(quota);
    return hasDisplayableGrokContent(p) ? p : null;
  }, [quota, agyQuota, codexQuota]);

  const [nowMs, setNowMs] = useState(() => Date.now());
  const onRefreshRef = useRef(onRefreshQuota);
  onRefreshRef.current = onRefreshQuota;
  const lastDueKeyRef = useRef<string | null>(null);

  const hasResetTimer = !!parsed?.resets_at;
  const observedKey = parsed?.observed_at ?? null;

  useEffect(() => {
    lastDueKeyRef.current = null;
    setNowMs(Date.now());
  }, [observedKey, parsed?.resets_at]);

  useEffect(() => {
    if (!hasResetTimer) return;
    const tick = () => setNowMs(Date.now());
    const timer = setInterval(tick, 60_000);
    const appSub = AppState.addEventListener?.('change', state => {
      if (state === 'active') tick();
    });
    const doc = Platform.OS === 'web' ? (globalThis as any).document : null;
    const onVisibility = () => {
      if (doc && !doc.hidden) tick();
    };
    doc?.addEventListener?.('visibilitychange', onVisibility);
    return () => {
      clearInterval(timer);
      appSub?.remove?.();
      doc?.removeEventListener?.('visibilitychange', onVisibility);
    };
  }, [hasResetTimer]);

  const due = useMemo(() => inspectGrokQuotaDue(parsed, nowMs), [parsed, nowMs]);
  useEffect(() => {
    if (due.needsRefresh && due.dueKey && due.dueKey !== lastDueKeyRef.current) {
      lastDueKeyRef.current = due.dueKey;
      onRefreshRef.current?.();
    }
  }, [due.needsRefresh, due.dueKey]);

  const view = useMemo(
    () => buildGrokQuotaViewModel(parsed, nowMs, lang),
    [parsed, nowMs, lang],
  );

  return { view, parsed };
}

/** R0 #88255: 仅一条文字状态（纯 402 无数字耗尽且无重置时间）时静态展示，不带假箭头。 */
export function isGrokQuotaStaticSummaryOnly(view: GrokQuotaViewModel): boolean {
  return view.exhausted
    && view.display_pct === null
    && view.remaining_usd === null
    && view.resetText === null;
}

export default function GrokQuotaCard({
  quota,
  agyQuota,
  codexQuota,
  variant = 'card',
  compactSummary = false,
  panelWidth,
  autoExpand = false,
  onAutoExpanded,
  onRefreshQuota,
  testID = 'grok-quota-card',
}: {
  quota: ParsedGrokQuota | GrokQuotaSnapshot | null | undefined;
  agyQuota?: AgyQuotaSnapshot | null;
  codexQuota?: ParsedCodexQuota | CodexQuotaSnapshot | null;
  variant?: 'card' | 'panel';
  compactSummary?: boolean;
  panelWidth?: number;
  autoExpand?: boolean;
  onAutoExpanded?: () => void;
  onRefreshQuota?: () => void;
  testID?: string;
}) {
  const { t, language } = useTranslation();
  const lang: GrokQuotaLang = language === 'en' ? 'en' : 'zh';
  const [, setThemeTick] = useState(0);
  const [panelExpanded, setPanelExpanded] = useState(autoExpand);
  const [panelKbFocused, setPanelKbFocused] = useState(false);
  const rootRef = useRef<any>(null);
  const toggleRef = useRef<any>(null);
  const onAutoExpandedRef = useRef(onAutoExpanded);
  onAutoExpandedRef.current = onAutoExpanded;

  useEffect(() => onThemeChange(() => setThemeTick(v => v + 1)), []);

  const { view } = useGrokQuotaLiveView(quota, agyQuota, codexQuota, lang, onRefreshQuota);

  useEffect(() => {
    if (variant !== 'panel' || !autoExpand || !view || isGrokQuotaStaticSummaryOnly(view)) return;
    setPanelExpanded(true);
    if (Platform.OS === 'web') {
      const el = rootRef.current;
      if (typeof el?.scrollIntoView === 'function') {
        try { el.scrollIntoView({ block: 'nearest', behavior: 'smooth' }); } catch {}
      }
      const btn = toggleRef.current;
      if (typeof btn?.focus === 'function') {
        queueMicrotask(() => {
          try { btn.focus(); } catch {}
        });
      }
    }
    onAutoExpandedRef.current?.();
  }, [variant, autoExpand, view]);

  if (!view) return null;

  const badgeIconColor = pickAccessibleColor(colors.accent, colors.tonalBg, 3, colors.text);
  const barFillColor = pickAccessibleColor(colors.accent, colors.subtleFill, 3, colors.text);
  const focusRingColor = pickAccessibleColor(colors.accent, colors.card, 3, colors.text);
  const chevronColor = pickAccessibleColor(colors.textSecondary, colors.card, 3, colors.text);
  const subTextColor = pickAccessibleColor(colors.textSecondary, colors.card, 4.5, colors.text);
  const titleText = t('grok.quota.title');

  const remUsdStr = formatGrokUsd(view.remaining_usd);
  const limUsdStr = formatGrokUsd(view.limit_usd);
  const usdLine = remUsdStr
    ? (limUsdStr
        ? t('grok.quota.balancePair', { remaining: remUsdStr, limit: limUsdStr })
        : t('grok.quota.balanceOnly', { remaining: remUsdStr }))
    : null;

  const formatShortPct = (pct: number): string => {
    if (view.billing_cycle === 'weekly') return t('grok.quota.weeklyShort', { pct: String(pct) });
    if (view.billing_cycle === 'monthly') return t('grok.quota.monthlyShort', { pct: String(pct) });
    return t('grok.quota.remainingPct', { pct: String(pct) });
  };
  const formatDetailPct = (pct: number): string => {
    if (view.billing_cycle === 'weekly') return t('grok.quota.weeklyRemainingPct', { pct: String(pct) });
    if (view.billing_cycle === 'monthly') return t('grok.quota.monthlyRemainingPct', { pct: String(pct) });
    return t('grok.quota.remainingPct', { pct: String(pct) });
  };

  const summaryText = view.exhausted
    ? (view.display_pct !== null
        ? `${t('grok.quota.exhausted')} · ${formatShortPct(view.display_pct)}`
        : t('grok.quota.exhausted'))
    : view.display_pct !== null
      ? formatShortPct(view.display_pct)
      : (usdLine ?? view.panelSummary);

  // Percentage bar ONLY when real percentage exists, or real remaining_usd + limit_usd > 0.
  // NEVER draw bar for text-only 402 exhausted state.
  let barPct: number | null = null;
  if (view.remaining_pct !== null) {
    barPct = Math.max(0, Math.min(100, view.remaining_pct));
  } else if (view.display_pct !== null) {
    barPct = Math.max(0, Math.min(100, view.display_pct));
  } else if (view.remaining_usd !== null && view.limit_usd !== null && view.limit_usd > 0) {
    barPct = Math.max(0, Math.min(100, (view.remaining_usd / view.limit_usd) * 100));
  }

  const renderDetailBody = () => {
    const primaryValue = view.display_pct !== null
      ? (view.exhausted
          ? `${t('grok.quota.exhausted')} · ${formatDetailPct(view.display_pct)}`
          : formatDetailPct(view.display_pct))
      : usdLine
        ? (view.exhausted ? `${t('grok.quota.exhausted')} · ${usdLine}` : usdLine)
        : t('grok.quota.exhausted');

    return (
      <View style={styles.detailBlock} testID={`${testID}-detail`}>
        <Text
          style={[styles.primaryValue, { color: colors.text }]}
          numberOfLines={2}
          testID={`${testID}-primary-value`}
        >
          {primaryValue}
        </Text>

        {barPct !== null ? (
          <View
            style={[styles.barTrack, { backgroundColor: colors.subtleFill }]}
            testID={`${testID}-bar`}
          >
            <View
              style={[
                styles.barFill,
                {
                  width: `${barPct}%` as `${number}%`,
                  backgroundColor: barFillColor,
                },
              ]}
              testID={`${testID}-fill`}
            />
          </View>
        ) : null}

        {view.display_pct !== null && usdLine ? (
          <Text
            style={[styles.secondaryLine, { color: subTextColor }]}
            numberOfLines={1}
            testID={`${testID}-usd`}
          >
            {usdLine}
          </Text>
        ) : null}

        {view.resetText ? (
          <Text
            style={[styles.resetText, { color: subTextColor }]}
            numberOfLines={1}
            ellipsizeMode="tail"
            testID={`${testID}-reset`}
          >
            {view.resetText}
          </Text>
        ) : null}
      </View>
    );
  };

  if (variant === 'panel') {
    const staticOnly = isGrokQuotaStaticSummaryOnly(view);
    const rightSummaryText = staticOnly ? summaryText : (panelExpanded ? null : summaryText);
    const stackSummary = shouldStackPanelSummary({
      panelWidth,
      compactSummary,
      title: titleText,
      summary: rightSummaryText,
      hasChevron: !staticOnly,
    });

    if (staticOnly) {
      return (
        <View
          ref={rootRef}
          testID={testID}
          style={[styles.panelGroup, { backgroundColor: colors.card, borderColor: colors.border }]}
        >
          <View style={styles.panelRow} testID={`${testID}-static-row`}>
            <View
              style={styles.panelIconSlot}
              accessible={false}
              importantForAccessibility="no-hide-descendants"
            >
              <View style={[styles.panelIconBadge, { backgroundColor: colors.tonalBg }]} testID={`${testID}-icon-badge`}>
                <Ionicons name="speedometer-outline" size={16} color={badgeIconColor} />
              </View>
            </View>
            <View style={[styles.panelMain, stackSummary && styles.panelMainStacked]}>
              <Text
                style={[styles.panelLabel, stackSummary && styles.panelLabelStacked, { color: colors.text }]}
                numberOfLines={stackSummary ? 2 : 1}
                testID={`${testID}-panel-title`}
              >
                {titleText}
              </Text>
              <View style={[styles.panelRight, stackSummary && styles.panelRightStacked]}>
                <Text
                  style={[styles.panelSummary, { color: subTextColor }]}
                  numberOfLines={stackSummary ? 2 : 1}
                  ellipsizeMode="tail"
                  testID={`${testID}-panel-summary`}
                >
                  {summaryText}
                </Text>
              </View>
            </View>
          </View>
        </View>
      );
    }

    const togglePanel = () => setPanelExpanded(v => !v);
    const panelFocusRing = panelKbFocused && Platform.OS === 'web'
      ? ({ boxShadow: `inset 0 0 0 2px ${focusRingColor}` } as any)
      : null;

    return (
      <View
        ref={rootRef}
        testID={testID}
        style={[styles.panelGroup, { backgroundColor: colors.card, borderColor: colors.border }]}
      >
        <Pressable
          ref={toggleRef}
          accessibilityRole="button"
          accessibilityState={{ expanded: panelExpanded }}
          aria-expanded={panelExpanded}
          accessibilityLabel={`${titleText}${lang === 'en' ? ', ' : '，'}${view.a11ySummary}`}
          accessibilityHint={t('grok.quota.togglePanel')}
          onPress={togglePanel}
          onFocus={(e: any) => setPanelKbFocused(isKeyboardFocusEvent(e))}
          onBlur={() => setPanelKbFocused(false)}
          testID={`${testID}-panel-toggle`}
          {...(webSpaceKeyProps(togglePanel) as any)}
          style={({ pressed }: any) => [
            styles.panelRow,
            WEB_PRESSABLE_RESET,
            panelKbFocused && { backgroundColor: colors.tonalBg },
            panelFocusRing,
            pressed && { backgroundColor: colors.groupedRowPressed },
          ]}
        >
          <View
            style={styles.panelIconSlot}
            accessible={false}
            importantForAccessibility="no-hide-descendants"
            pointerEvents="none"
          >
            <View
              style={[styles.panelIconBadge, { backgroundColor: colors.tonalBg }]}
              testID={`${testID}-icon-badge`}
            >
              <Ionicons name="speedometer-outline" size={16} color={badgeIconColor} />
            </View>
          </View>
          <View style={[styles.panelMain, stackSummary && styles.panelMainStacked]}>
            <Text
              style={[styles.panelLabel, stackSummary && styles.panelLabelStacked, { color: colors.text }]}
              numberOfLines={stackSummary ? 2 : 1}
              testID={`${testID}-panel-title`}
            >
              {titleText}
            </Text>
            {rightSummaryText ? (
              <View style={[styles.panelRight, stackSummary && styles.panelRightStacked]}>
                <Text
                  style={[styles.panelSummary, { color: subTextColor }]}
                  numberOfLines={stackSummary ? 2 : 1}
                  ellipsizeMode="tail"
                  testID={`${testID}-panel-summary`}
                >
                  {rightSummaryText}
                </Text>
              </View>
            ) : null}
          </View>
          <Ionicons
            name={panelExpanded ? 'chevron-up' : 'chevron-down'}
            size={16}
            color={chevronColor}
            style={styles.panelChevron}
            testID={`${testID}-panel-chevron`}
          />
        </Pressable>
        {panelExpanded ? (
          <>
            <View
              style={[styles.panelInsetSep, { backgroundColor: colors.border }]}
              testID={`${testID}-panel-sep`}
            />
            <View style={styles.panelBody} testID={`${testID}-panel-body`}>
              {renderDetailBody()}
            </View>
          </>
        ) : null}
      </View>
    );
  }

  // Standalone card for NodeDetailScreen
  return (
    <View
      testID={testID}
      style={[
        styles.card,
        {
          backgroundColor: colors.card,
          borderColor: colors.border,
        },
      ]}
    >
      <View style={styles.cardHeader}>
        <View style={styles.cardHeaderLeft}>
          <View
            style={[styles.panelIconBadge, { backgroundColor: colors.tonalBg }]}
            accessible={false}
            importantForAccessibility="no-hide-descendants"
          >
            <Ionicons name="speedometer-outline" size={16} color={badgeIconColor} />
          </View>
          <Text style={[styles.cardTitle, { color: colors.text }]} numberOfLines={1}>
            {titleText}
          </Text>
        </View>
      </View>
      <View style={styles.cardBody} testID={`${testID}-body`}>
        {renderDetailBody()}
      </View>
    </View>
  );
}

/**
 * Single desktop chat-header capsule (`剩余 72%` / `剩余 $12.50` / `额度已用尽`).
 * Strictly hidden on phone (`mode === 'hidden'`) and mutually exclusive with AGY / Codex.
 */
export function GrokQuotaBadge({
  quota,
  agyQuota,
  codexQuota,
  mode = 'full',
  onPress,
  onRefreshQuota,
  testID = 'chat-header-grok-quota',
}: {
  quota: ParsedGrokQuota | GrokQuotaSnapshot | null | undefined;
  agyQuota?: AgyQuotaSnapshot | null;
  codexQuota?: ParsedCodexQuota | CodexQuotaSnapshot | null;
  mode?: CodexHeaderPillMode;
  onPress: () => void;
  onRefreshQuota?: () => void;
  testID?: string;
}) {
  const { t, language } = useTranslation();
  const lang: GrokQuotaLang = language === 'en' ? 'en' : 'zh';
  const [, setThemeTick] = useState(0);
  const [kbFocused, setKbFocused] = useState(false);
  useEffect(() => onThemeChange(() => setThemeTick(v => v + 1)), []);

  const { view } = useGrokQuotaLiveView(quota, agyQuota, codexQuota, lang, onRefreshQuota);
  if (mode === 'hidden' || !view || !view.headerText) return null;

  const pillText = view.exhausted && view.display_pct === null
    ? t('grok.quota.exhausted')
    : view.headerText;
  const textColor = pickAccessibleColor(colors.text, colors.subtleFill, 4.5, colors.text);
  const focusColor = pickAccessibleColor(colors.accent, colors.bg, 3, colors.text);
  const a11yLabel = t('grok.quota.headerA11y', { summary: view.a11ySummary });

  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={a11yLabel}
      onPress={onPress}
      onFocus={(e: any) => setKbFocused(isKeyboardFocusEvent(e))}
      onBlur={() => setKbFocused(false)}
      testID={testID}
      ref={fullTextTitleRef(view.a11ySummary) as any}
      {...(webSpaceKeyProps(onPress) as any)}
      style={({ pressed, hovered }: any) => [
        styles.headerHitTarget,
        WEB_PRESSABLE_RESET,
        kbFocused && { borderColor: focusColor },
        pressed && { opacity: 0.78 },
        hovered && { opacity: 0.95 },
      ]}
    >
      {({ pressed, hovered }: any) => (
        <View
          testID={`${testID}-pill`}
          style={[
            styles.headerPill,
            {
              backgroundColor: pressed
                ? colors.rowActive
                : hovered
                  ? colors.rowHover
                  : colors.subtleFill,
            },
          ]}
        >
          <Text
            selectable={false}
            numberOfLines={1}
            testID={`${testID}-label`}
            style={[styles.headerPillText, { color: textColor }]}
          >
            {pillText}
          </Text>
        </View>
      )}
    </Pressable>
  );
}

/** First-screen read-only summary pill for `NodeDetailScreen`'s header chip bar. */
export function GrokQuotaSummaryPill({
  quota,
  agyQuota,
  codexQuota,
  onRefreshQuota,
  testID = 'node-header-grok-quota',
}: {
  quota: ParsedGrokQuota | GrokQuotaSnapshot | null | undefined;
  agyQuota?: AgyQuotaSnapshot | null;
  codexQuota?: ParsedCodexQuota | CodexQuotaSnapshot | null;
  onRefreshQuota?: () => void;
  testID?: string;
}) {
  const { t, language } = useTranslation();
  const lang: GrokQuotaLang = language === 'en' ? 'en' : 'zh';
  const [, setThemeTick] = useState(0);
  useEffect(() => onThemeChange(() => setThemeTick(v => v + 1)), []);

  const { view } = useGrokQuotaLiveView(quota, agyQuota, codexQuota, lang, onRefreshQuota);
  if (!view || !view.headerText) return null;

  const pillText = view.exhausted && view.display_pct === null
    ? t('grok.quota.exhausted')
    : view.headerText;
  const textColor = pickAccessibleColor(colors.textSecondary, colors.subtleFill, 4.5, colors.text);

  return (
    <View
      testID={testID}
      accessibilityLabel={view.a11ySummary}
      ref={fullTextTitleRef(view.a11ySummary) as any}
      style={[styles.headerPill, { backgroundColor: colors.subtleFill }]}
    >
      <Text selectable={false} numberOfLines={1} style={[styles.headerPillText, { color: textColor }]}>
        {pillText}
      </Text>
    </View>
  );
}

const makeStyles = () => StyleSheet.create({
  panelGroup: {
    marginTop: spacing.md,
    marginHorizontal: spacing.lg,
    borderRadius: radius.surface,
    borderWidth: StyleSheet.hairlineWidth,
    overflow: 'hidden',
  },
  panelRow: {
    flexDirection: 'row',
    alignItems: 'center',
    minHeight: Math.max(48, ds(48)),
    paddingHorizontal: spacing.md + 2,
    paddingVertical: spacing.sm + 2,
    gap: spacing.md,
  },
  panelIconSlot: {
    width: 30,
    alignItems: 'center',
    justifyContent: 'center',
    flexShrink: 0,
  },
  panelIconBadge: {
    width: 28,
    height: 28,
    borderRadius: radius.item,
    alignItems: 'center',
    justifyContent: 'center',
  },
  panelMain: {
    flex: 1,
    minWidth: 0,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: spacing.sm,
  },
  panelMainStacked: {
    flexDirection: 'column',
    alignItems: 'flex-start',
    justifyContent: 'center',
    gap: 2,
  },
  panelLabel: {
    fontSize: typeScale.body,
    fontWeight: weight.regular,
    flexShrink: 0,
  },
  panelLabelStacked: {
    flexShrink: 1,
  },
  panelRight: {
    flexShrink: 1,
    minWidth: 0,
    alignItems: 'flex-end',
  },
  panelRightStacked: {
    alignItems: 'flex-start',
  },
  panelSummary: {
    fontSize: 13,
    lineHeight: 18,
    fontWeight: weight.medium,
  },
  panelChevron: {
    flexShrink: 0,
  },
  panelInsetSep: {
    height: StyleSheet.hairlineWidth,
    marginLeft: spacing.md + 2 + 30 + spacing.md,
  },
  panelBody: {
    paddingHorizontal: spacing.md + 2,
    paddingVertical: 12,
  },
  card: {
    borderRadius: radius.surface,
    borderWidth: StyleSheet.hairlineWidth,
    paddingHorizontal: spacing.lg,
    paddingVertical: spacing.md,
    gap: spacing.sm,
  },
  cardHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: spacing.sm,
  },
  cardHeaderLeft: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
  },
  cardTitle: {
    fontSize: typeScale.body,
    fontWeight: weight.strong,
  },
  cardBody: {
    paddingTop: 2,
  },
  detailBlock: {
    gap: 8,
  },
  primaryValue: {
    fontSize: 18,
    lineHeight: 24,
    fontWeight: weight.strong,
    fontVariant: ['tabular-nums'],
    fontFamily: Platform.OS === 'ios' ? 'Menlo' : Platform.OS === 'android' ? 'monospace' : 'ui-monospace, SFMono-Regular, Menlo, monospace',
  },
  barTrack: {
    height: 4,
    borderRadius: radius.inline,
    overflow: 'hidden',
    width: '100%',
  },
  barFill: {
    height: '100%',
    borderRadius: radius.inline,
  },
  secondaryLine: {
    fontSize: 13,
    lineHeight: 18,
    fontVariant: ['tabular-nums'],
  },
  resetText: {
    fontSize: 12,
    lineHeight: 16,
  },
  headerHitTarget: {
    minHeight: 44,
    minWidth: 44,
    justifyContent: 'center',
    alignItems: 'center',
    borderRadius: radius.pill,
    borderWidth: 2,
    borderColor: 'transparent',
    paddingHorizontal: 2,
  },
  headerPill: {
    height: 28,
    borderRadius: radius.pill,
    paddingHorizontal: 10,
    justifyContent: 'center',
    alignItems: 'center',
  },
  headerPillText: {
    fontSize: 13,
    lineHeight: 18,
    fontWeight: weight.medium,
    fontVariant: ['tabular-nums'],
  },
});

let styles = makeStyles();
onThemeChange(() => { styles = makeStyles(); });
