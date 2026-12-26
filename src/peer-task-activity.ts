import type { HubTask } from './api';
import { codexWaitNotice } from './chat-codex-timeout';
import { parseHubTimestampMs, resolveChatWaitingState, STALE_WAITING_MS } from './chat-waiting-stage';
import { parseRemoteToolStepDetail } from './chat-process';
import { inlinePlainText, parseInline } from './markdown-model';
import { normalizeRemoteStageDetail, normalizeRemoteStepCount } from './reply-wake';

type PeerRow = HubTask & { _proactive?: boolean; _pending?: boolean; _failed?: boolean };

// Work only on the existing bounded, redacted preview. Keep link labels as
// inert text. Stripping formatting must not join pieces into a visible token.
export function peerPreview(source: string): string {
  // A Chinese field separator may abut a path. Give it the same redaction
  // boundary as an ASCII colon before applying the existing preview limit.
  const safe = normalizeRemoteStageDetail(source.replace(/([：，、；（])(?=\/|[A-Za-z]:\\)/g, '$1 '));
  if (!safe) return '';
  // Redaction or truncation can also consume the closing parenthesis of a URL.
  const text = safe.replace(/\[([^\]]+)\]\(https?:\/\/[^\s)]*$/i, '$1');
  return normalizeRemoteStageDetail(inlinePlainText(parseInline(text))) ?? '';
}

// Work on the bounded preview, never on the raw dispatch. Only an explicit
// bracketed subject is a title. Leave ordinary requests and links intact.
export function peerRequestParts(preview: string) {
  const match = /^【([^【】]{1,32})】\s*(.+)$/u.exec(preview);
  const subject = match?.[1].trim() || '';
  const body = subject && match ? match[2] : preview;
  const chars = Array.from(body);
  let short = body;
  if (chars.length > 60) {
    const head = chars.slice(0, 56);
    let stop = head.length - 1;
    while (stop >= 22 && !/[。！？!?]/u.test(head[stop])) stop--;
    const space = head.lastIndexOf(' ');
    if (stop >= 22) short = head.slice(0, stop + 1).join('');
    else short = head.slice(0, space >= 38 ? space : head.length).join('').trimEnd() + '…';
  }
  return { subject, body, short };
}

const eventFields = [
  ['created_at', 'created'], ['delivered_at', 'arrived'], ['started_at', 'started'],
  ['runtime_submitted_at', 'submitted'], ['consumed_at', 'consumed'],
  ['stage_updated_at', 'latest'], ['completed_at', 'finished'],
] as const;

export function peerTimeline(task: HubTask) {
  const stamps = eventFields.flatMap(([field, key]) => {
    const ms = parseHubTimestampMs(task[field]);
    return ms === null ? [] : [{ key, ms }];
  }).sort((a, b) => a.ms - b.ms);
  const start = stamps.find(item => item.key === 'created')?.ms;
  const end = stamps.find(item => item.key === 'finished')?.ms;
  const durationMs = start !== undefined && end !== undefined && end >= start ? end - start : null;
  return { stamps, durationMs };
}

// Human messages, local echoes and synthetic notifications keep their own presentation.
export function isPeerDispatch(row: PeerRow, outgoing: boolean): boolean {
  return Boolean(row.task_id && !row._proactive && !row._pending && !row._failed
    && (row.from_node_id || (outgoing && row.to_node_id))
    && (row.to_name || row.to_node_id));
}

// A completed, lengthy text exchange between two known agents can replace
// both bubbles. Neither an alias nor text that looks like a log proves origin.
export function canFoldPeerExchange(
  row: PeerRow & { _taskNotice?: unknown; _severity?: string; _localId?: string; parent_task_id?: string | null },
  hasAttachments: boolean,
): boolean {
  if (!row.from_node_id?.trim() || !row.to_node_id?.trim() || row.from_node_id === row.to_node_id
    || !row.from_name?.trim() || !row.to_name?.trim() || !isPeerDispatch(row, false)
    || row.status !== 'replied' || row.late || row._localId || row._taskNotice || row._severity
    || row.parent_task_id || hasAttachments) return false;

  const request = row.content ?? '';
  const reply = row.result || row.reply || '';
  if (!reply.trim()) return false;
  return request.length + reply.length >= 180 || (request + '\n' + reply).split('\n', 6).length === 6;
}

export type PeerActivityState =
  | 'replied' | 'completed' | 'failed' | 'queueExpired' | 'timeout' | 'canceled' | 'stale'
  | 'queued' | 'received' | 'delivered' | 'starting' | 'processing' | 'responding' | 'tool' | 'unknown';

function peerState(task: HubTask, nowMs: number): PeerActivityState {
  const status = task.status?.trim().toLowerCase() ?? '';
  if (status === 'failed' && codexWaitNotice(task, task.to_name?.trim() || '')?.kind === 'codexQueue') return 'queueExpired';
  const waiting = resolveChatWaitingState({ task, nowMs });
  if (!waiting) return task.result || task.reply || status === 'replied' ? 'replied' : 'completed';
  if (waiting.stage === 'failed') return status === 'failed' ? 'failed' : 'timeout';
  if (waiting.stage === 'ended') return 'canceled';
  const stamp = parseHubTimestampMs(task.stage_updated_at) ?? parseHubTimestampMs(task.updated_at)
    ?? parseHubTimestampMs(task.consumed_at) ?? parseHubTimestampMs(task.runtime_submitted_at)
    ?? parseHubTimestampMs(task.started_at) ?? parseHubTimestampMs(task.delivered_at) ?? parseHubTimestampMs(task.created_at);
  if (stamp !== null && nowMs - stamp >= STALE_WAITING_MS) return 'stale';
  if (waiting.stage === 'queued' || waiting.stage === 'starting') return waiting.stage;
  if (waiting.stage === 'thinking') {
    if (waiting.remoteStage === 'responding') return 'responding';
    if (waiting.remoteStage === 'tool') return 'tool';
    return 'processing';
  }
  if (task.delivered_at || status === 'delivered') return 'delivered';
  return status === 'pending' || status === 'created' ? 'received' : 'unknown';
}

// Only show public activity labels. Never render raw tool arguments, stdout,
// a reasoning payload, or an unrecognized detail as a fallback.
const safeKinds = ['read', 'edit', 'write', 'delete', 'move', 'bash', 'grep', 'glob', 'web', 'plan', 'subagent'];
function peerTool(detail: unknown) {
  const text = normalizeRemoteStageDetail(detail);
  if (!text) return null;
  const parsed = parseRemoteToolStepDetail(text);
  const kind = parsed.canonicalToolKey;
  const action = kind && safeKinds.includes(kind) ? kind : 'other';
  const file = ['read', 'edit', 'write', 'delete', 'move'].includes(action)
    ? parsed.target?.split(/[\\/]/).pop() : undefined;
  const target = file && /^[\p{L}\p{N}_ .@()-]{1,80}$/u.test(file) ? file : null;
  return { action, target, phase: parsed.phase };
}

export function peerActivity(task: HubTask, nowMs = Date.now()) {
  const state = peerState(task, nowMs);
  const action = state === 'tool' ? peerTool(task.detail) : null;
  const count = normalizeRemoteStepCount(task.step_count);
  return { state, action, count };
}

export type PeerToolReport = NonNullable<ReturnType<typeof peerTool>> & { at: number | null };

// Count only the redacted reports visible on this chat row, not the task's
// lifetime step count. Keep the latest occurrence first and errors separate.
export function recentPeerActions(history: readonly PeerToolReport[], expanded: boolean) {
  const rows: { report: PeerToolReport; count: number }[] = [];
  for (const report of [...history].reverse()) {
    const match = !expanded && rows.find(({ report: prev }) =>
      prev.action === report.action && prev.target === report.target
      && (prev.phase === 'error') === (report.phase === 'error'));
    if (match) match.count++;
    else rows.push({ report, count: 1 });
  }
  if (expanded || rows.length <= 3) return rows;
  const recent = rows.slice(0, 3);
  const error = rows.find(row => row.report.phase === 'error');
  if (error && !recent.includes(error)) recent[2] = error;
  return recent;
}

function appendReport(history: PeerToolReport[], report: PeerToolReport, fromSnapshot = false): PeerToolReport[] {
  const { at, ...action } = report;
  const prev = history.at(-1);
  if (prev && at !== null && prev.at !== null && at < prev.at) return history;
  if (prev && prev.action === action.action && prev.target === action.target) {
    if (prev.phase === action.phase && prev.at === at && (at !== null || !fromSnapshot)) return history;
    if (prev.phase === 'start' && (action.phase === 'done' || action.phase === 'error')) {
      return [...history.slice(0, -1), report];
    }
  }
  return [...history.slice(-7), report];
}

export function peerHistory(task: HubTask, observed: PeerToolReport[] = []): PeerToolReport[] {
  const steps = Array.isArray(task.stage_steps) && task.stage_steps.length
    ? task.stage_steps : Array.isArray(task.steps) ? task.steps : [];
  const published = steps.slice(-40).flatMap(step => {
    if (!step || (step.stage !== 'tool' && step.kind !== 'tool') || step.stage === 'thinking') return [];
    const action = peerTool(step.detail ?? step.label);
    if (!action) return [];
    return [{ ...action, at: parseHubTimestampMs(step.started_at ?? step.at ?? step.ts) }];
  });
  if (!published.length) return observed;
  // A live update can precede the next list snapshot. Preserve its place in
  // time, including when the snapshot fills in older steps we never saw.
  const extra = observed.filter(row => !published.some(entry => entry.action === row.action
    && entry.target === row.target && entry.at === row.at && entry.phase === row.phase));
  const merged = [...published, ...extra];
  if (extra.length) merged.sort((a, b) => (a.at ?? 0) - (b.at ?? 0));
  return merged.reduce<PeerToolReport[]>((rows, item) => appendReport(rows, item, true), []);
}

// A terminal Hub response drops the entire stage overlay. Keep only public
// summaries on this keyed row, even if we first joined while it was replying.
export function recordPeerReport(history: PeerToolReport[], task: HubTask): PeerToolReport[] {
  const reports = peerHistory(task, history);
  const action = task.stage === 'tool' ? peerTool(task.detail) : null;
  const next = action ? appendReport(reports, { ...action, at: parseHubTimestampMs(task.stage_updated_at) }) : reports;
  if (next === history) return history;
  return next.length === history.length && next.every((row, i) => {
    const prev = history[i]!;
    return row.at === prev.at && row.action === prev.action && row.target === prev.target && row.phase === prev.phase;
  }) ? history : next;
}
