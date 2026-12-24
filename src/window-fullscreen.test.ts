import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { mock } from 'bun:test';
import { createElement as h } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { setLanguagePreference, t } from './i18n';
import {
  createWindowFullscreenController,
  installWindowFullscreenListeners,
  isFullscreenToggleKeyEvent,
  isWindowFullscreenSupported,
  setWindowFullscreenSnapshotForTest,
  windowFullscreenShortcutLabel,
  type FullscreenBackend,
} from './window-fullscreen';

let passed = 0;
let total = 0;
const ck = (name: string, cond: boolean, detail = '') => {
  total++;
  if (cond) {
    passed++;
    console.log(`PASS: ${name}`);
  } else {
    console.log(`FAIL: ${name}${detail ? ` (${detail})` : ''}`);
  }
};

// ── 1. Pure keyboard shortcut matching ───────────────────────────────────────
ck('F11 matches on Windows/Linux', isFullscreenToggleKeyEvent({ key: 'F11', code: 'F11' }, false) === true);
ck('F11 matches on macOS', isFullscreenToggleKeyEvent({ key: 'F11', code: 'F11' }, true) === true);
ck('F11 ignored during IME composition', isFullscreenToggleKeyEvent({ key: 'F11', code: 'F11', isComposing: true }, false) === false);
ck('F11 ignored on key repeat', isFullscreenToggleKeyEvent({ key: 'F11', code: 'F11', repeat: true }, false) === false);
ck('F11 ignored when already defaultPrevented', isFullscreenToggleKeyEvent({ key: 'F11', code: 'F11', defaultPrevented: true }, false) === false);
ck('F11 with modifiers rejected', (
  !isFullscreenToggleKeyEvent({ key: 'F11', code: 'F11', ctrlKey: true }, false)
  && !isFullscreenToggleKeyEvent({ key: 'F11', code: 'F11', altKey: true }, false)
  && !isFullscreenToggleKeyEvent({ key: 'F11', code: 'F11', metaKey: true }, true)
  && !isFullscreenToggleKeyEvent({ key: 'F11', code: 'F11', shiftKey: true }, false)
));
ck('Ctrl+Cmd+F matches on macOS', isFullscreenToggleKeyEvent({ key: 'f', code: 'KeyF', ctrlKey: true, metaKey: true }, true) === true);
ck('Ctrl+Cmd+F (uppercase F) matches on macOS', isFullscreenToggleKeyEvent({ key: 'F', code: 'KeyF', ctrlKey: true, metaKey: true }, true) === true);
ck('Ctrl+Cmd+F does not match on Windows/Linux', isFullscreenToggleKeyEvent({ key: 'f', code: 'KeyF', ctrlKey: true, metaKey: true }, false) === false);
ck('Ctrl+Cmd+Shift+F rejected on macOS', isFullscreenToggleKeyEvent({ key: 'f', code: 'KeyF', ctrlKey: true, metaKey: true, shiftKey: true }, true) === false);
ck('Cmd+F / Ctrl+F (in-page find) never triggers fullscreen', (
  !isFullscreenToggleKeyEvent({ key: 'f', code: 'KeyF', metaKey: true }, true)
  && !isFullscreenToggleKeyEvent({ key: 'f', code: 'KeyF', ctrlKey: true }, false)
));
ck('Escape NEVER triggers fullscreen toggle (preserves modals/calls/drawers)', (
  !isFullscreenToggleKeyEvent({ key: 'Escape', code: 'Escape' }, false)
  && !isFullscreenToggleKeyEvent({ key: 'Escape', code: 'Escape' }, true)
));
ck('shortcut labels match platform', windowFullscreenShortcutLabel(false) === 'F11' && windowFullscreenShortcutLabel(true) === 'F11 / ⌃⌘F');

// ── 2. Controller state machine (Tauri / external OS sync / Web / error) ────
{
  let osFullscreen = false;
  let onResizeCb: (() => void) | null = null;
  let unsubscribed = false;
  const setCalls: boolean[] = [];
  const backend: FullscreenBackend = {
    supported: true,
    read: async () => osFullscreen,
    write: async next => {
      setCalls.push(next);
      osFullscreen = next;
    },
    subscribe: onSync => {
      onResizeCb = onSync;
      return () => {
        unsubscribed = true;
        onResizeCb = null;
      };
    },
  };
  const ctrl = createWindowFullscreenController(backend);
  const history: boolean[] = [];
  const stopSub = ctrl.subscribe(() => history.push(ctrl.getSnapshot()));
  const stopWatch = ctrl.start();

  ck('initial state is false', ctrl.getSnapshot() === false);
  const entered = await ctrl.toggle();
  ck('toggle enters fullscreen', entered === true && ctrl.getSnapshot() === true && setCalls.at(-1) === true);
  const exited = await ctrl.toggle();
  ck('second toggle exits fullscreen', exited === false && ctrl.getSnapshot() === false && setCalls.at(-1) === false);

  // Native macOS green button flips fullscreen externally -> onResized syncs store
  osFullscreen = true;
  onResizeCb?.();
  await new Promise(r => setTimeout(r, 10));
  ck('external OS resize syncs fullscreen=true into store', ctrl.getSnapshot() === true);
  const exitedAfterNative = await ctrl.toggle();
  ck('toggle after external native fullscreen exits cleanly', exitedAfterNative === false && ctrl.getSnapshot() === false && osFullscreen === false);

  stopWatch();
  ck('stopWatch disposes native resize listener', unsubscribed === true);
  stopSub();
  ck('subscriber notified on every transition', history.length >= 4);
}

// Error tolerance: failing backend never throws unhandled errors
{
  const failingBackend: FullscreenBackend = {
    supported: true,
    read: async () => { throw new Error('denied'); },
    write: async () => { throw new Error('denied'); },
    subscribe: () => () => {},
  };
  const ctrl = createWindowFullscreenController(failingBackend);
  const res = await ctrl.toggle();
  ck('backend error handled safely without throwing', res === false && ctrl.getSnapshot() === false);
}

// Mobile native platforms are no-op & unsupported
ck('iOS native reports fullscreen unsupported', isWindowFullscreenSupported('ios') === false);
ck('Android native reports fullscreen unsupported', isWindowFullscreenSupported('android') === false);

// ── 3. Global capture keydown wiring & Web DOM fallback ─────────────────────
{
  let domFullscreenEl: unknown = null;
  let reqCount = 0;
  let exitCount = 0;
  const listeners: Record<string, Array<{ fn: (ev: any) => void; capture: boolean }>> = {};
  const fakeDoc = {
    fullscreenEnabled: true,
    get fullscreenElement() { return domFullscreenEl; },
    documentElement: {
      requestFullscreen: async () => {
        reqCount++;
        domFullscreenEl = fakeDoc.documentElement;
        listeners.fullscreenchange?.forEach(l => l.fn({}));
      },
    },
    exitFullscreen: async () => {
      exitCount++;
      domFullscreenEl = null;
      listeners.fullscreenchange?.forEach(l => l.fn({}));
    },
    addEventListener: (type: string, fn: (ev: any) => void, capture = false) => {
      (listeners[type] ??= []).push({ fn, capture: Boolean(capture) });
    },
    removeEventListener: (type: string, fn: (ev: any) => void, capture = false) => {
      listeners[type] = (listeners[type] ?? []).filter(l => !(l.fn === fn && l.capture === Boolean(capture)));
    },
  };

  let shortcutCapturing = false;
  const teardown = installWindowFullscreenListeners('web', {
    doc: fakeDoc as any,
    mac: false,
    tauri: false,
    isShortcutCaptureActive: () => shortcutCapturing,
  });

  ck('keydown registered in capture phase', (listeners.keydown ?? []).some(l => l.capture === true));

  // Pressing F11 while focus is in an input still toggles fullscreen
  let prevented = false;
  listeners.keydown[0].fn({
    key: 'F11',
    code: 'F11',
    target: { tagName: 'INPUT' },
    preventDefault: () => { prevented = true; },
  });
  await new Promise(r => setTimeout(r, 10));
  ck('F11 calls preventDefault and enters Web DOM fullscreen', prevented === true && reqCount === 1 && domFullscreenEl === fakeDoc.documentElement);

  // Pressing Escape does NOT call preventDefault or exit via our handler
  let escPrevented = false;
  listeners.keydown[0].fn({
    key: 'Escape',
    code: 'Escape',
    preventDefault: () => { escPrevented = true; },
  });
  await new Promise(r => setTimeout(r, 10));
  ck('Escape is NOT intercepted by fullscreen listener', escPrevented === false && exitCount === 0);

  // Pressing F11 while recording a shortcut does NOT toggle
  shortcutCapturing = true;
  let capturePrevented = false;
  listeners.keydown[0].fn({
    key: 'F11',
    code: 'F11',
    preventDefault: () => { capturePrevented = true; },
  });
  await new Promise(r => setTimeout(r, 10));
  ck('F11 skipped while recording custom shortcut', capturePrevented === false && exitCount === 0);

  // Pressing F11 again exits Web DOM fullscreen
  shortcutCapturing = false;
  let prevented2 = false;
  listeners.keydown[0].fn({
    key: 'F11',
    code: 'F11',
    preventDefault: () => { prevented2 = true; },
  });
  await new Promise(r => setTimeout(r, 10));
  ck('second F11 exits Web DOM fullscreen', prevented2 === true && exitCount === 1 && domFullscreenEl === null);

  teardown();
  ck('teardown removes keydown and fullscreenchange listeners', (listeners.keydown ?? []).length === 0 && (listeners.fullscreenchange ?? []).length === 0);
}

// ── 4. Tauri capabilities permissions gate ──────────────────────────────────
const capabilities = JSON.parse(readFileSync(new URL('../src-tauri/capabilities/default.json', import.meta.url), 'utf8')) as {
  permissions: unknown[];
};
ck('capabilities/default.json allows core:window:allow-is-fullscreen', capabilities.permissions.includes('core:window:allow-is-fullscreen'));
ck('capabilities/default.json allows core:window:allow-set-fullscreen', capabilities.permissions.includes('core:window:allow-set-fullscreen'));

// ── 5. WinTitleBar & MacTitleStrip auto-hide in fullscreen & restore on exit ─
function host({ children, testID }: any) {
  return h('div', testID ? { 'data-testid': testID } : null, typeof children === 'function' ? children({ pressed: false, hovered: false }) : children ?? null);
}
mock.module('react-native', () => ({ Platform: { OS: 'web' }, View: host, Pressable: host }));
mock.module('./ui-text', () => ({ Text: host }));
const { default: WinTitleBar } = await import('./win-title-bar');
const { default: MacTitleStrip } = await import('./mac-title-strip');

const g = globalThis as any;
const prevTauri = g.__TAURI_INTERNALS__;
const prevNav = Object.getOwnPropertyDescriptor(globalThis, 'navigator');
try {
  g.__TAURI_INTERNALS__ = { metadata: { currentWindow: { label: 'main' } } };
  Object.defineProperty(globalThis, 'navigator', { value: { platform: 'Win32', userAgent: 'Windows' }, configurable: true, writable: true });

  setWindowFullscreenSnapshotForTest(false);
  ck('Windows normal mode renders WinTitleBar', renderToStaticMarkup(h(WinTitleBar)).includes('win-title-bar'));
  setWindowFullscreenSnapshotForTest(true);
  ck('Windows fullscreen hides WinTitleBar completely', renderToStaticMarkup(h(WinTitleBar)) === '');
  setWindowFullscreenSnapshotForTest(false);
  ck('Windows exiting fullscreen restores WinTitleBar', renderToStaticMarkup(h(WinTitleBar)).includes('win-title-bar'));

  Object.defineProperty(globalThis, 'navigator', { value: { platform: 'MacIntel', userAgent: 'Macintosh' }, configurable: true, writable: true });
  setWindowFullscreenSnapshotForTest(false);
  ck('macOS normal mode renders MacTitleStrip', renderToStaticMarkup(h(MacTitleStrip)).includes('mac-title-strip'));
  setWindowFullscreenSnapshotForTest(true);
  ck('macOS fullscreen hides MacTitleStrip completely', renderToStaticMarkup(h(MacTitleStrip)) === '');
  setWindowFullscreenSnapshotForTest(false);
  ck('macOS exiting fullscreen restores MacTitleStrip', renderToStaticMarkup(h(MacTitleStrip)).includes('mac-title-strip'));
} finally {
  setWindowFullscreenSnapshotForTest(false);
  if (prevTauri === undefined) delete g.__TAURI_INTERNALS__; else g.__TAURI_INTERNALS__ = prevTauri;
  if (prevNav) Object.defineProperty(globalThis, 'navigator', prevNav); else delete g.navigator;
}

// ── 6. App rail + Studio topbar wiring & bilingual i18n ─────────────────────
const appSrc = readFileSync(new URL('../App.tsx', import.meta.url), 'utf8').replace(/\r\n?/g, '\n');
const studioSrc = readFileSync(new URL('./StudioScreen.tsx', import.meta.url), 'utf8').replace(/\r\n?/g, '\n');
ck('App mounts WindowFullscreenBridge in root shell', appSrc.includes('<WindowFullscreenBridge />') && appSrc.includes('installWindowFullscreenListeners'));
ck('Desktop left rail exposes mouse fullscreen toggle button', appSrc.includes('testID="desktop-rail-fullscreen"') && appSrc.includes('toggleWindowFullscreen'));
ck('Studio topbar exposes mouse fullscreen toggle button', studioSrc.includes('testID="studio-fullscreen"') && studioSrc.includes('toggleWindowFullscreen'));

setLanguagePreference('zh');
ck('zh fullscreen enter/exit labels include shortcut', (
  t('nav.fullscreenEnter', { shortcut: 'F11' }) === '全屏 (F11)'
  && t('nav.fullscreenExit', { shortcut: 'F11' }) === '退出全屏 (F11)'
));
setLanguagePreference('en');
ck('en fullscreen enter/exit labels include shortcut', (
  t('nav.fullscreenEnter', { shortcut: 'F11' }) === 'Fullscreen (F11)'
  && t('nav.fullscreenExit', { shortcut: 'F11' }) === 'Exit fullscreen (F11)'
));
setLanguagePreference('system');

console.log(`\nwindow-fullscreen: ${passed}/${total} passed`);
assert.equal(passed, total);
