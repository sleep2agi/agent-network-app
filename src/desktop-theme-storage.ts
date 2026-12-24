const THEME_KEY = 'theme_mode_v1';

const storage = (): Storage | null => {
  if (!(globalThis as any).__TAURI_INTERNALS__ || typeof localStorage === 'undefined') return null;
  return localStorage;
};

export function saveDesktopThemeMode(mode: string): boolean {
  const desktop = storage();
  if (!desktop) return false;
  desktop.setItem(THEME_KEY, mode);
  return true;
}

// undefined means this is not a Tauri desktop window; null is a valid
// desktop result meaning that no preference has been saved yet.
export function loadDesktopThemeMode(): string | null | undefined {
  const desktop = storage();
  return desktop ? desktop.getItem(THEME_KEY) : undefined;
}

export function onDesktopThemeStorageChange(listener: (mode: string) => void): () => void {
  if (!storage() || typeof addEventListener === 'undefined') return () => {};
  const handleStorage = (event: StorageEvent) => {
    if (event.key === THEME_KEY && event.newValue) listener(event.newValue);
  };
  addEventListener('storage', handleStorage);
  return () => removeEventListener('storage', handleStorage);
}

// 字体大小 / 界面密度 (src/ui-scale.ts) — same per-device store and the same sync read as the theme,
// so a desktop window paints its first frame at the saved scale.
const UI_SCALE_KEY = 'ui_scale_v1';

export function saveDesktopUiScale(raw: string): boolean {
  const desktop = storage();
  if (!desktop) return false;
  desktop.setItem(UI_SCALE_KEY, raw);
  return true;
}

/** undefined = not a Tauri desktop window; null = nothing saved yet. */
export function loadDesktopUiScale(): string | null | undefined {
  const desktop = storage();
  return desktop ? desktop.getItem(UI_SCALE_KEY) : undefined;
}

/** Another window (detached chat, workspace) changed it. `null` = reset to defaults. */
export function onDesktopUiScaleStorageChange(listener: (raw: string | null) => void): () => void {
  if (!storage() || typeof addEventListener === 'undefined') return () => {};
  const handleStorage = (event: StorageEvent) => {
    if (event.key === UI_SCALE_KEY) listener(event.newValue);
  };
  addEventListener('storage', handleStorage);
  return () => removeEventListener('storage', handleStorage);
}

// #6142 — 外观主题风格（neutral / warm-glow / mist / sage / dusk）：与浅色/深色独立持久化，
// 桌面端首帧同步可读并支持多窗口 storage 事件实时联动。
const THEME_STYLE_KEY = 'theme_style_v1';

export function saveDesktopThemeStyle(style: string): boolean {
  const desktop = storage();
  if (!desktop) return false;
  desktop.setItem(THEME_STYLE_KEY, style);
  return true;
}

/** undefined = not a Tauri desktop window; null = nothing saved yet. */
export function loadDesktopThemeStyle(): string | null | undefined {
  const desktop = storage();
  return desktop ? desktop.getItem(THEME_STYLE_KEY) : undefined;
}

export function onDesktopThemeStyleStorageChange(listener: (style: string) => void): () => void {
  if (!storage() || typeof addEventListener === 'undefined') return () => {};
  const handleStorage = (event: StorageEvent) => {
    if (event.key === THEME_STYLE_KEY && event.newValue) listener(event.newValue);
  };
  addEventListener('storage', handleStorage);
  return () => removeEventListener('storage', handleStorage);
}

// #6746 — 主题白点 RGB（每通道 180–255 整数，默认 255,255,255）：
// 桌面端首帧同步可读并支持多窗口 storage 事件实时联动。
const THEME_WHITE_POINT_KEY = 'theme_white_point_v1';

export function saveDesktopThemeWhitePoint(raw: string): boolean {
  const desktop = storage();
  if (!desktop) return false;
  desktop.setItem(THEME_WHITE_POINT_KEY, raw);
  return true;
}

/** undefined = not a Tauri desktop window; null = nothing saved yet. */
export function loadDesktopThemeWhitePoint(): string | null | undefined {
  const desktop = storage();
  return desktop ? desktop.getItem(THEME_WHITE_POINT_KEY) : undefined;
}

export function onDesktopThemeWhitePointStorageChange(listener: (raw: string | null) => void): () => void {
  if (!storage() || typeof addEventListener === 'undefined') return () => {};
  const handleStorage = (event: StorageEvent) => {
    if (event.key === THEME_WHITE_POINT_KEY) listener(event.newValue);
  };
  addEventListener('storage', handleStorage);
  return () => removeEventListener('storage', handleStorage);
}
