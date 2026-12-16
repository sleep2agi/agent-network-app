// #6349 — Pure single-span horizontal cubic Bézier S-curve routing (`M x1 y1 C mx y1, mx y2, x2 y2`)
// aligned 1:1 with spec1_mes_dropdown.html / spec2_anet_org.html.
// Eliminates multi-segment central cable trunks & U-pipes while keeping strict 0 obstacle/text crossings
// and exact G1 tangent continuity on any dense-graph fallback.
import type { StudioCanvasNode, StudioSankeyLink } from './studio-canvas-model';

export interface StudioBox { x: number; y: number; width: number; height: number }
export interface StudioPoint { x: number; y: number }
export interface StudioCorridors {
  horizontal: number[];
  vertical: number[];
}
export interface SingleSpanCubic {
  p0: StudioPoint;
  c1: StudioPoint;
  c2: StudioPoint;
  p1: StudioPoint;
  fromId: string;
  toId: string;
}

const clearance = 8;
const distance = (a: StudioPoint, b: StudioPoint) => Math.abs(a.x - b.x) + Math.abs(a.y - b.y);
const distinct = (values: number[]) => [...new Set(values)].sort((a, b) => a - b);

function pointHitsBox(px: number, py: number, b: StudioBox, pad: number): boolean {
  return px >= b.x - pad && px <= b.x + b.width + pad && py >= b.y - pad && py <= b.y + b.height + pad;
}

function cubicPoint(p0: StudioPoint, c1: StudioPoint, c2: StudioPoint, p1: StudioPoint, t: number): StudioPoint {
  const u = 1 - t;
  const tt = t * t;
  const uu = u * u;
  const uuu = uu * u;
  const ttt = tt * t;
  return {
    x: uuu * p0.x + 3 * uu * t * c1.x + 3 * u * tt * c2.x + ttt * p1.x,
    y: uuu * p0.y + 3 * uu * t * c1.y + 3 * u * tt * c2.y + ttt * p1.y,
  };
}

function segmentsIntersectPoint(
  a1: StudioPoint,
  a2: StudioPoint,
  b1: StudioPoint,
  b2: StudioPoint,
): StudioPoint | null {
  const rX = a2.x - a1.x;
  const rY = a2.y - a1.y;
  const sX = b2.x - b1.x;
  const sY = b2.y - b1.y;
  const denom = rX * sY - rY * sX;
  if (Math.abs(denom) < 1e-6) return null;
  const qpX = b1.x - a1.x;
  const qpY = b1.y - a1.y;
  const t = (qpX * sY - qpY * sX) / denom;
  const u = (qpX * rY - qpY * rX) / denom;
  if (t >= 0 && t <= 1 && u >= 0 && u <= 1) {
    return { x: a1.x + t * rX, y: a1.y + t * rY };
  }
  return null;
}

/**
 * Exact pairwise interior intersection check between two single-span cubic Bézier curves.
 * Ignores only coincidences within 8px of an actual shared endpoint (same from/to node);
 * any interior crossing (including crossings outside a shared port) returns `true`.
 */
export function cubicsIntersectInterior(a: SingleSpanCubic, b: SingleSpanCubic, steps = 40): boolean {
  const aMinX = Math.min(a.p0.x, a.c1.x, a.c2.x, a.p1.x);
  const aMaxX = Math.max(a.p0.x, a.c1.x, a.c2.x, a.p1.x);
  const bMinX = Math.min(b.p0.x, b.c1.x, b.c2.x, b.p1.x);
  const bMaxX = Math.max(b.p0.x, b.c1.x, b.c2.x, b.p1.x);
  if (aMaxX < bMinX - 1 || bMaxX < aMinX - 1) return false;
  const aMinY = Math.min(a.p0.y, a.c1.y, a.c2.y, a.p1.y);
  const aMaxY = Math.max(a.p0.y, a.c1.y, a.c2.y, a.p1.y);
  const bMinY = Math.min(b.p0.y, b.c1.y, b.c2.y, b.p1.y);
  const bMaxY = Math.max(b.p0.y, b.c1.y, b.c2.y, b.p1.y);
  if (aMaxY < bMinY - 1 || bMaxY < aMinY - 1) return false;

  const sharedEndpoints: StudioPoint[] = [];
  if (a.fromId === b.fromId) sharedEndpoints.push(a.p0, b.p0);
  if (a.fromId === b.toId) sharedEndpoints.push(a.p0, b.p1);
  if (a.toId === b.fromId) sharedEndpoints.push(a.p1, b.p0);
  if (a.toId === b.toId) sharedEndpoints.push(a.p1, b.p1);

  const ptsA: StudioPoint[] = [];
  const ptsB: StudioPoint[] = [];
  for (let i = 0; i <= steps; i++) {
    const t = i / steps;
    ptsA.push(cubicPoint(a.p0, a.c1, a.c2, a.p1, t));
    ptsB.push(cubicPoint(b.p0, b.c1, b.c2, b.p1, t));
  }

  for (let i = 0; i < steps; i++) {
    const a1 = ptsA[i];
    const a2 = ptsA[i + 1];
    for (let j = 0; j < steps; j++) {
      const hit = segmentsIntersectPoint(a1, a2, ptsB[j], ptsB[j + 1]);
      if (!hit) continue;
      const nearShared = sharedEndpoints.some(sp => Math.hypot(hit.x - sp.x, hit.y - sp.y) <= 8);
      if (!nearShared) return true;
    }
  }
  return false;
}

/**
 * Verify a rendered SVG path string is strictly the design spec's monotonic midpoint S-curve:
 * `M x1 y1 C mx y1, mx y2, x2 y2` with `x1 < x2`, single `C`, zero `L`, and monotonic `y` in `[min(y1,y2), max(y1,y2)]`.
 */
export function isStrictMidpointHorizontalSCurve(pathD: string): boolean {
  const m = pathD.trim().match(
    /^M\s*(-?\d+(?:\.\d+)?)\s+(-?\d+(?:\.\d+)?)\s+C\s*(-?\d+(?:\.\d+)?)\s+(-?\d+(?:\.\d+)?),?\s*(-?\d+(?:\.\d+)?)\s+(-?\d+(?:\.\d+)?),?\s*(-?\d+(?:\.\d+)?)\s+(-?\d+(?:\.\d+)?)$/,
  );
  if (!m) return false;
  const [, x1s, y1s, cx1s, cy1s, cx2s, cy2s, x2s, y2s] = m;
  const x1 = Number(x1s), y1 = Number(y1s);
  const cx1 = Number(cx1s), cy1 = Number(cy1s);
  const cx2 = Number(cx2s), cy2 = Number(cy2s);
  const x2 = Number(x2s), y2 = Number(y2s);
  if (!(x2 > x1 + 4)) return false;
  const mx = (x1 + x2) / 2;
  return (
    Math.abs(cx1 - mx) <= 0.35
    && Math.abs(cx2 - mx) <= 0.35
    && Math.abs(cy1 - y1) <= 0.35
    && Math.abs(cy2 - y2) <= 0.35
  );
}

function cubicHitsObstacles(
  p0: StudioPoint,
  c1: StudioPoint,
  c2: StudioPoint,
  p1: StudioPoint,
  obstacles: readonly StudioBox[],
  pad: number,
  bounds?: { width: number; height: number },
): boolean {
  const approxLen = Math.hypot(c1.x - p0.x, c1.y - p0.y)
    + Math.hypot(c2.x - c1.x, c2.y - c1.y)
    + Math.hypot(p1.x - c2.x, p1.y - c2.y);
  const steps = Math.max(28, Math.min(260, Math.ceil(approxLen / 2)));
  for (let i = 1; i < steps; i++) {
    const pt = cubicPoint(p0, c1, c2, p1, i / steps);
    if (bounds && (pt.x < 4 || pt.y < 4 || pt.x > bounds.width - 4 || pt.y > bounds.height - 4)) {
      return true;
    }
    for (let j = 0; j < obstacles.length; j++) {
      if (pointHitsBox(pt.x, pt.y, obstacles[j], pad)) return true;
    }
  }
  return false;
}

function segmentHitsObstacles(
  a: StudioPoint,
  b: StudioPoint,
  obstacles: readonly StudioBox[],
  pad: number,
): boolean {
  const len = Math.hypot(b.x - a.x, b.y - a.y);
  const steps = Math.max(8, Math.min(180, Math.ceil(len / 2)));
  for (let i = 1; i < steps; i++) {
    const t = i / steps;
    const px = a.x + (b.x - a.x) * t;
    const py = a.y + (b.y - a.y) * t;
    for (let j = 0; j < obstacles.length; j++) {
      if (pointHitsBox(px, py, obstacles[j], pad)) return true;
    }
  }
  return false;
}

function buildArrowPolygon(end: StudioPoint, tangentFrom: StudioPoint): string {
  const vx = end.x - tangentFrom.x;
  const vy = end.y - tangentFrom.y;
  const mag = Math.hypot(vx, vy) || 1;
  const ux = vx / mag;
  const uy = vy / mag;
  const px = -uy;
  const py = ux;
  const len = 6.2;
  const halfW = 3.2;
  const bx = end.x - ux * len;
  const by = end.y - uy * len;
  const f = (n: number) => Number(n.toFixed(1));
  return `${f(end.x)},${f(end.y)} ${f(bx + px * halfW)},${f(by + py * halfW)} ${f(bx + ux * 1.4)},${f(by + uy * 1.4)} ${f(bx - px * halfW)},${f(by - py * halfW)}`;
}

function ringRadius(n: StudioCanvasNode): number {
  return n.isCommander ? n.width / 2 + 4 : Math.min(n.width / 2 - 2, n.height < 108 ? 24 : 33);
}

function endpointAnchor(n: StudioCanvasNode, side: -1 | 1, yOffset = 0): StudioPoint {
  const r = ringRadius(n);
  if (n.isCommander) {
    return { x: n.cx + side * r, y: n.cy + yOffset };
  }
  // When a node carries a top-right artifact badge (e.g. `#2138`), bias its right-side
  // ring anchor slightly downward so horizontal single-span S-curves exit cleanly below the pill!
  const badgeShift = side === 1 && n.artifactBadge ? 7 : 0;
  const dy = Math.max(-r * 0.42, Math.min(r * 0.36, yOffset + badgeShift));
  const dx = Math.sqrt(Math.max(16, r * r - dy * dy));
  return { x: n.cx + side * dx, y: n.cy + dy };
}

/**
 * Visibility corridor router used strictly as a dense-graph / reverse-link fallback when
 * a pure single-span S-curve cannot clear intermediate obstacle nodes.
 */
export function makeStudioRouter(nodes: StudioCanvasNode[], reserved: StudioBox[]) {
  const boxes = [...nodes, ...reserved];
  const xs = distinct(boxes.flatMap(b => [b.x - clearance, b.x + b.width / 2, b.x + b.width + clearance]));
  const ys = distinct(boxes.flatMap(b => [b.y - clearance, b.y + b.height / 2, b.y + b.height + clearance])
    .concat(nodes.map(n => n.cy)));
  const cols = xs.length;
  const size = cols * ys.length;
  const solid = new Uint8Array(size);
  const used = new Uint8Array(size);
  const index = (x: number, y: number) => ys.indexOf(y) * cols + xs.indexOf(x);
  const point = (id: number) => ({ x: xs[id % cols], y: ys[Math.floor(id / cols)] });
  for (const b of boxes) {
    const x1 = xs.indexOf(b.x - clearance);
    const x2 = xs.indexOf(b.x + b.width + clearance);
    const y1 = ys.indexOf(b.y - clearance);
    const y2 = ys.indexOf(b.y + b.height + clearance);
    for (let y = y1 + 1; y < y2; y++) solid.fill(1, y * cols + x1 + 1, y * cols + x2);
  }
  function ports(node: StudioCanvasNode) {
    const left = index(node.x - clearance, node.cy);
    const right = index(node.x + node.width + clearance, node.cy);
    return (node.isCommander ? [right] : [left, right]).filter(i => !solid[i]);
  }
  return (from: StudioCanvasNode, to: StudioCanvasNode): StudioPoint[] => {
    const targets = ports(to);
    const cost = new Float64Array(size).fill(Infinity);
    const previous = new Int32Array(size).fill(-1);
    const queue: { id: number; priority: number; cost: number }[] = [];
    function offer(id: number, parent: number, next: number) {
      if (solid[id] || next >= cost[id]) return;
      previous[id] = parent;
      cost[id] = next;
      const here = point(id);
      const priority = next + Math.min(...targets.map(t => distance(here, point(t))));
      let l = 0, r = queue.length;
      while (l < r) {
        const m = (l + r) >>> 1;
        if (queue[m].priority > priority) l = m + 1;
        else r = m;
      }
      queue.splice(l, 0, { id, priority, cost: next });
    }
    for (const id of ports(from)) offer(id, -1, 0);
    while (queue.length) {
      const current = queue.pop()!;
      const i = current.id;
      if (cost[i] !== current.cost) continue;
      if (targets.includes(i)) {
        const trail: StudioPoint[] = [];
        for (let j = i; j !== -1; j = previous[j]) {
          used[j] = Math.min(8, used[j] + 1);
          trail.push(point(j));
        }
        trail.reverse();
        const end = (n: StudioCanvasNode, port: StudioPoint) => endpointAnchor(n, port.x < n.cx ? -1 : 1);
        trail.unshift(end(from, trail[0]));
        trail.push(end(to, trail[trail.length - 1]));
        return trail.filter((p, j, a) => j === 0 || j === a.length - 1 ||
          (a[j - 1].x !== a[j + 1].x && a[j - 1].y !== a[j + 1].y));
      }
      const visit = (j: number) => {
        if (solid[j]) return;
        const incoming = previous[i] === -1 ? 1 : Math.abs(i - previous[i]);
        const turn = incoming !== Math.abs(j - i) ? 20 : 0;
        const segment = distance(point(i), point(j));
        const row = Math.floor(j / cols);
        const perimeterPenalty = (row === 0 || row === ys.length - 1) ? 55 : 0;
        offer(j, i, cost[i] + segment + turn + perimeterPenalty + Math.min(18, segment) * used[j] * 0.95);
      };
      if (i % cols) visit(i - 1);
      if (i % cols < cols - 1) visit(i + 1);
      if (i >= cols) visit(i - cols);
      if (i + cols < size) visit(i + cols);
    }
    return [];
  };
}

/**
 * Route an edge strictly preferring the original design spec's pure single-span horizontal
 * midpoint cubic Bézier S-curve: `M x1 y1 C mx y1, mx y2, x2 y2` (`mx = (x1 + x2) / 2`, `x1 < x2`).
 *
 * ONLY exact collision-free, crossing-free forward midpoint S-curves are marked primary (`secondary: false`).
 * Any reverse, return-to-commander, bent, or 2-span fallback edge is strictly marked `secondary: true`
 * so the default canvas stays 100% monotonic, unobstructed, and crossing-free.
 */
export function tryDirectCubicBezierLink(
  link: StudioSankeyLink,
  from: StudioCanvasNode,
  to: StudioCanvasNode,
  allObstacles: readonly StudioBox[],
  bounds?: { width: number; height: number },
  corridors?: StudioCorridors,
  edgeIndex = 0,
  existingPrimaryCubics?: SingleSpanCubic[],
): StudioSankeyLink | null {
  const isForward = to.cx > from.cx + 8 && !to.isCommander;
  const forward = to.cx >= from.cx;
  const pad = Math.max(2.4, Math.min(3.8, link.strokeWidth * 0.5 + 1.4));
  const f = (n: number) => Number(n.toFixed(1));
  const xy = (p: StudioPoint) => `${f(p.x)} ${f(p.y)}`;

  const spreadSeq = [0, -7, 7, -14, 14, -20, 20];
  const edgeOffset = spreadSeq[edgeIndex % spreadSeq.length];

  // Tier 1A (THE ONLY PRIMARY TIER): Literal design-spec midpoint S-curve `M x1 y1 C mx y1, mx y2, x2 y2`
  // with strictly monotonic X (`x1 < x2`), monotonic Y in `[min(y1,y2), max(y1,y2)]`, 0 obstacle hits,
  // and 0 pairwise interior crossings against all already-accepted primary curves!
  if (isForward) {
    const startPorts: StudioPoint[] = [];
    if (from.isCommander) {
      const minY = from.y + 14;
      const maxY = from.y + from.height - 14;
      const idealY = Math.max(minY, Math.min(maxY, to.cy));
      const portX = from.x + from.width + 4;
      for (const dy of [0, 12, -12, 24, -24, 36, -36, 48, -48]) {
        const y = Math.max(minY, Math.min(maxY, idealY + dy));
        if (!startPorts.some(p => Math.abs(p.y - y) < 2)) {
          startPorts.push({ x: portX, y });
        }
      }
    } else {
      for (const dy of [0, 4, -4, 8, -8]) {
        startPorts.push(endpointAnchor(from, 1, dy));
      }
    }

    const endPorts: StudioPoint[] = [0, 4, -4, 8, -8].map(dy => endpointAnchor(to, -1, dy));

    for (const p0 of startPorts) {
      for (const p1 of endPorts) {
        if (p1.x <= p0.x + 12) continue;
        const mx = (p0.x + p1.x) / 2;
        const c1: StudioPoint = { x: mx, y: p0.y };
        const c2: StudioPoint = { x: mx, y: p1.y };
        if (cubicHitsObstacles(p0, c1, c2, p1, allObstacles, pad, bounds)) continue;
        const cand: SingleSpanCubic = { p0, c1, c2, p1, fromId: from.nodeId, toId: to.nodeId };
        if (existingPrimaryCubics?.some(ex => cubicsIntersectInterior(cand, ex))) continue;
        existingPrimaryCubics?.push(cand);
        const b1 = cubicPoint(p0, c1, c2, p1, 0.36);
        const b2 = cubicPoint(p0, c1, c2, p1, 0.68);
        const nearEnd = cubicPoint(p0, c1, c2, p1, 0.94);
        return {
          ...link,
          pathD: `M ${xy(p0)} C ${xy(c1)}, ${xy(c2)}, ${xy(p1)}`,
          midX: f(b1.x),
          midY: f(b1.y),
          bead2X: f(b2.x),
          bead2Y: f(b2.y),
          arrowPoints: buildArrowPolygon(p1, nearEnd),
          secondary: false,
        };
      }
    }
  }

  // Secondary-only smooth fallback (never rendered in default unselected view; revealed only on node selection!)
  const cmdYOffset = from.isCommander
    ? Math.max(-36, Math.min(36, (to.cy - from.cy) * 0.22 + edgeOffset * 0.35))
    : 0;
  const p0Primary = endpointAnchor(from, from.isCommander ? 1 : forward ? 1 : -1, cmdYOffset);
  const p1Primary = endpointAnchor(to, to.isCommander ? 1 : forward ? -1 : 1, 0);
  const dir0Primary = from.isCommander ? 1 : forward ? 1 : -1;
  const dir1Primary = to.isCommander ? 1 : forward ? -1 : 1;

  const portPairs: Array<[StudioPoint, StudioPoint, number, number]> = [
    [p0Primary, p1Primary, dir0Primary, dir1Primary],
    [
      endpointAnchor(from, from.isCommander ? 1 : forward ? -1 : 1, cmdYOffset),
      endpointAnchor(to, to.isCommander ? 1 : forward ? 1 : -1, 0),
      from.isCommander ? 1 : forward ? -1 : 1,
      to.isCommander ? 1 : forward ? 1 : -1,
    ],
  ];

  const hLanes: number[] = [];
  if (corridors?.horizontal.length) {
    for (const y of corridors.horizontal) hLanes.push(y + edgeOffset * 0.5, y);
  } else if (bounds) {
    hLanes.push(Math.round(bounds.height * 0.5) + edgeOffset * 0.5, Math.round(bounds.height * 0.5));
  }

  for (const [p0, p1, dir0, dir1] of portPairs) {
    const absDx = Math.abs(p1.x - p0.x);
    const pull = Math.max(44, Math.min(220, absDx * 0.48));
    const candidates: Array<[StudioPoint, StudioPoint]> = [];

    for (const bend of [0, -24, 24, -48, 48, -76, 76, -108, 108, -142, 142]) {
      candidates.push([
        { x: p0.x + dir0 * pull, y: p0.y + bend },
        { x: p1.x + dir1 * pull, y: p1.y + bend },
      ]);
    }
    for (const laneY of hLanes.slice(0, 4)) {
      const riverPull = Math.max(44, absDx * 0.42);
      candidates.push([
        { x: p0.x + dir0 * riverPull, y: laneY },
        { x: p1.x + dir1 * riverPull, y: laneY },
      ]);
    }

    for (const [c1, c2] of candidates) {
      if (!cubicHitsObstacles(p0, c1, c2, p1, allObstacles, pad, bounds)) {
        const b1 = cubicPoint(p0, c1, c2, p1, 0.36);
        const b2 = cubicPoint(p0, c1, c2, p1, 0.68);
        const nearEnd = cubicPoint(p0, c1, c2, p1, 0.94);
        return {
          ...link,
          pathD: `M ${xy(p0)} C ${xy(c1)}, ${xy(c2)}, ${xy(p1)}`,
          midX: f(b1.x),
          midY: f(b1.y),
          bead2X: f(b2.x),
          bead2Y: f(b2.y),
          arrowPoints: buildArrowPolygon(p1, nearEnd),
          secondary: true,
        };
      }
    }
  }

  // Tier 2 (focus-only secondary fallback): G1-continuous 2-span curve
  for (const [p0, p1, dir0, dir1] of portPairs) {
    const spanDir = p1.x >= p0.x ? 1 : -1;
    const dx = Math.abs(p1.x - p0.x);
    for (const laneY of hLanes.slice(0, 5)) {
      if (bounds && (laneY < 10 || laneY > bounds.height - 10)) continue;
      const fracs = dx > 120 ? [0.5, 0.35, 0.65] : [0.5];
      for (const frac of fracs) {
        const pMid: StudioPoint = { x: p0.x + (p1.x - p0.x) * frac, y: laneY };
        const dist1 = Math.max(30, Math.abs(pMid.x - p0.x));
        const dist2 = Math.max(30, Math.abs(p1.x - pMid.x));
        const c1: StudioPoint = {
          x: p0.x + dir0 * Math.min(96, Math.max(30, dist1 * 0.45)),
          y: p0.y + (laneY - p0.y) * 0.24,
        };
        const c2: StudioPoint = {
          x: pMid.x - spanDir * Math.min(110, Math.max(28, dist1 * 0.45)),
          y: laneY,
        };
        const c3: StudioPoint = {
          x: pMid.x + spanDir * Math.min(110, Math.max(28, dist2 * 0.45)),
          y: laneY,
        };
        const c4: StudioPoint = {
          x: p1.x + dir1 * Math.min(96, Math.max(30, dist2 * 0.45)),
          y: p1.y + (laneY - p1.y) * 0.24,
        };
        if (
          !cubicHitsObstacles(p0, c1, c2, pMid, allObstacles, pad, bounds)
          && !cubicHitsObstacles(pMid, c3, c4, p1, allObstacles, pad, bounds)
        ) {
          const nearEnd = cubicPoint(pMid, c3, c4, p1, 0.94);
          return {
            ...link,
            pathD: `M ${xy(p0)} C ${xy(c1)}, ${xy(c2)}, ${xy(pMid)} C ${xy(c3)}, ${xy(c4)}, ${xy(p1)}`,
            midX: f(pMid.x),
            midY: f(pMid.y),
            arrowPoints: buildArrowPolygon(p1, nearEnd),
            secondary: true,
          };
        }
      }
    }
  }

  return null;
}

/**
 * Convert a collision-free corridor polyline into a non-degenerate G1-continuous smooth curve
 * (strictly ZERO 90° corners!). Used only for dense-graph / reverse-edge fallbacks.
 */
export function studioPath(
  link: StudioSankeyLink,
  points: StudioPoint[],
  obstacles: readonly StudioBox[] = [],
  secondaryFallback = false,
): StudioSankeyLink {
  const f = (n: number) => Number(n.toFixed(1));
  const xy = (p: StudioPoint) => `${f(p.x)} ${f(p.y)}`;
  if (points.length < 2) return link;

  const pad = Math.max(2.5, link.strokeWidth * 0.45 + 1.5);

  if (points.length >= 3 && points.length <= 6 && obstacles.length > 0) {
    const p0 = points[0];
    const pEnd = points[points.length - 1];
    const midIdx = Math.floor(points.length / 2);
    const pMid = points[midIdx];
    const span1C1 = { x: p0.x + (pMid.x - p0.x) * 0.55, y: p0.y };
    const span1C2 = { x: pMid.x - (pMid.x - p0.x) * 0.35, y: pMid.y };
    const span2C1 = { x: pMid.x + (pEnd.x - pMid.x) * 0.35, y: pMid.y };
    const span2C2 = { x: pEnd.x - (pEnd.x - pMid.x) * 0.55, y: pEnd.y };
    if (
      (pMid.x - p0.x) * (pEnd.x - pMid.x) > 0
      && !cubicHitsObstacles(p0, span1C1, span1C2, pMid, obstacles, pad)
      && !cubicHitsObstacles(pMid, span2C1, span2C2, pEnd, obstacles, pad)
    ) {
      const nearEnd = cubicPoint(pMid, span2C1, span2C2, pEnd, 0.94);
      const pathD = `M ${xy(p0)} C ${xy(span1C1)}, ${xy(span1C2)}, ${xy(pMid)} C ${xy(span2C1)}, ${xy(span2C2)}, ${xy(pEnd)}`;
      return {
        ...link,
        pathD,
        midX: f(pMid.x),
        midY: f(pMid.y),
        arrowPoints: buildArrowPolygon(pEnd, nearEnd),
        secondary: secondaryFallback,
      };
    }
  }

  if (points.length === 2) {
    const [a, b] = points;
    const mx = (a.x + b.x) / 2;
    const c1 = { x: mx, y: a.y };
    const c2 = { x: mx, y: b.y };
    const mid = cubicPoint(a, c1, c2, b, 0.5);
    const nearEnd = cubicPoint(a, c1, c2, b, 0.94);
    return {
      ...link,
      pathD: `M ${xy(a)} C ${xy(c1)}, ${xy(c2)}, ${xy(b)}`,
      midX: f(mid.x),
      midY: f(mid.y),
      arrowPoints: buildArrowPolygon(b, nearEnd),
      secondary: secondaryFallback,
    };
  }

  let pathD = `M ${xy(points[0])}`;
  let longest = 0;
  let midX = (points[0].x + points[1].x) / 2;
  let midY = (points[0].y + points[1].y) / 2;
  let prevAnchor = points[0];
  const strictPad = Math.max(1.2, link.strokeWidth * 0.5);

  for (let i = 1; i < points.length; i++) {
    const b = points[i];
    const c = points[i + 1];
    const availIn = Math.hypot(b.x - prevAnchor.x, b.y - prevAnchor.y);

    if (!c) {
      if (availIn > longest) {
        longest = availIn;
        midX = (prevAnchor.x + b.x) / 2;
        midY = (prevAnchor.y + b.y) / 2;
      }
      if (availIn > 0.5) pathD += ` L ${xy(b)}`;
      break;
    }

    const nextLen = Math.hypot(c.x - b.x, c.y - b.y);
    const uxIn = (prevAnchor.x - b.x) / (availIn || 1);
    const uyIn = (prevAnchor.y - b.y) / (availIn || 1);
    const uxOut = (c.x - b.x) / (nextLen || 1);
    const uyOut = (c.y - b.y) / (nextLen || 1);

    const maxRIn = i === 1 ? availIn * 0.9 : availIn * 0.48;
    const maxROut = i === points.length - 2 ? nextLen * 0.9 : nextLen * 0.48;
    const targetPairs: Array<[number, number]> = [
      [Math.min(56, maxRIn), Math.min(56, maxROut)],
      [Math.min(36, maxRIn), Math.min(36, maxROut)],
      [Math.min(24, maxRIn), Math.min(24, maxROut)],
      [Math.min(16, maxRIn), Math.min(28, maxROut)],
      [Math.min(12, maxRIn), Math.min(22, maxROut)],
      [Math.min(8, maxRIn), Math.min(16, maxROut)],
      [Math.min(6, maxRIn), Math.min(10, maxROut)],
      [Math.max(2.5, Math.min(5, maxRIn)), Math.max(2.5, Math.min(5, maxROut))],
    ];

    let chosenEntry: StudioPoint | null = null;
    let chosenExit: StudioPoint | null = null;
    const k = 0.62;

    outerFillet: for (const checkPad of [pad, strictPad]) {
      for (const [rInRaw, rOutRaw] of targetPairs) {
        const rIn = Math.min(rInRaw, availIn * 0.92);
        const rOut = Math.min(rOutRaw, nextLen * 0.92);
        if (rIn < 1.5 || rOut < 1.5) continue;
        const e1 = { x: b.x + uxIn * rIn, y: b.y + uyIn * rIn };
        const e2 = { x: b.x + uxOut * rOut, y: b.y + uyOut * rOut };
        const cp1 = { x: e1.x + (b.x - e1.x) * k, y: e1.y + (b.y - e1.y) * k };
        const cp2 = { x: e2.x + (b.x - e2.x) * k, y: e2.y + (b.y - e2.y) * k };
        if (
          obstacles.length === 0
          || (!segmentHitsObstacles(prevAnchor, e1, obstacles, checkPad)
            && !cubicHitsObstacles(e1, cp1, cp2, e2, obstacles, checkPad))
        ) {
          chosenEntry = e1;
          chosenExit = e2;
          break outerFillet;
        }
      }
    }

    if (!chosenEntry || !chosenExit) {
      const rIn = Math.max(2.5, Math.min(6, availIn * 0.85));
      const rOut = Math.max(2.5, Math.min(6, nextLen * 0.85));
      chosenEntry = { x: b.x + uxIn * rIn, y: b.y + uyIn * rIn };
      chosenExit = { x: b.x + uxOut * rOut, y: b.y + uyOut * rOut };
    }

    const spanLen = Math.hypot(chosenEntry.x - prevAnchor.x, chosenEntry.y - prevAnchor.y);
    if (spanLen > longest) {
      longest = spanLen;
      midX = (prevAnchor.x + chosenEntry.x) / 2;
      midY = (prevAnchor.y + chosenEntry.y) / 2;
    }

    const cp1 = { x: chosenEntry.x + (b.x - chosenEntry.x) * k, y: chosenEntry.y + (b.y - chosenEntry.y) * k };
    const cp2 = { x: chosenExit.x + (b.x - chosenExit.x) * k, y: chosenExit.y + (b.y - chosenExit.y) * k };
    if (spanLen > 0.5) pathD += ` L ${xy(chosenEntry)}`;
    pathD += ` C ${xy(cp1)}, ${xy(cp2)}, ${xy(chosenExit)}`;
    const arcSpan = Math.hypot(chosenExit.x - chosenEntry.x, chosenExit.y - chosenEntry.y);
    if (arcSpan > longest) {
      const m = cubicPoint(chosenEntry, cp1, cp2, chosenExit, 0.5);
      longest = arcSpan;
      midX = m.x;
      midY = m.y;
    }
    prevAnchor = chosenExit;
  }

  const end = points[points.length - 1];
  const prev = points[points.length - 2];
  return {
    ...link,
    pathD,
    midX: f(midX),
    midY: f(midY),
    arrowPoints: buildArrowPolygon(end, prev),
    secondary: secondaryFallback,
  };
}
