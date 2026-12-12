/**
 * #6143 — 聊天消息「只看与我相关（Only Me）」纯过滤模型与按账号隔离的本地持久化（零 react-native 依赖）。
 *
 * 过滤语义（开启时仅保留以下三类消息，严格排除 `scheduler`、其他同事与 peer Agent 无关消息）：
 * 1. 我发送的消息：发件人匹配当前登录人类账号（`_localId` 本地回显、`from_user_id`、`from_username`、
 *    `from_name` / `from_session` 匹配当前登录用户名，或无 `from_node_id` 的历史 `api` 兜底），
 *    严格排除 `scheduler`、`hub`、任意带 `from_node_id` 的节点与发件人不是当前用户的消息；
 * 2. 发送给我的消息：`_proactive === true`（来自当前用户个人 `user_inbox` 的主动消息），或收件人字段
 *    （`to_user_id`、`to_username`、`to_name`、`to_session`）匹配当前登录人类账号且无 `to_node_id`；
 * 3. 对我所发任务的回复与过程流：通过 `in_reply_to` / `reply_to` / `parent_task_id` / `turn_id` / `task_id`
 *    （含 `meta` / `meta_json` 内嵌套字段）归属到上述我发起或发给我消息的回复/流式过程消息。
 *
 * 1v1 人类私信天然只在双方之间，调用 `supportsOnlyMeFilter('dm')` 返回 `false`（可平滑隐藏开关）。
 */
import { IDENTITY_PENDING_LABEL, LEGACY_USER_CLIENT_LABEL } from './chat-sender';
import { isOutgoingRow } from './chat-outgoing';

export interface OnlyMeMessageLike {
  task_id?: string | null;
  _localId?: string;
  _confirmedTaskId?: string;
  _proactive?: boolean;
  role?: string | null;
  sender?: string | null;
  from_node_id?: string | null;
  from_user_id?: string | null;
  from_username?: string | null;
  from_name?: string | null;
  from_session?: string | null;
  to_node_id?: string | null;
  to_user_id?: string | null;
  to_username?: string | null;
  to_name?: string | null;
  to_session?: string | null;
  in_reply_to?: string | null;
  reply_to?: string | null;
  parent_task_id?: string | null;
  turn_id?: string | null;
  thread_id?: string | null;
  content?: string | null;
  meta?: Record<string, unknown> | null;
  meta_json?: string | null;
}

export interface OnlyMeFilterContext {
  /** 当前所查看的共享 Agent 会话 alias。 */
  alias: string;
  /** 当前登录人类账号用户名（GET /api/auth/me 或 cfg.username；加载前可能为 '我' 或空）。 */
  currentUsername?: string | null;
  /** 当前登录人类账号 user_id（GET /api/auth/me）。 */
  currentUserId?: string | null;
}

export type ChatKindForOnlyMe = 'agent' | 'dm' | 'group';

/** 1v1 人类私信天然只在双方之间，无需展示「只看与我相关」开关；共享 Agent 会话开启此能力。 */
export function supportsOnlyMeFilter(kind: ChatKindForOnlyMe): boolean {
  return kind === 'agent';
}

const SYSTEM_SENDERS = new Set(['scheduler', 'hub', 'system', 'cron']);

function norm(value: unknown): string {
  return typeof value === 'string' ? value.trim() : '';
}

function isSystemSenderName(name: string): boolean {
  return !!name && SYSTEM_SENDERS.has(name.toLowerCase());
}

function parseMetaObj(item: OnlyMeMessageLike): Record<string, unknown> | null {
  if (item.meta && typeof item.meta === 'object' && !Array.isArray(item.meta)) {
    return item.meta;
  }
  if (typeof item.meta_json === 'string' && item.meta_json.trim()) {
    try {
      const parsed = JSON.parse(item.meta_json);
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        return parsed as Record<string, unknown>;
      }
    } catch {
      return null;
    }
  }
  return null;
}

function isScheduledTask(item: OnlyMeMessageLike, meta: Record<string, unknown> | null): boolean {
  const fromCandidates = [item.from_name, item.from_username, item.from_session, item.sender].map(norm);
  if (fromCandidates.some(isSystemSenderName)) return true;
  if (meta && (meta.scheduled === true || typeof meta.schedule_id === 'string')) return true;
  if (typeof item.content === 'string' && /^\[scheduled by\b/i.test(item.content.trim())) return true;
  return false;
}

function knownUsername(raw?: string | null): string {
  const v = norm(raw);
  if (!v || v === IDENTITY_PENDING_LABEL) return '';
  return v;
}

/** 判定 ①：是否由当前登录人类用户发送。严格排除 scheduler、其他人类、以及任何带 from_node_id 的节点。 */
export function isSentByCurrentUser(
  item: OnlyMeMessageLike,
  ctx: OnlyMeFilterContext,
): boolean {
  if (item._localId) return true;
  if (item._proactive) return false;

  const meta = parseMetaObj(item);
  if (isScheduledTask(item, meta)) return false;

  // 带 from_node_id 的行由节点令牌派发，绝不是当前人类客户端发出
  if (norm(item.from_node_id)) return false;

  // 若该行是「当前 Agent 发给其他节点」的出站行，也不是当前用户发出的
  if (ctx.alias && isOutgoingRow({ from_name: item.from_name ?? undefined, to_name: item.to_name ?? undefined }, ctx.alias)) {
    return false;
  }

  const meId = norm(ctx.currentUserId);
  const meName = knownUsername(ctx.currentUsername);

  const fromUserId = norm(item.from_user_id ?? meta?.from_user_id);
  if (meId && fromUserId) {
    return fromUserId === meId;
  }

  const fromName = norm(item.from_username) || norm(item.from_name) || norm(item.from_session) || norm(item.sender);
  if (!fromName) {
    // 无发件人且无 from_node_id 的极旧行：仅当角色不是 assistant/system 时视作人类自己
    const role = norm(item.role).toLowerCase();
    return role !== 'assistant' && role !== 'system' && role !== 'tool';
  }
  if (isSystemSenderName(fromName)) return false;
  if (fromName === LEGACY_USER_CLIENT_LABEL) return true;
  if (meName) return fromName === meName;

  // 当前用户名尚在拉取（'我'）：无法与未知人类名做等值比较，仅放行上面的 _localId / api，不误把其他已知名字当成我
  return false;
}

/** 判定 ②：是否直接发送给当前登录人类用户（含个人 user_inbox 主动消息）。 */
export function isSentToCurrentUser(
  item: OnlyMeMessageLike,
  ctx: OnlyMeFilterContext,
): boolean {
  // 主动消息来自当前登录账号自己的 GET /api/user/messages（user_inbox），天然发给我
  if (item._proactive) return true;

  // 目标带 to_node_id 表示发给某个 Agent 节点，而非人类用户
  if (norm(item.to_node_id)) return false;

  const meta = parseMetaObj(item);
  const meId = norm(ctx.currentUserId);
  const meName = knownUsername(ctx.currentUsername);

  const toUserId = norm(item.to_user_id ?? meta?.to_user_id);
  if (meId && toUserId) {
    return toUserId === meId;
  }

  const toNames = [item.to_username, item.to_name, item.to_session, meta?.to_username]
    .map(norm)
    .filter(Boolean);
  if (meName && toNames.some(n => n === meName)) {
    return true;
  }

  return false;
}

function replyLinksOf(item: OnlyMeMessageLike, meta: Record<string, unknown> | null): string[] {
  const out: string[] = [];
  for (const cand of [
    item.in_reply_to,
    item.reply_to,
    item.parent_task_id,
    meta?.in_reply_to,
    meta?.reply_to,
    meta?.parent_task_id,
  ]) {
    const v = norm(cand);
    if (v) out.push(v);
  }
  return out;
}

function ownIdentifiersOf(item: OnlyMeMessageLike): { taskIds: string[]; turnIds: string[] } {
  const taskIds: string[] = [];
  const turnIds: string[] = [];
  for (const tid of [item.task_id, item._confirmedTaskId]) {
    const v = norm(tid);
    if (v) taskIds.push(v);
  }
  const turn = norm(item.turn_id);
  if (turn) turnIds.push(turn);
  return { taskIds, turnIds };
}

/**
 * 纯函数过滤：保持原始消息顺序不变（0 排序抖动），返回「与我相关」的消息子集。
 * - 第一轮收集所有直接「我发出」或「发给我」的种子消息及其 `task_id` / `turn_id`；
 * - 随后按 `in_reply_to` / `reply_to` / `parent_task_id` / `turn_id` 迭代归属对我任务的回复与过程消息；
 * - 明确来自 `scheduler` 的定时任务永不被误归属。
 */
export function filterOnlyMeMessages<T extends OnlyMeMessageLike>(
  messages: readonly T[],
  ctx: OnlyMeFilterContext,
): T[] {
  if (messages.length === 0) return [];

  const metas = messages.map(m => parseMetaObj(m));
  const kept = new Array<boolean>(messages.length).fill(false);
  const myTaskIds = new Set<string>();
  const myTurnIds = new Set<string>();

  const markKept = (index: number) => {
    if (kept[index]) return;
    kept[index] = true;
    const ids = ownIdentifiersOf(messages[index]);
    for (const id of ids.taskIds) myTaskIds.add(id);
    for (const id of ids.turnIds) myTurnIds.add(id);
  };

  // Pass 1: direct seeds (sent by me OR sent to me)
  for (let i = 0; i < messages.length; i++) {
    const item = messages[i];
    if (isSentByCurrentUser(item, ctx) || isSentToCurrentUser(item, ctx)) {
      markKept(i);
    }
  }

  // Pass 2: fixed-point closure for replies/process rows linked to my tasks/turns
  let changed = true;
  while (changed) {
    changed = false;
    for (let i = 0; i < messages.length; i++) {
      if (kept[i]) continue;
      const item = messages[i];
      const meta = metas[i];
      if (isScheduledTask(item, meta)) continue;

      const links = replyLinksOf(item, meta);
      const linkedByReply = links.some(id => myTaskIds.has(id));
      const tid = norm(item.task_id);
      const linkedByTask = !!tid && myTaskIds.has(tid);
      const turn = norm(item.turn_id);
      const linkedByTurn = !!turn && myTurnIds.has(turn);

      if (linkedByReply || linkedByTask || linkedByTurn) {
        markKept(i);
        changed = true;
      }
    }
  }

  const out: T[] = [];
  for (let i = 0; i < messages.length; i++) {
    if (kept[i]) out.push(messages[i]);
  }
  return out;
}

// ── 按账号隔离的本地持久化（默认关闭 false；切账号不串状态）───────────────────────

const STORAGE_PREFIX = 'anet_chat_only_me_v1:';
const memoryCache = new Map<string, boolean>();

export function onlyMeAccountScope(cfg: {
  profileId?: string;
  serverUrl?: string;
  username?: string;
}): string {
  const pid = norm(cfg.profileId);
  if (pid) return `profile:${pid}`;
  return `server:${norm(cfg.serverUrl).replace(/\/+$/, '')}|${norm(cfg.username)}`;
}

export function onlyMeStorageKey(scope: string): string {
  // SecureStore keys allow [A-Za-z0-9._-] only
  const safe = scope.replace(/[^A-Za-z0-9._-]/g, '_').slice(0, 120);
  return `${STORAGE_PREFIX}${safe}`.replace(/[^A-Za-z0-9._-]/g, '_');
}

export function parseStoredOnlyMe(raw: unknown): boolean {
  return raw === '1' || raw === 'true' || raw === true;
}

/** 同步读取（桌面 / Web localStorage + 内存缓存），首帧零闪烁；缺省默认 false。 */
export function readOnlyMeSync(scope: string): boolean {
  if (memoryCache.has(scope)) return memoryCache.get(scope)!;
  const key = onlyMeStorageKey(scope);
  try {
    if (typeof localStorage !== 'undefined') {
      const val = parseStoredOnlyMe(localStorage.getItem(key));
      memoryCache.set(scope, val);
      return val;
    }
  } catch {
    // ignore storage read errors
  }
  return false;
}

/** 写入当前账号的 Only-Me 偏好（支持自定义持久化适配器用于原生 SecureStore 与单测）。 */
export async function persistOnlyMe(
  scope: string,
  enabled: boolean,
  store?: { setItem: (key: string, value: string) => Promise<void> | void },
): Promise<void> {
  const next = Boolean(enabled);
  memoryCache.set(scope, next);
  const key = onlyMeStorageKey(scope);
  const raw = next ? '1' : '0';
  try {
    if (store) {
      await store.setItem(key, raw);
      return;
    }
    if (typeof localStorage !== 'undefined') {
      localStorage.setItem(key, raw);
    }
  } catch {
    // best-effort persistence
  }
}

/** 异步恢复当前账号的 Only-Me 偏好（原生移动端 SecureStore 或测试存储）。 */
export async function hydrateOnlyMe(
  scope: string,
  store?: { getItem: (key: string) => Promise<string | null> | string | null },
): Promise<boolean> {
  const key = onlyMeStorageKey(scope);
  try {
    const raw = store
      ? await store.getItem(key)
      : (typeof localStorage !== 'undefined' ? localStorage.getItem(key) : null);
    const val = parseStoredOnlyMe(raw);
    memoryCache.set(scope, val);
    return val;
  } catch {
    return memoryCache.get(scope) ?? false;
  }
}

export function resetOnlyMeMemoryForTest(): void {
  memoryCache.clear();
}
