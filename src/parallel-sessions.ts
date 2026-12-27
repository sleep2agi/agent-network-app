import { Sha256 } from './sha256';
import type { HubTask, NodeConfigRead } from './api';
import { extensionForMime, normalizeMimeType, parseMetaAttachmentRefs } from './attachment-display';
import type { NodeTaskRow } from './node-tasks';

const legacyLimits = [2, 3, 4] as const;
const liveLimits = [...legacyLimits, 5, 6, 7, 8] as const;
export type SlotCount = typeof liveLimits[number];
export type ParallelDraft = { enabled: boolean; maxWriteWorkers: SlotCount };
type Phase = 'running' | 'verifying' | 'repairing';
type RunningSlot = { slot: number; phase: Phase; task_ref?: string };
export type SessionCapacity = {
  enabled: boolean; max_slots: 1 | SlotCount; slots: RunningSlot[]; waiting: number;
  live_resize_max?: 8; can_manage: boolean; supervised: boolean; blocked?: 'runtime' | 'workspace';
  image_workers?: true;
  attachment_workers?: true;
};

export function validLimit(n: unknown): n is SlotCount {
  return liveLimits.some(v => v === n);
}

export function sessionLimits(state?: SessionCapacity): readonly SlotCount[] {
  return state?.live_resize_max === 8 ? liveLimits : legacyLimits;
}

export function sessionBusy(state?: SessionCapacity) {
  return !!state && (state.slots.length > 0 || state.waiting > 0);
}

/** A decrease does not renumber a live worker or create idle rows in the gap. */
export function visibleSlots(state: SessionCapacity) {
  const ids = Array.from({ length: state.max_slots }, (_, i) => i + 1);
  const draining = state.slots.map(r => r.slot).filter(id => id > state.max_slots).sort((a, b) => a - b);
  return [...ids, ...draining];
}

export function readCapacity(value: unknown): SessionCapacity | undefined {
  if (!value || typeof value !== 'object') return;
  const v = value as Record<string, unknown>;
  const limit = v.max_slots;
  const live = v.live_resize_max === 8;
  if (v.version !== 1 || v.primary_slot !== 1 || typeof v.enabled !== 'boolean'
    || (limit !== 1 && !validLimit(limit)) || (!live && limit > 4) || v.enabled !== (limit > 1)
    || typeof v.waiting !== 'number' || !Number.isInteger(v.waiting) || v.waiting < 0 || v.waiting > 1000
    || !Array.isArray(v.slots) || v.slots.length > (live ? 8 : limit) || (!v.enabled && (v.waiting || v.slots.length))
    || (v.blocked !== undefined && (v.enabled || (v.blocked !== 'runtime' && v.blocked !== 'workspace')))) return;
  const slots: RunningSlot[] = [];
  for (const r of v.slots) {
    if (!r || !Number.isInteger(r.slot) || r.slot < 1 || r.slot > (live ? 8 : limit) || slots.some(s => s.slot === r.slot)
      || !['running', 'repairing', 'verifying'].includes(r.phase)) return;
    slots.push({ slot: r.slot, phase: r.phase, task_ref: typeof r.task_ref === 'string'
      && /^[0-9a-f]{16}$/.test(r.task_ref) ? r.task_ref : undefined });
  }
  return {
    enabled: v.enabled, max_slots: limit, slots, waiting: v.waiting,
    ...(live ? { live_resize_max: 8 as const } : {}),
    ...(live && v.enabled && v.image_workers === true ? { image_workers: true as const } : {}),
    ...(live && v.enabled && v.attachment_workers === true ? { attachment_workers: true as const } : {}),
    can_manage: v.can_manage === true, supervised: v.supervised === true, blocked: v.blocked,
  };
}

export function currentSetting(node: NodeConfigRead): ParallelDraft {
  const capacity = node.multi_session;
  const saved = (node.flags?.experimentalMultiSession as { maxWriteWorkers?: unknown } | undefined)?.maxWriteWorkers;
  return {
    enabled: !!capacity?.enabled,
    maxWriteWorkers: validLimit(capacity?.max_slots) ? capacity.max_slots : validLimit(saved) && sessionLimits(capacity).includes(saved) ? saved : 2,
  };
}

export function sessionBlock(node: NodeConfigRead) {
  const c = node.multi_session;
  if (!c) return 'upgrade';
  if (c.blocked) return c.blocked;
  if (!c.can_manage) return 'admin';
  if (!node.config_update_capable || !c.supervised) return 'supervisor';
  if (sessionBusy(c) && !c.live_resize_max) return 'busy';
  if (node.last_update && !node.last_update.terminal &&
    ['pending', 'restarting'].includes(node.last_update.status || '')) return 'pending';
  return null;
}

/** No guess about why a task is waiting when a worker is free. */
export function sessionOccupancy(state: SessionCapacity) {
  if (state.slots.length > state.max_slots) return 'parallel.draining';
  return state.slots.length === state.max_slots ? 'parallel.full' : 'parallel.on';
}

/** Never borrow slot state from a different node, even if the alias was reused. */
export function chatCapacity(node: NodeConfigRead | undefined, nodeId: string | null | undefined, alias: string) {
  if (!nodeId || node?.node_id !== nodeId || (node.alias && node.alias !== alias)) return;
  return node.multi_session;
}

/** The runtime accepts a first-token directive followed by a non-empty message. */
const primaryCommand = /^\s*\/(?:main|主会话)\s+(?=\S)/i;
export type ParallelTarget = 'auto' | 'primary' | 'attachment' | 'command';
type DraftFile = { mimeType: string; fileName?: string };
export type AttachmentChoice = 'images' | 'attachments';

// Match agent-node's readable-attachment-prompt. An extensionless upload
// still needs a successful UTF-8 check at the node before it can run.
function readableUpload({ mimeType, fileName = '' }: DraftFile) {
  const mime = normalizeMimeType(mimeType);
  const name = fileName.trim();
  const readable = /\.(?:bmp|csv|docx|gif|jpe?g|json|md|pdf|png|txt|webp)$/i;
  return readable.test(name) || readable.test(extensionForMime(mime))
    || ((!mime || mime === 'application/octet-stream') && !!name && !/[.\\/]/.test(name));
}

export function parallelAttachmentChoice(state: SessionCapacity | undefined, files: readonly DraftFile[],
  quoted: boolean, stale: boolean, local = false): AttachmentChoice | undefined {
  if (!state?.enabled || state.blocked || quoted || stale || !files.length || files.length > 20) return;
  // Preserve the existing image protocol for nodes that only support photos.
  if (state.image_workers && files.every(f => /^image\/(?:jpeg|png|webp)$/i.test(f.mimeType))) return 'images';
  if (state.attachment_workers && (local || files.every(readableUpload))) return 'attachments';
}

export function parallelTarget(draft: string, attached: boolean, primary: boolean): ParallelTarget {
  if (primaryCommand.test(draft)) return 'command';
  if (attached) return 'attachment';
  return primary ? 'primary' : 'auto';
}

export function primaryBody(text: string) {
  return text.replace(primaryCommand, '');
}

/** Prefix the whole task, including any quote. Keep the wire text in the outbox for retries. */
export function parallelMessage(body: string, quote: string, target: ParallelTarget) {
  if (target === 'command') return body.replace(primaryCommand, prefix => prefix + quote);
  return (target === 'primary' ? '/main ' : '') + quote + body;
}

// Called for a validated queue receipt. The composer has already reset to
// Auto, so use the sent message, never the next draft or a rendered file link.
export function queuedPrimaryRoute(task: HubTask, capacity: SessionCapacity | undefined, scope: {
  alias: string; nodeId?: string | null; network?: string | null; username?: string | null;
}): 'attachment' | 'command' | undefined {
  if (!capacity?.enabled || capacity.blocked || !capacity.waiting || !capacity.slots.some(s => s.slot === 1)) return;
  if (!task.task_id || !scope.username || task.from_node_id || task.from_name !== scope.username ||
      !scope.nodeId || task.to_node_id !== scope.nodeId || task.to_name !== scope.alias ||
      !scope.network || task.network_id !== scope.network) return;
  const files = parseMetaAttachmentRefs(task.meta_json);
  const target = parallelTarget(task.content ?? '', files.length > 0, false);
  if (target !== 'attachment' && target !== 'command') return;
  if (target === 'attachment' && task.meta_json) {
    // Don't infer a primary-only wait from an attachment when this send opted into Auto.
    try {
      const meta = JSON.parse(task.meta_json);
      const hint = meta?.parallel_attachments !== undefined
        ? capacity.attachment_workers && meta.parallel_images === undefined && meta.parallel_attachments
        : capacity.image_workers && meta?.parallel_images;
      if (hint?.node_id === scope.nodeId && hint.count === files.length) return;
    } catch { /* Older receipts can omit metadata. */ }
  }
  // A fresher slot snapshot can arrive before the task history catches up.
  const ref = taskRef(task.task_id);
  if (!capacity.slots.some(s => s.task_ref === ref)) return target;
}

export function confirmationStillCurrent(node: NodeConfigRead, revision: number | null) {
  return node.config_revision === revision && sessionBlock(node) === null;
}

export type SessionRequest = { base: number; id?: string; draft: ParallelDraft; at: number };

export function sessionResult(node: NodeConfigRead, request: SessionRequest, now: number) {
  const result = node.last_update;
  const same = !!request.id && result?.update_id === request.id;
  if (same && result?.terminal && result.status !== 'applied') return 'rejected';
  if (node.config_revision > request.base) {
    if (request.id && !same) return 'changed';
    const live = currentSetting(node);
    if (node.multi_session && live.enabled === request.draft.enabled && live.maxWriteWorkers === request.draft.maxWriteWorkers
      && (!request.id || result?.status === 'applied')) return 'applied';
    return 'changed';
  }
  return now - request.at > 90_000 ? 'unconfirmed' : 'pending';
}

/** Join only to already visible rows. An unrelated task must remain anonymous. */
export function taskRef(taskId: string) {
  return new Sha256().update(new TextEncoder().encode(taskId)).hex().slice(0, 16);
}

export type SessionSlot = { number: number; phase: Phase | 'idle'; retiring?: true; row?: NodeTaskRow };

// Only condense repeated empty rows. Never renumber the runtime's slots or
// hide the primary, a task without a visible message, or a draining worker.
export function settingsSlots(slots: readonly SessionSlot[], expanded: boolean) {
  const pinned = slots.filter(s => s.number === 1 || s.phase !== 'idle' || s.retiring);
  const idle = slots.length - pinned.length;
  return { visible: expanded || idle < 2 ? slots : pinned, idle };
}

/** Runtime reports omit idle slots and may arrive out of order. Never guess by task order. */
export function sessionSlots(state: SessionCapacity, rows: readonly NodeTaskRow[]): SessionSlot[] {
  const visible = new Map<string, NodeTaskRow>();
  if (state.slots.some(s => s.task_ref)) {
    for (const row of rows) {
      const ref = taskRef(row.taskId);
      if (state.slots.some(s => s.task_ref === ref)) visible.set(ref, row);
    }
  }
  return visibleSlots(state).map(number => {
    const slot = state.slots.find(s => s.slot === number);
    return { number, ...(number > state.max_slots ? { retiring: true as const } : {}), phase: slot?.phase ?? 'idle',
      row: slot?.task_ref ? visible.get(slot.task_ref) : undefined };
  });
}
