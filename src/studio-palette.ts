// #6349 (parent #6289) — Locked Deep-Space Dark Tactical Palette for StudioScreen.
// 1:1 aligned with approved design specs (`spec1_mes_dropdown.html` / `spec2_anet_org.html`).
// Intentionally independent from the global App light/dark theme so the Studio
// command center & left 58px rail NEVER wash out into light/beige when App runs in light mode.
// Zero react-native imports; zero borderRadius literals (always use radius.* from ./theme).

export interface StudioGroupAccent {
  id: string;
  stroke: string;
  border: string;
  glow: string;
  pillBg: string;
  bar: string;
}

export const STUDIO_PALETTE = {
  // Exact spec deep-space canvas, locked rail, topbar, progress & 4-card glass HUD surfaces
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

// Distinct dark-integrated circular avatar gradients (eliminates bright white cartoon patches).
export const STUDIO_DARK_AVATAR_THEMES = [
  { bg: '#0E2439', bgEnd: '#081424', ring: 'rgba(34, 211, 238, 0.35)', text: '#67E8F9' },
  { bg: '#132145', bgEnd: '#091126', ring: 'rgba(96, 165, 250, 0.35)', text: '#93C5FD' },
  { bg: '#0B2B23', bgEnd: '#071713', ring: 'rgba(52, 211, 153, 0.35)', text: '#6EE7B7' },
  { bg: '#2B1F0B', bgEnd: '#161006', ring: 'rgba(251, 191, 36, 0.38)', text: '#FDE68A' },
  { bg: '#22153B', bgEnd: '#110A21', ring: 'rgba(192, 132, 252, 0.35)', text: '#D8B4FE' },
  { bg: '#17253D', bgEnd: '#0C1424', ring: 'rgba(129, 140, 248, 0.35)', text: '#A5B4FC' },
] as const;

export function pickStudioDarkAvatarTheme(seed: string) {
  let h = 0;
  for (let i = 0; i < seed.length; i++) h = (h * 31 + seed.charCodeAt(i)) >>> 0;
  return STUDIO_DARK_AVATAR_THEMES[h % STUDIO_DARK_AVATAR_THEMES.length];
}

// Distinct luminous semantic accents per specialist group box.
function accent(id: string, stroke: string, border: string, glow: string): StudioGroupAccent {
  return { id, stroke, bar: stroke, border, glow, pillBg: glow };
}

export const STUDIO_GROUP_ACCENTS: readonly StudioGroupAccent[] = [
  accent('cyan', STUDIO_PALETTE.cyan, STUDIO_PALETTE.cyanBorder, STUDIO_PALETTE.cyanSoft),
  accent('blue', STUDIO_PALETTE.blue, STUDIO_PALETTE.blueBorder, STUDIO_PALETTE.blueSoft),
  accent('emerald', STUDIO_PALETTE.emerald, STUDIO_PALETTE.emeraldBorder, STUDIO_PALETTE.emeraldSoft),
  accent('purple', STUDIO_PALETTE.purple, STUDIO_PALETTE.purpleBorder, STUDIO_PALETTE.purpleSoft),
  accent('amber', STUDIO_PALETTE.amber, STUDIO_PALETTE.amberBorder, STUDIO_PALETTE.amberSoft),
  accent('indigo', '#818CF8', 'rgba(129, 140, 248, 0.38)', 'rgba(129, 140, 248, 0.14)'),
];

export function pickStudioGroupAccent(index: number): StudioGroupAccent {
  const safe = Math.abs(Math.floor(index)) % STUDIO_GROUP_ACCENTS.length;
  return STUDIO_GROUP_ACCENTS[safe];
}
