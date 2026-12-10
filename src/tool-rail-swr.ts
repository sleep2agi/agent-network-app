// #6071 — Lightweight in-memory SWR caches & pure keep-alive state helpers for
// ChatToolRail's 6 right-hand panels (Tasks / Schedules / Rules / Skills / Files / Logs).
//
// Strictly scoped by (serverUrl, profileId, networkId, node/alias), LRU-bounded,
// and registered with `clearSwrMemoryCaches()` so logout / account switch leaves zero residue.
import type {
  HubExternalScheduleEditIntent,
  HubNodeExternalSchedules,
  HubScheduledRun,
  HubScheduledTask,
  HubTask,
} from './api';
import type { NodeTaskGroups } from './node-task-groups';
import { hasUnsavedChanges } from './node-rules';
import type { Requirement } from './requirements-model';
import { registerClearMemoryCacheHook } from './swr-cache';

export type ChatToolKey = 'tasks' | 'schedules' | 'rules' | 'skills' | 'files' | 'logs';

export type SwrScopeCfg = {
  serverUrl: string;
  profileId?: string;
  networkId?: string;
};

const MAX_RAIL_REQ_SCOPES = 4;
const MAX_NODE_TASKS = 32;
const MAX_NODE_SCHEDULES = 32;
const MAX_NODE_RULES = 32;

function putLru<T>(map: Map<string, T>, key: string, value: T, cap: number): void {
  if (!key) return;
  map.delete(key);
  map.set(key, value);
  while (map.size > cap) {
    const oldest = map.keys().next().value;
    if (oldest !== undefined) map.delete(oldest);
    else break;
  }
}

function peekLru<T>(map: Map<string, T>, key: string, cap: number): T | null {
  if (!key) return null;
  const hit = map.get(key);
  if (hit === undefined) return null;
  putLru(map, key, hit, cap);
  return hit;
}

// ── 1. RailTasksPanel (项管需求列表) SWR ──
export function railTasksSwrKey(cfg: SwrScopeCfg): string {
  return `${cfg.serverUrl}|${cfg.profileId ?? ''}|${cfg.networkId ?? ''}`;
}

const railReqCache = new Map<string, { rows: Requirement[]; savedAt: number }>();

export function rememberRailRequirements(key: string, rows: readonly Requirement[], now = Date.now()): void {
  putLru(railReqCache, key, { rows: [...rows], savedAt: now }, MAX_RAIL_REQ_SCOPES);
}

export function peekRailRequirements(key: string): Requirement[] | null {
  const hit = peekLru(railReqCache, key, MAX_RAIL_REQ_SCOPES);
  return hit ? [...hit.rows] : null;
}

// ── 2. NodeTasksSection (派给它的消息任务) SWR ──
export function nodeTasksSwrKey(cfg: SwrScopeCfg, alias: string): string {
  return `${cfg.serverUrl}|${cfg.profileId ?? ''}|${cfg.networkId ?? ''}|${alias}`;
}

export type NodeTasksSwrSnapshot = { groups: NodeTaskGroups; fetchedAt: number };
const nodeTasksCache = new Map<string, NodeTasksSwrSnapshot>();

export function rememberNodeTasks(key: string, groups: NodeTaskGroups, fetchedAt = Date.now()): void {
  putLru(nodeTasksCache, key, { groups, fetchedAt }, MAX_NODE_TASKS);
}

export function peekNodeTasks(key: string): NodeTasksSwrSnapshot | null {
  return peekLru(nodeTasksCache, key, MAX_NODE_TASKS);
}

// ── 3. NodeSchedulesSection (定时任务) SWR ──
export type NodeScheduleLastRun = { key: string; run: HubScheduledRun | null; task?: HubTask | null };

export type NodeSchedulesSwrSnapshot = {
  hub: HubScheduledTask[];
  external: HubNodeExternalSchedules[];
  lastRuns: Record<string, NodeScheduleLastRun>;
  openIntents: Record<string, HubExternalScheduleEditIntent>;
  ownerDenied: boolean;
  savedAt: number;
};

export function nodeSchedulesSwrKey(cfg: SwrScopeCfg, nodeId: string): string {
  return `${cfg.serverUrl}|${cfg.profileId ?? ''}|${cfg.networkId ?? ''}|${nodeId}`;
}

const nodeSchedulesCache = new Map<string, NodeSchedulesSwrSnapshot>();

export function rememberNodeSchedules(
  key: string,
  snap: Omit<NodeSchedulesSwrSnapshot, 'savedAt'>,
  now = Date.now(),
): void {
  putLru(
    nodeSchedulesCache,
    key,
    {
      hub: [...snap.hub],
      external: [...snap.external],
      lastRuns: { ...snap.lastRuns },
      openIntents: { ...snap.openIntents },
      ownerDenied: snap.ownerDenied,
      savedAt: now,
    },
    MAX_NODE_SCHEDULES,
  );
}

export function peekNodeSchedules(key: string): NodeSchedulesSwrSnapshot | null {
  const hit = peekLru(nodeSchedulesCache, key, MAX_NODE_SCHEDULES);
  if (!hit) return null;
  return {
    hub: [...hit.hub],
    external: [...hit.external],
    lastRuns: { ...hit.lastRuns },
    openIntents: { ...hit.openIntents },
    ownerDenied: hit.ownerDenied,
    savedAt: hit.savedAt,
  };
}

// ── 4. NodeRulesSection (节点规则只读快照) SWR + 未保存草稿保护 ──
export type NodeRulesSwrSnapshot = {
  fileName: string;
  onNode: string;
  exists: boolean | null;
  savedAt: number;
};

const nodeRulesCache = new Map<string, NodeRulesSwrSnapshot>();

export function rememberNodeRules(
  key: string,
  snap: Omit<NodeRulesSwrSnapshot, 'savedAt'>,
  now = Date.now(),
): void {
  putLru(nodeRulesCache, key, { ...snap, savedAt: now }, MAX_NODE_RULES);
}

export function peekNodeRules(key: string): NodeRulesSwrSnapshot | null {
  const hit = peekLru(nodeRulesCache, key, MAX_NODE_RULES);
  return hit ? { ...hit } : null;
}

/**
 * Background SWR refresh merge for `NodeRulesSection`:
 * - Updates `onNode` to the latest node snapshot.
 * - If the user has unsaved edits (`hasUnsavedChanges(current.editor, current.onNode)`),
 *   NEVER overwrites `editor` — preserves the user's draft intact.
 */
export function applyRulesRefreshToEditor(
  current: { editor: string; onNode: string | null },
  incoming: { content: string; exists: boolean | null },
): { nextOnNode: string; nextEditor: string; preservedDraft: boolean } {
  const nextOnNode = incoming.exists === false ? '' : incoming.content;
  const dirty = current.onNode !== null && hasUnsavedChanges(current.editor, current.onNode);
  if (dirty) {
    return { nextOnNode, nextEditor: current.editor, preservedDraft: true };
  }
  return { nextOnNode, nextEditor: incoming.content, preservedDraft: false };
}

// ── 5. ChatToolRail same-session keep-alive tab list ──
export function nextKeepAliveTools(
  prev: readonly ChatToolKey[],
  params: { open: boolean; active: ChatToolKey | null; aliasChanged: boolean },
): ChatToolKey[] {
  if (!params.open) return prev.length === 0 ? (prev as ChatToolKey[]) : [];
  if (params.aliasChanged) return params.active ? [params.active] : [];
  if (!params.active) return prev as ChatToolKey[];
  if (prev.includes(params.active)) return prev as ChatToolKey[];
  return [...prev, params.active];
}

export function clearToolRailSwrCaches(): void {
  railReqCache.clear();
  nodeTasksCache.clear();
  nodeSchedulesCache.clear();
  nodeRulesCache.clear();
}

registerClearMemoryCacheHook(clearToolRailSwrCaches);
