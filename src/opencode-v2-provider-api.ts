// #6076 (parent #6072 PR4) — OpenCode V2 Provider REST RPC client (14 controlled ops).
//
// Contract (PR #4140 + PR #4142):
//   POST /api/nodes/:nodeId/opencode-v2/provider?wait_ms=10000&network_id=<netId>
//   GET  /api/nodes/:nodeId/opencode-v2/provider/:requestId?wait_ms=10000&network_id=<netId>
//
// Security invariants:
//   - Never caches or logs plaintext API keys, OAuth codes, callbackURLs, or dynamic secret answers.
//   - Gracefully reports `{ ok: false, unsupported: true }` on legacy Hub 404/405/501 or non-RPC payloads.
import { appFetch } from './app-fetch';
import type { CodexModelSourceSnapshot, HubConfig } from './api';

export const OPENCODE_V2_PROVIDER_WAIT_MS = 10_000;
export const OPENCODE_V2_PROVIDER_MAX_WAIT_MS = 65_000;

export const OPENCODE_V2_CUSTOM_PROVIDER_PACKAGES = [
  '@opencode/ai/providers/openai-compatible',
  '@opencode/ai/providers/openai-compatible/responses',
  '@opencode/ai/providers/openai',
  '@opencode/ai/providers/openai/chat',
  '@opencode/ai/providers/openai/responses',
  '@opencode/ai/providers/anthropic',
] as const;

export type OpenCodeV2CustomProviderPackage = (typeof OPENCODE_V2_CUSTOM_PROVIDER_PACKAGES)[number];

export interface OpenCodeV2ApplyHint {
  strategy: 'controlled_restart' | string;
  requiresRestart: boolean;
  reason?: string;
  refreshAction?: string;
}

export interface OpenCodeV2CustomProviderSettings {
  baseURL?: string;
  timeout?: number | false;
  headerTimeout?: number;
  chunkTimeout?: number;
  transport?: 'http' | 'sse' | 'websocket' | 'auto';
}

export interface OpenCodeV2CustomModelIO {
  text?: boolean;
  audio?: boolean;
  image?: boolean;
  video?: boolean;
  pdf?: boolean;
}

export interface OpenCodeV2CustomModelCapabilities {
  temperature?: boolean;
  reasoning?: boolean;
  attachment?: boolean;
  toolcall?: boolean;
  input?: OpenCodeV2CustomModelIO;
  output?: OpenCodeV2CustomModelIO;
}

export interface OpenCodeV2CustomModelLimit {
  context?: number;
  input?: number;
  output?: number;
}

export interface OpenCodeV2CustomModelCost {
  input?: number;
  output?: number;
  cacheRead?: number;
  cacheWrite?: number;
}

export type OpenCodeV2CustomModelVariantsMap = Record<string, Record<string, string | number | boolean>>;

export interface OpenCodeV2CustomModelSpec {
  name?: string;
  disabled?: boolean;
  capabilities?: OpenCodeV2CustomModelCapabilities;
  variants?: OpenCodeV2CustomModelVariantsMap;
  limit?: OpenCodeV2CustomModelLimit;
  cost?: OpenCodeV2CustomModelCost;
}

export type OpenCodeV2CustomModelEntry = { modelID: string } & OpenCodeV2CustomModelSpec;

export interface OpenCodeV2CustomModelSummary {
  modelID: string;
  name: string;
  disabled?: boolean;
  capabilities?: OpenCodeV2CustomModelCapabilities;
  variants?: string[];
  limit?: OpenCodeV2CustomModelLimit;
  cost?: OpenCodeV2CustomModelCost;
}

export interface OpenCodeV2CustomProviderSummary {
  id: string;
  name: string;
  package?: string;
  settings?: OpenCodeV2CustomProviderSettings;
  headerKeys: string[];
  envNames: string[];
  credentialPresent: boolean;
  models: OpenCodeV2CustomModelSummary[];
}

export type OpenCodeV2FormFieldType = 'string' | 'number' | 'integer' | 'boolean' | 'select' | 'multiselect';

export type OpenCodeV2AnswerValue = string | number | boolean;
export type OpenCodeV2AnswerMap = Record<string, OpenCodeV2AnswerValue>;

export interface OpenCodeV2FormFieldOption {
  value: string;
  label?: string;
}

export type OpenCodeV2FormOption = OpenCodeV2FormFieldOption;

export interface OpenCodeV2FormField {
  name: string;
  /** Legacy alias tolerated defensively when projecting form specs */
  key?: string;
  label?: string;
  /** Legacy alias tolerated defensively when projecting form specs */
  title?: string;
  description?: string;
  placeholder?: string;
  type?: OpenCodeV2FormFieldType | string;
  required?: boolean;
  secret?: boolean;
  /** Legacy alias tolerated defensively */
  sensitive?: boolean;
  defaultValue?: OpenCodeV2AnswerValue;
  /** Legacy alias tolerated defensively */
  default?: unknown;
  options?: ReadonlyArray<string | OpenCodeV2FormFieldOption>;
}

export interface OpenCodeV2FormSpec {
  fields: ReadonlyArray<OpenCodeV2FormField>;
}

export interface OpenCodeV2IntegrationMethod {
  type: 'key' | 'oauth' | 'command' | 'env' | string;
  id?: string;
  label?: string;
  description?: string;
  form?: OpenCodeV2FormSpec | ReadonlyArray<OpenCodeV2FormField> | null;
  names?: readonly string[];
}

export interface OpenCodeV2ConnectionSummary {
  id: string;
  label?: string | null;
  method?: string | null;
  methodType?: string | null;
  active?: boolean;
  createdAt?: string | null;
  updatedAt?: string | null;
}

export interface OpenCodeV2IntegrationSummary {
  id: string;
  name: string;
  description?: string | null;
  methods: ReadonlyArray<OpenCodeV2IntegrationMethod>;
  connections?: ReadonlyArray<OpenCodeV2ConnectionSummary>;
  modelCount?: number | null;
  connected?: boolean;
}

export interface OpenCodeV2CredentialSummary {
  id: string;
  integrationID?: string | null;
  providerID?: string | null;
  label?: string | null;
  method?: string | null;
  methodType?: string | null;
  active?: boolean;
  createdAt?: string | null;
  updatedAt?: string | null;
}

export interface OpenCodeV2AuthAttempt {
  attemptID: string;
  status: 'pending' | 'running' | 'completed' | 'failed' | 'cancelled' | 'expired' | string;
  url?: string | null;
  instructions?: string | null;
  mode?: 'auto' | 'code' | string | null;
  code?: string | null;
  userCode?: string | null;
  expiresAt?: string | null;
  error?: string | null;
  message?: string | null;
}

export type OpenCodeV2ConnectKeyRequest =
  | {
      op: 'connect_key';
      integrationID: string;
      key: string;
      answer?: OpenCodeV2AnswerMap;
      label?: string;
    }
  | {
      op: 'connect_key';
      integrationID: string;
      secretKeyRef: string;
      answer?: OpenCodeV2AnswerMap;
      label?: string;
    };

export type OpenCodeV2UpsertCustomProviderBase = {
  op: 'upsert_custom_provider';
  id: string;
  name?: string;
  package: OpenCodeV2CustomProviderPackage | string;
  settings: OpenCodeV2CustomProviderSettings & { baseURL: string };
  headers?: Record<string, string>;
  models?: Record<string, OpenCodeV2CustomModelSpec> | OpenCodeV2CustomModelEntry[];
  env?: string[];
  apiKeyEnvName?: string;
};

export type OpenCodeV2UpsertCustomProviderRequest =
  | (OpenCodeV2UpsertCustomProviderBase & { apiKey: string; secretKeyRef?: never })
  | (OpenCodeV2UpsertCustomProviderBase & { secretKeyRef: string; apiKey?: never })
  | (OpenCodeV2UpsertCustomProviderBase & { apiKey?: undefined; secretKeyRef?: undefined });

export type OpenCodeV2ProviderOpRequest =
  | { op: 'list_integrations' }
  | { op: 'get_integration'; integrationID: string }
  | OpenCodeV2ConnectKeyRequest
  | { op: 'oauth_start'; integrationID: string; methodID?: string; label?: string; answer?: OpenCodeV2AnswerMap }
  | { op: 'oauth_status'; integrationID: string; attemptID: string }
  | { op: 'oauth_complete'; integrationID: string; attemptID: string; code?: string; callbackURL?: string; label?: string; answer?: OpenCodeV2AnswerMap }
  | { op: 'oauth_cancel'; integrationID: string; attemptID: string }
  | { op: 'command_start'; integrationID: string; methodID?: string; label?: string; answer?: OpenCodeV2AnswerMap }
  | { op: 'command_status'; integrationID: string; attemptID: string }
  | { op: 'command_cancel'; integrationID: string; attemptID: string }
  | { op: 'list_credentials' }
  | { op: 'rename_credential'; credentialID: string; label: string }
  | { op: 'activate_credential'; credentialID: string }
  | { op: 'delete_credential'; credentialID: string }
  | { op: 'list_custom_providers' }
  | OpenCodeV2UpsertCustomProviderRequest
  | { op: 'delete_custom_provider'; providerID: string; model?: string }
  | { op: 'apply_hub_provider'; hubProviderId: string; model?: string };

export interface OpenCodeV2ProviderRpcEnvelope<T = unknown> {
  ok: true;
  request_id: string;
  status: 'pending' | 'in_progress' | 'pulled' | 'succeeded' | 'failed' | 'expired' | string;
  executor_node_id?: string | null;
  result?: T;
  error?: string | null;
  message?: string | null;
}

export type OpenCodeV2ProviderOutcome<T = unknown> =
  | {
      ok: true;
      request_id: string;
      status: 'succeeded';
      executor_node_id?: string | null;
      result: T;
    }
  | {
      ok: false;
      unsupported?: boolean;
      expired?: boolean;
      cancelled?: boolean;
      /** True when the HTTP transport threw before a response was received (write may have reached Hub). */
      networkError?: boolean;
      request_id?: string;
      error: string;
      message?: string;
    };

export type OpenCodeV2ClassifiedResponse<T = unknown> =
  | { kind: 'rpc'; payload: OpenCodeV2ProviderRpcEnvelope<T> }
  | { kind: 'unsupported' }
  | { kind: 'error'; error: string; message?: string }
  | { kind: 'transient'; error: string };

const UNSUPPORTED_MESSAGE = '当前 Hub 或节点版本暂不支持 OpenCode V2 Provider 远程配置，请升级 Hub 与 agent-node 后重试。';

export function classifyOpenCodeV2ProviderResponse<T = unknown>(
  httpStatus: number,
  bodyText: string,
): OpenCodeV2ClassifiedResponse<T> {
  let parsed: Record<string, unknown> | null = null;
  if (bodyText) {
    try {
      const v = JSON.parse(bodyText);
      if (v && typeof v === 'object' && !Array.isArray(v)) parsed = v as Record<string, unknown>;
    } catch { /* non-JSON body */ }
  }

  if (httpStatus === 404 || httpStatus === 405 || httpStatus === 501) {
    // Explicit domain node/request error from a new Hub carries a known error code & message;
    // generic route 404 (Cannot POST / Not Found / HTML) indicates legacy Hub without this endpoint.
    const errCode = typeof parsed?.error === 'string' ? parsed.error : '';
    if (errCode && !/^(not_found|route_not_found|cannot\b)/i.test(errCode)) {
      return {
        kind: 'error',
        error: errCode,
        message: typeof parsed?.message === 'string' ? parsed.message : undefined,
      };
    }
    return { kind: 'unsupported' };
  }

  if (httpStatus === 401 || httpStatus === 403) {
    return {
      kind: 'error',
      error: typeof parsed?.error === 'string' ? parsed.error : `HTTP ${httpStatus}`,
      message: typeof parsed?.message === 'string' ? parsed.message : undefined,
    };
  }

  if (httpStatus >= 500 || httpStatus === 429) {
    return { kind: 'transient', error: `HTTP ${httpStatus}` };
  }

  if (httpStatus >= 200 && httpStatus < 300) {
    if (!parsed) return { kind: 'unsupported' };
    if (parsed.ok === true) {
      if (typeof parsed.request_id !== 'string' || typeof parsed.status !== 'string') {
        return { kind: 'unsupported' };
      }
      return { kind: 'rpc', payload: parsed as unknown as OpenCodeV2ProviderRpcEnvelope<T> };
    }
    if (parsed.ok === false) {
      return {
        kind: 'error',
        error: typeof parsed.error === 'string' ? parsed.error : `HTTP ${httpStatus}`,
        message: typeof parsed.message === 'string' ? parsed.message : undefined,
      };
    }
    return { kind: 'unsupported' };
  }

  return {
    kind: 'error',
    error: typeof parsed?.error === 'string' ? parsed.error : `HTTP ${httpStatus}`,
    message: typeof parsed?.message === 'string' ? parsed.message : undefined,
  };
}

export interface OpenCodeV2CallOptions {
  signal?: AbortSignal;
  waitMs?: number;
  maxWaitMs?: number;
  /** Invoked once the Hub returns a `request_id`, enabling read-only status refresh on timeout/5xx without resubmitting. */
  onRequestId?: (requestId: string) => void;
  fetchImpl?: (url: string, init?: RequestInit) => Promise<Response>;
  now?: () => number;
  sleep?: (ms: number) => Promise<void>;
}

function buildProviderUrl(
  cfg: Pick<HubConfig, 'serverUrl' | 'networkId'>,
  nodeId: string,
  requestId: string | null,
  waitMs: number,
): string {
  const base = cfg.serverUrl.replace(/\/+$/, '');
  const qs = new URLSearchParams({ wait_ms: String(waitMs) });
  if (cfg.networkId) qs.set('network_id', cfg.networkId);
  const path = requestId
    ? `/api/nodes/${encodeURIComponent(nodeId)}/opencode-v2/provider/${encodeURIComponent(requestId)}`
    : `/api/nodes/${encodeURIComponent(nodeId)}/opencode-v2/provider`;
  return `${base}${path}?${qs.toString()}`;
}

export async function callOpenCodeV2Provider<T = unknown>(
  cfg: Pick<HubConfig, 'serverUrl' | 'token' | 'networkId'>,
  nodeId: string,
  body: OpenCodeV2ProviderOpRequest,
  opts: OpenCodeV2CallOptions = {},
): Promise<OpenCodeV2ProviderOutcome<T>> {
  const fetcher = opts.fetchImpl ?? ((u: string, init?: RequestInit) => appFetch(u, init));
  const now = opts.now ?? Date.now;
  const sleep = opts.sleep ?? ((ms: number) => new Promise<void>(resolve => setTimeout(resolve, ms)));
  const waitMs = opts.waitMs ?? OPENCODE_V2_PROVIDER_WAIT_MS;
  const maxWaitMs = opts.maxWaitMs ?? OPENCODE_V2_PROVIDER_MAX_WAIT_MS;
  const startedAt = now();

  const authHeaders: Record<string, string> = {
    Authorization: `Bearer ${cfg.token}`,
    'Content-Type': 'application/json',
  };

  let requestId: string | null = null;
  let lastTransient = '';

  for (;;) {
    if (opts.signal?.aborted) {
      return { ok: false, cancelled: true, error: 'cancelled' };
    }
    const elapsed = now() - startedAt;
    if (requestId && elapsed > maxWaitMs) {
      return {
        ok: false,
        expired: true,
        request_id: requestId,
        error: 'timeout',
        message: lastTransient || '等待节点响应超时，请稍后重试。',
      };
    }

    const reqWait = Math.max(1_000, Math.min(waitMs, Math.ceil(maxWaitMs - Math.max(0, elapsed))));
    const url = buildProviderUrl(cfg, nodeId, requestId, reqWait);
    const attemptStart = now();
    let res: Response;
    try {
      res = await fetcher(url, {
        method: requestId ? 'GET' : 'POST',
        headers: authHeaders,
        ...(requestId ? {} : { body: JSON.stringify(body) }),
        signal: opts.signal,
      });
    } catch (e) {
      if (opts.signal?.aborted) {
        return { ok: false, cancelled: true, error: 'cancelled' };
      }
      const msg = e instanceof Error ? e.message : String(e);
      if (!requestId) {
        return { ok: false, networkError: true, error: msg || '网络请求失败' };
      }
      lastTransient = msg;
      await sleep(400);
      continue;
    }

    const text = await res.text().catch(() => '');
    const classified = classifyOpenCodeV2ProviderResponse<T>(res.status, text);

    if (classified.kind === 'unsupported') {
      return { ok: false, unsupported: true, error: 'unsupported', message: UNSUPPORTED_MESSAGE };
    }
    if (classified.kind === 'error') {
      return { ok: false, error: classified.error, message: classified.message };
    }
    if (classified.kind === 'transient') {
      if (!requestId) {
        return { ok: false, error: classified.error, message: `服务器暂时不可用（${classified.error}）` };
      }
      lastTransient = classified.error;
      await sleep(500);
      continue;
    }

    const env = classified.payload;
    if (requestId && env.request_id !== requestId) {
      return {
        ok: false,
        request_id: requestId,
        error: 'request_id_mismatch',
        message: '收到的回执编号与当前请求不匹配，请刷新状态核验。',
      };
    }
    if (!requestId) {
      requestId = env.request_id;
      opts.onRequestId?.(requestId);
    }
    if (env.status === 'succeeded') {
      return {
        ok: true,
        request_id: env.request_id,
        status: 'succeeded',
        executor_node_id: env.executor_node_id,
        result: (env.result ?? {}) as T,
      };
    }
    if (env.status === 'failed' || env.status === 'expired') {
      return {
        ok: false,
        expired: env.status === 'expired',
        request_id: env.request_id,
        error: env.error || env.status,
        message: env.message || env.error || (env.status === 'expired' ? '请求已过期，请重试。' : '操作失败'),
      };
    }
    // pending / in_progress / pulled -> continue GET long-poll
    if (env.status === 'pending' || env.status === 'in_progress' || env.status === 'pulled') {
      if (now() - attemptStart < 150) {
        await sleep(250);
      }
      continue;
    }
    return {
      ok: false,
      request_id: env.request_id,
      error: `unknown_status:${env.status}`,
      message: env.message || `收到未知状态：${env.status}`,
    };
  }
}

// ── 14 controlled typed operation helpers ──

export type OpenCodeV2DegradedScope = 'provider' | 'credential' | 'model' | string;

export interface ListIntegrationsResult {
  integrations: OpenCodeV2IntegrationSummary[];
  degraded?: ReadonlyArray<OpenCodeV2DegradedScope> | boolean;
}

export interface GetIntegrationResult {
  integration: OpenCodeV2IntegrationSummary;
}

export interface ConnectKeyResult {
  integrationID: string;
  connected: boolean;
  credential?: OpenCodeV2CredentialSummary | null;
  catalog?: unknown;
}

export interface AuthAttemptResult {
  attempt: OpenCodeV2AuthAttempt;
}

export interface OAuthCompleteResult {
  integrationID: string;
  attemptID: string;
  completed: boolean;
  attempt?: OpenCodeV2AuthAttempt | null;
  credential?: OpenCodeV2CredentialSummary | null;
  catalog?: unknown;
}

export interface AuthCancelResult {
  cancelled: boolean;
}

export interface ListCredentialsResult {
  credentials: OpenCodeV2CredentialSummary[];
}

export interface CredentialMutationResult {
  credential?: OpenCodeV2CredentialSummary | null;
  catalog?: unknown;
  deleted?: boolean;
}

export interface ListCustomProvidersResult {
  providers: OpenCodeV2CustomProviderSummary[];
}

export interface UpsertCustomProviderResult {
  provider: OpenCodeV2CustomProviderSummary;
  created: boolean;
  envWritten?: string;
  apply: OpenCodeV2ApplyHint;
}

export type CodexProviderReloadState = 'reloaded' | 'pending_idle' | 'restart_required' | string;

export interface DeleteCustomProviderResult {
  providerID: string;
  deleted: boolean;
  removedEnvNames: string[];
  apply: OpenCodeV2ApplyHint;
  /** #6198 (PR 1a/1b) — Codex hot-reload ACK allowlist fields. */
  reloadState?: CodexProviderReloadState | null;
  generation?: number | null;
  activeSource?: CodexModelSourceSnapshot | null;
  restoredDefaultOpenAiLogin?: boolean;
}

export interface ApplyHubProviderResult {
  hubProviderId: string;
  provider: OpenCodeV2CustomProviderSummary;
  created: boolean;
  envWritten?: string;
  apply: OpenCodeV2ApplyHint;
  /** #6198 (PR 1a/1b) — Codex hot-reload ACK allowlist fields. */
  reloadState?: CodexProviderReloadState | null;
  generation?: number | null;
  activeSource?: CodexModelSourceSnapshot | null;
  restoredDefaultOpenAiLogin?: boolean;
}

export type OpenCodeV2ProviderReadbackStatus<T = unknown> =
  | { kind: 'succeeded'; request_id: string; result: T }
  | { kind: 'pending'; request_id: string; status: string }
  | { kind: 'failed'; request_id: string; expired?: boolean; error: string; message?: string }
  | { kind: 'mismatch'; expected_request_id: string; actual_request_id: string }
  | { kind: 'transient'; error: string }
  | { kind: 'unsupported' };

/**
 * Single read-only GET poll for an existing `request_id` (NEVER posts a new write).
 * Used by `#6198` `尚未确认 · 刷新状态` to inspect in-flight/timed-out switches safely.
 */
export async function pollOpenCodeV2ProviderRequest<T = unknown>(
  cfg: Pick<HubConfig, 'serverUrl' | 'token' | 'networkId'>,
  nodeId: string,
  requestId: string,
  opts: Pick<OpenCodeV2CallOptions, 'signal' | 'waitMs' | 'fetchImpl'> = {},
): Promise<OpenCodeV2ProviderReadbackStatus<T>> {
  const fetcher = opts.fetchImpl ?? ((u: string, init?: RequestInit) => appFetch(u, init));
  const waitMs = Math.max(500, Math.min(opts.waitMs ?? 2_000, OPENCODE_V2_PROVIDER_WAIT_MS));
  const url = buildProviderUrl(cfg, nodeId, requestId, waitMs);
  let res: Response;
  try {
    res = await fetcher(url, {
      method: 'GET',
      headers: {
        Authorization: `Bearer ${cfg.token}`,
        'Content-Type': 'application/json',
      },
      signal: opts.signal,
    });
  } catch (e) {
    return { kind: 'transient', error: e instanceof Error ? e.message : String(e) };
  }
  const text = await res.text().catch(() => '');
  const classified = classifyOpenCodeV2ProviderResponse<T>(res.status, text);
  if (classified.kind === 'unsupported') return { kind: 'unsupported' };
  if (classified.kind === 'transient') return { kind: 'transient', error: classified.error };
  if (classified.kind === 'error') {
    return { kind: 'failed', request_id: requestId, error: classified.error, message: classified.message };
  }
  const env = classified.payload;
  if (env.request_id !== requestId) {
    return { kind: 'mismatch', expected_request_id: requestId, actual_request_id: env.request_id };
  }
  if (env.status === 'succeeded') {
    return { kind: 'succeeded', request_id: env.request_id, result: (env.result ?? {}) as T };
  }
  if (env.status === 'failed' || env.status === 'expired') {
    return {
      kind: 'failed',
      request_id: env.request_id,
      expired: env.status === 'expired',
      error: env.error || env.status,
      message: env.message || env.error || undefined,
    };
  }
  return { kind: 'pending', request_id: env.request_id, status: env.status };
}

export const listOpenCodeV2Integrations = (
  cfg: Pick<HubConfig, 'serverUrl' | 'token' | 'networkId'>,
  nodeId: string,
  opts?: OpenCodeV2CallOptions,
) => callOpenCodeV2Provider<ListIntegrationsResult>(cfg, nodeId, { op: 'list_integrations' }, opts);

export const getOpenCodeV2Integration = (
  cfg: Pick<HubConfig, 'serverUrl' | 'token' | 'networkId'>,
  nodeId: string,
  integrationID: string,
  opts?: OpenCodeV2CallOptions,
) => callOpenCodeV2Provider<GetIntegrationResult>(cfg, nodeId, { op: 'get_integration', integrationID }, opts);

export const connectOpenCodeV2Key = (
  cfg: Pick<HubConfig, 'serverUrl' | 'token' | 'networkId'>,
  nodeId: string,
  params:
    | { integrationID: string; key: string; answer?: OpenCodeV2AnswerMap; label?: string }
    | { integrationID: string; secretKeyRef: string; answer?: OpenCodeV2AnswerMap; label?: string },
  opts?: OpenCodeV2CallOptions,
) => {
  const req: OpenCodeV2ConnectKeyRequest = 'secretKeyRef' in params
    ? {
        op: 'connect_key',
        integrationID: params.integrationID,
        secretKeyRef: params.secretKeyRef,
        ...(params.answer && Object.keys(params.answer).length ? { answer: params.answer } : {}),
        ...(params.label?.trim() ? { label: params.label.trim() } : {}),
      }
    : {
        op: 'connect_key',
        integrationID: params.integrationID,
        key: params.key,
        ...(params.answer && Object.keys(params.answer).length ? { answer: params.answer } : {}),
        ...(params.label?.trim() ? { label: params.label.trim() } : {}),
      };
  return callOpenCodeV2Provider<ConnectKeyResult>(cfg, nodeId, req, opts);
};

export const startOpenCodeV2OAuth = (
  cfg: Pick<HubConfig, 'serverUrl' | 'token' | 'networkId'>,
  nodeId: string,
  params: { integrationID: string; methodID?: string; label?: string; answer?: OpenCodeV2AnswerMap },
  opts?: OpenCodeV2CallOptions,
) => callOpenCodeV2Provider<AuthAttemptResult>(cfg, nodeId, { op: 'oauth_start', ...params }, opts);

export const pollOpenCodeV2OAuthStatus = (
  cfg: Pick<HubConfig, 'serverUrl' | 'token' | 'networkId'>,
  nodeId: string,
  params: { integrationID: string; attemptID: string },
  opts?: OpenCodeV2CallOptions,
) => callOpenCodeV2Provider<AuthAttemptResult>(cfg, nodeId, { op: 'oauth_status', ...params }, opts);

export const completeOpenCodeV2OAuth = (
  cfg: Pick<HubConfig, 'serverUrl' | 'token' | 'networkId'>,
  nodeId: string,
  params: { integrationID: string; attemptID: string; code?: string; callbackURL?: string; label?: string; answer?: OpenCodeV2AnswerMap },
  opts?: OpenCodeV2CallOptions,
) => callOpenCodeV2Provider<OAuthCompleteResult>(cfg, nodeId, { op: 'oauth_complete', ...params }, opts);

export const cancelOpenCodeV2OAuth = (
  cfg: Pick<HubConfig, 'serverUrl' | 'token' | 'networkId'>,
  nodeId: string,
  params: { integrationID: string; attemptID: string },
  opts?: OpenCodeV2CallOptions,
) => callOpenCodeV2Provider<AuthCancelResult>(cfg, nodeId, { op: 'oauth_cancel', ...params }, opts);

export const startOpenCodeV2Command = (
  cfg: Pick<HubConfig, 'serverUrl' | 'token' | 'networkId'>,
  nodeId: string,
  params: { integrationID: string; methodID?: string; label?: string; answer?: OpenCodeV2AnswerMap },
  opts?: OpenCodeV2CallOptions,
) => callOpenCodeV2Provider<AuthAttemptResult>(cfg, nodeId, { op: 'command_start', ...params }, opts);

export const pollOpenCodeV2CommandStatus = (
  cfg: Pick<HubConfig, 'serverUrl' | 'token' | 'networkId'>,
  nodeId: string,
  params: { integrationID: string; attemptID: string },
  opts?: OpenCodeV2CallOptions,
) => callOpenCodeV2Provider<AuthAttemptResult>(cfg, nodeId, { op: 'command_status', ...params }, opts);

export const cancelOpenCodeV2Command = (
  cfg: Pick<HubConfig, 'serverUrl' | 'token' | 'networkId'>,
  nodeId: string,
  params: { integrationID: string; attemptID: string },
  opts?: OpenCodeV2CallOptions,
) => callOpenCodeV2Provider<AuthCancelResult>(cfg, nodeId, { op: 'command_cancel', ...params }, opts);

export const listOpenCodeV2Credentials = (
  cfg: Pick<HubConfig, 'serverUrl' | 'token' | 'networkId'>,
  nodeId: string,
  opts?: OpenCodeV2CallOptions,
) => callOpenCodeV2Provider<ListCredentialsResult>(cfg, nodeId, { op: 'list_credentials' }, opts);

export const renameOpenCodeV2Credential = (
  cfg: Pick<HubConfig, 'serverUrl' | 'token' | 'networkId'>,
  nodeId: string,
  params: { credentialID: string; label: string },
  opts?: OpenCodeV2CallOptions,
) => callOpenCodeV2Provider<CredentialMutationResult>(cfg, nodeId, { op: 'rename_credential', ...params }, opts);

export const activateOpenCodeV2Credential = (
  cfg: Pick<HubConfig, 'serverUrl' | 'token' | 'networkId'>,
  nodeId: string,
  params: { credentialID: string },
  opts?: OpenCodeV2CallOptions,
) => callOpenCodeV2Provider<CredentialMutationResult>(cfg, nodeId, { op: 'activate_credential', ...params }, opts);

export const deleteOpenCodeV2Credential = (
  cfg: Pick<HubConfig, 'serverUrl' | 'token' | 'networkId'>,
  nodeId: string,
  params: { credentialID: string },
  opts?: OpenCodeV2CallOptions,
) => callOpenCodeV2Provider<CredentialMutationResult>(cfg, nodeId, { op: 'delete_credential', ...params }, opts);

// ── 4 controlled custom provider & Hub Provider apply ops (#6077 / PR #4144) ──

export const listOpenCodeV2CustomProviders = (
  cfg: Pick<HubConfig, 'serverUrl' | 'token' | 'networkId'>,
  nodeId: string,
  opts?: OpenCodeV2CallOptions,
) => callOpenCodeV2Provider<ListCustomProvidersResult>(cfg, nodeId, { op: 'list_custom_providers' }, opts);

export const upsertOpenCodeV2CustomProvider = (
  cfg: Pick<HubConfig, 'serverUrl' | 'token' | 'networkId'>,
  nodeId: string,
  params: Omit<OpenCodeV2UpsertCustomProviderRequest, 'op'>,
  opts?: OpenCodeV2CallOptions,
) => {
  const hasModels = Array.isArray(params.models)
    ? params.models.length > 0
    : Boolean(params.models && Object.keys(params.models).length > 0);
  const base: OpenCodeV2UpsertCustomProviderBase = {
    op: 'upsert_custom_provider',
    id: params.id,
    package: params.package,
    settings: params.settings,
    ...(params.name?.trim() ? { name: params.name.trim() } : {}),
    ...(params.headers && Object.keys(params.headers).length ? { headers: params.headers } : {}),
    ...(hasModels ? { models: params.models } : {}),
    ...(Array.isArray(params.env) && params.env.length > 0 ? { env: params.env } : {}),
    ...(params.apiKeyEnvName?.trim() ? { apiKeyEnvName: params.apiKeyEnvName.trim() } : {}),
  };
  let req: OpenCodeV2UpsertCustomProviderRequest;
  if ('secretKeyRef' in params && typeof params.secretKeyRef === 'string' && params.secretKeyRef.trim()) {
    req = { ...base, secretKeyRef: params.secretKeyRef.trim() };
  } else if ('apiKey' in params && typeof params.apiKey === 'string' && params.apiKey.trim()) {
    req = { ...base, apiKey: params.apiKey.trim() };
  } else {
    req = base;
  }
  return callOpenCodeV2Provider<UpsertCustomProviderResult>(cfg, nodeId, req, opts);
};

export const deleteOpenCodeV2CustomProvider = (
  cfg: Pick<HubConfig, 'serverUrl' | 'token' | 'networkId'>,
  nodeId: string,
  params: { providerID: string; model?: string },
  opts?: OpenCodeV2CallOptions,
) => {
  const model = typeof params.model === 'string' && params.model.trim() ? params.model.trim() : undefined;
  return callOpenCodeV2Provider<DeleteCustomProviderResult>(
    cfg,
    nodeId,
    { op: 'delete_custom_provider', providerID: params.providerID, ...(model ? { model } : {}) },
    opts,
  );
};

/**
 * Applies an enabled Hub Provider (OpenCode V2: all 3 protocols; Codex embedded server: openai-responses &
 * openai-chat-completions) to a node via Hub encrypted relay. Never sends apiKey, hubProvider, or secretKeyRef.
 */
export const applyHubProviderToOpenCodeV2 = (
  cfg: Pick<HubConfig, 'serverUrl' | 'token' | 'networkId'>,
  nodeId: string,
  params: { hubProviderId: string; model?: string },
  opts?: OpenCodeV2CallOptions,
) => {
  const model = typeof params.model === 'string' && params.model.trim() ? params.model.trim() : undefined;
  return callOpenCodeV2Provider<ApplyHubProviderResult>(
    cfg,
    nodeId,
    { op: 'apply_hub_provider', hubProviderId: params.hubProviderId, ...(model ? { model } : {}) },
    opts,
  );
};
