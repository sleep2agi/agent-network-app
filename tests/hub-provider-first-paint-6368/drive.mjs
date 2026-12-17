// Actual provider screen with controlled synthetic Hub replies. No real login or inference.
import assert from 'node:assert/strict';
import { serveExport, initScript, findChromium, TEST_LOCALE } from '../test-layout-sweep/harness.mjs';
const { chromium } = await import(process.env.PLAYWRIGHT_MODULE || 'playwright');
const web = await serveExport(process.env.WEB_DIR);
const browser = await chromium.launch({ headless: true, executablePath: process.env.CHROMIUM_PATH || findChromium() });

function fixture() {
  localStorage.setItem('theme_mode_v1', 'light');
  localStorage.setItem('theme_style_v1', 'warm-glow');
  localStorage.setItem('anet.language.v1', 'zh');
  const envelope = value => ({ jsonrpc: '2.0', id: 1, result: { content: [{ type: 'text', text: JSON.stringify(value) }] } });
  const common = { protocol: 'openai-chat-completions', source: 'hub', enabled: true, models: ['example-model'],
    credential_present: true, compatible_runtimes: [], revision: 2, updated_at: Date.now() };
  const providers = [
    { ...common, id: 'dashscope', label: '阿里云百炼', baseUrl: 'https://dashscope.aliyuncs.com/compatible-mode/v1',
      verification: 'failed', verification_message: 'Connectivity probe timed out' },
    { ...common, id: 'deepseek', label: 'DeepSeek', baseUrl: 'https://api.deepseek.com/v1',
      verification: 'verified', verification_latency_ms: 285 },
  ];
  window.__catalogReads = 0;
  window.__routeOverride = (url, text) => {
    if (url.pathname === '/api/nodes' && url.searchParams.has('light')) return { nodes: [
      { node_id: 'n_demo', runtime: 'opencode-v2', opencode_generation: 'v2', alias: '演示节点', lifecycle_state: 'online' },
    ] };
    if (url.pathname === '/api/host-supervisors') return { ok: true, count: 1, daemons: [
      { daemon_node_id: 'd_demo', alias: '演示设备', online: true, hostname: 'demo', last_seen_at: new Date().toISOString() },
    ] };
    if (url.pathname !== '/mcp') return;
    const { name, arguments: a } = JSON.parse(text || '{}').params || {};
    if (name === 'list_network_secrets') return envelope({ ok: true, keys: [] });
    if (name === 'daemon_provider_snapshot' && a.action === 'hub_read') {
      window.__catalogReads++;
      if (window.__failCatalog) return envelope({ ok: false });
      return envelope({ ok: true, network_id: a.network_id, source: 'hub', secret_reference_supported: true, providers });
    }
  };
  const tauri = window.__TAURI_INTERNALS__;
  const invoke = tauri.invoke;
  const requests = new Map();
  window.__pending = [];
  window.__resume = () => window.__pending.splice(0).forEach(resume => resume());
  tauri.invoke = async (cmd, args) => {
    if (cmd === 'plugin:http|fetch') {
      const id = await invoke(cmd, args);
      requests.set(id, args.clientConfig);
      return id;
    }
    if (cmd === 'plugin:http|fetch_send') {
      const config = requests.get(args.rid);
      requests.delete(args.rid);
      const path = new URL(config.url).pathname;
      const catalog = path === '/mcp' && new TextDecoder().decode(new Uint8Array(config.data)).includes('hub_read');
      if (window.__hold === path || (window.__hold === 'catalog' && catalog)) await new Promise(resolve => window.__pending.push(resolve));
    }
    return invoke(cmd, args);
  };
}

try {
  const page = await browser.newPage({ viewport: { width: 390, height: 844 }, locale: TEST_LOCALE });
  page.setDefaultTimeout(6000);
  const errors = [];
  page.on('pageerror', e => errors.push(e.message));
  const stub = initScript.toString().replace('http://mock-hub.invalid', 'https://hub.example.test');
  await page.addInitScript({ content: '(' + stub + ')({theme:"light"});(' + fixture + ')();' });
  await page.goto(web.url + '?safeAreaSim=0,0,0,0');
  await page.getByText('示例-A', { exact: true }).first().waitFor();
  const get = id => page.getByTestId('hub-provider-' + id);
  const row = get('row-dashscope');
  await page.evaluate(() => {
    window.__hold = '/api/host-supervisors';
    window.__anetLayoutSweep.setScreen({ name: 'hubProviders' });
  });
  await page.waitForFunction(() => window.__catalogReads > 0 && window.__pending.length > 0);
  // Do not release the host response until both cards have actually appeared.
  await row.waitFor();
  assert.match(await row.innerText(), /Hub.*超时/);
  assert.match(await get('row-deepseek').innerText(), /285\s*ms/);
  assert.equal(await get('catalog-loading').count(), 0);
  assert.equal(await get('routes').count(), 0);
  await page.evaluate(() => document.fonts.ready);
  if (process.env.SHOT_DIR) await get('catalog').screenshot({ path: process.env.SHOT_DIR + '/catalog.png' });
  await get('target-preview').click();
  await get('hosts-loading').waitFor();
  await get('opencode-v2-apply').getByText('演示节点', { exact: true }).waitFor();
  await page.evaluate(() => { window.__hold = null; window.__resume(); });
  await get('target-d_demo').waitFor();
  await get('target-preview').click();

  // A stalled refresh leaves the previous values visible but read-only.
  await page.evaluate(() => { window.__hold = 'catalog'; });
  await get('refresh').click();
  await get('catalog-loading').waitFor();
  await page.waitForFunction(() => window.__pending.length > 0);
  assert(await row.isVisible());
  assert.equal(await get('edit-dashscope').getAttribute('aria-disabled'), 'true');
  await page.evaluate(() => { window.__hold = null; window.__resume(); });
  await get('catalog-loading').waitFor({ state: 'detached' });
  assert.notEqual(await get('edit-dashscope').getAttribute('aria-disabled'), 'true');

  // Catalog errors must offer a local retry and never masquerade as zero saved providers.
  await page.evaluate(() => { window.__failCatalog = true; });
  await get('refresh').click();
  await get('retry-catalog').waitFor();
  assert.equal(await get('empty-catalog').count(), 0);
  assert.equal(await row.count(), 0);
  await page.evaluate(() => { window.__failCatalog = false; });
  await get('retry-catalog').click();
  await row.waitFor();
  assert.equal(await page.evaluate(() => window.__catalogReads), 4);
  console.log('PASS independent catalog, host and V2 loading, refresh lock, recoverable read failure');
  assert.deepEqual(errors, []);
} finally {
  await browser.close();
  web.close();
}
