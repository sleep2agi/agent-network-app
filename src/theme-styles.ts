/**
 * #6142 / #6177 — 客户端多外观主题风格预设（独立于浅色 / 深色 / 跟随系统亮度模式）。
 *
 * - `warm-glow`（新装默认，#6177）：柔和暖黄/暖桃窗体氛围发光与温润纸感底色（浅/深色均过 WCAG AA/AAA 对比度）；
 * - `neutral`：100% 保留 `#6127` 验收后的中性浅底 `#f6f7f9` / 白卡片 / 强调色 `#375ada`，零背景渐变；
 * - `mist`（冷雾蓝）/ `sage`（松烟绿）/ `dusk`（石墨紫）：3 套低饱和苹果风高级质感主题，
 *   全由语义 token 与可选极轻氛围层驱动，不恢复实底蓝气泡、不降正文对比度。
 */
export const THEME_STYLE_IDS = ['neutral', 'warm-glow', 'mist', 'sage', 'dusk'] as const;
export type ThemeStyleId = (typeof THEME_STYLE_IDS)[number];

export const DEFAULT_THEME_STYLE: ThemeStyleId = 'warm-glow';

export const isThemeStyleId = (v: unknown): v is ThemeStyleId =>
  typeof v === 'string' && (THEME_STYLE_IDS as readonly string[]).includes(v);

export const parseStoredThemeStyle = (raw: unknown): ThemeStyleId =>
  isThemeStyleId(raw) ? raw : DEFAULT_THEME_STYLE;

export interface ThemeStyleSwatch {
  bg: string;
  card: string;
  accent: string;
  /** Optional corner glow tint shown on the swatch preview tile. */
  glow: string | null;
}

export interface ThemeStylePreset {
  id: ThemeStyleId;
  nameKey: string;
  descKey: string;
  hasWindowGlow: boolean;
  swatch: {
    light: ThemeStyleSwatch;
    dark: ThemeStyleSwatch;
  };
}

export interface ThemePaletteOverride {
  bg: string;
  card: string;
  border: string;
  inputBg: string;
  text: string;
  textSecondary: string;
  textMuted: string;
  listBg: string;
  rowHover: string;
  rowActive: string;
  subtleFill: string;
  railBg: string;
  railHover: string;
  groupedBg: string;
  groupedRow: string;
  groupedRowPressed: string;
  floatingBg: string;
  floatingBorder: string;
  accent: string;
  onAccent: string;
  tonalBg: string;
  railActiveBg: string;
  bubbleMine: string;
  onBubbleMine: string;
  linkOnBubbleMine: string;
  solidBrand: string;
  onSolid: string;
  voiceBubble: string;
  onVoiceBubble: string;
  voiceGlow: string;
}

export const THEME_STYLE_OVERRIDES: Readonly<
  Record<Exclude<ThemeStyleId, 'neutral'>, { light: ThemePaletteOverride; dark: ThemePaletteOverride }>
> = {
  'warm-glow': {
    light: {
      bg: '#faf6f0',
      card: '#ffffff',
      border: '#e8dfd3',
      inputBg: '#f4ede3',
      text: '#1f1a15',
      textSecondary: '#5b5248',
      textMuted: '#655b50',
      listBg: '#fdfaf6',
      rowHover: '#f5efe6',
      rowActive: '#ede5d9',
      subtleFill: '#f3ece2',
      railBg: '#f3ece2',
      railHover: '#e9dfd1',
      groupedBg: '#f1ebe2',
      groupedRow: '#ffffff',
      groupedRowPressed: '#ebe3d7',
      floatingBg: '#ffffff',
      floatingBorder: 'transparent',
      accent: '#9a5510',
      onAccent: '#ffffff',
      tonalBg: '#f7ecdd',
      railActiveBg: '#f2e3ce',
      bubbleMine: '#efe9df',
      onBubbleMine: '#1f1a15',
      linkOnBubbleMine: '#85480b',
      solidBrand: '#9a5510',
      onSolid: '#ffffff',
      voiceBubble: '#9a5510',
      onVoiceBubble: '#ffffff',
      voiceGlow: '#9a5510',
    },
    dark: {
      bg: '#141210',
      card: '#1c1916',
      border: '#2d2722',
      inputBg: '#181512',
      text: '#f1ece6',
      textSecondary: '#b0a79c',
      textMuted: '#998f84',
      listBg: '#141210',
      rowHover: '#221e1a',
      rowActive: '#2a2520',
      subtleFill: '#221e1a',
      railBg: '#100e0c',
      railHover: '#1d1915',
      groupedBg: '#141210',
      groupedRow: '#1e1a17',
      groupedRowPressed: '#29241f',
      floatingBg: '#211d19',
      floatingBorder: '#352f29',
      accent: '#f0b36a',
      onAccent: '#14110d',
      tonalBg: '#2e2214',
      railActiveBg: '#291f13',
      bubbleMine: '#2c2722',
      onBubbleMine: '#f1ece6',
      linkOnBubbleMine: '#f5c589',
      solidBrand: '#a35c12',
      onSolid: '#ffffff',
      voiceBubble: '#a35c12',
      onVoiceBubble: '#ffffff',
      voiceGlow: '#a35c12',
    },
  },
  mist: {
    light: {
      bg: '#f3f6fa',
      card: '#ffffff',
      border: '#e1e7f0',
      inputBg: '#edf1f7',
      text: '#18202c',
      textSecondary: '#505d6e',
      textMuted: '#586577',
      listBg: '#f7f9fc',
      rowHover: '#ebf0f6',
      rowActive: '#e1e8f2',
      subtleFill: '#ebf0f6',
      railBg: '#e8eef5',
      railHover: '#dde5ef',
      groupedBg: '#e8eef5',
      groupedRow: '#ffffff',
      groupedRowPressed: '#e2e9f2',
      floatingBg: '#ffffff',
      floatingBorder: 'transparent',
      accent: '#23599c',
      onAccent: '#ffffff',
      tonalBg: '#e6effa',
      railActiveBg: '#dde9f8',
      bubbleMine: '#e5ebf4',
      onBubbleMine: '#18202c',
      linkOnBubbleMine: '#1d4c87',
      solidBrand: '#23599c',
      onSolid: '#ffffff',
      voiceBubble: '#23599c',
      onVoiceBubble: '#ffffff',
      voiceGlow: '#23599c',
    },
    dark: {
      bg: '#0f1318',
      card: '#161c23',
      border: '#242d38',
      inputBg: '#13181f',
      text: '#e9eff7',
      textSecondary: '#9aa8ba',
      textMuted: '#8695a8',
      listBg: '#0f1318',
      rowHover: '#1a212a',
      rowActive: '#212a35',
      subtleFill: '#1c232d',
      railBg: '#0b0f14',
      railHover: '#171e27',
      groupedBg: '#0f1318',
      groupedRow: '#171d25',
      groupedRowPressed: '#212a35',
      floatingBg: '#1b222b',
      floatingBorder: '#2d3745',
      accent: '#76b1f8',
      onAccent: '#091019',
      tonalBg: '#17273c',
      railActiveBg: '#152438',
      bubbleMine: '#252e3a',
      onBubbleMine: '#e9eff7',
      linkOnBubbleMine: '#96c4fb',
      solidBrand: '#2b66ad',
      onSolid: '#ffffff',
      voiceBubble: '#2b66ad',
      onVoiceBubble: '#ffffff',
      voiceGlow: '#2b66ad',
    },
  },
  sage: {
    light: {
      bg: '#f4f7f5',
      card: '#ffffff',
      border: '#e0e7e2',
      inputBg: '#edf2ee',
      text: '#18221d',
      textSecondary: '#4f5e56',
      textMuted: '#57665e',
      listBg: '#f8faf8',
      rowHover: '#ebf1ed',
      rowActive: '#e1eae4',
      subtleFill: '#ebf0ec',
      railBg: '#e9efe9',
      railHover: '#dee7e0',
      groupedBg: '#e9efe9',
      groupedRow: '#ffffff',
      groupedRowPressed: '#e1eae4',
      floatingBg: '#ffffff',
      floatingBorder: 'transparent',
      accent: '#236b52',
      onAccent: '#ffffff',
      tonalBg: '#e6f3ee',
      railActiveBg: '#dceee7',
      bubbleMine: '#e5ede8',
      onBubbleMine: '#18221d',
      linkOnBubbleMine: '#1b5742',
      solidBrand: '#236b52',
      onSolid: '#ffffff',
      voiceBubble: '#236b52',
      onVoiceBubble: '#ffffff',
      voiceGlow: '#236b52',
    },
    dark: {
      bg: '#101412',
      card: '#161c19',
      border: '#242e29',
      inputBg: '#131916',
      text: '#eaf2ee',
      textSecondary: '#9baba2',
      textMuted: '#87978e',
      listBg: '#101412',
      rowHover: '#1a221e',
      rowActive: '#212b26',
      subtleFill: '#1c2420',
      railBg: '#0c100e',
      railHover: '#171f1b',
      groupedBg: '#101412',
      groupedRow: '#171e1a',
      groupedRowPressed: '#212b26',
      floatingBg: '#1b221e',
      floatingBorder: '#2c3731',
      accent: '#6dc9a6',
      onAccent: '#09140f',
      tonalBg: '#152b22',
      railActiveBg: '#13271f',
      bubbleMine: '#242e29',
      onBubbleMine: '#eaf2ee',
      linkOnBubbleMine: '#8cd8bb',
      solidBrand: '#267559',
      onSolid: '#ffffff',
      voiceBubble: '#267559',
      onVoiceBubble: '#ffffff',
      voiceGlow: '#267559',
    },
  },
  dusk: {
    light: {
      bg: '#f6f5f9',
      card: '#ffffff',
      border: '#e5e2ee',
      inputBg: '#f0eef5',
      text: '#1e1b29',
      textSecondary: '#59546b',
      textMuted: '#615c73',
      listBg: '#faf9fc',
      rowHover: '#efedf5',
      rowActive: '#e6e3f0',
      subtleFill: '#eeecf4',
      railBg: '#eceaf3',
      railHover: '#e1deec',
      groupedBg: '#eceaf3',
      groupedRow: '#ffffff',
      groupedRowPressed: '#e5e2f0',
      floatingBg: '#ffffff',
      floatingBorder: 'transparent',
      accent: '#5b46b5',
      onAccent: '#ffffff',
      tonalBg: '#eeebfa',
      railActiveBg: '#e6e1f8',
      bubbleMine: '#eae7f2',
      onBubbleMine: '#1e1b29',
      linkOnBubbleMine: '#4c38a3',
      solidBrand: '#5b46b5',
      onSolid: '#ffffff',
      voiceBubble: '#5b46b5',
      onVoiceBubble: '#ffffff',
      voiceGlow: '#5b46b5',
    },
    dark: {
      bg: '#121116',
      card: '#191820',
      border: '#282634',
      inputBg: '#16151c',
      text: '#eeecf6',
      textSecondary: '#a4a0b5',
      textMuted: '#8f8ba1',
      listBg: '#121116',
      rowHover: '#1e1c26',
      rowActive: '#262330',
      subtleFill: '#201e29',
      railBg: '#0e0d12',
      railHover: '#1b1923',
      groupedBg: '#121116',
      groupedRow: '#1a1921',
      groupedRowPressed: '#262330',
      floatingBg: '#1e1d26',
      floatingBorder: '#312f3f',
      accent: '#a995ff',
      onAccent: '#100d1c',
      tonalBg: '#231e3c',
      railActiveBg: '#1f1b36',
      bubbleMine: '#2a2736',
      onBubbleMine: '#eeecf6',
      linkOnBubbleMine: '#bfb0ff',
      solidBrand: '#634dc2',
      onSolid: '#ffffff',
      voiceBubble: '#634dc2',
      onVoiceBubble: '#ffffff',
      voiceGlow: '#634dc2',
    },
  },
};

export const THEME_STYLES: readonly ThemeStylePreset[] = [
  {
    id: 'neutral',
    nameKey: 'themeStyle.neutral.name',
    descKey: 'themeStyle.neutral.desc',
    hasWindowGlow: false,
    swatch: {
      light: { bg: '#f6f7f9', card: '#ffffff', accent: '#375ada', glow: null },
      dark: { bg: '#111113', card: '#18181b', accent: '#7c93ff', glow: null },
    },
  },
  {
    id: 'warm-glow',
    nameKey: 'themeStyle.warm-glow.name',
    descKey: 'themeStyle.warm-glow.desc',
    hasWindowGlow: true,
    swatch: {
      light: { bg: '#faf6f0', card: '#ffffff', accent: '#9a5510', glow: '#f8dab8' },
      dark: { bg: '#141210', card: '#1c1916', accent: '#f0b36a', glow: '#ffbe82' },
    },
  },
  {
    id: 'mist',
    nameKey: 'themeStyle.mist.name',
    descKey: 'themeStyle.mist.desc',
    hasWindowGlow: true,
    swatch: {
      light: { bg: '#f3f6fa', card: '#ffffff', accent: '#23599c', glow: '#d0e0f6' },
      dark: { bg: '#0f1318', card: '#161c23', accent: '#76b1f8', glow: '#82aff0' },
    },
  },
  {
    id: 'sage',
    nameKey: 'themeStyle.sage.name',
    descKey: 'themeStyle.sage.desc',
    hasWindowGlow: true,
    swatch: {
      light: { bg: '#f4f7f5', card: '#ffffff', accent: '#236b52', glow: '#cce4d6' },
      dark: { bg: '#101412', card: '#161c19', accent: '#6dc9a6', glow: '#78be9b' },
    },
  },
  {
    id: 'dusk',
    nameKey: 'themeStyle.dusk.name',
    descKey: 'themeStyle.dusk.desc',
    hasWindowGlow: true,
    swatch: {
      light: { bg: '#f6f5f9', card: '#ffffff', accent: '#5b46b5', glow: '#ded6f4' },
      dark: { bg: '#121116', card: '#191820', accent: '#a995ff', glow: '#a894e8' },
    },
  },
];
