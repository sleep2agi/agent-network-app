// WEB_DIR=<expo export> node tests/profile-card-feishu-6140/phone.mjs
import assert from 'node:assert/strict';
import { mkdirSync } from 'node:fs';
import { serveExport, initScript, findChromium, TEST_LOCALE } from '../test-layout-sweep/harness.mjs';
const { chromium } = await import(process.env.PLAYWRIGHT_MODULE || 'playwright');
const web = await serveExport(process.env.WEB_DIR);
const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH || findChromium(), headless: true });
const out = process.env.OUT || '/tmp/profile-phone';
mkdirSync(out, { recursive: true });

async function check(width, theme) {
  const page = await browser.newPage({ viewport: { width, height: 800 }, isMobile: true, hasTouch: true,
    locale: TEST_LOCALE, colorScheme: theme, userAgent: 'Mozilla/5.0 (Linux; Android 14) AppleWebKit/537.36 Chrome/121 Mobile Safari/537.36' });
  const errors = [];
  page.on('pageerror', err => errors.push(err.message));
  page.setDefaultTimeout(8000);
  await page.addInitScript(initScript, { theme });
  await page.addInitScript(() => {
    window.__countCards = 0;
    window.__routeOverride = ({ pathname }) => {
      if (pathname.endsWith('/profile-card')) {
        window.__countCards++;
        return { ok: true, alias: '示例-A', node_id: 'n_sweep_a', status: 'idle', has_managed_profile: true,
          department_path: ['示例团队', '产品研发'], profile_source: 'snapshot',
          governance: { employee_id: 'DE-DEMO-007', grade: 'D2 研发工程师', standard_name: '示例-A' } };
      }
    };
  });
  const el = id => page.getByTestId(id).first();
  const modal = el('profile-card-modal-root');
  const avatar = el('agent-row-示例-A');
  const profile = el('agent-row-menu-profile');
  const client = await page.context().newCDPSession(page);
  async function menu(touch = false) {
    await avatar.waitFor();
    const box = await avatar.boundingBox();
    if (touch) {
      // mouse.up() misses the compatibility click that a touch release can
      // send to the scrim after the long press has opened it.
      const point = { x: box.x + 26, y: box.y + box.height / 2 };
      await client.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [point] });
      await profile.waitFor();
      await client.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
      return;
    }
    await page.mouse.move(box.x + 26, box.y + box.height / 2);
    await page.mouse.down();
    await profile.waitFor();
    await page.mouse.up();
  }
  try {
    await page.goto(web.url);
    await avatar.tap({ position: { x: 26, y: 32 } });
    await el('chat-header-more').waitFor();
    assert.equal(await page.evaluate(() => window.__countCards), 0);
    assert.equal(await modal.count(), 0);
    await page.reload();
    await menu(true);
    await el('agent-row-menu-scrim').tap({ position: { x: 8, y: 8 } });
    await profile.waitFor({ state: 'hidden' });
    await menu(true);
    await page.evaluate(() => { window.__stubDelayMs = 1200; });
    await profile.tap();
    await el('profile-preview-close').tap();
    await avatar.tap({ position: { x: 26, y: 32 } });
    await el('chat-header-more').waitFor();
    await page.waitForFunction(() => window.__countCards > 0);
    assert.equal(await modal.count(), 0, 'late result must not reopen over chat');
    await page.reload();
    await menu();
    await profile.tap();
    await page.getByText(/产品研发/).first().waitFor();
    assert.equal(await el('profile-card-row-perf').count(), 0);
    await page.waitForFunction(() => {
      const sheet = document.querySelector('[data-testid="profile-card-popover"]');
      return sheet && Math.abs(sheet.getBoundingClientRect().bottom - innerHeight) < 1
        && !document.querySelector('[data-testid="agent-row-menu"]');
    });
    const box = await el('profile-card-popover').boundingBox();
    assert.ok(box.height <= 280 && box.width <= width, JSON.stringify(box));
    await page.screenshot({ path: out + '/' + theme + '-' + width + '.png' });
    await el('profile-preview-details').tap();
    await page.getByText('DE-DEMO-007', { exact: true }).first().waitFor();
    await page.keyboard.press('Escape');
    await modal.waitFor({ state: 'hidden' });
    await menu();
    await profile.tap();
    await el('profile-preview-message').tap();
    await el('chat-header-more').waitFor();
    await modal.waitFor({ state: 'hidden' });
    assert.deepEqual(errors, []);
    console.log('PASS', width, theme, box.height, 'px');
  } catch (err) {
    await page.screenshot({ path: out + '/failure.png' });
    throw err;
  } finally { await page.close(); }
}
try {
  await check(390, 'light');
  await check(320, 'dark');
} finally { await browser.close(); web.close(); }
