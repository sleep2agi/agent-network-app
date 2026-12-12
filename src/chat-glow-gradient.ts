// #6142 — 整窗氛围渐变按主题风格开关（纯函数，零 react-native 依赖）：
// - 默认 `neutral`（极简中性）永远返回 `null`，保持 `#6127` 验收后的零背景洗色（浅色 #f6f7f9 / 深色 #111113）；
// - `warm-glow`（暖光氛围）将原柔和暖黄/暖桃窗体氛围光晕作为正式可选主题回归，兼顾浅色与深色对比度；
// - `mist`（冷雾蓝）/ `sage`（松烟绿）/ `dusk`（石墨紫）各自提供极轻低饱和角落光晕，绝不降正文对比度。
import { DEFAULT_THEME_STYLE, type ThemeStyleId } from './theme-styles';

export type GlowMode = 'light' | 'dark';

export const GLOW_WARM = { light: '248, 218, 184', dark: '255, 190, 130' } as const;

const STYLE_GLOW_SPEC: Readonly<
  Record<
    Exclude<ThemeStyleId, 'neutral'>,
    {
      light: { rgb: string; alpha: readonly [number, number]; extent: string };
      dark: { rgb: string; alpha: readonly [number, number]; extent: string };
    }
  >
> = {
  'warm-glow': {
    light: { rgb: GLOW_WARM.light, alpha: [0.52, 0.2], extent: '75% 80%' },
    dark: { rgb: GLOW_WARM.dark, alpha: [0.09, 0.03], extent: '60% 65%' },
  },
  mist: {
    light: { rgb: '208, 224, 246', alpha: [0.36, 0.13], extent: '70% 75%' },
    dark: { rgb: '130, 175, 240', alpha: [0.07, 0.02], extent: '58% 62%' },
  },
  sage: {
    light: { rgb: '204, 228, 214', alpha: [0.32, 0.11], extent: '70% 75%' },
    dark: { rgb: '120, 190, 155', alpha: [0.06, 0.02], extent: '58% 62%' },
  },
  dusk: {
    light: { rgb: '222, 214, 244', alpha: [0.34, 0.12], extent: '70% 75%' },
    dark: { rgb: '168, 148, 232', alpha: [0.07, 0.02], extent: '58% 62%' },
  },
};

const wash = (rgb: string, a0: number, a1: number, at: string, extent: string): string =>
  `radial-gradient(ellipse ${extent} at ${at}, rgba(${rgb}, ${a0}) 0%, rgba(${rgb}, ${a1}) 40%, rgba(${rgb}, 0) 72%)`;

/** 默认 `neutral` 返回 `null`（零渐变）；其他带氛围层主题返回双角极轻径向渐变。 */
export function chatCornerGlowGradient(
  mode: GlowMode,
  style: ThemeStyleId = DEFAULT_THEME_STYLE,
): string | null {
  if (style === 'neutral') return null;
  const spec = STYLE_GLOW_SPEC[style]?.[mode];
  if (!spec) return null;
  return [
    wash(spec.rgb, spec.alpha[0], spec.alpha[1], '8% 10%', spec.extent),
    wash(spec.rgb, spec.alpha[0], spec.alpha[1], '94% 92%', spec.extent),
  ].join(', ');
}
