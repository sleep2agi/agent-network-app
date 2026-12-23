import type { HubConfig } from './api';
import { parseProviderRpc, loadProviderSnapshot } from './daemon-provider-management';
import { providerFetch, providerWriteTransportAllowed, readManagedProviders } from './daemon-provider-management-api';
import {
  hubProviderEndpointsEqual,
  hubProviderInput,
  parseHubProvider,
  parseHubProviderCatalog,
  providerSupportsProtocol,
  resolveHubProviderEndpointForProtocol,
  type HubProvider,
  type HubProviderForm,
  type HubProviderProtocol,
} from './hub-provider-management';
import {
  parseHubProviderBindings,
  parseHubProviderSyncResult,
  parseHubProviderTestResult,
  type HubProviderBindingsResponse,
  type HubProviderSyncResponse,
  type HubProviderTestResult,
} from './hub-provider-diagnostics';
function extractRpcPayloadErrorCode(body: string): string | null {
  if (!body || body.length > 2 * 1024 * 1024) return null;
  try {
    let envelope: any;
    try { envelope = JSON.parse(body); } catch {
      const messages = body.split(/\r?\n/).filter(line => line.startsWith('data:')).map(line => line.slice(5).trim());
      envelope = JSON.parse(messages[messages.length - 1]);
    }
    const text = envelope?.result?.content?.[0]?.text;
    if (typeof text !== 'string') return null;
    const value = JSON.parse(text);
    return value && typeof value === 'object' && value.ok === false && typeof value.error === 'string'
      ? value.error
      : null;
  } catch {
    return null;
  }
}

async function rpcWithErrorCode(cfg: HubConfig, name: string, args: Record<string, unknown>, signal: AbortSignal, secret = false) {
  if (secret && !providerWriteTransportAllowed(cfg.serverUrl)) return { parsed: { kind: 'error' as const }, errorCode: null as string | null };
  const ctrl = new AbortController();
  const cancel = () => ctrl.abort();
  signal.addEventListener('abort', cancel, { once: true });
  let timer: ReturnType<typeof setTimeout> | undefined;
  const stopped = new Promise<never>((_, reject) => {
    ctrl.signal.addEventListener('abort', () => reject(new Error('unconfirmed')), { once: true });
    timer = setTimeout(cancel, 20_000);
    if (signal.aborted) cancel();
  });
  try {
    return await Promise.race([stopped, (async () => {
      const response = await providerFetch(`${cfg.serverUrl.replace(/\/$/, '')}/mcp`, {
        method: 'POST', signal: ctrl.signal, headers: { Authorization: `Bearer ${cfg.token}`, 'Content-Type': 'application/json',
          Accept: 'application/json, text/event-stream', 'MCP-Protocol-Version': '2025-03-26' },
        body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: { ...args, network_id: cfg.networkId } } }),
      }, secret);
      const body = response.ok ? await response.text() : '';
      return {
        parsed: parseProviderRpc(response.status, body),
        errorCode: response.ok ? extractRpcPayloadErrorCode(body) : null,
      };
    })()]);
  } finally {
    clearTimeout(timer);
    signal.removeEventListener('abort', cancel);
    ctrl.abort();
  }
}

async function rpc(cfg: HubConfig, name: string, args: Record<string, unknown>, signal: AbortSignal, secret = false) {
  return (await rpcWithErrorCode(cfg, name, args, signal, secret)).parsed;
}
export { rpc as hubManagementRpc };
export async function readHubProviderCatalogInfo(cfg: HubConfig, signal: AbortSignal) {
  try {
    const result = await rpc(cfg, 'daemon_provider_snapshot', { action: 'hub_read', id: 'hub', provider: { include_secret_refs: true } }, signal);
    if (result.kind !== 'payload') return null;
    const providers = parseHubProviderCatalog(result.value, cfg.networkId ?? '');
    return providers ? { providers, secretReferences: result.value.secret_reference_supported === true } : null;
  } catch { return null; }
}
export async function readHubProviderCatalog(cfg: HubConfig, signal: AbortSignal) {
  return (await readHubProviderCatalogInfo(cfg, signal))?.providers ?? null;
}
export async function saveHubProviderConfig(cfg: HubConfig, form: HubProviderForm, signal: AbortSignal) {
  const input = hubProviderInput(form); if (!input || !providerWriteTransportAllowed(cfg.serverUrl)) return null;
  try {
    let sentEndpoints = input.endpoints;
    let attempt = await rpcWithErrorCode(
      cfg,
      'daemon_provider_snapshot',
      { action: 'hub_put', id: input.id, revision: form.revision, provider: input },
      signal,
      true,
    );
    // Graceful legacy Hub fallback (#6258): pre-#6257 Hubs reject the optional `endpoints` key
    // synchronously with `invalid_hub_provider` before writing storage; retry once without `endpoints`.
    // A validation error on an edit can be a modern Hub rejecting bad fields.
    // Never overwrite a shared configuration by re-sending it with fewer endpoints.
    if (form.revision === 0 && attempt.parsed.kind === 'error' && attempt.errorCode === 'invalid_hub_provider' && input.endpoints) {
      const { endpoints: _ignored, ...legacyInput } = input;
      sentEndpoints = undefined;
      attempt = await rpcWithErrorCode(
        cfg,
        'daemon_provider_snapshot',
        { action: 'hub_put', id: input.id, revision: form.revision, provider: legacyInput },
        signal,
        true,
      );
    }
    const result = attempt.parsed;
    if (result.kind !== 'payload' || result.value.network_id !== cfg.networkId) return null;
    const saved = parseHubProvider(result.value.provider);
    if (!saved || saved.id !== input.id || saved.revision !== form.revision + 1 || saved.label !== input.label
      || saved.protocol !== input.protocol || saved.baseUrl !== input.baseUrl || saved.enabled !== input.enabled
      || !saved.credential_present || JSON.stringify(saved.models) !== JSON.stringify(input.models)
      || (saved.endpoints !== undefined && !hubProviderEndpointsEqual(saved.endpoints, sentEndpoints))
      || (input.secretKeyRef && saved.secret_key_ref !== input.secretKeyRef)) return null;
    return saved;
  } catch { return null; }
}
/** Separate per-daemon receipts; a Hub save or queued request is not synchronization. */
export async function bindHubProviderConfig(cfg: HubConfig, provider: HubProvider, daemonId: string, signal: AbortSignal) {
  const expectedBaseUrl = resolveHubProviderEndpointForProtocol(provider, 'openai-responses');
  if (!provider.enabled || !provider.credential_present || !providerSupportsProtocol(provider, 'openai-responses') || !expectedBaseUrl || !providerWriteTransportAllowed(cfg.serverUrl)) return false;
  const before = await readManagedProviders(cfg, daemonId, signal); if (before.kind !== 'ready') return false;
  let expectedId = '';
  const result = await loadProviderSnapshot({ networkId: cfg.networkId ?? '', daemonId }, async (action, id, requestSignal) => {
    const result = await rpc(cfg, 'daemon_provider_snapshot', action === 'refresh'
      ? { action: 'hub_bind', id: provider.id, revision: provider.revision, provider: { daemon_node_id: daemonId, daemon_revision: before.snapshot.revision, confirm: true } }
      : { action: 'read', id }, requestSignal);
    if (action === 'refresh' && result.kind === 'payload') {
      const ref = result.value.provider_reference;
      if (result.value.daemon_node_id !== daemonId || ref?.network_id !== cfg.networkId || ref?.id !== provider.id || ref?.revision !== provider.revision
        || !/^hub_[a-f0-9]{24}$/.test(ref?.daemon_provider_id ?? '')) return { kind: 'error' };
      expectedId = ref.daemon_provider_id;
    }
    return result;
  }, signal);
  if (result.kind !== 'ready' || result.snapshot.revision !== before.snapshot.revision + 1) return false;
  const saved = result.snapshot.providers.find(p => p.id === expectedId);
  const auth = saved?.runtimes.find(r => r.runtime === 'codex-tui')?.auth.find(a => a.id === 'hub_key');
  return !!saved?.enabled && saved.label === `Hub · ${provider.label}`.slice(0, 100) && auth?.kind === 'api_key'
    && auth.credential_present && auth.baseUrl === expectedBaseUrl && JSON.stringify(auth.models) === JSON.stringify(provider.models);
}

function providerRestUrl(cfg: HubConfig, path: string): string {
  const base = cfg.serverUrl.replace(/\/$/, '');
  const q = cfg.networkId ? `?network_id=${encodeURIComponent(cfg.networkId)}` : '';
  return `${base}${path}${q}`;
}

function tryParseJson(text: string): Record<string, any> | null {
  if (!text) return null;
  try {
    const parsed = JSON.parse(text);
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : null;
  } catch {
    return null;
  }
}

function isLegacyUnsupportedResponse(status: number, contentType: string, text: string, parsed: Record<string, any> | null): boolean {
  if (status === 405 || status === 501) return true;
  if (contentType.toLowerCase().includes('text/html') || text.trim().startsWith('<')) return true;
  if (status === 404) {
    const err = typeof parsed?.error === 'string' ? parsed.error : '';
    if (err === 'hub_provider_not_found' || err === 'provider_not_found') return false;
    return true;
  }
  return false;
}

async function boundedProviderRestFetch(
  cfg: HubConfig,
  path: string,
  init: { method: 'GET' | 'POST'; body?: string },
  signal: AbortSignal,
  timeoutMs: number,
): Promise<{ status: number; contentType: string; text: string } | null> {
  if (!providerWriteTransportAllowed(cfg.serverUrl)) return null;
  const ctrl = new AbortController();
  const cancel = () => ctrl.abort();
  signal.addEventListener('abort', cancel, { once: true });
  let timer: ReturnType<typeof setTimeout> | undefined;
  const stopped = new Promise<never>((_, reject) => {
    ctrl.signal.addEventListener('abort', () => reject(new Error('aborted')), { once: true });
    timer = setTimeout(cancel, timeoutMs);
    if (signal.aborted) cancel();
  });
  try {
    return await Promise.race([
      stopped,
      (async () => {
        const headers: Record<string, string> = {
          Authorization: `Bearer ${cfg.token}`,
          Accept: 'application/json',
        };
        if (init.body !== undefined) headers['Content-Type'] = 'application/json';
        const response = await providerFetch(providerRestUrl(cfg, path), {
          method: init.method,
          signal: ctrl.signal,
          headers,
          ...(init.body !== undefined ? { body: init.body } : {}),
        }, false);
        const contentType = response.headers?.get?.('content-type') ?? '';
        const text = await response.text().catch(() => '');
        return { status: response.status, contentType, text };
      })(),
    ]);
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
    signal.removeEventListener('abort', cancel);
    ctrl.abort();
  }
}

export type HubProviderTestOutcome =
  | { kind: 'ok'; result: HubProviderTestResult }
  | { kind: 'unsupported' }
  | { kind: 'forbidden' }
  | { kind: 'not_found' }
  | { kind: 'error'; error?: string };

/** Run Hub-side live connectivity probe (`POST /api/providers/:id/test`). Never sends plaintext keys from client. */
export async function testHubProviderConfig(
  cfg: HubConfig,
  providerId: string,
  signal: AbortSignal,
  protocol?: HubProviderProtocol,
): Promise<HubProviderTestOutcome> {
  const res = await boundedProviderRestFetch(
    cfg,
    `/api/providers/${encodeURIComponent(providerId)}/test`,
    { method: 'POST', body: JSON.stringify(protocol ? { protocol } : {}) },
    signal,
    20_000,
  );
  if (!res) return { kind: 'error' };
  const parsed = tryParseJson(res.text);
  if (isLegacyUnsupportedResponse(res.status, res.contentType, res.text, parsed)) {
    return { kind: 'unsupported' };
  }
  if (res.status === 403) return { kind: 'forbidden' };
  if (res.status === 404) return { kind: 'not_found' };
  const result = parseHubProviderTestResult(parsed, cfg.networkId ?? '', providerId);
  if (!result) {
    if (res.status >= 200 && res.status < 300 && parsed && !('probe' in parsed)) {
      return { kind: 'unsupported' };
    }
    return { kind: 'error', error: typeof parsed?.error === 'string' ? parsed.error : undefined };
  }
  // An old Hub may silently ignore the selector and probe its primary endpoint.
  // Only attach an explicit protocol test to a matching response.
  if (protocol && result.probe.protocol !== protocol) return { kind: 'error', error: 'protocol_unconfirmed' };
  return { kind: 'ok', result };
}

// Daemon reachability is a transport observation only. Keep these responses out
// of the Hub verification cache and never send a URL, API key or model name.
export type DaemonNetworkResult =
  | { kind: 'http'; code: number; ms: number }
  | { kind: 'timeout' | 'network' | 'tls' | 'blocked' | 'offline' | 'unavailable'
      | 'upgrade' | 'busy' | 'noReply' | 'denied' | 'stale' | 'unsupported' | 'hubError' };

export async function testProviderDaemonNetwork(
  cfg: HubConfig,
  provider: Pick<HubProvider, 'id' | 'revision'>,
  daemonId: string,
  protocol: HubProviderProtocol,
  signal: AbortSignal,
): Promise<DaemonNetworkResult> {
  if (signal.aborted || !daemonId || !provider.id || !cfg.networkId) return { kind: 'hubError' };
  const res = await boundedProviderRestFetch(
    cfg,
    `/api/providers/${encodeURIComponent(provider.id)}/daemon-test`,
    { method: 'POST', body: JSON.stringify({ daemon_node_id: daemonId, revision: provider.revision, protocol }) },
    signal,
    18_000,
  );
  if (!res || signal.aborted) return { kind: 'hubError' };
  const data = tryParseJson(res.text);
  if (res.status === 401 || res.status === 403) return { kind: 'denied' };
  if (res.status === 404 && data?.error === 'daemon_not_found') return { kind: 'unavailable' };
  if (isLegacyUnsupportedResponse(res.status, res.contentType, res.text, data)) return { kind: 'upgrade' };
  if (res.status !== 200 || data?.ok !== true) {
    switch (data?.error) {
      case 'daemon_offline': return { kind: 'offline' };
      case 'daemon_probe_busy': return { kind: 'busy' };
      case 'daemon_probe_unsupported': return { kind: 'upgrade' };
      case 'daemon_probe_no_reply': return { kind: 'noReply' };
      case 'daemon_probe_target_unsupported': return { kind: 'unsupported' };
      case 'hub_provider_not_found':
      case 'hub_provider_disabled':
      case 'hub_provider_revision_conflict':
      case 'runtime_protocol_not_supported': return { kind: 'stale' };
      default: return { kind: 'hubError' };
    }
  }
  if (data.source !== 'daemon' || data.network_id !== cfg.networkId || data.provider_id !== provider.id
    || data.revision !== provider.revision || data.protocol !== protocol || data.daemon_node_id !== daemonId
    || !Number.isInteger(data.latency_ms) || data.latency_ms < 0 || data.latency_ms > 60_000) {
    return { kind: 'hubError' };
  }
  if (data.status === 'http' && Number.isInteger(data.http_status) && data.http_status >= 100 && data.http_status <= 599) {
    return { kind: 'http', code: data.http_status, ms: data.latency_ms };
  }
  if (data.http_status !== null) return { kind: 'hubError' };
  switch (data.status) {
    case 'network_error': return { kind: 'network' };
    case 'timeout': return { kind: 'timeout' };
    case 'tls_error': return { kind: 'tls' };
    case 'probe_resolve_unsafe_ip':
    case 'probe_target_forbidden': return { kind: 'blocked' };
    default: return { kind: 'hubError' };
  }
}

export type HubProviderBindingsOutcome =
  | { kind: 'ok'; data: HubProviderBindingsResponse }
  | { kind: 'unsupported' }
  | { kind: 'forbidden' }
  | { kind: 'error' };

/** Read unified cross-runtime bindings & drift state (`GET /api/providers/:id/bindings`). */
export async function readHubProviderBindings(
  cfg: HubConfig,
  providerId: string,
  signal: AbortSignal,
): Promise<HubProviderBindingsOutcome> {
  const res = await boundedProviderRestFetch(
    cfg,
    `/api/providers/${encodeURIComponent(providerId)}/bindings`,
    { method: 'GET' },
    signal,
    15_000,
  );
  if (!res) return { kind: 'error' };
  const parsed = tryParseJson(res.text);
  if (isLegacyUnsupportedResponse(res.status, res.contentType, res.text, parsed)) {
    return { kind: 'unsupported' };
  }
  if (res.status === 403) return { kind: 'forbidden' };
  const data = parseHubProviderBindings(parsed, cfg.networkId ?? '', providerId);
  if (!data) {
    if (res.status >= 200 && res.status < 300 && parsed && !('bindings' in parsed)) {
      return { kind: 'unsupported' };
    }
    return { kind: 'error' };
  }
  return { kind: 'ok', data };
}

export type HubProviderSyncOutcome =
  | { kind: 'ok'; data: HubProviderSyncResponse }
  | { kind: 'disabled' }
  | { kind: 'unsupported' }
  | { kind: 'forbidden' }
  | { kind: 'error'; error?: string };

/** Batch-sync bound daemons and OpenCode V2 nodes (`POST /api/providers/:id/sync`). */
export async function syncHubProviderBindings(
  cfg: HubConfig,
  providerId: string,
  options: { targetIds?: string[]; force?: boolean; waitMs?: number },
  signal: AbortSignal,
): Promise<HubProviderSyncOutcome> {
  const bodyObj: Record<string, unknown> = {};
  if (options.targetIds && options.targetIds.length > 0) bodyObj.targetIds = options.targetIds;
  if (options.force === true) bodyObj.force = true;
  if (typeof options.waitMs === 'number' && Number.isFinite(options.waitMs) && options.waitMs > 0) {
    bodyObj.waitMs = Math.round(options.waitMs);
  }
  const res = await boundedProviderRestFetch(
    cfg,
    `/api/providers/${encodeURIComponent(providerId)}/sync`,
    { method: 'POST', body: JSON.stringify(bodyObj) },
    signal,
    35_000,
  );
  if (!res) return { kind: 'error' };
  const parsed = tryParseJson(res.text);
  if (isLegacyUnsupportedResponse(res.status, res.contentType, res.text, parsed)) {
    return { kind: 'unsupported' };
  }
  if (res.status === 409 && parsed?.error === 'hub_provider_disabled') {
    return { kind: 'disabled' };
  }
  if (res.status === 403) return { kind: 'forbidden' };
  const data = parseHubProviderSyncResult(parsed, cfg.networkId ?? '', providerId);
  if (!data) {
    if (res.status >= 200 && res.status < 300 && parsed && !('results' in parsed)) {
      return { kind: 'unsupported' };
    }
    return { kind: 'error', error: typeof parsed?.error === 'string' ? parsed.error : undefined };
  }
  return { kind: 'ok', data };
}
