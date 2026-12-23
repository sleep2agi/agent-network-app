// #6186 — 节点详情页移动端重设计 + 职责介绍收敛 + 10 主题真实 DOM 对比度 Chromium 实测驱动。
//
// 完整覆盖 #88304 全部 5 条 DoD 与 ≥16 张同 HEAD 截图：
//   - 01–12: neutral & warm-glow × light & dark × (390 概览首屏, 390 全部分区 Sheet, 1280 桌面左栏+居中右栏)
//   - 13: 320px 宽 + 17px 大字号 + 超长别名 + 未知运行时 + 离线/降级（零横溢出、状态不截断）
//   - 14: 390px 选中「运行日志」（单行选择器切区 + 规则脏草稿 guardLeave + readOnly 隐藏危险操作）
//   - 15: 390px 真实额度态（Grok 周额度剩余 74% 位于职责卡与 Token 卡之间、首屏可见、头部 0 胶囊）
//   - 16: 390px 职责介绍编辑态（仅编辑态单次提示、长文两行折叠展开、409 冲突重试、缺 description 键隐藏）
//   - 10 主题（5 theme_style × light/dark）真实 DOM 叠色对比度校验（文字/状态 ≥4.5:1、图标/2px 聚焦框 ≥3:1、按压零降透明）
import assert from 'node:assert/strict';
import { mkdirSync } from 'node:fs';
import { serveExport, initScript, findChromium, ANDROID_UA, TEST_LOCALE } from '../test-layout-sweep/harness.mjs';

const { chromium } = await import(process.env.PLAYWRIGHT_MODULE || 'playwright');
const WEB = process.env.WEB_DIR;
if (!WEB) throw new Error('need WEB_DIR (expo web export)');
const OUT = process.env.OUT || process.env.SHOT_DIR || '/tmp/node-detail-6186-shots';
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

const fixtureInit = ({
  themeStyle = 'neutral',
  themeMode = 'light',
  largeFont = false,
  quotaMode = 'none',
  aliasMode = 'standard',
  hasDescription = true,
  initialDescription = null,
  withDegraded = false,
}) => {
  try {
    localStorage.setItem('anet.language.v1', 'zh');
    localStorage.setItem('theme_mode_v1', themeMode);
    localStorage.setItem('theme_style_v1', themeStyle);
    if (largeFont) {
      localStorage.setItem('ui_scale_v1', JSON.stringify({ fontSize: 'large', density: 'comfortable' }));
    } else {
      localStorage.removeItem('ui_scale_v1');
    }
  } catch {}

  const now = Date.now();
  const nowIso = new Date(now).toISOString();
  const resetFuture = new Date(now + (5 * 24 * 60 + 51) * 60_000).toISOString();

  const aliasA = aliasMode === 'long'
    ? '超长节点别名测试-移动端窄屏大字号不溢出验证-01'
    : '通信测试节点';
  const runtimeA = aliasMode === 'long'
    ? 'custom-runner-v9'
    : aliasMode === 'empty-runtime'
      ? ''
      : 'grok-sdk';
  const modelA = aliasMode === 'long'
    ? 'grok-4.20-super-long-reasoning-preview-202612'
    : 'grok-4.20';
  const statusA = aliasMode === 'long' ? 'offline' : 'working';

  const grokQuota = quotaMode === 'weekly74'
    ? {
        status: 'ok',
        observed_at: new Date(now - 20_000).toISOString(),
        source: 'acp_billing',
        balance_exhausted: false,
        billing_cycle: 'weekly',
        remaining_pct: 74,
        used_pct: 26,
        resets_at: resetFuture,
        remaining_usd: null,
        limit_usd: null,
        detail_code: null,
      }
    : null;

  let descriptionVal = initialDescription;
  let attrsRev = 3;
  let rulesContent = '# AGENTS.md\n\n这是示例规则文件正文。';
  window.__nd6186 = {
    aliasA,
    conflictOnce: false,
    attrPuts: [],
    copiedTexts: [],
  };

  // Intercept clipboard writes cleanly so headless Chromium can assert both copy actions
  try {
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: {
        writeText: async (text) => {
          window.__nd6186.copiedTexts.push(String(text));
        },
        readText: async () => window.__nd6186.copiedTexts[window.__nd6186.copiedTexts.length - 1] || '',
      },
    });
  } catch {}

  window.__sessionsPatch = (sessions) => {
    const a = sessions.find(s => s.alias === '示例-A');
    if (a) {
      a.alias = aliasA;
      a.node_id = 'n_sweep_a';
      a.status = statusA;
      a.runtime = runtimeA;
      a.agent = runtimeA || 'agent-node';
      a.model = modelA;
      a.version = '2.5.0-preview.246';
      a.hostname = 'prod-hz-worker-09.internal';
      a.updated_at = nowIso;
      a.skills_capable = true;
      a.rules_file_capable = true;
      a.files_capable = true;
      a.logs_capable = true;
      a.node_secrets_capable = true;
      if (aliasMode === 'long' || withDegraded) {
        a.degraded = [{ layer: 'model_auth', label: '需要重新登录', reason: 'revoked' }];
      } else {
        delete a.degraded;
      }
      if (grokQuota) a.grok_quota = grokQuota;
      else delete a.grok_quota;
    }
  };

  window.__routeOverride = (u, bodyText, method) => {
    const reqMethod = String(method || 'GET').toUpperCase();
    const p = u.pathname;
    const nodeA = {
      node_id: 'n_sweep_a',
      alias: aliasA,
      node_name: aliasA,
      lifecycle_state: statusA === 'offline' ? 'stopped' : 'running',
      lifecycle_controllable: true,
      lifecycle_daemon_node_id: 'n_daemon_1',
      runtime: runtimeA,
      model: modelA,
      version: '2.5.0-preview.246',
      hostname: 'prod-hz-worker-09.internal',
      workdir: '/srv/anet/workspaces/client-ui',
      department_id: 'd_client',
      created_by_node_id: 'n_admin_seed',
      created_by_alias: '通信主控',
      viewer_can: { permission_mode: true },
      permission_mode: 'normal',
      skills_capable: true,
      rules_file_capable: true,
      files_capable: true,
      logs_capable: true,
      node_secrets_capable: true,
      attrs_revision: attrsRev,
      config_revision: 5,
      grok_quota: grokQuota,
      ...(hasDescription ? { description: descriptionVal } : {}),
    };

    if (p === '/api/nodes') {
      return { ok: true, count: 1, nodes: [nodeA] };
    }
    if (p === '/api/nodes/n_sweep_a/attrs' && reqMethod === 'PUT') {
      const b = JSON.parse(bodyText || '{}');
      window.__nd6186.attrPuts.push(b);
      if (window.__nd6186.conflictOnce) {
        window.__nd6186.conflictOnce = false;
        attrsRev += 1;
        return { __status: 409, ok: false, error: 'attrs_revision_conflict', current_attrs_revision: attrsRev };
      }
      if (b.base_attrs_revision !== attrsRev) {
        return { __status: 409, ok: false, error: 'attrs_revision_conflict', current_attrs_revision: attrsRev };
      }
      descriptionVal = b.description ?? null;
      attrsRev += 1;
      return { ok: true, node_id: 'n_sweep_a', alias: aliasA, description: descriptionVal, attrs_revision: attrsRev };
    }
    if (p === '/api/token-usage' || p.startsWith('/api/token-usage/')) {
      const h24Node = {
        node_id: 'n_sweep_a',
        alias: aliasA,
        input_tokens: 120000,
        output_tokens: 64200,
        cache_read_tokens: 480000,
        turns: 18,
        cost_usd: 0.42,
      };
      const d7Node = {
        node_id: 'n_sweep_a',
        alias: aliasA,
        input_tokens: 800000,
        output_tokens: 440000,
        cache_read_tokens: 2600000,
        turns: 96,
        cost_usd: 2.86,
      };
      return {
        ok: true,
        network_id: 'net-sweep',
        windows: {
          h24: { nodes: [h24Node] },
          d7: { nodes: [d7Node] },
        },
      };
    }
    if (p.includes('/departments')) {
      return {
        ok: true,
        departments: [
          { id: 'd_anet', name: 'ANet', parent_id: null, leader_user_id: null, sort: 0, viewer_can: { manage: true, create_child: true }, member_count: 1 },
          { id: 'd_client', name: '客户端团队', parent_id: 'd_anet', leader_user_id: null, sort: 1, viewer_can: { manage: true, create_child: false }, member_count: 1 },
        ],
        members: [],
      };
    }
    if (p === '/api/nodes/n_sweep_a/logs') {
      return {
        ok: true,
        lines: [
          '2026-12-13T18:00:01Z INFO agent-node ready alias=' + aliasA,
          '2026-12-13T18:01:12Z INFO task completed id=t_6186_1',
        ],
        total_lines: 2,
      };
    }
    if (p === '/api/nodes/n_sweep_a/rules-file') {
      if (reqMethod === 'PUT') {
        const b = JSON.parse(bodyText || '{}');
        rulesContent = b.content ?? rulesContent;
        return { ok: true, file: 'AGENTS.md', content: rulesContent };
      }
      return { ok: true, file: 'AGENTS.md', content: rulesContent, writable: true };
    }
    return undefined;
  };
};

async function openNodeDetail({
  viewport,
  phone,
  themeStyle = 'neutral',
  themeMode = 'light',
  largeFont = false,
  quotaMode = 'none',
  aliasMode = 'standard',
  hasDescription = true,
  initialDescription = null,
  readOnly = false,
  withDegraded = false,
}) {
  const ctx = await browser.newContext({
    viewport,
    colorScheme: themeMode,
    locale: TEST_LOCALE,
    deviceScaleFactor: 2,
    ...(phone ? { userAgent: ANDROID_UA, hasTouch: true } : {}),
  });
  const page = await ctx.newPage();
  const pageErrors = [];
  page.on('pageerror', e => pageErrors.push(e.message.split('\n')[0]));
  await page.addInitScript(initScript, { theme: themeMode });
  await page.addInitScript(fixtureInit, {
    themeStyle,
    themeMode,
    largeFont,
    quotaMode,
    aliasMode,
    hasDescription,
    initialDescription,
    withDegraded,
  });
  await page.goto(`${web.url}?safeAreaSim=0,0,0,0`);
  await page.waitForFunction(() => !!window.__anetLayoutSweep, null, { timeout: 25_000 });
  const targetAlias = await page.evaluate(() => window.__nd6186.aliasA);
  await page.evaluate(({ alias, ro }) => {
    window.__anetLayoutSweep.setScreen({ name: ro ? 'nodeInfo' : 'nodeDetail', alias });
  }, { alias: targetAlias, ro: readOnly });
  await page.locator(tid('node-detail-header-card')).waitFor({ state: 'visible', timeout: 15_000 });
  await page.locator(tid('node-section-nav')).waitFor({ state: 'visible', timeout: 15_000 });
  await page.waitForTimeout(350);
  return { ctx, page, pageErrors, targetAlias };
}

// Helper: move real keyboard focus (:focus-visible=true in Blink) onto selector via Tab / Shift+Tab
async function keyboardFocus(page, selector) {
  await page.locator(selector).focus();
  await page.keyboard.press('Tab');
  await page.keyboard.press('Shift+Tab');
  await page.waitForTimeout(40);
}

// Helper: measure real DOM composited WCAG contrast for an element (text or border/icon)
async function measureRealDomContrast(page, selector, opts = {}) {
  return page.evaluate(({ sel, mode }) => {
    const parseColor = (str) => {
      if (!str || str === 'transparent') return [0, 0, 0, 0];
      const m = str.match(/rgba?\(\s*([\d.]+)\s*,\s*([\d.]+)\s*,\s*([\d.]+)(?:\s*,\s*([\d.]+))?\s*\)/);
      if (!m) return [0, 0, 0, 0];
      return [+m[1], +m[2], +m[3], m[4] === undefined ? 1 : +m[4]];
    };
    const compositeOver = (fg, bg) => {
      const a = fg[3];
      return [
        fg[0] * a + bg[0] * (1 - a),
        fg[1] * a + bg[1] * (1 - a),
        fg[2] * a + bg[2] * (1 - a),
        1,
      ];
    };
    const resolveBg = (el) => {
      const layers = [];
      let cur = el;
      while (cur && cur.nodeType === 1) {
        const cs = getComputedStyle(cur);
        const bg = parseColor(cs.backgroundColor);
        const op = parseFloat(cs.opacity || '1');
        if (bg[3] > 0) layers.push([bg[0], bg[1], bg[2], bg[3] * op]);
        cur = cur.parentElement;
      }
      let out = [255, 255, 255, 1];
      for (let i = layers.length - 1; i >= 0; i--) {
        out = compositeOver(layers[i], out);
      }
      return out;
    };
    const lum = ([r, g, b]) => {
      const ch = [r, g, b].map(v => {
        const s = v / 255;
        return s <= 0.03928 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
      });
      return 0.2126 * ch[0] + 0.7152 * ch[1] + 0.0722 * ch[2];
    };
    const ratio = (c1, c2) => {
      const l1 = lum(c1);
      const l2 = lum(c2);
      return (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05);
    };

    const el = document.querySelector(sel);
    if (!el) return null;
    const cs = getComputedStyle(el);
    const bg = resolveBg(el);
    const parentBg = el.parentElement ? resolveBg(el.parentElement) : bg;
    if (mode === 'focusRing') {
      const bs = cs.boxShadow || '';
      const colorMatch = bs.match(/rgba?\([^)]+\)/);
      const ringColor = colorMatch ? parseColor(colorMatch[0]) : null;
      if (!ringColor) return { ratio: 0, boxShadow: bs, opacity: parseFloat(cs.opacity || '1') };
      const fgComp = compositeOver(ringColor, bg);
      return { ratio: ratio(fgComp, bg), boxShadow: bs, opacity: parseFloat(cs.opacity || '1') };
    }
    if (mode === 'dot') {
      const dotColor = parseColor(cs.backgroundColor);
      const comp = compositeOver(dotColor, parentBg);
      return { ratio: ratio(comp, parentBg), opacity: parseFloat(cs.opacity || '1') };
    }
    const fgRaw = parseColor(cs.color);
    const op = parseFloat(cs.opacity || '1');
    const fgComp = compositeOver([fgRaw[0], fgRaw[1], fgRaw[2], fgRaw[3] * op], bg);
    return { ratio: ratio(fgComp, bg), opacity: op, fg: cs.color, bg: `rgb(${bg.slice(0, 3).map(Math.round).join(',')})` };
  }, { sel: selector, mode: opts.mode || 'text' });
}

try {
  // ═══════════════════════════════════════════════════════════════════════════
  // Part A: 12 Core PNGs — neutral & warm-glow × light & dark × (390 overview, 390 sheet, 1280 desktop)
  // ═══════════════════════════════════════════════════════════════════════════
  let shotSeq = 1;
  const pad2 = (n) => String(n).padStart(2, '0');

  for (const themeStyle of ['neutral', 'warm-glow']) {
    for (const themeMode of ['light', 'dark']) {
      // A1 & A2: 390×844 Phone Overview + Section Sheet
      const { ctx, page, pageErrors } = await openNodeDetail({
        viewport: { width: 390, height: 844 },
        phone: true,
        themeStyle,
        themeMode,
        quotaMode: 'none',
        aliasMode: 'standard',
      });
      try {
        await page.locator(tid('node-overview-token-usage')).waitFor({ state: 'visible', timeout: 10_000 });
        await page.waitForTimeout(250);
        const ovShot = `${pad2(shotSeq++)}-390-${themeStyle}-${themeMode}-overview.png`;
        await page.screenshot({ path: `${OUT}/${ovShot}` });

        const m = await page.evaluate(() => {
          const box = (id) => {
            const el = document.querySelector(`[data-testid="${id}"]`);
            if (!el) return null;
            const r = el.getBoundingClientRect();
            return { x: r.left, r: r.right, y: r.top, b: r.bottom, w: r.width, h: r.height };
          };
          const header = box('node-detail-header-card');
          const more = box('node-header-more');
          const picker = box('node-section-picker-trigger');
          const desc = box('node-description');
          const tok = box('node-overview-token-usage');
          const facts = box('node-overview-facts-card');
          const brandText = (document.querySelector('[data-testid="node-header-subline"]')?.textContent || '').replace(/\u00a0/g, ' ').trim();
          const statusText = (document.querySelector('[data-testid="node-header-status"]')?.textContent || '').trim();
          const logoPills = document.querySelectorAll('[data-testid^="node-detail-runtime-logo-"]').length;
          const headerQuotaPills = document.querySelectorAll('[data-testid^="node-header-"][data-testid$="-quota"], [data-testid="node-header-token-usage"]').length;
          const editHints = document.querySelectorAll('[data-testid="node-description-edit-hint"]').length;
          const quotaCards = document.querySelectorAll('[data-testid="node-overview-grok-quota"], [data-testid="node-overview-codex-quota"], [data-testid="node-overview-agy-quota"]').length;
          const pickerAria = document.querySelector('[data-testid="node-section-picker-trigger"]')?.getAttribute('aria-label') || '';
          return {
            header, more, picker, desc, tok, facts,
            brandText, statusText, logoPills, headerQuotaPills, editHints, quotaCards, pickerAria,
            overflow: document.documentElement.scrollWidth - document.documentElement.clientWidth,
          };
        });

        ck(`390/${themeStyle}/${themeMode} header height ≤ 76px, 0 logo/quota pills, Grok · grok-4.20 + 工作中`,
          !!m.header && m.header.h <= 76.5
          && m.logoPills === 0
          && m.headerQuotaPills === 0
          && m.brandText === 'Grok · grok-4.20'
          && m.statusText === '工作中'
          && !!m.more && m.more.w >= 43.5 && m.more.h >= 43.5,
          JSON.stringify({ header: m.header, more: m.more, brandText: m.brandText, statusText: m.statusText, logoPills: m.logoPills }));

        ck(`390/${themeStyle}/${themeMode} empty desc ≤ 54px (52px), 0 editHint, TokenUsageCard top ≤ 320px, 0 quota placeholder, aligned edges ≤ 1.5px`,
          !!m.picker && m.picker.h >= 47.5
          && !!m.desc && m.desc.h <= 54
          && m.editHints === 0
          && m.quotaCards === 0
          && !!m.tok && m.tok.y <= 320
          && !!m.facts
          && Math.abs(m.picker.x - m.desc.x) <= 1.5
          && Math.abs(m.picker.r - m.desc.r) <= 1.5
          && Math.abs(m.picker.x - m.tok.x) <= 1.5
          && Math.abs(m.picker.r - m.tok.r) <= 1.5
          && Math.abs(m.picker.x - m.facts.x) <= 1.5
          && Math.abs(m.picker.r - m.facts.r) <= 1.5
          && m.pickerAria.includes('概览')
          && m.overflow <= 1,
          JSON.stringify({ picker: m.picker, desc: m.desc, tok: m.tok, facts: m.facts, overflow: m.overflow }));

        // Open Section Picker Bottom Sheet
        await page.locator(tid('node-section-picker-trigger')).focus();
        await page.locator(tid('node-section-picker-trigger')).click();
        await page.locator(tid('node-section-sheet')).waitFor({ state: 'visible', timeout: 8000 });
        await page.waitForTimeout(250);
        const sheetShot = `${pad2(shotSeq++)}-390-${themeStyle}-${themeMode}-section-sheet.png`;
        await page.screenshot({ path: `${OUT}/${sheetShot}` });

        const sm = await page.evaluate(() => {
          const el = document.querySelector('[data-testid="node-section-sheet"]');
          const close = document.querySelector('[data-testid="node-section-sheet-close"]');
          const r = el?.getBoundingClientRect();
          const cr = close?.getBoundingClientRect();
          const cs = el ? getComputedStyle(el) : null;
          const options = [...document.querySelectorAll('[data-testid^="node-section-option-"]')];
          const labels = options.map(o => (o.textContent || '').replace(/[\uE000-\uF8FF]/g, '').trim());
          const minRowH = options.reduce((acc, o) => Math.min(acc, o.getBoundingClientRect().height), 999);
          return {
            radiusTL: cs ? parseFloat(cs.borderTopLeftRadius || '0') : 0,
            radiusTR: cs ? parseFloat(cs.borderTopRightRadius || '0') : 0,
            bottomGap: r ? Math.abs(window.innerHeight - r.bottom) : 999,
            heightRatio: r ? r.height / window.innerHeight : 999,
            closeW: cr ? cr.width : 0,
            closeH: cr ? cr.height : 0,
            count: options.length,
            labels,
            minRowH,
            backdropTabIndex: document.querySelector('[data-testid="node-section-sheet-backdrop"]')?.getAttribute('tabindex'),
          };
        });

        ck(`390/${themeStyle}/${themeMode} section sheet top-radius 20, ≤85% height, close ≥44×44, all 11 full labels, rows ≥48px`,
          sm.radiusTL >= 19.5 && sm.radiusTR >= 19.5
          && sm.bottomGap <= 2
          && sm.heightRatio <= 0.86
          && sm.closeW >= 43.5 && sm.closeH >= 43.5
          && sm.count === 11
          && sm.labels.includes('项目文件夹')
          && sm.labels.includes('定时任务')
          && sm.labels.includes('运行日志')
          && sm.labels[sm.labels.length - 1] === '危险操作'
          && sm.minRowH >= 47.5
          && sm.backdropTabIndex === '-1',
          JSON.stringify(sm));

        // On warm-glow light: test keyboard Tab/Shift+Tab focus trap, Esc focus return, and More Sheet copy actions without header growth
        if (themeStyle === 'warm-glow' && themeMode === 'light') {
          const seenInside = new Set();
          let escaped = false;
          for (let i = 0; i < 14; i++) {
            await page.keyboard.press('Tab');
            const st = await page.evaluate(() => {
              const sheet = document.querySelector('[data-testid="node-section-sheet"]');
              const ae = document.activeElement;
              return { inside: !!(sheet && ae && sheet.contains(ae)), id: ae?.getAttribute('data-testid') || ae?.tagName || '' };
            });
            if (!st.inside) escaped = true;
            seenInside.add(st.id);
          }
          await page.keyboard.press('Shift+Tab');
          const backInside = await page.evaluate(() => {
            const sheet = document.querySelector('[data-testid="node-section-sheet"]');
            return !!(sheet && document.activeElement && sheet.contains(document.activeElement));
          });
          ck('section sheet Tab/Shift+Tab focus trap stays inside dialog & visits multiple controls',
            !escaped && backInside && seenInside.size >= 4,
            `escaped=${escaped} backInside=${backInside} visited=${seenInside.size}`);

          await page.keyboard.press('Escape');
          await page.waitForTimeout(250);
          const afterEsc = await page.evaluate(() => ({
            sheetCount: document.querySelectorAll('[data-testid="node-section-sheet"]').length,
            active: document.activeElement?.getAttribute('data-testid') || '',
          }));
          ck('section sheet Esc closes dialog & restores focus to node-section-picker-trigger',
            afterEsc.sheetCount === 0 && afterEsc.active === 'node-section-picker-trigger',
            JSON.stringify(afterEsc));

          // Test More Sheet (copy alias + copy diagnostics) and verify headerCard height does NOT grow
          const headerHBefore = m.header.h;
          await page.locator(tid('node-header-more')).click();
          await page.locator(tid('node-more-sheet')).waitFor({ state: 'visible', timeout: 6000 });
          await page.locator(tid('node-detail-copy-alias')).click();
          await page.waitForTimeout(200);
          const afterCopyAlias = await page.evaluate(() => ({
            copiedText: document.querySelector('[data-testid="node-detail-copied"]')?.textContent || '',
            headerH: document.querySelector('[data-testid="node-detail-header-card"]')?.getBoundingClientRect().height || 0,
            clip: window.__nd6186.copiedTexts.slice(),
          }));
          ck('more sheet copy alias works & copied toast does not grow headerCard height',
            afterCopyAlias.copiedText.includes('已复制')
            && afterCopyAlias.clip.includes('通信测试节点')
            && Math.abs(afterCopyAlias.headerH - headerHBefore) <= 1,
            JSON.stringify(afterCopyAlias));

          await page.locator(tid('node-header-more')).click();
          await page.locator(tid('node-more-sheet')).waitFor({ state: 'visible', timeout: 6000 });
          await page.locator(tid('node-detail-copy-diagnostics')).click();
          await page.waitForTimeout(200);
          const clipDiag = await page.evaluate(() => window.__nd6186.copiedTexts[window.__nd6186.copiedTexts.length - 1] || '');
          ck('more sheet copy diagnostics emits full diagnostic string',
            clipDiag.includes('node_id=n_sweep_a') && clipDiag.includes('runtime=grok-sdk'),
            clipDiag);

          // R1: TokenUsageCard 24h / 7d hit boxes ≥44×44, non-overlapping, top/bottom edge click switching & 2px focus ring
          const tokTabs = await page.evaluate(() => {
            const b = (id) => {
              const el = document.querySelector(`[data-testid="${id}"]`);
              if (!el) return null;
              const r = el.getBoundingClientRect();
              return { x: r.left, r: r.right, y: r.top, b: r.bottom, w: r.width, h: r.height };
            };
            return {
              t24: b('node-overview-token-usage-tab-24h'),
              t7d: b('node-overview-token-usage-tab-7d'),
            };
          });
          ck('R1: 390 TokenUsageCard 24h/7d hit boxes ≥44×44 and non-overlapping',
            !!tokTabs.t24 && !!tokTabs.t7d
            && tokTabs.t24.w >= 43.5 && tokTabs.t24.h >= 43.5
            && tokTabs.t7d.w >= 43.5 && tokTabs.t7d.h >= 43.5
            && tokTabs.t24.r <= tokTabs.t7d.x + 0.5,
            JSON.stringify(tokTabs));
          await page.mouse.click(tokTabs.t7d.x + tokTabs.t7d.w / 2, tokTabs.t7d.y + 2);
          await page.waitForTimeout(150);
          const totalAfter7d = await page.locator(tid('node-overview-token-usage-total-value')).innerText();
          await page.mouse.click(tokTabs.t24.x + tokTabs.t24.w / 2, tokTabs.t24.b - 2);
          await page.waitForTimeout(150);
          const totalAfter24h = await page.locator(tid('node-overview-token-usage-total-value')).innerText();
          await keyboardFocus(page, tid('node-overview-token-usage-tab-24h'));
          const tokFocus = await measureRealDomContrast(page, tid('node-overview-token-usage-tab-24h'), { mode: 'focusRing' });
          ck('R1: 390 TokenUsageCard top/bottom edge clicks switch 24h↔7d and keyboard focus ring ≥3:1',
            totalAfter7d !== totalAfter24h && totalAfter7d.includes('1.2') && totalAfter24h.includes('184') && !!tokFocus && tokFocus.ratio >= 3,
            `7d=${totalAfter7d} 24h=${totalAfter24h} ring=${tokFocus?.ratio?.toFixed(2)}`);
        } else {
          await page.keyboard.press('Escape');
        }
        ck(`390/${themeStyle}/${themeMode} zero page errors`, pageErrors.length === 0, pageErrors.join('; '));
      } finally {
        await ctx.close();
      }

      // A3: 1280×900 Desktop Overview + Rail
      const desk = await openNodeDetail({
        viewport: { width: 1280, height: 900 },
        phone: false,
        themeStyle,
        themeMode,
        quotaMode: 'none',
        aliasMode: 'standard',
      });
      try {
        await desk.page.locator(tid('node-overview-token-usage')).waitFor({ state: 'visible', timeout: 10_000 });
        await desk.page.waitForTimeout(250);
        const deskShot = `${pad2(shotSeq++)}-1280-${themeStyle}-${themeMode}-overview.png`;
        await desk.page.screenshot({ path: `${OUT}/${deskShot}` });

        const dm = await desk.page.evaluate(() => {
          const box = (id) => {
            const el = document.querySelector(`[data-testid="${id}"]`);
            if (!el) return null;
            const r = el.getBoundingClientRect();
            return { x: r.left, r: r.right, y: r.top, b: r.bottom, w: r.width, h: r.height };
          };
          const nav = box('node-section-nav');
          const content = box('node-page-content');
          const copyAlias = box('node-detail-copy-alias');
          const copyDiag = box('node-detail-copy-diagnostics');
          const inlineQuota = box('node-header-inline-quota');
          const tabs = document.querySelectorAll('[data-testid="node-section-nav"] [role="tab"]').length;
          const logoPills = document.querySelectorAll('[data-testid^="node-detail-runtime-logo-"]').length;
          const brandText = (document.querySelector('[data-testid="node-header-subline"]')?.textContent || '').replace(/\u00a0/g, ' ').trim();
          const factsText = (document.querySelector('[data-testid="node-overview-facts-card"]')?.textContent || '');
          const creatorCount = document.querySelectorAll('[data-testid="node-detail-creator-badge"]').length;
          const noOverlap = !!(copyAlias && copyDiag && copyAlias.r <= copyDiag.x + 0.5);
          return { nav, content, copyAlias, copyDiag, inlineQuota, tabs, logoPills, brandText, factsText, creatorCount, noOverlap };
        });

        ck(`1280/${themeStyle}/${themeMode} keeps ds(200) rail, brand-text header (0 logo pill), ≥44×44 non-overlapping actions, inline usage pill, hostname + single creator row in overview facts`,
          !!dm.nav && dm.nav.w >= 180 && dm.nav.w <= 230
          && dm.tabs === 11
          && dm.logoPills === 0
          && dm.brandText === 'Grok · grok-4.20'
          && !!dm.copyAlias && dm.copyAlias.w >= 43.5 && dm.copyAlias.h >= 43.5
          && !!dm.copyDiag && dm.copyDiag.w >= 43.5 && dm.copyDiag.h >= 43.5
          && dm.noOverlap
          && !!dm.inlineQuota
          && dm.factsText.includes('prod-hz-worker-09.internal')
          && dm.factsText.includes('n_admin_seed')
          && dm.creatorCount === 1
          && desk.pageErrors.length === 0,
          JSON.stringify({ nav: dm.nav, tabs: dm.tabs, brandText: dm.brandText, creatorCount: dm.creatorCount, noOverlap: dm.noOverlap, hasInlineQuota: !!dm.inlineQuota }));

        // Verify full version is readable via 更多信息 + R1 desktop rail ≥44px non-overlapping + edge clicks + TokenUsageCard 24h/7d
        if (themeStyle === 'neutral' && themeMode === 'light') {
          const railGeom = await desk.page.evaluate(() => {
            const rows = [...document.querySelectorAll('[data-testid^="node-section-rail-"]')].filter(el => !el.getAttribute('data-testid').endsWith('-label'));
            const boxes = rows.map(el => {
              const r = el.getBoundingClientRect();
              return { id: el.getAttribute('data-testid'), x: r.left, r: r.right, y: r.top, b: r.bottom, w: r.width, h: r.height };
            });
            let minH = 999;
            let overlapped = false;
            for (let i = 0; i < boxes.length; i++) {
              minH = Math.min(minH, boxes[i].h);
              if (i > 0 && boxes[i - 1].b > boxes[i].y + 0.5) overlapped = true;
            }
            const t24 = document.querySelector('[data-testid="node-overview-token-usage-tab-24h"]')?.getBoundingClientRect();
            const t7d = document.querySelector('[data-testid="node-overview-token-usage-tab-7d"]')?.getBoundingClientRect();
            return {
              count: boxes.length,
              minH,
              overlapped,
              model: boxes.find(b => b.id === 'node-section-rail-model'),
              danger: boxes.find(b => b.id === 'node-section-rail-danger'),
              overview: boxes.find(b => b.id === 'node-section-rail-overview'),
              t24: t24 ? { x: t24.left, r: t24.right, y: t24.top, b: t24.bottom, w: t24.width, h: t24.height } : null,
              t7d: t7d ? { x: t7d.left, r: t7d.right, y: t7d.top, b: t7d.bottom, w: t7d.width, h: t7d.height } : null,
            };
          });
          ck('R1: 1280 desktop rail 11 rows all ≥44px & non-overlapping, desktop TokenUsageCard 24h/7d ≥44×44 & non-overlapping',
            railGeom.count === 11 && railGeom.minH >= 43.5 && !railGeom.overlapped
            && !!railGeom.t24 && !!railGeom.t7d
            && railGeom.t24.w >= 43.5 && railGeom.t24.h >= 43.5
            && railGeom.t7d.w >= 43.5 && railGeom.t7d.h >= 43.5
            && railGeom.t24.r <= railGeom.t7d.x + 0.5,
            JSON.stringify({ count: railGeom.count, minH: railGeom.minH, overlapped: railGeom.overlapped, t24: railGeom.t24, t7d: railGeom.t7d }));

          // Desktop TokenUsageCard edge clicks
          await desk.page.mouse.click(railGeom.t7d.x + railGeom.t7d.w / 2, railGeom.t7d.y + 2);
          await desk.page.waitForTimeout(150);
          const dTok7d = await desk.page.locator(tid('node-overview-token-usage-total-value')).innerText();
          await desk.page.mouse.click(railGeom.t24.x + railGeom.t24.w / 2, railGeom.t24.b - 2);
          await desk.page.waitForTimeout(150);
          const dTok24h = await desk.page.locator(tid('node-overview-token-usage-total-value')).innerText();
          ck('R1: 1280 desktop TokenUsageCard top/bottom edge clicks switch 24h↔7d',
            dTok7d.includes('1.2') && dTok24h.includes('184'),
            `7d=${dTok7d} 24h=${dTok24h}`);

          const copy = desk.page.getByTestId('node-fact-copy-id');
          await copy.click();
          await desk.page.waitForFunction(() => window.__nd6186.copiedTexts.at(-1) === 'n_sweep_a', null, { timeout: 3000 });
          await desk.page.getByTestId('node-overview-tasks-link').click();
          await desk.page.getByTestId('node-section-title').filter({ hasText: /^任务$/ }).first().waitFor({ timeout: 3000 });
          ck('desktop copy ID writes the expected value and the task shortcut opens history',
            await desk.page.getByTestId('node-section-rail-tasks').getAttribute('aria-selected') === 'true');
          await desk.page.getByTestId('node-section-rail-overview').click();

          // Desktop rail top/bottom edge clicks
          await desk.page.mouse.click(railGeom.model.x + railGeom.model.w / 2, railGeom.model.y + 2);
          await desk.page.waitForTimeout(200);
          const modelTitle = await desk.page.locator(tid('node-section-title')).first().innerText();
          await desk.page.mouse.click(railGeom.danger.x + railGeom.danger.w / 2, railGeom.danger.b - 2);
          await desk.page.waitForTimeout(200);
          const dangerTitle = await desk.page.locator(tid('node-section-title')).first().innerText();
          await desk.page.locator(tid('node-section-rail-overview')).click();
          await desk.page.waitForTimeout(200);
          ck('R1: 1280 desktop rail top/bottom edge clicks switch sections cleanly',
            modelTitle.trim() === '模型与运行时' && dangerTitle.trim() === '危险操作',
            `model=${modelTitle} danger=${dangerTitle}`);

          await desk.page.locator(tid('node-overview-more-facts')).click();
          await desk.page.locator(tid('node-overview-secondary-facts-card')).waitFor({ state: 'visible', timeout: 5000 });
          const secText = await desk.page.locator(tid('node-overview-secondary-facts-card')).innerText();
          ck('desktop 更多信息 exposes full version & runtime',
            secText.includes('2.5.0-preview.246') && secText.includes('grok-sdk'),
            secText.slice(0, 120));
        }
      } finally {
        await desk.ctx.close();
      }
    }
  }

  // ═══════════════════════════════════════════════════════════════════════════
  // Part B: 4 Additional State & Edge-Case PNGs (13–16)
  // ═══════════════════════════════════════════════════════════════════════════

  // 13: 320px + 17px large font + long alias + unknown runtime + offline + degraded
  {
    const { ctx, page, pageErrors } = await openNodeDetail({
      viewport: { width: 320, height: 640 },
      phone: true,
      themeStyle: 'warm-glow',
      themeMode: 'light',
      largeFont: true,
      aliasMode: 'long',
    });
    try {
      await page.screenshot({ path: `${OUT}/13-320-large-font-long-alias-degraded.png` });
      const r = await page.evaluate(() => {
        const status = document.querySelector('[data-testid="node-header-status"]');
        const sr = status?.getBoundingClientRect();
        const sub = (document.querySelector('[data-testid="node-header-subline"]')?.textContent || '').trim();
        const degradedEl = document.querySelector('[data-testid="node-degraded"]');
        const dr = degradedEl?.getBoundingClientRect();
        return {
          overflow: document.documentElement.scrollWidth - document.documentElement.clientWidth,
          statusText: (status?.textContent || '').trim(),
          statusRight: sr ? sr.right : 999,
          sub,
          degraded: document.querySelectorAll('[data-testid="node-degraded"]').length,
          degradedBox: dr ? { x: dr.left, y: dr.top, r: dr.right, b: dr.bottom, w: dr.width, h: dr.height } : null,
        };
      });
      const degContrast = await measureRealDomContrast(page, tid('node-degraded-text'));
      ck('13: 320px large-font long-alias offline degraded: 0 overflow, status unclipped, raw unknown runtime, degraded ≥44×44 & text ≥4.5:1',
        r.overflow <= 1
        && r.statusText === '离线'
        && r.statusRight <= 320
        && r.sub.includes('custom-runner-v9')
        && r.degraded >= 1
        && !!r.degradedBox && r.degradedBox.w >= 43.5 && r.degradedBox.h >= 43.5
        && !!degContrast && degContrast.ratio >= 4.5
        && pageErrors.length === 0,
        JSON.stringify({ ...r, degContrast: degContrast?.ratio?.toFixed(2) }));

      // R1: edge clicks on top & bottom edges of DegradedBadge 44×44 hit box open reason tip
      await page.mouse.click(r.degradedBox.x + 12, r.degradedBox.y + 2);
      await page.locator(tid('node-degraded-tip')).waitFor({ state: 'visible', timeout: 4000 });
      const tipTopOk = (await page.locator(tid('node-degraded-tip')).count()) === 1;
      await page.mouse.click(r.degradedBox.x + 12, r.degradedBox.b - 2);
      await page.waitForTimeout(100);
      const tipBotOk = (await page.locator(tid('node-degraded-tip')).count()) === 1;
      ck('R1: 320px DegradedBadge top & bottom edge clicks hit and open reason tooltip',
        tipTopOk && tipBotOk,
        `top=${tipTopOk} bottom=${tipBotOk}`);
    } finally {
      await ctx.close();
    }

    // Empty runtime check: zero dangling separator dot
    const emptyRt = await openNodeDetail({
      viewport: { width: 390, height: 844 },
      phone: true,
      themeStyle: 'neutral',
      themeMode: 'light',
      aliasMode: 'empty-runtime',
    });
    try {
      const sub = await emptyRt.page.evaluate(() => (document.querySelector('[data-testid="node-header-subline"]')?.textContent || '').trim());
      ck('empty runtime hides brand without dangling separator dot',
        sub === 'grok-4.20' && !sub.includes('·'),
        sub);
    } finally {
      await emptyRt.ctx.close();
    }
  }

  // 14: 390px Logs selected + Rules dirty guardLeave + readOnly omits danger
  {
    const { ctx, page, pageErrors } = await openNodeDetail({
      viewport: { width: 390, height: 844 },
      phone: true,
      themeStyle: 'warm-glow',
      themeMode: 'light',
    });
    try {
      // Switch to logs via sheet
      await page.locator(tid('node-section-picker-trigger')).click();
      await page.locator(tid('node-section-option-logs')).click();
      await page.locator(tid('node-page-fixed')).waitFor({ state: 'visible', timeout: 8000 });
      await page.waitForTimeout(300);
      await page.screenshot({ path: `${OUT}/14-390-logs-selected.png` });
      const curLabel = await page.locator(tid('node-section-picker-current')).innerText();
      ck('14: selecting 运行日志 updates picker label and mounts node-page-fixed',
        curLabel.trim() === '运行日志',
        curLabel);

      // Switch to rules -> dirty edit -> attempt switch to overview -> cancel keeps draft -> confirm leaves
      await page.locator(tid('node-section-picker-trigger')).click();
      await page.locator(tid('node-section-option-rules')).click();
      await page.getByRole('tab', { name: '编辑' }).first().waitFor({ state: 'visible', timeout: 8000 });
      await page.getByRole('tab', { name: '编辑' }).first().click();
      const ta = page.locator('textarea').first();
      await ta.waitFor({ state: 'visible', timeout: 6000 });
      await ta.fill('# AGENTS.md\n\n未保存草稿-6186');
      await page.waitForTimeout(200);

      await page.locator(tid('node-section-picker-trigger')).click();
      await page.locator(tid('node-section-option-overview')).click();
      await page.getByText('放弃未保存的修改？').waitFor({ state: 'visible', timeout: 5000 });
      const leaveDialog = page.locator(tid('rules-leave'));
      const keepTone = await measureRealDomContrast(page, tid('rules-leave-keep-label'));
      const discardTone = await measureRealDomContrast(page, tid('rules-leave-discard-label'));
      ck('rules leave choices have distinct surfaces and readable labels',
        keepTone.bg !== discardTone.bg && keepTone.ratio >= 4.5 && discardTone.ratio >= 4.5);
      for (const choice of ['keep', 'discard']) {
        const box = await page.locator(tid('rules-leave-' + choice)).boundingBox();
        ck('rules leave ' + choice + ' fits phone and has a 44px target',
          box && box.height >= 44 && box.x >= 0 && box.x + box.width <= 390);
      }
      await page.keyboard.press('Escape');
      await leaveDialog.waitFor({ state: 'hidden' });
      ck('Escape preserves the unsaved rules draft', (await ta.inputValue()).includes('未保存草稿-6186'));
      await page.locator(tid('node-section-picker-trigger')).click();
      await page.locator(tid('node-section-option-overview')).click();
      await page.getByText('继续编辑', { exact: true }).click();
      await page.waitForTimeout(200);
      const stayedDraft = await ta.inputValue();
      ck('rules dirty guardLeave cancel stays on 规则文件 with draft intact',
        stayedDraft.includes('未保存草稿-6186')
        && (await page.locator(tid('node-section-picker-current')).innerText()).trim() === '规则文件',
        stayedDraft);

      await page.locator(tid('node-section-picker-trigger')).click();
      await page.locator(tid('node-section-option-overview')).click();
      await page.getByText('放弃修改', { exact: true }).click();
      await page.waitForTimeout(250);
      ck('rules dirty guardLeave confirm switches to 概览',
        (await page.locator(tid('node-section-picker-current')).innerText()).trim() === '概览' && pageErrors.length === 0);

      // R1: Full-capability sequential walkthrough of all 11 sections on 390px phone
      const allSections = [
        ['overview', '概览'],
        ['model', '模型与运行时'],
        ['secrets', '密钥'],
        ['rules', '规则文件'],
        ['skills', '技能'],
        ['files', '项目文件夹'],
        ['tasks', '任务'],
        ['schedules', '定时任务'],
        ['logs', '运行日志'],
        ['permissions', '权限'],
        ['danger', '危险操作'],
      ];
      const visitedSections = [];
      for (const [key, label] of allSections) {
        await page.locator(tid('node-section-picker-trigger')).click();
        await page.locator(tid(`node-section-option-${key}`)).click();
        await page.waitForTimeout(140);
        const cur = (await page.locator(tid('node-section-picker-current')).innerText()).trim();
        visitedSections.push(`${key}=${cur}`);
        assert.equal(cur, label, `expected section ${key} -> ${label}, got ${cur}`);
      }
      ck('R1: full-capability 11/11 sections sequentially reachable on 390px phone',
        visitedSections.length === 11,
        visitedSections.join(', '));

      // R1: Cross-640px responsive handoff preserves active section (schedules)
      await page.locator(tid('node-section-picker-trigger')).click();
      await page.locator(tid('node-section-option-schedules')).click();
      await page.waitForTimeout(200);
      await page.setViewportSize({ width: 1280, height: 900 });
      await page.locator(tid('node-section-rail-schedules')).waitFor({ state: 'visible', timeout: 6000 });
      const desktopTitleAfterResize = (await page.locator(tid('node-section-title')).first().innerText()).trim();
      await page.setViewportSize({ width: 390, height: 844 });
      await page.locator(tid('node-section-picker-trigger')).waitFor({ state: 'visible', timeout: 6000 });
      const phoneLabelAfterResize = (await page.locator(tid('node-section-picker-current')).innerText()).trim();
      ck('R1: cross-640px handoff (390 → 1280 → 390) preserves active section 定时任务',
        desktopTitleAfterResize === '定时任务' && phoneLabelAfterResize === '定时任务',
        `desktop=${desktopTitleAfterResize} phone=${phoneLabelAfterResize}`);

      // R1: Deep link from ChatInfoPanel -> NodeDetailScreen (nodeInfo) lands directly on requested section 定时任务
      await page.evaluate((alias) => {
        window.__anetLayoutSweep.setScreen({ name: 'chat', alias });
      }, '通信测试节点');
      await page.locator(tid('chat-header-more')).waitFor({ state: 'visible', timeout: 8000 });
      await page.locator(tid('chat-header-more')).click();
      await page.locator(tid('chat-info-row-section-schedules')).waitFor({ state: 'visible', timeout: 8000 });
      await page.locator(tid('chat-info-row-section-schedules')).click();
      await page.locator(tid('node-section-picker-current')).waitFor({ state: 'visible', timeout: 8000 });
      const deepLinkLabel = (await page.locator(tid('node-section-picker-current')).innerText()).trim();
      ck('R1: deep link from ChatInfoPanel lands directly on 定时任务 in mobile nodeInfo',
        deepLinkLabel === '定时任务',
        `deepLink=${deepLinkLabel}`);
    } finally {
      await ctx.close();
    }

    // readOnly (节点信息) omits 危险操作
    const ro = await openNodeDetail({
      viewport: { width: 390, height: 844 },
      phone: true,
      themeStyle: 'neutral',
      themeMode: 'light',
      readOnly: true,
    });
    try {
      await ro.page.locator(tid('node-section-picker-trigger')).click();
      await ro.page.locator(tid('node-section-sheet')).waitFor({ state: 'visible', timeout: 6000 });
      const dangerCount = await ro.page.locator(tid('node-section-option-danger')).count();
      const totalOpts = await ro.page.locator('[data-testid^="node-section-option-"]').count();
      ck('readOnly (节点信息) hides 危险操作 in mobile section sheet', dangerCount === 0 && totalOpts === 10, `danger=${dangerCount} total=${totalOpts}`);
    } finally {
      await ro.ctx.close();
    }
  }

  // 15: 390px Real Quota above fold (between description and TokenUsageCard, 0 header pills)
  {
    const { ctx, page, pageErrors } = await openNodeDetail({
      viewport: { width: 390, height: 844 },
      phone: true,
      themeStyle: 'warm-glow',
      themeMode: 'light',
      quotaMode: 'weekly74',
    });
    try {
      await page.locator(tid('node-overview-grok-quota')).waitFor({ state: 'visible', timeout: 10_000 });
      await page.locator(tid('node-overview-token-usage')).waitFor({ state: 'visible', timeout: 10_000 });
      await page.waitForTimeout(250);
      await page.screenshot({ path: `${OUT}/15-390-real-quota-above-fold.png` });
      const qm = await page.evaluate(() => {
        const box = (id) => document.querySelector(`[data-testid="${id}"]`)?.getBoundingClientRect() || null;
        const d = box('node-description');
        const q = box('node-overview-grok-quota');
        const t = box('node-overview-token-usage');
        const qText = (document.querySelector('[data-testid="node-overview-grok-quota"]')?.textContent || '').trim();
        const headerQuota = document.querySelectorAll('[data-testid="node-header-grok-quota"], [data-testid="node-header-token-usage"]').length;
        return {
          descBottom: d?.bottom ?? 999,
          quotaTop: q?.top ?? 999,
          quotaBottom: q?.bottom ?? 999,
          tokTop: t?.top ?? 999,
          qText,
          headerQuota,
        };
      });
      ck('15: real quota card sits between desc and TokenUsageCard, shows 周额度剩余 74% above fold, 0 mobile header pills',
        qm.headerQuota === 0
        && qm.qText.includes('74%')
        && qm.quotaTop > qm.descBottom - 1
        && qm.quotaBottom < qm.tokTop + 1
        && qm.quotaBottom < 844
        && pageErrors.length === 0,
        JSON.stringify(qm));
    } finally {
      await ctx.close();
    }
  }

  // 16: 390px Description Edit + Long text 2-line preview/expand + 409 conflict + missing description key
  {
    const { ctx, page, pageErrors } = await openNodeDetail({
      viewport: { width: 390, height: 844 },
      phone: true,
      themeStyle: 'warm-glow',
      themeMode: 'light',
      hasDescription: true,
      initialDescription: null,
    });
    try {
      await page.locator(tid('node-description-edit')).click();
      await page.locator(tid('node-description-input')).waitFor({ state: 'visible', timeout: 6000 });
      await page.waitForTimeout(200);
      await page.screenshot({ path: `${OUT}/16-390-description-edit.png` });

      const editHintCount = await page.locator(tid('node-description-edit-hint')).count();
      const editHintText = await page.locator(tid('node-description-edit-hint')).innerText();
      ck('16: edit mode shows editHint exactly once',
        editHintCount === 1 && editHintText.includes('告诉同事这个节点负责什么'),
        editHintText);

      // Save long multi-line text -> verify 2-line preview + expand toggle
      const longText = '负责：ANet 多端客户端 UI/UX 打磨与移动端交互重构。\n能干什么：视觉还原、无障碍焦点管理、十主题对比度校准。\n什么事找我：客户端交互异常、样式对齐与跨端适配。\n不做：生产发版与 Hub 数据库变更。';
      await page.locator(tid('node-description-input')).fill(longText);
      await page.locator(tid('node-description-save')).click();
      await page.locator(tid('node-description-text')).waitFor({ state: 'visible', timeout: 6000 });
      await page.waitForTimeout(250);
      const expandVisible = await page.locator(tid('node-description-expand')).count();
      const collapsedH = await page.locator(tid('node-description-text')).evaluate(el => el.getBoundingClientRect().height);
      await page.locator(tid('node-description-expand')).click();
      await page.waitForTimeout(150);
      const expandedH = await page.locator(tid('node-description-text')).evaluate(el => el.getBoundingClientRect().height);
      ck('long filled description collapses to 2 lines and expands on click',
        expandVisible === 1 && expandedH > collapsedH + 10,
        `collapsed=${collapsedH} expanded=${expandedH}`);

      // 409 conflict reloads latest revision and succeeds on retry
      await page.evaluate(() => { window.__nd6186.conflictOnce = true; });
      await page.locator(tid('node-description-edit')).click();
      await page.locator(tid('node-description-input')).fill('冲突后更新职责。');
      await page.locator(tid('node-description-save')).click();
      await page.waitForTimeout(450);
      const errVisible = await page.locator(tid('node-description-note')).count();
      const errText = errVisible ? await page.locator(tid('node-description-note')).innerText() : '';
      await page.locator(tid('node-description-save')).click();
      await page.locator(tid('node-description-text')).waitFor({ state: 'visible', timeout: 6000 });
      const savedAfterConflict = await page.locator(tid('node-description-text')).innerText();
      ck('409 conflict surfaces error, refreshes attrs_revision, and succeeds on retry',
        errVisible === 1 && errText.length > 0 && savedAfterConflict.includes('冲突后更新职责') && pageErrors.length === 0,
        `errVisible=${errVisible} errText=${errText} text=${savedAfterConflict}`);
    } finally {
      await ctx.close();
    }

    // Old Hub without `description` key omits NodeDescriptionCard
    const noDesc = await openNodeDetail({
      viewport: { width: 390, height: 844 },
      phone: true,
      themeStyle: 'neutral',
      themeMode: 'light',
      hasDescription: false,
    });
    try {
      const cnt = await noDesc.page.locator(tid('node-description')).count();
      ck('missing description key omits NodeDescriptionCard completely', cnt === 0, `count=${cnt}`);
    } finally {
      await noDesc.ctx.close();
    }
  }

  // ═══════════════════════════════════════════════════════════════════════════
  // Part C: All 5 themes × light/dark (10 real DOM combos) actual composited contrast check
  //         Covers mobile header + picker + desc + TokenUsageCard 24h/7d + DegradedBadge
  //         AND desktop sidebar 「危险操作」 (default / active / pressed + 2px focus ring)
  // ═══════════════════════════════════════════════════════════════════════════
  {
    const styles = ['neutral', 'warm-glow', 'mist', 'sage', 'dusk'];
    const modes = ['light', 'dark'];

    // C1: Mobile 390px 10-theme real DOM contrast (with DegradedBadge + TokenUsageCard)
    const { ctx, page, pageErrors, targetAlias } = await openNodeDetail({
      viewport: { width: 390, height: 844 },
      phone: true,
      themeStyle: 'neutral',
      themeMode: 'light',
      withDegraded: true,
    });
    try {
      const worst = { text: 99, icon: 99, pressedText: 99, focusRing: 99, degradedText: 99, tokenTab: 99 };
      const bad = [];

      for (const st of styles) {
        for (const md of modes) {
          await page.evaluate(({ s, m }) => {
            const oldS = localStorage.getItem('theme_style_v1');
            const oldM = localStorage.getItem('theme_mode_v1');
            localStorage.setItem('theme_style_v1', s);
            localStorage.setItem('theme_mode_v1', m);
            window.dispatchEvent(new StorageEvent('storage', { key: 'theme_style_v1', oldValue: oldS, newValue: s, storageArea: localStorage }));
            window.dispatchEvent(new StorageEvent('storage', { key: 'theme_mode_v1', oldValue: oldM, newValue: m, storageArea: localStorage }));
          }, { s: st, m: md });
          await page.waitForTimeout(180);
          await page.evaluate((alias) => {
            window.__anetLayoutSweep.setScreen({ name: 'nodeDetail', alias });
          }, targetAlias);
          await page.locator(tid('node-section-picker-trigger')).waitFor({ state: 'visible', timeout: 8000 });
          await page.locator(tid('node-overview-token-usage-tab-24h')).waitFor({ state: 'visible', timeout: 8000 });
          await page.locator(tid('node-degraded-text')).waitFor({ state: 'visible', timeout: 8000 });
          await page.waitForTimeout(120);

          const aliasC = await measureRealDomContrast(page, tid('node-header-alias'));
          const statusC = await measureRealDomContrast(page, tid('node-header-status-text'));
          const dotC = await measureRealDomContrast(page, tid('node-header-status-dot'), { mode: 'dot' });
          const subC = await measureRealDomContrast(page, tid('node-header-brand'));
          const pickerC = await measureRealDomContrast(page, tid('node-section-picker-current'));
          const addC = await measureRealDomContrast(page, tid('node-description-add-text'));
          const degC = await measureRealDomContrast(page, tid('node-degraded-text'));
          const tab24C = await measureRealDomContrast(page, tid('node-overview-token-usage-tab-24h-text'));
          const tab7dC = await measureRealDomContrast(page, tid('node-overview-token-usage-tab-7d-text'));

          // Measure pressed state on picker trigger (move away before mouse.up so sheet doesn't open!)
          const pb = await page.locator(tid('node-section-picker-trigger')).boundingBox();
          await page.mouse.move(pb.x + pb.width / 2, pb.y + pb.height / 2);
          await page.mouse.down();
          await page.waitForTimeout(40);
          const pressedC = await measureRealDomContrast(page, tid('node-section-picker-current'));
          const pressedOp = await page.locator(tid('node-section-picker-trigger')).evaluate(el => parseFloat(getComputedStyle(el).opacity || '1'));
          await page.mouse.move(2, 2);
          await page.mouse.up();

          // Measure 2px keyboard focus rings on picker trigger, degraded badge, and TokenUsageCard 24h tab
          await keyboardFocus(page, tid('node-section-picker-trigger'));
          const pickerFocus = await measureRealDomContrast(page, tid('node-section-picker-trigger'), { mode: 'focusRing' });
          await keyboardFocus(page, tid('node-degraded'));
          const degFocus = await measureRealDomContrast(page, tid('node-degraded'), { mode: 'focusRing' });
          await keyboardFocus(page, tid('node-overview-token-usage-tab-24h'));
          const tabFocus = await measureRealDomContrast(page, tid('node-overview-token-usage-tab-24h'), { mode: 'focusRing' });

          const textRatios = [aliasC?.ratio, statusC?.ratio, subC?.ratio, pickerC?.ratio, addC?.ratio].filter(Boolean);
          const minText = Math.min(...textRatios);
          const minTokTab = Math.min(tab24C?.ratio ?? 0, tab7dC?.ratio ?? 0);
          const minRing = Math.min(pickerFocus?.ratio ?? 0, degFocus?.ratio ?? 0, tabFocus?.ratio ?? 0);
          if (minText < worst.text) worst.text = minText;
          if (dotC && dotC.ratio < worst.icon) worst.icon = dotC.ratio;
          if (pressedC && pressedC.ratio < worst.pressedText) worst.pressedText = pressedC.ratio;
          if (degC && degC.ratio < worst.degradedText) worst.degradedText = degC.ratio;
          if (minTokTab < worst.tokenTab) worst.tokenTab = minTokTab;
          if (minRing < worst.focusRing) worst.focusRing = minRing;

          if (
            minText < 4.5
            || !degC || degC.ratio < 4.5
            || minTokTab < 4.5
            || (dotC && dotC.ratio < 3.0)
            || !pressedC || pressedC.ratio < 4.5 || pressedOp < 0.99
            || minRing < 3.0
          ) {
            bad.push(`${st}/${md}: text=${minText?.toFixed(2)} deg=${degC?.ratio?.toFixed(2)} tokTab=${minTokTab?.toFixed(2)} dot=${dotC?.ratio?.toFixed(2)} pressed=${pressedC?.ratio?.toFixed(2)}(op=${pressedOp}) ring=${minRing?.toFixed(2)}`);
          }
        }
      }

      ck('R1: 10 real DOM mobile themes pass WCAG AA (text/degraded/24h-7d/pressed ≥4.5, dot/all 2px focusRings ≥3.0, pressed opacity=1)',
        bad.length === 0 && pageErrors.length === 0,
        bad.length ? bad.join('; ') : `worstText=${worst.text.toFixed(2)} worstDeg=${worst.degradedText.toFixed(2)} worstTokTab=${worst.tokenTab.toFixed(2)} worstPressed=${worst.pressedText.toFixed(2)} worstDot=${worst.icon.toFixed(2)} worstRing=${worst.focusRing.toFixed(2)}`);
    } finally {
      await ctx.close();
    }

    // C2: Desktop 1280px 10-theme real DOM contrast for sidebar 「危险操作」 (default / selected / pressed + 2px focus ring)
    const deskC = await openNodeDetail({
      viewport: { width: 1280, height: 900 },
      phone: false,
      themeStyle: 'neutral',
      themeMode: 'light',
    });
    try {
      const worstD = { def: 99, active: 99, pressed: 99, ring: 99 };
      const badD = [];
      for (const st of styles) {
        for (const md of modes) {
          await deskC.page.evaluate(({ s, m }) => {
            const oldS = localStorage.getItem('theme_style_v1');
            const oldM = localStorage.getItem('theme_mode_v1');
            localStorage.setItem('theme_style_v1', s);
            localStorage.setItem('theme_mode_v1', m);
            window.dispatchEvent(new StorageEvent('storage', { key: 'theme_style_v1', oldValue: oldS, newValue: s, storageArea: localStorage }));
            window.dispatchEvent(new StorageEvent('storage', { key: 'theme_mode_v1', oldValue: oldM, newValue: m, storageArea: localStorage }));
          }, { s: st, m: md });
          await deskC.page.waitForTimeout(180);
          await deskC.page.evaluate((alias) => {
            window.__anetLayoutSweep.setScreen({ name: 'nodeDetail', alias });
          }, deskC.targetAlias);
          await deskC.page.locator(tid('node-section-rail-danger-label')).waitFor({ state: 'visible', timeout: 8000 });
          await deskC.page.waitForTimeout(100);

          // 1) Default state (overview active)
          const defC = await measureRealDomContrast(deskC.page, tid('node-section-rail-danger-label'));

          // 2) Pressed state (move away before mouse.up)
          const db = await deskC.page.locator(tid('node-section-rail-danger')).boundingBox();
          await deskC.page.mouse.move(db.x + db.width / 2, db.y + db.height / 2);
          await deskC.page.mouse.down();
          await deskC.page.waitForTimeout(40);
          const pressC = await measureRealDomContrast(deskC.page, tid('node-section-rail-danger-label'));
          const pressOp = await deskC.page.locator(tid('node-section-rail-danger')).evaluate(el => parseFloat(getComputedStyle(el).opacity || '1'));
          await deskC.page.mouse.move(2, 2);
          await deskC.page.mouse.up();

          // 3) Selected (active) state + 2px keyboard focus ring
          await deskC.page.locator(tid('node-section-rail-danger')).click();
          await deskC.page.waitForTimeout(80);
          const actC = await measureRealDomContrast(deskC.page, tid('node-section-rail-danger-label'));
          await deskC.page.locator(tid('node-section-rail-permissions')).focus();
          await deskC.page.keyboard.press('Tab');
          await deskC.page.waitForTimeout(40);
          const ringC = await measureRealDomContrast(deskC.page, tid('node-section-rail-danger'), { mode: 'focusRing' });

          if (defC && defC.ratio < worstD.def) worstD.def = defC.ratio;
          if (actC && actC.ratio < worstD.active) worstD.active = actC.ratio;
          if (pressC && pressC.ratio < worstD.pressed) worstD.pressed = pressC.ratio;
          if (ringC && ringC.ratio < worstD.ring) worstD.ring = ringC.ratio;

          if (!defC || defC.ratio < 4.5 || !actC || actC.ratio < 4.5 || !pressC || pressC.ratio < 4.5 || pressOp < 0.99 || !ringC || ringC.ratio < 3.0) {
            badD.push(`${st}/${md}: def=${defC?.ratio?.toFixed(2)} act=${actC?.ratio?.toFixed(2)} press=${pressC?.ratio?.toFixed(2)}(op=${pressOp}) ring=${ringC?.ratio?.toFixed(2)}`);
          }
        }
      }
      ck('R1: 10 real DOM desktop themes sidebar 危险操作 (default/active/pressed ≥4.5, op=1, 2px focusRing ≥3.0)',
        badD.length === 0 && deskC.pageErrors.length === 0,
        badD.length ? badD.join('; ') : `worstDef=${worstD.def.toFixed(2)} worstAct=${worstD.active.toFixed(2)} worstPress=${worstD.pressed.toFixed(2)} worstRing=${worstD.ring.toFixed(2)}`);
    } finally {
      await deskC.ctx.close();
    }
  }

  console.log(`\nALL ${checks} CHECKS PASSED (16 PNGs captured in ${OUT})`);
} finally {
  await browser.close();
  web.close?.();
}
