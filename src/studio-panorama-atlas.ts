import type { ProjectedPanorama3DFrame } from './studio-panorama-3d';

// Keep the map background neutral in both the canvas and native SVG renderers.
export const PAPER_SKY = { center: '#BCDBDA', middle: '#E6F0F0', edge: '#FFFFFF' };
export const NIGHT_SKY = { center: '#0F3445', middle: '#091B27', edge: '#050B13' };

// Cap only the background. The main canvas always paints the people,
// handoffs, and labels from the current projection at its own resolution.
interface BackdropSurface {
  ctx: CanvasRenderingContext2D;
  still?: { frame: ProjectedPanorama3DFrame; day: boolean };
}
const skies = new WeakMap<HTMLCanvasElement, BackdropSurface>();

export function paintBackdrop(target: CanvasRenderingContext2D, frame: ProjectedPanorama3DFrame, day: boolean, moving: boolean) {
  const { width, height } = frame;
  if (width <= 0 || height <= 0) return;
  const owner = target.canvas;
  let surface = skies.get(owner);
  if (!surface) {
    const ctx = owner.ownerDocument.createElement('canvas').getContext('2d', { alpha: false });
    if (!ctx) {
      target.fillStyle = day ? PAPER_SKY.middle : NIGHT_SKY.middle;
      target.fillRect(0, 0, width, height);
      return;
    }
    surface = { ctx };
    skies.set(owner, surface);
    ctx.canvas.addEventListener('contextrestored', () => skies.delete(owner), { once: true });
  }
  const { ctx, still } = surface;
  // Hover changes foreground emphasis, not the immutable projection.
  // Only the last full-quality background is reusable. A travel pass
  // overwrites this same surface, even if it ends on the very same frame.
  if (!moving && still?.frame === frame && still.day === day) {
    target.drawImage(ctx.canvas, 0, 0, width, height);
    return;
  }
  surface.still = undefined;
  // While the camera moves, only broad washes remain. Draw the fine
  // contours again at CSS resolution when the camera settles, even on 2x.
  const scale = Math.min(1, (moving ? 160 : 1440) / Math.max(width, height));
  const w = Math.max(1, Math.round(width * scale)), h = Math.max(1, Math.round(height * scale));
  if (ctx.canvas.width !== w) ctx.canvas.width = w;
  if (ctx.canvas.height !== h) ctx.canvas.height = h;
  ctx.setTransform(w / width, 0, 0, h / height, 0, 0);
  const sky = day ? PAPER_SKY : NIGHT_SKY;
  const shade = ctx.createRadialGradient(width / 2, height / 2, 0, width / 2, height / 2, Math.hypot(width, height) / 2);
  shade.addColorStop(0, sky.center);
  shade.addColorStop(.56, sky.middle);
  shade.addColorStop(1, sky.edge);
  ctx.fillStyle = shade;
  ctx.fillRect(0, 0, width, height);
  drawRelief(ctx, frame, day, moving);
  if (!moving) {
    drawSeating(ctx, frame, day);
    surface.still = { frame, day };
  }
  target.drawImage(ctx.canvas, 0, 0, width, height);
}

// Seat order is independent of depth order. A faint ribbon marks the outside
// seats without drawing apparent messages between adjacent people.
export function drawSeating(ctx: CanvasRenderingContext2D, frame: ProjectedPanorama3DFrame, day: boolean) {
  if (frame.zoomStage !== 'out' || !frame.seatLanes.length) return;
  ctx.save();
  ctx.lineJoin = 'round';
  for (const seats of frame.seatLanes) {
    if (seats.length < 40) continue;
    ctx.beginPath();
    ctx.moveTo(seats[0].x, seats[0].y);
    for (let i = 1; i < seats.length; i++) ctx.lineTo(seats[i].x, seats[i].y);
    ctx.closePath();
    const light = ctx.createLinearGradient(0, 0, frame.width * .46, frame.height);
    light.addColorStop(0, day ? '#FFFFFF' : '#53697655');
    light.addColorStop(.45, day ? '#82B7BC3B' : '#34637638');
    light.addColorStop(1, day ? '#FFFFFFCC' : '#7695A344');
    ctx.strokeStyle = light;
    ctx.lineWidth = Math.max(6, Math.min(19, Math.hypot(seats[0].x - seats[1].x, seats[0].y - seats[1].y) * .97));
    ctx.stroke();
    ctx.strokeStyle = day ? 'rgba(51,91,112,.14)' : 'rgba(149,195,211,.18)';
    ctx.lineWidth = .75;
    ctx.stroke();
  }
  ctx.restore();
}

// Relief behind actual teams. The field follows the projected footprints,
// never status, traffic or counts, and cannot obscure an employee or a link.
// The same edge can be seen by two adjacent cells. Join their crossings
// by integer edge IDs so each island (and any holes) can be filled once.
export function coastlines(field: Float32Array, nx: number, level: number, step: number) {
  type Point = { x: number; y: number; next: number[] };
  const edges = new Map<number, Point>();
  for (let p = 0; p < field.length - nx - 1; p++) {
    const a = field[p], b = field[p + 1], c = field[p + nx + 1], d = field[p + nx];
    if (Math.max(a, b, c, d) < level || Math.min(a, b, c, d) >= level || p % nx === nx - 1) continue;
    const x = p % nx - 1, y = Math.floor(p / nx) - 1;
    const hits: number[] = [];
    const hit = (id: number, u: number, v: number) => {
      if (!edges.has(id)) edges.set(id, { x: u * step, y: v * step, next: [] });
      hits.push(id);
    };
    if ((a < level) !== (b < level)) hit(2 * p, x + (level - a) / (b - a), y);
    if ((b < level) !== (c < level)) hit(2 * (p + 1) + 1, x + 1, y + (level - b) / (c - b));
    if ((d < level) !== (c < level)) hit(2 * (p + nx), x + (level - d) / (c - d), y + 1);
    if ((a < level) !== (d < level)) hit(2 * p + 1, x, y + (level - a) / (d - a));
    for (let k = 0; k < hits.length; k += 2) {
      edges.get(hits[k])!.next.push(hits[k + 1]);
      edges.get(hits[k + 1])!.next.push(hits[k]);
    }
  }
  const rings: Point[][] = [];
  for (const start of edges.keys()) {
    const ring: Point[] = [];
    let id = start;
    while (edges.has(id)) {
      const pt = edges.get(id)!;
      ring.push(pt);
      edges.delete(id);
      id = edges.has(pt.next[0]) ? pt.next[0] : pt.next[1];
    }
    rings.push(ring);
  }
  return rings;
}

const relief = new WeakMap<ProjectedPanorama3DFrame, Path2D[]>();
function contours(frame: ProjectedPanorama3DFrame) {
  const cached = relief.get(frame);
  if (cached) return cached;
  const step = Math.max(4, Math.ceil(Math.max(frame.width, frame.height) / 240));
  // Pad offscreen so even panned contour rings are closed.
  const nx = Math.ceil(frame.width / step) + 3, ny = Math.ceil(frame.height / step) + 3;
  const field = new Float32Array(nx * ny);
  // Each grouped employee contributes to the footprint. The level does
  // not encode busyness or rank. Neither this field nor the contours
  // change the layout or any pointer target.
  const radius = Math.max(17, Math.min(50, frame.width / 37));
  for (const { star, x, y } of frame.stars) {
    if (star.isUngrouped) continue;
    const w = radius / step;
    const h = w * .82;
    const cx = x / step + 1, cy = y / step + 1;
    for (let j = Math.max(1, Math.ceil(cy - h)); j <= Math.min(ny - 2, cy + h); j++) {
      const v = 1 - ((j - cy) / h) ** 2;
      for (let i = Math.max(1, Math.ceil(cx - w)); i <= Math.min(nx - 2, cx + w); i++) {
        const d = v - ((i - cx) / w) ** 2;
        if (d > 0) field[j * nx + i] += d * d;
      }
    }
  }
  const paths = [.06, .42, 1, 1.8, 3.1].map(level => {
    const path = new Path2D();
    for (const ring of coastlines(field, nx, level, step)) {
      path.moveTo(ring[0].x, ring[0].y);
      for (const p of ring) path.lineTo(p.x, p.y);
      path.closePath();
    }
    return path;
  });
  relief.set(frame, paths);
  return paths;
}

export function drawRelief(ctx: CanvasRenderingContext2D, frame: ProjectedPanorama3DFrame, day: boolean, moving: boolean) {
  if (frame.zoomStage !== 'out' || !frame.teams.length) return;
  ctx.save();
  for (const d of frame.domains.slice(0, 6)) {
    const base = d.domain.tint === 'ice' ? '46,148,168' : d.domain.tint === 'champagne' ? '190,128,65' : '121,117,144';
    const r = Math.max(45, d.atmoR * .97);
    const fill = ctx.createRadialGradient(d.atmoX, d.atmoY, 0, d.atmoX, d.atmoY, r);
    fill.addColorStop(0, `rgba(${base},${day ? .12 : .19})`);
    fill.addColorStop(.5, `rgba(${base},${day ? .055 : .085})`);
    fill.addColorStop(1, `rgba(${base},0)`);
    ctx.fillStyle = fill;
    ctx.fillRect(d.atmoX - r, d.atmoY - r, r * 2, r * 2);
  }
  if (!moving && typeof Path2D !== 'undefined') {
    const surface = ctx.createLinearGradient(0, 0, frame.width, frame.height * .2);
    surface.addColorStop(0, day ? '#EFFBFF62' : '#32928D2F');
    surface.addColorStop(.45, day ? '#F2FFFB64' : '#5297B022');
    surface.addColorStop(.76, day ? '#FFFFF073' : '#C2A27716');
    surface.addColorStop(1, day ? '#FBFFFF85' : '#DAB26718');
    const rim = ctx.createLinearGradient(0, 0, 0, frame.height);
    rim.addColorStop(.15, day ? '#FFFFFFB3' : '#B0FDEC2F');
    rim.addColorStop(.5, day ? '#FFFFFF95' : '#96D3E127');
    rim.addColorStop(.9, day ? '#83B3AC44' : '#65888D33');
    for (const [i, path] of contours(frame).entries()) {
      ctx.save();
      ctx.translate(0, 3 - i * .5);
      ctx.strokeStyle = day ? '#2E626319' : '#00141D55';
      ctx.stroke(path);
      ctx.restore();
      ctx.fillStyle = surface;
      ctx.fill(path, 'evenodd');
      ctx.strokeStyle = rim;
      ctx.lineWidth = i === 0 ? 1.1 : .8;
      ctx.stroke(path);
    }
  }
  ctx.restore();
}
