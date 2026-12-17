// Native webview scale is per-window. Keep it independent of text size, density and OS scaling.
export const ZOOM_KEY = 'anet_desktop_zoom_v1';
export const ZOOM_MIN = 80;
export const ZOOM_MAX = 150;
export type ZoomAction = 'in' | 'out' | 'reset';
export const zoomPercent = (raw: string | null) => {
  const n = Number(raw);
  return Number.isInteger(n) && n >= ZOOM_MIN && n <= ZOOM_MAX && n % 10 === 0 ? n : 100;
};

type Keystroke = Pick<KeyboardEvent, 'key' | 'code' | 'metaKey' | 'ctrlKey' | 'shiftKey' | 'altKey' | 'isComposing' | 'defaultPrevented'>;
export function zoomShortcut(event: Keystroke, mac: boolean): ZoomAction | null {
  if (event.isComposing || event.defaultPrevented || event.altKey
    || (mac ? !event.metaKey || event.ctrlKey : !event.ctrlKey || event.metaKey)) return null;
  if (event.key === '+' || event.key === '=' || event.code === 'NumpadAdd') return 'in';
  if (event.shiftKey) return null;
  if (event.key === '-' || event.code === 'NumpadSubtract') return 'out';
  if (event.key === '0') return 'reset';
  return null;
}

type ZoomState = { percent: number; error: 'apply' | 'store' | null; notice: number };

export function createDesktopZoom(apply: (factor: number) => Promise<void>, save: (percent: number) => void) {
  let state: ZoomState = { percent: 100, error: null, notice: 0 };
  let desired = 100;
  let pending = false;
  let revision = 0;
  let local = false;
  const listeners = new Set<() => void>();
  function publish(percent: number, error: ZoomState['error'], announce: boolean) {
    state = { percent, error, notice: state.notice + Number(announce) };
    for (const listener of listeners) listener();
  }

  // Serialize native calls. Rapid keys build on the last requested scale; a delayed
  // completion cannot overwrite a newer choice or echo another window's change.
  async function request(next: number, persist: boolean) {
    desired = next;
    local = persist;
    revision++;
    if (pending) return;
    pending = true;
    try {
      for (;;) {
        const id = revision;
        const percent = desired;
        const mine = local;
        let error: ZoomState['error'] = null;
        try {
          if (percent !== state.percent) await apply(percent / 100);
        } catch {
          if (revision !== id) continue;
          desired = state.percent;
          publish(state.percent, 'apply', true);
          break;
        }
        if (revision === id && mine) {
          try { save(percent); } catch { error = 'store'; }
        }
        publish(percent, error, mine && revision === id);
        if (revision === id) break;
      }
    } finally {
      pending = false;
    }
  }
  return {
    snapshot: () => state,
    subscribe: (listener: () => void) => {
      listeners.add(listener);
      return () => { listeners.delete(listener); };
    },
    restore: (raw: string | null) => request(zoomPercent(raw), false),
    change: (action: ZoomAction) => request(action === 'reset' ? 100 :
      Math.max(ZOOM_MIN, Math.min(ZOOM_MAX, desired + (action === 'in' ? 10 : -10))), true),
  };
}

export const desktopZoom = createDesktopZoom(async factor => {
  const { getCurrentWebview } = await import('@tauri-apps/api/webview');
  await getCurrentWebview().setZoom(factor);
}, percent => localStorage.setItem(ZOOM_KEY, String(percent)));

export function connectZoom(mac: boolean, capturing: () => boolean) {
  const restore = () => {
    try { void desktopZoom.restore(localStorage.getItem(ZOOM_KEY)); } catch { /* private storage */ }
  };
  const onStorage = (event: StorageEvent) => {
    // Read the current value so a queued, older event cannot roll this window back.
    if (event.key === ZOOM_KEY || event.key === null) restore();
  };
  const onKey = (event: KeyboardEvent) => {
    if (capturing()) return;
    const action = zoomShortcut(event, mac);
    if (!action) return;
    event.preventDefault();
    event.stopPropagation();
    void desktopZoom.change(action);
  };
  window.addEventListener('storage', onStorage);
  window.addEventListener('keydown', onKey, true);
  restore();
  return () => {
    window.removeEventListener('storage', onStorage);
    window.removeEventListener('keydown', onKey, true);
  };
}
