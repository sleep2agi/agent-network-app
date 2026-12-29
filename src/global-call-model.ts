// #6997 — Pure model for global persistent voice call hosting (zero RN/Tauri imports).
import type { HubConfig } from './api';
import type { LiveView } from './call-session';

export interface GlobalCallTarget {
  cfg: HubConfig;
  alias: string;
  nodeId: string;
  networkId?: string | null;
  since: number;
}

export interface GlobalCallSnapshot {
  target: GlobalCallTarget;
  mounted: boolean;
  minimized: boolean;
  view: LiveView;
}

export interface GlobalCallSwitchRequest {
  currentAlias: string;
  targetAlias: string;
  onConfirm: () => void;
  onCancel?: () => void;
}

export function sameCallAccount(a: HubConfig, b: HubConfig): boolean {
  return a.serverUrl === b.serverUrl && a.profileId === b.profileId
    && a.username === b.username && a.networkId === b.networkId && a.token === b.token;
}

export function isSameCallTarget(active: GlobalCallTarget, cfg: HubConfig, alias: string, nodeId?: string | null): boolean {
  if (!sameCallAccount(active.cfg, cfg) || active.alias !== alias) return false;
  return !(nodeId && active.nodeId && active.nodeId !== nodeId);
}

export function detectCallSwitchConflict(
  active: GlobalCallSnapshot | null,
  cfg: HubConfig,
  alias: string,
  nodeId?: string | null,
): { currentAlias: string; currentNodeId: string } | null {
  if (!active || active.target.since <= 0 || !sameCallAccount(active.target.cfg, cfg)) return null;
  if (isSameCallTarget(active.target, cfg, alias, nodeId)) return null;
  return { currentAlias: active.target.alias, currentNodeId: active.target.nodeId };
}

export function shouldShowFloatingCallPill(
  active: GlobalCallSnapshot | null,
  route: { screen: string; alias?: string | null },
): boolean {
  if (!active || active.target.since <= 0) return false;
  if (active.minimized || !active.mounted) return true;
  return route.screen !== 'chat' || route.alias !== active.target.alias;
}
