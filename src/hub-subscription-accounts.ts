// #6353 (parent #6351 PR 2) — Pure model & defensive parser for Hub subscription accounts & unified quotas.
//
// Wire contract aligned 1:1 with `sleep2agi/agent-network@3c8d38cb` (`server/src/hub-subscription-accounts.ts`):
//   GET    /api/hub/subscription-accounts?network_id=...&provider=...
//   DELETE /api/hub/subscription-accounts/:id?network_id=...
//
// Pure TypeScript only — ZERO `react-native` imports so unit tests can import directly.
import type { AgyQuotaBucket, AgyQuotaGroup } from './api';
import type { AuthMe } from './user-admin';
import { currentNetworkRow } from './user-admin';

export const SUBSCRIPTION_PROVIDERS = ['openai', 'grok', 'antigravity'] as const;
export type SubscriptionProvider = (typeof SUBSCRIPTION_PROVIDERS)[number];
export type SubscriptionProviderFilter = 'all' | SubscriptionProvider;

export type SubscriptionAccountStatus = 'ok' | 'exhausted' | 'error' | 'unknown';
export type SubscriptionLoginState = 'logged_in' | 'expired' | 'needs_login' | 'unknown';
export type SubscriptionAccountTone = 'ok' | 'low' | 'exhausted' | 'error' | 'unknown';

export const SUBSCRIPTION_LOW_QUOTA_THRESHOLD_PCT = 20;

const VALID_PROVIDERS = new Set<string>(SUBSCRIPTION_PROVIDERS);
const VALID_STATUSES = new Set<string>(['ok', 'exhausted', 'error', 'unknown']);
const VALID_LOGIN_STATES = new Set<string>(['logged_in', 'expired', 'needs_login', 'unknown']);
const VALID_BILLING_CYCLES = new Set<string>(['weekly', 'monthly']);
const MIN_VALID_EPOCH_MS = 86_400_000; // Reject 1970 epoch-0 artifacts

export interface SubscriptionQuotaWindow {
  remaining_pct: number | null;
  used_pct: number | null;
  reset_at: string | null;
}

export interface SubscriptionQuotaCredits {
  has_credits: boolean;
  unlimited: boolean;
  balance: string | null;
}

export interface NormalizedSubscriptionQuota {
  observed_at: string | null;
  five_hour: SubscriptionQuotaWindow | null;
  weekly: SubscriptionQuotaWindow | null;
  monthly: SubscriptionQuotaWindow | null;
  // OpenAI / Codex optional details
  credits?: SubscriptionQuotaCredits | null;
  ordinary_usage_allowed?: boolean | null;
  rate_limit_reached_type?: string | null;
  // Grok optional details
  billing_cycle?: 'weekly' | 'monthly' | null;
  balance_exhausted?: boolean;
  remaining_pct?: number | null;
  used_pct?: number | null;
  reset_at?: string | null;
  remaining_usd?: number | null;
  limit_usd?: number | null;
  detail_code?: string | null;
  // Antigravity optional details
  groups?: AgyQuotaGroup[];
  active_group?: string | null;
  // Shared optional source identifier
  source?: string | null;
}

export interface SubscriptionAccountNodeItem {
  node_id: string;
  alias: string;
  status: string;
  online: boolean;
  login_state: SubscriptionLoginState;
  last_seen_at: string | null;
}

export interface HubSubscriptionAccountItem {
  id: string;
  network_id: string;
  provider: SubscriptionProvider;
  account_key: string;
  account_label: string | null;
  is_anonymous_fallback: boolean;
  plan_type: string | null;
  status: SubscriptionAccountStatus;
  low_quota: boolean;
  quota: NormalizedSubscriptionQuota;
  first_seen_at: string;
  last_observed_at: string;
  updated_at: string;
  online_node_count: number;
  total_node_count: number;
  nodes: SubscriptionAccountNodeItem[];
}

export interface HubSubscriptionAccountsSummary {
  total_accounts: number;
  by_provider: Record<SubscriptionProvider, number>;
  low_quota_count: number;
}

export interface HubSubscriptionAccountsResponse {
  ok: true;
  network_id: string;
  summary: HubSubscriptionAccountsSummary;
  accounts: HubSubscriptionAccountItem[];
}

export interface SubscriptionQuotaBar {
  id: 'five_hour' | 'weekly' | 'monthly' | 'cycle';
  labelKey: string;
  remainingPct: number;
  resetAt: string | null;
  tone: 'ok' | 'low' | 'exhausted';
}

export interface SubscriptionAgyGroupRow {
  name: string;
  active: boolean;
  weeklyPct: number | null;
  weeklyResetAt: string | null;
  fiveHourPct: number | null;
  fiveHourResetAt: string | null;
  lowestPct: number | null;
}

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

function trimNonEmpty(v: unknown, maxLen = 200): string | null {
  if (typeof v !== 'string') return null;
  const s = v.trim();
  if (!s) return null;
  return s.length > maxLen ? s.slice(0, maxLen) : s;
}

function parsePct(v: unknown): number | null {
  if (typeof v !== 'number' || !Number.isFinite(v)) return null;
  return Math.max(0, Math.min(100, Math.round(v)));
}

function parseUsd(v: unknown): number | null {
  if (typeof v !== 'number' || !Number.isFinite(v) || v < 0) return null;
  return Math.round(v * 100) / 100;
}

function parseNonNegInt(v: unknown): number {
  if (typeof v !== 'number' || !Number.isFinite(v) || v < 0) return 0;
  return Math.floor(v);
}

export function parseValidSubscriptionIsoMs(raw: unknown): number | null {
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;
  const ms = Date.parse(trimmed);
  if (!Number.isFinite(ms) || ms < MIN_VALID_EPOCH_MS) return null;
  return ms;
}

function parseIsoOrNull(raw: unknown): string | null {
  if (parseValidSubscriptionIsoMs(raw) === null) return null;
  return String(raw).trim();
}

function parseQuotaWindow(raw: unknown): SubscriptionQuotaWindow | null {
  if (!isRecord(raw)) return null;
  const remaining = parsePct(raw.remaining_pct);
  const used = parsePct(raw.used_pct);
  const resolvedRemaining = remaining !== null ? remaining : used !== null ? Math.max(0, Math.min(100, 100 - used)) : null;
  const resolvedUsed = used !== null ? used : resolvedRemaining !== null ? Math.max(0, Math.min(100, 100 - resolvedRemaining)) : null;
  const resetAt = parseIsoOrNull(raw.reset_at);
  if (resolvedRemaining === null && resolvedUsed === null && resetAt === null) return null;
  return {
    remaining_pct: resolvedRemaining,
    used_pct: resolvedUsed,
    reset_at: resetAt,
  };
}

function parseCredits(raw: unknown): SubscriptionQuotaCredits | null {
  if (!isRecord(raw)) return null;
  const hasCredits = raw.has_credits === true;
  const unlimited = raw.unlimited === true;
  const balance = trimNonEmpty(raw.balance, 64);
  if (!hasCredits && !unlimited && !balance) return null;
  return { has_credits: hasCredits, unlimited, balance };
}

function parseAgyGroups(raw: unknown): AgyQuotaGroup[] | undefined {
  if (!Array.isArray(raw)) return undefined;
  const groups: AgyQuotaGroup[] = [];
  for (const item of raw) {
    if (!isRecord(item)) continue;
    const name = trimNonEmpty(item.name, 120);
    if (!name) continue;
    const rawBuckets = Array.isArray(item.buckets) ? item.buckets : [];
    const buckets: AgyQuotaBucket[] = [];
    for (const b of rawBuckets) {
      if (!isRecord(b)) continue;
      const win = b.window === 'weekly' || b.window === '5h' ? b.window : null;
      const remPct = parsePct(b.remaining_pct);
      if (!win || remPct === null) continue;
      const frac = typeof b.remaining_fraction === 'number' && Number.isFinite(b.remaining_fraction)
        ? Math.max(0, Math.min(1, b.remaining_fraction))
        : remPct / 100;
      buckets.push({
        id: trimNonEmpty(b.id, 120) ?? `${name}:${win}`,
        window: win,
        remaining_pct: remPct,
        remaining_fraction: frac,
        reset_at: parseIsoOrNull(b.reset_at),
      });
    }
    if (buckets.length > 0) {
      groups.push({ name, buckets });
    }
  }
  return groups.length > 0 ? groups : undefined;
}

function parseNormalizedQuota(raw: unknown): NormalizedSubscriptionQuota {
  if (!isRecord(raw)) {
    return { observed_at: null, five_hour: null, weekly: null, monthly: null };
  }
  const billingCycle = typeof raw.billing_cycle === 'string' && VALID_BILLING_CYCLES.has(raw.billing_cycle)
    ? (raw.billing_cycle as 'weekly' | 'monthly')
    : null;
  const groups = parseAgyGroups(raw.groups);
  const credits = parseCredits(raw.credits);
  return {
    observed_at: parseIsoOrNull(raw.observed_at),
    five_hour: parseQuotaWindow(raw.five_hour),
    weekly: parseQuotaWindow(raw.weekly),
    monthly: parseQuotaWindow(raw.monthly),
    ...(credits ? { credits } : {}),
    ...(typeof raw.ordinary_usage_allowed === 'boolean' ? { ordinary_usage_allowed: raw.ordinary_usage_allowed } : {}),
    ...(trimNonEmpty(raw.rate_limit_reached_type, 80) ? { rate_limit_reached_type: trimNonEmpty(raw.rate_limit_reached_type, 80) } : {}),
    ...(billingCycle ? { billing_cycle: billingCycle } : {}),
    ...(raw.balance_exhausted === true ? { balance_exhausted: true } : {}),
    ...(parsePct(raw.remaining_pct) !== null ? { remaining_pct: parsePct(raw.remaining_pct) } : {}),
    ...(parsePct(raw.used_pct) !== null ? { used_pct: parsePct(raw.used_pct) } : {}),
    ...(parseIsoOrNull(raw.reset_at) ? { reset_at: parseIsoOrNull(raw.reset_at) } : {}),
    ...(parseUsd(raw.remaining_usd) !== null ? { remaining_usd: parseUsd(raw.remaining_usd) } : {}),
    ...(parseUsd(raw.limit_usd) !== null ? { limit_usd: parseUsd(raw.limit_usd) } : {}),
    ...(trimNonEmpty(raw.detail_code, 80) ? { detail_code: trimNonEmpty(raw.detail_code, 80) } : {}),
    ...(groups ? { groups } : {}),
    ...(trimNonEmpty(raw.active_group, 120) ? { active_group: trimNonEmpty(raw.active_group, 120) } : {}),
    ...(trimNonEmpty(raw.source, 64) ? { source: trimNonEmpty(raw.source, 64) } : {}),
  };
}

function parseNodeItem(raw: unknown): SubscriptionAccountNodeItem | null {
  if (!isRecord(raw)) return null;
  const nodeId = trimNonEmpty(raw.node_id, 128);
  if (!nodeId) return null;
  const alias = trimNonEmpty(raw.alias, 128) ?? nodeId;
  const status = trimNonEmpty(raw.status, 48) ?? 'unknown';
  const loginState = typeof raw.login_state === 'string' && VALID_LOGIN_STATES.has(raw.login_state)
    ? (raw.login_state as SubscriptionLoginState)
    : 'unknown';
  return {
    node_id: nodeId,
    alias,
    status,
    online: raw.online === true,
    login_state: loginState,
    last_seen_at: parseIsoOrNull(raw.last_seen_at),
  };
}

function parseAccountItem(raw: unknown): HubSubscriptionAccountItem | null {
  if (!isRecord(raw)) return null;
  const id = trimNonEmpty(raw.id, 160);
  const networkId = trimNonEmpty(raw.network_id, 160);
  const provider = typeof raw.provider === 'string' && VALID_PROVIDERS.has(raw.provider)
    ? (raw.provider as SubscriptionProvider)
    : null;
  const accountKey = trimNonEmpty(raw.account_key, 200);
  if (!id || !networkId || !provider || !accountKey) return null;
  const status = typeof raw.status === 'string' && VALID_STATUSES.has(raw.status)
    ? (raw.status as SubscriptionAccountStatus)
    : 'unknown';
  const rawNodes = Array.isArray(raw.nodes) ? raw.nodes : [];
  const nodes: SubscriptionAccountNodeItem[] = [];
  for (const n of rawNodes) {
    const parsed = parseNodeItem(n);
    if (parsed) nodes.push(parsed);
  }
  const computedOnline = nodes.filter(n => n.online).length;
  const totalNodeCount = typeof raw.total_node_count === 'number' && Number.isFinite(raw.total_node_count)
    ? Math.max(nodes.length, Math.floor(raw.total_node_count))
    : nodes.length;
  const onlineNodeCount = typeof raw.online_node_count === 'number' && Number.isFinite(raw.online_node_count)
    ? Math.min(totalNodeCount, Math.max(0, Math.floor(raw.online_node_count)))
    : computedOnline;
  return {
    id,
    network_id: networkId,
    provider,
    account_key: accountKey,
    account_label: trimNonEmpty(raw.account_label, 160),
    is_anonymous_fallback: raw.is_anonymous_fallback === true,
    plan_type: trimNonEmpty(raw.plan_type, 80),
    status,
    low_quota: raw.low_quota === true,
    quota: parseNormalizedQuota(raw.quota),
    first_seen_at: trimNonEmpty(raw.first_seen_at, 64) ?? '',
    last_observed_at: trimNonEmpty(raw.last_observed_at, 64) ?? '',
    updated_at: trimNonEmpty(raw.updated_at, 64) ?? '',
    online_node_count: onlineNodeCount,
    total_node_count: totalNodeCount,
    nodes,
  };
}

/** Compute accurate summary counts directly from a list of accounts. */
export function computeSubscriptionAccountsSummary(accounts: readonly HubSubscriptionAccountItem[]): HubSubscriptionAccountsSummary {
  const byProvider: Record<SubscriptionProvider, number> = {
    openai: 0,
    grok: 0,
    antigravity: 0,
  };
  let lowQuotaCount = 0;
  for (const acc of accounts) {
    byProvider[acc.provider] += 1;
    if (acc.low_quota || acc.status === 'exhausted') lowQuotaCount += 1;
  }
  return {
    total_accounts: accounts.length,
    by_provider: byProvider,
    low_quota_count: lowQuotaCount,
  };
}

/**
 * Defensive parser for `GET /api/hub/subscription-accounts`.
 * Returns null if the payload does not match the #6352 contract or belongs to another network.
 */
export function parseHubSubscriptionAccountsResponse(
  raw: unknown,
  expectedNetworkId?: string,
): HubSubscriptionAccountsResponse | null {
  if (!isRecord(raw) || raw.ok !== true || !Array.isArray(raw.accounts)) return null;
  const networkId = trimNonEmpty(raw.network_id, 160);
  if (!networkId) return null;
  if (expectedNetworkId && expectedNetworkId.trim() && networkId !== expectedNetworkId.trim()) {
    return null;
  }
  const seenIds = new Set<string>();
  const accounts: HubSubscriptionAccountItem[] = [];
  for (const item of raw.accounts) {
    const parsed = parseAccountItem(item);
    if (!parsed || parsed.network_id !== networkId) continue;
    if (seenIds.has(parsed.id)) continue;
    seenIds.add(parsed.id);
    accounts.push(parsed);
  }
  const computed = computeSubscriptionAccountsSummary(accounts);
  const rawSummary = isRecord(raw.summary) ? raw.summary : null;
  const rawBy = rawSummary && isRecord(rawSummary.by_provider) ? rawSummary.by_provider : null;
  const summary: HubSubscriptionAccountsSummary = rawSummary
    ? {
        total_accounts: typeof rawSummary.total_accounts === 'number' ? parseNonNegInt(rawSummary.total_accounts) : computed.total_accounts,
        by_provider: {
          openai: rawBy ? parseNonNegInt(rawBy.openai) : computed.by_provider.openai,
          grok: rawBy ? parseNonNegInt(rawBy.grok) : computed.by_provider.grok,
          antigravity: rawBy ? parseNonNegInt(rawBy.antigravity) : computed.by_provider.antigravity,
        },
        low_quota_count: typeof rawSummary.low_quota_count === 'number' ? parseNonNegInt(rawSummary.low_quota_count) : computed.low_quota_count,
      }
    : computed;

  return {
    ok: true,
    network_id: networkId,
    summary,
    accounts,
  };
}

/**
 * Permission boundary for `DELETE /api/hub/subscription-accounts/:id`:
 * Matches Hub backend rule strictly — only Hub global `admin` or current network `owner`/`admin`.
 * Returns `false` when `me` is unavailable, or caller is `member`/`viewer`/unknown.
 */
export function canDeleteSubscriptionAccount(
  me: AuthMe | null | undefined,
  networkId: string | undefined,
): boolean {
  if (!me) return false;
  if (me.user?.role === 'admin') return true;
  const effectiveNetId = networkId?.trim()
    || (typeof me.current_network === 'string'
      ? me.current_network.trim()
      : me.current_network?.network_id?.trim())
    || undefined;
  if (!effectiveNetId) return false;
  const role = currentNetworkRow(me, effectiveNetId)?.member_role;
  return role === 'owner' || role === 'admin';
}

export function filterSubscriptionAccounts(
  accounts: readonly HubSubscriptionAccountItem[],
  filter: SubscriptionProviderFilter,
): HubSubscriptionAccountItem[] {
  if (filter === 'all') return [...accounts];
  return accounts.filter(acc => acc.provider === filter);
}

// View only. A legacy node key identifies one registration, never a shared account.
// Keep every original record so a cleanup request can only target one actual ID.
export type SubscriptionAccountRow = {
  key: string;
  provider: SubscriptionProvider;
  account: HubSubscriptionAccountItem | null;
  records: HubSubscriptionAccountItem[];
  lowQuotaCount: number;
};

function accountIdentity(item: HubSubscriptionAccountItem): string | null {
  const key = item.account_key;
  if (item.is_anonymous_fallback || /^node:|^acct:(redacted)?$/i.test(key)) return null;
  // The Hub lowercases masked acct: keys. Opaque keys remain case-sensitive.
  return key.startsWith('acct:') ? key.toLowerCase() : key;
}

function latestAccount(records: HubSubscriptionAccountItem[]): HubSubscriptionAccountItem {
  if (records.length === 1) return records[0];
  const observed = (a: HubSubscriptionAccountItem) =>
    parseValidSubscriptionIsoMs(a.quota.observed_at) ?? parseValidSubscriptionIsoMs(a.last_observed_at)
      ?? parseValidSubscriptionIsoMs(a.updated_at) ?? 0;
  const latest = records.reduce((a, b) => observed(b) > observed(a) ? b : a);
  const nodes = new Map<string, SubscriptionAccountNodeItem>();
  for (const record of records) {
    for (const node of record.nodes) {
      const old = nodes.get(node.node_id);
      if (!old || (parseValidSubscriptionIsoMs(node.last_seen_at) ?? 0) > (parseValidSubscriptionIsoMs(old.last_seen_at) ?? 0)) {
        nodes.set(node.node_id, node);
      }
    }
  }
  const list = [...nodes.values()].sort((a, b) => Number(b.online) - Number(a.online));
  return {
    ...latest,
    account_label: latest.account_label ?? records.find(a => a.account_label)?.account_label ?? null,
    nodes: list,
    total_node_count: list.length,
    online_node_count: list.filter(n => n.online).length,
  };
}

export function subscriptionAccountRows(accounts: readonly HubSubscriptionAccountItem[]): SubscriptionAccountRow[] {
  const groups = new Map<string, SubscriptionAccountRow>();
  for (const item of accounts) {
    const identity = accountIdentity(item);
    const key = JSON.stringify([item.network_id, item.provider, identity]);
    let row = groups.get(key);
    if (!row) {
      row = { key, provider: item.provider, account: identity === null ? null : item, records: [], lowQuotaCount: 0 };
      groups.set(key, row);
    }
    row.records.push(item);
  }
  const rows = [...groups.values()];
  for (const row of rows) {
    if (row.account) row.account = latestAccount(row.records);
    row.lowQuotaCount = (row.account ? [row.account] : row.records)
      .filter(item => item.low_quota || item.status === 'exhausted').length;
  }
  // Show identified accounts first, keeping the Hub's order within each section.
  return rows.sort((a, b) => Number(!a.account) - Number(!b.account));
}

/** Return visual status tone for an account card & badge. */
export function subscriptionAccountTone(account: HubSubscriptionAccountItem): SubscriptionAccountTone {
  if (account.status === 'exhausted' || account.quota.balance_exhausted === true) return 'exhausted';
  if (account.status === 'error') return 'error';
  if (account.low_quota) return 'low';
  if (account.status === 'ok') return 'ok';
  return 'unknown';
}

function pctTone(pct: number): 'ok' | 'low' | 'exhausted' {
  if (pct <= 0) return 'exhausted';
  if (pct <= SUBSCRIPTION_LOW_QUOTA_THRESHOLD_PCT) return 'low';
  return 'ok';
}

/**
 * Extract ordered remaining-quota progress bars for any of the 3 providers:
 * - OpenAI: 5h, weekly, monthly
 * - Grok: weekly / monthly / billing_cycle fallback (top-level remaining_pct)
 * - Antigravity: 5h, weekly (plus separate group rows from `resolveSubscriptionAgyGroups`)
 */
export function resolveSubscriptionQuotaBars(account: HubSubscriptionAccountItem): SubscriptionQuotaBar[] {
  const q = account.quota;
  const bars: SubscriptionQuotaBar[] = [];
  if (q.five_hour && q.five_hour.remaining_pct !== null) {
    bars.push({
      id: 'five_hour',
      labelKey: 'hubSub.window.fiveHour',
      remainingPct: q.five_hour.remaining_pct,
      resetAt: q.five_hour.reset_at,
      tone: pctTone(q.five_hour.remaining_pct),
    });
  }
  if (q.weekly && q.weekly.remaining_pct !== null) {
    bars.push({
      id: 'weekly',
      labelKey: 'hubSub.window.weekly',
      remainingPct: q.weekly.remaining_pct,
      resetAt: q.weekly.reset_at,
      tone: pctTone(q.weekly.remaining_pct),
    });
  }
  if (q.monthly && q.monthly.remaining_pct !== null) {
    bars.push({
      id: 'monthly',
      labelKey: 'hubSub.window.monthly',
      remainingPct: q.monthly.remaining_pct,
      resetAt: q.monthly.reset_at,
      tone: pctTone(q.monthly.remaining_pct),
    });
  }
  // Grok may provide top-level remaining_pct + billing_cycle when weekly/monthly sub-window is omitted
  if (bars.length === 0 && typeof q.remaining_pct === 'number' && Number.isFinite(q.remaining_pct)) {
    const pct = Math.max(0, Math.min(100, Math.round(q.remaining_pct)));
    const labelKey = q.billing_cycle === 'weekly'
      ? 'hubSub.window.weekly'
      : q.billing_cycle === 'monthly'
        ? 'hubSub.window.monthly'
        : 'hubSub.window.cycle';
    bars.push({
      id: 'cycle',
      labelKey,
      remainingPct: pct,
      resetAt: q.reset_at ?? null,
      tone: pctTone(pct),
    });
  }
  return bars;
}

/** Extract Antigravity model-group breakdown sorted with active_group first. */
export function resolveSubscriptionAgyGroups(account: HubSubscriptionAccountItem): SubscriptionAgyGroupRow[] {
  if (account.provider !== 'antigravity' || !account.quota.groups?.length) return [];
  const activeName = account.quota.active_group ?? null;
  const rows: SubscriptionAgyGroupRow[] = account.quota.groups.map(group => {
    const weeklyBucket = group.buckets.find(b => b.window === 'weekly') ?? null;
    const fiveHourBucket = group.buckets.find(b => b.window === '5h') ?? null;
    const pcts = [weeklyBucket?.remaining_pct, fiveHourBucket?.remaining_pct].filter(
      (v): v is number => typeof v === 'number' && Number.isFinite(v),
    );
    return {
      name: group.name,
      active: activeName !== null && group.name === activeName,
      weeklyPct: weeklyBucket ? Math.round(weeklyBucket.remaining_pct) : null,
      weeklyResetAt: weeklyBucket?.reset_at ?? null,
      fiveHourPct: fiveHourBucket ? Math.round(fiveHourBucket.remaining_pct) : null,
      fiveHourResetAt: fiveHourBucket?.reset_at ?? null,
      lowestPct: pcts.length > 0 ? Math.min(...pcts) : null,
    };
  });
  rows.sort((a, b) => {
    if (a.active !== b.active) return a.active ? -1 : 1;
    return a.name.localeCompare(b.name);
  });
  return rows;
}

/** Format a reset timestamp into a concise relative countdown. Returns null for invalid/epoch-0 timestamps. */
export function formatSubscriptionResetCountdown(
  resetAt: string | null | undefined,
  nowMs: number,
  lang: 'zh' | 'en',
): string | null {
  const targetMs = parseValidSubscriptionIsoMs(resetAt);
  if (targetMs === null) return null;
  const diffMs = targetMs - nowMs;
  if (diffMs <= 60_000) {
    return lang === 'zh' ? '即将重置' : 'Resetting soon';
  }
  const totalMins = Math.ceil(diffMs / 60_000);
  const days = Math.floor(totalMins / (60 * 24));
  const hours = Math.floor((totalMins % (60 * 24)) / 60);
  const mins = totalMins % 60;
  if (days > 0) {
    if (lang === 'zh') return hours > 0 ? `${days} 天 ${hours} 小时后重置` : `${days} 天后重置`;
    return hours > 0 ? `Resets in ${days}d ${hours}h` : `Resets in ${days}d`;
  }
  if (hours > 0) {
    if (lang === 'zh') return mins > 0 ? `${hours} 小时 ${mins} 分后重置` : `${hours} 小时后重置`;
    return mins > 0 ? `Resets in ${hours}h ${mins}m` : `Resets in ${hours}h`;
  }
  return lang === 'zh' ? `${mins} 分钟后重置` : `Resets in ${mins}m`;
}

/** Format USD currency concisely (e.g. `$12.50`, `$0.00`). */
export function formatSubscriptionUsd(value: number | null | undefined): string | null {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 0) return null;
  return `$${value.toFixed(2)}`;
}

/** Remove an account from the cached response locally and recompute accurate summary counters. */
export function removeSubscriptionAccountFromResponse(
  data: HubSubscriptionAccountsResponse,
  accountId: string,
): HubSubscriptionAccountsResponse {
  const nextAccounts = data.accounts.filter(acc => acc.id !== accountId);
  return {
    ...data,
    accounts: nextAccounts,
    summary: computeSubscriptionAccountsSummary(nextAccounts),
  };
}
