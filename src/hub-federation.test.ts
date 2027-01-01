// RFC-044 PR5 (#41) — Unit tests & source contracts for Cross-Hub Federation client UI & API.
import { readFileSync } from 'node:fs';
import { setLanguagePreference, t } from './i18n';
import './i18n-federation';
import {
  FEDERATION_PAIR_BUNDLE_PREFIX,
  FEDERATION_PAIRING_STATE_STORAGE_KEY,
  FEDERATION_PAIRING_TTL_MS,
  acceptFederationInvite,
  canManageFederation,
  classifyFederationError,
  clearFederationPairingState,
  createFederationInvite,
  deleteFederationPeer,
  deriveHubHost,
  encodeFederationPairBundle,
  federatedOriginFromMeta,
  fetchFederationPeers,
  fetchFederationSelf,
  fetchRemoteHubIdentity,
  filterSavedRemoteHubs,
  filterWhitelistCandidateNodes,
  findCrossHubCopiedFingerprint,
  findCrossHubPendingInvite,
  findOwnPendingInvite,
  formatRemoteLookupTarget,
  isAllowedFederationToken,
  isFormLevelFederationError,
  isValidFingerprint,
  isValidPeerName,
  loadFederationPairingState,
  normalizeFingerprint,
  normalizePeerName,
  normalizeRemoteHubBaseUrl,
  parseFederationPairInput,
  peerRouteSets,
  saveFederationPeerRoutes,
  saveFederationPairingState,
  shortFingerprint,
  suggestPeerAliasFromHub,
  updateFederationPeerStatus,
  validateAcceptDraft,
  validateInviteDraft,
  type FederationPairingKv,
  type FederationPeer,
} from './hub-federation';
import { parseNodeInboxResponse } from './node-inbox';
import type { HubConfig } from './api';
import type { AuthMe } from './user-admin';

let pass = 0;
let total = 0;
const ck = (name: string, ok: boolean) => {
  total++;
  if (ok) pass++;
  console.log(`${ok ? 'PASS' : 'FAIL'}: ${name}`);
};

const FP_A = 'a'.repeat(64);
const FP_B = '0123456789abcdef'.repeat(4);
const CFG: HubConfig = { serverUrl: 'https://hub-a.example.com/', token: 'utok_admin_secret', networkId: 'net_1' };

// 1. Permissions & token safety
const meHubAdmin: AuthMe = { user: { user_id: 'u1', username: 'root', role: 'admin' }, networks: [] };
const meNetOwner: AuthMe = {
  user: { user_id: 'u2', username: 'alice', role: 'member' },
  networks: [{ network_id: 'net_1', network_name: 'Team', member_role: 'owner' }],
};
const meNetAdmin: AuthMe = {
  user: { user_id: 'u3', username: 'bob', role: 'member' },
  networks: [{ network_id: 'net_1', network_name: 'Team', member_role: 'admin' }],
};
const meMember: AuthMe = {
  user: { user_id: 'u4', username: 'carol', role: 'member' },
  networks: [{ network_id: 'net_1', network_name: 'Team', member_role: 'member' }],
};

ck('permissions: Hub admin allowed', canManageFederation(meHubAdmin, 'net_1') === true);
ck('permissions: network owner allowed', canManageFederation(meNetOwner, 'net_1') === true);
ck('permissions: network admin allowed', canManageFederation(meNetAdmin, 'net_1') === true);
ck('permissions: regular member denied', canManageFederation(meMember, 'net_1') === false);
ck('permissions: null user denied', canManageFederation(null, 'net_1') === false);
ck('token guard: utok allowed, ntok and empty rejected',
  isAllowedFederationToken('utok_abc') && !isAllowedFederationToken('ntok_xyz') && !isAllowedFederationToken(''));

// 2. Fingerprint & peer_name validation
ck('fingerprint: 64-char hex (case-insensitive) valid',
  isValidFingerprint(FP_A) && isValidFingerprint(FP_B.toUpperCase()) && normalizeFingerprint(` ${FP_B.toUpperCase()} `) === FP_B);
ck('fingerprint: short / long / non-hex rejected',
  !isValidFingerprint('a'.repeat(63)) && !isValidFingerprint('a'.repeat(65)) && !isValidFingerprint('g'.repeat(64)));
ck('shortFingerprint formats 64-hex cleanly', shortFingerprint(FP_B) === '01234567…89abcdef');

ck('peer_name: valid slugs pass and uppercase auto-lowercases (#7070)',
  isValidPeerName('partner')
  && isValidPeerName('hub-2_prod')
  && isValidPeerName('a')
  && isValidPeerName('ANet')
  && isValidPeerName(' Partner ')
  && normalizePeerName(' ANet ') === 'anet');
ck('peer_name: dots, spaces, CJK, leading punctuation, >48 chars rejected',
  !isValidPeerName('partner.hub')
  && !isValidPeerName('bad alias')
  && !isValidPeerName('中文别名')
  && !isValidPeerName('-partner')
  && !isValidPeerName('_partner')
  && !isValidPeerName('a'.repeat(49))
  && !isValidPeerName(''));

ck('validateInviteDraft accepts valid fp + optional alias (auto-lowercasing ANet -> anet)', (() => {
  const ok1 = validateInviteDraft({ peerFingerprint: FP_B.toUpperCase() });
  const ok2 = validateInviteDraft({ peerFingerprint: FP_B, peerName: ' ANet ' });
  const badFp = validateInviteDraft({ peerFingerprint: '123' });
  const badAlias = validateInviteDraft({ peerFingerprint: FP_B, peerName: '中文别名' });
  const badSpace = validateInviteDraft({ peerFingerprint: FP_B, peerName: 'bad alias' });
  return ok1.ok && !ok1.peerName && ok2.ok && ok2.peerName === 'anet'
    && !badFp.ok && badFp.field === 'fingerprint'
    && !badAlias.ok && badAlias.field === 'peerName'
    && !badSpace.ok && badSpace.field === 'peerName';
})());

ck('validateAcceptDraft validates code, fingerprint, and auto-lowercased peerName', (() => {
  const ok = validateAcceptDraft({ code: '  CODE123  ', fingerprint: FP_A.toUpperCase(), peerName: 'ANet' });
  const noCode = validateAcceptDraft({ code: '', fingerprint: FP_A, peerName: 'partner' });
  const noAlias = validateAcceptDraft({ code: 'CODE123', fingerprint: FP_A, peerName: '' });
  return ok.ok && ok.code === 'CODE123' && ok.fingerprint === FP_A && ok.peerName === 'anet'
    && !noCode.ok && noCode.field === 'code'
    && !noAlias.ok && noAlias.field === 'peerName';
})());

// 3. Route sets & node candidate filtering
const samplePeer: FederationPeer = {
  peer_id: 'peer_1',
  peer_hub_id: 'hub_remote',
  peer_name: 'partner',
  management_network_id: 'net_1',
  base_url: 'https://hub-b.example.com',
  public_key: 'pk',
  key_id: 'k1',
  fingerprint: FP_B,
  status: 'active',
  requests_per_minute: 60,
  routes: [
    { direction: 'inbound', exposed_aliases: ['alpha', 'beta', 'alpha'], allowed_senders: [] },
    { direction: 'outbound', exposed_aliases: [], allowed_senders: ['gamma'] },
  ],
};
const sets = peerRouteSets(samplePeer);
ck('peerRouteSets dedupes inbound exposed_aliases and outbound allowed_senders',
  sets.exposedAliases.join(',') === 'alpha,beta' && sets.allowedSenders.join(',') === 'gamma');

const candidates = filterWhitelistCandidateNodes(
  [
    { alias: 'zeta', status: 'online' },
    { alias: 'host-sup', node_type: 'host_supervisor' } as any,
    { alias: 'alpha', status: 'offline' },
    { alias: 'remote@partner', status: 'online' },
  ],
  ['saved-offline'],
);
ck('filterWhitelistCandidateNodes excludes host_supervisor and @ aliases, keeps saved aliases sorted',
  candidates.map(c => c.alias).join(',') === 'alpha,saved-offline,zeta');

// 4. Federated origin parser (zero false positives)
const fedFromJson = federatedOriginFromMeta(JSON.stringify({
  origin_type: 'federated',
  origin_hub_id: 'hub_partner',
  origin_peer_name: 'partner',
  origin_alias: 'ops_bot',
  remote_task_id: 't_99',
}));
ck('federatedOriginFromMeta parses JSON meta_json with alias@peer_name',
  fedFromJson !== null
  && fedFromJson.sourceLabel === 'ops_bot@partner'
  && fedFromJson.originPeerName === 'partner'
  && fedFromJson.originAlias === 'ops_bot');

const fedFromObj = federatedOriginFromMeta({ origin_type: 'federated', origin_peer_name: 'partner' });
ck('federatedOriginFromMeta falls back to origin_peer_name when origin_alias omitted',
  fedFromObj !== null && fedFromObj.sourceLabel === 'partner');

ck('federatedOriginFromMeta rejects non-federated, malformed, and empty metadata',
  federatedOriginFromMeta(JSON.stringify({ origin_type: 'node', origin_alias: 'local' })) === null
  && federatedOriginFromMeta('not-json') === null
  && federatedOriginFromMeta(null) === null
  && federatedOriginFromMeta('') === null);

// 5. Error classification (old Hub / disabled / conflict / revoked)
ck('classifyFederationError maps old Hub & federation_disabled cleanly',
  classifyFederationError(503, { ok: false, error: 'federation_disabled' }).code === 'disabled'
  && classifyFederationError(404, { error: 'Not Found' }).code === 'disabled'
  && classifyFederationError(405, null).code === 'disabled'
  && classifyFederationError(501, null).code === 'disabled');
ck('classifyFederationError distinguishes peer_not_found, public_url_required, conflict, invite_unavailable, revoked, forbidden',
  classifyFederationError(404, { error: 'peer_not_found' }).code === 'not_found'
  && classifyFederationError(503, { error: 'federation_public_url_required' }).code === 'public_url_required'
  && classifyFederationError(409, { error: 'peer_conflict' }).code === 'peer_conflict'
  && classifyFederationError(409, { error: 'invite_unavailable' }).code === 'invite_unavailable'
  && classifyFederationError(409, { error: 'peer_revoked' }).code === 'peer_revoked'
  && classifyFederationError(403, { error: 'forbidden' }).code === 'forbidden');

// 6. Mocked HTTP tests for all 7 endpoints
type RecordedReq = { url: string; method: string; headers: Record<string, string>; body: unknown };

function makeMockFetch(responder: (req: RecordedReq) => { status: number; body: unknown }) {
  const calls: RecordedReq[] = [];
  const fetchImpl = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    const method = (init?.method ?? 'GET').toUpperCase();
    const headers: Record<string, string> = {};
    if (init?.headers && typeof init.headers === 'object') {
      for (const [k, v] of Object.entries(init.headers as Record<string, string>)) {
        headers[k.toLowerCase()] = String(v);
      }
    }
    const body = typeof init?.body === 'string' ? JSON.parse(init.body) : undefined;
    const rec: RecordedReq = { url, method, headers, body };
    calls.push(rec);
    const resp = responder(rec);
    return new Response(JSON.stringify(resp.body), {
      status: resp.status,
      headers: { 'Content-Type': 'application/json' },
    });
  }) as unknown as typeof fetch;
  return { calls, fetchImpl };
}

// 6a. GET /.well-known/anet-hub.json (ok + 503 disabled + 404 old Hub)
{
  const okMock = makeMockFetch(() => ({
    status: 200,
    body: { hub_id: 'hub_a', public_key: 'pk_a', key_id: 'kid_a', fingerprint: FP_A, federation_version: 1 },
  }));
  const res = await fetchFederationSelf(CFG, { fetchImpl: okMock.fetchImpl });
  ck('GET /.well-known/anet-hub.json succeeds without Authorization header',
    res.ok
    && res.data.hub_id === 'hub_a'
    && res.data.fingerprint === FP_A
    && okMock.calls[0].url === 'https://hub-a.example.com/.well-known/anet-hub.json'
    && !okMock.calls[0].headers.authorization);

  const disMock = makeMockFetch(() => ({ status: 503, body: { ok: false, error: 'federation_disabled' } }));
  const disRes = await fetchFederationSelf(CFG, { fetchImpl: disMock.fetchImpl });
  ck('GET /.well-known/anet-hub.json 503 federation_disabled -> code=disabled',
    !disRes.ok && disRes.code === 'disabled');

  const oldMock = makeMockFetch(() => ({ status: 404, body: { error: 'Not Found' } }));
  const oldRes = await fetchFederationSelf(CFG, { fetchImpl: oldMock.fetchImpl });
  ck('GET /.well-known/anet-hub.json 404 old Hub -> code=disabled',
    !oldRes.ok && oldRes.code === 'disabled');
}

// 6b. ntok_ rejection (never calls fetch)
{
  const mock = makeMockFetch(() => ({ status: 200, body: { peers: [] } }));
  const res = await fetchFederationPeers({ ...CFG, token: 'ntok_node_secret' }, 'net_1', { fetchImpl: mock.fetchImpl });
  ck('ntok_ token rejected locally before hitting network', !res.ok && res.code === 'forbidden' && mock.calls.length === 0);
}

// 6c. GET /api/federation/peers
{
  const mock = makeMockFetch(() => ({ status: 200, body: { peers: [samplePeer] } }));
  const res = await fetchFederationPeers(CFG, 'net_1', { fetchImpl: mock.fetchImpl });
  ck('GET /api/federation/peers sends Bearer header, network_id query, never token query',
    res.ok
    && res.data.length === 1
    && res.data[0].peer_name === 'partner'
    && mock.calls[0].url === 'https://hub-a.example.com/api/federation/peers?network_id=net_1'
    && !mock.calls[0].url.includes('token=')
    && mock.calls[0].headers.authorization === 'Bearer utok_admin_secret');
}

// 6d. POST /api/federation/invites
{
  const mock = makeMockFetch(() => ({
    status: 200,
    body: { code: 'INVITE-CODE-1', fingerprint: FP_A, expires_at: 1800000000 },
  }));
  const res = await createFederationInvite(CFG, 'net_1', { peerFingerprint: FP_B.toUpperCase(), peerName: 'ANet' }, { fetchImpl: mock.fetchImpl });
  const body = mock.calls[0].body as Record<string, unknown>;
  ck('POST /api/federation/invites sends normalized fingerprint + lowercased peer_name',
    res.ok
    && res.data.code === 'INVITE-CODE-1'
    && mock.calls[0].method === 'POST'
    && mock.calls[0].url === 'https://hub-a.example.com/api/federation/invites'
    && body.network_id === 'net_1'
    && body.peer_fingerprint === FP_B
    && body.peer_name === 'anet');
}

// 6e. POST /api/federation/peers/accept
{
  const mock = makeMockFetch(() => ({ status: 200, body: { ok: true, peer_id: 'peer_2', status: 'active' } }));
  const res = await acceptFederationInvite(CFG, 'net_1', {
    code: 'INVITE-CODE-1',
    fingerprint: FP_B,
    peerName: 'partner',
  }, { fetchImpl: mock.fetchImpl });
  const body = mock.calls[0].body as Record<string, unknown>;
  ck('POST /api/federation/peers/accept sends exact contract payload',
    res.ok
    && res.data.peer_id === 'peer_2'
    && mock.calls[0].method === 'POST'
    && mock.calls[0].url === 'https://hub-a.example.com/api/federation/peers/accept'
    && body.network_id === 'net_1'
    && body.code === 'INVITE-CODE-1'
    && body.peer_name === 'partner'
    && body.fingerprint === FP_B);
}

// 6f. PATCH & DELETE /api/federation/peers/:peer_id
{
  const mock = makeMockFetch(() => ({ status: 200, body: { ok: true } }));
  const patchRes = await updateFederationPeerStatus(CFG, 'net_1', 'peer_1', 'suspended', { fetchImpl: mock.fetchImpl });
  const delRes = await deleteFederationPeer(CFG, 'net_1', 'peer_1', { fetchImpl: mock.fetchImpl });
  ck('PATCH & DELETE /api/federation/peers/:peer_id match backend contract',
    patchRes.ok && delRes.ok
    && mock.calls[0].method === 'PATCH'
    && mock.calls[0].url === 'https://hub-a.example.com/api/federation/peers/peer_1'
    && JSON.stringify(mock.calls[0].body) === JSON.stringify({ network_id: 'net_1', status: 'suspended' })
    && mock.calls[1].method === 'DELETE'
    && mock.calls[1].url === 'https://hub-a.example.com/api/federation/peers/peer_1?network_id=net_1');
}

// 6g. PUT /api/federation/peers/:peer_id/routes (CRITICAL: 2 separate single-direction PUT calls!)
{
  const mock = makeMockFetch(() => ({ status: 200, body: { ok: true } }));
  const res = await saveFederationPeerRoutes(
    CFG,
    'net_1',
    'peer_1',
    { exposedAliases: ['alpha', 'beta', 'alpha'], allowedSenders: ['gamma'] },
    { fetchImpl: mock.fetchImpl },
  );
  const b1 = mock.calls[0]?.body as Record<string, unknown>;
  const b2 = mock.calls[1]?.body as Record<string, unknown>;
  ck('PUT /api/federation/peers/:peer_id/routes sends TWO single-direction PUT calls',
    res.ok
    && mock.calls.length === 2
    && mock.calls[0].method === 'PUT'
    && mock.calls[1].method === 'PUT'
    && b1.direction === 'inbound'
    && JSON.stringify(b1.exposed_aliases) === JSON.stringify(['alpha', 'beta'])
    && JSON.stringify(b1.allowed_senders) === JSON.stringify([])
    && b1.local_network_id === 'net_1'
    && b2.direction === 'outbound'
    && JSON.stringify(b2.exposed_aliases) === JSON.stringify([])
    && JSON.stringify(b2.allowed_senders) === JSON.stringify(['gamma'])
    && b2.local_network_id === 'net_1');

  // If inbound PUT fails, outbound PUT must NOT run
  const failMock = makeMockFetch(() => ({ status: 403, body: { error: 'peer_not_active' } }));
  const failRes = await saveFederationPeerRoutes(
    CFG,
    'net_1',
    'peer_1',
    { exposedAliases: ['alpha'], allowedSenders: ['gamma'] },
    { fetchImpl: failMock.fetchImpl },
  );
  ck('PUT routes stops immediately when inbound call fails', !failRes.ok && failMock.calls.length === 1);
}

// 7. Node inbox federated metadata passthrough
{
  const parsed = parseNodeInboxResponse(200, {
    ok: true,
    alias: 'alpha',
    pending: 1,
    returned: 1,
    scope: 'self',
    messages: [
      {
        id: 'msg_1',
        from: 'ops@partner',
        at: '2026-12-31T18:00:00Z',
        preview: 'hello from remote hub',
        acked: false,
        is_task: false,
        meta_json: JSON.stringify({
          origin_type: 'federated',
          origin_peer_name: 'partner',
          origin_alias: 'ops',
        }),
      },
    ],
  }, 'alpha');
  const origin = parsed.kind === 'ok'
    ? federatedOriginFromMeta(parsed.data.messages[0]?.meta_json, parsed.data.messages[0]?.from)
    : null;
  ck('node-inbox preserves meta_json for federated origin badge',
    parsed.kind === 'ok' && origin !== null && origin.sourceLabel === 'ops@partner');
}

// 8. Bilingual i18n coverage
setLanguagePreference('zh');
const zhBadge = t('federation.originBadge', { source: 'ops@partner' });
const zhTitle = t('federation.title');
setLanguagePreference('en');
const enBadge = t('federation.originBadge', { source: 'ops@partner' });
const enTitle = t('federation.title');
setLanguagePreference('zh');
ck('i18n renders bilingual federation title and cross-Hub origin badge',
  zhTitle === '跨 Hub 联邦'
  && enTitle === 'Cross-Hub Federation'
  && zhBadge === '外部 Hub · ops@partner'
  && enBadge === 'External Hub · ops@partner'
  && !/\p{Script=Han}/u.test(enBadge)
  && !/\p{Script=Han}/u.test(enTitle));

// 9. Source wiring contracts (CRLF-safe)
const read = (p: string) => readFileSync(p, 'utf8').replace(/\r\n?/g, '\n');
const serverScreen = read('src/ServerScreen.tsx');
const serverSidebar = read('src/ServerSidebar.tsx');
const chatScreen = read('src/ChatScreen.tsx');
const inboxSection = read('src/NodeInboxSection.tsx');
const fedCard = read('src/HubFederationCard.tsx');

ck('ServerScreen and ServerSidebar mount HubFederationEntry',
  serverScreen.includes('<HubFederationEntry cfg={cfg} placement="server" />')
  && serverSidebar.includes('<HubFederationEntry cfg={cfg} placement="nav" />'));
ck('ChatScreen wires federatedOriginFromMeta and FederatedOriginBadge',
  chatScreen.includes('federatedOriginFromMeta(')
  && chatScreen.includes('<FederatedOriginBadge origin={federatedOrigin}'));
ck('NodeInboxSection wires federatedOriginFromMeta and FederatedOriginBadge',
  inboxSection.includes('federatedOriginFromMeta(')
  && inboxSection.includes('<FederatedOriginBadge'));
ck('HubFederationCard uses DialogFrame and ui-text, never raw Modal or query token',
  fedCard.includes('<DialogFrame')
  && fedCard.includes("from './ui-text'")
  && !fedCard.includes('<Modal')
  && !fedCard.includes('?token='));

// 10. #7068 PR1 — 1-copy pairing bundle encode/decode & backward-compat raw code
const NOW = 1_800_000_000_000;
const EXP_SEC = Math.floor((NOW + 15 * 60_000) / 1000);

ck('deriveHubHost & suggestPeerAliasFromHub extract readable domain and valid alias slug',
  deriveHubHost('https://Y.Vansin.Top:8443/api') === 'y.vansin.top:8443'
  && deriveHubHost('https://hub-alpha.example.com/') === 'hub-alpha.example.com'
  && suggestPeerAliasFromHub('https://y.vansin.top') === 'y'
  && suggestPeerAliasFromHub('https://Hub_01.example.com:8443') === 'hub_01'
  && suggestPeerAliasFromHub('http://192.168.1.20:8787') === '192-168-1-20'
  && isValidPeerName(suggestPeerAliasFromHub('https://y.vansin.top')));

{
  const bundle = encodeFederationPairBundle({
    code: 'INV-ONE-TIME-CODE-XYZ',
    fingerprint: FP_A.toUpperCase(),
    hubUrl: 'https://y.vansin.top/',
    expiresAt: EXP_SEC,
  });
  ck('encodeFederationPairBundle emits prefixed single-line bundle',
    typeof bundle === 'string'
    && bundle.startsWith(FEDERATION_PAIR_BUNDLE_PREFIX)
    && !/\s/.test(bundle));

  const parsed = parseFederationPairInput(`  ${bundle}  \n`, NOW);
  ck('parseFederationPairInput unpacks bundle into code, normalized fp, hubHost, suggestedAlias, expiresAt',
    parsed.kind === 'bundle'
    && parsed.code === 'INV-ONE-TIME-CODE-XYZ'
    && parsed.fingerprint === FP_A
    && parsed.hubHost === 'y.vansin.top'
    && parsed.suggestedAlias === 'y'
    && parsed.expiresAt === EXP_SEC);

  const expiredParsed = parseFederationPairInput(bundle!, NOW + 16 * 60_000);
  ck('parseFederationPairInput rejects expired bundle safely',
    expiredParsed.kind === 'invalid_bundle' && expiredParsed.reason === 'expired');

  const rawCode = parseFederationPairInput('  PLAIN-LEGACY-CODE-123  ', NOW);
  ck('parseFederationPairInput remains backward-compatible with raw connection code',
    rawCode.kind === 'raw_code' && rawCode.code === 'PLAIN-LEGACY-CODE-123');

  const malformed = parseFederationPairInput(`${FEDERATION_PAIR_BUNDLE_PREFIX}%%%not-base64%%%`, NOW);
  ck('parseFederationPairInput rejects malformed bundle without falling back to raw code',
    malformed.kind === 'invalid_bundle' && malformed.reason === 'malformed');

  const badFpPayload = Buffer.from(JSON.stringify({ v: 1, code: 'ABC', fp: 'short' }), 'utf8').toString('base64url');
  const badFp = parseFederationPairInput(`${FEDERATION_PAIR_BUNDLE_PREFIX}${badFpPayload}`, NOW);
  ck('parseFederationPairInput rejects bundle with invalid 64-hex fingerprint',
    badFp.kind === 'invalid_bundle' && badFp.reason === 'invalid_fingerprint');

  const noCodePayload = Buffer.from(JSON.stringify({ v: 1, code: '   ', fp: FP_A }), 'utf8').toString('base64url');
  const noCode = parseFederationPairInput(`${FEDERATION_PAIR_BUNDLE_PREFIX}${noCodePayload}`, NOW);
  ck('parseFederationPairInput rejects bundle missing code',
    noCode.kind === 'invalid_bundle' && noCode.reason === 'missing_code');

  ck('encodeFederationPairBundle refuses invalid fingerprint or empty code',
    encodeFederationPairBundle({ code: '', fingerprint: FP_A }) === null
    && encodeFederationPairBundle({ code: 'ABC', fingerprint: 'bad' }) === null);
}

// 11. #7068 PR1 — 15-minute TTL local pairing state persistence & cross-Hub detection
{
  const mem = new Map<string, string>();
  let delCount = 0;
  const kv: FederationPairingKv = {
    get: k => mem.get(k) ?? null,
    set: (k, v) => { mem.set(k, v); },
    del: k => { delCount++; mem.delete(k); },
  };

  await saveFederationPairingState(kv, {
    v: 1,
    pendingInvite: {
      sourceHubUrl: 'https://y.vansin.top',
      sourceHubId: 'hub_y',
      sourceFingerprint: FP_A,
      targetFingerprint: FP_B,
      code: 'CODE-Y-TO-X',
      peerName: 'x',
      expiresAt: NOW + FEDERATION_PAIRING_TTL_MS,
    },
    copiedFingerprint: {
      fingerprint: FP_B,
      hubId: 'hub_x',
      hubUrl: 'https://x.vansin.top',
      expiresAt: NOW + 5 * 60_000,
    },
    draft: {
      hubId: 'hub_y',
      wizardTab: 'invite',
      invFingerprint: FP_B,
      invPeerName: 'x',
      accCode: '',
      accFingerprint: '',
      accPeerName: '',
      expiresAt: NOW + FEDERATION_PAIRING_TTL_MS,
    },
  }, NOW);

  ck('saveFederationPairingState writes bounded JSON under storage key',
    mem.has(FEDERATION_PAIRING_STATE_STORAGE_KEY)
    && (mem.get(FEDERATION_PAIRING_STATE_STORAGE_KEY)?.length ?? 9999) < 1500);

  const loaded = await loadFederationPairingState(kv, NOW + 2 * 60_000);
  const crossInviteOnX = findCrossHubPendingInvite(loaded, 'hub_x', NOW + 2 * 60_000);
  const crossInviteOnY = findCrossHubPendingInvite(loaded, 'hub_y', NOW + 2 * 60_000);
  const ownInviteOnY = findOwnPendingInvite(loaded, 'hub_y', NOW + 2 * 60_000);
  const copiedFpOnY = findCrossHubCopiedFingerprint(loaded, 'hub_y', NOW + 2 * 60_000);
  const copiedFpOnX = findCrossHubCopiedFingerprint(loaded, 'hub_x', NOW + 2 * 60_000);

  ck('cross-Hub pending invite detected on remote Hub X with remaining minutes, host, and alias',
    crossInviteOnX !== null
    && crossInviteOnX.code === 'CODE-Y-TO-X'
    && crossInviteOnX.sourceFingerprint === FP_A
    && crossInviteOnX.sourceHost === 'y.vansin.top'
    && crossInviteOnX.suggestedAlias === 'y'
    && crossInviteOnX.remainingMinutes === 13
    && crossInviteOnY === null);

  ck('own pending invite restored when switching back to originating Hub Y',
    ownInviteOnY !== null
    && ownInviteOnY.code === 'CODE-Y-TO-X'
    && ownInviteOnY.remainingMinutes === 13);

  ck('cross-Hub copied fingerprint detected on Hub Y and ignored on originating Hub X',
    copiedFpOnY !== null
    && copiedFpOnY.fingerprint === FP_B
    && copiedFpOnY.sourceHost === 'x.vansin.top'
    && copiedFpOnY.suggestedAlias === 'x'
    && copiedFpOnX === null);

  // Partial expiry: copiedFingerprint expired at +6m, pendingInvite still alive until +15m
  const partiallyPruned = await loadFederationPairingState(kv, NOW + 6 * 60_000);
  ck('loadFederationPairingState prunes expired copiedFingerprint while keeping live pendingInvite',
    partiallyPruned !== null
    && !partiallyPruned.copiedFingerprint
    && partiallyPruned.pendingInvite?.code === 'CODE-Y-TO-X');

  // Full expiry at +16m auto-deletes storage key
  const delBefore = delCount;
  const expiredState = await loadFederationPairingState(kv, NOW + 16 * 60_000);
  ck('loadFederationPairingState auto-clears storage once 15-min TTL elapses',
    expiredState === null && !mem.has(FEDERATION_PAIRING_STATE_STORAGE_KEY) && delCount > delBefore);

  // Corrupt storage self-heals cleanly
  mem.set(FEDERATION_PAIRING_STATE_STORAGE_KEY, '{not-json');
  const corruptLoaded = await loadFederationPairingState(kv, NOW);
  ck('loadFederationPairingState cleans up corrupt JSON cleanly',
    corruptLoaded === null && !mem.has(FEDERATION_PAIRING_STATE_STORAGE_KEY));

  // Explicit clear (e.g. after pairing success or user click Clear)
  await saveFederationPairingState(kv, {
    v: 1,
    copiedFingerprint: { fingerprint: FP_B, hubId: 'hub_x', hubUrl: 'https://x.vansin.top', expiresAt: NOW + FEDERATION_PAIRING_TTL_MS },
  }, NOW);
  await clearFederationPairingState(kv);
  ck('clearFederationPairingState removes stored pairing state immediately',
    !mem.has(FEDERATION_PAIRING_STATE_STORAGE_KEY));
}

// 12. #7068 PR1 — Bilingual i18n & UI source contracts
setLanguagePreference('zh');
const zhBundleBtn = t('federation.copyBundle');
const zhDetected = t('federation.pendingInviteDetected', { host: 'y.vansin.top', minutes: 13 });
setLanguagePreference('en');
const enBundleBtn = t('federation.copyBundle');
const enDetected = t('federation.pendingInviteDetected', { host: 'y.vansin.top', minutes: 13 });
setLanguagePreference('zh');
ck('i18n renders bilingual PR1 pairing bundle and cross-Hub banner copy',
  zhBundleBtn.includes('口令')
  && zhDetected.includes('y.vansin.top')
  && zhDetected.includes('13')
  && enBundleBtn.length > 0
  && enDetected.includes('y.vansin.top')
  && enDetected.includes('13')
  && !/\p{Script=Han}/u.test(enBundleBtn)
  && !/\p{Script=Han}/u.test(enDetected));

ck('HubFederationCard wires 1-copy bundle, collapsible identity bar, and cross-Hub quick-fill banners',
  fedCard.includes('federation-self-toggle')
  && fedCard.includes('federation-copy-bundle')
  && fedCard.includes('federation-copy-code')
  && fedCard.includes('federation-pending-invite-banner')
  && fedCard.includes('federation-copied-fp-bar')
  && fedCard.includes('parseFederationPairInput(')
  && fedCard.includes('clearFederationPairingState('));

// 13. #7069 PR2 — Domain normalization, saved remote Hub filtering, and well-known fingerprint lookup
{
  const n1 = normalizeRemoteHubBaseUrl('adev.hub.anet.sh');
  const n2 = normalizeRemoteHubBaseUrl('https://ADEV.Hub.Anet.Sh:8443/some/path?x=1');
  const n3 = normalizeRemoteHubBaseUrl('http://127.0.0.1:8787/');
  const badEmpty = normalizeRemoteHubBaseUrl('   ');
  const badScheme = normalizeRemoteHubBaseUrl('ftp://hub.example.com');
  const badCreds = normalizeRemoteHubBaseUrl('https://user:pass@hub.example.com');
  const badSpace = normalizeRemoteHubBaseUrl('hub example.com');
  const badLabel = normalizeRemoteHubBaseUrl('not-a-domain');

  ck('normalizeRemoteHubBaseUrl normalizes bare domain to https, strips path/query, keeps http and port',
    n1.ok && n1.baseUrl === 'https://adev.hub.anet.sh' && n1.host === 'adev.hub.anet.sh' && n1.suggestedAlias === 'adev'
    && n2.ok && n2.baseUrl === 'https://adev.hub.anet.sh:8443' && n2.host === 'adev.hub.anet.sh:8443'
    && n3.ok && n3.baseUrl === 'http://127.0.0.1:8787' && n3.suggestedAlias === '127-0-0-1');

  ck('normalizeRemoteHubBaseUrl rejects empty, non-http(s), credentials, whitespace, and bare non-host labels',
    !badEmpty.ok && badEmpty.reason === 'empty'
    && !badScheme.ok && badScheme.reason === 'invalid'
    && !badCreds.ok && badCreds.reason === 'invalid'
    && !badSpace.ok && badSpace.reason === 'invalid'
    && !badLabel.ok && badLabel.reason === 'invalid');

  const saved = filterSavedRemoteHubs(
    [
      { profileId: 'p1', serverUrl: 'https://hub-a.example.com/', username: 'alice', displayName: 'Current A' },
      { profileId: 'p2', serverUrl: 'https://adev.hub.anet.sh', username: 'alice', displayName: '' },
      { profileId: 'p3', serverUrl: 'https://adev.hub.anet.sh/', username: 'bob', displayName: 'Dev Hub' },
      { profileId: 'p4', serverUrl: 'https://y.vansin.top:8443', username: 'root', displayName: '' },
      { profileId: 'p5', serverUrl: 'not-valid', username: 'x', displayName: 'Bad' },
    ],
    'https://hub-a.example.com',
  );
  ck('filterSavedRemoteHubs excludes current Hub & invalid URLs, dedupes by origin, prefers displayName, masks host',
    saved.length === 2
    && saved[0].baseUrl === 'https://adev.hub.anet.sh'
    && saved[0].displayName === 'Dev Hub'
    && saved[0].suggestedAlias === 'adev'
    && saved[0].maskedHost.includes('****')
    && saved[1].baseUrl === 'https://y.vansin.top:8443'
    && saved[1].displayName === ''
    && saved[1].maskedHost.includes('****'));

  // Successful well-known lookup
  const okMock = makeMockFetch(() => ({
    status: 200,
    body: { hub_id: 'hub_remote_b', public_key: 'pk_b', key_id: 'kid_b', fingerprint: FP_B.toUpperCase(), federation_version: 1 },
  }));
  const okRes = await fetchRemoteHubIdentity('adev.hub.anet.sh', 'hub_self_a', { fetchImpl: okMock.fetchImpl });
  ck('fetchRemoteHubIdentity calls GET https://<domain>/.well-known/anet-hub.json without auth and returns normalized fp + alias',
    okRes.ok
    && okRes.data.hub_id === 'hub_remote_b'
    && okRes.data.fingerprint === FP_B
    && okRes.data.baseUrl === 'https://adev.hub.anet.sh'
    && okRes.data.suggestedAlias === 'adev'
    && okRes.data.maskedHost.includes('****')
    && okMock.calls.length === 1
    && okMock.calls[0].url === 'https://adev.hub.anet.sh/.well-known/anet-hub.json'
    && !okMock.calls[0].headers.authorization);

  // Self-Hub rejection
  const selfRes = await fetchRemoteHubIdentity('adev.hub.anet.sh', 'hub_remote_b', { fetchImpl: okMock.fetchImpl });
  ck('fetchRemoteHubIdentity blocks targeting the currently connected Hub (hub_id === selfHubId)',
    !selfRes.ok && selfRes.code === 'self_hub');

  // 404 / 503 disabled rejection
  const mock404 = makeMockFetch(() => ({ status: 404, body: { error: 'Not Found' } }));
  const mock503 = makeMockFetch(() => ({ status: 503, body: { ok: false, error: 'federation_disabled' } }));
  const res404 = await fetchRemoteHubIdentity('old.example.com', 'hub_self_a', { fetchImpl: mock404.fetchImpl });
  const res503 = await fetchRemoteHubIdentity('off.example.com', 'hub_self_a', { fetchImpl: mock503.fetchImpl });
  ck('fetchRemoteHubIdentity maps 404 and 503 federation_disabled to code=disabled',
    !res404.ok && res404.code === 'disabled'
    && !res503.ok && res503.code === 'disabled');

  // Malformed / invalid fingerprint response rejection
  const mockBadFp = makeMockFetch(() => ({
    status: 200,
    body: { hub_id: 'hub_bad', fingerprint: 'not-64-hex', federation_version: 1 },
  }));
  const resBadFp = await fetchRemoteHubIdentity('bad.example.com', 'hub_self_a', { fetchImpl: mockBadFp.fetchImpl });
  ck('fetchRemoteHubIdentity rejects non-64-hex fingerprint response as invalid_response',
    !resBadFp.ok && resBadFp.code === 'invalid_response');

  // Network / timeout error rejection
  const failingFetch = (async () => { throw new Error('ETIMEDOUT'); }) as unknown as typeof fetch;
  const resNet = await fetchRemoteHubIdentity('down.example.com', 'hub_self_a', { fetchImpl: failingFetch });
  ck('fetchRemoteHubIdentity maps fetch/TLS/timeout exceptions to code=network',
    !resNet.ok && resNet.code === 'network');

  // Invalid domain fails locally without touching network
  const neverCalled = makeMockFetch(() => ({ status: 200, body: {} }));
  const resInv = await fetchRemoteHubIdentity('bad domain', 'hub_self_a', { fetchImpl: neverCalled.fetchImpl });
  ck('fetchRemoteHubIdentity rejects invalid URL locally without making a network request',
    !resInv.ok && resInv.code === 'invalid_url' && neverCalled.calls.length === 0);
}

// 14. #7069 PR2 — Bilingual i18n & UI source contracts
setLanguagePreference('zh');
const zhLookup = t('federation.fetchFingerprintAction');
const zhSelfErr = t('federation.lookupErr.selfHub', { target: 'a.h****.sh' });
setLanguagePreference('en');
const enLookup = t('federation.fetchFingerprintAction');
const enSelfErr = t('federation.lookupErr.selfHub', { target: 'a.h****.sh' });
setLanguagePreference('zh');
ck('i18n renders bilingual PR2 remote Hub lookup copy',
  zhLookup.includes('指纹')
  && zhSelfErr.includes('本机')
  && zhSelfErr.includes('a.h****.sh')
  && enLookup.length > 0
  && enSelfErr.includes('a.h****.sh')
  && !/\p{Script=Han}/u.test(enLookup)
  && !/\p{Script=Han}/u.test(enSelfErr));

ck('HubFederationCard wires saved remote Hub chips, domain lookup input, and well-known verification banner',
  fedCard.includes('federation-remote-lookup')
  && fedCard.includes('federation-remote-domain-input')
  && fedCard.includes('federation-fetch-fp-btn')
  && fedCard.includes('federation-lookup-verified')
  && fedCard.includes('filterSavedRemoteHubs(')
  && fedCard.includes('fetchRemoteHubIdentity('));

// 15. #7070 — Inline form errors near submit buttons, non-silent !networkId handling, and alias hint copy
setLanguagePreference('zh');
const zhNetReq = t('federation.val.networkRequired');
const zhAliasHint = t('federation.aliasFormatHint');
setLanguagePreference('en');
const enNetReq = t('federation.val.networkRequired');
const enAliasHint = t('federation.aliasFormatHint');
setLanguagePreference('zh');
ck('i18n renders bilingual #7070 networkRequired and aliasFormatHint copy',
  zhNetReq.includes('网络')
  && zhAliasHint.includes('小写')
  && enNetReq.length > 0
  && enAliasHint.length > 0
  && !/\p{Script=Han}/u.test(enNetReq)
  && !/\p{Script=Han}/u.test(enAliasHint));

{
  const invErrIdx = fedCard.indexOf('testID="federation-invite-error"');
  const invBtnIdx = fedCard.indexOf('testID="federation-generate-code-btn"');
  const accErrIdx = fedCard.indexOf('testID="federation-accept-error"');
  const accBtnIdx = fedCard.indexOf('testID="federation-join-btn"');
  ck('HubFederationCard renders inline errors above submit buttons, field errors, alias hint, and never silently returns on !networkId',
    !fedCard.includes('if (invBusy || !networkId) return;')
    && !fedCard.includes('if (accBusy || !networkId) return;')
    && fedCard.includes("t('federation.val.networkRequired')")
    && fedCard.includes("t('federation.aliasFormatHint')")
    && fedCard.includes('testID="federation-invite-field-error"')
    && fedCard.includes('testID="federation-accept-field-error"')
    && invErrIdx > 0 && invBtnIdx > invErrIdx
    && accErrIdx > 0 && accBtnIdx > accErrIdx);
}

// 16. #7071 — Saved Hub chip immediate domain backfill, timeout distinction, touch target, and deduplicated errors
{
  const slowFetch = ((_u: RequestInfo | URL, init?: RequestInit) => new Promise((_res, rej) => {
    init?.signal?.addEventListener('abort', () => {
      const e = new Error('aborted');
      e.name = 'AbortError';
      rej(e);
    }, { once: true });
  })) as unknown as typeof fetch;
  const resTimeout = await fetchRemoteHubIdentity('slow.example.com', 'hub_self_a', { fetchImpl: slowFetch, timeoutMs: 25 });
  ck('fetchRemoteHubIdentity maps aborted timeout to code=timeout with maskedHost',
    !resTimeout.ok && resTimeout.code === 'timeout' && (resTimeout.maskedHost ?? '').includes('****'));

  ck('formatRemoteLookupTarget formats masked host with optional displayName cleanly',
    formatRemoteLookupTarget('https://adev.hub.anet.sh', 'ANet迭代').includes('ANet迭代')
    && formatRemoteLookupTarget('https://adev.hub.anet.sh', 'ANet迭代').includes('****')
    && !formatRemoteLookupTarget('https://adev.hub.anet.sh').includes('adev.hub.anet.sh'));

  ck('isFormLevelFederationError separates form-level errors from field-level errors (no duplicate display)',
    isFormLevelFederationError({ field: 'form', message: 'net err' }) === true
    && isFormLevelFederationError({ field: 'fingerprint', message: 'fp required' }) === false
    && isFormLevelFederationError({ field: 'peerName', message: 'bad alias' }) === false
    && isFormLevelFederationError({ field: 'code', message: 'code required' }) === false
    && isFormLevelFederationError(null) === false);

  setLanguagePreference('zh');
  const zhFetching = t('federation.lookupFetchingTarget', { target: 'a.h****.sh' });
  const zhTimeout = t('federation.lookupErr.timeout', { target: 'a.h****.sh' });
  setLanguagePreference('en');
  const enFetching = t('federation.lookupFetchingTarget', { target: 'a.h****.sh' });
  const enTimeout = t('federation.lookupErr.timeout', { target: 'a.h****.sh' });
  setLanguagePreference('zh');
  ck('i18n renders bilingual #7071 target fetching and timeout error copy',
    zhFetching.includes('a.h****.sh')
    && zhTimeout.includes('a.h****.sh')
    && enFetching.includes('a.h****.sh')
    && enTimeout.includes('a.h****.sh')
    && !/\p{Script=Han}/u.test(enFetching)
    && !/\p{Script=Han}/u.test(enTimeout));

  ck('HubFederationCard backfills domain immediately on saved-Hub tap, dismisses keyboard, enlarges touch target, and deduplicates field vs form errors',
    fedCard.includes('Keyboard.dismiss()')
    && fedCard.includes('setRemoteDomainInput(item.host)')
    && fedCard.includes('selectedSavedHubId')
    && fedCard.includes('hitSlop={6}')
    && fedCard.includes('minHeight: 40')
    && fedCard.includes('testID="federation-lookup-loading"')
    && fedCard.includes('isFormLevelFederationError(invError)')
    && fedCard.includes('isFormLevelFederationError(accError)'));
}

console.log(`\n${pass}/${total} passed`);
if (pass !== total) process.exit(1);
