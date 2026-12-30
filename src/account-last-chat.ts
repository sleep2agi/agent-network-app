// #7016 (parent #7014, PR2/3): 按 profileId 持久化记录并恢复每个账号上次停留的会话（chat / dm / group）。
// 纯逻辑（不顶层 import react-native），供 App.tsx 与单测共用，兼容 Web/桌面 localStorage 与原生文件存储。
import { canonicalHubKey } from './account-mru';

export const ACCOUNT_LAST_CHAT_KEY = 'anet_account_last_chat_v1';
const NATIVE_LAST_CHAT_FILE = 'account_last_chat_v1.json';
export const MAX_LAST_CHAT_ENTRIES = 64;

export type AccountChatScreen =
  | { name: 'chat'; alias: string; networkId?: string; daemonMgmt?: boolean }
  | { name: 'dm'; alias: string; userId: string; displayName?: string | null; avatarUrl?: string | null }
  | { name: 'group'; alias: string; groupName?: string };

export type StoredAccountLastChat =
  | { name: 'chat'; alias: string; networkId?: string; daemonMgmt?: boolean; hubKey: string; updatedAt: number }
  | { name: 'dm'; alias: string; userId: string; displayName?: string | null; avatarUrl?: string | null; networkId?: string; hubKey: string; updatedAt: number }
  | { name: 'group'; alias: string; groupName?: string; networkId?: string; hubKey: string; updatedAt: number };

type AccountChatContext = {
  serverUrl: string;
  networkId?: string | null;
};

export interface AccountChatAccessibility {
  /** 当前账号可访问的网络 ID 列表（来自 /api/auth/me；undefined/null 表示未获取/离线）。 */
  accessibleNetworkIds?: readonly string[] | null;
  /** 当前账号可见的 Agent 会话列表（来自 /api/status；undefined/null 表示未获取/离线）。 */
  chatTargets?: ReadonlyArray<{ alias: string; networkId?: string | null }> | null;
  /** 当前网络可见的私信联系人 userId 列表（undefined/null 表示未获取/离线）。 */
  dmUserIds?: readonly string[] | null;
  /** 当前网络可见的群聊 group_id 列表（undefined/null 表示未获取/离线）。 */
  groupIds?: readonly string[] | null;
}

const webStorage = (): Storage | null => {
  try {
    const ls = (globalThis as { localStorage?: Storage }).localStorage;
    return ls && typeof ls.getItem === 'function' ? ls : null;
  } catch {
    return null;
  }
};

function nonEmptyString(v: unknown): string | null {
  return typeof v === 'string' && v.trim().length > 0 ? v.trim() : null;
}

function parseEntry(raw: unknown): StoredAccountLastChat | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const r = raw as Record<string, unknown>;
  const alias = nonEmptyString(r.alias);
  const updatedAt = typeof r.updatedAt === 'number' && Number.isFinite(r.updatedAt) && r.updatedAt > 0 ? r.updatedAt : 0;
  const hubKey = typeof r.hubKey === 'string' ? canonicalHubKey(r.hubKey) : '';
  const networkId = nonEmptyString(r.networkId) ?? undefined;
  if (!alias || !updatedAt) return null;

  if (r.name === 'chat') {
    return {
      name: 'chat',
      alias,
      ...(networkId ? { networkId } : {}),
      ...(r.daemonMgmt === true ? { daemonMgmt: true } : {}),
      hubKey,
      updatedAt,
    };
  }
  if (r.name === 'dm') {
    const userId = nonEmptyString(r.userId);
    if (!userId) return null;
    const displayName = typeof r.displayName === 'string' ? r.displayName : r.displayName === null ? null : undefined;
    const avatarUrl = typeof r.avatarUrl === 'string' ? r.avatarUrl : r.avatarUrl === null ? null : undefined;
    return {
      name: 'dm',
      alias,
      userId,
      ...(displayName !== undefined ? { displayName } : {}),
      ...(avatarUrl !== undefined ? { avatarUrl } : {}),
      ...(networkId ? { networkId } : {}),
      hubKey,
      updatedAt,
    };
  }
  if (r.name === 'group') {
    const groupName = nonEmptyString(r.groupName) ?? undefined;
    return {
      name: 'group',
      alias,
      ...(groupName ? { groupName } : {}),
      ...(networkId ? { networkId } : {}),
      hubKey,
      updatedAt,
    };
  }
  return null;
}

function parseMap(raw: string | null | undefined): Record<string, StoredAccountLastChat> {
  if (!raw) return {};
  try {
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {};
    const out: Record<string, StoredAccountLastChat> = {};
    for (const [k, v] of Object.entries(parsed as Record<string, unknown>)) {
      if (!k) continue;
      const entry = parseEntry(v);
      if (entry) out[k] = entry;
    }
    return out;
  } catch {
    return {};
  }
}

let cache: Record<string, StoredAccountLastChat> | null = null;

function readMap(): Record<string, StoredAccountLastChat> {
  if (!cache) {
    let raw: string | null = null;
    try { raw = webStorage()?.getItem(ACCOUNT_LAST_CHAT_KEY) ?? null; } catch { raw = null; }
    cache = parseMap(raw);
  }
  return cache;
}

function trimMap(map: Record<string, StoredAccountLastChat>): Record<string, StoredAccountLastChat> {
  const entries = Object.entries(map);
  if (entries.length <= MAX_LAST_CHAT_ENTRIES) return map;
  entries.sort((a, b) => b[1].updatedAt - a[1].updatedAt);
  return Object.fromEntries(entries.slice(0, MAX_LAST_CHAT_ENTRIES));
}

function persistNative(next: Record<string, StoredAccountLastChat>): void {
  if (webStorage() || typeof (globalThis as { document?: unknown }).document !== 'undefined') return;
  void import('expo-file-system/legacy').then(fs => {
    if (!fs.documentDirectory) return;
    return fs.writeAsStringAsync(`${fs.documentDirectory}${NATIVE_LAST_CHAT_FILE}`, JSON.stringify(next));
  }).catch(() => {});
}

function commitMap(next: Record<string, StoredAccountLastChat>): void {
  const trimmed = trimMap(next);
  cache = trimmed;
  try { webStorage()?.setItem(ACCOUNT_LAST_CHAT_KEY, JSON.stringify(trimmed)); } catch { /* memory only */ }
  persistNative(trimmed);
}

export async function hydrateAccountLastChats(): Promise<void> {
  if (webStorage() || typeof (globalThis as { document?: unknown }).document !== 'undefined') return;
  try {
    const fs = await import('expo-file-system/legacy');
    if (!fs.documentDirectory) return;
    const uri = `${fs.documentDirectory}${NATIVE_LAST_CHAT_FILE}`;
    const info = await fs.getInfoAsync(uri);
    if (!info.exists) return;
    const loaded = parseMap(await fs.readAsStringAsync(uri));
    const current = readMap();
    const merged: Record<string, StoredAccountLastChat> = { ...loaded, ...current };
    for (const [k, v] of Object.entries(loaded)) {
      if (!merged[k] || merged[k].updatedAt < v.updatedAt) merged[k] = v;
    }
    cache = trimMap(merged);
  } catch { /* native file optional */ }
}

/** 记录该账号当前打开的会话（仅 chat / dm / group；其他页面不覆盖已记住的会话）。 */
export function rememberAccountLastChat(
  profileId: string | undefined,
  ctx: AccountChatContext,
  screen: { name: string; alias?: string; networkId?: string; daemonMgmt?: boolean; userId?: string; displayName?: string | null; avatarUrl?: string | null; groupName?: string },
  now = Date.now(),
): void {
  if (!profileId) return;
  const hubKey = canonicalHubKey(ctx.serverUrl);
  if (!hubKey) return;
  const prev = readMap();
  const existing = prev[profileId];
  const baseTs = Number.isFinite(now) && now > 0 ? now : Date.now();
  const ts = existing ? Math.max(baseTs, existing.updatedAt + 1) : baseTs;
  const entry = parseEntry({
    ...screen,
    networkId: screen.name === 'chat' ? screen.networkId : (ctx.networkId ?? undefined),
    hubKey,
    updatedAt: ts,
  });
  if (!entry) return;
  // 幂等保护：恢复后 useEffect 再次写入同一会话时不刷新版本号，避免破坏异步校验的 Compare-and-Delete 版本比对。
  if (
    existing
    && existing.hubKey === entry.hubKey
    && (existing.networkId ?? undefined) === (entry.networkId ?? undefined)
    && isSameAccountChatScreen(existing, entry)
    && (existing.name !== 'chat' || entry.name !== 'chat' || Boolean(existing.daemonMgmt) === Boolean(entry.daemonMgmt))
  ) {
    return;
  }
  commitMap({ ...prev, [profileId]: entry });
}

/** 按当前账号可访问网络与目标清单校验待恢复会话：保留合法子网，确认失效/已删/不可访问时返回 false。 */
export function isAccountChatTargetAccessible(
  screen: AccountChatScreen,
  ctx: AccountChatContext,
  access?: AccountChatAccessibility | null,
): boolean {
  if (!access) return true;
  if (Array.isArray(access.accessibleNetworkIds)) {
    const allowed = new Set(access.accessibleNetworkIds.filter((id): id is string => typeof id === 'string' && id.trim().length > 0));
    if (screen.name === 'chat') {
      if (screen.networkId && !allowed.has(screen.networkId)) return false;
    } else {
      const targetNet = nonEmptyString(ctx.networkId);
      if (!targetNet || !allowed.has(targetNet)) return false;
    }
  }
  if (screen.name === 'chat' && Array.isArray(access.chatTargets)) {
    const matched = access.chatTargets.some(t =>
      t.alias === screen.alias && (!screen.networkId || !t.networkId || t.networkId === screen.networkId),
    );
    if (!matched) return false;
  }
  if (screen.name === 'dm' && Array.isArray(access.dmUserIds)) {
    if (!access.dmUserIds.includes(screen.userId)) return false;
  }
  if (screen.name === 'group' && Array.isArray(access.groupIds)) {
    if (!access.groupIds.includes(screen.alias)) return false;
  }
  return true;
}

/** 判断当前屏幕是否仍停留在同一条刚恢复的会话，防止异步校验回退误伤用户后续手动导航。 */
export function isSameAccountChatScreen(
  current: { name: string; alias?: string; networkId?: string; userId?: string },
  restored: AccountChatScreen,
): boolean {
  if (current.name !== restored.name) return false;
  if (restored.name === 'chat') {
    return current.alias === restored.alias && (current.networkId ?? undefined) === (restored.networkId ?? undefined);
  }
  if (restored.name === 'dm') {
    return current.userId === restored.userId;
  }
  return current.alias === restored.alias;
}

export interface RecalledAccountLastChat {
  screen: AccountChatScreen;
  updatedAt: number;
}

/** 按 profileId 恢复上次停留的会话及版本号；若无记录、Hub 已变、dm/group 缺少/不匹配 networkId 或目标不可访问，则返回 null。 */
export function recallAccountLastChatEntry(
  profileId: string | undefined,
  ctx: AccountChatContext,
  access?: AccountChatAccessibility | null,
): RecalledAccountLastChat | null {
  if (!profileId) return null;
  const saved = readMap()[profileId];
  if (!saved) return null;
  const targetHub = canonicalHubKey(ctx.serverUrl);
  if (saved.hubKey && targetHub && saved.hubKey !== targetHub) return null;

  let candidate: AccountChatScreen;
  if (saved.name === 'chat') {
    candidate = {
      name: 'chat',
      alias: saved.alias,
      ...(saved.networkId ? { networkId: saved.networkId } : {}),
      ...(saved.daemonMgmt ? { daemonMgmt: true } : {}),
    };
  } else {
    const targetNet = nonEmptyString(ctx.networkId);
    if (!targetNet) return null;
    if (saved.networkId && saved.networkId !== targetNet) return null;
    if (saved.name === 'dm') {
      candidate = {
        name: 'dm',
        alias: saved.alias,
        userId: saved.userId,
        ...(saved.displayName !== undefined ? { displayName: saved.displayName } : {}),
        ...(saved.avatarUrl !== undefined ? { avatarUrl: saved.avatarUrl } : {}),
      };
    } else {
      candidate = {
        name: 'group',
        alias: saved.alias,
        ...(saved.groupName ? { groupName: saved.groupName } : {}),
      };
    }
  }
  return isAccountChatTargetAccessible(candidate, ctx, access)
    ? { screen: candidate, updatedAt: saved.updatedAt }
    : null;
}

/** 按 profileId 恢复上次停留的会话；若无记录、Hub 已变、dm/group 缺少/不匹配 networkId 或目标不可访问，则返回 null 安全回退 agents。 */
export function recallAccountLastChatScreen(
  profileId: string | undefined,
  ctx: AccountChatContext,
  access?: AccountChatAccessibility | null,
): AccountChatScreen | null {
  return recallAccountLastChatEntry(profileId, ctx, access)?.screen ?? null;
}

/**
 * 清理指定账号的上次会话记录。
 * 传入 `expected`（及可选 `expectedUpdatedAt`）时执行 Compare-and-Delete：
 * 仅当当前存储记录仍匹配该目标身份与版本时才清理，防止迟到的异步校验误删用户已手动打开的新会话。
 */
export function forgetAccountLastChat(
  profileId: string | undefined,
  expected?: AccountChatScreen,
  expectedUpdatedAt?: number,
): boolean {
  if (!profileId) return false;
  const prev = readMap();
  const current = prev[profileId];
  if (!current) return false;
  if (expected) {
    if (!isSameAccountChatScreen(current, expected)) return false;
    if (expectedUpdatedAt !== undefined && current.updatedAt !== expectedUpdatedAt) return false;
  }
  const next = { ...prev };
  delete next[profileId];
  commitMap(next);
  return true;
}

export function onAccountLastChatStorageChange(key: string | null): boolean {
  if (key !== null && key !== ACCOUNT_LAST_CHAT_KEY) return false;
  cache = null;
  return true;
}

try {
  const w = globalThis as { addEventListener?: (type: string, fn: (e: { key: string | null }) => void) => void };
  w.addEventListener?.('storage', e => { onAccountLastChatStorageChange(e.key); });
} catch { /* native / tests */ }

export function __resetAccountLastChatsForTest(): void {
  cache = null;
}
