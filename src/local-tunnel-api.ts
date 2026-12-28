// #6945 (parent #6926 / #6925) — Loopback-only Desktop Local Hub Tunnel & 120s Pair-Code API client (#4672).
import { isLoopbackHost } from './provider-create-options';
import { appFetch } from './app-fetch';

export type LocalTunnelState = 'off' | 'connecting' | 'online' | 'reconnecting' | 'sleeping' | 'error';
export type LocalTunnelTier = 'free' | 'pro' | 'team';
export type LocalTunnelStatus =
  | { supported: false }
  | {
      supported: true; enabled: boolean; state: LocalTunnelState; tier: LocalTunnelTier;
      slug: string | null; public_url: string | null; short_url: string | null;
      error_code: string | null; error_message: string | null; last_error: string | null;
    };

export interface LocalTunnelPairCode {
  pair_code: string; expires_at: string; expires_at_ms: number; ttl_seconds: number;
  public_url: string; short_url: string; slug: string; qr_uri: string;
}
export type LocalTunnelHubRef = { serverUrl: string; token: string };
export type TunnelFetchLike = (input: string, init?: { method?: string; headers?: Record<string, string>; body?: string; signal?: AbortSignal }) => Promise<{
  ok: boolean; status: number; text: () => Promise<string>;
}>;

const VALID_STATES = new Set<LocalTunnelState>(['off', 'connecting', 'online', 'reconnecting', 'sleeping', 'error']);
const VALID_TIERS = new Set<LocalTunnelTier>(['free', 'pro', 'team']);
const FORBIDDEN_TOKEN_RE = /(?:^|[^a-z0-9_])(?:utok_|ntok_)/i;
const TIMEOUT_MS = 10_000;

export class LocalTunnelApiError extends Error {
  constructor(message: string, readonly status: number) { super(message); }
}

/** Only loopback local Hub endpoints (127.0.0.1 / localhost / [::1]) may activate tunnel control. */
export function isLoopbackHubUrl(serverUrl: string): boolean {
  const raw = typeof serverUrl === 'string' ? serverUrl.trim() : '';
  if (!raw) return false;
  try {
    const u = new URL(raw);
    return (u.protocol === 'http:' || u.protocol === 'https:') && !u.username && !u.password && isLoopbackHost(u.hostname);
  } catch { return false; }
}

export const isDesktopLoopbackEligible = (serverUrl: string, isDesktop: boolean): boolean => Boolean(isDesktop && isLoopbackHubUrl(serverUrl));
export const remainingPairSeconds = (expiresAtMs: number, nowMs: number = Date.now()): number => Math.max(0, Math.ceil((expiresAtMs - nowMs) / 1000));
export const isPairCodeExpired = (expiresAtMs: number, nowMs: number = Date.now()): boolean => remainingPairSeconds(expiresAtMs, nowMs) <= 0;
export const formatCountdown = (seconds: number): string => { const s = Math.max(0, Math.floor(seconds)); return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`; };

const TUNNEL_ERROR_COPY: Record<string, [string, string]> = {
  relay_unreachable: ['无法连接中转服务，请检查网络后刷新状态。', 'Cannot reach the relay service. Check your network and refresh.'],
  tunnel_offline: ['穿透隧道暂未在线，请稍后刷新或重新开启。', 'Tunnel is offline. Refresh or toggle remote access again.'],
  tunnel_disconnected: ['穿透连接已断开，正在尝试恢复。', 'Tunnel disconnected. Attempting to recover.'],
  auth_failed: ['本地 Hub 认证失效，请重新登录后再试。', 'Local Hub authentication failed. Please sign in again.'],
  rate_limited: ['操作过于频繁，请稍后再试。', 'Too many requests. Please wait a moment and retry.'],
  quota_exceeded: ['当前穿透配额已满，请稍后再试或升级套餐。', 'Tunnel quota reached. Try again later or upgrade your plan.'],
  config_missing: ['本地穿透配置缺失，请重启本地 Hub 后再试。', 'Tunnel configuration is missing. Restart Local Hub and retry.'],
};

export function describeTunnelStatusError(status: LocalTunnelStatus | null, lang: 'zh' | 'en'): string | null {
  if (!status || !status.supported) return null;
  const msg = status.error_message?.trim() || '';
  const code = status.error_code?.trim().toLowerCase() || '';
  const legacy = status.last_error?.trim() || '';
  if (msg && msg.toLowerCase() !== code) return msg;
  if (code && TUNNEL_ERROR_COPY[code]) return lang === 'en' ? TUNNEL_ERROR_COPY[code][1] : TUNNEL_ERROR_COPY[code][0];
  if (legacy && legacy.toLowerCase() !== code) return legacy;
  return code || null;
}

export const shouldPollTunnelStatus = (status: LocalTunnelStatus | null): boolean =>
  Boolean(status && status.supported && (
    status.state === 'connecting' || status.state === 'reconnecting'
    || (status.enabled && status.state !== 'online' && status.state !== 'error')
  ));

export function startTunnelStatusPolling(opts: {
  poll: (signal: AbortSignal) => Promise<LocalTunnelStatus>;
  onStatus: (next: LocalTunnelStatus) => void;
  intervalMs?: number;
  maxTicks?: number;
}): () => void {
  const intervalMs = opts.intervalMs ?? 2_000, maxTicks = opts.maxTicks ?? 30;
  let stopped = false, inFlight = false, ticks = 0;
  let activeCtrl: AbortController | null = null;
  let timer: ReturnType<typeof setInterval> | null = null;

  const stop = () => {
    if (stopped) return;
    stopped = true;
    if (timer) { clearInterval(timer); timer = null; }
    if (activeCtrl) { activeCtrl.abort(); activeCtrl = null; }
  };

  const runTick = () => {
    if (stopped || inFlight) return;
    if (ticks >= maxTicks) { stop(); return; }
    ticks++;
    inFlight = true;
    const ctrl = new AbortController();
    activeCtrl = ctrl;
    void opts.poll(ctrl.signal).then(next => {
      if (stopped || ctrl.signal.aborted) return;
      opts.onStatus(next);
      if (!shouldPollTunnelStatus(next)) stop();
    }).catch(() => { /* transient poll failure retries on next bounded tick */ }).finally(() => {
      if (activeCtrl === ctrl) activeCtrl = null;
      inFlight = false;
      if (ticks >= maxTicks) stop();
    });
  };

  timer = setInterval(runTick, intervalMs);
  return stop;
}

export function localTunnelBadgeColors(state: LocalTunnelState, mode: 'light' | 'dark', fallback: { fg: string; bg: string }): { fg: string; bg: string } {
  if (state === 'online') return mode === 'light' ? { fg: '#15803d', bg: '#ecfdf5' } : { fg: '#4ade80', bg: '#12261a' };
  if (state === 'error') return mode === 'light' ? { fg: '#b91c1c', bg: '#fff1f2' } : { fg: '#f87171', bg: '#291417' };
  if (state === 'connecting' || state === 'reconnecting' || state === 'sleeping') return mode === 'light' ? { fg: '#a34a08', bg: '#fffbeb' } : { fg: '#fbbf24', bg: '#292112' };
  return fallback;
}

function parseStatus(data: Record<string, unknown>): LocalTunnelStatus {
  if (data.supported === false) return { supported: false };
  const rawState = typeof data.state === 'string' ? data.state.trim().toLowerCase() : 'off';
  const state: LocalTunnelState = VALID_STATES.has(rawState as LocalTunnelState) ? (rawState as LocalTunnelState) : 'off';
  const rawTier = typeof data.tier === 'string' ? data.tier.trim().toLowerCase() : 'free';
  const tier: LocalTunnelTier = VALID_TIERS.has(rawTier as LocalTunnelTier) ? (rawTier as LocalTunnelTier) : 'free';
  const error_code = typeof data.error_code === 'string' && data.error_code.trim() ? data.error_code.trim() : null;
  const error_message = typeof data.error_message === 'string' && data.error_message.trim() ? data.error_message.trim() : null;
  const legacy_error = typeof data.last_error === 'string' && data.last_error.trim() ? data.last_error.trim() : null;
  return {
    supported: true, enabled: typeof data.enabled === 'boolean' ? data.enabled : state !== 'off', state, tier,
    slug: typeof data.slug === 'string' && data.slug ? data.slug : null,
    public_url: typeof data.public_url === 'string' && data.public_url ? data.public_url : null,
    short_url: typeof data.short_url === 'string' && data.short_url ? data.short_url : null,
    error_code, error_message, last_error: error_message ?? legacy_error ?? error_code,
  };
}

async function tunnelRequest(
  cfg: LocalTunnelHubRef, path: string, method: 'GET' | 'POST', fetcher: TunnelFetchLike = appFetch, externalSignal?: AbortSignal,
): Promise<{ unsupported: true } | { unsupported: false; data: Record<string, unknown> }> {
  if (!isLoopbackHubUrl(cfg.serverUrl)) return { unsupported: true };
  const base = cfg.serverUrl.trim().replace(/\/+$/, '');
  const ctrl = new AbortController(), timer = setTimeout(() => ctrl.abort(), TIMEOUT_MS);
  const onExternalAbort = () => ctrl.abort();
  if (externalSignal) {
    if (externalSignal.aborted) { clearTimeout(timer); ctrl.abort(); }
    else externalSignal.addEventListener('abort', onExternalAbort, { once: true });
  }
  try {
    const res = await fetcher(`${base}${path}`, {
      method, headers: { Authorization: `Bearer ${cfg.token}`, 'Content-Type': 'application/json' }, signal: ctrl.signal,
    });
    if (res.status === 404 || res.status === 405 || res.status === 501 || res.status === 403) return { unsupported: true };
    const text = await res.text();
    let data: Record<string, unknown> | null = null;
    try { data = text ? JSON.parse(text) as Record<string, unknown> : null; } catch { data = null; }
    if (!res.ok || data?.ok === false) throw new LocalTunnelApiError(String(data?.error_message ?? data?.error ?? data?.message ?? `HTTP ${res.status}`), res.status);
    return { unsupported: false, data: data ?? {} };
  } finally {
    clearTimeout(timer);
    externalSignal?.removeEventListener('abort', onExternalAbort);
  }
}

export const fetchLocalTunnelStatus = async (cfg: LocalTunnelHubRef, fetcher?: TunnelFetchLike, signal?: AbortSignal): Promise<LocalTunnelStatus> => {
  const res = await tunnelRequest(cfg, '/api/local/tunnel/status', 'GET', fetcher, signal);
  return res.unsupported ? { supported: false } : parseStatus(res.data);
};
export const enableLocalTunnel = async (cfg: LocalTunnelHubRef, fetcher?: TunnelFetchLike): Promise<LocalTunnelStatus> => {
  const res = await tunnelRequest(cfg, '/api/local/tunnel/enable', 'POST', fetcher);
  return res.unsupported ? { supported: false } : parseStatus(res.data);
};
export const disableLocalTunnel = async (cfg: LocalTunnelHubRef, fetcher?: TunnelFetchLike): Promise<LocalTunnelStatus> => {
  const res = await tunnelRequest(cfg, '/api/local/tunnel/disable', 'POST', fetcher);
  return res.unsupported ? { supported: false } : parseStatus(res.data);
};
export const rotateLocalTunnelSlug = async (cfg: LocalTunnelHubRef, fetcher?: TunnelFetchLike): Promise<LocalTunnelStatus> => {
  const res = await tunnelRequest(cfg, '/api/local/tunnel/rotate-slug', 'POST', fetcher);
  return res.unsupported ? { supported: false } : parseStatus(res.data);
};

export async function createLocalTunnelPairCode(cfg: LocalTunnelHubRef, fetcher?: TunnelFetchLike, nowMs: number = Date.now()): Promise<LocalTunnelPairCode> {
  const res = await tunnelRequest(cfg, '/api/local/tunnel/pair-code', 'POST', fetcher);
  if (res.unsupported) throw new LocalTunnelApiError('local_tunnel_unsupported', 404);
  const d = res.data, qr_uri = typeof d.qr_uri === 'string' ? d.qr_uri.trim() : '', pair_code = typeof d.pair_code === 'string' ? d.pair_code.trim() : '';
  if (!qr_uri || !pair_code) throw new LocalTunnelApiError('invalid_pair_code_response', 500);
  if (FORBIDDEN_TOKEN_RE.test(qr_uri) || FORBIDDEN_TOKEN_RE.test(pair_code)) throw new LocalTunnelApiError('forbidden_token_in_qr_uri', 500);
  const ttl_seconds = typeof d.ttl_seconds === 'number' && d.ttl_seconds > 0 ? Math.floor(d.ttl_seconds) : 120;
  const expires_at = typeof d.expires_at === 'string' && d.expires_at ? d.expires_at : new Date(nowMs + ttl_seconds * 1000).toISOString();
  const parsedMs = Date.parse(expires_at);
  return {
    pair_code, expires_at, expires_at_ms: Number.isFinite(parsedMs) ? parsedMs : nowMs + ttl_seconds * 1000, ttl_seconds,
    public_url: typeof d.public_url === 'string' ? d.public_url : '', short_url: typeof d.short_url === 'string' ? d.short_url : '',
    slug: typeof d.slug === 'string' ? d.slug : '', qr_uri,
  };
}
