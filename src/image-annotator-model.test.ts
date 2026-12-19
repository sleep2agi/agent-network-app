// ck-style self-executing test suite (run by scripts/run-tests.mjs).
// #6147 (PR 1) — Pure image annotator core model, geometry, contain mapping,
// filename builder, and lossless <canvas> compositing engine tests.
import { strict as assert } from 'node:assert';
import {
  ANNOTATOR_COLORS,
  ANNOTATOR_STROKE_SIZES,
  ANNOTATOR_TOOLS,
  beginStroke,
  buildAnnotatedFilename,
  cancelStroke,
  canRedo,
  canUndo,
  clamp01,
  clampPoint,
  clearAll,
  commitStroke,
  computeArrowGeometry,
  computeCellAverageColor,
  computeContainRect,
  computeEllipseGeometry,
  computeMosaicCells,
  createAnnotatorState,
  DEFAULT_ANNOTATOR_COLOR,
  DEFAULT_STROKE_SIZE,
  FULL_CROP_RECT,
  getRenderableAnnotations,
  hasAnnotations,
  hasCrop,
  hitTestCropHandle,
  isCroppedRect,
  isPointInContainRect,
  MAX_SIMPLIFIED_POINTS,
  MIN_CROP_SIZE,
  MOSAIC_FALLBACK_COLORS,
  moveStroke,
  normalizedToViewport,
  normalizeRect,
  pointsToSvgPath,
  redo,
  renderAnnotationsToCanvas,
  resetCrop,
  resolveMosaicBlockPx,
  resolveMosaicBrushPx,
  resolvePixelCropRect,
  resolveStrokeWidthPx,
  setColor,
  setStrokeSize,
  setTool,
  simplifyPoints,
  undo,
  viewportToNormalized,
  type Canvas2DLike,
  type ImageDataLike,
  type NormalizedPoint,
} from './image-annotator-model';

let ck = 0;
const check = (cond: boolean, msg: string) => {
  assert.ok(cond, msg);
  ck++;
};
const near = (a: number, b: number, eps = 1e-6) => Math.abs(a - b) <= eps;

// ── 1. Presets & resolution-independent scaling ────────────────────────────
{
  check(ANNOTATOR_TOOLS.join(',') === 'pen,arrow,rect,ellipse,mosaic,crop', 'exposes all 6 tools in order');
  check(ANNOTATOR_COLORS.length === 5, 'exposes 5 high-contrast preset colors');
  check(DEFAULT_ANNOTATOR_COLOR === '#EF4444', 'default color is highlight red #EF4444');
  check(
    ANNOTATOR_COLORS[0] === '#EF4444'
      && ANNOTATOR_COLORS[1] === '#F59E0B'
      && ANNOTATOR_COLORS[2] === '#22C55E'
      && ANNOTATOR_COLORS[3] === '#3B82F6'
      && ANNOTATOR_COLORS[4] === '#FFFFFF',
    'preset palette matches red/amber/green/blue/white',
  );
  check(ANNOTATOR_STROKE_SIZES.join(',') === 'thin,medium,thick', 'exposes 3 stroke sizes');
  check(DEFAULT_STROKE_SIZE === 'medium', 'default stroke size is medium');

  const sw600 = resolveStrokeWidthPx('medium', 600, 800);
  const sw4k = resolveStrokeWidthPx('medium', 3840, 2160);
  check(near(sw600 / 600, sw4k / 2160), 'stroke width scales proportionally to short side across 600px and 4K');
  check(
    resolveStrokeWidthPx('thin', 1000, 1000) < resolveStrokeWidthPx('medium', 1000, 1000)
      && resolveStrokeWidthPx('medium', 1000, 1000) < resolveStrokeWidthPx('thick', 1000, 1000),
    'thin < medium < thick stroke widths',
  );
  check(resolveStrokeWidthPx('medium', 0, 100) === 1, 'non-positive dimensions fall back to minPx');
  check(resolveMosaicBlockPx('medium', 1000, 1000) >= 2 && resolveMosaicBrushPx('medium', 1000, 1000) >= 8, 'mosaic sizing scales cleanly');
}

// ── 2. Clamping, rect normalization, and point simplification ──────────────
{
  check(clamp01(-0.5) === 0 && clamp01(1.8) === 1 && clamp01(0.42) === 0.42, 'clamp01 bounds values into [0, 1]');
  check(clamp01(Number.NaN) === 0 && clamp01(Number.POSITIVE_INFINITY) === 0, 'clamp01 handles non-finite inputs safely');
  const cp = clampPoint({ x: -3, y: 2.5 });
  check(cp.x === 0 && cp.y === 1, 'clampPoint clamps both axes');

  // Arbitrary drag directions all normalize to the exact same box.
  const rTLBR = normalizeRect({ x: 0.2, y: 0.3 }, { x: 0.7, y: 0.8 });
  const rBRTL = normalizeRect({ x: 0.7, y: 0.8 }, { x: 0.2, y: 0.3 });
  const rBLTR = normalizeRect({ x: 0.2, y: 0.8 }, { x: 0.7, y: 0.3 });
  const rTRBL = normalizeRect({ x: 0.7, y: 0.3 }, { x: 0.2, y: 0.8 });
  for (const r of [rTLBR, rBRTL, rBLTR, rTRBL]) {
    check(near(r.x, 0.2) && near(r.y, 0.3) && near(r.w, 0.5) && near(r.h, 0.5), 'normalizeRect yields identical box for all 4 drag directions');
  }
  const rClamped = normalizeRect({ x: -0.2, y: 1.4 }, { x: 0.5, y: 0.5 });
  check(near(rClamped.x, 0) && near(rClamped.y, 0.5) && near(rClamped.w, 0.5) && near(rClamped.h, 0.5), 'normalizeRect clamps out-of-range drag corners');

  // Collinear point decimation via Ramer-Douglas-Peucker.
  const straight: NormalizedPoint[] = [];
  for (let i = 0; i <= 200; i++) {
    straight.push({ x: i / 200, y: 0.5 });
  }
  const simStraight = simplifyPoints(straight);
  check(simStraight.length === 2 && simStraight[0].x === 0 && simStraight[1].x === 1, 'simplifyPoints collapses 201 collinear points into 2 endpoints');

  // Corner preservation (L-shape).
  const corner: NormalizedPoint[] = [
    { x: 0.1, y: 0.1 },
    { x: 0.3, y: 0.1 },
    { x: 0.5, y: 0.1 },
    { x: 0.5, y: 0.4 },
    { x: 0.5, y: 0.7 },
  ];
  const simCorner = simplifyPoints(corner);
  check(
    simCorner.length === 3
      && near(simCorner[1].x, 0.5)
      && near(simCorner[1].y, 0.1),
    'simplifyPoints preserves sharp corner vertex',
  );

  // Hard ceiling cap on dense high-frequency zig-zag strokes.
  const denseWave: NormalizedPoint[] = [];
  for (let i = 0; i < 1500; i++) {
    const t = i / 1499;
    denseWave.push({ x: t, y: 0.5 + (i % 2 === 0 ? 0.15 : -0.15) });
  }
  const simCapped = simplifyPoints(denseWave, 0.0001, MAX_SIMPLIFIED_POINTS);
  check(simCapped.length <= MAX_SIMPLIFIED_POINTS, 'simplifyPoints respects MAX_SIMPLIFIED_POINTS ceiling');
  check(near(simCapped[0].x, 0) && near(simCapped[simCapped.length - 1].x, 1), 'capped simplification preserves exact start and end');
}

// ── 3. State machine: all 4 tools, immutability, undo/redo/clear ───────────
{
  const s0 = createAnnotatorState();
  check(s0.tool === 'pen' && s0.color === '#EF4444' && s0.strokeSize === 'medium', 'initial state defaults');
  check(!canUndo(s0) && !canRedo(s0) && !hasAnnotations(s0), 'initial selectors are all false');

  // Pen stroke: begin -> jitter move (ignored) -> real move -> out-of-bounds clamp -> commit
  const sPen1 = beginStroke(s0, { x: 0.1, y: 0.2 });
  check(s0.active === null && s0.items.length === 0, 'beginStroke does not mutate prior state');
  check(sPen1.active?.tool === 'pen' && sPen1.active.points.length === 1, 'beginStroke starts active pen stroke');

  const sPenJitter = moveStroke(sPen1, { x: 0.1005, y: 0.2005 });
  check(sPenJitter === sPen1, 'moveStroke drops sub-threshold pointer jitter');

  const sPen2 = moveStroke(sPen1, { x: 0.3, y: 0.2 });
  const sPen3 = moveStroke(sPen2, { x: 1.4, y: -0.3 });
  check(
    sPen3.active?.tool === 'pen'
      && sPen3.active.points.length === 3
      && sPen3.active.points[2].x === 1
      && sPen3.active.points[2].y === 0,
    'moveStroke appends clamped normalized coordinates',
  );
  check(getRenderableAnnotations(sPen3).length === 1 && !hasAnnotations(sPen3), 'active stroke is renderable before commit while hasAnnotations tracks committed items');

  const sPenCommitted = commitStroke(sPen3);
  check(sPenCommitted.active === null && sPenCommitted.items.length === 1, 'commitStroke moves pen stroke to items');
  check(canUndo(sPenCommitted) && !canRedo(sPenCommitted) && hasAnnotations(sPenCommitted), 'selectors update after commit');

  // Pen single-dot tap commits cleanly.
  const sDot = commitStroke(beginStroke(s0, { x: 0.5, y: 0.5 }));
  check(sDot.items.length === 1 && sDot.items[0].tool === 'pen' && sDot.items[0].points.length === 1, 'single-tap pen dot commits cleanly');

  // Cancel stroke leaves history untouched.
  const sCancelled = cancelStroke(moveStroke(beginStroke(sPenCommitted, { x: 0.2, y: 0.2 }), { x: 0.4, y: 0.4 }));
  check(sCancelled.active === null && sCancelled.items.length === 1 && sCancelled.undoStack.length === 1, 'cancelStroke discards active stroke without altering history');

  // Arrow tool: tiny tap discarded, real drag committed.
  let st = setColor(setStrokeSize(setTool(sPenCommitted, 'arrow'), 'thick'), '#3B82F6');
  check(st.tool === 'arrow' && st.strokeSize === 'thick' && st.color === '#3B82F6', 'setTool / setStrokeSize / setColor update config');
  const sTinyArrow = commitStroke(moveStroke(beginStroke(st, { x: 0.5, y: 0.5 }), { x: 0.501, y: 0.501 }));
  check(sTinyArrow.items.length === 1 && sTinyArrow.undoStack.length === 1, 'accidental tiny arrow tap is discarded without polluting history');

  st = commitStroke(moveStroke(beginStroke(st, { x: 0.1, y: 0.1 }), { x: 0.8, y: 0.6 }));
  check(st.items.length === 2 && st.items[1].tool === 'arrow' && st.items[1].color === '#3B82F6' && st.items[1].size === 'thick', 'arrow commits with chosen color and size');

  // Rect tool: reverse drag direction normalizes rect; tiny tap discarded.
  st = setColor(setTool(st, 'rect'), '#22C55E');
  const sTinyRect = commitStroke(beginStroke(st, { x: 0.4, y: 0.4 }));
  check(sTinyRect.items.length === 2, 'zero-area rect tap is discarded');

  st = commitStroke(moveStroke(beginStroke(st, { x: 0.8, y: 0.9 }), { x: 0.3, y: 0.2 }));
  check(st.items.length === 3 && st.items[2].tool === 'rect', 'rect commits cleanly');
  if (st.items[2].tool === 'rect') {
    const r = st.items[2].rect;
    check(near(r.x, 0.3) && near(r.y, 0.2) && near(r.w, 0.5) && near(r.h, 0.7), 'reverse-drag rect stores normalized x/y/w/h');
  }

  // Mosaic tool: begin -> move -> commit.
  st = setStrokeSize(setTool(st, 'mosaic'), 'thin');
  st = commitStroke(moveStroke(moveStroke(beginStroke(st, { x: 0.2, y: 0.4 }), { x: 0.4, y: 0.4 }), { x: 0.6, y: 0.4 }));
  check(st.items.length === 4 && st.items[3].tool === 'mosaic' && st.items[3].size === 'thin', 'mosaic commits cleanly');

  // Undo / redo / new commit clears redo stack / clearAll is undoable.
  const u1 = undo(st);
  check(u1.items.length === 3 && canUndo(u1) && canRedo(u1), 'first undo drops mosaic and enables redo');
  const u2 = undo(u1);
  check(u2.items.length === 2 && canUndo(u2) && canRedo(u2), 'second undo drops rect');
  const r1 = redo(u2);
  check(r1.items.length === 3 && r1.items[2].tool === 'rect' && canRedo(r1), 'redo restores rect');

  // Committing a new stroke while redoStack is non-empty MUST clear redoStack.
  const branched = commitStroke(moveStroke(beginStroke(setTool(r1, 'pen'), { x: 0.1, y: 0.9 }), { x: 0.2, y: 0.9 }));
  check(branched.items.length === 4 && !canRedo(branched), 'committing a new stroke clears redo stack');

  // clearAll is undoable and clears redoStack; repeated clearAll on empty is no-op.
  const cleared = clearAll(branched);
  check(cleared.items.length === 0 && !hasAnnotations(cleared) && canUndo(cleared) && !canRedo(cleared), 'clearAll empties items and pushes undo snapshot');
  const clearedAgain = clearAll(cleared);
  check(clearedAgain === cleared, 'clearAll on empty state is a no-op');
  const restored = undo(cleared);
  check(restored.items.length === 4 && hasAnnotations(restored) && canRedo(restored), 'undo after clearAll restores all previous annotations');

  // Ellipse tool (#6435): tiny tap discarded, real drag stores normalized bounding rect.
  let sEl = setColor(setTool(createAnnotatorState(), 'ellipse'), '#EF4444');
  check(commitStroke(beginStroke(sEl, { x: 0.4, y: 0.4 })).items.length === 0, 'zero-area ellipse tap is discarded');
  sEl = commitStroke(moveStroke(beginStroke(sEl, { x: 0.8, y: 0.7 }), { x: 0.2, y: 0.3 }));
  check(sEl.items.length === 1 && sEl.items[0].tool === 'ellipse', 'ellipse commits cleanly');
  const elGeom = computeEllipseGeometry({ x: 0.8, y: 0.7 }, { x: 0.2, y: 0.3 }, 1000, 500);
  check(elGeom.valid && near(elGeom.cx, 500) && near(elGeom.cy, 250) && near(elGeom.rx, 300) && near(elGeom.ry, 100), 'computeEllipseGeometry resolves exact center and radii');

  // Crop tool (#6435): corner drag, interior move, resetCrop, and undo/redo history.
  let sCrop = setTool(sEl, 'crop');
  check(!hasCrop(sCrop) && !isCroppedRect(FULL_CROP_RECT), 'default crop is full [0,0,1,1] uncropped');
  check(hitTestCropHandle({ x: 0.01, y: 0.02 }, FULL_CROP_RECT) === 'nw', 'top-left corner hit-tests as nw');
  check(hitTestCropHandle({ x: 0.99, y: 0.98 }, FULL_CROP_RECT) === 'se', 'bottom-right corner hit-tests as se');
  check(hitTestCropHandle({ x: 0.5, y: 0.01 }, FULL_CROP_RECT) === 'n', 'top edge midpoint hit-tests as n');
  check(hitTestCropHandle({ x: 0.5, y: 0.5 }, FULL_CROP_RECT) === 'move', 'interior hit-tests as move');

  // Drag NW corner inward to (0.2, 0.15) and SE corner inward to (0.85, 0.8)
  sCrop = commitStroke(moveStroke(beginStroke(sCrop, { x: 0, y: 0 }), { x: 0.2, y: 0.15 }));
  check(hasCrop(sCrop) && near(sCrop.crop.x, 0.2) && near(sCrop.crop.y, 0.15) && near(sCrop.crop.w, 0.8) && near(sCrop.crop.h, 0.85), 'NW corner drag shrinks crop top-left');
  sCrop = commitStroke(moveStroke(beginStroke(sCrop, { x: 1, y: 1 }), { x: 0.8, y: 0.75 }));
  check(near(sCrop.crop.x, 0.2) && near(sCrop.crop.y, 0.15) && near(sCrop.crop.w, 0.6) && near(sCrop.crop.h, 0.6), 'SE corner drag shrinks crop bottom-right');

  // Slide interior crop window right/down, clamped inside [0, 1]
  sCrop = commitStroke(moveStroke(beginStroke(sCrop, { x: 0.5, y: 0.45 }), { x: 0.9, y: 0.9 }));
  check(near(sCrop.crop.x, 0.4) && near(sCrop.crop.y, 0.4) && near(sCrop.crop.w, 0.6) && near(sCrop.crop.h, 0.6), 'interior move slides crop and clamps against 1.0 boundary');

  // Minimum crop size guard prevents collapsing below MIN_CROP_SIZE
  const sCollapsed = commitStroke(moveStroke(beginStroke(sCrop, { x: 0.4, y: 0.4 }), { x: 0.99, y: 0.99 }));
  check(sCollapsed.crop.w >= MIN_CROP_SIZE - 1e-6 && sCollapsed.crop.h >= MIN_CROP_SIZE - 1e-6, 'crop enforces MIN_CROP_SIZE floor');

  // Pixel crop conversion never exceeds image bounds
  const pxCrop = resolvePixelCropRect({ x: 0.25, y: 0.1, w: 0.5, h: 0.8 }, 1080, 2400);
  check(pxCrop.originX === 270 && pxCrop.originY === 240 && pxCrop.width === 540 && pxCrop.height === 1920, 'resolvePixelCropRect computes exact integer pixel box');

  // Reset crop and undo back to cropped state
  const sReset = resetCrop(sCrop);
  check(!hasCrop(sReset) && canUndo(sReset), 'resetCrop restores full image and pushes undo entry');
  const sUndoneCrop = undo(sReset);
  check(hasCrop(sUndoneCrop) && near(sUndoneCrop.crop.x, 0.4) && near(sUndoneCrop.crop.w, 0.6), 'undo after resetCrop restores previous crop');
}

// ── 4. Arrow geometry, SVG path, and mosaic cell discretization ────────────
{
  // Horizontal right arrow on 1000x500 canvas
  const gRight = computeArrowGeometry({ x: 0.1, y: 0.5 }, { x: 0.9, y: 0.5 }, 1000, 500, 10);
  check(gRight.valid && near(gRight.length, 800), 'horizontal arrow length is 800px');
  check(near(gRight.tip.x, 900) && near(gRight.tip.y, 250), 'arrow tip equals end pixel');
  check(near(gRight.leftWing.x, gRight.rightWing.x) && near(gRight.leftWing.x, 900 - gRight.headLength), 'horizontal arrow wings share base X behind tip');
  check(near(gRight.leftWing.y - 250, -(gRight.rightWing.y - 250)) && near(Math.abs(gRight.leftWing.y - 250), gRight.headHalfWidth), 'arrow wings are symmetric about shaft');
  check(gRight.shaftEnd.x < gRight.tip.x && gRight.shaftEnd.x > gRight.leftWing.x, 'shaftEnd tucks cleanly inside the triangular head');

  // Short arrow caps headLength proportionally (<= 45% of length) so it never inverts.
  const gShort = computeArrowGeometry({ x: 0.5, y: 0.5 }, { x: 0.52, y: 0.5 }, 1000, 1000, 20);
  check(gShort.valid && gShort.headLength <= gShort.length * 0.45 + 1e-6, 'short arrow caps headLength at 45% of total length');

  // Degenerate zero-length arrow.
  const gZero = computeArrowGeometry({ x: 0.5, y: 0.5 }, { x: 0.5, y: 0.5 }, 1000, 1000, 10);
  check(!gZero.valid && gZero.length === 0, 'zero-length arrow reports valid=false with no NaN');

  // Diagonal 45-degree arrow symmetry check (wing distances from tip must be equal).
  const gDiag = computeArrowGeometry({ x: 0.2, y: 0.2 }, { x: 0.7, y: 0.7 }, 1000, 1000, 8);
  const dLeft = Math.hypot(gDiag.leftWing.x - gDiag.tip.x, gDiag.leftWing.y - gDiag.tip.y);
  const dRight = Math.hypot(gDiag.rightWing.x - gDiag.tip.x, gDiag.rightWing.y - gDiag.tip.y);
  check(gDiag.valid && near(dLeft, dRight), 'diagonal arrow wings are equidistant from tip');

  // SVG path output
  check(pointsToSvgPath([], 100, 100) === '', 'empty points -> empty SVG path');
  check(pointsToSvgPath([{ x: 0.5, y: 0.5 }], 100, 200) === 'M 50 100 L 50 100', 'single point -> dot SVG path');
  check(pointsToSvgPath([{ x: 0, y: 0 }, { x: 1, y: 1 }], 100, 200) === 'M 0 0 L 100 200', '2 points -> straight SVG segment');
  const smoothPath = pointsToSvgPath([{ x: 0, y: 0 }, { x: 0.5, y: 0 }, { x: 1, y: 1 }], 100, 100);
  check(smoothPath.startsWith('M 0 0 Q 50 0 ') && smoothPath.endsWith('L 100 100'), '3+ points -> midpoint quadratic Bezier SVG path');

  // Mosaic cell discretization: continuous, deduplicated, clipped to image bounds.
  const cells = computeMosaicCells([{ x: 0, y: 0 }, { x: 1, y: 1 }], 103, 77, 'medium');
  check(cells.length > 10, 'diagonal mosaic stroke covers continuous grid cells');
  const keys = new Set(cells.map(c => `${c.col},${c.row}`));
  check(keys.size === cells.length, 'mosaic cells are deduplicated');
  check(cells.every(c => c.x >= 0 && c.y >= 0 && c.x + c.w <= 103 && c.y + c.h <= 77 && c.w > 0 && c.h > 0), 'all mosaic cells are clipped inside [0, width] x [0, height]');
  const touchesBottomRight = cells.some(c => c.x + c.w === 103 && c.y + c.h === 77);
  check(touchesBottomRight, 'mosaic stroke reaching (1,1) clips cleanly at exact image corner');
}

// ── 5. Contain viewport <-> normalized coordinate mapping ──────────────────
{
  // Landscape image (1600x800, 2:1) in portrait viewport (400x800) -> top/bottom black bars (y=300..500, h=200)
  const landContain = computeContainRect({ width: 400, height: 800 }, { width: 1600, height: 800 });
  check(
    near(landContain.x, 0) && near(landContain.y, 300) && near(landContain.width, 400) && near(landContain.height, 200),
    'landscape image in portrait viewport computes top/bottom letterbox bars',
  );
  check(!isPointInContainRect({ x: 200, y: 100 }, landContain), 'top letterbox bar is outside contain rect');
  check(isPointInContainRect({ x: 200, y: 400 }, landContain), 'image center is inside contain rect');
  check(viewportToNormalized({ x: 200, y: 100 }, landContain, { clamp: false }) === null, 'clamp:false rejects touch inside top black bar');
  const clampedTop = viewportToNormalized({ x: 200, y: 100 }, landContain);
  check(!!clampedTop && near(clampedTop.x, 0.5) && near(clampedTop.y, 0), 'default clamp:true clamps drag in top black bar to y=0 edge');

  // Portrait image (600x1200, 1:2) in landscape viewport (800x400) -> left/right black bars (x=300..500)
  const portContain = computeContainRect({ width: 800, height: 400 }, { width: 600, height: 1200 });
  check(
    near(portContain.x, 300) && near(portContain.y, 0) && near(portContain.width, 200) && near(portContain.height, 400),
    'portrait image in landscape viewport computes left/right pillarbox bars',
  );
  check(viewportToNormalized({ x: 50, y: 200 }, portContain, { clamp: false }) === null, 'clamp:false rejects touch inside left black bar');
  const normPort = viewportToNormalized({ x: 350, y: 100 }, portContain);
  check(!!normPort && near(normPort.x, 0.25) && near(normPort.y, 0.25), 'portrait image point maps accurately');
  const backPort = normalizedToViewport(normPort!, portContain);
  check(near(backPort.x, 350) && near(backPort.y, 100), 'normalizedToViewport round-trips portrait point');

  // Square image (1000x1000) in square viewport (500x500) -> no bars
  const sqContain = computeContainRect({ width: 500, height: 500 }, { width: 1000, height: 1000 });
  check(near(sqContain.x, 0) && near(sqContain.y, 0) && near(sqContain.width, 500) && near(sqContain.height, 500), 'square image in square viewport fills container');
  const sqPt = viewportToNormalized({ x: 125, y: 375 }, sqContain);
  check(!!sqPt && near(sqPt.x, 0.25) && near(sqPt.y, 0.75), 'square viewport maps accurately');
  const sqBack = normalizedToViewport(sqPt!, sqContain);
  check(near(sqBack.x, 125) && near(sqBack.y, 375), 'square normalizedToViewport round-trips');

  // Invalid dimensions fail safely.
  const emptyContain = computeContainRect({ width: 0, height: 500 }, { width: 1000, height: 1000 });
  check(emptyContain.width === 0 && emptyContain.height === 0, 'zero viewport returns empty contain rect');
  check(viewportToNormalized({ x: 10, y: 10 }, emptyContain) === null, 'empty contain rect maps to null');
}

// ── 6. Annotated output filename builder ───────────────────────────────────
{
  check(buildAnnotatedFilename('screenshot.png') === 'annotated-screenshot.png', 'preserves .png extension');
  check(buildAnnotatedFilename('photo.JPEG') === 'annotated-photo.jpg', 'normalizes .JPEG to .jpg');
  check(buildAnnotatedFilename('clip.webp') === 'annotated-clip.webp', 'preserves .webp extension');
  check(buildAnnotatedFilename('IMG_1234.HEIC') === 'annotated-IMG_1234.png', 'converts non-canvas .HEIC extension to .png');
  check(buildAnnotatedFilename('screenshot.png', 'image/jpeg') === 'annotated-screenshot.jpg', 'explicit outputMime overrides extension');
  check(buildAnnotatedFilename('diagram-without-ext') === 'annotated-diagram-without-ext.png', 'extensionless name receives .png suffix');
  check(buildAnnotatedFilename('') === 'annotated-image.png', 'empty name falls back to annotated-image.png');
  check(buildAnnotatedFilename(null) === 'annotated-image.png', 'null name falls back to annotated-image.png');
  check(buildAnnotatedFilename('.png') === 'annotated-image.png', 'dot-only extension falls back to annotated-image.png');
  check(buildAnnotatedFilename('annotated-screenshot.png') === 'annotated-screenshot.png', 'avoids stacking annotated-annotated- prefix');
  check(buildAnnotatedFilename('/tmp/uploads/cap 1.png?token=abc') === 'annotated-cap 1.png', 'strips directory path and query string');
  check(buildAnnotatedFilename('C:\\Users\\demo\\bug:1?.png') === 'annotated-bug_1.png', 'sanitizes Windows path separators and unsafe characters');
}

// ── 7. Mock CanvasRenderingContext2D compositing & mosaic pixel averaging ──
{
  type DrawOp =
    | { op: 'save' | 'restore' | 'beginPath' | 'closePath' }
    | { op: 'moveTo' | 'lineTo'; x: number; y: number }
    | { op: 'quadraticCurveTo'; cpx: number; cpy: number; x: number; y: number }
    | { op: 'arc'; x: number; y: number; r: number }
    | { op: 'stroke'; strokeStyle: unknown; lineWidth: number; lineCap: string; lineJoin: string }
    | { op: 'fill'; fillStyle: unknown }
    | { op: 'strokeRect'; x: number; y: number; w: number; h: number; strokeStyle: unknown; lineWidth: number }
    | { op: 'fillRect'; x: number; y: number; w: number; h: number; fillStyle: unknown };

  function createMockCanvas(getImageDataImpl?: Canvas2DLike['getImageData']) {
    const ops: DrawOp[] = [];
    const ctx: Canvas2DLike = {
      strokeStyle: '',
      fillStyle: '',
      lineWidth: 1,
      lineCap: 'butt',
      lineJoin: 'miter',
      save() { ops.push({ op: 'save' }); },
      restore() { ops.push({ op: 'restore' }); },
      beginPath() { ops.push({ op: 'beginPath' }); },
      closePath() { ops.push({ op: 'closePath' }); },
      moveTo(x, y) { ops.push({ op: 'moveTo', x, y }); },
      lineTo(x, y) { ops.push({ op: 'lineTo', x, y }); },
      quadraticCurveTo(cpx, cpy, x, y) { ops.push({ op: 'quadraticCurveTo', cpx, cpy, x, y }); },
      arc(x, y, r) { ops.push({ op: 'arc', x, y, r }); },
      stroke() {
        ops.push({
          op: 'stroke',
          strokeStyle: ctx.strokeStyle,
          lineWidth: ctx.lineWidth,
          lineCap: ctx.lineCap,
          lineJoin: ctx.lineJoin,
        });
      },
      fill() { ops.push({ op: 'fill', fillStyle: ctx.fillStyle }); },
      strokeRect(x, y, w, h) {
        ops.push({
          op: 'strokeRect',
          x,
          y,
          w,
          h,
          strokeStyle: ctx.strokeStyle,
          lineWidth: ctx.lineWidth,
        });
      },
      fillRect(x, y, w, h) {
        ops.push({ op: 'fillRect', x, y, w, h, fillStyle: ctx.fillStyle });
      },
      ...(getImageDataImpl ? { getImageData: getImageDataImpl } : {}),
    };
    return { ctx, ops };
  }

  // Build a 100x100 synthetic ImageData: top half (y < 50) = rgb(200, 40, 20), bottom half (y >= 50) = rgb(20, 80, 220).
  const imgW = 100;
  const imgH = 100;
  const buf = new Uint8ClampedArray(imgW * imgH * 4);
  for (let y = 0; y < imgH; y++) {
    for (let x = 0; x < imgW; x++) {
      const idx = (y * imgW + x) * 4;
      if (y < 50) {
        buf[idx] = 200;
        buf[idx + 1] = 40;
        buf[idx + 2] = 20;
        buf[idx + 3] = 255;
      } else {
        buf[idx] = 20;
        buf[idx + 1] = 80;
        buf[idx + 2] = 220;
        buf[idx + 3] = 255;
      }
    }
  }
  const sourceImg: ImageDataLike = { width: imgW, height: imgH, data: buf };

  // Direct pixel-average helper checks.
  check(computeCellAverageColor(sourceImg, 0, 0, 10, 10) === 'rgb(200, 40, 20)', 'pure top-half block averages to exact red');
  check(computeCellAverageColor(sourceImg, 0, 60, 10, 10) === 'rgb(20, 80, 220)', 'pure bottom-half block averages to exact blue');
  check(computeCellAverageColor(sourceImg, 0, 45, 10, 10) === 'rgb(110, 60, 120)', '50/50 split boundary block averages to exact midpoint rgb(110, 60, 120)');

  // Compose all 4 annotation types (plus single-dot pen) in one render pass.
  let st = createAnnotatorState({ tool: 'pen', color: '#EF4444', strokeSize: 'medium' });
  st = commitStroke(moveStroke(moveStroke(beginStroke(st, { x: 0.1, y: 0.1 }), { x: 0.3, y: 0.25 }), { x: 0.5, y: 0.1 }));
  st = commitStroke(beginStroke(st, { x: 0.8, y: 0.2 })); // single-dot pen
  st = setColor(setStrokeSize(setTool(st, 'arrow'), 'thick'), '#3B82F6');
  st = commitStroke(moveStroke(beginStroke(st, { x: 0.1, y: 0.8 }), { x: 0.9, y: 0.8 }));
  st = setColor(setStrokeSize(setTool(st, 'rect'), 'thin'), '#22C55E');
  st = commitStroke(moveStroke(beginStroke(st, { x: 0.7, y: 0.6 }), { x: 0.2, y: 0.3 }));
  st = setStrokeSize(setTool(st, 'mosaic'), 'medium');
  st = commitStroke(moveStroke(beginStroke(st, { x: 0.5, y: 0.2 }), { x: 0.5, y: 0.8 }));

  const { ctx, ops } = createMockCanvas();
  renderAnnotationsToCanvas(ctx, imgW, imgH, st.items, sourceImg);

  const saves = ops.filter(o => o.op === 'save').length;
  const restores = ops.filter(o => o.op === 'restore').length;
  check(saves === 5 && saves === restores, 'canvas save/restore calls are strictly balanced across all 5 strokes');

  // Verify smooth pen curve (quadraticCurveTo + round cap/join)
  check(ops.some(o => o.op === 'quadraticCurveTo'), 'multi-point pen stroke draws smooth quadratic Beziers');
  const penStroke = ops.find(o => o.op === 'stroke' && o.strokeStyle === '#EF4444');
  check(
    !!penStroke && penStroke.op === 'stroke' && penStroke.lineCap === 'round' && penStroke.lineJoin === 'round',
    'pen stroke sets round lineCap and lineJoin with red strokeStyle',
  );
  check(ops.some(o => o.op === 'arc' && near(o.x, 80) && near(o.y, 20)), 'single-dot pen draws circular dot at (80, 20)');

  // Verify arrow shaft stroke + solid filled triangle head
  const arrowStroke = ops.find(o => o.op === 'stroke' && o.strokeStyle === '#3B82F6');
  const arrowFill = ops.find(o => o.op === 'fill' && o.fillStyle === '#3B82F6');
  check(!!arrowStroke && !!arrowFill, 'arrow renders both blue shaft stroke and solid blue triangle head');

  // Verify rect strokeRect with normalized coords (0.2..0.7 x 0.3..0.6 on 100x100)
  const rectOp = ops.find(o => o.op === 'strokeRect');
  check(
    !!rectOp
      && rectOp.op === 'strokeRect'
      && near(rectOp.x, 20)
      && near(rectOp.y, 30)
      && near(rectOp.w, 50)
      && near(rectOp.h, 30)
      && rectOp.strokeStyle === '#22C55E',
    'rect renders strokeRect with normalized coordinates and green strokeStyle',
  );

  // Verify mosaic fillRects sampled real red and blue pixels from sourceImg
  const mosaicFills = ops.filter(o => o.op === 'fillRect');
  check(mosaicFills.length > 0, 'mosaic emits fillRect blocks');
  check(
    mosaicFills.some(o => o.op === 'fillRect' && o.fillStyle === 'rgb(200, 40, 20)')
      && mosaicFills.some(o => o.op === 'fillRect' && o.fillStyle === 'rgb(20, 80, 220)'),
    'mosaic blocks compute real average colors from top red and bottom blue regions',
  );

  // Verify ctx.getImageData fallback when sourceImageData is omitted
  let getImageDataCalls = 0;
  const mockReadback = createMockCanvas(() => {
    getImageDataCalls++;
    return sourceImg;
  });
  renderAnnotationsToCanvas(mockReadback.ctx, imgW, imgH, [st.items[4]]);
  check(getImageDataCalls === 1, 'mosaic reads pixels via ctx.getImageData when sourceImageData is omitted');
  check(
    mockReadback.ops.some(o => o.op === 'fillRect' && o.fillStyle === 'rgb(200, 40, 20)'),
    'ctx.getImageData path renders true averaged pixel colors',
  );

  // Verify graceful fallback when ctx.getImageData throws SecurityError (tainted canvas)
  const mockTainted = createMockCanvas(() => {
    throw new Error('SecurityError: The canvas has been tainted by cross-origin data.');
  });
  renderAnnotationsToCanvas(mockTainted.ctx, imgW, imgH, [st.items[4]]);
  const fallbackFills = mockTainted.ops.filter(o => o.op === 'fillRect');
  check(
    fallbackFills.length > 0
      && fallbackFills.every(o => o.op === 'fillRect' && MOSAIC_FALLBACK_COLORS.includes(String(o.fillStyle))),
    'tainted canvas falls back cleanly to high-contrast mosaic privacy tiles without throwing',
  );

  // Verify non-mosaic strokes never call getImageData needlessly
  let unneededReadback = 0;
  const mockNoRead = createMockCanvas(() => {
    unneededReadback++;
    return sourceImg;
  });
  renderAnnotationsToCanvas(mockNoRead.ctx, imgW, imgH, [st.items[0]]);
  check(unneededReadback === 0, 'non-mosaic strokes skip ctx.getImageData overhead');

  // Verify ellipse stroke rendering on both minimal Canvas2DLike (Bezier fallback) and native ctx.ellipse
  let elState = setColor(setTool(createAnnotatorState(), 'ellipse'), '#F59E0B');
  elState = commitStroke(moveStroke(beginStroke(elState, { x: 0.2, y: 0.25 }), { x: 0.8, y: 0.75 }));
  const mockBezierEllipse = createMockCanvas();
  renderAnnotationsToCanvas(mockBezierEllipse.ctx, imgW, imgH, elState.items);
  check(
    mockBezierEllipse.ops.some(o => o.op === 'quadraticCurveTo')
      && mockBezierEllipse.ops.some(o => o.op === 'stroke' && o.strokeStyle === '#F59E0B'),
    'ellipse renders smooth closed Bezier stroke when ctx.ellipse is absent',
  );
  let nativeEllipseCalled = false;
  const mockNativeEllipse = createMockCanvas();
  mockNativeEllipse.ctx.ellipse = (cx, cy, rx, ry) => {
    if (near(cx, 50) && near(cy, 50) && near(rx, 30) && near(ry, 25)) nativeEllipseCalled = true;
  };
  renderAnnotationsToCanvas(mockNativeEllipse.ctx, imgW, imgH, elState.items);
  check(nativeEllipseCalled, 'ellipse uses native ctx.ellipse when available');
}

console.log(`image annotator model: ${ck}/${ck} checks passed`);
