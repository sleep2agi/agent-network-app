// Real exported app + local Hub/Tauri stubs. No user credentials or mic.
import assert from 'node:assert/strict';
import { mkdirSync } from 'node:fs';
import { ANDROID_UA, TEST_LOCALE, serveExport, initScript, findChromium } from '../test-layout-sweep/harness.mjs';

const { chromium } = await import(process.env.PLAYWRIGHT_MODULE || 'playwright');
const web = await serveExport(process.env.WEB_DIR);
const browser = await chromium.launch({ headless: true, executablePath: process.env.CHROMIUM_PATH || findChromium() });
const out = process.env.SHOT_DIR;
if (out) mkdirSync(out, { recursive: true });

function fixture({ popout, theme }) {
  localStorage.setItem('theme_mode_v1', theme);
  if (popout) {
    const label = 'chat-5a5a5a5a';
    window.__TAURI_INTERNALS__.metadata = { currentWindow: { label }, currentWebview: { windowLabel: label, label } };
  }
  window.__TAURI_EVENT_PLUGIN_INTERNALS__ ??= { unregisterListener() {} };
  window.__demoChecks = { mic: 0, send: 0 };
  navigator.mediaDevices.getUserMedia = async () => {
    window.__demoChecks.mic++;
    throw new Error('unexpected microphone access');
  };
  window.__routeOverride = (url, body, method) => {
    if (method === 'POST' && url.pathname === '/api/task') window.__demoChecks.send++;
  };
}

async function run(name, width, height, { mobile, popout, mac, theme = 'light', full = false } = {}) {
  const agent = mac ? 'Macintosh; Intel Mac OS X 10_15_7' : 'Windows NT 10.0; Win64; x64';
  const context = await browser.newContext({
    viewport: { width, height }, locale: TEST_LOCALE, colorScheme: theme,
    userAgent: mobile ? ANDROID_UA : 'Mozilla/5.0 (' + agent + ') AppleWebKit/537.36 Chrome/140.0 Safari/537.36',
    isMobile: !!mobile, hasTouch: !!mobile,
  });
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', e => errors.push(e.message));
  page.setDefaultTimeout(9500);
  const id = key => page.getByTestId(key);
  const capture = async (tag) => {
    if (out) await page.screenshot({ path: out + '/' + name + '-' + tag + '.png' });
  };
  try {
    await page.addInitScript({ content:
      '(' + initScript.toString() + ')(' + JSON.stringify({ theme }) + ');' +
      '(' + fixture.toString() + ')(' + JSON.stringify({ theme, popout }) + ');' });
    await page.goto(web.url + (popout ? '?chat=' + encodeURIComponent('示例-A') + '&profile=p-sweep' : '?safeAreaSim=0,0,0,0'));
    if (!popout) {
      await page.waitForFunction(() => !!window.__anetLayoutSweep);
      await page.evaluate(() => window.__anetLayoutSweep.setScreen({ name: 'chat', alias: '示例-A' }));
    }
    const input = page.locator('textarea[placeholder*="示例-A"]').first();
    await input.waitFor();
    const call = id('chat-header-call');
    const demo = id('agent-call-demo');
    const draft = '稍后整理今天的任务';
    if (mobile) {
      assert.equal(await call.count(), 0);
      await id('composer-plus').click();
      await id('composer-plus-call').click();
    } else {
      await input.fill(draft);
      await call.waitFor();
      const box = await call.boundingBox();
      assert.ok(box.width >= 34 && box.x >= 0 && box.x + box.width <= width && box.y < 110, JSON.stringify(box));
      assert.equal(await call.getAttribute('aria-label'), '语音通话演示');
      assert.equal((await call.textContent()).includes('电话演示'), full);
      await capture('entry');
      await call.click();
    }
    await demo.waitFor();
    assert.equal(await id('desktop-call').count(), mobile ? 0 : 1);
    await page.getByText('本地演示，不录音、不发送指令', { exact: true }).waitFor();
    await page.getByText('正在聆听', { exact: true }).waitFor();
    await capture('dialog');
    await id('call-mute').click();
    assert.equal(await id('call-phase').textContent(), '已静音');
    await id('call-mute').click();
    if (full) {
      await page.keyboard.press('Control+Shift+m');
      await page.keyboard.press('Control+Shift+Space');
      await id('call-talk').click();
      await page.getByText('正在回答', { exact: true }).waitFor();
      await id('call-talk').click();
      await page.getByText('好，第一步怎么查？', { exact: true }).waitFor();
      await page.keyboard.press('Escape');
      await demo.waitFor({ state: 'detached' });
      await call.click();
      await demo.waitFor();
    }
    await id('call-end').click();
    await demo.waitFor({ state: 'detached' });
    if (!mobile) assert.equal(await input.inputValue(), draft);
    assert.deepEqual(await page.evaluate(() => window.__demoChecks), { mic: 0, send: 0 });
    assert.deepEqual(errors, []);
    console.log('PASS', name);
  } catch (error) {
    await capture('failure');
    console.error(name, errors);
    throw error;
  } finally { await context.close(); }
}

try {
  await run('windows', 1430, 890, { full: true });
  await run('mac', 910, 610, { mac: true, theme: 'dark' });
  await run('windows-popout', 580, 620, { popout: true });
  await run('mac-popout', 530, 560, { popout: true, mac: true, theme: 'dark' });
  await run('phone', 390, 844, { mobile: true });
} finally {
  await browser.close();
  web.close();
}
