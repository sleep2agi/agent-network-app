export const HUB_PROVIDER_PROTOCOLS = [
  'openai-responses',
  'openai-chat-completions',
  'anthropic-messages',
] as const;
export type HubProviderProtocol = (typeof HUB_PROVIDER_PROTOCOLS)[number];
export type HubProviderEndpoints = Partial<Record<HubProviderProtocol, string>>;

export type HubProviderVerification = 'not_checked' | 'verified' | 'failed';
export type HubProvider = { id: string; label: string; enabled: boolean; protocol: HubProviderProtocol; baseUrl: string; models: string[];
  endpoints?: HubProviderEndpoints;
  revision: number; updated_at: number; source: 'hub'; credential_present: boolean; verification: HubProviderVerification;
  verified_at?: number; verification_message?: string; verification_latency_ms?: number;
  compatible_runtimes: string[]; secret_key_ref?: string };
export type HubProviderForm = { id: string; label: string; enabled: boolean; protocol: HubProviderProtocol; baseUrl: string; models: string; endpoints?: HubProviderEndpoints; key: string; revision: number; secretKeyRef?: string };
export const EMPTY_HUB_PROVIDER: HubProviderForm = { id: '', label: '', enabled: true, protocol: 'openai-responses', baseUrl: '', models: '', key: '', revision: 0 };

export function isHubProviderProtocol(raw: unknown): raw is HubProviderProtocol {
  return typeof raw === 'string' && (HUB_PROVIDER_PROTOCOLS as readonly string[]).includes(raw);
}

/** Validate a secondary protocol endpoint URL (aligned with Hub #6257: HTTPS, no creds/query/hash, port empty or 443). */
export function isValidHubProviderSecondaryEndpointUrl(raw: unknown): raw is string {
  if (typeof raw !== 'string') return false;
  const trimmed = raw.trim();
  if (!trimmed || trimmed.length > 2048 || /[\s\x00-\x1f\x7f]/.test(trimmed)) return false;
  try {
    const u = new URL(trimmed);
    if (u.protocol !== 'https:' || u.username || u.password || u.search || u.hash) return false;
    if (u.port && u.port !== '443') return false;
    return true;
  } catch {
    return false;
  }
}

/** Default companion protocol edited in Advanced Settings for a given primary protocol (#6258). */
export function secondaryProtocolForPrimary(primary: HubProviderProtocol): HubProviderProtocol {
  return primary === 'anthropic-messages' ? 'openai-chat-completions' : 'anthropic-messages';
}

/** Switch the probe/default protocol without moving a URL to a different API. */
export function switchHubProviderProtocol(form: HubProviderForm, protocol: HubProviderProtocol): HubProviderForm {
  if (form.protocol === protocol) return form;
  const map = getHubProviderEndpointsMap(form);
  if (Object.keys(map).length < 2 && !map[protocol]) return { ...form, protocol };
  // No configured URL for the new protocol? Ask for it instead of guessing a path.
  return { ...form, protocol, baseUrl: map[protocol] ?? '', endpoints: map };
}

export const HUB_PROTOCOL_LABELS = {
  'openai-responses': 'OpenAI Responses',
  'openai-chat-completions': 'OpenAI Chat Completions',
  'anthropic-messages': 'Anthropic Messages',
} satisfies Record<HubProviderProtocol, string>;

// Where the service name already labels a tile, retain both OpenAI API names.
export const HUB_PROTOCOL_SHORT_LABELS = {
  'openai-responses': 'Responses',
  'openai-chat-completions': 'Chat Completions',
  'anthropic-messages': 'Messages',
} satisfies Record<HubProviderProtocol, string>;

/** Build effective protocol -> baseUrl map with top-level `(protocol, baseUrl)` authoritative. */
export function getHubProviderEndpointsMap(provider: {
  protocol: HubProviderProtocol;
  baseUrl?: string;
  endpoints?: HubProviderEndpoints | null;
}): HubProviderEndpoints {
  const out: HubProviderEndpoints = {};
  if (provider.endpoints && typeof provider.endpoints === 'object' && !Array.isArray(provider.endpoints)) {
    for (const proto of HUB_PROVIDER_PROTOCOLS) {
      const candidate = provider.endpoints[proto];
      if (typeof candidate === 'string' && candidate.trim()) {
        out[proto] = candidate.trim();
      }
    }
  }
  if (isHubProviderProtocol(provider.protocol) && typeof provider.baseUrl === 'string' && provider.baseUrl.trim()) {
    out[provider.protocol] = provider.baseUrl.trim();
  }
  return out;
}

/** All protocols supported by a Hub Provider (primary first, then secondary endpoints in canonical order). */
export function listHubProviderSupportedProtocols(provider: {
  protocol: HubProviderProtocol;
  baseUrl?: string;
  endpoints?: HubProviderEndpoints | null;
}): HubProviderProtocol[] {
  const map = getHubProviderEndpointsMap(provider);
  const out: HubProviderProtocol[] = [];
  if (isHubProviderProtocol(provider.protocol)) {
    out.push(provider.protocol);
  }
  for (const proto of HUB_PROVIDER_PROTOCOLS) {
    if (map[proto] && !out.includes(proto)) {
      out.push(proto);
    }
  }
  return out;
}

/** True when a Hub Provider supports `protocol` via either its primary protocol or a configured secondary endpoint. */
export function providerSupportsProtocol(
  provider: { protocol: HubProviderProtocol; baseUrl?: string; endpoints?: HubProviderEndpoints | null },
  protocol: HubProviderProtocol,
): boolean {
  if (provider.protocol === protocol) return true;
  const candidate = provider.endpoints?.[protocol];
  return typeof candidate === 'string' && candidate.trim().length > 0;
}

/** True when a Hub Provider covers both OpenAI (`openai-responses` or `openai-chat-completions`) and Anthropic (`anthropic-messages`). */
export function providerHasDualOpenAiAndAnthropic(
  provider: { protocol: HubProviderProtocol; baseUrl?: string; endpoints?: HubProviderEndpoints | null },
): boolean {
  const hasOpenAi =
    providerSupportsProtocol(provider, 'openai-responses')
    || providerSupportsProtocol(provider, 'openai-chat-completions');
  return hasOpenAi && providerSupportsProtocol(provider, 'anthropic-messages');
}

/** Resolve the exact base URL for a requested protocol on a Hub Provider, or `null` if unsupported. */
export function resolveHubProviderEndpointForProtocol(
  provider: { protocol: HubProviderProtocol; baseUrl: string; endpoints?: HubProviderEndpoints | null },
  protocol: HubProviderProtocol,
): string | null {
  if (provider.protocol === protocol) {
    const trimmed = provider.baseUrl.trim();
    return trimmed || null;
  }
  const secondary = provider.endpoints?.[protocol];
  if (typeof secondary === 'string' && secondary.trim()) {
    return secondary.trim();
  }
  return null;
}

/** Exact equality comparison for normalized optional `endpoints` maps. */
export function hubProviderEndpointsEqual(
  a: HubProviderEndpoints | undefined | null,
  b: HubProviderEndpoints | undefined | null,
): boolean {
  for (const proto of HUB_PROVIDER_PROTOCOLS) {
    const va = typeof a?.[proto] === 'string' && a[proto]!.trim() ? a[proto]!.trim() : undefined;
    const vb = typeof b?.[proto] === 'string' && b[proto]!.trim() ? b[proto]!.trim() : undefined;
    if (va !== vb) return false;
  }
  return true;
}

/**
 * True when any configured secondary endpoint in `next` introduces an HTTP(S) origin that was not
 * already authorized by `previous` (mirrors Hub #6257 cross-origin edit credential guard).
 */
export function hasNewCrossOriginHubProviderEndpoint(
  previous: { protocol: HubProviderProtocol; baseUrl: string; endpoints?: HubProviderEndpoints | null },
  next: { protocol: HubProviderProtocol; baseUrl: string; endpoints?: HubProviderEndpoints | null },
): boolean {
  const allowedOrigins = new Set<string>();
  const prevMap = getHubProviderEndpointsMap(previous);
  for (const proto of HUB_PROVIDER_PROTOCOLS) {
    const prevUrl = prevMap[proto];
    if (!prevUrl) continue;
    try {
      allowedOrigins.add(new URL(prevUrl).origin);
    } catch {}
  }
  const nextMap = getHubProviderEndpointsMap(next);
  for (const proto of HUB_PROVIDER_PROTOCOLS) {
    const nextUrl = nextMap[proto];
    if (!nextUrl || nextUrl === prevMap[proto]) continue;
    try {
      if (!allowedOrigins.has(new URL(nextUrl).origin)) return true;
    } catch {
      return true;
    }
  }
  return false;
}

function normalizeFormEndpoints(
  primaryProtocol: HubProviderProtocol,
  primaryBaseUrl: string,
  rawEndpoints: HubProviderEndpoints | undefined,
): { ok: true; endpoints?: HubProviderEndpoints } | { ok: false } {
  if (rawEndpoints === undefined) return { ok: true, endpoints: undefined };
  if (!rawEndpoints || typeof rawEndpoints !== 'object' || Array.isArray(rawEndpoints)) return { ok: false };
  const secondary: HubProviderEndpoints = {};
  let hasSecondary = false;
  for (const [key, rawVal] of Object.entries(rawEndpoints)) {
    if (!isHubProviderProtocol(key)) return { ok: false };
    if (rawVal === undefined) continue;
    if (typeof rawVal !== 'string') return { ok: false };
    const trimmed = rawVal.trim();
    if (!trimmed) continue;
    if (key === primaryProtocol) continue;
    if (!isValidHubProviderSecondaryEndpointUrl(trimmed)) return { ok: false };
    secondary[key] = trimmed;
    hasSecondary = true;
  }
  if (!hasSecondary) return { ok: true, endpoints: undefined };
  const normalized: HubProviderEndpoints = {};
  for (const proto of HUB_PROVIDER_PROTOCOLS) {
    if (proto === primaryProtocol) {
      normalized[proto] = primaryBaseUrl;
    } else if (secondary[proto]) {
      normalized[proto] = secondary[proto];
    }
  }
  return { ok: true, endpoints: normalized };
}

function parseWireEndpoints(
  primaryProtocol: HubProviderProtocol,
  primaryBaseUrl: string,
  rawEndpoints: unknown,
): { ok: true; endpoints?: HubProviderEndpoints } | { ok: false } {
  if (rawEndpoints === undefined) return { ok: true, endpoints: undefined };
  if (!rawEndpoints || typeof rawEndpoints !== 'object' || Array.isArray(rawEndpoints)) return { ok: false };
  const record = rawEndpoints as Record<string, unknown>;
  const keys = Object.keys(record);
  if (keys.length === 0) return { ok: true, endpoints: undefined };
  const secondary: HubProviderEndpoints = {};
  let hasSecondary = false;
  for (const key of keys) {
    if (!isHubProviderProtocol(key)) return { ok: false };
    const val = record[key];
    if (typeof val !== 'string' || !val || val.length > 2048 || /[\s\x00-\x1f\x7f]/.test(val)) return { ok: false };
    if (key === primaryProtocol) {
      if (val !== primaryBaseUrl) return { ok: false };
      continue;
    }
    if (!isValidHubProviderSecondaryEndpointUrl(val)) return { ok: false };
    secondary[key] = val;
    hasSecondary = true;
  }
  if (!hasSecondary) return { ok: true, endpoints: undefined };
  const normalized: HubProviderEndpoints = {};
  for (const proto of HUB_PROVIDER_PROTOCOLS) {
    if (proto === primaryProtocol) {
      normalized[proto] = primaryBaseUrl;
    } else if (secondary[proto]) {
      normalized[proto] = secondary[proto];
    }
  }
  return { ok: true, endpoints: normalized };
}

const INVISIBLE_EDGE_RE = /^[\s\u200B-\u200F\u202A-\u202E\u2060\uFEFF]+|[\s\u200B-\u200F\u202A-\u202E\u2060\uFEFF]+$/g;

/** Strip leading/trailing whitespace, newlines and invisible paste artifacts (BOM/ZWSP) from an API key without touching interior characters. */
export function sanitizeHubProviderKey(raw: string): string {
  return typeof raw === 'string' ? raw.replace(INVISIBLE_EDGE_RE, '') : '';
}
const HUB_PROVIDER_MODEL_RE = /^[A-Za-z0-9][A-Za-z0-9._:-]*(?:\/[A-Za-z0-9][A-Za-z0-9._:-]*)*$/;

/** Validate a Hub Provider model ID (supports slash namespaces like `anthropic/claude-sonnet-4-5` while blocking leading/trailing `/`, `//`, `..`, whitespace and control chars). */
export function isValidHubProviderModelId(model: string): boolean {
  return typeof model === 'string'
    && model.length > 0
    && model.length <= 100
    && !model.includes('..')
    && !/[\x00-\x1f\x7f\s]/.test(model)
    && HUB_PROVIDER_MODEL_RE.test(model);
}

/** Parse comma/newline-separated model text into a deduplicated ordered list. */
export function parseHubProviderModelsInput(raw: string): string[] {
  if (typeof raw !== 'string') return [];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const part of raw.split(/[,，\n]/)) {
    const trimmed = part.trim();
    if (!trimmed || seen.has(trimmed)) continue;
    seen.add(trimmed);
    out.push(trimmed);
  }
  return out;
}

/** Toggle a valid model ID inside a comma-separated form models string while preserving existing order. */
export function toggleHubProviderModel(rawModels: string, modelId: string): string {
  const clean = typeof modelId === 'string' ? modelId.trim() : '';
  if (!isValidHubProviderModelId(clean)) return rawModels;
  const current = parseHubProviderModelsInput(rawModels);
  const next = current.includes(clean)
    ? current.filter(m => m !== clean)
    : [...current, clean];
  return next.join(', ');
}

export function hubProviderInput(form: HubProviderForm) {
  const models = form.models.split(/[,，\n]/).map(m => m.trim()).filter(Boolean);
  const cleanKey = sanitizeHubProviderKey(form.key);
  if (!/^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/.test(form.id) || !form.label.trim() || form.label.length > 100
    || /[\x00-\x1f\x7f]/.test(form.label) || !models.length || models.length > 200 || new Set(models).size !== models.length
    || models.some(m => !isValidHubProviderModelId(m))
    || !['openai-responses', 'openai-chat-completions', 'anthropic-messages'].includes(form.protocol)
    || !Number.isSafeInteger(form.revision) || form.revision < 0 || (!form.revision && !cleanKey && !form.secretKeyRef)
    || (form.secretKeyRef !== undefined && (!/^[A-Z][A-Z0-9_]{0,63}$/.test(form.secretKeyRef) || !!cleanKey))
    || (cleanKey && (cleanKey.length > 8192 || /[\s\x00-\x1f\x7f]/.test(cleanKey)))) return null;
  const trimmedBaseUrl = form.baseUrl.trim();
  try { const u = new URL(trimmedBaseUrl); if (!['https:', 'http:'].includes(u.protocol) || u.username || u.password || u.search || u.hash) return null; }
  catch { return null; }
  const normalizedEndpoints = normalizeFormEndpoints(form.protocol, trimmedBaseUrl, form.endpoints);
  if (!normalizedEndpoints.ok) return null;
  return { id: form.id, label: form.label.trim(), enabled: form.enabled, protocol: form.protocol,
    baseUrl: trimmedBaseUrl, models, ...(normalizedEndpoints.endpoints ? { endpoints: normalizedEndpoints.endpoints } : {}),
    ...(cleanKey ? { key: cleanKey } : {}), ...(form.secretKeyRef ? { secretKeyRef: form.secretKeyRef } : {}) };
}
export function parseHubProvider(value: any): HubProvider | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)
    || typeof value.id !== 'string' || typeof value.label !== 'string' || typeof value.baseUrl !== 'string'
    || Object.keys(value).some(k => !['id','label','enabled','protocol','baseUrl','models','endpoints','revision','updated_at','source','credential_present','verification','verified_at','verification_message','verification_latency_ms','compatible_runtimes','secret_key_ref'].includes(k))
    || (value.secret_key_ref !== undefined && (typeof value.secret_key_ref !== 'string' || !/^[A-Z][A-Z0-9_]{0,63}$/.test(value.secret_key_ref)))
    || !Number.isSafeInteger(value.revision) || value.revision < 1 || !Number.isSafeInteger(value.updated_at)
    || value.source !== 'hub' || typeof value.enabled !== 'boolean' || typeof value.credential_present !== 'boolean'
    || !['not_checked', 'verified', 'failed'].includes(value.verification)
    || (value.verified_at !== undefined && value.verified_at !== null && (typeof value.verified_at !== 'number' || !Number.isFinite(value.verified_at) || value.verified_at < 0))
    || (value.verification_message !== undefined && value.verification_message !== null && (typeof value.verification_message !== 'string' || value.verification_message.length > 500))
    || (value.verification_latency_ms !== undefined && value.verification_latency_ms !== null && (typeof value.verification_latency_ms !== 'number' || !Number.isFinite(value.verification_latency_ms) || value.verification_latency_ms < 0))
    || !Array.isArray(value.models) || !value.models.every((m: unknown) => typeof m === 'string')
    || !Array.isArray(value.compatible_runtimes)
    || !isHubProviderProtocol(value.protocol)) return null;
  const parsedEndpoints = parseWireEndpoints(value.protocol, value.baseUrl, value.endpoints);
  if (!parsedEndpoints.ok) return null;
  const expectedCompat = providerSupportsProtocol(
    { protocol: value.protocol, baseUrl: value.baseUrl, endpoints: parsedEndpoints.endpoints },
    'openai-responses',
  ) ? ['codex-tui'] : [];
  if (JSON.stringify(value.compatible_runtimes) !== JSON.stringify(expectedCompat)) return null;
  if (!hubProviderInput({ ...value, endpoints: parsedEndpoints.endpoints, models: value.models.join(','), key: '', revision: value.revision })) return null;
  const cloned = JSON.parse(JSON.stringify(value));
  if (parsedEndpoints.endpoints) {
    cloned.endpoints = parsedEndpoints.endpoints;
  } else {
    delete cloned.endpoints;
  }
  return cloned;
}
export function parseHubProviderCatalog(value: any, networkId: string): HubProvider[] | null {
  if (value?.ok !== true || value.network_id !== networkId || value.source !== 'hub' || !Array.isArray(value.providers)
    || value.providers.length > 1000) return null;
  const rows = value.providers.map(parseHubProvider);
  return rows.some((r: HubProvider | null) => !r) || new Set(rows.map((r: HubProvider) => r.id)).size !== rows.length ? null : rows;
}

// ── #6207 Field-level validation & serial Save-and-Test state machine helpers ──

export type HubProviderFieldKey = 'key' | 'secretKeyRef' | 'id' | 'label' | 'baseUrl' | 'models' | 'protocol' | 'secondaryEndpoint';

export const HUB_PROVIDER_ADVANCED_FIELD_ORDER: readonly HubProviderFieldKey[] = [
  'id',
  'label',
  'baseUrl',
  'models',
  'protocol',
  'secondaryEndpoint',
];

export const HUB_PROVIDER_VISUAL_FIELD_ORDER: readonly HubProviderFieldKey[] = [
  'key',
  'secretKeyRef',
  'id',
  'label',
  'baseUrl',
  'models',
  'protocol',
  'secondaryEndpoint',
];

export type HubProviderFieldErrorCode =
  | 'key_required'
  | 'key_reenter_endpoint_changed'
  | 'key_invalid_whitespace'
  | 'key_too_long'
  | 'secret_ref_unsupported'
  | 'secret_ref_required'
  | 'secret_ref_reselect_endpoint_changed'
  | 'secret_ref_invalid'
  | 'secret_ref_unavailable'
  | 'id_required'
  | 'id_invalid'
  | 'id_duplicate'
  | 'label_required'
  | 'label_invalid'
  | 'base_url_required'
  | 'base_url_invalid'
  | 'models_required'
  | 'models_duplicate'
  | 'models_invalid'
  | 'models_too_many'
  | 'protocol_invalid'
  | 'secondary_endpoint_invalid';

export interface HubProviderValidationOptions {
  credentialMode: 'key' | 'reference';
  secretReferences: boolean;
  secretNames: readonly string[] | null;
  existingIds?: readonly string[];
  requireFreshCredential?: boolean;
}

export interface HubProviderValidationResult {
  valid: boolean;
  errors: Partial<Record<HubProviderFieldKey, HubProviderFieldErrorCode>>;
  firstErrorField: HubProviderFieldKey | null;
  firstAdvancedErrorField: HubProviderFieldKey | null;
  hasAdvancedError: boolean;
  isDuplicateId: boolean;
}

/**
 * Validate every field using the exact same rules as `hubProviderInput`, plus create-mode duplicate ID
 * and cross-endpoint credential re-entry guards (#6207).
 */
export function validateHubProviderForm(
  form: HubProviderForm,
  opts: HubProviderValidationOptions,
): HubProviderValidationResult {
  const errors: Partial<Record<HubProviderFieldKey, HubProviderFieldErrorCode>> = {};
  const cleanKey = sanitizeHubProviderKey(form.key);
  const isNew = form.revision === 0;
  const mustSupplyCredential = isNew || opts.requireFreshCredential === true;

  if (opts.credentialMode === 'key') {
    if (cleanKey) {
      if (cleanKey.length > 8192) errors.key = 'key_too_long';
      else if (/[\s\x00-\x1f\x7f]/.test(cleanKey)) errors.key = 'key_invalid_whitespace';
    } else if (mustSupplyCredential) {
      errors.key = opts.requireFreshCredential ? 'key_reenter_endpoint_changed' : 'key_required';
    }
  } else {
    if (!opts.secretReferences) {
      errors.secretKeyRef = 'secret_ref_unsupported';
    } else if (!form.secretKeyRef) {
      errors.secretKeyRef = opts.requireFreshCredential ? 'secret_ref_reselect_endpoint_changed' : 'secret_ref_required';
    } else if (!/^[A-Z][A-Z0-9_]{0,63}$/.test(form.secretKeyRef)) {
      errors.secretKeyRef = 'secret_ref_invalid';
    } else if (!opts.secretNames?.includes(form.secretKeyRef)) {
      errors.secretKeyRef = 'secret_ref_unavailable';
    }
  }

  if (!form.id.trim()) {
    errors.id = 'id_required';
  } else if (!/^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/.test(form.id)) {
    errors.id = 'id_invalid';
  } else if (isNew && opts.existingIds?.includes(form.id)) {
    errors.id = 'id_duplicate';
  }

  if (!form.label.trim()) {
    errors.label = 'label_required';
  } else if (form.label.length > 100 || /[\x00-\x1f\x7f]/.test(form.label)) {
    errors.label = 'label_invalid';
  }

  const trimmedUrl = form.baseUrl.trim();
  if (!trimmedUrl) {
    errors.baseUrl = 'base_url_required';
  } else {
    try {
      const u = new URL(trimmedUrl);
      if (!['https:', 'http:'].includes(u.protocol) || u.username || u.password || u.search || u.hash) {
        errors.baseUrl = 'base_url_invalid';
      }
    } catch {
      errors.baseUrl = 'base_url_invalid';
    }
  }

  const rawModels = form.models.split(/[,，\n]/).map(m => m.trim()).filter(Boolean);
  if (!rawModels.length) {
    errors.models = 'models_required';
  } else if (rawModels.length > 200) {
    errors.models = 'models_too_many';
  } else if (new Set(rawModels).size !== rawModels.length) {
    errors.models = 'models_duplicate';
  } else if (rawModels.some(m => !isValidHubProviderModelId(m))) {
    errors.models = 'models_invalid';
  }

  if (!['openai-responses', 'openai-chat-completions', 'anthropic-messages'].includes(form.protocol)) {
    errors.protocol = 'protocol_invalid';
  }

  if (form.endpoints !== undefined) {
    const normalizedSecondary = normalizeFormEndpoints(form.protocol, trimmedUrl || 'https://placeholder.invalid', form.endpoints);
    if (!normalizedSecondary.ok) {
      errors.secondaryEndpoint = 'secondary_endpoint_invalid';
    }
  }

  const firstAdvancedErrorField = HUB_PROVIDER_ADVANCED_FIELD_ORDER.find(k => Boolean(errors[k])) ?? null;
  const firstErrorField = HUB_PROVIDER_VISUAL_FIELD_ORDER.find(k => Boolean(errors[k])) ?? null;
  const validRevision = Number.isSafeInteger(form.revision) && form.revision >= 0;

  return {
    valid: validRevision && Object.keys(errors).length === 0 && hubProviderInput(form) !== null,
    errors,
    firstErrorField,
    firstAdvancedErrorField,
    hasAdvancedError: firstAdvancedErrorField !== null,
    isDuplicateId: errors.id === 'id_duplicate',
  };
}

export type HubProviderSaveTestPhase =
  | 'idle'
  | 'saving'
  | 'saved_only'
  | 'saved_primary_only'
  | 'save_unconfirmed'
  | 'reconciled_committed'
  | 'reconciled_not_committed'
  | 'reconciled_conflict'
  | 'testing'
  | 'verified'
  | 'test_failed'
  | 'test_uncertain'
  | 'test_revision_mismatch'
  | 'test_unsupported'
  | 'test_forbidden'
  | 'saved_disabled_no_test';

export type HubProviderTestCapability = 'unknown' | 'supported' | 'unsupported' | 'forbidden';

/** Non-sensitive snapshot of a submitted save used to reconcile an unconfirmed write on read-only refresh (#6207 R1). */
export interface HubProviderPendingSaveIntent {
  id: string;
  baseRevision: number;
  expectedRevision: number;
  label: string;
  baseUrl: string;
  protocol: HubProvider['protocol'];
  models: string[];
  endpoints?: HubProviderEndpoints;
  enabled: boolean;
  secretKeyRef?: string;
  submittedMode: 'save_and_test' | 'save_only';
}

export type HubProviderReconcileOutcome =
  | { kind: 'read_failed' }
  | { kind: 'committed'; remote: HubProvider }
  | { kind: 'not_committed'; remote: HubProvider | null }
  | { kind: 'conflict'; remote: HubProvider | null };

/** Build a non-sensitive pending-save intent from a validated form (never retains plaintext API keys). */
export function buildHubProviderPendingSaveIntent(
  form: HubProviderForm,
  submittedMode: 'save_and_test' | 'save_only',
): HubProviderPendingSaveIntent | null {
  const input = hubProviderInput(form);
  if (!input) return null;
  return {
    id: input.id,
    baseRevision: form.revision,
    expectedRevision: form.revision + 1,
    label: input.label,
    baseUrl: input.baseUrl,
    protocol: input.protocol,
    models: [...input.models],
    ...(input.endpoints ? { endpoints: { ...input.endpoints } } : {}),
    enabled: input.enabled,
    ...(input.secretKeyRef ? { secretKeyRef: input.secretKeyRef } : {}),
    submittedMode,
  };
}

function remoteMatchesPendingIntent(remote: HubProvider, intent: HubProviderPendingSaveIntent): boolean {
  if (remote.id !== intent.id) return false;
  if (remote.label !== intent.label) return false;
  if (remote.protocol !== intent.protocol) return false;
  if (remote.baseUrl.trim() !== intent.baseUrl.trim()) return false;
  if (remote.enabled !== intent.enabled) return false;
  if (!remote.credential_present) return false;
  if (remote.models.length !== intent.models.length) return false;
  for (let i = 0; i < intent.models.length; i += 1) {
    if (remote.models[i] !== intent.models[i]) return false;
  }
  if (!hubProviderEndpointsEqual(remote.endpoints, intent.endpoints)) return false;
  if (intent.secretKeyRef && remote.secret_key_ref !== intent.secretKeyRef) return false;
  return true;
}

/**
 * Reconcile a `save_unconfirmed` intent against a fresh read-only Hub catalog (#6207 R1):
 * - `committed`: remote matches exact id + expectedRevision + all non-sensitive config fields -> safe to sync edit baseline.
 * - `not_committed`: remote is still at `baseRevision` (or absent for create) -> write did not land, safe to unblock retry.
 * - `conflict`: remote advanced or diverged concurrently -> must load remote revision explicitly, never silently overwrite.
 */
export function reconcileUnconfirmedHubProviderSave(
  intent: HubProviderPendingSaveIntent,
  remoteProviders: readonly HubProvider[] | null,
): HubProviderReconcileOutcome {
  if (remoteProviders === null) return { kind: 'read_failed' };
  const remote = remoteProviders.find(p => p.id === intent.id) ?? null;
  if (remote && remote.revision === intent.expectedRevision && remoteMatchesPendingIntent(remote, intent)) {
    return { kind: 'committed', remote };
  }
  if (intent.baseRevision === 0 && remote === null) {
    return { kind: 'not_committed', remote: null };
  }
  if (intent.baseRevision > 0 && remote && remote.revision === intent.baseRevision) {
    return { kind: 'not_committed', remote };
  }
  return { kind: 'conflict', remote };
}

/** Scope + provider ID key for isolating unconfirmed-save write locks (#6207 R1 #88617). */
export function hubProviderScopeIdKey(scopeKey: string, providerId: string): string | null {
  const scope = scopeKey.trim();
  const id = providerId.trim();
  if (!scope || !id) return null;
  return `${scope}\0${id}`;
}

/** Scope + provider ID + revision key for binding live diagnostics and discovered models (#6207 R1 #88617). */
export function hubProviderVersionCacheKey(scopeKey: string, providerId: string, revision: number): string | null {
  const base = hubProviderScopeIdKey(scopeKey, providerId);
  if (!base || !Number.isSafeInteger(revision) || revision < 1) return null;
  return `${base}\0${revision}`;
}

/** Evict version-bound cache entries whose (scope, id, revision) no longer matches the active catalog rows. */
export function pruneHubProviderVersionCache<T>(
  cache: Readonly<Record<string, T>>,
  scopeKey: string,
  rows: readonly Pick<HubProvider, 'id' | 'revision'>[],
): Record<string, T> {
  const valid = new Set<string>();
  for (const row of rows) {
    const key = hubProviderVersionCacheKey(scopeKey, row.id, row.revision);
    if (key) valid.add(key);
  }
  const next: Record<string, T> = {};
  let changed = false;
  for (const [k, v] of Object.entries(cache)) {
    if (valid.has(k)) {
      next[k] = v;
    } else {
      changed = true;
    }
  }
  return changed ? next : (cache as Record<string, T>);
}

/** Delete all version-bound cache entries for one (scope, providerId) regardless of revision. */
export function deleteHubProviderVersionCacheForId<T>(
  cache: Readonly<Record<string, T>>,
  scopeKey: string,
  providerId: string,
): Record<string, T> {
  const prefix = hubProviderScopeIdKey(scopeKey, providerId);
  if (!prefix) return cache as Record<string, T>;
  const matchPrefix = `${prefix}\0`;
  const next: Record<string, T> = {};
  let changed = false;
  for (const [k, v] of Object.entries(cache)) {
    if (k.startsWith(matchPrefix)) {
      changed = true;
    } else {
      next[k] = v;
    }
  }
  return changed ? next : (cache as Record<string, T>);
}

/** Verify whether a test response matches the expected provider id and revision (#6207 R1). */
export function checkHubProviderTestRevisionBinding(
  result: {
    provider_id?: string;
    provider?: Pick<HubProvider, 'id' | 'revision'> | null;
    provider_revision?: number;
  } | null | undefined,
  expectedId: string,
  expectedRevision: number | null,
): { status: 'matched' | 'missing_revision' | 'mismatched'; returnedRevision: number | null } {
  if (!result) return { status: 'mismatched', returnedRevision: null };
  if (result.provider_id && result.provider_id !== expectedId) {
    return { status: 'mismatched', returnedRevision: null };
  }
  if (result.provider && result.provider.id !== expectedId) {
    return { status: 'mismatched', returnedRevision: result.provider.revision };
  }
  const returnedRevision = result.provider?.revision
    ?? (typeof result.provider_revision === 'number' && Number.isSafeInteger(result.provider_revision) && result.provider_revision >= 1
      ? result.provider_revision
      : null);
  if (expectedRevision === null || expectedRevision < 1) {
    return { status: returnedRevision !== null ? 'matched' : 'missing_revision', returnedRevision };
  }
  if (returnedRevision === null) {
    return { status: 'missing_revision', returnedRevision: null };
  }
  if (returnedRevision !== expectedRevision) {
    return { status: 'mismatched', returnedRevision };
  }
  return { status: 'matched', returnedRevision };
}

/** Whether the form should offer serial "Save & Test" or fall back to Save-only with an explicit reason. */
export function resolveHubProviderTestAvailability(opts: {
  enabled: boolean;
  testCapability: HubProviderTestCapability;
}): { canSaveAndTest: boolean; unavailableReasonKey: string | null } {
  if (!opts.enabled) {
    return { canSaveAndTest: false, unavailableReasonKey: 'hubProvider.saveAndTest.savedDisabledReason' };
  }
  if (opts.testCapability === 'unsupported') {
    return { canSaveAndTest: false, unavailableReasonKey: 'hubProvider.saveAndTest.unsupportedReason' };
  }
  if (opts.testCapability === 'forbidden') {
    return { canSaveAndTest: false, unavailableReasonKey: 'hubProvider.saveAndTest.forbiddenReason' };
  }
  return { canSaveAndTest: true, unavailableReasonKey: null };
}

/** Strict post-save gate: only test once after the exact id + revision save is confirmed for an enabled provider. */
export function shouldTriggerPostSaveTest(opts: {
  mode: 'save_and_test' | 'save_only';
  saved: HubProvider | null;
  expectedId: string;
  expectedRevision: number;
  testCapability: HubProviderTestCapability;
}): boolean {
  if (opts.mode !== 'save_and_test') return false;
  if (!opts.saved) return false;
  if (opts.saved.id !== opts.expectedId || opts.saved.revision !== opts.expectedRevision) return false;
  if (!opts.saved.enabled || !opts.saved.credential_present) return false;
  if (opts.testCapability === 'unsupported' || opts.testCapability === 'forbidden') return false;
  return true;
}

/**
 * Map a live test RPC outcome into the serial Save-and-Test form state (#6207 & R1 #88608):
 * - Strictly trusts the Hub's authoritative `verification` field — NEVER overrides `failed` or `not_checked`
 *   using `probe.reachable === true` or `probe.reason === 'ok'`.
 * - When `expected.providerId` / `expected.revision` are supplied, rejects mismatched or missing revisions
 *   instead of reporting `verified`.
 */
export function classifyHubProviderSaveTestOutcome(
  outcome: {
    kind: 'ok' | 'unsupported' | 'forbidden' | 'not_found' | 'error';
    result?: {
      provider_id?: string;
      verification: HubProviderVerification;
      probe: { reachable: boolean; reason: string };
      provider?: Pick<HubProvider, 'id' | 'revision' | 'verification'> | null;
      provider_revision?: number;
    };
  },
  expected?: { providerId?: string; revision?: number | null },
): 'verified' | 'test_failed' | 'test_uncertain' | 'test_revision_mismatch' | 'test_unsupported' | 'test_forbidden' {
  if (outcome.kind === 'unsupported') return 'test_unsupported';
  if (outcome.kind === 'forbidden') return 'test_forbidden';
  if (outcome.kind === 'error' || outcome.kind === 'not_found' || !outcome.result) return 'test_uncertain';

  if (expected?.providerId) {
    const revCheck = checkHubProviderTestRevisionBinding(outcome.result, expected.providerId, expected.revision ?? null);
    if (revCheck.status === 'mismatched') return 'test_revision_mismatch';
    if (revCheck.status === 'missing_revision' && expected.revision != null && expected.revision >= 1) {
      return 'test_uncertain';
    }
  }

  const authoritative = outcome.result.verification;
  const embeddedVerification = outcome.result.provider?.verification;
  if (authoritative === 'verified') {
    if (embeddedVerification && embeddedVerification !== 'verified') {
      return embeddedVerification === 'failed' ? 'test_failed' : 'test_uncertain';
    }
    return 'verified';
  }
  if (authoritative === 'not_checked') {
    return 'test_uncertain';
  }
  // authoritative === 'failed'
  const reason = typeof outcome.result.probe.reason === 'string' ? outcome.result.probe.reason.trim() : '';
  if (reason === 'timeout') {
    return 'test_uncertain';
  }
  return 'test_failed';
}
