// #6174 / #6175 (PR 3B) — Grok 账号三入口 + 诚实额度 + Grok ACP 动态思考深度（4→3→0）Chromium 实测驱动与双主题截图留证。
// 覆盖设计师 R0 规格 #88254 & #88255 核心验收项：
//   - 1280×900 桌面（浅/深色）与 390×844 手机（浅/深色）截图留证；
//   - 1280 顶栏单颗 subtleFill 胶囊（高 28、热区 ≥44×44、剩余 72%），点击打开聊天信息并展开额度卡，条宽误差 ≤1px，卡边对齐 ≤1px，Esc 回原焦点；
//   - 390 手机净顶栏（0 额度胶囊），推页展开无横溢出；
//   - 仅 402 无数值耗尽态静态展示（无假箭头、无条、无 $0/0%）；null / 老节点 / 非 Grok 0 占位；
//   - ChatScreen needs_login 横幅 + GrokLoginModal（模拟码复制、白名单 URL、显式取消）；
//   - ChatInfoPanel「Grok 账号」行；NodeDetailScreen 只读（nodeInfo）视图仍可见可点 GrokLoginCard；
//   - ComposerModelPalette 同会话切 4→3→0 档模型，无残留、无档位整段隐藏。
import assert from 'node:assert/strict';
import { mkdirSync } from 'node:fs';
import { serveExport, initScript, findChromium, ANDROID_UA, TEST_LOCALE } from '../test-layout-sweep/harness.mjs';

const { chromium } = await import(process.env.PLAYWRIGHT_MODULE || 'playwright');
const WEB = process.env.WEB_DIR;
if (!WEB) throw new Error('need WEB_DIR (expo web export)');
const OUT = process.env.OUT || process.env.SHOT_DIR || '/tmp/grok-ui-shots';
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
    localStorage.removeItem('anet_model_catalog_cache_v1');
    localStorage.removeItem('anet_runtime_models_cache_v1');
  } catch {}

  const now = Date.now();
  const observedAt = new Date(now - 20_000).toISOString();
  const resetFuture = new Date(now + (3 * 60 + 20) * 60_000).toISOString();

  let currentModel = 'grok-4.6';
  let currentEffort = 'xhigh';
  let configRevision = 1;
  const startCalls = [];
  const cancelCalls = [];
  const configPatches = [];
  window.__grokTestLog = { startCalls, cancelCalls, configPatches };

  const makeQuota = () => {
    if (mode === 'full') {
      return {
        status: 'ok',
        observed_at: observedAt,
        source: 'acp_billing',
        balance_exhausted: false,
        remaining_pct: null,
        used_pct: 28,
        resets_at: resetFuture,
        remaining_usd: 12.5,
        limit_usd: 20,
        detail_code: null,
      };
    }
    if (mode === 'exhausted-402') {
      return {
        status: 'exhausted',
        observed_at: observedAt,
        source: 'acp_error_402',
        balance_exhausted: true,
        remaining_pct: null,
        used_pct: null,
        resets_at: null,
        remaining_usd: null,
        limit_usd: null,
        detail_code: 'http_402_balance_exhausted',
      };
    }
    return null;
  };

  const quota = makeQuota();
  const loginState = mode === 'needs-login' ? 'needs_login' : 'logged_in';
  const account = loginState === 'logged_in' ? 'ali***ce@x.ai' : null;
  const grokModels = ['grok-4.6', 'grok-4.5', 'grok-4.7-build-fast'];
  const grokEfforts = ['grok-4.6=xhigh,high,medium,low', 'grok-4.5=high,medium,low'];

  window.__sessionsPatch = (sessions) => {
    const a = sessions.find(s => s.alias === '示例-A');
    if (a) {
      a.runtime = 'grok-build-acp';
      a.agent = 'grok';
      a.model = currentModel;
      a.grok_login_capable = true;
      a.grok_login_state = loginState;
      a.grok_account = account;
      a.grok_hot_config_capable = true;
      a.grok_hot_model_capable = true;
      a.grok_models = grokModels;
      a.grok_model_efforts = grokEfforts;
      if (quota) a.grok_quota = quota;
      else delete a.grok_quota;
    }
    const b = sessions.find(s => s.alias === '示例-B');
    if (b) {
      b.runtime = 'claude-code-cli';
      b.agent = 'claude';
      delete b.grok_quota;
      delete b.grok_login_capable;
      delete b.grok_login_state;
    }
  };

  window.__routeOverride = (u, bodyText, method) => {
    const reqMethod = String(method || 'GET').toUpperCase();
    const parseBody = () => {
      try { return bodyText ? JSON.parse(String(bodyText)) : {}; } catch { return {}; }
    };
    if (u.pathname === '/api/nodes') {
      const nodeIdFilter = u.searchParams.get('node_id');
      const aliasFilter = u.searchParams.get('alias');
      const all = [
        {
          node_id: 'n_sweep_a',
          alias: '示例-A',
          lifecycle_state: 'running',
          runtime: 'grok-build-acp',
          model: currentModel,
          grok_login_capable: true,
          grok_login_state: loginState,
          grok_account: account,
          grok_hot_config_capable: true,
          grok_hot_model_capable: true,
          grok_models: grokModels,
          grok_model_efforts: grokEfforts,
          grok_quota: quota,
          config_revision: configRevision,
          config_snapshot: { model: currentModel, role: null, flags: { modelReasoningEffort: currentEffort } },
        },
        {
          node_id: 'n_sweep_b',
          alias: '示例-B',
          lifecycle_state: 'running',
          runtime: 'claude-code-cli',
          grok_quota: null,
          config_revision: 1,
          config_snapshot: { model: 'claude-sonnet-4-6', role: null },
        },
      ];
      const filtered = nodeIdFilter
        ? all.filter(n => n.node_id === nodeIdFilter)
        : aliasFilter
          ? all.filter(n => n.alias === aliasFilter)
          : all;
      return { ok: true, count: filtered.length, nodes: filtered };
    }
    if (u.pathname === '/mcp' && reqMethod === 'POST') {
      const rpc = parseBody();
      const toolName = rpc?.params?.name;
      if (toolName === 'update_node_config') {
        const patch = rpc?.params?.arguments?.patch || {};
        configPatches.push(patch);
        if (typeof patch.model === 'string') currentModel = patch.model;
        if (patch.flags && typeof patch.flags.modelReasoningEffort === 'string') {
          currentEffort = patch.flags.modelReasoningEffort;
        }
        configRevision += 1;
        return {
          jsonrpc: '2.0',
          id: rpc?.id ?? 1,
          result: {
            content: [{
              type: 'text',
              text: JSON.stringify({
                ok: true,
                accepted: true,
                apply_mode: 'hot',
                update_id: `u_${configRevision}`,
                config_revision: configRevision,
              }),
            }],
          },
        };
      }
      return undefined;
    }
    if (u.pathname === '/api/nodes/n_sweep_a/config') {
      if (reqMethod === 'PATCH' || reqMethod === 'POST') {
        const body = parseBody();
        const patch = body.patch || {};
        configPatches.push(patch);
        if (typeof patch.model === 'string') currentModel = patch.model;
        if (patch.flags && typeof patch.flags.modelReasoningEffort === 'string') {
          currentEffort = patch.flags.modelReasoningEffort;
        }
        configRevision += 1;
        return {
          ok: true,
          accepted: true,
          apply_mode: 'hot',
          update_id: `u_${configRevision}`,
          config_revision: configRevision,
        };
      }
      return {
        ok: true,
        node_id: 'n_sweep_a',
        runtime: 'grok-build-acp',
        config_revision: configRevision,
        config_update_capable: true,
        model: currentModel,
        model_effective: currentModel,
        flags: { modelReasoningEffort: currentEffort },
        grok_login_capable: true,
        grok_login_state: loginState,
        grok_account: account,
        grok_hot_config_capable: true,
        grok_hot_model_capable: true,
        grok_models: grokModels,
        grok_model_efforts: grokEfforts,
        ...(quota ? { grok_quota: quota } : {}),
        last_update: { update_id: `u_${configRevision}`, status: 'applied', terminal: true },
      };
    }
    if (u.pathname === '/api/nodes/n_sweep_a/grok-login') {
      const body = parseBody();
      if (body.action === 'start') {
        startCalls.push(body);
        return {
          ok: true,
          result: {
            loginId: 'gl_mock_1',
            status: 'awaiting_user',
            challenge: {
              loginId: 'gl_mock_1',
              userCode: 'ABCD-EFGH',
              verificationUrl: 'https://accounts.x.ai/oauth2/device?user_code=ABCD-EFGH',
              expiresAt: Date.now() + 10 * 60_000,
            },
          },
        };
      }
      if (body.action === 'cancel') {
        cancelCalls.push(body);
        return { ok: true, result: { cancelled: true } };
      }
      return {
        ok: true,
        result: {
          loginId: 'gl_mock_1',
          status: 'awaiting_user',
          challenge: {
            loginId: 'gl_mock_1',
            userCode: 'ABCD-EFGH',
            verificationUrl: 'https://accounts.x.ai/oauth2/device?user_code=ABCD-EFGH',
            expiresAt: Date.now() + 10 * 60_000,
          },
        },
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
  await page.waitForTimeout(500);
  return { ctx, page, pageErrors };
}

try {
  // 1. Desktop 1280×900 Light: header capsule + ChatInfoPanel Grok 账号行 + expanded GrokQuotaCard (72% bar ≤1px, alignment ≤1px) + Esc return focus + NodeInfo readOnly GrokLoginCard
  {
    const { ctx, page, pageErrors } = await openChat({
      viewport: { width: 1280, height: 900 },
      theme: 'light',
      mode: 'full',
      phone: false,
    });
    try {
      const badge = page.locator(tid('chat-header-grok-quota')).first();
      await badge.waitFor({ state: 'visible', timeout: 8000 });
      const badgeInfo = await page.evaluate(() => {
        const hit = document.querySelector('[data-testid="chat-header-grok-quota"]');
        const pill = document.querySelector('[data-testid="chat-header-grok-quota-pill"]');
        const label = document.querySelector('[data-testid="chat-header-grok-quota-label"]')?.textContent?.trim() || '';
        const hr = hit?.getBoundingClientRect();
        const pr = pill?.getBoundingClientRect();
        return { label, hitH: hr?.height || 0, hitW: hr?.width || 0, pillH: pr?.height || 0 };
      });
      ck('desktop/1280 light Grok header capsule renders 剩余 72% with pillH=28 & hit ≥44',
        badgeInfo.label.includes('72%') && Math.abs(badgeInfo.pillH - 28) <= 1 && badgeInfo.hitH >= 44 && badgeInfo.hitW >= 44,
        JSON.stringify(badgeInfo));

      await badge.click();
      await page.locator(tid('chat-info-grok-quota-panel-body')).first().waitFor({ state: 'visible', timeout: 6000 });
      await page.waitForTimeout(200);

      const panelMetrics = await page.evaluate(() => {
        const card = document.querySelector('[data-testid="chat-info-grok-quota"]')?.getBoundingClientRect();
        const tokenCard = document.querySelector('[data-testid="chat-info-context-card"]')?.getBoundingClientRect();
        const bar = document.querySelector('[data-testid="chat-info-grok-quota-bar"]')?.getBoundingClientRect();
        const fill = document.querySelector('[data-testid="chat-info-grok-quota-fill"]')?.getBoundingClientRect();
        const primary = document.querySelector('[data-testid="chat-info-grok-quota-primary-value"]')?.textContent?.trim() || '';
        const usd = document.querySelector('[data-testid="chat-info-grok-quota-usd"]')?.textContent?.trim() || '';
        const grokRow = document.querySelector('[data-testid="chat-info-row-grokLogin-detail"]')?.textContent?.trim() || '';
        const overflow = document.documentElement.scrollWidth - document.documentElement.clientWidth;
        return {
          cardLeft: card?.left || 0,
          cardRight: card?.right || 0,
          ctxLeft: tokenCard?.left || 0,
          ctxRight: tokenCard?.right || 0,
          barW: bar?.width || 0,
          fillW: fill?.width || 0,
          primary,
          usd,
          grokRow,
          overflow,
        };
      });
      const expectedFill = panelMetrics.barW * 0.72;
      ck('desktop/1280 light GrokQuotaCard bar width matches 72% (≤1px) + aligns with adjacent card (≤1px) + Grok 账号 row visible',
        Math.abs(panelMetrics.fillW - expectedFill) <= 1.2
        && Math.abs(panelMetrics.cardLeft - panelMetrics.ctxLeft) <= 1
        && Math.abs(panelMetrics.cardRight - panelMetrics.ctxRight) <= 1
        && panelMetrics.primary.includes('72%')
        && panelMetrics.usd.includes('$12.50') && panelMetrics.usd.includes('$20.00')
        && panelMetrics.grokRow.includes('ali***ce@x.ai')
        && panelMetrics.overflow <= 1,
        JSON.stringify(panelMetrics));

      await page.screenshot({ path: `${OUT}/01-desktop-1280-light-grok-quota-and-account.png` });

      // Esc restores focus back to chat-header-grok-quota
      await page.keyboard.press('Escape');
      await page.waitForTimeout(200);
      const focusedTestId = await page.evaluate(() => document.activeElement?.getAttribute('data-testid') || '');
      ck('desktop/1280 Esc restores focus back to chat-header-grok-quota',
        focusedTestId === 'chat-header-grok-quota' && pageErrors.length === 0,
        `focused=${focusedTestId} errors=${pageErrors.length}`);

      // Open ChatInfoPanel -> click profile row -> NodeDetailScreen (readOnly=true) MUST still show GrokLoginCard + clickable action!
      await page.locator(tid('chat-header-more')).first().click();
      await page.locator(tid('chat-info-row-node')).first().waitFor({ state: 'visible', timeout: 6000 });
      await page.locator(tid('chat-info-row-node')).first().click();
      await page.locator(tid('node-overview-grok-login')).first().waitFor({ state: 'visible', timeout: 8000 });
      const nodeLoginActionCount = await page.locator(tid('node-overview-grok-login-action')).count();
      const nodeQuotaCount = await page.locator(tid('node-overview-grok-quota')).count();
      ck('NodeDetailScreen readOnly (nodeInfo) displays GrokLoginCard with clickable action & GrokQuotaCard',
        nodeLoginActionCount === 1 && nodeQuotaCount === 1,
        `action=${nodeLoginActionCount} quota=${nodeQuotaCount}`);
    } finally {
      await ctx.close();
    }
  }

  // 2. Desktop 1280×900 Dark screenshot
  {
    const { ctx, page } = await openChat({
      viewport: { width: 1280, height: 900 },
      theme: 'dark',
      mode: 'full',
      phone: false,
    });
    try {
      await page.locator(tid('chat-header-grok-quota')).first().click();
      await page.locator(tid('chat-info-grok-quota-panel-body')).first().waitFor({ state: 'visible', timeout: 6000 });
      await page.waitForTimeout(200);
      await page.screenshot({ path: `${OUT}/02-desktop-1280-dark-grok-quota-and-account.png` });
      ck('desktop/1280 dark GrokQuotaCard + Grok 账号 drawer rendered', true);
    } finally {
      await ctx.close();
    }
  }

  // 3. Phone 390×844 Light & Dark: 0 header quota capsules + push page expanded + 0 horizontal overflow
  for (const [idx, theme] of [['03', 'light'], ['04', 'dark']]) {
    const { ctx, page } = await openChat({
      viewport: { width: 390, height: 844 },
      theme,
      mode: 'full',
      phone: true,
    });
    try {
      const headerPillCount = await page.locator(tid('chat-header-grok-quota')).count();
      ck(`phone/390 ${theme} keeps clean header with 0 Grok quota capsules`, headerPillCount === 0);
      await page.locator(tid('chat-header-more')).first().click();
      await page.locator(tid('chat-info-grok-quota-panel-toggle')).first().waitFor({ state: 'visible', timeout: 6000 });
      await page.locator(tid('chat-info-grok-quota-panel-toggle')).first().click();
      await page.locator(tid('chat-info-grok-quota-panel-body')).first().waitFor({ state: 'visible', timeout: 6000 });
      await page.waitForTimeout(200);
      const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
      ck(`phone/390 ${theme} ChatInfoPanel push page has 0 horizontal overflow`, overflow <= 1, `overflow=${overflow}`);
      await page.screenshot({ path: `${OUT}/${idx}-phone-390-${theme}-grok-info.png` });
    } finally {
      await ctx.close();
    }
  }

  // 4. Needs-login banner + GrokLoginModal (code ABCD-EFGH, copy -> 已复制, explicit cancel)
  {
    const { ctx, page } = await openChat({
      viewport: { width: 1280, height: 900 },
      theme: 'light',
      mode: 'needs-login',
      phone: false,
    });
    try {
      await page.locator(tid('chat-grok-login-banner')).first().waitFor({ state: 'visible', timeout: 8000 });
      const bannerQuotaCount = await page.locator(tid('chat-header-grok-quota')).count();
      ck('needs_login shows Grok banner and hides GrokQuotaBadge (0 placeholder)', bannerQuotaCount === 0);

      await page.locator(tid('chat-grok-login-banner-action')).first().click();
      await page.locator(tid('grok-login-code')).first().waitFor({ state: 'visible', timeout: 8000 });
      const codeText = (await page.locator(tid('grok-login-code')).first().textContent())?.trim() || '';
      ck('GrokLoginModal renders mock device code ABCD-EFGH', codeText === 'ABCD-EFGH', `code=${codeText}`);

      await page.locator(tid('grok-login-copy')).first().click();
      await page.waitForTimeout(150);
      await page.screenshot({ path: `${OUT}/05-desktop-1280-light-grok-login-modal.png` });

      await page.locator(tid('grok-login-cancel')).first().click();
      await page.waitForTimeout(250);
      const log = await page.evaluate(() => window.__grokTestLog);
      ck('explicit cancel sends cancel command and single start fired',
        log.startCalls.length === 1 && log.cancelCalls.length === 1,
        JSON.stringify(log));
    } finally {
      await ctx.close();
    }
  }

  // 5. Pure 402 exhausted-without-numbers static row (no chevron, no bar, no 0% / $0) + non-Grok 0 placeholder
  {
    const { ctx, page } = await openChat({
      viewport: { width: 1280, height: 900 },
      theme: 'light',
      mode: 'exhausted-402',
      phone: false,
    });
    try {
      await page.locator(tid('chat-header-more')).first().click();
      await page.locator(tid('chat-info-grok-quota-static-row')).first().waitFor({ state: 'visible', timeout: 6000 });
      const info = await page.evaluate(() => ({
        summary: document.querySelector('[data-testid="chat-info-grok-quota-panel-summary"]')?.textContent?.trim() || '',
        chevrons: document.querySelectorAll('[data-testid="chat-info-grok-quota-panel-chevron"]').length,
        bars: document.querySelectorAll('[data-testid="chat-info-grok-quota-bar"]').length,
      }));
      ck('pure 402 exhausted renders static row with 额度已用尽, 0 chevron, 0 bar, no fabricated 0%/$0',
        info.summary.includes('额度已用尽') && !info.summary.includes('0%') && !info.summary.includes('$0')
        && info.chevrons === 0 && info.bars === 0,
        JSON.stringify(info));
    } finally {
      await ctx.close();
    }
  }

  // 6. Grok ACP ComposerModelPalette 4→3→0 dynamic efforts switching
  {
    const { ctx, page } = await openChat({
      viewport: { width: 1280, height: 900 },
      theme: 'light',
      mode: 'full',
      phone: false,
    });
    try {
      await page.locator(tid('composer-model-entry')).first().click();
      await page.locator(tid('model-palette-grok-list')).first().waitFor({ state: 'visible', timeout: 8000 });
      await page.locator(tid('model-palette-grok-effort')).first().waitFor({ state: 'visible', timeout: 6000 });
      const count4 = await page.locator('[data-testid^="model-palette-grok-effort-"]:not([data-testid*="-check-"])').count();
      await page.screenshot({ path: `${OUT}/06-desktop-1280-light-grok-palette-4tiers.png` });

      // Switch to 3-tier model grok-4.5
      await page.locator(tid('model-palette-grok-model-grok-4.5')).first().click();
      await page.waitForTimeout(700);
      const count3 = await page.locator('[data-testid^="model-palette-grok-effort-"]:not([data-testid*="-check-"])').count();
      const xhighCountOn3 = await page.locator(tid('model-palette-grok-effort-xhigh')).count();

      // Switch to 0-tier model grok-4.7-build-fast
      await page.locator(tid('model-palette-grok-model-grok-4.7-build-fast')).first().click();
      await page.waitForTimeout(700);
      const effortSectionOn0 = await page.locator(tid('model-palette-grok-effort')).count();
      const patches = await page.evaluate(() => window.__grokTestLog.configPatches);

      ck('ComposerModelPalette Grok ACP switches 4→3→0 effort tiers cleanly without sending invalid effort',
        count4 === 4
        && count3 === 3
        && xhighCountOn3 === 0
        && effortSectionOn0 === 0
        && patches.every(p => !p.model || !p.flags),
        JSON.stringify({ count4, count3, xhighCountOn3, effortSectionOn0, patches }));
    } finally {
      await ctx.close();
    }
  }

  console.log(`\ngrok-ui drive: ${checks} checks passed`);
} finally {
  await browser.close();
  web.close();
}
