// #6353 (parent #6351 PR 2) — Hub REST client for unified subscription accounts & quotas.
//
// Endpoints (aligned with `sleep2agi/agent-network@3c8d38cb`):
//   GET    /api/hub/subscription-accounts?network_id=...&provider=...
//   DELETE /api/hub/subscription-accounts/:id?network_id=...
import type { HubConfig } from './api';
import { providerFetch, providerWriteTransportAllowed } from './daemon-provider-management-api';
import {
  parseHubSubscriptionAccountsResponse,
  type HubSubscriptionAccountsResponse,
  type SubscriptionProvider,
} from './hub-subscription-accounts';

export type HubSubscriptionAccountsOutcome =
  | { kind: 'ok'; data: HubSubscriptionAccountsResponse }
  | { kind: 'unsupported' }
  | { kind: 'forbidden' }
  | { kind: 'error'; error?: string };

export type DeleteHubSubscriptionAccountOutcome =
  | { kind: 'ok'; id: string }
  | { kind: 'not_found' }
  | { kind: 'unsupported' }
  | { kind: 'forbidden' }
  | { kind: 'error'; error?: string };

type FetchLike = (input: string, init?: RequestInit) => Promise<Response>;

function buildSubscriptionAccountsUrl(
  cfg: Pick<HubConfig, 'serverUrl' | 'networkId'>,
  path: string,
  extraQuery?: Record<string, string | null | undefined>,
): string {
  const base = cfg.serverUrl.trim().replace(/\/+$/, '');
  const params = new URLSearchParams();
  if (cfg.networkId && cfg.networkId.trim()) {
    params.set('network_id', cfg.networkId.trim());
  }
  if (extraQuery) {
    for (const [k, v] of Object.entries(extraQuery)) {
      if (typeof v === 'string' && v.trim()) {
        params.set(k, v.trim());
      }
    }
  }
  const qs = params.toString();
  return `${base}${path}${qs ? `?${qs}` : ''}`;
}

function tryParseJsonObject(text: string): Record<string, unknown> | null {
  if (!text) return null;
  try {
    const parsed = JSON.parse(text);
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed)
      ? (parsed as Record<string, unknown>)
      : null;
  } catch {
    return null;
  }
}

function isLegacyUnsupportedResponse(
  status: number,
  contentType: string,
  text: string,
  parsed: Record<string, unknown> | null,
  knownDomain404Errors: readonly string[] = [],
): boolean {
  if (status === 405 || status === 501) return true;
  if (contentType.toLowerCase().includes('text/html') || text.trim().startsWith('<')) return true;
  if (status === 404) {
    const err = typeof parsed?.error === 'string' ? parsed.error : '';
    if (err && knownDomain404Errors.includes(err)) return false;
    return true;
  }
  return false;
}

async function boundedSubscriptionRestFetch(
  cfg: Pick<HubConfig, 'serverUrl' | 'token' | 'networkId'>,
  url: string,
  method: 'GET' | 'DELETE',
  signal: AbortSignal,
  timeoutMs: number,
  fetchFn?: FetchLike,
): Promise<{ status: number; contentType: string; text: string } | null> {
  if (!cfg.serverUrl?.trim() || !cfg.token?.trim()) return null;
  if (method === 'DELETE' && !providerWriteTransportAllowed(cfg.serverUrl)) return null;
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
        const response = fetchFn
          ? await fetchFn(url, { method, signal: ctrl.signal, headers })
          : await providerFetch(url, { method, signal: ctrl.signal, headers }, false);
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

/**
 * Fetch logged-in subscription accounts & unified quotas from Hub.
 * Legacy Hubs returning HTTP 404 / 405 / 501 / HTML yield `{ kind: 'unsupported' }` for silent degradation.
 */
export async function readHubSubscriptionAccounts(
  cfg: Pick<HubConfig, 'serverUrl' | 'token' | 'networkId'>,
  options: {
    provider?: SubscriptionProvider | null;
    signal: AbortSignal;
    fetchFn?: FetchLike;
  },
): Promise<HubSubscriptionAccountsOutcome> {
  const url = buildSubscriptionAccountsUrl(cfg, '/api/hub/subscription-accounts', {
    provider: options.provider ?? undefined,
  });
  const res = await boundedSubscriptionRestFetch(cfg, url, 'GET', options.signal, 15_000, options.fetchFn);
  if (!res) return { kind: 'error' };
  const parsed = tryParseJsonObject(res.text);
  if (isLegacyUnsupportedResponse(res.status, res.contentType, res.text, parsed)) {
    return { kind: 'unsupported' };
  }
  if (res.status === 401 || res.status === 403) {
    return { kind: 'forbidden' };
  }
  const data = parseHubSubscriptionAccountsResponse(parsed, cfg.networkId);
  if (!data) {
    if (res.status >= 200 && res.status < 300 && parsed && !('accounts' in parsed)) {
      return { kind: 'unsupported' };
    }
    return { kind: 'error', error: typeof parsed?.error === 'string' ? parsed.error : undefined };
  }
  return { kind: 'ok', data };
}

/**
 * Delete a stale/retired subscription account record (`DELETE /api/hub/subscription-accounts/:id`).
 * Hub enforces owner/admin permission; client also gates the button via `canDeleteSubscriptionAccount`.
 */
export async function deleteHubSubscriptionAccount(
  cfg: Pick<HubConfig, 'serverUrl' | 'token' | 'networkId'>,
  accountId: string,
  options: {
    signal: AbortSignal;
    fetchFn?: FetchLike;
  },
): Promise<DeleteHubSubscriptionAccountOutcome> {
  const trimmedId = accountId.trim();
  if (!trimmedId) return { kind: 'error', error: 'invalid_account_id' };
  const url = buildSubscriptionAccountsUrl(
    cfg,
    `/api/hub/subscription-accounts/${encodeURIComponent(trimmedId)}`,
  );
  const res = await boundedSubscriptionRestFetch(cfg, url, 'DELETE', options.signal, 15_000, options.fetchFn);
  if (!res) return { kind: 'error' };
  const parsed = tryParseJsonObject(res.text);
  if (isLegacyUnsupportedResponse(res.status, res.contentType, res.text, parsed, ['not_found', 'account_not_found', 'subscription_account_not_found'])) {
    return { kind: 'unsupported' };
  }
  if (res.status === 401 || res.status === 403) {
    return { kind: 'forbidden' };
  }
  if (res.status === 404) {
    return { kind: 'not_found' };
  }
  if (res.status >= 200 && res.status < 300 && parsed?.ok === true) {
    return { kind: 'ok', id: trimmedId };
  }
  return { kind: 'error', error: typeof parsed?.error === 'string' ? parsed.error : undefined };
}
