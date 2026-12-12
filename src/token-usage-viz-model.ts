// #6054 — Pure visualization model for Chat header context ring, 24h smooth SVG area curve,
// and 30d GitHub Contribution-style 5-level heatmap.
//
// Zero react-native imports so unit tests run directly under bun.
// Strictly aligns with Hub #6053 `/api/token-usage?...&include_series=1` contract:
//   - total_tokens = input_tokens + output_tokens (cache_read_tokens isolated)
//   - Missing context_tokens / context_limit NEVER fakes 0% (returns hasData=false, pctText="—")
//   - Legacy Hubs without hourly_24h / daily_30d return null series (charts hide gracefully)
import type { AgyQuotaSnapshot } from './agy-quota-model';
import {
  buildTokenUsageIndex,
  formatTokenCount,
  hasActiveAgyQuota,
  resolveSessionTokenUsage,
  type ContextUsageTone,
  type NodeTokenUsageSummary,
  type OpencodeUsageSnapshot,
  type TokenUsageWindow,
} from './token-usage-model';

export interface TokenUsageHourlyPoint {
  hour: string;
  input_tokens: number;
  output_tokens: number;
  /** Always strictly `input_tokens + output_tokens`. */
  total_tokens: number;
  cache_read_tokens: number;
  cost_usd: number;
}

export interface TokenUsageDailyPoint {
  date: string;
  input_tokens: number;
  output_tokens: number;
  /** Always strictly `input_tokens + output_tokens`. */
  total_tokens: number;
  cache_read_tokens: number;
  cost_usd: number;
  active_nodes?: number;
}

export interface NodeTokenUsageSeries {
  hourly_24h: TokenUsageHourlyPoint[] | null;
  daily_30d: TokenUsageDailyPoint[] | null;
  h24: TokenUsageWindow | null;
  d7: TokenUsageWindow | null;
  fetchedAt: number;
}

export type ContextRingState =
  | {
      hasData: true;
      pct: number;
      ratio: number;
      contextTokens: number;
      contextLimit: number;
      tone: ContextUsageTone;
      compactText: string;
      pctText: string;
    }
  | {
      hasData: false;
      pct: null;
      ratio: null;
      tone: 'empty';
      pctText: '—';
    };

export interface HourlyAreaPoint {
  x: number;
  y: number;
  hour: string;
  total_tokens: number;
}

export interface HourlyAreaChartModel {
  linePath: string;
  areaPath: string;
  points: HourlyAreaPoint[];
  maxTokens: number;
  total24h: number;
  hasAnyUsage: boolean;
  width: number;
  height: number;
}

export type HeatmapLevel = 0 | 1 | 2 | 3 | 4;

export interface HeatmapCell {
  date: string;
  total_tokens: number;
  level: HeatmapLevel;
}

export interface DailyHeatmapModel {
  cells: HeatmapCell[];
  maxTokens: number;
  total30d: number;
  activeDays: number;
}

function nonNegNum(raw: unknown): number {
  const n = typeof raw === 'number' ? raw : typeof raw === 'string' && raw.trim() ? Number(raw) : NaN;
  return Number.isFinite(n) && n > 0 ? n : 0;
}

function trimOrNull(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const t = raw.trim();
  return t ? t : null;
}

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

/**
 * Compute context ring state from `opencode_usage`.
 * Honest fallback invariant (#6054 / #6149):
 *   - Missing tokens, negative tokens, NaN/Infinity, or limit <= 0 NEVER fakes 0%.
 *   - Genuine `context_tokens === 0` with `context_limit > 0` IS a credible 0% reading (`hasData: true, pct: 0, pctText: '0%'`).
 * Thresholds per #6054: <=75% healthy mint, >75% amber warning, >90% coral critical.
 */
export function computeContextRingState(
  opencodeUsage: OpencodeUsageSnapshot | null | undefined,
): ContextRingState {
  if (
    !opencodeUsage
    || typeof opencodeUsage.context_tokens !== 'number'
    || !Number.isFinite(opencodeUsage.context_tokens)
    || opencodeUsage.context_tokens < 0
    || typeof opencodeUsage.context_limit !== 'number'
    || !Number.isFinite(opencodeUsage.context_limit)
    || opencodeUsage.context_limit <= 0
  ) {
    return {
      hasData: false,
      pct: null,
      ratio: null,
      tone: 'empty',
      pctText: '—',
    };
  }
  const tokens = Math.max(0, Math.round(opencodeUsage.context_tokens));
  const limit = Math.max(1, Math.round(opencodeUsage.context_limit));
  const ratio = Math.min(1, Math.max(0, tokens / limit));
  const pct = Math.min(100, Math.max(0, Math.round(ratio * 100)));
  const tone: ContextUsageTone = pct > 90 ? 'critical' : pct > 75 ? 'warning' : 'healthy';
  return {
    hasData: true,
    pct,
    ratio,
    contextTokens: tokens,
    contextLimit: limit,
    tone,
    compactText: `${formatTokenCount(tokens)} / ${formatTokenCount(limit)} · ${pct}%`,
    pctText: `${pct}%`,
  };
}

/** SVG circle arc geometry for `<Circle strokeDasharray / strokeDashoffset />`. */
export function contextRingArc(
  size: number,
  strokeWidth: number,
  ratio: number | null,
): { cx: number; cy: number; r: number; circumference: number; dashOffset: number } {
  const safeSize = Math.max(8, size);
  const safeStroke = Math.max(1, Math.min(strokeWidth, safeSize / 3));
  const cx = safeSize / 2;
  const cy = safeSize / 2;
  const r = (safeSize - safeStroke) / 2;
  const circumference = 2 * Math.PI * r;
  const clamped = ratio === null || !Number.isFinite(ratio) ? 0 : Math.min(1, Math.max(0, ratio));
  const dashOffset = circumference * (1 - clamped);
  return { cx, cy, r, circumference, dashOffset };
}

/** Runtimes that report OpenCode/Claude/Codex token or context usage. */
export function isUsageCapableRuntime(runtime: string | null | undefined): boolean {
  if (typeof runtime !== 'string') return false;
  const lower = runtime.trim().toLowerCase();
  if (!lower) return false;
  return lower.includes('opencode') || lower.includes('claude') || lower.includes('codex');
}

export type ContextReadingStatus =
  | { kind: 'ready'; ring: Extract<ContextRingState, { hasData: true }> }
  | { kind: 'empty' }
  | { kind: 'unsupported' };

/**
 * #6149 — Classify turn-context availability for ChatInfoPanel & ChatContextPopover:
 *   - `'ready'`: credible `context_tokens / context_limit` ratio (including real 0%)
 *   - `'empty'`: capable or unknown runtime without a valid reading yet ("暂无上下文读数")
 *   - `'unsupported'`: runtime known not to report turn-context ratio (e.g. Antigravity / Grok) ("不支持")
 * 7-day token usage and AGY quota NEVER impersonate turn-context ratio.
 */
export function resolveContextReadingStatus(params: {
  opencodeUsage?: OpencodeUsageSnapshot | null;
  agyQuota?: AgyQuotaSnapshot | null;
  runtime?: string | null;
}): ContextReadingStatus {
  const ring = computeContextRingState(params.opencodeUsage);
  if (ring.hasData) return { kind: 'ready', ring };
  const rt = typeof params.runtime === 'string' ? params.runtime.trim() : '';
  if (rt && !isUsageCapableRuntime(rt)) return { kind: 'unsupported' };
  if (!rt && hasActiveAgyQuota(params.agyQuota)) return { kind: 'unsupported' };
  return { kind: 'empty' };
}

/**
 * #6149 — Show header context ring button ONLY when a credible context ratio exists
 * (including genuine 0%). Missing data, invalid denominator, unsupported runtime,
 * 7-day token totals, and AGY quota NEVER render an empty/dashed placeholder ring.
 */
export function shouldShowContextRing(params: {
  opencodeUsage?: OpencodeUsageSnapshot | null;
  tokenUsage?: NodeTokenUsageSummary | null;
  agyQuota?: AgyQuotaSnapshot | null;
  runtime?: string | null;
}): boolean {
  return computeContextRingState(params.opencodeUsage).hasData;
}

/**
 * Parse Hub #6053 `/api/token-usage?...&include_windows=1&include_series=1` response.
 * Legacy Hubs without `hourly_24h` / `daily_30d` return `hourly_24h: null, daily_30d: null`.
 */
export function parseNodeTokenUsageSeries(
  raw: unknown,
  opts?: {
    nodeId?: string | null;
    alias?: string | null;
    networkId?: string | null;
    fetchedAt?: number;
  },
): NodeTokenUsageSeries | null {
  if (!raw || typeof raw !== 'object') return null;
  const body = raw as Record<string, unknown>;
  if (body.ok === false) return null;

  let hourly_24h: TokenUsageHourlyPoint[] | null = null;
  if (Array.isArray(body.hourly_24h) && body.hourly_24h.length > 0) {
    const out: TokenUsageHourlyPoint[] = [];
    for (const item of body.hourly_24h) {
      if (!item || typeof item !== 'object') continue;
      const r = item as Record<string, unknown>;
      const hour = trimOrNull(r.hour);
      if (!hour) continue;
      const input_tokens = Math.round(nonNegNum(r.input_tokens));
      const output_tokens = Math.round(nonNegNum(r.output_tokens));
      const cache_read_tokens = Math.round(nonNegNum(r.cache_read_tokens));
      const cost_usd = Number(nonNegNum(r.cost_usd).toFixed(6));
      out.push({
        hour,
        input_tokens,
        output_tokens,
        total_tokens: input_tokens + output_tokens,
        cache_read_tokens,
        cost_usd,
      });
    }
    if (out.length > 0) hourly_24h = out;
  }

  let daily_30d: TokenUsageDailyPoint[] | null = null;
  if (Array.isArray(body.daily_30d) && body.daily_30d.length > 0) {
    const out: TokenUsageDailyPoint[] = [];
    for (const item of body.daily_30d) {
      if (!item || typeof item !== 'object') continue;
      const r = item as Record<string, unknown>;
      const date = trimOrNull(r.date);
      if (!date) continue;
      const input_tokens = Math.round(nonNegNum(r.input_tokens));
      const output_tokens = Math.round(nonNegNum(r.output_tokens));
      const cache_read_tokens = Math.round(nonNegNum(r.cache_read_tokens));
      const cost_usd = Number(nonNegNum(r.cost_usd).toFixed(6));
      const activeNodes = r.active_nodes !== undefined ? Math.round(nonNegNum(r.active_nodes)) : undefined;
      out.push({
        date,
        input_tokens,
        output_tokens,
        total_tokens: input_tokens + output_tokens,
        cache_read_tokens,
        cost_usd,
        ...(activeNodes !== undefined ? { active_nodes: activeNodes } : {}),
      });
    }
    if (out.length > 0) daily_30d = out;
  }

  const fetchedAt = opts?.fetchedAt ?? Date.now();
  const netId = trimOrNull(opts?.networkId) ?? trimOrNull(body.network_id);
  const idx = buildTokenUsageIndex(raw, undefined, fetchedAt, netId);
  const resolved = resolveSessionTokenUsage(
    { node_id: opts?.nodeId ?? null, alias: opts?.alias ?? null, network_id: netId },
    idx,
    netId,
  );

  return {
    hourly_24h,
    daily_30d,
    h24: resolved?.h24 ?? null,
    d7: resolved?.d7 ?? null,
    fetchedAt,
  };
}

export function hasRenderableUsageSeries(series: NodeTokenUsageSeries | null | undefined): boolean {
  return !!series && ((series.hourly_24h?.length ?? 0) > 0 || (series.daily_30d?.length ?? 0) > 0);
}

/**
 * Build Apple Battery-style smooth monotone cubic Bezier SVG stroke & area paths for `hourly_24h`.
 * Uses Fritsch-Carlson tangent clamping so smooth curves NEVER overshoot below baseline or above peak.
 */
export function buildHourlyAreaChart(
  hourly: readonly TokenUsageHourlyPoint[],
  opts?: { width?: number; height?: number; padX?: number; padTop?: number; padBottom?: number },
): HourlyAreaChartModel {
  const width = Math.max(40, opts?.width ?? 260);
  const height = Math.max(24, opts?.height ?? 56);
  const padX = opts?.padX ?? 4;
  const padTop = opts?.padTop ?? 6;
  const padBottom = opts?.padBottom ?? 4;
  const innerW = Math.max(1, width - padX * 2);
  const innerH = Math.max(1, height - padTop - padBottom);
  const baseY = height - padBottom;

  if (hourly.length === 0) {
    return {
      linePath: '',
      areaPath: '',
      points: [],
      maxTokens: 0,
      total24h: 0,
      hasAnyUsage: false,
      width,
      height,
    };
  }

  let maxTokens = 0;
  let total24h = 0;
  for (const h of hourly) {
    const v = Math.max(0, h.total_tokens);
    if (v > maxTokens) maxTokens = v;
    total24h += v;
  }
  const hasAnyUsage = maxTokens > 0;
  const denom = Math.max(1, hourly.length - 1);

  const points: HourlyAreaPoint[] = hourly.map((h, i) => {
    const v = Math.max(0, h.total_tokens);
    const x = round2(padX + (hourly.length === 1 ? innerW / 2 : (i / denom) * innerW));
    const y = hasAnyUsage
      ? round2(baseY - (v / maxTokens) * innerH)
      : round2(baseY);
    return { x, y, hour: h.hour, total_tokens: v };
  });

  if (points.length === 1) {
    const p = points[0]!;
    const linePath = `M ${padX} ${p.y} L ${round2(width - padX)} ${p.y}`;
    const areaPath = `${linePath} L ${round2(width - padX)} ${baseY} L ${padX} ${baseY} Z`;
    return { linePath, areaPath, points, maxTokens, total24h, hasAnyUsage, width, height };
  }

  // Compute monotone slopes (Fritsch-Carlson) so smooth curves never dip below baseY.
  const n = points.length;
  const dx: number[] = [];
  const dy: number[] = [];
  const sec: number[] = [];
  for (let i = 0; i < n - 1; i++) {
    const dxi = Math.max(0.001, points[i + 1]!.x - points[i]!.x);
    const dyi = points[i + 1]!.y - points[i]!.y;
    dx.push(dxi);
    dy.push(dyi);
    sec.push(dyi / dxi);
  }
  const tangents = new Array<number>(n).fill(0);
  tangents[0] = sec[0]!;
  tangents[n - 1] = sec[n - 2]!;
  for (let i = 1; i < n - 1; i++) {
    const s0 = sec[i - 1]!;
    const s1 = sec[i]!;
    if (s0 * s1 <= 0) {
      tangents[i] = 0;
    } else {
      tangents[i] = (s0 + s1) / 2;
    }
  }
  for (let i = 0; i < n - 1; i++) {
    const s = sec[i]!;
    if (Math.abs(s) < 1e-9) {
      tangents[i] = 0;
      tangents[i + 1] = 0;
    } else {
      const a = tangents[i]! / s;
      const b = tangents[i + 1]! / s;
      const h = Math.hypot(a, b);
      if (h > 3) {
        const tau = 3 / h;
        tangents[i] = tau * a * s;
        tangents[i + 1] = tau * b * s;
      }
    }
  }

  const segs: string[] = [`M ${points[0]!.x} ${points[0]!.y}`];
  for (let i = 0; i < n - 1; i++) {
    const p0 = points[i]!;
    const p1 = points[i + 1]!;
    const step = dx[i]!;
    const cp1x = round2(p0.x + step / 3);
    const cp1y = round2(Math.min(baseY, Math.max(padTop, p0.y + (tangents[i]! * step) / 3)));
    const cp2x = round2(p1.x - step / 3);
    const cp2y = round2(Math.min(baseY, Math.max(padTop, p1.y - (tangents[i + 1]! * step) / 3)));
    segs.push(`C ${cp1x} ${cp1y}, ${cp2x} ${cp2y}, ${p1.x} ${p1.y}`);
  }

  const linePath = segs.join(' ');
  const firstX = points[0]!.x;
  const lastX = points[n - 1]!.x;
  const areaPath = `${linePath} L ${lastX} ${baseY} L ${firstX} ${baseY} Z`;

  return { linePath, areaPath, points, maxTokens, total24h, hasAnyUsage, width, height };
}

/**
 * Classify `daily_30d` buckets into GitHub Contribution-style 5-level intensity grid (0..4).
 */
export function buildDailyHeatmap(daily: readonly TokenUsageDailyPoint[]): DailyHeatmapModel {
  if (daily.length === 0) {
    return { cells: [], maxTokens: 0, total30d: 0, activeDays: 0 };
  }

  let maxTokens = 0;
  let total30d = 0;
  let activeDays = 0;
  const positives: number[] = [];

  for (const d of daily) {
    const v = Math.max(0, d.total_tokens);
    total30d += v;
    if (v > 0) {
      activeDays++;
      positives.push(v);
      if (v > maxTokens) maxTokens = v;
    }
  }

  positives.sort((a, b) => a - b);
  const quantile = (q: number) => {
    if (positives.length === 0) return 0;
    const idx = Math.min(positives.length - 1, Math.floor(q * (positives.length - 1)));
    return positives[idx]!;
  };
  const useQuantiles = positives.length >= 4 && positives[0]! < positives[positives.length - 1]!;
  const q1 = useQuantiles ? quantile(0.25) : maxTokens * 0.25;
  const q2 = useQuantiles ? quantile(0.5) : maxTokens * 0.5;
  const q3 = useQuantiles ? quantile(0.75) : maxTokens * 0.75;

  const classify = (v: number): HeatmapLevel => {
    if (v <= 0 || maxTokens <= 0) return 0;
    if (v >= maxTokens) return 4;
    if (v > q3) return 4;
    if (v > q2) return 3;
    if (v > q1) return 2;
    return 1;
  };

  const cells: HeatmapCell[] = daily.map(d => {
    const v = Math.max(0, d.total_tokens);
    return {
      date: d.date,
      total_tokens: v,
      level: classify(v),
    };
  });

  return { cells, maxTokens, total30d, activeDays };
}

/** GitHub Contribution-inspired low-saturation Apple mint palette for light & dark themes. */
export function heatmapCellColor(level: HeatmapLevel, mode: 'light' | 'dark'): string {
  if (mode === 'dark') {
    switch (level) {
      case 0: return 'rgba(255, 255, 255, 0.07)';
      case 1: return '#1A3B31';
      case 2: return '#245B49';
      case 3: return '#338A6C';
      case 4: return '#5BBF98';
    }
  }
  switch (level) {
    case 0: return 'rgba(15, 23, 42, 0.06)';
    case 1: return '#D5F0E3';
    case 2: return '#9CE0C2';
    case 3: return '#5CC79B';
    case 4: return '#2E9E72';
  }
}

export type TokenUsageVizTab = '24h' | '30d';

/**
 * Pure active-tab derivation for `TokenUsageVizPanel`:
 * - Before the user manually picks a tab (`preferredTab === null`), always default to `'24h'`
 *   once data arrives (including after an initial `series === null` loading frame), falling back
 *   to `'30d'` only when `hourly_24h` is absent and `daily_30d` is present.
 * - Once the user explicitly chooses a tab, honor it whenever that series is available.
 */
export function resolveVizActiveTab(
  preferredTab: TokenUsageVizTab | null,
  series: NodeTokenUsageSeries | null | undefined,
): TokenUsageVizTab {
  const has24h = (series?.hourly_24h?.length ?? 0) > 0;
  const has30d = (series?.daily_30d?.length ?? 0) > 0;
  if (preferredTab === '30d' && has30d) return '30d';
  if (preferredTab === '24h' && has24h) return '24h';
  if (has24h) return '24h';
  if (has30d) return '30d';
  return '24h';
}
