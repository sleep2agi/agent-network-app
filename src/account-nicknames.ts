// #7017 (parent #7014, PR3/3): 多 Hub 本地备注名（纯本地持久化，绝不改写服务端 username）与桌面新窗口打开判据。
// 纯逻辑（不顶层 import react-native），供 AccountSwitcher、desktop-chat-menu、App、AgentsScreen 与单测共用。
import { disambiguatedAccountTag, disambiguatedMaskedHost, type AccountIdentityLike } from './account-mru';
import { maskUrlsInText } from './mask-hub-address';

export const ACCOUNT_NICKNAMES_KEY = 'anet_account_nicknames_v1';
const NATIVE_NICKNAMES_FILE = 'account_nicknames_v1.json';
export const ACCOUNT_NICKNAME_MAX_LEN = 24;
const MAX_NICKNAME_ENTRIES = 128;

export type AccountNicknamesMap = Readonly<Record<string, string>>;

const webStorage = (): Storage | null => {
  try {
    const ls = (globalThis as { localStorage?: Storage }).localStorage;
    return ls && typeof ls.getItem === 'function' ? ls : null;
  } catch {
    return null;
  }
};

/** 清洗并脱敏本地备注名：去控制字符/双向覆盖符、折叠空白、打码意外贴入的 URL、按 Unicode 码点截断至 24 字。 */
export function sanitizeAccountNickname(raw: string | null | undefined): string {
  if (typeof raw !== 'string') return '';
  const cleaned = raw
    .replace(/[\u0000-\u001f\u007f-\u009f\u202a-\u202e\u2066-\u2069]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (!cleaned) return '';
  const masked = maskUrlsInText(cleaned);
  const chars = [...masked];
  return chars.length > ACCOUNT_NICKNAME_MAX_LEN
    ? chars.slice(0, ACCOUNT_NICKNAME_MAX_LEN).join('').trim()
    : masked;
}

function parseNicknames(raw: string | null | undefined): Record<string, string> {
  if (!raw) return {};
  try {
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {};
    const out: Record<string, string> = {};
    for (const [k, v] of Object.entries(parsed as Record<string, unknown>)) {
      if (!k || k === 'local' || typeof v !== 'string') continue;
      const clean = sanitizeAccountNickname(v);
      if (clean) out[k] = clean;
    }
    return out;
  } catch {
    return {};
  }
}

let cache: Record<string, string> | null = null;
const listeners = new Set<() => void>();

function notify(): void {
  for (const l of listeners) l();
}

export function accountNicknamesSnapshot(): AccountNicknamesMap {
  if (!cache) {
    let raw: string | null = null;
    try { raw = webStorage()?.getItem(ACCOUNT_NICKNAMES_KEY) ?? null; } catch { raw = null; }
    cache = parseNicknames(raw);
  }
  return cache;
}

export function subscribeAccountNicknames(listener: () => void): () => void {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

function trimNicknames(map: Record<string, string>): Record<string, string> {
  const entries = Object.entries(map);
  if (entries.length <= MAX_NICKNAME_ENTRIES) return map;
  return Object.fromEntries(entries.slice(entries.length - MAX_NICKNAME_ENTRIES));
}

function persistNativeNicknames(next: AccountNicknamesMap): void {
  if (webStorage() || typeof (globalThis as { document?: unknown }).document !== 'undefined') return;
  void import('expo-file-system/legacy').then(fs => {
    if (!fs.documentDirectory) return;
    return fs.writeAsStringAsync(`${fs.documentDirectory}${NATIVE_NICKNAMES_FILE}`, JSON.stringify(next));
  }).catch(() => {});
}

function commitNicknames(next: Record<string, string>): AccountNicknamesMap {
  const trimmed = trimNicknames(next);
  cache = trimmed;
  try { webStorage()?.setItem(ACCOUNT_NICKNAMES_KEY, JSON.stringify(trimmed)); } catch { /* memory only */ }
  persistNativeNicknames(trimmed);
  notify();
  return trimmed;
}

export async function hydrateAccountNicknames(): Promise<void> {
  if (webStorage() || typeof (globalThis as { document?: unknown }).document !== 'undefined') return;
  try {
    const fs = await import('expo-file-system/legacy');
    if (!fs.documentDirectory) return;
    const uri = `${fs.documentDirectory}${NATIVE_NICKNAMES_FILE}`;
    const info = await fs.getInfoAsync(uri);
    if (!info.exists) return;
    const loaded = parseNicknames(await fs.readAsStringAsync(uri));
    cache = trimNicknames({ ...loaded, ...accountNicknamesSnapshot() });
    notify();
  } catch { /* native file optional */ }
}

export function accountNicknameFor(
  profileId: string | undefined,
  map: AccountNicknamesMap = accountNicknamesSnapshot(),
): string {
  if (!profileId || profileId === 'local') return '';
  return map[profileId] ?? '';
}

export function setAccountNickname(profileId: string | undefined, rawNickname: string): AccountNicknamesMap {
  if (!profileId || profileId === 'local') return accountNicknamesSnapshot();
  const prev = accountNicknamesSnapshot();
  const clean = sanitizeAccountNickname(rawNickname);
  if (!clean) {
    if (!(profileId in prev)) return prev;
    const next = { ...prev };
    delete next[profileId];
    return commitNicknames(next);
  }
  if (prev[profileId] === clean) return prev;
  return commitNicknames({ ...prev, [profileId]: clean });
}

export function forgetAccountNickname(profileId: string | undefined): void {
  if (!profileId || profileId === 'local') return;
  const prev = accountNicknamesSnapshot();
  if (!(profileId in prev)) return;
  const next = { ...prev };
  delete next[profileId];
  commitNicknames(next);
}

export function onAccountNicknamesStorageChange(key: string | null): boolean {
  if (key !== null && key !== ACCOUNT_NICKNAMES_KEY) return false;
  cache = null;
  notify();
  return true;
}

try {
  const w = globalThis as { addEventListener?: (type: string, fn: (e: { key: string | null }) => void) => void };
  w.addEventListener?.('storage', e => { onAccountNicknamesStorageChange(e.key); });
} catch { /* native / tests */ }

export function __resetAccountNicknamesForTest(): void {
  cache = null;
}

/**
 * 账号优先展示名：有本地备注名时优先展示「备注名 · 用户名（碰撞时附 #tag）」；
 * 无备注名时保持现有「username @ disambiguatedMaskedHost」不变。
 */
export function formatAccountDisplayName(
  profile: AccountIdentityLike,
  allProfiles?: readonly AccountIdentityLike[],
  nicknames: AccountNicknamesMap = accountNicknamesSnapshot(),
): string {
  const user = profile.username || profile.displayName || '?';
  const nick = accountNicknameFor(profile.profileId, nicknames);
  if (nick) {
    const tag = disambiguatedAccountTag(profile, allProfiles);
    const core = nick === user ? nick : `${nick} · ${user}`;
    return tag ? `${core} ${tag}` : core;
  }
  return `${user} @ ${disambiguatedMaskedHost(profile, allProfiles)}`;
}

/** 桌面端 AccountSwitcher 每行「在新窗口打开」按钮的可见性判据。 */
export function canOpenAccountInNewWindow(
  profile: { profileId?: string; requiresReauth?: boolean },
  opts: { isDesktopDialog: boolean; canOpenWindow: boolean },
): boolean {
  return Boolean(opts.isDesktopDialog && opts.canOpenWindow && profile.profileId && !profile.requiresReauth);
}
