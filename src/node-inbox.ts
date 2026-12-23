/**
 * #4987 — 节点收件箱待处理数据层与纯状态模型（零 react-native 依赖，不改动 `src/api.ts`）。
 *
 * 对齐 Hub `GET /api/inbox?alias=<alias>&limit=30`（`server/src/server.ts`）：
 * - 成功（`ok: true`）：返回精确 `pending` 计数、`returned`、`scope`（`self` | `delegated`）与消息摘要列表；
 * - 权限拒绝（HTTP `403` 或 `error` 为 `inbox_identity_mismatch` / `permission_denied` / `forbidden`）：
 *   严格映射为 `{ kind: 'forbidden' }`，绝不伪装成 `0 条` 且不提供无效重试；
 * - 网络/服务异常：映射为 `{ kind: 'error' }`，允许用户手动刷新重试；
 * - 切节点防串台：提供 `createNodeInboxRequestGuard` 序列门禁，过期响应一律丢弃。
 */
import { appFetch } from './app-fetch';

export const NODE_INBOX_DEFAULT_LIMIT = 30;
export const NODE_INBOX_MAX_LIMIT = 200;
export const NODE_INBOX_TIMEOUT_MS = 8_000;
export const NODE_INBOX_PREVIEW_MAX_CPS = 200;

export type NodeInboxScope = 'self' | 'delegated';

export interface NodeInboxMessage {
  id: string;
  from: string;
  at: string;
  preview: string;
  acked: boolean;
  is_task: boolean;
}

export interface NodeInboxData {
  alias: string;
  pending: number;
  returned: number;
  scope: NodeInboxScope;
  messages: NodeInboxMessage[];
}

export type NodeInboxResult =
  | { kind: 'ok'; data: NodeInboxData }
  | { kind: 'forbidden'; error: string; status: number }
  | { kind: 'unsupported'; status: number }
  | { kind: 'error'; error: string; status?: number };

export interface FetchNodeInboxOptions {
  limit?: number;
  timeoutMs?: number;
  networkId?: string;
  signal?: AbortSignal;
  fetchImpl?: typeof appFetch;
}

const FORBIDDEN_ERROR_CODES = new Set([
  'inbox_identity_mismatch',
  'permission_denied',
  'forbidden',
  'forbidden_scope',
  'access_denied',
]);

function normalizeBaseUrl(raw: string): string {
  return (raw || '').trim().replace(/\/+$/, '');
}

/** 从 `/api/status` 会话快照安全读取 `inbox_pending`（无需改动 `Session` 接口定义）。 */
export function readSessionInboxPending(session: unknown): number | null {
  if (!session || typeof session !== 'object') return null;
  const raw = (session as { inbox_pending?: unknown }).inbox_pending;
  if (typeof raw !== 'number' || !Number.isFinite(raw) || raw < 0) return null;
  return Math.floor(raw);
}

/** 折叠空白并按码点截断 ≤200 字符（与 Hub `/api/inbox` 摘要口径保持一致）。 */
export function normalizeInboxPreview(raw: unknown): string {
  if (typeof raw !== 'string') return '';
  const flat = raw.replace(/\s+/g, ' ').trim();
  if (!flat) return '';
  const cps = Array.from(flat);
  return cps.length > NODE_INBOX_PREVIEW_MAX_CPS
    ? `${cps.slice(0, NODE_INBOX_PREVIEW_MAX_CPS).join('')}…`
    : flat;
}

/** 展示用消息短标识（保留前 8 位可读指纹，空字符串返回空）。 */
export function shortInboxMessageId(id: string): string {
  const clean = (id || '').trim();
  if (!clean) return '';
  return clean.length > 10 ? clean.slice(0, 8) : clean;
}

/** 构造 `GET /api/inbox` 查询路径。 */
export function buildNodeInboxPath(alias: string, limit = NODE_INBOX_DEFAULT_LIMIT, networkId?: string): string {
  const clampedLimit = Math.max(1, Math.min(NODE_INBOX_MAX_LIMIT, Math.floor(limit) || NODE_INBOX_DEFAULT_LIMIT));
  const qs = new URLSearchParams();
  qs.set('alias', alias.trim());
  qs.set('limit', String(clampedLimit));
  if (networkId?.trim()) qs.set('network_id', networkId.trim());
  return `/api/inbox?${qs.toString()}`;
}

/** 仅用于作用域 key 与切节点去重（严禁包含明文 token 本身以外的日志回显）。 */
export function nodeInboxScopeKey(hubUrl: string, token: string, alias: string, networkId?: string): string {
  return `${normalizeBaseUrl(hubUrl)}\0${(networkId || '').trim()}\0${alias.trim()}\0${token.length}:${token.slice(-6)}`;
}

/**
 * 严格解析 Hub `/api/inbox` 响应：
 * - HTTP 403 或 `inbox_identity_mismatch` / `permission_denied` 一律返回 `forbidden`（绝不伪装成 `0 条`）；
 * - HTTP 404 / 501 视为老 Hub 不支持该接口；
 * - 其余非 `ok: true` 响应均归为可手动刷新的 `error`。
 */
export function parseNodeInboxResponse(
  status: number,
  body: unknown,
  fallbackAlias: string,
): NodeInboxResult {
  const obj = body && typeof body === 'object' && !Array.isArray(body)
    ? (body as Record<string, unknown>)
    : null;
  const errCode = typeof obj?.error === 'string' ? obj.error.trim() : '';

  if (status === 403 || (errCode && FORBIDDEN_ERROR_CODES.has(errCode))) {
    return {
      kind: 'forbidden',
      error: errCode || 'inbox_identity_mismatch',
      status: status || 403,
    };
  }

  if (status === 404 || status === 501) {
    return { kind: 'unsupported', status };
  }

  if (status < 200 || status >= 300 || !obj || obj.ok !== true) {
    return {
      kind: 'error',
      error: errCode || (status ? `HTTP ${status}` : 'invalid_response'),
      status: status || undefined,
    };
  }

  const rawMessages = Array.isArray(obj.messages) ? obj.messages : [];
  const messages: NodeInboxMessage[] = [];
  for (const entry of rawMessages) {
    if (!entry || typeof entry !== 'object' || Array.isArray(entry)) continue;
    const row = entry as Record<string, unknown>;
    const id = typeof row.id === 'string' ? row.id.trim() : String(row.id ?? '').trim();
    const from = typeof row.from === 'string' ? row.from.trim() : '';
    const at = typeof row.at === 'string' ? row.at.trim() : '';
    const preview = normalizeInboxPreview(row.preview);
    const acked = row.acked === true || row.acked === 1;
    const isTask = row.is_task === true;
    messages.push({ id, from, at, preview, acked, is_task: isTask });
  }

  const pending = typeof obj.pending === 'number' && Number.isFinite(obj.pending) && obj.pending >= 0
    ? Math.floor(obj.pending)
    : messages.length;
  const returned = typeof obj.returned === 'number' && Number.isFinite(obj.returned) && obj.returned >= 0
    ? Math.floor(obj.returned)
    : messages.length;
  const alias = typeof obj.alias === 'string' && obj.alias.trim()
    ? obj.alias.trim()
    : fallbackAlias.trim();
  const scope: NodeInboxScope = obj.scope === 'delegated' ? 'delegated' : 'self';

  return {
    kind: 'ok',
    data: { alias, pending, returned, scope, messages },
  };
}

/** 知会（`is_task === false`）消息是否存在：决定是否展示 send_message vs send_task 轻量提示。 */
export function hasNoticeMessages(messages: readonly NodeInboxMessage[]): boolean {
  return messages.some(m => !m.is_task);
}

/** 无权限拒绝与老 Hub 不支持均属确定性结果，绝不暴露无效重试按钮；仅临时错误允许重试。 */
export function canRetryInboxResult(result: NodeInboxResult | null): boolean {
  return result?.kind === 'error';
}

/** 切节点防串台门禁：确保只有当前活跃 alias 且最新序号的请求可以落地状态。 */
export interface NodeInboxRequestGuard {
  begin(alias: string): { seq: number; alias: string };
  isCurrent(token: { seq: number; alias: string }): boolean;
  invalidate(nextAlias?: string): void;
}

export function createNodeInboxRequestGuard(initialAlias = ''): NodeInboxRequestGuard {
  let activeAlias = initialAlias.trim();
  let seq = 0;
  return {
    begin(alias: string) {
      activeAlias = alias.trim();
      seq += 1;
      return { seq, alias: activeAlias };
    },
    isCurrent(token: { seq: number; alias: string }) {
      return token.seq === seq && token.alias === activeAlias;
    },
    invalidate(nextAlias?: string) {
      seq += 1;
      if (nextAlias !== undefined) activeAlias = nextAlias.trim();
    },
  };
}

async function readJsonSafely(res: Response): Promise<unknown> {
  try {
    const text = await res.text();
    if (!text.trim()) return null;
    return JSON.parse(text);
  } catch {
    return null;
  }
}

/**
 * 拉取指定节点的收件箱待处理列表：`GET /api/inbox?alias=<alias>&limit=30`。
 * 带短超时与取消信号透传；永不抛未捕获异常，始终返回结构化的 `NodeInboxResult`。
 */
export async function fetchNodeInbox(
  hubUrl: string,
  token: string,
  alias: string,
  opts: FetchNodeInboxOptions = {},
): Promise<NodeInboxResult> {
  const base = normalizeBaseUrl(hubUrl);
  const cleanAlias = (alias || '').trim();
  const cleanToken = (token || '').trim();
  if (!base || !cleanToken || !cleanAlias) {
    return { kind: 'error', error: 'invalid_request' };
  }

  const doFetch = opts.fetchImpl ?? appFetch;
  const timeoutMs = opts.timeoutMs ?? NODE_INBOX_TIMEOUT_MS;
  const path = buildNodeInboxPath(cleanAlias, opts.limit ?? NODE_INBOX_DEFAULT_LIMIT, opts.networkId);
  const url = `${base}${path}`;

  const controller = new AbortController();
  let timedOut = false;
  const onExternalAbort = () => controller.abort();
  if (opts.signal) {
    if (opts.signal.aborted) {
      return { kind: 'error', error: 'aborted' };
    }
    opts.signal.addEventListener('abort', onExternalAbort, { once: true });
  }
  const timer = timeoutMs > 0
    ? setTimeout(() => {
        timedOut = true;
        controller.abort();
      }, timeoutMs)
    : null;

  try {
    const res = await doFetch(url, {
      method: 'GET',
      headers: {
        Authorization: `Bearer ${cleanToken}`,
        Accept: 'application/json',
      },
      signal: controller.signal,
      timeoutMs,
    });
    const body = await readJsonSafely(res);
    return parseNodeInboxResponse(res.status, body, cleanAlias);
  } catch (err) {
    if (timedOut) return { kind: 'error', error: 'timeout' };
    if (opts.signal?.aborted) return { kind: 'error', error: 'aborted' };
    const message = err instanceof Error ? err.message : String(err ?? 'network_error');
    return { kind: 'error', error: message || 'network_error' };
  } finally {
    if (timer) clearTimeout(timer);
    if (opts.signal) opts.signal.removeEventListener('abort', onExternalAbort);
  }
}
