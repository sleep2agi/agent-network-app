// Production web export, simulated daemon and OAuth responses. No real login or install.
import assert from 'node:assert/strict';
import { mkdirSync } from 'node:fs';
import { serveExport, initScript, findChromium, TEST_LOCALE, ANDROID_UA } from '../test-layout-sweep/harness.mjs';

const { chromium } = await import(process.env.PLAYWRIGHT_MODULE || 'playwright');
const out = process.env.SHOT_DIR;
if (out) mkdirSync(out, { recursive: true });
const web = await serveExport(process.env.WEB_DIR);
const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH || findChromium(), headless: true });
const codex = 'codex-app-server', agy = 'antigravity-acp';
const name = '我的项目助手';

function fixture({ scenario, theme }) {
  localStorage.setItem('theme_mode_v1', theme);
  const id = 'd_local_mac';
  const host = {
    alias: 'local-mac', hostname: 'my-macbook.local', daemon_node_id: id, online: true, can_create_nodes: true,
    default_workdir_root: '/Users/tester/anet-nodes', create_capability_observed_ms_ago: 500,
    runtimes_supported: ['claude-code-cli', 'codex-app-server', 'antigravity-acp'],
    runtime_readiness: {
      'claude-code-cli': { state: 'ready' },
      'codex-app-server': { state: scenario === 'login' ? 'not_logged_in' : 'missing_cli' },
      'antigravity-acp': { state: 'not_logged_in' },
    },
    daemon_capabilities: { runtime_install_capable: true, installable_runtimes: ['codex'] },
  };
  if (scenario === 'legacy') delete host.runtime_readiness;
  if (scenario === 'manual' || scenario === 'upgrade') delete host.daemon_capabilities;
  if (scenario === 'install' || scenario === 'member') {
    // The Hub REST response flattens these fields. Other scenarios exercise the nested format.
    Object.assign(host, host.daemon_capabilities);
    delete host.daemon_capabilities;
  }
  if (scenario === 'unsupported') host.runtimes_supported = ['claude-code-cli', 'codex-sdk'];
  const fx = window.__rg = { host, installs: [], rechecks: [], creates: 0, logins: [] };
  const ipc = window.__TAURI_INTERNALS__;
  const invoke = ipc.invoke.bind(ipc);
  ipc.invoke = (cmd, ...args) => cmd === 'local_daemon_scan_for_hub' ? Promise.resolve(JSON.stringify({
    supported: true, daemonName: host.alias, profileExists: true, nodeId: id, hostname: host.hostname,
    hubEndpoint: 'http://mock-hub.invalid', localDaemonIds: [id], daemonDir: '/Users/tester/.anet/daemon',
  })) : invoke(cmd, ...args);
  if (scenario === 'upgrade') {
    const base = ipc.invoke.bind(ipc);
    fx.scans = fx.updates = 0;
    ipc.invoke = async (cmd, ...args) => {
      if (cmd === 'load_active_desktop_profile' || cmd === 'start_local_hub') {
        const session = { ...JSON.parse(await base('load_active_desktop_profile')), profileId: 'local-workspace' };
        return JSON.stringify(cmd === 'start_local_hub' ? { session } : session);
      }
      if (cmd === 'local_daemon_scan_for_hub' && !args[0]?.identityOnly) {
        fx.scans++;
        const scan = JSON.parse(await base(cmd, ...args));
        return JSON.stringify({ ...scan, agentNodeCompatible: false, agentNode: { version: '2.5.0-preview.210' } });
      }
      if (cmd === 'local_daemon_install') {
        fx.updates++;
        host.runtime_install_capable = true;
        host.installable_runtimes = ['codex'];
        return JSON.stringify({ ok: true, nodeId: id, steps: [] });
      }
      return base(cmd, ...args);
    };
  }
  const loginId = 'dpl_00000000-0000-0000-0000-000000000002';
  const envelope = payload => ({ jsonrpc: '2.0', id: 1, result: { content: [{ type: 'text', text: JSON.stringify(payload) }] } });
  window.__routeOverride = (url, raw, method) => {
    const path = url.pathname;
    if (path === '/api/host-supervisors') {
      if (fx.updates && !fx.sentPartial) {
        fx.sentPartial = true;
        return { ok: true, daemons: [{ ...host, runtime_readiness: {} }] };
      }
      return { ok: true, daemons: [host] };
    }
    if (path === '/api/auth/me') return {
      ok: true, user: { username: 'tester', role: 'admin' }, current_network: 'net-sweep',
      networks: [{ network_id: 'net-sweep', member_role: scenario === 'member' || fx.revoked ? 'member' : 'owner' }],
    };
    if (method === 'GET' && path === '/api/nodes/d_local_mac/runtime-install/ri_6439') {
      return { ok: true, request_id: 'ri_6439', runtime: 'codex', state: fx.complete ? 'succeeded' : 'installing' };
    }
    if (method !== 'POST') return;
    if (path.endsWith('/runtime-install')) {
      const body = JSON.parse(raw);
      if (body.action === 'recheck') {
        fx.rechecks.push(path);
        // Only the post-recheck host snapshot may advertise a new ready state.
        if (scenario === 'mixed') host.runtime_readiness['antigravity-acp'] = { state: 'ready' };
        if (scenario === 'install' && fx.complete) host.runtime_readiness['codex-app-server'] = { state: 'not_logged_in' };
        return { ok: true };
      }
      fx.installs.push([path, body.runtime]);
      return { ok: true, request_id: 'ri_6439', runtime: 'codex', state: 'installing', stage: 'npm_install' };
    }
    if (path !== '/mcp') return;
    const params = JSON.parse(raw).params;
    if (params?.name === 'create_node') fx.creates++;
    if (params?.name !== 'daemon_provider_snapshot') return;
    const a = params.arguments;
    if (a.action === 'login') {
      fx.logins.push(a);
      return envelope({ ok: true, request_id: loginId, status: 'pending' });
    }
    if (a.action === 'read' && a.id === loginId) {
      const intent = fx.logins.at(-1).provider;
      const login = intent.action === 'start'
        ? { request_id: intent.session_id, status: 'awaiting_user', challenge: {
          loginId: '00000000-0000-0000-0000-000000000003', verificationUrl: 'https://auth.openai.com/codex/device', userCode: 'TEST-1234' } }
        : { request_id: intent.session_id, status: 'authenticated' };
      if (intent.action === 'read') host.runtime_readiness['codex-app-server'] = { state: 'ready' };
      return envelope({ ok: true, request_id: loginId, daemon_node_id: id, status: 'succeeded', login });
    }
  };
}

async function run(scenario, phone = false, width = phone ? 390 : 1280) {
  const theme = phone || scenario === 'install' ? 'light' : 'dark';
  const ctx = await browser.newContext({ locale: TEST_LOCALE, viewport: { width, height: width === 320 ? 620 : phone ? 844 : 900 },
    ...(phone ? { userAgent: ANDROID_UA, isMobile: true, hasTouch: true } : {}) });
  const page = await ctx.newPage();
  page.setDefaultTimeout(6800);
  const errors = [];
  page.on('pageerror', e => errors.push(String(e)));
  const get = id => page.getByTestId(id);
  const el = id => get('runtime-guide-' + id);
  const click = id => el(id).click();
  const shot = async key => {
    if (out) await page.screenshot({ path: out + '/' + key + '.png', animations: 'disabled' });
    const footer = await el('footer').boundingBox();
    assert(footer && footer.y + footer.height <= page.viewportSize().height + 1);
    assert(await get('runtime-guide').evaluate(dialog =>
      dialog.scrollWidth <= dialog.clientWidth + 1 && dialog.getBoundingClientRect().right <= innerWidth + 1));
  };
  const row = id => get((phone ? 'runtime-row-' : 'quick-create-runtime-') + id);
  const route = '/api/nodes/d_local_mac/runtime-install';
  try {
    await page.addInitScript({ content: '(' + initScript.toString() + ')(' + JSON.stringify({ theme })
      + '); (' + fixture.toString() + ')(' + JSON.stringify({ scenario, theme }) + ');' });
    await page.goto(web.url + '?safeAreaSim=0,0,0,0');
    await page.waitForFunction(() => !!window.__anetLayoutSweep);
    await page.evaluate(mobile => window.__anetLayoutSweep.setScreen(
      mobile ? { name: 'wizard', daemon: structuredClone(window.__rg.host) } : { name: 'quickCreate' }), phone);
    if (phone) {
      await get('create-name-input').fill(name);
      await get('create-node-next').click();
      await get('create-runtime-search').waitFor();
    } else await get('quick-create-name-input').fill(name);
    if (scenario === 'upgrade') {
      await row(codex).click();
      const visits = () => page.evaluate(() => {
        const { scans, updates, installs } = window.__rg;
        return [scans, updates, installs.length];
      });
      await get('local-service-check').waitFor();
      assert.deepEqual(await visits(), [0, 0, 0]);
      await get('local-service-check').click();
      await get('local-service-update').waitFor();
      await shot('service-confirm');
      await get('local-service-cancel').click();
      assert.deepEqual(await visits(), [1, 0, 0]);
      await get('local-service-check').click();
      // The owner can lose access while reading the restart warning.
      await page.evaluate(() => { window.__rg.revoked = true; });
      await get('local-service-update').click();
      await el('status').getByText(/电脑或权限已变更/).waitFor();
      assert.deepEqual(await visits(), [2, 0, 0]);
      await page.keyboard.press('Escape');
      await get('runtime-guide').waitFor({ state: 'hidden' });
      await page.evaluate(() => { window.__rg.revoked = false; });
      await row(codex).click();
      await get('local-service-check').click();
      await get('local-service-update').click();
      await el('primary').filter({ hasText: '安装 Codex' }).waitFor();
      assert.deepEqual(await visits(), [4, 1, 0]);
      await shot('service-ready');
      assert.equal(await get('quick-create-name-input').inputValue(), name);
      assert.deepEqual(errors, []);
      console.log('PASS separate service confirmation, cancel and install readiness');
      return;
    }
    if (scenario === 'unsupported') {
      await get('quick-create-runtime-list').waitFor();
      assert.equal(await el('open').count(), 0);
      console.log('PASS only a compatibility runtime is present');
      return;
    }
    if (['install', 'manual', 'member'].includes(scenario)) {
      await page.getByText('在本机新建节点', { exact: true }).waitFor();
      await get('quick-create-codex-setup').getByText(scenario === 'install' ? '安装' : '安装指引', { exact: true }).waitFor();
      assert.equal(await row(codex).getAttribute('role'), 'button');
      if (out) await page.screenshot({ path: out + '/' + scenario + '-row.png', animations: 'disabled' });
      await row(codex).click();
      await el('status').waitFor();
      assert.equal(await el('preset').count(), 0);
      assert.equal(await el('tab-' + agy).count(), 0);
      await page.keyboard.press('Escape');
      await get('runtime-guide').waitFor({ state: 'hidden' });
      assert.equal(await row('claude-code-cli').getAttribute('aria-checked'), 'true');
      assert.equal(await get('quick-create-name-input').inputValue(), name);
      await row(codex).focus();
      await page.keyboard.press('Enter');
      await el('status').waitFor();
    } else {
      await click('open');
      await click('tab-' + codex);
    }
    assert((await el('subtitle').innerText()).includes('my-macbook.local'));
    assert(await page.evaluate(() => {
      const f = window.__rg;
      return !f.creates && !f.installs.length && !f.logins.length && !f.rechecks.length;
    }));
    if (scenario === 'mixed') {
      await el('primary').filter({ hasText: '安装 Codex' }).waitFor();
      await shot(phone ? 'install-phone' : 'install-desktop');
      await click('other');
      assert.match(await el('command').innerText(), /@openai\/codex/);
      await click('tab-' + agy);
      assert.match(await el('status').innerText(), /Google/);
      await el('command').getByText('agy acp --login', { exact: true }).waitFor();
      assert.equal(await el('primary').count(), 0);
      await shot(phone ? 'google-phone' : 'google-desktop');
      await page.keyboard.press('Escape');
      await get('runtime-guide').waitFor({ state: 'hidden' });
      assert.equal(await row('claude-code-cli').getAttribute('aria-checked'), 'true');
      await click('open');
      await click('tab-' + agy);
      await click('recheck');
      await el('primary').filter({ hasText: '选用 Antigravity' }).waitFor();
      assert.deepEqual(await page.evaluate(() => window.__rg.rechecks), [route]);
      await shot(phone ? 'ready-phone' : 'ready-desktop');
      await click('primary');
      await get('runtime-guide').waitFor({ state: 'hidden' });
      assert.equal(await row(agy).getAttribute('aria-checked'), 'true');
      if (!phone) assert.equal(await get('quick-create-name-input').inputValue(), name);
    } else if (scenario === 'login') {
      assert.equal(await el('primary').innerText(), '登录 Codex');
      await click('primary');
      await el('verify').waitFor();
      await click('tab-' + agy);
      assert.equal(await get('runtime-guide').getByText('TEST-1234').count(), 0);
      await click('tab-' + codex);
      await click('primary');
      await el('primary').filter({ hasText: '选用 Codex' }).waitFor();
      assert.deepEqual(await page.evaluate(() => window.__rg.logins.map(a => [a.id, a.provider.action])),
        [['d_local_mac', 'start'], ['d_local_mac', 'read']]);
      await click('primary');
      assert.equal(await row(codex).getAttribute('aria-checked'), 'true');
      assert.equal(await get('quick-create-name-input').inputValue(), name);
    } else if (scenario === 'manual' || scenario === 'member') {
      assert.equal(await get('local-service-check').count(), 0);
      assert.equal(await el('primary').count(), 0);
      assert.match(await el('status').innerText(), scenario === 'manual' ? /后台服务未开放自动安装/ : /请联系管理员/);
      assert.match(await el('command').innerText(), /@openai\/codex/);
    } else if (scenario === 'install') {
      await shot('install-confirm');
      await el('primary').filter({ hasText: '安装 Codex' }).click();
      // "Checking" is optimistic. Wait for the actual bridge request, too.
      await page.waitForFunction(() => window.__rg.installs.length > 0);
      await el('status').filter({ hasText: '核实安装结果' }).waitFor();
      assert.deepEqual(await page.evaluate(() => window.__rg.installs), [[route, 'codex']]);
      assert.equal(await el('primary').getAttribute('aria-disabled'), 'true');
      await page.keyboard.press('Escape');
      await get('runtime-guide').waitFor({ state: 'hidden' });
      await row(codex).click();
      await el('status').filter({ hasText: '核实安装结果' }).waitFor();
      await page.evaluate(() => { window.__rg.complete = true; });
      await el('primary').filter({ hasText: '登录 Codex' }).waitFor();
      await page.keyboard.press('Escape');
      await get('runtime-guide').waitFor({ state: 'hidden' });
      await get('quick-create-codex-setup').getByText('登录', { exact: true }).waitFor();
      assert.equal(await get('quick-create-name-input').inputValue(), name);
      assert.equal(await row('claude-code-cli').getAttribute('aria-checked'), 'true');
      assert.deepEqual(await page.evaluate(() => window.__rg.logins), []);
      assert.deepEqual(await page.evaluate(() => window.__rg.installs), [[route, 'codex']]);
    } else if (scenario === 'legacy') {
      assert.match(await el('status').innerText(), /尚未确认/);
      await shot('legacy-narrow');
      assert.equal(await el('primary').innerText(), '选用 Codex');
    }
    assert.equal(await page.evaluate(() => window.__rg.creates), 0);
    assert.deepEqual(errors, []);
  } catch (error) {
    console.error(scenario, width, errors.slice(0, 2), (await page.locator('body').innerText()).slice(-360));
    if (out) await page.screenshot({ path: out + '/fail-' + scenario + '-' + width + '.png' });
    throw error;
  } finally { await ctx.close(); }
  console.log('PASS', scenario, width);
}

try {
  await run('upgrade');
  await run('mixed');
  await run('mixed', true);
  await run('login');
  await run('install');
  await run('manual');
  await run('member');
  await run('legacy', true, 320);
  await run('unsupported');
} finally { await browser.close(); web.close(); }
