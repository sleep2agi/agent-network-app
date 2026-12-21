// Studio uses one complete palette per appearance, including the desktop rail.

export interface StudioGroupAccent {
  id: string;
  stroke: string;
  border: string;
  glow: string;
  pillBg: string;
  bar: string;
}

export const STUDIO_PALETTE = {
  mode: 'dark',
  shellBg: '#080B12',
  railBg: '#0D111A',
  railBorder: 'rgba(148, 163, 184, 0.16)',
  topbarBg: '#0C1019',
  progressBg: '#0B101D',
  progressBgEnd: '#0E1526',
  canvasBg: '#080B12',
  panelBg: '#0A0E17',
  boardBg: '#0B101C',
  cardBg: '#111726',
  cardElevatedBg: '#162033',
  cardHoverBg: '#1B273F',
  inputBg: '#0A0F1A',
  insetBg: '#0A0F1A',
  dropdownBg: '#111726',
  groupGlassBg: 'rgba(15, 23, 42, 0.74)',
  hubCardBg: 'rgba(17, 23, 38, 0.94)',
  hubCellBg: '#0A0F1A',
  floatingPillBg: 'rgba(13, 18, 30, 0.92)',
  calloutCardBg: 'rgba(17, 23, 38, 0.95)',

  // The workspace surrounding the map shares one accent. Reserve other hues for status.
  workspace: {
    surface: '#0D121E',
    line: '#253044',
    secondary: '#A3B2C8',
    label: '#C8D4E6',
    accent: '#ADC9F4',
    activeBg: '#21314A',
    activeBorder: '#7898C3',
    bar: '#59779F',
    success: '#8CC7B1',
    attention: '#E6BB8A',
  },

  // Subtle tactical micro-grid & borders
  gridLine: 'rgba(56, 189, 248, 0.042)',
  gridDot: 'rgba(148, 163, 184, 0.16)',
  border: 'rgba(148, 163, 184, 0.16)',
  borderBright: 'rgba(148, 163, 184, 0.28)',
  borderSubtle: 'rgba(148, 163, 184, 0.12)',

  // Crisp high-contrast dark-mode typography
  text: '#E2E8F0',
  textBright: '#F8FAFC',
  textSecondary: '#94A3B8',
  textMuted: '#64748B',

  // Vibrant luminous tactical accents (aligned with spec1 / spec2)
  cyan: '#22D3EE',
  cyanStrong: '#06B6D4',
  cyanSoft: 'rgba(6, 182, 212, 0.14)',
  cyanBorder: 'rgba(34, 211, 238, 0.42)',

  blue: '#60A5FA',
  blueStrong: '#3B82F6',
  blueSoft: 'rgba(59, 130, 246, 0.16)',
  blueBorder: 'rgba(96, 165, 250, 0.40)',

  emerald: '#34D399',
  emeraldStrong: '#10B981',
  emeraldSoft: 'rgba(16, 185, 129, 0.12)',
  emeraldBorder: 'rgba(52, 211, 153, 0.38)',

  amber: '#FBBF24',
  amberStrong: '#F59E0B',
  amberSoft: 'rgba(245, 158, 11, 0.16)',
  amberBorder: 'rgba(251, 191, 36, 0.46)',
  amberGlow: 'rgba(245, 158, 11, 0.24)',

  purple: '#C084FC',
  purpleStrong: '#A855F7',
  purpleSoft: 'rgba(168, 85, 247, 0.15)',
  purpleBorder: 'rgba(192, 132, 252, 0.40)',

  rose: '#FB7185',
  roseStrong: '#F43F5E',
  roseSoft: 'rgba(244, 63, 94, 0.15)',
  roseBorder: 'rgba(251, 113, 133, 0.40)',

  fault: '#64748B',
  faultSoft: 'rgba(100, 116, 139, 0.16)',
  faultBorder: 'rgba(148, 163, 184, 0.26)',

  // Progress tracks, rainbow gradient & 270° arc rings
  trackBg: 'rgba(148, 163, 184, 0.14)',
  arcTrack: 'rgba(148, 163, 184, 0.18)',
  arcPillBg: '#0A0F1C',
  progressStripGradient: 'linear-gradient(90deg, #0B101D 0%, #0E1526 100%)',
  rainbowProgressGradient: 'linear-gradient(90deg, #739AC4 0%, #9BB4DF 44%, #A8B9DC 74%, #91BEBB 100%)',
} as const;

// Pale paper and marine ink. Keep the large surfaces neutral; reserve saturated
// colour for work, selection and handoff direction.
type StudioSwatch<T> = {
  readonly [K in keyof T]: K extends 'mode' ? 'light' | 'dark' : T[K] extends string ? string : StudioSwatch<T[K]>
};
export type StudioPalette = StudioSwatch<typeof STUDIO_PALETTE>;

export const STUDIO_DAY: StudioPalette = {
  mode: 'light',
  shellBg: '#F4F7FC',
  railBg: '#FFFFFF',
  railBorder: '#DCE4EF',
  topbarBg: '#FFFFFF',
  progressBg: '#F8FAFE',
  progressBgEnd: '#F2F7FC',
  canvasBg: '#F3F7FC',
  panelBg: '#F6F9FD',
  boardBg: '#F5F8FC',
  cardBg: '#FFFFFF',
  cardElevatedBg: '#F3F7FF',
  cardHoverBg: '#E9F1FC',
  inputBg: '#F5F8FD',
  insetBg: '#EDF3FB',
  dropdownBg: '#FFFFFF',
  groupGlassBg: 'rgba(255,255,255,0.88)',
  hubCardBg: 'rgba(255,255,255,0.97)',
  hubCellBg: '#F3F7FC',
  floatingPillBg: 'rgba(255,255,255,0.96)',
  calloutCardBg: 'rgba(255,255,255,0.98)',
  workspace: {
    surface: '#F3F6FB',
    line: '#D6E0ED',
    secondary: '#51657F',
    label: '#30445F',
    accent: '#2157B5',
    activeBg: '#E7F0FF',
    activeBorder: '#8DAFE3',
    bar: '#7B9BC8',
    success: '#087561',
    attention: '#935415',
  },
  gridLine: 'rgba(74,112,159,0.065)',
  gridDot: 'rgba(71,105,149,0.2)',
  border: '#D9E3EF',
  borderBright: '#BBCBE1',
  borderSubtle: '#DFE7F2',
  text: '#253A57',
  textBright: '#112840',
  textSecondary: '#4B617C',
  textMuted: '#576C84',
  cyan: '#086397',
  cyanStrong: '#0078B5',
  cyanSoft: '#E4F3FC',
  cyanBorder: '#8AC9E5',
  blue: '#245DC1',
  blueStrong: '#275FC7',
  blueSoft: '#E7F0FF',
  blueBorder: '#A3C2F2',
  emerald: '#047363',
  emeraldStrong: '#009E83',
  emeraldSoft: '#DDF7EF',
  emeraldBorder: '#8ADCC8',
  amber: '#96500D',
  amberStrong: '#C56A13',
  amberSoft: '#FFF3DB',
  amberBorder: '#EAC188',
  amberGlow: 'rgba(218,129,48,0.18)',
  purple: '#6648B7',
  purpleStrong: '#7954D0',
  purpleSoft: '#F2EDFF',
  purpleBorder: '#C7B7ED',
  rose: '#AF344E',
  roseStrong: '#CB385A',
  roseSoft: '#FFE9F0',
  roseBorder: '#F5A8BC',
  fault: '#546780',
  faultSoft: '#E9EFF6',
  faultBorder: '#BDCDDF',
  trackBg: '#DFE8F3',
  arcTrack: '#E2EAF6',
  arcPillBg: '#FFFFFF',
  progressStripGradient: 'linear-gradient(90deg,#FBFCFF,#F2F7FE)',
  rainbowProgressGradient: 'linear-gradient(90deg,#4F67D9,#3286D7 60%,#14A699)',
};

export function studioPalette(mode: 'light' | 'dark'): StudioPalette {
  return mode === 'light' ? STUDIO_DAY : STUDIO_PALETTE;
}

// Distinct dark-integrated circular avatar gradients (eliminates bright white cartoon patches).
export const STUDIO_DARK_AVATAR_THEMES = [
  { bg: '#0E2439', bgEnd: '#081424', ring: 'rgba(34, 211, 238, 0.35)', text: '#67E8F9' },
  { bg: '#132145', bgEnd: '#091126', ring: 'rgba(96, 165, 250, 0.35)', text: '#93C5FD' },
  { bg: '#0B2B23', bgEnd: '#071713', ring: 'rgba(52, 211, 153, 0.35)', text: '#6EE7B7' },
  { bg: '#2B1F0B', bgEnd: '#161006', ring: 'rgba(251, 191, 36, 0.38)', text: '#FDE68A' },
  { bg: '#22153B', bgEnd: '#110A21', ring: 'rgba(192, 132, 252, 0.35)', text: '#D8B4FE' },
  { bg: '#17253D', bgEnd: '#0C1424', ring: 'rgba(129, 140, 248, 0.35)', text: '#A5B4FC' },
] as const;

export function pickStudioAvatarTheme(seed: string, palette: StudioPalette) {
  let h = 0;
  for (let i = 0; i < seed.length; i++) h = (h * 31 + seed.charCodeAt(i)) >>> 0;
  if (palette.mode === 'light') {
    const color = pickStudioGroupAccent(h, palette);
    return { bg: color.pillBg, bgEnd: palette.cardBg, ring: color.border, text: color.stroke };
  }
  return STUDIO_DARK_AVATAR_THEMES[h % STUDIO_DARK_AVATAR_THEMES.length];
}

// Distinct luminous semantic accents per specialist group box.
function accent(id: string, stroke: string, border: string, glow: string): StudioGroupAccent {
  return { id, stroke, bar: stroke, border, glow, pillBg: glow };
}

function groupAccents(P: StudioPalette): readonly StudioGroupAccent[] {
  return [
    accent('cyan', P.cyan, P.cyanBorder, P.cyanSoft),
    accent('blue', P.blue, P.blueBorder, P.blueSoft),
    accent('emerald', P.emerald, P.emeraldBorder, P.emeraldSoft),
    accent('purple', P.purple, P.purpleBorder, P.purpleSoft),
    accent('amber', P.amber, P.amberBorder, P.amberSoft),
    P.mode === 'light' ? accent('indigo', '#4D51BC', '#B4B7F0', '#EDEEFF') : accent('indigo', '#818CF8', 'rgba(129, 140, 248, 0.38)', 'rgba(129, 140, 248, 0.14)'),
  ];
}
export const STUDIO_GROUP_ACCENTS = groupAccents(STUDIO_PALETTE);
const DAY_GROUP_ACCENTS = groupAccents(STUDIO_DAY);

export function pickStudioGroupAccent(index: number, palette: StudioPalette = STUDIO_PALETTE): StudioGroupAccent {
  const accents = palette.mode === 'light' ? DAY_GROUP_ACCENTS : STUDIO_GROUP_ACCENTS;
  return accents[Math.abs(Math.floor(index)) % accents.length];
}
