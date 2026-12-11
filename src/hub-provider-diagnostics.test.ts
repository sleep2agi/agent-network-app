// #6103 (parent #6097) — Wave 2 Hub Provider connectivity diagnostics,
// cross-runtime bindings/drift matrix, batch sync, legacy Hub 404 graceful degradation & key paste trim.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  HUB_PROVIDER_PROBE_REASONS,
  formatProbeDiagnostic,
  outdatedBindingTargetIds,
  parseHubProviderBindings,
  parseHubProviderSyncResult,
  parseHubProviderTestResult,
  probeReasonI18nKey,
  summarizeProviderBindings,
  verificationBadgeInfo,
} from './hub-provider-diagnostics';
import {
  readHubProviderBindings,
  syncHubProviderBindings,
  testHubProviderConfig,
} from './hub-provider-management-api';
import { setLanguagePreference, t } from './i18n';
import './i18n-hub-provider-management';

let passed = 0;
let total = 0;
const ck = (name: string, ok: boolean, detail = '') => {
  total += 1;
  assert.ok(ok, `${name}${detail ? ` — ${detail}` : ''}`);
  passed += 1;
  console.log(`PASS: ${name}`);
};

// ── 1. All 15 probe.reason values map to actionable human-readable zh/en guidance ──
ck('exactly 15 documented probe.reason codes exist (incl. host_not_allowlisted)', HUB_PROVIDER_PROBE_REASONS.length === 15 && HUB_PROVIDER_PROBE_REASONS.includes('host_not_allowlisted'));

for (const reason of HUB_PROVIDER_PROBE_REASONS) {
  const key = probeReasonI18nKey(reason);
  setLanguagePreference('zh');
  const zh = formatProbeDiagnostic(
    { reachable: reason === 'ok' || reason === 'ok_fallback', endpoint: '/models', http_status: reason === 'auth_fail' ? 401 : null, reason },
    t,
  );
  setLanguagePreference('en');
  const en = formatProbeDiagnostic(
    { reachable: reason === 'ok' || reason === 'ok_fallback', endpoint: '/models', http_status: reason === 'auth_fail' ? 401 : null, reason },
    t,
  );
  setLanguagePreference('zh');

  const isSuccess = reason === 'ok' || reason === 'ok_fallback';
  ck(
    `probe.reason "${reason}" maps to distinct zh & en human advice (never raw key/code)`,
    key === `hubProvider.probeReason.${reason}`
      && zh.advice.length >= 10
      && en.advice.length >= 10
      && zh.advice !== key
      && en.advice !== key
      && zh.advice !== reason
      && en.advice !== reason
      && zh.advice !== en.advice
      && (isSuccess ? zh.tone === 'ok' : zh.tone !== 'ok'),
    JSON.stringify({ reason, zh, en }),
  );
}

// Specific high-value troubleshooting hints
{
  setLanguagePreference('zh');
  const authDiag = formatProbeDiagnostic({ reachable: false, endpoint: '/models', http_status: 401, reason: 'auth_fail' }, t);
  const notFoundDiag = formatProbeDiagnostic({ reachable: false, endpoint: '/models', http_status: 404, reason: 'endpoint_not_found' }, t);
  const ssrfDiag = formatProbeDiagnostic({ reachable: false, endpoint: '/models', http_status: null, reason: 'ssrf_blocked' }, t);
  const allowlistDiag = formatProbeDiagnostic({ reachable: false, endpoint: '/models', http_status: null, reason: 'host_not_allowlisted' }, t);
  ck(
    'auth_fail / endpoint_not_found / ssrf_blocked / host_not_allowlisted include concrete remediation hints',
    (authDiag.advice.includes('Key') || authDiag.advice.includes('密钥'))
      && notFoundDiag.advice.includes('/v1')
      && (ssrfDiag.advice.includes('内网') || ssrfDiag.advice.includes('SSRF') || ssrfDiag.advice.includes('安全'))
      && allowlistDiag.tone === 'warn'
      && allowlistDiag.advice.includes('白名单')
      && allowlistDiag.advice.includes('目标节点'),
    JSON.stringify({ authDiag, notFoundDiag, ssrfDiag, allowlistDiag }),
  );
}

// Unknown probe reason gracefully falls back without throwing
{
  const unknownDiag = formatProbeDiagnostic({ reachable: false, endpoint: '/models', http_status: 418, reason: 'brand_new_future_reason' }, t, 'Teapot');
  ck('unknown probe.reason degrades gracefully', unknownDiag.tone === 'failed' && unknownDiag.advice.length > 0 && !unknownDiag.advice.includes('hubProvider.probeReason.'));
}

// ── 2. Verification badge helper ──
{
  const okBadge = verificationBadgeInfo({ verification: 'verified', verification_latency_ms: 240, verified_at: 1700000000000 });
  const failBadge = verificationBadgeInfo({ verification: 'failed', verification_message: 'HTTP 401' });
  const noneBadge = verificationBadgeInfo({ verification: 'not_checked' });
  ck(
    'verificationBadgeInfo distinguishes verified+latency, failed, and not_checked',
    okBadge.status === 'verified' && okBadge.latencyMs === 240
      && failBadge.status === 'failed' && failBadge.latencyMs === null
      && noneBadge.status === 'not_checked' && noneBadge.latencyMs === null,
  );
}

// ── 3. Parsers & drift summary helpers ──
{
  const parsedTest = parseHubProviderTestResult(
    {
      ok: true,
      network_id: 'net-1',
      provider_id: 'openai',
      verification: 'verified',
      verified_at: 1700000001000,
      verification_message: 'Connected via /models',
      verification_latency_ms: 185,
      probe: { reachable: true, endpoint: '/models', http_status: 200, reason: 'ok' },
      provider: {
        id: 'openai',
        label: 'OpenAI',
        enabled: true,
        protocol: 'openai-responses',
        baseUrl: 'https://api.openai.com/v1',
        models: ['gpt-4.1'],
        revision: 2,
        updated_at: 1700000000000,
        source: 'hub',
        credential_present: true,
        verification: 'verified',
        verified_at: 1700000001000,
        verification_message: 'Connected via /models',
        verification_latency_ms: 185,
        compatible_runtimes: ['codex-tui'],
      },
    },
    'net-1',
    'openai',
  );
  ck(
    'parseHubProviderTestResult validates scope, probe shape, latency and embedded provider',
    parsedTest !== null
      && parsedTest.verification === 'verified'
      && parsedTest.verification_latency_ms === 185
      && parsedTest.probe.reason === 'ok'
      && parsedTest.provider?.verification === 'verified',
  );
  ck(
    'parseHubProviderTestResult rejects foreign network or mismatched provider_id',
    parseHubProviderTestResult({ ok: true, network_id: 'net-other', provider_id: 'openai', verification: 'verified', verified_at: 1, verification_message: '', verification_latency_ms: 10, probe: { reachable: true, endpoint: '/models', http_status: 200, reason: 'ok' } }, 'net-1', 'openai') === null,
  );

  const bindingsRaw = {
    ok: true,
    network_id: 'net-1',
    provider_id: 'openai',
    provider_revision: 3,
    provider_enabled: true,
    summary: { total: 3, in_sync: 1, outdated: 1, disabled_upstream: 1 },
    bindings: [
      {
        target_id: 'd_1', target_kind: 'daemon', runtime: 'codex-tui', alias: 'mac-daemon', online: true,
        provider_revision: 3, applied_revision: 3, applied_at: 1700000000000, status: 'succeeded',
        last_error: null, last_request_id: 'dps_1', last_attempted_at: 1700000000000, drift: 'in_sync',
      },
      {
        target_id: 'n_v2_a', target_kind: 'node', runtime: 'opencode-v2', alias: 'coder-v2', online: true,
        provider_revision: 3, applied_revision: 2, applied_at: 1699999000000, status: 'succeeded',
        last_error: null, last_request_id: 'req_1', last_attempted_at: 1699999000000, drift: 'outdated',
      },
      {
        target_id: 'n_v2_b', target_kind: 'node', runtime: 'opencode-v2', alias: 'paused-v2', online: false,
        provider_revision: 3, applied_revision: 1, applied_at: null, status: 'failed',
        last_error: 'node offline', last_request_id: null, last_attempted_at: 1699998000000, drift: 'disabled_upstream',
      },
    ],
  };
  const parsedBindings = parseHubProviderBindings(bindingsRaw, 'net-1', 'openai');
  ck(
    'parseHubProviderBindings parses mixed daemon/node bindings and drift summary',
    parsedBindings !== null
      && parsedBindings.bindings.length === 3
      && parsedBindings.summary.total === 3
      && parsedBindings.summary.in_sync === 1
      && parsedBindings.summary.outdated === 1
      && parsedBindings.summary.disabled_upstream === 1,
  );
  const recomputed = summarizeProviderBindings(parsedBindings!.bindings);
  ck(
    'summarizeProviderBindings and outdatedBindingTargetIds derive accurate counts & targets',
    recomputed.total === 3 && recomputed.in_sync === 1 && recomputed.outdated === 1 && recomputed.disabled_upstream === 1
      && JSON.stringify(outdatedBindingTargetIds(parsedBindings!.bindings)) === JSON.stringify(['n_v2_a']),
  );
  ck(
    'parseHubProviderBindings fails closed on foreign network',
    parseHubProviderBindings(bindingsRaw, 'net-other', 'openai') === null,
  );

  const parsedSync = parseHubProviderSyncResult(
    {
      ok: true,
      network_id: 'net-1',
      provider_id: 'openai',
      provider_revision: 3,
      summary: { requested: 2, succeeded: 1, queued: 1, failed: 0 },
      results: [
        { ok: true, targetId: 'n_v2_a', targetKind: 'node', runtime: 'opencode-v2', status: 'succeeded', appliedRevision: 3 },
        { ok: true, targetId: 'd_1', targetKind: 'daemon', runtime: 'codex-tui', status: 'queued', requestId: 'dps_2' },
      ],
    },
    'net-1',
    'openai',
  );
  ck(
    'parseHubProviderSyncResult parses summary and per-target receipts',
    parsedSync !== null
      && parsedSync.summary.succeeded === 1
      && parsedSync.summary.queued === 1
      && parsedSync.results.length === 2
      && parsedSync.results[0]?.targetId === 'n_v2_a',
  );
}

// ── 4. API client legacy Hub 404 graceful degradation & 409 disabled handling ──
{
  const originalFetch = globalThis.fetch;
  const cfg = { serverUrl: 'https://hub.example.test', token: 'utok_synthetic', networkId: 'net-1' };
  const ctrl = new AbortController();
  const seenUrls: string[] = [];

  try {
    // Legacy Hub returns plain 404 HTML/text for new REST routes
    globalThis.fetch = (async (input: any) => {
      seenUrls.push(String(input));
      return new Response('Not Found', { status: 404, headers: { 'content-type': 'text/plain' } });
    }) as typeof fetch;

    const testOld = await testHubProviderConfig(cfg, 'openai', ctrl.signal);
    const bindOld = await readHubProviderBindings(cfg, 'openai', ctrl.signal);
    const syncOld = await syncHubProviderBindings(cfg, 'openai', {}, ctrl.signal);
    ck(
      'legacy Hub 404 degrades gracefully to kind=unsupported across /test, /bindings and /sync',
      testOld.kind === 'unsupported' && bindOld.kind === 'unsupported' && syncOld.kind === 'unsupported'
        && seenUrls.some(u => u.endsWith('/api/providers/openai/test?network_id=net-1'))
        && seenUrls.some(u => u.endsWith('/api/providers/openai/bindings?network_id=net-1'))
        && seenUrls.some(u => u.endsWith('/api/providers/openai/sync?network_id=net-1')),
      JSON.stringify({ testOld, bindOld, syncOld, seenUrls }),
    );

    // 409 hub_provider_disabled on /sync
    globalThis.fetch = (async () =>
      new Response(JSON.stringify({ ok: false, error: 'hub_provider_disabled' }), {
        status: 409,
        headers: { 'content-type': 'application/json' },
      })) as typeof fetch;
    const syncDisabled = await syncHubProviderBindings(cfg, 'openai', { targetIds: ['n_v2_a'] }, ctrl.signal);
    ck('409 hub_provider_disabled classifies cleanly as kind=disabled', syncDisabled.kind === 'disabled');
  } finally {
    globalThis.fetch = originalFetch;
  }
}

// ── 5. UI wiring & zero-conflict guards ──
{
  const root = join(import.meta.dir, '..');
  const screenSrc = readFileSync(join(root, 'src/HubProviderManagementScreen.tsx'), 'utf8');
  ck(
    'HubProviderManagementScreen wires test button, verification badge, bindings drift matrix, batch sync & key trim',
    screenSrc.includes('testHubProviderConfig')
      && screenSrc.includes('readHubProviderBindings')
      && screenSrc.includes('syncHubProviderBindings')
      && screenSrc.includes('hub-provider-test-')
      && screenSrc.includes('hub-provider-verification-')
      && screenSrc.includes('hub-provider-bindings-card')
      && screenSrc.includes('hub-provider-sync-outdated')
      && screenSrc.includes('sanitizeHubProviderKey')
      && !/demo|localStorage|AsyncStorage|simulateProvider/.test(screenSrc),
  );
}

console.log(`\n${passed}/${total} passed`);
if (passed !== total) process.exit(1);
