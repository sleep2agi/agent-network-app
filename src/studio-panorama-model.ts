// #6413 (parent #6412, design #6410) — Pure 500+ node concentric-ring Studio Panorama model.
// Reuses `src/legion/legion-3d.ts` perspective projection & disc geometry (zero react-native imports).
import { departmentDisc, projectPoint, ringPath, type Camera3D } from './legion/legion-3d';
import type { OrgLiveFlowEdge, OrgLiveFlowEvent } from './org-live-flow';
import { edgeDelivery, hubHandoff, hubReturn, uncoveredEdges } from './studio-flow-direction';
import type { Department, OrgData } from './org-model';
import type { StudioMember } from './studio-model';

export const PANORAMA_RING_COUNT = 5;
/** Ring radii producing exact 88/95/101/108/115 seat distribution for 507 nodes. */
export const PANORAMA_RING_RADII = [1.0, 1.08, 1.16, 1.24, 1.32] as const;
export const PANORAMA_MAX_FLOW_ARCS = 3;
export const PANORAMA_UNGROUPED_ID = '__ungrouped__';

export const PANORAMA_PALETTE = {
  bgCenter: '#0C2352', bgMid: '#071636', bgEdge: '#030A1B',
  stageFill: 'rgba(13, 38, 84, 0.44)', stageOuterRim: 'rgba(84, 152, 245, 0.24)', stageInnerRim: 'rgba(116, 182, 255, 0.14)',
  orbitStroke: 'rgba(104, 165, 250, 0.13)', tetherPrimary: 'rgba(147, 197, 253, 0.15)', tetherMuted: 'rgba(147, 197, 253, 0.06)',
  hubOuterRing: '#5B8EF4', hubGoldArc: '#F5B84B', hubFill: '#0A193B',
  starOnline: '#EAF2FF', starWorking: '#2CE39B', starWorkingGlow: 'rgba(44, 227, 155, 0.44)',
  starIdle: '#F7B733', starFault: '#F45E7C', starFaultGlow: 'rgba(244, 94, 124, 0.48)',
  starOfflineStroke: 'rgba(196, 218, 250, 0.44)', starFocusRing: '#7CE4FF',
  discPrimaryFill: 'rgba(15, 42, 92, 0.72)', discPrimaryStroke: '#66AEFF',
  discSecondaryFill: 'rgba(13, 35, 76, 0.56)', discSecondaryStroke: '#5089CE',
  discUngroupedFill: 'rgba(10, 24, 52, 0.30)', discUngroupedStroke: 'rgba(138, 166, 206, 0.34)',
  discMicroFill: 'rgba(11, 29, 64, 0.44)', discMicroStroke: 'rgba(114, 162, 224, 0.42)',
  flowDispatch: '#6AD1FF', flowDelivery: '#F7C654',
  barBg: 'rgba(8, 21, 49, 0.84)', barBorder: 'rgba(110, 162, 236, 0.26)',
  pillActiveBg: 'rgba(46, 118, 230, 0.32)', pillActiveBorder: 'rgba(106, 209, 255, 0.55)',
  textPrimary: '#F1F6FF', textSecondary: '#A8C1E6', textMuted: '#6D88B0',
} as const;

export type PanoramaStarStatus = 'working' | 'online' | 'idle' | 'fault' | 'offline';
export type PanoramaStatusFilter = 'all' | 'working' | 'fault';
export type PanoramaTeamTier = 'primary' | 'secondary' | 'ungrouped' | 'micro';

export interface PanoramaTeamDisc {
  id: string; name: string; count: number; workingCount: number; faultCount: number;
  tier: PanoramaTeamTier; isUngrouped: boolean;
  x: number; y: number; rx: number; ry: number;
  sectorStart: number; sectorEnd: number; rank: number;
  strokeOpacity: number; fillOpacity: number; dashed: boolean;
}
export interface PanoramaStarNode {
  nodeId: string; alias: string; avatarUrl?: string | null; displayName: string; code: string | null;
  teamId: string; teamName: string; visualStatus: PanoramaStarStatus; faultReason: string | null;
  ringIndex: number; seatIndex: number; x: number; y: number; r: number; angle: number;
}
export interface PanoramaPersonDot { userId: string; label: string; x: number; y: number; r: number; }
export interface PanoramaFlowArc {
  id: string; fromNodeId: string; toNodeId: string; kind: 'dispatch' | 'delivery';
  x1: number; y1: number; cx: number; cy: number; x2: number; y2: number;
  headX: number; headY: number; headAngle: number;
}
export interface PanoramaOrbitRing { ringIndex: number; radius: number; points: Array<{ x: number; y: number }>; pathD: string; }
export interface StudioPanoramaLayout {
  width: number; height: number;
  hub: { x: number; y: number; r: number; totalCount: number };
  stage: { cx: number; cy: number; rx: number; ry: number; pathD: string };
  rings: PanoramaOrbitRing[]; teams: PanoramaTeamDisc[]; stars: PanoramaStarNode[];
  people: PanoramaPersonDot[]; flows: PanoramaFlowArc[];
  stats: { total: number; working: number; online: number; idle: number; fault: number; offline: number };
  minCenterDist: number; minEdgeGap: number;
}
export interface PanoramaInteractionState { hoveredTeamId?: string | null; statusFilter: PanoramaStatusFilter; searchQuery: string; }
export interface PanoramaFocusResult {
  active: boolean; highlightedNodeIds: ReadonlySet<string>; highlightedTeamIds: ReadonlySet<string>;
  calloutNodeIds: readonly string[]; matchedCount: number;
}
export interface BuildPanoramaInput {
  members: readonly StudioMember[]; orgData?: OrgData | null;
  liveFlowEvents?: readonly OrgLiveFlowEvent[]; liveFlowEdges?: readonly OrgLiveFlowEdge[];
  width: number; height: number; ungroupedLabel?: string; maxFlowArcs?: number;
}

export function classifyPanoramaStatus(m: Pick<StudioMember, 'status' | 'faultReason'>): PanoramaStarStatus {
  if (m.faultReason && m.faultReason.trim()) return 'fault';
  return m.status === 'working' || m.status === 'online' || m.status === 'idle' ? m.status : 'offline';
}

export function buildPanoramaCamera(width: number, height: number): Camera3D {
  const w = Math.max(320, width), h = Math.max(240, height);
  return { yaw: 0, pitch: 0.63, dist: 12.5, focal: Math.min(w * 3.84, h * 6.16), cx: w * 0.5, cy: h * 0.565 };
}

interface SampledRing { pts: Array<{ x: number; y: number }>; cum: number[]; total: number; }
function sampleRingArc(radius: number, cam: Camera3D, size: { width: number; height: number }, segments = 240): SampledRing {
  const pts = ringPath(radius, 0, cam, size, segments).map(p => ({ x: p.x, y: p.y }));
  const cum = [0];
  let total = 0;
  for (let i = 1; i < pts.length; i++) { total += Math.hypot(pts[i].x - pts[i - 1].x, pts[i].y - pts[i - 1].y); cum.push(total); }
  return { pts, cum, total: Math.max(1e-6, total) };
}

function pointAtFraction(ring: SampledRing, rawFrac: number): { x: number; y: number } {
  const target = (((rawFrac % 1) + 1) % 1) * ring.total;
  let lo = 0, hi = ring.cum.length - 1;
  while (lo + 1 < hi) { const mid = (lo + hi) >> 1; if (ring.cum[mid] <= target) lo = mid; else hi = mid; }
  const t = (target - ring.cum[lo]) / Math.max(1e-6, ring.cum[hi] - ring.cum[lo]);
  return { x: ring.pts[lo].x + (ring.pts[hi].x - ring.pts[lo].x) * t, y: ring.pts[lo].y + (ring.pts[hi].y - ring.pts[lo].y) * t };
}

const closedPathD = (pts: readonly { x: number; y: number }[], step = 2) =>
  pts.length < 2 ? '' : `${pts.filter((_, i) => i % step === 0).map((p, i) => `${i ? 'L' : 'M'}${p.x.toFixed(1)},${p.y.toFixed(1)}`).join(' ')} Z`;

export function allocateSeatsAcrossRings(total: number, weights: readonly number[]): number[] {
  const counts = weights.map(() => 0);
  if (total <= 0 || weights.length === 0) return counts;
  const sumW = weights.reduce((s, w) => s + Math.max(0, w), 0) || weights.length;
  let assigned = 0;
  const rem = weights.map((w, idx) => {
    const exact = (Math.max(0, w) / sumW) * total;
    counts[idx] = Math.floor(exact);
    assigned += counts[idx];
    return { idx, frac: exact - counts[idx] };
  }).sort((a, b) => b.frac - a.frac || b.idx - a.idx);
  for (let i = 0; i < total - assigned; i++) counts[rem[i % rem.length].idx] += 1;
  return counts;
}

function resolveTopDepartment(m: StudioMember, deptById: ReadonlyMap<string, Department>) {
  const rawId = m.departmentId?.trim();
  if (rawId && deptById.has(rawId)) {
    let cur = deptById.get(rawId)!;
    const seen = new Set([cur.id]);
    while (cur.parent_id && deptById.has(cur.parent_id) && !seen.has(cur.parent_id)) { cur = deptById.get(cur.parent_id)!; seen.add(cur.id); }
    return { id: cur.id, name: cur.name.trim() || cur.id, isUngrouped: false };
  }
  const gName = m.groupName?.trim();
  if (gName && !/^(未分组|ungrouped)$/i.test(gName)) return { id: m.groupId?.trim() || `grp:${gName}`, name: gName, isUngrouped: false };
  return { id: PANORAMA_UNGROUPED_ID, name: '', isUngrouped: true };
}

function buildFlowArcs(
  stars: readonly PanoramaStarNode[], events: readonly OrgLiveFlowEvent[], edges: readonly OrgLiveFlowEdge[],
  stageCy: number, maxArcs: number,
): PanoramaFlowArc[] {
  if (maxArcs <= 0 || stars.length < 2) return [];
  const byId = new Map(stars.map(s => [s.nodeId, s]));
  const byAlias = new Map(stars.map(s => [s.alias.toLowerCase(), s]));
  const find = (id?: string | null, alias?: string | null) => (id ? byId.get(id) : undefined) ?? (alias ? byAlias.get(alias.toLowerCase()) : undefined);
  const candidates: Array<{ id: string; from: PanoramaStarNode; to: PanoramaStarNode; kind: 'dispatch' | 'delivery'; score: number }> = [];
  const seen = new Set<string>();
  const push = (id: string, src: PanoramaStarNode | undefined, dst: PanoramaStarNode | undefined, isDelivery: boolean, score: number) => {
    if (!src || !dst || src.nodeId === dst.nodeId) return;
    const key = `${src.nodeId}->${dst.nodeId}:${isDelivery ? 'd' : 'm'}`;
    if (seen.has(key)) return;
    seen.add(key);
    candidates.push({ id: id || key, from: src, to: dst, kind: isDelivery ? 'delivery' : 'dispatch', score });
  };
  for (const ev of events) {
    const flow = hubHandoff(ev);
    const deliv = flow.returned && Boolean(flow.result);
    push(ev.task_id, find(flow.fromId, flow.fromName),
      find(flow.toId, flow.toName), deliv, deliv ? 2 : 1);
  }
  for (const ed of uncoveredEdges(events, edges)) {
    const returned = hubReturn(ed.latest_status);
    const deliv = edgeDelivery(ed);
    push(ed.latest_task_id, returned ? find(null, ed.to_name) : find(null, ed.from_name),
      returned ? find(null, ed.from_name) : find(null, ed.to_name), deliv, ed.count + (deliv ? 1 : 0));
  }
  return candidates.sort((a, b) => b.score - a.score || a.id.localeCompare(b.id)).slice(0, maxArcs).map((c, idx) => {
    const mx = (c.from.x + c.to.x) / 2, my = (c.from.y + c.to.y) / 2;
    const cx = mx + (idx - 1) * 18;
    const cy = my + (stageCy - my) * 0.35 + (c.kind === 'delivery' ? 0.14 : -0.18) * Math.hypot(c.to.x - c.from.x, c.to.y - c.from.y);
    const t = c.kind === 'delivery' ? 0.56 : 0.62, inv = 1 - t;
    const headX = inv * inv * c.from.x + 2 * inv * t * cx + t * t * c.to.x;
    const headY = inv * inv * c.from.y + 2 * inv * t * cy + t * t * c.to.y;
    const headAngle = (Math.atan2(2 * inv * (cy - c.from.y) + 2 * t * (c.to.y - cy), 2 * inv * (cx - c.from.x) + 2 * t * (c.to.x - cx)) * 180) / Math.PI;
    return { id: c.id, fromNodeId: c.from.nodeId, toNodeId: c.to.nodeId, kind: c.kind, x1: c.from.x, y1: c.from.y, cx, cy, x2: c.to.x, y2: c.to.y, headX, headY, headAngle };
  });
}

export function buildStudioPanoramaLayout(input: BuildPanoramaInput): StudioPanoramaLayout {
  const width = Math.max(320, Math.round(input.width)), height = Math.max(240, Math.round(input.height));
  const cam = buildPanoramaCamera(width, height), size = { width, height };
  const ungroupedLabel = input.ungroupedLabel?.trim() || '未分组';

  const sampledRings = PANORAMA_RING_RADII.map(r => sampleRingArc(r, cam, size, 240));
  const rings: PanoramaOrbitRing[] = sampledRings.map((sr, ringIndex) => ({
    ringIndex, radius: PANORAMA_RING_RADII[ringIndex], points: sr.pts, pathD: closedPathD(sr.pts, 3),
  }));

  let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
  for (const p of sampledRings[0].pts) {
    if (p.x < minX) minX = p.x; if (p.x > maxX) maxX = p.x;
    if (p.y < minY) minY = p.y; if (p.y > maxY) maxY = p.y;
  }
  const stageCx = (minX + maxX) / 2, stageCy = (minY + maxY) / 2;
  const stageRx = ((maxX - minX) / 2) * 0.80, stageRy = ((maxY - minY) / 2) * 0.72;
  const stageSample = sampleRingArc(0.82, cam, size, 160);
  let outerMinY = Infinity;
  for (const p of sampledRings[PANORAMA_RING_COUNT - 1].pts) if (p.y < outerMinY) outerMinY = p.y;
  const hubProj = projectPoint({ x: -0.26, y: 1.05, z: -0.62 }, cam, size);
  const hubR = Math.max(22, Math.min(46, Math.min(width, height) * 0.052));
  const hub = {
    x: hubProj ? Math.max(hubR + 18, Math.min(width - hubR - 18, hubProj.x)) : width * 0.42,
    y: Math.max(hubR + 8, Math.min(outerMinY - hubR - 10, height * 0.13)),
    r: hubR, totalCount: input.members.length,
  };

  // Deterministic grouping (never sorted by transient status)
  const deptById = new Map<string, Department>((input.orgData?.departments ?? []).map(d => [d.id, d]));
  const buckets = new Map<string, { id: string; name: string; isUngrouped: boolean; members: StudioMember[] }>();
  for (const m of input.members) {
    const r = resolveTopDepartment(m, deptById);
    const b = buckets.get(r.id);
    if (b) b.members.push(m);
    else buckets.set(r.id, { id: r.id, name: r.isUngrouped ? ungroupedLabel : r.name, isUngrouped: r.isUngrouped, members: [m] });
  }
  const stableKey = (m: StudioMember) => `${(m.alias || '').toLowerCase()}\0${m.nodeId}`;
  for (const b of buckets.values()) b.members.sort((a, z) => stableKey(a).localeCompare(stableKey(z)));

  const realTeams = [...buckets.values()].filter(b => !b.isUngrouped && b.members.length > 1)
    .sort((a, b) => b.members.length - a.members.length || a.name.localeCompare(b.name, 'zh') || a.id.localeCompare(b.id));
  const microTeams = [...buckets.values()].filter(b => !b.isUngrouped && b.members.length <= 1)
    .sort((a, b) => a.name.localeCompare(b.name, 'zh') || a.id.localeCompare(b.id));
  const ungrouped = buckets.get(PANORAMA_UNGROUPED_ID) ?? null;

  const ordered: Array<{ bucket: { id: string; name: string; isUngrouped: boolean; members: StudioMember[] }; tier: PanoramaTeamTier; rank: number }> = [
    ...realTeams.map((bucket, i) => ({ bucket, tier: (i < 3 ? 'primary' : 'secondary') as PanoramaTeamTier, rank: i })),
    ...microTeams.map((bucket, i) => ({ bucket, tier: 'micro' as PanoramaTeamTier, rank: realTeams.length + i })),
    ...(ungrouped ? [{ bucket: ungrouped, tier: 'ungrouped' as PanoramaTeamTier, rank: realTeams.length + microTeams.length }] : []),
  ];

  const totalMembers = input.members.length;
  const maxPrimary = Math.max(1, realTeams[0]?.members.length ?? 1);
  const baseDisc = departmentDisc(Math.max(16, Math.min(34, stageRx * 0.145)));
  const primarySlots = [{ x: 0.04, y: -0.44 }, { x: 0.56, y: -0.06 }, { x: -0.54, y: -0.10 }, { x: 0.28, y: -0.22 }, { x: -0.26, y: -0.28 }];
  let cursorFrac = 0;

  const teams: PanoramaTeamDisc[] = ordered.map(({ bucket, tier, rank }) => {
    const share = totalMembers > 0 ? bucket.members.length / totalMembers : 1 / Math.max(1, ordered.length);
    const sectorStart = cursorFrac, sectorEnd = cursorFrac + share;
    cursorFrac = sectorEnd;
    const isPrim = tier === 'primary', isUngrp = tier === 'ungrouped', isMicro = tier === 'micro';
    const scaleFactor = isPrim ? 0.88 + 0.34 * Math.sqrt(bucket.members.length / maxPrimary) : tier === 'secondary' ? 0.80 : isUngrp ? 0.70 : 0.58;
    const strokeOpacity = isPrim ? (rank === 0 ? 0.94 : 0.74) : tier === 'secondary' ? 0.58 : isUngrp ? 0.34 : 0.42;
    const fillOpacity = isPrim ? (rank === 0 ? 0.84 : 0.68) : tier === 'secondary' ? 0.56 : isUngrp ? 0.28 : 0.42;
    const rx = Math.max(30, Math.min(stageRx * 0.40, baseDisc.rx * scaleFactor));
    const ry = Math.max(15, Math.min(stageRy * 0.36, baseDisc.ry * scaleFactor));

    let nx = -0.26, ny = 0.44;
    if (isPrim || tier === 'secondary') {
      const slot = primarySlots[rank];
      if (slot) { nx = slot.x; ny = slot.y; }
      else {
        const a = -Math.PI * 0.78 + ((rank - primarySlots.length + 1) / Math.max(2, realTeams.length - primarySlots.length + 2)) * Math.PI * 1.56;
        nx = Math.cos(a) * 0.58; ny = Math.sin(a) * 0.46;
      }
    } else if (isMicro) { nx = 0.46 - (rank - realTeams.length) * 0.14; ny = 0.44; }

    let workingCount = 0, faultCount = 0;
    for (const m of bucket.members) {
      const st = classifyPanoramaStatus(m);
      if (st === 'working') workingCount++; else if (st === 'fault') faultCount++;
    }
    return {
      id: bucket.id, name: bucket.name, count: bucket.members.length, workingCount, faultCount,
      tier, isUngrouped: bucket.isUngrouped, x: stageCx + nx * stageRx, y: stageCy + ny * stageRy, rx, ry,
      sectorStart, sectorEnd, rank, strokeOpacity, fillOpacity, dashed: isUngrp,
    };
  });

  for (let iter = 0; iter < 12; iter++) {
    for (let i = 0; i < teams.length; i++) {
      for (let j = i + 1; j < teams.length; j++) {
        const a = teams[i], b = teams[j];
        const minDx = a.rx + b.rx + 8, minDy = a.ry + b.ry + 6, dx = b.x - a.x, dy = b.y - a.y;
        const nd = Math.hypot(dx / minDx, dy / minDy);
        if (nd < 1) {
          const push = (1 - nd) * 0.275, ang = nd > 1e-4 ? Math.atan2(dy, dx) : (i + j) * 1.3;
          a.x -= Math.cos(ang) * minDx * push; a.y -= Math.sin(ang) * minDy * push;
          b.x += Math.cos(ang) * minDx * push; b.y += Math.sin(ang) * minDy * push;
        }
      }
      const d = teams[i], maxXOff = Math.max(8, stageRx - d.rx - 4), maxYOff = Math.max(6, stageRy - d.ry - 4);
      const norm = Math.hypot((d.x - stageCx) / maxXOff, (d.y - stageCy) / maxYOff);
      if (norm > 1) { d.x = stageCx + ((d.x - stageCx) / norm); d.y = stageCy + ((d.y - stageCy) / norm); }
    }
  }

  // Allocate all visible members across 5 concentric rings grouped by team sector
  const ringCounts = allocateSeatsAcrossRings(totalMembers, PANORAMA_RING_RADII);
  const starR = Math.max(2.1, Math.min(4.6, Math.min(width / 285, height / 178)));
  const ringBuckets: Array<Array<{ member: StudioMember; team: PanoramaTeamDisc }>> = Array.from({ length: PANORAMA_RING_COUNT }, () => []);
  const teamOrder = [...teams].sort((a, b) => {
    const ang = (d: PanoramaTeamDisc) => (Math.atan2(d.x - stageCx, -(d.y - stageCy)) + Math.PI * 2) % (Math.PI * 2);
    return ang(a) - ang(b) || a.id.localeCompare(b.id);
  });
  const remCap = [...ringCounts];
  for (const team of teamOrder) {
    const members = buckets.get(team.id)?.members ?? [];
    const desired = allocateSeatsAcrossRings(members.length, remCap.map(c => Math.max(0, c)));
    let cur = 0;
    for (let rIdx = 0; rIdx < PANORAMA_RING_COUNT; rIdx++) {
      const take = Math.min(desired[rIdx], remCap[rIdx], members.length - cur);
      for (let k = 0; k < take; k++) ringBuckets[rIdx].push({ member: members[cur++], team });
      remCap[rIdx] -= take;
    }
    while (cur < members.length) {
      const idx = remCap.findIndex(c => c > 0);
      const target = idx >= 0 ? idx : PANORAMA_RING_COUNT - 1;
      ringBuckets[target].push({ member: members[cur++], team });
      if (idx >= 0) remCap[target] -= 1;
    }
  }

  const sectorOffset = totalMembers > 0 && teamOrder[0] ? (teamOrder[0].count / totalMembers) * 0.5 : 0;
  const stars: PanoramaStarNode[] = [];
  const stats = { total: totalMembers, working: 0, online: 0, idle: 0, fault: 0, offline: 0 };
  for (let rIdx = 0; rIdx < PANORAMA_RING_COUNT; rIdx++) {
    const list = ringBuckets[rIdx], count = list.length;
    if (!count) continue;
    const phase = 0.5 + sectorOffset + (rIdx % 2 === 0 ? 0 : 0.5 / count);
    for (let seatIndex = 0; seatIndex < count; seatIndex++) {
      const { member, team } = list[seatIndex];
      const frac = phase - seatIndex / count;
      const pt = pointAtFraction(sampledRings[rIdx], frac);
      const visualStatus = classifyPanoramaStatus(member);
      stats[visualStatus] += 1;
      stars.push({
        nodeId: member.nodeId, alias: member.alias, avatarUrl: member.avatarUrl, displayName: member.displayName, code: member.code ?? null,
        teamId: team.id, teamName: team.name, visualStatus, faultReason: member.faultReason ?? null,
        ringIndex: rIdx, seatIndex, x: pt.x, y: pt.y, r: starR, angle: ((frac % 1) + 1) % 1,
      });
    }
  }

  let minCenterDist = Infinity;
  for (let i = 0; i < stars.length; i++) {
    for (let j = i + 1; j < stars.length; j++) {
      const dx = stars[i].x - stars[j].x;
      if (Math.abs(dx) >= minCenterDist) continue;
      const d = Math.hypot(dx, stars[i].y - stars[j].y);
      if (d < minCenterDist) minCenterDist = d;
    }
  }
  if (!Number.isFinite(minCenterDist)) minCenterDist = 0;

  const owners = (input.orgData?.members ?? []).slice(0, 7);
  const personR = Math.max(7, Math.min(13, stageRy * 0.095));
  const people: PanoramaPersonDot[] = owners.map((m, idx) => {
    const pt = pointAtFraction(stageSample, 0.87 + (owners.length === 1 ? 0.5 : idx / (owners.length - 1)) * 0.26);
    return { userId: m.user_id, label: m.user_id, x: pt.x, y: pt.y, r: personR };
  });

  const flows = buildFlowArcs(stars, input.liveFlowEvents ?? [], input.liveFlowEdges ?? [], stageCy,
    Math.min(PANORAMA_MAX_FLOW_ARCS, Math.max(0, input.maxFlowArcs ?? PANORAMA_MAX_FLOW_ARCS)));

  return {
    width, height, hub, stage: { cx: stageCx, cy: stageCy, rx: stageRx, ry: stageRy, pathD: closedPathD(stageSample.pts, 2) },
    rings, teams, stars, people, flows, stats, minCenterDist, minEdgeGap: stars.length > 1 ? minCenterDist - starR * 2 : 0,
  };
}

export function computePanoramaFocus(layout: StudioPanoramaLayout, state: PanoramaInteractionState): PanoramaFocusResult {
  const hoveredTeamId = state.hoveredTeamId?.trim() || null;
  const query = state.searchQuery.trim().toLowerCase();
  const hasFilter = state.statusFilter !== 'all', hasSearch = query.length > 0;
  if (!hoveredTeamId && !hasFilter && !hasSearch) {
    return { active: false, highlightedNodeIds: new Set(), highlightedTeamIds: new Set(), calloutNodeIds: [], matchedCount: layout.stars.length };
  }
  const highlightedNodeIds = new Set<string>(), highlightedTeamIds = new Set<string>(), calloutNodeIds: string[] = [];
  for (const s of layout.stars) {
    if (hoveredTeamId && s.teamId !== hoveredTeamId) continue;
    if (hasFilter && s.visualStatus !== state.statusFilter) continue;
    if (hasSearch && ![s.displayName, s.alias, s.nodeId, s.code ?? '', s.teamName].some(v => v.toLowerCase().includes(query))) continue;
    highlightedNodeIds.add(s.nodeId);
    highlightedTeamIds.add(s.teamId);
    if (hasSearch && calloutNodeIds.length < 6) calloutNodeIds.push(s.nodeId);
  }
  if (hoveredTeamId) highlightedTeamIds.add(hoveredTeamId);
  return { active: true, highlightedNodeIds, highlightedTeamIds, calloutNodeIds, matchedCount: highlightedNodeIds.size };
}
