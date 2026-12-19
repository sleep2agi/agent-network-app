// Desktop accounts in both the main workspace and the secondary settings window.
// All names and data are fixtures. The test never submits a password or contacts a Hub.
import assert from 'node:assert/strict';
import { mkdirSync } from 'node:fs';
import { serveExport, initScript, findChromium, openStubWindow } from '../test-layout-sweep/harness.mjs';

const { chromium } = await import(process.env.PLAYWRIGHT_MODULE || 'playwright');
const out = process.env.SHOT_DIR || process.env.OUT;
if (out) mkdirSync(out, { recursive: true });
const fixture = () => {
  localStorage.setItem('anet.language.v1', 'zh');
  const net = 'net-sweep';
  const members = [
    ['chen', '陈晓', 'owner'], ['lin', '林一', 'admin'], ['zhou', '周可欣', 'member'],
    ['wei', '魏安', 'member'], ['song', '宋嘉', 'member'], ['yan', '严清', 'viewer'],
    ['liao', '廖文', 'member'], ['tang', '唐雪', 'member'], ['qin', '秦川', 'member'],
  ].map(([username, display_name, role]) => ({ user_id: 'u_' + username, username, display_name, role, agent_access: 'all' }));
  const departments = [
    ['eng', '产品研发'], ['client', '客户端', 'eng'], ['mac', '桌面体验', 'client'], ['win', 'Windows 客户端', 'client'],
    ['mobile', '移动端', 'client'], ['server', '平台服务', 'eng'], ['web', '网站开发', 'eng'],
    ['media', '内容创作'], ['wx', '公众号', 'media'], ['vid', '视频制作', 'media'], ['design', '设计'], ['service', '客户服务'],
  ].map(([id, name, parent_id = null], sort) => ({ id, name, parent_id, leader_user_id: id === 'eng' ? 'u_lin' : null, sort }));
  const assignments = members.map(({ user_id }, i) => ({ user_id, department_id: [null, 'eng', 'client', 'media', 'vid', 'design'][i] ?? null }));
  window.__accountWrites = [];
  window.__routeOverride = (url, body, method) => {
    const p = url.pathname;
    if (p === '/api/auth/me') return { ok: true, user: { user_id: 'u_chen', username: 'chen', role: 'user' }, current_network: net,
      networks: [{ network_id: net, network_name: '创作工作室', member_role: 'owner', agent_access: 'all' }] };
    if (!p.startsWith('/api/networks/' + net + '/')) return;
    if (method && method !== 'GET') window.__accountWrites.push(p);
    if (p.endsWith('/members')) return { ok: true, members };
    if (p.endsWith('/departments')) return { ok: true, departments: departments.map(d => ({
      ...d, member_count: assignments.filter(a => a.department_id === d.id).length,
    })), members: assignments };
    if (p.endsWith('/agent-groups')) return { ok: true, groups: ['内容创作', '发布审核', '设计协作'].map((name, i) =>
      ({ group_id: 'g' + i, name, node_ids: [], member_count: 3 + i, granted_user_count: 2 })) };
    if (p.endsWith('/agent-teams')) return { ok: true, network_id: net, teams: [
      { id: 't1', parent_id: null, name: '创作团队', owner: null, members: [], sort: 0 },
    ] };
  };
};
const web = await serveExport(process.env.WEB_DIR);
const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH || findChromium(), headless: true });
const shot = async (p, name) => {
  if (!out) return;
  await p.evaluate(() => document.fonts.ready.then(() => undefined));
  await p.screenshot({ path: out + '/' + name + '.png', animations: 'disabled' });
};
const desktop = { width: 1405, height: 720 };
const fits = async (p, ...ids) => {
  for (const id of ids) {
    const rect = await p.getByTestId(id).boundingBox();
    assert.ok(rect && rect.x >= 0 && rect.x + rect.width <= p.viewportSize().width + 1 &&
      rect.y >= 0 && rect.y + rect.height <= p.viewportSize().height + 1, id + ' ' + JSON.stringify(rect));
  }
};
try {
  for (const theme of ['light', 'dark']) {
    const ctx = await browser.newContext({ viewport: desktop, colorScheme: theme, locale: 'zh-CN' });
    ctx.setDefaultTimeout(11000);
    const errors = [];
    ctx.on('weberror', e => errors.push(e.error().message));
    const page = await ctx.newPage();
    const scripts = [[initScript, { theme }], [fixture, undefined]];
    for (const [fn, arg] of scripts) await page.addInitScript(fn, arg);
    await page.goto(web.url + '?safeAreaSim=0,0,0,0');
    await page.getByRole('tab', { name: '组织', exact: true }).click();
    await page.getByTestId('agent-org-nav-members').click();
    await page.getByTestId('user-row-lin').waitFor();
    await page.getByTestId('member-section-agentTeams').waitFor();
    await shot(page, theme + '-workspace');
    await fits(page, 'user-management-new', 'user-management-my-password', 'user-row-lin');
    assert.equal(await page.getByTestId('user-row-chen').getAttribute('aria-disabled'), 'true');
    await page.getByTestId('user-management-my-password').click();
    const password = await openStubWindow(page, 'settings', scripts);
    assert.ok(password, 'the main workspace opens account settings');
    await password.getByTestId('change-password-current').waitFor();
    await shot(password, theme + '-password');
    await password.close();
    await page.getByRole('tab', { name: '设置', exact: true }).click();
    const settings = await openStubWindow(page, 'settings', scripts);
    assert.ok(settings);
    const id = key => settings.getByTestId(key);
    await settings.getByRole('button', { name: '设置分类 组织与权限' }).click();
    await id('org-access-tab-members').click();
    await id('user-row-lin').waitFor();
    await id('member-section-agentTeams').waitFor();
    await shot(settings, theme + '-accounts');
    await fits(settings, 'user-management-new', 'user-management-my-password', 'user-row-wei');
    await id('user-management-new').click();
    await id('new-user-username').waitFor();
    await id('new-user-password').waitFor();
    await shot(settings, theme + '-create');
    await id('new-user-cancel').click();
    await id('user-row-zhou').click();
    await id('member-password-help').click();
    await id('member-password-help-text').waitFor();
    assert.equal(await id('member-password-help').getAttribute('aria-expanded'), 'true');
    await shot(settings, theme + '-help');
    await id('grants-cancel').click();
    await id('user-management-search').fill('zhou');
    await id('member-section-departments').click();
    await id('org-tree-eng').waitFor();
    assert.equal(await id('user-management-members').count(), 0);
    await fits(settings, 'org-desktop', 'org-tree-eng', 'org-detail-name');
    await shot(settings, theme + '-departments');
    await id('member-section-agentGroups').click();
    await id('agent-group-new').waitFor();
    await shot(settings, theme + '-groups');
    assert.ok((await id('agent-group-new').boundingBox()).width < 180);
    await id('agent-group-new').click();
    await id('group-dialog').waitFor();
    await id('group-cancel').click();
    await settings.setViewportSize({ width: 860, height: 720 });
    await id('member-section-accounts').click();
    assert.equal(await id('user-management-search').inputValue(), 'zhou');
    await fits(settings, 'user-management-new', 'user-management-my-password', 'user-management-search');
    await shot(settings, theme + '-narrow');
    await id('user-management-my-password').click();
    await id('change-password-current').waitFor();
    for (const p of [settings, page]) assert.deepEqual(await p.evaluate(() => window.__accountWrites), []);
    assert.deepEqual(errors, []);
    console.log('PASS', theme, 'workspace, settings, create, password, departments, groups, narrow view, no writes');
    await ctx.close();
  }
} finally {
  await browser.close();
  web.close();
}
