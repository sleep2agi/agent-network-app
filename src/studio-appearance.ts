import { createContext, useContext, useMemo, useState } from 'react';
import { themeMode, type ThemeMode } from './theme';
import { studioPalette, type StudioPalette } from './studio-palette';

// The app remounts the workspace when the user's appearance changes. A presenter
// can switch just this screen without resetting the camera or changing Settings.
export const StudioAppearance = createContext<StudioPalette | null>(null);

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
