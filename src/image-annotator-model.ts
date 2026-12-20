// #6147 (PR 1) — Pure cross-platform image annotation core model, coordinate transforms,
// geometry helpers, and lossless native-resolution <canvas> compositing engine.
//
// Design invariants:
//   - Zero React Native / Expo / DOM global dependencies so both browser Web/Tauri and
//     headless Bun/Node unit tests execute identically.
//   - All stored geometry uses normalized image coordinates in [0, 1], independent of
//     preview scale, screen DPR, or container aspect ratio.
//   - Relative stroke widths scale with the image short side `min(width, height)` so
//     600px screenshots and 4K photos share consistent visual weight.
//   - Shared geometry helpers (`pointsToSvgPath`, `computeArrowGeometry`, `computeMosaicCells`)
//     keep PR 2's `react-native-svg` live preview pixel-aligned with `<canvas>` export.

// ── Tools, colors, and relative stroke presets ─────────────────────────────

export type AnnotatorTool = 'pen' | 'arrow' | 'rect' | 'ellipse' | 'mosaic' | 'crop';

export const ANNOTATOR_TOOLS: readonly AnnotatorTool[] = ['pen', 'arrow', 'rect', 'ellipse', 'mosaic', 'crop'] as const;

/** Default full-image crop rectangle in normalized [0, 1] space. */
export const FULL_CROP_RECT: Readonly<NormalizedRect> = { x: 0, y: 0, w: 1, h: 1 };

/** Minimum normalized crop width/height (8% of image dimension) so crop never collapses. */
export const MIN_CROP_SIZE = 0.08;

/** Five high-contrast preset colors (default: highlight red #EF4444). */
export const ANNOTATOR_COLORS = [
  '#EF4444',
  '#F59E0B',
  '#22C55E',
  '#3B82F6',
  '#FFFFFF',
] as const;

export type AnnotatorColor = (typeof ANNOTATOR_COLORS)[number];

export const DEFAULT_ANNOTATOR_COLOR: AnnotatorColor = '#EF4444';

export type AnnotatorStrokeSize = 'thin' | 'medium' | 'thick';

export const ANNOTATOR_STROKE_SIZES: readonly AnnotatorStrokeSize[] = ['thin', 'medium', 'thick'] as const;

export const DEFAULT_STROKE_SIZE: AnnotatorStrokeSize = 'medium';

/** Relative vector stroke width as a fraction of `min(width, height)`. */
export const STROKE_WIDTH_RATIOS: Readonly<Record<AnnotatorStrokeSize, number>> = {
  thin: 0.0045,
  medium: 0.0085,
  thick: 0.015,
};

/** Relative mosaic brush diameter as a fraction of `min(width, height)`. */
export const MOSAIC_BRUSH_RATIOS: Readonly<Record<AnnotatorStrokeSize, number>> = {
  thin: 0.028,
  medium: 0.048,
  thick: 0.075,
};

/** Relative mosaic cell edge length as a fraction of `min(width, height)`. */
export const MOSAIC_BLOCK_RATIOS: Readonly<Record<AnnotatorStrokeSize, number>> = {
  thin: 0.012,
  medium: 0.018,
  thick: 0.026,
};

/** High-contrast fallback palette when pixel readback is blocked (e.g., tainted canvas). */
export const MOSAIC_FALLBACK_COLORS: readonly [string, string] = ['#1F2937', '#374151'] as const;

/** Minimum normalized movement step while recording freehand points (reduces pointer jitter). */
export const MIN_POINT_STEP = 0.0025;

/** Default Ramer-Douglas-Peucker simplification epsilon (normalized [0, 1] units). */
export const DEFAULT_SIMPLIFY_EPSILON = 0.0018;

/** Safety cap on simplified points per stroke to prevent oversized payloads. */
export const MAX_SIMPLIFIED_POINTS = 512;

/** Safety cap on raw points captured during a single active gesture. */
export const MAX_RAW_STROKE_POINTS = 4096;

/** Minimum drag length (normalized) required to commit an arrow or rect stroke. */
export const MIN_SHAPE_DRAG = 0.005;

/** Maximum undo snapshots retained in memory. */
export const MAX_UNDO_HISTORY = 100;

// ── Core geometric & annotation types ──────────────────────────────────────

export interface NormalizedPoint {
  x: number;
  y: number;
}

export interface NormalizedRect {
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface Size2D {
  width: number;
  height: number;
}

export interface ViewportRect {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface PenAnnotation {
  id: string;
  tool: 'pen';
  color: string;
  size: AnnotatorStrokeSize;
  points: readonly NormalizedPoint[];
}

export interface ArrowAnnotation {
  id: string;
  tool: 'arrow';
  color: string;
  size: AnnotatorStrokeSize;
  start: NormalizedPoint;
  end: NormalizedPoint;
}

export interface RectAnnotation {
  id: string;
  tool: 'rect';
  color: string;
  size: AnnotatorStrokeSize;
  start: NormalizedPoint;
  end: NormalizedPoint;
  rect: NormalizedRect;
}

export interface EllipseAnnotation {
  id: string;
  tool: 'ellipse';
  color: string;
  size: AnnotatorStrokeSize;
  start: NormalizedPoint;
  end: NormalizedPoint;
  rect: NormalizedRect;
}

export interface MosaicAnnotation {
  id: string;
  tool: 'mosaic';
  size: AnnotatorStrokeSize;
  points: readonly NormalizedPoint[];
}

export type AnnotationItem =
  | PenAnnotation
  | ArrowAnnotation
  | RectAnnotation
  | EllipseAnnotation
  | MosaicAnnotation;

export type CropHandle = 'nw' | 'ne' | 'sw' | 'se' | 'n' | 's' | 'w' | 'e' | 'move' | 'new';

export interface ActiveCropDrag {
  handle: CropHandle;
  start: NormalizedPoint;
  origin: NormalizedRect;
}

export interface PixelCropRect {
  originX: number;
  originY: number;
  width: number;
  height: number;
}

export interface AnnotatorHistorySnapshot {
  readonly items: readonly AnnotationItem[];
  readonly crop: NormalizedRect;
}

export interface AnnotatorState {
  tool: AnnotatorTool;
  color: string;
  strokeSize: AnnotatorStrokeSize;
  items: readonly AnnotationItem[];
  active: AnnotationItem | null;
  crop: NormalizedRect;
  activeCrop: ActiveCropDrag | null;
  undoStack: readonly AnnotatorHistorySnapshot[];
  redoStack: readonly AnnotatorHistorySnapshot[];
  nextSeq: number;
}

export interface CreateAnnotatorStateOptions {
  tool?: AnnotatorTool;
  color?: string;
  strokeSize?: AnnotatorStrokeSize;
  items?: readonly AnnotationItem[];
  crop?: NormalizedRect;
}

export interface EllipseGeometry {
  cx: number;
  cy: number;
  rx: number;
  ry: number;
  valid: boolean;
}

export interface ArrowGeometry {
  start: { x: number; y: number };
  tip: { x: number; y: number };
  shaftEnd: { x: number; y: number };
  leftWing: { x: number; y: number };
  rightWing: { x: number; y: number };
  headLength: number;
  headHalfWidth: number;
  length: number;
  valid: boolean;
}

export interface MosaicCell {
  col: number;
  row: number;
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface ImageDataLike {
  readonly width: number;
  readonly height: number;
  readonly data: Uint8ClampedArray | ArrayLike<number>;
}

/** Structural subset of `CanvasRenderingContext2D` needed for lossless compositing. */
export interface Canvas2DLike {
  save(): void;
  restore(): void;
  beginPath(): void;
  closePath(): void;
  moveTo(x: number, y: number): void;
  lineTo(x: number, y: number): void;
  quadraticCurveTo(cpx: number, cpy: number, x: number, y: number): void;
  arc(x: number, y: number, radius: number, startAngle: number, endAngle: number): void;
  ellipse?: (
    x: number,
    y: number,
    radiusX: number,
    radiusY: number,
    rotation: number,
    startAngle: number,
    endAngle: number,
  ) => void;
  stroke(): void;
  fill(): void;
  fillRect(x: number, y: number, w: number, h: number): void;
  strokeRect(x: number, y: number, w: number, h: number): void;
  getImageData?: (sx: number, sy: number, sw: number, sh: number) => ImageDataLike;
  strokeStyle: unknown;
  fillStyle: unknown;
  lineWidth: number;
  lineCap: string;
  lineJoin: string;
}

// ── Clamping, normalization, and scaling helpers ───────────────────────────

export function clamp01(value: number): number {
  if (!Number.isFinite(value)) return 0;
  if (value <= 0) return 0;
  if (value >= 1) return 1;
  return value;
}

export function clampPoint(point: NormalizedPoint): NormalizedPoint {
  return {
    x: clamp01(point.x),
    y: clamp01(point.y),
  };
}

/** Normalize any two opposite corners (arbitrary drag direction) into `{ x, y, w, h }` within `[0, 1]`. */
export function normalizeRect(start: NormalizedPoint, end: NormalizedPoint): NormalizedRect {
  const sx = clamp01(start.x);
  const sy = clamp01(start.y);
  const ex = clamp01(end.x);
  const ey = clamp01(end.y);
  const x = Math.min(sx, ex);
  const y = Math.min(sy, ey);
  return {
    x,
    y,
    w: Math.max(0, Math.max(sx, ex) - x),
    h: Math.max(0, Math.max(sy, ey) - y),
  };
}

/** Convert relative stroke size to target pixels scaled by `min(width, height)`. */
export function resolveStrokeWidthPx(
  size: AnnotatorStrokeSize,
  width: number,
  height: number,
  minPx = 1,
): number {
  const shortSide = Math.min(width, height);
  if (!Number.isFinite(shortSide) || shortSide <= 0) return minPx;
  const ratio = STROKE_WIDTH_RATIOS[size] ?? STROKE_WIDTH_RATIOS.medium;
  return Math.max(minPx, shortSide * ratio);
}

/** Convert relative mosaic brush diameter to target pixels scaled by `min(width, height)`. */
export function resolveMosaicBrushPx(
  size: AnnotatorStrokeSize,
  width: number,
  height: number,
  minPx = 8,
): number {
  const shortSide = Math.min(width, height);
  if (!Number.isFinite(shortSide) || shortSide <= 0) return minPx;
  const ratio = MOSAIC_BRUSH_RATIOS[size] ?? MOSAIC_BRUSH_RATIOS.medium;
  return Math.max(minPx, shortSide * ratio);
}

/** Convert relative mosaic cell edge length to integer pixels (`>= 2`). */
export function resolveMosaicBlockPx(
  size: AnnotatorStrokeSize,
  width: number,
  height: number,
  minPx = 2,
): number {
  const shortSide = Math.min(width, height);
  if (!Number.isFinite(shortSide) || shortSide <= 0) return Math.max(2, Math.floor(minPx));
  const ratio = MOSAIC_BLOCK_RATIOS[size] ?? MOSAIC_BLOCK_RATIOS.medium;
  return Math.max(Math.max(2, Math.floor(minPx)), Math.round(shortSide * ratio));
}

// ── Point decimation / Ramer-Douglas-Peucker simplification ────────────────

function pointSegmentDistance(
  p: NormalizedPoint,
  a: NormalizedPoint,
  b: NormalizedPoint,
): number {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const lenSq = dx * dx + dy * dy;
  if (lenSq <= 1e-12) {
    return Math.hypot(p.x - a.x, p.y - a.y);
  }
  const t = Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / lenSq));
  const projX = a.x + t * dx;
  const projY = a.y + t * dy;
  return Math.hypot(p.x - projX, p.y - projY);
}

/**
 * Iterative Ramer-Douglas-Peucker simplification with hard point-count ceiling.
 * Preserves endpoints and key curvature while keeping payload size bounded.
 */
export function simplifyPoints(
  rawPoints: readonly NormalizedPoint[],
  epsilon: number = DEFAULT_SIMPLIFY_EPSILON,
  maxPoints: number = MAX_SIMPLIFIED_POINTS,
): NormalizedPoint[] {
  if (rawPoints.length === 0) return [];
  const points = rawPoints.map(clampPoint);
  if (points.length <= 2) return points;

  const eps = Number.isFinite(epsilon) && epsilon >= 0 ? epsilon : DEFAULT_SIMPLIFY_EPSILON;
  const cap = Number.isFinite(maxPoints) && maxPoints >= 2 ? Math.floor(maxPoints) : MAX_SIMPLIFIED_POINTS;

  const keep = new Uint8Array(points.length);
  keep[0] = 1;
  keep[points.length - 1] = 1;

  const stack: Array<[number, number]> = [[0, points.length - 1]];
  while (stack.length > 0) {
    const [startIdx, endIdx] = stack.pop()!;
    let maxDist = -1;
    let splitIdx = -1;
    const a = points[startIdx];
    const b = points[endIdx];
    for (let i = startIdx + 1; i < endIdx; i++) {
      const dist = pointSegmentDistance(points[i], a, b);
      if (dist > maxDist) {
        maxDist = dist;
        splitIdx = i;
      }
    }
    if (splitIdx !== -1 && maxDist > eps) {
      keep[splitIdx] = 1;
      stack.push([startIdx, splitIdx], [splitIdx, endIdx]);
    }
  }

  const simplified: NormalizedPoint[] = [];
  for (let i = 0; i < points.length; i++) {
    if (keep[i]) simplified.push(points[i]);
  }

  if (simplified.length <= cap) return simplified;

  // Deterministic uniform stride downsampling preserving exact start & end points.
  const sampled: NormalizedPoint[] = [simplified[0]];
  const lastIdx = simplified.length - 1;
  const interiorSlots = cap - 2;
  for (let i = 1; i <= interiorSlots; i++) {
    const idx = Math.round((i * lastIdx) / (cap - 1));
    sampled.push(simplified[idx]);
  }
  sampled.push(simplified[lastIdx]);
  return sampled;
}

// ── Shared vector geometry (SVG + Canvas pixel-aligned) ────────────────────

/**
 * Compute pixel-space shaft and triangular arrowhead coordinates for an arrow annotation.
 * Identical geometry is shared by SVG preview and Canvas export.
 */
export function computeArrowGeometry(
  start: NormalizedPoint,
  end: NormalizedPoint,
  width: number,
  height: number,
  strokeWidthPx: number,
): ArrowGeometry {
  const s = clampPoint(start);
  const e = clampPoint(end);
  const w = Number.isFinite(width) && width > 0 ? width : 0;
  const h = Number.isFinite(height) && height > 0 ? height : 0;
  const sw = Number.isFinite(strokeWidthPx) && strokeWidthPx > 0 ? strokeWidthPx : 1;

  const sx = s.x * w;
  const sy = s.y * h;
  const ex = e.x * w;
  const ey = e.y * h;
  const dx = ex - sx;
  const dy = ey - sy;
  const length = Math.hypot(dx, dy);

  if (length < 1e-3 || w <= 0 || h <= 0) {
    const p = { x: sx, y: sy };
    return {
      start: p,
      tip: { x: ex, y: ey },
      shaftEnd: p,
      leftWing: p,
      rightWing: p,
      headLength: 0,
      headHalfWidth: 0,
      length: 0,
      valid: false,
    };
  }

  const ux = dx / length;
  const uy = dy / length;
  const headLength = Math.min(length * 0.45, Math.max(sw * 3.4, 10));
  const headHalfWidth = headLength * 0.48;

  const baseX = ex - ux * headLength;
  const baseY = ey - uy * headLength;
  const shaftEndX = ex - ux * (headLength * 0.72);
  const shaftEndY = ey - uy * (headLength * 0.72);

  return {
    start: { x: sx, y: sy },
    tip: { x: ex, y: ey },
    shaftEnd: { x: shaftEndX, y: shaftEndY },
    leftWing: {
      x: baseX - uy * headHalfWidth,
      y: baseY + ux * headHalfWidth,
    },
    rightWing: {
      x: baseX + uy * headHalfWidth,
      y: baseY - ux * headHalfWidth,
    },
    headLength,
    headHalfWidth,
    length,
    valid: true,
  };
}

/**
 * Compute pixel-space center and radii for an ellipse/circle annotation.
 * Identical geometry is shared by SVG `<Ellipse>` preview and Canvas export.
 */
export function computeEllipseGeometry(
  start: NormalizedPoint,
  end: NormalizedPoint,
  width: number,
  height: number,
): EllipseGeometry {
  const w = Number.isFinite(width) && width > 0 ? width : 0;
  const h = Number.isFinite(height) && height > 0 ? height : 0;
  const norm = normalizeRect(start, end);
  const rw = norm.w * w;
  const rh = norm.h * h;
  if (w <= 0 || h <= 0 || (rw < 0.5 && rh < 0.5)) {
    return {
      cx: norm.x * w,
      cy: norm.y * h,
      rx: 0,
      ry: 0,
      valid: false,
    };
  }
  const rx = rw / 2;
  const ry = rh / 2;
  return {
    cx: norm.x * w + rx,
    cy: norm.y * h + ry,
    rx,
    ry,
    valid: true,
  };
}

// ── Normalized Crop Geometry & Hit Testing (#6435) ─────────────────────────

/** Clamp a normalized crop box into `[0, 1]` while enforcing `minSize` width & height. */
export function clampCropRect(rect: NormalizedRect, minSize: number = MIN_CROP_SIZE): NormalizedRect {
  const minDim = Number.isFinite(minSize) ? Math.max(0.01, Math.min(1, minSize)) : MIN_CROP_SIZE;
  const w = Math.max(minDim, Math.min(1, Number.isFinite(rect.w) ? rect.w : 1));
  const h = Math.max(minDim, Math.min(1, Number.isFinite(rect.h) ? rect.h : 1));
  const x = Math.max(0, Math.min(1 - w, Number.isFinite(rect.x) ? rect.x : 0));
  const y = Math.max(0, Math.min(1 - h, Number.isFinite(rect.y) ? rect.y : 0));
  return { x, y, w, h };
}

/** True when `crop` trims away any edge compared to the full `[0, 0, 1, 1]` frame. */
export function isCroppedRect(crop?: NormalizedRect | null): boolean {
  if (!crop) return false;
  const c = clampCropRect(crop);
  return c.x > 1e-4 || c.y > 1e-4 || c.w < 1 - 1e-4 || c.h < 1 - 1e-4;
}

export function sameCropRect(a: NormalizedRect, b: NormalizedRect): boolean {
  return (
    Math.abs(a.x - b.x) <= 1e-5
    && Math.abs(a.y - b.y) <= 1e-5
    && Math.abs(a.w - b.w) <= 1e-5
    && Math.abs(a.h - b.h) <= 1e-5
  );
}

/**
 * Convert a normalized crop box to integer pixel bounds strictly within `width x height`
 * (`1 <= crop.width <= imgW - originX` and `1 <= crop.height <= imgH - originY`).
 */
export function resolvePixelCropRect(
  crop: NormalizedRect,
  width: number,
  height: number,
): PixelCropRect {
  const imgW = Math.max(1, Math.round(Number.isFinite(width) && width > 0 ? width : 1));
  const imgH = Math.max(1, Math.round(Number.isFinite(height) && height > 0 ? height : 1));
  const c = clampCropRect(crop);
  const x0 = Math.max(0, Math.min(imgW - 1, Math.round(c.x * imgW)));
  const y0 = Math.max(0, Math.min(imgH - 1, Math.round(c.y * imgH)));
  const x1 = Math.max(x0 + 1, Math.min(imgW, Math.round((c.x + c.w) * imgW)));
  const y1 = Math.max(y0 + 1, Math.min(imgH, Math.round((c.y + c.h) * imgH)));
  return {
    originX: x0,
    originY: y0,
    width: x1 - x0,
    height: y1 - y0,
  };
}

/**
 * Hit-test a normalized touch/pointer coordinate against the active crop frame:
 * corners (`nw`/`ne`/`sw`/`se`) -> edges (`n`/`s`/`w`/`e`) -> interior (`move`) -> exterior (`new`).
 */
export function hitTestCropHandle(
  point: NormalizedPoint,
  crop: NormalizedRect,
  radius?: { rx?: number; ry?: number },
): CropHandle {
  const p = clampPoint(point);
  const c = clampCropRect(crop);
  const rx = Math.max(0.02, Math.min(0.22, Number.isFinite(radius?.rx) ? radius!.rx! : 0.06));
  const ry = Math.max(0.02, Math.min(0.22, Number.isFinite(radius?.ry) ? radius!.ry! : 0.06));
  const x0 = c.x;
  const x1 = c.x + c.w;
  const y0 = c.y;
  const y1 = c.y + c.h;

  const nearW = Math.abs(p.x - x0) <= rx;
  const nearE = Math.abs(p.x - x1) <= rx;
  const nearN = Math.abs(p.y - y0) <= ry;
  const nearS = Math.abs(p.y - y1) <= ry;

  if (nearN && nearW) return 'nw';
  if (nearN && nearE) return 'ne';
  if (nearS && nearW) return 'sw';
  if (nearS && nearE) return 'se';

  if (nearN && p.x >= x0 - rx && p.x <= x1 + rx) return 'n';
  if (nearS && p.x >= x0 - rx && p.x <= x1 + rx) return 's';
  if (nearW && p.y >= y0 - ry && p.y <= y1 + ry) return 'w';
  if (nearE && p.y >= y0 - ry && p.y <= y1 + ry) return 'e';

  if (p.x >= x0 && p.x <= x1 && p.y >= y0 && p.y <= y1) return 'move';
  return 'new';
}

/** Apply an active crop handle drag to produce a clamped `[0, 1]` crop rectangle. */
export function applyCropDrag(
  drag: ActiveCropDrag,
  current: NormalizedPoint,
  minSize: number = MIN_CROP_SIZE,
): NormalizedRect {
  const minDim = Number.isFinite(minSize) ? Math.max(0.01, Math.min(1, minSize)) : MIN_CROP_SIZE;
  const pt = clampPoint(current);
  const orig = clampCropRect(drag.origin, minDim);
  const dx = pt.x - drag.start.x;
  const dy = pt.y - drag.start.y;

  if (drag.handle === 'move') {
    return {
      x: Math.max(0, Math.min(1 - orig.w, orig.x + dx)),
      y: Math.max(0, Math.min(1 - orig.h, orig.y + dy)),
      w: orig.w,
      h: orig.h,
    };
  }

  if (drag.handle === 'new') {
    if (Math.hypot(dx, dy) < MIN_SHAPE_DRAG) return orig;
    const raw = normalizeRect(drag.start, pt);
    const w = Math.max(minDim, raw.w);
    const h = Math.max(minDim, raw.h);
    const x = pt.x >= drag.start.x
      ? Math.min(1 - w, drag.start.x)
      : Math.max(0, drag.start.x - w);
    const y = pt.y >= drag.start.y
      ? Math.min(1 - h, drag.start.y)
      : Math.max(0, drag.start.y - h);
    return clampCropRect({ x, y, w, h }, minDim);
  }

  let left = orig.x;
  let right = orig.x + orig.w;
  let top = orig.y;
  let bottom = orig.y + orig.h;

  if (drag.handle === 'nw' || drag.handle === 'sw' || drag.handle === 'w') {
    left = Math.max(0, Math.min(right - minDim, orig.x + dx));
  }
  if (drag.handle === 'ne' || drag.handle === 'se' || drag.handle === 'e') {
    right = Math.min(1, Math.max(left + minDim, orig.x + orig.w + dx));
  }
  if (drag.handle === 'nw' || drag.handle === 'ne' || drag.handle === 'n') {
    top = Math.max(0, Math.min(bottom - minDim, orig.y + dy));
  }
  if (drag.handle === 'sw' || drag.handle === 'se' || drag.handle === 's') {
    bottom = Math.min(1, Math.max(top + minDim, orig.y + orig.h + dy));
  }

  return clampCropRect({ x: left, y: top, w: right - left, h: bottom - top }, minDim);
}

/**
 * Convert normalized pen points to a smooth SVG path `d` string in target pixel space
 * using midpoint quadratic Beziers (matching `renderAnnotationsToCanvas` curve smoothing).
 */
export function pointsToSvgPath(
  points: readonly NormalizedPoint[],
  width: number,
  height: number,
): string {
  if (points.length === 0 || width <= 0 || height <= 0) return '';
  const px = points.map(pt => {
    const c = clampPoint(pt);
    return { x: c.x * width, y: c.y * height };
  });
  const fmt = (n: number) => Number(n.toFixed(2));
  if (px.length === 1) {
    const p = px[0];
    return `M ${fmt(p.x)} ${fmt(p.y)} L ${fmt(p.x)} ${fmt(p.y)}`;
  }
  if (px.length === 2) {
    return `M ${fmt(px[0].x)} ${fmt(px[0].y)} L ${fmt(px[1].x)} ${fmt(px[1].y)}`;
  }
  const parts: string[] = [`M ${fmt(px[0].x)} ${fmt(px[0].y)}`];
  for (let i = 1; i < px.length - 1; i++) {
    const midX = (px[i].x + px[i + 1].x) / 2;
    const midY = (px[i].y + px[i + 1].y) / 2;
    parts.push(`Q ${fmt(px[i].x)} ${fmt(px[i].y)} ${fmt(midX)} ${fmt(midY)}`);
  }
  const last = px[px.length - 1];
  parts.push(`L ${fmt(last.x)} ${fmt(last.y)}`);
  return parts.join(' ');
}

/**
 * Discretize a mosaic brush stroke into deduplicated, boundary-clipped pixel block cells.
 * Interpolates along segments so fast drags produce continuous coverage without gaps.
 */
export function computeMosaicCells(
  points: readonly NormalizedPoint[],
  width: number,
  height: number,
  size: AnnotatorStrokeSize,
): MosaicCell[] {
  if (points.length === 0 || !Number.isFinite(width) || !Number.isFinite(height) || width <= 0 || height <= 0) {
    return [];
  }

  const blockPx = resolveMosaicBlockPx(size, width, height);
  const radiusPx = resolveMosaicBrushPx(size, width, height) / 2;
  const cols = Math.ceil(width / blockPx);
  const rows = Math.ceil(height / blockPx);
  const visited = new Set<number>();

  const stampDisk = (cx: number, cy: number) => {
    const minCol = Math.max(0, Math.floor((cx - radiusPx) / blockPx));
    const maxCol = Math.min(cols - 1, Math.floor((cx + radiusPx) / blockPx));
    const minRow = Math.max(0, Math.floor((cy - radiusPx) / blockPx));
    const maxRow = Math.min(rows - 1, Math.floor((cy + radiusPx) / blockPx));
    const threshold = radiusPx + blockPx * 0.5;
    const thresholdSq = threshold * threshold;

    for (let row = minRow; row <= maxRow; row++) {
      const cellCenterY = Math.min(height, row * blockPx + blockPx * 0.5);
      const dy = cellCenterY - cy;
      for (let col = minCol; col <= maxCol; col++) {
        const cellCenterX = Math.min(width, col * blockPx + blockPx * 0.5);
        const dx = cellCenterX - cx;
        if (dx * dx + dy * dy <= thresholdSq) {
          visited.add(row * cols + col);
        }
      }
    }
  };

  const pxPoints = points.map(pt => {
    const c = clampPoint(pt);
    return { x: c.x * width, y: c.y * height };
  });

  stampDisk(pxPoints[0].x, pxPoints[0].y);
  const stepPx = Math.max(1, blockPx * 0.5);
  for (let i = 1; i < pxPoints.length; i++) {
    const a = pxPoints[i - 1];
    const b = pxPoints[i];
    const dist = Math.hypot(b.x - a.x, b.y - a.y);
    const steps = Math.max(1, Math.ceil(dist / stepPx));
    for (let s = 1; s <= steps; s++) {
      const t = s / steps;
      stampDisk(a.x + (b.x - a.x) * t, a.y + (b.y - a.y) * t);
    }
  }

  const keys = Array.from(visited).sort((a, b) => a - b);
  return keys.map(key => {
    const row = Math.floor(key / cols);
    const col = key - row * cols;
    const x = col * blockPx;
    const y = row * blockPx;
    return {
      col,
      row,
      x,
      y,
      w: Math.max(0, Math.min(blockPx, width - x)),
      h: Math.max(0, Math.min(blockPx, height - y)),
    };
  });
}

// ── Immutable annotator state machine ──────────────────────────────────────

function pushUndoSnapshot(
  undoStack: readonly AnnotatorHistorySnapshot[],
  snapshot: AnnotatorHistorySnapshot,
): readonly AnnotatorHistorySnapshot[] {
  const next = [...undoStack, snapshot];
  if (next.length > MAX_UNDO_HISTORY) {
    return next.slice(next.length - MAX_UNDO_HISTORY);
  }
  return next;
}

export function createAnnotatorState(options: CreateAnnotatorStateOptions = {}): AnnotatorState {
  const items = options.items ? [...options.items] : [];
  const crop = options.crop ? clampCropRect(options.crop) : { ...FULL_CROP_RECT };
  return {
    tool: options.tool ?? 'pen',
    color: options.color ?? DEFAULT_ANNOTATOR_COLOR,
    strokeSize: options.strokeSize ?? DEFAULT_STROKE_SIZE,
    items,
    active: null,
    crop,
    activeCrop: null,
    undoStack: [],
    redoStack: [],
    nextSeq: items.length + 1,
  };
}

export function setTool(state: AnnotatorState, tool: AnnotatorTool): AnnotatorState {
  if (state.tool === tool && state.active === null && state.activeCrop === null) return state;
  return {
    ...state,
    tool,
    active: null,
    crop: state.activeCrop ? state.activeCrop.origin : state.crop,
    activeCrop: null,
  };
}

export function setColor(state: AnnotatorState, color: string): AnnotatorState {
  const trimmed = typeof color === 'string' ? color.trim() : '';
  if (!trimmed || state.color === trimmed) return state;
  return {
    ...state,
    color: trimmed,
  };
}

export function setStrokeSize(state: AnnotatorState, strokeSize: AnnotatorStrokeSize): AnnotatorState {
  if (state.strokeSize === strokeSize) return state;
  return {
    ...state,
    strokeSize,
  };
}

export function beginStroke(
  state: AnnotatorState,
  point: NormalizedPoint,
  options?: { cropHitRadius?: { rx?: number; ry?: number } },
): AnnotatorState {
  const start = clampPoint(point);

  if (state.tool === 'crop') {
    const handle = hitTestCropHandle(start, state.crop, options?.cropHitRadius);
    return {
      ...state,
      active: null,
      activeCrop: {
        handle,
        start,
        origin: state.crop,
      },
    };
  }

  const id = `ann-${state.nextSeq}`;
  let active: AnnotationItem;

  switch (state.tool) {
    case 'pen':
      active = {
        id,
        tool: 'pen',
        color: state.color,
        size: state.strokeSize,
        points: [start],
      };
      break;
    case 'mosaic':
      active = {
        id,
        tool: 'mosaic',
        size: state.strokeSize,
        points: [start],
      };
      break;
    case 'arrow':
      active = {
        id,
        tool: 'arrow',
        color: state.color,
        size: state.strokeSize,
        start,
        end: start,
      };
      break;
    case 'rect':
      active = {
        id,
        tool: 'rect',
        color: state.color,
        size: state.strokeSize,
        start,
        end: start,
        rect: normalizeRect(start, start),
      };
      break;
    case 'ellipse':
      active = {
        id,
        tool: 'ellipse',
        color: state.color,
        size: state.strokeSize,
        start,
        end: start,
        rect: normalizeRect(start, start),
      };
      break;
  }

  return {
    ...state,
    active,
    activeCrop: null,
    nextSeq: state.nextSeq + 1,
  };
}

export function moveStroke(state: AnnotatorState, point: NormalizedPoint): AnnotatorState {
  if (state.activeCrop) {
    const nextCrop = applyCropDrag(state.activeCrop, point);
    if (sameCropRect(nextCrop, state.crop)) return state;
    return {
      ...state,
      crop: nextCrop,
    };
  }

  const active = state.active;
  if (!active) return state;

  const pt = clampPoint(point);

  if (active.tool === 'pen' || active.tool === 'mosaic') {
    const prev = active.points[active.points.length - 1];
    if (prev) {
      const dist = Math.hypot(pt.x - prev.x, pt.y - prev.y);
      if (dist < MIN_POINT_STEP) return state;
    }
    if (active.points.length >= MAX_RAW_STROKE_POINTS) return state;
    return {
      ...state,
      active: {
        ...active,
        points: [...active.points, pt],
      },
    };
  }

  if (active.tool === 'arrow') {
    if (active.end.x === pt.x && active.end.y === pt.y) return state;
    return {
      ...state,
      active: {
        ...active,
        end: pt,
      },
    };
  }

  // rect or ellipse
  if (active.end.x === pt.x && active.end.y === pt.y) return state;
  return {
    ...state,
    active: {
      ...active,
      end: pt,
      rect: normalizeRect(active.start, pt),
    },
  };
}

export function commitStroke(state: AnnotatorState): AnnotatorState {
  if (state.activeCrop) {
    const origin = state.activeCrop.origin;
    if (sameCropRect(state.crop, origin)) {
      return {
        ...state,
        activeCrop: null,
      };
    }
    return {
      ...state,
      activeCrop: null,
      undoStack: pushUndoSnapshot(state.undoStack, { items: state.items, crop: origin }),
      redoStack: [],
    };
  }

  const active = state.active;
  if (!active) return state;

  let finalized: AnnotationItem | null = active;

  if (active.tool === 'arrow') {
    const dist = Math.hypot(active.end.x - active.start.x, active.end.y - active.start.y);
    if (dist < MIN_SHAPE_DRAG) finalized = null;
  } else if (active.tool === 'rect' || active.tool === 'ellipse') {
    const rect = normalizeRect(active.start, active.end);
    if (rect.w < MIN_SHAPE_DRAG && rect.h < MIN_SHAPE_DRAG) {
      finalized = null;
    } else {
      finalized = { ...active, rect };
    }
  } else if (active.tool === 'pen' || active.tool === 'mosaic') {
    if (active.points.length === 0) {
      finalized = null;
    } else {
      finalized = {
        ...active,
        points: simplifyPoints(active.points, DEFAULT_SIMPLIFY_EPSILON, MAX_SIMPLIFIED_POINTS),
      };
    }
  }

  if (!finalized) {
    return {
      ...state,
      active: null,
    };
  }

  return {
    ...state,
    items: [...state.items, finalized],
    active: null,
    undoStack: pushUndoSnapshot(state.undoStack, { items: state.items, crop: state.crop }),
    redoStack: [],
  };
}

export function cancelStroke(state: AnnotatorState): AnnotatorState {
  if (state.activeCrop) {
    return {
      ...state,
      crop: state.activeCrop.origin,
      activeCrop: null,
    };
  }
  if (state.active === null) return state;
  return {
    ...state,
    active: null,
  };
}

export function resetCrop(state: AnnotatorState): AnnotatorState {
  if (!isCroppedRect(state.crop)) {
    return state.activeCrop ? { ...state, crop: { ...FULL_CROP_RECT }, activeCrop: null } : state;
  }
  return {
    ...state,
    crop: { ...FULL_CROP_RECT },
    activeCrop: null,
    undoStack: pushUndoSnapshot(state.undoStack, { items: state.items, crop: state.crop }),
    redoStack: [],
  };
}

export function undo(state: AnnotatorState): AnnotatorState {
  if (state.undoStack.length === 0) {
    if (state.activeCrop) {
      return { ...state, crop: state.activeCrop.origin, activeCrop: null };
    }
    return state.active ? { ...state, active: null } : state;
  }
  const previous = state.undoStack[state.undoStack.length - 1];
  return {
    ...state,
    items: previous.items,
    crop: previous.crop,
    active: null,
    activeCrop: null,
    undoStack: state.undoStack.slice(0, -1),
    redoStack: [...state.redoStack, { items: state.items, crop: state.crop }],
  };
}

export function redo(state: AnnotatorState): AnnotatorState {
  if (state.redoStack.length === 0) return state;
  const next = state.redoStack[state.redoStack.length - 1];
  return {
    ...state,
    items: next.items,
    crop: next.crop,
    active: null,
    activeCrop: null,
    undoStack: pushUndoSnapshot(state.undoStack, { items: state.items, crop: state.crop }),
    redoStack: state.redoStack.slice(0, -1),
  };
}

export function clearAll(state: AnnotatorState): AnnotatorState {
  const cropped = isCroppedRect(state.crop);
  if (state.items.length === 0 && !cropped) {
    if (state.active || state.activeCrop) {
      return {
        ...state,
        active: null,
        crop: { ...FULL_CROP_RECT },
        activeCrop: null,
      };
    }
    return state;
  }
  return {
    ...state,
    items: [],
    active: null,
    crop: { ...FULL_CROP_RECT },
    activeCrop: null,
    undoStack: pushUndoSnapshot(state.undoStack, { items: state.items, crop: state.crop }),
    redoStack: [],
  };
}

export function canUndo(state: AnnotatorState): boolean {
  return state.undoStack.length > 0;
}

export function canRedo(state: AnnotatorState): boolean {
  return state.redoStack.length > 0;
}

/** True when at least one committed annotation exists on the image. */
export function hasAnnotations(state: AnnotatorState): boolean {
  return state.items.length > 0;
}

/** True when the crop rectangle trims any edge off the original image. */
export function hasCrop(state: AnnotatorState): boolean {
  return isCroppedRect(state.crop);
}

/** Ordered list of all annotations to draw (committed items plus in-progress active stroke). */
export function getRenderableAnnotations(state: AnnotatorState): readonly AnnotationItem[] {
  return state.active ? [...state.items, state.active] : state.items;
}

// ── Viewport ↔ Normalized Image Coordinate Conversion (`contain`) ──────────

/**
 * Compute the rendered image rectangle inside a container using `resizeMode="contain"`,
 * accurately accounting for letterbox (top/bottom) or pillarbox (left/right) bars.
 */
export function computeContainRect(viewport: Size2D, image: Size2D): ViewportRect {
  if (
    !Number.isFinite(viewport.width) || !Number.isFinite(viewport.height)
    || !Number.isFinite(image.width) || !Number.isFinite(image.height)
    || viewport.width <= 0 || viewport.height <= 0
    || image.width <= 0 || image.height <= 0
  ) {
    return { x: 0, y: 0, width: 0, height: 0 };
  }

  const scale = Math.min(viewport.width / image.width, viewport.height / image.height);
  const width = image.width * scale;
  const height = image.height * scale;
  return {
    x: (viewport.width - width) / 2,
    y: (viewport.height - height) / 2,
    width,
    height,
  };
}

/** True when a viewport point lands inside the rendered `contain` image bounds (not black bars). */
export function isPointInContainRect(
  point: { x: number; y: number },
  containRect: ViewportRect,
): boolean {
  if (containRect.width <= 0 || containRect.height <= 0) return false;
  return (
    point.x >= containRect.x
    && point.x <= containRect.x + containRect.width
    && point.y >= containRect.y
    && point.y <= containRect.y + containRect.height
  );
}

/**
 * Map a viewport point into normalized `[0, 1]` image coordinates.
 * By default clamps points dragged into letterbox/pillarbox margins to `[0, 1]`.
 * Pass `{ clamp: false }` to reject out-of-image touches with `null`.
 */
export function viewportToNormalized(
  point: { x: number; y: number },
  containRect: ViewportRect,
  options?: { clamp?: boolean },
): NormalizedPoint | null {
  if (
    !Number.isFinite(point.x) || !Number.isFinite(point.y)
    || !Number.isFinite(containRect.width) || !Number.isFinite(containRect.height)
    || containRect.width <= 0 || containRect.height <= 0
  ) {
    return null;
  }

  const nx = (point.x - containRect.x) / containRect.width;
  const ny = (point.y - containRect.y) / containRect.height;

  if (options?.clamp === false) {
    if (nx < 0 || nx > 1 || ny < 0 || ny > 1) return null;
    return { x: nx, y: ny };
  }

  return {
    x: clamp01(nx),
    y: clamp01(ny),
  };
}

/** Map a normalized `[0, 1]` image coordinate back into viewport pixel coordinates. */
export function normalizedToViewport(
  point: NormalizedPoint,
  containRect: ViewportRect,
): { x: number; y: number } {
  const c = clampPoint(point);
  return {
    x: containRect.x + c.x * containRect.width,
    y: containRect.y + c.y * containRect.height,
  };
}

// ── Annotated output filename builder ──────────────────────────────────────

const EXPORT_MIME_TO_EXT: Readonly<Record<string, string>> = {
  'image/png': '.png',
  'image/jpeg': '.jpg',
  'image/jpg': '.jpg',
  'image/webp': '.webp',
};

const PRESERVABLE_IMAGE_EXTS = new Set(['.png', '.jpg', '.jpeg', '.webp']);

/**
 * Generate a safe filename for an annotated image, always preserving a valid image extension
 * (e.g. `screenshot.png` → `annotated-screenshot.png`, `photo.HEIC` → `annotated-photo.png`,
 * never returning an extensionless name or stacking `annotated-annotated-`).
 */
export function buildAnnotatedFilename(
  originalName?: string | null,
  outputMime?: string | null,
): string {
  const mimeKey = typeof outputMime === 'string'
    ? outputMime.split(';')[0].trim().toLowerCase()
    : '';
  const explicitExt = EXPORT_MIME_TO_EXT[mimeKey] ?? '';

  let raw = typeof originalName === 'string'
    ? originalName.replace(/[\0\r\n]/g, '').trim()
    : '';
  // Strip query/hash fragments if a URI was accidentally passed.
  raw = (raw.split(/[?#]/)[0] ?? '').trim();
  // Take final path segment across POSIX and Windows separators.
  const base = raw.split(/[\\/]/).filter(Boolean).pop()?.trim() ?? '';

  let stem = base;
  let origExt = '';
  const dotIdx = base.lastIndexOf('.');
  if (dotIdx > 0 && dotIdx < base.length - 1) {
    const candidateExt = base.slice(dotIdx).toLowerCase();
    if (/^\.[a-z0-9]{2,5}$/.test(candidateExt)) {
      stem = base.slice(0, dotIdx);
      origExt = candidateExt;
    }
  } else if (dotIdx === 0) {
    // Dotfile like ".png" has no usable stem.
    const candidateExt = base.toLowerCase();
    if (/^\.[a-z0-9]{2,5}$/.test(candidateExt)) {
      stem = '';
      origExt = candidateExt;
    }
  }

  // Strip repeated leading "annotated-" prefixes and sanitize unsafe filename characters.
  stem = stem.replace(/^(?:annotated[-_]+)+/i, '');
  stem = stem.replace(/[<>:"/\\|?*]+/g, '_').replace(/^\.+|\.+$/g, '').trim();
  if (!stem) stem = 'image';
  if (stem.length > 80) stem = stem.slice(0, 80).replace(/[-_\s.]+$/g, '') || 'image';

  const finalExt = explicitExt
    || (PRESERVABLE_IMAGE_EXTS.has(origExt) ? (origExt === '.jpeg' ? '.jpg' : origExt) : '.png');

  return `annotated-${stem}${finalExt}`;
}

// ── Lossless native-resolution <canvas> compositing engine ─────────────────

/**
 * Compute the average RGBA color string of pixels inside a block from `ImageData`.
 * Returns `null` when the rectangle contains no valid pixels.
 */
export function computeCellAverageColor(
  imageData: ImageDataLike,
  x: number,
  y: number,
  w: number,
  h: number,
): string | null {
  const imgW = Math.floor(imageData.width);
  const imgH = Math.floor(imageData.height);
  if (imgW <= 0 || imgH <= 0) return null;

  const x0 = Math.max(0, Math.floor(x));
  const y0 = Math.max(0, Math.floor(y));
  const x1 = Math.min(imgW, Math.ceil(x + w));
  const y1 = Math.min(imgH, Math.ceil(y + h));
  if (x1 <= x0 || y1 <= y0) return null;

  const data = imageData.data;
  const maxLen = data.length;
  let rSum = 0;
  let gSum = 0;
  let bSum = 0;
  let aSum = 0;
  let count = 0;

  for (let py = y0; py < y1; py++) {
    const rowOffset = py * imgW * 4;
    for (let px = x0; px < x1; px++) {
      const idx = rowOffset + px * 4;
      if (idx + 3 >= maxLen) continue;
      rSum += data[idx];
      gSum += data[idx + 1];
      bSum += data[idx + 2];
      aSum += data[idx + 3];
      count++;
    }
  }

  if (count === 0) return null;
  const r = Math.round(rSum / count);
  const g = Math.round(gSum / count);
  const b = Math.round(bSum / count);
  const a = Math.round(aSum / count);
  if (a >= 255) return `rgb(${r}, ${g}, ${b})`;
  return `rgba(${r}, ${g}, ${b}, ${Number((a / 255).toFixed(3))})`;
}

function resolveMosaicPixelSource(
  ctx: Canvas2DLike,
  width: number,
  height: number,
  provided?: ImageDataLike | null,
): ImageDataLike | null {
  if (provided && provided.width > 0 && provided.height > 0 && provided.data.length >= 4) {
    return provided;
  }
  if (typeof ctx.getImageData === 'function') {
    try {
      const snapped = ctx.getImageData(0, 0, Math.max(1, Math.round(width)), Math.max(1, Math.round(height)));
      if (snapped && snapped.width > 0 && snapped.height > 0 && snapped.data.length >= 4) {
        return snapped;
      }
    } catch {
      // Cross-origin tainted canvas — fall back to opaque privacy tiles.
      return null;
    }
  }
  return null;
}

function drawPenToCanvas(
  ctx: Canvas2DLike,
  width: number,
  height: number,
  item: PenAnnotation,
): void {
  if (item.points.length === 0) return;
  const strokePx = resolveStrokeWidthPx(item.size, width, height);
  const px = item.points.map(pt => {
    const c = clampPoint(pt);
    return { x: c.x * width, y: c.y * height };
  });

  ctx.save();
  ctx.strokeStyle = item.color;
  ctx.fillStyle = item.color;
  ctx.lineWidth = strokePx;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';

  if (px.length === 1) {
    ctx.beginPath();
    ctx.arc(px[0].x, px[0].y, strokePx / 2, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
    return;
  }

  ctx.beginPath();
  ctx.moveTo(px[0].x, px[0].y);
  if (px.length === 2) {
    ctx.lineTo(px[1].x, px[1].y);
  } else {
    for (let i = 1; i < px.length - 1; i++) {
      const midX = (px[i].x + px[i + 1].x) / 2;
      const midY = (px[i].y + px[i + 1].y) / 2;
      ctx.quadraticCurveTo(px[i].x, px[i].y, midX, midY);
    }
    const last = px[px.length - 1];
    ctx.lineTo(last.x, last.y);
  }
  ctx.stroke();
  ctx.restore();
}

function drawArrowToCanvas(
  ctx: Canvas2DLike,
  width: number,
  height: number,
  item: ArrowAnnotation,
): void {
  const strokePx = resolveStrokeWidthPx(item.size, width, height);
  const geom = computeArrowGeometry(item.start, item.end, width, height, strokePx);
  if (!geom.valid) return;

  ctx.save();
  ctx.strokeStyle = item.color;
  ctx.fillStyle = item.color;
  ctx.lineWidth = strokePx;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';

  // Shaft
  ctx.beginPath();
  ctx.moveTo(geom.start.x, geom.start.y);
  ctx.lineTo(geom.shaftEnd.x, geom.shaftEnd.y);
  ctx.stroke();

  // Solid triangular arrowhead
  ctx.beginPath();
  ctx.moveTo(geom.tip.x, geom.tip.y);
  ctx.lineTo(geom.leftWing.x, geom.leftWing.y);
  ctx.lineTo(geom.rightWing.x, geom.rightWing.y);
  ctx.closePath();
  ctx.fill();

  ctx.restore();
}

function drawRectToCanvas(
  ctx: Canvas2DLike,
  width: number,
  height: number,
  item: RectAnnotation,
): void {
  const norm = normalizeRect(item.start, item.end);
  const rx = norm.x * width;
  const ry = norm.y * height;
  const rw = norm.w * width;
  const rh = norm.h * height;
  if (rw < 0.5 && rh < 0.5) return;

  const strokePx = resolveStrokeWidthPx(item.size, width, height);
  ctx.save();
  ctx.strokeStyle = item.color;
  ctx.lineWidth = strokePx;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  ctx.strokeRect(rx, ry, rw, rh);
  ctx.restore();
}

function drawEllipseToCanvas(
  ctx: Canvas2DLike,
  width: number,
  height: number,
  item: EllipseAnnotation,
): void {
  const geom = computeEllipseGeometry(item.start, item.end, width, height);
  if (!geom.valid) return;

  const strokePx = resolveStrokeWidthPx(item.size, width, height);
  ctx.save();
  ctx.strokeStyle = item.color;
  ctx.lineWidth = strokePx;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  ctx.beginPath();
  if (typeof ctx.ellipse === 'function') {
    ctx.ellipse(geom.cx, geom.cy, geom.rx, geom.ry, 0, 0, Math.PI * 2);
  } else {
    // 8-segment quadratic Bezier ellipse fallback for minimal Canvas2DLike test mocks.
    const segments = 8;
    const step = (Math.PI * 2) / segments;
    const cosHalf = Math.cos(step / 2);
    ctx.moveTo(geom.cx + geom.rx, geom.cy);
    for (let i = 0; i < segments; i++) {
      const midAngle = (i + 0.5) * step;
      const endAngle = (i + 1) * step;
      const cpx = geom.cx + (geom.rx / cosHalf) * Math.cos(midAngle);
      const cpy = geom.cy + (geom.ry / cosHalf) * Math.sin(midAngle);
      const ex = geom.cx + geom.rx * Math.cos(endAngle);
      const ey = geom.cy + geom.ry * Math.sin(endAngle);
      ctx.quadraticCurveTo(cpx, cpy, ex, ey);
    }
    ctx.closePath();
  }
  ctx.stroke();
  ctx.restore();
}

function drawMosaicToCanvas(
  ctx: Canvas2DLike,
  width: number,
  height: number,
  item: MosaicAnnotation,
  pixels: ImageDataLike | null,
): void {
  const cells = computeMosaicCells(item.points, width, height, item.size);
  if (cells.length === 0) return;

  ctx.save();
  for (const cell of cells) {
    if (cell.w <= 0 || cell.h <= 0) continue;
    const averaged = pixels
      ? computeCellAverageColor(pixels, cell.x, cell.y, cell.w, cell.h)
      : null;
    ctx.fillStyle = averaged
      ?? MOSAIC_FALLBACK_COLORS[(cell.col + cell.row) % 2];
    ctx.fillRect(cell.x, cell.y, cell.w, cell.h);
  }
  ctx.restore();
}

/**
 * Render annotations at native image resolution onto a 2D canvas context.
 * Expects the original image to already be drawn onto `ctx` (or supplied via `sourceImageData`
 * so `mosaic` strokes can compute real per-block average colors; gracefully falls back to
 * high-contrast checkerboard privacy tiles when pixel readback is unavailable).
 */
export function renderAnnotationsToCanvas(
  ctx: Canvas2DLike,
  width: number,
  height: number,
  annotations: readonly AnnotationItem[],
  sourceImageData?: ImageDataLike | null,
): void {
  if (!ctx || !Number.isFinite(width) || !Number.isFinite(height) || width <= 0 || height <= 0) {
    return;
  }
  if (annotations.length === 0) return;

  const needsPixels = annotations.some(item => item.tool === 'mosaic');
  const pixels = needsPixels
    ? resolveMosaicPixelSource(ctx, width, height, sourceImageData)
    : null;

  for (const item of annotations) {
    switch (item.tool) {
      case 'pen':
        drawPenToCanvas(ctx, width, height, item);
        break;
      case 'arrow':
        drawArrowToCanvas(ctx, width, height, item);
        break;
      case 'rect':
        drawRectToCanvas(ctx, width, height, item);
        break;
      case 'ellipse':
        drawEllipseToCanvas(ctx, width, height, item);
        break;
      case 'mosaic':
        drawMosaicToCanvas(ctx, width, height, item, pixels);
        break;
    }
  }
}
