// Actual exported React page, synthetic native HTTP/Hub responses, Docker Chromium.
// Does not prove a real Hub, native installation, model access or inference.
import assert from 'node:assert/strict';
import { mkdirSync } from 'node:fs';
import { serveExport, initScript, findChromium, TEST_LOCALE } from '../test-layout-sweep/harness.mjs';
const { chromium } = await import(process.env.PLAYWRIGHT_MODULE || 'playwright');
const web = await serveExport(process.env.WEB_DIR);
const browser = await chromium.launch({ headless: true, executablePath: findChromium() });
let passed = 0;
const entryOnly = process.env.ENTRY_ONLY === '1';
const httpOnly = process.env.HTTP_ONLY === '1';
const cases = entryOnly
  ? [
      ['light', { width: 390, height: 844 }], ['dark', { width: 390, height: 844 }],
      ['light', { width: 320, height: 690 }],
      ['light', { width: 1280, height: 800 }], ['dark', { width: 1280, height: 800 }],
    ]
  : [['light', { width: 1200, height: 900 }], ['dark', { width: 390, height: 844 }]];
try {
  for (const [theme, viewport] of cases) {
    const desktopEntry = entryOnly && viewport.width >= 1200;
    const english = viewport.width === 320 || (desktopEntry && theme === 'dark');
    const ctx = await browser.newContext({ locale: english ? 'en-US' : TEST_LOCALE, viewport, colorScheme: theme }); const page = await ctx.newPage();
    const errors = []; page.on('pageerror', e => errors.push(String(e)));
    const fixture = httpOnly ? initScript : initScript.toString().replace('http://mock-hub.invalid', 'http://127.0.0.1:9200');
    await page.addInitScript({ content: `(${fixture})({theme:${JSON.stringify(theme)}});` });
    await page.addInitScript(value => localStorage.setItem('theme_mode_v1', value), theme);
    await page.addInitScript(() => {
      const envelope = value => ({ jsonrpc: '2.0', id: 1, result: { content: [{ type: 'text', text: JSON.stringify(value) }] } });
      window.__hubProviders = []; window.__hubWrites = []; window.__hubBindings = []; window.__receiptMode = 'ok';
      let daemonRevision = 0, daemonProviders = [], counter = 0; const requests = new Map();
      const request = (daemonId, providers) => {
        const id = `dps_00000000-0000-0000-0000-${String(++counter).padStart(12, '0')}`;
        requests.set(id, { ok: true, request_id: id, daemon_node_id: daemonId, status: 'succeeded', observed_at: Date.now(),
          snapshot: { network_id: 'net-sweep', daemon_node_id: daemonId, source: 'daemon', revision: daemonRevision, providers } });
        return { ok: true, request_id: id, daemon_node_id: daemonId, status: 'pending' };
      };
      window.__routeOverride = (url, text) => {
        if (url.pathname === '/api/status' && window.innerWidth === 390) return { ok: true, sessions: Array.from({ length: 12 }, (_, i) => ({
          alias: i === 0 ? '示例-A' : `示例机器-${i}`, node_id: `n_phone_${i}`, hostname: `phone-host-${i}`,
          status: 'idle', agent: 'claude-code', updated_at: new Date().toISOString(),
          cpu_load_1min: 2, cpu_cores: 4, mem_total_gb: 16, mem_used_gb: 8, mem_avail_gb: 8,
          disk_total_gb: 100, disk_used_gb: 50, disk_avail_gb: 50,
        })) };
        if (url.pathname === '/api/host-supervisors') return {
          ok: true, count: 7,
          daemons: Array.from({ length: 7 }, (_, i) => ({
            daemon_node_id: 'd_sweep_' + (i + 1), alias: '示例-守护-' + (i + 1),
            hostname: 'office-' + (i + 1), online: true, last_seen_at: new Date().toISOString(),
          })),
        };
        if (url.pathname !== '/mcp') return;
        const { name, arguments: a } = JSON.parse(text || '{}').params || {};
        if (name === 'list_network_secrets') return envelope({ ok: true, keys: ['SHARED_API_KEY'] });
        if (name === 'daemon_provider_snapshot' && a.action.startsWith('hub_')) {
          if (a.action === 'hub_read') return envelope({ ok: true, network_id: a.network_id, source: 'hub', secret_reference_supported: true, providers: window.__hubProviders });
          if (a.action === 'hub_put') {
            window.__lastHubProviderWrite = { hub: url.origin, baseUrl: a.provider.baseUrl };
            window.__hubWrites.push({ network_id: a.network_id, revision: a.revision, id: a.provider.id, secretKeyRef: a.provider.secretKeyRef, hadKey: Object.hasOwn(a.provider, 'key') });
            const { key, secretKeyRef, ...publicConfig } = a.provider;
            const saved = { ...publicConfig, revision: a.revision + 1, updated_at: Date.now(), source: 'hub', credential_present: true,
              verification: 'not_checked', compatible_runtimes: a.provider.protocol === 'openai-responses' ? ['codex-tui'] : [], ...(secretKeyRef ? { secret_key_ref: secretKeyRef } : {}) };
            window.__hubProviders = [saved]; return envelope({ ok: true, network_id: a.network_id, provider: saved });
          }
          if (a.action === 'hub_bind') {
            window.__hubBindings.push(a); const source = window.__hubProviders.find(p => p.id === a.id);
            const targetId = 'hub_' + 'a'.repeat(24); daemonRevision++;
            daemonProviders = [{ id: targetId, label: `Hub · ${source.label}`, enabled: true, runtimes: [{ runtime: 'codex-tui', auth: [{
              id: 'hub_key', kind: 'api_key', models: source.models, baseUrl: source.baseUrl, credential_present: true,
              verification: 'not_checked', application: 'not_applied' }] }] }];
            const pending = request(a.provider.daemon_node_id, daemonProviders);
            return envelope({ ...pending, provider_reference: { network_id: a.network_id, id: a.id, revision: a.revision, daemon_provider_id: targetId } });
          }
        }
        if (name === 'daemon_provider_snapshot') {
          if (a.action === 'refresh') return envelope(request(a.id, daemonProviders));
          if (a.action === 'read') {
            const result = requests.get(a.id);
            if (window.__receiptMode === 'wrong' && result?.snapshot.providers.length) return envelope({ ...result, daemon_node_id: 'foreign-daemon' });
            return envelope(result);
          }
        }
      };
    });
    await page.goto(`${web.url}?safeAreaSim=0,0,0,0`);
    await page.waitForFunction(() => !!window.__anetLayoutSweep);
    await page.getByText('示例-A', { exact: true }).first().waitFor();
    if (entryOnly || viewport.width === 390) {
      await page.evaluate(() => window.__anetLayoutSweep.setScreen({ name: 'server' }));
      const entry = page.getByTestId('server-action-providers');
      await entry.waitFor();
      const box = await entry.boundingBox();
      assert(box && box.y >= 0 && box.y + box.height <= viewport.height,
        `Provider entry must be in the first viewport, without scrolling: ${JSON.stringify(box)}`); passed++;
      assert.equal(await page.getByTestId(desktopEntry ? 'server-two-column' : 'server-one-column').count(), 1); passed++;
      if (viewport.width === 320) {
        assert.equal(await entry.getAttribute('aria-label'), 'Model providers'); passed++;
        assert(box.height >= 44 && box.height <= 52, `Compact touch target: ${box.height}`); passed++;
      }
      const sidebar = page.getByTestId('server-nav-hubProviders');
      if (desktopEntry) {
        const label = english ? 'Model providers' : '模型服务商';
        assert.equal(await entry.getAttribute('aria-label'), label); passed++;
        assert((await sidebar.innerText()).includes(label)); passed++;
        assert.equal(await sidebar.getAttribute('aria-selected'), 'false'); passed++;
        const details = await page.getByTestId('server-connection').innerText();
        assert(details.includes(english ? 'Network' : '网络') && details.includes(english ? 'Duration' : '已连接')); passed++;
      }
      mkdirSync('/tmp/hub-provider-screenshots', { recursive: true });
      await page.screenshot({ path: `/tmp/hub-provider-screenshots/${desktopEntry ? 'desktop' : viewport.width === 320 ? 'compact' : 'phone'}-entry-${theme}.png` });
      // Real viewport tap: locator.click() would auto-scroll and hide this regression.
      await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
      await page.getByTestId('hub-providers-real').waitFor(); passed++;
      assert.equal(await page.evaluate(() => window.__hubWrites.length), 0); passed++;
      assert.equal(await page.evaluate(() => window.__hubBindings.length), 0); passed++;
      if (desktopEntry) {
        assert.equal(await sidebar.getAttribute('aria-selected'), 'true'); passed++;
        await page.getByTestId('server-nav-overview').click();
      } else {
        await page.getByRole('button', { name: english ? 'Back' : '返回', exact: true }).click();
      }
      await page.getByTestId('server-header').waitFor(); passed++;
      assert.deepEqual(await page.evaluate(() => [window.__hubWrites.length, window.__hubBindings.length]), [0, 0]); passed++;
      if (entryOnly) { assert.deepEqual(errors, []); passed++; await ctx.close(); continue; }
    }
    await page.evaluate(() => window.__anetLayoutSweep.setScreen({ name: 'serverPending', tab: 'provider' }));
    await page.getByTestId('hub-providers-real').waitFor({ timeout: 8000 }).catch(async error => {
      console.log('Synthetic page diagnostic', JSON.stringify({ errors, body: (await page.locator('body').innerText()).slice(0, 1200) }));
      throw error;
    });
    assert.equal(await page.getByTestId('hub-providers-real').evaluate(el => getComputedStyle(el).backgroundColor),
      theme === 'dark' ? 'rgb(20, 18, 16)' : 'rgb(250, 246, 240)'); passed++;
    const baseUrl = httpOnly ? 'http://api.example.test/v1' : 'https://api.example.test/v1';
    if (httpOnly) {
      await page.getByTestId('hub-provider-http-advisory').waitFor();
      assert((await page.getByTestId('hub-provider-http-advisory').innerText()).includes('仍可继续保存和下发')); passed++;
      assert.equal(await page.evaluate(() => window.__hubWrites.length), 0); passed++;
    }
    // A fresh provider page should ask for a service, not credentials for an unknown endpoint.
    await page.getByTestId('hub-provider-empty-catalog').waitFor();
    assert.equal(await page.getByTestId('hub-provider-field-key').count(), 0);
    assert.equal(await page.getByTestId('hub-provider-advanced-panel').count(), 0);
    assert.equal(await page.getByTestId('hub-provider-target-d_sweep_1').count(), 0);
    assert.equal(await page.getByTestId('hub-provider-opencode-v2-apply').count(), 0);
    const presets = page.getByTestId('hub-provider-presets').getByRole('button');
    const sizes = await presets.evaluateAll(items => items.map(el => {
      const r = el.getBoundingClientRect();
      return [r.left, r.top, r.width, r.height, r.right <= innerWidth && r.left >= 0];
    }));
    assert.equal(sizes.length, 9);
    assert.equal(new Set(sizes.map(r => r[1])).size, 3);
    assert(sizes.every(r => r[2] >= 44 && r[3] >= 44 && r[4])); passed += 7;
    await page.getByTestId('hub-provider-target-preview').click();
    await page.getByTestId('hub-provider-target-d_sweep_1').waitFor();
    assert.equal(await page.getByTestId('hub-provider-target-d_sweep_1').getAttribute('aria-disabled'), 'true');
    await page.getByTestId('hub-provider-target-preview').click();
    assert.equal(await page.evaluate(() => window.__hubWrites.length), 0); passed += 2;
    await page.getByTestId('hub-provider-preset-custom').click();
    for (const [field, value] of Object.entries({ id: 'shared', label: 'Shared fixture', baseUrl, models: 'model-a, model-b', key: 'TEST-ONLY-hub-key' })) await page.getByTestId(`hub-provider-field-${field}`).fill(value);
    if (httpOnly) { await page.getByTestId('hub-provider-endpoint-advisory').waitFor(); passed++; }
    const responses = page.getByTestId('hub-provider-protocol-openai-responses');
    await responses.click();
    assert.equal(await responses.getAttribute('aria-checked'), 'true'); passed++;
    await page.getByTestId('hub-provider-save').click();
    await page.getByTestId('hub-provider-row-shared').waitFor();
    assert.equal(await page.getByTestId('hub-provider-field-key').inputValue(), ''); passed++;
    assert.equal(await page.evaluate(() => window.__hubWrites.length), 1); passed++;
    assert.equal(await page.evaluate(() => window.__hubBindings.length), 0); passed++;
    await page.getByTestId('hub-provider-choose-shared').click();
    await page.getByTestId('hub-provider-target-d_sweep_1').click();
    await page.getByTestId('hub-provider-review-distribution').click();
    await page.getByTestId('hub-provider-distribution-review').waitFor();
    await page.getByTestId('hub-provider-new').click();
    assert.equal(await page.getByTestId('hub-provider-distribution-review').count(), 0);
    assert.equal(await page.getByTestId('hub-provider-target-d_sweep_1').count(), 0);
    assert.equal(await page.evaluate(() => window.__hubBindings.length), 0); passed += 3;
    await page.getByTestId('hub-provider-choose-shared').click();
    await page.getByTestId('hub-provider-target-search').fill('office-1');
    assert.equal(await page.getByTestId('hub-provider-target-d_sweep_2').count(), 0);
    assert.equal(await page.getByTestId('hub-provider-select-all-hosts').count(), 0);
    await page.getByTestId('hub-provider-target-d_sweep_1').click();
    await page.getByTestId('hub-provider-target-search').fill('office-2');
    assert.equal(await page.getByTestId('hub-provider-target-d_sweep_1').count(), 0);
    assert.match(await page.getByTestId('hub-provider-target-total').innerText(), /1 \/ 7/);
    await page.getByTestId('hub-provider-target-search').fill(''); passed += 4;
    await page.getByTestId('hub-provider-review-distribution').click();
    assert.equal(await page.evaluate(() => window.__hubBindings.length), 0); passed++;
    const review = page.getByTestId('hub-provider-distribution-review');
    const reviewText = await review.innerText();
    assert(reviewText.includes('Shared fixture · shared')); passed++;
    assert(reviewText.includes('配置版本 1') && reviewText.includes('openai-responses')); passed++;
    assert(reviewText.includes('model-a, model-b')); passed++;
    assert(reviewText.includes('目标 Daemon（1 台）') && reviewText.includes('d_sweep_1')); passed++;
    await page.getByTestId('hub-provider-cancel-distribution').click();
    assert.equal(await review.count(), 0); passed++;
    assert.equal(await page.evaluate(() => window.__hubBindings.length), 0); passed++;
    await page.getByTestId('hub-provider-review-distribution').click();
    await page.getByTestId('hub-provider-target-d_sweep_1').click();
    assert.equal(await review.count(), 0); passed++;
    await page.getByTestId('hub-provider-target-d_sweep_1').click();
    await page.getByTestId('hub-provider-review-distribution').click();
    await page.getByTestId('hub-provider-confirm-distribution').click();
    const receipt = page.getByTestId('hub-provider-receipt-d_sweep_1');
    // The receipt appears during delivery, before daemon readback has finished.
    await receipt.getByText(/未应用到节点/).waitFor({ timeout: 8000 });
    assert((await receipt.innerText()).includes('未应用到节点')); passed++;
    assert.equal(await page.evaluate(() => window.__hubBindings.length), 1); passed++;
    assert(!(await page.getByTestId('hub-providers-real').innerText()).includes('TEST-ONLY-hub-key')); passed++;
    if (httpOnly) {
      assert.deepEqual(await page.evaluate(() => window.__lastHubProviderWrite), { hub: 'http://mock-hub.invalid', baseUrl }); passed++;
      assert.deepEqual(errors, []); passed++;
      mkdirSync('/tmp/hub-provider-screenshots', { recursive: true });
      await page.screenshot({ path: `/tmp/hub-provider-screenshots/http-${theme}.png`, fullPage: true });
      await ctx.close(); continue;
    }
    if (theme === 'light') {
      await page.evaluate(() => { window.__receiptMode = 'wrong'; });
      await page.getByTestId('hub-provider-review-distribution').click(); await page.getByTestId('hub-provider-confirm-distribution').click();
      await page.waitForFunction(() => document.querySelector('[data-testid="hub-provider-receipt-d_sweep_1"]')?.textContent.includes('未确认'));
      assert((await receipt.innerText()).includes('未确认')); passed++;
    }
    assert.deepEqual(errors, []); passed++;
    await page.getByTestId('hub-provider-edit-shared').click();
    await page.getByTestId('hub-provider-credential-reference').click();
    await page.getByTestId('hub-provider-secret-SHARED_API_KEY').click();
    assert.equal(await page.getByTestId('hub-provider-field-key').count(), 0); passed++;
    await page.getByTestId('hub-provider-save').click();
    await page.waitForFunction(() => window.__hubWrites.length === 2);
    assert.deepEqual(await page.evaluate(() => window.__hubWrites[1]), { network_id: 'net-sweep', revision: 1, id: 'shared', secretKeyRef: 'SHARED_API_KEY', hadKey: false }); passed++;
    await page.getByTestId('hub-provider-choose-shared').click();
    await page.getByTestId('hub-provider-target-d_sweep_1').click();
    await page.getByTestId('hub-provider-review-distribution').click();
    const bindingCount = await page.evaluate(() => window.__hubBindings.length);
    await page.evaluate(() => { window.__receiptMode = 'ok'; });
    await page.getByTestId('hub-provider-confirm-distribution').click();
    await page.waitForFunction(n => window.__hubBindings.length === n + 1, bindingCount);
    await page.waitForFunction(() => document.querySelector('[data-testid="hub-provider-receipt-d_sweep_1"]')?.textContent.includes('未应用到节点')); passed++;
    mkdirSync('/tmp/hub-provider-screenshots', { recursive: true });
    await page.screenshot({ path: `/tmp/hub-provider-screenshots/${theme}.png`, fullPage: true });
    const el = name => page.getByTestId('hub-provider-' + name);
    await el('receipt-d_sweep_1-toggle').click();
    const detail = await el('receipt-d_sweep_1-details').innerText();
    assert.match(detail, /Codex TUI/);
    assert.match(detail, /OpenAI Responses/);
    assert.doesNotMatch(detail, /SHARED_API_KEY|TEST-ONLY-hub-key/);
    assert.equal(await page.evaluate(() => window.__hubBindings.length), bindingCount + 1);
    passed += 4;

    // A slow reply under A must never appear on B for the same node.
    await page.evaluate(() => {
      const route = window.__routeOverride;
      const now = Date.now;
      window.clockAdvance = 0;
      Date.now = () => now() + window.clockAdvance;
      window.__hubProviders.push({ ...window.__hubProviders[0], id: 'alternate', label: 'Another fixture' });
      window.delivery = { posts: 0, reads: 0, pending: true };
      window.__routeOverride = (url, text, method) => {
        if (url.pathname === '/api/nodes') return { ok: true, count: 1, nodes: [{
          alias: 'Example', node_id: 'n_demo', lifecycle_state: 'running', opencode_generation: 'v2',
          runtime: 'opencode-cli', version: '2.5.2', config_revision: 1, config_snapshot: {},
        }] };
        if (!url.pathname.startsWith('/api/nodes/n_demo/opencode-v2/provider')) return route(url, text, method);
        const d = window.delivery;
        if (method === 'POST') {
          d.posts++;
          d.id = JSON.parse(text).hubProviderId;
        } else d.reads++;
        return { ok: true, request_id: 'request_' + d.posts, status: d.pending ? 'pending' : 'succeeded',
          result: d.pending ? undefined : { hubProviderId: d.id, created: true,
            apply: { strategy: 'controlled_restart', requiresRestart: true } } };
      };
    });
    await el('refresh').click();
    await el('choose-alternate').waitFor();
    await el('choose-shared').click();
    const apply = el('apply-opencode-n_demo');
    const ack = el('opencode-receipt-n_demo');
    await apply.click();
    await page.waitForFunction(() => window.delivery.reads > 0);
    await el('choose-alternate').click();
    await page.evaluate(() => { window.delivery.pending = false; });
    await page.waitForFunction(() => document.querySelector('[data-testid="hub-provider-apply-opencode-n_demo"]')?.disabled === false);
    assert.equal(await ack.count(), 0);
    await el('choose-shared').click();
    await ack.getByText('已写入，等待重启', { exact: true }).waitFor();
    await el('opencode-receipt-n_demo-toggle').click();
    const reply = await ack.innerText();
    assert.match(reply, /Shared fixture/);
    assert.match(reply, /OpenCode V2/);
    assert.doesNotMatch(reply, /Another fixture|SHARED_API_KEY/);
    assert.equal(await page.evaluate(() => window.delivery.posts), 1);
    passed += 5;

    // Pass the client's 65 s deadline without waiting in real time. Recheck is GET-only.
    await page.evaluate(() => { window.delivery.pending = true; window.delivery.reads = 0; });
    await apply.click();
    await page.waitForFunction(() => window.delivery.reads > 0);
    await page.evaluate(() => { window.clockAdvance = 70000; });
    const query = el('opencode-receipt-n_demo-check');
    await query.waitFor();
    assert.match(await ack.innerText(), /下发未确认/);
    const reads = await page.evaluate(() => { window.delivery.pending = false; return window.delivery.reads; });
    await query.click();
    await ack.getByText('已写入，等待重启', { exact: true }).waitFor();
    assert.equal(await page.evaluate(() => window.delivery.reads), reads + 1);
    assert.equal(await page.evaluate(() => window.delivery.posts), 2);
    assert.deepEqual(errors, []);
    passed += 4;
    await ctx.close();
  }
  console.log(httpOnly ? `PASS HTTP Provider core: ${passed} assertions, HTTP advisory/save/confirm/bind/readback, synthetic transport`
    : entryOnly
    ? `PASS phone + desktop Provider entry: ${passed}/52 assertions, light + dark, visible/tap/selection/back/zero writes`
    : `PASS Hub Provider real page: ${passed}/106 assertions, desktop/light + phone/dark (entry + palette asserted)`);
} finally { await browser.close(); web.close(); }
