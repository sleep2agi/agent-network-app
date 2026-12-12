/**
 * #6138 (父卡 #6131 PR 3) — Codex 节点脱敏账号投影与单节点 Device Code 登录数据层（零 react-native 依赖）。
 *
 * 与 Hub PR #4178（`server/src/codex-login.ts` & `server/src/server.ts`）精确对齐：
 * - 消费 `codex_login_capable`、`codex_login_state`、`codex_account`（含前端第三层脱敏与疑似凭据拒绝防线）；
 * - 封装 `POST /api/nodes/:nodeId/codex-login`（`{ action: 'start' | 'read' | 'cancel', login_id? }`）与
 *   `GET /api/nodes/:nodeId/codex-login/:requestId`；
 * - 严格白名单：仅接受精确匹配的 `verificationUrl === 'https://auth.openai.com/codex/device'` 与合法 `userCode`，
 *   其余一律拒绝，绝不渲染或打开非白名单 URL；
 * - 老 Hub（0.9.3）/ 老节点遇到 `404` / `501` / `403` 时优雅降级，绝不弹红条报错。
 */
import { appFetch } from './app-fetch';
import type { HubConfig, HubNode, NodeConfigRead, Session } from './api';

export const CODEX_DEVICE_VERIFICATION_URL = 'https://auth.openai.com/codex/device' as const;
export const CODEX_LOGIN_POLL_INTERVAL_MS = 2_000;
export const CODEX_LOGIN_START_WAIT_MS = 15_000;
export const CODEX_LOGIN_READ_WAIT_MS = 8_000;
export const CODEX_LOGIN_MAX_POLL_STEPS = 20;

export type CodexLoginState = 'logged_in' | 'expired' | 'needs_login';
export type CodexLoginAction = 'start' | 'read' | 'cancel';
export type CodexDeviceLoginStatus =
  | 'idle'
  | 'starting'
  | 'awaiting_user'
  | 'authenticated'
  | 'cancelled'
  | 'failed'
  | 'expired';

export interface CodexLoginProjection {
  isCodex: boolean;
  capable: boolean;
  state: CodexLoginState | null;
  account: string | null;
}

export interface CodexDeviceLoginChallenge {
  loginId: string;
  verificationUrl: typeof CODEX_DEVICE_VERIFICATION_URL;
  userCode: string;
  expiresAt: number;
}

export interface CodexDeviceLoginView {
  loginId: string | null;
  status: CodexDeviceLoginStatus;
  challenge?: CodexDeviceLoginChallenge;
  error?: string;
  account?: string | null;
}

export type CodexLoginCommandResult =
  | { kind: 'ok'; view: CodexDeviceLoginView }
  | { kind: 'cancelled'; cancelled: boolean }
  | { kind: 'unsupported'; status: number }
  | { kind: 'forbidden'; error: string }
  | { kind: 'error'; error: string };

const LOGIN_ID_RE = /^[A-Za-z0-9._-]{4,80}$/;
const VALID_DEVICE_CODE_RE = /^[A-Z0-9]{3,8}(?:-[A-Z0-9]{3,8}){1,3}$/;
const CTRL_OR_WS_RE = /[\u0000-\u0020\u007f]/;
const SUSPICIOUS_TOKEN_RE = /(?:^eyJ[A-Za-z0-9_-]{8,}\.|^(?:sk|rt|sess|oa|oat|org|proj)[-_][A-Za-z0-9_-]{8,}|\bBearer\s+)/i;

const VALID_DEVICE_STATUSES = new Set<CodexDeviceLoginStatus>([
  'idle',
  'starting',
  'awaiting_user',
  'authenticated',
  'cancelled',
  'failed',
  'expired',
]);

export function isCodexRuntime(runtime?: string | null): boolean {
  return typeof runtime === 'string' && /codex/i.test(runtime.trim());
}

/** 严格精确白名单：仅允许 `https://auth.openai.com/codex/device`，拒绝任何变体、子路径或查询串。 */
export function isAllowedCodexVerificationUrl(
  raw: unknown,
): raw is typeof CODEX_DEVICE_VERIFICATION_URL {
  return raw === CODEX_DEVICE_VERIFICATION_URL;
}

export function sanitizeCodexLoginState(raw: unknown): CodexLoginState | null {
  if (raw === 'logged_in' || raw === 'expired' || raw === 'needs_login') return raw;
  return null;
}

/**
 * 前端第三层账号脱敏防线（对齐 #6115 / #6131 / Hub #4178）：
 * - 拒绝 JWT、API key、`rt_`/`sess-`/`oa_`/`oat_`/`org-`/`proj_`、Bearer、控制字符或超长无 `@` 凭据串；
 * - 若意外收到明文邮箱（含 `@` 但不含 `***`），强制按同口径脱敏；
 * - 保留 Hub 已脱敏的邮箱（如 `van***hu@gmail.com`）。
 */
export function sanitizeCodexAccount(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  if (!trimmed || trimmed.length > 120) return null;
  if (CTRL_OR_WS_RE.test(trimmed) || SUSPICIOUS_TOKEN_RE.test(trimmed)) return null;

  const at = trimmed.indexOf('@');
  if (at > 0 && at < trimmed.length - 1 && trimmed.indexOf('@', at + 1) === -1) {
    const local = trimmed.slice(0, at);
    const domain = trimmed.slice(at + 1);
    if (!domain.includes('.') || domain.length > 80) return null;
    if (local.includes('***')) return `${local}@${domain}`;
    const chars = Array.from(local);
    let maskedLocal: string;
    if (chars.length <= 2) maskedLocal = `${chars[0] ?? ''}***`;
    else if (chars.length <= 5) maskedLocal = `${chars.slice(0, 2).join('')}***`;
    else maskedLocal = `${chars.slice(0, 3).join('')}***${chars.slice(-2).join('')}`;
    return `${maskedLocal}@${domain}`;
  }

  // 非邮箱展示串：拒绝无脱敏且疑似凭据的长串，仅允许短脱敏标识（如 `usr***ab`）
  if (trimmed.length >= 24 || !trimmed.includes('***')) return null;
  return trimmed;
}

/** 合并 node / session / configRead 三源投影，优先权威字段并保持老 Hub 兼容。 */
export function extractCodexLoginProjection(
  node?: Pick<HubNode, 'runtime' | 'codex_login_capable' | 'codex_login_state' | 'codex_account' | 'config_snapshot'> | null,
  session?: Pick<Session, 'runtime' | 'agent' | 'codex_login_capable' | 'codex_login_state' | 'codex_account'> | null,
  configRead?: Pick<NodeConfigRead, 'runtime' | 'codex_login_capable' | 'codex_login_state' | 'codex_account'> | null,
): CodexLoginProjection {
  const isCodex = isCodexRuntime(node?.runtime)
    || isCodexRuntime(session?.runtime)
    || isCodexRuntime(session?.agent)
    || isCodexRuntime(configRead?.runtime);

  const snap = node?.config_snapshot;
  const capable = configRead?.codex_login_capable === true
    || node?.codex_login_capable === true
    || session?.codex_login_capable === true
    || snap?.codex_login_capable === true;

  const state = sanitizeCodexLoginState(
    configRead?.codex_login_state
      ?? node?.codex_login_state
      ?? session?.codex_login_state
      ?? snap?.codex_login_state,
  );

  const account = state === 'needs_login'
    ? null
    : sanitizeCodexAccount(
      configRead?.codex_account
        ?? node?.codex_account
        ?? session?.codex_account
        ?? snap?.codex_account,
    );

  return { isCodex, capable, state, account };
}

export function formatCodexCountdown(expiresAt: number, now = Date.now()): string {
  const remainSec = Math.max(0, Math.ceil((expiresAt - now) / 1000));
  const mins = Math.floor(remainSec / 60);
  const secs = remainSec % 60;
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

/** 严格校验节点返回的 Device Code 视图：白名单 URL + 合法 userCode + 脱敏账号。 */
export function sanitizeCodexDeviceLoginView(
  raw: unknown,
): { ok: true; view: CodexDeviceLoginView } | { ok: false; error: 'invalid_challenge' } {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return { ok: false, error: 'invalid_challenge' };
  }
  const obj = raw as Record<string, unknown>;
  const status = typeof obj.status === 'string' && VALID_DEVICE_STATUSES.has(obj.status as CodexDeviceLoginStatus)
    ? (obj.status as CodexDeviceLoginStatus)
    : null;
  if (!status) return { ok: false, error: 'invalid_challenge' };

  let loginId: string | null = null;
  if (obj.loginId === null || obj.loginId === undefined) {
    loginId = null;
  } else if (typeof obj.loginId === 'string' && LOGIN_ID_RE.test(obj.loginId.trim())) {
    loginId = obj.loginId.trim();
  } else {
    return { ok: false, error: 'invalid_challenge' };
  }

  let challenge: CodexDeviceLoginChallenge | undefined;
  if (obj.challenge !== undefined && obj.challenge !== null) {
    if (typeof obj.challenge !== 'object' || Array.isArray(obj.challenge)) {
      return { ok: false, error: 'invalid_challenge' };
    }
    const c = obj.challenge as Record<string, unknown>;
    if (!isAllowedCodexVerificationUrl(c.verificationUrl)) {
      return { ok: false, error: 'invalid_challenge' };
    }
    if (typeof c.userCode !== 'string' || !VALID_DEVICE_CODE_RE.test(c.userCode.trim())) {
      return { ok: false, error: 'invalid_challenge' };
    }
    if (typeof c.loginId !== 'string' || !LOGIN_ID_RE.test(c.loginId.trim())) {
      return { ok: false, error: 'invalid_challenge' };
    }
    if (typeof c.expiresAt !== 'number' || !Number.isFinite(c.expiresAt) || c.expiresAt <= 0) {
      return { ok: false, error: 'invalid_challenge' };
    }
    challenge = {
      loginId: c.loginId.trim(),
      verificationUrl: CODEX_DEVICE_VERIFICATION_URL,
      userCode: c.userCode.trim(),
      expiresAt: c.expiresAt,
    };
  }

  if (status === 'awaiting_user' && !challenge) {
    return { ok: false, error: 'invalid_challenge' };
  }

  const account = obj.account !== undefined ? sanitizeCodexAccount(obj.account) : undefined;
  const error = typeof obj.error === 'string' && obj.error.trim() ? obj.error.trim().slice(0, 120) : undefined;

  return {
    ok: true,
    view: {
      loginId: loginId ?? challenge?.loginId ?? null,
      status,
      ...(challenge ? { challenge } : {}),
      ...(error ? { error } : {}),
      ...(account !== undefined ? { account } : {}),
    },
  };
}

function normalizeBaseUrl(serverUrl: string): string {
  return serverUrl.trim().replace(/\/+$/, '');
}

export function codexLoginPostPath(nodeId: string, networkId?: string, waitMs?: number): string {
  const params = new URLSearchParams();
  if (networkId?.trim()) params.set('network_id', networkId.trim());
  if (typeof waitMs === 'number' && Number.isFinite(waitMs) && waitMs >= 0) {
    params.set('wait_ms', String(Math.floor(waitMs)));
  }
  const qs = params.toString();
  return `/api/nodes/${encodeURIComponent(nodeId.trim())}/codex-login${qs ? `?${qs}` : ''}`;
}

export function codexLoginGetPath(
  nodeId: string,
  requestId: string,
  networkId?: string,
  waitMs?: number,
): string {
  const params = new URLSearchParams();
  if (networkId?.trim()) params.set('network_id', networkId.trim());
  if (typeof waitMs === 'number' && Number.isFinite(waitMs) && waitMs >= 0) {
    params.set('wait_ms', String(Math.floor(waitMs)));
  }
  const qs = params.toString();
  return `/api/nodes/${encodeURIComponent(nodeId.trim())}/codex-login/${encodeURIComponent(requestId.trim())}${qs ? `?${qs}` : ''}`;
}

async function parseJsonSafe(res: Response): Promise<Record<string, unknown> | null> {
  try {
    const text = await res.text();
    if (!text.trim()) return null;
    const parsed = JSON.parse(text);
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed)
      ? (parsed as Record<string, unknown>)
      : null;
  } catch {
    return null;
  }
}

function interpretTerminalBody(
  action: CodexLoginAction,
  body: Record<string, unknown>,
): CodexLoginCommandResult {
  if (body.ok !== true) {
    const err = typeof body.error === 'string' && body.error.trim()
      ? body.error.trim()
      : (typeof body.status === 'string' ? body.status : 'codex_login_failed');
    return { kind: 'error', error: err };
  }
  if (action === 'cancel') {
    const resObj = body.result && typeof body.result === 'object' ? (body.result as Record<string, unknown>) : null;
    return { kind: 'cancelled', cancelled: resObj?.cancelled !== false };
  }
  if (body.result === undefined && body.status === undefined) {
    return { kind: 'unsupported', status: 200 };
  }
  const sanitized = sanitizeCodexDeviceLoginView(body.result);
  if (!sanitized.ok) return { kind: 'error', error: sanitized.error };
  return { kind: 'ok', view: sanitized.view };
}

function sleepAbortable(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(new Error('aborted'));
      return;
    }
    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    const onAbort = () => {
      clearTimeout(timer);
      reject(new Error('aborted'));
    };
    signal?.addEventListener('abort', onAbort, { once: true });
  });
}

/**
 * 执行一次单节点 Codex Device Code 命令（`start` / `read` / `cancel`），
 * 自动处理长轮询 `pending: true` 与 `409 codex_login_request_in_progress` 续查，
 * 遇到老 Hub `404` / `501` 或权限拒绝 `403` 时优雅返回状态，绝不抛未捕获异常。
 */
export async function runCodexLoginCommand(
  cfg: Pick<HubConfig, 'serverUrl' | 'token' | 'networkId'>,
  nodeId: string,
  action: CodexLoginAction,
  opts: {
    loginId?: string;
    waitMs?: number;
    pollDelayMs?: number;
    maxPollSteps?: number;
    signal?: AbortSignal;
    fetchImpl?: typeof appFetch;
  } = {},
): Promise<CodexLoginCommandResult> {
  const base = normalizeBaseUrl(cfg.serverUrl);
  const targetId = nodeId.trim();
  if (!base || !cfg.token?.trim() || !targetId) {
    return { kind: 'unsupported', status: 400 };
  }

  const doFetch = opts.fetchImpl ?? appFetch;
  const authHeaders: Record<string, string> = {
    Authorization: `Bearer ${cfg.token}`,
    Accept: 'application/json',
  };
  const waitMs = opts.waitMs ?? (action === 'start' ? CODEX_LOGIN_START_WAIT_MS : CODEX_LOGIN_READ_WAIT_MS);
  const payloadBody: Record<string, string> = { action };
  if (opts.loginId?.trim()) payloadBody.login_id = opts.loginId.trim();

  const postRes = await doFetch(`${base}${codexLoginPostPath(targetId, cfg.networkId, waitMs)}`, {
    method: 'POST',
    headers: { ...authHeaders, 'Content-Type': 'application/json' },
    body: JSON.stringify(payloadBody),
    signal: opts.signal,
  });

  if (postRes.status === 404 || postRes.status === 501) {
    return { kind: 'unsupported', status: postRes.status };
  }
  const postBody = await parseJsonSafe(postRes);
  if (postRes.status === 403) {
    const err = typeof postBody?.error === 'string' ? postBody.error : 'forbidden';
    return { kind: 'forbidden', error: err };
  }
  if (!postBody) {
    return postRes.ok
      ? { kind: 'unsupported', status: postRes.status }
      : { kind: 'error', error: `HTTP ${postRes.status}` };
  }

  let pendingReqId: string | null = null;
  if (postRes.status === 409 && typeof postBody.request_id === 'string' && postBody.request_id.trim()) {
    pendingReqId = postBody.request_id.trim();
  } else if (postRes.ok && postBody.pending === true && typeof postBody.request_id === 'string' && postBody.request_id.trim()) {
    pendingReqId = postBody.request_id.trim();
  } else if (!postRes.ok) {
    const err = typeof postBody.error === 'string' && postBody.error.trim()
      ? postBody.error.trim()
      : `HTTP ${postRes.status}`;
    return { kind: 'error', error: err };
  } else {
    return interpretTerminalBody(action, postBody);
  }

  // `cancel` 仅需尽力派发，不强制长时间轮询
  if (action === 'cancel' && waitMs === 0) {
    return { kind: 'cancelled', cancelled: true };
  }

  const maxSteps = opts.maxPollSteps ?? CODEX_LOGIN_MAX_POLL_STEPS;
  const pollDelay = opts.pollDelayMs ?? 600;
  for (let step = 0; step < maxSteps; step++) {
    if (opts.signal?.aborted) return { kind: 'error', error: 'aborted' };
    if (step > 0 && pollDelay > 0) {
      await sleepAbortable(pollDelay, opts.signal);
    }
    const getRes = await doFetch(
      `${base}${codexLoginGetPath(targetId, pendingReqId, cfg.networkId, CODEX_LOGIN_READ_WAIT_MS)}`,
      { method: 'GET', headers: authHeaders, signal: opts.signal },
    );
    if (getRes.status === 404 || getRes.status === 501) {
      return { kind: 'unsupported', status: getRes.status };
    }
    const getBody = await parseJsonSafe(getRes);
    if (getRes.status === 403) {
      return { kind: 'forbidden', error: typeof getBody?.error === 'string' ? getBody.error : 'forbidden' };
    }
    if (!getBody) {
      return { kind: 'error', error: `HTTP ${getRes.status}` };
    }
    if (getRes.ok && getBody.pending === true) continue;
    return interpretTerminalBody(action, getBody);
  }
  return { kind: 'error', error: 'timeout' };
}

/** 弹窗关闭或组件卸载时尽力发送 cancel 清理节点侧进行中的登录进程（不阻塞 UI、不抛异常）。 */
export async function cancelCodexLoginBestEffort(
  cfg: Pick<HubConfig, 'serverUrl' | 'token' | 'networkId'>,
  nodeId: string,
  loginId: string,
  opts: { fetchImpl?: typeof appFetch } = {},
): Promise<void> {
  if (!loginId.trim() || !nodeId.trim()) return;
  try {
    await runCodexLoginCommand(cfg, nodeId, 'cancel', {
      loginId: loginId.trim(),
      waitMs: 0,
      maxPollSteps: 1,
      fetchImpl: opts.fetchImpl,
    });
  } catch {
    // best-effort cleanup
  }
}
