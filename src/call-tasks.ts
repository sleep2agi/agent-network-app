// Each utterance has its own receipt. The Hub owns the task after submit.
// A lost response triggers read-only reconciliation, never another send.
import type { HubConfig, HubTask, SendTaskResponse, TaskAttachment } from './api';
import { t } from './i18n';
import type { VoiceProgress } from './grok-realtime';
import { parseHubTime } from './time';
import { type TaskDiagnostic, taskExecutionState } from './task-execution';
import { isDefiniteSendRejection } from './send-failure-reason';
import { callDelivery, spokenSummary, type CallDelivery } from './agent-call';
import type {
  VoiceRealtimeDispatchMode,
  VoiceRealtimeDispatchedAttachment,
  VoiceRealtimeDispatchedEvent,
  VoiceRealtimeDoneEvent,
  VoiceRealtimeHandlers,
  VoiceRealtimeTurn,
  VoiceRealtimeVisionFrame,
} from './voice-realtime-client';

const MAX_BACKGROUND_TASKS = 6;

export type CallTarget = { cfg: HubConfig; alias: string; nodeId: string };
export type CallReceipt = {
  id: string;
  status: string;
  terminal: boolean;
  delivery?: CallDelivery;
  turnId?: string;
  threadId?: string;
  time?: string;
  result?: string;
  attachments?: VoiceRealtimeDispatchedAttachment[];
};

export type CallRealtimeRequest = {
  text: string;
  requestId: string;
  nodeId: string;
  turns: readonly VoiceRealtimeTurn[];
  dispatchMode?: VoiceRealtimeDispatchMode;
  visionFrame?: VoiceRealtimeVisionFrame;
};

export type CallTransport = {
  identify(): Promise<string | null>;
  requestId(): string;
  send(text: string, requestId: string, nodeId: string, attachments?: TaskAttachment[]): Promise<SendTaskResponse>;
  inspect(id: string): Promise<{ task: HubTask | null; diagnostic: TaskDiagnostic | null }>;
  recent(): Promise<HubTask[]>;
  control?(command: {
    task_id: string; node_id: string; thread_id: string; turn_id: string;
    operation: 'interrupt' | 'steer'; text: string; request_id: string;
  }, signal: AbortSignal): Promise<'applied' | 'changed' | 'unknown'>;
  canRealtime?(): boolean;
  canHubVision?(): boolean;
  realtime?(
    req: CallRealtimeRequest,
    handlers: VoiceRealtimeHandlers,
    signal: AbortSignal,
  ): Promise<VoiceRealtimeDoneEvent | null>;
};

export function ownTask(row: HubTask, target: CallTarget, id: string): boolean {
  return !!id && !!target.nodeId && row.task_id === id &&
    !!target.cfg.networkId && row.network_id === target.cfg.networkId &&
    row.to_node_id === target.nodeId && row.to_name === target.alias &&
    !!row.from_name && (!target.cfg.username || row.from_name === target.cfg.username) && !row.from_node_id;
}

function matchesRequest(row: HubTask, id: string) {
  try { return !!row.meta_json && JSON.parse(row.meta_json)?.client_request_id === id; }
  catch { return false; }
}

export function readReceipt(task: HubTask, diagnostic: TaskDiagnostic | null): CallReceipt {
  const state = taskExecutionState(task, diagnostic);
  const terminal = ['finished', 'failed', 'ended'].includes(state);
  const stage = task.stage;
  const current = !terminal && ['consumed', 'submitted', 'received'].includes(state);
  const step = current && stage && ['starting', 'thinking', 'tool', 'responding'].includes(stage)
    ? t('call.stage.' + stage) : null;
  // agent-node prepends "[alias] ". Only unwrap that exact, verified sender.
  // Keep the original chat and scan the entire remaining text before speech.
  const reply = task.result || task.reply || '';
  const prefix = task.to_name ? `[${task.to_name}] ` : '';
  const body = typeof reply === 'string' && prefix && reply.startsWith(prefix) ? reply.slice(prefix.length) : reply;
  const summary = state === 'finished' ? spokenSummary(body) : '';
  const status = step || t('call.task.' + state);
  const time = task.completed_at || task.stage_updated_at || task.consumed_at || task.runtime_submitted_at || task.created_at;
  const date = time && parseHubTime(time);
  return {
    id: task.task_id!, status: task.status === 'queued' && !terminal ? t('call.queued') : status, terminal,
    delivery: callDelivery(task, diagnostic),
    result: summary || undefined,
    time: date && Number.isFinite(date.getTime()) ? date.toTimeString().slice(0, 5) : undefined,
    ...(state === 'consumed' && task.turn_id && task.thread_id ? { turnId: task.turn_id, threadId: task.thread_id } : {}),
  };
}

export type TaskEvents = {
  refresh(): void;
  posting?(): void;
  earlierReply?(text: string): void;
  receipt(row: CallReceipt, speak: boolean): void;
  issue(reason: 'declined' | 'changed' | 'uncertain' | 'noUpdate' | 'offline'): void;
};

export class CallTasks {
  private active = new Set<CallRequest>();
  private bgTasks = new Map<string, CallRequest>();
  private latest?: CallRequest;
  private closed = false;

  constructor(private target: CallTarget, private net: CallTransport, private events: TaskEvents) {}
  get busy() { return this.active.size > 0; }
  get backgroundCount() { return this.bgTasks.size; }
  get current() { return this.latest?.current; }
  // The provider may ask about this call's latest task. Never send an ID,
  // recipient, arbitrary phase string, reply text or a stale progress guess.
  async voiceProgress(): Promise<VoiceProgress> {
    const request = this.latest;
    if (!request) return 'none';
    await request.check(false);
    return !this.closed && this.latest === request ? request.progress : 'unconfirmed';
  }

  controls(target?: CallReceipt) { return this.latest?.controls(target) ?? false; }
  control(target: CallReceipt, op: 'steer' | 'interrupt', text = '') {
    return this.latest?.control(target, op, text) ?? Promise.resolve('changed' as const);
  }

  private createRequest(bgTaskId?: string): CallRequest {
    const request: CallRequest = new CallRequest(this.target, this.net, {
      refresh: this.events.refresh,
      posting: () => { if (this.latest === request) this.events.posting?.(); },
      issue: reason => { if (this.latest === request) this.events.issue(reason); },
      receipt: (row, speak) => {
        if (row.terminal) {
          this.active.delete(request);
          if (bgTaskId && this.bgTasks.get(bgTaskId) === request) this.bgTasks.delete(bgTaskId);
        }
        if (this.latest === request) this.events.receipt(row, speak);
        else if (row.terminal && row.result) this.events.earlierReply?.(row.result);
      },
    });
    this.latest = request;
    this.active.add(request);
    if (bgTaskId) this.bgTasks.set(bgTaskId, request);
    return request;
  }

  async submit(text: string, attachments?: TaskAttachment[]) {
    if (this.closed || !text.trim() || [...this.active].some(r => r.unconfirmed === text)) return 'busy' as const;
    // Late receipts may refresh chat and read the reply, but cannot replace
    // the visible task, steer a different turn or change the hangup target.
    const request = this.createRequest();
    const result = await request.submit(text, attachments);
    if (result === 'rejected') this.active.delete(request);
    return result;
  }

  trackDispatched(ev: VoiceRealtimeDispatchedEvent, requestId?: string): boolean {
    if (this.closed || !ev.task_id) return false;
    if (ev.node_id && ev.node_id !== this.target.nodeId) return false;
    if (ev.alias && ev.alias !== this.target.alias) return false;
    const existing = this.bgTasks.get(ev.task_id) ?? [...this.active].find(r => r.current?.id === ev.task_id);
    if (existing) {
      this.events.refresh();
      void existing.check(false);
      return true;
    }
    while (this.bgTasks.size >= MAX_BACKGROUND_TASKS) {
      const oldestId = this.bgTasks.keys().next().value;
      if (!oldestId) break;
      const oldest = this.bgTasks.get(oldestId);
      this.bgTasks.delete(oldestId);
      if (oldest) {
        this.active.delete(oldest);
        oldest.close();
      }
    }
    this.createRequest(ev.task_id).attachDispatched(ev, requestId || this.net.requestId());
    return true;
  }

  async check(announce = true) {
    if (this.closed) return;
    if (!this.latest) { if (announce) this.events.issue('noUpdate'); return; }
    await Promise.all([...new Set([...this.active, this.latest])].map(r => r.check(announce && r === this.latest)));
  }

  close() {
    this.closed = true;
    for (const request of this.active) request.close();
    for (const request of this.bgTasks.values()) request.close();
    this.active.clear();
    this.bgTasks.clear();
    this.latest?.close();
  }
}

class CallRequest {
  unconfirmed?: string;
  private request?: string;
  private closed = false;
  private timer?: ReturnType<typeof setTimeout>;
  private reading?: Promise<void>;
  progress: VoiceProgress = 'unconfirmed';
  private submitting = false;
  private ask = false;
  private misses = 0;
  private receipt?: CallReceipt;
  private canControl = false;
  private allowReplay = false;
  private controlling?: AbortController;

  constructor(private target: CallTarget, private net: CallTransport, private events: TaskEvents) {}
  get busy() { return !!this.request; }
  get current() { return this.receipt; }

  controls(target?: CallReceipt) {
    const task = this.receipt;
    return !!target && !this.closed && !this.controlling && this.canControl && !!this.net.control && this.busy &&
      !!target.turnId && !!target.threadId && !!task && !task.terminal &&
      target.id === task.id && task.turnId === target.turnId && task.threadId === target.threadId;
  }

  async control(target: CallReceipt, operation: 'steer' | 'interrupt', text = '') {
    if (this.controlling || !this.controls(target) || !this.net.control ||
      !target.threadId || !target.turnId || text.length > 1200) return 'changed';
    const ctl = this.controlling = new AbortController();
    try {
      const result = await this.net.control({
        request_id: this.net.requestId(), task_id: target.id, node_id: this.target.nodeId,
        thread_id: target.threadId, turn_id: target.turnId, operation, text,
      }, ctl.signal);
      return result;
    } catch { return 'unknown'; }
    finally { this.controlling = undefined; }
  }

  close() {
    this.closed = true;
    this.controlling?.abort();
    clearTimeout(this.timer);
  }

  async submit(text: string, attachments?: TaskAttachment[]): Promise<'sent' | 'rejected' | 'uncertain' | 'busy'> {
    if (this.closed || this.request || !text.trim()) return 'busy';
    const requestId = this.request = this.net.requestId();
    this.unconfirmed = text;
    this.receipt = undefined;
    this.submitting = true;
    this.canControl = false;
    this.misses = 0;
    let posted = false;
    try {
      const node = await this.net.identify();
      if (this.closed) return 'rejected';
      if (!node || node !== this.target.nodeId) {
        this.request = undefined;
        this.events.issue('changed');
        return 'rejected';
      }
      posted = true;
      this.events.posting?.();
      const ack = await this.net.send(text, requestId, node, attachments);
      if (this.closed) return 'sent';
      const to = ack.actual_to;
      if (to && (to.alias !== this.target.alias || (to.to_node_id && to.to_node_id !== node)
        || (to.network_id && to.network_id !== this.target.cfg.networkId))) {
        this.events.issue('uncertain');
        this.events.refresh();
        this.schedule(1000);
        return 'uncertain';
      }
      if (!ack.ok || !ack.task_id) throw Error('no_receipt');
      this.canControl = ack.voice_control_v1 === true;
      this.unconfirmed = undefined;
      this.receipt = {
        id: ack.task_id,
        status: t(ack.queued ? 'call.queued' : 'call.accepted'),
        delivery: ack.queued ? 'queued' : 'submitted',
        terminal: false,
        ...(attachments?.length
          ? {
              attachments: attachments
                .filter(a => typeof a.file_id === 'string' && a.file_id.trim())
                .map(a => ({
                  type: 'file' as const,
                  file_id: a.file_id!,
                  ...(a.name ? { name: a.name } : {}),
                  ...(a.mime ? { mime: a.mime } : {}),
                  ...(typeof a.size === 'number' ? { size: a.size } : {}),
                })),
            }
          : {}),
      };
      this.events.receipt(this.receipt, true);
      this.events.refresh();
      this.schedule(550);
      return 'sent';
    } catch (error) {
      if (this.closed) return 'rejected';
      if (!posted || isDefiniteSendRejection(error)) {
        this.request = undefined;
        this.events.issue(posted ? 'declined' : 'offline');
        return 'rejected';
      }
      this.events.issue('uncertain');
      this.events.refresh();
      this.schedule(1000);
      return 'uncertain';
    } finally {
      this.submitting = false;
    }
  }

  attachDispatched(ev: VoiceRealtimeDispatchedEvent, requestId: string) {
    if (this.closed) return;
    this.request = requestId;
    this.unconfirmed = undefined;
    this.canControl = ev.voice_control_v1 === true && ev.idempotent_replay !== true;
    this.allowReplay = ev.idempotent_replay === true;
    this.misses = 0;
    const queued = ev.status === 'queued';
    this.receipt = {
      id: ev.task_id,
      status: t(queued ? 'call.queued' : 'call.accepted'),
      delivery: queued ? 'queued' : 'submitted',
      terminal: false,
      ...(ev.attachments?.length ? { attachments: ev.attachments } : {}),
    };
    this.events.receipt(this.receipt, false);
    this.events.refresh();
    this.schedule(550);
  }

  private schedule(ms: number) {
    clearTimeout(this.timer);
    if (!this.closed && this.request) this.timer = setTimeout(() => void this.check(false), ms);
  }

  async check(announce = true) {
    // Wait for the send response or its deadline before reconciling. A delayed
    // acknowledgement must not overwrite a terminal result or a new request.
    if (this.closed || this.submitting) return;
    const id = this.request;
    if (!id) {
      if (this.receipt && announce) this.events.receipt(this.receipt, true);
      else if (announce) this.events.issue('noUpdate');
      return;
    }
    if (this.reading) { this.ask ||= announce; return this.reading; }
    clearTimeout(this.timer);
    this.ask = announce;
    this.reading = this.read(id);
    try { await this.reading; }
    finally { this.reading = undefined; }
  }

  private async read(id: string) {
    try {
      const prior = this.receipt;
      const lookup = prior
        ? await this.net.inspect(prior.id)
        : { task: (await this.net.recent()).find(r => matchesRequest(r, id)), diagnostic: null };
      if (this.closed || this.request !== id) return;
      const task = lookup.task;
      if (!task || !ownTask(task, this.target, prior?.id || task.task_id || '') ||
        (!this.allowReplay && task.meta_json && task.meta_json.includes('client_request_id') && !matchesRequest(task, id))) {
        throw Error('receipt_unverified');
      }
      const next = this.receipt = readReceipt(task, lookup.diagnostic);
      switch (taskExecutionState(task, lookup.diagnostic)) {
        case 'finished': this.progress = 'completed'; break;
        case 'ended': this.progress = 'stopped'; break;
        case 'failed': this.progress = 'failed'; break;
        case 'consumed':
          this.progress = task.stage === 'starting' ? 'starting' : task.stage === 'thinking' ? 'analyzing'
            : task.stage === 'tool' ? 'using_tools' : task.stage === 'responding' ? 'responding' : 'working';
          break;
        case 'submitted': case 'received': this.progress = 'submitted'; break;
        default: this.progress = 'unconfirmed';
      }
      if (!next.terminal && next.delivery === 'queued') this.progress = 'queued';
      this.unconfirmed = undefined;
      this.misses = 0;
      if (next.terminal) this.request = undefined;
      this.events.receipt(next, this.ask || next.terminal || !prior);
      if (next.terminal || !prior) this.events.refresh();
    } catch {
      if (this.closed || this.request !== id) return;
      this.progress = 'unconfirmed';
      this.misses++;
      if (this.ask || this.misses === 2) this.events.issue(this.receipt ? 'offline' : 'uncertain');
    } finally {
      if (this.request === id && (this.receipt || this.misses < 5)) {
        this.schedule(Math.min(15000, 1600 * 2 ** this.misses));
      }
    }
  }
}
