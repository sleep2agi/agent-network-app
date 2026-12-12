// #6142 — 手机整窗背景与可选主题氛围层：
// - 默认 `neutral` 只铺纯底色 `colors.bg`（零烘焙图、零渐变、零额外内存）；
// - `warm-glow` 仅在用户主动选择暖光氛围主题时按需加载柔和暖光烘焙图（Android 启用 resizeMethod="resize" 下采样）；
// - `mist` / `sage` / `dusk` 使用纯样式轻氛围层（零位图内存开销）。
import { useEffect, useState, type ReactNode } from 'react';
import { Image, Platform, StyleSheet, View, useWindowDimensions } from 'react-native';
import { Asset } from 'expo-asset';
import { colors, onThemeChange, themeMode, themeStyle, type ThemeMode, type ThemeStyleId } from './theme';
import { chatCornerGlow } from './chat-glow';
import { mobileGlowLayout } from './mobile-glow';

const resolveAssetUri = (mod: number): string => {
  try {
    const a = Asset.fromModule(mod);
    return a.localUri ?? a.uri;
  } catch {
    return '';
  }
};

let warmGlowUris: Record<ThemeMode, string> | null = null;
const getWarmGlowUri = (mode: ThemeMode): string => {
  if (!warmGlowUris) {
    warmGlowUris = {
      light: resolveAssetUri(require('../assets/glow-full-light.png')),
      dark: resolveAssetUri(require('../assets/glow-full-dark.png')),
    };
  }
  return warmGlowUris[mode];
};

export default function MobileWindowGlow({ children }: { children: ReactNode }) {
  const win = useWindowDimensions();
  const [snap, setSnap] = useState<{ mode: ThemeMode; style: ThemeStyleId }>(() => ({
    mode: themeMode(),
    style: themeStyle(),
  }));
  useEffect(() => onThemeChange(() => setSnap({ mode: themeMode(), style: themeStyle() })), []);

  if (snap.style === 'warm-glow') {
    const layout = mobileGlowLayout(win.width, win.height, snap.mode);
    const uri = getWarmGlowUri(snap.mode);
    return (
      <View style={{ flex: 1, backgroundColor: colors.bg }} testID="mobile-window-glow">
        {uri ? (
          <View pointerEvents="none" style={StyleSheet.absoluteFill}>
            <Image
              source={{ uri }}
              resizeMode="stretch"
              resizeMethod={Platform.OS === 'android' ? 'resize' : undefined}
              style={[styles.layer, layout]}
              testID="mobile-glow-layer"
            />
          </View>
        ) : null}
        <View style={{ flex: 1 }}>{children}</View>
      </View>
    );
  }

  if (snap.style !== 'neutral') {
    const glow = chatCornerGlow(colors.bg, snap.mode, snap.style);
    return (
      <View style={[{ flex: 1 }, glow]} testID="mobile-window-glow">
        {children}
      </View>
    );
  }

  return (
    <View style={{ flex: 1, backgroundColor: colors.bg }} testID="mobile-window-glow">
      {children}
    </View>
  );
}

const styles = StyleSheet.create({
  layer: { position: 'absolute' },
});
