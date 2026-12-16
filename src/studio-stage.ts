import type { StudioCanvasNode, StudioSankeyLink, StudioTopologyLayout } from './studio-canvas-model';
import {
  makeStudioRouter,
  studioPath,
  tryDirectCubicBezierLink,
  type StudioBox,
  type StudioCorridors,
} from './studio-routing';

export interface StudioStageCallout extends StudioBox {
  link: StudioSankeyLink | null;
  kind: 'toast' | 'preview';
}

/**
 * Exact keepout boxes for an endpoint node's own text, bottom `%` pill, code tag, and artifact badge.
 * Only the outer 270° ring port zone is left open so curves NEVER slice through their own endpoint's name/status!
 */
export function endpointKeepoutBoxes(node: StudioCanvasNode): StudioBox[] {
  const boxes: StudioBox[] = [];
  if (node.isCommander) {
    // Keepout below commander's avatar ring (title, role, KPI grid)
    const belowRingY = node.cy + 44;
    if (belowRingY < node.y + node.height) {
      boxes.push({
        x: node.x,
        y: belowRingY,
        width: node.width,
        height: node.y + node.height - belowRingY,
      });
    }
    return boxes;
  }
  const r = Math.round(studioPortrait(node.height) / 2);
  // 1. Bottom `%` pill + displayName + status line (starts slightly inside lower arc to guard % pill!)
  const labelTop = node.cy + r - 8;
  boxes.push({
    x: node.x - 2,
    y: labelTop,
    width: node.width + 4,
    height: Math.max(24, node.y + node.height - labelTop + 2),
  });
  // 2. Top-left lightweight code tag (visible when height >= 108)
  if (node.height >= 108) {
    boxes.push({
      x: node.x,
      y: node.y,
      width: Math.min(node.width, 48),
      height: 15,
    });
  }
  // 3. Top-right artifact badge pill (e.g. `#2138`, `screen-1`)
  if (node.artifactBadge) {
    const bw = Math.min(node.width, 76);
    boxes.push({
      x: Math.max(node.x, node.x + node.width - bw),
      y: node.y,
      width: bw,
      height: 22,
    });
  }
  return boxes;
}

const gap = 14;
const margin = 12;
const header = 26;
const columnsFor = (count: number) => count < 2 ? 1 : count <= 4 ? 2 : 3;
export const studioPortrait = (height: number) => Math.min(62, Math.max(36, height - (height >= 108 ? 54 : 41)));

// Pack the groups in screen pixels left-to-right (Left Commander -> Mid Specialist Groups -> Right QA/Delivery).
// Reserves a generous central horizontal handoff corridor at desktop resolutions (>= 500px canvas height)
// so sweeping S-curves and real-artifact floating cards live organically between specialist groups.
function pack(source: StudioTopologyLayout, width: number, height: number): {
  scene: StudioTopologyLayout;
  cols: number;
  rows: number;
  colGap: number;
  rowGap: number;
} {
  const { groups, hub } = source;
  if (!groups.length || source.allNodes.length > 24 || !width || !height) {
    return { scene: source, cols: 0, rows: 0, colGap: gap, rowGap: gap };
  }
  const cols = groups.length < 3 ? 1 : Math.min(4, Math.ceil(groups.length / 2));
  const rows = Math.ceil(groups.length / cols);
  const colGap = width >= 940 ? 20 : gap;
  const rowGap = rows >= 2 && height >= 500 ? (height >= 640 ? 102 : 88) : gap;
  const hubWidth = !hub ? 0 : Math.min(204, Math.max(122, Math.floor(width * 0.158)));
  const hubSpace = hub ? hubWidth + (width >= 940 ? 24 : 20) : 0;
  const widths = new Array<number>(cols).fill(1);
  const heights = new Array<number>(rows).fill(1);
  groups.forEach((g, i) => {
    const count = columnsFor(g.nodes.length);
    widths[i % cols] = Math.max(widths[i % cols], count);
    const row = Math.floor(i / cols);
    heights[row] = Math.max(heights[row], Math.ceil(g.nodes.length / count));
  });
  const sum = (arr: number[]) => arr.reduce((a, b) => a + b, 0);
  const usableWidth = width - 2 * margin - hubSpace - (cols - 1) * colGap - cols * 12;
  const usableHeight = height - 2 * margin - (rows - 1) * rowGap - rows * (header + 6);
  const nodeW = Math.max(56, Math.min(128, Math.floor((usableWidth + cols * gap) / sum(widths)) - gap));
  const nodeH = Math.max(76, Math.min(122, Math.floor((usableHeight + rows * gap) / sum(heights)) - gap));
  const colWidths = widths.map(n => 12 + n * nodeW + (n - 1) * gap);
  const rowHeights = heights.map(n => header + 6 + n * nodeH + (n - 1) * gap);
  const contentH = Math.max(hub ? 302 : 0, sum(rowHeights) + rowGap * (rows - 1));
  const canvasWidth = 2 * margin + hubSpace + sum(colWidths) + (cols - 1) * colGap;
  const canvasHeight = 2 * margin + contentH;
  const packed = groups.map((group, index) => {
    const col = index % cols, row = Math.floor(index / cols);
    const x = margin + hubSpace + sum(colWidths.slice(0, col)) + col * colGap;
    const y = margin + sum(rowHeights.slice(0, row)) + row * rowGap;
    const groupW = colWidths[col], groupH = rowHeights[row];
    const innerCols = columnsFor(group.nodes.length);
    const innerRows = Math.ceil(group.nodes.length / innerCols);
    const nodes = group.nodes.map((n, i) => {
      const r = Math.floor(i / innerCols);
      const items = Math.min(innerCols, group.nodes.length - r * innerCols);
      const nx = x + Math.floor((groupW - items * nodeW - (items - 1) * gap) / 2) + i % innerCols * (nodeW + gap);
      const ny = y + header + Math.floor((heights[row] - innerRows) * (nodeH + gap) / 2) + r * (nodeH + gap);
      return {
        ...n,
        x: nx,
        y: ny,
        width: nodeW,
        height: nodeH,
        cx: nx + nodeW / 2,
        cy: ny + (nodeH >= 108 ? 16 : 2) + Math.round(studioPortrait(nodeH) / 2),
      };
    });
    return { ...group, x, y, width: groupW, height: groupH, nodes };
  });
  const allNodes = packed.flatMap(g => g.nodes);
  let commander = null;
  if (hub) {
    const y = margin + Math.floor((contentH - 302) / 2);
    const box = { x: margin, y, width: hubWidth, height: 302 };
    const node = { ...hub.node, ...box, cx: margin + hubWidth / 2, cy: y + 68 };
    allNodes.push(node);
    commander = { ...hub, ...box, node };
  }
  return {
    scene: { ...source, groups: packed, allNodes, hub: commander, canvasWidth, canvasHeight },
    cols,
    rows,
    colGap,
    rowGap,
  };
}

export function studioStage(
  source: StudioTopologyLayout,
  width: number,
  height: number,
  options?: {
    hasPreviewArtifact?: boolean;
    toastLinkId?: string | null;
    previewLinkId?: string | null;
    hasNeutralPreview?: boolean;
  },
) {
  const { scene, cols, rows, rowGap } = pack(source, width, height);
  const { hub, groups, allNodes } = scene;
  const small = source.allNodes.length <= 24 && groups.length && width && height;
  const headingHeight = small ? header : 32;
  const reserved: StudioBox[] = groups.map(g =>
    ({ x: g.x, y: g.y, width: g.width, height: headingHeight }));

  const callouts: StudioStageCallout[] = [];
  const labeled = scene.links.filter(l => l.label && !l.dashed);
  const explicitBinding = options !== undefined
    && (options.toastLinkId !== undefined || options.previewLinkId !== undefined || options.hasNeutralPreview !== undefined);
  const resolvedToastLink = explicitBinding
    ? (options?.toastLinkId ? scene.links.find(l => l.id === options.toastLinkId) ?? null : null)
    : (labeled[0] ?? null);
  const resolvedPreviewLink = explicitBinding
    ? (options?.previewLinkId ? scene.links.find(l => l.id === options.previewLinkId) ?? null : null)
    : (labeled[1] ?? (options?.hasPreviewArtifact ? labeled[0] ?? null : null));
  const wantPreviewCard = Boolean(resolvedPreviewLink || options?.hasNeutralPreview);

  // Build real open inter-group corridors for both embedded floating cards and sweeping S-curves.
  const horizontalCorridors: number[] = [];
  const verticalCorridors: number[] = [];

  if (groups.length > 0 && rows >= 2 && cols >= 1) {
    const row0Groups = groups.slice(0, cols);
    const row1Groups = groups.slice(cols);
    const row0Bottom = Math.max(...row0Groups.map(g => g.y + g.height));
    const row1Top = Math.min(...row1Groups.map(g => g.y));
    const corridorH = row1Top - row0Bottom;
    const corridorMidY = Math.round((row0Bottom + row1Top) / 2);

    // Prioritize an unobstructed luminous express highway in the upper strip of the central river
    // (above the floating corridor cards) so cross-group S-curves flow organically through the middle
    // instead of ever detouring to the top/bottom outer canvas borders!
    if (corridorH >= 74) {
      horizontalCorridors.push(
        row0Bottom + 10,
        row0Bottom + 16,
        row0Bottom + 22,
        corridorMidY,
        row1Top - 10,
      );
    } else {
      horizontalCorridors.push(corridorMidY);
    }

    // Place floating handoff toast & real-artifact preview card INSIDE the lower pocket of the central corridor,
    // preserving a full 24px-36px unobstructed upper river for sweeping S-curves above them!
    if (corridorH >= 74 && (resolvedToastLink || wantPreviewCard)) {
      const areaLeft = Math.min(...groups.map(g => g.x));
      const areaRight = Math.max(...groups.map(g => g.x + g.width));
      const areaW = areaRight - areaLeft;

      // Slot 1: Left-mid inter-group `edge-toast` bubble along upstream handoff flow
      if (resolvedToastLink) {
        const toastW = Math.min(216, Math.max(168, Math.round(areaW * 0.25)));
        const toastH = 44;
        const toastX = Math.round(areaLeft + areaW * 0.08);
        const toastY = Math.round(row1Top - toastH - 7);
        if (toastX + toastW <= areaRight - 8 && toastY >= row0Bottom + 26) {
          callouts.push({
            link: resolvedToastLink,
            kind: 'toast',
            x: toastX,
            y: toastY,
            width: toastW,
            height: toastH,
          });
        }
      }

      // Slot 2: Mid-right inter-group `mini-win` real screen/doc artifact preview card (bound strictly to its own link or neutral)
      if (wantPreviewCard) {
        const previewW = Math.min(264, Math.max(204, Math.round(areaW * 0.30)));
        const previewH = corridorH >= 96 ? 66 : 58;
        const previewX = Math.round(areaLeft + areaW * 0.54);
        const previewY = Math.round(row1Top - previewH - 5);
        const clearsSlot1 = callouts.every(c => previewX >= c.x + c.width + 32);
        if (clearsSlot1 && previewX + previewW <= areaRight - 4 && previewY >= row0Bottom + 24) {
          callouts.push({
            link: resolvedPreviewLink,
            kind: 'preview',
            x: previewX,
            y: previewY,
            width: previewW,
            height: previewH,
          });
        }
      }
    }

    // Collect vertical gutters between Commander and Col 0, and between adjacent group columns
    if (hub) {
      const col0Left = Math.min(...groups.map(g => g.x));
      verticalCorridors.push(Math.round((hub.x + hub.width + col0Left) / 2));
    }
    for (let c = 0; c < cols - 1; c++) {
      const leftColRight = Math.max(...groups.filter((_, idx) => idx % cols === c).map(g => g.x + g.width));
      const rightColLeft = Math.min(...groups.filter((_, idx) => idx % cols === c + 1).map(g => g.x));
      if (rightColLeft > leftColRight) {
        verticalCorridors.push(Math.round((leftColRight + rightColLeft) / 2));
      }
    }
    const rightMostEdge = Math.max(...groups.map(g => g.x + g.width));
    if (scene.canvasWidth - rightMostEdge >= 8) {
      verticalCorridors.push(rightMostEdge + Math.min(8, Math.floor((scene.canvasWidth - rightMostEdge) / 2)));
    }
  }

  // Fallback for compact viewports (< 500px height or single-row layout) where central corridor isn't tall enough
  if (callouts.length === 0 && hub) {
    const slots = [
      { y: hub.y - 60, link: resolvedToastLink, kind: 'toast' as const },
      { y: hub.y + hub.height + 12, link: resolvedPreviewLink, kind: 'preview' as const },
    ];
    for (const slot of slots) {
      if (!slot.link && !(slot.kind === 'preview' && options?.hasNeutralPreview)) continue;
      if (slot.y < margin || slot.y + 48 > scene.canvasHeight - margin) continue;
      callouts.push({
        link: slot.link,
        kind: slot.kind,
        x: hub.x,
        y: slot.y,
        width: hub.width,
        height: 48,
      });
    }
  }

  // Outer edges appended only as low-priority fallback channels
  if (scene.canvasHeight > 40) {
    horizontalCorridors.push(margin - 2, scene.canvasHeight - margin + 2);
  }

  const corridors: StudioCorridors = {
    horizontal: horizontalCorridors,
    vertical: verticalCorridors,
  };

  const route = makeStudioRouter(allNodes, [...reserved, ...callouts]);
  const nodes = new Map<string, StudioCanvasNode>(allNodes.map(n => [n.nodeId, n]));
  const bounds = { width: scene.canvasWidth, height: scene.canvasHeight };

  const links = scene.links.flatMap((link, edgeIndex) => {
    const from = nodes.get(link.fromNodeId);
    const to = nodes.get(link.toNodeId);
    if (!from || !to) return [];
    // Include endpoint keepout boxes for name, status, bottom % pill, code tag, and artifact badge
    // so curves can ONLY touch the outer 270° ring and NEVER slice through endpoint text!
    const nonEndpointObstacles: StudioBox[] = [
      ...allNodes.filter(n => n.nodeId !== from.nodeId && n.nodeId !== to.nodeId),
      ...endpointKeepoutBoxes(from),
      ...endpointKeepoutBoxes(to),
      ...reserved,
      ...callouts,
    ];
    // 1. Prefer silky sweeping S-curves / G1-smooth corridor splines (ZERO PCB walls / U-pipes!)
    const directCubic = tryDirectCubicBezierLink(link, from, to, nonEndpointObstacles, bounds, corridors, edgeIndex);
    if (directCubic) return [directCubic];
    // 2. Fallback to corridor waypoints smoothed into obstacle-verified cubic Bézier bends.
    const points = route(from, to);
    return points.length ? [studioPath(link, points, nonEndpointObstacles)] : [];
  });
  return { ...scene, links, callouts, headingHeight, rowGap };
}
