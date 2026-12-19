// Real ChatScreen and both Codex pickers, synthetic Hub IPC. No account or running Codex needed.
import assert from 'node:assert/strict';
import { mkdirSync } from 'node:fs';
import { serveExport, initScript, ANDROID_UA, findChromium } from '../test-layout-sweep/harness.mjs';

const { chromium } = await import(process.env.PLAYWRIGHT_MODULE || 'playwright');
const out = process.env.SHOT_DIR || process.env.OUT;
if (out) mkdirSync(out, { recursive: true });
const web = await serveExport(process.env.WEB_DIR);
const browser = await chromium.launch({ headless: true, executablePath: process.env.CHROMIUM_PATH || findChromium(), args: ['--no-sandbox'] });

function fixture({ unified, effort, writable, capable, theme }) {
  const alias = '研发助手';
  const model = 'gpt-6.3-astra';
  const node = {
    node_id: 'n_codex', alias, network_id: 'net-sweep', runtime: 'codex-app-server',
    config_revision: 4, config_update_capable: true, status: 'working', lifecycle_state: 'running',
    version: '2.5.6', model, model_effective: model, flags: { modelReasoningEffort: effort },
    codex_hot_config_capable: true, viewer_can: { permission_mode: writable },
    codex_models: [model, 'gpt-6.2-sol', 'gpt-6.1', 'gpt-6', 'gpt-5.5', 'gpt-5.4', 'gpt-5.3', 'gpt-5.2', 'gpt-5.1'],
    codex_model_efforts: [model + '=low,medium,high,xhigh,max,ultra' + (capable ? ',persistent' : ''), 'gpt-6.2-sol=low,high'],
    ...(unified ? { codex_login_capable: true, codex_login_state: 'logged_in', codex_provider_switch_capable: true,
      codex_model_source: { kind: 'official_account', generation: 1, model, provider_id: null, protocol: null, revision: null, pending: false, updated_at: Date.now() } } : {}),
  };
  const ago = min => new Date(Date.now() - min * 60_000).toISOString();
  window.__chatTasksFixture = [
    { task_id: 'queue-example', from_name: '产品助手', from_node_id: 'n_pm', to_node_id: node.node_id, to_name: alias,
      content: '请检查新手引导的验收结果。', priority: 'normal', status: 'failed', created_at: ago(33), completed_at: ago(3),
      updated_at: ago(3), result: '[' + alias + '] codex-app-server 错误: 任务 queue-example 在队列中等待 30 分钟仍未开始' },
  ];
  localStorage.setItem('theme_mode_v1', theme);
  const mcp = item => ({ jsonrpc: '2.0', id: 1, result: { content: [{ type: 'text', text: JSON.stringify(item) }] } });
  window.__writes = [];
  window.__node = node;
  window.__routeOverride = (url, body) => {
    if (url.pathname === '/api/nodes') return { ok: true, nodes: [node] };
    if (url.pathname === '/api/status') return { ok: true, sessions: [{ ...node, agent: 'codex', updated_at: ago(1) }] };
    if (url.pathname === '/api/nodes/n_codex/config') return { ok: true, ...node };
    if (url.pathname !== '/mcp') return;
    const { name, arguments: args } = JSON.parse(body).params;
    if (name === 'daemon_provider_snapshot') return writable ? mcp({ ok: true, providers: [], network_id: 'net-sweep' }) : { __status: 403 };
    if (name !== 'update_node_config') return;
    window.__writes.push(args);
    const update_id = 'fixture-' + window.__writes.length;
    const status = window.__reject ? 'rejected' : 'applied';
    if (!window.__reject) node.flags = { ...args.patch.flags };
    node.last_update = { update_id: window.__delay ? 'unrelated' : update_id, terminal: true, status };
    return mcp({ ok: true, update_id, apply_mode: 'hot' });
  };
}
const snap = (page, label) => out && page.screenshot({ path: out + '/' + label + '.png', animations: 'disabled' });
async function mount(width, { unified = false, effort = 'persistent', writable = true, capable = true, theme = 'light' } = {}) {
  const page = await browser.newPage({ locale: 'zh-CN', viewport: { width, height: width === 320 ? 640 : 844 },
    ...(width < 600 ? { userAgent: ANDROID_UA, isMobile: true, hasTouch: true } : {}) });
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  page.setDefaultTimeout(8000);
  await page.addInitScript(initScript, { theme });
  await page.addInitScript(fixture, { unified, effort, writable, capable, theme });
  await page.goto(web.url + '?safeAreaSim=0,0,0,0');
  await page.waitForFunction(() => !!window.__anetLayoutSweep);
  await page.evaluate(() => window.__anetLayoutSweep.setScreen({ name: 'chat', alias: '研发助手' }));
  const by = name => page.getByTestId(name);
  const entry = by('composer-model-entry');
  await entry.waitFor();
  const prefix = unified ? 'codex-source-effort' : 'model-palette-codex-effort';
  const writes = () => page.evaluate(() => window.__writes);
  const finish = async () => { assert.deepEqual(errors, []); await page.close(); };
  return { page, by, entry, writes, finish, control: by(prefix + '-persistent'), prefix, badge: by('composer-codex-persistent') };
}

try {
  {
    const { page, by, entry, writes, finish, control, prefix, badge } = await mount(390);
    await badge.waitFor();
    await by('chat-codex-wait-notice').waitFor();
    await snap(page, 'phone-chat');
    await by('chat-codex-wait-toggle').click();
    assert.match(await by('chat-codex-wait-details').innerText(), /queue-example/);
    await entry.click();
    await control.waitFor();
    await snap(page, 'phone-mode');
    assert.equal(await control.getAttribute('aria-checked'), 'true');
    await by('model-palette-codex-model-gpt-6.2-sol').click();
    await page.getByText(/该模型不支持持续模式/).waitFor();
    assert.equal((await writes()).length, 0);
    await by(prefix + '-high').click();
    await badge.waitFor({ state: 'detached' });
    await control.click();
    await by('model-palette-close').click();
    await badge.waitFor();
    await entry.click();
    await control.waitFor();
    assert.match(await control.innerText(), /高/);
    await control.click();
    await badge.waitFor({ state: 'detached' });
    assert.deepEqual(await writes(), ['high','persistent','high'].map(level => ({
      network_id: 'net-sweep', node_id: 'n_codex', base_revision: 4, patch: { flags: { modelReasoningEffort: level } },
    })));
    await snap(page, 'phone-regular');
    await finish();
    console.log('PASS queue timeout, badge, incompatible model, toggle and remembered level');
  }
  {
    const { page, entry, control, badge, writes, by, prefix, finish } = await mount(320, { effort: 'high' });
    await entry.click();
    await control.waitFor();
    await page.evaluate(() => { window.__delay = true; });
    await control.evaluate(el => { el.click(); el.click(); });
    await by(prefix + '-refresh').waitFor();
    await by('model-palette-close').click();
    await by('composer-codex-unconfirmed').waitFor();
    await entry.click();
    await by(prefix + '-refresh').waitFor();
    assert.equal(await badge.count(), 0);
    assert.equal((await writes()).length, 1);
    await snap(page, 'compact-pending');
    const rects = await Promise.all(['low','medium','high','xhigh','max','ultra'].map(id => by(prefix + '-' + id).boundingBox()));
    assert.equal(new Set(rects.map(r => Math.round(r.y))).size, 2);
    assert(rects.every(r => r.width >= 44 && r.height >= 44 && r.x >= 0 && r.x + r.width <= 320));
    assert.equal(Math.round(rects[2].y), Math.round(rects[0].y));
    assert.equal(Math.round(rects[3].y), Math.round(rects[5].y));
    await page.evaluate(() => { window.__node.last_update.update_id = 'fixture-1'; });
    await by(prefix + '-refresh').click();
    await badge.waitFor();
    assert.equal((await writes()).length, 1);
    await page.evaluate(() => { window.__delay = false; window.__reject = true; });
    await control.click();
    await page.getByText(/节点未应用这次修改/).waitFor();
    assert.equal(await control.getAttribute('aria-checked'), 'true');
    await finish();
    console.log('PASS 320px, double tap, wrong write ID, read-only refresh, rejected write');
  }
  {
    const { page, entry, by, control, badge, writes, finish } = await mount(1280, { unified: true, theme: 'dark' });
    await badge.waitFor();
    await entry.click();
    await control.waitFor();
    await snap(page, 'desktop-mode');
    await by('codex-source-opt-official-gpt-6.2-sol').click();
    await by('codex-source-error-text').waitFor();
    assert.match(await by('codex-source-error-text').innerText(), /该模型不支持持续模式/);
    assert.equal((await writes()).length, 0);
    await control.click();
    await badge.waitFor({ state: 'detached' });
    assert.equal((await writes()).length, 1);
    await finish();
    console.log('PASS unified picker on desktop');
  }
  {
    const { entry, control, writes, by, finish } = await mount(390, { unified: true, writable: false });
    await entry.click();
    await control.waitFor();
    assert.equal(await control.getAttribute('aria-disabled'), 'true');
    await control.evaluate(el => el.click());
    assert.equal((await writes()).length, 0);
    await by('codex-source-picker-close').click();
    await finish();
    console.log('PASS view-only member cannot change node settings');
  }
  {
    const { entry, control, badge, by, prefix, writes, finish } = await mount(390, { capable: false, effort: 'low' });
    await entry.click();
    await by(prefix + '-low').waitFor();
    assert.equal(await badge.count() + await control.count(), 0);
    assert.equal((await writes()).length, 0);
    await finish();
    console.log('PASS no persistent switch without support');
  }
} catch (e) {
  const page = browser.contexts().flatMap(c => c.pages()).at(-1);
  if (page) { await snap(page, 'debug'); console.log((await page.locator('body').innerText()).slice(-540)); }
  throw e;
} finally { await browser.close(); web.close(); }
