/**
 * #6197 — 宿主机 Daemon 运行时一键安装控制面 HTTP 封装与脱敏错误映射（零 react-native 依赖）。
 *
 * 与 PR 1 Daemon / PR 2 Hub 线协议精确对齐：
 * - POST /api/nodes/:daemonNodeId/runtime-install
 *     { action: "start", runtime: "codex" } → { ok, request_id, runtime, state, stage? }
 *     { action: "recheck" }                 → 触发 Daemon 重跑 runtime_readiness 并回传快照
 * - GET  /api/nodes/:daemonNodeId/runtime-install/:requestId
 *     → { ok, request_id, runtime, state, stage?, version?, error_code?, error_message? }
 *
 * 安全红线：
 * - 严格白名单：客户端仅允许对 `"codex"` 发 `start`；
 * - 永不把远端原始 `error_message`、宿主机路径或凭据拼接到用户文案，仅按脱敏 `error_code` 映射固定人话；
 * - 超时 / 5xx / 网络中断一律落 `unconfirmed`（写入结果待确认），禁止调用方盲目重试 `start`。
 */
import { appFetch } from './app-fetch';
import type { HubConfig } from './api';

export const INSTALLABLE_CODEX_RUNTIME_ID = 'codex-app-server' as const;
export const INSTALLABLE_CODEX_WIRE_RUNTIME = 'codex' as const;
export const RUNTIME_INSTALL_REQUEST_TIMEOUT_MS = 15_000;
export const RUNTIME_INSTALL_POLL_MS = 1_000;
export const RUNTIME_INSTALL_MAX_POLLS = 180;

export type InstallableWireRuntime = typeof INSTALLABLE_CODEX_WIRE_RUNTIME;
export type RuntimeInstallWireState = 'installing' | 'verifying' | 'succeeded' | 'failed';

export interface RuntimeInstallWireResponse {
  ok?: boolean;
  request_id?: string;
  runtime?: string;
  state?: string;
  stage?: string | null;
  version?: string | null;
  error_code?: string | null;
  error_message?: string | null;
  error?: string | null;
}

export type RuntimeInstallCallResult =
  | {
      kind: 'ok';
      requestId: string;
      runtime: string;
      state: RuntimeInstallWireState;
      stage: string | null;
      version: string | null;
      errorCode: string | null;
    }
  | { kind: 'unconfirmed'; status: number; requestId: string | null }
  | { kind: 'forbidden'; status: number }
  | { kind: 'unsupported'; status: number }
  | { kind: 'error'; status: number; errorCode: string | null };

export type RuntimeRecheckResult =
  | { kind: 'ok' }
  | { kind: 'forbidden'; status: number }
  | { kind: 'unsupported'; status: number }
  | { kind: 'unconfirmed'; status: number }
  | { kind: 'error'; status: number; errorCode: string | null };

const VALID_STATES: ReadonlySet<string> = new Set(['installing', 'verifying', 'succeeded', 'failed']);
const SAFE_CODE_RE = /^[a-z0-9_.:-]{1,64}$/i;
const SAFE_REQ_ID_RE = /^[a-z0-9_.:-]{2,128}$/i;
const SAFE_VERSION_RE = /^[0-9A-Za-z._+-]{1,40}$/;

export function sanitizeInstallErrorCode(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim().toLowerCase();
  if (!trimmed || !SAFE_CODE_RE.test(trimmed)) return null;
  return trimmed;
}

export function sanitizeInstallRequestId(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  if (!trimmed || !SAFE_REQ_ID_RE.test(trimmed)) return null;
  return trimmed;
}

function sanitizeVersion(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  if (!trimmed || !SAFE_VERSION_RE.test(trimmed)) return null;
  return trimmed;
}

/** 严格按脱敏 error_code 映射 1 句人话；永不拼接远端原始 error_message、路径或凭据。 */
export function describeRuntimeInstallError(errorCode: string | null | undefined): string {
  const code = sanitizeInstallErrorCode(errorCode);
  switch (code) {
    case 'network_error':
    case 'download_failed':
    case 'registry_unreachable':
    case 'etimedout':
    case 'econnreset':
    case 'enotfound':
    case 'no_network':
      return '下载失败，请检查主机网络';
    case 'npm_not_found':
    case 'node_not_found':
    case 'missing_npm':
      return '主机缺少 npm，请先安装 Node.js';
    case 'permission_denied':
    case 'eacces':
    case 'eperm':
      return '主机目录权限不足，请检查服务权限';
    case 'disk_full':
    case 'enospc':
      return '主机磁盘空间不足，请清理后重试';
    case 'verify_failed':
    case 'version_check_failed':
      return '安装后验证未通过，请重试或手动安装';
    case 'busy':
    case 'already_running':
    case 'install_in_progress':
      return '该主机正在安装中，请稍候刷新状态';
    case 'timeout':
    case 'install_timeout':
      return '安装超时，请刷新状态确认结果';
    case 'forbidden':
    case 'unauthorized':
    case 'not_allowed':
      return '无权在此主机安装，请联系管理员';
    case 'unsupported_runtime':
    case 'not_allowlisted':
      return '此主机不支持自动安装';
    case 'daemon_offline':
    case 'node_offline':
      return '主机已离线，请恢复连接后再试';
    default:
      return '安装失败，请重试或手动安装';
  }
}

function buildUrl(cfg: HubConfig, daemonNodeId: string, suffix = ''): string {
  const base = cfg.serverUrl.replace(/\/+$/, '');
  const qs = cfg.networkId ? `?network_id=${encodeURIComponent(cfg.networkId)}` : '';
  return `${base}/api/nodes/${encodeURIComponent(daemonNodeId)}/runtime-install${suffix}${qs}`;
}

function authHeaders(cfg: HubConfig): Record<string, string> {
  return {
    ...(cfg.token ? { Authorization: `Bearer ${cfg.token}` } : {}),
    'Content-Type': 'application/json',
  };
}

async function fetchJsonWithTimeout(
  url: string,
  init: RequestInit,
  outerSignal?: AbortSignal,
  timeoutMs: number = RUNTIME_INSTALL_REQUEST_TIMEOUT_MS,
): Promise<{ status: number; ok: boolean; isJson: boolean; data: RuntimeInstallWireResponse | null; aborted: boolean; networkError: boolean }> {
  const ctrl = new AbortController();
  let timedOut = false;
  const onOuterAbort = () => ctrl.abort();
  if (outerSignal) {
    if (outerSignal.aborted) {
      return { status: 0, ok: false, isJson: false, data: null, aborted: true, networkError: false };
    }
    outerSignal.addEventListener('abort', onOuterAbort, { once: true });
  }
  const timer = setTimeout(() => {
    timedOut = true;
    ctrl.abort();
  }, timeoutMs);
  try {
    const res = await appFetch(url, { ...init, signal: ctrl.signal });
    const ct = (res.headers.get('content-type') || '').toLowerCase();
    const isJson = ct.includes('application/json');
    let data: RuntimeInstallWireResponse | null = null;
    if (isJson) {
      data = (await res.json().catch(() => null)) as RuntimeInstallWireResponse | null;
    }
    return { status: res.status, ok: res.ok, isJson, data, aborted: false, networkError: false };
  } catch {
    if (outerSignal?.aborted && !timedOut) {
      return { status: 0, ok: false, isJson: false, data: null, aborted: true, networkError: false };
    }
    return { status: 0, ok: false, isJson: false, data: null, aborted: false, networkError: true };
  } finally {
    clearTimeout(timer);
    if (outerSignal) outerSignal.removeEventListener('abort', onOuterAbort);
  }
}

export async function startRuntimeInstall(
  cfg: HubConfig,
  daemonNodeId: string,
  runtime: InstallableWireRuntime = INSTALLABLE_CODEX_WIRE_RUNTIME,
  signal?: AbortSignal,
): Promise<RuntimeInstallCallResult> {
  if (runtime !== INSTALLABLE_CODEX_WIRE_RUNTIME || !daemonNodeId.trim()) {
    return { kind: 'error', status: 400, errorCode: 'unsupported_runtime' };
  }
  const res = await fetchJsonWithTimeout(
    buildUrl(cfg, daemonNodeId),
    {
      method: 'POST',
      headers: authHeaders(cfg),
      body: JSON.stringify({ action: 'start', runtime: INSTALLABLE_CODEX_WIRE_RUNTIME }),
    },
    signal,
  );
  if (res.aborted || res.networkError) {
    return { kind: 'unconfirmed', status: 0, requestId: null };
  }
  if (res.status === 403 || res.status === 401) {
    return { kind: 'forbidden', status: res.status };
  }
  if (res.status === 404 || res.status === 501 || !res.isJson || !res.data) {
    if (res.status >= 500) return { kind: 'unconfirmed', status: res.status, requestId: null };
    return { kind: 'unsupported', status: res.status };
  }
  if (res.status >= 500) {
    return { kind: 'unconfirmed', status: res.status, requestId: sanitizeInstallRequestId(res.data.request_id) };
  }
  if (!res.ok || res.data.ok === false) {
    const code = sanitizeInstallErrorCode(res.data.error_code ?? res.data.error);
    return { kind: 'error', status: res.status, errorCode: code };
  }
  const reqId = sanitizeInstallRequestId(res.data.request_id);
  const rawState = typeof res.data.state === 'string' && VALID_STATES.has(res.data.state)
    ? (res.data.state as RuntimeInstallWireState)
    : 'installing';
  if (!reqId) {
    return { kind: 'unconfirmed', status: res.status, requestId: null };
  }
  return {
    kind: 'ok',
    requestId: reqId,
    runtime: typeof res.data.runtime === 'string' && res.data.runtime ? res.data.runtime : INSTALLABLE_CODEX_WIRE_RUNTIME,
    state: rawState,
    stage: typeof res.data.stage === 'string' ? res.data.stage : null,
    version: sanitizeVersion(res.data.version),
    errorCode: sanitizeInstallErrorCode(res.data.error_code ?? res.data.error),
  };
}

export async function readRuntimeInstall(
  cfg: HubConfig,
  daemonNodeId: string,
  requestId: string,
  signal?: AbortSignal,
): Promise<RuntimeInstallCallResult> {
  const cleanId = sanitizeInstallRequestId(requestId);
  if (!cleanId || !daemonNodeId.trim()) {
    return { kind: 'unconfirmed', status: 0, requestId: null };
  }
  const res = await fetchJsonWithTimeout(
    buildUrl(cfg, daemonNodeId, `/${encodeURIComponent(cleanId)}`),
    {
      method: 'GET',
      headers: authHeaders(cfg),
    },
    signal,
  );
  if (res.aborted || res.networkError) {
    return { kind: 'unconfirmed', status: 0, requestId: cleanId };
  }
  if (res.status === 403 || res.status === 401) {
    return { kind: 'forbidden', status: res.status };
  }
  if (res.status >= 500) {
    return { kind: 'unconfirmed', status: res.status, requestId: cleanId };
  }
  if (res.status === 404 || res.status === 501 || !res.isJson || !res.data) {
    return { kind: 'unconfirmed', status: res.status, requestId: cleanId };
  }
  // 严格校验 request_id：错号响应一律丢弃（以 unconfirmed / 交由调用方按 id 过滤）
  const respId = sanitizeInstallRequestId(res.data.request_id);
  if (respId && respId !== cleanId) {
    return { kind: 'unconfirmed', status: res.status, requestId: respId };
  }
  if (!res.ok || res.data.ok === false) {
    const code = sanitizeInstallErrorCode(res.data.error_code ?? res.data.error);
    if (res.data.state === 'failed') {
      return {
        kind: 'ok',
        requestId: cleanId,
        runtime: typeof res.data.runtime === 'string' && res.data.runtime ? res.data.runtime : INSTALLABLE_CODEX_WIRE_RUNTIME,
        state: 'failed',
        stage: typeof res.data.stage === 'string' ? res.data.stage : null,
        version: sanitizeVersion(res.data.version),
        errorCode: code,
      };
    }
    return { kind: 'error', status: res.status, errorCode: code };
  }
  const rawState = typeof res.data.state === 'string' && VALID_STATES.has(res.data.state)
    ? (res.data.state as RuntimeInstallWireState)
    : null;
  if (!rawState) {
    return { kind: 'unconfirmed', status: res.status, requestId: cleanId };
  }
  return {
    kind: 'ok',
    requestId: respId ?? cleanId,
    runtime: typeof res.data.runtime === 'string' && res.data.runtime ? res.data.runtime : INSTALLABLE_CODEX_WIRE_RUNTIME,
    state: rawState,
    stage: typeof res.data.stage === 'string' ? res.data.stage : null,
    version: sanitizeVersion(res.data.version),
    errorCode: sanitizeInstallErrorCode(res.data.error_code ?? res.data.error),
  };
}

export async function triggerRuntimeRecheck(
  cfg: HubConfig,
  daemonNodeId: string,
  signal?: AbortSignal,
): Promise<RuntimeRecheckResult> {
  if (!daemonNodeId.trim()) {
    return { kind: 'error', status: 400, errorCode: 'invalid_daemon' };
  }
  const res = await fetchJsonWithTimeout(
    buildUrl(cfg, daemonNodeId),
    {
      method: 'POST',
      headers: authHeaders(cfg),
      body: JSON.stringify({ action: 'recheck' }),
    },
    signal,
  );
  if (res.aborted || res.networkError) {
    return { kind: 'unconfirmed', status: 0 };
  }
  if (res.status === 403 || res.status === 401) {
    return { kind: 'forbidden', status: res.status };
  }
  if (res.status === 404 || res.status === 501 || !res.isJson || !res.data) {
    if (res.status >= 500) return { kind: 'unconfirmed', status: res.status };
    return { kind: 'unsupported', status: res.status };
  }
  if (res.status >= 500) {
    return { kind: 'unconfirmed', status: res.status };
  }
  if (!res.ok || res.data.ok === false) {
    return { kind: 'error', status: res.status, errorCode: sanitizeInstallErrorCode(res.data.error_code ?? res.data.error) };
  }
  return { kind: 'ok' };
}
