import { Platform } from 'react-native';
import { openCameraStream as openDesktopCameraStream, stopStream } from './mic-device';

export const VISION_MAX_WIDTH = 1440;
export const VISION_CAMERA_IDEAL_WIDTH = 1280;
export const VISION_CAMERA_IDEAL_HEIGHT = 720;
export const VISION_TARGET_MAX_BYTES = 90 * 1024;
export const VISION_HARD_MAX_BYTES = 120 * 1024;
export const VISION_DHASH_DEFAULT_THRESHOLD = 8;
export const VISION_PREVIEW_INTERVAL_MS = 2500;

export type VisionSourceKind = 'screen' | 'window' | 'camera';
export type VisionPermissionState = 'granted' | 'denied' | 'prompt' | 'unknown';
export type VisionMime = 'image/webp' | 'image/jpeg' | 'image/png';
export type VisionUserTrigger = 'user_tap';

export type VisionSource = {
  id: string;
  kind: 'screen' | 'window';
  title: string;
  app_name?: string | null;
  width?: number | null;
  height?: number | null;
  is_primary?: boolean;
};

export type VisionSourceList = {
  supported: boolean;
  permission: VisionPermissionState;
  sources: VisionSource[];
};

export type VisionFrame = {
  mime: VisionMime;
  data_base64: string;
  source: VisionSourceKind;
  width: number;
  height: number;
  bytes: number;
  dhash: string;
  capturedAt: number;
};

/** Wire payload aligned with Hub `/api/voice/realtime` `vision_frame` (#4460). */
export type HubVisionFrame = {
  mime: VisionMime;
  data_base64: string;
  source: VisionSourceKind;
  width: number;
  height: number;
};

export type VisionErrorCode =
  | 'screen_permission_denied'
  | 'camera_permission_denied'
  | 'camera_unavailable'
  | 'capture_failed'
  | 'unsupported';

export type VisionState = {
  activeKind: VisionSourceKind | null;
  sourceId: string | null;
  sourceTitle: string;
  pipCollapsed: boolean;
  pickerOpen: boolean;
  loadingSources: boolean;
  capturing: boolean;
  sources: VisionSource[];
  permission: VisionPermissionState;
  previewDataUrl: string | null;
  lastFrame: VisionFrame | null;
  cameraStream: MediaStream | null;
  error: VisionErrorCode | null;
};

export const INITIAL_VISION_STATE: VisionState = {
  activeKind: null,
  sourceId: null,
  sourceTitle: '',
  pipCollapsed: false,
  pickerOpen: false,
  loadingSources: false,
  capturing: false,
  sources: [],
  permission: 'unknown',
  previewDataUrl: null,
  lastFrame: null,
  cameraStream: null,
  error: null,
};

const VALID_MIMES = new Set<string>(['image/webp', 'image/jpeg', 'image/png']);
const VALID_SOURCES = new Set<string>(['screen', 'window', 'camera']);

export function isDesktopVisionAvailable(desktop: boolean): boolean {
  return desktop && Platform.OS === 'web';
}

export function isTauriDesktopRuntime(): boolean {
  return typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window;
}

export function estimateBase64Bytes(b64: string): number {
  const clean = b64.trim();
  if (!clean) return 0;
  let padding = 0;
  if (clean.endsWith('==')) padding = 2;
  else if (clean.endsWith('=')) padding = 1;
  return Math.max(0, Math.floor((clean.length * 3) / 4) - padding);
}

export function validateVisionFrame(frame: VisionFrame): boolean {
  if (!VALID_MIMES.has(frame.mime) || !VALID_SOURCES.has(frame.source)) return false;
  if (!frame.data_base64 || frame.width < 0 || frame.height < 0 || frame.width > VISION_MAX_WIDTH) return false;
  const est = estimateBase64Bytes(frame.data_base64);
  if (est <= 0 || est > VISION_HARD_MAX_BYTES) return false;
  if (frame.bytes <= 0 || frame.bytes > VISION_HARD_MAX_BYTES) return false;
  return true;
}

export function toHubVisionFrame(frame: VisionFrame): HubVisionFrame {
  return {
    mime: frame.mime,
    data_base64: frame.data_base64,
    source: frame.source,
    width: frame.width,
    height: frame.height,
  };
}

export function formatVisionBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 KB';
  return `${Math.max(1, Math.round(bytes / 1024))} KB`;
}

/**
 * Compute a 64-bit perceptual difference hash (dHash, 16 lowercase hex chars)
 * from a 9x8 (72-pixel) grayscale luminance grid.
 */
export function computeDHashFromLuma(luma9x8: ArrayLike<number>): string {
  if (luma9x8.length < 72) return '0000000000000000';
  let hi = 0;
  let lo = 0;
  let bitIndex = 0;
  for (let y = 0; y < 8; y++) {
    const row = y * 9;
    for (let x = 0; x < 8; x++) {
      const bit = luma9x8[row + x] > luma9x8[row + x + 1] ? 1 : 0;
      if (bitIndex < 32) {
        hi = ((hi << 1) | bit) >>> 0;
      } else {
        lo = ((lo << 1) | bit) >>> 0;
      }
      bitIndex++;
    }
  }
  return hi.toString(16).padStart(8, '0') + lo.toString(16).padStart(8, '0');
}

/**
 * Downsample an RGBA pixel buffer into a 9x8 luma grid and compute its 64-bit dHash.
 */
export function computeDHashFromRgba(rgba: ArrayLike<number>, width: number, height: number): string {
  if (width <= 0 || height <= 0 || rgba.length < width * height * 4) return '0000000000000000';
  const luma = new Uint8Array(72);
  for (let gy = 0; gy < 8; gy++) {
    const sy = Math.min(height - 1, Math.floor(((gy + 0.5) * height) / 8));
    for (let gx = 0; gx < 9; gx++) {
      const sx = Math.min(width - 1, Math.floor(((gx + 0.5) * width) / 9));
      const idx = (sy * width + sx) * 4;
      const r = rgba[idx] ?? 0;
      const g = rgba[idx + 1] ?? 0;
      const b = rgba[idx + 2] ?? 0;
      luma[gy * 9 + gx] = Math.round(0.299 * r + 0.587 * g + 0.114 * b);
    }
  }
  return computeDHashFromLuma(luma);
}

export function dHashHammingDistance(a: string, b: string): number {
  if (a.length !== 16 || b.length !== 16) return 64;
  let dist = 0;
  for (let i = 0; i < 16; i += 4) {
    let x = (parseInt(a.slice(i, i + 4), 16) ^ parseInt(b.slice(i, i + 4), 16)) >>> 0;
    if (Number.isNaN(x)) return 64;
    while (x) {
      dist += x & 1;
      x >>>= 1;
    }
  }
  return dist;
}

export function hasSignificantVisualChange(
  prevHash: string | null | undefined,
  nextHash: string,
  threshold = VISION_DHASH_DEFAULT_THRESHOLD,
): boolean {
  if (!prevHash || prevHash.length !== 16) return true;
  return dHashHammingDistance(prevHash, nextHash) >= threshold;
}

function parseDataUrl(dataUrl: string): { mime: VisionMime; data_base64: string; bytes: number } | null {
  const m = /^data:(image\/(?:webp|jpeg|png));base64,([A-Za-z0-9+/=]+)$/.exec(dataUrl);
  if (!m) return null;
  const mime = m[1] as VisionMime;
  const data_base64 = m[2];
  return { mime, data_base64, bytes: estimateBase64Bytes(data_base64) };
}

export type VideoFrameSource = {
  videoWidth: number;
  videoHeight: number;
};

export type Canvas2DLike = {
  width: number;
  height: number;
  getContext(id: '2d'): {
    drawImage(src: unknown, dx: number, dy: number, dw: number, dh: number): void;
    getImageData(sx: number, sy: number, sw: number, sh: number): { data: ArrayLike<number> };
  } | null;
  toDataURL(type?: string, quality?: number): string;
};

/**
 * Extract a <= 120 KB WebP/JPEG keyframe + 64-bit dHash from a live camera video element.
 */
export function captureCameraFrameFromVideo(
  video: VideoFrameSource,
  opts?: {
    maxWidth?: number;
    maxBytes?: number;
    createCanvas?: () => Canvas2DLike | null;
  },
): VisionFrame | null {
  const vw = video.videoWidth;
  const vh = video.videoHeight;
  if (!vw || !vh) return null;
  const maxWidth = Math.min(VISION_MAX_WIDTH, Math.max(320, opts?.maxWidth ?? VISION_CAMERA_IDEAL_WIDTH));
  const maxBytes = Math.min(VISION_HARD_MAX_BYTES, Math.max(16 * 1024, opts?.maxBytes ?? VISION_TARGET_MAX_BYTES));
  const makeCanvas =
    opts?.createCanvas ??
    (() => (typeof document !== 'undefined' ? (document.createElement('canvas') as unknown as Canvas2DLike) : null));
  const canvas = makeCanvas();
  if (!canvas) return null;

  // 1) Compute 9x8 dHash first from the live frame.
  canvas.width = 9;
  canvas.height = 8;
  const hashCtx = canvas.getContext('2d');
  if (!hashCtx) return null;
  hashCtx.drawImage(video, 0, 0, 9, 8);
  const luma = new Uint8Array(72);
  const hashRgba = hashCtx.getImageData(0, 0, 9, 8).data;
  for (let i = 0; i < 72; i++) {
    const p = i * 4;
    luma[i] = Math.round(0.299 * (hashRgba[p] ?? 0) + 0.587 * (hashRgba[p + 1] ?? 0) + 0.114 * (hashRgba[p + 2] ?? 0));
  }
  const dhash = computeDHashFromLuma(luma);

  // 2) Encode keyframe with progressive quality/width stepping to stay <= maxBytes (hard cap 120 KB).
  const widthSteps = [Math.min(vw, maxWidth), Math.min(vw, 960), Math.min(vw, 720)];
  const mimeSteps: VisionMime[] = ['image/webp', 'image/jpeg'];
  const qualitySteps = [0.78, 0.62, 0.46, 0.34];

  for (const tw of widthSteps) {
    const th = Math.max(1, Math.round((vh * tw) / vw));
    canvas.width = tw;
    canvas.height = th;
    const ctx = canvas.getContext('2d');
    if (!ctx) return null;
    ctx.drawImage(video, 0, 0, tw, th);
    for (const mime of mimeSteps) {
      for (const q of qualitySteps) {
        const url = canvas.toDataURL(mime, q);
        const parsed = parseDataUrl(url);
        if (!parsed) continue;
        if (parsed.bytes > 0 && parsed.bytes <= maxBytes) {
          return {
            mime: parsed.mime,
            data_base64: parsed.data_base64,
            source: 'camera',
            width: tw,
            height: th,
            bytes: parsed.bytes,
            dhash,
            capturedAt: Date.now(),
          };
        }
      }
    }
  }
  return null;
}

/**
 * Compute a best-effort 64-bit dHash from an encoded image data URL in browser/WebView contexts.
 */
async function computeDHashFromDataUrl(dataUrl: string): Promise<string> {
  if (typeof Image === 'undefined' || typeof document === 'undefined') return '0000000000000000';
  return new Promise(resolve => {
    const img = new Image();
    img.onload = () => {
      try {
        const canvas = document.createElement('canvas');
        canvas.width = 9;
        canvas.height = 8;
        const ctx = canvas.getContext('2d');
        if (!ctx) { resolve('0000000000000000'); return; }
        ctx.drawImage(img, 0, 0, 9, 8);
        const rgba = ctx.getImageData(0, 0, 9, 8).data;
        resolve(computeDHashFromRgba(rgba, 9, 8));
      } catch {
        resolve('0000000000000000');
      }
    };
    img.onerror = () => resolve('0000000000000000');
    img.src = dataUrl;
  });
}

type RawRustFrame = {
  mime: string;
  data_base64: string;
  source: string;
  width: number;
  height: number;
  bytes: number;
  captured_at: number;
};

export async function listDesktopVisionSources(): Promise<VisionSourceList> {
  if (!isTauriDesktopRuntime()) {
    return { supported: false, permission: 'unknown', sources: [] };
  }
  const { invoke } = await import('@tauri-apps/api/core');
  return invoke<VisionSourceList>('vision_list_sources');
}

export async function captureDesktopVisionFrame(
  sourceId: string,
  maxWidth = VISION_MAX_WIDTH,
  maxBytes = VISION_TARGET_MAX_BYTES,
): Promise<VisionFrame> {
  if (!isTauriDesktopRuntime()) {
    throw new Error('unsupported');
  }
  const { invoke } = await import('@tauri-apps/api/core');
  const raw = await invoke<RawRustFrame>('vision_capture_frame', {
    sourceId,
    maxWidth: Math.min(VISION_MAX_WIDTH, maxWidth),
    maxBytes: Math.min(VISION_HARD_MAX_BYTES, maxBytes),
  });
  const mime = VALID_MIMES.has(raw.mime) ? (raw.mime as VisionMime) : 'image/jpeg';
  const source: VisionSourceKind = raw.source === 'window' ? 'window' : 'screen';
  const dataUrl = `data:${mime};base64,${raw.data_base64}`;
  const dhash = await computeDHashFromDataUrl(dataUrl);
  const frame: VisionFrame = {
    mime,
    data_base64: raw.data_base64,
    source,
    width: raw.width,
    height: raw.height,
    bytes: raw.bytes || estimateBase64Bytes(raw.data_base64),
    dhash,
    capturedAt: raw.captured_at || Date.now(),
  };
  if (!validateVisionFrame(frame)) {
    throw new Error('invalid_vision_frame');
  }
  return frame;
}

export async function openDesktopVisionPermissions(kind: 'screen' | 'camera'): Promise<void> {
  if (!isTauriDesktopRuntime()) return;
  const { invoke } = await import('@tauri-apps/api/core');
  await invoke('vision_open_permission_settings', { kind });
}

export type DesktopVisionAdapter = {
  listSources(): Promise<VisionSourceList>;
  captureScreen(sourceId: string, maxWidth: number, maxBytes: number): Promise<VisionFrame>;
  openCameraStream(): Promise<MediaStream>;
  captureCamera(video: VideoFrameSource): VisionFrame | null;
  openPermissions(kind: 'screen' | 'camera'): Promise<void>;
  previewIntervalMs?: number;
};

export function createDefaultVisionAdapter(): DesktopVisionAdapter {
  return {
    listSources: listDesktopVisionSources,
    captureScreen: captureDesktopVisionFrame,
    openCameraStream: () =>
      openDesktopCameraStream({
        idealWidth: VISION_CAMERA_IDEAL_WIDTH,
        idealHeight: VISION_CAMERA_IDEAL_HEIGHT,
      }),
    captureCamera: video => captureCameraFrameFromVideo(video),
    openPermissions: openDesktopVisionPermissions,
    previewIntervalMs: VISION_PREVIEW_INTERVAL_MS,
  };
}

function stopMediaStream(stream: MediaStream | null | undefined) {
  stopStream(stream);
}

function classifyScreenError(err: unknown): VisionErrorCode {
  const msg = String(err instanceof Error ? err.message : err ?? '').toLowerCase();
  if (msg.includes('permission_denied') || msg.includes('not authorized') || msg.includes('screen_recording')) {
    return 'screen_permission_denied';
  }
  if (msg.includes('unsupported')) return 'unsupported';
  return 'capture_failed';
}

function classifyCameraError(err: unknown): VisionErrorCode {
  const name = err && typeof err === 'object' && 'name' in err ? String((err as { name?: unknown }).name) : '';
  const msg = String(err instanceof Error ? err.message : err ?? '').toLowerCase();
  if (name === 'NotAllowedError' || name === 'PermissionDeniedError' || msg.includes('permission') || msg.includes('denied')) {
    return 'camera_permission_denied';
  }
  return 'camera_unavailable';
}

/**
 * Privacy-hardened desktop visual collaboration state machine (#6638).
 *
 * Hard guarantees:
 * 1. Always starts completely off (`activeKind === null`, no camera stream, no timers).
 * 2. Every capture/stream activation strictly requires an explicit `'user_tap'` trigger.
 * 3. Switching channels or calling `stopAll()`/`dispose()` synchronously releases every
 *    MediaStreamTrack and cancels every pending async request / timer.
 */
export class CallVisionController {
  private state: VisionState = { ...INITIAL_VISION_STATE };
  private listeners = new Set<(state: VisionState) => void>();
  private generation = 0;
  private disposed = false;
  private previewTimer: ReturnType<typeof setInterval> | null = null;
  private cameraVideoRef: VideoFrameSource | null = null;

  constructor(private adapter: DesktopVisionAdapter = createDefaultVisionAdapter()) {}

  get snapshot(): VisionState {
    return this.state;
  }

  subscribe(listener: (state: VisionState) => void): () => void {
    this.listeners.add(listener);
    return () => { this.listeners.delete(listener); };
  }

  private emit(patch: Partial<VisionState>) {
    this.state = { ...this.state, ...patch };
    for (const listener of this.listeners) {
      listener(this.state);
    }
  }

  private clearPreviewTimer() {
    if (this.previewTimer !== null) {
      clearInterval(this.previewTimer);
      this.previewTimer = null;
    }
  }

  private assertUserTrigger(trigger: unknown): boolean {
    return !this.disposed && trigger === 'user_tap';
  }

  attachCameraVideo(video: VideoFrameSource | null) {
    this.cameraVideoRef = video;
  }

  async openScreenPicker(trigger: VisionUserTrigger): Promise<boolean> {
    if (!this.assertUserTrigger(trigger)) return false;
    const gen = ++this.generation;
    this.emit({ pickerOpen: true, loadingSources: true, error: null });
    try {
      const list = await this.adapter.listSources();
      if (this.disposed || gen !== this.generation) return false;
      if (!list.supported) {
        this.emit({
          loadingSources: false,
          sources: [],
          permission: list.permission,
          error: 'unsupported',
        });
        return false;
      }
      this.emit({
        loadingSources: false,
        sources: list.sources,
        permission: list.permission,
        error: list.permission === 'denied' ? 'screen_permission_denied' : null,
      });
      return true;
    } catch (err) {
      if (this.disposed || gen !== this.generation) return false;
      this.emit({
        loadingSources: false,
        sources: [],
        error: classifyScreenError(err),
      });
      return false;
    }
  }

  closeScreenPicker() {
    if (this.state.pickerOpen) {
      this.emit({ pickerOpen: false, loadingSources: false });
    }
  }

  async selectScreenSource(source: VisionSource, trigger: VisionUserTrigger): Promise<boolean> {
    if (!this.assertUserTrigger(trigger)) return false;
    this.stopHardwareOnly();
    const gen = ++this.generation;
    this.emit({
      pickerOpen: false,
      capturing: true,
      error: null,
    });
    try {
      const frame = await this.adapter.captureScreen(source.id, VISION_MAX_WIDTH, VISION_TARGET_MAX_BYTES);
      if (this.disposed || gen !== this.generation) return false;
      const previewDataUrl = `data:${frame.mime};base64,${frame.data_base64}`;
      this.emit({
        activeKind: source.kind,
        sourceId: source.id,
        sourceTitle: source.title,
        capturing: false,
        pipCollapsed: false,
        previewDataUrl,
        lastFrame: frame,
        cameraStream: null,
        error: null,
      });
      this.startPreviewPolling(gen);
      return true;
    } catch (err) {
      if (this.disposed || gen !== this.generation) return false;
      this.emit({
        activeKind: null,
        sourceId: null,
        sourceTitle: '',
        capturing: false,
        previewDataUrl: null,
        lastFrame: null,
        error: classifyScreenError(err),
      });
      return false;
    }
  }

  async toggleCamera(trigger: VisionUserTrigger): Promise<boolean> {
    if (!this.assertUserTrigger(trigger)) return false;
    if (this.state.activeKind === 'camera') {
      this.stopAll();
      return false;
    }
    this.stopHardwareOnly();
    const gen = ++this.generation;
    this.emit({ pickerOpen: false, capturing: true, error: null });
    try {
      const stream = await this.adapter.openCameraStream();
      if (this.disposed || gen !== this.generation) {
        stopMediaStream(stream);
        return false;
      }
      // Listen for OS/hardware track end (e.g. user revokes permission or unplugs webcam).
      for (const track of stream.getTracks()) {
        track.addEventListener?.('ended', () => {
          if (this.state.cameraStream === stream) {
            this.stopAll();
          }
        }, { once: true });
      }
      this.emit({
        activeKind: 'camera',
        sourceId: 'camera:default',
        sourceTitle: '',
        capturing: false,
        pipCollapsed: false,
        cameraStream: stream,
        previewDataUrl: null,
        lastFrame: null,
        error: null,
      });
      return true;
    } catch (err) {
      if (this.disposed || gen !== this.generation) return false;
      this.emit({
        activeKind: null,
        sourceId: null,
        sourceTitle: '',
        capturing: false,
        cameraStream: null,
        error: classifyCameraError(err),
      });
      return false;
    }
  }

  setPipCollapsed(collapsed: boolean) {
    if (this.disposed || this.state.pipCollapsed === collapsed) return;
    this.emit({ pipCollapsed: collapsed });
    if (this.state.activeKind === 'screen' || this.state.activeKind === 'window') {
      if (collapsed) this.clearPreviewTimer();
      else this.startPreviewPolling(this.generation);
    }
  }

  async refreshPreview(): Promise<VisionFrame | null> {
    if (this.disposed || !this.state.activeKind) return null;
    return this.captureCurrentFrame();
  }

  /**
   * Capture one bounded (<= 120 KB) keyframe from the currently active desktop visual source.
   * Returns `null` immediately when visual sharing is off (never activates hardware implicitly).
   */
  async captureCurrentFrame(videoOverride?: VideoFrameSource | null): Promise<VisionFrame | null> {
    if (this.disposed || !this.state.activeKind) return null;
    const gen = this.generation;
    if (this.state.activeKind === 'camera') {
      const video = videoOverride ?? this.cameraVideoRef;
      if (!video) return this.state.lastFrame;
      const frame = this.adapter.captureCamera(video);
      if (!frame || this.disposed || gen !== this.generation) return null;
      this.emit({ lastFrame: frame });
      return frame;
    }
    const sourceId = this.state.sourceId;
    if (!sourceId) return null;
    try {
      const frame = await this.adapter.captureScreen(sourceId, VISION_MAX_WIDTH, VISION_TARGET_MAX_BYTES);
      if (this.disposed || gen !== this.generation) return null;
      this.emit({
        lastFrame: frame,
        previewDataUrl: `data:${frame.mime};base64,${frame.data_base64}`,
        error: null,
      });
      return frame;
    } catch (err) {
      if (this.disposed || gen !== this.generation) return null;
      const code = classifyScreenError(err);
      if (code === 'screen_permission_denied') {
        this.stopHardwareOnly();
        this.emit({
          activeKind: null,
          sourceId: null,
          sourceTitle: '',
          previewDataUrl: null,
          lastFrame: null,
          error: code,
        });
      }
      return null;
    }
  }

  async openPermissionSettings(kind: 'screen' | 'camera'): Promise<void> {
    if (this.disposed) return;
    await this.adapter.openPermissions(kind).catch(() => {});
  }

  clearError() {
    if (this.state.error) this.emit({ error: null });
  }

  private startPreviewPolling(gen: number) {
    this.clearPreviewTimer();
    const interval = this.adapter.previewIntervalMs ?? VISION_PREVIEW_INTERVAL_MS;
    if (interval <= 0) return;
    this.previewTimer = setInterval(() => {
      if (this.disposed || gen !== this.generation || this.state.pipCollapsed) {
        this.clearPreviewTimer();
        return;
      }
      void this.captureCurrentFrame();
    }, interval);
  }

  private stopHardwareOnly() {
    this.clearPreviewTimer();
    stopMediaStream(this.state.cameraStream);
    this.cameraVideoRef = null;
  }

  /** Synchronously release all camera tracks, timers, and pending async activations. */
  stopAll() {
    this.generation++;
    this.stopHardwareOnly();
    const hadAnything =
      this.state.activeKind !== null ||
      this.state.cameraStream !== null ||
      this.state.previewDataUrl !== null ||
      this.state.pickerOpen ||
      this.state.capturing ||
      this.state.error !== null;
    if (hadAnything) {
      this.emit({
        ...INITIAL_VISION_STATE,
        sources: this.state.sources,
        permission: this.state.permission,
      });
    }
  }

  dispose() {
    this.disposed = true;
    this.stopAll();
    this.listeners.clear();
  }
}
