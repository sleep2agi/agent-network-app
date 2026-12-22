// #6640 (parent #6637) — Desktop live-call visual delivery bridge:
// Connects `CallVisionController` (PR1) to:
//   1) Same-machine Local IPC `vision_turn` + `stageLocalNodeAttachment` (0 bytes to cloud/S3);
//   2) Binary file upload via `uploadImage` (`#6596` `pooled_fetch_bin` external S3 direct / Hub binary fallback).

import type { HubConfig } from './api';
import { uploadImage } from './attach';
import type { CallVisionController } from './call-vision';
import {
  buildVisionFileName,
  type CallVisionBridge,
  type LocalVisionReplyCallback,
} from './call-vision-delivery';
import {
  connectLocalIpc,
  sendLocalIpcVisionTurn,
  subscribeLocalIpcEvents,
  type LocalIpcEvent,
} from './local-ipc';
import { base64ToBytes, stageLocalNodeAttachment } from './local-node-attachments';

/**
 * Create a live desktop CallVisionBridge bound to a specific call target & CallVisionController.
 * Probes local IPC `localVision` capability once in the background; never throws on remote/Windows/old nodes.
 */
export function createDesktopCallVisionBridge(
  cfg: HubConfig,
  nodeId: string,
  controller: CallVisionController,
): CallVisionBridge & { dispose(): void } {
  const pinned = { ...cfg };
  let disposed = false;
  let localVisionCapable = false;
  let ipcScope: string | null = null;
  let ipcUnsub: (() => void) | null = null;
  const pendingReplies = new Map<string, LocalVisionReplyCallback>();

  // Probe local IPC capability asynchronously (fail-closed false for non-local, Windows, or agent-node@2.5.7).
  void connectLocalIpc(pinned, nodeId)
    .then(res => {
      if (disposed) return;
      if (res.ok) {
        ipcScope = res.scope || null;
        if (res.capabilities.localVision === true) {
          localVisionCapable = true;
        }
      }
    })
    .catch(() => {});

  const ensureEventSub = () => {
    if (ipcUnsub || disposed) return;
    const handleEvent = (event: LocalIpcEvent) => {
      if (disposed || event.kind !== 'task_completed') return;
      const tid = (event.taskId || (typeof event.data.task_id === 'string' ? event.data.task_id : '')).trim();
      if (!tid) return;
      const cb = pendingReplies.get(tid);
      if (!cb) return;
      pendingReplies.delete(tid);
      const failed = event.data.failed === true;
      const rawText = typeof event.data.text === 'string' ? event.data.text.trim() : '';
      cb(rawText || null, failed);
    };
    void subscribeLocalIpcEvents({
      nodeId,
      ...(ipcScope ? { scope: ipcScope } : {}),
      onEvent: handleEvent,
    })
      .then(unsub => {
        if (disposed) unsub();
        else ipcUnsub = unsub;
      })
      .catch(() => {});
  };

  return {
    isActive: () => !disposed && controller.snapshot.activeKind !== null,

    captureFrame: () => {
      if (disposed || !controller.snapshot.activeKind) return Promise.resolve(null);
      return controller.captureCurrentFrame();
    },

    uploadFrame: async frame => {
      if (disposed) return null;
      const bytes = base64ToBytes(frame.data_base64);
      if (!bytes.byteLength) return null;
      const fileName = buildVisionFileName(frame);
      const blob = new Blob([bytes.buffer as ArrayBuffer], { type: frame.mime });
      const webFile = typeof File !== 'undefined' ? new File([blob], fileName, { type: frame.mime }) : undefined;
      const uploaded = await uploadImage(
        pinned,
        {
          uri: `data:${frame.mime};base64,${frame.data_base64}`,
          fileName,
          mimeType: frame.mime,
          fileSize: bytes.byteLength,
          ...(webFile ? { webFile } : {}),
        },
        { networkId: pinned.networkId },
      );
      if (!uploaded?.file_id) return null;
      return {
        type: 'file',
        file_id: uploaded.file_id,
        name: fileName,
        mime: uploaded.mime || frame.mime,
        size: uploaded.size ?? bytes.byteLength,
      };
    },

    canLocalVision: () => !disposed && localVisionCapable,

    sendLocalVisionTurn: async (text, frame) => {
      if (disposed || !localVisionCapable) return { accepted: false, taskId: null };
      const bytes = base64ToBytes(frame.data_base64);
      if (!bytes.byteLength) return { accepted: false, taskId: null };
      const staged = await stageLocalNodeAttachment(pinned, nodeId, {
        fileName: buildVisionFileName(frame),
        mime: frame.mime,
        bytes,
      });
      if (!staged.matched || !staged.ok) {
        return { accepted: false, taskId: null };
      }
      const res = await sendLocalIpcVisionTurn(pinned, nodeId, {
        text,
        localRelPath: staged.localRelPath,
        mime: frame.mime,
        source: frame.source,
        width: frame.width,
        height: frame.height,
      });
      if (!res.ok || !res.accepted) {
        return { accepted: false, taskId: null };
      }
      return { accepted: true, taskId: res.taskId };
    },

    onLocalVisionReply: (taskId, onDone) => {
      if (disposed || !taskId.trim()) return () => {};
      const cleanId = taskId.trim();
      pendingReplies.set(cleanId, onDone);
      ensureEventSub();
      return () => {
        pendingReplies.delete(cleanId);
      };
    },

    dispose() {
      disposed = true;
      localVisionCapable = false;
      pendingReplies.clear();
      ipcUnsub?.();
      ipcUnsub = null;
    },
  };
}
