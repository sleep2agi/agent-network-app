import { useSyncExternalStore, type ReactNode } from 'react';
import { View } from 'react-native';
import { colors, onThemeChange, themeMode } from './theme';
import MobileWindowGlow from './MobileWindowGlow';
import { mobileGlowActive } from './glow-mode';

// v6（2026-12-12）：整窗暖桃渐变停用。这一层仍然存在（结构不变：拖动带/标题栏/内容共用同一父容器），
// 但只铺中性底色 colors.bg —— 浅色 #f6f7f9、深色 #111113，卡片仍是白/深灰实底。
// 自己订阅主题：这一层在 AppRoot（key={theme} 重挂的树）外面，主题一翻不会跟着重画。
export default function WindowGlowRoot({ children }: { children: ReactNode }) {
  const mode = useSyncExternalStore(onThemeChange, themeMode, themeMode);
  const native = mobileGlowActive();
  if (native) return <MobileWindowGlow>{children}</MobileWindowGlow>;
  void mode;
  return (
    <View style={[{ flex: 1, backgroundColor: colors.bg }]} testID="window-glow-root">
      {children}
    </View>
  );
}
