/**
 * #6745 / #6746 — 主题白点 RGB 校验、序列化与配色计算引擎。
 *
 * - 标准默认白点为 `{ r: 255, g: 255, b: 255 }`：命中默认值时 `applyWhitePointToPalette`
 *   原样返回原调色板（零数值偏移、零快照回归）。
 * - 安全白点范围为每通道整数 `[180, 255]`：覆盖暖纸护眼、自然原彩、冷昼光等全场景白点微调，
 *   并在浅色/深色 5 套主题下结合最小色相保持对比度守卫，确保正文与语义色满足 WCAG AA（≥ 4.5:1）。
 */
export interface WhitePointRgb {
  r: number;
  g: number;
  b: number;
}

export type WhitePointChannel = 'r' | 'g' | 'b';

export type WhitePointChannelError =
  | 'empty'
  | 'not_integer'
  | 'out_of_rgb_range'
  | 'below_min';

export type WhitePointChannelResult =
  | { ok: true; value: number }
  | { ok: false; error: WhitePointChannelError };

export type WhitePointValidationResult =
  | { ok: true; value: WhitePointRgb; errors: Partial<Record<WhitePointChannel, WhitePointChannelError>> }
  | { ok: false; value: null; errors: Partial<Record<WhitePointChannel, WhitePointChannelError>> };

export const WHITE_POINT_MIN = 180;
export const WHITE_POINT_MAX = 255;

export const DEFAULT_WHITE_POINT: Readonly<WhitePointRgb> = Object.freeze({
  r: WHITE_POINT_MAX,
  g: WHITE_POINT_MAX,
  b: WHITE_POINT_MAX,
});

const HEX6_RE = /^#([0-9a-f]{6})$/i;
const INT_RE = /^[+-]?\d+$/;
const DARK_SURFACE_TINT_WEIGHT = 0.08;
const AA_CONTRAST_TARGET = 4.55;

const LIGHT_SURFACE_KEYS = [
  'bg', 'card', 'border', 'inputBg', 'listBg', 'rowHover', 'rowActive',
  'subtleFill', 'railBg', 'railHover', 'groupedBg', 'groupedRow',
  'groupedRowPressed', 'floatingBg', 'tonalBg', 'railActiveBg',
  'bubbleMine', 'voiceArc', 'voiceArcDim',
] as const;

const DARK_FOREGROUND_KEYS = [
  'text', 'onBubbleMine', 'railTooltipText', 'voiceArcText',
] as const;

const DARK_SURFACE_KEYS = [
  'bg', 'card', 'border', 'inputBg', 'listBg', 'rowHover', 'rowActive',
  'subtleFill', 'railBg', 'railHover', 'groupedBg', 'groupedRow',
  'groupedRowPressed', 'floatingBg', 'floatingBorder',
] as const;

const clampByte = (n: number): number => Math.max(0, Math.min(255, Math.round(n)));

const isValidChannelNumber = (v: unknown): v is number =>
  typeof v === 'number' && Number.isInteger(v) && v >= WHITE_POINT_MIN && v <= WHITE_POINT_MAX;

export const isValidWhitePoint = (v: unknown): v is WhitePointRgb =>
  typeof v === 'object'
  && v !== null
  && isValidChannelNumber((v as Record<string, unknown>).r)
  && isValidChannelNumber((v as Record<string, unknown>).g)
  && isValidChannelNumber((v as Record<string, unknown>).b);

export const isDefaultWhitePoint = (wp: WhitePointRgb): boolean =>
  wp.r === DEFAULT_WHITE_POINT.r
  && wp.g === DEFAULT_WHITE_POINT.g
  && wp.b === DEFAULT_WHITE_POINT.b;

export const equalWhitePoints = (a: WhitePointRgb, b: WhitePointRgb): boolean =>
  a.r === b.r && a.g === b.g && a.b === b.b;

export function validateWhitePointChannel(raw: string): WhitePointChannelResult {
  const trimmed = typeof raw === 'string' ? raw.trim() : '';
  if (trimmed === '') return { ok: false, error: 'empty' };
  if (!INT_RE.test(trimmed)) return { ok: false, error: 'not_integer' };
  const value = Number(trimmed);
  if (!Number.isSafeInteger(value) || value < 0 || value > WHITE_POINT_MAX) {
    return { ok: false, error: 'out_of_rgb_range' };
  }
  if (value < WHITE_POINT_MIN) {
    return { ok: false, error: 'below_min' };
  }
  return { ok: true, value };
}

export function validateWhitePointInputs(
  rRaw: string,
  gRaw: string,
  bRaw: string,
): WhitePointValidationResult {
  const r = validateWhitePointChannel(rRaw);
  const g = validateWhitePointChannel(gRaw);
  const b = validateWhitePointChannel(bRaw);
  const errors: Partial<Record<WhitePointChannel, WhitePointChannelError>> = {};
  if (!r.ok) errors.r = r.error;
  if (!g.ok) errors.g = g.error;
  if (!b.ok) errors.b = b.error;
  if (!r.ok || !g.ok || !b.ok) {
    return { ok: false, value: null, errors };
  }
  return { ok: true, value: { r: r.value, g: g.value, b: b.value }, errors: {} };
}

export function serializeWhitePoint(wp: WhitePointRgb): string {
  const safe = isValidWhitePoint(wp) ? wp : DEFAULT_WHITE_POINT;
  return `${safe.r},${safe.g},${safe.b}`;
}

export function parseStoredWhitePoint(raw: unknown): WhitePointRgb {
  if (raw == null || raw === '') return { ...DEFAULT_WHITE_POINT };
  if (typeof raw === 'object') {
    return isValidWhitePoint(raw)
      ? { r: raw.r, g: raw.g, b: raw.b }
      : { ...DEFAULT_WHITE_POINT };
  }
  if (typeof raw !== 'string') return { ...DEFAULT_WHITE_POINT };
  const trimmed = raw.trim();
  if (!trimmed) return { ...DEFAULT_WHITE_POINT };
  if (trimmed.startsWith('{')) {
    try {
      const parsed: unknown = JSON.parse(trimmed);
      if (isValidWhitePoint(parsed)) {
        return { r: parsed.r, g: parsed.g, b: parsed.b };
      }
    } catch {
      return { ...DEFAULT_WHITE_POINT };
    }
    return { ...DEFAULT_WHITE_POINT };
  }
  const parts = trimmed.split(',');
  if (parts.length !== 3) return { ...DEFAULT_WHITE_POINT };
  const validated = validateWhitePointInputs(parts[0], parts[1], parts[2]);
  return validated.ok ? validated.value : { ...DEFAULT_WHITE_POINT };
}

export function whitePointToHex(wp: WhitePointRgb): string {
  const safe = isValidWhitePoint(wp) ? wp : DEFAULT_WHITE_POINT;
  return `#${[safe.r, safe.g, safe.b].map(c => clampByte(c).toString(16).padStart(2, '0')).join('')}`;
}

const parseHex6 = (hex: string): [number, number, number] | null => {
  const m = HEX6_RE.exec(hex);
  if (!m) return null;
  const n = Number.parseInt(m[1], 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
};

const rgbToHex = (r: number, g: number, b: number): string =>
  `#${[r, g, b].map(c => clampByte(c).toString(16).padStart(2, '0')).join('')}`;

const relativeLuminance = (hex: string): number => {
  const rgb = parseHex6(hex);
  if (!rgb) return 0;
  const [r, g, b] = rgb.map(ch => {
    const s = ch / 255;
    return s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};

const scaleHexByWhitePoint = (hex: string, wp: WhitePointRgb): string => {
  const rgb = parseHex6(hex);
  if (!rgb) return hex;
  return rgbToHex(
    (rgb[0] * wp.r) / WHITE_POINT_MAX,
    (rgb[1] * wp.g) / WHITE_POINT_MAX,
    (rgb[2] * wp.b) / WHITE_POINT_MAX,
  );
};

const tintDarkSurfaceByWhitePoint = (hex: string, wp: WhitePointRgb): string => {
  const rgb = parseHex6(hex);
  if (!rgb) return hex;
  return rgbToHex(
    rgb[0] + (wp.r - WHITE_POINT_MAX) * DARK_SURFACE_TINT_WEIGHT,
    rgb[1] + (wp.g - WHITE_POINT_MAX) * DARK_SURFACE_TINT_WEIGHT,
    rgb[2] + (wp.b - WHITE_POINT_MAX) * DARK_SURFACE_TINT_WEIGHT,
  );
};

/**
 * 浅色白点变暗时，沿原色相方向（等比缩放 RGB 向纯黑靠拢）仅在对比度不足时最小幅度加深前景，
 * 确保正文与语义色在 `[180..255]^3` 任意合法白点下仍满足 WCAG AA（≥ 4.5:1）。
 */
const darkenForLightContrast = (
  fgHex: string,
  bgHexes: ReadonlyArray<string | undefined>,
  minRatio: number = AA_CONTRAST_TARGET,
): string => {
  const rgb = parseHex6(fgHex);
  if (!rgb) return fgHex;
  const bgLums = bgHexes
    .filter((h): h is string => typeof h === 'string' && HEX6_RE.test(h))
    .map(relativeLuminance);
  if (bgLums.length === 0) return fgHex;
  const minBgLum = Math.min(...bgLums);
  const ratioOf = (hex: string) => (minBgLum + 0.05) / (relativeLuminance(hex) + 0.05);
  if (ratioOf(fgHex) >= minRatio) return fgHex;

  let lo = 0;
  let hi = 1;
  let best = '#000000';
  for (let i = 0; i < 16; i++) {
    const mid = (lo + hi) / 2;
    const candidate = rgbToHex(rgb[0] * mid, rgb[1] * mid, rgb[2] * mid);
    if (ratioOf(candidate) >= minRatio) {
      best = candidate;
      lo = mid;
    } else {
      hi = mid;
    }
  }
  return best;
};

export function applyWhitePointToPalette<T extends Record<string, string>>(
  palette: T,
  mode: 'light' | 'dark',
  wp: WhitePointRgb,
): T {
  if (!isValidWhitePoint(wp) || isDefaultWhitePoint(wp)) return palette;
  const out: Record<string, string> = { ...palette };

  if (mode === 'light') {
    for (const key of LIGHT_SURFACE_KEYS) {
      if (typeof out[key] === 'string') {
        out[key] = scaleHexByWhitePoint(out[key], wp);
      }
    }
    const textSurfaces = [out.bg, out.card, out.listBg, out.rowHover, out.rowActive];
    if (typeof out.text === 'string') {
      out.text = darkenForLightContrast(out.text, [...textSurfaces, out.floatingBg]);
    }
    if (typeof out.textSecondary === 'string') {
      out.textSecondary = darkenForLightContrast(out.textSecondary, textSurfaces);
    }
    if (typeof out.textMuted === 'string') {
      out.textMuted = darkenForLightContrast(out.textMuted, textSurfaces);
    }
    if (typeof out.onBubbleMine === 'string') {
      out.onBubbleMine = darkenForLightContrast(out.onBubbleMine, [out.bubbleMine]);
    }
    if (typeof out.voiceArcText === 'string') {
      out.voiceArcText = darkenForLightContrast(out.voiceArcText, [out.voiceArc, out.voiceArcDim]);
    }
    if (typeof out.accent === 'string') {
      out.accent = darkenForLightContrast(out.accent, [out.bg, out.card, out.tonalBg, out.railActiveBg]);
    }
    if (typeof out.linkOnBubbleMine === 'string') {
      out.linkOnBubbleMine = darkenForLightContrast(out.linkOnBubbleMine, [out.bubbleMine]);
    }
    for (const semanticKey of ['running', 'failed', 'broadcast', 'blocked'] as const) {
      if (typeof out[semanticKey] === 'string') {
        out[semanticKey] = darkenForLightContrast(out[semanticKey], [out.bg, out.card]);
      }
    }
    return out as T;
  }

  for (const key of DARK_FOREGROUND_KEYS) {
    if (typeof out[key] === 'string') {
      out[key] = scaleHexByWhitePoint(out[key], wp);
    }
  }
  for (const key of DARK_SURFACE_KEYS) {
    if (typeof out[key] === 'string') {
      out[key] = tintDarkSurfaceByWhitePoint(out[key], wp);
    }
  }
  return out as T;
}
