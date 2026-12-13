/**
 * #6174 / #6175 (PR 3A) — Grok 额度/余额与动态模型目录纯防御解析及只读视图模型（零 react-native 依赖）。
 *
 * 与 Hub PR `sleep2agi/agent-network#4227`（`server/src/grok-quota-sanitize.ts`、
 * `server/src/grok-catalog.ts`、`server/src/grok-login.ts`）及 `src/codex-quota-model.ts` 逐字段对齐：
 * - 严格白名单解析 `grok_quota`、`grok_models`、`grok_model_efforts`、`grok_model_contexts`、
 *   `grok_hot_config_capable` / `grok_hot_model_capable` 与 `grok_login_*`；
 * - 诚实不造假不变量：缺失 / 无效 / 非 Grok / `needs_login` 一律静默返回 `null`（绝不造 `0%` 或 `$0`）；
 * - 真实 `balance_exhausted`（含 402 无数值耗尽）与真实 `0%` / `$0` 诚实保留呈现；
 * - 非法 / 越界 / NaN / Infinity / 负值 / 矛盾字段 fail-closed 丢弃。
 */
import { parseValidIsoMs } from './agy-quota-model';
import {
  extractGrokLoginProjection,
  isGrokAcpRuntime,
  isGrokRuntime,
  sanitizeGrokLoginState,
  type GrokLoginProjection,
  type GrokLoginSourceLike,
  type GrokLoginState,
} from './grok-login-api';

export type { GrokLoginProjection, GrokLoginSourceLike, GrokLoginState };

export type GrokQuotaSource =
  | 'acp_error_402'
  | 'acp_billing'
  | 'acp_notification'
  | 'cli_usage'
  | 'turn_ok';

export type GrokQuotaStatus = 'ok' | 'exhausted' | 'unknown';
export type GrokQuotaDetailCode = 'http_402_balance_exhausted';
export type GrokBillingCycle = 'weekly' | 'monthly';
export type GrokQuotaLang = 'zh' | 'en';
export type GrokQuotaTone = 'healthy' | 'warning' | 'critical' | 'neutral';

export interface GrokQuotaSnapshot {
  status: GrokQuotaStatus;
  observed_at: string;
  source: GrokQuotaSource;
  balance_exhausted: boolean;
  billing_cycle?: GrokBillingCycle | null;
  remaining_pct: number | null;
  used_pct: number | null;
  resets_at: string | null;
  remaining_usd: number | null;
  limit_usd: number | null;
  detail_code: GrokQuotaDetailCode | null;
}

export interface ParsedGrokQuota {
  status: GrokQuotaStatus;
  observed_at: string;
  source: GrokQuotaSource;
  balance_exhausted: boolean;
  billing_cycle: GrokBillingCycle | null;
  remaining_pct: number | null;
  used_pct: number | null;
  /** Integer display percentage (0..100) ONLY when real percentage exists; null when unobserved (never fabricated 0). */
  display_pct: number | null;
  resets_at: string | null;
  remaining_usd: number | null;
  limit_usd: number | null;
  detail_code: GrokQuotaDetailCode | null;
  /** True when genuinely exhausted (`balance_exhausted`, real `0%`, or `$0 / limit_usd`). */
  exhausted: boolean;
  /** True when at least one concrete numeric metric (percentage or USD balance) is present. */
  hasNumericMetric: boolean;
}

export interface GrokQuotaViewModel {
  status: GrokQuotaStatus;
  observed_at: string;
  source: GrokQuotaSource;
  tone: GrokQuotaTone;
  exhausted: boolean;
  billing_cycle: GrokBillingCycle | null;
  display_pct: number | null;
  remaining_pct: number | null;
  used_pct: number | null;
  remaining_usd: number | null;
  limit_usd: number | null;
  resets_at: string | null;
  resetText: string | null;
  detail_code: GrokQuotaDetailCode | null;
  needsRefresh: boolean;
  dueKey: string | null;
  /** Summary text for ChatInfoPanel / NodeDetail card (e.g. `周额度剩余 74%`, `月额度剩余 62%`, `剩余 78%`, `$15.70 / $20.00`, `额度已耗尽`). */
  panelSummary: string;
  /** Compact desktop header capsule text (`周 74%`, `月 62%`, `剩余 78%`, `剩余 $12.50`, `额度已耗尽`, or null). */
  headerText: string | null;
  /** Accessible screen-reader summary. */
  a11ySummary: string;
}

export interface GrokCatalogProjection {
  isGrok: boolean;
  hotConfigCapable: boolean;
  hotModelCapable: boolean;
  models: string[];
  /** Compact `slug=effort1,effort2,...` list aligned with Hub `grok_model_efforts`. */
  efforts: string[];
  /** Per-model parsed reasoning effort tiers. */
  effortsByModel: Record<string, string[]>;
  /** Per-model context window token limits (`grok_model_contexts`). */
  contextsByModel: Record<string, number>;
}

export interface GrokNodeProjectionSource extends GrokLoginSourceLike {
  grok_quota?: unknown;
  grok_models?: unknown;
  grok_model_efforts?: unknown;
  grok_model_contexts?: unknown;
  grok_hot_config_capable?: unknown;
  grok_hot_model_capable?: unknown;
}

export interface GrokNodeCompositeProjection {
  login: GrokLoginProjection;
  catalog: GrokCatalogProjection;
  quota: ParsedGrokQuota | null;
}

const VALID_SOURCES = new Set<GrokQuotaSource>([
  'acp_error_402',
  'acp_billing',
  'acp_notification',
  'cli_usage',
  'turn_ok',
]);
const VALID_STATUSES = new Set<GrokQuotaStatus>(['ok', 'exhausted', 'unknown']);
const VALID_DETAIL_CODES = new Set<GrokQuotaDetailCode>(['http_402_balance_exhausted']);

const MIN_TS_MS = Date.UTC(2020, 0, 1);
const MAX_TS_MS = Date.UTC(2100, 0, 1);
const MAX_USD = 1_000_000_000;
const MAX_MODELS = 200;
const MAX_CONTEXT_TOKENS = 100_000_000;
const MODEL_ID_RE = /^[A-Za-z0-9][A-Za-z0-9._:/@+-]{0,199}$/;
const EFFORT_LIST_RE = /^[a-z][a-z0-9_-]{0,31}(,[a-z][a-z0-9_-]{0,31}){0,15}$/;
const EN_MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'] as const;

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

function cleanIsoTimestamp(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  if (!trimmed || trimmed.length > 64) return null;
  const ms = parseValidIsoMs(trimmed);
  if (ms === null || ms < MIN_TS_MS || ms > MAX_TS_MS) return null;
  const d = new Date(ms);
  return Number.isNaN(d.getTime()) ? null : d.toISOString();
}

function isValidPct(v: unknown): v is number {
  return typeof v === 'number' && Number.isFinite(v) && v >= 0 && v <= 100;
}

function isValidUsd(v: unknown): v is number {
  return typeof v === 'number' && Number.isFinite(v) && v >= 0 && v <= MAX_USD;
}

function roundTenth(n: number): number {
  return Math.round(n * 10) / 10;
}

function roundMicroUsd(n: number): number {
  return Math.round(n * 1_000_000) / 1_000_000;
}

function isSafeModelSlug(slug: string): boolean {
  return MODEL_ID_RE.test(slug) && !/^https?:\/\//i.test(slug);
}

/** 白名单归一化 Grok 周期枚举（对齐 #6182 / Hub #4237），未知值一律静默降级为 null。 */
export function normalizeGrokBillingCycle(raw: unknown): GrokBillingCycle | null {
  if (typeof raw !== 'string') return null;
  const key = raw.trim().toLowerCase();
  if (key === 'weekly' || key === 'usage_period_type_weekly') return 'weekly';
  if (key === 'monthly' || key === 'usage_period_type_monthly') return 'monthly';
  return null;
}

/**
 * 严格白名单解析 Hub 投影的 `grok_quota` 快照（对齐 `#4227` `server/src/grok-quota-sanitize.ts`）。
 *
 * - 拒绝非对象、非法枚举、缺失/越界 `observed_at`、状态与 `balance_exhausted` 矛盾；
 * - 数值字段（`remaining_pct`/`used_pct`/`remaining_usd`/`limit_usd`）一旦出现非空非法值（NaN/Infinity/负数/>100/字符串/矛盾），
 *   整条快照 fail-closed 丢弃为 `null`（绝不静默归零）；
 * - 缺失的百分比或 USD 严格保持 `null`（绝不造假 `0`），真实 `0%` / `balance_exhausted: true` 诚实保留；
 * - 空洞的 `status: 'unknown'` 快照丢弃为 `null`。
 */
export function parseGrokQuotaSnapshot(raw: unknown): ParsedGrokQuota | null {
  if (!isRecord(raw)) return null;

  if (typeof raw.status !== 'string' || !VALID_STATUSES.has(raw.status as GrokQuotaStatus)) {
    return null;
  }
  const status = raw.status as GrokQuotaStatus;

  const observedAt = cleanIsoTimestamp(raw.observed_at);
  if (!observedAt) return null;

  if (typeof raw.source !== 'string' || !VALID_SOURCES.has(raw.source as GrokQuotaSource)) {
    return null;
  }
  const source = raw.source as GrokQuotaSource;

  if (typeof raw.balance_exhausted !== 'boolean') return null;
  const balanceExhausted = raw.balance_exhausted;

  // Enforce status <-> balance_exhausted honesty invariant.
  if (status === 'exhausted' && !balanceExhausted) return null;
  if (status === 'ok' && balanceExhausted) return null;

  const hasRemainingPct = raw.remaining_pct !== undefined && raw.remaining_pct !== null;
  const hasUsedPct = raw.used_pct !== undefined && raw.used_pct !== null;
  if (hasRemainingPct && !isValidPct(raw.remaining_pct)) return null;
  if (hasUsedPct && !isValidPct(raw.used_pct)) return null;

  let remainingPct: number | null = null;
  let usedPct: number | null = null;
  if (hasRemainingPct && hasUsedPct) {
    const rem = roundTenth(raw.remaining_pct as number);
    const used = roundTenth(raw.used_pct as number);
    if (Math.abs((100 - used) - rem) > 1.5) return null;
    remainingPct = rem;
    usedPct = used;
  } else if (hasRemainingPct) {
    remainingPct = roundTenth(raw.remaining_pct as number);
    usedPct = roundTenth(100 - remainingPct);
  } else if (hasUsedPct) {
    usedPct = roundTenth(raw.used_pct as number);
    remainingPct = roundTenth(100 - usedPct);
  }

  const hasRemainingUsd = raw.remaining_usd !== undefined && raw.remaining_usd !== null;
  const hasLimitUsd = raw.limit_usd !== undefined && raw.limit_usd !== null;
  if (hasRemainingUsd && !isValidUsd(raw.remaining_usd)) return null;
  if (hasLimitUsd && !isValidUsd(raw.limit_usd)) return null;

  const remainingUsd = hasRemainingUsd ? roundMicroUsd(raw.remaining_usd as number) : null;
  const limitUsd = hasLimitUsd ? roundMicroUsd(raw.limit_usd as number) : null;
  if (remainingUsd !== null && limitUsd !== null && limitUsd > 0 && remainingUsd > limitUsd * 1.001) {
    return null;
  }

  const resetsAt = raw.resets_at === undefined || raw.resets_at === null
    ? null
    : cleanIsoTimestamp(raw.resets_at);

  let detailCode: GrokQuotaDetailCode | null = null;
  if (raw.detail_code !== undefined && raw.detail_code !== null) {
    if (typeof raw.detail_code === 'string' && VALID_DETAIL_CODES.has(raw.detail_code as GrokQuotaDetailCode)) {
      detailCode = raw.detail_code as GrokQuotaDetailCode;
    }
  }

  const billingCycle = normalizeGrokBillingCycle(raw.billing_cycle);

  const hasNumericMetric = remainingPct !== null || remainingUsd !== null || limitUsd !== null;
  const hasAnySignal = hasNumericMetric || resetsAt !== null || detailCode !== null;

  if (status === 'unknown' && !balanceExhausted && !hasAnySignal) return null;

  const displayPct = remainingPct !== null ? Math.round(remainingPct) : null;
  const exhausted = balanceExhausted
    || (displayPct !== null && displayPct === 0)
    || (remainingUsd !== null && limitUsd !== null && limitUsd > 0 && remainingUsd <= 0);

  return {
    status,
    observed_at: observedAt,
    source,
    balance_exhausted: balanceExhausted,
    billing_cycle: billingCycle,
    remaining_pct: remainingPct,
    used_pct: usedPct,
    display_pct: displayPct,
    resets_at: resetsAt,
    remaining_usd: remainingUsd,
    limit_usd: limitUsd,
    detail_code: detailCode,
    exhausted,
    hasNumericMetric,
  };
}

/** 按 `observed_at` 选取更新的有效 GrokQuota 快照。 */
export function pickFresherGrokQuota(
  a: ParsedGrokQuota | null | undefined,
  b: ParsedGrokQuota | null | undefined,
): ParsedGrokQuota | null {
  if (!a) return b ?? null;
  if (!b) return a;
  const ta = parseValidIsoMs(a.observed_at) ?? 0;
  const tb = parseValidIsoMs(b.observed_at) ?? 0;
  return tb > ta ? b : a;
}

/**
 * 从 `/api/nodes`、`/api/status`、`/api/nodes/:id/config` 三源投影提取并验证 `grok_quota`。
 *
 * - 非 Grok 运行时、未登录态（`needs_login`）、缺失或非法数据时静默返回 `null`；
 * - 若最新快照是无数值恢复信号（如 `turn_ok` 清除旧 402），自动覆盖旧耗尽态并返回 `null`（不渲染空占位）。
 */
export function extractGrokQuota(
  node?: GrokNodeProjectionSource | null,
  session?: GrokNodeProjectionSource | null,
  configRead?: GrokNodeProjectionSource | null,
): ParsedGrokQuota | null {
  const runtime = configRead?.runtime ?? node?.runtime ?? session?.runtime ?? session?.agent ?? null;
  if (runtime && !isGrokRuntime(runtime)) return null;

  const nodeSnap = isRecord(node?.config_snapshot) ? node.config_snapshot : null;
  const sessionSnap = isRecord(session?.config_snapshot) ? session.config_snapshot : null;
  const loginState = sanitizeGrokLoginState(
    configRead?.grok_login_state
      ?? node?.grok_login_state
      ?? session?.grok_login_state
      ?? nodeSnap?.grok_login_state
      ?? sessionSnap?.grok_login_state,
  );
  if (loginState === 'needs_login') return null;

  const candidates = [
    configRead?.grok_quota,
    node?.grok_quota,
    nodeSnap?.grok_quota,
    session?.grok_quota,
    sessionSnap?.grok_quota,
  ];
  let best: ParsedGrokQuota | null = null;
  for (const raw of candidates) {
    const parsed = parseGrokQuotaSnapshot(raw);
    if (parsed) best = pickFresherGrokQuota(best, parsed);
  }
  if (!best) return null;
  // A fresh `turn_ok` clears an older 402 signal; with no numeric metric left, omit quietly.
  if (!best.exhausted && !best.hasNumericMetric) return null;
  return best;
}

// ── Grok dynamic model catalog / efforts / context limits (#6174 / Hub #4227) ──

export function sanitizeGrokModelsList(raw: unknown): string[] {
  if (!Array.isArray(raw)) return [];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const item of raw) {
    if (out.length >= MAX_MODELS) break;
    if (typeof item !== 'string') continue;
    const slug = item.trim();
    if (!isSafeModelSlug(slug) || seen.has(slug)) continue;
    seen.add(slug);
    out.push(slug);
  }
  return out;
}

export function sanitizeGrokModelEfforts(raw: unknown): {
  efforts: string[];
  effortsByModel: Record<string, string[]>;
} {
  if (!Array.isArray(raw)) return { efforts: [], effortsByModel: {} };
  const seen = new Set<string>();
  const efforts: string[] = [];
  const effortsByModel: Record<string, string[]> = {};
  for (const item of raw) {
    if (efforts.length >= MAX_MODELS) break;
    if (typeof item !== 'string' || item.length > 400) continue;
    const eq = item.indexOf('=');
    if (eq <= 0) continue;
    const slug = item.slice(0, eq).trim();
    const list = item.slice(eq + 1).trim();
    if (!isSafeModelSlug(slug) || !EFFORT_LIST_RE.test(list) || seen.has(slug)) continue;
    const levels = Array.from(new Set(list.split(',')));
    seen.add(slug);
    efforts.push(`${slug}=${levels.join(',')}`);
    effortsByModel[slug] = levels;
  }
  return { efforts, effortsByModel };
}

export function sanitizeGrokModelContexts(raw: unknown): Record<string, number> {
  if (!isRecord(raw)) return {};
  const out: Record<string, number> = {};
  let count = 0;
  for (const [rawKey, rawVal] of Object.entries(raw)) {
    if (count >= MAX_MODELS) break;
    const slug = rawKey.trim();
    if (!isSafeModelSlug(slug)) continue;
    if (typeof rawVal !== 'number' || !Number.isFinite(rawVal)) continue;
    const rounded = Math.round(rawVal);
    if (!Number.isSafeInteger(rounded) || rounded <= 0 || rounded > MAX_CONTEXT_TOKENS) continue;
    out[slug] = rounded;
    count += 1;
  }
  return out;
}

/** 合并提取 Grok 动态模型目录、逐模型思考档位、上下文上限与热切能力位。 */
export function extractGrokCatalogProjection(
  node?: GrokNodeProjectionSource | null,
  session?: GrokNodeProjectionSource | null,
  configRead?: GrokNodeProjectionSource | null,
): GrokCatalogProjection {
  const runtime = configRead?.runtime ?? node?.runtime ?? session?.runtime ?? session?.agent ?? null;
  const isGrok = isGrokRuntime(node?.runtime)
    || isGrokRuntime(session?.runtime)
    || isGrokRuntime(session?.agent)
    || isGrokRuntime(configRead?.runtime);

  if (!isGrok) {
    return {
      isGrok: false,
      hotConfigCapable: false,
      hotModelCapable: false,
      models: [],
      efforts: [],
      effortsByModel: {},
      contextsByModel: {},
    };
  }

  const nodeSnap = isRecord(node?.config_snapshot) ? node.config_snapshot : null;
  const sessionSnap = isRecord(session?.config_snapshot) ? session.config_snapshot : null;

  const isAcpCapableRuntime = runtime ? isGrokAcpRuntime(runtime) : true;
  const hotConfigCapable = isAcpCapableRuntime && (
    configRead?.grok_hot_config_capable === true
    || node?.grok_hot_config_capable === true
    || session?.grok_hot_config_capable === true
    || nodeSnap?.grok_hot_config_capable === true
    || sessionSnap?.grok_hot_config_capable === true
  );
  const hotModelCapable = isAcpCapableRuntime && (
    hotConfigCapable
    || configRead?.grok_hot_model_capable === true
    || node?.grok_hot_model_capable === true
    || session?.grok_hot_model_capable === true
    || nodeSnap?.grok_hot_model_capable === true
    || sessionSnap?.grok_hot_model_capable === true
  );

  const pickFirstModels = [
    configRead?.grok_models,
    node?.grok_models,
    nodeSnap?.grok_models,
    session?.grok_models,
    sessionSnap?.grok_models,
  ];
  let models: string[] = [];
  for (const cand of pickFirstModels) {
    const parsed = sanitizeGrokModelsList(cand);
    if (parsed.length > 0) {
      models = parsed;
      break;
    }
  }

  const pickFirstEfforts = [
    configRead?.grok_model_efforts,
    node?.grok_model_efforts,
    nodeSnap?.grok_model_efforts,
    session?.grok_model_efforts,
    sessionSnap?.grok_model_efforts,
  ];
  let efforts: string[] = [];
  let effortsByModel: Record<string, string[]> = {};
  for (const cand of pickFirstEfforts) {
    const parsed = sanitizeGrokModelEfforts(cand);
    if (parsed.efforts.length > 0) {
      efforts = parsed.efforts;
      effortsByModel = parsed.effortsByModel;
      break;
    }
  }

  const pickFirstContexts = [
    configRead?.grok_model_contexts,
    node?.grok_model_contexts,
    nodeSnap?.grok_model_contexts,
    session?.grok_model_contexts,
    sessionSnap?.grok_model_contexts,
  ];
  let contextsByModel: Record<string, number> = {};
  for (const cand of pickFirstContexts) {
    const parsed = sanitizeGrokModelContexts(cand);
    if (Object.keys(parsed).length > 0) {
      contextsByModel = parsed;
      break;
    }
  }

  return {
    isGrok: true,
    hotConfigCapable,
    hotModelCapable,
    models,
    efforts,
    effortsByModel,
    contextsByModel,
  };
}

/** 一次提取 Grok 节点的登录态、模型目录与诚实额度三元投影。 */
export function extractGrokNodeProjection(
  node?: GrokNodeProjectionSource | null,
  session?: GrokNodeProjectionSource | null,
  configRead?: GrokNodeProjectionSource | null,
): GrokNodeCompositeProjection {
  return {
    login: extractGrokLoginProjection(node, session, configRead),
    catalog: extractGrokCatalogProjection(node, session, configRead),
    quota: extractGrokQuota(node, session, configRead),
  };
}

export function resolveGrokModelEfforts(
  catalog: GrokCatalogProjection | null | undefined,
  modelId: string | null | undefined,
): string[] {
  const key = modelId?.trim();
  if (!catalog || !key) return [];
  return catalog.effortsByModel[key] ?? [];
}

export function resolveGrokModelContextLimit(
  catalog: GrokCatalogProjection | null | undefined,
  modelId: string | null | undefined,
): number | null {
  const key = modelId?.trim();
  if (!catalog || !key) return null;
  return catalog.contextsByModel[key] ?? null;
}

// ── Read-only Quota Presentation Helpers ──

export function isGrokQuotaExpired(
  parsed: ParsedGrokQuota | null | undefined,
  nowMs: number,
): boolean {
  if (!parsed?.resets_at) return false;
  const resetMs = parseValidIsoMs(parsed.resets_at);
  if (resetMs === null || nowMs < resetMs) return false;
  const obsMs = parseValidIsoMs(parsed.observed_at);
  return obsMs === null || obsMs < resetMs;
}

export function inspectGrokQuotaDue(
  parsed: ParsedGrokQuota | null | undefined,
  nowMs: number,
): { needsRefresh: boolean; dueKey: string | null } {
  if (!parsed || !isGrokQuotaExpired(parsed, nowMs) || !parsed.resets_at) {
    return { needsRefresh: false, dueKey: null };
  }
  return { needsRefresh: true, dueKey: `grok:${parsed.resets_at}` };
}

export function formatGrokUsd(amount: number | null): string | null {
  if (amount === null || !Number.isFinite(amount) || amount < 0) return null;
  return `$${amount.toFixed(2)}`;
}

export function formatGrokQuotaReset(
  resetsAt: string | null,
  nowMs: number,
  lang: GrokQuotaLang = 'zh',
): string | null {
  const resetMs = parseValidIsoMs(resetsAt);
  if (resetMs === null || resetMs <= nowMs) return null;
  const diffMs = resetMs - nowMs;
  if (diffMs <= 24 * 60 * 60_000) {
    const totalMins = Math.max(1, Math.ceil(diffMs / 60_000));
    const hours = Math.floor(totalMins / 60);
    const mins = totalMins % 60;
    if (lang === 'en') {
      if (hours > 0 && mins > 0) return `Resets in ${hours}h ${mins}m`;
      if (hours > 0) return `Resets in ${hours}h`;
      return `Resets in ${mins}m`;
    }
    if (hours > 0 && mins > 0) return `${hours} 小时 ${mins} 分后重置`;
    if (hours > 0) return `${hours} 小时后重置`;
    return `${mins} 分钟后重置`;
  }
  const d = new Date(resetMs);
  const month = d.getMonth() + 1;
  const day = d.getDate();
  const hh = String(d.getHours()).padStart(2, '0');
  const mm = String(d.getMinutes()).padStart(2, '0');
  if (lang === 'en') {
    const monthName = EN_MONTHS[d.getMonth()] ?? String(month);
    return `Resets ${monthName} ${day}, ${hh}:${mm}`;
  }
  return `${month} 月 ${day} 日 ${hh}:${mm} 重置`;
}

function resolveGrokQuotaTone(parsed: ParsedGrokQuota): GrokQuotaTone {
  if (parsed.exhausted) return 'critical';
  let ratioPct: number | null = parsed.display_pct;
  if (ratioPct === null && parsed.remaining_usd !== null && parsed.limit_usd !== null && parsed.limit_usd > 0) {
    ratioPct = Math.round((parsed.remaining_usd / parsed.limit_usd) * 100);
  }
  if (ratioPct === null) return 'neutral';
  if (ratioPct <= 10) return 'critical';
  if (ratioPct <= 25) return 'warning';
  return 'healthy';
}

/**
 * 构建 Grok 额度只读视图模型。
 * - 无数值且非耗尽态（如 vacuous `turn_ok`）静默返回 `null`；
 * - 已过期重置窗口（`resets_at <= nowMs`）撤回过期读数并返回 `null`（不伪造 100%，调用方可通过 `inspectGrokQuotaDue` 触发刷新）；
 * - 真实 `balance_exhausted`（含 402 无数值耗尽）与真实 `0%` 诚实呈现。
 */
export function buildGrokQuotaViewModel(
  parsed: ParsedGrokQuota | null | undefined,
  nowMs: number,
  lang: GrokQuotaLang = 'zh',
): GrokQuotaViewModel | null {
  if (!parsed) return null;
  if (!parsed.exhausted && !parsed.hasNumericMetric) return null;

  const due = inspectGrokQuotaDue(parsed, nowMs);
  if (due.needsRefresh) return null;

  const tone = resolveGrokQuotaTone(parsed);
  const resetText = formatGrokQuotaReset(parsed.resets_at, nowMs, lang);
  const remUsdStr = formatGrokUsd(parsed.remaining_usd);
  const limUsdStr = formatGrokUsd(parsed.limit_usd);
  const usdPair = remUsdStr && limUsdStr ? `${remUsdStr} / ${limUsdStr}` : remUsdStr;

  const cycle = parsed.billing_cycle ?? null;
  const cycleShortPct = (pct: number): string => {
    if (cycle === 'weekly') return lang === 'en' ? `Wk ${pct}%` : `周 ${pct}%`;
    if (cycle === 'monthly') return lang === 'en' ? `Mo ${pct}%` : `月 ${pct}%`;
    return lang === 'en' ? `Left ${pct}%` : `剩余 ${pct}%`;
  };
  const cycleDetailPct = (pct: number): string => {
    if (cycle === 'weekly') return lang === 'en' ? `Weekly ${pct}% left` : `周额度剩余 ${pct}%`;
    if (cycle === 'monthly') return lang === 'en' ? `Monthly ${pct}% left` : `月额度剩余 ${pct}%`;
    return lang === 'en' ? `${pct}% left` : `剩余 ${pct}%`;
  };

  let panelSummary: string;
  let headerText: string | null;
  if (parsed.exhausted) {
    if (parsed.display_pct !== null) {
      panelSummary = lang === 'en'
        ? `${cycleDetailPct(parsed.display_pct)} · Exhausted`
        : `${cycleDetailPct(parsed.display_pct)} · 额度已耗尽`;
      headerText = cycle
        ? cycleShortPct(parsed.display_pct)
        : (lang === 'en' ? `Grok ${parsed.display_pct}%` : `Grok 剩余 ${parsed.display_pct}%`);
    } else if (usdPair) {
      panelSummary = lang === 'en' ? `${usdPair} · Exhausted` : `${usdPair} · 额度已耗尽`;
      headerText = lang === 'en' ? 'Grok Exhausted' : 'Grok 额度已耗尽';
    } else {
      panelSummary = lang === 'en' ? 'Balance exhausted' : '额度已耗尽';
      headerText = lang === 'en' ? 'Grok Exhausted' : 'Grok 额度已耗尽';
    }
  } else if (parsed.display_pct !== null) {
    panelSummary = cycleDetailPct(parsed.display_pct);
    if (usdPair) panelSummary = `${panelSummary} · ${usdPair}`;
    headerText = cycleShortPct(parsed.display_pct);
  } else if (usdPair) {
    panelSummary = lang === 'en' ? `Balance ${usdPair}` : `余额 ${usdPair}`;
    headerText = remUsdStr ? (lang === 'en' ? `Left ${remUsdStr}` : `剩余 ${remUsdStr}`) : null;
  } else {
    return null;
  }

  const a11yParts = [lang === 'en' ? `Grok quota: ${panelSummary}` : `Grok 额度：${panelSummary}`];
  if (resetText) a11yParts.push(resetText);

  return {
    status: parsed.status,
    observed_at: parsed.observed_at,
    source: parsed.source,
    tone,
    exhausted: parsed.exhausted,
    billing_cycle: cycle,
    display_pct: parsed.display_pct,
    remaining_pct: parsed.remaining_pct,
    used_pct: parsed.used_pct,
    remaining_usd: parsed.remaining_usd,
    limit_usd: parsed.limit_usd,
    resets_at: parsed.resets_at,
    resetText,
    detail_code: parsed.detail_code,
    needsRefresh: false,
    dueKey: null,
    panelSummary,
    headerText,
    a11ySummary: a11yParts.join(lang === 'en' ? ', ' : '，'),
  };
}
