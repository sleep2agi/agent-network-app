// The call owns exactly one pending action. The Hub owns the task after submit.
// A lost response triggers read-only reconciliation, never another send.
import type { HubConfig, HubTask, SendTaskResponse } from './api';
import { t } from './i18n';
import { parseHubTime } from './time';
import { type TaskDiagnostic, taskExecutionState } from './task-execution';
import { isDefiniteSendRejection } from './send-failure-reason';
import { spokenSummary } from './agent-call';

export type CallTarget = { cfg: HubConfig; alias: string; nodeId: string };
export type CallReceipt = {
  id: string;
  status: string;
  terminal: boolean;
  turnId?: string;
  threadId?: string;
  time?: string;
  result?: string;
};

export type CallTransport = {
  identify(): Promise<string | null>;
  requestId(): string;
  send(text: string, requestId: string, nodeId: string): Promise<SendTaskResponse>;
  inspect(id: string): Promise<{ task: HubTask | null; diagnostic: TaskDiagnostic | null }>;
  recent(): Promise<HubTask[]>;
  control?(command: {
    task_id: string; node_id: string; thread_id: string; turn_id: string;
    operation: 'interrupt' | 'steer'; text: string; request_id: string;
  }, signal: AbortSignal): Promise<'applied' | 'changed' | 'unknown'>;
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
    id: task.task_id!, status, terminal,
    result: summary || undefined,
    time: date && Number.isFinite(date.getTime()) ? date.toTimeString().slice(0, 5) : undefined,
    ...(state === 'consumed' && task.turn_id && task.thread_id ? { turnId: task.turn_id, threadId: task.thread_id } : {}),
  };
}

export type TaskEvents = {
  refresh(): void;
  receipt(row: CallReceipt, speak: boolean): void;
  issue(reason: 'declined' | 'changed' | 'uncertain' | 'noUpdate' | 'offline'): void;
};

export class CallTasks {
  private request?: string;
  private closed = false;
  private timer?: ReturnType<typeof setTimeout>;
  private checking = false;
  private submitting = false;
  private ask = false;
  private misses = 0;
  private receipt?: CallReceipt;
  private canControl = false;
  private controlling?: AbortController;

  constructor(private target: CallTarget, private net: CallTransport, private events: TaskEvents) {}
  get busy() { return !!this.request; }
  get current() { return this.receipt; }

  controls(target?: CallReceipt) {
    const task = this.receipt;
    return !!target && !this.closed && this.canControl && !!this.net.control && this.busy &&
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

  async submit(text: string): Promise<'sent' | 'rejected' | 'uncertain' | 'busy'> {
    if (this.closed || this.request || !text.trim()) return 'busy';
    const requestId = this.request = this.net.requestId();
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
      const ack = await this.net.send(text, requestId, node);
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
      this.receipt = { id: ack.task_id, status: t(ack.queued ? 'call.queued' : 'call.accepted'), terminal: false };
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
    if (this.checking) { this.ask ||= announce; return; }
    clearTimeout(this.timer);
    this.ask = announce;
    this.checking = true;
    try {
      const prior = this.receipt;
      const lookup = prior
        ? await this.net.inspect(prior.id)
        : { task: (await this.net.recent()).find(r => matchesRequest(r, id)), diagnostic: null };
      if (this.closed || this.request !== id) return;
      const task = lookup.task;
      if (!task || !ownTask(task, this.target, prior?.id || task.task_id || '') ||
        (task.meta_json && task.meta_json.includes('client_request_id') && !matchesRequest(task, id))) {
        throw Error('receipt_unverified');
      }
      const next = this.receipt = readReceipt(task, lookup.diagnostic);
      this.misses = 0;
      if (next.terminal) this.request = undefined;
      this.events.receipt(next, this.ask || next.terminal || !prior);
      if (next.terminal || !prior) this.events.refresh();
    } catch {
      if (this.closed || this.request !== id) return;
      this.misses++;
      if (this.ask || this.misses === 2) this.events.issue(this.receipt ? 'offline' : 'uncertain');
    } finally {
      this.checking = false;
      if (this.request === id && (this.receipt || this.misses < 5)) {
        this.schedule(Math.min(15000, 1600 * 2 ** this.misses));
      }
    }
  }
}
