// #6646 (parent #6644) — Client-side CallTaskQueue multi-task state machine & incremental sync.
// Pure TypeScript (zero react-native imports); aligns 1:1 with Hub #6645 GET /api/nodes/:nodeId/call-queue.
import type { HubConfig, HubTask } from './api';
import { appFetch } from './app-fetch';
import type { CallTarget } from './call-tasks';
import { subscribeLocalIpcEvents, type LocalIpcEvent } from './local-ipc';
import {
  normalizeRemoteStageDetail, normalizeRemoteStageKind, normalizeRemoteStepCount,
  parseTaskStageEvent, subscribeHubTraffic, type RemoteTaskStageKind, type TaskStageEvent,
} from './reply-wake';
import { taskExecutionState, type TaskDiagnostic } from './task-execution';
import { parseHubTime } from './time';
import type { VoiceRealtimeDispatchedEvent } from './voice-realtime-client';

export const CALL_QUEUE_RECONCILE_INTERVAL_MS = 8_000;
const MAX_RECENT_TERMINAL = 5, MAX_TITLE_CHARS = 60, OPTIMISTIC_GRACE_MS = 10_000;
export type CallQueueStatus = 'working' | 'queued' | 'done' | 'error';
type TaskCompletion = 'done' | 'error' | 'cancelled';
export type CallQueueDirection = 'inbound' | 'outbound';
export type CallQueueViewMode = 'fullscreen' | 'bar';

export interface CallQueueItem {
  taskId: string; title: string; status: CallQueueStatus; rawStatus?: string;
  queuePosition: number | null; progress: number | null; stage: RemoteTaskStageKind | null;
  stageDetail: string | null; stepCount: number | null; stageLabel: string; stageUpdatedAtMs: number | null;
  direction: CallQueueDirection; targetNodeId: string | null; targetAlias: string; fromAlias: string | null;
  createdAtMs: number; startedAtMs: number | null; completedAtMs: number | null;
}
export interface CallQueueSummary {
  activeCount: number; workingCount: number; queuedCount: number; outboundCount: number; recentDoneCount: number;
}
export interface CallTaskQueueSnapshot {
  items: readonly CallQueueItem[]; summary: CallQueueSummary; viewMode: CallQueueViewMode;
  queueDrawerOpen: boolean; spotlightTaskId: string | null; endpointUnsupported: boolean;
  serverTimeMs: number | null; lastSyncedAtMs: number | null;
}
export interface HubCallQueueItem {
  task_id: string; title?: string | null; direction?: string | null; queue_state?: string | null;
  raw_status?: string | null; queue_position?: number | null; target_node_id?: string | null;
  target_alias?: string | null; from_alias?: string | null; created_at?: string | null;
  started_at?: string | null; completed_at?: string | null; stage?: string | null;
  stage_detail?: string | null; step_count?: number | null; stage_updated_at?: string | null; progress?: number | null;
}
export interface HubCallQueueResponse {
  ok: true; node_id?: string; node_alias?: string; server_time?: string;
  summary?: { active_count?: number; working_count?: number; queued_count?: number; outbound_active_count?: number; recent_done_count?: number };
  items?: HubCallQueueItem[];
}
export type CallQueueFetchResult = { ok: true; data: HubCallQueueResponse } | { ok: false; unsupported: boolean; status?: number };
export interface CallTaskQueueSources {
  fetchQueue?: (sinceIso: string, signal: AbortSignal) => Promise<CallQueueFetchResult>;
  subscribeHubEvents?: (h: { onTaskStage: (ev: TaskStageEvent) => void; onTaskCompleted: (taskId: string, status: TaskCompletion) => void }) => () => void;
  subscribeLocalIpc?: (onEvent: (ev: LocalIpcEvent) => void) => Promise<() => void> | (() => void);
}
export interface CallTaskQueueOptions {
  target: CallTarget; defaultViewMode?: CallQueueViewMode; reconcileIntervalMs?: number;
  now?: () => number; sources?: CallTaskQueueSources; onChange?: (snap: CallTaskQueueSnapshot) => void;
}

const API_FILES_MD_RE = /!?\[([^\]]*)\]\(\s*(?:https?:\/\/[^\s)]+)?\/api\/files\/[^\s)]+\s*\)/gi;
const API_FILES_BARE_RE = /(?:https?:\/\/\S+)?\/api\/files\/[A-Za-z0-9._~/?=&%-]+/gi;
const WRAPPER_HEADER_RE = /^[\s\S]*?收到来自\s+[^\n:：]{1,64}\s+的(?:任务|消息)\s*[:：]\s*/;
const BRACKET_TAG_RE = /^(?:\[[^\]\n]{1,48}\]\s*)+/;
const TERMINAL_OK = new Set(['replied', 'completed', 'done']);
const TERMINAL_ERR = new Set(['failed', 'cancelled', 'canceled', 'expired', 'timeout']);
const QUEUED_RAW = new Set(['queued', 'created', 'delivered', 'acked', 'pending']);
const isTerminal = (s: CallQueueStatus) => s === 'done' || s === 'error';
const str = (v: unknown) => (typeof v === 'string' && v.trim() ? v.trim() : null);
const parseMs = (raw?: string | null): number | null => { const s = str(raw), d = s ? parseHubTime(s) : null; return d && Number.isFinite(d.getTime()) ? d.getTime() : null; };

/** Strip protocol headers & bare `/api/files/<id>` paths to produce a clean <=60-char title. */
export function sanitizeCallTaskTitle(raw: string | null | undefined, fallback = '后台任务'): string {
  if (typeof raw !== 'string' || !raw.trim()) return fallback;
  const text = WRAPPER_HEADER_RE.test(raw.trim()) ? raw.trim().replace(WRAPPER_HEADER_RE, '').trim() : raw.trim();
  const line = text.split(/\r?\n/).map(l => l.trim()).find(Boolean) ?? '';
  const clean = line.replace(BRACKET_TAG_RE, '').replace(API_FILES_MD_RE, (_m, l: string) => l.trim())
    .replace(API_FILES_BARE_RE, '').replace(/\bfile:\/\/\S+/gi, '').replace(/\s+/g, ' ').trim();
  if (!clean) return fallback;
  const chars = Array.from(clean);
  return chars.length > MAX_TITLE_CHARS ? `${chars.slice(0, MAX_TITLE_CHARS - 1).join('').trimEnd()}…` : clean;
}

/** Map queue status + stage + step count to a human-readable stage label. */
export function formatCallStageLabel(i: { status: CallQueueStatus; stage: RemoteTaskStageKind | null; stepCount?: number | null; queuePosition?: number | null }): string {
  if (i.status === 'queued') return i.queuePosition && i.queuePosition > 0 ? `排队中 #${i.queuePosition}` : '排队中';
  if (i.status === 'done') return '已完成';
  if (i.status === 'error') return '执行失败';
  if (i.stage === 'starting') return '启动中';
  if (i.stage === 'thinking') return '思考中';
  if (i.stage === 'tool') return i.stepCount && i.stepCount > 0 ? `调用工具(${i.stepCount})` : '调用工具';
  return i.stage === 'responding' ? '生成回复' : '执行中';
}

function mapQueueState(rawState?: string | null, rawStatus?: string | null, startedAtMs?: number | null): CallQueueStatus {
  if (rawState === 'working' || rawState === 'queued' || rawState === 'done' || rawState === 'error') return rawState;
  const s = (rawStatus || '').trim().toLowerCase();
  return TERMINAL_OK.has(s) ? 'done' : TERMINAL_ERR.has(s) ? 'error' : (s === 'running' || startedAtMs != null) ? 'working' : QUEUED_RAW.has(s) ? 'queued' : 'working';
}

export function parseHubCallQueueItem(raw: HubCallQueueItem, nodeAlias: string, nowMs: number): CallQueueItem | null {
  const taskId = str(raw.task_id);
  if (!taskId) return null;
  const direction: CallQueueDirection = raw.direction === 'outbound' ? 'outbound' : 'inbound';
  const rawStarted = parseMs(raw.started_at), status = mapQueueState(raw.queue_state, raw.raw_status, rawStarted);
  const queuePosition = status === 'queued' && typeof raw.queue_position === 'number' && Number.isFinite(raw.queue_position) && raw.queue_position >= 1 ? Math.floor(raw.queue_position) : null;
  const stage = status === 'working' ? normalizeRemoteStageKind(raw.stage) : null, stepCount = normalizeRemoteStepCount(raw.step_count);
  const targetNodeId = str(raw.target_node_id), rawStatus = str(raw.raw_status) ?? undefined;
  return {
    taskId, title: sanitizeCallTaskTitle(raw.title), status, ...(rawStatus ? { rawStatus } : {}), queuePosition,
    progress: typeof raw.progress === 'number' && Number.isFinite(raw.progress) ? Math.max(0, Math.min(100, Math.round(raw.progress))) : null,
    stage, stageDetail: normalizeRemoteStageDetail(raw.stage_detail), stepCount,
    stageLabel: formatCallStageLabel({ status, stage, stepCount, queuePosition }), stageUpdatedAtMs: parseMs(raw.stage_updated_at),
    direction, targetNodeId, targetAlias: str(raw.target_alias) || (direction === 'outbound' ? targetNodeId || '目标节点' : nodeAlias || '本节点'),
    fromAlias: str(raw.from_alias), createdAtMs: parseMs(raw.created_at) ?? nowMs,
    startedAtMs: status === 'queued' ? null : rawStarted, completedAtMs: parseMs(raw.completed_at),
  };
}

/** Lightweight authenticated read for GET /api/nodes/:nodeId/call-queue?since=<ISO>. */
export async function fetchNodeCallQueue(
  cfg: HubConfig, nodeId: string, sinceIso?: string, opts?: { signal?: AbortSignal; fetchImpl?: typeof appFetch },
): Promise<CallQueueFetchResult> {
  if (!cfg.serverUrl || !cfg.token || !nodeId.trim()) return { ok: false, unsupported: false };
  const q = new URLSearchParams();
  if (sinceIso) q.set('since', sinceIso);
  if (cfg.networkId) q.set('network_id', cfg.networkId);
  const url = `${cfg.serverUrl.replace(/\/+$/, '')}/api/nodes/${encodeURIComponent(nodeId.trim())}/call-queue${q.size ? `?${q}` : ''}`;
  try {
    const res = await (opts?.fetchImpl ?? appFetch)(url, {
      method: 'GET', headers: { Authorization: `Bearer ${cfg.token}`, Accept: 'application/json' }, signal: opts?.signal,
    });
    if (res.status === 404 || res.status === 501) return { ok: false, unsupported: true, status: res.status };
    if (!res.ok) return { ok: false, unsupported: false, status: res.status };
    const ct = res.headers?.get?.('content-type') || '';
    if (ct && !ct.toLowerCase().includes('json')) return { ok: false, unsupported: true, status: res.status };
    const data = (await res.json().catch(() => null)) as HubCallQueueResponse | null;
    return data?.ok === true && Array.isArray(data.items) ? { ok: true, data } : { ok: false, unsupported: true, status: res.status };
  } catch { return { ok: false, unsupported: false }; }
}

/** Build live production sources (Hub call-queue + shared /events SSE + desktop Local IPC). */
export function createCallQueueSources(target: CallTarget): CallTaskQueueSources {
  const pinned: HubConfig = { ...target.cfg };
  return {
    fetchQueue: (sinceIso, signal) => fetchNodeCallQueue(pinned, target.nodeId, sinceIso, { signal }),
    subscribeHubEvents: ({ onTaskStage, onTaskCompleted }) => subscribeHubTraffic(pinned, raw => {
      const parsed = parseTaskStageEvent(raw);
      if (parsed) { onTaskStage(parsed); return; }
      const ev = raw as Record<string, unknown>, type = str(ev?.type), taskId = str(ev?.task_id);
      if (!taskId || !type) return;
      if (type === 'new_reply' || type === 'task_completed' || type === 'task_replied') onTaskCompleted(taskId, 'done');
      else if (type === 'task_failed') onTaskCompleted(taskId, 'error');
      else if (type === 'task_cancelled') onTaskCompleted(taskId, 'cancelled');
    }),
    subscribeLocalIpc: onEvent => subscribeLocalIpcEvents({ nodeId: target.nodeId, onEvent }),
  };
}

function sortAndTrimItems(map: Map<string, CallQueueItem>): CallQueueItem[] {
  const active: CallQueueItem[] = [], terminal: CallQueueItem[] = [];
  for (const item of map.values()) (isTerminal(item.status) ? terminal : active).push(item);
  active.sort((a, b) => ((a.status === 'working' ? 0 : 1) - (b.status === 'working' ? 0 : 1))
    || (a.status === 'queued' ? (a.queuePosition ?? 1e9) - (b.queuePosition ?? 1e9) : 0)
    || (a.direction !== b.direction ? (a.direction === 'inbound' ? -1 : 1) : a.createdAtMs - b.createdAtMs));
  terminal.sort((a, b) => (b.completedAtMs ?? b.createdAtMs) - (a.completedAtMs ?? a.createdAtMs));
  return [...active, ...terminal.slice(0, MAX_RECENT_TERMINAL)];
}
function summarize(items: readonly CallQueueItem[]): CallQueueSummary {
  let workingCount = 0, queuedCount = 0, outboundCount = 0, recentDoneCount = 0;
  for (const it of items) {
    if (it.status === 'working') { workingCount++; if (it.direction === 'outbound') outboundCount++; }
    else if (it.status === 'queued') { queuedCount++; if (it.direction === 'outbound') outboundCount++; }
    else recentDoneCount++;
  }
  return { activeCount: workingCount + queuedCount, workingCount, queuedCount, outboundCount, recentDoneCount };
}
function localPhaseToStage(phase: unknown): RemoteTaskStageKind | null {
  return phase === 'thinking' ? 'thinking' : phase === 'running_tool' ? 'tool' : phase === 'streaming' ? 'responding'
    : ['spawning', 'connecting', 'loading_session', 'setting_model', 'prompting'].includes(String(phase)) ? 'starting' : null;
}

export class CallTaskQueue {
  private readonly target: CallTarget; private readonly sources: CallTaskQueueSources;
  private readonly reconcileIntervalMs: number; private readonly now: () => number;
  private readonly listeners = new Set<(snap: CallTaskQueueSnapshot) => void>();
  private readonly items = new Map<string, CallQueueItem>(); private readonly optimisticUntil = new Map<string, number>();
  private viewMode: CallQueueViewMode; private queueDrawerOpen = false; private spotlightTaskId: string | null = null;
  private manualSpotlight = false; private endpointUnsupported = false;
  private serverTimeMs: number | null = null; private lastSyncedAtMs: number | null = null;
  private sinceIso = ''; private active = false; private syncPaused = false; private closed = false;
  private reconcileTimer?: ReturnType<typeof setTimeout>; private inFlight?: AbortController;
  private unsubHub?: () => void; private unsubIpc?: () => void; private snapshot!: CallTaskQueueSnapshot;

  constructor(opts: CallTaskQueueOptions) {
    this.target = opts.target; this.sources = opts.sources ?? {};
    this.reconcileIntervalMs = Math.max(500, opts.reconcileIntervalMs ?? CALL_QUEUE_RECONCILE_INTERVAL_MS);
    this.now = opts.now ?? (() => Date.now()); this.viewMode = opts.defaultViewMode ?? 'fullscreen';
    if (opts.onChange) this.listeners.add(opts.onChange);
    this.snapshot = this.makeSnapshot([]);
  }
  getSnapshot(): CallTaskQueueSnapshot { return this.snapshot; }
  subscribe(fn: (snap: CallTaskQueueSnapshot) => void): () => void { this.listeners.add(fn); return () => { this.listeners.delete(fn); }; }
  setViewMode(mode: CallQueueViewMode): void { if (!this.closed && this.viewMode !== mode) { this.viewMode = mode; this.emit(); } }
  setQueueDrawerOpen(open: boolean): void { if (!this.closed && this.queueDrawerOpen !== open) { this.queueDrawerOpen = open; this.emit(); } }
  setSpotlightTaskId(taskId: string | null): void {
    if (this.closed || (taskId && !this.items.has(taskId))) return;
    this.manualSpotlight = taskId !== null;
    if (this.spotlightTaskId !== taskId) { this.spotlightTaskId = taskId; this.emit(); }
  }
  stepSpotlight(delta: number): void {
    const list = this.snapshot.items;
    if (!this.closed && list.length && delta) this.setSpotlightTaskId(list[(Math.max(0, list.findIndex(i => i.taskId === this.spotlightTaskId)) + delta + list.length) % list.length].taskId);
  }
  start(callStartedAtMs?: number): void {
    if (this.closed || this.active) return;
    this.active = true; this.sinceIso = new Date(callStartedAtMs ?? this.now()).toISOString();
    this.unsubHub = this.sources.subscribeHubEvents?.({ onTaskStage: ev => this.ingestTaskStage(ev), onTaskCompleted: (id, s) => this.ingestTaskCompleted(id, s) });
    const sub = this.sources.subscribeLocalIpc?.(ev => this.ingestLocalIpcEvent(ev));
    if (typeof sub === 'function') this.unsubIpc = sub;
    else if (sub) void sub.then(off => { if (this.closed || !this.active) off(); else this.unsubIpc = off; }).catch(() => {});
    if (this.sources.fetchQueue && !this.endpointUnsupported) void this.reconcileNow(); else this.syncTimer();
  }
  setSyncPaused(paused: boolean): void {
    if (this.closed || this.syncPaused === paused) return;
    this.syncPaused = paused;
    if (paused) { this.clearTimer(); this.inFlight?.abort(); this.inFlight = undefined; } else this.syncTimer();
  }
  stop(): void { this.close(); }
  close(): void {
    if (this.closed) return;
    this.closed = true; this.active = false; this.clearTimer(); this.inFlight?.abort(); this.inFlight = undefined;
    try { this.unsubHub?.(); } catch { /* ignore */ }
    try { this.unsubIpc?.(); } catch { /* ignore */ }
    this.unsubHub = this.unsubIpc = undefined;
  }
  async reconcileNow(): Promise<void> {
    if (this.closed || !this.active || this.syncPaused || this.endpointUnsupported || !this.sources.fetchQueue || this.inFlight) return;
    this.clearTimer();
    const ctrl = this.inFlight = new AbortController();
    try {
      const res = await this.sources.fetchQueue(this.sinceIso, ctrl.signal);
      if (this.closed || ctrl.signal.aborted || this.inFlight !== ctrl) return;
      if (res.ok) this.ingestHubSnapshot(res.data);
      else if (res.unsupported) { this.endpointUnsupported = true; this.clearTimer(); this.emit(); }
    } finally { if (this.inFlight === ctrl) this.inFlight = undefined; this.syncTimer(); }
  }
  ingestHubSnapshot(data: HubCallQueueResponse): void {
    if (this.closed) return;
    const nowMs = this.now(), nodeAlias = str(data.node_alias) || this.target.alias || '本节点', seen = new Set<string>();
    let promoted: string | null = null;
    for (const raw of data.items ?? []) {
      const parsed = parseHubCallQueueItem(raw, nodeAlias, nowMs);
      if (!parsed) continue;
      seen.add(parsed.taskId);
      const prev = this.items.get(parsed.taskId);
      if (prev) {
        if (parsed.title === '后台任务' && prev.title !== '后台任务') parsed.title = prev.title;
        if (prev.status === 'working' && parsed.status === 'working' && prev.stageUpdatedAtMs != null && (parsed.stageUpdatedAtMs == null || prev.stageUpdatedAtMs > parsed.stageUpdatedAtMs)) {
          parsed.stage = prev.stage ?? parsed.stage; parsed.stageDetail = prev.stageDetail ?? parsed.stageDetail;
          parsed.stepCount = Math.max(prev.stepCount ?? 0, parsed.stepCount ?? 0) || null;
          parsed.stageUpdatedAtMs = prev.stageUpdatedAtMs; parsed.stageLabel = formatCallStageLabel(parsed);
        }
        if (prev.status !== 'working' && parsed.status === 'working') promoted = parsed.taskId;
      }
      this.items.set(parsed.taskId, parsed); this.optimisticUntil.delete(parsed.taskId);
    }
    for (const [id, it] of [...this.items]) if (!seen.has(id) && !isTerminal(it.status) && (this.optimisticUntil.get(id) ?? 0) <= nowMs) this.items.delete(id);
    this.serverTimeMs = parseMs(data.server_time) ?? this.serverTimeMs; this.lastSyncedAtMs = nowMs;
    this.commit(promoted, false);
  }
  ingestDispatched(ev: VoiceRealtimeDispatchedEvent, fallbackTitle?: string): void {
    if (this.closed || !ev.task_id) return;
    const nowMs = this.now(), queued = ev.status === 'queued', prev = this.items.get(ev.task_id);
    this.optimisticUntil.set(ev.task_id, nowMs + OPTIMISTIC_GRACE_MS);
    this.upsertItem(ev.task_id, {
      title: sanitizeCallTaskTitle(ev.summary || ev.task || fallbackTitle, prev?.title || '后台任务'),
      status: queued ? 'queued' : 'working', rawStatus: ev.status, stage: queued ? null : (prev?.stage ?? 'starting'),
      stageUpdatedAtMs: prev?.stageUpdatedAtMs ?? nowMs, direction: 'inbound', targetNodeId: ev.node_id || this.target.nodeId,
      targetAlias: (ev.alias || this.target.alias || '本节点').trim(), fromAlias: this.target.cfg.username ?? null,
      startedAtMs: queued ? null : (prev?.startedAtMs ?? nowMs), completedAtMs: null,
    }, true);
  }
  ingestLocalSubmit(taskId: string, text: string, queued: boolean): void {
    this.ingestDispatched({ task_id: taskId, task: text, summary: text, alias: this.target.alias, node_id: this.target.nodeId, status: queued ? 'queued' : 'delivered', idempotent_replay: false }, text);
  }
  ingestLocalTask(task: HubTask, diagnostic?: TaskDiagnostic | null): void {
    const taskId = str(task.task_id);
    if (this.closed || !taskId) return;
    const nowMs = this.now(), prev = this.items.get(taskId), exec = taskExecutionState(task, diagnostic);
    const consumedMs = parseMs(task.consumed_at) ?? parseMs(task.runtime_submitted_at);
    const status: CallQueueStatus = exec === 'finished' ? 'done' : exec === 'failed' || exec === 'ended' ? 'error' : exec === 'consumed' || consumedMs != null || task.status === 'running' ? 'working' : 'queued';
    const rawAhead = typeof task.queue_ahead === 'number' ? task.queue_ahead : task.queue?.waiting_ahead;
    this.upsertItem(taskId, {
      title: prev?.title && prev.title !== '后台任务' ? prev.title : sanitizeCallTaskTitle(task.content, prev?.title || '后台任务'),
      status, rawStatus: task.status, queuePosition: status === 'queued' && typeof rawAhead === 'number' && rawAhead >= 0 ? Math.floor(rawAhead) + 1 : undefined,
      stage: status === 'working' ? (normalizeRemoteStageKind(task.stage) ?? prev?.stage ?? null) : null,
      stepCount: normalizeRemoteStepCount(task.step_count) ?? prev?.stepCount ?? null,
      stageDetail: normalizeRemoteStageDetail(task.detail) ?? prev?.stageDetail ?? null,
      stageUpdatedAtMs: parseMs(task.stage_updated_at) ?? prev?.stageUpdatedAtMs ?? null,
      targetNodeId: task.to_node_id ?? prev?.targetNodeId ?? this.target.nodeId, targetAlias: (task.to_name || prev?.targetAlias || this.target.alias || '本节点').trim(),
      fromAlias: task.from_name ?? prev?.fromAlias ?? null, createdAtMs: parseMs(task.created_at) ?? prev?.createdAtMs ?? nowMs,
      startedAtMs: status === 'queued' ? null : (consumedMs ?? prev?.startedAtMs ?? null),
      completedAtMs: isTerminal(status) ? (parseMs(task.completed_at) ?? prev?.completedAtMs ?? nowMs) : null,
    }, false);
  }
  ingestTaskStage(ev: TaskStageEvent): void {
    if (this.closed || !ev.task_id) return;
    const prev = this.items.get(ev.task_id), isIn = ev.to === this.target.alias, isOut = ev.from === this.target.alias && !isIn;
    if ((!prev && !isIn && !isOut) || (prev && isTerminal(prev.status))) return;
    const nowMs = this.now(), evTs = parseMs(ev.stage_updated_at) ?? nowMs;
    if (prev?.stageUpdatedAtMs != null && evTs < prev.stageUpdatedAtMs && !TERMINAL_OK.has(ev.status) && !TERMINAL_ERR.has(ev.status)) return;
    const startedMs = parseMs(ev.consumed_at) ?? parseMs(ev.runtime_submitted_at);
    const status = mapQueueState(null, ev.status, startedMs ?? (ev.stage ? nowMs : null));
    const direction: CallQueueDirection = prev?.direction ?? (isOut ? 'outbound' : 'inbound');
    this.upsertItem(ev.task_id, {
      status, rawStatus: ev.status, queuePosition: status === 'queued' && ev.queue_ahead != null ? ev.queue_ahead + 1 : undefined,
      stage: status === 'working' ? (ev.stage ?? prev?.stage ?? null) : null,
      stepCount: ev.step_count != null ? Math.max(ev.step_count, prev?.stepCount ?? 0) : (prev?.stepCount ?? null),
      stageDetail: ev.detail ?? prev?.stageDetail ?? null, stageUpdatedAtMs: evTs, direction,
      targetNodeId: prev?.targetNodeId ?? (direction === 'inbound' ? this.target.nodeId : null),
      targetAlias: prev?.targetAlias ?? (ev.to || this.target.alias || '本节点'), fromAlias: prev?.fromAlias ?? (ev.from || null),
      startedAtMs: status === 'queued' ? null : (startedMs ?? prev?.startedAtMs ?? nowMs), completedAtMs: isTerminal(status) ? nowMs : null,
    }, false);
  }
  ingestTaskCompleted(taskId: string, status: TaskCompletion = 'done'): void {
    const prev = this.items.get(taskId);
    if (this.closed || !prev || isTerminal(prev.status)) return;
    const nowMs = this.now();
    this.upsertItem(taskId, {
      // The queue groups cancellations with errors. Preserve the reason until the next Hub snapshot.
      status: status === 'cancelled' ? 'error' : status,
      rawStatus: status === 'cancelled' ? 'cancelled' : undefined,
      queuePosition: null, stage: null, completedAtMs: nowMs, stageUpdatedAtMs: nowMs,
    }, false);
  }
  ingestLocalIpcEvent(ev: LocalIpcEvent): void {
    if (this.closed) return;
    const explicitId = str(ev.taskId) ?? str(ev.data.task_id);
    let item = explicitId ? this.items.get(explicitId) : undefined;
    if (!item && !explicitId) { const c = [...this.items.values()].filter(i => i.direction === 'inbound' && i.status === 'working'); if (c.length === 1) item = c[0]; }
    if (!item || isTerminal(item.status)) return;
    if (ev.kind === 'task_completed') { this.ingestTaskCompleted(item.taskId, ev.data.failed === true ? 'error' : 'done'); return; }
    let stage = item.stage, stepCount = item.stepCount, stageDetail = item.stageDetail;
    if (ev.kind === 'phase') { const m = localPhaseToStage(ev.data.phase); if (!m) return; stage = m; }
    else if (ev.kind === 'thinking') stage = 'thinking';
    else if (ev.kind === 'tool_start') { stage = 'tool'; stepCount = (stepCount ?? 0) + 1; stageDetail = normalizeRemoteStageDetail(ev.data.tool ?? ev.data.name ?? ev.data.label) ?? stageDetail; }
    else if (ev.kind === 'text_delta') stage = 'responding';
    else if (ev.kind !== 'tool_end') return;
    const ts = parseMs(ev.ts) ?? this.now();
    this.upsertItem(item.taskId, { status: 'working', queuePosition: null, stage, stepCount, stageDetail, stageUpdatedAtMs: Math.max(ts, item.stageUpdatedAtMs ?? 0), startedAtMs: item.startedAtMs ?? ts }, false);
  }
  private upsertItem(taskId: string, patch: Partial<CallQueueItem> & { status: CallQueueStatus }, forceFocus: boolean): void {
    const prev = this.items.get(taskId), nowMs = this.now(), status = patch.status;
    const queuePosition = status === 'queued' ? (patch.queuePosition ?? prev?.queuePosition ?? null) : null;
    const stage = status === 'working' ? (patch.stage !== undefined ? patch.stage : prev?.stage ?? null) : null;
    const stepCount = patch.stepCount !== undefined ? patch.stepCount : prev?.stepCount ?? null;
    this.items.set(taskId, {
      taskId, title: patch.title ?? prev?.title ?? '后台任务', status, ...(patch.rawStatus ?? prev?.rawStatus ? { rawStatus: patch.rawStatus ?? prev?.rawStatus } : {}),
      queuePosition, progress: patch.progress !== undefined ? patch.progress : prev?.progress ?? null,
      stage, stageDetail: patch.stageDetail !== undefined ? patch.stageDetail : prev?.stageDetail ?? null, stepCount,
      stageLabel: formatCallStageLabel({ status, stage, stepCount, queuePosition }),
      stageUpdatedAtMs: patch.stageUpdatedAtMs !== undefined ? patch.stageUpdatedAtMs : prev?.stageUpdatedAtMs ?? null,
      direction: patch.direction ?? prev?.direction ?? 'inbound', targetNodeId: patch.targetNodeId !== undefined ? patch.targetNodeId : prev?.targetNodeId ?? this.target.nodeId,
      targetAlias: patch.targetAlias ?? prev?.targetAlias ?? (this.target.alias || '本节点'), fromAlias: patch.fromAlias !== undefined ? patch.fromAlias : prev?.fromAlias ?? null,
      createdAtMs: patch.createdAtMs ?? prev?.createdAtMs ?? nowMs, startedAtMs: status === 'queued' ? null : (patch.startedAtMs !== undefined ? patch.startedAtMs : prev?.startedAtMs ?? null),
      completedAtMs: patch.completedAtMs !== undefined ? patch.completedAtMs : prev?.completedAtMs ?? null,
    });
    this.commit(forceFocus ? taskId : (prev?.status !== 'working' && status === 'working' ? taskId : null), forceFocus);
  }
  private commit(focusId: string | null, forceFocus: boolean): void {
    const ordered = sortAndTrimItems(this.items), ids = new Set(ordered.map(i => i.taskId));
    if (focusId && ids.has(focusId)) {
      const cur = this.spotlightTaskId ? this.items.get(this.spotlightTaskId) : undefined;
      if (forceFocus || !this.manualSpotlight || !cur || isTerminal(cur.status)) { this.spotlightTaskId = focusId; if (forceFocus) this.manualSpotlight = false; }
    }
    if (!this.spotlightTaskId || !ids.has(this.spotlightTaskId)) { this.spotlightTaskId = ordered[0]?.taskId ?? null; this.manualSpotlight = false; }
    this.emit(ordered); this.syncTimer();
  }
  private clearTimer(): void { if (this.reconcileTimer !== undefined) { clearTimeout(this.reconcileTimer); this.reconcileTimer = undefined; } }
  private syncTimer(): void {
    const run = !this.closed && this.active && !this.syncPaused && !this.endpointUnsupported && !!this.sources.fetchQueue && this.snapshot.summary.activeCount > 0;
    if (!run) { this.clearTimer(); return; }
    if (this.reconcileTimer !== undefined || this.inFlight) return;
    this.reconcileTimer = setTimeout(() => { this.reconcileTimer = undefined; void this.reconcileNow(); }, this.reconcileIntervalMs);
  }
  private makeSnapshot(items: CallQueueItem[]): CallTaskQueueSnapshot {
    return { items, summary: summarize(items), viewMode: this.viewMode, queueDrawerOpen: this.queueDrawerOpen, spotlightTaskId: this.spotlightTaskId, endpointUnsupported: this.endpointUnsupported, serverTimeMs: this.serverTimeMs, lastSyncedAtMs: this.lastSyncedAtMs };
  }
  private emit(ordered = sortAndTrimItems(this.items)): void {
    this.snapshot = this.makeSnapshot(ordered);
    for (const fn of [...this.listeners]) { try { fn(this.snapshot); } catch { /* isolate */ } }
  }
}

export interface CallQueueGroups {
  inboundActive: CallQueueItem[];
  outboundActive: CallQueueItem[];
  recentDone: CallQueueItem[];
}

export type CallQueueLayoutMode = 'spotlight' | 'phone_drawer' | 'split_board';

export function formatQueueClock(ms: number): string {
  const d = new Date(ms);
  if (!Number.isFinite(d.getTime())) return '--:--:--';
  const p = (n: number) => String(n).padStart(2, '0');
  return `${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}`;
}

export function formatQueueDuration(ms: number): string {
  const secs = Math.max(0, Math.floor(ms / 1000));
  const m = Math.floor(secs / 60), s = secs % 60;
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}

export function isCancelledCallTask(item: CallQueueItem): boolean {
  return item.status === 'error' && (item.rawStatus === 'cancelled' || item.rawStatus === 'canceled');
}

/** Keep the call surface free of raw tool output, file paths and repeated status labels. */
export function formatQueueActivity(item: CallQueueItem, lang: 'zh' | 'en' = 'zh', mode: 'full' | 'compact' = 'full'): string {
  const en = lang === 'en';
  let stage = '';
  if (item.status === 'working') {
    switch (item.stage) {
      case 'tool':
        if (!item.stepCount || item.stepCount < 1) stage = en ? 'Using tools' : '正在使用工具';
        else if (mode === 'compact' && !en) stage = `工具 ${item.stepCount} 次`;
        else stage = en ? `Tool calls: ${item.stepCount}` : `已调用工具 ${item.stepCount} 次`;
        break;
      case 'thinking': stage = en ? 'Thinking' : '正在分析'; break;
      case 'responding': stage = en ? 'Replying' : '正在回复'; break;
      case 'starting': stage = en ? 'Starting' : '正在启动'; break;
    }
  }
  return [stage, item.progress != null ? `${item.progress}%` : ''].filter(Boolean).join(' · ');
}

/** Never invent a start or a moving end time when a Hub omitted the real timestamp. */
export function formatQueueTiming(item: CallQueueItem, nowMs: number, lang: 'zh' | 'en' = 'zh'): string {
  if (isTerminal(item.status) && item.completedAtMs != null) {
    const end = item.completedAtMs;
    const base = item.startedAtMs ?? item.createdAtMs;
    const dur = formatQueueDuration(end - base);
    return lang === 'en' ? `${formatQueueClock(end)} done · ${dur}` : `${formatQueueClock(end)} 结束 · 用时 ${dur}`;
  }
  if (item.status === 'working' && item.startedAtMs != null) {
    const dur = formatQueueDuration(nowMs - item.startedAtMs);
    return lang === 'en' ? `${formatQueueClock(item.startedAtMs)} started · ${dur}` : `${formatQueueClock(item.startedAtMs)} 开始 · 已用 ${dur}`;
  }
  if (item.status !== 'queued') {
    const created = formatQueueClock(item.createdAtMs);
    return lang === 'en' ? `${created} created` : `${created} 创建`;
  }
  const wait = formatQueueDuration(nowMs - item.createdAtMs);
  return lang === 'en' ? `${formatQueueClock(item.createdAtMs)} queued · ${wait}` : `${formatQueueClock(item.createdAtMs)} 入队 · 已等 ${wait}`;
}

export function groupCallQueueItems(items: readonly CallQueueItem[]): CallQueueGroups {
  const inboundActive: CallQueueItem[] = [], outboundActive: CallQueueItem[] = [], recentDone: CallQueueItem[] = [];
  for (const it of items) {
    if (isTerminal(it.status)) recentDone.push(it);
    else if (it.direction === 'outbound') outboundActive.push(it);
    else inboundActive.push(it);
  }
  return { inboundActive, outboundActive, recentDone };
}

/** Only inbound active tasks expose per-task stop; outbound sub-tasks are strictly read-only. */
export function isInboundStoppable(item: CallQueueItem): boolean {
  return item.direction === 'inbound' && !isTerminal(item.status);
}

/** Decide fullscreen queue presentation: split 2-column board on desktop/landscape, flexible drawer on portrait phone. */
export function resolveCallQueueLayout(opts: {
  desktop: boolean; width: number; height: number; drawerOpen: boolean;
}): CallQueueLayoutMode {
  if (!opts.drawerOpen) return 'spotlight';
  const landscape = opts.width >= 540 && opts.height < 540 && opts.width > opts.height;
  return (opts.desktop && opts.width >= 720) || landscape ? 'split_board' : 'phone_drawer';
}
