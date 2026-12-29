// #6989 — Standalone desktop native window routing & cross-window save sync for Org Goal editor.
// Security: URL and Tauri events carry routing identifiers & public OrgGoalDetail only — never credentials.
import { currentWindowLabel, isTauriShell } from './window-shell';
import { settingsWindowTheme } from './desktop-settings-window';
import { sameServer } from './image-window-model';
import type { OrgGoalDetail } from './org-goals';

export const ORG_GOAL_WINDOW_SIZE = { width: 1080, height: 760 } as const;
export const ORG_GOAL_WINDOW_MIN = { width: 760, height: 540 } as const;
export const ORG_GOAL_SAVED_EVENT = 'anet-org-goal-saved';

export type OrgGoalWindowScope = {
  profileId?: string;
  serverUrl: string;
  networkId: string;
  scopeId: string;
  scopeName: string;
};

export type OrgGoalSavedEventPayload = {
  profileId?: string;
  serverUrl: string;
  networkId: string;
  scopeId: string;
  from: string;
  detail: OrgGoalDetail;
};

export function orgGoalWindowLabel(scope: Pick<OrgGoalWindowScope, 'profileId' | 'serverUrl' | 'networkId' | 'scopeId'>): string {
  let hash = 5381;
  const key = JSON.stringify([scope.profileId ?? '', scope.serverUrl.replace(/\/+$/, ''), scope.networkId, scope.scopeId]);
  for (const ch of key) hash = ((hash << 5) + hash) ^ ch.charCodeAt(0);
  return `org-goal-${(hash >>> 0).toString(16)}`;
}

export function orgGoalWindowUrl(scope: OrgGoalWindowScope): string {
  const params = new URLSearchParams({ orgGoal: scope.scopeId, server: scope.serverUrl, network: scope.networkId, name: scope.scopeName });
  if (scope.profileId) params.set('profile', scope.profileId);
  return `/?${params.toString()}`;
}

export function readOrgGoalWindow(search = typeof location === 'undefined' ? '' : location.search): OrgGoalWindowScope | null {
  try {
    const q = new URLSearchParams(search);
    const scopeId = q.get('orgGoal')?.trim();
    const serverUrl = q.get('server')?.trim();
    const networkId = q.get('network')?.trim();
    if (!scopeId || !networkId || !serverUrl || !/^https?:\/\//i.test(serverUrl)) return null;
    const profileId = q.get('profile')?.trim() || undefined;
    const scopeName = q.get('name')?.trim() || scopeId;
    return { ...(profileId ? { profileId } : {}), serverUrl, networkId, scopeId, scopeName };
  } catch { return null; }
}

export const canOpenOrgGoalWindow = (): boolean => isTauriShell() && !currentWindowLabel()?.startsWith('org-goal-');

export async function openOrgGoalWindow(scope: OrgGoalWindowScope, title?: string): Promise<boolean> {
  if (!canOpenOrgGoalWindow()) return false;
  try {
    const { WebviewWindow } = await import('@tauri-apps/api/webviewWindow');
    const label = orgGoalWindowLabel(scope);
    const existing = await WebviewWindow.getByLabel(label);
    if (existing) {
      await existing.unminimize().catch(() => {});
      await existing.show();
      await existing.setFocus();
      return true;
    }
    const win = new WebviewWindow(label, {
      url: orgGoalWindowUrl(scope),
      title: title || `${scope.scopeName} · ANet`,
      width: ORG_GOAL_WINDOW_SIZE.width, height: ORG_GOAL_WINDOW_SIZE.height,
      minWidth: ORG_GOAL_WINDOW_MIN.width, minHeight: ORG_GOAL_WINDOW_MIN.height,
      center: true, focus: true, resizable: true, decorations: true,
      titleBarStyle: 'overlay', hiddenTitle: true, theme: settingsWindowTheme(), dragDropEnabled: false,
    });
    return await new Promise<boolean>(resolve => {
      let settled = false;
      const done = (ok: boolean) => { if (!settled) { settled = true; clearTimeout(timer); resolve(ok); } };
      const timer = setTimeout(() => done(false), 6000);
      void win.once('tauri://created', () => done(true)).catch(() => done(false));
      void win.once('tauri://error', () => done(false)).catch(() => done(false));
    });
  } catch { return false; }
}

type CloseableWindow = {
  destroy?: () => Promise<void>;
  close?: () => Promise<void>;
};

export async function closeWebviewWindowForcefully(win: CloseableWindow): Promise<void> {
  if (typeof win.destroy === 'function') {
    try {
      await win.destroy();
      return;
    } catch {
      // Fall back to close() when destroy() is unavailable or rejected by the host.
    }
  }
  if (typeof win.close === 'function') {
    await win.close();
  }
}

export async function closeOrgGoalWindow(): Promise<void> {
  if (!isTauriShell()) return;
  const { getCurrentWebviewWindow } = await import('@tauri-apps/api/webviewWindow');
  await closeWebviewWindowForcefully(getCurrentWebviewWindow());
}

export async function emitOrgGoalWindowSaved(payload: Omit<OrgGoalSavedEventPayload, 'from'>): Promise<void> {
  if (!isTauriShell()) return;
  try {
    const { emit } = await import('@tauri-apps/api/event');
    await emit(ORG_GOAL_SAVED_EVENT, { ...payload, from: currentWindowLabel() ?? '' });
  } catch { /* best-effort cross-window notification */ }
}

export function parseOrgGoalSavedEvent(raw: unknown): OrgGoalSavedEventPayload | null {
  const r = raw as Record<string, unknown> | null;
  if (!r || typeof r !== 'object') return null;
  if (typeof r.serverUrl !== 'string' || !/^https?:\/\//i.test(r.serverUrl)) return null;
  if (typeof r.networkId !== 'string' || !r.networkId || typeof r.scopeId !== 'string' || !r.scopeId || typeof r.from !== 'string') return null;
  const d = r.detail as Record<string, unknown> | null;
  if (!d || typeof d !== 'object' || d.scope_id !== r.scopeId || d.network_id !== r.networkId) return null;
  const profileId = typeof r.profileId === 'string' && r.profileId ? r.profileId : undefined;
  return { ...(profileId ? { profileId } : {}), serverUrl: r.serverUrl, networkId: r.networkId, scopeId: r.scopeId, from: r.from, detail: d as unknown as OrgGoalDetail };
}

export function isMatchingOrgGoalSavedEvent(
  event: OrgGoalSavedEventPayload,
  me: { profileId?: string; serverUrl: string; networkId: string; myLabel?: string | null },
): boolean {
  if (me.myLabel && event.from === me.myLabel) return false;
  if ((event.profileId ?? '') !== (me.profileId ?? '')) return false;
  if (event.networkId !== me.networkId) return false;
  return sameServer(event.serverUrl, me.serverUrl);
}

export async function subscribeOrgGoalWindowSaved(handler: (payload: OrgGoalSavedEventPayload) => void): Promise<() => void> {
  if (!isTauriShell()) return () => {};
  try {
    const { listen } = await import('@tauri-apps/api/event');
    return await listen(ORG_GOAL_SAVED_EVENT, ev => {
      const parsed = parseOrgGoalSavedEvent(ev.payload);
      if (parsed) handler(parsed);
    });
  } catch { return () => {}; }
}
