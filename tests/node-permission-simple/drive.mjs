// admin 2026-11-16「还是没有一个简单易用明了的权限方案」「交互体验要好」:节点权限「两个问题」。
//
// 渲染态 web export + 页内 Hub fixture。断言:
//   ① 默认:「成员」「所有人」选中;细项卡片收在「高级」里(默认看不到「可以发给」)
//   ② 点「部门管理」→ 就地出部门列表 → 点部门:一次 PUT grants = 三项 edit 同一部门;标题旁「已保存」
//   ③ 点「本部门」(收窄)→ 先出确认,不发请求;确认 → PUT inbox = [dept:d_a, user:admin]
//   ④ 点「只有主人」→ 确认 → PUT inbox = [user:admin];取消则不发
//   ⑤ 节点没部门 ⇒「本部门」灰掉并写原因
//   ⑥ 对不上任何一档的授权 ⇒ 显示「自定义」;改成「成员」先确认会替换
//   ⑦ 手机宽度不横向溢出;无页面错误
//   ⑧ 双栏 / 单栏、自定义收件名单定位、读取失败和重试、收窄 / 删除确认与取消
import { mkdirSync } from 'node:fs';
import { serveExport, initScript, findChromium } from '../test-layout-sweep/harness.mjs';

const { chromium } = await import(process.env.PLAYWRIGHT_MODULE || 'playwright');
const web = await serveExport(process.env.WEB_DIR);
const OUT = process.env.OUT_DIR || '/tmp/node-permission-simple';
mkdirSync(OUT, { recursive: true });
const browser = await chromium.launch({ headless: true, executablePath: findChromium(), args: ['--no-sandbox'] });

const fixture = ({ noDept, customGrants, noOwner, grantsFail, lifecycle, assignOwner }) => {
  const NET = 'net-org';
  const now = new Date().toISOString();
  const node = { node_id: 'n_100', alias: '通信欧', owner_user_id: noOwner ? null : 'u_me', permission_mode: 'normal', department_id: noDept ? null : 'd_a', lifecycle_state: 'active',
    viewer_can: { permission_mode: true }, attrs_revision: 1, inbox_allowlist: null, peer_allowlist: null, tool_allowlist: null };
  let grants = customGrants ? [{ capability: 'schedules', scope_kind: 'network', scope_id: '', level: 'read' }] : [];
  const capabilities = ['schedules', 'board', 'rules', ...(lifecycle ? ['node_lifecycle', 'node_delete'] : [])];
  const humans = [{ user_id: 'u_me', username: 'admin' }];
  if (assignOwner) humans.push({ user_id: 'u_new', username: 'lin' });
  window.__puts = { grants: [], inbox: [], mode: [], owner: [] };
  window.__routeOverride = (u, body, method) => {
    const p = u.pathname;
    if (p === '/health') return { ok: true, version: '0.9.0-preview.285', capabilities: ['node_permission_mode', 'node_inbox_allowlist', 'node_inbox_allowlist_dept', 'node_grants', ...(lifecycle ? ['node_lifecycle_grants'] : []), ...(assignOwner ? ['node_owner_assign'] : [])] };
    if (p === '/api/auth/me') return { ok: true, user: { user_id: 'u_me', username: 'admin', role: 'admin' }, current_network: NET, networks: [{ network_id: NET, network_name: '网络', member_role: 'owner' }] };
    if (p === '/api/dm/threads') return { ok: true, threads: [] };
    if (p === '/api/status') return { ok: true, sessions: [{ alias: '通信欧', status: 'idle', agent: 'claude-code', runtime: 'agent-node', node_id: 'n_100', updated_at: now }] };
    if (p === '/api/nodes/n_100/grants' && method === 'PUT') { const b = JSON.parse(body || '{}'); window.__puts.grants.push(b.grants); grants = b.grants; return { ok: true, grants, capabilities }; }
    if (p === '/api/nodes/n_100/grants' && grantsFail) { grantsFail = false; return { ok: false, error: 'unavailable' }; }
    if (p === '/api/nodes/n_100/grants') return { ok: true, grants, capabilities };
    if (p === '/api/nodes/n_100/inbox-allowlist' && method === 'PUT') { const b = JSON.parse(body || '{}'); window.__puts.inbox.push(b.senders); node.inbox_allowlist = b.senders; return { ok: true, node_id: 'n_100', senders: b.senders }; }
    if (p === '/api/nodes/n_100/permission-mode' && method === 'PUT') { const b = JSON.parse(body || '{}'); window.__puts.mode.push(b.permission_mode ?? b.mode); return { ok: true, node_id: 'n_100', permission_mode: b.permission_mode ?? b.mode }; }
    if (p === '/api/nodes') return { ok: true, nodes: [{ ...node }] };
    if (p === `/api/networks/${NET}/departments`) return { ok: true, departments: [
      { id: 'd_a', name: 'ANet', parent_id: null, leader_user_id: null, sort: 0, viewer_can: { manage: true, create_child: true }, member_count: 0 },
      { id: 'd_b', name: lifecycle ? 'CustomerServiceAndAutomationEngineeringDeliveryDivisionWest' : 'TMWork', parent_id: null, leader_user_id: null, sort: 1, viewer_can: { manage: true, create_child: true }, member_count: 0 },
    ], members: [] };
    if (p === `/api/networks/${NET}/humans`) return { ok: true, humans };
    if (assignOwner && p === `/api/networks/${NET}/members`) return { ok: true, members: humans.map(h => ({ ...h, role: h.user_id === 'u_me' ? 'owner' : 'member' })) };
    if (p === '/api/nodes/n_100/owner' && method === 'PUT') {
      const { owner_user_id } = JSON.parse(body);
      window.__puts.owner.push(owner_user_id);
      if (!assignOwner) return null;
      node.owner_user_id = owner_user_id;
      return { ok: true, owner_user_id };
    }
    if (p === '/api/requirements/people/directory') return { ok: true, people: [{ user_id: 'u_me', username: 'admin', agents: [{ node_id: 'n_100', alias: '通信欧', updated_at: now, lifecycle_state: 'active', department_id: noDept ? null : 'd_a' }] }], agents_without_owner: [], has_more: false, next_offset: null, agent_department_supported: true };
    if (p === '/api/requirements/people') return { ok: true, people: [] };
    return undefined;
  };
};

const results = [];
const record = (name, ok, detail) => { results.push(ok); console.log(`${ok ? '✓' : '✗'} ${name}${ok ? '' : ' ' + JSON.stringify(detail)}`); };
const tid = s => `[data-testid="${s}"]`;
const checked = async (page, id) => (await page.locator(tid(id)).getAttribute('aria-checked')) === 'true';

// Check both edges before Playwright auto-scrolls an obscured button on click.
const reachable = (page, id) => page.locator(tid(id)).evaluate(el => {
  const r = el.getBoundingClientRect();
  return r.height >= 44 && [r.top + 2, r.bottom - 2].every(y => el.contains(document.elementFromPoint(r.left + r.width / 2, y)));
});
const panels = page => Promise.all(['role', 'reach'].map(key => page.locator(tid(`node-perm-${key}-panel`)).boundingBox()));
const openInbox = async (page, label) => {
  const action = page.locator(tid('node-perm-reach-custom'));
  const before = await page.evaluate(() => JSON.stringify(window.__puts));
  await action.focus();
  await action.press('Enter');
  const editor = page.locator(tid('node-perm-receive'));
  await editor.waitFor();
  await page.waitForFunction(() => document.activeElement?.dataset?.testid === 'node-perm-receive');
  const box = await editor.boundingBox();
  const after = await page.evaluate(() => JSON.stringify(window.__puts));
  record(label + ' 键盘直达收件名单，定位可见且不改权限', box.y >= -1 && box.y < page.viewportSize().height / 2 && before === after, box);
};

// 检查实际合成前的两个不透明实底。透明选中块没有可辨认的轮廓，直接判失败。
const checkScope = async (page, theme) => {
  const chip = page.locator(tid('node-lifecycle-scope-department'));
  const ratio = await chip.evaluate(el => {
    const luminance = node => {
      const match = /^rgb\((\d+), (\d+), (\d+)\)$/.exec(getComputedStyle(node).backgroundColor);
      if (!match) return NaN;
      const [r, g, b] = match.slice(1).map(v => +v / 255).map(x => x <= 0.04045 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4);
      return 0.2126 * r + 0.7152 * g + 0.0722 * b;
    };
    const a = luminance(el), b = luminance(el.closest('[role="radiogroup"]'));
    return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
  });
  record(theme + ' 授权范围选中块与底槽对比度 ≥ 3:1', ratio >= 3 && await checked(page, 'node-lifecycle-scope-department'), ratio);
};

const open = async (opts, viewport = { width: 1240, height: 900 }) => {
  const theme = opts.theme || 'light';
  const ctx = await browser.newContext({ locale: 'zh-CN', viewport, colorScheme: theme });
  const page = await ctx.newPage();
  page.setDefaultTimeout(15000);
  const errors = [];
  page.on('pageerror', e => errors.push(String(e)));
  await page.addInitScript(initScript, { theme });
  await page.addInitScript(fixture, opts);
  await page.goto(`${web.url}?safeAreaSim=0,0,0,0`);
  if (viewport.width < 600) {
    await page.locator(tid('mobile-tab-org')).click();
    await page.locator(tid(opts.noDept ? 'agent-org-dept-unassigned' : 'agent-org-dept-d_a')).first().click().catch(async () => { await page.getByText(opts.noDept ? '未归属' : 'ANet', { exact: true }).first().click(); });
  } else {
    await page.getByRole('tab', { name: '组织', exact: true }).click();
    await page.locator(tid(opts.noDept ? 'agent-org-dept-unassigned' : 'agent-org-dept-d_a')).click();
  }
  await page.locator(tid('agent-org-agent-n_100-label')).click();
  await page.locator(tid('node-perm-simple')).waitFor();
  await page.waitForTimeout(800);
  return { ctx, page, errors };
};

{
  const { ctx, page, errors } = await open({});
  await page.screenshot({ path: `${OUT}/1-default.png`, fullPage: false });
  const [left, right] = await panels(page);
  record('桌面两组并排、互不遮挡', left.y === right.y && left.x + left.width < right.x, { left, right });
  record('① 默认「成员」「所有人」选中', await checked(page, 'node-perm-role-member') && await checked(page, 'node-perm-reach-all'), null);
  record('① 细项收在「高级」里(默认看不到「可以发给」卡)', (await page.locator(tid('node-peer-allowlist-card')).count()) === 0 && await page.locator(tid('node-perm-advanced-toggle')).isVisible(), null);

  await page.locator(tid('node-perm-role-dept')).click();
  await page.locator(tid('node-perm-role-dept-picker')).waitFor();
  const before = await page.evaluate(() => window.__puts.grants.length);
  await page.locator(tid('node-perm-role-dept-d_a')).click();
  await page.locator(tid('node-perm-simple-role-title-saved')).waitFor();
  const g = await page.evaluate(() => window.__puts.grants);
  record('② 部门管理:选部门前不发请求;选后一次 PUT 三项 edit 同部门', before === 0 && g.length === 1 && g[0].length === 3 && g[0].every(x => x.scope_kind === 'department' && x.scope_id === 'd_a' && x.level === 'edit'), g);
  record('② 部门管理选中并标出部门名', await checked(page, 'node-perm-role-dept') && (await page.locator(tid('node-perm-role-dept')).innerText()).includes('ANet'), null);
  await page.screenshot({ path: `${OUT}/2-dept.png` });

  await page.locator(tid('node-perm-reach-dept')).click();
  await page.locator(tid('node-perm-simple-confirm')).waitFor();
  const noPutYet = await page.evaluate(() => window.__puts.inbox.length === 0);
  await page.screenshot({ path: `${OUT}/3-confirm.png` });
  await page.locator(tid('node-perm-simple-confirm-ok')).click();
  await page.locator(tid('node-perm-simple-reach-title-saved')).waitFor();
  const inbox1 = await page.evaluate(() => window.__puts.inbox);
  record('③ 收窄先确认不发;确认后 inbox = [dept:d_a, user:admin]', noPutYet && JSON.stringify(inbox1) === JSON.stringify([['dept:d_a', 'user:admin']]), inbox1);

  await page.locator(tid('node-perm-reach-owner')).click();
  await page.locator(tid('node-perm-simple-confirm-cancel')).click();
  const afterCancel = await page.evaluate(() => window.__puts.inbox.length);
  await page.locator(tid('node-perm-reach-owner')).click();
  await page.locator(tid('node-perm-simple-confirm-ok')).click();
  await page.waitForTimeout(500);
  const inbox2 = await page.evaluate(() => window.__puts.inbox);
  record('④ 取消不发;确认后 inbox = [user:admin],「只有主人」选中', afterCancel === 1 && JSON.stringify(inbox2[1]) === JSON.stringify(['user:admin']) && await checked(page, 'node-perm-reach-owner'), inbox2);
  await openInbox(page, '桌面');
  record('跳转后原收件状态保留', await checked(page, 'node-perm-reach-owner'), null);
  record('⑦ 无页面错误(桌面)', errors.length === 0, errors);
  await ctx.close();
}
{
  const { ctx, page } = await open({ noDept: true });
  const dis = await page.locator(tid('node-perm-reach-dept')).getAttribute('aria-disabled');
  record('⑤ 节点没部门:「本部门」灰掉并写原因', dis === 'true' && (await page.locator(tid('node-perm-reach-dept')).innerText()).includes('还没归属部门'), dis);
  await ctx.close();
}
{
  const { ctx, page } = await open({ customGrants: true });
  record('⑥ 对不上任何一档 ⇒ 显示「自定义」', await page.locator(tid('node-perm-role-custom')).isVisible(), null);
  await page.locator(tid('node-perm-role-member')).click();
  await page.locator(tid('node-perm-simple-confirm')).waitFor();
  const msg = await page.locator(tid('node-perm-simple-confirm')).innerText();
  await page.locator(tid('node-perm-simple-confirm-ok')).click();
  await page.waitForTimeout(500);
  const g = await page.evaluate(() => window.__puts.grants);
  record('⑥ 改成「成员」先说会替换,确认后授权清空', msg.includes('替换') && g.length === 1 && g[0].length === 0, { msg, g });
  await ctx.close();
}
{
  const { ctx, page } = await open({ noOwner: true, grantsFail: true });
  const role = page.locator(tid('node-perm-role-member'));
  const disabled = await Promise.all(['dept', 'owner'].map(r => page.locator(tid('node-perm-reach-' + r)).getAttribute('aria-disabled')));
  record('主人未知时两项禁用，只解释一次', disabled.every(v => v === 'true') && (await page.getByText(/未能识别节点主人/).count()) === 1, disabled);
  record('授权未读取时不误选成员', await role.count() === 0 && await page.locator(tid('node-perm-grants-retry')).isVisible(), null);
  await page.locator(tid('node-perm-grants-retry')).click();
  await role.waitFor();
  record('重试后回显实际角色，不发写请求', await checked(page, 'node-perm-role-member') && await page.evaluate(() => Object.values(window.__puts).every(rows => !rows.length)), null);
  await ctx.close();
}
{
  const { ctx, page, errors } = await open({ lifecycle: true }, { width: 390, height: 844 });
  await checkScope(page, '浅色');
  const [top, bottom] = await panels(page);
  record('手机两组纵排，首屏可点按指定名单', top.y + top.height < bottom.y && await reachable(page, 'node-perm-reach-custom'), { top, bottom });
  record('旧 Hub 不展示负责人编辑入口', await page.locator(tid('node-owner-edit-toggle')).count() === 0, null);
  await page.screenshot({ path: `${OUT}/7-phone.png` });
  await page.locator(tid('node-perm-reach-owner')).click();
  record('收窄确认按钮不被手机底栏遮挡', await reachable(page, 'node-perm-simple-confirm-ok'), null);
  await page.locator(tid('node-perm-simple-confirm-cancel')).click();
  await openInbox(page, '手机');
  record('名单选择有 44px 触控高度', await reachable(page, 'node-inbox-allowlist-dept-d_a'), null);
  const fits = await Promise.all(['node-lifecycle-dept-d_b', 'node-inbox-allowlist-dept-d_b'].map(id =>
    page.locator(tid(id)).evaluate(el => el.scrollWidth <= el.clientWidth + 1 && el.getBoundingClientRect().right <= innerWidth)));
  record('长部门名在授权与收件名单中换行，不被裁掉', fits.every(Boolean), fits);
  await page.locator(tid('node-lifecycle-delete-switch')).click();
  record('删除授权二次确认可见', await reachable(page, 'node-delete-confirm-ok'), null);
  await page.locator(tid('node-delete-confirm-cancel')).click();
  record('两项取消均不发请求', await page.evaluate(() => Object.values(window.__puts).every(rows => !rows.length)), null);
  await page.locator(tid('node-lifecycle-delete-switch')).click();
  await page.locator(tid('node-delete-confirm-ok')).click();
  await page.locator(tid('node-perm-role-custom')).waitFor();
  const put = await page.evaluate(() => window.__puts.grants);
  record('确认后只写一次删除授权，角色同步为自定义', put.length === 1 && put[0].length === 1 && put[0][0].capability === 'node_delete', put);
  const over = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  record('⑦ 手机不横向溢出、无页面错误', over <= 1 && errors.length === 0, { over, errors });
  await ctx.close();
}
{
  const { ctx, page, errors } = await open({ lifecycle: true, theme: 'dark' });
  await checkScope(page, '深色');
  record('深色浏览未改写授权、无页面错误', errors.length === 0 && await page.evaluate(() => Object.values(window.__puts).every(rows => !rows.length)), errors);
  await ctx.close();
}
{
  const { ctx, page, errors } = await open({ assignOwner: true }, { width: 390, height: 844 });
  const byId = id => page.locator(tid(id));
  record('可指派负责人时首屏仍能点指定名单', await reachable(page, 'node-perm-reach-custom'), null);
  await byId('node-perm-reach-owner').click();
  await byId('node-perm-simple-confirm').waitFor();
  await byId('node-owner-edit-toggle').click();
  await byId('node-owner-option-u_new').click();
  await byId('node-owner-saved').waitFor();
  await byId('node-perm-simple-confirm').waitFor({ state: 'hidden' });
  const writes = await page.evaluate(() => window.__puts);
  record('更换负责人后刷新收件说明、撤回原确认且仅写一次负责人',
    (await byId('node-perm-reach-owner').innerText()).includes('lin') && await checked(page, 'node-perm-reach-all')
    && JSON.stringify(writes.owner) === '["u_new"]' && !writes.inbox.length && !writes.grants.length && !writes.mode.length && !errors.length, writes);
  await ctx.close();
}
await browser.close();
web.close?.();
const passed = results.filter(Boolean).length;
console.log(`${passed}/${results.length} checks passed`);
process.exit(passed === results.length ? 0 : 1);
