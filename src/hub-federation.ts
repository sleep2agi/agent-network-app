// RFC-044 PR5 (#41) — Client API adapter, pure validation helpers, and federated origin parser
// for Cross-Hub Federation (aligned with sleep2agi/agent-network PR2 #4745 & PR3 #4748).
//
// Security invariants:
// - Always sends user Bearer token in Authorization header (never URL query param, never ntok_).
// - PUT /api/federation/peers/:peer_id/routes strictly sends ONE direction per call:
//   inbound -> exposed_aliases only (allowed_senders: []), outbound -> allowed_senders only (exposed_aliases: []).
// - Old Hubs or Hubs with federation disabled (404/405/501/503 / federation_disabled) degrade cleanly to `code: 'disabled'`.
import type { HubConfig, HubNode } from './api';
import { appFetch } from './app-fetch';
import { maskedHubHost } from './mask-hub-address';
import { canManageUsers, pickDefaultNetworkId, type AuthMe } from './user-admin';

export const FEDERATION_TIMEOUT_MS = 12_000;
export const FEDERATION_FINGERPRINT_RE = /^[a-f0-9]{64}$/;
// Intersection of client spec and backend PEER_NAME_RE (/^[\p{L}\p{N}_-]{1,48}$/u):
// lowercase ASCII letters/digits, underscore, hyphen, 1..48 chars, starting with [a-z0-9].
export const FEDERATION_PEER_NAME_RE = /^[a-z0-9][a-z0-9_-]{0,47}$/;
export const FEDERATION_MAX_ALIASES = 256;
export const FEDERATION_PAIR_BUNDLE_PREFIX = 'anet-fed-pair:v1:';
export const FEDERATION_PAIRING_STATE_STORAGE_KEY = 'federation_pairing_state_v1';
export const FEDERATION_PAIRING_TTL_MS = 15 * 60 * 1000;

export type FederationPeerStatus = 'active' | 'suspended' | 'revoked';

export interface FederationSelfInfo {
  hub_id: string;
  public_key: string;
  key_id: string;
  fingerprint: string;
  federation_version: number;
}

export interface FederationRoute {
  direction: 'inbound' | 'outbound';
  exposed_aliases: string[];
  allowed_senders: string[];
}

export interface FederationPeer {
  peer_id: string;
  peer_hub_id: string;
  peer_name: string;
  management_network_id: string;
  base_url: string;
  public_key: string;
  key_id: string;
  fingerprint: string;
  status: FederationPeerStatus;
  requests_per_minute: number;
  routes: FederationRoute[];
}

export interface FederationInviteResult {
  code: string;
  fingerprint: string;
  expires_at: number;
}

export interface FederationAcceptResult {
  ok: true;
  peer_id: string;
  status: FederationPeerStatus;
}

export type FederationErrorCode =
  | 'disabled'
  | 'public_url_required'
  | 'forbidden'
  | 'peer_conflict'
  | 'invite_unavailable'
  | 'peer_revoked'
  | 'not_found'
  | 'invalid'
  | 'network'
  | 'error';

export type FederationResult<T> =
  | { ok: true; data: T }
  | { ok: false; code: FederationErrorCode; status?: number; message?: string };

export interface FederationRequestOptions {
  fetchImpl?: typeof appFetch;
  timeoutMs?: number;
  signal?: AbortSignal;
}

export interface FederationOriginInfo {
  originType: 'federated';
  originPeerName: string;
  originAlias: string;
  originHubId: string;
  remoteTaskId: string;
  sourceLabel: string;
}

export interface WhitelistCandidateNode {
  alias: string;
  status?: string;
}

function normalizeBaseUrl(raw: string): string {
  return (raw || '').trim().replace(/\/+$/, '');
}

/** Matches backend authorize(): Hub admin OR current network owner/admin. */
export function canManageFederation(me: AuthMe | null | undefined, networkId: string | undefined): boolean {
  const effectiveNet = networkId || pickDefaultNetworkId(me);
  return canManageUsers(me, effectiveNet);
}

/** Federation management endpoints require a user token (utok_*), never a node token (ntok_*). */
export function isAllowedFederationToken(token: string | null | undefined): boolean {
  const clean = (token || '').trim();
  if (!clean) return false;
  if (clean.startsWith('ntok_')) return false;
  return true;
}

export function normalizeFingerprint(raw: string | null | undefined): string {
  return String(raw ?? '').trim().toLowerCase();
}

export function isValidFingerprint(raw: string | null | undefined): boolean {
  return FEDERATION_FINGERPRINT_RE.test(normalizeFingerprint(raw));
}

export function shortFingerprint(fp: string | null | undefined): string {
  const clean = normalizeFingerprint(fp);
  if (!clean) return '';
  return clean.length > 20 ? `${clean.slice(0, 8)}…${clean.slice(-8)}` : clean;
}

export function normalizePeerName(raw: string | null | undefined): string {
  return String(raw ?? '').trim().toLowerCase();
}

export function isValidPeerName(raw: string | null | undefined): boolean {
  return FEDERATION_PEER_NAME_RE.test(normalizePeerName(raw));
}

export type InviteDraftValidation =
  | { ok: true; peerFingerprint: string; peerName?: string }
  | { ok: false; field: 'fingerprint' | 'peerName'; reason: 'required' | 'invalid' };

export function validateInviteDraft(input: {
  peerFingerprint: string;
  peerName?: string;
}): InviteDraftValidation {
  const peerFingerprint = normalizeFingerprint(input.peerFingerprint);
  if (!peerFingerprint) return { ok: false, field: 'fingerprint', reason: 'required' };
  if (!FEDERATION_FINGERPRINT_RE.test(peerFingerprint)) {
    return { ok: false, field: 'fingerprint', reason: 'invalid' };
  }
  const peerName = normalizePeerName(input.peerName);
  if (peerName && !FEDERATION_PEER_NAME_RE.test(peerName)) {
    return { ok: false, field: 'peerName', reason: 'invalid' };
  }
  return peerName ? { ok: true, peerFingerprint, peerName } : { ok: true, peerFingerprint };
}

export type AcceptDraftValidation =
  | { ok: true; code: string; fingerprint: string; peerName: string }
  | { ok: false; field: 'code' | 'fingerprint' | 'peerName'; reason: 'required' | 'invalid' };

export function validateAcceptDraft(input: {
  code: string;
  fingerprint: string;
  peerName: string;
}): AcceptDraftValidation {
  const code = String(input.code ?? '').trim();
  if (!code) return { ok: false, field: 'code', reason: 'required' };
  const fingerprint = normalizeFingerprint(input.fingerprint);
  if (!fingerprint) return { ok: false, field: 'fingerprint', reason: 'required' };
  if (!FEDERATION_FINGERPRINT_RE.test(fingerprint)) {
    return { ok: false, field: 'fingerprint', reason: 'invalid' };
  }
  const peerName = normalizePeerName(input.peerName);
  if (!peerName) return { ok: false, field: 'peerName', reason: 'required' };
  if (!FEDERATION_PEER_NAME_RE.test(peerName)) {
    return { ok: false, field: 'peerName', reason: 'invalid' };
  }
  return { ok: true, code, fingerprint, peerName };
}

function dedupeAliases(list: readonly unknown[]): string[] {
  const out: string[] = [];
  const seen = new Set<string>();
  for (const item of list) {
    if (typeof item !== 'string') continue;
    const clean = item.trim();
    if (!clean || seen.has(clean)) continue;
    seen.add(clean);
    out.push(clean);
  }
  return out;
}

/** Extract inbound exposed_aliases and outbound allowed_senders from a peer's routes array. */
export function peerRouteSets(peer: Pick<FederationPeer, 'routes'> | null | undefined): {
  exposedAliases: string[];
  allowedSenders: string[];
} {
  const exposed: string[] = [];
  const allowed: string[] = [];
  for (const route of peer?.routes ?? []) {
    if (route.direction === 'inbound') exposed.push(...(route.exposed_aliases ?? []));
    if (route.direction === 'outbound') allowed.push(...(route.allowed_senders ?? []));
  }
  return {
    exposedAliases: dedupeAliases(exposed),
    allowedSenders: dedupeAliases(allowed),
  };
}

/** Filter Hub nodes to eligible local agent aliases (excludes host_supervisor & merges saved aliases). */
export function filterWhitelistCandidateNodes(
  nodes: readonly Partial<HubNode>[],
  savedAliases: readonly string[] = [],
): WhitelistCandidateNode[] {
  const byAlias = new Map<string, WhitelistCandidateNode>();
  for (const n of nodes) {
    const alias = typeof n.alias === 'string' ? n.alias.trim() : '';
    if (!alias) continue;
    if ((n as { node_type?: unknown }).node_type === 'host_supervisor') continue;
    if (alias.includes('@') || alias.includes('*')) continue;
    const rawStatus = (n as { status?: unknown }).status;
    byAlias.set(alias, { alias, status: typeof rawStatus === 'string' ? rawStatus : undefined });
  }
  for (const alias of savedAliases) {
    const clean = (alias || '').trim();
    if (!clean || byAlias.has(clean)) continue;
    byAlias.set(clean, { alias: clean });
  }
  return Array.from(byAlias.values()).sort((a, b) => a.alias.localeCompare(b.alias));
}

/**
 * Parse federated origin metadata from task/inbox `meta_json` (string or object).
 * Strictly checks `origin_type === 'federated'` so normal local messages never trigger false positives.
 */
export function federatedOriginFromMeta(
  metaOrJson: unknown,
  fallbackFrom?: string | null,
): FederationOriginInfo | null {
  let obj: Record<string, unknown> | null = null;
  if (typeof metaOrJson === 'string') {
    const trimmed = metaOrJson.trim();
    if (!trimmed) return null;
    try {
      const parsed = JSON.parse(trimmed);
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        obj = parsed as Record<string, unknown>;
      }
    } catch {
      return null;
    }
  } else if (metaOrJson && typeof metaOrJson === 'object' && !Array.isArray(metaOrJson)) {
    obj = metaOrJson as Record<string, unknown>;
  }
  if (!obj || obj.origin_type !== 'federated') return null;

  const originPeerName = typeof obj.origin_peer_name === 'string' ? obj.origin_peer_name.trim() : '';
  const originAlias = typeof obj.origin_alias === 'string' ? obj.origin_alias.trim() : '';
  const originHubId = typeof obj.origin_hub_id === 'string' ? obj.origin_hub_id.trim() : '';
  const remoteTaskId = typeof obj.remote_task_id === 'string' ? obj.remote_task_id.trim() : '';
  const fallback = typeof fallbackFrom === 'string' ? fallbackFrom.trim() : '';

  const sourceLabel = originAlias && originPeerName
    ? `${originAlias}@${originPeerName}`
    : (originPeerName || originAlias || fallback);

  return {
    originType: 'federated',
    originPeerName,
    originAlias,
    originHubId,
    remoteTaskId,
    sourceLabel,
  };
}

export function classifyFederationError(status: number, body: unknown): {
  code: FederationErrorCode;
  message?: string;
} {
  const obj = body && typeof body === 'object' && !Array.isArray(body)
    ? (body as Record<string, unknown>)
    : null;
  const errCode = typeof obj?.error === 'string' ? obj.error.trim() : '';
  const detail = typeof obj?.message === 'string' ? obj.message.trim() : errCode;

  if (errCode === 'federation_disabled') return { code: 'disabled', message: detail };
  if (errCode === 'federation_public_url_required') return { code: 'public_url_required', message: detail };
  if (errCode === 'peer_not_found') return { code: 'not_found', message: detail };
  if (errCode === 'peer_conflict') return { code: 'peer_conflict', message: detail };
  if (errCode === 'invite_unavailable') return { code: 'invite_unavailable', message: detail };
  if (errCode === 'peer_revoked') return { code: 'peer_revoked', message: detail };

  if (status === 404 || status === 405 || status === 501 || status === 503) {
    return { code: 'disabled', message: detail || `HTTP ${status}` };
  }
  if (status === 401 || status === 403) {
    return { code: 'forbidden', message: detail || `HTTP ${status}` };
  }
  if (status === 409) {
    return { code: 'peer_conflict', message: detail || `HTTP ${status}` };
  }
  if (status === 400 || status === 422) {
    return { code: 'invalid', message: detail || `HTTP ${status}` };
  }
  return { code: 'error', message: detail || (status ? `HTTP ${status}` : 'request_failed') };
}

async function readJsonSafe(res: Response): Promise<unknown> {
  try {
    const txt = await res.text();
    if (!txt.trim()) return null;
    return JSON.parse(txt);
  } catch {
    return null;
  }
}

async function federationRequest<T>(
  cfg: HubConfig,
  path: string,
  init: { method: 'GET' | 'POST' | 'PATCH' | 'PUT' | 'DELETE'; auth: boolean; body?: Record<string, unknown> },
  parse: (body: Record<string, unknown>) => T | null,
  opts: FederationRequestOptions = {},
): Promise<FederationResult<T>> {
  const base = normalizeBaseUrl(cfg.serverUrl);
  if (!base) return { ok: false, code: 'network', message: 'missing_server_url' };
  if (init.auth && !isAllowedFederationToken(cfg.token)) {
    return { ok: false, code: 'forbidden', message: 'user_token_required' };
  }

  const doFetch = opts.fetchImpl ?? appFetch;
  const timeoutMs = opts.timeoutMs ?? FEDERATION_TIMEOUT_MS;
  const controller = new AbortController();
  const onExternalAbort = () => controller.abort();
  if (opts.signal) {
    if (opts.signal.aborted) return { ok: false, code: 'network', message: 'aborted' };
    opts.signal.addEventListener('abort', onExternalAbort, { once: true });
  }
  let timedOut = false;
  const timer = timeoutMs > 0 ? setTimeout(() => { timedOut = true; controller.abort(); }, timeoutMs) : null;

  try {
    const headers: Record<string, string> = {};
    if (init.auth) headers.Authorization = `Bearer ${cfg.token.trim()}`;
    if (init.body !== undefined) headers['Content-Type'] = 'application/json';

    const res = await doFetch(`${base}${path}`, {
      method: init.method,
      headers,
      body: init.body !== undefined ? JSON.stringify(init.body) : undefined,
      signal: controller.signal,
    });
    const body = await readJsonSafe(res);
    if (!res.ok) {
      const classified = classifyFederationError(res.status, body);
      return { ok: false, code: classified.code, status: res.status, message: classified.message };
    }
    const obj = body && typeof body === 'object' && !Array.isArray(body)
      ? (body as Record<string, unknown>)
      : null;
    if (!obj) {
      return { ok: false, code: 'disabled', status: res.status, message: 'invalid_json' };
    }
    const parsed = parse(obj);
    if (parsed === null) {
      return { ok: false, code: 'error', status: res.status, message: 'unexpected_response' };
    }
    return { ok: true, data: parsed };
  } catch (err) {
    return {
      ok: false,
      code: 'network',
      message: timedOut ? 'timeout' : (err instanceof Error ? err.message : 'network_error'),
    };
  } finally {
    if (timer) clearTimeout(timer);
    if (opts.signal) opts.signal.removeEventListener('abort', onExternalAbort);
  }
}

function parsePeer(raw: unknown): FederationPeer | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const r = raw as Record<string, unknown>;
  const peer_id = typeof r.peer_id === 'string' ? r.peer_id.trim() : '';
  const peer_name = typeof r.peer_name === 'string' ? r.peer_name.trim() : '';
  if (!peer_id || !peer_name) return null;
  const rawStatus = r.status;
  const status: FederationPeerStatus =
    rawStatus === 'active' || rawStatus === 'suspended' || rawStatus === 'revoked'
      ? rawStatus
      : 'suspended';
  const routes: FederationRoute[] = [];
  if (Array.isArray(r.routes)) {
    for (const rt of r.routes) {
      if (!rt || typeof rt !== 'object' || Array.isArray(rt)) continue;
      const item = rt as Record<string, unknown>;
      const direction = item.direction === 'inbound' || item.direction === 'outbound' ? item.direction : null;
      if (!direction) continue;
      routes.push({
        direction,
        exposed_aliases: Array.isArray(item.exposed_aliases) ? dedupeAliases(item.exposed_aliases) : [],
        allowed_senders: Array.isArray(item.allowed_senders) ? dedupeAliases(item.allowed_senders) : [],
      });
    }
  }
  return {
    peer_id,
    peer_hub_id: typeof r.peer_hub_id === 'string' ? r.peer_hub_id.trim() : '',
    peer_name,
    management_network_id: typeof r.management_network_id === 'string' ? r.management_network_id.trim() : '',
    base_url: typeof r.base_url === 'string' ? r.base_url.trim() : '',
    public_key: typeof r.public_key === 'string' ? r.public_key.trim() : '',
    key_id: typeof r.key_id === 'string' ? r.key_id.trim() : '',
    fingerprint: normalizeFingerprint(typeof r.fingerprint === 'string' ? r.fingerprint : ''),
    status,
    requests_per_minute: typeof r.requests_per_minute === 'number' && Number.isFinite(r.requests_per_minute)
      ? r.requests_per_minute
      : 60,
    routes,
  };
}

/** 1. GET /.well-known/anet-hub.json — This Hub's public federation identity (no Bearer needed). */
export function fetchFederationSelf(
  cfg: HubConfig,
  opts?: FederationRequestOptions,
): Promise<FederationResult<FederationSelfInfo>> {
  return federationRequest(
    cfg,
    '/.well-known/anet-hub.json',
    { method: 'GET', auth: false },
    obj => {
      const hub_id = typeof obj.hub_id === 'string' ? obj.hub_id.trim() : '';
      const fingerprint = normalizeFingerprint(typeof obj.fingerprint === 'string' ? obj.fingerprint : '');
      if (!hub_id || !fingerprint) return null;
      return {
        hub_id,
        public_key: typeof obj.public_key === 'string' ? obj.public_key.trim() : '',
        key_id: typeof obj.key_id === 'string' ? obj.key_id.trim() : '',
        fingerprint,
        federation_version: typeof obj.federation_version === 'number' ? obj.federation_version : 1,
      };
    },
    opts,
  );
}

/** 2. GET /api/federation/peers?network_id=... — List paired remote Hubs and their route whitelists. */
export function fetchFederationPeers(
  cfg: HubConfig,
  networkId: string,
  opts?: FederationRequestOptions,
): Promise<FederationResult<FederationPeer[]>> {
  const net = (networkId || '').trim();
  if (!net) return Promise.resolve({ ok: false, code: 'invalid', message: 'network_id_required' });
  const qs = new URLSearchParams({ network_id: net });
  return federationRequest(
    cfg,
    `/api/federation/peers?${qs.toString()}`,
    { method: 'GET', auth: true },
    obj => {
      if (!Array.isArray(obj.peers)) return null;
      const peers: FederationPeer[] = [];
      for (const row of obj.peers) {
        const parsed = parsePeer(row);
        if (parsed) peers.push(parsed);
      }
      return peers;
    },
    opts,
  );
}

/** 3. POST /api/federation/invites — Create a 15-minute one-time connection code bound to peer_fingerprint. */
export function createFederationInvite(
  cfg: HubConfig,
  networkId: string,
  input: { peerFingerprint: string; peerName?: string },
  opts?: FederationRequestOptions,
): Promise<FederationResult<FederationInviteResult>> {
  const net = (networkId || '').trim();
  if (!net) return Promise.resolve({ ok: false, code: 'invalid', message: 'network_id_required' });
  const checked = validateInviteDraft(input);
  if (!checked.ok) {
    return Promise.resolve({ ok: false, code: 'invalid', message: `${checked.field}_${checked.reason}` });
  }
  const body: Record<string, unknown> = {
    network_id: net,
    peer_fingerprint: checked.peerFingerprint,
  };
  if (checked.peerName) body.peer_name = checked.peerName;

  return federationRequest(
    cfg,
    '/api/federation/invites',
    { method: 'POST', auth: true, body },
    obj => {
      const code = typeof obj.code === 'string' ? obj.code.trim() : '';
      const fingerprint = normalizeFingerprint(typeof obj.fingerprint === 'string' ? obj.fingerprint : '');
      const expires_at = typeof obj.expires_at === 'number' && Number.isFinite(obj.expires_at)
        ? obj.expires_at
        : 0;
      if (!code) return null;
      return { code, fingerprint, expires_at };
    },
    opts,
  );
}

/** 4. POST /api/federation/peers/accept — Join a remote Hub using connection code + out-of-band fingerprint. */
export function acceptFederationInvite(
  cfg: HubConfig,
  networkId: string,
  input: { code: string; fingerprint: string; peerName: string },
  opts?: FederationRequestOptions,
): Promise<FederationResult<FederationAcceptResult>> {
  const net = (networkId || '').trim();
  if (!net) return Promise.resolve({ ok: false, code: 'invalid', message: 'network_id_required' });
  const checked = validateAcceptDraft(input);
  if (!checked.ok) {
    return Promise.resolve({ ok: false, code: 'invalid', message: `${checked.field}_${checked.reason}` });
  }
  return federationRequest(
    cfg,
    '/api/federation/peers/accept',
    {
      method: 'POST',
      auth: true,
      body: {
        network_id: net,
        code: checked.code,
        peer_name: checked.peerName,
        fingerprint: checked.fingerprint,
      },
    },
    obj => {
      const peer_id = typeof obj.peer_id === 'string' ? obj.peer_id.trim() : '';
      if (!peer_id) return null;
      const status: FederationPeerStatus =
        obj.status === 'active' || obj.status === 'suspended' || obj.status === 'revoked'
          ? obj.status
          : 'active';
      return { ok: true, peer_id, status };
    },
    opts,
  );
}

/** 5. PATCH /api/federation/peers/:peer_id — Transition peer status (active / suspended / revoked). */
export function updateFederationPeerStatus(
  cfg: HubConfig,
  networkId: string,
  peerId: string,
  status: FederationPeerStatus,
  opts?: FederationRequestOptions,
): Promise<FederationResult<{ ok: true }>> {
  const net = (networkId || '').trim();
  const id = (peerId || '').trim();
  if (!net || !id) return Promise.resolve({ ok: false, code: 'invalid', message: 'missing_peer_or_network' });
  return federationRequest(
    cfg,
    `/api/federation/peers/${encodeURIComponent(id)}`,
    { method: 'PATCH', auth: true, body: { network_id: net, status } },
    obj => (obj.ok === true ? { ok: true } : null),
    opts,
  );
}

/** 6. DELETE /api/federation/peers/:peer_id?network_id=... — Remove a peer record and its routes. */
export function deleteFederationPeer(
  cfg: HubConfig,
  networkId: string,
  peerId: string,
  opts?: FederationRequestOptions,
): Promise<FederationResult<{ ok: true }>> {
  const net = (networkId || '').trim();
  const id = (peerId || '').trim();
  if (!net || !id) return Promise.resolve({ ok: false, code: 'invalid', message: 'missing_peer_or_network' });
  const qs = new URLSearchParams({ network_id: net });
  return federationRequest(
    cfg,
    `/api/federation/peers/${encodeURIComponent(id)}?${qs.toString()}`,
    { method: 'DELETE', auth: true },
    obj => (obj.ok === true ? { ok: true } : null),
    opts,
  );
}

/**
 * 7. PUT /api/federation/peers/:peer_id/routes — Save inbound & outbound node whitelists.
 * Backend strictly forbids mixing inbound and outbound arrays in a single PUT, so we always send
 * two sequential single-direction requests: inbound (exposed_aliases) then outbound (allowed_senders).
 */
export async function saveFederationPeerRoutes(
  cfg: HubConfig,
  networkId: string,
  peerId: string,
  routes: { exposedAliases: readonly string[]; allowedSenders: readonly string[] },
  opts?: FederationRequestOptions,
): Promise<FederationResult<{ exposedAliases: string[]; allowedSenders: string[] }>> {
  const net = (networkId || '').trim();
  const id = (peerId || '').trim();
  if (!net || !id) return { ok: false, code: 'invalid', message: 'missing_peer_or_network' };

  const exposedAliases = dedupeAliases(routes.exposedAliases);
  const allowedSenders = dedupeAliases(routes.allowedSenders);
  if (exposedAliases.length > FEDERATION_MAX_ALIASES || allowedSenders.length > FEDERATION_MAX_ALIASES) {
    return { ok: false, code: 'invalid', message: 'too_many_aliases' };
  }

  const path = `/api/federation/peers/${encodeURIComponent(id)}/routes`;

  const inboundRes = await federationRequest(
    cfg,
    path,
    {
      method: 'PUT',
      auth: true,
      body: {
        network_id: net,
        local_network_id: net,
        direction: 'inbound',
        exposed_aliases: exposedAliases,
        allowed_senders: [],
      },
    },
    obj => (obj.ok === true ? { ok: true } : null),
    opts,
  );
  if (!inboundRes.ok) return inboundRes;

  const outboundRes = await federationRequest(
    cfg,
    path,
    {
      method: 'PUT',
      auth: true,
      body: {
        network_id: net,
        local_network_id: net,
        direction: 'outbound',
        exposed_aliases: [],
        allowed_senders: allowedSenders,
      },
    },
    obj => (obj.ok === true ? { ok: true } : null),
    opts,
  );
  if (!outboundRes.ok) return outboundRes;

  return { ok: true, data: { exposedAliases, allowedSenders } };
}

// ── #7068 PR1: 1-copy pairing bundle codec & 15-min TTL local pairing state ───

const B64URL = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';
const B64URL_RE = /^[A-Za-z0-9_-]+$/;
const cleanStr = (v: unknown, max: number): string => (typeof v === 'string' ? v.trim().slice(0, max) : '');
const asObj = (v: unknown): Record<string, unknown> | null =>
  v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : null;

function toBase64Url(input: string): string {
  const bytes = new TextEncoder().encode(input);
  let out = '';
  for (let i = 0; i < bytes.length; i += 3) {
    const t = (bytes[i] << 16) | ((bytes[i + 1] ?? 0) << 8) | (bytes[i + 2] ?? 0);
    out += B64URL[(t >> 18) & 63] + B64URL[(t >> 12) & 63];
    if (i + 1 < bytes.length) out += B64URL[(t >> 6) & 63];
    if (i + 2 < bytes.length) out += B64URL[t & 63];
  }
  return out;
}

function fromBase64Url(raw: string): string | null {
  if (!raw || !B64URL_RE.test(raw) || raw.length % 4 === 1) return null;
  const out: number[] = [];
  for (let i = 0; i < raw.length; i += 4) {
    const a = B64URL.indexOf(raw[i]), b = B64URL.indexOf(raw[i + 1]);
    const c = i + 2 < raw.length ? B64URL.indexOf(raw[i + 2]) : 0;
    const d = i + 3 < raw.length ? B64URL.indexOf(raw[i + 3]) : 0;
    out.push((a << 2) | (b >> 4));
    if (i + 2 < raw.length) out.push(((b & 15) << 4) | (c >> 2));
    if (i + 3 < raw.length) out.push(((c & 3) << 6) | d);
  }
  try { return new TextDecoder().decode(new Uint8Array(out)); } catch { return null; }
}

export function deriveHubHost(serverUrl: string | null | undefined): string {
  const raw = String(serverUrl ?? '').trim();
  if (!raw) return '';
  try { return new URL(/^https?:\/\//i.test(raw) ? raw : `https://${raw}`).host.toLowerCase(); }
  catch { return raw.replace(/^https?:\/\//i, '').split('/')[0]?.trim().toLowerCase() ?? ''; }
}

export function suggestPeerAliasFromHub(hubUrlOrHost: string | null | undefined): string {
  const hostname = deriveHubHost(hubUrlOrHost).replace(/^\[|\]$/g, '').split(':')[0] ?? '';
  if (!hostname) return '';
  const seed = /^\d+(?:\.\d+){3}$/.test(hostname) ? hostname.replace(/\./g, '-') : (hostname.split('.')[0] ?? hostname);
  const slug = seed.toLowerCase().replace(/[^a-z0-9_-]+/g, '-').replace(/^[^a-z0-9]+|[-_]+$/g, '').slice(0, 48);
  return FEDERATION_PEER_NAME_RE.test(slug) ? slug : '';
}

export function normalizeExpiresAtMs(rawExpiresAt: number | undefined, nowMs = Date.now()): number {
  if (typeof rawExpiresAt !== 'number' || !Number.isFinite(rawExpiresAt) || rawExpiresAt <= 0) return nowMs + FEDERATION_PAIRING_TTL_MS;
  return rawExpiresAt < 1e12 ? Math.round(rawExpiresAt * 1000) : Math.round(rawExpiresAt);
}

export type FederationPairInputParseResult =
  | { kind: 'empty' }
  | { kind: 'raw_code'; code: string }
  | { kind: 'bundle'; code: string; fingerprint: string; hubHost: string; suggestedAlias: string; expiresAt: number }
  | { kind: 'invalid_bundle'; reason: 'malformed' | 'invalid_fingerprint' | 'missing_code' | 'expired' };

export function encodeFederationPairBundle(input: {
  code: string; fingerprint: string; hubUrl?: string; hubHost?: string; suggestedAlias?: string; expiresAt?: number;
}): string | null {
  const code = String(input.code ?? '').trim();
  const fp = normalizeFingerprint(input.fingerprint);
  if (!code || code.length > 512 || /\s/.test(code) || !FEDERATION_FINGERPRINT_RE.test(fp)) return null;
  const rawHub = input.hubHost ? input.hubHost : (input.hubUrl ?? '');
  const hub = deriveHubHost(rawHub).slice(0, 120);
  const explicit = normalizePeerName(input.suggestedAlias);
  const alias = isValidPeerName(explicit) ? explicit : suggestPeerAliasFromHub(hub);
  const payload: Record<string, unknown> = { v: 1, code, fp };
  if (hub) payload.hub = hub;
  if (alias) payload.alias = alias;
  if (typeof input.expiresAt === 'number' && Number.isFinite(input.expiresAt) && input.expiresAt > 0) {
    payload.exp = input.expiresAt >= 1e12 ? Math.floor(input.expiresAt / 1000) : Math.floor(input.expiresAt);
  }
  return `${FEDERATION_PAIR_BUNDLE_PREFIX}${toBase64Url(JSON.stringify(payload))}`;
}

export function parseFederationPairInput(raw: string | null | undefined, nowMs = Date.now()): FederationPairInputParseResult {
  const trimmed = String(raw ?? '').trim();
  if (!trimmed) return { kind: 'empty' };
  if (!/^anet-fed-pair:/i.test(trimmed)) return { kind: 'raw_code', code: trimmed };
  if (!trimmed.toLowerCase().startsWith(FEDERATION_PAIR_BUNDLE_PREFIX)) return { kind: 'invalid_bundle', reason: 'malformed' };
  const decoded = fromBase64Url(trimmed.slice(FEDERATION_PAIR_BUNDLE_PREFIX.length));
  if (!decoded) return { kind: 'invalid_bundle', reason: 'malformed' };
  let obj: Record<string, unknown> | null = null;
  try { obj = asObj(JSON.parse(decoded)); } catch { return { kind: 'invalid_bundle', reason: 'malformed' }; }
  if (!obj || obj.v !== 1) return { kind: 'invalid_bundle', reason: 'malformed' };
  const code = typeof obj.code === 'string' ? obj.code.trim() : '';
  if (!code || code.length > 512 || /\s/.test(code)) return { kind: 'invalid_bundle', reason: 'missing_code' };
  const fingerprint = normalizeFingerprint(typeof obj.fp === 'string' ? obj.fp : '');
  if (!FEDERATION_FINGERPRINT_RE.test(fingerprint)) return { kind: 'invalid_bundle', reason: 'invalid_fingerprint' };
  const expRaw = typeof obj.exp === 'number' && Number.isFinite(obj.exp) && obj.exp > 0 ? obj.exp : 0;
  if (expRaw > 0 && normalizeExpiresAtMs(expRaw, nowMs) <= nowMs) return { kind: 'invalid_bundle', reason: 'expired' };
  const hubHost = typeof obj.hub === 'string' ? deriveHubHost(obj.hub).slice(0, 120) : '';
  const explicitAlias = typeof obj.alias === 'string' ? normalizePeerName(obj.alias) : '';
  const suggestedAlias = isValidPeerName(explicitAlias) ? explicitAlias : suggestPeerAliasFromHub(hubHost);
  return { kind: 'bundle', code, fingerprint, hubHost, suggestedAlias, expiresAt: expRaw >= 1e12 ? Math.floor(expRaw / 1000) : Math.floor(expRaw) };
}

export interface PendingFederationInviteState {
  sourceHubUrl: string; sourceHubId: string; sourceFingerprint: string;
  targetFingerprint: string; code: string; peerName: string; expiresAt: number;
}
export interface CopiedFederationFingerprintState {
  fingerprint: string; hubId: string; hubUrl: string; expiresAt: number;
}
export interface FederationFormDraftState {
  hubId: string; wizardTab: 'invite' | 'accept';
  invFingerprint: string; invPeerName: string; accCode: string; accFingerprint: string; accPeerName: string; expiresAt: number;
}
export interface FederationPairingLocalState {
  v: 1;
  pendingInvite?: PendingFederationInviteState | null;
  copiedFingerprint?: CopiedFederationFingerprintState | null;
  draft?: FederationFormDraftState | null;
}
export interface FederationPairingKv {
  get: (key: string) => Promise<string | null> | string | null;
  set: (key: string, value: string) => Promise<void> | void;
  del: (key: string) => Promise<void> | void;
}

const liveExpiry = (v: unknown, nowMs: number): number =>
  typeof v === 'number' && Number.isFinite(v) && v > nowMs ? v : 0;

export function pruneFederationPairingState(raw: unknown, nowMs = Date.now()): FederationPairingLocalState | null {
  const obj = asObj(raw);
  if (!obj || obj.v !== 1) return null;

  const p = asObj(obj.pendingInvite);
  const pExp = liveExpiry(p?.expiresAt, nowMs);
  const pFp = normalizeFingerprint(typeof p?.sourceFingerprint === 'string' ? p.sourceFingerprint : '');
  const tFp = normalizeFingerprint(typeof p?.targetFingerprint === 'string' ? p.targetFingerprint : '');
  const pendingInvite: PendingFederationInviteState | null =
    p && pExp && cleanStr(p.code, 512) && cleanStr(p.sourceHubId, 120) && FEDERATION_FINGERPRINT_RE.test(pFp)
      ? {
          sourceHubUrl: cleanStr(p.sourceHubUrl, 160), sourceHubId: cleanStr(p.sourceHubId, 120),
          sourceFingerprint: pFp, targetFingerprint: FEDERATION_FINGERPRINT_RE.test(tFp) ? tFp : '',
          code: cleanStr(p.code, 512), peerName: cleanStr(p.peerName, 48), expiresAt: pExp,
        }
      : null;

  const c = asObj(obj.copiedFingerprint);
  const cExp = liveExpiry(c?.expiresAt, nowMs);
  const cFp = normalizeFingerprint(typeof c?.fingerprint === 'string' ? c.fingerprint : '');
  const copiedFingerprint: CopiedFederationFingerprintState | null =
    c && cExp && cleanStr(c.hubId, 120) && FEDERATION_FINGERPRINT_RE.test(cFp)
      ? { fingerprint: cFp, hubId: cleanStr(c.hubId, 120), hubUrl: cleanStr(c.hubUrl, 160), expiresAt: cExp }
      : null;

  const d = asObj(obj.draft);
  const dExp = liveExpiry(d?.expiresAt, nowMs);
  const dInvFp = cleanStr(d?.invFingerprint, 80), dInvName = cleanStr(d?.invPeerName, 48);
  const dAccCode = cleanStr(d?.accCode, 512), dAccFp = cleanStr(d?.accFingerprint, 80), dAccName = cleanStr(d?.accPeerName, 48);
  const draft: FederationFormDraftState | null =
    d && dExp && cleanStr(d.hubId, 120) && (dInvFp || dInvName || dAccCode || dAccFp || dAccName)
      ? {
          hubId: cleanStr(d.hubId, 120), wizardTab: d.wizardTab === 'accept' ? 'accept' : 'invite',
          invFingerprint: dInvFp, invPeerName: dInvName, accCode: dAccCode, accFingerprint: dAccFp, accPeerName: dAccName, expiresAt: dExp,
        }
      : null;

  return pendingInvite || copiedFingerprint || draft ? { v: 1, pendingInvite, copiedFingerprint, draft } : null;
}

export async function loadFederationPairingState(kv: FederationPairingKv, nowMs = Date.now()): Promise<FederationPairingLocalState | null> {
  let raw: string | null = null;
  try { raw = await kv.get(FEDERATION_PAIRING_STATE_STORAGE_KEY); } catch { return null; }
  if (!raw) return null;
  let parsed: unknown = null;
  try { parsed = JSON.parse(raw); } catch { try { await kv.del(FEDERATION_PAIRING_STATE_STORAGE_KEY); } catch {} return null; }
  const pruned = pruneFederationPairingState(parsed, nowMs);
  if (!pruned) { try { await kv.del(FEDERATION_PAIRING_STATE_STORAGE_KEY); } catch {} return null; }
  const nextJson = JSON.stringify(pruned);
  if (nextJson !== raw) { try { await kv.set(FEDERATION_PAIRING_STATE_STORAGE_KEY, nextJson); } catch {} }
  return pruned;
}

export async function saveFederationPairingState(
  kv: FederationPairingKv,
  state: FederationPairingLocalState | null,
  nowMs = Date.now(),
): Promise<FederationPairingLocalState | null> {
  const pruned = pruneFederationPairingState(state, nowMs);
  try {
    if (!pruned) await kv.del(FEDERATION_PAIRING_STATE_STORAGE_KEY);
    else await kv.set(FEDERATION_PAIRING_STATE_STORAGE_KEY, JSON.stringify(pruned));
  } catch { /* best-effort */ }
  return pruned;
}

export async function clearFederationPairingState(kv: FederationPairingKv): Promise<void> {
  try { await kv.del(FEDERATION_PAIRING_STATE_STORAGE_KEY); } catch { /* best-effort */ }
}

const remainingMin = (expiresAt: number, nowMs: number) => Math.max(1, Math.ceil((expiresAt - nowMs) / 60_000));

export function findCrossHubPendingInvite(
  state: FederationPairingLocalState | null | undefined, currentHubId: string | null | undefined, nowMs = Date.now(),
) {
  const inv = state?.pendingInvite;
  const selfId = cleanStr(currentHubId, 120);
  if (!inv || !selfId || inv.expiresAt <= nowMs || inv.sourceHubId === selfId || !inv.code || !FEDERATION_FINGERPRINT_RE.test(inv.sourceFingerprint)) return null;
  return {
    ...inv,
    sourceHost: deriveHubHost(inv.sourceHubUrl) || inv.sourceHubId,
    suggestedAlias: suggestPeerAliasFromHub(inv.sourceHubUrl) || suggestPeerAliasFromHub(inv.sourceHubId),
    remainingMinutes: remainingMin(inv.expiresAt, nowMs),
  };
}

export function findOwnPendingInvite(
  state: FederationPairingLocalState | null | undefined, currentHubId: string | null | undefined, nowMs = Date.now(),
) {
  const inv = state?.pendingInvite;
  const selfId = cleanStr(currentHubId, 120);
  if (!inv || !selfId || inv.expiresAt <= nowMs || inv.sourceHubId !== selfId) return null;
  return { ...inv, remainingMinutes: remainingMin(inv.expiresAt, nowMs) };
}

export function findCrossHubCopiedFingerprint(
  state: FederationPairingLocalState | null | undefined, currentHubId: string | null | undefined, nowMs = Date.now(),
) {
  const fp = state?.copiedFingerprint;
  const selfId = cleanStr(currentHubId, 120);
  if (!fp || !selfId || fp.expiresAt <= nowMs || fp.hubId === selfId || !FEDERATION_FINGERPRINT_RE.test(fp.fingerprint)) return null;
  return {
    ...fp,
    sourceHost: deriveHubHost(fp.hubUrl) || fp.hubId,
    suggestedAlias: suggestPeerAliasFromHub(fp.hubUrl) || suggestPeerAliasFromHub(fp.hubId),
    remainingMinutes: remainingMin(fp.expiresAt, nowMs),
  };
}

// ── #7069 PR2: Remote Hub domain normalization, saved Hub picker & well-known lookup ──

export type NormalizeRemoteHubResult =
  | { ok: true; baseUrl: string; host: string; suggestedAlias: string }
  | { ok: false; reason: 'empty' | 'invalid' };

const VALID_HOSTNAME_RE = /^(?:localhost|\[[0-9a-f:]+\]|(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z0-9-]{2,63}|(?:\d{1,3}\.){3}\d{1,3})$/i;

export function normalizeRemoteHubBaseUrl(raw: string | null | undefined): NormalizeRemoteHubResult {
  const trimmed = String(raw ?? '').trim();
  if (!trimmed) return { ok: false, reason: 'empty' };
  if (/[\s\u0000-\u001f\u007f]/.test(trimmed)) return { ok: false, reason: 'invalid' };
  const hasScheme = /^[a-zA-Z][a-zA-Z0-9+.-]*:\/\//.test(trimmed);
  const candidate = hasScheme ? trimmed : `https://${trimmed}`;
  let u: URL;
  try { u = new URL(candidate); } catch { return { ok: false, reason: 'invalid' }; }
  if ((u.protocol !== 'https:' && u.protocol !== 'http:') || u.username || u.password || !u.hostname) {
    return { ok: false, reason: 'invalid' };
  }
  const hostname = u.hostname.toLowerCase();
  if (!VALID_HOSTNAME_RE.test(hostname)) return { ok: false, reason: 'invalid' };
  const host = u.host.toLowerCase();
  return {
    ok: true,
    baseUrl: `${u.protocol}//${host}`,
    host,
    suggestedAlias: suggestPeerAliasFromHub(host),
  };
}

export interface SavedRemoteHubOption {
  profileId: string;
  baseUrl: string;
  host: string;
  displayName: string;
  maskedHost: string;
  suggestedAlias: string;
}

export function filterSavedRemoteHubs(
  profiles: ReadonlyArray<{ profileId: string; serverUrl: string; displayName?: string }>,
  currentEndpoint: string | null | undefined,
): SavedRemoteHubOption[] {
  const cur = normalizeRemoteHubBaseUrl(currentEndpoint);
  const curBase = cur.ok ? cur.baseUrl : '';
  const curHost = cur.ok ? cur.host : '';
  const byBase = new Map<string, SavedRemoteHubOption>();
  for (const p of profiles) {
    const norm = normalizeRemoteHubBaseUrl(p.serverUrl);
    if (!norm.ok) continue;
    if ((curBase && norm.baseUrl === curBase) || (curHost && norm.host === curHost)) continue;
    const displayName = cleanStr(p.displayName, 64);
    const existing = byBase.get(norm.baseUrl);
    if (!existing || (!existing.displayName && displayName)) {
      byBase.set(norm.baseUrl, {
        profileId: p.profileId,
        baseUrl: norm.baseUrl,
        host: norm.host,
        displayName,
        maskedHost: maskedHubHost(norm.baseUrl),
        suggestedAlias: norm.suggestedAlias,
      });
    }
  }
  return Array.from(byBase.values());
}

export type RemoteHubLookupErrorCode = 'invalid_url' | 'self_hub' | 'disabled' | 'invalid_response' | 'timeout' | 'network';

export type RemoteHubLookupResult =
  | {
      ok: true;
      data: FederationSelfInfo & { baseUrl: string; host: string; maskedHost: string; suggestedAlias: string };
    }
  | { ok: false; code: RemoteHubLookupErrorCode; maskedHost?: string; message?: string };

export function formatRemoteLookupTarget(inputUrl: string | null | undefined, displayName?: string | null): string {
  const norm = normalizeRemoteHubBaseUrl(inputUrl);
  const masked = norm.ok ? maskedHubHost(norm.baseUrl) : maskedHubHost(String(inputUrl ?? '').trim());
  const label = cleanStr(displayName, 64);
  if (label && masked && label !== masked) return `${label} (${masked})`;
  return label || masked;
}

export function isFormLevelFederationError(
  err: { field?: 'code' | 'fingerprint' | 'peerName' | 'form'; message: string } | null | undefined,
): boolean {
  return Boolean(err && (!err.field || err.field === 'form'));
}

export async function fetchRemoteHubIdentity(
  inputUrl: string,
  selfHubId: string | null | undefined,
  opts?: FederationRequestOptions,
): Promise<RemoteHubLookupResult> {
  const norm = normalizeRemoteHubBaseUrl(inputUrl);
  if (!norm.ok) return { ok: false, code: 'invalid_url', message: norm.reason };
  const maskedHost = maskedHubHost(norm.baseUrl);
  const res = await fetchFederationSelf({ serverUrl: norm.baseUrl, token: '' }, opts);
  if (!res.ok) {
    if (res.code === 'disabled') return { ok: false, code: 'disabled', maskedHost, message: res.message };
    if (res.code === 'network') {
      return { ok: false, code: res.message === 'timeout' ? 'timeout' : 'network', maskedHost, message: res.message };
    }
    return { ok: false, code: 'invalid_response', maskedHost, message: res.message };
  }
  if (!FEDERATION_FINGERPRINT_RE.test(res.data.fingerprint)) {
    return { ok: false, code: 'invalid_response', maskedHost, message: 'invalid_fingerprint' };
  }
  const ownId = cleanStr(selfHubId, 120);
  if (ownId && res.data.hub_id === ownId) {
    return { ok: false, code: 'self_hub', maskedHost, message: 'same_hub_id' };
  }
  return {
    ok: true,
    data: {
      ...res.data,
      baseUrl: norm.baseUrl,
      host: norm.host,
      maskedHost,
      suggestedAlias: norm.suggestedAlias,
    },
  };
}
