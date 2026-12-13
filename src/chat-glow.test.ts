import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { chatCornerGlowGradient, GLOW_WARM } from './chat-glow-gradient';

// #6142 / #6177：
// - 新装默认 `warm-glow`（暖光氛围）铺柔和暖黄/暖桃窗体氛围渐变（浅/深色均过对比度）；
// - 显式选择 `neutral`（极简中性）永远不铺暖桃/任何整窗渐变，100% 保留 #f6f7f9 / #111113 纯净底色；
// - `mist` / `sage` / `dusk` 各自提供克制低饱和轻氛围层。

const defaultLight = chatCornerGlowGradient('light');
const defaultDark = chatCornerGlowGradient('dark');
assert.ok(defaultLight && defaultLight.includes('radial-gradient') && defaultLight.includes(GLOW_WARM.light), '默认（warm-glow）浅色铺暖光氛围渐变');
assert.ok(defaultDark && defaultDark.includes('radial-gradient') && defaultDark.includes(GLOW_WARM.dark), '默认（warm-glow）深色铺低透明暖光氛围渐变');
assert.equal(chatCornerGlowGradient('light', 'neutral'), null, '显式 neutral 浅色零渐变');
assert.equal(chatCornerGlowGradient('dark', 'neutral'), null, '显式 neutral 深色零渐变');

const warmLight = chatCornerGlowGradient('light', 'warm-glow');
const warmDark = chatCornerGlowGradient('dark', 'warm-glow');
assert.ok(warmLight && warmLight.includes('radial-gradient') && warmLight.includes(GLOW_WARM.light), 'warm-glow 浅色恢复暖光氛围渐变');
assert.ok(warmDark && warmDark.includes('radial-gradient') && warmDark.includes(GLOW_WARM.dark), 'warm-glow 深色恢复低透明暖光氛围渐变');

for (const style of ['mist', 'sage', 'dusk'] as const) {
  for (const mode of ['light', 'dark'] as const) {
    const g = chatCornerGlowGradient(mode, style);
    assert.ok(g && g.includes('radial-gradient') && !g.includes(GLOW_WARM.light) && !g.includes(GLOW_WARM.dark),
      `${style} (${mode}) 使用自身低饱和冷/森/暮色轻氛围，不混入暖桃色`);
  }
}

// 主题默认底色与强调色保持不变：浅色 #f6f7f9 / 白卡片 / 强调 #375ada
const themeSrc = readFileSync(new URL('./theme.ts', import.meta.url), 'utf8');
assert.ok(themeSrc.includes("bg: '#f6f7f9'"), '默认浅色底仍是 #f6f7f9');
assert.ok(themeSrc.includes("card: '#ffffff'"), '默认浅色卡片仍是白色');
assert.ok(themeSrc.includes('#375ada'), '默认强调色仍是 #375ada');

// 根容器保持同一结构：neutral 走纯底色，非 neutral 才走 chatCornerGlow
const rootSrc = readFileSync(new URL('./window-glow-root.tsx', import.meta.url), 'utf8');
assert.ok(rootSrc.includes('testID="window-glow-root"'), '根容器保留 testID');
assert.ok(rootSrc.includes("if (style === 'neutral')"), 'neutral 短路不铺渐变');
assert.ok(rootSrc.includes('backgroundColor: colors.bg'), 'neutral 铺纯中性底色');

// 手机端：仅 warm-glow 按需渲染烘焙图且带 Android resizeMethod 下采样；neutral 零图片
const mobileSrc = readFileSync(new URL('./MobileWindowGlow.tsx', import.meta.url), 'utf8');
assert.ok(mobileSrc.includes("if (snap.style === 'warm-glow')"), '手机端仅 warm-glow 才挂烘焙光斑图');
assert.ok(mobileSrc.includes("Platform.OS === 'android' ? 'resize' : undefined"), '手机端 warm-glow 图片带 Android 下采样');

console.log('chat-glow: all assertions passed');
