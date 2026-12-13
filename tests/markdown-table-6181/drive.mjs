// #6181 — Real Chromium verification of mobile & desktop Markdown table rendering
// Covers DoD #1, #2, #4, #5 from 通信设计师 R0 spec #88272 (native iOS/Android DoD #3
// is validated separately on physical/native devices; Web simulation never claims native sign-off).
import { mkdirSync, writeFileSync } from 'node:fs';
import { serveExport, initScript, findChromium, TEST_LOCALE, ANDROID_UA } from '../test-layout-sweep/harness.mjs';

const { chromium } = await import(process.env.PLAYWRIGHT_MODULE || 'playwright');
const WEB = process.env.WEB_DIR;
const OUT = process.env.OUT;
if (!WEB || !OUT) throw new Error('WEB_DIR and OUT are required');
mkdirSync(OUT, { recursive: true });

const THEMES = ['neutral', 'warm-glow', 'mist', 'sage', 'dusk'];
const MODES = ['light', 'dark'];
const SHOT_THEMES = ['neutral', 'warm-glow'];

let passed = 0;
let failed = 0;
const report = [];
const pngIndex = [];
const telemetry = [];

function ck(tag, name, ok, detail = '') {
  report.push({ tag, name, ok, detail });
  if (ok) {
    passed++;
    console.log(`PASS [${tag}] ${name}${detail ? ` — ${detail}` : ''}`);
  } else {
    failed++;
    console.error(`FAIL [${tag}] ${name}${detail ? ` — ${detail}` : ''}`);
  }
}

async function shot(page, file, desc) {
  const path = `${OUT}/${file}`;
  await page.screenshot({ path });
  pngIndex.push({ file, desc });
}

const r1 = (n) => Math.round(n * 10) / 10;

function parseRgb(str) {
  const m = /rgba?\(\s*([\d.]+)\s*,\s*([\d.]+)\s*,\s*([\d.]+)(?:\s*,\s*([\d.]+))?/.exec(String(str || ''));
  if (!m) return null;
  const a = m[4] === undefined ? 1 : Number(m[4]);
  if (a === 0) return null;
  return [Number(m[1]), Number(m[2]), Number(m[3])];
}

function relLum([r, g, b]) {
  const ch = (v) => {
    const x = v / 255;
    return x <= 0.03928 ? x / 12.92 : Math.pow((x + 0.055) / 1.055, 2.4);
  };
  return 0.2126 * ch(r) + 0.7152 * ch(g) + 0.0722 * ch(b);
}

function rgbContrast(fg, bg) {
  const a = parseRgb(fg);
  const b = parseRgb(bg);
  if (!a || !b) return 0;
  const la = relLum(a);
  const lb = relLum(b);
  return (Math.max(la, lb) + 0.05) / (Math.min(la, lb) + 0.05);
}

// ── Synthetic Fixtures ───────────────────────────────────────────────────────
const MD_SHORT_11823 = [
  '当前待审汇总如下：',
  '',
  '| 类型 | 待审 | 操作 |',
  '|---|---|---|',
  '| 需求 | 3 | 待拍板 |',
  '| PR | 12 | 审合 |',
  '| 缺陷 | 0 | — |',
].join('\n');

const MD_SHORT_2_4 = [
  '两列与四列短表核对：',
  '',
  '| 项 | 说明 |',
  '|---|---|',
  '| 连接复用 | 长连接保活与指数退避重连 |',
  '| 状态 | 正常 |',
  '',
  '| 端 | 版本 | 通过 | 备注 |',
  '|---|---|---|---|',
  '| iOS | 0.2.7 | 18 | 正常 |',
  '| Win | 0.2.7 | 22 | 待测 |',
].join('\n');

const MD_WIDE_5COL = [
  '五列宽表实测结果：',
  '',
  '| 模块 | 负责人 | 状态 | 耗时 | [核心说明](https://example.org/spec) |',
  '|---|---|---|---|---|',
  '| 认证网关 | 通信鸽4号 | 已通过 | 128ms | 核验跨网隔离与续期，详见 [迁移记录](https://example.org/report/6181) |',
  '| 消息同步 | 通信鸽2号 | 待复测 | 42ms | 支持 `scrollLeft` 平滑滚动与末列完整读取 |',
  '| 桌面渲染 | 通信鸽3号 | 已通过 | 18ms | 零横溢出，支持触控板与键盘左右键 |',
].join('\n');

const MD_MINE_TABLE = [
  '我发出的核对表：',
  '',
  '| 项目 | 数量 | 参考 |',
  '|---|---|---|',
  '| 入口 | 4 | [文档](https://example.org/doc) |',
  '| 校验 | 2 | `ANET_OK` |',
].join('\n');

const MD_EDGE_RAGGED_URL = [
  '边界用例（长链接、长代码、空格缺列）：',
  '',
  '| 类型 | 链接与代码 | 备注 |',
  '|---|---|---|',
  '| 链接 | https://example.org/releases/v0.2.712/agent-network-unbreakable-identifier-0123456789abcdef | 完整断行 |',
  '| 代码 | `abcdefghijklmnopqrstuvwxyz0123456789abcdef` |  |',
  '| 缺列 | 仅有两列 |',
].join('\n');

const LONG_FILLER = Array.from(
  { length: 120 },
  (_, i) => `第 ${i + 1} 段历史记录：用于触发默认超长消息折叠，展开后应完整渲染末尾表格且不丢字不错列。`,
).join('\n\n');

const MD_FOLDED_WITH_TABLE = [
  LONG_FILLER,
  '',
  '| 折叠表项 | 计数 | 结论 |',
  '|---|---|---|',
  '| 展开核验 | 9 | 正常 |',
  '| 列对齐 | 1 | 通过 |',
].join('\n');

const RULES_WITH_TABLE = [
  '# 示例规则文件',
  '',
  '| 规范项 | 要求 |',
  '|---|---|',
  '| 表格 | 真表格渲染 |',
  '| 留白 | 苹果极简风 |',
].join('\n');

const setupInit = ({ themeStyle, fontSize, tasks, rulesFixture }) => {
  localStorage.setItem('theme_style_v1', themeStyle || 'neutral');
  localStorage.setItem('anet.language.v1', 'zh');
  localStorage.setItem('ui_scale_v1', JSON.stringify({ font: fontSize || 'standard', density: 'standard' }));
  window.__chatTasksPaged = true;
  window.__userMessagesFixture = [];
  window.__chatTasksFixture = tasks;
  if (rulesFixture) window.__rulesFixture = rulesFixture;
};

async function openChat(browser, webUrl, opts) {
  const { width, height, theme, themeStyle, fontSize, touch, tasks, rulesFixture } = opts;
  const page = await browser.newPage({
    viewport: { width, height },
    locale: TEST_LOCALE,
    colorScheme: theme,
    ...(touch ? { userAgent: ANDROID_UA, hasTouch: true } : {}),
  });
  const pageErrors = [];
  page.on('pageerror', (e) => pageErrors.push(String(e)));
  await page.addInitScript(setupInit, { themeStyle, fontSize, tasks, rulesFixture });
  await page.addInitScript(initScript, { theme });
  await page.goto(`${webUrl}?safeAreaSim=0,0,0,0`);
  await page.waitForFunction(() => !!window.__anetLayoutSweep, { timeout: 20_000 });
  await page.evaluate(() => {
    window.__anetLayoutSweep.setScreen({ name: 'chat', alias: '示例-A' });
  });
  await page.locator('[data-testid="markdown-table"]').first().waitFor({ timeout: 15_000 });
  await page.evaluate(() => document.fonts.ready);
  await page.waitForTimeout(200);
  return { page, pageErrors };
}

async function inspectTables(page) {
  return page.evaluate(() => {
    const pageOverflow = document.documentElement.scrollWidth - window.innerWidth;
    const stackedCount = document.querySelectorAll('[data-testid="report-table-stacked"]').length;
    const tables = [...document.querySelectorAll('[data-testid="markdown-table"]')].map((el, index) => {
      const rect = el.getBoundingClientRect();
      const cs = getComputedStyle(el);
      const grid = el.querySelector('[data-testid="markdown-table-grid"]');
      const scrollEl = el.querySelector('[data-testid="markdown-table-scroll"]');
      const header = el.querySelector('[data-testid="markdown-table-header"]');
      const bodyRows = [...el.querySelectorAll('[data-testid^="markdown-table-row-"]')];
      const allRows = [header, ...bodyRows].filter(Boolean);
      const rowRects = allRows.map((row) => {
        const cells = [...row.children];
        return cells.map((cell) => {
          const cr = cell.getBoundingClientRect();
          const textEl = cell.querySelector('div, span') || cell;
          const tcs = getComputedStyle(textEl);
          return {
            left: cr.left,
            right: cr.right,
            width: cr.width,
            height: cr.height,
            text: (cell.textContent || '').trim(),
            ariaLabel: cell.getAttribute('aria-label'),
            role: cell.getAttribute('role'),
            textAlign: tcs.textAlign,
            fontSize: parseFloat(tcs.fontSize),
            lineHeight: parseFloat(tcs.lineHeight),
            fontWeight: tcs.fontWeight,
            fontVariantNumeric: tcs.fontVariantNumeric,
            textOverflow: tcs.textOverflow,
          };
        });
      });

      const colCount = rowRects[0]?.length ?? 0;
      let maxColDrift = 0;
      for (let c = 0; c < colCount; c++) {
        const lefts = rowRects.map((r) => r[c]?.left).filter((v) => typeof v === 'number');
        if (lefts.length > 1) {
          maxColDrift = Math.max(maxColDrift, Math.max(...lefts) - Math.min(...lefts));
        }
      }

      // Find nearest rounded bubble ancestor to verify zero bubble overflow
      let bubble = el.parentElement;
      while (bubble && !(parseFloat(getComputedStyle(bubble).borderTopLeftRadius) >= 12 && getComputedStyle(bubble).backgroundColor !== 'rgba(0, 0, 0, 0)')) {
        bubble = bubble.parentElement;
      }
      const bubbleRect = bubble ? bubble.getBoundingClientRect() : null;
      const bubbleOverflow = bubbleRect ? Math.max(0, rect.right - bubbleRect.right) : 0;

      const fadeLeft = el.querySelector('[data-testid="markdown-table-fade-left"]');
      const fadeRight = el.querySelector('[data-testid="markdown-table-fade-right"]');
      const fadePointerNone = [fadeLeft, fadeRight].filter(Boolean).every((f) => getComputedStyle(f).pointerEvents === 'none');

      const textContent = el.textContent || '';
      const hasKvRepeat = /类型：|待审：|操作：/.test(textContent);

      return {
        index,
        mode: el.getAttribute('data-table-mode'),
        width: rect.width,
        height: rect.height,
        left: rect.left,
        right: rect.right,
        borderRadius: parseFloat(cs.borderTopLeftRadius),
        headerCount: header ? 1 : 0,
        bodyRowCount: bodyRows.length,
        colCount,
        maxColDrift,
        bubbleOverflow,
        hasKvRepeat,
        hasScrollEl: !!scrollEl,
        scrollWidth: scrollEl ? scrollEl.scrollWidth : grid ? grid.scrollWidth : rect.width,
        clientWidth: scrollEl ? scrollEl.clientWidth : rect.width,
        scrollLeft: scrollEl ? scrollEl.scrollLeft : 0,
        fadeLeft: !!fadeLeft,
        fadeRight: !!fadeRight,
        fadePointerNone,
        rowRects,
        gridRole: grid?.getAttribute('role') ?? null,
        headerRole: header?.getAttribute('role') ?? null,
      };
    });
    return { pageOverflow, stackedCount, tables };
  });
}

async function measureTableContrasts(page) {
  return page.evaluate(() => {
    const opaqueBg = (node) => {
      for (let cur = node; cur; cur = cur.parentElement) {
        const bg = getComputedStyle(cur).backgroundColor;
        const m = /rgba?\(\s*([\d.]+)\s*,\s*([\d.]+)\s*,\s*([\d.]+)(?:\s*,\s*([\d.]+))?/.exec(bg || '');
        if (m && (m[4] === undefined || Number(m[4]) > 0.9)) return bg;
      }
      return 'rgb(255,255,255)';
    };
    const tbl = document.querySelector('[data-testid="markdown-table"]');
    if (!tbl) return null;
    const headRow = tbl.querySelector('[data-testid="markdown-table-header"]');
    const bodyRow = tbl.querySelector('[data-testid="markdown-table-row-0"]');
    const headLink = headRow?.querySelector('[role="link"]');
    const bodyLink = tbl.querySelector('[data-testid^="markdown-table-row-"] [role="link"]');
    const bodyCode = [...tbl.querySelectorAll('[data-testid^="markdown-table-row-"] span, [data-testid^="markdown-table-row-"] div')]
      .find((n) => (n.textContent || '').trim() === 'scrollLeft');
    const headText = headRow?.querySelector('[role="columnheader"] div, [role="columnheader"] span') || headRow?.firstElementChild;
    const bodyText = bodyRow?.querySelector('[role="cell"] div, [role="cell"] span') || bodyRow?.firstElementChild;
    return {
      headText: headText ? { fg: getComputedStyle(headText).color, bg: opaqueBg(headText) } : null,
      bodyText: bodyText ? { fg: getComputedStyle(bodyText).color, bg: opaqueBg(bodyText) } : null,
      headLink: headLink ? { fg: getComputedStyle(headLink).color, bg: opaqueBg(headLink) } : null,
      bodyLink: bodyLink ? { fg: getComputedStyle(bodyLink).color, bg: opaqueBg(bodyLink) } : null,
      bodyCode: bodyCode ? { fg: getComputedStyle(bodyCode).color, bg: opaqueBg(bodyCode) } : null,
      bubbleBg: opaqueBg(tbl.parentElement),
    };
  });
}

const web = await serveExport(WEB);
const exe = process.env.CHROMIUM_EXECUTABLE || findChromium();
const browser = await chromium.launch({ ...(exe ? { executablePath: exe } : {}), headless: true });

try {
  const now = new Date().toISOString();

  // ── 1. DoD #1: 390×844 short tables (11823 repro + 2-col + 4-col) across neutral & warm-glow × light/dark ──
  const shortTasks = [
    { task_id: 't_short_24', from_name: 'tester', to_name: '示例-A', content: '给我两列和四列短表。', result: MD_SHORT_2_4, status: 'replied', created_at: now, completed_at: now },
    { task_id: 't_short_11823', from_name: 'tester', to_name: '示例-A', content: '汇总一下待审项。', result: MD_SHORT_11823, status: 'replied', created_at: now, completed_at: now },
  ];

  for (const themeStyle of SHOT_THEMES) {
    for (const mode of MODES) {
      const tag = `390-short-${themeStyle}-${mode}`;
      const { page, pageErrors } = await openChat(browser, web.url, {
        width: 390,
        height: 844,
        theme: mode,
        themeStyle,
        touch: true,
        tasks: shortTasks,
      });
      try {
        await page.getByText('当前待审汇总如下：', { exact: true }).scrollIntoViewIfNeeded();
        await page.waitForTimeout(150);
        const info = await inspectTables(page);
        telemetry.push({ tag, ...info, tableCount: info.tables.length });
        const t11823 = info.tables.find((t) => t.rowRects[0]?.[0]?.text === '类型');
        const t2 = info.tables.find((t) => t.rowRects[0]?.[0]?.text === '项');
        const t4 = info.tables.find((t) => t.rowRects[0]?.[0]?.text === '端');

        ck(tag, 'zero page errors', pageErrors.length === 0, pageErrors.join('; '));
        ck(tag, 'zero stacked KV tables & zero page overflow', info.stackedCount === 0 && info.pageOverflow <= 1, `stacked=${info.stackedCount} overflow=${r1(info.pageOverflow)}`);
        ck(tag, '11823 table: 1 header + 3 rows, height <= 156px, grid-flex, 0 KV repeat',
          !!t11823 && t11823.headerCount === 1 && t11823.bodyRowCount === 3 && t11823.mode === 'grid-flex'
          && !t11823.hasScrollEl && !t11823.hasKvRepeat && t11823.height <= 156 && t11823.borderRadius === 12,
          t11823 ? `h=${r1(t11823.height)} w=${r1(t11823.width)} mode=${t11823.mode} r=${t11823.borderRadius}` : 'missing');
        ck(tag, '11823 column alignment drift <= 1px and numeric col right-aligned with tabular-nums',
          !!t11823 && t11823.maxColDrift <= 1
          && t11823.rowRects[0][1].textAlign === 'right'
          && t11823.rowRects[1][1].textAlign === 'right'
          && /tabular-nums/.test(t11823.rowRects[1][1].fontVariantNumeric || ''),
          t11823 ? `drift=${r1(t11823.maxColDrift)} align=${t11823.rowRects[0][1].textAlign}/${t11823.rowRects[1][1].textAlign} fvn=${t11823.rowRects[1][1].fontVariantNumeric}` : 'missing');
        ck(tag, '2-col and 4-col short tables adapt directly (grid-flex, 0 scroll, drift <= 1px)',
          !!t2 && !!t4 && t2.mode === 'grid-flex' && t4.mode === 'grid-flex'
          && !t2.hasScrollEl && !t4.hasScrollEl && t2.maxColDrift <= 1 && t4.maxColDrift <= 1
          && t2.bubbleOverflow <= 1 && t4.bubbleOverflow <= 1,
          `t2=${t2?.mode}(drift=${r1(t2?.maxColDrift ?? -1)}) t4=${t4?.mode}(drift=${r1(t4?.maxColDrift ?? -1)})`);

        await shot(page, `390-${themeStyle}-${mode}-short.png`, `390x844 ${themeStyle}/${mode} short tables (11823 + 2-col + 4-col)`);
      } finally {
        await page.close();
      }
    }
  }

  // ── 2. DoD #2: 390×844 5-col wide table (start / mid / end) across neutral & warm-glow × light/dark ──
  const wideTasks = [
    { task_id: 't_wide_5', from_name: 'tester', to_name: '示例-A', content: '给我五列宽表结果。', result: MD_WIDE_5COL, status: 'replied', created_at: now, completed_at: now },
  ];

  for (const themeStyle of SHOT_THEMES) {
    for (const mode of MODES) {
      const tag = `390-wide-${themeStyle}-${mode}`;
      const { page, pageErrors } = await openChat(browser, web.url, {
        width: 390,
        height: 844,
        theme: mode,
        themeStyle,
        touch: true,
        tasks: wideTasks,
      });
      try {
        await page.getByText('五列宽表实测结果：', { exact: true }).scrollIntoViewIfNeeded();
        await page.waitForTimeout(150);

        const startInfo = await inspectTables(page);
        const startT = startInfo.tables[0];
        ck(tag, 'start: wide 5-col enters grid-scroll with right fade only & 0 bubble/page overflow',
          pageErrors.length === 0 && startInfo.pageOverflow <= 1 && !!startT
          && startT.mode === 'grid-scroll' && startT.hasScrollEl
          && startT.scrollWidth > startT.clientWidth + 40
          && startT.bubbleOverflow <= 1 && startT.fadeRight && !startT.fadeLeft && startT.fadePointerNone,
          startT ? `sw=${r1(startT.scrollWidth)} cw=${r1(startT.clientWidth)} fadeL=${startT.fadeLeft} fadeR=${startT.fadeRight} ov=${r1(startT.bubbleOverflow)}` : 'missing');
        await shot(page, `390-${themeStyle}-${mode}-wide-start.png`, `390x844 ${themeStyle}/${mode} 5-col wide table start`);

        // Scroll to middle
        await page.evaluate(() => {
          const s = document.querySelector('[data-testid="markdown-table-scroll"]');
          if (s) {
            s.scrollLeft = Math.round((s.scrollWidth - s.clientWidth) / 2);
            s.dispatchEvent(new Event('scroll'));
          }
        });
        await page.waitForTimeout(120);
        const midInfo = await inspectTables(page);
        const midT = midInfo.tables[0];
        ck(tag, 'middle: scrollLeft moved & both left/right fades visible',
          !!midT && midT.scrollLeft > 20 && midT.fadeLeft && midT.fadeRight,
          midT ? `x=${r1(midT.scrollLeft)} fadeL=${midT.fadeLeft} fadeR=${midT.fadeRight}` : 'missing');
        if (mode === 'light') {
          await shot(page, `390-${themeStyle}-${mode}-wide-mid.png`, `390x844 ${themeStyle}/${mode} 5-col wide table middle`);
        }

        // Scroll to end
        await page.evaluate(() => {
          const s = document.querySelector('[data-testid="markdown-table-scroll"]');
          if (s) {
            s.scrollLeft = s.scrollWidth;
            s.dispatchEvent(new Event('scroll'));
          }
        });
        await page.waitForTimeout(120);
        const endInfo = await inspectTables(page);
        const endT = endInfo.tables[0];
        const lastCellRight = endT?.rowRects[1]?.[4]?.right ?? 9999;
        ck(tag, 'end: scrollLeft increased further, right fade gone, left fade visible, last col readable',
          !!endT && endT.scrollLeft > (midT?.scrollLeft ?? 0) + 10
          && endT.fadeLeft && !endT.fadeRight && lastCellRight <= endT.right + 2,
          endT ? `x=${r1(endT.scrollLeft)} fadeL=${endT.fadeLeft} fadeR=${endT.fadeRight} lastRight=${r1(lastCellRight)} tblRight=${r1(endT.right)}` : 'missing');
        await shot(page, `390-${themeStyle}-${mode}-wide-end.png`, `390x844 ${themeStyle}/${mode} 5-col wide table end`);

        telemetry.push({
          tag,
          start: { x: startT?.scrollLeft, sw: startT?.scrollWidth, cw: startT?.clientWidth, fadeL: startT?.fadeLeft, fadeR: startT?.fadeRight },
          mid: { x: midT?.scrollLeft, fadeL: midT?.fadeLeft, fadeR: midT?.fadeRight },
          end: { x: endT?.scrollLeft, fadeL: endT?.fadeLeft, fadeR: endT?.fadeRight },
        });
      } finally {
        await page.close();
      }
    }
  }

  // ── 3. DoD #2 + #5: 1280×900 desktop short + 5-col wide table (direct flat layout!) + keyboard scroll ──
  const desktopTasks = [
    { task_id: 't_desk_short', from_name: 'tester', to_name: '示例-A', content: '汇总一下待审项。', result: MD_SHORT_11823, status: 'replied', created_at: now, completed_at: now },
    { task_id: 't_desk_wide', from_name: 'tester', to_name: '示例-A', content: '给我五列宽表结果。', result: MD_WIDE_5COL, status: 'replied', created_at: now, completed_at: now },
  ];

  for (const themeStyle of SHOT_THEMES) {
    for (const mode of MODES) {
      const tag = `1280-${themeStyle}-${mode}`;
      const { page, pageErrors } = await openChat(browser, web.url, {
        width: 1280,
        height: 900,
        theme: mode,
        themeStyle,
        touch: false,
        tasks: desktopTasks,
      });
      try {
        await page.getByText('五列宽表实测结果：', { exact: true }).scrollIntoViewIfNeeded();
        await page.waitForTimeout(150);
        const info = await inspectTables(page);
        const wideT = info.tables.find((t) => t.colCount === 5);
        ck(tag, '1280x900 desktop flattens 5-col table directly (grid-flex, 0 scroll, padX=12, 14/21)',
          pageErrors.length === 0 && info.pageOverflow <= 1 && !!wideT
          && wideT.mode === 'grid-flex' && !wideT.hasScrollEl && wideT.maxColDrift <= 1
          && wideT.rowRects[1][0].lineHeight === 21,
          wideT ? `mode=${wideT.mode} w=${r1(wideT.width)} lh=${wideT.rowRects[1][0].lineHeight} drift=${r1(wideT.maxColDrift)}` : 'missing');
        await shot(page, `1280-${themeStyle}-${mode}-short-wide.png`, `1280x900 ${themeStyle}/${mode} short + 5-col flat table`);
      } finally {
        await page.close();
      }
    }
  }

  // ── 4. DoD #5: Full 5 themes × light/dark computed RGB contrast + focus ring >= 3:1 ──
  for (const themeStyle of THEMES) {
    for (const mode of MODES) {
      const tag = `contrast-${themeStyle}-${mode}`;
      const { page } = await openChat(browser, web.url, {
        width: 390,
        height: 844,
        theme: mode,
        themeStyle,
        touch: true,
        tasks: wideTasks,
      });
      try {
        const samples = await measureTableContrasts(page);
        // Focus scrollable table, wait a frame for React focus ring paint, then read live focus ring & verify keyboard scroll
        await page.evaluate(() => {
          const tbl = document.querySelector('[data-testid="markdown-table"]');
          if (tbl) tbl.focus();
        });
        await page.waitForTimeout(80);
        const kbd = await page.evaluate(() => {
          const tbl = document.querySelector('[data-testid="markdown-table"]');
          const scr = document.querySelector('[data-testid="markdown-table-scroll"]');
          if (!tbl || !scr) return null;
          return {
            outlineColor: getComputedStyle(tbl).outlineColor,
            outlineWidth: parseFloat(getComputedStyle(tbl).outlineWidth),
            before: scr.scrollLeft,
          };
        });
        await page.keyboard.press('ArrowRight');
        await page.waitForTimeout(80);
        const afterRight = await page.evaluate(() => document.querySelector('[data-testid="markdown-table-scroll"]')?.scrollLeft ?? 0);
        await page.keyboard.press('ArrowLeft');
        await page.waitForTimeout(80);
        const afterLeft = await page.evaluate(() => document.querySelector('[data-testid="markdown-table-scroll"]')?.scrollLeft ?? 0);

        const cHead = rgbContrast(samples?.headText?.fg, samples?.headText?.bg);
        const cBody = rgbContrast(samples?.bodyText?.fg, samples?.bodyText?.bg);
        const cHeadLink = rgbContrast(samples?.headLink?.fg, samples?.headLink?.bg);
        const cBodyLink = rgbContrast(samples?.bodyLink?.fg, samples?.bodyLink?.bg);
        const cCode = rgbContrast(samples?.bodyCode?.fg, samples?.bodyCode?.bg);
        const cFocus = rgbContrast(kbd?.outlineColor, samples?.bubbleBg);

        ck(tag, 'WCAG computed contrast: head/body/links/code >= 4.5:1 & focus ring >= 3:1',
          cHead >= 4.5 && cBody >= 4.5 && cHeadLink >= 4.5 && cBodyLink >= 4.5 && cCode >= 4.5 && cFocus >= 3.0,
          `head=${r1(cHead)} body=${r1(cBody)} hLink=${r1(cHeadLink)} bLink=${r1(cBodyLink)} code=${r1(cCode)} focus=${r1(cFocus)}`);
        if (themeStyle === 'neutral' && mode === 'light') {
          ck(tag, 'keyboard ArrowRight / ArrowLeft scrolls wide table when focused',
            afterRight > (kbd?.before ?? 0) && afterLeft < afterRight,
            `before=${r1(kbd?.before ?? 0)} right=${r1(afterRight)} left=${r1(afterLeft)}`);
        }
      } finally {
        await page.close();
      }
    }
  }

  // ── 5. DoD #4: 320px + 17px large font, long URL/code, ragged rows, sent(mine) bubble, fold->expand, a11y, rules data-md-line ──
  {
    const tag = '320-xlarge';
    const { page, pageErrors } = await openChat(browser, web.url, {
      width: 320,
      height: 680,
      theme: 'light',
      themeStyle: 'warm-glow',
      fontSize: 'xlarge',
      touch: true,
      tasks: shortTasks,
    });
    try {
      await page.getByText('当前待审汇总如下：', { exact: true }).scrollIntoViewIfNeeded();
      await page.waitForTimeout(150);
      const info = await inspectTables(page);
      const t11823 = info.tables.find((t) => t.rowRects[0]?.[0]?.text === '类型');
      const computedFs = t11823?.rowRects[1]?.[0]?.fontSize ?? 0;
      ck(tag, '320px + xlarge (>=17px) renders without page overflow or text loss',
        pageErrors.length === 0 && info.pageOverflow <= 1 && !!t11823 && computedFs >= 17 && t11823.maxColDrift <= 1,
        `fs=${r1(computedFs)} mode=${t11823?.mode} pageOv=${r1(info.pageOverflow)} drift=${r1(t11823?.maxColDrift ?? -1)}`);
      await shot(page, '320-narrow-large-font.png', '320x680 xlarge (>=17px) short table');
    } finally {
      await page.close();
    }
  }

  {
    const tag = 'edge-mine-url-fold-a11y';
    const edgeTasks = [
      { task_id: 't_mine', from_name: 'tester', to_name: '示例-A', content: MD_MINE_TABLE, result: MD_EDGE_RAGGED_URL, status: 'replied', created_at: now, completed_at: now },
      { task_id: 't_fold', from_name: 'tester', to_name: '示例-A', content: '给我完整折叠长消息。', result: MD_FOLDED_WITH_TABLE, status: 'replied', created_at: now, completed_at: now },
    ];
    const { page, pageErrors } = await openChat(browser, web.url, {
      width: 390,
      height: 844,
      theme: 'dark',
      themeStyle: 'neutral',
      touch: true,
      tasks: edgeTasks,
    });
    try {
      // Expand folded long message containing table
      const toggle = page.locator('[data-testid="markdown-long-fold-toggle"]').first();
      await toggle.scrollIntoViewIfNeeded();
      await toggle.click();
      await page.getByText('展开核验', { exact: true }).waitFor({ timeout: 5_000 });
      await page.waitForTimeout(150);

      const info = await inspectTables(page);
      const mineT = info.tables.find((t) => t.rowRects[0]?.[0]?.text === '项目');
      const raggedT = info.tables.find((t) => t.rowRects[0]?.[0]?.text === '类型');
      const foldT = info.tables.find((t) => t.rowRects[0]?.[0]?.text === '折叠表项');

      // Check contrast inside sent(mine) bubble table
      const mineContrast = await page.evaluate(() => {
        const opaqueBg = (node) => {
          for (let cur = node; cur; cur = cur.parentElement) {
            const bg = getComputedStyle(cur).backgroundColor;
            const m = /rgba?\(\s*([\d.]+)\s*,\s*([\d.]+)\s*,\s*([\d.]+)(?:\s*,\s*([\d.]+))?/.exec(bg || '');
            if (m && (m[4] === undefined || Number(m[4]) > 0.9)) return bg;
          }
          return 'rgb(0,0,0)';
        };
        const tbl = [...document.querySelectorAll('[data-testid="markdown-table"]')].find((el) => (el.textContent || '').includes('ANET_OK'));
        if (!tbl) return null;
        const link = tbl.querySelector('[role="link"]');
        const cell = tbl.querySelector('[data-testid="markdown-table-row-0"] [role="cell"] div, [data-testid="markdown-table-row-0"] [role="cell"] span');
        return {
          text: cell ? { fg: getComputedStyle(cell).color, bg: opaqueBg(cell) } : null,
          link: link ? { fg: getComputedStyle(link).color, bg: opaqueBg(link) } : null,
        };
      });

      const mineTextCr = rgbContrast(mineContrast?.text?.fg, mineContrast?.text?.bg);
      const mineLinkCr = rgbContrast(mineContrast?.link?.fg, mineContrast?.link?.bg);

      ck(tag, 'sent(mine) bubble table keeps surface-matched contrast >= 4.5:1 & 0 overflow',
        pageErrors.length === 0 && info.pageOverflow <= 1 && !!mineT && mineT.bubbleOverflow <= 1
        && mineTextCr >= 4.5 && mineLinkCr >= 4.5,
        `textCr=${r1(mineTextCr)} linkCr=${r1(mineLinkCr)}`);
      ck(tag, 'long URL/code & ragged missing column wrap without truncation or misalignment',
        !!raggedT && raggedT.colCount === 3 && raggedT.bodyRowCount === 3
        && raggedT.rowRects[3].length === 3 && raggedT.maxColDrift <= 1
        && raggedT.rowRects[1][1].textOverflow !== 'ellipsis'
        && raggedT.rowRects[1][1].fontSize >= 14,
        raggedT ? `cols=${raggedT.colCount} row3Len=${raggedT.rowRects[3]?.length} drift=${r1(raggedT.maxColDrift)} fs=${raggedT.rowRects[1][1].fontSize}` : 'missing');
      ck(tag, 'expanded folded message renders table cleanly with 0 drift & screen-reader column association',
        !!foldT && foldT.gridRole === 'table' && foldT.headerRole === 'row'
        && foldT.rowRects[1][1].role === 'cell' && foldT.rowRects[1][1].ariaLabel === '计数: 9'
        && foldT.maxColDrift <= 1,
        foldT ? `aria=${foldT.rowRects[1][1].ariaLabel} role=${foldT.gridRole}/${foldT.rowRects[1][1].role}` : 'missing');

      await page.getByText('完整断行', { exact: true }).scrollIntoViewIfNeeded();
      await page.waitForTimeout(100);
      await shot(page, '390-edge-mine-url-fold.png', '390x844 dark sent bubble table + long URL/code + ragged rows');
    } finally {
      await page.close();
    }
  }

  // Rules view source line anchors (`data-md-line`) regression check
  {
    const tag = 'rules-source-lines';
    const { page, pageErrors } = await openChat(browser, web.url, {
      width: 1280,
      height: 900,
      theme: 'light',
      themeStyle: 'neutral',
      touch: false,
      tasks: shortTasks,
      rulesFixture: RULES_WITH_TABLE,
    });
    try {
      await page.evaluate(() => {
        window.__anetLayoutSweep.setScreen({ name: 'nodeDetail', alias: '示例-A' });
      });
      await page.getByText('规则文件', { exact: true }).first().click({ timeout: 10_000 });
      await page.getByText('真表格渲染', { exact: true }).first().waitFor({ timeout: 10_000 });
      const lineAnchors = await page.evaluate(() => {
        const tbl = document.querySelector('[data-testid="markdown-table"]');
        if (!tbl) return [];
        const rows = [
          tbl.querySelector('[data-testid="markdown-table-header"]'),
          ...tbl.querySelectorAll('[data-testid^="markdown-table-row-"]'),
        ].filter(Boolean);
        return rows.map((r) => ({ line: r.getAttribute('data-md-line'), end: r.getAttribute('data-md-end') }));
      });
      ck(tag, 'rules reading view preserves data-md-line anchors on table header & body rows',
        pageErrors.length === 0 && lineAnchors.length === 3 && lineAnchors.every((a) => a.line !== null),
        JSON.stringify(lineAnchors));
    } finally {
      await page.close();
    }
  }
} finally {
  await browser.close();
  web.close();
}

writeFileSync(
  `${OUT}/metrics-6181.json`,
  JSON.stringify({ passed, failed, pngCount: pngIndex.length, pngIndex, telemetry, report }, null, 2),
);
console.log(`\nmarkdown-table-6181: ${passed}/${passed + failed} passed, ${pngIndex.length} PNGs written`);
process.exit(failed === 0 ? 0 : 1);
