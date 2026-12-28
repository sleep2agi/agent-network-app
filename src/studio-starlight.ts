// The base canvas owns layout, labels and hit targets. This transparent layer
// only paints light over their current positions, without reprojecting the graph.
import type { ProjectedArc3D } from './studio-panorama-3d';

export interface Glint { x: number; y: number; r: number; phase: number; color: string; alpha: number; work?: boolean }
export interface Trace {
  arc: ProjectedArc3D; alpha: number; day?: boolean; featured?: boolean;
  headings?: { x: number; y: number; half: number; halfHeight?: number }[];
}

export function lightPhase(id: string): number {
  let h = 0;
  for (let i = 0; i < id.length; i++) h = Math.imul(h ^ id.charCodeAt(i), 0x45d9f3b);
  h = Math.imul(h ^ (h >>> 16), 0x45d9f3b);
  return ((h ^ (h >>> 16)) >>> 0) / 0x100000000;
}

export function tracePoint(points: ProjectedArc3D['points'], fraction: number) {
  const u = Math.max(0, Math.min(1, fraction)) * (points.length - 1);
  const i = Math.floor(u);
  const a = points[i];
  const b = points[Math.min(points.length - 1, i + 1)];
  return { x: a.x + (b.x - a.x) * (u - i), y: a.y + (b.y - a.y) * (u - i) };
}

// Taper the diffraction spikes to zero at their tips. A glint changes
// luminance only. The core radius always carries the same grade.
export function glint(ctx: CanvasRenderingContext2D, x: number, y: number, r: number) {
  const w = Math.min(1.65, r * 0.095);
  ctx.beginPath();
  ctx.moveTo(x - r, y);
  ctx.lineTo(x - w, y - w);
  ctx.lineTo(x, y - r * 0.68);
  ctx.lineTo(x + w, y - w);
  ctx.lineTo(x + r, y);
  ctx.lineTo(x + w, y + w);
  ctx.lineTo(x, y + r * 0.68);
  ctx.lineTo(x - w, y + w);
  ctx.closePath();
  ctx.fill();
}

function drawTrace(ctx: CanvasRenderingContext2D, { arc, alpha, day, featured, headings }: Trace, phase: number) {
  const color = arc.kind === 'delivery' ? (day ? '#C85609' : '#FFAA52') : (day ? '#165DD7' : '#5DA1FF');
  const { x, y } = tracePoint(arc.points, phase);
  const a = arc.points[0], b = arc.points[arc.points.length - 1];
  const span = Math.hypot(b.x - a.x, b.y - a.y);
  // The static star layer owns the endpoint ring, including with reduced motion.
  // Fade before wrapping so a signal never appears to travel backwards.
  let strength = alpha * Math.min(1, phase * 10, (1 - phase) * 10);
  // Fade under a team name instead of crossing it with an opaque arrow.
  if (headings) for (const label of headings) {
    const gap = Math.max(Math.abs(label.x - x) - label.half, Math.abs(label.y - y) - (label.halfHeight ?? 8));
    if (gap < 10) strength *= Math.max(.08, gap / 10);
  }
  ctx.strokeStyle = color;
  ctx.fillStyle = color;
  ctx.lineCap = 'round';
  let next = { x, y };
  for (let i = 1; i <= 12; i++) {
    const prev = tracePoint(arc.points, phase - i * 0.025);
    const f = 1 - i / 13;
    ctx.globalAlpha = strength * f * f;
    ctx.lineWidth = featured ? 1.1 + 2.8 * f : 0.85 + 1.6 * f;
    ctx.beginPath();
    ctx.moveTo(prev.x, prev.y);
    ctx.lineTo(next.x, next.y);
    ctx.stroke();
    next = prev;
  }
  ctx.globalAlpha = strength;
  // A directional fold distinguishes the current handoff even when the
  // user prefers a still scene. Short hops keep the unobtrusive dot.
  if (featured && span >= 76) {
    const behind = tracePoint(arc.points, phase - .015);
    ctx.save();
    ctx.translate(x, y);
    ctx.rotate(Math.atan2(y - behind.y, x - behind.x));
    ctx.beginPath();
    ctx.moveTo(11, 0);
    ctx.lineTo(-8, 7);
    ctx.lineTo(-4, 0);
    ctx.lineTo(-8, -7);
    ctx.closePath();
    ctx.lineJoin = 'round';
    ctx.lineWidth = 3;
    ctx.strokeStyle = day ? '#FFFFFF' : '#0A1734';
    ctx.stroke();
    ctx.fill();
    ctx.beginPath();
    ctx.moveTo(-4, 0);
    ctx.lineTo(6, 0);
    ctx.strokeStyle = day ? '#FFF9E9' : '#694528';
    ctx.lineWidth = 1;
    ctx.stroke();
    ctx.restore();
    return;
  }
  if (day) {
    ctx.beginPath();
    ctx.arc(x, y, featured && span >= 24 ? 3.8 : 2.8, 0, 2 * Math.PI);
    ctx.fill();
  } else {
    const radius = Math.min(12, Math.max(4, span / 2));
    const halo = ctx.createRadialGradient(x, y, 0, x, y, radius);
    halo.addColorStop(0, color);
    halo.addColorStop(0.24, color + '83');
    halo.addColorStop(1, color + '00');
    ctx.fillStyle = halo;
    ctx.fillRect(x - radius, y - radius, 2 * radius, 2 * radius);
  }
  ctx.fillStyle = '#ffffff';
  ctx.beginPath();
  ctx.arc(x, y, 1.75, 0, 2 * Math.PI);
  ctx.fill();
}

export function tracePhase(seconds: number | null, offset: number, trace: Trace) {
  if (seconds !== null) return (seconds / (2.4 + offset * 1.7) + offset) % 1;
  const base = .44 + offset * .27;
  const { day, featured, headings, arc } = trace;
  if (!day || !featured || !headings?.length) return base;
  // A moving arrow soon clears a label. A still one would stay clipped forever.
  // Search outwards on this very path for room for its 11px tip and 1.5px stroke.
  for (let i = 0; i <= 28; i++) {
    const phase = base + (i % 2 ? 1 : -1) * Math.ceil(i / 2) * .04;
    if (phase < .15 || phase > .85) continue;
    const { x, y } = tracePoint(arc.points, phase);
    if (headings.every(h => Math.abs(h.x - x) >= h.half + 13 ||
      Math.abs(h.y - y) >= (h.halfHeight ?? 8) + 13)) return phase;
  }
  return base;
}

export function paintMovingTraces(ctx: CanvasRenderingContext2D, traces: Trace[]) {
  const seconds = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ? null : performance.now() / 1000;
  for (const trace of traces) drawTrace(ctx, trace, tracePhase(seconds, lightPhase(trace.arc.id), trace));
}

export function illuminate(
  canvas: HTMLCanvasElement, width: number, height: number,
  lights: Glint[], traces: Trace[],
  still = false,
  mask?: Path2D,
): (() => void) | undefined {
  const dpr = Math.min(window.devicePixelRatio || 1, 1.5);
  const w = Math.round(width * dpr), h = Math.round(height * dpr);
  if (canvas.width !== w) canvas.width = w;
  if (canvas.height !== h) canvas.height = h;
  const ctx = canvas.getContext('2d');
  if (!ctx) return;
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.clearRect(0, 0, width, height);
  if (!lights.length && !traces.length) return;
  const reduce = window.matchMedia?.('(prefers-reduced-motion: reduce)');
  // Hundreds of simultaneously busy nodes still keep their coloured cores.
  // Sample only the extra glints, never the actual node or delivery data.
  const sparkle = lights.length <= 64 ? lights :
    Array.from({ length: 64 }, (_, i) => lights[Math.floor(i * lights.length / 64)]);
  const paths = traces.map(trace => ({ trace, offset: lightPhase(trace.arc.id) }));
  const paint = (seconds: number | null) => {
    ctx.clearRect(0, 0, width, height);
    if (mask) {
      ctx.save();
      ctx.clip(mask, 'evenodd');
    }
    for (const s of sparkle) {
      if (s.work) {
        if (seconds === null) continue;
        const phase = (seconds * .38 + s.phase) % 1;
        ctx.globalAlpha = s.alpha * (1 - phase) * .7;
        ctx.strokeStyle = s.color;
        ctx.lineWidth = 1.5;
        ctx.beginPath();
        ctx.arc(s.x, s.y, s.r - 8 + phase * 11, 0, Math.PI * 2);
        ctx.stroke();
        continue;
      }
      const wave = Math.sin(seconds === null ? 0 : seconds * (0.85 + s.phase) + s.phase * 6.28);
      const peak = Math.pow(0.5 + wave * 0.5, 6);
      ctx.globalAlpha = s.alpha * (0.15 + 0.85 * peak);
      ctx.fillStyle = s.color;
      glint(ctx, s.x, s.y, s.r);
    }
    for (const { trace, offset } of paths) {
      const phase = tracePhase(seconds, offset, trace);
      drawTrace(ctx, trace, phase);
    }
    ctx.globalAlpha = 1;
    if (mask) ctx.restore();
  };

  if (still) {
    paint(null);
    return;
  }
  let raf = 0;
  let last = -Infinity;
  let visible = true;
  const tick = (now: number) => {
    if (now - last >= 1000 / 24 - 1) {
      paint(now / 1000);
      last = now;
    }
    raf = requestAnimationFrame(tick);
  };
  const sync = () => {
    cancelAnimationFrame(raf);
    if (document.hidden || !visible) return;
    if (reduce?.matches) paint(null);
    else { last = -Infinity; tick(performance.now()); }
  };
  const observer = typeof IntersectionObserver === 'function' ? new IntersectionObserver(([entry]) => {
    if (visible !== entry.isIntersecting) {
      visible = entry.isIntersecting;
      sync();
    }
  }) : null;
  observer?.observe(canvas);
  reduce?.addEventListener?.('change', sync);
  document.addEventListener('visibilitychange', sync);
  sync();
  return () => {
    observer?.disconnect();
    cancelAnimationFrame(raf);
    reduce?.removeEventListener?.('change', sync);
    document.removeEventListener('visibilitychange', sync);
  };
}
