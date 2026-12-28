// #6946 (parent #6926 / #6925) — Mobile QR / short-link pairing URI validation & /api/auth/pair/redeem client.
import { parseQrPairUri, type QrPairParseResult, type QrPairRejectReason } from './qr-pair-uri';
import { classifyPairRedeemError, describeOnboardingError, type OnboardingErrorCode } from './onboarding-hub-choice';
import { parseRetryAfterMs } from './login-flow';

export const parsePairUri = parseQrPairUri;
export type { QrPairParseResult, QrPairRejectReason };

export type PairRedeemErrorCode =
  | 'invalid_uri' | 'pair_expired' | 'pair_used' | 'pair_disabled'
  | 'rate_limited' | 'tunnel_offline' | 'tunnel_disconnected'
  | 'network_error' | 'unknown';

export type PairRedeemResult =
  | { ok: true; token: string; user: { username: string; display_name?: string | null }; network_id?: string; hub_url: string }
  | { ok: false; code: PairRedeemErrorCode; status: number; retry_after_ms?: number; reject_reason?: QrPairRejectReason; detail?: string };

export type PairRedeemFetchLike = (input: string, init?: { method?: string; headers?: Record<string, string>; body?: string; signal?: AbortSignal }) => Promise<{
  ok: boolean; status: number; headers?: { get?: (k: string) => string | null }; text: () => Promise<string>;
}>;

const REDEEM_TIMEOUT_MS = 12_000;
const TRUSTED_HUB_RE = /^https:\/\/[a-z0-9][a-z0-9-]{2,31}\.h\.anet\.sh$/i;

export function createScanDedupeGuard() {
  let locked = false;
  let lastRaw = '';
  return {
    tryAcquire(raw: string): boolean {
      const clean = typeof raw === 'string' ? raw.trim() : '';
      if (!clean || locked) return false;
      locked = true;
      lastRaw = clean;
      return true;
    },
    release(): void { locked = false; },
    isLocked: (): boolean => locked,
    lastScanned: (): string => lastRaw,
  };
}

export async function redeemPairCode(input: {
  hubUrl: string;
  pairCode: string;
  clientLabel?: string;
  clientKind?: string;
  fetcher?: PairRedeemFetchLike;
  resolveNetworkId?: (cfg: { serverUrl: string; token: string }) => Promise<string | undefined>;
}): Promise<PairRedeemResult> {
  const hubUrl = (input.hubUrl ?? '').trim().replace(/\/+$/, '');
  const pairCode = (input.pairCode ?? '').trim();
  if (!TRUSTED_HUB_RE.test(hubUrl) || !pairCode) {
    return { ok: false, code: 'invalid_uri', status: 0, reject_reason: !TRUSTED_HUB_RE.test(hubUrl) ? 'untrusted_host' : 'missing_pair_code' };
  }
  const ctrl = new AbortController(), timer = setTimeout(() => ctrl.abort(), REDEEM_TIMEOUT_MS);
  try {
    const res = await (input.fetcher ?? globalThis.fetch)(`${hubUrl}/api/auth/pair/redeem`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      signal: ctrl.signal,
      body: JSON.stringify({
        pair_code: pairCode,
        ...(input.clientLabel ? { client_label: input.clientLabel } : {}),
        ...(input.clientKind ? { client_kind: input.clientKind } : {}),
      }),
    });
    const retryHeader = res.headers?.get?.('retry-after') ?? res.headers?.get?.('Retry-After') ?? null;
    const text = await res.text();
    let data: Record<string, unknown> | null = null;
    try { data = text ? JSON.parse(text) as Record<string, unknown> : null; } catch { data = null; }
    if (!res.ok || data?.ok === false) {
      const errorCode = typeof data?.error === 'string' ? data.error : undefined;
      const mapped = classifyPairRedeemError(res.status, errorCode);
      const code: PairRedeemErrorCode = mapped === 'network_unreachable' ? 'network_error' : mapped as PairRedeemErrorCode;
      const retry_after_ms = parseRetryAfterMs(data?.retry_after_ms, retryHeader);
      return { ok: false, code, status: res.status, ...(retry_after_ms ? { retry_after_ms } : {}), ...(errorCode ? { detail: errorCode } : {}) };
    }
    const token = String(data?.token ?? data?.user_token ?? data?.access_token ?? '');
    if (!token) return { ok: false, code: 'unknown', status: res.status };
    const rawUser = (data?.user && typeof data.user === 'object' ? data.user : null) as Record<string, unknown> | null;
    const username = String(rawUser?.username ?? data?.username ?? 'owner');
    const display_name = typeof rawUser?.display_name === 'string' ? rawUser.display_name : null;
    let network_id = typeof data?.network_id === 'string' && data.network_id ? data.network_id
      : typeof data?.default_network_id === 'string' && data.default_network_id ? data.default_network_id : undefined;
    if (!network_id && input.resolveNetworkId) {
      network_id = await input.resolveNetworkId({ serverUrl: hubUrl, token }).catch(() => undefined);
    }
    return { ok: true, token, user: { username, display_name }, ...(network_id ? { network_id } : {}), hub_url: hubUrl };
  } catch {
    return { ok: false, code: 'network_error', status: 0 };
  } finally {
    clearTimeout(timer);
  }
}

export async function redeemPairUri(
  rawUri: string,
  opts: { clientLabel?: string; clientKind?: string; fetcher?: PairRedeemFetchLike; resolveNetworkId?: (cfg: { serverUrl: string; token: string }) => Promise<string | undefined> } = {},
): Promise<PairRedeemResult> {
  const parsed = parsePairUri(rawUri);
  if (!parsed.ok) return { ok: false, code: 'invalid_uri', status: 0, reject_reason: parsed.reason };
  return redeemPairCode({ hubUrl: parsed.hub_url, pairCode: parsed.pair_code, ...opts });
}

export function describePairRedeemError(
  err: Extract<PairRedeemResult, { ok: false }>,
  lang: 'zh' | 'en',
): { title: string; guidance: string } {
  if (err.code === 'invalid_uri') {
    if (err.reject_reason === 'forbidden_token') {
      return lang === 'en'
        ? { title: 'Unsafe link blocked', guidance: 'This link contains a long-lived credential and cannot be used for QR pairing. Generate a fresh code on your computer.' }
        : { title: '已拦截不安全链接', guidance: '该链接包含长期凭据，不能用于扫码配对，请在电脑端重新生成配对二维码。' };
    }
    return lang === 'en'
      ? { title: 'Unrecognized pairing code', guidance: 'Scan the ANet pairing QR code on your computer or paste a valid https://anet.sh/h/...#pair=... link.' }
      : { title: '无法识别这个配对二维码或链接', guidance: '请扫描电脑端 ANet 生成的配对二维码，或粘贴完整的 https://anet.sh/h/...#pair=... 配对链接。' };
  }
  const mapped: OnboardingErrorCode = err.code === 'network_error' ? 'network_unreachable' : err.code;
  const desc = describeOnboardingError(mapped, lang, { retryAfterMs: err.retry_after_ms });
  return { title: desc.title, guidance: desc.guidance };
}
