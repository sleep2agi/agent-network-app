// @ts-nocheck -- repository test scripts run directly under Bun.
// #6745 / #6746 — 主题白点 RGB 校验模型、持久化与多窗口同步、5 套主题×浅/深色 WCAG AA 对比度及作战室配色联动单测
// run: bun src/theme-white-point.test.ts
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { createElement as h } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import {
  DEFAULT_THEME_STYLE,
  DEFAULT_WHITE_POINT,
  THEME_STYLE_IDS,
  WHITE_POINT_MAX,
  WHITE_POINT_MIN,
  applyWhitePointToPalette,
  colors,
  isDefaultWhitePoint,
  isValidWhitePoint,
  onThemeChange,
  parseStoredWhitePoint,
  resetThemeWhitePoint,
  resolvePalette,
  serializeWhitePoint,
  setThemeMode,
  setThemeStyle,
  setThemeWhitePoint,
  themeVisualKey,
  themeWorkspaceKey,
  themeWhitePoint,
  validateWhitePointChannel,
  validateWhitePointInputs,
  whitePointToHex,
  type WhitePointRgb,
} from './theme';
import { resolveStudioPalette } from './studio-client-theme';
import { studioPalette } from './studio-palette';
import { useStudioAppearance } from './studio-appearance';
import { windowBackgroundFor } from './window-background';

let pass = 0;
let total = 0;
const ck = (name: string, cond: boolean, detail?: unknown) => {
  total++;
  if (cond) {
    pass++;
    console.log('✅', name);
  } else {
    console.error('❌', name, detail ?? '');
  }
};

const lum = (hex: string): number => {
  const v = hex.replace('#', '');
  const [r, g, b] = [0, 2, 4].map(i => {
    const s = Number.parseInt(v.slice(i, i + 2), 16) / 255;
    return s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};
const contrast = (a: string, b: string): number => {
  const [hi, lo] = [lum(a), lum(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
};

// 1. Constants & channel/triple input validation
{
  ck('常量边界正确：默认 255,255,255，安全区间 [180, 255]',
    WHITE_POINT_MIN === 180
    && WHITE_POINT_MAX === 255
    && DEFAULT_WHITE_POINT.r === 255
    && DEFAULT_WHITE_POINT.g === 255
    && DEFAULT_WHITE_POINT.b === 255
    && isDefaultWhitePoint({ r: 255, g: 255, b: 255 })
    && !isDefaultWhitePoint({ r: 254, g: 255, b: 255 }));

  const cEmpty = validateWhitePointChannel('');
  const cSpaces = validateWhitePointChannel('   ');
  const cFloat = validateWhitePointChannel('200.5');
  const cAlpha = validateWhitePointChannel('abc');
  const cHex = validateWhitePointChannel('0xff');
  const cNeg = validateWhitePointChannel('-1');
  const cHigh = validateWhitePointChannel('256');
  const cHuge = validateWhitePointChannel('999999999999999999999');
  const cZero = validateWhitePointChannel('0');
  const cBelow = validateWhitePointChannel('179');
  const cMin = validateWhitePointChannel('180');
  const cMax = validateWhitePointChannel('255');
  const cTrimmed = validateWhitePointChannel(' 242 ');

  ck('validateWhitePointChannel 明确区分空输入、非整数、超出 0–255、低于 180 下限与合法整数',
    !cEmpty.ok && cEmpty.error === 'empty'
    && !cSpaces.ok && cSpaces.error === 'empty'
    && !cFloat.ok && cFloat.error === 'not_integer'
    && !cAlpha.ok && cAlpha.error === 'not_integer'
    && !cHex.ok && cHex.error === 'not_integer'
    && !cNeg.ok && cNeg.error === 'out_of_rgb_range'
    && !cHigh.ok && cHigh.error === 'out_of_rgb_range'
    && !cHuge.ok && cHuge.error === 'out_of_rgb_range'
    && !cZero.ok && cZero.error === 'below_min'
    && !cBelow.ok && cBelow.error === 'below_min'
    && cMin.ok && cMin.value === 180
    && cMax.ok && cMax.value === 255
    && cTrimmed.ok && cTrimmed.value === 242);

  const okTriple = validateWhitePointInputs('255', '245', '232');
  const badTriple = validateWhitePointInputs('', '170', '260');
  const floatTriple = validateWhitePointInputs('240', '200.2', '220');
  ck('validateWhitePointInputs 正确返回三元组成功值与逐通道错误码',
    okTriple.ok && okTriple.value.r === 255 && okTriple.value.g === 245 && okTriple.value.b === 232
    && Object.keys(okTriple.errors).length === 0
    && !badTriple.ok && badTriple.value === null
    && badTriple.errors.r === 'empty' && badTriple.errors.g === 'below_min' && badTriple.errors.b === 'out_of_rgb_range'
    && !floatTriple.ok && floatTriple.errors.g === 'not_integer' && floatTriple.errors.r === undefined);
}

// 2. Serialization, parsing & corrupted fallback
{
  const warmPaper: WhitePointRgb = { r: 255, g: 245, b: 232 };
  ck('serializeWhitePoint / parseStoredWhitePoint / whitePointToHex 往返一致',
    serializeWhitePoint(warmPaper) === '255,245,232'
    && JSON.stringify(parseStoredWhitePoint('255,245,232')) === JSON.stringify(warmPaper)
    && JSON.stringify(parseStoredWhitePoint('{"r":255,"g":245,"b":232}')) === JSON.stringify(warmPaper)
    && JSON.stringify(parseStoredWhitePoint(warmPaper)) === JSON.stringify(warmPaper)
    && whitePointToHex(DEFAULT_WHITE_POINT) === '#ffffff'
    && whitePointToHex(warmPaper) === '#fff5e8'
    && whitePointToHex({ r: 180, g: 180, b: 180 }) === '#b4b4b4');

  const corrupted = [
    null, undefined, '', '   ', 'garbage', '255,255', '255,255,255,255',
    '179,255,255', '255,256,255', '-5,255,255', '200.5,255,255',
    '{"r":170,"g":255,"b":255}', '{invalid json', 123, true, [],
    { r: 179, g: 255, b: 255 }, { r: 200.5, g: 255, b: 255 },
  ];
  ck('损坏或越界存储值一律安全回落默认 255,255,255 且不抛错',
    corrupted.every(raw => isDefaultWhitePoint(parseStoredWhitePoint(raw)))
    && !isValidWhitePoint({ r: 179, g: 255, b: 255 })
    && isValidWhitePoint({ r: 180, g: 220, b: 255 }));
}

// 3. Default white point preserves 100% identity across all 5 styles × light/dark
{
  let identical = true;
  for (const style of THEME_STYLE_IDS) {
    for (const mode of ['light', 'dark'] as const) {
      const base = resolvePalette(mode, style, DEFAULT_WHITE_POINT);
      const applied = applyWhitePointToPalette(base, mode, DEFAULT_WHITE_POINT);
      if (applied !== base || JSON.stringify(applied) !== JSON.stringify(resolvePalette(mode, style))) {
        identical = false;
      }
    }
  }
  ck('默认白点 255,255,255 下 5 套主题 × 浅/深色调色板逐字符 100% 恒等（原样返回）', identical);
}

// 4. Light/dark white-point mapping & WCAG AA contrast across all 5 themes × 2 modes × extreme corners
{
  const corners: WhitePointRgb[] = [
    { r: 180, g: 180, b: 180 },
    { r: 255, g: 180, b: 180 },
    { r: 180, g: 255, b: 180 },
    { r: 180, g: 180, b: 255 },
    { r: 255, g: 255, b: 180 },
    { r: 255, g: 180, b: 255 },
    { r: 180, g: 255, b: 255 },
    { r: 255, g: 245, b: 232 },
    { r: 232, g: 244, b: 255 },
  ];

  // Exact surface & dark foreground formula check
  const sampleWp: WhitePointRgb = { r: 255, g: 240, b: 220 };
  const neutralLight = resolvePalette('light', 'neutral', sampleWp);
  const neutralDark = resolvePalette('dark', 'neutral', sampleWp);
  const baseDark = resolvePalette('dark', 'neutral', DEFAULT_WHITE_POINT);
  ck('浅色白点映射纯白 card 为白点色并保留 floatingBorder=transparent；深色白点映射亮文字并克制偏色暗底',
    neutralLight.card === '#fff0dc'
    && neutralLight.floatingBorder === 'transparent'
    && neutralLight.bg !== '#f6f7f9'
    && neutralDark.text !== baseDark.text
    && neutralDark.bg !== baseDark.bg
    && neutralDark.floatingBg !== baseDark.floatingBg);

  const failures: string[] = [];
  for (const wp of corners) {
    for (const style of THEME_STYLE_IDS) {
      for (const mode of ['light', 'dark'] as const) {
        const p = resolvePalette(mode, style, wp);
        const pairs: Array<[string, string, string]> = [
          ['text/bg', p.text, p.bg],
          ['text/card', p.text, p.card],
          ['text/listBg', p.text, p.listBg],
          ['text/rowHover', p.text, p.rowHover],
          ['text/rowActive', p.text, p.rowActive],
          ['text/floatingBg', p.text, p.floatingBg],
          ['textSecondary/bg', p.textSecondary, p.bg],
          ['textSecondary/card', p.textSecondary, p.card],
          ['textSecondary/rowActive', p.textSecondary, p.rowActive],
          ['textMuted/bg', p.textMuted, p.bg],
          ['textMuted/card', p.textMuted, p.card],
          ['textMuted/rowActive', p.textMuted, p.rowActive],
          ['onAccent/accent', p.onAccent, p.accent],
          ['accent/bg', p.accent, p.bg],
          ['accent/card', p.accent, p.card],
          ['accent/tonalBg', p.accent, p.tonalBg],
          ['accent/railActiveBg', p.accent, p.railActiveBg],
          ['onBubbleMine/bubbleMine', p.onBubbleMine, p.bubbleMine],
          ['linkOnBubbleMine/bubbleMine', p.linkOnBubbleMine, p.bubbleMine],
          ['onSolid/solidBrand', p.onSolid, p.solidBrand],
          ['voiceArcText/voiceArc', p.voiceArcText, p.voiceArc],
          ['running/card', p.running, p.card],
          ['failed/card', p.failed, p.card],
          ['broadcast/card', p.broadcast, p.card],
          ['running/bg', p.running, p.bg],
          ['failed/bg', p.failed, p.bg],
          ['broadcast/bg', p.broadcast, p.bg],
        ];
        for (const [label, a, b] of pairs) {
          const ratio = contrast(a, b);
          if (ratio < 4.5) {
            failures.push(`${style}/${mode} (${wp.r},${wp.g},${wp.b}) ${label}=${ratio.toFixed(2)}`);
          }
        }
        if (mode === 'light' && p.floatingBorder !== 'transparent') {
          failures.push(`${style}/light floatingBorder mutated: ${p.floatingBorder}`);
        }
        if (mode === 'dark' && !(lum(p.floatingBg) > lum(p.bg) && p.floatingBorder !== p.floatingBg)) {
          failures.push(`${style}/dark (${wp.r},${wp.g},${wp.b}) floating elevation lost`);
        }
      }
    }
  }
  ck('全部 5 套主题 × 浅/深色 × 7 组极值白点与暖/冷白点均满足 WCAG AA（≥ 4.5:1）与层级隔离',
    failures.length === 0, failures.slice(0, 10).join('; '));
}

// 5. Runtime state transitions, themeVisualKey, onThemeChange, resetThemeWhitePoint & windowBackgroundFor
{
  setThemeMode('light');
  setThemeStyle('warm-glow');
  resetThemeWhitePoint();

  const defaultKey = themeVisualKey();
  const workspace = themeWorkspaceKey();
  const fired: string[] = [];
  const off = onThemeChange(() => fired.push(themeVisualKey()));

  setThemeWhitePoint({ r: 255, g: 242, b: 224 });
  const customCard = colors.card;
  const customKey = themeVisualKey();
  const editedWorkspace = themeWorkspaceKey();
  const customWinBg = windowBackgroundFor('light', 'neutral');
  setThemeWhitePoint({ r: 255, g: 242, b: 224 }); // duplicate no-op
  resetThemeWhitePoint();
  const restoredCard = colors.card;
  const restoredKey = themeVisualKey();
  const restoredWinBg = windowBackgroundFor('light', 'neutral');
  off();

  ck('白点输入和恢复默认刷新配色，保留编辑器所在工作区',
    customKey !== defaultKey && restoredKey === defaultKey
    && editedWorkspace === workspace && themeWorkspaceKey() === workspace);
  setThemeMode('dark');
  const darkWorkspace = themeWorkspaceKey();
  setThemeStyle('neutral');
  ck('明暗和风格切换仍分别重建工作区',
    darkWorkspace !== workspace && themeWorkspaceKey() !== darkWorkspace);
  setThemeMode('light');
  setThemeStyle('warm-glow');

  ck('setThemeWhitePoint / resetThemeWhitePoint 正确更新 colors、themeVisualKey、窗口底色并避免重复通知',
    defaultKey === 'light:warm-glow'
    && customCard === '#fff2e0'
    && customKey === 'light:warm-glow:255,242,224'
    && customWinBg === resolvePalette('light', 'neutral', { r: 255, g: 242, b: 224 }).bg
    && restoredCard === '#ffffff'
    && restoredKey === 'light:warm-glow'
    && restoredWinBg === '#f6f7f9'
    && isDefaultWhitePoint(themeWhitePoint())
    && JSON.stringify(fired) === JSON.stringify(['light:warm-glow:255,242,224', 'light:warm-glow']));

  setThemeMode('dark');
  setThemeStyle(DEFAULT_THEME_STYLE);
}

// 6. Desktop & cross-window persistence (theme_white_point_v1) + App.tsx hydration wiring
{
  const map = new Map<string, string>();
  const storageListeners: Array<(e: any) => void> = [];
  const prevTauri = (globalThis as any).__TAURI_INTERNALS__;
  const prevLs = (globalThis as any).localStorage;
  const prevAdd = (globalThis as any).addEventListener;
  const prevRem = (globalThis as any).removeEventListener;

  (globalThis as any).__TAURI_INTERNALS__ = {};
  (globalThis as any).localStorage = {
    getItem: (k: string) => map.get(k) ?? null,
    setItem: (k: string, v: string) => map.set(k, v),
  };
  (globalThis as any).addEventListener = (type: string, fn: (e: any) => void) => {
    if (type === 'storage') storageListeners.push(fn);
  };
  (globalThis as any).removeEventListener = (type: string, fn: (e: any) => void) => {
    if (type === 'storage') {
      const idx = storageListeners.indexOf(fn);
      if (idx >= 0) storageListeners.splice(idx, 1);
    }
  };

  try {
    const desktopStore = await import('./desktop-theme-storage');
    ck('桌面端空存储时 loadDesktopThemeWhitePoint 返回 null，保存后写入 theme_white_point_v1 不污染其他 key',
      desktopStore.loadDesktopThemeWhitePoint() === null
      && desktopStore.saveDesktopThemeWhitePoint('255,244,228') === true
      && desktopStore.loadDesktopThemeWhitePoint() === '255,244,228'
      && map.get('theme_white_point_v1') === '255,244,228'
      && !map.has('theme_mode_v1')
      && !map.has('theme_style_v1'));

    const synced: Array<string | null> = [];
    const offSync = desktopStore.onDesktopThemeWhitePointStorageChange(v => synced.push(v));
    storageListeners.forEach(fn => fn({ key: 'theme_style_v1', newValue: 'mist' }));
    storageListeners.forEach(fn => fn({ key: 'theme_white_point_v1', newValue: '240,248,255' }));
    storageListeners.forEach(fn => fn({ key: 'theme_white_point_v1', newValue: null }));
    offSync();

    ck('多窗口 storage 事件仅响应 theme_white_point_v1（含 null 恢复默认）',
      JSON.stringify(synced) === JSON.stringify(['240,248,255', null])
      && isDefaultWhitePoint(parseStoredWhitePoint(synced[1])));

    // Verify async storage helper wrappers (desktop path + web localStorage path)
    const storageSrc = readFileSync(join(import.meta.dir, 'storage.ts'), 'utf8');
    const appSrc = readFileSync(join(import.meta.dir, '..', 'App.tsx'), 'utf8');
    ck('storage.ts 与 App.tsx 已接入 theme_white_point_v1 持久化、冷启动同步与异步水合及多窗口监听',
      storageSrc.includes("const THEME_WHITE_POINT_KEY = 'theme_white_point_v1'")
      && storageSrc.includes('export const saveThemeWhitePoint')
      && storageSrc.includes('export const loadThemeWhitePoint')
      && appSrc.includes('loadDesktopThemeWhitePoint()')
      && appSrc.includes('loadThemeWhitePoint()')
      && appSrc.includes('onDesktopThemeWhitePointStorageChange('));
  } finally {
    (globalThis as any).__TAURI_INTERNALS__ = prevTauri;
    (globalThis as any).localStorage = prevLs;
    (globalThis as any).addEventListener = prevAdd;
    (globalThis as any).removeEventListener = prevRem;
  }
}

// 7. Studio palette & useStudioAppearance white-point linkage
{
  const customWp: WhitePointRgb = { r: 255, g: 240, b: 220 };
  const classicDefault = studioPalette('dark');
  const classicWithWp = resolveStudioPalette('classic', 'light', 'warm-glow', customWp);
  const lightApp = resolvePalette('light', 'warm-glow', customWp);
  const studioFollowLight = resolveStudioPalette('follow', 'light', 'warm-glow', customWp);
  const studioForceLight = resolveStudioPalette('light', 'dark', 'warm-glow', customWp);
  const studioForceDark = resolveStudioPalette('dark', 'light', 'warm-glow', customWp);
  const darkApp = resolvePalette('dark', 'warm-glow', customWp);

  ck('resolveStudioPalette：classic 保持经典深蓝原样；follow/light/dark 完整同步白点纸面与文字',
    JSON.stringify(classicWithWp) === JSON.stringify(classicDefault)
    && studioFollowLight.cardBg === lightApp.card
    && studioFollowLight.canvasBg === lightApp.bg
    && studioFollowLight.sky.center === lightApp.card
    && studioFollowLight.sky.middle === lightApp.bg
    && studioFollowLight.workspace.surface === lightApp.card
    && JSON.stringify(studioForceLight) === JSON.stringify(studioFollowLight)
    && studioForceDark.shellBg === darkApp.bg
    && studioForceDark.text === darkApp.text);

  // Verify useStudioAppearance() reflects runtime setThemeWhitePoint / resetThemeWhitePoint via themeVisualKey
  let renderedCardBg = '';
  function Probe() {
    const { palette } = useStudioAppearance();
    renderedCardBg = palette.cardBg;
    return null;
  }
  setThemeMode('light');
  setThemeStyle('neutral');
  resetThemeWhitePoint();
  renderToStaticMarkup(h(Probe));
  const beforeCardBg = renderedCardBg;

  setThemeWhitePoint(customWp);
  renderToStaticMarkup(h(Probe));
  const afterCustomCardBg = renderedCardBg;

  resetThemeWhitePoint();
  renderToStaticMarkup(h(Probe));
  const afterResetCardBg = renderedCardBg;

  const appearanceSrc = readFileSync(join(import.meta.dir, 'studio-appearance.ts'), 'utf8');
  ck('useStudioAppearance 订阅 themeVisualKey 并在白点切换与恢复默认时即时重算作战室调色板',
    appearanceSrc.includes('useSyncExternalStore(onThemeChange, themeVisualKey, themeVisualKey)')
    && beforeCardBg === '#ffffff'
    && afterCustomCardBg === '#fff0dc'
    && afterResetCardBg === '#ffffff');

  setThemeMode('dark');
  setThemeStyle(DEFAULT_THEME_STYLE);
  resetThemeWhitePoint();
}

console.log(`\nSUMMARY: ${pass}/${total} passed`);
if (pass !== total) process.exit(1);
