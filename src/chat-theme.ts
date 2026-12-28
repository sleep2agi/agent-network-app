import { createContext, useContext, useMemo } from 'react';
import { colors, resolvePalette, themeMode, themeStyle, themeVisualKey, type ThemeMode } from './theme';

export type ChatTheme = { colors: typeof colors; mode: ThemeMode };
export const ChatThemeContext = createContext<ChatTheme | null>(null);

// Only the Studio drawer gets a private palette. In particular, never swap the
// mutable app tokens, even temporarily: other windows can render concurrently.
export function chatTheme(studioMode?: ThemeMode): ChatTheme {
  if (!studioMode) return { colors, mode: themeMode() };
  const palette = resolvePalette(studioMode, themeStyle());
  return { mode: studioMode, colors: { ...palette, textMuted: palette.textSecondary } };
}

export function useStudioChatTheme(mode: ThemeMode) {
  const visual = themeVisualKey();
  return useMemo(() => chatTheme(mode), [mode, visual]);
}

export function useChatTheme() {
  return useContext(ChatThemeContext) ?? chatTheme();
}

// FlatList rows share one sheet per palette. Outside the drawer keep using
// the existing module sheet (rebuilt on density/font and app theme changes).
export function chatStyles<T>(create: (theme: ChatTheme) => T) {
  const cache = new WeakMap<ChatTheme, T>();
  return function useChatStyles(fallback: T) {
    const theme = useContext(ChatThemeContext);
    if (!theme) return fallback;
    if (!cache.has(theme)) cache.set(theme, create(theme));
    return cache.get(theme)!;
  };
}
