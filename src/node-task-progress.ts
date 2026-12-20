import { cleanAttachmentDebugText, stripRenderedAttachmentBoilerplate } from './attachment-display';
import { formatProcessSubtitle } from './chat-process';
import { elapsedLabel, type NodeTaskRow } from './node-tasks';
import { queueClock } from './task-queue-receipt';

export function taskCaption(content: string) {
  // Match only generated attachment headers. Preserve prose that mentions an API or a path.
  const names: string[] = [];
  const lines = content.split(/\r?\n/);
  for (const line of lines) {
    const hit = /^📎\s*附件\s+(.+?)\s*[（(][^()（）]+[)）]$/.exec(line.trim());
    if (hit) names.push(hit[1].trim());
  }
  if (!names.length) return { text: content, names };
  return { text: stripRenderedAttachmentBoilerplate(cleanAttachmentDebugText(content), names), names };
}

export function shortSessionId(id: string): string {
  return id.length > 16 ? id.slice(0, 8) + '…' + id.slice(-4) : id;
}

export function hasStarted(row: NodeTaskRow) {
  return !!row.consumedAt || row.stage === 'tool' || row.stage === 'thinking' || row.stage === 'responding';
}

export function nodeTaskProgress(row: NodeTaskRow, now: Date): string {
  const q = row.queue;
  if (q?.phase === 'not_started') {
    return q.reason === 'queue_full' || q.reason === 'sender_limit'
      ? '队列已满，任务已保留，尚未开工' : '已退出排队，未开工，不会自动重试';
  }
  if (q) {
    if (Date.parse(q.deadline_at) <= now.getTime()) return '已到排队时限，正在核实是否开工';
    const elapsed = elapsedLabel(q.queued_at, now);
    const wait = elapsed === '刚刚' || !elapsed ? '刚进入队列' : '已等 ' + elapsed;
    const next = q.next_update_at && Date.parse(q.next_update_at) > now.getTime()
      ? queueClock(q.next_update_at) : '';
    return wait + (next ? ' · ' + next + ' 再报进度' : ' · 等待节点更新');
  }
  if (row.stage && row.stage !== 'starting') {
    const label = { tool: '正在使用工具', thinking: '正在思考', responding: '正在回复' }[row.stage];
    if (label) {
      const activity = formatProcessSubtitle(row.detail?.trim() || '', label);
      return activity.replace(/^完成 · /, '已');
    }
  }
  if (row.consumedAt) return '已开工，等待下一条进度';
  if (row.runtimeSubmittedAt) return '已提交给模型，等待开始';
  if (row.stage === 'starting') return '正在准备，尚未确认开工';
  return row.deliveredAt ? '已送达，尚未确认开工' : '等待节点接收';
}

export function nodeTaskTimeline(row: NodeTaskRow, language: 'zh' | 'en' = 'zh'): string[] {
  const q = row.queue;
  const events = [
    ['发出', row.createdAt], ['送达', row.deliveredAt],
    ['入队', q && q.reason !== 'queue_full' && q.reason !== 'sender_limit' ? q.queued_at : undefined],
    ['提交', row.runtimeSubmittedAt], ['开工', row.consumedAt],
    ['反馈', row.stageUpdatedAt ?? q?.reported_at],
  ];
  const labels = ['Sent', 'Delivered', 'Queued', 'Submitted', 'Started', 'Updated'];
  return events.flatMap(([label, iso], i) => {
    const clock = queueClock(iso && !iso.includes('T') ? iso.replace(' ', 'T') + 'Z' : iso);
    return clock ? [clock + ' ' + (language === 'en' ? labels[i] : label)] : [];
  });
}
