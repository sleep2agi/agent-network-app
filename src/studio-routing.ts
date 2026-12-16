import type { StudioCanvasNode, StudioSankeyLink } from './studio-canvas-model';

export interface StudioBox { x: number; y: number; width: number; height: number }
export interface StudioPoint { x: number; y: number }

const clearance = 6;
const distance = (a: StudioPoint, b: StudioPoint) => Math.abs(a.x - b.x) + Math.abs(a.y - b.y);
const distinct = (values: number[]) => [...new Set(values)].sort((a, b) => a - b);

// Share a rectilinear visibility grid between links. Include the middle of
// each obstacle so even a narrow card blocks both axes between adjacent rails.
// Coordinates come from the actual layout, independent of screen density.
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
  // Prefer short routes with few bends. A small shared-track cost separates
  // parallel handoffs without treating other links as impassable walls.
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
        const end = (n: StudioCanvasNode, port: StudioPoint) => {
          const r = n.isCommander ? n.width / 2 : Math.min(n.width / 2 - 2, n.height < 108 ? 23 : 34);
          return { x: n.cx + (port.x < n.cx ? -r : r), y: n.cy };
        };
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
    // A malformed input with overlapping endpoints has no safe geometry.
    return [];
  };
}

// Round only inside the reserved clearance, keeping the arrow at the real
// destination and the light bead on the longest open portion of the route.
export function studioPath(link: StudioSankeyLink, points: StudioPoint[]): StudioSankeyLink {
  const xy = (p: StudioPoint) => p.x + ' ' + p.y;
  let pathD = 'M ' + xy(points[0]);
  let longest = 0, midX = 0, midY = 0;
  for (let i = 1; i < points.length; i++) {
    const a = points[i - 1], b = points[i], c = points[i + 1];
    const length = distance(a, b);
    if (length > longest) {
      longest = length;
      midX = (a.x + b.x) / 2;
      midY = (a.y + b.y) / 2;
    }
    if (!c) {
      pathD += ' L ' + xy(b);
      break;
    }
    const radius = Math.min(6, length / 2, distance(b, c) / 2);
    const trim = (p: StudioPoint) => xy({
      x: b.x + Math.sign(p.x - b.x) * radius, y: b.y + Math.sign(p.y - b.y) * radius,
    });
    pathD += ' L ' + trim(a) + ' Q ' + xy(b) + ' ' + trim(c);
  }
  const end = points[points.length - 1];
  const prev = points[points.length - 2];
  const base = end.x + Math.sign(prev.x - end.x) * Math.min(7, Math.abs(end.x - prev.x));
  const arrowPoints = `${end.x},${end.y} ${base},${end.y - 3.5} ${base},${end.y + 3.5}`;
  return { ...link, pathD, midX, midY, arrowPoints };
}
