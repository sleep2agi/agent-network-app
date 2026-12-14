// #5937 / #6162 — Codex 5h/周额度苹果极简展示卡片（CodexQuotaCard）与桌面顶栏剩余摘要胶囊（CodexQuotaBadge）。
//
// 严格对齐设计师规格 #88199 与 #6165 单层圆角内缩卡基线：
//   - 仅当当前 Codex 订阅节点具备合法有效窗口时渲染；非 Codex / 老节点 / API Key / 未登录 / 全无效静默返回 null。
//   - 顶栏仅 1280px+ 桌面展示单颗 subtleFill 胶囊（390px 手机保持净顶栏），按 provider 与 AgyQuotaBadge 互斥，
//     点击直接打开聊天信息并定位展开额度卡（避免嵌套身份按钮）。
//   - 卡片复用 #6165 30px 槽居中 28×28 tonalBg 徽章（16px speedometer-outline/accent），展开后收起重复摘要，
//     线性条按剩余百分比填充（4px 圆角，accent 对 subtleFill 轨道 ≥3:1，不足回退 text），倒计时每分钟重算并回前台校正，
//     到点撤过期读数并触发只读刷新，绝不自行填满。
import { useEffect, useMemo, useRef, useState } from 'react';
import { ActivityIndicator, AppState, Platform, Pressable, StyleSheet, View } from 'react-native';
import { Text } from './ui-text';
import { Ionicons } from './icons';
import { colors, onThemeChange, radius, spacing, themeMode, type as typeScale, weight } from './theme';
import { shadowOnly } from './elevation';
import { ds, uiScale } from './ui-scale';
import { useTranslation } from './i18n-react';
import './i18n-chat';
import { fullTextTitleRef } from './full-text-title';
import { type AgyQuotaSnapshot } from './agy-quota-model';
import { hasActiveAgyQuota } from './token-usage-model';
import {
  buildCodexQuotaViewModel,
  formatCodexCreditsValue,
  formatCodexFiveHourReset,
  formatCodexRemainingPct,
  formatCodexWeeklyReset,
  inspectCodexQuotaDue,
  parseCodexQuotaSnapshot,
  pickAccessibleColor,
  type CodexHeaderPillMode,
  type CodexQuotaLang,
  type CodexQuotaSnapshot,
  type CodexQuotaViewModel,
  type ParsedCodexQuota,
  type ParsedCodexQuotaWindow,
} from './codex-quota-model';
import { CodexQuotaFallbackBar } from './CodexModelSourcePicker';
import {
  nextCodexQuotaResetDelayMs,
  type CodexModelSourceProjection,
  type CodexQuotaFallbackBanner,
} from './codex-model-source';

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
    else if (/[A-Z0-9%]/.test(ch)) w += fontSize * 0.62;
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

function resolveParsedInput(quota: ParsedCodexQuota | CodexQuotaSnapshot | null | undefined): ParsedCodexQuota | null {
  if (!quota) return null;
  if ('fiveHour' in quota || 'weekly' in quota) {
    return (quota as ParsedCodexQuota).fiveHour || (quota as ParsedCodexQuota).weekly
      ? (quota as ParsedCodexQuota)
      : null;
  }
  return parseCodexQuotaSnapshot(quota);
}

/**
 * Shared live-view hook: recalculates countdown every 60s and immediately on foreground return,
 * withdraws expired readings at reset time, and fires `onRefreshQuota` once per expiry cycle.
 */
function useCodexQuotaLiveView(
  quota: ParsedCodexQuota | CodexQuotaSnapshot | null | undefined,
  agyQuota: AgyQuotaSnapshot | null | undefined,
  lang: CodexQuotaLang,
  onRefreshQuota?: () => void,
): { view: CodexQuotaViewModel | null; nowMs: number } {
  const parsed = useMemo(
    () => (hasActiveAgyQuota(agyQuota) ? null : resolveParsedInput(quota)),
    [quota, agyQuota],
  );
  const [nowMs, setNowMs] = useState(() => Date.now());
  const onRefreshRef = useRef(onRefreshQuota);
  onRefreshRef.current = onRefreshQuota;
  const lastDueKeyRef = useRef<string | null>(null);

  const hasResetTimer = !!(parsed?.fiveHour?.resets_at || parsed?.weekly?.resets_at);
  const observedKey = parsed?.observed_at ?? null;

  useEffect(() => {
    lastDueKeyRef.current = null;
    setNowMs(Date.now());
  }, [observedKey, parsed?.fiveHour?.resets_at, parsed?.weekly?.resets_at]);

  useEffect(() => {
    if (!hasResetTimer) return;
    const tick = () => setNowMs(Date.now());
    const timer = setInterval(tick, 60_000);
    const delayMs = nextCodexQuotaResetDelayMs(parsed, nowMs);
    const dueTimer = delayMs !== null ? setTimeout(tick, delayMs) : null;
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
      if (dueTimer !== null) clearTimeout(dueTimer);
      appSub?.remove?.();
      doc?.removeEventListener?.('visibilitychange', onVisibility);
    };
  }, [hasResetTimer, parsed, nowMs]);

  const due = useMemo(() => inspectCodexQuotaDue(parsed, nowMs), [parsed, nowMs]);
  useEffect(() => {
    if (due.needsRefresh && due.dueKey && due.dueKey !== lastDueKeyRef.current) {
      lastDueKeyRef.current = due.dueKey;
      onRefreshRef.current?.();
    }
  }, [due.needsRefresh, due.dueKey]);

  const view = useMemo(
    () => buildCodexQuotaViewModel(parsed, nowMs, lang),
    [parsed, nowMs, lang],
  );

  return { view, nowMs };
}

function WindowBlock({
  window,
  isPrimary,
  nowMs,
  lang,
  barFillColor,
  subTextColor,
  testIDPrefix,
}: {
  window: ParsedCodexQuotaWindow;
  isPrimary: boolean;
  nowMs: number;
  lang: CodexQuotaLang;
  barFillColor: string;
  subTextColor: string;
  testIDPrefix: string;
}) {
  const { t } = useTranslation();
  const titleText = t(window.kind === '5h' ? 'codex.quota.window.5h' : 'codex.quota.window.weekly');
  const pctStr = formatCodexRemainingPct(window);
  const remainingLabel = lang === 'en' ? `${pctStr} left` : `剩余 ${pctStr}`;
  const valueText = window.exhausted
    ? `${remainingLabel} · ${t('codex.quota.exhausted')}`
    : remainingLabel;
  const resetText = window.kind === '5h'
    ? formatCodexFiveHourReset(window.resets_at, nowMs, lang)
    : formatCodexWeeklyReset(window.resets_at, nowMs, lang);
  const blockTestId = `${testIDPrefix}-${window.kind}`;
  const widthPct = `${window.remaining_pct}%` as `${number}%`;

  return (
    <View style={styles.windowBlock} testID={blockTestId}>
      <View style={styles.windowHeaderRow}>
        <Text
          style={[styles.windowLabel, { color: subTextColor }]}
          numberOfLines={1}
          testID={`${blockTestId}-label`}
        >
          {titleText}
        </Text>
        <Text
          style={[
            isPrimary ? styles.windowValuePrimary : styles.windowValueSecondary,
            { color: colors.text },
          ]}
          numberOfLines={1}
          testID={`${blockTestId}-pct`}
        >
          {valueText}
        </Text>
      </View>
      <View
        style={[styles.barTrack, { backgroundColor: colors.subtleFill }]}
        testID={`${blockTestId}-bar`}
      >
        <View
          style={[
            styles.barFill,
            {
              width: widthPct,
              backgroundColor: barFillColor,
            },
          ]}
          testID={`${blockTestId}-fill`}
        />
      </View>
      {resetText ? (
        <Text
          style={[styles.resetText, { color: subTextColor }]}
          numberOfLines={1}
          ellipsizeMode="tail"
          testID={`${blockTestId}-reset`}
        >
          {resetText}
        </Text>
      ) : null}
    </View>
  );
}

/**
 * Codex 5h/weekly quota card for `ChatInfoPanel` (`variant="panel"`) and `NodeDetailScreen` (`variant="card"`).
 * Silently returns `null` for non-Codex / legacy / API-key / logged-out / invalid / active-AGY nodes.
 */
export default function CodexQuotaCard({
  quota,
  agyQuota,
  variant = 'card',
  compactSummary = false,
  panelWidth,
  autoExpand = false,
  onAutoExpanded,
  onRefreshQuota,
  modelSource,
  fallbackBanner,
  onOpenFallbackPicker,
  onSwitchToOfficial,
  officialExhausted = false,
  canSwitchToOfficial = false,
  switchBusy = false,
  compactFallback = false,
  testID = 'codex-quota-card',
}: {
  quota: ParsedCodexQuota | CodexQuotaSnapshot | null | undefined;
  /** Provider exclusivity: hidden whenever an active `agy_quota` snapshot is present. */
  agyQuota?: AgyQuotaSnapshot | null;
  variant?: 'card' | 'panel';
  compactSummary?: boolean;
  panelWidth?: number;
  /** When true (opened by clicking desktop header capsule), expands the panel card automatically. */
  autoExpand?: boolean;
  onAutoExpanded?: () => void;
  /** Called once when a window reaches `resets_at` to fetch fresh read-only quota from Hub. */
  onRefreshQuota?: () => void;
  /** #6198 — authoritative Codex model source projection (official vs hub_provider). */
  modelSource?: CodexModelSourceProjection | null;
  /** #6198 — official low/exhausted quota fallback bar (official source ONLY). */
  fallbackBanner?: CodexQuotaFallbackBanner | null;
  onOpenFallbackPicker?: () => void;
  /** #6198 — 1-tap return to official account when currently on a Global Provider. */
  onSwitchToOfficial?: () => void;
  officialExhausted?: boolean;
  canSwitchToOfficial?: boolean;
  switchBusy?: boolean;
  compactFallback?: boolean;
  testID?: string;
}) {
  const { t, language } = useTranslation();
  const lang: CodexQuotaLang = language === 'en' ? 'en' : 'zh';
  const [, setThemeTick] = useState(0);
  const [panelExpanded, setPanelExpanded] = useState(autoExpand);
  const [panelKbFocused, setPanelKbFocused] = useState(false);
  const rootRef = useRef<any>(null);
  const toggleRef = useRef<any>(null);
  const onAutoExpandedRef = useRef(onAutoExpanded);
  onAutoExpandedRef.current = onAutoExpanded;

  useEffect(() => onThemeChange(() => setThemeTick(v => v + 1)), []);

  const { view, nowMs } = useCodexQuotaLiveView(quota, agyQuota, lang, onRefreshQuota);

  useEffect(() => {
    if (variant !== 'panel' || !autoExpand || !view) return;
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
  const creditsText = formatCodexCreditsValue(view.credits, lang);
  const titleText = t('codex.quota.title');

  const isGlobalProviderActive = modelSource?.status === 'hub_provider';
  const activeProviderLabel = modelSource?.providerLabel || modelSource?.providerId || '全局 Provider';

  const renderGlobalProviderNoticeAndReturn = () => {
    if (!isGlobalProviderActive) return null;
    const returnBg = colors.tonalBg;
    const returnTextColor = pickAccessibleColor(colors.accent, returnBg, 4.5, colors.text);
    const returnIconColor = pickAccessibleColor(colors.accent, returnBg, 3, colors.text);
    return (
      <View style={styles.globalSourceBlock} testID={`${testID}-global-source`}>
        <Text
          style={[styles.globalSourceNote, { color: subTextColor }]}
          testID={`${testID}-provider-note`}
        >
          {`本节点使用 ${activeProviderLabel}`}
        </Text>
        {canSwitchToOfficial && onSwitchToOfficial ? (
          <View style={styles.returnActionRow}>
            <Pressable
              testID={`${testID}-return-official`}
              accessibilityRole="button"
              accessibilityLabel={officialExhausted ? '切回官方账号，官方额度仍需等待重置' : '切回官方账号'}
              accessibilityState={{ busy: switchBusy, disabled: switchBusy }}
              disabled={switchBusy}
              onPress={onSwitchToOfficial}
              style={({ pressed, hovered }: any) => [
                styles.returnOfficialBtn,
                {
                  backgroundColor: pressed
                    ? colors.groupedRowPressed
                    : hovered
                      ? colors.rowHover
                      : returnBg,
                  borderColor: colors.border,
                },
                WEB_PRESSABLE_RESET,
              ]}
            >
              {switchBusy ? (
                <ActivityIndicator size="small" color={returnIconColor} testID={`${testID}-return-spinner`} />
              ) : (
                <Ionicons
                  name="return-up-back-outline"
                  size={16}
                  color={returnIconColor}
                  testID={`${testID}-return-icon`}
                />
              )}
              <Text style={[styles.returnOfficialText, { color: returnTextColor }]}>
                {switchBusy ? '切换中…' : '切回官方账号'}
              </Text>
            </Pressable>
            {officialExhausted ? (
              <Text
                style={[styles.returnResetHint, { color: subTextColor }]}
                testID={`${testID}-return-reset-hint`}
              >
                仍需等待重置
              </Text>
            ) : null}
          </View>
        ) : null}
      </View>
    );
  };

  const renderDetailBody = () => (
    <>
      {renderGlobalProviderNoticeAndReturn()}
      {view.fiveHour ? (
        <WindowBlock
          window={view.fiveHour}
          isPrimary
          nowMs={nowMs}
          lang={lang}
          barFillColor={barFillColor}
          subTextColor={subTextColor}
          testIDPrefix={testID}
        />
      ) : null}
      {view.weekly ? (
        <WindowBlock
          window={view.weekly}
          isPrimary={!view.fiveHour}
          nowMs={nowMs}
          lang={lang}
          barFillColor={barFillColor}
          subTextColor={subTextColor}
          testIDPrefix={testID}
        />
      ) : null}
      {creditsText ? (
        <View
          style={[styles.creditsRow, { borderTopColor: colors.border }]}
          testID={`${testID}-credits`}
        >
          <Text style={[styles.creditsLabel, { color: subTextColor }]} numberOfLines={1}>
            {t('codex.quota.creditsLabel')}
          </Text>
          <Text
            style={[styles.creditsValue, { color: subTextColor }]}
            numberOfLines={1}
            testID={`${testID}-credits-value`}
          >
            {creditsText}
          </Text>
        </View>
      ) : null}
    </>
  );

  if (variant === 'panel') {
    const rightSummaryText = panelExpanded
      ? view.plan_label
      : (isGlobalProviderActive ? '官方额度暂不消耗' : view.panelSummary);
    const stackSummary = shouldStackPanelSummary({
      panelWidth,
      compactSummary,
      title: titleText,
      summary: rightSummaryText,
      hasChevron: true,
    });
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
          accessibilityHint={t('codex.quota.togglePanel')}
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
                  testID={panelExpanded ? `${testID}-plan` : `${testID}-panel-summary`}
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
        {!isGlobalProviderActive && fallbackBanner && onOpenFallbackPicker ? (
          <View style={styles.panelFallbackWrap}>
            <CodexQuotaFallbackBar
              banner={fallbackBanner}
              variant="panel"
              compact={compactFallback}
              onPress={onOpenFallbackPicker}
              testID={`${testID}-fallback-bar`}
            />
          </View>
        ) : null}
      </View>
    );
  }

  // Standalone card for NodeDetailScreen (概览 & 模型与运行时)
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
        {view.plan_label ? (
          <Text
            style={[styles.planBadgeText, { color: subTextColor }]}
            numberOfLines={1}
            testID={`${testID}-plan`}
          >
            {view.plan_label}
          </Text>
        ) : null}
      </View>
      <View style={styles.cardBody} testID={`${testID}-body`}>
        {renderDetailBody()}
      </View>
    </View>
  );
}

/**
 * Single desktop chat-header capsule (`剩余 5h 72% · 周 41%` / compact `剩余 5h 72%`).
 * Strictly hidden on phone (`mode === 'hidden'`) and mutually exclusive with `AgyQuotaBadge`.
 * Rendered as a sibling of `chat-header-identity` (never nested inside another button).
 */
export function CodexQuotaBadge({
  quota,
  agyQuota,
  modelSource,
  mode = 'full',
  onPress,
  onRefreshQuota,
  testID = 'chat-header-codex-quota',
}: {
  quota: ParsedCodexQuota | CodexQuotaSnapshot | null | undefined;
  agyQuota?: AgyQuotaSnapshot | null;
  /** #6198 — hidden in desktop chat header when currently on a Global Provider. */
  modelSource?: CodexModelSourceProjection | null;
  mode?: CodexHeaderPillMode;
  onPress: () => void;
  onRefreshQuota?: () => void;
  testID?: string;
}) {
  const { t, language } = useTranslation();
  const lang: CodexQuotaLang = language === 'en' ? 'en' : 'zh';
  const [, setThemeTick] = useState(0);
  const [kbFocused, setKbFocused] = useState(false);
  useEffect(() => onThemeChange(() => setThemeTick(v => v + 1)), []);

  const { view } = useCodexQuotaLiveView(quota, agyQuota, lang, onRefreshQuota);
  if (mode === 'hidden' || !view || modelSource?.status === 'hub_provider') return null;

  const pillText = mode === 'compact' ? view.headerCompactText : view.headerFullText;
  const textColor = pickAccessibleColor(colors.text, colors.subtleFill, 4.5, colors.text);
  const focusColor = pickAccessibleColor(colors.accent, colors.bg, 3, colors.text);
  const a11yLabel = t('codex.quota.headerA11y', { summary: view.a11ySummary });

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

/**
 * First-screen read-only summary pill for `NodeDetailScreen`'s header chip bar (mirrors `AgyQuotaSummaryPill`).
 */
export function CodexQuotaSummaryPill({
  quota,
  agyQuota,
  onRefreshQuota,
  testID = 'node-header-codex-quota',
}: {
  quota: ParsedCodexQuota | CodexQuotaSnapshot | null | undefined;
  agyQuota?: AgyQuotaSnapshot | null;
  onRefreshQuota?: () => void;
  testID?: string;
}) {
  const { language } = useTranslation();
  const lang: CodexQuotaLang = language === 'en' ? 'en' : 'zh';
  const [, setThemeTick] = useState(0);
  useEffect(() => onThemeChange(() => setThemeTick(v => v + 1)), []);

  const { view } = useCodexQuotaLiveView(quota, agyQuota, lang, onRefreshQuota);
  if (!view) return null;

  const textColor = pickAccessibleColor(colors.textSecondary, colors.subtleFill, 4.5, colors.text);

  return (
    <View
      testID={testID}
      accessibilityLabel={view.a11ySummary}
      ref={fullTextTitleRef(view.a11ySummary) as any}
      style={[styles.headerPill, { backgroundColor: colors.subtleFill }]}
    >
      <Text
        selectable={false}
        numberOfLines={1}
        style={[styles.headerPillText, { color: textColor }]}
      >
        {view.headerFullText}
      </Text>
    </View>
  );
}

const makeStyles = () => StyleSheet.create({
  // #6165 single-layer Apple inset rounded card — pixel-for-pixel aligned with ChatInfoPanel & AgyQuotaCard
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
    minHeight: Math.max(48, ds(48)),
    paddingHorizontal: spacing.md + 2,
    paddingVertical: spacing.sm + 2,
    flexDirection: 'row',
    alignItems: 'center',
  },
  panelIconSlot: {
    width: 30,
    height: 30,
    marginRight: spacing.md,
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
    flexShrink: 0,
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
    fontWeight: weight.medium,
    flexShrink: 1,
    minWidth: 0,
  },
  panelLabelStacked: {
    flexShrink: 0,
  },
  panelRight: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    flexShrink: 1,
    minWidth: 0,
  },
  panelRightStacked: {
    maxWidth: '100%',
  },
  panelSummary: {
    fontSize: 13,
    lineHeight: 18,
    fontVariant: ['tabular-nums'],
    flexShrink: 1,
  },
  panelChevron: {
    marginLeft: spacing.xs + 2,
    flexShrink: 0,
  },
  panelInsetSep: {
    height: StyleSheet.hairlineWidth,
    marginLeft: spacing.md + 2 + 30 + spacing.md,
    marginRight: spacing.md + 2,
  },
  panelBody: {
    paddingHorizontal: spacing.md + 2,
    paddingVertical: 12,
    gap: 16,
  },
  // Standalone card for NodeDetailScreen
  card: {
    borderRadius: radius.surface,
    borderWidth: StyleSheet.hairlineWidth,
    paddingHorizontal: spacing.md + 2,
    paddingVertical: spacing.sm + 4,
    gap: 12,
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
    flexShrink: 1,
    minWidth: 0,
  },
  cardTitle: {
    fontSize: typeScale.body,
    fontWeight: weight.strong,
    flexShrink: 1,
  },
  planBadgeText: {
    fontSize: 13,
    lineHeight: 18,
    fontWeight: weight.medium,
    flexShrink: 0,
  },
  cardBody: {
    gap: 16,
  },
  // Window metrics
  windowBlock: {
    gap: 6,
  },
  windowHeaderRow: {
    flexDirection: 'row',
    alignItems: 'baseline',
    justifyContent: 'space-between',
    gap: spacing.sm,
    flexWrap: 'wrap',
  },
  windowLabel: {
    fontSize: 13,
    lineHeight: 18,
    flexShrink: 1,
  },
  windowValuePrimary: {
    fontSize: 18,
    lineHeight: 24,
    fontWeight: weight.strong,
    fontVariant: ['tabular-nums'],
    flexShrink: 0,
  },
  windowValueSecondary: {
    fontSize: 15,
    lineHeight: 20,
    fontWeight: weight.strong,
    fontVariant: ['tabular-nums'],
    flexShrink: 0,
  },
  barTrack: {
    height: 4,
    borderRadius: radius.pill,
    overflow: 'hidden',
  },
  barFill: {
    height: '100%',
    borderRadius: radius.pill,
  },
  resetText: {
    fontSize: 12,
    lineHeight: 16,
    fontVariant: ['tabular-nums'],
  },
  creditsRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: spacing.sm,
    borderTopWidth: StyleSheet.hairlineWidth,
    paddingTop: 10,
  },
  creditsLabel: {
    fontSize: 12,
    lineHeight: 16,
  },
  creditsValue: {
    fontSize: 12,
    lineHeight: 16,
    fontVariant: ['tabular-nums'],
  },
  // Desktop header capsule (#88199 + #6163 cadence)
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
    borderRadius: radius.pill,
    paddingHorizontal: 10,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    flexShrink: 0,
  },
  headerPillText: {
    fontSize: 13,
    lineHeight: 18,
    fontWeight: weight.medium,
    fontVariant: ['tabular-nums'],
  },
  // #6198 — Global Provider active note + 1-tap return to official account + panel fallback bar wrapper
  globalSourceBlock: {
    gap: spacing.sm,
  },
  globalSourceNote: {
    fontSize: 13,
    lineHeight: 18,
  },
  returnActionRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    gap: spacing.sm,
  },
  returnOfficialBtn: {
    minHeight: 44,
    paddingHorizontal: spacing.md,
    borderRadius: radius.control,
    borderWidth: 1,
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.xs,
  },
  returnOfficialText: {
    fontSize: 13,
    lineHeight: 18,
    fontWeight: weight.strong,
  },
  returnResetHint: {
    fontSize: 12,
    lineHeight: 16,
  },
  panelFallbackWrap: {
    paddingHorizontal: spacing.md + 2,
    paddingBottom: spacing.sm + 4,
  },
});

let styles = makeStyles();
onThemeChange(() => { styles = makeStyles(); });
