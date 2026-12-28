import { useChatTheme } from './chat-theme';
import { AppSwitch } from './AppSwitch';
// 聊天信息:会话页右上角「⋯」打开。行的取舍在 chat-info-model.ts,这里只画。
//
//   drawer — 桌面 / 安卓双栏:盖在聊天窗格上的右侧抽屉(不是 Modal,只盖这个窗格);
//            Esc(web)、点左侧遮罩、安卓返回键关闭。
//   page   — 手机单栏:推进来的一整页(Modal,自己的窗口 ⇒ useModalSafePadding),‹ / 系统返回关闭;
//            web 导出里再压一条 history,让浏览器「后退」也只关这一页。
import { Fragment, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { ActivityIndicator, BackHandler, Modal, Platform, Pressable, ScrollView, StyleSheet, View } from 'react-native';
import { isHarmonyShell, registerHarmonyBackHandler } from './harmony-bridge';
import { useEdgeSwipeBackBlock } from './edge-swipe-back-store';
import { Text } from './ui-text';
import { useTranslation } from './i18n-react';
import './i18n-chat';
import { Ionicons } from './icons';
import AliasAvatar from './AliasAvatar';
import DialogFrame from './DialogFrame';
import { computeProfilePopoverPosition, type ProfileCardAnchorRect } from './profile-card-model';
import MobileWindowGlow from './MobileWindowGlow';
import { mobileGlowActive } from './glow-mode';
import { useModalSafePadding } from './safe-area-runtime';
import { colors as appColors, radius, spacing, themeMode, type, weight } from './theme';
import { ds, uiScale } from './ui-scale';
import {
  chatInfoDrawerWidth,
  chatInfoGroupTitleKey,
  chatInfoRowVisual,
  resolveChatInfoStatusTone,
  type ChatInfoPresentation,
  type ChatInfoRow,
  type ChatInfoRowKey,
  type ChatInfoStatusTone,
} from './chat-info-model';
import AgyQuotaCard from './AgyQuotaCard';
import CodexQuotaCard from './CodexQuotaCard';
import GrokQuotaCard from './GrokQuotaCard';
import TokenUsageCard from './TokenUsageCard';
import NodeSessionControl from './NodeSessionControl';
import { ContextRingSvg } from './TokenUsageCharts';
import { resolveContextReadingStatus } from './token-usage-viz-model';
import type { SessionControlTarget } from './node-session-control';
import type { AgyQuotaSnapshot, HubConfig } from './api';
import {
  buildCodexQuotaViewModel,
  pickAccessibleColor,
  type ParsedCodexQuota,
} from './codex-quota-model';
import type {
  CodexModelSourceProjection,
  CodexQuotaFallbackBanner,
} from './codex-model-source';
import type { ParsedGrokQuota } from './grok-quota-model';
import type { NodeTokenUsageSummary, OpencodeUsageSnapshot } from './token-usage-model';
import { elevated, shadowOnly } from './elevation';

/** 行高下限:手指目标 48 dp,界面密度调大时跟着变高。 */
const ROW_MIN = Math.max(48, ds(48));

export const chatInfoRowTestId = (key: ChatInfoRowKey) => `chat-info-row-${key.replace(':', '-')}`;

const WEB_PRESSABLE_RESET = Platform.OS === 'web'
  ? ({ outlineStyle: 'none', WebkitTapHighlightColor: 'transparent' } as any)
  : null;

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

function shouldStackContextSummary(opts: {
  panelWidth: number;
  title: string;
  summary: string;
  indicatorPx: number;
}): boolean {
  const fm = uiScale().fontMultiplier;
  const effectiveW = opts.panelWidth > 0 ? opts.panelWidth : 360;
  const cardInner = effectiveW - spacing.lg * 2 - 2 - (spacing.md + 2) * 2;
  const avail = cardInner - 30 - spacing.md - 22;
  const titlePx = estimateInlineTextPx(opts.title, type.body * fm);
  const summaryPx = estimateInlineTextPx(opts.summary, 13 * fm);
  return titlePx + spacing.sm + opts.indicatorPx + summaryPx > avail;
}

export default function ChatInfoPanel({
  visible,
  presentation,
  groups,
  alias,
  subtitle,
  statusTone,
  profileMeta,
  paneWidth,
  headerHeight,
  onClose: onCloseProp,
  onDismiss,
  onRow,
  agyQuota,
  codexQuota,
  autoExpandCodexQuota,
  onCodexQuotaAutoExpanded,
  onRefreshCodexQuota,
  codexModelSource,
  codexFallbackBanner,
  onOpenCodexFallbackPicker,
  onSwitchCodexToOfficial,
  codexOfficialExhausted,
  canSwitchCodexToOfficial,
  codexSourceSwitchBusy,
  grokQuota,
  autoExpandGrokQuota,
  onGrokQuotaAutoExpanded,
  onRefreshGrokQuota,
  tokenUsage,
  opencodeUsage,
  runtime,
  cfg,
  nodeId,
  networkId,
  onOpenAgyLogin,
  onOpenContextDetails,
  sessionControlTarget,
  identity,
  cardSlot,
  parallelSettings,
  suppressDismiss,
}: {
  visible: boolean;
  presentation: ChatInfoPresentation;
  groups: ChatInfoRow[][];
  alias: string;
  subtitle?: string;
  statusTone?: ChatInfoStatusTone | null;
  profileMeta?: string | null;
  paneWidth: number;
  /** Drawer: the chat header's height, so the drawer's title bar ends on the same line. */
  headerHeight?: number;
  onClose: () => void;
  onDismiss?: () => void;
  onRow: (row: ChatInfoRow) => void;
  /** #6022 — optional Antigravity quota snapshot shown adjacent to the top node/agyLogin group. */
  agyQuota?: AgyQuotaSnapshot | null;
  /** #5937 — optional Codex 5h/weekly quota snapshot (mutually exclusive with agyQuota by provider). */
  codexQuota?: ParsedCodexQuota | null;
  /** #5937 — auto-expand CodexQuotaCard when opened directly from the desktop header capsule. */
  autoExpandCodexQuota?: boolean;
  onCodexQuotaAutoExpanded?: () => void;
  /** #5937 — read-only refresh trigger when a Codex quota window reaches resets_at. */
  onRefreshCodexQuota?: () => void;
  /** #6198 — Codex official ↔ Global Provider source projection, fallback bar & 1-tap return action. */
  codexModelSource?: CodexModelSourceProjection | null;
  codexFallbackBanner?: CodexQuotaFallbackBanner | null;
  onOpenCodexFallbackPicker?: () => void;
  onSwitchCodexToOfficial?: () => void;
  codexOfficialExhausted?: boolean;
  canSwitchCodexToOfficial?: boolean;
  codexSourceSwitchBusy?: boolean;
  /** #6174 — optional Grok honest quota snapshot (mutually exclusive with AGY/Codex by provider). */
  grokQuota?: ParsedGrokQuota | null;
  autoExpandGrokQuota?: boolean;
  onGrokQuotaAutoExpanded?: () => void;
  onRefreshGrokQuota?: () => void;
  /** #6045 — optional Hub token usage & OpenCode V2 context snapshot (hidden when agyQuota is active). */
  tokenUsage?: NodeTokenUsageSummary | null;
  opencodeUsage?: OpencodeUsageSnapshot | null;
  /** #6149 — runtime identifier used to distinguish "暂无上下文读数" vs "不支持". */
  runtime?: string | null;
  cfg?: HubConfig | null;
  nodeId?: string | null;
  networkId?: string | null;
  onOpenAgyLogin?: () => void;
  /** #6149 — opens the shared ChatContextPopover from the quota/usage section. */
  onOpenContextDetails?: () => void;
  /** #6149 — OpenCode original-session control target (inset card hidden when null). */
  sessionControlTarget?: SessionControlTarget | null;
  /** Sender profile mode: omit conversation actions entirely. Labels are localized by the caller. */
  identity?: {
    anchor: ProfileCardAnchorRect | null;
    loading: boolean;
    avatar: ReactNode;
    name: string;
    handle?: string;
    current: boolean;
    facts?: { role: string; department: string };
    status?: string;
    message?: { label: string; onPress: () => void };
    retry?: { label: string; onPress: () => void };
  };
  /** 发送者面板里追加的一块内容（#6140 数字员工名片）；不传 = 不画。 */
  cardSlot?: ReactNode;
  parallelSettings?: ReactNode;
  /** True when a child modal (e.g. GrokLoginModal) sits above ChatInfoPanel so Esc / outside clicks never dismiss the panel underneath. */
  suppressDismiss?: boolean;
}) {
  const { colors, mode: chatMode } = useChatTheme();
  const safe = useModalSafePadding('fullScreen');
  const { t } = useTranslation();
  const styles = useMemo(() => makeStyles(colors, chatMode), [colors, chatMode]);
  const suppressDismissRef = useRef(!!suppressDismiss);
  suppressDismissRef.current = !!suppressDismiss;
  const onClose = () => { if (!suppressDismissRef.current) onCloseProp(); };
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;
  const drawer = presentation === 'drawer';
  const drawerRef = useRef<any>(null);
  const drawerRoot = useRef<View>(null);
  const senderOpen = visible && drawer && !!identity;
  const senderAnchor = senderOpen ? identity?.anchor : null;
  useLayoutEffect(() => {
    if (!senderOpen || Platform.OS !== 'web' || typeof document === 'undefined') return;
    const trigger = document.activeElement;
    if (!(trigger instanceof HTMLElement) || !trigger.matches(':focus-visible')) return;
    drawerRef.current?.focus({ preventScroll: true });
    return () => { if (trigger.isConnected) trigger.focus({ preventScroll: true }); };
  }, [senderOpen]);
  const [senderPosition, setSenderPosition] = useState<{ left: number; top: number } | null>(null);
  useLayoutEffect(() => {
    if (!senderAnchor || Platform.OS !== 'web') return;
    const root = drawerRoot.current as unknown as HTMLElement | null;
    const panel = drawerRef.current as HTMLElement | null;
    if (!root || !panel) return;
    // Events use window coordinates. This overlay is confined to the chat pane.
    const place = () => {
      const pane = root.getBoundingClientRect();
      const card = panel.getBoundingClientRect();
      const { left, top } = computeProfilePopoverPosition({
        viewportWidth: pane.width, viewportHeight: pane.height,
        anchorRect: { ...senderAnchor, x: senderAnchor.x - pane.left, y: senderAnchor.y - pane.top },
        cardWidth: card.width, cardHeight: card.height, margin: 8,
      });
      setSenderPosition(prev => prev?.left === left && prev.top === top ? prev : { left, top });
    };
    place();
    // The directory and an optional managed profile may arrive in different frames.
    const observer = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(place);
    observer?.observe(root);
    observer?.observe(panel);
    return () => observer?.disconnect();
  }, [senderAnchor]);
  const [contextKbFocused, setContextKbFocused] = useState(false);
  useEdgeSwipeBackBlock(visible);

  const effectiveStatusTone = statusTone ?? resolveChatInfoStatusTone(null, false, subtitle);
  const contextStatus = resolveContextReadingStatus({ opencodeUsage, agyQuota, runtime });
  const effectivePanelWidth = drawer ? chatInfoDrawerWidth(paneWidth) : paneWidth;
  const compactPanelSummary = effectivePanelWidth > 0 && effectivePanelWidth < 340;
  const contextTitleText = t('token.context.details');
  const contextSummaryText = contextStatus.kind === 'ready'
    ? contextStatus.ring.pctText
    : t(contextStatus.kind === 'unsupported' ? 'token.context.unsupportedShort' : 'token.context.noReading');
  const stackContextSummary = shouldStackContextSummary({
    panelWidth: effectivePanelWidth,
    title: contextTitleText,
    summary: contextSummaryText,
    indicatorPx: contextStatus.kind === 'ready' ? 24 : 0,
  });

  const hasVisibleCodexQuota = useMemo(
    () => Boolean(!agyQuota && codexQuota && buildCodexQuotaViewModel(codexQuota, Date.now())),
    [agyQuota, codexQuota],
  );
  const compactCodexFallback = effectivePanelWidth > 0 && effectivePanelWidth <= 340;
  const telemetryAndSessionSection = (
    <>
      <AgyQuotaCard
        quota={agyQuota}
        variant="panel"
        compactSummary={compactPanelSummary}
        panelWidth={effectivePanelWidth}
        onOpenLogin={onOpenAgyLogin}
        testID="chat-info-agy-quota"
      />
      <CodexQuotaCard
        quota={codexQuota}
        agyQuota={agyQuota}
        variant="panel"
        compactSummary={compactPanelSummary}
        panelWidth={effectivePanelWidth}
        autoExpand={autoExpandCodexQuota}
        onAutoExpanded={onCodexQuotaAutoExpanded}
        onRefreshQuota={onRefreshCodexQuota}
        modelSource={codexModelSource}
        fallbackBanner={codexFallbackBanner}
        onOpenFallbackPicker={onOpenCodexFallbackPicker}
        onSwitchToOfficial={onSwitchCodexToOfficial}
        officialExhausted={codexOfficialExhausted}
        canSwitchToOfficial={canSwitchCodexToOfficial}
        switchBusy={codexSourceSwitchBusy}
        compactFallback={compactCodexFallback}
        testID="chat-info-codex-quota"
      />
      <GrokQuotaCard
        quota={grokQuota}
        agyQuota={agyQuota}
        codexQuota={codexQuota}
        variant="panel"
        compactSummary={compactPanelSummary}
        panelWidth={effectivePanelWidth}
        autoExpand={autoExpandGrokQuota}
        onAutoExpanded={onGrokQuotaAutoExpanded}
        onRefreshQuota={onRefreshGrokQuota}
        testID="chat-info-grok-quota"
      />
      <TokenUsageCard
        usage={tokenUsage}
        opencodeUsage={opencodeUsage}
        agyQuota={agyQuota}
        cfg={cfg}
        nodeId={nodeId}
        networkId={networkId}
        variant="panel"
        compactSummary={compactPanelSummary}
        panelWidth={effectivePanelWidth}
        testID="chat-info-token-usage"
      />
      {onOpenContextDetails ? (
        <View style={styles.insetCard} testID="chat-info-context-card">
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={`${contextTitleText} · ${contextSummaryText}`}
            onPress={onOpenContextDetails}
            onFocus={(e: any) => setContextKbFocused(isKeyboardFocusEvent(e))}
            onBlur={() => setContextKbFocused(false)}
            testID="chat-info-context-details"
            style={({ pressed }: any) => [
              styles.insetRow,
              WEB_PRESSABLE_RESET,
              contextKbFocused && styles.focusedRow,
              pressed && styles.pressed,
            ]}
          >
            <View
              style={styles.panelIconSlot}
              accessible={false}
              importantForAccessibility="no-hide-descendants"
              pointerEvents="none"
            >
              <View style={[styles.panelIconBadge, styles.iconBadgeNeutral]} testID="chat-info-context-icon-badge">
                <Ionicons name="layers-outline" size={16} color={colors.textSecondary} />
              </View>
            </View>
            <View style={[styles.insetMain, stackContextSummary && styles.insetMainStacked]}>
              <Text
                style={[styles.insetLabel, stackContextSummary && styles.insetLabelStacked]}
                numberOfLines={stackContextSummary ? 2 : 1}
                testID="chat-info-context-title"
              >
                {contextTitleText}
              </Text>
              <View style={[styles.insetRight, stackContextSummary && styles.insetRightStacked]}>
                {contextStatus.kind === 'ready' ? (
                  <>
                    <ContextRingSvg state={contextStatus.ring} size={18} strokeWidth={2} testID="chat-info-context-ring" />
                    <Text style={styles.insetValue} numberOfLines={1} testID="chat-info-context-value">
                      {contextStatus.ring.pctText}
                    </Text>
                  </>
                ) : (
                  <Text
                    style={styles.insetMuted}
                    numberOfLines={stackContextSummary ? 2 : 1}
                    testID="chat-info-context-status"
                  >
                    {contextSummaryText}
                  </Text>
                )}
              </View>
            </View>
            <Ionicons
              name="chevron-forward"
              size={16}
              color={colors.textMuted}
              style={styles.insetChevron}
              testID="chat-info-context-chevron"
            />
          </Pressable>
        </View>
      ) : null}
      {cfg && sessionControlTarget ? (
        <NodeSessionControl
          key={JSON.stringify([cfg.serverUrl, cfg.token, sessionControlTarget])}
          cfg={cfg}
          target={sessionControlTarget}
          variant="panel"
          panelWidth={effectivePanelWidth}
        />
      ) : null}
    </>
  );

  // 抽屉:Esc 关(web / 桌面),安卓双栏的系统返回也先关它。
  useEffect(() => {
    if (!visible || !drawer) return;
    if (Platform.OS === 'android') {
      const sub = BackHandler.addEventListener('hardwareBackPress', () => { onCloseRef.current(); return true; });
      return () => sub.remove();
    }
    const doc = (globalThis as any).document;
    if (!doc?.addEventListener) return;
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') { e.preventDefault(); onCloseRef.current(); } };
    const onDown = (e: MouseEvent) => {
      const node = drawerRef.current;
      if (node && typeof node.contains === 'function' && !node.contains(e.target)) onCloseRef.current();
    };
    const unsubHarmony = Platform.OS === 'web' && isHarmonyShell()
      ? registerHarmonyBackHandler(() => { onCloseRef.current(); return true; })
      : undefined;
    doc.addEventListener('keydown', onKey);
    doc.addEventListener('mousedown', onDown, true);
    return () => { unsubHarmony?.(); doc.removeEventListener('keydown', onKey); doc.removeEventListener('mousedown', onDown, true); };
  }, [visible, drawer]);

  // 推页(web 导出):打开时压一条 history,浏览器后退 = 关这一页;用 ‹ 关的,把那条弹掉。
  useEffect(() => {
    const w = (globalThis as any).window;
    if (!visible || drawer || Platform.OS !== 'web' || !w?.history?.pushState) return;
    let popped = false;
    w.history.pushState({ ...(w.history.state ?? {}), anetChatInfo: true }, '');
    const onPop = () => { popped = true; onCloseRef.current(); };
    w.addEventListener('popstate', onPop);
    return () => {
      w.removeEventListener('popstate', onPop);
      if (!popped && w.history.state?.anetChatInfo) w.history.back();
    };
  }, [visible, drawer]);

  const senderAction = identity?.message ? (
    <SenderAction styles={styles} testID="chat-sender-message" icon="chatbubble-ellipses-outline" {...identity.message} />
  ) : identity?.retry ? (
    <SenderAction styles={styles} testID="chat-sender-retry" icon="refresh-outline" {...identity.retry} />
  ) : identity?.current ? (
    <SenderAction styles={styles} testID="chat-sender-return" icon="arrow-back" label={t('chat.sender.return')} onPress={onClose} />
  ) : null;

  const senderCard = identity ? (
    <View style={styles.senderCard} testID="chat-sender-identity">
      <View style={styles.senderHeading}>
        {identity.avatar ?? (
          <View style={styles.senderPlaceholder}>
            <Ionicons name="person-outline" size={23} color={colors.textSecondary} />
          </View>
        )}
        <View style={[styles.profileText, drawer && styles.senderTextInset]}>
          <Text style={styles.senderName} numberOfLines={2}>{identity.name}</Text>
          {identity.handle ? <Text style={styles.senderHandle} numberOfLines={1}>@{identity.handle}</Text> : null}
          {identity.current ? (
            <View style={styles.senderTag}>
              <Text style={styles.senderTagText}>{t('chat.sender.current')}</Text>
            </View>
          ) : null}
          {identity.status ? (
            <View style={styles.senderStatus}>
              {identity.loading ? <ActivityIndicator size={14} color={colors.textSecondary} /> : null}
              <Text style={styles.senderHandle} accessibilityLiveRegion="polite">{identity.status}</Text>
            </View>
          ) : null}
        </View>
      </View>
      {identity.facts ? (
        <View style={styles.senderFacts}>
          <View style={styles.senderFact}>
            <Ionicons name="person-outline" size={16} color={colors.textSecondary} />
            <Text style={styles.senderKey}>{t('chat.sender.role')}</Text>
            <Text style={styles.senderValue}>{identity.facts.role}</Text>
          </View>
          <View style={styles.senderDivider} />
          <View style={styles.senderFact}>
            <Ionicons name="git-network-outline" size={16} color={colors.textSecondary} />
            <Text style={styles.senderKey}>{t('chat.sender.department')}</Text>
            <Text style={styles.senderValue}>{identity.facts.department}</Text>
          </View>
        </View>
      ) : null}
      {cardSlot}
    </View>
  ) : null;

  // A sender has a small, read-only profile. Keep the conversation behind it.
  // The normal chat settings page still uses full-screen navigation.
  if (identity && !drawer) {
    return visible ? (
      <DialogFrame title={t('chat.sender.title')} closeLabel={t('chat.back')} onClose={onClose}
        testID="chat-info-panel" compact trapFocus maxWidth={420} footer={senderAction}>
        {senderCard}
      </DialogFrame>
    ) : null;
  }

  const body = (
    <ScrollView
      style={[identity ? styles.senderScroll : styles.scroll, Platform.OS === 'web' ? ({ scrollbarWidth: 'none' } as any) : null]}
      contentContainerStyle={identity ? styles.senderContent : styles.scrollContent}
      showsVerticalScrollIndicator={false}
      testID="chat-info-list"
    >
      {identity ? senderCard : groups.length ? groups.map((rows, gi) => {
        const titleKey = chatInfoGroupTitleKey(rows);
        return (
          <Fragment key={rows[0]?.key ?? gi}>
            <View style={gi === 0 ? styles.firstSection : styles.section}>
              {titleKey ? (
                <Text style={styles.sectionTitle} testID={`chat-info-section-title-${gi}`}>
                  {t(titleKey)}
                </Text>
              ) : null}
              <View style={styles.groupCard} testID={`chat-info-group-${gi}`}>
                {rows.map((row, ri) => (
                  <View key={row.key}>
                    {ri > 0 ? <View style={styles.divider} /> : null}
                    <Row
                      row={row}
                      alias={alias}
                      subtitle={subtitle}
                      statusTone={effectiveStatusTone}
                      profileMeta={profileMeta}
                      styles={styles}
                      onRow={onRow}
                    />
                    {row.key === 'codexModelSource' && codexModelSource?.status === 'hub_provider' && !hasVisibleCodexQuota ? (
                      <View style={styles.codexNoQuotaInline} testID="chat-info-codex-source-inline">
                        <Text
                          style={[styles.codexNoQuotaNote, { color: pickAccessibleColor(colors.textSecondary, colors.card, 4.5, colors.text) }]}
                          testID="chat-info-codex-source-note"
                        >
                          {t('chat.info.codexSourceNote', { provider: codexModelSource.providerLabel || codexModelSource.providerId || 'Provider' })}
                        </Text>
                        {canSwitchCodexToOfficial && onSwitchCodexToOfficial ? (
                          <Pressable
                            testID="chat-info-codex-return-official"
                            accessibilityRole="button"
                            accessibilityLabel={codexOfficialExhausted ? t('chat.info.codexReturnOfficialResetA11y') : t('chat.info.codexReturnOfficial')}
                            disabled={codexSourceSwitchBusy}
                            onPress={onSwitchCodexToOfficial}
                            style={({ pressed, hovered }: any) => [
                              styles.codexNoQuotaReturnBtn,
                              {
                                backgroundColor: pressed
                                  ? colors.groupedRowPressed
                                  : hovered
                                    ? colors.rowHover
                                    : colors.tonalBg,
                                borderColor: colors.border,
                              },
                              WEB_PRESSABLE_RESET,
                            ]}
                          >
                            <Ionicons
                              name="return-up-back-outline"
                              size={16}
                              color={pickAccessibleColor(colors.accent, colors.tonalBg, 3, colors.text)}
                              testID="chat-info-codex-return-official-icon"
                            />
                            <Text style={[styles.codexNoQuotaReturnText, { color: pickAccessibleColor(colors.accent, colors.tonalBg, 4.5, colors.text) }]}>
                              {codexSourceSwitchBusy ? t('chat.info.codexSwitching') : t('chat.info.codexReturnOfficial')}
                            </Text>
                          </Pressable>
                        ) : null}
                      </View>
                    ) : null}
                  </View>
                ))}
              </View>
            </View>
            {visible && gi === 0 && rows[0]?.key === 'node' ? parallelSettings : null}
            {gi === 0 ? telemetryAndSessionSection : null}
          </Fragment>
        );
      }) : telemetryAndSessionSection}
    </ScrollView>
  );

  if (drawer) {
    if (!visible) return null;
    return (
      <View ref={drawerRoot} style={styles.drawerRoot} testID="chat-info-drawer">
        <Pressable
          style={identity ? styles.senderBackdrop : styles.backdrop}
          onPress={onClose}
          accessibilityRole="button"
          accessibilityLabel={t('chat.closeInfo')}
          testID="chat-info-backdrop"
        />
        <View ref={drawerRef}
          style={[identity ? styles.senderDrawer : styles.drawer, { width: effectivePanelWidth },
            identity && (senderAnchor && senderPosition ? senderPosition : styles.senderFallback)]}
          testID="chat-info-panel" accessibilityViewIsModal
          accessibilityLabel={identity ? t('chat.sender.title') : undefined}
          {...(identity && Platform.OS === 'web' ? { role: 'dialog', tabIndex: -1 } as const : {})}
          {...({ dataSet: { glassOpaque: 'true' } } as any)}>
          {!identity ? (
            <View style={[styles.drawerHeader, headerHeight ? { minHeight: headerHeight } : null]} testID="chat-info-header">
              <Text style={styles.headerTitle} testID="chat-info-title">{t('chat.info')}</Text>
            </View>
          ) : null}
          {body}
          {senderAction ? <View style={styles.senderFooter}>{senderAction}</View> : null}
          {identity ? (
            <Pressable accessibilityRole="button" accessibilityLabel={t('chat.back')} onPress={onClose}
              style={({ pressed, hovered }: any) => [styles.senderClose, hovered && styles.senderCloseHover, pressed && styles.pressed]}
              testID="chat-info-panel-close">
              <Ionicons name="close" size={19} color={colors.textSecondary} />
            </Pressable>
          ) : null}
        </View>
      </View>
    );
  }

  const pageChrome = (
    <View style={[styles.page, safe]} testID="chat-info-panel">
      <View style={styles.pageHeader}>
        <Pressable
          onPress={onClose}
          hitSlop={12}
          accessibilityRole="button"
          accessibilityLabel={t('chat.back')}
          style={({ pressed, focused }: any) => [styles.backBtn, WEB_PRESSABLE_RESET, focused && styles.focusedBtn, pressed && styles.pressed]}
          testID="chat-info-back"
        >
          <Ionicons name="chevron-back" size={20} color={colors.text} />
        </Pressable>
        <Text style={styles.headerTitle} testID="chat-info-title">{t('chat.info')}</Text>
        {/* Balances the back button so the title sits in the true centre. */}
        <View style={styles.backSpacer} />
      </View>
      {body}
    </View>
  );

  return (
    <Modal visible={visible} animationType="slide" onRequestClose={onClose} onDismiss={onDismiss} statusBarTranslucent>
      {mobileGlowActive() ? (
        <MobileWindowGlow>{pageChrome}</MobileWindowGlow>
      ) : (
        <View style={[styles.webGlowShell, { backgroundColor: colors.bg }]}>
          {pageChrome}
        </View>
      )}
    </Modal>
  );
}

function SenderAction({ testID, icon, label, onPress, styles }: {
  styles: ReturnType<typeof makeStyles>;
  testID: string;
  icon: 'chatbubble-ellipses-outline' | 'refresh-outline' | 'arrow-back';
  label: string;
  onPress: () => void;
}) {
  const { colors } = useChatTheme();
  return (
    <Pressable testID={testID} accessibilityRole="button" accessibilityLabel={label} onPress={onPress}
      style={({ pressed }) => [styles.senderAction, WEB_PRESSABLE_RESET, pressed && styles.pressed]}>
      <Ionicons name={icon} size={18} color={colors.onAccent} />
      <Text style={styles.senderActionText}>{label}</Text>
    </Pressable>
  );
}

function Row({
  row,
  alias,
  subtitle,
  statusTone,
  profileMeta,
  styles,
  onRow,
}: {
  row: ChatInfoRow;
  alias: string;
  subtitle?: string;
  statusTone?: ChatInfoStatusTone | null;
  profileMeta?: string | null;
  styles: ReturnType<typeof makeStyles>;
  onRow: (row: ChatInfoRow) => void;
}) {
  const { colors } = useChatTheme();
  const testID = chatInfoRowTestId(row.key);
  const { t } = useTranslation();
  const label = row.kind === 'profile' ? row.label : t(`chat.info.${row.key}`);
  const visual = chatInfoRowVisual(row.key);
  const iconColor = visual.tone === 'accent' ? colors.accent : colors.textSecondary;
  const iconBadgeStyle = visual.tone === 'accent' ? styles.iconBadgeAccent : styles.iconBadgeNeutral;

  if (row.kind === 'toggle') {
    return (
      <View style={styles.row} testID={testID} {...({ dataSet: { rowKind: 'toggle' } } as any)}>
        <View style={[styles.iconBadge, iconBadgeStyle]}>
          <Ionicons name={visual.icon as any} size={16} color={iconColor} />
        </View>
        <Text style={styles.label} numberOfLines={1} testID={`${testID}-label`}>{label}</Text>
        <AppSwitch
          accessibilityLabel={label}
          value={!!row.value}
          onValueChange={() => onRow(row)}
          testID={`${testID}-switch`}
        />
      </View>
    );
  }
  if (row.kind === 'profile') {
    const isLive = statusTone === 'online' || statusTone === 'working';
    const dotColor = isLive ? colors.running : colors.rest;
    return (
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={t('chat.nodeInfo', { alias })}
        onPress={() => onRow(row)}
        style={({ pressed, focused }: any) => [styles.row, styles.profileRow, WEB_PRESSABLE_RESET, focused && styles.focusedRow, pressed && styles.pressed]}
        testID={testID}
      >
        <View style={styles.avatarFrame}>
          <AliasAvatar alias={alias} size={ds(52)} fixedSize borderless />
          {statusTone ? (
            <View
              testID="chat-info-status-dot"
              style={[styles.avatarStatusDot, { backgroundColor: dotColor }]}
            />
          ) : null}
        </View>
        <View style={styles.profileText}>
          <Text style={styles.profileName} numberOfLines={1}>{alias}</Text>
          <View style={styles.profileSubRow}>
            {subtitle ? (
              <View
                testID="chat-info-status-pill"
                style={[styles.statusPill, isLive ? styles.statusPillLive : styles.statusPillMuted]}
              >
                <View style={[styles.statusPillDot, { backgroundColor: dotColor }]} />
                <Text
                  style={[styles.statusPillText, isLive ? styles.statusPillTextLive : styles.statusPillTextMuted]}
                  numberOfLines={1}
                >
                  {subtitle}
                </Text>
              </View>
            ) : null}
            {profileMeta ? (
              <Text style={styles.profileMeta} numberOfLines={1} testID="chat-info-profile-meta">
                {profileMeta}
              </Text>
            ) : null}
          </View>
        </View>
        <Ionicons name="chevron-forward" size={16} color={colors.textMuted} testID={`${testID}-chevron`} />
      </Pressable>
    );
  }
  if (row.key === 'codexModelSource' || row.agySignedIn) {
    const a11yText = [label, row.detail, row.agySignedIn && t('agy.quota.switchAccount')].filter(Boolean).join('，');
    const stackLongSource = row.agySignedIn || (row.detail?.length ?? 0) > 14;
    return (
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={a11yText}
        onPress={() => onRow(row)}
        style={({ pressed, focused }: any) => [
          styles.row,
          styles.codexSourceRow,
          WEB_PRESSABLE_RESET,
          focused && styles.focusedRow,
          pressed && styles.pressed,
        ]}
        testID={testID}
        {...({ dataSet: { rowKind: 'link' } } as any)}
      >
        <View style={[styles.iconBadge, iconBadgeStyle]}>
          <Ionicons name={visual.icon as any} size={16} color={iconColor} testID={`${testID}-icon`} />
        </View>
        {stackLongSource ? (
          <View style={styles.codexSourceStackedMain}>
            <Text style={styles.label} numberOfLines={1} testID={`${testID}-label`}>{label}</Text>
            {row.detail ? (
              <Text
                style={styles.codexSourceDetailStacked}
                numberOfLines={row.agySignedIn ? 3 : 2}
                ellipsizeMode="tail"
                testID={`${testID}-detail`}
              >
                {row.detail}
              </Text>
            ) : null}
          </View>
        ) : (
          <>
            <Text style={styles.label} numberOfLines={1} testID={`${testID}-label`}>{label}</Text>
            {row.detail ? (
              <Text
                style={styles.detail}
                numberOfLines={1}
                ellipsizeMode="tail"
                testID={`${testID}-detail`}
              >
                {row.detail}
              </Text>
            ) : null}
          </>
        )}
        {row.agySignedIn ? <Text style={styles.accountAction}>{t('chat.info.agySwitch')}</Text> : null}
        <Ionicons name="chevron-forward" size={16} color={colors.textMuted} testID={`${testID}-chevron`} />
      </Pressable>
    );
  }
  return (
    <View>
      <Pressable
        accessibilityRole={row.readonly ? 'text' : 'button'}
        accessibilityLabel={row.note ? `${label}，${row.detail ?? ''}，${row.note}` : label}
        onPress={() => onRow(row)}
        style={({ pressed, focused }: any) => [styles.row, WEB_PRESSABLE_RESET, focused && styles.focusedRow, !row.readonly && pressed && styles.pressed]}
        testID={testID}
        {...({ dataSet: { rowKind: 'link' } } as any)}
      >
        <View style={[styles.iconBadge, iconBadgeStyle]}>
          <Ionicons name={visual.icon as any} size={16} color={iconColor} />
        </View>
        <Text style={styles.label} numberOfLines={1} testID={`${testID}-label`}>{label}</Text>
        {row.detail ? (
          // #4863 / #5993 / #6173 / #6175 —— 右侧附注：「所属部门」路径、「模型与运行时」当前模型、「Codex / Grok 账号」脱敏账号与状态等。
          <Text
            style={styles.detail}
            numberOfLines={1}
            ellipsizeMode={row.key === 'grokLogin' ? 'middle' : row.key === 'codexLogin' ? 'middle' : 'tail'}
            testID={`${testID}-detail`}
          >
            {row.detail}
          </Text>
        ) : null}
        {row.readonly ? null : <Ionicons name="chevron-forward" size={16} color={colors.textMuted} testID={`${testID}-chevron`} />}
      </Pressable>
      {row.note ? (
        <Text style={styles.rowNote} testID={`${testID}-note`} accessibilityLiveRegion="polite">
          {row.note}
        </Text>
      ) : null}
    </View>
  );
}

const makeStyles = (colors = appColors, mode = themeMode()) => StyleSheet.create({
  webGlowShell: { flex: 1 },
  drawerRoot: { position: 'absolute', top: 0, right: 0, bottom: 0, left: 0, zIndex: 50, flexDirection: 'row' },
  backdrop: { flex: 1, backgroundColor: 'rgba(0,0,0,0.28)' },
  drawer: {
    height: '100%',
    backgroundColor: colors.bg,
    ...elevated('floating', 'left'),
  },
  page: { flex: 1, backgroundColor: 'transparent' },
  drawerHeader: {
    minHeight: ROW_MIN,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: spacing.md,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: colors.border,
    backgroundColor: colors.card,
  },
  pageHeader: {
    minHeight: Math.max(52, ds(52)),
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: spacing.lg,
    paddingVertical: spacing.xs,
    backgroundColor: 'transparent',
  },
  backBtn: {
    width: 36,
    height: 36,
    borderRadius: radius.pill,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: colors.card,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: colors.border,
    ...(mode === 'light' ? shadowOnly('raised') : null),
  },
  backSpacer: { width: 36, height: 36 },
  headerTitle: {
    flex: 1,
    textAlign: 'center',
    color: colors.text,
    fontSize: type.heading,
    fontWeight: weight.strong,
  },
  senderBackdrop: { flex: 1, backgroundColor: 'transparent' },
  senderDrawer: {
    position: 'absolute', maxHeight: '95%', maxWidth: '95%',
    borderRadius: radius.surface, backgroundColor: colors.floatingBg, overflow: 'hidden',
    ...elevated('floating'),
  },
  senderFallback: { top: spacing.sm, right: spacing.sm },
  senderClose: {
    position: 'absolute', right: spacing.sm, top: spacing.sm, width: 44, height: 44,
    justifyContent: 'center', alignItems: 'center', borderRadius: radius.item,
  },
  senderCloseHover: { backgroundColor: colors.bg },
  senderTextInset: { paddingRight: 36 },
  senderPlaceholder: {
    width: 48, height: 48, alignItems: 'center', justifyContent: 'center',
    borderRadius: radius.pill, backgroundColor: colors.bg,
  },
  senderScroll: { flexShrink: 1, flexGrow: 0, minHeight: 0 },
  senderContent: { padding: spacing.lg },
  senderFooter: { paddingHorizontal: spacing.lg, paddingBottom: spacing.lg },
  senderCard: { gap: spacing.lg },
  senderHeading: { flexDirection: 'row', alignItems: 'center', gap: spacing.md },
  senderName: { color: colors.text, fontSize: type.title, fontWeight: weight.strong },
  senderStatus: { flexDirection: 'row', alignItems: 'center', gap: spacing.xs + 2 },
  senderHandle: { fontSize: type.body - 1, color: colors.textSecondary, flexShrink: 1 },
  senderTag: {
    alignSelf: 'flex-start', paddingHorizontal: spacing.sm, paddingVertical: 3,
    backgroundColor: colors.tonalBg, borderRadius: radius.pill,
  },
  senderTagText: { color: pickAccessibleColor(colors.accent, colors.tonalBg, 4.5, colors.text), fontSize: type.small, fontWeight: weight.medium },
  senderFacts: { backgroundColor: colors.bg, borderRadius: radius.item, paddingHorizontal: spacing.md },
  senderFact: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm, minHeight: 44, paddingVertical: spacing.sm },
  senderDivider: { height: StyleSheet.hairlineWidth, backgroundColor: colors.border },
  senderKey: { color: colors.textSecondary, fontSize: type.body, maxWidth: '44%' },
  senderValue: { color: colors.text, fontSize: type.body, fontWeight: weight.medium, textAlign: 'right', flex: 1, minWidth: 0 },
  senderAction: {
    flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: spacing.sm,
    minHeight: 44, padding: spacing.sm, borderRadius: radius.item, backgroundColor: colors.accent,
  },
  senderActionText: { color: colors.onAccent, fontSize: type.title, fontWeight: weight.strong },
  scroll: { flex: 1 },
  scrollContent: {
    paddingTop: spacing.xs,
    paddingBottom: spacing.xl * 2,
  },
  firstSection: {
    marginTop: spacing.xs,
  },
  section: {
    marginTop: spacing.lg,
  },
  sectionTitle: {
    color: colors.textMuted,
    fontSize: type.caption,
    fontWeight: weight.medium,
    letterSpacing: 0.3,
    paddingHorizontal: spacing.lg + spacing.xs,
    marginBottom: spacing.xs + 2,
  },
  groupCard: {
    marginHorizontal: spacing.lg,
    backgroundColor: colors.card,
    borderRadius: radius.surface,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: colors.border,
    overflow: 'hidden',
    ...(mode === 'light' ? shadowOnly('raised') : null),
  },
  row: {
    minHeight: ROW_MIN,
    paddingHorizontal: spacing.md + 2,
    paddingVertical: spacing.sm + 2,
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.md,
    backgroundColor: colors.card,
  },
  rowNote: {
    color: colors.textMuted,
    fontSize: type.caption,
    lineHeight: 17,
    paddingLeft: spacing.md + 2 + 28 + spacing.md,
    paddingRight: spacing.md + 2,
    paddingBottom: spacing.sm + 2,
    backgroundColor: colors.card,
  },
  pressed: { backgroundColor: colors.groupedRowPressed },
  focusedRow: {
    backgroundColor: colors.tonalBg,
    ...(Platform.OS === 'web' ? ({ boxShadow: `inset 0 0 0 2px ${colors.accent}` } as any) : null),
  },
  focusedBtn: { borderColor: colors.accent, borderWidth: 1.5 },
  insetCard: {
    marginTop: spacing.md,
    marginHorizontal: spacing.lg,
    backgroundColor: colors.card,
    borderRadius: radius.surface,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: colors.border,
    overflow: 'hidden',
    ...(mode === 'light' ? shadowOnly('raised') : null),
  },
  insetRow: {
    minHeight: ROW_MIN,
    paddingHorizontal: spacing.md + 2,
    paddingVertical: spacing.sm + 2,
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: colors.card,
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
  insetMain: {
    flex: 1,
    minWidth: 0,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: spacing.sm,
  },
  insetMainStacked: {
    flexDirection: 'column',
    alignItems: 'flex-start',
    justifyContent: 'center',
    gap: 2,
  },
  insetLabel: {
    color: colors.text,
    fontSize: type.body,
    fontWeight: weight.medium,
    flexShrink: 0,
  },
  insetLabelStacked: {
    flexShrink: 1,
  },
  insetRight: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'flex-end',
    gap: 6,
    flexShrink: 1,
    minWidth: 0,
  },
  insetRightStacked: {
    justifyContent: 'flex-start',
    alignSelf: 'stretch',
  },
  insetValue: {
    color: colors.textSecondary,
    fontSize: 13,
    lineHeight: 18,
    fontWeight: weight.strong,
    fontVariant: ['tabular-nums'],
    flexShrink: 1,
  },
  insetMuted: {
    color: colors.textSecondary,
    fontSize: 13,
    lineHeight: 18,
    fontVariant: ['tabular-nums'],
    flexShrink: 1,
  },
  insetChevron: {
    marginLeft: 6,
    flexShrink: 0,
  },
  divider: {
    height: StyleSheet.hairlineWidth,
    backgroundColor: colors.border,
    marginLeft: spacing.md + 2 + 30 + spacing.md,
  },
  iconBadge: {
    width: 30,
    height: 30,
    borderRadius: radius.item,
    alignItems: 'center',
    justifyContent: 'center',
    flexShrink: 0,
  },
  iconBadgeAccent: {
    backgroundColor: colors.tonalBg,
  },
  iconBadgeNeutral: {
    backgroundColor: colors.subtleFill,
  },
  label: {
    flex: 1,
    color: colors.text,
    fontSize: type.body,
    fontWeight: weight.medium,
  },
  accentLabel: { color: colors.accent, fontWeight: weight.strong },
  accountAction: { color: colors.accent, fontWeight: weight.medium, fontSize: type.small },
  detail: {
    color: colors.textMuted,
    fontSize: type.small,
    flexShrink: 1,
    maxWidth: '46%',
    textAlign: 'right',
    marginLeft: spacing.xs,
  },
  profileRow: {
    paddingVertical: spacing.md + 2,
    gap: spacing.md,
  },
  avatarFrame: {
    position: 'relative',
    width: ds(52),
    height: ds(52),
    borderRadius: radius.pill,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: colors.border,
    alignItems: 'center',
    justifyContent: 'center',
    flexShrink: 0,
  },
  avatarStatusDot: {
    position: 'absolute',
    right: 0,
    bottom: 0,
    width: 13,
    height: 13,
    borderRadius: radius.pill,
    borderWidth: 2,
    borderColor: colors.card,
  },
  profileText: { flex: 1, minWidth: 0, gap: 5 },
  profileName: {
    color: colors.text,
    fontSize: type.heading,
    fontWeight: weight.strong,
  },
  profileSubRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.xs + 2,
    flexWrap: 'wrap',
  },
  statusPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    paddingHorizontal: spacing.sm,
    paddingVertical: 2,
    borderRadius: radius.pill,
  },
  statusPillLive: {
    backgroundColor: colors.tonalBg,
  },
  statusPillMuted: {
    backgroundColor: colors.subtleFill,
  },
  statusPillDot: {
    width: 6,
    height: 6,
    borderRadius: radius.pill,
  },
  statusPillText: {
    fontSize: type.caption,
    fontWeight: weight.medium,
  },
  statusPillTextLive: {
    color: colors.accent,
  },
  statusPillTextMuted: {
    color: colors.textMuted,
  },
  profileMeta: {
    color: colors.textSecondary,
    fontSize: type.caption,
    flexShrink: 1,
  },
  codexSourceRow: {
    minHeight: Math.max(52, ds(52)),
  },
  codexSourceStackedMain: {
    flex: 1,
    minWidth: 0,
    gap: 2,
  },
  codexSourceDetailStacked: {
    color: colors.textSecondary,
    fontSize: type.caption,
    lineHeight: 17,
  },
  codexNoQuotaInline: {
    paddingHorizontal: spacing.md + 2,
    paddingBottom: spacing.sm + 4,
    paddingTop: spacing.xs,
    gap: spacing.sm,
    backgroundColor: colors.card,
  },
  codexNoQuotaNote: {
    fontSize: 12,
    lineHeight: 17,
  },
  codexNoQuotaReturnBtn: {
    minHeight: 44,
    paddingHorizontal: spacing.md,
    borderRadius: radius.control,
    borderWidth: 1,
    flexDirection: 'row',
    alignItems: 'center',
    alignSelf: 'flex-start',
    gap: spacing.xs,
  },
  codexNoQuotaReturnText: {
    fontSize: 13,
    lineHeight: 18,
    fontWeight: weight.strong,
  },
});
