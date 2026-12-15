/**
 * #6198 PR 2 — Pure state, projection, candidate filtering, official low/exhausted quota fallback,
 * and scoped switch/confirmation store for Codex Official Account ↔ Global Provider switching.
 *
 * Strictly aligned with:
 *   - Designer R0 spec `#88440` (5 DoDs)
 *   - Backend PR 1a (`agent-network#4264`) & PR 1b (`agent-network#4262`)
 *
 * Pure TypeScript only — ZERO `react-native` imports so all logic runs directly under Bun.
 */
import type {
  CodexModelSourceKind,
  CodexModelSourceProtocol,
  CodexModelSourceSnapshot,
  CodexQuotaSnapshot,
  HubConfig,
  HubNode,
  NodeConfigRead,
  Session,
} from './api';
import {
  providerSupportsProtocol,
  resolveHubProviderEndpointForProtocol,
} from './hub-provider-management';
import { isCodexRuntime } from './codex-login-api';
import {
  formatCodexRemainingPct,
  isCodexWindowExpired,
  parseCodexQuotaSnapshot,
  type ParsedCodexQuota,
  type ParsedCodexQuotaWindow,
} from './codex-quota-model';
import { parseValidIsoMs } from './agy-quota-model';
import {
  applyHubProviderToOpenCodeV2,
  deleteOpenCodeV2CustomProvider,
  pollOpenCodeV2ProviderRequest,
  type ApplyHubProviderResult,
  type DeleteCustomProviderResult,
  type OpenCodeV2CallOptions,
} from './opencode-v2-provider-api';
import { hubManagementRpc } from './hub-provider-management-api';
import { parseWizardHubProviders, type WizardHubProviderItem } from './wizard-hub-providers';

export const CODEX_OFFICIAL_LOW_QUOTA_THRESHOLD_PCT = 10;

export type CodexSourceStatus = 'official_account' | 'hub_provider' | 'unconfirmed';

export interface CodexModelSourceProjection {
  isCodex: boolean;
  runtime: string | null;
  /** Strictly `codex_provider_switch_capable === true`; NEVER inferred from model/hot-config/bindings. */
  switchCapable: boolean;
  /** Authoritative sanitized `codex_model_source`, or `null` when absent/invalid (`来源未确认`). */
  source: CodexModelSourceSnapshot | null;
  status: CodexSourceStatus;
  /** Short composer prefix (`官方` / `<Provider>` / `来源未确认`). */
  shortLabel: string;
  /** ChatInfoPanel / NodeDetail row detail (`官方账号` / `全局 Provider · <Provider>` / `来源未确认`). */
  rowDetail: string;
  /** Effective provider display label when `status === 'hub_provider'`. */
  providerLabel: string | null;
  providerId: string | null;
}

export interface CodexHubProviderCandidate {
  id: string;
  label: string;
  protocol: CodexModelSourceProtocol;
  models: string[];
  revision: number;
  baseUrl: string;
}

export type CodexQuotaFallbackSeverity = 'exhausted' | 'low';

export interface CodexQuotaFallbackBanner {
  severity: CodexQuotaFallbackSeverity;
  /** Which window triggered the notice (`5h`, `weekly`, or `balance` for explicit `balance_exhausted`). */
  triggerWindow: '5h' | 'weekly' | 'balance';
  /** Raw lowest remaining percentage (0..10), or 0 when `balance_exhausted`. */
  remainingPct: number;
  /** Formatted percentage (`0%`, `<1%`, `8%`, `10%`). */
  pctLabel: string;
  /** Standard light-surface 44px bar copy (e.g. `官方周额度剩 8% · 切换全局 Provider`). */
  text: string;
  /** Compact copy for 320px large-font viewports (e.g. `额度用完 · 切换来源`). */
  compactText: string;
  /** Full accessible description for screen readers. */
  a11yLabel: string;
}

export type CodexSourceGateReason = 'ok' | 'unauthorized' | 'upgrade_node' | 'unconfirmed_source';

export interface CodexSourceGate {
  allowed: boolean;
  reason: CodexSourceGateReason;
  message: string | null;
}

export type CodexHubReadAuthStatus = 'unknown' | 'allowed' | 'forbidden' | 'error';

export interface CodexSourceAuthVerdict {
  /** Strictly fail-closed: true ONLY when both current node `viewer_can.permission_mode === true` AND same-network Hub `hub_read` succeeded. */
  canSwitch: boolean;
  /** Strictly fail-closed: true ONLY when `canSwitch` AND navigation callback is present. */
  canManageHubProviders: boolean;
  status: 'unknown' | 'allowed' | 'denied';
  hubReadStatus: CodexHubReadAuthStatus;
  nodePermissionConfirmed: boolean;
}

/**
 * Fail-closed authorization verdict grounded strictly in real Hub projections:
 *   - Real Hub `/api/nodes` `viewer_can` projects ONLY `{ permission_mode?: boolean }` (`server/src/server.ts:9946`).
 *   - Real Hub `daemon_provider_snapshot` (`action: 'hub_read'`) enforces network provider admin/operator permission.
 *   - Missing/unknown/error/false on EITHER side stays strictly read-only (ZERO writes, ZERO manage entry).
 */
export function resolveCodexSourceAuthorization(input: {
  nodeViewerCan?: { permission_mode?: boolean } | null;
  hubReadStatus: CodexHubReadAuthStatus;
  hasHubProvidersNav?: boolean;
}): CodexSourceAuthVerdict {
  const nodePermissionConfirmed = input.nodeViewerCan?.permission_mode === true;
  const hubReadConfirmed = input.hubReadStatus === 'allowed';
  const canSwitch = nodePermissionConfirmed && hubReadConfirmed;
  const explicitlyDenied = input.nodeViewerCan?.permission_mode === false || input.hubReadStatus === 'forbidden';
  return {
    canSwitch,
    canManageHubProviders: canSwitch && input.hasHubProvidersNav === true,
    status: canSwitch ? 'allowed' : explicitlyDenied ? 'denied' : 'unknown',
    hubReadStatus: input.hubReadStatus,
    nodePermissionConfirmed,
  };
}

export type CodexSourceSwitchPhase =
  | { kind: 'idle' }
  | {
      kind: 'switching';
      scopeKey: string;
      writeGen: number;
      targetKind: CodexModelSourceKind;
      targetProviderId: string | null;
      targetProviderLabel: string | null;
      targetModel: string | null;
      previousSource: CodexModelSourceSnapshot | null;
      previousModel: string | null;
      requestId: string | null;
      startedAt: number;
    }
  | {
      kind: 'pending_idle';
      scopeKey: string;
      writeGen: number;
      targetKind: CodexModelSourceKind;
      targetProviderId: string | null;
      targetProviderLabel: string | null;
      targetModel: string | null;
      previousSource: CodexModelSourceSnapshot | null;
      previousModel: string | null;
      requestId: string | null;
      /** True once this exact `requestId` returned a matching terminal success ACK (including `pending_idle`). */
      receiptVerified: boolean;
      expectedGeneration: number | null;
      message: string;
    }
  | {
      kind: 'unconfirmed';
      scopeKey: string;
      writeGen: number;
      targetKind: CodexModelSourceKind;
      targetProviderId: string | null;
      targetProviderLabel: string | null;
      targetModel: string | null;
      previousSource: CodexModelSourceSnapshot | null;
      previousModel: string | null;
      requestId: string | null;
      /** True ONLY when this exact `requestId` already returned a verified `succeeded` receipt and is only waiting for the post-reload snapshot. */
      receiptVerified: boolean;
      expectedGeneration: number | null;
      reason: string;
    }
  | {
      kind: 'failed';
      scopeKey: string;
      writeGen: number;
      targetKind: CodexModelSourceKind;
      targetProviderId: string | null;
      targetProviderLabel: string | null;
      targetModel: string | null;
      errorCode?: string | null;
      message: string;
    };

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

/**
 * Strictly sanitize `codex_model_source` matching Hub PR 1b (`agent-network#4262`).
 * Never infers or guesses source when missing or malformed.
 */
export function sanitizeCodexModelSource(raw: unknown): CodexModelSourceSnapshot | null {
  if (!isRecord(raw)) return null;
  if (raw.kind !== 'official_account' && raw.kind !== 'hub_provider') return null;
  const providerId = typeof raw.provider_id === 'string' && raw.provider_id.trim()
    ? raw.provider_id.trim()
    : null;
  if (raw.kind === 'hub_provider' && !providerId) return null;
  const providerLabel = typeof raw.provider_label === 'string' && raw.provider_label.trim()
    ? raw.provider_label.trim()
    : null;
  const protocol: CodexModelSourceProtocol | null =
    raw.protocol === 'openai-responses' || raw.protocol === 'openai-chat-completions'
      ? raw.protocol
      : null;
  const model = typeof raw.model === 'string' && raw.model.trim()
    ? raw.model.trim()
    : null;
  const revision = typeof raw.revision === 'number' && Number.isFinite(raw.revision) && raw.revision >= 0
    ? raw.revision
    : null;
  const generation = typeof raw.generation === 'number' && Number.isFinite(raw.generation) && raw.generation >= 0
    ? raw.generation
    : null;
  const updatedAt = typeof raw.updated_at === 'number' && Number.isFinite(raw.updated_at) && raw.updated_at > 0
    ? raw.updated_at
    : null;
  return {
    kind: raw.kind,
    provider_id: raw.kind === 'hub_provider' ? providerId : null,
    provider_label: raw.kind === 'hub_provider' ? providerLabel : null,
    protocol: raw.kind === 'hub_provider' ? protocol : null,
    model,
    revision,
    generation,
    pending: raw.pending === true,
    updated_at: updatedAt,
  };
}

function pickFresherCodexModelSource(
  a: CodexModelSourceSnapshot | null,
  b: CodexModelSourceSnapshot | null,
): CodexModelSourceSnapshot | null {
  if (!a) return b;
  if (!b) return a;
  const ga = a.generation ?? -1;
  const gb = b.generation ?? -1;
  if (gb > ga) return b;
  if (ga > gb) return a;
  const ta = a.updated_at ?? 0;
  const tb = b.updated_at ?? 0;
  if (tb > ta) return b;
  return a;
}

type ProjectionNodeLike = Partial<Pick<HubNode, 'runtime' | 'codex_provider_switch_capable' | 'codex_model_source' | 'config_snapshot'>>;
type ProjectionSessionLike = Partial<Pick<Session, 'runtime' | 'codex_provider_switch_capable' | 'codex_model_source'>> & {
  config_snapshot?: Record<string, unknown> | null;
};
type ProjectionConfigLike = Partial<Pick<NodeConfigRead, 'runtime' | 'codex_provider_switch_capable' | 'codex_model_source'>>;

function buildCodexModelSourceProjection(
  isCodex: boolean,
  runtime: string | null,
  switchCapable: boolean,
  source: CodexModelSourceSnapshot | null,
): CodexModelSourceProjection {
  if (!isCodex) {
    return {
      isCodex: false,
      runtime,
      switchCapable: false,
      source: null,
      status: 'unconfirmed',
      shortLabel: '',
      rowDetail: '',
      providerLabel: null,
      providerId: null,
    };
  }
  if (!source) {
    return {
      isCodex: true,
      runtime,
      switchCapable,
      source: null,
      status: 'unconfirmed',
      shortLabel: '来源未确认',
      rowDetail: '来源未确认',
      providerLabel: null,
      providerId: null,
    };
  }
  if (source.kind === 'hub_provider') {
    const label = source.provider_label || source.provider_id || '全局 Provider';
    return {
      isCodex: true,
      runtime,
      switchCapable,
      source,
      status: 'hub_provider',
      shortLabel: label,
      rowDetail: `全局 Provider · ${label}`,
      providerLabel: label,
      providerId: source.provider_id ?? null,
    };
  }
  return {
    isCodex: true,
    runtime,
    switchCapable,
    source,
    status: 'official_account',
    shortLabel: '官方',
    rowDetail: '官方账号',
    providerLabel: null,
    providerId: null,
  };
}

/**
 * Separate raw candidate readback from confirmed UI display.
 *
 * While a switch for the current scope/writeGen is `switching`, `pending_idle`, or `unconfirmed`,
 * ALL three entries (ChatInfoPanel, bottom-bar composer/picker, NodeDetail) and official quota
 * fallback/badge attribution stay pinned to `previousSource` / `previousModel` so an unconfirmed
 * or conflicting candidate snapshot NEVER prematurely moves checkmarks, flips summaries, or
 * dismisses the official low-quota banner.
 */
export function resolveConfirmedCodexDisplay(input: {
  rawProjection: CodexModelSourceProjection;
  switchState: CodexSourceSwitchPhase;
  rawActiveModel?: string | null;
}): {
  projection: CodexModelSourceProjection;
  activeModel: string | null;
} {
  const { rawProjection, switchState, rawActiveModel = null } = input;
  if (
    !rawProjection.isCodex
    || (switchState.kind !== 'switching' && switchState.kind !== 'pending_idle' && switchState.kind !== 'unconfirmed')
  ) {
    return { projection: rawProjection, activeModel: rawActiveModel };
  }
  const heldSource = switchState.previousSource ?? null;
  const heldModel = switchState.previousModel ?? heldSource?.model ?? null;
  return {
    projection: buildCodexModelSourceProjection(
      true,
      rawProjection.runtime,
      rawProjection.switchCapable,
      heldSource,
    ),
    activeModel: heldModel,
  };
}

/** Keep the confirmed model visible even on older nodes that report no source.
 * Account login, quota and a model name do not prove who handles requests. */
export function codexSourceSummary(projection: CodexModelSourceProjection, activeModel?: string | null) {
  const model = activeModel?.trim() || projection.source?.model?.trim() || null;
  const known = projection.status !== 'unconfirmed';
  return {
    model,
    detail: known ? projection.rowDetail : (model ?? '节点未上报'),
    source: known ? projection.rowDetail : '节点未上报来源',
  };
}

/**
 * Extract the authoritative Codex model source & switch capability across `/api/nodes/:id/config`,
 * `/api/nodes`, and `/api/status`.
 *
 * Hard boundary:
 * - `switchCapable` is ONLY `true` when `codex_provider_switch_capable === true`.
 * - `source` is ONLY populated from valid `codex_model_source` (never inferred from model name,
 *   daemon bindings, or `codex_hot_config_capable`).
 */
export function extractCodexModelSourceProjection(input: {
  node?: ProjectionNodeLike | null;
  session?: ProjectionSessionLike | null;
  config?: ProjectionConfigLike | null;
}): CodexModelSourceProjection {
  const { node, session, config } = input;
  const runtime = (config?.runtime ?? node?.runtime ?? session?.runtime ?? null) || null;
  const isCodex = isCodexRuntime(runtime);
  if (!isCodex) {
    return buildCodexModelSourceProjection(false, runtime, false, null);
  }

  const nodeSnap = isRecord(node?.config_snapshot) ? node.config_snapshot : null;
  const sessionSnap = isRecord(session?.config_snapshot) ? session.config_snapshot : null;

  const switchCapable = (
    config?.codex_provider_switch_capable === true
    || node?.codex_provider_switch_capable === true
    || nodeSnap?.codex_provider_switch_capable === true
    || session?.codex_provider_switch_capable === true
    || sessionSnap?.codex_provider_switch_capable === true
  );

  // Order: config (freshest readback) → node → node.config_snapshot → session → session.config_snapshot.
  const candidates = [
    sanitizeCodexModelSource(config?.codex_model_source),
    sanitizeCodexModelSource(node?.codex_model_source),
    sanitizeCodexModelSource(nodeSnap?.codex_model_source),
    sanitizeCodexModelSource(session?.codex_model_source),
    sanitizeCodexModelSource(sessionSnap?.codex_model_source),
  ];
  let source: CodexModelSourceSnapshot | null = null;
  for (const c of candidates) {
    source = pickFresherCodexModelSource(source, c);
  }

  return buildCodexModelSourceProjection(true, runtime, switchCapable, source);
}

/**
 * Resolve write-permission / capability gate for switching Codex model source.
 * Priority: unauthorized → legacy/unsupported node → unconfirmed source → ok.
 */
export function resolveCodexSourceGate(input: {
  projection: CodexModelSourceProjection;
  authorized: boolean;
  /** Allow selecting a target when `switchCapable` is true even if `source` wasn't reported yet?
   *  R0 `#88440`: missing `codex_model_source` shows `来源未确认` (no guessed checkmark, no fake official return). */
  requireConfirmedSource?: boolean;
}): CodexSourceGate {
  if (!input.authorized) {
    return {
      allowed: false,
      reason: 'unauthorized',
      message: '仅查看 · 联系管理员切换',
    };
  }
  if (!input.projection.switchCapable) {
    return {
      allowed: false,
      reason: 'upgrade_node',
      message: '节点暂未提供来源切换',
    };
  }
  if (input.requireConfirmedSource && !input.projection.source) {
    return {
      allowed: false,
      reason: 'unconfirmed_source',
      message: '来源未确认',
    };
  }
  return { allowed: true, reason: 'ok', message: null };
}

/**
 * Filter same-network Hub Global Providers eligible for Codex embedded server hot-switching:
 *   - `enabled === true`
 *   - `credential_present === true`
 *   - `verification === 'verified'`
 *   - supports `openai-responses` or `openai-chat-completions` via primary protocol OR secondary `endpoints`
 *     (strictly excludes pure `'anthropic-messages'`-only providers; accepts dual-protocol providers like MiniMax)
 *   - non-empty `models`
 *
 * Intentionally DOES NOT filter by legacy `compatible_runtimes` (which omits `openai-chat-completions`
 * on older Hub schema per PR 1b contract).
 */
export function filterCodexCompatibleHubProviders(
  providers: readonly WizardHubProviderItem[] | null | undefined,
  activeProviderId?: string | null,
): CodexHubProviderCandidate[] {
  if (!Array.isArray(providers) || providers.length === 0) return [];
  const out: CodexHubProviderCandidate[] = [];
  const seenIds = new Set<string>();
  for (const p of providers) {
    if (!p || typeof p.id !== 'string' || !p.id.trim()) continue;
    const id = p.id.trim();
    if (seenIds.has(id)) continue;
    if (p.enabled !== true) continue;
    if (p.credential_present !== true) continue;
    if (p.verification !== 'verified') continue;
    let resolvedProtocol: CodexModelSourceProtocol | null = null;
    let resolvedBaseUrl: string | null = null;
    if (p.protocol === 'openai-responses' || p.protocol === 'openai-chat-completions') {
      resolvedProtocol = p.protocol;
      resolvedBaseUrl = p.baseUrl;
    } else if (providerSupportsProtocol(p, 'openai-responses')) {
      resolvedProtocol = 'openai-responses';
      resolvedBaseUrl = resolveHubProviderEndpointForProtocol(p, 'openai-responses');
    } else if (providerSupportsProtocol(p, 'openai-chat-completions')) {
      resolvedProtocol = 'openai-chat-completions';
      resolvedBaseUrl = resolveHubProviderEndpointForProtocol(p, 'openai-chat-completions');
    }
    if (!resolvedProtocol || !resolvedBaseUrl) continue;
    const models: string[] = [];
    const seenModels = new Set<string>();
    for (const rawModel of p.models ?? []) {
      if (typeof rawModel !== 'string') continue;
      const m = rawModel.trim();
      if (!m || seenModels.has(m)) continue;
      seenModels.add(m);
      models.push(m);
    }
    if (models.length === 0) continue;
    seenIds.add(id);
    out.push({
      id,
      label: p.label.trim() || id,
      protocol: resolvedProtocol,
      models,
      revision: p.revision,
      baseUrl: resolvedBaseUrl,
    });
  }
  return out.sort((a, b) => {
    const aActive = activeProviderId ? a.id === activeProviderId : false;
    const bActive = activeProviderId ? b.id === activeProviderId : false;
    if (aActive !== bActive) return aActive ? -1 : 1;
    return a.label.localeCompare(b.label);
  });
}

/**
 * Evaluate whether the official-account low/exhausted quota fallback notice should be displayed.
 *
 * Rules (R0 `#88440` DoD #2):
 *   - ONLY on Codex nodes whose confirmed active source is `official_account`.
 *   - Immediately returns `null` when switched to `hub_provider`, when source is unconfirmed,
 *     when quota is missing/unreported, when all windows are expired, or when lowest remaining > 10%.
 *   - Explicit `balance_exhausted === true` or raw `remaining_pct <= 0` → `exhausted`.
 *   - `0 < remaining_pct <= 10` → `low` (`0.4%` displays `<1%`, NEVER misclassified as exhausted!).
 *   - NEVER auto-switches or auto-resends.
 */
export function evaluateCodexQuotaFallback(input: {
  projection: CodexModelSourceProjection;
  codexQuota?: ParsedCodexQuota | null;
  rawQuota?: CodexQuotaSnapshot | null;
  nowMs?: number;
  compact?: boolean;
}): CodexQuotaFallbackBanner | null {
  const { projection } = input;
  if (!projection.isCodex || projection.status !== 'official_account') return null;

  const nowMs = input.nowMs ?? Date.now();
  const parsed = input.codexQuota ?? (input.rawQuota ? parseCodexQuotaSnapshot(input.rawQuota) : null);

  const explicitBalanceExhausted =
    parsed?.balance_exhausted === true
    || (input.rawQuota?.status === 'ok' && input.rawQuota?.balance_exhausted === true);

  const liveWindows: ParsedCodexQuotaWindow[] = [];
  if (parsed?.fiveHour && !isCodexWindowExpired(parsed.fiveHour, parsed.observed_at, nowMs)) {
    liveWindows.push(parsed.fiveHour);
  }
  if (parsed?.weekly && !isCodexWindowExpired(parsed.weekly, parsed.observed_at, nowMs)) {
    liveWindows.push(parsed.weekly);
  }

  if (explicitBalanceExhausted) {
    // If all windows have expired and there's no unexpired window, only honor balance_exhausted when
    // either no windows were reported or at least one window is still active (never stale past reset).
    const hadAnyWindow = Boolean(parsed?.fiveHour || parsed?.weekly);
    if (!hadAnyWindow || liveWindows.length > 0) {
      return {
        severity: 'exhausted',
        triggerWindow: 'balance',
        remainingPct: 0,
        pctLabel: '0%',
        text: '官方额度已用完 · 切换全局 Provider',
        compactText: '额度用完 · 切换来源',
        a11yLabel: '官方额度已用完，点击切换全局 Provider',
      };
    }
  }

  if (liveWindows.length === 0) return null;

  // Pick lowest non-expired remaining_pct (prefer 5h on exact tie).
  let lowest = liveWindows[0];
  for (let i = 1; i < liveWindows.length; i += 1) {
    const candidate = liveWindows[i];
    if (candidate.remaining_pct < lowest.remaining_pct) {
      lowest = candidate;
    }
  }

  if (lowest.remaining_pct <= 0) {
    return {
      severity: 'exhausted',
      triggerWindow: lowest.kind,
      remainingPct: 0,
      pctLabel: '0%',
      text: '官方额度已用完 · 切换全局 Provider',
      compactText: '额度用完 · 切换来源',
      a11yLabel: '官方额度已用完，点击切换全局 Provider',
    };
  }

  if (lowest.remaining_pct <= CODEX_OFFICIAL_LOW_QUOTA_THRESHOLD_PCT) {
    const pctLabel = formatCodexRemainingPct(lowest);
    const windowName = lowest.kind === 'weekly' ? '周' : ' 5h ';
    const text = lowest.kind === 'weekly'
      ? `官方周额度剩 ${pctLabel} · 切换全局 Provider`
      : `官方 5h 额度剩 ${pctLabel} · 切换全局 Provider`;
    const compactText = `额度剩 ${pctLabel} · 切换来源`;
    return {
      severity: 'low',
      triggerWindow: lowest.kind,
      remainingPct: lowest.remaining_pct,
      pctLabel,
      text,
      compactText,
      a11yLabel: `官方${windowName.trim()}额度仅剩 ${pctLabel}，点击切换全局 Provider`,
    };
  }

  return null;
}

/** Check whether official quota currently has any non-expired exhausted window or explicit `balance_exhausted`. */
export function isOfficialCodexQuotaExhausted(input: {
  codexQuota?: ParsedCodexQuota | null;
  rawQuota?: CodexQuotaSnapshot | null;
  nowMs?: number;
}): boolean {
  const nowMs = input.nowMs ?? Date.now();
  const parsed = input.codexQuota ?? (input.rawQuota ? parseCodexQuotaSnapshot(input.rawQuota) : null);
  if (parsed?.balance_exhausted === true || (input.rawQuota?.status === 'ok' && input.rawQuota?.balance_exhausted === true)) {
    const hadAny = Boolean(parsed?.fiveHour || parsed?.weekly);
    const live5 = parsed?.fiveHour && !isCodexWindowExpired(parsed.fiveHour, parsed.observed_at, nowMs);
    const liveW = parsed?.weekly && !isCodexWindowExpired(parsed.weekly, parsed.observed_at, nowMs);
    if (!hadAny || live5 || liveW) return true;
  }
  if (!parsed) return false;
  if (parsed.fiveHour && !isCodexWindowExpired(parsed.fiveHour, parsed.observed_at, nowMs) && parsed.fiveHour.remaining_pct <= 0) {
    return true;
  }
  if (parsed.weekly && !isCodexWindowExpired(parsed.weekly, parsed.observed_at, nowMs) && parsed.weekly.remaining_pct <= 0) {
    return true;
  }
  return false;
}

/**
 * Compute milliseconds until the earliest non-expired Codex quota window reaches `resets_at` (+50ms buffer),
 * so UI can proactively recompute and withdraw expired banners even if read-only refresh fails or returns stale data.
 */
export function nextCodexQuotaResetDelayMs(
  codexQuota: ParsedCodexQuota | null | undefined,
  nowMs: number = Date.now(),
): number | null {
  if (!codexQuota) return null;
  let earliestMs: number | null = null;
  for (const win of [codexQuota.fiveHour, codexQuota.weekly]) {
    if (!win?.resets_at) continue;
    if (isCodexWindowExpired(win, codexQuota.observed_at, nowMs)) continue;
    const resetMs = parseValidIsoMs(win.resets_at);
    if (resetMs === null || resetMs <= nowMs) continue;
    if (earliestMs === null || resetMs < earliestMs) {
      earliestMs = resetMs;
    }
  }
  if (earliestMs === null) return null;
  const MAX_SAFE_TIMER_MS = 2_147_483_647;
  return Math.max(50, Math.min(earliestMs - nowMs + 50, MAX_SAFE_TIMER_MS));
}

/** Format official quota brief suffix for the selector's Official Account section header (only when real value exists). */
export function formatOfficialQuotaGroupSuffix(
  codexQuota: ParsedCodexQuota | null | undefined,
  nowMs: number = Date.now(),
): string | null {
  if (!codexQuota) return null;
  const liveW = codexQuota.weekly && !isCodexWindowExpired(codexQuota.weekly, codexQuota.observed_at, nowMs)
    ? codexQuota.weekly
    : null;
  const live5 = codexQuota.fiveHour && !isCodexWindowExpired(codexQuota.fiveHour, codexQuota.observed_at, nowMs)
    ? codexQuota.fiveHour
    : null;
  if (liveW && live5) {
    // Show the tighter window if one is low/exhausted, otherwise weekly (matches R0 `官方账号 · 周 32%`).
    if (live5.remaining_pct <= CODEX_OFFICIAL_LOW_QUOTA_THRESHOLD_PCT && live5.remaining_pct < liveW.remaining_pct) {
      return `5h ${formatCodexRemainingPct(live5)}`;
    }
    return `周 ${formatCodexRemainingPct(liveW)}`;
  }
  if (liveW) return `周 ${formatCodexRemainingPct(liveW)}`;
  if (live5) return `5h ${formatCodexRemainingPct(live5)}`;
  return null;
}

/**
 * Format composer bottom-bar summary (`官方 · 模型` or `<Provider> · 模型`).
 * Never invents a source prefix when `codex_model_source` is absent (`unconfirmed`) or non-Codex.
 */
export function formatCodexComposerSummary(input: {
  projection: CodexModelSourceProjection;
  effectiveModel: string | null;
  fallbackLabel: string;
}): string {
  const model = (input.effectiveModel ?? input.projection.source?.model ?? '').trim();
  if (!input.projection.isCodex || !input.projection.source) {
    return model || input.fallbackLabel;
  }
  if (input.projection.status === 'hub_provider') {
    const label = input.projection.providerLabel || input.projection.providerId || '全局 Provider';
    return model ? `${label} · ${model}` : label;
  }
  return model ? `官方 · ${model}` : '官方';
}

/**
 * Checkmark strictly matches the active `(source, providerId, model)` combination.
 * Never shows a checkmark when `activeSource` is `null` (`来源未确认`).
 */
export function isCodexSourceModelSelected(input: {
  activeSource: CodexModelSourceSnapshot | null;
  activeModel: string | null;
  candidateKind: CodexModelSourceKind;
  candidateProviderId?: string | null;
  candidateModel: string;
}): boolean {
  const { activeSource, activeModel, candidateKind, candidateProviderId, candidateModel } = input;
  if (!activeSource) return false;
  if (activeSource.kind !== candidateKind) return false;
  const effModel = (activeSource.model || activeModel || '').trim();
  if (!effModel || effModel !== candidateModel.trim()) return false;
  if (candidateKind === 'hub_provider') {
    return Boolean(activeSource.provider_id && candidateProviderId && activeSource.provider_id === candidateProviderId);
  }
  return true;
}

/** Isolate Codex model catalog cache strictly by `(scopeKey, source.kind, provider_id)`. */
export function codexCatalogCacheKey(
  scopeKey: string,
  source: CodexModelSourceSnapshot | null,
): string {
  if (!source) return `${scopeKey}|unconfirmed`;
  if (source.kind === 'hub_provider') {
    return `${scopeKey}|hub_provider:${source.provider_id ?? ''}`;
  }
  return `${scopeKey}|official_account`;
}

/**
 * Non-reversible FNV-1a fingerprint so scope isolation separates distinct tokens/accounts
 * without ever exposing plaintext credentials in keys or diagnostics.
 */
function shortFingerprint(input: string): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < input.length; i += 1) {
    h ^= input.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return (h >>> 0).toString(36);
}

/** Scope key isolating switch state by `(Hub serverUrl, account/token, networkId, nodeId)`. */
export function codexModelSourceScopeKey(
  cfg: Pick<HubConfig, 'serverUrl' | 'token' | 'networkId' | 'profileId'>,
  nodeId: string,
): string {
  const server = (cfg.serverUrl ?? '').trim().replace(/\/+$/, '');
  const account = (cfg.profileId ?? '').trim() || shortFingerprint(cfg.token ?? '');
  const net = (cfg.networkId ?? '').trim();
  return `${server}|${account}|${net}|${nodeId.trim()}`;
}

/**
 * Verify whether a post-reload snapshot truly confirms a pending/unconfirmed switch.
 *
 * Requires ALL of:
 *   1. Valid `snapshotSource` with matching `kind`
 *   2. For `hub_provider`, exact `provider_id` match
 *   3. When `targetModel` was requested, matching effective model (`snapshotSource.model ?? effectiveModel`)
 *   4. Generation non-regressive (`snapshotSource.generation >= expectedGeneration` when known,
 *      or strictly greater than `previousSource.generation` when returning to same kind or switching)
 *   5. `snapshotSource.pending !== true`
 */
export function confirmCodexSourceSnapshot(input: {
  targetKind: CodexModelSourceKind;
  targetProviderId: string | null;
  targetModel: string | null;
  previousSource: CodexModelSourceSnapshot | null;
  expectedGeneration: number | null;
  snapshotSource: CodexModelSourceSnapshot | null;
  snapshotEffectiveModel?: string | null;
}): boolean {
  const {
    targetKind,
    targetProviderId,
    targetModel,
    previousSource,
    expectedGeneration,
    snapshotSource,
    snapshotEffectiveModel,
  } = input;
  if (!snapshotSource) return false;
  if (snapshotSource.pending === true) return false;
  if (snapshotSource.kind !== targetKind) return false;
  if (targetKind === 'hub_provider') {
    if (!targetProviderId || snapshotSource.provider_id !== targetProviderId) return false;
  }
  const sourceModel = (snapshotSource.model ?? '').trim();
  const effModel = (snapshotEffectiveModel ?? '').trim();
  // Explicit conflict between `codex_model_source.model` and `model_effective` MUST NEVER confirm.
  if (sourceModel && effModel && sourceModel !== effModel) return false;
  if (targetModel && targetModel.trim()) {
    const wanted = targetModel.trim();
    if (!sourceModel && !effModel) return false;
    if (sourceModel && sourceModel !== wanted) return false;
    if (effModel && effModel !== wanted) return false;
  }
  if (expectedGeneration !== null) {
    if (snapshotSource.generation === null || snapshotSource.generation === undefined) return false;
    if (snapshotSource.generation < expectedGeneration) return false;
  } else if (
    previousSource?.generation !== null
    && previousSource?.generation !== undefined
    && snapshotSource.generation !== null
    && snapshotSource.generation !== undefined
    && snapshotSource.generation < previousSource.generation
  ) {
    return false;
  }
  return true;
}

// ── Scoped shared store across all 3 entries (ChatInfoPanel, ComposerModelPalette, NodeModelSection) ──

let nextWriteGenCounter = 0;
const switchStatesByScope = new Map<string, CodexSourceSwitchPhase>();
const switchListeners = new Set<() => void>();

// Scoped catalog cache isolated by `(scopeKey, source.kind, provider_id)`
const officialModelsByScope = new Map<string, { models: string[]; efforts: string[] }>();

// Scoped fail-closed Hub `hub_read` auth & providers cache shared across all 3 entries
export interface CodexHubAuthCacheEntry {
  status: CodexHubReadAuthStatus;
  providers: WizardHubProviderItem[] | null;
  probedAt: number;
}
const hubAuthByScope = new Map<string, CodexHubAuthCacheEntry>();
const hubAuthInFlight = new Map<string, Promise<CodexHubAuthCacheEntry>>();
const hubAuthListeners = new Set<() => void>();

function emitHubAuthChange(): void {
  for (const fn of hubAuthListeners) {
    try { fn(); } catch { /* ignore listener errors */ }
  }
}

export function subscribeCodexSourceHubAuth(listener: () => void): () => void {
  hubAuthListeners.add(listener);
  return () => { hubAuthListeners.delete(listener); };
}

export function getCodexSourceHubAuth(scopeKey: string): CodexHubAuthCacheEntry {
  if (!scopeKey) return { status: 'unknown', providers: null, probedAt: 0 };
  return hubAuthByScope.get(scopeKey) ?? { status: 'unknown', providers: null, probedAt: 0 };
}

export function setCodexSourceHubAuth(scopeKey: string, entry: CodexHubAuthCacheEntry): void {
  if (!scopeKey) return;
  hubAuthByScope.set(scopeKey, entry);
  emitHubAuthChange();
}

export async function probeCodexSourceHubAuth(
  cfg: Pick<HubConfig, 'serverUrl' | 'token' | 'networkId' | 'profileId'>,
  nodeId: string,
  opts?: { force?: boolean; signal?: AbortSignal },
): Promise<CodexHubAuthCacheEntry> {
  const scopeKey = codexModelSourceScopeKey(cfg, nodeId);
  if (!scopeKey || !nodeId.trim()) {
    return { status: 'unknown', providers: null, probedAt: 0 };
  }
  const existing = hubAuthByScope.get(scopeKey);
  if (!opts?.force && existing && (existing.status === 'allowed' || existing.status === 'forbidden')) {
    return existing;
  }
  const inflight = hubAuthInFlight.get(scopeKey);
  if (!opts?.force && inflight) {
    return inflight;
  }
  const run = (async (): Promise<CodexHubAuthCacheEntry> => {
    const ctrl = new AbortController();
    const onAbort = () => ctrl.abort();
    opts?.signal?.addEventListener('abort', onAbort, { once: true });
    try {
      const res = await hubManagementRpc(
        cfg as HubConfig,
        'daemon_provider_snapshot',
        { action: 'hub_read', id: 'hub', provider: { include_secret_refs: true } },
        ctrl.signal,
      );
      if (ctrl.signal.aborted) {
        return hubAuthByScope.get(scopeKey) ?? { status: 'unknown', providers: null, probedAt: 0 };
      }
      if (res.kind === 'forbidden') {
        const entry: CodexHubAuthCacheEntry = { status: 'forbidden', providers: null, probedAt: Date.now() };
        setCodexSourceHubAuth(scopeKey, entry);
        return entry;
      }
      if (res.kind !== 'payload') {
        const entry: CodexHubAuthCacheEntry = { status: 'error', providers: null, probedAt: Date.now() };
        setCodexSourceHubAuth(scopeKey, entry);
        return entry;
      }
      const parsed = parseWizardHubProviders(res.value, cfg.networkId ?? '');
      if (parsed === null) {
        const entry: CodexHubAuthCacheEntry = { status: 'error', providers: null, probedAt: Date.now() };
        setCodexSourceHubAuth(scopeKey, entry);
        return entry;
      }
      const entry: CodexHubAuthCacheEntry = { status: 'allowed', providers: parsed, probedAt: Date.now() };
      setCodexSourceHubAuth(scopeKey, entry);
      return entry;
    } catch {
      const entry: CodexHubAuthCacheEntry = { status: 'error', providers: null, probedAt: Date.now() };
      setCodexSourceHubAuth(scopeKey, entry);
      return entry;
    } finally {
      opts?.signal?.removeEventListener('abort', onAbort);
    }
  })();
  hubAuthInFlight.set(scopeKey, run);
  void run.finally(() => {
    if (hubAuthInFlight.get(scopeKey) === run) {
      hubAuthInFlight.delete(scopeKey);
    }
  });
  return run;
}

function emitSwitchChange(): void {
  for (const fn of switchListeners) {
    try { fn(); } catch { /* ignore listener errors */ }
  }
}

export function subscribeCodexSourceSwitch(listener: () => void): () => void {
  switchListeners.add(listener);
  return () => { switchListeners.delete(listener); };
}

export function getCodexSourceSwitchState(scopeKey: string): CodexSourceSwitchPhase {
  if (!scopeKey) return { kind: 'idle' };
  return switchStatesByScope.get(scopeKey) ?? { kind: 'idle' };
}

export function setCodexSourceSwitchState(scopeKey: string, next: CodexSourceSwitchPhase): void {
  if (!scopeKey) return;
  if (next.kind === 'idle') {
    switchStatesByScope.delete(scopeKey);
  } else {
    switchStatesByScope.set(scopeKey, next);
  }
  emitSwitchChange();
}

export function clearCodexSourceSwitchState(scopeKey: string): void {
  if (!scopeKey) return;
  if (switchStatesByScope.delete(scopeKey)) {
    emitSwitchChange();
  }
}

export function resetCodexSourceSwitchStoreForTests(): void {
  switchStatesByScope.clear();
  officialModelsByScope.clear();
  hubAuthByScope.clear();
  hubAuthInFlight.clear();
  nextWriteGenCounter = 0;
  emitSwitchChange();
  emitHubAuthChange();
}

export function isCodexSourceWriteLocked(scopeKey: string): boolean {
  const st = getCodexSourceSwitchState(scopeKey);
  return st.kind === 'switching' || st.kind === 'pending_idle' || st.kind === 'unconfirmed';
}

export function cacheOfficialCodexModels(
  scopeKey: string,
  source: CodexModelSourceSnapshot | null,
  models: readonly string[] | null | undefined,
  efforts?: readonly string[] | null | undefined,
): void {
  if (!scopeKey || source?.kind !== 'official_account') return;
  const cleaned = (models ?? []).filter((m): m is string => typeof m === 'string' && m.trim().length > 0).map(m => m.trim());
  if (cleaned.length === 0) return;
  const key = codexCatalogCacheKey(scopeKey, source);
  const cleanedEfforts = (efforts ?? []).filter((e): e is string => typeof e === 'string' && e.trim().length > 0);
  officialModelsByScope.set(key, { models: cleaned, efforts: cleanedEfforts });
}

export function getCachedOfficialCodexModels(
  scopeKey: string,
): { models: string[]; efforts: string[] } | null {
  if (!scopeKey) return null;
  return officialModelsByScope.get(`${scopeKey}|official_account`) ?? null;
}

/**
 * Observe a freshly fetched node config/snapshot against any active `pending_idle` or `unconfirmed`
 * switch in this scope. Only clears the lock once snapshot confirms `(source, provider_id, model, generation)`.
 */
export function reconcileCodexSourceSnapshot(
  scopeKey: string,
  snapshotSource: CodexModelSourceSnapshot | null,
  snapshotEffectiveModel?: string | null,
): boolean {
  const cur = getCodexSourceSwitchState(scopeKey);
  if (cur.kind !== 'pending_idle' && cur.kind !== 'unconfirmed') return false;
  // NEVER passively unlock or move checkmark unless this write's terminal success receipt was already verified!
  if (cur.receiptVerified !== true) return false;
  const confirmed = confirmCodexSourceSnapshot({
    targetKind: cur.targetKind,
    targetProviderId: cur.targetProviderId,
    targetModel: cur.targetModel,
    previousSource: cur.previousSource,
    expectedGeneration: cur.expectedGeneration,
    snapshotSource,
    snapshotEffectiveModel,
  });
  if (confirmed) {
    setCodexSourceSwitchState(scopeKey, { kind: 'idle' });
    return true;
  }
  return false;
}

export interface ExecuteCodexSourceSwitchParams {
  cfg: Pick<HubConfig, 'serverUrl' | 'token' | 'networkId' | 'profileId'>;
  nodeId: string;
  targetKind: CodexModelSourceKind;
  /** Required when `targetKind === 'hub_provider'`. */
  targetProviderId?: string | null;
  targetProviderLabel?: string | null;
  /** Optional when returning to `official_account` (omitting lets `agent-node` restore `lastOfficialModel`). */
  targetModel?: string | null;
  previousSource: CodexModelSourceSnapshot | null;
  previousModel: string | null;
  /** Read back latest node snapshot (config + node) for post-ACK confirmation. */
  readSnapshot: () => Promise<{ source: CodexModelSourceSnapshot | null; effectiveModel: string | null; config?: NodeConfigRead | null } | null>;
  /** Called once switch is confirmed with the readback config/snapshot so UI updates model/effort/quota. */
  onConfirmed?: (readback: { source: CodexModelSourceSnapshot | null; effectiveModel: string | null; config?: NodeConfigRead | null }) => void;
  /** Optional external write lock check (e.g. ChatScreen model/variant/agent lock). */
  isExternallyLocked?: () => boolean;
  /** Optional RPC call overrides for unit testing. */
  callOpts?: OpenCodeV2CallOptions;
  /** Poll delays (ms) for post-ACK snapshot verification. */
  verifyDelaysMs?: readonly number[];
  sleep?: (ms: number) => Promise<void>;
}

export type ExecuteCodexSourceSwitchOutcome =
  | { status: 'blocked' }
  | { status: 'confirmed'; requestId: string | null }
  | { status: 'pending_idle'; requestId: string | null }
  | { status: 'unconfirmed'; requestId: string | null; reason: string }
  | { status: 'failed'; error: string; message: string };

function isUncertainRpcError(outcome: { expired?: boolean; networkError?: boolean; error: string; request_id?: string }): boolean {
  if (outcome.expired) return true;
  // Initial POST transport drop (e.g. `Failed to fetch`, reset, offline) may still have reached Hub → MUST enter unconfirmed!
  if (outcome.networkError === true) return true;
  if (outcome.error === 'timeout' || outcome.error === 'request_id_mismatch') return true;
  if (/^HTTP 5\d\d$|^HTTP 429$/i.test(outcome.error)) return true;
  if (/network|failed to fetch|load failed|fetch|timeout|econnreset|socket|abort|5\d\d|网络请求失败/i.test(outcome.error)) return true;
  return false;
}

/**
 * Execute a Codex model-source switch (Official ↔ Global Provider) with:
 *   - Scoped single-in-flight lock + writeGen guard
 *   - Atomic `apply_hub_provider` (provider + model) or lossless `delete_custom_provider`
 *   - Handling of `reloaded`, `pending_idle`, explicit failure, timeout/5xx, wrong-ID, and snapshot confirmation
 */
export async function executeCodexModelSourceSwitch(
  params: ExecuteCodexSourceSwitchParams,
): Promise<ExecuteCodexSourceSwitchOutcome> {
  const scopeKey = codexModelSourceScopeKey(params.cfg, params.nodeId);
  if (isCodexSourceWriteLocked(scopeKey) || params.isExternallyLocked?.()) {
    return { status: 'blocked' };
  }

  const targetProviderId = params.targetKind === 'hub_provider'
    ? (params.targetProviderId ?? '').trim() || null
    : null;
  const targetModel = (params.targetModel ?? '').trim() || null;

  if (params.targetKind === 'hub_provider' && (!targetProviderId || !targetModel)) {
    return { status: 'failed', error: 'invalid_target', message: '未切换，请重试' };
  }

  const deleteProviderId = params.previousSource?.kind === 'hub_provider'
    ? (params.previousSource.provider_id ?? '').trim()
    : '';
  if (params.targetKind === 'official_account' && !deleteProviderId) {
    return { status: 'failed', error: 'no_active_provider', message: '未切换，请重试' };
  }

  const writeGen = ++nextWriteGenCounter;
  let capturedRequestId: string | null = null;
  const sleep = params.sleep ?? ((ms: number) => new Promise<void>(resolve => setTimeout(resolve, ms)));

  setCodexSourceSwitchState(scopeKey, {
    kind: 'switching',
    scopeKey,
    writeGen,
    targetKind: params.targetKind,
    targetProviderId,
    targetProviderLabel: params.targetProviderLabel ?? null,
    targetModel,
    previousSource: params.previousSource,
    previousModel: params.previousModel,
    requestId: null,
    startedAt: Date.now(),
  });

  const isStillCurrent = () => {
    const cur = getCodexSourceSwitchState(scopeKey);
    return cur.kind !== 'idle' && cur.writeGen === writeGen;
  };

  const rpcOpts: OpenCodeV2CallOptions = {
    ...params.callOpts,
    onRequestId: reqId => {
      capturedRequestId = reqId;
      params.callOpts?.onRequestId?.(reqId);
      if (isStillCurrent()) {
        const cur = getCodexSourceSwitchState(scopeKey);
        if (cur.kind === 'switching') {
          setCodexSourceSwitchState(scopeKey, { ...cur, requestId: reqId });
        }
      }
    },
  };

  let outcome: Awaited<ReturnType<typeof applyHubProviderToOpenCodeV2>> | Awaited<ReturnType<typeof deleteOpenCodeV2CustomProvider>>;
  if (params.targetKind === 'hub_provider') {
    outcome = await applyHubProviderToOpenCodeV2(
      params.cfg,
      params.nodeId,
      { hubProviderId: targetProviderId!, model: targetModel! },
      rpcOpts,
    );
  } else {
    outcome = await deleteOpenCodeV2CustomProvider(
      params.cfg,
      params.nodeId,
      { providerID: deleteProviderId, ...(targetModel ? { model: targetModel } : {}) },
      rpcOpts,
    );
  }

  if (!isStillCurrent()) {
    return { status: 'blocked' };
  }

  if (!outcome.ok) {
    const reqId = outcome.request_id ?? capturedRequestId;
    if (isUncertainRpcError({ ...outcome, request_id: reqId ?? undefined })) {
      const reason = '尚未确认 · 刷新状态';
      setCodexSourceSwitchState(scopeKey, {
        kind: 'unconfirmed',
        scopeKey,
        writeGen,
        targetKind: params.targetKind,
        targetProviderId,
        targetProviderLabel: params.targetProviderLabel ?? null,
        targetModel,
        previousSource: params.previousSource,
        previousModel: params.previousModel,
        requestId: reqId,
        receiptVerified: false,
        expectedGeneration: params.previousSource?.generation != null ? params.previousSource.generation + 1 : null,
        reason,
      });
      return { status: 'unconfirmed', requestId: reqId, reason };
    }
    const msg = '未切换，请重试';
    setCodexSourceSwitchState(scopeKey, {
      kind: 'failed',
      scopeKey,
      writeGen,
      targetKind: params.targetKind,
      targetProviderId,
      targetProviderLabel: params.targetProviderLabel ?? null,
      targetModel,
      errorCode: outcome.error,
      message: msg,
    });
    return { status: 'failed', error: outcome.error, message: msg };
  }

  // Request succeeded — verify request_id consistency
  if (capturedRequestId && outcome.request_id !== capturedRequestId) {
    const reason = '尚未确认 · 刷新状态';
    setCodexSourceSwitchState(scopeKey, {
      kind: 'unconfirmed',
      scopeKey,
      writeGen,
      targetKind: params.targetKind,
      targetProviderId,
      targetProviderLabel: params.targetProviderLabel ?? null,
      targetModel,
      previousSource: params.previousSource,
      previousModel: params.previousModel,
      requestId: capturedRequestId,
      receiptVerified: false,
      expectedGeneration: params.previousSource?.generation != null ? params.previousSource.generation + 1 : null,
      reason,
    });
    return { status: 'unconfirmed', requestId: capturedRequestId, reason };
  }

  const res = outcome.result as ApplyHubProviderResult | DeleteCustomProviderResult;
  const ackSource = sanitizeCodexModelSource(res?.activeSource);
  const ackGen = typeof res?.generation === 'number' && Number.isFinite(res.generation)
    ? res.generation
    : (ackSource?.generation ?? null);
  const expectedGeneration = ackGen !== null
    ? ackGen
    : (params.previousSource?.generation != null ? params.previousSource.generation + 1 : null);
  const reloadState = typeof res?.reloadState === 'string' ? res.reloadState : null;

  // Busy node: reload deferred until active turn finishes → keep original checkmark, mark `本轮结束后生效`.
  if (reloadState === 'pending_idle' || ackSource?.pending === true) {
    setCodexSourceSwitchState(scopeKey, {
      kind: 'pending_idle',
      scopeKey,
      writeGen,
      targetKind: params.targetKind,
      targetProviderId,
      targetProviderLabel: params.targetProviderLabel ?? null,
      targetModel,
      previousSource: params.previousSource,
      previousModel: params.previousModel,
      requestId: outcome.request_id,
      receiptVerified: true,
      expectedGeneration,
      message: '本轮结束后生效',
    });
    return { status: 'pending_idle', requestId: outcome.request_id };
  }

  // Post-reload snapshot readback verification: ONLY confirm after snapshot proves target source + model + generation.
  const delays = params.verifyDelaysMs ?? [0, 350, 750];
  let lastReadback: { source: CodexModelSourceSnapshot | null; effectiveModel: string | null; config?: NodeConfigRead | null } | null = null;
  for (let i = 0; i < delays.length; i += 1) {
    if (delays[i] > 0) await sleep(delays[i]);
    if (!isStillCurrent()) return { status: 'blocked' };
    try {
      lastReadback = await params.readSnapshot();
    } catch {
      lastReadback = null;
    }
    if (!isStillCurrent()) return { status: 'blocked' };
    if (lastReadback && confirmCodexSourceSnapshot({
      targetKind: params.targetKind,
      targetProviderId,
      targetModel,
      previousSource: params.previousSource,
      expectedGeneration,
      snapshotSource: lastReadback.source,
      snapshotEffectiveModel: lastReadback.effectiveModel,
    })) {
      setCodexSourceSwitchState(scopeKey, { kind: 'idle' });
      params.onConfirmed?.(lastReadback);
      return { status: 'confirmed', requestId: outcome.request_id };
    }
  }

  // Accepted/reloaded ACK returned (receiptVerified=true), but post-reload snapshot hasn't confirmed yet → `尚未确认 · 刷新状态`.
  const reason = '尚未确认 · 刷新状态';
  setCodexSourceSwitchState(scopeKey, {
    kind: 'unconfirmed',
    scopeKey,
    writeGen,
    targetKind: params.targetKind,
    targetProviderId,
    targetProviderLabel: params.targetProviderLabel ?? null,
    targetModel,
    previousSource: params.previousSource,
    previousModel: params.previousModel,
    requestId: outcome.request_id,
    receiptVerified: true,
    expectedGeneration,
    reason,
  });
  return { status: 'unconfirmed', requestId: outcome.request_id, reason };
}

/**
 * Read-only verification for `尚未确认 · 刷新状态` or `本轮结束后生效`.
 * NEVER submits a new POST; when `requestId` exists, MUST verify that exact `requestId`'s
 * terminal `succeeded` receipt BEFORE trusting any snapshot readback!
 */
export async function refreshCodexModelSourceSwitch(params: {
  cfg: Pick<HubConfig, 'serverUrl' | 'token' | 'networkId' | 'profileId'>;
  nodeId: string;
  readSnapshot: () => Promise<{ source: CodexModelSourceSnapshot | null; effectiveModel: string | null; config?: NodeConfigRead | null } | null>;
  onConfirmed?: (readback: { source: CodexModelSourceSnapshot | null; effectiveModel: string | null; config?: NodeConfigRead | null }) => void;
  fetchImpl?: OpenCodeV2CallOptions['fetchImpl'];
}): Promise<'confirmed' | 'failed' | 'still_pending'> {
  const scopeKey = codexModelSourceScopeKey(params.cfg, params.nodeId);
  const cur = getCodexSourceSwitchState(scopeKey);
  if (cur.kind !== 'unconfirmed' && cur.kind !== 'pending_idle') {
    await params.readSnapshot().catch(() => null);
    return 'confirmed';
  }
  const writeGen = cur.writeGen;
  const stillSame = () => {
    const now = getCodexSourceSwitchState(scopeKey);
    return now.kind !== 'idle' && now.writeGen === writeGen;
  };

  let expectedGen = cur.expectedGeneration;
  let receiptVerified = cur.receiptVerified === true;

  if (cur.requestId && !receiptVerified) {
    const polled = await pollOpenCodeV2ProviderRequest<ApplyHubProviderResult | DeleteCustomProviderResult>(
      params.cfg,
      params.nodeId,
      cur.requestId,
      { waitMs: 1_500, fetchImpl: params.fetchImpl },
    );
    if (!stillSame()) return 'still_pending';
    if (polled.kind === 'failed') {
      setCodexSourceSwitchState(scopeKey, {
        kind: 'failed',
        scopeKey,
        writeGen,
        targetKind: cur.targetKind,
        targetProviderId: cur.targetProviderId,
        targetProviderLabel: cur.targetProviderLabel,
        targetModel: cur.targetModel,
        errorCode: polled.error,
        message: '未切换，请重试',
      });
      return 'failed';
    }
    if (polled.kind !== 'succeeded') {
      // mismatch / pending / transient / unsupported → NEVER unlock from a coincidentally matching snapshot!
      return 'still_pending';
    }
    receiptVerified = true;
    const ackSource = sanitizeCodexModelSource(polled.result?.activeSource);
    const ackGen = typeof polled.result?.generation === 'number' && Number.isFinite(polled.result.generation)
      ? polled.result.generation
      : (ackSource?.generation ?? null);
    if (ackGen !== null) expectedGen = ackGen;
    if (polled.result?.reloadState === 'pending_idle' || ackSource?.pending === true) {
      setCodexSourceSwitchState(scopeKey, {
        kind: 'pending_idle',
        scopeKey,
        writeGen,
        targetKind: cur.targetKind,
        targetProviderId: cur.targetProviderId,
        targetProviderLabel: cur.targetProviderLabel,
        targetModel: cur.targetModel,
        previousSource: cur.previousSource,
        previousModel: cur.previousModel,
        requestId: cur.requestId,
        receiptVerified: true,
        expectedGeneration: expectedGen,
        message: '本轮结束后生效',
      });
    } else {
      setCodexSourceSwitchState(scopeKey, {
        kind: 'unconfirmed',
        scopeKey,
        writeGen,
        targetKind: cur.targetKind,
        targetProviderId: cur.targetProviderId,
        targetProviderLabel: cur.targetProviderLabel,
        targetModel: cur.targetModel,
        previousSource: cur.previousSource,
        previousModel: cur.previousModel,
        requestId: cur.requestId,
        receiptVerified: true,
        expectedGeneration: expectedGen,
        reason: '尚未确认 · 刷新状态',
      });
    }
  }

  // With a tracked requestId, require verified terminal receipt BEFORE checking snapshot.
  if (cur.requestId && !receiptVerified) {
    return 'still_pending';
  }

  const snap = await params.readSnapshot().catch(() => null);
  if (!stillSame()) return 'still_pending';
  // For no-ID transport drops (`cur.requestId === null`), enforce strictly newer generation when previous generation was known.
  const minExpectedGen = expectedGen ?? (cur.previousSource?.generation != null ? cur.previousSource.generation + 1 : null);
  if (snap && confirmCodexSourceSnapshot({
    targetKind: cur.targetKind,
    targetProviderId: cur.targetProviderId,
    targetModel: cur.targetModel,
    previousSource: cur.previousSource,
    expectedGeneration: minExpectedGen,
    snapshotSource: snap.source,
    snapshotEffectiveModel: snap.effectiveModel,
  })) {
    setCodexSourceSwitchState(scopeKey, { kind: 'idle' });
    params.onConfirmed?.(snap);
    return 'confirmed';
  }
  return 'still_pending';
}
