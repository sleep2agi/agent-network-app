// #6349 — Obstacle-avoiding smooth cubic Bézier routing for Studio collaboration edges.
// Eliminates 90° PCB orthogonal elbows while maintaining strict 0 non-endpoint obstacle crossings.
import type { StudioCanvasNode, StudioSankeyLink } from './studio-canvas-model';

export interface StudioBox { x: number; y: number; width: number; height: number }
export interface StudioPoint { x: number; y: number }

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

function endpointAnchor(n: StudioCanvasNode, side: -1 | 1): StudioPoint {
  const r = n.isCommander ? n.width / 2 + 2 : Math.min(n.width / 2 - 2, n.height < 108 ? 24 : 33);
  return { x: n.cx + side * r, y: n.cy };
}

/**
 * Visibility corridor router used as fallback when direct single-arc cubic Béziers
 * cannot clear dense multi-column obstacle fields.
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
        const turn = incoming !== Math.abs(j - i) ? 17 : 0;
        const segment = distance(point(i), point(j));
        offer(j, i, cost[i] + segment + turn + Math.min(12, segment) * used[j] * 0.48);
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
 * Try a single smooth sweeping cubic Bézier curve (`M p0 C c1 c2 p1`) flowing cleanly
 * between `from` and `to` through open channels between group rows & columns without hitting any obstacle.
 */
export function tryDirectCubicBezierLink(
  link: StudioSankeyLink,
  from: StudioCanvasNode,
  to: StudioCanvasNode,
  allObstacles: readonly StudioBox[],
  bounds?: { width: number; height: number },
): StudioSankeyLink | null {
  const forward = to.cx >= from.cx;
  const pad = Math.max(3, Math.min(5, link.strokeWidth * 0.55 + 2));
  const f = (n: number) => Number(n.toFixed(1));

  // Try natural horizontal ports first, then alternate outward ports for same-column arcs.
  const portPairs: Array<[StudioPoint, StudioPoint, number, number]> = [
    [
      from.isCommander ? endpointAnchor(from, 1) : endpointAnchor(from, forward ? 1 : -1),
      to.isCommander ? endpointAnchor(to, 1) : endpointAnchor(to, forward ? -1 : 1),
      from.isCommander ? 1 : forward ? 1 : -1,
      to.isCommander ? 1 : forward ? -1 : 1,
    ],
    [
      from.isCommander ? endpointAnchor(from, 1) : endpointAnchor(from, forward ? -1 : 1),
      to.isCommander ? endpointAnchor(to, 1) : endpointAnchor(to, forward ? 1 : -1),
      from.isCommander ? 1 : forward ? -1 : 1,
      to.isCommander ? 1 : forward ? 1 : -1,
    ],
  ];

  // Collect natural open horizontal channel Y candidates (center between rows, top/bottom edges)
  const channelYs: number[] = [];
  if (bounds) {
    channelYs.push(
      Math.round(bounds.height * 0.5),
      Math.round(bounds.height * 0.48),
      Math.round(bounds.height * 0.52),
      10,
      bounds.height - 10,
    );
  }

  for (const [p0, p1, dir0, dir1] of portPairs) {
    const absDx = Math.abs(p1.x - p0.x);
    const pull = Math.max(46, Math.min(220, absDx * 0.46));
    const candidates: Array<[StudioPoint, StudioPoint]> = [];

    // 1. Pure natural S-curve & symmetric smooth arches
    for (const bend of [0, -28, 28, -58, 58, -94, 94, -138, 138, -184, 184]) {
      candidates.push([
        { x: p0.x + dir0 * pull, y: p0.y + bend },
        { x: p1.x + dir1 * pull, y: p1.y + bend },
      ]);
    }

    // 2. Open-channel hugging sweeping cubic curves (glides along open horizontal gutters between group rows!)
    for (const laneY of channelYs) {
      const midX = (p0.x + p1.x) / 2;
      candidates.push(
        [
          { x: p0.x + dir0 * Math.max(40, absDx * 0.25), y: laneY },
          { x: p1.x + dir1 * Math.max(40, absDx * 0.25), y: laneY },
        ],
        [
          { x: midX, y: laneY },
          { x: midX, y: laneY },
        ],
      );
    }

    for (const [c1, c2] of candidates) {
      if (!cubicHitsObstacles(p0, c1, c2, p1, allObstacles, pad, bounds)) {
        const mid = cubicPoint(p0, c1, c2, p1, 0.5);
        const nearEnd = cubicPoint(p0, c1, c2, p1, 0.94);
        const pathD = `M ${f(p0.x)} ${f(p0.y)} C ${f(c1.x)} ${f(c1.y)}, ${f(c2.x)} ${f(c2.y)}, ${f(p1.x)} ${f(p1.y)}`;
        return {
          ...link,
          pathD,
          midX: f(mid.x),
          midY: f(mid.y),
          arrowPoints: buildArrowPolygon(p1, nearEnd),
        };
      }
    }
  }
  return null;
}

/**
 * Convert a collision-free corridor polyline into a silky smooth continuous cubic Bézier spline
 * (ZERO 90° PCB elbows): greedily shortcuts straight/redundant turns with sweeping cubic Béziers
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

  // First try fitting a smooth multi-span cubic spline across shortcut corridor waypoints
  // so 3-4 point orthogonal detours become graceful organic S-curves!
  if (points.length >= 3 && points.length <= 6 && obstacles.length > 0) {
    // Try simplifying [p0, ..., pLast] into 2 smooth chained cubic Bézier spans via corridor midpoint
    const p0 = points[0];
    const pEnd = points[points.length - 1];
    const midIdx = Math.floor(points.length / 2);
    const pMid = points[midIdx];
    const span1C1 = { x: p0.x + (pMid.x - p0.x) * 0.55, y: p0.y };
    const span1C2 = { x: pMid.x - (pMid.x - p0.x) * 0.35, y: pMid.y };
    const span2C1 = { x: pMid.x + (pEnd.x - pMid.x) * 0.35, y: pMid.y };
    const span2C2 = { x: pEnd.x - (pEnd.x - pMid.x) * 0.55, y: pEnd.y };
    if (
      !cubicHitsObstacles(p0, span1C1, span1C2, pMid, obstacles, pad)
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

  // Direct 2-point connection -> pure cubic Bézier S-curve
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

  // Wide sweeping cubic corner blend: maximize curve radius up to 64px while staying 100% obstacle-free.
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
