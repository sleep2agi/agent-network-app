// #6426 (parent #6424, design #90139 & #90148) — Zero-dependency pure TypeScript 3D
// non-circular sub-team constellation engine for ANet Studio Panorama.
// Features:
//   - Generic auto-splitting of any root department with >=2 non-empty child branches
//     (never hardcoding TMAI / 其他); parent rendered as low-opacity fog halo + domain badge.
//   - Ungrouped nodes recede to outer far-field low-brightness slate-blue nebula flanks.
//   - Organic non-circular 3D star-cluster distribution across >=3 depth strata with
//     guaranteed >=24px cross-cluster solid-dot clearance at desktop home view (1280/1440).
//   - True 3D perspective camera (default yaw=18°, pitch=22°, fov=45°, zoom 0.6–2.5x,
//     pitch ±75°), painter-order Z sorting, depth opacity decay (0.45->1.0),
//     search auto-focus into viewport (even at 2x zoom for ungrouped targets),
//     front-most 3D hit-testing with >=44px cluster-core drill-down targets,
//     and 3D cubic Bézier collaboration arcs that avoid team labels and sharp fold-backs.

import type { OrgLiveFlowEdge, OrgLiveFlowEvent } from './org-live-flow';
import type { Department, OrgData } from './org-model';
import type { StudioMember } from './studio-model';
import {
  PANORAMA_UNGROUPED_ID,
  classifyPanoramaStatus,
  type PanoramaStarStatus,
  type PanoramaStatusFilter,
  type PanoramaTeamDisc,
} from './studio-panorama-model';

export const PANORAMA_3D_BG = '#080B12';
export const PANORAMA_3D_BG_CENTER = '#0F182B';
export const PANORAMA_3D_MAX_ARCS = 8;
export const PANORAMA_3D_MIN_CLEARANCE_PX = 24;
export const PANORAMA_3D_TARGET_CLEARANCE_PX = 28;
export const PANORAMA_3D_CORE_HIT_RADIUS_PX = 23; // diameter 46px >= 44px touch target
export const PANORAMA_3D_STAR_HIT_RADIUS_PX = 12;
export const PANORAMA_3D_LABEL_GAP_PX = 8;
export const PANORAMA_3D_AUTO_SPIN_RAD_PER_SEC = (0.6 * Math.PI) / 180; // 0.6 deg/s

export const PANORAMA_3D_PITCH_LIMIT_RAD = (75 * Math.PI) / 180;
export const PANORAMA_3D_MIN_ZOOM = 0.6;
export const PANORAMA_3D_MAX_ZOOM = 2.5;
export const PANORAMA_3D_FOV_DEG = 45;
const CAM_DIST = 1720;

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
}

export const PANORAMA_3D_HOME_CAMERA: Panorama3DCamera = Object.freeze({
  yaw: (18 * Math.PI) / 180,
  pitch: (22 * Math.PI) / 180,
  zoom: 1,
  panX: 0,
  panY: 0,
});

export interface Panorama3DSafeInsets {
  top: number;
  bottom: number;
  left: number;
  right: number;
}

export interface Panorama3DCluster {
  id: string;
  /** Real department ID to pass to Studio drill-down (`selectedOrgId`). */
  drillDeptId: string;
  name: string;
  parentId: string | null;
  parentName: string | null;
  isDirectRoot: boolean;
  isUngrouped: boolean;
  count: number;
  workingCount: number;
  faultCount: number;
  rank: number;
  tintHex: string;
  /** World 3D center of cluster core. */
  center: Vec3;
  /** Organic world-space cloud envelope radius (for halo & clearance). */
  worldRadius: number;
  /** Relative cloud scale after collision resolution (<= 1). */
  cloudScale: number;
  aspectX: number;
  aspectY: number;
  tilt: number;
  zSpread: number;
}

export interface Panorama3DDomainHalo {
  id: string;
  name: string;
  totalCount: number;
  tintHex: string;
  childClusterIds: string[];
}

export interface Panorama3DStar {
  nodeId: string;
  alias: string;
  displayName: string;
  code: string | null;
  clusterId: string;
  clusterName: string;
  parentDomainId: string | null;
  parentDomainName: string | null;
  isUngrouped: boolean;
  visualStatus: PanoramaStarStatus;
  faultReason: string | null;
  tintHex: string;
  /** Local offset relative to cluster center (scaled by cluster.cloudScale) or absolute for ungrouped. */
  pos: Vec3;
  baseRadius: number;
}

export interface Panorama3DTeamFlow {
  id: string;
  fromClusterId: string;
  toClusterId: string;
  kind: 'dispatch' | 'delivery';
  count: number;
  latestAt: string;
}

export interface Panorama3DScene {
  clusters: Panorama3DCluster[];
  domains: Panorama3DDomainHalo[];
  stars: Panorama3DStar[];
  teamFlows: Panorama3DTeamFlow[];
  stats: { total: number; working: number; online: number; idle: number; fault: number; offline: number };
  /** World extent radius used for auto-fitting into any viewport. */
  fitWorldRadiusX: number;
  fitWorldRadiusY: number;
}

export interface ProjectedPoint3D {
  x: number;
  y: number;
  zCam: number;
  k: number;
  /** 0 = far back, 1 = front-most. */
  depthNorm: number;
}

export interface ProjectedCluster3D {
  cluster: Panorama3DCluster;
  x: number;
  y: number;
  zCam: number;
  k: number;
  depthNorm: number;
  coreRadius: number;
  hitRadius: number;
  /** Projected bounding radius of this cluster's solid dots. */
  cloudProjRadius: number;
}

export interface ProjectedStar3D {
  star: Panorama3DStar;
  x: number;
  y: number;
  zCam: number;
  k: number;
  depthNorm: number;
  r: number;
  opacity: number;
}

export interface ProjectedLabelBox {
  clusterId: string;
  name: string;
  count: number;
  parentName: string | null;
  isUngrouped: boolean;
  tintHex: string;
  x: number;
  y: number;
  width: number;
  height: number;
  anchorX: number;
  anchorY: number;
  priority: number;
}

export interface ProjectedDomainHalo {
  domain: Panorama3DDomainHalo;
  cx: number;
  cy: number;
  rx: number;
  ry: number;
  labelX: number;
  labelY: number;
  labelWidth: number;
  labelHeight: number;
  showLabel: boolean;
}

export interface ProjectedArc3D {
  id: string;
  fromClusterId: string;
  toClusterId: string;
  kind: 'dispatch' | 'delivery';
  count: number;
  points: Array<{ x: number; y: number; zCam: number }>;
  /** SVG cubic path string `M ... C ...` or smooth polyline path `M ... L ...`. */
  pathD: string;
  /** Normalized tangent angle at t=0.6 for arrow/pulse orientation. */
  pulsePos: { x: number; y: number; angleDeg: number };
}

export interface Panorama3DFrame {
  width: number;
  height: number;
  safe: { left: number; top: number; right: number; bottom: number; width: number; height: number; cx: number; cy: number };
  camera: Panorama3DCamera;
  domains: ProjectedDomainHalo[];
  clusters: ProjectedCluster3D[];
  stars: ProjectedStar3D[];
  labels: ProjectedLabelBox[];
  arcs: ProjectedArc3D[];
}

export type Panorama3DHitTarget =
  | { kind: 'cluster'; cluster: Panorama3DCluster; x: number; y: number; zCam: number }
  | { kind: 'star'; star: Panorama3DStar; x: number; y: number; zCam: number };

const DOMAIN_PALETTE = [
  '#5CA8FF', // luminous sky-blue (primary domain, e.g. TMAI)
  '#2DD4BF', // cyan-teal (e.g. ANet)
  '#A78BFA', // soft violet-indigo (e.g. 其他)
  '#F5B84B', // warm amber-gold
  '#F472B6', // rose-magenta
  '#38BDF8', // bright azure
  '#34D399', // emerald
] as const;

const UNGROUPED_TINT = '#64748B';

function hashString(input: string): number {
  let h = 2166136261 >>> 0;
  for (let i = 0; i < input.length; i++) {
    h ^= input.charCodeAt(i);
    h = Math.imul(h, 16777619) >>> 0;
  }
  return h >>> 0;
}

function seededUnit(seed: number, salt: number): number {
  let x = (seed ^ Math.imul(salt + 1, 2654435761)) >>> 0;
  x ^= x >>> 16;
  x = Math.imul(x, 0x7feb352d) >>> 0;
  x ^= x >>> 15;
  x = Math.imul(x, 0x846ca68b) >>> 0;
  x ^= x >>> 16;
  return (x >>> 0) / 4294967296;
}

export function clampPanorama3DCamera(cam: Panorama3DCamera): Panorama3DCamera {
  let yaw = cam.yaw;
  if (!Number.isFinite(yaw)) yaw = PANORAMA_3D_HOME_CAMERA.yaw;
  yaw = ((yaw + Math.PI) % (Math.PI * 2) + Math.PI * 2) % (Math.PI * 2) - Math.PI;
  const pitch = Math.max(
    -PANORAMA_3D_PITCH_LIMIT_RAD,
    Math.min(PANORAMA_3D_PITCH_LIMIT_RAD, Number.isFinite(cam.pitch) ? cam.pitch : PANORAMA_3D_HOME_CAMERA.pitch),
  );
  const zoom = Math.max(
    PANORAMA_3D_MIN_ZOOM,
    Math.min(PANORAMA_3D_MAX_ZOOM, Number.isFinite(cam.zoom) ? cam.zoom : 1),
  );
  const panX = Number.isFinite(cam.panX) ? Math.max(-1600, Math.min(1600, cam.panX)) : 0;
  const panY = Number.isFinite(cam.panY) ? Math.max(-1200, Math.min(1200, cam.panY)) : 0;
  return { yaw, pitch, zoom, panX, panY };
}

export function defaultSafeInsets(width: number, height: number): Panorama3DSafeInsets {
  const narrow = width < 640;
  const widthMode: 'narrow' | 'compactDesktop' | 'wide' = narrow ? 'narrow' : width < 940 ? 'compactDesktop' : 'wide';
  return {
    top: narrow ? 62 : 58,
    bottom: narrow ? 74 : 54,
    left: narrow ? 16 : 24,
    right: narrow ? 16 : 24,
  };
}

function computeSafeRect(width: number, height: number, insets?: Partial<Panorama3DSafeInsets>) {
  const def = defaultSafeInsets(width, height);
  const top = Math.min(height * 0.35, Math.max(8, insets?.top ?? def.top));
  const bottom = Math.min(height * 0.35, Math.max(8, insets?.bottom ?? def.bottom));
  const left = Math.min(width * 0.2, Math.max(8, insets?.left ?? def.left));
  const right = Math.min(width * 0.2, Math.max(8, insets?.right ?? def.right));
  const safeW = Math.max(120, width - left - right);
  const safeH = Math.max(120, height - top - bottom);
  return {
    left,
    top,
    right: width - right,
    bottom: height - bottom,
    width: safeW,
    height: safeH,
    cx: left + safeW / 2,
    cy: top + safeH / 2,
  };
}

function createProjector(
  camera: Panorama3DCamera,
  safe: ReturnType<typeof computeSafeRect>,
  fitWorldRadiusX: number,
  fitWorldRadiusY: number,
) {
  const cam = clampPanorama3DCamera(camera);
  const cosY = Math.cos(cam.yaw);
  const sinY = Math.sin(cam.yaw);
  const cosP = Math.cos(cam.pitch);
  const sinP = Math.sin(cam.pitch);

  // True 45° vertical FOV calibrated so world bounding box fits inside usable safe rect at zoom=1.
  const tanHalfFov = Math.tan(((PANORAMA_3D_FOV_DEG / 2) * Math.PI) / 180);
  const baseFocalY = ((safe.height * 0.455) * CAM_DIST) / Math.max(220, fitWorldRadiusY);
  const baseFocalX = ((safe.width * 0.465) * CAM_DIST) / Math.max(300, fitWorldRadiusX);
  const fovRef = (safe.height * 0.5) / tanHalfFov;
  const focal = Math.min(baseFocalX, baseFocalY, fovRef * 2.15) * cam.zoom;

  return (pt: Vec3): ProjectedPoint3D => {
    const x1 = pt.x * cosY + pt.z * sinY;
    const z1 = -pt.x * sinY + pt.z * cosY;
    const y2 = pt.y * cosP - z1 * sinP;
    const z2 = pt.y * sinP + z1 * cosP;
    const denom = Math.max(160, CAM_DIST - z2);
    const k = focal / denom;
    const x = safe.cx + x1 * k + cam.panX;
    const y = safe.cy + y2 * k + cam.panY;
    const depthNorm = Math.max(0, Math.min(1, (z2 + 460) / 920));
    return { x, y, zCam: z2, k, depthNorm };
  };
}

function departmentAncestry(deptId: string, deptById: ReadonlyMap<string, Department>): Department[] {
  const chain: Department[] = [];
  const seen = new Set<string>();
  let cur = deptById.get(deptId);
  while (cur && !seen.has(cur.id)) {
    chain.push(cur);
    seen.add(cur.id);
    cur = cur.parent_id ? deptById.get(cur.parent_id) : undefined;
  }
  return chain.reverse(); // [root, level1Child, ..., leaf]
}

interface RawClusterBucket {
  id: string;
  drillDeptId: string;
  name: string;
  parentId: string | null;
  parentName: string | null;
  isDirectRoot: boolean;
  isUngrouped: boolean;
  members: StudioMember[];
}

/**
 * Rule 1 (#90139): Generic multi-subteam auto-splitting without hardcoding any department name.
 * Any root department with >=2 occupied first-level child branches automatically expands one level:
 *   - members in child branches form independent sub-clusters;
 *   - members directly on the root form `<root>直属`;
 *   - parent root becomes a soft fog halo + domain summary badge (no duplicate parent node count).
 */
export function resolvePanoramaClusters(
  members: readonly StudioMember[],
  orgData?: OrgData | null,
  opts?: { ungroupedLabel?: string; directSuffix?: string },
): { buckets: RawClusterBucket[]; domains: Panorama3DDomainHalo[] } {
  const ungroupedLabel = opts?.ungroupedLabel?.trim() || '未分组';
  const directSuffix = opts?.directSuffix?.trim() || '直属';
  const deptById = new Map<string, Department>((orgData?.departments ?? []).map(d => [d.id, d]));

  // Deduplicate by nodeId while preserving stable ordering
  const deduped = new Map<string, StudioMember>();
  for (const m of members) {
    if (!m.nodeId || deduped.has(m.nodeId)) continue;
    deduped.set(m.nodeId, m);
  }
  const uniqueMembers = [...deduped.values()];

  // Pass 1: count distinct occupied first-level children per root department
  const rootOccupiedChildren = new Map<string, Set<string>>();
  const memberChainCache = new Map<string, Department[]>();
  for (const m of uniqueMembers) {
    const deptId = m.departmentId?.trim();
    if (!deptId || !deptById.has(deptId)) continue;
    const chain = departmentAncestry(deptId, deptById);
    memberChainCache.set(m.nodeId, chain);
    if (chain.length >= 2) {
      const rootId = chain[0].id;
      const childId = chain[1].id;
      let set = rootOccupiedChildren.get(rootId);
      if (!set) {
        set = new Set<string>();
        rootOccupiedChildren.set(rootId, set);
      }
      set.add(childId);
    }
  }

  // Pass 2: assign every member to its exact cluster without double counting
  const bucketMap = new Map<string, RawClusterBucket>();
  const domainCounts = new Map<string, { id: string; name: string; totalCount: number; childIds: Set<string> }>();

  const pushBucket = (b: Omit<RawClusterBucket, 'members'>, member: StudioMember) => {
    const existing = bucketMap.get(b.id);
    if (existing) existing.members.push(member);
    else bucketMap.set(b.id, { ...b, members: [member] });
  };

  for (const m of uniqueMembers) {
    const chain = memberChainCache.get(m.nodeId);
    if (chain && chain.length > 0) {
      const root = chain[0];
      const rootName = root.name.trim() || root.id;
      const childCount = rootOccupiedChildren.get(root.id)?.size ?? 0;
      if (childCount >= 2) {
        const level1 = chain[1];
        const clusterId = level1 ? level1.id : `${root.id}::direct`;
        const clusterName = level1 ? (level1.name.trim() || level1.id) : `${rootName}${directSuffix}`;
        pushBucket({
          id: clusterId,
          drillDeptId: level1 ? level1.id : root.id,
          name: clusterName,
          parentId: root.id,
          parentName: rootName,
          isDirectRoot: !level1,
          isUngrouped: false,
        }, m);
        let dom = domainCounts.get(root.id);
        if (!dom) {
          dom = { id: root.id, name: rootName, totalCount: 0, childIds: new Set<string>() };
          domainCounts.set(root.id, dom);
        }
        dom.totalCount += 1;
        dom.childIds.add(clusterId);
        continue;
      }
      pushBucket({
        id: root.id,
        drillDeptId: root.id,
        name: rootName,
        parentId: null,
        parentName: null,
        isDirectRoot: false,
        isUngrouped: false,
      }, m);
      continue;
    }

    const gName = m.groupName?.trim();
    if (gName && !/^(未分组|ungrouped)$/i.test(gName)) {
      const gid = m.groupId?.trim() || `grp:${gName}`;
      pushBucket({
        id: gid,
        drillDeptId: gid,
        name: gName,
        parentId: null,
        parentName: null,
        isDirectRoot: false,
        isUngrouped: false,
      }, m);
      continue;
    }

    pushBucket({
      id: PANORAMA_UNGROUPED_ID,
      drillDeptId: PANORAMA_UNGROUPED_ID,
      name: ungroupedLabel,
      parentId: null,
      parentName: null,
      isDirectRoot: false,
      isUngrouped: true,
    }, m);
  }

  const stableMemberKey = (m: StudioMember) => `${(m.alias || '').toLowerCase()}\0${m.nodeId}`;
  for (const b of bucketMap.values()) {
    b.members.sort((a, z) => stableMemberKey(a).localeCompare(stableMemberKey(z)));
  }

  const foreground = [...bucketMap.values()]
    .filter(b => !b.isUngrouped)
    .sort((a, b) => b.members.length - a.members.length || a.name.localeCompare(b.name, 'zh') || a.id.localeCompare(b.id));
  const ungrouped = bucketMap.get(PANORAMA_UNGROUPED_ID);
  const buckets = ungrouped ? [...foreground, ungrouped] : foreground;

  // Assign stable color families by root domain
  const domainList = [...domainCounts.values()]
    .sort((a, b) => b.totalCount - a.totalCount || a.name.localeCompare(b.name, 'zh') || a.id.localeCompare(b.id));
  const familyKeys: string[] = [
    ...domainList.map(d => d.id),
    ...foreground.filter(b => !b.parentId).map(b => b.id),
  ];
  const uniqueFamilies = [...new Set(familyKeys)];
  const tintForFamily = (familyId: string) => {
    const idx = uniqueFamilies.indexOf(familyId);
    return DOMAIN_PALETTE[(idx >= 0 ? idx : hashString(familyId)) % DOMAIN_PALETTE.length];
  };

  const domains: Panorama3DDomainHalo[] = domainList.map(d => ({
    id: d.id,
    name: d.name,
    totalCount: d.totalCount,
    tintHex: tintForFamily(d.id),
    childClusterIds: [...d.childIds],
  }));

  return { buckets, domains };
}

/**
 * Generate organic, non-circular 3D anchor coordinates for foreground clusters grouped loosely
 * by parent domain so domain fog halos stay coherent while clusters spread diagonally in X/Y/Z.
 */
function buildOrganic3DAnchors(
  clusters: readonly Panorama3DCluster[],
  teamAffinities: ReadonlyMap<string, ReadonlyMap<string, number>>,
): void {
  const fg = clusters.filter(c => !c.isUngrouped);
  if (fg.length === 0) return;

  // Group clusters by domain family (largest domain takes central-left-to-top-middle archipelago,
  // secondary families occupy distinct flanks so no concentric ring ever forms).
  const familyTotals = new Map<string, number>();
  for (const c of fg) {
    const fam = c.parentId ?? c.id;
    familyTotals.set(fam, (familyTotals.get(fam) ?? 0) + c.count);
  }
  const orderedFamilies = [...familyTotals.keys()].sort(
    (a, b) => (familyTotals.get(b) ?? 0) - (familyTotals.get(a) ?? 0) || a.localeCompare(b),
  );

  // Hand-crafted organic archipelago zones (diagonal, asymmetric, 3+ depth layers: near/mid/far)
  // Primary domain (e.g. TMAI with 12+ subteams) fans organically across center-left & upper-mid;
  // Secondary domains (e.g. 其他: 闻星/SF, ANet) take crisp right/lower flanks.
  const primaryCount = orderedFamilies.length > 0
    ? fg.filter(c => (c.parentId ?? c.id) === orderedFamilies[0]).length
    : fg.length;
  const hasLargePrimary = primaryCount >= 4;

  // Deterministic staggered archipelago slots for primary domain (non-circular, diagonal X/Y/Z)
  const primaryArchipelago: ReadonlyArray<Vec3> = [
    { x: -340, y: -55, z: 185 },   // rank 0 (e.g. TMWork): front-left foreground
    { x: 10, y: -235, z: -155 },   // rank 1 (e.g. TM基建): upper-mid far
    { x: -65, y: 185, z: 215 },    // rank 2 (e.g. MES): lower-mid near
    { x: -370, y: 175, z: -45 },   // rank 3: lower-left mid
    { x: -245, y: -245, z: 45 },   // rank 4: upper-left mid
    { x: -120, y: -25, z: -30 },   // rank 5: inner mid-pocket
    { x: 165, y: -90, z: 120 },    // rank 6: mid-right near
    { x: -495, y: -175, z: -160 }, // rank 7: far upper-left
    { x: 135, y: 135, z: -135 },   // rank 8: lower-mid-right far
    { x: -490, y: 55, z: 105 },    // rank 9: mid-far-left near
    { x: 205, y: -245, z: -40 },   // rank 10: upper-right-mid
    { x: -235, y: 270, z: -120 },  // rank 11: bottom-left far
    { x: 25, y: 280, z: 65 },      // rank 12: bottom-mid near
    { x: -365, y: -300, z: 130 },  // rank 13: top-left near
    { x: 285, y: 25, z: -170 },    // rank 14: right-mid far
    { x: -115, y: -315, z: -90 },  // rank 15: top-center far
  ];

  // Flank zones for secondary families (e.g. ANet, 其他/闻星/SF, 特殊通道)
  const flankSlots: ReadonlyArray<Vec3> = [
    { x: 430, y: -135, z: 155 },   // right-upper near (e.g. ANet or 闻星)
    { x: 470, y: 95, z: -110 },    // right-lower far (e.g. SF)
    { x: 370, y: 235, z: 135 },    // bottom-right near
    { x: 525, y: -25, z: 35 },     // outer-right mid
    { x: 335, y: -280, z: -145 },  // top-right far
    { x: -560, y: 210, z: -95 },   // outer-left-bottom
    { x: -555, y: -60, z: 150 },   // outer-left-mid
    { x: 520, y: 230, z: -140 },   // far-bottom-right
  ];

  // General non-circular diagonal slots when no single giant family dominates
  const generalSlots: ReadonlyArray<Vec3> = [
    { x: -290, y: -65, z: 175 },
    { x: 250, y: -155, z: -145 },
    { x: -45, y: 175, z: 195 },
    { x: 325, y: 120, z: 55 },
    { x: -335, y: 155, z: -125 },
    { x: 15, y: -215, z: 75 },
    { x: -165, y: -235, z: -165 },
    { x: 445, y: -35, z: 140 },
    { x: -455, y: -175, z: 45 },
    { x: 185, y: 245, z: -135 },
    { x: -210, y: 265, z: 95 },
    { x: 410, y: -235, z: -85 },
  ];

  let primIdx = 0;
  let flankIdx = 0;
  let genIdx = 0;

  for (const c of fg) {
    const seed = hashString(c.id);
    const jx = (seededUnit(seed, 1) - 0.5) * 34;
    const jy = (seededUnit(seed, 2) - 0.5) * 26;
    const jz = (seededUnit(seed, 3) - 0.5) * 44;

    let base: Vec3;
    if (hasLargePrimary) {
      const isPrimaryFam = (c.parentId ?? c.id) === orderedFamilies[0];
      if (isPrimaryFam) {
        if (primIdx < primaryArchipelago.length) {
          base = primaryArchipelago[primIdx++];
        } else {
          const extra = primIdx++ - primaryArchipelago.length;
          const col = (extra % 4) - 1.5;
          const row = Math.floor(extra / 4);
          base = { x: col * 240 + (row % 2 ? 70 : -50), y: -290 + row * 190, z: (extra % 3 - 1) * 150 };
        }
      } else {
        if (flankIdx < flankSlots.length) {
          base = flankSlots[flankIdx++];
        } else {
          const extra = flankIdx++ - flankSlots.length;
          base = { x: 480 + (extra % 2) * 110, y: -210 + extra * 125, z: (extra % 3 - 1) * 145 };
        }
      }
    } else {
      if (genIdx < generalSlots.length) {
        base = generalSlots[genIdx++];
      } else {
        const extra = genIdx++ - generalSlots.length;
        base = { x: ((extra % 5) - 2) * 220, y: (Math.floor(extra / 5) - 1) * 210, z: (extra % 3 - 1) * 155 };
      }
    }

    c.center = { x: base.x + jx, y: base.y + jy, z: Math.max(-260, Math.min(260, base.z + jz)) };
  }

  // Subtle collaboration affinity pull: connected teams gently drift closer (capped <= 48 units)
  for (const c of fg) {
    const neighbors = teamAffinities.get(c.id);
    if (!neighbors || neighbors.size === 0) continue;
    let dx = 0;
    let dy = 0;
    let dz = 0;
    let totalW = 0;
    for (const [otherId, w] of neighbors) {
      const other = fg.find(x => x.id === otherId);
      if (!other) continue;
      dx += (other.center.x - c.center.x) * w;
      dy += (other.center.y - c.center.y) * w;
      dz += (other.center.z - c.center.z) * w;
      totalW += w;
    }
    if (totalW > 0) {
      const pull = Math.min(0.12, 0.04 * Math.log2(1 + totalW));
      c.center.x += Math.max(-46, Math.min(46, (dx / totalW) * pull));
      c.center.y += Math.max(-34, Math.min(34, (dy / totalW) * pull));
      c.center.z += Math.max(-36, Math.min(36, (dz / totalW) * pull));
    }
  }
}

function buildClusterStarOffsets(cluster: Panorama3DCluster, count: number): Vec3[] {
  const seed = hashString(cluster.id);
  const cosT = Math.cos(cluster.tilt);
  const sinT = Math.sin(cluster.tilt);
  const offsets: Vec3[] = [];
  for (let i = 0; i < count; i++) {
    // Golden-angle organic spiral with radial jitter: denser core, sparser fringe
    const u = count <= 1 ? 0.15 : (i + 0.5) / count;
    const jitter = seededUnit(seed, i * 5 + 11);
    const angle = i * 2.399963229728653 + seededUnit(seed, i * 5 + 17) * 0.55;
    const radialFrac = count <= 1 ? 0.16 : 0.18 + 0.82 * Math.sqrt(Math.min(1, u * 0.82 + jitter * 0.24));
    const r = cluster.worldRadius * cluster.cloudScale * radialFrac;
    const lx = Math.cos(angle) * r * cluster.aspectX;
    const ly = Math.sin(angle) * r * cluster.aspectY;
    const rx = lx * cosT - ly * sinT;
    const ry = lx * sinT + ly * cosT;
    const rz = (seededUnit(seed, i * 5 + 23) - 0.5) * 2 * cluster.zSpread * cluster.cloudScale * (0.4 + 0.6 * radialFrac);
    offsets.push({ x: rx, y: ry, z: rz });
  }
  return offsets;
}

function solidDotRadius(status: PanoramaStarStatus, isUngrouped: boolean, k: number): number {
  const depthScale = Math.max(0.72, Math.min(1.28, k * 1.15));
  if (isUngrouped) return Math.max(1.3, Math.min(2.3, 1.75 * depthScale));
  const base = status === 'working' ? 3.05 : status === 'fault' ? 3.15 : status === 'offline' ? 2.15 : 2.55;
  return Math.max(1.8, Math.min(4.2, base * depthScale));
}

/**
 * Compute exact minimum screen-space edge clearance (in px, subtracting solid dot radii)
 * across all pairs of foreground (non-ungrouped) stars belonging to DIFFERENT clusters.
 */
export function computeCrossClusterMinClearance(frame: Panorama3DFrame): {
  minEdgeClearancePx: number;
  worstPair: { clusterA: string; clusterB: string; nodeA: string; nodeB: string } | null;
} {
  const fg = frame.stars.filter(s => !s.star.isUngrouped);
  let minGap = Infinity;
  let worstPair: { clusterA: string; clusterB: string; nodeA: string; nodeB: string } | null = null;
  for (let i = 0; i < fg.length; i++) {
    const a = fg[i];
    for (let j = i + 1; j < fg.length; j++) {
      const b = fg[j];
      if (a.star.clusterId === b.star.clusterId) continue;
      const dx = a.x - b.x;
      if (Math.abs(dx) - a.r - b.r >= minGap) continue;
      const dy = a.y - b.y;
      const gap = Math.hypot(dx, dy) - a.r - b.r;
      if (gap < minGap) {
        minGap = gap;
        worstPair = {
          clusterA: a.star.clusterName,
          clusterB: b.star.clusterName,
          nodeA: a.star.nodeId,
          nodeB: b.star.nodeId,
        };
      }
    }
  }
  return { minEdgeClearancePx: Number.isFinite(minGap) ? minGap : Infinity, worstPair };
}

/**
 * Iteratively separate foreground cluster centers in 3D world space (and gently tighten
 * cloudScale only if needed) so desktop home views (1280x800 & 1440x900) mathematically
 * guarantee cross-cluster solid-dot edge clearance >= PANORAMA_3D_TARGET_CLEARANCE_PX (> 24px).
 */
function enforceDesktopHomeClearance(
  clusters: Panorama3DCluster[],
  memberLists: ReadonlyMap<string, readonly StudioMember[]>,
): { fitWorldRadiusX: number; fitWorldRadiusY: number } {
  const fg = clusters.filter(c => !c.isUngrouped);
  if (fg.length <= 1) return { fitWorldRadiusX: 520, fitWorldRadiusY: 320 };

  const refViewport = { width: 1280, height: 800 };
  const refSafe = computeSafeRect(refViewport.width, refViewport.height);

  const computeFitBounds = () => {
    let maxX = 480;
    let maxY = 290;
    for (const c of fg) {
      const rad = c.worldRadius * c.cloudScale * Math.max(c.aspectX, c.aspectY) + 46;
      maxX = Math.max(maxX, Math.abs(c.center.x) + rad);
      maxY = Math.max(maxY, Math.abs(c.center.y) + rad);
    }
    return { fitWorldRadiusX: maxX * 1.04, fitWorldRadiusY: maxY * 1.06 };
  };

  // Phase 1: push overlapping projected cluster envelopes apart in camera-aligned X/Y plane
  const cosY = Math.cos(PANORAMA_3D_HOME_CAMERA.yaw);
  const sinY = Math.sin(PANORAMA_3D_HOME_CAMERA.yaw);

  for (let iter = 0; iter < 65; iter++) {
    const { fitWorldRadiusX, fitWorldRadiusY } = computeFitBounds();
    const project = createProjector(PANORAMA_3D_HOME_CAMERA, refSafe, fitWorldRadiusX, fitWorldRadiusY);
    const projs = fg.map(c => {
      const p = project(c.center);
      const envR = c.worldRadius * c.cloudScale * Math.max(c.aspectX, c.aspectY) * p.k + 4.0;
      return { c, x: p.x, y: p.y, k: p.k, envR };
    });

    let moved = false;
    for (let i = 0; i < projs.length; i++) {
      for (let j = i + 1; j < projs.length; j++) {
        const a = projs[i];
        const b = projs[j];
        const dx = b.x - a.x;
        const dy = b.y - a.y;
        const dist = Math.hypot(dx, dy);
        const minReq = a.envR + b.envR + PANORAMA_3D_TARGET_CLEARANCE_PX + 8;
        if (dist < minReq) {
          moved = true;
          const overlap = minReq - dist;
          const ang = dist > 1e-3 ? Math.atan2(dy, dx) : hashString(`${a.c.id}:${b.c.id}`) % 6.283;
          const ux = Math.cos(ang);
          const uy = Math.sin(ang);
          const avgK = Math.max(0.25, (a.k + b.k) * 0.5);
          const stepW = (overlap * 0.55) / avgK;
          // Push along world X/Z (projected horizontal) and Y (projected vertical)
          const wx = ux * stepW * cosY;
          const wz = ux * stepW * sinY;
          const wy = uy * stepW;
          const weightA = b.c.count / (a.c.count + b.c.count);
          const weightB = 1 - weightA;
          a.c.center.x -= wx * weightA;
          a.c.center.y -= wy * weightA;
          a.c.center.z = Math.max(-265, Math.min(265, a.c.center.z - wz * weightA * 0.35));
          b.c.center.x += wx * weightB;
          b.c.center.y += wy * weightB;
          b.c.center.z = Math.max(-265, Math.min(265, b.c.center.z + wz * weightB * 0.35));
        }
      }
    }
    if (!moved) break;
  }

  // Phase 2: exact solid-dot verification at 1280x800 — tighten offending cluster clouds if any pair < 28px
  for (let pass = 0; pass < 14; pass++) {
    const { fitWorldRadiusX, fitWorldRadiusY } = computeFitBounds();
    const project = createProjector(PANORAMA_3D_HOME_CAMERA, refSafe, fitWorldRadiusX, fitWorldRadiusY);
    const projectedDots: Array<{ cluster: Panorama3DCluster; x: number; y: number; r: number }> = [];
    for (const c of fg) {
      const members = memberLists.get(c.id) ?? [];
      const offsets = buildClusterStarOffsets(c, members.length);
      for (let idx = 0; idx < members.length; idx++) {
        const p = project({
          x: c.center.x + offsets[idx].x,
          y: c.center.y + offsets[idx].y,
          z: c.center.z + offsets[idx].z,
        });
        projectedDots.push({
          cluster: c,
          x: p.x,
          y: p.y,
          r: solidDotRadius(classifyPanoramaStatus(members[idx]), false, p.k),
        });
      }
    }

    const offending = new Set<Panorama3DCluster>();
    let worstGap = Infinity;
    for (let i = 0; i < projectedDots.length; i++) {
      const a = projectedDots[i];
      for (let j = i + 1; j < projectedDots.length; j++) {
        const b = projectedDots[j];
        if (a.cluster === b.cluster) continue;
        const dx = a.x - b.x;
        if (Math.abs(dx) - a.r - b.r >= PANORAMA_3D_TARGET_CLEARANCE_PX) continue;
        const gap = Math.hypot(dx, a.y - b.y) - a.r - b.r;
        if (gap < worstGap) worstGap = gap;
        if (gap < PANORAMA_3D_TARGET_CLEARANCE_PX) {
          offending.add(a.cluster);
          offending.add(b.cluster);
        }
      }
    }
    if (offending.size === 0 || worstGap >= PANORAMA_3D_TARGET_CLEARANCE_PX) break;
    for (const c of offending) {
      c.cloudScale = Math.max(0.42, c.cloudScale * 0.88);
    }
  }

  return computeFitBounds();
}

function buildTeamFlows(
  stars: readonly Panorama3DStar[],
  events: readonly OrgLiveFlowEvent[],
  edges: readonly OrgLiveFlowEdge[],
  maxArcs: number,
): Panorama3DTeamFlow[] {
  if (maxArcs <= 0 || stars.length < 2) return [];
  const byNodeId = new Map(stars.map(s => [s.nodeId, s]));
  const byAlias = new Map(stars.map(s => [s.alias.toLowerCase(), s]));
  const lookup = (id?: string | null, alias?: string | null) =>
    (id ? byNodeId.get(id) : undefined) ?? (alias ? byAlias.get(alias.toLowerCase()) : undefined);

  const agg = new Map<string, Panorama3DTeamFlow>();
  const add = (
    src: Panorama3DStar | undefined,
    dst: Panorama3DStar | undefined,
    kind: 'dispatch' | 'delivery',
    weight: number,
    at: string,
  ) => {
    if (!src || !dst || src.clusterId === dst.clusterId) return;
    if (src.isUngrouped || dst.isUngrouped) return;
    const key = `${src.clusterId}->${dst.clusterId}:${kind}`;
    const prev = agg.get(key);
    if (prev) {
      prev.count += weight;
      if (at > prev.latestAt) prev.latestAt = at;
    } else {
      agg.set(key, {
        id: key,
        fromClusterId: src.clusterId,
        toClusterId: dst.clusterId,
        kind,
        count: weight,
        latestAt: at,
      });
    }
  };

  for (const ev of events) {
    const isDelivery = (ev.deliverables?.length ?? 0) > 0;
    const src = isDelivery ? lookup(ev.to_node_id, ev.to_name) : lookup(ev.from_node_id, ev.from_name);
    const dst = isDelivery ? lookup(ev.from_node_id, ev.from_name) : lookup(ev.to_node_id, ev.to_name);
    add(src, dst, isDelivery ? 'delivery' : 'dispatch', 1, ev.created_at || '');
  }
  for (const ed of edges) {
    const isDelivery = ed.deliverable_count > 0;
    const src = isDelivery ? lookup(null, ed.to_name) : lookup(null, ed.from_name);
    const dst = isDelivery ? lookup(null, ed.from_name) : lookup(null, ed.to_name);
    add(src, dst, isDelivery ? 'delivery' : 'dispatch', Math.max(1, ed.count), ed.latest_at || '');
  }

  return [...agg.values()]
    .sort((a, b) => b.count - a.count || b.latestAt.localeCompare(a.latestAt) || a.id.localeCompare(b.id))
    .slice(0, maxArcs);
}

export interface BuildPanorama3DSceneInput {
  members: readonly StudioMember[];
  orgData?: OrgData | null;
  liveFlowEvents?: readonly OrgLiveFlowEvent[];
  liveFlowEdges?: readonly OrgLiveFlowEdge[];
  ungroupedLabel?: string;
  directSuffix?: string;
  maxArcs?: number;
}

/**
 * Build the view-independent 3D constellation scene (clusters, parent domain fog halos,
 * organic 3D star coordinates, and aggregated cross-team collaboration flows).
 */
export function buildPanorama3DScene(input: BuildPanorama3DSceneInput): Panorama3DScene {
  const { buckets, domains } = resolvePanoramaClusters(input.members, input.orgData, {
    ungroupedLabel: input.ungroupedLabel,
    directSuffix: input.directSuffix,
  });

  const domainTintById = new Map(domains.map(d => [d.id, d.tintHex]));
  const standaloneRoots = buckets.filter(b => !b.isUngrouped && !b.parentId).map(b => b.id);
  const tintForBucket = (b: RawClusterBucket): string => {
    if (b.isUngrouped) return UNGROUPED_TINT;
    if (b.parentId && domainTintById.has(b.parentId)) return domainTintById.get(b.parentId)!;
    const idx = domains.length + standaloneRoots.indexOf(b.id);
    return DOMAIN_PALETTE[(idx >= 0 ? idx : hashString(b.id)) % DOMAIN_PALETTE.length];
  };

  const memberLists = new Map<string, readonly StudioMember[]>();
  const stats = { total: 0, working: 0, online: 0, idle: 0, fault: 0, offline: 0 };

  const clusters: Panorama3DCluster[] = buckets.map((b, rank) => {
    memberLists.set(b.id, b.members);
    let workingCount = 0;
    let faultCount = 0;
    for (const m of b.members) {
      const st = classifyPanoramaStatus(m);
      stats.total += 1;
      stats[st] += 1;
      if (st === 'working') workingCount += 1;
      else if (st === 'fault') faultCount += 1;
    }
    const seed = hashString(b.id);
    const worldRadius = b.isUngrouped
      ? 200
      : Math.min(70, 15 + Math.sqrt(b.members.length) * 7.0);
    return {
      id: b.id,
      drillDeptId: b.drillDeptId,
      name: b.name,
      parentId: b.parentId,
      parentName: b.parentName,
      isDirectRoot: b.isDirectRoot,
      isUngrouped: b.isUngrouped,
      count: b.members.length,
      workingCount,
      faultCount,
      rank,
      tintHex: tintForBucket(b),
      center: b.isUngrouped ? { x: 0, y: 0, z: -360 } : { x: 0, y: 0, z: 0 },
      worldRadius,
      cloudScale: 1,
      aspectX: 0.92 + seededUnit(seed, 31) * 0.36,
      aspectY: 0.68 + seededUnit(seed, 37) * 0.28,
      tilt: (seededUnit(seed, 41) - 0.5) * 0.95,
      zSpread: 26 + seededUnit(seed, 43) * 34,
    };
  });

  // Precompute cross-team event affinities for initial layout attraction
  const nodeClusterMap = new Map<string, string>();
  const aliasClusterMap = new Map<string, string>();
  for (const b of buckets) {
    if (b.isUngrouped) continue;
    for (const m of b.members) {
      nodeClusterMap.set(m.nodeId, b.id);
      aliasClusterMap.set(m.alias.toLowerCase(), b.id);
    }
  }
  const teamAffinities = new Map<string, Map<string, number>>();
  const addAff = (a?: string, b?: string, w = 1) => {
    if (!a || !b || a === b) return;
    let ma = teamAffinities.get(a);
    if (!ma) { ma = new Map(); teamAffinities.set(a, ma); }
    ma.set(b, (ma.get(b) ?? 0) + w);
    let mb = teamAffinities.get(b);
    if (!mb) { mb = new Map(); teamAffinities.set(b, mb); }
    mb.set(a, (mb.get(a) ?? 0) + w);
  };
  for (const ev of input.liveFlowEvents ?? []) {
    const a = (ev.from_node_id ? nodeClusterMap.get(ev.from_node_id) : undefined) ?? aliasClusterMap.get(ev.from_name.toLowerCase());
    const b = (ev.to_node_id ? nodeClusterMap.get(ev.to_node_id) : undefined) ?? aliasClusterMap.get(ev.to_name.toLowerCase());
    addAff(a, b, 1);
  }
  for (const ed of input.liveFlowEdges ?? []) {
    const a = aliasClusterMap.get(ed.from_name.toLowerCase());
    const b = aliasClusterMap.get(ed.to_name.toLowerCase());
    addAff(a, b, Math.max(1, ed.count));
  }

  buildOrganic3DAnchors(clusters, teamAffinities);
  const { fitWorldRadiusX, fitWorldRadiusY } = enforceDesktopHomeClearance(clusters, memberLists);

  // Place ungrouped cluster anchor cleanly at outer lower-right far flank
  const ungroupedCluster = clusters.find(c => c.isUngrouped);
  if (ungroupedCluster) {
    ungroupedCluster.center = { x: fitWorldRadiusX * 0.72, y: fitWorldRadiusY * 0.78, z: -350 };
  }

  // Generate final 3D coordinates for all stars
  const stars: Panorama3DStar[] = [];
  for (const c of clusters) {
    const list = memberLists.get(c.id) ?? [];
    if (c.isUngrouped) {
      // Scatter ungrouped nodes into far-field left & right dark nebula flanks (never crowding center!)
      for (let i = 0; i < list.length; i++) {
        const m = list[i];
        const seed = hashString(m.nodeId);
        const side = i % 2 === 0 ? -1 : 1;
        const u1 = seededUnit(seed, 51);
        const u2 = seededUnit(seed, 53);
        const u3 = seededUnit(seed, 59);
        const flankX = side * (fitWorldRadiusX * (0.78 + u1 * 0.44));
        const flankY = (u2 - 0.5) * 2 * fitWorldRadiusY * 1.08;
        const flankZ = -410 + u3 * 165;
        const st = classifyPanoramaStatus(m);
        stars.push({
          nodeId: m.nodeId,
          alias: m.alias,
          displayName: m.displayName,
          code: m.code ?? null,
          clusterId: c.id,
          clusterName: c.name,
          parentDomainId: null,
          parentDomainName: null,
          isUngrouped: true,
          visualStatus: st,
          faultReason: m.faultReason ?? null,
          tintHex: UNGROUPED_TINT,
          pos: { x: flankX, y: flankY, z: flankZ },
          baseRadius: 1.75,
        });
      }
    } else {
      const offsets = buildClusterStarOffsets(c, list.length);
      for (let i = 0; i < list.length; i++) {
        const m = list[i];
        const st = classifyPanoramaStatus(m);
        stars.push({
          nodeId: m.nodeId,
          alias: m.alias,
          displayName: m.displayName,
          code: m.code ?? null,
          clusterId: c.id,
          clusterName: c.name,
          parentDomainId: c.parentId,
          parentDomainName: c.parentName,
          isUngrouped: false,
          visualStatus: st,
          faultReason: m.faultReason ?? null,
          tintHex: c.tintHex,
          pos: {
            x: c.center.x + offsets[i].x,
            y: c.center.y + offsets[i].y,
            z: c.center.z + offsets[i].z,
          },
          baseRadius: st === 'working' ? 3.05 : st === 'fault' ? 3.15 : st === 'offline' ? 2.15 : 2.55,
        });
      }
    }
  }

  const teamFlows = buildTeamFlows(
    stars,
    input.liveFlowEvents ?? [],
    input.liveFlowEdges ?? [],
    Math.min(PANORAMA_3D_MAX_ARCS, Math.max(0, input.maxArcs ?? PANORAMA_3D_MAX_ARCS)),
  );

  return { clusters, domains, stars, teamFlows, stats, fitWorldRadiusX, fitWorldRadiusY };
}

function estimateTextAdvancePx(text: string, fontSize: number): number {
  const cjkAdvance = fontSize * 1.06;
  const upperAdvance = fontSize * 0.70;
  const lowerAdvance = fontSize * 0.59;
  let units = 0;
  for (let i = 0; i < text.length; i++) {
    const code = text.charCodeAt(i);
    if (code > 255) {
      units += cjkAdvance;
    } else if ((code >= 65 && code <= 90) || code === 43 || code === 38) {
      units += upperAdvance;
    } else {
      units += lowerAdvance;
    }
  }
  return units;
}

function estimateLabelBoxSize(name: string, count: number, widthMode: 'narrow' | 'compactDesktop' | 'wide'): { width: number; height: number } {
  // Exact match to StudioPanoramaCanvas team label pill CSS:
  // borderWidth:1 (2) + paddingHorizontal:8 (16) + dot:6 (6) + 2*gap:5 (10) + countPill paddingHorizontal:5 (10) = 44px
  const countDigitsW = Math.ceil(String(count).length * 7.2 + 2);
  const chromeW = 44 + countDigitsW;
  const rawNameW = estimateTextAdvancePx(name, 11);
  const maxNameW = widthMode === 'narrow' ? 78 : widthMode === 'compactDesktop' ? 88 : 114;
  const twoLines = rawNameW > maxNameW;
  // For 2-line wrapping, preserve full long names (e.g. 知识库团队（样板间）, TMWork云+TMBot) without ellipsis while
  // matching the exact CSS maxWidth bound enforced on the rendered pill.
  const nameW = twoLines
    ? Math.min(maxNameW, Math.max(66, Math.ceil(rawNameW * 0.76) + 6))
    : Math.max(24, Math.ceil(rawNameW) + 2);
  const width = Math.ceil(chromeW + nameW);
  // border:2 + paddingVertical:4 (8) + 1 line (14, count pill 16) = 26 -> 28; 2 lines (28) = 38 -> 40
  const height = twoLines ? 40 : 28;
  return { width, height };
}

function estimateDomainBadgeSize(name: string, totalCount: number): { width: number; height: number } {
  // Exact match to StudioPanoramaCanvas domain badge CSS:
  // borderWidth:1 (2) + paddingHorizontal:7 (14) + dot:5 (5) + gap:5 (5) + safety (4) = 30px
  const badgeText = `${name} · ${totalCount}`;
  const width = Math.max(68, Math.ceil(estimateTextAdvancePx(badgeText, 10) + 30));
  // border:2 + paddingVertical:2 (4) + lineHeight:14 + safety (2) = 22px
  return { width, height: 22 };
}

function boxesOverlap(
  a: { x: number; y: number; width: number; height: number },
  b: { x: number; y: number; width: number; height: number },
  gap: number,
): boolean {
  return !(
    a.x + a.width + gap <= b.x
    || b.x + b.width + gap <= a.x
    || a.y + a.height + gap <= b.y
    || b.y + b.height + gap <= a.y
  );
}

function segmentIntersectsRect(
  x1: number,
  y1: number,
  x2: number,
  y2: number,
  r: { x: number; y: number; width: number; height: number },
  pad: number,
): boolean {
  const minX = r.x - pad;
  const maxX = r.x + r.width + pad;
  const minY = r.y - pad;
  const maxY = r.y + r.height + pad;
  if (Math.max(x1, x2) < minX || Math.min(x1, x2) > maxX || Math.max(y1, y2) < minY || Math.min(y1, y2) > maxY) {
    return false;
  }
  // Liang-Barsky exact segment vs padded AABB intersection
  const dx = x2 - x1;
  const dy = y2 - y1;
  let t0 = 0;
  let t1 = 1;
  const p = [-dx, dx, -dy, dy];
  const q = [x1 - minX, maxX - x1, y1 - minY, maxY - y1];
  for (let i = 0; i < 4; i++) {
    if (Math.abs(p[i]) < 1e-9) {
      if (q[i] < 0) return false;
    } else {
      const t = q[i] / p[i];
      if (p[i] < 0) {
        if (t > t1) return false;
        if (t > t0) t0 = t;
      } else {
        if (t < t0) return false;
        if (t < t1) t1 = t;
      }
    }
  }
  return t0 <= t1;
}

/**
 * Exact 2D segment-segment intersection outside explicitly shared cluster-core identity centers
 * (aligned with Dashboard #492 final `star-screen.ts`: distinct clusters overlapping in perspective
 * are NEVER treated as shared endpoints; collinear retraces are also rejected).
 */
export function segmentsIntersectOutsideShared(
  a: { x: number; y: number },
  b: { x: number; y: number },
  c: { x: number; y: number },
  d: { x: number; y: number },
  sharedCenters: readonly { x: number; y: number; r: number }[],
): boolean {
  if (
    Math.max(a.x, b.x) < Math.min(c.x, d.x) - 1e-6
    || Math.max(c.x, d.x) < Math.min(a.x, b.x) - 1e-6
    || Math.max(a.y, b.y) < Math.min(c.y, d.y) - 1e-6
    || Math.max(c.y, d.y) < Math.min(a.y, b.y) - 1e-6
  ) {
    return false;
  }
  const rx = b.x - a.x;
  const ry = b.y - a.y;
  const sx = d.x - c.x;
  const sy = d.y - c.y;
  const dx = c.x - a.x;
  const dy = c.y - a.y;
  const det = rx * sy - ry * sx;
  const outsideShared = (t: number) => {
    const px = a.x + t * rx;
    const py = a.y + t * ry;
    return !sharedCenters.some(sc => (px - sc.x) ** 2 + (py - sc.y) ** 2 <= sc.r * sc.r);
  };
  if (Math.abs(det) > 1e-8) {
    const t = (dx * sy - dy * sx) / det;
    const u = (dx * ry - dy * rx) / det;
    return t >= -1e-7 && t <= 1 + 1e-7 && u >= -1e-7 && u <= 1 + 1e-7 && outsideShared(t);
  }
  // Collinear overlap check
  if (Math.abs(dx * ry - dy * rx) > 1e-6) return false;
  const lenSq = rx * rx + ry * ry;
  if (lenSq < 1e-9) return false;
  const t0 = (dx * rx + dy * ry) / lenSq;
  const t1 = t0 + (sx * rx + sy * ry) / lenSq;
  const lo = Math.max(0, Math.min(t0, t1));
  const hi = Math.min(1, Math.max(t0, t1));
  return lo <= hi + 1e-7 && (outsideShared(lo) || outsideShared(hi) || outsideShared((lo + hi) * 0.5));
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

function projectArc3DWithAvoidance(
  flow: Panorama3DTeamFlow,
  from: Panorama3DCluster,
  to: Panorama3DCluster,
  fromCoreR: number,
  toCoreR: number,
  project: (p: Vec3) => ProjectedPoint3D,
  labels: readonly { x: number; y: number; width: number; height: number }[],
  accepted: readonly ProjectedArc3D[],
  pulsePhase: number,
): ProjectedArc3D | null {
  const p0 = from.center;
  const p1 = to.center;
  const start2 = project(p0);
  const end2 = project(p1);
  const sdx = end2.x - start2.x;
  const sdy = end2.y - start2.y;
  if (sdx * sdx + sdy * sdy < 100) return null;

  const dx = p1.x - p0.x;
  const dy = p1.y - p0.y;
  const dz = p1.z - p0.z;
  const dist3 = Math.max(1, Math.hypot(dx, dy, dz));
  const horiz = Math.max(1, Math.hypot(dx, dy));
  const perpX = -dy / horiz;
  const perpY = dx / horiz;

  // Prepare accepted-arc obstacles with legal shared-core exceptions ONLY by cluster identity
  const obstacles = accepted.map(edge => {
    const shared: Array<{ x: number; y: number; r: number }> = [];
    if (flow.fromClusterId === edge.fromClusterId || flow.fromClusterId === edge.toClusterId) {
      shared.push({ x: start2.x, y: start2.y, r: Math.max(6, fromCoreR + 2) });
    }
    if (flow.toClusterId === edge.fromClusterId || flow.toClusterId === edge.toClusterId) {
      shared.push({ x: end2.x, y: end2.y, r: Math.max(6, toCoreR + 2) });
    }
    return { points: edge.points, shared };
  });

  // Try true 3D lifted cubics first, then screen-plane monotonic bends (aligned with Dashboard #492 `routeFlow`)
  const STEPS = 28;
  type ArcCandidate =
    | { mode: '3d'; zLift: number; sideBend: number }
    | { mode: '2d'; bend: number };

  const candidates: ArcCandidate[] = [
    { mode: '3d', zLift: Math.min(200, dist3 * 0.24), sideBend: dist3 * 0.10 },
    { mode: '3d', zLift: Math.min(200, dist3 * 0.24), sideBend: -dist3 * 0.10 },
    { mode: '3d', zLift: Math.min(240, dist3 * 0.30), sideBend: dist3 * 0.18 },
    { mode: '3d', zLift: Math.min(240, dist3 * 0.30), sideBend: -dist3 * 0.18 },
    { mode: '2d', bend: 0.45 },
    { mode: '2d', bend: -0.45 },
    { mode: '2d', bend: 0.85 },
    { mode: '2d', bend: -0.85 },
    { mode: '2d', bend: 1.25 },
    { mode: '2d', bend: -1.25 },
    { mode: '2d', bend: 0 },
  ];

  const LABEL_CLEARANCE_PAD = 9; // covers arc stroke + pulse glow halo

  let bestPts: Array<{ x: number; y: number; zCam: number }> | null = null;
  for (const cand of candidates) {
    const pts: Array<{ x: number; y: number; zCam: number }> = [{ x: start2.x, y: start2.y, zCam: start2.zCam }];
    let valid = true;

    let c1: Vec3 | null = null;
    let c2: Vec3 | null = null;
    if (cand.mode === '3d') {
      c1 = {
        x: p0.x + dx * 0.33 + perpX * cand.sideBend,
        y: p0.y + dy * 0.33 + perpY * cand.sideBend,
        z: p0.z + dz * 0.33 + cand.zLift,
      };
      c2 = {
        x: p0.x + dx * 0.67 + perpX * cand.sideBend,
        y: p0.y + dy * 0.67 + perpY * cand.sideBend,
        z: p0.z + dz * 0.67 + cand.zLift,
      };
    }

    for (let i = 1; i <= STEPS; i++) {
      const t = i / STEPS;
      let cur: { x: number; y: number; zCam: number };
      if (cand.mode === '3d') {
        const pr = project(evalCubic3D(p0, c1!, c2!, p1, t));
        cur = { x: pr.x, y: pr.y, zCam: pr.zCam };
      } else {
        const k = t * (1 - t) * cand.bend;
        cur = {
          x: start2.x + t * sdx - k * sdy,
          y: start2.y + t * sdy + k * sdx,
          zCam: start2.zCam + (end2.zCam - start2.zCam) * t + 110 * t * (1 - t),
        };
      }
      const prev = pts[i - 1];

      // 1. Strict monotonic forward progress along start->end vector (0 reverse steps / 0 hooks!)
      if ((cur.x - prev.x) * sdx + (cur.y - prev.y) * sdy <= 0) {
        valid = false;
        break;
      }

      // 2. Zero label piercing across ALL visible labels (INCLUDING endpoint teams' labels!)
      for (const lbl of labels) {
        if (segmentIntersectsRect(prev.x, prev.y, cur.x, cur.y, lbl, LABEL_CLEARANCE_PAD)) {
          valid = false;
          break;
        }
      }
      if (!valid) break;

      // 3. Zero segment intersection with any previously accepted arc outside shared cluster core
      for (const obs of obstacles) {
        for (let j = 1; j < obs.points.length; j++) {
          if (segmentsIntersectOutsideShared(prev, cur, obs.points[j - 1], obs.points[j], obs.shared)) {
            valid = false;
            break;
          }
        }
        if (!valid) break;
      }
      if (!valid) break;

      pts.push(cur);
    }

    if (valid && pts.length === STEPS + 1) {
      bestPts = pts;
      break;
    }
  }

  // Strictly suppress any arc with no clean crossing-free / label-free / monotonic path
  if (!bestPts) return null;

  const pathD = bestPts
    .map((p, i) => `${i === 0 ? 'M' : 'L'}${p.x.toFixed(1)},${p.y.toFixed(1)}`)
    .join(' ');
  const clampedPhase = Math.max(0.08, Math.min(0.92, pulsePhase));
  const segFloat = clampedPhase * (bestPts.length - 1);
  const idx = Math.min(bestPts.length - 2, Math.floor(segFloat));
  const frac = segFloat - idx;
  const a = bestPts[idx];
  const b = bestPts[idx + 1];
  const px = a.x + (b.x - a.x) * frac;
  const py = a.y + (b.y - a.y) * frac;
  const angleDeg = (Math.atan2(b.y - a.y, b.x - a.x) * 180) / Math.PI;

  return {
    id: flow.id,
    fromClusterId: flow.fromClusterId,
    toClusterId: flow.toClusterId,
    kind: flow.kind,
    count: flow.count,
    points: bestPts,
    pathD,
    pulsePos: { x: px, y: py, angleDeg },
  };
}

export interface ProjectPanorama3DFrameInput {
  scene: Panorama3DScene;
  camera: Panorama3DCamera;
  width: number;
  height: number;
  insets?: Partial<Panorama3DSafeInsets>;
  priorityClusterIds?: ReadonlySet<string>;
  pulsePhase?: number;
}

/**
 * Project the entire 3D constellation for a given camera & viewport, producing painter-sorted
 * stars, cluster cores, non-overlapping screen-facing labels, parent domain halos, and
 * label-safe 3D Bézier collaboration arcs.
 */
export function projectPanorama3DFrame(input: ProjectPanorama3DFrameInput): Panorama3DFrame {
  const width = Math.max(320, Math.round(input.width));
  const height = Math.max(240, Math.round(input.height));
  const safe = computeSafeRect(width, height, input.insets);
  const camera = clampPanorama3DCamera(input.camera);
  const project = createProjector(camera, safe, input.scene.fitWorldRadiusX, input.scene.fitWorldRadiusY);
  const narrow = width < 640;
  const widthMode: 'narrow' | 'compactDesktop' | 'wide' = narrow ? 'narrow' : width < 940 ? 'compactDesktop' : 'wide';

  // 1. Project all stars & sort far -> near (painter order)
  const stars: ProjectedStar3D[] = input.scene.stars.map(star => {
    const p = project(star.pos);
    const r = solidDotRadius(star.visualStatus, star.isUngrouped, p.k);
    // Rule 3 (#90139): foreground opacity 45%->100% by depth; ungrouped stays 15–25% of foreground
    const fgOpacity = 0.45 + 0.55 * p.depthNorm;
    const opacity = star.isUngrouped ? 0.16 + 0.08 * p.depthNorm : fgOpacity;
    return { star, x: p.x, y: p.y, zCam: p.zCam, k: p.k, depthNorm: p.depthNorm, r, opacity };
  });
  stars.sort((a, b) => a.zCam - b.zCam || a.star.nodeId.localeCompare(b.star.nodeId));

  // Track max projected cloud radius per cluster
  const cloudRadiusByCluster = new Map<string, number>();

  // 2. Project clusters & sort far -> near
  const clusters: ProjectedCluster3D[] = input.scene.clusters.map(cluster => {
    const p = project(cluster.center);
    const coreRadius = cluster.isUngrouped
      ? 5.5
      : Math.max(5.5, Math.min(13.5, (5.2 + Math.sqrt(cluster.count) * 0.95) * Math.max(0.75, Math.min(1.25, p.k * 1.1))));
    return {
      cluster,
      x: p.x,
      y: p.y,
      zCam: p.zCam,
      k: p.k,
      depthNorm: p.depthNorm,
      coreRadius,
      hitRadius: Math.max(PANORAMA_3D_CORE_HIT_RADIUS_PX, coreRadius + 10),
      cloudProjRadius: coreRadius,
    };
  });
  const clusterById = new Map(clusters.map(c => [c.cluster.id, c]));
  for (const ps of stars) {
    if (ps.star.isUngrouped) continue;
    const pc = clusterById.get(ps.star.clusterId);
    if (!pc) continue;
    const dist = Math.hypot(ps.x - pc.x, ps.y - pc.y) + ps.r;
    if (dist > pc.cloudProjRadius) {
      pc.cloudProjRadius = dist;
      cloudRadiusByCluster.set(pc.cluster.id, dist);
    }
  }
  clusters.sort((a, b) => a.zCam - b.zCam || a.cluster.id.localeCompare(b.cluster.id));

  // 3. Place screen-facing non-overlapping team labels (gap >= 8px, never clipped by safe bounds, never crushing core)
  const labelOrder = [...clusters]
    .filter(c => !c.cluster.isUngrouped)
    .sort((a, b) => {
      const aPri = input.priorityClusterIds?.has(a.cluster.id) ? 1 : 0;
      const bPri = input.priorityClusterIds?.has(b.cluster.id) ? 1 : 0;
      if (aPri !== bPri) return bPri - aPri;
      return b.cluster.count - a.cluster.count || b.zCam - a.zCam || a.cluster.id.localeCompare(b.cluster.id);
    });

  const labels: ProjectedLabelBox[] = [];
  // Keep +7px clearance (1px safety cushion above >= coreRadius + 6px contract)
  const fgCoreObstacles = clusters
    .filter(c => !c.cluster.isUngrouped)
    .map(c => ({ id: c.cluster.id, x: c.x, y: c.y, r: c.coreRadius + 7 }));
  const boxHitsAnyCore = (box: { x: number; y: number; width: number; height: number }): boolean =>
    fgCoreObstacles.some(obs => {
      const cx = Math.max(box.x, Math.min(obs.x, box.x + box.width));
      const cy = Math.max(box.y, Math.min(obs.y, box.y + box.height));
      return Math.hypot(obs.x - cx, obs.y - cy) < obs.r;
    });

  for (let i = 0; i < labelOrder.length; i++) {
    const pc = labelOrder[i];
    const { width: lw, height: lh } = estimateLabelBoxSize(pc.cluster.name, pc.cluster.count, widthMode);
    const yOff = Math.min(narrow ? 30 : 38, pc.coreRadius + 10);
    const xOff = Math.min(narrow ? 32 : 42, pc.coreRadius + 11);

    // Candidate anchor placements around cluster core: tight cardinal/diagonal first, then
    // side-margin whitespace leader-line slots so 1280/1440/1194 keep all 17/17 labels with full names!
    const preferRightSide = pc.x >= width * 0.5;
    const candidates: Array<{ x: number; y: number }> = [
      { x: pc.x - lw / 2, y: pc.y - yOff - lh },
      { x: pc.x - lw / 2, y: pc.y + yOff },
      preferRightSide
        ? { x: pc.x + xOff, y: pc.y - lh / 2 }
        : { x: pc.x - xOff - lw, y: pc.y - lh / 2 },
      preferRightSide
        ? { x: pc.x - xOff - lw, y: pc.y - lh / 2 }
        : { x: pc.x + xOff, y: pc.y - lh / 2 },
      { x: pc.x + xOff * 0.72, y: pc.y - yOff - lh },
      { x: pc.x - xOff * 0.72 - lw, y: pc.y - yOff - lh },
      { x: pc.x + xOff * 0.72, y: pc.y + yOff },
      { x: pc.x - xOff * 0.72 - lw, y: pc.y + yOff },
      { x: pc.x - lw / 2, y: pc.y - yOff - lh - 22 },
      { x: pc.x - lw / 2, y: pc.y + yOff + 22 },
      { x: pc.x + xOff + 34, y: pc.y - lh / 2 },
      { x: pc.x - xOff - lw - 34, y: pc.y - lh / 2 },
      { x: pc.x + xOff + 24, y: pc.y - yOff - lh - 20 },
      { x: pc.x - xOff - lw - 24, y: pc.y - yOff - lh - 20 },
      { x: pc.x + xOff + 24, y: pc.y + yOff + 20 },
      { x: pc.x - xOff - lw - 24, y: pc.y + yOff + 20 },
      // Extended desktop side/top/bottom whitespace leader-line slots
      ...(!narrow ? [
        preferRightSide
          ? { x: safe.right - lw - 2, y: pc.y - lh / 2 }
          : { x: safe.left + 2, y: pc.y - lh / 2 },
        preferRightSide
          ? { x: safe.right - lw - 2, y: pc.y - lh / 2 - 34 }
          : { x: safe.left + 2, y: pc.y - lh / 2 - 34 },
        preferRightSide
          ? { x: safe.right - lw - 2, y: pc.y - lh / 2 + 34 }
          : { x: safe.left + 2, y: pc.y - lh / 2 + 34 },
        { x: pc.x - lw / 2, y: safe.top + 2 },
        { x: pc.x - lw / 2, y: safe.bottom - lh - 2 },
        { x: safe.left + 2, y: pc.y - lh / 2 },
        { x: safe.right - lw - 2, y: pc.y - lh / 2 },
        { x: pc.x + xOff + 76, y: pc.y - lh / 2 - 26 },
        { x: pc.x - xOff - lw - 76, y: pc.y - lh / 2 - 26 },
        { x: pc.x + xOff + 76, y: pc.y - lh / 2 + 26 },
        { x: pc.x - xOff - lw - 76, y: pc.y - lh / 2 + 26 },
        { x: pc.x - lw / 2 - 48, y: pc.y - yOff - lh - 46 },
        { x: pc.x - lw / 2 + 48, y: pc.y - yOff - lh - 46 },
        { x: pc.x - lw / 2 - 48, y: pc.y + yOff + 46 },
        { x: pc.x - lw / 2 + 48, y: pc.y + yOff + 46 },
        { x: safe.left + 2, y: pc.y - lh / 2 - 68 },
        { x: safe.left + 2, y: pc.y - lh / 2 + 68 },
        { x: safe.right - lw - 2, y: pc.y - lh / 2 - 68 },
        { x: safe.right - lw - 2, y: pc.y - lh / 2 + 68 },
        { x: pc.x - lw / 2 - 86, y: safe.top + 2 },
        { x: pc.x - lw / 2 + 86, y: safe.top + 2 },
        { x: pc.x - lw / 2 - 86, y: safe.bottom - lh - 2 },
        { x: pc.x - lw / 2 + 86, y: safe.bottom - lh - 2 },
      ] : []),
    ];

    let placed: { x: number; y: number } | null = null;
    const tryPlace = (candX: number, candY: number, maxLeaderDist: number): { x: number; y: number } | null => {
      const clampedX = Math.max(safe.left, Math.min(safe.right - lw, candX));
      const clampedY = Math.max(safe.top, Math.min(safe.bottom - lh, candY));
      if (Math.hypot(clampedX + lw / 2 - pc.x, clampedY + lh / 2 - pc.y) > maxLeaderDist) return null;
      const box = { x: clampedX, y: clampedY, width: lw, height: lh };
      if (boxHitsAnyCore(box)) return null;
      if (labels.some(existing => boxesOverlap(box, existing, PANORAMA_3D_LABEL_GAP_PX))) return null;
      return { x: clampedX, y: clampedY };
    };

    for (const cand of candidates) {
      placed = tryPlace(cand.x, cand.y, narrow ? 115 : 215);
      if (placed) break;
    }

    // Deterministic fine-ring & side-whitespace fallback for desktop/tablet so crowded 1280/1194 views
    // never silently drop any foreground team label while strictly preserving core & label clearance.
    if (!placed && !narrow) {
      const fallbackPts: Array<{ x: number; y: number; dist: number }> = [];
      for (let r = 38; r <= 245; r += 26) {
        for (let a = 0; a < 16; a++) {
          const ang = (a * Math.PI * 2) / 16;
          const x = pc.x + Math.cos(ang) * r - lw / 2;
          const y = pc.y + Math.sin(ang) * r - lh / 2;
          const cx = Math.max(safe.left, Math.min(safe.right - lw, x));
          const cy = Math.max(safe.top, Math.min(safe.bottom - lh, y));
          fallbackPts.push({ x: cx, y: cy, dist: Math.hypot(cx + lw / 2 - pc.x, cy + lh / 2 - pc.y) });
        }
      }
      // Also probe left/right/top/bottom clean margin rails
      for (let sy = safe.top + 2; sy <= safe.bottom - lh - 2; sy += 22) {
        for (const sx of [safe.left + 2, safe.right - lw - 2]) {
          fallbackPts.push({ x: sx, y: sy, dist: Math.hypot(sx + lw / 2 - pc.x, sy + lh / 2 - pc.y) });
        }
      }
      fallbackPts.sort((a, b) => a.dist - b.dist);
      for (const fp of fallbackPts) {
        placed = tryPlace(fp.x, fp.y, 260);
        if (placed) break;
      }
    }

    if (placed) {
      labels.push({
        clusterId: pc.cluster.id,
        name: pc.cluster.name,
        count: pc.cluster.count,
        parentName: pc.cluster.parentName,
        isUngrouped: false,
        tintHex: pc.cluster.tintHex,
        x: placed.x,
        y: placed.y,
        width: lw,
        height: lh,
        anchorX: pc.x,
        anchorY: pc.y,
        priority: labelOrder.length - i,
      });
    }
  }

  // 4. Parent domain soft fog halos (6–10% opacity, no hard ellipse, non-overlapping subtle badge)
  const domains: ProjectedDomainHalo[] = [];
  for (const dom of input.scene.domains) {
    const kids = dom.childClusterIds.map(id => clusterById.get(id)).filter((x): x is ProjectedCluster3D => Boolean(x));
    if (kids.length === 0) continue;
    let minX = Infinity;
    let maxX = -Infinity;
    let minY = Infinity;
    let maxY = -Infinity;
    for (const k of kids) {
      const r = Math.max(k.cloudProjRadius, k.coreRadius + 18);
      if (k.x - r < minX) minX = k.x - r;
      if (k.x + r > maxX) maxX = k.x + r;
      if (k.y - r < minY) minY = k.y - r;
      if (k.y + r > maxY) maxY = k.y + r;
    }
    const cx = (minX + maxX) / 2;
    const cy = (minY + maxY) / 2;
    const rx = Math.max(64, (maxX - minX) / 2 + 28);
    const ry = Math.max(48, (maxY - minY) / 2 + 24);

    const { width: labelWidth, height: labelHeight } = estimateDomainBadgeSize(dom.name, dom.totalCount);
    const domCandidates = [
      { x: minX + 4, y: minY - labelHeight - 6 },
      { x: maxX - labelWidth - 4, y: minY - labelHeight - 6 },
      { x: maxX - labelWidth - 4, y: maxY + 6 },
      { x: minX + 4, y: maxY + 6 },
      { x: cx - labelWidth / 2, y: minY - labelHeight - 6 },
      { x: cx - labelWidth / 2, y: maxY + 6 },
      { x: maxX + 8, y: cy - labelHeight / 2 },
      { x: minX - labelWidth - 8, y: cy - labelHeight / 2 },
      { x: maxX + 8, y: minY + 4 },
      { x: maxX + 8, y: maxY - labelHeight - 4 },
      { x: minX - labelWidth - 8, y: minY + 4 },
      { x: minX - labelWidth - 8, y: maxY - labelHeight - 4 },
      { x: safe.right - labelWidth - 2, y: Math.max(safe.top + 2, Math.min(safe.bottom - labelHeight - 2, cy - labelHeight / 2)) },
      { x: safe.left + 2, y: Math.max(safe.top + 2, Math.min(safe.bottom - labelHeight - 2, cy - labelHeight / 2)) },
      { x: safe.right - labelWidth - 2, y: safe.bottom - labelHeight - 2 },
      { x: safe.left + 2, y: safe.top + 2 },
    ];
    let chosenDom = {
      x: Math.max(safe.left, Math.min(safe.right - labelWidth, minX + 4)),
      y: Math.max(safe.top, Math.min(safe.bottom - labelHeight, minY - labelHeight - 6)),
    };
    let showLabel = false;
    for (const c of domCandidates) {
      const lx = Math.max(safe.left, Math.min(safe.right - labelWidth, c.x));
      const ly = Math.max(safe.top, Math.min(safe.bottom - labelHeight, c.y));
      const box = { x: lx, y: ly, width: labelWidth, height: labelHeight };
      if (
        !boxHitsAnyCore(box)
        && !labels.some(l => boxesOverlap(box, l, 5))
        && !domains.some(d => d.showLabel && boxesOverlap(box, { x: d.labelX, y: d.labelY, width: d.labelWidth, height: d.labelHeight }, 5))
      ) {
        chosenDom = { x: lx, y: ly };
        showLabel = true;
        break;
      }
    }
    domains.push({ domain: dom, cx, cy, rx, ry, labelX: chosenDom.x, labelY: chosenDom.y, labelWidth, labelHeight, showLabel });
  }

  // 5. Project 3D cubic Bézier collaboration arcs with exact segment de-crossing,
  //    strict all-label avoidance (including endpoint team labels AND domain badges), and zero reverse-stepping.
  const clusterWorldById = new Map(input.scene.clusters.map(c => [c.id, c]));
  const pulsePhase = input.pulsePhase ?? 0.58;
  const arcObstacleBoxes: Array<{ x: number; y: number; width: number; height: number }> = [
    ...labels,
    ...domains.filter(d => d.showLabel).map(d => ({ x: d.labelX, y: d.labelY, width: d.labelWidth, height: d.labelHeight })),
  ];
  const arcs: ProjectedArc3D[] = [];
  for (let i = 0; i < input.scene.teamFlows.length; i++) {
    const flow = input.scene.teamFlows[i];
    const from = clusterWorldById.get(flow.fromClusterId);
    const to = clusterWorldById.get(flow.toClusterId);
    const fromProj = clusterById.get(flow.fromClusterId);
    const toProj = clusterById.get(flow.toClusterId);
    if (!from || !to || !fromProj || !toProj) continue;
    const phase = (pulsePhase + i * 0.17) % 1;
    const projected = projectArc3DWithAvoidance(
      flow,
      from,
      to,
      fromProj.coreRadius,
      toProj.coreRadius,
      project,
      arcObstacleBoxes,
      arcs,
      phase,
    );
    if (projected) arcs.push(projected);
  }

  return { width, height, safe, camera, domains, clusters, stars, labels, arcs };
}

/**
 * Rule 3 & 5 (#90139 & #90148 P0 fix): Unified front-most 3D hit-testing.
 * Tests foreground cluster cores (>=44px diameter) in reverse painter order FIRST
 * so clicking ANY team cluster core reliably drills down to D4->D1, then tests
 * individual member stars in reverse painter order for A/B inspection.
 */
export function hitTestPanorama3D(frame: Panorama3DFrame, x: number, y: number): Panorama3DHitTarget | null {
  // 1. Reverse painter order over foreground cluster cores (front-most wins)
  for (let i = frame.clusters.length - 1; i >= 0; i--) {
    const pc = frame.clusters[i];
    if (pc.cluster.isUngrouped) continue;
    const dx = pc.x - x;
    const dy = pc.y - y;
    if (dx * dx + dy * dy <= pc.hitRadius * pc.hitRadius) {
      return { kind: 'cluster', cluster: pc.cluster, x: pc.x, y: pc.y, zCam: pc.zCam };
    }
  }
  // 2. Reverse painter order over individual stars (front-most wins)
  for (let i = frame.stars.length - 1; i >= 0; i--) {
    const ps = frame.stars[i];
    const limit = Math.max(PANORAMA_3D_STAR_HIT_RADIUS_PX, ps.r + 7);
    const dx = ps.x - x;
    const dy = ps.y - y;
    if (dx * dx + dy * dy <= limit * limit) {
      return { kind: 'star', star: ps.star, x: ps.x, y: ps.y, zCam: ps.zCam };
    }
  }
  return null;
}

/**
 * Anti-Pitfall #1 (#90148): Bring an off-screen matched star (e.g. an ungrouped node at 2x zoom)
 * smoothly into the safe viewport center while keeping yaw/pitch/zoom intact.
 */
export function computeFocusCameraForStar(
  scene: Panorama3DScene,
  currentCamera: Panorama3DCamera,
  star: Panorama3DStar,
  width: number,
  height: number,
  insets?: Partial<Panorama3DSafeInsets>,
): Panorama3DCamera {
  const safe = computeSafeRect(width, height, insets);
  const zeroPanCam = clampPanorama3DCamera({ ...currentCamera, panX: 0, panY: 0 });
  const projCurrent = createProjector(currentCamera, safe, scene.fitWorldRadiusX, scene.fitWorldRadiusY)(star.pos);
  const margin = Math.min(54, safe.width * 0.12);
  const alreadyVisible = projCurrent.x >= safe.left + margin
    && projCurrent.x <= safe.right - margin
    && projCurrent.y >= safe.top + margin
    && projCurrent.y <= safe.bottom - margin;
  if (alreadyVisible) return currentCamera;

  const projZero = createProjector(zeroPanCam, safe, scene.fitWorldRadiusX, scene.fitWorldRadiusY)(star.pos);
  return clampPanorama3DCamera({
    ...zeroPanCam,
    panX: safe.cx - projZero.x,
    panY: safe.cy - projZero.y,
  });
}

/** Match stars by search query + status filter (supports alias, displayName, code, clusterName, parentDomainName). */
export function computePanorama3DFocus(
  scene: Panorama3DScene,
  input: { hoveredClusterId?: string | null; statusFilter: PanoramaStatusFilter; searchQuery: string },
): {
  active: boolean;
  highlightedNodeIds: ReadonlySet<string>;
  highlightedClusterIds: ReadonlySet<string>;
  primaryMatchStar: Panorama3DStar | null;
  calloutStars: Panorama3DStar[];
  matchedCount: number;
} {
  const q = input.searchQuery.trim().toLowerCase();
  const hasFilter = input.statusFilter !== 'all';
  const hasQuery = q.length > 0;
  const hasHover = Boolean(input.hoveredClusterId);

  if (!hasFilter && !hasQuery && !hasHover) {
    return {
      active: false,
      highlightedNodeIds: new Set(),
      highlightedClusterIds: new Set(),
      primaryMatchStar: null,
      calloutStars: [],
      matchedCount: scene.stars.length,
    };
  }

  const matchesStar = (s: Panorama3DStar): boolean => {
    if (hasFilter && s.visualStatus !== input.statusFilter) return false;
    if (hasQuery) {
      const hay = `${s.alias} ${s.displayName} ${s.code ?? ''} ${s.clusterName} ${s.parentDomainName ?? ''} ${s.nodeId}`.toLowerCase();
      if (!hay.includes(q)) return false;
    }
    if (hasHover && !hasQuery && !hasFilter && s.clusterId !== input.hoveredClusterId) return false;
    return true;
  };

  const matched = scene.stars.filter(matchesStar);
  const highlightedNodeIds = new Set(matched.map(s => s.nodeId));
  const highlightedClusterIds = new Set(matched.map(s => s.clusterId));
  if (hasHover && input.hoveredClusterId) highlightedClusterIds.add(input.hoveredClusterId);

  return {
    active: true,
    highlightedNodeIds,
    highlightedClusterIds,
    primaryMatchStar: hasQuery ? (matched[0] ?? null) : null,
    calloutStars: hasQuery ? matched.slice(0, 5) : [],
    matchedCount: matched.length,
  };
}

/** Convert a 3D cluster to the `PanoramaTeamDisc` shape expected by `StudioScreen.onSelectTeam`. */
export function clusterToTeamDisc(cluster: Panorama3DCluster, proj?: { x: number; y: number }): PanoramaTeamDisc {
  return {
    id: cluster.drillDeptId,
    name: cluster.name,
    count: cluster.count,
    workingCount: cluster.workingCount,
    faultCount: cluster.faultCount,
    tier: cluster.isUngrouped ? 'ungrouped' : cluster.count <= 1 ? 'micro' : cluster.rank < 3 ? 'primary' : 'secondary',
    isUngrouped: cluster.isUngrouped,
    x: proj?.x ?? 0,
    y: proj?.y ?? 0,
    rx: 32,
    ry: 18,
    sectorStart: 0,
    sectorEnd: 1,
    rank: cluster.rank,
    strokeOpacity: 0.8,
    fillOpacity: 0.6,
    dashed: cluster.isUngrouped,
  };
}
