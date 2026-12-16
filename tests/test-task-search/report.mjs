// ANet #6360. Synthetic tasks only. Hold individual replies to make pending / error / A→B→A reproducible.
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { mkdirSync } from 'node:fs';
import { ANDROID_UA, findChromium, initScript, serveExport } from '../test-layout-sweep/harness.mjs';

const { chromium } = await import(process.env.PLAYWRIGHT_MODULE || 'playwright');
const { WEB_DIR, OUT } = process.env;
assert.ok(WEB_DIR);
if (OUT) mkdirSync(OUT, { recursive: true });
const web = await serveExport(WEB_DIR);
const browser = await chromium.launch({ headless: true, executablePath: findChromium() });

function fixture() {
  const row = (seq, name, description = '') => ({
    id: 'demo' + seq, seq, name, description, column: 'pool', priority: 'normal',
    assignee: '', owner: null, participants: [], createdAt: new Date().toISOString(),
  });
  window.__tasksFixture = {
    requirements: [row(42, 'Moonlight E2E 验收'), row(5, '进度复核', '关联 #42'), row(6, '测试记录', '覆盖 142 个用例')],
    archived: [{ ...row(7, 'Moonlight 归档任务'), archived: true }],
    capabilities: ['requirement_seq', 'description', 'archived', 'search', 'paging', 'stats'],
    stats: () => ({ ok: true, totals: { done: 12, created: 60 }, daily: [], recent: [] }),
    async beforeReply(url, reply) {
      if (url.searchParams.get('q') === 'remote' && !window.__hasFailed) {
        await new Promise(resolve => { window.__releaseSearch = resolve; });
        window.__hasFailed = true;
        reply.__status = 503;
      }
      if (url.pathname.endsWith('/stats')) {
        const step = window.__steps?.shift();
        if (!step) return;
        reply.totals.done = step.n;
        if (step.hold) await new Promise(resolve => { window.__releaseStats = resolve; });
      }
    },
  };
}

try {
  for (const phone of [false, true]) {
    const page = await browser.newPage({
      viewport: phone ? { width: 390, height: 844 } : { width: 1340, height: 784 },
      locale: 'zh-CN', reducedMotion: 'reduce', ...(phone ? { userAgent: ANDROID_UA, hasTouch: true } : {}),
    });
    const errors = [];
    page.on('pageerror', e => errors.push(e.message));
    const at = id => page.getByTestId(id).first();
    const click = id => at(id).click();
    const show = id => at(id).waitFor({ state: 'visible' });
    const hide = id => at(id).waitFor({ state: 'hidden' });
    const search = q => at('task-search-input').fill(q);
    const shot = name => OUT && page.screenshot({ path: join(OUT, (phone ? 'phone-' : 'desktop-') + name + '.png') });
    await page.addInitScript(fixture);
    await page.addInitScript(initScript, { theme: phone ? 'dark' : 'light' });
    await page.goto(web.url + (phone ? '?safeAreaSim=0,0,0,0' : ''));
    if (phone) {
      await page.waitForFunction(() => !!window.__anetLayoutSweep);
      await page.evaluate(() => window.__anetLayoutSweep.setScreen({ name: 'tasks' }));
    } else await page.locator('[data-testid="desktop-rail"] [aria-label="任务"]').first().click();
    await click('tasks-view-list');
    await show('req-row-demo42');
    if (phone) await click('task-search-open');
    await search('moonligt E2E');
    await click('task-search-suggest');
    assert.equal(await at('task-search-input').inputValue(), 'Moonlight E2E');
    await show('req-row-demo42');
    await search('42');
    await show('task-match-seq');
    assert.equal(await page.getByTestId('task-match-description').count(), 2);
    await shot('number');
    await click('task-search-only-seq');
    await hide('req-row-demo5');
    await hide('req-row-demo6');
    await show('req-row-demo42');
    await page.waitForFunction(() => window.__tasksQueries.some(q => new URLSearchParams(q).get('seq') === '42'));
    await search('Moonlight');
    await show('task-archived-tag');
    await click('task-search-scope');
    await hide('task-archived-tag');
    await show('req-row-demo42');
    if (!phone) {
      // A second client archives the live hit. The next ordinary board refresh
      // must not merge the old search response back as an unlisted live task.
      await page.waitForFunction(() => window.__tasksQueries.some(s => {
        const q = new URLSearchParams(s);
        return q.get('q') === 'Moonlight' && q.get('include_archived') !== '1';
      }));
      await hide('task-search-loading');
      await page.evaluate(() => {
        const f = window.__tasksFixture;
        const live = f.requirements.find(row => row.seq === 42);
        f.requirements = f.requirements.filter(row => row.seq !== 42);
        f.archived.push({ ...live, archived: true });
      });
      await show('task-search-empty-text');
      await hide('req-row-demo42');
      await click('task-search-scope');
      await show('req-row-demo42');
      assert.equal(await page.getByTestId('task-archived-tag').count(), 2);
    }
    await search('remote');
    await page.waitForFunction(() => !!window.__releaseSearch);
    await show('task-search-loading');
    assert.ok(!await at('task-search-empty-text').isVisible() && !await at('task-search-count').isVisible());
    await page.evaluate(() => window.__releaseSearch());
    await show('task-search-retry');
    assert.ok(!await at('task-search-empty-text').isVisible());
    await click('task-search-retry');
    await show('task-search-empty-text');
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1));
    if (!phone) {
      await click('tasks-view-dashboard');
      await show('task-dashboard');
      await page.evaluate(() => { window.__steps = [{ n: 41, hold: true }, { n: 20 }, { n: 52 }]; });
      await click('dash-period-today');
      await page.waitForFunction(() => !!window.__releaseStats);
      await show('dash-wait-hint');
      const done = n => page.waitForFunction(value => document.querySelector('[data-testid="dash-hero-primary-value"]')?.textContent === value, String(n));
      await click('dash-period-week');
      await done(20);
      await click('dash-period-today');
      await done(52);
      await page.evaluate(() => window.__releaseStats());
      // Let the held body and React commit arrive; the number must never roll back.
      await page.waitForTimeout(450);
      assert.equal(await at('dash-hero-primary-value').innerText(), '52');
    }
    assert.deepEqual(errors, []);
    console.log(phone ? 'Phone search PASS' : 'Desktop search + dashboard PASS');
    await page.close();
  }
} finally {
  await browser.close();
  web.close();
}
