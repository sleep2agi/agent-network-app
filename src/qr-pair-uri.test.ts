// #6929 (parent #6926 / #6925) — Strict allowlist parser tests for Track 1 pairing QR URIs.
import { strict as assert } from 'node:assert';
import {
  ANET_SHORT_LINK_ORIGIN,
  ANET_TUNNEL_SUFFIX,
  buildQrPairUri,
  isValidTunnelSlug,
  parseQrPairUri,
} from './qr-pair-uri';

let passed = 0, total = 0;
function check(name: string, fn: () => void) {
  total++;
  fn();
  passed++;
  console.log(`  ✓ ${name}`);
}

check('parses canonical short qr_uri and resolves canonical hub_url', () => {
  const res = parseQrPairUri('https://anet.sh/h/k9x2m7pq#pair=AbCdEf12_34-56&v=1');
  assert.deepEqual(res, {
    ok: true,
    format: 'short',
    slug: 'k9x2m7pq',
    pair_code: 'AbCdEf12_34-56',
    version: 1,
    hub_url: 'https://k9x2m7pq.h.anet.sh',
    short_url: 'https://anet.sh/h/k9x2m7pq',
  });
});

check('parses direct subdomain qr_uri and allows omitted v=1', () => {
  const res = parseQrPairUri('https://my-mac-01.h.anet.sh/#pair=ZxCvBn9876543210');
  assert.equal(res.ok, true);
  if (res.ok) {
    assert.equal(res.format, 'direct');
    assert.equal(res.slug, 'my-mac-01');
    assert.equal(res.pair_code, 'ZxCvBn9876543210');
    assert.equal(res.hub_url, 'https://my-mac-01.h.anet.sh');
    assert.equal(res.short_url, 'https://anet.sh/h/my-mac-01');
    assert.equal(res.version, 1);
  }
});

check('rejects non-HTTPS, custom ports, embedded credentials and untrusted hosts', () => {
  const bad = [
    ['http://anet.sh/h/k9x2m7pq#pair=AbCdEf123456', 'non_https'],
    ['http://k9x2m7pq.h.anet.sh#pair=AbCdEf123456', 'non_https'],
    ['https://evil.example/h/k9x2m7pq#pair=AbCdEf123456', 'untrusted_host'],
    ['https://k9x2m7pq.h.anet.sh.evil.com#pair=AbCdEf123456', 'untrusted_host'],
    ['https://a.b.h.anet.sh#pair=AbCdEf123456', 'untrusted_host'],
    ['https://127.0.0.1/h/k9x2m7pq#pair=AbCdEf123456', 'untrusted_host'],
    ['https://anet.sh:8443/h/k9x2m7pq#pair=AbCdEf123456', 'untrusted_host'],
    ['https://user:pass@anet.sh/h/k9x2m7pq#pair=AbCdEf123456', 'invalid_url'],
    ['https://anet.sh/other/k9x2m7pq#pair=AbCdEf123456', 'untrusted_host'],
    ['https://k9x2m7pq.h.anet.sh/api/tasks#pair=AbCdEf123456', 'untrusted_host'],
  ] as const;
  for (const [uri, reason] of bad) {
    const r = parseQrPairUri(uri);
    assert.equal(r.ok, false, `should reject ${uri}`);
    if (!r.ok) assert.equal(r.reason, reason, `${uri} expected ${reason}, got ${r.reason}`);
  }
});

check('rejects pair code in query string so tickets never leak into server/CDN logs', () => {
  const q1 = parseQrPairUri('https://anet.sh/h/k9x2m7pq?pair=AbCdEf123456#v=1');
  const q2 = parseQrPairUri('https://k9x2m7pq.h.anet.sh?pair_code=AbCdEf123456#pair=AbCdEf123456&v=1');
  const q3 = parseQrPairUri('https://anet.sh/h/k9x2m7pq?PAIR=AbCdEf123456#pair=AbCdEf123456&v=1');
  const q4 = parseQrPairUri('https://anet.sh/h/k9x2m7pq?Pair_Code=AbCdEf123456#pair=AbCdEf123456&v=1');
  const q5 = parseQrPairUri('https://anet.sh/h/k9x2m7pq?TICKET=AbCdEf123456#pair=AbCdEf123456&v=1');
  assert.deepEqual(q1, { ok: false, reason: 'pair_in_query' });
  assert.deepEqual(q2, { ok: false, reason: 'pair_in_query' });
  assert.deepEqual(q3, { ok: false, reason: 'pair_in_query' });
  assert.deepEqual(q4, { ok: false, reason: 'pair_in_query' });
  assert.deepEqual(q5, { ok: false, reason: 'pair_in_query' });
});

check('rejects any URI containing long-lived utok_ or ntok_ tokens', () => {
  const t1 = parseQrPairUri('https://anet.sh/h/k9x2m7pq#pair=utok_secret123456&v=1');
  const t2 = parseQrPairUri('https://k9x2m7pq.h.anet.sh#pair=ntok_secret123456&v=1');
  const t3 = parseQrPairUri('https://anet.sh/h/k9x2m7pq#token=utok_abc&pair=AbCdEf123456&v=1');
  assert.deepEqual(t1, { ok: false, reason: 'forbidden_token' });
  assert.deepEqual(t2, { ok: false, reason: 'forbidden_token' });
  assert.deepEqual(t3, { ok: false, reason: 'forbidden_token' });
});

check('enforces strict slug regex ^[a-z0-9][a-z0-9-]{2,31}$ and rejects invalid slugs/codes/versions', () => {
  assert.equal(isValidTunnelSlug('abc'), true);
  assert.equal(isValidTunnelSlug('k9x2m7pq'), true);
  assert.equal(isValidTunnelSlug('ab'), false);
  assert.equal(isValidTunnelSlug('-abc'), false);
  assert.equal(isValidTunnelSlug('abc-'), false);
  assert.equal(isValidTunnelSlug('a'.repeat(33)), false);
  assert.equal(isValidTunnelSlug('bad_slug'), false);

  assert.deepEqual(parseQrPairUri('https://anet.sh/h/ab#pair=AbCdEf123456&v=1'), { ok: false, reason: 'invalid_slug' });
  assert.deepEqual(parseQrPairUri('https://anet.sh/h/bad_slug#pair=AbCdEf123456&v=1'), { ok: false, reason: 'invalid_slug' });
  assert.deepEqual(parseQrPairUri('https://anet.sh/h/k9x2m7pq#v=1'), { ok: false, reason: 'missing_pair_code' });
  assert.deepEqual(parseQrPairUri('https://anet.sh/h/k9x2m7pq#pair=short&v=1'), { ok: false, reason: 'invalid_pair_code' });
  assert.deepEqual(parseQrPairUri('https://anet.sh/h/k9x2m7pq#pair=AbCdEf123456&v=2'), { ok: false, reason: 'unsupported_version' });
  assert.deepEqual(parseQrPairUri(''), { ok: false, reason: 'empty' });
  assert.deepEqual(parseQrPairUri('https://anet.sh/h/k9x2m7pq#pair=' + 'a'.repeat(600)), { ok: false, reason: 'too_long' });
});

check('buildQrPairUri round-trips cleanly and refuses invalid inputs', () => {
  const shortUri = buildQrPairUri('k9x2m7pq', 'PairCode_2026_OK');
  assert.equal(shortUri, `${ANET_SHORT_LINK_ORIGIN}/h/k9x2m7pq#pair=PairCode_2026_OK&v=1`);
  const directUri = buildQrPairUri('k9x2m7pq', 'PairCode_2026_OK', 'direct');
  assert.equal(directUri, `https://k9x2m7pq${ANET_TUNNEL_SUFFIX}#pair=PairCode_2026_OK&v=1`);
  assert.equal(parseQrPairUri(shortUri).ok, true);
  assert.equal(parseQrPairUri(directUri).ok, true);
  assert.throws(() => buildQrPairUri('bad_slug', 'PairCode_2026_OK'));
  assert.throws(() => buildQrPairUri('k9x2m7pq', 'utok_leak_123456'));
});

console.log(`qr-pair-uri: ${passed}/${total} passed`);
