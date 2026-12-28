// #6163 (设计规格 #88079) — 聊天顶栏「上下文与用量」统一入口 + 浮层/底部 Sheet 真 React + Chromium 驱动：
// - DoD 1: 1280×900 与 390×844 三态（有占比 / 仅累计 / 全无）及顶栏截图；桌面 ≤1 用量入口、手机顶栏 0 个；无虚线环/巨型破折号/旧工程文案
// - DoD 2: 0%、38%、未知、仅 AGY 夹具：前两者填充宽为轨道 0%/38%（±1px），后两者无占比与轨道；加载/失败+重试/无数据严格分离
// - DoD 3: h24/d7 不同数值来回切换，标题/主数/输入输出/缓存/趋势同周期；仅 d7 不冒充 h24 且缺序列隐图不回填 h24；444M 缓存不入 7M 总计
// - DoD 4: 双端几何与大字横溢出 0；实际按钮 ≥44×44 且 0 重叠；Tab 焦点锁在弹层内；Enter/Space 可切周期；遮罩/关闭键/Esc 可关；
//          5 条回焦路径全部实测并输出 activeElement
// - DoD 5: warm-glow 浅/深色桌面与手机端实拍（10 组合 WCAG 对比度由 src/chat-context-popover.test.ts 全量门禁）
//
// 用法：
//   WEB_DIR=<expo export dir> [OUT=<png dir>] [PLAYWRIGHT_MODULE=<…/playwright/index.mjs>] node tests/chat-context-popover/drive.mjs
import assert from 'node:assert/strict';
import { mkdirSync } from 'node:fs';
import { serveExport, initScript, findChromium, ANDROID_UA, TEST_LOCALE } from '../test-layout-sweep/harness.mjs';

const { chromium } = await import(process.env.PLAYWRIGHT_MODULE || 'playwright');
const WEB = process.env.WEB_DIR;
if (!WEB) throw new Error('need WEB_DIR (expo web export)');
const OUT = process.env.OUT || process.env.SHOT_DIR || '/tmp/chat-context-popover-shots';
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

const fixtureInit = ({ scenario = 'ratio_both', themeStyle = 'neutral', themeMode = 'light' }) => {
  try {
    localStorage.setItem('anet.language.v1', 'zh');
    localStorage.setItem('theme_mode_v1', themeMode);
    localStorage.setItem('theme_style_v1', themeStyle);
  } catch {}

  const h24Win = {
    node_id: 'n_sweep_a',
    alias: '示例-A',
    input_tokens: 6_483_000,
    output_tokens: 517_000,
    total_tokens: 7_000_000,
    cache_read_tokens: 444_000_000,
    turns: 24,
    cost_usd: 1.2,
    models: 1,
    first_hour: '2026-12-12T06:00:00Z',
    last_hour: '2026-12-13T05:00:00Z',
  };
  const d7Win = {
    node_id: 'n_sweep_a',
    alias: '示例-A',
    input_tokens: 16_200_000,
    output_tokens: 1_800_000,
    total_tokens: 18_000_000,
    cache_read_tokens: 910_000_000,
    turns: 112,
    cost_usd: 3.8,
    models: 1,
    first_hour: '2026-12-06T06:00:00Z',
    last_hour: '2026-12-13T05:00:00Z',
  };
  const hourly24 = Array.from({ length: 12 }, (_, i) => ({
    hour: `2026-12-13T${String(i).padStart(2, '0')}:00:00Z`,
    input_tokens: (i + 1) * 200_000,
    output_tokens: (i + 1) * 25_000,
    total_tokens: (i + 1) * 225_000,
    cache_read_tokens: 1_000_000,
    cost_usd: 0.05,
  }));
  const daily30 = Array.from({ length: 10 }, (_, i) => ({
    date: `2026-12-${String(i + 4).padStart(2, '0')}`,
    input_tokens: (i + 1) * 600_000,
    output_tokens: (i + 1) * 80_000,
    total_tokens: (i + 1) * 680_000,
    cache_read_tokens: 5_000_000,
    cost_usd: 0.12,
  }));

  window.__ccp = {
    scenario,
    seriesDelayMs: 0,
    failSeries: false,
    seriesHits: 0,
  };

  window.__sessionsPatch = (sessions) => {
    const a = sessions.find(s => s.alias === '示例-A');
    if (!a) return;
    const sc = window.__ccp.scenario;
    a.runtime = sc === 'agy_only' ? 'antigravity-acp' : 'opencode-cli';
    if (sc === 'session_only') a.session_key = a.session_id = 'demo-session';
    delete a.opencode_usage;
    delete a.agy_quota;
    if (sc === 'ratio_both' || sc === 'ratio_38_only') {
      a.opencode_usage = {
        observed_at: new Date().toISOString(),
        context_tokens: 48_640,
        context_limit: 128_000,
        session_input: 40_000,
        session_output: 8_640,
        session_cache_read: 12_000,
        cost_usd: 0.25,
      };
    } else if (sc === 'ratio_0') {
      a.opencode_usage = {
        observed_at: new Date().toISOString(),
        context_tokens: 0,
        context_limit: 128_000,
        session_input: 0,
        session_output: 0,
        session_cache_read: 0,
        cost_usd: 0,
      };
    } else if (sc === 'agy_only') {
      a.agy_quota = {
        status: 'ok',
        observed_at: new Date().toISOString(),
        active_group: 'Claude',
        weekly_remaining_pct: 64,
        weekly_reset_at: null,
        five_hour_remaining_pct: 85,
        five_hour_reset_at: null,
        groups: [],
      };
    }
  };

  window.__routeOverride = (u) => {
    const sc = window.__ccp.scenario;
    if (sc === 'session_only' && u.pathname === '/api/sessions/token-usage') {
      return {
        ok: true, network_id: 'net-sweep', node_id: 'n_sweep_a', session_key: u.searchParams.get('session_key'),
        task_count: 52, turn_count: 92, has_turn_usage: true,
        uncached_input_tokens: 12_300_000, cache_read_tokens: 1_046_300_000, total_input_tokens: 1_058_600_000,
        output_tokens: 3_100_000, reasoning_tokens: 800_000, reasoning_included_in_output: true,
        total_tokens: 15_400_000, total_tokens_with_cache: 1_061_700_000, cache_hit_ratio: 0.9884,
        pricing_status: 'unknown', priced_turn_count: 0, unpriced_turn_count: 92, by_model: [],
      };
    }
    if (u.pathname !== '/api/token-usage') return undefined;
    const isSeries = u.searchParams.get('include_series') === '1';
    if (isSeries) window.__ccp.seriesHits++;
    if (sc === 'session_only' || sc === 'empty_all' || sc === 'agy_only' || sc === 'ratio_0' || sc === 'ratio_38_only') {
      return { ok: true, network_id: 'net-sweep', windows: { h24: [], d7: [] } };
    }
    if (sc === 'only_d7_no_daily') {
      return {
        ok: true,
        network_id: 'net-sweep',
        windows: { h24: [], d7: [d7Win] },
        ...(isSeries ? { hourly_24h: hourly24, daily_30d: [] } : {}),
      };
    }
    // ratio_both / usage_only
    return {
      ok: true,
      network_id: 'net-sweep',
      windows: { h24: [h24Win], d7: [d7Win] },
      ...(isSeries ? { hourly_24h: hourly24, daily_30d: daily30 } : {}),
    };
  };

  const origInvoke = window.__TAURI_INTERNALS__?.invoke;
  if (origInvoke) {
    const ridUrl = new Map();
    const sessionGate = scenario === 'session_only'
      ? new Promise(resolve => { window.__ccp.releaseSession = resolve; }) : null;
    window.__TAURI_INTERNALS__.invoke = async (cmd, args) => {
      if (cmd === 'plugin:http|fetch') {
        const id = await origInvoke(cmd, args);
        ridUrl.set(id, args?.clientConfig?.url || '');
        return id;
      }
      if (cmd === 'plugin:http|fetch_send') {
        const rawUrl = ridUrl.get(args?.rid) || '';
        if (sessionGate && rawUrl.includes('/api/sessions/token-usage')) {
          window.__ccp.sessionPending = true;
          await sessionGate;
        }
        if (rawUrl.includes('/api/token-usage') && rawUrl.includes('include_series=1')) {
          const delay = Number(window.__ccp?.seriesDelayMs || 0);
          if (delay > 0) await new Promise(r => setTimeout(r, delay));
          if (window.__ccp?.failSeries) throw new Error('stub: series offline');
        }
      }
      return origInvoke(cmd, args);
    };
  }
};

async function openChat({ viewport, theme = 'light', themeStyle = 'neutral', scenario = 'ratio_both', phone = false }) {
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
  await page.addInitScript(fixtureInit, { scenario, themeStyle, themeMode: theme });
  const qs = themeStyle === 'warm-glow' ? '?safeAreaSim=0,0,0,0&glowSim=native' : '?safeAreaSim=0,0,0,0';
  await page.goto(`${web.url}${qs}`);
  await page.waitForFunction(() => !!window.__anetLayoutSweep, null, { timeout: 20000 });
  await page.locator('[data-agent-alias="示例-A"]').first().click({ timeout: 20000 });
  await page.locator(tid('chat-header-title')).first().waitFor({ timeout: 15000 });
  await page.waitForTimeout(500);
  return { ctx, page, pageErrors };
}

async function openPopoverViaInfo(page, triggerTestId = 'chat-header-more') {
  const trigger = page.locator(tid(triggerTestId)).first();
  await trigger.focus();
  await page.keyboard.press('Enter');
  await page.locator(tid('chat-info-panel')).first().waitFor({ state: 'visible', timeout: 6000 });
  await page.waitForTimeout(300);
  const detailsBtn = page.locator(tid('chat-info-context-details')).first();
  await detailsBtn.focus();
  await page.keyboard.press('Enter');
  await page.locator(tid('chat-context-popover')).first().waitFor({ state: 'visible', timeout: 6000 });
  await page.waitForTimeout(300);
}

async function inspectPopoverGeometry(page) {
  return page.evaluate(() => {
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    const overflow = document.documentElement.scrollWidth - vw;
    const card = document.querySelector('[data-testid="chat-context-popover"]');
    const cardRect = card ? card.getBoundingClientRect() : null;
    const track = document.querySelector('[data-testid="chat-context-popover-context-track"]');
    const fill = document.querySelector('[data-testid="chat-context-popover-context-fill"]');
    const trackRect = track ? track.getBoundingClientRect() : null;
    const fillRect = fill ? fill.getBoundingClientRect() : null;
    const btnIds = [
      'chat-context-popover-close',
      'chat-context-popover-period-h24',
      'chat-context-popover-period-d7',
      'chat-context-popover-retry',
    ];
    const buttons = btnIds
      .map(id => document.querySelector(`[data-testid="${id}"]`))
      .filter(Boolean)
      .map(el => {
        const r = el.getBoundingClientRect();
        return { id: el.getAttribute('data-testid'), x: r.left, y: r.top, right: r.right, bottom: r.bottom, w: r.width, h: r.height };
      });
    const overlaps = [];
    for (let i = 0; i < buttons.length; i++) {
      for (let j = i + 1; j < buttons.length; j++) {
        const a = buttons[i], b = buttons[j];
        const ox = Math.min(a.right, b.right) - Math.max(a.x, b.x);
        const oy = Math.min(a.bottom, b.bottom) - Math.max(a.y, b.y);
        if (ox > 1 && oy > 1) overlaps.push([a.id, b.id, ox, oy]);
      }
    }
    const text = card ? card.textContent || '' : '';
    const hasLegacyLecture = text.includes('旧版本不会用 0') || text.includes('older versions will not fake');
    const hasDashedCircle = card ? [...card.querySelectorAll('circle')].some(c => !!c.getAttribute('stroke-dasharray')) : false;
    return {
      vw,
      vh,
      overflow,
      cardRect: cardRect ? { x: cardRect.left, y: cardRect.top, w: cardRect.width, h: cardRect.height, right: cardRect.right, bottom: cardRect.bottom } : null,
      trackW: trackRect ? trackRect.width : null,
      fillW: fillRect ? fillRect.width : null,
      buttons,
      overlaps,
      hasLegacyLecture,
      hasDashedCircle,
      text,
    };
  });
}

// ──────────────────────────────────────────────────────────────────────────
// 1. Desktop 1280×900 — 有占比(38%) + 累计(h24 7M / d7 18M) + 同周期切换 + Tab 焦点陷阱 + 3 条桌面回焦路径
// ──────────────────────────────────────────────────────────────────────────
{
  const { ctx, page, pageErrors } = await openChat({ viewport: { width: 1280, height: 900 }, scenario: 'ratio_both', phone: false });
  try {
    const headerInfo = await page.evaluate(() => {
      const btn = document.querySelector('[data-testid="chat-header-context-ring"]');
      const pill = document.querySelector('[data-testid="chat-header-context-ring-pill"]');
      const rBtn = btn?.getBoundingClientRect();
      const rPill = pill?.getBoundingClientRect();
      return {
        hint: btn?.getAttribute('title') || '',
        accessible: btn?.getAttribute('aria-label') || '',
        unifiedCount: document.querySelectorAll('[data-testid="chat-header-context-ring"]').length,
        oldBadgeCount: document.querySelectorAll('[data-testid="chat-header-token-usage"]').length,
        label: (document.querySelector('[data-testid="chat-header-context-ring-label"]')?.textContent || '').trim(),
        btnW: rBtn?.width || 0,
        btnH: rBtn?.height || 0,
        pillH: rPill?.height || 0,
        overflow: document.documentElement.scrollWidth - window.innerWidth,
      };
    });
    await page.screenshot({ path: `${OUT}/desktop-header-with-ratio.png` });
    ck('desktop/1280 顶栏仅 1 个统一用量入口、无旧重复徽章、视觉高 28 / 触控 ≥44×44、悬停看上下文与周期，读屏保留完整数字',
      headerInfo.unifiedCount === 1
      && headerInfo.oldBadgeCount === 0
      && headerInfo.label === '用量'
      && headerInfo.hint === '上下文 38% · 24h 7M · 7d 18M'
      && headerInfo.accessible.includes('7,000,000') && headerInfo.accessible.includes('18,000,000')
      && headerInfo.btnW >= 44 && headerInfo.btnH >= 44
      && Math.abs(headerInfo.pillH - 28) <= 1
      && headerInfo.overflow <= 0,
      JSON.stringify(headerInfo));

    // Path 1: 桌面直入统一入口按钮 → Popover（h24）
    const headerBtn = page.locator(tid('chat-header-context-ring')).first();
    await headerBtn.focus();
    await page.keyboard.press('Enter');
    await page.locator(tid('chat-context-popover')).first().waitFor({ state: 'visible', timeout: 5000 });
    await page.waitForTimeout(350);

    const g24 = await inspectPopoverGeometry(page);
    const fillRatio38 = g24.trackW && g24.fillW !== null ? g24.fillW / g24.trackW : -1;
    await page.screenshot({ path: `${OUT}/desktop-popover-ratio-h24.png` });
    ck('desktop/1280 有占比浮层：宽 360、距视口 ≥12、无旧文案/无虚线环、38% 进度条精准(±1px)、h24 7M 与 444M 缓存分离、所有按钮 ≥44×44 无重叠',
      g24.overflow <= 0
      && g24.cardRect && Math.abs(g24.cardRect.w - 360) <= 1
      && g24.cardRect.x >= 12 && g24.vw - g24.cardRect.right >= 11.5
      && !g24.hasLegacyLecture && !g24.hasDashedCircle
      && g24.trackW && g24.fillW !== null && Math.abs(g24.fillW - g24.trackW * 0.38) <= 1.2
      && g24.text.includes('上下文与用量')
      && g24.text.includes('已用 38%')
      && g24.text.includes('48.6K / 128K tokens')
      && g24.text.includes('7M tokens')
      && g24.text.includes('输入 6.5M') && g24.text.includes('输出 517K')
      && g24.text.includes('缓存命中 444M · 不计入总计')
      && g24.overlaps.length === 0
      && g24.buttons.every(b => b.w >= 43.5 && b.h >= 43.5),
      JSON.stringify({ card: g24.cardRect, trackW: r1(g24.trackW ?? -1), fillW: r1(g24.fillW ?? -1), fillRatio38: r1(fillRatio38 * 100), overlaps: g24.overlaps }));

    const h24TrendCount = await page.locator(tid('chat-context-popover-trend-h24')).count();
    const d7TrendBefore = await page.locator(tid('chat-context-popover-trend-d7')).count();
    ck('DoD 3 默认 h24 展示 h24 趋势图、不展示 d7 趋势图', h24TrendCount === 1 && d7TrendBefore === 0);

    // DoD 4: Tab 焦点锁在弹层内，并用键盘 Space/Enter 切到「近 7 天」
    let escapedFocus = false;
    for (let i = 0; i < 6; i++) {
      await page.keyboard.press('Tab');
      const inside = await page.evaluate(() => {
        const card = document.querySelector('[data-testid="chat-context-popover"]');
        return !!(card && document.activeElement && card.contains(document.activeElement));
      });
      if (!inside) escapedFocus = true;
    }
    ck('DoD 4 Tab 焦点连续循环 6 次始终留在弹层内不逃逸', !escapedFocus);

    const d7Btn = page.locator(tid('chat-context-popover-period-d7')).first();
    await d7Btn.focus();
    await page.keyboard.press('Space');
    await page.waitForTimeout(250);
    const d7Check = await page.evaluate(() => ({
      total: (document.querySelector('[data-testid="chat-context-popover-usage-total"]')?.textContent || '').trim(),
      input: (document.querySelector('[data-testid="chat-context-popover-usage-input"]')?.textContent || '').trim(),
      output: (document.querySelector('[data-testid="chat-context-popover-usage-output"]')?.textContent || '').trim(),
      cache: (document.querySelector('[data-testid="chat-context-popover-usage-cache"]')?.textContent || '').trim(),
      ctxPct: (document.querySelector('[data-testid="chat-context-popover-context-pct"]')?.textContent || '').trim(),
      hasD7Trend: document.querySelectorAll('[data-testid="chat-context-popover-trend-d7"]').length,
      hasH24Trend: document.querySelectorAll('[data-testid="chat-context-popover-trend-h24"]').length,
    }));
    await page.screenshot({ path: `${OUT}/desktop-popover-ratio-d7.png` });
    ck('DoD 3 切「近 7 天」（Space 键）后主数/输入输出/缓存/趋势同周期切到 18M/910M/d7，且本轮占比仍为已用 38%',
      d7Check.total === '18M tokens'
      && d7Check.input === '输入 16.2M'
      && d7Check.output === '输出 1.8M'
      && d7Check.cache === '缓存命中 910M · 不计入总计'
      && d7Check.ctxPct === '已用 38%'
      && d7Check.hasD7Trend === 1
      && d7Check.hasH24Trend === 0,
      JSON.stringify(d7Check));

    // Enter 键切回「近 24 小时」验证双键可用且同周期回切
    const h24Btn = page.locator(tid('chat-context-popover-period-h24')).first();
    await h24Btn.focus();
    await page.keyboard.press('Enter');
    await page.waitForTimeout(200);
    const back24Total = (await page.locator(tid('chat-context-popover-usage-total')).first().textContent())?.trim();
    const back24Trend = await page.locator(tid('chat-context-popover-trend-h24')).count();
    ck('DoD 3/4 Enter 键切回「近 24 小时」主数与趋势同步回到 7M/h24',
      back24Total === '7M tokens' && back24Trend === 1,
      JSON.stringify({ back24Total, back24Trend }));

    // Esc 关闭 → Path 1 回焦 chat-header-context-ring
    await page.keyboard.press('Escape');
    await page.waitForFunction(() => !document.querySelector('[data-testid="chat-context-popover"]'), null, { timeout: 5000 });
    await page.waitForFunction(() => document.activeElement?.getAttribute('data-testid') === 'chat-header-context-ring', null, { timeout: 3000 });
    const path1Focus = await page.evaluate(() => document.activeElement?.getAttribute('data-testid'));
    ck('DoD 4 回焦路径 1（桌面直入统一按钮 → Esc）精准回焦 chat-header-context-ring', path1Focus === 'chat-header-context-ring', `activeElement=${path1Focus}`);

    // Path 2 & 3: 桌面身份区 / 更多 → ChatInfoPanel → 上下文详情 → Esc 回焦原触发器
    for (const [idx, triggerId] of [[2, 'chat-header-identity'], [3, 'chat-header-more']]) {
      await openPopoverViaInfo(page, triggerId);
      await page.keyboard.press('Escape');
      await page.waitForFunction(() => !document.querySelector('[data-testid="chat-context-popover"]'), null, { timeout: 5000 });
      await page.waitForFunction(exp => document.activeElement?.getAttribute('data-testid') === exp, triggerId, { timeout: 3000 });
      const active = await page.evaluate(() => document.activeElement?.getAttribute('data-testid'));
      ck(`DoD 4 回焦路径 ${idx}（桌面 ${triggerId} → 信息面板 → 上下文与用量 → Esc）精准回焦`, active === triggerId, `activeElement=${active}`);
    }

    // 遮罩点击与关闭按钮均可关闭
    await headerBtn.click();
    await page.locator(tid('chat-context-popover')).first().waitFor({ state: 'visible', timeout: 5000 });
    await page.locator(tid('chat-context-popover-close')).first().click();
    await page.waitForFunction(() => !document.querySelector('[data-testid="chat-context-popover"]'), null, { timeout: 5000 });
    await headerBtn.click();
    await page.locator(tid('chat-context-popover')).first().waitFor({ state: 'visible', timeout: 5000 });
    await page.locator(tid('chat-context-popover-scrim')).first().click({ position: { x: 20, y: 20 } });
    await page.waitForFunction(() => !document.querySelector('[data-testid="chat-context-popover"]'), null, { timeout: 5000 });
    ck('DoD 4 关闭按钮与遮罩点击均可关闭浮层且零页面异常', pageErrors.length === 0, pageErrors.join(' | '));
  } finally {
    await ctx.close();
  }
}

// ──────────────────────────────────────────────────────────────────────────
// 2. Desktop 1280×900 — 仅累计态 & 全无态 & 0% 夹具 & 仅 AGY & 仅 d7 缺图 & loading/error+retry
// ──────────────────────────────────────────────────────────────────────────
{
  // 2A: 仅累计态（无本轮占比，有 24h 7M / 7d 18M）
  const { ctx, page } = await openChat({ viewport: { width: 1280, height: 900 }, scenario: 'usage_only', phone: false });
  try {
    const label = (await page.locator(tid('chat-header-context-ring-label')).first().textContent())?.trim();
    const hint = await page.locator(tid('chat-header-context-ring')).first().getAttribute('title');
    ck('desktop/1280 仅累计态顶栏只显示用量，悬停可查两个周期', label === '用量' && hint === '24h 7M · 7d 18M', hint);
    await page.locator(tid('chat-header-context-ring')).first().click();
    await page.locator(tid('chat-context-popover')).first().waitFor({ state: 'visible', timeout: 5000 });
    await page.waitForTimeout(300);
    const g = await inspectPopoverGeometry(page);
    await page.screenshot({ path: `${OUT}/desktop-popover-usage-only.png` });
    ck('desktop/1280 仅累计态浮层顶部单行「本轮上下文暂无读数」、无轨道、展示累计主数',
      g.trackW === null && g.text.includes('本轮上下文暂无读数') && g.text.includes('7M tokens') && !g.hasDashedCircle);
  } finally {
    await ctx.close();
  }

  // A delayed session total alone must expose the trigger without displacing chat or call.
  const { ctx: sCtx, page: sPage } = await openChat({ viewport: { width: 1280, height: 900 }, scenario: 'session_only' });
  try {
    const usage = sPage.getByTestId('chat-header-context-ring');
    const session = sPage.getByTestId('session-token-usage-bar');
    const header = sPage.getByTestId('chat-header');
    const call = sPage.getByTestId('chat-header-call');
    await sPage.waitForFunction(() => window.__ccp.sessionPending);
    await sPage.evaluate(() => document.fonts.ready);
    const before = await header.boundingBox();
    const callBefore = await call.boundingBox();
    ck('desktop/1280 会话统计返回前不占位', await usage.count() === 0 && !!callBefore);
    await sPage.evaluate(() => window.__ccp.releaseSession());
    await usage.waitFor();
    ck('desktop/1280 会话统计晚到，顶栏高度和通话位置不变，未预取趋势',
      (await header.boundingBox()).height === before.height && (await call.boundingBox()).x === callBefore.x &&
      await session.count() === 0 && await sPage.evaluate(() => window.__ccp.seriesHits === 0));
    await usage.click();
    await session.waitFor();
    ck('desktop/1280 只有会话统计也能查看任务数和含缓存总量',
      (await session.innerText()).includes('52') && (await session.innerText()).includes('含缓存'));
    await session.click();
    const details = sPage.getByTestId('session-token-usage-details');
    await details.waitFor();
    ck('desktop/1280 会话明细在浮层内展开，保留缓存命中率且无第二层对话框',
      (await details.innerText()).includes('99%') && await sPage.getByTestId('turn-token-usage-detail-dialog').count() === 0);
  } finally {
    await sCtx.close();
  }

  // 2B: 全无态（顶栏零占位；从信息面板进入只留「暂无上下文或用量数据」）
  const { ctx: eCtx, page: ePage } = await openChat({ viewport: { width: 1280, height: 900 }, scenario: 'empty_all', phone: false });
  try {
    const headerEntryCount = await ePage.locator(tid('chat-header-context-ring')).count();
    ck('desktop/1280 全无数据时顶栏 0 占位', headerEntryCount === 0);
    await openPopoverViaInfo(ePage, 'chat-header-more');
    const g = await inspectPopoverGeometry(ePage);
    await ePage.screenshot({ path: `${OUT}/desktop-popover-empty-all.png` });
    const periodCnt = await ePage.locator(tid('chat-context-popover-period-switcher')).count();
    ck('desktop/1280 全无态仅留「暂无上下文或用量数据」，隐藏周期、趋势与整组数字',
      g.text.includes('暂无上下文或用量数据') && g.trackW === null && periodCnt === 0 && !g.text.includes('节点用量'));
  } finally {
    await eCtx.close();
  }

  // 2C: 真实 0% 夹具（显示已用 0%、轨道可见、填充宽 0px ±1px）
  const { ctx: zCtx, page: zPage } = await openChat({ viewport: { width: 1280, height: 900 }, scenario: 'ratio_0', phone: false });
  try {
    await zPage.locator(tid('chat-header-context-ring')).first().click();
    await zPage.locator(tid('chat-context-popover')).first().waitFor({ state: 'visible', timeout: 5000 });
    await zPage.waitForTimeout(250);
    const g = await inspectPopoverGeometry(zPage);
    ck('DoD 2 真实 0% 夹具显示「已用 0%」、有轨道且填充宽 0px（±1px），无累计则仅留本轮区',
      g.text.includes('已用 0%') && g.trackW && g.trackW > 100 && g.fillW !== null && g.fillW <= 1 && !g.text.includes('节点用量'),
      JSON.stringify({ trackW: g.trackW, fillW: g.fillW }));
  } finally {
    await zCtx.close();
  }

  // 2D: 仅 AGY 夹具（AGY 不冒充上下文，顶栏无用量入口，浮层无占比与轨道）
  const { ctx: aCtx, page: aPage } = await openChat({ viewport: { width: 1280, height: 900 }, scenario: 'agy_only', phone: false });
  try {
    const ringCnt = await aPage.locator(tid('chat-header-context-ring')).count();
    const agyCnt = await aPage.locator(tid('chat-header-agy-quota')).count();
    await openPopoverViaInfo(aPage, 'chat-header-more');
    const g = await inspectPopoverGeometry(aPage);
    ck('DoD 2 仅 AGY 夹具：AGY 徽章独立，顶栏无上下文/用量入口，浮层无占比与轨道',
      ringCnt === 0 && agyCnt === 1 && g.trackW === null && g.text.includes('暂无上下文或用量数据'));
  } finally {
    await aCtx.close();
  }

  // 2E: 仅 d7 且缺 daily_30d（但有 hourly_24h）→ 静态标「近 7 天」不冒充 h24，且隐图不回填 h24
  const { ctx: d7Ctx, page: d7Page } = await openChat({ viewport: { width: 1280, height: 900 }, scenario: 'only_d7_no_daily', phone: false });
  try {
    await d7Page.locator(tid('chat-header-context-ring')).first().click();
    await d7Page.locator(tid('chat-context-popover')).first().waitFor({ state: 'visible', timeout: 5000 });
    await d7Page.waitForTimeout(300);
    const staticPeriod = (await d7Page.locator(tid('chat-context-popover-period-static')).first().textContent())?.trim();
    const total = (await d7Page.locator(tid('chat-context-popover-usage-total')).first().textContent())?.trim();
    const h24Trend = await d7Page.locator(tid('chat-context-popover-trend-h24')).count();
    const d7Trend = await d7Page.locator(tid('chat-context-popover-trend-d7')).count();
    ck('DoD 3 仅 d7 窗口直接静态标「近 7 天」展示 18M tokens，缺 d7 序列时隐图绝不回填 h24',
      staticPeriod === '近 7 天' && total === '18M tokens' && h24Trend === 0 && d7Trend === 0,
      JSON.stringify({ staticPeriod, total, h24Trend, d7Trend }));
  } finally {
    await d7Ctx.close();
  }

  // 2F: loading / error + 重试成功（与 empty_all 严隔离）
  const { ctx: lCtx, page: lPage } = await openChat({ viewport: { width: 1280, height: 900 }, scenario: 'empty_all', phone: false });
  try {
    await lPage.evaluate(() => {
      window.__ccp.scenario = 'usage_only';
      window.__ccp.seriesDelayMs = 900;
      window.__ccp.failSeries = true;
    });
    const moreBtn = lPage.locator(tid('chat-header-more')).first();
    await moreBtn.focus();
    await lPage.keyboard.press('Enter');
    await lPage.locator(tid('chat-info-panel')).first().waitFor({ state: 'visible', timeout: 6000 });
    await lPage.waitForTimeout(250);
    await lPage.locator(tid('chat-info-context-details')).first().click();
    await lPage.locator(tid('chat-context-popover-loading')).first().waitFor({ state: 'visible', timeout: 5000 });
    const loadingText = (await lPage.locator(tid('chat-context-popover-loading')).first().textContent())?.trim();
    await lPage.locator(tid('chat-context-popover-error')).first().waitFor({ state: 'visible', timeout: 5000 });
    const errText = (await lPage.locator(tid('chat-context-popover-error')).first().textContent())?.trim();
    await lPage.evaluate(() => {
      window.__ccp.seriesDelayMs = 0;
      window.__ccp.failSeries = false;
    });
    await lPage.locator(tid('chat-context-popover-retry')).first().click();
    await lPage.locator(tid('chat-context-popover-usage-total')).first().waitFor({ state: 'visible', timeout: 5000 });
    const recovered = (await lPage.locator(tid('chat-context-popover-usage-total')).first().textContent())?.trim();
    ck('DoD 2 加载态展示「正在读取…」、失败态展示「读取失败 · 重试」不混用空态，点重试真实恢复 7M tokens',
      (loadingText || '').includes('正在读取')
      && (errText || '').includes('读取失败')
      && (errText || '').includes('重试')
      && recovered === '7M tokens',
      JSON.stringify({ loadingText, errText, recovered }));
  } finally {
    await lCtx.close();
  }
}

// ──────────────────────────────────────────────────────────────────────────
// 3. Phone 390×844 — 净顶栏(0 药丸) + 三态 Bottom Sheet + 大字横溢出 0 + 路径 4/5 回焦
// ──────────────────────────────────────────────────────────────────────────
{
  const { ctx, page, pageErrors } = await openChat({ viewport: { width: 390, height: 844 }, scenario: 'ratio_both', phone: true });
  try {
    const phoneHeader = await page.evaluate(() => ({
      ringCnt: document.querySelectorAll('[data-testid="chat-header-context-ring"]').length,
      oldBadgeCnt: document.querySelectorAll('[data-testid="chat-header-token-usage"]').length,
      overflow: document.documentElement.scrollWidth - window.innerWidth,
    }));
    await page.screenshot({ path: `${OUT}/phone-header-clean.png` });
    ck('phone/390 延续 #6149 净顶栏，0 用量药丸、0 横向溢出',
      phoneHeader.ringCnt === 0 && phoneHeader.oldBadgeCnt === 0 && phoneHeader.overflow <= 0);

    // Path 4: 手机身份区 → ChatInfoPanel → 上下文详情 → Bottom Sheet → Esc 回焦身份区
    await openPopoverViaInfo(page, 'chat-header-identity');
    const g = await inspectPopoverGeometry(page);
    await page.screenshot({ path: `${OUT}/phone-sheet-ratio.png` });
    ck('phone/390 有占比 Bottom Sheet：底贴视口、高 ≤75%、38% 填充精确(±1px)、按钮 ≥44×44 无重叠、0 横溢出',
      g.overflow <= 0
      && g.cardRect && g.cardRect.h <= g.vh * 0.75 + 2
      && Math.abs(g.cardRect.bottom - g.vh) <= 2
      && g.trackW && g.fillW !== null && Math.abs(g.fillW - g.trackW * 0.38) <= 1.2
      && g.overlaps.length === 0
      && g.buttons.every(b => b.w >= 43.5 && b.h >= 43.5),
      JSON.stringify({ card: g.cardRect, trackW: r1(g.trackW ?? -1), fillW: r1(g.fillW ?? -1) }));

    // 大字号横向溢出 = 0
    await page.evaluate(() => {
      const s = document.createElement('style');
      s.id = 'ccp-large-font';
      s.textContent = '[data-testid="chat-context-popover"] * { font-size: 17px !important; }';
      document.head.appendChild(s);
    });
    await page.waitForTimeout(200);
    const largeOverflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
    ck('DoD 4 phone/390 大字号下横向溢出 = 0', largeOverflow <= 0, `overflow=${largeOverflow}`);
    await page.evaluate(() => document.getElementById('ccp-large-font')?.remove());

    await page.keyboard.press('Escape');
    await page.waitForFunction(() => !document.querySelector('[data-testid="chat-context-popover"]'), null, { timeout: 5000 });
    await page.waitForFunction(() => document.activeElement?.getAttribute('data-testid') === 'chat-header-identity', null, { timeout: 3000 });
    const path4Focus = await page.evaluate(() => document.activeElement?.getAttribute('data-testid'));
    ck('DoD 4 回焦路径 4（手机身份区 → 信息面板 → 上下文与用量 → Esc）精准回焦', path4Focus === 'chat-header-identity', `activeElement=${path4Focus}`);

    // Path 5: 手机更多 → ChatInfoPanel → 上下文详情 → Esc 回焦更多
    await openPopoverViaInfo(page, 'chat-header-more');
    await page.keyboard.press('Escape');
    await page.waitForFunction(() => !document.querySelector('[data-testid="chat-context-popover"]'), null, { timeout: 5000 });
    await page.waitForFunction(() => document.activeElement?.getAttribute('data-testid') === 'chat-header-more', null, { timeout: 3000 });
    const path5Focus = await page.evaluate(() => document.activeElement?.getAttribute('data-testid'));
    ck('DoD 4 回焦路径 5（手机更多 → 信息面板 → 上下文与用量 → Esc）精准回焦', path5Focus === 'chat-header-more' && pageErrors.length === 0, `activeElement=${path5Focus}`);
  } finally {
    await ctx.close();
  }

  // Phone 仅累计态 & 全无态截图
  for (const [scenario, shotName, expectedText] of [
    ['usage_only', 'phone-sheet-usage-only.png', '本轮上下文暂无读数'],
    ['empty_all', 'phone-sheet-empty-all.png', '暂无上下文或用量数据'],
  ]) {
    const { ctx: sCtx, page: sPage } = await openChat({ viewport: { width: 390, height: 844 }, scenario, phone: true });
    try {
      await openPopoverViaInfo(sPage, 'chat-header-more');
      const g = await inspectPopoverGeometry(sPage);
      await sPage.screenshot({ path: `${OUT}/${shotName}` });
      ck(`phone/390 ${shotName} 渲染正确且 0 横溢出`, g.overflow <= 0 && g.text.includes(expectedText) && g.trackW === null);
    } finally {
      await sCtx.close();
    }
  }
}

// ──────────────────────────────────────────────────────────────────────────
// 4. DoD 5: warm-glow 浅/深色桌面 + 手机双端实拍
// ──────────────────────────────────────────────────────────────────────────
for (const cfg of [
  { name: 'desktop-warm-glow-light', viewport: { width: 1280, height: 900 }, theme: 'light', phone: false },
  { name: 'desktop-warm-glow-dark', viewport: { width: 1280, height: 900 }, theme: 'dark', phone: false },
  { name: 'phone-warm-glow-light', viewport: { width: 390, height: 844 }, theme: 'light', phone: true },
  { name: 'phone-warm-glow-dark', viewport: { width: 390, height: 844 }, theme: 'dark', phone: true },
]) {
  const { ctx, page, pageErrors } = await openChat({
    viewport: cfg.viewport,
    theme: cfg.theme,
    themeStyle: 'warm-glow',
    scenario: 'ratio_both',
    phone: cfg.phone,
  });
  try {
    if (cfg.phone) {
      await openPopoverViaInfo(page, 'chat-header-more');
    } else {
      await page.locator(tid('chat-header-context-ring')).first().click();
      await page.locator(tid('chat-context-popover')).first().waitFor({ state: 'visible', timeout: 5000 });
      await page.waitForTimeout(300);
    }
    const g = await inspectPopoverGeometry(page);
    const bg = await page.evaluate(() => {
      const c = document.querySelector('[data-testid="chat-context-popover"]');
      return c ? getComputedStyle(c).backgroundColor : '';
    });
    await page.screenshot({ path: `${OUT}/${cfg.name}.png` });
    ck(`DoD 5 ${cfg.name} floatingBg 实底渲染自然、0 横溢出、0 页面异常`,
      g.overflow <= 0 && !!bg && bg !== 'rgba(0, 0, 0, 0)' && !g.hasDashedCircle && pageErrors.length === 0,
      JSON.stringify({ bg, trackW: r1(g.trackW ?? -1), fillW: r1(g.fillW ?? -1) }));
  } finally {
    await ctx.close();
  }
}

await browser.close();
web.close();
console.log(`\nALL PASS (${checks} checks, OUT=${OUT})`);
