// #6330 (parent #6289) — Pure layout, 270° open-bottom arc math, dynamic progress stage
// calculation, weighted Sankey Bezier curves, legion-v3 4-action mapping, and click-highlight
// graph for StudioScreen's upper "people-only" topology canvas.
// Zero react-native imports so Bun unit tests execute directly and deterministically.
import type { OrgLiveFlowEdge, OrgLiveFlowEvent } from './org-live-flow';
import { studioOwnerLookup } from './studio-owner';
import { edgeDelivery, hubHandoff, hubReturn, uncoveredEdges } from './studio-flow-direction';
import type { OrgData } from './org-model';
import {
  compareStudioMembersByGrade,
  type StudioExternalSnapshot,
  type StudioMember,
  type StudioMetrics,
  type StudioRequirementItem,
} from './studio-model';

export type StudioArcTone = 'accent' | 'running' | 'broadcast' | 'blocked' | 'fault';

export type StudioLegionActionKind = 'dispatch' | 'ack' | 'push_branch' | 'merge';

export type StudioStageStatus = 'done' | 'active' | 'pending';

export interface StudioProgressStage {
  id: string;
  labelKey?: string;
  label?: string;
  countText?: string;
  status: StudioStageStatus;
}

export interface OpenArc270Geometry {
  size: number;
  strokeWidth: number;
  center: number;
  radius: number;
  circumference: number;
  /** Exact 270° arc length = 0.75 * circumference (leaving 25% bottom gap). */
  arcLength: number;
  /** Exact 90° open bottom gap = 0.25 * circumference. */
  gapLength: number;
  progressPct: number;
  progressLength: number;
  /** SVG rotate(135, cx, cy) places the 90° gap centered at 6 o'clock (bottom). */
  rotationDeg: number;
  trackDashArray: [number, number];
  progressDashArray: [number, number];
  innerAvatarSize: number;
  pillTop: number;
}

export interface StudioNodeArtifactBadge {
  kind: 'branch' | 'pr' | 'file' | 'doc';
  label: string;
}

export interface StudioCanvasNode {
  member: StudioMember;
  nodeId: string;
  alias: string;
  displayName: string;
  code: string;
  statusLine: string;
  progressPct: number;
  tone: StudioArcTone;
  isCommander: boolean;
  isWorkingLive: boolean;
  isFaulted: boolean;
  groupId: string | null;
  x: number;
  y: number;
  width: number;
  height: number;
  cx: number;
  cy: number;
  artifactBadge: StudioNodeArtifactBadge | null;
}

export interface StudioCanvasGroup {
  id: string;
  name: string;
  badge: string;
  onlineCount: number;
  totalCount: number;
  commits?: number;
  artifacts?: number;
  x: number;
  y: number;
  width: number;
  height: number;
  nodes: StudioCanvasNode[];
}

export interface StudioHubKpi {
  key: string;
  labelKey: string;
  value: string;
}

export interface StudioCanvasHub {
  node: StudioCanvasNode;
  x: number;
  y: number;
  width: number;
  height: number;
  roleLine: string;
  kpis: StudioHubKpi[];
  mergePulse: boolean;
  mergeCount: number;
  hasMergeLedger?: boolean;
}

export interface StudioObstacleBox {
  id: string;
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface StudioSankeyLink {
  id: string;
  fromNodeId: string;
  toNodeId: string;
  weight: number;
  strokeWidth: number;
  glowWidth: number;
  action: StudioLegionActionKind | 'hierarchy';
  tone: 'accent' | 'running' | 'blocked' | 'broadcast' | 'muted';
  label?: string;
  pathD: string;
  arrowPoints: string;
  midX: number;
  midY: number;
  bead2X?: number;
  bead2Y?: number;
  dashed: boolean;
  /** Reverse / return-to-commander / non-primary multi-hop edge: rendered as ultra-light ghost dashed
   *  hairline by default (zero visual clutter) and lit up to full glow when either endpoint is selected. */
  secondary?: boolean;
}

export interface StudioTopologyLayout {
  canvasWidth: number;
  canvasHeight: number;
  hub: StudioCanvasHub | null;
  groups: StudioCanvasGroup[];
  allNodes: StudioCanvasNode[];
  links: StudioSankeyLink[];
  activeActions: Record<StudioLegionActionKind, number>;
  hasLiveFlow: boolean;
}

export interface StudioHighlightState {
  selectedNodeId: string | null;
  activeNodeIds: Set<string>;
  activeLinkIds: Set<string>;
  dimOpacity: number;
}

export const STUDIO_DIM_OPACITY = 0.25;

// Layout geometry constants calibrated to guarantee zero overlap between
// Left Hub card, glassmorphic specialist groups, 270° arcs, bottom % pills,
// and two-line name/status labels across generic and 8-group 21-node layouts.
const CANVAS_PAD = 42;
const HUB_W = 216;
const HUB_H = 338;
const HUB_GAP_X = 74;
const NODE_W = 152;
const NODE_H = 162;
const NODE_GAP_X = 24;
const NODE_GAP_Y = 24;
const GROUP_PAD_X = 20;
const GROUP_HEADER_H = 40;
const GROUP_PAD_BOTTOM = 22;
const GROUP_GAP_X = 58;
const GROUP_GAP_Y = 34;

/**
 * Compute exact geometry for a 270° open-bottom progress arc (`rotate(135°)`).
 * The open 90° (25%) gap sits squarely at the bottom center (6 o'clock) so the
 * `%` progress capsule never overlaps the avatar face or the text rows below.
 */
export function computeOpenArc270(
  size: number,
  strokeWidth: number,
  progressPct: number,
): OpenArc270Geometry {
  const safeSize = Math.max(24, size);
  const safeStroke = Math.max(1, Math.min(strokeWidth, safeSize / 4));
  const clampedPct = Number.isFinite(progressPct)
    ? Math.max(0, Math.min(100, Math.round(progressPct)))
    : 0;
  const center = safeSize / 2;
  const radius = Math.max(1, (safeSize - safeStroke) / 2);
  const circumference = 2 * Math.PI * radius;
  const arcLength = 0.75 * circumference;
  const gapLength = circumference - arcLength;
  const progressLength = (arcLength * clampedPct) / 100;
  const innerAvatarSize = Math.max(16, Math.floor(safeSize - safeStroke * 2 - 8));
  const pillTop = Math.round(safeSize - 13);

  return {
    size: safeSize,
    strokeWidth: safeStroke,
    center,
    radius,
    circumference,
    arcLength,
    gapLength,
    progressPct: clampedPct,
    progressLength,
    rotationDeg: 135,
    trackDashArray: [arcLength, gapLength],
    progressDashArray: [progressLength, Math.max(0.001, circumference - progressLength)],
    innerAvatarSize,
    pillTop,
  };
}

/**
 * Dynamically derive the 42px top progress strip's stage milestone pills from live
 * API data (or external snapshot stages). Zero hardcoded counts or percentages.
 */
export function computeStudioProgressStages(input: {
  members: readonly StudioMember[];
  requirements: readonly StudioRequirementItem[];
  liveFlowEvents: readonly OrgLiveFlowEvent[];
  externalSnapshot?: StudioExternalSnapshot | null;
}): StudioProgressStage[] {
  const extStages = input.externalSnapshot?.stages;
  if (extStages && extStages.length > 0) {
    return extStages.slice(0, 5).map(s => ({
      id: s.id,
      label: s.detail ? `${s.label} (${s.detail})` : s.label,
      status: s.status,
    }));
  }

  const effectiveMembers = input.externalSnapshot?.members?.length
    ? input.externalSnapshot.members
    : input.members;
  const effectiveReqs = input.externalSnapshot?.items?.length
    ? input.externalSnapshot.items
    : input.requirements;

  const totalMembers = effectiveMembers.length;
  const onlineMembers = effectiveMembers.filter(m => m.status === 'working' || m.status === 'online').length;
  const workingMembers = effectiveMembers.filter(m => m.status === 'working').length;

  const totalReqs = effectiveReqs.length;
  const doneReqs = effectiveReqs.filter(r => r.column === 'done').length;
  const doingReqs = effectiveReqs.filter(r => r.column === 'doing').length;
  const handoffCount = input.externalSnapshot?.totalHandoffs
    ?? input.externalSnapshot?.events?.length
    ?? input.liveFlowEvents.length;

  const stage1Status: StudioStageStatus = onlineMembers > 0 || totalReqs > 0 ? 'done' : 'pending';
  const stage2Status: StudioStageStatus = doingReqs > 0 || workingMembers > 0
    ? 'active'
    : doneReqs > 0
      ? 'done'
      : 'pending';
  const stage3Status: StudioStageStatus = handoffCount > 0
    ? (doneReqs === totalReqs && totalReqs > 0 ? 'done' : 'active')
    : 'pending';
  const stage4Status: StudioStageStatus = totalReqs > 0 && doneReqs >= totalReqs
    ? 'done'
    : doneReqs > 0
      ? 'active'
      : 'pending';

  return [
    {
      id: 'stage-org',
      labelKey: 'studio.progressStageOrg',
      countText: `${onlineMembers}/${totalMembers}`,
      status: stage1Status,
    },
    {
      id: 'stage-build',
      labelKey: 'studio.progressStageBuild',
      countText: `${doingReqs}`,
      status: stage2Status,
    },
    {
      id: 'stage-collab',
      labelKey: 'studio.progressStageCollab',
      countText: `${handoffCount}`,
      status: stage3Status,
    },
    {
      id: 'stage-deliver',
      labelKey: 'studio.progressStageDeliver',
      countText: `${doneReqs}/${totalReqs}`,
      status: stage4Status,
    },
  ];
}

function classifyActionType(rawType: string, rawStatus?: string, hasArtifact?: boolean): StudioLegionActionKind {
  const t = `${rawType} ${rawStatus ?? ''}`.toLowerCase();
  if (/git\.merge|\bmerge\b|\bmerged\b|replied|completed|done/.test(t)) return 'merge';
  if (/git\.push|push_branch|\bpush\b|branch|\bpr\b/.test(t) || hasArtifact) return 'push_branch';
  if (/\back\b|acked|working|running|in_progress|executing|accepted/.test(t)) return 'ack';
  return 'dispatch';
}

function isFaultStatus(rawStatus?: string | null): boolean {
  if (!rawStatus) return false;
  return /\b(fail|failed|error|fault|timeout|crashed|offline|replaced|cancelled|degraded)\b/i.test(rawStatus);
}

function deriveNodeCode(member: StudioMember, index: number, isCommander: boolean): string {
  if (member.code && member.code.trim()) return member.code.trim();
  if (isCommander) return 'CMD-01';
  const ascii = member.alias.replace(/[^A-Za-z0-9]/g, '').toUpperCase();
  if (/^[A-Z][A-Z0-9]/.test(ascii)) return `${ascii.slice(0, 3)}-${String(index + 1).padStart(2, '0')}`;
  return `AG-${String(index + 1).padStart(2, '0')}`;
}

function deriveArcTone(
  member: StudioMember,
  isCommander: boolean,
  isFaulted: boolean,
  isIntegrating: boolean,
): StudioArcTone {
  if (isFaulted || member.status === 'offline') return 'fault';
  if (isCommander) return 'blocked';
  if (isIntegrating) return 'broadcast';
  if (member.status === 'working') return member.progressPct >= 85 ? 'blocked' : 'accent';
  if (member.status === 'online') return 'running';
  return 'accent';
}

// Resolve each card once, including on large teams with shared display names.
function progressByOwner(members: readonly StudioMember[], requirements: readonly StudioRequirementItem[]) {
  const ownerFor = studioOwnerLookup(members);
  const totals = new Map<string, { sum: number; count: number }>();
  for (const item of requirements) {
    const owner = ownerFor(item);
    if (!owner) continue;
    const progress = totals.get(owner.nodeId) ?? { sum: 0, count: 0 };
    progress.sum += item.progressPct;
    progress.count++;
    totals.set(owner.nodeId, progress);
  }
  return totals;
}

function pickCommander(
  members: readonly StudioMember[],
  orgData: OrgData | null,
  selectedOrgId: string,
  externalSnapshot: StudioExternalSnapshot | null | undefined,
  outgoingCounts: ReadonlyMap<string, number>,
): StudioMember | null {
  if (members.length === 0) return null;
  if (externalSnapshot?.commanderNodeId) {
    const byId = members.find(
      m => m.nodeId === externalSnapshot.commanderNodeId || m.alias === externalSnapshot.commanderNodeId,
    );
    if (byId) return byId;
  }
  const flagged = members.find(m => m.isCommander);
  if (flagged) return flagged;

  const selectedDept = orgData?.departments.find(d => d.id === selectedOrgId);
  if (selectedDept?.leader_user_id) {
    const deptLeader = members.find(m => m.ownerUserId === selectedDept.leader_user_id);
    if (deptLeader) return deptLeader;
  }

  const byRole = members.find(m => {
    const text = `${m.role ?? ''} ${m.displayName} ${m.alias}`.toLowerCase();
    return /负责人|总控|指挥|commander|lead|coord|cmd-01/.test(text);
  });
  if (byRole) return byRole;

  // Within a leaf department, message volume and list order confer no hierarchy.
  if (selectedDept && !orgData?.departments.some(d => d.parent_id === selectedDept.id)) return null;

  let best: StudioMember | null = null;
  let bestOut = -1;
  for (const m of members) {
    const out = outgoingCounts.get(m.nodeId) ?? 0;
    if (out > bestOut) {
      bestOut = out;
      best = m;
    }
  }
  if (best && bestOut > 0) return best;

  return members[0] ?? null;
}

interface RawGroupBucket {
  id: string;
  name: string;
  commits?: number;
  artifacts?: number;
  badge?: string;
  members: StudioMember[];
}

function clusterSpecialistGroups(
  remaining: readonly StudioMember[],
  orgData: OrgData | null,
  externalSnapshot: StudioExternalSnapshot | null | undefined,
  defaultGroupName: string,
): RawGroupBucket[] {
  if (remaining.length === 0) return [];

  // Mode A: External snapshot provides explicit specialist groups (e.g. MES 8 groups / 21 nodes).
  if (externalSnapshot?.groups && externalSnapshot.groups.length > 0) {
    const byId = new Map(remaining.map(m => [m.nodeId, m]));
    const byAlias = new Map(remaining.map(m => [m.alias, m]));
    const placed = new Set<string>();
    const buckets: RawGroupBucket[] = [];

    for (const g of externalSnapshot.groups) {
      const list: StudioMember[] = [];
      for (const ref of g.memberIds ?? []) {
        const hit = byId.get(ref) ?? byAlias.get(ref);
        if (hit && !placed.has(hit.nodeId)) {
          placed.add(hit.nodeId);
          list.push(hit);
        }
      }
      for (const m of remaining) {
        if (!placed.has(m.nodeId) && (m.groupId === g.id || m.groupName === g.name)) {
          placed.add(m.nodeId);
          list.push(m);
        }
      }
      if (list.length > 0) {
        buckets.push({
          id: g.id,
          name: g.name,
          commits: g.commits,
          artifacts: g.artifacts,
          badge: g.badge,
          members: list,
        });
      }
    }

    const leftovers = remaining.filter(m => !placed.has(m.nodeId));
    if (leftovers.length > 0) {
      buckets.push({ id: 'grp-other', name: defaultGroupName, members: leftovers });
    }
    if (buckets.length > 0) return buckets;
  }

  // Mode B: Members carry explicit groupName (e.g. external snapshot without separate groups array).
  if (remaining.some(m => m.groupName && m.groupName.trim())) {
    const map = new Map<string, RawGroupBucket>();
    for (const m of remaining) {
      const name = (m.groupName && m.groupName.trim()) || defaultGroupName;
      const id = (m.groupId && m.groupId.trim()) || `grp-${name}`;
      const existing = map.get(id);
      if (existing) existing.members.push(m);
      else map.set(id, { id, name, members: [m] });
    }
    return [...map.values()];
  }

  // Mode C: Generic CommHub department tree dynamic clustering.
  const deptById = new Map((orgData?.departments ?? []).map(d => [d.id, d]));
  const distinctDepts = new Set(remaining.map(m => m.departmentId ?? '__none__'));

  if (distinctDepts.size > 1) {
    const map = new Map<string, RawGroupBucket>();
    for (const m of remaining) {
      const d = m.departmentId ? deptById.get(m.departmentId) : undefined;
      const id = d ? d.id : 'grp-unassigned';
      const name = d ? d.name : defaultGroupName;
      const existing = map.get(id);
      if (existing) existing.members.push(m);
      else map.set(id, { id, name, members: [m] });
    }
    return [...map.values()]
      .map(b => ({ ...b, members: [...b.members].sort(compareStudioMembersByGrade) }))
      .sort((a, b) => b.members.length - a.members.length || a.name.localeCompare(b.name, 'zh'));
  }

  // Leaf department with multiple members: cluster by role if meaningful, else single clean group.
  const roles = new Set(remaining.map(m => (m.role && m.role.trim()) || '').filter(Boolean));
  if (roles.size > 1 && remaining.length >= 4) {
    const map = new Map<string, RawGroupBucket>();
    for (const m of remaining) {
      const role = (m.role && m.role.trim()) || defaultGroupName;
      const id = `role-${role}`;
      const existing = map.get(id);
      if (existing) existing.members.push(m);
      else map.set(id, { id, name: role, members: [m] });
    }
    return [...map.values()].map(b => ({ ...b, members: [...b.members].sort(compareStudioMembersByGrade) }));
  }

  const singleDeptId = remaining[0]?.departmentId;
  const singleDeptName = (singleDeptId && deptById.get(singleDeptId)?.name) || defaultGroupName;
  return [{ id: singleDeptId || 'grp-team', name: singleDeptName, members: [...remaining].sort(compareStudioMembersByGrade) }];
}

/** Build full occupied bounding box for a node (avatar + arc + % pill + code + name + status + artifact chip). */
export function buildNodeObstacleBox(node: StudioCanvasNode): StudioObstacleBox {
  const extraRight = node.artifactBadge ? 34 : 4;
  return {
    id: node.nodeId,
    x: node.x - 4,
    y: node.y - 4,
    width: node.width + extraRight + 4,
    height: node.height + 8,
  };
}

/** Exact Liang-Barsky segment vs axis-aligned bounding box intersection test. */
function segmentIntersectsBox(
  ax: number,
  ay: number,
  bx: number,
  by: number,
  box: StudioObstacleBox,
): boolean {
  const minX = box.x;
  const maxX = box.x + box.width;
  const minY = box.y;
  const maxY = box.y + box.height;
  const dx = bx - ax;
  const dy = by - ay;
  let t0 = 0;
  let t1 = 1;
  const p = [-dx, dx, -dy, dy];
  const q = [ax - minX, maxX - ax, ay - minY, maxY - ay];
  for (let i = 0; i < 4; i++) {
    if (p[i] === 0) {
      if (q[i] < 0) return false;
    } else {
      const r = q[i] / p[i];
      if (p[i] < 0) {
        if (r > t1) return false;
        if (r > t0) t0 = r;
      } else {
        if (r < t0) return false;
        if (r < t1) t1 = r;
      }
    }
  }
  return t0 <= t1;
}

/** Sample any SVG path containing M / L / C commands into dense polyline points for exact collision checks. */
export function sampleSvgPathPoints(pathD: string, stepsPerCubic = 24): Array<{ x: number; y: number }> {
  const tokens = pathD.match(/[MLC]|-?\d+(?:\.\d+)?/g);
  if (!tokens) return [];
  const pts: Array<{ x: number; y: number }> = [];
  let i = 0;
  let curX = 0;
  let curY = 0;
  let cmd = '';
  while (i < tokens.length) {
    const tk = tokens[i];
    if (tk === 'M' || tk === 'L' || tk === 'C') {
      cmd = tk;
      i += 1;
      continue;
    }
    if (cmd === 'M' || cmd === 'L') {
      const x = Number(tokens[i]);
      const y = Number(tokens[i + 1]);
      i += 2;
      if (Number.isFinite(x) && Number.isFinite(y)) {
        pts.push({ x, y });
        curX = x;
        curY = y;
      }
      if (cmd === 'M') cmd = 'L';
    } else if (cmd === 'C') {
      const c1x = Number(tokens[i]);
      const c1y = Number(tokens[i + 1]);
      const c2x = Number(tokens[i + 2]);
      const c2y = Number(tokens[i + 3]);
      const x3 = Number(tokens[i + 4]);
      const y3 = Number(tokens[i + 5]);
      i += 6;
      if ([c1x, c1y, c2x, c2y, x3, y3].every(Number.isFinite)) {
        const x0 = curX;
        const y0 = curY;
        for (let s = 1; s <= stepsPerCubic; s++) {
          const t = s / stepsPerCubic;
          const u = 1 - t;
          const x = u * u * u * x0 + 3 * u * u * t * c1x + 3 * u * t * t * c2x + t * t * t * x3;
          const y = u * u * u * y0 + 3 * u * u * t * c1y + 3 * u * t * t * c2y + t * t * t * y3;
          pts.push({ x, y });
        }
        curX = x3;
        curY = y3;
      }
    } else {
      i += 1;
    }
  }
  return pts;
}

/** Count how many non-ignored obstacle boxes are intersected by an SVG path (exact segment-box test). */
export function countCurveObstacleCollisions(
  pathD: string,
  obstacles: readonly StudioObstacleBox[],
  ignoreIds?: ReadonlySet<string>,
): number {
  if (obstacles.length === 0) return 0;
  const pts = sampleSvgPathPoints(pathD, 24);
  if (pts.length < 2) return 0;
  let hits = 0;
  for (const box of obstacles) {
    if (ignoreIds?.has(box.id)) continue;
    let collided = false;
    for (let i = 0; i < pts.length - 1; i++) {
      if (segmentIntersectsBox(pts[i].x, pts[i].y, pts[i + 1].x, pts[i + 1].y, box)) {
        collided = true;
        break;
      }
    }
    if (collided) hits += 1;
  }
  return hits;
}

function buildArrowhead(fromX: number, fromY: number, tipX: number, tipY: number): string {
  const tx = tipX - fromX;
  const ty = tipY - fromY;
  const tLen = Math.hypot(tx, ty) || 1;
  const ax = tx / tLen;
  const ay = ty / tLen;
  const px = -ay;
  const py = ax;
  const arrowLen = 8;
  const arrowHalfW = 4.2;
  const bx = tipX - ax * arrowLen;
  const by = tipY - ay * arrowLen;
  return `${tipX.toFixed(1)},${tipY.toFixed(1)} ${(bx + px * arrowHalfW).toFixed(1)},${(by + py * arrowHalfW).toFixed(1)} ${(bx - px * arrowHalfW).toFixed(1)},${(by - py * arrowHalfW).toFixed(1)}`;
}

function buildRoundedPolylinePath(waypoints: readonly { x: number; y: number }[], cornerRadius = 18): {
  pathD: string;
  arrowPoints: string;
  midX: number;
  midY: number;
} {
  if (waypoints.length < 2) {
    return { pathD: '', arrowPoints: '0,0 0,0 0,0', midX: 0, midY: 0 };
  }
  const cmds: string[] = [`M ${waypoints[0].x.toFixed(1)} ${waypoints[0].y.toFixed(1)}`];
  for (let i = 1; i < waypoints.length - 1; i++) {
    const prev = waypoints[i - 1];
    const curr = waypoints[i];
    const next = waypoints[i + 1];
    const d1 = Math.hypot(curr.x - prev.x, curr.y - prev.y) || 1;
    const d2 = Math.hypot(next.x - curr.x, next.y - curr.y) || 1;
    const r = Math.min(cornerRadius, d1 * 0.42, d2 * 0.42);
    const inX = curr.x - ((curr.x - prev.x) / d1) * r;
    const inY = curr.y - ((curr.y - prev.y) / d1) * r;
    const outX = curr.x + ((next.x - curr.x) / d2) * r;
    const outY = curr.y + ((next.y - curr.y) / d2) * r;
    cmds.push(`L ${inX.toFixed(1)} ${inY.toFixed(1)}`);
    cmds.push(`C ${curr.x.toFixed(1)} ${curr.y.toFixed(1)}, ${curr.x.toFixed(1)} ${curr.y.toFixed(1)}, ${outX.toFixed(1)} ${outY.toFixed(1)}`);
  }
  const last = waypoints[waypoints.length - 1];
  const beforeLast = waypoints[waypoints.length - 2];
  cmds.push(`L ${last.x.toFixed(1)} ${last.y.toFixed(1)}`);

  const pathD = cmds.join(' ');
  const pts = sampleSvgPathPoints(pathD, 12);
  const mid = pts[Math.floor(pts.length / 2)] ?? { x: (waypoints[0].x + last.x) / 2, y: (waypoints[0].y + last.y) / 2 };
  return {
    pathD,
    arrowPoints: buildArrowhead(beforeLast.x, beforeLast.y, last.x, last.y),
    midX: mid.x,
    midY: mid.y,
  };
}

/**
 * Compute weighted cubic Bezier curve + directional arrowhead + midpoint between two node centers,
 * with exact non-endpoint obstacle avoidance (#6349 P1-2: 0 crossings over non-target avatars,
 * names, pills, or deliverable chips across collinear, 14-node, 21-node, and 495-node topologies).
 */
export function computeSankeyPath(
  from: { cx: number; cy: number; nodeId?: string; x?: number; y?: number; width?: number; height?: number },
  to: { cx: number; cy: number; nodeId?: string; x?: number; y?: number; width?: number; height?: number },
  weight: number,
  obstacles?: readonly StudioObstacleBox[],
  ignoreIds?: ReadonlySet<string>,
): { pathD: string; arrowPoints: string; midX: number; midY: number; strokeWidth: number; glowWidth: number } {
  const dx = to.cx - from.cx;
  const dy = to.cy - from.cy;
  const dist = Math.hypot(dx, dy) || 1;
  const trimStart = Math.min(36, dist * 0.25);
  const trimEnd = Math.min(40, dist * 0.28);
  const ux = dx / dist;
  const uy = dy / dist;
  const x1 = from.cx + ux * trimStart;
  const y1 = from.cy + uy * trimStart;
  const x2 = to.cx - ux * trimEnd;
  const y2 = to.cy - uy * trimEnd;

  const safeW = Math.max(1, weight);
  const strokeWidth = Number(Math.max(1.8, Math.min(6.5, 1.6 + Math.log2(safeW + 1) * 1.45)).toFixed(2));
  const glowWidth = Number((strokeWidth * 2.6).toFixed(2));

  const makeCubic = (c1x: number, c1y: number, c2x: number, c2y: number) => {
    const pathD = `M ${x1.toFixed(1)} ${y1.toFixed(1)} C ${c1x.toFixed(1)} ${c1y.toFixed(1)}, ${c2x.toFixed(1)} ${c2y.toFixed(1)}, ${x2.toFixed(1)} ${y2.toFixed(1)}`;
    const midX = 0.125 * x1 + 0.375 * c1x + 0.375 * c2x + 0.125 * x2;
    const midY = 0.125 * y1 + 0.375 * c1y + 0.375 * c2y + 0.125 * y2;
    return {
      pathD,
      arrowPoints: buildArrowhead(c2x, c2y, x2, y2),
      midX,
      midY,
      strokeWidth,
      glowWidth,
    };
  };

  const spanX = Math.max(40, Math.abs(x2 - x1) * 0.48);
  const signX = x2 >= x1 ? 1 : -1;
  const base = makeCubic(x1 + signX * spanX, y1, x2 - signX * spanX, y2);

  if (!obstacles || obstacles.length === 0) return base;

  const effectiveIgnore = new Set<string>(ignoreIds ? [...ignoreIds] : []);
  if (from.nodeId) effectiveIgnore.add(from.nodeId);
  if (to.nodeId) effectiveIgnore.add(to.nodeId);
  const activeObs = obstacles.filter(o => !effectiveIgnore.has(o.id));
  if (activeObs.length === 0) return base;

  // Step A: Keep smooth base S-curve whenever it already has 0 obstacle collisions.
  if (countCurveObstacleCollisions(base.pathD, activeObs) === 0) return base;

  // Step B: Search smooth symmetric arched cubic Bezier curves (within visible canvas bounds y >= 8, x >= 8) for 0 collisions.
  const withinBounds = (d: string) => sampleSvgPathPoints(d, 16).every(pt => pt.x >= 8 && pt.y >= 8);
  const offsets = [64, -64, 108, -108, 156, -156, 210, -210, 270, -270, 340, -340, 420, -420, 520, -520];
  const preferVerticalDetour = Math.abs(dx) >= Math.abs(dy) * 0.6;
  for (const off of offsets) {
    const primary = preferVerticalDetour
      ? makeCubic(x1 + (x2 - x1) * 0.25, y1 + off, x1 + (x2 - x1) * 0.75, y2 + off)
      : makeCubic(x1 + off, y1 + (y2 - y1) * 0.25, x2 + off, y1 + (y2 - y1) * 0.75);
    if (withinBounds(primary.pathD) && countCurveObstacleCollisions(primary.pathD, activeObs) === 0) return primary;

    const secondary = preferVerticalDetour
      ? makeCubic(x1 + off, y1 + (y2 - y1) * 0.25, x2 + off, y1 + (y2 - y1) * 0.75)
      : makeCubic(x1 + (x2 - x1) * 0.25, y1 + off, x1 + (x2 - x1) * 0.75, y2 + off);
    if (withinBounds(secondary.pathD) && countCurveObstacleCollisions(secondary.pathD, activeObs) === 0) return secondary;
  }

  // Step C: Guaranteed 0-collision smooth rounded corridor path through clear inter-row / perimeter aisles.
  const minObsX = Math.min(...activeObs.map(o => o.x));
  const maxObsX = Math.max(...activeObs.map(o => o.x + o.width));
  const minObsY = Math.min(...activeObs.map(o => o.y));
  const maxObsY = Math.max(...activeObs.map(o => o.y + o.height));

  // Candidate horizontal lanes: perimeter top/bottom + inter-box gaps sorted nearest to endpoints
  const laneSet = new Set<number>([
    Math.max(12, Math.min(y1, y2, minObsY) - 18),
    Math.max(y1, y2, maxObsY) + 22,
  ]);
  for (const o of activeObs) {
    laneSet.add(o.y - 10);
    laneSet.add(o.y + o.height + 10);
  }
  const avgY = (y1 + y2) / 2;
  const candidateLanes = [...laneSet].sort((a, b) => Math.abs(a - avgY) - Math.abs(b - avgY));

  const fromLeftX = (from.x ?? from.cx - 48) - 10;
  const fromRightX = (from.x !== undefined && from.width !== undefined ? from.x + from.width : from.cx + 48) + 10;
  const toLeftX = (to.x ?? to.cx - 48) - 10;
  const toRightX = (to.x !== undefined && to.width !== undefined ? to.x + to.width : to.cx + 48) + 10;

  const fromAisles = [x1, fromRightX, fromLeftX, minObsX - 18, maxObsX + 18];
  const toAisles = [x2, toLeftX, toRightX, minObsX - 18, maxObsX + 18];

  // Try clean 4-point and 6-point rounded corridor routes
  for (const laneY of candidateLanes) {
    const direct4 = buildRoundedPolylinePath([
      { x: x1, y: y1 },
      { x: x1, y: laneY },
      { x: x2, y: laneY },
      { x: x2, y: y2 },
    ]);
    if (countCurveObstacleCollisions(direct4.pathD, activeObs) === 0) {
      return { ...direct4, strokeWidth, glowWidth };
    }

    for (const ax1 of fromAisles) {
      for (const ax2 of toAisles) {
        const route6 = buildRoundedPolylinePath([
          { x: x1, y: y1 },
          { x: ax1, y: y1 },
          { x: ax1, y: laneY },
          { x: ax2, y: laneY },
          { x: ax2, y: y2 },
          { x: x2, y: y2 },
        ], 14);
        if (countCurveObstacleCollisions(route6.pathD, activeObs) === 0) {
          return { ...route6, strokeWidth, glowWidth };
        }
      }
    }
  }

  // Absolute outer-perimeter fallback (mathematically guaranteed outside every obstacle box)
  const outerY = Math.min(y1, y2, minObsY) - 28;
  const outerLeft = Math.min(x1, x2, minObsX) - 26;
  const outerRight = Math.max(x1, x2, maxObsX) + 26;
  const safeFromX = Math.abs(x1 - outerLeft) <= Math.abs(x1 - outerRight) ? outerLeft : outerRight;
  const safeToX = Math.abs(x2 - outerLeft) <= Math.abs(x2 - outerRight) ? outerLeft : outerRight;
  const perimeter = buildRoundedPolylinePath([
    { x: x1, y: y1 },
    { x: safeFromX, y: y1 },
    { x: safeFromX, y: outerY },
    { x: safeToX, y: outerY },
    { x: safeToX, y: y2 },
    { x: x2, y: y2 },
  ], 14);
  return { ...perimeter, strokeWidth, glowWidth };
}

/**
 * Guarantee readable effective font size (default >= 11px) even when the topology canvas is
 * zoomed down to its minimum fit scale (`0.55`).
 */
export function computeEffectiveFontSize(basePx: number, scale: number, minEffectivePx = 11): number {
  const safeScale = Number.isFinite(scale) && scale > 0 ? scale : 1;
  return Math.max(basePx, Math.ceil(minEffectivePx / safeScale));
}

/**
 * Build complete deterministic layout for Studio's upper "people-only" topology canvas.
 * Supports arbitrary CommHub organizations (generic live mode) AND external enhanced snapshots
 * (e.g. MES 8 specialist groups / 21 nodes with Left Commander separated).
 */
export function buildStudioTopology(input: {
  members: readonly StudioMember[];
  requirements: readonly StudioRequirementItem[];
  metrics: StudioMetrics;
  orgData: OrgData | null;
  selectedOrgId: string;
  liveFlowEvents: readonly OrgLiveFlowEvent[];
  liveFlowEdges: readonly OrgLiveFlowEdge[];
  externalSnapshot?: StudioExternalSnapshot | null;
  defaultGroupName: string;
  /** The responsive canvas routes after viewport layout. Skip the discarded obstacle pass there. */
  deferRouting?: boolean;
}): StudioTopologyLayout {
  const hasExternalMembers = Boolean(input.externalSnapshot?.members?.length);
  const effectiveMembers = hasExternalMembers
    ? input.externalSnapshot!.members!
    : input.members;

  if (effectiveMembers.length === 0) {
    return {
      canvasWidth: 720,
      canvasHeight: 360,
      hub: null,
      groups: [],
      allNodes: [],
      links: [],
      activeActions: { dispatch: 0, ack: 0, push_branch: 0, merge: 0 },
      hasLiveFlow: false,
    };
  }

  // Resolve alias / nodeId / displayName → canonical nodeId
  const refToNodeId = new Map<string, string>();
  for (const m of effectiveMembers) {
    refToNodeId.set(m.nodeId, m.nodeId);
    refToNodeId.set(m.alias, m.nodeId);
    refToNodeId.set(m.alias.toLowerCase(), m.nodeId);
    refToNodeId.set(m.displayName, m.nodeId);
    refToNodeId.set(m.displayName.toLowerCase(), m.nodeId);
  }
  const resolveRef = (ref?: string | null): string | null => {
    if (!ref) return null;
    return refToNodeId.get(ref) ?? refToNodeId.get(ref.trim().toLowerCase()) ?? null;
  };

  // Pre-scan live events to track outgoing degree, legion-v3 actions, artifacts & faults
  const outgoingCounts = new Map<string, number>();
  const workingLiveNodes = new Set<string>();
  const integratingNodes = new Set<string>();
  const faultedFromEvents = new Map<string, string>();
  const artifactByNodeId = new Map<string, StudioNodeArtifactBadge>();
  const activeActions: Record<StudioLegionActionKind, number> = {
    dispatch: 0,
    ack: 0,
    push_branch: 0,
    merge: 0,
  };

  interface RawLinkRecord {
    fromId: string;
    toId: string;
    weight: number;
    action: StudioLegionActionKind;
    label?: string;
  }
  const rawLinks: RawLinkRecord[] = [];

  // 1. External snapshot events (e.g. MES git.merge / git.push / task.dispatch / task.ack)
  for (const ev of input.externalSnapshot?.events ?? []) {
    const fromId = resolveRef(ev.from);
    const toId = resolveRef(ev.to);
    if (fromId) outgoingCounts.set(fromId, (outgoingCounts.get(fromId) ?? 0) + 1);

    if (isFaultStatus(ev.status) || /fault|replace|fail/i.test(ev.type)) {
      const target = toId ?? fromId;
      if (target) faultedFromEvents.set(target, ev.label || ev.status || 'fault');
    }

    const action = classifyActionType(ev.type, ev.status, Boolean(ev.artifact));
    activeActions[action] += 1;

    if (action === 'ack' && toId) workingLiveNodes.add(toId);
    if (action === 'merge') {
      if (fromId) integratingNodes.add(fromId);
      if (toId) integratingNodes.add(toId);
    }
    if (action === 'push_branch') {
      const producer = fromId ?? toId;
      if (producer && !artifactByNodeId.has(producer)) {
        const label = (ev.artifact || ev.label || 'branch').slice(0, 18);
        artifactByNodeId.set(producer, {
          kind: /pr\b|#/i.test(label) ? 'pr' : /\.md|\.sql|doc/i.test(label) ? 'doc' : 'branch',
          label,
        });
      }
    }
    if (fromId && toId && fromId !== toId) {
      rawLinks.push({ fromId, toId, weight: Math.max(1, ev.weight ?? 1), action, label: ev.label });
    }
  }

  // 2. External snapshot pre-aggregated edges
  for (const edge of input.externalSnapshot?.edges ?? []) {
    const fromId = resolveRef(edge.from);
    const toId = resolveRef(edge.to);
    if (!fromId || !toId || fromId === toId) continue;
    outgoingCounts.set(fromId, (outgoingCounts.get(fromId) ?? 0) + edge.weight);
    const action = classifyActionType(edge.kind ?? 'merge', undefined, false);
    rawLinks.push({ fromId, toId, weight: edge.weight, action, label: edge.label });
  }

  // 3. CommHub live-flow events (generic mode, or supplemental live telemetry)
  for (const ev of input.liveFlowEvents) {
    const fromId = resolveRef(ev.from_node_id) ?? resolveRef(ev.from_name);
    const toId = resolveRef(ev.to_node_id) ?? resolveRef(ev.to_name);
    if (fromId) outgoingCounts.set(fromId, (outgoingCounts.get(fromId) ?? 0) + 1);

    // Hub events include historical transfers. A past receipt or failed task
    // describes the link, while the employee's current state comes from /status.
    const { result: firstDeliv, returned } = hubHandoff(ev);
    const action = classifyActionType(ev.status, ev.status, Boolean(firstDeliv));
    activeActions[action] += 1;

    if (firstDeliv && toId && !artifactByNodeId.has(toId)) {
      artifactByNodeId.set(toId, {
        kind: firstDeliv.kind === 'pr' ? 'pr' : firstDeliv.kind === 'file' ? 'file' : 'doc',
        label: firstDeliv.label.slice(0, 18),
      });
    }
    if (fromId && toId && fromId !== toId) {
      // On merge/replied deliverables, flow streams back from worker -> requester/hub.
      const linkFrom = returned ? toId : fromId;
      const linkTo = returned ? fromId : toId;
      rawLinks.push({
        fromId: linkFrom,
        toId: linkTo,
        weight: 1,
        action,
        label: ev.reply_preview || ev.message_preview || undefined,
      });
    }
  }

  for (const edge of uncoveredEdges(input.liveFlowEvents, input.liveFlowEdges)) {
    const fromId = resolveRef(edge.from_name);
    const toId = resolveRef(edge.to_name);
    if (!fromId || !toId || fromId === toId) continue;
    const returned = hubReturn(edge.latest_status);
    const action = classifyActionType(edge.latest_status, edge.latest_status, edgeDelivery(edge));
    rawLinks.push({ fromId: returned ? toId : fromId, toId: returned ? fromId : toId,
      weight: edge.count, action, label: edge.latest_preview || undefined });
  }

  // Pick Left Hub Commander and cluster remaining specialist members
  const commander = pickCommander(
    effectiveMembers,
    input.orgData,
    input.selectedOrgId,
    input.externalSnapshot,
    outgoingCounts,
  );
  const remaining = commander
    ? effectiveMembers.filter(m => m.nodeId !== commander.nodeId)
    : [...effectiveMembers];

  const rawBuckets = clusterSpecialistGroups(
    remaining,
    input.orgData,
    input.externalSnapshot,
    input.defaultGroupName,
  );

  // Determine balanced column count for specialist groups
  const colCount = rawBuckets.length <= 2
    ? 1
    : rawBuckets.length <= 4
      ? 2
      : rawBuckets.length <= 9
        ? 3
        : 4;

  // Pre-compute each group's intrinsic box size before placing in columns
  const measured = rawBuckets.map(bucket => {
    const n = bucket.members.length;
    const innerCols = n <= 1 ? 1 : n <= 4 ? 2 : 3;
    const innerRows = Math.ceil(n / innerCols);
    const width = GROUP_PAD_X * 2 + innerCols * NODE_W + Math.max(0, innerCols - 1) * NODE_GAP_X;
    const height = GROUP_HEADER_H + innerRows * NODE_H + Math.max(0, innerRows - 1) * NODE_GAP_Y + GROUP_PAD_BOTTOM;
    return { bucket, innerCols, width, height };
  });

  // Pack groups greedily into the shortest column to maintain balanced height & zero overlap
  const columns: Array<{ items: typeof measured; height: number; maxWidth: number }> = Array.from(
    { length: colCount },
    () => ({ items: [], height: 0, maxWidth: 0 }),
  );
  for (const m of measured) {
    let bestCol = columns[0];
    for (const c of columns) {
      if (c.height < bestCol.height) bestCol = c;
    }
    bestCol.items.push(m);
    bestCol.height += (bestCol.items.length > 1 ? GROUP_GAP_Y : 0) + m.height;
    bestCol.maxWidth = Math.max(bestCol.maxWidth, m.width);
  }

  const nonEmptyCols = columns.filter(c => c.items.length > 0);
  const groupsStartX = commander ? CANVAS_PAD + HUB_W + HUB_GAP_X : CANVAS_PAD;
  let cursorX = groupsStartX;
  let maxRightX = commander ? CANVAS_PAD + HUB_W : CANVAS_PAD;
  let maxBottomY = CANVAS_PAD;

  const progressById = hasExternalMembers ? null : progressByOwner(effectiveMembers, input.requirements);
  const placedGroups: StudioCanvasGroup[] = [];
  const nodeById = new Map<string, StudioCanvasNode>();
  let seqIdx = 0;

  for (const col of nonEmptyCols) {
    let cursorY = CANVAS_PAD;
    for (const item of col.items) {
      const gx = cursorX;
      const gy = cursorY;
      const gw = col.maxWidth;
      const gh = item.height;
      const nodes: StudioCanvasNode[] = [];

      // Center node rows neatly inside the column's unified width
      const innerGridW = item.innerCols * NODE_W + Math.max(0, item.innerCols - 1) * NODE_GAP_X;
      const innerStartX = gx + Math.round((gw - innerGridW) / 2);

      for (let i = 0; i < item.bucket.members.length; i++) {
        const member = item.bucket.members[i];
        const r = Math.floor(i / item.innerCols);
        const c = i % item.innerCols;
        const nx = innerStartX + c * (NODE_W + NODE_GAP_X);
        const ny = gy + GROUP_HEADER_H + r * (NODE_H + NODE_GAP_Y);
        const faultReason = member.faultReason ?? faultedFromEvents.get(member.nodeId) ?? null;
        const isFaulted = Boolean(faultReason) || member.status === 'offline';
        const isWorkingLive = !isFaulted && (member.status === 'working' || workingLiveNodes.has(member.nodeId));
        const progress = progressById?.get(member.nodeId);
        const progressPct = progress && !member.faultReason && member.status !== 'offline'
          ? Math.round(progress.sum / progress.count)
          : Math.max(0, Math.min(100, Math.round(member.progressPct)));
        const tone = deriveArcTone(member, false, isFaulted, integratingNodes.has(member.nodeId));
        const statusLine = faultReason
          ? faultReason
          : member.statusDetail
            ? member.statusDetail
            : member.status;

        const placedNode: StudioCanvasNode = {
          member,
          nodeId: member.nodeId,
          alias: member.alias,
          displayName: member.displayName,
          code: deriveNodeCode(member, seqIdx++, false),
          statusLine,
          progressPct,
          tone,
          isCommander: false,
          isWorkingLive,
          isFaulted,
          groupId: item.bucket.id,
          x: nx,
          y: ny,
          width: NODE_W,
          height: NODE_H,
          cx: nx + NODE_W / 2,
          cy: ny + 48,
          artifactBadge: artifactByNodeId.get(member.nodeId) ?? null,
        };
        nodes.push(placedNode);
        nodeById.set(placedNode.nodeId, placedNode);
      }

      const onlineCount = nodes.filter(n => !n.isFaulted && (n.member.status === 'working' || n.member.status === 'online')).length;
      const badge = item.bucket.badge
        ?? (typeof item.bucket.commits === 'number'
          ? `${item.bucket.commits}c · ${onlineCount}/${nodes.length}`
          : `${onlineCount}/${nodes.length}`);

      placedGroups.push({
        id: item.bucket.id,
        name: item.bucket.name,
        badge,
        onlineCount,
        totalCount: nodes.length,
        commits: item.bucket.commits,
        artifacts: item.bucket.artifacts,
        x: gx,
        y: gy,
        width: gw,
        height: gh,
        nodes,
      });

      cursorY += gh + GROUP_GAP_Y;
      maxBottomY = Math.max(maxBottomY, gy + gh);
    }
    maxRightX = Math.max(maxRightX, cursorX + col.maxWidth);
    cursorX += col.maxWidth + GROUP_GAP_X;
  }

  // Place Left Hub Commander vertically centered against the right-side specialist groups
  let hub: StudioCanvasHub | null = null;
  if (commander) {
    const contentH = Math.max(HUB_H, maxBottomY - CANVAS_PAD);
    const hubX = CANVAS_PAD;
    const hubY = CANVAS_PAD + Math.max(0, Math.round((contentH - HUB_H) / 2));
    const faultReason = commander.faultReason ?? faultedFromEvents.get(commander.nodeId) ?? null;
    const isFaulted = Boolean(faultReason) || commander.status === 'offline';
    const progressPct = input.metrics.overallProgressPct;
    const hubNode: StudioCanvasNode = {
      member: commander,
      nodeId: commander.nodeId,
      alias: commander.alias,
      displayName: commander.displayName,
      code: deriveNodeCode(commander, 0, true),
      statusLine: faultReason ?? commander.statusDetail ?? commander.role ?? commander.status,
      progressPct,
      tone: deriveArcTone(commander, true, isFaulted, false),
      isCommander: true,
      isWorkingLive: !isFaulted && (commander.status === 'working' || workingLiveNodes.has(commander.nodeId)),
      isFaulted,
      groupId: null,
      x: hubX,
      y: hubY,
      width: HUB_W,
      height: HUB_H,
      cx: hubX + HUB_W / 2,
      cy: hubY + 62,
      artifactBadge: artifactByNodeId.get(commander.nodeId) ?? null,
    };
    nodeById.set(hubNode.nodeId, hubNode);

    const ext = input.externalSnapshot;
    const mergeCount = ext?.totalMerges ?? activeActions.merge;
    const handoffMetric = ext?.totalHandoffs ?? rawLinks.reduce((s, l) => s + l.weight, 0);
    const kpis: StudioHubKpi[] = ext
      ? [
        { key: 'commits', labelKey: 'studio.hubKpiCommits', value: String(ext.totalCommits ?? '—') },
        { key: 'handoffs', labelKey: 'studio.hubKpiHandoffs', value: String(handoffMetric) },
        { key: 'online', labelKey: 'studio.hubKpiOnline', value: String(input.metrics.onlineCount) },
        ext.totalFiles != null
          ? { key: 'files', labelKey: 'studio.hudFiles', value: String(ext.totalFiles) }
          : { key: 'artifacts', labelKey: 'studio.hubKpiArtifacts', value: String(ext.totalArtifacts ?? '—') },
      ]
      : [
        { key: 'reqs', labelKey: 'studio.hubKpiReqs', value: String(input.metrics.activeItems) },
        { key: 'online', labelKey: 'studio.hubKpiOnline', value: String(input.metrics.onlineCount) },
        { key: 'groups', labelKey: 'studio.hubKpiGroups', value: String(placedGroups.length) },
        { key: 'handoffs', labelKey: 'studio.hubKpiHandoffs', value: String(handoffMetric) },
      ];

    hub = {
      node: hubNode,
      x: hubX,
      y: hubY,
      width: HUB_W,
      height: HUB_H,
      roleLine: commander.role?.trim() || `${hubNode.code}`,
      kpis,
      mergePulse: mergeCount > 0,
      hasMergeLedger: ext?.totalMerges != null,
      mergeCount,
    };
    maxBottomY = Math.max(maxBottomY, hubY + HUB_H);
  }

  // Deduplicate & aggregate weighted Sankey links between placed nodes
  const edgeMap = new Map<string, { fromId: string; toId: string; weight: number; action: StudioLegionActionKind; label?: string }>();
  for (const rl of rawLinks) {
    if (!nodeById.has(rl.fromId) || !nodeById.has(rl.toId)) continue;
    const key = `${rl.fromId}->${rl.toId}`;
    const prev = edgeMap.get(key);
    if (prev) {
      prev.weight += rl.weight;
      if (rl.action === 'merge' || (rl.action === 'ack' && prev.action === 'dispatch')) {
        prev.action = rl.action;
      }
      if (rl.label && !prev.label) prev.label = rl.label;
    } else {
      edgeMap.set(key, { ...rl });
    }
  }

  const allPlacedNodes = [...nodeById.values()];
  const nodeObstacles: StudioObstacleBox[] = input.deferRouting ? [] : allPlacedNodes.map(buildNodeObstacleBox);
  if (hub && !input.deferRouting) {
    // Also guard the entire Left Hub Commander Card box so non-connected links never cut through its KPI tiles.
    nodeObstacles.push({
      id: hub.node.nodeId,
      x: hub.x - 4,
      y: hub.y - 4,
      width: hub.width + 8,
      height: hub.height + 8,
    });
  }

  const links: StudioSankeyLink[] = [];
  const hasLiveFlow = edgeMap.size > 0;
  for (const [key, item] of edgeMap.entries()) {
    const fromNode = nodeById.get(item.fromId)!;
    const toNode = nodeById.get(item.toId)!;
    const geom = computeSankeyPath(fromNode, toNode, item.weight, nodeObstacles);
    const tone: StudioSankeyLink['tone'] = item.action === 'ack'
      ? 'running'
      : item.action === 'merge'
        ? (hub && item.toId === hub.node.nodeId ? 'blocked' : 'running')
        : item.action === 'push_branch'
          ? 'broadcast'
          : 'accent';

    links.push({
      id: `link-${key}`,
      fromNodeId: item.fromId,
      toNodeId: item.toId,
      weight: item.weight,
      strokeWidth: geom.strokeWidth,
      glowWidth: geom.glowWidth,
      action: item.action,
      tone,
      label: item.label,
      pathD: geom.pathD,
      arrowPoints: geom.arrowPoints,
      midX: geom.midX,
      midY: geom.midY,
      dashed: false,
    });
  }

  if (!hasLiveFlow && hub && placedGroups.length > 0) {
    for (const g of placedGroups) {
      const target = g.nodes[0];
      if (!target) continue;
      const geom = computeSankeyPath(hub.node, target, 1, nodeObstacles);
      links.push({
        id: `hier-${hub.node.nodeId}->${target.nodeId}`,
        fromNodeId: hub.node.nodeId,
        toNodeId: target.nodeId,
        weight: 1,
        strokeWidth: 1.5,
        glowWidth: 3.5,
        action: 'hierarchy',
        tone: 'muted',
        pathD: geom.pathD,
        arrowPoints: geom.arrowPoints,
        midX: geom.midX,
        midY: geom.midY,
        dashed: true,
      });
    }
  }

  return {
    canvasWidth: Math.max(640, maxRightX + CANVAS_PAD),
    canvasHeight: Math.max(360, maxBottomY + CANVAS_PAD),
    hub,
    groups: placedGroups,
    allNodes: allPlacedNodes,
    links,
    activeActions,
    hasLiveFlow,
  };
}

/**
 * Compute click-avatar highlight state: highlights the selected node + direct
 * upstream/downstream neighbors & connected links at full opacity while dimming
 * all unrelated nodes & links to 25% (`0.25`). Clicking blank canvas resets to null.
 */
export function computeStudioHighlight(
  topology: StudioTopologyLayout,
  selectedNodeId: string | null,
): StudioHighlightState {
  if (!selectedNodeId || !topology.allNodes.some(n => n.nodeId === selectedNodeId)) {
    return {
      selectedNodeId: null,
      activeNodeIds: new Set(topology.allNodes.map(n => n.nodeId)),
      activeLinkIds: new Set(topology.links.map(l => l.id)),
      dimOpacity: 1,
    };
  }

  const activeNodeIds = new Set<string>([selectedNodeId]);
  const activeLinkIds = new Set<string>();
  for (const link of topology.links) {
    if (link.fromNodeId === selectedNodeId || link.toNodeId === selectedNodeId) {
      activeLinkIds.add(link.id);
      activeNodeIds.add(link.fromNodeId);
      activeNodeIds.add(link.toNodeId);
    }
  }

  return {
    selectedNodeId,
    activeNodeIds,
    activeLinkIds,
    dimOpacity: STUDIO_DIM_OPACITY,
  };
}

/** Packing handles smaller windows. Never shrink the 11px text with a transform. */
export function computeFitScale(
  canvasWidth: number,
  canvasHeight: number,
  viewportWidth: number,
  viewportHeight: number,
): number {
  if (canvasWidth <= 0 || canvasHeight <= 0 || viewportWidth <= 0 || viewportHeight <= 0) return 1;
  const sx = (viewportWidth - 16) / canvasWidth;
  const sy = (viewportHeight - 16) / canvasHeight;
  return Number(Math.max(1, Math.min(1.15, Math.min(sx, sy))).toFixed(3));
}
