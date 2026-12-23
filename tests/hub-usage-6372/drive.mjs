import assert from 'node:assert/strict';
import { mkdirSync } from 'node:fs';
import { serveExport, initScript, findChromium, TEST_LOCALE, ANDROID_UA } from '../test-layout-sweep/harness.mjs';
const { chromium } = await import(process.env.PLAYWRIGHT_MODULE || 'playwright');
const { WEB_DIR, OUT } = process.env;
if (OUT) mkdirSync(OUT, { recursive: true });
const web = await serveExport(WEB_DIR);
const browser = await chromium.launch({ executablePath: findChromium(), headless: true });

function fixture({ theme, language }) {
  localStorage.setItem('anet.language.v1', language);
  localStorage.setItem('theme_mode_v1', theme);
  const network_id = 'net-sweep';
  const reports = [
    ['alpha', '开发助手', 1285000, 317000, 8117000, 92],
    ['beta', '文档助手', 345000, 162500, 300000, 54],
    ['gamma', '数据分析', 107900, 12100, 9300, 15],
    ['zero', '值班助手', 0, 0, 0, 0],
  ];
  window.usageReads = [];
  window.usageDirectoryReads = 0;
  // Hold just one old window's result while a newer one renders.
  const transport = window.__TAURI_INTERNALS__;
  const invoke = transport.invoke;
  let delayedId;
  transport.invoke = async (cmd, args) => {
    const r = await invoke(cmd, args);
    if (cmd === 'plugin:http|fetch' && window.holdNextPeriod &&
        new URL(args.clientConfig.url).pathname === '/api/token-usage') {
      window.holdNextPeriod = false;
      delayedId = r;
    }
    if (cmd === 'plugin:http|fetch_send' && args.rid === delayedId) {
      await new Promise(resolve => { window.releasePeriod = resolve; });
      window.oldPeriodReleased = true;
    }
    return r;
  };
  window.__routeOverride = (u, _body, method) => {
    if (u.pathname === '/api/auth/me') return { ok: true, current_network: network_id,
      user: { username: 'tester', role: 'member' }, networks: [{ network_id, member_role: 'member' }] };
    if (u.pathname === '/api/nodes' && u.searchParams.get('light') === '1') window.usageDirectoryReads++;
    if (u.pathname === '/api/nodes' && window.usageScenario === 'directory') return { __status: 503, ok: false };
    if (u.pathname === '/api/nodes') return { nodes: [
      ...reports.map(([node_id, alias]) => ({ node_id, alias })),
      { node_id: 'unknown', alias: '设计助手' },
      { node_id: 'omitted', alias: 'unrelated', network_id: 'net-other' },
    ] };
    if (u.pathname !== '/api/token-usage') return undefined;
    const get = k => u.searchParams.get(k);
    const hours = Number(get('since_hours'));
    const node_id = get('node_id');
    const nodes = reports.map(([id, alias, input, output, cache, turns]) => ({
      node_id: id, alias, input_tokens: input * hours / 24, output_tokens: output * hours / 24, cache_read_tokens: cache, turns,
    }));
    window.usageReads.push({ network: get('network_id'), hours, node_id, method, models: get('include_breakdown') });
    if (window.usageScenario === 'denied') return { __status: 403, ok: false, error: 'forbidden' };
    if (window.usageScenario === 'unsupported') return null;
    if (window.usageScenario === 'wrong') return { ok: true, network_id: 'net-other', since_hours: hours, nodes };
    if (window.usageScenario === 'large') return { ok: true, network_id, since_hours: hours, nodes: [
      { ...nodes[0], input_tokens: 249544737000, output_tokens: 47516952000, cache_read_tokens: 30067708299 },
    ] };
    if (window.usageScenario === 'empty') return { ok: true, network_id, since_hours: hours, nodes: [] };
    if (node_id) return { ok: true, network_id, node_id, since_hours: hours, nodes: nodes.filter(n => n.node_id === node_id),
      by_model: [{ model: 'model-a', input_tokens: 1075000, output_tokens: 225000, cache_read_tokens: 8117000 },
        { model: 'model-b', input_tokens: 210000, output_tokens: 92000 }] };
    return { ok: true, network_id, since_hours: hours, nodes };
  };
}

async function check(width, theme, language = 'zh') {
  const phone = width < 700;
  const ctx = await browser.newContext({ viewport: { width, height: width === 320 ? 650 : 910 },
    colorScheme: theme, locale: language === 'zh' ? TEST_LOCALE : 'en-US', ...(phone ? { userAgent: ANDROID_UA, hasTouch: true } : {}) });
  const page = await ctx.newPage();
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  page.setDefaultTimeout(6500);
  const settings = JSON.stringify({ theme, language });
  const stub = initScript.toString().replaceAll('http://mock-hub.invalid', 'https://hub.example.test');
  await page.addInitScript({ content: '(' + stub + ')(' + settings + ');(' + fixture + ')(' + settings + ');' });
  const get = id => page.getByTestId(id);
  const usage = name => get('usage-' + name);
  const snap = async name => {
    if (OUT) await page.screenshot({ path: OUT + '/' + width + '-' + theme + '-' + name + '.png', animations: 'disabled' });
  };
  try {
    await page.goto(web.url + '?safeAreaSim=0,0,0,0');
    if (phone) {
      await get('mobile-tab-settings').tap();
      await get('settings-tool-hubUsage').tap();
    } else {
      await get('desktop-rail').getByRole('tab', { name: '服务器', exact: true }).click();
      await get('server-nav-hubUsage').click();
    }
    await usage('filter-all').waitFor();
    await page.evaluate(() => document.fonts.ready);
    const expectExact = async (total, close = true) => {
      await usage('exact').click();
      assert.equal(await usage('exact-total').innerText(), total);
      if (close) await usage('exact').click();
    };
    const label = language === 'zh' ? '1065.6 万' : '10.66M';
    assert.equal(await usage('total').innerText(), label);
    assert.equal(await usage('cache').innerText(), language === 'zh' ? '842.6 万' : '8.43M');
    await expectExact('10,655,800', false);
    assert.equal(await usage('exact-cache').innerText(), '8,426,300');
    await usage('exact').click();
    assert.equal(await usage('row-unknown').count(), 0);
    await usage('filter-all').click();
    await usage('row-unknown').waitFor();
    assert.equal(await usage('amount-zero').innerText(), '0');
    assert.equal(await usage('amount-unknown').count(), 0);
    assert.equal(await usage('row-omitted').count(), 0);
    assert.equal(await page.evaluate(() => window.usageReads.some(r => r.node_id)), false);
    const checkWidth = async () => assert.deepEqual(await get('hub-usage').evaluate(el => [...el.querySelectorAll('*')]
      .filter(n => n.clientWidth && n.tagName !== 'INPUT' && getComputedStyle(n).whiteSpace !== 'nowrap' && n.scrollWidth > n.clientWidth + 1)
      .map(n => [n.dataset?.testid, n.clientWidth, n.scrollWidth, n.textContent.slice(0, 55)])), []);
    await checkWidth();
    await usage('filter-reported').click();
    await snap('summary');
    await usage('row-alpha').click();
    await usage('detail-alpha').getByText('model-a', { exact: true }).waitFor();
    assert.equal(await page.evaluate(() => window.usageReads.filter(r => r.node_id === 'alpha' && r.models === '1').length), 1);
    await checkWidth();
    assert.equal(await usage('node-exact-total').innerText(), '9,719,000');
    await snap('models');
    const displayModels = value => page.evaluate(show => {
      localStorage.setItem('anet.showModelInfo.v1', String(show));
      window.dispatchEvent(new Event('anet-model-display-changed'));
    }, value);
    await displayModels(false);
    await usage('detail-alpha').getByText('model-a', { exact: true }).waitFor({ state: 'detached' });
    assert.equal(await usage('node-exact-total').innerText(), '9,719,000');
    await usage('row-alpha').click();
    await usage('row-alpha').click();
    await usage('node-exact-total').waitFor();
    assert.equal(await page.evaluate(() => window.usageReads.filter(r => r.node_id === 'alpha' && r.models === '1').length), 1);
    await displayModels(true);
    await usage('detail-alpha').getByText('model-a', { exact: true }).waitFor();
    if (phone) await usage('toggle-search').click();
    await usage('search').fill('beta');
    assert.equal(await usage('row-alpha').count(), 0);
    assert.equal(await usage('total').innerText(), label);
    await usage('clear').click();
    if (phone) await usage('toggle-search').click();
    await usage('sort').click();
    assert((await usage('row-zero').boundingBox()).y < (await usage('row-alpha').boundingBox()).y);
    const directoryReads = await page.evaluate(() => window.usageDirectoryReads);
    await usage('period-168').click();
    await expectExact('24,032,800');
    await usage('period-720').click();
    await expectExact('75,311,300');
    await checkWidth();
    await snap('month');
    assert.equal(await page.evaluate(() => window.usageDirectoryReads), directoryReads);
    if (width === 320) {
      await page.evaluate(() => { window.usageScenario = 'large'; });
      await usage('refresh').click();
      await expectExact('327,129,397,299', false);
      assert.equal(await usage('total').innerText(), '327.1B');
      await snap('large');
      // RN Web can silently ellipsize a value despite adjustsFontSizeToFit.
      assert(await usage('exact-total').evaluate(el => el.scrollWidth <= el.clientWidth + 1 &&
        el.clientHeight < 1.6 * parseFloat(getComputedStyle(el).fontSize)), 'show every digit of a large total on one line');
      await page.evaluate(() => { window.usageScenario = ''; });
    }
    if (width === 390) {
      await page.evaluate(() => { window.holdNextPeriod = true; });
      await usage('period-24').click();
      await page.waitForFunction(() => !!window.releasePeriod);
      await usage('period-168').click();
      await expectExact('24,032,800', false);
      await page.evaluate(() => window.releasePeriod());
      await page.waitForFunction(() => window.oldPeriodReleased);
      await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
      assert.equal(await usage('exact-total').innerText(), '24,032,800');
      for (const scenario of ['denied', 'unsupported', 'wrong', 'empty', 'directory']) {
        await page.evaluate(v => { window.usageScenario = v; }, scenario);
        await usage('refresh').click();
        if (scenario === 'empty') {
          await usage('row-unknown').waitFor();
          assert.equal(await usage('total').innerText(), '—');
          assert.equal(await usage('filter-all').getAttribute('aria-selected'), 'true');
        } else if (scenario === 'directory') {
          await usage('row-alpha').waitFor();
          await page.getByText('节点目录暂不可用，仅显示已上报的节点。', { exact: true }).waitFor();
          assert.equal(await usage('filter-missing').count(), 0);
          assert.equal(await usage('filter-all').count(), 0);
        } else {
          await usage('error').waitFor();
          assert.equal(await usage('row-alpha').count(), 0);
        }
      }
      await page.evaluate(() => { window.usageScenario = ''; });
      await usage('refresh').click();
      await usage('row-alpha').waitFor();
    }
    if (phone) {
      await get('pane-back').tap();
      await get('settings-row-server').tap();
      await get('server-action-usage').tap();
      await usage('row-alpha').waitFor();
      await get('pane-back').tap();
      await get('server-action-usage').waitFor();
    }
    const reads = await page.evaluate(() => window.usageReads);
    assert(reads.every(r => r.network === 'net-sweep' && r.method === 'GET'));
    assert.deepEqual(errors, []);
    console.log('PASS', width, theme, language, reads.length, 'scoped reads');
  } catch (e) {
    console.log(width, errors.slice(-2), (await page.locator('body').innerText()).slice(-270));
    await snap('failed');
    throw e;
  } finally { await ctx.close(); }
}

try {
  await check(390, 'light');
  await check(1420, 'light');
  await check(320, 'dark', 'en');
  await check(1050, 'dark');
} finally { await browser.close(); web.close(); }
