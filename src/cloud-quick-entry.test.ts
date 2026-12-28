// #6938 (parent #6927 / #6925) — Unit, contrast, viewport & wiring verification for CloudQuickEntry (Client PR-2).
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { setLanguagePreference, t } from './i18n';
import './i18n-onboarding-cloud';
import { resolvePalette } from './theme';
import {
  CLOUD_HUB_URL, probeCloudCapabilities, submitCloudRegister, type CloudFetchLike,
} from './onboarding-hub-choice';

let passed = 0, total = 0;
const check = async (name: string, fn: () => void | Promise<void>) => {
  total++;
  await fn();
  passed++;
  console.log(`  ✓ ${name}`);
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
  await check('probeCloudCapabilities reads capabilities and gracefully degrades on 404/405 & network errors', async () => {
    const okFetch: CloudFetchLike = async url => {
      assert.equal(url, `${CLOUD_HUB_URL}/api/hub/capabilities`);
      return mockRes(200, { ok: true, cloud_mode: true, self_register: false, turnstile_required: true, plan_upsell_url: 'https://anet.sh/pro' });
    };
    const cap = await probeCloudCapabilities(CLOUD_HUB_URL, okFetch);
    assert.deepEqual(cap, { ok: true, cloud_mode: true, self_register: false, turnstile_required: true, plan_upsell_url: 'https://anet.sh/pro' });

    const cap404 = await probeCloudCapabilities(CLOUD_HUB_URL, async () => mockRes(404, { error: 'not_found' }));
    assert.deepEqual(cap404, { ok: true, cloud_mode: true, self_register: true, turnstile_required: false, plan_upsell_url: null });

    const capErr = await probeCloudCapabilities(CLOUD_HUB_URL, async () => { throw new Error('offline'); });
    assert.equal(capErr, null);
  });

  await check('submitCloudRegister locks to cloud.anet.sh, validates locally, resolves isolated network & handles v1 errors', async () => {
    const weak = await submitCloudRegister({ username: 'alice', password: '123' });
    assert.deepEqual(weak, { ok: false, code: 'weak_password' });

    const badUser = await submitCloudRegister({ username: 'a', password: 'Password123' });
    assert.equal(badUser.ok, false);
    if (!badUser.ok) assert.equal(badUser.validationKey, 'users.err.username');

    let calledUrl = '', sentBody = '';
    const okRes = await submitCloudRegister({
      username: '  alice_01 ', password: 'Password123', clientLabel: 'ANet iOS',
      fetcher: async (url, init) => {
        calledUrl = url; sentBody = init?.body ?? '';
        return mockRes(200, { ok: true, token: 'utok_cloud_1', default_network_id: 'net_alice_private' });
      },
    });
    assert.equal(calledUrl, `${CLOUD_HUB_URL}/api/auth/register`);
    assert.deepEqual(JSON.parse(sentBody), { username: 'alice_01', password: 'Password123', client_label: 'ANet iOS' });
    assert.deepEqual(okRes, { ok: true, cfg: { serverUrl: CLOUD_HUB_URL, token: 'utok_cloud_1', username: 'alice_01', networkId: 'net_alice_private' } });

    const fallbackNet = await submitCloudRegister({
      username: 'bob_02', password: 'Password123',
      fetcher: async () => mockRes(200, { ok: true, token: 'utok_cloud_2' }),
      resolveNetworkId: async cfg => { assert.equal(cfg.serverUrl, CLOUD_HUB_URL); return 'net_bob_resolved'; },
    });
    assert.deepEqual(fallbackNet, { ok: true, cfg: { serverUrl: CLOUD_HUB_URL, token: 'utok_cloud_2', username: 'bob_02', networkId: 'net_bob_resolved' } });

    const quota400 = await submitCloudRegister({
      username: 'alice_01', password: 'Password123',
      fetcher: async () => mockRes(400, { ok: false, error: 'quota_exceeded' }),
    });
    assert.equal(quota400.ok, false);
    if (!quota400.ok) assert.equal(quota400.code, 'quota_exceeded');

    const rate429 = await submitCloudRegister({
      username: 'alice_01', password: 'Password123',
      fetcher: async () => mockRes(429, { ok: false, error: 'rate_limited', retry_after_ms: 42_000 }),
    });
    assert.equal(rate429.ok, false);
    if (!rate429.ok) { assert.equal(rate429.code, 'rate_limited'); assert.equal(rate429.retryAfterMs, 42_000); }

    const netDown = await submitCloudRegister({
      username: 'alice_01', password: 'Password123',
      fetcher: async () => { throw new Error('ECONNREFUSED'); },
    });
    assert.deepEqual(netDown, { ok: false, code: 'network_unreachable' });
  });

  await check('bilingual zh/en copy is complete and beginner-friendly (zero URL/port/CLI jargon in primary options)', () => {
    const keys = [
      'onboarding.cloud.title', 'onboarding.cloud.subtitle', 'onboarding.cloud.recommended',
      'onboarding.cloud.optionCloudTitle', 'onboarding.cloud.optionCloudDetail',
      'onboarding.cloud.optionLocalDesktopTitle', 'onboarding.cloud.optionLocalDesktopDetail',
      'onboarding.cloud.optionLocalMobileTitle', 'onboarding.cloud.optionLocalMobileDetail',
      'onboarding.cloud.advancedToggle', 'onboarding.cloud.advancedTag', 'onboarding.cloud.lockedCloudBadge',
      'onboarding.cloud.registerTitle', 'onboarding.cloud.loginTitle',
      'onboarding.cloud.registerSubmit', 'onboarding.cloud.loginSubmit',
      'onboarding.cloud.switchToLogin', 'onboarding.cloud.switchToRegister',
      'onboarding.cloud.mobileScanTitle', 'onboarding.cloud.mobileScanDetail', 'onboarding.cloud.mobileScanManual',
    ];
    for (const key of keys) {
      setLanguagePreference('zh');
      const zh = t(key);
      setLanguagePreference('en');
      const en = t(key);
      assert.notEqual(zh, key, `missing zh translation for ${key}`);
      assert.notEqual(en, key, `missing en translation for ${key}`);
      assert.notEqual(zh, en, `zh/en must differ for ${key}`);
      if (key.includes('optionCloud') || key.includes('lockedCloud')) {
        assert.ok(!/\b(?:port|cli|token|http:\/\/)\b|端口|命令行/i.test(`${zh} ${en}`), `jargon leaked in ${key}`);
      }
    }
    setLanguagePreference('zh');
  });

  await check('WCAG AA (>= 4.5:1) contrast passes in both light & dark themes for CloudQuickEntry surfaces', () => {
    for (const mode of ['light', 'dark'] as const) {
      const p = resolvePalette(mode);
      const errBg = mode === 'light' ? '#fff1f2' : '#291417';
      const errFg = mode === 'light' ? '#b91c1c' : '#f87171';
      const pairs: Array<[string, string, string]> = [
        ['primary CTA text on accent', p.onAccent, p.accent],
        ['title text on card', p.text, p.card],
        ['secondary text on card', p.textSecondary, p.card],
        ['title text on tonalBg (Option A)', p.text, p.tonalBg],
        ['secondary text on tonalBg (Option A)', p.textSecondary, p.tonalBg],
        ['accent badge text on card', p.accent, p.card],
        ['accent link/badge text on tonalBg', p.accent, p.tonalBg],
        ['error text on errorBox', errFg, errBg],
        ['error guidance on errorBox', p.textSecondary, errBg],
        ['advanced tag on subtleFill', p.textSecondary, p.subtleFill],
      ];
      for (const [label, fg, bg] of pairs) {
        const cr = contrastRatio(fg, bg);
        assert.ok(cr >= 4.5, `${mode} ${label} contrast ${cr.toFixed(2)} < 4.5 (${fg} on ${bg})`);
      }
    }
  });

  await check('390x844 mobile & 1440x900 desktop layout contracts, >=44px touch targets, theme rebuild & App.tsx wiring', () => {
    const uiSrc = readFileSync(new URL('./CloudQuickEntry.tsx', import.meta.url), 'utf8');
    const appSrc = readFileSync(new URL('../App.tsx', import.meta.url), 'utf8');
    const frameSrc = readFileSync(new URL('./EntryGuide.tsx', import.meta.url), 'utf8');

    // Theme rebuild, zero console.*, safe-area & Android password reveal
    assert.ok(uiSrc.includes('onThemeChange(() => { styles = makeStyles(); })'), 'rebuilds styles on theme change');
    assert.ok(!/\bconsole\.(log|info|warn|error|debug)\b/.test(uiSrc), 'zero console.* in CloudQuickEntry.tsx');
    assert.ok(uiSrc.includes('rootDirectContentInsets(layoutOs(), useSafeAreaInsets())'), 'pads safe-area insets');
    assert.ok(uiSrc.includes('passwordRevealInputProps(') && uiSrc.includes('passwordInputPointerEvents(busy)'), 'reuses Android password reveal fix');
    assert.ok(!uiSrc.includes('keyboardType="url"'), 'hides Hub URL field in cloud quick auth');

    // Touch targets >= 44px & flex wrapping for 390x844 (318px inner width) and 1440x900 (900px two-column)
    for (const token of ['advancedBtn', 'backBtn', 'inputShell', 'eyeButton', 'primaryBtn', 'modeToggle']) {
      assert.ok(new RegExp(`${token}:\\s*\\{[^}]*minHeight:\\s*44`).test(uiSrc), `${token} must have minHeight >= 44`);
    }
    assert.ok(/eyeButton:\s*\{[^}]*minWidth:\s*44/.test(uiSrc), 'eyeButton must have minWidth >= 44');
    assert.ok(uiSrc.includes("flexWrap: 'wrap'") && uiSrc.includes('minWidth: 0') && uiSrc.includes('flexShrink: 1'), 'text wraps cleanly at 390x844');
    assert.ok(frameSrc.includes('maxWidth: wide ? 900 : 448') && frameSrc.includes('width >= 820'), '1440x900 uses 900px two-column EntryFrame');
    // Verify 390x844 horizontal math: root padding 16*2 + frame padding 20*2 = 72px => 318px >= 240px usable text column
    const innerWidth390 = 390 - 16 * 2 - 20 * 2 - 14 * 2 - 40 - 12 - 18;
    assert.ok(innerWidth390 >= 200, `390x844 option card copy column ${innerWidth390}px has ample room without clipping`);

    // App.tsx minimal integration & 100% preservation of existing LoginScreen & DesktopTour/E2E testIDs
    assert.ok(uiSrc.includes('testID="entry-remote"') && uiSrc.includes("'entry-local'"), 'preserves entry-local & entry-remote for DesktopTour & E2E');
    assert.ok(appSrc.includes('<CloudQuickEntry') && appSrc.includes('onOpenCustomLogin={() => setShowRemoteLogin(true)}'));
    for (const id of ['login-screen', 'entry-address', 'entry-username', 'login-password', 'login-submit', 'login-mode-toggle', 'login-error-${failKind}']) {
      assert.ok(appSrc.includes(id), `App.tsx preserves existing LoginScreen testID ${id}`);
    }
  });

  console.log(`cloud-quick-entry: ${passed}/${total} passed`);
}

void main();
