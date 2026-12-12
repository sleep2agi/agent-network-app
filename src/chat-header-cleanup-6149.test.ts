// @ts-nocheck -- repository test scripts run directly under Bun.
// #6149 — 手机端聊天顶栏瘦身去拥挤 + 消灭空态虚线环 + 移除常驻白色原会话通栏（收入 ChatInfoPanel）
// 覆盖 通信设计师 规格 87842 + 87843 的全部 5 条 DoD：
//   1. 390px 顶栏单行几何预算（高 56 / 左右 8 / 44×44 热区不重叠 / ~190px 标题宽度容得下 8 字「主微软审核机器人」）
//   2. 只看我手机极简图标化（关=线框人像、开=带勾人像+tonalBg、非纯色区分、读屏报「只看与我相关，开/关」）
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
  estimatePhoneHeaderTitleWidth,
  resolveChatHeaderLayout,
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

  ck(`390px 默认字号标题列宽 ≈ 190px（实算 ${titleBudget390}px），8 字「主微软审核机器人」（${eightCjkAt17}px）完整展示不截断`,
    titleBudget390 === 190 && titleBudget390 >= eightCjkAt17 + 40, titleBudget390);

  const phone = resolveChatHeaderLayout({ desktop: false, paneWidth: 390, windowWidth: 390 });
  ck('手机端顶栏禁用额度/用量胶囊、禁用顶栏上下文环（不因遥测增减按钮）、去独立箭头、第二行仅状态、只看我走图标态',
    phone.isPhone === true
    && phone.showTelemetryBadges === false
    && phone.showContextRing === false
    && phone.onlyMeMode === 'icon'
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

// ── 3. 五主题 × 浅深色 WCAG 对比度验证（DoD #5） ──
{
  const failures: string[] = [];
  for (const style of THEME_STYLE_IDS) {
    for (const mode of ['light', 'dark'] as const) {
      setThemeStyle(style);
      setThemeMode(mode);
      const textPairs: Array<[string, string, string, number]> = [
        ['title(text/bg)', colors.text, colors.bg, 4.5],
        ['status(running/bg)', colors.running, colors.bg, 4.5],
        ['status(accent/bg)', colors.accent, colors.bg, 4.5],
        ['status(textMuted/bg)', colors.textMuted, colors.bg, 4.5],
        ['cardText(text/card)', colors.text, colors.card, 4.5],
        ['cardSub(textSecondary/card)', colors.textSecondary, colors.card, 4.5],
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
  ck(`5 套主题 × 浅深色（10 组）全部满足正文/状态 ≥4.5:1、功能图标 ≥3:1（${THEME_STYLE_IDS.join('/')}）`,
    failures.length === 0, failures.join('; '));
}

// ── 4. 源码结构与接线守卫（DoD #1-#5 + 87843 顶栏衔接） ──
{
  const dir = import.meta.dir;
  const read = (f: string) => readFileSync(join(dir, f), 'utf8').replace(/\r\n?/g, '\n');
  const chat = read('ChatScreen.tsx');
  const info = read('ChatInfoPanel.tsx');
  const charts = read('TokenUsageCharts.tsx');
  const popover = read('ChatContextPopover.tsx');
  const sessionCtrl = read('NodeSessionControl.tsx');

  ck('ChatScreen 顶栏：无 NodeSessionControl 通栏、无独立右箭头、沿用壳层背景 colors.bg + 暖光透明、含滚动底边柔和过渡与焦点回原入口',
    !chat.includes('<NodeSessionControl')
    && !chat.includes('import NodeSessionControl')
    && chat.includes('resolveChatHeaderLayout({ desktop, windowChrome, paneWidth, windowWidth })')
    && chat.includes('headerLayout.showTelemetryBadges')
    && chat.includes('headerLayout.showContextRing')
    && chat.includes("iconOnly={headerLayout.onlyMeMode === 'icon'}")
    && !chat.includes('<Ionicons name="chevron-forward" size={14} color={colors.textMuted} />')
    && chat.includes('backgroundColor: colors.bg')
    && chat.includes('testID="chat-header-scroll-fade"')
    && chat.includes('infoReturnFocusRef')
    && chat.includes('onOpenContextDetails={() => { setInfoOpen(false); setContextPopoverOpen(true); }}')
    && chat.includes('sessionControlTarget={backgroundTarget}'));

  ck('ChatInfoPanel：在首个分组后、其余设置前放置额度/用量、上下文详情入口与内缩圆角原会话卡',
    info.includes('testID="chat-info-agy-quota"')
    && info.includes('testID="chat-info-token-usage"')
    && info.includes('testID="chat-info-context-details"')
    && info.includes('<NodeSessionControl')
    && info.includes('variant="panel"')
    && info.indexOf('testID="chat-info-agy-quota"') < info.indexOf('testID="chat-info-context-details"')
    && info.indexOf('testID="chat-info-context-details"') < info.indexOf('<NodeSessionControl'));

  ck('TokenUsageCharts & ChatContextPopover：彻底清除空态虚线圈，桌面按钮展示实线环 + 百分比文本',
    charts.includes('if (!state.hasData) return null;')
    && !charts.includes('dashPattern')
    && popover.includes('testID={`${testID}-pct`}')
    && popover.includes("t(contextStatus.kind === 'unsupported' ? 'token.context.unsupportedShort' : 'token.context.noReading')"));

  ck('NodeSessionControl panel 变体：内缩圆角 groupCard 对齐、使用 scoped store、响应 onThemeChange',
    sessionCtrl.includes('executeSessionControl')
    && sessionCtrl.includes('subscribeSessionControl')
    && sessionCtrl.includes('onThemeChange')
    && sessionCtrl.includes('marginHorizontal: spacing.lg')
    && sessionCtrl.includes('borderRadius: radius.surface'));
}

console.log(`\nSUMMARY: ${pass}/${total} passed`);
if (pass !== total) process.exit(1);
