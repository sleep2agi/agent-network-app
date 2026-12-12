import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { chatCornerGlowGradient } from './chat-glow-gradient';

// 2026-12-12（v6）：admin 判定「配色还是丑」——脏色来自整窗暖桃洗色，不是中性灰 token。
// 这一版把整窗渐变整体移除：浅色回到 #f6f7f9 底 + 白卡片，强调色只留 #375ada。
// 因此本测试的重点从「渐变长什么样」变成「**任何暖色/渐变都不许回来**」。

assert.equal(chatCornerGlowGradient('light'), null, '浅色不再铺整窗渐变');
assert.equal(chatCornerGlowGradient('dark'), null, '深色同样不铺');

const gradientSrc = readFileSync(new URL('./chat-glow-gradient.ts', import.meta.url), 'utf8');
for (const banned of ['248, 218, 184', '255, 190, 130', 'radial-gradient']) {
  assert.ok(!gradientSrc.includes(banned), `不允许再出现暖桃洗色/渐变：${banned}`);
}

// chat-glow.ts 只返回底色，不写 backgroundImage
const glowSrc = readFileSync(new URL('./chat-glow.ts', import.meta.url), 'utf8');
assert.ok(!glowSrc.includes('backgroundImage'), 'chat-glow 不再设置 backgroundImage');
assert.ok(!glowSrc.includes('experimental_backgroundImage'), '原生也不设置 experimental_backgroundImage');

// 手机端不再铺烘焙图
const mobileSrc = readFileSync(new URL('./MobileWindowGlow.tsx', import.meta.url), 'utf8');
for (const banned of ['glow-full-light.png', 'glow-full-dark.png', 'Image']) {
  assert.ok(!mobileSrc.includes(banned), `手机整窗不应再铺烘焙图：${banned}`);
}

// 主题底色与强调色保持不变：浅色 #f6f7f9 / 白卡片 / 强调 #375ada
const themeSrc = readFileSync(new URL('./theme.ts', import.meta.url), 'utf8');
assert.ok(themeSrc.includes("bg: '#f6f7f9'"), '浅色底仍是 #f6f7f9');
assert.ok(themeSrc.includes("card: '#ffffff'"), '浅色卡片仍是白色');
assert.ok(themeSrc.includes('#375ada'), '强调色仍是 #375ada');

// 根容器仍是同一结构（拖动带/标题栏/内容共享父容器），只是改铺中性底色
const rootSrc = readFileSync(new URL('./window-glow-root.tsx', import.meta.url), 'utf8');
assert.ok(rootSrc.includes('testID="window-glow-root"'), '根容器保留 testID');
assert.ok(rootSrc.includes('backgroundColor: colors.bg'), '根容器铺中性底色');
assert.ok(!rootSrc.includes('chatCornerGlow('), 'web 分支不再调用渐变');

console.log('chat-glow: all assertions passed');
