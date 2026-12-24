// @ts-nocheck -- repository test scripts run directly under Bun.
// #6369 — 实机验收缺陷回归单测：
// 1. readOnly=true 时严格隐藏/拦截 node-control-restart、node-control-stop 与 node-description-edit，零写请求触发；
// 2. 浅色与深色全部 5 套主题（及合法白点）下 node-control-stop 文字与背景满足 WCAG AA（≥ 4.5:1，默认浅色 ≥ 5.0:1）。
// run: bun src/node-detail-6369-readonly-contrast.test.ts
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { mock } from 'bun:test';
import { createElement as h } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import {
  DEFAULT_THEME_STYLE,
  DEFAULT_WHITE_POINT,
  THEME_STYLE_IDS,
  resolvePalette,
  setThemeMode,
  setThemeStyle,
  resetThemeWhitePoint,
  type WhitePointRgb,
} from './theme';
import { nodeActionVisual } from './node-action-visual';
import type { NodeControlView } from './node-control-access';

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

// Minimal RN host mock for rendering NodeControlCard & NodeDescriptionCard
const rendered = new Map<string, any>();
function host(props: any) {
  const { children, testID, style } = props;
  const state = { pressed: false, hovered: false };
  const resolvedStyle = typeof style === 'function' ? style(state) : style;
  const flatStyle = Object.assign({}, ...[resolvedStyle].flat().filter(Boolean));
  if (testID) rendered.set(testID, { ...props, flatStyle });
  const out = typeof children === 'function' ? children(state) : children;
  return h('div', { 'data-testid': testID }, out ?? null);
}
mock.module('react-native', () => ({
  Platform: { OS: 'web' },
  StyleSheet: { create: (s: any) => s, hairlineWidth: 1, absoluteFill: {} },
  View: host,
  Pressable: host,
}));
mock.module('./ui-text', () => ({ Text: host, TextInput: host }));
mock.module('./icons', () => ({ Ionicons: host }));

let putNodeAttrsCalls = 0;
mock.module('./api', () => ({
  putNodeAttrs: async () => {
    putNodeAttrsCalls++;
    return { ok: true, description: 'mutated', attrs_revision: 2 };
  },
}));

const { default: NodeControlCard } = await import('./NodeControlCard');
const { default: NodeDescriptionCard } = await import('./NodeDescriptionCard');

// 1. NodeControlCard readOnly vs writable rendering
{
  const enabledView: NodeControlView = {
    mode: 'managed',
    restart: { enabled: true, reason: '' },
    stop: { enabled: true, reason: '' },
    notice: '',
    next: null,
  };
  let restartClicks = 0;
  let stopClicks = 0;

  rendered.clear();
  const roHtml = renderToStaticMarkup(h(NodeControlCard, {
    view: enabledView,
    compact: false,
    readOnly: true,
    onRestart: () => { restartClicks++; },
    onStop: () => { stopClicks++; },
    onAdopt: () => {},
    adoptOpen: false,
  }));
  ck('NodeControlCard 在 readOnly=true 时返回空（不渲染 node-control-restart / node-control-stop）',
    roHtml === ''
    && !rendered.has('node-control-restart')
    && !rendered.has('node-control-stop')
    && restartClicks === 0
    && stopClicks === 0);

  rendered.clear();
  renderToStaticMarkup(h(NodeControlCard, {
    view: enabledView,
    compact: false,
    readOnly: false,
    onRestart: () => { restartClicks++; },
    onStop: () => { stopClicks++; },
    onAdopt: () => {},
    adoptOpen: false,
  }));
  rendered.get('node-control-restart')?.onPress?.();
  rendered.get('node-control-stop')?.onPress?.();
  ck('NodeControlCard 在非只读态保持重启/停止按钮可见且正常触发回调',
    rendered.has('node-control-restart')
    && rendered.has('node-control-stop')
    && rendered.get('node-control-restart')?.disabled === false
    && rendered.get('node-control-stop')?.disabled === false
    && restartClicks === 1
    && stopClicks === 1);
}

// 2. NodeDescriptionCard canEdit=false (readOnly) vs canEdit=true rendering
{
  const cfg: any = { serverUrl: 'https://hub.example', token: 't', networkId: 'net_1' };
  const filledNode: any = { node_id: 'n_1', alias: 'qa-node', description: '负责实机验收', attrs_revision: 1 };
  const emptyNode: any = { node_id: 'n_2', alias: 'qa-node-empty', description: null, attrs_revision: 0 };

  rendered.clear();
  renderToStaticMarkup(h(NodeDescriptionCard, {
    cfg,
    node: filledNode,
    canEdit: false,
    desktopOverview: true,
    onSaved: () => {},
  }));
  const filledReadOnlyHidden = !rendered.has('node-description-edit');

  rendered.clear();
  renderToStaticMarkup(h(NodeDescriptionCard, {
    cfg,
    node: emptyNode,
    canEdit: false,
    desktopOverview: true,
    onSaved: () => {},
  }));
  const emptyReadOnlyHidden = !rendered.has('node-description-edit');

  rendered.clear();
  renderToStaticMarkup(h(NodeDescriptionCard, {
    cfg,
    node: filledNode,
    canEdit: true,
    desktopOverview: true,
    onSaved: () => {},
  }));
  const writableVisible = rendered.has('node-description-edit');

  ck('NodeDescriptionCard 在 canEdit=false（readOnly）时（空态与有正文态）均隐藏 node-description-edit 且零写请求；非只读正常显示编辑入口',
    filledReadOnlyHidden && emptyReadOnlyHidden && writableVisible && putNodeAttrsCalls === 0);
}

// 3. NodeDetailScreen & NodeDescriptionCard fail-closed source guards
{
  const screenSrc = readFileSync(join(import.meta.dir, 'NodeDetailScreen.tsx'), 'utf8');
  const descSrc = readFileSync(join(import.meta.dir, 'NodeDescriptionCard.tsx'), 'utf8');

  ck('NodeDetailScreen 在 readOnly=true 时双重 fail-closed：隐藏节点操作与职责编辑，并拦截执行入口、确认弹窗与 MCP 重启回调',
    screenSrc.includes('if (readOnly || !pendingAction || !node || actionBusy) return;')
    && screenSrc.includes('canEdit={!readOnly}')
    && screenSrc.includes('{!readOnly && control ? (')
    && screenSrc.includes("onRestart={() => { if (readOnly) return; setPendingAction('restart_node'); }}")
    && screenSrc.includes("onStop={() => { if (readOnly) return; setPendingAction('stop_node'); }}")
    && screenSrc.includes('canRestart={!readOnly && control?.restart.enabled === true}')
    && screenSrc.includes('visible={!!pendingAction && !readOnly}'));

  ck('NodeDescriptionCard 在 openEditor 与 save 入口具备 !p.canEdit fail-closed 守卫',
    descSrc.includes('if (!p.canEdit) return;')
    && descSrc.includes('if (!p.canEdit || busy || tooLong) return;'));
}

// 4. node-control-stop WCAG AA contrast across all 5 themes × light/dark × white points
{
  const failures: string[] = [];
  for (const style of THEME_STYLE_IDS) {
    for (const mode of ['light', 'dark'] as const) {
      const palette = resolvePalette(mode, style, DEFAULT_WHITE_POINT);
      const stopVisual = nodeActionVisual(palette, 'caution');
      const onCard = contrast(stopVisual.textColor, stopVisual.backgroundColor);
      const onBg = contrast(stopVisual.textColor, palette.bg);
      const onHover = contrast(stopVisual.textColor, palette.inputBg);
      const floor = mode === 'light' ? 5.0 : 4.5;
      if (onCard < floor) failures.push(`${style}/${mode} card=${onCard.toFixed(2)}`);
      if (onBg < floor) failures.push(`${style}/${mode} bg=${onBg.toFixed(2)}`);
      if (onHover < floor) failures.push(`${style}/${mode} hover=${onHover.toFixed(2)}`);
    }
  }
  ck('默认白点下全部 5 套主题 × 浅/深色 node-control-stop 在按钮白底/页面底/悬停态均 ≥ 5.0:1（深色 ≥ 4.5:1）',
    failures.length === 0, failures.join('; '));

  const whitePoints: WhitePointRgb[] = [
    { r: 255, g: 245, b: 232 },
    { r: 232, g: 244, b: 255 },
    { r: 180, g: 180, b: 180 },
    { r: 255, g: 180, b: 180 },
    { r: 180, g: 255, b: 180 },
    { r: 180, g: 180, b: 255 },
  ];
  const wpFailures: string[] = [];
  for (const wp of whitePoints) {
    for (const style of THEME_STYLE_IDS) {
      for (const mode of ['light', 'dark'] as const) {
        const palette = resolvePalette(mode, style, wp);
        const stopVisual = nodeActionVisual(palette, 'caution');
        const onCard = contrast(stopVisual.textColor, stopVisual.backgroundColor);
        const onBg = contrast(stopVisual.textColor, palette.bg);
        if (onCard < 4.5) wpFailures.push(`${style}/${mode} (${wp.r},${wp.g},${wp.b}) card=${onCard.toFixed(2)}`);
        if (onBg < 4.5) wpFailures.push(`${style}/${mode} (${wp.r},${wp.g},${wp.b}) bg=${onBg.toFixed(2)}`);
      }
    }
  }
  ck('自定义白点（含极值 [180..255]^3）下全部 5 套主题 × 浅/深色 node-control-stop 均满足 WCAG AA（≥ 4.5:1）',
    wpFailures.length === 0, wpFailures.slice(0, 8).join('; '));

  // Verify live light/dark rendered NodeControlCard stop button textColor meets WCAG AA
  setThemeMode('light');
  setThemeStyle('neutral');
  resetThemeWhitePoint();
  const lightPalette = resolvePalette('light', 'neutral');
  const lightStop = nodeActionVisual(lightPalette, 'caution');
  setThemeMode('dark');
  setThemeStyle(DEFAULT_THEME_STYLE);
  const darkPalette = resolvePalette('dark', DEFAULT_THEME_STYLE);
  const darkStop = nodeActionVisual(darkPalette, 'caution');
  ck('实测浅色白底停止按钮 ≥ 5.0:1、深色停止按钮 ≥ 8.0:1',
    contrast(lightStop.textColor, lightStop.backgroundColor) >= 5.0
    && contrast(darkStop.textColor, darkStop.backgroundColor) >= 8.0);
}

console.log(`\nSUMMARY: ${pass}/${total} passed`);
if (pass !== total) process.exit(1);
