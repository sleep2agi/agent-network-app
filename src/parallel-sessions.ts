import { Sha256 } from './sha256';
import type { NodeConfigRead } from './api';

export type SlotCount = 2 | 3 | 4;
export type ParallelDraft = { enabled: boolean; maxWriteWorkers: SlotCount };
type Phase = 'running' | 'verifying' | 'repairing';
type RunningSlot = { slot: number; phase: Phase; task_ref?: string };
export type SessionCapacity = {
  enabled: boolean; max_slots: 1 | SlotCount; slots: RunningSlot[]; waiting: number;
  can_manage: boolean; supervised: boolean; blocked?: 'runtime' | 'workspace';
};

export function validLimit(n: unknown): n is SlotCount { return n === 2 || n === 3 || n === 4; }

export function readCapacity(value: unknown): SessionCapacity | undefined {
  if (!value || typeof value !== 'object') return;
  const v = value as Record<string, unknown>;
  const limit = v.max_slots;
  if (v.version !== 1 || v.primary_slot !== 1 || typeof v.enabled !== 'boolean'
    || (limit !== 1 && !validLimit(limit)) || v.enabled !== (limit > 1)
    || typeof v.waiting !== 'number' || !Number.isInteger(v.waiting) || v.waiting < 0 || v.waiting > 1000
    || !Array.isArray(v.slots) || v.slots.length > limit || (!v.enabled && (v.waiting || v.slots.length))
    || (v.blocked !== undefined && (v.enabled || (v.blocked !== 'runtime' && v.blocked !== 'workspace')))) return;
  const slots: RunningSlot[] = [];
  for (const r of v.slots) {
    if (!r || !Number.isInteger(r.slot) || r.slot < 1 || r.slot > limit || slots.some(s => s.slot === r.slot)
      || !['running', 'repairing', 'verifying'].includes(r.phase)) return;
    slots.push({ slot: r.slot, phase: r.phase, task_ref: typeof r.task_ref === 'string'
      && /^[0-9a-f]{16}$/.test(r.task_ref) ? r.task_ref : undefined });
  }
  return {
    enabled: v.enabled, max_slots: limit, slots, waiting: v.waiting,
    can_manage: v.can_manage === true, supervised: v.supervised === true, blocked: v.blocked,
  };
}

export function currentSetting(node: NodeConfigRead): ParallelDraft {
  const capacity = node.multi_session;
  const saved = (node.flags?.experimentalMultiSession as { maxWriteWorkers?: unknown } | undefined)?.maxWriteWorkers;
  return {
    enabled: !!capacity?.enabled,
    maxWriteWorkers: validLimit(capacity?.max_slots) ? capacity.max_slots : validLimit(saved) ? saved : 2,
  };
}

export function sessionBlock(node: NodeConfigRead) {
  const c = node.multi_session;
  if (!c) return 'upgrade';
  if (c.blocked) return c.blocked;
  if (!c.can_manage) return 'admin';
  if (!node.config_update_capable || !c.supervised) return 'supervisor';
  if (c.slots.length || c.waiting > 0) return 'busy';
  if (node.last_update && !node.last_update.terminal &&
    ['pending', 'restarting'].includes(node.last_update.status || '')) return 'pending';
  return null;
}

/** No guess about why a task is waiting when a worker is free. */
export function sessionOccupancy(state: SessionCapacity) {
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
