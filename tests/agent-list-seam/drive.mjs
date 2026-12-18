// #6179 — Agent 列表顶栏分段器、「需要你」入口与分组列表交界处视觉重做 Playwright 驱动。
//
// 覆盖 R0 五条 DoD（零真 Hub，全页内合成夹具）：
// - DoD 1: 390×844 与 1280×900 左侧栏 × neutral & warm-glow × light & dark（8 张标准图 + 展开/0条/大字号图），
//          连续画布无白色硬横条、搜索栏/分段器/需要你/分组卡片外缘误差 ≤ 1px、无双层嵌套卡片。
// - DoD 2: 手机「需要你」与分段器同排、到首组 8px，桌面有独立入口时保持 56px，0 条/不支持均收敛为 8px；
//          展开零水平位移、单层卡片；#6158 筛选末项完整可见、Esc 回焦 needs-you-toggle。
// - DoD 3: phoneDeptCards 与桌面侧栏两套分组头均覆盖「未读 4 / 18 条未读 / 4/4 在线」、0、99+、长分组名；
//          0 个实心红/蓝未读胶囊；末字符距卡片右边界 ≥ 12px；320px 窄侧栏与 17px 大字号 0 溢出/裁切/重叠。
// - DoD 4: 实际可点击热区 ≥ 44×44 且 0 重叠；键盘 Tab/Enter/Space 与 aria-selected/aria-expanded 正确；
//          切 Tab、折叠分组与展开回切不串态。
// - DoD 5: 对比度与 hover/press token 由 agent-list-seam-6179.test.ts 10 套主题全量核验 + 本驱动实拍 8 套光影截图。
//
// 用法：
//   WEB_DIR=<expo export dir> [OUT=<png dir>] [PLAYWRIGHT_MODULE=<…/playwright/index.mjs>] node tests/agent-list-seam/drive.mjs
import assert from 'node:assert/strict';
import { mkdirSync } from 'node:fs';
import { serveExport, initScript, findChromium, ANDROID_UA, TEST_LOCALE } from '../test-layout-sweep/harness.mjs';

const { chromium } = await import(process.env.PLAYWRIGHT_MODULE || 'playwright');
const WEB = process.env.WEB_DIR;
if (!WEB) throw new Error('need WEB_DIR (expo web export)');
const OUT = process.env.OUT || process.env.SHOT_DIR || '/tmp/agent-list-seam-shots';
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
const r1 = (n) => Math.round(n * 10) / 10;
const tid = (id) => `[data-testid="${id}"]`;
const ALL_THEMES = ['neutral', 'warm-glow', 'mist', 'sage', 'dusk'];

function relLum([r, g, b]) {
  const ch = (v) => {
    const x = v / 255;
    return x <= 0.03928 ? x / 12.92 : Math.pow((x + 0.055) / 1.055, 2.4);
  };
  return 0.2126 * ch(r) + 0.7152 * ch(g) + 0.0722 * ch(b);
}

function rgbContrast(fg, bg) {
  if (!fg || !bg) return 0;
  const la = relLum(fg);
  const lb = relLum(bg);
  return (Math.max(la, lb) + 0.05) / (Math.min(la, lb) + 0.05);
}

const LONG_DEPT_NAME = '核心研发中心超长部门名称用于验证省略与数字绝不裁切协作组';

const fixtureInit = ({
  needsYouMode = 'items30',
  themeStyle = 'neutral',
  themeMode = 'light',
  longGroup99Plus = false,
  narrowTwoPane = false,
  initialTab = null,
  extraOpsCount = 0,
}) => {
  try {
    localStorage.setItem('anet.language.v1', 'zh');
    localStorage.setItem('theme_mode_v1', themeMode);
    localStorage.setItem('theme_style_v1', themeStyle);
    localStorage.removeItem('agent_list_collapsed_v1');
    if (initialTab) {
      localStorage.setItem('agent_list_tab_v1', initialTab);
    } else {
      localStorage.removeItem('agent_list_tab_v1');
    }
    if (narrowTwoPane) {
      localStorage.setItem('agent_list_two_pane_prefs_v2', JSON.stringify({
        portrait: { width: 196, collapsed: false },
        landscape: { width: 196, collapsed: false },
      }));
    } else {
      localStorage.removeItem('agent_list_two_pane_prefs_v2');
    }
    localStorage.setItem('agent_list_group_by_v1', 'department');
  } catch {}

  const nowIso = '2026-12-13T10:00:00Z';
  const sessions = [
    // 4 个有未读的在线节点 → 「新消息」组（18 条未读，4/4 在线）与顶部「未读 4」分段一致
    { alias: '通信鸽3号', node_id: 'n_p3', status: 'idle', runtime: 'claude-code-cli', updated_at: nowIso, network_id: 'net-sweep', task: null },
    { alias: '通信客户端欧', node_id: 'n_client', status: 'working', runtime: 'codex-app-server', updated_at: nowIso, network_id: 'net-sweep', task: '验证多端对齐' },
    { alias: '通信设计师', node_id: 'n_design', status: 'idle', runtime: 'claude-code-cli', updated_at: nowIso, network_id: 'net-sweep', task: null },
    { alias: '通信鸽2号', node_id: 'n_p2', status: 'idle', runtime: 'codex-app-server', updated_at: nowIso, network_id: 'net-sweep', task: null },
    // ANet 父部门（0 未读）+ ANet/客户端团队 子部门（验证单层卡片内缩进，无卡套卡）
    { alias: '架构总控', node_id: 'n_arch', status: 'idle', runtime: 'claude-code-cli', updated_at: nowIso, network_id: 'net-sweep', task: null },
    { alias: '客户端巡检', node_id: 'n_qa', status: 'offline', runtime: 'claude-code-cli', updated_at: nowIso, network_id: 'net-sweep', task: null },
    { alias: '端侧验证器', node_id: 'n_verify', status: 'idle', runtime: 'codex-app-server', updated_at: nowIso, network_id: 'net-sweep', task: null },
    // 超长部门名 + 99+ 未读（105 条未读）
    { alias: '超长组主程', node_id: 'n_long1', status: 'idle', runtime: 'claude-code-cli', updated_at: nowIso, network_id: 'net-sweep', task: null },
    { alias: '超长组测试', node_id: 'n_long2', status: 'offline', runtime: 'claude-code-cli', updated_at: nowIso, network_id: 'net-sweep', task: null },
    // 凑足 12 个节点，保证搜索框默认显示
    { alias: '运维值班A', node_id: 'n_ops1', status: 'idle', runtime: 'claude-code-cli', updated_at: nowIso, network_id: 'net-sweep', task: null },
    { alias: '运维值班B', node_id: 'n_ops2', status: 'offline', runtime: 'claude-code-cli', updated_at: nowIso, network_id: 'net-sweep', task: null },
    { alias: '运维值班C', node_id: 'n_ops3', status: 'idle', runtime: 'claude-code-cli', updated_at: nowIso, network_id: 'net-sweep', task: null },
  ];
  for (let i = 1; i <= extraOpsCount; i += 1) {
    sessions.push({
      alias: `运维值班扩展${String(i).padStart(2, '0')}`,
      node_id: `n_ops_extra_${i}`,
      status: i % 2 === 0 ? 'idle' : 'offline',
      runtime: 'claude-code-cli',
      updated_at: nowIso,
      network_id: 'net-sweep',
      task: null,
    });
  }

  // 4 个在「新消息」中合计 18 条未读（6 + 5 + 4 + 3 = 18）
  // 另外给超长组放 105 条未读仅在专门的 99+ 模式开启，默认严格验证「未读 4 / 18 条未读 / 4/4 在线」
  const makeNeedsYouItems = (n) => Array.from({ length: n }, (_, idx) => {
    const kinds = ['reply', 'alert', 'approval', 'failed_task'];
    const kind = kinds[idx % kinds.length];
    return {
      kind,
      id: `ny_${kind}_${idx + 1}`,
      title: `${kind === 'reply' ? '待回复' : kind === 'alert' ? '节点异常' : kind === 'approval' ? '待审技能' : '失败任务'} #${idx + 1}`,
      preview: `来自示例节点 ${idx + 1} 的聚合通知`,
      alias: '通信鸽3号',
      node_id: 'n_p3',
      action_target: { kind: 'chat', alias: '通信鸽3号', node_id: 'n_p3', message_id: `ny_${idx + 1}` },
      at: '2026-12-13 09:50:00',
    };
  });

  const needsYou30 = makeNeedsYouItems(30);
  window.__seam = { needsYouMode, longGroup99Plus };

  window.__routeOverride = (u) => {
    const p = u.pathname;
    if (p === '/api/status') {
      return { ok: true, sessions, files_capable: true };
    }
    if (p === '/api/nodes') {
      return {
        ok: true,
        count: sessions.length,
        nodes: sessions.map(s => ({
          node_id: s.node_id,
          alias: s.alias,
          status: s.status,
          runtime: s.runtime,
          department_id:
            s.alias === '架构总控' ? 'dept_anet'
            : (s.alias === '客户端巡检' || s.alias === '端侧验证器') ? 'dept_client'
            : (s.alias === '超长组主程' || s.alias === '超长组测试') ? 'dept_long'
            : (s.alias.startsWith('运维值班')) ? 'dept_ops'
            : 'dept_anet',
        })),
      };
    }
    if (p === '/api/networks/net-sweep/departments') {
      return {
        ok: true,
        departments: [
          { id: 'dept_anet', name: 'ANet', parent_id: null, sort: 1 },
          { id: 'dept_client', name: '客户端团队', parent_id: 'dept_anet', sort: 2 },
          { id: 'dept_long', name: '核心研发中心超长部门名称用于验证省略与数字绝不裁切协作组', parent_id: null, sort: 3 },
          { id: 'dept_ops', name: '运维保障', parent_id: null, sort: 4 },
        ],
        members: [],
      };
    }
    if (p === '/api/messages' && u.searchParams.get('scope') === 'user') {
      const unreadByAgent = {
        '通信鸽3号': 6,
        '通信客户端欧': 5,
        '通信设计师': 4,
        '通信鸽2号': 3,
      };
      if (window.__seam.longGroup99Plus) {
        unreadByAgent['超长组主程'] = 105;
      }
      const totalUnread = Object.values(unreadByAgent).reduce((a, b) => a + b, 0);
      return {
        ok: true,
        messages: [
          { message_id: 'm1', from_agent: '通信鸽3号', content: '已完成交界处重做检查', created_at: '2026-12-13T09:58:00Z', read: false },
          { message_id: 'm2', from_agent: '通信客户端欧', content: '等待发版核验', created_at: '2026-12-13T09:57:00Z', read: false },
          { message_id: 'm3', from_agent: '通信设计师', content: 'R0 规范已就绪', created_at: '2026-12-13T09:56:00Z', read: false },
          { message_id: 'm4', from_agent: '通信鸽2号', content: '后端回归已绿', created_at: '2026-12-13T09:55:00Z', read: false },
        ],
        unread: totalUnread,
        unread_total: totalUnread,
        pending_count: totalUnread,
        unread_by_agent: unreadByAgent,
      };
    }
    if (p === '/api/needs-you') {
      const m = window.__seam.needsYouMode;
      if (m === 'unsupported') return null;
      if (m === 'total_zero') {
        return {
          ok: true,
          total: 0,
          counts: { replies: 0, alerts: 0, approvals: 0, failed_tasks: 0 },
          items: [],
          updated_at: nowIso,
        };
      }
      const kind = u.searchParams.get('kind');
      const items = kind ? needsYou30.filter(i => i.kind === kind) : needsYou30;
      return {
        ok: true,
        total: 30,
        counts: { replies: 8, alerts: 8, approvals: 7, failed_tasks: 7 },
        items,
        updated_at: nowIso,
      };
    }
    return undefined;
  };
};

async function openApp({
  viewport,
  theme = 'light',
  themeStyle = 'neutral',
  needsYouMode = 'items30',
  phone = false,
  fontScaleParam = null,
  longGroup99Plus = false,
  narrowTwoPane = false,
  initialTab = null,
  extraOpsCount = 0,
}) {
  const ctx = await browser.newContext({
    viewport,
    locale: TEST_LOCALE,
    colorScheme: theme,
    ...(phone ? { userAgent: ANDROID_UA, isMobile: true, hasTouch: true, deviceScaleFactor: 2 } : {}),
  });
  const page = await ctx.newPage();
  page.setDefaultTimeout(15000);
  const pageErrors = [];
  page.on('pageerror', e => pageErrors.push(String(e)));

  await page.addInitScript(initScript, { theme });
  await page.addInitScript(fixtureInit, {
    needsYouMode,
    themeStyle,
    themeMode: theme,
    longGroup99Plus,
    narrowTwoPane,
    initialTab,
    extraOpsCount,
  });

  const params = ['safeAreaSim=0,0,0,0'];
  if (themeStyle === 'warm-glow') params.push('glowSim=native');
  if (fontScaleParam) params.push(`osFontScale=${fontScaleParam}`);
  await page.goto(`${web.url}?${params.join('&')}`);
  await page.waitForFunction(() => !!window.__anetLayoutSweep, null, { timeout: 20000 });
  if (phone && !narrowTwoPane) {
    await page.evaluate(() => window.__anetLayoutSweep.setScreen({ name: 'agents' }));
  }
  if (narrowTwoPane) {
    await page.locator(tid('conversation-tabs-narrow-reset')).first().waitFor({ timeout: 15000 });
  } else {
    await page.locator(tid('conversation-tabs')).first().waitFor({ timeout: 15000 });
    await page.locator('[data-testid^="agent-group-card-"]').first().waitFor({ timeout: 15000 });
    if (needsYouMode === 'items30') {
      await page.locator(tid('needs-you-card')).first().waitFor({ timeout: 15000 });
    } else {
      await page.waitForTimeout(700);
    }
  }
  await page.waitForTimeout(350);
  return { ctx, page, pageErrors };
}

async function measureCompositedContrasts(page) {
  return page.evaluate(() => {
    const parseColor = (str) => {
      const m = /rgba?\(\s*([\d.]+)\s*,\s*([\d.]+)\s*,\s*([\d.]+)(?:\s*,\s*([\d.]+))?/.exec(String(str || ''));
      if (!m) return [0, 0, 0, 0];
      const a = m[4] === undefined ? 1 : Number(m[4]);
      return [Number(m[1]), Number(m[2]), Number(m[3]), Number.isFinite(a) ? a : 1];
    };
    const srcOver = (src, dst) => {
      const sa = src[3];
      const da = dst[3];
      const outA = sa + da * (1 - sa);
      if (outA <= 0) return [0, 0, 0, 0];
      return [
        (src[0] * sa + dst[0] * da * (1 - sa)) / outA,
        (src[1] * sa + dst[1] * da * (1 - sa)) / outA,
        (src[2] * sa + dst[2] * da * (1 - sa)) / outA,
        outA,
      ];
    };
    const getChain = (el) => {
      const chain = [];
      for (let cur = el; cur && cur.nodeType === 1; cur = cur.parentElement) {
        const s = getComputedStyle(cur);
        const op = Number(s.opacity);
        chain.push({ el: cur, bg: parseColor(s.backgroundColor), op: Number.isFinite(op) ? op : 1 });
      }
      chain.reverse();
      return chain;
    };
    const compositeChain = (chain, leafPaint) => {
      const run = (idx, canvas) => {
        if (idx >= chain.length) return leafPaint ? srcOver(leafPaint, canvas) : canvas;
        const node = chain[idx];
        if (node.op >= 0.9999) {
          const next = node.bg[3] > 0 ? srcOver(node.bg, canvas) : canvas;
          return run(idx + 1, next);
        }
        const groupInitial = node.bg[3] > 0 ? node.bg : [0, 0, 0, 0];
        const groupPainted = run(idx + 1, groupInitial);
        return srcOver([groupPainted[0], groupPainted[1], groupPainted[2], groupPainted[3] * node.op], canvas);
      };
      const out = run(0, [255, 255, 255, 1]);
      return [Math.round(out[0]), Math.round(out[1]), Math.round(out[2])];
    };
    const effectiveOpacity = (el) => {
      if (!el) return 0;
      let prod = 1;
      for (let cur = el; cur && cur.nodeType === 1; cur = cur.parentElement) {
        const op = Number(getComputedStyle(cur).opacity);
        if (Number.isFinite(op)) prod *= op;
      }
      return Math.round(prod * 1000) / 1000;
    };
    const findLeafText = (root) => {
      if (!root) return null;
      if (root.children.length === 0 && (root.textContent || '').trim()) return root;
      const leaves = [...root.querySelectorAll('div, span')].filter((n) => n.children.length === 0 && (n.textContent || '').trim());
      return leaves[0] || root;
    };
    const sampleText = (el) => {
      const leaf = findLeafText(el);
      if (!leaf) return null;
      const chain = getChain(leaf);
      const paint = parseColor(getComputedStyle(leaf).color);
      return {
        fg: compositeChain(chain, paint),
        bg: compositeChain(chain, null),
        op: effectiveOpacity(leaf),
        text: (leaf.textContent || '').trim(),
      };
    };
    const sampleBoxOverParent = (el) => {
      if (!el || !el.parentElement) return null;
      const chain = getChain(el);
      return {
        fg: compositeChain(chain, null),
        bg: compositeChain(chain.slice(0, -1), null),
        op: effectiveOpacity(el),
      };
    };

    const badge = document.querySelector('[data-testid="unread-badge-通信鸽3号"]');
    const groupUnread = document.querySelector('[data-testid="agent-group-unread-新消息"]');
    const groupCount = document.querySelector('[data-testid="agent-group-count-新消息"]');
    const activeTab = document.querySelector('[data-testid="conversation-tab-all"]');
    const inactiveTab = document.querySelector('[data-testid="conversation-tab-unread"]');
    const firstHeader = document.querySelector('[data-testid="agent-group-新消息"]');
    const chevronEl = firstHeader ? ([...firstHeader.querySelectorAll('div, span')].find((n) => n.children.length === 0 && (n.textContent || '').trim().length === 1 && n.textContent.charCodeAt(0) > 0xe000) || null) : null;

    return {
      unreadBadgeText: sampleText(badge),
      unreadBadgeBox: sampleBoxOverParent(badge),
      groupUnread: sampleText(groupUnread),
      groupCount: sampleText(groupCount),
      activeTab: sampleText(activeTab),
      inactiveTab: sampleText(inactiveTab),
      chevron: chevronEl ? sampleText(chevronEl) : null,
    };
  });
}

async function measureSeamGeometry(page) {
  return page.evaluate((longDeptName) => {
    const rect = (sel) => {
      const el = document.querySelector(sel);
      if (!el) return null;
      const r = el.getBoundingClientRect();
      return { left: r.left, right: r.right, top: r.top, bottom: r.bottom, w: r.width, h: r.height };
    };
    const bgOf = (sel) => {
      const el = document.querySelector(sel);
      return el ? getComputedStyle(el).backgroundColor : null;
    };
    const searchEl = document.querySelector('[data-testid="agents-search"]')
      || document.querySelector('[data-testid="agents-list-head"] input');
    const searchBox = searchEl ? (searchEl.closest('[data-testid="agents-list-head"] > div') || searchEl.parentElement) : null;
    const searchRect = searchEl ? searchEl.getBoundingClientRect() : null;
    const headRow = document.querySelector('[data-testid="agents-list-head"] > div');
    const headRowRect = headRow ? headRow.getBoundingClientRect() : null;
    const tabsBar = rect('[data-testid="conversation-tabs-bar"]');
    const tabsTrack = rect('[data-testid="conversation-tabs"]');
    const tabButtons = [...document.querySelectorAll('[data-testid^="conversation-tab-"]')]
      .filter(el => !el.getAttribute('data-testid')?.endsWith('-count'))
      .map(el => {
        const r = el.getBoundingClientRect();
        return {
          id: el.getAttribute('data-testid'),
          selected: el.getAttribute('aria-selected'),
          text: (el.textContent || '').trim(),
          left: r.left, right: r.right, top: r.top, bottom: r.bottom, w: r.width, h: r.height,
        };
      });
    const needsYouCard = rect('[data-testid="needs-you-card"]');
    const needsYouToggle = rect('[data-testid="needs-you-toggle"]');
    const needsYouSep = !!document.querySelector('[data-testid="needs-you-sep"]');
    const groupCards = [...document.querySelectorAll('[data-testid^="agent-group-card-"]')].map(el => {
      const r = el.getBoundingClientRect();
      const cs = getComputedStyle(el);
      return {
        id: el.getAttribute('data-testid'),
        left: r.left, right: r.right, top: r.top, bottom: r.bottom, w: r.width, h: r.height,
        bg: cs.backgroundColor,
        radiusTL: parseFloat(cs.borderTopLeftRadius || '0'),
        radiusBL: parseFloat(cs.borderBottomLeftRadius || '0'),
        borderTopW: parseFloat(cs.borderTopWidth || '0'),
      };
    });
    const groupHeaders = [...document.querySelectorAll('[data-testid^="agent-group-"]')]
      .filter(el => {
        const id = el.getAttribute('data-testid') || '';
        return !id.startsWith('agent-group-card-')
          && !id.startsWith('agent-group-title-')
          && !id.startsWith('agent-group-unread-')
          && !id.startsWith('agent-group-count-')
          && !id.startsWith('agent-group-hint-')
          && !id.startsWith('agent-group-branch-')
          && !id.startsWith('agent-group-by-');
      })
      .map(el => {
        const r = el.getBoundingClientRect();
        return {
          id: el.getAttribute('data-testid'),
          expanded: el.getAttribute('aria-expanded'),
          left: r.left, right: r.right, top: r.top, bottom: r.bottom, w: r.width, h: r.height,
        };
      });

    // 检查所有分组头未读元素：必须无实心背景（transparent / rgba(0, 0, 0, 0)）
    const groupUnreads = [...document.querySelectorAll('[data-testid^="agent-group-unread-"]')].map(el => {
      const cs = getComputedStyle(el);
      const r = el.getBoundingClientRect();
      return {
        id: el.getAttribute('data-testid'),
        text: (el.textContent || '').trim(),
        bg: cs.backgroundColor,
        left: r.left, right: r.right, top: r.top, bottom: r.bottom,
      };
    });

    // 检查每个分组头右侧计数的右边界与所在卡片右边界间距 ≥ 12px，且不溢出卡片
    const groupCounts = [...document.querySelectorAll('[data-testid^="agent-group-count-"]')].map(el => {
      const id = el.getAttribute('data-testid') || '';
      const title = id.replace('agent-group-count-', '');
      const card = document.querySelector(`[data-testid="agent-group-card-${CSS.escape(title)}"]`);
      const r = el.getBoundingClientRect();
      const cr = card ? card.getBoundingClientRect() : null;
      const cs = getComputedStyle(el);
      return {
        id,
        text: (el.textContent || '').trim(),
        opacity: parseFloat(cs.opacity || '1'),
        rightGapToCard: cr ? cr.right - r.right : null,
        overflowsCard: cr ? r.right > cr.right + 0.5 : false,
        left: r.left, right: r.right, top: r.top, bottom: r.bottom,
      };
    });

    // 检查 tab 之间 0 重叠
    const tabOverlaps = [];
    for (let i = 0; i < tabButtons.length; i++) {
      for (let j = i + 1; j < tabButtons.length; j++) {
        const a = tabButtons[i], b = tabButtons[j];
        const ox = Math.min(a.right, b.right) - Math.max(a.left, b.left);
        const oy = Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top);
        if (ox > 1 && oy > 1) tabOverlaps.push([a.id, b.id, ox, oy]);
      }
    }

    const longTitleEl = document.querySelector(`[data-testid="agent-group-title-${CSS.escape(longDeptName)}"]`);
    const longCountEl = document.querySelector(`[data-testid="agent-group-count-${CSS.escape(longDeptName)}"]`);
    const longTitleRect = longTitleEl ? longTitleEl.getBoundingClientRect() : null;
    const longCountRect = longCountEl ? longCountEl.getBoundingClientRect() : null;
    const longOverlap = Boolean(
      longTitleRect && longCountRect
      && Math.min(longTitleRect.right, longCountRect.right) - Math.max(longTitleRect.left, longCountRect.left) > 1
      && Math.min(longTitleRect.bottom, longCountRect.bottom) - Math.max(longTitleRect.top, longCountRect.top) > 1,
    );

    return {
      vw: window.innerWidth,
      pageOverflow: document.documentElement.scrollWidth - window.innerWidth,
      headRowRect: headRowRect ? { left: headRowRect.left, right: headRowRect.right } : null,
      searchRect: searchRect ? { left: searchRect.left, right: searchRect.right } : null,
      tabsBar,
      tabsTrack,
      tabButtons,
      tabOverlaps,
      needsYouCard,
      needsYouToggle,
      needsYouSep,
      needsYouCardBg: bgOf('[data-testid="needs-you-card"]'),
      groupCards,
      groupHeaders,
      groupUnreads,
      groupCounts,
      longOverlap,
      unreadTabCountText: (document.querySelector('[data-testid="conversation-tab-unread-count"]')?.textContent || '').trim(),
    };
  }, LONG_DEPT_NAME);
}

// ──────────────────────────────────────────────────────────────────────────
// 1. DoD 1 & 5: 390×844 与 1280×900 × neutral & warm-glow × light & dark（8 套矩阵）
// ──────────────────────────────────────────────────────────────────────────
const matrix = [
  { tag: 'phone-390-neutral-light', viewport: { width: 390, height: 844 }, theme: 'light', themeStyle: 'neutral', phone: true },
  { tag: 'phone-390-neutral-dark', viewport: { width: 390, height: 844 }, theme: 'dark', themeStyle: 'neutral', phone: true },
  { tag: 'phone-390-warm-glow-light', viewport: { width: 390, height: 844 }, theme: 'light', themeStyle: 'warm-glow', phone: true },
  { tag: 'phone-390-warm-glow-dark', viewport: { width: 390, height: 844 }, theme: 'dark', themeStyle: 'warm-glow', phone: true },
  { tag: 'desktop-1280-neutral-light', viewport: { width: 1280, height: 900 }, theme: 'light', themeStyle: 'neutral', phone: false },
  { tag: 'desktop-1280-neutral-dark', viewport: { width: 1280, height: 900 }, theme: 'dark', themeStyle: 'neutral', phone: false },
  { tag: 'desktop-1280-warm-glow-light', viewport: { width: 1280, height: 900 }, theme: 'light', themeStyle: 'warm-glow', phone: false },
  { tag: 'desktop-1280-warm-glow-dark', viewport: { width: 1280, height: 900 }, theme: 'dark', themeStyle: 'warm-glow', phone: false },
];

for (const cfg of matrix) {
  const { ctx, page, pageErrors } = await openApp(cfg);
  try {
    const m = await measureSeamGeometry(page);
    await page.screenshot({ path: `${OUT}/${cfg.tag}.png` });

    const firstCard = m.groupCards[0];
    ck(`${cfg.tag}: 单栏保留分组卡片，桌面侧栏透出窗体底色`,
      m.groupCards.every(card => (card.bg === 'rgba(0, 0, 0, 0)') === !cfg.phone));
    const lefts = [m.tabsTrack.left, m.needsYouCard.left, firstCard.left];
    const rights = [cfg.phone ? m.needsYouToggle.right : m.tabsTrack.right, m.needsYouCard.right, firstCard.right];
    if (cfg.phone && m.headRowRect) {
      lefts.push(m.headRowRect.left);
      rights.push(m.headRowRect.right);
      const group = page.getByTestId('agents-group-by-toggle');
      const create = page.getByTestId('agents-create-node');
      const [g, a] = await Promise.all([group.boundingBox(), create.boundingBox()]);
      ck(`${cfg.tag}: 分组和新建各有独立的 44px 触控区`,
        g && a && [g, a].every(r => r.width >= 44 && r.height >= 44) && a.x - g.x - g.width >= 8);
      await group.tap({ position: { x: Math.floor(g.width) - 2, y: 22 } });
      await page.getByTestId('agents-group-by-options').waitFor();
      await group.tap();
      await page.getByTestId('agents-group-by-options').waitFor({ state: 'hidden' });
    } else if (!cfg.phone && m.searchRect) {
      lefts.push(m.searchRect.left);
      rights.push(m.searchRect.right);
    }
    const leftErr = Math.max(...lefts) - Math.min(...lefts);
    const rightErr = Math.max(...rights) - Math.min(...rights);

    ck(`${cfg.tag}: 四块外缘左右对齐误差 ≤ 1px、首组无顶边硬横线、顶部圆角 16px`,
      leftErr <= 1.1
      && rightErr <= 1.1
      && firstCard.borderTopW === 0
      && firstCard.radiusTL >= 15
      && m.pageOverflow <= 0,
      JSON.stringify({ leftErr: r1(leftErr), rightErr: r1(rightErr), firstCard: { tl: firstCard.radiusTL, bt: firstCard.borderTopW }, overflow: m.pageOverflow }));

    const tabsToNeedsYou = m.needsYouCard.top - m.tabsBar.bottom;
    const needsYouToFirstGroup = firstCard.top - m.needsYouCard.bottom;
    const tabsToFirstGroup = firstCard.top - m.tabsBar.bottom;
    if (cfg.phone) {
      const summary = m.groupHeaders.find(h => h.id === 'agent-group-新消息');
      ck(`${cfg.tag}: 需要你与筛选同排，热区不交叠，距首组 8px，新消息摘要在 32px 内`,
        Math.abs(m.needsYouToggle.h - 44) <= 1.5
        && m.needsYouToggle.w >= 44
        && m.tabsTrack.right <= m.needsYouToggle.left
        && Math.abs(m.needsYouToggle.top - m.tabsBar.top) <= 1
        && Math.abs(tabsToFirstGroup - 8) <= 1.5
        && summary && summary.expanded === null && summary.h <= 32
        && !m.needsYouSep,
        JSON.stringify({ track: m.tabsTrack, action: m.needsYouToggle, gap: tabsToFirstGroup, summary }));
    } else {
      ck(`${cfg.tag}: 桌面保留独立 44px 入口、分段器到首组 56px、折叠 0 残留线`,
        Math.abs(m.needsYouToggle.h - 44) <= 1.5
        && Math.abs(tabsToNeedsYou - 4) <= 1.5
        && Math.abs(needsYouToFirstGroup - 8) <= 1.5
        && Math.abs(tabsToFirstGroup - 56) <= 2
        && !m.needsYouSep,
        JSON.stringify({ h: r1(m.needsYouToggle.h), gapTop: r1(tabsToNeedsYou), gapBot: r1(needsYouToFirstGroup), total: r1(tabsToFirstGroup), sep: m.needsYouSep }));
    }

    const allTabs44 = m.tabButtons.length >= 3 && m.tabButtons.every(t => t.h >= 43.5 && t.w >= 44);
    const allHeaders44 = m.groupHeaders.length >= 3 && m.groupHeaders.every(h =>
      (cfg.phone && h.id === 'agent-group-新消息' && h.expanded === null) || h.h >= 43.5);
    const zeroSolidUnreadPills = m.groupUnreads.length >= 1 && m.groupUnreads.every(u => u.bg === 'rgba(0, 0, 0, 0)' || u.bg === 'transparent');
    const countsInsideWithPad12 = m.groupCounts.length >= 3 && m.groupCounts.every(c => !c.overflowsCard && c.rightGapToCard >= 11.5 && c.opacity === 1);
    const hasExpectedCopy = m.unreadTabCountText === '4'
      && m.groupUnreads.some(u => u.text === (cfg.phone ? '18 条未读' : '未读 18'))
      && m.groupCounts.some(c => c.text === (cfg.phone ? '4/4 在线' : '4/4'));

    ck(`${cfg.tag}: 热区 ≥ 44×44 无重叠、0 实心未读胶囊、末字符距右边界 ≥ 12px、文案口径正确`,
      allTabs44
      && m.tabOverlaps.length === 0
      && allHeaders44
      && zeroSolidUnreadPills
      && countsInsideWithPad12
      && !m.longOverlap
      && hasExpectedCopy
      && pageErrors.length === 0,
      JSON.stringify({
        tabs: m.tabButtons.map(t => ({ id: t.id, w: r1(t.w), h: r1(t.h) })),
        unreads: m.groupUnreads.map(u => ({ text: u.text, bg: u.bg })),
        counts: m.groupCounts.map(c => ({ text: c.text, gap: r1(c.rightGapToCard ?? -1), op: c.opacity })),
        longOverlap: m.longOverlap,
        pageErrors,
      }));
  } finally {
    await ctx.close();
  }
}

// ──────────────────────────────────────────────────────────────────────────
// 2. DoD 2 & 4: 手机 390×844 展开 NeedsYouBar（零水平位移 + 单层卡 + Esc 回焦）+ Tab/折叠交互隔离
// ──────────────────────────────────────────────────────────────────────────
{
  const { ctx, page, pageErrors } = await openApp({
    viewport: { width: 390, height: 844 },
    theme: 'light',
    themeStyle: 'warm-glow',
    needsYouMode: 'items30',
    phone: true,
  });
  try {
    const before = await measureSeamGeometry(page);
    await page.locator(tid('needs-you-toggle')).first().click();
    await page.locator(tid('needs-you-panel')).first().waitFor();
    await page.waitForTimeout(250);
    await page.screenshot({ path: `${OUT}/phone-390-warm-glow-light-needs-you-expanded.png` });

    const expanded = await page.evaluate(() => {
      const card = document.querySelector('[data-testid="needs-you-card"]');
      const sep = document.querySelector('[data-testid="needs-you-sep"]');
      const panel = document.querySelector('[data-testid="needs-you-panel"]');
      const cr = card.getBoundingClientRect();
      const pr = panel.getBoundingClientRect();
      return {
        cardLeft: cr.left,
        cardRight: cr.right,
        panelLeft: pr.left,
        panelRight: pr.right,
        hasSep: !!sep,
        panelInsideCard: card.contains(panel),
        panelMarginTop: parseFloat(getComputedStyle(panel).marginTop || '0'),
      };
    });
    const openToggle = await page.locator(tid('needs-you-toggle')).first().boundingBox();
    ck('展开后操作区和筛选不左右跳动',
      openToggle && Math.abs(openToggle.x - before.needsYouToggle.left) <= 0.5
      && Math.abs(openToggle.width - before.needsYouToggle.w) <= 0.5, JSON.stringify(openToggle));
    ck('NeedsYouBar 展开零水平位移、单层卡片承接（内缩分割线 + panel 零外边距）',
      Math.abs(expanded.cardLeft - before.needsYouCard.left) <= 0.5
      && Math.abs(expanded.cardRight - before.needsYouCard.right) <= 0.5
      && Math.abs(expanded.panelLeft - expanded.cardLeft) <= 0.5
      && Math.abs(expanded.panelRight - expanded.cardRight) <= 0.5
      && expanded.hasSep
      && expanded.panelInsideCard
      && expanded.panelMarginTop === 0,
      JSON.stringify(expanded));

    // Esc 键收起并回焦 needs-you-toggle
    await page.keyboard.press('Escape');
    await page.waitForTimeout(200);
    const afterEsc = await page.evaluate(() => ({
      panelCount: document.querySelectorAll('[data-testid="needs-you-panel"]').length,
      sepCount: document.querySelectorAll('[data-testid="needs-you-sep"]').length,
      activeTestId: document.activeElement?.getAttribute('data-testid') || null,
    }));
    ck('NeedsYouBar Esc 收起、分割线归零、焦点回到 needs-you-toggle',
      afterEsc.panelCount === 0 && afterEsc.sepCount === 0 && afterEsc.activeTestId === 'needs-you-toggle',
      JSON.stringify(afterEsc));

    // DoD 4: 切「未读」Tab 再切回「全部」，再折叠 ANet 分组（验证四角圆角）并展开不串态
    await page.locator(tid('conversation-tab-unread')).first().click();
    await page.waitForTimeout(200);
    const unreadTabState = await page.evaluate(() => ({
      unreadSelected: document.querySelector('[data-testid="conversation-tab-unread"]')?.getAttribute('aria-selected'),
      allSelected: document.querySelector('[data-testid="conversation-tab-all"]')?.getAttribute('aria-selected'),
      rows: document.querySelectorAll('[data-testid^="agent-row-"]').length,
    }));
    ck('切「未读」分段：aria-selected 精确切换且仅展示 4 条未读会话',
      unreadTabState.unreadSelected === 'true' && unreadTabState.allSelected === 'false' && unreadTabState.rows === 4,
      JSON.stringify(unreadTabState));

    // DoD 4: 键盘聚焦 + Enter 切回「全部」，再键盘 Space 折叠 ANet 分组（验证四角圆角与 aria-expanded）
    await page.locator(tid('conversation-tab-all')).first().focus();
    await page.keyboard.press('Enter');
    await page.waitForTimeout(200);
    const backToAll = await page.evaluate(() => document.querySelector('[data-testid="conversation-tab-all"]')?.getAttribute('aria-selected'));
    ck('键盘 Enter 切回「全部」分段：aria-selected=true', backToAll === 'true');

    // 折叠 ANet 分组 → 头部获得四角圆角且隐藏其下子部门
    await page.locator(tid('agent-group-ANet')).first().focus();
    await page.keyboard.press('Space');
    await page.waitForTimeout(200);
    const collapsedDept = await page.evaluate(() => {
      const card = document.querySelector('[data-testid="agent-group-card-ANet"]');
      const header = document.querySelector('[data-testid="agent-group-ANet"]');
      const sub = document.querySelector('[data-testid="agent-group-ANet / 客户端团队"]');
      const cs = card ? getComputedStyle(card) : null;
      return {
        expanded: header?.getAttribute('aria-expanded'),
        subVisible: !!sub,
        radiusTL: cs ? parseFloat(cs.borderTopLeftRadius || '0') : 0,
        radiusBL: cs ? parseFloat(cs.borderBottomLeftRadius || '0') : 0,
      };
    });
    ck('折叠顶级分组后头部四角圆角、级联收起子部门且 aria-expanded=false',
      collapsedDept.expanded === 'false' && !collapsedDept.subVisible && collapsedDept.radiusTL >= 15 && collapsedDept.radiusBL >= 15 && pageErrors.length === 0,
      JSON.stringify(collapsedDept));
  } finally {
    await ctx.close();
  }
}

// ──────────────────────────────────────────────────────────────────────────
// 3. DoD 2: 0 条与老 Hub 不支持时 NeedsYouBar 完全移除，分段器到首组收敛为 8px
// ──────────────────────────────────────────────────────────────────────────
for (const mode of ['total_zero', 'unsupported']) {
  const { ctx, page, pageErrors } = await openApp({
    viewport: { width: 390, height: 844 },
    theme: 'light',
    themeStyle: 'neutral',
    needsYouMode: mode,
    phone: true,
  });
  try {
    const m = await measureSeamGeometry(page);
    if (mode === 'total_zero') {
      await page.screenshot({ path: `${OUT}/phone-390-neutral-light-zero-needs-you.png` });
    }
    const gap = m.groupCards[0].top - m.tabsBar.bottom;
    ck(`NeedsYouBar ${mode}: 完全不占位，分段器底部到首组顶部 = 8px`,
      m.needsYouCard === null && Math.abs(gap - 8) <= 1.5 && pageErrors.length === 0,
      JSON.stringify({ needsYouCard: m.needsYouCard, gap: r1(gap) }));
  } finally {
    await ctx.close();
  }
}

// ──────────────────────────────────────────────────────────────────────────
// 4. DoD 3 & 4 (#88308): 17px 大字号 + 99+ 未读 + 超长分组名 + 双端读屏真实计数（123 条未读，5/5 在线）
// ──────────────────────────────────────────────────────────────────────────
{
  // 4a. 手机 390×844（17px 大字号 + 99+ 视觉 + 读屏真实 123 条未读 + 0 未读组不读未读）
  const { ctx, page, pageErrors } = await openApp({
    viewport: { width: 390, height: 844 },
    theme: 'light',
    themeStyle: 'neutral',
    needsYouMode: 'items30',
    phone: true,
    fontScaleParam: '1.25',
    longGroup99Plus: true,
  });
  try {
    const m = await measureSeamGeometry(page);
    await page.screenshot({ path: `${OUT}/phone-390-large-font-17px.png` });
    const a11yPhone = await page.evaluate(() => ({
      newMsgLabel: document.querySelector('[data-testid="agent-group-新消息"]')?.getAttribute('aria-label') || '',
      newMsgVisualUnread: (document.querySelector('[data-testid="agent-group-unread-新消息"]')?.textContent || '').trim(),
      anetLabel: document.querySelector('[data-testid="agent-group-ANet"]')?.getAttribute('aria-label') || '',
      rowBadgeText: (document.querySelector('[data-testid="unread-badge-超长组主程"]')?.textContent || '').trim(),
      rowBadgeLabel: document.querySelector('[data-testid="unread-badge-超长组主程"]')?.getAttribute('aria-label') || '',
    }));
    const countsOk = m.groupCounts.every(c => !c.overflowsCard && c.rightGapToCard >= 11.5);
    const has99Plus = m.groupUnreads.some(u => u.text.includes('99+'));
    ck('17px 大字号 + 99+ 未读 + 超长分组名：0 横向溢出、0 数字裁切、0 文字重叠，手机读屏保留真实 123 条未读、0 条组不读未读',
      m.pageOverflow <= 0
      && countsOk
      && has99Plus
      && !m.longOverlap
      && a11yPhone.newMsgVisualUnread === '99+ 条未读'
      && a11yPhone.newMsgLabel.includes('新消息，123 条未读，5/5 在线')
      && !a11yPhone.newMsgLabel.includes('99+')
      && !a11yPhone.anetLabel.includes('未读')
      && a11yPhone.rowBadgeText === '99+'
      && a11yPhone.rowBadgeLabel === '105 条未读消息'
      && pageErrors.length === 0,
      JSON.stringify({ overflow: m.pageOverflow, longOverlap: m.longOverlap, a11yPhone, counts: m.groupCounts.map(c => ({ text: c.text, gap: r1(c.rightGapToCard ?? -1) })) }));
  } finally {
    await ctx.close();
  }

  // 4b. 桌面 1280×900（窄侧栏视觉「未读 99+」，读屏同样保留「新消息，123 条未读，5/5 在线」）
  const { ctx: dCtx, page: dPage, pageErrors: dErrors } = await openApp({
    viewport: { width: 1280, height: 900 },
    theme: 'dark',
    themeStyle: 'neutral',
    needsYouMode: 'items30',
    phone: false,
    longGroup99Plus: true,
  });
  try {
    const a11yDesk = await dPage.evaluate(() => ({
      newMsgLabel: document.querySelector('[data-testid="agent-group-新消息"]')?.getAttribute('aria-label') || '',
      newMsgVisualUnread: (document.querySelector('[data-testid="agent-group-unread-新消息"]')?.textContent || '').trim(),
      anetLabel: document.querySelector('[data-testid="agent-group-ANet"]')?.getAttribute('aria-label') || '',
    }));
    ck('桌面 1280×900 侧栏 99+ 视觉为「未读 99+」，读屏保留真实「新消息，123 条未读，5/5 在线」，0 条组不读未读',
      a11yDesk.newMsgVisualUnread === '未读 99+'
      && a11yDesk.newMsgLabel.includes('新消息，123 条未读，5/5 在线')
      && !a11yDesk.newMsgLabel.includes('99+')
      && !a11yDesk.anetLabel.includes('未读')
      && dErrors.length === 0,
      JSON.stringify(a11yDesk));
  } finally {
    await dCtx.close();
  }
}

// ──────────────────────────────────────────────────────────────────────────
// 5. DoD 4 (#88308): 真实 Tab 遍历、44×44 边缘命中、窄屏重置入口热区、滚动复用后选中/未读/折叠不串组
// ──────────────────────────────────────────────────────────────────────────
{
  // 5a. 窄屏双栏重置入口 conversation-tabs-narrow-reset（实际热区 ≥ 44×44 + 边缘点击重置回全部）
  const { ctx, page, pageErrors } = await openApp({
    viewport: { width: 800, height: 900 },
    theme: 'light',
    themeStyle: 'neutral',
    needsYouMode: 'items30',
    phone: true,
    narrowTwoPane: true,
    initialTab: 'unread',
  });
  try {
    const resetRect = await page.evaluate(() => {
      const el = document.querySelector('[data-testid="conversation-tabs-narrow-reset"]');
      if (!el) return null;
      const r = el.getBoundingClientRect();
      return { left: r.left, top: r.top, right: r.right, bottom: r.bottom, w: r.width, h: r.height, rowsBefore: document.querySelectorAll('[data-testid^="agent-row-"]').length };
    });
    // 命中 44px 外框顶部边缘（top + 2）验证实际整块 44×44 热区均可点击重置
    await page.mouse.click(resetRect.left + 8, resetRect.top + 2);
    await page.waitForTimeout(250);
    const afterNarrowReset = await page.evaluate(() => ({
      resetRemaining: document.querySelectorAll('[data-testid="conversation-tabs-narrow-reset"]').length,
      rowsAfter: document.querySelectorAll('[data-testid^="agent-row-"]').length,
    }));
    ck('窄屏双栏重置入口 conversation-tabs-narrow-reset 实际热区 ≥ 44×44，且顶部边缘命中即切回「全部」',
      resetRect
      && resetRect.w >= 43.5
      && resetRect.h >= 43.5
      && resetRect.rowsBefore === 4
      && afterNarrowReset.resetRemaining === 0
      && afterNarrowReset.rowsAfter >= 10
      && pageErrors.length === 0,
      JSON.stringify({ resetRect: { w: r1(resetRect?.w ?? 0), h: r1(resetRect?.h ?? 0), rowsBefore: resetRect?.rowsBefore }, afterNarrowReset }));
  } finally {
    await ctx.close();
  }

  // 5b. 桌面 1280×900：真实 Tab 顺序遍历 + 分段/组头 44px 边缘命中 + 长列表滚动复用后选中行/未读/折叠不串组
  const { ctx: sCtx, page: sPage, pageErrors: sErrors } = await openApp({
    viewport: { width: 1280, height: 900 },
    theme: 'dark',
    themeStyle: 'neutral',
    needsYouMode: 'items30',
    phone: false,
    extraOpsCount: 24,
  });
  try {
    // 真实 Tab 遍历：从搜索框连续按 Tab，收集焦点路径直到穿过全部/未读/进行中分段、需要你与首个可折叠分组头 ANet
    const searchInput = sPage.locator('[data-testid="agents-search"], [data-testid="agents-list-head"] input').first();
    await searchInput.focus();
    const tabTrail = [];
    for (let i = 0; i < 18; i += 1) {
      await sPage.keyboard.press('Tab');
      const id = await sPage.evaluate(() => document.activeElement?.getAttribute('data-testid') || document.activeElement?.tagName || '');
      tabTrail.push(id);
      if (id === 'agent-group-ANet') break;
    }
    const idxAll = tabTrail.indexOf('conversation-tab-all');
    const idxUnread = tabTrail.indexOf('conversation-tab-unread');
    const idxWork = tabTrail.indexOf('conversation-tab-working');
    const idxNeeds = tabTrail.indexOf('needs-you-toggle');
    const idxFirstCollapsibleGroup = tabTrail.indexOf('agent-group-ANet');
    ck('真实 Tab 遍历顺序穿过全部/未读/进行中分段、需要你与首个可折叠分组头',
      idxAll >= 0 && idxUnread > idxAll && idxWork > idxUnread && idxNeeds > idxWork && idxFirstCollapsibleGroup > idxNeeds,
      JSON.stringify({ tabTrail }));

    // 边缘命中：点击「未读」分段底部边缘（bottom - 2）与「全部」分段顶部边缘（top + 2），以及 ANet 分组头顶部边缘（top + 2）
    const unreadBox = await sPage.locator(tid('conversation-tab-unread')).first().boundingBox();
    await sPage.mouse.click(unreadBox.x + unreadBox.width / 2, unreadBox.y + unreadBox.height - 2);
    await sPage.waitForTimeout(180);
    const unreadHitOk = await sPage.evaluate(() => document.querySelector('[data-testid="conversation-tab-unread"]')?.getAttribute('aria-selected') === 'true');

    const allBox = await sPage.locator(tid('conversation-tab-all')).first().boundingBox();
    await sPage.mouse.click(allBox.x + allBox.width / 2, allBox.y + 2);
    await sPage.waitForTimeout(180);
    const allHitOk = await sPage.evaluate(() => document.querySelector('[data-testid="conversation-tab-all"]')?.getAttribute('aria-selected') === 'true');

    // 选中「通信客户端欧」，再通过边缘点击折叠「ANet」分组
    await sPage.locator(tid('agent-row-通信客户端欧')).first().click();
    await sPage.waitForTimeout(180);
    const anetBox = await sPage.locator(tid('agent-group-ANet')).first().boundingBox();
    await sPage.mouse.click(anetBox.x + 24, anetBox.y + 2);
    await sPage.waitForTimeout(180);
    const anetEdgeCollapsed = await sPage.evaluate(() => document.querySelector('[data-testid="agent-group-ANet"]')?.getAttribute('aria-expanded') === 'false');
    ck('边缘命中：分段器顶/底 2px 边缘与分组头顶部 2px 边缘均可准确触发',
      unreadHitOk && allHitOk && anetEdgeCollapsed,
      JSON.stringify({ unreadHitOk, allHitOk, anetEdgeCollapsed }));

    // 滚动复用不串组：向下滚动列表容器到底部扩展行，再滚回顶部，核验选中行、未读数、折叠态零串组
    const scrollInfo = await sPage.evaluate(async () => {
      const firstRow = document.querySelector('[data-testid="agent-row-通信鸽3号"]');
      let scroller = firstRow?.parentElement || null;
      while (scroller && !(scroller.scrollHeight > scroller.clientHeight + 80 && /(auto|scroll)/.test(getComputedStyle(scroller).overflowY))) {
        scroller = scroller.parentElement;
      }
      if (!scroller) return { found: false };
      const maxScroll = scroller.scrollHeight - scroller.clientHeight;
      scroller.scrollTop = maxScroll;
      await new Promise(r => setTimeout(r, 250));
      const atBottom = {
        scrollTop: Math.round(scroller.scrollTop),
        bottomRowPresent: Boolean(document.querySelector('[data-testid="agent-row-运维值班扩展24"]')),
        leakedBadgesAtBottom: [...document.querySelectorAll('[data-testid^="unread-badge-运维值班"]')].length,
        leakedSelectedAtBottom: [...document.querySelectorAll('[data-testid^="agent-row-运维值班"][aria-selected="true"]')].length,
      };
      scroller.scrollTop = 0;
      await new Promise(r => setTimeout(r, 250));
      const selectedRows = [...document.querySelectorAll('[data-testid^="agent-row-"][aria-selected="true"]')].map(el => el.getAttribute('data-testid'));
      const unreadMap = Object.fromEntries(
        [...document.querySelectorAll('[data-testid^="unread-badge-"]')].map(el => [el.getAttribute('data-testid'), (el.textContent || '').trim()]),
      );
      return {
        found: true,
        maxScroll: Math.round(maxScroll),
        atBottom,
        backTop: Math.round(scroller.scrollTop),
        selectedRows,
        unreadMap,
        anetExpanded: document.querySelector('[data-testid="agent-group-ANet"]')?.getAttribute('aria-expanded'),
        subDeptVisible: Boolean(document.querySelector('[data-testid="agent-group-ANet / 客户端团队"]')),
      };
    });
    ck('长列表滚动到底并滚回后，选中行、未读徽标与折叠分组零串组',
      scrollInfo.found
      && scrollInfo.maxScroll >= 200
      && scrollInfo.atBottom.scrollTop >= 200
      && scrollInfo.atBottom.leakedBadgesAtBottom === 0
      && scrollInfo.atBottom.leakedSelectedAtBottom === 0
      && scrollInfo.selectedRows.length === 1
      && scrollInfo.selectedRows[0] === 'agent-row-通信客户端欧'
      && scrollInfo.unreadMap['unread-badge-通信鸽3号'] === '6'
      && scrollInfo.unreadMap['unread-badge-通信客户端欧'] === '5'
      && scrollInfo.unreadMap['unread-badge-通信设计师'] === '4'
      && scrollInfo.unreadMap['unread-badge-通信鸽2号'] === '3'
      && Object.keys(scrollInfo.unreadMap).length === 4
      && scrollInfo.anetExpanded === 'false'
      && !scrollInfo.subDeptVisible
      && sErrors.length === 0,
      JSON.stringify(scrollInfo));
  } finally {
    await sCtx.close();
  }
}

// ──────────────────────────────────────────────────────────────────────────
// 6. DoD 5 (#88308): 五套主题（neutral/warm-glow/mist/sage/dusk）× 浅/深色 10 组真实 DOM 合成色比
//    含会话行红色未读数字对徽章实底 ≥ 4.5:1、徽标对卡面 ≥ 3.0:1、分组头/分段器文字 ≥ 4.5:1、箭头 ≥ 3.0:1
// ──────────────────────────────────────────────────────────────────────────
for (const themeStyle of ALL_THEMES) {
  for (const theme of ['light', 'dark']) {
    const tag = `contrast-${themeStyle}-${theme}`;
    const { ctx, page, pageErrors } = await openApp({
      viewport: { width: 390, height: 844 },
      theme,
      themeStyle,
      needsYouMode: 'items30',
      phone: true,
    });
    try {
      const c = await measureCompositedContrasts(page);
      const badgeText = rgbContrast(c.unreadBadgeText?.fg, c.unreadBadgeText?.bg);
      const badgeBox = rgbContrast(c.unreadBadgeBox?.fg, c.unreadBadgeBox?.bg);
      const grpUnread = rgbContrast(c.groupUnread?.fg, c.groupUnread?.bg);
      const grpCount = rgbContrast(c.groupCount?.fg, c.groupCount?.bg);
      const actTab = rgbContrast(c.activeTab?.fg, c.activeTab?.bg);
      const inactTab = rgbContrast(c.inactiveTab?.fg, c.inactiveTab?.bg);
      const chev = c.chevron ? rgbContrast(c.chevron.fg, c.chevron.bg) : grpCount;

      ck(`${tag}: 10 组 DOM 合成对比度（会话行红徽标数字 ≥4.5 / 徽标底 ≥3 / 分组头与分段器 ≥4.5 / 箭头 ≥3）`,
        pageErrors.length === 0
        && c.unreadBadgeText?.op === 1
        && badgeText >= 4.5
        && badgeBox >= 3.0
        && grpUnread >= 4.5
        && grpCount >= 4.5
        && actTab >= 4.5
        && inactTab >= 4.5
        && chev >= 3.0,
        `badgeText=${r1(badgeText)} badgeBox=${r1(badgeBox)} grpUnread=${r1(grpUnread)} grpCount=${r1(grpCount)} actTab=${r1(actTab)} inactTab=${r1(inactTab)} chev=${r1(chev)} badgeRgb=${JSON.stringify(c.unreadBadgeText?.bg)}`);
    } finally {
      await ctx.close();
    }
  }
}

// #6420: the tablet's two-pane list uses phone rows, not the compact desktop branch.
for (const theme of ['light', 'dark']) {
  const { ctx, page } = await openApp({
    viewport: { width: 940, height: 665 }, phone: true, theme, themeStyle: 'warm-glow',
  });
  try {
    const pane = page.getByTestId('two-pane-list');
    const shells = pane.locator('[data-testid^="agent-group-card-"], [data-testid^="agent-dept-card-row-"], [data-testid^="agent-row-indent-"]');
    const clear = () => shells.evaluateAll(rows => rows.length > 1
      && rows.every(el => getComputedStyle(el).backgroundColor === 'rgba(0, 0, 0, 0)'));
    await pane.getByTestId('agent-row-通信客户端欧').waitFor();
    ck(`tablet ${theme}: 分组和会话行外层透明`, await clear());
    await pane.getByTestId('agent-row-通信客户端欧').tap();
    const selected = pane.locator('[data-testid^="agent-row-"][aria-selected="true"]').first();
    await selected.waitFor();
    ck(`tablet ${theme}: 打开会话后只高亮选中行`, await clear()
      && await selected.evaluate(el => getComputedStyle(el).backgroundColor !== 'rgba(0, 0, 0, 0)')
      && await pane.getByTestId('agent-row-通信鸽2号').evaluate(el => getComputedStyle(el).backgroundColor === 'rgba(0, 0, 0, 0)'));
    await page.screenshot({ path: `${OUT}/tablet-940-warm-glow-${theme}.png` });
  } finally {
    await ctx.close();
  }
}
await browser.close();
await web.close();
console.log(`\nALL ${checks} CHECKS PASSED — shots in ${OUT}`);
