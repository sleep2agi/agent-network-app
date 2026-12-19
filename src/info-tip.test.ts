// #5985 PR-2: InfoTip 视口四边夹紧与 Modal 浮层承载单测（覆盖 1200px 右侧日志抽屉、右缘/左缘触发、360px/300px 窄屏、底部上翻与安全区）。
// @ts-expect-error bun:test 在运行时由 bun 提供；tsconfig.build.json 已排除 *.test.ts。
import { mock } from 'bun:test';
// @ts-expect-error app tsconfig 不带 node 类型；运行时由 bun/node 提供。
import { readFileSync } from 'node:fs';

mock.module('react-native', () => ({
  Modal: 'Modal',
  PixelRatio: { getFontScale: () => 1, get: () => 2 },
  Platform: { OS: 'web' },
  Pressable: 'Pressable',
  ScrollView: 'ScrollView',
  StyleSheet: {
    absoluteFill: { position: 'absolute', left: 0, right: 0, top: 0, bottom: 0 },
    create: (s: unknown) => s,
    flatten: (s: unknown) => s,
  },
  Text: 'Text',
  TextInput: 'TextInput',
  View: 'View',
  useWindowDimensions: () => ({ width: 1200, height: 800, scale: 2, fontScale: 1 }),
}));
mock.module('./safe-area-runtime', () => ({
  useModalSafePadding: () => ({ paddingTop: 0, paddingRight: 0, paddingBottom: 0, paddingLeft: 0 }),
}));

const mod = await import('./InfoTip') as Record<string, any>;
const clampInfoTipFrame = mod.clampInfoTipFrame as undefined | ((
  anchor: { x: number; y: number; w: number; h: number },
  viewport: { width: number; height: number },
  safe?: { paddingTop?: number; paddingRight?: number; paddingBottom?: number; paddingLeft?: number },
) => { left: number; width: number; maxHeight: number; placement: 'below' | 'above'; top?: number; bottom?: number });

let pass = 0;
let total = 0;
const ck = (name: string, ok: boolean, extra = '') => {
  total += 1;
  if (ok) {
    pass += 1;
    console.log(`  ✓ ${name}`);
  } else {
    console.error(`  ✗ ${name}${extra ? ` (${extra})` : ''}`);
  }
};

ck('InfoTip 导出纯几何夹紧函数 clampInfoTipFrame', typeof clampInfoTipFrame === 'function');

if (typeof clampInfoTipFrame === 'function') {
  // 1. #5985 核心真机复现场景：1200×800 桌面窗口，右侧日志抽屉工具栏最右端 ⓘ（x=1154, btnW=22）
  const logDrawer1200 = clampInfoTipFrame(
    { x: 1154, y: 118, w: 22, h: 22 },
    { width: 1200, height: 800 },
  );
  ck(
    '1200px 右侧日志抽屉触发：宽 300、右沿与按钮对齐(left=876)、距窗口右缘 24px 绝不裁切',
    logDrawer1200.width === 300
      && logDrawer1200.left === 876
      && logDrawer1200.left >= 12
      && logDrawer1200.left + logDrawer1200.width <= 1200 - 12
      && logDrawer1200.placement === 'below'
      && logDrawer1200.top === 146,
    JSON.stringify(logDrawer1200),
  );

  // 2. 极端贴右缘触发（x=1186, btnW=22，按钮右沿 1208 超出 winWidth-12=1188）
  const extremeRight = clampInfoTipFrame(
    { x: 1186, y: 96, w: 22, h: 22 },
    { width: 1200, height: 800 },
  );
  ck(
    '极端右缘触发：left 被右边界夹紧到 winWidth - w - 12 (888)，右沿严格 ≤ 1188',
    extremeRight.width === 300
      && extremeRight.left === 888
      && extremeRight.left + extremeRight.width === 1188,
    JSON.stringify(extremeRight),
  );

  // 3. 左缘触发（如窄容器左侧标题旁 ⓘ，x=20 / x=180）
  const leftEdge = clampInfoTipFrame(
    { x: 20, y: 88, w: 22, h: 22 },
    { width: 1200, height: 800 },
  );
  const leftMid = clampInfoTipFrame(
    { x: 180, y: 88, w: 22, h: 22 },
    { width: 1200, height: 800 },
  );
  ck(
    '左缘与偏左触发：left 被左边界夹紧到 12，绝不出现负坐标左溢',
    leftEdge.width === 300
      && leftEdge.left === 12
      && leftMid.left === 12
      && leftEdge.left + leftEdge.width <= 1188,
    JSON.stringify({ leftEdge, leftMid }),
  );

  // 4. 窄屏 360px 手机横向工具条右缘触发（原先既超出窗口又被横向 ScrollView overflow 截断）
  const phone360 = clampInfoTipFrame(
    { x: 326, y: 132, w: 22, h: 22 },
    { width: 360, height: 740 },
  );
  ck(
    '窄屏 360px 右缘触发：w=300，left=48，左右均留足 ≥12px 视口边距',
    phone360.width === 300
      && phone360.left === 48
      && phone360.left >= 12
      && phone360.left + phone360.width === 348,
    JSON.stringify(phone360),
  );

  // 5. 超窄分屏 300px（winWidth - 24 < 300）：宽度自动收缩为 276，左右各留 12px
  const narrow300 = clampInfoTipFrame(
    { x: 266, y: 100, w: 22, h: 22 },
    { width: 300, height: 640 },
  );
  ck(
    '超窄屏 300px：w = Math.min(300, 300 - 24) = 276，left=12，右沿=288 不溢出',
    narrow300.width === 276
      && narrow300.left === 12
      && narrow300.left + narrow300.width === 288,
    JSON.stringify(narrow300),
  );

  // 6. 靠近窗口底部的触发按钮：下方剩余空间不足时自动上翻（placement='above'），防下溢裁切
  const bottomTrigger = clampInfoTipFrame(
    { x: 1154, y: 640, w: 22, h: 22 },
    { width: 1200, height: 700 },
  );
  ck(
    '底部触发防下溢：自动上翻到按钮上方 6px（bottom=66），且 maxHeight 不越过顶边距 12px',
    bottomTrigger.placement === 'above'
      && bottomTrigger.bottom === 66
      && bottomTrigger.top === undefined
      && bottomTrigger.maxHeight > 80
      && (700 - (bottomTrigger.bottom ?? 0)) - bottomTrigger.maxHeight >= 12,
    JSON.stringify(bottomTrigger),
  );

  // 7. 安全区插值（刘海屏/横屏左右安全区）与 0 宽高兜底防 NaN
  const withSafe = clampInfoTipFrame(
    { x: 350, y: 80, w: 0, h: 0 },
    { width: 390, height: 844 },
    { paddingTop: 48, paddingRight: 16, paddingBottom: 34, paddingLeft: 16 },
  );
  ck(
    '安全区与 0 尺寸锚点兜底：无 NaN，左右严格夹紧在 12 + safe inset 内',
    Number.isFinite(withSafe.left)
      && Number.isFinite(withSafe.width)
      && Number.isFinite(withSafe.maxHeight)
      && withSafe.left >= 12 + 16
      && withSafe.left + withSafe.width <= 390 - 12 - 16,
    JSON.stringify(withSafe),
  );
}

const read = (rel: string) => readFileSync(new URL(rel, import.meta.url), 'utf8').replace(/\r\n?/g, '\n');
const infoTipSrc = read('./InfoTip.tsx');
ck(
  'InfoTip.tsx 采用 measureInWindow + <Modal transparent animationType="none"> + 点遮罩/Esc 关闭 + glassOpaque + useModalSafePadding',
  infoTipSrc.includes('measureInWindow(')
    && /<Modal\b[^>]*\btransparent\b[^>]*\banimationType="none"/.test(infoTipSrc)
    && infoTipSrc.includes('StyleSheet.absoluteFill')
    && infoTipSrc.includes('listenEscapeClose(')
    && infoTipSrc.includes("glassOpaque: 'true'")
    && infoTipSrc.includes("useModalSafePadding('fullScreen')")
    && !infoTipSrc.includes('left: -8, width: 320'),
);

// 确认全仓 5 处调用点均统一走 InfoTip 受益
const logsSrc = read('./NodeLogsSection.tsx');
const rulesSrc = read('./NodeRulesSection.tsx');
const skillsSrc = read('./NodeSkillsSection.tsx');
const filesSrc = read('./NodeFilesSection.tsx');
const callCount =
  (logsSrc.match(/<InfoTip\b/g) ?? []).length
  + (rulesSrc.match(/<InfoTip\b/g) ?? []).length
  + (skillsSrc.match(/<InfoTip\b/g) ?? []).length
  + (filesSrc.match(/<InfoTip\b/g) ?? []).length;
ck('全仓 4 个节点分区共 5 处 <InfoTip 调用点统一收口', callCount === 5, `count=${callCount}`);

console.log(`\ninfo-tip: ${pass}/${total} checks passed`);
process.exit(pass === total ? 0 : 1);
