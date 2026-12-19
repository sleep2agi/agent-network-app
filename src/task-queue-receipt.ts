/** Optional Hub evidence about this particular task. Never infer a queue slot from delivery. */
export interface TaskQueueReceipt {
  version: 1;
  phase: 'waiting' | 'delayed' | 'attention' | 'not_started';
  queued_at: string;
  reported_at: string;
  deadline_at: string;
  next_update_at?: string;
  waiting_ahead?: number;
  reason?: 'queue_full' | 'sender_limit' | 'timeout';
}

export function readQueueReceipt(task: {
  status?: string | null;
  queue?: TaskQueueReceipt | null;
  runtime_submitted_at?: string | null;
  consumed_at?: string | null;
  turn_id?: string | null;
  result?: string | null;
}): TaskQueueReceipt | undefined {
  const q = task.queue;
  if (!q || q.version !== 1 || task.runtime_submitted_at || task.consumed_at || task.turn_id) return;
  const status = task.status?.toLowerCase() ?? '';
  const waiting = ['waiting', 'delayed', 'attention'].includes(q.phase);
  if (!waiting && q.phase !== 'not_started') return;
  if (!(q.phase === 'not_started' && status === 'failed')
    && (task.result || !['created', 'delivered', 'acked', 'running', 'queued', 'pending'].includes(status))) return;
  if (![q.queued_at, q.reported_at, q.deadline_at].every(v => typeof v === 'string' && Number.isFinite(Date.parse(v)))
      || Date.parse(q.reported_at) < Date.parse(q.queued_at)
      || (q.waiting_ahead != null && (!Number.isSafeInteger(q.waiting_ahead) || q.waiting_ahead < 0))) return;
  return q;
}

export function queueClock(iso?: string): string {
  if (!iso) return '';
  const d = new Date(iso);
  return Number.isFinite(d.getTime()) ? [d.getHours(), d.getMinutes()].map(v => String(v).padStart(2, '0')).join(':') : '';
}
