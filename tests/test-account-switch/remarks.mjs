// WEB_DIR=<expo web export> [OUT=<screenshots>] node tests/test-account-switch/remarks.mjs
// Real switcher, isolated Tauri bridge. No account, credential or remote Hub required.
import assert from 'node:assert/strict';
import { ANDROID_UA, findChromium, initScript, serveExport } from '../test-layout-sweep/harness.mjs';

const { chromium } = await import(process.env.PLAYWRIGHT_MODULE || 'playwright');
const web = await serveExport(process.env.WEB_DIR);
const browser = await chromium.launch({ executablePath: findChromium() });

function accounts({ theme, language }) {
  localStorage.setItem('theme_mode_v1', theme);
  localStorage.setItem('anet.language.v1', language);
  const profiles = ['office', 'lab', 'store', 'local-workspace'].map((profileId, i) => ({
    profileId, username: 'admin', serverUrl: 'https://hub-' + profileId + '.example.test',
    networkId: 'net-sweep', createdAt: i, updatedAt: 5 - i, requiresReauth: i === 2,
  }));
  const invoke = window.__TAURI_INTERNALS__.invoke;
  window.accountActions = [];
  window.__TAURI_INTERNALS__.invoke = async (cmd, args) => {
    if (cmd === 'list_desktop_profiles') return JSON.stringify({ active_profile_id: 'office', profiles });
    if (cmd === 'load_active_desktop_profile') return JSON.stringify({ ...JSON.parse(await invoke(cmd, args)), ...profiles[0] });
    if (cmd === 'sign_out_desktop_profile') {
      window.accountActions.push([cmd, args.profileId]);
      return null;
    }
    if (['switch_desktop_profile', 'update_desktop_profile', 'remove_desktop_profile', 'plugin:webview|create_webview_window'].includes(cmd)) window.accountActions.push(cmd);
    return invoke(cmd, args);
  };
}

async function check(width, theme, language) {
  const phone = width < 600;
  const opts = { theme, language };
  const page = await browser.newPage({
    viewport: { width, height: phone ? 740 : 900 }, deviceScaleFactor: 2, locale: language === 'en' ? 'en-US' : 'zh-CN',
    ...(phone ? { isMobile: true, hasTouch: true, userAgent: ANDROID_UA } : {}),
  });
  page.setDefaultTimeout(6500);
  const errors = [];
  page.on('pageerror', e => errors.push(e.message));
  await page.route('**/*', route => route.request().url().startsWith(web.url) ? route.continue() : route.abort());
  await page.addInitScript({ content: [initScript, accounts].map(fn => '(' + fn + ')(' + JSON.stringify(opts) + ');').join('\n') });
  const id = key => page.getByTestId(key);
  const edit = key => id('account-switch-edit-nick-' + key);
  const label = key => id('account-switch-label-' + key).innerText();
  const panel = id(phone ? 'account-switch-sheet' : 'account-switch-dialog');
  const open = () => id(phone ? 'mobile-account-switcher-btn' : 'desktop-rail-account').click();
  const input = id('account-switch-nick-input');
  const capture = async step => {
    if (process.env.OUT) await panel.screenshot({ path: process.env.OUT + '/' + width + '-' + step + '.png', animations: 'disabled' });
  };
  try {
    await page.goto(web.url);
    await open();
    await edit('lab').waitFor();
    assert.equal(await edit('local-workspace').count(), 0);
    assert.equal(await edit('store').count(), 1);
    assert.equal(await label('lab'), 'admin');
    const before = await page.evaluate(() => localStorage.getItem('anet_account_mru_v1'));
    if (!phone) {
      assert.equal(await edit('lab').innerText(), language === 'zh' ? '备注' : 'Label');
      assert.equal((await edit('lab').boundingBox()).x, (await edit('store').boundingBox()).x);
    }
    await capture('start');
    if (phone) await edit('lab').tap();
    else await edit('lab').press('Enter');
    await input.fill('测试环境');
    await input.press('2');
    assert.equal(await input.inputValue(), '测试环境2');
    await capture('editing');
    await input.press('Enter');
    assert.equal(await label('lab'), '测试环境2');
    assert.equal(await label('office'), 'admin');
    await edit('office').click();
    await input.fill('公司主网');
    await id('account-switch-nick-save').click();
    await edit('lab').click();
    assert.equal(await input.inputValue(), '测试环境2');
    await input.fill('取消修改');
    await input.press('Escape');
    assert.equal(await label('lab'), '测试环境2');
    assert.equal(await label('office'), '公司主网');
    assert.equal(await id('account-switch-row-office').getByTestId('account-switch-current').count(), 1);
    assert.match(await id('account-switch-username-lab').innerText(), /admin/);
    assert.match(await id('account-switch-host-lab').innerText(), /\*.*#[a-z0-9]{4}/);
    for (const key of ['office', 'lab']) {
      const host = id('account-switch-host-' + key);
      assert.ok(await host.evaluate(el => el.scrollWidth <= el.clientWidth + 1), 'keep the disambiguating suffix visible on ' + key);
    }
    assert.equal(await page.evaluate(() => localStorage.getItem('anet_account_mru_v1')), before);
    assert.deepEqual(await page.evaluate(() => window.accountActions), []);
    await page.mouse.move(0, 0);
    await capture('saved');
    await page.reload();
    await open();
    assert.equal(await label('lab'), '测试环境2');
    await edit('lab').click();
    await input.fill('');
    await id('account-switch-nick-save').click();
    assert.equal(await label('lab'), 'admin');
    assert.equal(await label('office'), '公司主网');
    assert.deepEqual(await page.evaluate(() => window.accountActions), []);
    await id('account-switch-manage').click();
    await edit('office').click();
    assert.equal(await input.inputValue(), '公司主网');
    await id('account-switch-nick-cancel').click();
    assert.equal(await label('office'), '公司主网');
    if (phone) {
      // A real switcher and compact settings page, with the native calls recorded by the isolated bridge.
      await id('account-switch-close').click();
      await id('mobile-tab-settings').click();
      const bottom = id('settings-logout-block');
      await bottom.click();
      const dialog = id('settings-sign-out-dialog');
      await dialog.waitFor();
      assert.match(await dialog.innerText(), /公司主网/);
      assert.equal(await id('settings-logout-confirm').count(), 0);
      await dialog.getByText(language === 'zh' ? '取消' : 'Cancel', { exact: true }).click();
      await dialog.waitFor({ state: 'hidden' });
      assert.deepEqual(await page.evaluate(() => window.accountActions), []);
      await id('settings-row-account').click();
      await id('settings-logout-row').click();
      await id('settings-logout-confirm').waitFor();
      assert.equal(await id('settings-sign-out-confirm').count(), 0);
      const remove = id('settings-remove-current-dialog');
      assert.match(await remove.innerText(), /公司主网/);
      assert.ok(!(await remove.innerText()).includes('\\n'), 'no raw escape before the removal warning');
      await remove.getByText(language === 'zh' ? '取消' : 'Cancel', { exact: true }).click();
      await id('settings-logout-confirm').waitFor({ state: 'hidden' });
      assert.deepEqual(await page.evaluate(() => window.accountActions), []);
      await id('settings-sign-out-row').click();
      await id('settings-sign-out-confirm').click();
      await page.waitForFunction(() => window.accountActions.length > 0);
      await id('settings-sign-out-row').waitFor({ state: 'hidden' });
      assert.deepEqual(await page.evaluate(() => window.accountActions), [['sign_out_desktop_profile', 'office']]);
      assert.equal(await page.evaluate(() => JSON.parse(localStorage.getItem('anet_account_nicknames_v1')).office), '公司主网');
    }
    assert.deepEqual(errors, []);
    console.log('PASS', width, theme, language);
  } catch (e) {
    console.error(width, (await page.locator('[data-testid]').evaluateAll(list => list.map(i => i.dataset.testid).filter(x => /account|login|rail/.test(x)).slice(0, 22))), errors);
    throw e;
  } finally {
    await page.close();
  }
}

try {
  await check(1440, 'light', 'zh');
  await check(1200, 'dark', 'en');
  await check(390, 'light', 'zh');
  await check(320, 'dark', 'en');
} finally {
  await browser.close();
  web.close();
}
