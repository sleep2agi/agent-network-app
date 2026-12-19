// Reply push for the open conversation: re-read the chat the moment the hub says an agent
// replied, instead of waiting for the next 5 s poll (0–5 s, ~2.5 s on average, before the reply
// even starts to download).
//
// Source: the hub's network observer stream `/events/network/:id` (#461), which already emits
// `{ type: 'new_reply', task_id, message_id, from, to, status }` for every send_reply — ids and
// routing only, no reply text. So no hub change: the event only says "re-read now"; the content
// still comes from the same /api/tasks read the poll uses. Restricted members get only events
// where they are one end (hub-side filter), which is exactly the replies to them.
//
// The 5 s poll stays as it is: the stream is a wake-up, not the source of truth. A hub without
// the stream, a dropped connection or a missed event just means the poll picks it up as before.
//
// One stream per hub/network, shared by every subscriber (switching conversations does not
// reconnect); closed when the last subscriber leaves.

import type { HubConfig } from './api';
import type { LogEvent } from './logs-buffer';
import { openNetworkEventStream } from './logs-sse';

export type RemoteTaskStageKind = 'starting' | 'thinking' | 'tool' | 'responding';

const REMOTE_STAGE_KINDS = new Set<RemoteTaskStageKind>(['starting', 'thinking', 'tool', 'responding']);
const MAX_REMOTE_STAGE_DETAIL_CHARS = 120;

export function normalizeRemoteStageKind(raw: unknown): RemoteTaskStageKind | null {
  if (typeof raw !== 'string') return null;
  const s = raw.trim().toLowerCase() as RemoteTaskStageKind;
  return REMOTE_STAGE_KINDS.has(s) ? s : null;
}

const URL_CRED_RE = /(https?:\/\/)([^\s/@:]+:[^\s/@]+@)/gi;
const URL_SENSITIVE_QUERY_RE = /([?&](?:token|access_token|api_key|apikey|key|secret|password|passwd|auth|pat|sig|signature)=)[^&\s#]+/gi;
const AUTH_SCHEME_RE = /\b(Bearer|Basic)\s+[A-Za-z0-9._~+/=-]{6,}/gi;
const KNOWN_TOKEN_RE = /\b(?:ghp|gho|ghu|ghs|ghr|github_pat|sk|pk|xox[baprs]|utok|ntok|at|AIza)[_-]?[A-Za-z0-9._-]{8,}\b/g;
const JWT_RE = /\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\b/g;
const KV_SECRET_RE = /\b((?:api[_-]?key|access[_-]?token|auth[_-]?token|token|secret|password|passwd|pat|credential|private[_-]?key)\s*[:=]\s*)(?:"[^"]*"|'[^']*'|[^\s,;]+)/gi;
const UNIX_ABS_PATH_RE = /(^|[\s("'`=:,])\/(?:Users|home|var|tmp|etc|opt|private|Volumes|root)(?:\/[^\s"'`,;)}\]]+)+/g;
const WIN_ABS_PATH_RE = /(^|[\s("'`=:,])[A-Za-z]:\\(?:[^\s"'`,;)}\]\\]+\\)+([^\s"'`,;)}\]\\]+)/g;

function redactRemoteStageDetail(text: string): string {
  return text
    .replace(URL_CRED_RE, '$1***@')
    .replace(URL_SENSITIVE_QUERY_RE, '$1***')
    .replace(AUTH_SCHEME_RE, '$1 ***')
    .replace(KV_SECRET_RE, '$1***')
    .replace(JWT_RE, '***')
    .replace(KNOWN_TOKEN_RE, '***')
    .replace(UNIX_ABS_PATH_RE, (match, prefix: string) => {
      const pathPart = match.slice(prefix.length);
      const base = pathPart.replace(/\/+$/, '').split('/').pop()?.trim();
      return base ? `${prefix}${base}` : `${prefix}***`;
    })
    .replace(WIN_ABS_PATH_RE, (_match, prefix: string, base: string) => `${prefix}${base}`);
}

export function normalizeRemoteStageDetail(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const singleLine = raw.replace(/[\r\n\t]+/g, ' ').replace(/\s{2,}/g, ' ').trim();
  if (!singleLine) return null;
  const safe = redactRemoteStageDetail(singleLine).replace(/\s{2,}/g, ' ').trim();
  if (!safe) return null;
  return safe.length > MAX_REMOTE_STAGE_DETAIL_CHARS
    ? `${safe.slice(0, MAX_REMOTE_STAGE_DETAIL_CHARS - 1)}…`
    : safe;
}

export function normalizeRemoteStepCount(raw: unknown): number | null {
  if (typeof raw !== 'number' || !Number.isFinite(raw) || raw < 0) return null;
  return Math.min(9999, Math.floor(raw));
}

export type HubTrafficEvent = {
  type?: unknown;
  from?: unknown;
  to?: unknown;
  task_id?: unknown;
  status?: unknown;
  started_at?: unknown;
  queue_ahead?: unknown;
  queue?: unknown;
  runtime_submitted_at?: unknown;
  consumed_at?: unknown;
  stage?: unknown;
  detail?: unknown;
  step_count?: unknown;
  stage_updated_at?: unknown;
};

export interface TaskStageEvent {
  type: 'task_stage';
  task_id: string;
  from: string;
  to: string;
  status: string;
  /** #6025 — task execution start timestamp when present (optional; older Hub/node returns null). */
  started_at?: string | null;
  /** #6025 — optional queue depth ahead of this task (older Hub/node returns null). */
  queue_ahead?: number | null;
  /** Wake the scoped REST read. SSE alone never enables a destructive action. */
  queueChanged?: true;
  runtime_submitted_at: string | null;
  consumed_at: string | null;
  /** #6006/#6007 远程实时执行子阶段（可选，老 Hub / 老节点为 null）。 */
  stage: RemoteTaskStageKind | null;
  /** #6006/#6007 远程单行进度摘要（≤120 字，可选，老 Hub / 老节点为 null）。 */
  detail: string | null;
  /** #6006/#6007 远程累计步数（可选，老 Hub / 老节点为 null）。 */
  step_count: number | null;
  /** #6006/#6007 远程阶段更新时间（可选，老 Hub / 老节点为 null）。 */
  stage_updated_at: string | null;
}

/** Parse Hub PR #4066 / #6007 lightweight metadata-only `task_stage` SSE payload. */
export function parseTaskStageEvent(raw: unknown): TaskStageEvent | null {
  if (!raw || typeof raw !== 'object') return null;
  const e = raw as HubTrafficEvent;
  if (e.type !== 'task_stage') return null;
  const taskId = typeof e.task_id === 'string' ? e.task_id.trim() : '';
  const to = typeof e.to === 'string' ? e.to.trim() : '';
  const status = typeof e.status === 'string' ? e.status.trim() : '';
  if (!taskId || !to || !status) return null;
  const queueAhead = typeof e.queue_ahead === 'number' && Number.isFinite(e.queue_ahead) && e.queue_ahead >= 0
    ? Math.floor(e.queue_ahead)
    : null;
  return {
    type: 'task_stage',
    task_id: taskId,
    from: typeof e.from === 'string' ? e.from.trim() : '',
    to,
    status,
    started_at: typeof e.started_at === 'string' && e.started_at.trim() ? e.started_at.trim() : null,
    queue_ahead: queueAhead,
    ...(e.queue && (e.queue as { version?: unknown }).version === 1 ? { queueChanged: true as const } : {}),
    runtime_submitted_at: typeof e.runtime_submitted_at === 'string' && e.runtime_submitted_at.trim() ? e.runtime_submitted_at.trim() : null,
    consumed_at: typeof e.consumed_at === 'string' && e.consumed_at.trim() ? e.consumed_at.trim() : null,
    stage: normalizeRemoteStageKind(e.stage),
    detail: normalizeRemoteStageDetail(e.detail),
    step_count: normalizeRemoteStepCount(e.step_count),
    stage_updated_at: typeof e.stage_updated_at === 'string' && e.stage_updated_at.trim() ? e.stage_updated_at.trim() : null,
  };
}

/** Does this `task_stage` observer event belong to the open conversation with `alias`? */
export function taskStageMatchesConversation(
  event: TaskStageEvent,
  alias: string,
  isShownTask?: (taskId: string) => boolean,
): boolean {
  if (event.to === alias) return true;
  return !!isShownTask?.(event.task_id);
}

/** Does this observer event mean the conversation with `alias` has something new to read?
 *  A reply from that agent, or a reply to one of the tasks this conversation shows (covers a
 *  reply sent under another session name, e.g. a renamed or chained replier). */
export function replyWakesConversation(event: HubTrafficEvent, alias: string, isShownTask?: (taskId: string) => boolean): boolean {
  if (event.type !== 'new_reply') return false;
  if (typeof event.from === 'string' && event.from === alias) return true;
  return typeof event.task_id === 'string' && !!event.task_id && !!isShownTask?.(event.task_id);
}

type Listener = (event: LogEvent) => void;
type Opener = typeof openNetworkEventStream;

const streams = new Map<string, { listeners: Set<Listener>; close: () => void }>();

const streamKey = (cfg: HubConfig, netId: string) => `${cfg.serverUrl}\u0000${cfg.token}\u0000${netId}`;

/** Subscribe to the network's traffic events. No network id → no stream (returns a no-op). */
export function subscribeHubTraffic(cfg: HubConfig, listener: Listener, open: Opener = openNetworkEventStream): () => void {
  const netId = cfg.networkId?.trim();
  if (!netId) return () => {};
  const key = streamKey(cfg, netId);
  let entry = streams.get(key);
  if (!entry) {
    const listeners = new Set<Listener>();
    const close = open(cfg, netId, {
      onEvent: (event) => { for (const l of [...listeners]) { try { l(event); } catch { /* one bad listener never stops the others */ } } },
      onState: () => {},
    });
    entry = { listeners, close };
    streams.set(key, entry);
  }
  const current = entry;
  current.listeners.add(listener);
  return () => {
    current.listeners.delete(listener);
    if (current.listeners.size === 0 && streams.get(key) === current) {
      streams.delete(key);
      current.close();
    }
  };
}

/** Test-only: how many shared streams are open. */
export const __openStreamCount = () => streams.size;

/**
 * Call `wake` when `alias` replies. Bursts (several replies / chained replies in one moment)
 * collapse into one read after `coalesceMs`.
 */
export function onConversationReply(
  cfg: HubConfig,
  alias: string,
  wake: () => void,
  opts: { coalesceMs?: number; open?: Opener; isShownTask?: (taskId: string) => boolean } = {},
): () => void {
  const coalesceMs = opts.coalesceMs ?? 50;
  let timer: ReturnType<typeof setTimeout> | null = null;
  const unsubscribe = subscribeHubTraffic(cfg, (event) => {
    if (!replyWakesConversation(event as HubTrafficEvent, alias, opts.isShownTask) || timer) return;
    timer = setTimeout(() => { timer = null; wake(); }, coalesceMs);
  }, opts.open);
  return () => {
    if (timer) clearTimeout(timer);
    timer = null;
    unsubscribe();
  };
}

/**
 * Subscribe to real-time `task_stage` metadata pushes for the open conversation on the
 * same shared `/events/network/:id` stream (zero extra connections).
 */
export function onConversationTaskStage(
  cfg: HubConfig,
  alias: string,
  onStage: (event: TaskStageEvent) => void,
  opts: { open?: Opener; isShownTask?: (taskId: string) => boolean } = {},
): () => void {
  return subscribeHubTraffic(cfg, (raw) => {
    const parsed = parseTaskStageEvent(raw);
    if (!parsed || !taskStageMatchesConversation(parsed, alias, opts.isShownTask)) return;
    onStage(parsed);
  }, opts.open);
}
