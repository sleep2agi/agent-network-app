// #6721 / #6775 — 聊天单轮与当前会话 Token / 三态费用查询、规范化、格式化与非阻塞调度。
// 零 React Native 依赖，单测直接 import；精确对齐 Hub PR1 (hub#4543) 锁定 REST 字段契约。
//
// 铁律：
// 1. output_tokens 已包含 reasoning_tokens（reasoning_included_in_output === true），严禁二次相加；
// 2. total_input_tokens = uncached_input_tokens + cache_read_tokens；
// 3. 三态费用（实付 / API 估算 / 订阅 API 等效）严格分列，pricing_status === 'unknown' 时严禁格式化成 $0 / $0.00；
// 4. 按 [serverUrl, token, networkId] 严格隔离缓存，老 Hub 404/405 静默降级不重复请求。
import { appFetch } from './app-fetch';
import type { HubConfig } from './api';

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
  if (!Number.isFinite(amount) || amount < 0) return '$0.00';
  if (amount > 0 && amount < 0.0001) return '<$0.0001';
  if (amount > 0 && amount < 0.01) {
    return `$${amount.toFixed(4).replace(/0+$/, '').replace(/\.$/, '.00')}`;
  }
  return `$${amount.toFixed(2)}`;
}

/**
 * 三态费用展示判定：
 * 1. 优先实付 actual_cost_usd；
 * 2. 若 pricing_status === 'unknown'（且无实付），绝不渲染 $0 / $0.00，返回 kind='unknown'；
 * 3. 次选 API 估算 estimated_cost_usd；
 * 4. 再选订阅 API 等效 api_equivalent_usd；
 * 5. 三者均为空时返回 kind='unknown'。
 */
export function resolveTurnCostDisplay(summary: Pick<
  TurnTokenUsageSummary,
  'actual_cost_usd' | 'estimated_cost_usd' | 'api_equivalent_usd' | 'pricing_status'
>): TurnCostDisplay {
  const partial = summary.pricing_status === 'partial';
  if (summary.actual_cost_usd !== null) {
    return {
      kind: 'actual',
      amountUsd: summary.actual_cost_usd,
      formattedUsd: formatUsdAmount(summary.actual_cost_usd),
      partial,
    };
  }
  if (summary.pricing_status === 'unknown') {
    return { kind: 'unknown', amountUsd: null, formattedUsd: null, partial: false };
  }
  if (summary.estimated_cost_usd !== null) {
    return {
      kind: 'estimated',
      amountUsd: summary.estimated_cost_usd,
      formattedUsd: formatUsdAmount(summary.estimated_cost_usd),
      partial,
    };
  }
  if (summary.api_equivalent_usd !== null) {
    return {
      kind: 'api_equivalent',
      amountUsd: summary.api_equivalent_usd,
      formattedUsd: formatUsdAmount(summary.api_equivalent_usd),
      partial,
    };
  }
  return { kind: 'unknown', amountUsd: null, formattedUsd: null, partial: false };
}

export type Translator = (key: string, params?: Record<string, string | number>) => string;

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

export function formatTurnUsageCompactLine(
  summary: TurnTokenUsageSummary,
  tr: Translator,
): string {
  const displayTokens = summary.total_tokens_with_cache > 0
    ? summary.total_tokens_with_cache
    : summary.total_tokens;
  const parts: string[] = [tr('turnUsage.tokens', { count: formatCompactTokenCount(displayTokens) })];
  if (summary.cache_hit_ratio !== null && summary.cache_hit_ratio > 0) {
    parts.push(tr('turnUsage.cacheHit', { pct: Math.round(summary.cache_hit_ratio * 100) }));
  }
  const cost = resolveTurnCostDisplay(summary);
  if (cost.kind === 'actual' && cost.formattedUsd) {
    parts.push(tr('turnUsage.cost.actual', { usd: cost.formattedUsd }));
  } else if (cost.kind === 'estimated' && cost.formattedUsd) {
    parts.push(tr('turnUsage.cost.estimated', { usd: cost.formattedUsd }));
  } else if (cost.kind === 'api_equivalent' && cost.formattedUsd) {
    parts.push(tr('turnUsage.cost.apiEquivalent', { usd: cost.formattedUsd }));
  } else {
    parts.push(tr('turnUsage.cost.unknown'));
  }
  if (cost.partial) {
    parts.push(tr('turnUsage.cost.partialShort'));
  }
  return parts.join(' · ');
}

/** 聊天首屏零阻塞低优调度器：仅在首屏消息列表落地后异步延后触发，卸载或切会话即时取消。 */
export function schedulePostFirstPaint(
  ready: boolean,
  delayMs: number,
  run: () => void,
  timerApi: {
    setTimeout: (fn: () => void, ms: number) => ReturnType<typeof setTimeout>;
    clearTimeout: (id: ReturnType<typeof setTimeout>) => void;
  } = { setTimeout, clearTimeout },
): () => void {
  if (!ready) return () => {};
  const id = timerApi.setTimeout(run, Math.max(0, delayMs));
  return () => timerApi.clearTimeout(id);
}

// ── 按 [serverUrl, token, networkId] 严格隔离的缓存与老 Hub 404 熔断 ──
const taskUsageCache = new Map<string, Map<string, TaskTurnTokenUsage | null>>();
const sessionUsageCache = new Map<string, Map<string, SessionTurnTokenUsage | null>>();
const unsupportedScopes = new Set<string>();

export const turnUsageScopeKey = (cfg: Pick<HubConfig, 'serverUrl' | 'token'>, networkId: string): string =>
  JSON.stringify([cfg.serverUrl, cfg.token, networkId]);

const sessionCompositeKey = (nodeId: string, sessionKey: string): string => `${nodeId}\0${sessionKey}`;

export const isTurnUsageUnsupported = (cfg: Pick<HubConfig, 'serverUrl' | 'token'>, networkId: string): boolean =>
  unsupportedScopes.has(turnUsageScopeKey(cfg, networkId));

export function peekTaskTurnTokenUsage(
  cfg: Pick<HubConfig, 'serverUrl' | 'token'>,
  networkId: string,
  taskId: string,
): TaskTurnTokenUsage | null | undefined {
  return taskUsageCache.get(turnUsageScopeKey(cfg, networkId))?.get(taskId);
}

export function peekSessionTurnTokenUsage(
  cfg: Pick<HubConfig, 'serverUrl' | 'token'>,
  networkId: string,
  nodeId: string,
  sessionKey: string,
): SessionTurnTokenUsage | null | undefined {
  return sessionUsageCache.get(turnUsageScopeKey(cfg, networkId))?.get(sessionCompositeKey(nodeId, sessionKey));
}

export function clearTurnTokenUsageCache(scopeKey?: string): void {
  if (scopeKey) {
    taskUsageCache.delete(scopeKey);
    sessionUsageCache.delete(scopeKey);
    unsupportedScopes.delete(scopeKey);
    return;
  }
  taskUsageCache.clear();
  sessionUsageCache.clear();
  unsupportedScopes.clear();
}

function setTaskCache(scope: string, taskId: string, value: TaskTurnTokenUsage | null): void {
  let bucket = taskUsageCache.get(scope);
  if (!bucket) {
    bucket = new Map();
    taskUsageCache.set(scope, bucket);
  }
  bucket.set(taskId, value);
}

function setSessionCache(scope: string, nodeId: string, sessionKey: string, value: SessionTurnTokenUsage | null): void {
  let bucket = sessionUsageCache.get(scope);
  if (!bucket) {
    bucket = new Map();
    sessionUsageCache.set(scope, bucket);
  }
  bucket.set(sessionCompositeKey(nodeId, sessionKey), value);
}

async function fetchJsonSafe(cfg: HubConfig, path: string): Promise<{ status: number; ok: boolean; data: any }> {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), TIMEOUT_MS);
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
    clearTimeout(timer);
  }
}

export async function fetchTaskTurnTokenUsage(
  cfg: HubConfig,
  networkId: string,
  taskId: string,
  opts: { force?: boolean } = {},
): Promise<TaskTurnTokenUsage | null> {
  if (!networkId || !taskId) return null;
  const scope = turnUsageScopeKey(cfg, networkId);
  if (unsupportedScopes.has(scope)) return null;
  if (!opts.force) {
    const cached = taskUsageCache.get(scope)?.get(taskId);
    if (cached !== undefined) return cached;
  }
  const { status, ok, data } = await fetchJsonSafe(cfg, `/api/tasks/${encodeURIComponent(taskId)}/token-usage`);
  if (status === 404 || status === 405 || (status >= 200 && status < 300 && !data)) {
    unsupportedScopes.add(scope);
    return null;
  }
  if (!ok || !data || typeof data !== 'object' || data.ok === false) return null;
  if (data.network_id != null && data.network_id !== networkId) return null;
  const summary = normalizeTurnTokenUsageSummary(data);
  if (!summary || !summary.has_turn_usage) {
    setTaskCache(scope, taskId, null);
    return null;
  }
  const result: TaskTurnTokenUsage = {
    ...summary,
    network_id: networkId,
    task_id: typeof data.task_id === 'string' && data.task_id ? data.task_id : taskId,
  };
  setTaskCache(scope, taskId, result);
  return result;
}

export async function fetchSessionTurnTokenUsage(
  cfg: HubConfig,
  networkId: string,
  nodeId: string,
  sessionKey: string,
  opts: { force?: boolean } = {},
): Promise<SessionTurnTokenUsage | null> {
  if (!networkId || !nodeId || !sessionKey) return null;
  const scope = turnUsageScopeKey(cfg, networkId);
  if (unsupportedScopes.has(scope)) return null;
  if (!opts.force) {
    const cached = sessionUsageCache.get(scope)?.get(sessionCompositeKey(nodeId, sessionKey));
    if (cached !== undefined) return cached;
  }
  const query = `network_id=${encodeURIComponent(networkId)}&node_id=${encodeURIComponent(nodeId)}&session_key=${encodeURIComponent(sessionKey)}`;
  const { status, ok, data } = await fetchJsonSafe(cfg, `/api/sessions/token-usage?${query}`);
  if (status === 404 || status === 405 || (status >= 200 && status < 300 && !data)) {
    unsupportedScopes.add(scope);
    return null;
  }
  if (!ok || !data || typeof data !== 'object' || data.ok === false) return null;
  if (data.network_id != null && data.network_id !== networkId) return null;
  const summary = normalizeTurnTokenUsageSummary(data);
  if (!summary || !summary.has_turn_usage) {
    setSessionCache(scope, nodeId, sessionKey, null);
    return null;
  }
  const result: SessionTurnTokenUsage = {
    ...summary,
    network_id: networkId,
    node_id: typeof data.node_id === 'string' && data.node_id ? data.node_id : nodeId,
    session_key: typeof data.session_key === 'string' && data.session_key ? data.session_key : sessionKey,
    task_count: nonNegInt(data.task_count),
  };
  setSessionCache(scope, nodeId, sessionKey, result);
  return result;
}
