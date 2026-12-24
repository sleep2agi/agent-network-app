import { resolvePalette, themeWhitePoint, type ThemeMode, type ThemeStyleId, type WhitePointRgb } from './theme';
import { studioPalette, type StudioPalette } from './studio-palette';

export const STUDIO_CHOICES = ['follow', 'light', 'dark', 'classic'] as const;
export type StudioChoice = typeof STUDIO_CHOICES[number];
export const parseStudioChoice = (value: unknown): StudioChoice =>
  STUDIO_CHOICES.find(choice => choice === value) ?? 'follow';

// A room override is local to the presenter. Never mutate the app palette.
// Keep the complete original blue map (including its renderer) available.
export function resolveStudioPalette(
  choice: StudioChoice,
  appMode: ThemeMode,
  style: ThemeStyleId,
  whitePoint: WhitePointRgb = themeWhitePoint(),
): StudioPalette {
  if (choice === 'classic') return studioPalette('dark');
  const mode = choice === 'follow' ? appMode : choice;
  const p = studioPalette(mode);
  const c = resolvePalette(mode, style, whitePoint);
  const sky = mode === 'dark'
    ? { center: c.floatingBg, middle: c.bg, edge: c.railBg, tint: c.accent }
    : { center: c.card, middle: c.bg, edge: c.bg };
  return {
    ...p, sky,
    shellBg: c.bg, railBg: c.railBg, railBorder: c.border, topbarBg: c.bg,
    progressBg: c.bg, progressBgEnd: c.card, canvasBg: c.bg, panelBg: c.bg, boardBg: c.bg,
    cardBg: c.card, cardElevatedBg: c.floatingBg, cardHoverBg: c.rowHover,
    inputBg: c.inputBg, insetBg: c.subtleFill, dropdownBg: c.floatingBg,
    groupGlassBg: c.card + 'E8', hubCardBg: c.card + 'F7', hubCellBg: c.inputBg,
    floatingPillBg: c.floatingBg + 'F5', calloutCardBg: c.floatingBg + 'FA',
    border: c.border, borderBright: mode === 'light' ? c.border : c.floatingBorder, borderSubtle: c.border,
    text: c.text, textBright: c.text, textSecondary: c.textSecondary, textMuted: c.textMuted,
    cyan: c.accent, cyanStrong: c.accent, cyanSoft: c.tonalBg, cyanBorder: c.accent + '47',
    blue: c.accent, blueStrong: c.accent, blueSoft: c.tonalBg, blueBorder: c.accent + '47',
    workspace: {
      ...p.workspace, surface: c.card, line: c.border, secondary: c.textSecondary,
      label: c.text, accent: c.accent, activeBg: c.tonalBg, activeBorder: c.accent, bar: c.accent,
    },
    trackBg: c.border, arcTrack: c.border, arcPillBg: c.card,
    progressStripGradient: 'linear-gradient(90deg, ' + c.bg + ', ' + c.card + ')',
    rainbowProgressGradient: 'linear-gradient(90deg, ' + c.accent + ', ' + c.accent + 'CC)',
  };
}
