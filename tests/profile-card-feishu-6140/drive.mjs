// #6140 P0 返工 — ANet 桌面客户端名片 Playwright 实测与高清截图驱动。
//
// 使用真实 `/api/nodes/n_7990fd51/profile-card`（知识库-团队负责人）与 `/api/nodes/n_943666c2/profile-card`（知识库-产品经理）
// 现网数据结构，另加 1 个含完整四维 performance 分数的样本（n_cbf2a9d9 知识库-研发负责人），在桌面组织架构页（1280×840 @2x）
// 依次截取并逐项硬断言 5 张高清 PNG：
//   1. 01-n_7990fd51-cmd-collapsed.png   — 团队负责人桌面组织架构页弹出「折叠态」（无压黑遮罩、锚定头像旁、真实头像、双栏 KV、绩效占位行、主题底栏）
//   2. 02-n_7990fd51-cmd-expanded.png    — 团队负责人「展开态」（OKR + 岗位职责含红线框 + 绩效占位展开）
//   3. 03-n_943666c2-pm-collapsed.png    — 产品经理「折叠态」（含直属上级链接「知识库-团队负责人」+ 链式跳转校验）
//   4. 04-n_943666c2-pm-expanded.png     — 产品经理「展开态」
//   5. 05-n_cbf2a9d9-perf-expanded.png   — 含真实 performance 分数样本「展开态」（四维得分条 + FPY/抽检双卡 + 周五自进化复盘）
// 另测会话列表的基础名片，覆盖明暗主题、手机大字号、缺少资料、复制反馈和操作跳转。
//
// 用法：
//   WEB_DIR=<expo export dir> [OUT=<png dir>] [PLAYWRIGHT_MODULE=<.../playwright/index.mjs>] node tests/profile-card-feishu-6140/drive.mjs
import assert from 'node:assert/strict';
import { mkdirSync } from 'node:fs';
import { serveExport, initScript, findChromium, TEST_LOCALE } from '../test-layout-sweep/harness.mjs';

const { chromium } = await import(process.env.PLAYWRIGHT_MODULE || 'playwright');
const WEB = process.env.WEB_DIR;
if (!WEB) throw new Error('need WEB_DIR (expo web export)');
const OUT = process.env.OUT || process.env.OUT_DIR || '/tmp/profile-card-feishu-6140';
mkdirSync(OUT, { recursive: true });

const web = await serveExport(WEB);
const browser = await chromium.launch({
  headless: true,
  executablePath: process.env.CHROMIUM_PATH || findChromium(),
  args: ['--no-sandbox'],
});

let checks = 0;
const ck = (name, ok, extra = '') => {
  assert.ok(ok, `${name}${extra ? ` — ${extra}` : ''}`);
  checks++;
  console.log(`PASS ${name}${extra ? ` — ${extra}` : ''}`);
};
const tid = (id) => `[data-testid="${id}"]`;

const fixture = ({ theme = 'light', basic = false, large = false } = {}) => {
  try {
    localStorage.setItem('anet.language.v1', 'zh');
    localStorage.setItem('theme_mode_v1', theme);
    localStorage.setItem('theme_style_v1', basic ? 'warm-glow' : 'neutral');
    if (large) localStorage.setItem('ui_scale_v1', JSON.stringify({ font: 'xlarge' }));
    else localStorage.removeItem('ui_scale_v1');
  } catch {}

  const NET = 'net-kb-6140';
  const now = new Date().toISOString();

  // 复刻「知识库团队（样板间）」真实组织树与 3 个联调节点 + 1 个存量无托管块降级节点
  const departments = [
    { id: 'dept_tmai', name: 'TMAI', parent_id: null, leader_user_id: 'u_me', sort: 0, viewer_can: { manage: true, create_child: true }, member_count: 0 },
    { id: 'dept_2889b620b6204f1a', name: '知识库团队（样板间）', parent_id: 'dept_tmai', leader_user_id: 'u_me', sort: 0, viewer_can: { manage: true, create_child: true }, member_count: 0 },
    { id: 'dept_gov', name: '知识治理组', parent_id: 'dept_2889b620b6204f1a', leader_user_id: null, sort: 0, viewer_can: { manage: true, create_child: true }, member_count: 0 },
    { id: 'dept_rag', name: '检索与网关组', parent_id: 'dept_2889b620b6204f1a', leader_user_id: null, sort: 1, viewer_can: { manage: true, create_child: true }, member_count: 0 },
    { id: 'dept_ops', name: '算力与运维组', parent_id: 'dept_2889b620b6204f1a', leader_user_id: null, sort: 2, viewer_can: { manage: true, create_child: true }, member_count: 0 },
    { id: 'dept_qa', name: '质量与运营组', parent_id: 'dept_2889b620b6204f1a', leader_user_id: null, sort: 3, viewer_can: { manage: true, create_child: true }, member_count: 0 },
    { id: 'dept_51855b28ab8b458f', name: '产品设计组', parent_id: 'dept_2889b620b6204f1a', leader_user_id: null, sort: 4, viewer_can: { manage: true, create_child: true }, member_count: 0 },
    { id: 'dept_dev', name: '应用研发组', parent_id: 'dept_2889b620b6204f1a', leader_user_id: null, sort: 5, viewer_can: { manage: true, create_child: true }, member_count: 0 },
  ];

  const nodes = [
    { node_id: 'n_7990fd51', alias: '知识库-团队负责人', owner_user_id: 'u_me', department_id: 'dept_2889b620b6204f1a', lifecycle_state: 'active', attrs_revision: 1 },
    { node_id: 'n_943666c2', alias: '知识库-产品经理', owner_user_id: 'u_me', department_id: 'dept_51855b28ab8b458f', lifecycle_state: 'active', attrs_revision: 2 },
    { node_id: 'n_cbf2a9d9', alias: '知识库-研发负责人', owner_user_id: 'u_me', department_id: 'dept_dev', lifecycle_state: 'active', attrs_revision: 2 },
    { node_id: 'n_b767384a', alias: '知识库-向量推理机-01', owner_user_id: 'u_me', department_id: 'dept_ops', lifecycle_state: 'active', attrs_revision: 1 },
    { node_id: 'n_legacy_01', alias: '知识库-存量节点', owner_user_id: 'u_me', department_id: 'dept_2889b620b6204f1a', lifecycle_state: 'active', attrs_revision: 0 },
  ];

  // 真实抓自现网 /api/nodes/n_7990fd51/profile-card 与 /api/nodes/n_943666c2/profile-card 的完整响应体
  const PROFILE_CARDS = {
    n_7990fd51: {
      ok: true,
      node_id: 'n_7990fd51',
      alias: '知识库-团队负责人',
      status: 'idle',
      avatar_url: null,
      department_id: 'dept_2889b620b6204f1a',
      department_path: 'TMAI-知识库团队（样板间）',
      has_managed_profile: true,
      profile_source: 'rules_cache',
      governance: {
        rev: 1,
        employee_id: 'DE-KB-CMD-0001',
        standard_name: '知识库-团队负责人',
        category: 'DE',
        category_label: '业务/职能正式编',
        grade: 'D4 团队负责人',
        grade_line: 'L4 全局调度与汇报',
        asset_id: null,
        human_sponsor: 'human_kb_owner',
        supervisor_emp_id: null,
        supervisor_alias: null,
        mission: '统筹全团队 9 名业务员工（DE）与 3 台机房管家（ME）的知识覆盖目标、昼夜算力调度与跨组冲突仲裁，每周五向人类管理层签发「管理层每周三件事」。',
        dos: [
          '承接人类管理层目标，拆解为六个专业小组可执行的 requirements 与周期 OKR',
          '统筹六个专业小组派单、跨组阻塞解除与昼夜错峰调度仲裁',
          '每周五 18:30 汇总 DE-KB-OPS-0001 与 DE-KB-AUD-0001 报告，向人类管理层推送「每周三件事」',
        ],
        donts: [
          '不得干预 DE-KB-AUD-0001（独立考评官）的抽检样本选取与红线定性结论',
          '超月度预算 15% 或跨密级知识库互通前，必须先请人类主管审批',
        ],
        contract: '上级：人类主管；下级：四纵队负责人及 3 台 ME 机房管家。SLA：P0 阻塞响应 ≤ 15 分钟。',
        redline: '严禁谎报或美化汇总指标；严禁越权开放未审批的机密文档域；严禁明文输出凭据。',
        okrs: [
          { id: 'KR1', text: '全库高频问答一次满意率 ≥ 90%，无依据幻觉率 < 1%' },
          { id: 'KR2', text: '3 台 ME 机房节点通过昼夜双模调度，综合有效利用率提升 ≥ 25%' },
          { id: 'KR3', text: '全团队 12 编岗位契约与周五复盘履约率 100%，零安全红线漏报' },
        ],
        supervisor_node_id: null,
      },
      performance: null,
      raw_rules_available: true,
    },
    n_943666c2: {
      ok: true,
      node_id: 'n_943666c2',
      alias: '知识库-产品经理',
      status: 'idle',
      avatar_url: null,
      department_id: 'dept_51855b28ab8b458f',
      department_path: 'TMAI-知识库团队（样板间）-产品设计组',
      has_managed_profile: true,
      profile_source: 'rules_live',
      governance: {
        rev: 2,
        employee_id: 'DE-KB-PM-0001',
        standard_name: '知识库-产品经理',
        category: 'DE',
        category_label: '业务/职能正式编',
        grade: 'D3 组负责人',
        grade_line: 'L3 需求规划与验收',
        asset_id: null,
        human_sponsor: 'human_kb_owner',
        supervisor_emp_id: 'DE-KB-CMD-0001',
        supervisor_alias: '知识库-团队负责人',
        mission: '负责企业知识库产品的需求调研、PRD 撰写、版本路线图与业务验收，确保研发与算法投入对齐真实业务场景。',
        dos: [
          '收集一线业务部门高频问答痛点，输出清晰、可验收的 PRD 与原型需求',
          '统筹版本排期与优先级（P0/P1/P2），协调产品设计组、应用研发组、知识治理组与检索与网关组对齐交付',
          '负责上线前业务验收（UAT）与发布说明，追踪核心留存与满意度指标',
        ],
        donts: [
          '不得跳过技术评审或安全/密级评估强行要求带病上线',
          '不得直接修改线上数据库、配置或生产代码',
        ],
        contract: '上游：人类主管 / 知识库-团队负责人；下游：知识库-UI设计师、知识库-研发负责人、知识库-检索优化负责、知识库-测试工程师。SLA：P0 需求澄清 ≤ 2 小时。',
        redline: '严禁编造用户调研数据或虚报验收通过；严禁擅自降低密级权限管控要求。',
        okrs: [
          { id: 'KR1', text: '核心需求 PRD 一次评审通过率 ≥ 90%，减少因需求歧义导致的研发返工' },
          { id: 'KR2', text: '版本按期交付率 ≥ 95%，上线后 14 天内核心场景采纳率持续提升' },
        ],
        supervisor_node_id: 'n_7990fd51',
      },
      performance: null,
      raw_rules_available: true,
    },
    n_cbf2a9d9: {
      ok: true,
      node_id: 'n_cbf2a9d9',
      alias: '知识库-研发负责人',
      status: 'working',
      avatar_url: null,
      department_id: 'dept_dev',
      department_path: 'TMAI-知识库团队（样板间）-应用研发组',
      has_managed_profile: true,
      profile_source: 'rules_live',
      governance: {
        rev: 2,
        employee_id: 'DE-KB-DEV-0001',
        standard_name: '知识库-研发负责人',
        category: 'DE',
        category_label: '业务/职能正式编',
        grade: 'D3 组负责人',
        grade_line: 'L3 架构评审与代码把关',
        asset_id: null,
        human_sponsor: 'human_kb_owner',
        supervisor_emp_id: 'DE-KB-CMD-0001',
        supervisor_alias: '知识库-团队负责人',
        mission: '负责知识库应用层整体技术架构、前后端接口契约、PR 代码评审与发版质量门禁，保障系统高可用与可维护性。',
        dos: [
          '承接 PRD 做技术方案设计与任务拆解，明确前后端 API 契约与权限模型',
          '统筹知识库-前端开发、知识库-后端开发并行交付，严格执行 PR Review 与单测门禁',
          '把关变更风险与回滚预案，协调知识库-测试工程师与检索与网关组完成联调发布',
        ],
        donts: [
          '不得绕过 PR 评审或测试门禁直接推代码到生产主干',
          '不得私自修改算力与运维组的机房底层参数或绕过网关 ACL 校验',
        ],
        contract: '上游：知识库-产品经理 / 知识库-团队负责人；下游：知识库-前端开发、知识库-后端开发、知识库-测试工程师、知识库-网关接入专员。SLA：P0 线上故障响应 ≤ 15 分钟。',
        redline: '严禁带已知高危安全漏洞或越权风险合入代码；严禁伪造测试/CI 通过记录；严禁明文提交密钥。',
        okrs: [
          { id: 'KR1', text: '版本发版零 P0/P1 线上故障，PR 一次合入通过率 ≥ 85%' },
          { id: 'KR2', text: '关键接口 P99 响应达标，核心模块自动化测试覆盖率持续提升' },
        ],
        supervisor_node_id: 'n_7990fd51',
      },
      performance: {
        period: '2026-W50',
        score: 90.4,
        tier: 'S',
        fpy: '95%',
        dimensions: [
          { name: '有效产出与目标', weight: 35, score: 91 },
          { name: '交付质量与一次通过', weight: 30, score: 92 },
          { name: '效率、SLA与ROI', weight: 20, score: 88 },
          { name: '协作契约与进化', weight: 15, score: 89 },
        ],
        audit_summary: '抽检 3/15 · 零红线',
        weekly_review_patch: 'PR 合并门禁新增接口权限单测覆盖率硬校验',
        updated_at: '2026-12-12T09:00:00Z',
      },
      raw_rules_available: true,
    },
    n_legacy_01: {
      ok: true,
      node_id: 'n_legacy_01',
      alias: '知识库-存量节点',
      status: 'offline',
      avatar_url: null,
      department_id: 'dept_2889b620b6204f1a',
      department_path: 'TMAI-知识库团队（样板间）',
      has_managed_profile: false,
      profile_source: 'none',
      governance: null,
      performance: null,
      raw_rules_available: basic,
    },
  };
  if (basic) PROFILE_CARDS.n_legacy_01.department_path = large ? 'ANet-国际合作与研发基础设施小组' : 'ANet';

  window.__copied6140 = [];
  try {
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: {
        writeText: async (text) => { window.__copied6140.push(String(text)); },
        readText: async () => window.__copied6140[window.__copied6140.length - 1] || '',
      },
    });
  } catch {}

  window.__routeOverride = (u) => {
    const p = u.pathname;
    if (p === '/api/auth/me') {
      return {
        ok: true,
        user: { user_id: 'u_me', username: 'admin', role: 'admin' },
        current_network: NET,
        networks: [{ network_id: NET, network_name: 'TMAI 网络', member_role: 'owner' }],
      };
    }
    if (p === '/api/dm/threads') return { ok: true, threads: [] };
    if (p === '/api/status') {
      return {
        ok: true,
        sessions: nodes.map((n) => ({
          alias: n.alias,
          status: n.node_id === 'n_legacy_01' ? 'offline' : n.node_id === 'n_cbf2a9d9' ? 'working' : 'idle',
          agent: 'opencode-cli',
          runtime: 'agent-node',
          node_id: n.node_id,
          updated_at: now,
        })),
      };
    }
    if (p === '/api/nodes') return { ok: true, nodes };
    if (p === `/api/networks/${NET}/departments`) return { ok: true, departments, members: [] };
    if (p === `/api/networks/${NET}/humans`) return { ok: true, humans: [{ user_id: 'u_me', username: 'admin' }] };
    if (p === '/api/requirements/people/directory') {
      return {
        ok: true,
        people: [
          {
            user_id: 'u_me',
            username: 'admin',
            agents: nodes.map((n) => ({
              node_id: n.node_id,
              alias: n.alias,
              updated_at: now,
              lifecycle_state: n.lifecycle_state,
              department_id: n.department_id,
            })),
          },
        ],
        agents_without_owner: [],
        has_more: false,
        next_offset: null,
        agent_department_supported: true,
      };
    }
    if (p === '/api/requirements/people') return { ok: true, people: [] };
    const m = /^\/api\/nodes\/([^/]+)\/profile-card$/.exec(p);
    if (m) {
      const key = decodeURIComponent(m[1]);
      if (PROFILE_CARDS[key]) return PROFILE_CARDS[key];
      const byAlias = Object.values(PROFILE_CARDS).find((c) => c.alias === key);
      if (byAlias) return byAlias;
      return null;
    }
    return undefined;
  };
};

const ctx = await browser.newContext({
  locale: TEST_LOCALE,
  viewport: { width: 1280, height: 840 },
  deviceScaleFactor: 2,
  colorScheme: 'light',
});
const page = await ctx.newPage();
page.setDefaultTimeout(15000);
const pageErrors = [];
page.on('pageerror', (e) => pageErrors.push(String(e)));

await page.addInitScript(initScript, { theme: 'light' });
await page.addInitScript(fixture);
await page.goto(web.url);

// 进入桌面左侧栏「组织」页
const orgTab = page.locator('[role="tab"][aria-label^="组织"]').first();
await orgTab.waitFor({ state: 'visible', timeout: 15000 });
await orgTab.click();
await page.locator(tid('agent-org-dept-dept_2889b620b6204f1a')).waitFor({ state: 'visible', timeout: 15000 });
await page.locator(tid('agent-org-dept-dept_2889b620b6204f1a')).click();
await page.locator(tid('agent-org-avatar-n_7990fd51')).waitFor({ state: 'visible', timeout: 10000 });
await page.waitForTimeout(400);

// ── 1) n_7990fd51（知识库-团队负责人）折叠态 ──
const cmdAvatar = page.locator(tid('agent-org-avatar-n_7990fd51'));
const cmdAvatarBox = await cmdAvatar.boundingBox();
await cmdAvatar.click();
await page.locator(tid('profile-card-popover')).waitFor({ state: 'visible', timeout: 8000 });
await page.waitForTimeout(350);

const m1 = await page.evaluate(() => {
  const root = document.querySelector('[data-testid="profile-card-modal-root"]');
  const pop = document.querySelector('[data-testid="profile-card-popover"]');
  const hdr = document.querySelector('[data-testid="profile-card-header"]');
  const avatarImg = document.querySelector('[data-testid="profile-card-avatar"] img');
  const rowAvatarImg = document.querySelector('[data-testid="agent-org-avatar-n_7990fd51"] img');
  const dot = document.querySelector('[data-testid="profile-card-status-dot"]');
  const pill = document.querySelector('[data-testid="profile-card-status-pill"]');
  const sub = document.querySelector('[data-testid="profile-card-subtitle"]');
  const share = document.querySelector('[data-testid="profile-card-share"]');
  const msgBtn = document.querySelector('[data-testid="profile-card-message-btn"]');
  const rulesBtn = document.querySelector('[data-testid="profile-card-rules-btn"]');
  const perfPending = document.querySelector('[data-testid="profile-card-perf-pending-pill"]');
  const popRect = pop?.getBoundingClientRect();
  return {
    rootBg: root ? getComputedStyle(root).backgroundColor : null,
    popWidth: popRect ? Math.round(popRect.width) : 0,
    popLeft: popRect ? Math.round(popRect.left) : 0,
    popTop: popRect ? Math.round(popRect.top) : 0,
    popRight: popRect ? Math.round(popRect.right) : 0,
    popBottom: popRect ? Math.round(popRect.bottom) : 0,
    popBg: pop ? getComputedStyle(pop).backgroundColor : null,
    popRadius: pop ? getComputedStyle(pop).borderTopLeftRadius : null,
    headerBgImage: hdr ? getComputedStyle(hdr).backgroundImage : '',
    avatarLoaded: Boolean(avatarImg && avatarImg.complete && avatarImg.naturalWidth > 0),
    avatarMatchesOrgRow: Boolean(avatarImg && rowAvatarImg && avatarImg.getAttribute('src') === rowAvatarImg.getAttribute('src')),
    dotBg: dot ? getComputedStyle(dot).backgroundColor : null,
    pillText: pill?.textContent?.trim() || '',
    subText: sub?.textContent?.trim() || '',
    hasShare: Boolean(share),
    hasCloseXInHeader: Boolean(hdr?.querySelector('[aria-label="关闭"]')),
    msgBg: msgBtn ? getComputedStyle(msgBtn).backgroundColor : null,
    msgText: msgBtn?.textContent?.trim() || '',
    rulesText: rulesBtn?.textContent?.trim() || '',
    perfPendingText: perfPending?.textContent?.trim() || '',
    fullText: pop?.textContent || '',
  };
});

await page.mouse.move(10, 10);
await page.waitForTimeout(150);
await page.screenshot({ path: `${OUT}/01-n_7990fd51-cmd-collapsed.png` });

ck('1. 桌面 Popover 透明外部无压黑遮罩', m1.rootBg === 'rgba(0, 0, 0, 0)', m1.rootBg);
ck('2. Popover 宽度 380–416px、白底、12px 圆角、不溢出视口',
  m1.popWidth >= 380 && m1.popWidth <= 416
  && m1.popBg === 'rgb(255, 255, 255)'
  && m1.popRadius === '12px'
  && m1.popRight <= 1280 && m1.popBottom <= 840,
  JSON.stringify({ w: m1.popWidth, bg: m1.popBg, r: m1.popRadius, right: m1.popRight, bottom: m1.popBottom }));
ck('3. Popover 锚定在被点头像旁（右侧贴近）',
  Boolean(cmdAvatarBox) && m1.popLeft >= Math.floor(cmdAvatarBox.x + cmdAvatarBox.width),
  JSON.stringify({ avatarX: cmdAvatarBox?.x, avatarW: cmdAvatarBox?.width, popLeft: m1.popLeft }));
ck('4. Header 无独立渐变 + 真实 AliasAvatar 插画与组织行一致 + 在线绿点/胶囊 + D4 副标 + 分享图标无×',
  m1.headerBgImage === 'none'
  && m1.avatarLoaded
  && m1.avatarMatchesOrgRow
  && m1.dotBg === 'rgb(21, 128, 61)'
  && m1.pillText.includes('在线')
  && m1.subText === '业务/职能正式编 · D4 团队负责人'
  && m1.hasShare
  && !m1.hasCloseXInHeader,
  JSON.stringify({ avatarLoaded: m1.avatarLoaded, avatarMatchesOrgRow: m1.avatarMatchesOrgRow, dotBg: m1.dotBg, pill: m1.pillText, sub: m1.subText, hasShare: m1.hasShare }));
ck('5. 双栏 KV 含绩效占位行「首期考评待生成」且无「运行底座」',
  m1.perfPendingText === '首期考评待生成'
  && m1.fullText.includes('DE-KB-CMD-0001')
  && m1.fullText.includes('L4 全局调度与汇报')
  && m1.fullText.includes('human_kb_owner')
  && !m1.fullText.includes('运行底座'),
  m1.perfPendingText);
ck('6. 底部双按钮：主题浅底「发消息」+「AGENTS.md」',
  m1.msgBg === 'rgb(238, 241, 253)' && m1.msgText.includes('发消息') && m1.rulesText === 'AGENTS.md',
  JSON.stringify({ msgBg: m1.msgBg, msgText: m1.msgText, rulesText: m1.rulesText }));

// ── 2) n_7990fd51 展开态（OKR + 岗位职责含红线框 + 绩效占位展开）──
await page.locator(tid('profile-card-toggle-okr')).click();
await page.locator(tid('profile-card-toggle-duties')).click();
await page.locator(tid('profile-card-toggle-perf')).click();
await page.mouse.move(10, 10);
await page.waitForTimeout(300);

const m2 = await page.evaluate(() => {
  const okr = document.querySelector('[data-testid="profile-card-panel-okr"]');
  const jd = document.querySelector('[data-testid="profile-card-panel-duties"]');
  const red = document.querySelector('[data-testid="profile-card-redline-box"]');
  const perf = document.querySelector('[data-testid="profile-card-panel-perf-pending"]');
  const footer = document.querySelector('[data-testid="profile-card-footer"]');
  const fr = footer?.getBoundingClientRect();
  return {
    okrText: okr?.textContent || '',
    jdText: jd?.textContent || '',
    redBorderLeft: red ? getComputedStyle(red).borderLeftColor : null,
    redBg: red ? getComputedStyle(red).backgroundColor : null,
    perfText: perf?.textContent || '',
    footerInView: Boolean(fr && fr.bottom <= 840 && fr.height >= 40),
  };
});
await page.screenshot({ path: `${OUT}/02-n_7990fd51-cmd-expanded.png` });

ck('7. 团队负责人展开态：OKR 3 条 + 岗位职责红线盒（#F54A45 左边）+ 绩效占位说明 + 底栏始终可见',
  m2.okrText.includes('KR1') && m2.okrText.includes('KR3')
  && m2.jdText.includes('核心使命') && m2.jdText.includes('负责事项')
  && m2.redBorderLeft === 'rgb(245, 74, 69)' && m2.redBg === 'rgb(254, 236, 236)'
  && m2.perfText.includes('每周五 17:00')
  && m2.footerInView,
  JSON.stringify({ redBorderLeft: m2.redBorderLeft, redBg: m2.redBg, footerInView: m2.footerInView }));

// 测试点击工号复制弹出 Toast，然后点击透明背景关闭
await page.locator(tid('profile-card-copy-empid')).click();
await page.locator(tid('profile-card-toast')).waitFor({ state: 'visible', timeout: 3000 });
ck('8. 点工号复制弹出 Toast 且剪贴板命中 DE-KB-CMD-0001',
  (await page.locator(tid('profile-card-toast')).innerText()).includes('DE-KB-CMD-0001'), '');

await page.mouse.click(1220, 420);
await page.locator(tid('profile-card-popover')).waitFor({ state: 'hidden', timeout: 5000 });
ck('9. 点透明背景外部收起桌面 Popover', !(await page.locator(tid('profile-card-popover')).isVisible().catch(() => false)));

// ── 3) n_943666c2（知识库-产品经理）折叠态（切到产品设计组点击头像）──
await page.locator(tid('agent-org-dept-dept_51855b28ab8b458f')).click();
await page.locator(tid('agent-org-avatar-n_943666c2')).waitFor({ state: 'visible', timeout: 8000 });
await page.waitForTimeout(250);
await page.locator(tid('agent-org-avatar-n_943666c2')).click();
await page.locator(tid('profile-card-popover')).waitFor({ state: 'visible', timeout: 8000 });
await page.waitForTimeout(350);

const m3 = await page.evaluate(() => {
  const sup = document.querySelector('[data-testid="profile-card-supervisor-link"]');
  const supTextEl = sup?.firstElementChild || sup;
  const rowSup = document.querySelector('[data-testid="profile-card-row-supervisor"]');
  const sub = document.querySelector('[data-testid="profile-card-subtitle"]');
  return {
    supText: sup?.textContent?.trim() || '',
    supColor: supTextEl ? getComputedStyle(supTextEl).color : null,
    rowSupText: rowSup?.textContent?.trim() || '',
    subText: sub?.textContent?.trim() || '',
  };
});
await page.mouse.move(10, 10);
await page.waitForTimeout(150);
await page.screenshot({ path: `${OUT}/03-n_943666c2-pm-collapsed.png` });

ck('10. 产品经理折叠态：D3 副标 + 直属上级链接「知识库-团队负责人」（人类主管：human_kb_owner）',
  m3.subText === '业务/职能正式编 · D3 组负责人'
  && m3.supText === '知识库-团队负责人'
  && m3.supColor === 'rgb(55, 90, 218)'
  && m3.rowSupText.includes('human_kb_owner'),
  JSON.stringify(m3));

// ── 4) n_943666c2 展开态（展示 OKR 蓝标 KR1/KR2 + 岗位职责含红线框）──
await page.locator(tid('profile-card-toggle-okr')).click();
await page.locator(tid('profile-card-toggle-duties')).click();
await page.locator(tid('profile-card-toggle-perf')).click();
await page.mouse.move(10, 10);
await page.waitForTimeout(250);
// 滚到 OKR 行顶对齐，使单屏清晰同框呈现展开的 OKR（KR1/KR2 蓝标与虚线分隔）与完整岗位职责（含红线框）
await page.evaluate(() => {
  const pop = document.querySelector('[data-testid="profile-card-popover"]');
  const okr = document.querySelector('[data-testid="profile-card-row-okr"]');
  if (!pop || !okr) return;
  for (const el of pop.querySelectorAll('div')) {
    const cs = getComputedStyle(el);
    if ((cs.overflowY === 'auto' || cs.overflowY === 'scroll') && el.scrollHeight > el.clientHeight + 10) {
      const okrTop = okr.getBoundingClientRect().top - el.getBoundingClientRect().top + el.scrollTop;
      el.scrollTop = Math.max(0, okrTop - 6);
      break;
    }
  }
});
await page.waitForTimeout(150);
await page.screenshot({ path: `${OUT}/04-n_943666c2-pm-expanded.png` });
ck('11. 产品经理展开态：OKR / 岗位职责 / 绩效占位三块展开正常',
  await page.locator(tid('profile-card-panel-okr')).isVisible()
  && await page.locator(tid('profile-card-panel-duties')).isVisible()
  && await page.locator(tid('profile-card-panel-perf-pending')).isVisible());

// 验证点击直属上级链接丝滑切换至团队负责人名片并自动回到折叠态，随后 Esc 回退再关
await page.locator(tid('profile-card-supervisor-link')).click();
await page.waitForFunction(() => document.querySelector('[data-testid="profile-card-name"]')?.textContent?.trim() === '知识库-团队负责人', null, { timeout: 5000 });
ck('12. 点直属上级链接丝滑切换为团队负责人名片且重置默认折叠态',
  !(await page.locator(tid('profile-card-panel-okr')).isVisible().catch(() => false)));
await page.keyboard.press('Escape');
await page.waitForFunction(() => document.querySelector('[data-testid="profile-card-name"]')?.textContent?.trim() === '知识库-产品经理', null, { timeout: 5000 });
await page.keyboard.press('Escape');
await page.locator(tid('profile-card-popover')).waitFor({ state: 'hidden', timeout: 5000 });
ck('13. 两次 Esc 依次回退并关闭名片栈', !(await page.locator(tid('profile-card-popover')).isVisible().catch(() => false)));

// ── 5) n_cbf2a9d9（知识库-研发负责人，含完整 performance 四维分数）展开态 ──
await page.locator(tid('agent-org-dept-dept_dev')).click();
await page.locator(tid('agent-org-avatar-n_cbf2a9d9')).waitFor({ state: 'visible', timeout: 8000 });
await page.waitForTimeout(250);
await page.locator(tid('agent-org-avatar-n_cbf2a9d9')).click();
await page.locator(tid('profile-card-popover')).waitFor({ state: 'visible', timeout: 8000 });
await page.waitForTimeout(250);
await page.locator(tid('profile-card-toggle-perf')).click();
await page.mouse.move(10, 10);
await page.waitForTimeout(300);

const m5 = await page.evaluate(() => {
  const tier = document.querySelector('[data-testid="profile-card-perf-tier"]');
  const panel = document.querySelector('[data-testid="profile-card-panel-perf"]');
  const grid = document.querySelector('[data-testid="profile-card-perf-meta-grid"]');
  return {
    tierText: tier?.textContent?.trim() || '',
    tierBg: tier ? getComputedStyle(tier).backgroundColor : null,
    panelText: panel?.textContent || '',
    hasGrid: Boolean(grid),
  };
});
await page.screenshot({ path: `${OUT}/05-n_cbf2a9d9-perf-expanded.png` });

ck('14. 真实 performance 展开态：S 级 · 90.4分 + 四维得分条 + FPY 95% & 独立审计抽检双卡 + 周五自进化复盘',
  m5.tierText === 'S 级 · 90.4分'
  && m5.tierBg === 'rgb(255, 247, 232)'
  && m5.hasGrid
  && m5.panelText.includes('有效产出与目标')
  && m5.panelText.includes('95%')
  && m5.panelText.includes('抽检 3/15 · 零红线')
  && m5.panelText.includes('PR 合并门禁新增接口权限单测覆盖率硬校验'),
  JSON.stringify({ tier: m5.tierText, tierBg: m5.tierBg, hasGrid: m5.hasGrid }));

await page.keyboard.press('Escape');
await page.locator(tid('profile-card-popover')).waitFor({ state: 'hidden', timeout: 5000 });

// ── 6) 存量无托管块节点平滑降级验证 ──
await page.locator(tid('agent-org-dept-dept_2889b620b6204f1a')).click();
await page.locator(tid('agent-org-avatar-n_legacy_01')).waitFor({ state: 'visible', timeout: 8000 });
await page.locator(tid('agent-org-avatar-n_legacy_01')).click();
await page.locator(tid('profile-card-popover')).waitFor({ state: 'visible', timeout: 8000 });
await page.waitForTimeout(200);
const legacyPill = await page.locator(tid('profile-card-status-pill')).innerText();
const legacy = page.getByTestId('profile-card-popover');
const legacyText = await legacy.innerText();
ck('15. 存量无托管块离线节点平滑降级（离线标识 + 部门 + 无重复链接/空折叠区）',
  legacyPill.includes('离线')
  && legacyText.includes('TMAI-知识库团队（样板间）')
  && legacyText.split('知识库-存量节点').length === 2
  && !(await legacy.getByTestId('profile-card-degraded-note').count())
  && !(await legacy.getByTestId('profile-card-rules-btn').count())
  && !(await legacy.getByTestId('profile-card-body').count())
  && !(await page.locator(tid('profile-card-row-okr')).isVisible().catch(() => false))
  && !(await page.locator(tid('profile-card-row-perf')).isVisible().catch(() => false)),
  legacyPill);
await legacy.getByTestId('profile-card-department').click();
await legacy.waitFor({ state: 'hidden' });
ck('组织页点部门回到相应部门', await page.getByTestId('agent-org-avatar-n_legacy_01').isVisible());

// 会话列表里的基础名片。与资料完整的岗位名片共用宿主，位置跟随头像。
for (const [width, height, theme] of [[1092, 716, 'light'], [1092, 716, 'dark'], [390, 844, 'light'], [320, 675, 'dark']]) {
  const context = await browser.newContext({ locale: TEST_LOCALE, viewport: { width, height }, colorScheme: theme, deviceScaleFactor: 2 });
  const screen = await context.newPage();
  screen.setDefaultTimeout(10000);
  screen.on('pageerror', e => pageErrors.push(String(e)));
  await screen.addInitScript(initScript, { theme });
  await screen.addInitScript(fixture, { theme, basic: true, large: width === 320 });
  await screen.goto(web.url);
  const avatar = screen.getByLabel('查看 知识库-存量节点 的名片').first();
  const card = screen.getByTestId('profile-card-popover');
  if (width >= 700 && theme === 'dark') {
    await avatar.focus();
    await screen.keyboard.press('Enter');
    await card.waitFor();
    await screen.waitForFunction(() => document.querySelector('[data-testid="profile-card-popover"]')?.contains(document.activeElement));
    await screen.keyboard.press('Tab');
    ck('键盘打开名片后 Tab 保持在卡片操作区', await card.evaluate(el => el.contains(document.activeElement)));
    await screen.keyboard.press('Escape');
    await card.waitFor({ state: 'hidden' });
    ck('Esc 关闭后焦点回到原头像', await avatar.evaluate(el => el === document.activeElement));
  }
  await avatar.click();
  await card.waitFor();
  await screen.mouse.move(10, 10);
  await screen.evaluate(async () => {
    await document.fonts.ready;
    await Promise.all(document.getAnimations().filter(a => a.effect?.getTiming().iterations === 1).map(a => a.finished.catch(() => {})));
  });
  const rect = await card.boundingBox();
  const anchor = await avatar.boundingBox();
  const desktop = width >= 700;
  const id = 'basic-' + width + '-' + theme;
  await screen.screenshot({ path: OUT + '/' + id + '.png' });
  ck(id + ' 名片靠近头像或贴底，无重复操作',
    (desktop ? rect.width === 320 && Math.abs(rect.y - anchor.y) <= 20 && rect.height < 160
      : rect.width === width && Math.abs(rect.y + rect.height - height) <= 1)
    && (await card.getByText('知识库-存量节点', { exact: true }).count()) === 1
    && (await card.getByText('AGENTS.md', { exact: true }).count()) === 1
    && (await card.getByTestId('profile-card-row-link').count()) === 0,
    JSON.stringify({ rect, anchor }));
  const message = screen.getByTestId('profile-card-message-btn');
  const rules = screen.getByTestId('profile-card-rules-btn');
  const surface = await card.evaluate(e => getComputedStyle(e).backgroundColor);
  const button = await message.evaluate(e => getComputedStyle(e).backgroundColor);
  ck(id + ' 跟随暖色明暗主题，手机操作高度至少 44',
    surface === (theme === 'dark' ? 'rgb(33, 29, 25)' : 'rgb(255, 255, 255)')
    && button === (theme === 'dark' ? 'rgb(46, 34, 20)' : 'rgb(247, 236, 221)')
    && (desktop || ((await message.boundingBox()).height >= 44 && (await rules.boundingBox()).height >= 44)),
    JSON.stringify({ surface, button }));
  if (width === 320) {
    const name = card.getByTestId('profile-card-name');
    const department = card.getByTestId('profile-card-department');
    const fits = element => element.scrollWidth <= element.clientWidth + 1 && element.scrollHeight <= element.clientHeight + 1;
    ck('窄屏大字号下名称和部门可以换行', await name.evaluate(fits) && await department.getByText('ANet-国际合作与研发基础设施小组').evaluate(fits));
    await department.click();
    await card.getByTestId('profile-card-toast').waitFor();
    ck('会话页可复制完整部门路径', await screen.evaluate(() => window.__copied6140.at(-1) === 'ANet-国际合作与研发基础设施小组'));
  }
  await screen.getByTestId('profile-card-share').click();
  await screen.getByText('已复制个人链接', { exact: true }).waitFor();
  const feedback = await card.getByTestId('profile-card-toast').boundingBox();
  const afterCopy = await card.boundingBox();
  ck(id + ' 复制提示在卡片外可见，不遮住标题或移动名片',
    feedback && feedback.y >= 0 && feedback.y + feedback.height <= height
    && (feedback.y + feedback.height <= rect.y || feedback.y >= rect.y + rect.height)
    && Math.abs(afterCopy.y - rect.y) < 1 && Math.abs(afterCopy.height - rect.height) < 1,
    JSON.stringify({ feedback, rect, afterCopy }));
  await screen.screenshot({path: OUT + '/' + id + '-copied.png'});
  ck(id + ' 复制个人链接', await screen.evaluate(() => window.__copied6140.at(-1) === 'anet://node/n_legacy_01'));
  if (desktop && theme === 'light') {
    await screen.evaluate(() => {
      navigator.clipboard.writeText = async () => { throw new Error('blocked'); };
      document.execCommand = () => { throw new Error('blocked'); };
    });
    await screen.getByTestId('profile-card-share').click();
    await screen.getByText('复制失败，请重试').waitFor();
    ck('拒绝剪贴板权限不报成功', await screen.evaluate(() => window.__copied6140.length === 1));
  }
  const openRules = theme === 'dark';
  await (openRules ? rules : message).click();
  await card.waitFor({ state: 'hidden' });
  const destination = screen.getByTestId(openRules ? 'node-detail-header-card' : 'chat-header-title');
  await destination.waitFor();
  ck(id + (openRules ? ' 进入对应节点详情' : ' 进入对应会话'), (await destination.innerText()).includes('知识库-存量节点'));
  await context.close();
}

const missing = await browser.newPage({ locale: TEST_LOCALE, viewport: { width: 390, height: 844 } });
missing.on('pageerror', e => pageErrors.push(String(e)));
await missing.addInitScript(initScript, { theme: 'light' });
await missing.addInitScript(fixture, { basic: true });
await missing.goto(web.url);
const unknown = missing.getByLabel('查看 知识库-存量节点 的名片').first();
await unknown.waitFor();
await missing.evaluate(() => {
  const route = window.__routeOverride;
  window.__routeOverride = url => url.pathname.endsWith('/profile-card') ? { alias: '知识库-存量节点' } : route(url);
});
await unknown.click();
const empty = missing.getByTestId('profile-card-popover');
await empty.getByText('暂无岗位资料').waitFor();
ck('资料缺失时保留发消息，不误报离线或显示空规则入口',
  await empty.getByTestId('profile-card-message-btn').isVisible()
  && !(await empty.getByTestId('profile-card-status-dot').count())
  && !(await empty.getByTestId('profile-card-status-pill').count())
  && !(await empty.getByTestId('profile-card-rules-btn').count()));
await missing.close();

ck('16. 全程 0 pageerror', pageErrors.length === 0, JSON.stringify(pageErrors));

await ctx.close();
await browser.close();
web.close?.();
console.log(`profile-card-feishu-6140: ${checks}/${checks} checks passed (PNGs in ${OUT})`);
process.exit(0);
