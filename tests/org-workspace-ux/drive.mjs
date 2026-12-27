// 管理员 2026-11-15「提升一下 UI/UX 的体验」(一级栏「组织」截图)。
//
// 渲染态 web export + 页内 Hub fixture(不起 hub、不碰生产)。断言:
//   ① 只有一层标题(没有「组织管理」);左边整条侧栏贴着一级栏、撑满窗口高,标题「组织」和统计在侧栏顶上;
//      「成员与权限」是侧栏里的一项(不再是页签),点它右侧换成成员面板;「已保存到 Hub」是几秒就消失的小条
//   ② 整页不滚,卡片撑到窗口底;Agent 列表自己滚
//   ③ 底部「调整结构」「说明」两块没了;说明收在部门列底部
//   ④ 未归属置顶;有子部门的可折叠,折叠记在本机(刷新后还在)
//   ⑤ 部门行悬停出「⋯」→ 同一份部门菜单;列头「+」→ 新建根部门
//   ⑥ Agent 行悬停出「移动到…」→ 选部门 → PUT 写 Hub,行离开「未归属」
//   ⑦ 点 Agent 行 → 组织页里打开它的节点页,落在「权限」;「← 组织」回来,部门选择还在
//   ⑧ 侧栏「架构图」:概览 + 四个大数字 + 每个根部门一栏
//   ⑩ 部门详情「Agent / 成员」页签:成员页是这个部门的人(负责人 + 直属成员 + 调动),不再有第二棵树;
//      「成员与权限」里也不再嵌部门树
//   ⑨ 下钻:点部门 → 以它为根重画(面包屑可回);叶子部门是 Agent 卡片墙;「在列表中查看」回列表
import { mkdirSync } from 'node:fs';
import { serveExport, initScript, findChromium, openStubWindow } from '../test-layout-sweep/harness.mjs';

const { chromium } = await import(process.env.PLAYWRIGHT_MODULE || 'playwright');
const web = await serveExport(process.env.WEB_DIR);
const OUT = process.env.OUT_DIR || '/tmp/org-workspace-ux';
mkdirSync(OUT, { recursive: true });
const browser = await chromium.launch({ headless: true, executablePath: findChromium(), args: ['--no-sandbox'] });

const fixture = (large = false) => {
  const NET = 'net-org';
  const kids = ['TMWork', 'TM智能体空间', 'TMWork云+TMBot团队', 'TM门户', 'TM知识库', 'TM基建', 'TMAI网关团队', 'OODA', 'TM安全团队'];
  if (large) kids.push('合同管理', '云盘', '数字化', '部署', '知识库团队（样板间）', '制造执行系统与数据平台联合协作团队');
  const departments = [
    { id: 'd_tmai', name: 'TMAI', parent_id: null, sort: 0 },
    ...kids.map((name, i) => ({ id: `d_k${i}`, name, parent_id: 'd_tmai', sort: i })),
    { id: 'd_a', name: 'A 站', parent_id: null, sort: 1 },
    { id: 'd_anet', name: 'ANet', parent_id: null, sort: 2 },
  ];
  const now = new Date().toISOString();
  const names = ['安全扫描-fork-1', '测试员3号', '神明', '神明2号', '神明3号', '实习开源运营牛', '天马设计师', '天启营里欧', '通信欧', '通信客户端欧', '通信飞书欧', '数据分析马', '文档助手', '日志巡检', '发布机器人', '代码审阅员', '值班助理', '翻译官', '知识整理', '客服一号', '客服二号', '运维小助手', '监控哨兵', '需求分析师', '产品经理牛', '前端工程师', '后端工程师', '测试工程师', '运营助手', '市场营销马', '财务助理', '法务助理', '招聘助理', '行政助理'];
  const agent = (n, i, dept) => ({ node_id: `n_${i}`, alias: n, updated_at: now, lifecycle_state: i % 3 === 0 ? 'stopped' : 'active', department_id: dept });
  // 前 12 个留在未归属;后面的轮流分到各部门(架构图要有像样的分布)。
  const spread = ['d_k0', 'd_k0', 'd_k1', 'd_k2', 'd_k4', 'd_k5', 'd_k6', 'd_k8', 'd_anet', 'd_anet', 'd_a'];
  const mine = names.map((n, i) => agent(n, i, i >= 12 ? spread[i % spread.length] : null)).filter((_, i) => i !== 2 && i !== 5);
  const assigned = [agent('基建甲', 100, 'd_k5'), agent('基建乙', 101, 'd_k5'), agent('门户甲', 102, 'd_k3')];
  if (large) {
    assigned.push(agent('回归助手', 111, 'd_tmai'), agent('发布助手', 112, 'd_tmai'), agent('数据分析', 113, 'd_tmai'));
    for (let i = 0; i < 120; i++) assigned.push(agent('协作-' + i, 200 + i, 'd_k' + [0, 5, 1, 4, 3, 0, 13, 5, 11, 0, 8, 14, 6][i % 13]));
  }
  window.__puts = [];
  window.__routeOverride = (u, body, method) => {
    const p = u.pathname;
    if (p === '/api/auth/me') return { ok: true, user: { user_id: 'u_me', username: 'admin', role: 'admin' }, current_network: NET, networks: [{ network_id: NET, network_name: '网络', member_role: 'owner' }] };
    if (p === '/api/dm/threads') return { ok: true, threads: [] };
    if (p === '/api/status') return { ok: true, sessions: [{ alias: '基建甲', status: 'idle', agent: 'claude-code', runtime: 'agent-node', node_id: 'n_100', updated_at: now }] };
    if (p === '/api/nodes') return { ok: true, nodes: [{ node_id: 'n_100', alias: '基建甲', owner_user_id: 'u_me', permission_mode: 'default', department_id: 'd_k5', lifecycle_state: 'active', viewer_can: { permission_mode: true } }] };
    if (p.endsWith('/departments') && window.__noDepts) return { __status: 404 };
    if (p === `/api/networks/${NET}/departments`) return { ok: true, departments: departments.map(d => ({ ...d, leader_user_id: d.id === 'd_k5' ? 'u_li' : null, viewer_can: { manage: true, create_child: true }, member_count: 0 })), members: [{ user_id: 'u_li', department_id: 'd_k5' }, { user_id: 'u_wang', department_id: 'd_k5' }] };
    if (p === `/api/networks/${NET}/members`) return { ok: true, members: [{ user_id: 'u_me', username: 'admin', role: 'owner' }, { user_id: 'u_li', username: 'lisi', display_name: '李四', role: 'member' }, { user_id: 'u_wang', username: 'wangwu', display_name: '王五', role: 'member' }] };
    if (p === `/api/networks/${NET}/humans`) return { ok: true, humans: [{ user_id: 'u_me', username: 'admin' }] };
    if (/\/nodes\/[^/]+\/department$/.test(p) && method === 'PUT') { window.__puts.push({ p, body }); return { ok: true }; }
    if (p === '/api/requirements/people/directory') return { ok: true, people: [{ user_id: 'u_me', username: 'admin', agents: [...mine, ...assigned] }], agents_without_owner: [agent('神明', 2, null), agent('实习开源运营牛', 5, null)], has_more: false, next_offset: null, agent_department_supported: true };
    if (p === '/api/requirements/people') return { ok: true, people: [] };
    if (p === '/api/org/live-flow') {
      return {
        ok: true,
        window_minutes: 15,
        cursor: 'cur_flow_1',
        events: [
          {
            task_id: 't_flow_1',
            from_name: '通信欧',
            from_node_id: 'n_8',
            to_name: '基建甲',
            to_node_id: 'n_100',
            status: 'replied',
            created_at: now,
            completed_at: now,
            message_preview: '请核查集群健康并回报',
            reply_preview: '已完成巡检并提交 PR #1960',
            deliverables: [{ kind: 'pr', label: 'PR #1960' }],
          },
        ],
        edges: [
          {
            from_name: '通信欧',
            to_name: '基建甲',
            count: 3,
            replied_count: 2,
            deliverable_count: 1,
            latest_task_id: 't_flow_1',
            latest_at: now,
            latest_preview: '请核查集群健康并回报',
            latest_status: 'replied',
          },
        ],
      };
    }
    if (p === '/api/tasks' && u.searchParams.get('task_id') === 't_flow_1') {
      return {
        ok: true,
        tasks: [
          {
            task_id: 't_flow_1',
            from_name: '通信欧',
            to_name: '基建甲',
            status: 'replied',
            content: '请核查集群健康并回报完整日志',
            result: '已完成巡检并提交 PR #1960，所有指标绿色',
            meta_json: JSON.stringify({ attachments: [{ name: 'health-report.md' }] }),
            created_at: now,
            completed_at: now,
          },
        ],
      };
    }
    return undefined;
  };
};

const results = [];
const record = (name, ok, detail) => { results.push(ok); console.log(`${ok ? '✓' : '✗'} ${name}${ok ? '' : ' ' + JSON.stringify(detail)}`); };

const open = async (theme, ctx0, large = false) => {
  const ctx = ctx0 ?? await browser.newContext({ locale: 'zh-CN', viewport: { width: 1240, height: 920 }, colorScheme: theme });
  const page = await ctx.newPage();
  page.setDefaultTimeout(15000);
  const errors = [];
  page.on('pageerror', e => errors.push(String(e)));
  await page.addInitScript(initScript, { theme });
  await page.addInitScript(fixture, large);
  await page.goto(`${web.url}?safeAreaSim=0,0,0,0`);
  await page.locator('[data-testid="desktop-rail"]').waitFor({ timeout: 20000 });
  await page.getByRole('tab', { name: '组织', exact: true }).click();
  await page.locator('[data-testid="agent-org-dept-unassigned"]').waitFor();
  await page.waitForTimeout(400);
  return { ctx, page, errors };
};

// #6260: a parent with fifteen teams should still show its own agents above the fold.
for (const theme of ['light', 'dark']) {
  const { page, ctx, errors } = await open(theme, undefined, true);
  const org = suffix => page.getByTestId('agent-org-' + suffix);
  await page.setViewportSize({ width: 1436, height: 880 });
  await org('dept-d_tmai').click();
  const tiles = page.locator('[data-testid^="agent-org-child-d_k"]');
  await org('child-d_k14').waitFor();
  await page.evaluate(() => document.fonts.ready);
  const geometry = () => tiles.evaluateAll(items => {
    const boxes = items.map(el => el.getBoundingClientRect());
    return {
      columns: new Set(boxes.map(b => Math.round(b.left))).size,
      within: boxes.every(b => b.width > 0 && b.height >= 44 && b.right <= innerWidth),
      count: boxes.length,
    };
  });
  const waitForColumns = min => page.waitForFunction(n => {
    const rects = [...document.querySelectorAll('[data-testid^="agent-org-child-d_k"]')].map(el => el.getBoundingClientRect());
    return new Set(rects.map(r => Math.round(r.left))).size === n;
  }, min);
  await waitForColumns(4);
  const wide = await geometry();
  const first = await page.locator('[data-testid="agent-org-member-list"] [data-testid^="agent-org-agent-n_"]').first().boundingBox();
  record(theme + ' ⑫ 15 个子部门分栏，首个直属 Agent 在首屏', wide.columns >= 3 && wide.within && wide.count === 15 && first && first.y + first.height <= 880, { wide, first });
  await page.screenshot({ path: OUT + '/overview-' + theme + '.png' });
  if (theme === 'light') {
    await page.setViewportSize({ width: 974, height: 768 });
    await waitForColumns(2);
    const compact = await geometry();
    record('⑫ 窄桌面 2 列不溢出，空部门仍可点', compact.columns === 2 && compact.within && (await org('child-d_k9').innerText()).includes('0'), compact);
    await org('child-d_k9').click();
    await org('no-agents').waitFor();
    await org('dept-d_tmai').click();
    await org('children-toggle').press('Enter');
    await org('children-grid').waitFor({ state: 'detached' });
    record('⑫ 键盘折叠子部门保留直属成员', await org('agent-n_111').isVisible(), null);
    await org('children-toggle').click();
    await org('member-search').fill('回归助手');
    await org('children-grid').waitFor({ state: 'detached' });
    record('⑫ 搜索直属 Agent 隐藏子部门', await org('agent-n_111').isVisible() && !await org('agent-n_112').count(), null);
    await org('member-search').fill('no-such-agent');
    await org('no-results').waitFor();
    await org('member-search').fill('');
    await org('child-d_k5').click();
    await org('agent-n_100').waitFor();
    record('⑫ 清空搜索可下钻至同一棵树', (await org('dept-d_k5').getAttribute('aria-selected')) === 'true', null);
  }
  record(theme + ' ⑫ 页面无异常', errors.length === 0, errors);
  await ctx.close();
}

{
  const { ctx, page, errors } = await open('light');
  const org = suffix => page.getByTestId('agent-org-' + suffix);
  await page.mouse.move(600, 30);
  await org('search').fill('基建');
  await org('search-agent-n_100').waitFor();
  record('跨部门搜索同时显示部门与 Agent', await org('search-dept-d_k5').isVisible(), null);
  await page.screenshot({ path: OUT + '/directory.png' });
  await org('search-agent-n_100').click();
  await page.getByTestId('org-agent-detail-back').click();
  record('主工作区从节点返回后保留搜索结果', await org('search').inputValue() === '基建' && await org('search-agent-n_100').isVisible(), null);
  await org('search').fill('无此结果');
  await org('search-empty').waitFor();
  await org('search-clear').click();
  await org('search').fill('基建');
  await org('search-dept-d_k5').click();
  await org('agent-n_100').waitFor();
  record('选中部门后恢复部门树', await org('search').inputValue() === '', null);
  await org('dept-unassigned').click();
  await org('agent-n_1').waitFor();
  await page.screenshot({ path: `${OUT}/org-light.png` });
  const body = await page.locator('[data-testid="org-workspace"]').innerText();
  record('① 没有第二层标题「组织管理」', !body.includes('组织管理'), null);
  record('① 统计在部门列头', (await page.locator('[data-testid="agent-org-summary"]').innerText()).includes('个未归属'), null);
  const side = await page.evaluate(() => {
    const nav = document.querySelector('[data-testid="agent-org-navigation"]').getBoundingClientRect();
    const rail = document.querySelector('[data-testid="desktop-rail"]').getBoundingClientRect();
    const title = [...document.querySelectorAll('[data-testid="agent-org-navigation"] [role="heading"]')].map(e => e.textContent);
    return { gap: nav.left - rail.right, top: nav.top, bottom: nav.bottom, vh: innerHeight, title, tabs: !!document.querySelector('[data-testid="org-access-tabs"]') };
  });
  record('① 侧栏贴着一级栏、从顶到底', Math.abs(side.gap) <= 1 && side.top <= 1 && side.bottom >= side.vh - 1, side);
  record('① 标题「组织」在侧栏顶上,没有页签条', side.title.includes('组织') && !side.tabs, side);
  const geo = await page.evaluate(() => {
    const card = document.querySelector('[data-testid="agent-org-tree"]').getBoundingClientRect();
    const list = document.querySelector('[data-testid="agent-org-member-list"]');
    const scrollers = [...document.querySelectorAll('[data-testid="org-workspace"] *')].filter(e => e.scrollHeight > e.clientHeight + 2 && getComputedStyle(e).overflowY !== 'visible' && getComputedStyle(e).overflowY !== 'hidden');
    return { cardBottom: card.bottom, vh: innerHeight, listScrolls: list.scrollHeight > list.clientHeight, scrollers: scrollers.map(e => e.getAttribute('data-testid') || e.tagName) };
  });
  record('② 内容撑到窗口底', geo.cardBottom >= geo.vh - 1 && geo.cardBottom <= geo.vh, geo);
  record('② 没有整页滚动(能滚的只有 Agent 列表 / 部门树)', geo.scrollers.every(s => s === 'agent-org-member-list' || s === 'DIV'), geo);
  record('③ 底部「调整结构」没了', await page.locator('[data-testid="agent-org-demo"]').count() === 0, null);
  record('③ 说明收在部门列底部', await page.locator('[data-testid="agent-org-navigation"] [data-testid="agent-org-info-toggle"]').count() === 1, null);
  const order = await page.$$eval('[data-testid="agent-org-departments"] [role="button"][aria-selected]', els => els.map(e => e.getAttribute('data-testid')));
  record('④ 部门里未归属在第一行(上面只有「架构图」「成员与权限」)', order.filter(x => !x.startsWith('agent-org-nav-'))[0] === 'agent-org-dept-unassigned', order.slice(0, 3));

  await page.locator('[data-testid="agent-org-dept-d_tmai-toggle"]').click();
  await page.waitForTimeout(200);
  record('④ 折叠 TMAI 后子部门不显示', await page.locator('[data-testid="agent-org-dept-d_k0"]').count() === 0, null);
  await page.reload();
  await page.locator('[data-testid="desktop-rail"]').waitFor({ timeout: 20000 });
  await page.getByRole('tab', { name: '组织', exact: true }).click();
  await page.locator('[data-testid="agent-org-dept-unassigned"]').waitFor();
  await page.waitForTimeout(300);
  record('④ 折叠刷新后还在', await page.locator('[data-testid="agent-org-dept-d_k0"]').count() === 0 && await page.locator('[data-testid="agent-org-dept-d_tmai"]').count() === 1, null);
  await page.locator('[data-testid="agent-org-dept-d_tmai-toggle"]').click();
  await page.waitForTimeout(200);
  record('④ 再点展开', await page.locator('[data-testid="agent-org-dept-d_k0"]').count() === 1, null);

  await page.locator('[data-testid="agent-org-dept-d_anet"]').hover();
  await page.locator('[data-testid="agent-org-dept-d_anet-more"]').click();
  await page.locator('[data-testid="agent-org-dept-menu"]').waitFor();
  record('⑤ 悬停「⋯」打开部门菜单', await page.locator('[data-testid="agent-org-dept-menu-rename"]').count() === 1, null);
  await page.keyboard.press('Escape');
  await page.waitForTimeout(200);
  await page.locator('[data-testid="agent-org-create-root"]').click();
  await page.locator('[data-testid="agent-org-department-editor"]').waitFor();
  record('⑤ 列头「+」打开新建根部门', (await page.locator('[data-testid="agent-org-department-editor"]').innerText()).includes('新建根部门'), null);
  await page.keyboard.press('Escape');
  await page.waitForTimeout(200);

  const row = page.locator('[data-testid="agent-org-agent-n_1"]');
  const move = page.getByTestId('agent-org-agent-n_1-move');
  await page.mouse.move(1, 1);
  await page.getByTestId('agent-org-avatar-n_1').focus();
  await page.keyboard.press('Tab');
  await page.waitForFunction(el => document.activeElement === el && getComputedStyle(el).opacity === '1', await move.elementHandle());
  record('⑥ 键盘从头像 Tab 到「移动到…」时操作可见', await move.evaluate(el => !el.matches(':hover') && el.matches(':focus')), null);
  await page.keyboard.press('Shift+Tab');
  await row.hover();
  await page.waitForTimeout(150);
  await page.screenshot({ path: `${OUT}/org-hover.png` });
  const op = await move.evaluate(e => getComputedStyle(e).opacity);
  record('⑥ 悬停出「移动到…」', op === '1', op);
  await move.click();
  await page.locator('[data-testid="agent-org-selector"]').waitFor();
  await page.waitForTimeout(500);
  await page.screenshot({ path: `${OUT}/org-move.png` });
  await page.locator('[data-testid="agent-org-move-dept-d_k5"]').click();
  await page.waitForTimeout(500);
  const puts = await page.evaluate(() => window.__puts);
  record('⑥ 移动写 Hub(PUT …/nodes/n_1/department)', puts.length === 1 && puts[0].p.endsWith('/nodes/n_1/department') && puts[0].body.includes('d_k5'), puts);
  record('⑥ 行离开「未归属」', await page.locator('[data-testid="agent-org-agent-n_1"]').count() === 0, null);
  record('⑥ 保存结果是小条提示(不是常驻文字)', (await page.locator('[data-testid="agent-org-toast"]').innerText()).includes('已保存') && await page.locator('[data-testid="agent-org-department-result"]').count() === 0, null);
  await page.waitForTimeout(3000);
  record('⑥ 小条几秒后消失', await page.locator('[data-testid="agent-org-toast"]').count() === 0, null);
  await page.locator('[data-testid="agent-org-nav-members"]').click();
  await page.waitForTimeout(400);
  record('① 侧栏「成员与权限」→ 右侧成员面板', await page.locator('[data-testid="agent-org-members"]').isVisible() && await page.locator('[data-testid="agent-org-nav-members"]').getAttribute('aria-selected') === 'true', null);
  await page.screenshot({ path: `${OUT}/org-members.png` });
  await page.locator('[data-testid="agent-org-dept-d_k5"]').click();
  await page.waitForTimeout(200);
  await page.locator('[data-testid="agent-org-agent-n_100"]').click();
  await page.locator('[data-testid="org-agent-detail"]').waitFor();
  await page.waitForTimeout(600);
  await page.screenshot({ path: `${OUT}/org-agent-detail.png` });
  const crumb = await page.locator('[data-testid="org-agent-detail"]').innerText();
  record('⑦ 点 Agent 行打开节点页(面包屑「组织 / 基建甲」)', crumb.includes('组织') && crumb.includes('基建甲'), crumb.slice(0, 80));
  const content = await page.locator('[data-testid="node-page-content"]').innerText();
  record('⑦ 落在「权限」(权限模式可改)', content.includes('权限模式') && content.includes('只读'), content.slice(0, 60));
  record('⑦ 组织页藏起来了', !(await page.locator('[data-testid="agent-org-tree"]').isVisible()), null);
  await page.locator('[data-testid="org-agent-detail-back"]').click();
  await page.waitForTimeout(300);
  record('⑦「← 组织」回来,还停在 TM基建', await page.locator('[data-testid="agent-org-dept-d_k5"]').getAttribute('aria-selected') === 'true' && await page.locator('[data-testid="org-agent-detail"]').count() === 0, null);
  await page.locator('[data-testid="agent-org-nav-chart"]').click();
  // #6120 桌面架构图默认先呈现「产品线×职能矩阵」（零额外网络请求首帧秒开），可一键切回「星图」(LiveOrgMap)。
  await page.locator('[data-testid="org-matrix-view"]').waitFor();
  await page.locator('[data-testid="org-matrix-grid"]').waitFor();
  // The modern live flow has messages only. The idle fixture account is online.
  const matrixSummary = page.getByTestId('org-matrix-summary');
  await matrixSummary.filter({ hasText: /^1 人在线/ }).waitFor({ timeout: 5000 });
  record('矩阵首次打开读取当前网络在线人数', (await matrixSummary.innerText()).startsWith('1 人在线'));
  const hasMatrixLines = (await page.locator('[data-testid="org-matrix-row-d_tmai"]').isVisible())
    && (await page.locator('[data-testid="org-matrix-row-d_k0"]').isVisible())
    && (await page.locator('[data-testid="org-matrix-row-d_k7"]').isVisible())
    && (await page.locator('[data-testid="org-matrix-row-__unassigned__"]').isVisible());
  // #6129 折叠/展开 TMAI 直接子团队行
  await page.locator('[data-testid="org-matrix-toggle-d_tmai"]').click();
  const collapsedChildGone = (await page.locator('[data-testid="org-matrix-row-d_k0"]').count()) === 0;
  await page.locator('[data-testid="org-matrix-toggle-d_tmai"]').click();
  const expandedChildBack = await page.locator('[data-testid="org-matrix-row-d_k0"]').isVisible();
  // #6129 下钻到 TMAI 子团队矩阵 → 叶子团队 TMWork → 面包屑回退 TMAI → 返回全局大图
  await page.locator('[data-testid="org-matrix-filter-d_tmai"]').click();
  await page.locator('[data-testid="org-matrix-focus"]').waitFor();
  await page.locator('[data-testid="org-matrix-drill-grid"]').waitFor();
  const drillHasSubteams = (await page.locator('[data-testid="org-matrix-row-d_k0"]').isVisible())
    && (await page.locator('[data-testid="org-matrix-row-d_k7"]').isVisible())
    && (await page.locator('[data-testid="org-matrix-breadcrumbs"]').innerText()).includes('TMAI');
  await page.locator('[data-testid="org-matrix-row-open-d_k0"]').click();
  const leafBreadcrumb = await page.locator('[data-testid="org-matrix-breadcrumbs"]').innerText();
  await page.locator('[data-testid="org-matrix-crumb-d_tmai"]').click();
  await page.locator('[data-testid="org-matrix-drill-grid"]').waitFor();
  await page.locator('[data-testid="org-matrix-focus-back"]').click();
  await page.locator('[data-testid="org-matrix-grid"]').waitFor();
  record('⑧a 架构图默认矩阵视图:默认展开子团队(含 0 人空团队)、支持折叠/展开与多级下钻面包屑',
    hasMatrixLines && collapsedChildGone && expandedChildBack && drillHasSubteams && leafBreadcrumb.includes('TMWork'),
    { hasMatrixLines, collapsedChildGone, expandedChildBack, drillHasSubteams, leafBreadcrumb });
  // #6121 真实消息泡泡、交付物飘动、暂停动效开关与按需详情抽屉
  await page.locator('[data-testid="org-matrix-live-flow"]').waitFor({ timeout: 5000 });
  const hasFlowBubble = await page.locator('[data-testid="org-matrix-bubble-t_flow_1"]').isVisible();
  const hasDeliverable = await page.locator('[data-testid="org-matrix-deliverable-t_flow_1"]').isVisible();
  await page.locator('[data-testid="org-matrix-bubble-t_flow_1"]').click();
  await page.locator('[data-testid="org-matrix-detail-drawer"]').waitFor({ timeout: 5000 });
  await page.waitForTimeout(200);
  const drawerText = await page.locator('[data-testid="org-matrix-detail-drawer"]').innerText();
  await page.locator('[data-testid="org-matrix-detail-close"]').click();
  await page.locator('[data-testid="org-matrix-deliverable-t_flow_1"]').click();
  await page.locator('[data-testid="org-matrix-detail-drawer"]').waitFor({ timeout: 5000 });
  await page.locator('[data-testid="org-matrix-detail-close"]').click();
  await page.locator('[data-testid="org-matrix-motion-toggle"]').click();
  record('⑧b 实时协作流:渲染真实消息泡泡/交付物胶囊，点击按需拉取单条详情与附件并支持暂停动效',
    hasFlowBubble && hasDeliverable && drawerText.includes('请核查集群健康并回报完整日志') && drawerText.includes('health-report.md'),
    drawerText.slice(0, 100));
  await page.locator('[data-testid="org-chart-mode-star"]').click();
  // 2026-11-19 桌面架构图「活的组织图」(LiveOrgMap,#1563):部门是簇、agent 是点、近 10 分钟派活是线。
  await page.locator('[data-testid="live-org-map"]').waitFor();
  await page.locator('[data-cluster]').first().waitFor({ timeout: 10000 });
  await page.waitForTimeout(500);
  await page.screenshot({ path: `${OUT}/org-chart-light.png` });
  const summary = await page.locator('[data-testid="live-org-summary"]').innerText();
  const clusters = await page.locator('[data-cluster]').evaluateAll(els => els.map(e => e.getAttribute('data-cluster')));
  record('⑧ 架构图:一行总结(在跑 / Agent / 派活)', /\d+ 在跑/.test(summary) && summary.includes('个 Agent') && summary.includes('派活'), summary);
  record('⑧ 架构图:每个根部门一团簇(TMAI / A 站 / ANet)', ['d_tmai', 'd_a', 'd_anet'].filter(id => clusters.includes(id)).length >= 2 && clusters.length >= 3, clusters);
  record('⑧ 架构图:未归属单独一团', clusters.includes('__unassigned__'), clusters);
  await page.locator('[data-cluster="d_tmai"]').click();
  await page.locator('[data-testid="live-org-trail"]').waitFor({ timeout: 5000 });
  const drilled = await page.locator('[data-cluster]').evaluateAll(els => els.map(e => e.getAttribute('data-cluster')));
  record('⑧ 架构图:点 TMAI 往里看,子部门成簇', drilled.includes('d_k5'), drilled);
  // ⑩ 部门详情的「成员」页签
  await page.locator('[data-testid="agent-org-dept-d_k5"]').click();
  await page.waitForTimeout(300);
  await page.locator('[data-testid="agent-org-dept-tab-people"]').click();
  await page.locator('[data-testid="org-detail-members"]').waitFor();
  await page.waitForTimeout(300);
  await page.screenshot({ path: `${OUT}/org-dept-people.png` });
  const people = await page.locator('[data-testid="agent-org-dept-people"]').innerText();
  record('⑩「成员」页签:这个部门的人 + 负责人', people.includes('李四') && people.includes('王五') && people.includes('负责人'), people.slice(0, 120));
  record('⑩ 成员页里没有第二棵部门树', await page.locator('[data-testid="org-tree"]').count() === 0 && await page.locator('[data-testid="org-desk-move-wangwu"]').count() === 1, null);
  await page.locator('[data-testid="agent-org-dept-d_k4"]').click();
  await page.waitForTimeout(300);
  record('⑩ 换部门仍停在「成员」页签', await page.locator('[data-testid="agent-org-dept-tab-people"]').getAttribute('aria-selected') === 'true', null);
  await page.locator('[data-testid="agent-org-dept-tab-agents"]').click();
  await page.waitForTimeout(200);
  await page.locator('[data-testid="agent-org-nav-members"]').click();
  await page.waitForTimeout(500);
  record('⑩「成员与权限」里不再嵌部门树', await page.locator('[data-testid="org-group"]').count() === 0 && await page.locator('[data-testid="user-management"]').count() === 1, null);
  await page.locator('[data-testid="agent-org-nav-chart"]').click();
  await page.waitForTimeout(300);
  // ⑨ 下钻(管理员「点击这里能下钻吗」):活的组织图里点有下级的部门簇往里看,面包屑回到整个组织。
  await page.locator('[data-cluster="d_tmai"]').click();
  await page.locator('[data-testid="live-org-trail"]').waitFor({ timeout: 5000 });
  await page.waitForTimeout(300);
  await page.screenshot({ path: `${OUT}/org-chart-drill.png` });
  const inTmai = await page.locator('[data-cluster]').evaluateAll(els => els.map(e => e.getAttribute('data-cluster')));
  record('⑨ 点 TMAI → 面包屑「整个组织 / TMAI」,下级部门各成一簇', (await page.locator('[data-testid="live-org-trail"]').innerText()).includes('TMAI') && inTmai.includes('d_k5') && !inTmai.includes('d_tmai'), inTmai);
  const fit = await page.evaluate(() => {
    const canvas = document.querySelector('[data-testid="live-org-canvas"]').getBoundingClientRect();
    const boxes = [...document.querySelectorAll('[data-cluster] > circle:first-child')].map(e => e.getBoundingClientRect());
    return boxes.length > 0 && boxes.every(b => b.left >= canvas.left - 1 && b.right <= canvas.right + 1 && b.top >= canvas.top - 1 && b.bottom <= canvas.bottom + 1);
  });
  record('⑨ 9 个下级部门的簇都在画布里', fit, null);
  await page.locator('[data-testid="live-org-trail"]').getByText('整个组织').click();
  await page.waitForTimeout(300);
  const top = await page.locator('[data-cluster]').evaluateAll(els => els.map(e => e.getAttribute('data-cluster')));
  record('⑨「整个组织」回到最上层', top.includes('d_tmai'), top);
  record('无页面报错', errors.length === 0, errors);
  await ctx.close();
}
{
  const { ctx, page, errors } = await open('dark');
  await page.locator('[data-testid="agent-org-dept-d_k5"]').click();
  await page.waitForTimeout(300);
  await page.screenshot({ path: `${OUT}/org-dark.png` });
  await page.locator('[data-testid="agent-org-nav-chart"]').click();
  await page.locator('[data-testid="org-matrix-view"]').waitFor();
  await page.locator('[data-testid="org-chart-mode-star"]').click();
  await page.locator('[data-testid="live-org-map"]').waitFor();
  await page.waitForTimeout(500);
  await page.screenshot({ path: `${OUT}/org-chart-dark.png` });
  record('暗色无页面报错', errors.length === 0, errors);
  await ctx.close();
}
{
  // Settings has no node route. A global hit should replace the local filter even in the same department.
  const { ctx, page } = await open('light');
  await page.getByRole('tab', { name: '设置', exact: true }).click();
  const settings = await openStubWindow(page, 'settings', [[initScript, { theme: 'light' }], [fixture, false]]);
  await settings.getByRole('button', { name: '设置分类 组织与权限' }).click();
  await settings.getByTestId('org-access-tab-org').click();
  const org = suffix => settings.getByTestId('agent-org-' + suffix);
  await org('search').fill('基建甲');
  await org('search-agent-n_100').click();
  await org('agent-n_100').waitFor();
  record('设置中选中 Agent 后恢复部门树并定位目标', await org('search').inputValue() === ''
    && await org('dept-d_k5').getAttribute('aria-selected') === 'true', null);
  await org('member-search').fill('无此结果');
  await org('search').fill('基建乙');
  await org('search-agent-n_101').click();
  await org('agent-n_101').waitFor();
  record('同部门点击第二个搜索结果替换旧筛选，无写入', await org('member-search').inputValue() === '基建乙'
    && await settings.evaluate(() => window.__puts.length === 0), null);
  await ctx.close();
}
{
  // #6873: 卡住通讯录响应，部门先可操作；不能把未知人数说成 0 或展示编辑入口。
  const ctx = await browser.newContext({ locale: 'zh-CN', viewport: { width: 980, height: 693 }, hasTouch: true });
  const page = await ctx.newPage();
  page.setDefaultTimeout(8000);
  await page.addInitScript(initScript, { theme: 'light' });
  await page.addInitScript(fixture);
  await page.addInitScript(() => {
    const gate = new Promise(resolve => { window.releaseDirectory = resolve; });
    window.directoryReads = 0;
    window.__tasksFixture = { beforeReply: url => {
      if (url.pathname === '/api/requirements/people/directory') {
        window.directoryReads++;
        return gate;
      }
    } };
  });
  await page.goto(web.url);
  const tab = page.getByRole('tab', { name: '组织', exact: true });
  const org = id => page.getByTestId('agent-org-' + id);
  await tab.click();
  await org('preview').waitFor();
  await page.waitForFunction(() => window.directoryReads > 0);
  await page.getByRole('tab', { name: 'Agent', exact: true }).click();
  await tab.click();
  await org('dept-d_k5').click();
  record('通讯录返回前可选部门，不显示虚假人数或编辑入口',
    await org('dept-d_k5').getAttribute('aria-selected') === 'true'
      && !await org('dept-d_k5-value').textContent() && !await org('create-root').count()
      && !await org('loading').count() && !await org('dept-unassigned').count(), null);
  await page.evaluate(() => window.releaseDirectory());
  await org('agent-n_100').waitFor();
  record('切回复用同一份通讯录，回包后保持预选部门并补齐名单',
    await page.evaluate(() => window.directoryReads === 1)
      && await org('dept-d_k5').getAttribute('aria-selected') === 'true'
      && Number(await org('dept-d_k5-value').textContent()) > 0 && !await org('preview').count(), null);
  await ctx.close();
}
{
  // ⑪ 无任何树和快照时整页居中转圈
  const ctx = await browser.newContext({ locale: 'zh-CN', viewport: { width: 1240, height: 920 } });
  const page = await ctx.newPage();
  await page.addInitScript(initScript, { theme: 'light' });
  await page.addInitScript(fixture);
  // 仅在 Agent 页未拿到树的冷启动场景下，才应该看到整页加载动画。
  await page.addInitScript(() => { window.__noDepts = true; });
  await page.goto(`${web.url}?safeAreaSim=0,0,0,0`);
  await page.locator('[data-testid="desktop-rail"]').waitFor({ timeout: 20000 });
  await page.evaluate(() => { window.__noDepts = false; window.__stubDelayMs = 2500; });
  await page.getByRole('tab', { name: '组织', exact: true }).click();
  await page.locator('[data-testid="agent-org-loading"]').waitFor({ timeout: 5000 });
  await page.screenshot({ path: `${OUT}/org-loading.png` });
  const spin = await page.evaluate(() => {
    const box = document.querySelector('[data-testid="agent-org-loading"]').getBoundingClientRect();
    const spinner = document.querySelector('[data-testid="agent-org-loading"] [role="progressbar"]');
    return { spinner: !!spinner, centred: Math.abs((box.top + box.bottom) / 2 - innerHeight / 2) < 80 };
  });
  record('⑪ 读取中是居中转圈,不是一行字', spin.spinner && spin.centred, spin);
  await ctx.close();
}
await browser.close();
web.close?.();
const p = results.filter(Boolean).length, t = results.length;
console.log(`${p}/${t} passed`);
process.exit(p === t ? 0 : 1);
