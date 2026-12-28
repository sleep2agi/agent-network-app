import type { StudioSky } from './studio-palette';
import type { ProjectedPanorama3DFrame, ProjectedStar3D } from './studio-panorama-3d';

// Keep the map background neutral in both the canvas and native SVG renderers.
export const PAPER_SKY = { center: '#FFFEFC', middle: '#FBFCFC', edge: '#F6F8FA' };
export const NIGHT_SKY = { center: '#132C59', middle: '#0B1732', edge: '#060B16' };

// Projector mode draws light from the existing team centres, leaving the
// roster, hierarchy and interaction geometry entirely in the projection.
export const STAGE_SKY: StudioSky = { center: '#0B2035', middle: '#071426', edge: '#030915' };

export function stageOpacity(person: ProjectedStar3D, overview: boolean) {
  if (!overview || !person.star.isUngrouped || person.star.visualStatus === 'offline') return person.alpha;
  return Math.max(person.alpha, .41 + .24 * person.depthNorm);
}

function teamLight(ctx: CanvasRenderingContext2D, frame: ProjectedPanorama3DFrame, moving: boolean) {
  if (frame.zoomStage !== 'out' || !frame.teams.length) return;
  // Large atmospheric patches follow departments, small pools follow teams.
  // Bake them into the existing background once, never in the animation loop.
  const wash = (x: number, y: number, radius: number, color: string, alpha: number) => {
    const light = ctx.createRadialGradient(x, y, 0, x, y, radius);
    light.addColorStop(0, `rgba(${color},${alpha})`);
    light.addColorStop(.46, `rgba(${color},${alpha * .40})`);
    light.addColorStop(1, `rgba(${color},0)`);
    ctx.fillStyle = light;
    ctx.fillRect(x - radius, y - radius, radius * 2, radius * 2);
  };
  const tints = { ice: '40,138,245', periwinkle: '82,104,225', champagne: '16,165,184' };
  for (const d of frame.domains.slice(0, 6)) {
    wash(d.atmoX, d.atmoY, Math.max(70, d.atmoR), tints[d.domain.tint], .14);
  }
  if (moving) return;
  for (const { x, y, r, team } of frame.teams) {
    const radius = Math.min(165, Math.max(40, r * 1.86));
    wash(x, y, radius, tints[team.domainTint], .30);
    wash(x, y, radius * .54, '112,206,255', .12);
  }
}

// Cap only the background. The main canvas always paints the people,
// handoffs, and labels from the current projection at its own resolution.
interface BackdropSurface {
  ctx: CanvasRenderingContext2D;
  still?: { frame: ProjectedPanorama3DFrame; day: boolean; sky: StudioSky };
}
const skies = new WeakMap<HTMLCanvasElement, BackdropSurface>();

export function paintBackdrop(target: CanvasRenderingContext2D, frame: ProjectedPanorama3DFrame, day: boolean, moving: boolean,
  sky: StudioSky = day ? PAPER_SKY : NIGHT_SKY) {
  const { width, height } = frame;
  if (width <= 0 || height <= 0) return;
  const owner = target.canvas;
  let surface = skies.get(owner);
  if (!surface) {
    const ctx = owner.ownerDocument.createElement('canvas').getContext('2d', { alpha: false });
    if (!ctx) {
      target.fillStyle = sky.middle;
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
  if (!moving && still?.frame === frame && still.day === day && still.sky === sky) {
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
  const shade = ctx.createRadialGradient(width / 2, height / 2, 0, width / 2, height / 2, Math.hypot(width, height) / 2);
  shade.addColorStop(0, sky.center);
  shade.addColorStop(.56, sky.middle);
  shade.addColorStop(1, sky.edge);
  ctx.fillStyle = shade;
  ctx.fillRect(0, 0, width, height);
  if (!day && sky === STAGE_SKY) teamLight(ctx, frame, moving);
  else drawRelief(ctx, frame, day, moving, sky.tint);
  if (!moving) surface.still = { frame, day, sky };
  target.drawImage(ctx.canvas, 0, 0, width, height);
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
  const paths = [.09, .82, 2.4].map(level => {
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

// The map keeps the client's white point. A sparse plotting grid and a
// raised edge distinguish the teams from the space between them.
export function paperGrid(width: number, height: number) {
  let path = '';
  for (let y = 28; y < height; y += 56) {
    for (let x = 28; x < width; x += 56) path += `M${x - 2} ${y}h4m-2 -2v4`;
  }
  return path;
}

export const PAPER_DOMAINS = {
  ice: { ink: '#456C9E', fill: '#E4EFFF', rim: '#B4CDEA' },
  champagne: { ink: '#6368A0', fill: '#EDEDFB', rim: '#C6CAF0' },
  periwinkle: { ink: '#427489', fill: '#DFEFF6', rim: '#B7D9E6' },
} as const;
const workingTeam = { fill: '#CEF3EA', rim: '#61BBA6' };

const directions = Array.from({ length: 20 }, (_, i) => {
  const bearing = Math.PI * i / 10;
  return { x: Math.cos(bearing), y: Math.sin(bearing) };
});

export function paperTeams(frame: ProjectedPanorama3DFrame) {
  const groups = new Map<string, typeof frame.stars>();
  for (const person of frame.stars) {
    if (person.star.isUngrouped) continue;
    const id = person.star.teamId;
    const team = groups.get(id);
    if (team) team.push(person);
    else groups.set(id, [person]);
  }
  const pad = Math.min(26, Math.max(10, frame.width / 79 * frame.camera.zoom ** .77));
  const areas = [];
  for (const [id, people] of groups) {
    if (people.length < 2) continue;
    if (!people.some(p => p.x >= -pad && p.x <= frame.width + pad && p.y >= -pad && p.y <= frame.height + pad)) continue;
    // Sample the outermost person in each direction, then round the rim
    // between adjacent samples. Linear in roster size, independent of DPI.
    const rim = directions.map(d => {
      let anchor = people[0], furthest = -Infinity;
      for (const p of people) {
        const distance = p.x * d.x + p.y * d.y;
        if (distance > furthest) { anchor = p; furthest = distance; }
      }
      return { x: anchor.x + d.x * pad, y: anchor.y + d.y * pad };
    });
    // Smooth the samples cyclically so the first and last edges meet
    // with identical curvature, even for a team of just two.
    const curve = rim.map((point, i) => {
      const prev = rim[(i + rim.length - 1) % rim.length], next = rim[(i + 1) % rim.length];
      return { x: (prev.x + 2 * point.x + next.x) / 4, y: (prev.y + 2 * point.y + next.y) / 4 };
    });
    const halfway = (p: typeof curve[number], q: typeof curve[number]) =>
      `${((p.x + q.x) / 2).toFixed(1)} ${((p.y + q.y) / 2).toFixed(1)}`;
    let path = 'M' + halfway(curve[curve.length - 1], curve[0]);
    for (const [i, p] of curve.entries()) {
      path += `Q${p.x.toFixed(1)} ${p.y.toFixed(1)} ${halfway(p, curve[(i + 1) % curve.length])}`;
    }
    // Count direct workers here. A busy child must not light every parent.
    const working = people.some(p => p.star.visualStatus === 'working');
    areas.push({ id, path: path + 'Z', working, ...PAPER_DOMAINS[people[0].star.domainTint], ...(working ? workingTeam : {}) });
  }
  return areas;
}

export function drawRelief(ctx: CanvasRenderingContext2D, frame: ProjectedPanorama3DFrame, day: boolean, moving: boolean, tint?: string) {
  if (day) {
    if (!frame.teams.length || typeof Path2D === 'undefined') return;
    ctx.save();
    if (!moving) {
      ctx.strokeStyle = 'rgba(61,99,151,.16)';
      ctx.lineWidth = .85;
      ctx.stroke(new Path2D(paperGrid(frame.width, frame.height)));
    }
    for (const area of paperTeams(frame)) {
      const path = new Path2D(area.path);
      if (!moving) {
        ctx.save();
        ctx.translate(0, area.working ? 4 : 2);
        ctx.fillStyle = area.rim;
        ctx.globalAlpha = .44;
        ctx.fill(path);
        ctx.restore();
      }
      ctx.globalAlpha = area.working ? .91 : .84;
      ctx.fillStyle = area.fill;
      ctx.fill(path);
      if (!moving) {
        ctx.strokeStyle = '#FFFFFF';
        ctx.lineWidth = 4;
        ctx.stroke(path);
        ctx.strokeStyle = area.rim;
        ctx.lineWidth = area.working ? 1.5 : .85;
        ctx.stroke(path);
      }
    }
    ctx.restore();
    return;
  }
  if (frame.zoomStage !== 'out' || !frame.teams.length) return;
  ctx.save();
  for (const d of frame.domains.slice(0, 6)) {
    const base = d.domain.tint === 'ice' ? '43,115,239' : d.domain.tint === 'champagne' ? '91,103,218' : '40,149,203';
    const r = Math.max(45, d.atmoR * .97);
    const fill = ctx.createRadialGradient(d.atmoX, d.atmoY, 0, d.atmoX, d.atmoY, r);
    fill.addColorStop(0, tint ? tint + '12' : `rgba(${base},${.10})`);
    fill.addColorStop(.5, tint ? tint + '07' : `rgba(${base},${.04})`);
    fill.addColorStop(1, tint ? tint + '00' : `rgba(${base},0)`);
    ctx.fillStyle = fill;
    ctx.fillRect(d.atmoX - r, d.atmoY - r, r * 2, r * 2);
  }
  if (!moving && typeof Path2D !== 'undefined') {
    const surface = ctx.createLinearGradient(0, 0, frame.width, frame.height * .2);
    surface.addColorStop(0, tint ? tint + '0B' : '#2055AC14');
    surface.addColorStop(.45, tint ? tint + '10' : '#3879DF13');
    surface.addColorStop(.76, tint ? tint + '09' : '#4E74CC0E');
    surface.addColorStop(1, tint ? tint + '0C' : '#485FD914');
    const rim = ctx.createLinearGradient(0, 0, 0, frame.height);
    rim.addColorStop(.15, tint ? tint + '3A' : '#A1C5FF30');
    rim.addColorStop(.5, tint ? tint + '34' : '#629EFF32');
    rim.addColorStop(.9, tint ? tint + '2A' : '#4379D337');
    for (const [i, path] of contours(frame).entries()) {
      ctx.save();
      ctx.translate(0, 3 - i * .5);
      ctx.strokeStyle = tint ? '#00000028' : '#08113255';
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
