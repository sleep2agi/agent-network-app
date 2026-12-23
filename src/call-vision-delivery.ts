// #6640 (parent #6637) — Pure TypeScript speech-end visual keyframe delivery planner.
// Zero `react-native` imports so `CallSession` and all unit tests remain platform-agnostic.
//
// Paths:
// - Path A: Same-machine zero-cloud Local IPC `vision_turn` (0 bytes to cloud/S3)
// - Path B1: Hub `/api/voice/realtime` `vision_frame` (gated on `voice_vision_v1`, bounded upload / <=120KB inline)
// - Legacy Hub (`0.9.15` without `voice_vision_v1`): never sends unknown `vision_frame` to `/api/voice/realtime`;
//   non-realtime `/api/voice/tasks` still attaches uploaded snapshots cleanly via `attachments`.

import type { TaskAttachment } from './api';
import type { VisionFrame } from './call-vision';
import type { VoiceRealtimeVisionFrame } from './voice-realtime-client';

export const VISION_CAPTURE_TIMEOUT_MS = 900;
export const VISION_REALTIME_UPLOAD_TIMEOUT_MS = 1200;
export const VISION_LEGACY_UPLOAD_TIMEOUT_MS = 3000;
export const VISION_LOCAL_IPC_TIMEOUT_MS = 1500;

export type LocalVisionReplyCallback = (replyText: string | null, failed: boolean) => void;

export type CallVisionBridge = {
  isActive(): boolean;
  captureFrame(): Promise<VisionFrame | null>;
  uploadFrame?(frame: VisionFrame): Promise<TaskAttachment | null>;
  canLocalVision?(): boolean;
  sendLocalVisionTurn?(text: string, frame: VisionFrame): Promise<{ accepted: boolean; taskId?: string | null }>;
  onLocalVisionReply?(taskId: string, onDone: LocalVisionReplyCallback): () => void;
};

export type TurnVisionDelivery =
  | { kind: 'none' }
  | { kind: 'local_ipc'; taskId: string | null; frame: VisionFrame }
  | { kind: 'hub_realtime'; visionFrame: VoiceRealtimeVisionFrame; attachment?: TaskAttachment; frame: VisionFrame }
  | { kind: 'hub_realtime_no_vision'; notice: 'hub_unsupported'; frame: VisionFrame }
  | { kind: 'legacy_task'; attachments?: TaskAttachment[]; frame: VisionFrame };

export function withBoundedTimeout<T>(promise: Promise<T>, ms: number, fallback: T): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  return Promise.race([
    promise.catch(() => fallback),
    new Promise<T>(resolve => {
      timer = setTimeout(() => resolve(fallback), ms);
    }),
  ]).finally(() => {
    if (timer !== undefined) clearTimeout(timer);
  });
}

function extensionForMime(mime: VisionFrame['mime']): string {
  if (mime === 'image/webp') return 'webp';
  if (mime === 'image/png') return 'png';
  return 'jpg';
}

export function buildVisionFileName(frame: VisionFrame): string {
  const stamp = new Date(frame.capturedAt || Date.now())
    .toISOString()
    .replace(/[-:T.Z]/g, '')
    .slice(0, 14);
  return `call-${frame.source}-${stamp}.${extensionForMime(frame.mime)}`;
}

function toInlineHubVisionFrame(frame: VisionFrame): VoiceRealtimeVisionFrame {
  return {
    mime: frame.mime,
    data_base64: frame.data_base64,
    source: frame.source,
    width: frame.width,
    height: frame.height,
  };
}

/**
 * Pure, testable speech-end delivery planner for active visual collaboration.
 * When visual sharing is off, returns `{ kind: 'none' }` synchronously with zero overhead.
 */
export async function prepareTurnVisionDelivery(opts: {
  text: string;
  canRealtime: boolean;
  canHubVision: boolean;
  bridge?: CallVisionBridge | null;
  captureTimeoutMs?: number;
  realtimeUploadTimeoutMs?: number;
  legacyUploadTimeoutMs?: number;
  localIpcTimeoutMs?: number;
}): Promise<TurnVisionDelivery> {
  const { bridge, text, canRealtime, canHubVision } = opts;
  if (!bridge || !bridge.isActive()) return { kind: 'none' };

  const frame = await withBoundedTimeout(
    bridge.captureFrame(),
    opts.captureTimeoutMs ?? VISION_CAPTURE_TIMEOUT_MS,
    null,
  );
  if (!frame || !bridge.isActive()) return { kind: 'none' };

  // Path A: Same-machine zero-cloud Local IPC vision_turn (#5995 + #6012 + #4460).
  if (bridge.canLocalVision?.() === true && bridge.sendLocalVisionTurn) {
    const localRes = await withBoundedTimeout(
      bridge.sendLocalVisionTurn(text, frame),
      opts.localIpcTimeoutMs ?? VISION_LOCAL_IPC_TIMEOUT_MS,
      { accepted: false, taskId: null },
    );
    if (localRes.accepted) {
      return { kind: 'local_ipc', taskId: localRes.taskId ?? null, frame };
    }
    // Smooth fallback when node is busy or older agent-node@2.5.7 lacks localVision.
  }

  // Path B1: Hub /api/voice/realtime
  if (canRealtime) {
    if (!canHubVision) {
      // Legacy Hub (e.g. 0.9.15) without voice_vision_v1: never attach unknown vision_frame to /api/voice/realtime.
      return { kind: 'hub_realtime_no_vision', notice: 'hub_unsupported', frame };
    }
    if (bridge.uploadFrame) {
      const uploaded = await withBoundedTimeout(
        bridge.uploadFrame(frame),
        opts.realtimeUploadTimeoutMs ?? VISION_REALTIME_UPLOAD_TIMEOUT_MS,
        null,
      );
      // Closing or switching lenses during upload must not fall back to sending
      // that camera's inline bytes after the preview has gone away.
      if (!bridge.isActive()) return { kind: 'none' };
      if (uploaded?.file_id) {
        return {
          kind: 'hub_realtime',
          visionFrame: {
            mime: frame.mime,
            file_id: uploaded.file_id,
            source: frame.source,
            width: frame.width,
            height: frame.height,
          },
          attachment: uploaded,
          frame,
        };
      }
    }
    // Inline <= 120 KB keyframe fallback so upload latency never stalls ~1s first audio.
    return {
      kind: 'hub_realtime',
      visionFrame: toInlineHubVisionFrame(frame),
      frame,
    };
  }

  // Path B2: Non-realtime /api/voice/tasks (works on Hub 0.9.15+ natively via structured attachments).
  if (bridge.uploadFrame) {
    const uploaded = await withBoundedTimeout(
      bridge.uploadFrame(frame),
      opts.legacyUploadTimeoutMs ?? VISION_LEGACY_UPLOAD_TIMEOUT_MS,
      null,
    );
    if (!bridge.isActive()) return { kind: 'none' };
    if (uploaded?.file_id) {
      return { kind: 'legacy_task', attachments: [uploaded], frame };
    }
  }
  return { kind: 'legacy_task', frame };
}
