// Real exported UI. The Tauri IPC adapter records setZoom and uses two same-origin windows.
import assert from 'node:assert/strict';
import { mkdirSync } from 'node:fs';
import { serveExport, initScript, TEST_LOCALE, openStubWindow, findChromium } from '../test-layout-sweep/harness.mjs';
const { chromium } = await import(process.env.PLAYWRIGHT_MODULE || 'playwright');
const web = await serveExport(process.env.WEB_DIR);
const out = process.env.SHOT_DIR || '/tmp/anet-desktop-zoom';
mkdirSync(out, { recursive: true });

function capture() {
  const bridge = window.__TAURI_INTERNALS__;
  const original = bridge.invoke;
  window.zoomLog = [];
  bridge.invoke = async (cmd, args, ...extra) => {
    if (cmd !== 'plugin:webview|set_webview_zoom') return original(cmd, args, ...extra);
    if (window.refuseZoom) throw new Error('refused');
    window.zoomLog.push(args.value);
  };
}
const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH || findChromium(), headless: true, args: ['--no-sandbox'] });
try {
  const ctx = await browser.newContext({ viewport: { width: 1360, height: 900 }, locale: TEST_LOCALE });
  const errors = [];
  ctx.on('page', p => p.on('pageerror', e => errors.push(e.message)));
  const page = await ctx.newPage();
  const scripts = [[initScript, { theme: 'light' }], [capture]];
  for (const args of scripts) await page.addInitScript(...args);
  await page.goto(web.url);
  await page.getByTestId('desktop-rail').waitFor();
  await page.getByRole('tab', { name: '设置', exact: true }).click();
  const settings = await openStubWindow(page, 'settings', scripts);
  assert(settings);
  await settings.setViewportSize({ width: 1024, height: 820 });
  await settings.getByRole('button', { name: '设置分类 外观' }).click();
  const value = settings.getByTestId('zoom-value');
  const check = async n => {
    await settings.getByTestId('zoom-value').filter({ hasText: n + '%' }).waitFor();
    for (const p of [page, settings]) await p.waitForFunction(factor => window.zoomLog.at(-1) === factor, n / 100);
  };
  assert.equal(await value.innerText(), '100%');
  await settings.getByTestId('zoom-in').click();
  await check(110);
  await page.keyboard.press('Control+=');
  await check(120);
  await settings.screenshot({ path: out + '/settings.png' });
  await page.keyboard.press('Control+-');
  await check(110);
  await page.reload();
  await page.waitForFunction(() => window.zoomLog.at(-1) === 1.1);
  await page.keyboard.press('Control+0');
  await check(100);
  await settings.getByTestId('zoom-out').click();
  await check(90);
  await settings.getByTestId('zoom-reset').click();
  await check(100);
  await settings.evaluate(() => { window.refuseZoom = true; });
  await settings.getByTestId('zoom-in').click();
  await settings.getByTestId('settings-zoom').getByText(/此窗口无法缩放/).waitFor();
  assert.equal(await value.innerText(), '100%');
  assert.equal(await page.evaluate(() => localStorage.getItem('anet_desktop_zoom_v1')), '100');
  assert.deepEqual(errors, []);
  await ctx.close();
  console.log('PASS native IPC arguments, shortcut, reset, child window sync, restart and refusal');

  // No Tauri marker in an ordinary browser. ctrl +/- must be left to Chromium.
  const browserPage = await browser.newPage({ locale: TEST_LOCALE });
  await browserPage.goto(web.url);
  await browserPage.waitForFunction(() => !!document.querySelector('#root *'));
  assert.equal(await browserPage.evaluate(() => {
    const event = new KeyboardEvent('keydown', { key: '=', code: 'Equal', ctrlKey: true, bubbles: true, cancelable: true });
    document.dispatchEvent(event);
    return event.defaultPrevented;
  }), false);
  console.log('PASS web browser retains native zoom');
} finally {
  await browser.close();
  web.close();
}
