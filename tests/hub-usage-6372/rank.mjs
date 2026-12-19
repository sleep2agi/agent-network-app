// Run on both exports with the same synthetic network. BASELINE=1 skips
// new UI assertions on desktop-v0.2.750. No production nodes or credentials.
import assert from 'node:assert/strict';
import { mkdirSync } from 'node:fs';
import { serveExport, initScript, findChromium, ANDROID_UA } from '../test-layout-sweep/harness.mjs';
const { chromium } = await import(process.env.PLAYWRIGHT_MODULE || 'playwright');
const { WEB_DIR, OUT } = process.env;
const baseline = process.env.BASELINE === '1';
const web = await serveExport(WEB_DIR);
const browser = await chromium.launch({ executablePath: findChromium(), headless: true });
if (OUT) mkdirSync(OUT, { recursive: true });

function seed({ theme, language, large, groups }) {
  localStorage.setItem('theme_mode_v1', theme);
  localStorage.setItem('anet.language.v1', language);
  if (large) localStorage.setItem('ui_scale_v1', JSON.stringify({ font: 'xlarge' }));
  const network_id = 'net-sweep';
  const names = language === 'zh'
    ? ['前端开发', '客户端研发', '数据分析', '内容编辑', '应用测试', '平台架构', '服务端研发', '运营助手', '设计评审', '文档维护']
    : ['Front end', 'Mobile engineering', 'Analytics', 'Editorial', 'QA', 'Architecture', 'Back end', 'Operations'];
  const nodes = Array.from({ length: 505 }, (_, i) => ({
    node_id: 'demo-' + (i + 1), alias: names[i] ?? 'Agent ' + (i + 1),
    ...(i === 11 ? { node_name: 'A very long name for a node on a narrow screen · 短屏回归测试' } : {}),
  }));
  const amounts = [18374200, 9257200, 8316000, 7426000, 5738000, 5120000, 4300000, 3782000, 3432000, 3230000];
  const sum = (array, fn) => array.reduce((s, v) => s + fn(v), 0);
  const weights = Array.from({ length: 37 }, (_, i) => (37 - i) ** 1.83);
  const remainder = 101471100 - sum(amounts, n => n);
  const weight = sum(weights, n => n);
  const tail = weights.map(n => Math.round(n * remainder / weight));
  tail[0] += remainder - sum(tail, n => n);
  amounts.push(...tail, 0);
  const reports = nodes.slice(0, 48).map(({ node_id, alias }, i) => {
    const total = amounts[i];
    const output_tokens = Math.round(total * (0.05 + (i % 6) * 0.015));
    return { node_id, alias, input_tokens: total - output_tokens, output_tokens, cache_read_tokens: total * 98, turns: Math.round(total / 7210) };
  });
  // Fix the range so both releases see an identical 9-digit non-cache subtotal and 11-digit cache.
  for (const [key, target] of Object.entries({ input_tokens: 92736800, output_tokens: 8734300, cache_read_tokens: 10087633800 })) {
    reports[0][key] += target - sum(reports, row => row[key]);
  }
  const group = (id, name, parent_id = null, sort = 0) => ({ id, name, parent_id, sort });
  const teams = [group('rd', '产品研发'), group('client', '客户端', 'rd'), group('infra', '基础设施', 'rd', 1),
    group('data', '数据洞察', null, 1), group('content', '内容创作', null, 2), group('qa', '质量保障', null, 3),
    group('growth', '用户增长', null, 4), group('design', '创意设计', null, 5), group('ops', '运维支持', null, 6)];
  const departments = [group('studio', '产品中心'), group('mobile', '移动应用部', 'studio'), group('web', '网站部', 'studio', 1),
    group('cloud', '云平台中心', null, 1), group('media', '内容中心', null, 2), group('research', '数据中心', null, 3)];
  window.membershipReads = [];
  if (groups) {
    const membership = ['client', 'client', 'data', 'content', 'qa', 'infra', 'rd', 'growth', 'design', 'content'];
    const organization = ['web', 'mobile', 'research', 'media', 'mobile', 'cloud', 'studio', 'media', 'web', 'media'];
    const teamIds = ['infra', 'data', 'content', 'qa', 'growth', 'design', null, 'rd', 'ops'];
    for (const t of teams) t.members = [];
    nodes.forEach((node, i) => {
      const team = i < 10 ? membership[i] : i === 48 ? 'client' : teamIds[i % (i < 48 ? 8 : 9)];
      teams.find(t => t.id === team)?.members.push({ node_id: node.node_id, alias: node.alias });
      node.department_id = i < 10 ? organization[i] : i === 48 ? 'mobile' : ['cloud', 'media', 'research', 'studio', null, 'web'][i % 6];
    });
  }
  window.reads = [];
  window.__routeOverride = (u) => {
    if (groups && u.pathname === '/api/networks/net-sweep/agent-teams') {
      window.membershipReads.push('teams');
      return { ok: true, network_id, teams };
    }
    if (groups && u.pathname === '/api/networks/net-sweep/departments') {
      window.membershipReads.push('org');
      return { ok: true, network_id: window.foreignOrg ? 'another-network' : network_id, departments, members: [] };
    }
    if (u.pathname === '/api/auth/me') return { ok: true, current_network: network_id,
      user: { username: 'tester', role: 'member' }, networks: [{ network_id, member_role: 'member' }] };
    if (u.pathname === '/api/nodes') return { nodes };
    if (u.pathname !== '/api/token-usage') return undefined;
    const node_id = u.searchParams.get('node_id'), since_hours = Number(u.searchParams.get('since_hours'));
    window.reads.push(node_id);
    if (!node_id) return { ok: true, network_id, since_hours, nodes: reports };
    const r = reports.find(n => n.node_id === node_id);
    return { ok: true, network_id, node_id, since_hours, nodes: [r], by_model: [{ ...r, model: 'demo-model' }] };
  };
}

async function scene(width, height, theme, language = 'zh', large = false, groups = false) {
  const phone = width < 700;
  const ctx = await browser.newContext({
    viewport: { width, height }, colorScheme: theme, locale: language === 'zh' ? 'zh-CN' : 'en-US',
    deviceScaleFactor: phone ? 2 : 1,
    ...(phone ? { userAgent: ANDROID_UA, hasTouch: true } : {}),
  });
  const page = await ctx.newPage();
  const errors = [];
  page.on('pageerror', e => errors.push(e.message));
  page.setDefaultTimeout(8500);
  const settings = JSON.stringify({ theme, language, large, groups });
  const stub = initScript.toString().replaceAll('http://mock-hub.invalid', 'https://hub.example.test');
  await page.addInitScript({ content: '(' + stub + ')(' + settings + ');(' + seed + ')(' + settings + ');' });
  const get = id => page.getByTestId(id);
  const snap = async slug => {
    if (OUT) await page.screenshot({ path: OUT + '/' + width + '-' + theme + '-' + slug + '.png', animations: 'disabled' });
  };
  try {
    const insets = width === 424 ? '46,0,20,0' : phone ? '36,0,24,0' : '0,0,0,0';
    await page.goto(web.url + '?safeAreaSim=' + insets);
    if (phone) {
      await get('mobile-tab-settings').tap();
      await get('settings-tool-hubUsage').tap();
    } else {
      await get('desktop-rail').getByRole('tab', { name: '服务器', exact: true }).click();
      await get('server-nav-hubUsage').click();
    }
    await get('usage-row-demo-1').waitFor();
    await page.evaluate(() => document.fonts.ready);
    await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
    const metrics = await get('usage-list').evaluate(el => {
      const list = el.getBoundingClientRect();
      const rows = [...el.querySelectorAll('[data-testid^="usage-row-"]')].map(r => r.getBoundingClientRect());
      return { first: Math.round(rows[0].top), bottom: Math.round(list.bottom),
        height: Math.round(rows[0].height), complete: rows.filter(r => r.top >= list.top && r.bottom <= list.bottom + 0.5).length };
    });
    if (!groups) await snap('summary');
    console.log('first screen', width, theme, JSON.stringify(metrics));
    // Opening Settings can also warm the separate agent list poller.
    const initial = await page.evaluate(() => window.reads);
    assert(initial.length > 0 && initial.every(id => id === null));
    assert.deepEqual(errors, []);
    if (baseline) return;
    assert(metrics.complete >= (large ? 3 : 4), JSON.stringify(metrics));
    const usage = name => get('usage-' + name);
    assert(await usage('title').evaluate(el => el.clientHeight < parseFloat(getComputedStyle(el).fontSize) * 1.65),
      'title must stay on one line');
    for (const key of ['total', 'input', 'output', 'cache']) {
      assert(await usage(key).evaluate(el => el.clientHeight < parseFloat(getComputedStyle(el).fontSize) * 1.65),
        key + ' must fit on one line');
    }
    const aligned = await Promise.all(['input', 'output', 'cache'].map(async id => Math.round((await usage(id).boundingBox()).y)));
    assert(Math.max(...aligned) - Math.min(...aligned) <= 1, 'misaligned amounts ' + aligned);
    const overflow = await get('hub-usage').evaluate(el => [...el.querySelectorAll('*')]
      .filter(n => n.clientWidth && n.tagName !== 'INPUT' && getComputedStyle(n).whiteSpace !== 'nowrap' && n.scrollWidth > n.clientWidth + 1)
      .map(n => [n.dataset?.testid, n.clientWidth, n.scrollWidth, n.textContent.slice(0, 30)]));
    assert.deepEqual(overflow, []);
    for (const [key, count] of [['reported', 48], ['missing', 457], ['all', 505]]) {
      assert((await usage('filter-' + key).innerText()).endsWith(String(count)));
    }
    if (groups) {
      await usage('view-team').click();
      await usage('group-group:rd').waitFor();
      await snap('teams');
      await usage('group-group:rd').click();
      assert.equal(await usage('view-node').getAttribute('aria-selected'), 'true');
      await usage('row-demo-1').waitFor();
      assert.equal(await usage('row-demo-4').count(), 0);
      await usage('view-team').click();
      await usage('group-direct:rd').waitFor();
      assert.equal(await usage('amount-group:client').getAttribute('aria-label'), '2,878,974,600');
      await usage('group-group:client').click();
      assert((await usage('filter-all').innerText()).endsWith(' 3'));
      await usage('exact').click();
      assert.equal(await usage('exact-total').innerText(), '2,878,974,600');
      await usage('exact').click();
      await usage('reset-scope').click();
      await usage('view-org').click();
      await usage('group-group:studio').waitFor();
      await snap('organizations');
      await usage('group-group:studio').click();
      await usage('view-team').click();
      await usage('group-group:rd').waitFor();
      await snap('organization-teams');
      await usage('pick-org').click();
      await usage('option-group:mobile').waitFor();
      const scrolls = await get('agent-org-selector-body').evaluate(el => Array.from(el.querySelectorAll('*'))
        .some(n => n.scrollHeight > n.clientHeight && ['auto', 'scroll'].includes(getComputedStyle(n).overflowY)));
      assert(scrolls, 'The organization picker must scroll within its own dialog');
      await snap('picker');
      await usage('option-unassigned').scrollIntoViewIfNeeded();
      const option = await usage('option-unassigned').boundingBox();
      const dialog = await get('agent-org-selector').boundingBox();
      assert(option.y + option.height <= dialog.y + dialog.height, 'Last choice overflows the picker');
      await get('agent-org-selector-search').fill('移动');
      await usage('option-group:mobile').click();
      await usage('group-group:rd').click();
      // The department spans multiple teams. Intersecting with R&D leaves one
      // reported node plus one missing node, with the entire share going to #2.
      await usage('row-demo-2').getByText('100%', { exact: true }).waitFor();
      assert((await usage('filter-reported').innerText()).endsWith(' 1'));
      assert((await usage('filter-missing').innerText()).endsWith(' 1'));
      assert((await usage('filter-all').innerText()).endsWith(' 2'));
      await usage('filter-all').click();
      await usage('row-demo-49').waitFor();
      await usage('exact').click();
      assert.equal(await usage('exact-total').innerText(), '916,462,800');
      await snap('intersection');
      assert.deepEqual(await page.evaluate(() => window.reads), initial);
      const memberships = await page.evaluate(() => window.membershipReads);
      await usage('period-168').click();
      await usage('row-demo-49').waitFor();
      assert.deepEqual(await page.evaluate(() => window.membershipReads), memberships);
      assert.deepEqual(await page.evaluate(() => window.reads), [...initial, null]);
      await usage('pick-team').click();
      assert((await usage('option-group:content').innerText()).includes('0 个节点'));
      assert((await usage('option-group:rd').innerText()).includes('2 个节点'));
      await usage('option-group:content').click();
      await usage('empty-scope').waitFor();
      await usage('pick-team').click();
      await usage('option-all').click();
      await usage('row-demo-5').waitFor();
      await page.evaluate(() => { window.foreignOrg = true; });
      await usage('refresh').click();
      await usage('return-all').waitFor();
      assert.equal(await usage('total').count(), 0);
      assert.equal(await usage('row-demo-1').count(), 0);
      await usage('return-all').click();
      await usage('row-demo-1').waitFor();
      assert.equal(await usage('total').innerText(), '101.9 亿');
      assert.deepEqual(errors, []);
      console.log('PASS', width, 'team totals, organization picker, drill-down, intersection, period, missing, empty, network guard');
      return;
    }
    assert.equal(await usage('filter-reported').getAttribute('aria-selected'), 'true');
    assert.equal(await usage('total').innerText(), language === 'zh' ? '101.9 亿' : '10.19B');
    assert.equal(await usage('cache').innerText(), language === 'zh' ? '100.9 亿' : '10.09B');
    await usage('exact').click();
    assert.equal(await usage('exact-total').innerText(), '10,189,104,900');
    assert.equal(await usage('exact-cache').innerText(), '10,087,633,800');
    assert.equal(await usage('share-cache').innerText(), '99%');
    await snap('exact');
    await usage('exact').click();
    await usage('filter-missing').click();
    await usage('row-demo-1').waitFor({ state: 'detached' });
    assert.equal(await usage('sort').count(), 0);
    const firstMissing = page.locator('[data-testid^="usage-row-demo-"]').first();
    await firstMissing.click();
    assert.equal(await usage('node-exact-total').count(), 0);
    await snap('missing');
    assert.deepEqual(await page.evaluate(() => window.reads), initial);
    await usage('filter-reported').click();
    if (phone) await usage('toggle-search').click();
    await usage('search').fill('demo-505');
    await usage('search-all').click();
    await usage('row-demo-505').waitFor();
    assert.equal(await usage('amount-demo-505').count(), 0);
    await usage('search').fill('DEMO-48');
    assert.equal(await usage('amount-demo-48').innerText(), '0');
    await usage('search').fill(language === 'zh' ? '客户端' : 'Mobile eng');
    const second = usage('row-demo-2');
    await second.getByText('9%', { exact: true }).waitFor();
    await second.getByText('2', { exact: true }).waitFor();
    await usage('clear').click();
    if (phone) await usage('toggle-search').click();
    await usage('filter-reported').click();
    await usage('row-demo-1').click();
    await usage('detail-demo-1').getByText('demo-model', { exact: true }).waitFor();
    assert.equal(await usage('node-exact-total').innerText(), '1,962,511,800');
    assert.deepEqual(await page.evaluate(() => window.reads), [...initial, 'demo-1']);
    await snap('detail');
    assert.deepEqual(errors, []);
    console.log('PASS', width, language, 'scope, precision, filters, search, lazy breakdown');
  } catch (e) {
    await snap('failure');
    console.error(width, errors.slice(0,2), (await page.locator('body').innerText()).slice(0,220));
    throw e;
  } finally { await ctx.close(); }
}

try {
  if (!baseline) {
    await scene(1440, 900, 'light', 'zh', false, true);
    await scene(390, 844, 'dark', 'zh', false, true);
  }
  await scene(424, 622, 'light');
  await scene(1440, 900, 'light');
  await scene(390, 844, 'dark');
  await scene(320, 640, 'dark', 'en');
  if (!baseline) {
    await scene(375, 730, 'light');
    await scene(360, 780, 'light', 'zh', true);
    await scene(320, 740, 'light', 'en', true);
    await scene(1050, 820, 'dark');
  }
} finally { await browser.close(); web.close(); }
