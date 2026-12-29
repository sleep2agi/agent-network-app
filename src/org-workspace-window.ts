// #6991 — Standalone desktop native window routing & lifecycle for the Organization workspace.
// Security: URL carries routing identifiers only (profileId/serverUrl/networkId/networkName) — never credentials.
import type { HubConfig } from './api';
import { currentWindowLabel, isTauriShell } from './window-shell';
import { settingsWindowTheme } from './desktop-settings-window';
import { closeWebviewWindowForcefully } from './org-goal-window';

export const ORG_WORKSPACE_WINDOW_SIZE = { width: 1220, height: 820 } as const;
export const ORG_WORKSPACE_WINDOW_MIN = { width: 820, height: 580 } as const;
const ORG_WORKSPACE_LABEL_PREFIX = 'org-workspace-';

export type OrgWorkspaceWindowScope = {
  profileId?: string;
  serverUrl: string;
  networkId: string;
  networkName?: string;
};

export function orgWorkspaceWindowLabel(scope: Pick<OrgWorkspaceWindowScope, 'profileId' | 'serverUrl' | 'networkId'>): string {
  let hash = 5381;
  const key = JSON.stringify([scope.profileId ?? '', scope.serverUrl.replace(/\/+$/, ''), scope.networkId]);
  for (const ch of key) hash = ((hash << 5) + hash) ^ ch.charCodeAt(0);
  return `${ORG_WORKSPACE_LABEL_PREFIX}${(hash >>> 0).toString(16)}`;
}

export function orgWorkspaceWindowUrl(scope: OrgWorkspaceWindowScope): string {
  const params = new URLSearchParams({ orgWindow: '1', server: scope.serverUrl, network: scope.networkId });
  if (scope.profileId) params.set('profile', scope.profileId);
  if (scope.networkName) params.set('name', scope.networkName);
  return `/?${params.toString()}`;
}

export function readOrgWorkspaceWindow(search = typeof location === 'undefined' ? '' : location.search): OrgWorkspaceWindowScope | null {
  try {
    const q = new URLSearchParams(search);
    if (q.get('orgWindow')?.trim() !== '1') return null;
    const serverUrl = q.get('server')?.trim();
    const networkId = q.get('network')?.trim();
    if (!networkId || !serverUrl || !/^https?:\/\//i.test(serverUrl)) return null;
    const profileId = q.get('profile')?.trim() || undefined;
    const networkName = q.get('name')?.trim() || undefined;
    return {
      ...(profileId ? { profileId } : {}),
      serverUrl,
      networkId,
      ...(networkName ? { networkName } : {}),
    };
  } catch { return null; }
}

export function sameOrgWorkspaceCfg(a: HubConfig | null, b: HubConfig | null): boolean {
  if (!a || !b) return a === b;
  return (a.profileId ?? '') === (b.profileId ?? '')
    && a.serverUrl === b.serverUrl
    && a.token === b.token
    && (a.networkId ?? '') === (b.networkId ?? '')
    && (a.username ?? '') === (b.username ?? '');
}

export const canOpenOrgWorkspaceWindow = (): boolean =>
  isTauriShell() && !currentWindowLabel()?.startsWith(ORG_WORKSPACE_LABEL_PREFIX);

export async function openOrgWorkspaceWindow(scope: OrgWorkspaceWindowScope, title?: string): Promise<boolean> {
  if (!canOpenOrgWorkspaceWindow()) return false;
  try {
    const { WebviewWindow } = await import('@tauri-apps/api/webviewWindow');
    const label = orgWorkspaceWindowLabel(scope);
    const existing = await WebviewWindow.getByLabel(label);
    if (existing) {
      await existing.unminimize().catch(() => {});
      await existing.show();
      await existing.setFocus();
      return true;
    }
    const win = new WebviewWindow(label, {
      url: orgWorkspaceWindowUrl(scope),
      title: title || 'ANet',
      width: ORG_WORKSPACE_WINDOW_SIZE.width,
      height: ORG_WORKSPACE_WINDOW_SIZE.height,
      minWidth: ORG_WORKSPACE_WINDOW_MIN.width,
      minHeight: ORG_WORKSPACE_WINDOW_MIN.height,
      center: true,
      focus: true,
      resizable: true,
      decorations: true,
      titleBarStyle: 'overlay',
      hiddenTitle: true,
      theme: settingsWindowTheme(),
      dragDropEnabled: false,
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

export async function closeOrgWorkspaceWindow(): Promise<void> {
  if (!isTauriShell()) return;
  const { getCurrentWebviewWindow } = await import('@tauri-apps/api/webviewWindow');
  await closeWebviewWindowForcefully(getCurrentWebviewWindow());
}
