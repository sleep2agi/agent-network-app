import { useLayoutEffect, useRef, useSyncExternalStore, type ReactNode } from 'react';
import { View } from 'react-native';
import { colors, onThemeChange, themeMode, themeStyle, themeVisualKey } from './theme';
import { chatCornerGlow } from './chat-glow';
import MobileWindowGlow from './MobileWindowGlow';
import { mobileGlowActive } from './glow-mode';
import { useActiveStudioChromePalette } from './studio-appearance';
import { applyWindowBackground } from './window-background';

// #6142 — 整窗最外层容器（拖动带/标题栏/内容共享父容器）：
// - 默认 `neutral` 只铺纯底色 `colors.bg`（零背景渐变）；
// - 当用户在「设置 → 外观」选择 `warm-glow` / `mist` / `sage` / `dusk` 时，叠加对应轻氛围层。
// 自己订阅 themeVisualKey：这一层在 AppRoot（key 重挂的树）外面，主题或风格切换即时重画。
export default function WindowGlowRoot({ children }: { children: ReactNode }) {
  const visualKey = useSyncExternalStore(onThemeChange, themeVisualKey, themeVisualKey);
  const native = mobileGlowActive();
  const studio = useActiveStudioChromePalette();
  const wasStudio = useRef(false);
  useLayoutEffect(() => {
    // AppRoot already handles initial/global theme changes.
    if (!native && (studio || wasStudio.current)) void applyWindowBackground(themeMode());
    wasStudio.current = !!studio;
  }, [native, studio]);
  if (native) return <MobileWindowGlow>{children}</MobileWindowGlow>;
  void visualKey;
  const style = studio ? 'neutral' : themeStyle();
  if (style === 'neutral') {
    return (
      <View
        style={[{ flex: 1, backgroundColor: colors.bg }, studio && { backgroundColor: studio.shellBg }]}
        testID="window-glow-root"
      >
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
