// @ts-nocheck -- repository test scripts run directly under Bun.
// #6745 / #6747 — 客户端外观设置与作战室顶栏主题菜单「手动输入白点 RGB」UI 控件、即时预览、校验与恢复默认单测
// run: bun src/theme-white-point-ui.test.ts
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { mock } from 'bun:test';
import { createElement as h } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import {
  DEFAULT_THEME_STYLE,
  DEFAULT_WHITE_POINT,
  colors,
  isDefaultWhitePoint,
  resetThemeWhitePoint,
  setThemeMode,
  setThemeStyle,
  setThemeWhitePoint,
  themeWhitePoint,
} from './theme';
import { studioPalette } from './studio-palette';
import { filterSettings } from './settings-model';
import { setLanguagePreference, t } from './i18n';
import './i18n-theme-styles';
import './i18n-studio';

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

// Minimal React Native host mock to inspect rendered tree, testIDs, values & styles
const rendered = new Map<string, any>();
function host(props: any) {
  const { children, testID, style } = props;
  const state = { pressed: false, hovered: false };
  const resolvedStyle = typeof style === 'function' ? style(state) : style;
  const flatStyle = Object.assign({}, ...[resolvedStyle].flat().filter(Boolean));
  if (testID) {
    rendered.set(testID, { ...props, flatStyle });
  }
  const out = typeof children === 'function' ? children(state) : children;
  return h('div', { 'data-testid': testID }, out ?? null);
}
mock.module('react-native', () => ({
  Platform: { OS: 'web' },
  StyleSheet: { create: (s: any) => s, hairlineWidth: 1, absoluteFill: {} },
  View: host,
  Pressable: host,
  TextInput: host,
  Modal: host,
  ScrollView: host,
  useWindowDimensions: () => ({ width: 1280, height: 800 }),
}));
mock.module('./ui-text', () => ({ Text: host, TextInput: host }));
mock.module('./icons', () => ({ Ionicons: host }));
const { saveDesktopThemeWhitePoint } = await import('./desktop-theme-storage');
const { serializeWhitePoint } = await import('./theme-white-point');
mock.module('./storage', () => ({
  saveThemeWhitePoint: async (wp: any) => {
    saveDesktopThemeWhitePoint(typeof wp === 'string' ? wp : serializeWhitePoint(wp));
  },
}));

const {
  default: ThemeWhitePointEditor,
  applyWhitePointChannelEdit,
  isResetWhitePointDisabled,
  primaryWhitePointError,
  syncDraftFromExternalWhitePoint,
  whitePointToDraft,
} = await import('./ThemeWhitePointEditor');

// 1. Pure edit / validation state machine: valid instant apply, invalid blocked without mutating active white point
{
  const initial = whitePointToDraft(DEFAULT_WHITE_POINT);

  // Valid channel edit
  const e1 = applyWhitePointChannelEdit(initial, 'b', '232');
  const e2 = applyWhitePointChannelEdit(e1.draft, 'g', '245');
  ck('合法通道输入产出新草稿与立即生效白点（无报错）',
    e2.errorCode === null
    && Object.keys(e2.errors).length === 0
    && e2.draft.r === '255' && e2.draft.g === '245' && e2.draft.b === '232'
    && e2.applied?.r === 255 && e2.applied?.g === 245 && e2.applied?.b === 232);

  // Empty, non-integer, out-of-range, below-min keep user draft untouched and return applied=null
  const eEmpty = applyWhitePointChannelEdit(e2.draft, 'r', '');
  const eFloat = applyWhitePointChannelEdit(e2.draft, 'r', '200.5');
  const eAlpha = applyWhitePointChannelEdit(e2.draft, 'g', 'abc');
  const eNeg = applyWhitePointChannelEdit(e2.draft, 'b', '-5');
  const eHigh = applyWhitePointChannelEdit(e2.draft, 'r', '256');
  const eLow = applyWhitePointChannelEdit(e2.draft, 'g', '179');
  const eZero = applyWhitePointChannelEdit(e2.draft, 'b', '0');

  ck('空值/非整数/越界/低于 180 输入全部拦截（applied=null）且原样保留用户编辑文本与精确错误码',
    eEmpty.applied === null && eEmpty.errorCode === 'empty' && eEmpty.draft.r === ''
    && eFloat.applied === null && eFloat.errorCode === 'not_integer' && eFloat.draft.r === '200.5'
    && eAlpha.applied === null && eAlpha.errorCode === 'not_integer' && eAlpha.draft.g === 'abc'
    && eNeg.applied === null && eNeg.errorCode === 'out_of_rgb_range' && eNeg.draft.b === '-5'
    && eHigh.applied === null && eHigh.errorCode === 'out_of_rgb_range' && eHigh.draft.r === '256'
    && eLow.applied === null && eLow.errorCode === 'below_min' && eLow.draft.g === '179'
    && eZero.applied === null && eZero.errorCode === 'below_min' && eZero.draft.b === '0'
    && primaryWhitePointError({ r: 'empty', g: 'not_integer' }) === 'not_integer');
}

// 2. External white-point sync never interrupts active typing; syncs only when external white point truly changes
{
  const typingDraft = { r: '255', g: '24', b: '255' }; // user mid-typing "245"
  const active = { r: 255, g: 255, b: 255 };
  const sameWp = syncDraftFromExternalWhitePoint(typingDraft, active, { r: 255, g: 255, b: 255 });
  const externalChange = syncDraftFromExternalWhitePoint(typingDraft, active, { r: 240, g: 245, b: 255 });

  ck('外部白点未变（如切换明暗/主题风格）时不覆盖用户草稿；外部白点真实变化时同步回填输入框',
    !sameWp.synced && sameWp.draft.g === '24'
    && externalChange.synced
    && externalChange.draft.r === '240'
    && externalChange.draft.g === '245'
    && externalChange.draft.b === '255');

  ck('恢复默认按钮仅在生效白点为默认且草稿为 255,255,255 时禁用；存在未保存/非法草稿或自定义白点时可点',
    isResetWhitePointDisabled(DEFAULT_WHITE_POINT, { r: '255', g: '255', b: '255' }) === true
    && isResetWhitePointDisabled(DEFAULT_WHITE_POINT, { r: '170', g: '255', b: '255' }) === false
    && isResetWhitePointDisabled({ r: 255, g: 245, b: 232 }, { r: '255', g: '245', b: '232' }) === false);
}

// 3. Component rendering + interactive callbacks (valid preview & persist, invalid blocked, reset to default)
{
  const map = new Map<string, string>();
  const prevTauri = (globalThis as any).__TAURI_INTERNALS__;
  const prevLs = (globalThis as any).localStorage;
  (globalThis as any).__TAURI_INTERNALS__ = {};
  (globalThis as any).localStorage = {
    getItem: (k: string) => map.get(k) ?? null,
    setItem: (k: string, v: string) => map.set(k, v),
  };

  try {
    setThemeMode('light');
    setThemeStyle('neutral');
    resetThemeWhitePoint();

    // Default render
    rendered.clear();
    renderToStaticMarkup(h(ThemeWhitePointEditor, { compact: false }));
    ck('默认态渲染全部核心 testID、R/G/B=255、#FFFFFF 预览块，且无错误态与 classic 提示、恢复默认置灰',
      rendered.has('white-point-editor')
      && rendered.get('white-point-r')?.value === '255'
      && rendered.get('white-point-g')?.value === '255'
      && rendered.get('white-point-b')?.value === '255'
      && rendered.get('white-point-swatch')?.accessibilityLabel === '#FFFFFF rgb(255, 255, 255)'
      && rendered.get('white-point-reset')?.disabled === true
      && !rendered.has('white-point-error')
      && !rendered.has('white-point-classic-hint'));

    // Trigger valid onChangeText on B channel -> instant preview + persist
    rendered.get('white-point-b').onChangeText('220');
    await Promise.resolve();
    const afterValidWp = themeWhitePoint();
    const afterValidCard = colors.card;
    const afterValidStored = map.get('theme_white_point_v1');

    // Re-render to inspect active swatch & enabled reset button
    rendered.clear();
    renderToStaticMarkup(h(ThemeWhitePointEditor, { compact: false }));
    const resetEnabledAfterCustom = rendered.get('white-point-reset')?.disabled === false;
    const swatchAfterCustom = rendered.get('white-point-swatch')?.accessibilityLabel;

    // Trigger invalid edit ('120' < 180) -> must NOT mutate active white point or storage
    rendered.get('white-point-g').onChangeText('120');
    await Promise.resolve();
    const afterInvalidWp = themeWhitePoint();
    const afterInvalidStored = map.get('theme_white_point_v1');

    ck('合法输入立即预览刷新 colors 并持久化 theme_white_point_v1；越界输入不污染已生效白点与存储',
      afterValidWp.r === 255 && afterValidWp.g === 255 && afterValidWp.b === 220
      && afterValidCard === '#ffffdc'
      && afterValidStored === '255,255,220'
      && resetEnabledAfterCustom
      && swatchAfterCustom === '#FFFFDC rgb(255, 255, 220)'
      && afterInvalidWp.r === 255 && afterInvalidWp.g === 255 && afterInvalidWp.b === 220
      && afterInvalidStored === '255,255,220');

    // Trigger Reset button -> restores 255,255,255 + persists
    rendered.get('white-point-reset').onPress();
    await Promise.resolve();
    ck('点击恢复默认按钮立即复位 255,255,255、恢复纯白卡片并持久化默认值',
      isDefaultWhitePoint(themeWhitePoint())
      && colors.card === '#ffffff'
      && map.get('theme_white_point_v1') === '255,255,255');

    // Studio classic hint & custom surface color adaptation
    const classicPal = studioPalette('dark');
    rendered.clear();
    renderToStaticMarkup(h(ThemeWhitePointEditor, {
      compact: true,
      studioChoice: 'classic',
      surface: {
        card: classicPal.cardBg,
        inputBg: classicPal.inputBg,
        border: classicPal.borderBright,
        text: classicPal.text,
        textMuted: classicPal.textSecondary,
        accent: classicPal.cyan,
        tonalBg: classicPal.workspace.activeBg,
        failed: classicPal.roseStrong,
      },
    }));
    const classicHintPresent = rendered.has('white-point-classic-hint');
    const classicInputColor = rendered.get('white-point-r')?.flatStyle?.color;

    rendered.clear();
    renderToStaticMarkup(h(ThemeWhitePointEditor, { compact: true, studioChoice: 'follow' }));
    const followHintAbsent = !rendered.has('white-point-classic-hint');

    ck('作战室 classic 模式展示温和提示并按传入深蓝调色板渲染字色；follow 模式不展示 classic 提示',
      classicHintPresent && classicInputColor === classicPal.text && followHintAbsent);
  } finally {
    setThemeMode('dark');
    setThemeStyle(DEFAULT_THEME_STYLE);
    resetThemeWhitePoint();
    (globalThis as any).__TAURI_INTERNALS__ = prevTauri;
    (globalThis as any).localStorage = prevLs;
  }
}

// 4. Bilingual i18n copy & Settings search discoverability
{
  const keys = [
    'themeWhitePoint.title',
    'themeWhitePoint.subtitle',
    'themeWhitePoint.reset',
    'themeWhitePoint.error.empty',
    'themeWhitePoint.error.not_integer',
    'themeWhitePoint.error.out_of_rgb_range',
    'themeWhitePoint.error.below_min',
    'studio.appearance.whitePointClassicHint',
  ];
  let bilingualOk = true;
  for (const key of keys) {
    setLanguagePreference('zh');
    const zh = t(key);
    setLanguagePreference('en');
    const en = t(key);
    if (!zh || zh === key || !en || en === key || zh === en) bilingualOk = false;
  }
  setLanguagePreference('zh');
  ck('全部白点 UI 与错误/作战室提示词条具备独立中英双语文案', bilingualOk);

  ck('设置搜索支持通过「白点 / 色温 / rgb / white point」直达外观主题项',
    ['白点', '色温', 'rgb', 'white point'].every(
      q => filterSettings(q, {}).some(c => c.key === 'appearance' && c.rows.some(r => r.key === 'theme')),
    ));
}

// 5. Dual entry mount wiring checks (Settings ThemeStylePicker + StudioThemeControl)
{
  const pickerSrc = readFileSync(join(import.meta.dir, 'ThemeStylePicker.tsx'), 'utf8');
  const studioCtrlSrc = readFileSync(join(import.meta.dir, 'StudioThemeControl.tsx'), 'utf8');
  const desktopSettingsSrc = readFileSync(join(import.meta.dir, 'SettingsScreen.tsx'), 'utf8');
  const phoneSettingsSrc = readFileSync(join(import.meta.dir, 'SettingsPhonePages.tsx'), 'utf8');

  ck('客户端桌面与手机外观设置通过 ThemeStylePicker 自动挂载 ThemeWhitePointEditor',
    pickerSrc.includes("import ThemeWhitePointEditor from './ThemeWhitePointEditor'")
    && pickerSrc.includes('<ThemeWhitePointEditor compact={compact} />')
    && desktopSettingsSrc.includes('<ThemeStylePicker')
    && phoneSettingsSrc.includes('<ThemeStylePicker'));

  ck('作战室顶栏主题弹层 StudioThemeControl 在 studio-theme-options 内挂载紧凑白点编辑器并放宽弹层宽度',
    studioCtrlSrc.includes("import ThemeWhitePointEditor from './ThemeWhitePointEditor'")
    && studioCtrlSrc.includes('testID="studio-theme-options"')
    && studioCtrlSrc.includes('<ThemeWhitePointEditor')
    && studioCtrlSrc.includes('studioChoice={selected}')
    && studioCtrlSrc.includes('Math.min(284,')
    && studioCtrlSrc.includes('keyboardShouldPersistTaps="handled"'));
}

console.log(`\nSUMMARY: ${pass}/${total} passed`);
if (pass !== total) process.exit(1);
