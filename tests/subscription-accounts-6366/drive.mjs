// Real exported UI against synthetic, in-page Hub replies. No login or provider access.
import assert from 'node:assert/strict';
import { mkdirSync } from 'node:fs';
import { serveExport, initScript, findChromium, TEST_LOCALE } from '../test-layout-sweep/harness.mjs';

const { chromium } = await import(process.env.PLAYWRIGHT_MODULE || 'playwright');
const web = await serveExport(process.env.WEB_DIR);
const browser = await chromium.launch({ headless: true, executablePath: process.env.CHROMIUM_PATH || findChromium() });
const out = process.env.SHOT_DIR;
if (out) mkdirSync(out, { recursive: true });

function fixture({ owner, theme, en }) {
  localStorage.setItem('theme_mode_v1', theme);
  localStorage.setItem('theme_style_v1', theme === 'light' ? 'warm-glow' : 'neutral');
  localStorage.setItem('anet.language.v1', en ? 'en' : 'zh');
  const now = Date.now();
  const iso = minutes => new Date(now + minutes * 60000).toISOString();
  const network_id = 'net-sweep';
  const record = (id, alias, pct, named = false, online = true) => ({
    id, network_id, provider: 'antigravity', account_key: named ? 'acct:te***@example.org' : 'node:' + id,
    account_label: named ? 'te***@example.org' : null, is_anonymous_fallback: !named,
    status: pct == null ? 'unknown' : 'ok', low_quota: pct != null && pct < 20,
    nodes: [{ node_id: id, alias, online, login_state: 'logged_in', last_seen_at: iso(online ? 0 : -60) }],
    quota: pct == null ? {} : {
      observed_at: iso(id === 'named-old' ? -15 : -1),
      five_hour: { remaining_pct: 94, reset_at: iso(133) },
      weekly: { remaining_pct: pct, reset_at: iso(5020) },
      active_group: 'Gemini Models',
      groups: [{ name: 'Gemini Models', buckets: [
        { window: 'weekly', remaining_pct: pct }, { window: '5h', remaining_pct: 94 },
      ] }],
    },
  });
  let accounts = [
    record('legacy-a', '设计工作站', null), record('legacy-b', '办公室 Mac', 59),
    record('legacy-c', '构建服务器', 12, false, false),
    record('named-old', '开发机', 16, true), record('named', '笔记本', 60, true),
  ];
  window.__removed = [];
  window.__routeOverride = (url, body, method) => {
    const base = '/api/hub/subscription-accounts';
    if (url.pathname === '/api/auth/me') return {
      ok: true, user: { username: 'tester', role: 'user' }, current_network: network_id,
      networks: [{ network_id, name: 'sweep', member_role: owner ? 'owner' : 'viewer' }],
    };
    if (url.pathname === base) return {
      ok: true, network_id, accounts: window.__legacyOnly ? accounts.filter(item => item.is_anonymous_fallback) : accounts,
      summary: { total_accounts: 5, low_quota_count: 2, by_provider: { antigravity: 5 } },
    };
    if (method === 'DELETE' && url.pathname.startsWith(base + '/')) {
      const id = url.pathname.split('/').pop();
      window.__removed.push([id, url.searchParams.get('network_id')]);
      accounts = accounts.filter(a => a.id !== id);
      return { ok: true, id };
    }
  };
}

try {
  for (const [width, theme, owner] of [[390, 'light', true], [320, 'dark', false], [1280, 'light', true]]) {
    const en = width === 320;
    const ctx = await browser.newContext({ locale: en ? 'en-US' : TEST_LOCALE,
      viewport: { width, height: 915 }, colorScheme: theme });
    const page = await ctx.newPage();
    page.setDefaultTimeout(6500);
    const errors = [];
    page.on('pageerror', err => errors.push(err.message));
    const stub = initScript.toString().replace('http://mock-hub.invalid', 'https://hub.example.test');
    await page.addInitScript({ content: `(${stub})({theme:"${theme}"});` });
    await page.addInitScript(fixture, { owner, theme, en });
    await page.goto(web.url + '?safeAreaSim=0,0,0,0');
    await page.waitForFunction(() => !!window.__anetLayoutSweep);
    await page.getByText('示例-A', { exact: true }).first().waitFor();
    await page.evaluate(() => window.__anetLayoutSweep.setScreen({ name: 'hubProviders' }));
    const section = page.getByTestId('hub-subscription-accounts-section');
    const find = suffix => page.getByTestId('hub-sub-' + suffix);
    const shot = async name => {
      if (out) await section.screenshot({ path: `${out}/${width}-${name}.png` });
    };
    const checkBounds = async () => {
      const { overflowX, overflowY } = await section.evaluate(el => ({
        overflowX: Math.max(el.scrollWidth - el.clientWidth, el.getBoundingClientRect().right - innerWidth),
        overflowY: el.scrollHeight - el.clientHeight,
      }));
      assert(overflowX <= 1 && overflowY <= 1, `Subscription content exceeds section by ${overflowX}, ${overflowY}px`);
    };
    await find('summary-total').waitFor();
    assert.match(await section.innerText(), en ? /Accounts & quotas/ : /订阅账号与额度/);
    await page.evaluate(() => document.fonts.ready);
    await checkBounds();
    await shot('collapsed');
    assert.match(await find('summary-total').innerText(), /1/);
    assert.match(await find('summary-unidentified').innerText(), /3/);
    assert.match(await find('summary-low').innerText(), /1/);
    assert.equal(await section.getByText('te***@example.org', { exact: true }).count(), 1);
    assert.equal(await find('unidentified-antigravity').count(), 1);
    assert.equal(await find('source-legacy-b').count(), 0);
    assert.match(await find('bar-named-weekly').innerText(), /60%/);
    await find('nodes-toggle-named').click();
    assert.match(await find('nodes-list-named').innerText(), /开发机/);
    assert.match(await find('nodes-list-named').innerText(), /笔记本/);
    await find('nodes-toggle-named').click();
    await find('filter-grok').click();
    await find('empty').waitFor();
    await find('filter-antigravity').click();
    assert.equal(await find('unidentified-antigravity').count(), 1);
    assert.doesNotMatch(await find('filter-antigravity').innerText(), /[0-9]/, 'unidentified records are not account counts');
    await find('unidentified-toggle-antigravity').click();
    const group = find('unidentified-antigravity');
    assert.equal(await group.locator('[data-testid^="hub-sub-source-toggle-"]').count(), 3);
    assert.match(await find('source-legacy-b').innerText(), /59%/);
    assert.doesNotMatch(await find('source-legacy-a').innerText(), /59%/);
    assert.doesNotMatch(await group.innerText(), /node:|acct:|匿名回退/);
    await shot('expanded');
    await checkBounds();
    await find('source-toggle-legacy-b').click();
    assert.match(await find('agy-groups-legacy-b').innerText(), /Gemini Models/);
    await checkBounds();
    const remove = find('delete-btn-legacy-b');
    if (owner) {
      await remove.click();
      const dialog = find('delete-dialog');
      await dialog.waitFor();
      assert.match(await dialog.innerText(), /办公室 Mac/);
      await find('delete-cancel').click();
      assert.deepEqual(await page.evaluate(() => window.__removed), []);
      await remove.click();
      await find('delete-confirm').click();
      await find('source-legacy-b').waitFor({ state: 'detached' });
      assert.deepEqual(await page.evaluate(() => window.__removed), [['legacy-b', 'net-sweep']]);
      await find('refresh-btn').click();
      await find('source-legacy-c').waitFor();
      assert.match(await find('summary-unidentified').innerText(), /2/);
      assert.equal(await find('source-legacy-a').count(), 1);
    } else {
      assert.equal(await section.locator('[data-testid^="hub-sub-delete-btn-"]').count(), 0);
    }
    // Some older networks report no identity at all. Never invent an account count.
    await page.evaluate(() => { window.__legacyOnly = true; });
    await find('refresh-btn').click();
    await find('summary-total').waitFor({ state: 'detached' });
    assert.equal(await section.locator('[data-testid^="hub-sub-account-card-"]').count(), 0);
    assert.equal(await find('unidentified-antigravity').count(), 1);
    await find('unidentified-toggle-antigravity').click();
    assert.equal(await group.locator('[data-testid^="hub-sub-source-toggle-"]').count(), 0);
    await checkBounds();
    await shot('legacy');
    assert.deepEqual(errors, []);
    console.log('PASS', width, theme, owner ? 'single cleanup' : 'read only');
    await ctx.close();
  }
} finally {
  await browser.close();
  web.close();
}
