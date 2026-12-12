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
import Svg, { Circle, G, Line, Path, Polygon, Rect } from 'react-native-svg';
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
  computeMosaicCells,
  createAnnotatorState,
  getRenderableAnnotations,
  hasAnnotations,
  isPointInContainRect,
  moveStroke,
  normalizeRect,
  pointsToSvgPath,
  redo,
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
  type Size2D,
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

const TOOL_META: Readonly<Record<AnnotatorTool, { icon: 'brush-outline' | 'arrow-up-outline' | 'square-outline' | 'grid-outline'; labelKey: string }>> = {
  pen: { icon: 'brush-outline', labelKey: 'annotator.tool.pen' },
  arrow: { icon: 'arrow-up-outline', labelKey: 'annotator.tool.arrow' },
  rect: { icon: 'square-outline', labelKey: 'annotator.tool.rect' },
  mosaic: { icon: 'grid-outline', labelKey: 'annotator.tool.mosaic' },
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

  // Keep latest containRect and exporting flag accessible to long-lived gesture handlers.
  const liveRef = useRef({ containRect, exporting });
  liveRef.current = { containRect, exporting };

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
      if (!isPointInContainRect(pt, rect)) return;
      const norm = viewportToNormalized(pt, rect, { clamp: false });
      if (!norm) return;
      e.preventDefault();
      drawingPointerIdRef.current = e.pointerId;
      try {
        el.setPointerCapture?.(e.pointerId);
      } catch {}
      setState(cur => beginStroke(cur, norm));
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
          return isPointInContainRect(pt, liveRef.current.containRect);
        },
        onMoveShouldSetPanResponder: (evt: GestureResponderEvent) => {
          if (Platform.OS === 'web' || liveRef.current.exporting) return false;
          return drawingActiveRef.current && evt.nativeEvent.touches.length <= 1;
        },
        onPanResponderTerminationRequest: () => false,
        onPanResponderGrant: (evt: GestureResponderEvent) => {
          const pt = { x: evt.nativeEvent.locationX, y: evt.nativeEvent.locationY };
          const norm = viewportToNormalized(pt, liveRef.current.containRect, { clamp: false });
          if (!norm) return;
          drawingActiveRef.current = true;
          setState(cur => beginStroke(cur, norm));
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
    const committed = state.active ? commitStroke(state) : state;
    if (!shouldExportAnnotatedImage(committed)) {
      onClose();
      return;
    }

    setExporting(true);
    setExportError(null);
    try {
      if (Platform.OS === 'web') {
        const result = await exportAnnotatedImageWeb(image.uri, committed.items, image.fileName);
        const nextDraft = buildWebAnnotatedDraft(image, result.blob, {
          width: result.width,
          height: result.height,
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
      const capturedUri = await captureRef(target, {
        format: 'png',
        quality: 1,
        result: 'tmpfile',
      });
      let fileSize: number | undefined;
      try {
        const info = await FileSystem.getInfoAsync(capturedUri);
        if (info.exists && typeof (info as any).size === 'number') {
          fileSize = (info as any).size;
        }
      } catch {}
      const nextDraft = buildNativeAnnotatedDraft(image, capturedUri, {
        width: imageSize?.width ?? Math.round(containRect.width),
        height: imageSize?.height ?? Math.round(containRect.height),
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
  const undoEnabled = canUndo(state) && !exporting;
  const redoEnabled = canRedo(state) && !exporting;
  const clearEnabled = hasAnnotations(state) && !exporting;
  const activeColor = sanitizeAnnotatorColor(state.color);
  const showColorRow = state.tool !== 'mosaic';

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

            {/* Color swatches (hidden for mosaic) + 3 stroke sizes */}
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
