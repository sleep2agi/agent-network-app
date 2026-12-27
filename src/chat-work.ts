import type { MyMessage, MyTask, MyTaskScope } from './chat-my-tasks';
import { queueDisplay } from './task-queue-receipt';
import { taskCaption } from './node-task-progress';
import { taskPreview } from './node-task-view';
import type { NodeTaskRow } from './node-tasks';
import { primaryBody, queuedPrimaryRoute, taskRef, type SessionCapacity, type SessionSlot } from './parallel-sessions';

export function chatTaskTitle(row: NodeTaskRow, limit?: number) {
  const { text, names } = taskCaption(primaryBody(row.content || row.summary));
  const subject = text.trim() || names[0];
  return subject ? taskPreview(subject, row.from, limit) : '';
}

// Keep the original receipt for the timeline. Only the displayed status changes
// when a deadline passes without confirmation from the node.
export function taskDisplayState({ state, row }: MyTask, now: Date) {
  return state === 'queued' && row.queue && queueDisplay(row.queue, now.getTime()).verify ? 'stale' : state;
}

type WorkItem = {
  row: NodeTaskRow;
  phase: Exclude<SessionSlot['phase'], 'idle'> | 'queued';
  primaryWait?: boolean;
};

// Only join rows already visible to this sender. A capacity snapshot covers
// the whole node and can arrive before the corresponding chat event.
export function chatWork(state: SessionCapacity, slots: readonly SessionSlot[], tasks: readonly MyTask[],
  messages: readonly MyMessage[], scope: MyTaskScope) {
  const active: WorkItem[] = [];
  const queued: WorkItem[] = [];
  const seen = new Set<string>();
  for (const { phase, row } of slots) {
    if (phase === 'idle' || !row || seen.has(row.taskId)) continue;
    seen.add(row.taskId);
    active.push({ row, phase });
  }
  // Queue receipts have no slot number. Do not label a delivered message as
  // queued, or associate a superseded receipt with a different waiting job.
  if (state.waiting && tasks.some(t => t.state === 'queued' && t.row.queue)) {
    const originals = new Map<string, MyMessage>();
    for (const msg of messages) {
      if (msg.task_id && !msg._localId && !msg._proactive && !originals.has(msg.task_id)) originals.set(msg.task_id, msg);
    }
    for (const { state: status, row } of tasks) {
      if (status !== 'queued' || !row.queue || seen.has(row.taskId)) continue;
      const ref = taskRef(row.taskId);
      if (state.slots.some(slot => slot.task_ref === ref)) continue;
      const sent = originals.get(row.taskId);
      const primaryWait = !!sent && !!queuedPrimaryRoute(sent, state, { ...scope, username: scope.currentUsername });
      seen.add(row.taskId);
      queued.push({ row, phase: 'queued', primaryWait });
    }
  }
  if (queued.length > state.waiting) queued.length = 0;
  return {
    items: [...active, ...queued],
    otherRunning: state.slots.length - active.length,
    otherWaiting: state.waiting - queued.length,
  };
}

export type ChatWork = ReturnType<typeof chatWork>;
