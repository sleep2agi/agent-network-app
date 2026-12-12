// 手机整窗背景（v6，2026-12-12）。
//
// 历史：v3 用预生成 PNG（assets/glow-full-*.png）铺整窗暖桃/淡紫蓝光斑。
// 2026-12-12 admin 判定「配色还是丑，脏色来自整窗暖桃洗色」→ **停用烘焙图**，
// 手机端也回到中性底色（colors.bg：#f6f7f9 / 深色 #111113），白卡片照旧。
// 组件保留（ChatInfoPanel 等仍引用），只是不再铺任何图片/渐变。
import type { ReactNode } from 'react';
import { View } from 'react-native';
import { colors, onThemeChange, themeMode } from './theme';
import { useEffect, useState } from 'react';

export default function MobileWindowGlow({ children }: { children: ReactNode }) {
  const [, setTick] = useState(0);
  useEffect(() => onThemeChange(() => setTick(t => t + 1)), []);
  return (
    <View style={{ flex: 1, backgroundColor: colors.bg }} testID="mobile-window-glow">
      {children}
    </View>
  );
}
