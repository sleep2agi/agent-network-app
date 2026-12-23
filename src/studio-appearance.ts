import { createContext, useContext, useMemo, useState, useSyncExternalStore } from 'react';
import { themeMode, type ThemeMode } from './theme';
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

export function useStudioAppearance() {
  const [mode, setMode] = useState<ThemeMode>(themeMode);
  return { palette: studioPalette(mode), toggle: () => setMode(m => m === 'dark' ? 'light' : 'dark') };
}

export function useStudioPalette() {
  return useContext(StudioAppearance) ?? studioPalette(themeMode());
}

export function useStudioStyles<T>(create: (palette: StudioPalette) => T) {
  const palette = useStudioPalette();
  return useMemo(() => create(palette), [palette, create]);
}
