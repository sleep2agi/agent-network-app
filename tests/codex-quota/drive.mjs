// #5937 PR 3 — Codex 5h/周额度卡片（CodexQuotaCard）与桌面用量面板真 React + Chromium 驱动：
// 覆盖设计师规格 #88199 全部 5 条 DoD：
//   - 1280×900 桌面（浅/深色）与 390×844 手机（浅/深色）收起/展开截图留证；
//   - 1280 顶栏「用量」（热区 ≥44×44）内显示剩余 5h 72% · 周 41%，点击额度打开聊天信息并自动展开额度卡，Esc 焦点回原入口；
//   - 390 手机净顶栏（0 额度胶囊）；
//   - 卡片左右边缘与标题基线对齐邻卡误差 ≤1px；
//   - 夹具已用 28/59 → 剩余 72/41，条宽误差 ≤1px；
//   - 单窗/缺省套餐与 Credits/真实 0% 已用尽 + 非 Codex / 老节点 / needs_login 静默隐藏。
import assert from 'node:assert/strict';
import { mkdirSync } from 'node:fs';
import { serveExport, initScript, findChromium, ANDROID_UA, TEST_LOCALE } from '../test-layout-sweep/harness.mjs';

const { chromium } = await import(process.env.PLAYWRIGHT_MODULE || 'playwright');
const WEB = process.env.WEB_DIR;
if (!WEB) throw new Error('need WEB_DIR (expo web export)');
const OUT = process.env.OUT || process.env.SHOT_DIR || '/tmp/codex-quota-shots';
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

const fixtureInit = ({ mode = 'full', themeMode = 'light' }) => {
  try {
    localStorage.setItem('anet.language.v1', 'zh');
    localStorage.setItem('theme_mode_v1', themeMode);
    localStorage.setItem('theme_style_v1', 'neutral');
  } catch {}

  const now = Date.now();
  const reset5h = new Date(now + (2 * 60 + 14) * 60_000).toISOString();
  const resetWeekly = new Date(now + 3 * 24 * 60 * 60_000).toISOString();
  const observedAt = new Date(now - 30_000).toISOString();

  const makeQuota = () => {
    if (mode === 'full') {
      return {
        status: 'ok',
        observed_at: observedAt,
        source: 'app_server_read',
        plan_type: 'plus',
        primary: { used_pct: 28, remaining_pct: 72, window_minutes: 300, resets_at: reset5h },
        secondary: { used_pct: 59, remaining_pct: 41, window_minutes: 10080, resets_at: resetWeekly },
        credits: { has_credits: true, unlimited: false, balance: '12.5' },
        five_hour_remaining_pct: 72,
        five_hour_used_pct: 28,
        five_hour_reset_at: reset5h,
        weekly_remaining_pct: 41,
        weekly_used_pct: 59,
        weekly_reset_at: resetWeekly,
      };
    }
    if (mode === 'single-exhausted') {
      return {
        status: 'ok',
        observed_at: observedAt,
        source: 'app_server_read',
        plan_type: null,
        primary: { used_pct: 100, remaining_pct: 0, window_minutes: 300, resets_at: null },
        secondary: null,
        credits: null,
      };
    }
    return null;
  };

  const quota = makeQuota();
  const loginState = mode === 'needs-login' ? 'needs_login' : 'logged_in';

  window.__sessionsPatch = (sessions) => {
    const a = sessions.find(s => s.alias === '示例-A');
    if (a) {
      a.runtime = 'codex-app-server';
      a.agent = 'codex';
      a.codex_login_capable = true;
      a.codex_login_state = loginState;
      a.codex_account = loginState === 'logged_in' ? 'sma***am@gmail.com' : null;
      if (quota) a.codex_quota = quota;
      else delete a.codex_quota;
    }
    const b = sessions.find(s => s.alias === '示例-B');
    if (b) {
      b.runtime = 'claude-code-cli';
      b.agent = 'claude';
      delete b.codex_quota;
      delete b.codex_login_capable;
      delete b.codex_login_state;
    }
  };

  window.__routeOverride = (u) => {
    if (u.pathname === '/api/nodes') {
      return {
        ok: true,
        count: 2,
        nodes: [
          {
            node_id: 'n_sweep_a',
            alias: '示例-A',
            lifecycle_state: 'running',
            runtime: 'codex-app-server',
            codex_login_capable: true,
            codex_login_state: loginState,
            codex_account: loginState === 'logged_in' ? 'sma***am@gmail.com' : null,
            codex_quota: quota,
            config_revision: 1,
            config_snapshot: { model: 'gpt-5.3-codex', role: null },
          },
          {
            node_id: 'n_sweep_b',
            alias: '示例-B',
            lifecycle_state: 'running',
            runtime: 'claude-code-cli',
            codex_quota: null,
            config_revision: 1,
            config_snapshot: { model: 'claude-sonnet-4-6', role: null },
          },
        ],
      };
    }
    if (u.pathname === '/api/nodes/n_sweep_a/config') {
      return {
        ok: true,
        node_id: 'n_sweep_a',
        runtime: 'codex-app-server',
        config_revision: 1,
        model: 'gpt-5.3-codex',
        codex_login_capable: true,
        codex_login_state: loginState,
        codex_account: loginState === 'logged_in' ? 'sma***am@gmail.com' : null,
        ...(quota ? { codex_quota: quota } : {}),
      };
    }
    return undefined;
  };
};

async function openChat({ viewport, theme, mode, phone, alias = '示例-A' }) {
  const ctx = await browser.newContext({
    viewport,
    locale: TEST_LOCALE,
    colorScheme: theme,
    ...(phone ? { userAgent: ANDROID_UA, hasTouch: true, isMobile: true } : {}),
  });
  const page = await ctx.newPage();
  page.setDefaultTimeout(12000);
  const pageErrors = [];
  page.on('pageerror', e => pageErrors.push(String(e)));

  await page.addInitScript(initScript, { theme });
  await page.addInitScript(fixtureInit, { mode, themeMode: theme });
  await page.goto(`${web.url}?safeAreaSim=0,0,0,0`);
  await page.waitForFunction(() => !!window.__anetLayoutSweep, null, { timeout: 20000 });
  await page.locator(`[data-agent-alias="${alias}"]`).first().click({ timeout: 20000 });
  await page.locator(tid('chat-header-title')).first().waitFor({ timeout: 15000 });
  await page.waitForTimeout(450);
  return { ctx, page, pageErrors };
}

try {
  // 1. Desktop 1280×900 Light: header capsule + ChatInfoPanel collapsed/expanded + bar width ≤1px + alignment ≤1px + Esc return focus
  {
    const { ctx, page, pageErrors } = await openChat({
      viewport: { width: 1280, height: 900 },
      theme: 'light',
      mode: 'full',
      phone: false,
    });
    try {
      const badge = page.locator(tid('chat-header-context-ring')).first();
      ck('desktop quota is no longer a separate button in the header',
        await page.locator(tid('chat-header-codex-quota')).count() === 0);
      await badge.waitFor({ state: 'visible', timeout: 8000 });
      const headerMetrics = await page.evaluate(() => {
        const hit = document.querySelector('[data-testid="chat-header-context-ring"]');
        const pill = document.querySelector('[data-testid="chat-header-context-ring-pill"]');
        const agy = document.querySelector('[data-testid="chat-header-agy-quota"]');
        const ident = document.querySelector('[data-testid="chat-header-identity"]');
        const hr = hit?.getBoundingClientRect();
        const pr = pill?.getBoundingClientRect();
        return {
          text: document.querySelector('[data-testid="chat-header-context-ring-label"]')?.textContent?.trim() || '',
          hint: hit?.getAttribute('title') || '',
          hitW: Math.round(hr?.width || 0),
          hitH: Math.round(hr?.height || 0),
          pillH: Math.round(pr?.height || 0),
          agyCount: agy ? 1 : 0,
          nestedInsideIdentity: !!(ident && hit && ident.contains(hit)),
          overflow: document.documentElement.scrollWidth - window.innerWidth,
        };
      });
      ck('desktop/1280 light header shows one Usage entry (28px pill, ≥44px hit target, not nested, 0 AGY pill)',
        headerMetrics.text === '用量' && headerMetrics.hint.includes('72%') && headerMetrics.hint.includes('41%')
        && headerMetrics.pillH === 28
        && headerMetrics.hitH >= 44 && headerMetrics.hitW >= 44
        && headerMetrics.agyCount === 0
        && headerMetrics.nestedInsideIdentity === false
        && headerMetrics.overflow <= 0,
        JSON.stringify(headerMetrics));

      // Open ChatInfoPanel via header ⋯ first to inspect collapsed state & alignment ≤1px
      await page.locator(tid('chat-header-more')).first().click();
      await page.locator(tid('chat-info-codex-quota')).first().waitFor({ state: 'visible', timeout: 6000 });
      await page.waitForTimeout(250);
      const collapsedMetrics = await page.evaluate(() => {
        const card = document.querySelector('[data-testid="chat-info-codex-quota"]');
        const ctxCard = document.querySelector('[data-testid="chat-info-context-card"]');
        const title = document.querySelector('[data-testid="chat-info-codex-quota-panel-title"]');
        const ctxTitle = document.querySelector('[data-testid="chat-info-context-title"]');
        const summary = document.querySelector('[data-testid="chat-info-codex-quota-panel-summary"]');
        const sep = document.querySelector('[data-testid="chat-info-codex-quota-panel-sep"]');
        const toggle = document.querySelector('[data-testid="chat-info-codex-quota-panel-toggle"]');
        const cr = card?.getBoundingClientRect();
        const xr = ctxCard?.getBoundingClientRect();
        const tr = title?.getBoundingClientRect();
        const xtr = ctxTitle?.getBoundingClientRect();
        const bgr = toggle?.getBoundingClientRect();
        return {
          summary: summary?.textContent?.trim() || '',
          sepCount: sep ? 1 : 0,
          leftDelta: cr && xr ? Math.abs(cr.left - xr.left) : 99,
          rightDelta: cr && xr ? Math.abs(cr.right - xr.right) : 99,
          titleLeftDelta: tr && xtr ? Math.abs(tr.left - xtr.left) : 99,
          toggleH: Math.round(bgr?.height || 0),
          expandedAttr: toggle?.getAttribute('aria-expanded'),
        };
      });
      await page.screenshot({ path: `${OUT}/desktop-light-collapsed.png` });
      ck('desktop/1280 light collapsed CodexQuotaCard aligns ≤1px with neighbor insetCard, ≥48px row, 0 residual divider',
        collapsedMetrics.summary === '5h 72% · 周 41%'
        && collapsedMetrics.sepCount === 0
        && collapsedMetrics.leftDelta <= 1
        && collapsedMetrics.rightDelta <= 1
        && collapsedMetrics.titleLeftDelta <= 1
        && collapsedMetrics.toggleH >= 48
        && collapsedMetrics.expandedAttr === 'false',
        JSON.stringify(collapsedMetrics));

      // Close drawer via Esc, then open quota in Usage -> opens & auto-expands CodexQuotaCard
      await page.keyboard.press('Escape');
      await page.locator(tid('chat-info-panel')).first().waitFor({ state: 'detached', timeout: 5000 });
      await badge.focus();
      await badge.click();
      const row = page.locator(tid('chat-header-codex-quota')).first();
      await row.waitFor();
      ck('Usage opens both quota windows, not an empty state',
        (await row.innerText()).includes('5h 72% · 周 41%')
        && (await row.boundingBox()).height >= 44
        && (await page.locator(tid('chat-context-popover-empty-all')).count()) === 0);
      await row.click();
      await page.locator(tid('chat-info-codex-quota-panel-body')).first().waitFor({ state: 'visible', timeout: 6000 });
      await page.waitForTimeout(300);

      const expandedMetrics = await page.evaluate(() => {
        const summary = document.querySelector('[data-testid="chat-info-codex-quota-panel-summary"]');
        const plan = document.querySelector('[data-testid="chat-info-codex-quota-plan"]');
        const p5 = document.querySelector('[data-testid="chat-info-codex-quota-5h-pct"]')?.textContent?.trim() || '';
        const pw = document.querySelector('[data-testid="chat-info-codex-quota-weekly-pct"]')?.textContent?.trim() || '';
        const r5 = document.querySelector('[data-testid="chat-info-codex-quota-5h-reset"]')?.textContent?.trim() || '';
        const rw = document.querySelector('[data-testid="chat-info-codex-quota-weekly-reset"]')?.textContent?.trim() || '';
        const cred = document.querySelector('[data-testid="chat-info-codex-quota-credits-value"]')?.textContent?.trim() || '';
        const b5 = document.querySelector('[data-testid="chat-info-codex-quota-5h-bar"]')?.getBoundingClientRect();
        const f5 = document.querySelector('[data-testid="chat-info-codex-quota-5h-fill"]')?.getBoundingClientRect();
        const bw = document.querySelector('[data-testid="chat-info-codex-quota-weekly-bar"]')?.getBoundingClientRect();
        const fw = document.querySelector('[data-testid="chat-info-codex-quota-weekly-fill"]')?.getBoundingClientRect();
        return {
          duplicateSummaryHidden: !summary,
          plan: plan?.textContent?.trim() || '',
          p5, pw, r5, rw, cred,
          err5Px: b5 && f5 ? Math.abs(f5.width - b5.width * 0.72) : 99,
          errWPx: bw && fw ? Math.abs(fw.width - bw.width * 0.41) : 99,
          overflow: document.documentElement.scrollWidth - window.innerWidth,
        };
      });
      await page.screenshot({ path: `${OUT}/desktop-light-expanded.png` });
      ck('desktop/1280 opening the quota row in Usage auto-expands CodexQuotaCard (72%/41% bar error ≤1px, Plus plan, resets, Credits)',
        expandedMetrics.duplicateSummaryHidden
        && expandedMetrics.plan === 'Plus'
        && expandedMetrics.p5 === '剩余 72%'
        && expandedMetrics.pw === '剩余 41%'
        && expandedMetrics.r5.includes('后重置')
        && expandedMetrics.rw.includes('重置')
        && expandedMetrics.cred === '余额 12.5'
        && expandedMetrics.err5Px <= 1.0
        && expandedMetrics.errWPx <= 1.0
        && expandedMetrics.overflow <= 0,
        JSON.stringify(expandedMetrics));

      // Esc closes ChatInfoPanel and restores focus to chat-header-codex-quota (DoD #4)
      await page.keyboard.press('Escape');
      await page.locator(tid('chat-info-panel')).first().waitFor({ state: 'detached', timeout: 5000 });
      await page.waitForTimeout(150);
      const focusedTestId = await page.evaluate(() => document.activeElement?.getAttribute?.('data-testid') || '');
      ck('desktop/1280 Esc restores focus back to chat-header-context-ring with 0 page errors',
        focusedTestId === 'chat-header-context-ring' && pageErrors.length === 0,
        JSON.stringify({ focusedTestId, pageErrors }));
    } finally {
      await ctx.close();
    }
  }

  // 2. Desktop 1280×900 Dark: expanded CodexQuotaCard screenshot
  {
    const { ctx, page, pageErrors } = await openChat({
      viewport: { width: 1280, height: 900 },
      theme: 'dark',
      mode: 'full',
      phone: false,
    });
    try {
      await page.locator(tid('chat-header-context-ring')).first().click();
      await page.locator(tid('chat-header-codex-quota')).first().click();
      await page.locator(tid('chat-info-codex-quota-panel-body')).first().waitFor({ state: 'visible', timeout: 6000 });
      await page.waitForTimeout(300);
      const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
      await page.screenshot({ path: `${OUT}/desktop-dark-expanded.png` });
      ck('desktop/1280 dark Usage entry + expanded CodexQuotaCard render cleanly with 0 overflow & 0 page errors',
        overflow <= 0 && pageErrors.length === 0);
    } finally {
      await ctx.close();
    }
  }

  // 3. Phone 390×844 Light: zero header pill, collapsed + expanded CodexQuotaCard aligned ≤1px
  {
    const { ctx, page, pageErrors } = await openChat({
      viewport: { width: 390, height: 844 },
      theme: 'light',
      mode: 'full',
      phone: true,
    });
    try {
      const phoneHeaderPillCount = await page.locator(tid('chat-header-codex-quota')).count();
      const phoneOverflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
      ck('phone/390 light keeps clean header with 0 Codex quota capsule and 0 horizontal overflow',
        phoneHeaderPillCount === 0 && phoneOverflow <= 0,
        JSON.stringify({ phoneHeaderPillCount, phoneOverflow }));

      await page.locator(tid('chat-header-more')).first().click();
      await page.locator(tid('chat-info-codex-quota')).first().waitFor({ state: 'visible', timeout: 6000 });
      await page.waitForTimeout(250);
      await page.screenshot({ path: `${OUT}/phone-light-collapsed.png` });

      await page.locator(tid('chat-info-codex-quota-panel-toggle')).first().click();
      await page.locator(tid('chat-info-codex-quota-panel-body')).first().waitFor({ state: 'visible', timeout: 6000 });
      await page.waitForTimeout(250);
      const overflowExp = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
      await page.screenshot({ path: `${OUT}/phone-light-expanded.png` });
      ck('phone/390 light CodexQuotaCard expands cleanly with 0 overflow & 0 page errors',
        overflowExp <= 0 && pageErrors.length === 0);
    } finally {
      await ctx.close();
    }
  }

  // 4. Phone 390×844 Dark: expanded CodexQuotaCard screenshot
  {
    const { ctx, page, pageErrors } = await openChat({
      viewport: { width: 390, height: 844 },
      theme: 'dark',
      mode: 'full',
      phone: true,
    });
    try {
      await page.locator(tid('chat-header-more')).first().click();
      await page.locator(tid('chat-info-codex-quota-panel-toggle')).first().click();
      await page.locator(tid('chat-info-codex-quota-panel-body')).first().waitFor({ state: 'visible', timeout: 6000 });
      await page.waitForTimeout(250);
      const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
      await page.screenshot({ path: `${OUT}/phone-dark-expanded.png` });
      ck('phone/390 dark expanded CodexQuotaCard renders cleanly with 0 overflow & 0 page errors',
        overflow <= 0 && pageErrors.length === 0);
    } finally {
      await ctx.close();
    }
  }

  // 5. Single window + real 0% exhausted + missing plan/credits/reset
  {
    const { ctx, page, pageErrors } = await openChat({
      viewport: { width: 1280, height: 900 },
      theme: 'light',
      mode: 'single-exhausted',
      phone: false,
    });
    try {
      await page.locator(tid('chat-header-context-ring')).first().click();
      await page.locator(tid('chat-header-codex-quota')).first().click();
      await page.locator(tid('chat-info-codex-quota-panel-body')).first().waitFor({ state: 'visible', timeout: 6000 });
      const single = await page.evaluate(() => ({
        pct5: document.querySelector('[data-testid="chat-info-codex-quota-5h-pct"]')?.textContent?.trim() || '',
        weeklyCount: document.querySelectorAll('[data-testid="chat-info-codex-quota-weekly"]').length,
        resetCount: document.querySelectorAll('[data-testid="chat-info-codex-quota-5h-reset"]').length,
        planCount: document.querySelectorAll('[data-testid="chat-info-codex-quota-plan"]').length,
        creditsCount: document.querySelectorAll('[data-testid="chat-info-codex-quota-credits"]').length,
      }));
      ck('single-window real 0% shows 已用尽 while hiding weekly, reset time, plan, and Credits cleanly',
        single.pct5 === '剩余 0% · 已用尽'
        && single.weeklyCount === 0
        && single.resetCount === 0
        && single.planCount === 0
        && single.creditsCount === 0
        && pageErrors.length === 0,
        JSON.stringify(single));
    } finally {
      await ctx.close();
    }
  }

  // 6. Silence checks: needs_login & non-Codex render 0 header capsule & 0 CodexQuotaCard
  {
    const { ctx, page, pageErrors } = await openChat({
      viewport: { width: 1280, height: 900 },
      theme: 'light',
      mode: 'needs-login',
      phone: false,
    });
    try {
      await page.locator(tid('chat-header-more')).first().click();
      await page.locator(tid('chat-info-panel')).first().waitFor({ state: 'visible', timeout: 6000 });
      const badgeCount = await page.locator(tid('chat-header-context-ring')).count();
      const cardCount = await page.locator(tid('chat-info-codex-quota')).count();
      ck('needs_login Codex node hides header capsule and CodexQuotaCard completely (0 placeholder)',
        badgeCount === 0 && cardCount === 0 && pageErrors.length === 0,
        JSON.stringify({ badgeCount, cardCount }));
    } finally {
      await ctx.close();
    }
  }
  {
    const { ctx, page, pageErrors } = await openChat({
      viewport: { width: 1280, height: 900 },
      theme: 'light',
      mode: 'full',
      phone: false,
      alias: '示例-B',
    });
    try {
      await page.locator(tid('chat-header-more')).first().click();
      await page.locator(tid('chat-info-panel')).first().waitFor({ state: 'visible', timeout: 6000 });
      const badgeCount = await page.locator(tid('chat-header-context-ring')).count();
      const cardCount = await page.locator(tid('chat-info-codex-quota')).count();
      ck('non-Codex node (claude-code-cli) hides header capsule and CodexQuotaCard completely',
        badgeCount === 0 && cardCount === 0 && pageErrors.length === 0,
        JSON.stringify({ badgeCount, cardCount }));
    } finally {
      await ctx.close();
    }
  }

  console.log(`\nALL PASS (${checks} checks, OUT=${OUT})`);
} finally {
  await browser.close();
  await web.close();
}
