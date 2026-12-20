// #6147 (PR 2) — Pure helper & export orchestration model for ImageAnnotatorModal
// and Chat/DM draft image editing entry points.
//
// Zero React Native / Expo runtime imports so Bun unit tests exercise every branch
// (color allowlist security guard, draft image vs video isolation, in-place order-preserving
// replacement, no-op close guard, keyboard shortcuts, and Web/Native export builders).
import type { PickedImage } from './attach';
import { isDraftImage, isDraftVideo } from './image-draft';
import {
  ANNOTATOR_COLORS,
  DEFAULT_ANNOTATOR_COLOR,
  buildAnnotatedFilename,
  computeContainRect,
  hasAnnotations,
  hasCrop,
  isCroppedRect,
  renderAnnotationsToCanvas,
  resolvePixelCropRect,
  type AnnotationItem,
  type AnnotatorColor,
  type AnnotatorState,
  type Canvas2DLike,
  type NormalizedRect,
  type Size2D,
  type ViewportRect,
} from './image-annotator-model';

const ALLOWED_COLOR_MAP = new Map<string, AnnotatorColor>(
  ANNOTATOR_COLORS.map(c => [c.toUpperCase(), c]),
);

/**
 * Strictly validate an annotation color against the `ANNOTATOR_COLORS` preset allowlist.
 * Because `image-annotator-model.ts`'s `setColor` accepts any non-empty string, every UI
 * SVG/Canvas render path MUST normalize colors through this allowlist before applying them.
 */
export function isAllowedAnnotatorColor(color: string | null | undefined): color is AnnotatorColor {
  if (typeof color !== 'string') return false;
  return ALLOWED_COLOR_MAP.has(color.trim().toUpperCase());
}

/**
 * Return the canonical preset `#RRGGBB` color from `ANNOTATOR_COLORS`, falling back to
 * `DEFAULT_ANNOTATOR_COLOR` (`#EF4444`) for any unapproved, malformed, or injection-like value.
 */
export function sanitizeAnnotatorColor(color: string | null | undefined): AnnotatorColor {
  if (typeof color !== 'string') return DEFAULT_ANNOTATOR_COLOR;
  return ALLOWED_COLOR_MAP.get(color.trim().toUpperCase()) ?? DEFAULT_ANNOTATOR_COLOR;
}

/** Return a copy of an annotation item with its color strictly constrained to `ANNOTATOR_COLORS`. */
export function sanitizeAnnotationItem(item: AnnotationItem): AnnotationItem {
  if (item.tool === 'mosaic') return item;
  const safeColor = sanitizeAnnotatorColor(item.color);
  if (safeColor === item.color) return item;
  return { ...item, color: safeColor };
}

/** Sanitize all annotation items prior to SVG rendering or lossless `<canvas>` export. */
export function sanitizeAnnotations(items: readonly AnnotationItem[]): AnnotationItem[] {
  return items.map(sanitizeAnnotationItem);
}

/**
 * True only for image drafts eligible for the image annotator.
 * Strictly excludes videos (`DraftVideoTile`, #6144) and generic file attachments.
 */
export function canAnnotateDraftItem(
  item: Pick<PickedImage, 'fileName' | 'mimeType'> | null | undefined,
): boolean {
  if (!item) return false;
  if (isDraftVideo(item)) return false;
  return isDraftImage(item);
}

/**
 * Replace a single draft attachment in-place by its original URI while preserving the
 * exact ordering of all remaining images, videos, and files.
 * Returns `replaced` so the caller can release any revoked `blob:` URL safely.
 */
export function replaceDraftAttachment(
  draft: readonly PickedImage[],
  targetUri: string,
  replacement: PickedImage,
): { next: PickedImage[]; replaced: PickedImage | null } {
  const index = draft.findIndex(item => item.uri === targetUri);
  if (index < 0) return { next: [...draft], replaced: null };
  const replaced = draft[index];
  const next = [...draft.slice(0, index), replacement, ...draft.slice(index + 1)];
  return { next, replaced };
}

/**
 * True when pressing "Done" should composite/crop and replace the draft image.
 * When neither annotations nor a crop adjustment were committed, closing leaves the original untouched.
 */
export function shouldExportAnnotatedImage(state: AnnotatorState): boolean {
  return hasAnnotations(state) || hasCrop(state);
}

/**
 * Resolve keyboard shortcuts inside the desktop/Web annotator modal.
 */
export type AnnotatorKeyAction = 'cancel' | 'undo' | 'redo' | null;

export function resolveAnnotatorKeyAction(event: {
  key?: string;
  ctrlKey?: boolean;
  metaKey?: boolean;
  shiftKey?: boolean;
}): AnnotatorKeyAction {
  const key = event.key ?? '';
  if (key === 'Escape') return 'cancel';
  const mod = !!(event.ctrlKey || event.metaKey);
  if (!mod) return null;
  const lower = key.toLowerCase();
  if (lower === 'z') return event.shiftKey ? 'redo' : 'undo';
  if (lower === 'y' && event.ctrlKey && !event.metaKey) return 'redo';
  return null;
}

/**
 * Only set `crossOrigin = 'anonymous'` on remote HTTP(S) URLs; applying it to `blob:`,
 * `data:`, or local WebView URIs can fail image loading on some desktop shells.
 */
export function shouldUseCrossOriginAnonymous(uri: string): boolean {
  return /^https?:\/\//i.test(uri.trim());
}

/** Compute the rendered image contain rectangle inside the editor stage. */
export function computeAnnotatorStageBox(viewport: Size2D, image: Size2D | null): ViewportRect {
  if (!image) return { x: 0, y: 0, width: 0, height: 0 };
  return computeContainRect(viewport, image);
}

/** Build a replacement draft item from a Web/Desktop PNG Blob export. */
export function buildWebAnnotatedDraft(
  original: PickedImage,
  blob: Blob,
  options?: {
    width?: number;
    height?: number;
    makeUrl?: (b: Blob) => string;
  },
): PickedImage {
  const makeUrl = options?.makeUrl ?? ((b: Blob) => URL.createObjectURL(b));
  return {
    uri: makeUrl(blob),
    fileName: buildAnnotatedFilename(original.fileName, 'image/png'),
    mimeType: 'image/png',
    fileSize: typeof blob.size === 'number' ? blob.size : undefined,
    width: options?.width ?? original.width,
    height: options?.height ?? original.height,
    webFile: blob,
  };
}

/** Build a replacement draft item from an iOS/Android `captureRef` PNG temp file. */
export function buildNativeAnnotatedDraft(
  original: PickedImage,
  capturedUri: string,
  options?: {
    width?: number;
    height?: number;
    fileSize?: number;
  },
): PickedImage {
  return {
    uri: capturedUri,
    fileName: buildAnnotatedFilename(original.fileName, 'image/png'),
    mimeType: 'image/png',
    fileSize: options?.fileSize,
    width: options?.width ?? original.width,
    height: options?.height ?? original.height,
  };
}

// ── Web / Desktop offscreen <canvas> lossless export ───────────────────────

export interface WebLoadedImage {
  readonly naturalWidth: number;
  readonly naturalHeight: number;
  readonly source: unknown;
}

export interface WebCanvas2DLike extends Canvas2DLike {
  drawImage(
    image: unknown,
    sxOrDx: number,
    syOrDy: number,
    swOrDw?: number,
    shOrDh?: number,
    dx?: number,
    dy?: number,
    dw?: number,
    dh?: number,
  ): void;
}

export interface WebCanvasLike {
  width: number;
  height: number;
  getContext(type: '2d'): WebCanvas2DLike | null;
  toBlob?: (cb: (blob: Blob | null) => void, mimeType?: string, quality?: number) => void;
  toDataURL?: (mimeType?: string, quality?: number) => string;
}

export interface WebExportDeps {
  loadImage: (uri: string) => Promise<WebLoadedImage>;
  createCanvas: (width: number, height: number) => WebCanvasLike;
}

export interface WebExportResult {
  blob: Blob;
  fileName: string;
  width: number;
  height: number;
}

function dataUrlToBlob(dataUrl: string): Blob {
  const comma = dataUrl.indexOf(',');
  if (comma < 0) throw new Error('Invalid canvas data URL');
  const header = dataUrl.slice(0, comma);
  const body = dataUrl.slice(comma + 1);
  const mimeMatch = /^data:([^;,]+)/i.exec(header);
  const mime = mimeMatch ? mimeMatch[1] : 'image/png';
  const binary = atob(body);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return new Blob([bytes], { type: mime });
}

function defaultWebExportDeps(): WebExportDeps {
  return {
    loadImage: (uri: string) =>
      new Promise<WebLoadedImage>((resolve, reject) => {
        const ImgCtor = (globalThis as any).Image;
        if (typeof ImgCtor !== 'function') {
          reject(new Error('Image constructor unavailable'));
          return;
        }
        const img = new ImgCtor();
        if (shouldUseCrossOriginAnonymous(uri)) {
          img.crossOrigin = 'anonymous';
        }
        img.onload = () => {
          const w = Number(img.naturalWidth || img.width || 0);
          const h = Number(img.naturalHeight || img.height || 0);
          if (w <= 0 || h <= 0) {
            reject(new Error('Loaded image has invalid dimensions'));
            return;
          }
          resolve({ naturalWidth: w, naturalHeight: h, source: img });
        };
        img.onerror = () => reject(new Error('Failed to load image for annotation export'));
        img.src = uri;
      }),
    createCanvas: (width: number, height: number) => {
      const doc = (globalThis as any).document;
      if (!doc?.createElement) throw new Error('Canvas document unavailable');
      const canvas = doc.createElement('canvas') as WebCanvasLike;
      canvas.width = width;
      canvas.height = height;
      return canvas;
    },
  };
}

/**
 * Composite committed annotations onto an offscreen `<canvas>` at the original image's
 * full natural resolution (and optionally slice out `crop`) as a lossless PNG `Blob`.
 */
export async function exportAnnotatedImageWeb(
  imageUri: string,
  annotations: readonly AnnotationItem[],
  originalName: string,
  deps?: WebExportDeps,
  crop?: NormalizedRect | null,
): Promise<WebExportResult> {
  const runtime = deps ?? defaultWebExportDeps();
  const loaded = await runtime.loadImage(imageUri);
  const width = Math.max(1, Math.round(loaded.naturalWidth));
  const height = Math.max(1, Math.round(loaded.naturalHeight));
  const canvas = runtime.createCanvas(width, height);
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Could not initialize 2D canvas context');

  ctx.drawImage(loaded.source, 0, 0, width, height);
  renderAnnotationsToCanvas(ctx, width, height, sanitizeAnnotations(annotations));

  let targetCanvas = canvas;
  let outWidth = width;
  let outHeight = height;
  if (isCroppedRect(crop)) {
    const pxCrop = resolvePixelCropRect(crop!, width, height);
    const croppedCanvas = runtime.createCanvas(pxCrop.width, pxCrop.height);
    croppedCanvas.width = pxCrop.width;
    croppedCanvas.height = pxCrop.height;
    const cropCtx = croppedCanvas.getContext('2d');
    if (!cropCtx) throw new Error('Could not initialize crop 2D canvas context');
    cropCtx.drawImage(
      canvas,
      pxCrop.originX,
      pxCrop.originY,
      pxCrop.width,
      pxCrop.height,
      0,
      0,
      pxCrop.width,
      pxCrop.height,
    );
    targetCanvas = croppedCanvas;
    outWidth = pxCrop.width;
    outHeight = pxCrop.height;
  }

  let blob: Blob | null = null;
  if (typeof targetCanvas.toBlob === 'function') {
    blob = await new Promise<Blob | null>(resolve => {
      try {
        targetCanvas.toBlob!(b => resolve(b), 'image/png');
      } catch {
        resolve(null);
      }
    });
  }
  if (!blob && typeof targetCanvas.toDataURL === 'function') {
    blob = dataUrlToBlob(targetCanvas.toDataURL('image/png'));
  }
  if (!blob) throw new Error('Canvas export produced empty PNG');

  return {
    blob,
    fileName: buildAnnotatedFilename(originalName, 'image/png'),
    width: outWidth,
    height: outHeight,
  };
}
