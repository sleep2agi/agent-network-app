export type HubProviderVerification = 'not_checked' | 'verified' | 'failed';
export type HubProvider = { id: string; label: string; enabled: boolean; protocol: 'openai-responses' | 'openai-chat-completions' | 'anthropic-messages'; baseUrl: string; models: string[];
  revision: number; updated_at: number; source: 'hub'; credential_present: boolean; verification: HubProviderVerification;
  verified_at?: number; verification_message?: string; verification_latency_ms?: number;
  compatible_runtimes: string[]; secret_key_ref?: string };
export type HubProviderForm = { id: string; label: string; enabled: boolean; protocol: HubProvider['protocol']; baseUrl: string; models: string; key: string; revision: number; secretKeyRef?: string };
export const EMPTY_HUB_PROVIDER: HubProviderForm = { id: '', label: '', enabled: true, protocol: 'openai-responses', baseUrl: '', models: '', key: '', revision: 0 };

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
  try { const u = new URL(form.baseUrl.trim()); if (!['https:', 'http:'].includes(u.protocol) || u.username || u.password || u.search || u.hash) return null; }
  catch { return null; }
  return { id: form.id, label: form.label.trim(), enabled: form.enabled, protocol: form.protocol,
    baseUrl: form.baseUrl.trim(), models, ...(cleanKey ? { key: cleanKey } : {}), ...(form.secretKeyRef ? { secretKeyRef: form.secretKeyRef } : {}) };
}
export function parseHubProvider(value: any): HubProvider | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)
    || typeof value.id !== 'string' || typeof value.label !== 'string' || typeof value.baseUrl !== 'string'
    || Object.keys(value).some(k => !['id','label','enabled','protocol','baseUrl','models','revision','updated_at','source','credential_present','verification','verified_at','verification_message','verification_latency_ms','compatible_runtimes','secret_key_ref'].includes(k))
    || (value.secret_key_ref !== undefined && (typeof value.secret_key_ref !== 'string' || !/^[A-Z][A-Z0-9_]{0,63}$/.test(value.secret_key_ref)))
    || !Number.isSafeInteger(value.revision) || value.revision < 1 || !Number.isSafeInteger(value.updated_at)
    || value.source !== 'hub' || typeof value.enabled !== 'boolean' || typeof value.credential_present !== 'boolean'
    || !['not_checked', 'verified', 'failed'].includes(value.verification)
    || (value.verified_at !== undefined && value.verified_at !== null && (typeof value.verified_at !== 'number' || !Number.isFinite(value.verified_at) || value.verified_at < 0))
    || (value.verification_message !== undefined && value.verification_message !== null && (typeof value.verification_message !== 'string' || value.verification_message.length > 500))
    || (value.verification_latency_ms !== undefined && value.verification_latency_ms !== null && (typeof value.verification_latency_ms !== 'number' || !Number.isFinite(value.verification_latency_ms) || value.verification_latency_ms < 0))
    || !Array.isArray(value.models) || !value.models.every((m: unknown) => typeof m === 'string')
    || !Array.isArray(value.compatible_runtimes)
    || JSON.stringify(value.compatible_runtimes) !== JSON.stringify(value.protocol === 'openai-responses' ? ['codex-tui'] : [])) return null;
  if (!hubProviderInput({ ...value, models: value.models.join(','), key: '', revision: value.revision })) return null;
  return JSON.parse(JSON.stringify(value));
}
export function parseHubProviderCatalog(value: any, networkId: string): HubProvider[] | null {
  if (value?.ok !== true || value.network_id !== networkId || value.source !== 'hub' || !Array.isArray(value.providers)
    || value.providers.length > 1000) return null;
  const rows = value.providers.map(parseHubProvider);
  return rows.some((r: HubProvider | null) => !r) || new Set(rows.map((r: HubProvider) => r.id)).size !== rows.length ? null : rows;
}
