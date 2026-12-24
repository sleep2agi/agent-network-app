import { createContext, useContext, useEffect, useMemo, useSyncExternalStore } from 'react';
import { onThemeChange, themeMode, themeStyle, themeVisualKey, themeWhitePoint } from './theme';
import { parseStudioChoice, resolveStudioPalette, type StudioChoice } from './studio-client-theme';
import { currentWindowLabel } from './window-shell';
import { studioPalette, type StudioPalette } from './studio-palette';

// The app remounts the workspace when the user's appearance changes. A presenter
// can switch just this screen without resetting the camera or changing Settings.
export const StudioAppearance = createContext<StudioPalette | null>(null);

// The title bar sits outside the Studio provider. Keep the override local to
// this webview and only while the desktop Studio page owns the workspace.
let activeChrome: StudioPalette | null = null;
const chromeListeners = new Set<() => void>();

export function setActiveStudioChromePalette(palette: StudioPalette | null) {
  if (palette) {
    const label = currentWindowLabel();
    const query = new URLSearchParams(globalThis.location?.search);
    if ((label && label !== 'main' && !label.startsWith('workspace-'))
      || query.get('settings') === '1' || query.has('chat')) return;
  }
  if (activeChrome === palette) return;
  activeChrome = palette;
  for (const notify of chromeListeners) notify();
}

export const getActiveStudioChromePalette = () => activeChrome;

export function onActiveStudioChromeChange(notify: () => void) {
  chromeListeners.add(notify);
  return () => { chromeListeners.delete(notify); };
}

export function useActiveStudioChromePalette() {
  return useSyncExternalStore(onActiveStudioChromeChange, getActiveStudioChromePalette, getActiveStudioChromePalette);
}

// The desktop shell and the map share a device preference. Read it once,
// and never let a delayed native read replace a newer choice.
let choice: StudioChoice = 'follow';
let loaded = false;
let changed = false;
let writes = Promise.resolve();
const listeners = new Set<() => void>();
function subscribe(fn: () => void) {
  listeners.add(fn);
  return () => { listeners.delete(fn); };
}
function applyChoice(next: StudioChoice) {
  if (choice === next) return;
  choice = next;
  for (const notify of listeners) notify();
}
export function chooseStudioTheme(next: StudioChoice) {
  changed = true;
  applyChoice(next);
  writes = writes.then(async () => (await import('./storage')).saveStudioChoice(next))
    .catch(() => { /* Storage unavailable. Keep this session's choice. */ });
}
export function useStudioChoice() {
  return useSyncExternalStore(subscribe, () => choice, () => 'follow' as const);
}

export function useStudioAppearance() {
  const selected = useStudioChoice();
  const visualKey = useSyncExternalStore(onThemeChange, themeVisualKey, themeVisualKey);
  useEffect(() => {
    if (loaded) return;
    loaded = true;
    void import('./storage').then(api => api.loadStudioChoice()).then(raw => {
      if (!changed) applyChoice(parseStudioChoice(raw));
    }).catch(() => {});
  }, []);
  const palette = useMemo(
    () => resolveStudioPalette(selected, themeMode(), themeStyle(), themeWhitePoint()),
    [selected, visualKey],
  );
  return { palette, toggle: () => chooseStudioTheme(palette.mode === 'dark' ? 'light' : 'dark') };
}

export function useStudioPalette() {
  return useContext(StudioAppearance) ?? studioPalette(themeMode());
}

export function useStudioStyles<T>(create: (palette: StudioPalette) => T) {
  const palette = useStudioPalette();
  return useMemo(() => create(palette), [palette, create]);
}
