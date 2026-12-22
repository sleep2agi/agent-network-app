import { harmonyFetch, isHarmonyShell } from './harmony-bridge';

/**
 * App-owned HTTP transport.
 *
 * Tauri's HTTP plugin bypasses WKWebView CORS, but it must never replace the
 * global fetch. Tauri's own macOS IPC sends `invoke` commands with
 * `fetch(ipc://...)`; replacing that function with the plugin creates a loop:
 * plugin fetch -> invoke -> IPC fetch -> plugin fetch.
 *
 * Importing the plugin here also makes initialization part of the request
 * promise. Import or permission failures therefore reach the caller's normal
 * error UI instead of becoming an unhandled fire-and-forget rejection.
 *
 * Desktop requests go through the app's own `pooled_fetch` command
 * (src-tauri/src/hub_http.rs) first: the plugin builds a new HTTP client per
 * request, so every request paid a fresh TCP + TLS handshake (~0.5 s China →
 * US, on top of a 0.22 s round trip). The command keeps one client and its
 * connections. The plugin stays as the fallback for a shell that does not
 * answer the command (test stubs; it is compiled into the same binary as this
 * bundle, so a real shell always has it).
 */
export interface AppFetchInit extends RequestInit {
  /** Skip the long-lived pooled HTTP client for this request (use a fresh plugin-http connection on Tauri desktop). */
  bypassPool?: boolean;
  /** Optional per-request timeout hint (ms) forwarded to Tauri `pooled_fetch`. */
  timeoutMs?: number;
}

function stripAppFetchOptions(rawInit: AppFetchInit): RequestInit {
  const { bypassPool: _bypassPool, timeoutMs: _timeoutMs, ...rest } = rawInit;
  return rest;
}

export async function appFetch(input: RequestInfo | URL, init?: AppFetchInit): Promise<Response> {
  const startedAt = Date.now();
  inflight++;
  starts.push(startedAt);
  if (starts.length > STARTS_CAP) starts.splice(0, starts.length - STARTS_CAP);
  try {
    return await transport(input, init);
  } finally {
    inflight--;
  }
}

// #518 —— 这个 JS 上下文里**此刻有多少个请求在路上**、最近一分钟发了多少个。发送时记进
// `[anet-chat] send_timing`(inflight / req_60s):「发送要等很久」时一眼看出是不是被别的请求淹了
// (轮询堆积、窗口越开越多),还是链路本身慢。只计数,不排队、不限流。
let inflight = 0;
const starts: number[] = [];
const STARTS_CAP = 2000;
export function appFetchLoad(now = Date.now()): { inflight: number; lastMinute: number } {
  let lastMinute = 0;
  for (let i = starts.length - 1; i >= 0 && now - starts[i] <= 60_000; i--) lastMinute++;
  return { inflight, lastMinute };
}

async function transport(input: RequestInfo | URL, rawInit?: AppFetchInit): Promise<Response> {
  const bypassPool = rawInit?.bypassPool === true;
  const timeoutMs = rawInit?.timeoutMs;
  const init: RequestInit | undefined = rawInit && (bypassPool || timeoutMs !== undefined)
    ? stripAppFetchOptions(rawInit)
    : rawInit;
  if (isHarmonyShell()) return harmonyFetch(input, init);
  if ((globalThis as { __TAURI_INTERNALS__?: unknown }).__TAURI_INTERNALS__) {
    if (!bypassPool && (pooledHttpEnabled() || isLargeBinaryBody(init?.body))) {
      const pooled = await pooledFetch(input, init, timeoutMs);
      if (pooled) return pooled;
    }
    const { fetch: tauriFetch } = await import('@tauri-apps/plugin-http');
    return tauriFetch(input, init);
  }
  return globalThis.fetch(input, init);
}

/**
 * Kill switch (设置 → 关于 → 连接复用): off = every request goes through the plugin, the
 * behaviour before pooled_fetch. Per device, no release needed. Default on; unreadable storage
 * counts as on.
 */
export const POOLED_HTTP_OFF_KEY = 'anet.pooledHttp.off';
export function pooledHttpEnabled(): boolean {
  try { return globalThis.localStorage?.getItem(POOLED_HTTP_OFF_KEY) !== '1'; } catch { return true; }
}
export function setPooledHttpEnabled(on: boolean): void {
  try {
    if (on) globalThis.localStorage?.removeItem(POOLED_HTTP_OFF_KEY);
    else globalThis.localStorage?.setItem(POOLED_HTTP_OFF_KEY, '1');
  } catch { /* no storage: stays on */ }
}

const NOT_SENT = 'pooled_fetch/not_sent: ';
const MAYBE_SENT = 'pooled_fetch/maybe_sent: ';
const IDEMPOTENT = new Set(['GET', 'HEAD', 'OPTIONS']);

/**
 * A pooled_fetch failure falls back to the plugin for that request whenever that is safe:
 * the request never left (connect / builder error), or it is idempotent. A POST that may have
 * reached the hub is NOT replayed — sending a task twice is worse than one visible error. The
 * error then carries the plain reqwest message, as the plugin's would.
 */
export function pooledErrorAction(error: unknown, method: string): { fallback: true } | { fallback: false; error: unknown } {
  const text = typeof error === 'string' ? error : error instanceof Error ? error.message : '';
  if (text.startsWith(NOT_SENT)) return { fallback: true };
  if (text.startsWith(MAYBE_SENT)) {
    return IDEMPOTENT.has(method.toUpperCase()) ? { fallback: true } : { fallback: false, error: text.slice(MAYBE_SENT.length) };
  }
  // Anything else (IPC failure, an unknown command in an older shell) happened before Rust sent
  // anything.
  return { fallback: true };
}

/** Same message the plugin rejects with, so callers see one abort shape on either path. */
const ERROR_REQUEST_CANCELLED = 'Request cancelled';
const NULL_BODY_STATUS = [101, 103, 204, 205, 304];
/** Never expand a >4 MiB binary body via `Array.from` + JSON (137MB explodes >1.6GB in WKWebView JSC). */
export const LEGACY_JSON_BODY_MAX_BYTES = 4 * 1024 * 1024;

type PooledMeta = { status: number; statusText: string; url: string; headers: [string, string][] };
export type PooledRequestMeta = {
  method: string;
  url: string;
  headers: [string, string][];
  timeoutMs?: number;
};

function isLargeBinaryBody(body: BodyInit | null | undefined): boolean {
  if (!body) return false;
  if (body instanceof Uint8Array || body instanceof ArrayBuffer) return body.byteLength > LEGACY_JSON_BODY_MAX_BYTES;
  if (ArrayBuffer.isView(body)) return body.byteLength > LEGACY_JSON_BODY_MAX_BYTES;
  if (typeof Blob !== 'undefined' && body instanceof Blob) return body.size > LEGACY_JSON_BODY_MAX_BYTES;
  return false;
}

/** Wire format of `pooled_fetch_bin`: [u32 BE meta length][meta JSON][raw body bytes]. */
export function encodePooledRequest(meta: PooledRequestMeta, body: Uint8Array | null): Uint8Array {
  const metaBytes = new TextEncoder().encode(JSON.stringify(meta));
  const bodyLen = body?.byteLength ?? 0;
  const out = new Uint8Array(4 + metaBytes.byteLength + bodyLen);
  new DataView(out.buffer).setUint32(0, metaBytes.byteLength, false);
  out.set(metaBytes, 4);
  if (body && bodyLen > 0) out.set(body, 4 + metaBytes.byteLength);
  return out;
}

/** Wire format of `pooled_fetch`: [u32 BE meta length][meta JSON][body]. */
export function decodePooledResponse(raw: ArrayBuffer | Uint8Array): Response {
  const bytes = raw instanceof Uint8Array ? raw : new Uint8Array(raw);
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const metaLen = view.getUint32(0, false);
  const meta = JSON.parse(new TextDecoder().decode(bytes.subarray(4, 4 + metaLen))) as PooledMeta;
  const body = NULL_BODY_STATUS.includes(meta.status) ? null : bytes.slice(4 + metaLen);
  const res = new Response(body, { status: meta.status, statusText: meta.statusText, headers: meta.headers });
  Object.defineProperty(res, 'url', { value: meta.url, writable: false });
  return res;
}

function isPooledRustError(error: unknown): boolean {
  const text = typeof error === 'string' ? error : error instanceof Error ? error.message : '';
  return text.startsWith(NOT_SENT) || text.startsWith(MAYBE_SENT);
}

function stripPooledPrefix(error: unknown): string {
  const text = typeof error === 'string' ? error : error instanceof Error ? error.message : String(error ?? '');
  if (text.startsWith(NOT_SENT)) return text.slice(NOT_SENT.length);
  if (text.startsWith(MAYBE_SENT)) return text.slice(MAYBE_SENT.length);
  return text;
}

async function raceAbort<T>(promise: Promise<T>, signal?: AbortSignal | null): Promise<T> {
  if (!signal) return promise;
  if (signal.aborted) throw new Error(ERROR_REQUEST_CANCELLED);
  return new Promise<T>((resolve, reject) => {
    const onAbort = () => reject(new Error(ERROR_REQUEST_CANCELLED));
    signal.addEventListener('abort', onAbort, { once: true });
    promise.then(resolve, reject).finally(() => signal.removeEventListener('abort', onAbort));
  });
}

async function extractRequestParts(
  input: RequestInfo | URL,
  init?: RequestInit,
): Promise<{ method: string; url: string; headers: [string, string][]; body: Uint8Array | null }> {
  const headers = new Headers(init?.headers);
  const rawBody = init?.body;
  const isAbsoluteUrl = (typeof input === 'string' && /^https?:\/\//i.test(input)) || input instanceof URL;
  // Fast path: avoid `new Request(input, init)` + `req.arrayBuffer()` duplicating 100MB+ binary bodies.
  if (
    isAbsoluteUrl
    && (rawBody === undefined || rawBody === null || rawBody instanceof Uint8Array || rawBody instanceof ArrayBuffer || ArrayBuffer.isView(rawBody))
  ) {
    let body: Uint8Array | null = null;
    if (rawBody instanceof Uint8Array) {
      body = rawBody.byteLength ? rawBody : null;
    } else if (rawBody instanceof ArrayBuffer) {
      body = rawBody.byteLength ? new Uint8Array(rawBody) : null;
    } else if (ArrayBuffer.isView(rawBody)) {
      body = rawBody.byteLength ? new Uint8Array(rawBody.buffer, rawBody.byteOffset, rawBody.byteLength) : null;
    }
    return {
      method: (init?.method || 'GET').toUpperCase(),
      url: typeof input === 'string' ? input : input.toString(),
      headers: Array.from(headers.entries()),
      body,
    };
  }
  // Normalise other body shapes (FormData boundary, string text/plain, Blob, Request) like the plugin.
  const req = new Request(input, init);
  const buffer = await req.arrayBuffer();
  for (const [key, value] of req.headers) if (!headers.get(key)) headers.set(key, value);
  return {
    method: req.method,
    url: req.url,
    headers: Array.from(headers.entries()),
    body: buffer.byteLength ? new Uint8Array(buffer) : null,
  };
}

/** null ⇒ use the plugin for this request: the shell has no `pooled_fetch` (answered with a
 *  non-binary value), or it failed in a way that is safe to retry (pooledErrorAction). */
async function pooledFetch(input: RequestInfo | URL, init?: RequestInit, timeoutMs?: number): Promise<Response | null> {
  const signal = init?.signal;
  if (signal?.aborted) throw new Error(ERROR_REQUEST_CANCELLED);
  const { method, url, headers, body } = await extractRequestParts(input, init);
  const normalizedTimeout = typeof timeoutMs === 'number' && Number.isFinite(timeoutMs) && timeoutMs > 0
    ? Math.round(timeoutMs)
    : undefined;
  const meta: PooledRequestMeta = {
    method,
    url,
    headers,
    ...(normalizedTimeout !== undefined ? { timeoutMs: normalizedTimeout } : {}),
  };
  const { invoke } = await import('@tauri-apps/api/core');
  if (signal?.aborted) throw new Error(ERROR_REQUEST_CANCELLED);

  const bodyLen = body?.byteLength ?? 0;
  const binFrame = encodePooledRequest(meta, body);

  // 1. Primary path: raw binary IPC (`pooled_fetch_bin`) — zero Array.from / JSON body expansion.
  const FALLBACK_PLUGIN = Symbol('fallback_plugin');
  const binRaw = await raceAbort(
    invoke<ArrayBuffer | Uint8Array | null>('pooled_fetch_bin', binFrame).catch((error: unknown) => {
      if (!isPooledRustError(error)) return null;
      const action = pooledErrorAction(error, method);
      if (!action.fallback) throw action.error;
      // Never hand a >4 MiB binary body to @tauri-apps/plugin-http (it runs Array.from + JSON and OOMs).
      if (bodyLen > LEGACY_JSON_BODY_MAX_BYTES) throw new Error(stripPooledPrefix(error));
      return FALLBACK_PLUGIN;
    }),
    signal,
  );
  if (binRaw === FALLBACK_PLUGIN) return null;
  if (binRaw instanceof ArrayBuffer || binRaw instanceof Uint8Array) {
    return decodePooledResponse(binRaw);
  }

  // Never fall back to legacy JSON number-array IPC (`pooled_fetch` or plugin-http) for large binary bodies.
  if (bodyLen > LEGACY_JSON_BODY_MAX_BYTES) {
    throw new Error('pooled_fetch_ipc_unsupported: binary IPC command unavailable for large upload');
  }

  // 2. Legacy compatibility path for older shells / test stubs mocking `pooled_fetch` (small bodies only).
  const request = {
    ...meta,
    data: body && bodyLen > 0 ? Array.from(body) : null,
  };
  if (signal?.aborted) throw new Error(ERROR_REQUEST_CANCELLED);
  const sent = invoke<ArrayBuffer | Uint8Array | null>('pooled_fetch', { request }).catch((error: unknown) => {
    const action = pooledErrorAction(error, method);
    if (action.fallback) return null;
    throw action.error;
  });
  const raw = await raceAbort(sent, signal);
  if (!(raw instanceof ArrayBuffer) && !(raw instanceof Uint8Array)) return null;
  return decodePooledResponse(raw);
}
