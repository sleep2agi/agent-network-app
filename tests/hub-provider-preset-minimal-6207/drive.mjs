// #6207 PR 1 — Hub Global Provider minimal preset first-screen, progressive disclosure,
// cross-endpoint safety, serial Save-and-Test state machine, a11y/keyboard & 10-theme real DOM contrast drive.
//
// Synthetic page-local Hub/Tauri fixture over the actual Expo web export (not a live Hub or model call).
// Captures 18 sanitized HD PNGs + contrast-10themes.json + summary.json into OUT.
import assert from 'node:assert/strict';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { serveExport, initScript, findChromium, TEST_LOCALE } from '../test-layout-sweep/harness.mjs';

const { chromium } = await import(process.env.PLAYWRIGHT_MODULE || 'playwright');
const WEB = process.env.WEB_DIR;
if (!WEB) throw new Error('need WEB_DIR (expo web export)');
const OUT = process.env.OUT || process.env.SHOT_DIR || '/tmp/hub-provider-preset-minimal-6207-shots';
mkdirSync(OUT, { recursive: true });

const web = await serveExport(WEB);
const browser = await chromium.launch({
  headless: true,
  executablePath: process.env.CHROMIUM_PATH || findChromium(),
  args: ['--no-sandbox'],
});

let passed = 0;
const ck = (name, ok, extra = '') => {
  assert.ok(ok, `${name}${extra ? ` — ${extra}` : ''}`);
  passed += 1;
  console.log(`PASS ${name}${extra ? ` — ${extra}` : ''}`);
};
const tid = (id) => `[data-testid="${id}"]`;

const savedShots = [];
async function shot(page, file, desc, opts = {}) {
  const fullPath = join(OUT, file);
  await page.screenshot({ path: fullPath, ...opts });
  savedShots.push({ file, desc });
  console.log(`SHOT ${file} — ${desc}`);
}

const ALL_THEMES = ['neutral', 'warm-glow', 'mist', 'sage', 'dusk'];
const ALL_MODES = ['light', 'dark'];
const COMMON_PRESETS = ['openai', 'anthropic', 'deepseek', 'openrouter', 'dashscope', 'kimi', 'minimax', 'zhipu'];

function makeFixture({
  themeStyle = 'neutral',
  themeMode = 'light',
  lang = 'zh',
  largeFont = false,
  initialProviders = [],
  secretReferenceSupported = true,
  secretKeys = ['DEEPSEEK_KEY', 'DEEPSEEKKEY', 'SHARED_API_KEY'],
  networkId = 'net-sweep',
}) {
  return ({
    themeStyle,
    themeMode,
    lang,
    largeFont,
    initialProviders,
    secretReferenceSupported,
    secretKeys,
    networkId,
  });
}

const installFixture = (cfg) => {
  try {
    localStorage.setItem('anet.language.v1', cfg.lang);
    localStorage.setItem('theme_mode_v1', cfg.themeMode);
    localStorage.setItem('theme_style_v1', cfg.themeStyle);
    if (cfg.largeFont) {
      localStorage.setItem('ui_scale_v1', JSON.stringify({ fontSize: 'large', density: 'comfortable' }));
    } else {
      localStorage.removeItem('ui_scale_v1');
    }
  } catch {}

  const envelope = (value) => ({
    jsonrpc: '2.0',
    id: 1,
    result: { content: [{ type: 'text', text: JSON.stringify(value) }] },
  });

  window.__f6207 = {
    networkId: cfg.networkId,
    providers: JSON.parse(JSON.stringify(cfg.initialProviders)),
    secretReferenceSupported: cfg.secretReferenceSupported,
    secretKeys: [...cfg.secretKeys],
    writes: [],
    tests: [],
    testMode: 'verified', // 'verified' | 'auth_fail' | 'timeout' | 'network_error' | 'unsupported' | 'forbidden'
    saveMode: 'ok',       // 'ok' | 'unconfirmed'
    saveDelayMs: 0,
    testDelayMs: 0,
    discoveredModelsOverride: null,
  };

  window.__routeOverride = (url, text, method) => {
    const f = window.__f6207;
    if (url.pathname.startsWith('/api/providers/') && url.pathname.endsWith('/test') && method === 'POST') {
      const providerId = decodeURIComponent(url.pathname.slice('/api/providers/'.length, -'/test'.length));
      const protocol = JSON.parse(text || '{}').protocol ?? null;
      f.tests.push({ providerId, protocol, mode: f.testMode, networkId: url.searchParams.get('network_id') || f.networkId });
      const target = f.providers.find(p => p.id === providerId);
      if (f.testMode === 'unsupported') return { __status: 404, error: 'not_found' };
      if (f.testMode === 'forbidden') return { __status: 403, error: 'forbidden' };
      if (f.testMode === 'network_error') return { __status: 502, error: 'bad_gateway' };
      if (!target) return { __status: 404, error: 'hub_provider_not_found' };
      if (f.testMode === 'revision_mismatch') {
        const remoteNewer = {
          ...target,
          revision: target.revision + 1,
          verification: 'verified',
          verified_at: Date.now(),
          verification_message: 'Verified on newer remote revision',
          verification_latency_ms: 95,
        };
        f.providers = f.providers.map(p => (p.id === providerId ? remoteNewer : p));
        return {
          ok: true,
          network_id: f.networkId,
          provider_id: providerId,
          verification: 'verified',
          verified_at: remoteNewer.verified_at,
          verification_message: remoteNewer.verification_message,
          verification_latency_ms: 95,
          probe: { protocol: protocol ?? target.protocol, reachable: true, endpoint: '/models', http_status: 200, reason: 'ok' },
          provider: remoteNewer,
          discovered_models: ['stale-rev-model'],
        };
      }
      if (f.testMode === 'failed_but_reachable') {
        const updated = {
          ...target,
          verification: 'failed',
          verified_at: Date.now(),
          verification_message: 'Hub rejected verification despite reachable probe',
          verification_latency_ms: 110,
        };
        f.providers = f.providers.map(p => (p.id === providerId ? updated : p));
        return {
          ok: false,
          network_id: f.networkId,
          provider_id: providerId,
          verification: 'failed',
          verified_at: updated.verified_at,
          verification_message: updated.verification_message,
          verification_latency_ms: 110,
          probe: { protocol: protocol ?? target.protocol, reachable: true, endpoint: '/models', http_status: 200, reason: 'ok' },
          provider: updated,
        };
      }
      if (f.testMode === 'auth_fail') {
        const updated = { ...target, verification: 'failed', verified_at: Date.now(), verification_message: 'HTTP 401 unauthorized', verification_latency_ms: 145 };
        f.providers = f.providers.map(p => (p.id === providerId ? updated : p));
        return {
          ok: false,
          network_id: f.networkId,
          provider_id: providerId,
          verification: 'failed',
          verified_at: updated.verified_at,
          verification_message: updated.verification_message,
          verification_latency_ms: 145,
          probe: { protocol: protocol ?? target.protocol, reachable: false, endpoint: '/models', http_status: 401, reason: 'auth_fail' },
          provider: updated,
        };
      }
      if (f.testMode === 'timeout') {
        const updated = { ...target, verification: 'failed', verified_at: Date.now(), verification_message: 'Upstream timeout', verification_latency_ms: 8000 };
        f.providers = f.providers.map(p => (p.id === providerId ? updated : p));
        return {
          ok: false,
          network_id: f.networkId,
          provider_id: providerId,
          verification: 'failed',
          verified_at: updated.verified_at,
          verification_message: updated.verification_message,
          verification_latency_ms: 8000,
          probe: { protocol: protocol ?? target.protocol, reachable: false, endpoint: '/models', http_status: null, reason: 'timeout' },
          provider: updated,
        };
      }
      const updated = {
        ...target,
        verification: 'verified',
        verified_at: Date.now(),
        verification_message: 'Connected via /models',
        verification_latency_ms: 182,
      };
      f.providers = f.providers.map(p => (p.id === providerId ? updated : p));
      return {
        ok: true,
        network_id: f.networkId,
        provider_id: providerId,
        verification: 'verified',
        verified_at: updated.verified_at,
        verification_message: updated.verification_message,
        verification_latency_ms: 182,
        probe: { reachable: true, endpoint: '/models', http_status: 200, reason: 'ok',
          protocol: f.testMode === 'wrong-protocol' ? target.protocol : protocol ?? target.protocol },
        provider: updated,
        discovered_models: Array.isArray(f.discoveredModelsOverride) ? f.discoveredModelsOverride : target.models,
      };
    }

    if (url.pathname.startsWith('/api/providers/') && url.pathname.endsWith('/bindings')) {
      return { __status: 404, error: 'unsupported' };
    }

    if (url.pathname !== '/mcp') return;
    const { name, arguments: a } = JSON.parse(text || '{}').params || {};
    if (name === 'list_network_secrets') {
      return envelope({ ok: true, keys: f.secretKeys });
    }
    if (name === 'daemon_provider_snapshot' && a?.action?.startsWith('hub_')) {
      if (a.action === 'hub_read') {
        return envelope({
          ok: true,
          network_id: a.network_id,
          source: 'hub',
          secret_reference_supported: f.secretReferenceSupported,
          providers: f.providers,
        });
      }
      if (a.action === 'hub_put') {
        f.writes.push({
          network_id: a.network_id,
          revision: a.revision,
          id: a.provider.id,
          label: a.provider.label,
          baseUrl: a.provider.baseUrl,
          endpoints: a.provider.endpoints,
          protocol: a.provider.protocol,
          models: [...a.provider.models],
          enabled: a.provider.enabled,
          hadKey: Object.hasOwn(a.provider, 'key'),
          secretKeyRef: a.provider.secretKeyRef ?? null,
        });
        if (f.saveMode === 'reject-endpoints' && a.provider.endpoints) {
          return envelope({ ok: false, error: 'invalid_hub_provider' });
        }
        if (f.saveMode === 'omit-endpoints') delete a.provider.endpoints;
        if (f.saveMode === 'unconfirmed') {
          return { __status: 409, error: 'revision_conflict' };
        }
        if (f.saveMode === 'conflict_409') {
          const existing = f.providers.find(p => p.id === a.provider.id);
          if (existing) {
            const concurrent = {
              ...existing,
              label: `${existing.label} (远端并发更新)`,
              models: ['remote-concurrent-model'],
              revision: existing.revision + 1,
              verification: 'not_checked',
              verified_at: null,
              verification_message: null,
              verification_latency_ms: null,
              updated_at: Date.now(),
            };
            f.providers = [...f.providers.filter(p => p.id !== concurrent.id), concurrent];
          }
          return { __status: 409, error: 'revision_conflict' };
        }
        const { key: _k, secretKeyRef, ...pub } = a.provider;
        const saved = {
          ...pub,
          revision: a.revision + 1,
          updated_at: Date.now(),
          source: 'hub',
          credential_present: true,
          verification: 'not_checked',
          compatible_runtimes: a.provider.protocol === 'openai-responses' || a.provider.endpoints?.['openai-responses'] ? ['codex-tui'] : [],
          ...(secretKeyRef ? { secret_key_ref: secretKeyRef } : {}),
        };
        f.providers = [...f.providers.filter(p => p.id !== saved.id), saved];
        if (f.saveMode === 'committed_but_dropped') {
          return { __status: 502, error: 'gateway_timeout' };
        }
        return envelope({ ok: true, network_id: a.network_id, provider: saved });
      }
    }
  };
};

async function openProviderPage(viewport, fixtureCfg, { dpr = 2 } = {}) {
  const ctx = await browser.newContext({
    locale: fixtureCfg.lang === 'en' ? 'en-US' : TEST_LOCALE,
    viewport,
    deviceScaleFactor: dpr,
    colorScheme: fixtureCfg.themeMode,
  });
  const page = await ctx.newPage();
  const pageErrors = [];
  page.on('pageerror', e => pageErrors.push(String(e)));

  const baseInit = initScript.toString().replace('http://mock-hub.invalid', 'https://hub.example.test');
  await page.addInitScript({ content: `(${baseInit})({theme:${JSON.stringify(fixtureCfg.themeMode)}});` });
  await page.addInitScript(installFixture, fixtureCfg);

  await page.goto(`${web.url}?safeAreaSim=0,0,0,0`);
  await page.waitForFunction(() => !!window.__anetLayoutSweep);
  await page.getByText('示例-A', { exact: true }).first().waitFor({ timeout: 10_000 });
  await page.evaluate(() => window.__anetLayoutSweep.setScreen({ name: 'hubProviders' }));
  await page.getByTestId('hub-providers-real').waitFor({ timeout: 10_000 });
  await page.getByTestId('hub-provider-presets').waitFor({ timeout: 10_000 });
  await page.waitForTimeout(160);
  return { ctx, page, pageErrors };
}

// ── WCAG color math helper (runs inside browser DOM) ──
const DOM_CONTRAST_FN = () => {
  const parseRgba = (raw) => {
    if (!raw || raw === 'transparent') return [0, 0, 0, 0];
    const m = raw.match(/rgba?\(\s*([\d.]+)\s*,\s*([\d.]+)\s*,\s*([\d.]+)(?:\s*,\s*([\d.]+))?\s*\)/i);
    if (!m) return null;
    return [Number(m[1]), Number(m[2]), Number(m[3]), m[4] === undefined ? 1 : Number(m[4])];
  };
  const composite = (fg, bg) => {
    const a = fg[3];
    return [
      fg[0] * a + bg[0] * (1 - a),
      fg[1] * a + bg[1] * (1 - a),
      fg[2] * a + bg[2] * (1 - a),
      1,
    ];
  };
  const effectiveBg = (el) => {
    const layers = [];
    let cur = el;
    while (cur && cur !== document.documentElement) {
      const c = parseRgba(getComputedStyle(cur).backgroundColor);
      if (c && c[3] > 0) layers.push(c);
      cur = cur.parentElement;
    }
    let acc = [255, 255, 255, 1];
    for (let i = layers.length - 1; i >= 0; i -= 1) acc = composite(layers[i], acc);
    return acc;
  };
  const effectiveOpacity = (el) => {
    let op = 1;
    let cur = el;
    while (cur && cur !== document.documentElement) {
      op *= Number(getComputedStyle(cur).opacity || 1);
      cur = cur.parentElement;
    }
    return op;
  };
  const lum = ([r, g, b]) => {
    const ch = (v) => { const s = v / 255; return s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4; };
    return 0.2126 * ch(r) + 0.7152 * ch(g) + 0.0722 * ch(b);
  };
  const contrast = (fg, bg) => {
    const [hi, lo] = [lum(fg), lum(bg)].sort((a, b) => b - a);
    return Number(((hi + 0.05) / (lo + 0.05)).toFixed(2));
  };
  const measureTextEl = (el) => {
    const cs = getComputedStyle(el);
    const fg = parseRgba(cs.color);
    const bg = effectiveBg(el);
    const op = effectiveOpacity(el);
    const blendedFg = fg ? composite([fg[0], fg[1], fg[2], fg[3] * op], bg) : null;
    return {
      fg: cs.color,
      bg: `rgb(${Math.round(bg[0])},${Math.round(bg[1])},${Math.round(bg[2])})`,
      opacity: Number(op.toFixed(2)),
      ratio: blendedFg ? contrast(blendedFg, bg) : 0,
    };
  };
  // Find REAL Ionicons glyph node inside a container (never falling back to outer Pressable).
  const findRealIcon = (root) => {
    if (!root) return null;
    for (const el of root.querySelectorAll('*')) {
      const cs = getComputedStyle(el);
      if (/ionicons/i.test(cs.fontFamily || '')) return el;
      if (el.tagName.toLowerCase() === 'svg') return el;
    }
    return null;
  };
  const measureIcon = (root) => {
    const iconEl = findRealIcon(root);
    if (!iconEl) return { found: false, ratio: 0 };
    const cs = getComputedStyle(iconEl);
    const fg = parseRgba(cs.color);
    const bg = effectiveBg(iconEl);
    const op = effectiveOpacity(iconEl);
    const blended = fg ? composite([fg[0], fg[1], fg[2], fg[3] * op], bg) : null;
    return {
      found: true,
      tag: iconEl.tagName.toLowerCase(),
      fontFamily: cs.fontFamily,
      fg: cs.color,
      bg: `rgb(${Math.round(bg[0])},${Math.round(bg[1])},${Math.round(bg[2])})`,
      opacity: Number(op.toFixed(2)),
      ratio: blended ? contrast(blended, bg) : 0,
    };
  };
  const measureFocusRing = (el) => {
    if (!el) return { found: false, widthPx: 0, ratio: 0 };
    const cs = getComputedStyle(el);
    const widthPx = parseFloat(cs.outlineWidth || '0') || 0;
    const fg = parseRgba(cs.outlineColor);
    const bg = effectiveBg(el.parentElement || el);
    return {
      found: widthPx >= 2 && cs.outlineStyle !== 'none',
      widthPx,
      outlineStyle: cs.outlineStyle,
      outlineColor: cs.outlineColor,
      bg: `rgb(${Math.round(bg[0])},${Math.round(bg[1])},${Math.round(bg[2])})`,
      ratio: fg ? contrast(composite(fg, bg), bg) : 0,
    };
  };

  const primaryBtn = document.querySelector('[data-testid="hub-provider-save-and-test"]');
  const buttonLabel = btn => btn && [...btn.querySelectorAll('div,span')].find(e =>
    e.children.length === 0 && e.textContent?.trim() === btn.getAttribute('aria-label'));
  const primaryText = buttonLabel(primaryBtn);
  const secondaryBtn = document.querySelector('[data-testid="hub-provider-save"]');
  const secondaryText = buttonLabel(secondaryBtn);
  const dsChip = document.querySelector('[data-testid="hub-provider-preset-deepseek"]');
  const dsChipText = dsChip ? [...dsChip.querySelectorAll('div,span')].find(e => e.textContent?.trim() === 'DeepSeek') : null;
  const advToggle = document.querySelector('[data-testid="hub-provider-advanced-toggle"]');
  const advSub = document.querySelector('[data-testid="hub-provider-advanced-subtitle"]');
  const summaryEl = document.querySelector('[data-testid="hub-provider-summary"]');
  const keyInput = document.querySelector('[data-testid="hub-provider-field-key"]');
  const keyErr = document.querySelector('[data-testid="hub-provider-field-error-key"]');
  const keyErrText = keyErr ? [...keyErr.querySelectorAll('div,span')].find(e => e.textContent?.trim() && e.children.length === 0 && !/ionicons/i.test(getComputedStyle(e).fontFamily || '')) : null;
  const dupBanner = document.querySelector('[data-testid="hub-provider-duplicate-banner"]');
  const statusEl = document.querySelector('[data-testid="hub-provider-save-test-status"]');
  const statusText = statusEl ? [...statusEl.querySelectorAll('div,span')].find(e => e.textContent?.trim() && e.children.length === 0 && !/ionicons/i.test(getComputedStyle(e).fontFamily || '')) : null;

  return {
    primaryText: primaryText ? measureTextEl(primaryText) : null,
    secondaryText: secondaryText ? measureTextEl(secondaryText) : null,
    chipSelectedText: dsChipText ? measureTextEl(dsChipText) : null,
    chipCheckIcon: measureIcon(dsChip),
    advSubtitleText: advSub ? measureTextEl(advSub) : null,
    advChevronIcon: measureIcon(advToggle),
    summaryText: summaryEl ? measureTextEl(summaryEl) : null,
    keyInputText: keyInput ? measureTextEl(keyInput) : null,
    keyErrorText: keyErrText ? measureTextEl(keyErrText) : null,
    keyErrorIcon: keyErr ? measureIcon(keyErr) : null,
    statusText: statusText ? measureTextEl(statusText) : null,
    statusIcon: statusEl ? measureIcon(statusEl) : null,
    dupIcon: dupBanner ? measureIcon(dupBanner) : null,
    activeFocusRing: document.activeElement ? measureFocusRing(document.activeElement) : null,
  };
};

const interactionSummary = {
  shots: [],
  presetsVerified: [],
  requestCounts: {},
  tenThemeContrast: [],
};

// #6266: use a single credential across named endpoints. Protocol tests do not write configuration.
async function checkProviderProtocols() {
  const { ctx, page, pageErrors } = await openProviderPage({ width: 1280, height: 900 }, makeFixture({}));
  const get = id => page.getByTestId('hub-provider-' + id);
  try {
    const summaryNames = async () => get('protocol-summary').innerText();
    const names = ['OpenAI Responses', 'OpenAI Chat Completions', 'Anthropic Messages'];
    await get('preset-openai').click();
    const openai = await summaryNames();
    ck('OpenAI names both APIs without claiming Messages',
      names.slice(0, 2).every(name => openai.includes(name)) && !openai.includes('Messages'));
    await get('preset-deepseek').click();
    const configured = await summaryNames();
    ck('DeepSeek lists three distinct APIs on the collapsed form',
      names.every(name => configured.includes(name)) && configured.includes('3 种协议') && !configured.includes('双协议'));
    await get('advanced-toggle').click();
    await get('protocol-anthropic-messages').click();
    assert.equal(await get('field-baseUrl').inputValue(), 'https://api.deepseek.com/anthropic');
    assert.equal(await get('field-secondary-endpoint').inputValue(), 'https://api.deepseek.com/v1');
    await get('protocol-openai-responses').click();
    assert.equal(await get('field-baseUrl').inputValue(), 'https://api.deepseek.com');
    assert.equal(await get('field-other-endpoint').inputValue(), 'https://api.deepseek.com/v1');
    await get('advanced-toggle').click();
    await get('field-key').fill('TEST-ONLY-protocols');
    await get('save-and-test').click();
    await get('tested-protocol').waitFor();
    const urls = await page.evaluate(() => window.__f6207.providers[0].endpoints);
    assert.deepEqual(urls, {
      'openai-responses': 'https://api.deepseek.com',
      'openai-chat-completions': 'https://api.deepseek.com/v1',
      'anthropic-messages': 'https://api.deepseek.com/anthropic',
    });
    ck('Three protocol URLs survive primary changes and one save', (await get('tested-protocol').innerText()).includes('Responses'));
    const card = get('test-result-deepseek');
    const tests = [
      ['probe-deepseek-anthropic-messages', 'Anthropic Messages'],
      ['probe-deepseek-openai-chat-completions', 'OpenAI Chat Completions'],
      ['test-deepseek', 'OpenAI Responses'],
    ];
    const summary = get('verification-deepseek');
    await summary.getByText('已验证 1/3').waitFor({ timeout: 4500 });
    for (const [button, name] of tests) {
      assert((await get(button).innerText()).includes(name));
      await get(button).click();
      await card.getByText(new RegExp('^Hub · ' + name + ' ·')).waitFor({ timeout: 4500 });
    }
    ck('A confirmed protocol still shows its own result when a different protocol is tested',
      (await summary.innerText()).includes('3/3')
      && (await Promise.all(tests.map(([id]) => get(id).getAttribute('aria-label')))).every(label => label?.endsWith('已验证')));
    const traffic = await page.evaluate(() => ({
      writes: window.__f6207.writes.length,
      probes: window.__f6207.tests.map(t => t.protocol),
    }));
    assert.deepEqual(traffic, { writes: 1, probes: ['openai-responses', 'anthropic-messages', 'openai-chat-completions', 'openai-responses'] });
    ck('A protocol test sends one probe with no configuration writes', !await page.evaluate(() => document.body.innerText.includes('TEST-ONLY-protocols')));
    await page.evaluate(() => { window.__f6207.testMode = 'wrong-protocol'; });
    await get('probe-deepseek-anthropic-messages').click();
    await card.getByText(/未确认测试的协议/).waitFor({ timeout: 4500 });
    ck('Wrong probe protocol clears only the unconfirmed result',
      (await summary.innerText()).includes('2/3') && pageErrors.length === 0
      && (await get('probe-deepseek-anthropic-messages').getAttribute('aria-label')).endsWith('未验证'));
    await page.evaluate(() => { window.__f6207.testMode = 'auth_fail'; });
    await get('probe-deepseek-openai-chat-completions').click();
    await summary.getByText('已验证 1/3').waitFor({ timeout: 4500 });
    ck('One failure cannot wipe the Responses result or leave Chat green',
      (await get('test-deepseek').getAttribute('aria-label')).endsWith('已验证')
      && (await get('probe-deepseek-openai-chat-completions').getAttribute('aria-label')).endsWith('验证失败'));
    await get('choose-deepseek').click();
    await get('target-d_sweep_1').click();
    await get('review-distribution').click();
    const daemonReview = await get('distribution-review').innerText();
    ck('Daemon review only lists the actual Codex TUI endpoint',
      daemonReview.includes('Codex TUI · openai-responses')
      && !/anthropic-messages|openai-chat-completions/.test(daemonReview));
    await get('cancel-distribution').click();
    await get('edit-deepseek').click();
    await get('advanced-toggle').click();
    assert.equal(await get('field-secondary-endpoint').inputValue(), urls['anthropic-messages']);
    assert.equal(await get('field-other-endpoint').inputValue(), urls['openai-chat-completions']);
    ck('Reopening preserves endpoints and never repopulates the key', (await get('field-key').inputValue()) === '');
  } finally {
    await ctx.close();
  }
  // Users on small displays must be able to change their choice without scrolling past the form.
  {
    const { ctx, page } = await openProviderPage({ width: 320, height: 750 }, makeFixture({}));
    const narrow = id => page.getByTestId('hub-provider-' + id);
    try {
      await narrow('preset-deepseek').click();
      const change = narrow('change-preset');
      await change.waitFor({ timeout: 4500 });
      await narrow('field-key').fill('TEST-ONLY-small');
      const visible = await narrow('save-and-test').evaluate(el => {
        const rect = el.getBoundingClientRect();
        const hit = document.elementFromPoint(rect.left + rect.width / 2, rect.bottom - 2);
        return rect.left >= 0 && rect.right <= innerWidth && rect.bottom <= innerHeight && el.contains(hit)
          && document.documentElement.scrollWidth <= innerWidth;
      });
      ck('320px: entire save action fits above the navigation', visible);
      await change.click();
      await narrow('preset-openai').click();
      await change.waitFor({ timeout: 4500 });
      ck('Changing vendor on a narrow screen clears the old credential', await narrow('field-key').inputValue() === '');
    } finally {
      await ctx.close();
    }
  }
  for (const mode of ['reject-endpoints', 'omit-endpoints']) {
    const { ctx, page } = await openProviderPage({ width: 390, height: 844 }, makeFixture({}));
    try {
      await page.evaluate(value => { window.__f6207.saveMode = value; }, mode);
      await page.getByTestId('hub-provider-preset-deepseek').click();
      await page.getByTestId('hub-provider-field-key').fill('TEST-ONLY-old');
      await page.getByTestId('hub-provider-save-and-test').click();
      const status = page.getByTestId('hub-provider-save-test-status');
      await status.getByText(/只保存了主协议/).waitFor({ timeout: 4500 });
      const traffic = await page.evaluate(() => [window.__f6207.writes.length, window.__f6207.tests.length]);
      assert.deepEqual(traffic, [mode === 'omit-endpoints' ? 1 : 2, 0]);
      ck('Single-protocol receipt is explicit for ' + mode, !/验证通过/.test(await status.innerText()));
    } finally {
      await ctx.close();
    }
  }
}

// Cover the real scroll container, including the mobile navigation inset.
// Check the receipt without locator.click() or scrolling it into view.
async function checkSaveFeedback() {
  for (const kind of ['save', 'failed', 'inset', 'reflow', 'layout', 'wheel', 'moved', 'visible']) {
    const phone = kind === 'visible';
    const { ctx, page, pageErrors } = await openProviderPage(
      phone ? { width: 390, height: 844 } : { width: 1280, height: 860 },
      makeFixture({ themeStyle: 'warm-glow' }), { dpr: 1 });
    const get = id => page.getByTestId('hub-provider-' + id);
    const panel = page.getByTestId('hub-providers-real');
    const scrollY = () => panel.evaluate(el => el.scrollTop);
    try {
      await get('preset-custom').click();
      await page.waitForFunction(() => document.activeElement?.getAttribute('data-testid') === 'hub-provider-field-baseUrl');
      await get('field-baseUrl').fill('https://api.test/v1');
      await get('protocol-openai-responses').click();
      await get('field-models').fill('model-a, model-b');
      await get('field-id').fill('my-gateway');
      await get('field-label').fill('团队网关');
      await get('field-key').fill('TEST-ONLY-feedback');
      const button = get(kind === 'failed' ? 'save-and-test' : 'save');
      // A container inset separates the form's actual origin from the row's
      // onLayout origin. The receipt must still fit without test-side scrolling.
      if (kind === 'inset') await get('form-card').evaluate(card => {
        card.parentElement.style.paddingTop = '32px';
      });
      // A one-line hint can disappear above the form while the Hub responds.
      // Force a layout change after submit without a wheel or drag gesture.
      if (kind === 'reflow') await get('form-card').evaluate(card => {
        const hint = document.createElement('div');
        hint.id = 'temporary-header-hint';
        hint.style.height = '17px';
        card.parentElement.previousElementSibling.appendChild(hint);
      });
      await button.evaluate(el => el.scrollIntoView({ block: 'center', behavior: 'instant' }));
      await page.evaluate(k => {
        if (k === 'failed') window.__f6207.testMode = 'auth_fail';
        if (['moved', 'reflow', 'layout', 'wheel'].includes(k)) window.__stubDelayMs = 600;
      }, kind);
      await page.evaluate(() => new Promise(r => requestAnimationFrame(() => requestAnimationFrame(() => r()))));
      const box = await button.boundingBox();
      const startY = await scrollY();
      await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
      if (kind === 'moved') await panel.evaluate(el => { el.scrollTop = 0; });
      const receipt = get('save-test-status');
      // Same displacement, two different causes. A rendering adjustment must
      // still reveal the receipt. A deliberate wheel gesture must win.
      let beforeMove;
      if (kind === 'layout' || kind === 'wheel') {
        await receipt.waitFor({ timeout: 4000 });
        beforeMove = await scrollY();
        if (kind === 'layout') await panel.evaluate(el => { el.scrollTop -= 25; });
        else await page.mouse.wheel(0, -25);
        await page.waitForFunction(y => document.querySelector('[data-testid="hub-providers-real"]').scrollTop < y,
          beforeMove, { timeout: 2000 });
      }
      if (kind === 'reflow') {
        await receipt.waitFor({ timeout: 4000 });
        await page.locator('#temporary-header-hint').evaluate(hint => hint.remove());
      }
      await receipt.getByText(kind === 'failed' ? /已保存，测试未通过/ : /Hub 已确认保存/).waitFor({ timeout: 6000 });
      await page.evaluate(() => new Promise(r => requestAnimationFrame(() => requestAnimationFrame(() => r()))));
      if (kind !== 'moved' && kind !== 'wheel') {
        try {
          await page.waitForFunction(() => {
            const view = document.querySelector('[data-testid="hub-providers-real"]').getBoundingClientRect();
            const status = document.querySelector('[data-testid="hub-provider-save-test-status"]').getBoundingClientRect();
            return status.top >= view.top && status.bottom <= view.bottom + 1;
          }, undefined, { timeout: 4000 });
        } catch (cause) {
          const geometry = { kind, startY, y: await scrollY(), view: await panel.boundingBox(), result: await receipt.boundingBox() };
          throw new Error('Save receipt out of view ' + JSON.stringify(geometry), { cause });
        }
      }
      const y = await scrollY();
      const bounds = await panel.boundingBox();
      const result = await receipt.boundingBox();
      ck(kind + ': saved receipt is announced only once', await get('status').count() === 0);
      if (kind === 'moved') {
        ck('Delayed save preserves the reader’s scroll', y === 0 && startY > 0);
      } else if (kind === 'wheel') {
        ck('Delayed save respects a small wheel movement', Math.abs(y - (beforeMove - 25)) <= 1);
      } else {
        ck(kind + ': save feedback fits inside the visible panel', result.y >= bounds.y && result.y + result.height <= bounds.y + bounds.height + 1);
        if (kind === 'visible') ck('No extra scroll for a visible result', y === startY);
      }
      assert.deepEqual(await page.evaluate(() => [window.__f6207.writes.length, window.__f6207.tests.length]), [1, kind === 'failed' ? 1 : 0]);
      assert.deepEqual(pageErrors, []);
    } finally {
      await ctx.close();
    }
  }
}

try {
  await checkSaveFeedback();
  await checkProviderProtocols();
  // ═══════════════════════════════════════════════════════════════════════════
  // 1. PNG 01–08: 390×844 & 1280×900 × (neutral, warm-glow) × (light, dark)
  //    DeepSeek create collapsed first-screen geometry & layout assertions
  // ═══════════════════════════════════════════════════════════════════════════
  const matrix = [
    ['01-phone-390-neutral-light-deepseek.png', { width: 390, height: 844 }, 'neutral', 'light'],
    ['02-phone-390-neutral-dark-deepseek.png', { width: 390, height: 844 }, 'neutral', 'dark'],
    ['03-phone-390-warm-glow-light-deepseek.png', { width: 390, height: 844 }, 'warm-glow', 'light'],
    ['04-phone-390-warm-glow-dark-deepseek.png', { width: 390, height: 844 }, 'warm-glow', 'dark'],
    ['05-desktop-1280-neutral-light-deepseek.png', { width: 1280, height: 900 }, 'neutral', 'light'],
    ['06-desktop-1280-neutral-dark-deepseek.png', { width: 1280, height: 900 }, 'neutral', 'dark'],
    ['07-desktop-1280-warm-glow-light-deepseek.png', { width: 1280, height: 900 }, 'warm-glow', 'light'],
    ['08-desktop-1280-warm-glow-dark-deepseek.png', { width: 1280, height: 900 }, 'warm-glow', 'dark'],
  ];

  for (const [file, vp, style, mode] of matrix) {
    const { ctx, page, pageErrors } = await openProviderPage(vp, makeFixture({ themeStyle: style, themeMode: mode }));
    try {
      await page.getByTestId('hub-provider-preset-deepseek').click();
      await page.waitForTimeout(140);

      // Collapsed by default, Key focused, first-screen visibility
      const advExpanded = await page.getByTestId('hub-provider-advanced-toggle').getAttribute('aria-expanded');
      ck(`${file}: DeepSeek collapses Advanced Settings`, advExpanded === 'false', `aria-expanded=${advExpanded}`);
      ck(`${file}: Hidden advanced panel unmounted when collapsed`, (await page.getByTestId('hub-provider-advanced-panel').count()) === 0);

      const activeTid = await page.evaluate(() => document.activeElement?.getAttribute('data-testid') || '');
      ck(`${file}: Selecting DeepSeek auto-focuses API Key input`, activeTid === 'hub-provider-field-key', `active=${activeTid}`);

      const geom = await page.evaluate((vpH) => {
        const scroller = document.querySelector('[data-testid="hub-providers-real"]');
        const scrollerRect = scroller?.getBoundingClientRect();
        const visibleBottom = scrollerRect ? Math.min(vpH, Math.round(scrollerRect.bottom)) : vpH;
        const headerRefresh = document.querySelector('[data-testid="hub-provider-refresh"]')?.getBoundingClientRect();
        const card = document.querySelector('[data-testid="hub-provider-form-card"]');
        const keyEl = document.querySelector('[data-testid="hub-provider-field-key"]');
        const primaryEl = document.querySelector('[data-testid="hub-provider-save-and-test"]');
        const secondaryEl = document.querySelector('[data-testid="hub-provider-save"]');
        const toggleEl = document.querySelector('[data-testid="hub-provider-advanced-toggle"]');
        const segEl = document.querySelector('[data-testid="hub-provider-credential-key"]');
        const sumEl = document.querySelector('[data-testid="hub-provider-summary"]');
        const cardRect = card?.getBoundingClientRect();
        const cardCs = card ? getComputedStyle(card) : null;
        const keyRect = keyEl?.getBoundingClientRect();
        const priRect = primaryEl?.getBoundingClientRect();
        const secRect = secondaryEl?.getBoundingClientRect();
        const togRect = toggleEl?.getBoundingClientRect();
        const segRect = segEl?.getBoundingClientRect();
        return {
          visibleBottom,
          headerTop: Math.round(headerRefresh?.top ?? -1),
          cardWidth: Math.round(cardRect?.width || 0),
          cardPadLeft: Math.round(parseFloat(cardCs?.paddingLeft || '0')),
          cardRadius: Math.round(parseFloat(cardCs?.borderTopLeftRadius || '0')),
          keyVisible: Boolean(keyRect && keyRect.top >= 0 && keyRect.bottom <= visibleBottom),
          keyHeight: Math.round(keyRect?.height || 0),
          primaryVisible: Boolean(priRect && priRect.top >= 0 && priRect.bottom <= visibleBottom),
          primaryBottom: Math.round(priRect?.bottom || 0),
          primaryHeight: Math.round(priRect?.height || 0),
          secondaryHeight: Math.round(secRect?.height || 0),
          toggleHeight: Math.round(togRect?.height || 0),
          segHitHeight: Math.round(segRect?.height || 0),
          summaryText: sumEl?.textContent || '',
          overflowX: document.documentElement.scrollWidth - window.innerWidth,
        };
      }, vp.height);

      ck(`${file}: Key & Primary Save-and-Test visible in first viewport above tab bar without scroll`, geom.headerTop >= 0 && geom.keyVisible && geom.primaryVisible, JSON.stringify(geom));
      ck(`${file}: Equal save button heights (key>=48, both actions>=48, toggle>=52, seg>=44)`,
        geom.keyHeight >= 48 && geom.primaryHeight >= 48 && geom.secondaryHeight === geom.primaryHeight && geom.toggleHeight >= 52 && geom.segHitHeight >= 44,
        JSON.stringify(geom));
      if (vp.width === 390) {
        ck(`${file}: Phone card width=358, padding=16, radius=16, compact summary`,
          geom.cardWidth === 358 && geom.cardPadLeft === 16 && geom.cardRadius === 16 && geom.summaryText === 'DeepSeek · 2 个模型 · 官方地址',
          JSON.stringify(geom));
      } else {
        ck(`${file}: Desktop card padding=20, radius=16, full summary`,
          geom.cardPadLeft === 20 && geom.cardRadius === 16 && geom.summaryText === 'DeepSeek · deepseek-flash, deepseek-v4-pro · 官方地址',
          JSON.stringify(geom));
      }
      ck(`${file}: Zero page errors & zero horizontal overflow`, pageErrors.length === 0 && geom.overflowX <= 0, `errors=${pageErrors.length} overflow=${geom.overflowX}`);
      await shot(page, file, `${vp.width}x${vp.height} ${style} ${mode} DeepSeek create collapsed`);
    } finally {
      await ctx.close();
    }
  }

  // ═══════════════════════════════════════════════════════════════════════════
  // 2. DoD 1 (All 8 presets 0-expand, expand/collapse preserves draft)
  //    + PNG 09 (MiniMax + protocol compatibility copy zh & en)
  // ═══════════════════════════════════════════════════════════════════════════
  {
    const { ctx, page, pageErrors } = await openProviderPage({ width: 1280, height: 900 }, makeFixture({ themeStyle: 'neutral', themeMode: 'light' }));
    try {
      for (const presetId of COMMON_PRESETS) {
        if (presetId !== COMMON_PRESETS[0]) await page.getByTestId('hub-provider-new').click();
        await page.getByTestId(`hub-provider-preset-${presetId}`).click();
        await page.waitForTimeout(80);
        const expanded = await page.getByTestId('hub-provider-advanced-toggle').getAttribute('aria-expanded');
        const activeTid = await page.evaluate(() => document.activeElement?.getAttribute('data-testid') || '');
        ck(`DoD1 preset ${presetId}: collapsed (0 expands) & Key focused`, expanded === 'false' && activeTid === 'hub-provider-field-key', `expanded=${expanded} active=${activeTid}`);
        // Expand, inspect 6 values, collapse -> values preserved & matches submit
        await page.getByTestId('hub-provider-advanced-toggle').click();
        await page.getByTestId('hub-provider-advanced-panel').waitFor();
        const idVal = await page.getByTestId('hub-provider-field-id').inputValue();
        const urlVal = await page.getByTestId('hub-provider-field-baseUrl').inputValue();
        const modelsVal = await page.getByTestId('hub-provider-field-models').inputValue();
        await page.getByTestId('hub-provider-advanced-toggle').click();
        ck(`DoD1 preset ${presetId}: 6 fields populated and collapse preserves`, idVal === presetId && urlVal.startsWith('https://') && modelsVal.length > 0 && (await page.getByTestId('hub-provider-advanced-panel').count()) === 0);
        interactionSummary.presetsVerified.push(presetId);
      }

      // PNG 09: MiniMax preset + protocol compatibility explanation
      await page.getByTestId('hub-provider-new').click();
      await page.getByTestId('hub-provider-preset-minimax').click();
      await page.waitForTimeout(120);
      const minimaxNote = await page.getByTestId('hub-provider-minimax-note').innerText();
      const routes = await page.getByTestId('hub-provider-routes').innerText();
      ck('MiniMax previews runtime protocols before expanding distribution targets',
        routes.includes('Claude Code') && routes.includes('Messages') && routes.includes('Chat Completions'));
      await page.getByTestId('hub-provider-target-preview').click();
      const compatText = await page.getByTestId('hub-provider-compatibility-note').innerText();
      ck('MiniMax shows anthropic-messages note and compatibility splits Codex/OpenCode V2/legacy daemon',
        minimaxNote.includes('anthropic-messages') && compatText.includes('openai-responses') && compatText.includes('openai-chat-completions') && compatText.includes('anthropic-messages') && compatText.includes('旧 Daemon'),
        `minimax="${minimaxNote}" compat="${compatText}"`);
      await shot(page, '09-minimax-protocol-compat.png', '1280x900 MiniMax preset with anthropic-messages note and split protocol compatibility copy');
      ck('DoD1+09 zero page errors', pageErrors.length === 0);
    } finally {
      await ctx.close();
    }
  }

  // English copy verification for DoD 3
  {
    const { ctx, page } = await openProviderPage({ width: 1280, height: 900 }, makeFixture({ lang: 'en', themeStyle: 'neutral', themeMode: 'light' }));
    try {
      await page.getByTestId('hub-provider-target-preview').click();
      const enCompat = await page.getByTestId('hub-provider-compatibility-note').innerText();
      const enBody = await page.getByTestId('hub-providers-real').innerText();
      ck('DoD3 English compatibility copy splits Codex, OpenCode V2, legacy daemon accurately',
        enCompat.includes('Codex nodes with source switching') && enCompat.includes('openai-chat-completions') && enCompat.includes('OpenCode V2') && enCompat.includes('Legacy daemon sync') && enBody.includes('Select a preset and enter a key') && enBody.includes('choose Custom to enter a URL and model IDs'),
        enCompat);
    } finally {
      await ctx.close();
    }
  }

  // ═══════════════════════════════════════════════════════════════════════════
  // 3. PNG 10: Saved Hub Vault key mode (confusable names, refresh, mutual exclusion)
  //    + PNG 11: Custom preset focuses Base URL
  // ═══════════════════════════════════════════════════════════════════════════
  {
    const { ctx, page, pageErrors } = await openProviderPage({ width: 390, height: 844 }, makeFixture({ themeStyle: 'warm-glow', themeMode: 'light' }));
    try {
      await page.getByTestId('hub-provider-preset-deepseek').click();
      const key = page.getByTestId('hub-provider-field-key');
      await key.fill('TEST-ONLY-draft');
      const choose = page.getByTestId('hub-provider-credential-reference');
      await choose.click();
      await page.getByTestId('hub-provider-key-dialog-close').click();
      ck('Canceling the picker keeps the pasted draft', await key.inputValue() === 'TEST-ONLY-draft');
      await choose.click();
      await page.getByTestId('hub-provider-secret-picker').waitFor();
      ck('PNG10 reference mode replaces key input in-place', (await page.getByTestId('hub-provider-field-key').count()) === 0);
      ck('PNG10 confusable secret names warning visible', (await page.getByTestId('hub-provider-secret-confusable').count()) === 1);
      const search = page.getByTestId('hub-provider-secret-search');
      await search.fill('no-such-entry');
      await page.getByTestId('hub-provider-no-matching-secret').waitFor();
      await search.fill('deepseekkey');
      ck('Separator-insensitive search retains both exact spellings',
        await page.getByTestId('hub-provider-secret-DEEPSEEK_KEY').isVisible()
        && await page.getByTestId('hub-provider-secret-DEEPSEEKKEY').isVisible()
        && await page.getByTestId('hub-provider-secret-SHARED_API_KEY').count() === 0);
      await page.getByTestId('hub-provider-secret-DEEPSEEK_KEY').click();
      const chosen = page.getByTestId('hub-provider-choose-secret');
      ck('The form only shows the chosen name and one similar-name hint',
        (await chosen.innerText()).includes('DEEPSEEK_KEY')
        && (await page.getByTestId('hub-provider-secret-selection-hint').innerText()).includes('DEEPSEEKKEY')
        && await page.getByTestId('hub-provider-key-results').count() === 0);
      await chosen.click();
      assert.equal(await search.inputValue(), '');
      await page.keyboard.press('Escape');
      await search.waitFor({ state: 'detached' });
      ck('Cancel retains the exact reference', (await chosen.innerText()).includes('DEEPSEEK_KEY'));
      await shot(page, '10-saved-hub-vault-key.png', '390x844 Saved Hub Vault key mode with confusable-name warning & selection');

      // Save with Vault reference -> verifies hadKey=false, secretKeyRef='DEEPSEEK_KEY'
      await page.getByTestId('hub-provider-save').click();
      await page.waitForFunction(() => window.__f6207.writes.length === 1);
      const vaultWrite = await page.evaluate(() => window.__f6207.writes[0]);
      ck('DoD3 Vault key save sends secretKeyRef only (hadKey=false, 1 write + 0 tests)',
        vaultWrite.secretKeyRef === 'DEEPSEEK_KEY' && vaultWrite.hadKey === false && (await page.evaluate(() => window.__f6207.tests.length)) === 0,
        JSON.stringify(vaultWrite));

      // #6282. No preset values exist for Custom. Collect the address before credentials.
      const get = name => page.getByTestId('hub-provider-' + name);
      await get('new').click();
      await get('preset-deepseek').click();
      await get('field-key').fill('TEST-ONLY-should-clear');
      await get('preset-custom').click();
      await page.waitForFunction(() => document.activeElement?.getAttribute('data-testid') === 'hub-provider-field-baseUrl');
      const bounds = await Promise.all(['field-baseUrl', 'protocol-openai-responses', 'field-models', 'field-id',
        'field-label', 'advanced-toggle', 'field-key'].map(name => get(name).boundingBox()));
      ck('PNG11 Custom shows URL, protocol, models, ID and name before credentials with optional fields closed',
        bounds.every((r, i) => r && r.x >= 0 && r.x + r.width <= 390 && (!i || r.y > bounds[i - 1].y))
        && bounds[0].y >= 0 && bounds[0].y + bounds[0].height <= 844
        && await get('advanced-panel').count() === 0 && await get('field-key').inputValue() === '');
      await shot(page, '11-custom-preset-expanded.png', '390x844 Custom form with Base URL focused');
      const base = 'https://gateway.example.test/v1';
      await get('field-baseUrl').fill(base);
      await get('protocol-openai-chat-completions').click();
      await get('field-models').fill('model-a, model-b');
      await get('field-id').fill('team-gateway');
      await get('field-label').fill('Team gateway');
      await get('change-preset').click();
      await get('preset-custom').click();
      ck('Choosing Custom again keeps the draft and returns to compact mode',
        await get('field-baseUrl').inputValue() === base && await get('field-models').inputValue() === 'model-a, model-b'
        && await get('change-preset').count() === 1);
      await get('advanced-toggle').click();
      await get('field-secondary-endpoint').fill('https://gateway.example.test/anthropic');
      await get('field-other-endpoint').fill('https://gateway.example.test/responses-api');
      await get('advanced-toggle').click();
      ck('Only optional settings are unmounted on collapse',
        await get('field-secondary-endpoint').count() === 0 && await get('field-baseUrl').inputValue() === base);
      await get('field-key').fill('TEST-ONLY-custom');
      await get('save').click();
      await page.waitForFunction(() => window.__f6207.writes.length >= 2);
      const custom = await page.evaluate(() => window.__f6207.writes.at(-1));
      ck('All three custom URLs, model IDs and the credential reach a single save request',
        custom.id === 'team-gateway' && custom.label === 'Team gateway' && custom.baseUrl === base
        && custom.protocol === 'openai-chat-completions' && custom.models.join(',') === 'model-a,model-b'
        && custom.endpoints?.['anthropic-messages'] === 'https://gateway.example.test/anthropic'
        && custom.endpoints?.['openai-responses'] === 'https://gateway.example.test/responses-api'
        && custom.hadKey && !custom.secretKeyRef && (await page.evaluate(() => window.__f6207.writes.length)) === 2);
      ck('PNG10+11 zero page errors', pageErrors.length === 0);
    } finally {
      await ctx.close();
    }
  }

  // ═══════════════════════════════════════════════════════════════════════════
  // 4. DoD 2: PNG 12 (Edit default collapsed vs non-default expanded, ID read-only)
  //    + PNG 13 (Endpoint changed requires re-entering key, blocks cross-endpoint submit)
  // ═══════════════════════════════════════════════════════════════════════════
  {
    const seeded = [
      {
        id: 'deepseek',
        label: 'DeepSeek',
        enabled: true,
        protocol: 'openai-responses',
        baseUrl: 'https://api.deepseek.com',
        models: ['deepseek-flash', 'deepseek-v4-pro'],
        revision: 2,
        updated_at: Date.now() - 60_000,
        source: 'hub',
        credential_present: true,
        verification: 'verified',
        verification_latency_ms: 140,
        compatible_runtimes: ['codex-tui'],
      },
      {
        id: 'deepseek-proxy',
        label: 'DeepSeek 自建代理',
        enabled: true,
        protocol: 'openai-chat-completions',
        baseUrl: 'https://api.deepseek.com/V1', // path case differs -> MUST expand on edit!
        models: ['deepseek-reasoner', 'deepseek-chat'], // reordered -> MUST expand!
        revision: 3,
        updated_at: Date.now() - 30_000,
        source: 'hub',
        credential_present: true,
        verification: 'not_checked',
        compatible_runtimes: [],
      },
    ];
    const { ctx, page, pageErrors } = await openProviderPage({ width: 1280, height: 900 }, makeFixture({ themeStyle: 'neutral', themeMode: 'light', initialProviders: seeded }));
    try {
      // Edit exact 6-field matching DeepSeek -> MUST collapse by default and show 留空沿用原密钥
      await page.getByTestId('hub-provider-edit-deepseek').click();
      await page.waitForTimeout(120);
      const exactCollapsed = await page.getByTestId('hub-provider-advanced-toggle').getAttribute('aria-expanded');
      const keepHint = await page.getByTestId('hub-provider-keep-key-hint').innerText();
      ck('DoD2 exact 6-field edit defaults collapsed with keep-existing-key hint',
        exactCollapsed === 'false' && keepHint.includes('留空沿用原密钥'),
        `expanded=${exactCollapsed} hint="${keepHint}"`);

      // Edit non-default provider (path case /V1 + reordered models + custom id) -> MUST expand + ID read-only
      await page.getByTestId('hub-provider-edit-deepseek-proxy').click();
      await page.waitForTimeout(140);
      const nonDefaultExp = await page.getByTestId('hub-provider-advanced-toggle').getAttribute('aria-expanded');
      const idReadOnly = await page.getByTestId('hub-provider-field-id').evaluate(el => el.readOnly || el.disabled);
      ck('PNG12 non-default edit auto-expands with read-only Provider ID', nonDefaultExp === 'true' && idReadOnly === true);
      await shot(page, '12-non-default-edit-expanded.png', '1280x900 Non-default edited provider auto-expanded with read-only ID');

      // PNG 13: Change endpoint URL -> shows 地址已更改，请重新填写或选择密钥, clears old cred, blocks submit (0 writes!)
      await page.getByTestId('hub-provider-field-baseUrl').fill('https://changed-gateway.example.test/v1');
      await page.waitForTimeout(100);
      const reauthText = await page.getByTestId('hub-provider-endpoint-reauth').innerText();
      await page.getByTestId('hub-provider-save-and-test').click();
      await page.waitForTimeout(140);
      const writesAfterBlocked = await page.evaluate(() => window.__f6207.writes.length);
      const activeAfterBlocked = await page.evaluate(() => document.activeElement?.getAttribute('data-testid') || '');
      ck('PNG13 endpoint change displays re-auth warning and blocks submit (0 cross-endpoint writes)',
        reauthText.includes('地址已更改，请重新填写或选择密钥') && writesAfterBlocked === 0 && activeAfterBlocked === 'hub-provider-field-key',
        `writes=${writesAfterBlocked} active=${activeAfterBlocked}`);
      await shot(page, '13-endpoint-changed-reauth.png', '1280x900 Endpoint changed requiring fresh credential (submit blocked)');

      // Also verify preset switch across endpoints on create clears typed key
      await page.getByTestId('hub-provider-new').click();
      await page.getByTestId('hub-provider-preset-openai').click();
      await page.getByTestId('hub-provider-field-key').fill('TEST-ONLY-openai-secret');
      await page.getByTestId('hub-provider-preset-kimi').click();
      const clearedAfterSwitch = await page.getByTestId('hub-provider-field-key').inputValue();
      ck('DoD2 switching preset to different endpoint clears typed key', clearedAfterSwitch === '');
      ck('PNG12+13 zero page errors', pageErrors.length === 0);
    } finally {
      await ctx.close();
    }
  }

  // ═══════════════════════════════════════════════════════════════════════════
  // 5. DoD 2: PNG 14 (Duplicate ID conflict: 编辑已有 vs 另取 ID)
  //    + PNG 15 (Error inside collapsed Advanced Settings auto-expands & focuses first error)
  // ═══════════════════════════════════════════════════════════════════════════
  {
    const existingDs = [{
      id: 'deepseek',
      label: 'DeepSeek',
      enabled: true,
      protocol: 'openai-chat-completions',
      baseUrl: 'https://api.deepseek.com/v1',
      models: ['deepseek-chat', 'deepseek-reasoner'],
      revision: 4,
      updated_at: Date.now() - 10_000,
      source: 'hub',
      credential_present: true,
      verification: 'verified',
      verification_latency_ms: 120,
      compatible_runtimes: [],
    }];
    const { ctx, page, pageErrors } = await openProviderPage({ width: 390, height: 844 }, makeFixture({ themeStyle: 'neutral', themeMode: 'light', initialProviders: existingDs }));
    try {
      // Trigger duplicate ID by picking DeepSeek while deepseek already exists
      await page.getByTestId('hub-provider-preset-deepseek').click();
      await page.getByTestId('hub-provider-field-key').fill('TEST-ONLY-new-draft-key');
      await page.getByTestId('hub-provider-duplicate-banner').waitFor();
      const dupText = await page.getByTestId('hub-provider-duplicate-banner').innerText();
      ck('PNG14 duplicate ID banner shows immediately', dupText.includes('deepseek 已存在') && dupText.includes('编辑已有') && dupText.includes('另取 ID'));
      await shot(page, '14-duplicate-id-conflict.png', '390x844 Duplicate ID conflict banner with Edit Existing and Use Another ID');

      // Test "另取 ID": expands Advanced Settings & focuses ID while keeping create mode
      await page.getByTestId('hub-provider-duplicate-rename').click();
      await page.waitForTimeout(100);
      const renameExp = await page.getByTestId('hub-provider-advanced-toggle').getAttribute('aria-expanded');
      const renameFocus = await page.evaluate(() => document.activeElement?.getAttribute('data-testid') || '');
      const idEditable = await page.getByTestId('hub-provider-field-id').evaluate(el => !el.readOnly && !el.disabled);
      ck('DoD2 另取 ID expands Advanced, focuses ID, keeps create mode', renameExp === 'true' && renameFocus === 'hub-provider-field-id' && idEditable);

      // Re-select DeepSeek, type draft key, click "编辑已有" -> MUST load revision 4 & clear new draft key!
      await page.getByTestId('hub-provider-new').click();
      await page.getByTestId('hub-provider-preset-deepseek').click();
      await page.getByTestId('hub-provider-field-key').fill('TEST-ONLY-never-carry');
      await page.getByTestId('hub-provider-duplicate-edit').click();
      await page.waitForTimeout(100);
      const keyAfterEditExisting = await page.getByTestId('hub-provider-field-key').inputValue();
      const bannerGone = (await page.getByTestId('hub-provider-duplicate-banner').count()) === 0;
      const keepExistingVisible = (await page.getByTestId('hub-provider-keep-key-hint').count()) === 1;
      ck('DoD2 编辑已有 loads existing revision without carrying over new draft key',
        keyAfterEditExisting === '' && bannerGone && keepExistingVisible);

      // PNG 15. Missing basic fields are already visible and must win focus in visual order.
      await page.getByTestId('hub-provider-new').click();
      await page.getByTestId('hub-provider-preset-custom').click();
      const url = page.getByTestId('hub-provider-field-baseUrl');
      await page.getByTestId('hub-provider-save-and-test').click();
      await page.getByTestId('hub-provider-field-error-baseUrl').waitFor();
      ck('PNG15 Custom submit focuses Base URL before credentials without opening optional fields',
        (await url.evaluate(el => document.activeElement === el))
        && await url.getAttribute('aria-invalid') === 'true'
        && await url.getAttribute('aria-describedby') === 'hub-provider-error-baseUrl'
        && await page.getByTestId('hub-provider-advanced-panel').count() === 0);
      await url.fill('https://example.test/v1');
      await page.getByTestId('hub-provider-save-and-test').click();
      await page.waitForFunction(() => document.activeElement?.getAttribute('data-testid') === 'hub-provider-field-models');
      ck('Custom walks missing fields in order, keeping every error linked',
        await page.getByTestId('hub-provider-field-error-id').count() === 1
        && await page.getByTestId('hub-provider-field-id').getAttribute('aria-describedby') === 'hub-provider-error-id');
      await shot(page, '15-collapsed-error-first-focus.png', '390x844 Missing required fields above optional settings', { fullPage: true });
      ck('PNG14+15 zero page errors', pageErrors.length === 0);
    } finally {
      await ctx.close();
    }
  }

  // ═══════════════════════════════════════════════════════════════════════════
  // 6. DoD 3: PNG 16 (Serial Save & Test verified, double-click = 1 write + 1 test,
  //    Save Only = 1 write + 0 tests)
  //    + PNG 17 (Test failed -> Retry = 0 writes + 1 test; Timeout -> uncertain;
  //    Legacy Hub unsupported & Forbidden & Disabled degradation; Cross-network discard)
  // ═══════════════════════════════════════════════════════════════════════════
  {
    const { ctx, page, pageErrors } = await openProviderPage({ width: 1280, height: 900 }, makeFixture({ themeStyle: 'warm-glow', themeMode: 'light' }));
    try {
      // Double-click "Save & Test" -> strictly 1 write + 1 test!
      await page.getByTestId('hub-provider-preset-deepseek').click();
      await page.getByTestId('hub-provider-field-key').fill('TEST-ONLY-serial-key');
      await page.evaluate(() => { window.__stubDelayMs = 180; });
      const btn = page.getByTestId('hub-provider-save-and-test');
      const btnBox = await btn.boundingBox();
      await page.mouse.click(btnBox.x + btnBox.width / 2, btnBox.y + btnBox.height / 2);
      await page.mouse.click(btnBox.x + btnBox.width / 2, btnBox.y + btnBox.height / 2);
      await page.waitForFunction(() => (document.querySelector('[data-testid="hub-provider-save-test-status"]')?.textContent || '').includes('验证通过'), null, { timeout: 8000 });
      await page.evaluate(() => { window.__stubDelayMs = 0; });
      const counts1 = await page.evaluate(() => ({ writes: window.__f6207.writes.length, tests: window.__f6207.tests.length }));
      const keyClearedAfterSave = await page.getByTestId('hub-provider-field-key').inputValue();
      const bodyTextAfterSave = await page.getByTestId('hub-providers-real').innerText();
      ck('PNG16 double-click Save & Test executes strictly 1 write + 1 test, clears key, never leaks plaintext',
        counts1.writes === 1 && counts1.tests === 1 && keyClearedAfterSave === '' && !bodyTextAfterSave.includes('TEST-ONLY-serial-key'),
        JSON.stringify(counts1));
      interactionSummary.requestCounts.doubleClickSaveAndTest = counts1;
      await shot(page, '16-save-and-test-verified.png', '1280x900 Serial Save and Test verified (1 write + 1 test)');

      // "Save to Hub only" -> 1 write + 0 tests!
      await page.getByTestId('hub-provider-new').click();
      await page.getByTestId('hub-provider-preset-kimi').click();
      await page.getByTestId('hub-provider-field-key').fill('TEST-ONLY-kimi-key');
      await page.getByTestId('hub-provider-save').click();
      await page.waitForFunction(() => window.__f6207.writes.length === 2);
      await page.waitForTimeout(140);
      const counts2 = await page.evaluate(() => ({ writes: window.__f6207.writes.length, tests: window.__f6207.tests.length }));
      ck('DoD3 Save to Hub only executes 1 write + 0 tests', counts2.writes === 2 && counts2.tests === 1, JSON.stringify(counts2));
      interactionSummary.requestCounts.saveOnlyDelta = { writes: 1, tests: 0 };

      // Save & Test with auth_fail -> failed state + Retry Test executes 0 writes + 1 test!
      await page.getByTestId('hub-provider-new').click();
      await page.getByTestId('hub-provider-preset-openai').click();
      await page.getByTestId('hub-provider-field-key').fill('TEST-ONLY-bad-key');
      await page.evaluate(() => { window.__f6207.testMode = 'auth_fail'; });
      await page.getByTestId('hub-provider-save-and-test').click();
      await page.waitForFunction(() => (document.querySelector('[data-testid="hub-provider-save-test-status"]')?.textContent || '').includes('测试未通过'), null, { timeout: 8000 });
      await shot(page, '17-save-and-test-failed-retry.png', '1280x900 Save and Test failed with Retry Test action');

      const beforeRetry = await page.evaluate(() => ({ writes: window.__f6207.writes.length, tests: window.__f6207.tests.length }));
      await page.evaluate(() => { window.__f6207.testMode = 'timeout'; });
      await page.getByTestId('hub-provider-retry-test').click();
      await page.getByTestId('hub-provider-saved-before-timeout').waitFor({ timeout: 8000 });
      const timeoutStatus = await page.getByTestId('hub-provider-save-test-status').innerText();
      ck('Timeout separates a confirmed save from the affected API',
        timeoutStatus.includes('已保存到 Hub') && timeoutStatus.includes('OpenAI Responses 连接超时')
        && timeoutStatus.includes('无需重新保存') && !timeoutStatus.includes('验证通过'));
      const afterRetry = await page.evaluate(() => ({ writes: window.__f6207.writes.length, tests: window.__f6207.tests.length }));
      ck('PNG17 Retry Test executes 0 writes + 1 test and timeout names the affected protocol',
        afterRetry.writes === beforeRetry.writes && afterRetry.tests === beforeRetry.tests + 1,
        JSON.stringify({ beforeRetry, afterRetry }));
      interactionSummary.requestCounts.retryTestDelta = {
        writes: afterRetry.writes - beforeRetry.writes,
        tests: afterRetry.tests - beforeRetry.tests,
      };

      // Legacy Hub unsupported -> degrades cleanly to Save-only with explicit reason!
      await page.evaluate(() => { window.__f6207.testMode = 'unsupported'; });
      await page.getByTestId('hub-provider-retry-test').click();
      await page.waitForFunction(() => (document.querySelector('[data-testid="hub-provider-test-unavailable-reason"]')?.textContent || '').includes('暂不支持在线测试'), null, { timeout: 8000 });
      ck('DoD3 legacy Hub unsupported degrades primary action to Save-only with reason',
        (await page.getByTestId('hub-provider-save-and-test').count()) === 0 && (await page.getByTestId('hub-provider-save').count()) === 1);

      // Save unconfirmed (409 conflict) -> NEVER triggers test!
      await page.getByTestId('hub-provider-new').click();
      await page.getByTestId('hub-provider-preset-zhipu').click();
      await page.getByTestId('hub-provider-field-key').fill('TEST-ONLY-conflict-key');
      const testsBeforeConflict = await page.evaluate(() => window.__f6207.tests.length);
      await page.evaluate(() => { window.__f6207.saveMode = 'unconfirmed'; });
      await page.getByTestId('hub-provider-save').click();
      await page.waitForFunction(() => (document.querySelector('[data-testid="hub-provider-save-test-status"]')?.textContent || '').includes('保存待确认'), null, { timeout: 8000 });
      const testsAfterConflict = await page.evaluate(() => window.__f6207.tests.length);
      ck('DoD3 unconfirmed save runs 0 tests and prompts refresh', testsAfterConflict === testsBeforeConflict);
      ck('PNG16+17 zero page errors', pageErrors.length === 0);
    } finally {
      await ctx.close();
    }
  }

  // Cross-network / late response discard + Forbidden + Disabled degradation
  {
    const { ctx, page, pageErrors } = await openProviderPage({ width: 1280, height: 900 }, makeFixture({ themeStyle: 'neutral', themeMode: 'light', secretReferenceSupported: false }));
    try {
      await page.getByTestId('hub-provider-preset-deepseek').click();
      // Legacy Hub secret_reference_supported=false shows upgrade hint & disables Saved Key segment
      const refDisabled = await page.getByTestId('hub-provider-credential-reference').getAttribute('aria-disabled');
      const refHintVisible = (await page.getByTestId('hub-provider-reference-upgrade').count()) === 1;
      ck('DoD3 legacy Hub without secret_reference_supported disables reference mode & shows upgrade note', refDisabled === 'true' && refHintVisible);

      // Disabled provider degrades Save & Test to Save-only with reason
      await page.getByTestId('hub-provider-advanced-toggle').click();
      await page.getByTestId('hub-provider-field-enabled').click();
      await page.waitForTimeout(80);
      const disabledReason = await page.getByTestId('hub-provider-test-unavailable-reason').innerText();
      const summaryDisabled = await page.getByTestId('hub-provider-summary').innerText();
      ck('DoD3 disabled provider degrades to Save-only with reason and summary shows 未启用',
        (await page.getByTestId('hub-provider-save-and-test').count()) === 0 && disabledReason.includes('已停用') && summaryDisabled.includes('未启用'),
        `reason="${disabledReason}" summary="${summaryDisabled}"`);

      // Re-enable, test forbidden degradation
      await page.getByTestId('hub-provider-field-enabled').click();
      await page.getByTestId('hub-provider-field-key').fill('TEST-ONLY-forbid-key');
      await page.evaluate(() => { window.__f6207.testMode = 'forbidden'; });
      await page.getByTestId('hub-provider-save-and-test').click();
      await page.waitForFunction(() => (document.querySelector('[data-testid="hub-provider-test-unavailable-reason"]')?.textContent || '').includes('缺少连通性测试权限'), null, { timeout: 8000 });
      ck('DoD3 forbidden test degrades cleanly to Save-only with permission note', (await page.getByTestId('hub-provider-save-and-test').count()) === 0);

      // Cross-scope unmount while slow request in flight discards late response cleanly
      await page.evaluate(() => {
        window.__stubDelayMs = 450;
        window.__f6207.testMode = 'verified';
      });
      await page.getByTestId('hub-provider-test-deepseek').click();
      await page.waitForTimeout(80);
      await page.evaluate(() => window.__anetLayoutSweep.setScreen({ name: 'server' }));
      await page.waitForTimeout(550);
      ck('DoD3 cross-screen/scope unmount discards late response with 0 errors', pageErrors.length === 0);
    } finally {
      await ctx.close();
    }
  }

  // ═══════════════════════════════════════════════════════════════════════════
  // 7. DoD 4: PNG 18 (320px + 17px large font, 0 overflow, ≥44×44 non-overlapping hit targets)
  //    + Keyboard Tab order & Enter/Space disclosure & collapsed unfocusable check
  // ═══════════════════════════════════════════════════════════════════════════
  {
    const { ctx, page, pageErrors } = await openProviderPage({ width: 320, height: 680 }, makeFixture({ themeStyle: 'neutral', themeMode: 'light', largeFont: true }));
    try {
      await page.getByTestId('hub-provider-preset-deepseek').click();
      await page.waitForTimeout(160);

      const measure320 = () => page.evaluate(() => {
        const overflowX = document.documentElement.scrollWidth - window.innerWidth;
        const segKeyText = document.querySelector('[data-testid="hub-provider-credential-key"]')?.textContent?.trim() || '';
        const segRefText = document.querySelector('[data-testid="hub-provider-credential-reference"]')?.textContent?.trim() || '';
        const priRect = document.querySelector('[data-testid="hub-provider-save-and-test"]')?.getBoundingClientRect();
        const secRect = document.querySelector('[data-testid="hub-provider-save"]')?.getBoundingClientRect();
        const buttonsStacked = Boolean(priRect && secRect && secRect.top >= priRect.bottom - 1);

        // Measure all interactive buttons/inputs inside form card for >=44x44 & zero overlap
        const card = document.querySelector('[data-testid="hub-provider-form-card"]');
        const targets = [...card.querySelectorAll('[role="button"],[role="radio"],[role="checkbox"],input')];
        const rects = targets.map(el => {
          const r = el.getBoundingClientRect();
          return {
            tid: el.getAttribute('data-testid') || el.tagName,
            x: Math.round(r.left),
            y: Math.round(r.top),
            w: Math.round(r.width),
            h: Math.round(r.height),
          };
        }).filter(r => r.w > 0 && r.h > 0);
        const tooSmall = rects.filter(r => r.w < 44 || r.h < 44);
        const overlaps = [];
        for (let i = 0; i < rects.length; i += 1) {
          for (let j = i + 1; j < rects.length; j += 1) {
            const a = rects[i], b = rects[j];
            const ox = Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x);
            const oy = Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y);
            if (ox > 1 && oy > 1) overlaps.push([a.tid, b.tid, ox, oy]);
          }
        }
        return { overflowX, segKeyText, segRefText, buttonsStacked, ids: rects.map(r => r.tid), tooSmall, overlaps };
      });

      const layout320 = await measure320();
      const required = ['change-preset', 'field-key', 'credential-key', 'credential-reference', 'advanced-toggle', 'save-and-test', 'save'];
      ck('PNG18 compact form exposes all expected controls',
        required.every(name => layout320.ids.includes('hub-provider-' + name)), layout320.ids.join(', '));
      ck('PNG18 320px+17px zero horizontal overflow', layout320.overflowX <= 0, `overflow=${layout320.overflowX}`);
      ck('PNG18 320px+17px uses compact segment labels & stacks buttons vertically',
        layout320.segKeyText === '新密钥' && layout320.segRefText === '已存密钥' && layout320.buttonsStacked,
        JSON.stringify(layout320));
      ck('PNG18 320px+17px all interactive hit targets >=44x44 with 0 overlaps',
        layout320.tooSmall.length === 0 && layout320.overlaps.length === 0,
        JSON.stringify({ tooSmall: layout320.tooSmall, overlaps: layout320.overlaps }));
      await shot(page, '18-phone-320-17px-large-font.png', '320px + 17px large font: 0 overflow, compact segment labels, >=44x44 hit targets');
      await page.getByTestId('hub-provider-save').scrollIntoViewIfNeeded();
      await page.waitForTimeout(100);
      await shot(page, '19-phone-320-17px-actions.png', '320px + 17px large font: two-line summary/disclosure & stacked action buttons');

      // The full preset grid collapses to a single switch on narrow screens. Check both states.
      await page.getByTestId('hub-provider-change-preset').click();
      await page.getByTestId('hub-provider-preset-deepseek').waitFor();
      const expanded = await measure320();
      ck('PNG18 expanded picker: all 9 vendors and form controls fit, >=44x44 without overlap',
        expanded.ids.length >= 12 && expanded.ids.filter(id => id.startsWith('hub-provider-preset-')).length === 9
        && expanded.overflowX <= 0 && !expanded.tooSmall.length && !expanded.overlaps.length,
        JSON.stringify(expanded));
      await page.getByTestId('hub-provider-preset-deepseek').click();
      await page.getByTestId('hub-provider-change-preset').waitFor();

      // Keyboard: Enter and Space toggle disclosure; collapsed fields unfocusable by Tab!
      const toggle = page.getByTestId('hub-provider-advanced-toggle');
      await toggle.focus();
      ck('DoD4 keyboard: Enter expands Advanced Settings',
        (await (async () => { await page.keyboard.press('Enter'); await page.waitForTimeout(80); return toggle.getAttribute('aria-expanded'); })()) === 'true');
      ck('DoD4 expanding Advanced Settings keeps focus on the disclosure', await toggle.evaluate(el => document.activeElement === el));
      await toggle.focus();
      ck('DoD4 keyboard: Space collapses Advanced Settings',
        (await (async () => { await page.keyboard.press('Space'); await page.waitForTimeout(80); return toggle.getAttribute('aria-expanded'); })()) === 'false');

      // Walk Tab from Key input through Save buttons and assert NO hidden advanced field ever receives focus
      await page.getByTestId('hub-provider-field-key').focus();
      const tabTrail = [];
      for (let i = 0; i < 6; i += 1) {
        await page.keyboard.press('Tab');
        const focused = await page.evaluate(() => document.activeElement?.getAttribute('data-testid') || '');
        tabTrail.push(focused);
      }
      const leakedHidden = tabTrail.filter(id => ['hub-provider-field-id', 'hub-provider-field-label', 'hub-provider-field-baseUrl', 'hub-provider-field-models', 'hub-provider-field-enabled'].includes(id));
      ck('DoD4 keyboard Tab order matches visual flow and never focuses collapsed hidden fields',
        tabTrail[0] === 'hub-provider-advanced-toggle' && tabTrail[1] === 'hub-provider-save-and-test' && tabTrail[2] === 'hub-provider-save' && leakedHidden.length === 0,
        `trail=${JSON.stringify(tabTrail)}`);
      // Change focus in the same task as the selection, before the next
      // animation frame. Exercise the race without relying on runner speed.
      await page.getByTestId('hub-provider-change-preset').click();
      await page.getByTestId('hub-provider-preset-deepseek').evaluate(el => {
        el.click();
        document.querySelector('[data-testid="hub-provider-advanced-toggle"]').focus();
      });
      await page.getByTestId('hub-provider-change-preset').waitFor();
      await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve(true)))));
      ck('DoD4 a late preset focus cannot override a new focus choice', await toggle.evaluate(el => document.activeElement === el));
      ck('PNG18+keyboard zero page errors', pageErrors.length === 0);
    } finally {
      await ctx.close();
    }
  }

  // ═══════════════════════════════════════════════════════════════════════════
  // 8. DoD 4: Full 10-Theme Real DOM Contrast Audit (5 styles × light/dark)
  //    Measures default, pressed, focused (2px focus ring), error, verified states
  //    with real icon elements (never falling back to outer button)!
  // ═══════════════════════════════════════════════════════════════════════════
  for (const style of ALL_THEMES) {
    for (const mode of ALL_MODES) {
      const { ctx, page } = await openProviderPage({ width: 1280, height: 900 }, makeFixture({ themeStyle: style, themeMode: mode }), { dpr: 1 });
      try {
        await page.getByTestId('hub-provider-preset-deepseek').click();
        await page.waitForTimeout(100);

        // Trigger validation error on key to measure real error text + real error icon
        await page.getByTestId('hub-provider-save-and-test').click();
        await page.getByTestId('hub-provider-field-error-key').waitFor();

        // Focus Advanced Settings toggle to verify 2px focus ring
        await page.getByTestId('hub-provider-advanced-toggle').focus();
        await page.waitForTimeout(60);
        const baseMetrics = await page.evaluate(DOM_CONTRAST_FN);

        // Measure pressed state of Primary Save & Test button via real mouse.down()
        const priBox = await page.getByTestId('hub-provider-save-and-test').boundingBox();
        await page.mouse.move(priBox.x + priBox.width / 2, priBox.y + priBox.height / 2);
        await page.mouse.down();
        await page.waitForTimeout(50);
        const pressedMetrics = await page.evaluate(DOM_CONTRAST_FN);
        await page.mouse.up();

        // Fill key and run verified Save & Test to measure real verified status text + icon
        await page.getByTestId('hub-provider-field-key').fill('TEST-ONLY-contrast-key');
        await page.getByTestId('hub-provider-save-and-test').click();
        await page.waitForFunction(() => (document.querySelector('[data-testid="hub-provider-save-test-status"]')?.textContent || '').includes('验证通过'), null, { timeout: 8000 });
        const verifiedMetrics = await page.evaluate(DOM_CONTRAST_FN);

        const row = {
          theme: `${style}:${mode}`,
          primaryDefault: baseMetrics.primaryText,
          primaryPressed: pressedMetrics.primaryText,
          secondaryDefault: baseMetrics.secondaryText,
          chipSelectedText: baseMetrics.chipSelectedText,
          chipCheckIcon: baseMetrics.chipCheckIcon,
          advSubtitleText: baseMetrics.advSubtitleText,
          advChevronIcon: baseMetrics.advChevronIcon,
          summaryText: baseMetrics.summaryText,
          keyErrorText: baseMetrics.keyErrorText,
          keyErrorIcon: baseMetrics.keyErrorIcon,
          verifiedText: verifiedMetrics.statusText,
          verifiedIcon: verifiedMetrics.statusIcon,
          focusRing: baseMetrics.activeFocusRing,
        };
        interactionSummary.tenThemeContrast.push(row);

        const textChecks = [
          ['primaryDefault', row.primaryDefault],
          ['primaryPressed', row.primaryPressed],
          ['secondaryDefault', row.secondaryDefault],
          ['chipSelectedText', row.chipSelectedText],
          ['advSubtitleText', row.advSubtitleText],
          ['summaryText', row.summaryText],
          ['keyErrorText', row.keyErrorText],
          ['verifiedText', row.verifiedText],
        ];
        for (const [k, m] of textChecks) {
          ck(`Contrast [${style}:${mode}] text ${k} >= 4.5:1 (opacity=1)`, Boolean(m && m.ratio >= 4.5 && m.opacity === 1), JSON.stringify(m));
        }
        const iconChecks = [
          ['chipCheckIcon', row.chipCheckIcon],
          ['advChevronIcon', row.advChevronIcon],
          ['keyErrorIcon', row.keyErrorIcon],
          ['verifiedIcon', row.verifiedIcon],
        ];
        for (const [k, m] of iconChecks) {
          ck(`Contrast [${style}:${mode}] real icon ${k} >= 3.0:1`, Boolean(m && m.found && m.ratio >= 3.0 && m.opacity === 1), JSON.stringify(m));
        }
        ck(`Contrast [${style}:${mode}] 2px focus ring >= 3.0:1`,
          Boolean(row.focusRing && row.focusRing.found && row.focusRing.widthPx >= 2 && row.focusRing.ratio >= 3.0),
          JSON.stringify(row.focusRing));
      } finally {
        await ctx.close();
      }
    }
  }

  // ═══════════════════════════════════════════════════════════════════════════
  // 9. R1 #88608 & #88617 Mandatory Regression Suite:
  //    (A) Version-bound test result (rev 2 saved, rev 3 returned -> 0 false verified),
  //        authoritative verification='failed' with reachable=true -> failed + retry (0 writes + 1 test),
  //        editing baseUrl after verified clears stale success banner immediately.
  //    (B) save_unconfirmed write protection + read-only reconciliation:
  //        (i) edit committed on Hub but receipt dropped -> Custom/preset/same-edit/save bypass attempts + refresh = 1 write, 0 tests -> synced baseline + can test (0 writes + 1 test);
  //        (ii) 409 concurrent revision conflict (v2 verified -> remote v3 not_checked) -> bypass attempts + refresh = 1 write, 0 tests -> stale v2 diagnostics/chips evicted immediately on card & form -> explicit Load Remote Version -> independent v3 test shows only v3 results.
  //    (C) Discovered-model chips at BOTH 1280×900 & 390×844 (left card + expanded form):
  //        real Pressable >= 44×44, 0 overlaps, shared edge-click toggle + 2px solid keyboard focus ring helper.
  // ═══════════════════════════════════════════════════════════════════════════
  const assertDiscoveredChipInteractions = async (targetPage, labelPrefix, providerId, modelId) => {
    const cardChip = targetPage.getByTestId(`hub-provider-card-discovered-model-${providerId}-${modelId}`);
    await cardChip.scrollIntoViewIfNeeded();
    await cardChip.focus();
    await targetPage.waitForTimeout(50);
    const cardChipRing = await targetPage.evaluate(() => {
      const el = document.activeElement;
      const cs = el ? getComputedStyle(el) : null;
      return { tid: el?.getAttribute('data-testid'), widthPx: parseFloat(cs?.outlineWidth || '0') || 0, style: cs?.outlineStyle, color: cs?.outlineColor };
    });
    ck(`R1-3 ${labelPrefix} left-card discovered-model chip renders 2px solid keyboard focus ring`,
      cardChipRing.tid === `hub-provider-card-discovered-model-${providerId}-${modelId}` && cardChipRing.widthPx >= 2 && cardChipRing.style === 'solid',
      JSON.stringify(cardChipRing));
    const cBox = await cardChip.boundingBox();
    await targetPage.mouse.click(cBox.x + cBox.width / 2, cBox.y + 3);
    await targetPage.waitForTimeout(80);
    const modelsAfterCardEdgeClick = await targetPage.getByTestId('hub-provider-field-models').inputValue();
    ck(`R1-3 ${labelPrefix} top-edge click (y+3) on 44px left-card discovered chip toggles model out of form`,
      !modelsAfterCardEdgeClick.includes(modelId),
      `models="${modelsAfterCardEdgeClick}"`);

    const formChip = targetPage.getByTestId(`hub-provider-discovered-model-${modelId}`);
    await formChip.scrollIntoViewIfNeeded();
    await formChip.focus();
    await targetPage.waitForTimeout(50);
    const formChipRing = await targetPage.evaluate(() => {
      const el = document.activeElement;
      const cs = el ? getComputedStyle(el) : null;
      return { tid: el?.getAttribute('data-testid'), widthPx: parseFloat(cs?.outlineWidth || '0') || 0, style: cs?.outlineStyle, color: cs?.outlineColor };
    });
    ck(`R1-3 ${labelPrefix} expanded-form discovered-model chip renders 2px solid keyboard focus ring`,
      formChipRing.tid === `hub-provider-discovered-model-${modelId}` && formChipRing.widthPx >= 2 && formChipRing.style === 'solid',
      JSON.stringify(formChipRing));
    const fBox = await formChip.boundingBox();
    await targetPage.mouse.click(fBox.x + fBox.width / 2, fBox.y + fBox.height - 3);
    await targetPage.waitForTimeout(80);
    const modelsAfterFormEdgeClick = await targetPage.getByTestId('hub-provider-field-models').inputValue();
    ck(`R1-3 ${labelPrefix} bottom-edge click (y+h-3) on 44px expanded-form discovered chip toggles model back in`,
      modelsAfterFormEdgeClick.includes(modelId),
      `models="${modelsAfterFormEdgeClick}"`);
  };

  {
    const { ctx, page, pageErrors } = await openProviderPage(
      { width: 1280, height: 900 },
      makeFixture({
        themeStyle: 'neutral',
        themeMode: 'light',
        initialProviders: [{
          id: 'deepseek',
          label: 'DeepSeek',
          enabled: true,
          protocol: 'openai-chat-completions',
          baseUrl: 'https://api.deepseek.com/v1',
          models: ['deepseek-chat', 'deepseek-reasoner'],
          revision: 1,
          updated_at: Date.now() - 5000,
          source: 'hub',
          credential_present: true,
          verification: 'not_checked',
          compatible_runtimes: [],
        }],
      }),
    );
    try {
      // (A1) Revision mismatch: edit rev 1 -> save rev 2, /test returns rev 3 verified -> MUST NOT report verified!
      await page.getByTestId('hub-provider-edit-deepseek').click();
      await page.evaluate(() => { window.__f6207.testMode = 'revision_mismatch'; });
      await page.getByTestId('hub-provider-save-and-test').click();
      await page.waitForFunction(() => {
        const txt = document.querySelector('[data-testid="hub-provider-save-test-status"]')?.textContent || '';
        return txt.includes('不一致') || txt.includes('v3');
      }, null, { timeout: 8000 });
      const mismatchStatus = await page.getByTestId('hub-provider-save-test-status').innerText();
      const staleModelChipCount = await page.getByTestId('hub-provider-card-discovered-model-deepseek-stale-rev-model').count();
      ck('R1-1a revision mismatch (saved rev 2, test returned rev 3) reports 0 false verified and rejects stale discovered models',
        !mismatchStatus.includes('验证通过') && mismatchStatus.includes('v3') && mismatchStatus.includes('v2') && staleModelChipCount === 0,
        `status="${mismatchStatus}" staleChips=${staleModelChipCount}`);

      // (A2) Authoritative verification='failed' with probe.reachable=true & reason='ok' -> MUST report test_failed (0 false verified), Retry = 0 writes + 1 test!
      await page.getByTestId('hub-provider-new').click();
      await page.getByTestId('hub-provider-preset-kimi').click();
      await page.getByTestId('hub-provider-field-key').fill('TEST-ONLY-r1-kimi');
      await page.evaluate(() => { window.__f6207.testMode = 'failed_but_reachable'; });
      await page.getByTestId('hub-provider-save-and-test').click();
      await page.waitForFunction(() => (document.querySelector('[data-testid="hub-provider-save-test-status"]')?.textContent || '').includes('测试未通过'), null, { timeout: 8000 });
      const failReachStatus = await page.getByTestId('hub-provider-save-test-status').innerText();
      ck('R1-1b authoritative verification=failed overrides reachable=true/reason=ok (0 false verified)',
        !failReachStatus.includes('验证通过') && failReachStatus.includes('测试未通过') && failReachStatus.includes('Hub rejected verification'),
        `status="${failReachStatus}"`);

      // Retry Test executes 0 writes + 1 test and succeeds when Hub returns verified on matching revision
      const preRetryCounts = await page.evaluate(() => ({ writes: window.__f6207.writes.length, tests: window.__f6207.tests.length }));
      await page.evaluate(() => { window.__f6207.testMode = 'verified'; });
      await page.getByTestId('hub-provider-retry-test').click();
      await page.waitForFunction(() => (document.querySelector('[data-testid="hub-provider-save-test-status"]')?.textContent || '').includes('验证通过'), null, { timeout: 8000 });
      const postRetryCounts = await page.evaluate(() => ({ writes: window.__f6207.writes.length, tests: window.__f6207.tests.length }));
      ck('R1-1b retry after failed-but-reachable executes 0 writes + 1 test and verifies cleanly',
        postRetryCounts.writes === preRetryCounts.writes && postRetryCounts.tests === preRetryCounts.tests + 1,
        JSON.stringify({ preRetryCounts, postRetryCounts }));

      // (A3) Editing baseUrl after verified immediately clears stale verified banner
      await page.getByTestId('hub-provider-advanced-toggle').click();
      await page.getByTestId('hub-provider-field-baseUrl').fill('https://other-gateway.example.test/v1');
      await page.waitForTimeout(80);
      const staleBannerAfterEdit = await page.getByTestId('hub-provider-save-test-status').count();
      const reauthVisibleAfterEdit = await page.getByTestId('hub-provider-endpoint-reauth').count();
      ck('R1-1c editing baseUrl after verified clears stale verified/retry banner immediately and requires fresh credential',
        staleBannerAfterEdit === 0 && reauthVisibleAfterEdit === 1,
        `statusCount=${staleBannerAfterEdit} reauthCount=${reauthVisibleAfterEdit}`);

      // (B1) save_unconfirmed: edit committed on Hub but HTTP receipt dropped (502) -> write locked across preset/custom/same-edit bypass attempts + repeat clicks + refresh = 1 write, 0 tests -> reconcile syncs baseline + offers test
      await page.getByTestId('hub-provider-edit-kimi').click();
      await page.getByTestId('hub-provider-advanced-toggle').click();
      await page.getByTestId('hub-provider-field-label').fill('Kimi Edited Drop');
      await page.evaluate(() => {
        window.__f6207.writes = [];
        window.__f6207.tests = [];
        window.__f6207.saveMode = 'committed_but_dropped';
      });
      await page.getByTestId('hub-provider-save-and-test').click();
      await page.waitForFunction(() => (document.querySelector('[data-testid="hub-provider-save-test-status"]')?.textContent || '').includes('保存待确认'), null, { timeout: 8000 });
      const dropLockAttrs = {
        presetCustom: await page.getByTestId('hub-provider-preset-custom').getAttribute('aria-disabled'),
        presetKimi: await page.getByTestId('hub-provider-preset-kimi').getAttribute('aria-disabled'),
        editKimi: await page.getByTestId('hub-provider-edit-kimi').getAttribute('aria-disabled'),
        newBtn: await page.getByTestId('hub-provider-new').getAttribute('aria-disabled'),
        saveAndTest: await page.getByTestId('hub-provider-save-and-test').getAttribute('aria-disabled'),
        saveOnly: await page.getByTestId('hub-provider-save').getAttribute('aria-disabled'),
      };
      // Attempt every bypass path (#88617): click Custom, re-select Kimi preset, try same-item left-card Edit, then click both Save buttons
      await page.getByTestId('hub-provider-preset-custom').click({ force: true }).catch(() => {});
      await page.getByTestId('hub-provider-preset-kimi').click({ force: true }).catch(() => {});
      await page.getByTestId('hub-provider-edit-kimi').click({ force: true }).catch(() => {});
      await page.getByTestId('hub-provider-save-and-test').click({ force: true }).catch(() => {});
      await page.getByTestId('hub-provider-save').click({ force: true }).catch(() => {});
      await page.waitForTimeout(80);
      const dropLockStillActive = {
        saveAndTest: await page.getByTestId('hub-provider-save-and-test').getAttribute('aria-disabled'),
        saveOnly: await page.getByTestId('hub-provider-save').getAttribute('aria-disabled'),
        status: await page.getByTestId('hub-provider-save-test-status').innerText(),
        counts: await page.evaluate(() => ({ writes: window.__f6207.writes.length, tests: window.__f6207.tests.length })),
      };
      ck('R1-2a #88617 save_unconfirmed write lock cannot be cleared by Custom/same-preset/same-item-edit clicks (remains 1 write, 0 tests)',
        dropLockAttrs.presetCustom === 'true'
          && dropLockAttrs.presetKimi === 'true'
          && dropLockAttrs.editKimi === 'true'
          && dropLockAttrs.newBtn === 'true'
          && dropLockAttrs.saveAndTest === 'true'
          && dropLockAttrs.saveOnly === 'true'
          && dropLockStillActive.saveAndTest === 'true'
          && dropLockStillActive.saveOnly === 'true'
          && dropLockStillActive.status.includes('保存待确认')
          && dropLockStillActive.counts.writes === 1
          && dropLockStillActive.counts.tests === 0,
        JSON.stringify({ dropLockAttrs, dropLockStillActive }));

      await page.getByTestId('hub-provider-unconfirmed-refresh').click();
      await page.waitForFunction(() => (document.querySelector('[data-testid="hub-provider-save-test-status"]')?.textContent || '').includes('已核对：配置已保存到 Hub'), null, { timeout: 8000 });
      const dropCounts = await page.evaluate(() => ({ writes: window.__f6207.writes.length, tests: window.__f6207.tests.length }));
      const recCommittedText = await page.getByTestId('hub-provider-save-test-status').innerText();
      const saveReenabledAfterReconcile = await page.getByTestId('hub-provider-save-and-test').getAttribute('aria-disabled');
      ck('R1-2a save_unconfirmed (committed but dropped): reconcile completes with 1 write + 0 tests, synced to v2 and re-enables save',
        dropCounts.writes === 1
          && dropCounts.tests === 0
          && recCommittedText.includes('v2')
          && saveReenabledAfterReconcile !== 'true',
        JSON.stringify({ dropCounts, recCommittedText, saveReenabledAfterReconcile }));

      // Optional test after committed reconcile executes 0 writes + 1 test and binds v2 diagnostic & v2 discovered models!
      await page.getByTestId('hub-provider-retry-test').click();
      await page.waitForFunction(() => (document.querySelector('[data-testid="hub-provider-save-test-status"]')?.textContent || '').includes('验证通过'), null, { timeout: 8000 });
      const afterDropTest = await page.evaluate(() => ({ writes: window.__f6207.writes.length, tests: window.__f6207.tests.length }));
      const v2CardResultCount = await page.getByTestId('hub-provider-test-result-kimi').count();
      const v2CardChipCount = await page.getByTestId('hub-provider-card-discovered-model-kimi-kimi-k2-0905-preview').count();
      const v2FormChipCount = await page.getByTestId('hub-provider-discovered-model-kimi-k2-0905-preview').count();
      ck('R1-2a testing reconciled Kimi v2 runs 0 extra writes + 1 test and binds v2 diagnostic & discovered models',
        afterDropTest.writes === 1 && afterDropTest.tests === 1
          && v2CardResultCount === 1 && v2CardChipCount === 1 && v2FormChipCount === 1,
        JSON.stringify({ afterDropTest, v2CardResultCount, v2CardChipCount, v2FormChipCount }));

      // (B2) save_unconfirmed: 409 concurrent revision conflict (v2 verified -> remote v3 not_checked with changed models)
      //      -> preset/custom/same-edit/save clicks MUST stay blocked (1 write, 0 tests, 0 silent overwrite)
      //      -> reconcile & explicit Load Remote Version MUST evict stale v2 diagnostic & v2 discovered chips from BOTH card & form
      //      -> only independent v3 test populates v3 diagnostic & v3 discovered chips!
      await page.getByTestId('hub-provider-edit-kimi').click();
      await page.getByTestId('hub-provider-field-label').fill('Kimi Stale Local Edit');
      await page.evaluate(() => {
        window.__f6207.writes = [];
        window.__f6207.tests = [];
        window.__f6207.saveMode = 'conflict_409';
      });
      await page.getByTestId('hub-provider-save').click();
      await page.waitForFunction(() => (document.querySelector('[data-testid="hub-provider-save-test-status"]')?.textContent || '').includes('保存待确认'), null, { timeout: 8000 });
      // Bypass attempts before reconcile (#88617): Custom, original preset, same-item Edit, both Save buttons
      await page.getByTestId('hub-provider-preset-custom').click({ force: true }).catch(() => {});
      await page.getByTestId('hub-provider-preset-kimi').click({ force: true }).catch(() => {});
      await page.getByTestId('hub-provider-edit-kimi').click({ force: true }).catch(() => {});
      await page.getByTestId('hub-provider-save-and-test').click({ force: true }).catch(() => {});
      await page.getByTestId('hub-provider-save').click({ force: true }).catch(() => {});
      await page.waitForTimeout(80);
      const conflictPreReconcileCounts = await page.evaluate(() => ({ writes: window.__f6207.writes.length, tests: window.__f6207.tests.length }));
      const conflictPreReconcileLocked = await page.getByTestId('hub-provider-save').getAttribute('aria-disabled');
      ck('R1-2b #88617 409 save_unconfirmed cannot be unlocked by Custom/preset/same-edit clicks (1 write, 0 tests)',
        conflictPreReconcileLocked === 'true' && conflictPreReconcileCounts.writes === 1 && conflictPreReconcileCounts.tests === 0,
        JSON.stringify({ conflictPreReconcileLocked, conflictPreReconcileCounts }));

      await page.getByTestId('hub-provider-unconfirmed-refresh').click();
      await page.waitForFunction(() => (document.querySelector('[data-testid="hub-provider-save-test-status"]')?.textContent || '').includes('版本冲突'), null, { timeout: 8000 });
      // Bypass attempts during conflict state MUST still stay locked (0 silent overwrite)
      await page.getByTestId('hub-provider-preset-custom').click({ force: true }).catch(() => {});
      await page.getByTestId('hub-provider-preset-kimi').click({ force: true }).catch(() => {});
      await page.getByTestId('hub-provider-edit-kimi').click({ force: true }).catch(() => {});
      await page.getByTestId('hub-provider-save-and-test').click({ force: true }).catch(() => {});
      await page.getByTestId('hub-provider-save').click({ force: true }).catch(() => {});
      const stillBlockedOnConflict = await page.getByTestId('hub-provider-save').getAttribute('aria-disabled');
      const conflictCountsBeforeLoad = await page.evaluate(() => ({ writes: window.__f6207.writes.length, tests: window.__f6207.tests.length }));
      // Immediately after reconcile moves catalog to v3 (not_checked), stale v2 diagnostic & discovered chips MUST be gone from BOTH card & form!
      const v3BadgeAfterReconcile = await page.getByTestId('hub-provider-verification-kimi').innerText();
      const staleCardResultAfterReconcile = await page.getByTestId('hub-provider-test-result-kimi').count();
      const staleCardDiscoveredAfterReconcile = await page.getByTestId('hub-provider-card-discovered-kimi').count();
      const staleFormDiscoveredAfterReconcile = await page.getByTestId('hub-provider-discovered-models').count();
      ck('R1-2b #88617 reconcile to not_checked v3 immediately evicts stale v2 diagnostic & discovered chips from both card & form',
        v3BadgeAfterReconcile.includes('未验证') && !v3BadgeAfterReconcile.includes('已验证')
          && staleCardResultAfterReconcile === 0
          && staleCardDiscoveredAfterReconcile === 0
          && staleFormDiscoveredAfterReconcile === 0,
        JSON.stringify({ v3BadgeAfterReconcile, staleCardResultAfterReconcile, staleCardDiscoveredAfterReconcile, staleFormDiscoveredAfterReconcile }));

      await page.getByTestId('hub-provider-load-remote-conflict').click();
      await page.waitForTimeout(100);
      const loadedRemoteLabel = await page.getByTestId('hub-provider-field-label').inputValue();
      const loadedRemoteModels = await page.getByTestId('hub-provider-field-models').inputValue();
      const conflictCountsAfterLoad = await page.evaluate(() => ({ writes: window.__f6207.writes.length, tests: window.__f6207.tests.length }));
      const staleCardResultAfterLoad = await page.getByTestId('hub-provider-test-result-kimi').count();
      const staleCardDiscoveredAfterLoad = await page.getByTestId('hub-provider-card-discovered-kimi').count();
      const staleFormDiscoveredAfterLoad = await page.getByTestId('hub-provider-discovered-models').count();
      ck('R1-2b save_unconfirmed (409 conflict): write stays locked across bypass/refresh (1 write, 0 tests, 0 silent overwrite) and explicit Load Remote Version loads v3 with 0 stale v2 diagnostics/chips',
        stillBlockedOnConflict === 'true'
          && conflictCountsBeforeLoad.writes === 1 && conflictCountsBeforeLoad.tests === 0
          && conflictCountsAfterLoad.writes === 1 && conflictCountsAfterLoad.tests === 0
          && loadedRemoteLabel.includes('远端并发更新')
          && loadedRemoteModels.includes('remote-concurrent-model')
          && staleCardResultAfterLoad === 0
          && staleCardDiscoveredAfterLoad === 0
          && staleFormDiscoveredAfterLoad === 0,
        JSON.stringify({ stillBlockedOnConflict, conflictCountsBeforeLoad, conflictCountsAfterLoad, loadedRemoteLabel, loadedRemoteModels, staleCardResultAfterLoad, staleCardDiscoveredAfterLoad, staleFormDiscoveredAfterLoad }));

      // Independent test on v3 populates ONLY v3 diagnostic & v3 discovered-model chips (never old v2 chips)
      await page.evaluate(() => {
        window.__f6207.testMode = 'verified';
        window.__f6207.discoveredModelsOverride = ['remote-concurrent-model', 'kimi-v3-only-model'];
      });
      await page.getByTestId('hub-provider-test-kimi').click();
      await page.waitForFunction(() => Boolean(document.querySelector('[data-testid="hub-provider-card-discovered-model-kimi-kimi-v3-only-model"]')), null, { timeout: 8000 });
      const v3TestCounts = await page.evaluate(() => ({ writes: window.__f6207.writes.length, tests: window.__f6207.tests.length }));
      const v3CardResult = await page.getByTestId('hub-provider-test-result-kimi').count();
      const v3CardNewChip = await page.getByTestId('hub-provider-card-discovered-model-kimi-kimi-v3-only-model').count();
      const v3CardOldV2Chip = await page.getByTestId('hub-provider-card-discovered-model-kimi-kimi-k2-0905-preview').count();
      const v3FormNewChip = await page.getByTestId('hub-provider-discovered-model-kimi-v3-only-model').count();
      const v3FormOldV2Chip = await page.getByTestId('hub-provider-discovered-model-kimi-k2-0905-preview').count();
      await page.evaluate(() => { window.__f6207.discoveredModelsOverride = null; });
      ck('R1-2b #88617 independent v3 test displays only v3 diagnostic & v3 discovered chips in both card & form (0 old v2 chips)',
        v3TestCounts.writes === 1 && v3TestCounts.tests === 1
          && v3CardResult === 1 && v3CardNewChip === 1 && v3CardOldV2Chip === 0
          && v3FormNewChip === 1 && v3FormOldV2Chip === 0,
        JSON.stringify({ v3TestCounts, v3CardResult, v3CardNewChip, v3CardOldV2Chip, v3FormNewChip, v3FormOldV2Chip }));

      // (C) Discovered-model chips at 1280×900: left card + expanded form >= 44×44, 0 overlaps, edge click, 2px focus ring
      await page.evaluate(() => { window.__f6207.saveMode = 'ok'; window.__f6207.testMode = 'verified'; });
      await page.getByTestId('hub-provider-new').click();
      await page.getByTestId('hub-provider-preset-openai').click();
      await page.getByTestId('hub-provider-field-key').fill('TEST-ONLY-openai-chips');
      await page.getByTestId('hub-provider-save-and-test').click();
      await page.waitForFunction(() => (document.querySelector('[data-testid="hub-provider-save-test-status"]')?.textContent || '').includes('验证通过'), null, { timeout: 8000 });
      await page.getByTestId('hub-provider-advanced-toggle').click();
      await page.getByTestId('hub-provider-discovered-models').waitFor();

      const measureChips = async (containerTestId, chipPrefix) => page.evaluate(([cid, prefix]) => {
        const container = document.querySelector(`[data-testid="${cid}"]`);
        const els = [...(container?.querySelectorAll(`[data-testid^="${prefix}"]`) || [])];
        const rects = els.map(el => {
          const r = el.getBoundingClientRect();
          return { tid: el.getAttribute('data-testid'), x: r.left, y: r.top, w: Math.round(r.width), h: Math.round(r.height) };
        });
        const tooSmall = rects.filter(r => r.w < 44 || r.h < 44);
        const overlaps = [];
        for (let i = 0; i < rects.length; i += 1) {
          for (let j = i + 1; j < rects.length; j += 1) {
            const a = rects[i], b = rects[j];
            const ox = Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x);
            const oy = Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y);
            if (ox > 1 && oy > 1) overlaps.push([a.tid, b.tid, Math.round(ox), Math.round(oy)]);
          }
        }
        return { count: rects.length, minW: Math.min(...rects.map(r => r.w)), minH: Math.min(...rects.map(r => r.h)), tooSmall, overlaps };
      }, [containerTestId, chipPrefix]);

      const cardChips1280 = await measureChips('hub-provider-card-discovered-openai', 'hub-provider-card-discovered-model-openai-');
      const formChips1280 = await measureChips('hub-provider-discovered-models', 'hub-provider-discovered-model-');
      ck('R1-3 1280px left-card discovered-model chips >= 44x44 with 0 overlaps',
        cardChips1280.count === 4 && cardChips1280.tooSmall.length === 0 && cardChips1280.overlaps.length === 0,
        JSON.stringify(cardChips1280));
      ck('R1-3 1280px expanded-form discovered-model chips >= 44x44 with 0 overlaps',
        formChips1280.count === 4 && formChips1280.tooSmall.length === 0 && formChips1280.overlaps.length === 0,
        JSON.stringify(formChips1280));

      await assertDiscoveredChipInteractions(page, '1280px', 'openai', 'o4-mini');

      ck('R1-1/2/3 1280px zero page errors', pageErrors.length === 0);
    } finally {
      await ctx.close();
    }
  }

  // R1-3 at 390×844 phone viewport: verify BOTH left-card & expanded-form discovered chips >= 44×44 with 0 overlaps, real edge clicks & 2px focus ring
  {
    const { ctx, page, pageErrors } = await openProviderPage({ width: 390, height: 844 }, makeFixture({ themeStyle: 'warm-glow', themeMode: 'light' }));
    try {
      await page.getByTestId('hub-provider-preset-openai').click();
      await page.getByTestId('hub-provider-field-key').fill('TEST-ONLY-phone-chips');
      await page.getByTestId('hub-provider-save-and-test').click();
      await page.waitForFunction(() => (document.querySelector('[data-testid="hub-provider-save-test-status"]')?.textContent || '').includes('验证通过'), null, { timeout: 8000 });
      await page.getByTestId('hub-provider-advanced-toggle').click();
      await page.getByTestId('hub-provider-discovered-models').waitFor();

      const phoneChips = await page.evaluate(() => {
        const inspect = (cid, prefix) => {
          const container = document.querySelector(`[data-testid="${cid}"]`);
          const els = [...(container?.querySelectorAll(`[data-testid^="${prefix}"]`) || [])];
          const rects = els.map(el => {
            const r = el.getBoundingClientRect();
            return { tid: el.getAttribute('data-testid'), x: r.left, y: r.top, w: Math.round(r.width), h: Math.round(r.height) };
          });
          const tooSmall = rects.filter(r => r.w < 44 || r.h < 44);
          const overlaps = [];
          for (let i = 0; i < rects.length; i += 1) {
            for (let j = i + 1; j < rects.length; j += 1) {
              const a = rects[i], b = rects[j];
              const ox = Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x);
              const oy = Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y);
              if (ox > 1 && oy > 1) overlaps.push([a.tid, b.tid, Math.round(ox), Math.round(oy)]);
            }
          }
          return { count: rects.length, tooSmall, overlaps };
        };
        return {
          form: inspect('hub-provider-discovered-models', 'hub-provider-discovered-model-'),
          card: inspect('hub-provider-card-discovered-openai', 'hub-provider-card-discovered-model-openai-'),
          overflowX: document.documentElement.scrollWidth - window.innerWidth,
        };
      });
      ck('R1-3 390px phone both form & card discovered-model chips >= 44x44, 0 overlaps, 0 overflow',
        phoneChips.form.count === 4 && phoneChips.form.tooSmall.length === 0 && phoneChips.form.overlaps.length === 0
          && phoneChips.card.count === 4 && phoneChips.card.tooSmall.length === 0 && phoneChips.card.overlaps.length === 0
          && phoneChips.overflowX <= 0,
        JSON.stringify(phoneChips));

      await assertDiscoveredChipInteractions(page, '390px phone', 'openai', 'o4-mini');
      ck('R1-3 390px phone zero page errors', pageErrors.length === 0);
    } finally {
      await ctx.close();
    }
  }

  ck(`Total captured sanitized HD PNGs >= 18`, savedShots.length >= 18, `count=${savedShots.length}`);
  interactionSummary.shots = savedShots;
  writeFileSync(join(OUT, 'contrast-10themes.json'), `${JSON.stringify(interactionSummary.tenThemeContrast, null, 2)}\n`);
  writeFileSync(join(OUT, 'summary.json'), `${JSON.stringify({ passed, shotsCount: savedShots.length, ...interactionSummary }, null, 2)}\n`);
  console.log(`\nPASS #6207 Hub Provider preset minimal drive: ${passed} assertions, ${savedShots.length} PNGs, 10 themes contrast verified`);
} finally {
  await browser.close();
  web.close();
}
