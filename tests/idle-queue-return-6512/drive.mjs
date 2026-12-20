import assert from 'node:assert/strict';
import { mkdirSync } from 'node:fs';
import { serveExport, initScript, findChromium, ANDROID_UA, TEST_LOCALE } from '../test-layout-sweep/harness.mjs';

const { chromium } = await import(process.env.PLAYWRIGHT_MODULE || 'playwright');
const { WEB_DIR, OUT } = process.env;
if (!WEB_DIR) throw new Error('Set WEB_DIR to an Expo web export');
if (OUT) mkdirSync(OUT, { recursive: true });
const web = await serveExport(WEB_DIR);
const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH || findChromium(), args: ['--no-sandbox'] });

function fixture({ language, theme, scenario }) {
  localStorage.setItem('anet.language.v1', language);
  localStorage.setItem('theme_mode_v1', theme);
  const ago = minutes => new Date(Date.now() - minutes * 60_000).toISOString();
  const node = { alias: '示例-A', network_id: 'net-sweep', node_id: 'n_sweep_a', agent: 'agent-node:codex',
    runtime: 'codex-app-server', status: scenario === 'offline' ? 'offline' : 'idle', updated_at: ago(0) };
  const queue = { version: 1, phase: 'not_started', guarded: true, reason: 'timeout',
    queued_at: ago(35), deadline_at: ago(5), reported_at: ago(5), actions: ['retry', 'transfer'],
    receipt_id: 'c56eee4e-887a-44fe-9177-05dae2551751' };
  const task = { from_name: 'tester', to_name: node.alias, network_id: node.network_id, to_node_id: node.node_id,
    task_id: 'notstarted', created_at: ago(35), expires_at: ago(-25), status: 'failed', completed_at: ago(5),
    content: language === 'en' ? 'Check the weekly report.' : '请核对一下本周的下载量。', result: '排队超时，任务未开始。', queue };
  const history = Array.from({ length: 10 }, (_, index) => ({
    from_name: 'tester', to_name: node.alias, network_id: node.network_id, to_node_id: node.node_id,
    task_id: 'answered' + index, status: 'replied', created_at: ago(2 + index * 3),
    content: '回归检查 ' + (10 - index), result: '完成检查，未发现异常。',
  }));
  window.__chatTasksFixture = [...history, task];
  window.__chatTasksPaged = true;
  window.statusReads = 0;
  window.writes = 0;
  window.__routeOverride = (u, body, method) => {
    if (u.pathname === '/api/status') {
      if (u.searchParams.get('include_node_id') === '1') {
        if (u.searchParams.get('network_id') !== 'net-sweep' || !u.searchParams.get('alias')) throw Error('unscoped read');
        window.statusReads++;
        return { ok: true, sessions: [{ ...node, network_id: 'other', node_id: 'wrong', status: 'working' }, node] };
      }
      return { ok: true, sessions: [node] };
    }
    if (u.pathname === '/api/nodes') return { ok: true, nodes: [node], count: 1 };
    if (method === 'POST' && u.pathname.startsWith('/api/task')) window.writes++;
  };
}

async function check(scenario, width, height, theme, language = 'zh') {
  const phone = width < 700;
  const ctx = await browser.newContext({
    viewport: { width, height }, locale: language === 'en' ? 'en-US' : TEST_LOCALE,
    colorScheme: theme, permissions: ['clipboard-read','clipboard-write'], ...(phone ? { userAgent: ANDROID_UA, hasTouch: true } : {}),
  });
  const page = await ctx.newPage(), errors = [];
  page.setDefaultTimeout(6000);
  page.on('pageerror', e => errors.push(e.message));
  await page.addInitScript(initScript, { theme });
  await page.addInitScript(fixture, { language, theme, scenario });
  const snap = async tag => {
    if (OUT) await page.screenshot({ path: OUT + '/' + [scenario, width, language, tag].join('-') + '.png', animations: 'disabled' });
  };
  try {
    await page.goto(web.url + (phone ? '?safeAreaSim=27,0,17,0' : ''), { waitUntil: 'domcontentloaded' });
    await page.locator('[data-agent-alias="示例-A"]').first().click();
    const id = s => page.getByTestId(s);
    const hint = id('idle-queue-return');
    await page.waitForFunction(() => window.statusReads > 0);
    await page.getByText('回归检查 10').first().waitFor();
    await page.evaluate(() => document.fonts.ready);
    if (scenario === 'offline') {
      assert.equal(await hint.count(), 0);
    } else {
      await hint.waitFor();
      const b = await hint.boundingBox();
      assert(b && b.x >= 0 && b.x + b.width <= width + 1 && b.height <= 70);
      await snap('idle');
      if (scenario === 'dismiss') {
        await id('idle-queue-dismiss').click();
        await hint.waitFor({ state: 'hidden' });
        await id('chat-header-back').click();
        await page.locator('[data-agent-alias="示例-A"]').first().click();
        await page.waitForFunction(() => window.statusReads >= 2);
        await page.getByText('回归检查 10').first().waitFor();
        assert.equal(await hint.count(), 0);
      } else {
        await id('idle-queue-locate').click();
        await hint.waitFor({ state: 'hidden' });
        await id('task-queue-toggle').waitFor();
        await page.waitForFunction(() => {
          const rect = document.querySelector('[data-testid="task-queue-toggle"]')?.getBoundingClientRect();
          return rect && rect.y > 0 && rect.bottom < innerHeight;
        });
        await snap('located');
        await id('task-queue-toggle').click();
        await id('task-queue-retry').click();
        await id('task-queue-send-once').waitFor();
        await snap('confirm');
      }
    }
    assert.equal(await page.evaluate(() => window.writes), 0);
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
    assert.deepEqual(errors, []);
    console.log('PASS', scenario, width, language);
  } catch (e) {
    await snap('error');
    console.error('fixture', scenario, width, errors, await page.evaluate(() => [window.statusReads,window.writes]));
    throw e;
  } finally { await ctx.close(); }
}
try {
  await check('view',390,844,'light');
  await check('view',320,670,'dark','en');
  await check('view',1440,900,'dark');
  await check('dismiss',390,844,'light');
  await check('offline',390,844,'light');
} finally { await browser.close(); await web.close(); }
