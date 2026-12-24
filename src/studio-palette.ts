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
    surface: '#0E1524',
    line: '#263755',
    secondary: '#ADBBD2',
    label: '#D7E3F6',
    accent: '#8EB9FF',
    activeBg: '#1B3158',
    activeBorder: '#578EF4',
    bar: '#769DF4',
    success: '#61DCB6',
    attention: '#FFB573',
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
  cyan: '#91BCFF',
  cyanStrong: '#629FFF',
  cyanSoft: 'rgba(72, 130, 253, 0.13)',
  cyanBorder: 'rgba(97, 152, 251, 0.38)',

  blue: '#A3C2DF',
  blueStrong: '#7DA6CC',
  blueSoft: 'rgba(125, 166, 204, 0.15)',
  blueBorder: 'rgba(163, 194, 223, 0.38)',

  emerald: '#64DEBD',
  emeraldStrong: '#3ACBA7',
  emeraldSoft: 'rgba(85, 183, 148, 0.12)',
  emeraldBorder: 'rgba(134, 205, 178, 0.36)',

  amber: '#FFB474',
  amberStrong: '#FA9C52',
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
export type StudioSky = { center: string; middle: string; edge: string; tint?: string };
export type StudioPalette = StudioSwatch<typeof STUDIO_PALETTE> & { readonly sky?: StudioSky };

export const STUDIO_DAY: StudioPalette = {
  mode: 'light',
  shellBg: '#F4F7FC',
  railBg: '#FFFFFF',
  railBorder: '#DDE4EF',
  topbarBg: '#FFFFFF',
  progressBg: '#F6F8FC',
  progressBgEnd: '#EFF3FA',
  canvasBg: '#F8FAFF',
  panelBg: '#F6F9FD',
  boardBg: '#F3F6FB',
  cardBg: '#FFFFFF',
  cardElevatedBg: '#F4F7FC',
  cardHoverBg: '#F0F5FF',
  inputBg: '#F2F5FA',
  insetBg: '#EDF2F9',
  dropdownBg: '#FFFFFF',
  groupGlassBg: 'rgba(255,255,255,0.94)',
  hubCardBg: 'rgba(255,255,255,0.97)',
  hubCellBg: '#F6F8FC',
  floatingPillBg: 'rgba(255,255,255,0.96)',
  calloutCardBg: 'rgba(255,255,255,0.98)',
  workspace: {
    surface: '#F6F8FC',
    line: '#DBE3EF',
    secondary: '#52647D',
    label: '#2C405E',
    accent: '#1D59C3',
    activeBg: '#E5EEFF',
    activeBorder: '#6996EF',
    bar: '#739DED',
    success: '#06735D',
    attention: '#994908',
  },
  gridLine: 'rgba(74, 102, 154, 0.06)',
  gridDot: 'rgba(71, 97, 95, 0.2)',
  border: '#DCE4EF',
  borderBright: '#B6C6DC',
  borderSubtle: '#E2E8F2',
  text: '#213451',
  textBright: '#11203C',
  textSecondary: '#4B607A',
  textMuted: '#5F7189',
  cyan: '#205CC8',
  cyanStrong: '#286CEA',
  cyanSoft: '#E8F0FF',
  cyanBorder: '#B6CDFD',
  blue: '#184BAC',
  blueStrong: '#316CDC',
  blueSoft: '#EAF1FE',
  blueBorder: '#ABC5FA',
  emerald: '#06715B',
  emeraldStrong: '#069878',
  emeraldSoft: '#DFF6EE',
  emeraldBorder: '#9DDBC6',
  amber: '#A0440D',
  amberStrong: '#E76A1D',
  amberSoft: '#FFF0E3',
  amberBorder: '#FACAA5',
  amberGlow: 'rgba(183, 104, 47, 0.12)',
  purple: '#65547A',
  purpleStrong: '#7B6594',
  purpleSoft: '#F0EDF4',
  purpleBorder: '#C6BCD3',
  rose: '#A03C3A',
  roseStrong: '#C24745',
  roseSoft: '#FBECE9',
  roseBorder: '#E9ADA7',
  fault: '#506683',
  faultSoft: '#EAF0F9',
  faultBorder: '#C9D5E6',
  trackBg: '#DFE8F6',
  arcTrack: '#E2EBF9',
  arcPillBg: '#FFFFFF',
  progressStripGradient: 'linear-gradient(90deg, #F6F8FC, #EFF3FA)',
  rainbowProgressGradient: 'linear-gradient(90deg, #215BC4, #5492F3)',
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
  const accents = palette.sky ? groupAccents(palette) : palette.mode === 'light' ? DAY_GROUP_ACCENTS : STUDIO_GROUP_ACCENTS;
  return accents[Math.abs(Math.floor(index)) % accents.length];
}
