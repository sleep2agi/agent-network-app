// #6173 — 聊天信息抽屉 & 聊天页 Codex 账号卡与一键 Device Code 登录真 React + Chromium 驱动：
// - 1280×900 桌面（浅/深色）与 390×844 手机（浅/深色）：
//   · expired / needs_login 展示克制提示条并一键呼起 CodexLoginModal；
//   · ChatInfoPanel 顶组展示「Codex 账号」+ 脱敏账号与状态，点击关闭抽屉并拉起 CodexLoginModal；
//   · Device Code 完整闭环（start → awaiting_user → read → authenticated → 自动关闭 & 刷新状态 → 提示条消失、抽屉更新为「已登录」）；
//   · 关闭弹窗自动发送 cancel；
//   · 非 Codex / 老版本无 codex_login_capable 节点完全静默隐藏（0 提示条、0 抽屉行）。
import assert from 'node:assert/strict';
import { mkdirSync } from 'node:fs';
import { serveExport, initScript, findChromium, ANDROID_UA, TEST_LOCALE } from '../test-layout-sweep/harness.mjs';

const { chromium } = await import(process.env.PLAYWRIGHT_MODULE || 'playwright');
const WEB = process.env.WEB_DIR;
if (!WEB) throw new Error('need WEB_DIR (expo web export)');
const OUT = process.env.OUT || process.env.SHOT_DIR || '/tmp/codex-chat-login-shots';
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

const fixtureInit = ({ initialState = 'expired', completeOnRead = true, themeMode = 'light' }) => {
  try {
    localStorage.setItem('anet.language.v1', 'zh');
    localStorage.setItem('theme_mode_v1', themeMode);
    localStorage.setItem('theme_style_v1', 'neutral');
  } catch {}

  window.__codexFx = {
    state: initialState,
    account: initialState === 'needs_login' ? null : 'sma***am@gmail.com',
    completeOnRead,
    actions: [],
    readCount: 0,
  };

  window.__sessionsPatch = (sessions) => {
    const a = sessions.find(s => s.alias === '示例-A');
    if (a) {
      a.runtime = 'codex-app-server';
      a.agent = 'codex';
      a.codex_login_capable = true;
      a.codex_login_state = window.__codexFx.state;
      a.codex_account = window.__codexFx.account;
    }
    const b = sessions.find(s => s.alias === '示例-B');
    if (b) {
      b.runtime = 'codex-tui';
      delete b.codex_login_capable;
      delete b.codex_login_state;
      delete b.codex_account;
    }
  };

  window.__routeOverride = (u, bodyText, method) => {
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
            codex_login_state: window.__codexFx.state,
            codex_account: window.__codexFx.account,
            config_revision: 1,
            config_snapshot: { model: 'gpt-5.3-codex', role: null },
          },
          {
            node_id: 'n_sweep_b',
            alias: '示例-B',
            lifecycle_state: 'running',
            runtime: 'codex-tui',
            config_revision: 1,
            config_snapshot: { model: 'gpt-5.3-codex', role: null },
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
        codex_login_state: window.__codexFx.state,
        codex_account: window.__codexFx.account,
      };
    }
    if (u.pathname === '/api/nodes/n_sweep_a/codex-login' && method === 'POST') {
      let body = {};
      try { body = JSON.parse(bodyText || '{}'); } catch {}
      const action = body.action || 'start';
      window.__codexFx.actions.push(action);
      if (action === 'cancel') {
        return { ok: true, result: { cancelled: true } };
      }
      if (action === 'start') {
        return {
          ok: true,
          result: {
            loginId: 'login_demo_6173',
            status: 'awaiting_user',
            challenge: {
              loginId: 'login_demo_6173',
              verificationUrl: 'https://auth.openai.com/codex/device',
              userCode: 'ABCD-1234',
              expiresAt: Date.now() + 10 * 60 * 1000,
            },
          },
        };
      }
      if (action === 'read') {
        window.__codexFx.readCount += 1;
        if (window.__codexFx.completeOnRead) {
          window.__codexFx.state = 'logged_in';
          window.__codexFx.account = 'sma***am@gmail.com';
          return {
            ok: true,
            result: {
              loginId: 'login_demo_6173',
              status: 'authenticated',
              account: 'sma***am@gmail.com',
            },
          };
        }
        return {
          ok: true,
          result: {
            loginId: 'login_demo_6173',
            status: 'awaiting_user',
            challenge: {
              loginId: 'login_demo_6173',
              verificationUrl: 'https://auth.openai.com/codex/device',
              userCode: 'ABCD-1234',
              expiresAt: Date.now() + 10 * 60 * 1000,
            },
          },
        };
      }
    }
    return undefined;
  };
};

async function openChat({ viewport, theme = 'light', initialState = 'expired', completeOnRead = true, phone = false, alias = '示例-A' }) {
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
  await page.addInitScript(fixtureInit, { initialState, completeOnRead, themeMode: theme });
  await page.goto(`${web.url}?safeAreaSim=0,0,0,0`);
  await page.waitForFunction(() => !!window.__anetLayoutSweep, null, { timeout: 20000 });
  await page.locator(`[data-agent-alias="${alias}"]`).first().click({ timeout: 20000 });
  await page.locator(tid('chat-header-title')).first().waitFor({ timeout: 15000 });
  await page.waitForTimeout(450);
  return { ctx, page, pageErrors };
}

try {
  // 1. Desktop 1280×900 Light: expired banner -> ChatInfoPanel row -> CodexLoginModal -> authenticated -> banner vanishes & row updates to 已登录
  {
    const { ctx, page, pageErrors } = await openChat({
      viewport: { width: 1280, height: 900 },
      theme: 'light',
      initialState: 'expired',
      completeOnRead: true,
      phone: false,
    });
    try {
      await page.locator(tid('chat-codex-login-banner')).first().waitFor({ state: 'visible', timeout: 8000 });
      const bannerText = (await page.locator(tid('chat-codex-login-banner')).first().textContent())?.trim() || '';
      const overflow1 = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
      ck('desktop/light expired Codex node shows restrained banner with masked account & relogin action, 0 overflow',
        bannerText.includes('Codex 登录已过期') && bannerText.includes('sma***am@gmail.com') && bannerText.includes('重新登录') && overflow1 <= 0,
        JSON.stringify({ bannerText, overflow1 }));

      await page.locator(tid('chat-header-more')).first().click();
      await page.locator(tid('chat-info-panel')).first().waitFor({ state: 'visible', timeout: 6000 });
      await page.locator(tid('chat-info-row-codexLogin')).first().waitFor({ state: 'visible', timeout: 6000 });
      const rowLabel = (await page.locator(tid('chat-info-row-codexLogin-label')).first().textContent())?.trim() || '';
      const rowDetail = (await page.locator(tid('chat-info-row-codexLogin-detail')).first().textContent())?.trim() || '';
      await page.screenshot({ path: `${OUT}/desktop-light-info.png` });
      ck('desktop/light ChatInfoPanel shows Codex 账号 row with status + masked account',
        rowLabel === 'Codex 账号' && rowDetail === '已过期 · sma***am@gmail.com',
        JSON.stringify({ rowLabel, rowDetail }));

      await page.locator(tid('chat-info-row-codexLogin')).first().click();
      await page.locator(tid('codex-login-modal')).first().waitFor({ state: 'visible', timeout: 6000 });
      await page.locator(tid('codex-login-user-code')).first().waitFor({ state: 'visible', timeout: 6000 });
      await page.waitForTimeout(450);
      const code = (await page.locator(tid('codex-login-user-code')).first().textContent())?.trim() || '';
      await page.screenshot({ path: `${OUT}/desktop-light-modal.png` });
      ck('desktop/light clicking Codex 账号 opens CodexLoginModal and displays Device Code',
        code === 'ABCD-1234',
        `code=${code}`);

      // Wait for 2s poll -> authenticated -> auto-close (900ms) -> banner disappears
      await page.locator(tid('codex-login-modal')).first().waitFor({ state: 'detached', timeout: 10000 });
      await page.waitForFunction(() => !document.querySelector('[data-testid="chat-codex-login-banner"]'), null, { timeout: 6000 });
      ck('desktop/light after Device Code login completes, modal auto-closes and expired banner hides', true);

      // Reopen ChatInfoPanel -> detail updated to 已登录
      await page.locator(tid('chat-header-more')).first().click();
      await page.locator(tid('chat-info-row-codexLogin-detail')).first().waitFor({ state: 'visible', timeout: 6000 });
      await page.waitForFunction(
        () => (document.querySelector('[data-testid="chat-info-row-codexLogin-detail"]')?.textContent || '').includes('已登录'),
        null,
        { timeout: 6000 },
      );
      const updatedDetail = (await page.locator(tid('chat-info-row-codexLogin-detail')).first().textContent())?.trim() || '';
      ck('desktop/light ChatInfoPanel updates to 已登录 · sma***am@gmail.com with 0 page errors',
        updatedDetail === '已登录 · sma***am@gmail.com' && pageErrors.length === 0,
        JSON.stringify({ updatedDetail, pageErrors }));
    } finally {
      await ctx.close();
    }
  }

  // 2. Phone 390×844 Light: needs_login banner -> direct modal launch -> cancel sends cancel command
  {
    const { ctx, page, pageErrors } = await openChat({
      viewport: { width: 390, height: 844 },
      theme: 'light',
      initialState: 'needs_login',
      completeOnRead: false,
      phone: true,
    });
    try {
      await page.locator(tid('chat-codex-login-banner')).first().waitFor({ state: 'visible', timeout: 8000 });
      const bannerText = (await page.locator(tid('chat-codex-login-banner')).first().textContent())?.trim() || '';
      const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
      await page.screenshot({ path: `${OUT}/phone-light-banner.png` });
      ck('phone/390 light needs_login banner shows 立即登录 with 0 horizontal overflow',
        bannerText.includes('Codex 尚未登录') && bannerText.includes('立即登录') && overflow <= 0,
        JSON.stringify({ bannerText, overflow }));

      await page.locator(tid('chat-codex-login-banner-action')).first().click();
      await page.locator(tid('codex-login-user-code')).first().waitFor({ state: 'visible', timeout: 6000 });
      await page.waitForTimeout(450);
      await page.screenshot({ path: `${OUT}/phone-light-modal.png` });
      await page.locator(tid('codex-login-cancel')).first().click();
      await page.locator(tid('codex-login-modal')).first().waitFor({ state: 'detached', timeout: 5000 });
      await page.waitForFunction(() => window.__codexFx.actions.includes('cancel'), null, { timeout: 5000 });
      ck('phone/390 light closing CodexLoginModal sends cancel cleanly and 0 page errors',
        pageErrors.length === 0,
        JSON.stringify({ actions: await page.evaluate(() => window.__codexFx.actions), pageErrors }));
    } finally {
      await ctx.close();
    }
  }

  // 3. Dark theme visual checks (1280×900 desktop & 390×844 phone)
  {
    const { ctx, page, pageErrors } = await openChat({
      viewport: { width: 1280, height: 900 },
      theme: 'dark',
      initialState: 'expired',
      completeOnRead: false,
      phone: false,
    });
    try {
      await page.locator(tid('chat-codex-login-banner')).first().waitFor({ state: 'visible', timeout: 8000 });
      await page.locator(tid('chat-header-more')).first().click();
      await page.locator(tid('chat-info-row-codexLogin')).first().waitFor({ state: 'visible', timeout: 6000 });
      const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
      await page.screenshot({ path: `${OUT}/desktop-dark-info.png` });
      ck('desktop/1280 dark banner + ChatInfoPanel Codex row render cleanly with 0 overflow & 0 page errors',
        overflow <= 0 && pageErrors.length === 0);
    } finally {
      await ctx.close();
    }
  }
  {
    const { ctx, page, pageErrors } = await openChat({
      viewport: { width: 390, height: 844 },
      theme: 'dark',
      initialState: 'expired',
      completeOnRead: false,
      phone: true,
    });
    try {
      await page.locator(tid('chat-codex-login-banner')).first().waitFor({ state: 'visible', timeout: 8000 });
      const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
      await page.screenshot({ path: `${OUT}/phone-dark-banner.png` });
      ck('phone/390 dark expired banner renders cleanly with 0 overflow & 0 page errors',
        overflow <= 0 && pageErrors.length === 0);
    } finally {
      await ctx.close();
    }
  }

  // 4. Legacy node without codex_login_capable -> completely silent (0 banner, 0 ChatInfoPanel row)
  {
    const { ctx, page, pageErrors } = await openChat({
      viewport: { width: 1280, height: 900 },
      theme: 'light',
      initialState: 'expired',
      completeOnRead: false,
      phone: false,
      alias: '示例-B',
    });
    try {
      const bannerCount = await page.locator(tid('chat-codex-login-banner')).count();
      await page.locator(tid('chat-header-more')).first().click();
      await page.locator(tid('chat-info-panel')).first().waitFor({ state: 'visible', timeout: 6000 });
      const rowCount = await page.locator(tid('chat-info-row-codexLogin')).count();
      ck('legacy Codex node without codex_login_capable hides banner and ChatInfoPanel row silently (0 placeholder)',
        bannerCount === 0 && rowCount === 0 && pageErrors.length === 0,
        JSON.stringify({ bannerCount, rowCount }));
    } finally {
      await ctx.close();
    }
  }

  console.log(`\nALL PASS (${checks} checks, OUT=${OUT})`);
} finally {
  await browser.close();
  web.close();
}
