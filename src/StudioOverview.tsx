// #6349 (parent #6289) — Left-to-Right Layered Flow Topology for All Networks / Large-Network Focus.
// Completely replaces the old 6-box radial star layout with a structured left-to-right flow:
//   Left Amber Commander Card -> Middle Glassmorphic Specialist Groups -> Right QA/Integration Group
// connected by silky glowing cubic Bézier curves + floating `edge-toast` & `mini-win` callouts.
import { useId, useMemo, useState } from 'react';
import { Platform, Pressable, View } from 'react-native';
import Svg, { Circle, Defs, G, Line, Path, Pattern, Polygon, RadialGradient, Rect, Stop } from 'react-native-svg';
import { StudioOpenArcAvatar } from './StudioTopologyCanvas';
import { Ionicons } from './icons';
import { useTranslation } from './i18n-react';
import { studioOverview } from './studio-layout';
import type { OrgLiveFlowEvent } from './org-live-flow';
import type { StudioCanvasNode, StudioTopologyLayout } from './studio-canvas-model';
import { resolveStudioCorridorArtifacts } from './studio-hud-board-model';
import type {
  StudioExternalAdapterStatus,
  StudioExternalSnapshot,
  StudioRequirementItem,
} from './studio-model';
import { STUDIO_PALETTE as P, pickStudioGroupAccent } from './studio-palette';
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
}) {
  const { t } = useTranslation();
  const [hoveredId, setHoveredId] = useState<string | null>(null);
  const bgId = useId().replace(/[^a-zA-Z0-9]/g, '') + 'ovGrid';
  const [{ width, height }, setSize] = useState({ width: 0, height: 0 });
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

  const commander = visible[0] ?? null;
  const peers = useMemo(() => visible.slice(1), [visible]);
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
        nodeCenters: new Map<string, { x: number; y: number; leftPort: number; rightPort: number; topPort: number; bottomPort: number }>(),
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

    const nodeCenters = new Map<string, { x: number; y: number; leftPort: number; rightPort: number; topPort: number; bottomPort: number }>();
    nodeCenters.set(commander.nodeId, {
      x: cmdBox.cx,
      y: cmdBox.cy,
      leftPort: cmdBox.x,
      rightPort: cmdBox.x + cmdBox.width + 2,
      topPort: cmdBox.y,
      bottomPort: cmdBox.y + cmdBox.height,
    });

    // Split peers cleanly into Column 1 (upstream/core) and Column 2 (downstream/QA)
    const hasTwoRightCols = !portrait && peers.length >= 2 && width >= 720;
    const midSplit = hasTwoRightCols ? Math.ceil(peers.length / 2) : peers.length;
    const col1Peers = peers.slice(0, midSplit);
    const col2Peers = hasTwoRightCols ? peers.slice(midSplit) : [];

    const rightAreaX = cmdX + cmdW + colGap;
    const rightAreaW = Math.max(160, width - rightAreaX - padX);
    const laneCols = col2Peers.length > 0 ? 2 : 1;
    const laneW = Math.floor((rightAreaW - (laneCols - 1) * colGap) / laneCols);
    const headerH = 28;
    const laneGapY = height >= 480 ? 74 : 14;

    const buildColLanes = (colPeers: StudioCanvasNode[], colIndex: 1 | 2): LayeredGroupLane[] => {
      if (colPeers.length === 0) return [];
      // Group by real department (max 2 glass boxes per column so lanes stay spacious & clean)
      const buckets: Array<{ id: string; name: string; nodes: StudioCanvasNode[] }> = [];
      for (const n of colPeers) {
        const gId = n.groupId || `col-${colIndex}`;
        const gName = (n.groupId && groupNames.get(n.groupId)) || n.member.role || t('studio.canvasDefaultGroup');
        const hit = buckets.find(b => b.id === gId);
        if (hit) hit.nodes.push(n);
        else if (buckets.length < 2) buckets.push({ id: gId, name: gName, nodes: [n] });
        else buckets[buckets.length - 1].nodes.push(n);
      }

      const laneX = rightAreaX + (colIndex - 1) * (laneW + colGap);
      const availH = Math.max(140, height - padY * 2 - 12);
      const totalNodes = colPeers.length;
      const out: LayeredGroupLane[] = [];
      let curY = padY;

      buckets.forEach((b, bIdx) => {
        const share = b.nodes.length / Math.max(1, totalNodes);
        const usableH = availH - (buckets.length - 1) * laneGapY;
        const laneH = Math.max(
          112,
          bIdx === buckets.length - 1
            ? Math.max(112, padY + availH - curY)
            : Math.round(usableH * share),
        );
        const colsInLane = b.nodes.length <= 1 ? 1 : b.nodes.length === 2 ? (laneW >= 240 ? 2 : 1) : (laneW >= 320 ? 3 : 2);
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
          const itemsInRow = Math.min(colsInLane, b.nodes.length - r * colsInLane);
          const rowW = itemsInRow * tileW + (itemsInRow - 1) * 10;
          const totalGridH = rowsInLane * tileH + (rowsInLane - 1) * 8;
          const tileX = laneX + Math.floor((laneW - rowW) / 2) + c * (tileW + 10);
          const tileY = curY + headerH + innerPadY + Math.max(0, Math.floor((innerH - totalGridH) / 2)) + r * (tileH + 8);
          const cx = tileX + tileW / 2;
          const cy = tileY + Math.round(ringSize / 2) + 4;
          // Anchor endpoints right on the visible 270° outer ring edge (+4px) instead of transparent tile margin.
          const ringR = Math.round(ringSize / 2) + 4;
          nodeCenters.set(n.nodeId, {
            x: cx,
            y: cy,
            leftPort: cx - ringR,
            rightPort: cx + ringR,
            topPort: tileY,
            bottomPort: tileY + tileH,
          });
          return { node: n, cx, cy, tileX, tileY, tileW, tileH, ringSize };
        });

        out.push({
          id: `${b.id}-${colIndex}-${bIdx}`,
          name: b.name,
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
  const edges = useMemo(() => {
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
      midX: number;
      midY: number;
      startX: number;
      startY: number;
      endX: number;
      endY: number;
      arrowPoints: string;
      color: string;
    }> = [];

    for (const link of visibleSpokes) {
      const key = `${link.fromNodeId}->${link.toNodeId}`;
      if (seenPairs.has(key)) continue;
      seenPairs.add(key);

      const fromPt = layout.nodeCenters.get(link.fromNodeId)!;
      const toPt = layout.nodeCenters.get(link.toNodeId)!;
      const forward = toPt.x >= fromPt.x;
      const isBidir = bidirPairs.has(`${link.toNodeId}->${link.fromNodeId}`);
      const laneShift = isBidir ? (forward ? -7 : 7) : 0;

      const startX = forward ? fromPt.rightPort : fromPt.leftPort;
      const startY = fromPt.y + laneShift;
      const endX = forward ? toPt.leftPort : toPt.rightPort;
      const endY = toPt.y + laneShift;
      const pull = Math.max(36, Math.abs(endX - startX) * 0.45);
      const dir = forward ? 1 : -1;

      const bends = [0, -26, 26, -54, 54, -88, 88, -124, 124, -162, 162, -204, 204];
      let chosen: { cx1: number; cy1: number; cx2: number; cy2: number } | null = null;
      for (const b of bends) {
        const cx1 = startX + dir * pull;
        const cy1 = startY + b;
        const cx2 = endX - dir * pull;
        const cy2 = endY + b;
        if (!hitsAny(startX, startY, cx1, cy1, cx2, cy2, endX, endY, link.fromNodeId, link.toNodeId)) {
          chosen = { cx1, cy1, cx2, cy2 };
          break;
        }
      }
      // Asymmetric S-curve fallback (lets cross-column curves glide cleanly over/under corridor cards!)
      if (!chosen) {
        const asym: Array<[number, number]> = [
          [-32, -32], [-18, -48], [24, -42], [72, -36], [108, -20], [140, 10], [-72, 36], [-108, 20], [160, 60], [-140, -60], [200, 110],
        ];
        for (const [b1, b2] of asym) {
          const cx1 = startX + dir * pull;
          const cy1 = startY + b1;
          const cx2 = endX - dir * pull;
          const cy2 = endY + b2;
          if (!hitsAny(startX, startY, cx1, cy1, cx2, cy2, endX, endY, link.fromNodeId, link.toNodeId)) {
            chosen = { cx1, cy1, cx2, cy2 };
            break;
          }
        }
      }
      // 2-span smooth cubic spline through the open Col 1 inter-lane corridor if single-arc is blocked
      let customD: string | null = null;
      let customMid: { x: number; y: number } | null = null;
      let customNearEnd: { x: number; y: number } | null = null;
      if (!chosen) {
        const col1 = layout.lanes.filter(l => l.column === 1);
        const riverYs = col1.length >= 2
          ? [col1[0].y + col1[0].height + 10, col1[0].y + col1[0].height + 16, Math.round(height * 0.5)]
          : [Math.round(height * 0.5), 14, height - 14];
        const midXs = col1.length >= 2
          ? [col1[0].x + col1[0].width * 0.5, (startX + endX) / 2, col1[0].x + col1[0].width + 24]
          : [(startX + endX) / 2];
        outerRiver: for (const ry of riverYs) {
          for (const midX of midXs) {
            const p1x = startX + dir * Math.max(24, Math.abs(midX - startX) * 0.35);
            const p2x = midX - dir * Math.max(28, Math.abs(midX - startX) * 0.55);
            const p3x = midX + dir * Math.max(28, Math.abs(endX - midX) * 0.45);
            const p4x = endX - dir * Math.max(24, Math.abs(endX - midX) * 0.45);
            // Lift straight into the open upper river lane BEFORE crossing the corridor card
            if (
              !hitsAny(startX, startY, p1x, ry, p2x, ry, midX, ry, link.fromNodeId, link.toNodeId)
              && !hitsAny(midX, ry, p3x, ry, p4x, endY + (ry - endY) * 0.25, endX, endY, link.fromNodeId, link.toNodeId)
            ) {
              const f2 = (n: number) => Number(n.toFixed(1));
              customD = `M ${f2(startX)} ${f2(startY)} C ${f2(p1x)} ${f2(ry)}, ${f2(p2x)} ${f2(ry)}, ${f2(midX)} ${f2(ry)} C ${f2(p3x)} ${f2(ry)}, ${f2(p4x)} ${f2(endY + (ry - endY) * 0.25)}, ${f2(endX)} ${f2(endY)}`;
              customMid = { x: midX, y: ry };
              customNearEnd = cubicPt(midX, ry, p3x, ry, p4x, endY + (ry - endY) * 0.25, endX, endY, 0.94);
              break outerRiver;
            }
          }
        }
      }
      if (!chosen && !customD) continue;

      const mid = customMid ?? cubicPt(startX, startY, chosen!.cx1, chosen!.cy1, chosen!.cx2, chosen!.cy2, endX, endY, 0.5);
      const nearEnd = customNearEnd ?? cubicPt(startX, startY, chosen!.cx1, chosen!.cy1, chosen!.cx2, chosen!.cy2, endX, endY, 0.94);
      const f = (n: number) => Number(n.toFixed(1));
      const d = customD ?? `M ${f(startX)} ${f(startY)} C ${f(chosen!.cx1)} ${f(chosen!.cy1)}, ${f(chosen!.cx2)} ${f(chosen!.cy2)}, ${f(endX)} ${f(endY)}`;
      const color = link.action === 'ack' || link.action === 'merge'
        ? P.emerald
        : link.action === 'push_branch'
          ? P.purple
          : P.cyan;

      out.push({
        link,
        d,
        midX: f(mid.x),
        midY: f(mid.y),
        startX: f(startX),
        startY: f(startY),
        endX: f(endX),
        endY: f(endY),
        arrowPoints: buildArrowChevron(endX, endY, nearEnd.x, nearEnd.y),
        color,
      });
    }
    return out;
  }, [commander, layout, links, width, height]);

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
            const accent = pickStudioGroupAccent(lane.accentIdx);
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
                    ? ({ boxShadow: '0 4px 18px rgba(0,0,0,0.34), inset 0 1px 0 rgba(255,255,255,0.04)' } as any)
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
                  <Polygon points={edge.arrowPoints} fill={edge.color} fillOpacity={0.92} />
                </G>
              );
            })}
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
                  ...(Platform.OS === 'web' ? ({ boxShadow: '0 8px 20px rgba(0,0,0,0.5)' } as any) : null),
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
                <View style={{ alignItems: 'center', gap: 4, width: '100%', paddingTop: 4 }}>
                  <StudioOpenArcAvatar
                    alias={commander.alias}
                    avatarUrl={commander.member.avatarUrl}
                    size={cmdBox.ringSize}
                    strokeWidth={4}
                    progressPct={commander.progressPct}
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
              ? t('studio.nodeFaulted')
              : working
                ? t('studio.nodeWorkingLive')
                : t('studio.nodeStatusOnline');
            const dotColor = node.isFaulted ? P.fault : working ? P.emerald : P.cyan;

            return (
              <Pressable
                key={node.nodeId}
                testID={`studio-overview-node-${node.nodeId}`}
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
                <StudioOpenArcAvatar
                  alias={node.alias}
                  avatarUrl={node.member.avatarUrl}
                  size={ringSize}
                  strokeWidth={3.2}
                  progressPct={node.progressPct}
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
