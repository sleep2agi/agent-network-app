/**
 * #6175 (PR 3A) — Grok 节点脱敏登录态投影与单节点 Device Code 登录客户端协议层（零 react-native 依赖）。
 *
 * 与 Hub PR `sleep2agi/agent-network#4227`（`server/src/grok-login.ts` & `server/src/server.ts`）
 * 及客户端既有 `src/codex-login-api.ts` 1:1 对齐：
 * - 消费 `grok_login_capable`、`grok_login_state`、`grok_account`（含前端第三层脱敏与疑似凭据拒绝防线）；
 * - 封装 `POST /api/nodes/:nodeId/grok-login`（`{ action: 'start' | 'read' | 'status' | 'cancel', login_id? }`）与
 *   `GET /api/nodes/:nodeId/grok-login/:requestId`；
 * - 客户端第三层纵深防御：严格白名单校验 `verificationUrl` 仅允许 `https://accounts.x.ai/oauth2/device`
 *   （支持可选单一 `user_code=<VALID_CODE>` query 且与 `userCode` 一致，绝不放行其他 host/scheme/port/userinfo/extra params），
 *   严格拒绝任何 `xai-` / `grok_` / `Bearer` / `eyJ` / `sk-` / `rt_` / `at_` 凭据泄露；
 * - 老 Hub / 老节点遇到 `404` / `501` / `403` 时优雅降级，绝不抛未捕获异常。
 */
import { appFetch } from './app-fetch';
import type { HubConfig } from './api';

export const GROK_DEVICE_VERIFICATION_BASE_URL = 'https://accounts.x.ai/oauth2/device' as const;
export const GROK_LOGIN_POLL_INTERVAL_MS = 2_000;
export const GROK_LOGIN_START_WAIT_MS = 15_000;
export const GROK_LOGIN_READ_WAIT_MS = 8_000;
export const GROK_LOGIN_MAX_POLL_STEPS = 20;

export type GrokLoginState = 'logged_in' | 'needs_login' | 'expired' | 'unknown';
export type GrokLoginAction = 'start' | 'read' | 'status' | 'cancel';
export type GrokDeviceLoginStatus =
  | 'idle'
  | 'starting'
  | 'awaiting_user'
  | 'authenticated'
  | 'cancelled'
  | 'failed'
  | 'expired';

export interface GrokLoginSourceLike {
  runtime?: string | null;
  agent?: string | null;
  grok_login_capable?: unknown;
  grok_login_state?: unknown;
  grok_account?: unknown;
  config_snapshot?: unknown;
}

export interface GrokLoginProjection {
  isGrok: boolean;
  capable: boolean;
  state: GrokLoginState | null;
  account: string | null;
}

export interface GrokDeviceLoginChallenge {
  loginId: string;
  verificationUrl: string;
  userCode: string;
  expiresAt: number;
}

export interface GrokDeviceLoginView {
  loginId: string | null;
  status: GrokDeviceLoginStatus;
  challenge?: GrokDeviceLoginChallenge;
  error?: string;
  account?: string | null;
}

export type GrokLoginCommandResult =
  | { kind: 'ok'; view: GrokDeviceLoginView }
  | { kind: 'cancelled'; cancelled: boolean }
  | { kind: 'unsupported'; status: number }
  | { kind: 'forbidden'; error: string }
  | { kind: 'error'; error: string };

export interface GrokLoginCommandOptions {
  loginId?: string;
  waitMs?: number;
  pollDelayMs?: number;
  maxPollSteps?: number;
  signal?: AbortSignal;
  fetchImpl?: typeof appFetch;
}

const LOGIN_ID_RE = /^[A-Za-z0-9._-]{1,128}$/;
/** Matches `agent-node/src/runtime/grok-login.ts` and Hub `server/src/grok-login.ts`. */
export const VALID_GROK_DEVICE_CODE_RE = /^[A-Z0-9]{4,8}(?:-[A-Z0-9]{4,8}){1,3}$/;
const CTRL_OR_WS_RE = /[\u0000-\u0020\u007f]/;
const GROK_SUSPICIOUS_SECRET_RE =
  /(?:^|[\s:;="',])(?:xai-[A-Za-z0-9_-]{4,}|grok_[A-Za-z0-9_-]{4,}|eyJ[A-Za-z0-9_-]{8,}\.|(?:sk|rt|at|sess|oa|oat|org|proj)[-_][A-Za-z0-9_-]{4,}|ya29\.[A-Za-z0-9_-]{6,}|gh[pousr]_[A-Za-z0-9]{8,}|github_pat_[A-Za-z0-9_]{8,}|(?:Bearer|Basic)\s+)/i;

const VALID_LOGIN_STATES = new Set<GrokLoginState>([
  'logged_in',
  'needs_login',
  'expired',
  'unknown',
]);

const VALID_DEVICE_STATUSES = new Set<GrokDeviceLoginStatus>([
  'idle',
  'starting',
  'awaiting_user',
  'authenticated',
  'cancelled',
  'failed',
  'expired',
]);

const GROK_ACP_RUNTIME_LABELS = new Set([
  'grok',
  'grok-build',
  'grok-acp',
  'grok-build-acp',
  'grok-sdk',
]);

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

/** 识别各类 Grok 运行时（`grok`、`grok-build-acp`、`grok-build-cli`、`grok-acp` 等），排除非 Grok 运行时。 */
export function isGrokRuntime(runtime?: string | null): boolean {
  if (typeof runtime !== 'string') return false;
  const trimmed = runtime.trim();
  if (!trimmed) return false;
  return /^grok(?:$|[\s_-])/i.test(trimmed);
}

/** 识别支持 ACP 热切能力的 Grok ACP 运行时（排除 `grok-build-cli` / `grok-cli`）。 */
export function isGrokAcpRuntime(runtime?: string | null): boolean {
  if (typeof runtime !== 'string') return false;
  return GROK_ACP_RUNTIME_LABELS.has(runtime.trim().toLowerCase());
}

/**
 * 客户端第三层严格 URL 白名单校验（与 Hub `#4227` / Node `#4222` 完全同口径）：
 * - 仅允许 `https://accounts.x.ai/oauth2/device`（HTTPS、无端口、无 userinfo、无 hash、无尾斜杠）；
 * - query 要么为空（无裸 `?`），要么仅包含唯一参数 `user_code=<VALID_GROK_DEVICE_CODE_RE>`；
 * - 若传入 `expectedUserCode`，URL 中的 `user_code` 必须与之完全相等。
 */
export function sanitizeGrokVerificationUrl(
  rawUrl: unknown,
  expectedUserCode?: string,
): string | null {
  if (typeof rawUrl !== 'string') return null;
  const trimmed = rawUrl.trim();
  if (!trimmed || trimmed.length > 256 || CTRL_OR_WS_RE.test(trimmed)) return null;
  if (expectedUserCode !== undefined && !VALID_GROK_DEVICE_CODE_RE.test(expectedUserCode)) {
    return null;
  }

  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return null;
  }

  if (
    parsed.protocol !== 'https:'
    || parsed.hostname !== 'accounts.x.ai'
    || parsed.port !== ''
    || parsed.username !== ''
    || parsed.password !== ''
    || parsed.hash !== ''
    || parsed.pathname !== '/oauth2/device'
  ) {
    return null;
  }

  if (!parsed.search) {
    // 拒绝尾部裸 `?`（如 `https://accounts.x.ai/oauth2/device?`）
    return trimmed === GROK_DEVICE_VERIFICATION_BASE_URL
      ? GROK_DEVICE_VERIFICATION_BASE_URL
      : null;
  }

  const rawQuery = parsed.search.slice(1);
  if (!rawQuery || rawQuery.includes('&') || rawQuery.includes(';')) return null;

  const entries = Array.from(parsed.searchParams.entries());
  if (entries.length !== 1) return null;
  const [key, val] = entries[0];
  if (key !== 'user_code' || !VALID_GROK_DEVICE_CODE_RE.test(val)) return null;
  if (expectedUserCode !== undefined && val !== expectedUserCode) return null;

  const canonical = `${GROK_DEVICE_VERIFICATION_BASE_URL}?user_code=${val}`;
  return trimmed === canonical ? canonical : null;
}

export function isAllowedGrokVerificationUrl(
  rawUrl: unknown,
  expectedUserCode?: string,
): rawUrl is string {
  return sanitizeGrokVerificationUrl(rawUrl, expectedUserCode) !== null;
}

export function sanitizeGrokLoginState(raw: unknown): GrokLoginState | null {
  if (typeof raw === 'string' && VALID_LOGIN_STATES.has(raw as GrokLoginState)) {
    return raw as GrokLoginState;
  }
  return null;
}

/**
 * 客户端第三层账号脱敏与防凭据泄露防线（对齐 #6115 / #6131 / #6175 / Hub #4227）：
 * - 严格拒绝 `xai-`、`grok_`、`Bearer`、`Basic`、`eyJ`（JWT）、`sk-`、`rt_`、`at_`、`sess-`、
 *   `oa_`、`oat_`、`org-`、`proj_`、`ya29.`、`gh*_`、`github_pat_`、控制符或空白；
 * - 若意外收到明文邮箱（含 `@` 但不含 `***`），强制按同口径脱敏；
 * - 保留 Hub 已脱敏的邮箱（如 `ali***ce@example.com`）与短脱敏标识（如 `usr***ab`）；
 * - 拒绝任何无脱敏或超长（`>= 24`）的非邮箱串。
 */
export function sanitizeGrokAccount(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  if (!trimmed || trimmed.length > 120) return null;
  if (CTRL_OR_WS_RE.test(trimmed) || GROK_SUSPICIOUS_SECRET_RE.test(trimmed)) return null;

  const at = trimmed.indexOf('@');
  if (at > 0 && at < trimmed.length - 1 && trimmed.indexOf('@', at + 1) === -1) {
    const local = trimmed.slice(0, at);
    const domain = trimmed.slice(at + 1);
    if (!domain.includes('.') || domain.length > 80) return null;
    if (GROK_SUSPICIOUS_SECRET_RE.test(local) || GROK_SUSPICIOUS_SECRET_RE.test(domain)) return null;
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
export function extractGrokLoginProjection(
  node?: GrokLoginSourceLike | null,
  session?: GrokLoginSourceLike | null,
  configRead?: GrokLoginSourceLike | null,
): GrokLoginProjection {
  const isGrok = isGrokRuntime(node?.runtime)
    || isGrokRuntime(session?.runtime)
    || isGrokRuntime(session?.agent)
    || isGrokRuntime(configRead?.runtime);

  const nodeSnap = isRecord(node?.config_snapshot) ? node.config_snapshot : null;
  const sessionSnap = isRecord(session?.config_snapshot) ? session.config_snapshot : null;

  const capable = configRead?.grok_login_capable === true
    || node?.grok_login_capable === true
    || session?.grok_login_capable === true
    || nodeSnap?.grok_login_capable === true
    || sessionSnap?.grok_login_capable === true;

  const state = sanitizeGrokLoginState(
    configRead?.grok_login_state
      ?? node?.grok_login_state
      ?? session?.grok_login_state
      ?? nodeSnap?.grok_login_state
      ?? sessionSnap?.grok_login_state,
  );

  const account = state === 'needs_login'
    ? null
    : sanitizeGrokAccount(
      configRead?.grok_account
        ?? node?.grok_account
        ?? session?.grok_account
        ?? nodeSnap?.grok_account
        ?? sessionSnap?.grok_account,
    );

  return { isGrok, capable, state, account };
}

export function formatGrokCountdown(expiresAt: number, now = Date.now()): string {
  const remainSec = Math.max(0, Math.ceil((expiresAt - now) / 1000));
  const mins = Math.floor(remainSec / 60);
  const secs = remainSec % 60;
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

function readDualField(
  obj: Record<string, unknown>,
  camelKey: string,
  snakeKey: string,
): { ok: true; value: unknown } | { ok: false } {
  const hasCamel = obj[camelKey] !== undefined;
  const hasSnake = obj[snakeKey] !== undefined;
  if (hasCamel && hasSnake && obj[camelKey] !== obj[snakeKey]) {
    return { ok: false };
  }
  return { ok: true, value: hasCamel ? obj[camelKey] : obj[snakeKey] };
}

/** 严格白名单校验节点/Hub 返回的 Grok Device Code 视图：白名单 URL + 合法 userCode + 脱敏账号。 */
export function sanitizeGrokDeviceLoginView(
  raw: unknown,
): { ok: true; view: GrokDeviceLoginView } | { ok: false; error: 'invalid_challenge' } {
  if (!isRecord(raw)) {
    return { ok: false, error: 'invalid_challenge' };
  }

  const status = typeof raw.status === 'string' && VALID_DEVICE_STATUSES.has(raw.status as GrokDeviceLoginStatus)
    ? (raw.status as GrokDeviceLoginStatus)
    : null;
  if (!status) return { ok: false, error: 'invalid_challenge' };

  const loginIdField = readDualField(raw, 'loginId', 'login_id');
  if (!loginIdField.ok) return { ok: false, error: 'invalid_challenge' };
  let loginId: string | null = null;
  if (loginIdField.value === null || loginIdField.value === undefined) {
    loginId = null;
  } else if (typeof loginIdField.value === 'string' && LOGIN_ID_RE.test(loginIdField.value.trim())) {
    loginId = loginIdField.value.trim();
  } else {
    return { ok: false, error: 'invalid_challenge' };
  }

  let challenge: GrokDeviceLoginChallenge | undefined;
  if (raw.challenge !== undefined && raw.challenge !== null) {
    if (!isRecord(raw.challenge)) {
      return { ok: false, error: 'invalid_challenge' };
    }
    const c = raw.challenge;
    const codeField = readDualField(c, 'userCode', 'user_code');
    const urlField = readDualField(c, 'verificationUrl', 'verification_url');
    const cLoginIdField = readDualField(c, 'loginId', 'login_id');
    const expiresField = readDualField(c, 'expiresAt', 'expires_at');
    if (!codeField.ok || !urlField.ok || !cLoginIdField.ok || !expiresField.ok) {
      return { ok: false, error: 'invalid_challenge' };
    }

    if (typeof codeField.value !== 'string' || !VALID_GROK_DEVICE_CODE_RE.test(codeField.value.trim())) {
      return { ok: false, error: 'invalid_challenge' };
    }
    const userCode = codeField.value.trim();

    const safeUrl = sanitizeGrokVerificationUrl(urlField.value, userCode);
    if (!safeUrl) {
      return { ok: false, error: 'invalid_challenge' };
    }
    if (typeof cLoginIdField.value !== 'string' || !LOGIN_ID_RE.test(cLoginIdField.value.trim())) {
      return { ok: false, error: 'invalid_challenge' };
    }
    const challengeLoginId = cLoginIdField.value.trim();
    if (loginId !== null && loginId !== challengeLoginId) {
      return { ok: false, error: 'invalid_challenge' };
    }
    if (
      typeof expiresField.value !== 'number'
      || !Number.isFinite(expiresField.value)
      || expiresField.value <= 0
    ) {
      return { ok: false, error: 'invalid_challenge' };
    }
    challenge = {
      loginId: challengeLoginId,
      verificationUrl: safeUrl,
      userCode,
      expiresAt: Math.floor(expiresField.value),
    };
  }

  if (status === 'awaiting_user' && !challenge) {
    return { ok: false, error: 'invalid_challenge' };
  }

  const account = raw.account !== undefined ? sanitizeGrokAccount(raw.account) : undefined;
  const rawErr = typeof raw.error === 'string' ? raw.error.trim() : '';
  const error = rawErr && !GROK_SUSPICIOUS_SECRET_RE.test(rawErr) && !CTRL_OR_WS_RE.test(rawErr)
    ? rawErr.slice(0, 120)
    : undefined;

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

export function grokLoginPostPath(nodeId: string, networkId?: string, waitMs?: number): string {
  const params = new URLSearchParams();
  if (networkId?.trim()) params.set('network_id', networkId.trim());
  if (typeof waitMs === 'number' && Number.isFinite(waitMs) && waitMs >= 0) {
    params.set('wait_ms', String(Math.floor(waitMs)));
  }
  const qs = params.toString();
  return `/api/nodes/${encodeURIComponent(nodeId.trim())}/grok-login${qs ? `?${qs}` : ''}`;
}

export function grokLoginGetPath(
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
  return `/api/nodes/${encodeURIComponent(nodeId.trim())}/grok-login/${encodeURIComponent(requestId.trim())}${qs ? `?${qs}` : ''}`;
}

async function parseJsonSafe(res: Response): Promise<Record<string, unknown> | null> {
  try {
    const text = await res.text();
    if (!text.trim()) return null;
    const parsed = JSON.parse(text);
    return isRecord(parsed) ? parsed : null;
  } catch {
    return null;
  }
}

function interpretTerminalBody(
  action: GrokLoginAction,
  body: Record<string, unknown>,
): GrokLoginCommandResult {
  if (body.ok !== true) {
    const rawErr = typeof body.error === 'string' && body.error.trim()
      ? body.error.trim()
      : (typeof body.status === 'string' ? body.status : 'grok_login_failed');
    const safeErr = GROK_SUSPICIOUS_SECRET_RE.test(rawErr) ? 'grok_login_failed' : rawErr.slice(0, 120);
    return { kind: 'error', error: safeErr };
  }
  if (action === 'cancel') {
    const resObj = isRecord(body.result) ? body.result : null;
    return { kind: 'cancelled', cancelled: resObj?.cancelled !== false };
  }
  if (body.content_purged === true && body.result === undefined) {
    return { kind: 'error', error: 'content_purged' };
  }
  if (body.result === undefined && body.status === undefined) {
    return { kind: 'unsupported', status: 200 };
  }
  const sanitized = sanitizeGrokDeviceLoginView(body.result);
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
 * 执行一次单节点 Grok Device Code 命令（`start` / `read` / `status` / `cancel`），
 * 自动处理长轮询 `pending: true` 与 `409 grok_login_request_in_progress` 续查，
 * 遇到老 Hub `404` / `501` 或权限拒绝 `403` 时优雅返回降级结果，绝不抛未捕获异常。
 */
export async function runGrokLoginCommand(
  cfg: Pick<HubConfig, 'serverUrl' | 'token' | 'networkId'>,
  nodeId: string,
  action: GrokLoginAction,
  opts: GrokLoginCommandOptions = {},
): Promise<GrokLoginCommandResult> {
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
  const wireAction = action === 'status' ? 'read' : action;
  const waitMs = opts.waitMs ?? (wireAction === 'start' ? GROK_LOGIN_START_WAIT_MS : GROK_LOGIN_READ_WAIT_MS);
  const payloadBody: Record<string, string> = { action: wireAction };
  if (opts.loginId?.trim()) payloadBody.login_id = opts.loginId.trim();

  let postRes: Response;
  try {
    postRes = await doFetch(`${base}${grokLoginPostPath(targetId, cfg.networkId, waitMs)}`, {
      method: 'POST',
      headers: { ...authHeaders, 'Content-Type': 'application/json' },
      body: JSON.stringify(payloadBody),
      signal: opts.signal,
    });
  } catch (err) {
    if (opts.signal?.aborted) return { kind: 'error', error: 'aborted' };
    const msg = err instanceof Error ? err.message : 'network_error';
    return { kind: 'error', error: GROK_SUSPICIOUS_SECRET_RE.test(msg) ? 'network_error' : msg.slice(0, 120) };
  }

  if (postRes.status === 404 || postRes.status === 501) {
    return { kind: 'unsupported', status: postRes.status };
  }
  const postBody = await parseJsonSafe(postRes);
  if (postRes.status === 403) {
    const err = typeof postBody?.error === 'string' && !GROK_SUSPICIOUS_SECRET_RE.test(postBody.error)
      ? postBody.error
      : 'forbidden';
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
    const rawErr = typeof postBody.error === 'string' && postBody.error.trim()
      ? postBody.error.trim()
      : `HTTP ${postRes.status}`;
    return { kind: 'error', error: GROK_SUSPICIOUS_SECRET_RE.test(rawErr) ? `HTTP ${postRes.status}` : rawErr.slice(0, 120) };
  } else {
    return interpretTerminalBody(wireAction, postBody);
  }

  // `cancel` 仅需尽力派发，不强制长时间轮询
  if (wireAction === 'cancel' && waitMs === 0) {
    return { kind: 'cancelled', cancelled: true };
  }

  const maxSteps = opts.maxPollSteps ?? GROK_LOGIN_MAX_POLL_STEPS;
  const pollDelay = opts.pollDelayMs ?? 600;
  for (let step = 0; step < maxSteps; step++) {
    if (opts.signal?.aborted) return { kind: 'error', error: 'aborted' };
    if (step > 0 && pollDelay > 0) {
      try {
        await sleepAbortable(pollDelay, opts.signal);
      } catch {
        return { kind: 'error', error: 'aborted' };
      }
    }
    let getRes: Response;
    try {
      getRes = await doFetch(
        `${base}${grokLoginGetPath(targetId, pendingReqId, cfg.networkId, GROK_LOGIN_READ_WAIT_MS)}`,
        { method: 'GET', headers: authHeaders, signal: opts.signal },
      );
    } catch (err) {
      if (opts.signal?.aborted) return { kind: 'error', error: 'aborted' };
      const msg = err instanceof Error ? err.message : 'network_error';
      return { kind: 'error', error: GROK_SUSPICIOUS_SECRET_RE.test(msg) ? 'network_error' : msg.slice(0, 120) };
    }
    if (getRes.status === 404 || getRes.status === 501) {
      return { kind: 'unsupported', status: getRes.status };
    }
    const getBody = await parseJsonSafe(getRes);
    if (getRes.status === 403) {
      const err = typeof getBody?.error === 'string' && !GROK_SUSPICIOUS_SECRET_RE.test(getBody.error)
        ? getBody.error
        : 'forbidden';
      return { kind: 'forbidden', error: err };
    }
    if (!getBody) {
      return { kind: 'error', error: `HTTP ${getRes.status}` };
    }
    if (getRes.ok && getBody.pending === true) continue;
    return interpretTerminalBody(wireAction, getBody);
  }
  return { kind: 'error', error: 'timeout' };
}

export function startGrokLogin(
  cfg: Pick<HubConfig, 'serverUrl' | 'token' | 'networkId'>,
  nodeId: string,
  opts: Omit<GrokLoginCommandOptions, 'loginId'> = {},
): Promise<GrokLoginCommandResult> {
  return runGrokLoginCommand(cfg, nodeId, 'start', opts);
}

export function readGrokLoginStatus(
  cfg: Pick<HubConfig, 'serverUrl' | 'token' | 'networkId'>,
  nodeId: string,
  loginId?: string,
  opts: Omit<GrokLoginCommandOptions, 'loginId'> = {},
): Promise<GrokLoginCommandResult> {
  return runGrokLoginCommand(cfg, nodeId, 'read', { ...opts, loginId });
}

/** 弹窗关闭或组件卸载时尽力发送 cancel 清理节点侧进行中的登录进程（不阻塞 UI、不抛异常）。 */
export async function cancelGrokLoginBestEffort(
  cfg: Pick<HubConfig, 'serverUrl' | 'token' | 'networkId'>,
  nodeId: string,
  loginId: string,
  opts: { fetchImpl?: typeof appFetch } = {},
): Promise<void> {
  if (!loginId.trim() || !nodeId.trim()) return;
  try {
    await runGrokLoginCommand(cfg, nodeId, 'cancel', {
      loginId: loginId.trim(),
      waitMs: 0,
      maxPollSteps: 1,
      fetchImpl: opts.fetchImpl,
    });
  } catch {
    // best-effort cleanup
  }
}

/**
 * #88329 阻断 1 — 渲染前同步门禁：仅当 phase 绑定当前 scopeKey、命中当前有效缓存、
 * 未按实际墙钟过期且通过验证 URL 白名单校验时，才允许渲染/复制/外开确认码。
 */
export function resolveRenderableGrokChallenge(
  phase: { kind: string; scopeKey?: string; loginId?: string; challenge?: GrokDeviceLoginChallenge; unconfirmed?: boolean; refreshing?: boolean },
  activeScopeKey: string,
  cached: { loginId: string; challenge: GrokDeviceLoginChallenge } | null | undefined,
  nowMs: number,
): { loginId: string; challenge: GrokDeviceLoginChallenge; safeUrl: string; unconfirmed: boolean; refreshing: boolean } | null {
  if (phase.kind !== 'awaiting' || !phase.challenge || !phase.loginId) return null;
  if (phase.scopeKey !== activeScopeKey) return null;
  if (!cached || cached.loginId !== phase.loginId) return null;
  if (phase.challenge.expiresAt <= nowMs || cached.challenge.expiresAt <= nowMs) return null;
  const safeUrl = sanitizeGrokVerificationUrl(phase.challenge.verificationUrl, phase.challenge.userCode);
  if (!safeUrl) return null;
  return {
    loginId: phase.loginId,
    challenge: { ...phase.challenge, verificationUrl: safeUrl },
    safeUrl,
    unconfirmed: !!phase.unconfirmed,
    refreshing: !!phase.refreshing,
  };
}
