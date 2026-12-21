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
  progressBg: '#0D121C',
  progressBgEnd: '#101722',
  canvasBg: '#080B12',
  panelBg: '#0D111A',
  boardBg: '#0D111A',
  cardBg: '#111726',
  cardElevatedBg: '#1A2230',
  cardHoverBg: '#232D3B',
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
    surface: '#0F141F',
    line: '#28303B',
    secondary: '#ADB8C5',
    label: '#DBE0E4',
    accent: '#ADC7D8',
    activeBg: '#223342',
    activeBorder: '#7493A7',
    bar: '#698696',
    success: '#89C8AE',
    attention: '#E9B181',
  },

  // Subtle tactical micro-grid & borders
  gridLine: 'rgba(193, 207, 218, 0.04)',
  gridDot: 'rgba(148, 163, 184, 0.16)',
  border: 'rgba(148, 163, 184, 0.16)',
  borderBright: 'rgba(148, 163, 184, 0.28)',
  borderSubtle: 'rgba(148, 163, 184, 0.12)',

  // Crisp high-contrast dark-mode typography
  text: '#E3E7EC',
  textBright: '#F6F6F3',
  textSecondary: '#ADB6C0',
  textMuted: '#919CA9',

  // Keep status and handoff colours distinct against the slate surface.
  cyan: '#9DC5D5',
  cyanStrong: '#74ACC1',
  cyanSoft: 'rgba(116, 172, 193, 0.13)',
  cyanBorder: 'rgba(157, 197, 213, 0.38)',

  blue: '#A3C2DF',
  blueStrong: '#7DA6CC',
  blueSoft: 'rgba(125, 166, 204, 0.15)',
  blueBorder: 'rgba(163, 194, 223, 0.38)',

  emerald: '#86CDB2',
  emeraldStrong: '#55B794',
  emeraldSoft: 'rgba(85, 183, 148, 0.12)',
  emeraldBorder: 'rgba(134, 205, 178, 0.36)',

  amber: '#F2BB86',
  amberStrong: '#DA985D',
  amberSoft: 'rgba(218, 152, 93, 0.14)',
  amberBorder: 'rgba(242, 187, 134, 0.38)',
  amberGlow: 'rgba(218, 152, 93, 0.16)',

  purple: '#C6BAD8',
  purpleStrong: '#AB97C6',
  purpleSoft: 'rgba(171, 151, 198, 0.13)',
  purpleBorder: 'rgba(198, 186, 216, 0.36)',

  rose: '#F19593',
  roseStrong: '#DF726F',
  roseSoft: 'rgba(223, 114, 111, 0.13)',
  roseBorder: 'rgba(241, 149, 147, 0.38)',

  fault: '#64748B',
  faultSoft: 'rgba(100, 116, 139, 0.16)',
  faultBorder: 'rgba(148, 163, 184, 0.26)',

  // Progress tracks and 270° arc rings
  trackBg: 'rgba(148, 163, 184, 0.14)',
  arcTrack: 'rgba(148, 163, 184, 0.18)',
  arcPillBg: '#0A0F1C',
  progressStripGradient: 'linear-gradient(90deg, #0D121C, #101722)',
  rainbowProgressGradient: 'linear-gradient(90deg, #7397AB, #99B9C8)',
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
  railBorder: '#DDDFDC',
  topbarBg: '#FFFFFF',
  progressBg: '#FAFAF8',
  progressBgEnd: '#F7F8F6',
  canvasBg: '#F8F9F7',
  panelBg: '#F3F4F1',
  boardBg: '#F4F5F2',
  cardBg: '#FFFFFF',
  cardElevatedBg: '#F4F6F5',
  cardHoverBg: '#EAEFEB',
  inputBg: '#F5F6F4',
  insetBg: '#EEF0ED',
  dropdownBg: '#FFFFFF',
  groupGlassBg: 'rgba(255,255,255,0.88)',
  hubCardBg: 'rgba(255,255,255,0.97)',
  hubCellBg: '#F5F7F5',
  floatingPillBg: 'rgba(255,255,255,0.96)',
  calloutCardBg: 'rgba(255,255,255,0.98)',
  workspace: {
    surface: '#F3F4F1',
    line: '#DBDFDC',
    secondary: '#576560',
    label: '#34413F',
    accent: '#345C71',
    activeBg: '#E6EEF0',
    activeBorder: '#97ACB5',
    bar: '#829CA5',
    success: '#26684F',
    attention: '#915029',
  },
  gridLine: 'rgba(74, 94, 93, 0.06)',
  gridDot: 'rgba(71, 97, 95, 0.2)',
  border: '#DCE1DD',
  borderBright: '#BDC8C4',
  borderSubtle: '#E3E7E3',
  text: '#2D3B3C',
  textBright: '#192426',
  textSecondary: '#50605F',
  textMuted: '#5C6A6B',
  cyan: '#305F71',
  cyanStrong: '#3D7488',
  cyanSoft: '#E6EFF1',
  cyanBorder: '#A1BFC8',
  blue: '#365E7C',
  blueStrong: '#426D91',
  blueSoft: '#E8EFF4',
  blueBorder: '#ADC2D4',
  emerald: '#24684E',
  emeraldStrong: '#2D8560',
  emeraldSoft: '#E2F1E8',
  emeraldBorder: '#9DC9AF',
  amber: '#955022',
  amberStrong: '#B7682F',
  amberSoft: '#FAEFE2',
  amberBorder: '#DFBB97',
  amberGlow: 'rgba(183, 104, 47, 0.12)',
  purple: '#65547A',
  purpleStrong: '#7B6594',
  purpleSoft: '#F0EDF4',
  purpleBorder: '#C6BCD3',
  rose: '#A03C3A',
  roseStrong: '#C24745',
  roseSoft: '#FBECE9',
  roseBorder: '#E9ADA7',
  fault: '#566461',
  faultSoft: '#EAEDEA',
  faultBorder: '#BFCAC6',
  trackBg: '#DEE5E1',
  arcTrack: '#E1E7E3',
  arcPillBg: '#FFFFFF',
  progressStripGradient: 'linear-gradient(90deg, #FAFAF8, #F7F8F6)',
  rainbowProgressGradient: 'linear-gradient(90deg, #426576, #648A96)',
};

export function studioPalette(mode: 'light' | 'dark'): StudioPalette {
  return mode === 'light' ? STUDIO_DAY : STUDIO_PALETTE;
}

// Additional specialist group colours.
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
    P.mode === 'light' ? accent('indigo', '#525B75', '#B6BCCD', '#ECEEF3') : accent('indigo', '#A0ADC6', 'rgba(160, 173, 198, 0.38)', 'rgba(160, 173, 198, 0.14)'),
  ];
}
export const STUDIO_GROUP_ACCENTS = groupAccents(STUDIO_PALETTE);
const DAY_GROUP_ACCENTS = groupAccents(STUDIO_DAY);

export function pickStudioGroupAccent(index: number, palette: StudioPalette = STUDIO_PALETTE): StudioGroupAccent {
  const accents = palette.mode === 'light' ? DAY_GROUP_ACCENTS : STUDIO_GROUP_ACCENTS;
  return accents[Math.abs(Math.floor(index)) % accents.length];
}
