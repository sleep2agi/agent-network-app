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

export type VoiceRealtimeVisionMime = 'image/webp' | 'image/jpeg' | 'image/png';
export type VoiceRealtimeVisionSource = 'screen' | 'window' | 'camera';

export type VoiceRealtimeVisionFrame = {
  mime: VoiceRealtimeVisionMime;
  data_base64?: string;
  file_id?: string;
  source?: VoiceRealtimeVisionSource;
  width?: number;
  height?: number;
};

export type VoiceRealtimeDispatchedAttachment = {
  type?: 'file';
  file_id: string;
  name?: string;
  mime?: string;
  size?: number;
};

export type VoiceRealtimeRequest = {
  networkId: string;
  alias: string;
  nodeId: string;
  text: string;
  clientRequestId?: string;
  turns?: readonly VoiceRealtimeTurn[];
  dispatchMode?: VoiceRealtimeDispatchMode;
  visionFrame?: VoiceRealtimeVisionFrame;
};

export type VoiceRealtimeBody = {
  network_id: string;
  alias: string;
  node_id: string;
  text: string;
  client_request_id?: string;
  turns?: VoiceRealtimeTurn[];
  dispatch_mode?: VoiceRealtimeDispatchMode;
  vision_frame?: VoiceRealtimeVisionFrame;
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
  voice_control_v1?: boolean;
  attachments?: VoiceRealtimeDispatchedAttachment[];
};
export type VoiceRealtimeVisionFallbackEvent = {
  reason: string;
  degraded_to_text: boolean;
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
  onVisionFallback?: (ev: VoiceRealtimeVisionFallbackEvent) => void;
  onDispatchBlocked?: (ev: VoiceRealtimeBlockedEvent) => void;
  onDone?: (ev: VoiceRealtimeDoneEvent) => void;
  onError?: (ev: VoiceRealtimeErrorEvent) => void;
};

export class VoiceRealtimeError extends Error {
  readonly fallbackRecommended: boolean;
  readonly visionRetryable: boolean;
  constructor(public readonly code: string, public readonly status = 0) {
    super(status ? `${code} (${status})` : code);
    this.name = 'VoiceRealtimeError';
    this.fallbackRecommended =
      status === 404 || status === 405 || status === 501 || status === 503 ||
      code === 'realtime_model_unconfigured' || code === 'provider_unavailable' || code === 'unsupported';
    this.visionRetryable =
      status === 413 ||
      (status === 400 && (
        code === 'invalid_input' ||
        code === 'invalid_vision_frame' ||
        code === 'vision_frame_mime_mismatch'
      )) ||
      code === 'vision_frame_too_large';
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

const VALID_VISION_MIMES = new Set<string>(['image/webp', 'image/jpeg', 'image/png']);
const VALID_VISION_SOURCES = new Set<string>(['screen', 'window', 'camera']);
const SAFE_FILE_ID_RE = /^[A-Za-z0-9_-]{8,64}$/;
const MAX_INLINE_VISION_BYTES = 120 * 1024;

function sanitizeVisionFrame(frame?: VoiceRealtimeVisionFrame): VoiceRealtimeVisionFrame | undefined {
  if (!frame || !VALID_VISION_MIMES.has(frame.mime)) return undefined;
  const rawFileId = typeof frame.file_id === 'string' ? frame.file_id.trim() : '';
  const validFileId = rawFileId && SAFE_FILE_ID_RE.test(rawFileId) ? rawFileId : undefined;
  let validBase64: string | undefined;
  if (typeof frame.data_base64 === 'string' && frame.data_base64.trim()) {
    const stripped = frame.data_base64.trim().replace(/^data:image\/[a-z0-9.+-]+;base64,/i, '');
    if (/^[A-Za-z0-9+/=]+$/.test(stripped)) {
      const pad = stripped.endsWith('==') ? 2 : stripped.endsWith('=') ? 1 : 0;
      const estBytes = Math.floor((stripped.length * 3) / 4) - pad;
      if (estBytes > 0 && estBytes <= MAX_INLINE_VISION_BYTES) validBase64 = stripped;
    }
  }
  if (!validFileId && !validBase64) return undefined;
  const out: VoiceRealtimeVisionFrame = {
    mime: frame.mime,
    ...(validFileId ? { file_id: validFileId } : { data_base64: validBase64 }),
  };
  if (frame.source && VALID_VISION_SOURCES.has(frame.source)) out.source = frame.source;
  if (typeof frame.width === 'number' && Number.isInteger(frame.width) && frame.width > 0 && frame.width <= 16384) {
    out.width = frame.width;
  }
  if (typeof frame.height === 'number' && Number.isInteger(frame.height) && frame.height > 0 && frame.height <= 16384) {
    out.height = frame.height;
  }
  return out;
}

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
  const visionFrame = sanitizeVisionFrame(req.visionFrame);
  if (visionFrame) body.vision_frame = visionFrame;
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
        const rawAttachments = Array.isArray(rec.attachments) ? rec.attachments : [];
        const attachments: VoiceRealtimeDispatchedAttachment[] = [];
        for (const item of rawAttachments.slice(0, 10)) {
          if (!item || typeof item !== 'object') continue;
          const a = item as Record<string, unknown>;
          const fid = typeof a.file_id === 'string' ? a.file_id.trim() : '';
          if (!fid || !SAFE_FILE_ID_RE.test(fid)) continue;
          attachments.push({
            type: 'file',
            file_id: fid,
            ...(typeof a.name === 'string' && a.name.trim() ? { name: a.name.trim() } : {}),
            ...(typeof a.mime === 'string' && a.mime.trim() ? { mime: a.mime.trim() } : {}),
            ...(typeof a.size === 'number' && Number.isFinite(a.size) && a.size >= 0 ? { size: Math.floor(a.size) } : {}),
          });
        }
        handlers.onTaskDispatched?.({
          task_id: rec.task_id,
          task: typeof rec.task === 'string' ? rec.task : '',
          summary: typeof rec.summary === 'string' ? rec.summary : '',
          alias: rec.alias,
          node_id: rec.node_id,
          status: rec.status === 'delivered' ? 'delivered' : 'queued',
          idempotent_replay: rec.idempotent_replay === true,
          ...(typeof rec.async === 'boolean' ? { async: rec.async } : {}),
          ...(typeof rec.voice_control_v1 === 'boolean' ? { voice_control_v1: rec.voice_control_v1 } : {}),
          ...(attachments.length ? { attachments } : {}),
        });
      }
      return null;
    case 'vision_fallback':
      handlers.onVisionFallback?.({
        reason: typeof rec.reason === 'string' && rec.reason.trim() ? rec.reason.trim() : 'vision_provider_unavailable',
        degraded_to_text: rec.degraded_to_text !== false,
      });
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
