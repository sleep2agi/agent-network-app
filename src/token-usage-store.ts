// #6045 (B1 + B3) — Per-account, per-network cached poller for Hub `GET /api/token-usage`.
// - B1: Prefers single combined `include_windows=1` request; on fallback dual requests, merges
//       each window independently so partial or full failure NEVER wipes cached data.
// - B3: Supports querying multiple distinct `network_id`s (e.g. AgentsScreen cross-network list)
//       with strict `(network_id, node_id)` / `(network_id, alias)` isolation.
// - Silent on errors (401/403/400/500/offline): never blocks first paint or shows error alerts.
import { useEffect, useMemo, useState } from 'react';
import type { HubConfig } from './api';
import { appFetch } from './app-fetch';
import {
  emptyTokenUsageIndex,
  fetchAndMergeTokenUsage,
  mergeMultiNetworkTokenUsageIndexes,
  type TokenUsageIndex,
} from './token-usage-model';
import { parseNodeTokenUsageSeries, type NodeTokenUsageSeries } from './token-usage-viz-model';

const CACHE_TTL_MS = 60_000;
const POLL_INTERVAL_MS = 120_000;
const FETCH_TIMEOUT_MS = 10_000;
const MAX_NETWORKS_PER_HOOK = 12;

interface CacheEntry {
  index: TokenUsageIndex;
  listeners: Set<() => void>;
  inFlight: Promise<TokenUsageIndex> | null;
}

const cache = new Map<string, CacheEntry>();

function scopeKeyFor(cfg: HubConfig, networkId: string): string {
  const base = cfg.serverUrl.replace(/\/+$/, '');
  const tail = cfg.token.slice(-12);
  return `${base}|${tail}|${networkId}`;
}

function getEntry(key: string): CacheEntry {
  let entry = cache.get(key);
  if (!entry) {
    entry = { index: emptyTokenUsageIndex(0), listeners: new Set(), inFlight: null };
    cache.set(key, entry);
  }
  return entry;
}

async function fetchWindowJson(
  cfg: HubConfig,
  networkId: string,
  sinceHours: number,
  includeWindows: boolean,
): Promise<unknown | null> {
  const base = cfg.serverUrl.replace(/\/+$/, '');
  const qs = new URLSearchParams({ since_hours: String(sinceHours) });
  if (networkId) qs.set('network_id', networkId);
  if (includeWindows) qs.set('include_windows', '1');
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), FETCH_TIMEOUT_MS);
  try {
    const res = await appFetch(`${base}/api/token-usage?${qs.toString()}`, {
      method: 'GET',
      headers: { Authorization: `Bearer ${cfg.token}` },
      signal: ctrl.signal,
    });
    if (!res.ok) return null;
    const json = await res.json();
    if (!json || typeof json !== 'object' || (json as { ok?: unknown }).ok === false) return null;
    return json;
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

export { fetchAndMergeTokenUsage };

export async function refreshTokenUsageIndex(
  cfg: HubConfig,
  force = false,
  networkIdOverride?: string | null,
): Promise<TokenUsageIndex> {
  const networkId = (networkIdOverride ?? cfg.networkId ?? '').trim();
  const key = scopeKeyFor(cfg, networkId);
  const entry = getEntry(key);
  if (!force && entry.index.fetchedAt > 0 && Date.now() - entry.index.fetchedAt < CACHE_TTL_MS) {
    return entry.index;
  }
  if (entry.inFlight) return entry.inFlight;

  entry.inFlight = (async () => {
    try {
      const { index, changed } = await fetchAndMergeTokenUsage(
        entry.index,
        (hours, includeWin) => fetchWindowJson(cfg, networkId, hours, includeWin),
        networkId || null,
        Date.now(),
      );
      if (changed) {
        entry.index = index;
        for (const cb of entry.listeners) cb();
      }
    } catch {
      // Silent failure by design.
    } finally {
      entry.inFlight = null;
    }
    return entry.index;
  })();

  return entry.inFlight;
}

function normalizeNetworkIds(
  cfg: HubConfig | null | undefined,
  extra?: readonly (string | null | undefined)[],
): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  const add = (raw: string | null | undefined) => {
    const t = typeof raw === 'string' ? raw.trim() : '';
    if (!t || seen.has(t) || out.length >= MAX_NETWORKS_PER_HOOK) return;
    seen.add(t);
    out.push(t);
  };
  add(cfg?.networkId);
  if (extra) {
    for (const id of extra) add(id);
  }
  // Legacy single-network profile without explicit networkId: still allow one unscoped fetch.
  if (out.length === 0) out.push('');
  return out;
}

export function useTokenUsageIndex(
  cfg: HubConfig | null | undefined,
  enabled = true,
  networkIds?: readonly (string | null | undefined)[],
): TokenUsageIndex {
  const netList = normalizeNetworkIds(cfg, networkIds);
  const netSig = netList.join('\0');
  const validCfg = !!(enabled && cfg && cfg.serverUrl && cfg.token);
  const [tick, setTick] = useState(0);

  useEffect(() => {
    if (!validCfg || !cfg) return;
    const targets = netSig.split('\0');
    const notify = () => setTick(v => v + 1);
    const entries = targets.map(nid => getEntry(scopeKeyFor(cfg, nid)));
    for (const entry of entries) entry.listeners.add(notify);
    for (const nid of targets) void refreshTokenUsageIndex(cfg, false, nid);
    const timer = setInterval(() => {
      for (const nid of targets) void refreshTokenUsageIndex(cfg, true, nid);
    }, POLL_INTERVAL_MS);
    return () => {
      clearInterval(timer);
      for (const entry of entries) entry.listeners.delete(notify);
    };
  }, [validCfg, cfg?.serverUrl, cfg?.token, netSig]);

  return useMemo(() => {
    void tick;
    if (!validCfg || !cfg) return emptyTokenUsageIndex(0);
    const targets = netSig.split('\0');
    const indexes = targets.map(nid => getEntry(scopeKeyFor(cfg, nid)).index);
    return mergeMultiNetworkTokenUsageIndexes(indexes);
  }, [validCfg, cfg?.serverUrl, cfg?.token, netSig, tick]);
}

// ── #6054 On-demand per-node series cache (`include_series=1`) ──────────────────

interface SeriesCacheEntry {
  series: NodeTokenUsageSeries | null;
  status: 'idle' | 'loading' | 'ready' | 'error';
  fetchedAt: number;
  inFlight: Promise<NodeTokenUsageSeries | null> | null;
  listeners: Set<() => void>;
}

const seriesCache = new Map<string, SeriesCacheEntry>();

function seriesKeyFor(cfg: HubConfig, networkId: string, nodeId: string): string {
  const base = cfg.serverUrl.replace(/\/+$/, '');
  const tail = cfg.token.slice(-12);
  return `${base}|${tail}|${networkId}|${nodeId}`;
}

function getSeriesEntry(key: string): SeriesCacheEntry {
  let entry = seriesCache.get(key);
  if (!entry) {
    entry = { series: null, status: 'idle', fetchedAt: 0, inFlight: null, listeners: new Set() };
    seriesCache.set(key, entry);
  }
  return entry;
}

function notifySeries(entry: SeriesCacheEntry): void {
  for (const cb of entry.listeners) cb();
}

/**
 * On-demand per-node `/api/token-usage?...&include_windows=1&include_series=1` fetcher (#6054 / #6163).
 * Silently degrades on legacy Hubs (returns `hourly_24h: null, daily_30d: null`) and tracks loading/error
 * without ever wiping cached summary numbers.
 */
export async function fetchNodeTokenUsageSeries(
  cfg: HubConfig,
  nodeId: string,
  networkIdOverride?: string | null,
  alias?: string | null,
  force = false,
): Promise<NodeTokenUsageSeries | null> {
  const nid = nodeId.trim();
  if (!nid) return null;
  const networkId = (networkIdOverride ?? cfg.networkId ?? '').trim();
  const key = seriesKeyFor(cfg, networkId, nid);
  const entry = getSeriesEntry(key);
  if (!force && entry.fetchedAt > 0 && Date.now() - entry.fetchedAt < CACHE_TTL_MS && entry.status === 'ready') {
    return entry.series;
  }
  if (entry.inFlight) return entry.inFlight;

  entry.status = 'loading';
  notifySeries(entry);

  entry.inFlight = (async () => {
    const base = cfg.serverUrl.replace(/\/+$/, '');
    const qs = new URLSearchParams({ since_hours: '24' });
    if (networkId) qs.set('network_id', networkId);
    qs.set('node_id', nid);
    qs.set('include_windows', '1');
    qs.set('include_series', '1');
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), FETCH_TIMEOUT_MS);
    try {
      const res = await appFetch(`${base}/api/token-usage?${qs.toString()}`, {
        method: 'GET',
        headers: { Authorization: `Bearer ${cfg.token}` },
        signal: ctrl.signal,
      });
      if (!res.ok) {
        entry.status = 'error';
        notifySeries(entry);
        return entry.series;
      }
      const json = await res.json();
      const parsed = parseNodeTokenUsageSeries(json, {
        nodeId: nid,
        alias: alias ?? null,
        networkId: networkId || null,
        fetchedAt: Date.now(),
      });
      if (!parsed) {
        entry.status = 'error';
        notifySeries(entry);
        return entry.series;
      }
      entry.fetchedAt = Date.now();
      entry.series = parsed;
      entry.status = 'ready';
      notifySeries(entry);
      return entry.series;
    } catch {
      entry.status = 'error';
      notifySeries(entry);
      return entry.series;
    } finally {
      clearTimeout(timer);
      entry.inFlight = null;
    }
  })();

  return entry.inFlight;
}

export function useNodeTokenUsageSeriesState(
  cfg: HubConfig | null | undefined,
  nodeId: string | null | undefined,
  networkIdOverride?: string | null,
  enabled = false,
  alias?: string | null,
): { series: NodeTokenUsageSeries | null; status: 'idle' | 'loading' | 'ready' | 'error'; retry: () => void } {
  const nid = (nodeId ?? '').trim();
  const net = (networkIdOverride ?? cfg?.networkId ?? '').trim();
  const active = !!(enabled && cfg && cfg.serverUrl && cfg.token && nid);
  const [tick, setTick] = useState(0);

  useEffect(() => {
    if (!active || !cfg) return;
    const key = seriesKeyFor(cfg, net, nid);
    const entry = getSeriesEntry(key);
    const notify = () => setTick(v => v + 1);
    entry.listeners.add(notify);
    void fetchNodeTokenUsageSeries(cfg, nid, net, alias, false);
    return () => {
      entry.listeners.delete(notify);
    };
  }, [active, cfg?.serverUrl, cfg?.token, net, nid, alias]);

  const retry = () => {
    if (!active || !cfg) return;
    void fetchNodeTokenUsageSeries(cfg, nid, net, alias, true);
  };

  return useMemo(() => {
    void tick;
    if (!active || !cfg) return { series: null, status: 'idle' as const, retry };
    const entry = getSeriesEntry(seriesKeyFor(cfg, net, nid));
    return { series: entry.series, status: entry.status, retry };
  }, [active, cfg?.serverUrl, cfg?.token, net, nid, tick]);
}

export function useNodeTokenUsageSeries(
  cfg: HubConfig | null | undefined,
  nodeId: string | null | undefined,
  networkIdOverride?: string | null,
  enabled = false,
  alias?: string | null,
): NodeTokenUsageSeries | null {
  return useNodeTokenUsageSeriesState(cfg, nodeId, networkIdOverride, enabled, alias).series;
}
