// #6045 (parent #5338, PR1 + B1/B3 follow-up) — Pure token-usage aggregation, formatting,
// partial-failure-safe window merging & network-scoped lookup.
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

/** Runtime-agnostic alias of `OpencodeUsageSnapshot` (OpenCode / Codex / Claude). */
export type ContextUsageSnapshot = OpencodeUsageSnapshot;

export interface NodeTokenUsageSummary {
  network_id?: string | null;
  node_id: string | null;
  alias: string | null;
  h24: TokenUsageWindow | null;
  d7: TokenUsageWindow | null;
  /** False when the corresponding window has not yet been successfully fetched (prevents false-empty UI). */
  h24Ready?: boolean;
  d7Ready?: boolean;
}

export interface TokenUsageIndex {
  byNodeId: Map<string, NodeTokenUsageSummary>;
  byAlias: Map<string, NodeTokenUsageSummary>;
  /** Strictly scoped by `${network_id}\0${node_id}` to prevent cross-network leakage. */
  byNetworkNodeId: Map<string, NodeTokenUsageSummary>;
  /** Strictly scoped by `${network_id}\0${alias}` (only populated for unambiguous alias in that network). */
  byNetworkAlias: Map<string, NodeTokenUsageSummary>;
  /** Distinct non-empty network_ids represented in this index. */
  networkIds: Set<string>;
  h24Loaded: boolean;
  d7Loaded: boolean;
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
  return {
    byNodeId: new Map(),
    byAlias: new Map(),
    byNetworkNodeId: new Map(),
    byNetworkAlias: new Map(),
    networkIds: new Set(),
    h24Loaded: false,
    d7Loaded: false,
    fetchedAt,
  };
}

function scopedKey(networkId: string, idOrAlias: string): string {
  return `${networkId}\0${idOrAlias}`;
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

interface ParsedRow {
  networkId: string | null;
  nodeId: string | null;
  alias: string | null;
  h24: TokenUsageWindow | null;
  d7: TokenUsageWindow | null;
  hasH24: boolean;
  hasD7: boolean;
}

function parseRowsFromPayload(
  payload: unknown,
  defaultSlot: 'h24' | 'd7',
  fallbackNetworkId: string | null,
): { rows: ParsedRow[]; hasH24: boolean; hasD7: boolean } {
  if (!payload || typeof payload !== 'object') return { rows: [], hasH24: false, hasD7: false };
  const body = payload as Record<string, unknown>;
  const bodyNet = trimOrNull(body.network_id) ?? fallbackNetworkId;
  const rows: ParsedRow[] = [];
  let hasH24 = false;
  let hasD7 = false;

  const ingestList = (list: unknown, slot: 'h24' | 'd7', listNet: string | null) => {
    if (!Array.isArray(list)) return;
    if (slot === 'h24') hasH24 = true;
    else hasD7 = true;
    for (const item of list) {
      if (!item || typeof item !== 'object') continue;
      const row = item as Record<string, unknown>;
      const networkId = trimOrNull(row.network_id) ?? listNet;
      const nodeId = trimOrNull(row.node_id);
      const alias = trimOrNull(row.alias);
      if (!nodeId && !alias) continue;
      const winMap = row.windows && typeof row.windows === 'object' ? (row.windows as Record<string, unknown>) : null;
      if (winMap && ('h24' in winMap || 'd7' in winMap)) {
        const gotH24 = 'h24' in winMap;
        const gotD7 = 'd7' in winMap;
        if (gotH24) hasH24 = true;
        if (gotD7) hasD7 = true;
        rows.push({
          networkId,
          nodeId,
          alias,
          h24: gotH24 ? normalizeTokenWindow(winMap.h24) : null,
          d7: gotD7 ? normalizeTokenWindow(winMap.d7) : null,
          hasH24: gotH24,
          hasD7: gotD7,
        });
      } else {
        const win = normalizeTokenWindow(row);
        rows.push({
          networkId,
          nodeId,
          alias,
          h24: slot === 'h24' ? win : null,
          d7: slot === 'd7' ? win : null,
          hasH24: slot === 'h24',
          hasD7: slot === 'd7',
        });
      }
    }
  };

  const topWindows = body.windows && typeof body.windows === 'object' ? (body.windows as Record<string, unknown>) : null;
  if (topWindows) {
    const h24Box = topWindows.h24 as Record<string, unknown> | unknown[] | undefined;
    const d7Box = topWindows.d7 as Record<string, unknown> | unknown[] | undefined;
    if (h24Box !== undefined) {
      const h24Net = (!Array.isArray(h24Box) ? trimOrNull(h24Box?.network_id) : null) ?? bodyNet;
      ingestList(Array.isArray(h24Box) ? h24Box : h24Box?.nodes, 'h24', h24Net);
    }
    if (d7Box !== undefined) {
      const d7Net = (!Array.isArray(d7Box) ? trimOrNull(d7Box?.network_id) : null) ?? bodyNet;
      ingestList(Array.isArray(d7Box) ? d7Box : d7Box?.nodes, 'd7', d7Net);
    }
  }
  if (Array.isArray(body.nodes)) {
    ingestList(body.nodes, defaultSlot, bodyNet);
  }
  return { rows, hasH24, hasD7 };
}

/** True when a single `/api/token-usage` payload already contains both `h24` and `d7` windows. */
export function hasCombinedWindowsPayload(payload: unknown): boolean {
  if (!payload || typeof payload !== 'object') return false;
  const body = payload as Record<string, unknown>;
  const top = body.windows && typeof body.windows === 'object' ? (body.windows as Record<string, unknown>) : null;
  if (top && top.h24 !== undefined && top.d7 !== undefined) return true;
  if (Array.isArray(body.nodes) && body.nodes.length > 0) {
    const first = body.nodes[0] as Record<string, unknown> | null;
    const rowWin = first && typeof first === 'object' && first.windows && typeof first.windows === 'object'
      ? (first.windows as Record<string, unknown>)
      : null;
    if (rowWin && 'h24' in rowWin && 'd7' in rowWin) return true;
  }
  return false;
}

function uniqueEntriesOf(index: TokenUsageIndex): NodeTokenUsageSummary[] {
  const seen = new Set<NodeTokenUsageSummary>();
  const out: NodeTokenUsageSummary[] = [];
  for (const map of [index.byNetworkNodeId, index.byNetworkAlias, index.byNodeId, index.byAlias]) {
    for (const entry of map.values()) {
      if (!seen.has(entry)) {
        seen.add(entry);
        out.push(entry);
      }
    }
  }
  return out;
}

function indexEntries(
  entries: readonly NodeTokenUsageSummary[],
  h24Loaded: boolean,
  d7Loaded: boolean,
  fetchedAt: number,
): TokenUsageIndex {
  const index = emptyTokenUsageIndex(fetchedAt);
  index.h24Loaded = h24Loaded;
  index.d7Loaded = d7Loaded;

  // Detect duplicate aliases within the same network (and globally) to avoid ambiguous alias bindings.
  const netAliasCount = new Map<string, number>();
  const globalAliasCount = new Map<string, number>();
  for (const e of entries) {
    if (e.network_id) index.networkIds.add(e.network_id);
    if (e.alias) {
      globalAliasCount.set(e.alias, (globalAliasCount.get(e.alias) ?? 0) + 1);
      if (e.network_id) {
        const k = scopedKey(e.network_id, e.alias);
        netAliasCount.set(k, (netAliasCount.get(k) ?? 0) + 1);
      }
    }
  }

  for (const e of entries) {
    if (e.node_id) {
      index.byNodeId.set(e.node_id, e);
      if (e.network_id) index.byNetworkNodeId.set(scopedKey(e.network_id, e.node_id), e);
    }
    if (e.alias) {
      if (e.network_id && netAliasCount.get(scopedKey(e.network_id, e.alias)) === 1) {
        index.byNetworkAlias.set(scopedKey(e.network_id, e.alias), e);
      }
      if (globalAliasCount.get(e.alias) === 1) {
        index.byAlias.set(e.alias, e);
      }
    }
  }

  return index;
}

/**
 * Partial-failure-safe window merge (B1):
 * - Updates ONLY the windows that succeeded in this fetch.
 * - Preserves previously cached data for any failed window instead of wiping the index.
 * - Keeps `h24Ready` / `d7Ready` false for windows that have never loaded, avoiding false-empty UI.
 */
export function mergeTokenUsageIndex(
  prev: TokenUsageIndex | null | undefined,
  update: {
    rawH24?: unknown;
    rawD7?: unknown;
    networkId?: string | null;
    fetchedAt?: number;
  },
): TokenUsageIndex {
  const base = prev ?? emptyTokenUsageIndex(0);
  const net = trimOrNull(update.networkId);
  const p24 = update.rawH24 !== null && update.rawH24 !== undefined
    ? parseRowsFromPayload(update.rawH24, 'h24', net)
    : { rows: [], hasH24: false, hasD7: false };
  const p7 = update.rawD7 !== null && update.rawD7 !== undefined
    ? parseRowsFromPayload(update.rawD7, 'd7', net)
    : { rows: [], hasH24: false, hasD7: false };

  const updatedH24 = p24.hasH24 || p7.hasH24;
  const updatedD7 = p24.hasD7 || p7.hasD7;
  if (!updatedH24 && !updatedD7) {
    // Both windows failed — preserve existing cache untouched.
    return base;
  }

  const nextH24Loaded = base.h24Loaded || updatedH24;
  const nextD7Loaded = base.d7Loaded || updatedD7;
  const entryKey = (networkId: string | null, nodeId: string | null, alias: string | null) =>
    `${networkId ?? ''}\0${nodeId ? `id:${nodeId}` : `alias:${alias ?? ''}`}`;

  const merged = new Map<string, NodeTokenUsageSummary>();
  // Seed from previous cache, clearing only the window(s) freshly replaced in this fetch.
  for (const old of uniqueEntriesOf(base)) {
    const k = entryKey(old.network_id ?? null, old.node_id, old.alias);
    const keepH24 = updatedH24 ? null : old.h24;
    const keepD7 = updatedD7 ? null : old.d7;
    merged.set(k, {
      network_id: old.network_id ?? null,
      node_id: old.node_id,
      alias: old.alias,
      h24: keepH24,
      d7: keepD7,
      h24Ready: nextH24Loaded,
      d7Ready: nextD7Loaded,
    });
  }

  const applyRow = (row: ParsedRow) => {
    const k = entryKey(row.networkId, row.nodeId, row.alias);
    let cur = merged.get(k);
    if (!cur && row.alias && row.nodeId) {
      // Upgrade an alias-only entry if the same network now supplies node_id.
      const aliasOnlyKey = entryKey(row.networkId, null, row.alias);
      const found = merged.get(aliasOnlyKey);
      if (found) {
        merged.delete(aliasOnlyKey);
        cur = { ...found, node_id: row.nodeId };
        merged.set(k, cur);
      }
    }
    if (!cur) {
      cur = {
        network_id: row.networkId,
        node_id: row.nodeId,
        alias: row.alias,
        h24: null,
        d7: null,
        h24Ready: nextH24Loaded,
        d7Ready: nextD7Loaded,
      };
      merged.set(k, cur);
    } else {
      if (!cur.node_id && row.nodeId) cur.node_id = row.nodeId;
      if (!cur.alias && row.alias) cur.alias = row.alias;
      if (!cur.network_id && row.networkId) cur.network_id = row.networkId;
      cur.h24Ready = nextH24Loaded;
      cur.d7Ready = nextD7Loaded;
    }
    if (row.hasH24) cur.h24 = row.h24;
    if (row.hasD7) cur.d7 = row.d7;
  };

  for (const r of p24.rows) applyRow(r);
  for (const r of p7.rows) applyRow(r);

  const nonEmpty = Array.from(merged.values()).filter(e => e.h24 !== null || e.d7 !== null);
  return indexEntries(nonEmpty, nextH24Loaded, nextD7Loaded, update.fetchedAt ?? Date.now());
}

/**
 * Build an indexed token-usage map from Hub `/api/token-usage` responses.
 * Supports both dual-window queries (`since_hours=24` & `since_hours=168`)
 * and combined `windows.h24` / `windows.d7` payloads (top-level or per-node).
 */
export function buildTokenUsageIndex(
  rawH24: unknown,
  rawD7?: unknown,
  fetchedAt = Date.now(),
  networkId?: string | null,
): TokenUsageIndex {
  return mergeTokenUsageIndex(emptyTokenUsageIndex(0), { rawH24, rawD7, networkId, fetchedAt });
}

/** Merge multiple per-network `TokenUsageIndex` snapshots into one strictly network-scoped index (B3). */
export function mergeMultiNetworkTokenUsageIndexes(indexes: readonly TokenUsageIndex[]): TokenUsageIndex {
  if (indexes.length === 0) return emptyTokenUsageIndex(0);
  if (indexes.length === 1) return indexes[0]!;
  const allEntries: NodeTokenUsageSummary[] = [];
  let h24Loaded = false;
  let d7Loaded = false;
  let fetchedAt = 0;
  for (const idx of indexes) {
    if (idx.h24Loaded) h24Loaded = true;
    if (idx.d7Loaded) d7Loaded = true;
    if (idx.fetchedAt > fetchedAt) fetchedAt = idx.fetchedAt;
    for (const e of uniqueEntriesOf(idx)) allEntries.push(e);
  }
  const merged = indexEntries(allEntries, h24Loaded, d7Loaded, fetchedAt);
  for (const idx of indexes) {
    for (const nid of idx.networkIds) merged.networkIds.add(nid);
  }
  return merged;
}

/**
 * Strictly network-scoped token-usage lookup (B3):
 * - When a target `network_id` (or `fallbackNetworkId`) is known, ONLY matches entries from that
 *   same network (`(network_id, node_id)` or `(network_id, alias)`), NEVER falling back to bare
 *   cross-network `alias`.
 * - When no `network_id` is present on legacy single-network Hubs, allows `node_id` and
 *   unambiguous single-network `alias` lookup; refuses bare `alias` guessing in multi-network indexes.
 */
export function resolveSessionTokenUsage(
  target: { node_id?: string | null; alias?: string | null; network_id?: string | null } | null | undefined,
  index: TokenUsageIndex | null | undefined,
  fallbackNetworkId?: string | null,
): NodeTokenUsageSummary | null {
  if (!target || !index) return null;
  const targetNet = trimOrNull(target.network_id) ?? trimOrNull(fallbackNetworkId);
  const nodeId = trimOrNull(target.node_id);
  const alias = trimOrNull(target.alias);

  if (targetNet) {
    if (nodeId) {
      const scoped = index.byNetworkNodeId.get(scopedKey(targetNet, nodeId));
      if (scoped) return scoped;
      const byId = index.byNodeId.get(nodeId);
      if (byId && (!byId.network_id || byId.network_id === targetNet)) return byId;
    }
    if (alias) {
      const scoped = index.byNetworkAlias.get(scopedKey(targetNet, alias));
      if (scoped && (!nodeId || !scoped.node_id || scoped.node_id === nodeId)) return scoped;
      // Legacy Hub payload without `network_id` field at all: allow alias only if entry is unscoped & node_id doesn't conflict.
      const unscoped = index.byAlias.get(alias);
      if (unscoped && !unscoped.network_id && (!nodeId || !unscoped.node_id || unscoped.node_id === nodeId)) return unscoped;
    }
    return null;
  }

  if (nodeId) {
    const byId = index.byNodeId.get(nodeId);
    if (byId) return byId;
  }
  if (alias && index.networkIds.size <= 1) {
    const hit = index.byAlias.get(alias) ?? null;
    if (hit && (!nodeId || !hit.node_id || hit.node_id === nodeId)) return hit;
  }
  return null;
}

/** Back-compat alias for `resolveSessionTokenUsage`. */
export const resolveNodeTokenUsage = resolveSessionTokenUsage;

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

/** Runtime-agnostic alias of `parseOpencodeUsage`. */
export const parseContextUsage = parseOpencodeUsage;

/**
 * Extract optional context/session usage snapshot from a node/session record or config_snapshot.
 * Prefers runtime-agnostic `context_usage` and falls back to legacy `opencode_usage`.
 */
export function extractContextUsage(
  source: {
    context_usage?: unknown;
    opencode_usage?: unknown;
    config_snapshot?: { context_usage?: unknown; opencode_usage?: unknown } | object | null;
  } | null | undefined,
): ContextUsageSnapshot | null {
  if (!source) return null;
  const snap = source.config_snapshot as { context_usage?: unknown; opencode_usage?: unknown } | null | undefined;
  return parseContextUsage(source.context_usage)
    ?? parseOpencodeUsage(source.opencode_usage)
    ?? parseContextUsage(snap?.context_usage)
    ?? parseOpencodeUsage(snap?.opencode_usage);
}

export const extractOpencodeUsage = extractContextUsage;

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

/**
 * Pure injectable fetch+merge executor (B1):
 * 1. Requests `since_hours=24&include_windows=1` first; if Hub returns combined `windows.h24/d7`,
 *    updates both windows in 1 round-trip.
 * 2. Otherwise fetches `since_hours=168` and merges whichever window(s) succeeded into `prev`,
 *    preserving cached data for any failed window (and keeping `prev` untouched if both fail).
 */
export async function fetchAndMergeTokenUsage(
  prev: TokenUsageIndex,
  fetchWindow: (sinceHours: number, includeWindows: boolean) => Promise<unknown | null>,
  networkId?: string | null,
  now = Date.now(),
): Promise<{ index: TokenUsageIndex; changed: boolean }> {
  const first = await fetchWindow(24, true).catch(() => null);
  if (hasCombinedWindowsPayload(first)) {
    const next = mergeTokenUsageIndex(prev, { rawH24: first, rawD7: first, networkId, fetchedAt: now });
    return { index: next, changed: next !== prev };
  }
  const second = await fetchWindow(168, false).catch(() => null);
  if (first === null && second === null) {
    return { index: prev, changed: false };
  }
  const next = mergeTokenUsageIndex(prev, { rawH24: first, rawD7: second, networkId, fetchedAt: now });
  return { index: next, changed: next !== prev };
}
