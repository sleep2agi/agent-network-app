// #7015 (parent #7014): 账号 MRU 最近使用排序、⌘⇧] 上一账号秒切与 AccountSwitcher 键盘导航纯模型。
// 纯逻辑（不顶层 import react-native），供 App.tsx、AccountSwitcher.tsx 与单测共用。
import { maskedHubHost } from './mask-hub-address';

export const ACCOUNT_MRU_KEY = 'anet_account_mru_v1';
const NATIVE_MRU_FILE = 'account_mru_v1.json';
const MAX_MRU_ENTRIES = 64;

export type AccountMruMap = Readonly<Record<string, number>>;

const webStorage = (): Storage | null => {
  try {
    const ls = (globalThis as { localStorage?: Storage }).localStorage;
    return ls && typeof ls.getItem === 'function' ? ls : null;
  } catch {
    return null;
  }
};

function parseMru(raw: string | null | undefined): Record<string, number> {
  if (!raw) return {};
  try {
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {};
    const out: Record<string, number> = {};
    for (const [k, v] of Object.entries(parsed as Record<string, unknown>)) {
      if (typeof k === 'string' && k && typeof v === 'number' && Number.isFinite(v) && v > 0) {
        out[k] = v;
      }
    }
    return out;
  } catch {
    return {};
  }
}

let cache: Record<string, number> | null = null;
const listeners = new Set<() => void>();

function notify(): void {
  for (const l of listeners) l();
}

export function accountMruSnapshot(): AccountMruMap {
  if (!cache) {
    let raw: string | null = null;
    try { raw = webStorage()?.getItem(ACCOUNT_MRU_KEY) ?? null; } catch { raw = null; }
    cache = parseMru(raw);
  }
  return cache;
}

export function subscribeAccountMru(listener: () => void): () => void {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

function trimMru(map: Record<string, number>): Record<string, number> {
  const entries = Object.entries(map);
  if (entries.length <= MAX_MRU_ENTRIES) return map;
  entries.sort((a, b) => b[1] - a[1]);
  return Object.fromEntries(entries.slice(0, MAX_MRU_ENTRIES));
}

function persistNativeMru(next: AccountMruMap): void {
  if (webStorage() || typeof (globalThis as { document?: unknown }).document !== 'undefined') return;
  void import('expo-file-system/legacy').then(fs => {
    if (!fs.documentDirectory) return;
    return fs.writeAsStringAsync(`${fs.documentDirectory}${NATIVE_MRU_FILE}`, JSON.stringify(next));
  }).catch(() => {});
}

export async function hydrateAccountMru(): Promise<void> {
  if (webStorage() || typeof (globalThis as { document?: unknown }).document !== 'undefined') return;
  try {
    const fs = await import('expo-file-system/legacy');
    if (!fs.documentDirectory) return;
    const uri = `${fs.documentDirectory}${NATIVE_MRU_FILE}`;
    const info = await fs.getInfoAsync(uri);
    if (!info.exists) return;
    const raw = await fs.readAsStringAsync(uri);
    const loaded = parseMru(raw);
    const merged: Record<string, number> = { ...loaded, ...accountMruSnapshot() };
    for (const [k, v] of Object.entries(loaded)) {
      if ((merged[k] ?? 0) < v) merged[k] = v;
    }
    cache = trimMru(merged);
    notify();
  } catch { /* native file optional */ }
}

/** 记录某个账号为刚刚使用（严格单调递增，确保同一毫秒内快速切换也保持精确 MRU 顺序）。 */
export function recordAccountUsed(profileId: string | undefined, now = Date.now()): AccountMruMap {
  if (!profileId) return accountMruSnapshot();
  const prev = accountMruSnapshot();
  let maxTs = 0;
  for (const v of Object.values(prev)) if (v > maxTs) maxTs = v;
  const ts = Math.max(Number.isFinite(now) && now > 0 ? now : Date.now(), maxTs + 1);
  const next = trimMru({ ...prev, [profileId]: ts });
  cache = next;
  try { webStorage()?.setItem(ACCOUNT_MRU_KEY, JSON.stringify(next)); } catch { /* memory only */ }
  persistNativeMru(next);
  notify();
  return next;
}

export function onAccountMruStorageChange(key: string | null): boolean {
  if (key !== null && key !== ACCOUNT_MRU_KEY) return false;
  cache = null;
  notify();
  return true;
}

try {
  const w = globalThis as { addEventListener?: (type: string, fn: (e: { key: string | null }) => void) => void };
  w.addEventListener?.('storage', e => { onAccountMruStorageChange(e.key); });
} catch { /* native / tests */ }

export function __resetAccountMruForTest(): void {
  cache = null;
}

/** MRU 排序：当前账号恒排第 1，上一次刚用过的排第 2，其余按最近使用倒序，再按 updatedAt 倒序。 */
export function orderProfilesByMru<T extends { profileId: string; updatedAt?: number }>(
  profiles: readonly T[],
  currentId: string | undefined,
  mru: AccountMruMap,
): T[] {
  const active = currentId ? profiles.find(p => p.profileId === currentId) : undefined;
  const rest = profiles
    .filter(p => p !== active)
    .map((p, idx) => ({ p, idx, ts: mru[p.profileId] ?? 0, upd: p.updatedAt ?? 0 }));
  rest.sort((a, b) => (b.ts - a.ts) || (b.upd - a.upd) || (a.idx - b.idx));
  return active ? [active, ...rest.map(r => r.p)] : rest.map(r => r.p);
}

/** ⌘⇧] 秒切目标：仅在存在 ≥2 个有效可切账号时返回最近使用过的非当前有效账号（跳过 requiresReauth）。 */
export function pickQuickSwitchTarget<T extends { profileId: string; requiresReauth?: boolean; updatedAt?: number }>(
  profiles: readonly T[],
  currentId: string | undefined,
  mru: AccountMruMap,
): T | null {
  if (!currentId || profiles.length < 2) return null;
  const ordered = orderProfilesByMru(profiles, currentId, mru);
  return ordered.find(p => p.profileId !== currentId && !p.requiresReauth) ?? null;
}

export type AccountSwitcherKeyEvent = {
  key?: string;
  code?: string;
  metaKey?: boolean;
  ctrlKey?: boolean;
  altKey?: boolean;
  shiftKey?: boolean;
  isComposing?: boolean;
  defaultPrevented?: boolean;
};

export type AccountSwitcherKeyAction =
  | { kind: 'move'; index: number }
  | { kind: 'pick'; index: number }
  | null;

/** AccountSwitcher 弹层键盘导航：↑/↓ 移动、Enter 选中、1–9 直切（忽略输入法合成态、修饰键与管理态）。 */
export function accountSwitcherKeyAction(
  e: AccountSwitcherKeyEvent,
  itemCount: number,
  activeIndex: number,
  managing: boolean,
): AccountSwitcherKeyAction {
  if (e.defaultPrevented || e.isComposing || managing || itemCount <= 0) return null;
  if (e.metaKey || e.ctrlKey || e.altKey) return null;
  if (e.key === 'ArrowDown') {
    const next = activeIndex < 0 ? 0 : (activeIndex + 1) % itemCount;
    return { kind: 'move', index: next };
  }
  if (e.key === 'ArrowUp') {
    const next = activeIndex <= 0 ? itemCount - 1 : activeIndex - 1;
    return { kind: 'move', index: next };
  }
  if (e.key === 'Enter') {
    if (activeIndex >= 0 && activeIndex < itemCount) return { kind: 'pick', index: activeIndex };
    return null;
  }
  if (e.shiftKey) return null;
  const codeMatch = (e.code ?? '').match(/^(?:Digit|Numpad)([1-9])$/);
  const digitStr = codeMatch?.[1] ?? (/^[1-9]$/.test(e.key ?? '') ? e.key! : '');
  if (!digitStr) return null;
  const idx = Number(digitStr) - 1;
  return idx >= 0 && idx < itemCount ? { kind: 'pick', index: idx } : null;
}

/**
 * 判断当前触发 Enter 的焦点元素是否是 AccountSwitcher 内的独立操作按钮（如新窗口打开、管理、关闭、添加账号等），
 * 若是则放行元素自身的键盘激活，避免被弹层全局捕获监听器劫持成切换主账号。
 */
export function isIndependentSwitcherControl(targetTestId: string | null | undefined): boolean {
  if (!targetTestId) return false;
  return (
    targetTestId.startsWith('account-switch-open-window-')
    || targetTestId === 'account-switch-manage'
    || targetTestId === 'account-switch-close'
    || targetTestId === 'account-switch-add'
    || targetTestId.startsWith('account-switch-edit-nick-')
    || targetTestId.startsWith('account-switch-remove-')
    || targetTestId.startsWith('account-switch-nick-')
  );
}

/** 计算让目标行完整落入可视区的最小垂直滚动偏移；已在可视区内返回 null。 */
export function computeMinimalScrollOffset(params: {
  scrollTop: number;
  viewportHeight: number;
  itemTop: number;
  itemHeight: number;
  contentHeight?: number;
}): number | null {
  const scrollTop = Math.max(0, params.scrollTop);
  const { viewportHeight, itemTop, itemHeight, contentHeight } = params;
  if (!Number.isFinite(viewportHeight) || viewportHeight <= 0 || !Number.isFinite(itemHeight) || itemHeight <= 0) {
    return null;
  }
  const itemBottom = itemTop + itemHeight;
  const viewBottom = scrollTop + viewportHeight;
  let next: number;
  if (itemHeight >= viewportHeight || itemTop < scrollTop) {
    next = itemTop;
  } else if (itemBottom > viewBottom) {
    next = itemBottom - viewportHeight;
  } else {
    return null;
  }
  next = Math.max(0, next);
  if (contentHeight !== undefined && Number.isFinite(contentHeight)) {
    const maxScroll = Math.max(0, contentHeight - viewportHeight);
    if (next > maxScroll) next = maxScroll;
  }
  if (Math.abs(next - scrollTop) < 0.5) return null;
  return Math.round(next);
}

export type AccountIdentityLike = {
  profileId: string;
  serverUrl: string;
  username?: string;
  displayName?: string;
};

export function canonicalHubKey(serverUrl: string): string {
  return (serverUrl ?? '').trim().replace(/^https?:\/\//i, '').replace(/\/+$/, '').toLowerCase();
}

function fnv1aHex(input: string, length: number): string {
  let h1 = 0x811c9dc5;
  let h2 = 0x01000193;
  for (let i = 0; i < input.length; i++) {
    const c = input.charCodeAt(i);
    h1 ^= c;
    h1 = Math.imul(h1, 0x01000193) >>> 0;
    h2 ^= (c + i) & 0xff;
    h2 = Math.imul(h2, 0x85ebca6b) >>> 0;
  }
  return (h1.toString(16).padStart(8, '0') + h2.toString(16).padStart(8, '0')).slice(0, length);
}

function uniqueStableTag(targetKey: string, groupKeys: readonly string[]): string {
  for (const len of [4, 6, 8]) {
    const seen = new Set<string>();
    let unique = true;
    for (const k of groupKeys) {
      const code = fnv1aHex(k, len);
      if (seen.has(code)) { unique = false; break; }
      seen.add(code);
    }
    if (unique) return `#${fnv1aHex(targetKey, len)}`;
  }
  return `#${fnv1aHex(targetKey, 8)}`;
}

/**
 * 当不同 Hub 打码后撞成同一串（如 hub1.example.org 与 hub2.example.org 均打码为 h.e****.org），
 * 或同 Hub 同用户名存在多条 profile 时，返回与颜色/MRU 顺序无关的稳定脱敏区分标识（如 `#7a3c`）。
 * 无碰撞时返回空串，保持原有极简展示。
 */
export function disambiguatedAccountTag(
  profile: AccountIdentityLike,
  allProfiles?: readonly AccountIdentityLike[],
): string {
  if (!allProfiles?.length || !profile.serverUrl || profile.profileId === 'local') return '';
  const myMask = maskedHubHost(profile.serverUrl);
  const myHub = canonicalHubKey(profile.serverUrl);
  if (!myMask || !myHub) return '';

  const distinctHubs = new Set<string>([myHub]);
  for (const p of allProfiles) {
    if (!p.serverUrl || p.profileId === 'local') continue;
    if (maskedHubHost(p.serverUrl) === myMask) {
      const hub = canonicalHubKey(p.serverUrl);
      if (hub) distinctHubs.add(hub);
    }
  }
  if (distinctHubs.size >= 2) {
    return uniqueStableTag(myHub, [...distinctHubs]);
  }

  const myName = profile.username || profile.displayName || '?';
  const sameNameIds = new Set<string>([profile.profileId]);
  for (const p of allProfiles) {
    if (!p.serverUrl || p.profileId === 'local') continue;
    if (canonicalHubKey(p.serverUrl) === myHub && (p.username || p.displayName || '?') === myName) {
      sameNameIds.add(p.profileId);
    }
  }
  if (sameNameIds.size >= 2) {
    return uniqueStableTag(profile.profileId, [...sameNameIds]);
  }
  return '';
}

export function disambiguatedMaskedHost(
  profile: AccountIdentityLike,
  allProfiles?: readonly AccountIdentityLike[],
): string {
  const base = maskedHubHost(profile.serverUrl);
  const tag = disambiguatedAccountTag(profile, allProfiles);
  return tag ? `${base} ${tag}` : base;
}
