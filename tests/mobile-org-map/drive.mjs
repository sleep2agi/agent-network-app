// Expo export + Android organization chart renderer. All directory/status inputs are synthetic.
import assert from 'node:assert/strict';
import { mkdirSync } from 'node:fs';
import { serveExport, initScript, findChromium } from '../test-layout-sweep/harness.mjs';

const { chromium } = await import(process.env.PLAYWRIGHT_MODULE || 'playwright');
const web = await serveExport(process.env.WEB_DIR);
const out = process.env.OUT_DIR || '/tmp/mobile-org-map';
mkdirSync(out, { recursive: true });
const browser = await chromium.launch({ headless: true, executablePath: findChromium(), args: ['--no-sandbox'] });

function setup() {
  const NET = 'net-sweep';
  const now = new Date();
  const departments = ['TMAI', '其他', 'ANet', '专项', '研发', '设计'].map((name, i) => ({
    id: 'd' + i, name, sort: i, parent_id: i < 4 ? null : 'd0', viewer_can: {}, member_count: 0,
  }));
  const nodes = Array.from({ length: 502 }, (_, i) => ({
    node_id: 'n' + i, alias: '成员' + i, owner_user_id: 'u1', updated_at: now.toISOString(), lifecycle_state: 'active',
    department_id: i < 211 ? (i % 2 ? 'd4' : 'd5') : i < 418 ? null : i < 464 ? 'd1' : i < 501 ? 'd2' : 'd3',
  }));
  window.__source = 'ok';
  window.__routeOverride = u => {
    if (u.pathname === '/api/auth/me') return { ok: true, user: { user_id: 'u1', username: 'admin', role: 'admin' }, current_network: NET, networks: [{ network_id: NET, network_name: '示例', member_role: 'owner' }] };
    if (u.pathname === '/api/status') {
      if (window.__source === 'failed') return { __status: 503 };
      return { ok: true, sessions: nodes.map((n, i) => ({ ...n, status: window.__source === 'offline' || i % 3 === 0 ? 'offline' : i % 4 ? 'idle' : 'working' })) };
    }
    if (u.pathname === '/api/tasks') {
      return { ok: true, tasks: Array.from({ length: 12 }, (_, i) => ({
        task_id: 'task' + i, from_name: '成员2', to_name: '成员' + (i + 465),
        created_at: now.toISOString().slice(0, 19).replace('T', ' '),
      })) };
    }
    if (u.pathname === '/api/nodes') return { ok: true, nodes };
    if (u.pathname === '/api/dm/threads') return { ok: true, threads: [] };
    if (u.pathname === `/api/networks/${NET}/departments`) return { ok: true, departments, members: [] };
    if (u.pathname === '/api/requirements/people/directory') return { ok: true, people: [{ user_id: 'u1', username: 'admin', agents: nodes }], agents_without_owner: [], has_more: false, next_offset: null, agent_department_supported: true };
  };
  const invoke = window.__TAURI_INTERNALS__.invoke;
  window.__TAURI_INTERNALS__.invoke = async (cmd, args, ...rest) => {
    if (cmd === 'plugin:http|fetch' && window.__block && args?.clientConfig?.url?.includes(window.__block)) {
      await new Promise(resolve => { (window.__release ||= []).push(resolve); });
    }
    return invoke(cmd, args, ...rest);
  };
}

try {
  for (const [width, height, theme] of [[430, 685, 'light'], [360, 740, 'dark'], [320, 640, 'light']]) {
    const context = await browser.newContext({
      locale: 'zh-CN', timezoneId: 'Asia/Shanghai', viewport: { width, height }, deviceScaleFactor: 2,
      userAgent: 'Mozilla/5.0 (Linux; Android 14) AppleWebKit/537.36 Chrome/121 Mobile Safari/537.36',
      colorScheme: theme, isMobile: true, hasTouch: true,
    });
    const page = await context.newPage();
    page.setDefaultTimeout(8500);
    const id = x => page.locator(`[data-testid="${x}"]`);
    const shot = name => page.screenshot({ path: `${out}/${width}-${name}.png` });
    const errors = [];
    page.on('pageerror', e => errors.push(String(e)));
    await page.addInitScript(initScript, { theme });
    await page.addInitScript(setup);
    await page.goto(`${web.url}?orgSim=native&safeAreaSim=0,0,0,0`);
    const blocked = width === 360 ? '/api/tasks?' : width === 320 ? '/api/status?' : null;
    if (blocked && !process.env.BASELINE) await page.evaluate(k => { window.__block = k; }, blocked);
    await id('mobile-tab-org').click();
    await id('agent-org-chart-open').click();
    const map = id('live-org-native-canvas');
    await map.getByText('TMAI', { exact: true }).waitFor();
    const summary = id('live-org-native-summary');
    const expect = async (key, value) => id('org-metric-' + key).getByText(value, { exact: true }).waitFor();
    if (!process.env.BASELINE && blocked) {
      await expect('tasks', width === 360 ? '—' : '12');
      await expect('online', width === 360 ? '334' : '—');
      await expect('busy', width === 360 ? '84' : '—');
      await id('org-map-loading').waitFor();
      await shot('loading');
      await page.evaluate(() => { window.__block = null; window.__release?.forEach(f => f()); });
    }
    if (!process.env.BASELINE) {
      await expect('total', '502');
      await expect('online', '334');
      await expect('busy', '84');
      await expect('tasks', '12');
      await id('org-map-loading').waitFor({ state: 'hidden' });
      await shot('map');
      const back = await id('agent-org-chart-back').boundingBox();
      assert(back.x >= 12 && back.height >= 44);
      assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
      await map.getByText('TMAI', { exact: true }).click();
      await expect('total', '211');
      await expect('tasks', '0');
      await shot('inside');
      const active = id('org-active-members').locator('[role=button]');
      assert.equal(await active.count(), 6);
      await id('org-active-more').click();
      assert.equal(await active.count(), 26);
      await id('live-org-native-back').click();
      await expect('total', '502');
      await page.evaluate(() => { window.__source = 'failed'; });
      await id('org-map-refresh').click();
      await id('org-map-error').waitFor();
      await expect('online', '334');
      await shot('stale');
      await page.evaluate(() => { window.__source = 'offline'; });
      await id('org-map-refresh').click();
      await expect('online', '0');
      await id('org-map-error').waitFor({ state: 'hidden' });
      await id('agent-org-chart-back').click();
      await id('agent-org-chart-open').waitFor();
      assert.deepEqual(errors, []);
    } else { await shot('map'); }
    console.log('PASS', width, theme);
    await context.close();
  }
} finally {
  await browser.close();
  web.close?.();
}
