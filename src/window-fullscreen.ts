// Chrome-style F11 (and macOS Ctrl+Cmd+F) fullscreen state store and platform bridge.
//
// - Tauri desktop shell: toggles real OS window fullscreen via `@tauri-apps/api/window`
//   (`isFullscreen` / `setFullscreen`) and stays bidirectionally synced via `onResized`
//   (so macOS native green traffic-light fullscreen toggles update our UI immediately).
// - Web browser: falls back to the DOM Fullscreen API (`requestFullscreen` / `exitFullscreen`
//   + `fullscreenchange`).
// - Mobile native (`Platform.OS !== 'web'`): silently no-op.
//
// Security/UX boundary: NEVER intercept `Escape` globally so modals, dropdowns, voice calls,
// and Studio drawers keep their own Esc handling.
import { useSyncExternalStore } from 'react';
import { isMacKeyboard, shortcutCaptureActive } from './shortcuts-store';
import { isTauriShell } from './window-shell';

export type FullscreenKeyEventLike = {
  key?: string;
  code?: string;
  ctrlKey?: boolean;
  metaKey?: boolean;
  altKey?: boolean;
  shiftKey?: boolean;
  isComposing?: boolean;
  repeat?: boolean;
  defaultPrevented?: boolean;
};

export type FullscreenBackend = {
  readonly supported: boolean;
  read: () => Promise<boolean>;
  write: (next: boolean) => Promise<void>;
  subscribe?: (onSync: () => void) => (() => void) | Promise<() => void>;
};

export type FullscreenController = {
  readonly supported: boolean;
  getSnapshot: () => boolean;
  subscribe: (listener: () => void) => () => void;
  sync: () => Promise<boolean>;
  setFullscreen: (next: boolean) => Promise<boolean>;
  toggle: () => Promise<boolean>;
  start: () => () => void;
  setSnapshotForTest: (next: boolean) => void;
};

/** Pure matcher for Chrome-style F11 and macOS Ctrl+Cmd+F. Never matches Escape. */
export function isFullscreenToggleKeyEvent(event: FullscreenKeyEventLike, mac: boolean): boolean {
  if (event.defaultPrevented || event.isComposing || event.repeat) return false;
  const key = event.key ?? '';
  const code = event.code ?? '';
  if (key === 'F11' || code === 'F11') {
    return !event.ctrlKey && !event.metaKey && !event.altKey && !event.shiftKey;
  }
  if (mac && event.metaKey && event.ctrlKey && !event.altKey && !event.shiftKey) {
    return code === 'KeyF' || key.toLowerCase() === 'f';
  }
  return false;
}

export function windowFullscreenShortcutLabel(mac: boolean): string {
  return mac ? 'F11 / ⌃⌘F' : 'F11';
}

export function createWindowFullscreenController(backend: FullscreenBackend): FullscreenController {
  let state = false;
  const listeners = new Set<() => void>();
  let syncing: Promise<boolean> | null = null;
  let resyncQueued = false;
  let toggling: Promise<boolean> | null = null;

  const setState = (next: boolean) => {
    if (state === next) return;
    state = next;
    listeners.forEach(fn => {
      try { fn(); } catch { /* listener error must not break store */ }
    });
  };

  const sync = (): Promise<boolean> => {
    if (!backend.supported) return Promise.resolve(false);
    if (syncing) {
      resyncQueued = true;
      return syncing;
    }
    const run = async (): Promise<boolean> => {
      try {
        const current = Boolean(await backend.read());
        setState(current);
      } catch {
        // Keep last known state if IPC/DOM read is denied.
      }
      return state;
    };
    syncing = run().finally(() => {
      syncing = null;
      if (resyncQueued) {
        resyncQueued = false;
        void sync();
      }
    });
    return syncing;
  };

  const setFullscreen = async (next: boolean): Promise<boolean> => {
    if (!backend.supported) return false;
    try {
      await backend.write(next);
      // Confirm real state from backend when available so OS rejections don't drift UI.
      try {
        const confirmed = Boolean(await backend.read());
        setState(confirmed);
      } catch {
        setState(next);
      }
    } catch {
      // Ignore permission / user-gesture denials without throwing unhandled rejections.
    }
    return state;
  };

  const toggle = (): Promise<boolean> => {
    if (!backend.supported) return Promise.resolve(false);
    if (toggling) return toggling;
    toggling = (async () => {
      const current = await sync();
      return setFullscreen(!current);
    })().finally(() => {
      toggling = null;
    });
    return toggling;
  };

  const start = (): (() => void) => {
    if (!backend.supported) return () => {};
    let alive = true;
    let disposeBackend: (() => void) | null = null;
    void sync();
    if (backend.subscribe) {
      try {
        const maybe = backend.subscribe(() => {
          if (alive) void sync();
        });
        if (typeof maybe === 'function') {
          disposeBackend = maybe;
        } else if (maybe && typeof maybe.then === 'function') {
          void maybe.then(fn => {
            if (!alive) {
              try { fn(); } catch { /* ignore */ }
            } else {
              disposeBackend = fn;
            }
          }).catch(() => {});
        }
      } catch {
        // Ignore subscribe failure
      }
    }
    return () => {
      alive = false;
      const fn = disposeBackend;
      disposeBackend = null;
      if (fn) {
        try { fn(); } catch { /* ignore */ }
      }
    };
  };

  return {
    get supported() { return backend.supported; },
    getSnapshot: () => state,
    subscribe: listener => {
      listeners.add(listener);
      return () => { listeners.delete(listener); };
    },
    sync,
    setFullscreen,
    toggle,
    start,
    setSnapshotForTest: next => setState(next),
  };
}

type FullscreenDocLike = {
  fullscreenEnabled?: boolean;
  webkitFullscreenEnabled?: boolean;
  fullscreenElement?: unknown;
  webkitFullscreenElement?: unknown;
  documentElement?: {
    requestFullscreen?: () => Promise<void> | void;
    webkitRequestFullscreen?: () => Promise<void> | void;
  };
  exitFullscreen?: () => Promise<void> | void;
  webkitExitFullscreen?: () => Promise<void> | void;
  addEventListener?: (type: string, listener: (ev: any) => void, capture?: boolean) => void;
  removeEventListener?: (type: string, listener: (ev: any) => void, capture?: boolean) => void;
};

function getGlobalDoc(): FullscreenDocLike | null {
  return (globalThis as { document?: FullscreenDocLike }).document ?? null;
}

function webDocSupportsFullscreen(doc: FullscreenDocLike | null): boolean {
  if (!doc) return false;
  if (doc.fullscreenEnabled === false && !doc.webkitFullscreenEnabled) return false;
  const el = doc.documentElement;
  return Boolean(
    doc.fullscreenEnabled
    || doc.webkitFullscreenEnabled
    || typeof el?.requestFullscreen === 'function'
    || typeof el?.webkitRequestFullscreen === 'function',
  );
}

function createWebDomBackend(doc: FullscreenDocLike | null): FullscreenBackend {
  const supported = webDocSupportsFullscreen(doc);
  return {
    supported,
    read: async () => Boolean(doc?.fullscreenElement || doc?.webkitFullscreenElement),
    write: async next => {
      if (!doc) return;
      if (next) {
        const el = doc.documentElement;
        if (typeof el?.requestFullscreen === 'function') await el.requestFullscreen();
        else if (typeof el?.webkitRequestFullscreen === 'function') await el.webkitRequestFullscreen();
      } else if (doc.fullscreenElement || doc.webkitFullscreenElement) {
        if (typeof doc.exitFullscreen === 'function') await doc.exitFullscreen();
        else if (typeof doc.webkitExitFullscreen === 'function') await doc.webkitExitFullscreen();
      }
    },
    subscribe: onSync => {
      if (!doc?.addEventListener || !doc.removeEventListener) return () => {};
      doc.addEventListener('fullscreenchange', onSync);
      doc.addEventListener('webkitfullscreenchange', onSync);
      return () => {
        doc.removeEventListener?.('fullscreenchange', onSync);
        doc.removeEventListener?.('webkitfullscreenchange', onSync);
      };
    },
  };
}

function createTauriBackend(): FullscreenBackend {
  return {
    supported: true,
    read: async () => {
      const { getCurrentWindow } = await import('@tauri-apps/api/window');
      return Boolean(await getCurrentWindow().isFullscreen());
    },
    write: async next => {
      const { getCurrentWindow } = await import('@tauri-apps/api/window');
      await getCurrentWindow().setFullscreen(next);
    },
    subscribe: async onSync => {
      const { getCurrentWindow } = await import('@tauri-apps/api/window');
      return getCurrentWindow().onResized(() => { onSync(); });
    },
  };
}

const NOOP_BACKEND: FullscreenBackend = {
  supported: false,
  read: async () => false,
  write: async () => {},
};

// Shared reactive state for React components (WinTitleBar, MacTitleStrip, rail button, Studio topbar).
let activeState = false;
const storeListeners = new Set<() => void>();
let activeController: FullscreenController | null = null;

function setSharedState(next: boolean) {
  if (activeState === next) return;
  activeState = next;
  storeListeners.forEach(fn => {
    try { fn(); } catch { /* ignore */ }
  });
}

function resolveRuntimeBackend(platformOS: string, opts?: { doc?: FullscreenDocLike | null; tauri?: boolean }): FullscreenBackend {
  if (platformOS !== 'web') return NOOP_BACKEND;
  const inTauri = opts?.tauri ?? isTauriShell();
  if (inTauri) return createTauriBackend();
  const doc = opts?.doc !== undefined ? opts.doc : getGlobalDoc();
  return createWebDomBackend(doc);
}

export function isWindowFullscreenSupported(platformOS: string = 'web'): boolean {
  if (platformOS !== 'web') return false;
  if (isTauriShell()) return true;
  return webDocSupportsFullscreen(getGlobalDoc());
}

export function getWindowFullscreen(): boolean {
  return activeState;
}

export function subscribeWindowFullscreen(listener: () => void): () => void {
  storeListeners.add(listener);
  return () => { storeListeners.delete(listener); };
}

export function useWindowFullscreen(): boolean {
  return useSyncExternalStore(subscribeWindowFullscreen, getWindowFullscreen, getWindowFullscreen);
}

function ensureRuntimeController(platformOS: string): FullscreenController {
  if (activeController) return activeController;
  const ctrl = createWindowFullscreenController(resolveRuntimeBackend(platformOS));
  ctrl.subscribe(() => setSharedState(ctrl.getSnapshot()));
  activeController = ctrl;
  return ctrl;
}

export function toggleWindowFullscreen(platformOS: string = 'web'): Promise<boolean> {
  if (platformOS !== 'web') return Promise.resolve(false);
  return ensureRuntimeController(platformOS).toggle();
}

export function setWindowFullscreen(next: boolean, platformOS: string = 'web'): Promise<boolean> {
  if (platformOS !== 'web') return Promise.resolve(false);
  return ensureRuntimeController(platformOS).setFullscreen(next);
}

export function syncWindowFullscreen(platformOS: string = 'web'): Promise<boolean> {
  if (platformOS !== 'web') return Promise.resolve(false);
  return ensureRuntimeController(platformOS).sync();
}

export type InstallFullscreenOptions = {
  doc?: FullscreenDocLike | null;
  mac?: boolean;
  tauri?: boolean;
  isShortcutCaptureActive?: () => boolean;
};

/**
 * Mount once at the desktop/Web shell root: syncs native/DOM fullscreen state
 * and registers the capture-phase F11 (+ macOS Ctrl+Cmd+F) keyboard shortcut.
 */
export function installWindowFullscreenListeners(
  platformOS: string = 'web',
  options?: InstallFullscreenOptions,
): () => void {
  if (platformOS !== 'web') return () => {};
  const backend = resolveRuntimeBackend(platformOS, options);
  if (!backend.supported) return () => {};

  const ctrl = createWindowFullscreenController(backend);
  const prevController = activeController;
  activeController = ctrl;
  const stopSub = ctrl.subscribe(() => setSharedState(ctrl.getSnapshot()));
  const stopBackend = ctrl.start();

  const doc = options?.doc !== undefined ? options.doc : getGlobalDoc();
  const mac = options?.mac ?? isMacKeyboard();
  const checkCapturing = options?.isShortcutCaptureActive ?? shortcutCaptureActive;

  const onKeyDown = (event: FullscreenKeyEventLike & { preventDefault?: () => void }) => {
    if (checkCapturing()) return;
    if (!isFullscreenToggleKeyEvent(event, mac)) return;
    event.preventDefault?.();
    void ctrl.toggle();
  };

  doc?.addEventListener?.('keydown', onKeyDown, true);

  return () => {
    doc?.removeEventListener?.('keydown', onKeyDown, true);
    stopBackend();
    stopSub();
    if (activeController === ctrl) {
      activeController = prevController;
    }
  };
}

/** Test-only helper for deterministic title-bar hide/restore verification. */
export function setWindowFullscreenSnapshotForTest(next: boolean): void {
  setSharedState(next);
}
