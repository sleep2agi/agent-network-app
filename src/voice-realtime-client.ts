// 客户端 POST /api/voice/realtime SSE 实时通话流客户端（精确对齐 Hub server/src/voice-realtime.ts）。
// 支持 ReadableStream 逐块增量解析（兼容跨 chunk 拆行与 \r\n\r\n），并在不支持 ReadableStream
// 的环境自动回退 response.text() 完整解析；AbortSignal 触发时立即取消 reader 并停止事件回调。
//
// 🔴 安全红线：不打 console.*；绝不在错误对象或事件中透传 token / 原始响应体。

import type { HubConfig } from './api';
import { appFetch } from './app-fetch';

export const VOICE_REALTIME_MAX_TURNS = 12;
export const VOICE_REALTIME_MAX_TURN_CHARS = 600;
const SAFE_CLIENT_REQ_RE = /^[A-Za-z0-9._:-]{1,96}$/;

export type VoiceRealtimeTurn = {
  role: 'user' | 'assistant';
  text: string;
};

export type VoiceRealtimeDispatchMode = 'direct_async' | 'confirm_only';

export type VoiceRealtimeRequest = {
  networkId: string;
  alias: string;
  nodeId: string;
  text: string;
  clientRequestId?: string;
  turns?: readonly VoiceRealtimeTurn[];
  dispatchMode?: VoiceRealtimeDispatchMode;
};

export type VoiceRealtimeBody = {
  network_id: string;
  alias: string;
  node_id: string;
  text: string;
  client_request_id?: string;
  turns?: VoiceRealtimeTurn[];
  dispatch_mode?: VoiceRealtimeDispatchMode;
};

export type VoiceRealtimeSentenceEvent = { index: number; text: string };
export type VoiceRealtimeDispatchedEvent = {
  task_id: string;
  task: string;
  summary: string;
  alias: string;
  node_id: string;
  status: 'delivered' | 'queued';
  idempotent_replay: boolean;
  async?: boolean;
};
export type VoiceRealtimeBlockedEvent = { error: string };
export type VoiceRealtimeDoneEvent = {
  model: string;
  provider: string;
  sentences: number;
  dispatched: boolean;
  task_id?: string;
};
export type VoiceRealtimeErrorEvent = { error: string };

export type VoiceRealtimeHandlers = {
  onSentence?: (ev: VoiceRealtimeSentenceEvent) => void;
  onTaskDispatched?: (ev: VoiceRealtimeDispatchedEvent) => void;
  onDispatchBlocked?: (ev: VoiceRealtimeBlockedEvent) => void;
  onDone?: (ev: VoiceRealtimeDoneEvent) => void;
  onError?: (ev: VoiceRealtimeErrorEvent) => void;
};

export class VoiceRealtimeError extends Error {
  readonly fallbackRecommended: boolean;
  constructor(public readonly code: string, public readonly status = 0) {
    super(status ? `${code} (${status})` : code);
    this.name = 'VoiceRealtimeError';
    this.fallbackRecommended =
      status === 404 || status === 405 || status === 501 || status === 503 ||
      code === 'realtime_model_unconfigured' || code === 'provider_unavailable' || code === 'unsupported';
  }
}

export type VoiceRealtimeFetchResponse = {
  status: number;
  headers: { get(name: string): string | null };
  body?: { getReader(): { read(): Promise<{ value?: Uint8Array; done: boolean }>; cancel(): Promise<unknown> } } | null;
  json(): Promise<unknown>;
  text(): Promise<string>;
};

export type VoiceRealtimeFetch = (
  url: string,
  init: { method: string; headers: Record<string, string>; body: string; signal?: AbortSignal },
) => Promise<VoiceRealtimeFetchResponse>;

const defaultFetch: VoiceRealtimeFetch = (url, init) => appFetch(url, init as RequestInit) as Promise<VoiceRealtimeFetchResponse>;

/** 构造严格符合 Hub /api/voice/realtime 约束的请求体（最多最近 12 轮，每轮 <= 600 字）。 */
export function buildVoiceRealtimeBody(req: VoiceRealtimeRequest): VoiceRealtimeBody {
  const body: VoiceRealtimeBody = {
    network_id: req.networkId.trim(),
    alias: req.alias.trim(),
    node_id: req.nodeId.trim(),
    text: req.text.trim(),
  };
  const reqId = (req.clientRequestId || '').trim();
  if (reqId && SAFE_CLIENT_REQ_RE.test(reqId)) body.client_request_id = reqId;
  if (req.dispatchMode === 'direct_async' || req.dispatchMode === 'confirm_only') {
    body.dispatch_mode = req.dispatchMode;
  }
  if (req.turns && req.turns.length > 0) {
    const cleaned: VoiceRealtimeTurn[] = [];
    for (const turn of req.turns) {
      if (turn.role !== 'user' && turn.role !== 'assistant') continue;
      const trimmed = (turn.text || '').trim();
      if (!trimmed) continue;
      cleaned.push({ role: turn.role, text: trimmed.slice(0, VOICE_REALTIME_MAX_TURN_CHARS) });
    }
    if (cleaned.length > 0) body.turns = cleaned.slice(-VOICE_REALTIME_MAX_TURNS);
  }
  return body;
}

export type ParsedSseFrame = { event: string; data: string };

/** 有状态 SSE 增量帧解析器：支持任意跨 chunk 拆行、\r\n 与 \n、多行 data: 拼接及 EOF 刷尾。 */
export function createSseFrameParser(onFrame: (frame: ParsedSseFrame) => void) {
  let buf = '';
  let eventName = 'message';
  let dataLines: string[] = [];

  function flushEvent() {
    if (!dataLines.length) { eventName = 'message'; return; }
    const frame: ParsedSseFrame = { event: eventName || 'message', data: dataLines.join('\n') };
    eventName = 'message';
    dataLines = [];
    onFrame(frame);
  }

  function processLine(raw: string) {
    const line = raw.endsWith('\r') ? raw.slice(0, -1) : raw;
    if (line === '') { flushEvent(); return; }
    if (line.startsWith(':')) return;
    const colon = line.indexOf(':');
    const field = colon === -1 ? line : line.slice(0, colon);
    let value = colon === -1 ? '' : line.slice(colon + 1);
    if (value.startsWith(' ')) value = value.slice(1);
    if (field === 'event') eventName = value.trim() || 'message';
    else if (field === 'data') dataLines.push(value);
  }

  return {
    push(chunk: string) {
      buf += chunk;
      let idx = buf.indexOf('\n');
      while (idx !== -1) {
        processLine(buf.slice(0, idx));
        buf = buf.slice(idx + 1);
        idx = buf.indexOf('\n');
      }
    },
    finish() {
      if (buf.length > 0) { processLine(buf); buf = ''; }
      flushEvent();
    },
  };
}

function dispatchSseFrame(frame: ParsedSseFrame, handlers: VoiceRealtimeHandlers): VoiceRealtimeDoneEvent | null {
  let parsed: unknown;
  try { parsed = JSON.parse(frame.data); } catch { return null; }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return null;
  const rec = parsed as Record<string, unknown>;
  switch (frame.event) {
    case 'sentence':
      if (typeof rec.index === 'number' && typeof rec.text === 'string' && rec.text.trim()) {
        handlers.onSentence?.({ index: rec.index, text: rec.text.trim() });
      }
      return null;
    case 'task_dispatched':
      if (typeof rec.task_id === 'string' && typeof rec.alias === 'string' && typeof rec.node_id === 'string') {
        handlers.onTaskDispatched?.({
          task_id: rec.task_id,
          task: typeof rec.task === 'string' ? rec.task : '',
          summary: typeof rec.summary === 'string' ? rec.summary : '',
          alias: rec.alias,
          node_id: rec.node_id,
          status: rec.status === 'delivered' ? 'delivered' : 'queued',
          idempotent_replay: rec.idempotent_replay === true,
          ...(typeof rec.async === 'boolean' ? { async: rec.async } : {}),
        });
      }
      return null;
    case 'dispatch_blocked':
      handlers.onDispatchBlocked?.({ error: typeof rec.error === 'string' ? rec.error : 'dispatch_blocked' });
      return null;
    case 'done': {
      const ev: VoiceRealtimeDoneEvent = {
        model: typeof rec.model === 'string' ? rec.model : '',
        provider: typeof rec.provider === 'string' ? rec.provider : '',
        sentences: typeof rec.sentences === 'number' ? rec.sentences : 0,
        dispatched: rec.dispatched === true,
        ...(typeof rec.task_id === 'string' ? { task_id: rec.task_id } : {}),
      };
      handlers.onDone?.(ev);
      return ev;
    }
    case 'error':
      handlers.onError?.({ error: typeof rec.error === 'string' ? rec.error : 'stream_failed' });
      return null;
    default:
      return null;
  }
}

function mapHttpError(status: number, body: unknown): VoiceRealtimeError {
  const errCode = body && typeof body === 'object' && typeof (body as Record<string, unknown>).error === 'string'
    ? (body as Record<string, string>).error
    : '';
  if (errCode) return new VoiceRealtimeError(errCode, status);
  if (status === 404 || status === 405 || status === 501) return new VoiceRealtimeError('unsupported', status);
  if (status === 503) return new VoiceRealtimeError('realtime_model_unconfigured', status);
  if (status === 429) return new VoiceRealtimeError('rate_limited', status);
  if (status === 401 || status === 403) return new VoiceRealtimeError('permission_denied', status);
  return new VoiceRealtimeError(`http_${status}`, status);
}

/** 发起 POST /api/voice/realtime SSE 流式对答，逐句回调；遇非 200 抛结构化 VoiceRealtimeError。 */
export async function streamVoiceRealtime(
  cfg: HubConfig,
  req: VoiceRealtimeRequest,
  handlers: VoiceRealtimeHandlers,
  opts: { signal?: AbortSignal; fetchImpl?: VoiceRealtimeFetch } = {},
): Promise<VoiceRealtimeDoneEvent | null> {
  if (!cfg.serverUrl || !cfg.token) throw new VoiceRealtimeError('permission_denied', 401);
  if (opts.signal?.aborted) return null;
  const url = `${cfg.serverUrl.replace(/\/+$/, '')}/api/voice/realtime`;
  const fetchImpl = opts.fetchImpl ?? defaultFetch;
  const payload = buildVoiceRealtimeBody(req);
  if (!payload.network_id || !payload.alias || !payload.node_id || !payload.text) {
    throw new VoiceRealtimeError('invalid_input', 400);
  }

  let res: VoiceRealtimeFetchResponse;
  try {
    res = await fetchImpl(url, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${cfg.token}`,
        'Content-Type': 'application/json',
        Accept: 'text/event-stream',
      },
      body: JSON.stringify(payload),
      signal: opts.signal,
    });
  } catch {
    if (opts.signal?.aborted) return null;
    throw new VoiceRealtimeError('network', 0);
  }

  if (opts.signal?.aborted) return null;
  if (res.status !== 200) {
    const errBody = await res.json().catch(() => null);
    throw mapHttpError(res.status, errBody);
  }

  let doneEvent: VoiceRealtimeDoneEvent | null = null;
  const parser = createSseFrameParser(frame => {
    if (opts.signal?.aborted) return;
    const maybeDone = dispatchSseFrame(frame, handlers);
    if (maybeDone) doneEvent = maybeDone;
  });

  const reader = res.body && typeof res.body.getReader === 'function' ? res.body.getReader() : null;
  if (!reader) {
    const text = await res.text();
    if (opts.signal?.aborted) return null;
    parser.push(text);
    parser.finish();
    return doneEvent;
  }

  const decoder = new TextDecoder();
  const onAbort = () => { void reader.cancel().catch(() => {}); };
  opts.signal?.addEventListener('abort', onAbort, { once: true });
  try {
    for (;;) {
      if (opts.signal?.aborted) break;
      const { value, done } = await reader.read();
      if (done) break;
      if (opts.signal?.aborted) break;
      if (value && value.byteLength > 0) parser.push(decoder.decode(value, { stream: true }));
    }
    if (!opts.signal?.aborted) {
      const tail = decoder.decode();
      if (tail) parser.push(tail);
      parser.finish();
    }
  } catch {
    if (!opts.signal?.aborted) throw new VoiceRealtimeError('stream_failed', 200);
  } finally {
    opts.signal?.removeEventListener('abort', onAbort);
    void reader.cancel().catch(() => {});
  }
  return opts.signal?.aborted ? null : doneEvent;
}
