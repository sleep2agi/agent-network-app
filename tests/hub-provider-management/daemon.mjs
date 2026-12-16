// Actual export, compiled app. Only the upstream HTTP responses are synthetic.
import assert from 'node:assert/strict';
import { mkdirSync } from 'node:fs';
import { serveExport, initScript, findChromium, TEST_LOCALE } from '../test-layout-sweep/harness.mjs';
const { chromium } = await import(process.env.PLAYWRIGHT_MODULE || 'playwright');
const web = await serveExport(process.env.WEB_DIR);
const browser = await chromium.launch({ headless: true, executablePath: findChromium() });
const out = process.env.PROBE_SCREENSHOTS;
if (out) mkdirSync(out, { recursive: true });
try {
  for (const [width, height, theme] of [[1440, 1050, 'light'], [390, 844, 'dark'], [320, 740, 'light']]) {
    const ctx = await browser.newContext({ locale: TEST_LOCALE, viewport: { width, height }, colorScheme: theme });
    const page = await ctx.newPage();
    const errors = [];
    page.on('pageerror', err => errors.push(String(err)));
    page.setDefaultTimeout(7500);
    await page.addInitScript(initScript, { theme });
    await page.addInitScript(() => {
      window.probes = [];
      window.__routeOverride = (url, text) => {
        const envelope = value => ({ jsonrpc: '2.0', id: 1, result: { content: [{ type: 'text', text: JSON.stringify(value) }] } });
        if (url.pathname === '/api/host-supervisors') return {
          ok: true, count: 5,
          daemons: ['上海工作站', '成都开发机', '新加坡', '杭州笔记本', '旧版守护节点'].map((alias, i) => ({
            daemon_node_id: 'd_' + i, alias, online: i !== 3,
            ...(i === 4 ? {} : { provider_reachability: 'provider_reachability_v1' }),
          })),
        };
        if (url.pathname === '/api/providers/bailian/daemon-test') {
          const args = JSON.parse(text);
          window.probes.push(args);
          return { ok: true, network_id: 'net-sweep', provider_id: 'bailian', source: 'daemon',
            latency_ms: 41, ...args, ...(args.daemon_node_id === 'd_2'
              ? { status: 'timeout', http_status: null } : { status: 'http', http_status: args.daemon_node_id === 'd_0' ? 403 : 200 }) };
        }
        if (url.pathname !== '/mcp') return;
        const { name, arguments: a } = JSON.parse(text || '{}').params || {};
        if (name === 'list_network_secrets') return envelope({ ok: true, keys: [] });
        if (name === 'daemon_provider_snapshot' && a.action === 'hub_read') return envelope({
          ok: true, source: 'hub', network_id: a.network_id, providers: [{
            id: 'bailian', label: '阿里云百炼', baseUrl: 'https://dashscope.aliyuncs.com/compatible-mode/v1',
            enabled: true, models: ['qwen-plus', 'qwen-max'], protocol: 'openai-chat-completions',
            revision: 3, source: 'hub', credential_present: true, compatible_runtimes: [], updated_at: Date.now(),
            verification: 'failed', verification_message: 'Connectivity probe timed out',
          }],
        });
      };
    });
    await page.goto(web.url + '?safeAreaSim=0,0,0,0');
    await page.waitForFunction(() => !!window.__anetLayoutSweep);
    await page.getByText('示例-A', { exact: true }).first().waitFor();
    await page.evaluate(() => window.__anetLayoutSweep.setScreen({ name: 'serverPending', tab: 'provider' }));
    const card = page.getByTestId('hub-provider-row-bailian');
    await card.waitFor().catch(async e => { console.log(errors, (await page.locator('body').innerText()).slice(-450)); throw e; });
    assert.match(await card.innerText(), /Hub 连接服务商超时/);
    const id = 'provider-daemons-bailian';
    await page.getByTestId(id).click();
    assert.deepEqual(await page.evaluate(() => window.probes), []);
    await page.getByTestId(id + '-test-d_0').click();
    await page.getByTestId(id + '-row-d_0').getByText(/HTTP 403/).waitFor();
    assert.deepEqual(await page.evaluate(() => window.probes), [{ daemon_node_id: 'd_0', revision: 3, protocol: 'openai-chat-completions' }]);
    await page.getByTestId(id + '-all').click();
    await page.getByTestId(id + '-row-d_2').getByText(/节点连接服务商超时/).waitFor();
    const names = await page.evaluate(() => window.probes.map(p => p.daemon_node_id).sort());
    assert.deepEqual(names, ['d_0', 'd_0', 'd_1', 'd_2']);
    const text = await card.innerText();
    assert.match(text, /Hub 连接服务商超时/);
    assert.match(text, /HTTP 200/);
    assert.match(text, /离线/);
    assert.match(text, /需升级/);
    assert(!text.includes('Connectivity probe timed out'));
    assert(await card.evaluate(el => el.scrollWidth <= el.clientWidth + 1));
    assert.deepEqual(errors, []);
    if (out) await card.screenshot({ path: out + '/' + width + '-' + theme + '.png' });
    console.log(width, theme, 'PASS: Hub timeout independent, 403 + 200 + daemon timeout, offline and unsupported not dispatched');
    await ctx.close();
  }
} finally { await browser.close(); web.close(); }
