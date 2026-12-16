import type { StudioCanvasNode, StudioSankeyLink, StudioTopologyLayout } from './studio-canvas-model';
import {
  makeStudioRouter,
  studioPath,
  tryDirectCubicBezierLink,
  type StudioBox,
} from './studio-routing';

const gap = 14;
const margin = 12;
const header = 26;
const columnsFor = (count: number) => count < 2 ? 1 : count <= 4 ? 2 : 3;
export const studioPortrait = (height: number) => Math.min(62, Math.max(36, height - (height >= 108 ? 54 : 41)));

// Pack the groups in screen pixels left-to-right (Left Commander -> Mid Specialist Groups -> Right QA/Delivery).
// Reflow cards before resorting to pan so names stay crisp and legible.
function pack(source: StudioTopologyLayout, width: number, height: number): StudioTopologyLayout {
  const { groups, hub } = source;
  if (!groups.length || source.allNodes.length > 24 || !width || !height) return source;
  const cols = groups.length < 3 ? 1 : Math.min(4, Math.ceil(groups.length / 2));
  const rows = Math.ceil(groups.length / cols);
  const hubWidth = !hub ? 0 : Math.min(204, Math.max(122, Math.floor(width * 0.158)));
  const hubSpace = hub ? hubWidth + 20 : 0;
  const widths = new Array<number>(cols).fill(1);
  const heights = new Array<number>(rows).fill(1);
  groups.forEach((g, i) => {
    const count = columnsFor(g.nodes.length);
    widths[i % cols] = Math.max(widths[i % cols], count);
    const row = Math.floor(i / cols);
    heights[row] = Math.max(heights[row], Math.ceil(g.nodes.length / count));
  });
  const sum = (arr: number[]) => arr.reduce((a, b) => a + b, 0);
  const usableWidth = width - 2 * margin - hubSpace - (cols - 1) * gap - cols * 12;
  const usableHeight = height - 2 * margin - (rows - 1) * gap - rows * (header + 6);
  const nodeW = Math.max(56, Math.min(128, Math.floor((usableWidth + cols * gap) / sum(widths)) - gap));
  const nodeH = Math.max(76, Math.min(122, Math.floor((usableHeight + rows * gap) / sum(heights)) - gap));
  const colWidths = widths.map(n => 12 + n * nodeW + (n - 1) * gap);
  const rowHeights = heights.map(n => header + 6 + n * nodeH + (n - 1) * gap);
  const contentH = Math.max(hub ? 302 : 0, sum(rowHeights) + gap * (rows - 1));
  const canvasWidth = 2 * margin + hubSpace + sum(colWidths) + (cols - 1) * gap;
  const canvasHeight = 2 * margin + contentH;
  const packed = groups.map((group, index) => {
    const col = index % cols, row = Math.floor(index / cols);
    const x = margin + hubSpace + sum(colWidths.slice(0, col)) + col * gap;
    const y = margin + sum(rowHeights.slice(0, row)) + row * gap;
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
  return { ...source, groups: packed, allNodes, hub: commander, canvasWidth, canvasHeight };
}

export function studioStage(source: StudioTopologyLayout, width: number, height: number) {
  const scene = pack(source, width, height);
  const { hub, groups, allNodes } = scene;
  const small = source.allNodes.length <= 24 && groups.length && width && height;
  const headingHeight = small ? header : 32;
  const reserved: StudioBox[] = groups.map(g =>
    ({ x: g.x, y: g.y, width: g.width, height: headingHeight }));
  const callouts: (StudioBox & { link: StudioSankeyLink })[] = [];
  if (hub) {
    // Open channel slots directly above and below the Left Commander Card (never occludes nodes).
    const slots = [hub.y - 60, hub.y + hub.height + 12];
    const labeled = scene.links.filter(l => l.label && !l.dashed);
    for (const y of slots) {
      const link = labeled[callouts.length];
      if (!link || y < margin || y + 48 > scene.canvasHeight - margin) continue;
      callouts.push({ link, x: hub.x, y, width: hub.width, height: 48 });
    }
  }
  const route = makeStudioRouter(allNodes, [...reserved, ...callouts]);
  const nodes = new Map<string, StudioCanvasNode>(allNodes.map(n => [n.nodeId, n]));
  const bounds = { width: scene.canvasWidth, height: scene.canvasHeight };

  const links = scene.links.flatMap(link => {
    const from = nodes.get(link.fromNodeId);
    const to = nodes.get(link.toNodeId);
    if (!from || !to) return [];
    // Build obstacle list excluding the two endpoint nodes (and keeping group headers + callouts).
    const nonEndpointObstacles: StudioBox[] = [
      ...allNodes.filter(n => n.nodeId !== from.nodeId && n.nodeId !== to.nodeId),
      ...reserved,
      ...callouts,
    ];
    // 1. Prefer pure silky sweeping cubic Bézier curve whenever obstacle-free!
    const directCubic = tryDirectCubicBezierLink(link, from, to, nonEndpointObstacles, bounds);
    if (directCubic) return [directCubic];
    // 2. Fallback to corridor waypoints smoothed into obstacle-verified cubic Bézier bends.
    const points = route(from, to);
    return points.length ? [studioPath(link, points, nonEndpointObstacles)] : [];
  });
  return { ...scene, links, callouts, headingHeight };
}
