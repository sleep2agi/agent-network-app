// #6929 (parent #6926 / #6925) — Strict allowlist parser & builder for Track 1 pairing QR URIs (#6925 v1).
export const ANET_SHORT_LINK_ORIGIN = 'https://anet.sh';
export const ANET_TUNNEL_SUFFIX = '.h.anet.sh';
export const TUNNEL_SLUG_RE = /^[a-z0-9][a-z0-9-]{2,31}$/;
export const PAIR_CODE_RE = /^[A-Za-z0-9_-]{8,128}$/;

const MAX_QR_URI_LENGTH = 512;
const FORBIDDEN_TOKEN_RE = /(?:^|[^a-z0-9_])(?:utok_|ntok_)/i;
const SHORT_PATH_RE = /^\/h\/([^/]+)\/?$/;

export type QrPairUriFormat = 'short' | 'direct';
export type QrPairRejectReason =
  | 'empty' | 'too_long' | 'invalid_url' | 'non_https' | 'untrusted_host'
  | 'invalid_slug' | 'forbidden_token' | 'pair_in_query'
  | 'missing_pair_code' | 'invalid_pair_code' | 'unsupported_version';

export type QrPairParseResult =
  | { ok: true; format: QrPairUriFormat; slug: string; pair_code: string; version: 1; hub_url: string; short_url: string }
  | { ok: false; reason: QrPairRejectReason };

export const isValidTunnelSlug = (slug: string): boolean => TUNNEL_SLUG_RE.test(slug) && !slug.endsWith('-');

export function parseQrPairUri(raw: string): QrPairParseResult {
  const trimmed = typeof raw === 'string' ? raw.trim() : '';
  if (!trimmed) return { ok: false, reason: 'empty' };
  if (trimmed.length > MAX_QR_URI_LENGTH) return { ok: false, reason: 'too_long' };
  if (FORBIDDEN_TOKEN_RE.test(trimmed)) return { ok: false, reason: 'forbidden_token' };

  let url: URL;
  try { url = new URL(trimmed); } catch { return { ok: false, reason: 'invalid_url' }; }
  if (url.protocol !== 'https:') return { ok: false, reason: 'non_https' };
  if (url.username || url.password) return { ok: false, reason: 'invalid_url' };
  if (url.port) return { ok: false, reason: 'untrusted_host' };
  for (const key of url.searchParams.keys()) {
    const k = key.toLowerCase();
    if (k === 'pair' || k === 'pair_code' || k === 'ticket') return { ok: false, reason: 'pair_in_query' };
  }

  const host = url.hostname.toLowerCase();
  let format: QrPairUriFormat, slug: string;
  if (host === 'anet.sh') {
    const match = SHORT_PATH_RE.exec(url.pathname);
    if (!match) return { ok: false, reason: 'untrusted_host' };
    format = 'short'; slug = match[1].toLowerCase();
  } else if (host.endsWith(ANET_TUNNEL_SUFFIX)) {
    if (url.pathname !== '' && url.pathname !== '/') return { ok: false, reason: 'untrusted_host' };
    const candidate = host.slice(0, -ANET_TUNNEL_SUFFIX.length);
    if (!candidate || candidate.includes('.')) return { ok: false, reason: 'untrusted_host' };
    format = 'direct'; slug = candidate;
  } else {
    return { ok: false, reason: 'untrusted_host' };
  }
  if (!isValidTunnelSlug(slug)) return { ok: false, reason: 'invalid_slug' };

  const params = new URLSearchParams(url.hash.startsWith('#') ? url.hash.slice(1) : '');
  const pairCode = params.get('pair')?.trim() ?? '';
  if (!pairCode) return { ok: false, reason: 'missing_pair_code' };
  if (FORBIDDEN_TOKEN_RE.test(pairCode)) return { ok: false, reason: 'forbidden_token' };
  if (!PAIR_CODE_RE.test(pairCode)) return { ok: false, reason: 'invalid_pair_code' };
  const v = params.get('v');
  if (v !== null && v !== '1') return { ok: false, reason: 'unsupported_version' };

  return {
    ok: true, format, slug, pair_code: pairCode, version: 1,
    hub_url: `https://${slug}${ANET_TUNNEL_SUFFIX}`,
    short_url: `${ANET_SHORT_LINK_ORIGIN}/h/${slug}`,
  };
}

export function buildQrPairUri(slug: string, pairCode: string, format: QrPairUriFormat = 'short'): string {
  const cleanSlug = slug.trim().toLowerCase(), cleanCode = pairCode.trim();
  if (!isValidTunnelSlug(cleanSlug)) throw new Error('invalid_tunnel_slug');
  if (!PAIR_CODE_RE.test(cleanCode) || FORBIDDEN_TOKEN_RE.test(cleanCode)) throw new Error('invalid_pair_code');
  const base = format === 'direct' ? `https://${cleanSlug}${ANET_TUNNEL_SUFFIX}` : `${ANET_SHORT_LINK_ORIGIN}/h/${cleanSlug}`;
  return `${base}#pair=${encodeURIComponent(cleanCode)}&v=1`;
}
