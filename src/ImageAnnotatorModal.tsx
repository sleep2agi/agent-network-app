// #6147 (PR 2) — Cross-platform image annotator modal (Web / Tauri Desktop / iOS / Android).
//
// Zero new native dependencies:
//   - Live vector overlay via `react-native-svg` using the exact geometry helpers from
//     `src/image-annotator-model.ts` (`pointsToSvgPath`, `computeArrowGeometry`,
//     `normalizeRect`, `computeMosaicCells`).
//   - Web / Tauri Desktop export composites onto an offscreen `<canvas>` at full natural
//     resolution via `exportAnnotatedImageWeb` (`renderAnnotationsToCanvas` with real pixel
//     averaging for mosaic blocks).
//   - iOS / Android native export captures ONLY the exact `containRect` `<View>` wrapping
//     `<Image>` + `<Svg>` (no black letterbox bars) via dynamic `react-native-view-shot`.
//   - Every SVG/Canvas color passes through `sanitizeAnnotatorColor` (`ANNOTATOR_COLORS`
//     strict allowlist) before rendering.
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Image,
  Modal,
  PanResponder,
  Platform,
  Pressable,
  StyleSheet,
  View,
  type GestureResponderEvent,
  type LayoutChangeEvent,
} from 'react-native';
import Svg, { Circle, Ellipse, G, Line, Path, Polygon, Rect } from 'react-native-svg';
import * as FileSystem from 'expo-file-system/legacy';
import { Text } from './ui-text';
import { Ionicons } from './icons';
import { useTranslation } from './i18n-react';
import { useModalSafePadding } from './safe-area-runtime';
import { useEdgeSwipeBackBlock } from './edge-swipe-back-store';
import { isHarmonyShell, registerHarmonyBackHandler } from './harmony-bridge';
import { colors, onThemeChange, radius, spacing, themeMode, type as typeScale, weight } from './theme';
import type { PickedImage } from './attach';
import {
  ANNOTATOR_COLORS,
  ANNOTATOR_STROKE_SIZES,
  ANNOTATOR_TOOLS,
  MOSAIC_FALLBACK_COLORS,
  beginStroke,
  canRedo,
  canUndo,
  cancelStroke,
  clearAll,
  commitStroke,
  computeArrowGeometry,
  computeEllipseGeometry,
  computeMosaicCells,
  createAnnotatorState,
  getRenderableAnnotations,
  hasAnnotations,
  hasCrop,
  isPointInContainRect,
  moveStroke,
  normalizeRect,
  pointsToSvgPath,
  redo,
  resetCrop,
  resolvePixelCropRect,
  resolveStrokeWidthPx,
  setColor,
  setStrokeSize,
  setTool,
  undo,
  viewportToNormalized,
  type AnnotationItem,
  type AnnotatorColor,
  type AnnotatorState,
  type AnnotatorStrokeSize,
  type AnnotatorTool,
  type NormalizedRect,
  type Size2D,
  type ViewportRect,
} from './image-annotator-model';
import {
  buildNativeAnnotatedDraft,
  buildWebAnnotatedDraft,
  computeAnnotatorStageBox,
  exportAnnotatedImageWeb,
  resolveAnnotatorKeyAction,
  sanitizeAnnotatorColor,
  shouldExportAnnotatedImage,
} from './image-annotator-ui-model';

export interface ImageAnnotatorModalProps {
  image: PickedImage | null;
  onClose: () => void;
  onSave: (originalUri: string, annotated: PickedImage) => void;
}

const TOOL_META: Readonly<Record<AnnotatorTool, { icon: 'brush-outline' | 'arrow-up-outline' | 'square-outline' | 'ellipse-outline' | 'grid-outline' | 'crop-outline'; labelKey: string }>> = {
  pen: { icon: 'brush-outline', labelKey: 'annotator.tool.pen' },
  arrow: { icon: 'arrow-up-outline', labelKey: 'annotator.tool.arrow' },
  rect: { icon: 'square-outline', labelKey: 'annotator.tool.rect' },
  ellipse: { icon: 'ellipse-outline', labelKey: 'annotator.tool.ellipse' },
  mosaic: { icon: 'grid-outline', labelKey: 'annotator.tool.mosaic' },
  crop: { icon: 'crop-outline', labelKey: 'annotator.tool.crop' },
};

const SIZE_DOT_PX: Readonly<Record<AnnotatorStrokeSize, number>> = {
  thin: 6,
  medium: 10,
  thick: 15,
};

const SIZE_LABEL_KEY: Readonly<Record<AnnotatorStrokeSize, string>> = {
  thin: 'annotator.size.thin',
  medium: 'annotator.size.medium',
  thick: 'annotator.size.thick',
};

const COLOR_LABEL_KEY: Readonly<Record<AnnotatorColor, string>> = {
  '#EF4444': 'annotator.color.red',
  '#F59E0B': 'annotator.color.amber',
  '#22C55E': 'annotator.color.green',
  '#3B82F6': 'annotator.color.blue',
  '#FFFFFF': 'annotator.color.white',
};

const makeStyles = () => {
  const dark = themeMode() === 'dark';
  return StyleSheet.create({
    root: {
      flex: 1,
      backgroundColor: colors.bg,
    },
    topBar: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      backgroundColor: colors.card,
      borderBottomWidth: StyleSheet.hairlineWidth,
      borderBottomColor: colors.border,
      minHeight: 52,
      gap: spacing.sm,
    },
    topSide: {
      flexDirection: 'row',
      alignItems: 'center',
      minWidth: 64,
    },
    topSideRight: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'flex-end',
      minWidth: 64,
    },
    topCenter: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'center',
      gap: spacing.xs,
    },
    textBtn: {
      minHeight: 44,
      minWidth: 44,
      paddingHorizontal: spacing.sm,
      borderRadius: radius.control,
      alignItems: 'center',
      justifyContent: 'center',
    },
    textBtnPressed: {
      backgroundColor: colors.rowHover,
    },
    cancelText: {
      color: colors.text,
      fontSize: typeScale.body,
      fontWeight: weight.medium,
    },
    doneBtn: {
      minHeight: 36,
      minWidth: 64,
      paddingHorizontal: spacing.md,
      borderRadius: radius.pill,
      backgroundColor: colors.accent,
      alignItems: 'center',
      justifyContent: 'center',
      flexDirection: 'row',
      gap: spacing.xs,
    },
    doneBtnDisabled: {
      opacity: 0.6,
    },
    doneText: {
      color: colors.onAccent,
      fontSize: typeScale.body,
      fontWeight: weight.strong,
    },
    iconBtn: {
      width: 44,
      height: 44,
      borderRadius: radius.control,
      alignItems: 'center',
      justifyContent: 'center',
    },
    iconBtnPressed: {
      backgroundColor: colors.rowHover,
    },
    iconBtnDisabled: {
      opacity: 0.35,
    },
    stageWrap: {
      flex: 1,
      backgroundColor: dark ? colors.bg : colors.subtleFill,
      overflow: 'hidden',
      position: 'relative',
    },
    stageLoading: {
      position: 'absolute',
      top: 0,
      right: 0,
      bottom: 0,
      left: 0,
      alignItems: 'center',
      justifyContent: 'center',
    },
    hiddenProbe: {
      position: 'absolute',
      width: 1,
      height: 1,
      opacity: 0,
    },
    dock: {
      backgroundColor: colors.card,
      borderTopWidth: StyleSheet.hairlineWidth,
      borderTopColor: colors.border,
      alignItems: 'center',
    },
    dockInner: {
      width: '100%',
      maxWidth: 640,
      gap: spacing.xs,
    },
    errorBanner: {
      paddingHorizontal: spacing.md,
      paddingVertical: spacing.xs,
      borderRadius: radius.item,
      backgroundColor: colors.tonalBg,
      borderWidth: StyleSheet.hairlineWidth,
      borderColor: colors.failed,
      marginBottom: spacing.xs,
    },
    errorText: {
      color: colors.failed,
      fontSize: typeScale.small,
      textAlign: 'center',
    },
    subRow: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'center',
      flexWrap: 'wrap',
      gap: spacing.xs,
      minHeight: 44,
    },
    swatchGroup: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 2,
    },
    swatchHit: {
      width: 44,
      height: 44,
      borderRadius: radius.pill,
      alignItems: 'center',
      justifyContent: 'center',
    },
    swatchRing: {
      width: 28,
      height: 28,
      borderRadius: radius.pill,
      alignItems: 'center',
      justifyContent: 'center',
      borderWidth: 2,
      borderColor: 'transparent',
    },
    swatchRingOn: {
      borderColor: colors.accent,
    },
    swatchDot: {
      width: 20,
      height: 20,
      borderRadius: radius.pill,
      borderWidth: StyleSheet.hairlineWidth,
      borderColor: colors.border,
    },
    subDivider: {
      width: StyleSheet.hairlineWidth,
      height: 22,
      backgroundColor: colors.border,
      marginHorizontal: spacing.xs,
    },
    sizeGroup: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 2,
    },
    sizeHit: {
      width: 44,
      height: 44,
      borderRadius: radius.control,
      alignItems: 'center',
      justifyContent: 'center',
    },
    sizeHitOn: {
      backgroundColor: colors.tonalBg,
    },
    sizeDot: {
      borderRadius: radius.pill,
      backgroundColor: colors.textSecondary,
    },
    sizeDotOn: {
      backgroundColor: colors.accent,
    },
    cropBar: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      width: '100%',
      paddingHorizontal: spacing.sm,
      gap: spacing.sm,
      minHeight: 44,
    },
    cropHintText: {
      flex: 1,
      color: colors.textSecondary,
      fontSize: typeScale.small,
    },
    cropResetBtn: {
      minHeight: 34,
      paddingHorizontal: spacing.md,
      borderRadius: radius.pill,
      backgroundColor: colors.tonalBg,
      borderWidth: StyleSheet.hairlineWidth,
      borderColor: colors.border,
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'center',
      gap: 4,
    },
    cropResetBtnDisabled: {
      opacity: 0.4,
    },
    cropResetText: {
      color: colors.accent,
      fontSize: typeScale.small,
      fontWeight: weight.strong,
    },
    toolRow: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      gap: spacing.xs,
    },
    toolBtn: {
      flex: 1,
      minHeight: 48,
      borderRadius: radius.control,
      alignItems: 'center',
      justifyContent: 'center',
      paddingVertical: spacing.xs,
      paddingHorizontal: spacing.xs,
      gap: 2,
    },
    toolBtnOn: {
      backgroundColor: colors.tonalBg,
    },
    toolBtnPressed: {
      backgroundColor: colors.rowHover,
    },
    toolLabel: {
      fontSize: typeScale.caption,
      color: colors.textSecondary,
      fontWeight: weight.medium,
    },
    toolLabelOn: {
      color: colors.accent,
      fontWeight: weight.strong,
    },
  });
};

type AnnotatorStyles = ReturnType<typeof makeStyles>;

function useAnnotatorStyles(): AnnotatorStyles {
  const [v, setV] = useState(0);
  useEffect(() => onThemeChange(() => setV(n => n + 1)), []);
  return useMemo(makeStyles, [v]);
}

function waitAnimationFrames(count = 2): Promise<void> {
  return new Promise(resolve => {
    const raf = (globalThis as any).requestAnimationFrame as ((cb: () => void) => void) | undefined;
    if (!raf) {
      setTimeout(resolve, 32);
      return;
    }
    let left = count;
    const step = () => {
      left -= 1;
      if (left <= 0) resolve();
      else raf(step);
    };
    raf(step);
  });
}

function renderAnnotationSvgItem(
  item: AnnotationItem,
  width: number,
  height: number,
  mosaicOpaque: boolean,
) {
  if (width <= 0 || height <= 0) return null;

  if (item.tool === 'mosaic') {
    const cells = computeMosaicCells(item.points, width, height, item.size);
    if (!cells.length) return null;
    const fillOpacity = mosaicOpaque ? 1 : 0.85;
    return (
      <G key={item.id}>
        {cells.map(cell => (
          <Rect
            key={`${cell.col}:${cell.row}`}
            x={cell.x}
            y={cell.y}
            width={cell.w}
            height={cell.h}
            fill={MOSAIC_FALLBACK_COLORS[(cell.col + cell.row) % 2]}
            fillOpacity={fillOpacity}
          />
        ))}
      </G>
    );
  }

  // Strictly constrain rendered stroke/fill color to ANNOTATOR_COLORS allowlist.
  const safeColor = sanitizeAnnotatorColor(item.color);
  const strokePx = resolveStrokeWidthPx(item.size, width, height);

  if (item.tool === 'pen') {
    if (item.points.length === 0) return null;
    if (item.points.length === 1) {
      const p = item.points[0];
      return (
        <Circle
          key={item.id}
          cx={p.x * width}
          cy={p.y * height}
          r={strokePx / 2}
          fill={safeColor}
        />
      );
    }
    const d = pointsToSvgPath(item.points, width, height);
    if (!d) return null;
    return (
      <Path
        key={item.id}
        d={d}
        stroke={safeColor}
        strokeWidth={strokePx}
        strokeLinecap="round"
        strokeLinejoin="round"
        fill="none"
      />
    );
  }

  if (item.tool === 'arrow') {
    const geom = computeArrowGeometry(item.start, item.end, width, height, strokePx);
    if (!geom.valid) return null;
    const pts = `${geom.tip.x},${geom.tip.y} ${geom.leftWing.x},${geom.leftWing.y} ${geom.rightWing.x},${geom.rightWing.y}`;
    return (
      <G key={item.id}>
        <Line
          x1={geom.start.x}
          y1={geom.start.y}
          x2={geom.shaftEnd.x}
          y2={geom.shaftEnd.y}
          stroke={safeColor}
          strokeWidth={strokePx}
          strokeLinecap="round"
        />
        <Polygon points={pts} fill={safeColor} />
      </G>
    );
  }

  if (item.tool === 'ellipse') {
    const geom = computeEllipseGeometry(item.start, item.end, width, height);
    if (!geom.valid) return null;
    return (
      <Ellipse
        key={item.id}
        cx={geom.cx}
        cy={geom.cy}
        rx={geom.rx}
        ry={geom.ry}
        stroke={safeColor}
        strokeWidth={strokePx}
        fill="none"
      />
    );
  }

  // rect
  const nr = normalizeRect(item.start, item.end);
  const rw = nr.w * width;
  const rh = nr.h * height;
  if (rw < 0.5 && rh < 0.5) return null;
  return (
    <Rect
      key={item.id}
      x={nr.x * width}
      y={nr.y * height}
      width={rw}
      height={rh}
      stroke={safeColor}
      strokeWidth={strokePx}
      strokeLinejoin="round"
      fill="none"
    />
  );
}

const CROP_TOUCH_PAD_PX = 24;

function isPointInCropStage(point: { x: number; y: number }, rect: ViewportRect): boolean {
  if (rect.width <= 0 || rect.height <= 0) return false;
  return (
    point.x >= rect.x - CROP_TOUCH_PAD_PX
    && point.x <= rect.x + rect.width + CROP_TOUCH_PAD_PX
    && point.y >= rect.y - CROP_TOUCH_PAD_PX
    && point.y <= rect.y + rect.height + CROP_TOUCH_PAD_PX
  );
}

function computeCropHitRadius(rect: ViewportRect): { rx: number; ry: number } {
  return {
    rx: rect.width > 0 ? Math.max(0.05, Math.min(0.2, 26 / rect.width)) : 0.06,
    ry: rect.height > 0 ? Math.max(0.05, Math.min(0.2, 26 / rect.height)) : 0.06,
  };
}

/**
 * Losslessly crop a local file URI on iOS / Android using `expo-image-manipulator`.
 * Releases both `ImageRef` and `ImageManipulatorContext` deterministically to avoid
 * native bitmap retention or iOS SharedRef crashes (see attach.ts).
 */
async function cropNativeImageUri(
  uri: string,
  crop: NormalizedRect,
): Promise<{ uri: string; width: number; height: number }> {
  const { ImageManipulator, SaveFormat } = await import('expo-image-manipulator');
  let natW = 0;
  let natH = 0;
  const probeCtx = ImageManipulator.manipulate(uri);
  try {
    const probeRef = await probeCtx.renderAsync();
    try {
      natW = probeRef.width;
      natH = probeRef.height;
    } finally {
      probeRef.release();
    }
  } finally {
    probeCtx.release();
  }
  const pxCrop = resolvePixelCropRect(crop, natW, natH);
  const cropCtx = ImageManipulator.manipulate(uri).crop(pxCrop);
  try {
    const croppedRef = await cropCtx.renderAsync();
    try {
      const saved = await croppedRef.saveAsync({ compress: 1, format: SaveFormat.PNG });
      return { uri: saved.uri, width: saved.width, height: saved.height };
    } finally {
      croppedRef.release();
    }
  } finally {
    cropCtx.release();
  }
}

function renderCropOverlaySvg(
  crop: NormalizedRect,
  width: number,
  height: number,
  interactive: boolean,
) {
  if (width <= 0 || height <= 0) return null;
  const cx = crop.x * width;
  const cy = crop.y * height;
  const cw = crop.w * width;
  const ch = crop.h * height;
  const rx = cx + cw;
  const by = cy + ch;
  const maskOpacity = interactive ? 0.56 : 0.42;
  const arm = Math.max(10, Math.min(18, Math.min(cw, ch) * 0.24));
  const bar = Math.max(8, Math.min(18, Math.min(cw, ch) * 0.2));

  return (
    <Svg
      width={width}
      height={height}
      viewBox={`0 0 ${width} ${height}`}
      style={StyleSheet.absoluteFill}
    >
      {/* Dimmed exterior mask (4 bands around crop window) */}
      {cy > 0.5 ? <Rect x={0} y={0} width={width} height={cy} fill="#000000" fillOpacity={maskOpacity} /> : null}
      {height - by > 0.5 ? <Rect x={0} y={by} width={width} height={height - by} fill="#000000" fillOpacity={maskOpacity} /> : null}
      {cx > 0.5 ? <Rect x={0} y={cy} width={cx} height={ch} fill="#000000" fillOpacity={maskOpacity} /> : null}
      {width - rx > 0.5 ? <Rect x={rx} y={cy} width={width - rx} height={ch} fill="#000000" fillOpacity={maskOpacity} /> : null}

      {/* Crop frame */}
      <Rect
        x={cx}
        y={cy}
        width={cw}
        height={ch}
        stroke="#FFFFFF"
        strokeWidth={interactive ? 2 : 1.25}
        strokeDasharray={interactive ? undefined : '5,4'}
        fill="none"
      />

      {interactive ? (
        <G>
          {/* 3x3 rule-of-thirds guides */}
          <Line x1={cx + cw / 3} y1={cy} x2={cx + cw / 3} y2={by} stroke="#FFFFFF" strokeOpacity={0.34} strokeWidth={1} />
          <Line x1={cx + (cw * 2) / 3} y1={cy} x2={cx + (cw * 2) / 3} y2={by} stroke="#FFFFFF" strokeOpacity={0.34} strokeWidth={1} />
          <Line x1={cx} y1={cy + ch / 3} x2={rx} y2={cy + ch / 3} stroke="#FFFFFF" strokeOpacity={0.34} strokeWidth={1} />
          <Line x1={cx} y1={cy + (ch * 2) / 3} x2={rx} y2={cy + (ch * 2) / 3} stroke="#FFFFFF" strokeOpacity={0.34} strokeWidth={1} />

          {/* 4 L-shaped corner handles */}
          <Path
            d={`M ${cx} ${cy + arm} L ${cx} ${cy} L ${cx + arm} ${cy} M ${rx - arm} ${cy} L ${rx} ${cy} L ${rx} ${cy + arm} M ${cx} ${by - arm} L ${cx} ${by} L ${cx + arm} ${by} M ${rx - arm} ${by} L ${rx} ${by} L ${rx} ${by - arm}`}
            stroke="#FFFFFF"
            strokeWidth={3.5}
            strokeLinecap="square"
            fill="none"
          />

          {/* 4 edge midpoint bars */}
          <Line x1={cx + cw / 2 - bar / 2} y1={cy} x2={cx + cw / 2 + bar / 2} y2={cy} stroke="#FFFFFF" strokeWidth={3} strokeLinecap="round" />
          <Line x1={cx + cw / 2 - bar / 2} y1={by} x2={cx + cw / 2 + bar / 2} y2={by} stroke="#FFFFFF" strokeWidth={3} strokeLinecap="round" />
          <Line x1={cx} y1={cy + ch / 2 - bar / 2} x2={cx} y2={cy + ch / 2 + bar / 2} stroke="#FFFFFF" strokeWidth={3} strokeLinecap="round" />
          <Line x1={rx} y1={cy + ch / 2 - bar / 2} x2={rx} y2={cy + ch / 2 + bar / 2} stroke="#FFFFFF" strokeWidth={3} strokeLinecap="round" />
        </G>
      ) : null}
    </Svg>
  );
}

export default function ImageAnnotatorModal({ image, onClose, onSave }: ImageAnnotatorModalProps) {
  const { t } = useTranslation();
  const s = useAnnotatorStyles();
  const safe = useModalSafePadding('fullScreen');
  const [state, setState] = useState<AnnotatorState>(() => createAnnotatorState());
  const [stageSize, setStageSize] = useState<Size2D>({ width: 0, height: 0 });
  const [imageSize, setImageSize] = useState<Size2D | null>(null);
  const [exporting, setExporting] = useState(false);
  const [capturingNative, setCapturingNative] = useState(false);
  const [exportError, setExportError] = useState<string | null>(null);

  const captureViewRef = useRef<View | null>(null);
  const gestureLayerRef = useRef<View | null>(null);
  const drawingPointerIdRef = useRef<number | null>(null);
  const drawingActiveRef = useRef(false);

  // Reset editor state whenever a new image is opened.
  useEffect(() => {
    if (!image) return;
    setState(createAnnotatorState());
    setExporting(false);
    setCapturingNative(false);
    setExportError(null);
    drawingPointerIdRef.current = null;
    drawingActiveRef.current = false;
    if (image.width && image.height && image.width > 0 && image.height > 0) {
      setImageSize({ width: image.width, height: image.height });
    } else {
      setImageSize(null);
    }

    let cancelled = false;
    if (Platform.OS === 'web' && typeof (globalThis as any).Image === 'function') {
      const probe = new (globalThis as any).Image();
      probe.onload = () => {
        if (cancelled) return;
        const w = Number(probe.naturalWidth || probe.width || 0);
        const h = Number(probe.naturalHeight || probe.height || 0);
        if (w > 0 && h > 0) setImageSize({ width: w, height: h });
      };
      probe.src = image.uri;
    } else if (typeof Image.getSize === 'function') {
      Image.getSize(
        image.uri,
        (w, h) => {
          if (!cancelled && w > 0 && h > 0) setImageSize({ width: w, height: h });
        },
        () => {},
      );
    }
    return () => {
      cancelled = true;
    };
  }, [image]);

  const containRect = useMemo(
    () => computeAnnotatorStageBox(stageSize, imageSize),
    [stageSize, imageSize],
  );

  const handleCancel = useCallback(() => {
    if (exporting) return;
    onClose();
  }, [exporting, onClose]);

  useEdgeSwipeBackBlock(!!image);
  useEffect(() => {
    if (!image || Platform.OS !== 'web' || !isHarmonyShell()) return;
    return registerHarmonyBackHandler(() => {
      handleCancel();
      return true;
    });
  }, [image, handleCancel]);

  // Desktop keyboard shortcuts: Escape to cancel, Ctrl/Cmd+Z to undo, Ctrl/Cmd+Shift+Z / Ctrl+Y to redo.
  useEffect(() => {
    if (!image || Platform.OS !== 'web' || typeof window === 'undefined') return;
    const onKeyDown = (event: KeyboardEvent) => {
      const action = resolveAnnotatorKeyAction(event);
      if (!action) return;
      event.preventDefault();
      if (action === 'cancel') {
        handleCancel();
      } else if (action === 'undo') {
        setState(cur => undo(cur));
      } else if (action === 'redo') {
        setState(cur => redo(cur));
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [image, handleCancel]);

  // Keep latest containRect, exporting flag, and active tool accessible to long-lived gesture handlers.
  const liveRef = useRef({ containRect, exporting, tool: state.tool });
  liveRef.current = { containRect, exporting, tool: state.tool };

  // Web / Desktop pointer events (supports mouse drag, touch, and stylus; blocks drag-select & scroll).
  useEffect(() => {
    if (!image || Platform.OS !== 'web') return;
    const el = gestureLayerRef.current as unknown as HTMLElement | null;
    if (!el || typeof el.addEventListener !== 'function') return;

    const toStagePoint = (e: PointerEvent) => {
      const box = el.getBoundingClientRect();
      return { x: e.clientX - box.left, y: e.clientY - box.top };
    };

    const onPointerDown = (e: PointerEvent) => {
      if (liveRef.current.exporting) return;
      if (e.pointerType === 'mouse' && e.button !== 0) return;
      if (drawingPointerIdRef.current !== null) return;
      const pt = toStagePoint(e);
      const rect = liveRef.current.containRect;
      const cropMode = liveRef.current.tool === 'crop';
      if (cropMode ? !isPointInCropStage(pt, rect) : !isPointInContainRect(pt, rect)) return;
      const norm = viewportToNormalized(pt, rect, { clamp: cropMode });
      if (!norm) return;
      e.preventDefault();
      drawingPointerIdRef.current = e.pointerId;
      try {
        el.setPointerCapture?.(e.pointerId);
      } catch {}
      const cropHitRadius = computeCropHitRadius(rect);
      setState(cur => beginStroke(cur, norm, { cropHitRadius }));
    };

    const onPointerMove = (e: PointerEvent) => {
      if (drawingPointerIdRef.current !== e.pointerId) return;
      e.preventDefault();
      const pt = toStagePoint(e);
      const norm = viewportToNormalized(pt, liveRef.current.containRect, { clamp: true });
      if (!norm) return;
      setState(cur => moveStroke(cur, norm));
    };

    const onPointerUp = (e: PointerEvent) => {
      if (drawingPointerIdRef.current !== e.pointerId) return;
      e.preventDefault();
      drawingPointerIdRef.current = null;
      try {
        el.releasePointerCapture?.(e.pointerId);
      } catch {}
      setState(cur => commitStroke(cur));
    };

    const onPointerCancel = (e: PointerEvent) => {
      if (drawingPointerIdRef.current !== e.pointerId) return;
      drawingPointerIdRef.current = null;
      setState(cur => cancelStroke(cur));
    };

    el.addEventListener('pointerdown', onPointerDown);
    el.addEventListener('pointermove', onPointerMove);
    el.addEventListener('pointerup', onPointerUp);
    el.addEventListener('pointercancel', onPointerCancel);
    return () => {
      el.removeEventListener('pointerdown', onPointerDown);
      el.removeEventListener('pointermove', onPointerMove);
      el.removeEventListener('pointerup', onPointerUp);
      el.removeEventListener('pointercancel', onPointerCancel);
    };
  }, [image]);

  // iOS / Android single-finger PanResponder on the full-stage empty overlay (locationX/Y relative to stage).
  const nativePanResponder = useMemo(
    () =>
      PanResponder.create({
        onStartShouldSetPanResponder: (evt: GestureResponderEvent) => {
          if (Platform.OS === 'web' || liveRef.current.exporting) return false;
          const touches = (evt.nativeEvent as any).touches;
          if (Array.isArray(touches) && touches.length > 1) return false;
          const pt = { x: evt.nativeEvent.locationX, y: evt.nativeEvent.locationY };
          const rect = liveRef.current.containRect;
          return liveRef.current.tool === 'crop'
            ? isPointInCropStage(pt, rect)
            : isPointInContainRect(pt, rect);
        },
        onMoveShouldSetPanResponder: (evt: GestureResponderEvent) => {
          if (Platform.OS === 'web' || liveRef.current.exporting) return false;
          return drawingActiveRef.current && evt.nativeEvent.touches.length <= 1;
        },
        onPanResponderTerminationRequest: () => false,
        onPanResponderGrant: (evt: GestureResponderEvent) => {
          const pt = { x: evt.nativeEvent.locationX, y: evt.nativeEvent.locationY };
          const rect = liveRef.current.containRect;
          const cropMode = liveRef.current.tool === 'crop';
          const norm = viewportToNormalized(pt, rect, { clamp: cropMode });
          if (!norm) return;
          drawingActiveRef.current = true;
          const cropHitRadius = computeCropHitRadius(rect);
          setState(cur => beginStroke(cur, norm, { cropHitRadius }));
        },
        onPanResponderMove: (evt: GestureResponderEvent) => {
          if (!drawingActiveRef.current) return;
          if (evt.nativeEvent.touches.length > 1) {
            drawingActiveRef.current = false;
            setState(cur => cancelStroke(cur));
            return;
          }
          const pt = { x: evt.nativeEvent.locationX, y: evt.nativeEvent.locationY };
          const norm = viewportToNormalized(pt, liveRef.current.containRect, { clamp: true });
          if (!norm) return;
          setState(cur => moveStroke(cur, norm));
        },
        onPanResponderRelease: () => {
          if (!drawingActiveRef.current) return;
          drawingActiveRef.current = false;
          setState(cur => commitStroke(cur));
        },
        onPanResponderTerminate: () => {
          if (!drawingActiveRef.current) return;
          drawingActiveRef.current = false;
          setState(cur => cancelStroke(cur));
        },
      }),
    [],
  );

  const handleStageLayout = useCallback((e: LayoutChangeEvent) => {
    const { width, height } = e.nativeEvent.layout;
    if (width > 0 && height > 0) {
      setStageSize(prev => (prev.width === width && prev.height === height ? prev : { width, height }));
    }
  }, []);

  const handleImageLoad = useCallback((e: any) => {
    const src = e?.nativeEvent?.source;
    const w = Number(src?.width || 0);
    const h = Number(src?.height || 0);
    if (w > 0 && h > 0) {
      setImageSize(prev => (prev && prev.width === w && prev.height === h ? prev : { width: w, height: h }));
    }
  }, []);

  const handleDone = useCallback(async () => {
    if (!image || exporting) return;
    const committed = state.active || state.activeCrop ? commitStroke(state) : state;
    if (!shouldExportAnnotatedImage(committed)) {
      onClose();
      return;
    }

    setExporting(true);
    setExportError(null);
    try {
      if (Platform.OS === 'web') {
        const result = await exportAnnotatedImageWeb(
          image.uri,
          committed.items,
          image.fileName,
          undefined,
          committed.crop,
        );
        const nextDraft = buildWebAnnotatedDraft(image, result.blob, {
          width: result.width,
          height: result.height,
        });
        onSave(image.uri, nextDraft);
        onClose();
        return;
      }

      const annotated = hasAnnotations(committed);
      const cropped = hasCrop(committed);

      // Pure crop on iOS / Android: slice directly at full original pixel resolution.
      if (!annotated && cropped) {
        const out = await cropNativeImageUri(image.uri, committed.crop);
        let fileSize: number | undefined;
        try {
          const info = await FileSystem.getInfoAsync(out.uri);
          if (info.exists && typeof (info as any).size === 'number') {
            fileSize = (info as any).size;
          }
        } catch {}
        const nextDraft = buildNativeAnnotatedDraft(image, out.uri, {
          width: out.width,
          height: out.height,
          fileSize,
        });
        onSave(image.uri, nextDraft);
        onClose();
        return;
      }

      // iOS / Android native export: render opaque mosaic tiles and capture strictly the image box.
      setCapturingNative(true);
      await waitAnimationFrames(2);
      const target = captureViewRef.current;
      if (!target) throw new Error('Capture target unavailable');
      const { captureRef } = await import('react-native-view-shot');
      let finalUri = await captureRef(target, {
        format: 'png',
        quality: 1,
        result: 'tmpfile',
      });
      let outWidth = imageSize?.width ?? Math.round(containRect.width);
      let outHeight = imageSize?.height ?? Math.round(containRect.height);

      if (cropped) {
        const intermediateUri = finalUri;
        const out = await cropNativeImageUri(intermediateUri, committed.crop);
        finalUri = out.uri;
        outWidth = out.width;
        outHeight = out.height;
        void FileSystem.deleteAsync(intermediateUri, { idempotent: true }).catch(() => {});
      }

      let fileSize: number | undefined;
      try {
        const info = await FileSystem.getInfoAsync(finalUri);
        if (info.exists && typeof (info as any).size === 'number') {
          fileSize = (info as any).size;
        }
      } catch {}
      const nextDraft = buildNativeAnnotatedDraft(image, finalUri, {
        width: outWidth,
        height: outHeight,
        fileSize,
      });
      onSave(image.uri, nextDraft);
      onClose();
    } catch {
      setExportError(t('annotator.exportFailed'));
    } finally {
      setCapturingNative(false);
      setExporting(false);
    }
  }, [image, exporting, state, imageSize, containRect, onSave, onClose, t]);

  if (!image) return null;

  const renderables = getRenderableAnnotations(state);
  const cropped = hasCrop(state);
  const cropToolActive = state.tool === 'crop';
  const showCropOverlay = cropToolActive || cropped;
  const undoEnabled = canUndo(state) && !exporting;
  const redoEnabled = canRedo(state) && !exporting;
  const clearEnabled = (hasAnnotations(state) || cropped) && !exporting;
  const activeColor = sanitizeAnnotatorColor(state.color);
  const showColorRow = state.tool !== 'mosaic' && !cropToolActive;

  const topPad = {
    paddingTop: safe.paddingTop + spacing.xs,
    paddingBottom: spacing.xs,
    paddingLeft: safe.paddingLeft + spacing.md,
    paddingRight: safe.paddingRight + spacing.md,
  };
  const bottomPad = {
    paddingTop: spacing.xs,
    paddingBottom: safe.paddingBottom + spacing.sm,
    paddingLeft: safe.paddingLeft + spacing.md,
    paddingRight: safe.paddingRight + spacing.md,
  };
  const webOverlayStyle = Platform.OS === 'web'
    ? ({ touchAction: 'none', userSelect: 'none', cursor: 'crosshair' } as any)
    : null;

  return (
    <Modal
      visible
      transparent={false}
      animationType="fade"
      statusBarTranslucent
      onRequestClose={handleCancel}
    >
      <View style={s.root} testID="image-annotator-modal">
        {/* Top action bar */}
        <View style={[s.topBar, topPad]}>
          <View style={s.topSide}>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={t('annotator.cancel')}
              testID="annotator-cancel"
              disabled={exporting}
              onPress={handleCancel}
              style={({ pressed }) => [s.textBtn, pressed && s.textBtnPressed]}
            >
              <Text style={s.cancelText}>{t('annotator.cancel')}</Text>
            </Pressable>
          </View>

          <View style={s.topCenter}>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={t('annotator.undo')}
              testID="annotator-undo"
              disabled={!undoEnabled}
              onPress={() => setState(cur => undo(cur))}
              style={({ pressed }) => [
                s.iconBtn,
                pressed && undoEnabled && s.iconBtnPressed,
                !undoEnabled && s.iconBtnDisabled,
              ]}
            >
              <Ionicons name="arrow-undo-outline" size={20} color={colors.text} />
            </Pressable>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={t('annotator.redo')}
              testID="annotator-redo"
              disabled={!redoEnabled}
              onPress={() => setState(cur => redo(cur))}
              style={({ pressed }) => [
                s.iconBtn,
                pressed && redoEnabled && s.iconBtnPressed,
                !redoEnabled && s.iconBtnDisabled,
              ]}
            >
              <Ionicons name="arrow-redo-outline" size={20} color={colors.text} />
            </Pressable>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={t('annotator.clear')}
              testID="annotator-clear"
              disabled={!clearEnabled}
              onPress={() => setState(cur => clearAll(cur))}
              style={({ pressed }) => [
                s.iconBtn,
                pressed && clearEnabled && s.iconBtnPressed,
                !clearEnabled && s.iconBtnDisabled,
              ]}
            >
              <Ionicons name="trash-outline" size={19} color={colors.text} />
            </Pressable>
          </View>

          <View style={s.topSideRight}>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={t('annotator.done')}
              testID="annotator-done"
              disabled={exporting}
              onPress={handleDone}
              style={({ pressed }) => [
                s.doneBtn,
                (exporting || pressed) && s.doneBtnDisabled,
              ]}
            >
              {exporting ? (
                <ActivityIndicator size="small" color={colors.onAccent} />
              ) : (
                <Text style={s.doneText}>{t('annotator.done')}</Text>
              )}
            </Pressable>
          </View>
        </View>

        {/* Center canvas stage */}
        <View style={s.stageWrap} onLayout={handleStageLayout} testID="annotator-stage">
          {containRect.width > 0 && containRect.height > 0 ? (
            <>
              <View
                ref={captureViewRef}
                collapsable={false}
                pointerEvents="none"
                testID="annotator-capture-frame"
                style={{
                  position: 'absolute',
                  left: containRect.x,
                  top: containRect.y,
                  width: containRect.width,
                  height: containRect.height,
                  overflow: 'hidden',
                }}
              >
                <Image
                  source={{ uri: image.uri }}
                  style={{ width: containRect.width, height: containRect.height }}
                  resizeMode="stretch"
                  onLoad={handleImageLoad}
                />
                <Svg
                  width={containRect.width}
                  height={containRect.height}
                  viewBox={`0 0 ${containRect.width} ${containRect.height}`}
                  style={StyleSheet.absoluteFill}
                >
                  {renderables.map(item =>
                    renderAnnotationSvgItem(item, containRect.width, containRect.height, capturingNative),
                  )}
                </Svg>
              </View>
              {showCropOverlay ? (
                <View
                  pointerEvents="none"
                  testID="annotator-crop-overlay"
                  style={{
                    position: 'absolute',
                    left: containRect.x,
                    top: containRect.y,
                    width: containRect.width,
                    height: containRect.height,
                  }}
                >
                  {renderCropOverlaySvg(state.crop, containRect.width, containRect.height, cropToolActive)}
                </View>
              ) : null}
            </>
          ) : (
            <>
              <Image
                source={{ uri: image.uri }}
                style={s.hiddenProbe}
                onLoad={handleImageLoad}
              />
              <View style={s.stageLoading} pointerEvents="none">
                <ActivityIndicator size="small" color={colors.accent} />
              </View>
            </>
          )}

          {/* Full-stage gesture capture layer (blocks letterbox mis-taps via isPointInContainRect) */}
          <View
            ref={gestureLayerRef}
            testID="annotator-gesture-layer"
            style={[StyleSheet.absoluteFill, webOverlayStyle]}
            {...(Platform.OS === 'web' ? {} : nativePanResponder.panHandlers)}
          />
        </View>

        {/* Bottom tool dock */}
        <View style={[s.dock, bottomPad]}>
          <View style={s.dockInner}>
            {exportError ? (
              <View style={s.errorBanner} testID="annotator-error">
                <Text style={s.errorText}>{exportError}</Text>
              </View>
            ) : null}

            {/* Color swatches + 3 stroke sizes, or crop controls when crop tool is active */}
            {cropToolActive ? (
              <View style={s.cropBar} testID="annotator-crop-bar">
                <Text style={s.cropHintText} numberOfLines={1}>{t('annotator.cropHint')}</Text>
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={t('annotator.cropReset')}
                  testID="annotator-crop-reset"
                  disabled={!cropped || exporting}
                  onPress={() => setState(cur => resetCrop(cur))}
                  style={({ pressed }) => [
                    s.cropResetBtn,
                    (!cropped || exporting || pressed) && s.cropResetBtnDisabled,
                  ]}
                >
                  <Ionicons name="refresh-outline" size={15} color={colors.accent} />
                  <Text style={s.cropResetText}>{t('annotator.cropReset')}</Text>
                </Pressable>
              </View>
            ) : (
              <View style={s.subRow}>
                {showColorRow ? (
                  <>
                    <View style={s.swatchGroup} testID="annotator-colors">
                      {ANNOTATOR_COLORS.map(swatch => {
                        const selected = activeColor === swatch;
                        return (
                          <Pressable
                            key={swatch}
                            accessibilityRole="button"
                            accessibilityLabel={t(COLOR_LABEL_KEY[swatch])}
                            accessibilityState={{ selected }}
                            testID={`annotator-color-${swatch.slice(1).toLowerCase()}`}
                            onPress={() => setState(cur => setColor(cur, sanitizeAnnotatorColor(swatch)))}
                            style={s.swatchHit}
                          >
                            <View style={[s.swatchRing, selected && s.swatchRingOn]}>
                              <View style={[s.swatchDot, { backgroundColor: swatch }]} />
                            </View>
                          </Pressable>
                        );
                      })}
                    </View>
                    <View style={s.subDivider} />
                  </>
                ) : null}

                <View style={s.sizeGroup} testID="annotator-sizes">
                  {ANNOTATOR_STROKE_SIZES.map(sz => {
                    const selected = state.strokeSize === sz;
                    const dotPx = SIZE_DOT_PX[sz];
                    return (
                      <Pressable
                        key={sz}
                        accessibilityRole="button"
                        accessibilityLabel={t(SIZE_LABEL_KEY[sz])}
                        accessibilityState={{ selected }}
                        testID={`annotator-size-${sz}`}
                        onPress={() => setState(cur => setStrokeSize(cur, sz))}
                        style={[s.sizeHit, selected && s.sizeHitOn]}
                      >
                        <View
                          style={[
                            s.sizeDot,
                            selected && s.sizeDotOn,
                            { width: dotPx, height: dotPx },
                          ]}
                        />
                      </Pressable>
                    );
                  })}
                </View>
              </View>
            )}

            {/* Primary 4-tool bar */}
            <View style={s.toolRow} testID="annotator-tools">
              {ANNOTATOR_TOOLS.map(tool => {
                const selected = state.tool === tool;
                const meta = TOOL_META[tool];
                return (
                  <Pressable
                    key={tool}
                    accessibilityRole="tab"
                    accessibilityLabel={t(meta.labelKey)}
                    accessibilityState={{ selected }}
                    testID={`annotator-tool-${tool}`}
                    onPress={() => setState(cur => setTool(cur, tool))}
                    style={({ pressed }) => [
                      s.toolBtn,
                      selected && s.toolBtnOn,
                      pressed && !selected && s.toolBtnPressed,
                    ]}
                  >
                    <Ionicons
                      name={meta.icon}
                      size={20}
                      color={selected ? colors.accent : colors.textSecondary}
                    />
                    <Text style={[s.toolLabel, selected && s.toolLabelOn]} numberOfLines={1}>
                      {t(meta.labelKey)}
                    </Text>
                  </Pressable>
                );
              })}
            </View>
          </View>
        </View>
      </View>
    </Modal>
  );
}
