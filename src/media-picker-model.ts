// #6144 — Pure gallery media (image + video) normalization, duration formatting,
// and pre-upload size guard model. Zero react-native / expo imports so unit tests
// run directly under bun/node.

import type { PickedImage } from './attach';
import { formatMb, MAX_UPLOAD_BYTES } from './image-draft';

export interface RawPickerAsset {
  uri: string;
  type?: 'image' | 'video' | 'livePhoto' | 'pairedVideo' | string | null;
  fileName?: string | null;
  mimeType?: string | null;
  fileSize?: number | null;
  width?: number | null;
  height?: number | null;
  /** Video duration in milliseconds when reported by expo-image-picker. */
  duration?: number | null;
  /** Web File / Blob payload. */
  file?: Blob;
}

const VIDEO_EXT_TO_MIME: Record<string, string> = {
  '.mp4': 'video/mp4',
  '.mov': 'video/quicktime',
  '.qt': 'video/quicktime',
  '.m4v': 'video/mp4',
  '.webm': 'video/webm',
  '.mkv': 'video/x-matroska',
  '.avi': 'video/x-msvideo',
  '.3gp': 'video/3gpp',
  '.3gpp': 'video/3gpp',
  '.mpeg': 'video/mpeg',
  '.mpg': 'video/mpeg',
  '.ogv': 'video/ogg',
};

const VIDEO_MIME_TO_EXT: Record<string, string> = {
  'video/mp4': '.mp4',
  'video/quicktime': '.mov',
  'video/x-m4v': '.m4v',
  'video/webm': '.webm',
  'video/x-matroska': '.mkv',
  'video/x-msvideo': '.avi',
  'video/avi': '.avi',
  'video/3gpp': '.3gp',
  'video/mpeg': '.mpeg',
  'video/ogg': '.ogv',
};

const IMAGE_EXT_TO_MIME: Record<string, string> = {
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.png': 'image/png',
  '.gif': 'image/gif',
  '.webp': 'image/webp',
  '.heic': 'image/heic',
  '.heif': 'image/heif',
  '.bmp': 'image/bmp',
  '.avif': 'image/avif',
};

const IMAGE_MIME_TO_EXT: Record<string, string> = {
  'image/jpeg': '.jpg',
  'image/jpg': '.jpg',
  'image/png': '.png',
  'image/gif': '.gif',
  'image/webp': '.webp',
  'image/heic': '.heic',
  'image/heif': '.heif',
  'image/bmp': '.bmp',
  'image/avif': '.avif',
};

export const VIDEO_EXT_RE = /\.(mp4|mov|qt|m4v|webm|mkv|avi|3gp|3gpp|mpeg|mpg|ogv)$/i;

function normalizeMime(raw?: string | null): string {
  if (typeof raw !== 'string') return '';
  return raw.split(';')[0].trim().toLowerCase();
}

function isConcreteMime(mime: string, prefix: 'video/' | 'image/'): boolean {
  return mime.startsWith(prefix) && mime.length > prefix.length && !mime.endsWith('/*');
}

function cleanBasename(raw?: string | null): string {
  if (typeof raw !== 'string') return '';
  const stripped = raw.replace(/\0/g, '').trim();
  if (!stripped) return '';
  const last = stripped.split(/[\\/]/).filter(Boolean).pop() ?? '';
  return last.trim();
}

/** Extract a recognized lower-case extension (with leading dot) from a filename or URI path. */
export function extractMediaExt(nameOrUri?: string | null): string {
  if (typeof nameOrUri !== 'string') return '';
  const withoutQuery = nameOrUri.trim().split(/[?#]/)[0] ?? '';
  if (!withoutQuery) return '';
  let segment = withoutQuery.split(/[\\/]/).filter(Boolean).pop() ?? '';
  try {
    segment = decodeURIComponent(segment);
  } catch {
    // Keep raw segment if percent-encoding is malformed.
  }
  const match = segment.match(/(\.[A-Za-z0-9]{2,5})$/);
  return match ? match[1].toLowerCase() : '';
}

export function videoMimeFromExt(ext?: string | null): string | undefined {
  if (!ext) return undefined;
  const key = ext.startsWith('.') ? ext.toLowerCase() : `.${ext.toLowerCase()}`;
  return VIDEO_EXT_TO_MIME[key];
}

export function videoExtFromMime(mime?: string | null): string | undefined {
  const clean = normalizeMime(mime);
  return VIDEO_MIME_TO_EXT[clean];
}

/** True when an expo-image-picker asset (or normalized draft item) represents a video. */
export function isVideoMedia(input: {
  type?: string | null;
  mimeType?: string | null;
  fileName?: string | null;
  uri?: string | null;
}): boolean {
  if (input.type === 'video' || input.type === 'pairedVideo') return true;
  const mime = normalizeMime(input.mimeType);
  if (mime.startsWith('video/')) return true;
  const nameExt = extractMediaExt(input.fileName);
  if (nameExt && nameExt in VIDEO_EXT_TO_MIME) return true;
  const uriExt = extractMediaExt(input.uri);
  if (uriExt && uriExt in VIDEO_EXT_TO_MIME) return true;
  return false;
}

/**
 * Normalize an `expo-image-picker` asset into our `PickedImage` draft model.
 * - Handles iOS PHAsset `.mov` (`video/quicktime`) and `.mp4` (`video/mp4`).
 * - Reliably fills missing/generic `fileName` or `mimeType` from `asset.type` and URI extension
 *   so videos NEVER fall back to `image-N.jpg` / `image/jpeg` / `application/octet-stream` or lose their extension.
 * - Preserves video duration (`durationMs`) and valid `fileSize` / `width` / `height`.
 */
export function normalizePickedGalleryAsset(asset: RawPickerAsset, index: number): PickedImage {
  const rawName = cleanBasename(asset.fileName);
  const rawMime = normalizeMime(asset.mimeType);
  const nameExt = extractMediaExt(rawName);
  const uriExt = extractMediaExt(asset.uri);
  const fileSize =
    typeof asset.fileSize === 'number' && Number.isFinite(asset.fileSize) && asset.fileSize > 0
      ? asset.fileSize
      : asset.file && typeof asset.file.size === 'number' && asset.file.size > 0
        ? asset.file.size
        : undefined;
  const width = typeof asset.width === 'number' && Number.isFinite(asset.width) && asset.width > 0 ? asset.width : undefined;
  const height = typeof asset.height === 'number' && Number.isFinite(asset.height) && asset.height > 0 ? asset.height : undefined;

  if (isVideoMedia(asset)) {
    const knownNameExt = nameExt in VIDEO_EXT_TO_MIME ? nameExt : '';
    const knownUriExt = uriExt in VIDEO_EXT_TO_MIME ? uriExt : '';
    const mimeExt = isConcreteMime(rawMime, 'video/') ? (videoExtFromMime(rawMime) ?? '') : '';
    const resolvedExt = knownNameExt || knownUriExt || mimeExt || '.mp4';

    const resolvedMime = isConcreteMime(rawMime, 'video/')
      ? rawMime
      : (videoMimeFromExt(resolvedExt) ?? 'video/mp4');

    let fileName: string;
    if (rawName) {
      // Keep original filename when it already ends with a video extension (e.g. IMG_1234.MOV);
      // otherwise append the inferred extension so uploads never end up extensionless.
      fileName = knownNameExt ? rawName : `${rawName.replace(/\.+$/, '')}${resolvedExt}`;
    } else {
      fileName = `video-${index + 1}${resolvedExt}`;
    }

    const durationMs =
      typeof asset.duration === 'number' && Number.isFinite(asset.duration) && asset.duration > 0
        ? Math.round(asset.duration)
        : undefined;

    return {
      uri: asset.uri,
      fileName,
      mimeType: resolvedMime,
      ...(fileSize !== undefined ? { fileSize } : {}),
      ...(width !== undefined ? { width } : {}),
      ...(height !== undefined ? { height } : {}),
      ...(durationMs !== undefined ? { durationMs } : {}),
      ...(asset.file ? { webFile: asset.file } : {}),
    };
  }

  // Image (default) path
  const knownNameExt = nameExt in IMAGE_EXT_TO_MIME ? nameExt : '';
  const knownUriExt = uriExt in IMAGE_EXT_TO_MIME ? uriExt : '';
  const mimeExt = isConcreteMime(rawMime, 'image/') ? (IMAGE_MIME_TO_EXT[rawMime] ?? '') : '';
  const resolvedExt = knownNameExt || knownUriExt || mimeExt || '.jpg';
  const resolvedMime = isConcreteMime(rawMime, 'image/')
    ? rawMime
    : (IMAGE_EXT_TO_MIME[resolvedExt] ?? 'image/jpeg');

  let fileName: string;
  if (rawName) {
    fileName = nameExt ? rawName : `${rawName.replace(/\.+$/, '')}${resolvedExt}`;
  } else {
    fileName = `image-${index + 1}${resolvedExt}`;
  }

  return {
    uri: asset.uri,
    fileName,
    mimeType: resolvedMime,
    ...(fileSize !== undefined ? { fileSize } : {}),
    ...(width !== undefined ? { width } : {}),
    ...(height !== undefined ? { height } : {}),
    ...(asset.file ? { webFile: asset.file } : {}),
  };
}

/** Format milliseconds into concise M:SS (or H:MM:SS for >= 1h) for composer video preview chips. */
export function formatVideoDuration(durationMs?: number | null): string | null {
  if (typeof durationMs !== 'number' || !Number.isFinite(durationMs) || durationMs <= 0) return null;
  const totalSec = Math.max(1, Math.round(durationMs / 1000));
  const hours = Math.floor(totalSec / 3600);
  const mins = Math.floor((totalSec % 3600) / 60);
  const secs = totalSec % 60;
  const ss = String(secs).padStart(2, '0');
  if (hours > 0) {
    return `${hours}:${String(mins).padStart(2, '0')}:${ss}`;
  }
  return `${mins}:${ss}`;
}

/** Effective single-file Hub upload cap: respects Hub external storage when enabled, otherwise 12 MiB. */
export function effectiveHubUploadMaxBytes(
  hubStorage?: { enabled: boolean; maxFileBytes: number } | null,
): number {
  if (hubStorage?.enabled && typeof hubStorage.maxFileBytes === 'number' && Number.isFinite(hubStorage.maxFileBytes)) {
    return Math.max(MAX_UPLOAD_BYTES, hubStorage.maxFileBytes);
  }
  return MAX_UPLOAD_BYTES;
}

export interface OversizePickInfo {
  fileName: string;
  sizeMb: string;
  limitMb: number;
  isVideo: boolean;
}

/**
 * Inspect newly picked attachments before any upload starts.
 * Skips images that will be compressed before upload (`willCompress(item) === true`).
 * Returns structured metadata for friendly bilingual alerts / notices.
 */
export function checkPickedOversize(
  items: readonly PickedImage[],
  maxBytes: number,
  willCompress: (img: PickedImage) => boolean,
): { oversized: PickedImage[]; first: OversizePickInfo | null } {
  const limit = Number.isFinite(maxBytes) && maxBytes > 0 ? maxBytes : MAX_UPLOAD_BYTES;
  const oversized = items.filter(item => {
    if (willCompress(item)) return false;
    const size = item.fileSize ?? item.webFile?.size;
    return typeof size === 'number' && Number.isFinite(size) && size > limit;
  });
  if (!oversized.length) return { oversized: [], first: null };
  const head = oversized[0]!;
  const size = head.fileSize ?? head.webFile?.size ?? 0;
  return {
    oversized,
    first: {
      fileName: head.fileName,
      sizeMb: formatMb(size),
      limitMb: Math.max(1, Math.round(limit / (1024 * 1024))),
      isVideo: isVideoMedia({ mimeType: head.mimeType, fileName: head.fileName, uri: head.uri }),
    },
  };
}
