import type { HubTask } from './api';
import { parseHubTimestampMs, resolveChatWaitingState, STALE_WAITING_MS } from './chat-waiting-stage';
import { parseRemoteToolStepDetail } from './chat-process';
import { normalizeRemoteStageDetail, normalizeRemoteStepCount } from './reply-wake';

type PeerRow = HubTask & { _proactive?: boolean; _pending?: boolean; _failed?: boolean };

// Human messages, local echoes and synthetic notifications keep their own presentation.
export function isPeerDispatch(row: PeerRow, outgoing: boolean): boolean {
  return Boolean(row.task_id && !row._proactive && !row._pending && !row._failed
    && (row.from_node_id || (outgoing && row.to_node_id))
    && (row.to_name || row.to_node_id));
}

export type PeerActivityState =
  | 'replied' | 'completed' | 'failed' | 'timeout' | 'canceled' | 'stale'
  | 'queued' | 'received' | 'delivered' | 'starting' | 'processing' | 'responding' | 'tool' | 'unknown';

function peerState(task: HubTask, nowMs: number): PeerActivityState {
  const status = task.status?.trim().toLowerCase() ?? '';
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

// Keep only public summaries observed on this mounted row. Stop and result
// messages may arrive without stage_steps, particularly on older Hubs.
export function recordPeerReport(history: PeerToolReport[], task: HubTask): PeerToolReport[] {
  const action = task.stage === 'tool' ? peerTool(task.detail) : null;
  if (!action) return history;
  const at = parseHubTimestampMs(task.stage_updated_at);
  const prev = history.at(-1);
  if (prev && at !== null && prev.at !== null && at < prev.at) return history;
  if (prev && prev.action === action.action && prev.target === action.target) {
    if (prev.phase === action.phase && prev.at === at) return history;
    if (prev.phase === 'start' && (action.phase === 'done' || action.phase === 'error')) {
      return [...history.slice(0, -1), { ...action, at }];
    }
  }
  return [...history.slice(-7), { ...action, at }];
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
  const extra = observed.filter(row => !published.some(entry => entry.action === row.action
    && entry.target === row.target && entry.at === row.at));
  return [...published, ...extra].slice(-8);
}
