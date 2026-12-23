import assert from 'node:assert/strict';
import { mock } from 'bun:test';
import { createElement as h } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { colors, setThemeMode, setThemeStyle, themeMode } from './theme';
import { studioPalette } from './studio-palette';
import {
  getActiveStudioChromePalette, onActiveStudioChromeChange, setActiveStudioChromePalette,
} from './studio-appearance';
import { applyWindowBackground, hexToRgb } from './window-background';

// Render the actual root, title and control glyphs with a minimal native host.
const styles = new Map<string, Record<string, unknown>>();
function host({ children, testID, accessibilityLabel, style }: any) {
  const state = { pressed: false, hovered: false };
  const value = typeof style === 'function' ? style(state) : style;
  const flat = Object.assign({}, ...[value].flat());
  const key = testID || accessibilityLabel || (children === 'ANet' ? 'title' : null);
  if (key) styles.set(key, flat);
  if (flat.width === 10 && flat.height === 1) styles.set('minus', flat);
  return typeof children === 'function' ? children(state) : children ?? null;
}
mock.module('react-native', () => ({ Platform: { OS: 'web' }, View: host, Pressable: host }));
mock.module('./ui-text', () => ({ Text: host }));
mock.module('./MobileWindowGlow', () => ({ default: () => null }));
mock.module('./glow-mode', () => ({ mobileGlowActive: () => false }));
const { default: Root } = await import('./window-glow-root');
const { default: Win } = await import('./win-title-bar');
const { default: Mac } = await import('./mac-title-strip');

const currentWindow = { label: 'main' };
const location = { search: '' };
const platform = { platform: 'Win32' };
const backgrounds: number[][] = [];
Object.defineProperty(globalThis, 'navigator', { value: platform, configurable: true });
Object.assign(globalThis, {
  window: globalThis,
  location,
  __TAURI_INTERNALS__: {
    metadata: { currentWindow },
    invoke: async (cmd: string, args: { color: number[] }) => {
      if (cmd === 'plugin:window|set_background_color') backgrounds.push(args.color);
    },
  },
});

function render() {
  styles.clear();
  renderToStaticMarkup(h(Root, { children: [h(Win, { key: 'win' }), h(Mac, { key: 'mac' })] }));
}
const bg = (key: string) => styles.get(key)?.backgroundColor;
const night = studioPalette('dark');
const day = studioPalette('light');
setThemeMode('light');
setThemeStyle('warm-glow');
assert.equal(getActiveStudioChromePalette(), null);
render();
assert.equal(bg('window-glow-root'), colors.bg);
assert.ok(styles.get('window-glow-root')?.backgroundImage);
assert.equal(bg('win-title-bar'), 'transparent');

const changes: (string | null)[] = [];
const stop = onActiveStudioChromeChange(() => {
  changes.push(getActiveStudioChromePalette()?.mode ?? null);
  render();
});
setActiveStudioChromePalette(night);
setActiveStudioChromePalette(night);
assert.equal(themeMode(), 'light');
assert.equal(bg('window-glow-root'), night.shellBg);
assert.equal(styles.get('window-glow-root')?.backgroundImage, undefined);
assert.equal(bg('win-title-bar'), night.shellBg);
assert.equal(styles.get('win-title-bar')?.height, 32);
assert.equal(styles.get('title')?.color, night.textSecondary);
assert.equal(bg('minus'), night.text);
await applyWindowBackground(themeMode());
assert.deepEqual(backgrounds.at(-1), hexToRgb(night.shellBg));

// A call from AppRoot that is still loading Tauri must use the latest surface.
const pending = applyWindowBackground(themeMode());
setActiveStudioChromePalette(day);
await pending;
assert.deepEqual(backgrounds.at(-1), hexToRgb(day.shellBg));
assert.equal(bg('win-title-bar'), day.shellBg);
assert.equal(bg('minus'), day.text);
setActiveStudioChromePalette(null);
assert.equal(bg('win-title-bar'), 'transparent');
assert.equal(bg('minus'), colors.textSecondary);
assert.equal(bg('window-glow-root'), colors.bg);
assert.ok(styles.get('window-glow-root')?.backgroundImage);
await applyWindowBackground(themeMode());
assert.deepEqual(backgrounds.at(-1), hexToRgb(colors.bg));
assert.deepEqual(changes, ['dark', 'light', null]);
stop();

for (const [label, query] of [['settings', ''], ['chat-123', ''], ['main', '?settings=1'], ['main', '?chat=abc']]) {
  currentWindow.label = label;
  location.search = query;
  setActiveStudioChromePalette(night);
  assert.equal(getActiveStudioChromePalette(), null);
}
platform.platform = 'MacIntel';
currentWindow.label = 'workspace-abc';
location.search = '?workspace=abc';
setActiveStudioChromePalette(night);
render();
assert.equal(bg('mac-title-strip'), night.shellBg);
assert.equal(styles.get('mac-title-strip')?.height, 28);
setActiveStudioChromePalette(null);
render();
assert.equal(bg('mac-title-strip'), 'transparent');
assert.equal(changes.length, 3, 'unsubscribed listeners stay quiet');
console.log('Studio title bar follows the local palette and restores the global surface');
