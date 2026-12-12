import type { ViewStyle } from 'react-native';
import type { ThemeMode } from './theme';
import { chatCornerGlowGradient } from './chat-glow-gradient';

// v6（2026-12-12）：整窗暖桃渐变已移除。这里只返回纯底色，
// 让「浅色 #f6f7f9 + 白卡片」直接透出来，不再被一层暖洗色盖住。
export function chatCornerGlow(ground: string, _mode: ThemeMode): ViewStyle {
  const gradient = chatCornerGlowGradient(_mode);
  const base: ViewStyle = { backgroundColor: ground };
  if (!gradient) return base;
  return base;
}
