// #6158 — 「需要你（NeedsYouBar）」五条 DoD 真 React + Chromium 驱动：
// - DoD 1: 390×844 与 1280×900 下 `49 = 20 + 13 + 10 + 6`：折叠 0 分类胶囊；展开仅 1 行无底色文字筛选 5 项，标题行不重复显示 49；横向溢出 0
// - DoD 2: 首组、末组、放大字号、键盘聚焦切项均 0 半项截断；末项「失败任务 6」完整可读且距右边界 ≥ 12；所有按钮/标签/行 ≥ 44×44 且 0 触控区重叠
// - DoD 3: 默认 30 条含 0 条 failed_task；切「失败任务」发 ?kind=failed_task 返回完整 6 条且可跳转；快速切回「待回复」且迟到乱序响应 0 错类渲染且全局总数仍为 49
// - DoD 4: 老 Hub 6/0 兜底（含「重新加载」「查看全部」且均可用）、loading、错误态+真重试成功、分类归零自动切回全部+polite 播报、总数归零不占位、整接口 404 不占位、0 空白态
// - DoD 5: 5 套主题 × 浅/深色 10 组合对比度由单元测试兜底 + 本驱动实拍 warm-glow 浅/深色（桌面+手机）并记录 Esc 回焦 activeElement 与无障碍属性
//
// 用法：
//   WEB_DIR=<expo export dir> [OUT=<png dir>] [PLAYWRIGHT_MODULE=<…/playwright/index.mjs>] node tests/needs-you-bar/drive.mjs
import assert from 'node:assert/strict';
import { mkdirSync } from 'node:fs';
import { serveExport, initScript, findChromium, ANDROID_UA, TEST_LOCALE } from '../test-layout-sweep/harness.mjs';

const { chromium } = await import(process.env.PLAYWRIGHT_MODULE || 'playwright');
const WEB = process.env.WEB_DIR;
if (!WEB) throw new Error('need WEB_DIR (expo web export)');
const OUT = process.env.OUT || process.env.SHOT_DIR || '/tmp/needs-you-shots';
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

// 页内合成夹具 + Tauri fetch_send 异步延时/故障注入（不改 harness.mjs，零真 Hub）
const fixtureInit = ({ mode = 'new', themeStyle = 'neutral', themeMode = 'light' }) => {
  try {
    localStorage.setItem('anet.language.v1', 'zh');
    localStorage.setItem('theme_mode_v1', themeMode);
    localStorage.setItem('theme_style_v1', themeStyle);
  } catch {}

  const makeItem = (kind, i) => {
    if (kind === 'reply') {
      return {
        kind: 'reply',
        id: `rep_${i}`,
        title: `待回复 ${i}：示例-A 发来新回复`,
        preview: `请确认任务 ${i} 的下一步安排`,
        alias: '示例-A',
        node_id: 'n_sweep_a',
        action_target: { kind: 'chat', alias: '示例-A', node_id: 'n_sweep_a', message_id: `rep_${i}` },
        at: '2026-12-12 09:15:00',
      };
    }
    if (kind === 'alert') {
      return {
        kind: 'alert',
        id: `alt_${i}`,
        title: `节点异常 ${i}：示例-B 需要检查`,
        preview: `运行状态异常（示例 ${i}）`,
        alias: '示例-B',
        node_id: 'n_sweep_b',
        action_target: { kind: 'node', alias: '示例-B', node_id: 'n_sweep_b', reason: 'status' },
        at: '2026-12-12 09:10:00',
      };
    }
    if (kind === 'approval') {
      return {
        kind: 'approval',
        id: `app_${i}`,
        title: `待审技能 ${i}：demo-skill-${i}`,
        preview: `v1.0.${i} 等待管理员审核`,
        alias: '示例-A',
        node_id: null,
        action_target: { kind: 'skill_review', skill_id: `app_${i}`, slug: `demo-skill-${i}`, version: `1.0.${i}` },
        at: '2026-12-12 09:05:00',
      };
    }
    return {
      kind: 'failed_task',
      id: `fail_${i}`,
      title: `失败任务 ${i}：构建流水线失败`,
      preview: `退出码 1（示例失败 #${i}）`,
      alias: '示例-A',
      node_id: 'n_sweep_a',
      action_target: { kind: 'chat', alias: '示例-A', node_id: 'n_sweep_a', task_id: `fail_${i}` },
      at: '2026-12-12 09:00:00',
    };
  };

  // 默认 30 条切片：20 reply + 10 alert，故意包含 0 条 failed_task 与 0 条 approval（精准复现 11753.jpg 切类空白 bug）
  const default30 = [
    ...Array.from({ length: 20 }, (_, i) => makeItem('reply', i + 1)),
    ...Array.from({ length: 10 }, (_, i) => makeItem('alert', i + 1)),
  ];
  const byKind = {
    reply: Array.from({ length: 20 }, (_, i) => makeItem('reply', i + 1)),
    alert: Array.from({ length: 13 }, (_, i) => makeItem('alert', i + 1)),
    approval: Array.from({ length: 10 }, (_, i) => makeItem('approval', i + 1)),
    failed_task: Array.from({ length: 6 }, (_, i) => makeItem('failed_task', i + 1)),
  };
  const counts49 = { replies: 20, alerts: 13, approvals: 10, failed_tasks: 6 };

  window.__ny = {
    mode,
    delays: {},
    failKinds: {},
    requests: [],
  };

  window.__routeOverride = (u) => {
    if (u.pathname !== '/api/needs-you') return undefined;
    const kind = u.searchParams.get('kind');
    const st = window.__ny;
    st.requests.push({ path: u.pathname + u.search, kind, mode: st.mode, at: Date.now() });

    if (st.mode === 'unsupported') return null;
    if (st.mode === 'total_zero') {
      return { ok: true, total: 0, counts: { replies: 0, alerts: 0, approvals: 0, failed_tasks: 0 }, items: [] };
    }
    if (st.mode === 'cleared_failed') {
      const c = { replies: 20, alerts: 13, approvals: 10, failed_tasks: 0 };
      return { ok: true, total: 43, counts: c, items: kind && byKind[kind] ? (kind === 'failed_task' ? [] : byKind[kind]) : default30 };
    }
    if (st.mode === 'old_400' && kind) {
      return { __status: 400, ok: false, error: 'invalid_param' };
    }
    if (st.mode === 'old_ignore') {
      return { ok: true, total: 49, counts: counts49, items: default30 };
    }
    // mode === 'new'
    if (kind && byKind[kind]) {
      return { ok: true, total: 49, counts: counts49, items: byKind[kind] };
    }
    return { ok: true, total: 49, counts: counts49, items: default30 };
  };

  // 包装 harness 的 invoke，仅针对 /api/needs-you?kind=... 注入可控延时与断网故障
  const origInvoke = window.__TAURI_INTERNALS__?.invoke;
  if (origInvoke) {
    const ridUrl = new Map();
    window.__TAURI_INTERNALS__.invoke = async (cmd, args) => {
      if (cmd === 'plugin:http|fetch') {
        const id = await origInvoke(cmd, args);
        ridUrl.set(id, args?.clientConfig?.url || '');
        return id;
      }
      if (cmd === 'plugin:http|fetch_send') {
        const rawUrl = ridUrl.get(args?.rid) || '';
        if (rawUrl.includes('/api/needs-you')) {
          const u = new URL(rawUrl);
          const kind = u.searchParams.get('kind') || 'all';
          const delay = Number(window.__ny?.delays?.[kind] || 0);
          if (delay > 0) await new Promise(r => setTimeout(r, delay));
          if (window.__ny?.failKinds?.[kind]) {
            throw new Error(`stub: kind ${kind} offline`);
          }
        }
      }
      return origInvoke(cmd, args);
    };
  }
};

async function openApp({ viewport, theme = 'light', themeStyle = 'neutral', mode = 'new', phone = false }) {
  const ctx = await browser.newContext({
    viewport,
    locale: TEST_LOCALE,
    colorScheme: theme,
    ...(phone ? { userAgent: ANDROID_UA, isMobile: true, hasTouch: true, deviceScaleFactor: 2 } : {}),
  });
  const page = await ctx.newPage();
  page.setDefaultTimeout(12000);
  const pageErrors = [];
  page.on('pageerror', e => pageErrors.push(String(e)));

  await page.addInitScript(initScript, { theme });
  await page.addInitScript(fixtureInit, { mode, themeStyle, themeMode: theme });
  const qs = themeStyle === 'warm-glow' ? '?safeAreaSim=0,0,0,0&glowSim=native' : '?safeAreaSim=0,0,0,0';
  await page.goto(`${web.url}${qs}`);
  await page.waitForFunction(() => !!window.__anetLayoutSweep, null, { timeout: 20000 });
  // 手机端切到 agents（默认已是 agents，但显式确保一致）；桌面端侧栏自带 AgentsScreen
  if (phone) {
    await page.evaluate(() => window.__anetLayoutSweep.setScreen({ name: 'agents' }));
  }
  if (mode !== 'unsupported' && mode !== 'total_zero') {
    await page.locator(tid('needs-you-toggle')).first().waitFor({ timeout: 15000 });
  } else {
    await page.waitForTimeout(800);
  }
  await page.waitForTimeout(300);
  return { ctx, page, pageErrors };
}

// 几何巡检：检查当前可视筛选分组内 0 半项截断、所有可见交互目标 ≥ 44×44、0 重叠
async function inspectFilterBar(page) {
  return page.evaluate(() => {
    const vw = window.innerWidth;
    const pageOverflow = document.documentElement.scrollWidth - vw;
    const bar = document.querySelector('[data-testid="needs-you-filter-bar"]');
    const scroll = document.querySelector('[data-testid="needs-you-filter-scroll"]');
    const clipEl = scroll || bar;
    const clipRect = clipEl ? clipEl.getBoundingClientRect() : null;
    const tabs = [...document.querySelectorAll('[data-testid^="needs-you-filter-"]')]
      .filter(el => {
        const id = el.getAttribute('data-testid') || '';
        return ['needs-you-filter-all', 'needs-you-filter-reply', 'needs-you-filter-alert', 'needs-you-filter-approval', 'needs-you-filter-failed_task'].includes(id);
      })
      .map(el => {
        const r = el.getBoundingClientRect();
        return {
          id: el.getAttribute('data-testid'),
          text: (el.textContent || '').trim(),
          selected: el.getAttribute('aria-selected'),
          x: r.left,
          y: r.top,
          right: r.right,
          bottom: r.bottom,
          w: r.width,
          h: r.height,
        };
      });
    const arrows = ['needs-you-filter-prev', 'needs-you-filter-next']
      .map(id => document.querySelector(`[data-testid="${id}"]`))
      .filter(Boolean)
      .map(el => {
        const r = el.getBoundingClientRect();
        return { id: el.getAttribute('data-testid'), x: r.left, y: r.top, right: r.right, bottom: r.bottom, w: r.width, h: r.height };
      });
    // 在 clipRect 内的可见项与半截断检测
    const halfClipped = [];
    const fullyVisible = [];
    if (clipRect) {
      for (const t of tabs) {
        const overlapW = Math.min(t.right, clipRect.right) - Math.max(t.x, clipRect.left);
        if (overlapW > 2) {
          const full = t.x >= clipRect.left - 1.5 && t.right <= clipRect.right + 1.5;
          if (full) fullyVisible.push(t);
          else halfClipped.push({ ...t, clipLeft: clipRect.left, clipRight: clipRect.right });
        }
      }
    }
    // 触控区重叠检测（可见 tab 与箭头之间）
    const overlaps = [];
    const boxes = [...fullyVisible, ...arrows];
    for (let i = 0; i < boxes.length; i++) {
      for (let j = i + 1; j < boxes.length; j++) {
        const a = boxes[i], b = boxes[j];
        const ox = Math.min(a.right, b.right) - Math.max(a.x, b.x);
        const oy = Math.min(a.bottom, b.bottom) - Math.max(a.y, b.y);
        if (ox > 1 && oy > 1) overlaps.push([a.id, b.id, ox, oy]);
      }
    }
    const failedTab = tabs.find(t => t.id === 'needs-you-filter-failed_task') || null;
    const barRect = bar ? bar.getBoundingClientRect() : null;
    return {
      vw,
      pageOverflow,
      scrollLeft: scroll ? scroll.scrollLeft : 0,
      clipRect: clipRect ? { x: clipRect.left, right: clipRect.right, w: clipRect.width } : null,
      barRect: barRect ? { x: barRect.left, right: barRect.right, w: barRect.width } : null,
      tabs,
      arrows,
      fullyVisible,
      halfClipped,
      overlaps,
      failedRightGapToViewport: failedTab ? vw - failedTab.right : null,
      failedRightGapToBar: failedTab && barRect ? barRect.right - failedTab.right : null,
    };
  });
}

// ──────────────────────────────────────────────────────────────────────────
// 1. 手机 390×844（light / neutral）完整走通 DoD 1–5
// ──────────────────────────────────────────────────────────────────────────
{
  const { ctx, page, pageErrors } = await openApp({ viewport: { width: 390, height: 844 }, theme: 'light', themeStyle: 'neutral', mode: 'new', phone: true });
  try {
    // DoD 1: 折叠态
    const collapsed = await page.evaluate(() => {
      const toggle = document.querySelector('[data-testid="needs-you-toggle"]');
      const total = document.querySelector('[data-testid="needs-you-total"]');
      const badges = document.querySelectorAll('[data-testid^="needs-you-badge-"]').length;
      const r = toggle?.getBoundingClientRect();
      return {
        text: (toggle?.textContent || '').trim(),
        totalText: (total?.textContent || '').trim(),
        expanded: toggle?.getAttribute('aria-expanded'),
        badges,
        h: r ? r.height : 0,
        w: r ? r.width : 0,
        overflow: document.documentElement.scrollWidth - window.innerWidth,
      };
    });
    await page.screenshot({ path: `${OUT}/phone-collapsed.png` });
    ck('phone/390 折叠态单行极简、0 胶囊、≥44px、0 横向溢出',
      collapsed.badges === 0
      && collapsed.totalText.includes('49')
      && collapsed.expanded === 'false'
      && collapsed.h >= 44
      && collapsed.overflow <= 0,
      JSON.stringify({ ...collapsed, h: r1(collapsed.h), w: r1(collapsed.w) }));

    // DoD 1 & 2: 展开首组
    await page.locator(tid('needs-you-toggle')).first().click();
    await page.locator(tid('needs-you-panel')).first().waitFor();
    await page.waitForTimeout(350);
    const expandedHeader = await page.evaluate(() => {
      const toggle = document.querySelector('[data-testid="needs-you-toggle"]');
      const totalEl = document.querySelector('[data-testid="needs-you-total"]');
      const rows = [...document.querySelectorAll('[data-testid^="needs-you-item-"]')].map(el => el.getBoundingClientRect().height);
      return {
        expanded: toggle?.getAttribute('aria-expanded'),
        hasRepeatedTotal: !!totalEl,
        headerText: (toggle?.textContent || '').trim(),
        rowCount: rows.length,
        minRowH: rows.length ? Math.min(...rows) : 0,
      };
    });
    const firstGrp = await inspectFilterBar(page);
    await page.screenshot({ path: `${OUT}/phone-expanded-first.png` });
    ck('phone/390 展开头无重复计数、仅 1 行 5 筛选项、首组 0 半项截断、所有目标 ≥44×44、行 ≥56、0 重叠',
      expandedHeader.expanded === 'true'
      && !expandedHeader.hasRepeatedTotal
      && !expandedHeader.headerText.includes('49')
      && expandedHeader.rowCount === 8
      && expandedHeader.minRowH >= 56
      && firstGrp.tabs.length === 5
      && firstGrp.pageOverflow <= 0
      && firstGrp.halfClipped.length === 0
      && firstGrp.overlaps.length === 0
      && firstGrp.fullyVisible.every(t => t.w >= 44 && t.h >= 44)
      && firstGrp.arrows.every(a => a.w >= 44 && a.h >= 44),
      JSON.stringify({
        header: expandedHeader,
        visible: firstGrp.fullyVisible.map(t => `${t.text}(${r1(t.w)}x${r1(t.h)})`),
        halfClipped: firstGrp.halfClipped,
        overlaps: firstGrp.overlaps,
      }));

    // DoD 2 & 3: 翻到末组验证「失败任务 6」完整可读且距右边界 ≥ 12，并点击发 ?kind=failed_task 返回 6 条
    for (let step = 0; step < 5; step++) {
      const nextBtn = page.locator(tid('needs-you-filter-next')).first();
      if (!(await nextBtn.count()) || !(await nextBtn.isVisible())) break;
      await nextBtn.click();
      await page.waitForTimeout(400);
    }
    const lastGrp = await inspectFilterBar(page);
    const failedVisibleInLast = lastGrp.fullyVisible.some(t => t.id === 'needs-you-filter-failed_task');
    ck('phone/390 末组 0 半项截断、「失败任务 6」完整可读且距右边界 ≥ 12px',
      failedVisibleInLast
      && lastGrp.halfClipped.length === 0
      && lastGrp.overlaps.length === 0
      && lastGrp.failedRightGapToViewport !== null && lastGrp.failedRightGapToViewport >= 12
      && lastGrp.failedRightGapToBar !== null && lastGrp.failedRightGapToBar >= 12,
      JSON.stringify({
        visible: lastGrp.fullyVisible.map(t => t.text),
        halfClipped: lastGrp.halfClipped,
        gapViewport: r1(lastGrp.failedRightGapToViewport ?? -1),
        gapBar: r1(lastGrp.failedRightGapToBar ?? -1),
      }));

    // 点击「失败任务 6」→ 发 ?kind=failed_task，渲染全部 6 条
    await page.locator(tid('needs-you-filter-failed_task')).first().click();
    await page.locator(tid('needs-you-item-fail_1')).first().waitFor({ timeout: 5000 });
    await page.waitForTimeout(200);
    const failedState = await page.evaluate(() => {
      const items = [...document.querySelectorAll('[data-testid^="needs-you-item-"]')].map(el => el.getAttribute('data-testid'));
      const kindReqs = (window.__ny?.requests || []).filter(r => r.kind === 'failed_task');
      return { items, kindReqsCount: kindReqs.length, lastUrl: kindReqs[kindReqs.length - 1]?.path || '' };
    });
    await page.screenshot({ path: `${OUT}/phone-expanded-last-failed.png` });
    ck('phone/390 切「失败任务」发 ?kind=failed_task 并完整渲染 6 条失败任务',
      failedState.items.length === 6
      && failedState.items.every(id => id.startsWith('needs-you-item-fail_'))
      && failedState.kindReqsCount >= 1
      && failedState.lastUrl.includes('kind=failed_task'),
      JSON.stringify(failedState));

    // DoD 2: 放大字号下仍 0 半项截断且末项距右边界 ≥ 12
    await page.evaluate(() => {
      const style = document.createElement('style');
      style.id = 'ny-enlarge-test';
      style.textContent = '[data-testid^="needs-you-filter-"] * { font-size: 17px !important; line-height: 22px !important; }';
      document.head.appendChild(style);
    });
    await page.waitForTimeout(450);
    for (let step = 0; step < 6; step++) {
      const nextBtn = page.locator(tid('needs-you-filter-next')).first();
      if (!(await nextBtn.count()) || !(await nextBtn.isVisible())) break;
      await nextBtn.click();
      await page.waitForTimeout(400);
    }
    const enlargedLast = await inspectFilterBar(page);
    await page.screenshot({ path: `${OUT}/phone-enlarged-last.png` });
    ck('phone/390 放大字号（17px）下末组 0 半项截断且「失败任务 6」距右边界 ≥ 12px',
      enlargedLast.fullyVisible.some(t => t.id === 'needs-you-filter-failed_task')
      && enlargedLast.halfClipped.length === 0
      && enlargedLast.pageOverflow <= 0
      && enlargedLast.failedRightGapToViewport >= 12
      && enlargedLast.failedRightGapToBar >= 12,
      JSON.stringify({
        visible: enlargedLast.fullyVisible.map(t => t.text),
        gapViewport: r1(enlargedLast.failedRightGapToViewport ?? -1),
        gapBar: r1(enlargedLast.failedRightGapToBar ?? -1),
      }));
    await page.evaluate(() => { document.getElementById('ny-enlarge-test')?.remove(); });
    await page.waitForTimeout(400);

    // DoD 2 & 5: 键盘聚焦切项滚至整项可见 + Esc 收起回焦标题按钮并打印 activeElement
    for (let step = 0; step < 5; step++) {
      const prevBtn = page.locator(tid('needs-you-filter-prev')).first();
      if (!(await prevBtn.count()) || !(await prevBtn.isVisible())) break;
      await prevBtn.click();
      await page.waitForTimeout(350);
    }
    await page.locator(tid('needs-you-filter-failed_task')).first().focus();
    await page.waitForTimeout(400);
    const focusGrp = await inspectFilterBar(page);
    const focusBeforeEsc = await page.evaluate(() => ({
      activeTestId: document.activeElement?.getAttribute('data-testid') || null,
      role: document.activeElement?.getAttribute('role') || null,
    }));
    await page.keyboard.press('Escape');
    await page.waitForTimeout(250);
    const afterEsc = await page.evaluate(() => ({
      panelCount: document.querySelectorAll('[data-testid="needs-you-panel"]').length,
      activeTestId: document.activeElement?.getAttribute('data-testid') || null,
      ariaExpanded: document.querySelector('[data-testid="needs-you-toggle"]')?.getAttribute('aria-expanded') || null,
    }));
    ck('phone/390 键盘聚焦末项自动整组滚动 0 半项截断；Esc 收起并精准回焦 needs-you-toggle',
      focusGrp.fullyVisible.some(t => t.id === 'needs-you-filter-failed_task')
      && focusGrp.halfClipped.length === 0
      && focusBeforeEsc.activeTestId === 'needs-you-filter-failed_task'
      && afterEsc.panelCount === 0
      && afterEsc.activeTestId === 'needs-you-toggle'
      && afterEsc.ariaExpanded === 'false',
      JSON.stringify({ focusBeforeEsc, afterEsc }));

    // DoD 3: 重新展开并测试「失败任务（慢 600ms）」→ 立即切「待回复（快 20ms）」乱序到达：0 错类 + 全局总数仍 49
    await page.locator(tid('needs-you-toggle')).first().click();
    await page.locator(tid('needs-you-panel')).first().waitFor();
    await page.waitForTimeout(300);
    await page.evaluate(() => {
      window.__ny.delays = { failed_task: 650, reply: 20 };
    });
    // 滚到末组点击 failed_task（但此前已有缓存，所以再测试冷缓存 loading + 乱序请用 approval 慢 vs reply 快）
    // 让我们测 approval（无缓存，650ms 慢，会先出 loading 态！）→ 立刻切 reply（20ms 快）
    for (let step = 0; step < 5; step++) {
      const nextBtn = page.locator(tid('needs-you-filter-next')).first();
      if (!(await nextBtn.count()) || !(await nextBtn.isVisible())) break;
      await nextBtn.click();
      await page.waitForTimeout(300);
    }
    await page.evaluate(() => { window.__ny.delays = { approval: 650, reply: 20 }; });
    await page.locator(tid('needs-you-filter-approval')).first().click();
    await page.locator(tid('needs-you-kind-loading')).first().waitFor({ timeout: 3000 });
    const loadingText = await page.locator(tid('needs-you-kind-loading')).first().textContent();
    // 立刻翻回首组并点「待回复」
    const prevBtn = page.locator(tid('needs-you-filter-prev')).first();
    if (await prevBtn.count() && await prevBtn.isVisible()) {
      await prevBtn.click();
      await page.waitForTimeout(120);
    }
    await page.locator(tid('needs-you-filter-reply')).first().click();
    await page.locator(tid('needs-you-item-rep_1')).first().waitFor({ timeout: 4000 });
    // 等迟到的 approval（650ms）真正返回后，再次校验列表与全局总数
    await page.waitForTimeout(800);
    const raceCheck = await page.evaluate(() => {
      const items = [...document.querySelectorAll('[data-testid^="needs-you-item-"]')].map(el => el.getAttribute('data-testid'));
      const allTabText = (document.querySelector('[data-testid="needs-you-filter-all"]')?.textContent || '').trim();
      const replySelected = document.querySelector('[data-testid="needs-you-filter-reply"]')?.getAttribute('aria-selected');
      return { items, allTabText, replySelected };
    });
    ck('phone/390 loading 态可见 + 快速切类乱序响应被丢弃（0 错类行、全局总数仍 49）',
      (loadingText || '').includes('正在加载待审技能')
      && raceCheck.replySelected === 'true'
      && raceCheck.items.length > 0
      && raceCheck.items.every(id => id.startsWith('needs-you-item-rep_'))
      && raceCheck.allTabText.includes('49'),
      JSON.stringify({ loadingText: (loadingText || '').trim(), ...raceCheck }));

    // DoD 3: 点击一条失败任务可正常路由跳转到会话页
    await page.evaluate(() => { window.__ny.delays = {}; });
    for (let step = 0; step < 5; step++) {
      const nextBtn = page.locator(tid('needs-you-filter-next')).first();
      if (!(await nextBtn.count()) || !(await nextBtn.isVisible())) break;
      await nextBtn.click();
      await page.waitForTimeout(300);
    }
    await page.locator(tid('needs-you-filter-failed_task')).first().click();
    await page.locator(tid('needs-you-item-fail_1')).first().waitFor({ timeout: 5000 });
    await page.locator(tid('needs-you-item-fail_1')).first().click();
    await page.waitForTimeout(450);
    const routed = await page.evaluate(() => ({
      bodyHasAlias: document.body.innerText.includes('示例-A'),
      needsYouCollapsedOrLeft: document.querySelectorAll('[data-testid="needs-you-panel"]').length === 0,
    }));
    ck('phone/390 点击失败任务条目后正确路由跳转且关闭展开面板',
      routed.bodyHasAlias && routed.needsYouCollapsedOrLeft,
      JSON.stringify(routed));

    ck('phone/390 零未捕获 JS 页面异常', pageErrors.length === 0, pageErrors.join(' | '));
  } finally {
    await ctx.close();
  }
}

// ──────────────────────────────────────────────────────────────────────────
// 2. DoD 4 专项：老 Hub 6/0 兜底 + 离线错误/真重试成功 + 分类归零 polite 播报 + 总数归零 + 404 不支持
// ──────────────────────────────────────────────────────────────────────────
{
  // 2A: 老 Hub 忽略 ?kind=（6/0 兜底 + 两个按钮可用 + 分类归零自动切回全部 + 总数归零隐藏）
  const { ctx, page, pageErrors } = await openApp({ viewport: { width: 390, height: 844 }, theme: 'light', themeStyle: 'neutral', mode: 'old_ignore', phone: true });
  try {
    await page.locator(tid('needs-you-toggle')).first().click();
    await page.locator(tid('needs-you-panel')).first().waitFor();
    await page.waitForTimeout(350);
    for (let step = 0; step < 5; step++) {
      const nextBtn = page.locator(tid('needs-you-filter-next')).first();
      if (!(await nextBtn.count()) || !(await nextBtn.isVisible())) break;
      await nextBtn.click();
      await page.waitForTimeout(300);
    }
    await page.locator(tid('needs-you-filter-failed_task')).first().click();
    await page.locator(tid('needs-you-legacy-missing')).first().waitFor({ timeout: 5000 });
    await page.waitForTimeout(200);
    const legacyInfo = await page.evaluate(() => {
      const box = document.querySelector('[data-testid="needs-you-legacy-missing"]');
      const reload = document.querySelector('[data-testid="needs-you-reload"]')?.getBoundingClientRect();
      const viewAll = document.querySelector('[data-testid="needs-you-view-all"]')?.getBoundingClientRect();
      const selected = document.querySelector('[data-testid="needs-you-filter-failed_task"]')?.getAttribute('aria-selected');
      return {
        text: (box?.textContent || '').trim(),
        selected,
        reloadH: reload?.height || 0,
        viewAllH: viewAll?.height || 0,
      };
    });
    await page.screenshot({ path: `${OUT}/phone-legacy-missing.png` });
    ck('DoD 4 老 Hub 6/0 兜底文案与按钮完整、0 空白态、按钮 ≥44px',
      legacyInfo.text.includes('有 6 项失败任务，最近返回的列表里没有这些记录。')
      && legacyInfo.selected === 'true'
      && legacyInfo.reloadH >= 44
      && legacyInfo.viewAllH >= 44,
      JSON.stringify(legacyInfo));

    // 点「重新加载」触发真实网络请求
    const reqBeforeReload = await page.evaluate(() => window.__ny.requests.length);
    await page.locator(tid('needs-you-reload')).first().click();
    await page.waitForTimeout(300);
    const reqAfterReload = await page.evaluate(() => window.__ny.requests.length);
    ck('DoD 4 兜底态「重新加载」真实发起请求', reqAfterReload > reqBeforeReload, `${reqBeforeReload} -> ${reqAfterReload}`);

    // 点「查看全部」回到全部列表
    await page.locator(tid('needs-you-view-all')).first().click();
    await page.locator(tid('needs-you-item-rep_1')).first().waitFor({ timeout: 5000 });
    const backAll = await page.locator(tid('needs-you-filter-all')).first().getAttribute('aria-selected');
    ck('DoD 4 兜底态「查看全部」切回全部并显示条目', backAll === 'true');

    // 切回 failed_task，然后模拟服务端将 failed_tasks 归零并触发焦点刷新 → 自动切回全部 + polite 播报
    for (let step = 0; step < 5; step++) {
      const nextBtn = page.locator(tid('needs-you-filter-next')).first();
      if (!(await nextBtn.count()) || !(await nextBtn.isVisible())) break;
      await nextBtn.click();
      await page.waitForTimeout(300);
    }
    await page.locator(tid('needs-you-filter-failed_task')).first().click();
    await page.locator(tid('needs-you-legacy-missing')).first().waitFor({ timeout: 5000 });
    await page.evaluate(() => {
      window.__ny.mode = 'cleared_failed';
      window.dispatchEvent(new Event('blur'));
    });
    await page.waitForTimeout(100);
    await page.evaluate(() => {
      window.dispatchEvent(new Event('focus'));
    });
    await page.waitForFunction(
      () => document.querySelector('[data-testid="needs-you-filter-all"]')?.getAttribute('aria-selected') === 'true',
      null,
      { timeout: 5000 },
    );
    await page.waitForTimeout(150);
    const clearedInfo = await page.evaluate(() => ({
      allSelected: document.querySelector('[data-testid="needs-you-filter-all"]')?.getAttribute('aria-selected'),
      failedTabCount: document.querySelectorAll('[data-testid="needs-you-filter-failed_task"]').length,
      liveRegionText: (document.querySelector('[data-testid="needs-you-live-region"]')?.textContent || '').trim(),
      ariaLive: document.querySelector('[data-testid="needs-you-live-region"]')?.getAttribute('aria-live'),
    }));
    ck('DoD 4 选中分类归零后自动切回「全部」并 polite 播报',
      clearedInfo.allSelected === 'true'
      && clearedInfo.failedTabCount === 0
      && clearedInfo.ariaLive === 'polite'
      && clearedInfo.liveRegionText.includes('失败任务已全部处理，已切换回全部'),
      JSON.stringify(clearedInfo));

    // 总数归零 → 整块消失零占位
    await page.evaluate(() => {
      window.__ny.mode = 'total_zero';
      window.dispatchEvent(new Event('blur'));
    });
    await page.waitForTimeout(100);
    await page.evaluate(() => {
      window.dispatchEvent(new Event('focus'));
    });
    await page.waitForFunction(
      () => document.querySelectorAll('[data-testid="needs-you-bar"]').length === 0,
      null,
      { timeout: 5000 },
    );
    const barAfterZero = await page.locator(tid('needs-you-bar')).count();
    ck('DoD 4 总数归零时整块 return null 零占位', barAfterZero === 0, `barCount=${barAfterZero}`);
    ck('DoD 4 老 Hub 与归零流程 0 页面异常', pageErrors.length === 0, pageErrors.join(' | '));
  } finally {
    await ctx.close();
  }

  // 2B: 离线/错误态 + 真实重试成功
  const { ctx: errCtx, page: errPage, pageErrors: errErrors } = await openApp({ viewport: { width: 390, height: 844 }, theme: 'light', themeStyle: 'neutral', mode: 'new', phone: true });
  try {
    await errPage.locator(tid('needs-you-toggle')).first().click();
    await errPage.locator(tid('needs-you-panel')).first().waitFor();
    await errPage.waitForTimeout(350);
    await errPage.evaluate(() => { window.__ny.failKinds = { failed_task: true }; });
    for (let step = 0; step < 5; step++) {
      const nextBtn = errPage.locator(tid('needs-you-filter-next')).first();
      if (!(await nextBtn.count()) || !(await nextBtn.isVisible())) break;
      await nextBtn.click();
      await errPage.waitForTimeout(300);
    }
    await errPage.locator(tid('needs-you-filter-failed_task')).first().click();
    await errPage.locator(tid('needs-you-kind-error')).first().waitFor({ timeout: 5000 });
    const errText = await errPage.locator(tid('needs-you-kind-error')).first().textContent();
    await errPage.screenshot({ path: `${OUT}/phone-kind-error.png` });
    ck('DoD 4 离线/报错时展示错误态而非空白', (errText || '').includes('加载失败，请重试'), (errText || '').trim());

    // 恢复网络并点「重新加载」→ 真重试成功并渲染 6 条
    await errPage.evaluate(() => { window.__ny.failKinds = {}; });
    await errPage.locator(tid('needs-you-reload')).first().click();
    await errPage.locator(tid('needs-you-item-fail_1')).first().waitFor({ timeout: 5000 });
    const recoveredCount = await errPage.locator('[data-testid^="needs-you-item-fail_"]').count();
    ck('DoD 4 错误态点「重新加载」真重试成功渲染 6 条', recoveredCount === 6 && errErrors.length === 0, `count=${recoveredCount}`);
  } finally {
    await errCtx.close();
  }

  // 2C: 整接口 404 不支持 → 零占位零报错
  const { ctx: unsupCtx, page: unsupPage, pageErrors: unsupErrors } = await openApp({ viewport: { width: 390, height: 844 }, theme: 'light', themeStyle: 'neutral', mode: 'unsupported', phone: true });
  try {
    const barCount = await unsupPage.locator(tid('needs-you-bar')).count();
    ck('DoD 4 整接口 404 不支持时零占位、零报错', barCount === 0 && unsupErrors.length === 0, `barCount=${barCount}`);
  } finally {
    await unsupCtx.close();
  }
}

// ──────────────────────────────────────────────────────────────────────────
// 3. 桌面 1280×900（light / neutral）完整验收 DoD 1–3
// ──────────────────────────────────────────────────────────────────────────
{
  const { ctx, page, pageErrors } = await openApp({ viewport: { width: 1280, height: 900 }, theme: 'light', themeStyle: 'neutral', mode: 'new', phone: false });
  try {
    const dCollapsed = await page.evaluate(() => {
      const t = document.querySelector('[data-testid="needs-you-toggle"]');
      const r = t?.getBoundingClientRect();
      return {
        badges: document.querySelectorAll('[data-testid^="needs-you-badge-"]').length,
        totalText: (document.querySelector('[data-testid="needs-you-total"]')?.textContent || '').trim(),
        h: r?.height || 0,
        overflow: document.documentElement.scrollWidth - window.innerWidth,
      };
    });
    await page.screenshot({ path: `${OUT}/desktop-collapsed.png` });
    ck('desktop/1280 折叠态单行极简、0 胶囊、≥44px、0 横向溢出',
      dCollapsed.badges === 0 && dCollapsed.totalText.includes('49') && dCollapsed.h >= 44 && dCollapsed.overflow <= 0,
      JSON.stringify(dCollapsed));

    await page.locator(tid('needs-you-toggle')).first().click();
    await page.locator(tid('needs-you-panel')).first().waitFor();
    await page.waitForTimeout(350);
    const dFirst = await inspectFilterBar(page);
    const dHeaderHasTotal = await page.locator(tid('needs-you-total')).count();
    await page.screenshot({ path: `${OUT}/desktop-expanded.png` });
    ck('desktop/1280 展开头无重复计数、仅 1 行 5 筛选项、0 半项截断、0 重叠',
      dHeaderHasTotal === 0
      && dFirst.tabs.length === 5
      && dFirst.pageOverflow <= 0
      && dFirst.halfClipped.length === 0
      && dFirst.overlaps.length === 0,
      JSON.stringify({ visible: dFirst.fullyVisible.map(t => t.text), halfClipped: dFirst.halfClipped }));

    // 翻至末组（若桌面侧栏宽度不足以一次平铺）并点「失败任务 6」
    for (let step = 0; step < 5; step++) {
      const nextBtn = page.locator(tid('needs-you-filter-next')).first();
      if (!(await nextBtn.count()) || !(await nextBtn.isVisible())) break;
      await nextBtn.click();
      await page.waitForTimeout(350);
    }
    const dLast = await inspectFilterBar(page);
    await page.locator(tid('needs-you-filter-failed_task')).first().click();
    await page.locator(tid('needs-you-item-fail_1')).first().waitFor({ timeout: 5000 });
    const dFailCount = await page.locator('[data-testid^="needs-you-item-fail_"]').count();
    await page.screenshot({ path: `${OUT}/desktop-failed-kind.png` });
    ck('desktop/1280 末组「失败任务 6」完整可读（距右边界 ≥ 12）且切类渲染 6 条',
      dLast.halfClipped.length === 0
      && dLast.failedRightGapToBar >= 12
      && dFailCount === 6
      && pageErrors.length === 0,
      JSON.stringify({ gapBar: r1(dLast.failedRightGapToBar ?? -1), dFailCount }));
  } finally {
    await ctx.close();
  }
}

// ──────────────────────────────────────────────────────────────────────────
// 4. DoD 5: warm-glow 浅/深色在桌面 + 手机端实拍与无错巡检
// ──────────────────────────────────────────────────────────────────────────
for (const cfg of [
  { name: 'phone-warm-glow-light', viewport: { width: 390, height: 844 }, theme: 'light', phone: true },
  { name: 'phone-warm-glow-dark', viewport: { width: 390, height: 844 }, theme: 'dark', phone: true },
  { name: 'desktop-warm-glow-light', viewport: { width: 1280, height: 900 }, theme: 'light', phone: false },
  { name: 'desktop-warm-glow-dark', viewport: { width: 1280, height: 900 }, theme: 'dark', phone: false },
]) {
  const { ctx, page, pageErrors } = await openApp({
    viewport: cfg.viewport,
    theme: cfg.theme,
    themeStyle: 'warm-glow',
    mode: 'new',
    phone: cfg.phone,
  });
  try {
    await page.locator(tid('needs-you-toggle')).first().click();
    await page.locator(tid('needs-you-panel')).first().waitFor();
    await page.waitForTimeout(350);
    const grp = await inspectFilterBar(page);
    const panelBg = await page.evaluate(() => {
      const p = document.querySelector('[data-testid="needs-you-panel"]');
      return p ? getComputedStyle(p).backgroundColor : '';
    });
    await page.screenshot({ path: `${OUT}/${cfg.name}.png` });
    ck(`DoD 5 ${cfg.name} 渲染自然、实底无白框、0 半项截断、0 页面异常`,
      grp.pageOverflow <= 0
      && grp.halfClipped.length === 0
      && grp.overlaps.length === 0
      && !!panelBg && panelBg !== 'rgba(0, 0, 0, 0)'
      && pageErrors.length === 0,
      JSON.stringify({ panelBg, visible: grp.fullyVisible.map(t => t.text) }));
  } finally {
    await ctx.close();
  }
}

await browser.close();
web.close();
console.log(`\nALL PASS (${checks} checks, OUT=${OUT})`);
