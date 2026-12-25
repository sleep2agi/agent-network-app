import { nativeTitleBarTheme, wireSettingsWindowTheme } from './native-title-bar-theme';
import { onThemePreferenceChange, setSystemColorScheme, themeMode, themePreference, type ThemeMode } from './theme';
import { isWindowsTauriShell, settingsWindowDecorations, tauriShellPlatform } from './window-shell';
import { SETTINGS_CATEGORIES, requestSettingsDetail, rememberSettingsCategory, settingsDetailFromQuery, type SettingsCategoryKey, type SettingsDetailKey } from './settings-model';

export const SETTINGS_WINDOW_LABEL = 'settings';
export const SETTINGS_SESSION_EVENT = 'anet-session-changed';
export const SETTINGS_CATEGORY_EVENT = 'anet-settings-category';

export type SessionSyncSnapshot = {
  profileId?: string | null;
  serverUrl?: string | null;
  token?: string | null;
  networkId?: string | null;
} | null | undefined;

export type SessionChangedPayload = {
  source?: string;
};

/** 两个会话快照指向同一账号、Hub、令牌与网络时短路，避免窗口间双向同步死循环。 */
export function sameSessionSnapshot(a: SessionSyncSnapshot, b: SessionSyncSnapshot): boolean {
  if (!a && !b) return true;
  if (!a || !b) return false;
  return (a.profileId ?? '') === (b.profileId ?? '')
    && (a.serverUrl ?? '') === (b.serverUrl ?? '')
    && (a.token ?? '') === (b.token ?? '')
    && (a.networkId ?? '') === (b.networkId ?? '');
}

/** 仅当事件来自其他窗口（或无来源标识的旧事件）时才触发从磁盘重读会话。 */
export function shouldApplySessionEvent(
  currentWindowLabel: string | null | undefined,
  payload: SessionChangedPayload | null | undefined,
): boolean {
  const source = payload?.source?.trim();
  const current = currentWindowLabel?.trim();
  if (source && current && source === current) return false;
  return true;
}

const CATEGORY_KEYS = new Set(SETTINGS_CATEGORIES.map(category => category.key));

export function settingsCategoryFromQuery(value: string | null): SettingsCategoryKey | null {
  const category = value?.trim();
  return category && CATEGORY_KEYS.has(category as SettingsCategoryKey) ? category as SettingsCategoryKey : null;
}

export function settingsWindowUrl(category?: string | null, detail?: string | null): string {
  const query = new URLSearchParams({ settings: '1' });
  const known = settingsCategoryFromQuery(category ?? null);
  if (known) query.set('category', known);
  // #653:直接打开某个三级页(弱密码横幅 → 修改密码)。
  const page = settingsDetailFromQuery(detail);
  if (page) query.set('detail', page);
  return `/?${query.toString()}`;
}

export function requestedSettingsWindow(search = typeof location === 'undefined' ? '' : location.search): boolean {
  return new URLSearchParams(search).get('settings') === '1';
}

export function requestedSettingsCategory(search = typeof location === 'undefined' ? '' : location.search): SettingsCategoryKey | null {
  if (!requestedSettingsWindow(search)) return null;
  return settingsCategoryFromQuery(new URLSearchParams(search).get('category'));
}

export function requestedSettingsDetail(search = typeof location === 'undefined' ? '' : location.search): SettingsDetailKey | null {
  if (!requestedSettingsWindow(search)) return null;
  return settingsDetailFromQuery(new URLSearchParams(search).get('detail'));
}

/** #743:建窗时就带上标题栏 theme(Windows 才给),第一帧就不是白条。null/undefined = 跟系统。 */
export function settingsWindowTheme(windows = isWindowsTauriShell()): ThemeMode | undefined {
  return windows ? nativeTitleBarTheme(themePreference(), themeMode()) ?? undefined : undefined;
}

/** #743:设置窗里调用 —— 主题切换时原生标题栏实时跟着变(Windows);系统读数改从主窗取。返回取消订阅。 */
export function followThemeInSettingsTitleBar(): () => void {
  if (!isWindowsTauriShell()) return () => {};
  let stop = () => {};
  let cancelled = false;
  void Promise.all([import('@tauri-apps/api/webviewWindow'), import('@tauri-apps/api/window')]).then(async ([{ getCurrentWebviewWindow }, { Window }]) => {
    if (cancelled) return;
    const off = await wireSettingsWindowTheme({
      current: getCurrentWebviewWindow(),
      // 系统读数只认主窗(没被钉住);设置窗自己的 theme()/matchMedia 是钉住后的值。
      byLabel: label => Window.getByLabel(label),
      feedSystem: setSystemColorScheme,
      read: () => ({ pref: themePreference(), mode: themeMode() }),
      subscribe: onThemePreferenceChange,
    });
    if (cancelled) off(); else stop = off;
  }).catch(() => {});
  return () => { cancelled = true; stop(); };
}

const tauri = () => !!(globalThis as { __TAURI_INTERNALS__?: unknown }).__TAURI_INTERNALS__;

/** Mac / Windows：设置单独开一个窗口。没有桌面壳时返回 false，调用方留在主窗口。 */
export async function openSettingsWindow(category?: string | null, detail?: SettingsDetailKey | null): Promise<boolean> {
  if (!tauri()) return false;
  const known = settingsCategoryFromQuery(category ?? null);
  if (known) rememberSettingsCategory(known);
  if (detail) requestSettingsDetail(detail);
  const { WebviewWindow } = await import('@tauri-apps/api/webviewWindow');
  const existing = await WebviewWindow.getByLabel(SETTINGS_WINDOW_LABEL);
  if (existing) {
    await existing.show();
    await existing.setFocus();
    const { emit } = await import('@tauri-apps/api/event');
    // #6803: 复用已有设置窗时触发一次会话核对，确保主窗口切换账号/重登/修正 networkId 后设置窗立即同步。
    await emit(SETTINGS_SESSION_EVENT, { source: 'main' });
    if (known) {
      await emit(SETTINGS_CATEGORY_EVENT, { category: known, ...(detail ? { detail } : {}) });
    }
    return true;
  }
  new WebviewWindow(SETTINGS_WINDOW_LABEL, {
    url: settingsWindowUrl(known, detail),
    title: '设置 · ANet',
    width: 960,
    height: 720,
    minWidth: 720,
    minHeight: 520,
    focus: true,
    theme: settingsWindowTheme(),
    // 2026-11-25 admin Windows 截图「这个也挺难看的」：Windows 关掉原生白条标题栏，
    // 改由透明自绘 WinTitleBar 接管（融入整窗渐变），并显式开 shadow + resizable
    // 保留 Win11 圆角/阴影与无边框缩放；macOS 保持 decorations=true + overlay 红黄绿灯。
    decorations: settingsWindowDecorations(tauriShellPlatform()),
    shadow: true,
    resizable: true,
    titleBarStyle: 'overlay',
    hiddenTitle: true,
    dragDropEnabled: false,
  });
  return true;
}

export async function closeSettingsWindow(): Promise<void> {
  if (!tauri()) return;
  const { getCurrentWebviewWindow } = await import('@tauri-apps/api/webviewWindow');
  await getCurrentWebviewWindow().close();
}

/** 主窗口或设置窗口改了账号/登录态/网络之后，通知另一侧窗口从磁盘重新读会话。 */
export async function notifySessionChanged(sourceLabel?: string): Promise<void> {
  if (!tauri()) return;
  const { emit } = await import('@tauri-apps/api/event');
  let source = sourceLabel;
  if (!source) {
    try {
      const { getCurrentWebviewWindow } = await import('@tauri-apps/api/webviewWindow');
      source = getCurrentWebviewWindow().label;
    } catch {
      source = requestedSettingsWindow() ? SETTINGS_WINDOW_LABEL : 'main';
    }
  }
  await emit(SETTINGS_SESSION_EVENT, { source });
}
