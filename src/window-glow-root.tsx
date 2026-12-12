import { useSyncExternalStore, type ReactNode } from 'react';
import { View } from 'react-native';
import { colors, onThemeChange, themeMode, themeStyle, themeVisualKey } from './theme';
import { chatCornerGlow } from './chat-glow';
import MobileWindowGlow from './MobileWindowGlow';
import { mobileGlowActive } from './glow-mode';

// #6142 — 整窗最外层容器（拖动带/标题栏/内容共享父容器）：
// - 默认 `neutral` 只铺纯底色 `colors.bg`（零背景渐变）；
// - 当用户在「设置 → 外观」选择 `warm-glow` / `mist` / `sage` / `dusk` 时，叠加对应轻氛围层。
// 自己订阅 themeVisualKey：这一层在 AppRoot（key 重挂的树）外面，主题或风格切换即时重画。
export default function WindowGlowRoot({ children }: { children: ReactNode }) {
  const visualKey = useSyncExternalStore(onThemeChange, themeVisualKey, themeVisualKey);
  const native = mobileGlowActive();
  if (native) return <MobileWindowGlow>{children}</MobileWindowGlow>;
  void visualKey;
  const style = themeStyle();
  if (style === 'neutral') {
    return (
      <View style={[{ flex: 1, backgroundColor: colors.bg }]} testID="window-glow-root">
        {children}
      </View>
    );
  }
  const glow = chatCornerGlow(colors.bg, themeMode(), style);
  return (
    <View style={[{ flex: 1 }, glow]} testID="window-glow-root">
      {children}
    </View>
  );
}
