// #6946 (parent #6926 / #6925) — Unit, dedupe, Turnstile, contrast & wiring tests for Mobile Pair Redeem (PR-4).
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { setLanguagePreference, t } from './i18n';
import './i18n-onboarding-cloud';
import { resolvePalette } from './theme';
import { classifyCloudRegisterError, describeOnboardingError } from './onboarding-hub-choice';
import {
  createScanDedupeGuard, describePairRedeemError, parsePairUri, redeemPairCode, redeemPairUri,
  type PairRedeemFetchLike,
} from './mobile-pair-redeem';

let passed = 0, total = 0;
const check = async (name: string, fn: () => void | Promise<void>) => {
  total++; await fn(); passed++; console.log(`  ✓ ${name}`);
};

function contrastRatio(hexA: string, hexB: string): number {
  const lum = (hex: string) => {
    const h = hex.replace('#', '');
    const rgb = [0, 2, 4].map(i => Number.parseInt(h.slice(i, i + 2), 16) / 255)
      .map(c => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
    return 0.2126 * rgb[0] + 0.7152 * rgb[1] + 0.0722 * rgb[2];
  };
  const l1 = lum(hexA), l2 = lum(hexB);
  return (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05);
}

const mockRes = (status: number, body: unknown, headers: Record<string, string> = {}) => ({
  ok: status >= 200 && status < 300,
  status,
  headers: { get: (k: string) => headers[k.toLowerCase()] ?? headers[k] ?? null },
  text: async () => (typeof body === 'string' ? body : JSON.stringify(body)),
});

async function main() {
  await check('parsePairUri & redeemPairUri enforce HTTPS allowlist and block unsafe/utok_ URIs with zero network calls', async () => {
    let calls = 0;
    const spyFetch: PairRedeemFetchLike = async () => { calls++; return mockRes(200, {}); };

    const okShort = parsePairUri('https://anet.sh/h/k9x2m7pq#pair=PairCode_12345&v=1');
    assert.equal(okShort.ok, true);
    const okDirect = parsePairUri('https://k9x2m7pq.h.anet.sh#pair=PairCode_12345&v=1');
    assert.equal(okDirect.ok, true);

    const badUris = [
      'http://anet.sh/h/k9x2m7pq#pair=PairCode_12345&v=1',
      'https://evil.example/h/k9x2m7pq#pair=PairCode_12345&v=1',
      'https://anet.sh/h/k9x2m7pq?pair=PairCode_12345#v=1',
      'https://anet.sh/h/k9x2m7pq#pair=utok_leaked_secret&v=1',
    ];
    for (const bad of badUris) {
      const r = await redeemPairUri(bad, { fetcher: spyFetch });
      assert.equal(r.ok, false);
      if (!r.ok) assert.equal(r.code, 'invalid_uri');
    }
    assert.equal(calls, 0, 'invalid URIs must never trigger network requests');

    const unsafeMsg = describePairRedeemError({ ok: false, code: 'invalid_uri', status: 0, reject_reason: 'forbidden_token' }, 'zh');
    assert.ok(unsafeMsg.title.includes('不安全'));
  });

  await check('redeemPairCode posts to /api/auth/pair/redeem (no query token) and handles success + 410/409/403/429/network', async () => {
    let seenUrl = '', seenBody = '';
    const ok = await redeemPairUri('https://anet.sh/h/k9x2m7pq#pair=PairCode_2026&v=1', {
      clientLabel: 'ANet iOS', clientKind: 'ios',
      fetcher: async (url, init) => {
        seenUrl = url; seenBody = init?.body ?? '';
        return mockRes(200, { ok: true, token: 'utok_paired_1', user: { username: 'alice', display_name: 'Alice' }, network_id: 'net_local_1' });
      },
    });
    assert.equal(seenUrl, 'https://k9x2m7pq.h.anet.sh/api/auth/pair/redeem');
    assert.ok(!seenUrl.includes('token=') && !seenUrl.includes('pair_code='));
    assert.deepEqual(JSON.parse(seenBody), { pair_code: 'PairCode_2026', client_label: 'ANet iOS', client_kind: 'ios' });
    assert.deepEqual(ok, { ok: true, token: 'utok_paired_1', user: { username: 'alice', display_name: 'Alice' }, network_id: 'net_local_1', hub_url: 'https://k9x2m7pq.h.anet.sh' });

    const fallbackNet = await redeemPairCode({
      hubUrl: 'https://k9x2m7pq.h.anet.sh', pairCode: 'PairCode_2026',
      fetcher: async () => mockRes(200, { ok: true, token: 'utok_paired_2', username: 'owner' }),
      resolveNetworkId: async () => 'net_resolved_2',
    });
    assert.equal(fallbackNet.ok && fallbackNet.network_id === 'net_resolved_2', true);

    const errCases: Array<[number, unknown, Record<string, string>, string, number?]> = [
      [410, { ok: false, error: 'pair_expired' }, {}, 'pair_expired'],
      [409, { ok: false, error: 'pair_used' }, {}, 'pair_used'],
      [403, { ok: false, error: 'pair_disabled' }, {}, 'pair_disabled'],
      [429, { ok: false, error: 'rate_limited', retry_after_ms: 35_000 }, {}, 'rate_limited', 35_000],
      [429, { ok: false, error: 'rate_limited' }, { 'retry-after': '18' }, 'rate_limited', 18_000],
      [503, { ok: false, error: 'tunnel_offline' }, {}, 'tunnel_offline'],
    ];
    for (const [status, body, hdrs, expectedCode, expectedRetry] of errCases) {
      const r = await redeemPairCode({
        hubUrl: 'https://k9x2m7pq.h.anet.sh', pairCode: 'PairCode_2026',
        fetcher: async () => mockRes(status, body, hdrs),
      });
      assert.equal(r.ok, false);
      if (!r.ok) {
        assert.equal(r.code, expectedCode);
        if (expectedRetry !== undefined) {
          assert.equal(r.retry_after_ms, expectedRetry);
          const zh = describePairRedeemError(r, 'zh');
          const en = describePairRedeemError(r, 'en');
          assert.ok(zh.guidance.includes(String(expectedRetry / 1000)) && en.guidance.includes(String(expectedRetry / 1000)));
        }
      }
    }

    const netErr = await redeemPairCode({
      hubUrl: 'https://k9x2m7pq.h.anet.sh', pairCode: 'PairCode_2026',
      fetcher: async () => { throw new Error('network down'); },
    });
    assert.deepEqual(netErr, { ok: false, code: 'network_error', status: 0 });
  });

  await check('createScanDedupeGuard blocks duplicate scan frames until released', () => {
    const guard = createScanDedupeGuard();
    assert.equal(guard.tryAcquire(''), false);
    assert.equal(guard.tryAcquire('https://anet.sh/h/k9x2m7pq#pair=Code12345&v=1'), true);
    assert.equal(guard.isLocked(), true);
    assert.equal(guard.tryAcquire('https://anet.sh/h/k9x2m7pq#pair=Code12345&v=1'), false, 'blocks duplicate frame');
    assert.equal(guard.tryAcquire('https://anet.sh/h/other123#pair=Code67890&v=1'), false, 'blocks concurrent scan while redeeming');
    guard.release();
    assert.equal(guard.isLocked(), false);
    assert.equal(guard.tryAcquire('https://anet.sh/h/k9x2m7pq#pair=CodeNew99&v=1'), true);
  });

  await check('Turnstile / captcha errors classify cleanly instead of weak_password or registration_closed (#95394)', () => {
    assert.equal(classifyCloudRegisterError(400, 'turnstile_required'), 'turnstile_required');
    assert.equal(classifyCloudRegisterError(403, 'turnstile_required'), 'turnstile_required');
    assert.equal(classifyCloudRegisterError(400, 'captcha_required'), 'turnstile_required');
    assert.equal(classifyCloudRegisterError(403, 'captcha_required'), 'turnstile_required');
    const zh = describeOnboardingError('turnstile_required', 'zh');
    const en = describeOnboardingError('turnstile_required', 'en');
    assert.ok(zh.title.includes('人机验证') && en.title.toLowerCase().includes('verification'));
    assert.equal(zh.retryable, true);
  });

  await check('MobilePairModal i18n, zero Han literals, theme rebuild, WCAG AA contrast, >=44px touch targets & camera fallback wiring', () => {
    const modalSrc = readFileSync(new URL('./MobilePairModal.tsx', import.meta.url), 'utf8');
    const quickSrc = readFileSync(new URL('./CloudQuickEntry.tsx', import.meta.url), 'utf8');
    const redeemSrc = readFileSync(new URL('./mobile-pair-redeem.ts', import.meta.url), 'utf8');

    // Zero untranslated Han literals in MobilePairModal.tsx & all t('onboarding.pair.*') keys resolve in zh/en
    const strippedComments = modalSrc.replace(/\/\/[^\n]*/g, '').replace(/\/\*[\s\S]*?\*\//g, '');
    assert.ok(!/\p{Script=Han}/u.test(strippedComments), 'MobilePairModal.tsx must contain zero untranslated Han literals');
    const keyMatches = [...modalSrc.matchAll(/'(onboarding\.pair\.[a-zA-Z0-9_]+)'/g)].map(m => m[1]);
    assert.ok(keyMatches.length >= 10, 'uses onboarding.pair.* i18n keys');
    for (const k of new Set(keyMatches)) {
      setLanguagePreference('zh'); const zh = t(k);
      setLanguagePreference('en'); const en = t(k);
      assert.notEqual(zh, k, `missing zh key ${k}`); assert.notEqual(en, k, `missing en key ${k}`); assert.notEqual(zh, en, `distinct zh/en for ${k}`);
    }
    setLanguagePreference('zh');

    // Camera API, permission denial fallback, dedupe lock, theme rebuild, zero console.*
    assert.ok(modalSrc.includes('useCameraPermissions') && modalSrc.includes("barcodeTypes: ['qr']") && modalSrc.includes('CameraView'), 'uses expo-camera CameraView + qr barcodeScannerSettings + useCameraPermissions');
    assert.ok(modalSrc.includes('mobile-pair-permission-box') && modalSrc.includes('Linking.openSettings()'), 'handles denied camera permission gracefully');
    assert.ok(modalSrc.includes('mobile-pair-camera-unavailable'), 'gracefully degrades on desktop/web');
    assert.ok(modalSrc.includes('createScanDedupeGuard()') && modalSrc.includes('scanGuardRef.current.tryAcquire'), 'prevents duplicate QR scan triggers');
    assert.ok(modalSrc.includes('onThemeChange(() => { styles = makeStyles(); })'), 'rebuilds styles on theme change');
    assert.ok(!/\bconsole\.(log|info|warn|error|debug)\b/.test(modalSrc) && !/\bconsole\.(log|info|warn|error|debug)\b/.test(redeemSrc), 'zero console.*');

    assert.ok(modalSrc.includes('<DialogFrame'), 'uses shared DialogFrame for safe-area, scrim & keyboard avoider');
    for (const token of ['inlineBtn', 'inputShell', 'primaryBtn', 'secondaryBtn', 'ghostBtn']) {
      assert.ok(new RegExp(`${token}:\\s*\\{[^}]*minHeight:\\s*44`).test(modalSrc), `${token} >= 44px`);
    }
    for (const mode of ['light', 'dark'] as const) {
      const p = resolvePalette(mode);
      const errFg = mode === 'light' ? '#b91c1c' : '#f87171', errBg = mode === 'light' ? '#fff1f2' : '#291417';
      assert.ok(contrastRatio(p.onAccent, p.accent) >= 4.5, `${mode} CTA contrast >= 4.5`);
      assert.ok(contrastRatio(errFg, errBg) >= 4.5, `${mode} error contrast >= 4.5`);
      assert.ok(contrastRatio(p.text, p.card) >= 4.5 && contrastRatio(p.textSecondary, p.card) >= 4.5, `${mode} card contrast >= 4.5`);
    }
    assert.ok(quickSrc.includes("import MobilePairModal from './MobilePairModal'") && quickSrc.includes('<MobilePairModal'), 'CloudQuickEntry wires MobilePairModal');

    // #95484: app.json expo-camera plugin must enable barcode scanning for native QR pairing on iOS & Android
    const appJson = JSON.parse(readFileSync(new URL('../app.json', import.meta.url), 'utf8')) as { expo?: { plugins?: unknown[] } };
    const cameraPlugin = (appJson.expo?.plugins ?? []).find(p => Array.isArray(p) && p[0] === 'expo-camera') as [string, Record<string, unknown>] | undefined;
    assert.ok(cameraPlugin && cameraPlugin[1]?.barcodeScannerEnabled !== false && cameraPlugin[1]?.barcodeScannerEnabled === true,
      'app.json expo-camera plugin must set barcodeScannerEnabled: true');
  });

  console.log(`mobile-pair-redeem: ${passed}/${total} passed`);
}

void main();
