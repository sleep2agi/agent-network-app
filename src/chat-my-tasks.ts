import type { HubTask } from './api';
import { isSentByCurrentUser, type OnlyMeMessageLike } from './chat-only-me-filter';
import { IDENTITY_PENDING_LABEL } from './chat-sender';
import { isRecalledTask } from './message-recall';
import { groupNodeTasks } from './node-task-groups';
import { hasStarted } from './node-task-progress';
import { confirmedQueueOutcome } from './task-queue-receipt';
import { splitStale } from './node-task-view';
import type { NodeTaskRow } from './node-tasks';

export interface MyTaskScope {
  alias: string;
  network?: string | null;
  nodeId?: string | null;
  currentUserId?: string;
  currentUsername: string;
}
export type MyMessage = HubTask & OnlyMeMessageLike;

export function isMineInChat(m: MyMessage, scope: MyTaskScope): boolean {
  const { currentUsername, network, alias, nodeId } = scope;
  // Only Me includes related replies. The task list itself requires an explicit human sender.
  return !!network && !!currentUsername && currentUsername !== IDENTITY_PENDING_LABEL &&
    !!m.task_id && !m._localId && !m._proactive && !m.from_node_id && m.from_name === currentUsername &&
    m.to_name === alias && m.network_id === network && (!nodeId || !m.to_node_id || m.to_node_id === nodeId) &&
    isSentByCurrentUser(m, scope) && !isRecalledTask(m);
}

export type MyTaskState = 'running' | 'waiting' | 'queued' | 'held' | 'stale' | 'done' | 'failed' | 'cancelled' | 'requeued' | 'transferred';
export type MyTask = { row: NodeTaskRow; state: MyTaskState };

function finished(row: NodeTaskRow): MyTaskState {
  const outcome = confirmedQueueOutcome(row.queue);
  if (outcome) return outcome;
  if (['cancelled', 'canceled'].includes(row.status)) return 'cancelled';
  return ['failed', 'timeout', 'expired'].includes(row.status) ? 'failed' : 'done';
}

export function myTasks(messages: readonly MyMessage[], older: readonly MyMessage[], scope: MyTaskScope, now: Date): MyTask[] {
  // Never let an older snapshot replace a live row, even if it was just recalled.
  const seen = new Set<string>();
  const own: HubTask[] = [];
  for (const list of [messages, older]) for (const m of list) {
    if (!m.task_id || m._localId || m._proactive || seen.has(m.task_id)) continue;
    seen.add(m.task_id);
    if (isMineInChat(m, scope)) own.push(m);
  }
  const g = groupNodeTasks(own, scope.alias, 4);
  const { active, stale } = splitStale(g.running, now);
  const items: MyTask[] = [];
  for (const row of active) items.push({ row, state: hasStarted(row) ? 'running' : 'waiting' });
  items.sort((a, b) => Number(b.state === 'running') - Number(a.state === 'running'));
  for (const row of g.queue) items.push({ row, state: row.queue?.phase === 'not_started' ? 'held' : 'queued' });
  for (const row of stale) items.push({ row, state: 'stale' });
  for (const row of g.recent) items.push({ row, state: finished(row) });
  return items;
}
