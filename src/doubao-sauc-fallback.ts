// #6679: Doubao ASR 2.0 SAUC auto-fallback (pure logic; no react-native imports, no logging).
//
// 1. Mobile/RN streaming: `createAutoFallbackStreamSession` automatically falls back from
//    1.0 (`volc.bigasr.sauc.duration`) to 2.0 (`volc.seedasr.sauc.duration` /
//    `volc.seedasr.sauc.concurrent`) on handshake 403 / pre-ack 45000030, and caches the
//    resolved resource ID in memory until credentials change.
// 2. Tauri desktop: `transcribeWithDesktopSaucFallback` automatically falls back from HTTP
//    flash (`volc.bigasr.auc_turbo`) to the Rust `doubao_sauc_transcribe` command on 403
//    `not_enabled`, caching the resolved SAUC resource ID per credential fingerprint so
//    subsequent utterances go straight to 2.0 SAUC without hitting 403 again.

import { AsrError, type AsrErrorCode } from './doubao-asr';
import { streamFallbackCandidates, StreamingAsrSession, type StreamOptions } from './doubao-stream';
import { isStreamResourceId, STREAM_DEFAULT_RESOURCE_ID, type StreamResourceId } from './doubao-stream-protocol';
import { authMode, maskTail, type VoiceCredentials } from './voice-credentials-model';
import { bytesToBase64 } from './voice-wav';

// ── In-memory resolved resource caches (cleared on credential / mode reset) ──
let resolvedStreamRid: StreamResourceId | null = null;
const desktopSaucCache = new Map<string, StreamResourceId>();

export function resolvedStreamResource(): StreamResourceId | null {
  return resolvedStreamRid;
}

export function rememberResolvedStreamResource(rid: StreamResourceId): void {
  resolvedStreamRid = rid;
}

export function clearResolvedStreamResource(): void {
  resolvedStreamRid = null;
}

export function desktopSaucResource(credKey: string): StreamResourceId | null {
  return desktopSaucCache.get(credKey) ?? null;
}

export function rememberDesktopSaucResource(credKey: string, rid: StreamResourceId): void {
  if (!credKey) return;
  desktopSaucCache.set(credKey, rid);
}

export function clearDesktopSaucCache(): void {
  desktopSaucCache.clear();
}

export function clearDoubaoSaucFallbackCaches(): void {
  resolvedStreamRid = null;
  desktopSaucCache.clear();
}

/** Safe, secret-free cache key for per-credential desktop SAUC fallback probing (#6679). */
export function desktopSaucCacheKey(creds: VoiceCredentials): string {
  return [
    authMode(creds),
    creds.appId,
    creds.streamEndpoint ?? '',
    creds.streamResourceId ?? '',
    String(creds.accessToken.length),
    maskTail(creds.accessToken),
  ].join('|');
}

const VALID_ASR_CODES = new Set<AsrErrorCode>([
  'not_configured',
  'auth_failed',
  'not_enabled',
  'too_long',
  'too_short',
  'bad_audio',
  'rate_limited',
  'upstream_error',
  'network',
  'timeout',
  'bad_endpoint',
]);

/** Convert structured Rust `doubao_sauc_transcribe` error string (`asr:<code>[:<upstream>]`) into AsrError. */
export function parseTauriSaucError(err: unknown): AsrError {
  if (err instanceof AsrError) return err;
  const raw = typeof err === 'string' ? err : err instanceof Error ? err.message : '';
  const m = /^asr:([a-z_]+)(?::([0-9A-Za-z_]{1,32}))?$/.exec(raw.trim());
  if (m && VALID_ASR_CODES.has(m[1] as AsrErrorCode)) {
    return new AsrError(m[1] as AsrErrorCode, m[2]);
  }
  return new AsrError('network');
}

export type TauriSaucPayload = {
  streamEndpoint?: string;
  authMode: 'api-key' | 'app-token';
  appId?: string;
  accessToken: string;
  preferredResourceId?: string;
  pcmBase64: string;
};

export type TauriSaucResult = { text: string; resourceId: string };
export type TauriSaucInvoker = (payload: TauriSaucPayload) => Promise<TauriSaucResult>;

async function defaultTauriSaucInvoker(payload: TauriSaucPayload): Promise<TauriSaucResult> {
  const { invoke } = await import('@tauri-apps/api/core');
  return invoke<TauriSaucResult>('doubao_sauc_transcribe', { req: payload });
}

function invokeSaucWithAbort(
  invoker: TauriSaucInvoker,
  payload: TauriSaucPayload,
  signal?: AbortSignal,
): Promise<TauriSaucResult> {
  if (signal?.aborted) return Promise.reject(new AsrError('network'));
  if (!signal) return invoker(payload);
  return new Promise<TauriSaucResult>((resolve, reject) => {
    const onAbort = () => reject(new AsrError('network'));
    signal.addEventListener('abort', onAbort, { once: true });
    invoker(payload).then(
      res => { signal.removeEventListener('abort', onAbort); resolve(res); },
      err => { signal.removeEventListener('abort', onAbort); reject(err); },
    );
  });
}

/**
 * #6679: Desktop zero-config fallback — when `volc.bigasr.auc_turbo` returns 403 `not_enabled` on
 * Tauri desktop, fall back to Rust `doubao_sauc_transcribe` (2.0 SAUC WebSocket with auth headers)
 * and cache the resolved resource ID in memory so subsequent utterances skip hitting 403.
 */
export async function transcribeWithDesktopSaucFallback(
  creds: VoiceCredentials | null,
  wav: Uint8Array,
  deps: {
    flash: (c: VoiceCredentials | null, w: Uint8Array, signal?: AbortSignal) => Promise<string>;
    isDesktop: boolean;
    invokeSauc?: TauriSaucInvoker;
    signal?: AbortSignal;
  },
): Promise<string> {
  if (!deps.isDesktop || !creds || !creds.accessToken) {
    return deps.flash(creds, wav, deps.signal);
  }
  const cacheKey = desktopSaucCacheKey(creds);
  const invoker = deps.invokeSauc ?? defaultTauriSaucInvoker;
  const runSauc = async (preferred?: string): Promise<string> => {
    const payload: TauriSaucPayload = {
      ...(creds.streamEndpoint ? { streamEndpoint: creds.streamEndpoint } : {}),
      authMode: authMode(creds),
      ...(creds.appId ? { appId: creds.appId } : {}),
      accessToken: creds.accessToken,
      ...(preferred ? { preferredResourceId: preferred } : {}),
      pcmBase64: bytesToBase64(wav),
    };
    let res: TauriSaucResult;
    try {
      res = await invokeSaucWithAbort(invoker, payload, deps.signal);
    } catch (err) {
      throw parseTauriSaucError(err);
    }
    if (isStreamResourceId(res.resourceId)) {
      rememberDesktopSaucResource(cacheKey, res.resourceId);
    }
    return res.text.trim();
  };

  const cachedRid = desktopSaucResource(cacheKey);
  if (cachedRid) {
    try {
      return await runSauc(cachedRid);
    } catch (err) {
      if (err instanceof AsrError && err.code === 'not_enabled') {
        clearDesktopSaucCache();
        return deps.flash(creds, wav, deps.signal);
      }
      throw err;
    }
  }
  try {
    return await deps.flash(creds, wav, deps.signal);
  } catch (err) {
    if (!(err instanceof AsrError) || err.code !== 'not_enabled') throw err;
    const preferred = creds.streamResourceId && creds.streamResourceId !== STREAM_DEFAULT_RESOURCE_ID
      ? creds.streamResourceId
      : undefined;
    return runSauc(preferred);
  }
}

/** #6679: Open a StreamingAsrSession with automatic 1.0 → 2.0 resource fallback and session caching. */
export function createAutoFallbackStreamSession(
  creds: VoiceCredentials | null,
  opts: Omit<StreamOptions, 'fallbackResourceIds' | 'onResourceResolved'>,
): StreamingAsrSession {
  const { initial, fallbacks } = streamFallbackCandidates(creds, resolvedStreamResource());
  const effectiveCreds = creds ? { ...creds, streamResourceId: initial } : null;
  return new StreamingAsrSession(effectiveCreds, {
    ...opts,
    fallbackResourceIds: fallbacks,
    onResourceResolved: rememberResolvedStreamResource,
  });
}
