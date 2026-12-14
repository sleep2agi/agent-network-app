// #6159 Mounted production ChatScreen + ComposerVariantPicker + ComposerModelPalette.
// Synthetic layout-sweep IPC fixture only: no real Hub, daemon, account, or native runtime.
// Covers all 5 DoD criteria from #88021 on both 390x844 (mobile) and 1280x900 (desktop),
// writing all required PNGs directly to process.env.OUT so CI drives-shard-* packs them.
import assert from 'node:assert/strict';
import { mkdirSync } from 'node:fs';
import { serveExport, initScript, ANDROID_UA } from '../test-layout-sweep/harness.mjs';

const { chromium } = await import(process.env.PLAYWRIGHT_MODULE || 'playwright');
const OUT = process.env.OUT || process.env.SHOT_DIR || '';
if (OUT) mkdirSync(OUT, { recursive: true });

const web = await serveExport(process.env.WEB_DIR);
const browser = await chromium.launch({ headless: true, executablePath: process.env.CHROMIUM_PATH, args: ['--no-sandbox'] });

let checks = 0;
const ck = (name, ok, extra = '') => {
  assert.ok(ok, `${name}${extra ? ` (${extra})` : ''}`);
  checks += 1;
  console.log(`PASS ${name}${extra ? ` (${extra})` : ''}`);
};
const shot = async (page, filename) => {
  if (!OUT) return;
  await page.screenshot({ path: `${OUT}/${filename}` });
  console.log(`SHOT ${filename}`);
};

function fixtureScript() {
  // Build an 81-model catalog matching real OpenCode V2 scale (DoD #3).
  const catalog81 = [
    { providerId: 'openai', id: 'gpt-6.3-astra', variants: ['none', 'low', 'medium', 'high', 'xhigh', 'max'] },
    { providerId: 'openai', id: 'gpt-6.3-mini', variants: ['none', 'low', 'medium', 'high'] },
    { providerId: 'anthropic', id: 'claude-sonnet-4.5', variants: ['low', 'medium', 'high'] },
    { providerId: 'deepseek', id: 'deepseek-v4-flash', variants: ['none', 'high'] },
  ];
  for (let i = 1; i <= 77; i += 1) {
    const providerId = i % 3 === 0 ? 'openai' : i % 3 === 1 ? 'anthropic' : 'deepseek';
    catalog81.push({ providerId, id: `model-${String(i).padStart(2, '0')}`, variants: ['low', 'medium', 'high'] });
  }
  const catalogKeys = catalog81.map(m => `${m.providerId}/${m.id}`);
  const catalogVariants = [
    'openai/gpt-6.3-astra=none,low,medium,high,xhigh,max',
    'deepseek/deepseek-v4-flash=none,high',
    'anthropic/claude-sonnet-4.5=low,medium',
  ];

  const makeNode = (alias, id, extra = {}) => ({
    alias,
    node_id: id,
    network_id: 'net-sweep',
    runtime: 'opencode-sdk',
    opencode_generation: 'v2',
    lifecycle_daemon_node_id: 'n_fixture_daemon',
    status: 'idle',
    version: '2.5.0-preview.321',
    config_revision: 1,
    config_update_capable: true,
    opencode_variant_config_capable: true,
    opencode_catalog: catalogKeys,
    opencode_catalog_variants: catalogVariants,
    model: 'openai/gpt-6.3-astra',
    model_effective: 'openai/gpt-6.3-astra',
    modelVariant: null,
    ...extra,
  });

  window.__vNodes = {
    Dash: makeNode('通信Dash欧', 'n_dash'),
    B: makeNode('通信B', 'n_B', { modelVariant: 'low' }),
    Missing: makeNode('通信缺档', 'n_missing', (() => {
      const o = { modelVariant: undefined };
      delete o.modelVariant;
      return o;
    })()),
    Unavail: makeNode('通信旧版', 'n_unavail', {
      opencode_generation: 'v1',
      opencode_variant_config_capable: false,
      opencode_catalog_variants: [],
      modelVariant: undefined,
    }),
    Agy: {
      alias: '通信鸽AGY',
      node_id: 'n_agy',
      network_id: 'net-sweep',
      runtime: 'antigravity-acp',
      status: 'idle',
      version: '2.5.0-preview.321',
      config_revision: 1,
      config_update_capable: true,
      agy_hot_model_capable: true,
      agy_models: [
        'gemini-4-neon-xhigh',
        'gemini-4-neon-high',
        'gemini-4-neon-medium',
        'gemini-4-carbon-xhigh',
        'gemini-4-carbon-high',
        'gemini-4-argon-high',
        'claude-opus-5-5-high',
        'claude-sonnet-5-5-high',
        'gemini-3.8-flash-high',
        'gemini-pro-orchestrator',
      ],
      model: 'gemini-4-neon-xhigh',
      model_effective: 'gemini-4-neon-xhigh',
    },
    Grok: {
      alias: '通信GrokACP',
      node_id: 'n_grok',
      network_id: 'net-sweep',
      runtime: 'grok-build-acp',
      status: 'idle',
      version: '2.5.0-preview.321',
      config_revision: 1,
      config_update_capable: true,
      model: 'grok-3-fast',
      model_effective: 'grok-3-fast',
      last_update: { update_id: 'u_prev_A', status: 'applied', terminal: true, requested_model: 'grok-3-fast' },
    },
  };
  delete window.__vNodes.Missing.modelVariant;
  delete window.__vNodes.Unavail.modelVariant;

  window.__vMode = 'applied'; // applied | failure | ack-only | wrong-id | nonterminal | http-502-accepted | http-502-accepted-delayed
  window.__vConfirmDelayMs = 0;
  window.__vConfirmReadyAt = 0;
  window.__vPendingApply = null;
  window.__vConfigFailOnce = false;
  window.__vWrites = [];
  window.__vConfigReads = 0;
  window.__vNodeListReads = 0;
  window.__vSingleNodeReads = 0;
  window.__vCatalogReads = 0;

  const mcp = value => ({ jsonrpc: '2.0', id: 1, result: { content: [{ type: 'text', text: JSON.stringify(value) }] } });

  window.__routeOverride = (url, body) => {
    if (url.pathname === '/api/status') {
      return {
        ok: true,
        sessions: Object.values(window.__vNodes).map(n => ({
          alias: n.alias,
          node_id: n.node_id,
          network_id: n.network_id,
          runtime: n.runtime,
          opencode_generation: n.opencode_generation,
          status: 'idle',
          model: n.model_effective,
          version: n.version,
        })),
      };
    }
    if (url.pathname === '/api/nodes') {
      if (url.searchParams.get('node_id') || url.searchParams.get('alias')) {
        window.__vSingleNodeReads += 1;
      } else if (url.searchParams.get('light') !== '1') {
        window.__vNodeListReads += 1;
      }
      return { ok: true, nodes: Object.values(window.__vNodes) };
    }
    const cfgMatch = /^\/api\/nodes\/(n_[^/]+)\/config$/.exec(url.pathname);
    if (cfgMatch) {
      window.__vConfigReads += 1;
      if (window.__vConfigFailOnce) {
        window.__vConfigFailOnce = false;
        return { __status: 500, error: 'synthetic_config_read_error' };
      }
      const n = Object.values(window.__vNodes).find(x => x.node_id === cfgMatch[1]);
      if (!n) return null;
      // Apply delayed confirmation once delay window has elapsed.
      if (window.__vPendingApply && window.__vPendingApply.node_id === n.node_id && Date.now() >= window.__vConfirmReadyAt) {
        const p = window.__vPendingApply;
        window.__vPendingApply = null;
        if (p.mode === 'applied') {
          if (p.model) {
            n.model = p.model;
            n.model_effective = p.model;
          }
          if ('variant' in p) n.modelVariant = p.variant;
          n.last_update = { update_id: p.update_id, status: 'applied', terminal: true, requested_model: n.model_effective };
        }
      }
      return { ...n };
    }
    if (url.pathname !== '/mcp') return undefined;
    const { name, arguments: args } = JSON.parse(body).params;
    if (name === 'read_opencode_catalog') {
      window.__vCatalogReads += 1;
      return mcp({ ok: true, request_id: 'fixture_catalog_81' });
    }
    if (name === 'get_opencode_catalog') {
      return mcp({
        ok: true,
        status: 'ready',
        snapshot: {
          providers: [
            { id: 'openai', activation: 'enabled' },
            { id: 'anthropic', activation: 'enabled' },
            { id: 'deepseek', activation: 'enabled' },
          ],
          models: catalog81,
        },
      });
    }
    if (name === 'update_node_config') {
      window.__vWrites.push(args);
      const n = Object.values(window.__vNodes).find(x => x.node_id === args.node_id);
      const update_id = `u_${window.__vWrites.length}`;
      if (window.__vMode === 'failure') {
        return mcp({ ok: false, error: 'synthetic_refusal' });
      }
      if (window.__vMode === 'http-502-accepted') {
        // Hub genuinely accepted & applied, but response was lost via HTTP 502 Bad Gateway.
        n.config_revision += 1;
        if (args.patch.model) {
          n.model = args.patch.model;
          n.model_effective = args.patch.model;
        }
        if ('modelVariant' in args.patch) {
          n.modelVariant = args.patch.modelVariant;
        }
        n.last_update = { update_id, status: 'applied', terminal: true, requested_model: n.model_effective };
        return { __status: 502, error: 'Bad Gateway' };
      }
      if (window.__vMode === 'http-502-accepted-delayed') {
        // Hub received the request, response dropped with HTTP 502, and node hasn't reported new state yet.
        return { __status: 502, error: 'Bad Gateway' };
      }
      if (window.__vMode === 'acp-restart-stale-id' && args.patch.model) {
        // #88053：非 AGY ACP restart 提交请求 B 后，config_revision 递增且 config.model 已写目标值 B，
        // 但 last_update 仍是旧请求 A 且 model_effective 仍为旧模型，绝不可提前解锁！
        n.config_revision += 1;
        n.model = args.patch.model;
        window.__vLastGrokUpdateId = update_id;
        return mcp({ ok: true, update_id, apply_mode: 'restart' });
      }
      if (window.__vMode === 'model-ack-old-readback' && args.patch.model) {
        // #88051：OpenCode V2 提交已受理（返回 ACK + update_id），但 model_effective 持续保持旧值超出短轮询窗口。
        n.config_revision += 1;
        n.model = args.patch.model;
        n.last_update = { update_id, status: 'applied', terminal: true, requested_model: args.patch.model };
        return mcp({ ok: true, update_id, apply_mode: 'hot' });
      }
      n.config_revision += 1;
      if (args.patch.model) {
        if (window.__vConfirmDelayMs > 0) {
          n.last_update = { update_id, status: 'pending', terminal: false, requested_model: args.patch.model };
          window.__vConfirmReadyAt = Date.now() + window.__vConfirmDelayMs;
          window.__vPendingApply = { node_id: n.node_id, update_id, model: args.patch.model, mode: 'applied' };
          return mcp({ ok: true, update_id, apply_mode: 'hot' });
        }
        n.model = args.patch.model;
        n.model_effective = args.patch.model;
        n.last_update = { update_id, status: 'applied', terminal: true, requested_model: args.patch.model };
        return mcp({ ok: true, update_id, apply_mode: 'hot' });
      }
      const nextVar = args.patch.modelVariant;
      if (window.__vMode === 'wrong-id') {
        n.last_update = { update_id: 'unrelated_id', status: 'applied', terminal: true, requested_model: n.model_effective };
        return mcp({ ok: true, update_id, apply_mode: 'hot' });
      }
      if (window.__vMode === 'nonterminal') {
        n.last_update = { update_id, status: 'pending', terminal: false, requested_model: n.model_effective };
        return mcp({ ok: true, update_id, apply_mode: 'hot' });
      }
      if (window.__vMode === 'ack-only') {
        // ACK applied, but node has not echoed back modelVariant yet (stays null until late receipt).
        n.last_update = { update_id, status: 'applied', terminal: true, requested_model: n.model_effective };
        return mcp({ ok: true, update_id, apply_mode: 'hot' });
      }
      if (window.__vConfirmDelayMs > 0) {
        n.last_update = { update_id, status: 'pending', terminal: false, requested_model: n.model_effective };
        window.__vConfirmReadyAt = Date.now() + window.__vConfirmDelayMs;
        window.__vPendingApply = { node_id: n.node_id, update_id, variant: nextVar, mode: 'applied' };
        return mcp({ ok: true, update_id, apply_mode: 'hot' });
      }
      n.modelVariant = nextVar;
      n.last_update = { update_id, status: 'applied', terminal: true, requested_model: n.model_effective };
      return mcp({ ok: true, update_id, apply_mode: 'hot' });
    }
    return undefined;
  };

  // Optional hold hook for late out-of-order config response check (DoD #1).
  const ipc = window.__TAURI_INTERNALS__.invoke;
  const urls = new Map();
  window.__TAURI_INTERNALS__.invoke = async (cmd, args) => {
    const out = await ipc(cmd, args);
    if (cmd === 'plugin:http|fetch') urls.set(out, args.clientConfig.url);
    if (cmd === 'plugin:http|fetch_send' && window.__holdConfig && /\/nodes\/n_dash\/config(?:\?|$)/.test(urls.get(args.rid) || '')) {
      window.__holdConfig = false;
      await new Promise(resolve => { window.__releaseConfig = resolve; });
    }
    return out;
  };
}

async function openChat({ mobile, alias = '通信Dash欧', reducedMotion = 'no-preference' }) {
  const viewport = mobile ? { width: 390, height: 844 } : { width: 1280, height: 900 };
  const ctx = await browser.newContext({
    viewport,
    deviceScaleFactor: 1,
    locale: 'zh-CN',
    colorScheme: 'light',
    reducedMotion,
    ...(mobile ? { userAgent: ANDROID_UA } : {}),
  });
  const page = await ctx.newPage();
  const errors = [];
  page.on('pageerror', e => errors.push(String(e)));
  await page.addInitScript(initScript, { theme: 'light' });
  await page.addInitScript(fixtureScript);
  await page.goto(`${web.url}?safeAreaSim=0,0,0,0`);
  await page.waitForFunction(() => !!window.__anetLayoutSweep, null, { timeout: 20000 });
  await page.evaluate(a => window.__anetLayoutSweep.setScreen({ name: 'chat', alias: a }), alias);
  await page.getByTestId('composer-model-entry').waitFor({ timeout: 15000 });
  return { ctx, page, errors, viewport };
}

const modelText = page => page.locator('[data-testid="composer-model"]').innerText();
const variantText = page => page.locator('[data-testid="composer-variant"]').innerText();
const activeFocusInfo = page => page.evaluate(() => {
  const el = document.activeElement;
  return { tag: el?.tagName || 'NONE', testid: el?.getAttribute?.('data-testid') || null };
});

try {
  // =========================================================================
  // 1) MOBILE 390x844 — DoD #1, #2, #3, #4 (1.5s delay, refusal, focus log, 81 models)
  // =========================================================================
  {
    const { ctx, page, errors } = await openChat({ mobile: true });
    // DoD #1: Without opening any panel, first paint reads real config & shows short model + 思考 · 默认.
    await page.waitForFunction(() => (document.querySelector('[data-testid="composer-variant"]')?.textContent || '').trim() === '思考 · 默认', null, { timeout: 10000 });
    ck('390 first-paint shows short model gpt-6.3-astra without openai/ prefix', (await modelText(page)).trim() === 'gpt-6.3-astra', await modelText(page));
    ck('390 first-paint model a11y preserves full openai/gpt-6.3-astra ID',
      ((await page.getByTestId('composer-model-entry').getAttribute('aria-label')) || '').includes('openai/gpt-6.3-astra'));
    ck('390 first-paint immediately shows 思考 · 默认 without opening panel', (await variantText(page)).trim() === '思考 · 默认', await variantText(page));
    ck('390 first-paint does NOT preload 81-model daemon catalog', await page.evaluate(() => window.__vCatalogReads === 0));

    // DoD #2: Layout, touch targets >=44x44, no overlap with voice/input row, zero horizontal overflow.
    const geom390 = await page.evaluate(() => {
      const m = document.querySelector('[data-testid="composer-model-entry"]')?.getBoundingClientRect();
      const v = document.querySelector('[data-testid="composer-variant-entry"]')?.getBoundingClientRect();
      const inputRow = document.querySelector('[data-testid="composer-model-row"]')?.nextElementSibling;
      const inputCtrl = inputRow?.querySelector('textarea, [role="button"], button')?.getBoundingClientRect();
      return {
        m: m ? { x: m.x, y: m.y, w: m.width, h: m.height, right: m.right, bottom: m.bottom } : null,
        v: v ? { x: v.x, y: v.y, w: v.width, h: v.height, right: v.right, bottom: v.bottom } : null,
        inputCtrlTop: inputCtrl ? inputCtrl.top : null,
        docW: document.documentElement.scrollWidth,
        vw: window.innerWidth,
      };
    });
    ck('390 no horizontal overflow', geom390.docW <= geom390.vw, JSON.stringify(geom390));
    ck('390 model & variant outer buttons >= 44x44 and non-overlapping',
      !!geom390.m && !!geom390.v
      && geom390.m.w >= 44 && geom390.m.h >= 44
      && geom390.v.w >= 44 && geom390.v.h >= 44
      && geom390.v.x >= geom390.m.right + 7,
      JSON.stringify(geom390));
    ck('390 pills sit >= 8px above input/voice control (zero overlap)',
      !!geom390.v && geom390.inputCtrlTop !== null && geom390.inputCtrlTop - geom390.v.bottom >= 7.5,
      JSON.stringify(geom390));
    await shot(page, 'mobile-390-initial.png');

    // Type a draft before opening pickers (DoD #3: closing preserves draft).
    const mobileInput = page.locator('textarea').last();
    await mobileInput.fill('保留草稿内容 6159');

    // DoD #2 & #3: Open standalone Variant Picker on mobile -> Bottom Action Sheet, 0 model rows, 0 inputs, NO keyboard focus.
    await page.getByTestId('composer-variant-entry').click();
    await page.getByTestId('composer-variant-picker').waitFor({ timeout: 5000 });
    const variantFocus390 = await activeFocusInfo(page);
    console.log('FOCUS_LOG 390_variant_open:', JSON.stringify(variantFocus390));
    ck('390 variant picker opens with 0 model rows & 0 text inputs',
      (await page.locator('[data-testid^="model-palette-row-"]').count()) === 0
      && (await page.locator('[data-testid="composer-variant-picker"] input, [data-testid="composer-variant-picker"] textarea').count()) === 0);
    ck('390 variant picker does NOT focus any input/textarea on open',
      variantFocus390.tag !== 'INPUT' && variantFocus390.tag !== 'TEXTAREA', JSON.stringify(variantFocus390));
    const sheetGeom = await page.evaluate(() => {
      const close = document.querySelector('[data-testid="variant-picker-close"]')?.getBoundingClientRect();
      const optDef = document.querySelector('[data-testid="variant-picker-option-default"]')?.getBoundingClientRect();
      const optHigh = document.querySelector('[data-testid="variant-picker-option-high"]')?.getBoundingClientRect();
      return {
        close: close ? { w: close.width, h: close.height } : null,
        optDef: optDef ? { w: optDef.width, h: optDef.height, selected: document.querySelector('[data-testid="variant-picker-option-default"]')?.getAttribute('aria-selected') } : null,
        optHigh: optHigh ? { w: optHigh.width, h: optHigh.height } : null,
      };
    });
    ck('390 sheet close >= 44x44, options >= 48px high, selected option has aria-selected=true',
      !!sheetGeom.close && sheetGeom.close.w >= 44 && sheetGeom.close.h >= 44
      && !!sheetGeom.optDef && sheetGeom.optDef.h >= 48 && sheetGeom.optDef.selected === 'true'
      && !!sheetGeom.optHigh && sheetGeom.optHigh.h >= 48,
      JSON.stringify(sheetGeom));
    await shot(page, 'mobile-390-variant-open.png');

    // Re-selecting current value (default) -> 0 writes, closes picker.
    await page.getByTestId('variant-picker-option-default').click();
    await page.getByTestId('composer-variant-picker').waitFor({ state: 'detached', timeout: 2000 });
    ck('390 re-selecting current default triggers 0 writes', await page.evaluate(() => window.__vWrites.length === 0));

    // DoD #4: Inject 1.5s delay -> pick high -> within 100ms see 思考 · 高 + 等待节点确认, within 250ms closed!
    await page.evaluate(() => { window.__vConfirmDelayMs = 1500; });
    await page.getByTestId('composer-variant-entry').click();
    await page.getByTestId('variant-picker-option-high').waitFor();
    const t0 = Date.now();
    await page.getByTestId('variant-picker-option-high').click();
    await page.waitForFunction(() => (document.querySelector('[data-testid="composer-variant"]')?.textContent || '').trim() === '思考 · 高'
      && (document.querySelector('[data-testid="composer-variant-status"]')?.textContent || '').includes('等待节点确认'), null, { timeout: 2000 });
    const seenPendingMs = Date.now() - t0;
    await page.getByTestId('composer-variant-picker').waitFor({ state: 'detached', timeout: 1000 });
    const closedMs = Date.now() - t0;
    ck('390 optimistic update visible quickly & sheet closes <= 250ms', seenPendingMs <= 250 && closedMs <= 250, `seen=${seenPendingMs}ms closed=${closedMs}ms`);
    ck('390 pending status has aria-live=polite', (await page.getByTestId('composer-variant-status').getAttribute('aria-live')) === 'polite');
    await shot(page, 'mobile-390-variant-pending.png');

    // Reopen while pending -> still 1 write total (singleflight / mutex).
    await page.getByTestId('composer-variant-entry').click();
    await page.getByTestId('variant-picker-pending').waitFor({ timeout: 2000 });
    await page.getByTestId('variant-picker-close').click();
    await page.getByTestId('composer-variant-picker').waitFor({ state: 'detached' });
    ck('390 reopen during pending triggers 0 extra writes (1 write total)', await page.evaluate(() => window.__vWrites.length === 1));
    ck('390 variant patch is minimal (modelVariant only, no model key)', await page.evaluate(() => {
      const p = window.__vWrites[0].patch;
      return !('model' in p) && p.modelVariant === 'high';
    }));

    // Wait for 1.5s confirmation to settle.
    await page.waitForFunction(() => !document.querySelector('[data-testid="composer-variant-status"]')
      && (document.querySelector('[data-testid="composer-variant"]')?.textContent || '').trim() === '思考 · 高', null, { timeout: 8000 });
    ck('390 1.5s delayed write confirms and clears waiting note', (await variantText(page)).trim() === '思考 · 高');
    await shot(page, 'mobile-390-variant-confirmed.png');

    // DoD #1: Close picker and advance clock +36s and +60s -> real variant STILL shown (NOT cleared!).
    await page.evaluate(() => {
      window.__realNow = Date.now;
      Date.now = () => window.__realNow() + 36_000;
    });
    await mobileInput.fill('保留草稿内容 36s');
    await page.waitForTimeout(120);
    ck('390 after 36s confirmed variant 思考 · 高 persists (never cleared)', (await variantText(page)).trim() === '思考 · 高');
    await page.evaluate(() => { Date.now = () => window.__realNow() + 60_000; });
    await mobileInput.fill('保留草稿内容 60s');
    await page.waitForTimeout(120);
    ck('390 after 60s confirmed variant 思考 · 高 still persists', (await variantText(page)).trim() === '思考 · 高');
    await page.evaluate(() => { Date.now = window.__realNow; });

    // Background / unfocused -> 0 extra config polls.
    const readsBeforeBg = await page.evaluate(() => window.__vConfigReads);
    await page.evaluate(() => {
      Object.defineProperty(document, 'visibilityState', { value: 'hidden', configurable: true });
      document.dispatchEvent(new Event('visibilitychange'));
      window.dispatchEvent(new Event('blur'));
    });
    await page.waitForTimeout(500);
    const readsAfterBg = await page.evaluate(() => window.__vConfigReads);
    ck('390 background/unfocused triggers 0 new config polls', readsAfterBg === readsBeforeBg, `before=${readsBeforeBg} after=${readsAfterBg}`);
    await page.evaluate(() => {
      Object.defineProperty(document, 'visibilityState', { value: 'visible', configurable: true });
      document.dispatchEvent(new Event('visibilitychange'));
    });

    // DoD #4: Explicit refusal -> reverts to confirmed value + light notice 未切换，仍为高.
    await page.evaluate(() => { window.__vConfirmDelayMs = 0; window.__vMode = 'failure'; });
    await page.getByTestId('composer-variant-entry').click();
    await page.getByTestId('variant-picker-option-low').click();
    await page.waitForFunction(() => (document.querySelector('[data-testid="composer-variant-status"]')?.textContent || '').includes('未切换，仍为高'), null, { timeout: 5000 });
    ck('390 explicit refusal restores previous confirmed variant 思考 · 高 with notice',
      (await variantText(page)).trim() === '思考 · 高'
      && (await page.getByTestId('composer-variant-status').innerText()).includes('未切换，仍为高'));
    await shot(page, 'mobile-390-variant-rejected.png');

    // DoD #3: Open slimmed Model Palette on 390 -> NO autoFocus (focus log), 0 extra full /api/nodes list reads (#88022/#88023; #6225 allows <=1 single-node directed refresh), 81 models searchable, model-only patch, draft preserved!
    await page.evaluate(() => { window.__vMode = 'applied'; });
    const nodesReadsBeforeOpen390 = await page.evaluate(() => window.__vNodeListReads);
    const singleReadsBeforeOpen390 = await page.evaluate(() => window.__vSingleNodeReads);
    await page.getByTestId('composer-model-entry').click();
    await page.getByTestId('composer-model-sheet').waitFor({ timeout: 5000 });
    await page.getByTestId('model-palette-row-openai/gpt-6.3-astra').waitFor({ timeout: 5000 });
    const nodesReadsAfterOpen390 = await page.evaluate(() => window.__vNodeListReads);
    const singleReadsAfterOpen390 = await page.evaluate(() => window.__vSingleNodeReads);
    ck('390 opening model sheet after same-scope prefetch triggers 0 extra full /api/nodes list reads (<=1 single-node refresh)',
      nodesReadsAfterOpen390 === nodesReadsBeforeOpen390
      && (singleReadsAfterOpen390 - singleReadsBeforeOpen390) <= 1,
      `fullBefore=${nodesReadsBeforeOpen390} fullAfter=${nodesReadsAfterOpen390} singleBefore=${singleReadsBeforeOpen390} singleAfter=${singleReadsAfterOpen390}`);
    const modelFocus390 = await activeFocusInfo(page);
    console.log('FOCUS_LOG 390_model_open:', JSON.stringify(modelFocus390));
    ck('390 model palette does NOT auto-focus search input on first open',
      modelFocus390.tag !== 'INPUT' && modelFocus390.tag !== 'TEXTAREA', JSON.stringify(modelFocus390));
    ck('390 model palette removes inline variant chips & renders all 81 models',
      (await page.locator('[data-testid="node-variant-row"]').count()) === 0
      && (await page.locator('[data-testid^="model-palette-row-"]').count()) === 81);
    await shot(page, 'mobile-390-model-palette.png');

    // Search among 81 models and switch to deepseek/deepseek-v4-flash (model-only patch, omits modelVariant).
    await page.getByTestId('model-palette-search').click();
    await page.getByTestId('model-palette-search').fill('deepseek-v4-flash');
    await page.getByTestId('model-palette-row-deepseek/deepseek-v4-flash').click();
    await page.getByTestId('composer-model-sheet').waitFor({ state: 'detached', timeout: 5000 });
    await page.waitForFunction(() => window.__vWrites.some(w => w.patch?.model === 'deepseek/deepseek-v4-flash'), null, { timeout: 5000 });
    ck('390 switching model sends model-only patch (omits modelVariant)', await page.evaluate(() => {
      const last = window.__vWrites[window.__vWrites.length - 1].patch;
      return last.model === 'deepseek/deepseek-v4-flash' && !('modelVariant' in last);
    }));
    ck('390 chat draft preserved after closing pickers', (await mobileInput.inputValue()) === '保留草稿内容 60s');
    ck('390 run has no page errors', errors.length === 0, errors.join(' | '));
    await ctx.close();
  }

  // =========================================================================
  // 2) DESKTOP 1280x900 — DoD #1, #2, #3, #4 (6s delay, timeout + late receipt), #5 (kbd + reduced motion)
  // =========================================================================
  {
    const { ctx, page, errors } = await openChat({ mobile: false, reducedMotion: 'reduce' });
    await page.waitForFunction(() => (document.querySelector('[data-testid="composer-variant"]')?.textContent || '').trim() === '思考 · 默认', null, { timeout: 10000 });
    ck('1280 first-paint shows gpt-6.3-astra & 思考 · 默认 without opening panel',
      (await modelText(page)).trim() === 'gpt-6.3-astra' && (await variantText(page)).trim() === '思考 · 默认');
    const geom1280 = await page.evaluate(() => {
      const m = document.querySelector('[data-testid="composer-model-entry"]')?.getBoundingClientRect();
      const v = document.querySelector('[data-testid="composer-variant-entry"]')?.getBoundingClientRect();
      return {
        m: m ? { w: m.width, h: m.height, right: m.right } : null,
        v: v ? { x: v.x, w: v.width, h: v.height } : null,
        docW: document.documentElement.scrollWidth,
        vw: window.innerWidth,
      };
    });
    ck('1280 outer buttons >= 44x44 and no overflow',
      !!geom1280.m && !!geom1280.v && geom1280.m.h >= 44 && geom1280.v.h >= 44
      && geom1280.v.x >= geom1280.m.right + 7 && geom1280.docW <= geom1280.vw,
      JSON.stringify(geom1280));
    await shot(page, 'desktop-1280-initial.png');

    // DoD #2 & #5: Open desktop Popover anchored 8px above trigger, width 256, >=12px from edges, keyboard ArrowDown/Esc restores focus!
    await page.getByTestId('composer-variant-entry').focus();
    await page.getByTestId('composer-variant-entry').click();
    await page.getByTestId('composer-variant-picker').waitFor({ timeout: 5000 });
    const popGeom = await page.evaluate(() => {
      const pop = document.querySelector('[data-testid="composer-variant-picker"]')?.getBoundingClientRect();
      const trig = document.querySelector('[data-testid="composer-variant-entry"]')?.getBoundingClientRect();
      const close = document.querySelector('[data-testid="variant-picker-close"]')?.getBoundingClientRect();
      const reduced = document.querySelector('[data-testid="composer-variant-picker"]')?.getAttribute('data-reduced-motion');
      return {
        pop: pop ? { x: pop.x, y: pop.y, w: pop.width, h: pop.height, bottom: pop.bottom, right: pop.right } : null,
        trig: trig ? { x: trig.x, y: trig.y } : null,
        close: close ? { w: close.width, h: close.height } : null,
        reduced,
      };
    });
    ck('1280 popover width=256, sits 8px above trigger, >=12px from edges, reduced-motion=1',
      !!popGeom.pop && !!popGeom.trig && Math.abs(popGeom.pop.w - 256) <= 2
      && popGeom.pop.x >= 12 && popGeom.pop.right <= 1280 - 12 && popGeom.pop.y >= 12
      && popGeom.trig.y - popGeom.pop.bottom >= 6 && popGeom.trig.y - popGeom.pop.bottom <= 12
      && !!popGeom.close && popGeom.close.w >= 44 && popGeom.close.h >= 44
      && popGeom.reduced === '1',
      JSON.stringify(popGeom));
    await shot(page, 'desktop-1280-variant-open.png');

    // Keyboard ArrowDown moves focus to next option (none), Esc closes and restores focus to trigger!
    await page.keyboard.press('ArrowDown');
    const afterDown = await activeFocusInfo(page);
    console.log('FOCUS_LOG 1280_arrow_down:', JSON.stringify(afterDown));
    ck('1280 ArrowDown moves focus to next variant option', afterDown.testid === 'variant-picker-option-none', JSON.stringify(afterDown));
    await page.keyboard.press('Escape');
    await page.getByTestId('composer-variant-picker').waitFor({ state: 'detached', timeout: 1000 });
    const afterEsc = await activeFocusInfo(page);
    console.log('FOCUS_LOG 1280_after_esc:', JSON.stringify(afterEsc));
    ck('1280 Escape closes picker immediately and restores focus to trigger', afterEsc.testid === 'composer-variant-entry', JSON.stringify(afterEsc));

    // DoD #4 (6s delay) + DoD #5 (Enter to select): select 'high' with 6s confirmation delay!
    await page.evaluate(() => { window.__vConfirmDelayMs = 6000; window.__vMode = 'applied'; });
    await page.getByTestId('composer-variant-entry').click();
    await page.getByTestId('variant-picker-option-high').waitFor();
    await page.keyboard.press('ArrowDown'); // none
    await page.keyboard.press('ArrowDown'); // low
    await page.keyboard.press('ArrowDown'); // medium
    await page.keyboard.press('ArrowDown'); // high
    const tDesktop = Date.now();
    await page.keyboard.press('Enter');
    await page.waitForFunction(() => (document.querySelector('[data-testid="composer-variant"]')?.textContent || '').trim() === '思考 · 高'
      && (document.querySelector('[data-testid="composer-variant-status"]')?.textContent || '').includes('等待节点确认'), null, { timeout: 2000 });
    await page.getByTestId('composer-variant-picker').waitFor({ state: 'detached', timeout: 1000 });
    ck('1280 Enter selects focused option, closes <= 250ms & shows pending state', Date.now() - tDesktop <= 250);
    await shot(page, 'desktop-1280-variant-pending.png');

    // Wait for 6s delayed confirmation to arrive & clear waiting state.
    await page.waitForFunction(() => !document.querySelector('[data-testid="composer-variant-status"]')
      && (document.querySelector('[data-testid="composer-variant"]')?.textContent || '').trim() === '思考 · 高', null, { timeout: 12000 });
    ck('1280 6s delayed write confirms to 思考 · 高', (await variantText(page)).trim() === '思考 · 高');
    await shot(page, 'desktop-1280-variant-confirmed.png');

    // Verify all remaining standard levels (none/low/medium/xhigh/max + default null) quickly.
    await page.evaluate(() => { window.__vConfirmDelayMs = 0; });
    for (const [opt, label, expectedPatch] of [
      ['none', '思考 · 无', 'none'],
      ['low', '思考 · 低', 'low'],
      ['medium', '思考 · 中', 'medium'],
      ['xhigh', '思考 · 超高', 'xhigh'],
      ['max', '思考 · 极高', 'max'],
      ['default', '思考 · 默认', null],
    ]) {
      await page.getByTestId('composer-variant-entry').click();
      await page.getByTestId(`variant-picker-option-${opt}`).click();
      await page.waitForFunction(want => (document.querySelector('[data-testid="composer-variant"]')?.textContent || '').trim() === want
        && !document.querySelector('[data-testid="composer-variant-status"]'), label, { timeout: 6000 });
      const sent = await page.evaluate(() => window.__vWrites[window.__vWrites.length - 1].patch.modelVariant);
      ck(`1280 level ${opt} → ${label} (patch=${JSON.stringify(expectedPatch)})`, sent === expectedPatch);
    }

    // DoD #4: Explicit refusal from 默认 → 未切换，仍为默认.
    await page.evaluate(() => { window.__vMode = 'failure'; });
    await page.getByTestId('composer-variant-entry').click();
    await page.getByTestId('variant-picker-option-high').click();
    await page.waitForFunction(() => (document.querySelector('[data-testid="composer-variant-status"]')?.textContent || '').includes('未切换，仍为默认'), null, { timeout: 5000 });
    ck('1280 explicit refusal restores 思考 · 默认 with exact copy 未切换，仍为默认', (await variantText(page)).trim() === '思考 · 默认');
    await shot(page, 'desktop-1280-variant-rejected.png');

    // DoD #4 / #88044 Blocker 2: ACK-only timeout → 尚未确认 · 刷新状态;
    // unconfirmed holds same-node model+variant write lock across BOTH pickers (total writes = 1),
    // refresh failure & old-value readback keep unconfirmed, chat input stays usable,
    // and only late confirmed readback unlocks subsequent writes!
    await page.evaluate(() => { window.__vMode = 'ack-only'; });
    const writesBeforeAckOnly = await page.evaluate(() => window.__vWrites.length);
    await page.getByTestId('composer-variant-entry').click();
    await page.getByTestId('variant-picker-option-high').click();
    await page.getByTestId('composer-variant-refresh').waitFor({ timeout: 20000 });
    ck('1280 ACK-only timeout shows 尚未确认 · 刷新状态 without falsely claiming confirmed',
      (await page.getByTestId('composer-variant-refresh').innerText()).includes('尚未确认 · 刷新状态')
      && (await variantText(page)).trim() === '思考 · 默认'
      && (await page.evaluate(() => window.__vWrites.length)) === writesBeforeAckOnly + 1);

    // Chat input remains completely usable while unconfirmed.
    const desktopInput = page.locator('textarea').last();
    await desktopInput.fill('未确认态桌面聊天照常可用');
    ck('1280 chat input stays usable during unconfirmed state',
      (await desktopInput.inputValue()) === '未确认态桌面聊天照常可用');

    // Reopen Variant Picker while unconfirmed -> banner visible, options disabled, attempt triggers 0 extra writes.
    await page.getByTestId('composer-variant-entry').click();
    await page.getByTestId('variant-picker-unconfirmed').waitFor({ timeout: 3000 });
    const varOptDisabled = await page.getByTestId('variant-picker-option-medium').getAttribute('aria-disabled');
    await page.getByTestId('variant-picker-option-medium').click({ force: true }).catch(() => {});
    const varPickerStillOpen = (await page.getByTestId('composer-variant-picker').count()) === 1;
    await page.getByTestId('variant-picker-close').click();
    await page.getByTestId('composer-variant-picker').waitFor({ state: 'detached', timeout: 2000 });
    ck('1280 unconfirmed blocks variant re-write on picker reopen (0 extra writes)',
      varOptDisabled === 'true'
      && varPickerStillOpen
      && (await page.evaluate(() => window.__vWrites.length)) === writesBeforeAckOnly + 1);

    // Open Model Palette while variant is unconfirmed -> cross-picker mutex blocks model write too (0 extra writes)!
    await page.getByTestId('composer-model-entry').click();
    await page.getByTestId('model-palette-unconfirmed').waitFor({ timeout: 5000 });
    await page.getByTestId('model-palette-row-deepseek/deepseek-v4-flash').waitFor({ timeout: 5000 });
    const modelRowDisabled = await page.getByTestId('model-palette-row-deepseek/deepseek-v4-flash').getAttribute('aria-disabled');
    await page.getByTestId('model-palette-row-deepseek/deepseek-v4-flash').click({ force: true }).catch(() => {});
    await page.getByTestId('model-palette-close').click();
    await page.getByTestId('composer-model-sheet').waitFor({ state: 'detached', timeout: 2000 });
    ck('1280 unconfirmed variant blocks same-node model write across pickers (total writes stays +1)',
      modelRowDisabled === 'true'
      && (await page.evaluate(() => window.__vWrites.length)) === writesBeforeAckOnly + 1);

    // Refresh fails (HTTP 500) -> MUST keep unconfirmed state & write lock.
    const readsBeforeFailRefresh = await page.evaluate(() => window.__vConfigReads);
    await page.evaluate(() => { window.__vConfigFailOnce = true; });
    await page.getByTestId('composer-variant-refresh').click();
    await page.waitForFunction(prev => window.__vConfigReads > prev, readsBeforeFailRefresh, { timeout: 5000 });
    await page.waitForTimeout(120);
    ck('1280 failed refresh keeps unconfirmed state (尚未确认 · 刷新状态)',
      (await page.getByTestId('composer-variant-refresh').count()) === 1
      && (await page.getByTestId('composer-variant-refresh').innerText()).includes('尚未确认 · 刷新状态'));

    // Refresh still returns old value (null) -> MUST keep unconfirmed state & write lock.
    const readsBeforeOldRefresh = await page.evaluate(() => window.__vConfigReads);
    await page.getByTestId('composer-variant-refresh').click();
    await page.waitForFunction(prev => window.__vConfigReads > prev, readsBeforeOldRefresh, { timeout: 5000 });
    await page.waitForTimeout(120);
    ck('1280 old-value refresh keeps unconfirmed state and total writes still +1',
      (await page.getByTestId('composer-variant-refresh').count()) === 1
      && (await page.evaluate(() => window.__vWrites.length)) === writesBeforeAckOnly + 1);

    // Simulate late receipt arriving on node, then click 刷新状态 -> 0 new writes, confirms 思考 · 高 & unlocks!
    await page.evaluate(() => { window.__vNodes.Dash.modelVariant = 'high'; });
    await page.getByTestId('composer-variant-refresh').click();
    await page.waitForFunction(() => (document.querySelector('[data-testid="composer-variant"]')?.textContent || '').trim() === '思考 · 高'
      && !document.querySelector('[data-testid="composer-variant-refresh"]'), null, { timeout: 5000 });
    ck('1280 late receipt confirmed via read-only refresh with 0 extra writes',
      (await page.evaluate(() => window.__vWrites.length)) === writesBeforeAckOnly + 1);

    // DoD #4 / #88044 Blocker 1: Variant dropped submit response (HTTP 502 while Hub accepted & applied) ->
    // MUST enter unconfirmed (尚未确认 · 刷新状态), NEVER rejected (未切换), and converge via read-only refresh!
    await page.evaluate(() => { window.__vMode = 'http-502-accepted'; });
    const writesBeforeVar502 = await page.evaluate(() => window.__vWrites.length);
    await page.getByTestId('composer-variant-entry').click();
    await page.getByTestId('variant-picker-option-low').click();
    await page.getByTestId('composer-variant-refresh').waitFor({ timeout: 5000 });
    ck('1280 variant HTTP 502 dropped response shows 尚未确认 · 刷新状态 (NEVER rejected 未切换)',
      (await page.getByTestId('composer-variant-refresh').innerText()).includes('尚未确认 · 刷新状态')
      && (await page.locator('[data-testid="composer-variant-status"]').count()) === 0
      && (await page.evaluate(() => window.__vWrites.length)) === writesBeforeVar502 + 1);
    // Read-only refresh discovers the server-applied 'low' with 0 extra writes & restores writability!
    await page.getByTestId('composer-variant-refresh').click();
    await page.waitForFunction(() => (document.querySelector('[data-testid="composer-variant"]')?.textContent || '').trim() === '思考 · 低'
      && !document.querySelector('[data-testid="composer-variant-refresh"]'), null, { timeout: 5000 });
    ck('1280 variant dropped-response 502 converges via read-only refresh with 0 extra writes',
      (await page.evaluate(() => window.__vWrites.length)) === writesBeforeVar502 + 1);

    // Confirm writability restored after convergence: switch back to high cleanly.
    await page.evaluate(() => { window.__vMode = 'applied'; window.__vConfirmDelayMs = 0; });
    await page.getByTestId('composer-variant-entry').click();
    await page.getByTestId('variant-picker-option-high').click();
    await page.waitForFunction(() => (document.querySelector('[data-testid="composer-variant"]')?.textContent || '').trim() === '思考 · 高'
      && !document.querySelector('[data-testid="composer-variant-status"]'), null, { timeout: 5000 });
    ck('1280 writability restores cleanly after terminal confirmation',
      (await page.evaluate(() => window.__vWrites.length)) === writesBeforeVar502 + 2);

    // #88051 / #6164 OpenCode V2 model switch closes immediately (optimistic), then ACK + stale old model_effective past poll window:
    // MUST hold unconfirmed lock across BOTH Model Palette & Variant Picker even after closing & reopening,
    // keep 尚未确认 · 刷新状态 on HTTP 500 refresh & old-value refresh (total model+variant writes === 1),
    // and unlock cleanly only after matching update_id receipt + model_effective converges (0 extra writes)!
    await page.evaluate(() => { window.__vMode = 'model-ack-old-readback'; window.__vConfirmDelayMs = 0; });
    const writesBeforeOcModelAck = await page.evaluate(() => window.__vWrites.length);
    await page.getByTestId('composer-model-entry').click();
    await page.getByTestId('model-palette-row-deepseek/deepseek-v4-flash').waitFor({ timeout: 5000 });
    const tOcClick = Date.now();
    await page.getByTestId('model-palette-row-deepseek/deepseek-v4-flash').click();
    await page.getByTestId('composer-model-sheet').waitFor({ state: 'detached', timeout: 2000 });
    const ocCloseMs = Date.now() - tOcClick;
    ck(`1280 OpenCode V2 model click closes sheet immediately (closeMs=${ocCloseMs})`, ocCloseMs <= 500);
    await page.getByTestId('composer-model-refresh').waitFor({ timeout: 15000 });
    ck('1280 OpenCode V2 ACK + stale old model readback enters 尚未确认 · 刷新状态 with old footer model',
      (await page.getByTestId('composer-model-refresh').innerText()).includes('尚未确认 · 刷新状态')
      && (await modelText(page)).trim() === 'gpt-6.3-astra'
      && (await page.evaluate(() => window.__vWrites.length)) === writesBeforeOcModelAck + 1);

    // Reopen Model Palette after closing -> MUST remain locked (0 extra writes).
    await page.getByTestId('composer-model-entry').click();
    await page.getByTestId('model-palette-unconfirmed').waitFor({ timeout: 5000 });
    await page.getByTestId('model-palette-row-openai/gpt-6.3-mini').waitFor({ timeout: 5000 });
    const ocModelRowDisabled = await page.getByTestId('model-palette-row-openai/gpt-6.3-mini').getAttribute('aria-disabled');
    await page.getByTestId('model-palette-row-openai/gpt-6.3-mini').click({ force: true }).catch(() => {});
    await page.getByTestId('model-palette-close').click();
    await page.getByTestId('composer-model-sheet').waitFor({ state: 'detached', timeout: 2000 });

    // Open Variant Picker while OpenCode model is unconfirmed -> MUST also block variant writes (total writes stays +1).
    await page.getByTestId('composer-variant-entry').click();
    await page.getByTestId('variant-picker-unconfirmed').waitFor({ timeout: 5000 });
    const ocVarOptDisabled = await page.getByTestId('variant-picker-option-low').getAttribute('aria-disabled');
    await page.getByTestId('variant-picker-option-low').click({ force: true }).catch(() => {});
    await page.getByTestId('variant-picker-close').click();
    await page.getByTestId('composer-variant-picker').waitFor({ state: 'detached', timeout: 2000 });
    ck('1280 OpenCode V2 unconfirmed locks BOTH reopened Model Palette & Variant Picker (total writes stays +1)',
      ocModelRowDisabled === 'true'
      && ocVarOptDisabled === 'true'
      && (await page.evaluate(() => window.__vWrites.length)) === writesBeforeOcModelAck + 1);

    // Refresh #1 fails (HTTP 500) -> keeps 尚未确认 · 刷新状态 and total writes stays +1.
    const ocReadsBeforeFail = await page.evaluate(() => window.__vConfigReads);
    await page.evaluate(() => { window.__vConfigFailOnce = true; });
    await page.getByTestId('composer-model-refresh').click();
    await page.waitForFunction(prev => window.__vConfigReads > prev, ocReadsBeforeFail, { timeout: 5000 });
    await page.waitForTimeout(120);
    ck('1280 OpenCode V2 failed refresh (500) keeps 尚未确认 · 刷新状态',
      (await page.getByTestId('composer-model-refresh').count()) === 1
      && (await page.getByTestId('composer-model-refresh').innerText()).includes('尚未确认 · 刷新状态')
      && (await page.evaluate(() => window.__vWrites.length)) === writesBeforeOcModelAck + 1);

    // Refresh #2 still returns old model_effective (despite config.model already updated) -> keeps 尚未确认 · 刷新状态!
    const ocReadsBeforeOld = await page.evaluate(() => window.__vConfigReads);
    await page.getByTestId('composer-model-refresh').click();
    await page.waitForFunction(prev => window.__vConfigReads > prev, ocReadsBeforeOld, { timeout: 5000 });
    await page.waitForTimeout(120);
    ck('1280 OpenCode V2 old model_effective refresh keeps 尚未确认 · 刷新状态 (total writes stays +1)',
      (await page.getByTestId('composer-model-refresh').count()) === 1
      && (await page.getByTestId('composer-model-refresh').innerText()).includes('尚未确认 · 刷新状态')
      && (await page.evaluate(() => window.__vWrites.length)) === writesBeforeOcModelAck + 1);

    // Refresh #3: matching update_id receipt + model_effective converges to deepseek/deepseek-v4-flash -> 0 extra writes & unlocks!
    await page.evaluate(() => { window.__vNodes.Dash.model_effective = 'deepseek/deepseek-v4-flash'; });
    await page.getByTestId('composer-model-refresh').click();
    await page.waitForFunction(() => (document.querySelector('[data-testid="composer-model"]')?.textContent || '').trim() === 'deepseek-v4-flash'
      && !document.querySelector('[data-testid="composer-model-refresh"]'), null, { timeout: 5000 });
    ck('1280 OpenCode V2 matching receipt + effective model unlocks via read-only refresh (0 extra writes)',
      (await page.evaluate(() => window.__vWrites.length)) === writesBeforeOcModelAck + 1);

    // Confirm writability restored: switch back to openai/gpt-6.3-astra cleanly (restores state for subsequent checks).
    await page.evaluate(() => { window.__vMode = 'applied'; });
    await page.getByTestId('composer-model-entry').click();
    await page.getByTestId('model-palette-row-openai/gpt-6.3-astra').waitFor({ timeout: 5000 });
    await page.getByTestId('model-palette-row-openai/gpt-6.3-astra').click();
    await page.getByTestId('composer-model-sheet').waitFor({ state: 'detached', timeout: 5000 });
    await page.waitForFunction(exp => window.__vWrites.length >= exp
      && (document.querySelector('[data-testid="composer-model"]')?.textContent || '').trim() === 'gpt-6.3-astra'
      && !document.querySelector('[data-testid="composer-model-status"]'), writesBeforeOcModelAck + 2, { timeout: 5000 });
    ck('1280 OpenCode V2 writability restores cleanly after read-only refresh unlock',
      (await page.evaluate(() => window.__vWrites.length)) === writesBeforeOcModelAck + 2);

    // DoD #1: Out-of-order late response across node switch cannot leak into node B; missing & unavailable states.
    await page.evaluate(() => {
      window.__holdConfig = true;
      window.__releaseConfig = null;
      const realNow = Date.now;
      Date.now = () => realNow() + 40_000;
      window.dispatchEvent(new Event('focus'));
      Date.now = realNow;
    });
    await page.waitForFunction(() => typeof window.__releaseConfig === 'function', null, { timeout: 5000 });
    await page.evaluate(() => window.__anetLayoutSweep.setScreen({ name: 'chat', alias: '通信B' }));
    await page.waitForFunction(() => (document.querySelector('[data-testid="composer-variant"]')?.textContent || '').trim() === '思考 · 低', null, { timeout: 10000 });
    await page.evaluate(() => { window.__releaseConfig?.(); window.__releaseConfig = null; });
    await page.waitForTimeout(150);
    ck('1280 late node-A config cannot overwrite node-B 思考 · 低', (await variantText(page)).trim() === '思考 · 低');

    const readsBeforeMissing = await page.evaluate(() => window.__vConfigReads);
    await page.evaluate(() => window.__anetLayoutSweep.setScreen({ name: 'chat', alias: '通信缺档' }));
    await page.waitForFunction(prev => window.__vConfigReads > prev
      && (document.querySelector('[data-testid="composer-variant"]')?.textContent || '').trim() === '思考 · 未获取', readsBeforeMissing, { timeout: 10000 });
    ck('1280 missing modelVariant renders 思考 · 未获取 (never infers default)', (await variantText(page)).trim() === '思考 · 未获取', await variantText(page));

    await page.evaluate(() => window.__anetLayoutSweep.setScreen({ name: 'chat', alias: '通信旧版' }));
    await page.waitForTimeout(300);
    ck('1280 v1 unsupported node hides or marks variant unavailable without write entry',
      (await page.getByTestId('composer-variant-entry').count()) === 0
      || (await variantText(page)).trim() === '思考 · 不可用');

    // Switch back to 通信Dash欧 and capture desktop 81-model palette screenshot.
    await page.evaluate(() => window.__anetLayoutSweep.setScreen({ name: 'chat', alias: '通信Dash欧' }));
    await page.waitForFunction(() => (document.querySelector('[data-testid="composer-variant"]')?.textContent || '').trim() === '思考 · 高', null, { timeout: 10000 });
    await page.getByTestId('composer-model-entry').click();
    await page.getByTestId('model-palette-row-openai/gpt-6.3-astra').waitFor({ timeout: 5000 });
    await shot(page, 'desktop-1280-model-palette.png');

    ck('1280 run has no page errors', errors.length === 0, errors.join(' | '));
    await ctx.close();
  }

  // =========================================================================
  // 3) MOBILE 390x844 AGY (#88022 / #88023) — Native Modal Sheet, >=5 rows, Gemini 4 Neon untruncated, <=250ms interactive close
  // =========================================================================
  {
    const { ctx, page, errors } = await openChat({ mobile: true, alias: '通信鸽AGY' });
    await page.waitForFunction(() => (document.querySelector('[data-testid="composer-model"]')?.textContent || '').trim() === 'gemini-4-neon-xhigh', null, { timeout: 10000 });
    // Wait until same-scope prefetch (single-node fetchHubNode + initial fetchNodeConfig) has settled.
    await page.waitForFunction(() => (window.__vNodeListReads + window.__vSingleNodeReads) >= 1 && window.__vConfigReads >= 1, null, { timeout: 10000 });
    await page.waitForTimeout(80);
    const agyNodesBefore = await page.evaluate(() => window.__vNodeListReads);

    await page.getByTestId('composer-model-entry').click();
    await page.getByTestId('composer-model-sheet').waitFor({ timeout: 5000 });
    await page.getByTestId('model-palette-acp-suggest-gemini-4-neon-xhigh').waitFor({ timeout: 5000 });
    const agyNodesAfter = await page.evaluate(() => window.__vNodeListReads);
    ck('390 AGY open after same-scope prefetch triggers 0 extra full /api/nodes list fetches',
      agyNodesAfter === agyNodesBefore, `before=${agyNodesBefore} after=${agyNodesAfter}`);

    const agyFocus = await activeFocusInfo(page);
    console.log('FOCUS_LOG 390_agy_model_open:', JSON.stringify(agyFocus));
    ck('390 AGY model sheet does NOT auto-focus search input on first open',
      agyFocus.tag !== 'INPUT' && agyFocus.tag !== 'TEXTAREA', JSON.stringify(agyFocus));

    const agyGeom = await page.evaluate(() => {
      const sheet = document.querySelector('[data-testid="composer-model-sheet"]')?.getBoundingClientRect();
      const list = document.querySelector('[data-testid="model-palette-list"]')?.getBoundingClientRect();
      const rows = [...document.querySelectorAll('[data-testid^="model-palette-acp-suggest-"]')];
      let fullVisible = 0;
      let minRowH = Infinity;
      for (const r of rows) {
        const b = r.getBoundingClientRect();
        if (b.height > 0 && b.height < minRowH) minRowH = b.height;
        if (list && b.height >= 48 && b.top >= list.top - 1 && b.bottom <= list.bottom + 1) {
          fullVisible += 1;
        }
      }
      const checkLabel = id => {
        const el = document.querySelector(`[data-testid="model-palette-row-label-${id}"]`);
        if (!el) return null;
        return { text: (el.textContent || '').trim(), clientW: el.clientWidth, scrollW: el.scrollWidth };
      };
      return {
        sheetH: sheet ? sheet.height : 0,
        fullVisible,
        minRowH: Number.isFinite(minRowH) ? minRowH : 0,
        selectedNeon: checkLabel('gemini-4-neon-xhigh'),
        unselectedNeon: checkLabel('gemini-4-neon-high'),
      };
    });
    ck('390 AGY sheet <= 75% viewport height and >= 5 full model rows (>=48px) visible on first paint',
      agyGeom.sheetH <= Math.ceil(844 * 0.75) + 2 && agyGeom.fullVisible >= 5 && agyGeom.minRowH >= 48,
      JSON.stringify(agyGeom));
    ck('390 AGY Gemini 4 Neon is single-line untruncated in BOTH selected and unselected rows',
      agyGeom.selectedNeon?.text === 'Gemini 4 Neon'
      && agyGeom.selectedNeon.scrollW <= agyGeom.selectedNeon.clientW + 1
      && agyGeom.unselectedNeon?.text === 'Gemini 4 Neon'
      && agyGeom.unselectedNeon.scrollW <= agyGeom.unselectedNeon.clientW + 1,
      JSON.stringify(agyGeom));
    await shot(page, 'mobile-390-agy-model-sheet.png');

    // Scroll inside AGY list -> underlying chat scroll position does NOT move.
    const listBox = await page.getByTestId('model-palette-list').boundingBox();
    const chatScrollBefore = await page.evaluate(() => {
      const sc = [...document.querySelectorAll('[data-testid="chat-pane"] *')].find(el => {
        const cs = getComputedStyle(el);
        return (cs.overflowY === 'auto' || cs.overflowY === 'scroll') && el.scrollHeight > el.clientHeight;
      });
      return sc ? sc.scrollTop : 0;
    });
    if (listBox) {
      await page.mouse.move(listBox.x + listBox.width / 2, listBox.y + listBox.height / 2);
      await page.mouse.wheel(0, 240);
      await page.waitForTimeout(120);
    }
    const chatScrollAfter = await page.evaluate(() => {
      const sc = [...document.querySelectorAll('[data-testid="chat-pane"] *')].find(el => {
        const cs = getComputedStyle(el);
        return (cs.overflowY === 'auto' || cs.overflowY === 'scroll') && el.scrollHeight > el.clientHeight;
      });
      return sc ? sc.scrollTop : 0;
    });
    ck('390 AGY scrolling model list does not scroll underlying chat', chatScrollBefore === chatScrollAfter,
      `before=${chatScrollBefore} after=${chatScrollAfter}`);

    // Tap backdrop -> closes cleanly with no click-through.
    await page.getByTestId('model-palette-backdrop').click({ position: { x: 195, y: 80 } });
    await page.getByTestId('composer-model-sheet').waitFor({ state: 'detached', timeout: 2000 });
    ck('390 AGY tapping scrim backdrop closes modal sheet cleanly',
      (await page.getByTestId('composer-model-sheet').count()) === 0);

    // Slow 2s receipt: select gemini-4-carbon-high -> backdrop disappears & chat input interactive <= 250ms!
    await page.evaluate(() => { window.__vConfirmDelayMs = 2000; window.__vMode = 'applied'; });
    await page.getByTestId('composer-model-entry').click();
    await page.getByTestId('model-palette-acp-suggest-gemini-4-carbon-high').waitFor({ timeout: 5000 });
    const tAgy = Date.now();
    await page.getByTestId('model-palette-acp-suggest-gemini-4-carbon-high').click();
    await page.getByTestId('model-palette-backdrop').waitFor({ state: 'detached', timeout: 1000 });
    const agyInput = page.locator('textarea').last();
    await agyInput.fill('切模型后立刻可打字');
    const agyInteractiveMs = Date.now() - tAgy;
    ck('390 AGY slow-receipt tap closes modal backdrop & restores chat interaction <= 250ms',
      agyInteractiveMs <= 250 && (await agyInput.inputValue()) === '切模型后立刻可打字'
      && (await modelText(page)).trim() === 'gemini-4-carbon-high',
      `interactive=${agyInteractiveMs}ms model=${await modelText(page)}`);

    // Wait for background confirmation to settle cleanly.
    await page.waitForFunction(() => !document.querySelector('[data-testid="composer-model-status"]')
      && (document.querySelector('[data-testid="composer-model"]')?.textContent || '').trim() === 'gemini-4-carbon-high', null, { timeout: 8000 });
    ck('390 AGY background confirmation settles to gemini-4-carbon-high', (await modelText(page)).trim() === 'gemini-4-carbon-high');

    // #88044 Blocker 1 + Blocker 2 on AGY Mobile 390x844:
    // Inject HTTP 502 dropped submit response (Hub received, client lost response) ->
    // MUST enter unconfirmed (尚未确认 · 刷新状态), NEVER rejected, lock subsequent model writes (total writes = 1),
    // keep unconfirmed on failed refresh AND on old-value refresh, keep chat input usable,
    // and converge cleanly + unlock on late terminal readback!
    await page.evaluate(() => { window.__vConfirmDelayMs = 0; window.__vMode = 'http-502-accepted-delayed'; });
    const agyWritesBefore502 = await page.evaluate(() => window.__vWrites.length);
    await page.getByTestId('composer-model-entry').click();
    await page.getByTestId('model-palette-acp-suggest-gemini-4-argon-high').waitFor({ timeout: 5000 });
    await page.getByTestId('model-palette-acp-suggest-gemini-4-argon-high').click();
    await page.getByTestId('composer-model-refresh').waitFor({ timeout: 5000 });
    ck('390 AGY HTTP 502 dropped response shows 尚未确认 · 刷新状态 (NEVER rejected 未切换)',
      (await page.getByTestId('composer-model-refresh').innerText()).includes('尚未确认 · 刷新状态')
      && (await page.locator('[data-testid="composer-model-status"]').count()) === 0
      && (await page.evaluate(() => window.__vWrites.length)) === agyWritesBefore502 + 1);

    // Chat input remains usable while AGY model is unconfirmed.
    await agyInput.fill('AGY未确认态聊天照常可用');
    ck('390 AGY chat input remains usable during unconfirmed state',
      (await agyInput.inputValue()) === 'AGY未确认态聊天照常可用');

    // Reopen AGY sheet while unconfirmed -> banner visible, rows disabled, click produces 0 extra writes.
    await page.getByTestId('composer-model-entry').click();
    await page.getByTestId('model-palette-unconfirmed').waitFor({ timeout: 5000 });
    const agyRowDisabled = await page.getByTestId('model-palette-acp-suggest-gemini-4-neon-high').getAttribute('aria-disabled');
    await page.getByTestId('model-palette-acp-suggest-gemini-4-neon-high').click({ force: true }).catch(() => {});
    await page.getByTestId('model-palette-close').click();
    await page.getByTestId('composer-model-sheet').waitFor({ state: 'detached', timeout: 2000 });
    ck('390 AGY unconfirmed locks model sheet against re-write (total writes stays +1)',
      agyRowDisabled === 'true'
      && (await page.evaluate(() => window.__vWrites.length)) === agyWritesBefore502 + 1);

    // Refresh #1 fails (HTTP 500) -> MUST NOT clear unconfirmed!
    const agyReadsBeforeFail = await page.evaluate(() => window.__vConfigReads);
    await page.evaluate(() => { window.__vConfigFailOnce = true; });
    await page.getByTestId('composer-model-refresh').click();
    await page.waitForFunction(prev => window.__vConfigReads > prev, agyReadsBeforeFail, { timeout: 5000 });
    await page.waitForTimeout(120);
    ck('390 AGY failed refresh keeps 尚未确认 · 刷新状态 (never pre-clears to idle)',
      (await page.getByTestId('composer-model-refresh').count()) === 1
      && (await page.getByTestId('composer-model-refresh').innerText()).includes('尚未确认 · 刷新状态'));

    // Refresh #2 still returns old model (gemini-4-carbon-high, unchanged revision) -> MUST keep unconfirmed!
    const agyReadsBeforeOld = await page.evaluate(() => window.__vConfigReads);
    await page.getByTestId('composer-model-refresh').click();
    await page.waitForFunction(prev => window.__vConfigReads > prev, agyReadsBeforeOld, { timeout: 5000 });
    await page.waitForTimeout(120);
    ck('390 AGY old-value refresh keeps 尚未确认 · 刷新状态 and total writes stays +1',
      (await page.getByTestId('composer-model-refresh').count()) === 1
      && (await page.evaluate(() => window.__vWrites.length)) === agyWritesBefore502 + 1);

    // Refresh #3: late server convergence arrives (rev bumped + gemini-4-argon-high applied) -> 0 extra writes, converges & unlocks!
    await page.evaluate(() => {
      const n = window.__vNodes.Agy;
      n.config_revision += 1;
      n.model = 'gemini-4-argon-high';
      n.model_effective = 'gemini-4-argon-high';
      n.last_update = { update_id: 'u_late_agy_502', status: 'applied', terminal: true, requested_model: 'gemini-4-argon-high' };
    });
    await page.getByTestId('composer-model-refresh').click();
    await page.waitForFunction(() => (document.querySelector('[data-testid="composer-model"]')?.textContent || '').trim() === 'gemini-4-argon-high'
      && !document.querySelector('[data-testid="composer-model-refresh"]'), null, { timeout: 5000 });
    ck('390 AGY dropped-response 502 converges via read-only refresh with 0 extra writes',
      (await page.evaluate(() => window.__vWrites.length)) === agyWritesBefore502 + 1);

    // Confirm writability restored after terminal convergence: switch to gemini-4-neon-high cleanly.
    await page.evaluate(() => { window.__vMode = 'applied'; });
    await page.getByTestId('composer-model-entry').click();
    await page.getByTestId('model-palette-acp-suggest-gemini-4-neon-high').waitFor({ timeout: 5000 });
    await page.getByTestId('model-palette-acp-suggest-gemini-4-neon-high').click();
    await page.waitForFunction(() => !document.querySelector('[data-testid="composer-model-status"]')
      && (document.querySelector('[data-testid="composer-model"]')?.textContent || '').trim() === 'gemini-4-neon-high', null, { timeout: 8000 });
    ck('390 AGY writability restores after terminal confirmation',
      (await page.evaluate(() => window.__vWrites.length)) === agyWritesBefore502 + 2);

    ck('390 AGY run has no page errors', errors.length === 0, errors.join(' | '));
    await ctx.close();
  }

  // =========================================================================
  // 4) DESKTOP 1280x900 NON-AGY ACP RESTART (#88053) — Stale update_id A & applied-with-old-effective MUST keep unconfirmed
  // =========================================================================
  {
    const { ctx, page, errors } = await openChat({ mobile: false, alias: '通信GrokACP' });
    await page.waitForFunction(() => (document.querySelector('[data-testid="composer-model"]')?.textContent || '').trim() === 'grok-3-fast', null, { timeout: 10000 });
    await page.waitForFunction(() => window.__vConfigReads >= 1, null, { timeout: 10000 });

    // Deterministic non-AGY ACP open-fill-save helper: wait for mount fetchNodeConfig and
    // the one-shot acpPrefilled useEffect (ComposerModelPalette.tsx:273/333) to settle before
    // filling, so the passive prefill cannot overwrite user input back to the previous model
    // and the mount readback cannot arrive out-of-order after save.
    const openAndSubmitAcpModel = async (expectedPrefill, nextModel) => {
      const readsBeforeOpen = await page.evaluate(() => window.__vConfigReads);
      await page.getByTestId('composer-model-entry').click();
      await page.getByTestId('model-palette-acp-input').waitFor({ timeout: 5000 });
      await page.waitForFunction(({ prevReads, prefill }) => {
        const input = document.querySelector('[data-testid="model-palette-acp-input"]');
        const save = document.querySelector('[data-testid="model-palette-acp-save"]');
        return window.__vConfigReads > prevReads
          && !document.querySelector('[data-testid="model-palette-unconfirmed"]')
          && !!input && input.value === prefill
          && !!save && save.getAttribute('aria-disabled') !== 'true';
      }, { prevReads: readsBeforeOpen, prefill: expectedPrefill }, { timeout: 5000 });
      await page.getByTestId('model-palette-acp-input').fill(nextModel);
      await page.waitForFunction(target => {
        const input = document.querySelector('[data-testid="model-palette-acp-input"]');
        return !!input && input.value === target;
      }, nextModel, { timeout: 5000 });
      await page.evaluate(() => new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r))));
      await page.getByTestId('model-palette-acp-save').click();
    };

    await page.evaluate(() => { window.__vMode = 'acp-restart-stale-id'; window.__vConfirmDelayMs = 0; });
    const grokWritesBefore = await page.evaluate(() => window.__vWrites.length);
    await openAndSubmitAcpModel('grok-3-fast', 'grok-4-reasoning');
    await page.getByTestId('composer-model-sheet').waitFor({ state: 'detached', timeout: 2000 });
    await page.getByTestId('composer-model-refresh').waitFor({ timeout: 5000 });
    ck('1280 non-AGY ACP restart with rev+1, config.model=B, stale update_id A & old model_effective enters 尚未确认 · 刷新状态',
      (await page.getByTestId('composer-model-refresh').innerText()).includes('尚未确认 · 刷新状态')
      && (await modelText(page)).trim() === 'grok-3-fast'
      && (await page.evaluate(() => window.__vWrites.length)) === grokWritesBefore + 1);

    // Reopen ACP panel while unconfirmed -> save disabled, clicking/submitting produces 0 extra writes (total writes stays +1).
    await page.getByTestId('composer-model-entry').click();
    await page.getByTestId('model-palette-unconfirmed').waitFor({ timeout: 5000 });
    const acpSaveDisabled = await page.getByTestId('model-palette-acp-save').getAttribute('aria-disabled');
    await page.getByTestId('model-palette-acp-input').fill('grok-4-other');
    await page.getByTestId('model-palette-acp-save').click({ force: true }).catch(() => {});
    await page.getByTestId('model-palette-acp-input').press('Enter').catch(() => {});
    await page.getByTestId('model-palette-close').click();
    await page.getByTestId('composer-model-sheet').waitFor({ state: 'detached', timeout: 2000 });
    ck('1280 non-AGY ACP unconfirmed locks reopened ACP picker against re-write (total writes stays +1)',
      acpSaveDisabled === 'true'
      && (await page.evaluate(() => window.__vWrites.length)) === grokWritesBefore + 1);

    // Refresh #1: config_revision > baseRevision & config.model=B, but last_update.update_id=A & model_effective=old -> MUST stay unconfirmed!
    const grokReadsBeforeStaleId = await page.evaluate(() => window.__vConfigReads);
    await page.getByTestId('composer-model-refresh').click();
    await page.waitForFunction(prev => window.__vConfigReads > prev, grokReadsBeforeStaleId, { timeout: 5000 });
    await page.waitForTimeout(120);
    ck('1280 non-AGY ACP refresh with stale update_id A + rev+1 + config.model=B keeps 尚未确认 · 刷新状态 (total writes stays +1)',
      (await page.getByTestId('composer-model-refresh').count()) === 1
      && (await page.getByTestId('composer-model-refresh').innerText()).includes('尚未确认 · 刷新状态')
      && (await page.evaluate(() => window.__vWrites.length)) === grokWritesBefore + 1);

    // Refresh #2: last_update.update_id=B & status=applied, but model_effective still old -> MUST stay unconfirmed!
    await page.evaluate(() => {
      window.__vNodes.Grok.last_update = {
        update_id: window.__vLastGrokUpdateId,
        status: 'applied',
        terminal: true,
        requested_model: 'grok-4-reasoning',
      };
    });
    const grokReadsBeforeOldEff = await page.evaluate(() => window.__vConfigReads);
    await page.getByTestId('composer-model-refresh').click();
    await page.waitForFunction(prev => window.__vConfigReads > prev, grokReadsBeforeOldEff, { timeout: 5000 });
    await page.waitForTimeout(120);
    ck('1280 non-AGY ACP refresh with update_id B applied + old model_effective keeps 尚未确认 · 刷新状态 (total writes stays +1)',
      (await page.getByTestId('composer-model-refresh').count()) === 1
      && (await page.getByTestId('composer-model-refresh').innerText()).includes('尚未确认 · 刷新状态')
      && (await page.evaluate(() => window.__vWrites.length)) === grokWritesBefore + 1);

    // Refresh #3: last_update.update_id=B terminal applied + model_effective=B -> unlocks via read-only refresh (0 extra writes)!
    await page.evaluate(() => { window.__vNodes.Grok.model_effective = 'grok-4-reasoning'; });
    await page.getByTestId('composer-model-refresh').click();
    await page.waitForFunction(() => (document.querySelector('[data-testid="composer-model"]')?.textContent || '').trim() === 'grok-4-reasoning'
      && !document.querySelector('[data-testid="composer-model-refresh"]'), null, { timeout: 5000 });
    ck('1280 non-AGY ACP matching update_id B terminal applied + effective model B unlocks via read-only refresh (0 extra writes)',
      (await page.evaluate(() => window.__vWrites.length)) === grokWritesBefore + 1);

    // Confirm writability restored: switch to grok-4-fast cleanly!
    await page.evaluate(() => { window.__vMode = 'applied'; });
    await openAndSubmitAcpModel('grok-4-reasoning', 'grok-4-fast');
    await page.getByTestId('composer-model-sheet').waitFor({ state: 'detached', timeout: 5000 });
    try {
      await page.waitForFunction(exp => window.__vWrites.length >= exp
        && (document.querySelector('[data-testid="composer-model"]')?.textContent || '').trim() === 'grok-4-fast'
        && !document.querySelector('[data-testid="composer-model-status"]')
        && !document.querySelector('[data-testid="composer-model-refresh"]'), grokWritesBefore + 2, { timeout: 5000 });
    } catch (err) {
      const diag = await page.evaluate(() => ({
        model: document.querySelector('[data-testid="composer-model"]')?.textContent?.trim() ?? null,
        unconfirmed: !!document.querySelector('[data-testid="model-palette-unconfirmed"]'),
        acpInput: document.querySelector('[data-testid="model-palette-acp-input"]')?.value ?? null,
        acpError: document.querySelector('[data-testid="model-palette-acp-error"]')?.textContent ?? null,
        acpNotice: document.querySelector('[data-testid="model-palette-acp-notice"]')?.textContent ?? null,
        writes: window.__vWrites.map(w => w.patch),
        grok: window.__vNodes.Grok ? {
          rev: window.__vNodes.Grok.config_revision,
          model: window.__vNodes.Grok.model,
          effective: window.__vNodes.Grok.model_effective,
          lastUpdate: window.__vNodes.Grok.last_update,
        } : null,
      }));
      console.error('DIAG non-AGY ACP restore timeout:', JSON.stringify(diag));
      throw err;
    }
    ck('1280 non-AGY ACP writability restores cleanly after read-only refresh unlock',
      (await page.evaluate(() => window.__vWrites.length)) === grokWritesBefore + 2);

    ck('1280 non-AGY ACP run has no page errors', errors.length === 0, errors.join(' | '));
    await ctx.close();
  }

  console.log(`${checks}/${checks} mounted #6159 composer variant checks passed`);
} finally {
  await browser.close();
  web.close();
}
