// WEB_DIR=dist node tests/board-org-goals/drive.mjs
import assert from 'node:assert/strict';
import { mkdirSync } from 'node:fs';
import { serveExport, initScript, findChromium, ANDROID_UA, TEST_LOCALE } from '../test-layout-sweep/harness.mjs';

const { chromium } = await import(process.env.PLAYWRIGHT_MODULE || 'playwright');
const { WEB_DIR, OUT } = process.env;
if (!WEB_DIR) throw Error('Provide an Expo web export in WEB_DIR');
if (OUT) mkdirSync(OUT, { recursive: true });
const web = await serveExport(WEB_DIR);
const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH || findChromium() });

function fixture(mode) {
  const id = 'net-sweep';
  const now = new Date().toISOString();
  const projects = mode === 'none' || mode === 'restricted' ? [] : [
    { id: 'p_plan', name: '排产组', goal: '周五完成交接', hasDoc: true, orgGoalScopeIds: ['factory'], viewer_can: { edit: false } },
    { id: 'p_qa', name: '质检组', goal: null, hasDoc: false, orgGoalScopeIds: ['qa'], viewer_can: { edit: false } },
  ];
  const names = ['核对 A17 交货时间', '确认夜班质检人员', '整理交班记录', '核验 B12 首件'];
  window.__tasksFixture = {
    projects, capabilities: ['projects', 'description', 'checklist', 'tags', 'agent_owner', 'requirement_seq'],
    requirements: projects.length ? names.map((name, i) => ({
      id: 'r_' + i, seq: 23 - i, name, assignee: '', project_id: i === 3 ? 'p_qa' : 'p_plan', priority: 'normal',
      column: ['doing', 'todo', 'done', 'todo'][i], createdAt: now, updatedAt: now, tags: [], checklist: [],
    })) : [],
  };
  const factory = { scope_id: 'factory', name: '制造团队（示例）', goal: '本月优先保障加急订单按时交付', has_doc: true, updated_at: now };
  const qa = { ...factory, scope_id: 'qa', name: '质检组', goal: '确保每批首件有记录' };
  const goals = [factory, qa].map(g => ({ ...g, path: [g.name] }));
  window.reads = [];
  window.__routeOverride = (url, _body, method) => {
    const path = url.pathname;
    if (path === '/api/requirements/projects') {
      window.reads.push('catalog');
      if (mode === 'restricted') return { __status: 403, ok: false };
      return { ok: true, network_id: id, projects, ...(mode === 'legacy' || mode === 'absent' ? {} :
        { org_goals: window.cleared ? [] : goals }) };
    }
    const route = '/api/networks/' + id + '/';
    if (!path.startsWith(route)) return;
    const part = path.slice(route.length);
    if (!['org-goals', 'departments', 'org-goals/factory', 'org-goals/qa'].includes(part)) return;
    window.reads.push(method === 'GET' ? part : 'write');
    if (mode === 'absent') return null;
    if (part === 'org-goals') return { network_id: id, ok: true, root: { scope_id: 'root', goal: null }, departments: { factory, qa } };
    if (part === 'departments') return { network_id: id, ok: true, members: [], departments: [
      { id: 'factory', name: factory.name }, { id: 'plan', name: '排产组', parent_id: 'factory' }, { id: 'qa', name: qa.name },
    ] };
    if (window.wrongScope) return { network_id: id, scope_id: 'other', doc: 'wrong-scope' };
    if (window.wrongNetwork) return { network_id: 'other', scope_id: 'qa', doc: 'wrong-network' };
    return { ok: true, network_id: id, ...(part.endsWith('/qa')
      ? { ...qa, doc: '归档首件照片和质检记录。' }
      : { ...factory, doc: '## 排产组\n确认 A17 工单的交期和当班人员。\n\n## 质检组\n交接前复核首件，留下质检记录。' }) };
  };
}

async function check(width, mode) {
  const phone = width < 600;
  const theme = mode === 'legacy' ? 'dark' : 'light';
  const ctx = await browser.newContext({ viewport: { width, height: phone ? 844 : 860 }, colorScheme: theme, locale: TEST_LOCALE,
    deviceScaleFactor: phone ? 2 : 1, ...(phone && { userAgent: ANDROID_UA, hasTouch: true }) });
  const page = await ctx.newPage();
  const errors = [];
  page.on('pageerror', e => errors.push(e.message));
  page.setDefaultTimeout(6000);
  await page.addInitScript(initScript, { theme });
  await page.addInitScript(fixture, mode);
  const by = key => page.getByTestId(key);
  const snap = async name => {
    await page.evaluate(() => document.fonts.ready);
    if (OUT) await page.screenshot({ path: OUT + '/' + [mode, width, name].join('-') + '.png', animations: 'disabled' });
  };
  try {
    await page.goto(web.url + (phone ? '?safeAreaSim=0,0,0,0' : ''));
    if (phone) {
      await page.waitForFunction(() => !!window.__anetLayoutSweep);
      await page.evaluate(() => window.__anetLayoutSweep.setScreen({ name: 'tasks' }));
    } else {
      await page.locator('[data-testid="desktop-rail"] [aria-label="任务"]').first().click();
    }
    await by('requirement-board').waitFor();
    const bar = by('board-org-goals');
    if (mode === 'absent') {
      await page.waitForFunction(() => window.reads.includes('org-goals'));
      await page.getByText('核对 A17 交货时间', { exact: true }).first().waitFor();
      assert.equal(await bar.count() + await by('board-goal-retry').count(), 0);
      return;
    }
    await bar.waitFor();
    if (!phone) {
      await by('task-side-project-p_plan').click();
      await bar.getByText(/本月优先/).waitFor();
      await page.getByText(/周五完成交接/).first().waitFor();
    }
    const reads = await page.evaluate(() => window.reads);
    assert.equal(reads.filter(s => s.startsWith('org-goals/')).length, 0);
    assert.equal(reads.includes('org-goals'), mode === 'legacy' || mode === 'restricted');
    await snap('board');
    await bar.click();
    if (phone) {
      await by('board-goal-factory').waitFor();
      await snap('list');
      await by('board-goal-factory').click();
    }
    const detail = by('board-goal-detail');
    await detail.getByText(/确认 A17/).waitFor();
    await snap('detail');
    await by('board-goal-all').click();
    await page.evaluate(() => { window.wrongScope = true; });
    await by('board-goal-qa').click();
    const retry = by('board-goal-detail-retry');
    await retry.waitFor();
    assert.doesNotMatch(await detail.innerText(), /A17|wrong-scope/);
    await page.evaluate(() => { window.wrongScope = false; window.wrongNetwork = true; });
    await retry.click();
    await page.waitForFunction(() => window.reads.filter(x => x === 'org-goals/qa').length >= 2);
    await retry.waitFor();
    assert.doesNotMatch(await detail.innerText(), /wrong-network/);
    await page.evaluate(() => { window.wrongNetwork = false; });
    await retry.click();
    await detail.getByText(/归档首件/).waitFor();
    await by('board-goal-dialog-close').click();
    if (!phone) {
      await by('task-side-project-p_qa').click();
      await bar.getByText(/确保每批/).waitFor();
    }
    if (mode !== 'legacy' && mode !== 'restricted') {
      await page.evaluate(() => { window.cleared = true; });
      await bar.click();
      await bar.waitFor({ state: 'detached' });
      assert.equal(await by('board-goal-dialog').count(), 0);
    }
    assert.equal(await page.evaluate(() => window.reads.includes('write')), false);
    assert.deepEqual(errors, []);
  } catch (e) {
    console.error(mode, width, errors, await page.evaluate(() => [window.reads, document.body.innerText.slice(0, 320)]));
    await snap('error');
    throw e;
  } finally { await ctx.close(); }
}

try {
  for (const [width, mode] of [[1360, 'catalog'], [390, 'none'], [1280, 'legacy'], [360, 'catalog'], [375, 'restricted'], [1360, 'absent']]) {
    await check(width, mode);
    console.log('PASS', width, mode);
  }
} finally { await browser.close(); web.close(); }
