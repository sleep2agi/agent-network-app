import type { ProjectedPanorama3DFrame } from './studio-panorama-3d';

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
    ctx.strokeStyle = day ? 'rgba(53,97,121,.045)' : 'rgba(179,211,230,.045)';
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
const relief = new WeakMap<ProjectedPanorama3DFrame, Path2D[]>();
function contours(frame: ProjectedPanorama3DFrame) {
  const cached = relief.get(frame);
  if (cached) return cached;
  const step = Math.max(4, Math.ceil(Math.max(frame.width, frame.height) / 240));
  const nx = Math.ceil(frame.width / step) + 1, ny = Math.ceil(frame.height / step) + 1;
  const field = new Float32Array(nx * ny);
  for (const { team, x, y, r } of frame.teams) {
    if (team.isUngrouped || team.count < 2) continue;
    const w = Math.max(32, r * 2.85) / step;
    const h = w * .81;
    const cx = x / step, cy = y / step;
    for (let j = Math.max(0, Math.ceil(cy - h)); j <= Math.min(ny - 1, cy + h); j++) {
      const v = 1 - ((j - cy) / h) ** 2;
      for (let i = Math.max(0, Math.ceil(cx - w)); i <= Math.min(nx - 1, cx + w); i++) {
        const d = v - ((i - cx) / w) ** 2;
        if (d > 0) field[j * nx + i] += d * d;
      }
    }
  }
  const paths = [.06, .28, .64].map(level => {
    const path = new Path2D();
    // Interpolate two crossings per contour segment within each grid cell.
    for (let j = 0; j < ny - 1; j++) for (let i = 0; i < nx - 1; i++) {
      const p = j * nx + i;
      const a = field[p], b = field[p + 1], c = field[p + nx + 1], d = field[p + nx];
      if (Math.max(a, b, c, d) < level || Math.min(a, b, c, d) >= level) continue;
      const hits: number[] = [];
      if ((a < level) !== (b < level)) hits.push(i + (level - a) / (b - a), j);
      if ((b < level) !== (c < level)) hits.push(i + 1, j + (level - b) / (c - b));
      if ((c < level) !== (d < level)) hits.push(i + (level - d) / (c - d), j + 1);
      if ((a < level) !== (d < level)) hits.push(i, j + (level - a) / (d - a));
      for (let k = 0; k < hits.length; k += 4) {
        path.moveTo(hits[k] * step, hits[k + 1] * step);
        path.lineTo(hits[k + 2] * step, hits[k + 3] * step);
      }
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
    ctx.lineWidth = .82;
    ctx.strokeStyle = day ? 'rgba(39,99,108,.135)' : 'rgba(139,200,215,.123)';
    for (const path of contours(frame)) ctx.stroke(path);
  }
  ctx.restore();
}
