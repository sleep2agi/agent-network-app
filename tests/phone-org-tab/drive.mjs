// admin 2026-11-16「手机上没有组织架构啊」「手机上的体验提升一下吧」:手机底栏「组织」。
//
// 渲染态 web export(390×844 手机)+ 页内 Hub fixture。断言:
//   ① 底栏五项 Agent / 任务 / 组织 / 定时任务 / 设置,点「组织」进组织页
//   ② 组织页:顶上一行「架构图」,下面部门树;点部门进部门页
//   ③ 部门页:左上小链接「全部部门」(不是整行),下级部门是文件夹行,Agent 行可点;不显示「长按部门…」说明
//   ④ 点 Agent → 节点页;返回回到部门页
//   ⑤ 「架构图」→ 架构图页,有返回;页面不横向溢出
//   ⑥ 登录档案缺 networkId 时,Agent 列表「分组 · 部门」仍按部门分
//   ⑦ 部门读不到时,分组标签如实写「名称前缀」
//   ⑧ 读取中是居中的转圈,不是设置风格的卡片
//   ⑨ 第二次进入「组织」先画缓存,瞬开
//   ⑩ 读不到时居中说明 + 原因 + 重试按钮
import { mkdirSync } from 'node:fs';
import { serveExport, initScript, findChromium } from '../test-layout-sweep/harness.mjs';

const { chromium } = await import(process.env.PLAYWRIGHT_MODULE || 'playwright');
const web = await serveExport(process.env.WEB_DIR);
const OUT = process.env.OUT_DIR || '/tmp/phone-org-tab';
mkdirSync(OUT, { recursive: true });
const browser = await chromium.launch({ headless: true, executablePath: findChromium(), args: ['--no-sandbox'] });

const fixture = () => {
  const NET = 'net-org';
  const now = new Date().toISOString();
  const nodes = [
    { node_id: 'n_100', alias: '通信欧', owner_user_id: 'u_me', department_id: 'd_a', lifecycle_state: 'active', viewer_can: { permission_mode: true }, attrs_revision: 1, description: '负责 App 发版。' },
    { node_id: 'n_101', alias: 'Mac打包牛', owner_user_id: 'u_me', department_id: 'd_a', lifecycle_state: 'active', attrs_revision: 0 },
    { node_id: 'n_102', alias: '插件研发', owner_user_id: 'u_me', department_id: 'd_b', lifecycle_state: 'idle', attrs_revision: 0 },
  ];
  window.__routeOverride = (u) => {
    const p = u.pathname;
    if (p === '/api/auth/me') return { ok: true, user: { user_id: 'u_me', username: 'admin', role: 'admin' }, current_network: NET, networks: [{ network_id: NET, network_name: '网络', member_role: 'owner' }] };
    if (p === '/api/dm/threads') return { ok: true, threads: [] };
    if (p === '/api/status') return { ok: true, sessions: nodes.map(n => ({ alias: n.alias, status: n.alias === 'Mac打包牛' ? 'blocked' : 'idle', agent: 'claude-code', runtime: 'agent-node', node_id: n.node_id, updated_at: now })) };
    if (p === '/api/nodes') return { ok: true, nodes };
    if (p === `/api/networks/${NET}/departments` && window.__noDepts) return { __status: 500, ok: false, error: 'boom' };
    if (p === `/api/networks/${NET}/departments`) return { ok: true, departments: [
      { id: 'd_a', name: 'TMWork', parent_id: null, leader_user_id: null, sort: 0, viewer_can: { manage: true, create_child: true }, member_count: 0 },
      { id: 'd_b', name: 'VSCODE插件', parent_id: 'd_a', leader_user_id: null, sort: 0, viewer_can: { manage: true, create_child: true }, member_count: 0 },
    ], members: [] };
    if (p === `/api/networks/${NET}/humans`) return { ok: true, humans: [{ user_id: 'u_me', username: 'admin' }] };
    if (p === '/api/requirements/people/directory') return { ok: true, people: [{ user_id: 'u_me', username: 'admin', agents: nodes.map(n => ({ node_id: n.node_id, alias: n.alias, updated_at: now, lifecycle_state: n.lifecycle_state, department_id: n.department_id })) }], agents_without_owner: [], has_more: false, next_offset: null, agent_department_supported: true };
    if (p === '/api/requirements/people') return { ok: true, people: [] };
    if (p === '/api/nodes/n_100/profile-card') return {
      ok: true,
      node_id: 'n_100',
      alias: '通信欧',
      status: 'idle',
      avatar_url: null,
      department_id: 'd_a',
      department_path: 'TMWork',
      has_managed_profile: true,
      profile_source: 'snapshot',
      governance: {
        rev: '1',
        employee_id: 'DE-TM-0001',
        standard_name: '客户端发版负责人',
        category: 'DE',
        category_label: '数字员工',
        grade: 'D3',
        grade_line: 'D3 组负责人',
        asset_id: null,
        human_sponsor: 'admin',
        supervisor_emp_id: null,
        supervisor_alias: null,
        supervisor_node_id: null,
        mission: '保障 App 端稳定发版与体验闭环',
        dos: ['双端验收'],
        donts: ['不越权合并'],
        contract: '测试全绿再交付',
        redline: '严禁泄漏凭据',
        okrs: [{ id: 'O1', text: '全端名片零漏口' }],
      },
      performance: null,
      raw_rules_available: false,
    };
    return undefined;
  };
};

const results = [];
const record = (name, ok, detail) => { results.push(ok); console.log(`${ok ? '✓' : '✗'} ${name}${ok ? '' : ' ' + JSON.stringify(detail)}`); };
const noOverflow = page => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1);

for (const theme of ['light', 'dark']) {
  const ctx = await browser.newContext({ locale: 'zh-CN', viewport: { width: 390, height: 844 }, userAgent: 'Mozilla/5.0 (Linux; Android 14) AppleWebKit/537.36 Chrome/121 Mobile Safari/537.36', colorScheme: theme, isMobile: true, hasTouch: true });
  const page = await ctx.newPage();
  page.setDefaultTimeout(15000);
  const errors = [];
  page.on('pageerror', e => errors.push(String(e)));
  await page.addInitScript(initScript, { theme });
  await page.addInitScript(fixture);
  await page.goto(`${web.url}?safeAreaSim=0,0,0,0`);
  await page.locator('[data-testid="mobile-tab-bar"]').waitFor();
  const tabs = await page.locator('[data-testid^="mobile-tab-"]:not([data-testid="mobile-tab-bar"]):not([data-testid^="mobile-tab-badge"])').evaluateAll(els => els.map(e => e.getAttribute('data-testid')));
  record(`${theme} ① 底栏 Agent / 任务 / 组织 / 定时任务 / 设置`, JSON.stringify(tabs) === JSON.stringify(['mobile-tab-agents', 'mobile-tab-tasks', 'mobile-tab-org', 'mobile-tab-scheduled', 'mobile-tab-settings']), tabs);
  await page.locator('[data-testid="mobile-tab-org"]').click();
  await page.locator('[data-testid="org-workspace-phone"]').waitFor();
  await page.locator('[data-testid="agent-org-chart-open"]').waitFor();
  await page.waitForTimeout(400);
  await page.screenshot({ path: `${OUT}/${theme}-1-tree.png` });
  record(`${theme} ② 组织页:「架构图」入口 + 部门树`, await page.locator('[data-testid="agent-org-chart-open"]').isVisible() && await page.getByText('TMWork', { exact: true }).first().isVisible(), null);
  record(`${theme} ② 不横向溢出(树)`, await noOverflow(page), null);
  record(`${theme} ② 左上大标题「组织」,卡片里不再重复「组织管理」`, (await page.locator('[data-testid="org-workspace-phone-title"]').innerText()) === '组织' && !(await page.getByText('组织管理', { exact: true }).isVisible().catch(() => false)), null);
  // admin 2026-11-17「你来做吧」（调研方案第一步）：首屏只列一级部门；顶部搜索；「需要关注」列出阻塞 / 出错的 Agent。
  record(`${theme} ②b 首屏只列一级部门(子部门 VSCODE插件 不在首屏)`, !(await page.locator('[data-testid="agent-org-dept-d_b"]').isVisible().catch(() => false)) && await page.locator('[data-testid="agent-org-dept-d_a-value"]').innerText().then(t => t.includes('1 个子部门')), null);
  await page.locator('[data-testid="agent-org-attention"]').waitFor();
  record(`${theme} ②c 需要关注:1 个 Agent 阻塞或出错`, (await page.locator('[data-testid="agent-org-attention-count"]').innerText()).includes('1 个 Agent'), null);
  await page.locator('[data-testid="agent-org-attention"]').click();
  record(`${theme} ②c 展开后列出阻塞的那个 Agent`, await page.locator('[data-testid="agent-org-attention-agent-n_101"]').isVisible(), null);
  await page.screenshot({ path: `${OUT}/${theme}-1b-attention.png` });
  await page.locator('[data-testid="agent-org-search"]').fill('插件');
  await page.locator('[data-testid="agent-org-search-results"]').waitFor();
  record(`${theme} ②d 搜索「插件」:找到部门 VSCODE插件 + Agent 插件研发`, await page.locator('[data-testid="agent-org-search-dept-d_b"]').isVisible() && await page.locator('[data-testid="agent-org-search-agent-n_102"]').isVisible(), null);
  await page.screenshot({ path: `${OUT}/${theme}-1c-search.png` });
  await page.locator('[data-testid="agent-org-search-clear"]').click();
  record(`${theme} ②d 清除搜索回到部门列表`, await page.locator('[data-testid="agent-org-dept-d_a"]').isVisible(), null);
  await page.getByText('TMWork', { exact: true }).first().click();
  await page.locator('[data-testid="agent-org-detail-card"]').waitFor();
  await page.waitForTimeout(300);
  await page.screenshot({ path: `${OUT}/${theme}-2-dept.png` });
  const back = page.locator('[data-testid="agent-org-back"]');
  const backBox = await back.boundingBox();
  record(`${theme} ③ 返回是左上小链接(不是整行)`, !!backBox && backBox.width < 200 && backBox.height < 50, backBox);
  record(`${theme} ③ 下级部门行 + Agent 行可点`, await page.locator('[data-testid="agent-org-child-d_b"]').isVisible() && (await page.locator('[data-testid="agent-org-agent-n_101"]').getAttribute('role')) === 'button', null);
  record(`${theme} ③ 部门页不显示「长按部门…」说明`, !(await page.locator('[data-testid="agent-org-departments-edit-hint"]').isVisible().catch(() => false)), null);
  record(`${theme} ③ 不横向溢出(部门)`, await noOverflow(page), null);
  // #6140: < 860px 窄屏部门钻取详情 AgentRow 头像（size=36, !fill）点击弹名片且拦截冒泡（不误跳节点页/聊天）。
  const avatarBtn = page.locator('[data-testid="agent-org-avatar-n_100"]');
  await avatarBtn.waitFor({ state: 'visible', timeout: 5000 });
  const avatarBox = await avatarBtn.boundingBox();
  record(`${theme} ③b 部门详情 AgentRow 头像为可点按钮且热区 ≥ 44×44`,
    (await avatarBtn.getAttribute('role')) === 'button' && !!avatarBox && avatarBox.width >= 43.5 && avatarBox.height >= 43.5, avatarBox);
  await avatarBtn.click();
  const preview = page.locator('[data-testid="profile-card-preview"]');
  await preview.waitFor();
  record(`${theme} ③b 首层名片只展示摘要`, !(await page.getByText('DE-TM-0001', { exact: true }).isVisible()), null);
  await page.locator('[data-testid="profile-preview-details"]').click();
  await page.getByText('DE-TM-0001', { exact: true }).waitFor({ state: 'visible', timeout: 5000 });
  await page.waitForTimeout(320);
  await page.screenshot({ path: `${OUT}/${theme}-2b-profile-card.png` });
  record(`${theme} ③c 点部门详情头像弹出个人名片且不触发行跳转`,
    (await page.getByText('DE-TM-0001', { exact: true }).isVisible())
    && !(await page.locator('[data-testid="org-agent-detail"]').isVisible().catch(() => false)), null);
  await page.keyboard.press('Escape');
  await page.waitForFunction(() => !document.querySelector('[aria-label="关闭"]'), null, { timeout: 5000 });
  record(`${theme} ③d Esc 关闭名片后仍停留在部门详情页`,
    await page.locator('[data-testid="agent-org-detail-card"]').isVisible()
    && !(await page.locator('[data-testid="org-agent-detail"]').isVisible().catch(() => false)), null);
  await page.locator('[data-testid="agent-org-agent-n_100"]').click();
  await page.locator('[data-testid="org-agent-detail"]').waitFor();
  await page.waitForTimeout(500);
  await page.screenshot({ path: `${OUT}/${theme}-3-node.png` });
  record(`${theme} ④ 点 Agent → 节点页`, await page.locator('[data-testid="org-agent-detail"]').getByText('通信欧', { exact: true }).first().isVisible(), null);
  await page.locator('[data-testid="org-agent-detail"]').getByRole('button').first().click();
  await page.locator('[data-testid="agent-org-detail-card"]').waitFor();
  record(`${theme} ④ 返回回到部门页`, await page.locator('[data-testid="agent-org-child-d_b"]').isVisible(), null);
  await back.click();
  await page.locator('[data-testid="agent-org-chart-open"]').click();
  await page.locator('[data-testid="agent-org-chart"]').waitFor();
  await page.waitForTimeout(500);
  await page.screenshot({ path: `${OUT}/${theme}-4-chart.png` });
  const chartBack = await page.locator('[data-testid="agent-org-chart-back"]').boundingBox();
  record(`${theme} ⑤ 架构图页 + 左上小返回链接`, !!chartBack && chartBack.width < 200 && chartBack.height < 50, chartBack);
  record(`${theme} ⑤ 架构图页不显示编辑说明`, !(await page.locator('[data-testid="agent-org-departments-edit-hint"]').isVisible().catch(() => false)), null);
  record(`${theme} ⑤ 不横向溢出(架构图)`, await noOverflow(page), null);
  // admin 2026-11-16「手机客户端看组织架构图的效果不好」:概览不能占满一屏,架构树要在首屏露头。
  const hero = await page.locator('[data-testid="org-showcase-hero"]').boundingBox();
  const chartCard = await page.locator('[data-testid="org-showcase-chart"]').boundingBox();
  const vh = page.viewportSize()?.height ?? 844;
  record(`${theme} ⑥ 手机概览紧凑(高 ≤ 300)`, !!hero && hero.height <= 300, hero);
  record(`${theme} ⑥ 架构树在首屏露头`, !!chartCard && chartCard.y < vh - 120, { y: chartCard?.y, vh });
  record(`${theme} ⑥ 不再套「N 个部门 · N 个未归属」工具条`, !(await page.locator('[data-testid="agent-org-department-actions"]').isVisible().catch(() => false)), null);
  const statsY = await Promise.all(['agents', 'departments', 'running', 'owners'].map(k => page.locator(`[data-testid="org-showcase-stat-${k}"]`).boundingBox()));
  record(`${theme} ⑥ 四个数字一行`, statsY.every(b => b && Math.abs(b.y - statsY[0].y) < 2), statsY.map(b => b && Math.round(b.y)));
  await page.locator('[data-testid="agent-org-chart-back"]').click();
  record(`${theme} ⑤ 返回回到树`, await page.locator('[data-testid="agent-org-chart-open"]').isVisible(), null);
  record(`${theme} 无页面错误`, errors.length === 0, errors);
  await ctx.close();
}
// ⑥ 登录档案里没有 networkId(手机旧登录):Agent 列表「分组 · 部门」仍按部门分,不退回前缀(admin 2026-11-16)。
{
  const ctx = await browser.newContext({ locale: 'zh-CN', viewport: { width: 390, height: 844 }, userAgent: 'Mozilla/5.0 (Linux; Android 14) AppleWebKit/537.36 Chrome/121 Mobile Safari/537.36', colorScheme: 'light', isMobile: true, hasTouch: true });
  const page = await ctx.newPage();
  page.setDefaultTimeout(15000);
  await page.addInitScript(() => { window.__profileNoNetwork = true; });
  await page.addInitScript(initScript, { theme: 'light' });
  await page.addInitScript(fixture);
  await page.goto(`${web.url}?safeAreaSim=0,0,0,0`);
  await page.locator('[data-testid="mobile-tab-bar"]').waitFor();
  const ok = await page.getByText('TMWork', { exact: true }).first().waitFor({ timeout: 20000 }).then(() => true).catch(() => false);
  await page.screenshot({ path: `${OUT}/agents-dept-no-network.png` });
  record('⑥ 档案缺 networkId:Agent 列表仍按部门分组(出现「TMWork」部门标题)', ok, null);
  await ctx.close();
}
// ⑦ 部门读不到:列表按名字前缀分,标签如实写「名称前缀」,不冒充「部门」。
{
  const ctx = await browser.newContext({ locale: 'zh-CN', viewport: { width: 390, height: 844 }, userAgent: 'Mozilla/5.0 (Linux; Android 14) AppleWebKit/537.36 Chrome/121 Mobile Safari/537.36', colorScheme: 'light', isMobile: true, hasTouch: true });
  const page = await ctx.newPage();
  page.setDefaultTimeout(15000);
  await page.addInitScript(() => { window.__noDepts = true; });
  await page.addInitScript(initScript, { theme: 'light' });
  await page.addInitScript(fixture);
  await page.goto(`${web.url}?safeAreaSim=0,0,0,0`);
  await page.locator('[data-testid="agents-group-by-toggle"]').waitFor();
  await page.waitForTimeout(1500);
  const label = await page.locator('[data-testid="agents-group-by-toggle"]').innerText();
  record('⑦ 部门读不到时标签写「分组 · 名称前缀」', label.includes('名称前缀'), label);
  await ctx.close();
}
// #6873: 单列屏先选部门。正在加载时可返回、能下钻，回包后直接落在该组成员。
{
  const ctx = await browser.newContext({ locale: 'zh-CN', viewport: { width: 390, height: 844 }, userAgent: 'Mozilla/5.0 (Linux; Android 14) AppleWebKit/537.36 Chrome/121 Mobile Safari/537.36', isMobile: true, hasTouch: true });
  const page = await ctx.newPage();
  page.setDefaultTimeout(9000);
  await page.addInitScript(initScript, { theme: 'light' });
  await page.addInitScript(fixture);
  await page.addInitScript(() => {
    const gate = new Promise(resolve => { window.releaseDirectory = resolve; });
    window.__tasksFixture = { beforeReply: url => url.pathname === '/api/requirements/people/directory' ? gate : undefined };
  });
  await page.goto(web.url);
  const org = id => page.getByTestId('agent-org-' + id);
  await page.getByTestId('mobile-tab-org').click();
  await org('dept-d_a').click();
  await org('preview-back').click();
  record('同步中返回一级列表，无假人数或多余层级', await org('dept-d_a').isVisible()
    && !await org('dept-d_b').count() && !await org('dept-d_a-value').count(), null);
  await org('dept-d_a').click();
  await org('child-d_b').click();
  await org('preview').waitFor();
  const visible = await org('preview').innerText();
  await page.evaluate(() => window.releaseDirectory());
  await org('agent-n_102').waitFor();
  record('同步中可点子部门，回包后补齐当前部门员工', visible.includes('VSCODE插件') && !await org('preview').count(), null);
  await ctx.close();
}
// ⑧ 读取中:居中转圈,不是设置风格的卡片(admin 2026-11-16「这也特别丑」)。
{
  const ctx = await browser.newContext({ locale: 'zh-CN', viewport: { width: 390, height: 844 }, userAgent: 'Mozilla/5.0 (Linux; Android 14) AppleWebKit/537.36 Chrome/121 Mobile Safari/537.36', colorScheme: 'light', isMobile: true, hasTouch: true });
  const page = await ctx.newPage();
  page.setDefaultTimeout(15000);
  await page.addInitScript(initScript, { theme: 'light' });
  await page.addInitScript(fixture);
  // 仅在 Agent 页未拿到树的冷启动场景下，才应该看到整页加载动画。
  await page.addInitScript(() => { window.__noDepts = true; });
  await page.goto(`${web.url}?safeAreaSim=0,0,0,0`);
  await page.locator('[data-testid="mobile-tab-bar"]').waitFor();
  await page.evaluate(() => { window.__noDepts = false; window.__stubDelayMs = 4000; });
  await page.locator('[data-testid="mobile-tab-org"]').click();
  await page.locator('[data-testid="agent-org-loading"]').waitFor({ timeout: 5000 });
  const geo = await page.evaluate(() => {
    const el = document.querySelector('[data-testid="agent-org-loading"]');
    const sp = el?.querySelector('[role="progressbar"]');
    const b = sp?.getBoundingClientRect();
    return { spinner: !!sp, cx: b ? b.x + b.width / 2 : -1, bg: el ? getComputedStyle(el).backgroundColor : '' };
  });
  await page.screenshot({ path: `${OUT}/loading.png` });
  record('⑧ 读取中是居中的转圈(无卡片)', geo.spinner && Math.abs(geo.cx - 195) < 12 && (geo.bg === 'rgba(0, 0, 0, 0)' || geo.bg === 'transparent'), geo);
  await ctx.close();
}
// ⑨ 第二次进「组织」瞬开:先画上次读到的,不再转圈等(admin 2026-11-16「这个UI 加载UI太差了」)。
{
  const ctx = await browser.newContext({ locale: 'zh-CN', viewport: { width: 390, height: 844 }, userAgent: 'Mozilla/5.0 (Linux; Android 14) AppleWebKit/537.36 Chrome/121 Mobile Safari/537.36', colorScheme: 'light', isMobile: true, hasTouch: true });
  const page = await ctx.newPage();
  page.setDefaultTimeout(15000);
  await page.addInitScript(initScript, { theme: 'light' });
  await page.addInitScript(fixture);
  await page.goto(`${web.url}?safeAreaSim=0,0,0,0`);
  await page.locator('[data-testid="mobile-tab-bar"]').waitFor();
  await page.locator('[data-testid="mobile-tab-org"]').click();
  await page.getByText('TMWork', { exact: true }).first().waitFor();
  await page.locator('[data-testid="mobile-tab-agents"]').click();
  await page.waitForTimeout(400);
  await page.evaluate(() => { window.__stubDelayMs = 4000; });
  await page.locator('[data-testid="mobile-tab-org"]').click();
  await page.waitForTimeout(300);
  const instant = await page.getByText('TMWork', { exact: true }).first().isVisible().catch(() => false);
  const spinner = await page.locator('[data-testid="agent-org-loading"]').isVisible().catch(() => false);
  await page.screenshot({ path: `${OUT}/revisit.png` });
  record('⑨ 再次进入瞬开(先画缓存,没有转圈)', instant && !spinner, { instant, spinner });
  await ctx.close();
}
// ⑩ 读不到:居中说明 + 原因 + 「重试」按钮,不是设置风格的一行(admin 2026-11-16「这个感觉也有点太臭了」)。
{
  const ctx = await browser.newContext({ locale: 'zh-CN', viewport: { width: 390, height: 844 }, userAgent: 'Mozilla/5.0 (Linux; Android 14) AppleWebKit/537.36 Chrome/121 Mobile Safari/537.36', colorScheme: 'light', isMobile: true, hasTouch: true });
  const page = await ctx.newPage();
  page.setDefaultTimeout(20000);
  await page.addInitScript(initScript, { theme: 'light' });
  await page.addInitScript(fixture);
  await page.goto(`${web.url}?safeAreaSim=0,0,0,0`);
  await page.locator('[data-testid="mobile-tab-bar"]').waitFor();
  await page.evaluate(() => { window.__stubFail = true; });
  await page.locator('[data-testid="mobile-tab-org"]').click();
  await page.locator('[data-testid="agent-org-error"]').waitFor();
  const reason = await page.locator('[data-testid="agent-org-error-reason"]').innerText();
  const btn = await page.locator('[data-testid="agent-org-retry"]').boundingBox();
  await page.screenshot({ path: `${OUT}/error.png` });
  await page.evaluate(() => { window.__stubFail = false; });
  await page.locator('[data-testid="agent-org-retry"]').click();
  const recovered = await page.getByText('TMWork', { exact: true }).first().waitFor({ timeout: 10000 }).then(() => true).catch(() => false);
  record('⑩ 读不到:居中说明 + 原因 + 重试按钮;点重试恢复', reason.includes('原因') && !!btn && Math.abs(btn.x + btn.width / 2 - 195) < 12 && recovered, { reason, btn, recovered });
  await ctx.close();
}
// ⑪ #6128（admin 2026-12-12 手机截图反馈）：多子团队部门（14 个子团队含 0 人空部门 + 14 个直属 Agent）
// 不套固定 maxHeight 内层 ScrollView，外层 org-workspace-phone 一镜到底滚动可看到后半区子团队与直属 Agent。
{
  const longFixture = () => {
    const NET = 'net-org';
    const now = new Date().toISOString();
    const subNames = [
      'TMWork', 'TM智能体空间', 'TMWork云+TMBot团队', 'TM门户', 'TM知识库', 'TM基建', 'TMAI网关团队',
      'OODA', 'TM安全团队', 'TM法律合同', 'TM云盘', 'TM数字化', '部署', '知识库军团样板间',
    ];
    const departments = [
      { id: 'd_tmai', name: 'TMAI', parent_id: null, leader_user_id: null, sort: 0, viewer_can: { manage: true, create_child: true }, member_count: 0 },
      ...subNames.map((name, i) => ({ id: `d_sub_${i}`, name, parent_id: 'd_tmai', leader_user_id: null, sort: i, viewer_can: { manage: true, create_child: true }, member_count: 0 })),
    ];
    // TM法律合同（index 9）刻意 0 人，验证空子团队也完整渲染；第 14 个「知识库军团样板间」+ 14 个直属 Agent 均在后半区。
    const nodes = [
      ...subNames.flatMap((name, i) => (i === 9 ? [] : [{
        node_id: `n_sub_${i}`, alias: `${name}助手`, owner_user_id: 'u_me', department_id: `d_sub_${i}`, lifecycle_state: 'active', attrs_revision: 0,
      }])),
      ...Array.from({ length: 14 }, (_, i) => ({
        node_id: `n_dir_${i}`, alias: `TMAI直属-${i + 1}`, owner_user_id: 'u_me', department_id: 'd_tmai', lifecycle_state: 'active', attrs_revision: 0,
      })),
    ];
    window.__routeOverride = (u) => {
      const p = u.pathname;
      if (p === '/api/auth/me') return { ok: true, user: { user_id: 'u_me', username: 'admin', role: 'admin' }, current_network: NET, networks: [{ network_id: NET, network_name: '网络', member_role: 'owner' }] };
      if (p === '/api/dm/threads') return { ok: true, threads: [] };
      if (p === '/api/status') return { ok: true, sessions: nodes.map(n => ({ alias: n.alias, status: 'idle', agent: 'claude-code', runtime: 'agent-node', node_id: n.node_id, updated_at: now })) };
      if (p === '/api/nodes') return { ok: true, nodes };
      if (p === `/api/networks/${NET}/departments`) return { ok: true, departments, members: [] };
      if (p === `/api/networks/${NET}/humans`) return { ok: true, humans: [{ user_id: 'u_me', username: 'admin' }] };
      if (p === '/api/requirements/people/directory') return { ok: true, people: [{ user_id: 'u_me', username: 'admin', agents: nodes.map(n => ({ node_id: n.node_id, alias: n.alias, updated_at: now, lifecycle_state: n.lifecycle_state, department_id: n.department_id })) }], agents_without_owner: [], has_more: false, next_offset: null, agent_department_supported: true };
      if (p === '/api/requirements/people') return { ok: true, people: [] };
      return undefined;
    };
  };
  const ctx = await browser.newContext({ locale: 'zh-CN', viewport: { width: 390, height: 844 }, userAgent: 'Mozilla/5.0 (Linux; Android 14) AppleWebKit/537.36 Chrome/121 Mobile Safari/537.36', colorScheme: 'light', isMobile: true, hasTouch: true });
  const page = await ctx.newPage();
  page.setDefaultTimeout(15000);
  await page.addInitScript(initScript, { theme: 'light' });
  await page.addInitScript(longFixture);
  await page.goto(`${web.url}?safeAreaSim=0,0,0,0`);
  await page.locator('[data-testid="mobile-tab-bar"]').waitFor();
  await page.locator('[data-testid="mobile-tab-org"]').click();
  await page.locator('[data-testid="agent-org-dept-d_tmai"]').waitFor();
  await page.locator('[data-testid="agent-org-dept-d_tmai"]').click();
  await page.locator('[data-testid="agent-org-member-list"]').waitFor();
  await page.waitForTimeout(300);
  const scrollMetrics = await page.evaluate(() => {
    const outer = document.querySelector('[data-testid="org-workspace-phone"]');
    const list = document.querySelector('[data-testid="agent-org-member-list"]');
    const cs = list ? getComputedStyle(list) : null;
    const childCount = document.querySelectorAll('[data-testid^="agent-org-child-d_sub_"]').length;
    const directCount = document.querySelectorAll('[data-testid^="agent-org-agent-n_dir_"]:not([data-testid$="-label"])').length;
    const hasZeroTeam = !!document.querySelector('[data-testid="agent-org-child-d_sub_9"]');
    const hasLastTeam = !!document.querySelector('[data-testid="agent-org-child-d_sub_13"]');
    if (outer) outer.scrollTop = outer.scrollHeight;
    const lastAgent = document.querySelector('[data-testid="agent-org-agent-n_dir_13"]');
    const lastBox = lastAgent?.getBoundingClientRect();
    const outerBox = outer?.getBoundingClientRect();
    return {
      maxHeight: cs?.maxHeight,
      overflowY: cs?.overflowY,
      childCount,
      directCount,
      hasZeroTeam,
      hasLastTeam,
      outerScrolls: !!outer && outer.scrollHeight > outer.clientHeight + 200,
      lastAgentInView: !!lastBox && !!outerBox && lastBox.bottom <= outerBox.bottom + 2 && lastBox.top >= outerBox.top - 2,
    };
  });
  record('⑪ #6128 手机部门页无 maxHeight/双层 ScrollView 截断，14 子团队（含 0 人空部门）与 14 直属 Agent 全部渲染并可由外层滚到底',
    scrollMetrics.maxHeight === 'none'
    && scrollMetrics.overflowY !== 'auto'
    && scrollMetrics.overflowY !== 'scroll'
    && scrollMetrics.childCount === 14
    && scrollMetrics.directCount === 14
    && scrollMetrics.hasZeroTeam
    && scrollMetrics.hasLastTeam
    && scrollMetrics.outerScrolls
    && scrollMetrics.lastAgentInView,
    scrollMetrics);
  await ctx.close();
}
await browser.close();
web.close?.();
const passed = results.filter(Boolean).length;
console.log(`${passed}/${results.length} checks passed`);
process.exit(passed === results.length ? 0 : 1);
