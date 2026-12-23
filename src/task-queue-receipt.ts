/** Optional Hub evidence about this particular task. Never infer a queue slot from delivery. */
export interface TaskQueueReceipt {
  version: 1;
  phase: 'waiting' | 'delayed' | 'attention' | 'not_started';
  queued_at: string;
  reported_at: string;
  deadline_at: string;
  next_update_at?: string;
  waiting_ahead?: number;
  guarded?: true;
  outcome?: 'requeued' | 'transferred';
  actions?: ('retry' | 'transfer')[];
  receipt_id?: string;
  reason?: 'queue_full' | 'sender_limit' | 'timeout';
  /** #5379 Phase 1 — Hub read-only queue bumpability/position metadata (Hub >= 0.9.18). */
  bumpable?: boolean;
  position?: 'front' | 'queued';
}

export type HubTaskQueue = TaskQueueReceipt | (Partial<TaskQueueReceipt> & {
  bumpable?: boolean;
  position?: 'front' | 'queued';
});

export function readQueueReceipt(task: {
  status?: string | null;
  queue?: HubTaskQueue | null;
  runtime_submitted_at?: string | null;
  consumed_at?: string | null;
  turn_id?: string | null;
  thread_id?: string | null;
  stage?: string | null;
  late?: boolean;
  reply?: string | null;
  result?: string | null;
}): TaskQueueReceipt | undefined {
  const q = task.queue as Partial<TaskQueueReceipt> | null | undefined;
  if (!q || q.version !== 1 || task.runtime_submitted_at || task.consumed_at || task.turn_id
    || task.thread_id || task.late || ['thinking', 'tool', 'responding'].includes(task.stage ?? '')) return;
  const status = task.status?.toLowerCase() ?? '';
  const waiting = typeof q.phase === 'string' && ['waiting', 'delayed', 'attention'].includes(q.phase);
  if (!waiting && q.phase !== 'not_started') return;
  if (!(q.phase === 'not_started' && status === 'failed')
    && (task.result || task.reply || !['created', 'delivered', 'acked', 'running', 'queued', 'pending'].includes(status))) return;
  if (![q.queued_at, q.reported_at, q.deadline_at].every(v => typeof v === 'string' && Number.isFinite(Date.parse(v)))
      || Date.parse(q.reported_at!) < Date.parse(q.queued_at!)
      || Date.parse(q.deadline_at!) < Date.parse(q.queued_at!)
      || (q.waiting_ahead != null && (!Number.isSafeInteger(q.waiting_ahead) || q.waiting_ahead < 0))) return;
  return q as TaskQueueReceipt;
}

export function confirmedQueueOutcome(q?: Partial<TaskQueueReceipt>) {
  if (q?.phase !== 'not_started' || q.guarded !== true) return;
  if (q.outcome === 'transferred' || q.outcome === 'requeued') return q.outcome;
}

export type Recipient = { alias: string; node_id: string };
export function idleRecipients(
  sessions: { alias: string; node_id?: string | null; network_id?: string | null; status: string }[],
  network: string, previous: Recipient,
): Recipient[] {
  if (!network || !previous.node_id) return [];
  const rows = new Map<string, Recipient>();
  for (const row of sessions) {
    if (row.network_id !== network || !row.node_id || !row.alias?.trim() || row.status !== 'idle' ||
        row.node_id === previous.node_id || row.alias === previous.alias) continue;
    rows.set(row.node_id, { alias: row.alias, node_id: row.node_id });
  }
  return Array.from(rows.values()).sort((a, b) => a.alias.localeCompare(b.alias));
}

export function queueClock(iso?: string): string {
  if (!iso) return '';
  const d = new Date(iso);
  return Number.isFinite(d.getTime()) ? [d.getHours(), d.getMinutes()].map(v => String(v).padStart(2, '0')).join(':') : '';
}

/** A crossed deadline is not a withdrawal. Never activate controls using a local clock alone. */
export function queueDisplay(q: TaskQueueReceipt, now: number) {
  const removed = q.phase === 'not_started';
  const deadline = Date.parse(q.deadline_at);
  const checkAt = Date.parse(q.next_update_at ?? '');
  const verify = !removed && !(deadline > now);
  const time = removed || verify ? null : (checkAt > now && checkAt < deadline ? 'next' : 'deadline');
  const minutes = Math.max(0, Math.floor((now - Date.parse(q.queued_at)) / 60_000));
  const revision = q.guarded === true && typeof q.receipt_id === 'string' &&
    /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i.test(q.receipt_id) ? q.receipt_id : undefined;
  return {
    removed, verify, minutes, time, clock: queueClock(time === 'next' ? q.next_update_at : q.deadline_at),
    replacement: removed && !q.outcome && Array.isArray(q.actions) && q.actions.includes('retry') ? revision : undefined,
    // The Hub must explicitly offer a handoff. Never derive one from elapsed time.
    waitingTransfer: !verify && !q.outcome && q.phase === 'attention' &&
      Array.isArray(q.actions) && q.actions.length === 1 && q.actions[0] === 'transfer' ? revision : undefined,
    cancellation: !verify && !removed ? revision : undefined,
  };
}
