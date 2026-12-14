/**
 * Pure model & defensive parser for Codex 5h / weekly quota (#5937 / #6162).
 *
 * Wire contract matches Hub `sleep2agi/agent-network#4220` (`codex-quota-sanitize.ts`)
 * and designer spec `#88199` (5 DoD rules).
 *
 * Pure TypeScript only — ZERO `react-native` imports so unit tests run directly under Bun.
 */
import type {
  CodexQuotaCredits,
  CodexQuotaSnapshot,
  CodexQuotaWindow,
  HubNode,
  Session,
} from './api';
import { isCodexRuntime } from './codex-login-api';
import { parseValidIsoMs } from './agy-quota-model';

export type {
  CodexQuotaCredits,
  CodexQuotaSnapshot,
  CodexQuotaWindow,
};

export type CodexQuotaLang = 'zh' | 'en';
export type CodexQuotaWindowKind = '5h' | 'weekly';

/** Protocol window durations per openai/codex account.rs RateLimitWindow. */
export const CODEX_FIVE_HOUR_MINUTES = 300;
export const CODEX_WEEKLY_MINUTES = 10080;

/** Width threshold for compacting desktop header pill to single window before hiding at DESKTOP_HEADER_TELEMETRY_MIN_WIDTH. */
export const DESKTOP_CODEX_QUOTA_FULL_MIN_WIDTH = 740;
export const DESKTOP_CODEX_QUOTA_COMPACT_MIN_WIDTH = 620;

export type CodexHeaderPillMode = 'full' | 'compact' | 'hidden';

export interface ParsedCodexQuotaWindow {
  kind: CodexQuotaWindowKind;
  used_pct: number;
  remaining_pct: number;
  /** Integer display percentage (0..100). Real 0% is preserved with `exhausted = true`. */
  display_pct: number;
  exhausted: boolean;
  window_minutes: number;
  resets_at: string | null;
}

export interface ParsedCodexQuotaCredits {
  unlimited: boolean;
  balance: string | null;
}

export interface ParsedCodexQuota {
  status: 'ok';
  observed_at: string | null;
  plan_label: string | null;
  fiveHour: ParsedCodexQuotaWindow | null;
  weekly: ParsedCodexQuotaWindow | null;
  credits: ParsedCodexQuotaCredits | null;
  /** Explicit server-reported exhausted signal (`balance_exhausted === true`). */
  balance_exhausted?: boolean;
}

/**
 * Format a Codex remaining percentage without misclassifying positive sub-1% values (`0.4%`) as `0%` exhausted.
 * - `<= 0` → `0%`
 * - `0 < r < 1` → `<1%`
 * - `>= 1` → `${Math.round(r)}%`
 */
export function formatCodexRemainingPct(window: Pick<ParsedCodexQuotaWindow, 'remaining_pct' | 'display_pct'>): string {
  if (window.remaining_pct > 0 && window.remaining_pct < 1) return '<1%';
  return `${window.display_pct}%`;
}

export interface CodexQuotaViewModel {
  observed_at: string | null;
  plan_label: string | null;
  fiveHour: ParsedCodexQuotaWindow | null;
  weekly: ParsedCodexQuotaWindow | null;
  credits: ParsedCodexQuotaCredits | null;
  /** True when at least one window has reached/passed resets_at while observed_at predates it. */
  needsRefresh: boolean;
  /** Stable key identifying due reset timestamps so UI fires read-only refresh once per expiry. */
  dueKey: string | null;
  /** Summary text for ChatInfoPanel collapsed header (`5h 72% · 周 41%`). */
  panelSummary: string;
  /** Summary text for desktop header capsule (`剩余 5h 72% · 周 41%` / compact `剩余 5h 72%`). */
  headerFullText: string;
  headerCompactText: string;
  /** Screen reader summary (window, remaining, reset time; never per-minute live interrupted). */
  a11ySummary: string;
}

const CONTROL_CHARS_RE = /[\x00-\x1f\x7f]/g;
const NUMERIC_BALANCE_RE = /^\d+(?:\.\d{1,4})?$/;
const PLAN_LABELS: Record<string, string> = {
  plus: 'Plus',
  pro: 'Pro',
  team: 'Team',
  enterprise: 'Enterprise',
  business: 'Business',
  edu: 'Edu',
  free: 'Free',
  go: 'Go',
};
const EN_MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'] as const;

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

function isValidPct(v: unknown): v is number {
  return typeof v === 'number' && Number.isFinite(v) && v >= 0 && v <= 100;
}

function sanitizeIso(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  return parseValidIsoMs(trimmed) !== null ? trimmed : null;
}

function resolveWindowPctPair(
  rawUsed: unknown,
  rawRemaining: unknown,
): { used_pct: number; remaining_pct: number } | null {
  const hasUsed = rawUsed !== undefined && rawUsed !== null;
  const hasRemaining = rawRemaining !== undefined && rawRemaining !== null;
  if (!hasUsed && !hasRemaining) return null;
  if (hasUsed && !isValidPct(rawUsed)) return null;
  if (hasRemaining && !isValidPct(rawRemaining)) return null;

  if (hasUsed && hasRemaining) {
    const used = rawUsed as number;
    const rem = rawRemaining as number;
    // Guard against inverted or corrupted payloads where used_pct + remaining_pct != 100.
    if (Math.abs((100 - used) - rem) > 1.5) return null;
    return { used_pct: used, remaining_pct: rem };
  }
  if (hasUsed) {
    const used = rawUsed as number;
    const rem = Math.round((100 - used) * 100) / 100;
    return { used_pct: used, remaining_pct: rem };
  }
  const rem = rawRemaining as number;
  const used = Math.round((100 - rem) * 100) / 100;
  return { used_pct: used, remaining_pct: rem };
}

function classifyWindowMinutes(rawMinutes: unknown): CodexQuotaWindowKind | null {
  if (typeof rawMinutes !== 'number' || !Number.isFinite(rawMinutes) || !Number.isInteger(rawMinutes)) {
    return null;
  }
  if (rawMinutes === CODEX_FIVE_HOUR_MINUTES) return '5h';
  if (rawMinutes === CODEX_WEEKLY_MINUTES) return 'weekly';
  return null;
}

function parseWindowSlot(raw: unknown): {
  kind: CodexQuotaWindowKind | null;
  window: ParsedCodexQuotaWindow | null;
  corrupted: boolean;
} {
  if (raw === undefined || raw === null) {
    return { kind: null, window: null, corrupted: false };
  }
  if (!isRecord(raw)) {
    return { kind: null, window: null, corrupted: true };
  }
  const kind = classifyWindowMinutes(raw.window_minutes);
  if (!kind) {
    return { kind: null, window: null, corrupted: true };
  }
  const pct = resolveWindowPctPair(raw.used_pct, raw.remaining_pct);
  if (!pct) {
    return { kind, window: null, corrupted: true };
  }
  const displayPct = Math.round(pct.remaining_pct);
  return {
    kind,
    corrupted: false,
    window: {
      kind,
      used_pct: pct.used_pct,
      remaining_pct: pct.remaining_pct,
      display_pct: displayPct,
      // Strictly raw <= 0 is exhausted; positive sub-1% (e.g. 0.4%) MUST NOT be rounded into exhausted 0%.
      exhausted: pct.remaining_pct <= 0,
      window_minutes: raw.window_minutes as number,
      resets_at: sanitizeIso(raw.resets_at),
    },
  };
}

/** Allowlist real Codex plan_type tokens (`Plus`, `Pro`, `Team`, etc.); reject secrets/garbage. */
export function formatCodexPlanLabel(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const cleaned = raw.replace(CONTROL_CHARS_RE, '').trim().toLowerCase();
  if (!cleaned || cleaned.length > 24) return null;
  return PLAN_LABELS[cleaned] ?? null;
}

/** Parse optional Credits snapshot without inventing currency or merging into percentage. */
export function parseCodexCredits(raw: unknown): ParsedCodexQuotaCredits | null {
  if (!isRecord(raw)) return null;
  if (raw.unlimited === true) {
    return { unlimited: true, balance: null };
  }
  if (raw.has_credits !== true) return null;
  let balanceStr: string | null = null;
  if (typeof raw.balance === 'string') {
    const cleaned = raw.balance.replace(CONTROL_CHARS_RE, '').trim();
    if (NUMERIC_BALANCE_RE.test(cleaned)) {
      const n = Number(cleaned);
      if (Number.isFinite(n) && n >= 0) {
        balanceStr = Number.isInteger(n) ? String(n) : String(Number(n.toFixed(2)));
      }
    }
  } else if (typeof raw.balance === 'number' && Number.isFinite(raw.balance) && raw.balance >= 0) {
    balanceStr = Number.isInteger(raw.balance) ? String(raw.balance) : String(Number(raw.balance.toFixed(2)));
  }
  if (!balanceStr) return null;
  return { unlimited: false, balance: balanceStr };
}

/**
 * Strictly parse & validate a `codex_quota` snapshot from Hub.
 *
 * - Rejects non-`'ok'` statuses (including `needs_login`, `unavailable`, `api_key`, etc.).
 * - Classifies `primary` / `secondary` strictly by `window_minutes` (300 = 5h, 10080 = weekly),
 *   never guessing from slot index alone.
 * - Discards corrupted/out-of-range/inverted windows individually; if one window is valid, keeps it.
 * - Rejects duplicate-kind payloads (e.g. both primary and secondary claiming 300m).
 * - Returns `null` when zero valid windows remain (never fabricates `0%`).
 */
export function parseCodexQuotaSnapshot(raw: unknown): ParsedCodexQuota | null {
  if (!isRecord(raw)) return null;
  if (raw.status !== 'ok') return null;

  const observed_at = sanitizeIso(raw.observed_at);
  const p = parseWindowSlot(raw.primary);
  const s = parseWindowSlot(raw.secondary);

  let fiveHour: ParsedCodexQuotaWindow | null = null;
  let weekly: ParsedCodexQuotaWindow | null = null;
  let fiveHourTainted = false;
  let weeklyTainted = false;

  // Duplicate window kind across primary & secondary indicates mixed/corrupted payload.
  if (p.kind && s.kind && p.kind === s.kind) {
    if (p.kind === '5h') fiveHourTainted = true;
    else weeklyTainted = true;
  } else {
    for (const slot of [p, s]) {
      if (slot.kind === '5h') {
        if (slot.corrupted) fiveHourTainted = true;
        else if (slot.window) fiveHour = slot.window;
      } else if (slot.kind === 'weekly') {
        if (slot.corrupted) weeklyTainted = true;
        else if (slot.window) weekly = slot.window;
      }
    }
  }

  // Fallback to semantic top-level summary fields ONLY when the slot for that window was omitted (not tainted/corrupted).
  const hasExplicitSlots = raw.primary !== undefined || raw.secondary !== undefined;
  const unnamedCorruption = (p.corrupted && !p.kind) || (s.corrupted && !s.kind);

  if (!fiveHour && !fiveHourTainted && !(hasExplicitSlots && unnamedCorruption && !weekly)) {
    const pct5 = resolveWindowPctPair(raw.five_hour_used_pct, raw.five_hour_remaining_pct);
    if (pct5) {
      const displayPct = Math.round(pct5.remaining_pct);
      fiveHour = {
        kind: '5h',
        used_pct: pct5.used_pct,
        remaining_pct: pct5.remaining_pct,
        display_pct: displayPct,
        exhausted: pct5.remaining_pct <= 0,
        window_minutes: CODEX_FIVE_HOUR_MINUTES,
        resets_at: sanitizeIso(raw.five_hour_reset_at),
      };
    }
  }
  if (!weekly && !weeklyTainted && !(hasExplicitSlots && unnamedCorruption && !fiveHour)) {
    const pctW = resolveWindowPctPair(raw.weekly_used_pct, raw.weekly_remaining_pct);
    if (pctW) {
      const displayPct = Math.round(pctW.remaining_pct);
      weekly = {
        kind: 'weekly',
        used_pct: pctW.used_pct,
        remaining_pct: pctW.remaining_pct,
        display_pct: displayPct,
        exhausted: pctW.remaining_pct <= 0,
        window_minutes: CODEX_WEEKLY_MINUTES,
        resets_at: sanitizeIso(raw.weekly_reset_at),
      };
    }
  }

  if (!fiveHour && !weekly) return null;

  return {
    status: 'ok',
    observed_at,
    plan_label: formatCodexPlanLabel(raw.plan_type),
    fiveHour,
    weekly,
    credits: parseCodexCredits(raw.credits),
    balance_exhausted: raw.balance_exhausted === true,
  };
}

/** Pick the fresher valid CodexQuotaSnapshot between two parsed snapshots by `observed_at`. */
export function pickFresherCodexQuota(
  a: ParsedCodexQuota | null | undefined,
  b: ParsedCodexQuota | null | undefined,
): ParsedCodexQuota | null {
  if (!a) return b ?? null;
  if (!b) return a;
  const ta = parseValidIsoMs(a.observed_at) ?? 0;
  const tb = parseValidIsoMs(b.observed_at) ?? 0;
  return tb > ta ? b : a;
}

type CodexQuotaNodeLike = Pick<
  HubNode,
  'runtime' | 'codex_login_state' | 'codex_quota' | 'config_snapshot'
>;
type CodexQuotaSessionLike = Pick<
  Session,
  'runtime' | 'codex_login_state' | 'codex_quota'
> & {
  config_snapshot?: Record<string, unknown> | null;
};
type CodexQuotaConfigLike = {
  runtime?: string | null;
  codex_login_state?: string | null;
  codex_quota?: CodexQuotaSnapshot | null;
};

/**
 * Extract & validate `codex_quota` across `/api/nodes`, `/api/status`, and `/api/nodes/:id/config`.
 *
 * Strictly returns `null` for non-Codex runtimes, legacy nodes, `needs_login` / `expired` login states,
 * API-key nodes (which emit no subscription quota), or corrupted payloads.
 */
export function extractCodexQuota(
  node?: CodexQuotaNodeLike | null,
  session?: CodexQuotaSessionLike | null,
  configRead?: CodexQuotaConfigLike | null,
): ParsedCodexQuota | null {
  const runtime = configRead?.runtime ?? node?.runtime ?? session?.runtime ?? null;
  if (runtime && !isCodexRuntime(runtime)) return null;

  const sessionSnap = isRecord(session?.config_snapshot) ? session.config_snapshot : null;
  const loginState = configRead?.codex_login_state
    ?? node?.codex_login_state
    ?? session?.codex_login_state
    ?? node?.config_snapshot?.codex_login_state
    ?? (typeof sessionSnap?.codex_login_state === 'string' ? sessionSnap.codex_login_state : null)
    ?? null;
  if (loginState === 'needs_login' || loginState === 'expired') return null;

  const candidates = [
    configRead?.codex_quota,
    node?.codex_quota,
    node?.config_snapshot?.codex_quota,
    session?.codex_quota,
    sessionSnap?.codex_quota,
  ];
  let best: ParsedCodexQuota | null = null;
  for (const raw of candidates) {
    const parsed = parseCodexQuotaSnapshot(raw);
    if (parsed) best = pickFresherCodexQuota(best, parsed);
  }
  return best;
}

/** True when a window's `resets_at` has passed while `observed_at` predates it (reading is stale). */
export function isCodexWindowExpired(
  window: ParsedCodexQuotaWindow | null,
  observedAt: string | null,
  nowMs: number,
): boolean {
  if (!window?.resets_at) return false;
  const resetMs = parseValidIsoMs(window.resets_at);
  if (resetMs === null) return false;
  if (nowMs < resetMs) return false;
  const obsMs = parseValidIsoMs(observedAt);
  return obsMs === null || obsMs < resetMs;
}

/** Format 5h reset countdown (`2 小时 14 分后重置` / `Resets in 2h 14m`). Returns `null` if absent or due. */
export function formatCodexFiveHourReset(
  resetsAt: string | null,
  nowMs: number,
  lang: CodexQuotaLang = 'zh',
): string | null {
  const resetMs = parseValidIsoMs(resetsAt);
  if (resetMs === null) return null;
  const diffMs = resetMs - nowMs;
  if (diffMs <= 0) return null;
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

/** Format weekly reset in device local time (`12 月 16 日 09:30 重置` / `Resets Dec 16, 09:30`). Returns `null` if absent or due. */
export function formatCodexWeeklyReset(
  resetsAt: string | null,
  nowMs: number,
  lang: CodexQuotaLang = 'zh',
): string | null {
  const resetMs = parseValidIsoMs(resetsAt);
  if (resetMs === null || resetMs <= nowMs) return null;
  const d = new Date(resetMs);
  const month = d.getMonth() + 1;
  const day = d.getDate();
  const hh = String(d.getHours()).padStart(2, '0');
  const mm = String(d.getMinutes()).padStart(2, '0');
  const time = `${hh}:${mm}`;
  if (lang === 'en') {
    const monthName = EN_MONTHS[d.getMonth()] ?? String(month);
    return `Resets ${monthName} ${day}, ${time}`;
  }
  return `${month} 月 ${day} 日 ${time} 重置`;
}

/** Format Credits display value (`余额 12.5` / `不限`, or `null` when absent). */
export function formatCodexCreditsValue(
  credits: ParsedCodexQuotaCredits | null,
  lang: CodexQuotaLang = 'zh',
): string | null {
  if (!credits) return null;
  if (credits.unlimited) return lang === 'en' ? 'Unlimited' : '不限';
  if (!credits.balance) return null;
  return lang === 'en' ? `Balance ${credits.balance}` : `余额 ${credits.balance}`;
}

/**
 * Build the read-only presentation model shared by `CodexQuotaCard` and `CodexQuotaBadge`.
 *
 * - Withdraws any window whose `resets_at <= nowMs` (never fake-fills to 100%) and signals `needsRefresh`.
 * - Returns `null` if zero non-expired windows remain (caller still receives `dueKey` via `inspectCodexQuotaDue`).
 */
export function inspectCodexQuotaDue(
  parsed: ParsedCodexQuota | null | undefined,
  nowMs: number,
): { needsRefresh: boolean; dueKey: string | null } {
  if (!parsed) return { needsRefresh: false, dueKey: null };
  const dueParts: string[] = [];
  if (isCodexWindowExpired(parsed.fiveHour, parsed.observed_at, nowMs) && parsed.fiveHour?.resets_at) {
    dueParts.push(`5h:${parsed.fiveHour.resets_at}`);
  }
  if (isCodexWindowExpired(parsed.weekly, parsed.observed_at, nowMs) && parsed.weekly?.resets_at) {
    dueParts.push(`w:${parsed.weekly.resets_at}`);
  }
  return {
    needsRefresh: dueParts.length > 0,
    dueKey: dueParts.length > 0 ? dueParts.join('|') : null,
  };
}

export function buildCodexQuotaViewModel(
  parsed: ParsedCodexQuota | null | undefined,
  nowMs: number,
  lang: CodexQuotaLang = 'zh',
): CodexQuotaViewModel | null {
  if (!parsed) return null;
  const fiveHourDue = isCodexWindowExpired(parsed.fiveHour, parsed.observed_at, nowMs);
  const weeklyDue = isCodexWindowExpired(parsed.weekly, parsed.observed_at, nowMs);
  const fiveHour = fiveHourDue ? null : parsed.fiveHour;
  const weekly = weeklyDue ? null : parsed.weekly;
  if (!fiveHour && !weekly) return null;

  const due = inspectCodexQuotaDue(parsed, nowMs);
  const short5 = fiveHour ? `5h ${formatCodexRemainingPct(fiveHour)}` : null;
  const shortW = weekly ? `${lang === 'en' ? 'Wk' : '周'} ${formatCodexRemainingPct(weekly)}` : null;
  const parts = [short5, shortW].filter(Boolean) as string[];
  const panelSummary = parts.join(' · ');

  const prefix = lang === 'en' ? 'Left' : '剩余';
  const headerFullText = `${prefix} ${panelSummary}`;
  // Narrow desktop prefers 5h; falls back to weekly if only weekly is valid.
  const compactPart = short5 ?? shortW ?? '';
  const headerCompactText = `${prefix} ${compactPart}`;

  const a11ySegments: string[] = [];
  if (fiveHour) {
    const reset5 = formatCodexFiveHourReset(fiveHour.resets_at, nowMs, lang);
    const pctStr = formatCodexRemainingPct(fiveHour);
    const pctPart = lang === 'en'
      ? `5-hour quota ${pctStr} left${fiveHour.exhausted ? ', exhausted' : ''}`
      : `5 小时额度剩余 ${pctStr}${fiveHour.exhausted ? '，已用尽' : ''}`;
    a11ySegments.push(reset5 ? `${pctPart}，${reset5}` : pctPart);
  }
  if (weekly) {
    const resetW = formatCodexWeeklyReset(weekly.resets_at, nowMs, lang);
    const pctStr = formatCodexRemainingPct(weekly);
    const pctPart = lang === 'en'
      ? `Weekly quota ${pctStr} left${weekly.exhausted ? ', exhausted' : ''}`
      : `周额度剩余 ${pctStr}${weekly.exhausted ? '，已用尽' : ''}`;
    a11ySegments.push(resetW ? `${pctPart}，${resetW}` : pctPart);
  }

  return {
    observed_at: parsed.observed_at,
    plan_label: parsed.plan_label,
    fiveHour,
    weekly,
    credits: parsed.credits,
    needsRefresh: due.needsRefresh,
    dueKey: due.dueKey,
    panelSummary,
    headerFullText,
    headerCompactText,
    a11ySummary: a11ySegments.join(lang === 'en' ? '; ' : '；'),
  };
}

/** Resolve desktop header capsule display tier (`full` / `compact` / `hidden`). Phone is ALWAYS `hidden`. */
export function resolveCodexHeaderPillMode(input: {
  desktop: boolean;
  windowChrome?: unknown;
  paneWidth: number;
  windowWidth: number;
}): CodexHeaderPillMode {
  if (!input.desktop || input.windowChrome) return 'hidden';
  const effectiveWidth = input.paneWidth > 0 ? input.paneWidth : input.windowWidth;
  if (effectiveWidth >= DESKTOP_CODEX_QUOTA_FULL_MIN_WIDTH) return 'full';
  if (effectiveWidth >= DESKTOP_CODEX_QUOTA_COMPACT_MIN_WIDTH) return 'compact';
  return 'hidden';
}

// ── WCAG 2.1 contrast helper (DoD #5 fallback to colors.text when < threshold) ──

function parseColorRgba(color: string): [number, number, number, number] | null {
  const s = color.trim();
  if (s.startsWith('#')) {
    const hex = s.slice(1);
    if (hex.length === 3) {
      return [
        parseInt(hex[0] + hex[0], 16),
        parseInt(hex[1] + hex[1], 16),
        parseInt(hex[2] + hex[2], 16),
        1,
      ];
    }
    if (hex.length === 6 || hex.length === 8) {
      return [
        parseInt(hex.slice(0, 2), 16),
        parseInt(hex.slice(2, 4), 16),
        parseInt(hex.slice(4, 6), 16),
        hex.length === 8 ? parseInt(hex.slice(6, 8), 16) / 255 : 1,
      ];
    }
    return null;
  }
  const m = s.match(/^rgba?\(\s*([\d.]+)\s*,\s*([\d.]+)\s*,\s*([\d.]+)(?:\s*,\s*([\d.]+))?\s*\)$/i);
  if (!m) return null;
  return [Number(m[1]), Number(m[2]), Number(m[3]), m[4] !== undefined ? Number(m[4]) : 1];
}

function relativeLuminance(r: number, g: number, b: number): number {
  const [rl, gl, bl] = [r, g, b].map(v => {
    const c = Math.max(0, Math.min(255, v)) / 255;
    return c <= 0.03928 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
  });
  return 0.2126 * rl + 0.7152 * gl + 0.0722 * bl;
}

export function wcagContrastRatio(foreground: string, background: string): number {
  const bg = parseColorRgba(background);
  const fg = parseColorRgba(foreground);
  if (!fg || !bg) return 21;
  const a = Math.max(0, Math.min(1, fg[3]));
  const r = fg[0] * a + bg[0] * (1 - a);
  const g = fg[1] * a + bg[1] * (1 - a);
  const b = fg[2] * a + bg[2] * (1 - a);
  const l1 = relativeLuminance(r, g, b);
  const l2 = relativeLuminance(bg[0], bg[1], bg[2]);
  return (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05);
}

/** Return `preferred` if its WCAG contrast against `background` meets `minRatio`; otherwise fall back to `fallback`. */
export function pickAccessibleColor(
  preferred: string,
  background: string,
  minRatio: number,
  fallback: string,
): string {
  return wcagContrastRatio(preferred, background) >= minRatio ? preferred : fallback;
}
