// #6349 — Obstacle-avoiding smooth cubic Bézier S-curve routing for Studio collaboration edges.
// Eliminates PCB orthogonal box-hugging & U-pipes while maintaining strict 0 non-endpoint obstacle crossings.
import type { StudioCanvasNode, StudioSankeyLink } from './studio-canvas-model';

export interface StudioBox { x: number; y: number; width: number; height: number }
export interface StudioPoint { x: number; y: number }
export interface StudioCorridors {
  horizontal: number[];
  vertical: number[];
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
  return n.isCommander ? n.width / 2 + 2 : Math.min(n.width / 2 - 2, n.height < 108 ? 24 : 33);
}

function endpointAnchor(n: StudioCanvasNode, side: -1 | 1, yOffset = 0): StudioPoint {
  const r = ringRadius(n);
  if (n.isCommander) {
    return { x: n.cx + side * r, y: n.cy + yOffset };
  }
  const dy = Math.max(-r * 0.45, Math.min(r * 0.35, yOffset));
  const dx = Math.sqrt(Math.max(16, r * r - dy * dy));
  return { x: n.cx + side * dx, y: n.cy + dy };
}

/**
 * Visibility corridor router used strictly as a last-resort fallback when dense multi-column
 * obstacle fields prevent smooth single/multi-span cubic Béziers.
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
        // Penalize outer top/bottom perimeter walls so fallback routes prefer the interior central corridor
        const perimeterPenalty = (row === 0 || row === ys.length - 1) ? 55 : 0;
        // Strongly penalize colinear bundling on shared tracks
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
 * Route an edge as a silky sweeping cubic Bézier S-curve or G1-smooth multi-span cubic spline
 * flowing naturally through open inter-group corridors, avoiding box-hugging walls and U-pipes.
 */
export function tryDirectCubicBezierLink(
  link: StudioSankeyLink,
  from: StudioCanvasNode,
  to: StudioCanvasNode,
  allObstacles: readonly StudioBox[],
  bounds?: { width: number; height: number },
  corridors?: StudioCorridors,
  edgeIndex = 0,
): StudioSankeyLink | null {
  const forward = to.cx >= from.cx;
  const pad = Math.max(2.5, Math.min(4, link.strokeWidth * 0.5 + 1.5));
  const f = (n: number) => Number(n.toFixed(1));
  const xy = (p: StudioPoint) => `${f(p.x)} ${f(p.y)}`;

  // Slight per-edge spread keeps concurrent handoffs gracefully fanned instead of stacked
  const spreadSeq = [0, -8, 8, -15, 15, -22, 22];
  const edgeOffset = spreadSeq[edgeIndex % spreadSeq.length];
  const cmdYOffset = from.isCommander ? Math.max(-24, Math.min(24, (to.cy - from.cy) * 0.14 + edgeOffset * 0.4)) : 0;

  // Natural port pairs: forward-facing ring edges first, then slight shoulder tilt toward target row
  const vertBias = to.cy > from.cy + 36 ? 1 : to.cy < from.cy - 36 ? -1 : 0;
  const portPairs: Array<[StudioPoint, StudioPoint, number, number]> = [
    [
      endpointAnchor(from, from.isCommander ? 1 : forward ? 1 : -1, from.isCommander ? cmdYOffset : vertBias * 5),
      endpointAnchor(to, to.isCommander ? 1 : forward ? -1 : 1, -vertBias * 5),
      from.isCommander ? 1 : forward ? 1 : -1,
      to.isCommander ? 1 : forward ? -1 : 1,
    ],
    // Same-side outward arch (great for vertically stacked / adjacent nodes without U-pipes)
    [
      endpointAnchor(from, from.isCommander ? 1 : forward ? -1 : 1, from.isCommander ? cmdYOffset : vertBias * 6),
      endpointAnchor(to, to.isCommander ? 1 : forward ? 1 : -1, -vertBias * 6),
      from.isCommander ? 1 : forward ? -1 : 1,
      to.isCommander ? 1 : forward ? 1 : -1,
    ],
    // Both exiting left or right toward a vertical inter-group gutter
    [
      endpointAnchor(from, from.isCommander ? 1 : -1, from.isCommander ? cmdYOffset : vertBias * 5),
      endpointAnchor(to, to.isCommander ? 1 : -1, -vertBias * 5),
      from.isCommander ? 1 : -1,
      to.isCommander ? 1 : -1,
    ],
    [
      endpointAnchor(from, 1, from.isCommander ? cmdYOffset : vertBias * 5),
      endpointAnchor(to, 1, -vertBias * 5),
      1,
      1,
    ],
  ];

  // Collect real open horizontal corridors (central inter-row express river first, fanned per edge!)
  const hLanes: number[] = [];
  if (corridors?.horizontal.length) {
    const fanned = [0, 4, -4, 8, -8];
    const primaryShift = fanned[edgeIndex % fanned.length];
    for (const y of corridors.horizontal) {
      hLanes.push(y + primaryShift, y);
    }
  } else if (bounds) {
    hLanes.push(
      Math.round(bounds.height * 0.5) + edgeOffset,
      Math.round(bounds.height * 0.5),
      Math.round(bounds.height * 0.46),
      Math.round(bounds.height * 0.54),
    );
  }

  const vLanes: number[] = [];
  if (corridors?.vertical.length) {
    // Sort vertical corridors by proximity to the midpoint between from & to
    const midX = (from.cx + to.cx) / 2;
    const sortedV = [...corridors.vertical].sort((a, b) => Math.abs(a - midX) - Math.abs(b - midX));
    for (const x of sortedV) {
      vLanes.push(x + edgeOffset * 0.4, x);
    }
  }

  // Tier 1: Pure single sweeping cubic Bézier (`M p0 C c1 c2 p1`)
  for (let pi = 0; pi < 2; pi++) {
    const [p0, p1, dir0, dir1] = portPairs[pi];
    const absDx = Math.abs(p1.x - p0.x);
    const pull = Math.max(48, Math.min(240, absDx * 0.46));
    const candidates: Array<[StudioPoint, StudioPoint]> = [];

    for (const bend of [edgeOffset * 0.5, 0, -28, 28, -56, 56, -88, 88, -124, 124, -162, 162]) {
      candidates.push([
        { x: p0.x + dir0 * pull, y: p0.y + bend },
        { x: p1.x + dir1 * pull, y: p1.y + bend },
      ]);
    }
    // Single-arc curves pulled gently through the central open river
    for (const laneY of hLanes.slice(0, 6)) {
      const pullRiver = Math.max(44, absDx * 0.34);
      candidates.push([
        { x: p0.x + dir0 * pullRiver, y: laneY },
        { x: p1.x + dir1 * pullRiver, y: laneY },
      ]);
    }

    for (const [c1, c2] of candidates) {
      if (!cubicHitsObstacles(p0, c1, c2, p1, allObstacles, pad, bounds)) {
        const mid = cubicPoint(p0, c1, c2, p1, 0.5);
        const nearEnd = cubicPoint(p0, c1, c2, p1, 0.94);
        return {
          ...link,
          pathD: `M ${xy(p0)} C ${xy(c1)}, ${xy(c2)}, ${xy(p1)}`,
          midX: f(mid.x),
          midY: f(mid.y),
          arrowPoints: buildArrowPolygon(p1, nearEnd),
        };
      }
    }
  }

  // Tier 2: Smooth G1-continuous 2-span S-spline through a REAL open horizontal river
  // Curves organically out of source ring -> glides smoothly across open corridor -> curves into target ring.
  for (const [p0, p1, dir0, dir1] of portPairs) {
    const spanDir = p1.x >= p0.x ? 1 : -1;
    const dx = Math.abs(p1.x - p0.x);
    for (const laneY of hLanes) {
      if (bounds && (laneY < 10 || laneY > bounds.height - 10)) continue;
      // Try multiple horizontal inflection points so the spline smoothly clears corridor cards
      const fracs = dx > 120 ? [0.5, 0.36, 0.64, 0.24, 0.76] : [0.5, 0.3, 0.7];
      for (const frac of fracs) {
        const midX = p0.x + (p1.x - p0.x) * frac;
        const pMid: StudioPoint = { x: midX, y: laneY };
        const dist1 = Math.max(32, Math.abs(pMid.x - p0.x));
        const dist2 = Math.max(32, Math.abs(p1.x - pMid.x));
        const c1: StudioPoint = {
          x: p0.x + dir0 * Math.min(96, Math.max(32, dist1 * 0.42)),
          y: p0.y + (laneY - p0.y) * 0.26,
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
          x: p1.x + dir1 * Math.min(96, Math.max(32, dist2 * 0.42)),
          y: p1.y + (laneY - p1.y) * 0.26,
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
          };
        }
      }
    }
  }

  // Tier 2B: Smooth G1-continuous 2-span vertical S-spline through a REAL vertical column gutter
  for (const [p0, p1, dir0, dir1] of portPairs) {
    const vertDir = p1.y >= p0.y ? 1 : -1;
    const dy = Math.abs(p1.y - p0.y);
    if (dy < 40) continue;
    for (const laneX of vLanes) {
      if (bounds && (laneX < 10 || laneX > bounds.width - 10)) continue;
      for (const frac of [0.5, 0.35, 0.65]) {
        const pMid: StudioPoint = { x: laneX, y: p0.y + (p1.y - p0.y) * frac };
        const dy1 = Math.max(24, Math.abs(pMid.y - p0.y));
        const dy2 = Math.max(24, Math.abs(p1.y - pMid.y));
        const c1: StudioPoint = {
          x: p0.x + dir0 * Math.min(72, Math.max(24, Math.abs(laneX - p0.x) * 0.65)),
          y: p0.y + (pMid.y - p0.y) * 0.12,
        };
        const c2: StudioPoint = { x: laneX, y: pMid.y - vertDir * Math.min(80, dy1 * 0.48) };
        const c3: StudioPoint = { x: laneX, y: pMid.y + vertDir * Math.min(80, dy2 * 0.48) };
        const c4: StudioPoint = {
          x: p1.x + dir1 * Math.min(72, Math.max(24, Math.abs(laneX - p1.x) * 0.65)),
          y: p1.y + (pMid.y - p1.y) * 0.12,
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
          };
        }
      }
    }
  }

  // Tier 3: Strictly G1-tangent-continuous 3-span flowing spline (vertical gutter -> central river -> vertical gutter).
  // Junctions w1 & w2 are offset by `lead` into the river while (vx1, laneY) and (vx2, laneY) serve as
  // horizontal control points, guaranteeing 0° tangent break (ZERO sharp 90° corners!) everywhere.
  if (hLanes.length && vLanes.length) {
    const uniqueV = distinct(corridors?.vertical ?? vLanes);
    const nearFromV = [...uniqueV].sort((a, b) => Math.abs(a - from.cx) - Math.abs(b - from.cx)).slice(0, 4);
    const nearToV = [...uniqueV].sort((a, b) => Math.abs(a - to.cx) - Math.abs(b - to.cx)).slice(0, 4);
    for (const laneY of hLanes.slice(0, 8)) {
      if (bounds && (laneY < 10 || laneY > bounds.height - 10)) continue;
      for (const vx1 of nearFromV) {
        const dir0: -1 | 1 = from.isCommander ? 1 : vx1 >= from.cx ? 1 : -1;
        const p0 = endpointAnchor(from, dir0, from.isCommander ? cmdYOffset : 0);

        for (const vx2 of nearToV) {
          const distX = Math.abs(vx2 - vx1);
          if (distX < 36) continue;
          const dir1: -1 | 1 = to.isCommander ? 1 : vx2 >= to.cx ? 1 : -1;
          const p1 = endpointAnchor(to, dir1, 0);
          const hDir = vx2 >= vx1 ? 1 : -1;
          const lead = Math.min(44, Math.max(18, distX * 0.24));
          const w1: StudioPoint = { x: vx1 + hDir * lead, y: laneY };
          const w2: StudioPoint = { x: vx2 - hDir * lead, y: laneY };

          // Span 1: p0 -> w1, arrives at w1 with exact horizontal tangent (hDir, 0)
          const span1C1: StudioPoint = { x: p0.x + dir0 * Math.max(16, Math.abs(vx1 - p0.x)), y: p0.y };
          const span1C2: StudioPoint = { x: vx1, y: laneY };
          if (cubicHitsObstacles(p0, span1C1, span1C2, w1, allObstacles, pad, bounds)) continue;

          // Span 2: w1 -> w2, departs w1 and arrives w2 with exact horizontal tangent (hDir, 0)
          const span2Len = Math.max(12, Math.abs(w2.x - w1.x));
          const hPull = Math.min(96, Math.max(14, span2Len * 0.38));
          const span2C1: StudioPoint = { x: w1.x + hDir * hPull, y: laneY };
          const span2C2: StudioPoint = { x: w2.x - hDir * hPull, y: laneY };

          // Span 3: w2 -> p1, departs w2 with exact horizontal tangent (hDir, 0) and curves into p1
          const span3C1: StudioPoint = { x: vx2, y: laneY };
          const span3C2: StudioPoint = { x: p1.x + dir1 * Math.max(16, Math.abs(vx2 - p1.x)), y: p1.y };
          if (
            !cubicHitsObstacles(w1, span2C1, span2C2, w2, allObstacles, pad, bounds)
            && !cubicHitsObstacles(w2, span3C1, span3C2, p1, allObstacles, pad, bounds)
          ) {
            const mid = cubicPoint(w1, span2C1, span2C2, w2, 0.5);
            const nearEnd = cubicPoint(w2, span3C1, span3C2, p1, 0.94);
            return {
              ...link,
              pathD: `M ${xy(p0)} C ${xy(span1C1)}, ${xy(span1C2)}, ${xy(w1)} C ${xy(span2C1)}, ${xy(span2C2)}, ${xy(w2)} C ${xy(span3C1)}, ${xy(span3C2)}, ${xy(p1)}`,
              midX: f(mid.x),
              midY: f(mid.y),
              arrowPoints: buildArrowPolygon(p1, nearEnd),
            };
          }
        }
      }
    }
  }

  return null;
}

/**
 * Convert a collision-free corridor polyline into a silky smooth continuous cubic Bézier spline
 * (ZERO 90° PCB elbows): greedily shortcuts redundant turns with sweeping cubic Béziers
 * and replaces remaining corners with wide obstacle-verified cubic bends.
 */
export function studioPath(
  link: StudioSankeyLink,
  points: StudioPoint[],
  obstacles: readonly StudioBox[] = [],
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
      };
    }
  }

  if (points.length === 2) {
    const [a, b] = points;
    const dx = b.x - a.x;
    const pull = Math.max(36, Math.abs(dx) * 0.46) * (dx >= 0 ? 1 : -1);
    const c1 = { x: a.x + pull, y: a.y };
    const c2 = { x: b.x - pull, y: b.y };
    const mid = cubicPoint(a, c1, c2, b, 0.5);
    const nearEnd = cubicPoint(a, c1, c2, b, 0.94);
    return {
      ...link,
      pathD: `M ${xy(a)} C ${xy(c1)}, ${xy(c2)}, ${xy(b)}`,
      midX: f(mid.x),
      midY: f(mid.y),
      arrowPoints: buildArrowPolygon(b, nearEnd),
    };
  }

  let pathD = `M ${xy(points[0])}`;
  let longest = 0;
  let midX = (points[0].x + points[1].x) / 2;
  let midY = (points[0].y + points[1].y) / 2;
  let prevAnchor = points[0];

  for (let i = 1; i < points.length; i++) {
    const a = points[i - 1];
    const b = points[i];
    const c = points[i + 1];
    const segLen = Math.hypot(b.x - a.x, b.y - a.y);

    if (!c) {
      if (segLen > longest) {
        longest = segLen;
        midX = (prevAnchor.x + b.x) / 2;
        midY = (prevAnchor.y + b.y) / 2;
      }
      const c1 = {
        x: prevAnchor.x + (b.x - prevAnchor.x) * 0.45,
        y: prevAnchor.y + (b.y - prevAnchor.y) * 0.45,
      };
      const c2 = {
        x: prevAnchor.x + (b.x - prevAnchor.x) * 0.72,
        y: b.y,
      };
      if (obstacles.length === 0 || !cubicHitsObstacles(prevAnchor, c1, c2, b, obstacles, pad)) {
        pathD += ` C ${xy(c1)}, ${xy(c2)}, ${xy(b)}`;
      } else {
        pathD += ` L ${xy(b)}`;
      }
      break;
    }

    const nextLen = Math.hypot(c.x - b.x, c.y - b.y);
    const maxR = Math.min(64, segLen * 0.48, nextLen * 0.48);
    const radii = [maxR, Math.min(40, maxR), Math.min(24, maxR), Math.min(14, maxR), Math.min(7, maxR)];

    let chosenR = Math.min(7, maxR);
    let entry = b;
    let exit = b;
    for (const r of radii) {
      const e1 = {
        x: b.x + ((a.x - b.x) / (segLen || 1)) * r,
        y: b.y + ((a.y - b.y) / (segLen || 1)) * r,
      };
      const e2 = {
        x: b.x + ((c.x - b.x) / (nextLen || 1)) * r,
        y: b.y + ((c.y - b.y) / (nextLen || 1)) * r,
      };
      const k = 0.62;
      const cp1 = { x: e1.x + (b.x - e1.x) * k, y: e1.y + (b.y - e1.y) * k };
      const cp2 = { x: e2.x + (b.x - e2.x) * k, y: e2.y + (b.y - e2.y) * k };
      if (
        obstacles.length === 0
        || (!segmentHitsObstacles(prevAnchor, e1, obstacles, pad) && !cubicHitsObstacles(e1, cp1, cp2, e2, obstacles, pad))
      ) {
        chosenR = r;
        entry = e1;
        exit = e2;
        break;
      }
    }

    const spanLen = Math.hypot(entry.x - prevAnchor.x, entry.y - prevAnchor.y);
    if (spanLen > longest) {
      longest = spanLen;
      midX = (prevAnchor.x + entry.x) / 2;
      midY = (prevAnchor.y + entry.y) / 2;
    }

    const k = 0.62;
    const cp1 = { x: entry.x + (b.x - entry.x) * k, y: entry.y + (b.y - entry.y) * k };
    const cp2 = { x: exit.x + (b.x - exit.x) * k, y: exit.y + (b.y - exit.y) * k };
    if (spanLen > 0.5) pathD += ` L ${xy(entry)}`;
    pathD += ` C ${xy(cp1)}, ${xy(cp2)}, ${xy(exit)}`;
    if (chosenR > 0 && Math.hypot(exit.x - entry.x, exit.y - entry.y) > longest) {
      const m = cubicPoint(entry, cp1, cp2, exit, 0.5);
      longest = Math.hypot(exit.x - entry.x, exit.y - entry.y);
      midX = m.x;
      midY = m.y;
    }
    prevAnchor = exit;
  }

  const end = points[points.length - 1];
  const prev = points[points.length - 2];
  return {
    ...link,
    pathD,
    midX: f(midX),
    midY: f(midY),
    arrowPoints: buildArrowPolygon(end, prev),
  };
}
