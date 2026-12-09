// #6045 (parent #5338, PR1) — Pure token-usage aggregation, formatting & opencode_usage parsing.
//
// Zero react-native imports so unit tests can import directly under bun.
// Strict accounting invariant:
//   total_tokens = input_tokens + output_tokens
//   cache_read_tokens is tracked separately and NEVER added into total_tokens
//   (on OpenCode V2 cache reads are routinely 100x+ larger than input+output).
import { parseAgyQuotaSnapshot, type AgyQuotaSnapshot } from './agy-quota-model';

export type TokenUsageLang = 'zh' | 'en';
export type TokenUsageWindowKey = '24h' | '7d';
export type ContextUsageTone = 'healthy' | 'warning' | 'critical';

export interface TokenUsageWindow {
  input_tokens: number;
  output_tokens: number;
  /** Always strictly `input_tokens + output_tokens` (never includes cache_read_tokens). */
  total_tokens: number;
  /** Tracked separately; never folded into `total_tokens`. */
  cache_read_tokens: number;
  turns: number;
  cost_usd: number;
  models: number;
  first_hour: string | null;
  last_hour: string | null;
}

export interface OpencodeUsageSnapshot {
  observed_at: string | null;
  context_tokens: number | null;
  context_limit: number | null;
  session_input: number | null;
  session_output: number | null;
  session_cache_read: number | null;
  cost_usd: number | null;
}

export interface NodeTokenUsageSummary {
  node_id: string | null;
  alias: string | null;
  h24: TokenUsageWindow | null;
  d7: TokenUsageWindow | null;
}

export interface TokenUsageIndex {
  byNodeId: Map<string, NodeTokenUsageSummary>;
  byAlias: Map<string, NodeTokenUsageSummary>;
  fetchedAt: number;
}

export interface TokenUsageBadgeModel {
  text: string;
  tooltip: string;
  h24Tokens: number;
  d7Tokens: number;
}

export interface OpencodeContextModel {
  pct: number;
  tone: ContextUsageTone;
  label: string;
}

export function emptyTokenUsageIndex(fetchedAt = 0): TokenUsageIndex {
  return { byNodeId: new Map(), byAlias: new Map(), fetchedAt };
}

function nonNegNum(raw: unknown): number {
  const n = typeof raw === 'number' ? raw : typeof raw === 'string' && raw.trim() ? Number(raw) : NaN;
  return Number.isFinite(n) && n > 0 ? n : 0;
}

function nullableNonNegNum(raw: unknown): number | null {
  if (raw === null || raw === undefined || raw === '') return null;
  const n = typeof raw === 'number' ? raw : typeof raw === 'string' && raw.trim() ? Number(raw) : NaN;
  return Number.isFinite(n) && n >= 0 ? n : null;
}

function trimOrNull(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const t = raw.trim();
  return t ? t : null;
}

/**
 * Normalize a single Hub `/api/token-usage` node row or window object.
 * Enforces `total_tokens = input_tokens + output_tokens` regardless of upstream `total_tokens`.
 */
export function normalizeTokenWindow(raw: unknown): TokenUsageWindow | null {
  if (!raw || typeof raw !== 'object') return null;
  const r = raw as Record<string, unknown>;
  const input_tokens = Math.round(nonNegNum(r.input_tokens));
  const output_tokens = Math.round(nonNegNum(r.output_tokens));
  const cache_read_tokens = Math.round(nonNegNum(r.cache_read_tokens));
  const turns = Math.round(nonNegNum(r.turns));
  const cost_usd = Number(nonNegNum(r.cost_usd).toFixed(6));
  const models = Math.round(nonNegNum(r.models));
  const total_tokens = input_tokens + output_tokens;

  if (total_tokens === 0 && cache_read_tokens === 0 && turns === 0 && cost_usd === 0) {
    return null;
  }

  return {
    input_tokens,
    output_tokens,
    total_tokens,
    cache_read_tokens,
    turns,
    cost_usd,
    models,
    first_hour: trimOrNull(r.first_hour),
    last_hour: trimOrNull(r.last_hour),
  };
}

function upsertWindow(
  index: TokenUsageIndex,
  nodeId: string | null,
  alias: string | null,
  slot: 'h24' | 'd7',
  win: TokenUsageWindow | null,
): void {
  if (!win || (!nodeId && !alias)) return;
  let entry = (nodeId ? index.byNodeId.get(nodeId) : undefined)
    ?? (alias ? index.byAlias.get(alias) : undefined);
  if (!entry) {
    entry = { node_id: nodeId, alias, h24: null, d7: null };
  } else {
    if (!entry.node_id && nodeId) entry.node_id = nodeId;
    if (!entry.alias && alias) entry.alias = alias;
  }
  entry[slot] = win;
  if (entry.node_id) index.byNodeId.set(entry.node_id, entry);
  if (entry.alias) index.byAlias.set(entry.alias, entry);
}

function ingestNodesList(index: TokenUsageIndex, rawNodes: unknown, defaultSlot: 'h24' | 'd7'): void {
  if (!Array.isArray(rawNodes)) return;
  for (const item of rawNodes) {
    if (!item || typeof item !== 'object') continue;
    const row = item as Record<string, unknown>;
    const nodeId = trimOrNull(row.node_id);
    const alias = trimOrNull(row.alias);
    if (!nodeId && !alias) continue;
    const windows = row.windows && typeof row.windows === 'object' ? (row.windows as Record<string, unknown>) : null;
    if (windows && ('h24' in windows || 'd7' in windows)) {
      upsertWindow(index, nodeId, alias, 'h24', normalizeTokenWindow(windows.h24));
      upsertWindow(index, nodeId, alias, 'd7', normalizeTokenWindow(windows.d7));
    } else {
      upsertWindow(index, nodeId, alias, defaultSlot, normalizeTokenWindow(row));
    }
  }
}

function ingestPayload(index: TokenUsageIndex, payload: unknown, defaultSlot: 'h24' | 'd7'): void {
  if (!payload || typeof payload !== 'object') return;
  const body = payload as Record<string, unknown>;
  const topWindows = body.windows && typeof body.windows === 'object' ? (body.windows as Record<string, unknown>) : null;
  if (topWindows) {
    const h24Container = topWindows.h24 as Record<string, unknown> | unknown[] | undefined;
    const d7Container = topWindows.d7 as Record<string, unknown> | unknown[] | undefined;
    ingestNodesList(index, Array.isArray(h24Container) ? h24Container : h24Container?.nodes, 'h24');
    ingestNodesList(index, Array.isArray(d7Container) ? d7Container : d7Container?.nodes, 'd7');
  }
  ingestNodesList(index, body.nodes, defaultSlot);
}

/**
 * Build an indexed token-usage map from Hub `/api/token-usage` responses.
 * Supports both current dual-window queries (`since_hours=24` & `since_hours=168`)
 * and future combined `windows.h24` / `windows.d7` payloads (top-level or per-node).
 */
export function buildTokenUsageIndex(
  rawH24: unknown,
  rawD7?: unknown,
  fetchedAt = Date.now(),
): TokenUsageIndex {
  const index = emptyTokenUsageIndex(fetchedAt);
  ingestPayload(index, rawH24, 'h24');
  if (rawD7 !== undefined) ingestPayload(index, rawD7, 'd7');
  return index;
}

export function resolveNodeTokenUsage(
  target: { node_id?: string | null; alias?: string | null } | null | undefined,
  index: TokenUsageIndex | null | undefined,
): NodeTokenUsageSummary | null {
  if (!target || !index) return null;
  const nodeId = trimOrNull(target.node_id);
  if (nodeId) {
    const hit = index.byNodeId.get(nodeId);
    if (hit) return hit;
  }
  const alias = trimOrNull(target.alias);
  if (alias) {
    const hit = index.byAlias.get(alias);
    if (hit) return hit;
  }
  return null;
}

/** Parse optional `opencode_usage` snapshot from a node/session record or config_snapshot. */
export function parseOpencodeUsage(raw: unknown): OpencodeUsageSnapshot | null {
  if (!raw || typeof raw !== 'object') return null;
  const r = raw as Record<string, unknown>;
  const context_tokens = nullableNonNegNum(r.context_tokens);
  const context_limit = nullableNonNegNum(r.context_limit);
  const session_input = nullableNonNegNum(r.session_input);
  const session_output = nullableNonNegNum(r.session_output);
  const session_cache_read = nullableNonNegNum(r.session_cache_read);
  const cost_usd = nullableNonNegNum(r.cost_usd);
  const observed_at = trimOrNull(r.observed_at);

  if (
    context_tokens === null
    && context_limit === null
    && session_input === null
    && session_output === null
    && session_cache_read === null
    && cost_usd === null
  ) {
    return null;
  }

  return {
    observed_at,
    context_tokens,
    context_limit,
    session_input,
    session_output,
    session_cache_read,
    cost_usd,
  };
}

export function extractOpencodeUsage(
  source: {
    opencode_usage?: unknown;
    config_snapshot?: { opencode_usage?: unknown } | object | null;
  } | null | undefined,
): OpencodeUsageSnapshot | null {
  if (!source) return null;
  const snap = source.config_snapshot as { opencode_usage?: unknown } | null | undefined;
  return parseOpencodeUsage(source.opencode_usage)
    ?? parseOpencodeUsage(snap?.opencode_usage);
}

/** Compact K / M / B formatter (e.g. 850 -> "850", 1200 -> "1.2K", 64000 -> "64K", 7300000 -> "7.3M"). */
export function formatTokenCount(raw: number): string {
  const n = Number.isFinite(raw) && raw > 0 ? raw : 0;
  if (n < 1_000) return String(Math.round(n));
  const units = [
    { limit: 1_000_000_000, suffix: 'B' },
    { limit: 1_000_000, suffix: 'M' },
    { limit: 1_000, suffix: 'K' },
  ] as const;
  for (let i = 0; i < units.length; i++) {
    const u = units[i]!;
    if (n >= u.limit) {
      const scaled = n / u.limit;
      if (scaled >= 999.5 && i > 0) {
        const next = units[i - 1]!;
        return `${trimDecimal(n / next.limit)}${next.suffix}`;
      }
      return `${scaled >= 100 ? Math.round(scaled) : trimDecimal(scaled)}${u.suffix}`;
    }
  }
  return String(Math.round(n));
}

function trimDecimal(v: number): string {
  const s = v.toFixed(1);
  return s.endsWith('.0') ? s.slice(0, -2) : s;
}

/** Format positive USD cost; returns null when `usd <= 0` so zero-cost rows stay silent. */
export function formatCostUsd(usd: number | null | undefined): string | null {
  if (typeof usd !== 'number' || !Number.isFinite(usd) || usd <= 0) return null;
  if (usd < 0.01) return '<$0.01';
  if (usd < 100) return `$${usd.toFixed(2)}`;
  return `$${Math.round(usd)}`;
}

/** True when an active Antigravity quota snapshot occupies the quota slot. */
export function hasActiveAgyQuota(quota: AgyQuotaSnapshot | null | undefined): boolean {
  return parseAgyQuotaSnapshot(quota) !== null;
}

/**
 * Format compact badge text for Agents list rows & Chat header.
 * - Suppressed when node has an active `agy_quota` snapshot (Agy exclusivity).
 * - Suppressed when both 24h and 7d `total_tokens` (input+output) are 0.
 * - Wide: `24h 1.2M · 7d 7.3M` (or `7d 7.3M` when 24h is 0; `24h 1.2M` when 7d is 0).
 * - Compact / narrow: `7d 7.3M` (falls back to `24h 1.2M`).
 */
export function formatTokenUsageBadge(
  usage: NodeTokenUsageSummary | null | undefined,
  opts?: { compact?: boolean; agyQuota?: AgyQuotaSnapshot | null; lang?: TokenUsageLang },
): TokenUsageBadgeModel | null {
  if (hasActiveAgyQuota(opts?.agyQuota)) return null;
  if (!usage) return null;

  const h24 = usage.h24?.total_tokens ?? 0;
  const d7 = usage.d7?.total_tokens ?? 0;
  if (h24 <= 0 && d7 <= 0) return null;

  const h24Text = h24 > 0 ? `24h ${formatTokenCount(h24)}` : null;
  const d7Text = d7 > 0 ? `7d ${formatTokenCount(d7)}` : null;

  const text = opts?.compact
    ? (d7Text ?? h24Text)!
    : (h24Text && d7Text ? `${h24Text} · ${d7Text}` : (d7Text ?? h24Text)!);

  const isEn = opts?.lang === 'en';
  const parts: string[] = [];
  if (h24Text) parts.push(h24Text);
  if (d7Text) parts.push(d7Text);
  const activeWin = usage.d7 ?? usage.h24;
  if (activeWin && activeWin.cache_read_tokens > 0) {
    parts.push(
      isEn
        ? `Cache ${formatTokenCount(activeWin.cache_read_tokens)}`
        : `缓存命中 ${formatTokenCount(activeWin.cache_read_tokens)}`,
    );
  }
  const tooltip = isEn ? `Token usage · ${parts.join(' · ')}` : `Token 用量 · ${parts.join(' · ')}`;

  return { text, tooltip, h24Tokens: h24, d7Tokens: d7 };
}

/** Format optional `opencode_usage` session context progress bar (`上下文 64K / 200K · 32%`). */
export function formatOpencodeContext(
  opencodeUsage: OpencodeUsageSnapshot | null | undefined,
  lang: TokenUsageLang = 'zh',
): OpencodeContextModel | null {
  if (!opencodeUsage) return null;
  const used = opencodeUsage.context_tokens;
  const limit = opencodeUsage.context_limit;
  if (used === null || limit === null || limit <= 0) return null;
  const pct = Math.max(0, Math.min(100, Math.round((used / limit) * 100)));
  const tone: ContextUsageTone = pct >= 85 ? 'critical' : pct >= 65 ? 'warning' : 'healthy';
  const prefix = lang === 'en' ? 'Context' : '上下文';
  return {
    pct,
    tone,
    label: `${prefix} ${formatTokenCount(used)} / ${formatTokenCount(limit)} · ${pct}%`,
  };
}

/** Whether TokenUsageCard has any meaningful data to display (respecting Agy exclusivity). */
export function hasRenderableTokenUsage(
  usage: NodeTokenUsageSummary | null | undefined,
  opencodeUsage: OpencodeUsageSnapshot | null | undefined,
  agyQuota: AgyQuotaSnapshot | null | undefined,
): boolean {
  if (hasActiveAgyQuota(agyQuota)) return false;
  if (usage && (usage.h24 !== null || usage.d7 !== null)) return true;
  if (formatOpencodeContext(opencodeUsage) !== null) return true;
  return false;
}
