// #6426 — Studio v4 Unified Observatory Prototype:
//   1. Organic Continuous Galactic Starfield (eliminates segregated block/island borders; homologous
//      low-saturation deep-space starlight + subtle far-field cosmetic stardust + cross-dept arcs).
//   2. Hover / Touch-Move Floating Highlight (~38% gentle background dimming) + Frosted-Glass Summary Float-Card.
//   3. Click 450ms Cubic Ease-Out Fly-In + Continuous 3-Stage Semantic Zoom (Out -> Mid -> In)
//      + Right/Bottom Department Detail Drawer (Esc / click empty space / "Back to cosmos" smoothly returns).
import { studioCardContacts } from './studio-chat';
import { STUDIO_CALL_ACTION_GAP, STUDIO_CALL_TOUCH_TARGET } from './studio-layout';
import { isAndroidLike } from './wide-layout';
import { useStudioPalette } from './studio-appearance';
import { STUDIO_DAY, type StudioPalette } from './studio-palette';
import { headingToTeamCard, panoramaControls, teamCardPosition, zoomPanoramaAt, pinchPair, wheelZoomFactor, type StudioPinch } from './studio-zoom';
import { memo, type ReactNode, type Ref, useCallback, useEffect, useLayoutEffect, useImperativeHandle, useMemo, useRef, useState } from 'react';
import { Platform, Pressable, ScrollView, View, useWindowDimensions } from 'react-native';
import Svg, { Circle, ClipPath, Defs, G, Line, Path, RadialGradient, Rect, Stop, Text as SvgText } from 'react-native-svg';
import { Ionicons } from './icons';
import { studioEscape } from './studio-focus';
import { StudioMiniPortrait, StudioPersonMark, StudioPortrait } from './StudioPersonMark';
import { StudioHandoffLine } from './StudioHandoffLine';
import { studioReadingFont } from './studio-typography';
import { useTranslation } from './i18n-react';
import { buildStudioHandoffFeed, FLOW_LABELS } from './studio-hud-board-model';
import { studioStreamLabel } from './i18n-studio';
import type { OrgLiveFlowEdge, OrgLiveFlowEvent } from './org-live-flow';
import type { OrgData } from './org-model';
import { parseStudioGradeRank, type StudioMember, type StudioRequirementItem } from './studio-model';
import { compactFooterCenter, featuredExchange, exchangeHeadline, exchangePosition, exchangeLabels, inspectableRoutes, visibleExchangeRoutes, routeAt, pairFrame, stoppedTransfers } from './studio-exchange';
import { StudioExchange } from './StudioExchange';
import StudioPanoramaPairCard from './StudioPanoramaPairCard';
import {
  PANORAMA_3D_HOME_CAMERA, PANORAMA_3D_ZOOM_MIN, PANORAMA_3D_ZOOM_MAX,
  PANORAMA_GRADE_RADIUS,
  buildPanorama3DScene,
  buildPanoramaClusterSummary,
  clampPanorama3DCamera,
  computeFlyInCameraForCluster,
  computeFocusCameraForStar,
  computePanorama3DFocus,
  hitTestPanorama3D,
  panoramaMotion,
  projectPanorama3DFrame,
  teamNodeToPanoramaDisc,
  type Panorama3DCamera,
  type Panorama3DFocusResult,
  type PanoramaClusterSummary,
  type PanoramaHomologousTint,
  type ProjectedArc3D,
  type ProjectedPanorama3DFrame,
} from './studio-panorama-3d';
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
  buildStudioPanoramaLayout,
  classifyPanoramaStatus,
  type PanoramaStarStatus,
  type PanoramaStatusFilter,
  type PanoramaTeamDisc,
} from './studio-panorama-model';
import { radius } from './theme';
import { Text, TextInput } from './ui-text';
import { glint, paintMovingTraces, illuminate, lightPhase, type Glint, type Trace } from './studio-starlight';
import { NIGHT_SKY, PAPER_SKY, STAGE_SKY, stageOpacity, PAPER_DOMAINS, paintBackdrop, paperGrid, paperTeams } from './studio-panorama-atlas';

const FLY_IN_DURATION_MS = 450;

export interface StudioPanoramaView { camera: Panorama3DCamera; team: string | null }
export interface StudioPanoramaNavigation {
  locate: (departmentId: string | null, nodeId?: string) => void;
  snapshot: () => StudioPanoramaView;
}
export interface StudioPanoramaCanvasProps {
  members: readonly StudioMember[];
  paused?: boolean;
  presenting?: boolean;
  orgData?: OrgData | null;
  liveFlowEvents?: readonly OrgLiveFlowEvent[];
  liveFlowEdges?: readonly OrgLiveFlowEdge[];
  requirements?: readonly StudioRequirementItem[];
  width?: number;
  height?: number;
  windowLabel?: string;
  initialHoveredTeamId?: string | null;
  initialStatusFilter?: PanoramaStatusFilter;
  initialSearchQuery?: string;
  searchQuery?: string;
  onSearchQueryChange?: (q: string) => void;
  navigationRef?: Ref<StudioPanoramaNavigation>;
  initialView?: StudioPanoramaView;
  statusFilter?: PanoramaStatusFilter;
  onStatusFilterChange?: (f: PanoramaStatusFilter) => void;
  selection?: PanoramaPairSelection;
  onSelectionChange?: (sel: PanoramaPairSelection) => void;
  permissionState?: PanoramaPermissionUiState;
  onSwapPair?: () => void;
  onSelectTeam?: (team: PanoramaTeamDisc) => void;
  onInspectMember?: (nodeId: string) => void;
  chatAliases?: ReadonlyMap<string, string>;
  onChat?: (nodeId: string) => void;
  canCallNode?: (nodeId: string) => boolean;
  activeCallNodeId?: string | null;
  onCallNode?: (nodeId: string) => void;
  onDismissInspector?: () => void;
  /** Wide Studio gives the team the same rail as the overview, outside the map. */
  workspace?: { docked: boolean; render: (map: ReactNode, team: ReactNode) => ReactNode };
}

type GlowSpriteKind = 'ice' | 'champagne' | 'periwinkle' | 'working' | 'idle' | 'fault';

let cachedGlowSprites: Record<GlowSpriteKind, HTMLCanvasElement> | null = null;

function getGlowSprites(): Record<GlowSpriteKind, HTMLCanvasElement> | null {
  if (Platform.OS !== 'web' || typeof document === 'undefined') return null;
  if (cachedGlowSprites) return cachedGlowSprites;

  const makeSprite = (inner: string, mid: string, outer: string): HTMLCanvasElement => {
    const cv = document.createElement('canvas');
    cv.width = 64;
    cv.height = 64;
    const gctx = cv.getContext('2d');
    if (gctx) {
      const grad = gctx.createRadialGradient(32, 32, 0.8, 32, 32, 31);
      grad.addColorStop(0, inner);
      grad.addColorStop(0.28, mid);
      grad.addColorStop(0.64, outer);
      grad.addColorStop(1, 'rgba(0, 0, 0, 0)');
      gctx.fillStyle = grad;
      gctx.fillRect(0, 0, 64, 64);
    }
    return cv;
  };

  cachedGlowSprites = {
    ice: makeSprite('#e7f2ffff', '#488aff80', '#2468f42a'),
    champagne: makeSprite('#eaeaffff', '#7f8dff77', '#5465e62a'),
    periwinkle: makeSprite('#e3f6ffff', '#53c2ff77', '#428ef424'),
    working: makeSprite('rgba(209, 250, 229, 0.96)', 'rgba(52, 211, 153, 0.46)', 'rgba(16, 185, 129, 0.10)'),
    idle: makeSprite('rgba(254, 243, 199, 0.94)', 'rgba(233, 176, 123, 0.42)', 'rgba(245, 158, 11, 0.09)'),
    fault: makeSprite('rgba(254, 226, 226, 0.96)', 'rgba(248, 113, 113, 0.45)', 'rgba(239, 68, 68, 0.10)'),
  };
  return cachedGlowSprites;
}

function starCoreColor(status: PanoramaStarStatus, tint: PanoramaHomologousTint, P: StudioPalette): string {
  if (P.mode === 'light') {
    if (status === 'working') return P.emeraldStrong;
    if (status === 'idle') return P.amberStrong;
    if (status === 'fault') return P.roseStrong;
    if (status === 'offline') return '#A8B2B6';
    return PAPER_DOMAINS[tint].ink;
  }
  if (status === 'working') return '#52E3B8';
  if (status === 'idle') return '#E8B57D';
  if (status === 'fault') return '#F3938D';
  if (status === 'offline') return '#576572';
  if (tint === 'champagne') return '#CEDAFF';
  if (tint === 'periwinkle') return '#C2ECFF';
  return '#CFE4FF';
}

function gradePillPalette(gradeRank: number, P: StudioPalette) {
  return gradeRank >= 3
    ? { bg: P.workspace.activeBg, border: P.workspace.activeBorder, text: P.workspace.accent }
    : { bg: P.insetBg, border: P.border, text: P.textSecondary };
}

function statusDotColor(status: PanoramaStarStatus, P: StudioPalette) {
  if (status === 'working') return P.emerald;
  if (status === 'idle') return P.amber;
  if (status === 'fault') return P.rose;
  if (status === 'offline') return P.textMuted;
  return P.blue;
}

// A constant image size keeps the image subtree intact through wheel
// and pinch gestures. Only the anchor transform moves on each frame.
const PHOTO_SIZE = 32;
const MapPhoto = memo(function MapPhoto({ alias, avatarUrl, status, highlight }: {
  alias: string; avatarUrl?: string | null; status: PanoramaStarStatus; highlight?: boolean;
}) {
  const P = useStudioPalette();
  const active = status === 'working' || status === 'fault';
  const ink = statusDotColor(status, P);
  return <>
    <StudioPortrait alias={alias} avatarUrl={avatarUrl} size={PHOTO_SIZE} />
    <View style={{ position: 'absolute', inset: highlight || active ? -1 : 0,
      borderRadius: radius.pill, borderWidth: highlight || active ? 2 : 1,
      borderColor: highlight ? P.amber : active ? ink : P.borderSubtle }} />
    {active && <View style={{ position: 'absolute', right: -1, bottom: -1, width: 9, height: 9,
      borderRadius: radius.pill, backgroundColor: ink, borderColor: P.cardBg, borderWidth: 1.5 }} />}
  </>;
});

function PanoramaPortraits({ portraits, selected, related, filtered }: {
  portraits: NonNullable<ProjectedPanorama3DFrame['portraits']>;
  selected?: ReadonlySet<string>;
  related?: ReadonlySet<string>;
  filtered?: ReadonlySet<string>;
}) {
  // Don't launch image work mid-gesture. Keep existing photos attached to
  // their live points and mount new ones in small groups once the map rests.
  const [visible, setVisible] = useState<ReadonlySet<string>>(() => new Set());
  const shown = useRef(visible);
  useEffect(() => {
    const ids = [...portraits.keys()].map(point => point.star.nodeId);
    const fresh = ids.filter(id => !shown.current.has(id));
    if (!fresh.length) return;
    const next = new Set(ids.filter(id => shown.current.has(id)));
    let raf: number | undefined;
    const reveal = () => {
      for (const id of fresh.splice(0, 6)) next.add(id);
      shown.current = new Set(next);
      setVisible(shown.current);
      if (fresh.length) raf = requestAnimationFrame(reveal);
    };
    const timer = setTimeout(reveal, 145);
    return () => {
      clearTimeout(timer);
      if (raf !== undefined) cancelAnimationFrame(raf);
    };
  }, [portraits]);

  return <>{Array.from(portraits, ([point, r]) => {
    const { star } = point;
    if (!visible.has(star.nodeId)) return null;
    const highlight = selected?.has(star.nodeId);
    const dim = !highlight && (related ? !related.has(star.nodeId) : filtered && !filtered.has(star.nodeId));
    const photo = <MapPhoto alias={star.alias} avatarUrl={star.avatarUrl} status={star.visualStatus} highlight={highlight} />;
    const x = point.x - PHOTO_SIZE / 2;
    const y = point.y - PHOTO_SIZE / 2;
    const scale = 2 * r / PHOTO_SIZE;
    const opacity = dim ? .2 : star.visualStatus === 'offline' ? .58 : 1;
    return Platform.OS === 'web' ? (
      <div key={star.nodeId} data-testid="panorama-portrait" aria-hidden="true" style={{
        position: 'absolute', pointerEvents: 'none', left: 0, top: 0, opacity,
        transform: `translate(${x}px,${y}px) scale(${scale})`,
      }}>{photo}</div>
    ) : (
      <View key={star.nodeId} testID="panorama-portrait" pointerEvents="none" aria-hidden style={{
        position: 'absolute', left: x, top: y, opacity, transform: [{ scale }],
      }}>{photo}</View>
    );
  })}</>;
}

function easeOutCubic(t: number): number {
  const c = Math.max(0, Math.min(1, t));
  return 1 - Math.pow(1 - c, 3);
}

function drawRoundedRect(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number,
): void {
  const rr = Math.min(r, w * 0.5, h * 0.5);
  ctx.beginPath();
  ctx.moveTo(x + rr, y);
  ctx.arcTo(x + w, y, x + w, y + h, rr);
  ctx.arcTo(x + w, y + h, x, y + h, rr);
  ctx.arcTo(x, y + h, x, y, rr);
  ctx.arcTo(x, y, x + w, y, rr);
  ctx.closePath();
}

// Ground the handoff at both employees. The flares remain behind the
// grade/status marks and text. There is no beacon for a stopped route.
function drawAnchors(ctx: CanvasRenderingContext2D, arc: ProjectedArc3D, rgb: string, day: boolean, strength: number) {
  const start = arc.points[0], end = arc.points[arc.points.length - 1];
  const span = Math.hypot(start.x - end.x, start.y - end.y);
  if (span < 42) return;
  ctx.save();
  ctx.globalAlpha = strength;
  for (const p of [start, end]) {
    const r = Math.min(day ? 14 : 20, span * .21);
    const pool = ctx.createRadialGradient(p.x, p.y, 0, p.x, p.y, r);
    pool.addColorStop(0, day ? '#FFFFFF' : '#FFF3D4');
    pool.addColorStop(.28, `rgba(${rgb}, ${day ? .24 : .42})`);
    pool.addColorStop(1, `rgba(${rgb}, 0)`);
    ctx.fillStyle = pool;
    ctx.fillRect(p.x - r, p.y - r, r * 2, r * 2);
  }
  ctx.restore();
}

function renderObservatoryCanvas2D(
  ctx: CanvasRenderingContext2D,
  frame: ProjectedPanorama3DFrame,
  opts: {
    palette: StudioPalette;
    presenting: boolean;
    dpr: number;
    hoveredTeamId: string | null;
    activeDrawerTeamId: string | null;
    focusedMemberId: string | null;
    baseFocus: Panorama3DFocusResult;
    selection: PanoramaPairSelection;
    selRelatedNodeIds: ReadonlySet<string>;
    moving: boolean;
    reviewing: boolean;
    featuredEdgeId?: string;
    stopped: ReadonlySet<string>;
    selActive: boolean;
  },
) {
  const P = opts.palette;
  const day = P.mode === 'light';
  const lights: Glint[] = [];
  const traces: Trace[] = [];
  const { width, height } = frame;
  const {
    dpr,
    hoveredTeamId,
    activeDrawerTeamId,
    focusedMemberId,
    baseFocus,
    selection,
    selRelatedNodeIds,
    selActive,
  } = opts;

  ctx.save();
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.clearRect(0, 0, width, height);

  const onStage = opts.presenting && !day;
  const overview = opts.presenting && frame.zoomStage === 'out';
  paintBackdrop(ctx, frame, day, opts.moving, onStage ? STAGE_SKY : P.sky);

  // Subpixel grains are deliberately fainter and smaller than the
  // dimmest node. They share the perspective of the distant dust.
  for (const ad of day || opts.moving ? [] : frame.ambientDust) {
    if (ad.alpha <= 0.008) continue;
    ctx.fillStyle = `rgba(190, 204, 219, ${ad.alpha.toFixed(3)})`;
    ctx.beginPath();
    ctx.arc(ad.x, ad.y, ad.r, 0, Math.PI * 2);
    ctx.fill();
    for (let j = 1; j <= 4; j++) {
      const angle = (ad.r * 51 + j) * 2.4;
      ctx.fillRect(ad.x + Math.cos(angle) * 22 * j, ad.y + Math.sin(angle) * 17 * j, 0.8, 0.8);
    }
  }

  // Restrained single-system hover ("其他不用highlight"): gently focus ONLY the hovered star-system itself
  // without lighting up other star-systems/parent nodes/extra lines or applying heavy dimming contrast.
  const isHoverHighlight = !selActive && baseFocus.isHoverOnly;
  const isFilterHighlight = !selActive && baseFocus.active && !baseFocus.isHoverOnly;
  const pairActive = selActive && !!selection.nodeBId;
  const nonMatchDim = pairActive ? (day ? .68 : .60) : selActive || isFilterHighlight ? (day ? .38 : .20) : isHoverHighlight ? .92 : 1;

  // Soft celestial spotlight halo localized strictly behind the single hovered or flown-in star-system
  const spotlightTeamId = hoveredTeamId ?? activeDrawerTeamId;
  if (spotlightTeamId) {
    const spotTeam = frame.teams.find(t => t.team.id === spotlightTeamId);
    if (spotTeam) {
      const isHoverSpot = hoveredTeamId === spotlightTeamId;
      const haloR = Math.max(38, spotTeam.r * (isHoverSpot ? 1.24 : 1.45));
      const hg = ctx.createRadialGradient(spotTeam.x, spotTeam.y, 2, spotTeam.x, spotTeam.y, haloR);
      const peak = isHoverSpot ? 0.105 : 0.085;
      hg.addColorStop(0, `rgba(151, 186, 196, ${peak})`);
      hg.addColorStop(0.52, `rgba(70, 138, 250, ${(peak * 0.32).toFixed(3)})`);
      hg.addColorStop(1, 'rgba(70, 138, 250, 0)');
      ctx.fillStyle = hg;
      ctx.beginPath();
      ctx.arc(spotTeam.x, spotTeam.y, haloR, 0, Math.PI * 2);
      ctx.fill();
    }
  }

  // Reserve the same negative space for static and animated routes.
  // The layout guarantees disjoint rectangles, so even-odd has no islands.
  const mask = frame.labelBoxes?.length && typeof Path2D !== 'undefined' ? new Path2D() : undefined;
  if (mask && frame.labelBoxes) {
    mask.rect(0, 0, width, height);
    for (const { x, y, w, h } of frame.labelBoxes) mask.rect(x - w / 2, y - h / 2, w, h);
    ctx.save();
    ctx.clip(mask, 'evenodd');
  }

  // 3. Downward commander hierarchy threads (D4 -> D3 -> D2) — calm & steady on hover (no extra line highlight)
  ctx.lineCap = 'round';
  for (const he of day ? [] : frame.hierarchyEdges) {
    const inFocusSubtree =
      frame.focusedSubtreeTeamIds.size > 0
      && (frame.focusedSubtreeTeamIds.has(he.toTeamId) || frame.focusedSubtreeTeamIds.has(he.fromTeamId));
    let alpha = overview ? Math.min(.46, he.alpha * 1.72) : he.alpha;
    if (selActive || isFilterHighlight) alpha *= pairActive ? .74 : .25;
    else if (inFocusSubtree && frame.lodT > 0.2) alpha = Math.max(alpha, 0.32);

    ctx.strokeStyle = `rgba(${day ? '69, 106, 178' : '187, 205, 217'}, ${alpha.toFixed(3)})`;
    ctx.lineWidth = he.kind === 'cmd-l1-l2' ? 0.85 : 0.72;
    ctx.beginPath();
    ctx.moveTo(he.x1, he.y1);
    ctx.quadraticCurveTo(he.cx, he.cy, he.x2, he.y2);
    ctx.stroke();
  }

  // 4. Sun <-> Actively Interacting Planet filaments + flowing pulse photons (no extra hover line boost or heavy dim)
  for (const sp of frame.sunPlanetLinks) {
    const hot =
      (frame.focusedSubtreeTeamIds.has(sp.teamId) && frame.lodT > 0.15)
      || (selActive && (selRelatedNodeIds.has(sp.sunNodeId) || selRelatedNodeIds.has(sp.planetNodeId)))
      || (isFilterHighlight && baseFocus.highlightedNodeIds.has(sp.planetNodeId));
    const dimMult =
      !hot && (selActive || isFilterHighlight)
        ? 0.16
        : !hot && frame.focusedSubtreeTeamIds.size > 0 && frame.lodT > 0
          ? 1 - 0.68 * frame.lodT
          : 1.0;

    const rgb = sp.kind === 'delivery' ? (day ? '176, 97, 41' : '233, 176, 123') : (day ? '38, 105, 133' : '70, 138, 250');
    const baseLineAlpha = (hot ? 0.64 : 0.36) * dimMult;
    if (baseLineAlpha <= 0.02) continue;

    ctx.strokeStyle = `rgba(${rgb}, ${(baseLineAlpha * 0.35).toFixed(3)})`;
    ctx.lineWidth = hot ? 2.4 : 1.7;
    ctx.beginPath();
    ctx.moveTo(sp.x1, sp.y1);
    ctx.quadraticCurveTo(sp.cx, sp.cy, sp.x2, sp.y2);
    ctx.stroke();

    ctx.strokeStyle = `rgba(${rgb}, ${baseLineAlpha.toFixed(3)})`;
    ctx.lineWidth = hot ? 1.08 : 0.78;
    ctx.beginPath();
    ctx.moveTo(sp.x1, sp.y1);
    ctx.quadraticCurveTo(sp.cx, sp.cy, sp.x2, sp.y2);
    ctx.stroke();

    // Flowing photon pulse along active filament
    const pulseAlpha = Math.min(1, (hot ? 0.95 : 0.74) * dimMult);
    ctx.fillStyle = `rgba(${rgb}, ${(pulseAlpha * 0.30).toFixed(3)})`;
    ctx.beginPath();
    ctx.arc(sp.pulseX, sp.pulseY, hot ? 3.2 : 2.4, 0, Math.PI * 2);
    ctx.fill();

    ctx.fillStyle = sp.kind === 'delivery' ? `rgba(254, 243, 199, ${pulseAlpha.toFixed(3)})` : `rgba(224, 242, 254, ${pulseAlpha.toFixed(3)})`;
    ctx.beginPath();
    ctx.arc(sp.pulseX, sp.pulseY, hot ? 1.35 : 1.05, 0, Math.PI * 2);
    ctx.fill();
  }

  // 5. Cross-department real collaboration light-arcs (never linked/highlighted by single-team hover)
  for (const arc of frame.arcs) {
    const involvesFocus =
      frame.focusedSubtreeTeamIds.size > 0
      && (frame.focusedSubtreeTeamIds.has(arc.fromTeamId) || frame.focusedSubtreeTeamIds.has(arc.toTeamId));
    const involvesSel =
      selActive && (selRelatedNodeIds.has(arc.fromNodeId) || selRelatedNodeIds.has(arc.toNodeId));

    let mult = 1.0;
    if (selActive && !involvesSel) mult = 0.15;
    else if (isFilterHighlight && !baseFocus.highlightedNodeIds.has(arc.fromNodeId) && !baseFocus.highlightedNodeIds.has(arc.toNodeId)) mult = 0.22;
    else if (frame.focusedSubtreeTeamIds.size > 0 && !involvesFocus) mult = 1 - 0.65 * frame.lodT;
    if (mult <= 0.04 || arc.points.length < 2) continue;

    const featured = arc.id === opts.featuredEdgeId;
    const stopped = opts.stopped.has(arc.id);
    const secondary = opts.featuredEdgeId && !featured;
    if (secondary) mult *= pairActive ? .38 : day ? .58 : .76;
    const hot = featured || involvesFocus || involvesSel;
    const rgb = arc.kind === 'delivery' ? (day ? '200, 86, 9' : '255, 170, 82') : (day ? '22, 93, 215' : onStage ? '74, 221, 255' : '93, 161, 255');

    if (featured && !stopped && !opts.moving) drawAnchors(ctx, arc, rgb, day, mult);
    // Full guide filament
    const opacity = day ? (featured ? 1 : hot ? .7 : .54) : (featured ? .85 : hot ? .55 : .36);
    ctx.strokeStyle = stopped ? P.rose : `rgba(${rgb}, ${(opacity * mult).toFixed(3)})`;
    ctx.lineWidth = day ? (featured ? 2.6 : 1.25) : featured ? 2 : hot ? 1.15 : 0.85;
    if (stopped) {
      ctx.globalAlpha = mult * (featured ? .8 : .45);
      ctx.setLineDash([5, 5]);
    }
    ctx.beginPath();
    ctx.moveTo(arc.points[0].x, arc.points[0].y);
    for (let i = 1; i < arc.points.length; i++) {
      ctx.lineTo(arc.points[i].x, arc.points[i].y);
    }
    if (featured && !stopped && !opts.moving && day) {
      ctx.save();
      ctx.strokeStyle = 'rgba(255,255,255,.93)';
      ctx.lineWidth = 6;
      ctx.stroke();
      ctx.restore();
    }
    if (featured && !stopped && !opts.moving && !day) {
      ctx.save();
      ctx.lineCap = 'round';
      for (const [width, opacity] of onStage ? [[28, .06], [13, .16], [5, .4]] : [[9, .08], [4, .24]]) {
        ctx.lineWidth = width;
        ctx.strokeStyle = `rgba(${rgb},${opacity * mult})`;
        ctx.stroke();
      }
      ctx.restore();
    }
    ctx.stroke();
    if (featured && !stopped && !day) {
      ctx.lineWidth = .9;
      ctx.strokeStyle = 'rgba(255,251,234,.94)';
      ctx.stroke();
    }

    // The light canvas animates the same projected arc in sender order.
    if (stopped) {
      ctx.globalAlpha = 1;
      ctx.setLineDash([]);
      continue;
    }
    if (secondary) continue;
    traces.push({ arc, alpha: mult, day, featured, headings: featured ? frame.labelBoxes?.map(({ x, y, w, h }) => ({
      x, y, half: w / 2, halfHeight: h / 2,
    })) ?? [
      ...frame.domains.filter(d => d.showLabel).map(d => ({ x: d.labelX, y: d.labelY, half: d.domain.name.length * 8 + 20 })),
      ...frame.teams.filter(t => t.showLabel).map(t => ({ x: t.labelX, y: t.labelY, half: t.team.displayLabel.length * 7 + 5 })),
    ] : undefined });
  }

  if (mask) {
    ctx.strokeStyle = '#789B96';
    ctx.lineWidth = .9;
    for (const { leader, alpha, liveTask } of frame.memberLabels) {
      if (!leader) continue;
      ctx.strokeStyle = liveTask ? '#067C67' : '#789B96';
      ctx.lineWidth = liveTask ? 1.35 : .9;
      ctx.globalAlpha = alpha * .8;
      ctx.beginPath();
      ctx.moveTo(leader.x, leader.y);
      ctx.lineTo(leader.toX, leader.toY);
      ctx.stroke();
    }
    ctx.restore();
  }

  // The star core radius and hit area encode grade, not animation.
  const sprites = day ? undefined : getGlowSprites();
  const route = opts.featuredEdgeId ? frame.arcs.find(a => a.id === opts.featuredEdgeId && !opts.stopped.has(a.id)) : null;
  for (const ps of frame.stars) {
    // Include the largest halo. Keep off-screen points in the projection
    // for hit tests and incoming paths, but skip their canvas work.
    const margin = Math.max(16, ps.r * 6);
    if (ps.x < -margin || ps.x > width + margin || ps.y < -margin || ps.y > height + margin) continue;
    const s = ps.star;
    const tint = s.isUngrouped ? 'ice' : s.domainTint;
    const ink = starCoreColor(s.visualStatus, tint, P);
    const isSelA = selection.nodeAId === s.nodeId;
    const isSelB = selection.nodeBId === s.nodeId;
    const isFocusedMember = focusedMemberId === s.nodeId;
    const isHoverMember = isHoverHighlight && baseFocus.highlightedNodeIds.has(s.nodeId);
    const isStrongHot =
      isSelA
      || isSelB
      || isFocusedMember
      || (selActive && selRelatedNodeIds.has(s.nodeId))
      || (isFilterHighlight && baseFocus.highlightedNodeIds.has(s.nodeId));
    const isHot = isStrongHot || isHoverMember;

    const endpoint = route?.fromNodeId === s.nodeId || route?.toNodeId === s.nodeId;
    const effAlpha = s.isUngrouped && (isHot || endpoint)
      ? 1
      : Math.max(0.05, Math.min(1, stageOpacity(ps, overview) * (isStrongHot ? 1.16 : isHoverMember ? 1.08 : nonMatchDim)));
    const drawR = ps.r; // Strictly grade-determined radius — ZERO random size variance!

    // Reserve the brighter glow for the handoff and explicit selection.
    const focus = endpoint || isSelA || isSelB || isFocusedMember;
    if (day && s.visualStatus === 'working' && !opts.moving) {
      // Reuse the existing overlay clock. Status remains visible without motion.
      ctx.globalAlpha = effAlpha * .18;
      ctx.fillStyle = P.emeraldStrong;
      ctx.beginPath();
      ctx.arc(ps.x, ps.y, drawR + 7, 0, Math.PI * 2);
      ctx.fill();
      if (!opts.reviewing && effAlpha > .5) lights.push({ x: ps.x, y: ps.y, r: drawR + 11,
        phase: lightPhase(s.nodeId), color: P.emeraldStrong, alpha: effAlpha, work: true });
    }
    const lead = s.gradeRank >= 3;
    if (sprites && s.visualStatus !== 'offline' && (focus || (!opts.moving && (lead || isHot || overview)))) {
      const spriteKey: GlowSpriteKind =
        s.visualStatus === 'working'
          ? 'working'
          : s.visualStatus === 'idle'
            ? 'idle'
            : s.visualStatus === 'fault'
              ? 'fault'
              : tint;
      const glowMult = overview ? (focus ? 6 : lead ? 4.4 : 3.0) : focus ? 3.6 : 2.35;
      const gr = drawR * glowMult;
      if (!day) ctx.globalCompositeOperation = 'lighter';
      ctx.globalAlpha = effAlpha * (overview ? (focus ? .85 : lead ? .36 : .18) : focus ? .58 : .2);
      ctx.drawImage(sprites[spriteKey], ps.x - gr, ps.y - gr, gr * 2, gr * 2);
      if (focus || s.gradeRank === 4) {
        ctx.globalAlpha = effAlpha * (day ? .35 : .52);
        ctx.fillStyle = ink;
        glint(ctx, ps.x, ps.y, Math.min(13, drawR * 2));
      }
      if (!day) ctx.globalCompositeOperation = 'source-over';
      const phase = lightPhase(s.nodeId);
      if (focus && effAlpha > 0.30) {
        lights.push({ x: ps.x, y: ps.y, r: Math.min(12, drawR * 2.5), phase,
          color: ink, alpha: effAlpha });
      }
    }

    ctx.globalAlpha = effAlpha;
    ctx.fillStyle = ink;
    ctx.beginPath();
    ctx.arc(ps.x, ps.y, drawR, 0, Math.PI * 2);
    ctx.fill();
    if (day && (focus || isStrongHot || s.visualStatus === 'working')) {
      ctx.strokeStyle = '#FFFFFF';
      ctx.lineWidth = 1.4;
      ctx.stroke();
      if (!focus) {
        ctx.strokeStyle = isStrongHot ? '#257499' : ink;
        ctx.lineWidth = isStrongHot ? 1.8 : 1;
        ctx.beginPath();
        ctx.arc(ps.x, ps.y, drawR + (isStrongHot ? 4 : 2), 0, 2 * Math.PI);
        ctx.stroke();
      }
    }
    if (s.gradeRank >= 3 && s.visualStatus !== 'offline' && !(day && s.visualStatus === 'working')) {
      ctx.fillStyle = '#fff';
      ctx.beginPath();
      ctx.arc(ps.x, ps.y, drawR * 0.65, 0, 2 * Math.PI);
      ctx.fill();
    }
    if (!day && s.visualStatus === 'working' && !focus) {
      ctx.strokeStyle = '#52E3B8';
      ctx.globalAlpha = effAlpha * (frame.zoomStage === 'out' ? .36 : .58);
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.arc(ps.x, ps.y, drawR + (frame.zoomStage === 'out' ? 1.5 : 2.5), 0, Math.PI * 2);
      ctx.stroke();
    }
    if (s.visualStatus === 'offline') {
      ctx.strokeStyle = 'rgba(148, 163, 184, 0.58)';
      ctx.lineWidth = 0.9;
      ctx.stroke();
    }
    ctx.globalAlpha = 1;

    // Precision reticle ring ONLY on explicitly selected A/B star or clicked drawer member
    if (focus) {
      const routeInk = day ? STUDIO_DAY : P;
      ctx.strokeStyle = endpoint ? (route?.kind === 'delivery' ? routeInk.amber : routeInk.cyan) : isSelB ? P.amber : P.cyan;
      ctx.lineWidth = 1.45;
      ctx.beginPath();
      ctx.arc(ps.x, ps.y, drawR + 3.4, 0, Math.PI * 2);
      ctx.stroke();
    }
  }

  // 7. Frameless Zero-Overlap Typography: L1 Domain Headers, L2/L3 Department Titles, Ungrouped Caption
  ctx.save();
  ctx.textBaseline = 'middle';
  ctx.lineJoin = 'round';
  ctx.strokeStyle = onStage ? STAGE_SKY.middle : P.sky?.middle ?? (day ? '#FFFFFF' : '#0A1734');
  ctx.lineWidth = onStage ? 2.6 : 3.5;

  // L1 Domain Headers (only focus when directly hovering this L1 core itself or zoomed into its subtree)
  for (const d of frame.domains) {
    if (!d.showLabel) continue;
    const domHot =
      (day && isFilterHighlight && d.domain.teamIds.some(id => baseFocus.highlightedTeamIds.has(id)))
      || (isHoverHighlight && (hoveredTeamId === d.domain.coreTeamId || hoveredTeamId === d.domain.id))
      || (frame.focusedSubtreeTeamIds.size > 0 && d.domain.teamIds.some(tid => frame.focusedSubtreeTeamIds.has(tid)));
    let alpha = 0.94;
    if ((selActive || isFilterHighlight) && !domHot) alpha = pairActive ? .9 : day ? .55 : .34;
    else if (frame.focusedSubtreeTeamIds.size > 0 && !domHot) alpha = 1 - 0.66 * frame.lodT;

    const nameFont = frame.domains.length > 6 && !domHot && !day
      ? '500 13px -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif'
      : '600 16px -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif';
    const nameStr = d.domain.name;
    const countStr = ` ${d.domain.count}`;
    ctx.font = nameFont;
    const wName = ctx.measureText(nameStr).width;
    ctx.font = '500 12.5px -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif';
    const wCount = ctx.measureText(countStr).width;
    const startX = d.labelX - (wName + wCount) * 0.5;

    ctx.globalAlpha = Math.max(0.08, alpha);
    ctx.font = nameFont;
    ctx.fillStyle = onStage ? '#F6FAFF' : day ? '#142F4E' : P.sky ? P.text : domHot ? '#FFFFFF' : '#EBF2FC';
    ctx.textAlign = 'left';
    if (!opts.moving) ctx.strokeText(nameStr, startX, d.labelY);
    ctx.fillText(nameStr, startX, d.labelY);

    ctx.font = '500 12.5px -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif';
    ctx.fillStyle = onStage ? '#C9DEFF' : P.sky ? P.textSecondary : day ? '#52667C' : domHot ? '#C4DCE6' : '#96AECB';
    if (!opts.moving) ctx.strokeText(countStr, startX + wName, d.labelY + 0.5);
    ctx.fillText(countStr, startX + wName, d.labelY + 0.5);
  }

  // L2 & L3 Department Titles (on hover, focus ONLY the single hovered department title; keep others calm)
  for (const td of frame.teams) {
    if (!td.showLabel) continue;
    const tm = td.team;
    const hot =
      (day && isFilterHighlight && baseFocus.highlightedTeamIds.has(tm.id))
      || hoveredTeamId === tm.id
      || activeDrawerTeamId === tm.id
      || frame.focusedSubtreeTeamIds.has(tm.id);
    let alpha = onStage ? .98 : tm.orgLevel === 3 ? 0.84 : 0.90;
    if (hot) alpha = 1.0;
    else if (isHoverHighlight) alpha *= 0.92;
    else if (selActive || isFilterHighlight) alpha *= pairActive ? .91 : day ? .52 : .28;
    else if (frame.focusedSubtreeTeamIds.size > 0) alpha *= 1 - 0.72 * frame.lodT;
    if (alpha <= 0.08) continue;

    const fs = tm.orgLevel === 3 ? 11.2 : 12.5;
    const weight = hot || (day && tm.workingCount) ? '600' : '500';
    const namePart = tm.cleanName;
    const countPart = ` ${tm.displayCount}`;

    ctx.globalAlpha = alpha;
    ctx.font = `${weight} ${fs}px -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif`;
    ctx.fillStyle = onStage ? (hot ? '#FFFFFF' : tm.orgLevel === 3 ? '#B8D4F3' : '#F0F7FF')
      : day ? (hot ? '#104FB0' : tm.workingCount ? '#006550' : tm.orgLevel === 3 ? '#475F73' : '#253F55')
      : P.sky ? (hot ? P.cyan : tm.orgLevel === 3 ? P.textSecondary : P.text) : hot ? '#FFFFFF' : tm.orgLevel === 3 ? '#AFC2DC' : '#CEDBF0';
    // Avoid measuring and laying out two separate fonts per visible
    // team on every wheel tick. Restore the styled count at rest.
    if (opts.moving) {
      ctx.textAlign = 'center';
      ctx.fillText(tm.displayLabel, td.labelX, td.labelY);
      continue;
    }
    const wN = ctx.measureText(namePart).width;
    const wC = ctx.measureText(countPart).width;
    const sx = td.labelX - (wN + wC) * 0.5;
    ctx.textAlign = 'left';
    ctx.strokeText(namePart, sx, td.labelY);
    ctx.fillText(namePart, sx, td.labelY);
    if (day) ctx.font = '500 10.8px -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif';
    ctx.fillStyle = onStage ? '#A6C7E8' : P.sky ? P.textSecondary : day ? '#576C81' : hot ? '#B0D3DE' : '#7D95B6';
    ctx.strokeText(countPart, sx + wN, td.labelY);
    ctx.fillText(countPart, sx + wN, td.labelY);
  }

  // Whisper-quiet `未分组 285` galactic stream caption at Zoom Out
  if (frame.ungroupedCaption) {
    const uc = frame.ungroupedCaption;
    const ucAlpha = ((selActive && !pairActive) || isFilterHighlight ? .22 : .66) * (1 - frame.lodT);
    if (ucAlpha > 0.06) {
      ctx.globalAlpha = ucAlpha;
      ctx.font = '500 10.8px -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif';
      ctx.textAlign = 'center';
      ctx.fillStyle = day || P.sky ? P.textSecondary : '#7E95B8';
      ctx.fillText(`${uc.nameText} ${uc.countText}`, uc.x, uc.y);
    }
  }

  // 8. Semantic Zoom Stage 'mid' & 'in': Collision-Free Member Names + Grade Badges + Active Task Chips
  for (const ml of frame.memberLabels) {
    if (ml.alpha <= 0.04 || ml.liveTask) continue;
    if (opts.moving && !ml.taskChip) {
      ctx.globalAlpha = ml.alpha;
      ctx.font = '600 11px -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif';
      ctx.textAlign = 'center';
      ctx.fillStyle = day ? '#1E3F56' : P.textBright;
      ctx.fillText(ml.nameText, ml.x, ml.y);
      continue;
    }
    if (day) {
      const y = ml.y - (ml.taskChip ? 7 : 0);
      ctx.globalAlpha = ml.alpha;
      ctx.font = '500 11px -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif';
      const nameWidth = ctx.measureText(ml.nameText).width;
      ctx.textAlign = 'left';
      ctx.fillStyle = '#3C566F';
      ctx.fillText(ml.nameText, ml.x - nameWidth / 2 - 8, y);
      ctx.font = '500 9px -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif';
      ctx.fillStyle = '#556B6E';
      ctx.fillText(ml.badgeText, ml.x + nameWidth / 2 - 4, y);
      if (ml.taskChip) {
        ctx.textAlign = 'center';
        ctx.font = '500 10px -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif';
        ctx.fillStyle = '#435E73';
        ctx.fillText(ml.taskChip, ml.x, ml.y + 7);
      }
      continue;
    }
    const rowY = ml.taskChip ? ml.y - 5.5 : ml.y;
    ctx.globalAlpha = ml.alpha;
    ctx.font = '600 10.4px -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif';
    const nameW = ctx.measureText(ml.nameText).width;
    ctx.font = '600 8.8px -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif';
    const badgeW = ctx.measureText(ml.badgeText).width + 8;
    const totalW = nameW + 4 + badgeW;
    const leftX = ml.x - totalW * 0.5;

    ctx.textAlign = 'left';
    ctx.font = '600 10.4px -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif';
    ctx.fillStyle = P.textBright;
    ctx.fillText(ml.nameText, leftX, rowY);

    // Compact grade pill
    const gp = gradePillPalette(ml.gradeRank, P);
    ctx.save();
    ctx.shadowBlur = 0;
    drawRoundedRect(ctx, leftX + nameW + 4, rowY - 6, badgeW, 12, 4);
    ctx.fillStyle = gp.bg;
    ctx.fill();
    ctx.strokeStyle = gp.border;
    ctx.lineWidth = 0.8;
    ctx.stroke();
    ctx.font = '600 8.6px -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif';
    ctx.fillStyle = gp.text;
    ctx.textAlign = 'center';
    ctx.fillText(ml.badgeText, leftX + nameW + 4 + badgeW * 0.5, rowY + 0.3);
    ctx.restore();

    // Active task micro-chip underneath member name
    if (ml.taskChip) {
      ctx.save();
      ctx.shadowBlur = 0;
      ctx.font = '500 9.0px -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif';
      const cw = ctx.measureText(ml.taskChip).width + 10;
      const cy = ml.y + 6.5;
      drawRoundedRect(ctx, ml.x - cw * 0.5, cy - 5.8, cw, 11.6, 5.5);
      ctx.fillStyle = P.floatingPillBg;
      ctx.fill();
      ctx.strokeStyle = 'rgba(70, 138, 250, 0.34)';
      ctx.lineWidth = 0.75;
      ctx.stroke();
      ctx.fillStyle = P.cyan;
      ctx.textAlign = 'center';
      ctx.fillText(ml.taskChip, ml.x, cy + 0.2);
      ctx.restore();
    }
  }

  ctx.restore();
  if (opts.moving && !opts.reviewing) {
    if (mask) ctx.clip(mask, 'evenodd');
    paintMovingTraces(ctx, traces);
  }
  ctx.restore();
  return { lights, traces, mask };
}

type RowState = { pressed: boolean; hovered?: boolean; focused?: boolean };

// Keep short team previews readable without hiding the rest of the roster.
// Page locally so a large department never renders hundreds of rows at once.
function TeamPreview<T>({ title, testID, items, size, children }: {
  title: string; testID: string; items: readonly T[]; size: number; children: (item: T) => ReactNode;
}) {
  const P = useStudioPalette();
  const W = P.workspace;
  const { t } = useTranslation();
  const [index, setIndex] = useState(0);
  const total = Math.ceil(items.length / size);
  const page = Math.max(0, Math.min(index, total - 1));
  return (
    <View style={{ gap: 3 }}>
      <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', minHeight: 30 }}>
        <Text style={{ fontSize: 14, fontWeight: '600', color: P.textBright, flexShrink: 1 }}>{title}</Text>
        {total > 1 && (
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
            <Pressable testID={testID + '-prev'} accessibilityRole="button" accessibilityLabel={t('studio.previous')}
              disabled={!page} onPress={() => setIndex(page - 1)} hitSlop={4} style={{ padding: 8 }}>
              <Ionicons name="chevron-back" size={15} color={page ? W.accent : P.textMuted} />
            </Pressable>
            <Text style={{ fontSize: 11, fontVariant: ['tabular-nums'], color: W.secondary }}>{page + 1} / {total}</Text>
            <Pressable testID={testID + '-next'} accessibilityRole="button" accessibilityLabel={t('studio.next')}
              disabled={page + 1 >= total} onPress={() => setIndex(page + 1)} hitSlop={4} style={{ padding: 8 }}>
              <Ionicons name="chevron-forward" size={15} color={page + 1 < total ? W.accent : P.textMuted} />
            </Pressable>
          </View>
        )}
      </View>
      {items.slice(page * size, (page + 1) * size).map(children)}
    </View>
  );
}

const webGlassStyle = Platform.OS === 'web' ? ({ backdropFilter: 'blur(16px)', WebkitBackdropFilter: 'blur(16px)' } as object) : null;

// Panning changes the projection, never the legend. Only resize, theme,
// locale and the placement of surrounding controls affect this subtree.
const PanoramaLegend = memo(function PanoramaLegend({ bottom, width, inlineKey, gradesOnly }: {
  bottom: number | null; width: number; inlineKey: boolean; gradesOnly: boolean;
}) {
  const P = useStudioPalette();
  const { t } = useTranslation();
  return (
    <View
      testID="panorama-grade-legend"
      pointerEvents="none"
      style={{
        position: 'absolute',
        left: gradesOnly ? 10 : 16,
        bottom: bottom ?? 0,
        display: bottom === null ? 'none' : 'flex',
        maxWidth: width - 32,
        flexDirection: 'row',
        alignItems: 'center',
        gap: gradesOnly ? 6 : 10,
        height: 28,
        ...(inlineKey ? { paddingHorizontal: 4 } : {
          paddingHorizontal: 11, borderRadius: radius.pill,
          backgroundColor: P.floatingPillBg, borderWidth: 1, borderColor: P.border,
          ...webGlassStyle,
        }),
      }}
    >
      {([4, 3, 2, 1] as const).map(g => {
        const dotSize = Math.round(PANORAMA_GRADE_RADIUS[g] * 1.45);
        return (
          <View key={g} style={{ flexDirection: 'row', alignItems: 'center', gap: 4 }}>
            <View
              style={{
                width: dotSize,
                height: dotSize,
                borderRadius: radius.pill,
                backgroundColor: P.text,
              }}
            />
            <Text style={{ fontSize: inlineKey ? 11.5 : 10.5, fontWeight: '600', color: P.textSecondary }}>{`D${g}`}</Text>
          </View>
        );
      })}
      {!gradesOnly && <>
        <Text style={{ fontSize: 10, color: P.borderBright }}>|</Text>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 4 }}>
          <View style={{ width: 6, height: 6, borderRadius: radius.pill, backgroundColor: P.emerald }} />
          <Text style={{ fontSize: inlineKey ? 11.5 : 10.5, color: P.textSecondary }}>{t('studio.nodeWorkingLive')}</Text>
        </View>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 4 }}>
          <View style={{ width: 10, height: 1.8, borderRadius: radius.inline, backgroundColor: P.mode === 'light' ? STUDIO_DAY.cyan : P.cyan }} />
          <Text style={{ fontSize: inlineKey ? 11.5 : 10.5, color: P.textSecondary }}>{t('studio.v4.legendInteract')}</Text>
        </View>
      </>}
    </View>
  );
});

const StudioPanoramaCanvas = memo(function StudioPanoramaCanvas({
  members,
  orgData,
  liveFlowEvents = [],
  liveFlowEdges = [],
  requirements = [],
  width: propW,
  height: propH,
  windowLabel,
  initialHoveredTeamId = null,
  initialStatusFilter = 'all',
  initialSearchQuery = '',
  searchQuery: ctrlQuery,
  navigationRef, initialView,
  onSearchQueryChange,
  statusFilter: ctrlFilter,
  onStatusFilterChange,
  selection: ctrlSelection,
  onSelectionChange,
  permissionState = { phase: 'idle' },
  onSwapPair,
  onSelectTeam,
  onInspectMember, chatAliases, onChat, canCallNode, activeCallNodeId, onCallNode, onDismissInspector, workspace, paused = false, presenting = false,
}: StudioPanoramaCanvasProps) {
  const P = useStudioPalette();
  const routeInk = P.mode === 'light' ? STUDIO_DAY : P;
  const sky = presenting && P.mode === 'dark' ? STAGE_SKY : P.sky ?? (P.mode === 'light' ? PAPER_SKY : NIGHT_SKY);
  const W = P.workspace;
  const { t } = useTranslation();
  const win = useWindowDimensions();
  const [measured, setMeasured] = useState({
    width: propW ?? win.width,
    height: propH ?? Math.max(460, win.height - 80),
  });
  // The first finger can reveal a preview exactly under the next finger.
  // Keep the preview visible on a glide, but let the stage own the gesture.
  const [touchingStage, setTouchingStage] = useState(false);
  const [hoveredTeamId, setHoveredTeamId] = useState<string | null>(initialHoveredTeamId);
  const hoverCardRef = useRef<View>(null);
  const [cardHeight, setCardHeight] = useState(176);
  const [activeDrawerTeamId, setActiveDrawerTeamId] = useState<string | null>(initialView?.team ?? null);
  const [focusedMemberId, setFocusedMemberId] = useState<string | null>(null);
  const [camera, setCamera] = useState<Panorama3DCamera>(initialView?.camera ?? PANORAMA_3D_HOME_CAMERA);
  const [pulsePhase, setPulsePhase] = useState(0.58);

  const [innerFilter, setInnerFilter] = useState<PanoramaStatusFilter>(initialStatusFilter);
  const [innerQuery, setInnerQuery] = useState(initialSearchQuery);
  const [innerSel, setInnerSel] = useState<PanoramaPairSelection>(EMPTY_PANORAMA_SELECTION);

  const searchQuery = ctrlQuery ?? innerQuery;
  const setSearchQuery = useCallback(
    (q: string) => {
      if (onSearchQueryChange) onSearchQueryChange(q);
      else setInnerQuery(q);
    },
    [onSearchQueryChange],
  );

  const statusFilter = ctrlFilter ?? innerFilter;
  const setStatusFilter = useCallback(
    (f: PanoramaStatusFilter) => {
      if (onStatusFilterChange) onStatusFilterChange(f);
      else setInnerFilter(f);
    },
    [onStatusFilterChange],
  );

  const selection = ctrlSelection ?? innerSel;
  const setSelection = useCallback(
    (next: PanoramaPairSelection) => {
      if (onSelectionChange) onSelectionChange(next);
      else setInnerSel(next);
    },
    [onSelectionChange],
  );

  const width = Math.max(320, Math.round(propW ?? measured.width));
  const availableHeight = Math.round(propH ?? measured.height);
  const height = Math.max(240, availableHeight);
  const docked = workspace?.docked ?? false;
  const overlay = !docked && !!activeDrawerTeamId;
  const { wideDrawer, short, drawerHeight, hintBottom, compactDock } = panoramaControls(width, availableHeight, overlay, docked);
  const footerCenter = compactDock ? 26 : compactFooterCenter(width, height);
  const drawerRight = !docked && wideDrawer ? 310 : 0;
  const drawerBottom = !docked && !wideDrawer ? drawerHeight : 0;
  const ungroupedLabel = t('studio.panoramaUngrouped');

  // Lazy A/B star pair layout compatibility (computed ONLY when an individual star pair is selected)
  const legacyPairLayout = useMemo(
    () =>
      selection.nodeAId
        ? buildStudioPanoramaLayout({ members, orgData, liveFlowEvents, liveFlowEdges, width, height, ungroupedLabel })
        : null,
    [selection.nodeAId, members, orgData, liveFlowEvents, liveFlowEdges, width, height, ungroupedLabel],
  );
  const selOverlay = useMemo(
    () =>
      legacyPairLayout
        ? buildPanoramaSelectionOverlay(legacyPairLayout, selection, liveFlowEvents, liveFlowEdges)
        : { active: false, arcs: [], relatedNodeIds: new Set<string>() },
    [legacyPairLayout, selection, liveFlowEvents, liveFlowEdges],
  );
  const pairSummary = useMemo(
    () =>
      legacyPairLayout
        ? buildPanoramaPairSummary(legacyPairLayout, selection, liveFlowEvents, liveFlowEdges)
        : null,
    [legacyPairLayout, selection, liveFlowEvents, liveFlowEdges],
  );

  // Keep the full feed in the rail, but project just the selected record.
  // Identical routes are normally coalesced. Filtering before projection
  // lets an older file and a later failure retain their own directions.
  const [recordId, setRecordId] = useState<string | null>(null);
  const reviewing = !!recordId && !activeDrawerTeamId && !!pairSummary?.events.some(event => event.id === recordId);
  useEffect(() => {
    if (recordId && !reviewing) setRecordId(null);
  }, [recordId, reviewing]);
  const mapEvents = useMemo(() => reviewing ? liveFlowEvents.filter(event => event.task_id === recordId) : liveFlowEvents,
    [reviewing, liveFlowEvents, recordId]);
  const scene = useMemo(
    () =>
      buildPanorama3DScene({
        touchLayout: isAndroidLike(Platform.OS, Platform.OS === 'web' ? globalThis.navigator?.userAgent : ''),
        members,
        orgData,
        liveFlowEvents: mapEvents,
        liveFlowEdges: reviewing ? [] : liveFlowEdges,
        ungroupedLabel,
      }),
    [members, orgData, mapEvents, reviewing, liveFlowEdges, ungroupedLabel],
  );

  const baseFocus = useMemo(
    () => computePanorama3DFocus(scene, { hoveredTeamId, statusFilter, searchQuery }),
    [scene, hoveredTeamId, statusFilter, searchQuery],
  );

  const portraitPriority = useMemo(() => {
    if (selection.nodeAId || focusedMemberId) {
      return new Set([selection.nodeAId, selection.nodeBId, focusedMemberId].filter((id): id is string => !!id));
    }
    return baseFocus.active && !baseFocus.isHoverOnly ? baseFocus.highlightedNodeIds : undefined;
  }, [selection, focusedMemberId, baseFocus]);

  // Derive once per status update, not on every wheel event. Do not promote
  // a board assignment, a stale snapshot or a previous task to live work.
  const liveTasks = useMemo(() => {
    if (P.mode !== 'light' || !onInspectMember || paused || selection.nodeAId || searchQuery.trim()
      || statusFilter === 'fault' || (!docked && activeDrawerTeamId)) return;
    const tasks = new Map<string, string>();
    for (const person of members) {
      if (person.status !== 'working' || person.faultReason) continue;
      const detail = person.statusDetail || (person.scheduled ? t('studio.orgScheduled')
        : statusFilter === 'working' ? t('studio.nodeWorkingLive') : '');
      if (detail) tasks.set(person.nodeId, detail);
    }
    return tasks;
  }, [P.mode, onInspectMember, paused, selection.nodeAId, searchQuery, statusFilter, docked, activeDrawerTeamId, members, t]);
  const projected = useMemo(
    () =>
      projectPanorama3DFrame({
        scene,
        camera,
        width,
        height,
        pulsePhase,
        docked,
        requirements,
        paper: P.mode === 'light',
        liveTasks,
        workOnly: statusFilter === 'working',
        portraitPriority,
      }),
    [scene, camera, width, height, pulsePhase, docked, requirements, P.mode, portraitPriority, liveTasks, statusFilter],
  );

  const frame = useMemo(() => pairFrame(projected, selection), [projected, selection]);
  const stopped = useMemo(() => stoppedTransfers(liveFlowEvents, liveFlowEdges), [liveFlowEvents, liveFlowEdges]);
  const hasSearchOrFilter = searchQuery.trim().length > 0 || statusFilter !== 'all';
  const pairSelected = !!(selection.nodeAId && selection.nodeBId);
  const showExchange = !activeDrawerTeamId && (!selection.nodeAId || (docked && pairSelected)) && !focusedMemberId
    && !hasSearchOrFilter && camera.zoom <= PANORAMA_3D_HOME_CAMERA.zoom + .005
    && Math.abs(camera.panX) <= 12 + Math.max(0, 1 - camera.zoom) * width / 2
    && Math.abs(camera.panY) <= 12 + Math.max(0, 1 - camera.zoom) * height / 2;
  const headline = useMemo(() => showExchange && docked && navigationRef && liveFlowEvents.length
    ? exchangeHeadline(frame) : undefined, [frame, showExchange, docked, navigationRef, liveFlowEvents.length]);
  // The reset control occupies the right end of the footer while zoomed.
  const position = useMemo(() => headline ?? (showExchange && Math.abs(camera.zoom - 1) <= .005
    ? exchangePosition(frame) : undefined), [headline, camera.zoom, frame, showExchange]);
  // The normal Hub poll re-renders on a 304 as well. Expire stale exchanges
  // on that cadence without scheduling a second poll or a render loop.
  const currentMinute = Math.floor(Date.now() / 60_000);
  const latest = useMemo(() => position && featuredExchange(frame, mapEvents, Date.now()),
    [position, frame, mapEvents, currentMinute]);
  const zoomedRoutes = useMemo(() => P.mode === 'light' && frame.zoomStage !== 'out' && !paused
    && !activeDrawerTeamId && !hasSearchOrFilter && (!selection.nodeAId || pairSelected)
    ? visibleExchangeRoutes(frame) : [], [P.mode, frame, paused, activeDrawerTeamId, hasSearchOrFilter, selection.nodeAId, pairSelected]);
  const zoomedExchange = useMemo(() => zoomedRoutes.length
    ? featuredExchange({ stars: frame.stars, arcs: zoomedRoutes.filter(arc => !stopped.has(arc.id)) }, mapEvents, Date.now())
    : undefined, [zoomedRoutes, stopped, frame.stars, mapEvents, currentMinute]);
  const routes = useMemo(() => !activeDrawerTeamId && !selection.nodeAId && !hasSearchOrFilter
    ? inspectableRoutes(frame.zoomStage === 'out' ? frame : { arcs: zoomedRoutes }, mapEvents) : [],
  [activeDrawerTeamId, selection.nodeAId, hasSearchOrFilter, frame, zoomedRoutes, mapEvents]);
  const [overRoute, setOverRoute] = useState<string | null>(null);
  const [previewRoute, setPreviewRoute] = useState<string | null>(null);
  // Let the pointer cross a busy map without turning the headline into a ticker.
  // Only a deliberate pause on an inspectable handoff borrows the headline.
  const candidate = overRoute && headline && !paused && !pairSelected && overRoute !== latest?.edgeId
    && routes.some(r => r.id === overRoute) ? overRoute : null;
  useEffect(() => {
    if (!candidate) { setPreviewRoute(null); return; }
    const timer = setTimeout(() => setPreviewRoute(candidate), 160);
    return () => clearTimeout(timer);
  }, [candidate]);
  const preview = useMemo(() => {
    if (!candidate || candidate !== previewRoute) return;
    return featuredExchange(frame, mapEvents, Date.now(), candidate);
  }, [candidate, previewRoute, frame, mapEvents, currentMinute]);
  const inSelectedPair = latest && ((selection.nodeAId === latest.from.nodeId && selection.nodeBId === latest.to.nodeId)
    || (selection.nodeAId === latest.to.nodeId && selection.nodeBId === latest.from.nodeId));
  const exchange = !pairSelected ? preview ?? latest : inSelectedPair ? latest : undefined;
  // A transient label must never intercept the click that opens the line.
  const labels = useMemo(() => exchange && !preview ? exchangeLabels(frame, exchange, headline ? height - headline.bottom : 0) : [],
    [exchange, frame, headline, height, preview]);
  const featuredEdgeId = exchange?.edgeId ?? zoomedExchange?.edgeId;
  const svgRoute = Platform.OS !== 'web' && featuredEdgeId
    ? frame.arcs.find(a => a.id === featuredEdgeId && !stopped.has(a.id)) : undefined;
  const routeRef = useRef({ routes, featuredEdgeId });
  routeRef.current = { routes, featuredEdgeId };
  const openExchange = useCallback((nodeAId: string, nodeBId: string) => {
    if (reviewing) { setRecordId(null); return; }
    setHoveredTeamId(null);
    setOverRoute(null);
    if (preview) setRecordId(preview.edgeId);
    onDismissInspector?.();
    setSelection(pairSelected ? EMPTY_PANORAMA_SELECTION : { nodeAId, nodeBId });
  }, [setSelection, onDismissInspector, pairSelected, reviewing, preview]);

  // Hover Summary Float-Card payload (hidden if hovering the exact cluster already open in the drawer)
  const hoverSummary: PanoramaClusterSummary | null = useMemo(() => {
    if (!hoveredTeamId || hoveredTeamId === activeDrawerTeamId) return null;
    return buildPanoramaClusterSummary({
      scene,
      frame,
      teamId: hoveredTeamId,
      members,
      requirements,
      liveFlowEvents,
    });
  }, [hoveredTeamId, activeDrawerTeamId, scene, frame, members, requirements, liveFlowEvents]);

  // Use the same roster that the team drawer shows (including subteams).
  // A moving pointer can highlight another team while this drawer stays open.
  const cardContact = (summary: PanoramaClusterSummary | null) => {
    if (!onChat || !summary) return null;
    const candidates = searchQuery.trim() && statusFilter !== 'all'
      ? summary.members.filter(m => classifyPanoramaStatus(m) === statusFilter)
      : summary.members;
    return studioCardContacts(chatAliases, summary.commanderMember, searchQuery, candidates);
  };
  const hoverContacts = cardContact(hoverSummary);
  const recipient = hoverContacts?.direct;

  // Clicked Department Detail Drawer payload
  const drawerSummary: PanoramaClusterSummary | null = useMemo(() => {
    if (!activeDrawerTeamId) return null;
    return buildPanoramaClusterSummary({
      scene,
      teamId: activeDrawerTeamId,
      members,
      requirements,
      liveFlowEvents,
    });
  }, [activeDrawerTeamId, scene, members, requirements, liveFlowEvents]);
  const drawerLead = drawerSummary?.commanderMember;
  const drawerContacts = cardContact(drawerSummary);
  const drawerRecipient = drawerContacts?.direct;
  const besideLead = drawerRecipient && drawerRecipient.nodeId === drawerLead?.nodeId && !(short && !docked);
  const callNodeBtn = (nodeId: string, name: string, closeHover = false) => {
    if (!onCallNode || !canCallNode?.(nodeId)) return null;
    const isCalling = activeCallNodeId === nodeId;
    return (
      <Pressable
        key={`call-${nodeId}`}
        testID={`panorama-call-${nodeId}`}
        accessibilityRole="button"
        accessibilityLabel={t('studio.call.callNode', { name })}
        accessibilityState={{ selected: isCalling }}
        onPress={e => {
          e?.stopPropagation?.();
          if (closeHover) setHoveredTeamId(null);
          onCallNode(nodeId);
        }}
        style={{
          width: STUDIO_CALL_TOUCH_TARGET,
          height: STUDIO_CALL_TOUCH_TARGET,
          minWidth: STUDIO_CALL_TOUCH_TARGET,
          minHeight: STUDIO_CALL_TOUCH_TARGET,
          flexShrink: 0,
          alignItems: 'center',
          justifyContent: 'center',
          borderRadius: radius.pill,
        }}
      >
        {({ pressed, hovered, focused }: RowState) => (
          <View
            style={{
              width: 34,
              height: 34,
              borderRadius: radius.pill,
              alignItems: 'center',
              justifyContent: 'center',
              borderWidth: 1,
              borderColor: isCalling ? P.emeraldBorder : P.cyanBorder,
              backgroundColor: pressed || hovered || focused ? P.cardHoverBg : isCalling ? P.emeraldSoft : P.cyanSoft,
            }}
          >
            <Ionicons name={isCalling ? 'call' : 'call-outline'} size={15} color={isCalling ? P.emerald : P.cyan} />
          </View>
        )}
      </Pressable>
    );
  };
  const namedDispatch = (contact: { nodeId: string; alias: string }, hover = false) => (
    <View key={contact.nodeId} style={{ flexDirection: 'row', alignItems: 'center', gap: STUDIO_CALL_ACTION_GAP, marginHorizontal: hover ? 10 : 0, marginBottom: hover ? 10 : 0 }}>
      <Pressable testID={hover ? 'panorama-hover-chat' : 'panorama-drawer-chat'} accessibilityRole="button"
        accessibilityLabel={t('studio.dispatchTo', { name: contact.alias })}
        onPress={() => { setHoveredTeamId(null); onChat?.(contact.nodeId); }}
        style={({ pressed, hovered, focused }: RowState) => ({
          flex: 1, paddingHorizontal: 10, minHeight: STUDIO_CALL_TOUCH_TARGET, borderRadius: radius.item, gap: 6, alignItems: 'center',
          flexDirection: 'row', backgroundColor: pressed || hovered || focused ? P.blueSoft : W.activeBg,
        })}>
        <Ionicons name="chatbubble-outline" size={15} color={W.accent} />
        <Text style={{ color: W.accent, fontWeight: '600', fontSize: 13 }}>{t('studio.dispatch')}</Text>
        <Text numberOfLines={1} style={{ flex: 1, color: P.text, fontSize: 12, textAlign: 'right' }}>
          {contact.alias}
        </Text>
        <Ionicons name="arrow-forward" size={14} color={W.accent} />
      </Pressable>
      {callNodeBtn(contact.nodeId, contact.alias, hover)}
    </View>
  );
  const handoffs = useMemo(() => drawerSummary ? buildStudioHandoffFeed({
    liveFlowEvents: drawerSummary.liveFlows, limit: drawerSummary.liveFlows.length,
  }) : [], [drawerSummary]);
  // Cross-team handoffs can include people outside the current department.
  const drawerPeople = useMemo(() => activeDrawerTeamId
    ? new Map(members.map(member => [member.nodeId, member])) : null, [activeDrawerTeamId, members]);
  const inspectEmployee = (member: StudioMember) => {
    setFocusedMemberId(member.nodeId);
    onInspectMember?.(member.nodeId);
  };
  const drawerInset = docked ? 20 : 12;

  // Smooth 450ms Cubic Ease-Out Camera Fly-In Animator (zero idle CPU drain when stationary!)
  const cameraRef = useRef(camera);
  cameraRef.current = camera;
  const frameRef = useRef(frame);
  frameRef.current = frame;
  const sceneRef = useRef(scene);
  sceneRef.current = scene;

  const animRef = useRef<{
    from: Panorama3DCamera;
    to: Panorama3DCamera;
    startMs: number;
    durationMs: number;
    rafId: number | null;
  }>({
    from: PANORAMA_3D_HOME_CAMERA,
    to: PANORAMA_3D_HOME_CAMERA,
    startMs: 0,
    durationMs: FLY_IN_DURATION_MS,
    rafId: null,
  });

  const stopCameraAnim = useCallback(() => {
    if (animRef.current.rafId !== null && typeof cancelAnimationFrame === 'function') {
      cancelAnimationFrame(animRef.current.rafId);
      animRef.current.rafId = null;
    }
  }, []);

  useEffect(() => stopCameraAnim, [stopCameraAnim]);

  const flyToCamera = useCallback(
    (target: Panorama3DCamera, durationMs = FLY_IN_DURATION_MS) => {
      stopCameraAnim();
      const clampedTo = clampPanorama3DCamera(target);
      const reduceMotion = Platform.OS === 'web' && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
      if (reduceMotion || durationMs <= 0 || typeof requestAnimationFrame !== 'function') {
        setCamera(clampedTo);
        return;
      }
      const startCam = cameraRef.current;
      const now = typeof performance !== 'undefined' ? performance.now() : Date.now();
      animRef.current = {
        from: startCam,
        to: clampedTo,
        startMs: now,
        durationMs,
        rafId: null,
      };

      const step = (ts: number) => {
        const cur = animRef.current;
        const elapsed = Math.max(0, ts - cur.startMs);
        const rawT = Math.min(1, elapsed / Math.max(1, cur.durationMs));
        const k = easeOutCubic(rawT);
        const nextCam = clampPanorama3DCamera({
          yaw: cur.from.yaw + (cur.to.yaw - cur.from.yaw) * k,
          pitch: cur.from.pitch + (cur.to.pitch - cur.from.pitch) * k,
          zoom: cur.from.zoom + (cur.to.zoom - cur.from.zoom) * k,
          panX: cur.from.panX + (cur.to.panX - cur.from.panX) * k,
          panY: cur.from.panY + (cur.to.panY - cur.from.panY) * k,
          focusTeamId: cur.to.focusTeamId ?? (rawT < 0.85 ? cur.from.focusTeamId : null),
        });
        setCamera(nextCam);
        setPulsePhase(p => (p + 0.014) % 1);
        if (rawT < 1) {
          cur.rafId = requestAnimationFrame(step);
        } else {
          cur.rafId = null;
        }
      };
      animRef.current.rafId = requestAnimationFrame(step);
    },
    [stopCameraAnim],
  );

  const flyIntoDepartment = useCallback(
    (teamId: string, inspectingMember = false) => {
      if (!inspectingMember) onDismissInspector?.();
      setActiveDrawerTeamId(teamId);
      setHoveredTeamId(null);
      setFocusedMemberId(null);
      if (selection.nodeAId || selection.nodeBId) setSelection(EMPTY_PANORAMA_SELECTION);
      const targetCam = computeFlyInCameraForCluster(sceneRef.current, teamId, width, height, {
        docked,
        drawerRightPx: drawerRight,
        drawerBottomPx: drawerBottom,
        currentYaw: cameraRef.current.yaw,
        currentPitch: cameraRef.current.pitch,
      });
      flyToCamera(targetCam, FLY_IN_DURATION_MS);
    },
    [width, height, docked, drawerRight, drawerBottom, onDismissInspector, selection.nodeAId, selection.nodeBId, setSelection, flyToCamera],
  );

  useImperativeHandle(navigationRef, () => ({
    snapshot: () => ({
      camera: animRef.current.rafId !== null ? animRef.current.to : cameraRef.current,
      team: activeDrawerTeamId,
    }),
    locate(departmentId, nodeId) {
      const scene = sceneRef.current;
      const person = nodeId && scene.stars.find(s => s.nodeId === nodeId);
      if (person && person.isUngrouped) {
        setHoveredTeamId(null);
        setActiveDrawerTeamId(null);
        setSelection(EMPTY_PANORAMA_SELECTION);
        setFocusedMemberId(person.nodeId);
        const camera = { ...cameraRef.current, focusTeamId: null, zoom: 1.65 };
        flyToCamera(computeFocusCameraForStar(scene, camera, person, width, height, docked));
        return;
      }
      if (!departmentId) return;
      const team = scene.teams.find(t => t.drillDeptId === departmentId || t.id === departmentId);
      if (!team || team.isUngrouped) return;
      flyIntoDepartment(team.id, !!nodeId);
      if (nodeId && team.subtreeNodeIds.includes(nodeId)) setFocusedMemberId(nodeId);
    },
  }), [flyIntoDepartment, activeDrawerTeamId, flyToCamera, height, width, docked, setSelection]);

  const fitTouch = useRef<{ x: number; y: number } | null>(null);
  const resetToFullPanorama = useCallback(() => {
    onDismissInspector?.();
    setActiveDrawerTeamId(null);
    setFocusedMemberId(null);
    setHoveredTeamId(null);
    if (selection.nodeAId || selection.nodeBId) setSelection(EMPTY_PANORAMA_SELECTION);
    flyToCamera(PANORAMA_3D_HOME_CAMERA, FLY_IN_DURATION_MS);
  }, [onDismissInspector, selection.nodeAId, selection.nodeBId, setSelection, flyToCamera]);

  const handleStageTapAt = useCallback(
    (x: number, y: number) => {
      const hit = hitTestPanorama3D(frameRef.current, x, y);
      if (hit?.kind === 'team') {
        flyIntoDepartment(hit.team.team.id);
        return;
      }
      if (hit?.kind === 'star') {
        const star = hit.star.star;
        if (hit.liveTask && onInspectMember) {
          setHoveredTeamId(null);
          onInspectMember(star.nodeId);
          return;
        }
        // At macro Zoom Out, clicking a grouped star still smoothly enters its star-system
        if (!star.isUngrouped && frameRef.current.zoomStage === 'out') {
          flyIntoDepartment(star.teamId);
          return;
        }
        setFocusedMemberId(star.nodeId);
        if (activeDrawerTeamId && star.teamId === activeDrawerTeamId && onInspectMember) {
          onInspectMember(star.nodeId);
        } else {
          setSelection(nextPanoramaStarSelection(selection, star.nodeId));
        }
        return;
      }
      const route = routeAt(routes, x, y, featuredEdgeId);
      if (route) {
        setOverRoute(null);
        openExchange(route.fromNodeId, route.toNodeId);
        setRecordId(route.id);
        return;
      }
      // Clicking empty deep space smoothly returns to full 1.0x panorama
      if (activeDrawerTeamId || cameraRef.current.zoom > 1.06 || Math.hypot(cameraRef.current.panX, cameraRef.current.panY) > 12) {
        resetToFullPanorama();
      } else if (selection.nodeAId || selection.nodeBId) {
        setSelection(EMPTY_PANORAMA_SELECTION);
      }
    },
    [flyIntoDepartment, activeDrawerTeamId, onInspectMember, selection, setSelection, resetToFullPanorama, routes, featuredEdgeId, openExchange],
  );

  const [overWork, setOverWork] = useState<string | null>(null);
  const teamAt = useCallback((x: number, y: number, mouse = false) => {
    const hit = hitTestPanorama3D(frameRef.current, x, y);
    const work = hit?.kind === 'star' && hit.liveTask ? hit.star.star.nodeId : null;
    setOverWork(mouse ? work : null);
    const { routes, featuredEdgeId } = routeRef.current;
    setOverRoute(!hit && mouse ? routeAt(routes, x, y, featuredEdgeId)?.id ?? null : null);
    if (work) return null;
    if (hit?.kind === 'team') return hit.team.team.id;
    return hit?.kind === 'star' && !hit.star.star.isUngrouped ? hit.star.star.teamId : null;
  }, []);
  const updateHoverAt = useCallback((x: number, y: number) => {
    setHoveredTeamId(teamAt(x, y));
  }, [teamAt]);

  // Web 2x DPR Canvas Drawing Effect
  const lightCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const webCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const motion = useRef({ camera, settleAt: 0 });
  useLayoutEffect(() => {
    if (Platform.OS !== 'web') return;
    const cv = webCanvasRef.current;
    const layer = lightCanvasRef.current;
    if (!cv || !layer) return;
    const ctx = cv.getContext('2d', { alpha: false });
    if (!ctx) return;
    const now = performance.now();
    motion.current = panoramaMotion(motion.current, camera, now);
    const { settleAt } = motion.current;
    const paint = (travel: boolean) => {
      const dpr = travel ? 1 : Math.min(2.5, Math.max(1, window.devicePixelRatio || 1));
      const targetW = Math.round(width * dpr);
      const targetH = Math.round(height * dpr);
      if (cv.width !== targetW) cv.width = targetW;
      if (cv.height !== targetH) cv.height = targetH;
      const { lights, traces, mask } = renderObservatoryCanvas2D(ctx, frame, {
        palette: P, presenting, dpr, hoveredTeamId, activeDrawerTeamId, focusedMemberId, baseFocus, selection,
        selRelatedNodeIds: selOverlay.relatedNodeIds, selActive: selOverlay.active, featuredEdgeId, stopped, reviewing: reviewing || paused, moving: travel,
      });
      // While dragging, paint the trails with the scene. Don't restart an
      // observer and a second full-canvas animation on every input event.
      layer.style.visibility = travel ? 'hidden' : 'visible';
      if (!travel) return illuminate(layer, width, height, lights, traces, reviewing || paused, mask);
    };
    if (now >= settleAt) return paint(false);
    paint(true);
    let dispose: (() => void) | undefined;
    const delay = Math.max(0, Math.ceil(settleAt - performance.now()));
    const restore = window.setTimeout(() => { dispose = paint(false); }, delay);
    return () => { window.clearTimeout(restore); dispose?.(); };
  }, [P, presenting, camera, frame, width, height, hoveredTeamId, activeDrawerTeamId, focusedMemberId, baseFocus, selection, selOverlay, featuredEdgeId, stopped, reviewing, paused]);

  // Web Pointer, Touch-Glide, Pinch, Wheel Semantic Zoom, and Escape Key Listeners
  const handleStageTapRef = useRef(handleStageTapAt);
  handleStageTapRef.current = handleStageTapAt;
  const updateHoverRef = useRef(updateHoverAt);
  updateHoverRef.current = updateHoverAt;
  const resetViewRef = useRef(resetToFullPanorama);
  resetViewRef.current = resetToFullPanorama;
  const applyZoom = useCallback((next: Panorama3DCamera) => {
    stopCameraAnim();
    setHoveredTeamId(null);
    setOverRoute(null);
    if (next.zoom <= 1.16) {
      setActiveDrawerTeamId(null);
      setFocusedMemberId(null);
    }
    cameraRef.current = next;
    setCamera(next);
  }, [stopCameraAnim]);
  const drawerActiveRef = useRef(activeDrawerTeamId);
  drawerActiveRef.current = activeDrawerTeamId;

  useEffect(() => {
    if (Platform.OS !== 'web') return;
    const cv = webCanvasRef.current;
    if (!cv) return;

    const pointers = new Map<number, { x: number; y: number; startX: number; startY: number; pointerType: string }>();
    let hoverOrigin: { x: number; y: number } | null = null;
    const hoverElement = () => hoverCardRef.current as unknown as HTMLElement | null;
    let previewTimer: number | undefined;
    const cancelPreview = () => {
      if (previewTimer !== undefined) window.clearTimeout(previewTimer);
      previewTimer = undefined;
    };
    let dragged = false;
    let pinch: StudioPinch | null = null;

    const getLocalPos = (ev: PointerEvent | WheelEvent) => {
      const rect = cv.getBoundingClientRect();
      return { x: ev.clientX - rect.left, y: ev.clientY - rect.top };
    };

    const onPointerDown = (ev: PointerEvent) => {
      cancelPreview();
      if (ev.button !== 0 && ev.pointerType === 'mouse') return;
      const pt = getLocalPos(ev);
      pointers.set(ev.pointerId, { x: pt.x, y: pt.y, startX: pt.x, startY: pt.y, pointerType: ev.pointerType });
      if (pointers.size === 1) {
        dragged = false;
        if (ev.pointerType === 'touch') {
          setTouchingStage(true);
          updateHoverRef.current(pt.x, pt.y);
        }
      } else if (pointers.size === 2) {
        setHoveredTeamId(null);
        const pts = [...pointers.values()];
        stopCameraAnim();
        pinch = pinchPair(pts[0], pts[1]);
        dragged = true;
      }
      try {
        cv.setPointerCapture(ev.pointerId);
      } catch {
        // Synthetic test events may omit active pointerId capture
      }
    };

    const onPointerMove = (ev: PointerEvent) => {
      const pt = getLocalPos(ev);
      const tracked = pointers.get(ev.pointerId);
      if (!tracked) {
        cancelPreview();
        // Do not switch to a neighbour in the gap on the way to the card.
        const cursor = { x: ev.clientX, y: ev.clientY };
        const card = hoverElement();
        if (hoverOrigin && card && headingToTeamCard(hoverOrigin, cursor, card.getBoundingClientRect())) return;
        hoverOrigin = cursor;
        // Passing over a busy team must not put its clickable preview in
        // front of the next label. Only mouse previews wait for a pause.
        const team = teamAt(pt.x, pt.y, ev.pointerType === 'mouse');
        if (!team || ev.pointerType !== 'mouse') {
          setHoveredTeamId(team);
          return;
        }
        if (card) setHoveredTeamId(prev => prev === team ? prev : null);
        previewTimer = window.setTimeout(() => {
          previewTimer = undefined;
          if (teamAt(pt.x, pt.y) === team) setHoveredTeamId(team);
        }, 160);
        return;
      }

      const dx = pt.x - tracked.x;
      const dy = pt.y - tracked.y;
      tracked.x = pt.x;
      tracked.y = pt.y;

      if (pointers.size >= 2 && pinch) {
        const [a, b] = pointers.values();
        const current = pinchPair(a, b);
        applyZoom(zoomPanoramaAt(cameraRef.current, width, height, current.distance / pinch.distance, pinch.center, current.center));
        pinch = current;
        return;
      }
      const travel = Math.hypot(pt.x - tracked.startX, pt.y - tracked.startY);
      if (tracked.pointerType === 'touch' && cameraRef.current.zoom < 1.32) {
        // At macro Zoom Out, 1-finger touch-move glides across star-systems to preview hover cards!
        if (travel > 8) dragged = true;
        updateHoverRef.current(pt.x, pt.y);
        return;
      }

      if (travel > 6) {
        dragged = true;
        setOverRoute(null);
        stopCameraAnim();
        setHoveredTeamId(null);
        setCamera(prev => {
          if (ev.shiftKey) {
            return clampPanorama3DCamera({
              ...prev,
              yaw: prev.yaw + dx * 0.0045,
              pitch: prev.pitch + dy * 0.0038,
            });
          }
          return clampPanorama3DCamera({
            ...prev,
            panX: prev.panX + dx,
            panY: prev.panY + dy,
          });
        });
      }
    };

    const onPointerUp = (ev: PointerEvent) => {
      const tracked = pointers.get(ev.pointerId);
      const pt = getLocalPos(ev);
      pointers.delete(ev.pointerId);
      if (!pointers.size) setTouchingStage(false);
      if (ev.type === 'pointercancel') setHoveredTeamId(null);
      if (pointers.size < 2) pinch = null;
      else {
        const [a, b] = pointers.values();
        pinch = pinchPair(a, b);
      }
      try {
        if (cv.hasPointerCapture(ev.pointerId)) cv.releasePointerCapture(ev.pointerId);
      } catch {
        // Ignore synthetic capture release errors
      }
      if (ev.type === 'pointerup' && tracked && !dragged && pointers.size === 0) {
        handleStageTapRef.current(pt.x, pt.y);
      }
    };

    const onPointerLeave = (ev: PointerEvent) => {
      cancelPreview();
      setOverWork(null);
      setOverRoute(null);
      hoverOrigin = null;
      if (pointers.size || ev.pointerType === 'touch') return;
      if (ev.relatedTarget instanceof Node && hoverElement()?.contains(ev.relatedTarget)) return;
      setHoveredTeamId(null);
    };

    const onWheel = (ev: WheelEvent) => {
      cancelPreview();
      ev.preventDefault();
      stopCameraAnim();
      const pt = getLocalPos(ev);
      const factor = wheelZoomFactor(ev.deltaY, ev.deltaMode, ev.ctrlKey);
      applyZoom(zoomPanoramaAt(cameraRef.current, width, height, factor, pt));
    };

    const onKeyDown = (ev: KeyboardEvent) => {
      if (studioEscape(ev)) {
        cancelPreview();
        setOverRoute(null);
        setHoveredTeamId(null);
        const cam = cameraRef.current;
        if (drawerActiveRef.current || Math.abs(cam.zoom - 1) > 0.01 || Math.hypot(cam.panX, cam.panY) > 10) {
          ev.preventDefault();
          resetViewRef.current();
        }
      }
    };

    // pointerup may open a team sheet under the finger. A synthesized mouse
    // click would select a second team on that newly mounted sheet.
    const onTouchEnd = (event: TouchEvent) => {
      if (event.cancelable) event.preventDefault();
    };
    cv.addEventListener('touchend', onTouchEnd, { passive: false });
    cv.addEventListener('pointerdown', onPointerDown);
    cv.addEventListener('pointermove', onPointerMove);
    cv.addEventListener('pointerup', onPointerUp);
    cv.addEventListener('pointercancel', onPointerUp);
    cv.addEventListener('pointerleave', onPointerLeave);
    cv.addEventListener('wheel', onWheel, { passive: false });
    window.addEventListener('keydown', onKeyDown);

    return () => {
      cancelPreview();
      if (pointers.size) setTouchingStage(false);
      cv.removeEventListener('touchend', onTouchEnd);
      cv.removeEventListener('pointerdown', onPointerDown);
      cv.removeEventListener('pointermove', onPointerMove);
      cv.removeEventListener('pointerup', onPointerUp);
      cv.removeEventListener('pointercancel', onPointerUp);
      cv.removeEventListener('pointerleave', onPointerLeave);
      cv.removeEventListener('wheel', onWheel);
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [width, height, stopCameraAnim, applyZoom, teamAt]);

  // Native Touch Handlers (1-finger glide/pan + 2-finger pinch Semantic Zoom without PanResponder)
  const nativeTouchRef = useRef<{
    startX: number;
    startY: number;
    lastX: number;
    lastY: number;
    pinch: StudioPinch | null;
    moved: boolean;
  }>({ startX: 0, startY: 0, lastX: 0, lastY: 0, pinch: null, moved: false });

  const handleNativeTouchStart = useCallback(
    (e: any) => {
      const touches = e?.nativeEvent?.touches ?? [];
      setTouchingStage(touches.length > 0);
      if (touches.length >= 2) {
        stopCameraAnim();
        setHoveredTeamId(null);
        nativeTouchRef.current.pinch = pinchPair(
          { x: touches[0].locationX, y: touches[0].locationY }, { x: touches[1].locationX, y: touches[1].locationY },
        );
        nativeTouchRef.current.moved = true;
      } else if (touches.length === 1) {
        const tx = touches[0].locationX ?? 0;
        const ty = touches[0].locationY ?? 0;
        nativeTouchRef.current = {
          startX: tx,
          startY: ty,
          lastX: tx,
          lastY: ty,
          pinch: null,
          moved: false,
        };
        updateHoverAt(tx, ty);
      }
    },
    [stopCameraAnim, updateHoverAt],
  );

  const handleNativeTouchMove = useCallback(
    (e: any) => {
      const touches = e?.nativeEvent?.touches ?? [];
      const st = nativeTouchRef.current;
      if (touches.length >= 2 && st.pinch) {
        const current = pinchPair(
          { x: touches[0].locationX, y: touches[0].locationY }, { x: touches[1].locationX, y: touches[1].locationY },
        );
        applyZoom(zoomPanoramaAt(cameraRef.current, width, height, current.distance / st.pinch.distance, st.pinch.center, current.center));
        st.pinch = current;
        return;
      }
      if (touches.length === 1) {
        const tx = touches[0].locationX ?? 0;
        const ty = touches[0].locationY ?? 0;
        const dx = tx - st.lastX;
        const dy = ty - st.lastY;
        st.lastX = tx;
        st.lastY = ty;
        if (Math.hypot(tx - st.startX, ty - st.startY) > 7) st.moved = true;
        if (cameraRef.current.zoom < 1.32) {
          updateHoverAt(tx, ty);
        } else if (st.moved) {
          stopCameraAnim();
          setCamera(prev => clampPanorama3DCamera({ ...prev, panX: prev.panX + dx, panY: prev.panY + dy }));
        }
      }
    },
    [stopCameraAnim, updateHoverAt, applyZoom, width, height],
  );

  const handleNativeTouchEnd = useCallback(
    (e: any) => {
      const st = nativeTouchRef.current;
      if (st.pinch && e.nativeEvent.touches?.length === 1) {
        const remaining = e.nativeEvent.touches[0];
        st.lastX = remaining.locationX;
        st.lastY = remaining.locationY;
        st.pinch = null;
      }
      if (e.nativeEvent.touches?.length) return;
      setTouchingStage(false);
      if (!st.moved) {
        const changed = e?.nativeEvent?.changedTouches?.[0];
        const tx = changed?.locationX ?? st.lastX;
        const ty = changed?.locationY ?? st.lastY;
        handleStageTapAt(tx, ty);
      }
    },
    [handleStageTapAt],
  );

  const handleSwap = useCallback(() => {
    if (onSwapPair) onSwapPair();
    else setSelection(swapPanoramaSelection(selection));
  }, [onSwapPair, selection, setSelection]);

  const stepZoom = useCallback(
    (factor: number) => {
      // Repeated taps accumulate, even when the preceding step is still animating.
      const cur = animRef.current.rafId !== null ? animRef.current.to : cameraRef.current;
      const center = {
        x: (width - (activeDrawerTeamId ? drawerRight : 0)) / 2,
        y: (height - (activeDrawerTeamId ? drawerBottom : 0)) / 2,
      };
      const next = zoomPanoramaAt(cur, width, height, factor, center);
      setHoveredTeamId(null);
      if (next.zoom <= 1.16) {
        setActiveDrawerTeamId(null);
        setFocusedMemberId(null);
      }
      flyToCamera(next, 165);
    },
    [width, height, drawerRight, drawerBottom, activeDrawerTeamId, flyToCamera],
  );

  const filters: ReadonlyArray<{ id: PanoramaStatusFilter; label: string; dot?: string }> = [
    { id: 'all', label: t('studio.panoramaFilterAll') },
    { id: 'working', label: t('studio.panoramaFilterWorking'), dot: P.emerald },
    { id: 'fault', label: t('studio.panoramaFilterFault'), dot: P.rose },
  ];

  const compactBar = width < 820;
  // Reuse the scope pill's reserved space at zoom. Clicking the handoff
  // opens this record even if the same two people collaborated several times.
  const zoomAction = !compactBar && !selection.nodeAId && !focusedMemberId && navigationRef ? zoomedExchange : undefined;
  const isModifiedView =
    Boolean(activeDrawerTeamId)
    || Math.abs(camera.zoom - PANORAMA_3D_HOME_CAMERA.zoom) > 0.005
    || Math.hypot(camera.panX, camera.panY) > 12;

  const inlineKey = compactDock || (docked && frame.zoomStage === 'out');
  const gradesOnly = compactDock && (width < 565 || isModifiedView);
  const zoomText = String(Math.round(camera.zoom * 100));
  const zoomStageLabel =
    frame.zoomStage === 'out'
      ? t('studio.v4.zoomOutLabel', { zoom: zoomText })
      : frame.zoomStage === 'mid'
        ? t('studio.v4.zoomMidLabel', { zoom: zoomText })
        : t('studio.v4.zoomInLabel', { zoom: zoomText });

  const tierLabelOf = (lvl: 1 | 2 | 3) =>
    lvl === 1 ? t('studio.v4.tierL1') : lvl === 2 ? t('studio.v4.tierL2') : t('studio.v4.tierL3');

  const memberStatusLabel = (st: PanoramaStarStatus) =>
    st === 'working'
      ? t('studio.nodeWorkingLive')
      : st === 'idle'
        ? t('studio.nodeStatusIdle')
        : st === 'fault' || st === 'offline'
          ? t('studio.nodeFaulted')
          : t('studio.nodeStatusOnline');

  const hoverCardPos = useMemo(() => {
    if (!hoverSummary) return null;
    const rightLimit = width - (overlay && wideDrawer ? 316 : 16);
    const reserved = labels.map(({ left, top, width }) => ({ left, top, width, height: 28 }));
    if (exchange && position) {
      reserved.push({ ...position, top: height - position.bottom - position.height });
    }
    return teamCardPosition(hoverSummary, cardHeight, rightLimit, availableHeight, reserved);
  }, [hoverSummary, width, height, availableHeight, cardHeight, overlay, wideDrawer, labels, exchange, position]);

  const located = focusedMemberId && !activeDrawerTeamId && !selection.nodeAId
    ? frame.stars.find(ps => ps.star.isUngrouped && ps.star.nodeId === focusedMemberId)
    : undefined;
  const selectedStarA = useMemo(
    () => (selection.nodeAId ? scene.stars.find(s => s.nodeId === selection.nodeAId) ?? null : null),
    [scene.stars, selection.nodeAId],
  );

  const stageCursor =
    Platform.OS === 'web'
      ? ({ cursor: hoveredTeamId || overWork || (overRoute && routes.length) ? 'pointer' : frame.zoomStage !== 'out' ? 'grab' : 'default' } as object)
      : null;

  const stage = (
    <>
      {/* Main Interactive Observatory Stage: 2x DPR HTML5 Canvas on Web, Svg Fallback on Native */}
      {Platform.OS === 'web' ? (
        <View testID="panorama-stage-hit" style={{ width, height }}>
          <canvas
            ref={webCanvasRef}
            style={{
              width,
              height,
              display: 'block',
              touchAction: 'none',
              userSelect: 'none',
              ...(stageCursor as Record<string, string>),
            }}
          />
          <canvas
            ref={lightCanvasRef}
            aria-hidden="true"
            style={{ position: 'absolute', top: 0, left: 0, width, height, pointerEvents: 'none' }}
          />
        </View>
      ) : (
        <View
          testID="panorama-stage-hit"
          onTouchStart={handleNativeTouchStart}
          onTouchMove={handleNativeTouchMove}
          onTouchEnd={handleNativeTouchEnd}
          onTouchCancel={() => {
            nativeTouchRef.current.moved = true;
            nativeTouchRef.current.pinch = null;
            setTouchingStage(false);
            setHoveredTeamId(null);
          }}
          style={{ width, height }}
        >
          <Svg width={width} height={height} viewBox={`0 0 ${width} ${height}`}>
            <Defs>
              <RadialGradient id="v4-bg" cx="50%" cy="50%" r="68%">
                <Stop offset="0%" stopColor={sky.center} stopOpacity="1" />
                <Stop offset="56%" stopColor={sky.middle} stopOpacity="1" />
                <Stop offset="100%" stopColor={sky.edge} stopOpacity="1" />
              </RadialGradient>
              <RadialGradient id="star-light" cx="50%" cy="50%" r="50%">
                <Stop offset="0%" stopColor={P.cyanSoft} stopOpacity={0.65} />
                <Stop offset="35%" stopColor={P.cyan} stopOpacity={0.19} />
                <Stop offset="100%" stopColor={P.cyan} stopOpacity={0} />
              </RadialGradient>
              {!!frame.labelBoxes?.length && (
                <ClipPath id="route-gaps">
                  <Path clipRule="evenodd" d={`M0 0H${width}V${height}H0Z` + frame.labelBoxes.map(({ x, y, w, h }) =>
                    `M${x - w / 2} ${y - h / 2}v${h}h${w}v-${h}Z`).join('')} />
                </ClipPath>
              )}
            </Defs>
            <Rect x={0} y={0} width={width} height={height} fill="url(#v4-bg)" />
            {P.mode === 'light' && <Path d={paperGrid(width, height)} fill="none" stroke="#3D6397" strokeOpacity={.16} strokeWidth={.85} />}
            {P.mode === 'light' ? paperTeams(frame).map(area => (
              <Path key={area.id} d={area.path} fill={area.fill} stroke={area.rim} strokeWidth={area.working ? 1.5 : .85} opacity={area.working ? .91 : .84} />
            )) : <Path d={frame.ambientDust.map(p => `M${p.x.toFixed(1)} ${p.y.toFixed(1)}h0.6`).join(' ')}
              stroke={P.blue} strokeWidth={0.85} strokeLinecap="round" opacity={0.23} />}
            {P.mode !== 'light' && frame.hierarchyEdges.map((he, idx) => (
              <Path
                key={`he-${idx}`}
                d={`M${he.x1.toFixed(1)},${he.y1.toFixed(1)} Q${he.cx.toFixed(1)},${he.cy.toFixed(1)} ${he.x2.toFixed(1)},${he.y2.toFixed(1)}`}
                fill="none"
                stroke={P.blue}
                strokeWidth={0.85}
                opacity={he.alpha}
              />
            ))}
            <G clipPath={frame.labelBoxes?.length ? 'url(#route-gaps)' : undefined}>
              {frame.sunPlanetLinks.map(sp => (
                <G key={sp.id}>
                  <Path
                    d={`M${sp.x1.toFixed(1)},${sp.y1.toFixed(1)} Q${sp.cx.toFixed(1)},${sp.cy.toFixed(1)} ${sp.x2.toFixed(1)},${sp.y2.toFixed(1)}`}
                    fill="none"
                    stroke={sp.kind === 'delivery' ? routeInk.amber : routeInk.cyan}
                    strokeWidth={0.9}
                    opacity={0.48}
                  />
                  <Circle cx={sp.pulseX} cy={sp.pulseY} r={1.4} fill={sp.kind === 'delivery' ? routeInk.amber : routeInk.cyan} />
                </G>
              ))}
              {frame.arcs.map(arc => stopped.has(arc.id) ? (
                <Path key={arc.id} d={arc.pathD} stroke={P.rose} strokeDasharray="5 5" strokeWidth={1.5} opacity={.72} fill="none" />
              ) : (
                <G key={arc.id} opacity={featuredEdgeId && arc.id !== featuredEdgeId ? .38 : 1}>
                  <Path
                    d={arc.pathD}
                    fill="none"
                    stroke={arc.kind === 'delivery' ? routeInk.amber : routeInk.cyan}
                    strokeWidth={arc === svgRoute ? 2 : 1}
                    opacity={arc === svgRoute ? .86 : .38}
                  />
                  <Path d={arc.tailPoints.map((p, i) => `${i ? 'L' : 'M'}${p.x.toFixed(1)} ${p.y.toFixed(1)}`).join(' ')}
                    fill="none" stroke={arc.kind === 'delivery' ? routeInk.amber : routeInk.cyan} strokeWidth={1.6} opacity={0.85} />
                  <Circle cx={arc.headX} cy={arc.headY} r={7} fill="url(#star-light)" />
                  <Circle cx={arc.headX} cy={arc.headY} r={2} fill={arc.kind === 'delivery' ? routeInk.amber : routeInk.cyan} />
                </G>
              ))}
              {frame.labelBoxes && frame.memberLabels.map(({ liveTask, leader, alpha, nodeId }) => !liveTask && leader && (
                <Line key={`guide-${nodeId}`} x1={leader.x} y1={leader.y} x2={leader.toX} y2={leader.toY}
                  stroke="#789B96" strokeWidth={.9} opacity={alpha * .8} />
              ))}
            </G>
            {P.mode !== 'light' && frame.stars.filter(p => p.star.gradeRank >= 3 && p.star.visualStatus !== 'offline').map(p => (
              <G key={`halo-${p.star.nodeId}`} opacity={p.alpha * .46}>
                <Circle cx={p.x} cy={p.y} r={p.r * 2.6} fill="url(#star-light)" />
                <Path d={`M${p.x - p.r * 3.6} ${p.y}h${p.r * 7.2} M${p.x} ${p.y - p.r * 2}v${p.r * 4}`}
                  stroke={starCoreColor(p.star.visualStatus, p.star.domainTint, P)} strokeWidth={0.9} opacity={0.78} />
              </G>
            ))}
            {frame.stars.map(ps => {
              const endpoint = svgRoute?.fromNodeId === ps.star.nodeId || svgRoute?.toNodeId === ps.star.nodeId;
              const hot = !selOverlay.active && baseFocus.active && baseFocus.highlightedNodeIds.has(ps.star.nodeId);
              const dimMult = !selOverlay.active && baseFocus.isHoverOnly && !hot ? 0.92 : 1;
              return (
                <G key={ps.star.nodeId}>
                {endpoint ? (
                  <Circle cx={ps.x} cy={ps.y} r={ps.r + 3.4} stroke={svgRoute?.kind === 'delivery' ? routeInk.amber : routeInk.cyan}
                    strokeWidth={1.45} fill="none" />
                ) : ps.star.visualStatus === 'working' && (
                  <Circle cx={ps.x} cy={ps.y} r={ps.r + 2} stroke={P.emerald} strokeWidth={1} fill="none" opacity={ps.alpha * dimMult * .45} />
                )}
                <Circle
                  cx={ps.x}
                  cy={ps.y}
                  r={ps.r}
                  fill={starCoreColor(ps.star.visualStatus, ps.star.domainTint, P)}
                  opacity={stageOpacity(ps, presenting && frame.zoomStage === 'out') * dimMult}
                />
                </G>
              );
            })}
            {frame.domains.filter(d => d.showLabel).map(d => (
              <SvgText
                key={`dom-${d.domain.id}`}
                x={d.labelX}
                y={d.labelY + (P.mode === 'light' ? 5 : 0)}
                textAnchor="middle"
                fontSize={14}
                fontWeight="600"
                fill={P.textBright}
              >
                {`${d.domain.name} ${d.domain.count}`}
              </SvgText>
            ))}
            {frame.teams
              .filter(td => td.showLabel)
              .map(td => (
                <SvgText
                  key={`tl-${td.team.id}`}
                  x={td.labelX}
                  y={td.labelY + (P.mode === 'light' ? 4 : 0)}
                  textAnchor="middle"
                  fontSize={td.team.orgLevel === 3 ? 10 : 11}
                  fontWeight="500"
                  fill={P.text}
                >
                  {td.team.displayLabel}
                </SvgText>
              ))}
            {frame.memberLabels.map(({ liveTask, leader, alpha, nodeId }) => liveTask && leader && (
              <Line key={`work-${nodeId}`} x1={leader.x} y1={leader.y} x2={leader.toX} y2={leader.toY}
                stroke="#067C67" strokeWidth={1.35} opacity={alpha * .8} />
            ))}
            {frame.labelBoxes && frame.memberLabels.filter(m => !m.liveTask).map(m => (
              <G key={`name-${m.nodeId}`} opacity={m.alpha}>
                <SvgText x={m.x} y={m.y + (m.taskChip ? -3 : 4)} textAnchor="middle" fontSize={11}
                  fontWeight="500" fill={P.textBright}>{`${m.nameText} ${m.badgeText}`}</SvgText>
                {m.taskChip && <SvgText x={m.x} y={m.y + 11} textAnchor="middle" fontSize={10}
                  fill={P.textSecondary}>{m.taskChip}</SvgText>}
              </G>
            ))}
          </Svg>
        </View>
      )}

      {/* Zero-footprint non-interactive anchor markers for accessibility & E2E coordinate resolution */}
      <View pointerEvents="none" style={{ position: 'absolute', left: 0, top: 0, width, height }}>
        {/* Let the underlying map own drags, taps and pinches, including on
            the caption. The same projected rectangles reserve space for text,
            portraits, route clipping and the inspector tap target. */}
        {frame.memberLabels.map(m => m.liveTask && m.alpha > .04 && (
          <View key={m.nodeId} testID={`panorama-work-${m.nodeId}`} pointerEvents="none"
            style={{ position: 'absolute', left: m.x - m.w / 2, top: m.y - m.h / 2, width: m.w, height: m.h,
              opacity: m.alpha, borderRadius: radius.control, paddingHorizontal: 10, flexDirection: 'row', alignItems: 'center', gap: 9,
              backgroundColor: overWork === m.nodeId ? '#EBFFF7' : '#FFFFFF', borderWidth: 1,
              borderColor: overWork === m.nodeId ? '#078264' : '#8BCDBB',
              boxShadow: '0 3px 9px rgba(29,75,84,.12)' }}>
            {frame.zoomStage === 'out' && (
              <StudioPersonMark alias={m.liveTask.alias} avatarUrl={m.liveTask.avatarUrl} size={32} working />
            )}
            <View style={{ flex: 1, minWidth: 0 }}>
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
                {frame.zoomStage !== 'out' && <View style={{ width: 7, height: 7, borderRadius: radius.pill, backgroundColor: P.emeraldStrong }} />}
                <Text numberOfLines={1} fixedSize style={{ ...studioReadingFont, fontSize: 13, lineHeight: 19, fontWeight: '600',
                  flex: 1, color: '#123F39' }}>{m.nameText}</Text>
                <Ionicons name="chevron-forward" size={13} color={P.emerald} />
              </View>
              <Text numberOfLines={1} fixedSize style={{ ...studioReadingFont, fontSize: 12, lineHeight: 18, color: '#38596A' }}>{m.taskChip}</Text>
            </View>
          </View>
        ))}
        {frame.portraits?.size ? (
          <PanoramaPortraits portraits={frame.portraits}
            selected={selection.nodeAId || focusedMemberId ? portraitPriority : undefined}
            related={selOverlay.active ? selOverlay.relatedNodeIds : undefined}
            filtered={hasSearchOrFilter ? baseFocus.highlightedNodeIds : undefined} />
        ) : null}
        {frame.teams.map(td => Platform.OS === 'web' ? (
          <div
            key={td.team.id}
            data-testid={`panorama-team-anchor-${td.team.id}`}
            style={{ position: 'absolute', left: 0, top: 0, width: 4, height: 4, pointerEvents: 'none',
              transform: `translate(${td.x - 2}px,${td.y - 2}px)` }}
          />
        ) : (
          <View
            key={`anchor-${td.team.id}`}
            testID={`panorama-team-anchor-${td.team.id}`}
            style={{ position: 'absolute', left: td.x - 2, top: td.y - 2, width: 4, height: 4 }}
          />
        ))}
      </View>

      {position && exchange && (
        <StudioExchange key={exchange.item.id} exchange={exchange} headline={!!headline}
          position={position} labels={labels} selected={pairSelected} reviewing={reviewing} onOpen={openExchange} />
      )}

      {/* Minimalist Floating Top Control Bar */}
      <View
        testID="panorama-topbar"
        pointerEvents="box-none"
        style={{
          display: short && overlay ? 'none' : 'flex',
          position: 'absolute',
          top: zoomAction ? 6 : 12,
          left: 16,
          right: 16,
          flexDirection: 'row',
          alignItems: 'center',
          justifyContent: 'flex-end',
          gap: 8,
          flexWrap: 'wrap',
        }}
      >
        {!navigationRef && (
        <View
          style={{
            flexDirection: 'row',
            alignItems: 'center',
            gap: 6,
            paddingHorizontal: 10,
            height: 32,
            borderRadius: radius.pill,
            backgroundColor: P.floatingPillBg,
            borderWidth: 1,
            borderColor: searchQuery.trim() ? P.cyanBorder : P.border,
            width: compactBar ? 156 : 196,
            ...webGlassStyle,
          }}
        >
          <Ionicons name="search-outline" size={14} color={P.textSecondary} />
          <TextInput
            testID="panorama-search-input"
            value={searchQuery}
            onChangeText={setSearchQuery}
            placeholder={t('studio.panoramaSearchPlaceholder')}
            placeholderTextColor={P.textMuted}
            style={{ flex: 1, color: P.textBright, fontSize: 12, paddingVertical: 0, outlineStyle: 'none' } as object}
          />
          {searchQuery.length > 0 && (
            <Pressable testID="panorama-search-clear" accessibilityRole="button" onPress={() => setSearchQuery('')}>
              <Ionicons name="close-circle" size={14} color={P.textSecondary} />
            </Pressable>
          )}
        </View>
        )}

        <View
          testID="panorama-status-filters"
          style={{
            flexDirection: 'row',
            alignItems: 'center',
            gap: 2,
            padding: 3,
            height: 32,
            borderRadius: radius.pill,
            backgroundColor: P.floatingPillBg,
            borderWidth: 1,
            borderColor: P.border,
            ...webGlassStyle,
          }}
        >
          {filters.map(f => {
            const active = statusFilter === f.id;
            const work = active && f.id === 'working' && P.mode === 'light';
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
                  backgroundColor: work ? P.emeraldSoft : active ? P.cyanSoft : 'transparent',
                  borderWidth: active ? 1 : 0,
                  borderColor: work ? P.emeraldBorder : active ? P.cyanBorder : 'transparent',
                }}
              >
                {f.dot && <View style={{ width: 6, height: 6, borderRadius: radius.pill, backgroundColor: f.dot }} />}
                <Text style={{ fontSize: 11.5, fontWeight: active ? '600' : '500', color: active ? P.textBright : P.textSecondary }}>
                  {f.label}
                </Text>
              </Pressable>
            );
          })}
        </View>

        {zoomAction ? (
          <Pressable testID="panorama-zoom-exchange" accessibilityRole="button"
            accessibilityLabel={`${zoomAction.from.displayName} → ${zoomAction.to.displayName} · ${zoomAction.item.summary}`}
            onPress={() => {
              openExchange(zoomAction.from.nodeId, zoomAction.to.nodeId);
              setRecordId(zoomAction.edgeId);
            }}
            style={({ pressed, hovered, focused }: { pressed: boolean; hovered?: boolean; focused?: boolean }) => ({
              width: 176, height: 44, borderRadius: radius.control, paddingHorizontal: 9,
              backgroundColor: pressed || hovered ? STUDIO_DAY.blueSoft : P.cardBg,
              borderWidth: 1, borderColor: focused || hovered ? routeInk.blue : routeInk.blueBorder,
              justifyContent: 'center',
            })}>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 4 }}>
              <Text fixedSize numberOfLines={1} style={{ ...studioReadingFont, color: routeInk.blue, fontSize: 12, flexShrink: 1 }}>{zoomAction.from.displayName}</Text>
              <Ionicons name="arrow-forward" size={13} color={routeInk.cyan} />
              <Text fixedSize numberOfLines={1} style={{ ...studioReadingFont, color: routeInk.blue, fontSize: 12, flexShrink: 1 }}>{zoomAction.to.displayName}</Text>
              <Ionicons name="chevron-forward" size={12} color={routeInk.cyan} />
            </View>
            <Text fixedSize numberOfLines={1} style={{ ...studioReadingFont, color: routeInk.text, fontSize: 12, lineHeight: 18 }}>{zoomAction.item.summary}</Text>
          </Pressable>
        ) : !compactBar && !(headline && exchange) && (
          <View
            testID="panorama-scope-pill"
            style={{
              flexDirection: 'row',
              alignItems: 'center',
              gap: 8,
              height: 32,
              paddingHorizontal: 12,
              borderRadius: radius.pill,
              backgroundColor: P.floatingPillBg,
              borderWidth: 1,
              borderColor: P.border,
              ...webGlassStyle,
            }}
          >
            <View style={{ width: 6, height: 6, borderRadius: radius.pill, backgroundColor: P.cyan }} />
            <Text style={{ fontSize: 12, fontWeight: '600', color: P.textBright }}>{t('studio.orgAll')}</Text>
            <Text style={{ fontSize: 11, color: P.textMuted }}>|</Text>
            <Text style={{ fontSize: 11.5, color: P.textSecondary }}>{windowLabel || t('studio.panoramaWindowLabel')}</Text>
          </View>
        )}
      </View>

      {/* Hover / Touch-Move Frosted-Glass Summary Float-Card */}
      {located && (
        <View testID="panorama-located-employee" pointerEvents="none"
          style={{ position: 'absolute', top: located.y - 44, left: Math.max(8, Math.min(width - 184, located.x - 88)),
            width: 176, alignItems: 'center' }}>
          <View style={{ maxWidth: '100%', backgroundColor: P.cardBg, flexDirection: 'row', gap: 5, alignItems: 'center',
            borderColor: P.cyanBorder, borderWidth: 1, borderRadius: radius.pill, paddingHorizontal: 7, paddingVertical: 4 }}>
            <StudioPortrait alias={located.star.alias} avatarUrl={located.star.avatarUrl} size={22} />
            <Text numberOfLines={1} style={{ flexShrink: 1, color: P.textBright, fontWeight: '600', fontSize: 12 }}>
              {located.star.displayName}
            </Text>
          </View>
        </View>
      )}
      {hoverSummary && hoverCardPos && (
        <View
          ref={hoverCardRef}
          testID="panorama-hover-card"
          pointerEvents={touchingStage ? 'none' : 'auto'}
          onPointerLeave={event => {
            if (event.nativeEvent.pointerType === 'mouse') setHoveredTeamId(null);
          }}
          onLayout={e => setCardHeight(Math.ceil(e.nativeEvent.layout.height))}
          style={{
            position: 'absolute', left: hoverCardPos.left, top: hoverCardPos.top, width: hoverCardPos.width,
            borderRadius: radius.surface, borderWidth: 1, borderColor: P.borderBright,
            backgroundColor: P.hubCardBg, shadowColor: '#020617',
            shadowOpacity: P.mode === 'light' ? 0.12 : 0.55,
            shadowRadius: 18, shadowOffset: { width: 0, height: 8 },
            ...webGlassStyle,
          }}
        >
          <Pressable accessibilityRole="button" accessibilityLabel={t('studio.enterGroup', { group: hoverSummary.displayName })}
            onPress={() => flyIntoDepartment(hoverSummary.team.id)}
            style={({ pressed, hovered, focused }: RowState) => ({
              paddingHorizontal: 13, paddingTop: 11, paddingBottom: recipient ? 8 : 11, gap: 6,
              borderRadius: radius.surface, backgroundColor: pressed || hovered || focused ? P.cardHoverBg : 'transparent',
            })}>
          {/* Tier badge + optional parent subtitle + total member pill */}
          <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 6 }}>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6, flexShrink: 1 }}>
              <View
                style={{
                  paddingHorizontal: 6,
                  paddingVertical: 2,
                  borderRadius: radius.mark,
                  backgroundColor: P.cyanSoft,
                  borderWidth: 1,
                  borderColor: P.cyanBorder,
                }}
              >
                <Text style={{ fontSize: 10, fontWeight: '600', color: P.cyan }}>
                  {tierLabelOf(hoverSummary.orgLevel)}
                </Text>
              </View>
              {hoverSummary.parentDisplayName && (
                <Text numberOfLines={1} style={{ fontSize: 10.5, color: P.textSecondary, flexShrink: 1 }}>
                  {t('studio.v4.parentPrefix', { name: hoverSummary.parentDisplayName })}
                </Text>
              )}
            </View>
            <Text style={{ fontSize: 11.5, fontWeight: '600', color: P.text }}>{hoverSummary.totalCount}</Text>
          </View>

          {/* Department Name */}
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
            <Text numberOfLines={1} style={{ flex: 1, fontSize: 15, fontWeight: '600', color: P.textBright }}>
              {hoverSummary.displayName}
            </Text>
            {recipient && <View testID="panorama-hover-action" style={{ flexDirection: 'row', alignItems: 'center' }}>
              <Text style={{ color: W.accent, fontSize: 12 }}>{t('studio.teamDetails')}</Text>
              <Ionicons name="chevron-forward" size={14} color={W.accent} />
            </View>}
          </View>

          {/* Commander + Grade Badge */}
          {hoverSummary.commanderMember && <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
            <StudioPortrait alias={hoverSummary.commanderMember.alias} avatarUrl={hoverSummary.commanderMember.avatarUrl} size={22} />
            <Text style={{ fontSize: 11, color: P.textSecondary }}>{t('studio.v4.commander')}</Text>
            <Text numberOfLines={1} style={{ fontSize: 11.5, fontWeight: '600', color: P.text, flexShrink: 1 }}>
              {hoverSummary.commanderName}
            </Text>
            {(() => {
              const gp = gradePillPalette(parseStudioGradeRank(hoverSummary.commanderGrade), P);
              return (
                <View
                  style={{
                    paddingHorizontal: 5,
                    paddingVertical: 1,
                    borderRadius: radius.mark,
                    backgroundColor: gp.bg,
                    borderWidth: 1,
                    borderColor: gp.border,
                  }}
                >
                  <Text style={{ fontSize: 9.5, fontWeight: '600', color: gp.text }}>{hoverSummary.commanderGrade}</Text>
                </View>
              );
            })()}
            <View style={{ flex: 1 }} />
            {(!recipient || recipient.nodeId !== hoverSummary.commanderMember.nodeId) && callNodeBtn(hoverSummary.commanderMember.nodeId, hoverSummary.commanderName, true)}
          </View>}

          {/* Live Telemetry Row: Online / Working / Sub-squads / Active tasks & flows */}
          <View style={{ gap: 3, paddingTop: 2 }}>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
              <View style={{ width: 6, height: 6, borderRadius: radius.pill, backgroundColor: P.emerald }} />
              <Text style={{ fontSize: 11, color: P.text }}>
                {t('studio.v4.onlineBusy', { online: hoverSummary.onlineCount, working: hoverSummary.workingCount })}
              </Text>
              {hoverSummary.subTeams.length > 0 && (
                <>
                  <Text style={{ fontSize: 10, color: P.textMuted }}>·</Text>
                  <Text style={{ fontSize: 11, color: P.blue }}>
                    {hoverSummary.orgLevel === 2
                      ? t('studio.v4.subGroupsCount', { count: hoverSummary.l3SubGroupCount })
                      : t('studio.v4.subSystemsCount', { count: hoverSummary.subTeams.length })}
                  </Text>
                </>
              )}
            </View>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
              <View style={{ width: 6, height: 6, borderRadius: radius.pill, backgroundColor: P.cyan }} />
              <Text style={{ fontSize: 11, color: P.text }}>
                {t('studio.v4.activeTasksCount', {
                  tasks: hoverSummary.activeTasks.length,
                  flows: hoverSummary.liveFlows.length,
                })}
              </Text>
            </View>
          </View>

          {!recipient && <View testID="panorama-hover-action" style={{
            marginTop: 3, paddingHorizontal: 10, minHeight: 32, borderRadius: radius.item,
            backgroundColor: W.activeBg, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between',
          }}>
            <Text style={{ flexShrink: 1, fontSize: 12, fontWeight: '600', color: P.textBright }}>
              {t(hoverContacts?.choices.length ? 'studio.namesakeHint' : 'studio.v4.hoverClickHint')}
            </Text>
            <Ionicons name="arrow-forward" size={15} color={W.accent} />
          </View>}
          </Pressable>
          {recipient && namedDispatch(recipient, true)}
        </View>
      )}
    </>
  );

  const drawer = drawerSummary && (
        <View
          key={drawerSummary.team.id}
          testID="panorama-dept-drawer"
          style={
            docked ? {
              flex: 1, minHeight: 0, backgroundColor: P.railBg,
              borderLeftWidth: 1, borderLeftColor: P.border, overflow: 'hidden',
            } : wideDrawer
              ? {
                  position: 'absolute',
                  top: short ? 6 : 48,
                  right: 14,
                  bottom: 54,
                  width: 300,
                  borderRadius: radius.surface,
                  backgroundColor: P.hubCardBg,
                  borderWidth: 1,
                  borderColor: P.cyanBorder,
                  overflow: 'hidden',
                  shadowColor: '#020617',
                  shadowOpacity: P.mode === 'light' ? 0.14 : 0.65,
                  shadowRadius: 24,
                  shadowOffset: { width: -4, height: 10 },
                  ...webGlassStyle,
                }
              : {
                  position: 'absolute',
                  left: 10,
                  right: 10,
                  bottom: 54,
                  maxHeight: drawerHeight,
                  borderRadius: radius.surface,
                  backgroundColor: P.hubCardBg,
                  borderWidth: 1,
                  borderColor: P.cyanBorder,
                  overflow: 'hidden',
                  ...webGlassStyle,
                }
          }
        >
          {/* Drawer Header */}
          <View
            style={{
              paddingHorizontal: drawerInset,
              paddingTop: short && !docked ? 3 : 10,
              paddingBottom: short && !docked ? 3 : 8,
              borderBottomWidth: 1,
              borderBottomColor: P.border,
              gap: 5,
            }}
          >
            <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6, flexShrink: 1 }}>
                <View
                  style={{
                    paddingHorizontal: 7,
                    paddingVertical: 2,
                    borderRadius: radius.mark,
                    backgroundColor: P.cyanSoft,
                    borderWidth: 1,
                    borderColor: P.cyanBorder,
                  }}
                >
                  <Text style={{ fontSize: 10, fontWeight: '600', color: P.cyan }}>
                    {tierLabelOf(drawerSummary.orgLevel)}
                  </Text>
                </View>
                {drawerSummary.parentDisplayName && (
                  <Text numberOfLines={1} style={{ fontSize: 11, color: W.secondary, flexShrink: 1 }}>
                    {t('studio.v4.parentPrefix', { name: drawerSummary.parentDisplayName })}
                  </Text>
                )}
              </View>
              <Pressable
                testID="panorama-drawer-close"
                accessibilityRole="button"
                accessibilityLabel={t('studio.pairClose')}
                onPress={resetToFullPanorama}
                style={{
                  width: docked ? 32 : 24,
                  height: docked ? 32 : 24,
                  borderRadius: radius.item,
                  alignItems: 'center',
                  justifyContent: 'center',
                  backgroundColor: W.surface,
                }}
              >
                <Ionicons name="close" size={14} color={P.text} />
              </Pressable>
            </View>

            <View style={{ flexDirection: 'row', alignItems: 'baseline', justifyContent: 'space-between', gap: 8 }}>
              <Text numberOfLines={1} style={{ fontSize: docked ? 21 : 18, fontWeight: '600', color: P.textBright, flexShrink: 1 }}>
                {drawerSummary.displayName}
              </Text>
              <Text style={{ fontSize: 12, color: W.secondary, fontVariant: ['tabular-nums'] }}>
                {t('studio.v4.onlineBusy', { online: drawerSummary.onlineCount, working: drawerSummary.workingCount })}
              </Text>
            </View>

            {/* Commander Card inside Header */}
            {drawerLead && <View style={{ display: short && !docked ? 'none' : 'flex',
              flexDirection: 'row', alignItems: 'center', gap: STUDIO_CALL_ACTION_GAP }}>
            <Pressable
              testID="panorama-drawer-commander"
              accessibilityRole="button"
              onPress={() => inspectEmployee(drawerLead)}
              style={({ pressed, hovered, focused }: RowState) => ({
                flex: 1, minWidth: 0,
                flexDirection: 'row', alignItems: 'center', gap: 9, minHeight: STUDIO_CALL_TOUCH_TARGET,
                borderRadius: radius.item, backgroundColor: pressed || hovered || focused ? P.cardHoverBg : 'transparent',
              })}
            >
              <StudioPersonMark alias={drawerLead.alias} avatarUrl={drawerLead.avatarUrl}
                size={docked ? 30 : 24} statusColor={statusDotColor(classifyPanoramaStatus(drawerLead), P)} />
              <Text style={{ fontSize: 12, color: W.secondary }}>{t('studio.v4.commander')}</Text>
              <Text numberOfLines={1} style={{ fontSize: 13, fontWeight: '600', color: P.textBright, flexShrink: 1 }}>
                {drawerSummary.commanderName}
              </Text>
              <Text style={{ fontSize: 11, color: P.textMuted }}>{drawerSummary.commanderGrade}</Text>
              <View style={{ flex: 1 }} />
              <Ionicons name="chevron-forward" size={14} color={P.textMuted} />
            </Pressable>
            {besideLead && (
              <Pressable key={drawerRecipient.nodeId} testID="panorama-drawer-chat" accessibilityRole="button"
                accessibilityLabel={t('studio.dispatchTo', { name: drawerRecipient.alias })}
                onPress={() => onChat?.(drawerRecipient.nodeId)}
                style={({ pressed, hovered, focused }: RowState) => ({
                  minHeight: 44, paddingHorizontal: 9, alignItems: 'center', justifyContent: 'center',
                  borderRadius: radius.item, backgroundColor: pressed || hovered || focused ? P.blueSoft : W.activeBg,
                })}>
                <Text style={{ fontWeight: '600', fontSize: 12, color: W.accent }}>{t('studio.dispatch')}</Text>
              </Pressable>
            )}
            {callNodeBtn(drawerLead.nodeId, drawerSummary.commanderName)}
            </View>}
          </View>

          {/* Scrollable Body: Sub-squads, Active Tasks, Live Flows, Member Roster */}
          <ScrollView style={{ flex: 1 }} contentContainerStyle={{ paddingHorizontal: drawerInset, paddingVertical: 10, gap: docked ? 14 : 8 }}>
            {drawerRecipient && !besideLead && namedDispatch(drawerRecipient)}
            {!!drawerContacts?.choices.length && (
              <TeamPreview key={searchQuery} testID="panorama-recipients" items={drawerContacts.choices} size={4}
                title={t('studio.chooseRecipient')}>
                {person => (
                  <Pressable key={person.nodeId} testID={`panorama-recipient-${person.nodeId}`} accessibilityRole="button"
                    accessibilityLabel={t('studio.dispatchTo', { name: person.alias })}
                    onPress={() => onChat?.(person.nodeId)}
                    style={({ pressed, hovered, focused }: RowState) => ({
                      flexDirection: 'row', minHeight: 44, alignItems: 'center', gap: 8, paddingHorizontal: 9,
                      borderRadius: radius.item, backgroundColor: pressed || hovered || focused ? P.blueSoft : W.activeBg,
                    })}>
                    <StudioPortrait alias={person.alias} avatarUrl={person.avatarUrl} size={26} />
                    <Text style={{ flex: 1, color: P.textBright, fontWeight: '600', fontSize: 13 }}>{person.alias}</Text>
                    <Ionicons name="chatbubble-outline" size={16} color={W.accent} />
                    {callNodeBtn(person.nodeId, person.alias)}
                  </Pressable>
                )}
              </TeamPreview>
            )}
            {/* Sub-Systems / L3 Squads */}
            {drawerSummary.subTeams.length > 0 && (
              <View style={{ gap: 6 }}>
                <Text style={{ fontSize: 12, fontWeight: '600', color: W.label }}>
                  {t('studio.v4.drawerSubGroups', { count: drawerSummary.subTeams.length })}
                </Text>
                <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6 }}>
                  {drawerSummary.subTeams.map(st => (
                    <Pressable
                      key={st.id}
                      testID={`panorama-subteam-${st.id}`}
                      accessibilityRole="button"
                      onPress={() => flyIntoDepartment(st.id)}
                      style={{
                        flexDirection: 'row',
                        alignItems: 'center',
                        gap: 5,
                        paddingHorizontal: 8,
                        paddingVertical: 5,
                        borderRadius: radius.pill,
                        backgroundColor: P.cardElevatedBg,
                        borderWidth: 1,
                        borderColor: W.line,
                      }}
                    >
                      <View
                        style={{
                          width: 5.5,
                          height: 5.5,
                          borderRadius: radius.pill,
                          backgroundColor: st.workingCount > 0 ? P.emerald : P.blue,
                        }}
                      />
                      <Text style={{ fontSize: 12, fontWeight: '600', color: P.text }}>{st.cleanName}</Text>
                      <Text style={{ fontSize: 11, color: W.accent }}>{st.subtreeCount}</Text>
                    </Pressable>
                  ))}
                </View>
              </View>
            )}

            <TeamPreview testID="panorama-tasks" items={drawerSummary.activeTasks} size={2}
              title={t('studio.v4.drawerTasks', { count: drawerSummary.activeTasks.length })}>
              {req => {
                const owner = !req.ownerIsHuman && req.ownerNodeId ? drawerPeople?.get(req.ownerNodeId) : undefined;
                return (
                  <Pressable key={req.id} testID={`panorama-task-${req.id}`}
                    disabled={!owner} accessibilityRole={owner ? 'button' : undefined}
                    onPress={() => owner && inspectEmployee(owner)}
                    style={({ pressed, focused, hovered }: RowState) => ({
                      flexDirection: 'row', alignItems: 'center', gap: 10, paddingVertical: 6, borderRadius: radius.item,
                      backgroundColor: owner && (pressed || focused || hovered) ? P.cardHoverBg : 'transparent',
                    })}>
                    <StudioMiniPortrait member={owner} label={req.ownerLabel} size={docked ? 30 : 24} />
                    <View style={{ flex: 1, gap: 3 }}>
                      <Text numberOfLines={2} style={{ fontSize: 13, fontWeight: '500', lineHeight: 18, color: P.textBright }}>
                        {req.title}
                      </Text>
                      <Text numberOfLines={1} style={{ fontSize: 12, color: W.secondary }}>
                        {[req.ownerLabel, req.code].filter(Boolean).join(' · ')}
                      </Text>
                    </View>
                    {req.progressMeasured && <Text style={{ fontSize: 12, fontWeight: '600', color: W.accent }}>{req.progressPct}%</Text>}
                    {owner && <Ionicons name="chevron-forward" size={14} color={P.textMuted} />}
                  </Pressable>
                );
              }}
            </TeamPreview>
            {!drawerSummary.activeTasks.length && (
              <Text style={{ fontSize: 11, color: W.secondary }}>{t('studio.v4.drawerTasksEmpty')}</Text>
            )}

            <TeamPreview testID="panorama-handoffs" items={handoffs} size={2}
              title={t('studio.v4.drawerFlows', { count: handoffs.length })}>
              {ev => {
                const source = ev.sourceId ? drawerPeople?.get(ev.sourceId) : undefined;
                const recipient = ev.targetId ? drawerPeople?.get(ev.targetId) : undefined;
                return (
                  <View key={ev.id} testID={`panorama-handoff-${ev.id}`} style={{ paddingVertical: 6 }}>
                    <StudioHandoffLine event={ev} phase={t(FLOW_LABELS[ev.phase])} source={source} recipient={recipient}
                      from={source?.displayName || ev.fromLabel} to={recipient?.displayName || ev.toLabel} compact={!docked} />
                  </View>
                );
              }}
            </TeamPreview>
            {!handoffs.length && (
              <Text style={{ fontSize: 11, color: W.secondary }}>{t('studio.v4.drawerFlowsEmpty')}</Text>
            )}

            <TeamPreview testID="panorama-members" items={drawerSummary.members} size={10}
              title={t('studio.v4.drawerMembers', { count: drawerSummary.members.length })}>
              {m => {
                const st = classifyPanoramaStatus(m);
                const gr = parseStudioGradeRank(m.grade) || (m.isCommander ? 4 : 1);
                const gLabel = `D${Math.max(1, Math.min(4, gr))}`;
                const activeRow = focusedMemberId === m.nodeId;
                return (
                  <Pressable
                    key={m.nodeId}
                    testID={`panorama-drawer-member-${m.nodeId}`}
                    accessibilityRole="button"
                    accessibilityState={{ selected: activeRow }}
                    onPress={() => inspectEmployee(m)}
                    style={({ pressed, hovered, focused }: RowState) => ({
                      flexDirection: 'row', alignItems: 'center', gap: 9, minHeight: 44,
                      paddingHorizontal: 4, borderRadius: radius.item,
                      backgroundColor: activeRow ? W.activeBg : pressed || hovered || focused ? P.cardHoverBg : 'transparent',
                    })}>
                    <StudioPersonMark alias={m.alias} avatarUrl={m.avatarUrl} size={docked ? 30 : 26} statusColor={statusDotColor(st, P)} />
                    <Text numberOfLines={1} style={{ fontSize: 13, fontWeight: '500', color: P.textBright, flexShrink: 1 }}>
                      {m.displayName || m.alias}
                    </Text>
                    <Text style={{ fontSize: 11, color: P.textMuted }}>{gLabel}</Text>
                    <View style={{ flex: 1 }} />
                    <Text numberOfLines={1} style={{ maxWidth: '34%', fontSize: 12,
                      color: st === 'working' ? W.success : st === 'fault' ? P.rose : W.secondary }}>
                      {studioStreamLabel(m.faultReason) ?? memberStatusLabel(st)}
                    </Text>
                    {callNodeBtn(m.nodeId, m.displayName || m.alias)}
                  </Pressable>
                );
              }}
            </TeamPreview>
          </ScrollView>

          {/* Optional Classic Topology Drill-down Footer */}
          {onSelectTeam && (
            <Pressable
              testID="panorama-enter-topology"
              accessibilityRole="button"
              onPress={() => {
                const projTeam = frame.teams.find(pt => pt.team.id === drawerSummary.team.id);
                if (projTeam) onSelectTeam(teamNodeToPanoramaDisc(projTeam));
              }}
              style={{
                paddingVertical: 13,
                paddingHorizontal: 14,
                borderTopWidth: 1,
                borderTopColor: P.border,
                alignItems: 'center',
                backgroundColor: P.cardElevatedBg,
              }}
            >
              <Text style={{ fontSize: 12, fontWeight: '600', color: W.accent }}>{t('studio.v4.enterFullTopology')}</Text>
            </Pressable>
          )}
        </View>
  );

  const closePair = useCallback(() => {
    setFocusedMemberId(null);
    setSelection(EMPTY_PANORAMA_SELECTION);
  }, [setSelection]);
  useEffect(() => {
    if (!pairSelected || Platform.OS !== 'web' || activeDrawerTeamId) return;
    const escape = (e: KeyboardEvent) => {
      if (!studioEscape(e)) return;
      e.preventDefault();
      closePair();
    };
    window.addEventListener('keydown', escape);
    return () => window.removeEventListener('keydown', escape);
  }, [pairSelected, activeDrawerTeamId, closePair]);
  const pair = pairSummary && !activeDrawerTeamId ? (
    <StudioPanoramaPairCard
      summary={pairSummary} docked={docked} permissionState={permissionState}
      recordId={reviewing ? recordId : null} onReview={setRecordId}
      onSwap={handleSwap} onClose={closePair}
    />
  ) : null;
  const map = (
    <View
      testID="studio-panorama-canvas"
      style={{
        position: 'relative',
        width: propW ?? '100%',
        ...(propH === undefined ? { flex: 1 } : { height: propH }),
        minHeight: 0,
        backgroundColor: P.canvasBg,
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
      {stage}
      {!docked && drawer}
      {/* Bottom-Left Restrained Grade & Live Status Legend (or Search/Pair Hint Pill) */}
      {(selectedStarA && !selection.nodeBId) || hasSearchOrFilter ? (
        <View
          testID="panorama-focus-pill"
          pointerEvents="none"
          style={{
            position: 'absolute',
            left: 16,
            bottom: hintBottom ?? 0,
            display: hintBottom === null ? 'none' : 'flex',
            maxWidth: compactDock ? width - (isModifiedView ? 282 : 232) : width - 32,
            flexDirection: 'row',
            alignItems: 'center',
            gap: 6,
            paddingHorizontal: 11,
            height: 28,
            borderRadius: radius.pill,
            backgroundColor: P.floatingPillBg,
            borderWidth: 1,
            borderColor: P.cyanBorder,
            ...webGlassStyle,
          }}
        >
          <View style={{ width: 6, height: 6, borderRadius: radius.pill, backgroundColor: P.cyan }} />
          <Text numberOfLines={compactDock ? 1 : undefined} style={{ flexShrink: 1, fontSize: 11.5, color: P.textBright }}>
            {selectedStarA && !selection.nodeBId
              ? t('studio.pairHintSelectB', { name: selectedStarA.displayName })
              : baseFocus.matchedCount > 0
                ? t('studio.panoramaMatches', { count: baseFocus.matchedCount })
                : t('studio.panoramaNoMatches')}
          </Text>
        </View>
      ) : (
        <PanoramaLegend
          bottom={hintBottom === null ? null : footerCenter ? footerCenter - 14 : inlineKey ? 16 : hintBottom}
          width={width} inlineKey={inlineKey} gradesOnly={gradesOnly}
        />
      )}

      {/* Bottom-Right Continuous Semantic Zoom HUD + Smooth "Back to Cosmos" Button */}
      <View
        testID="panorama-zoom-controls"
        pointerEvents="box-none"
        style={{
          position: 'absolute',
          right: compactDock ? 10 : 16,
          bottom: footerCenter ? footerCenter - 18 : 12,
          flexDirection: 'row',
          alignItems: 'center',
          gap: 7,
        }}
      >
        {isModifiedView && (
          <Pressable
            testID="panorama-reset-view"
            accessibilityRole="button"
            accessibilityLabel={t('studio.panoramaResetView')}
            onPress={resetToFullPanorama}
            style={{
              flexDirection: 'row',
              alignItems: 'center',
              gap: 5,
              height: 36,
              paddingHorizontal: 11,
              borderRadius: docked ? radius.control : radius.pill,
              backgroundColor: P.cardElevatedBg,
              borderWidth: 1,
              borderColor: P.cyanBorder,
              ...webGlassStyle,
            }}
          >
            <Ionicons name="scan-outline" size={16} color={P.cyan} />
            {!gradesOnly && <Text style={{ fontSize: 11.5, fontWeight: '600', color: P.cyan }}>{t('studio.panoramaResetView')}</Text>}
          </Pressable>
        )}

        <View
          style={{
            flexDirection: 'row',
            alignItems: 'center',
            gap: 2,
            height: 36,
            paddingHorizontal: 4,
            borderRadius: docked ? radius.control : radius.pill,
            backgroundColor: P.floatingPillBg,
            borderWidth: 1,
            borderColor: P.border,
            ...webGlassStyle,
          }}
        >
          <Pressable
            testID="panorama-zoom-out"
            accessibilityRole="button"
            accessibilityLabel={t('studio.canvasZoomOut')}
            disabled={camera.zoom <= PANORAMA_3D_ZOOM_MIN}
            onPress={() => stepZoom(1 / 1.25)}
            style={{ width: 34, height: 34, borderRadius: radius.pill, alignItems: 'center', justifyContent: 'center' }}
          >
            <Ionicons name="remove" size={16} color={camera.zoom <= PANORAMA_3D_ZOOM_MIN ? P.textMuted : P.text} />
          </Pressable>
          <Pressable testID="panorama-fit" accessibilityRole="button" accessibilityLabel={t('studio.canvasZoomFit')}
            // Chrome can drop the synthetic click immediately after a pinch.
            // Handle a stationary single touch once. Keep mouse, keyboard
            // and the native Pressable on their regular activation path.
            onTouchStart={Platform.OS !== 'web' ? undefined : e => {
              const hits = e.nativeEvent.touches;
              fitTouch.current = hits.length === 1 ? { x: hits[0].pageX, y: hits[0].pageY } : null;
            }}
            onTouchCancel={() => { fitTouch.current = null; }}
            onTouchEnd={Platform.OS !== 'web' ? undefined : e => {
              const origin = fitTouch.current;
              fitTouch.current = null;
              const tip = e.nativeEvent.changedTouches[0];
              if (!origin || !tip || e.nativeEvent.touches.length) return;
              e.preventDefault();
              if (Math.hypot(tip.pageX - origin.x, tip.pageY - origin.y) <= 10) resetToFullPanorama();
            }}
            onPress={resetToFullPanorama} style={{ minHeight: 34, alignItems: 'center', justifyContent: 'center' }}>
            <Text testID="panorama-zoom-stage" style={{ fontSize: 12, fontVariant: ['tabular-nums'], fontWeight: '600', color: P.text, paddingHorizontal: 5 }}>
              {located ? t('studio.v4.zoomInLabel', { zoom: zoomText }) : zoomStageLabel}
            </Text>
          </Pressable>
          <Pressable
            testID="panorama-zoom-in"
            accessibilityRole="button"
            accessibilityLabel={t('studio.canvasZoomIn')}
            disabled={camera.zoom >= PANORAMA_3D_ZOOM_MAX}
            onPress={() => stepZoom(1.25)}
            style={{ width: 34, height: 34, borderRadius: radius.pill, alignItems: 'center', justifyContent: 'center' }}
          >
            <Ionicons name="add" size={16} color={camera.zoom >= PANORAMA_3D_ZOOM_MAX ? P.textMuted : P.text} />
          </Pressable>
        </View>
      </View>

      {!docked && pair}

      {scene.stars.length === 0 && (
        <View
          pointerEvents="none"
          style={{ position: 'absolute', left: 0, right: 0, top: 0, bottom: 0, alignItems: 'center', justifyContent: 'center' }}
        >
          <Text testID="panorama-empty" style={{ fontSize: 13, color: P.textSecondary }}>
            {t('studio.panoramaEmpty')}
          </Text>
        </View>
      )}
    </View>
  );
  return workspace ? workspace.render(map, docked ? (pair ?? drawer) : null) : map;
});

export default StudioPanoramaCanvas;
