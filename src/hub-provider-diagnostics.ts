// #6103 (parent #6097) — Pure diagnostics, parsers & drift helpers for Hub Global Provider
// connectivity test (/test), cross-runtime bindings (/bindings) and batch sync (/sync).
// Zero React Native imports so all rules are fast and directly unit-testable.
import { isHubProviderProtocol, type HubProviderProtocol, isValidHubProviderModelId, parseHubProvider, type HubProvider, type HubProviderVerification } from './hub-provider-management';

export const HUB_PROVIDER_PROBE_REASONS = [
  'ok',
  'ok_fallback',
  'auth_fail',
  'rate_limit',
  'endpoint_not_found',
  'endpoint_rejected_payload',
  'redirect_forbidden',
  'upstream_5xx',
  'other_4xx',
  'timeout',
  'tls_error',
  'network_error',
  'host_not_allowlisted',
  'ssrf_blocked',
  'provider_key_missing',
] as const;

export type HubProviderProbeReason = (typeof HUB_PROVIDER_PROBE_REASONS)[number];

export interface HubProviderTestProbe {
  protocol?: HubProviderProtocol;
  reachable: boolean;
  endpoint: string;
  http_status: number | null;
  reason: HubProviderProbeReason | string;
}

export interface HubProviderTestResult {
  ok: boolean;
  network_id: string;
  provider_id: string;
  /** Optional revision reported by the Hub (from embedded `provider.revision` or top-level `provider_revision`). */
  provider_revision?: number;
  verification: HubProviderVerification;
  verified_at: number;
  verification_message: string;
  verification_latency_ms: number;
  probe: HubProviderTestProbe;
  provider: HubProvider | null;
  discovered_models?: string[];
}

export type HubProviderDriftState = 'in_sync' | 'outdated' | 'disabled_upstream';

export interface HubProviderBindingRow {
  target_id: string;
  target_kind: 'daemon' | 'node';
  runtime: string;
  alias: string;
  online: boolean;
  provider_revision: number;
  applied_revision: number | null;
  applied_at: number | null;
  status: string;
  last_error: string | null;
  last_request_id: string | null;
  last_attempted_at: number | null;
  drift: HubProviderDriftState;
}

export interface HubProviderBindingsSummary {
  total: number;
  in_sync: number;
  outdated: number;
  disabled_upstream: number;
}

export interface HubProviderBindingsResponse {
  ok: true;
  network_id: string;
  provider_id: string;
  provider_revision: number;
  provider_enabled: boolean;
  summary: HubProviderBindingsSummary;
  bindings: HubProviderBindingRow[];
}

export interface HubProviderSyncItemResult {
  ok: boolean;
  targetId: string;
  targetKind: 'daemon' | 'node' | string;
  runtime: string;
  status?: string;
  requestId?: string;
  appliedRevision?: number;
  error?: string;
}

export interface HubProviderSyncSummary {
  requested: number;
  succeeded: number;
  queued: number;
  failed: number;
}

export interface HubProviderSyncResponse {
  ok: boolean;
  network_id: string;
  provider_id: string;
  provider_revision: number;
  summary: HubProviderSyncSummary;
  results: HubProviderSyncItemResult[];
}

const KNOWN_REASON_SET = new Set<string>(HUB_PROVIDER_PROBE_REASONS);

/** Map a Hub probe.reason code to its i18n translation key. */
export function probeReasonI18nKey(reason: string): string {
  const normalized = typeof reason === 'string' ? reason.trim() : '';
  return KNOWN_REASON_SET.has(normalized)
    ? `hubProvider.probeReason.${normalized}`
    : 'hubProvider.probeReason.unknown';
}

export interface ProbeDiagnosticDisplay {
  tone: 'ok' | 'warn' | 'failed';
  title: string;
  advice: string;
  meta: string;
}

/**
 * Convert a connectivity test probe into human-readable localized title, actionable advice, and concise HTTP/endpoint metadata.
 * Never dumps a raw reason code as the sole explanation.
 */
export function formatProbeDiagnostic(
  probe: HubProviderTestProbe,
  translate: (key: string, values?: Record<string, string | number>) => string,
  fallbackMessage?: string,
  latencyMs?: number | null,
  authoritativeVerification?: HubProviderVerification,
): ProbeDiagnosticDisplay {
  const reason = typeof probe.reason === 'string' ? probe.reason.trim() : '';
  const isOk = authoritativeVerification !== undefined
    ? authoritativeVerification === 'verified'
    : (probe.reachable === true || reason === 'ok' || reason === 'ok_fallback');
  const isNotChecked = authoritativeVerification !== undefined
    ? authoritativeVerification === 'not_checked'
    : (!isOk && reason === 'host_not_allowlisted');
  const isWarn = !isOk && (isNotChecked || reason === 'rate_limit' || reason === 'timeout' || reason === 'host_not_allowlisted');
  const tone: 'ok' | 'warn' | 'failed' = isOk ? 'ok' : isWarn ? 'warn' : 'failed';
  const conflictingOkReason = !isOk && (reason === 'ok' || reason === 'ok_fallback');
  const key = conflictingOkReason ? 'hubProvider.probeReason.unknown' : probeReasonI18nKey(reason);
  const translated = translate(key, {
    endpoint: probe.endpoint || '/',
    status: probe.http_status ?? '—',
  });
  const advice = conflictingOkReason
    ? (fallbackMessage?.trim() || translated)
    : (translated !== key ? translated : (fallbackMessage?.trim() || translate('hubProvider.probeReason.unknown')));
  const title = isOk
    ? (typeof latencyMs === 'number' && Number.isFinite(latencyMs)
      ? translate('hubProvider.verification.verifiedWithLatency', { ms: Math.round(latencyMs) })
      : translate('hubProvider.verification.verified'))
    : isNotChecked
      ? translate('hubProvider.verification.not_checked')
      : translate('hubProvider.verification.failed');
  const metaParts: string[] = [];
  if (typeof probe.http_status === 'number' && Number.isFinite(probe.http_status)) {
    metaParts.push(`HTTP ${probe.http_status}`);
  }
  if (probe.endpoint?.trim()) {
    metaParts.push(probe.endpoint.trim());
  }
  if (typeof latencyMs === 'number' && Number.isFinite(latencyMs) && latencyMs >= 0) {
    metaParts.push(`${Math.round(latencyMs)}ms`);
  }
  return { tone, title, advice, meta: metaParts.join(' · ') };
}

/** Derive consistent verification badge state for catalog cards and details. */
export function verificationBadgeInfo(
  provider: Pick<HubProvider, 'verification' | 'verification_latency_ms' | 'verified_at' | 'verification_message'>,
): { status: HubProviderVerification; latencyMs: number | null; message: string | null } {
  const status: HubProviderVerification = provider.verification === 'verified' || provider.verification === 'failed'
    ? provider.verification
    : 'not_checked';
  const latencyMs = status === 'verified'
    && typeof provider.verification_latency_ms === 'number'
    && Number.isFinite(provider.verification_latency_ms)
    && provider.verification_latency_ms >= 0
    ? Math.round(provider.verification_latency_ms)
    : null;
  const message = typeof provider.verification_message === 'string' && provider.verification_message.trim()
    ? provider.verification_message.trim()
    : null;
  return { status, latencyMs, message };
}

function isObject(v: unknown): v is Record<string, any> {
  return !!v && typeof v === 'object' && !Array.isArray(v);
}

function sanitizeDiscoveredModels(raw: unknown): string[] | undefined {
  if (!Array.isArray(raw) || raw.length === 0) return undefined;
  const seen = new Set<string>();
  const out: string[] = [];
  for (const item of raw) {
    if (typeof item !== 'string') continue;
    const trimmed = item.trim();
    if (!trimmed || seen.has(trimmed) || !isValidHubProviderModelId(trimmed)) continue;
    seen.add(trimmed);
    out.push(trimmed);
    if (out.length >= 200) break;
  }
  return out.length > 0 ? out : undefined;
}

export function parseHubProviderTestResult(
  value: unknown,
  expectedNetworkId: string,
  expectedProviderId: string,
): HubProviderTestResult | null {
  if (!isObject(value)
    || typeof value.ok !== 'boolean'
    || value.network_id !== expectedNetworkId
    || value.provider_id !== expectedProviderId
    || (value.verification !== 'verified' && value.verification !== 'failed' && value.verification !== 'not_checked')
    || typeof value.verified_at !== 'number' || !Number.isFinite(value.verified_at)
    || typeof value.verification_message !== 'string'
    || typeof value.verification_latency_ms !== 'number' || !Number.isFinite(value.verification_latency_ms)
    || !isObject(value.probe)
    || (value.probe.protocol !== undefined && !isHubProviderProtocol(value.probe.protocol))
    || typeof value.probe.reachable !== 'boolean'
    || typeof value.probe.endpoint !== 'string'
    || (value.probe.http_status !== null && (typeof value.probe.http_status !== 'number' || !Number.isFinite(value.probe.http_status)))
    || typeof value.probe.reason !== 'string') {
    return null;
  }
  const hasEmbeddedProvider = value.provider !== undefined && value.provider !== null;
  const provider = hasEmbeddedProvider ? parseHubProvider(value.provider) : null;
  if (hasEmbeddedProvider && (!provider || provider.id !== expectedProviderId)) {
    return null;
  }
  const topRevision = typeof value.provider_revision === 'number' && Number.isSafeInteger(value.provider_revision) && value.provider_revision >= 1
    ? value.provider_revision
    : undefined;
  if (provider && topRevision !== undefined && provider.revision !== topRevision) {
    return null;
  }
  const providerRevision = provider?.revision ?? topRevision;
  const discoveredModels = sanitizeDiscoveredModels(value.discovered_models)
    ?? sanitizeDiscoveredModels(value.probe.discovered_models);
  return {
    ok: value.ok,
    network_id: value.network_id,
    provider_id: value.provider_id,
    ...(providerRevision !== undefined ? { provider_revision: providerRevision } : {}),
    verification: value.verification,
    verified_at: value.verified_at,
    verification_message: value.verification_message,
    verification_latency_ms: Math.max(0, Math.round(value.verification_latency_ms)),
    probe: {
      ...(value.probe.protocol ? { protocol: value.probe.protocol } : {}),
      reachable: value.probe.reachable,
      endpoint: value.probe.endpoint,
      http_status: value.probe.http_status,
      reason: value.probe.reason,
    },
    provider,
    ...(discoveredModels ? { discovered_models: discoveredModels } : {}),
  };
}

/** Map a binding row's runtime + target_kind to a localized human-readable runtime label. */
export function bindingRuntimeLabel(
  runtime: string,
  targetKind: 'daemon' | 'node',
  translate: (key: string) => string,
): string {
  const normalized = typeof runtime === 'string' ? runtime.trim().toLowerCase() : '';
  if (normalized === 'claude-agent-sdk') return translate('hubProvider.runtime.claudeAgentSdk');
  if (normalized === 'opencode-v2') return translate('hubProvider.runtime.opencodeV2');
  if (normalized === 'codex-tui' || normalized === 'codex') {
    return translate(targetKind === 'daemon' ? 'hubProvider.targetKind.daemon' : 'hubProvider.runtime.codex');
  }
  if (normalized) return runtime.trim();
  return translate(targetKind === 'daemon' ? 'hubProvider.targetKind.daemon' : 'hubProvider.targetKind.node');
}

export function summarizeProviderBindings(bindings: readonly Pick<HubProviderBindingRow, 'drift'>[]): HubProviderBindingsSummary {
  let in_sync = 0;
  let outdated = 0;
  let disabled_upstream = 0;
  for (const row of bindings) {
    if (row.drift === 'in_sync') in_sync += 1;
    else if (row.drift === 'outdated') outdated += 1;
    else if (row.drift === 'disabled_upstream') disabled_upstream += 1;
  }
  return { total: bindings.length, in_sync, outdated, disabled_upstream };
}

export function outdatedBindingTargetIds(bindings: readonly Pick<HubProviderBindingRow, 'target_id' | 'drift'>[]): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const b of bindings) {
    if (b.drift === 'outdated' && b.target_id && !seen.has(b.target_id)) {
      seen.add(b.target_id);
      out.push(b.target_id);
    }
  }
  return out;
}

export function parseHubProviderBindings(
  value: unknown,
  expectedNetworkId: string,
  expectedProviderId: string,
): HubProviderBindingsResponse | null {
  if (!isObject(value)
    || value.ok !== true
    || value.network_id !== expectedNetworkId
    || value.provider_id !== expectedProviderId
    || !Number.isSafeInteger(value.provider_revision)
    || typeof value.provider_enabled !== 'boolean'
    || !Array.isArray(value.bindings)) {
    return null;
  }
  const bindings: HubProviderBindingRow[] = [];
  for (const raw of value.bindings) {
    if (!isObject(raw)
      || typeof raw.target_id !== 'string' || !raw.target_id
      || (raw.target_kind !== 'daemon' && raw.target_kind !== 'node')
      || typeof raw.runtime !== 'string'
      || (raw.alias !== null && raw.alias !== undefined && typeof raw.alias !== 'string')
      || typeof raw.online !== 'boolean'
      || !Number.isSafeInteger(raw.provider_revision)
      || (raw.applied_revision !== null && raw.applied_revision !== undefined && !Number.isSafeInteger(raw.applied_revision))
      || (raw.drift !== 'in_sync' && raw.drift !== 'outdated' && raw.drift !== 'disabled_upstream')) {
      return null;
    }
    const cleanAlias = typeof raw.alias === 'string' ? raw.alias.trim() : '';
    bindings.push({
      target_id: raw.target_id,
      target_kind: raw.target_kind,
      runtime: raw.runtime,
      alias: cleanAlias || raw.target_id,
      online: raw.online,
      provider_revision: raw.provider_revision,
      applied_revision: typeof raw.applied_revision === 'number' ? raw.applied_revision : null,
      applied_at: typeof raw.applied_at === 'number' && Number.isFinite(raw.applied_at) ? raw.applied_at : null,
      status: typeof raw.status === 'string' ? raw.status : 'unknown',
      last_error: typeof raw.last_error === 'string' && raw.last_error.trim() ? raw.last_error.trim() : null,
      last_request_id: typeof raw.last_request_id === 'string' ? raw.last_request_id : null,
      last_attempted_at: typeof raw.last_attempted_at === 'number' && Number.isFinite(raw.last_attempted_at) ? raw.last_attempted_at : null,
      drift: raw.drift,
    });
  }
  const computed = summarizeProviderBindings(bindings);
  const summary: HubProviderBindingsSummary = isObject(value.summary)
    && Number.isSafeInteger(value.summary.total)
    && Number.isSafeInteger(value.summary.in_sync)
    && Number.isSafeInteger(value.summary.outdated)
    && Number.isSafeInteger(value.summary.disabled_upstream)
    ? {
        total: value.summary.total,
        in_sync: value.summary.in_sync,
        outdated: value.summary.outdated,
        disabled_upstream: value.summary.disabled_upstream,
      }
    : computed;
  return {
    ok: true,
    network_id: value.network_id,
    provider_id: value.provider_id,
    provider_revision: value.provider_revision,
    provider_enabled: value.provider_enabled,
    summary,
    bindings,
  };
}

export function parseHubProviderSyncResult(
  value: unknown,
  expectedNetworkId: string,
  expectedProviderId: string,
): HubProviderSyncResponse | null {
  if (!isObject(value)
    || typeof value.ok !== 'boolean'
    || value.network_id !== expectedNetworkId
    || value.provider_id !== expectedProviderId
    || !Number.isSafeInteger(value.provider_revision)
    || !isObject(value.summary)
    || !Array.isArray(value.results)) {
    return null;
  }
  const results: HubProviderSyncItemResult[] = [];
  for (const raw of value.results) {
    if (!isObject(raw) || typeof raw.ok !== 'boolean' || typeof raw.targetId !== 'string' || !raw.targetId) {
      return null;
    }
    results.push({
      ok: raw.ok,
      targetId: raw.targetId,
      targetKind: typeof raw.targetKind === 'string' ? raw.targetKind : 'node',
      runtime: typeof raw.runtime === 'string' ? raw.runtime : '',
      ...(typeof raw.status === 'string' ? { status: raw.status } : {}),
      ...(typeof raw.requestId === 'string' ? { requestId: raw.requestId } : {}),
      ...(typeof raw.appliedRevision === 'number' && Number.isSafeInteger(raw.appliedRevision) ? { appliedRevision: raw.appliedRevision } : {}),
      ...(typeof raw.error === 'string' && raw.error.trim() ? { error: raw.error.trim() } : {}),
    });
  }
  const s = value.summary;
  return {
    ok: value.ok,
    network_id: value.network_id,
    provider_id: value.provider_id,
    provider_revision: value.provider_revision,
    summary: {
      requested: Number.isSafeInteger(s.requested) ? s.requested : results.length,
      succeeded: Number.isSafeInteger(s.succeeded) ? s.succeeded : results.filter(r => r.ok && r.status !== 'queued' && r.status !== 'pending').length,
      queued: Number.isSafeInteger(s.queued) ? s.queued : results.filter(r => r.ok && (r.status === 'queued' || r.status === 'pending')).length,
      failed: Number.isSafeInteger(s.failed) ? s.failed : results.filter(r => !r.ok).length,
    },
    results,
  };
}
