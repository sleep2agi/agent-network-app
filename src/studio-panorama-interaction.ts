// #6414 (parent #6412, Hub #6417) — Pure interaction model & read-only permission-check client
// for the Studio Panorama A/B star inspection flow (zero react-native imports).
import { hubHandoff } from './studio-flow-direction';
import { handoffPhase, parseStudioTimestampMs, type HandoffPhase } from './studio-hud-board-model';
import { appFetch } from './app-fetch';
import type { HubConfig } from './api';
import type { OrgLiveDeliverable, OrgLiveFlowEdge, OrgLiveFlowEvent } from './org-live-flow';
import type { PanoramaFlowArc, PanoramaStarNode, StudioPanoramaLayout } from './studio-panorama-model';

export const PANORAMA_MAX_NEIGHBOR_ARCS = 5;

export interface PanoramaPairSelection {
  nodeAId: string | null;
  nodeBId: string | null;
}

export const EMPTY_PANORAMA_SELECTION: PanoramaPairSelection = { nodeAId: null, nodeBId: null };

export type StudioDispatchStatus = 'allowed' | 'restricted' | 'unverified';

export interface StudioDispatchVerdict {
  status: StudioDispatchStatus;
  reason: string;
}

export type StudioPermissionCheckOutcome =
  | {
      kind: 'ok';
      fromNodeId: string;
      toNodeId: string;
      forward: StudioDispatchVerdict;
      reverse: StudioDispatchVerdict;
    }
  | { kind: 'unsupported' }
  | { kind: 'inaccessible' }
  | { kind: 'error'; message: string };

export type PanoramaPermissionUiState =
  | { phase: 'idle' }
  | { phase: 'loading'; fromNodeId: string; toNodeId: string }
  | { phase: 'ready'; outcome: StudioPermissionCheckOutcome };

export interface PanoramaPairEventItem {
  id: string;
  direction: 'forward' | 'reverse';
  preview: string;
  request: string;
  phase: HandoffPhase;
  at: string;
  deliverables: readonly OrgLiveDeliverable[];
}

export interface PanoramaPairFileItem {
  key: string;
  label: string;
  kind: OrgLiveDeliverable['kind'];
  direction: 'forward' | 'reverse';
  at: string;
}

export interface PanoramaPairSummary {
  nodeA: PanoramaStarNode;
  nodeB: PanoramaStarNode;
  forwardCount: number;
  reverseCount: number;
  events: PanoramaPairEventItem[];
  files: PanoramaPairFileItem[];
}

export interface PanoramaSelectionOverlay {
  active: boolean;
  arcs: PanoramaFlowArc[];
  relatedNodeIds: ReadonlySet<string>;
}

/** Deterministic A -> B star click state machine. */
export function nextPanoramaStarSelection(
  prev: PanoramaPairSelection,
  clickedNodeId: string,
): PanoramaPairSelection {
  const id = clickedNodeId.trim();
  if (!id) return prev;
  if (!prev.nodeAId) return { nodeAId: id, nodeBId: null };
  if (prev.nodeAId === id) {
    return prev.nodeBId ? { nodeAId: prev.nodeBId, nodeBId: null } : { nodeAId: null, nodeBId: null };
  }
  if (prev.nodeBId === id) return { nodeAId: prev.nodeAId, nodeBId: null };
  return { nodeAId: prev.nodeAId, nodeBId: id };
}

/** Swap A <-> B direction when inspecting a pair. */
export function swapPanoramaSelection(prev: PanoramaPairSelection): PanoramaPairSelection {
  if (!prev.nodeAId || !prev.nodeBId) return prev;
  return { nodeAId: prev.nodeBId, nodeBId: prev.nodeAId };
}

/** Swap cached forward/reverse permission verdicts when user clicks "交换方向 ⇄". */
export function swapPermissionOutcome(
  outcome: StudioPermissionCheckOutcome,
): StudioPermissionCheckOutcome {
  if (outcome.kind !== 'ok') return outcome;
  return {
    kind: 'ok',
    fromNodeId: outcome.toNodeId,
    toNodeId: outcome.fromNodeId,
    forward: outcome.reverse,
    reverse: outcome.forward,
  };
}

/** Nearest outer-ring star within pixel hit radius. */
export function pickPanoramaStar(
  stars: readonly PanoramaStarNode[],
  x: number,
  y: number,
  minHitRadius = 11,
): PanoramaStarNode | null {
  let best: PanoramaStarNode | null = null;
  let bestDist = Infinity;
  for (const s of stars) {
    const limit = Math.max(minHitRadius, s.r + 7);
    const d = Math.hypot(s.x - x, s.y - y);
    if (d <= limit && d < bestDist) {
      best = s;
      bestDist = d;
    }
  }
  return best;
}

function makeArcGeometry(
  id: string,
  src: PanoramaStarNode,
  dst: PanoramaStarNode,
  kind: 'dispatch' | 'delivery',
  stageCy: number,
  offsetIdx: number,
): PanoramaFlowArc {
  const mx = (src.x + dst.x) / 2;
  const my = (src.y + dst.y) / 2;
  const dist = Math.hypot(dst.x - src.x, dst.y - src.y);
  const arch = kind === 'delivery' ? 0.14 : -0.18;
  const cx = mx + (offsetIdx % 2 === 0 ? 1 : -1) * Math.min(28, 10 + offsetIdx * 6);
  const cy = my + (stageCy - my) * 0.34 + arch * dist;
  const t = kind === 'delivery' ? 0.56 : 0.62;
  const inv = 1 - t;
  const headX = inv * inv * src.x + 2 * inv * t * cx + t * t * dst.x;
  const headY = inv * inv * src.y + 2 * inv * t * cy + t * t * dst.y;
  const headAngle = (Math.atan2(
    2 * inv * (cy - src.y) + 2 * t * (dst.y - cy),
    2 * inv * (cx - src.x) + 2 * t * (dst.x - cx),
  ) * 180) / Math.PI;
  return {
    id,
    fromNodeId: src.nodeId,
    toNodeId: dst.nodeId,
    kind,
    x1: src.x,
    y1: src.y,
    cx,
    cy,
    x2: dst.x,
    y2: dst.y,
    headX,
    headY,
    headAngle,
  };
}

/** Build incident <=5 neighbor arcs (when only A is selected) or A<->B pair arcs (when A & B selected). */
export function buildPanoramaSelectionOverlay(
  layout: StudioPanoramaLayout,
  selection: PanoramaPairSelection,
  events: readonly OrgLiveFlowEvent[],
  edges: readonly OrgLiveFlowEdge[],
  maxNeighborArcs = PANORAMA_MAX_NEIGHBOR_ARCS,
): PanoramaSelectionOverlay {
  const { nodeAId, nodeBId } = selection;
  if (!nodeAId) return { active: false, arcs: [], relatedNodeIds: new Set() };

  const byId = new Map(layout.stars.map(s => [s.nodeId, s]));
  const byAlias = new Map(layout.stars.map(s => [s.alias.toLowerCase(), s]));
  const find = (id?: string | null, alias?: string | null) =>
    (id ? byId.get(id) : undefined) ?? (alias ? byAlias.get(alias.toLowerCase()) : undefined);

  const starA = byId.get(nodeAId);
  if (!starA) return { active: false, arcs: [], relatedNodeIds: new Set() };
  const starB = nodeBId ? byId.get(nodeBId) ?? null : null;

  const relatedNodeIds = new Set<string>([starA.nodeId]);
  if (starB) relatedNodeIds.add(starB.nodeId);

  const raw: Array<{ id: string; src: PanoramaStarNode; dst: PanoramaStarNode; kind: 'dispatch' | 'delivery'; score: number; at: string }> = [];
  const seen = new Set<string>();
  const matchesScope = (a: PanoramaStarNode, b: PanoramaStarNode) => {
    if (a.nodeId === b.nodeId) return false;
    if (starB) {
      return (a.nodeId === starA.nodeId && b.nodeId === starB.nodeId)
        || (a.nodeId === starB.nodeId && b.nodeId === starA.nodeId);
    }
    return a.nodeId === starA.nodeId || b.nodeId === starA.nodeId;
  };

  for (const ev of events) {
    const isDelivery = (ev.deliverables?.length ?? 0) > 0;
    const src = isDelivery ? find(ev.to_node_id, ev.to_name) : find(ev.from_node_id, ev.from_name);
    const dst = isDelivery ? find(ev.from_node_id, ev.from_name) : find(ev.to_node_id, ev.to_name);
    if (!src || !dst || !matchesScope(src, dst)) continue;
    const key = `${src.nodeId}->${dst.nodeId}:${isDelivery ? 'd' : 'm'}`;
    if (seen.has(key)) continue;
    seen.add(key);
    raw.push({ id: ev.task_id || key, src, dst, kind: isDelivery ? 'delivery' : 'dispatch', score: isDelivery ? 2 : 1, at: ev.created_at || '' });
  }

  for (const ed of edges) {
    const isDelivery = ed.deliverable_count > 0;
    const src = isDelivery ? find(null, ed.to_name) : find(null, ed.from_name);
    const dst = isDelivery ? find(null, ed.from_name) : find(null, ed.to_name);
    if (!src || !dst || !matchesScope(src, dst)) continue;
    const key = `${src.nodeId}->${dst.nodeId}:${isDelivery ? 'd' : 'm'}`;
    if (seen.has(key)) continue;
    seen.add(key);
    raw.push({ id: ed.latest_task_id || key, src, dst, kind: isDelivery ? 'delivery' : 'dispatch', score: ed.count + (isDelivery ? 1 : 0), at: ed.latest_at || '' });
  }

  raw.sort((a, b) => b.at.localeCompare(a.at) || b.score - a.score || a.id.localeCompare(b.id));
  const cap = starB ? 4 : Math.max(0, maxNeighborArcs);
  const picked = raw.slice(0, cap);
  const arcs = picked.map((item, idx) => {
    relatedNodeIds.add(item.src.nodeId);
    relatedNodeIds.add(item.dst.nodeId);
    return makeArcGeometry(item.id, item.src, item.dst, item.kind, layout.stage.cy, idx);
  });

  return { active: true, arcs, relatedNodeIds };
}

/** Build structured A<->B historical collaboration summary (strictly separate from permission verdict). */
export function buildPanoramaPairSummary(
  layout: StudioPanoramaLayout,
  selection: PanoramaPairSelection,
  events: readonly OrgLiveFlowEvent[],
  edges: readonly OrgLiveFlowEdge[],
): PanoramaPairSummary | null {
  if (!selection.nodeAId || !selection.nodeBId) return null;
  const byId = new Map(layout.stars.map(s => [s.nodeId, s]));
  const nodeA = byId.get(selection.nodeAId);
  const nodeB = byId.get(selection.nodeBId);
  if (!nodeA || !nodeB) return null;

  const isNode = (star: PanoramaStarNode, id?: string | null, name?: string | null) => {
    if (id) return id === star.nodeId;
    const alias = name?.trim().toLowerCase();
    return !!alias && alias === star.alias.toLowerCase()
      && !layout.stars.some(other => other.nodeId !== star.nodeId && other.alias.toLowerCase() === alias);
  };

  let forwardCount = 0;
  let reverseCount = 0;
  const pairEvents: PanoramaPairEventItem[] = [];
  const files: PanoramaPairFileItem[] = [];
  const seenFiles = new Set<string>();

  for (const ev of events) {
    const isFwd = isNode(nodeA, ev.from_node_id, ev.from_name) && isNode(nodeB, ev.to_node_id, ev.to_name);
    const isRev = isNode(nodeB, ev.from_node_id, ev.from_name) && isNode(nodeA, ev.to_node_id, ev.to_name);
    if (!isFwd && !isRev) continue;
    // Aggregated Hub counts describe requests. For the actual exchange a
    // reply travels the other way, even if the API kept the original pair.
    if (isFwd) forwardCount += 1;
    else reverseCount += 1;
    const flow = hubHandoff(ev);
    const direction = isFwd !== flow.returned ? 'forward' : 'reverse';
    const request = (ev.message_preview || '').trim();
    const preview = (flow.returned ? (ev.reply_preview || flow.result?.label || '') : request).trim();
    pairEvents.push({
      id: ev.task_id,
      direction,
      preview,
      request: flow.returned ? request : '',
      phase: handoffPhase(ev.status, flow.returned && !!flow.result),
      at: ev.completed_at || ev.created_at || '',
      deliverables: ev.deliverables ?? [],
    });
    for (const deliv of ev.deliverables ?? []) {
      const label = (deliv.name || deliv.label || '').trim();
      if (!label) continue;
      const returned = deliv.source ? deliv.source === 'reply' : flow.returned;
      const fileDir = isFwd !== returned ? 'forward' : 'reverse';
      const fKey = `${fileDir}:${deliv.kind}:${label}`;
      if (seenFiles.has(fKey)) continue;
      seenFiles.add(fKey);
      files.push({ key: fKey, label, kind: deliv.kind, direction: fileDir, at: ev.completed_at || ev.created_at || '' });
    }
  }

  for (const ed of edges) {
    const isFwd = isNode(nodeA, null, ed.from_name) && isNode(nodeB, null, ed.to_name);
    const isRev = isNode(nodeB, null, ed.from_name) && isNode(nodeA, null, ed.to_name);
    if (isFwd) forwardCount = Math.max(forwardCount, ed.count);
    if (isRev) reverseCount = Math.max(reverseCount, ed.count);
  }

  pairEvents.sort((a, b) => parseStudioTimestampMs(b.at) - parseStudioTimestampMs(a.at) || a.id.localeCompare(b.id));
  return {
    nodeA,
    nodeB,
    forwardCount,
    reverseCount,
    events: pairEvents.slice(0, 6),
    files: files.slice(0, 8),
  };
}

function parseVerdict(raw: unknown): StudioDispatchVerdict | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const r = raw as Record<string, unknown>;
  const st = r.status;
  if (st !== 'allowed' && st !== 'restricted' && st !== 'unverified') return null;
  const reason = typeof r.reason === 'string' && r.reason.trim() ? r.reason.trim() : st;
  return { status: st, reason };
}

/**
 * Pure parser for Hub `GET /api/studio/permission-check` response (#6417).
 * Never infers permissions from historical events; downgrades 404/405/501/non-conforming
 * payloads cleanly to `unsupported` (legacy Hub).
 */
export function parseStudioPermissionCheckResponse(
  status: number,
  body: unknown,
): StudioPermissionCheckOutcome {
  if (status === 404 || status === 405 || status === 501) return { kind: 'unsupported' };
  if (status === 403) return { kind: 'inaccessible' };
  if (status < 200 || status >= 300) return { kind: 'error', message: `http_${status}` };
  if (!body || typeof body !== 'object' || Array.isArray(body)) return { kind: 'unsupported' };
  const r = body as Record<string, unknown>;
  if (r.ok !== true) return r.error === 'nodes_not_accessible' ? { kind: 'inaccessible' } : { kind: 'unsupported' };
  const forward = parseVerdict(r.forward);
  const reverse = parseVerdict(r.reverse);
  const fromNodeId = typeof r.from_node_id === 'string' ? r.from_node_id : '';
  const toNodeId = typeof r.to_node_id === 'string' ? r.to_node_id : '';
  if (!forward || !reverse || !fromNodeId || !toNodeId) return { kind: 'unsupported' };
  return { kind: 'ok', fromNodeId, toNodeId, forward, reverse };
}

/** Read-only query to Hub `GET /api/studio/permission-check?from=<A>&to=<B>[&network_id=...]`. */
export async function fetchStudioPermissionCheck(
  cfg: Pick<HubConfig, 'serverUrl' | 'token' | 'networkId'>,
  fromNodeId: string,
  toNodeId: string,
  opts?: { networkId?: string | null; signal?: AbortSignal; fetcher?: typeof fetch },
): Promise<StudioPermissionCheckOutcome> {
  const base = cfg.serverUrl?.trim().replace(/\/+$/, '');
  const token = cfg.token?.trim();
  if (!base || !token) return { kind: 'unsupported' };
  const params = new URLSearchParams({ from: fromNodeId.trim(), to: toNodeId.trim() });
  const netId = (opts?.networkId ?? cfg.networkId)?.trim();
  if (netId) params.set('network_id', netId);
  const doFetch = (opts?.fetcher ?? appFetch) as typeof fetch;
  try {
    const res = await doFetch(`${base}/api/studio/permission-check?${params.toString()}`, {
      method: 'GET',
      headers: { Accept: 'application/json', Authorization: `Bearer ${token}` },
      signal: opts?.signal,
    });
    if (res.status === 404 || res.status === 405 || res.status === 501) return { kind: 'unsupported' };
    if (res.status === 403) return { kind: 'inaccessible' };
    let json: unknown = null;
    try {
      json = await res.json();
    } catch {
      return res.ok ? { kind: 'unsupported' } : { kind: 'error', message: `http_${res.status}` };
    }
    return parseStudioPermissionCheckResponse(res.status, json);
  } catch (e: unknown) {
    if ((e as { name?: string })?.name === 'AbortError') return { kind: 'error', message: 'aborted' };
    return { kind: 'error', message: String((e as Error)?.message ?? e) };
  }
}

/** Map coarse Hub StudioDispatchReason to an i18n key under `studio.permReason.*`. */
export function permissionReasonI18nKey(verdict: StudioDispatchVerdict): string {
  switch (verdict.reason) {
    case 'allowed':
    case 'self_dispatch':
      return 'studio.permReason.allowed';
    case 'allowlist_restricted':
      return 'studio.permReason.allowlist';
    case 'peer_allowlist_restricted':
      return 'studio.permReason.peerAllowlist';
    case 'tool_allowlist_restricted':
      return 'studio.permReason.toolAllowlist';
    case 'sender_readonly':
      return 'studio.permReason.senderReadonly';
    case 'sender_restricted':
      return 'studio.permReason.senderRestricted';
    case 'sender_owner_unknown':
    case 'sender_owner_not_granted':
      return 'studio.permReason.senderOwner';
    case 'target_stopped':
      return 'studio.permReason.targetStopped';
    case 'target_offline':
      return 'studio.permReason.targetOffline';
    default:
      return verdict.status === 'allowed'
        ? 'studio.permReason.allowed'
        : verdict.status === 'restricted'
          ? 'studio.permReason.restrictedGeneric'
          : 'studio.permReason.unverifiedGeneric';
  }
}
