// Settings → Hub tools, using a real phone layout and an in-page Hub fixture.
import assert from 'node:assert/strict';
import { mkdirSync } from 'node:fs';
import { serveExport, initScript, findChromium, ANDROID_UA, TEST_LOCALE } from '../test-layout-sweep/harness.mjs';

const { chromium } = await import(process.env.PLAYWRIGHT_MODULE || 'playwright');
const { WEB_DIR, OUT } = process.env;
if (!WEB_DIR) throw new Error('WEB_DIR must point to an Expo web export');
if (OUT) mkdirSync(OUT, { recursive: true });
const web = await serveExport(WEB_DIR);
const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH || findChromium(), args: ['--no-sandbox'] });

function mockHub({ theme, language, network, member, large, grouped }) {
  localStorage.setItem('anet.language.v1', language);
  localStorage.setItem('theme_mode_v1', theme);
  localStorage.setItem('theme_style_v1', 'warm-glow');
  if (large) localStorage.setItem('ui_scale_v1', JSON.stringify({ fontSize: 'large', density: 'comfortable' }));
  const envelope = value => ({ jsonrpc: '2.0', id: 1, result: { content: [{ type: 'text', text: JSON.stringify(value) }] } });
  const reads = window.toolReads = [], writes = window.toolWrites = [];
  window.__routeOverride = (url, body, method) => {
    if (url.pathname === '/api/auth/me') return {
      ok: true, user: { username: 'tester' }, current_network: network,
      networks: [{ network_id: network, name: '设计团队', member_role: member ? 'member' : 'owner' }],
    };
    if (url.pathname === '/api/secrets') {
      if (method !== 'GET') writes.push(method);
      reads.push({ key: 'metadata', network: url.searchParams.get('network_id') });
      if (member) return { __status: 403, ok: false };
      if (window.keyResponse === 'offline') throw new TypeError('Network request failed at https://private.example.test');
      if (window.keyResponse === 'unsupported') return { __status: 404, ok: false };
      if (window.keyResponse === 'ready') return { ok: true, keys: [
        { key: 'OPENAI_API_KEY', description: '代码助手', active_grants_count: 3, synced_grants_count: 3, version: 2, fingerprint: 'abc123' },
        { key: 'ANTHROPIC_API_KEY', description: '团队模型服务', active_grants_count: 2, synced_grants_count: 2 },
        { key: 'DASHSCOPE_API_KEY', description: '语音合成', active_grants_count: 0 },
        { key: large ? 'A'.repeat(64) : 'GITHUB_TOKEN', active_grants_count: 4, synced_grants_count: 2, delivery_mode: 'memory_only' },
      ].map((row, i) => ({ ...row, group_name: grouped && i < 2 ? '模型服务' : null })) };
      return { ok: true, keys: [] };
    }
    if (url.pathname !== '/mcp') return;
    const { name, arguments: a } = JSON.parse(body || '{}').params || {};
    if (name === 'list_network_secrets') {
      reads.push({ key: 'vault', network: a.network_id });
      return envelope({ ok: true, keys: [] });
    }
    if (name === 'daemon_provider_snapshot' && a.action === 'hub_read') {
      reads.push({ key: 'providers', network: a.network_id });
      return envelope({ ok: true, network_id: a.network_id, source: 'hub', secret_reference_supported: true, providers: [] });
    }
    if (name === 'daemon_provider_snapshot' || /secret/.test(name || '')) writes.push(name);
  };
}

async function check({ width, height, theme, language = 'zh', member = false, large = false, grouped = false, network = 'net-sweep' }) {
  const context = await browser.newContext({
    locale: language === 'zh' ? TEST_LOCALE : 'en-US', viewport: { width, height },
    colorScheme: theme, userAgent: ANDROID_UA, hasTouch: true, deviceScaleFactor: width === 416 ? 2.8125 : 1,
  });
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', e => errors.push(e.message));
  page.setDefaultTimeout(7500);
  const cfg = { theme, language, member, large, network, grouped };
  const stub = initScript.toString().replaceAll('net-sweep', network).replaceAll('http://mock-hub.invalid', 'https://team.example.test');
  await page.addInitScript({ content: '(' + stub + ')(' + JSON.stringify(cfg) + ');(' + mockHub + ')(' + JSON.stringify(cfg) + ');' });
  const byId = id => page.getByTestId(id);
  const snap = async tag => {
    if (OUT) await page.screenshot({ path: OUT + '/' + [width, theme, language, tag].join('-') + '.png', animations: 'disabled' });
  };
  try {
    await page.goto(web.url + (width === 416 ? '?safeAreaSim=44,0,21,0' : '?safeAreaSim=32,0,24,0'), { waitUntil: 'domcontentloaded' });
    if (width >= 700) {
      await byId('nav-rail-settings').click();
      await byId('settings-sidebar').waitFor();
      assert.equal(await byId('settings-hub-tools').count(), 0);
      assert.equal(await byId('settings-row-server').count(), 0);
      assert.deepEqual(errors, []);
      return;
    }
    await byId('mobile-tab-settings').tap();
    const bar = byId('settings-hub-tools');
    await bar.waitFor();
    await page.evaluate(() => document.fonts.ready);
    await page.waitForFunction(() => document.querySelector('[data-testid="settings-row-account"]')?.getBoundingClientRect().width > 0);
    const profile = await byId('settings-row-account').boundingBox();
    const box = await bar.getByTestId('settings-kit-card').boundingBox();
    const general = await byId('settings-row-appearance').boundingBox();
    assert.ok(box.y >= profile.y + profile.height - 1 && box.y + box.height <= general.y + 1);
    assert.ok(box.y + box.height < height - 64 && Math.abs(box.x - profile.x) <= 1, JSON.stringify({ box, profile }));
    const labels = language === 'zh' ? ['模型服务商', '密钥库', '密钥授权'] : ['Model providers', 'Key vault', 'Grant keys'];
    let right = 0;
    for (const [i, name] of ['hubProviders', 'hubTokens', 'hubEnv'].entries()) {
      const item = byId('settings-tool-' + name);
      assert.equal(await item.getAttribute('aria-label'), labels[i]);
      const b = await item.boundingBox();
      assert.ok(b.width >= 44 && b.height >= 44 && b.x + 1 >= right && b.x + b.width <= width);
      assert.ok(await item.evaluate(el => [...el.querySelectorAll('*')].every(n => !n.clientWidth || n.scrollWidth <= n.clientWidth + 1)));
      right = b.x + b.width;
    }
    assert.deepEqual(await page.evaluate(() => window.toolReads), []);
    await snap('shortcuts');
    await byId('settings-tool-hubProviders').tap();
    await byId('hub-providers-real').waitFor();
    await page.waitForFunction(() => window.toolReads.some(r => r.key === 'providers'));
    assert.equal(await byId('mobile-tab-settings').count(), 0);
    await page.getByRole('button', { name: language === 'zh' ? '返回' : 'Back', exact: true }).tap();
    await bar.waitFor();
    await byId('settings-tool-hubTokens').tap();
    await byId('hub-tokens-real').waitFor();
    await page.waitForFunction(() => window.toolReads.some(r => r.key === 'vault'));
    if (member) {
      await byId('hub-token-owner-only-notice').waitFor();
      assert.equal(await byId('hub-token-name').isEditable(), false);
    }
    await byId('pane-back').tap();
    await bar.waitFor();
    const keyState = state => page.evaluate(value => { window.keyResponse = value; }, state);
    await keyState('offline');
    await byId('settings-tool-hubEnv').tap();
    const retry = byId('hub-secrets-retry');
    await retry.waitFor();
    const recover = await retry.boundingBox();
    assert.ok(recover.height >= 44 && recover.y + recover.height < height - 24);
    assert.ok(!(await byId('hub-secrets-pane').innerText()).includes('private.example.test'));
    assert.ok((await byId('hub-secrets-error').innerText()).includes(member ? '没有查看权限' : language === 'zh' ? '暂时无法连接 Hub' : 'Hub connection failed'));
    await snap(member ? 'denied' : 'network');
    const help = byId('hub-secrets-help');
    await help.tap();
    await page.getByText(language === 'zh' ? /只有网络所有者可以在密钥库/ : /Only the network owner can add/).waitFor();
    await page.waitForFunction(() => document.querySelector('[data-testid="hub-secrets-help-details"]')?.getBoundingClientRect().bottom <= innerHeight - 20);
    await snap('help');
    await help.tap();
    if (!member) {
      await keyState('ready');
      await retry.tap();
      await byId('hub-secret-OPENAI_API_KEY').waitFor();
      assert.equal(await byId('hub-secrets-error').count(), 0);
      assert.equal(await byId('hub-secrets-group-filters').count(), grouped ? 1 : 0);
      assert.ok(await byId('hub-secrets-pane').evaluate(el => [...el.querySelectorAll('*')].every(n => !n.clientWidth || n.scrollWidth <= n.clientWidth + 1)));
      assert.ok((await page.getByText('ANTHROPIC_API_KEY', { exact: true }).boundingBox()).height < 33);
      await snap('ready');
      if (grouped) {
        await byId('hub-secrets-group-chip-模型服务').tap();
        await byId('hub-secret-DASHSCOPE_API_KEY').waitFor({ state: 'detached' });
        await byId('hub-secrets-group-chip-__all__').tap();
        await byId('hub-secret-DASHSCOPE_API_KEY').waitFor();
      }
      const toggle = byId('hub-secret-distribute-OPENAI_API_KEY');
      await toggle.tap();
      await byId('hub-secret-drawer-OPENAI_API_KEY').waitFor();
      await toggle.tap();
      await byId('hub-secrets-batch-toggle').tap();
      await byId('hub-secrets-open-tokens').waitFor({ state: 'detached' });
      await byId('hub-secrets-batch-toggle').tap();
    }
    await keyState('empty');
    await byId('hub-secrets-open-tokens').tap();
    await byId('hub-tokens-real').waitFor();
    await byId('pane-back').tap();
    await byId('hub-secrets-open-tokens').waitFor();
    if (member) {
      await byId('hub-secrets-error').waitFor();
      assert.equal(await byId('hub-secrets-add').count(), 0);
      assert.equal(await byId('hub-secrets-batch-toggle').count(), 0);
    } else {
      await byId('hub-secrets-add').waitFor();
      await snap('empty');
      await keyState('unsupported');
      await byId('hub-secrets-add').tap();
      await byId('hub-tokens-real').waitFor();
      await byId('pane-back').tap();
      await byId('hub-secrets-error').waitFor();
      assert.equal(await retry.count(), 0);
      await snap('unsupported');
    }
    await byId('pane-back').tap();
    await bar.waitFor();
    const { reads, writes } = await page.evaluate(() => ({ reads: window.toolReads, writes: window.toolWrites }));
    assert.deepEqual(writes, []);
    assert.ok(reads.every(r => r.network === network), JSON.stringify(reads));
    await byId('settings-row-server').tap();
    await byId('server-action-providers').waitFor();
    assert.deepEqual(errors, []);
    console.log('PASS', width, theme, language, 'network', network, 'height', box.height, 'writes', writes.length);
  } catch (error) {
    console.log('Fixture diagnostic', width, errors, (await page.locator('body').innerText()).slice(0, 190));
    await snap('failure');
    throw error;
  } finally {
    await context.close();
  }
}
try {
  await check({ width: 416, height: 610, theme: 'light' });
  await check({ width: 416, height: 610, theme: 'dark' });
  await check({ width: 390, height: 680, theme: 'light', grouped: true });
  await check({ width: 320, height: 640, theme: 'dark', large: true });
  await check({ width: 360, height: 740, theme: 'dark', network: 'net-other', member: true });
  await check({ width: 320, height: 640, theme: 'light', language: 'en', large: true });
  await check({ width: 1000, height: 700, theme: 'dark' });
  console.log('PASS settings Hub shortcuts and two-pane isolation');
} finally {
  await browser.close();
  await web.close();
}
