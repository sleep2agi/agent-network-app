import { Sha256 } from './sha256';
import type { NodeConfigRead } from './api';

const legacyLimits = [2, 3, 4] as const;
const liveLimits = [...legacyLimits, 5, 6, 7, 8] as const;
export type SlotCount = typeof liveLimits[number];
export type ParallelDraft = { enabled: boolean; maxWriteWorkers: SlotCount };
type Phase = 'running' | 'verifying' | 'repairing';
type RunningSlot = { slot: number; phase: Phase; task_ref?: string };
export type SessionCapacity = {
  enabled: boolean; max_slots: 1 | SlotCount; slots: RunningSlot[]; waiting: number;
  live_resize_max?: 8; can_manage: boolean; supervised: boolean; blocked?: 'runtime' | 'workspace';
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
