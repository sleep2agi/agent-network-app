// #6045 — Lightweight per-account/network cached poller for Hub `GET /api/token-usage`.
// Silent on errors (401/403/400/500/offline): never blocks first paint or shows error alerts.
import { useEffect, useState } from 'react';
import type { HubConfig } from './api';
import { appFetch } from './app-fetch';
import {
  buildTokenUsageIndex,
  emptyTokenUsageIndex,
  type TokenUsageIndex,
} from './token-usage-model';

const CACHE_TTL_MS = 60_000;
const POLL_INTERVAL_MS = 120_000;
const FETCH_TIMEOUT_MS = 10_000;

interface CacheEntry {
  index: TokenUsageIndex;
  listeners: Set<() => void>;
  inFlight: Promise<TokenUsageIndex> | null;
}

const cache = new Map<string, CacheEntry>();

function scopeKeyFor(cfg: HubConfig): string {
  const base = cfg.serverUrl.replace(/\/+$/, '');
  const tail = cfg.token.slice(-12);
  return `${base}|${tail}|${cfg.networkId ?? ''}`;
}

function getEntry(key: string): CacheEntry {
  let entry = cache.get(key);
  if (!entry) {
    entry = { index: emptyTokenUsageIndex(0), listeners: new Set(), inFlight: null };
    cache.set(key, entry);
  }
  return entry;
}

async function fetchWindowJson(cfg: HubConfig, sinceHours: number): Promise<unknown | null> {
  const base = cfg.serverUrl.replace(/\/+$/, '');
  const qs = new URLSearchParams({ since_hours: String(sinceHours) });
  if (cfg.networkId) qs.set('network_id', cfg.networkId);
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

export async function refreshTokenUsageIndex(cfg: HubConfig, force = false): Promise<TokenUsageIndex> {
  const key = scopeKeyFor(cfg);
  const entry = getEntry(key);
  if (!force && entry.index.fetchedAt > 0 && Date.now() - entry.index.fetchedAt < CACHE_TTL_MS) {
    return entry.index;
  }
  if (entry.inFlight) return entry.inFlight;

  entry.inFlight = (async () => {
    try {
      const [h24, d7] = await Promise.all([
        fetchWindowJson(cfg, 24),
        fetchWindowJson(cfg, 168),
      ]);
      if (h24 !== null || d7 !== null) {
        entry.index = buildTokenUsageIndex(h24, d7, Date.now());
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

export function useTokenUsageIndex(cfg: HubConfig | null | undefined, enabled = true): TokenUsageIndex {
  const key = cfg && cfg.serverUrl && cfg.token ? scopeKeyFor(cfg) : '';
  const [, setTick] = useState(0);

  useEffect(() => {
    if (!enabled || !cfg || !key) return;
    const entry = getEntry(key);
    const notify = () => setTick(v => v + 1);
    entry.listeners.add(notify);
    void refreshTokenUsageIndex(cfg, false);
    const timer = setInterval(() => {
      void refreshTokenUsageIndex(cfg, true);
    }, POLL_INTERVAL_MS);
    return () => {
      clearInterval(timer);
      entry.listeners.delete(notify);
    };
  }, [enabled, key, cfg?.serverUrl, cfg?.token, cfg?.networkId]);

  if (!enabled || !key) return emptyTokenUsageIndex(0);
  return getEntry(key).index;
}
