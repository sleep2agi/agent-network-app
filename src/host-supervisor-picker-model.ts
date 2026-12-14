// #6160 — Pure display, disambiguation, availability, filtering, and WCAG contrast
// model for HostSupervisorPickerScreen ("选服务器").
//
// Zero React Native imports so unit tests run directly under Node/Bun.
// Reuses existing `runtime-readiness.ts`, `daemon-secret-keys.ts`, and
// `daemon-capability.ts` without changing any server/wizard creation criteria.

import type { HostSupervisorDaemon } from './api';
import { describeDaemonCapability, type DaemonCapabilityView } from './daemon-capability';
import { describeAllowedSecretKeys, type AllowedSecretKeysView } from './daemon-secret-keys';
import { hasReadiness, readinessChips } from './runtime-readiness';
import { resolveRuntimeBrand, runtimeBrandMeta, type RuntimeBrand } from './runtime-brand';
import { daemonWindowsRuntimeBoundaries } from './windows-runtime-boundaries';

export const HOST_PICKER_SEARCH_THRESHOLD = 5;
export const HOST_PICKER_DEFAULT_MAX_NAME_CHARS = 34;

export type HostPickerStatusKind =
  | 'online'
  | 'unknown_capability'
  | 'offline'
  | 'no_permission'
  | 'blocked';

export type HostPickerDotTone = 'running' | 'blocked' | 'failed' | 'rest';

export interface HostPickerRowModel {
  id: string;
  /** Original untouched HostSupervisorDaemon object (always passed verbatim to onPicked). */
  daemon: HostSupervisorDaemon;
  /** Display name with single leading `daemon-` stripped + disambiguation + middle truncation. */
  displayName: string;
  /** Untruncated display name (for search matching & screen readers). */
  fullDisplayName: string;
  /** True when user can enter the create-node wizard for this server. */
  enterable: boolean;
  /** True when row should act as an interactive pressable entry (requires onPicked && enterable). */
  interactive: boolean;
  statusKind: HostPickerStatusKind;
  dotTone: HostPickerDotTone;
  /** Primary subtitle text (prioritizes status/reason; omits missing specs & noise). */
  subtitle: string;
  /** Optional low-priority secondary note ("已授权 N 项密钥") — omitted when space is tight or none/unknown. */
  secretNote: string | null;
  /** Preserved 3-state model from daemon-secret-keys.ts. */
  secretKeysView: AllowedSecretKeysView;
  /** Preserved 3-state model from daemon-capability.ts. */
  capabilityView: DaemonCapabilityView;
  /** Searchable only when an enterable host reports real readiness. */
  readyRuntimeIds: string[];
  readyBrands: RuntimeBrand[];
  hardware: string;
  healthLabel: string;
  /** Optional expandable diagnostic detail for blocked/non-enterable rows. */
  diagnosticDetail: string | null;
  /** Complete screen-reader announcement (name + status/reason + action). */
  accessibilityLabel: string;
}

export interface HostPickerBuildOptions {
  /** Whether the host screen supplied an `onPicked` callback (false = static browse-only rows). */
  hasOnPicked: boolean;
  /** Max visible characters before middle-truncating long names (preserves tail segment). */
  maxNameChars?: number;
}

export interface HostPickerRestorableState {
  query: string;
  readyBrand?: RuntimeBrand | null;
  scrollOffset: number;
  focusedDaemonId: string | null;
}

const ALERT_STATUS_LABEL: Record<string, string> = {
  green: '在线',
  yellow: '有告警',
  red: '异常',
  gray: '未上报',
};

const PERMISSION_REASON_RE = /permission|forbidden|unauthorized|not_allowed|role_denied|admin_only|owner_only|no_create_permission|denied/i;
const VERSION_REASON_RE = /version|upgrade|outdated|unsupported_version|too_old|preview\./i;

/** Strip system-generated `daemon-` prefix at most once for display only. */
export function stripLeadingDaemonPrefix(raw: string | null | undefined): string {
  if (typeof raw !== 'string') return '';
  const trimmed = raw.trim();
  if (!trimmed) return '';
  if (trimmed.startsWith('daemon-')) {
    const rest = trimmed.slice('daemon-'.length).trim();
    if (rest) return rest;
  }
  return trimmed;
}

/** Short identifier fallback when both alias and hostname are empty. */
export function shortDaemonId(id: string | null | undefined, len = 8): string {
  const clean = typeof id === 'string' ? id.trim() : '';
  if (!clean) return 'server';
  const chars = Array.from(clean);
  if (chars.length <= len) return clean;
  return chars.slice(-len).join('');
}

/**
 * Middle-truncate long strings while preserving the identifiable tail segment
 * (e.g. `-prod-02`, hostname suffix, or short ID disambiguator).
 */
export function middleTruncate(text: string, maxChars = HOST_PICKER_DEFAULT_MAX_NAME_CHARS): string {
  const chars = Array.from(text);
  if (maxChars < 6 || chars.length <= maxChars) return text;
  const tailLen = Math.max(6, Math.min(12, Math.floor((maxChars - 1) * 0.42)));
  const headLen = Math.max(2, maxChars - 1 - tailLen);
  return `${chars.slice(0, headLen).join('').trimEnd()}…${chars.slice(chars.length - tailLen).join('').trimStart()}`;
}

function formatMemGb(memGb: number): string {
  if (!Number.isFinite(memGb)) return '';
  const rounded = Math.round(memGb * 10) / 10;
  return Number.isInteger(rounded) ? `${rounded} GB` : `${rounded.toFixed(1)} GB`;
}

// A declaration says what the daemon supports. A positive probe says what
// is ready now. An explicit Windows creation restriction overrides stale probes.
function readyRuntimeIds(daemon: HostSupervisorDaemon): string[] {
  const boundaries = daemonWindowsRuntimeBoundaries(daemon);
  const ids = new Set<string>();
  for (const { runtime, view } of readinessChips(daemon) ?? []) {
    const id = runtime.trim();
    if (id && view.state === 'ready' && daemon.runtime_readiness?.[runtime]?.ok !== false
      && boundaries?.[id]?.daemon_create_supported !== false) ids.add(id);
  }
  return Array.from(ids);
}

export function summarizeDaemonRuntimes(daemon: HostSupervisorDaemon, ready = readyRuntimeIds(daemon)): string | null {
  if (hasReadiness(daemon) && Object.keys(daemon.runtime_readiness ?? {}).length > 0) {
    return ready.length ? `${ready.length} 种运行时就绪` : '暂无就绪运行时';
  }
  if (Array.isArray(daemon.runtimes_supported)) {
    const unique = new Set(
      daemon.runtimes_supported
        .filter((r): r is string => typeof r === 'string')
        .map((r) => r.trim())
        .filter(Boolean),
    );
    if (unique.size > 0) return `支持 ${unique.size} 种运行时`;
  }
  return null;
}

/**
 * Summarize `allowed_secret_keys` for the compact picker subtitle.
 * Preserves the 3-state model from `describeAllowedSecretKeys`:
 * - `some` -> `已授权 N 项密钥` (optional low-priority suffix)
 * - `none` (`[]`) and `unknown` (`undefined`) -> `null` (never occupies a line).
 */
export function summarizeDaemonSecretKeys(
  raw: string[] | null | undefined,
): { view: AllowedSecretKeysView; note: string | null } {
  const view = describeAllowedSecretKeys(raw);
  if (view.kind === 'some') {
    return { view, note: `已授权 ${view.keys.length} 项密钥` };
  }
  return { view, note: null };
}

function hasExplicitNoPermission(daemon: HostSupervisorDaemon): boolean {
  const extra = daemon as HostSupervisorDaemon & {
    can_create_permission?: boolean;
    create_permission?: boolean;
    permission_denied?: boolean;
    create_nodes_permission_denied?: boolean;
  };
  if (
    extra.can_create_permission === false
    || extra.create_permission === false
    || extra.permission_denied === true
    || extra.create_nodes_permission_denied === true
  ) {
    return true;
  }
  if (
    daemon.can_create_nodes === false
    && typeof daemon.create_nodes_blocked_reason === 'string'
    && PERMISSION_REASON_RE.test(daemon.create_nodes_blocked_reason)
  ) {
    return true;
  }
  return false;
}

function isVersionUnsupportedBlock(daemon: HostSupervisorDaemon): boolean {
  return (
    daemon.can_create_nodes === false
    && typeof daemon.create_nodes_blocked_reason === 'string'
    && VERSION_REASON_RE.test(daemon.create_nodes_blocked_reason)
  );
}

/** Pure enterability gate re-used on click re-verification against latest list. */
export function isHostDaemonEnterable(daemon: HostSupervisorDaemon, nowMs: number): boolean {
  if (daemon.online === false) return false;
  if (hasExplicitNoPermission(daemon)) return false;
  const cap = describeDaemonCapability(daemon, nowMs);
  // `unknown` is NOT `false` — preserves existing compatible admission.
  return cap.kind !== 'blocked';
}

/**
 * Re-verify a clicked daemon against the latest live list by `daemon_node_id`.
 * Returns the exact original `HostSupervisorDaemon` reference only when:
 * - host provided an `onPicked` callback (`hasOnPicked === true`),
 * - the target still exists in `latestDaemons` (vanished rows return null), and
 * - the target is currently enterable (online, permitted, not blocked).
 */
export function selectEnterableHostDaemon(
  daemonId: string,
  latestDaemons: readonly HostSupervisorDaemon[],
  nowMs: number,
  hasOnPicked: boolean,
): HostSupervisorDaemon | null {
  if (!hasOnPicked) return null;
  const fresh = latestDaemons.find((d) => d.daemon_node_id === daemonId);
  if (!fresh || !isHostDaemonEnterable(fresh, nowMs)) return null;
  return fresh;
}

export interface HostPickerGuard {
  tryPick: (
    daemonId: string,
    latestDaemons: readonly HostSupervisorDaemon[],
    nowMs: number,
    hasOnPicked: boolean,
  ) => HostSupervisorDaemon | null;
  reset: () => void;
}

/** Single-flight rapid double-click / double-tap guard around `selectEnterableHostDaemon`. */
export function createHostPickerGuard(cooldownMs = 600): HostPickerGuard {
  let lockedUntilMs = 0;
  return {
    tryPick(daemonId, latestDaemons, nowMs, hasOnPicked) {
      if (nowMs < lockedUntilMs) return null;
      const fresh = selectEnterableHostDaemon(daemonId, latestDaemons, nowMs, hasOnPicked);
      if (!fresh) return null;
      lockedUntilMs = nowMs + cooldownMs;
      return fresh;
    },
    reset() {
      lockedUntilMs = 0;
    },
  };
}

export interface HostPickerLoadTicket {
  readonly scope: number;
  readonly seq: number;
}

export interface HostPickerLoadGate {
  /** Invalidate all in-flight loads (call on cfg/network/profile scope change or unmount). */
  invalidate: () => number;
  /** Start a new load in the active scope; supersedes every earlier in-flight request. */
  begin: () => HostPickerLoadTicket;
  /** True ONLY when the ticket still belongs to the active scope AND is the latest issued sequence. */
  isCurrent: (ticket: HostPickerLoadTicket) => boolean;
}

/**
 * Scope + monotonic sequence gate for concurrent `load()` calls (poll + manual refresh).
 * Guarantees a slow older request A arriving after a newer request B (e.g. 401 auth loss
 * or server removal) is strictly discarded and can never overwrite `daemonsRef` or UI state.
 */
export function createHostPickerLoadGate(): HostPickerLoadGate {
  let activeScope = 1;
  let latestSeq = 0;
  return {
    invalidate() {
      activeScope += 1;
      latestSeq = 0;
      return activeScope;
    },
    begin() {
      latestSeq += 1;
      return { scope: activeScope, seq: latestSeq };
    },
    isCurrent(ticket) {
      return ticket.scope === activeScope && ticket.seq === latestSeq;
    },
  };
}

function baseDisplayName(daemon: HostSupervisorDaemon): string {
  const fromAlias = stripLeadingDaemonPrefix(daemon.alias);
  if (fromAlias) return fromAlias;
  const fromHost = typeof daemon.hostname === 'string' ? daemon.hostname.trim() : '';
  if (fromHost) return fromHost;
  return shortDaemonId(daemon.daemon_node_id);
}

/** Resolve collision-free display names: only add hostname on collision, then shortest unique ID suffix. */
function resolveDisambiguatedNames(
  daemons: HostSupervisorDaemon[],
  maxNameChars: number,
): Map<string, { full: string; display: string }> {
  const result = new Map<string, { full: string; display: string }>();
  const baseByIndex = daemons.map((d) => baseDisplayName(d));
  const groups = new Map<string, number[]>();
  baseByIndex.forEach((name, idx) => {
    const key = name.toLowerCase();
    const list = groups.get(key);
    if (list) list.push(idx);
    else groups.set(key, [idx]);
  });

  const formatWithSuffix = (base: string, suffix: string): string => {
    const combined = `${base}${suffix}`;
    if (Array.from(combined).length <= maxNameChars) return combined;
    const suffixLen = Array.from(suffix).length;
    const budget = Math.max(8, maxNameChars - suffixLen);
    return `${middleTruncate(base, budget)}${suffix}`;
  };

  for (const indices of groups.values()) {
    if (indices.length === 1) {
      const i = indices[0]!;
      const full = baseByIndex[i]!;
      result.set(daemons[i]!.daemon_node_id, {
        full,
        display: middleTruncate(full, maxNameChars),
      });
      continue;
    }

    // Step 1: append distinct hostname where it differs from baseName.
    const step1 = indices.map((idx) => {
      const d = daemons[idx]!;
      const base = baseByIndex[idx]!;
      const host = typeof d.hostname === 'string' ? d.hostname.trim() : '';
      if (host && host.toLowerCase() !== base.toLowerCase()) {
        return { base, suffix: ` (${host})`, full: `${base} (${host})` };
      }
      return { base, suffix: '', full: base };
    });

    const step1Counts = new Map<string, number>();
    for (const item of step1) {
      const k = item.full.toLowerCase();
      step1Counts.set(k, (step1Counts.get(k) ?? 0) + 1);
    }

    // Step 2: for any entries still colliding after hostname, reveal shortest unique tail suffix from daemon_node_id.
    const stillColliding = new Map<string, number[]>();
    step1.forEach((item, pos) => {
      const k = item.full.toLowerCase();
      if ((step1Counts.get(k) ?? 0) > 1) {
        const arr = stillColliding.get(k);
        if (arr) arr.push(pos);
        else stillColliding.set(k, [pos]);
      } else {
        const display = item.suffix
          ? formatWithSuffix(item.base, item.suffix)
          : middleTruncate(item.full, maxNameChars);
        result.set(daemons[indices[pos]!]!.daemon_node_id, { full: item.full, display });
      }
    });

    for (const positions of stillColliding.values()) {
      const ids = positions.map((pos) => (daemons[indices[pos]!]!.daemon_node_id || '').trim());
      let suffixLen = 4;
      const maxLen = Math.max(...ids.map((id) => id.length), 4);
      while (suffixLen < maxLen) {
        const seen = new Set(ids.map((id) => id.slice(-suffixLen).toLowerCase()));
        if (seen.size === ids.length) break;
        suffixLen += 2;
      }
      positions.forEach((pos, idxInColl) => {
        const d = daemons[indices[pos]!]!;
        const idTail = ids[idxInColl]!.slice(-suffixLen) || String(pos + 1);
        const item = step1[pos]!;
        const full = `${item.full} · ${idTail}`;
        const display = formatWithSuffix(item.base, `${item.suffix} · ${idTail}`);
        result.set(d.daemon_node_id, { full, display });
      });
    }
  }

  // Final safety check: if truncation caused any two distinct daemons to share identical visible text,
  // append shortest unique ID suffix without losing distinguishability.
  const byDisplay = new Map<string, string[]>();
  for (const [id, entry] of result.entries()) {
    const k = entry.display.toLowerCase();
    const arr = byDisplay.get(k);
    if (arr) arr.push(id);
    else byDisplay.set(k, [id]);
  }
  for (const ids of byDisplay.values()) {
    if (ids.length <= 1) continue;
    let suffixLen = 4;
    const maxLen = Math.max(...ids.map((id) => id.length), 4);
    while (suffixLen < maxLen) {
      const seen = new Set(ids.map((id) => id.slice(-suffixLen).toLowerCase()));
      if (seen.size === ids.length) break;
      suffixLen += 2;
    }
    for (const id of ids) {
      const entry = result.get(id)!;
      const tail = id.slice(-suffixLen) || id;
      const suffix = ` · ${tail}`;
      const budget = Math.max(8, maxNameChars - Array.from(suffix).length);
      result.set(id, {
        full: `${entry.full}${suffix}`,
        display: `${middleTruncate(entry.full, budget)}${suffix}`,
      });
    }
  }

  return result;
}

/** Build ordered row models for HostSupervisorPickerScreen. */
export function buildHostPickerRows(
  daemons: HostSupervisorDaemon[],
  nowMs: number,
  options: HostPickerBuildOptions,
): HostPickerRowModel[] {
  const maxNameChars = options.maxNameChars ?? HOST_PICKER_DEFAULT_MAX_NAME_CHARS;
  const resolvedNames = resolveDisambiguatedNames(daemons, maxNameChars);

  return daemons.map((daemon) => {
    const fallbackName = baseDisplayName(daemon);
    const nameEntry = resolvedNames.get(daemon.daemon_node_id);
    const fullDisplayName = nameEntry?.full ?? fallbackName;
    const displayName = nameEntry?.display ?? middleTruncate(fallbackName, maxNameChars);
    const capabilityView = describeDaemonCapability(daemon, nowMs);
    const { view: secretKeysView, note: secretNote } = summarizeDaemonSecretKeys(daemon.allowed_secret_keys);
    const probed = readyRuntimeIds(daemon);
    const declared = daemon.runtimes_supported;
    // Match the create wizard. A probe may survive a change in the advertised catalog.
    const eligible = declared?.length ? probed.filter(id => declared.includes(id)) : probed;
    const runtimeSummary = summarizeDaemonRuntimes(daemon, probed);
    const alert = daemon.host_telemetry?.alert_level;
    const healthLabel = alert ? (ALERT_STATUS_LABEL[alert] ?? '在线') : '在线';

    const specs: string[] = [];
    if (daemon.host_telemetry?.cpu_cores != null && Number.isFinite(daemon.host_telemetry.cpu_cores)) {
      specs.push(`${daemon.host_telemetry.cpu_cores} 核`);
    }
    if (daemon.host_telemetry?.mem_gb != null && Number.isFinite(daemon.host_telemetry.mem_gb)) {
      const mem = formatMemGb(daemon.host_telemetry.mem_gb);
      if (mem) specs.push(mem);
    }

    let statusKind: HostPickerStatusKind;
    let enterable: boolean;
    let dotTone: HostPickerDotTone;
    let subtitle: string;
    let diagnosticDetail: string | null = null;

    if (daemon.online === false) {
      statusKind = 'offline';
      enterable = false;
      dotTone = 'rest';
      subtitle = '离线 · 等待重新连接';
      diagnosticDetail = capabilityView.kind === 'blocked' ? (capabilityView.detail ?? null) : null;
    } else if (hasExplicitNoPermission(daemon)) {
      statusKind = 'no_permission';
      enterable = false;
      dotTone = 'failed';
      subtitle = '无创建权限 · 请联系管理员';
      diagnosticDetail = capabilityView.detail ?? null;
    } else if (capabilityView.kind === 'blocked') {
      statusKind = 'blocked';
      enterable = false;
      dotTone = 'failed';
      subtitle = isVersionUnsupportedBlock(daemon)
        ? '暂不可创建 · 请升级服务器'
        : '暂不可创建 · 请检查服务器';
      diagnosticDetail = capabilityView.detail ?? null;
    } else if (capabilityView.kind === 'unknown') {
      statusKind = 'unknown_capability';
      enterable = true;
      dotTone = alert === 'yellow' ? 'blocked' : alert === 'red' ? 'failed' : alert === 'gray' ? 'rest' : 'running';
      subtitle = [healthLabel, '创建能力未上报', ...specs, runtimeSummary].filter(Boolean).join(' · ');
      diagnosticDetail = null;
    } else {
      statusKind = 'online';
      enterable = true;
      dotTone = alert === 'yellow' ? 'blocked' : alert === 'red' ? 'failed' : alert === 'gray' ? 'rest' : 'running';
      subtitle = [healthLabel, ...specs, runtimeSummary].filter(Boolean).join(' · ');
      diagnosticDetail = null;
    }

    const interactive = options.hasOnPicked && enterable;
    const readyIds = statusKind === 'online' ? eligible : [];
    const readyBrands = Array.from(new Set(readyIds.map(resolveRuntimeBrand).filter((b): b is RuntimeBrand => !!b)));
    const actionLabel = interactive
      ? '进入创建向导'
      : options.hasOnPicked
        ? '不可选择'
        : '仅浏览';
    const a11yParts = [
      fullDisplayName,
      subtitle,
      readyBrands.map(b => runtimeBrandMeta(b).label).join('、'),
      enterable && secretNote ? secretNote : '',
      diagnosticDetail ?? '',
      actionLabel,
    ].filter(Boolean);

    return {
      id: daemon.daemon_node_id,
      daemon,
      displayName,
      fullDisplayName,
      enterable,
      interactive,
      statusKind,
      dotTone,
      subtitle,
      healthLabel,
      readyRuntimeIds: readyIds,
      readyBrands,
      hardware: specs.join(' · '),
      secretNote: enterable ? secretNote : null,
      secretKeysView,
      capabilityView,
      diagnosticDetail,
      accessibilityLabel: a11yParts.join('，'),
    };
  });
}

/** Whether to render the search bar (strictly based on unfiltered total >= 5). */
export function shouldShowHostPickerSearch(unfilteredCount: number): boolean {
  return unfilteredCount >= HOST_PICKER_SEARCH_THRESHOLD;
}

export function readyHostCounts(rows: HostPickerRowModel[]): Map<RuntimeBrand, number> {
  const totals = new Map<RuntimeBrand, number>();
  for (const row of rows) {
    for (const brand of row.readyBrands) totals.set(brand, (totals.get(brand) ?? 0) + 1);
  }
  return totals;
}

/** Name/hostname matches still work for unavailable rows. Runtime filters require positive probes. */
export function filterHostPickerRows(rows: HostPickerRowModel[], rawQuery: string, brand?: RuntimeBrand | null): HostPickerRowModel[] {
  const q = rawQuery.trim().toLowerCase();
  if (!q && !brand) return rows;
  return rows.filter((row) => {
    if (brand && !row.readyBrands.includes(brand)) return false;
    if (!q) return true;
    if (row.fullDisplayName.toLowerCase().includes(q)) return true;
    if (row.displayName.toLowerCase().includes(q)) return true;
    if (typeof row.daemon.alias === 'string' && row.daemon.alias.toLowerCase().includes(q)) return true;
    if (typeof row.daemon.hostname === 'string' && row.daemon.hostname.toLowerCase().includes(q)) return true;
    if (row.readyRuntimeIds.some(id => id.toLowerCase().includes(q))) return true;
    if (row.readyBrands.some(b => runtimeBrandMeta(b).label.toLowerCase().includes(q))) return true;
    if (row.readyBrands.includes('antigravity') && (q === 'agy' || q === '反重力')) return true;
    if (row.readyBrands.includes('claude') && q === 'claude code') return true;
    return false;
  });
}

/** Auth/permission loss errors must immediately withdraw stale daemon rows instead of keeping cached data. */
export function isHostPickerAuthLossError(error: string | null | undefined): boolean {
  if (typeof error !== 'string' || !error) return false;
  return /\b(401|403)\b|unauthorized|forbidden|auth_required|invalid_token|token_expired|not_network_member|user_token_required|node_owner_restricted|permission/i.test(error);
}

// ── WCAG 2.1 contrast helpers (shared with styles & 10-palette verification tests) ──

function parseHexRgb(hex: string): [number, number, number] | null {
  const clean = hex.trim().replace(/^#/, '');
  if (!/^[0-9a-fA-F]{6}$/.test(clean)) return null;
  return [
    Number.parseInt(clean.slice(0, 2), 16),
    Number.parseInt(clean.slice(2, 4), 16),
    Number.parseInt(clean.slice(4, 6), 16),
  ];
}

export function relativeLuminance(hex: string): number {
  const rgb = parseHexRgb(hex);
  if (!rgb) return 0;
  const [r, g, b] = rgb.map((n) => {
    const s = n / 255;
    return s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

export function wcagContrastRatio(fgHex: string, bgHex: string): number {
  const l1 = relativeLuminance(fgHex);
  const l2 = relativeLuminance(bgHex);
  const hi = Math.max(l1, l2);
  const lo = Math.min(l1, l2);
  return (hi + 0.05) / (lo + 0.05);
}

/**
 * Guarantee non-text UI graphics (status dots, chevrons, clear icons, 2px accent
 * focus ring) meet >= minRatio (3.0:1) on every surface they appear against;
 * falls back to `fallbackText` (colors.text) when insufficient (#88025 DoD #5).
 */
export function ensureUiContrast(
  candidateHex: string,
  surfaces: readonly string[],
  fallbackTextHex: string,
  minRatio = 3.0,
): string {
  for (const bg of surfaces) {
    if (wcagContrastRatio(candidateHex, bg) < minRatio) {
      return fallbackTextHex;
    }
  }
  return candidateHex;
}

// ── Per-workspace restore cache (restores query, scroll offset & focus when returning from wizard) ──

const RESTORE_CACHE = new Map<string, HostPickerRestorableState>();

export function hostPickerRestoreKey(serverUrl: string, networkId?: string | null): string {
  return `${serverUrl}|${networkId ?? ''}`;
}

export function saveHostPickerRestoreState(key: string, state: HostPickerRestorableState): void {
  RESTORE_CACHE.set(key, state);
}

export function loadHostPickerRestoreState(key: string): HostPickerRestorableState | null {
  return RESTORE_CACHE.get(key) ?? null;
}

export function clearHostPickerRestoreState(key?: string): void {
  if (key === undefined) RESTORE_CACHE.clear();
  else RESTORE_CACHE.delete(key);
}
