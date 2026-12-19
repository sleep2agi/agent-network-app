// #6433 — macOS returns false from show_chat_notification. Focus after switching
// to the OAuth browser must not navigate away or start another login.
import assert from 'node:assert/strict';
import { serveExport, initScript, findChromium, TEST_LOCALE } from '../test-layout-sweep/harness.mjs';

const { chromium } = await import(process.env.PLAYWRIGHT_MODULE || 'playwright');
const web = await serveExport(process.env.WEB_DIR);
const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH || findChromium(), args: ['--no-sandbox'] });

function setup() {
  localStorage.setItem('notify_settings_v1', JSON.stringify({ enabled: true, soundEnabled: false, quiet: { enabled: false } }));
  const fx = window.fx = { alerts: 0, inbox: 0, starts: 0, submissions: 0, polls: 0, misses: 0 };
  window.__userMessagesFixture = [];
  const tauri = window.__TAURI_INTERNALS__;
  const invoke = tauri.invoke;
  tauri.invoke = async (cmd, args) => {
    if (cmd === 'show_chat_notification') { fx.alerts++; return false; }
    if (cmd === 'plugin:opener|open_url') { fx.opened = true; return; }
    return invoke(cmd, args);
  };
  const session = { alias: 'Login-A', node_id: 'node-a', network_id: 'net-sweep', status: 'idle',
    agent: 'agent-node', runtime: 'antigravity-acp', agy_login_state: 'needs_login', updated_at: new Date().toISOString() };
  const result = data => ({ jsonrpc: '2.0', id: 1, result: { content: [{ type: 'text', text: JSON.stringify(data) }] } });
  window.__routeOverride = (url, body) => {
    if (url.pathname === '/api/messages' && url.searchParams.get('scope') === 'user') fx.inbox++;
    if (url.pathname === '/api/status') return { ok: true, sessions: [session, { ...session, alias: 'Other-B', node_id: 'node-b' }] };
    if (url.pathname === '/api/nodes') {
      if (fx.omit) fx.misses++;
      return { ok: true, nodes: fx.omit ? [] : [{ ...session, agy_login_capable: true }] };
    }
    if (url.pathname !== '/mcp') return;
    const { name, arguments: args } = JSON.parse(body).params;
    if (name === 'start_agy_login') {
      fx.starts++;
      fx.node = args.node_id;
      return result({ ok: true, request_id: 'start' });
    }
    if (name === 'submit_agy_login_code') {
      fx.submissions++;
      fx.matched = args.request_id === 'start' && args.login_id === 'demo' && args.code === 'synthetic';
      return result({ ok: true, request_id: 'confirm' });
    }
    if (name !== 'get_rules_file_result') return;
    if (args.request_id === 'start') return result(fx.ready
      ? { status: 'done', content: JSON.stringify({ login_id: 'demo', url: 'https://accounts.google.com/demo' }) }
      : { status: 'pending' });
    if (args.request_id === 'confirm') {
      fx.polls++;
      return result({ request_id: 'confirm', op: 'agy_login_submit', status: fx.done ? 'done' : 'in_progress' });
    }
  };
  window.setAppVisible = visible => {
    if (!visible) window.dispatchEvent(new Event('blur'));
    Object.defineProperty(document, 'visibilityState', { value: visible ? 'visible' : 'hidden', configurable: true });
    Object.defineProperty(document, 'hidden', { value: !visible, configurable: true });
    document.dispatchEvent(new Event('visibilitychange'));
    if (visible) window.dispatchEvent(new Event('focus'));
  };
  window.switchApp = () => {
    window.setAppVisible(false);
    window.setAppVisible(true);
  };
}

try {
  const page = await browser.newPage({ locale: TEST_LOCALE, viewport: { width: 1320, height: 880 } });
  page.setDefaultTimeout(15000);
  const errors = [];
  page.on('pageerror', err => errors.push(err.name));
  await page.addInitScript(initScript, { theme: 'light' });
  await page.addInitScript(setup);
  await page.goto(web.url + '?safeAreaSim=0,0,0,0');
  await page.waitForFunction(() => !!window.__anetLayoutSweep && window.fx.inbox > 0);
  await page.evaluate(() => window.__anetLayoutSweep.setScreen({ name: 'chat', alias: 'Login-A', networkId: 'net-sweep' }));
  const notice = async n => {
    await page.evaluate(i => {
      window.__userMessagesFixture.push({ message_id: 'msg' + i, from_session: 'Other-B', kind: 'message',
        content: 'Update', created_at: new Date().toISOString(), status: 'unread' });
      window.switchApp();
    }, n);
    await page.waitForFunction(i => window.fx.alerts === i, n);
  };
  const sheet = page.getByTestId('agy-login-sheet');
  const input = page.getByTestId('agy-login-code');
  await page.getByTestId('chat-header-more').waitFor();
  await notice(1); // A notification already pending when the dialog opens.
  await page.getByTestId('chat-header-more').click();
  await page.getByTestId('chat-info-row-agyLogin').click();
  await page.waitForFunction(() => window.fx.starts > 0);
  await page.evaluate(() => { window.switchApp(); window.fx.ready = true; });
  await page.getByTestId('agy-login-url').click();
  await page.waitForFunction(() => window.fx.opened);
  await input.fill('synthetic');
  await page.evaluate(() => { window.fx.omit = true; });
  await notice(2); // Capability disappears for one refresh while in the browser.
  await page.waitForFunction(() => window.fx.misses > 0);
  await page.evaluate(() => { window.fx.omit = false; window.switchApp(); });
  assert.equal(await input.inputValue(), 'synthetic');
  await page.getByTestId('agy-login-submit').click();
  await page.waitForFunction(() => window.fx.polls > 0);
  await notice(3);
  const count = await page.evaluate(() => { window.switchApp(); return window.fx.polls; });
  await page.waitForFunction(prev => window.fx.polls > prev, count);
  assert(await sheet.isVisible());
  const complete = page.getByTestId('agy-login-complete');
  assert(!await complete.isVisible());
  await page.evaluate(() => { window.setAppVisible(false); window.fx.done = true; });
  await complete.waitFor();
  assert.equal(await input.count(), 0);
  await page.waitForTimeout(3300); // Outlast the foreground dismissal timer in the browser.
  await page.evaluate(() => window.setAppVisible(true));
  assert(await complete.isVisible());
  await sheet.waitFor({ state: 'hidden' });
  await page.evaluate(() => window.switchApp());
  await page.waitForFunction(() => window.fx.polls >= 2);
  const fx = await page.evaluate(() => window.fx);
  assert.deepEqual([fx.node, fx.starts, fx.submissions, fx.matched], ['node-a', 1, 1, true]);
  assert.match(await page.getByTestId('chat-header').innerText(), /Login-A/);
  await notice(4); // No open dialog: preserve the existing fallback.
  await page.evaluate(() => window.switchApp());
  await page.getByTestId('chat-header').filter({ hasText: 'Other-B' }).waitFor();
  assert.deepEqual(errors, []);
  console.log('PASS Antigravity login survives focus, pending notifications and missing node data. One start, one submit.');
} finally {
  await browser.close();
  web.close();
}
