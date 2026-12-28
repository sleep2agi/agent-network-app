/**
 * #6163 — Pure presentation & arithmetic model for the unified desktop header
 * Context & Usage entry button and the 「上下文与用量」 popover / bottom sheet.
 *
 * Zero react-native imports so unit tests run directly under Bun.
 * Strictly honors design spec #88079:
 * - Single unified desktop header entry combining credible turn context + cumulative usage;
 *   never renders a placeholder when neither exists; AGY quota never impersonates context.
 * - Single period state (`h24` | `d7`) drives both numeric summary and trend chart;
 *   missing series hides the chart and NEVER falls back to the other period.
 * - Raw-number arithmetic (`input_tokens + output_tokens` BEFORE formatting);
 *   `cache_read_tokens` is NEVER added to total or drawn as a proportion of total.
 */
import type { CodexQuotaViewModel } from './codex-quota-model';
import type { GrokQuotaViewModel } from './grok-quota-model';
import type { AgyQuotaSnapshot } from './agy-quota-model';
import {
  formatTokenCount,
  hasActiveAgyQuota,
  type NodeTokenUsageSummary,
  type OpencodeUsageSnapshot,
  type TokenUsageWindow,
} from './token-usage-model';
import {
  computeContextRingState,
  type ContextRingState,
  type NodeTokenUsageSeries,
  type TokenUsageDailyPoint,
  type TokenUsageHourlyPoint,
} from './token-usage-viz-model';

export type UsagePeriodKey = 'h24' | 'd7';
export type UsageSeriesStatus = 'idle' | 'loading' | 'ready' | 'error';

export interface WindowArithmetic {
  period: UsagePeriodKey;
  inputRaw: number;
  outputRaw: number;
  /** Strictly `inputRaw + outputRaw` (cache_read_tokens NEVER included). */
  totalRaw: number;
  cacheRaw: number;
  totalText: string;
  inputText: string;
  outputText: string;
  cacheText: string;
}

export interface ChatUsageQuota {
  provider: 'codex' | 'grok';
  summary: string;
  a11y: string;
  exhausted: boolean;
}

// The live views already discard expired windows and enforce AGY → Codex → Grok
// precedence. An official account balance does not apply to a Hub provider.
export function chatUsageQuota(
  codex: CodexQuotaViewModel | null,
  grok: GrokQuotaViewModel | null,
  usingProvider: boolean,
): ChatUsageQuota | null {
  if (codex) {
    if (usingProvider) return null;
    return {
      provider: 'codex',
      summary: codex.panelSummary,
      a11y: codex.a11ySummary,
      exhausted: !!(codex.fiveHour?.exhausted || codex.weekly?.exhausted),
    };
  }
  if (!grok?.headerText) return null;
  return {
    provider: 'grok',
    summary: grok.exhausted && grok.display_pct === null ? grok.panelSummary : grok.headerText,
    a11y: grok.a11ySummary,
    exhausted: grok.exhausted,
  };
}

export interface ChatHeaderUsageEntryModel {
  /** Compact mode for tighter desktop headers: renders 「用量 ⌄」 so identity & More never squeeze. */
  compact: boolean;
  /** Credible turn-context reading (null when absent, invalid denominator, or AGY-only). */
  context: Extract<ContextRingState, { hasData: true }> | null;
  /** Formatted cumulative summary (e.g. `24h 7M · 7d 18M`, `7d 18M`, or `24h 7M`), or null. */
  usageText: string | null;
  /** Context pill prefix text when credible & non-compact (e.g. `上下文 38%`). */
  contextText: string | null;
  /** Context and recent usage summary for the header tooltip. */
  label: string;
  /** Full unabbreviated screen-reader label including exact counts and periods. */
  a11yLabel: string;
}

export interface ChatContextPopoverModel {
  /** Turn-context section mode: credible progress bar, single-line empty notice, or omitted inside full-empty. */
  context: Extract<ContextRingState, { hasData: true }> | null;
  /** Effective cumulative windows (series overrides stale summary per window independently). */
  h24: WindowArithmetic | null;
  d7: WindowArithmetic | null;
  hasAnyUsage: boolean;
  /** Active period: defaults to h24 when available, auto-selects d7 when only d7 exists. */
  activePeriod: UsagePeriodKey;
  /** True only when BOTH h24 and d7 have usage data (renders interactive switcher); single window shows static label. */
  canSwitchPeriod: boolean;
  /** Numeric summary for `activePeriod`, or null if no cumulative usage exists. */
  activeStats: WindowArithmetic | null;
  /** Trend data strictly matching `activePeriod` — null when that period lacks series (never cross-fills!). */
  trend:
    | { kind: 'h24'; points: TokenUsageHourlyPoint[] }
    | { kind: 'd7'; points: TokenUsageDailyPoint[] }
    | null;
  /** Overall panel state so loading / error / empty-all are strictly separated and known values never vanish. */
  panelState: 'content' | 'loading' | 'error' | 'empty_all';
  /** Non-destructive series error notice shown when known numbers exist but series fetch failed. */
  showSeriesErrorInline: boolean;
  /** Non-destructive loading notice shown when context exists but cumulative series is still loading. */
  showSeriesLoadingInline: boolean;
}

function nonNegInt(raw: unknown): number {
  const n = typeof raw === 'number' ? raw : Number(raw);
  return Number.isFinite(n) && n > 0 ? Math.round(n) : 0;
}

/**
 * Compute raw `input + output` arithmetic BEFORE formatting (`token-usage-model.ts:6-7`).
 * Cache read tokens stay strictly isolated and are NEVER summed into `totalRaw`.
 */
export function computeWindowArithmetic(
  period: UsagePeriodKey,
  win: TokenUsageWindow | null | undefined,
): WindowArithmetic | null {
  if (!win) return null;
  const inputRaw = nonNegInt(win.input_tokens);
  const outputRaw = nonNegInt(win.output_tokens);
  const totalRaw = inputRaw + outputRaw;
  const cacheRaw = nonNegInt(win.cache_read_tokens);
  if (totalRaw <= 0 && cacheRaw <= 0) return null;
  return {
    period,
    inputRaw,
    outputRaw,
    totalRaw,
    cacheRaw,
    totalText: formatTokenCount(totalRaw),
    inputText: formatTokenCount(inputRaw),
    outputText: formatTokenCount(outputRaw),
    cacheText: formatTokenCount(cacheRaw),
  };
}

/**
 * Build the context and usage part of the tooltip. Session and quota are independent.
 * Returns `null` when neither credible turn-context nor cumulative usage exists
 * (AGY quota is independent and never impersonates context).
 */
export function buildChatHeaderUsageEntry(params: {
  opencodeUsage?: OpencodeUsageSnapshot | null;
  tokenUsage?: NodeTokenUsageSummary | null;
  agyQuota?: AgyQuotaSnapshot | null;
  compact?: boolean;
  lang?: 'zh' | 'en';
}): ChatHeaderUsageEntryModel | null {
  const lang = params.lang ?? 'zh';
  const ring = computeContextRingState(params.opencodeUsage);
  const context = ring.hasData ? ring : null;

  // AGY quota is independent and suppresses cumulative token usage badge on AGY nodes.
  const suppressUsage = hasActiveAgyQuota(params.agyQuota);
  const h24 = suppressUsage ? null : computeWindowArithmetic('h24', params.tokenUsage?.h24);
  const d7 = suppressUsage ? null : computeWindowArithmetic('d7', params.tokenUsage?.d7);
  const hasH24 = !!h24 && h24.totalRaw > 0;
  const hasD7 = !!d7 && d7.totalRaw > 0;

  let usageText: string | null = null;
  if (hasH24 && hasD7) {
    usageText = `24h ${h24!.totalText} · 7d ${d7!.totalText}`;
  } else if (hasD7) {
    usageText = `7d ${d7!.totalText}`;
  } else if (hasH24) {
    usageText = `24h ${h24!.totalText}`;
  }

  if (!context && !usageText) return null;

  const compact = !!params.compact;
  const contextText = context
    ? (lang === 'en' ? `Context ${context.pctText}` : `上下文 ${context.pctText}`)
    : null;

  const label = compact
    ? (lang === 'en' ? 'Usage' : '用量')
    : contextText && usageText
      ? `${contextText} · ${usageText}`
      : (contextText ?? usageText!);

  const a11yParts: string[] = [lang === 'en' ? 'Context & usage' : '上下文与用量'];
  if (context) {
    a11yParts.push(
      lang === 'en'
        ? `Turn context ${context.pctText}, ${context.contextTokens.toLocaleString()} of ${context.contextLimit.toLocaleString()} tokens`
        : `本轮上下文已用 ${context.pctText}，${context.contextTokens.toLocaleString()} / ${context.contextLimit.toLocaleString()} tokens`,
    );
  }
  if (hasH24) {
    a11yParts.push(
      lang === 'en'
        ? `Last 24 hours ${h24!.totalRaw.toLocaleString()} tokens`
        : `近 24 小时 ${h24!.totalRaw.toLocaleString()} tokens`,
    );
  }
  if (hasD7) {
    a11yParts.push(
      lang === 'en'
        ? `Last 7 days ${d7!.totalRaw.toLocaleString()} tokens`
        : `近 7 天 ${d7!.totalRaw.toLocaleString()} tokens`,
    );
  }

  return {
    compact,
    context,
    usageText,
    contextText,
    label,
    a11yLabel: a11yParts.join('，'),
  };
}

/**
 * Resolve the complete popover state machine (#88079).
 * - Guarantees 0%/38%/unknown/AGY-only separation.
 * - Guarantees `h24` / `d7` summary & trend stay strictly in the same period (zero cross-period fill).
 * - Preserves known numbers even when trend series is missing or errors.
 */
export function resolveChatContextPopoverModel(params: {
  opencodeUsage?: OpencodeUsageSnapshot | null;
  tokenUsage?: NodeTokenUsageSummary | null;
  series?: NodeTokenUsageSeries | null;
  seriesStatus?: UsageSeriesStatus;
  agyQuota?: AgyQuotaSnapshot | null;
  selectedPeriod?: UsagePeriodKey;
}): ChatContextPopoverModel {
  const ring = computeContextRingState(params.opencodeUsage);
  const context = ring.hasData ? ring : null;

  const suppressUsage = hasActiveAgyQuota(params.agyQuota);
  const rawH24 = suppressUsage ? null : (params.series?.h24 ?? params.tokenUsage?.h24 ?? null);
  const rawD7 = suppressUsage ? null : (params.series?.d7 ?? params.tokenUsage?.d7 ?? null);
  const h24 = computeWindowArithmetic('h24', rawH24);
  const d7 = computeWindowArithmetic('d7', rawD7);

  const hasH24 = !!h24;
  const hasD7 = !!d7;
  const hasAnyUsage = hasH24 || hasD7;
  const canSwitchPeriod = hasH24 && hasD7;

  let activePeriod: UsagePeriodKey = params.selectedPeriod ?? 'h24';
  if (activePeriod === 'h24' && !hasH24 && hasD7) activePeriod = 'd7';
  if (activePeriod === 'd7' && !hasD7 && hasH24) activePeriod = 'h24';

  const activeStats = activePeriod === 'h24' ? h24 : d7;

  // Same-period trend strictly: missing series hides the chart, NEVER cross-fills the other period.
  let trend: ChatContextPopoverModel['trend'] = null;
  if (hasAnyUsage && !suppressUsage) {
    if (activePeriod === 'h24' && (params.series?.hourly_24h?.length ?? 0) > 0) {
      trend = { kind: 'h24', points: params.series!.hourly_24h! };
    } else if (activePeriod === 'd7' && (params.series?.daily_30d?.length ?? 0) > 0) {
      trend = { kind: 'd7', points: params.series!.daily_30d!.slice(-7) };
    }
  }

  const status = params.seriesStatus ?? 'idle';
  let panelState: ChatContextPopoverModel['panelState'];
  if (context || hasAnyUsage) {
    panelState = 'content';
  } else if (status === 'loading') {
    panelState = 'loading';
  } else if (status === 'error') {
    panelState = 'error';
  } else {
    panelState = 'empty_all';
  }

  const showSeriesErrorInline = panelState === 'content' && status === 'error' && !trend;
  const showSeriesLoadingInline = panelState === 'content' && status === 'loading' && !hasAnyUsage;

  return {
    context,
    h24,
    d7,
    hasAnyUsage,
    activePeriod,
    canSwitchPeriod,
    activeStats,
    trend,
    panelState,
    showSeriesErrorInline,
    showSeriesLoadingInline,
  };
}

/**
 * Compute desktop popover coordinates anchored to the trigger button's right edge
 * (`width: 360`, `8px` below header bottom, `>= 12px` viewport clearance on all sides).
 * Falls back to chat-pane right alignment when opened from ChatInfoPanel without an anchor.
 */
export function computeDesktopPopoverPosition(params: {
  viewportWidth: number;
  viewportHeight: number;
  headerHeight: number;
  anchorRect?: { x: number; y: number; width: number; height: number } | null;
  edgeMargin?: number;
  cardWidth?: number;
}): { top: number; left: number; width: number; maxHeight: number } {
  const margin = params.edgeMargin ?? 12;
  const width = Math.min(params.cardWidth ?? 360, Math.max(240, params.viewportWidth - margin * 2));
  const rawTop = params.anchorRect
    ? Math.max(params.headerHeight, params.anchorRect.y + params.anchorRect.height) + 8
    : Math.max(44, params.headerHeight) + 8;
  const top = Math.max(margin, rawTop);
  const rawLeft = params.anchorRect
    ? params.anchorRect.x + params.anchorRect.width - width
    : params.viewportWidth - margin - width;
  const left = Math.max(margin, Math.min(rawLeft, params.viewportWidth - margin - width));
  const maxHeight = Math.max(180, params.viewportHeight - top - margin);
  return { top, left, width, maxHeight };
}
