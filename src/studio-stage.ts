import type { StudioCanvasGroup, StudioCanvasNode, StudioSankeyLink, StudioTopologyLayout } from './studio-canvas-model';
import {
  makeStudioRouter,
  studioPath,
  tryDirectCubicBezierLink,
  type SingleSpanCubic,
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
  const labelTop = node.cy + r - 8;
  boxes.push({
    x: node.x - 2,
    y: labelTop,
    width: node.width + 4,
    height: Math.max(24, node.y + node.height - labelTop + 2),
  });
  if (node.height >= 108) {
    boxes.push({
      x: node.x,
      y: node.y,
      width: Math.min(node.width, 48),
      height: 15,
    });
  }
  if (node.artifactBadge) {
    const bw = Math.min(node.width, 76);
    const badgeTop = node.y + (node.height >= 108 ? 14 : 0);
    boxes.push({
      x: Math.max(node.x, node.x + node.width - bw),
      y: badgeTop,
      width: bw,
      height: 22,
    });
  }
  return boxes;
}

const defaultGap = 14;
const margin = 12;
const header = 26;
const minNodeHeight = 76;
const columnsFor = (count: number) => count < 2 ? 1 : count <= 4 ? 2 : 3;
export const studioPortrait = (height: number) => Math.min(62, Math.max(36, height - (height >= 108 ? 54 : 41)));

/**
 * Order specialist groups left-to-right by their actual collaboration DAG depth so primary handoffs
 * flow naturally from Left Commander -> Upstream (Col 0) -> Mid Core (Col 1) -> Downstream / QA (Right)
 * along pure single-span horizontal Bézier S-curves with zero cross-canvas cable bundling!
 */
function orderGroupsByDagFlow(
  source: StudioTopologyLayout,
  cols: number,
  rows: number,
): Array<{ group: StudioCanvasGroup; col: number; row: number }> {
  const { groups, hub, links } = source;
  if (groups.length <= 1 || cols <= 1) {
    return groups.map((group, idx) => ({ group, col: idx % Math.max(1, cols), row: Math.floor(idx / Math.max(1, cols)) }));
  }

  const hubId = hub?.node.nodeId ?? null;
  const nodeToGroup = new Map<string, string>();
  for (const g of groups) {
    for (const n of g.nodes) nodeToGroup.set(n.nodeId, g.id);
  }

  // Aggregate directed group-to-group flow (excluding self-loops and return-to-commander edges)
  const rawPairWeight = new Map<string, number>();
  const hubTargets = new Set<string>();
  for (const l of links) {
    if (l.dashed) continue;
    if (hubId && l.fromNodeId === hubId) {
      const tg = nodeToGroup.get(l.toNodeId);
      if (tg) hubTargets.add(tg);
      continue;
    }
    if (hubId && l.toNodeId === hubId) continue;
    const fg = nodeToGroup.get(l.fromNodeId);
    const tg = nodeToGroup.get(l.toNodeId);
    if (!fg || !tg || fg === tg) continue;
    const k = `${fg}->${tg}`;
    rawPairWeight.set(k, (rawPairWeight.get(k) ?? 0) + l.weight);
  }

  // Keep dominant forward direction for any bidirectional pair so graph is acyclic
  const outgoing = new Map<string, Array<{ to: string; weight: number }>>();
  const incoming = new Map<string, Array<{ from: string; weight: number }>>();
  for (const g of groups) {
    outgoing.set(g.id, []);
    incoming.set(g.id, []);
  }
  const seenUndir = new Set<string>();
  for (const [k, w] of rawPairWeight.entries()) {
    const [a, b] = k.split('->');
    const pairKey = a < b ? `${a}|${b}` : `${b}|${a}`;
    if (seenUndir.has(pairKey)) continue;
    seenUndir.add(pairKey);
    const rev = rawPairWeight.get(`${b}->${a}`) ?? 0;
    const [from, to, weight] = w >= rev ? [a, b, w] : [b, a, rev];
    outgoing.get(from)!.push({ to, weight });
    incoming.get(to)!.push({ from, weight });
  }

  const hasFlow = (id: string) =>
    hubTargets.has(id) || (outgoing.get(id)?.length ?? 0) > 0 || (incoming.get(id)?.length ?? 0) > 0;

  // Compute DAG topological depth (0 = upstream/source, 1 = mid, 2+ = downstream/QA).
  // Groups directly dispatched by the Left Commander are pinned at Layer 0 (breaking any cyclic
  // back-edges from pushing Commander targets away from the Commander!).
  const depth = new Map<string, number>();
  for (const g of groups) {
    if (hasFlow(g.id)) depth.set(g.id, 0);
  }
  for (let iter = 0; iter < groups.length; iter++) {
    let changed = false;
    for (const g of groups) {
      const d = depth.get(g.id);
      if (d === undefined) continue;
      for (const edge of outgoing.get(g.id) ?? []) {
        if (hubTargets.has(edge.to)) continue;
        const nextD = Math.min(cols - 1, d + 1);
        const cur = depth.get(edge.to) ?? 0;
        if (nextD > cur) {
          depth.set(edge.to, nextD);
          changed = true;
        }
      }
    }
    if (!changed) break;
  }

  // Assign active DAG groups first (left-to-right, preserving same-row parent affinity to avoid X-crossings)
  const grid: Array<Array<StudioCanvasGroup | null>> = Array.from({ length: cols }, () =>
    new Array<StudioCanvasGroup | null>(rows).fill(null),
  );
  const placedPos = new Map<string, { col: number; row: number }>();

  const outWeight = (id: string) => (outgoing.get(id) ?? []).reduce((acc, e) => acc + e.weight, 0);
  const inWeight = (id: string) => (incoming.get(id) ?? []).reduce((acc, e) => acc + e.weight, 0);

  const activeGroups = groups
    .filter(g => depth.has(g.id))
    .sort((a, b) => {
      const da = depth.get(a.id)!;
      const db = depth.get(b.id)!;
      if (da !== db) return da - db;
      // Within same layer, hub-dispatched primary groups go first, then stronger flow groups
      const ha = hubTargets.has(a.id) ? 0 : 1;
      const hb = hubTargets.has(b.id) ? 0 : 1;
      if (ha !== hb) return ha - hb;
      const owDiff = outWeight(b.id) - outWeight(a.id);
      if (owDiff !== 0) return owDiff;
      return inWeight(b.id) - inWeight(a.id);
    });

  const placeIntoSlot = (group: StudioCanvasGroup, preferredCol: number, preferredRow: number) => {
    const colOrder = Array.from({ length: cols }, (_, c) => c).sort(
      (a, b) => Math.abs(a - preferredCol) - Math.abs(b - preferredCol) || a - b,
    );
    const rowOrder = Array.from({ length: rows }, (_, r) => r).sort(
      (a, b) => Math.abs(a - preferredRow) - Math.abs(b - preferredRow) || a - b,
    );
    for (const c of colOrder) {
      for (const r of rowOrder) {
        if (!grid[c][r]) {
          grid[c][r] = group;
          placedPos.set(group.id, { col: c, row: r });
          return;
        }
      }
    }
  };

  for (const g of activeGroups) {
    const d = depth.get(g.id) ?? 0;
    // Prefer strongest already-placed upstream parent's row to prevent X-crossings across columns
    const parents = (incoming.get(g.id) ?? [])
      .map(e => ({ pos: placedPos.get(e.from), weight: e.weight }))
      .filter((p): p is { pos: { col: number; row: number }; weight: number } => Boolean(p.pos) && p.pos!.col < cols - 1)
      .sort((a, b) => b.weight - a.weight);
    const prefCol = d === 0
      ? 0
      : parents.length
        ? Math.min(cols - 1, Math.max(...parents.map(p => p.pos.col)) + 1)
        : Math.min(cols - 1, d);
    const prefRow = parents.length ? parents[0].pos.row : (hubTargets.has(g.id) ? 0 : 1);
    placeIntoSlot(g, prefCol, prefRow);
  }

  // Place remaining idle/support groups cleanly into the open slots
  for (const g of groups) {
    if (placedPos.has(g.id)) continue;
    placeIntoSlot(g, cols - 1, 0);
  }

  const out: Array<{ group: StudioCanvasGroup; col: number; row: number }> = [];
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      const g = grid[c][r];
      if (g) out.push({ group: g, col: c, row: r });
    }
  }
  return out;
}

/**
 * Inside each group, place nodes by their cross-group left/right flow role so inter-group S-curves
 * exit and enter cleanly across open column corridors with ZERO sibling obstacles in between:
 *   - Incoming-from-left nodes -> left column (index 0, then 2)
 *   - Outgoing-to-right nodes -> right column (index 1, then 3)
 *   - Relay nodes (both incoming from left & outgoing to right) in a 3-node group -> bottom-center
 *     slot (index 2), which has 100% unobstructed open space on BOTH its left AND its right!
 */
function orderGroupNodesByFlow(
  group: StudioCanvasGroup,
  groupCol: number,
  groupColMap: ReadonlyMap<string, number>,
  nodeToGroup: ReadonlyMap<string, string>,
  links: readonly StudioSankeyLink[],
  hubId: string | null,
): { nodes: StudioCanvasNode[]; hasRelay: boolean } {
  const count = group.nodes.length;
  if (count <= 1) return { nodes: group.nodes, hasRelay: false };

  const inLeft = new Map<string, number>();
  const outRight = new Map<string, number>();
  const intraIn = new Map<string, number>();
  const intraOut = new Map<string, number>();
  for (const n of group.nodes) {
    inLeft.set(n.nodeId, 0);
    outRight.set(n.nodeId, 0);
    intraIn.set(n.nodeId, 0);
    intraOut.set(n.nodeId, 0);
  }
  for (const l of links) {
    if (l.dashed) continue;
    const fromInGroup = inLeft.has(l.fromNodeId);
    const toInGroup = inLeft.has(l.toNodeId);
    if (fromInGroup && toInGroup) {
      intraOut.set(l.fromNodeId, (intraOut.get(l.fromNodeId) ?? 0) + 1);
      intraIn.set(l.toNodeId, (intraIn.get(l.toNodeId) ?? 0) + 1);
      continue;
    }
    if (toInGroup) {
      const fromCol = l.fromNodeId === hubId ? -1 : (groupColMap.get(nodeToGroup.get(l.fromNodeId) ?? '') ?? groupCol);
      if (fromCol < groupCol) inLeft.set(l.toNodeId, (inLeft.get(l.toNodeId) ?? 0) + 1);
    }
    if (fromInGroup) {
      const toCol = l.toNodeId === hubId ? -1 : (groupColMap.get(nodeToGroup.get(l.toNodeId) ?? '') ?? groupCol);
      if (toCol > groupCol) outRight.set(l.fromNodeId, (outRight.get(l.fromNodeId) ?? 0) + 1);
    }
  }

  const relays: StudioCanvasNode[] = [];
  const leftReceivers: StudioCanvasNode[] = [];
  const rightSenders: StudioCanvasNode[] = [];
  const intraTargets: StudioCanvasNode[] = [];
  const neutral: StudioCanvasNode[] = [];

  for (const n of group.nodes) {
    const il = inLeft.get(n.nodeId) ?? 0;
    const or = outRight.get(n.nodeId) ?? 0;
    const ii = intraIn.get(n.nodeId) ?? 0;
    if (il > 0 && or > 0) relays.push(n);
    else if (il > 0) leftReceivers.push(n);
    else if (or > 0) rightSenders.push(n);
    else if (ii > 0) intraTargets.push(n);
    else neutral.push(n);
  }

  const slots = new Array<StudioCanvasNode | null>(count).fill(null);
  const place = (node: StudioCanvasNode, preferredIndices: number[]) => {
    for (const idx of preferredIndices) {
      if (idx >= 0 && idx < count && !slots[idx]) {
        slots[idx] = node;
        return;
      }
    }
    const open = slots.findIndex(s => !s);
    if (open !== -1) slots[open] = node;
  };

  // In a 3-node group (2 top + 1 bottom-center), index 2 has clear space on BOTH left and right!
  // In a 4-node group (2x2), placing a relay at index 2 (bottom-left) leaves both its left edge AND
  // the open bottom corridor free so its cross-column S-curve glides cleanly beneath index 3!
  for (const n of relays) {
    place(n, count === 3 ? [2, 1, 0] : count === 4 ? [2, 0, 1, 3] : [0, 1, 2, 3]);
  }
  // Left-side receivers take index 0 (top-left), then index 2 (bottom-left in 4-node)
  for (const n of leftReceivers) {
    place(n, count === 4 ? [0, 2, 1, 3] : [0, 2, 1]);
  }
  // Right-side senders take index 1 (top-right), then index 3 (bottom-right in 4-node)
  for (const n of rightSenders) {
    place(n, count === 4 ? [1, 3, 0, 2] : [1, 2, 0]);
  }
  // Intra-group targets sit directly to the right of their sender on the SAME inner row
  // so intra-group flow also runs cleanly left -> right as a horizontal S-curve!
  for (const n of intraTargets) {
    const sender = links.find(l => !l.dashed && l.toNodeId === n.nodeId && inLeft.has(l.fromNodeId))?.fromNodeId;
    const senderSlot = sender ? slots.findIndex(s => s?.nodeId === sender) : -1;
    const pref = senderSlot === 0
      ? [1, 3, 2, 0]
      : senderSlot === 2
        ? [3, 1, 2, 0]
        : count === 4
          ? [3, 1, 2, 0]
          : [1, 2, 0];
    place(n, pref);
  }
  for (const n of neutral) {
    place(n, Array.from({ length: count }, (_, i) => i));
  }

  return {
    nodes: slots.filter((n): n is StudioCanvasNode => Boolean(n)),
    hasRelay: relays.length > 0,
  };
}

// Pack specialist groups left-to-right in DAG flow layers with generous deep-space column corridors
// so primary handoffs glide cleanly as pure single-span cubic Bézier S-curves `M x1 y1 C mx y1, mx y2, x2 y2`.
function pack(source: StudioTopologyLayout, width: number, height: number): {
  scene: StudioTopologyLayout;
  cols: number;
  rows: number;
  colGap: number;
  rowGap: number;
  groupColMap: Map<string, number>;
} {
  const { groups, hub } = source;
  if (!groups.length || source.allNodes.length > 24 || !width || !height) {
    return { scene: source, cols: 0, rows: 0, colGap: defaultGap, rowGap: defaultGap, groupColMap: new Map() };
  }
  // A team of peers should occupy the work area, even without a commander.
  // Route real handoffs against the same node bounds as larger teams.
  if (!hub && groups.length === 1 && groups[0].nodes.length > 0 && groups[0].nodes.length <= 6 && width >= 420 && height >= 260) {
    const group = groups[0];
    const count = group.nodes.length;
    const perRow = Math.min(count, width >= 615 ? 3 : 2);
    const lines = Math.ceil(count / perRow);
    const cellW = Math.min(265, Math.floor((width - 2 * margin - 24) / perRow));
    const cellH = Math.min(218, Math.max(150, Math.floor((height - 2 * margin - header - 32) / lines)));
    const groupW = perRow * cellW + 24;
    const groupH = lines * cellH + header + 32;
    const nodes = group.nodes.map((n, i) => {
      const row = Math.floor(i / perRow);
      const onRow = Math.min(perRow, count - row * perRow);
      const cx = margin + (groupW - onRow * cellW) / 2 + (i % perRow + 0.5) * cellW;
      const nodeW = Math.min(184, cellW - 18);
      const y = margin + header + 16 + row * cellH + Math.floor((cellH - 146) / 2);
      return { ...n, x: cx - nodeW / 2, y, width: nodeW, height: 146,
        cx, cy: y + 16 + Math.round(studioPortrait(146) / 2) };
    });
    return {
      scene: { ...source, canvasWidth: groupW + 2 * margin, canvasHeight: groupH + 2 * margin, allNodes: nodes,
        groups: [{ ...group, x: margin, y: margin, width: groupW, height: groupH, nodes }] },
      cols: 1, rows: 1, colGap: defaultGap, rowGap: defaultGap, groupColMap: new Map([[group.id, 0]]),
    };
  }
  // On a portrait cover screen the lead already takes up much of the width.
  // Stack the remaining groups only if every row of people still fits.
  const coverGap = 6;
  const coverFrame = header + 4;
  let stacked = false;
  if (hub && groups.length >= 3 && width < 500 && height > width) {
    const minGroupsHeight = groups.reduce((total, group) => {
      const lines = Math.max(1, Math.ceil(group.nodes.length / columnsFor(group.nodes.length)));
      return total + coverFrame + lines * minNodeHeight + (lines - 1) * coverGap;
    }, 0);
    stacked = minGroupsHeight + 2 * margin + (groups.length - 1) * coverGap <= height;
  }
  const gap = stacked ? coverGap : defaultGap;
  const frame = stacked ? coverFrame : header + 6;
  const cols = groups.length < 3 || stacked ? 1 : Math.min(4, Math.ceil(groups.length / 2));
  const rows = Math.ceil(groups.length / cols);

  // Generous inter-column deep-space corridors on desktop viewports (break the cramped 4x2 brick wall!)
  const spacious = width >= 900 && height >= 480;
  const colGap = !spacious
    ? gap
    : cols <= 2
      ? Math.min(116, Math.max(68, Math.round(width * 0.092)))
      : Math.min(46, Math.max(26, Math.round(width * 0.032)));
  const rowGap = !stacked && rows >= 2 && height >= 500
    ? (height >= 640 ? 86 : 74)
    : gap;
  const hubGap = !spacious
    ? 20
    : cols <= 2
      ? Math.min(56, Math.max(36, Math.round(width * 0.045)))
      : Math.min(44, Math.max(28, Math.round(width * 0.032)));

  const hubWidth = !hub ? 0 : Math.min(204, Math.max(122, Math.floor(width * 0.156)));
  const hubSpace = hub ? hubWidth + hubGap : 0;
  const usableWidth = width - 2 * margin - hubSpace - (cols - 1) * colGap - cols * 12;
  const usableHeight = height - 2 * margin - (rows - 1) * rowGap - rows * frame;
  // A single department can use the full stage. Keep the multi-group grid
  // (and its handoff corridors) intact, and never squeeze names to add a column.
  const memberColumns = (count: number) => {
    const base = columnsFor(count);
    if (groups.length !== 1 || count <= 9) return base;
    const capacity = Math.floor((usableWidth + gap) / (104 + gap));
    const rowsThatFit = Math.max(1, Math.floor((usableHeight + gap) / (minNodeHeight + gap)));
    const preferred = Math.max(Math.ceil(Math.sqrt(count)), Math.ceil(count / rowsThatFit));
    return Math.max(base, Math.min(capacity, preferred, 6));
  };

  // Order groups into DAG left-to-right layers & optimize intra-group node left/right placement
  const dagSlots = orderGroupsByDagFlow(source, cols, rows);
  const groupColMap = new Map<string, number>();
  const nodeToGroup = new Map<string, string>();
  for (const { group, col } of dagSlots) {
    groupColMap.set(group.id, col);
    for (const n of group.nodes) nodeToGroup.set(n.nodeId, group.id);
  }

  const widths = new Array<number>(cols).fill(1);
  const heights = new Array<number>(rows).fill(1);
  for (const { group, col, row } of dagSlots) {
    const count = memberColumns(group.nodes.length);
    widths[col] = Math.max(widths[col], count);
    heights[row] = Math.max(heights[row], Math.ceil(group.nodes.length / count));
  }

  const sum = (arr: number[]) => arr.reduce((a, b) => a + b, 0);
  const nodeW = Math.max(56, Math.min(126, Math.floor((usableWidth + cols * gap) / sum(widths)) - gap));
  const nodeH = Math.max(minNodeHeight, Math.min(122, Math.floor((usableHeight + rows * gap) / sum(heights)) - gap));
  const colWidths = widths.map(n => 12 + n * nodeW + (n - 1) * gap);
  const rowHeights = heights.map(n => frame + n * nodeH + (n - 1) * gap);
  const contentH = Math.max(hub ? 302 : 0, sum(rowHeights) + rowGap * (rows - 1));
  const canvasWidth = 2 * margin + hubSpace + sum(colWidths) + (cols - 1) * colGap;
  const canvasHeight = 2 * margin + contentH;

  const packed = dagSlots.map(({ group, col, row }) => {
    const x = margin + hubSpace + sum(colWidths.slice(0, col)) + col * colGap;
    const y = margin + sum(rowHeights.slice(0, row)) + row * rowGap;
    const groupW = colWidths[col], groupH = rowHeights[row];
    const ordered = orderGroupNodesByFlow(group, col, groupColMap, nodeToGroup, source.links, hub?.node.nodeId ?? null);
    // For a 3-node group in Row 1+ containing a relay (e.g. `通信鸽2号` in 后端架构), place the relay
    // centered on the TOP inner row (facing Commander & open mid-corridor) and the 2 support nodes on bottom!
    const flipRelayToTop = ordered.nodes.length === 3 && row >= 1 && ordered.hasRelay;
    const orderedNodes = flipRelayToTop
      ? [ordered.nodes[2], ordered.nodes[0], ordered.nodes[1]]
      : ordered.nodes;
    const innerCols = memberColumns(orderedNodes.length);
    const innerRows = Math.ceil(orderedNodes.length / innerCols);
    const nodes = orderedNodes.map((n, i) => {
      const r = flipRelayToTop ? (i === 0 ? 0 : 1) : Math.floor(i / innerCols);
      const colInRow = flipRelayToTop ? (i === 0 ? 0 : i - 1) : i % innerCols;
      const items = flipRelayToTop
        ? (r === 0 ? 1 : 2)
        : Math.min(innerCols, orderedNodes.length - r * innerCols);
      const nx = x + Math.floor((groupW - items * nodeW - (items - 1) * gap) / 2) + colInRow * (nodeW + gap);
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
    // Align with the first row so its handoff can clear names and headers.
    const y = stacked ? margin : margin + Math.floor((contentH - 302) / 2);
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
    groupColMap,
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

  const horizontalCorridors: number[] = [];
  const verticalCorridors: number[] = [];
  const nodes = new Map<string, StudioCanvasNode>(allNodes.map(n => [n.nodeId, n]));

  if (groups.length > 0 && rows >= 2 && cols >= 1) {
    const row0Groups = groups.filter(g => g.y <= margin + 2);
    const row1Groups = groups.filter(g => g.y > margin + 2);
    if (row0Groups.length && row1Groups.length) {
      const row0Bottom = Math.max(...row0Groups.map(g => g.y + g.height));
      const row1Top = Math.min(...row1Groups.map(g => g.y));
      const corridorH = row1Top - row0Bottom;
      const corridorMidY = Math.round((row0Bottom + row1Top) / 2);

      horizontalCorridors.push(corridorMidY);
      if (corridorH >= 64) {
        horizontalCorridors.push(row0Bottom + 4, row1Top - 4, row0Bottom + 12, row1Top - 12);
      }

      // Place floating handoff toast & real-artifact preview card gracefully in open pockets
      // aligned naturally beside their own bound S-curve flow (zero collision with arcs or nodes!)
      if (corridorH >= 68 && (resolvedToastLink || wantPreviewCard)) {
        const areaLeft = Math.min(...groups.map(g => g.x));
        const areaRight = Math.max(...groups.map(g => g.x + g.width));
        const areaW = areaRight - areaLeft;

        if (resolvedToastLink) {
          const toastW = Math.min(216, Math.max(168, Math.round(areaW * 0.24)));
          const toastH = 44;
          const fromN = nodes.get(resolvedToastLink.fromNodeId);
          const toN = nodes.get(resolvedToastLink.toNodeId);
          const idealX = fromN && toN
            ? Math.round((fromN.cx + toN.cx) / 2 - toastW / 2)
            : Math.round(areaLeft + areaW * 0.08);
          const toastX = Math.max(areaLeft + 6, Math.min(Math.round(areaLeft + areaW * 0.34) - toastW / 2, idealX));
          const toastY = Math.round(row0Bottom + (corridorH - toastH) / 2);
          if (toastX + toastW <= areaRight - 8) {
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

        if (wantPreviewCard) {
          const previewW = Math.min(258, Math.max(200, Math.round(areaW * 0.28)));
          const previewH = corridorH >= 80 ? 64 : 58;
          const pFrom = resolvedPreviewLink ? nodes.get(resolvedPreviewLink.fromNodeId) : null;
          const pTo = resolvedPreviewLink ? nodes.get(resolvedPreviewLink.toNodeId) : null;
          const idealPX = pFrom && pTo
            ? Math.round((pFrom.cx + pTo.cx) / 2 - previewW / 2)
            : Math.round(areaLeft + areaW * 0.56);
          const minPX = callouts.length ? callouts[0].x + callouts[0].width + 28 : areaLeft + 8;
          const previewX = Math.max(minPX, Math.min(areaRight - previewW - 6, idealPX));
          const previewY = Math.round(row0Bottom + (corridorH - previewH) / 2);
          if (previewX + previewW <= areaRight - 4) {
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
    }

    if (hub) {
      const col0Left = Math.min(...groups.map(g => g.x));
      verticalCorridors.push(Math.round((hub.x + hub.width + col0Left) / 2));
    }
    const distinctCols = [...new Set(groups.map(g => g.x))].sort((a, b) => a - b);
    for (let c = 0; c < distinctCols.length - 1; c++) {
      const leftColRight = Math.max(...groups.filter(g => g.x === distinctCols[c]).map(g => g.x + g.width));
      const rightColLeft = distinctCols[c + 1];
      if (rightColLeft > leftColRight) {
        verticalCorridors.push(Math.round((leftColRight + rightColLeft) / 2));
      }
    }
  }

  // Fallback for compact viewports (< 500px height or single-row layout)
  if (callouts.length === 0 && hub) {
    // The first slot moves below a top-aligned lead on a cover screen.
    const below = hub.y + hub.height + 12;
    const toastBelow = cols === 1 && rows >= 3 && Boolean(resolvedToastLink);
    const slots = [
      { y: toastBelow ? below : hub.y - 60, link: resolvedToastLink, kind: 'toast' as const },
      { y: toastBelow ? below + 60 : below, link: resolvedPreviewLink, kind: 'preview' as const },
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

  const corridors: StudioCorridors = {
    horizontal: horizontalCorridors,
    vertical: verticalCorridors,
  };

  const route = makeStudioRouter(allNodes, [...reserved, ...callouts]);
  const bounds = { width: scene.canvasWidth, height: scene.canvasHeight };

  const existingPrimaryCubics: SingleSpanCubic[] = [];
  // Route primary forward edges in top-to-bottom target order per source so ports fan out monotonically
  const orderedLinks = [...scene.links].sort((a, b) => {
    const fa = nodes.get(a.fromNodeId);
    const fb = nodes.get(b.fromNodeId);
    const ta = nodes.get(a.toNodeId);
    const tb = nodes.get(b.toNodeId);
    const cmdDiff = (fa?.isCommander ? 0 : 1) - (fb?.isCommander ? 0 : 1);
    if (cmdDiff !== 0) return cmdDiff;
    const xDiff = (fa?.cx ?? 0) - (fb?.cx ?? 0);
    if (Math.abs(xDiff) > 4) return xDiff;
    return (ta?.cy ?? 0) - (tb?.cy ?? 0);
  });

  const links = orderedLinks.flatMap((link, edgeIndex) => {
    const from = nodes.get(link.fromNodeId);
    const to = nodes.get(link.toNodeId);
    if (!from || !to) return [];
    const nonEndpointObstacles: StudioBox[] = [
      ...allNodes.filter(n => n.nodeId !== from.nodeId && n.nodeId !== to.nodeId),
      ...endpointKeepoutBoxes(from),
      ...endpointKeepoutBoxes(to),
      ...reserved,
      ...callouts,
    ];
    // 1. Prefer literal design-spec midpoint S-curve `M x1 y1 C mx y1, mx y2, x2 y2` with 0 crossings!
    const directCubic = tryDirectCubicBezierLink(
      link,
      from,
      to,
      nonEndpointObstacles,
      bounds,
      corridors,
      edgeIndex,
      existingPrimaryCubics,
    );
    if (directCubic) return [small ? directCubic : { ...directCubic, secondary: false }];
    // 2. Fallback to collision-free G1-smooth corridor path:
    // On small DAG workspaces (<= 24 nodes, MES / ANet), ALWAYS mark secondary (hidden in default view,
    // revealed on node selection) so default canvas stays 100% pure single-span midpoint S-curves.
    // On large (> 24 nodes) explicit "Full Graph" tab, keep all routed edges visible (`!small`).
    const points = route(from, to);
    if (!points.length) return [];
    return [studioPath(link, points, nonEndpointObstacles, Boolean(small))];
  });
  return { ...scene, links, callouts, headingHeight, rowGap };
}
