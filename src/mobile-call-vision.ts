// One bridge per visible lens, bound to the call that opened it. No video stream
// or camera frame is retained by the call when the user goes back to audio.
import type { TaskAttachment } from './api';
import { estimateBase64Bytes, VISION_HARD_MAX_BYTES, VISION_TARGET_MAX_BYTES, type VisionFrame } from './call-vision';
import type { CallVisionBridge } from './call-vision-delivery';
import { VISION_CAPTURE_TIMEOUT_MS } from './call-vision-delivery';

type Picture = { uri: string; width: number; height: number };
type Encoded = Picture & { base64?: string };
export type MobileFrameIO = {
  visible(): boolean;
  capture(): Promise<Picture>;
  encode(uri: string, width: number, height: number, quality: number): Promise<Encoded>;
  remove(uri: string): Promise<void>;
  upload(frame: VisionFrame, current: () => boolean): Promise<TaskAttachment | null>;
  onMiss(): void;
};

export function createMobileCallVision(io: MobileFrameIO): CallVisionBridge & { close(): void } {
  let closed = false;
  let busy = false;
  const frames = new WeakSet<VisionFrame>();
  const active = () => !closed && io.visible();
  const remove = (uri: string) => io.remove(uri).catch(() => {});
  return {
    isActive: active,
    close() { closed = true; },
    async captureFrame() {
      if (!active()) return null;
      if (busy) { io.onMiss(); return null; }
      busy = true;
      const started = Date.now();
      let original: Picture | undefined;
      let captured = false;
      try {
        original = await io.capture();
        if (!(original.width > 0 && original.height > 0)) return null;
        // Preserve portrait shots. Re-encoding also drops camera metadata.
        for (const [side, quality] of [[960, 0.7], [640, 0.52]]) {
          if (!active() || Date.now() - started >= VISION_CAPTURE_TIMEOUT_MS) return null;
          const scale = Math.min(1, side / Math.max(original.width, original.height));
          const image = await io.encode(original.uri, Math.max(1, Math.round(original.width * scale)),
            Math.max(1, Math.round(original.height * scale)), quality);
          try {
            if (!active() || !image.base64 || !(image.width > 0 && image.height > 0)) return null;
            const b64 = image.base64;
            const bytes = estimateBase64Bytes(b64);
            if (bytes <= 0 || bytes > VISION_HARD_MAX_BYTES || (bytes > VISION_TARGET_MAX_BYTES && side === 960)) continue;
            const frame: VisionFrame = { source: 'camera', mime: 'image/jpeg', data_base64: b64,
              width: image.width, height: image.height, bytes, capturedAt: started, dhash: '' };
            frames.add(frame);
            captured = true;
            return frame;
          } finally {
            await remove(image.uri);
          }
        }
        return null;
      } catch {
        // Speech still goes through if the OS interrupts the camera.
        return null;
      } finally {
        if (original) await remove(original.uri);
        busy = false;
        if (active() && (!captured || Date.now() - started >= VISION_CAPTURE_TIMEOUT_MS)) io.onMiss();
      }
    },
    async uploadFrame(frame) {
      if (!active() || !frames.has(frame)) return null;
      const result = await io.upload(frame, active).catch(() => null);
      return active() ? result : null;
    },
  };
}
