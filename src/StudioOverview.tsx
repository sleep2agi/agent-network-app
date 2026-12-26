// #6349 (parent #6289) — Left-to-Right Layered Flow Topology for All Networks / Large-Network Focus.
// Completely replaces the old 6-box radial star layout with a structured left-to-right flow:
//   Left Amber Commander Card -> Middle Glassmorphic Specialist Groups -> Right QA/Integration Group
// connected by silky glowing cubic Bézier curves + floating `edge-toast` & `mini-win` callouts.
import { useStudioPalette } from './studio-appearance';
import { useId, useMemo, useState } from 'react';
import { Platform, Pressable, View } from 'react-native';
import Svg, { Circle, Defs, G, Line, Path, Pattern, Polygon, RadialGradient, Rect, Stop } from 'react-native-svg';
import { StudioTransferLights } from './StudioTransferLights';
import { StudioOpenArcAvatar } from './StudioTopologyCanvas';
import { Ionicons } from './icons';
import { useTranslation } from './i18n-react';
import { studioStreamLabel } from './i18n-studio';
import { shouldSeparateCanvasCallAction, studioGroupName, studioLaneTitle, studioOverview } from './studio-layout';
import type { OrgLiveFlowEvent } from './org-live-flow';
import type { StudioCanvasNode, StudioTopologyLayout } from './studio-canvas-model';
import { resolveStudioCorridorArtifacts } from './studio-hud-board-model';
import type {
  StudioExternalAdapterStatus,
  StudioExternalSnapshot,
  StudioRequirementItem,
} from './studio-model';
import { pickStudioGroupAccent } from './studio-palette';
import { cubicsIntersectInterior, type SingleSpanCubic } from './studio-routing';
import { radius } from './theme';
import { Text } from './ui-text';

interface LayeredGroupLane {
  id: string;
  name: string;
  column: 1 | 2;
  accentIdx: number;
  x: number;
  y: number;
  width: number;
  height: number;
  nodes: Array<{
    node: StudioCanvasNode;
    cx: number;
    cy: number;
    tileX: number;
    tileY: number;
    tileW: number;
    tileH: number;
    ringSize: number;
  }>;
}

function buildArrowChevron(endX: number, endY: number, fromX: number, fromY: number): string {
  const vx = endX - fromX;
  const vy = endY - fromY;
  const mag = Math.hypot(vx, vy) || 1;
  const ux = vx / mag;
  const uy = vy / mag;
  const px = -uy;
  const py = ux;
  const len = 6.2;
  const halfW = 3.2;
  const bx = endX - ux * len;
  const by = endY - uy * len;
  const f = (n: number) => Number(n.toFixed(1));
  return `${f(endX)},${f(endY)} ${f(bx + px * halfW)},${f(by + py * halfW)} ${f(bx + ux * 1.4)},${f(by + uy * 1.4)} ${f(bx - px * halfW)},${f(by - py * halfW)}`;
}

export default function StudioOverview({
  topology,
  selectedId,
  onSelect,
  onClear,
  liveFlowEvents = [],
  requirements = [],
  externalSnapshot = null,
  externalStatus,
  onOpenScreenPreview,
  canCallNode,
  activeCallNodeId,
  onCallNode,
  separateCanvasCall,
}: {
  topology: StudioTopologyLayout;
  selectedId: string | null;
  onSelect: (id: string) => void;
  onClear: () => void;
  liveFlowEvents?: readonly OrgLiveFlowEvent[];
  requirements?: readonly StudioRequirementItem[];
  externalSnapshot?: StudioExternalSnapshot | null;
  externalStatus?: StudioExternalAdapterStatus;
  onOpenScreenPreview?: (pageId: string) => void;
  canCallNode?: (nodeId: string) => boolean;
  activeCallNodeId?: string | null;
  onCallNode?: (nodeId: string) => void;
  separateCanvasCall?: boolean;
}) {
  const P = useStudioPalette();
  const { t } = useTranslation();
  const [hoveredId, setHoveredId] = useState<string | null>(null);
  const bgId = useId().replace(/[^a-zA-Z0-9]/g, '') + 'ovGrid';
  const [{ width, height }, setSize] = useState({ width: 0, height: 0 });
  const hideCanvasCall = separateCanvasCall ?? shouldSeparateCanvasCallAction(width, height);
  const { visible, links } = useMemo(() => studioOverview(topology, selectedId), [topology, selectedId]);
  const groupNames = useMemo(() => new Map(topology.groups.map(g => [g.id, g.name])), [topology.groups]);

  const corridor = useMemo(
    () => resolveStudioCorridorArtifacts({
      links,
      allNodes: visible,
      liveFlowEvents,
      requirements,
      externalSnapshot,
      externalStatus,
    }),
    [links, visible, liveFlowEvents, requirements, externalSnapshot, externalStatus],
  );
  const previewArtifact = corridor.previewArtifact;

  // Pick Col 0 Left Commander along the actual DAG upstream root in default unselected view
  // (when the user explicitly clicks/selects a node, keep that selected node as focus in visible[0]).
  const { commander, peers } = useMemo(() => {
    if (visible.length === 0) return { commander: null as StudioCanvasNode | null, peers: [] as StudioCanvasNode[] };
    if (selectedId) {
      return { commander: visible[0], peers: visible.slice(1) };
    }
    const visibleIds = new Set(visible.map(n => n.nodeId));
    const inDeg = new Map<string, number>();
    const outDeg = new Map<string, number>();
    for (const n of visible) {
      inDeg.set(n.nodeId, 0);
      outDeg.set(n.nodeId, 0);
    }
    for (const l of links) {
      if (l.dashed || !visibleIds.has(l.fromNodeId) || !visibleIds.has(l.toNodeId)) continue;
      outDeg.set(l.fromNodeId, (outDeg.get(l.fromNodeId) ?? 0) + 1);
      inDeg.set(l.toNodeId, (inDeg.get(l.toNodeId) ?? 0) + 1);
    }
    const hubInVisible = topology.hub?.node && visibleIds.has(topology.hub.node.nodeId)
      ? visible.find(n => n.nodeId === topology.hub!.node.nodeId) ?? null
      : null;
    let root: StudioCanvasNode | null = null;
    if (hubInVisible && (outDeg.get(hubInVisible.nodeId) ?? 0) > 0) {
      root = hubInVisible;
    } else {
      const pureRoots = visible
        .filter(n => (outDeg.get(n.nodeId) ?? 0) > 0 && (inDeg.get(n.nodeId) ?? 0) === 0)
        .sort((a, b) => (outDeg.get(b.nodeId) ?? 0) - (outDeg.get(a.nodeId) ?? 0));
      root = pureRoots[0] ?? visible[0];
    }
    return {
      commander: root,
      peers: visible.filter(n => n.nodeId !== root!.nodeId),
    };
  }, [visible, links, selectedId, topology.hub]);
  const portrait = width < 640;

  // Compute structured Left-to-Right Layered Flow geometry:
  // Col 0 (left): Amber Commander Card
  // Col 1 (middle): Upstream / Core Builder Glass Group(s)
  // Col 2 (right): Downstream / Integration & QA Glass Group(s)
  const layout = useMemo(() => {
    if (!width || !height || !commander) {
      return {
        cmdBox: null as null | { x: number; y: number; width: number; height: number; cx: number; cy: number; ringSize: number },
        lanes: [] as LayeredGroupLane[],
        nodeCenters: new Map<string, { x: number; y: number; leftPort: number; rightPort: number; topPort: number; bottomPort: number; ringR: number }>(),
        callouts: [] as Array<{ link: typeof links[number]; from: string; to: string; peer: string; x: number; y: number; width: number; height: number; isMiniWin: boolean }>,
      };
    }

    const padX = portrait ? 12 : 18;
    const padY = portrait ? 10 : 14;
    const colGap = portrait ? 28 : Math.max(48, Math.min(82, Math.round(width * 0.085)));
    const cmdW = portrait ? Math.min(168, Math.floor(width * 0.32)) : Math.min(200, Math.max(154, Math.round(width * 0.21)));
    const cmdH = Math.min(254, Math.max(168, height - padY * 2 - 96));
    const cmdX = padX;
    const cmdY = Math.max(padY, Math.round((height - cmdH) / 2));
    const cmdRing = Math.min(72, Math.max(52, Math.round(cmdH * 0.30)));
    const cmdBox = {
      x: cmdX,
      y: cmdY,
      width: cmdW,
      height: cmdH,
      cx: cmdX + cmdW / 2,
      cy: cmdY + Math.round(cmdRing / 2) + 28,
      ringSize: cmdRing,
    };

    const nodeCenters = new Map<string, { x: number; y: number; leftPort: number; rightPort: number; topPort: number; bottomPort: number; ringR: number }>();
    nodeCenters.set(commander.nodeId, {
      x: cmdBox.cx,
      y: cmdBox.cy,
      leftPort: cmdBox.x,
      rightPort: cmdBox.x + cmdBox.width + 4,
      topPort: cmdBox.y,
      bottomPort: cmdBox.y + cmdBox.height,
      ringR: cmdBox.width / 2 + 4,
    });

    // Assign peers into Col 1 (upstream / direct Commander targets) and Col 2 (downstream / QA)
    // using the actual collaboration DAG so handoffs flow monotonically left -> right without crossings!
    const hasTwoRightCols = !portrait && peers.length >= 2 && width >= 720;
    const peerIds = new Set(peers.map(p => p.nodeId));
    const directFromCmd = new Set<string>();
    const peerOutgoing = new Map<string, Set<string>>();
    const peerIncoming = new Map<string, Set<string>>();
    for (const p of peers) {
      peerOutgoing.set(p.nodeId, new Set());
      peerIncoming.set(p.nodeId, new Set());
    }
    for (const l of links) {
      if (l.dashed) continue;
      if (l.fromNodeId === commander.nodeId && peerIds.has(l.toNodeId)) {
        directFromCmd.add(l.toNodeId);
      } else if (peerIds.has(l.fromNodeId) && peerIds.has(l.toNodeId) && l.fromNodeId !== l.toNodeId) {
        peerOutgoing.get(l.fromNodeId)!.add(l.toNodeId);
        peerIncoming.get(l.toNodeId)!.add(l.fromNodeId);
      }
    }

    let col1Peers: StudioCanvasNode[] = [];
    let col2Peers: StudioCanvasNode[] = [];
    if (!hasTwoRightCols) {
      col1Peers = [...peers];
    } else if (directFromCmd.size > 0 && directFromCmd.size < peers.length) {
      // Upstream nodes dispatched by Commander stay in Col 1; their downstream targets go to Col 2!
      const col1Set = new Set<string>(directFromCmd);
      const col2Set = new Set<string>();
      for (const id of col1Set) {
        for (const dst of peerOutgoing.get(id) ?? []) {
          if (!col1Set.has(dst)) col2Set.add(dst);
        }
      }
      for (const p of peers) {
        if (col1Set.has(p.nodeId)) col1Peers.push(p);
        else if (col2Set.has(p.nodeId)) col2Peers.push(p);
        else if (col1Peers.length < 2) col1Peers.push(p);
        else col2Peers.push(p);
      }
      // Sort Col 1 peers by downstream fanout (top lane gets strongest flow)
      col1Peers.sort((a, b) => (peerOutgoing.get(b.nodeId)?.size ?? 0) - (peerOutgoing.get(a.nodeId)?.size ?? 0));
    } else {
      const midSplit = Math.ceil(peers.length / 2);
      col1Peers = peers.slice(0, midSplit);
      col2Peers = peers.slice(midSplit);
    }

    const rightAreaX = cmdX + cmdW + colGap;
    const rightAreaW = Math.max(160, width - rightAreaX - padX);
    const laneCols = col2Peers.length > 0 ? 2 : 1;
    const laneW = Math.floor((rightAreaW - (laneCols - 1) * colGap) / laneCols);
    const headerH = 28;
    const laneGapY = height >= 480 ? 74 : 14;

    // Track Col 1 parent row index (0 = top, 1 = bottom) so Col 2 lanes align cleanly on the same row!
    const col1NodeLaneRow = new Map<string, number>();

    const buildColLanes = (colPeers: StudioCanvasNode[], colIndex: 1 | 2): LayeredGroupLane[] => {
      if (colPeers.length === 0) return [];
      const buckets: Array<{ id: string; nodes: StudioCanvasNode[]; prefRow: number }> = [];
      if (colIndex === 2 && col1NodeLaneRow.size > 0) {
        // Group Col 2 peers by their Col-1 parent row (Row 0 top / Row 1 bottom) so cross-column edges never X-cross!
        const rowBuckets: [StudioCanvasNode[], StudioCanvasNode[]] = [[], []];
        for (const n of colPeers) {
          const parentsInCol1 = [...(peerIncoming.get(n.nodeId) ?? [])].filter(pid => col1NodeLaneRow.has(pid));
          const prefRow = parentsInCol1.length > 0 ? (col1NodeLaneRow.get(parentsInCol1[0]) ?? 0) : 0;
          rowBuckets[prefRow === 0 ? 0 : 1].push(n);
        }
        rowBuckets.forEach((rowNodes, rIdx) => {
          if (rowNodes.length === 0) return;
          // Order nodes inside Col 2 lane: nodes receiving from Col 1 sit in the LEFT column (index 0, 2)
          // so multiple incoming S-curves enter cleanly on the left with zero sibling obstruction!
          const leftIn = rowNodes.filter(rn => [...(peerIncoming.get(rn.nodeId) ?? [])].some(pid => col1NodeLaneRow.has(pid)));
          const rest = rowNodes.filter(rn => !leftIn.includes(rn));
          const ordered: StudioCanvasNode[] = [];
          if (rowNodes.length === 3 && leftIn.length === 2 && rest.length === 1) {
            // 2x2 grid positions: index 0 (Top-Left) = leftIn[0], index 1 (Top-Right) = rest[0], index 2 (Bot-Left) = leftIn[1]
            ordered.push(leftIn[0], rest[0], leftIn[1]);
          } else {
            ordered.push(...leftIn, ...rest);
          }
          buckets.push({ id: `dag-col2-r${rIdx}`, nodes: ordered, prefRow: rIdx });
        });
      } else {
        // Group Col 1 peers by real department (max 2 spacious glass boxes)
        for (const n of colPeers) {
          const gId = n.groupId || `col-${colIndex}`;
          const hit = buckets.find(b => b.id === gId);
          if (hit) hit.nodes.push(n);
          else if (buckets.length < 2) buckets.push({ id: gId, nodes: [n], prefRow: buckets.length });
          else buckets[buckets.length - 1].nodes.push(n);
        }
      }

      const laneX = rightAreaX + (colIndex - 1) * (laneW + colGap);
      const availH = Math.max(140, height - padY * 2 - 12);
      const totalNodes = colPeers.length;
      const out: LayeredGroupLane[] = [];
      let curY = padY;

      buckets.forEach((b, bIdx) => {
        if (colIndex === 1) {
          for (const n of b.nodes) col1NodeLaneRow.set(n.nodeId, bIdx);
        }
        const share = buckets.length === 2 ? 0.5 : b.nodes.length / Math.max(1, totalNodes);
        const usableH = availH - (buckets.length - 1) * laneGapY;
        const laneH = Math.max(
          112,
          bIdx === buckets.length - 1
            ? Math.max(112, padY + availH - curY)
            : Math.round(usableH * share),
        );
        // When a lane has 2 nodes that BOTH receive incoming edges from the left column, stack them
        // vertically (`colsInLane = 1`) whenever there is height so neither blocks the other's left entry!
        const leftIncomingCount = b.nodes.filter(n =>
          (colIndex === 1 && directFromCmd.has(n.nodeId))
          || (colIndex === 2 && [...(peerIncoming.get(n.nodeId) ?? [])].some(pid => col1NodeLaneRow.has(pid))),
        ).length;
        const preferVerticalStack = b.nodes.length === 2 && leftIncomingCount >= 2 && laneH >= 196;
        const colsInLane = preferVerticalStack
          ? 1
          : b.nodes.length <= 1
            ? 1
            : b.nodes.length === 2
              ? (laneW >= 240 ? 2 : 1)
              : 2;
        const rowsInLane = Math.ceil(b.nodes.length / colsInLane);
        const innerPadX = 10;
        const innerPadY = 8;
        const innerW = Math.max(68, laneW - innerPadX * 2);
        const innerH = Math.max(76, laneH - headerH - innerPadY * 2);
        const tileW = Math.max(64, Math.min(132, Math.floor((innerW - (colsInLane - 1) * 10) / colsInLane)));
        const tileH = Math.max(74, Math.min(116, Math.floor((innerH - (rowsInLane - 1) * 8) / rowsInLane)));
        const ringSize = Math.min(62, Math.max(40, tileH - 42));

        const placedNodes = b.nodes.map((n, idx) => {
          const r = Math.floor(idx / colsInLane);
          const c = idx % colsInLane;
          // For 3-node Col-2 lane with 2 left-incoming nodes (indices 0 & 2), keep left-aligned 2-col grid
          // so index 2 sits cleanly at Bot-Left (c=0) rather than shifting horizontally!
          const keepGridLeft = colIndex === 2 && b.nodes.length === 3 && colsInLane === 2;
          const itemsInRow = keepGridLeft ? colsInLane : Math.min(colsInLane, b.nodes.length - r * colsInLane);
          const rowW = itemsInRow * tileW + (itemsInRow - 1) * 10;
          const totalGridH = rowsInLane * tileH + (rowsInLane - 1) * 8;
          const tileX = laneX + Math.floor((laneW - rowW) / 2) + c * (tileW + 10);
          const tileY = curY + headerH + innerPadY + Math.max(0, Math.floor((innerH - totalGridH) / 2)) + r * (tileH + 8);
          const cx = tileX + tileW / 2;
          const cy = tileY + Math.round(ringSize / 2) + 4;
          const ringR = Math.round(ringSize / 2) + 4;
          nodeCenters.set(n.nodeId, {
            x: cx,
            y: cy,
            leftPort: cx - ringR,
            rightPort: cx + ringR,
            topPort: tileY,
            bottomPort: tileY + tileH,
            ringR,
          });
          return { node: n, cx, cy, tileX, tileY, tileW, tileH, ringSize };
        });

        out.push({
          id: `${b.id}-${colIndex}-${bIdx}`,
          name: studioLaneTitle(b.nodes, groupNames, t('studio.mixedGroups'), t('studio.panoramaUngrouped')),
          column: colIndex,
          accentIdx: (colIndex - 1) * 2 + bIdx,
          x: laneX,
          y: curY,
          width: laneW,
          height: laneH,
          nodes: placedNodes,
        });
        curY += laneH + laneGapY;
      });
      return out;
    };

    const col1Lanes = buildColLanes(col1Peers, 1);
    const col2Lanes = buildColLanes(col2Peers, 2);
    const lanes = [...col1Lanes, ...col2Lanes];

    // Place floating `edge-toast` & real-artifact `mini-win` inside the inter-lane handoff corridors
    // (NOT pinned rigidly above/below the Left Commander Card), strictly 0 overlap with nodes/headers.
    const callouts: Array<{ link: typeof links[number]; from: string; to: string; peer: string; x: number; y: number; width: number; height: number; isMiniWin: boolean }> = [];
    const nameMap = new Map(visible.map(n => [n.nodeId, n.displayName]));
    const labeledLinks = links.filter(l => l.label && (l.fromNodeId === commander.nodeId || l.toNodeId === commander.nodeId));

    const corridorSlots: Array<{ x: number; y: number; w: number; h: number; isMiniWin: boolean }> = [];
    if (laneGapY >= 64) {
      if (col1Lanes.length >= 2) {
        const gapTop = col1Lanes[0].y + col1Lanes[0].height;
        const gapH = col1Lanes[1].y - gapTop;
        const w = Math.min(232, Math.max(168, col1Lanes[0].width - 32));
        const h = 44;
        if (gapH >= h + 16) {
          corridorSlots.push({
            x: Math.round(col1Lanes[0].x + (col1Lanes[0].width - w) / 2),
            // Seat in the lower half of the inter-lane gap, leaving a 24px+ unobstructed curve lane above
            y: Math.round(gapTop + gapH - h - 5),
            w,
            h,
            isMiniWin: false,
          });
        }
      }
      if (col2Lanes.length >= 2) {
        const gapTop = col2Lanes[0].y + col2Lanes[0].height;
        const gapH = col2Lanes[1].y - gapTop;
        const w = Math.min(258, Math.max(188, col2Lanes[0].width - 20));
        const h = Math.min(64, gapH - 10);
        if (h >= 48) {
          corridorSlots.push({
            x: Math.round(col2Lanes[0].x + (col2Lanes[0].width - w) / 2),
            y: Math.round(gapTop + (gapH - h) / 2),
            w,
            h,
            isMiniWin: true,
          });
        }
      }
    }

    // Fallback to open Commander top/bottom space only when viewport is too short for inter-lane corridors
    if (corridorSlots.length === 0) {
      corridorSlots.push(
        { x: cmdBox.x, y: cmdBox.y - 58, w: cmdBox.width, h: 48, isMiniWin: false },
        { x: cmdBox.x, y: cmdBox.y + cmdBox.height + 10, w: cmdBox.width, h: 52, isMiniWin: cmdBox.width >= 164 },
      );
    }

    // Bind each slot strictly to its own resolved event link (or neutral artifact when unassociated)
    const toastLink = corridor.toastLinkId ? links.find(l => l.id === corridor.toastLinkId) ?? null : null;
    const previewLink = corridor.previewLinkId ? links.find(l => l.id === corridor.previewLinkId) ?? null : null;
    for (const slot of corridorSlots) {
      const link = slot.isMiniWin ? previewLink : toastLink;
      if (!link) continue;
      if (slot.y < 8 || slot.y + slot.h > height - 8) continue;
      const peer = link.fromNodeId === commander.nodeId ? link.toNodeId : link.fromNodeId;
      const from = slot.isMiniWin && previewArtifact?.fromName
        ? previewArtifact.fromName
        : (nameMap.get(link.fromNodeId) ?? link.fromNodeId);
      const to = slot.isMiniWin && previewArtifact?.toName
        ? previewArtifact.toName
        : (nameMap.get(link.toNodeId) ?? link.toNodeId);
      callouts.push({
        link,
        from,
        to,
        peer,
        x: slot.x,
        y: slot.y,
        width: slot.w,
        height: slot.h,
        isMiniWin: slot.isMiniWin,
      });
    }

    return { cmdBox, lanes, nodeCenters, callouts };
  }, [width, height, commander, peers, links, visible, groupNames, portrait, t, corridor.toastLinkId, corridor.previewLinkId, previewArtifact]);

  // Build glowing cubic Bézier edges strictly routed along clean channels between columns
  const routedEdges = useMemo(() => {
    if (!commander || !layout.cmdBox) return [];
    const visibleSpokes = links.filter(
      l => layout.nodeCenters.has(l.fromNodeId) && layout.nodeCenters.has(l.toNodeId),
    );
    const seenPairs = new Set<string>();
    const bidirPairs = new Set(visibleSpokes.map(l => `${l.fromNodeId}->${l.toNodeId}`));

    // Obstacle boxes for collision verification (every placed node tile + commander + callouts + group headers)
    const allNodeBoxes = [
      { id: commander.nodeId, x: layout.cmdBox.x, y: layout.cmdBox.y, w: layout.cmdBox.width, h: layout.cmdBox.height },
      ...layout.lanes.flatMap(l => l.nodes.map(n => ({ id: n.node.nodeId, x: n.tileX, y: n.tileY, w: n.tileW, h: n.tileH }))),
    ];
    const staticBoxes = [
      ...layout.lanes.map(l => ({ id: `hdr-${l.id}`, x: l.x, y: l.y, w: l.width, h: 28 })),
      ...layout.callouts.map((c, i) => ({ id: `co-${i}`, x: c.x, y: c.y, w: c.width, h: c.height })),
      // Keep endpoint name/status text areas strictly off-limits for EVERY edge (including self endpoints!)
      ...layout.lanes.flatMap(l => l.nodes.map(n => {
        const labelTop = n.cy + Math.round(n.ringSize / 2) - 6;
        return {
          id: `lbl-${n.node.nodeId}`,
          x: n.tileX,
          y: labelTop,
          w: n.tileW,
          h: Math.max(24, n.tileY + n.tileH - labelTop),
        };
      })),
    ];

    const cubicPt = (x0: number, y0: number, cx1: number, cy1: number, cx2: number, cy2: number, x1: number, y1: number, tt: number) => {
      const u = 1 - tt;
      return {
        x: u * u * u * x0 + 3 * u * u * tt * cx1 + 3 * u * tt * tt * cx2 + tt * tt * tt * x1,
        y: u * u * u * y0 + 3 * u * u * tt * cy1 + 3 * u * tt * tt * cy2 + tt * tt * tt * y1,
      };
    };

    const hitsAny = (x0: number, y0: number, cx1: number, cy1: number, cx2: number, cy2: number, x1: number, y1: number, fromId: string, toId: string) => {
      const obs = [...allNodeBoxes.filter(b => b.id !== fromId && b.id !== toId), ...staticBoxes];
      for (let i = 1; i < 64; i++) {
        const pt = cubicPt(x0, y0, cx1, cy1, cx2, cy2, x1, y1, i / 64);
        if (pt.x < 4 || pt.y < 4 || pt.x > width - 4 || pt.y > height - 4) return true;
        for (const b of obs) {
          if (pt.x >= b.x - 4 && pt.x <= b.x + b.w + 4 && pt.y >= b.y - 4 && pt.y <= b.y + b.h + 4) return true;
        }
      }
      return false;
    };

    const out: Array<{
      link: typeof links[number];
      d: string;
      reverseD: string;
      returnOnly: boolean;
      midX: number;
      midY: number;
      bead2X: number;
      bead2Y: number;
      startX: number;
      startY: number;
      endX: number;
      endY: number;
      arrowPoints: string;
      color: string;
    }> = [];
    const acceptedCubics: SingleSpanCubic[] = [];

    // Sort forward edges top-to-bottom by target Y per source so fan-out ports match target order monotonically
    const orderedSpokes = [...visibleSpokes].sort((a, b) => {
      const fa = layout.nodeCenters.get(a.fromNodeId)!;
      const fb = layout.nodeCenters.get(b.fromNodeId)!;
      const ta = layout.nodeCenters.get(a.toNodeId)!;
      const tb = layout.nodeCenters.get(b.toNodeId)!;
      const xDiff = fa.x - fb.x;
      if (Math.abs(xDiff) > 4) return xDiff;
      return ta.y - tb.y;
    });

    const ringPoint = (pt: { x: number; y: number; ringR: number }, side: -1 | 1, dy: number) => {
      const clampedDy = Math.max(-pt.ringR * 0.42, Math.min(pt.ringR * 0.36, dy));
      const dx = Math.sqrt(Math.max(16, pt.ringR * pt.ringR - clampedDy * clampedDy));
      return { x: pt.x + side * dx, y: pt.y + clampedDy };
    };

    // Route both directions along one checked curve. Only a forward
    // connection is drawn at rest. A reply lights the curve in reverse.
    for (const original of orderedSpokes) {
      const dx = layout.nodeCenters.get(original.toNodeId)!.x - layout.nodeCenters.get(original.fromNodeId)!.x;
      if (Math.abs(dx) <= 12) continue;
      const returnOnly = dx < 0;
      if (returnOnly && bidirPairs.has(`${original.toNodeId}->${original.fromNodeId}`)) continue;
      const link = returnOnly ? { ...original, fromNodeId: original.toNodeId, toNodeId: original.fromNodeId } : original;
      const key = `${link.fromNodeId}->${link.toNodeId}`;
      if (seenPairs.has(key)) continue;
      seenPairs.add(key);

      const fromPt = layout.nodeCenters.get(link.fromNodeId)!;
      const toPt = layout.nodeCenters.get(link.toNodeId)!;

      const startCandidates: Array<{ x: number; y: number }> = [];
      if (link.fromNodeId === commander.nodeId && layout.cmdBox) {
        const minY = layout.cmdBox.y + 28;
        const maxY = layout.cmdBox.y + layout.cmdBox.height - 28;
        const idealY = Math.max(minY, Math.min(maxY, toPt.y));
        const portX = layout.cmdBox.x + layout.cmdBox.width + 4;
        for (const dy of [0, 10, -10, 20, -20, 32, -32]) {
          const y = Math.max(minY, Math.min(maxY, idealY + dy));
          if (!startCandidates.some(p => Math.abs(p.y - y) < 2)) startCandidates.push({ x: portX, y });
        }
      } else {
        // Bias exit vertically toward target Y so upward & downward fan-out edges never cross outside a shared port!
        const dySeq = toPt.y < fromPt.y - 8
          ? [-8, -4, 0, -12, 4, 8]
          : toPt.y > fromPt.y + 8
            ? [8, 4, 0, 12, -4, -8]
            : [0, 4, -4, 8, -8];
        for (const dy of dySeq) startCandidates.push(ringPoint(fromPt, 1, dy));
      }

      const endCandidates = [0, 4, -4, 8, -8].map(dy => ringPoint(toPt, -1, dy));

      let chosen: SingleSpanCubic | null = null;
      outerCand: for (const p0 of startCandidates) {
        for (const p1 of endCandidates) {
          if (p1.x <= p0.x + 12) continue;
          const mx = (p0.x + p1.x) / 2;
          const c1 = { x: mx, y: p0.y };
          const c2 = { x: mx, y: p1.y };
          if (hitsAny(p0.x, p0.y, c1.x, c1.y, c2.x, c2.y, p1.x, p1.y, link.fromNodeId, link.toNodeId)) continue;
          const cand: SingleSpanCubic = { p0, c1, c2, p1, fromId: link.fromNodeId, toId: link.toNodeId };
          if (acceptedCubics.some(ex => cubicsIntersectInterior(cand, ex))) continue;
          chosen = cand;
          break outerCand;
        }
      }
      if (!chosen) continue;

      acceptedCubics.push(chosen);
      const { p0, c1, c2, p1 } = chosen;
      const b1 = cubicPt(p0.x, p0.y, c1.x, c1.y, c2.x, c2.y, p1.x, p1.y, 0.36);
      const b2 = cubicPt(p0.x, p0.y, c1.x, c1.y, c2.x, c2.y, p1.x, p1.y, 0.68);
      const nearEnd = cubicPt(p0.x, p0.y, c1.x, c1.y, c2.x, c2.y, p1.x, p1.y, 0.94);
      const f = (n: number) => Number(n.toFixed(1));
      const d = `M ${f(p0.x)} ${f(p0.y)} C ${f(c1.x)} ${f(c1.y)}, ${f(c2.x)} ${f(c2.y)}, ${f(p1.x)} ${f(p1.y)}`;
      const color = link.action === 'ack' || link.action === 'merge'
        ? P.emerald
        : link.action === 'push_branch'
          ? P.purple
          : P.cyan;

      out.push({
        link: original,
        d,
        reverseD: `M ${f(p1.x)} ${f(p1.y)} C ${f(c2.x)} ${f(c2.y)}, ${f(c1.x)} ${f(c1.y)}, ${f(p0.x)} ${f(p0.y)}`,
        returnOnly,
        midX: f(b1.x),
        midY: f(b1.y),
        bead2X: f(b2.x),
        bead2Y: f(b2.y),
        startX: f(p0.x),
        startY: f(p0.y),
        endX: f(p1.x),
        endY: f(p1.y),
        arrowPoints: buildArrowChevron(p1.x, p1.y, nearEnd.x, nearEnd.y),
        color,
      });
    }
    return out;
  }, [commander, layout, links, width, height]);

  const edges = useMemo(() => routedEdges.filter(edge => !edge.returnOnly), [routedEdges]);
  const routes = useMemo(() => routedEdges.flatMap(({ link, d, reverseD, returnOnly }) => {
    if (returnOnly) return [{ ...link, pathD: reverseD }];
    const reverse = links.find(other => other.fromNodeId === link.toNodeId && other.toNodeId === link.fromNodeId);
    const forward = { ...link, pathD: d };
    return reverse ? [forward, { ...reverse, pathD: reverseD }] : [forward];
  }), [routedEdges, links]);
  const vLines = useMemo(() => {
    const arr: number[] = [];
    for (let x = 40; x < width; x += 40) arr.push(x);
    return arr;
  }, [width]);
  const hLines = useMemo(() => {
    const arr: number[] = [];
    for (let y = 40; y < height; y += 40) arr.push(y);
    return arr;
  }, [height]);

  const cmdBox = layout.cmdBox;

  return (
    <Pressable
      testID="studio-overview"
      style={{ flex: 1, minHeight: 0, backgroundColor: P.canvasBg, overflow: 'hidden', position: 'relative' }}
      onLayout={e => {
        const { width: w, height: h } = e.nativeEvent.layout;
        if (w > 0 && h > 0 && (w !== width || h !== height)) setSize({ width: w, height: h });
      }}
      onPress={onClear}
      accessible={false}
    >
      {width > 0 && height > 0 && commander && cmdBox ? (
        <>
          {/* Layer 1: #080B12 micro-dot + fine grid backdrop */}
          <Svg width={width} height={height} pointerEvents="none" style={{ position: 'absolute', top: 0, left: 0 }}>
            <Defs>
              <Pattern id={bgId + 'dots'} patternUnits="userSpaceOnUse" x="0" y="0" width={20} height={20}>
                <Circle cx={1} cy={1} r={0.85} fill={P.gridDot} />
              </Pattern>
              <RadialGradient id={bgId + 'field'} cx="36%" cy="50%" r="58%">
                <Stop offset="0%" stopColor={P.blueStrong} stopOpacity={0.09} />
                <Stop offset="60%" stopColor={P.cyanStrong} stopOpacity={0.03} />
                <Stop offset="100%" stopColor={P.canvasBg} stopOpacity={0} />
              </RadialGradient>
            </Defs>
            <Rect width={width} height={height} fill={`url(#${bgId}field)`} />
            <Rect width={width} height={height} fill={`url(#${bgId}dots)`} />
            {vLines.map(x => <Line key={`v-${x}`} x1={x} y1={0} x2={x} y2={height} stroke={P.gridLine} strokeWidth={1} />)}
            {hLines.map(y => <Line key={`h-${y}`} x1={0} y1={y} x2={width} y2={y} stroke={P.gridLine} strokeWidth={1} />)}
          </Svg>

          {/* Layer 2: Glassmorphic Department Lanes (Columns 1 & 2) */}
          {layout.lanes.map(lane => {
            const accent = pickStudioGroupAccent(lane.accentIdx, P);
            return (
              <View
                key={lane.id}
                testID={`studio-group-${lane.id}`}
                pointerEvents="none"
                style={{
                  position: 'absolute',
                  left: lane.x,
                  top: lane.y,
                  width: lane.width,
                  height: lane.height,
                  borderRadius: radius.control,
                  borderWidth: 1,
                  borderColor: accent.border,
                  backgroundColor: P.groupGlassBg,
                  ...(Platform.OS === 'web'
                    ? ({ boxShadow: P.mode === 'light' ? '0 4px 16px rgba(58, 92, 145, 0.09)' : '0 4px 18px rgba(0,0,0,0.34), inset 0 1px 0 rgba(255,255,255,0.04)' } as any)
                    : null),
                }}
              >
                <View
                  style={{
                    position: 'absolute',
                    top: 0,
                    left: 14,
                    right: 14,
                    height: 2,
                    borderRadius: radius.pill,
                    backgroundColor: accent.stroke,
                    opacity: 0.65,
                  }}
                />
                <View style={{ height: 28, paddingHorizontal: 10, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 6 }}>
                  <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6, flex: 1, minWidth: 0 }}>
                    <View style={{ width: 3, height: 11, borderRadius: radius.inline, backgroundColor: accent.bar }} />
                    <Text fixedSize numberOfLines={1} style={{ color: P.textBright, fontSize: 12, fontWeight: '600', flexShrink: 1 }}>
                      {lane.name}
                    </Text>
                  </View>
                  <View style={{ paddingHorizontal: 6, paddingVertical: 1, borderRadius: radius.pill, backgroundColor: P.insetBg, borderWidth: 1, borderColor: P.borderSubtle }}>
                    <Text fixedSize style={{ color: P.textSecondary, fontSize: 11, fontWeight: '600', fontVariant: ['tabular-nums'] }}>
                      {lane.nodes.length}
                    </Text>
                  </View>
                </View>
              </View>
            );
          })}

          {/* Layer 3: Glowing Cubic Bézier Curves between Commander and Specialist Lanes */}
          <Svg width={width} height={height} pointerEvents="none" style={{ position: 'absolute', top: 0, left: 0 }}>
            {edges.map(edge => {
              const lit = !hoveredId || edge.link.fromNodeId === hoveredId || edge.link.toNodeId === hoveredId;
              return (
                <G key={edge.link.id} opacity={lit ? 1 : 0.2}>
                  <Path d={edge.d} fill="none" stroke={edge.color} strokeOpacity={0.18} strokeWidth={Math.min(8.5, edge.link.glowWidth + 2)} strokeLinecap="round" />
                  <Path
                    testID={`studio-spoke-${edge.link.id}`}
                    d={edge.d}
                    fill="none"
                    stroke={edge.color}
                    strokeOpacity={0.9}
                    strokeWidth={Math.min(2.8, 1.6 + edge.link.weight * 0.18)}
                    strokeLinecap="round"
                  />
                  <Circle cx={edge.midX} cy={edge.midY} r={4.2} fill={edge.color} fillOpacity={0.36} />
                  <Circle cx={edge.midX} cy={edge.midY} r={1.8} fill={P.textBright} />
                  <Circle cx={edge.bead2X} cy={edge.bead2Y} r={3.4} fill={edge.color} fillOpacity={0.28} />
                  <Circle cx={edge.bead2X} cy={edge.bead2Y} r={1.4} fill={P.textBright} fillOpacity={0.92} />
                  <Polygon points={edge.arrowPoints} fill={edge.color} fillOpacity={0.92} />
                </G>
              );
            })}
            <StudioTransferLights routes={routes} events={liveFlowEvents} external={externalSnapshot} />
          </Svg>

          {/* Layer 4: Floating `edge-toast` & real-artifact `mini-win` cards in inter-lane handoff corridors */}
          {layout.callouts.map(({ link, peer, from, to, x, y, width: cw, height: ch, isMiniWin }, index) => {
            const accentCol = link.action === 'ack' || link.action === 'merge' ? P.emerald : link.action === 'push_branch' ? P.purple : P.blue;
            const showDocPreview = isMiniWin && ch >= 56 && previewArtifact?.kind === 'doc';
            const showScreenPreview = isMiniWin && ch >= 56 && previewArtifact?.kind === 'screen' && Boolean(previewArtifact.page && previewArtifact.safeUrl);
            return (
              <Pressable
                key={link.id}
                testID={`studio-overview-event-${index}`}
                accessibilityRole="button"
                accessibilityLabel={`${from} → ${to} · ${previewArtifact?.title ?? link.label}`}
                onPress={e => {
                  e?.stopPropagation?.();
                  if (showScreenPreview && previewArtifact?.pageId && onOpenScreenPreview) {
                    onOpenScreenPreview(previewArtifact.pageId);
                  } else {
                    onSelect(peer);
                  }
                }}
                style={({ pressed }) => ({
                  position: 'absolute',
                  left: x,
                  top: y,
                  width: cw,
                  height: ch,
                  borderRadius: radius.item,
                  borderWidth: 1,
                  borderColor: P.borderBright,
                  backgroundColor: pressed ? P.cardHoverBg : P.calloutCardBg,
                  overflow: 'hidden',
                  flexDirection: isMiniWin ? 'column' : 'row',
                  ...(Platform.OS === 'web' ? ({ boxShadow: P.mode === 'light' ? '0 6px 18px rgba(58, 92, 145, 0.13)' : '0 8px 20px rgba(0,0,0,0.5)' } as any) : null),
                })}
              >
                {isMiniWin ? (
                  <>
                    <View style={{ height: 20, paddingHorizontal: 7, flexDirection: 'row', alignItems: 'center', gap: 4, backgroundColor: P.insetBg, borderBottomWidth: 1, borderBottomColor: P.borderSubtle }}>
                      <View style={{ width: 5, height: 5, borderRadius: radius.pill, backgroundColor: P.roseStrong }} />
                      <View style={{ width: 5, height: 5, borderRadius: radius.pill, backgroundColor: P.amberStrong }} />
                      <View style={{ width: 5, height: 5, borderRadius: radius.pill, backgroundColor: P.emeraldStrong }} />
                      <Text fixedSize numberOfLines={1} style={{ color: accentCol, fontSize: 11, fontWeight: '600', marginLeft: 3, flex: 1 }}>
                        {from} → {to}
                      </Text>
                      {previewArtifact?.badge ? (
                        <View style={{ paddingHorizontal: 4, paddingVertical: 0.5, borderRadius: radius.inline, backgroundColor: P.purpleSoft, borderWidth: 1, borderColor: P.purpleBorder }}>
                          <Text fixedSize numberOfLines={1} style={{ color: P.purple, fontSize: 11, lineHeight: 13, fontWeight: '600' }}>
                            {previewArtifact.badge}
                          </Text>
                        </View>
                      ) : null}
                    </View>
                    {showDocPreview && previewArtifact ? (
                      <View style={{ flex: 1, flexDirection: 'row', alignItems: 'center', gap: 6, paddingHorizontal: 8, paddingVertical: 3 }}>
                        <View style={{ width: 22, height: 26, borderRadius: radius.mark, backgroundColor: P.insetBg, borderWidth: 1, borderColor: P.borderBright, alignItems: 'center', justifyContent: 'center', flexShrink: 0 }}>
                          <Ionicons name="document-text-outline" size={12} color={accentCol} />
                        </View>
                        <View style={{ flex: 1, minWidth: 0, justifyContent: 'center', gap: 1 }}>
                          <Text fixedSize numberOfLines={1} style={{ color: P.textBright, fontSize: 11, lineHeight: 13, fontWeight: '600' }}>
                            {previewArtifact.title}
                          </Text>
                          {previewArtifact.subtitle ? (
                            <Text fixedSize numberOfLines={1} style={{ color: P.textSecondary, fontSize: 11, lineHeight: 13 }}>
                              {previewArtifact.subtitle}
                            </Text>
                          ) : null}
                        </View>
                      </View>
                    ) : (
                      <View style={{ flex: 1, paddingHorizontal: 8, justifyContent: 'center' }}>
                        <Text fixedSize numberOfLines={1} style={{ color: P.text, fontSize: 11, fontWeight: '500' }}>{link.label}</Text>
                      </View>
                    )}
                  </>
                ) : (
                  <>
                    <View style={{ width: 3, backgroundColor: accentCol }} />
                    <View style={{ flex: 1, minWidth: 0, paddingHorizontal: 8, paddingVertical: 5, justifyContent: 'center', gap: 2 }}>
                      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 4 }}>
                        <Text fixedSize numberOfLines={1} style={{ color: accentCol, fontSize: 11, fontWeight: '600', flexShrink: 1 }}>{from}</Text>
                        <Ionicons name="arrow-forward" size={11} color={accentCol} />
                        <Text fixedSize numberOfLines={1} style={{ color: accentCol, fontSize: 11, fontWeight: '600', flexShrink: 1 }}>{to}</Text>
                      </View>
                      <Text fixedSize numberOfLines={1} style={{ color: P.text, fontSize: 11, fontWeight: '500' }}>{link.label}</Text>
                    </View>
                  </>
                )}
              </Pressable>
            );
          })}

          {/* Layer 5: Left Glowing Amber Commander Card */}
          {(() => {
            const selected = selectedId === commander.nodeId;
            const hovered = hoveredId === commander.nodeId;
            const team = commander.groupId ? groupNames.get(commander.groupId) : commander.member.role;
            return (
              <Pressable
                key={commander.nodeId}
                testID={`studio-overview-node-${commander.nodeId}`}
                accessibilityRole="button"
                accessibilityState={{ selected }}
                onPress={e => { e?.stopPropagation?.(); onSelect(commander.nodeId); }}
                onHoverIn={() => setHoveredId(commander.nodeId)}
                onHoverOut={() => setHoveredId(null)}
                style={({ pressed }) => ({
                  position: 'absolute',
                  left: cmdBox.x,
                  top: cmdBox.y,
                  width: cmdBox.width,
                  height: cmdBox.height,
                  borderRadius: radius.control,
                  borderWidth: 1.5,
                  borderColor: selected || hovered ? P.cyan : P.amberBorder,
                  backgroundColor: P.hubCardBg,
                  padding: 12,
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  opacity: pressed ? 0.85 : 1,
                  ...(Platform.OS === 'web'
                    ? ({ boxShadow: '0 0 26px rgba(245, 158, 11, 0.18), inset 0 1px 0 rgba(251,191,36,0.14)' } as any)
                    : null),
                })}
              >
                <View style={{ position: 'absolute', top: 0, left: 18, right: 18, height: 2, borderRadius: radius.pill, backgroundColor: P.amber }} />
                {!hideCanvasCall && onCallNode && canCallNode?.(commander.nodeId) && (() => {
                  const isCalling = activeCallNodeId === commander.nodeId;
                  return (
                    <Pressable testID={`studio-overview-call-${commander.nodeId}`} accessibilityRole="button"
                      accessibilityLabel={t('studio.call.callNode', { name: commander.displayName })}
                      accessibilityState={{ selected: isCalling }} hitSlop={4}
                      onPress={e => { e?.stopPropagation?.(); onCallNode(commander.nodeId); }}
                      style={({ pressed }) => ({
                        position: 'absolute', top: 8, left: 8, width: 24, height: 24, borderRadius: radius.pill,
                        alignItems: 'center', justifyContent: 'center', zIndex: 5, borderWidth: 1,
                        borderColor: isCalling ? P.emeraldBorder : P.cyanBorder,
                        backgroundColor: pressed ? P.cardHoverBg : isCalling ? P.emeraldSoft : P.cyanSoft,
                      })}>
                      <Ionicons name={isCalling ? 'call' : 'call-outline'} size={12} color={isCalling ? P.emerald : P.cyan} />
                    </Pressable>
                  );
                })()}
                <View style={{ alignItems: 'center', gap: 4, width: '100%', paddingTop: 4 }}>
                  <StudioOpenArcAvatar
                    alias={commander.alias}
                    avatarUrl={commander.member.avatarUrl}
                    size={cmdBox.ringSize}
                    strokeWidth={4}
                    progressPct={commander.progressPct}
                    progressMeasured={commander.member.progressMeasured}
                    tone="blocked"
                    isFaulted={commander.isFaulted}
                    isSelected={selected || hovered}
                    testIDPrefix={`studio-focus-arc-${commander.nodeId}`}
                  />
                  <Text fixedSize numberOfLines={1} style={{ color: P.textBright, fontSize: 14, fontWeight: '600', textAlign: 'center', marginTop: 2 }}>
                    {commander.displayName}
                  </Text>
                  <Text fixedSize numberOfLines={1} style={{ color: P.amber, fontSize: 11, fontWeight: '600', textAlign: 'center' }}>
                    {team || commander.code}
                  </Text>
                </View>
                <View style={{ width: '100%', flexDirection: 'row', gap: 6 }}>
                  <View style={{ flex: 1, paddingVertical: 5, paddingHorizontal: 6, borderRadius: radius.item, backgroundColor: P.insetBg, borderWidth: 1, borderColor: P.borderSubtle, alignItems: 'center' }}>
                    <Text fixedSize style={{ color: P.cyan, fontSize: 13, fontWeight: '600', fontVariant: ['tabular-nums'] }}>{visible.length}</Text>
                    <Text fixedSize numberOfLines={1} style={{ color: P.textSecondary, fontSize: 11 }}>{t('studio.recent')}</Text>
                  </View>
                  <View style={{ flex: 1, paddingVertical: 5, paddingHorizontal: 6, borderRadius: radius.item, backgroundColor: P.insetBg, borderWidth: 1, borderColor: P.borderSubtle, alignItems: 'center' }}>
                    <Text fixedSize style={{ color: P.emerald, fontSize: 13, fontWeight: '600', fontVariant: ['tabular-nums'] }}>{edges.length}</Text>
                    <Text fixedSize numberOfLines={1} style={{ color: P.textSecondary, fontSize: 11 }}>{t('studio.hudOrgCardLinks')}</Text>
                  </View>
                </View>
              </Pressable>
            );
          })()}

          {/* Layer 6: Specialist Nodes inside Middle & Right Glass Lanes */}
          {layout.lanes.flatMap(lane => lane.nodes).map(({ node, tileX, tileY, tileW, tileH, ringSize }) => {
            const selected = selectedId === node.nodeId;
            const hovered = hoveredId === node.nodeId;
            const working = node.isWorkingLive || node.member.status === 'working';
            const statusText = node.isFaulted || node.member.status === 'offline'
              ? studioStreamLabel(node.member.faultReason) ?? t('studio.nodeFaulted')
              : working
                ? t('studio.nodeWorkingLive')
                : t('studio.nodeStatusOnline');
            const dotColor = node.isFaulted ? P.fault : working ? P.emerald : P.cyan;

            return (
              <Pressable
                key={node.nodeId}
                testID={`studio-overview-node-${node.nodeId}`}
                accessibilityLabel={[node.displayName, studioGroupName(node.groupId, groupNames, t('studio.panoramaUngrouped')), statusText].join(' · ')}
                accessibilityRole="button"
                accessibilityState={{ selected }}
                onPress={e => { e?.stopPropagation?.(); onSelect(node.nodeId); }}
                onHoverIn={() => setHoveredId(node.nodeId)}
                onHoverOut={() => setHoveredId(null)}
                style={({ pressed }) => ({
                  position: 'absolute',
                  left: tileX,
                  top: tileY,
                  width: tileW,
                  height: tileH,
                  alignItems: 'center',
                  justifyContent: 'flex-start',
                  paddingHorizontal: 4,
                  paddingTop: 2,
                  borderRadius: radius.item,
                  borderWidth: selected || hovered ? 1 : 0,
                  borderColor: selected || hovered ? P.cyan : 'transparent',
                  backgroundColor: selected || hovered ? P.cyanSoft : 'transparent',
                  opacity: pressed ? 0.78 : 1,
                })}
              >
                {!hideCanvasCall && onCallNode && canCallNode?.(node.nodeId) && (() => {
                  const isCalling = activeCallNodeId === node.nodeId;
                  return (
                    <Pressable testID={`studio-overview-call-${node.nodeId}`} accessibilityRole="button"
                      accessibilityLabel={t('studio.call.callNode', { name: node.displayName })}
                      accessibilityState={{ selected: isCalling }} hitSlop={4}
                      onPress={e => { e?.stopPropagation?.(); onCallNode(node.nodeId); }}
                      style={({ pressed }) => ({
                        position: 'absolute', top: 2, right: 2, width: 22, height: 22, borderRadius: radius.pill,
                        alignItems: 'center', justifyContent: 'center', zIndex: 5, borderWidth: 1,
                        borderColor: isCalling ? P.emeraldBorder : P.cyanBorder,
                        backgroundColor: pressed ? P.cardHoverBg : isCalling ? P.emeraldSoft : P.cardBg,
                      })}>
                      <Ionicons name={isCalling ? 'call' : 'call-outline'} size={11} color={isCalling ? P.emerald : P.cyan} />
                    </Pressable>
                  );
                })()}
                <StudioOpenArcAvatar
                  alias={node.alias}
                  avatarUrl={node.member.avatarUrl}
                  size={ringSize}
                  strokeWidth={3.2}
                  progressPct={node.progressPct}
                  progressMeasured={node.member.progressMeasured}
                  tone={node.tone}
                  isFaulted={node.isFaulted}
                  isSelected={selected || hovered}
                  testIDPrefix={`studio-focus-arc-${node.nodeId}`}
                />
                <View testID={`studio-node-label-${node.nodeId}`} style={{ alignItems: 'center', maxWidth: tileW - 2 }}>
                  <Text fixedSize numberOfLines={1} style={{ color: hovered ? P.cyan : P.textBright, fontSize: 12, lineHeight: 15, fontWeight: '600', maxWidth: tileW - 4, textAlign: 'center', marginTop: 1 }}>
                    {node.displayName}
                  </Text>
                  <View style={{ flexDirection: 'row', alignItems: 'center', gap: 4, maxWidth: tileW - 6 }}>
                    <View style={{ width: 5, height: 5, borderRadius: radius.pill, backgroundColor: dotColor }} />
                    <Text fixedSize numberOfLines={1} style={{ color: P.textSecondary, fontSize: 11, lineHeight: 14, flexShrink: 1 }}>
                      {statusText}
                    </Text>
                  </View>
                </View>
              </Pressable>
            );
          })}

          {visible.length === 1 && height >= 330 && (
            <Text style={{ position: 'absolute', bottom: 20, width: '100%', textAlign: 'center', color: P.textSecondary, fontSize: 12 }}>
              {t('studio.inspectorChainEmpty')}
            </Text>
          )}
        </>
      ) : null}
    </Pressable>
  );
}
