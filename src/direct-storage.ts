// Direct external storage upload & download helpers (ModelScope / Aliyun OSS / AWS S3).
// Pure TypeScript (no react-native import) so bun unit tests run directly.

export type DirectFetchInit = RequestInit & { timeoutMs?: number };
export type DirectFetchLike = (input: RequestInfo | URL, init?: DirectFetchInit) => Promise<Response>;

export const UPLOAD_BASE_DEADLINE_MS = 120_000;
export const UPLOAD_MAX_DEADLINE_MS = 900_000;
export const UPLOAD_CONSERVATIVE_BPS = 256 * 1024;

export const UPLOAD_RETRY_MAX_ATTEMPTS = 3;
export const UPLOAD_RETRY_BASE_DELAYS_MS = [350, 900] as const;

export type UploadRetryDelayOption = number | ((retryIndex: number) => number);

const TRANSIENT_UPLOAD_HTTP_STATUSES = new Set([408, 502, 503, 504]);

export function isTransientUploadStatus(status: number): boolean {
  return status === 0 || TRANSIENT_UPLOAD_HTTP_STATUSES.has(status);
}

export function isAbortUploadError(error: unknown, signal?: AbortSignal): boolean {
  if (signal?.aborted) return true;
  if (error instanceof Error && error.name === 'AbortError') return true;
  const raw = typeof error === 'string'
    ? error
    : error instanceof Error
      ? `${error.name}: ${error.message}`
      : String(error ?? '');
  const lower = raw.toLowerCase();
  return lower.includes('request cancelled') || lower.includes('aborterror') || lower.includes('the user aborted');
}

export function isTransientUploadError(error: unknown, signal?: AbortSignal): boolean {
  if (isAbortUploadError(error, signal)) return false;
  const classified = classifyDirectPutError(error, signal);
  if (classified.error === 'storage_put_local_ipc' || classified.abortLoop) return false;
  return true;
}

function normalizeUploadMaxAttempts(maxAttempts?: number): number {
  if (typeof maxAttempts !== 'number' || !Number.isFinite(maxAttempts)) return UPLOAD_RETRY_MAX_ATTEMPTS;
  return Math.max(1, Math.min(5, Math.floor(maxAttempts)));
}

/**
 * Jittered exponential backoff for transient upload gateway/network failures (#6676):
 * - Retry #1: ~350ms (±20% jitter -> 280..420ms)
 * - Retry #2: ~900ms (±20% jitter -> 720..1080ms)
 * - Unit tests may inject `retryDelayMs: 0` or a custom callback for instant execution.
 */
export function computeUploadRetryDelayMs(
  retryIndex: number,
  retryDelayMs?: UploadRetryDelayOption,
  random: () => number = Math.random,
): number {
  if (typeof retryDelayMs === 'function') {
    const v = retryDelayMs(retryIndex);
    return Number.isFinite(v) && v > 0 ? Math.round(v) : 0;
  }
  if (typeof retryDelayMs === 'number') {
    return Number.isFinite(retryDelayMs) && retryDelayMs > 0 ? Math.round(retryDelayMs) : 0;
  }
  const idx = Math.max(0, retryIndex - 1);
  const base = idx < UPLOAD_RETRY_BASE_DELAYS_MS.length
    ? UPLOAD_RETRY_BASE_DELAYS_MS[idx]
    : Math.min(1800, Math.round(UPLOAD_RETRY_BASE_DELAYS_MS[UPLOAD_RETRY_BASE_DELAYS_MS.length - 1] * (2 ** (idx - UPLOAD_RETRY_BASE_DELAYS_MS.length + 1))));
  const r = Number.isFinite(random()) ? Math.min(1, Math.max(0, random())) : 0.5;
  return Math.max(1, Math.round(base * (0.8 + r * 0.4)));
}

async function sleepWithAbort(ms: number, signal?: AbortSignal): Promise<boolean> {
  if (signal?.aborted) return false;
  if (ms <= 0) return true;
  return new Promise<boolean>((resolve) => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const onAbort = () => {
      if (timer !== undefined) clearTimeout(timer);
      resolve(false);
    };
    timer = setTimeout(() => {
      signal?.removeEventListener('abort', onAbort);
      resolve(true);
    }, ms);
    signal?.addEventListener('abort', onAbort, { once: true });
  });
}

export async function fetchWithTransientRetry(
  fetchImpl: DirectFetchLike,
  input: RequestInfo | URL,
  init?: DirectFetchInit,
  opts?: { maxAttempts?: number; retryDelayMs?: UploadRetryDelayOption; signal?: AbortSignal },
): Promise<Response> {
  const maxAttempts = normalizeUploadMaxAttempts(opts?.maxAttempts);
  const signal = opts?.signal ?? init?.signal ?? undefined;
  let lastError: unknown = null;

  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    try {
      const res = await fetchImpl(input, init);
      if (!isTransientUploadStatus(res.status) || attempt >= maxAttempts || signal?.aborted) {
        return res;
      }
      try { await res.body?.cancel?.(); } catch { /* ignore */ }
    } catch (err) {
      if (isAbortUploadError(err, signal) || !isTransientUploadError(err, signal) || attempt >= maxAttempts) {
        throw err;
      }
      lastError = err;
    }

    const slept = await sleepWithAbort(computeUploadRetryDelayMs(attempt, opts?.retryDelayMs), signal);
    if (!slept) {
      if (lastError) throw lastError;
      const abortErr = new Error('Request cancelled');
      abortErr.name = 'AbortError';
      throw abortErr;
    }
  }

  throw lastError instanceof Error ? lastError : new Error(String(lastError ?? 'Upload request failed'));
}

export interface UploadHubStorageState {
  loaded: boolean;
  enabled: boolean;
  configured: boolean;
  scopeKey?: string;
  provider?: string;
}

/**
 * Ensure cold-start uploads refresh Hub external storage state before deciding whether to use
 * S3/OSS direct upload (#6676). If Hub storage is still unloaded after refresh (e.g. transient
 * network blip), default `shouldTryDirect` to true so lightweight `presign` can still route
 * image bytes off the Hub tunnel.
 */
export async function resolveHubStorageForUpload<T extends UploadHubStorageState>(opts: {
  getSnapshot: () => T;
  refresh: () => Promise<T | null | undefined>;
  knownSize: number;
  expectedScopeKey?: string;
  refreshTimeoutMs?: number;
}): Promise<{ hubStorage: T; shouldTryDirect: boolean }> {
  let hubStorage = opts.getSnapshot();
  const scopeMismatch = Boolean(
    opts.expectedScopeKey
    && hubStorage.scopeKey
    && hubStorage.scopeKey !== opts.expectedScopeKey,
  );
  if (!hubStorage.loaded || scopeMismatch) {
    const refreshPromise = Promise.resolve()
      .then(() => opts.refresh())
      .catch(() => null);
    let refreshed: T | null | undefined;
    if (opts.refreshTimeoutMs && opts.refreshTimeoutMs > 0) {
      let timer: ReturnType<typeof setTimeout> | undefined;
      refreshed = await Promise.race([
        refreshPromise,
        new Promise<null>((resolve) => {
          timer = setTimeout(() => resolve(null), opts.refreshTimeoutMs);
        }),
      ]).finally(() => {
        if (timer !== undefined) clearTimeout(timer);
      });
    } else {
      refreshed = await refreshPromise;
    }
    const latest = opts.getSnapshot();
    const latestMatchesScope = !opts.expectedScopeKey || !latest.scopeKey || latest.scopeKey === opts.expectedScopeKey;
    if (latest.loaded && latestMatchesScope) {
      hubStorage = latest;
    } else if (refreshed?.loaded) {
      hubStorage = refreshed;
    } else {
      hubStorage = latest;
    }
  }
  const shouldTryDirect = hubStorage.enabled || !hubStorage.loaded || opts.knownSize > HUB_LOCAL_FALLBACK_MAX_BYTES;
  return { hubStorage, shouldTryDirect };
}

export interface HubUploadAttemptResult {
  status: number;
  data: any;
}

/**
 * Automatic jittered retry wrapper for fallback `POST /api/upload` (Web `appFetch` and Native
 * `FileSystem.uploadAsync`). Retries only transient gateway/network failures (502/503/504/408/status 0
 * or transient socket errors) up to `maxAttempts` (default 3); never retries 4xx/429, AbortError,
 * or full deadline timeouts.
 */
export async function uploadHubWithRetry(opts: {
  attemptUpload: (attempt: number) => Promise<HubUploadAttemptResult | null>;
  timeoutMessage: string;
  maxAttempts?: number;
  retryDelayMs?: UploadRetryDelayOption;
  signal?: AbortSignal;
}): Promise<HubUploadAttemptResult> {
  const maxAttempts = normalizeUploadMaxAttempts(opts.maxAttempts);
  let lastResult: HubUploadAttemptResult | null = null;
  let lastError: unknown = null;

  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    try {
      const res = await opts.attemptUpload(attempt);
      if (!res) {
        throw new Error(opts.timeoutMessage);
      }
      lastResult = res;
      lastError = null;
      if (res.data?.ok) return res;
      if (!isTransientUploadStatus(res.status) || attempt >= maxAttempts) {
        return res;
      }
    } catch (err) {
      if (err instanceof Error && err.message === opts.timeoutMessage) {
        throw err;
      }
      if (isAbortUploadError(err, opts.signal) || !isTransientUploadError(err, opts.signal) || attempt >= maxAttempts) {
        throw err;
      }
      lastError = err;
    }

    const slept = await sleepWithAbort(computeUploadRetryDelayMs(attempt, opts.retryDelayMs), opts.signal);
    if (!slept) {
      if (lastError) throw lastError;
      const abortErr = new Error('Request cancelled');
      abortErr.name = 'AbortError';
      throw abortErr;
    }
  }

  if (lastResult) return lastResult;
  throw lastError instanceof Error ? lastError : new Error(String(lastError ?? 'Upload failed'));
}

/**
 * Dynamic upload timeout budget aligned with Hub PRESIGN_TTL_SECONDS (900s):
 * - Base 120s for normal files;
 * - Scales linearly at a conservative 256 KiB/s floor (+30s margin) for large files, capped at 900s.
 */
export function computeUploadDeadlineMs(sizeBytes: number, baseMs = UPLOAD_BASE_DEADLINE_MS): number {
  const safeBase = Number.isFinite(baseMs) && baseMs > 0 ? Math.round(baseMs) : UPLOAD_BASE_DEADLINE_MS;
  if (!Number.isFinite(sizeBytes) || sizeBytes <= 0) return Math.min(safeBase, UPLOAD_MAX_DEADLINE_MS);
  if (safeBase < UPLOAD_BASE_DEADLINE_MS) return safeBase;
  const estimatedMs = Math.ceil((sizeBytes / UPLOAD_CONSERVATIVE_BPS) * 1000) + 30_000;
  return Math.min(UPLOAD_MAX_DEADLINE_MS, Math.max(safeBase, estimatedMs));
}

export function classifyDirectPutError(
  error: unknown,
  signal?: AbortSignal,
): { error: string; message: string; abortLoop?: boolean } {
  const raw = typeof error === 'string'
    ? error
    : error instanceof Error
      ? `${error.name}: ${error.message}`
      : String(error ?? '');
  const lower = raw.toLowerCase();
  if (
    signal?.aborted
    || (error instanceof Error && error.name === 'AbortError')
    || lower.includes('request cancelled')
    || lower.includes('aborted')
    || lower.includes('[timeout]')
    || lower.includes('timed out')
    || lower.includes('timeout')
  ) {
    return {
      error: 'storage_put_timeout',
      message: '直传外部存储超时或已取消，请检查上行网络后重试',
      abortLoop: !!signal?.aborted || lower.includes('request cancelled'),
    };
  }
  if (
    error instanceof RangeError
    || lower.includes('out of memory')
    || lower.includes('allocation failed')
    || lower.includes('invalid array length')
    || lower.includes('invalid string length')
    || lower.includes('pooled_fetch_ipc')
    || lower.includes('ipc')
  ) {
    return {
      error: 'storage_put_local_ipc',
      message: '客户端本地传输异常（内存或 IPC 受限），请重试或升级客户端',
      abortLoop: true,
    };
  }
  return {
    error: 'storage_put_network',
    message: '直传外部存储连接失败',
  };
}

const FILE_ID_FROM_URL_RE = /\/api\/files\/([A-Za-z0-9_-]{8,64})(?:[?#]|$)/;

/** Extract file_id from a Hub `/api/files/<id>` URL (or null if not a Hub file URL). */
export function extractFileIdFromUrl(url: string): string | null {
  const m = url.match(FILE_ID_FROM_URL_RE);
  return m ? m[1] : null;
}

/** Build `/api/files/<id>/direct` from an existing `/api/files/<id>` URL. */
export function directFileDescriptorUrl(fileUrl: string): string | null {
  const m = fileUrl.match(/^(.*?\/api\/files\/[A-Za-z0-9_-]{8,64})(?:[?#].*)?$/);
  return m ? `${m[1]}/direct` : null;
}

// ── SHA-256 (WebCrypto fast path + pure-JS FIPS 180-4 fallback for Hermes/HTTP) ──

const SHA256_K = new Uint32Array([
  0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
  0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
  0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
  0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
  0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
  0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
  0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
  0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
]);

export function sha256HexSync(data: Uint8Array): string {
  const len = data.length;
  const bitLenHi = Math.floor((len * 8) / 0x100000000);
  const bitLenLo = (len * 8) >>> 0;
  const padLen = ((len + 9 + 63) & ~63);
  const padded = new Uint8Array(padLen);
  padded.set(data);
  padded[len] = 0x80;
  const view = new DataView(padded.buffer);
  view.setUint32(padLen - 8, bitLenHi, false);
  view.setUint32(padLen - 4, bitLenLo, false);

  let h0 = 0x6a09e667, h1 = 0xbb67ae85, h2 = 0x3c6ef372, h3 = 0xa54ff53a;
  let h4 = 0x510e527f, h5 = 0x9b05688c, h6 = 0x1f83d9ab, h7 = 0x5be0cd19;
  const w = new Uint32Array(64);

  for (let offset = 0; offset < padLen; offset += 64) {
    for (let i = 0; i < 16; i++) w[i] = view.getUint32(offset + i * 4, false);
    for (let i = 16; i < 64; i++) {
      const s0 = ((w[i - 15] >>> 7) | (w[i - 15] << 25)) ^ ((w[i - 15] >>> 18) | (w[i - 15] << 14)) ^ (w[i - 15] >>> 3);
      const s1 = ((w[i - 2] >>> 17) | (w[i - 2] << 15)) ^ ((w[i - 2] >>> 19) | (w[i - 2] << 13)) ^ (w[i - 2] >>> 10);
      w[i] = (w[i - 16] + s0 + w[i - 7] + s1) >>> 0;
    }
    let a = h0, b = h1, c = h2, d = h3, e = h4, f = h5, g = h6, h = h7;
    for (let i = 0; i < 64; i++) {
      const S1 = ((e >>> 6) | (e << 26)) ^ ((e >>> 11) | (e << 21)) ^ ((e >>> 25) | (e << 7));
      const ch = (e & f) ^ (~e & g);
      const temp1 = (h + S1 + ch + SHA256_K[i] + w[i]) >>> 0;
      const S0 = ((a >>> 2) | (a << 30)) ^ ((a >>> 13) | (a << 19)) ^ ((a >>> 22) | (a << 10));
      const maj = (a & b) ^ (a & c) ^ (b & c);
      const temp2 = (S0 + maj) >>> 0;
      h = g; g = f; f = e; e = (d + temp1) >>> 0;
      d = c; c = b; b = a; a = (temp1 + temp2) >>> 0;
    }
    h0 = (h0 + a) >>> 0; h1 = (h1 + b) >>> 0; h2 = (h2 + c) >>> 0; h3 = (h3 + d) >>> 0;
    h4 = (h4 + e) >>> 0; h5 = (h5 + f) >>> 0; h6 = (h6 + g) >>> 0; h7 = (h7 + h) >>> 0;
  }

  return [h0, h1, h2, h3, h4, h5, h6, h7]
    .map((n) => n.toString(16).padStart(8, '0'))
    .join('');
}

export async function computeSha256Hex(data: Uint8Array): Promise<string> {
  const subtle = (globalThis as { crypto?: { subtle?: SubtleCrypto } }).crypto?.subtle;
  if (subtle && typeof subtle.digest === 'function') {
    try {
      const buf = data.byteOffset === 0 && data.byteLength === data.buffer.byteLength
        ? (data.buffer as ArrayBuffer)
        : data.slice().buffer;
      const digest = await subtle.digest('SHA-256', buf);
      return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, '0')).join('');
    } catch {
      /* insecure HTTP web context or partial WebCrypto → pure-JS fallback */
    }
  }
  return sha256HexSync(data);
}

function cleanHeaders(raw: unknown): Record<string, string> {
  const out: Record<string, string> = {};
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return out;
  for (const [k, v] of Object.entries(raw as Record<string, unknown>)) {
    if (typeof v === 'string') out[k] = v;
  }
  return out;
}

function hasForbiddenBrowserHeader(headers: Record<string, string>): boolean {
  return Object.keys(headers).some((k) => k.toLowerCase() === 'cookie');
}

export const HUB_LOCAL_FALLBACK_MAX_BYTES = 12 * 1024 * 1024;

/**
 * Resolve an upload/download target URL returned by Hub presign/direct endpoints.
 * Supports absolute http(s) URLs (S3/OSS presigned URLs) and root-relative Hub paths
 * (e.g. `/api/uploads/relay/<ticket>` for Hub server-side ModelScope streaming relay).
 */
export function resolvePresignedTargetUrl(serverUrl: string, rawUrl: string): string {
  const trimmed = rawUrl.trim();
  if (!trimmed) return '';
  if (trimmed.startsWith('/')) {
    if (trimmed.startsWith('//')) return '';
    return `${serverUrl.replace(/\/+$/, '')}${trimmed}`;
  }
  return trimmed;
}

/** Append `proxy=1` to a Hub `/api/files/:id` URL so Hub streams remote files instead of 302-looping back to an unreachable external URL. */
export function appendHubProxyParam(url: string): string {
  if (/[?&]proxy=(?:1|true)(?:&|$)/i.test(url)) return url;
  return url.includes('?') ? `${url}&proxy=1` : `${url}?proxy=1`;
}

export type DirectUploadResult =
  | {
      kind: 'uploaded';
      file: { file_id: string; path: string; url: string; size: number; mime: string; storage_provider?: string };
    }
  | { kind: 'fallback_hub'; corsFallback?: boolean; degradedFallback?: boolean }
  | { kind: 'error'; error: string; message: string; limitBytes?: number };

/**
 * Attempt direct upload through Hub external storage relay:
 *   POST /api/uploads/presign → direct PUT to ModelScope/OSS/S3 → POST /api/uploads/complete
 * Returns `fallback_hub` when external storage is disabled/unsupported, or when a pure web browser
 * cannot satisfy CORS/Cookie headers on direct PUT.
 */
export async function tryDirectUploadBytes(opts: {
  serverUrl: string;
  token: string;
  networkId?: string;
  purpose?: string;
  bytes: Uint8Array;
  name: string;
  mime: string;
  /** True only in a plain web browser (not Tauri desktop, not Harmony shell, not RN native). */
  isPlainBrowser?: boolean;
  fetchImpl: DirectFetchLike;
  signal?: AbortSignal;
  /** Optional explicit PUT timeout hint (ms); defaults to computeUploadDeadlineMs(bytes.byteLength). */
  timeoutMs?: number;
  /** Optional max attempts for transient 502/503/504/408/network retries (default 3). */
  maxAttempts?: number;
  /** Optional retry backoff delay override (ms or callback; tests pass 0 for instant execution). */
  retryDelayMs?: UploadRetryDelayOption;
}): Promise<DirectUploadResult> {
  const base = opts.serverUrl.replace(/\/+$/, '');
  const sha256 = await computeSha256Hex(opts.bytes);
  const canFallbackHub = opts.bytes.byteLength <= HUB_LOCAL_FALLBACK_MAX_BYTES;
  const maxAttempts = normalizeUploadMaxAttempts(opts.maxAttempts);

  let presignRes: Response;
  try {
    presignRes = await fetchWithTransientRetry(
      opts.fetchImpl,
      `${base}/api/uploads/presign`,
      {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${opts.token}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          name: opts.name,
          mime: opts.mime,
          size: opts.bytes.byteLength,
          sha256,
          ...(opts.networkId ? { network_id: opts.networkId } : {}),
          ...(opts.purpose ? { purpose: opts.purpose } : {}),
        }),
        signal: opts.signal,
      },
      { maxAttempts, retryDelayMs: opts.retryDelayMs, signal: opts.signal },
    );
  } catch (err) {
    if (isAbortUploadError(err, opts.signal)) {
      return { kind: 'error', error: 'storage_presign_aborted', message: '上传已取消' };
    }
    return canFallbackHub
      ? { kind: 'fallback_hub' }
      : { kind: 'error', error: 'storage_presign_network', message: '请求外部存储预签名失败' };
  }

  if (presignRes.status === 404 || presignRes.status === 405 || presignRes.status === 501) {
    return { kind: 'fallback_hub' };
  }
  const presignBody: any = await presignRes.json().catch(() => null);
  if (!presignRes.ok) {
    if (
      presignRes.status === 401
      || presignRes.status === 403
      || presignRes.status === 413
      || presignRes.status === 429
      || !canFallbackHub
    ) {
      return {
        kind: 'error',
        error: String(presignBody?.error || `HTTP ${presignRes.status}`),
        message: String(presignBody?.message || presignBody?.error || `HTTP ${presignRes.status}`),
        limitBytes: typeof presignBody?.limit_bytes === 'number' ? presignBody.limit_bytes : undefined,
      };
    }
    return { kind: 'fallback_hub' };
  }
  if (!presignBody?.ok || presignBody.mode !== 'direct' || typeof presignBody.file_id !== 'string') {
    return { kind: 'fallback_hub' };
  }

  if (!presignBody.skip_upload) {
    const candidates: Array<{ url: string; method: string; headers: Record<string, string> }> = [];
    if (typeof presignBody.upload?.url === 'string' && presignBody.upload.url) {
      const resolvedUrl = resolvePresignedTargetUrl(base, presignBody.upload.url);
      if (resolvedUrl) {
        candidates.push({
          url: resolvedUrl,
          method: presignBody.upload?.method || 'PUT',
          headers: cleanHeaders(presignBody.upload?.headers),
        });
      }
    }
    if (typeof presignBody.fallback_upload?.url === 'string' && presignBody.fallback_upload.url) {
      const resolvedUrl = resolvePresignedTargetUrl(base, presignBody.fallback_upload.url);
      if (resolvedUrl) {
        candidates.push({
          url: resolvedUrl,
          method: presignBody.fallback_upload?.method || 'PUT',
          headers: cleanHeaders(presignBody.fallback_upload?.headers),
        });
      }
    }
    if (candidates.length === 0) {
      return canFallbackHub
        ? { kind: 'fallback_hub' }
        : { kind: 'error', error: 'storage_presign_bad_response', message: '外部存储未返回有效上传地址' };
    }
    // Plain web browsers forbid sending a Cookie header via fetch(); fall back to Hub when <= 12 MiB,
    // or surface a clear browser limitation error when > 12 MiB (never waste bandwidth into Hub 413).
    if (opts.isPlainBrowser && hasForbiddenBrowserHeader(candidates[0].headers)) {
      if (canFallbackHub) return { kind: 'fallback_hub', corsFallback: true };
      return {
        kind: 'error',
        error: 'browser_cookie_forbidden',
        message: '浏览器环境无法直传超过 12MB 的 ModelScope 文件，请使用桌面客户端或切换为私有阿里云 OSS / AWS S3',
      };
    }

    let putOk = false;
    let abortedByUser = false;
    let lastErr: DirectUploadResult = { kind: 'error', error: 'storage_put_network', message: '直传外部存储连接失败' };
    const putTimeoutMs = opts.timeoutMs ?? computeUploadDeadlineMs(opts.bytes.byteLength);
    for (let attempt = 1; attempt <= maxAttempts; attempt++) {
      let sawTransient = false;
      let stopRetry = false;
      for (const cand of candidates) {
        if (opts.isPlainBrowser && hasForbiddenBrowserHeader(cand.headers)) {
          if (canFallbackHub) return { kind: 'fallback_hub', corsFallback: true };
          return {
            kind: 'error',
            error: 'browser_cookie_forbidden',
            message: '浏览器环境无法直传超过 12MB 的 ModelScope 文件，请使用桌面客户端或切换为私有阿里云 OSS / AWS S3',
          };
        }
        try {
          const putRes = await opts.fetchImpl(cand.url, {
            method: cand.method,
            headers: cand.headers,
            // Pass Uint8Array directly to avoid duplicating 100MB+ buffers through `new Blob([new Uint8Array(...)])`.
            body: opts.bytes as unknown as BodyInit,
            signal: opts.signal,
            timeoutMs: putTimeoutMs,
          });
          if (!putRes.ok) {
            lastErr = { kind: 'error', error: `storage_put_${putRes.status}`, message: `直传存储失败（HTTP ${putRes.status}）` };
            try { await putRes.body?.cancel?.(); } catch { /* ignore */ }
            if (isTransientUploadStatus(putRes.status)) sawTransient = true;
            continue;
          }
          const ct = (putRes.headers.get('Content-Type') || '').toLowerCase();
          let rejected = false;
          if (ct.includes('application/json')) {
            const j: any = await putRes.json().catch(() => null);
            if ((typeof j?.Code === 'number' && j.Code !== 200) || j?.Success === false || j?.success === false) {
              lastErr = { kind: 'error', error: 'storage_put_rejected', message: String(j?.Message || '直传存储被拒绝') };
              rejected = true;
            }
          }
          if (!rejected) {
            putOk = true;
            break;
          }
        } catch (err) {
          const classified = classifyDirectPutError(err, opts.signal);
          lastErr = { kind: 'error', error: classified.error, message: classified.message };
          if (isAbortUploadError(err, opts.signal)) {
            abortedByUser = true;
            stopRetry = true;
            break;
          }
          if (classified.abortLoop) {
            stopRetry = true;
            break;
          }
          if (isTransientUploadError(err, opts.signal)) sawTransient = true;
        }
      }
      if (putOk || stopRetry || !sawTransient || attempt >= maxAttempts) break;
      const slept = await sleepWithAbort(computeUploadRetryDelayMs(attempt, opts.retryDelayMs), opts.signal);
      if (!slept) {
        abortedByUser = true;
        lastErr = { kind: 'error', error: 'storage_put_timeout', message: '直传外部存储超时或已取消，请检查上行网络后重试' };
        break;
      }
    }
    if (!putOk) {
      if (canFallbackHub && !opts.signal?.aborted && !abortedByUser) {
        return opts.isPlainBrowser
          ? { kind: 'fallback_hub', corsFallback: true }
          : { kind: 'fallback_hub', degradedFallback: true };
      }
      return lastErr;
    }
  }

  let completeRes: Response;
  try {
    completeRes = await fetchWithTransientRetry(
      opts.fetchImpl,
      `${base}/api/uploads/complete`,
      {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${opts.token}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ file_id: presignBody.file_id }),
        signal: opts.signal,
      },
      { maxAttempts, retryDelayMs: opts.retryDelayMs, signal: opts.signal },
    );
  } catch (err) {
    if (isAbortUploadError(err, opts.signal)) {
      return { kind: 'error', error: 'storage_complete_aborted', message: '上传已取消' };
    }
    if (canFallbackHub) return { kind: 'fallback_hub', degradedFallback: true };
    return { kind: 'error', error: 'storage_complete_network', message: '完成直传确认失败' };
  }

  const completeBody: any = await completeRes.json().catch(() => null);
  if (!completeRes.ok || !completeBody?.ok || typeof completeBody.file_id !== 'string') {
    if (canFallbackHub && completeRes.status !== 401 && completeRes.status !== 403 && completeRes.status !== 413 && completeRes.status !== 429) {
      return { kind: 'fallback_hub', degradedFallback: true };
    }
    return {
      kind: 'error',
      error: String(completeBody?.error || `HTTP ${completeRes.status}`),
      message: String(completeBody?.message || completeBody?.error || `HTTP ${completeRes.status}`),
    };
  }
  return {
    kind: 'uploaded',
    file: {
      file_id: completeBody.file_id,
      path: typeof completeBody.path === 'string' ? completeBody.path : '',
      url: typeof completeBody.url === 'string' ? completeBody.url : `/api/files/${completeBody.file_id}`,
      size: typeof completeBody.size === 'number' ? completeBody.size : opts.bytes.byteLength,
      mime: typeof completeBody.mime === 'string' ? completeBody.mime : opts.mime,
      storage_provider: typeof completeBody.storage_provider === 'string' ? completeBody.storage_provider : presignBody.provider,
    },
  };
}

/**
 * Pure native (iOS / Android) direct upload orchestrator used by `src/attach.ts`.
 * Extracted here with injectable `putFile` so Tier 1 -> Tier 2 -> Tier 3 and >12 MiB
 * presign 5xx behavior are directly unit-testable without RN runtime dependencies.
 */
export async function tryNativeDirectUpload(opts: {
  serverUrl: string;
  token: string;
  networkId?: string;
  purpose?: string;
  name: string;
  mime: string;
  size: number;
  sha256?: string;
  timeoutMessage: string;
  fetchImpl: DirectFetchLike;
  putFile: (url: string, headers: Record<string, string>) => Promise<{ status: number } | null>;
  signal?: AbortSignal;
  /** Optional max attempts for transient 502/503/504/408/network retries (default 3). */
  maxAttempts?: number;
  /** Optional retry backoff delay override (ms or callback; tests pass 0 for instant execution). */
  retryDelayMs?: UploadRetryDelayOption;
}): Promise<DirectUploadResult> {
  const base = opts.serverUrl.replace(/\/+$/, '');
  const canFallbackHub = opts.size <= HUB_LOCAL_FALLBACK_MAX_BYTES;
  const maxAttempts = normalizeUploadMaxAttempts(opts.maxAttempts);

  let presignRes: Response;
  try {
    presignRes = await fetchWithTransientRetry(
      opts.fetchImpl,
      `${base}/api/uploads/presign`,
      {
        method: 'POST',
        headers: { Authorization: `Bearer ${opts.token}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: opts.name,
          mime: opts.mime,
          size: opts.size,
          ...(opts.sha256 ? { sha256: opts.sha256 } : {}),
          ...(opts.networkId ? { network_id: opts.networkId } : {}),
          ...(opts.purpose ? { purpose: opts.purpose } : {}),
        }),
        signal: opts.signal,
      },
      { maxAttempts, retryDelayMs: opts.retryDelayMs, signal: opts.signal },
    );
  } catch (err) {
    if (isAbortUploadError(err, opts.signal)) {
      return { kind: 'error', error: 'storage_presign_aborted', message: '上传已取消' };
    }
    return canFallbackHub
      ? { kind: 'fallback_hub' }
      : { kind: 'error', error: 'storage_presign_network', message: '请求外部存储预签名失败' };
  }

  if (presignRes.status === 404 || presignRes.status === 405 || presignRes.status === 501) {
    return { kind: 'fallback_hub' };
  }
  const presignBody: any = await presignRes.json().catch(() => null);
  if (!presignRes.ok) {
    if (
      presignRes.status === 401
      || presignRes.status === 403
      || presignRes.status === 413
      || presignRes.status === 429
      || !canFallbackHub
    ) {
      return {
        kind: 'error',
        error: String(presignBody?.error || `HTTP ${presignRes.status}`),
        message: String(presignBody?.message || presignBody?.error || `HTTP ${presignRes.status}`),
        limitBytes: typeof presignBody?.limit_bytes === 'number' ? presignBody.limit_bytes : undefined,
      };
    }
    return { kind: 'fallback_hub' };
  }
  if (!presignBody?.ok || presignBody.mode !== 'direct' || typeof presignBody.file_id !== 'string') {
    return { kind: 'fallback_hub' };
  }

  let putSucceeded = !!presignBody.skip_upload;
  let abortedByUser = false;
  let lastPutErr: DirectUploadResult = { kind: 'error', error: 'storage_put_network', message: '直传外部存储连接失败' };

  if (!presignBody.skip_upload) {
    const putCandidates: Array<{ url: string; headers: Record<string, string> }> = [];
    if (typeof presignBody.upload?.url === 'string' && presignBody.upload.url) {
      const resolvedUrl = resolvePresignedTargetUrl(base, presignBody.upload.url);
      if (resolvedUrl) {
        putCandidates.push({
          url: resolvedUrl,
          headers: cleanHeaders(presignBody.upload.headers),
        });
      }
    }
    if (typeof presignBody.fallback_upload?.url === 'string' && presignBody.fallback_upload.url) {
      const resolvedUrl = resolvePresignedTargetUrl(base, presignBody.fallback_upload.url);
      if (resolvedUrl) {
        putCandidates.push({
          url: resolvedUrl,
          headers: cleanHeaders(presignBody.fallback_upload.headers),
        });
      }
    }
    if (putCandidates.length === 0) {
      return canFallbackHub
        ? { kind: 'fallback_hub' }
        : { kind: 'error', error: 'storage_presign_bad_response', message: '外部存储未返回有效上传地址' };
    }
    for (let attempt = 1; attempt <= maxAttempts; attempt++) {
      let sawTransient = false;
      let stopRetry = false;
      for (const cand of putCandidates) {
        let putRes: { status: number } | null;
        try {
          putRes = await opts.putFile(cand.url, cand.headers);
        } catch (err) {
          if (isAbortUploadError(err, opts.signal)) {
            abortedByUser = true;
            stopRetry = true;
            lastPutErr = { kind: 'error', error: 'storage_put_timeout', message: opts.timeoutMessage };
            break;
          }
          lastPutErr = { kind: 'error', error: 'storage_put_network', message: '直传外部存储连接失败' };
          if (isTransientUploadError(err, opts.signal)) sawTransient = true;
          continue;
        }
        if (!putRes) {
          lastPutErr = { kind: 'error', error: 'storage_put_timeout', message: opts.timeoutMessage };
          continue;
        }
        if (putRes.status >= 200 && putRes.status < 300) {
          putSucceeded = true;
          break;
        }
        lastPutErr = putRes.status > 0
          ? { kind: 'error', error: `storage_put_${putRes.status}`, message: `直传存储失败（HTTP ${putRes.status}）` }
          : { kind: 'error', error: 'storage_put_network', message: '直传外部存储连接失败' };
        if (isTransientUploadStatus(putRes.status)) sawTransient = true;
      }
      if (putSucceeded || stopRetry || !sawTransient || attempt >= maxAttempts) break;
      const slept = await sleepWithAbort(computeUploadRetryDelayMs(attempt, opts.retryDelayMs), opts.signal);
      if (!slept) {
        abortedByUser = true;
        lastPutErr = { kind: 'error', error: 'storage_put_timeout', message: opts.timeoutMessage };
        break;
      }
    }
  }

  if (!putSucceeded) {
    if (canFallbackHub && !opts.signal?.aborted && !abortedByUser) return { kind: 'fallback_hub', degradedFallback: true };
    return lastPutErr;
  }

  let completeRes: Response;
  try {
    completeRes = await fetchWithTransientRetry(
      opts.fetchImpl,
      `${base}/api/uploads/complete`,
      {
        method: 'POST',
        headers: { Authorization: `Bearer ${opts.token}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ file_id: presignBody.file_id }),
        signal: opts.signal,
      },
      { maxAttempts, retryDelayMs: opts.retryDelayMs, signal: opts.signal },
    );
  } catch (err) {
    if (isAbortUploadError(err, opts.signal)) {
      return { kind: 'error', error: 'storage_complete_aborted', message: '上传已取消' };
    }
    if (canFallbackHub) return { kind: 'fallback_hub', degradedFallback: true };
    return { kind: 'error', error: 'storage_complete_network', message: '完成直传确认失败' };
  }

  const completeBody: any = await completeRes.json().catch(() => null);
  if (!completeRes.ok || !completeBody?.ok || typeof completeBody.file_id !== 'string') {
    const hardAuthOrQuota = completeRes.status === 401
      || completeRes.status === 403
      || completeRes.status === 413
      || completeRes.status === 429;
    if (!hardAuthOrQuota && canFallbackHub) {
      return { kind: 'fallback_hub', degradedFallback: true };
    }
    return {
      kind: 'error',
      error: String(completeBody?.error || `HTTP ${completeRes.status}`),
      message: String(completeBody?.message || completeBody?.error || `HTTP ${completeRes.status}`),
    };
  }

  return {
    kind: 'uploaded',
    file: {
      file_id: completeBody.file_id,
      path: typeof completeBody.path === 'string' ? completeBody.path : '',
      url: typeof completeBody.url === 'string' ? completeBody.url : `/api/files/${completeBody.file_id}`,
      size: typeof completeBody.size === 'number' ? completeBody.size : opts.size,
      mime: typeof completeBody.mime === 'string' ? completeBody.mime : opts.mime,
      storage_provider: typeof completeBody.storage_provider === 'string' ? completeBody.storage_provider : presignBody.provider,
    },
  };
}

export type DirectDownloadTarget =
  | { kind: 'direct'; url: string; fallbackUrl?: string; headers: Record<string, string>; provider?: string }
  | { kind: 'hub' };

/**
 * Probe GET /api/files/:id/direct to bypass Hub bandwidth for externally stored files.
 * Safe against non-JSON mocks and older Hubs (cancels body without reading on non-JSON).
 */
export async function resolveDirectDownloadTarget(opts: {
  fileUrl: string;
  token: string;
  isPlainBrowser?: boolean;
  fetchImpl: DirectFetchLike;
}): Promise<DirectDownloadTarget> {
  const directUrl = directFileDescriptorUrl(opts.fileUrl);
  if (!directUrl) return { kind: 'hub' };
  try {
    const res = await opts.fetchImpl(directUrl, {
      method: 'GET',
      headers: { Authorization: `Bearer ${opts.token}` },
    });
    const ct = (res.headers?.get?.('content-type') || '').toLowerCase();
    if (!res.ok || !ct.includes('application/json')) {
      try { await res.body?.cancel?.(); } catch { /* ignore */ }
      return { kind: 'hub' };
    }
    const body: any = await res.json().catch(() => null);
    if (body?.ok === true && body.mode === 'direct' && typeof body.url === 'string' && body.url) {
      const headers = cleanHeaders(body.headers);
      if (opts.isPlainBrowser && hasForbiddenBrowserHeader(headers)) {
        return { kind: 'hub' };
      }
      const origin = (() => { try { return new URL(opts.fileUrl).origin; } catch { return ''; } })();
      const resolvedUrl = origin ? resolvePresignedTargetUrl(origin, body.url) : body.url;
      if (!resolvedUrl) return { kind: 'hub' };
      const resolvedFallback = typeof body.fallback_url === 'string' && body.fallback_url
        ? (origin ? resolvePresignedTargetUrl(origin, body.fallback_url) : body.fallback_url)
        : '';
      return {
        kind: 'direct',
        url: resolvedUrl,
        ...(resolvedFallback ? { fallbackUrl: resolvedFallback } : {}),
        headers,
        provider: typeof body.provider === 'string' ? body.provider : undefined,
      };
    }
    return { kind: 'hub' };
  } catch {
    return { kind: 'hub' };
  }
}
