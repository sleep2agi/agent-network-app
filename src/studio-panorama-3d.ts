// Studio panorama. Each point corresponds to one employee.
// Grade sets point size. Live handoffs are distinct from reporting lines.
// Projection and hit testing share the positions used by both renderers.
import { maxPortraitRadius, placePortraits } from './studio-panorama-portraits';
import { studioGatewayPair } from './studio-team-presentation';
import type { OrgLiveFlowEdge, OrgLiveFlowEvent } from './org-live-flow';
import { edgeDelivery, hubHandoff, hubReturn, uncoveredEdges } from './studio-flow-direction';
import type { Department, OrgData } from './org-model';
import { compareStudioMembersByGrade, parseStudioGradeRank, type StudioMember, type StudioRequirementItem } from './studio-model';
import {
  PANORAMA_PALETTE,
  PANORAMA_UNGROUPED_ID,
  classifyPanoramaStatus,
  type PanoramaStarStatus,
  type PanoramaStatusFilter,
  type PanoramaTeamDisc,
  type PanoramaTeamTier,
} from './studio-panorama-model';

export const PANORAMA_3D_PITCH_MIN_RAD = -0.50;
export const PANORAMA_3D_PITCH_MAX_RAD = 0.80;
export const PANORAMA_3D_ZOOM_MIN = 0.72;
export const PANORAMA_3D_ZOOM_MAX = 3.20;
export const PANORAMA_3D_MAX_ARCS = 10;

export type PanoramaSemanticZoomStage = 'out' | 'mid' | 'in';
export type PanoramaHomologousTint = 'ice' | 'champagne' | 'periwinkle';

/** Strict fixed star radii by organization grade — ZERO random size jitter! */
export const PANORAMA_GRADE_RADIUS: Readonly<Record<1 | 2 | 3 | 4, number>> = Object.freeze({
  4: 6.0,  // D4: Level-1 Commander Super-Star
  3: 4.2,  // D3: Level-2 Star-System Sun
  2: 2.85, // D2: Level-3 Squad Lead / Core Star
  1: 1.95, // D1: Standard Digital Employee (100% uniform across every D1 employee!)
});

export interface Vec3 {
  x: number;
  y: number;
  z: number;
}

export interface Panorama3DCamera {
  yaw: number;
  pitch: number;
  zoom: number;
  panX: number;
  panY: number;
  focusTeamId?: string | null;
}

// Only a new camera sample can move the high-resolution deadline. A poll
// or hover may repaint the foreground in the middle of the same gesture.
export function panoramaMotion(
  previous: { camera: Panorama3DCamera; settleAt: number }, camera: Panorama3DCamera, now: number,
) {
  return previous.camera === camera ? previous : { camera, settleAt: now + 140 };
}

export const PANORAMA_3D_HOME_CAMERA: Panorama3DCamera = Object.freeze({
  yaw: 0.0,
  pitch: 0.04,
  zoom: 1.0,
  panX: 0,
  panY: 0,
  focusTeamId: null,
});

export interface PanoramaAmbientDust {
  x: number;
  y: number;
  z: number;
  r: number;
  alpha: number;
}

export interface Panorama3DDomainInfo {
  id: string;
  name: string;
  count: number;
  workingCount: number;
  faultCount: number;
  tint: PanoramaHomologousTint;
  commanderNodeId: string | null;
  commanderPos: Vec3;
  coreTeamId: string | null;
  teamIds: string[];
}

export interface Panorama3DTeamNode {
  id: string;
  name: string;
  cleanName: string;
  paired?: boolean;
  displayCount: number;
  displayLabel: string;
  parentId: string | null;
  parentName: string | null;
  parentTeamId: string | null;
  parentTeamName: string | null;
  domainId: string | null;
  domainTint: PanoramaHomologousTint;
  drillDeptId: string | null;
  orgLevel: 1 | 2 | 3;
  isDomainCore: boolean;
  count: number;
  subtreeCount: number;
  onlineCount: number;
  workingCount: number;
  faultCount: number;
  l3SubGroupCount: number;
  childTeamIds: string[];
  subtreeTeamIds: string[];
  subtreeNodeIds: string[];
  tier: PanoramaTeamTier;
  isUngrouped: boolean;
  dashed: boolean;
  rank: number;
  pos: Vec3;
  clusterRadius: number;
  commanderNodeId: string | null;
  commanderName: string;
  commanderGrade: 'D4' | 'D3' | 'D2' | 'D1';
  sectorStart: number;
  sectorEnd: number;
  memberNodeIds: string[];
}

export interface Panorama3DStar {
  nodeId: string;
  alias: string;
  avatarUrl?: string | null;
  displayName: string;
  code: string | null;
  teamId: string;
  teamName: string;
  domainId: string | null;
  domainTint: PanoramaHomologousTint;
  orgLevel: 1 | 2 | 3 | 0;
  isUngrouped: boolean;
  visualStatus: PanoramaStarStatus;
  faultReason: string | null;
  pos: Vec3;
  /** Offset from owning team center (used for smooth local orbital expansion on Semantic Zoom In). */
  localOffset: Vec3;
  /** Strictly fixed by gradeRank via PANORAMA_GRADE_RADIUS (ZERO random size variance!). */
  baseRadius: number;
  edgeFade: number;
  gradeRank: 1 | 2 | 3 | 4;
  gradeLabel: 'D4' | 'D3' | 'D2' | 'D1';
  isSunAnchor: boolean;
  isInteracting: boolean;
  interactionKind: 'dispatch' | 'delivery' | null;
}

export interface Panorama3DHierarchyEdge {
  fromNodeId: string;
  toNodeId: string;
  fromTeamId: string;
  toTeamId: string;
  domainId: string | null;
  kind: 'cmd-l1-l2' | 'cmd-l2-l3';
  curveSign: number;
}

export interface Panorama3DSunPlanetLink {
  id: string;
  sunNodeId: string;
  planetNodeId: string;
  teamId: string;
  kind: 'dispatch' | 'delivery';
  phaseOffset: number;
  curveSign: number;
}

export interface Panorama3DFlowEdge {
  id: string;
  fromNodeId: string;
  toNodeId: string;
  fromTeamId: string;
  toTeamId: string;
  kind: 'dispatch' | 'delivery';
  label: string;
  score: number;
}

export interface Panorama3DScene {
  domains: Panorama3DDomainInfo[];
  teams: Panorama3DTeamNode[];
  stars: Panorama3DStar[];
  ambientDust: PanoramaAmbientDust[];
  hierarchyEdges: Panorama3DHierarchyEdge[];
  sunPlanetLinks: Panorama3DSunPlanetLink[];
  flows: Panorama3DFlowEdge[];
  ungroupedCount: number;
  ungroupedLabel: string;
  totalCount: number;
  stats: { total: number; working: number; online: number; idle: number; fault: number; offline: number };
}

export interface ProjectedAmbientDust3D {
  x: number;
  y: number;
  r: number;
  alpha: number;
}

export interface ProjectedDomainHeader3D {
  domain: Panorama3DDomainInfo;
  showLabel: boolean;
  sunX: number;
  sunY: number;
  labelX: number;
  labelY: number;
  atmoX: number;
  atmoY: number;
  atmoR: number;
}

export interface ProjectedTeamCluster3D {
  team: Panorama3DTeamNode;
  x: number;
  y: number;
  r: number;
  depth: number;
  depthNorm: number;
  labelX: number;
  labelY: number;
  showLabel: boolean;
}

export interface ProjectedStar3D {
  star: Panorama3DStar;
  x: number;
  y: number;
  r: number;
  depth: number;
  depthNorm: number;
  alpha: number;
}

export interface ProjectedHierarchyEdge3D {
  fromNodeId: string;
  toNodeId: string;
  fromTeamId: string;
  toTeamId: string;
  domainId: string | null;
  kind: 'cmd-l1-l2' | 'cmd-l2-l3';
  x1: number;
  y1: number;
  cx: number;
  cy: number;
  x2: number;
  y2: number;
  alpha: number;
}

export interface ProjectedSunPlanetLink3D {
  id: string;
  sunNodeId: string;
  planetNodeId: string;
  teamId: string;
  kind: 'dispatch' | 'delivery';
  x1: number;
  y1: number;
  cx: number;
  cy: number;
  x2: number;
  y2: number;
  pulseX: number;
  pulseY: number;
}

export interface ProjectedArc3D {
  id: string;
  fromNodeId: string;
  toNodeId: string;
  fromTeamId: string;
  toTeamId: string;
  kind: 'dispatch' | 'delivery';
  label: string;
  points: Array<{ x: number; y: number }>;
  pathD: string;
  headX: number;
  headY: number;
  headAngle: number;
  tailPoints: Array<{ x: number; y: number }>;
}

export interface ProjectedMemberLabel3D {
  nodeId: string;
  teamId: string;
  nameText: string;
  badgeText: string;
  taskChip: string | null;
  /** A reported current task opens the worker. A board title alone never does. */
  liveTask?: Panorama3DStar;
  x: number;
  y: number;
  w: number;
  h: number;
  alpha: number;
  status: PanoramaStarStatus;
  leader?: { x: number; y: number; toX: number; toY: number };
  gradeRank: 1 | 2 | 3 | 4;
}

type LabelBox = { x: number; y: number; w: number; h: number };

export interface ProjectedPanorama3DFrame {
  /** Visible light-map labels, in CSS pixels. Paths pass behind these areas. */
  labelBoxes?: LabelBox[];
  portraits?: ReadonlyMap<ProjectedStar3D, number>;
  width: number;
  height: number;
  camera: Panorama3DCamera;
  zoomStage: PanoramaSemanticZoomStage;
  lodT: number;
  focusTeamId: string | null;
  focusedSubtreeTeamIds: ReadonlySet<string>;
  ambientDust: ProjectedAmbientDust3D[];
  domains: ProjectedDomainHeader3D[];
  teams: ProjectedTeamCluster3D[];
  stars: ProjectedStar3D[];
  hierarchyEdges: ProjectedHierarchyEdge3D[];
  sunPlanetLinks: ProjectedSunPlanetLink3D[];
  arcs: ProjectedArc3D[];
  memberLabels: ProjectedMemberLabel3D[];
  ungroupedCaption: { nameText: string; countText: string; x: number; y: number } | null;
  stageCenter: { x: number; y: number };
  stats: Panorama3DScene['stats'];
}

export type Panorama3DHitResult =
  | { kind: 'team'; team: ProjectedTeamCluster3D }
  | { kind: 'star'; star: ProjectedStar3D; liveTask?: boolean }
  | null;

export interface Panorama3DFocusResult {
  active: boolean;
  isHoverOnly: boolean;
  highlightedNodeIds: ReadonlySet<string>;
  highlightedTeamIds: ReadonlySet<string>;
  calloutNodeIds: readonly string[];
  primaryMatchStar: Panorama3DStar | null;
  matchedCount: number;
}

export interface PanoramaClusterSummary {
  team: Panorama3DTeamNode;
  anchorX: number;
  anchorY: number;
  clusterR: number;
  orgLevel: 1 | 2 | 3;
  displayName: string;
  parentDisplayName: string | null;
  commanderName: string;
  commanderGrade: 'D4' | 'D3' | 'D2' | 'D1';
  commanderMember: StudioMember | null;
  totalCount: number;
  onlineCount: number;
  workingCount: number;
  faultCount: number;
  l3SubGroupCount: number;
  subTeams: Panorama3DTeamNode[];
  activeTasks: StudioRequirementItem[];
  liveFlows: OrgLiveFlowEvent[];
  members: StudioMember[];
}

interface Camera3D {
  yaw: number;
  pitch: number;
  dist: number;
  focal: number;
  cx: number;
  cy: number;
}

function projectPoint3D(
  p: Vec3,
  cam: Camera3D,
  size: { width: number; height: number },
): { x: number; y: number; depth: number } | null {
  const cy = Math.cos(cam.yaw);
  const sy = Math.sin(cam.yaw);
  const cp = Math.cos(cam.pitch);
  const sp = Math.sin(cam.pitch);
  const x1 = p.x * cy + p.z * sy;
  const z1 = -p.x * sy + p.z * cy;
  const y2 = p.y * cp - z1 * sp;
  const z2 = p.y * sp + z1 * cp;
  const depth = cam.dist + z2;
  if (depth <= 0.4) return null;
  const scale = cam.focal / depth;
  const sx = cam.cx + x1 * scale;
  const sy2 = cam.cy - y2 * scale;
  if (!Number.isFinite(sx) || !Number.isFinite(sy2)) return null;
  if (sx < -size.width * 1.5 || sx > size.width * 2.5 || sy2 < -size.height * 1.5 || sy2 > size.height * 2.5) {
    return null;
  }
  return { x: sx, y: sy2, depth };
}

export function clampPanorama3DCamera(cam: Panorama3DCamera): Panorama3DCamera {
  let yaw = Number.isFinite(cam.yaw) ? cam.yaw : PANORAMA_3D_HOME_CAMERA.yaw;
  while (yaw > Math.PI) yaw -= Math.PI * 2;
  while (yaw < -Math.PI) yaw += Math.PI * 2;
  const pitch = Math.max(
    PANORAMA_3D_PITCH_MIN_RAD,
    Math.min(PANORAMA_3D_PITCH_MAX_RAD, Number.isFinite(cam.pitch) ? cam.pitch : PANORAMA_3D_HOME_CAMERA.pitch),
  );
  const zoom = Math.max(
    PANORAMA_3D_ZOOM_MIN,
    Math.min(PANORAMA_3D_ZOOM_MAX, Number.isFinite(cam.zoom) ? cam.zoom : 1),
  );
  const panLimX = 520 * Math.max(1, zoom * 0.85);
  const panLimY = 380 * Math.max(1, zoom * 0.85);
  const panX = Number.isFinite(cam.panX) ? Math.max(-panLimX, Math.min(panLimX, cam.panX)) : 0;
  const panY = Number.isFinite(cam.panY) ? Math.max(-panLimY, Math.min(panLimY, cam.panY)) : 0;
  const focusTeamId = zoom <= 1.10 ? null : (cam.focusTeamId?.trim() || null);
  return { yaw, pitch, zoom, panX, panY, focusTeamId };
}

function smoothstep(t: number): number {
  const c = Math.max(0, Math.min(1, t));
  return c * c * (3 - 2 * c);
}

function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

function hashUnit(seed: string): number {
  let h = 2166136261 >>> 0;
  for (let i = 0; i < seed.length; i++) {
    h ^= seed.charCodeAt(i);
    h = Math.imul(h, 16777619) >>> 0;
  }
  return (h >>> 0) / 4294967296;
}

function resolveMemberGrade(member: StudioMember): 1 | 2 | 3 | 4 {
  const parsed = parseStudioGradeRank(member.grade);
  if (parsed >= 1 && parsed <= 4) return parsed as 1 | 2 | 3 | 4;
  if (member.isCommander) return 4;
  return 1;
}

function sanitizeTeamDisplayName(name: string): string {
  return name
    .trim()
    .replace(/团队（样板间）/, '样板间')
    .replace(/（样板间）/, '样板间')
    .replace(/系统团队$/, '')
    .replace(/团队$/, '');
}

function estimateLabelWidth(text: string, fontSize: number): number {
  let w = 0;
  for (let i = 0; i < text.length; i++) {
    w += text.charCodeAt(i) > 255 ? fontSize * 0.98 : fontSize * 0.58;
  }
  return w;
}

function buildCamera3D(cam: Panorama3DCamera, width: number, height: number, docked = false): Camera3D {
  const w = Math.max(320, width);
  const h = Math.max(240, height);
  // On short docked maps the roster and board leave two fixed 52 dp
  // control rows. At home zoom the team grid spans about 1/8 of the
  // focal length vertically. Use the same scale for drawing and targeting.
  const gridLimit = docked ? (h - 2 * 52) * 8 : Infinity;
  const focalBase = Math.min(w * 3.92, h * 6.32, gridLimit);
  return {
    yaw: cam.yaw,
    pitch: cam.pitch,
    dist: 12.2,
    focal: focalBase * cam.zoom,
    cx: w * 0.5 + cam.panX,
    cy: h * 0.505 + cam.panY,
  };
}

// Stable, evenly spaced candidates across the map (R2 sequence). Keep
// people without a team clear of team hit targets, without outlining the map.
// Bound rejections so even a completely occupied map keeps every person.
function unassignedPositions(count: number, teams: readonly Panorama3DTeamNode[]): Vec3[] {
  const points: Vec3[] = [];
  // Reserve space for top-level names above their team and for subteam
  // names on either side, even at compact desktop scale (~190 px per unit).
  const headings = teams.filter(t => t.orgLevel <= 2).map(t => ({
    x: t.pos.x, y: t.pos.y, above: t.isDomainCore, offset: t.clusterRadius + 0.08,
    halfWidth: (estimateLabelWidth(t.displayLabel, t.isDomainCore ? 16 : 12.5) / 2 + 12) / 190,
  }));
  const budget = Math.max(64, count * 8);
  for (let i = 1; points.length < count; i++) {
    const x = ((i * 0.754877666) % 1 - 0.5) * 2.9;
    const y = ((i * 0.569840291) % 1 - 0.5) * 1.5;
    if (i <= budget) {
      if (teams.some(t => (x - t.pos.x) ** 2 + (y - t.pos.y) ** 2 < (t.clusterRadius + 0.11) ** 2)) continue;
      if (headings.some(h =>
        Math.abs(x - h.x) < h.halfWidth &&
        Math.abs((h.above ? y - h.y : Math.abs(y - h.y)) - h.offset) < 0.11
      )) continue;
    }
    points.push({ x, y, z: -0.09 });
  }
  return points;
}

// Leave the lead in the centre. Allocate the other seats in proportion
// to circumference, rotating each team independently of activity.
function panoramaSeats(count: number, rx: number, ry: number, rotation = 0) {
  const seats = [{ x: 0, y: 0 }];
  const rings = Math.max(1, Math.round(Math.sqrt(count / 4)));
  for (let k = 1; k <= rings; k++) {
    const end = 1 + Math.round((count - 1) * k * (k + 1) / (rings * (rings + 1)));
    const n = end - seats.length;
    for (let i = 0; i < n; i++) {
      const phase = rotation + (i + (k % 2) * 0.5) * Math.PI * 2 / n;
      // Spread neighbours near the ends of the long axis.
      const angle = phase + 0.16 * Math.sin(2 * phase);
      seats.push({ x: rx * k / rings * Math.cos(angle), y: ry * k / rings * Math.sin(angle) });
    }
  }
  return seats;
}

// A flat roster has no parent branches to follow. Stagger the rows,
// taper the ends and fill from the centre so names fit above each group.
function flatTeamCentres(count: number): Vec3[] {
  const rows = Math.round(Math.sqrt(count * 0.9));
  const seats: Vec3[] = [];
  const weights = Array.from({ length: rows }, (_, i) => 1 - 0.32 * ((i * 2 / (rows - 1) - 1) ** 2));
  const total = weights.reduce((sum, n) => sum + n, 0);
  let target = 0;
  for (let row = 0; row < rows; row++) {
    target += weights[row] * count / total;
    const n = Math.round(target) - seats.length;
    for (let col = 0; col < n; col++) {
      const x = (n === 1 ? 0 : 2 * col / (n - 1) - 1) * 1.18 * weights[row];
      const y = (1 - 2 * row / (rows - 1)) * 0.59;
      seats.push({ x, y: y + 0.04 * (x * x - 0.5), z: 0.02 });
    }
  }
  return seats.sort((a, b) => Math.hypot(a.x, a.y) - Math.hypot(b.x, b.y));
}

interface RawOrgBucket {
  id: string;
  name: string;
  topId: string | null;
  topName: string | null;
  topSort: number;
  parentTeamId: string | null;
  parentTeamName: string | null;
  drillDeptId: string | null;
  orgLevel: 1 | 2 | 3;
  isDomainCore: boolean;
  isUngrouped: boolean;
  members: StudioMember[];
}

function resolve3LevelOrgBuckets(
  members: readonly StudioMember[],
  orgData: OrgData | null | undefined,
  ungroupedLabel: string,
): RawOrgBucket[] {
  const depts = orgData?.departments ?? [];
  const deptById = new Map<string, Department>(depts.map(d => [d.id, d]));

  const chainOf = (deptId: string): Department[] => {
    const chain: Department[] = [];
    let cur = deptById.get(deptId);
    const seen = new Set<string>();
    while (cur && !seen.has(cur.id)) {
      chain.unshift(cur);
      seen.add(cur.id);
      cur = cur.parent_id ? deptById.get(cur.parent_id) : undefined;
    }
    return chain;
  };

  const l1WithChildren = new Set<string>();
  for (const m of members) {
    const rawId = m.departmentId?.trim();
    if (!rawId || !deptById.has(rawId)) continue;
    const ch = chainOf(rawId);
    if (ch.length >= 2) l1WithChildren.add(ch[0].id);
  }

  const buckets = new Map<string, RawOrgBucket>();
  const ensureBucket = (spec: Omit<RawOrgBucket, 'members'>): RawOrgBucket => {
    const existing = buckets.get(spec.id);
    if (existing) return existing;
    const created: RawOrgBucket = { ...spec, members: [] };
    buckets.set(spec.id, created);
    return created;
  };

  for (const m of members) {
    const rawId = m.departmentId?.trim();
    if (rawId && deptById.has(rawId)) {
      const ch = chainOf(rawId);
      const top = ch[0];
      const topSort = typeof top.sort === 'number' ? top.sort : 99;
      const topClean = top.name.trim() || top.id;

      if (ch.length === 1) {
        if (l1WithChildren.has(top.id)) {
          ensureBucket({
            id: `${top.id}:direct`,
            name: topClean,
            topId: top.id,
            topName: topClean,
            topSort,
            parentTeamId: null,
            parentTeamName: null,
            drillDeptId: top.id,
            orgLevel: 1,
            isDomainCore: true,
            isUngrouped: false,
          }).members.push(m);
        } else {
          ensureBucket({
            id: top.id,
            name: topClean,
            topId: top.id,
            topName: topClean,
            topSort,
            parentTeamId: null,
            parentTeamName: null,
            drillDeptId: top.id,
            orgLevel: 1,
            isDomainCore: true,
            isUngrouped: false,
          }).members.push(m);
        }
      } else if (ch.length === 2) {
        const l2 = ch[1];
        const coreId = `${top.id}:direct`;
        ensureBucket({
          id: coreId,
          name: topClean,
          topId: top.id,
          topName: topClean,
          topSort,
          parentTeamId: null,
          parentTeamName: null,
          drillDeptId: top.id,
          orgLevel: 1,
          isDomainCore: true,
          isUngrouped: false,
        });
        ensureBucket({
          id: l2.id,
          name: l2.name.trim() || l2.id,
          topId: top.id,
          topName: topClean,
          topSort,
          parentTeamId: coreId,
          parentTeamName: topClean,
          drillDeptId: l2.id,
          orgLevel: 2,
          isDomainCore: false,
          isUngrouped: false,
        }).members.push(m);
      } else {
        const l2 = ch[1];
        const l3 = ch[2];
        const coreId = `${top.id}:direct`;
        const l2Clean = l2.name.trim() || l2.id;
        ensureBucket({
          id: coreId,
          name: topClean,
          topId: top.id,
          topName: topClean,
          topSort,
          parentTeamId: null,
          parentTeamName: null,
          drillDeptId: top.id,
          orgLevel: 1,
          isDomainCore: true,
          isUngrouped: false,
        });
        ensureBucket({
          id: l2.id,
          name: l2Clean,
          topId: top.id,
          topName: topClean,
          topSort,
          parentTeamId: coreId,
          parentTeamName: topClean,
          drillDeptId: l2.id,
          orgLevel: 2,
          isDomainCore: false,
          isUngrouped: false,
        });
        ensureBucket({
          id: l3.id,
          name: l3.name.trim() || l3.id,
          topId: top.id,
          topName: topClean,
          topSort,
          parentTeamId: l2.id,
          parentTeamName: l2Clean,
          drillDeptId: l3.id,
          orgLevel: 3,
          isDomainCore: false,
          isUngrouped: false,
        }).members.push(m);
      }
      continue;
    }

    const gName = m.groupName?.trim();
    if (gName && !/^(未分组|ungrouped)$/i.test(gName)) {
      const gid = m.groupId?.trim() || `grp:${gName}`;
      ensureBucket({
        id: gid,
        name: gName,
        topId: gid,
        topName: gName,
        topSort: 90,
        parentTeamId: null,
        parentTeamName: null,
        drillDeptId: m.groupId?.trim() || null,
        orgLevel: 1,
        isDomainCore: true,
        isUngrouped: false,
      }).members.push(m);
    } else {
      ensureBucket({
        id: PANORAMA_UNGROUPED_ID,
        name: ungroupedLabel,
        topId: null,
        topName: null,
        topSort: 999,
        parentTeamId: null,
        parentTeamName: null,
        drillDeptId: null,
        orgLevel: 1,
        isDomainCore: false,
        isUngrouped: true,
      }).members.push(m);
    }
  }

  const stableKey = (m: StudioMember) => `${(m.alias || '').toLowerCase()}\0${m.nodeId}`;
  for (const b of buckets.values()) {
    b.members.sort((a, z) => stableKey(a).localeCompare(stableKey(z)));
  }
  // A parent can have children without directly assigned employees.
  return [...buckets.values()];
}

export function buildPanorama3DScene(input: {
  members: readonly StudioMember[];
  orgData?: OrgData | null;
  liveFlowEvents?: readonly OrgLiveFlowEvent[];
  liveFlowEdges?: readonly OrgLiveFlowEdge[];
  ungroupedLabel?: string;
  maxArcs?: number;
  touchLayout?: boolean;
}): Panorama3DScene {
  const ungroupedLabel = input.ungroupedLabel?.trim() || '未分组';
  const pair = studioGatewayPair(input.orgData?.departments ?? []);
  const rawBuckets = resolve3LevelOrgBuckets(input.members, input.orgData, ungroupedLabel);
  const ungroupedBucket = rawBuckets.find(b => b.isUngrouped) ?? null;
  const groupedBuckets = rawBuckets.filter(b => !b.isUngrouped);

  // Build parent -> child bucket tree for exact subtree metrics
  const childBucketsByParent = new Map<string, RawOrgBucket[]>();
  for (const b of groupedBuckets) {
    if (b.parentTeamId) {
      const arr = childBucketsByParent.get(b.parentTeamId);
      if (arr) arr.push(b);
      else childBucketsByParent.set(b.parentTeamId, [b]);
    }
  }
  const collectSubtreeBuckets = (root: RawOrgBucket): RawOrgBucket[] => {
    const out: RawOrgBucket[] = [root];
    const stack = [...(childBucketsByParent.get(root.id) ?? [])];
    while (stack.length > 0) {
      const cur = stack.pop()!;
      out.push(cur);
      for (const k of childBucketsByParent.get(cur.id) ?? []) stack.push(k);
    }
    return out;
  };
  const subtreeMemberCount = (b: RawOrgBucket) =>
    collectSubtreeBuckets(b).reduce((acc, item) => acc + item.members.length, 0);

  // Group into L1 Domains
  const domainGroups = new Map<
    string,
    { id: string; name: string; sort: number; buckets: RawOrgBucket[]; total: number; working: number; fault: number }
  >();
  for (const b of groupedBuckets) {
    const domId = b.topId ?? b.id;
    const domName = b.topName ?? b.name;
    let w = 0;
    let f = 0;
    for (const m of b.members) {
      const st = classifyPanoramaStatus(m);
      if (st === 'working') w++;
      else if (st === 'fault') f++;
    }
    const existing = domainGroups.get(domId);
    if (existing) {
      existing.buckets.push(b);
      existing.total += b.members.length;
      existing.working += w;
      existing.fault += f;
    } else {
      domainGroups.set(domId, {
        id: domId,
        name: domName,
        sort: b.topSort,
        buckets: [b],
        total: b.members.length,
        working: w,
        fault: f,
      });
    }
  }

  const majorGroups = [...domainGroups.values()]
    .filter(g => g.total >= 2)
    .sort((a, b) => a.sort - b.sort || b.total - a.total || a.name.localeCompare(b.name, 'zh'));
  const microGroups = [...domainGroups.values()]
    .filter(g => g.total < 2)
    .sort((a, b) => a.name.localeCompare(b.name, 'zh'));

  // Organic Continuous Dual-Spiral Galactic Stream (eliminates segregated corner islands & wide black trenches!):
  //   - Core 0 (TMAI): Central-West Galactic Nucleus (-0.36, +0.08), arms sweeping organically into center & north-west
  //   - Core 1 (ANet): East-Central Galactic Arm (+0.48, +0.08), seamlessly continuing TMWork's eastern star-bridge!
  //   - Core 2 (其他): South-Central Galactic Bend (+0.14, -0.36), nestled naturally between TM基建/运行时组 & ANet 核心引擎!
  const streamCores: ReadonlyArray<{ corePos: Vec3; tint: PanoramaHomologousTint }> = [
    { corePos: { x: -0.40, y: 0.10, z: 0.04 }, tint: 'ice' },
    { corePos: { x: 0.48, y: 0.08, z: 0.03 }, tint: 'champagne' },
    { corePos: { x: 0.14, y: -0.36, z: 0.04 }, tint: 'periwinkle' },
  ];

  const flatSeats = domainGroups.size > 6 && groupedBuckets.every(b => b.isDomainCore)
    ? flatTeamCentres(domainGroups.size) : null;
  const domains: Panorama3DDomainInfo[] = majorGroups.map((g, idx) => {
    const sc = streamCores[idx] ?? {
      corePos: { x: Math.cos(idx * 2.2) * 0.52, y: Math.sin(idx * 2.2) * 0.34, z: 0.02 },
      tint: (['ice', 'champagne', 'periwinkle'] as const)[idx % 3],
    };
    return {
      id: g.id,
      name: g.name,
      count: g.total,
      workingCount: g.working,
      faultCount: g.fault,
      tint: sc.tint,
      commanderNodeId: null,
      commanderPos: flatSeats?.[idx] ?? { ...sc.corePos },
      coreTeamId: null,
      teamIds: g.buckets.map(b => b.id),
    };
  });

  const teams: Panorama3DTeamNode[] = [];
  const stars: Panorama3DStar[] = [];
  const hierarchyEdges: Panorama3DHierarchyEdge[] = [];
  const sunPlanetLinks: Panorama3DSunPlanetLink[] = [];
  const stats = { total: input.members.length, working: 0, online: 0, idle: 0, fault: 0, offline: 0 };

  const eventActiveIds = new Set<string>();
  const eventActiveAliases = new Set<string>();
  for (const ev of input.liveFlowEvents ?? []) {
    if (ev.from_node_id) eventActiveIds.add(ev.from_node_id);
    if (ev.to_node_id) eventActiveIds.add(ev.to_node_id);
    if (ev.from_name) eventActiveAliases.add(ev.from_name.toLowerCase());
    if (ev.to_name) eventActiveAliases.add(ev.to_name.toLowerCase());
  }
  for (const ed of input.liveFlowEdges ?? []) {
    if (ed.from_name) eventActiveAliases.add(ed.from_name.toLowerCase());
    if (ed.to_name) eventActiveAliases.add(ed.to_name.toLowerCase());
  }

  let globalRank = 0;
  const totalMembers = Math.max(1, input.members.length);
  let sectorCursor = 0;

  const pushTeamStarSystem = (
    bucket: RawOrgBucket,
    domain: Panorama3DDomainInfo | null,
    centerPos: Vec3,
    clusterR: number,
    tier: PanoramaTeamTier,
  ): Panorama3DTeamNode => {
    const subBuckets = collectSubtreeBuckets(bucket);
    const subtreeTeamIds = subBuckets.map(sb => sb.id);
    const subtreeMembers = subBuckets.flatMap(sb => sb.members);
    const subtreeNodeIds = subtreeMembers.map(m => m.nodeId);
    const subCount = subtreeMembers.length;
    const directKids = (childBucketsByParent.get(bucket.id) ?? []).map(k => k.id);
    const l3SubGroupCount = subBuckets.filter(sb => sb.orgLevel === 3 && sb.id !== bucket.id).length;

    let onlineCount = 0;
    let workingCount = 0;
    let faultCount = 0;
    for (const m of subtreeMembers) {
      const st = classifyPanoramaStatus(m);
      if (st !== 'offline' && st !== 'fault') onlineCount++;
      if (st === 'working') workingCount++;
      else if (st === 'fault') faultCount++;
    }

    const share = bucket.members.length / totalMembers;
    const sectorStart = sectorCursor;
    const sectorEnd = sectorCursor + share * Math.PI * 2;
    sectorCursor = sectorEnd;

    // Sort strictly D4 -> D3 -> D2 -> D1 so Commander Sun sits at exact center
    const sorted = [...bucket.members].sort(compareStudioMembersByGrade);
    const lead = sorted[0];
    const leadGradeNum = lead ? resolveMemberGrade(lead) : 1;
    const commanderGrade = (`D${leadGradeNum}`) as 'D4' | 'D3' | 'D2' | 'D1';
    const commanderNodeId = lead?.nodeId ?? null;
    const commanderName = lead?.displayName || lead?.alias || bucket.name;

    const cleanName = pair?.gateway === bucket.id ? pair.caption : sanitizeTeamDisplayName(bucket.name);
    const displayCount = subCount;
    const prefix = bucket.orgLevel === 3 ? '↳ ' : '';

    const teamNode: Panorama3DTeamNode = {
      id: bucket.id,
      name: bucket.name,
      paired: !!pair && (pair.work === bucket.id || pair.gateway === bucket.id),
      cleanName: `${prefix}${cleanName}`,
      displayCount,
      displayLabel: `${prefix}${cleanName} ${displayCount}`,
      parentId: bucket.topId,
      parentName: bucket.topName,
      parentTeamId: bucket.parentTeamId,
      parentTeamName: bucket.parentTeamName,
      domainId: domain?.id ?? null,
      domainTint: domain?.tint ?? 'ice',
      drillDeptId: bucket.drillDeptId,
      orgLevel: bucket.orgLevel,
      isDomainCore: bucket.isDomainCore,
      count: bucket.members.length,
      subtreeCount: subCount,
      onlineCount,
      workingCount,
      faultCount,
      l3SubGroupCount,
      childTeamIds: directKids,
      subtreeTeamIds,
      subtreeNodeIds,
      tier,
      isUngrouped: false,
      dashed: false,
      rank: globalRank++,
      pos: centerPos,
      clusterRadius: clusterR,
      commanderNodeId,
      commanderName,
      commanderGrade,
      sectorStart,
      sectorEnd,
      memberNodeIds: bucket.members.map(m => m.nodeId),
    };
    teams.push(teamNode);

    const mCount = sorted.length;
    const teamStars: Panorama3DStar[] = [];
    const orbits = bucket.isDomainCore ? panoramaSeats(mCount, clusterR * 1.12, clusterR * 0.74, hashUnit(bucket.id) * Math.PI * 2) : null;
    const GOLDEN_ANGLE = 2.399963229728653;

    for (let k = 0; k < mCount; k++) {
      const m = sorted[k];
      const visualStatus = classifyPanoramaStatus(m);
      stats[visualStatus] += 1;
      const gradeRank = resolveMemberGrade(m);
      const isSunAnchor = k === 0 && (gradeRank >= 2 || mCount >= 2);
      const baseRadius = PANORAMA_GRADE_RADIUS[gradeRank];

      const u1 = hashUnit(`${m.nodeId}:u1`);
      const u2 = hashUnit(`${m.nodeId}:u2`);
      const u3 = hashUnit(`${m.nodeId}:u3`);

      let lx = 0;
      let ly = 0;
      let lz = 0;
      if (isSunAnchor || mCount === 1) {
        lx = 0;
        ly = 0;
        lz = 0.02;
      } else if (orbits) {
        lx = orbits[k].x;
        ly = orbits[k].y;
        lz = (u3 - 0.5) * clusterR * 0.42;
      } else {
        // Organic dense-core -> airy-fringe planetary scatter (breaks stiff circular rims!)
        const orbitFrac = (k - 0.30) / Math.max(1, mCount - 1);
        const minOrbit = gradeRank >= 2 ? 0.36 : 0.42;
        const maxOrbit = gradeRank >= 2 ? 0.68 : 1.16;
        const radialFeather = 0.80 + u1 * 0.38;
        const rn = (minOrbit + Math.pow(orbitFrac, 0.64) * (maxOrbit - minOrbit)) * radialFeather;
        const ang = k * GOLDEN_ANGLE + (u2 - 0.5) * 0.62;
        lx = Math.cos(ang) * clusterR * rn;
        ly = Math.sin(ang) * clusterR * rn * 0.90;
        lz = (u3 - 0.5) * clusterR * 0.42;
      }

      const inLiveEvent = eventActiveIds.has(m.nodeId) || eventActiveAliases.has(m.alias.toLowerCase());
      const isPlanetInteracting = !isSunAnchor && (visualStatus === 'working' || visualStatus === 'idle' || inLiveEvent);
      const interactionKind: 'dispatch' | 'delivery' | null = isPlanetInteracting
        ? (visualStatus === 'idle' ? 'delivery' : 'dispatch')
        : null;

      const star: Panorama3DStar = {
        nodeId: m.nodeId,
        alias: m.alias,
        avatarUrl: m.avatarUrl,
        displayName: m.displayName,
        code: m.code ?? null,
        teamId: teamNode.id,
        teamName: teamNode.name,
        domainId: domain?.id ?? null,
        domainTint: domain?.tint ?? 'ice',
        orgLevel: bucket.orgLevel,
        isUngrouped: false,
        visualStatus,
        faultReason: m.faultReason ?? null,
        pos: { x: centerPos.x + lx, y: centerPos.y + ly, z: centerPos.z + lz },
        localOffset: { x: lx, y: ly, z: lz },
        baseRadius,
        edgeFade: 1,
        gradeRank,
        gradeLabel: (`D${gradeRank}`) as 'D4' | 'D3' | 'D2' | 'D1',
        isSunAnchor,
        isInteracting: isPlanetInteracting || inLiveEvent,
        interactionKind,
      };
      teamStars.push(star);
      stars.push(star);

      // Silent planets have 0 lines; ONLY actively interacting planets connect to their Sun!
      if (isPlanetInteracting && commanderNodeId && commanderNodeId !== m.nodeId) {
        sunPlanetLinks.push({
          id: `sp-${commanderNodeId}-${m.nodeId}`,
          sunNodeId: commanderNodeId,
          planetNodeId: m.nodeId,
          teamId: teamNode.id,
          kind: interactionKind ?? 'dispatch',
          phaseOffset: hashUnit(`${m.nodeId}:ph`),
          curveSign: u2 >= 0.5 ? 1 : -1,
        });
      }
    }

    // Airy neighbor spacing keeping Sun pinned at center
    const minStarSep = Math.max(0.028, Math.min(0.050, (clusterR * 0.46) / Math.sqrt(Math.max(3, mCount))));
    for (let pass = 0; pass < 5; pass++) {
      for (let i = 0; i < teamStars.length; i++) {
        for (let j = i + 1; j < teamStars.length; j++) {
          const a = teamStars[i].pos;
          const b = teamStars[j].pos;
          const dx = b.x - a.x;
          const dy = b.y - a.y;
          const d = Math.hypot(dx, dy);
          const sep = i === 0 ? Math.max(minStarSep * 1.30, 0.040) : minStarSep;
          if (d > 1e-5 && d < sep) {
            const push = (sep - d) * 0.42;
            const nx = dx / d;
            const ny = dy / d;
            if (i === 0) {
              b.x += nx * push * 1.6;
              b.y += ny * push * 1.6;
            } else {
              a.x -= nx * push;
              a.y -= ny * push;
              b.x += nx * push;
              b.y += ny * push;
            }
          }
        }
      }
    }
    for (const ts of teamStars) {
      ts.localOffset = {
        x: ts.pos.x - centerPos.x,
        y: ts.pos.y - centerPos.y,
        z: ts.pos.z - centerPos.z,
      };
    }

    return teamNode;
  };

  // Continuous dual-spiral galactic arm coordinates (no artificial empty chasms between TMAI, ANet, and 其他!)
  const tmaiSpiralSlots: ReadonlyArray<{ x: number; y: number }> = [
    { x: -0.02, y: 0.22 },   // #0 TMWork 52 -> bridges naturally right toward ANet!
    { x: -0.22, y: -0.18 },  // #1 TM基建 42 -> bridges naturally south-east toward 其他!
    { x: -0.78, y: 0.22 },   // #2 MES 21
    { x: -0.76, y: -0.16 },  // #3 知识库样板间 18
    { x: -0.32, y: 0.48 },   // #4 TMWork云+TMBot 12
    { x: -0.52, y: -0.28 },  // #5 TM门户 12
    { x: -1.12, y: -0.01 },  // #6 TM智能体空间 9
    { x: -0.66, y: 0.50 },   // #7 TM知识库 9
    { x: -0.50, y: -0.54 },  // #8 TM安全 8
    { x: -1.04, y: 0.40 },   // #9 TMAI评测运维 8
    // Leave room between the linked teams and the outer rows of unassigned staff
    // for a full, clickable caption on short windows.
    pair && majorGroups[0]?.buckets.some(b => b.id === pair.work)
      ? { x: -0.08, y: 0.50 } : { x: 0.06, y: 0.54 },
    { x: -0.92, y: -0.44 },  // #11 TM云盘 4
  ];

  const anetSpiralSlots: ReadonlyArray<{ x: number; y: number }> = [
    { x: 0.78, y: 0.22 },    // #0 客户端 18 -> extends into east spiral arm (桌面端 / 移动端)
    { x: 0.58, y: -0.22 },   // #1 核心引擎 8 -> bridges toward 其他 (SF)
    { x: 0.92, y: -0.20 },   // #2 测试 6
  ];

  const otherSpiralSlots: ReadonlyArray<{ x: number; y: number }> = [
    { x: -0.08, y: -0.54 },  // #0 闻星 22 -> flows continuously from TM基建 / 运行时组
    { x: 0.38, y: -0.52 },   // #1 SF 22 -> flows continuously toward ANet 核心引擎
  ];

  for (let dIdx = 0; dIdx < majorGroups.length; dIdx++) {
    const g = majorGroups[dIdx];
    const domain = domains[dIdx];
    const corePos = { ...domain.commanderPos };

    const l1CoreBucket = g.buckets.find(b => b.isDomainCore) ?? null;
    const l2Buckets = g.buckets
      .filter(b => b.orgLevel === 2)
      .sort((a, b) => subtreeMemberCount(b) - subtreeMemberCount(a) || a.name.localeCompare(b.name, 'zh'));
    const l3Buckets = g.buckets.filter(b => b.orgLevel === 3);

    let domainCoreTeam: Panorama3DTeamNode | null = null;
    if (l1CoreBucket) {
      const coreR = Math.min(0.098, Math.max(0.046, 0.026 + Math.sqrt(l1CoreBucket.members.length) * 0.016));
      domainCoreTeam = pushTeamStarSystem(l1CoreBucket, domain, corePos, coreR, 'primary');
      domain.commanderNodeId = domainCoreTeam.commanderNodeId;
      domain.coreTeamId = domainCoreTeam.id;
    }

    const slotTable =
      dIdx === 0 && l2Buckets.length >= 5
        ? tmaiSpiralSlots
        : dIdx === 1 && l2Buckets.length <= 4
          ? anetSpiralSlots
          : dIdx === 2 && l2Buckets.length === 2
            ? otherSpiralSlots
            : null;

    const allPlaced: Array<{
      b: RawOrgBucket;
      x: number;
      y: number;
      cr: number;
      isL3: boolean;
      parentIdx: number;
    }> = [];

    for (let i = 0; i < l2Buckets.length; i++) {
      const b = l2Buckets[i];
      const cr = Math.min(0.125, Math.max(0.054, 0.030 + Math.sqrt(Math.max(3, b.members.length)) * 0.0175));
      const preset = slotTable?.[i];
      // Golden spiral fallback for arbitrary organizations
      const spAng = i * 2.399963 + dIdx * 1.1;
      const spRad = 0.24 + Math.sqrt(i + 1) * 0.14;
      allPlaced.push({
        b,
        x: preset ? preset.x : corePos.x + Math.cos(spAng) * spRad,
        y: preset ? preset.y : corePos.y + Math.sin(spAng) * spRad * 0.78,
        cr,
        isL3: false,
        parentIdx: -1,
      });
    }

    // Use the closest sibling position before projecting children. Only coordinates
    // change, so team IDs, size rankings, drill targets and membership stay intact.
    if (pair) {
      const work = allPlaced.find(p => p.b.id === pair.work);
      const gateway = allPlaced.find(p => p.b.id === pair.gateway);
      if (work && gateway) {
        const distance = (p: typeof work) => Math.hypot(p.x - work.x, p.y - work.y);
        const near = allPlaced.reduce((best, p) =>
          p !== work && distance(p) < distance(best) ? p : best, gateway);
        [gateway.x, near.x] = [near.x, gateway.x];
        [gateway.y, near.y] = [near.y, gateway.y];
      }
    }
    const l2Count = allPlaced.length;
    for (let pIdx = 0; pIdx < l2Count; pIdx++) {
      const parent = allPlaced[pIdx];
      const kids = l3Buckets
        .filter(k => k.parentTeamId === parent.b.id)
        .sort((a, b) => b.members.length - a.members.length || a.name.localeCompare(b.name, 'zh'));
      if (kids.length === 0) continue;

      const outAng = Math.atan2(parent.y - corePos.y, parent.x - corePos.x);
      const spreadStep = kids.length === 1 ? 0 : 0.86;
      for (let kIdx = 0; kIdx < kids.length; kIdx++) {
        const kb = kids[kIdx];
        const l3R = Math.min(0.074, Math.max(0.048, 0.028 + Math.sqrt(Math.max(3, kb.members.length)) * 0.013));
        const angOffset = kids.length === 1 ? 0.32 : (kIdx - (kids.length - 1) * 0.5) * spreadStep;
        const ang = outAng + angOffset;
        const dist = parent.cr + l3R + 0.102;
        allPlaced.push({
          b: kb,
          x: parent.x + Math.cos(ang) * dist,
          y: parent.y + Math.sin(ang) * dist,
          cr: l3R,
          isL3: true,
          parentIdx: pIdx,
        });
      }
    }

    const createdNodes: Panorama3DTeamNode[] = [];
    for (let i = 0; i < allPlaced.length; i++) {
      const p = allPlaced[i];
      const pos: Vec3 = { x: p.x, y: p.y, z: p.isL3 ? -0.02 : (hashUnit(`${p.b.id}:z`) - 0.5) * 0.06 };
      const tNode = pushTeamStarSystem(p.b, domain, pos, p.cr, !p.isL3 && i < 3 ? 'primary' : 'secondary');
      createdNodes.push(tNode);
    }

    const l2Teams = createdNodes.slice(0, l2Count);
    for (let i = l2Count; i < allPlaced.length; i++) {
      const p = allPlaced[i];
      const l3Node = createdNodes[i];
      const l2Parent = createdNodes[p.parentIdx];
      if (l2Parent?.commanderNodeId && l3Node.commanderNodeId) {
        hierarchyEdges.push({
          fromNodeId: l2Parent.commanderNodeId,
          toNodeId: l3Node.commanderNodeId,
          fromTeamId: l2Parent.id,
          toTeamId: l3Node.id,
          domainId: domain.id,
          kind: 'cmd-l2-l3',
          curveSign: i % 2 === 0 ? 1 : -1,
        });
      }
    }

    // An empty parent still has a clickable name. Do not promote one
    // of its children's employees or manufacture a reporting line.
    if (domain.commanderNodeId) {
      for (let idx = 0; idx < l2Teams.length; idx++) {
        const l2Team = l2Teams[idx];
        if (!l2Team.commanderNodeId || l2Team.commanderNodeId === domain.commanderNodeId) continue;
        hierarchyEdges.push({
          fromNodeId: domain.commanderNodeId,
          toNodeId: l2Team.commanderNodeId,
          fromTeamId: domainCoreTeam?.id ?? domain.id,
          toTeamId: l2Team.id,
          domainId: domain.id,
          kind: 'cmd-l1-l2',
          curveSign: idx % 2 === 0 ? 1 : -1,
        });
      }
    }
  }

  for (let i = 0; i < microGroups.length; i++) {
    const b = microGroups[i].buckets.find(t => t.members.length)!;
    pushTeamStarSystem(b, null, flatSeats?.[majorGroups.length + i] ?? { x: 0.76 + i * 0.16, y: -0.52, z: 0.01 }, 0.035, 'micro');
  }

  // Global force-guided relaxation across ALL star-systems simultaneously:
  // keeps natural breathing spacing without carving artificial black trenches between domains!
  const starsOfTeam = new Map<string, Panorama3DStar[]>();
  for (const s of stars) {
    const arr = starsOfTeam.get(s.teamId);
    if (arr) arr.push(s);
    else starsOfTeam.set(s.teamId, [s]);
  }
  const shiftTeam = (tm: Panorama3DTeamNode, dx: number, dy: number) => {
    tm.pos.x += dx;
    tm.pos.y += dy;
    for (const s of starsOfTeam.get(tm.id) ?? []) {
      s.pos.x += dx;
      s.pos.y += dy;
    }
    if (tm.isDomainCore && tm.domainId) {
      const dom = domains.find(d => d.id === tm.domainId);
      if (dom) {
        dom.commanderPos.x += dx;
        dom.commanderPos.y += dy;
      }
    }
  };
  const teamById = new Map(teams.map(t => [t.id, t]));
  for (let iter = 0; iter < 18; iter++) {
    for (let i = 0; i < teams.length; i++) {
      const a = teams[i];
      if (a.orgLevel === 3 && a.parentTeamId) {
        const par = teamById.get(a.parentTeamId);
        if (par) {
          const dx = a.pos.x - par.pos.x;
          const dy = a.pos.y - par.pos.y;
          const d = Math.hypot(dx, dy);
          const ideal = par.clusterRadius + a.clusterRadius + 0.105;
          if (d > ideal * 1.25) {
            const pull = (d - ideal) * 0.25;
            shiftTeam(a, -(dx / d) * pull, -(dy / d) * pull);
          }
        }
      }
      for (let j = i + 1; j < teams.length; j++) {
        const b = teams[j];
        const dx = b.pos.x - a.pos.x;
        const dy = b.pos.y - a.pos.y;
        const d = Math.hypot(dx, dy);
        // Same natural spacing intra-domain & cross-domain -> eliminates hard artificial border chasms!
        const minD = a.clusterRadius + b.clusterRadius + 0.088;
        if (d > 1e-4 && d < minD) {
          const push = (minD - d) * 0.38;
          const nx = dx / d;
          const ny = dy / d;
          if (a.isDomainCore && !b.isDomainCore) {
            shiftTeam(b, nx * push * 1.4, ny * push * 1.4);
          } else if (b.isDomainCore && !a.isDomainCore) {
            shiftTeam(a, -nx * push * 1.4, -ny * push * 1.4);
          } else {
            shiftTeam(a, -nx * push, -ny * push);
            shiftTeam(b, nx * push, ny * push);
          }
        }
      }
      const cx = Math.max(-1.32 + a.clusterRadius, Math.min(1.28 - a.clusterRadius, a.pos.x));
      const cy = Math.max(-0.70 + a.clusterRadius, Math.min(0.68 - a.clusterRadius, a.pos.y));
      if (cx !== a.pos.x || cy !== a.pos.y) {
        shiftTeam(a, cx - a.pos.x, cy - a.pos.y);
      }
    }
  }

  // Keep employee spacing and team membership intact when there is room
  // to spread branches out. Keep space for unassigned people at the edge.
  if (teams.length > 6) {
    const left = Math.min(...teams.map(t => t.pos.x));
    const right = Math.max(...teams.map(t => t.pos.x));
    const spread = flatSeats ? 1 : Math.min(1.3, 2.32 / Math.max(0.1, right - left));
    for (const t of teams) {
      const x = (t.pos.x - (left + right) / 2) * spread;
      const y = t.pos.y;
      const margin = t.clusterRadius * 1.2;
      const scale = ungroupedBucket ? Math.max(1, Math.cbrt(
        (Math.abs(x) / (1.30 - margin)) ** 3 + (Math.abs(y) / (0.65 - margin)) ** 3,
      )) : 1;
      shiftTeam(t, x / scale - t.pos.x, y / scale - y);
    }
  }

  // A small hierarchy can occupy less than a thumb's width at the scale
  // used for hundreds of staff. Fit its actual footprint before projection
  // so labels, touch targets and flight destinations use the same geometry.
  if (input.touchLayout && teams.length && teams.length <= 6 && !ungroupedBucket && stars.length <= 32) {
    // The label of a parent without direct employees belongs by its
    // only child. Its otherwise empty seat must not dominate the bounds.
    const root = teams.find(t => t.isDomainCore);
    if (domains.length === 1 && root && !root.count && root.childTeamIds.length === 1) {
      const child = teamById.get(root.childTeamIds[0]);
      if (child) shiftTeam(root, child.pos.x - root.pos.x, child.pos.y - root.pos.y + 0.1);
    }
    const left = Math.min(...teams.map(t => t.pos.x - t.clusterRadius));
    const right = Math.max(...teams.map(t => t.pos.x + t.clusterRadius));
    const bottom = Math.min(...teams.map(t => t.pos.y - t.clusterRadius));
    const top = Math.max(...teams.map(t => t.pos.y + t.clusterRadius));
    const sx = Math.max(1, Math.min(7, 2.12 / (right - left)));
    const sy = Math.max(1, Math.min(4, 1.16 / (top - bottom)));
    const seatScale = Math.min(2.25, sx, sy);
    for (const t of teams) {
      const x = (t.pos.x - (left + right) / 2) * sx;
      const y = (t.pos.y - (bottom + top) / 2) * sy;
      shiftTeam(t, x - t.pos.x, y - t.pos.y);
      t.clusterRadius *= seatScale;
      for (const s of starsOfTeam.get(t.id) ?? []) {
        s.pos.x = x + (s.pos.x - x) * seatScale;
        s.pos.y = y + (s.pos.y - y) * seatScale;
      }
    }
  }

  const ungroupedCount = ungroupedBucket?.members.length ?? 0;
  if (ungroupedBucket) {
    const uMembers = ungroupedBucket.members;
    const positions = unassignedPositions(ungroupedCount, teams);
    for (let i = 0; i < uMembers.length; i++) {
      const m = uMembers[i];
      const visualStatus = classifyPanoramaStatus(m);
      stats[visualStatus] += 1;
      const gradeRank = resolveMemberGrade(m);
      const active = visualStatus === 'working' || visualStatus === 'fault';
      const pos = positions[i];
      const edge = smoothstep(Math.max(Math.abs(pos.x) / 1.45, Math.abs(pos.y) / 0.75) * 3 - 2);
      const edgeFade = active ? 1 : teams.length && ungroupedCount >= 40 ? lerp(0.36, 0.14, edge) : 0.72;
      const u2 = hashUnit(`tint:${m.nodeId}`);

      stars.push({
        nodeId: m.nodeId,
        alias: m.alias,
        avatarUrl: m.avatarUrl,
        displayName: m.displayName,
        code: m.code ?? null,
        teamId: PANORAMA_UNGROUPED_ID,
        teamName: ungroupedLabel,
        domainId: null,
        domainTint: u2 > 0.62 ? 'champagne' : u2 > 0.30 ? 'periwinkle' : 'ice',
        orgLevel: 0,
        isUngrouped: true,
        visualStatus,
        faultReason: m.faultReason ?? null,
        pos,
        localOffset: { x: 0, y: 0, z: 0 },
        baseRadius: PANORAMA_GRADE_RADIUS[gradeRank], // 100% uniform D1 = 1.95px!
        edgeFade,
        gradeRank,
        gradeLabel: (`D${gradeRank}`) as 'D4' | 'D3' | 'D2' | 'D1',
        isSunAnchor: false,
        isInteracting: false,
        interactionKind: null,
      });
    }
  }

  // Purely decorative ultra-light far-field cosmetic stardust (non-node, 0.55-0.9px, alpha 0.05-0.15)
  const ambientDust: PanoramaAmbientDust[] = [];
  for (let i = 0; i < 180; i++) {
    // Adjacent trailing letters in a FNV seed give almost identical x/y,
    // turning faint dust into a single diagonal line at high zoom.
    const ux = hashUnit(`x:dust:${i}:field`);
    const uy = hashUnit(`y:dust:${i}:field`);
    const uz = hashUnit(`z:dust:${i}:field`);
    const ur = hashUnit(`r:dust:${i}:field`);
    // Bias gently toward the diagonal galactic plane so space feels continuous & natural
    const bandT = (ux - 0.5) * 2;
    const bandY = -bandT * 0.24 + (uy - 0.5) * 1.55;
    ambientDust.push({
      x: bandT * 1.8,
      y: bandY * 1.48,
      z: -0.35 - uz * 0.45,
      r: 0.52 + ur * 0.42,
      alpha: 0.055 + (1 - Math.abs(uy - 0.5) * 1.4) * 0.095,
    });
  }

  // Cross-department real collaboration light-arcs (stitching distant & neighboring star-systems organically)
  const starById = new Map(stars.map(s => [s.nodeId, s]));
  const starByAlias = new Map(stars.map(s => [s.alias.toLowerCase(), s]));
  const findStar = (id?: string | null, alias?: string | null) =>
    (id ? starById.get(id) : undefined) ?? (alias ? starByAlias.get(alias.toLowerCase()) : undefined);

  const maxArcs = Math.min(PANORAMA_3D_MAX_ARCS, Math.max(0, input.maxArcs ?? PANORAMA_3D_MAX_ARCS));
  const rawFlows: Panorama3DFlowEdge[] = [];
  const seenFlow = new Set<string>();
  const addFlow = (
    id: string,
    src: Panorama3DStar | undefined,
    dst: Panorama3DStar | undefined,
    delivery: boolean,
    label: string,
    score: number,
  ) => {
    if (!src || !dst || src.nodeId === dst.nodeId) return;
    const key = `${src.nodeId}->${dst.nodeId}:${delivery ? 'd' : 'm'}`;
    if (seenFlow.has(key)) return;
    seenFlow.add(key);
    src.isInteracting = true;
    dst.isInteracting = true;
    if (!src.interactionKind) src.interactionKind = delivery ? 'delivery' : 'dispatch';
    if (!dst.interactionKind) dst.interactionKind = delivery ? 'delivery' : 'dispatch';
    const crossTeamBonus = src.teamId !== dst.teamId ? 5 : 0;
    const crossDomainBonus = src.domainId && dst.domainId && src.domainId !== dst.domainId ? 8 : 0;
    rawFlows.push({
      id: id || key,
      fromNodeId: src.nodeId,
      toNodeId: dst.nodeId,
      fromTeamId: src.teamId,
      toTeamId: dst.teamId,
      kind: delivery ? 'delivery' : 'dispatch',
      label: label.trim(),
      score: score + crossTeamBonus + crossDomainBonus,
    });
  };

  for (const ev of input.liveFlowEvents ?? []) {
    const flow = hubHandoff(ev);
    const deliv = flow.returned && Boolean(flow.result);
    const delivTag = deliv ? flow.result?.label : undefined;
    const msgTag = (ev.reply_preview || ev.message_preview || '').trim().slice(0, 18);
    addFlow(
      ev.task_id,
      findStar(flow.fromId, flow.fromName),
      findStar(flow.toId, flow.toName),
      deliv,
      delivTag || msgTag,
      deliv ? 3 : 2,
    );
  }
  for (const ed of uncoveredEdges(input.liveFlowEvents ?? [], input.liveFlowEdges ?? [])) {
    const returned = hubReturn(ed.latest_status);
    const deliv = edgeDelivery(ed);
    addFlow(
      ed.latest_task_id,
      returned ? findStar(null, ed.to_name) : findStar(null, ed.from_name),
      returned ? findStar(null, ed.from_name) : findStar(null, ed.to_name),
      deliv,
      '',
      ed.count + (deliv ? 2 : 1),
    );
  }

  const flows = rawFlows
    .sort((a, b) => b.score - a.score || a.id.localeCompare(b.id))
    .slice(0, maxArcs);

  return {
    domains,
    teams,
    stars,
    ambientDust,
    hierarchyEdges,
    sunPlanetLinks,
    flows,
    ungroupedCount,
    ungroupedLabel,
    totalCount: input.members.length,
    stats,
  };
}

function evalQuad2D(
  x1: number,
  y1: number,
  cx: number,
  cy: number,
  x2: number,
  y2: number,
  t: number,
): { x: number; y: number } {
  const u = 1 - t;
  return {
    x: u * u * x1 + 2 * u * t * cx + t * t * x2,
    y: u * u * y1 + 2 * u * t * cy + t * t * y2,
  };
}

function evalCubic3D(p0: Vec3, c1: Vec3, c2: Vec3, p1: Vec3, t: number): Vec3 {
  const u = 1 - t;
  const u2 = u * u;
  const t2 = t * t;
  return {
    x: u2 * u * p0.x + 3 * u2 * t * c1.x + 3 * u * t2 * c2.x + t2 * t * p1.x,
    y: u2 * u * p0.y + 3 * u2 * t * c1.y + 3 * u * t2 * c2.y + t2 * t * p1.y,
    z: u2 * u * p0.z + 3 * u2 * t * c1.z + 3 * u * t2 * c2.z + t2 * t * p1.z,
  };
}

export function projectPanorama3DFrame(input: {
  scene: Panorama3DScene;
  camera: Panorama3DCamera;
  width: number;
  height: number;
  pulsePhase?: number;
  paper?: boolean;
  portraitPriority?: ReadonlySet<string>;
  liveTasks?: ReadonlyMap<string, string>;
  workOnly?: boolean;
  docked?: boolean;
  requirements?: readonly StudioRequirementItem[];
}): ProjectedPanorama3DFrame {
  const width = Math.max(320, Math.round(input.width));
  const height = Math.max(240, Math.round(input.height));
  const camera = clampPanorama3DCamera(input.camera);
  const cam3D = buildCamera3D(camera, width, height, input.docked);
  const size = { width, height };
  const refScale = Math.min(width / 978, height / 584);
  const zoomScale = Math.max(0.76, Math.min(1.22, refScale)) * Math.pow(camera.zoom, 0.48);
  const pulsePhase = input.pulsePhase ?? 0.58;

  // Continuous 3-stage Semantic Zoom:
  //   - 'out' (< 1.32x): Macro continuous star-sea (0 individual employee labels)
  //   - 'mid' (1.32x .. 2.15x): Star-system focus (local orbital breathing + leader & active member labels)
  //   - 'in'  (>= 2.15x): Member & live-task close-up (expanded roster labels + task chips)
  const zoomStage: PanoramaSemanticZoomStage =
    camera.zoom < 1.32 ? 'out' : camera.zoom < 2.15 ? 'mid' : 'in';
  const lodT = smoothstep((camera.zoom - 1.24) / (2.15 - 1.24));

  const teamById = new Map(input.scene.teams.map(t => [t.id, t]));
  const focusRoot = camera.focusTeamId ? teamById.get(camera.focusTeamId) ?? null : null;
  const focusedSubtreeTeamIds = new Set<string>(focusRoot ? focusRoot.subtreeTeamIds : []);

  const projectSafe = (p: Vec3) => projectPoint3D(p, cam3D, size);
  const stageCenterPr = projectSafe({ x: 0, y: 0, z: 0 });
  const stageCenter = stageCenterPr ? { x: stageCenterPr.x, y: stageCenterPr.y } : { x: width * 0.5, y: height * 0.505 };

  // Compute dynamic world position of each star (applying smooth local orbital breathing on focused cluster during Zoom In!)
  const starDynamicWorld = new Map<string, Vec3>();
  for (const s of input.scene.stars) {
    if (!s.isUngrouped && lodT > 0) {
      const inFocused = focusedSubtreeTeamIds.size > 0 ? focusedSubtreeTeamIds.has(s.teamId) : true;
      if (inFocused) {
        const expand = 1 + 0.42 * lodT;
        const tm = teamById.get(s.teamId);
        if (tm) {
          starDynamicWorld.set(s.nodeId, {
            x: tm.pos.x + s.localOffset.x * expand,
            y: tm.pos.y + s.localOffset.y * expand,
            z: tm.pos.z + s.localOffset.z,
          });
          continue;
        }
      }
    }
    starDynamicWorld.set(s.nodeId, s.pos);
  }

  // 0. Project far-field cosmetic stardust (fades gently when zoomed deep into a single department)
  const ambientDust: ProjectedAmbientDust3D[] = [];
  for (const ad of input.scene.ambientDust) {
    const pr = projectSafe(ad);
    if (!pr) continue;
    ambientDust.push({
      x: pr.x,
      y: pr.y,
      r: ad.r,
      alpha: ad.alpha * (1 - lodT * 0.35),
    });
  }

  // 1. Project L1 Domain Headers & ultra-subtle homologous deep-space temperature centers
  const domains: ProjectedDomainHeader3D[] = [];
  for (const dom of input.scene.domains) {
    const sunPr = projectSafe(dom.commanderPos);
    if (!sunPr) continue;
    // When zoomed in, omit off-stage domain headers near viewport edges so titles never clip half-offscreen
    if (lodT > 0.25 && (sunPr.x < 56 || sunPr.x > width - 56 || sunPr.y < 36 || sunPr.y > height - 36)) {
      continue;
    }
    const edgePr = projectSafe({ x: dom.commanderPos.x + 0.85, y: dom.commanderPos.y, z: dom.commanderPos.z });
    const atmoR = edgePr ? Math.hypot(edgePr.x - sunPr.x, edgePr.y - sunPr.y) : 280 * camera.zoom;
    domains.push({
      domain: dom,
      showLabel: true,
      sunX: sunPr.x,
      sunY: sunPr.y,
      labelX: Math.max(54, Math.min(width - 54, sunPr.x)),
      labelY: Math.max(22, Math.min(height - 42, sunPr.y - 26 * Math.pow(camera.zoom, 0.25))),
      atmoX: sunPr.x,
      atmoY: sunPr.y,
      atmoR,
    });
  }

  // 2. Project all 583 stars — STRICT FIXED GRADE RADIUS (every D1 is 100% equal size!)
  const stars: ProjectedStar3D[] = [];
  let sMinD = Infinity;
  let sMaxD = -Infinity;
  for (const s of input.scene.stars) {
    const wp = starDynamicWorld.get(s.nodeId) ?? s.pos;
    const pr = projectSafe(wp);
    if (!pr) continue;
    if (pr.depth < sMinD) sMinD = pr.depth;
    if (pr.depth > sMaxD) sMaxD = pr.depth;
    stars.push({
      star: s,
      x: pr.x,
      y: pr.y,
      r: s.baseRadius * zoomScale,
      depth: pr.depth,
      depthNorm: 0.5,
      alpha: 1,
    });
  }
  const sSpan = Math.max(0.1, sMaxD - sMinD);
  for (const ps of stars) {
    ps.depthNorm = Math.max(0, Math.min(1, 1 - (ps.depth - sMinD) / sSpan));
    let a = ps.star.isUngrouped
      ? (0.45 + 0.55 * ps.depthNorm) * lerp(ps.star.edgeFade, 1, lodT)
      : ps.star.gradeRank >= 3
        ? 1.0
        : 0.86 + 0.14 * ps.depthNorm;
    if (focusedSubtreeTeamIds.size > 0 && lodT > 0 && !focusedSubtreeTeamIds.has(ps.star.teamId)) {
      // Surrounding non-focused star-systems naturally recede into soft background depth-of-field
      a *= lerp(1, 0.28, lodT);
    }
    ps.alpha = a;
  }
  stars.sort((a, b) => a.star.gradeRank - b.star.gradeRank || b.depth - a.depth);
  const starProjById = new Map(stars.map(s => [s.star.nodeId, s]));

  // 3. Project L1->L2 & L2->L3 downward commander hierarchy threads
  const hierarchyEdges: ProjectedHierarchyEdge3D[] = [];
  for (const he of input.scene.hierarchyEdges) {
    const a = starProjById.get(he.fromNodeId);
    const b = starProjById.get(he.toNodeId);
    if (!a || !b) continue;
    const mx = (a.x + b.x) * 0.5;
    const my = (a.y + b.y) * 0.5;
    const dx = b.x - a.x;
    const dy = b.y - a.y;
    const len = Math.max(1, Math.hypot(dx, dy));
    const arch = Math.min(16, len * 0.08) * he.curveSign;
    const inFocus =
      focusedSubtreeTeamIds.size === 0
      || (focusedSubtreeTeamIds.has(he.fromTeamId) && focusedSubtreeTeamIds.has(he.toTeamId))
      || focusedSubtreeTeamIds.has(he.toTeamId);
    const baseAlpha = he.kind === 'cmd-l1-l2' ? 0.19 : 0.17;
    hierarchyEdges.push({
      fromNodeId: he.fromNodeId,
      toNodeId: he.toNodeId,
      fromTeamId: he.fromTeamId,
      toTeamId: he.toTeamId,
      domainId: he.domainId,
      kind: he.kind,
      x1: a.x,
      y1: a.y,
      cx: mx - (dy / len) * arch,
      cy: my + (dx / len) * arch,
      x2: b.x,
      y2: b.y,
      alpha: focusedSubtreeTeamIds.size > 0 && !inFocus ? baseAlpha * lerp(1, 0.24, lodT) : baseAlpha,
    });
  }

  // 4. Project Sun <-> Actively Interacting Planet micro-curved filaments + flowing pulse photons
  const sunPlanetLinks: ProjectedSunPlanetLink3D[] = [];
  for (const sp of input.scene.sunPlanetLinks) {
    const sun = starProjById.get(sp.sunNodeId);
    const planet = starProjById.get(sp.planetNodeId);
    if (!sun || !planet) continue;
    const mx = (sun.x + planet.x) * 0.5;
    const my = (sun.y + planet.y) * 0.5;
    const dx = planet.x - sun.x;
    const dy = planet.y - sun.y;
    const len = Math.max(1, Math.hypot(dx, dy));
    const arch = Math.min(13, Math.max(3.5, len * 0.16)) * sp.curveSign;
    const cx = mx - (dy / len) * arch;
    const cy = my + (dx / len) * arch;
    const rawT = (pulsePhase + sp.phaseOffset) % 1;
    const pulseT = sp.kind === 'delivery' ? 0.82 - rawT * 0.62 : 0.22 + rawT * 0.62;
    const pulsePt = evalQuad2D(sun.x, sun.y, cx, cy, planet.x, planet.y, pulseT);

    sunPlanetLinks.push({
      id: sp.id,
      sunNodeId: sp.sunNodeId,
      planetNodeId: sp.planetNodeId,
      teamId: sp.teamId,
      kind: sp.kind,
      x1: sun.x,
      y1: sun.y,
      cx,
      cy,
      x2: planet.x,
      y2: planet.y,
      pulseX: pulsePt.x,
      pulseY: pulsePt.y,
    });
  }

  // 5. Project L1/L2/L3 star-system clusters & zero-overlap frameless department titles
  const rawTeams: ProjectedTeamCluster3D[] = [];
  let tMinD = Infinity;
  let tMaxD = -Infinity;
  for (const team of input.scene.teams) {
    const pr = projectSafe(team.pos);
    if (!pr) continue;
    if (pr.depth < tMinD) tMinD = pr.depth;
    if (pr.depth > tMaxD) tMaxD = pr.depth;
    const expand = (focusedSubtreeTeamIds.size === 0 || focusedSubtreeTeamIds.has(team.id)) ? (1 + 0.36 * lodT) : 1;
    const edgePr = projectSafe({ x: team.pos.x + team.clusterRadius * expand, y: team.pos.y, z: team.pos.z });
    const r = edgePr ? Math.max(12, Math.hypot(edgePr.x - pr.x, edgePr.y - pr.y)) : team.clusterRadius * 280;
    rawTeams.push({
      team,
      x: pr.x,
      y: pr.y,
      r,
      depth: pr.depth,
      depthNorm: 0.5,
      labelX: pr.x,
      labelY: pr.y + r + 10,
      showLabel: false,
    });
  }
  const paper = input.paper;
  const workOnly = paper && input.workOnly && !!input.liveTasks?.size;
  // A shared scene can also be used by the night map. Never mutate its names.
  if (paper) {
    for (const td of rawTeams) {
      if (td.team.orgLevel !== 3) continue;
      const cleanName = td.team.cleanName.replace(/^↳ /, '');
      td.team = { ...td.team, cleanName, displayLabel: `${cleanName} ${td.team.displayCount}` };
    }
  }
  const tSpan = Math.max(0.1, tMaxD - tMinD);
  for (const t of rawTeams) {
    t.depthNorm = Math.max(0, Math.min(1, 1 - (t.depth - tMinD) / tSpan));
  }

  // On paper even small dots show through text. Include every employee, not
  // just people eligible for a name at this zoom. Reserve the whole bottom
  // strip: the legend and reset/zoom buttons can meet on narrow windows.
  const labelBoxes: LabelBox[] | undefined = paper ? [] : undefined;
  const paperControls: LabelBox[] = paper ? [
    { x: width / 2, y: height - 29, w: width, h: 58 },
    { x: width - 199, y: 25, w: 398, h: 50 },
  ] : [];
  const paperObstacles: LabelBox[] = paper ? [
    ...paperControls,
    ...stars.map(s => {
      const pad = s.star.visualStatus === 'working' || s.star.isInteracting ? 5 : 1.5;
      const size = 2 * (s.r + pad);
      return { x: s.x, y: s.y, w: size, h: size };
    }),
  ] : [];
  const occupied: LabelBox[] = paper ? [...paperObstacles] : [
    { x: width - 210, y: 26, w: 420, h: 44 },
    { x: 255, y: height - 24, w: 500, h: 40 },
    { x: width - 85, y: height - 24, w: 170, h: 40 },
  ];
  const overlapsBox = (cx: number, cy: number, bw: number, bh: number): boolean => {
    if (cx - bw * 0.5 < 10 || cx + bw * 0.5 > width - 10 || cy - bh * 0.5 < 16 || cy + bh * 0.5 > height - 10) return true;
    for (const b of occupied) {
      if (Math.abs(cx - b.x) < (bw + b.w) / 2 && Math.abs(cy - b.y) < (bh + b.h) / 2) return true;
    }
    return false;
  };
  // A flat organisation can have dozens of top-level labels. Reserve space
  // for the focused system first, then the largest groups. Suppress only
  // colliding titles, never the stars, team hit areas or search results.
  const priority = (d: ProjectedDomainHeader3D) => d.domain.teamIds.some(id => focusedSubtreeTeamIds.has(id)) ? 1 : 0;
  const ranked = [...domains].sort((a, b) => priority(b) - priority(a) || b.domain.count - a.domain.count);
  for (const d of ranked) {
    if (workOnly && !d.domain.workingCount) {
      d.showLabel = false;
      continue;
    }
    if (d.domain.coreTeamId) {
      const core = rawTeams.find(t => t.team.id === d.domain.coreTeamId);
      if (core) d.labelY = d.sunY - core.r * 0.76 - 14;
    }
    const box = {
      x: d.labelX,
      y: d.labelY,
      w: estimateLabelWidth(`${d.domain.name} ${d.domain.count}`, 16) + 26,
      h: 24,
    };
    if (labelBoxes) {
      // Search near the actual team. Do not anchor a label to an unrelated
      // group at the viewport edge when its own centre has been panned out.
      d.showLabel = false;
      if (d.sunX < 0 || d.sunX > width || d.sunY < 0 || d.sunY > height) continue;
      const inset = box.w / 2 + 10;
      const ax = Math.max(inset, Math.min(width - inset, d.sunX));
      const dy = Math.max(22, d.sunY - d.labelY);
      for (const off of [dy, dy + 9, dy + 20, dy + 32, -dy, -dy - 14, -dy - 28]) {
        for (const dx of [0, -12, 12, -26, 26]) {
          const x = ax + dx, y = d.sunY - off;
          if (overlapsBox(x, y, box.w, box.h)) continue;
          d.showLabel = true;
          d.labelX = box.x = x;
          d.labelY = box.y = y;
          break;
        }
        if (d.showLabel) break;
      }
      if (!d.showLabel) continue;
      labelBoxes.push(box);
    } else if (domains.length > 6 && !priority(d) && (
      box.y < 16 || box.x < box.w / 2 || box.x + box.w / 2 > width
      || occupied.some(b => Math.abs(b.x - box.x) < (b.w + box.w) / 2 && Math.abs(b.y - box.y) < (b.h + box.h) / 2 + 3)
      || stars.some(s => Math.abs(s.x - box.x) < box.w / 2 - 10 && Math.abs(s.y - box.y) < s.r + 6)
    )) {
      d.showLabel = false;
      continue;
    }
    occupied.push(box);
  }
  if (!paper) {
    for (const ps of stars) {
      if (ps.star.gradeRank >= 3) {
        occupied.push({ x: ps.x, y: ps.y, w: ps.r * 2 + 14, h: ps.r * 2 + 12 });
      } else if (ps.star.gradeRank === 2) {
        occupied.push({ x: ps.x, y: ps.y, w: ps.r * 2 + 8, h: ps.r * 2 + 8 });
      } else {
        occupied.push({ x: ps.x, y: ps.y, w: ps.r * 2 + 3, h: ps.r * 2 + 3 });
      }
    }
  }
  for (const td of rawTeams) {
    occupied.push({ x: td.x, y: td.y, w: td.r * 0.98, h: td.r * 0.98 });
  }

  let ungroupedCaption = input.scene.ungroupedCount > 0 && width >= 590 && zoomStage === 'out'
    ? {
        nameText: input.scene.ungroupedLabel,
        countText: String(input.scene.ungroupedCount),
        x: 68,
        y: 28,
      }
    : null;
  if (ungroupedCaption) {
    const caption = {
      x: ungroupedCaption.x,
      y: ungroupedCaption.y,
      w: estimateLabelWidth(`${ungroupedCaption.nameText} ${ungroupedCaption.countText}`, 11) + 16,
      h: 18,
    };
    if (paper && overlapsBox(caption.x, caption.y, caption.w, caption.h)) ungroupedCaption = null;
    else {
      occupied.push(caption);
      labelBoxes?.push(caption);
    }
  }

  const labelCandidates = [...rawTeams].sort((a, b) => {
    const fA = focusedSubtreeTeamIds.has(a.team.id) ? 0 : 1;
    const fB = focusedSubtreeTeamIds.has(b.team.id) ? 0 : 1;
    if (fA !== fB) return fA - fB;
    if (!!a.team.paired !== !!b.team.paired) return a.team.paired ? -1 : 1;
    const prioA = a.team.orgLevel === 2 ? 0 : a.team.orgLevel === 3 ? 1 : 2;
    const prioB = b.team.orgLevel === 2 ? 0 : b.team.orgLevel === 3 ? 1 : 2;
    return prioA - prioB || b.team.subtreeCount - a.team.subtreeCount || a.team.rank - b.team.rank;
  });

  for (const td of labelCandidates) {
    if (workOnly && !td.team.workingCount) continue;
    if (td.team.isDomainCore && td.team.domainId) {
      // L1 Domain Core is already titled cleanly by the L1 Domain Header right above its D4 Sun!
      td.showLabel = false;
      continue;
    }
    const fs = td.team.orgLevel === 3 ? 11.2 : 12.5;
    const w = Math.ceil(estimateLabelWidth(td.team.displayLabel, fs) + 10);
    const h = td.team.orgLevel === 3 ? 15 : 17;
    if (paper && (td.x < 0 || td.x > width || td.y < 0 || td.y > height - 45)) continue;
    const angles = [
      Math.PI * 0.5,
      -Math.PI * 0.5,
      Math.PI * 0.32,
      Math.PI * 0.68,
      -Math.PI * 0.32,
      -Math.PI * 0.68,
      0,
      Math.PI,
    ];
    // A compact canvas may leave just a few pixels between a paired team
    // and its neighbours. Try the gaps too before dropping either name.
    const distances = [1.06, 1.26, 1.46];
    if (td.team.paired) {
      distances.push(1.16, 1.36);
      angles.push(Math.PI * 0.36, Math.PI * 0.64, -Math.PI * 0.36, -Math.PI * 0.64);
    }
    for (const distMult of distances) {
      let placed = false;
      for (const ang of angles) {
        const dist = (td.r + 9) * distMult;
        const cx = td.x + Math.cos(ang) * dist;
        const cy = td.y + Math.sin(ang) * dist;
        if (!overlapsBox(cx, cy, w + 4, h + 3)) {
          td.labelX = cx;
          td.labelY = cy;
          td.showLabel = true;
          const rect = { x: cx, y: cy, w: w + 4, h: h + 3 };
          occupied.push(rect);
          labelBoxes?.push(rect);
          placed = true;
          break;
        }
      }
      if (placed) break;
    }
  }

  const teams = rawTeams.sort((a, b) => b.depth - a.depth);

  // 6. Progressive Semantic Zoom Member & Active-Task Labels (Stage 'mid' & 'in'!)
  const memberLabels: ProjectedMemberLabel3D[] = [];
  let portraits: ProjectedPanorama3DFrame['portraits'];
  // In the Working filter the presenter can inspect work without losing
  // the full map. Keep the regular overview free of member names and photos.
  if (zoomStage !== 'out' || workOnly) {
    const taskByOwner = new Map<string, string>();
    for (const req of input.requirements ?? []) {
      if (req.ownerNodeId && req.column !== 'done' && !taskByOwner.has(req.ownerNodeId)) {
        const shortTitle = req.title.length > 12 ? `${req.title.slice(0, 11)}…` : req.title;
        taskByOwner.set(req.ownerNodeId, req.code ? `${req.code} ${shortTitle}` : shortTitle);
      }
    }

    const candidateStars = stars
      .filter(ps => {
        if (workOnly) return ps.star.visualStatus === 'working' && input.liveTasks?.has(ps.star.nodeId)
          && (!focusedSubtreeTeamIds.size || focusedSubtreeTeamIds.has(ps.star.teamId))
          && ps.x >= 8 && ps.x <= width - 8 && ps.y >= 8 && ps.y <= height - 8;
        if (ps.star.isUngrouped && !(paper && input.liveTasks?.has(ps.star.nodeId))) return false;
        if (focusedSubtreeTeamIds.size > 0) return focusedSubtreeTeamIds.has(ps.star.teamId);
        return ps.x >= 40 && ps.x <= width - 40 && ps.y >= 46 && ps.y <= height - 46;
      })
      .filter(ps => {
        if (zoomStage === 'in') return true;
        // In 'mid' stage (Fly-In landing view), show D4/D3/D2 leaders + actively working/interacting members!
        return ps.star.gradeRank >= 2 || ps.star.isInteracting || ps.star.visualStatus === 'working';
      })
      .sort((a, b) => {
        if (paper) {
          const busy = Number(b.star.visualStatus === 'working') - Number(a.star.visualStatus === 'working');
          if (busy) return busy;
        }
        const ga = a.star.gradeRank;
        const gb = b.star.gradeRank;
        if (gb !== ga) return gb - ga;
        const wa = a.star.visualStatus === 'working' ? 2 : a.star.isInteracting ? 1 : 0;
        const wb = b.star.visualStatus === 'working' ? 2 : b.star.isInteracting ? 1 : 0;
        return wb - wa || a.star.alias.localeCompare(b.star.alias);
      });

    // Build clean interior collision boxes for member labels (without the outer-title cluster-interior guard!)
    const memberOccupied: LabelBox[] = labelBoxes ? [...labelBoxes] : [
      { x: width - 210, y: 26, w: 420, h: 44 },
      { x: 255, y: height - 24, w: 500, h: 40 },
      { x: width - 110, y: height - 24, w: 220, h: 40 },
    ];
    if (!input.docked && focusedSubtreeTeamIds.size > 0 && width >= 680) {
      memberOccupied.push({ x: width - 156, y: height * 0.5, w: 316, h: height - 80 });
    }
    if (!paper) {
      for (const d of domains) {
        if (!d.showLabel) continue;
        memberOccupied.push({
          x: d.labelX,
          y: d.labelY,
          w: estimateLabelWidth(`${d.domain.name} ${d.domain.count}`, 16) + 18,
          h: 22,
        });
      }
      for (const td of rawTeams) {
        if (!td.showLabel) continue;
        const fs = td.team.orgLevel === 3 ? 11.2 : 12.5;
        memberOccupied.push({
          x: td.labelX,
          y: td.labelY,
          w: Math.ceil(estimateLabelWidth(td.team.displayLabel, fs) + 12),
          h: 17,
        });
      }
    }
    // Team titles and active-task labels take precedence over photos.
    const portraitObstacles = [...memberOccupied];
    if (workOnly) {
      // A dimmed, idle dot can sit behind a card. Preserve all live people,
      // handoff endpoints, titles and controls, even in the full-company view.
      memberOccupied.push(...paperControls);
      for (const ps of stars) {
        if (ps.star.visualStatus !== 'working' && !ps.star.isInteracting && ps.star.visualStatus !== 'fault') continue;
        const size = 2 * (ps.r + 6);
        memberOccupied.push({ x: ps.x, y: ps.y, w: size, h: size });
      }
    } else if (paper) {
      memberOccupied.push(...paperObstacles);
    } else {
      for (const ps of candidateStars) {
        memberOccupied.push({ x: ps.x, y: ps.y, w: ps.r * 2 + 4, h: ps.r * 2 + 4 });
      }
    }
    const overlapsMemberBox = (cx: number, cy: number, bw: number, bh: number): boolean => {
      if (cx - bw * 0.5 < 10 || cx + bw * 0.5 > width - 10 || cy - bh * 0.5 < 16 || cy + bh * 0.5 > height - 10) {
        return true;
      }
      for (const box of memberOccupied) {
        if (Math.abs(cx - box.x) < (bw + box.w) * 0.5 && Math.abs(cy - box.y) < (bh + box.h) * 0.5) {
          return true;
        }
      }
      return false;
    };

    const maxExtent = maxPortraitRadius(camera.zoom);
    const maxMemberLabels = zoomStage === 'in' ? 38 : 20;
    const labelAlpha = workOnly ? 1 : smoothstep((camera.zoom - 1.30) / 0.35);
    let workLabels = 0;

    for (const ps of candidateStars) {
      if (memberLabels.length >= maxMemberLabels) break;
      const rawName = ps.star.displayName || ps.star.alias;
      const nameText = rawName.length > 11 ? `${rawName.slice(0, 10)}…` : rawName;
      const badgeText = ps.star.gradeLabel;
      const reporting = paper && ps.star.visualStatus === 'working' ? input.liveTasks?.get(ps.star.nodeId) : undefined;
      const live = reporting && workLabels < 6 ? reporting : null;
      const taskChip = reporting ? live : (zoomStage === 'in' || ps.star.gradeRank >= 2 || ps.star.visualStatus === 'working')
        ? (taskByOwner.get(ps.star.nodeId) ?? null)
        : null;
      const mainW = Math.ceil(estimateLabelWidth(`${nameText} ${badgeText}`, paper ? 11.2 : 10.2) + 14);
      const chipW = taskChip ? Math.ceil(estimateLabelWidth(taskChip, live ? 12 : paper ? 10.2 : 9.2) + 12) : 0;
      // A short name is more useful than dropping a busy employee just
      // because their second line would overlap a neighbour.
      const tryPlace = (chip: string | null, extent: number) => {
        const badge = !!live && !!chip;
        const withPortrait = badge && zoomStage === 'out';
        const w = badge ? Math.min(186, Math.max(132, chipW + 25)) + (withPortrait ? 40 : 0)
          : Math.max(mainW, chip ? chipW : 0) + (paper ? 9 : 0);
        const h = badge ? (withPortrait ? 54 : 48) : paper ? (chip ? 36 : 18) : (chip ? 25 : 14);

        const cands = [
          { x: ps.x, y: ps.y + extent + h * 0.5 + 5 },
          { x: ps.x, y: ps.y - extent - h * 0.5 - 5 },
          { x: ps.x + extent + w * 0.5 + 7, y: ps.y },
          { x: ps.x - extent - w * 0.5 - 7, y: ps.y },
          { x: ps.x + extent + w * 0.44 + 6, y: ps.y + extent + h * 0.5 + 6 },
          { x: ps.x - extent - w * 0.44 - 6, y: ps.y + extent + h * 0.5 + 6 },
          { x: ps.x + extent + w * 0.44 + 6, y: ps.y - extent - h * 0.5 - 6 },
          { x: ps.x - extent - w * 0.44 - 6, y: ps.y - extent - h * 0.5 - 6 },
          { x: ps.x, y: ps.y + extent + h * 0.5 + 15 },
          { x: ps.x, y: ps.y - extent - h * 0.5 - 15 },
        ];
        // For a busy person in a dense group, a nearby gap with a short
        // pointer is preferable to losing their name. Search only the rim.
        const near = cands.length;
        if (paper && (ps.star.visualStatus === 'working' || ps.star.isInteracting)) {
          for (const gap of [12, 24, 36, 48, 60]) {
            for (const side of [-1, 1]) {
              for (const dx of [0, -0.25, 0.25, -0.5, 0.5]) {
                cands.push({ x: ps.x + w * dx, y: ps.y + (extent + h / 2 + gap) * side });
              }
              for (const dy of [0, -0.5, 0.5]) {
                cands.push({ x: ps.x + (extent + w / 2 + gap) * side, y: ps.y + h * dy });
              }
            }
          }
        }
        for (const [index, c] of cands.entries()) {
          if (!overlapsMemberBox(c.x, c.y, w + 4, h + 2)) {
            const leader = index >= near || badge ? {
              x: ps.x, y: ps.y,
              toX: Math.max(c.x - w / 2, Math.min(c.x + w / 2, ps.x)),
              toY: Math.max(c.y - h / 2, Math.min(c.y + h / 2, ps.y)),
            } : undefined;
            if (leader && labelBoxes?.some(b => Math.abs(b.x - (ps.x + leader.toX) / 2) < (b.w + Math.abs(ps.x - leader.toX)) / 2
              && Math.abs(b.y - (ps.y + leader.toY) / 2) < (b.h + Math.abs(ps.y - leader.toY)) / 2)) continue;
            memberLabels.push({
              ...(badge ? { liveTask: ps.star } : {}),
              ...(leader ? { leader } : {}),
              nodeId: ps.star.nodeId,
              teamId: ps.star.teamId,
              nameText,
              badgeText,
              taskChip: chip,
              x: c.x,
              y: c.y,
              w,
              h,
              alpha: labelAlpha,
              status: ps.star.visualStatus,
              gradeRank: ps.star.gradeRank,
            });
            const rect = { x: c.x, y: c.y, w: w + 4, h: h + 2 };
            memberOccupied.push(rect);
            labelBoxes?.push(rect);
            if (badge) workLabels++;
            return true;
          }
        }
        return false;
      };
      if (!tryPlace(taskChip, maxExtent) && !tryPlace(taskChip, ps.r) && paper && taskChip) tryPlace(null, ps.r);
    }
    for (const label of memberLabels) portraitObstacles.push(label);
    if (zoomStage !== 'out') {
      portraits = placePortraits(stars, width, height, camera.zoom, focusedSubtreeTeamIds, portraitObstacles, input.portraitPriority);
    }
  }

  // 7. Project actual handoffs, including a reply to the next seat.
  const arcs: ProjectedArc3D[] = [];
  for (let i = 0; i < input.scene.flows.length; i++) {
    const fl = input.scene.flows[i];
    const p0 = starDynamicWorld.get(fl.fromNodeId);
    const p1 = starDynamicWorld.get(fl.toNodeId);
    if (!p0 || !p1) continue;

    const dx = p1.x - p0.x;
    const dy = p1.y - p0.y;
    const dz = p1.z - p0.z;
    const dist = Math.hypot(dx, dy, dz);
    if (dist === 0) continue;

    const inv2 = Math.max(0.05, Math.hypot(dx, dy));
    const perpX = -dy / inv2;
    const perpY = dx / inv2;
    const bowSign = i % 2 === 0 ? 1 : -1;
    // Cap curvature and depth by the distance between people. A minimum
    // long-range bow would send a short reply on a loop across the team.
    const bowMag = Math.min(0.24, dist * 0.55, Math.max(0.09, dist * 0.17)) * bowSign;
    const zLift = Math.min(dist * 0.5, 0.13 + (i % 3) * 0.03);

    const c1: Vec3 = {
      x: p0.x + dx * 0.32 + perpX * bowMag,
      y: p0.y + dy * 0.32 + perpY * bowMag,
      z: p0.z + dz * 0.32 + zLift,
    };
    const c2: Vec3 = {
      x: p0.x + dx * 0.68 + perpX * bowMag * 0.9,
      y: p0.y + dy * 0.68 + perpY * bowMag * 0.9,
      z: p0.z + dz * 0.68 + zLift,
    };

    const steps = 40;
    const pts: Array<{ x: number; y: number }> = [];
    for (let s = 0; s <= steps; s++) {
      const pr = projectSafe(evalCubic3D(p0, c1, c2, p1, s / steps));
      if (!pr) break;
      pts.push({ x: pr.x, y: pr.y });
    }
    if (pts.length < steps + 1) continue;

    const pathD = pts.map((pt, idx) => `${idx ? 'L' : 'M'}${pt.x.toFixed(1)},${pt.y.toFixed(1)}`).join(' ');
    const headT = 0.38 + (((pulsePhase + i * 0.17) % 1) * 0.30);
    const tailLen = 0.28;
    const tailStart = Math.max(0.04, headT - tailLen);
    const tailPoints: Array<{ x: number; y: number }> = [];
    for (let k = 0; k <= 22; k++) {
      const tt = tailStart + ((headT - tailStart) * k) / 22;
      const pr = projectSafe(evalCubic3D(p0, c1, c2, p1, tt));
      if (pr) tailPoints.push({ x: pr.x, y: pr.y });
    }
    const headPr = projectSafe(evalCubic3D(p0, c1, c2, p1, headT));
    const prevPr = projectSafe(evalCubic3D(p0, c1, c2, p1, Math.max(0, headT - 0.018)));
    if (!headPr || !prevPr) continue;
    const headAngle = (Math.atan2(headPr.y - prevPr.y, headPr.x - prevPr.x) * 180) / Math.PI;

    arcs.push({
      id: fl.id,
      fromNodeId: fl.fromNodeId,
      toNodeId: fl.toNodeId,
      fromTeamId: fl.fromTeamId,
      toTeamId: fl.toTeamId,
      kind: fl.kind,
      label: fl.label,
      points: pts,
      pathD,
      headX: headPr.x,
      headY: headPr.y,
      headAngle,
      tailPoints,
    });
  }

  return {
    width,
    height,
    camera,
    zoomStage,
    lodT,
    focusTeamId: focusRoot?.id ?? null,
    focusedSubtreeTeamIds,
    ambientDust,
    domains,
    teams,
    stars,
    hierarchyEdges,
    sunPlanetLinks,
    arcs,
    memberLabels,
    ...(portraits ? { portraits } : {}),
    ...(labelBoxes ? { labelBoxes } : {}),
    ungroupedCaption,
    stageCenter,
    stats: input.scene.stats,
  };
}

/**
 * Hit-test stars and star-systems:
 * - When zoomed in (zoomStage !== 'out'), individual stars take priority so clicking a member selects/inspects it,
 *   while clicking a Commander Sun or cluster space selects that sub-department.
 * - At macro Zoom Out, hovering or clicking anywhere inside a star-system hits that star-system cleanly!
 */
export function hitTestPanorama3D(frame: ProjectedPanorama3DFrame, x: number, y: number): Panorama3DHitResult {
  if (frame.portraits) {
    for (const [star, r] of frame.portraits) {
      if ((star.x - x) ** 2 + (star.y - y) ** 2 <= r * r) return { kind: 'star', star };
    }
  }
  // A visible name opens the same drawer as its team. At closer zoom,
  // preserve employee-level taps and avoid picking an invisible label.
  if (frame.zoomStage === 'out' || frame.labelBoxes) {
    for (const d of frame.domains) {
      if (!d.showLabel || Math.abs(d.labelY - y) > 10) continue;
      if (Math.abs(d.labelX - x) > estimateLabelWidth(`${d.domain.name} ${d.domain.count}`, 16) / 2 + 3) continue;
      const team = frame.teams.find(t => t.team.id === d.domain.coreTeamId);
      if (team) return { kind: 'team', team };
    }
    for (const t of frame.teams) {
      if (!t.showLabel || Math.abs(t.labelY - y) > 9) continue;
      const width = estimateLabelWidth(t.team.displayLabel, t.team.orgLevel === 3 ? 11.2 : 12.5);
      if (Math.abs(t.labelX - x) <= width / 2 + 3) return { kind: 'team', team: t };
    }
  }
  if (frame.labelBoxes) {
    const name = frame.memberLabels.find(m => m.alpha > .04 && Math.abs(m.x - x) < m.w / 2 && Math.abs(m.y - y) < m.h / 2);
    const star = name && frame.stars.find(s => s.star.nodeId === name.nodeId);
    if (name && star) return name.liveTask ? { kind: 'star', star, liveTask: true } : { kind: 'star', star };
  }
  if (frame.zoomStage !== 'out') {
    let bestStar: ProjectedStar3D | null = null;
    let bestDist = Infinity;
    for (const ps of frame.stars) {
      if (ps.star.isUngrouped) continue;
      // Letting Commander Suns trigger team focus unless already the active focus root's non-sun planet
      if (ps.star.isSunAnchor && ps.star.teamId !== frame.focusTeamId) continue;
      const d = Math.hypot(ps.x - x, ps.y - y);
      if (d <= Math.max(10, ps.r + 6) && d < bestDist) {
        bestDist = d;
        bestStar = ps;
      }
    }
    if (bestStar && !bestStar.star.isSunAnchor) {
      return { kind: 'star', star: bestStar };
    }
  }

  // Check star-systems (prefer tightest matching cluster so L3 sub-squads & L2 star-systems win cleanly!)
  let bestTeam: ProjectedTeamCluster3D | null = null;
  let bestNorm = Infinity;
  for (const td of frame.teams) {
    const hitR = Math.max(20, td.r * 1.06);
    const d = Math.hypot(x - td.x, y - td.y);
    if (d <= hitR) {
      const norm = d / hitR + (td.team.isDomainCore ? 0.12 : 0);
      if (norm < bestNorm) {
        bestNorm = norm;
        bestTeam = td;
      }
    }
  }
  if (bestTeam) return { kind: 'team', team: bestTeam };

  // Fallback to individual ungrouped stars
  let bestOuter: ProjectedStar3D | null = null;
  let bestScore = Infinity;
  for (const ps of frame.stars) {
    const d = Math.hypot(ps.x - x, ps.y - y);
    if (d <= Math.max(9, ps.r + 6)) {
      const score = d + (1 - ps.depthNorm) * 2;
      if (score < bestScore) {
        bestScore = score;
        bestOuter = ps;
      }
    }
  }
  if (bestOuter) return { kind: 'star', star: bestOuter };
  return null;
}

export function computePanorama3DFocus(
  scene: Panorama3DScene,
  state: { hoveredTeamId?: string | null; statusFilter: PanoramaStatusFilter; searchQuery: string },
): Panorama3DFocusResult {
  const hoveredTeamId = state.hoveredTeamId?.trim() || null;
  const query = state.searchQuery.trim().toLowerCase();
  const hasFilter = state.statusFilter !== 'all';
  const hasSearch = query.length > 0;
  if (!hoveredTeamId && !hasFilter && !hasSearch) {
    return {
      active: false,
      isHoverOnly: false,
      highlightedNodeIds: new Set(),
      highlightedTeamIds: new Set(),
      calloutNodeIds: [],
      primaryMatchStar: null,
      matchedCount: scene.stars.length,
    };
  }

  // Restrained single-system hover ("其他不用highlight"): focus ONLY the hovered star-system itself,
  // never cascading highlight to child/parent/other star-systems or cross-department nodes.
  const hoverTeamSet = new Set<string>();
  if (hoveredTeamId) {
    hoverTeamSet.add(hoveredTeamId);
  }

  const highlightedNodeIds = new Set<string>();
  const highlightedTeamIds = new Set<string>(hoverTeamSet);
  const calloutNodeIds: string[] = [];
  let primaryMatchStar: Panorama3DStar | null = null;

  for (const s of scene.stars) {
    if (hoverTeamSet.size > 0 && !hoverTeamSet.has(s.teamId)) continue;
    if (hasFilter && s.visualStatus !== state.statusFilter) continue;
    if (hasSearch && ![s.displayName, s.alias, s.nodeId, s.code ?? '', s.teamName].some(v => v.toLowerCase().includes(query))) {
      continue;
    }
    highlightedNodeIds.add(s.nodeId);
    highlightedTeamIds.add(s.teamId);
    if (!primaryMatchStar) primaryMatchStar = s;
    if (hasSearch && calloutNodeIds.length < 6) calloutNodeIds.push(s.nodeId);
  }

  return {
    active: true,
    isHoverOnly: Boolean(hoveredTeamId && !hasFilter && !hasSearch),
    highlightedNodeIds,
    highlightedTeamIds,
    calloutNodeIds,
    primaryMatchStar,
    matchedCount: highlightedNodeIds.size,
  };
}

/**
 * Compute smooth Fly-In target camera centering a clicked star-system (and its L3 sub-squads)
 * inside the visible canvas stage next to the right-side (desktop) or bottom (mobile) Department Drawer!
 */
export function computeFlyInCameraForCluster(
  scene: Panorama3DScene,
  teamId: string,
  width: number,
  height: number,
  opts?: { drawerRightPx?: number; drawerBottomPx?: number; currentYaw?: number; currentPitch?: number; docked?: boolean },
): Panorama3DCamera {
  const tm = scene.teams.find(t => t.id === teamId);
  if (!tm) return PANORAMA_3D_HOME_CAMERA;

  // Compute centroid of the clicked team + its direct child L3 clusters (for L1 domain core, focus slightly around its core & inner L2s)
  const focusTeams = tm.orgLevel === 2
    ? scene.teams.filter(t => tm.subtreeTeamIds.includes(t.id))
    : [tm];
  let cx3 = 0;
  let cy3 = 0;
  let cz3 = 0;
  let weightSum = 0;
  for (const ft of focusTeams) {
    const w = ft.id === tm.id ? 2.0 : 1.0;
    cx3 += ft.pos.x * w;
    cy3 += ft.pos.y * w;
    cz3 += ft.pos.z * w;
    weightSum += w;
  }
  const targetWorld: Vec3 = {
    x: cx3 / Math.max(1, weightSum),
    y: cy3 / Math.max(1, weightSum),
    z: cz3 / Math.max(1, weightSum),
  };

  const targetZoom =
    tm.orgLevel === 1 ? 1.78
    : tm.childTeamIds.length > 0 ? 1.98
    : 2.22;

  const yaw = opts?.currentYaw ?? PANORAMA_3D_HOME_CAMERA.yaw;
  const pitch = opts?.currentPitch ?? PANORAMA_3D_HOME_CAMERA.pitch;
  const zeroPanCam: Panorama3DCamera = { yaw, pitch, zoom: targetZoom, panX: 0, panY: 0, focusTeamId: tm.id };
  const pr = projectPoint3D(targetWorld, buildCamera3D(zeroPanCam, width, height, opts?.docked), { width, height });
  if (!pr) return zeroPanCam;

  const drawerRight = opts?.drawerRightPx ?? 0;
  const drawerBottom = opts?.drawerBottomPx ?? 0;
  const visibleCenterX = (width - drawerRight) * 0.49;
  const visibleCenterY = (height - drawerBottom) * 0.50;

  return clampPanorama3DCamera({
    yaw,
    pitch,
    zoom: targetZoom,
    panX: visibleCenterX - pr.x,
    panY: visibleCenterY - pr.y,
    focusTeamId: tm.id,
  });
}

/** Build rich, deterministic summary payload for both the Hover Summary Float-Card & Department Detail Drawer. */
export function buildPanoramaClusterSummary(input: {
  scene: Panorama3DScene;
  /** Only hover cards depend on the animated coordinates. */
  frame?: ProjectedPanorama3DFrame;
  teamId: string;
  members: readonly StudioMember[];
  requirements?: readonly StudioRequirementItem[];
  liveFlowEvents?: readonly OrgLiveFlowEvent[];
}): PanoramaClusterSummary | null {
  const tm = input.scene.teams.find(t => t.id === input.teamId);
  if (!tm) return null;
  const proj = input.frame?.teams.find(pt => pt.team.id === tm.id);

  const subtreeNodeSet = new Set(tm.subtreeNodeIds);
  const memberById = new Map(input.members.map(m => [m.nodeId, m]));
  const subtreeAliases = new Set<string>();
  const clusterMembers: StudioMember[] = [];
  for (const nid of tm.subtreeNodeIds) {
    const m = memberById.get(nid);
    if (m) {
      clusterMembers.push(m);
      if (m.alias) subtreeAliases.add(m.alias.toLowerCase());
    }
  }
  clusterMembers.sort(compareStudioMembersByGrade);

  const subTeams = input.scene.teams
    .filter(other => other.id !== tm.id && tm.subtreeTeamIds.includes(other.id))
    .sort((a, b) => a.orgLevel - b.orgLevel || b.subtreeCount - a.subtreeCount);

  const activeTasks = (input.requirements ?? []).filter(
    r => r.column !== 'done' && r.ownerNodeId && subtreeNodeSet.has(r.ownerNodeId),
  );

  const liveFlows = (input.liveFlowEvents ?? []).filter(ev => {
    const matchId = (ev.from_node_id && subtreeNodeSet.has(ev.from_node_id))
      || (ev.to_node_id && subtreeNodeSet.has(ev.to_node_id));
    const matchAlias = (ev.from_name && subtreeAliases.has(ev.from_name.toLowerCase()))
      || (ev.to_name && subtreeAliases.has(ev.to_name.toLowerCase()));
    return Boolean(matchId || matchAlias);
  });

  const commanderMember = tm.commanderNodeId ? memberById.get(tm.commanderNodeId) ?? null : null;

  return {
    team: tm,
    anchorX: proj?.x ?? input.frame?.stageCenter.x ?? 0,
    anchorY: proj?.y ?? input.frame?.stageCenter.y ?? 0,
    clusterR: proj?.r ?? 36,
    orgLevel: tm.orgLevel,
    displayName: tm.orgLevel === 2 ? tm.cleanName : sanitizeTeamDisplayName(tm.name),
    parentDisplayName: tm.parentTeamName ? sanitizeTeamDisplayName(tm.parentTeamName) : null,
    commanderName: tm.commanderName,
    commanderGrade: tm.commanderGrade,
    commanderMember,
    totalCount: tm.subtreeCount,
    onlineCount: tm.onlineCount,
    workingCount: tm.workingCount,
    faultCount: tm.faultCount,
    l3SubGroupCount: tm.l3SubGroupCount,
    subTeams,
    activeTasks,
    liveFlows,
    members: clusterMembers,
  };
}

export function computeFocusCameraForStar(
  _scene: Panorama3DScene,
  camera: Panorama3DCamera,
  star: Panorama3DStar,
  width: number,
  height: number,
  docked = false,
): Panorama3DCamera {
  const base = clampPanorama3DCamera({ ...camera, panX: 0, panY: 0 });
  const cam3D = buildCamera3D(base, width, height, docked);
  const pr = projectPoint3D(star.pos, cam3D, { width, height });
  if (!pr) return base;
  // A person without a team has no department drawer to point them out.
  if (!star.isUngrouped && pr.x >= 64 && pr.x <= width - 64 && pr.y >= 56 && pr.y <= height - 56) return base;
  return clampPanorama3DCamera({
    ...base,
    panX: width * 0.5 - pr.x,
    panY: height * 0.505 - pr.y,
  });
}

export function teamNodeToPanoramaDisc(td: ProjectedTeamCluster3D): PanoramaTeamDisc {
  const t = td.team;
  return {
    id: t.drillDeptId ?? t.id,
    name: t.name,
    count: t.subtreeCount,
    workingCount: t.workingCount,
    faultCount: t.faultCount,
    tier: t.tier,
    isUngrouped: t.isUngrouped,
    x: td.x,
    y: td.y,
    rx: td.r,
    ry: td.r,
    sectorStart: t.sectorStart / (Math.PI * 2),
    sectorEnd: t.sectorEnd / (Math.PI * 2),
    rank: t.rank,
    strokeOpacity: 0.6,
    fillOpacity: 0.3,
    dashed: false,
  };
}

export { PANORAMA_PALETTE };
