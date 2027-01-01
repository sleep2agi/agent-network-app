import * as SecureStore from 'expo-secure-store';
import * as FileSystem from 'expo-file-system/legacy';
import { Platform } from 'react-native';
import { HubConfig, Session } from './api';
import { LEGACY_SESSION_ID, accountScopedFile as scopedFile, createSessionStore, type SessionKv } from './session-registry';
import { loadDesktopThemeMode, loadDesktopThemeStyle, loadDesktopThemeWhitePoint, loadDesktopUiScale, saveDesktopThemeMode, saveDesktopThemeStyle, saveDesktopThemeWhitePoint, saveDesktopUiScale } from './desktop-theme-storage';
export { onDesktopThemeStorageChange, onDesktopThemeStyleStorageChange, onDesktopThemeWhitePointStorageChange, onDesktopUiScaleStorageChange } from './desktop-theme-storage';
import { parseStoredWhitePoint, serializeWhitePoint, type WhitePointRgb } from './theme-white-point';
import { UI_SCALE_STORAGE_KEY, parseStoredUiScale, serializeUiScale, type UiScalePrefs } from './ui-scale';
import { hydrateOnlyMe, persistOnlyMe } from './chat-only-me-filter';
import { acceptProfileCredential, serializeCredentialWrite, profileAuthRevision } from './profile-auth-state';
import { harmonyKv, isHarmonyShell } from './harmony-bridge';

// Token + server persist in the platform keystore (Android Keystore /
// iOS Keychain) so login survives app restarts. Vincent tg 683 known
// gap: v0.1.1 lost the session on kill — this closes it.
// Several accounts since 2026-09-29: the account index and per-account keys are in src/session-registry.ts.

export interface HubProfile {
  profileId: string;
  serverUrl: string;
  username: string;
  networkId?: string;
  displayName?: string;
  requiresReauth?: boolean;
  createdAt: number;
  updatedAt: number;
}

export interface HubProfileRegistry {
  schema_version: number;
  active_profile_id?: string | null;
  profiles: HubProfile[];
}

export interface DesktopStorageDiagnostics {
  root: string;
  schema_version: number;
  profile_count: number;
  active_profile_id?: string | null;
  corrupt_backups: string[];
}

export interface DetachedChatWindow {
  alias: string;
  context?: string;
}

const isTauriDesktop = (): boolean =>
  typeof globalThis !== 'undefined' && !!(globalThis as any).__TAURI_INTERNALS__;

const writeDesktopProfileJson = async (profileId: string | undefined, relativePath: string, value: unknown): Promise<boolean> => {
  if (!profileId || !isTauriDesktop()) return false;
  const { invoke } = await import('@tauri-apps/api/core');
  await invoke('write_desktop_profile_file', { profileId, relativePath, contents: JSON.stringify(value) });
  return true;
};

const readDesktopProfileJson = async <T>(profileId: string | undefined, relativePath: string): Promise<T | undefined> => {
  if (!profileId || !isTauriDesktop()) return undefined;
  const { invoke } = await import('@tauri-apps/api/core');
  const raw = await invoke<string | null>('read_desktop_profile_file', { profileId, relativePath });
  return raw ? JSON.parse(raw) as T : undefined;
};

const parseConfig = (raw: string | null): HubConfig | null => {
  if (!raw) return null;
  const parsed = JSON.parse(raw);
  return typeof parsed?.serverUrl === 'string' && typeof parsed?.token === 'string'
    ? parsed as HubConfig
    : null;
};

// 手机 / 网页的多账号(src/session-registry.ts):原生落 SecureStore(钥匙串 / Keystore),
// 网页(不是 Tauri 桌面壳)落 localStorage —— expo-secure-store 在 web 上是空实现,调用即抛。
const webStorage = (): Storage | null => {
  if (Platform.OS !== 'web') return null;
  try { return globalThis.localStorage ?? null; } catch { return null; }
};
const sessionKv: SessionKv = {
  get: async key => {
    if (Platform.OS === 'web' && isHarmonyShell()) return harmonyKv.get(key);
    const web = webStorage();
    return web ? web.getItem(key) : SecureStore.getItemAsync(key);
  },
  set: async (key, value) => {
    if (Platform.OS === 'web' && isHarmonyShell()) { await harmonyKv.set(key, value); return; }
    const web = webStorage();
    if (web) web.setItem(key, value); else await SecureStore.setItemAsync(key, value);
  },
  del: async key => {
    if (Platform.OS === 'web' && isHarmonyShell()) { await harmonyKv.del(key); return; }
    const web = webStorage();
    if (web) web.removeItem(key); else await SecureStore.deleteItemAsync(key);
  },
};
const mobileSessions = createSessionStore(sessionKv);

export const saveConfig = (cfg: HubConfig): Promise<HubConfig> => serializeCredentialWrite(async () => {
  let saved: HubConfig;
  if (isTauriDesktop()) {
    const { invoke } = await import('@tauri-apps/api/core');
    saved = parseConfig(await invoke<string>('save_desktop_profile', { sessionJson: JSON.stringify(cfg) })) ?? cfg;
  } else {
    // 新增或更新一个账号并设为当前;其他账号的登录状态原样保留。
    saved = await mobileSessions.save(cfg);
  }
  acceptProfileCredential(sessionIdOf(saved), saved.token);
  return saved;
});

export const loadConfig = async (): Promise<HubConfig | null> => {
  if (isTauriDesktop()) {
    const { invoke } = await import('@tauri-apps/api/core');
    return parseConfig(await invoke<string | null>('load_active_desktop_profile'));
  }
  try {
    return await mobileSessions.activeConfig();
  } catch {
    return null;
  }
};

/** 退出登录 = 只移除当前账号;还有别的账号时当前账号换成剩下的第一个(下一次 loadConfig 读到它)。 */
export const clearConfig = async (): Promise<void> => {
  if (isTauriDesktop()) {
    const cfg = await loadConfig();
    if (cfg?.profileId) await removeHubProfile(cfg.profileId);
    return;
  }
  const index = await mobileSessions.loadIndex();
  if (index.active) await removeHubProfile(index.active);
};

/** 手机 / 网页:迁移过来的账号在 HubConfig 上不带 profileId,在列表里的 id 是 LEGACY_SESSION_ID。 */
export const sessionIdOf = (cfg: Pick<HubConfig, 'profileId'> | null | undefined): string | undefined =>
  cfg ? cfg.profileId ?? (isTauriDesktop() ? undefined : LEGACY_SESSION_ID) : undefined;

export const listHubProfiles = async (): Promise<HubProfileRegistry> => {
  if (!isTauriDesktop()) {
    const index = await mobileSessions.loadIndex();
    return {
      schema_version: 2,
      active_profile_id: index.active,
      profiles: index.sessions.map(s => ({
        profileId: s.id,
        serverUrl: s.serverUrl,
        username: s.username,
        networkId: s.networkId,
        displayName: s.displayName,
        requiresReauth: s.requiresReauth,
        createdAt: s.createdAt,
        updatedAt: s.updatedAt,
      })),
    };
  }
  const { invoke } = await import('@tauri-apps/api/core');
  const raw = JSON.parse(await invoke<string>('list_desktop_profiles'));
  return {
    schema_version: Number(raw?.schema_version ?? 1),
    active_profile_id: typeof raw?.active_profile_id === 'string' ? raw.active_profile_id : null,
    profiles: Array.isArray(raw?.profiles) ? raw.profiles : [],
  };
};

export const switchHubProfile = async (profileId: string): Promise<HubConfig> => {
  if (!isTauriDesktop()) return mobileSessions.switchTo(profileId);
  const { invoke } = await import('@tauri-apps/api/core');
  const cfg = parseConfig(await invoke<string>('switch_desktop_profile', { profileId }));
  if (!cfg) throw new Error('saved profile is invalid');
  return cfg;
};

// 应用多开:按窗口借用一个账号的会话,不改全局「当前账号」(switchHubProfile 会改)。
export const loadHubProfile = async (profileId: string): Promise<HubConfig> => {
  if (!isTauriDesktop()) throw new Error('per-window profiles are currently available on desktop');
  const { invoke } = await import('@tauri-apps/api/core');
  const cfg = parseConfig(await invoke<string>('load_desktop_profile', { profileId }));
  if (!cfg) throw new Error('saved profile is invalid');
  return cfg;
};

/** 读一个已保存账号的凭据但不切过去(切换账号面板验证它还能不能用)。桌面走 Rust 的 profile,手机 / 网页走 session-registry。 */
export const loadSavedProfileConfig = async (profileId: string): Promise<HubConfig | null> => {
  if (isTauriDesktop()) return loadHubProfile(profileId);
  return mobileSessions.loadSession(profileId);
};

/** 退出账号：仅清除该账号登录凭据并取消当前激活，保留账号记录与本地数据目录。 */
export const signOutHubProfile = async (profileId: string): Promise<void> => {
  if (!isTauriDesktop()) {
    await mobileSessions.signOut(profileId);
    return;
  }
  const { invoke } = await import('@tauri-apps/api/core');
  await invoke('sign_out_desktop_profile', { profileId });
};

export const removeHubProfile = async (profileId: string): Promise<void> => {
  if (!isTauriDesktop()) {
    await mobileSessions.remove(profileId);
    // 这个账号的本地文件(Agent 列表缓存、未送达、转发、头像)一起删;best-effort,和桌面端删 profile 目录对应。
    const scope = profileId === LEGACY_SESSION_ID ? undefined : profileId;
    await Promise.all([SESSIONS_CACHE, BOARD_CACHE, HISTORY_CACHE, AVATAR_LOCAL, OUTBOX_FILE, FORWARD_FILE].map(base =>
      FileSystem.deleteAsync(scopedFile(base, scope), { idempotent: true }).catch(() => {})));
    return;
  }
  const { invoke } = await import('@tauri-apps/api/core');
  await invoke('remove_desktop_profile', { profileId });
};

export const markHubProfileRequiresReauth = (profileId: string, required = true, requestToken?: string, expectedAuthRevision?: number): Promise<boolean> => serializeCredentialWrite(async () => {
  if (expectedAuthRevision !== undefined && profileAuthRevision(profileId) !== expectedAuthRevision) return false;
  // Read the persisted token too: another desktop window can have signed in.
  if (requestToken) {
    const current = await loadSavedProfileConfig(profileId);
    if (!current) return false;
    if (current.token !== requestToken) {
      acceptProfileCredential(profileId, current.token);
      return false;
    }
  }
  if (expectedAuthRevision !== undefined && profileAuthRevision(profileId) !== expectedAuthRevision) return false;
  if (!isTauriDesktop()) {
    await mobileSessions.markReauth(profileId, required);
  } else {
    const { invoke } = await import('@tauri-apps/api/core');
    await invoke('mark_desktop_profile_requires_reauth', { profileId, required });
  }
  return expectedAuthRevision === undefined || profileAuthRevision(profileId) === expectedAuthRevision;
});

/** 设置 → 账号 →「编辑」:原地改显示名 / Hub 地址,凭据不动、当前账号不变。调用前先 validateHubEdit。 */
export const updateHubProfile = async (profileId: string, patch: { serverUrl: string; displayName?: string }): Promise<void> => {
  if (!isTauriDesktop()) { await mobileSessions.update(profileId, patch); return; }
  const { invoke } = await import('@tauri-apps/api/core');
  await invoke('update_desktop_profile', { profileId, serverUrl: patch.serverUrl, displayName: patch.displayName?.trim() || null });
};

/**
 * #552:把纠正过的 network_id 落到这个账号上(不切当前账号)。手机 / 网页写 session-registry。
 * 桌面端的 profile 在 Rust 里,只有「保存并设为当前」一个写口(会改当前账号 / 顺序),这里不动它:
 * 桌面只改内存里的 cfg,下次启动 / 切回账号时 App 的网络复核会再纠正一次。
 */
export const persistProfileNetworkId = async (cfg: HubConfig, networkId: string): Promise<void> => {
  if (isTauriDesktop()) return;
  const id = sessionIdOf(cfg);
  if (id) await mobileSessions.setNetworkId(id, networkId);
};

export const getDesktopStorageDiagnostics = async (): Promise<DesktopStorageDiagnostics | null> => {
  if (!isTauriDesktop()) return null;
  const { invoke } = await import('@tauri-apps/api/core');
  return JSON.parse(await invoke<string>('desktop_storage_diagnostics')) as DesktopStorageDiagnostics;
};

export const loadDetachedChatWindows = async (profileId?: string): Promise<DetachedChatWindow[]> => {
  try {
    const value = await readDesktopProfileJson<unknown>(profileId, 'windows.json');
    if (!Array.isArray(value)) return [];
    return value.filter((item): item is DetachedChatWindow =>
      !!item && typeof item === 'object' && typeof (item as DetachedChatWindow).alias === 'string' && !!(item as DetachedChatWindow).alias.trim(),
    );
  } catch {
    // Replaceable presentation state must never block account/session restore.
    return [];
  }
};

export const saveDetachedChatWindows = async (profileId: string | undefined, windows: DetachedChatWindow[]): Promise<void> => {
  await writeDesktopProfileJson(profileId, 'windows.json', windows);
};

const STUDIO_THEME_KEY = 'studio_appearance_v1';
export const loadStudioChoice = () => sessionKv.get(STUDIO_THEME_KEY);
export const saveStudioChoice = (value: string) => sessionKv.set(STUDIO_THEME_KEY, value);

// #7068 — Cross-Hub pairing temporary local state (15-min TTL, device-local across accounts, never uploaded).
const fedPairingMem = new Map<string, string>();
let fedKvDegraded = false;
export const federationPairingKv = {
  get: async (key: string): Promise<string | null> => {
    try {
      const v = await sessionKv.get(key);
      if (v !== null) { fedKvDegraded = false; fedPairingMem.set(key, v); return v; }
      if (!fedKvDegraded) { fedPairingMem.delete(key); return null; }
    } catch { fedKvDegraded = true; }
    return fedPairingMem.get(key) ?? null;
  },
  set: async (key: string, value: string): Promise<void> => {
    fedPairingMem.set(key, value);
    try { await sessionKv.set(key, value); fedKvDegraded = false; } catch { fedKvDegraded = true; }
  },
  del: async (key: string): Promise<void> => {
    fedPairingMem.delete(key);
    try { await sessionKv.del(key); } catch { /* best-effort */ }
  },
};

const THEME_KEY = 'theme_mode_v1';

export const saveThemeMode = async (mode: string): Promise<void> => {
  try {
    if (saveDesktopThemeMode(mode)) return;
    await SecureStore.setItemAsync(THEME_KEY, mode);
  } catch {
    /* theme preference is best-effort */
  }
};

export const loadThemeMode = async (): Promise<string | null> => {
  try {
    const desktop = loadDesktopThemeMode();
    if (desktop !== undefined) return desktop;
    return await SecureStore.getItemAsync(THEME_KEY);
  } catch {
    return null;
  }
};

const THEME_STYLE_KEY = 'theme_style_v1';

export const saveThemeStyle = async (style: string): Promise<void> => {
  try {
    if (saveDesktopThemeStyle(style)) return;
    if (Platform.OS === 'web' && typeof localStorage !== 'undefined') {
      localStorage.setItem(THEME_STYLE_KEY, style);
      return;
    }
    await SecureStore.setItemAsync(THEME_STYLE_KEY, style);
  } catch {
    /* theme style preference is best-effort */
  }
};

export const loadThemeStyle = async (): Promise<string | null> => {
  try {
    const desktop = loadDesktopThemeStyle();
    if (desktop !== undefined) return desktop;
    if (Platform.OS === 'web' && typeof localStorage !== 'undefined') {
      return localStorage.getItem(THEME_STYLE_KEY);
    }
    return await SecureStore.getItemAsync(THEME_STYLE_KEY);
  } catch {
    return null;
  }
};

const THEME_WHITE_POINT_KEY = 'theme_white_point_v1';

export const saveThemeWhitePoint = async (whitePoint: WhitePointRgb | string): Promise<void> => {
  const raw = typeof whitePoint === 'string'
    ? serializeWhitePoint(parseStoredWhitePoint(whitePoint))
    : serializeWhitePoint(whitePoint);
  try {
    if (saveDesktopThemeWhitePoint(raw)) return;
    if (Platform.OS === 'web' && typeof localStorage !== 'undefined') {
      localStorage.setItem(THEME_WHITE_POINT_KEY, raw);
      return;
    }
    await SecureStore.setItemAsync(THEME_WHITE_POINT_KEY, raw);
  } catch {
    /* theme white-point preference is best-effort */
  }
};

export const loadThemeWhitePoint = async (): Promise<string | null> => {
  try {
    const desktop = loadDesktopThemeWhitePoint();
    if (desktop !== undefined) return desktop;
    if (Platform.OS === 'web' && typeof localStorage !== 'undefined') {
      return localStorage.getItem(THEME_WHITE_POINT_KEY);
    }
    return await SecureStore.getItemAsync(THEME_WHITE_POINT_KEY);
  } catch {
    return null;
  }
};

// #6143 — 聊天消息「只看与我相关」过滤开关：按账号作用域持久化（桌面/Web 走 localStorage，移动端走 SecureStore）。
const nativeOnlyMeStore = Platform.OS === 'web'
  ? undefined
  : {
      getItem: (key: string) => SecureStore.getItemAsync(key),
      setItem: (key: string, value: string) => SecureStore.setItemAsync(key, value),
    };

export const saveChatOnlyMe = async (scope: string, enabled: boolean): Promise<void> => {
  await persistOnlyMe(scope, enabled, nativeOnlyMeStore);
};

export const loadChatOnlyMe = async (scope: string): Promise<boolean> => {
  return hydrateOnlyMe(scope, nativeOnlyMeStore);
};

// 字体大小 / 界面密度 — per device, next to the theme (localStorage on desktop, SecureStore on mobile).
// Nothing stored (every install before this setting) parses to "never chosen" → defaults.
export const saveUiScalePrefs = async (prefs: UiScalePrefs): Promise<void> => {
  const raw = serializeUiScale(prefs);
  try {
    if (saveDesktopUiScale(raw)) return;
    await SecureStore.setItemAsync(UI_SCALE_STORAGE_KEY, raw);
  } catch {
    /* best-effort, like the theme */
  }
};

export const loadUiScalePrefs = async (): Promise<UiScalePrefs> => {
  try {
    const desktop = loadDesktopUiScale();
    if (desktop !== undefined) return parseStoredUiScale(desktop);
    return parseStoredUiScale(await SecureStore.getItemAsync(UI_SCALE_STORAGE_KEY));
  } catch {
    return parseStoredUiScale(null);
  }
};

// Stale-while-revalidate cache for the agents list (perf: cold-start load
// time). Cold start used to show a blank spinner until the first /api/status
// round-trip returned — slow on flaky cellular. Persisting the last list lets
// AgentsScreen paint from disk instantly while the live fetch refreshes in the
// background. SecureStore is unsuitable: its values are size-capped on Android
// (~2KB) and a 150-agent list overflows it, so use the file system instead.
// All operations are best-effort — a cache miss/error never blocks the live
// data path.
const SESSIONS_CACHE = `${FileSystem.cacheDirectory}sessions_cache_v1.json`;

export const saveSessionsCache = async (sessions: Session[], profileId?: string): Promise<void> => {
  try {
    if (await writeDesktopProfileJson(profileId, 'cache/sessions.json', sessions)) return;
    await FileSystem.writeAsStringAsync(scopedFile(SESSIONS_CACHE, profileId), JSON.stringify(sessions));
  } catch {
    /* best-effort — never fail the live path on a cache write */
  }
};

export const loadSessionsCache = async (profileId?: string): Promise<Session[] | null> => {
  try {
    const desktop = await readDesktopProfileJson<unknown>(profileId, 'cache/sessions.json');
    if (desktop !== undefined) return Array.isArray(desktop) ? desktop as Session[] : null;
    const info = await FileSystem.getInfoAsync(scopedFile(SESSIONS_CACHE, profileId));
    if (!info.exists) return null;
    const parsed = JSON.parse(await FileSystem.readAsStringAsync(scopedFile(SESSIONS_CACHE, profileId)));
    return Array.isArray(parsed) ? (parsed as Session[]) : null;
  } catch {
    return null;
  }
};

// Stale-while-revalidate caches for the 任务 board and recent chat history (perf, 2026-09-30:
// from China every first read of a screen is a trans-Pacific round trip plus the payload; the
// board list alone is 163 KB gzip). Same rules as the sessions cache above: cache directory,
// per account, best-effort both ways, never blocks or fails the live read.
const BOARD_CACHE = `${FileSystem.cacheDirectory}requirements_cache_v1.json`;
const HISTORY_CACHE = `${FileSystem.cacheDirectory}chat_history_cache_v1.json`;
// 组织页(AgentOrgScreen)最近一次读到的组织架构:先画它,再用实时结果替换(admin 2026-11-16「加载 UI 太差了」)。
const ORG_CACHE = `${FileSystem.cacheDirectory}agent_org_cache_v1.json`;

const saveCacheJson = async (base: string, desktopPath: string, profileId: string | undefined, value: unknown): Promise<void> => {
  try {
    if (await writeDesktopProfileJson(profileId, desktopPath, value)) return;
    await FileSystem.writeAsStringAsync(scopedFile(base, profileId), JSON.stringify(value));
  } catch {
    /* best-effort */
  }
};

const loadCacheJson = async (base: string, desktopPath: string, profileId: string | undefined): Promise<unknown> => {
  try {
    const desktop = await readDesktopProfileJson<unknown>(profileId, desktopPath);
    if (desktop !== undefined) return desktop;
    const info = await FileSystem.getInfoAsync(scopedFile(base, profileId));
    if (!info.exists) return undefined;
    return JSON.parse(await FileSystem.readAsStringAsync(scopedFile(base, profileId)));
  } catch {
    return undefined;
  }
};

export const saveBoardCache = (value: unknown, profileId?: string) => saveCacheJson(BOARD_CACHE, 'cache/requirements.json', profileId, value);
export const loadBoardCache = (profileId?: string) => loadCacheJson(BOARD_CACHE, 'cache/requirements.json', profileId);
export const saveChatHistoryCache = (value: unknown, profileId?: string) => saveCacheJson(HISTORY_CACHE, 'cache/chat-history.json', profileId, value);
export const loadChatHistoryCache = (profileId?: string) => loadCacheJson(HISTORY_CACHE, 'cache/chat-history.json', profileId);
export const saveOrgCache = (value: unknown, profileId?: string) => saveCacheJson(ORG_CACHE, 'cache/agent-org.json', profileId, value);
export const loadOrgCache = (profileId?: string) => loadCacheJson(ORG_CACHE, 'cache/agent-org.json', profileId);

// R2 avatar: per-device local echo of user-set avatars (alias → avatar_url).
// For session-only aliases (no hub nodes row) this is the ONLY store, so it must
// PERSIST across app kills → documentDirectory (not the evictable cache dir).
// For node-backed aliases it's just an echo (hub is authoritative). Best-effort;
// a small JSON map (only explicitly-customized aliases) so no SecureStore 2KB cap.
const AVATAR_LOCAL = `${FileSystem.documentDirectory}avatar_local_v1.json`;

export const saveLocalAvatars = async (map: Record<string, string>, profileId?: string): Promise<void> => {
  try {
    if (await writeDesktopProfileJson(profileId, 'preferences/avatars.json', map)) return;
    await FileSystem.writeAsStringAsync(scopedFile(AVATAR_LOCAL, profileId), JSON.stringify(map));
  } catch {
    /* best-effort — never fail the UI on a preference write */
  }
};

export const loadLocalAvatars = async (profileId?: string): Promise<Record<string, string>> => {
  try {
    const desktop = await readDesktopProfileJson<unknown>(profileId, 'preferences/avatars.json');
    if (desktop !== undefined) return desktop && typeof desktop === 'object' && !Array.isArray(desktop) ? desktop as Record<string, string> : {};
    const info = await FileSystem.getInfoAsync(scopedFile(AVATAR_LOCAL, profileId));
    if (!info.exists) return {};
    const parsed = JSON.parse(await FileSystem.readAsStringAsync(scopedFile(AVATAR_LOCAL, profileId)));
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : {};
  } catch {
    return {};
  }
};

// PR3 判据C:未送达消息 outbox(src/outbox.ts)的落盘。documentDirectory(持久·
// 非可清缓存目录)——判据是「杀掉 app 再开它还在」,放 cacheDirectory 就输在判据上。
import type { OutboxEntry } from './outbox';
const OUTBOX_FILE = `${FileSystem.documentDirectory}outbox_v1.json`;

export const saveOutbox = async (all: OutboxEntry[], profileId?: string): Promise<void> => {
  try {
    if (await writeDesktopProfileJson(profileId, 'outbox.json', all)) return;
    await FileSystem.writeAsStringAsync(scopedFile(OUTBOX_FILE, profileId), JSON.stringify(all));
  } catch {
    /* best-effort — 落盘失败不阻塞发送 UI;下次 flush 再试 */
  }
};

export const loadOutbox = async (profileId?: string): Promise<OutboxEntry[]> => {
  try {
    const desktop = await readDesktopProfileJson<unknown>(profileId, 'outbox.json');
    if (desktop !== undefined) return Array.isArray(desktop) ? desktop as OutboxEntry[] : [];
    const info = await FileSystem.getInfoAsync(scopedFile(OUTBOX_FILE, profileId));
    if (!info.exists) return [];
    const parsed = JSON.parse(await FileSystem.readAsStringAsync(scopedFile(OUTBOX_FILE, profileId)));
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
};

import type { ForwardOperation } from './forward-controller';
const FORWARD_FILE = `${FileSystem.documentDirectory}forward_operations_v1.json`;

const UNREAD_PERSIST_FILE = `${FileSystem.documentDirectory}unread_persist_v1.json`;

/** Unread snapshots must persist across kill. Write errors throw — callers
 *  keep a pending snapshot and retry. Do not catch here. */
export async function saveUnreadPersistSnapshot(snapshot: unknown, profileId?: string): Promise<void> {
  if (await writeDesktopProfileJson(profileId, 'cache/unread.json', snapshot)) return;
  await FileSystem.writeAsStringAsync(UNREAD_PERSIST_FILE, JSON.stringify(snapshot));
}

export const saveForwardOperations = async (all: ForwardOperation[], profileId?: string): Promise<void> => {
  if (await writeDesktopProfileJson(profileId, 'forward-operations.json', all)) return;
  await FileSystem.writeAsStringAsync(scopedFile(FORWARD_FILE, profileId), JSON.stringify(all));
};
export const loadForwardOperations = async (profileId?: string): Promise<ForwardOperation[]> => {
  try { const desktop=await readDesktopProfileJson<unknown>(profileId,'forward-operations.json'); if(desktop!==undefined)return Array.isArray(desktop)?desktop as ForwardOperation[]:[]; const info=await FileSystem.getInfoAsync(scopedFile(FORWARD_FILE, profileId)); if(!info.exists)return []; const v=JSON.parse(await FileSystem.readAsStringAsync(scopedFile(FORWARD_FILE, profileId))); return Array.isArray(v)?v:[]; } catch { return []; }
};
