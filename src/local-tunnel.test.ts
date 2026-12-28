// #6945 (parent #6926 / #6925) — Unit, contrast, QR-safety & wiring tests for Desktop Local Tunnel Card (PR-3).
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { setLanguagePreference, t } from './i18n';
import './i18n-local-tunnel';
import { resolvePalette } from './theme';
import { qrToSvgData } from './qr-svg';
import {
  createLocalTunnelPairCode, describeTunnelStatusError, disableLocalTunnel, enableLocalTunnel,
  fetchLocalTunnelStatus, formatCountdown, isDesktopLoopbackEligible, isLoopbackHubUrl,
  isPairCodeExpired, localTunnelBadgeColors, remainingPairSeconds, rotateLocalTunnelSlug,
  shouldPollTunnelStatus, startTunnelStatusPolling,
  type LocalTunnelState, type LocalTunnelStatus, type TunnelFetchLike,
} from './local-tunnel-api';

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

const mockRes = (status: number, body: unknown) => ({
  ok: status >= 200 && status < 300,
  status,
  text: async () => (typeof body === 'string' ? body : JSON.stringify(body)),
});

async function main() {
  await check('loopback check accepts only 127.0.0.1 / localhost / [::1] on desktop and blocks remote or mobile', () => {
    for (const okUrl of ['http://127.0.0.1:9200', 'http://localhost:9200/', 'http://[::1]:9200', 'https://127.0.0.1:9443']) {
      assert.equal(isLoopbackHubUrl(okUrl), true, `should allow ${okUrl}`);
      assert.equal(isDesktopLoopbackEligible(okUrl, true), true);
      assert.equal(isDesktopLoopbackEligible(okUrl, false), false, 'mobile must never activate');
    }
    for (const badUrl of ['https://cloud.anet.sh', 'https://k9x2.h.anet.sh', 'http://192.168.1.20:9200', 'http://user:pass@127.0.0.1:9200', 'ftp://localhost:9200', '']) {
      assert.equal(isLoopbackHubUrl(badUrl), false, `should reject ${badUrl}`);
      assert.equal(isDesktopLoopbackEligible(badUrl, true), false);
    }
  });

  await check('gracefully hides (supported: false) on remote Hubs (zero network calls) and 404/405/501/403 responses', async () => {
    let remoteCalls = 0;
    const remoteRes = await fetchLocalTunnelStatus({ serverUrl: 'https://hub.example.com', token: 'utok_test' }, async () => { remoteCalls++; return mockRes(200, {}); });
    assert.deepEqual(remoteRes, { supported: false });
    assert.equal(remoteCalls, 0, 'must never hit remote Hub');

    for (const code of [404, 405, 501, 403]) {
      const r = await fetchLocalTunnelStatus({ serverUrl: 'http://127.0.0.1:9200', token: 'utok_test' }, async () => mockRes(code, { ok: false, error: 'not_supported' }));
      assert.deepEqual(r, { supported: false }, `HTTP ${code} -> supported:false`);
    }
  });

  await check('calls #4672 endpoints strictly with Bearer token (never query token) across status/enable/disable/rotate-slug', async () => {
    const calls: Array<{ url: string; method?: string; auth?: string }> = [];
    const cfg = { serverUrl: 'http://127.0.0.1:9200/', token: 'utok_secret_99' };
    const mkFetcher = (body: unknown): TunnelFetchLike => async (url, init) => {
      calls.push({ url, method: init?.method, auth: init?.headers?.Authorization });
      return mockRes(200, body);
    };

    const s0 = await fetchLocalTunnelStatus(cfg, mkFetcher({ ok: true, supported: true, state: 'off', tier: 'free', slug: null }));
    assert.deepEqual(s0, { supported: true, enabled: false, state: 'off', tier: 'free', slug: null, public_url: null, short_url: null, error_code: null, error_message: null, last_error: null });

    const s1 = await enableLocalTunnel(cfg, mkFetcher({ ok: true, supported: true, state: 'online', tier: 'free', slug: 'k9x2m7pq', public_url: 'https://k9x2m7pq.h.anet.sh', short_url: 'https://anet.sh/h/k9x2m7pq' }));
    assert.equal(s1.supported && s1.enabled && s1.state === 'online' && s1.slug === 'k9x2m7pq', true);

    const s2 = await rotateLocalTunnelSlug(cfg, mkFetcher({ ok: true, supported: true, state: 'online', tier: 'free', slug: 'm4p8q2rz', public_url: 'https://m4p8q2rz.h.anet.sh', short_url: 'https://anet.sh/h/m4p8q2rz' }));
    assert.equal(s2.supported && s2.slug === 'm4p8q2rz', true);

    const s3 = await disableLocalTunnel(cfg, mkFetcher({ ok: true, supported: true, state: 'off', tier: 'free', slug: 'm4p8q2rz' }));
    assert.equal(s3.supported && !s3.enabled && s3.state === 'off', true);

    assert.deepEqual(calls.map(c => `${c.method} ${c.url}`), [
      'GET http://127.0.0.1:9200/api/local/tunnel/status',
      'POST http://127.0.0.1:9200/api/local/tunnel/enable',
      'POST http://127.0.0.1:9200/api/local/tunnel/rotate-slug',
      'POST http://127.0.0.1:9200/api/local/tunnel/disable',
    ]);
    for (const c of calls) {
      assert.equal(c.auth, 'Bearer utok_secret_99');
      assert.ok(!c.url.includes('utok_') && !c.url.includes('token='), 'never pass token in URL query');
    }
  });

  await check('120s pair-code countdown, expiry transition, offline QR generation & utok_ rejection guard', async () => {
    const cfg = { serverUrl: 'http://localhost:9200', token: 'utok_secret_99' };
    const baseNow = 1_700_000_000_000;
    const issued = await createLocalTunnelPairCode(cfg, async () => mockRes(200, {
      ok: true, pair_code: 'PairCode_120s_OK', ttl_seconds: 120,
      expires_at: new Date(baseNow + 120_000).toISOString(),
      slug: 'k9x2m7pq', public_url: 'https://k9x2m7pq.h.anet.sh',
      short_url: 'https://anet.sh/h/k9x2m7pq', qr_uri: 'https://anet.sh/h/k9x2m7pq#pair=PairCode_120s_OK&v=1',
    }), baseNow);

    assert.equal(remainingPairSeconds(issued.expires_at_ms, baseNow), 120);
    assert.equal(formatCountdown(120), '2:00');
    assert.equal(isPairCodeExpired(issued.expires_at_ms, baseNow + 119_000), false);
    assert.equal(formatCountdown(remainingPairSeconds(issued.expires_at_ms, baseNow + 119_000)), '0:01');
    assert.equal(isPairCodeExpired(issued.expires_at_ms, baseNow + 120_000), true);
    assert.equal(formatCountdown(remainingPairSeconds(issued.expires_at_ms, baseNow + 150_000)), '0:00');

    // Offline QR generated strictly from qr_uri (zero utok_ leakage)
    assert.ok(!issued.qr_uri.includes('utok_'));
    const svg = qrToSvgData(issued.qr_uri, { quietZone: 4, fg: '#000000', bg: '#ffffff' });
    assert.ok(svg.path.length > 0 && svg.svg.includes('fill="#ffffff"') && svg.svg.includes('fill="#000000"'));

    // Defensive guard rejects any backend response smuggling utok_ into qr_uri
    await assert.rejects(
      () => createLocalTunnelPairCode(cfg, async () => mockRes(200, {
        ok: true, pair_code: 'PairCode_Bad', qr_uri: 'https://anet.sh/h/k9x2m7pq#pair=utok_leaked_123&v=1',
      }), baseNow),
      /forbidden_token_in_qr_uri/,
    );
  });

  await check('bilingual zh/en copy, WCAG AA (>= 4.5:1) contrast in light & dark themes, rotate-slug confirmation & wiring', () => {
    const states: LocalTunnelState[] = ['off', 'connecting', 'online', 'reconnecting', 'sleeping', 'error'];
    for (const st of states) {
      setLanguagePreference('zh'); const zh = t(`localTunnel.state.${st}`);
      setLanguagePreference('en'); const en = t(`localTunnel.state.${st}`);
      assert.notEqual(zh, `localTunnel.state.${st}`); assert.notEqual(en, `localTunnel.state.${st}`); assert.notEqual(zh, en);
    }
    setLanguagePreference('zh');
    assert.ok(t('localTunnel.rotateWarn').includes('立即失效') && t('localTunnel.rotateWarn').includes('重新扫码'));

    for (const mode of ['light', 'dark'] as const) {
      const p = resolvePalette(mode);
      for (const st of states) {
        const b = localTunnelBadgeColors(st, mode, { fg: p.textSecondary, bg: p.subtleFill });
        const cr = contrastRatio(b.fg, b.bg);
        assert.ok(cr >= 4.5, `${mode} badge(${st}) contrast ${cr.toFixed(2)} < 4.5`);
      }
      const dangerBg = mode === 'light' ? '#b91c1c' : '#dc2626';
      assert.ok(contrastRatio('#ffffff', dangerBg) >= 4.5, `${mode} dangerBtn contrast >= 4.5`);
      const errFg = mode === 'light' ? '#b91c1c' : '#f87171';
      const errBg = mode === 'light' ? '#fff1f2' : '#291417';
      assert.ok(contrastRatio(errFg, errBg) >= 4.5, `${mode} alertBox contrast >= 4.5`);
    }

    const cardSrc = readFileSync(new URL('./LocalTunnelCard.tsx', import.meta.url), 'utf8');
    const apiSrc = readFileSync(new URL('./local-tunnel-api.ts', import.meta.url), 'utf8');
    const settingsSrc = readFileSync(new URL('./SettingsScreen.tsx', import.meta.url), 'utf8');

    assert.ok(cardSrc.includes('onThemeChange(() => { styles = makeStyles(); })'), 'rebuilds styles on theme change');
    assert.ok(cardSrc.includes('a11yChecked(status.enabled'), 'maps switch checked state via a11yChecked');
    assert.ok(cardSrc.includes('qrToSvgData(pairCode.qr_uri'), 'renders offline QR strictly from pairCode.qr_uri');
    assert.ok(cardSrc.includes('testID="local-tunnel-rotate-confirm-box"') && cardSrc.includes('localTunnel.rotateWarn'), 'requires two-step confirmation for rotate-slug');
    assert.ok(cardSrc.includes('copyFeedback.ok ? \'localTunnel.copied\' : \'localTunnel.copyFailed\''), 'never fakes copy success on clipboard failure');
    assert.ok(!/\bconsole\.(log|info|warn|error|debug)\b/.test(cardSrc) && !/\bconsole\.(log|info|warn|error|debug)\b/.test(apiSrc), 'zero console.*');
    for (const token of ['switchHit', 'primaryBtn', 'secondaryBtn', 'ghostBtn', 'dangerBtn']) {
      assert.ok(new RegExp(`${token}:\\s*\\{[^}]*minHeight:\\s*44`).test(cardSrc), `${token} >= 44px`);
    }
    assert.ok(cardSrc.includes('startTunnelStatusPolling({') && cardSrc.includes('testID="local-tunnel-refresh"') && cardSrc.includes('describeTunnelStatusError(status, lang)'), 'wires bounded transitional polling, refresh button, and #4672 error_code/error_message display');
    assert.ok(settingsSrc.includes("import LocalTunnelCard from './LocalTunnelCard'") && settingsSrc.includes('<LocalTunnelCard cfg={cfg} />'), 'mounted in SettingsScreen.tsx');
  });

  await check('#95475 parses #4672 error_code & error_message (and legacy last_error) with bilingual fallback', async () => {
    const cfg = { serverUrl: 'http://127.0.0.1:9200', token: 'utok_secret_99' };
    const withMsg = await fetchLocalTunnelStatus(cfg, async () => mockRes(200, {
      ok: true, supported: true, enabled: true, state: 'error', tier: 'free',
      error_code: 'relay_unreachable', error_message: 'Relay handshake timed out after 10s',
    }));
    assert.equal(withMsg.supported && withMsg.error_code === 'relay_unreachable' && withMsg.error_message === 'Relay handshake timed out after 10s', true);
    assert.equal(describeTunnelStatusError(withMsg, 'zh'), 'Relay handshake timed out after 10s');

    const codeOnly = await fetchLocalTunnelStatus(cfg, async () => mockRes(200, {
      ok: true, supported: true, enabled: true, state: 'error', tier: 'free', error_code: 'relay_unreachable',
    }));
    assert.ok((describeTunnelStatusError(codeOnly, 'zh') ?? '').includes('中转服务'));
    assert.ok((describeTunnelStatusError(codeOnly, 'en') ?? '').toLowerCase().includes('relay'));

    const legacy = await fetchLocalTunnelStatus(cfg, async () => mockRes(200, {
      ok: true, supported: true, enabled: true, state: 'error', tier: 'free', last_error: 'Legacy tunnel error',
    }));
    assert.equal(describeTunnelStatusError(legacy, 'zh'), 'Legacy tunnel error');
  });

  await check('#95475 transitional polling advances connecting -> online/error, stops automatically, and aborts on unmount', async () => {
    const mk = (state: LocalTunnelState, extra: Partial<Extract<LocalTunnelStatus, { supported: true }>> = {}): LocalTunnelStatus => ({
      supported: true, enabled: state !== 'off', state, tier: 'free', slug: 'k9x2m7pq',
      public_url: 'https://k9x2m7pq.h.anet.sh', short_url: 'https://anet.sh/h/k9x2m7pq',
      error_code: null, error_message: null, last_error: null, ...extra,
    });
    assert.equal(shouldPollTunnelStatus(mk('connecting')), true);
    assert.equal(shouldPollTunnelStatus(mk('reconnecting')), true);
    assert.equal(shouldPollTunnelStatus(mk('online')), false);
    assert.equal(shouldPollTunnelStatus(mk('error')), false);
    assert.equal(shouldPollTunnelStatus(mk('off')), false);

    // Case 1: connecting -> online stops polling automatically
    const seen: LocalTunnelState[] = [];
    let pollCount = 0;
    const stop1 = startTunnelStatusPolling({
      intervalMs: 10,
      maxTicks: 10,
      poll: async () => { pollCount++; return pollCount < 2 ? mk('connecting') : mk('online'); },
      onStatus: next => { if (next.supported) seen.push(next.state); },
    });
    await new Promise(r => setTimeout(r, 65));
    stop1();
    assert.deepEqual(seen, ['connecting', 'online']);
    assert.equal(pollCount, 2, 'stops immediately after reaching online');

    // Case 2: connecting -> error with #4672 error_code/error_message stops polling
    const seenErr: LocalTunnelStatus[] = [];
    let errPolls = 0;
    const stop2 = startTunnelStatusPolling({
      intervalMs: 10,
      maxTicks: 10,
      poll: async () => { errPolls++; return mk('error', { error_code: 'relay_unreachable', error_message: 'dial failed' }); },
      onStatus: next => seenErr.push(next),
    });
    await new Promise(r => setTimeout(r, 50));
    stop2();
    assert.equal(errPolls, 1, 'stops immediately after reaching error');
    assert.equal(describeTunnelStatusError(seenErr[0], 'zh'), 'dial failed');

    // Case 3: unmount cleanup clears timer and aborts in-flight request
    let aborted = false, deliveredAfterUnmount = false;
    const stop3 = startTunnelStatusPolling({
      intervalMs: 10,
      maxTicks: 10,
      poll: signal => new Promise<LocalTunnelStatus>(resolve => {
        signal.addEventListener('abort', () => { aborted = true; }, { once: true });
        setTimeout(() => resolve(mk('online')), 80);
      }),
      onStatus: () => { deliveredAfterUnmount = true; },
    });
    await new Promise(r => setTimeout(r, 25));
    stop3();
    await new Promise(r => setTimeout(r, 90));
    assert.equal(aborted, true, 'unmount aborts in-flight status fetch');
    assert.equal(deliveredAfterUnmount, false, 'unmount drops stale response');
  });

  console.log(`local-tunnel: ${passed}/${total} passed`);
}

void main();
