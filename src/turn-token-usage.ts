// #6721 / #6775 — 聊天单轮与当前会话 Token / 三态费用查询、规范化、格式化与非阻塞调度。
// 零 React Native 依赖，单测直接 import；精确对齐 Hub PR1 (hub#4543) 锁定 REST 字段契约。
//
// 铁律：
// 1. output_tokens 已包含 reasoning_tokens（reasoning_included_in_output === true），严禁二次相加；
// 2. total_input_tokens = uncached_input_tokens + cache_read_tokens；
// 3. 三态费用（实付 / API 估算 / 订阅 API 等效）严格分列，pricing_status === 'unknown' 时严禁格式化成 $0 / $0.00；
// 4. 按 [serverUrl, token, networkId] 严格隔离缓存，老 Hub 404/405 静默降级不重复请求。
import { appFetch } from './app-fetch';
import type { HubConfig, HubTask } from './api';
import { isOutgoingRow } from './chat-outgoing';

export type PricingStatus = 'known' | 'partial' | 'unknown';
export type BillingMode = 'api' | 'subscription' | 'unknown';

export interface ModelTurnTokenUsage {
  model: string;
  billing_mode: BillingMode;
  turn_count: number;
  uncached_input_tokens: number;
  cache_read_tokens: number;
  total_input_tokens: number;
  output_tokens: number;
  reasoning_tokens: number;
  total_tokens: number;
  total_tokens_with_cache: number;
  actual_cost_usd: number | null;
  estimated_cost_usd: number | null;
  api_equivalent_usd: number | null;
  estimated_cost_cny?: number | null;
  api_equivalent_cny?: number | null;
  pricing_status: PricingStatus;
}

export interface TurnTokenUsageSummary {
  has_turn_usage: boolean;
  turn_count: number;
  uncached_input_tokens: number;
  cache_read_tokens: number;
  total_input_tokens: number;
  output_tokens: number;
  reasoning_tokens: number;
  reasoning_included_in_output: true;
  total_tokens: number;
  total_tokens_with_cache: number;
  cache_hit_ratio: number | null;
  actual_cost_usd: number | null;
  estimated_cost_usd: number | null;
  api_equivalent_usd: number | null;
  estimated_cost_cny?: number | null;
  api_equivalent_cny?: number | null;
  pricing_status: PricingStatus;
  priced_turn_count: number;
  unpriced_turn_count: number;
  billing_modes: BillingMode[];
  by_model: ModelTurnTokenUsage[];
}

export interface TaskTurnTokenUsage extends TurnTokenUsageSummary {
  network_id: string;
  task_id: string;
}

export interface SessionTurnTokenUsage extends TurnTokenUsageSummary {
  network_id: string;
  node_id: string;
  session_key: string;
  task_count: number;
}

export type TurnCostKind = 'actual' | 'estimated' | 'api_equivalent' | 'unknown';

export interface TurnCostDisplay {
  kind: TurnCostKind;
  amountUsd: number | null;
  formattedUsd: string | null;
  formatted: string | null;
  extra: number;
  partial: boolean;
}

const TIMEOUT_MS = 10_000;

const nonNegInt = (v: unknown): number => {
  const n = typeof v === 'number' ? v : typeof v === 'string' && v.trim() ? Number(v) : NaN;
  return Number.isFinite(n) && n > 0 ? Math.round(n) : 0;
};

const nullableNonNegFloat = (v: unknown): number | null => {
  if (v === null || v === undefined || v === '') return null;
  const n = typeof v === 'number' ? v : typeof v === 'string' && v.trim() ? Number(v) : NaN;
  return Number.isFinite(n) && n >= 0 ? n : null;
};

const parsePricingStatus = (v: unknown): PricingStatus =>
  v === 'known' || v === 'partial' || v === 'unknown' ? v : 'unknown';

const parseBillingMode = (v: unknown): BillingMode =>
  v === 'api' || v === 'subscription' || v === 'unknown' ? v : 'unknown';

function normalizeModelRow(raw: unknown): ModelTurnTokenUsage | null {
  if (!raw || typeof raw !== 'object') return null;
  const r = raw as Record<string, unknown>;
  const model = typeof r.model === 'string' && r.model.trim() ? r.model.trim() : 'unknown';
  const uncachedInput = nonNegInt(r.uncached_input_tokens);
  const cacheRead = nonNegInt(r.cache_read_tokens);
  const totalInput = uncachedInput + cacheRead;
  const output = nonNegInt(r.output_tokens);
  const reasoning = Math.min(nonNegInt(r.reasoning_tokens), output);
  const totalNoCache = uncachedInput + output;
  const totalWithCache = totalInput + output;
  return {
    model,
    billing_mode: parseBillingMode(r.billing_mode),
    turn_count: nonNegInt(r.turn_count),
    uncached_input_tokens: uncachedInput,
    cache_read_tokens: cacheRead,
    total_input_tokens: totalInput,
    output_tokens: output,
    reasoning_tokens: reasoning,
    total_tokens: r.total_tokens !== undefined ? nonNegInt(r.total_tokens) : totalNoCache,
    total_tokens_with_cache: r.total_tokens_with_cache !== undefined ? nonNegInt(r.total_tokens_with_cache) : totalWithCache,
    actual_cost_usd: nullableNonNegFloat(r.actual_cost_usd),
    estimated_cost_usd: nullableNonNegFloat(r.estimated_cost_usd),
    api_equivalent_usd: nullableNonNegFloat(r.api_equivalent_usd),
    estimated_cost_cny: nullableNonNegFloat(r.estimated_cost_cny),
    api_equivalent_cny: nullableNonNegFloat(r.api_equivalent_cny),
    pricing_status: parsePricingStatus(r.pricing_status),
  };
}

export function normalizeTurnTokenUsageSummary(raw: unknown): TurnTokenUsageSummary | null {
  if (!raw || typeof raw !== 'object') return null;
  const r = raw as Record<string, unknown>;
  const hasTurnUsage = r.has_turn_usage === true;
  const uncachedInput = nonNegInt(r.uncached_input_tokens);
  const cacheRead = nonNegInt(r.cache_read_tokens);
  const totalInput = uncachedInput + cacheRead;
  const output = nonNegInt(r.output_tokens);
  // output_tokens 已包含 reasoning_tokens，绝不二次相加。
  const reasoning = Math.min(nonNegInt(r.reasoning_tokens), output);
  const computedTotal = uncachedInput + output;
  const computedWithCache = totalInput + output;
  const rawRatio = nullableNonNegFloat(r.cache_hit_ratio);
  const cacheHitRatio = rawRatio !== null && rawRatio <= 1
    ? rawRatio
    : totalInput > 0 && cacheRead > 0
      ? cacheRead / totalInput
      : null;
  const billingModes = Array.isArray(r.billing_modes)
    ? r.billing_modes.map(parseBillingMode)
    : [];
  const byModel = Array.isArray(r.by_model)
    ? r.by_model.map(normalizeModelRow).filter((m): m is ModelTurnTokenUsage => m !== null)
    : [];

  return {
    has_turn_usage: hasTurnUsage,
    turn_count: nonNegInt(r.turn_count),
    uncached_input_tokens: uncachedInput,
    cache_read_tokens: cacheRead,
    total_input_tokens: totalInput,
    output_tokens: output,
    reasoning_tokens: reasoning,
    reasoning_included_in_output: true,
    total_tokens: r.total_tokens !== undefined ? nonNegInt(r.total_tokens) : computedTotal,
    total_tokens_with_cache: r.total_tokens_with_cache !== undefined ? nonNegInt(r.total_tokens_with_cache) : computedWithCache,
    cache_hit_ratio: cacheHitRatio,
    actual_cost_usd: nullableNonNegFloat(r.actual_cost_usd),
    estimated_cost_usd: nullableNonNegFloat(r.estimated_cost_usd),
    api_equivalent_usd: nullableNonNegFloat(r.api_equivalent_usd),
    estimated_cost_cny: nullableNonNegFloat(r.estimated_cost_cny),
    api_equivalent_cny: nullableNonNegFloat(r.api_equivalent_cny),
    pricing_status: parsePricingStatus(r.pricing_status),
    priced_turn_count: nonNegInt(r.priced_turn_count),
    unpriced_turn_count: nonNegInt(r.unpriced_turn_count),
    billing_modes: billingModes,
    by_model: byModel,
  };
}

export function formatCompactTokenCount(n: number): string {
  const safe = Math.max(0, Math.round(n));
  if (safe >= 1_000_000) return `${(safe / 1_000_000).toFixed(safe >= 10_000_000 ? 1 : 2).replace(/\.0+$/, '').replace(/(\.\d)0$/, '$1')}M`;
  if (safe >= 1_000) return `${(safe / 1_000).toFixed(safe >= 100_000 ? 0 : 1).replace(/\.0$/, '')}k`;
  return String(safe);
}

export function formatUsdAmount(amount: number): string {
  if (!Number.isFinite(amount) || amount < 0) return '—';
  if (amount > 0 && amount < 0.000001) return '<$0.000001';
  if (amount > 0 && amount < 0.01) {
    return `$${amount.toFixed(6).replace(/0+$/, '').replace(/\.$/, '.00')}`;
  }
  return `$${amount.toFixed(2)}`;
}

type TurnCharges = Pick<TurnTokenUsageSummary, 'actual_cost_usd' | 'estimated_cost_usd' | 'api_equivalent_usd'
  | 'estimated_cost_cny' | 'api_equivalent_cny' | 'pricing_status'>;

/** The compact view leads with a bill, then an estimate or equivalent. Never add currencies. */
export function turnAmounts(summary: TurnCharges) {
  const amounts: { kind: Exclude<TurnCostKind, 'unknown'>; amount: number; currency: 'USD' | 'CNY'; formatted: string }[] = [];
  const add = (kind: Exclude<TurnCostKind, 'unknown'>, amount: number | null | undefined, currency: 'USD' | 'CNY') => {
    if (amount == null || !Number.isFinite(amount) || amount < 0) return;
    const formatted = formatUsdAmount(amount).replace('$', currency === 'USD' ? '$' : '¥');
    amounts.push({ kind, amount, currency, formatted });
  };
  add('actual', summary.actual_cost_usd, 'USD');
  if (summary.pricing_status !== 'unknown') {
    add('estimated', summary.estimated_cost_usd, 'USD');
    add('estimated', summary.estimated_cost_cny, 'CNY');
    add('api_equivalent', summary.api_equivalent_usd, 'USD');
    add('api_equivalent', summary.api_equivalent_cny, 'CNY');
  }
  return amounts;
}

export function resolveTurnCostDisplay(summary: TurnCharges): TurnCostDisplay {
  const [first, ...rest] = turnAmounts(summary);
  return {
    kind: first?.kind ?? 'unknown',
    formatted: first?.formatted ?? null,
    amountUsd: first?.currency === 'USD' ? first.amount : null,
    formattedUsd: first?.currency === 'USD' ? first.formatted : null,
    extra: rest.length,
    partial: summary.pricing_status === 'partial',
  };
}

export type Translator = (key: string, params?: Record<string, string | number>) => string;

/** Bounds already describe the precision of a sub-micro amount. */
export function chargeValue(kind: TurnCostKind, formatted: string): string {
  return kind === 'actual' || formatted.startsWith('<') ? formatted : `≈ ${formatted}`;
}

export function formatCharge(kind: TurnCostKind, formatted: string | null, tr: Translator) {
  if (!formatted || kind === 'unknown') return tr('turnUsage.cost.unknown');
  const key = kind === 'actual' ? 'turnUsage.cost.actual' : kind === 'estimated'
    ? 'turnUsage.cost.estimated' : 'turnUsage.cost.apiEquivalent';
  return tr(key, { amount: chargeValue(kind, formatted) });
}

export function formatOutputWithReasoning(
  outputTokens: number,
  reasoningTokens: number,
  tr: Translator,
): string {
  const out = formatCompactTokenCount(outputTokens);
  const clampedReasoning = Math.min(Math.max(0, Math.round(reasoningTokens)), Math.max(0, Math.round(outputTokens)));
  if (clampedReasoning > 0) {
    return tr('turnUsage.outputWithReasoning', {
      output: out,
      reasoning: formatCompactTokenCount(clampedReasoning),
    });
  }
  return out;
}

export function formatTurnUsageCompactLine(summary: TurnTokenUsageSummary, tr: Translator): string {
  const { tokens, fee } = formatTurnUsageParts(summary, tr);
  return `${tokens} · ${fee}`;
}

export function formatTurnUsageParts(summary: TurnTokenUsageSummary, tr: Translator) {
  const displayTokens = summary.total_tokens_with_cache > 0
    ? summary.total_tokens_with_cache
    : summary.total_tokens;
  const parts: string[] = [tr('turnUsage.tokens', { count: formatCompactTokenCount(displayTokens) })];
  if (summary.cache_hit_ratio !== null && summary.cache_hit_ratio > 0) {
    parts.push(tr('turnUsage.cacheHit', { pct: Math.round(summary.cache_hit_ratio * 100) }));
  }
  const cost = resolveTurnCostDisplay(summary);
  const fees = [formatCharge(cost.kind, cost.formatted, tr)];
  if (cost.extra) fees.push(tr('turnUsage.cost.more', { count: cost.extra }));
  if (cost.partial) {
    fees.push(tr('turnUsage.cost.partialShort'));
  }
  return { tokens: parts.join(' · '), fee: fees.join(' · ') };
}

/** 聊天首屏零阻塞低优调度器：仅在首屏消息列表落地后异步延后触发，卸载或切会话即时取消。 */
export function schedulePostFirstPaint(
  ready: boolean,
  delayMs: number,
  run: () => void,
  timerApi: {
    setTimeout: (fn: () => void, ms: number) => ReturnType<typeof setTimeout>;
    clearTimeout: (id: ReturnType<typeof setTimeout>) => void;
  } = globalThis,
): () => void {
  if (!ready) return () => {};
  const id = timerApi.setTimeout(run, Math.max(0, delayMs));
  return () => timerApi.clearTimeout(id);
}

// Chat rows are newest first (the FlatList is inverted). Prioritise the newest
// reply, then the visible window, so scrolling back can also load older turns.
type UsageRow = HubTask & { _pending?: boolean; _failed?: boolean; _proactive?: boolean };
export function repliedUsageIds(rows: readonly UsageRow[], alias: string, network: string, firstVisible = 0): string[] {
  const ids: string[] = [];
  const start = Math.max(0, firstVisible);
  for (let i = start; i < rows.length && ids.length < 12; i++) {
    const m = rows[i];
    if (!m.task_id || !(m.result || m.reply) || m._pending || m._failed || m._proactive
      || (m.network_id && m.network_id !== network) || isOutgoingRow(m, alias)) continue;
    if (!ids.includes(m.task_id)) ids.push(m.task_id);
  }
  return ids;
}

type Entry<T> = { value: T | null; expires: number };
type UsageCache = {
  tasks: Map<string, Entry<TaskTurnTokenUsage>>;
  sessions: Map<string, Entry<SessionTurnTokenUsage>>;
  unsupportedUntil: number;
};
const scopes = new Map<string, UsageCache>();
type Account = Pick<HubConfig, 'serverUrl' | 'token'>;
export const turnUsageScopeKey = (cfg: Account, networkId: string) =>
  JSON.stringify([cfg.serverUrl, cfg.token, networkId]);

function cacheFor(scope: string): UsageCache {
  const current = scopes.get(scope);
  if (current) return current;
  const cache = { tasks: new Map(), sessions: new Map(), unsupportedUntil: 0 };
  if (scopes.size >= 8) scopes.delete(scopes.keys().next().value!);
  scopes.set(scope, cache);
  return cache;
}

function read<T>(map: Map<string, Entry<T>> | undefined, key: string) {
  const hit = map?.get(key);
  if (hit && hit.expires > Date.now()) return hit.value;
  return undefined;
}

function write<T>(map: Map<string, Entry<T>>, key: string, value: T | null) {
  map.delete(key);
  if (map.size >= 200) map.delete(map.keys().next().value!);
  // A reply can arrive before the node has finished reporting its usage.
  map.set(key, { value, expires: Date.now() + (value ? 60_000 : 5_000) });
}

const sessionCompositeKey = (nodeId: string, sessionKey: string) => JSON.stringify([nodeId, sessionKey]);
export const isTurnUsageUnsupported = (cfg: Account, networkId: string) =>
  (scopes.get(turnUsageScopeKey(cfg, networkId))?.unsupportedUntil ?? 0) > Date.now();

export function peekTaskTurnTokenUsage(cfg: Account, networkId: string, taskId: string) {
  return read(scopes.get(turnUsageScopeKey(cfg, networkId))?.tasks, taskId);
}

export function peekSessionTurnTokenUsage(cfg: Account, networkId: string, nodeId: string, sessionKey: string) {
  return read(scopes.get(turnUsageScopeKey(cfg, networkId))?.sessions, sessionCompositeKey(nodeId, sessionKey));
}

export function clearTurnTokenUsageCache(scopeKey?: string): void {
  if (scopeKey) scopes.delete(scopeKey);
  else scopes.clear();
}

function isMissingRoute(status: number, data: { error?: string } | null) {
  // These resource-level 404s are issued by a Hub that *supports* usage.
  if (status === 404 && (data?.error === 'task_not_found' || data?.error === 'node_not_found')) return false;
  return status === 404 || status === 405 || (status === 200 && !data);
}

async function fetchJsonSafe(cfg: HubConfig, path: string, signal?: AbortSignal): Promise<{ status: number; ok: boolean; data: any }> {
  const ctrl = new AbortController();
  const abort = () => ctrl.abort();
  signal?.addEventListener('abort', abort, { once: true });
  const timer = setTimeout(abort, TIMEOUT_MS);
  try {
    const res = await appFetch(`${cfg.serverUrl}${path}`, {
      method: 'GET',
      headers: { Authorization: `Bearer ${cfg.token}`, Accept: 'application/json' },
      signal: ctrl.signal,
    });
    const text = await res.text();
    let data: any = null;
    try { data = text ? JSON.parse(text) : null; } catch { data = null; }
    return { status: res.status, ok: res.ok, data };
  } catch {
    return { status: 0, ok: false, data: null };
  } finally {
    signal?.removeEventListener('abort', abort);
    clearTimeout(timer);
  }
}

export async function fetchTaskTurnTokenUsage(
  cfg: HubConfig,
  networkId: string,
  taskId: string,
  opts: { force?: boolean; signal?: AbortSignal } = {},
): Promise<TaskTurnTokenUsage | null> {
  if (!networkId || !taskId) return null;
  const scope = turnUsageScopeKey(cfg, networkId);
  if (opts.signal?.aborted || isTurnUsageUnsupported(cfg, networkId)) return null;
  const cache = cacheFor(scope);
  if (!opts.force) {
    const cached = read(cache.tasks, taskId);
    if (cached !== undefined) return cached;
  }
  const { status, ok, data } = await fetchJsonSafe(cfg, `/api/tasks/${encodeURIComponent(taskId)}/token-usage`, opts.signal);
  if (opts.signal?.aborted || scopes.get(scope) !== cache) return null;
  if (isMissingRoute(status, data)) {
    cache.unsupportedUntil = Date.now() + 60_000;
    return null;
  }
  if (!ok || !data || typeof data !== 'object' || data.ok === false) return null;
  if (data.network_id !== networkId || data.task_id !== taskId) return null;
  const summary = normalizeTurnTokenUsageSummary(data);
  if (!summary || !summary.has_turn_usage) {
    write(cache.tasks, taskId, null);
    return null;
  }
  const result: TaskTurnTokenUsage = {
    ...summary,
    network_id: networkId,
    task_id: taskId,
  };
  write(cache.tasks, taskId, result);
  return result;
}

export async function fetchSessionTurnTokenUsage(
  cfg: HubConfig,
  networkId: string,
  nodeId: string,
  sessionKey: string,
  opts: { force?: boolean; signal?: AbortSignal } = {},
): Promise<SessionTurnTokenUsage | null> {
  if (!networkId || !nodeId || !sessionKey) return null;
  const scope = turnUsageScopeKey(cfg, networkId);
  if (opts.signal?.aborted || isTurnUsageUnsupported(cfg, networkId)) return null;
  const cache = cacheFor(scope);
  if (!opts.force) {
    const cached = read(cache.sessions, sessionCompositeKey(nodeId, sessionKey));
    if (cached !== undefined) return cached;
  }
  const query = `network_id=${encodeURIComponent(networkId)}&node_id=${encodeURIComponent(nodeId)}&session_key=${encodeURIComponent(sessionKey)}`;
  const { status, ok, data } = await fetchJsonSafe(cfg, `/api/sessions/token-usage?${query}`, opts.signal);
  if (opts.signal?.aborted || scopes.get(scope) !== cache) return null;
  if (isMissingRoute(status, data)) {
    cache.unsupportedUntil = Date.now() + 60_000;
    return null;
  }
  if (!ok || !data || typeof data !== 'object' || data.ok === false) return null;
  if (data.network_id !== networkId || data.node_id !== nodeId || data.session_key !== sessionKey) return null;
  const summary = normalizeTurnTokenUsageSummary(data);
  if (!summary || !summary.has_turn_usage) {
    write(cache.sessions, sessionCompositeKey(nodeId, sessionKey), null);
    return null;
  }
  const result: SessionTurnTokenUsage = {
    ...summary,
    network_id: networkId,
    node_id: nodeId,
    session_key: sessionKey,
    task_count: nonNegInt(data.task_count),
  };
  write(cache.sessions, sessionCompositeKey(nodeId, sessionKey), result);
  return result;
}
