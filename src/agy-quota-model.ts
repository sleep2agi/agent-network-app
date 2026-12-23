/**
 * Pure model & defensive parser for Antigravity (`agy`) weekly & 5h quota (#6022).
 *
 * Wire contract matches Hub `sleep2agi/agent-network#4098` (`agy-quota-sanitize.ts`).
 * Pure TypeScript only — ZERO `react-native` imports so unit tests can import directly.
 */
import type {
  AgyQuotaBucket,
  AgyQuotaGroup,
  AgyQuotaSnapshot,
  AgyQuotaStatus,
  AgyQuotaWindow,
  HubNode,
  Session,
} from './api';

export type {
  AgyQuotaBucket,
  AgyQuotaGroup,
  AgyQuotaSnapshot,
  AgyQuotaStatus,
  AgyQuotaWindow,
};

export type AgyQuotaTone = 'healthy' | 'warning' | 'critical';
export type AgyQuotaLang = 'zh' | 'en';

export interface AgyQuotaResetDisplay {
  started: boolean;
  isDue: boolean;
  /** Compact relative countdown or not-started copy (e.g. `4 天 6 小时后` / `未开始计时`). */
  shortText: string;
  /** Detailed countdown + local clock (e.g. `4 天 6 小时后 · 12/12 18:00` / `未开始计时`). */
  text: string;
}

export interface AgyQuotaCompactResetDisplay {
  started: boolean;
  isDue: boolean;
  /** Minimalist clock label without year (e.g. `12/13 05:58 重置` / `08:58 重置` / `未开始计时`). */
  text: string;
}

export interface AgyQuotaCollapsedGroupSummary {
  label: string;
  tone: AgyQuotaTone;
  consumed: boolean;
}

export interface AgyQuotaBadgeModel {
  pct: number;
  tone: AgyQuotaTone;
  text: string;
  tooltip: string;
}

export interface AgyQuotaIndex {
  byNodeId: Map<string, AgyQuotaSnapshot>;
  byAlias: Map<string, AgyQuotaSnapshot>;
}

const VALID_STATUSES = new Set<AgyQuotaStatus>(['ok', 'needs_login', 'unavailable']);
const VALID_WINDOWS = new Set<AgyQuotaWindow>(['weekly', '5h']);
/** Reject epoch-0 / 1970-01-01 artifacts (must be strictly after 1970-01-02 UTC). */
const MIN_VALID_EPOCH_MS = 86_400_000;
const ISO_PREFIX_RE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/;

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

function clamp(n: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, n));
}

function parsePct(raw: unknown): number | null {
  if (typeof raw !== 'number' || !Number.isFinite(raw)) return null;
  return clamp(raw, 0, 100);
}

function parseFraction(raw: unknown, fallbackPct: number): number {
  if (typeof raw === 'number' && Number.isFinite(raw)) return clamp(raw, 0, 1);
  return clamp(fallbackPct / 100, 0, 1);
}

/**
 * Validates an ISO-8601 timestamp string and rejects invalid or epoch-0 (1970) dates.
 */
export function parseValidIsoMs(raw: unknown): number | null {
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  if (!trimmed || !ISO_PREFIX_RE.test(trimmed)) return null;
  const ms = Date.parse(trimmed);
  if (!Number.isFinite(ms) || ms <= MIN_VALID_EPOCH_MS) return null;
  return ms;
}

function sanitizeIso(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  return parseValidIsoMs(trimmed) !== null ? trimmed : null;
}

const MASKED_ACCOUNT = /^[a-z0-9._%+-]{1,3}\*{3}[a-z0-9._%+-]{0,2}$/i;

/**
 * Third-layer frontend defensive masking for `agy_quota.account` (#6115).
 *
 * - Preserves already-masked accounts containing `***` (e.g. `van***hu@gmail.com`, `al***@gmail.com`).
 * - If an unmasked email (`local@domain` without `***`) ever slips through, masks local part
 *   with the same rule as `agent-node` & Hub:
 *     - len <= 2: first 1 + `***`
 *     - 3..5:     first 2 + `***`
 *     - >= 6:     first 3 + `***` + last 2
 *   followed by `@domain`, ensuring UI never renders a plaintext email.
 */
export function maskAgyAccount(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const value = raw.trim();
  if (!value || value.length > 128 || /[\x00-\x1f\x7f]/.test(raw)) return null;
  // Only the node's masked ID or an email can be an account. Never echo opaque strings.
  if (MASKED_ACCOUNT.test(value)) return value;
  const [local, domain, extra] = value.split('@');
  if (extra !== undefined || !domain || !/^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/i.test(domain)) return null;
  if (!MASKED_ACCOUNT.test(local) && !/^[a-z0-9._%+-]{1,64}$/i.test(local)) return null;
  const masked = MASKED_ACCOUNT.test(local) ? local
    : local.length <= 2 ? `${local[0]}***`
    : local.length <= 5 ? `${local.slice(0, 2)}***`
    : `${local.slice(0, 3)}***${local.slice(-2)}`;
  return `${masked}@${domain}`;
}

export function isAgyRuntime(runtime?: string | null): boolean {
  if (typeof runtime !== 'string') return false;
  const normalized = runtime.trim().toLowerCase();
  return normalized === 'antigravity-acp' || normalized === 'antigravity-sdk' || normalized === 'antigravity';
}

function parseBucket(raw: unknown): AgyQuotaBucket | null {
  if (!isRecord(raw)) return null;
  const id = typeof raw.id === 'string' ? raw.id.trim() : '';
  const window = raw.window as AgyQuotaWindow;
  if (!id || !VALID_WINDOWS.has(window)) return null;
  const remainingPct = parsePct(raw.remaining_pct);
  if (remainingPct === null) return null;
  return {
    id,
    window,
    remaining_pct: remainingPct,
    remaining_fraction: parseFraction(raw.remaining_fraction, remainingPct),
    reset_at: sanitizeIso(raw.reset_at),
  };
}

function parseGroup(raw: unknown): AgyQuotaGroup | null {
  if (!isRecord(raw)) return null;
  const name = typeof raw.name === 'string' ? raw.name.trim() : '';
  if (!name || !Array.isArray(raw.buckets)) return null;
  const buckets: AgyQuotaBucket[] = [];
  for (const item of raw.buckets) {
    const bucket = parseBucket(item);
    if (bucket) buckets.push(bucket);
  }
  if (!buckets.length) return null;
  return { name, buckets };
}

/**
 * Defensively parses an untrusted `agy_quota` payload from Hub `/api/nodes` or `/api/status`.
 * Returns `null` on missing, non-object, unknown status, or malformed timestamps — never throws.
 */
export function parseAgyQuotaSnapshot(raw: unknown): (AgyQuotaSnapshot & { account: string | null }) | null {
  if (!isRecord(raw)) return null;
  const status = raw.status as AgyQuotaStatus;
  if (!VALID_STATUSES.has(status)) return null;
  const observedAt = sanitizeIso(raw.observed_at);
  if (!observedAt) return null;
  const account = status === 'ok' ? maskAgyAccount(raw.account) : null;

  if (status !== 'ok') {
    return {
      status,
      observed_at: observedAt,
      account,
      groups: [],
      active_group: null,
      weekly_remaining_pct: null,
      weekly_reset_at: null,
      five_hour_remaining_pct: null,
      five_hour_reset_at: null,
    };
  }

  const groups: AgyQuotaGroup[] = [];
  if (Array.isArray(raw.groups)) {
    for (const item of raw.groups) {
      const group = parseGroup(item);
      if (group) groups.push(group);
    }
  }
  const activeGroup = typeof raw.active_group === 'string' && raw.active_group.trim()
    ? raw.active_group.trim()
    : null;

  return {
    status: 'ok',
    observed_at: observedAt,
    account,
    groups,
    active_group: activeGroup,
    weekly_remaining_pct: parsePct(raw.weekly_remaining_pct),
    weekly_reset_at: sanitizeIso(raw.weekly_reset_at),
    five_hour_remaining_pct: parsePct(raw.five_hour_remaining_pct),
    five_hour_reset_at: sanitizeIso(raw.five_hour_reset_at),
  };
}

export function extractAgyQuota(
  source?: { agy_quota?: unknown; config_snapshot?: object | null } | null,
): AgyQuotaSnapshot | null {
  if (!source) return null;
  const snap = isRecord(source.config_snapshot) ? source.config_snapshot.agy_quota : undefined;
  return parseAgyQuotaSnapshot(source.agy_quota) ?? parseAgyQuotaSnapshot(snap);
}

/**
 * Picks the fresher valid snapshot by `observed_at`.
 * Never discards a valid snapshot in favor of `null`/`undefined`.
 */
export function pickFresherAgyQuota(
  a: AgyQuotaSnapshot | null | undefined,
  b: AgyQuotaSnapshot | null | undefined,
): AgyQuotaSnapshot | null {
  const pa = parseAgyQuotaSnapshot(a);
  const pb = parseAgyQuotaSnapshot(b);
  if (!pa) return pb;
  if (!pb) return pa;
  const msA = parseValidIsoMs(pa.observed_at) ?? 0;
  const msB = parseValidIsoMs(pb.observed_at) ?? 0;
  if (msB > msA) return pb;
  if (msA > msB) return pa;
  return pb.account ? pb : (pa.account ? pa : pb);
}

function sessionQuotaFallbackKey(session: Pick<Session, 'alias' | 'network_id'>): string {
  return `${session.network_id ?? ''}\0${session.alias}`;
}

/**
 * Merges incoming `/api/status` sessions into previous state without losing `agy_quota`
 * when the Hub response is `?light=1` (which deliberately omits the `agy_quota` key).
 *
 * - If `agy_quota` key is ABSENT on an incoming session (`!('agy_quota' in next)`),
 *   any valid cached `agy_quota` from `prevSessions` is preserved.
 * - If `agy_quota` key is PRESENT on an incoming session (full projection), the incoming
 *   value is authoritative (including explicit `null` when cleared).
 */
export function mergeSessionsPreservingAgyQuota<T extends Pick<Session, 'alias' | 'node_id' | 'network_id' | 'agy_quota'>>(
  prevSessions: readonly T[],
  nextSessions: readonly T[],
): T[] {
  if (!prevSessions.length || !nextSessions.length) {
    return nextSessions.map(item => {
      if (!('agy_quota' in item)) return item;
      const sanitized = parseAgyQuotaSnapshot(item.agy_quota);
      return sanitized === item.agy_quota ? item : { ...item, agy_quota: sanitized };
    });
  }

  const prevByNodeId = new Map<string, AgyQuotaSnapshot>();
  const prevByKey = new Map<string, AgyQuotaSnapshot>();
  for (const prev of prevSessions) {
    const q = parseAgyQuotaSnapshot(prev.agy_quota);
    if (!q) continue;
    if (prev.node_id) prevByNodeId.set(prev.node_id, q);
    prevByKey.set(sessionQuotaFallbackKey(prev), q);
  }

  return nextSessions.map(next => {
    if ('agy_quota' in next) {
      const sanitized = parseAgyQuotaSnapshot(next.agy_quota);
      return sanitized === next.agy_quota ? next : { ...next, agy_quota: sanitized };
    }
    const preserved = (next.node_id ? prevByNodeId.get(next.node_id) : undefined)
      ?? prevByKey.get(sessionQuotaFallbackKey(next));
    if (!preserved) return next;
    return { ...next, agy_quota: preserved };
  });
}

/**
 * Builds a lookup index of valid `agy_quota` snapshots from `/api/nodes`.
 * Alias keys are only populated when unambiguous (single node owns that alias).
 */
export function agyQuotaIndexFromNodes(nodes: readonly Pick<HubNode, 'node_id' | 'alias' | 'agy_quota' | 'config_snapshot'>[]): AgyQuotaIndex {
  const byNodeId = new Map<string, AgyQuotaSnapshot>();
  const aliasCounts = new Map<string, number>();
  for (const node of nodes) {
    if (node.alias) aliasCounts.set(node.alias, (aliasCounts.get(node.alias) ?? 0) + 1);
  }
  const byAlias = new Map<string, AgyQuotaSnapshot>();
  for (const node of nodes) {
    const q = extractAgyQuota(node);
    if (!q) continue;
    if (node.node_id) byNodeId.set(node.node_id, q);
    if (node.alias && aliasCounts.get(node.alias) === 1) {
      byAlias.set(node.alias, q);
    }
  }
  return { byNodeId, byAlias };
}

export function resolveSessionAgyQuota(
  session: Pick<Session, 'alias' | 'node_id' | 'agy_quota'> | null | undefined,
  index?: AgyQuotaIndex | null,
): AgyQuotaSnapshot | null {
  if (!session) return null;
  const fromSession = parseAgyQuotaSnapshot(session.agy_quota);
  const fromIndex = index
    ? ((session.node_id ? index.byNodeId.get(session.node_id) : undefined) ?? index.byAlias.get(session.alias) ?? null)
    : null;
  return pickFresherAgyQuota(fromSession, fromIndex);
}

/**
 * Low-quota semantic tone:
 * - `<= 5%`: `'critical'` (red)
 * - `<= 20%`: `'warning'` (amber)
 * - `> 20%`: `'healthy'` (green)
 */
export function agyQuotaTone(remainingPct: number): AgyQuotaTone {
  const clamped = Number.isFinite(remainingPct) ? clamp(remainingPct, 0, 100) : 0;
  if (clamped <= 5) return 'critical';
  if (clamped <= 20) return 'warning';
  return 'healthy';
}

export function shouldShowAgyQuotaCard(input: {
  runtime?: string | null;
  quota?: unknown;
  agyCapable?: boolean;
}): boolean {
  if (parseAgyQuotaSnapshot(input.quota) !== null) return true;
  if (isAgyRuntime(input.runtime)) return true;
  if (input.agyCapable === true) return true;
  return false;
}

/**
 * Orders groups with `active_group` first and orders buckets within each group as `weekly` then `5h`.
 */
export function orderAgyQuotaGroups(
  groups: readonly AgyQuotaGroup[],
  activeGroup: string | null,
): AgyQuotaGroup[] {
  const bucketRank = (w: AgyQuotaWindow) => (w === 'weekly' ? 0 : 1);
  const normalized = groups.map(g => ({
    name: g.name,
    buckets: [...g.buckets].sort((a, b) => bucketRank(a.window) - bucketRank(b.window)),
  }));
  if (!activeGroup) return normalized;
  const activeIdx = normalized.findIndex(g => g.name === activeGroup);
  if (activeIdx <= 0) return normalized;
  return [
    normalized[activeIdx],
    ...normalized.slice(0, activeIdx),
    ...normalized.slice(activeIdx + 1),
  ];
}

/**
 * Splits ordered groups into the primary (active) group shown in 2-column detail
 * and secondary groups collapsed by default into a single-line summary row (#6027).
 */
export function partitionAgyQuotaGroups(
  groups: readonly AgyQuotaGroup[],
  activeGroup: string | null,
): { primary: AgyQuotaGroup | null; secondary: AgyQuotaGroup[] } {
  const ordered = orderAgyQuotaGroups(groups, activeGroup);
  return {
    primary: ordered[0] ?? null,
    secondary: ordered.slice(1),
  };
}

/** Shortens verbose vendor group names for compact single-line summary rows (#6027). */
export function shortenAgyGroupName(name: string): string {
  const trimmed = name.trim();
  const lower = trimmed.toLowerCase();
  if (lower === 'claude and gpt models') return 'Claude & GPT';
  if (lower === 'gemini models') return 'Gemini';
  return trimmed;
}

/** Returns true if any bucket in the group has been consumed (<100%) or started timing. */
export function isAgyGroupConsumed(group: AgyQuotaGroup): boolean {
  return group.buckets.some(b => b.remaining_pct < 100 || b.reset_at !== null);
}

/** Formats an inactive group into a compact single-line muted footer summary (#6027). */
export function formatAgyQuotaCollapsedGroup(
  group: AgyQuotaGroup,
  lang: AgyQuotaLang = 'zh',
): AgyQuotaCollapsedGroupSummary {
  const shortName = shortenAgyGroupName(group.name);
  const weekly = group.buckets.find(b => b.window === 'weekly');
  const fiveHour = group.buckets.find(b => b.window === '5h');
  const parts: string[] = [shortName];
  if (weekly) {
    const pct = Math.round(weekly.remaining_pct);
    parts.push(lang === 'en' ? `Wk ${pct}%` : `周 ${pct}%`);
  }
  if (fiveHour) {
    const pct = Math.round(fiveHour.remaining_pct);
    parts.push(`5h ${pct}%`);
  }
  const minPct = group.buckets.length
    ? Math.min(...group.buckets.map(b => b.remaining_pct))
    : 100;
  return {
    label: parts.join(' · '),
    tone: agyQuotaTone(minPct),
    consumed: isAgyGroupConsumed(group),
  };
}

function pad2(n: number): string {
  return n < 10 ? `0${n}` : `${n}`;
}

function formatShortLocalTime(ms: number, includeDate: boolean): string {
  const d = new Date(ms);
  const hhmm = `${pad2(d.getHours())}:${pad2(d.getMinutes())}`;
  if (!includeDate) return hhmm;
  return `${pad2(d.getMonth() + 1)}/${pad2(d.getDate())} ${hhmm}`;
}

/**
 * Formats a quota bucket's reset time cleanly.
 * When `resetAt` is `null` or invalid/epoch-0, returns clear "not started" copy and NEVER `1970`.
 */
export function formatAgyQuotaReset(
  resetAt: string | null | undefined,
  nowMs: number = Date.now(),
  lang: AgyQuotaLang = 'zh',
): AgyQuotaResetDisplay {
  const resetMs = parseValidIsoMs(resetAt);
  if (resetMs === null) {
    const label = lang === 'en' ? 'Not started' : '未开始计时';
    return { started: false, isDue: false, shortText: label, text: label };
  }

  const diffMs = resetMs - nowMs;
  if (diffMs <= 60_000) {
    const label = lang === 'en' ? 'Resetting soon' : '即将重置';
    return { started: true, isDue: true, shortText: label, text: label };
  }

  const totalMinutes = Math.ceil(diffMs / 60_000);
  const days = Math.floor(totalMinutes / (24 * 60));
  const hours = Math.floor((totalMinutes % (24 * 60)) / 60);
  const minutes = totalMinutes % 60;

  let shortText: string;
  if (days >= 1) {
    shortText = lang === 'en'
      ? (hours > 0 ? `in ${days}d ${hours}h` : `in ${days}d`)
      : (hours > 0 ? `${days} 天 ${hours} 小时后` : `${days} 天后`);
  } else if (hours >= 1) {
    shortText = lang === 'en'
      ? (minutes > 0 ? `in ${hours}h ${minutes}m` : `in ${hours}h`)
      : (minutes > 0 ? `${hours} 小时 ${minutes} 分后` : `${hours} 小时后`);
  } else {
    shortText = lang === 'en' ? `in ${totalMinutes}m` : `${totalMinutes} 分钟后`;
  }

  const nowDate = new Date(nowMs);
  const resetDate = new Date(resetMs);
  const sameDay = nowDate.getFullYear() === resetDate.getFullYear()
    && nowDate.getMonth() === resetDate.getMonth()
    && nowDate.getDate() === resetDate.getDate();
  const clock = formatShortLocalTime(resetMs, !sameDay);
  const text = `${shortText} · ${clock}`;
  return { started: true, isDue: false, shortText, text };
}

/**
 * Formats a compact, year-free reset clock for minimalist 2-column metric cards (#6027):
 * - Same day: `08:58 重置` / `Resets 08:58`
 * - Different day: `12/13 05:58 重置` / `Resets 12/13 05:58` (strictly no `YYYY/` year prefix)
 * - Unstarted / null / 1970: `未开始计时` / `Not started`
 */
export function formatAgyQuotaCompactReset(
  resetAt: string | null | undefined,
  nowMs: number = Date.now(),
  lang: AgyQuotaLang = 'zh',
): AgyQuotaCompactResetDisplay {
  const resetMs = parseValidIsoMs(resetAt);
  if (resetMs === null) {
    return { started: false, isDue: false, text: lang === 'en' ? 'Not started' : '未开始计时' };
  }
  const diffMs = resetMs - nowMs;
  if (diffMs <= 60_000) {
    return { started: true, isDue: true, text: lang === 'en' ? 'Resetting soon' : '即将重置' };
  }
  const nowDate = new Date(nowMs);
  const resetDate = new Date(resetMs);
  const sameDay = nowDate.getFullYear() === resetDate.getFullYear()
    && nowDate.getMonth() === resetDate.getMonth()
    && nowDate.getDate() === resetDate.getDate();
  const clock = formatShortLocalTime(resetMs, !sameDay);
  return {
    started: true,
    isDue: false,
    text: lang === 'en' ? `Resets ${clock}` : `${clock} 重置`,
  };
}

export function formatAgyQuotaObservedAge(
  observedAt: string | null | undefined,
  nowMs: number = Date.now(),
  lang: AgyQuotaLang = 'zh',
  opts?: { compact?: boolean },
): string {
  const ms = parseValidIsoMs(observedAt);
  if (ms === null) return '';
  const diffSec = Math.max(0, Math.floor((nowMs - ms) / 1000));
  const compact = opts?.compact === true;
  if (diffSec < 60) {
    if (compact) return lang === 'en' ? 'Just now' : '刚刚';
    return lang === 'en' ? 'Updated just now' : '刚刚更新';
  }
  const diffMin = Math.floor(diffSec / 60);
  if (diffMin < 60) {
    if (compact) return lang === 'en' ? `${diffMin}m ago` : `${diffMin} 分钟前`;
    return lang === 'en' ? `Updated ${diffMin}m ago` : `${diffMin} 分钟前更新`;
  }
  const diffHours = Math.floor(diffMin / 60);
  if (diffHours < 24) {
    if (compact) return lang === 'en' ? `${diffHours}h ago` : `${diffHours} 小时前`;
    return lang === 'en' ? `Updated ${diffHours}h ago` : `${diffHours} 小时前更新`;
  }
  const diffDays = Math.floor(diffHours / 24);
  if (compact) return lang === 'en' ? `${diffDays}d ago` : `${diffDays} 天前`;
  return lang === 'en' ? `Updated ${diffDays}d ago` : `${diffDays} 天前更新`;
}

/**
 * Formats the compact weekly quota badge for Chat header and Agents list rows.
 * ONLY returns a badge when `status === 'ok'` and `weekly_remaining_pct !== null`.
 * Never shows fake percentages for `needs_login` / `unavailable` / missing snapshots.
 */
export function formatAgyQuotaBadge(
  snapshot: AgyQuotaSnapshot | null | undefined,
  opts?: { compact?: boolean; lang?: AgyQuotaLang; nowMs?: number; showModelInfo?: boolean },
): AgyQuotaBadgeModel | null {
  const parsed = parseAgyQuotaSnapshot(snapshot);
  if (!parsed || parsed.status !== 'ok' || parsed.weekly_remaining_pct === null) return null;

  const lang: AgyQuotaLang = opts?.lang === 'en' ? 'en' : 'zh';
  const nowMs = opts?.nowMs ?? Date.now();
  const weeklyPct = Math.round(parsed.weekly_remaining_pct);
  const tone = agyQuotaTone(weeklyPct);
  const text = opts?.compact
    ? (lang === 'en' ? `Wk ${weeklyPct}%` : `周余 ${weeklyPct}%`)
    : (lang === 'en' ? `Weekly ${weeklyPct}%` : `周余 ${weeklyPct}%`);

  const weeklyReset = formatAgyQuotaReset(parsed.weekly_reset_at, nowMs, lang);
  const parts: string[] = [];
  if (lang === 'en') {
    parts.push(`Antigravity quota`);
    parts.push(`Weekly ${weeklyPct}% (${weeklyReset.started ? `resets ${weeklyReset.text}` : weeklyReset.text})`);
    if (parsed.five_hour_remaining_pct !== null) {
      const fivePct = Math.round(parsed.five_hour_remaining_pct);
      const fiveReset = formatAgyQuotaReset(parsed.five_hour_reset_at, nowMs, lang);
      parts.push(`5h ${fivePct}% (${fiveReset.started ? `resets ${fiveReset.text}` : fiveReset.text})`);
    }
    if (opts?.showModelInfo !== false && parsed.active_group) parts.push(`Active: ${parsed.active_group}`);
  } else {
    parts.push(`Antigravity 额度`);
    parts.push(`周余 ${weeklyPct}%（${weeklyReset.started ? `${weeklyReset.text} 重置` : weeklyReset.text}）`);
    if (parsed.five_hour_remaining_pct !== null) {
      const fivePct = Math.round(parsed.five_hour_remaining_pct);
      const fiveReset = formatAgyQuotaReset(parsed.five_hour_reset_at, nowMs, lang);
      parts.push(`5 小时余 ${fivePct}%（${fiveReset.started ? `${fiveReset.text} 重置` : fiveReset.text}）`);
    }
    if (opts?.showModelInfo !== false && parsed.active_group) parts.push(`当前组：${parsed.active_group}`);
  }

  return {
    pct: weeklyPct,
    tone,
    text,
    tooltip: parts.join(' · '),
  };
}

/**
 * Formats the first-screen summary pill for NodeDetailScreen's top meta bar (#6027),
 * e.g. `周余 61% · 5h 94%` / `Wk 61% · 5h 94%`. Returns `null` when unavailable/non-ok.
 */
export function formatAgyQuotaHeaderSummary(
  snapshot: AgyQuotaSnapshot | null | undefined,
  opts?: { lang?: AgyQuotaLang; nowMs?: number; showModelInfo?: boolean },
): AgyQuotaBadgeModel | null {
  const base = formatAgyQuotaBadge(snapshot, { ...opts, compact: true });
  const parsed = parseAgyQuotaSnapshot(snapshot);
  if (!base || !parsed || parsed.status !== 'ok' || parsed.weekly_remaining_pct === null) return null;

  const lang: AgyQuotaLang = opts?.lang === 'en' ? 'en' : 'zh';
  const weeklyPct = Math.round(parsed.weekly_remaining_pct);
  const fivePct = parsed.five_hour_remaining_pct !== null ? Math.round(parsed.five_hour_remaining_pct) : null;
  const worstPct = fivePct !== null ? Math.min(weeklyPct, fivePct) : weeklyPct;
  const weeklyText = lang === 'en' ? `Wk ${weeklyPct}%` : `周余 ${weeklyPct}%`;
  const text = fivePct !== null ? `${weeklyText} · 5h ${fivePct}%` : weeklyText;

  return {
    pct: weeklyPct,
    tone: agyQuotaTone(worstPct),
    text,
    tooltip: base.tooltip,
  };
}
