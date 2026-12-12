import { Platform, type ViewStyle } from 'react-native';
import { themeStyle, type ThemeMode, type ThemeStyleId } from './theme';
import { chatCornerGlowGradient } from './chat-glow-gradient';

// #6142 — 按主题风格决定是否铺整窗轻氛围渐变：
// - 默认 `neutral` 永远只返回纯底色 `{ backgroundColor: ground }`（零洗色）；
// - `warm-glow` / `mist` / `sage` / `dusk` 在 Web/Tauri 用 CSS `backgroundImage`，原生新架构用 `experimental_backgroundImage`。
export function chatCornerGlow(
  ground: string,
  mode: ThemeMode,
  style: ThemeStyleId = themeStyle(),
): ViewStyle {
  const gradient = chatCornerGlowGradient(mode, style);
  const base: ViewStyle = { backgroundColor: ground };
  if (!gradient) return base;
  return Platform.OS === 'web'
    ? ({ ...base, backgroundImage: gradient } as ViewStyle)
    : ({ ...base, experimental_backgroundImage: gradient } as ViewStyle);
}
