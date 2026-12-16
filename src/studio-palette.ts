// #6349 (parent #6289) — Locked Deep-Space Dark Tactical Palette for StudioScreen.
// Intentionally independent from the global App light/dark theme so the Studio
// command center NEVER washes out into white/beige when the App runs in light mode.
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
  // Deep-space navy-black canvas & layered command panels
  shellBg: '#070B14',
  topbarBg: '#0B1221',
  progressBg: '#09101D',
  canvasBg: '#070C17',
  panelBg: '#0B1324',
  cardBg: '#101A2E',
  cardElevatedBg: '#14213B',
  cardHoverBg: '#1A2B4C',
  inputBg: '#09101F',
  dropdownBg: '#0D1628',
  groupGlassBg: 'rgba(13, 23, 42, 0.78)',
  hubCardBg: 'rgba(18, 24, 39, 0.94)',
  hubCellBg: '#0B1324',
  floatingPillBg: 'rgba(11, 19, 36, 0.92)',
  calloutCardBg: 'rgba(13, 21, 38, 0.94)',

  // Subtle tactical micro-grid & borders
  gridLine: 'rgba(56, 189, 248, 0.085)',
  gridDot: 'rgba(56, 189, 248, 0.16)',
  border: '#1B2A47',
  borderBright: '#2B426D',
  borderSubtle: 'rgba(51, 76, 122, 0.55)',

  // Crisp high-contrast dark-mode typography
  text: '#F1F5F9',
  textBright: '#FFFFFF',
  textSecondary: '#94A3B8',
  textMuted: '#64748B',

  // Semantic glowing accents
  cyan: '#38BDF8',
  cyanSoft: 'rgba(56, 189, 248, 0.15)',
  cyanBorder: 'rgba(56, 189, 248, 0.45)',

  blue: '#3B82F6',
  blueSoft: 'rgba(59, 130, 246, 0.16)',
  blueBorder: 'rgba(59, 130, 246, 0.48)',

  emerald: '#10B981',
  emeraldSoft: 'rgba(16, 185, 129, 0.15)',
  emeraldBorder: 'rgba(16, 185, 129, 0.48)',

  amber: '#F59E0B',
  amberSoft: 'rgba(245, 158, 11, 0.15)',
  amberBorder: 'rgba(245, 158, 11, 0.56)',
  amberGlow: 'rgba(245, 158, 11, 0.24)',

  purple: '#A855F7',
  purpleSoft: 'rgba(168, 85, 247, 0.16)',
  purpleBorder: 'rgba(168, 85, 247, 0.48)',

  rose: '#F43F5E',
  roseSoft: 'rgba(244, 63, 94, 0.15)',
  roseBorder: 'rgba(244, 63, 94, 0.48)',

  fault: '#64748B',
  faultSoft: 'rgba(100, 116, 139, 0.18)',
  faultBorder: 'rgba(100, 116, 139, 0.42)',

  // Progress tracks & 270° arc rings
  trackBg: '#162238',
  arcTrack: '#1E2E4A',
  arcPillBg: '#091122',
} as const;

export const STUDIO_GROUP_ACCENTS: readonly StudioGroupAccent[] = [
  {
    id: 'blue',
    stroke: '#3B82F6',
    border: 'rgba(59, 130, 246, 0.48)',
    glow: 'rgba(59, 130, 246, 0.16)',
    pillBg: 'rgba(59, 130, 246, 0.14)',
    bar: '#38BDF8',
  },
  {
    id: 'cyan',
    stroke: '#06B6D4',
    border: 'rgba(6, 182, 212, 0.48)',
    glow: 'rgba(6, 182, 212, 0.15)',
    pillBg: 'rgba(6, 182, 212, 0.14)',
    bar: '#22D3EE',
  },
  {
    id: 'emerald',
    stroke: '#10B981',
    border: 'rgba(16, 185, 129, 0.46)',
    glow: 'rgba(16, 185, 129, 0.15)',
    pillBg: 'rgba(16, 185, 129, 0.14)',
    bar: '#34D399',
  },
  {
    id: 'purple',
    stroke: '#A855F7',
    border: 'rgba(168, 85, 247, 0.48)',
    glow: 'rgba(168, 85, 247, 0.16)',
    pillBg: 'rgba(168, 85, 247, 0.14)',
    bar: '#C084FC',
  },
  {
    id: 'amber',
    stroke: '#F59E0B',
    border: 'rgba(245, 158, 11, 0.46)',
    glow: 'rgba(245, 158, 11, 0.15)',
    pillBg: 'rgba(245, 158, 11, 0.14)',
    bar: '#FBBF24',
  },
  {
    id: 'indigo',
    stroke: '#6366F1',
    border: 'rgba(99, 102, 241, 0.48)',
    glow: 'rgba(99, 102, 241, 0.16)',
    pillBg: 'rgba(99, 102, 241, 0.14)',
    bar: '#818CF8',
  },
];

export function pickStudioGroupAccent(index: number): StudioGroupAccent {
  const safe = Math.abs(Math.floor(index)) % STUDIO_GROUP_ACCENTS.length;
  return STUDIO_GROUP_ACCENTS[safe];
}
