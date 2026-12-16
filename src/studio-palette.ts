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
  shellBg: '#10151E',
  topbarBg: '#161D29',
  progressBg: '#141B26',
  canvasBg: '#101620',
  panelBg: '#151C27',
  cardBg: '#1A2331',
  cardElevatedBg: '#222F43',
  cardHoverBg: '#28364A',
  inputBg: '#101721',
  dropdownBg: '#1D2736',
  groupGlassBg: 'rgba(24, 34, 48, 0.89)',
  hubCardBg: 'rgba(31, 40, 53, 0.98)',
  hubCellBg: '#151C27',
  floatingPillBg: 'rgba(21, 28, 39, 0.92)',
  calloutCardBg: 'rgba(27, 37, 52, 0.96)',

  // Subtle tactical micro-grid & borders
  gridLine: 'rgba(144, 185, 239, 0.044)',
  gridDot: 'rgba(144, 185, 239, 0.10)',
  border: '#293445',
  borderBright: '#39485F',
  borderSubtle: 'rgba(154, 179, 213, 0.14)',

  // Crisp high-contrast dark-mode typography
  text: '#E6EDF7',
  textBright: '#F2F6FD',
  textSecondary: '#AFBDCE',
  textMuted: '#95A5BB',

  // Semantic glowing accents
  cyan: '#90B9EF',
  cyanSoft: 'rgba(144, 185, 239, 0.105)',
  cyanBorder: 'rgba(144, 185, 239, 0.29)',

  blue: '#81A9EA',
  blueSoft: 'rgba(129, 169, 234, 0.105)',
  blueBorder: 'rgba(129, 169, 234, 0.29)',

  emerald: '#72C5A8',
  emeraldSoft: 'rgba(114, 197, 168, 0.105)',
  emeraldBorder: 'rgba(114, 197, 168, 0.29)',

  amber: '#E5B978',
  amberSoft: 'rgba(229, 185, 120, 0.105)',
  amberBorder: 'rgba(229, 185, 120, 0.29)',
  amberGlow: 'rgba(229, 185, 120, 0.24)',

  purple: '#B5A2DF',
  purpleSoft: 'rgba(181, 162, 223, 0.105)',
  purpleBorder: 'rgba(181, 162, 223, 0.29)',

  rose: '#F0959C',
  roseSoft: 'rgba(240, 149, 156, 0.105)',
  roseBorder: 'rgba(240, 149, 156, 0.29)',

  fault: '#95A5BB',
  faultSoft: 'rgba(149, 165, 187, 0.105)',
  faultBorder: 'rgba(149, 165, 187, 0.29)',

  // Progress tracks & 270° arc rings
  trackBg: '#2B384A',
  arcTrack: '#304259',
  arcPillBg: '#171F2C',
} as const;

// One neutral surface for every department. Hue is reserved for the marker,
// progress arc and selected outline so the labels stay legible side by side.
function accent(id: string, stroke: string, glow: string): StudioGroupAccent {
  return { id, stroke, bar: stroke, border: STUDIO_PALETTE.borderBright, glow, pillBg: glow };
}

export const STUDIO_GROUP_ACCENTS: readonly StudioGroupAccent[] = [
  accent('blue', STUDIO_PALETTE.blue, STUDIO_PALETTE.blueSoft),
  accent('cyan', STUDIO_PALETTE.cyan, STUDIO_PALETTE.cyanSoft),
  accent('emerald', STUDIO_PALETTE.emerald, STUDIO_PALETTE.emeraldSoft),
  accent('purple', STUDIO_PALETTE.purple, STUDIO_PALETTE.purpleSoft),
  accent('amber', STUDIO_PALETTE.amber, STUDIO_PALETTE.amberSoft),
  accent('indigo', '#9CA5D9', 'rgba(156, 165, 217, 0.1)'),
];

export function pickStudioGroupAccent(index: number): StudioGroupAccent {
  const safe = Math.abs(Math.floor(index)) % STUDIO_GROUP_ACCENTS.length;
  return STUDIO_GROUP_ACCENTS[safe];
}
