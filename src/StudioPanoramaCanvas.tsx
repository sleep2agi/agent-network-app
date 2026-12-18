// #6426 (parent #6424, design #90139 & #90148) — Interactive 3D non-circular sub-team
// constellation canvas for ANet Studio Panorama.
//   - Generic multi-subteam splitting with low-opacity parent domain fog halos & badges
//   - Organic non-circular 3D layout across >=3 depth strata (>=24px desktop clearance)
//   - Zero heavy deps: 60fps HTML5 <canvas> on Web/Desktop + react-native-svg on Native
//   - 360° yaw / ±75° pitch drag, wheel & two-finger pinch zoom (0.6x–2.5x), 0.6°/s auto-spin
//     (stops permanently on first interaction + manual resume toggle), one-click reset view
//   - Front-most 3D hit-testing: >=44px cluster cores & team labels drill down to D4->D1;
//     member stars open A/B inspection + live Hub read-only permission verdict card.
import { memo, useCallback, useEffect, useId, useMemo, useRef, useState } from 'react';
import { PanResponder, Platform, Pressable, View, useWindowDimensions } from 'react-native';
import Svg, { Circle, Defs, Ellipse, G, Line, Path, RadialGradient, Rect, Stop } from 'react-native-svg';
import { Ionicons } from './icons';
import { useTranslation } from './i18n-react';
import './i18n-studio';
import type { OrgLiveFlowEdge, OrgLiveFlowEvent } from './org-live-flow';
import type { OrgData } from './org-model';
import type { StudioMember } from './studio-model';
import StudioPanoramaPairCard from './StudioPanoramaPairCard';
import {
  EMPTY_PANORAMA_SELECTION,
  buildPanoramaPairSummary,
  buildPanoramaSelectionOverlay,
  nextPanoramaStarSelection,
  swapPanoramaSelection,
  type PanoramaPairSelection,
  type PanoramaPermissionUiState,
} from './studio-panorama-interaction';
import {
  PANORAMA_3D_AUTO_SPIN_RAD_PER_SEC,
  PANORAMA_3D_BG,
  PANORAMA_3D_BG_CENTER,
  PANORAMA_3D_HOME_CAMERA,
  buildPanorama3DScene,
  clampPanorama3DCamera,
  clusterToTeamDisc,
  computeFocusCameraForStar,
  computePanorama3DFocus,
  hitTestPanorama3D,
  projectPanorama3DFrame,
  type Panorama3DCamera,
  type Panorama3DFrame,
  type Panorama3DStar,
} from './studio-panorama-3d';
import {
  PANORAMA_PALETTE,
  type PanoramaStarNode,
  type PanoramaStarStatus,
  type PanoramaStatusFilter,
  type PanoramaTeamDisc,
  type StudioPanoramaLayout,
} from './studio-panorama-model';
import { radius } from './theme';
import { Text, TextInput } from './ui-text';

const C = PANORAMA_PALETTE;

export interface StudioPanoramaCanvasProps {
  members: readonly StudioMember[];
  orgData?: OrgData | null;
  liveFlowEvents?: readonly OrgLiveFlowEvent[];
  liveFlowEdges?: readonly OrgLiveFlowEdge[];
  width?: number;
  height?: number;
  windowLabel?: string;
  initialHoveredTeamId?: string | null;
  initialStatusFilter?: PanoramaStatusFilter;
  initialSearchQuery?: string;
  searchQuery?: string;
  onSearchQueryChange?: (q: string) => void;
  statusFilter?: PanoramaStatusFilter;
  onStatusFilterChange?: (f: PanoramaStatusFilter) => void;
  selection?: PanoramaPairSelection;
  onSelectionChange?: (sel: PanoramaPairSelection) => void;
  camera?: Panorama3DCamera;
  onCameraChange?: (cam: Panorama3DCamera) => void;
  autoSpin?: boolean;
  onAutoSpinChange?: (spinning: boolean) => void;
  permissionState?: PanoramaPermissionUiState;
  onSwapPair?: () => void;
  onSelectTeam?: (team: PanoramaTeamDisc) => void;
  disconnected?: boolean;
}

const starFill = (s: PanoramaStarStatus, tintHex: string, isUngrouped: boolean) => {
  if (isUngrouped) return '#7E93B3';
  if (s === 'working') return C.starWorking;
  if (s === 'fault') return C.starFault;
  if (s === 'idle') return C.starIdle;
  if (s === 'offline') return '#6C80A2';
  return tintHex || C.starOnline;
};

function hexToRgba(hex: string, alpha: number): string {
  const clean = hex.replace('#', '');
  const full = clean.length === 3 ? clean.split('').map(c => c + c).join('') : clean;
  const num = Number.parseInt(full, 16);
  if (!Number.isFinite(num)) return `rgba(92, 168, 255, ${alpha})`;
  const r = (num >> 16) & 255;
  const g = (num >> 8) & 255;
  const b = num & 255;
  return `rgba(${r}, ${g}, ${b}, ${alpha})`;
}

function detectReducedMotion(): boolean {
  if (Platform.OS !== 'web' || typeof window === 'undefined' || typeof window.matchMedia !== 'function') {
    return false;
  }
  try {
    return window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  } catch {
    return false;
  }
}

/** Paint a full 3D frame onto an HTML5 Canvas2D context at ~1ms/frame (60fps on 600+ nodes). */
function drawPanorama3DWebCanvas(
  ctx: CanvasRenderingContext2D,
  frame: Panorama3DFrame,
  opts: {
    focusActive: boolean;
    highlightedNodeIds: ReadonlySet<string>;
    highlightedClusterIds: ReadonlySet<string>;
    hoveredClusterId: string | null;
    selection: PanoramaPairSelection;
    pairArcs: readonly { x1: number; y1: number; cx: number; cy: number; x2: number; y2: number; kind: 'dispatch' | 'delivery' }[];
    calloutStars: readonly Panorama3DStar[];
  },
) {
  const { width, height } = frame;
  ctx.clearRect(0, 0, width, height);

  // 1. Deep space #080B12 background with subtle radial core vignette
  const bgGrad = ctx.createRadialGradient(width * 0.5, height * 0.5, 24, width * 0.5, height * 0.5, Math.max(width, height) * 0.72);
  bgGrad.addColorStop(0, PANORAMA_3D_BG_CENTER);
  bgGrad.addColorStop(0.55, '#0A101D');
  bgGrad.addColorStop(1, PANORAMA_3D_BG);
  ctx.fillStyle = bgGrad;
  ctx.fillRect(0, 0, width, height);

  // 2. Parent domain soft fog halos (6–10% opacity, ZERO hard ellipse border)
  for (const dom of frame.domains) {
    ctx.save();
    ctx.translate(dom.cx, dom.cy);
    ctx.scale(1, dom.ry / Math.max(1, dom.rx));
    const grad = ctx.createRadialGradient(0, 0, dom.rx * 0.08, 0, 0, dom.rx);
    grad.addColorStop(0, hexToRgba(dom.domain.tintHex, opts.focusActive ? 0.05 : 0.095));
    grad.addColorStop(0.62, hexToRgba(dom.domain.tintHex, opts.focusActive ? 0.025 : 0.048));
    grad.addColorStop(1, hexToRgba(dom.domain.tintHex, 0));
    ctx.fillStyle = grad;
    ctx.beginPath();
    ctx.arc(0, 0, dom.rx, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  }

  // 3. Collaboration 3D cubic Bézier arcs (drawn BELOW foreground cores/labels so arcs never pierce text)
  if (opts.pairArcs.length > 0) {
    for (const a of opts.pairArcs) {
      const col = a.kind === 'delivery' ? C.flowDelivery : C.flowDispatch;
      ctx.save();
      ctx.beginPath();
      ctx.moveTo(a.x1, a.y1);
      ctx.quadraticCurveTo(a.cx, a.cy, a.x2, a.y2);
      ctx.strokeStyle = hexToRgba(col, 0.25);
      ctx.lineWidth = 4;
      ctx.stroke();
      ctx.strokeStyle = hexToRgba(col, 0.92);
      ctx.lineWidth = 1.6;
      ctx.stroke();
      ctx.restore();
    }
  } else {
    for (const arc of frame.arcs) {
      const col = arc.kind === 'delivery' ? C.flowDelivery : C.flowDispatch;
      const hot = !opts.focusActive
        || opts.highlightedClusterIds.has(arc.fromClusterId)
        || opts.highlightedClusterIds.has(arc.toClusterId);
      ctx.save();
      ctx.beginPath();
      for (let i = 0; i < arc.points.length; i++) {
        const p = arc.points[i];
        if (i === 0) ctx.moveTo(p.x, p.y);
        else ctx.lineTo(p.x, p.y);
      }
      ctx.strokeStyle = hexToRgba(col, hot ? 0.16 : 0.04);
      ctx.lineWidth = 3.6;
      ctx.stroke();
      ctx.strokeStyle = hexToRgba(col, hot ? 0.78 : 0.14);
      ctx.lineWidth = 1.35;
      ctx.stroke();

      // Glowing pulse head moving along real event direction
      if (hot) {
        const { x: px, y: py } = arc.pulsePos;
        const pGrad = ctx.createRadialGradient(px, py, 0.5, px, py, 7.5);
        pGrad.addColorStop(0, '#FFFFFF');
        pGrad.addColorStop(0.35, col);
        pGrad.addColorStop(1, hexToRgba(col, 0));
        ctx.fillStyle = pGrad;
        ctx.beginPath();
        ctx.arc(px, py, 7.5, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.restore();
    }
  }

  // 4. Soft cluster nebulae & cores (painter-sorted far -> near)
  for (const pc of frame.clusters) {
    if (pc.cluster.isUngrouped) continue;
    const hot = opts.hoveredClusterId === pc.cluster.id || opts.highlightedClusterIds.has(pc.cluster.id);
    const dim = opts.focusActive && !hot;
    const auraR = Math.max(pc.coreRadius * 2.8, Math.min(46, pc.cloudProjRadius * 0.72));
    const aura = ctx.createRadialGradient(pc.x, pc.y, pc.coreRadius * 0.25, pc.x, pc.y, auraR);
    aura.addColorStop(0, hexToRgba(pc.cluster.tintHex, dim ? 0.08 : hot ? 0.34 : 0.22));
    aura.addColorStop(0.6, hexToRgba(pc.cluster.tintHex, dim ? 0.03 : hot ? 0.12 : 0.07));
    aura.addColorStop(1, hexToRgba(pc.cluster.tintHex, 0));
    ctx.fillStyle = aura;
    ctx.beginPath();
    ctx.arc(pc.x, pc.y, auraR, 0, Math.PI * 2);
    ctx.fill();
  }

  // 5. All stars painter-sorted far -> near (with depth opacity 0.45->1.0; ungrouped stays 16–24%)
  for (const ps of frame.stars) {
    const s = ps.star;
    const isSelA = opts.selection.nodeAId === s.nodeId;
    const isSelB = opts.selection.nodeBId === s.nodeId;
    const isHot = isSelA || isSelB || (opts.focusActive && opts.highlightedNodeIds.has(s.nodeId));
    const isDim = opts.focusActive && !isHot;
    const alpha = isSelA || isSelB ? 1 : isHot ? Math.max(0.92, ps.opacity) : isDim ? ps.opacity * 0.22 : ps.opacity;
    const drawR = isSelA || isSelB ? ps.r * 1.6 : isHot ? ps.r * 1.25 : ps.r;
    const fill = starFill(s.visualStatus, s.tintHex, s.isUngrouped);

    if (!isDim && !s.isUngrouped && (s.visualStatus === 'working' || s.visualStatus === 'fault')) {
      ctx.beginPath();
      ctx.arc(ps.x, ps.y, drawR * 2.1, 0, Math.PI * 2);
      ctx.fillStyle = s.visualStatus === 'working' ? 'rgba(44, 227, 155, 0.28)' : 'rgba(244, 94, 124, 0.34)';
      ctx.fill();
    }

    if (isHot) {
      ctx.beginPath();
      ctx.arc(ps.x, ps.y, drawR + (isSelA || isSelB ? 3.5 : 2.2), 0, Math.PI * 2);
      ctx.strokeStyle = isSelB ? C.flowDelivery : C.starFocusRing;
      ctx.lineWidth = isSelA || isSelB ? 1.8 : 1.1;
      ctx.stroke();
    }

    ctx.globalAlpha = Math.max(0.05, Math.min(1, alpha));
    ctx.beginPath();
    ctx.arc(ps.x, ps.y, drawR, 0, Math.PI * 2);
    ctx.fillStyle = fill;
    ctx.fill();
    if (s.visualStatus === 'offline' && !s.isUngrouped) {
      ctx.strokeStyle = 'rgba(196, 218, 250, 0.45)';
      ctx.lineWidth = 0.85;
      ctx.stroke();
    }
    ctx.globalAlpha = 1;
  }

  // 6. Luminous cluster cores (clickable drill-down anchors drawn crisp on top of member cloud)
  for (const pc of frame.clusters) {
    if (pc.cluster.isUngrouped) continue;
    const hot = opts.hoveredClusterId === pc.cluster.id || opts.highlightedClusterIds.has(pc.cluster.id);
    const dim = opts.focusActive && !hot;
    const coreAlpha = dim ? 0.26 : 0.65 + 0.35 * pc.depthNorm;
    const r = hot ? pc.coreRadius * 1.18 : pc.coreRadius;

    ctx.save();
    ctx.globalAlpha = coreAlpha;
    const cg = ctx.createRadialGradient(pc.x, pc.y, 0.5, pc.x, pc.y, r * 1.45);
    cg.addColorStop(0, '#FFFFFF');
    cg.addColorStop(0.45, pc.cluster.tintHex);
    cg.addColorStop(1, hexToRgba(pc.cluster.tintHex, 0.12));
    ctx.fillStyle = cg;
    ctx.beginPath();
    ctx.arc(pc.x, pc.y, r * 1.35, 0, Math.PI * 2);
    ctx.fill();

    ctx.beginPath();
    ctx.arc(pc.x, pc.y, r * 0.68, 0, Math.PI * 2);
    ctx.fillStyle = '#F5F9FF';
    ctx.fill();

    if (hot) {
      ctx.beginPath();
      ctx.arc(pc.x, pc.y, r + 5, 0, Math.PI * 2);
      ctx.strokeStyle = C.starFocusRing;
      ctx.lineWidth = 1.4;
      ctx.stroke();
    }
    ctx.restore();
  }

  // 7. Subtle leader ticks connecting labels to cores when offset
  for (const lbl of frame.labels) {
    const cx = lbl.x + lbl.width / 2;
    const cy = lbl.y + lbl.height / 2;
    const d = Math.hypot(cx - lbl.anchorX, cy - lbl.anchorY);
    if (d > 24 && d < 265) {
      ctx.save();
      ctx.beginPath();
      ctx.moveTo(lbl.anchorX, lbl.anchorY);
      ctx.lineTo(cx, cy);
      ctx.strokeStyle = hexToRgba(lbl.tintHex, opts.focusActive && !opts.highlightedClusterIds.has(lbl.clusterId) ? 0.08 : 0.24);
      ctx.lineWidth = 0.9;
      ctx.stroke();
      ctx.restore();
    }
  }
}

const StudioPanoramaCanvas = memo(function StudioPanoramaCanvas({
  members,
  orgData,
  liveFlowEvents = [],
  liveFlowEdges = [],
  width: propW,
  height: propH,
  initialHoveredTeamId = null,
  initialStatusFilter = 'all',
  initialSearchQuery = '',
  searchQuery: ctrlQuery,
  onSearchQueryChange,
  statusFilter: ctrlFilter,
  onStatusFilterChange,
  selection: ctrlSelection,
  onSelectionChange,
  camera: ctrlCamera,
  onCameraChange,
  autoSpin: ctrlAutoSpin,
  onAutoSpinChange,
  permissionState = { phase: 'idle' },
  onSwapPair,
  onSelectTeam,
  disconnected = false,
}: StudioPanoramaCanvasProps) {
  const { t } = useTranslation();
  const uid = useId().replace(/[^a-zA-Z0-9_-]/g, '');
  const win = useWindowDimensions();
  const [measured, setMeasured] = useState({ width: propW ?? win.width, height: propH ?? Math.max(420, win.height - 80) });
  const [hoveredClusterId, setHoveredClusterId] = useState<string | null>(initialHoveredTeamId);
  const [innerFilter, setInnerFilter] = useState<PanoramaStatusFilter>(initialStatusFilter);
  const [innerQuery, setInnerQuery] = useState(initialSearchQuery);
  const [innerSel, setInnerSel] = useState<PanoramaPairSelection>(EMPTY_PANORAMA_SELECTION);
  const [innerCamera, setInnerCamera] = useState<Panorama3DCamera>(PANORAMA_3D_HOME_CAMERA);
  const [innerAutoSpin, setInnerAutoSpin] = useState<boolean>(() => !detectReducedMotion());
  const [pulsePhase, setPulsePhase] = useState<number>(0.55);

  const autoSpin = ctrlAutoSpin ?? innerAutoSpin;
  const setAutoSpin = useCallback((next: boolean | ((prev: boolean) => boolean)) => {
    const resolved = typeof next === 'function' ? next(ctrlAutoSpin ?? innerAutoSpin) : next;
    if (onAutoSpinChange) onAutoSpinChange(resolved);
    else setInnerAutoSpin(resolved);
  }, [ctrlAutoSpin, innerAutoSpin, onAutoSpinChange]);

  const reducedMotionRef = useRef<boolean>(detectReducedMotion());
  const webCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const webContainerRef = useRef<HTMLDivElement | null>(null);

  const searchQuery = ctrlQuery ?? innerQuery;
  const setSearchQuery = useCallback((q: string) => {
    if (onSearchQueryChange) onSearchQueryChange(q);
    else setInnerQuery(q);
  }, [onSearchQueryChange]);

  const statusFilter = ctrlFilter ?? innerFilter;
  const setStatusFilter = useCallback((f: PanoramaStatusFilter) => {
    if (onStatusFilterChange) onStatusFilterChange(f);
    else setInnerFilter(f);
  }, [onStatusFilterChange]);

  const selection = ctrlSelection ?? innerSel;
  const setSelection = useCallback((next: PanoramaPairSelection) => {
    if (onSelectionChange) onSelectionChange(next);
    else setInnerSel(next);
  }, [onSelectionChange]);

  const camera = ctrlCamera ?? innerCamera;
  const cameraRef = useRef<Panorama3DCamera>(camera);
  cameraRef.current = camera;

  const updateCamera = useCallback((updater: Panorama3DCamera | ((prev: Panorama3DCamera) => Panorama3DCamera)) => {
    const next = clampPanorama3DCamera(typeof updater === 'function' ? updater(cameraRef.current) : updater);
    cameraRef.current = next;
    if (onCameraChange) onCameraChange(next);
    else setInnerCamera(next);
  }, [onCameraChange]);

  const stopAutoSpinOnInteraction = useCallback(() => {
    setAutoSpin(false);
  }, []);

  const width = propW ?? measured.width;
  const height = propH ?? measured.height;
  const ungroupedLabel = t('studio.panoramaUngrouped');
  const directSuffix = t('studio.panoramaDirectSuffix');

  // 1. Build view-independent 3D scene (generic subteam auto-split + guaranteed >=24px desktop clearance)
  const scene = useMemo(
    () => buildPanorama3DScene({ members, orgData, liveFlowEvents, liveFlowEdges, ungroupedLabel, directSuffix }),
    [members, orgData, liveFlowEvents, liveFlowEdges, ungroupedLabel, directSuffix],
  );

  const baseFocus = useMemo(
    () => computePanorama3DFocus(scene, { hoveredClusterId, statusFilter, searchQuery }),
    [scene, hoveredClusterId, statusFilter, searchQuery],
  );

  // Anti-Pitfall #1: when searching a specific star (including off-screen ungrouped nodes at 2x zoom),
  // automatically bring the primary matched star cleanly inside the safe viewport.
  const lastFocusedMatchIdRef = useRef<string | null>(null);
  useEffect(() => {
    const match = baseFocus.primaryMatchStar;
    if (!match) {
      lastFocusedMatchIdRef.current = null;
      return;
    }
    if (lastFocusedMatchIdRef.current === match.nodeId) return;
    lastFocusedMatchIdRef.current = match.nodeId;
    stopAutoSpinOnInteraction();
    updateCamera(prev => computeFocusCameraForStar(scene, prev, match, width, height));
  }, [baseFocus.primaryMatchStar, scene, width, height, stopAutoSpinOnInteraction, updateCamera]);

  const priorityClusterIds = useMemo(() => {
    const ids = new Set<string>();
    if (hoveredClusterId) ids.add(hoveredClusterId);
    for (const id of baseFocus.highlightedClusterIds) ids.add(id);
    if (selection.nodeAId) {
      const s = scene.stars.find(x => x.nodeId === selection.nodeAId);
      if (s) ids.add(s.clusterId);
    }
    if (selection.nodeBId) {
      const s = scene.stars.find(x => x.nodeId === selection.nodeBId);
      if (s) ids.add(s.clusterId);
    }
    return ids;
  }, [hoveredClusterId, baseFocus.highlightedClusterIds, selection.nodeAId, selection.nodeBId, scene.stars]);

  // 2. Project 3D scene for current camera & viewport
  const frame = useMemo(
    () => projectPanorama3DFrame({ scene, camera, width, height, priorityClusterIds, pulsePhase }),
    [scene, camera, width, height, priorityClusterIds, pulsePhase],
  );
  const frameRef = useRef<Panorama3DFrame>(frame);
  frameRef.current = frame;

  // 3. Bridge projected stars into StudioPanoramaPairCard / A<->B overlay seamlessly
  const compatLayout = useMemo<StudioPanoramaLayout>(() => {
    const stars: PanoramaStarNode[] = frame.stars.map((ps, idx) => ({
      nodeId: ps.star.nodeId,
      alias: ps.star.alias,
      displayName: ps.star.displayName,
      code: ps.star.code,
      teamId: ps.star.clusterId,
      teamName: ps.star.clusterName,
      visualStatus: ps.star.visualStatus,
      faultReason: ps.star.faultReason,
      ringIndex: 0,
      seatIndex: idx,
      x: ps.x,
      y: ps.y,
      r: ps.r,
      angle: 0,
    }));
    return {
      width: frame.width,
      height: frame.height,
      hub: { x: frame.safe.cx, y: frame.safe.top + 20, r: 24, totalCount: scene.stats.total },
      stage: { cx: frame.safe.cx, cy: frame.safe.cy, rx: frame.safe.width * 0.45, ry: frame.safe.height * 0.45, pathD: '' },
      rings: [],
      teams: [],
      stars,
      people: [],
      flows: [],
      stats: scene.stats,
      minCenterDist: 24,
      minEdgeGap: 24,
    };
  }, [frame, scene.stats]);

  const selOverlay = useMemo(
    () => buildPanoramaSelectionOverlay(compatLayout, selection, liveFlowEvents, liveFlowEdges),
    [compatLayout, selection, liveFlowEvents, liveFlowEdges],
  );
  const pairSummary = useMemo(
    () => buildPanoramaPairSummary(compatLayout, selection, liveFlowEvents, liveFlowEdges),
    [compatLayout, selection, liveFlowEvents, liveFlowEdges],
  );

  const focusActive = selOverlay.active || baseFocus.active;
  const highlightedNodeIds = selOverlay.active ? selOverlay.relatedNodeIds : baseFocus.highlightedNodeIds;
  const highlightedClusterIds = useMemo(() => {
    if (!selOverlay.active) return baseFocus.highlightedClusterIds;
    const set = new Set<string>();
    for (const s of scene.stars) {
      if (selOverlay.relatedNodeIds.has(s.nodeId)) set.add(s.clusterId);
    }
    return set;
  }, [selOverlay.active, selOverlay.relatedNodeIds, baseFocus.highlightedClusterIds, scene.stars]);

  const calloutStars = useMemo(() => {
    const out: Panorama3DStar[] = [];
    const seen = new Set<string>();
    const byId = new Map(scene.stars.map(s => [s.nodeId, s]));
    const push = (id?: string | null) => {
      if (!id || seen.has(id)) return;
      const found = byId.get(id);
      if (found) { seen.add(id); out.push(found); }
    };
    push(selection.nodeAId);
    push(selection.nodeBId);
    if (!selOverlay.active) {
      for (const s of baseFocus.calloutStars) push(s.nodeId);
    }
    return out;
  }, [scene.stars, selection.nodeAId, selection.nodeBId, selOverlay.active, baseFocus.calloutStars]);

  // 4. Gentle auto-spin (0.6°/s, stops permanently on interaction) & pulse animation RAF loop
  const hasArcs = scene.teamFlows.length > 0 && !disconnected;
  useEffect(() => {
    if (reducedMotionRef.current) return;
    if (!autoSpin && !hasArcs) return;
    let rafId = 0;
    let lastTs = 0;
    let pulseAcc = 0;
    const tick = (ts: number) => {
      if (lastTs > 0) {
        const dt = Math.min(0.1, (ts - lastTs) / 1000);
        if (autoSpin) {
          updateCamera(prev => ({ ...prev, yaw: prev.yaw + PANORAMA_3D_AUTO_SPIN_RAD_PER_SEC * dt }));
        }
        if (hasArcs) {
          pulseAcc += dt;
          // Throttle pulse state tick when not auto-spinning so native/SVG never over-renders
          if (autoSpin || pulseAcc >= 0.05) {
            setPulsePhase(p => (p + pulseAcc * 0.28) % 1);
            pulseAcc = 0;
          }
        }
      }
      lastTs = ts;
      rafId = requestAnimationFrame(tick);
    };
    rafId = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(rafId);
  }, [autoSpin, hasArcs, updateCamera]);

  // 5. Paint Web HTML5 <canvas> whenever frame or highlight state changes
  useEffect(() => {
    if (Platform.OS !== 'web') return;
    const canvas = webCanvasRef.current;
    if (!canvas) return;
    const dpr = typeof window !== 'undefined' ? Math.min(2, window.devicePixelRatio || 1) : 1;
    const targetW = Math.round(frame.width * dpr);
    const targetH = Math.round(frame.height * dpr);
    if (canvas.width !== targetW || canvas.height !== targetH) {
      canvas.width = targetW;
      canvas.height = targetH;
    }
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    ctx.save();
    ctx.scale(dpr, dpr);
    drawPanorama3DWebCanvas(ctx, frame, {
      focusActive,
      highlightedNodeIds,
      highlightedClusterIds,
      hoveredClusterId,
      selection,
      pairArcs: selOverlay.active ? selOverlay.arcs : [],
      calloutStars,
    });
    ctx.restore();
  }, [frame, focusActive, highlightedNodeIds, highlightedClusterIds, hoveredClusterId, selection, selOverlay, calloutStars]);

  // 6. Unified tap/click dispatcher (cluster core >=44px -> drill-down; member star -> A/B selection)
  const dispatchStageTap = useCallback((x: number, y: number) => {
    stopAutoSpinOnInteraction();
    const hit = hitTestPanorama3D(frameRef.current, x, y);
    if (hit?.kind === 'cluster') {
      if (onSelectTeam) onSelectTeam(clusterToTeamDisc(hit.cluster, hit));
      else setHoveredClusterId(cur => (cur === hit.cluster.id ? null : hit.cluster.id));
      return;
    }
    if (hit?.kind === 'star') {
      setSelection(nextPanoramaStarSelection(selection, hit.star.nodeId));
      return;
    }
    if (selection.nodeAId || selection.nodeBId) {
      setSelection(EMPTY_PANORAMA_SELECTION);
    }
  }, [onSelectTeam, selection, setSelection, stopAutoSpinOnInteraction]);

  // 7. Web Pointer (360° drag + two-finger pinch zoom) & Wheel zoom listeners
  const pointersRef = useRef<Map<number, { x: number; y: number }>>(new Map());
  const dragMetaRef = useRef<{ active: boolean; moved: number; lastX: number; lastY: number; pinchDist: number | null }>({
    active: false, moved: 0, lastX: 0, lastY: 0, pinchDist: null,
  });

  useEffect(() => {
    if (Platform.OS !== 'web') return;
    const el = webContainerRef.current;
    if (!el) return;

    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      stopAutoSpinOnInteraction();
      const factor = Math.exp(-e.deltaY * 0.0014);
      updateCamera(prev => ({ ...prev, zoom: prev.zoom * factor }));
    };

    el.addEventListener('wheel', onWheel, { passive: false });
    return () => el.removeEventListener('wheel', onWheel);
  }, [stopAutoSpinOnInteraction, updateCamera]);

  const handleWebPointerDown = useCallback((e: React.PointerEvent<HTMLDivElement>) => {
    stopAutoSpinOnInteraction();
    e.currentTarget.setPointerCapture?.(e.pointerId);
    pointersRef.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
    const pts = [...pointersRef.current.values()];
    if (pts.length === 2) {
      dragMetaRef.current.pinchDist = Math.hypot(pts[1].x - pts[0].x, pts[1].y - pts[0].y);
      dragMetaRef.current.moved = 99;
    } else if (pts.length === 1) {
      dragMetaRef.current = { active: true, moved: 0, lastX: e.clientX, lastY: e.clientY, pinchDist: null };
    }
  }, [stopAutoSpinOnInteraction]);

  const handleWebPointerMove = useCallback((e: React.PointerEvent<HTMLDivElement>) => {
    if (!pointersRef.current.has(e.pointerId)) {
      // Hover feedback on cluster cores
      const rect = e.currentTarget.getBoundingClientRect();
      const hit = hitTestPanorama3D(frameRef.current, e.clientX - rect.left, e.clientY - rect.top);
      setHoveredClusterId(hit?.kind === 'cluster' ? hit.cluster.id : null);
      return;
    }
    pointersRef.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
    const pts = [...pointersRef.current.values()];
    if (pts.length === 2) {
      const dist = Math.hypot(pts[1].x - pts[0].x, pts[1].y - pts[0].y);
      const prevDist = dragMetaRef.current.pinchDist;
      if (prevDist && prevDist > 10 && dist > 10) {
        updateCamera(prev => ({ ...prev, zoom: prev.zoom * (dist / prevDist) }));
      }
      dragMetaRef.current.pinchDist = dist;
      dragMetaRef.current.moved = 99;
      return;
    }
    if (!dragMetaRef.current.active) return;
    const dx = e.clientX - dragMetaRef.current.lastX;
    const dy = e.clientY - dragMetaRef.current.lastY;
    dragMetaRef.current.lastX = e.clientX;
    dragMetaRef.current.lastY = e.clientY;
    dragMetaRef.current.moved += Math.hypot(dx, dy);
    if (Math.abs(dx) > 0.1 || Math.abs(dy) > 0.1) {
      updateCamera(prev => ({
        ...prev,
        yaw: prev.yaw + dx * 0.0062,
        pitch: prev.pitch + dy * 0.0052,
      }));
    }
  }, [updateCamera]);

  const handleWebPointerUp = useCallback((e: React.PointerEvent<HTMLDivElement>) => {
    const wasTap = pointersRef.current.size === 1 && dragMetaRef.current.active && dragMetaRef.current.moved < 6;
    pointersRef.current.delete(e.pointerId);
    if (pointersRef.current.size < 2) dragMetaRef.current.pinchDist = null;
    if (pointersRef.current.size === 0) dragMetaRef.current.active = false;
    if (wasTap) {
      const rect = e.currentTarget.getBoundingClientRect();
      dispatchStageTap(e.clientX - rect.left, e.clientY - rect.top);
    }
  }, [dispatchStageTap]);

  // 8. Native PanResponder (single-finger 360° drag + two-finger pinch zoom + tap hit-test)
  const nativeGestureRef = useRef<{ lastDx: number; lastDy: number; pinchDist: number | null; moved: number }>({
    lastDx: 0, lastDy: 0, pinchDist: null, moved: 0,
  });
  const panResponder = useMemo(
    () => PanResponder.create({
      onStartShouldSetPanResponder: () => Platform.OS !== 'web',
      onMoveShouldSetPanResponder: () => Platform.OS !== 'web',
      onPanResponderGrant: () => {
        stopAutoSpinOnInteraction();
        nativeGestureRef.current = { lastDx: 0, lastDy: 0, pinchDist: null, moved: 0 };
      },
      onPanResponderMove: (evt, gs) => {
        const touches = evt.nativeEvent.touches;
        if (touches && touches.length >= 2) {
          const d = Math.hypot(touches[1].pageX - touches[0].pageX, touches[1].pageY - touches[0].pageY);
          const prev = nativeGestureRef.current.pinchDist;
          if (prev && prev > 10 && d > 10) {
            updateCamera(c => ({ ...c, zoom: c.zoom * (d / prev) }));
          }
          nativeGestureRef.current.pinchDist = d;
          nativeGestureRef.current.moved = 99;
          return;
        }
        const dx = gs.dx - nativeGestureRef.current.lastDx;
        const dy = gs.dy - nativeGestureRef.current.lastDy;
        nativeGestureRef.current.lastDx = gs.dx;
        nativeGestureRef.current.lastDy = gs.dy;
        nativeGestureRef.current.moved += Math.hypot(dx, dy);
        updateCamera(c => ({
          ...c,
          yaw: c.yaw + dx * 0.0068,
          pitch: c.pitch + dy * 0.0056,
        }));
      },
      onPanResponderRelease: evt => {
        if (nativeGestureRef.current.moved < 8) {
          const { locationX, locationY } = evt.nativeEvent;
          if (Number.isFinite(locationX) && Number.isFinite(locationY)) {
            dispatchStageTap(locationX, locationY);
          }
        }
        nativeGestureRef.current.pinchDist = null;
      },
    }),
    [dispatchStageTap, stopAutoSpinOnInteraction, updateCamera],
  );

  const handleSwap = useCallback(() => {
    if (onSwapPair) onSwapPair();
    else setSelection(swapPanoramaSelection(selection));
  }, [onSwapPair, selection, setSelection]);

  const handleResetView = useCallback(() => {
    stopAutoSpinOnInteraction();
    updateCamera(PANORAMA_3D_HOME_CAMERA);
  }, [stopAutoSpinOnInteraction, updateCamera]);

  const handleZoomStep = useCallback((factor: number) => {
    stopAutoSpinOnInteraction();
    updateCamera(prev => ({ ...prev, zoom: prev.zoom * factor }));
  }, [stopAutoSpinOnInteraction, updateCamera]);

  const filters: ReadonlyArray<{ id: PanoramaStatusFilter; label: string; dot?: string }> = [
    { id: 'all', label: t('studio.panoramaFilterAll') },
    { id: 'working', label: t('studio.panoramaFilterWorking'), dot: C.starWorking },
    { id: 'fault', label: t('studio.panoramaFilterFault'), dot: C.starFault },
  ];

  const compactBar = width < 820;
  const narrow = width < 640;
  const hasSearchOrFilter = searchQuery.trim().length > 0 || statusFilter !== 'all';
  const ungroupedCluster = useMemo(() => scene.clusters.find(c => c.isUngrouped) ?? null, [scene.clusters]);
  const clusterMap = useMemo(() => new Map(scene.clusters.map(c => [c.id, c])), [scene.clusters]);
  const starProjById = useMemo(() => new Map(frame.stars.map(ps => [ps.star.nodeId, ps])), [frame.stars]);

  return (
    <View
      testID="studio-panorama-canvas"
      style={{
        position: 'relative',
        flex: propH === undefined ? 1 : undefined,
        width: propW ?? '100%',
        height: propH ?? '100%',
        minHeight: 320,
        backgroundColor: PANORAMA_3D_BG,
        overflow: 'hidden',
      }}
      onLayout={e => {
        if (propW !== undefined && propH !== undefined) return;
        const { width: w, height: h } = e.nativeEvent.layout;
        if (w > 0 && h > 0 && (Math.abs(w - measured.width) > 1 || Math.abs(h - measured.height) > 1)) {
          setMeasured({ width: w, height: h });
        }
      }}
    >
      {/* Interactive 3D Stage: 60fps HTML5 Canvas on Web/Desktop, SVG fallback on Native */}
      {Platform.OS === 'web' ? (
        <div
          ref={webContainerRef}
          data-testid="panorama-stage-hit"
          onPointerDown={handleWebPointerDown}
          onPointerMove={handleWebPointerMove}
          onPointerUp={handleWebPointerUp}
          onPointerCancel={handleWebPointerUp}
          style={{
            position: 'absolute',
            left: 0,
            top: 0,
            right: 0,
            bottom: 0,
            touchAction: 'none',
            userSelect: 'none',
            cursor: hoveredClusterId ? 'pointer' : 'grab',
          }}
        >
          <canvas
            ref={webCanvasRef}
            data-testid="panorama-3d-canvas"
            style={{ display: 'block', width: frame.width, height: frame.height }}
          />
        </div>
      ) : (
        <View
          testID="panorama-stage-hit"
          {...panResponder.panHandlers}
          style={{ position: 'absolute', left: 0, top: 0, right: 0, bottom: 0 }}
        >
          <Svg width={frame.width} height={frame.height} viewBox={`0 0 ${frame.width} ${frame.height}`}>
            <Defs>
              <RadialGradient id={`bg3d-${uid}`} cx="50%" cy="50%" r="70%">
                <Stop offset="0%" stopColor={PANORAMA_3D_BG_CENTER} stopOpacity="1" />
                <Stop offset="100%" stopColor={PANORAMA_3D_BG} stopOpacity="1" />
              </RadialGradient>
            </Defs>
            <Rect x={0} y={0} width={frame.width} height={frame.height} fill={`url(#bg3d-${uid})`} />
            {frame.domains.map(dom => (
              <Ellipse
                key={`dom-${dom.domain.id}`}
                cx={dom.cx}
                cy={dom.cy}
                rx={dom.rx}
                ry={dom.ry}
                fill={dom.domain.tintHex}
                opacity={focusActive ? 0.04 : 0.08}
              />
            ))}
            {frame.arcs.map(arc => {
              const col = arc.kind === 'delivery' ? C.flowDelivery : C.flowDispatch;
              return (
                <G key={`arc-${arc.id}`} opacity={focusActive ? 0.35 : 0.85}>
                  <Path d={arc.pathD} fill="none" stroke={col} strokeWidth={1.4} />
                  <Circle cx={arc.pulsePos.x} cy={arc.pulsePos.y} r={3.5} fill="#FFFFFF" />
                </G>
              );
            })}
            {frame.stars.map(ps => {
              const s = ps.star;
              const hot = selection.nodeAId === s.nodeId || selection.nodeBId === s.nodeId || (focusActive && highlightedNodeIds.has(s.nodeId));
              const dim = focusActive && !hot;
              return (
                <Circle
                  key={s.nodeId}
                  cx={ps.x}
                  cy={ps.y}
                  r={hot ? ps.r * 1.35 : ps.r}
                  fill={starFill(s.visualStatus, s.tintHex, s.isUngrouped)}
                  opacity={dim ? ps.opacity * 0.2 : ps.opacity}
                />
              );
            })}
            {frame.clusters.filter(pc => !pc.cluster.isUngrouped).map(pc => (
              <G key={`core-${pc.cluster.id}`}>
                <Circle cx={pc.x} cy={pc.y} r={pc.coreRadius * 1.45} fill={pc.cluster.tintHex} opacity={0.25} />
                <Circle cx={pc.x} cy={pc.y} r={pc.coreRadius * 0.72} fill="#F5F9FF" opacity={0.92} />
              </G>
            ))}
            {frame.labels.map(lbl => (
              <Line
                key={`tk-${lbl.clusterId}`}
                x1={lbl.anchorX}
                y1={lbl.anchorY}
                x2={lbl.x + lbl.width / 2}
                y2={lbl.y + lbl.height / 2}
                stroke={lbl.tintHex}
                strokeWidth={0.8}
                opacity={0.22}
              />
            ))}
          </Svg>
        </View>
      )}

      {/* Parent domain subtle captions (TMAI · 215, 其他 · 46) — non-blocking */}
      <View pointerEvents="none" style={{ position: 'absolute', left: 0, top: 0, width: frame.width, height: frame.height }}>
        {frame.domains.filter(d => d.showLabel).map(dom => (
          <View
            key={`dom-lbl-${dom.domain.id}`}
            testID={`panorama-domain-badge-${dom.domain.id}`}
            {...(Platform.OS === 'web'
              ? ({ dataSet: { modelW: String(dom.labelWidth), modelH: String(dom.labelHeight) } } as object)
              : null)}
            style={{
              position: 'absolute',
              left: dom.labelX,
              top: dom.labelY,
              maxWidth: dom.labelWidth,
              flexDirection: 'row',
              alignItems: 'center',
              gap: 5,
              paddingHorizontal: 7,
              paddingVertical: 2,
              borderRadius: radius.pill,
              backgroundColor: 'rgba(11, 18, 34, 0.72)',
              borderWidth: 1,
              borderColor: hexToRgba(dom.domain.tintHex, 0.28),
            }}
          >
            <View style={{ width: 5, height: 5, borderRadius: radius.pill, backgroundColor: dom.domain.tintHex, flexShrink: 0 }} />
            <Text style={{ fontSize: 10, lineHeight: 14, fontWeight: '500', color: '#B7CAE6' }} numberOfLines={1}>
              {t('studio.panoramaDomainBadge', { name: dom.domain.name, count: dom.domain.totalCount })}
            </Text>
          </View>
        ))}
      </View>

      {/* Screen-facing crisp team labels (rendered ABOVE arcs; long names wrap to 2 lines with protected count pill) */}
      <View pointerEvents="box-none" style={{ position: 'absolute', left: 0, top: 0, width: frame.width, height: frame.height }}>
        {frame.labels.map(lbl => {
          const cluster = clusterMap.get(lbl.clusterId);
          if (!cluster) return null;
          const projCluster = frame.clusters.find(c => c.cluster.id === lbl.clusterId);
          const hot = hoveredClusterId === lbl.clusterId || (focusActive && highlightedClusterIds.has(lbl.clusterId));
          const dim = focusActive && !hot;
          return (
            <Pressable
              key={`lbl-${lbl.clusterId}`}
              testID={`panorama-team-label-${lbl.clusterId}`}
              accessibilityRole="button"
              accessibilityLabel={t('studio.panoramaTeamHoverHint', { name: lbl.name, count: lbl.count })}
              {...(Platform.OS === 'web'
                ? ({
                    dataSet: {
                      coreX: String(Math.round(lbl.anchorX)),
                      coreY: String(Math.round(lbl.anchorY)),
                      coreR: String(Number((projCluster?.coreRadius ?? 10).toFixed(2))),
                      modelW: String(lbl.width),
                      modelH: String(lbl.height),
                    },
                  } as object)
                : null)}
              onHoverIn={() => setHoveredClusterId(lbl.clusterId)}
              onHoverOut={() => setHoveredClusterId(cur => (cur === lbl.clusterId ? null : cur))}
              onPress={() => {
                stopAutoSpinOnInteraction();
                if (onSelectTeam) onSelectTeam(clusterToTeamDisc(cluster, { x: lbl.anchorX, y: lbl.anchorY }));
                else setHoveredClusterId(cur => (cur === lbl.clusterId ? null : lbl.clusterId));
              }}
              style={{
                position: 'absolute',
                left: lbl.x,
                top: lbl.y,
                maxWidth: lbl.width,
                flexDirection: 'row',
                alignItems: 'center',
                gap: 5,
                paddingHorizontal: 8,
                paddingVertical: 4,
                borderRadius: radius.control,
                backgroundColor: hot ? 'rgba(18, 34, 64, 0.94)' : 'rgba(10, 16, 30, 0.86)',
                borderWidth: 1,
                borderColor: hot ? C.starFocusRing : hexToRgba(lbl.tintHex, 0.42),
                opacity: dim ? 0.34 : 1,
                ...(Platform.OS === 'web' ? ({ cursor: 'pointer' } as object) : null),
              }}
            >
              <View style={{ width: 6, height: 6, borderRadius: radius.pill, backgroundColor: lbl.tintHex, flexShrink: 0 }} />
              <Text
                numberOfLines={2}
                style={{
                  fontSize: 11,
                  lineHeight: 14,
                  fontWeight: '600',
                  color: '#F3F7FF',
                  flexShrink: 1,
                }}
              >
                {lbl.name}
              </Text>
              <View
                style={{
                  paddingHorizontal: 5,
                  paddingVertical: 1,
                  borderRadius: radius.pill,
                  backgroundColor: hexToRgba(lbl.tintHex, 0.22),
                  flexShrink: 0,
                }}
              >
                <Text style={{ fontSize: 10.5, lineHeight: 14, fontWeight: '600', color: '#E8F2FF' }}>
                  {lbl.count}
                </Text>
              </View>
            </Pressable>
          );
        })}

        {/* Search & A/B selected star callout badges */}
        {calloutStars.map(s => {
          const ps = starProjById.get(s.nodeId);
          if (!ps) return null;
          const isB = selection.nodeBId === s.nodeId;
          const prefix = selection.nodeAId === s.nodeId ? 'A · ' : isB ? 'B · ' : '';
          const left = Math.max(frame.safe.left, Math.min(frame.safe.right - 136, ps.x + 12));
          const top = Math.max(frame.safe.top, Math.min(frame.safe.bottom - 24, ps.y - 24));
          return (
            <View
              key={`callout-${s.nodeId}`}
              testID={`panorama-star-callout-${s.nodeId}`}
              pointerEvents="none"
              style={{
                position: 'absolute',
                left,
                top,
                maxWidth: 152,
                paddingHorizontal: 7,
                paddingVertical: 2,
                borderRadius: radius.mark,
                backgroundColor: 'rgba(9, 17, 34, 0.94)',
                borderWidth: 1,
                borderColor: isB ? C.flowDelivery : C.starFocusRing,
              }}
            >
              <Text numberOfLines={1} style={{ fontSize: 10.5, fontWeight: '600', color: '#F4F8FF' }}>
                {`${prefix}${s.displayName}`}
              </Text>
            </View>
          );
        })}
      </View>

      {/* Minimalist floating top bar: search + status filters + match badge */}
      <View
        testID="panorama-topbar"
        pointerEvents="box-none"
        style={{
          position: 'absolute',
          top: 12,
          left: 12,
          right: 12,
          flexDirection: 'row',
          alignItems: 'center',
          justifyContent: 'flex-end',
          gap: 8,
          flexWrap: 'wrap',
        }}
      >
        <View
          style={{
            flexDirection: 'row',
            alignItems: 'center',
            gap: 6,
            paddingHorizontal: 10,
            height: 32,
            borderRadius: radius.pill,
            backgroundColor: C.barBg,
            borderWidth: 1,
            borderColor: searchQuery.trim() ? C.pillActiveBorder : C.barBorder,
            width: compactBar ? 148 : 204,
          }}
        >
          <Ionicons name="search-outline" size={14} color={C.textSecondary} />
          <TextInput
            testID="panorama-search-input"
            value={searchQuery}
            onChangeText={setSearchQuery}
            placeholder={t('studio.panoramaSearchPlaceholder')}
            placeholderTextColor={C.textMuted}
            style={{ flex: 1, color: C.textPrimary, fontSize: 12, paddingVertical: 0, outlineStyle: 'none' } as object}
          />
          {searchQuery.length > 0 && (
            <Pressable testID="panorama-search-clear" accessibilityRole="button" onPress={() => setSearchQuery('')}>
              <Ionicons name="close-circle" size={14} color={C.textSecondary} />
            </Pressable>
          )}
        </View>

        <View
          testID="panorama-status-filters"
          style={{
            flexDirection: 'row',
            alignItems: 'center',
            gap: 2,
            padding: 3,
            height: 32,
            borderRadius: radius.pill,
            backgroundColor: C.barBg,
            borderWidth: 1,
            borderColor: C.barBorder,
          }}
        >
          {filters.map(f => {
            const active = statusFilter === f.id;
            return (
              <Pressable
                key={f.id}
                testID={`panorama-filter-${f.id}`}
                accessibilityRole="button"
                accessibilityState={{ selected: active }}
                onPress={() => setStatusFilter(f.id)}
                style={{
                  flexDirection: 'row',
                  alignItems: 'center',
                  gap: 5,
                  height: 24,
                  paddingHorizontal: 9,
                  borderRadius: radius.pill,
                  backgroundColor: active ? C.pillActiveBg : 'transparent',
                  borderWidth: active ? 1 : 0,
                  borderColor: active ? C.pillActiveBorder : 'transparent',
                }}
              >
                {f.dot && <View style={{ width: 6, height: 6, borderRadius: radius.pill, backgroundColor: f.dot }} />}
                <Text style={{ fontSize: 11.5, fontWeight: active ? '600' : '500', color: active ? C.textPrimary : C.textSecondary }}>
                  {f.label}
                </Text>
              </Pressable>
            );
          })}
        </View>

        {!compactBar && (
          <View
            testID="panorama-scope-pill"
            style={{
              flexDirection: 'row',
              alignItems: 'center',
              gap: 7,
              height: 32,
              paddingHorizontal: 11,
              borderRadius: radius.pill,
              backgroundColor: C.barBg,
              borderWidth: 1,
              borderColor: C.barBorder,
            }}
          >
            <View style={{ width: 6, height: 6, borderRadius: radius.pill, backgroundColor: C.hubGoldArc }} />
            <Text style={{ fontSize: 12, fontWeight: '600', color: C.textPrimary }}>
              {t('studio.panoramaHubSubtitle', { count: scene.stats.total })}
            </Text>
          </View>
        )}
      </View>

      {/* Bottom bar: ungrouped distant nebula pill (left) + 3D camera controls (right) */}
      <View
        testID="panorama-3d-controls"
        pointerEvents="box-none"
        style={{
          position: 'absolute',
          left: 12,
          right: 12,
          bottom: narrow ? 12 : 14,
          flexDirection: 'row',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: 8,
          flexWrap: 'wrap',
        }}
      >
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, flexShrink: 1 }}>
          {ungroupedCluster ? (
            <Pressable
              testID="panorama-ungrouped-pill"
              accessibilityRole="button"
              onPress={() => {
                stopAutoSpinOnInteraction();
                setHoveredClusterId(cur => (cur === ungroupedCluster.id ? null : ungroupedCluster.id));
              }}
              style={{
                flexDirection: 'row',
                alignItems: 'center',
                gap: 5,
                height: 30,
                paddingHorizontal: 10,
                borderRadius: radius.pill,
                backgroundColor: hoveredClusterId === ungroupedCluster.id ? C.pillActiveBg : 'rgba(11, 18, 34, 0.84)',
                borderWidth: 1,
                borderColor: hoveredClusterId === ungroupedCluster.id ? C.pillActiveBorder : 'rgba(100, 116, 139, 0.42)',
              }}
            >
              <View style={{ width: 6, height: 6, borderRadius: radius.pill, backgroundColor: '#7E93B3' }} />
              <Text style={{ fontSize: 11.5, fontWeight: '500', color: '#B2C2DA' }}>
                {t('studio.panoramaUngroupedChip', { label: ungroupedCluster.name, count: ungroupedCluster.count })}
              </Text>
            </Pressable>
          ) : null}

          {hasSearchOrFilter ? (
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6, height: 30, paddingHorizontal: 10, borderRadius: radius.pill, backgroundColor: C.barBg, borderWidth: 1, borderColor: C.barBorder }}>
              <Text testID="panorama-match-count" style={{ fontSize: 11.5, color: baseFocus.matchedCount > 0 ? C.textPrimary : C.starFault, fontWeight: '500' }}>
                {baseFocus.matchedCount > 0
                  ? t('studio.panoramaMatches', { count: baseFocus.matchedCount })
                  : t('studio.panoramaNoMatches')}
              </Text>
              <Pressable
                testID="panorama-clear-filters"
                accessibilityRole="button"
                onPress={() => { setSearchQuery(''); setStatusFilter('all'); }}
              >
                <Text style={{ fontSize: 11, fontWeight: '600', color: C.starFocusRing }}>
                  {t('studio.panoramaClearFilters')}
                </Text>
              </Pressable>
            </View>
          ) : !compactBar ? (
            <Text style={{ fontSize: 11, color: '#7D92B2' }}>
              {t('studio.panoramaDragHint')}
            </Text>
          ) : null}
        </View>

        <View
          style={{
            flexDirection: 'row',
            alignItems: 'center',
            gap: 4,
            padding: 3,
            borderRadius: radius.pill,
            backgroundColor: C.barBg,
            borderWidth: 1,
            borderColor: C.barBorder,
          }}
        >
          <Pressable
            testID="panorama-spin-toggle"
            accessibilityRole="button"
            accessibilityLabel={autoSpin ? t('studio.panoramaSpinPause') : t('studio.panoramaSpinResume')}
            onPress={() => setAutoSpin(v => !v)}
            style={{
              flexDirection: 'row',
              alignItems: 'center',
              gap: 4,
              height: 26,
              paddingHorizontal: 8,
              borderRadius: radius.pill,
              backgroundColor: autoSpin ? C.pillActiveBg : 'transparent',
            }}
          >
            <Ionicons name={autoSpin ? 'pause-outline' : 'play-outline'} size={13} color={autoSpin ? C.starFocusRing : C.textSecondary} />
            {!narrow ? (
              <Text style={{ fontSize: 11, fontWeight: '500', color: autoSpin ? C.textPrimary : C.textSecondary }}>
                {autoSpin ? t('studio.panoramaSpinPause') : t('studio.panoramaSpinResume')}
              </Text>
            ) : null}
          </Pressable>

          <Pressable
            testID="panorama-zoom-out"
            accessibilityRole="button"
            accessibilityLabel={t('studio.panoramaZoomOut')}
            onPress={() => handleZoomStep(0.84)}
            style={{ width: 26, height: 26, borderRadius: radius.pill, alignItems: 'center', justifyContent: 'center' }}
          >
            <Ionicons name="remove-outline" size={14} color={C.textSecondary} />
          </Pressable>

          <Text testID="panorama-zoom-readout" style={{ fontSize: 11, fontWeight: '600', color: C.textSecondary, minWidth: 32, textAlign: 'center' }}>
            {`${camera.zoom.toFixed(1)}×`}
          </Text>

          <Pressable
            testID="panorama-zoom-in"
            accessibilityRole="button"
            accessibilityLabel={t('studio.panoramaZoomIn')}
            onPress={() => handleZoomStep(1.18)}
            style={{ width: 26, height: 26, borderRadius: radius.pill, alignItems: 'center', justifyContent: 'center' }}
          >
            <Ionicons name="add-outline" size={14} color={C.textSecondary} />
          </Pressable>

          <Pressable
            testID="panorama-reset-view"
            accessibilityRole="button"
            accessibilityLabel={t('studio.panoramaResetView')}
            onPress={handleResetView}
            style={{
              flexDirection: 'row',
              alignItems: 'center',
              gap: 4,
              height: 26,
              paddingHorizontal: 8,
              borderRadius: radius.pill,
              backgroundColor: 'rgba(255, 255, 255, 0.06)',
            }}
          >
            <Ionicons name="locate-outline" size={13} color={C.textPrimary} />
            <Text style={{ fontSize: 11, fontWeight: '600', color: C.textPrimary }}>
              {t('studio.panoramaResetView')}
            </Text>
          </Pressable>
        </View>
      </View>

      {/* Hint pill when Star A is selected and waiting for Star B */}
      {selection.nodeAId && !selection.nodeBId && (
        <View
          testID="panorama-pair-hint"
          pointerEvents="none"
          style={{
            position: 'absolute',
            top: 52,
            right: 14,
            paddingHorizontal: 10,
            paddingVertical: 5,
            borderRadius: radius.pill,
            backgroundColor: C.barBg,
            borderWidth: 1,
            borderColor: C.pillActiveBorder,
          }}
        >
          <Text style={{ fontSize: 11.5, color: C.textPrimary, fontWeight: '500' }}>
            {t('studio.pairHintSelectB', {
              name: scene.stars.find(s => s.nodeId === selection.nodeAId)?.displayName ?? selection.nodeAId,
            })}
          </Text>
        </View>
      )}

      {/* Right-hand A<->B pair detail + live Hub read-only permission card */}
      {pairSummary ? (
        <View style={{ position: 'absolute', top: 54, right: 14, bottom: 58, justifyContent: 'flex-start' }} pointerEvents="box-none">
          <StudioPanoramaPairCard
            summary={pairSummary}
            permissionState={permissionState}
            onSwap={handleSwap}
            onClose={() => setSelection(EMPTY_PANORAMA_SELECTION)}
          />
        </View>
      ) : null}
    </View>
  );
});

export default StudioPanoramaCanvas;
