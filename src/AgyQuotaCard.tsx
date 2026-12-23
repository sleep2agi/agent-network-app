// #6022 / #6027 — Antigravity (`agy`) 周额度与 5 小时剩余额度极简可视化卡片 + 轻量胶囊。
//
// 设计原则（方案 A：苹果 / 微信极简风）：
//   - 克制、留白清晰、明暗主题自动适配；高度压缩约 60%，移动端不再吃掉半屏。
//   - 去掉厚重图标与工业深绿条：4px 超细圆角进度条 + 低饱和薄荷绿 / 琥珀黄 / 珊瑚红语义色。
//   - 当前活跃分组左右双列展示（周额度 + 5 小时）；非活跃分组默认折叠为底部单行弱提示，点击可展开明细。
//   - 仅当存在有效 `agy_quota` 快照时渲染；老节点 / 非 agy 节点静默返回 null，不占位不闪烁。
import { useEffect, useState } from 'react';
import { Platform, Pressable, StyleSheet, View } from 'react-native';
import { Text } from './ui-text';
import { Ionicons } from './icons';
import { colors, onThemeChange, radius, spacing, themeMode, type as typeScale, weight } from './theme';
import { shadowOnly } from './elevation';
import { ds, uiScale } from './ui-scale';
import { useTranslation } from './i18n-react';
import { useShowModelInfo } from './model-display-prefs';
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
  shortenAgyGroupName,
  type AgyQuotaBucket,
  type AgyQuotaSnapshot,
  type AgyQuotaTone,
} from './agy-quota-model';

/** Matches ChatInfoPanel's row height (≥ 48dp touch target). */
const PANEL_ROW_MIN = Math.max(48, ds(48));

const WEB_PRESSABLE_RESET = Platform.OS === 'web'
  ? ({ outlineStyle: 'none', WebkitTapHighlightColor: 'transparent' } as any)
  : null;

const webFocusRing = (focused: boolean) => (
  focused && Platform.OS === 'web'
    ? ({ boxShadow: `inset 0 0 0 2px ${colors.accent}` } as any)
    : null
);

function isKeyboardFocusEvent(e: any): boolean {
  if (Platform.OS !== 'web') return true;
  const el = e?.currentTarget ?? e?.target ?? e?.nativeEvent?.target;
  return typeof el?.matches === 'function' ? el.matches(':focus-visible') : true;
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
  indicatorPx: number;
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
  return titlePx + spacing.sm + opts.indicatorPx + summaryPx > avail;
}

/** Panel-only WCAG AA status dot color (≥ 3:1 against colors.card in all 10 theme palettes). */
function panelQuotaDotColor(tone: AgyQuotaTone): string {
  if (tone === 'critical') return colors.failed;
  if (tone === 'warning') return colors.blocked;
  return quotaToneColor('healthy');
}

/** Panel-only WCAG AA small-text color (≥ 4.5:1 against colors.card in all 10 theme palettes). */
function panelQuotaTextColor(tone: AgyQuotaTone, fallback: string = colors.textSecondary): string {
  if (tone === 'critical') return colors.failed;
  if (tone === 'warning') return themeMode() === 'dark' ? colors.blocked : colors.text;
  return fallback;
}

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
  flat = false,
  indented = false,
}: {
  bucket: AgyQuotaBucket;
  language: 'zh' | 'en';
  testIDPrefix: string;
  flat?: boolean;
  indented?: boolean;
}) {
  const { t } = useTranslation();
  const pct = Math.round(bucket.remaining_pct);
  const tone = agyQuotaTone(pct);
  const barColor = quotaToneColor(tone);
  const reset = formatAgyQuotaCompactReset(bucket.reset_at, Date.now(), language);
  const pctColor = flat
    ? panelQuotaTextColor(tone, colors.text)
    : (tone === 'healthy' ? colors.text : barColor);
  const labelKey = bucket.window === 'weekly' ? 'agy.quota.window.weekly' : 'agy.quota.window.5hShort';

  return (
    <View
      style={flat ? [styles.metricCellFlat, indented && styles.metricCellFlatIndented] : [styles.metricCell, { backgroundColor: colors.subtleFill }]}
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
  flat = false,
}: {
  buckets: readonly AgyQuotaBucket[];
  language: 'zh' | 'en';
  testIDPrefix: string;
  flat?: boolean;
}) {
  return (
    <View style={flat ? styles.metricRowFlat : styles.metricRow}>
      {buckets.map((bucket, idx) => (
        <View key={bucket.id} style={styles.metricSlot}>
          {flat && idx > 0 ? <View style={[styles.metricColDivider, { backgroundColor: colors.border }]} /> : null}
          <MetricCell
            bucket={bucket}
            language={language}
            testIDPrefix={testIDPrefix}
            flat={flat}
            indented={flat && idx > 0}
          />
        </View>
      ))}
    </View>
  );
}

export default function AgyQuotaCard({
  quota,
  variant = 'card',
  compactSummary = false,
  panelWidth,
  onOpenLogin,
  onRelogin,
  reloginLabel,
  testID = 'agy-quota-card',
}: {
  quota: AgyQuotaSnapshot | null | undefined;
  /** 'card' for NodeDetailScreen; 'panel' for ChatInfoPanel inset rounded collapsible card. */
  variant?: 'card' | 'panel';
  /** In ultra-narrow drawers (< 340px), condense panel summary to weekly pct only. */
  compactSummary?: boolean;
  /** Optional ChatInfoPanel effective width used to avoid squeezing title/summary/chevron. */
  panelWidth?: number;
  /** Optional sign-in trigger rendered when `status === 'needs_login'`. */
  onOpenLogin?: () => void;
  /** #6115 — Optional one-click relogin / switch-account action rendered cleanly in card header & needs_login state. */
  onRelogin?: () => void;
  /** Optional custom label override for the relogin / switch-account button. */
  reloginLabel?: string;
  testID?: string;
}) {
  const { t, language } = useTranslation();
  const showModelInfo = useShowModelInfo();
  const [, setThemeTick] = useState(0);
  const [panelExpanded, setPanelExpanded] = useState(false);
  const [panelKbFocused, setPanelKbFocused] = useState(false);
  const [expandedSecondary, setExpandedSecondary] = useState<Record<string, boolean>>({});
  const [focusedSecondary, setFocusedSecondary] = useState<string | null>(null);
  const [reloginKbFocused, setReloginKbFocused] = useState(false);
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

  const primaryLabel = showModelInfo && primary ? shortenAgyGroupName(primary.name) : null;
  const loginAction = onRelogin ?? onOpenLogin;
  const headerReloginLabel = reloginLabel ?? t(parsed.status === 'needs_login' ? 'agy.quota.relogin' : 'agy.quota.switchAccount');
  const needsLoginActionLabel = reloginLabel ?? t(onRelogin ? 'agy.quota.relogin' : 'agy.quota.openLogin');

  const renderOkDetailContent = (flat: boolean) => (primary ? (
    <View style={styles.groupsWrap} testID={`${testID}-groups`}>
      <View testID={`${testID}-group-0`}>
        <MetricRow
          buckets={primary.buckets}
          language={language}
          testIDPrefix={`${testID}-g0`}
          flat={flat}
        />
      </View>
      {showModelInfo && secondary.map((group, sIdx) => {
        const groupIndex = sIdx + 1;
        const isOpen = expandedSecondary[group.name] === true;
        const collapsed = formatAgyQuotaCollapsedGroup(group, language);
        const warnColor = flat
          ? panelQuotaTextColor(collapsed.tone, colors.textSecondary)
          : (collapsed.tone === 'healthy' ? colors.textMuted : quotaToneColor(collapsed.tone));
        return (
          <View
            key={group.name}
            style={[styles.secondaryBlock, { borderTopColor: colors.border }]}
            testID={`${testID}-group-${groupIndex}`}
          >
            <Pressable
              accessibilityRole="button"
              accessibilityState={{ expanded: isOpen }}
              aria-expanded={isOpen}
              accessibilityLabel={t('agy.quota.toggleGroup', { group: group.name })}
              onPress={() => toggleSecondary(group.name)}
              onFocus={(e: any) => setFocusedSecondary(isKeyboardFocusEvent(e) ? group.name : null)}
              onBlur={() => setFocusedSecondary(prev => (prev === group.name ? null : prev))}
              hitSlop={4}
              testID={`${testID}-group-${groupIndex}-toggle`}
              style={({ pressed }: any) => {
                const showFocus = flat && focusedSecondary === group.name;
                return [
                  styles.secondaryRow,
                  flat && styles.secondaryRowPanel,
                  flat && WEB_PRESSABLE_RESET,
                  showFocus && { backgroundColor: colors.tonalBg },
                  webFocusRing(showFocus),
                  pressed && { opacity: 0.7 },
                ];
              }}
            >
              <Text
                style={[
                  styles.secondarySummary,
                  { color: collapsed.tone === 'healthy' ? (flat ? colors.textSecondary : colors.textMuted) : warnColor },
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
                  flat={flat}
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
        flat={flat}
      />
    </View>
  ) : (
    <Text style={[styles.noticeText, { color: colors.textMuted }]} testID={`${testID}-empty`}>
      {t('agy.quota.emptyBuckets')}
    </Text>
  ));

  // #6145 / #6165 — Inset rounded card matching ChatInfoPanel.styles.groupCard / row pixel-for-pixel.
  if (variant === 'panel') {
    const titleText = t('agy.quota.title');
    const panelLeftIcon = (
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
          <Ionicons name="speedometer-outline" size={16} color={colors.accent} />
        </View>
      </View>
    );

    if (parsed.status === 'needs_login') {
      const rightText = loginAction ? t('agy.quota.statusLoginAction') : t('agy.quota.statusNeedsLogin');
      const stackNeedsLogin = shouldStackPanelSummary({
        panelWidth,
        compactSummary,
        title: titleText,
        summary: rightText,
        hasChevron: !!loginAction,
        indicatorPx: 12,
      });
      // #6165 DoD #3: never use colors.blocked directly as small text on light card (3.19:1 < 4.5:1);
      // warning color stays on the status dot (≥ 3:1), login text falls back to high-contrast colors.text.
      const loginTextColor = colors.text;
      const rowInner = (
        <>
          {panelLeftIcon}
          <View style={[styles.panelMain, stackNeedsLogin && styles.panelMainStacked]}>
            <Text
              style={[styles.panelLabel, stackNeedsLogin && styles.panelLabelStacked, { color: colors.text }]}
              numberOfLines={stackNeedsLogin ? 2 : 1}
              testID={`${testID}-panel-title`}
            >
              {titleText}
            </Text>
            <View style={[styles.panelRight, stackNeedsLogin && styles.panelRightStacked]}>
              <View style={[styles.panelDot, { backgroundColor: colors.blocked }]} testID={`${testID}-status-dot`} />
              <Text
                style={[styles.panelSummary, { color: loginTextColor }]}
                numberOfLines={stackNeedsLogin ? 2 : 1}
                testID={`${testID}-panel-summary`}
              >
                {rightText}
              </Text>
            </View>
          </View>
          {loginAction ? (
            <Ionicons
              name="chevron-forward"
              size={16}
              color={colors.textMuted}
              style={styles.panelChevron}
              testID={`${testID}-panel-chevron`}
            />
          ) : null}
        </>
      );
      return (
        <View
          testID={testID}
          style={[styles.panelGroup, { backgroundColor: colors.card, borderColor: colors.border }]}
        >
          {loginAction ? (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={needsLoginActionLabel}
              onPress={loginAction}
              onFocus={(e: any) => setPanelKbFocused(isKeyboardFocusEvent(e))}
              onBlur={() => setPanelKbFocused(false)}
              testID={`${testID}-login-btn`}
              style={({ pressed }: any) => [
                styles.panelRow,
                WEB_PRESSABLE_RESET,
                panelKbFocused && { backgroundColor: colors.tonalBg },
                webFocusRing(panelKbFocused),
                pressed && { backgroundColor: colors.groupedRowPressed },
              ]}
            >
              {rowInner}
            </Pressable>
          ) : (
            <View style={styles.panelRow} testID={`${testID}-needs-login`}>
              {rowInner}
            </View>
          )}
        </View>
      );
    }

    if (parsed.status === 'unavailable') {
      const unavailText = t('agy.quota.statusUnavailable');
      const stackUnavail = shouldStackPanelSummary({
        panelWidth,
        compactSummary,
        title: titleText,
        summary: unavailText,
        hasChevron: false,
        indicatorPx: 0,
      });
      return (
        <View
          testID={testID}
          style={[styles.panelGroup, { backgroundColor: colors.card, borderColor: colors.border }]}
        >
          <View style={styles.panelRow} testID={`${testID}-unavailable`}>
            {panelLeftIcon}
            <View style={[styles.panelMain, stackUnavail && styles.panelMainStacked]}>
              <Text
                style={[styles.panelLabel, stackUnavail && styles.panelLabelStacked, { color: colors.text }]}
                numberOfLines={stackUnavail ? 2 : 1}
                testID={`${testID}-panel-title`}
              >
                {titleText}
              </Text>
              <View style={[styles.panelRight, stackUnavail && styles.panelRightStacked]}>
                <Text
                  style={[styles.panelSummary, { color: colors.textSecondary }]}
                  numberOfLines={stackUnavail ? 2 : 1}
                  testID={`${testID}-panel-summary`}
                >
                  {unavailText}
                </Text>
              </View>
            </View>
          </View>
        </View>
      );
    }

    const panelSummary = compactSummary
      ? formatAgyQuotaBadge(parsed, { compact: true, lang: language, showModelInfo })
      : (formatAgyQuotaHeaderSummary(parsed, { lang: language, showModelInfo })
        ?? formatAgyQuotaBadge(parsed, { compact: true, lang: language, showModelInfo }));
    const dotColor = panelSummary ? panelQuotaDotColor(panelSummary.tone) : null;
    const summaryTextColor = panelSummary
      ? panelQuotaTextColor(panelSummary.tone, colors.textSecondary)
      : colors.textSecondary;
    const stackOkSummary = shouldStackPanelSummary({
      panelWidth,
      compactSummary,
      title: titleText,
      summary: panelSummary?.text,
      hasChevron: true,
      indicatorPx: dotColor ? 12 : 0,
    });

    return (
      <View
        testID={testID}
        style={[styles.panelGroup, { backgroundColor: colors.card, borderColor: colors.border }]}
      >
        <Pressable
          accessibilityRole="button"
          accessibilityState={{ expanded: panelExpanded }}
          aria-expanded={panelExpanded}
          accessibilityLabel={t('agy.quota.togglePanel')}
          onPress={() => setPanelExpanded(v => !v)}
          onFocus={(e: any) => setPanelKbFocused(isKeyboardFocusEvent(e))}
          onBlur={() => setPanelKbFocused(false)}
          testID={`${testID}-panel-toggle`}
          style={({ pressed }: any) => [
            styles.panelRow,
            WEB_PRESSABLE_RESET,
            panelKbFocused && { backgroundColor: colors.tonalBg },
            webFocusRing(panelKbFocused),
            pressed && { backgroundColor: colors.groupedRowPressed },
          ]}
        >
          {panelLeftIcon}
          <View style={[styles.panelMain, stackOkSummary && styles.panelMainStacked]}>
            <Text
              style={[styles.panelLabel, stackOkSummary && styles.panelLabelStacked, { color: colors.text }]}
              numberOfLines={stackOkSummary ? 2 : 1}
              testID={`${testID}-panel-title`}
            >
              {titleText}
            </Text>
            {panelSummary ? (
              <View style={[styles.panelRight, stackOkSummary && styles.panelRightStacked]}>
                {dotColor ? <View style={[styles.panelDot, { backgroundColor: dotColor }]} testID={`${testID}-status-dot`} /> : null}
                <Text
                  style={[styles.panelSummary, { color: summaryTextColor }]}
                  numberOfLines={stackOkSummary ? 2 : 1}
                  ellipsizeMode="tail"
                  testID={`${testID}-panel-summary`}
                >
                  {panelSummary.text}
                </Text>
              </View>
            ) : null}
          </View>
          <Ionicons
            name={panelExpanded ? 'chevron-up' : 'chevron-down'}
            size={16}
            color={colors.textMuted}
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
              {primaryLabel || observedAge || onRelogin ? (
                <View style={styles.panelMetaRow}>
                  {primaryLabel ? (
                    <Text style={[styles.groupCaption, { color: colors.textMuted }]} numberOfLines={1} testID={`${testID}-primary-name`}>
                      {primaryLabel}
                    </Text>
                  ) : <View />}
                  <View style={styles.headerRight}>
                    {observedAge ? (
                      <Text style={[styles.observed, { color: colors.textMuted }]} numberOfLines={1} testID={`${testID}-observed`}>
                        {observedAge}
                      </Text>
                    ) : null}
                    {onRelogin ? (
                      <Pressable
                        testID={`${testID}-relogin-btn`}
                        accessibilityRole="button"
                        hitSlop={6}
                        onPress={onRelogin}
                        onFocus={(e: any) => setReloginKbFocused(isKeyboardFocusEvent(e))}
                        onBlur={() => setReloginKbFocused(false)}
                        style={({ pressed }: any) => [
                          styles.reloginBtn,
                          styles.reloginBtnPanel,
                          WEB_PRESSABLE_RESET,
                          { backgroundColor: colors.subtleFill },
                          webFocusRing(reloginKbFocused),
                          pressed && { opacity: 0.7 },
                        ]}
                      >
                        <Text style={[styles.reloginBtnText, { color: colors.accent }]} numberOfLines={1}>
                          {headerReloginLabel}
                        </Text>
                      </Pressable>
                    ) : null}
                  </View>
                </View>
              ) : null}
              {parsed.account ? (
                <View style={[styles.accountRow, styles.accountRowPanel]}>
                  <Ionicons name="person-circle-outline" size={12} color={colors.textMuted} style={styles.accountIcon} />
                  <Text
                    style={[styles.accountText, { color: colors.textSecondary }]}
                    numberOfLines={1}
                    ellipsizeMode="middle"
                    testID={`${testID}-account`}
                  >
                    {parsed.account}
                  </Text>
                </View>
              ) : null}
              {renderOkDetailContent(true)}
            </View>
          </>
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
          {primaryLabel ? (
            <Text style={[styles.groupCaption, { color: colors.textMuted }]} numberOfLines={1} ellipsizeMode="tail" testID={`${testID}-primary-name`}>
              {primaryLabel}
            </Text>
          ) : null}
        </View>
        {observedAge || (onRelogin && parsed.status !== 'needs_login') ? (
          <View style={styles.headerRight}>
            {observedAge ? (
              <Text style={[styles.observed, { color: colors.textMuted }]} numberOfLines={1} testID={`${testID}-observed`}>
                {observedAge}
              </Text>
            ) : null}
            {onRelogin && parsed.status !== 'needs_login' ? (
              <Pressable
                testID={`${testID}-relogin-btn`}
                accessibilityRole="button"
                hitSlop={6}
                onPress={onRelogin}
                style={({ pressed }) => [
                  styles.reloginBtn,
                  { backgroundColor: colors.subtleFill },
                  pressed && { opacity: 0.7 },
                ]}
              >
                <Text style={[styles.reloginBtnText, { color: colors.accent }]} numberOfLines={1}>
                  {headerReloginLabel}
                </Text>
              </Pressable>
            ) : null}
          </View>
        ) : null}
      </View>

      {parsed.account ? (
        <View style={styles.accountRow}>
          <Ionicons name="person-circle-outline" size={12} color={colors.textMuted} style={styles.accountIcon} />
          <Text
            style={[styles.accountText, { color: colors.textSecondary }]}
            numberOfLines={1}
            ellipsizeMode="middle"
            testID={`${testID}-account`}
          >
            {parsed.account}
          </Text>
        </View>
      ) : null}

      {parsed.status === 'needs_login' ? (
        <View style={styles.noticeWrap} testID={`${testID}-needs-login`}>
          <View style={styles.noticeRow}>
            <Ionicons name="log-in-outline" size={15} color={colors.blocked} style={styles.noticeIcon} />
            <Text style={[styles.noticeText, { color: colors.textSecondary }]}>
              {t('agy.quota.needsLogin')}
            </Text>
          </View>
          {loginAction ? (
            <Pressable
              testID={`${testID}-login-btn`}
              accessibilityRole="button"
              onPress={loginAction}
              style={({ pressed }) => [
                styles.actionBtn,
                {
                  borderColor: colors.blocked + '66',
                  backgroundColor: pressed ? colors.blocked + '24' : colors.blocked + '14',
                },
              ]}
            >
              <Text style={[styles.actionBtnText, { color: colors.blocked }]}>
                {needsLoginActionLabel}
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

      {parsed.status === 'ok' ? renderOkDetailContent(false) : null}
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
  const showModelInfo = useShowModelInfo();
  const [, setThemeTick] = useState(0);
  useEffect(() => onThemeChange(() => setThemeTick(v => v + 1)), []);

  const badge = formatAgyQuotaBadge(quota, { compact, lang: language, showModelInfo });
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
  const showModelInfo = useShowModelInfo();
  const [, setThemeTick] = useState(0);
  useEffect(() => onThemeChange(() => setThemeTick(v => v + 1)), []);

  const summary = formatAgyQuotaHeaderSummary(quota, { lang: language, showModelInfo });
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
    flexShrink: 0,
  },
  panelLabelStacked: {
    flexShrink: 1,
  },
  panelRight: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'flex-end',
    gap: 6,
    flexShrink: 1,
    minWidth: 0,
  },
  panelRightStacked: {
    justifyContent: 'flex-start',
    alignSelf: 'stretch',
  },
  panelDot: {
    width: 6,
    height: 6,
    borderRadius: radius.pill,
    flexShrink: 0,
  },
  panelSummary: {
    fontSize: 13,
    lineHeight: 18,
    fontVariant: ['tabular-nums'],
    flexShrink: 1,
  },
  panelChevron: {
    marginLeft: 6,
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
    gap: 8,
  },
  panelMetaRow: {
    flexDirection: 'row',
    alignItems: 'baseline',
    justifyContent: 'space-between',
    gap: spacing.sm,
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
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
  headerRight: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    flexShrink: 0,
  },
  reloginBtn: {
    paddingHorizontal: 7,
    paddingVertical: 2,
    borderRadius: radius.sm,
    flexShrink: 0,
  },
  reloginBtnPanel: {
    minHeight: 44,
    minWidth: 44,
    paddingHorizontal: spacing.md,
    alignItems: 'center',
    justifyContent: 'center',
  },
  reloginBtnText: {
    fontSize: 11,
    fontWeight: weight.strong,
  },
  accountRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    minWidth: 0,
    marginTop: -4,
  },
  accountRowPanel: {
    marginTop: 0,
  },
  accountIcon: {
    flexShrink: 0,
  },
  accountText: {
    fontSize: 11.5,
    lineHeight: 15,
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
  metricRowFlat: {
    flexDirection: 'row',
    alignItems: 'stretch',
  },
  metricSlot: {
    flex: 1,
    minWidth: 0,
    flexDirection: 'row',
    alignItems: 'stretch',
  },
  metricColDivider: {
    width: StyleSheet.hairlineWidth,
    marginVertical: 2,
    opacity: 0.75,
  },
  metricCell: {
    flex: 1,
    minWidth: 0,
    borderRadius: radius.md,
    paddingHorizontal: 10,
    paddingVertical: 8,
    gap: 5,
  },
  metricCellFlat: {
    flex: 1,
    minWidth: 0,
    paddingRight: spacing.md,
    paddingVertical: 2,
    gap: 5,
  },
  metricCellFlatIndented: {
    paddingLeft: spacing.md,
    paddingRight: 0,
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
  secondaryRowPanel: {
    minHeight: 44,
    paddingVertical: 10,
    borderRadius: radius.item,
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
