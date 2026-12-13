// @ts-nocheck -- repository test scripts run directly under Bun.
// #6163 (设计规格 #88079) — 聊天顶栏统一「上下文与用量」入口 + 浮层/底部 Sheet 完整单测与 10 组 WCAG 对比度门禁
// run: bun src/chat-context-popover.test.ts
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  buildChatHeaderUsageEntry,
  computeDesktopPopoverPosition,
  computeWindowArithmetic,
  resolveChatContextPopoverModel,
} from './chat-context-popover-model';
import { resolvePalette, THEME_STYLE_IDS } from './theme';
import { setLanguagePreference, t } from './i18n';
import './i18n-chat';
import type { AgyQuotaSnapshot } from './agy-quota-model';
import type { NodeTokenUsageSummary, OpencodeUsageSnapshot, TokenUsageWindow } from './token-usage-model';
import type { NodeTokenUsageSeries } from './token-usage-viz-model';

let pass = 0;
let total = 0;
const ck = (name: string, cond: boolean, detail?: unknown) => {
  total++;
  if (cond) {
    pass++;
    console.log('✅', name);
  } else {
    console.error('❌', name, detail ?? '');
  }
};

const mkWin = (input: number, output: number, cache = 0): TokenUsageWindow => ({
  input_tokens: input,
  output_tokens: output,
  total_tokens: input + output,
  cache_read_tokens: cache,
  turns: 5,
  cost_usd: 0,
  models: 1,
  first_hour: null,
  last_hour: null,
});

const ctx0: OpencodeUsageSnapshot = {
  observed_at: '2026-12-13T05:00:00Z',
  context_tokens: 0,
  context_limit: 128_000,
  session_input: null,
  session_output: null,
  session_cache_read: null,
  cost_usd: null,
};
const ctx38: OpencodeUsageSnapshot = {
  observed_at: '2026-12-13T05:00:00Z',
  context_tokens: 48_640,
  context_limit: 128_000,
  session_input: null,
  session_output: null,
  session_cache_read: null,
  cost_usd: null,
};
const ctxBadDenom: OpencodeUsageSnapshot = {
  observed_at: '2026-12-13T05:00:00Z',
  context_tokens: 48_640,
  context_limit: 0,
  session_input: null,
  session_output: null,
  session_cache_read: null,
  cost_usd: null,
};
const agyOnly: AgyQuotaSnapshot = {
  status: 'ok',
  observed_at: '2026-12-13T05:00:00Z',
  active_group: 'Claude',
  weekly_remaining_pct: 62,
  weekly_reset_at: null,
  five_hour_remaining_pct: 88,
  five_hour_reset_at: null,
  groups: [],
};

// 1. DoD 1 — 桌面统一入口按钮（全无数据零占位、紧空间收「用量」、有占比前置「上下文 XX%」、AGY 不冒充）
{
  const usageBoth: NodeTokenUsageSummary = {
    node_id: 'n_1',
    alias: 'bot',
    h24: mkWin(6_483_000, 517_000, 444_000_000), // raw sum = 7_000_000 -> 7M
    d7: mkWin(16_200_000, 1_800_000, 900_000_000), // raw sum = 18_000_000 -> 18M
  };

  const full = buildChatHeaderUsageEntry({ opencodeUsage: ctx38, tokenUsage: usageBoth, compact: false, lang: 'zh' });
  const usageOnly = buildChatHeaderUsageEntry({ opencodeUsage: null, tokenUsage: usageBoth, compact: false, lang: 'zh' });
  const ctxOnly = buildChatHeaderUsageEntry({ opencodeUsage: ctx38, tokenUsage: null, compact: false, lang: 'zh' });
  const compactEntry = buildChatHeaderUsageEntry({ opencodeUsage: ctx38, tokenUsage: usageBoth, compact: true, lang: 'zh' });
  const empty = buildChatHeaderUsageEntry({ opencodeUsage: null, tokenUsage: null, compact: false, lang: 'zh' });
  const agyOnlyEntry = buildChatHeaderUsageEntry({ opencodeUsage: null, tokenUsage: usageBoth, agyQuota: agyOnly, compact: false, lang: 'zh' });

  ck('桌面统一入口：有占比+累计显示「上下文 38% · 24h 7M · 7d 18M」，仅累计显示「24h 7M · 7d 18M」，仅占比显示「上下文 38%」',
    full?.label === '上下文 38% · 24h 7M · 7d 18M'
    && usageOnly?.label === '24h 7M · 7d 18M'
    && ctxOnly?.label === '上下文 38%',
    { full: full?.label, usageOnly: usageOnly?.label, ctxOnly: ctxOnly?.label });

  ck('桌面空间紧时收为「用量」；全无数据与仅 AGY 配额时返回 null 零占位',
    compactEntry?.label === '用量'
    && empty === null
    && agyOnlyEntry === null,
    { compact: compactEntry?.label, empty, agyOnlyEntry });

  ck('读屏标签包含未缩写精确数字与明确周期',
    !!full?.a11yLabel.includes('48,640')
    && !!full?.a11yLabel.includes('7,000,000')
    && !!full?.a11yLabel.includes('18,000,000')
    && !!full?.a11yLabel.includes('近 24 小时')
    && !!full?.a11yLabel.includes('近 7 天'),
    full?.a11yLabel);
}

// 2. DoD 2 — 0% / 38% / 未知 / 仅 AGY 夹具与 loading / error / empty_all 严隔离
{
  const m0 = resolveChatContextPopoverModel({ opencodeUsage: ctx0, tokenUsage: null, seriesStatus: 'ready' });
  const m38 = resolveChatContextPopoverModel({ opencodeUsage: ctx38, tokenUsage: null, seriesStatus: 'ready' });
  const mBad = resolveChatContextPopoverModel({ opencodeUsage: ctxBadDenom, tokenUsage: null, seriesStatus: 'ready' });
  const mAgy = resolveChatContextPopoverModel({ opencodeUsage: null, tokenUsage: null, agyQuota: agyOnly, seriesStatus: 'ready' });
  const mLoad = resolveChatContextPopoverModel({ opencodeUsage: null, tokenUsage: null, seriesStatus: 'loading' });
  const mErr = resolveChatContextPopoverModel({ opencodeUsage: null, tokenUsage: null, seriesStatus: 'error' });

  ck('0% 与 38% 输出精确 ratio（0 与 0.38）与 panelState=content；未知/非法分母与仅 AGY 无占比无轨道',
    m0.panelState === 'content' && m0.context?.pct === 0 && m0.context?.ratio === 0 && !m0.hasAnyUsage
    && m38.panelState === 'content' && m38.context?.pct === 38 && Math.abs((m38.context?.ratio ?? 0) - 0.38) < 0.001
    && mBad.panelState === 'empty_all' && mBad.context === null
    && mAgy.panelState === 'empty_all' && mAgy.context === null);

  ck('loading / error / empty_all 三态严格分离且已知数值不因趋势失败而消失',
    mLoad.panelState === 'loading'
    && mErr.panelState === 'error'
    && resolveChatContextPopoverModel({ opencodeUsage: ctx38, tokenUsage: null, seriesStatus: 'error' }).panelState === 'content'
    && resolveChatContextPopoverModel({ opencodeUsage: ctx38, tokenUsage: null, seriesStatus: 'error' }).showSeriesErrorInline === true);
}

// 3. DoD 3 — 原数 input+output 再格式化、444M 缓存不入 7M 总计、h24/d7 同周期驱动与零跨周期回填
{
  const w24 = computeWindowArithmetic('h24', mkWin(6_483_000, 517_000, 444_000_000));
  ck('原数总计严格等于 input + output（6,483,000 + 517,000 = 7,000,000 -> 7M），444M 缓存绝不加总',
    w24?.totalRaw === 7_000_000
    && w24.totalText === '7M'
    && w24.inputText === '6.5M'
    && w24.outputText === '517K'
    && w24.cacheRaw === 444_000_000
    && w24.cacheText === '444M',
    w24);

  const seriesBoth: NodeTokenUsageSeries = {
    h24: mkWin(6_483_000, 517_000, 444_000_000),
    d7: mkWin(16_200_000, 1_800_000, 910_000_000),
    hourly_24h: [
      { hour: '2026-12-13T04:00:00Z', input_tokens: 1000, output_tokens: 200, total_tokens: 1200, cache_read_tokens: 0, cost_usd: 0 },
      { hour: '2026-12-13T05:00:00Z', input_tokens: 2000, output_tokens: 500, total_tokens: 2500, cache_read_tokens: 0, cost_usd: 0 },
    ],
    daily_30d: Array.from({ length: 10 }, (_, i) => ({
      date: `2026-12-${String(i + 4).padStart(2, '0')}`,
      input_tokens: 1_000_000,
      output_tokens: 200_000,
      total_tokens: 1_200_000,
      cache_read_tokens: 0,
      cost_usd: 0,
    })),
    fetchedAt: Date.now(),
  };

  const p24 = resolveChatContextPopoverModel({ opencodeUsage: ctx38, series: seriesBoth, seriesStatus: 'ready', selectedPeriod: 'h24' });
  const p7 = resolveChatContextPopoverModel({ opencodeUsage: ctx38, series: seriesBoth, seriesStatus: 'ready', selectedPeriod: 'd7' });
  ck('h24 / d7 切换时摘要、输入输出、缓存与趋势图严格同周期，且本轮占比保持 38% 不变',
    p24.canSwitchPeriod === true && p24.activePeriod === 'h24' && p24.activeStats?.totalText === '7M' && p24.trend?.kind === 'h24' && p24.context?.pct === 38
    && p7.canSwitchPeriod === true && p7.activePeriod === 'd7' && p7.activeStats?.totalText === '18M' && p7.trend?.kind === 'd7' && p7.trend.points.length === 7 && p7.context?.pct === 38);

  // 仅 d7 窗口：自动选 d7、单窗口静态标签、不冒充 h24；且缺 daily_30d 时隐图不回填 hourly_24h
  const onlyD7NoDaily: NodeTokenUsageSeries = {
    h24: null,
    d7: mkWin(16_200_000, 1_800_000, 910_000_000),
    hourly_24h: seriesBoth.hourly_24h,
    daily_30d: null,
    fetchedAt: Date.now(),
  };
  const mOnlyD7 = resolveChatContextPopoverModel({ series: onlyD7NoDaily, seriesStatus: 'ready', selectedPeriod: 'h24' });
  ck('仅 d7 时自动归位 d7 且 canSwitchPeriod=false（不冒充 h24），缺 d7 序列时隐图绝不回填 hourly_24h',
    mOnlyD7.activePeriod === 'd7' && mOnlyD7.canSwitchPeriod === false && mOnlyD7.activeStats?.totalText === '18M' && mOnlyD7.trend === null);
}

// 4. DoD 4 — 桌面浮层定位（宽 360、锚定右缘、距顶栏下沿 8、距视口 ≥12）
{
  const anchored = computeDesktopPopoverPosition({
    viewportWidth: 1280,
    viewportHeight: 900,
    headerHeight: 56,
    anchorRect: { x: 1020, y: 12, width: 180, height: 44 },
  });
  const unanchored = computeDesktopPopoverPosition({
    viewportWidth: 1280,
    viewportHeight: 900,
    headerHeight: 56,
    anchorRect: null,
  });
  ck('桌面浮层宽 360、锚定按钮右缘、距顶栏下沿 8px、距视口四边 ≥12px；无锚点靠右对齐',
    anchored.width === 360
    && anchored.left + anchored.width === 1200
    && anchored.top === 64
    && anchored.left >= 12 && anchored.left + anchored.width <= 1280 - 12
    && unanchored.width === 360 && unanchored.left + unanchored.width === 1280 - 12 && unanchored.top === 64,
    { anchored, unanchored });
}

// 5. DoD 5 — 5 主题 × 浅/深色（10 组合）WCAG 2.1 对比度全检 + 读数表
{
  const parseRgb = (c: string): [number, number, number, number] => {
    if (c.startsWith('#')) {
      const h = c.slice(1);
      const full = h.length === 3 ? h.split('').map(x => x + x).join('') : h;
      return [parseInt(full.slice(0, 2), 16), parseInt(full.slice(2, 4), 16), parseInt(full.slice(4, 6), 16), 1];
    }
    const m = /rgba?\(\s*([\d.]+)\s*,\s*([\d.]+)\s*,\s*([\d.]+)(?:\s*,\s*([\d.]+))?\s*\)/.exec(c);
    if (!m) throw new Error(`unsupported color: ${c}`);
    return [Number(m[1]), Number(m[2]), Number(m[3]), m[4] === undefined ? 1 : Number(m[4])];
  };
  const blend = (fg: string, bg: string): [number, number, number] => {
    const [r1, g1, b1, a] = parseRgb(fg);
    const [r2, g2, b2] = parseRgb(bg);
    return [r1 * a + r2 * (1 - a), g1 * a + g2 * (1 - a), b1 * a + b2 * (1 - a)];
  };
  const lum = ([r, g, b]: [number, number, number]): number => {
    const f = (v: number) => { const s = v / 255; return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4; };
    return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b);
  };
  const cr = (fg: string, bg: string): number => {
    const l1 = lum(blend(fg, bg));
    const l2 = lum(blend(bg, bg));
    return (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05);
  };

  const failures: string[] = [];
  for (const style of THEME_STYLE_IDS) {
    for (const mode of ['light', 'dark'] as const) {
      const p = resolvePalette(mode, style);
      const hovFlt = `rgb(${blend(p.rowHover, p.floatingBg).map(v => Math.round(v)).join(',')})`;
      const textPairs: Array<[string, number]> = [
        ['text/floatingBg', cr(p.text, p.floatingBg)],
        ['textSecondary/floatingBg', cr(p.textSecondary, p.floatingBg)],
        ['text/railActiveBg', cr(p.text, p.railActiveBg)],
        ['accent/floatingBg(retry)', cr(p.accent, p.floatingBg)],
        ['text/subtleFill(headerPill)', cr(p.text, p.subtleFill)],
        ['textSecondary/subtleFill', cr(p.textSecondary, p.subtleFill)],
        ['text/rowHover(flt)', cr(p.text, hovFlt)],
        ['textSecondary/rowHover(flt)', cr(p.textSecondary, hovFlt)],
      ];
      for (const [k, v] of textPairs) {
        if (v < 4.5) failures.push(`${style}/${mode} ${k}=${v.toFixed(2)}<4.5`);
      }
      const uiPairs: Array<[string, number]> = [
        ['accent/subtleFill(progressBar)', cr(p.accent, p.subtleFill)],
        ['accent/railActiveBg(selectedMark)', cr(p.accent, p.railActiveBg)],
        ['accent/bg(headerFocusRing)', cr(p.accent, p.bg)],
        ['textSecondary/floatingBg(closeIcon)', cr(p.textSecondary, p.floatingBg)],
      ];
      for (const [k, v] of uiPairs) {
        if (v < 3.0) failures.push(`${style}/${mode} ${k}=${v.toFixed(2)}<3.0`);
      }
    }
  }
  ck('5 主题 × 浅/深色（10 组合）全部满足文字 ≥4.5:1、图标/进度填充对轨道/选中标识/2px焦点环 ≥3:1',
    THEME_STYLE_IDS.length === 5 && failures.length === 0,
    failures.join('; '));
}

// 6. 中英文案与源码护栏（旧说教文案清除、零虚线环、Tab 焦点陷阱、≥44×44 热区）
{
  setLanguagePreference('zh');
  ck('中文新文案符合 #88079，且旧工程说教文案已彻底删除',
    t('token.context.popoverTitle') === '上下文与用量'
    && t('token.context.noReadingLine') === '本轮上下文暂无读数'
    && t('token.context.emptyAll') === '暂无上下文或用量数据'
    && t('token.context.cacheExcluded', { value: '444M' }) === '缓存命中 444M · 不计入总计'
    && t('token.context.unreported') === 'token.context.unreported');
  setLanguagePreference('en');
  ck('英文文案完整对齐',
    t('token.context.popoverTitle') === 'Context & usage'
    && t('token.context.noReadingLine') === 'No turn context reading'
    && t('token.context.emptyAll') === 'No context or usage data'
    && t('token.context.cacheExcluded', { value: '444M' }) === 'Cache read 444M · excluded from total');
  setLanguagePreference('zh');

  const popoverSrc = readFileSync(join(import.meta.dir, 'ChatContextPopover.tsx'), 'utf8');
  const i18nSrc = readFileSync(join(import.meta.dir, 'i18n-chat.ts'), 'utf8');
  ck('源码守卫：无旧工程腔文案、无 ContextRingSvg 虚线环、具 Tab 焦点陷阱、Esc 关闭、44×44 按钮与减动效支持',
    !i18nSrc.includes('旧版本不会用 0')
    && !i18nSrc.includes('older versions will not fake 0%')
    && !popoverSrc.includes('ContextRingSvg')
    && popoverSrc.includes("e.key === 'Tab'")
    && popoverSrc.includes("e.key === 'Escape'")
    && popoverSrc.includes('useReduceMotion')
    && popoverSrc.includes('width: 44')
    && popoverSrc.includes('minHeight: 44'));
}

console.log(`\nchat-context-popover: ${pass}/${total} passed`);
if (pass !== total) process.exit(1);
