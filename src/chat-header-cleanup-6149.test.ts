// @ts-nocheck -- repository test scripts run directly under Bun.
// #6149 — 手机端聊天顶栏瘦身去拥挤 + 消灭空态虚线环 + 移除常驻白色原会话通栏（收入 ChatInfoPanel）
// 覆盖 通信设计师 规格 87842 + 87843 的全部 5 条 DoD：
//   1. 390px 顶栏单行几何预算（高 56 / 左右 8 / 44×44 热区不重叠 / 238px 标题宽度）
//   2. 手机上从聊天信息开启筛选，窄桌面保留图标开关。
//   3. 上下文环（真实 0% 读作 0%、缺失/无效分母/不支持不绘环零虚线圈、7d/AGY 不冒充、ChatInfoPanel 两步可达详情）
//   4. 原会话控制从 ChatScreen 移除并迁入 ChatInfoPanel 内缩卡（状态与并发/未知结果锁跨开关面板隔离）
//   5. 5 套主题 × 浅深色 WCAG 对比度（正文/状态 ≥ 4.5:1、功能图标 ≥ 3:1）、暖光无实底白条、顶栏底边过渡与焦点回原入口
// run: bun src/chat-header-cleanup-6149.test.ts
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  DESKTOP_HEADER_RING_MIN_WIDTH,
  DESKTOP_HEADER_TELEMETRY_MIN_WIDTH,
  PHONE_HEADER_AVATAR,
  PHONE_HEADER_GAP,
  PHONE_HEADER_IDENTITY_GAP,
  PHONE_HEADER_MIN_HEIGHT,
  PHONE_HEADER_PAD_X,
  PHONE_HEADER_SUBTITLE_LINE_HEIGHT,
  PHONE_HEADER_SUBTITLE_SIZE,
  PHONE_HEADER_TITLE_LINE_HEIGHT,
  PHONE_HEADER_TITLE_SIZE,
  PHONE_HEADER_TOUCH_MIN,
  consumeContextCloseFocus,
  consumeInfoCloseFocus,
  createOverlayFocusHandoffState,
  estimatePhoneHeaderTitleWidth,
  flushPendingContextFocus,
  flushPendingInfoFocus,
  handoffInfoFocusToContext,
  recordContextOpenFocus,
  recordInfoOpenFocus,
  resolveChatHeaderLayout,
  splitHeaderStatus,
} from './chat-header-layout';
import {
  computeContextRingState,
  resolveContextReadingStatus,
  shouldShowContextRing,
} from './token-usage-viz-model';
import { colors, setThemeMode, setThemeStyle } from './theme';
import { THEME_STYLE_IDS } from './theme-styles';
import { setLanguagePreference, t } from './i18n';
import './i18n-chat';
import './i18n-chat-only-me';
import './i18n-session-control';

let pass = 0;
let total = 0;
const ck = (name: string, cond: boolean, detail?: unknown) => {
  total++;
  if (cond) {
    pass++;
    console.log(`✅ ${name}`);
  } else {
    console.error(`❌ ${name}`, detail ?? '');
  }
};

function lum(hex: string): number {
  const c = hex.replace('#', '').slice(0, 6);
  const ch = (i: number) => {
    const v = parseInt(c.slice(i, i + 2), 16) / 255;
    return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4);
  };
  return 0.2126 * ch(0) + 0.7152 * ch(2) + 0.0722 * ch(4);
}
function contrast(a: string, b: string): number {
  const la = lum(a);
  const lb = lum(b);
  return (Math.max(la, lb) + 0.05) / (Math.min(la, lb) + 0.05);
}

// In the wide touch layout the status moves from the avatar to the caption.
{
  ck('分栏保留任务进度文案', splitHeaderStatus('working').label === null
    && splitHeaderStatus('running').tone === 'accent'
    && splitHeaderStatus('idle', true).tone === 'accent');
  ck('分栏正常待命与异常状态可区分', splitHeaderStatus('idle').tone === 'running'
    && splitHeaderStatus('blocked').label === 'chat.statusBlocked'
    && splitHeaderStatus('offline').label === 'chat.statusOffline'
    && splitHeaderStatus('error').label === 'chat.progress.error'
    && splitHeaderStatus('failed').tone === 'failed');
  const toggle = readFileSync(join(import.meta.dir, 'ListPaneToggleButton.tsx'), 'utf8');
  ck('分栏按钮独立热区与读屏展开状态', !toggle.includes('hitSlop')
    && toggle.includes('width: PHONE_HEADER_TOUCH_MIN') && toggle.includes('height: PHONE_HEADER_TOUCH_MIN')
    && toggle.includes('aria-expanded={!collapsed}') && toggle.includes('accessibilityLabel={label}'));
}

// ── 1. 390px 顶栏几何预算与桌面响应优先级（DoD #1） ──
{
  const titleBudget390 = estimatePhoneHeaderTitleWidth(390);
  const eightCjkAt17 = 8 * PHONE_HEADER_TITLE_SIZE; // 「主微软审核机器人」 = 8 * 17 = 136px
  ck('390px 顶栏常数符合 87842 规格（高56 / 左右8 / 44×44 热区 / 头像32+间距8 / 17/22 + 12/16）',
    PHONE_HEADER_MIN_HEIGHT === 56
    && PHONE_HEADER_PAD_X === 8
    && PHONE_HEADER_GAP === 4
    && PHONE_HEADER_TOUCH_MIN === 44
    && PHONE_HEADER_AVATAR === 32
    && PHONE_HEADER_IDENTITY_GAP === 8
    && PHONE_HEADER_TITLE_SIZE === 17
    && PHONE_HEADER_TITLE_LINE_HEIGHT === 22
    && PHONE_HEADER_SUBTITLE_SIZE === 12
    && PHONE_HEADER_SUBTITLE_LINE_HEIGHT === 16);

  ck(`390px 默认字号标题列宽 238px（实算 ${titleBudget390}px），8 字「主微软审核机器人」（${eightCjkAt17}px）完整展示不截断`,
    titleBudget390 === 238 && titleBudget390 >= eightCjkAt17 + 40, titleBudget390);
  ck('移除一枚图标后保留更多 44px 触控区，释放 48px 给姓名与状态',
    titleBudget390 - estimatePhoneHeaderTitleWidth(390, { showOnlyMe: true }) === 48);

  const withCall = (width: number) => estimatePhoneHeaderTitleWidth(width, { showCall: true, showOnlyMe: true });
  ck('手机保留四个 44px 热区后，390px 的姓名仍有 170px，320px 的状态仍有 104px',
    withCall(390) >= 170 && withCall(320) >= 104);
  ck('窄屏到宽屏渐进恢复边距，不挤掉已有标题空间',
    Array.from({ length: 160 }, (_, i) => 320 + i).every(width =>
      withCall(width) >= Math.min(170, width - 4 * PHONE_HEADER_TOUCH_MIN - PHONE_HEADER_AVATAR - PHONE_HEADER_IDENTITY_GAP)));
  const phone = resolveChatHeaderLayout({ desktop: false, paneWidth: 390, windowWidth: 390 });
  ck('手机端顶栏禁用额度/用量胶囊、上下文环和独立箭头，第二行仅状态，只看我从聊天信息开启',
    phone.isPhone === true
    && phone.showTelemetryBadges === false
    && phone.showContextRing === false
    && phone.onlyMeMode === 'info'
    && phone.showIdentityChevron === false
    && phone.showSubtitleDescription === false);

  const desktopWide = resolveChatHeaderLayout({ desktop: true, paneWidth: 920, windowWidth: 1280 });
  const desktopMedium = resolveChatHeaderLayout({ desktop: true, paneWidth: 540, windowWidth: 1280 });
  const desktopNarrow = resolveChatHeaderLayout({ desktop: true, paneWidth: 420, windowWidth: 1280 });
  ck('桌面端 1280px+ 宽窗保留遥测摘要/带文字只看我/有效环；收窄时先收遥测胶囊再收环与文字，保护身份与主操作',
    desktopWide.showTelemetryBadges === true && desktopWide.showContextRing === true && desktopWide.onlyMeMode === 'full'
    && desktopMedium.showTelemetryBadges === false && desktopMedium.showContextRing === true && desktopMedium.onlyMeMode === 'compact'
    && desktopNarrow.showTelemetryBadges === false && desktopNarrow.showContextRing === false && desktopNarrow.onlyMeMode === 'icon'
    && DESKTOP_HEADER_TELEMETRY_MIN_WIDTH > DESKTOP_HEADER_RING_MIN_WIDTH);
}

// ── 2. 上下文读数三态（真实 0% / 有效非零 / 缺失与不支持）（DoD #3） ──
{
  const realZero = computeContextRingState({
    observed_at: '2026-12-12T14:00:00Z',
    context_tokens: 0,
    context_limit: 200_000,
    session_input: null,
    session_output: null,
    session_cache_read: null,
    cost_usd: null,
  });
  const nonzero = computeContextRingState({
    observed_at: '2026-12-12T14:00:00Z',
    context_tokens: 90_000,
    context_limit: 200_000,
    session_input: null,
    session_output: null,
    session_cache_read: null,
    cost_usd: null,
  });
  const zeroDenom = computeContextRingState({
    observed_at: '2026-12-12T14:00:00Z',
    context_tokens: 0,
    context_limit: 0,
    session_input: null,
    session_output: null,
    session_cache_read: null,
    cost_usd: null,
  });

  ck('真实 0% 读作 0%（hasData=true），分母为 0 或缺失不转 0%，有效非零精确计算',
    realZero.hasData === true && realZero.pct === 0 && realZero.pctText === '0%'
    && nonzero.hasData === true && nonzero.pct === 45 && nonzero.pctText === '45%'
    && zeroDenom.hasData === false && zeroDenom.pct === null && zeroDenom.pctText === '—');

  const fake7d = {
    node_id: 'n1',
    alias: 'bot',
    h24: null,
    d7: { input_tokens: 900_000, output_tokens: 40_000, total_tokens: 940_000, cache_read_tokens: 0, turns: 12, cost_usd: 0, models: 1, first_hour: null, last_hour: null },
  };
  const fakeAgy = {
    status: 'ok' as const,
    observed_at: '2026-12-12T14:00:00Z',
    active_group: 'Claude',
    weekly_remaining_pct: 57,
    weekly_reset_at: null,
    five_hour_remaining_pct: 80,
    five_hour_reset_at: null,
    groups: [],
  };
  ck('7 天 token 用量与 AGY 额度绝不冒充上下文占比',
    shouldShowContextRing({ opencodeUsage: null, tokenUsage: fake7d, agyQuota: null, runtime: 'opencode-cli' }) === false
    && shouldShowContextRing({ opencodeUsage: null, tokenUsage: null, agyQuota: fakeAgy, runtime: 'antigravity-acp' }) === false
    && shouldShowContextRing({ opencodeUsage: { observed_at: null, context_tokens: 0, context_limit: 200_000, session_input: null, session_output: null, session_cache_read: null, cost_usd: null }, tokenUsage: null, agyQuota: null, runtime: 'opencode-cli' }) === true);

  ck('信息面板状态精确区分 ready / 暂无上下文读数 / 不支持',
    resolveContextReadingStatus({ opencodeUsage: null, runtime: 'opencode-cli' }).kind === 'empty'
    && resolveContextReadingStatus({ opencodeUsage: null, runtime: 'antigravity-acp', agyQuota: fakeAgy }).kind === 'unsupported'
    && resolveContextReadingStatus({ opencodeUsage: { observed_at: null, context_tokens: 0, context_limit: 128_000, session_input: null, session_output: null, session_cache_read: null, cost_usd: null }, runtime: 'opencode-cli' }).kind === 'ready');

  setLanguagePreference('zh');
  ck('中英文上下文详情与空态文案齐全',
    t('token.context.details') === '上下文详情'
    && t('token.context.noReading') === '暂无上下文读数'
    && t('token.context.unsupportedShort') === '不支持');
  setLanguagePreference('en');
  ck('英文上下文详情与空态文案齐全',
    t('token.context.details') === 'Context details'
    && t('token.context.noReading') === 'No context reading'
    && t('token.context.unsupportedShort') === 'Unsupported');
  setLanguagePreference('zh');
}

// ── 3. 五主题 × 浅深色 WCAG 对比度验证（DoD #5 + #87880 阻断 1 闭环） ──
{
  const failures: string[] = [];
  const unknownReadings: string[] = [];
  for (const style of THEME_STYLE_IDS) {
    for (const mode of ['light', 'dark'] as const) {
      setThemeStyle(style);
      setThemeMode(mode);
      // 实际警示正文（unknown notice）：NodeSessionControl panel/strip 使用 colors.text on colors.card（≥4.5:1），
      // 常规说明文字使用 colors.textSecondary on colors.card（≥4.5:1），橙色 colors.blocked 仅作辅助图标（≥3.0:1）。
      const unknownTextRatio = contrast(colors.text, colors.card);
      const normalNoticeRatio = contrast(colors.textSecondary, colors.card);
      const unknownIconRatio = contrast(colors.blocked, colors.card);
      unknownReadings.push(
        `${style}/${mode}: unknownText(${colors.text}/${colors.card})=${unknownTextRatio.toFixed(2)}:1, `
        + `normalNotice(${colors.textSecondary}/${colors.card})=${normalNoticeRatio.toFixed(2)}:1, `
        + `unknownIcon(${colors.blocked}/${colors.card})=${unknownIconRatio.toFixed(2)}:1`,
      );
      const textPairs: Array<[string, string, string, number]> = [
        ['title(text/bg)', colors.text, colors.bg, 4.5],
        ['status(running/bg)', colors.running, colors.bg, 4.5],
        ['status(accent/bg)', colors.accent, colors.bg, 4.5],
        ['status(textMuted/bg)', colors.textMuted, colors.bg, 4.5],
        ['cardText(text/card)', colors.text, colors.card, 4.5],
        ['cardSub(textSecondary/card)', colors.textSecondary, colors.card, 4.5],
        ['sessionUnknownNotice(text/card)', colors.text, colors.card, 4.5],
        ['sessionUnknownIcon(blocked/card)', colors.blocked, colors.card, 3.0],
        ['onlyMeOn(accent/tonalBg)', colors.accent, colors.tonalBg, 4.5],
        ['iconOff(textSecondary/bg)', colors.textSecondary, colors.bg, 3.0],
        ['iconBack(text/bg)', colors.text, colors.bg, 3.0],
      ];
      for (const [label, fg, bg, floor] of textPairs) {
        const ratio = contrast(fg, bg);
        if (ratio < floor) failures.push(`${style}/${mode} ${label}=${ratio.toFixed(2)}<${floor}`);
      }
    }
  }
  setThemeStyle('neutral');
  setThemeMode('light');
  console.log('NodeSessionControl unknown 警示 10 组对比度实测:\n  ' + unknownReadings.join('\n  '));
  ck(`5 套主题 × 浅深色（10 组）全部满足正文/状态/原会话未知警示字 ≥4.5:1、功能图标与辅助警示图标 ≥3:1（${THEME_STYLE_IDS.join('/')}）`,
    failures.length === 0 && unknownReadings.length === 10, failures.join('; '));
}

// ── 4. 键盘焦点回原入口状态机（DoD #5 + #87880 阻断 2 闭环） ──
{
  const mkEl = (id: string) => {
    let focused = 0;
    return { id, isConnected: true, focus: () => { focused++; }, get focused() { return focused; } };
  };

  // Path 1: 身份区 → ChatInfoPanel → 上下文详情（关闭面板同时打开弹层）→ Esc → 精准回到身份区
  {
    const s = createOverlayFocusHandoffState<ReturnType<typeof mkEl>>();
    const identity = mkEl('chat-header-identity');
    const detailsRow = mkEl('chat-info-context-details');
    recordInfoOpenFocus(s, identity);
    // 在 setInfoOpen(false); setContextPopoverOpen(true) 之前移交原触发元素
    handoffInfoFocusToContext(s, detailsRow);
    // 模拟同一提交中 useLayoutEffect #1 (infoOpen: true→false) 先跑，再跑 useLayoutEffect #2 (contextOpen: false→true)
    const infoClosed = consumeInfoCloseFocus(s, true);
    const ctxAdopted = recordContextOpenFocus(s, detailsRow);
    const ctxClosed = consumeContextCloseFocus(s, false);
    const ctxDismissed = flushPendingContextFocus(s, false);
    ck('两步移交（身份区 → 信息面板 → 上下文详情 → Esc）不丢失原焦点，准确回落 chat-header-identity',
      infoClosed === null && ctxAdopted === identity && ctxClosed === identity && ctxDismissed === identity,
      { infoClosed, ctxAdopted: ctxAdopted?.id, ctxClosed: ctxClosed?.id, ctxDismissed: ctxDismissed?.id });
  }

  // Path 2: 更多按钮 → ChatInfoPanel → 上下文详情 → Esc → 精准回到更多按钮
  {
    const s = createOverlayFocusHandoffState<ReturnType<typeof mkEl>>();
    const more = mkEl('chat-header-more');
    const detailsRow = mkEl('chat-info-context-details');
    recordInfoOpenFocus(s, more);
    handoffInfoFocusToContext(s, detailsRow);
    consumeInfoCloseFocus(s, true);
    recordContextOpenFocus(s, detailsRow);
    const ctxClosed = consumeContextCloseFocus(s, false);
    const ctxDismissed = flushPendingContextFocus(s, false);
    ck('两步移交（更多 → 信息面板 → 上下文详情 → Esc）准确回落 chat-header-more',
      ctxClosed === more && ctxDismissed === more,
      { ctxClosed: ctxClosed?.id, ctxDismissed: ctxDismissed?.id });
  }

  // Path 3: 桌面直接点/键盘激活上下文环 → ChatContextPopover → Esc → 回到上下文环
  {
    const s = createOverlayFocusHandoffState<ReturnType<typeof mkEl>>();
    const ring = mkEl('chat-header-context-ring');
    recordContextOpenFocus(s, ring);
    recordContextOpenFocus(s, null);
    const ctxClosed = consumeContextCloseFocus(s, false);
    const ctxDismissed = flushPendingContextFocus(s, false);
    ck('桌面直接进入上下文环 → 关闭弹层准确回落 chat-header-context-ring',
      ctxClosed === ring && ctxDismissed === ring,
      { ctxClosed: ctxClosed?.id, ctxDismissed: ctxDismissed?.id });
  }

  // Path 4 & 5: 直接开关 ChatInfoPanel 归还焦点；在 onDismiss 前重新打开时取消陈旧归还
  {
    const s = createOverlayFocusHandoffState<ReturnType<typeof mkEl>>();
    const identity = mkEl('chat-header-identity');
    recordInfoOpenFocus(s, identity);
    const closed = consumeInfoCloseFocus(s, false);
    const dismissed = flushPendingInfoFocus(s, false);
    recordContextOpenFocus(s, identity);
    consumeContextCloseFocus(s, false);
    const cancelledBecauseReopened = flushPendingContextFocus(s, true);
    ck('直接开关信息面板归还原焦点；弹层重开时 onDismiss 不抢新弹层焦点',
      closed === identity && dismissed === identity && cancelledBecauseReopened === null);
  }
}

// ── 5. 源码结构与接线守卫（DoD #1-#5 + 87843 顶栏衔接 + #87880 双阻断） ──
{
  const dir = import.meta.dir;
  const read = (f: string) => readFileSync(join(dir, f), 'utf8').replace(/\r\n?/g, '\n');
  const chat = read('ChatScreen.tsx');
  const info = read('ChatInfoPanel.tsx');
  const charts = read('TokenUsageCharts.tsx');
  const popover = read('ChatContextPopover.tsx');
  const sessionCtrl = read('NodeSessionControl.tsx');

  ck('ChatScreen 顶栏：无 NodeSessionControl 通栏、无独立右箭头、沿用壳层背景 colors.bg + 暖光透明、含滚动底边柔和过渡与焦点移交归还',
    !chat.includes('<NodeSessionControl')
    && !chat.includes('import NodeSessionControl')
    && chat.includes('const headerContentWidth = callEntry.remaining;')
    && chat.includes('resolveChatHeaderLayout({ desktop, windowChrome, paneWidth: headerContentWidth, windowWidth })')
    && chat.includes('testID="chat-header-call"')
    && chat.includes('headerLayout.showTelemetryBadges')
    && chat.includes('headerLayout.showContextRing')
    && chat.includes("iconOnly={headerLayout.onlyMeMode === 'icon'}")
    && !chat.includes('<Ionicons name="chevron-forward" size={14} color={colors.textMuted} />')
    && chat.includes('backgroundColor: colors.bg')
    && chat.includes('testID="chat-header-scroll-fade"')
    && chat.includes('handoffInfoFocusToContext(')
    && chat.includes('onOpenContextDetails={openContextDetailsFromInfo}')
    && chat.includes('onPress={openContextDetailsDirect}')
    && chat.includes('onDismiss={flushContextReturnFocus}')
    && chat.includes('onDismiss={flushInfoReturnFocus}')
    && chat.includes('sessionControlTarget={backgroundTarget}'));

  ck('ChatInfoPanel：在首个分组后、其余设置前放置额度/用量、上下文详情入口与内缩圆角原会话卡，并透传 onDismiss',
    info.includes('testID="chat-info-agy-quota"')
    && info.includes('testID="chat-info-token-usage"')
    && info.includes('testID="chat-info-context-details"')
    && info.includes('<NodeSessionControl')
    && info.includes('variant="panel"')
    && info.includes('onDismiss={onDismiss}')
    && info.indexOf('testID="chat-info-agy-quota"') < info.indexOf('testID="chat-info-context-details"')
    && info.indexOf('testID="chat-info-context-details"') < info.indexOf('<NodeSessionControl'));

  ck('TokenUsageCharts & ChatContextPopover：彻底清除空态虚线圈，支持 Web Esc/Tab 焦点管理与 onDismiss 归还焦点',
    charts.includes('if (!state.hasData) return null;')
    && !charts.includes('dashPattern')
    && !popover.includes('testID={`${testID}-pct`}')
    && popover.includes('testID={`${testID}-context-pct`}')
    && popover.includes('ref={fullTextTitleRef(tooltip)}')
    && popover.includes('if (!entry && !quota && !hasSession) return null;')
    && popover.includes("e.key === 'Escape'")
    && popover.includes('onDismiss={onDismiss}')
    && popover.includes("t('token.context.noReadingLine')")
    && popover.includes("t('token.context.emptyAll')"));

  ck('NodeSessionControl：unknown 警示正文使用高对比 colors.text（严禁 colors.blocked 作小字）、橙色仅作辅助警示图标，响应 onThemeChange',
    sessionCtrl.includes('executeSessionControl')
    && sessionCtrl.includes('subscribeSessionControl')
    && sessionCtrl.includes('onThemeChange')
    && sessionCtrl.includes('marginHorizontal: spacing.lg')
    && sessionCtrl.includes('borderRadius: radius.surface')
    && !sessionCtrl.includes('color: unknown ? colors.blocked')
    && sessionCtrl.includes('color: unknown ? colors.text : colors.textSecondary')
    && sessionCtrl.includes('color: unknown ? colors.text : colors.textMuted')
    && sessionCtrl.includes('testID="session-control-unknown-icon"')
    && sessionCtrl.includes('color={colors.blocked}'));
}

console.log(`\nSUMMARY: ${pass}/${total} passed`);
if (pass !== total) process.exit(1);
