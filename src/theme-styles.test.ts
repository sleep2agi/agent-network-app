// @ts-nocheck -- repository test scripts run directly under Bun.
// #6142 — 多外观主题风格预设、默认值（neutral）、持久化读写与容错回退、浅/深色全组合 WCAG 对比度、
// 氛围层按主题开关与桌面/手机设置接线完整单测
// run: bun src/theme-styles.test.ts
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  DEFAULT_THEME_STYLE,
  THEME_STYLES,
  THEME_STYLE_IDS,
  colors,
  isThemeStyleId,
  onThemeChange,
  parseStoredThemeStyle,
  resolvePalette,
  setThemeMode,
  setThemeStyle,
  themeMode,
  themeStyle,
  themeVisualKey,
} from './theme';
import { chatCornerGlowGradient } from './chat-glow-gradient';
import { windowBackgroundFor } from './window-background';
import { filterSettings } from './settings-model';
import { setLanguagePreference, t } from './i18n';
import './i18n-theme-styles';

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

// 1. Preset catalog & default & invalid fallback
{
  ck('默认主题风格为 neutral，且共提供 5 套风格（neutral + warm-glow + 3 套低饱和苹果风）',
    DEFAULT_THEME_STYLE === 'neutral'
    && THEME_STYLES.length === 5
    && JSON.stringify(THEME_STYLE_IDS) === JSON.stringify(['neutral', 'warm-glow', 'mist', 'sage', 'dusk'])
    && themeStyle() === 'neutral');

  ck('parseStoredThemeStyle 保留合法值，对 null / undefined / 空串 / 非法旧值一律回退 neutral',
    THEME_STYLE_IDS.every(id => isThemeStyleId(id) && parseStoredThemeStyle(id) === id)
    && parseStoredThemeStyle(null) === 'neutral'
    && parseStoredThemeStyle(undefined) === 'neutral'
    && parseStoredThemeStyle('') === 'neutral'
    && parseStoredThemeStyle('rainbow') === 'neutral'
    && parseStoredThemeStyle('WARM-GLOW') === 'neutral');
}

// 2. Desktop persistence (theme_style_v1) isolated from theme_mode_v1 + storage event sync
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
    const store = await import('./desktop-theme-storage');
    ck('未保存时 loadDesktopThemeStyle 返回 null', store.loadDesktopThemeStyle() === null);
    ck('saveDesktopThemeStyle 持久化写入 theme_style_v1 且不污染 theme_mode_v1',
      store.saveDesktopThemeStyle('warm-glow') === true
      && store.loadDesktopThemeStyle() === 'warm-glow'
      && map.get('theme_style_v1') === 'warm-glow'
      && !map.has('theme_mode_v1'));

    const synced: string[] = [];
    const offSync = store.onDesktopThemeStyleStorageChange(v => synced.push(v));
    storageListeners.forEach(fn => fn({ key: 'theme_mode_v1', newValue: 'light' }));
    storageListeners.forEach(fn => fn({ key: 'theme_style_v1', newValue: 'sage' }));
    offSync();
    ck('多窗口 storage 事件仅响应 theme_style_v1 变更',
      synced.length === 1 && synced[0] === 'sage');
  } finally {
    (globalThis as any).__TAURI_INTERNALS__ = prevTauri;
    (globalThis as any).localStorage = prevLs;
    (globalThis as any).addEventListener = prevAdd;
    (globalThis as any).removeEventListener = prevRem;
  }
}

// 3. All 5 styles × 2 modes WCAG AA/AAA contrast + neutral preservation + glow gating
{
  let allContrastOk = true;
  const contrastFailures: string[] = [];

  for (const style of THEME_STYLE_IDS) {
    for (const mode of ['light', 'dark'] as const) {
      const p = resolvePalette(mode, style);
      for (const surf of ['bg', 'card', 'listBg', 'rowHover', 'rowActive', 'floatingBg'] as const) {
        if (contrast(p.text, p[surf]) < 7.0) {
          allContrastOk = false;
          contrastFailures.push(`${style}/${mode} text on ${surf}: ${contrast(p.text, p[surf]).toFixed(2)}`);
        }
        if (surf !== 'floatingBg') {
          if (contrast(p.textSecondary, p[surf]) < 4.5) {
            allContrastOk = false;
            contrastFailures.push(`${style}/${mode} textSecondary on ${surf}`);
          }
          if (contrast(p.textMuted, p[surf]) < 4.5) {
            allContrastOk = false;
            contrastFailures.push(`${style}/${mode} textMuted on ${surf}`);
          }
        }
      }
      const pairs: Array<[string, string, string]> = [
        ['onAccent/accent', p.onAccent, p.accent],
        ['accent/bg', p.accent, p.bg],
        ['accent/card', p.accent, p.card],
        ['accent/tonalBg', p.accent, p.tonalBg],
        ['accent/railActiveBg', p.accent, p.railActiveBg],
        ['onBubbleMine/bubbleMine', p.onBubbleMine, p.bubbleMine],
        ['linkOnBubbleMine/bubbleMine', p.linkOnBubbleMine, p.bubbleMine],
        ['onSolid/solidBrand', p.onSolid, p.solidBrand],
      ];
      for (const [label, a, b] of pairs) {
        if (contrast(a, b) < 4.5) {
          allContrastOk = false;
          contrastFailures.push(`${style}/${mode} ${label}: ${contrast(a, b).toFixed(2)}`);
        }
      }
      if (p.bubbleMine === p.card || p.tonalBg === p.card || p.rowHover === p.listBg || p.rowActive === p.rowHover) {
        allContrastOk = false;
        contrastFailures.push(`${style}/${mode} surface separation`);
      }
      if (mode === 'dark' && !(lum(p.floatingBg) > lum(p.bg) && contrast(p.floatingBorder, p.floatingBg) >= 1.2)) {
        allContrastOk = false;
        contrastFailures.push(`${style}/${mode} dark floating elevation`);
      }
    }
  }
  ck('全部 5 套主题 × 浅/深 10 种组合均通过 WCAG AAA 正文（≥7:1）与 AA 强调/弱化字（≥4.5:1）',
    allContrastOk, contrastFailures.join('; '));

  // Verify neutral retains #6127 exact neutral tokens & zero ambient glow
  setThemeMode('light');
  setThemeStyle('neutral');
  ck('neutral 浅色保持 #f6f7f9 / #ffffff / #375ada 且零渐变',
    colors.bg === '#f6f7f9' && colors.card === '#ffffff' && colors.accent === '#375ada'
    && chatCornerGlowGradient('light', 'neutral') === null
    && windowBackgroundFor('light', 'neutral') === '#f6f7f9');

  // Verify runtime switching notifies onThemeChange and updates colors in place
  const fired: string[] = [];
  const off = onThemeChange(m => fired.push(`${m}:${themeStyle()}`));
  setThemeStyle('warm-glow');
  const warmBg = colors.bg;
  setThemeStyle('warm-glow'); // no-op duplicate
  setThemeStyle('mist');
  const mistAccent = colors.accent;
  setThemeStyle('invalid-style' as any);
  off();

  ck('同亮度下切主题风格立即就地更新 colors、触发一次 onThemeChange，重复切同值不空转，非法值回退 neutral',
    warmBg === '#faf6f0'
    && mistAccent === '#23599c'
    && themeStyle() === 'neutral'
    && themeVisualKey() === 'light:neutral'
    && JSON.stringify(fired) === JSON.stringify(['light:warm-glow', 'light:mist', 'light:neutral'])
    && windowBackgroundFor('light', 'warm-glow') === '#faf6f0');

  setThemeMode('dark');
  setThemeStyle('neutral');
}

// 4. Bilingual i18n & Settings search discoverability
{
  let bilingualOk = true;
  for (const preset of THEME_STYLES) {
    for (const key of [preset.nameKey, preset.descKey]) {
      setLanguagePreference('zh');
      const zh = t(key);
      setLanguagePreference('en');
      const en = t(key);
      if (!zh || zh === key || !en || en === key || zh === en) bilingualOk = false;
    }
  }
  setLanguagePreference('zh');
  ck('全部 5 套主题风格的名称与简介均具备独立中英双语文案', bilingualOk);

  ck('设置搜索支持中英文关键词检索主题风格（暖光 / 冷雾蓝 / 松烟绿 / 石墨紫 / warm / glow / mist / sage / dusk）',
    ['暖光', '冷雾蓝', '松烟绿', '石墨紫', 'warm', 'glow', 'mist', 'sage', 'dusk'].every(
      q => filterSettings(q, {}).some(c => c.key === 'appearance' && c.rows.some(r => r.key === 'theme')),
    ));
}

// 5. Source wiring checks across desktop, phone, picker, and App cold start / sync
{
  const desktopSettings = readFileSync(join(import.meta.dir, 'SettingsScreen.tsx'), 'utf8');
  const phoneSettings = readFileSync(join(import.meta.dir, 'SettingsPhonePages.tsx'), 'utf8');
  const pickerSrc = readFileSync(join(import.meta.dir, 'ThemeStylePicker.tsx'), 'utf8');
  const appSrc = readFileSync(join(import.meta.dir, '..', 'App.tsx'), 'utf8');

  ck('桌面端与手机端「设置 → 外观」均接入 ThemeStylePicker',
    desktopSettings.includes('<ThemeStylePicker')
    && phoneSettings.includes('<ThemeStylePicker'));

  ck('ThemeStylePicker 展示全部预设色卡预览并在切换时即时 setThemeStyle + saveThemeStyle',
    pickerSrc.includes('THEME_STYLES.map')
    && pickerSrc.includes('setThemeStyle(preset.id)')
    && pickerSrc.includes('saveThemeStyle(preset.id)')
    && pickerSrc.includes('settings-theme-style-picker'));

  ck('App.tsx 支持冷启动同步恢复桌面风格、异步恢复移动端风格、多窗口 storage 同步与 themeVisualKey 重绘',
    appSrc.includes('loadDesktopThemeStyle()')
    && appSrc.includes('loadThemeStyle()')
    && appSrc.includes('onDesktopThemeStyleStorageChange(')
    && appSrc.includes('themeVisualKey()'));
}

console.log(`\nSUMMARY: ${pass}/${total} passed`);
if (pass !== total) process.exit(1);
