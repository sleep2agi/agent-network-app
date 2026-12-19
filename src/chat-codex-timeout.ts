export type CodexWaitNotice = { kind: 'codexQueue'; seconds: number } | { kind: 'idle'; seconds: number } | { kind: 'notSubmitted' };

// Only match complete, failed runtime envelopes. Keep pasted examples, quoted
// errors and mixed replies on the regular Markdown path.
export function codexWaitNotice(
  item: { status?: string | null; task_id?: string | null; result?: string | null; reply?: string | null;
    late?: boolean; runtime_submitted_at?: string | null; turn_id?: string | null; consumed_at?: string | null;
    stage?: string | null; step_count?: number | null; stage_steps?: readonly unknown[] | null; steps?: readonly unknown[] | null },
  alias: string,
): CodexWaitNotice | null {
  if (item.status !== 'failed' || !item.task_id) return null;
  const raw = (item.result ?? item.reply ?? '').trim();
  const tag = `[${alias}] `;
  const text = raw.startsWith(tag) ? raw.slice(tag.length) : raw;
  const prefix = 'codex-app-server 错误: ';
  if (!text.startsWith(prefix)) return null;
  const body = text.slice(prefix.length);
  const queued = /^任务 (\S+) 在队列中等待 ([1-9]\d{0,7}) (分钟|秒)仍未开始$/.exec(body);
  if (queued) {
    if (queued[1] !== item.task_id || item.late || item.runtime_submitted_at || item.turn_id || item.consumed_at
        || (item.stage && item.stage !== 'starting') || (item.step_count ?? 0) > 0 || item.stage_steps?.length || item.steps?.length) return null;
    return { kind: 'codexQueue', seconds: Number(queued[2]) * (queued[3] === '分钟' ? 60 : 1) };
  }
  if (body === '上个任务超时，尚未确认结束。这条消息未提交给 Codex。请在节点上确认上个任务结束后再发送。') {
    return { kind: 'notSubmitted' };
  }
  const legacy = /^任务 (\S+) 超时（开始处理后连续 ([1-9]\d{0,7})s 无活动；turn 可能仍在后台运行，请先检查共享线程，勿盲目重复派发）$/.exec(body);
  if (legacy) return legacy[1] === item.task_id ? { kind: 'idle', seconds: Number(legacy[2]) } : null;
  const current = /^任务(?: (\S+) )?超时（开始处理后连续 ([1-9]\d{0,7}) (分钟|秒)无活动）。Codex 可能仍在执行，请先在节点上检查进度，避免重复执行。$/.exec(body);
  if (!current || (current[1] && current[1] !== item.task_id)) return null;
  return { kind: 'idle', seconds: Number(current[2]) * (current[3] === '分钟' ? 60 : 1) };
}
