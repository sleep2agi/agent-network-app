// 任务「仪表盘」视图 —— 在 web 导出里量出来,不靠眼睛。
// Not in CI: needs Playwright + Chromium and a web export. Hub data is placeholder, answered in-page by the
// Tauri stub in tests/test-layout-sweep/harness.mjs (window.__tasksFixture) — no hub process, no port, no HOME.
//
//   WEB_DIR=<expo export dir> [OUT=<png dir>] [PLAYWRIGHT_MODULE=<…/playwright/index.mjs>] node tests/test-task-dashboard/drive.mjs
//
// Two hubs: `hub` (capability stats → GET /api/requirements/stats) and `old` (no stats, no completed_at: the app pages
// through the list + archived and estimates from updatedAt, with the 含估算 badge). Light + dark.
//   desktop 1440×900 : 4 equal-height summary cards (period-bound primary, created, doing, rate) painted;
//                      below them: 12-col grid (30-day trend 7 + recent completed 5, default 5 rows);
//                      含估算 badge only on old hub; 4-period switching updates primary metric;
//                      clicking an archived row opens its detail (GET /api/requirements/<id>); no horizontal scroll;
//                      hub: a completion added to the hub slides into the top of the timeline on the next poll.
//   phone 390×844    : 仪表盘 tab reachable, single-row toolbar, all 4 KPIs + first recent row visible above the fold,
//                      3 default rows + expand → more rows, no horizontal scroll, no share CTA.
// Exit 1 when any check fails or a viewport could not be opened.
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { serveExport, initScript, findChromium, ANDROID_UA, paintedText } from '../test-layout-sweep/harness.mjs';

// The fixture completes today's tasks up to ~5h ago, so between midnight and ~05:00 local half of them fell on yesterday and 今日 / the bar chart / the hero count failed (2026-10-02 sweep, run at 03:00). A fixed midday clock makes every run the same at any hour.
const FIXED_NOW = new Date('2026-10-15T12:00:00Z'); // 20:00 in UTC+8, 12:00 in UTC (the CI runner) — midday-ish in both

const { chromium } = await import(process.env.PLAYWRIGHT_MODULE || 'playwright');
const WEB = process.env.WEB_DIR;
if (!WEB) throw new Error('need WEB_DIR (expo web export)');
const OUT = process.env.OUT || '';
if (OUT) mkdirSync(OUT, { recursive: true });

// Runs in the page. mode 'hub' | 'old'. Placeholder names only.
const fixture = (mode) => {
  const now = Date.now();
  const H = 3600000, D = 86400000;
  const iso = (ms) => new Date(ms).toISOString();
  const titles = ['示例:登录页改版', '示例:修复构建脚本', '示例:整理发布说明', '示例:补充单元测试', '示例:优化首屏加载', '示例:接入新的通知渠道', '示例:清理过期配置', '示例:文档站目录调整', '示例:看板拖动手感', '示例:导出报表', '示例:统一图标尺寸', '示例:数据库索引'];
  const people = [
    { kind: 'user', id: 'u_tester', networkId: 'net-sweep', name: '示例成员甲' },
    { kind: 'user', id: 'u_two', networkId: 'net-sweep', name: '示例成员乙' },
    { kind: 'node', id: 'n_sweep_a', networkId: 'net-sweep', name: '示例-A' },
    { kind: 'node', id: 'n_sweep_b', networkId: 'net-sweep', name: '示例-B' },
  ];
  const who = [people[2], people[0], people[3], people[2], people[1]];
  const rows = [];
  const archived = [];
  let seq = 1;
  // 近 40 天每天若干完成;今天 9 张(最新的一张 3 分钟前,归档)。
  for (let d = 40; d >= 0; d--) {
    const n = d === 0 ? 9 : (d % 7 === 5 || d % 7 === 6) ? 2 : 3 + (d % 4);
    for (let i = 0; i < n; i++) {
      const doneAt = d === 0 ? now - (i * 37 + 3) * 60000 : now - d * D - i * H;
      const by = who[(d + i) % who.length];
      const r = {
        id: `t${seq}`, seq, name: titles[(seq - 1) % titles.length] + ` ${seq}`, priority: 'normal', assignee: '', column: 'done', due: '',
        owner: { kind: 'user', id: 'u_tester' }, participants: [], agent_owner: by.kind === 'node' ? { kind: 'node', id: by.id } : null,
        project_id: seq % 3 ? 'p_a' : 'p_b', createdAt: iso(doneAt - 2 * D), updatedAt: iso(doneAt), updated_by: { kind: by.kind, id: by.id },
        description: '', checklist: [], tags: [], parent_id: null,
        ...(mode === 'hub' ? { completedAt: iso(doneAt), completedAtApprox: false, completedBy: { kind: by.kind, id: by.id } } : {}),
      };
      seq++;
      if (d === 0 && i === 0) archived.push({ ...r, archived: true }); else rows.push(r);
    }
  }
  for (let i = 0; i < 6; i++) rows.push({ id: `o${i}`, seq: seq++, name: `示例:进行中 ${i}`, priority: 'normal', assignee: '', column: 'doing', due: '', owner: null, participants: [], agent_owner: null, project_id: 'p_a', createdAt: iso(now - i * H), updatedAt: iso(now - i * H), description: '', checklist: [], tags: [], parent_id: null, ...(mode === 'hub' ? { completedAt: null, completedAtApprox: false, completedBy: null } : {}) });
  const caps = ['agent_owner', 'description', 'checklist', 'projects', 'due_datetime', 'priority_lowest', 'start_date', 'tags', 'sub_requirements', 'requirement_seq', 'archived', ...(mode === 'hub' ? ['search', 'paging', 'completed_at', 'stats'] : [])];
  const ymd = (ms) => { const x = new Date(ms); return `${x.getFullYear()}-${String(x.getMonth() + 1).padStart(2, '0')}-${String(x.getDate()).padStart(2, '0')}`; };
  const stats = (q) => {
    const all = [...window.__tasksFixture.requirements, ...window.__tasksFixture.archived];
    const done = all.filter(r => r.column === 'done').map(r => ({ r, at: Date.parse(r.completedAt) })).sort((a, b) => b.at - a.at);
    const from = q.get('from') ? Date.parse(q.get('from')) : -Infinity;
    const days = Number(q.get('days') || 30);
    const today0 = new Date(); today0.setHours(0, 0, 0, 0);
    const daily = [];
    for (let i = days - 1; i >= 0; i--) { const d0 = new Date(today0); d0.setDate(d0.getDate() - i); const k = ymd(d0.getTime()); daily.push({ date: k, n: done.filter(x => ymd(x.at) === k).length }); }
    const inRange = done.filter(x => x.at >= from);
    const byC = new Map();
    for (const x of inRange) { const k = `${x.r.completedBy.kind}:${x.r.completedBy.id}`; byC.set(k, (byC.get(k) || 0) + 1); }
    const byP = new Map();
    for (const x of inRange) byP.set(x.r.project_id, (byP.get(x.r.project_id) || 0) + 1);
    const created = all.filter(r => Date.parse(r.createdAt) >= from);
    return {
      ok: true, networkId: 'net-sweep',
      totals: { done: inRange.length, done_approx: 0, created: created.length, created_done: created.filter(r => r.column === 'done').length, completion_rate: created.length ? created.filter(r => r.column === 'done').length / created.length : null, doing: all.filter(r => r.column === 'doing' && !r.archived).length, pool: 0 },
      daily,
      by_project: [...byP].map(([project_id, n]) => ({ project_id, n })).sort((a, b) => b.n - a.n),
      by_completer: [...byC].map(([k, n]) => ({ kind: k.split(':')[0], id: k.split(':')[1], n, spark: Array.from({ length: 14 }, (_, i) => (i * 7 + n) % 5) })).sort((a, b) => b.n - a.n),
      unattributed: 0,
      recent: inRange.slice(0, Number(q.get('recent') || 10)).map(x => ({ id: x.r.id, seq: x.r.seq, name: x.r.name, project_id: x.r.project_id, completed_at: x.r.completedAt, completed_at_approx: false, completed_by: x.r.completedBy, archived: !!x.r.archived })),
    };
  };
  window.__tasksFixture = {
    requirements: rows, archived,
    projects: [{ id: 'p_a', name: '示例项目-A', color: '#2563eb', sort: 1, archived: false }, { id: 'p_b', name: '示例项目-B', color: '#d97706', sort: 2, archived: false }],
    people, capabilities: caps,
    ...(mode === 'hub' ? { stats, hasMore: false } : {}),
  };
};

const rows = [];
let failures = 0;
const r1 = (n) => Math.round(n * 10) / 10;
function record(vp, what, checks, detail = {}) {
  const ok = Object.values(checks).every(Boolean);
  if (!ok) failures++;
  const row = { vp, what, ...detail, ok, failed: Object.keys(checks).filter(k => !checks[k]).join(',') || '-' };
  rows.push(row);
  console.log(JSON.stringify(row));
}
const tid = (id) => `[data-testid="${id}"]`;
const box = (page, sel) => page.evaluate((s) => {
  const el = [...document.querySelectorAll(s)].find(e => e.getClientRects().length);
  if (!el) return null;
  const b = el.getBoundingClientRect();
  return { x: b.x, y: b.y, w: b.width, h: b.height, r: b.right, b: b.bottom, text: el.textContent };
}, sel);
const count = (page, sel) => page.evaluate((s) => [...document.querySelectorAll(s)].filter(e => e.getClientRects().length).length, sel);

const { url, close } = await serveExport(WEB);
const browser = await chromium.launch({ headless: true, executablePath: findChromium(), args: ['--disable-web-security'] });

async function open(page, phone) {
  await page.goto(phone ? `${url}?safeAreaSim=0,0,0,0` : url);
  if (!phone) await page.locator('[data-testid="desktop-rail"] [aria-label="任务"]').first().click({ timeout: 30000 });
  else { await page.waitForFunction(() => !!window.__anetLayoutSweep, null, { timeout: 30000 }); await page.evaluate(() => window.__anetLayoutSweep.setScreen({ name: 'tasks' })); }
  await page.locator(tid('tasks-view-dashboard')).first().click({ timeout: 20000 });
  await page.locator(tid('task-dashboard')).first().waitFor({ timeout: 20000 });
  await page.waitForTimeout(1500); // count-up 0.9 s
}

async function verifyDayStepper(page, vp, kind, keyboard) {
  const prevSel = tid(`dash-${kind}-prev`);
  const nextSel = tid(`dash-${kind}-next`);
  const outSel = tid(`dash-${kind}-selected`);
  await page.locator(prevSel).first().scrollIntoViewIfNeeded();
  await page.waitForTimeout(150);
  const prevB = await box(page, prevSel);
  const nextB = await box(page, nextSel);
  const touchSized = !!prevB && !!nextB && prevB.w >= 44 && prevB.h >= 44 && nextB.w >= 44 && nextB.h >= 44;
  const noOverlap = !!prevB && !!nextB && prevB.r <= nextB.x - 1;
  await page.locator(prevSel).first().click();
  await page.waitForTimeout(120);
  const dayLast = (await page.locator(outSel).first().innerText()).trim();
  const nextDisabledAtEnd = await page.locator(nextSel).first().getAttribute('aria-disabled');
  await page.locator(prevSel).first().click();
  await page.waitForTimeout(120);
  const dayPrev = (await page.locator(outSel).first().innerText()).trim();
  await page.locator(nextSel).first().click();
  await page.waitForTimeout(120);
  const dayBack = (await page.locator(outSel).first().innerText()).trim();
  let kbOk = true;
  if (keyboard) {
    await page.locator(prevSel).first().focus();
    await page.keyboard.press('Enter');
    await page.waitForTimeout(120);
    const dayKb = (await page.locator(outSel).first().innerText()).trim();
    kbOk = dayKb === dayPrev;
  }
  record(vp, `stepper-${kind}`, {
    touchSized,
    noOverlap,
    steppedToAdjacent: !!dayLast && !!dayPrev && dayPrev !== dayLast,
    returnedToLatest: dayBack === dayLast,
    nextDisabledAtEnd: nextDisabledAtEnd === 'true',
    kbOk,
  }, { prev: prevB && `${r1(prevB.w)}x${r1(prevB.h)}`, next: nextB && `${r1(nextB.w)}x${r1(nextB.h)}`, dayLast, dayPrev });
}

async function openDoing(page, vp) {
  const card = page.locator(tid('dash-hero-doing')).first();
  const button = await card.getAttribute('role') === 'button';
  await card.click();
  await page.locator(tid('req-row-o0')).first().waitFor({ timeout: 5000 });
  const ids = await page.locator('[data-testid^="req-row-"]').evaluateAll(rows => rows.map(r => r.getAttribute('data-testid')).filter(id => !id.startsWith('req-row-open-')));
  record(vp, 'open current work', {
    button, onlyInProgress: ids.length === 6 && ids.every(id => /^req-row-o[0-5]$/.test(id)),
  }, { ids });
}

for (const theme of ['light', 'dark']) {
  for (const mode of ['hub', 'old']) {
    // ── desktop ──
    const vp = `desktop 1440x900 ${theme} ${mode}`;
    const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, colorScheme: theme, deviceScaleFactor: 1, timezoneId: 'Asia/Shanghai', locale: 'zh-CN', acceptDownloads: true });
    const page = await ctx.newPage();
    await page.clock.install({ time: FIXED_NOW });
    page.on('pageerror', e => console.log('PAGEERROR', e.message.split('\n')[0]));
    await page.addInitScript(fixture, mode);
    await page.addInitScript(initScript, { theme });
    try { await open(page, false); } catch (e) { record(vp, 'open', { opened: false }, { error: String(e).split('\n')[0] }); await ctx.close(); continue; }
    if (OUT) await page.screenshot({ path: join(OUT, `desktop-${theme}-${mode}.png`) });
    // today's bar is 9 of an axis max of 10: ≈ 90% of the plot height (a percentage height that resolves to 0 is the classic web bug)
    await page.evaluate(() => { const el = document.querySelector('[data-testid="dash-daily"]'); for (let a = el; a; a = a.parentElement) if (a.scrollHeight > a.clientHeight + 10 && getComputedStyle(a).overflowY !== 'visible') { a.scrollTop = a.scrollHeight; break; } });
    await page.waitForTimeout(300);
    const bar = await box(page, tid('dash-bar-today'));
    const plot = await box(page, tid('dash-daily'));
    const heat = await box(page, tid('dash-heat'));
    if (OUT) await page.screenshot({ path: join(OUT, `desktop-scrolled-${theme}-${mode}.png`) });
    // x-axis ticks: each label painted whole (not cut to 「9…」 by its one-bar-wide slot)
    const ticks = await page.evaluate(() => [...document.querySelectorAll('[data-testid="dash-tick"]')].map(e => { const b = e.getBoundingClientRect(); return { t: e.textContent, w: b.width, h: b.height, clipped: e.scrollWidth > e.clientWidth + 0.5 || e.scrollHeight > e.clientHeight + 0.5 }; }));
    record(vp, 'ticks', { five: ticks.length === 5, whole: ticks.every(t => !t.clipped && t.h < 20 && t.w >= 10 && !t.t.includes('…')) }, { ticks: ticks.map(t => `${t.t}:${r1(t.w)}x${r1(t.h)}${t.clipped ? '!' : ''}`).join(' ') });
    record(vp, 'charts', { barPainted: !!bar && !!plot && bar.h > plot.h * 0.6, heatPainted: !!heat && heat.w > 500 && heat.h > 60 }, { bar: bar && r1(bar.h), plot: plot && r1(plot.h), heat: heat && `${r1(heat.w)}x${r1(heat.h)}` });
    await page.evaluate(() => { const el = document.querySelector('[data-testid="dash-daily"]'); for (let a = el; a; a = a.parentElement) if (a.scrollTop > 0) a.scrollTop = 0; });
    await page.waitForTimeout(200);
    const source = await page.evaluate(() => document.querySelector('[data-testid="task-dashboard"]')?.getAttribute('data-dash-source'));
    const primary = await paintedText(page, tid('dash-hero-primary-value'));
    const created = await paintedText(page, tid('dash-hero-created-value'));
    const doing = await paintedText(page, tid('dash-hero-doing-value'));
    const rate = await paintedText(page, tid('dash-hero-rate-value'));
    const primaryBox = await box(page, tid('dash-hero-primary'));
    const createdBox = await box(page, tid('dash-hero-created'));
    const doingBox = await box(page, tid('dash-hero-doing'));
    const rateBox = await box(page, tid('dash-hero-rate'));
    const recentBox = await box(page, tid('dash-recent-card'));
    const dailyCardBox = await box(page, tid('dash-daily-card'));
    const recentRows = await count(page, `${tid('dash-recent')} [data-testid^="dash-recent-t"]:not([data-testid="dash-recent-title"])`);
    const firstTitle = await paintedText(page, `${tid('dash-recent')} ${tid('dash-recent-title')}`);
    const approx = await count(page, tid('dash-approx'));
    const overflow = await page.evaluate(() => document.scrollingElement.scrollWidth - window.innerWidth);
    const queries = await page.evaluate(() => window.__statsQueries || []);
    const heroHeights = [primaryBox, createdBox, doingBox, rateBox].map(b => b?.h ?? 0);
    const equalRow = !!primaryBox && !!createdBox && !!doingBox && !!rateBox
      && Math.abs(primaryBox.y - rateBox.y) <= 2
      && Math.max(...heroHeights) - Math.min(...heroHeights) <= 2;
    const trendAndRecentSideBySide = !!dailyCardBox && !!recentBox && !!primaryBox
      && dailyCardBox.y > primaryBox.b && dailyCardBox.y - primaryBox.b < 40
      && Math.abs(dailyCardBox.y - recentBox.y) <= 2
      && recentBox.x > dailyCardBox.r - 1;
    record(vp, 'dashboard', {
      source: source === (mode === 'hub' ? 'hub' : 'client'),
      primaryPainted: !!primary?.painted && Number(primary.text) > 9,
      allFourKpis: !!created?.painted && !!doing?.painted && !!rate?.painted,
      equalRow,
      trendAndRecentSideBySide,
      recentRows: recentRows === 5,
      titlePainted: !!firstTitle?.painted && firstTitle.w >= 40,
      approxOnlyOld: mode === 'old' ? approx === 1 : approx === 0,
      statsAskedWithTz: mode === 'hub' ? queries.some(q => q.includes('tz=Asia%2FShanghai') && q.includes('days=371')) : queries.length === 0,
      noOverflow: overflow <= 0,
    }, { primary: primary?.text, created: created?.text, doing: doing?.text, rate: rate?.text, recentRows, firstTitle: firstTitle && `${firstTitle.text?.slice(0, 16)} w=${r1(firstTitle.w)}` });

    // switching period to 今天 updates primary number from week total (>9) to today total (9)
    await page.locator(tid('dash-period-today')).first().click();
    await page.waitForTimeout(700);
    const todayPrimary = await paintedText(page, tid('dash-hero-primary-value'));
    const todayLabel = await paintedText(page, tid('dash-hero-primary-label'));
    record(vp, 'period switch', {
      todayValue: !!todayPrimary?.painted && todayPrimary.text === '9',
      todayLabel: !!todayLabel?.painted && todayLabel.text?.includes('今天'),
    }, { todayValue: todayPrimary?.text, todayLabel: todayLabel?.text });
    await page.locator(tid('dash-period-week')).first().click();
    await page.waitForTimeout(700);

    // archived row (the latest one, 3 min ago) opens its detail through GET /api/requirements/<id>
    await page.locator(`${tid('dash-recent')} [data-testid^="dash-recent-t"]:not([data-testid="dash-recent-title"])`).first().click();
    await page.waitForTimeout(800);
    const detailName = await page.evaluate(() => document.querySelector('[data-testid="req-edit-name"]')?.value ?? null);
    const expected = await page.evaluate(() => window.__tasksFixture.archived[0].name);
    record(vp, 'open archived row', { detail: detailName === expected }, { detailName });
    await page.keyboard.press('Escape');
    await page.waitForTimeout(300);
    // close the detail if Escape didn't
    const closeBtn = page.locator('[data-testid="req-detail-close"]');
    if (await closeBtn.count()) await closeBtn.first().click().catch(() => {});

    if (mode === 'hub') {
      await verifyDayStepper(page, vp, 'daily', true);
      await verifyDayStepper(page, vp, 'heat', true);
      await page.evaluate(() => { const el = document.querySelector('[data-testid="dash-daily"]'); for (let a = el; a; a = a.parentElement) if (a.scrollTop > 0) a.scrollTop = 0; });
      await page.waitForTimeout(200);
      // live: a completion lands on the hub → next poll (15 s) slides it into the top of the timeline
      const beforeCount = Number(await page.evaluate(() => document.querySelector('[data-testid="dash-hero-primary-value"]')?.textContent ?? '0'));
      const newId = await page.evaluate(() => {
        const f = window.__tasksFixture;
        const r = { ...f.requirements[0], id: 'live1', seq: 999, name: '示例:刚刚完成的任务', completedAt: new Date().toISOString(), updatedAt: new Date().toISOString(), archived: false };
        f.requirements.push(r);
        return r.id;
      });
      await page.waitForSelector(tid(`dash-recent-${newId}`), { timeout: 25000 }).catch(() => {});
      const top = await page.evaluate(() => document.querySelector('[data-testid="dash-recent"] [data-testid^="dash-recent-"]')?.getAttribute('data-testid'));
      await page.waitForTimeout(800);
      const afterCount = Number(await page.evaluate(() => document.querySelector('[data-testid="dash-hero-primary-value"]')?.textContent ?? '0'));
      record(vp, 'live completion', { atTop: top === `dash-recent-${newId}`, primaryIncremented: afterCount === beforeCount + 1 }, { top, beforeCount, afterCount });
    }
    await openDoing(page, vp);
    await ctx.close();

    // ── phone ──
    const pvp = `phone 390x844 ${theme} ${mode}`;
    const pctx = await browser.newContext({ viewport: { width: 390, height: 844 }, colorScheme: theme, deviceScaleFactor: 2, timezoneId: 'Asia/Shanghai', locale: 'zh-CN', userAgent: ANDROID_UA, hasTouch: true });
    const pp = await pctx.newPage();
    await pp.clock.install({ time: FIXED_NOW });
    pp.on('pageerror', e => console.log('PAGEERROR', e.message.split('\n')[0]));
    await pp.addInitScript(fixture, mode);
    await pp.addInitScript(initScript, { theme });
    try { await open(pp, true); } catch (e) { record(pvp, 'open', { opened: false }, { error: String(e).split('\n')[0] }); await pctx.close(); continue; }
    if (OUT) await pp.screenshot({ path: join(OUT, `phone-${theme}-${mode}.png`) });
    const tab = await box(pp, tid('tasks-view-dashboard'));
    const summaryB = await box(pp, tid('dash-summary-card'));
    const pPrimary = await paintedText(pp, tid('dash-hero-primary-value'));
    const pCreated = await paintedText(pp, tid('dash-hero-created-value'));
    const pDoing = await paintedText(pp, tid('dash-hero-doing-value'));
    const pRate = await paintedText(pp, tid('dash-hero-rate-value'));
    const rc = await box(pp, tid('dash-recent-card'));
    const firstRowB = await box(pp, `${tid('dash-recent')} [data-testid^="dash-recent-t"]:not([data-testid="dash-recent-title"])`);
    const three = await count(pp, `${tid('dash-recent')} [data-testid^="dash-recent-t"]:not([data-testid="dash-recent-title"])`);
    const pTitle = await paintedText(pp, `${tid('dash-recent')} ${tid('dash-recent-title')}`);
    const cta = await box(pp, tid('dash-share'));
    const pOverflow = await pp.evaluate(() => document.scrollingElement.scrollWidth - window.innerWidth);
    await pp.locator(tid('dash-recent-expand')).first().click();
    await pp.waitForTimeout(300);
    const expanded = await count(pp, `${tid('dash-recent')} [data-testid^="dash-recent-t"]:not([data-testid="dash-recent-title"])`);
    record(pvp, 'dashboard', {
      tabVisible: !!tab && tab.x >= 0 && tab.r <= 390,
      allFourKpisAboveFold: !!summaryB && summaryB.b < 760 && !!pPrimary?.painted && Number(pPrimary.text) > 9 && !!pCreated?.painted && !!pDoing?.painted && !!pRate?.painted,
      firstRecentAboveFold: !!firstRowB && firstRowB.b <= 844,
      recentUnderSummary: !!summaryB && !!rc && rc.y > summaryB.b && rc.y - summaryB.b < 24,
      threeRowsDefault: three === 3,
      expands: expanded > 3,
      titlePainted: !!pTitle?.painted && pTitle.w >= 40,
      // 「生成分享图」入口已下线：手机底部那条按钮必须不存在，别又被加回来盖住「最近完成」。
      noShareCta: cta === null,
      noOverflow: pOverflow <= 0,
    }, { tab: tab && `${r1(tab.x)}..${r1(tab.r)}`, summaryB: summaryB && `${r1(summaryB.y)}..${r1(summaryB.b)}`, firstRowB: firstRowB && r1(firstRowB.b), three, expanded, gap: summaryB && rc && r1(rc.y - summaryB.b) });
    if (mode === 'hub') {
      await verifyDayStepper(pp, pvp, 'daily', false);
      await verifyDayStepper(pp, pvp, 'heat', false);
    }
    if (OUT) {
      await pp.locator(tid('dash-recent-expand')).first().click().catch(() => {});
      await pp.waitForTimeout(200);
      await pp.evaluate(() => { const sc = [...document.querySelectorAll('div')].find(d => d.scrollHeight > d.clientHeight + 200 && getComputedStyle(d).overflowY !== 'visible'); if (sc) sc.scrollTop = 760; });
      await pp.waitForTimeout(300);
      await pp.screenshot({ path: join(OUT, `phone-scrolled-${theme}-${mode}.png`) });
    }
    await openDoing(pp, pvp);
    await pctx.close();
  }
}

// ── warm-glow theme visual verification (desktop 1440x900 & phone 390x844, light & dark) ──
for (const theme of ['light', 'dark']) {
  const wvp = `desktop 1440x900 warm-glow ${theme}`;
  const wctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, colorScheme: theme, deviceScaleFactor: 1, timezoneId: 'Asia/Shanghai', locale: 'zh-CN' });
  const wp = await wctx.newPage();
  await wp.clock.install({ time: FIXED_NOW });
  await wp.addInitScript(fixture, 'hub');
  await wp.addInitScript(initScript, { theme });
  await wp.addInitScript(() => { try { localStorage.setItem('theme_style_v1', 'warm-glow'); } catch {} });
  try {
    await open(wp, false);
    if (OUT) await wp.screenshot({ path: join(OUT, `desktop-warm-glow-${theme}.png`) });
    await wp.evaluate(() => { const el = document.querySelector('[data-testid="dash-daily"]'); for (let a = el; a; a = a.parentElement) if (a.scrollHeight > a.clientHeight + 10 && getComputedStyle(a).overflowY !== 'visible') { a.scrollTop = a.scrollHeight; break; } });
    await wp.waitForTimeout(300);
    const heat = await box(wp, tid('dash-heat'));
    const ov = await wp.evaluate(() => document.scrollingElement.scrollWidth - window.innerWidth);
    if (OUT) await wp.screenshot({ path: join(OUT, `desktop-scrolled-warm-glow-${theme}.png`) });
    record(wvp, 'warm-glow', { heatPainted: !!heat && heat.w > 500 && heat.h > 60, noOverflow: ov <= 0 });
  } catch (e) {
    record(wvp, 'open', { opened: false }, { error: String(e).split('\n')[0] });
  }
  await wctx.close();

  const pwvp = `phone 390x844 warm-glow ${theme}`;
  const pwctx = await browser.newContext({ viewport: { width: 390, height: 844 }, colorScheme: theme, deviceScaleFactor: 2, timezoneId: 'Asia/Shanghai', locale: 'zh-CN', userAgent: ANDROID_UA, hasTouch: true });
  const pwp = await pwctx.newPage();
  await pwp.clock.install({ time: FIXED_NOW });
  await pwp.addInitScript(fixture, 'hub');
  await pwp.addInitScript(initScript, { theme });
  await pwp.addInitScript(() => { try { localStorage.setItem('theme_style_v1', 'warm-glow'); } catch {} });
  try {
    await open(pwp, true);
    if (OUT) await pwp.screenshot({ path: join(OUT, `phone-warm-glow-${theme}.png`) });
    await pwp.evaluate(() => { const sc = [...document.querySelectorAll('div')].find(d => d.scrollHeight > d.clientHeight + 200 && getComputedStyle(d).overflowY !== 'visible'); sc?.scrollBy(0, 820); });
    await pwp.waitForTimeout(300);
    const heat = await box(pwp, tid('dash-heat'));
    const ov = await pwp.evaluate(() => document.scrollingElement.scrollWidth - window.innerWidth);
    if (OUT) await pwp.screenshot({ path: join(OUT, `phone-scrolled-warm-glow-${theme}.png`) });
    record(pwvp, 'warm-glow', { heatPainted: !!heat && heat.w > 200 && heat.h > 60, noOverflow: ov <= 0 });
  } catch (e) {
    record(pwvp, 'open', { opened: false }, { error: String(e).split('\n')[0] });
  }
  await pwctx.close();
}
await browser.close();
close();
console.log(`\n${rows.length - failures}/${rows.length} checks passed`);
if (failures) process.exit(1);
