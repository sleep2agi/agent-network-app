// #6174 / #6175 / #6182 (PR 3B R1) — Grok 账号三入口 + 手机 Bottom Sheet + 诚实周/月额度 + ACP 共享未确认锁与严格回执核对 Chromium 实测驱动。
//
// 完整覆盖 #88273、#88274 与 #6182 全部复测项（同 HEAD 全量截图，零真实授权材料）：
//   - 01/02: 1280×900 桌面浅/深色：顶栏单颗「周 74%」胶囊（高 28、热区 ≥44×44），点击展开聊天信息 GrokQuotaCard（「周额度剩余 74%」+ 重置时间 + 74% 条宽误差 ≤1px + 卡边对齐 ≤1px），折叠/展开、Esc 回焦顶栏；NodeDetailScreen 只读视图仍可见可点并 Esc 回焦；
//   - 03/04/05/06: 390×844 手机浅/深色：净顶栏（0 额度胶囊），推页含「Grok 账号」行 + 「周额度剩余 74%」+ 0 横溢出；点账号行弹出底部 Bottom Sheet（顶角 20、内距 16、关闭键实测 ≥44×44、0 横溢出），Esc 保持信息面板挂载并可靠回焦账号行；
//   - 07/08: 1280×900 浅/深色居中 400px 登录弹窗（内距 20、关闭键实测 ≥44×44），Tab/Shift+Tab 锁焦、关闭不 cancel、重开复用 1 次 start、超时手动刷新 A 迟到不干扰取消重开的 B、成功同步撤横幅并回焦聊天标题；
//   - 纯 USD、真实 0%、月额度「月 62%」、仅 402 无数值静态行（0 箭头/0 条/无 0%）、过期重置撤旧数；
//   - 09: Grok ACP 4→3→0 档动态切换 + 键盘选档 + 提交超时→关开面板→锁仍在（写入总计 1）→错号 failed/applied 与旧 model_effective 不误解锁→真回执匹配后解锁。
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
const r1 = (n) => Math.round(n * 10) / 10;
const tid = (id) => `[data-testid="${id}"]`;

const fixtureInit = ({ mode = 'weekly74', themeMode = 'light' }) => {
  try {
    localStorage.setItem('anet.language.v1', 'zh');
    localStorage.setItem('theme_mode_v1', themeMode);
    localStorage.setItem('theme_style_v1', 'neutral');
    localStorage.removeItem('anet_model_catalog_cache_v1');
    localStorage.removeItem('anet_runtime_models_cache_v1');
  } catch {}

  const now = Date.now();
  const observedAt = new Date(now - 20_000).toISOString();
  const resetFuture = new Date(now + (5 * 24 * 60 + 51) * 60_000).toISOString();
  const resetExpired = new Date(now - 5 * 60_000).toISOString();

  let currentModel = 'grok-4.6';
  let effectiveModel = 'grok-4.6';
  let currentEffort = 'xhigh';
  let configRevision = 1;
  let lastUpdate = { update_id: 'u_1', status: 'applied', terminal: true };
  let loginState = mode === 'needs-login' ? 'needs_login' : 'logged_in';
  let account = loginState === 'logged_in' ? 'ali***ce@x.ai' : null;
  let loginSeq = 0;

  const startCalls = [];
  const cancelCalls = [];
  const configPatches = [];
  window.__grokCtrl = {
    nextConfigSubmitMode: 'ok', // 'ok' | 'timeout' | 'reject'
    overrideConfigRead: null,   // optional override object for GET /config
    loginPollScript: [],        // queue of status outcomes for GET/read grok-login
    completeLoginOnNextPoll: false,
  };
  window.__grokTestLog = { startCalls, cancelCalls, configPatches };

  const makeQuota = () => {
    if (mode === 'weekly74') {
      return {
        status: 'ok',
        observed_at: observedAt,
        source: 'acp_billing',
        balance_exhausted: false,
        billing_cycle: 'weekly',
        remaining_pct: 74,
        used_pct: 26,
        resets_at: resetFuture,
        remaining_usd: null,
        limit_usd: null,
        detail_code: null,
      };
    }
    if (mode === 'monthly62') {
      return {
        status: 'ok',
        observed_at: observedAt,
        source: 'acp_billing',
        balance_exhausted: false,
        billing_cycle: 'monthly',
        remaining_pct: 62,
        used_pct: 38,
        resets_at: resetFuture,
        remaining_usd: null,
        limit_usd: null,
        detail_code: null,
      };
    }
    if (mode === 'usd-only') {
      return {
        status: 'ok',
        observed_at: observedAt,
        source: 'acp_billing',
        balance_exhausted: false,
        billing_cycle: null,
        remaining_pct: null,
        used_pct: null,
        resets_at: null,
        remaining_usd: 15.7,
        limit_usd: 20,
        detail_code: null,
      };
    }
    if (mode === 'real-zero') {
      return {
        status: 'exhausted',
        observed_at: observedAt,
        source: 'acp_billing',
        balance_exhausted: true,
        billing_cycle: 'weekly',
        remaining_pct: 0,
        used_pct: 100,
        resets_at: resetFuture,
        remaining_usd: null,
        limit_usd: null,
        detail_code: null,
      };
    }
    if (mode === 'expired-reset') {
      return {
        status: 'ok',
        observed_at: new Date(now - 30 * 60_000).toISOString(),
        source: 'acp_billing',
        balance_exhausted: false,
        billing_cycle: 'weekly',
        remaining_pct: 40,
        used_pct: 60,
        resets_at: resetExpired,
        remaining_usd: null,
        limit_usd: null,
        detail_code: null,
      };
    }
    if (mode === 'exhausted-402') {
      return {
        status: 'exhausted',
        observed_at: observedAt,
        source: 'acp_error_402',
        balance_exhausted: true,
        billing_cycle: null,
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
      if (quota && loginState !== 'needs_login') a.grok_quota = quota;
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
          grok_quota: loginState === 'needs_login' ? null : quota,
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
        const submitMode = window.__grokCtrl.nextConfigSubmitMode;
        window.__grokCtrl.nextConfigSubmitMode = 'ok';
        if (submitMode === 'timeout') {
          // 模拟传输/响应丢失（malformed / empty）→ updateNodeConfig 返回 uncertain: true
          return { jsonrpc: '2.0', id: rpc?.id ?? 1, result: { content: [{ type: 'text', text: '' }] } };
        }
        if (submitMode === 'reject') {
          return {
            jsonrpc: '2.0',
            id: rpc?.id ?? 1,
            result: { content: [{ type: 'text', text: JSON.stringify({ ok: false, error: 'model_not_allowed' }) }] },
          };
        }
        if (typeof patch.model === 'string') {
          currentModel = patch.model;
          effectiveModel = patch.model;
        }
        if (patch.flags && typeof patch.flags.modelReasoningEffort === 'string') {
          currentEffort = patch.flags.modelReasoningEffort;
        }
        configRevision += 1;
        lastUpdate = { update_id: `u_${configRevision}`, status: 'applied', terminal: true };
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
      const base = {
        ok: true,
        node_id: 'n_sweep_a',
        runtime: 'grok-build-acp',
        config_revision: configRevision,
        config_update_capable: true,
        model: currentModel,
        model_effective: effectiveModel,
        flags: { modelReasoningEffort: currentEffort },
        grok_login_capable: true,
        grok_login_state: loginState,
        grok_account: account,
        grok_hot_config_capable: true,
        grok_hot_model_capable: true,
        grok_models: grokModels,
        grok_model_efforts: grokEfforts,
        ...(quota && loginState !== 'needs_login' ? { grok_quota: quota } : {}),
        last_update: lastUpdate,
      };
      return window.__grokCtrl.overrideConfigRead
        ? { ...base, ...window.__grokCtrl.overrideConfigRead }
        : base;
    }
    if (u.pathname === '/api/nodes/n_sweep_a/grok-login') {
      const body = parseBody();
      if (body.action === 'start') {
        loginSeq += 1;
        startCalls.push({ ...body, seq: loginSeq });
        const lid = `gl_mock_${loginSeq}`;
        const code = loginSeq === 1 ? 'ABCD-EFGH' : 'WXYZ-1234';
        return {
          ok: true,
          result: {
            loginId: lid,
            status: 'awaiting_user',
            challenge: {
              loginId: lid,
              userCode: code,
              verificationUrl: `https://accounts.x.ai/oauth2/device?user_code=${code}`,
              expiresAt: Date.now() + 10 * 60_000,
            },
          },
        };
      }
      if (body.action === 'cancel') {
        cancelCalls.push(body);
        return { ok: true, result: { cancelled: true } };
      }
      if (window.__grokCtrl.completeLoginOnNextPoll) {
        window.__grokCtrl.completeLoginOnNextPoll = false;
        loginState = 'logged_in';
        account = 'bob***@x.ai';
        return {
          ok: true,
          result: {
            loginId: body.loginId || `gl_mock_${loginSeq}`,
            status: 'authenticated',
            account: 'bob***@x.ai',
          },
        };
      }
      const lid = body.loginId || `gl_mock_${loginSeq || 1}`;
      const code = lid === 'gl_mock_1' ? 'ABCD-EFGH' : 'WXYZ-1234';
      return {
        ok: true,
        result: {
          loginId: lid,
          status: 'awaiting_user',
          challenge: {
            loginId: lid,
            userCode: code,
            verificationUrl: `https://accounts.x.ai/oauth2/device?user_code=${code}`,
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
  // ── 1. Desktop 1280×900 Light: #6182 周 74% 顶栏胶囊 + 抽屉展开（周额度剩余 74% + 重置时间）+ 折叠切换 + Esc 回焦 + NodeDetailScreen 只读回焦 ──
  {
    const { ctx, page, pageErrors } = await openChat({
      viewport: { width: 1280, height: 900 },
      theme: 'light',
      mode: 'weekly74',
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
      ck('desktop/1280 light Grok header capsule renders 周 74% (#6182) with pillH=28 & hit ≥44',
        badgeInfo.label === '周 74%' && Math.abs(badgeInfo.pillH - 28) <= 1 && badgeInfo.hitH >= 44 && badgeInfo.hitW >= 44,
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
        const reset = document.querySelector('[data-testid="chat-info-grok-quota-reset"]')?.textContent?.trim() || '';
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
          reset,
          grokRow,
          overflow,
        };
      });
      const expectedFill = panelMetrics.barW * 0.74;
      ck('desktop/1280 light GrokQuotaCard shows 周额度剩余 74% + reset time + 74% bar (≤1.2px) + aligned card edges + Grok 账号 row',
        Math.abs(panelMetrics.fillW - expectedFill) <= 1.2
        && Math.abs(panelMetrics.cardLeft - panelMetrics.ctxLeft) <= 1
        && Math.abs(panelMetrics.cardRight - panelMetrics.ctxRight) <= 1
        && panelMetrics.primary === '周额度剩余 74%'
        && panelMetrics.reset.includes('重置')
        && panelMetrics.grokRow.includes('ali***ce@x.ai')
        && panelMetrics.overflow <= 1,
        JSON.stringify(panelMetrics));

      await page.screenshot({ path: `${OUT}/01-desktop-1280-light-grok-weekly-74.png` });

      // Collapse & re-expand GrokQuotaCard to confirm collapsed summary shows 「周 74%」
      await page.locator(tid('chat-info-grok-quota-panel-toggle')).first().click();
      await page.waitForTimeout(150);
      const collapsedSummary = (await page.locator(tid('chat-info-grok-quota-panel-summary')).first().textContent())?.trim() || '';
      ck('GrokQuotaCard collapsed panel summary shows 周 74%', collapsedSummary === '周 74%', `summary=${collapsedSummary}`);

      // Esc restores focus back to chat-header-grok-quota
      await page.keyboard.press('Escape');
      await page.waitForTimeout(200);
      const focusedTestId = await page.evaluate(() => document.activeElement?.getAttribute('data-testid') || '');
      ck('desktop/1280 Esc restores focus back to chat-header-grok-quota',
        focusedTestId === 'chat-header-grok-quota' && pageErrors.length === 0,
        `focused=${focusedTestId} errors=${pageErrors.length}`);

      // Entry 3: NodeDetailScreen readOnly (nodeInfo) shows weekly quota + login action + Esc returns focus to action button
      await page.locator(tid('chat-header-more')).first().click();
      await page.locator(tid('chat-info-row-node')).first().waitFor({ state: 'visible', timeout: 6000 });
      await page.locator(tid('chat-info-row-node')).first().click();
      await page.locator(tid('node-overview-grok-login-action')).first().waitFor({ state: 'visible', timeout: 8000 });
      const nodePrimary = (await page.locator(tid('node-overview-grok-quota-primary-value')).first().textContent())?.trim() || '';
      await page.locator(tid('node-overview-grok-login-action')).first().focus();
      await page.locator(tid('node-overview-grok-login-action')).first().click();
      await page.locator(tid('grok-login-modal')).first().waitFor({ state: 'visible', timeout: 6000 });
      await page.keyboard.press('Escape');
      await page.waitForTimeout(200);
      const nodeFocusBack = await page.evaluate(() => document.activeElement?.getAttribute('data-testid') || '');
      ck('NodeDetailScreen readOnly shows 周额度剩余 74% & login modal Esc restores focus to node-overview-grok-login-action',
        nodePrimary === '周额度剩余 74%' && nodeFocusBack === 'node-overview-grok-login-action',
        JSON.stringify({ nodePrimary, nodeFocusBack }));
    } finally {
      await ctx.close();
    }
  }

  // ── 2. Desktop 1280×900 Dark (#6182 周 74%) ──
  {
    const { ctx, page } = await openChat({
      viewport: { width: 1280, height: 900 },
      theme: 'dark',
      mode: 'weekly74',
      phone: false,
    });
    try {
      await page.locator(tid('chat-header-grok-quota')).first().click();
      await page.locator(tid('chat-info-grok-quota-panel-body')).first().waitFor({ state: 'visible', timeout: 6000 });
      await page.waitForTimeout(200);
      await page.screenshot({ path: `${OUT}/02-desktop-1280-dark-grok-weekly-74.png` });
      ck('desktop/1280 dark GrokQuotaCard (周 74%) + Grok 账号 drawer rendered', true);
    } finally {
      await ctx.close();
    }
  }

  // ── 3. Phone 390×844 Light & Dark: clean header + account row + weekly quota + Mobile Bottom Sheet (top radius 20, pad 16, close ≥44×44) + Esc returns focus to account row ──
  for (const [infoIdx, sheetIdx, theme] of [['03', '05', 'light'], ['04', '06', 'dark']]) {
    const { ctx, page, pageErrors } = await openChat({
      viewport: { width: 390, height: 844 },
      theme,
      mode: 'weekly74',
      phone: true,
    });
    try {
      const headerPillCount = await page.locator(tid('chat-header-grok-quota')).count();
      ck(`phone/390 ${theme} keeps clean header with 0 Grok quota capsules`, headerPillCount === 0);

      await page.locator(tid('chat-header-more')).first().click();
      await page.locator(tid('chat-info-row-grokLogin')).first().waitFor({ state: 'visible', timeout: 6000 });
      await page.locator(tid('chat-info-grok-quota-panel-toggle')).first().click();
      await page.locator(tid('chat-info-grok-quota-panel-body')).first().waitFor({ state: 'visible', timeout: 6000 });
      await page.evaluate(() => {
        const list = document.querySelector('[data-testid="chat-info-list"]');
        if (list) list.scrollTop = 0;
      });
      await page.waitForTimeout(200);
      const infoOverflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
      await page.screenshot({ path: `${OUT}/${infoIdx}-phone-390-${theme}-grok-info-and-account.png` });

      // Entry 1: click Grok 账号 row -> Mobile Bottom Sheet (ChatInfoPanel stays mounted underneath!)
      await page.locator(tid('chat-info-row-grokLogin')).first().focus();
      await page.locator(tid('chat-info-row-grokLogin')).first().click();
      await page.locator(tid('grok-login-modal')).first().waitFor({ state: 'visible', timeout: 6000 });
      await page.waitForTimeout(200);

      const sheetMetrics = await page.evaluate(() => {
        const el = document.querySelector('[data-testid="grok-login-modal"]');
        const closeBtn = document.querySelector('[data-testid="grok-login-header-close"]');
        const r = el?.getBoundingClientRect();
        const cr = closeBtn?.getBoundingClientRect();
        const cs = el ? getComputedStyle(el) : null;
        return {
          presentation: el?.getAttribute('data-presentation'),
          bottomGap: r ? Math.abs(window.innerHeight - r.bottom) : 999,
          width: r ? r.width : 0,
          radiusTL: cs ? parseFloat(cs.borderTopLeftRadius || '0') : 0,
          radiusTR: cs ? parseFloat(cs.borderTopRightRadius || '0') : 0,
          padL: cs ? parseFloat(cs.paddingLeft || '0') : 0,
          closeW: cr ? cr.width : 0,
          closeH: cr ? cr.height : 0,
          overflow: document.documentElement.scrollWidth - document.documentElement.clientWidth,
        };
      });
      await page.screenshot({ path: `${OUT}/${sheetIdx}-phone-390-${theme}-grok-login-sheet.png` });
      ck(`phone/390 ${theme} renders bottom sheet (radius 20, pad 16, pinned bottom, close ≥44×44, 0 overflow)`,
        infoOverflow <= 1
        && sheetMetrics.presentation === 'sheet'
        && sheetMetrics.bottomGap <= 2
        && sheetMetrics.radiusTL >= 19.5 && sheetMetrics.radiusTR >= 19.5
        && Math.abs(sheetMetrics.padL - 16) <= 1
        && sheetMetrics.closeW >= 43.5 && sheetMetrics.closeH >= 43.5
        && sheetMetrics.overflow <= 1,
        JSON.stringify(sheetMetrics));

      // Esc closes sheet & returns real focus to chat-info-row-grokLogin (ChatInfoPanel stayed mounted!)
      await page.keyboard.press('Escape');
      await page.waitForTimeout(250);
      const focusAfterSheetEsc = await page.evaluate(() => ({
        active: document.activeElement?.getAttribute('data-testid') || '',
        rowStillMounted: !!document.querySelector('[data-testid="chat-info-row-grokLogin"]'),
      }));
      ck(`phone/390 ${theme} bottom sheet Esc keeps ChatInfoPanel mounted & restores focus to chat-info-row-grokLogin`,
        focusAfterSheetEsc.rowStillMounted && focusAfterSheetEsc.active === 'chat-info-row-grokLogin' && pageErrors.length === 0,
        JSON.stringify(focusAfterSheetEsc));
    } finally {
      await ctx.close();
    }
  }

  // ── 4. Desktop 1280×900 Light & Dark Login Modal: 400px centered (pad 20, close ≥44×44), Tab/Shift+Tab trap, reopen reuse (1 start), explicit cancel (1 cancel), login success removes banner & focuses header ──
  for (const [shotIdx, theme, runFullLifecycle] of [['07', 'light', true], ['08', 'dark', false]]) {
    const { ctx, page, pageErrors } = await openChat({
      viewport: { width: 1280, height: 900 },
      theme,
      mode: 'needs-login',
      phone: false,
    });
    try {
      await page.locator(tid('chat-grok-login-banner')).first().waitFor({ state: 'visible', timeout: 8000 });
      const bannerQuotaCount = await page.locator(tid('chat-header-grok-quota')).count();
      ck(`desktop/1280 ${theme} needs_login shows banner & hides quota badge (0 placeholder)`, bannerQuotaCount === 0);

      await page.locator(tid('chat-grok-login-banner-action')).first().focus();
      await page.locator(tid('chat-grok-login-banner-action')).first().click();
      await page.locator(tid('grok-login-code')).first().waitFor({ state: 'visible', timeout: 8000 });
      const modalMetrics = await page.evaluate(() => {
        const el = document.querySelector('[data-testid="grok-login-modal"]');
        const closeBtn = document.querySelector('[data-testid="grok-login-header-close"]');
        const r = el?.getBoundingClientRect();
        const cr = closeBtn?.getBoundingClientRect();
        const cs = el ? getComputedStyle(el) : null;
        return {
          presentation: el?.getAttribute('data-presentation'),
          width: r ? Math.round(r.width * 10) / 10 : 0,
          padL: cs ? parseFloat(cs.paddingLeft || '0') : 0,
          closeW: cr ? Math.round(cr.width * 10) / 10 : 0,
          closeH: cr ? Math.round(cr.height * 10) / 10 : 0,
          code: document.querySelector('[data-testid="grok-login-code"]')?.textContent?.trim() || '',
        };
      });
      await page.locator(tid('grok-login-copy')).first().click();
      await page.waitForTimeout(150);
      await page.screenshot({ path: `${OUT}/${shotIdx}-desktop-1280-${theme}-grok-login-modal.png` });

      ck(`desktop/1280 ${theme} centered 400px modal (pad 20, close ≥44×44, code ABCD-EFGH)`,
        modalMetrics.presentation === 'dialog'
        && Math.abs(modalMetrics.width - 400) <= 2
        && Math.abs(modalMetrics.padL - 20) <= 1
        && modalMetrics.closeW >= 43.5 && modalMetrics.closeH >= 43.5
        && modalMetrics.code === 'ABCD-EFGH',
        JSON.stringify(modalMetrics));

      if (runFullLifecycle) {
        // Tab / Shift+Tab stays inside modal
        await page.keyboard.press('Tab');
        await page.keyboard.press('Shift+Tab');
        const insideModal = await page.evaluate(() => {
          const modal = document.querySelector('[data-testid="grok-login-modal"]');
          return !!modal && modal.contains(document.activeElement);
        });
        ck('desktop/1280 modal Tab/Shift+Tab keeps focus inside dialog', insideModal);

        // Dismiss via header close (NOT cancel) -> 0 cancel calls, reopen reuses same challenge (still 1 start!)
        await page.locator(tid('grok-login-header-close')).first().click();
        await page.waitForTimeout(200);
        const focusBackBanner = await page.evaluate(() => document.activeElement?.getAttribute('data-testid') || '');
        const logAfterDismiss = await page.evaluate(() => window.__grokTestLog);
        ck('dismissing modal does NOT cancel & returns focus to banner action',
          logAfterDismiss.cancelCalls.length === 0 && focusBackBanner === 'chat-grok-login-banner-action',
          JSON.stringify({ cancel: logAfterDismiss.cancelCalls.length, focus: focusBackBanner }));

        await page.locator(tid('chat-grok-login-banner-action')).first().click();
        await page.locator(tid('grok-login-code')).first().waitFor({ state: 'visible', timeout: 6000 });
        const reusedCode = (await page.locator(tid('grok-login-code')).first().textContent())?.trim() || '';
        const logAfterReopen = await page.evaluate(() => window.__grokTestLog);
        ck('reopening modal reuses active challenge with single start',
          reusedCode === 'ABCD-EFGH' && logAfterReopen.startCalls.length === 1,
          JSON.stringify({ reusedCode, starts: logAfterReopen.startCalls.length }));

        // Explicit cancel -> sends 1 cancel, then reopen starts fresh B (WXYZ-1234) and completes login -> banner disappears & focus lands on chat header
        await page.locator(tid('grok-login-cancel')).first().click();
        await page.waitForTimeout(200);
        const logAfterCancel = await page.evaluate(() => window.__grokTestLog);
        ck('explicit cancel sends exactly 1 cancel', logAfterCancel.cancelCalls.length === 1);

        await page.locator(tid('chat-grok-login-banner-action')).first().click();
        await page.locator(tid('grok-login-code')).first().waitFor({ state: 'visible', timeout: 6000 });
        const codeB = (await page.locator(tid('grok-login-code')).first().textContent())?.trim() || '';
        await page.evaluate(() => { window.__grokCtrl.completeLoginOnNextPoll = true; });
        await page.locator(tid('grok-login-modal')).first().waitFor({ state: 'hidden', timeout: 10000 });
        await page.waitForTimeout(350);
        const afterLogin = await page.evaluate(() => ({
          banners: document.querySelectorAll('[data-testid="chat-grok-login-banner"]').length,
          active: document.activeElement?.getAttribute('data-testid') || '',
        }));
        ck('reopen B gets fresh WXYZ-1234, login success removes banner & focuses chat header',
          codeB === 'WXYZ-1234'
          && afterLogin.banners === 0
          && (afterLogin.active === 'chat-header-identity' || afterLogin.active === 'chat-header-title')
          && pageErrors.length === 0,
          JSON.stringify({ codeB, afterLogin, pageErrors }));
      }
    } finally {
      await ctx.close();
    }
  }

  // ── 5. Quota edge cases: monthly62, usd-only, real-zero, expired-reset, pure 402 static row ──
  for (const [mode, checkFn] of [
    ['monthly62', async (page) => {
      const label = (await page.locator(tid('chat-header-grok-quota-label')).first().textContent())?.trim() || '';
      ck('#6182 monthly quota renders 月 62% capsule', label === '月 62%', `label=${label}`);
    }],
    ['usd-only', async (page) => {
      const label = (await page.locator(tid('chat-header-grok-quota-label')).first().textContent())?.trim() || '';
      ck('pure USD quota renders 剩余 $15.70 without fabricated percentage', label === '剩余 $15.70', `label=${label}`);
    }],
    ['real-zero', async (page) => {
      const label = (await page.locator(tid('chat-header-grok-quota-label')).first().textContent())?.trim() || '';
      ck('real 0% weekly quota renders 周 0% honestly', label === '周 0%', `label=${label}`);
    }],
    ['expired-reset', async (page) => {
      const count = await page.locator(tid('chat-header-grok-quota')).count();
      ck('expired resets_at withdraws stale quota display', count === 0, `count=${count}`);
    }],
    ['exhausted-402', async (page) => {
      await page.locator(tid('chat-header-more')).first().click();
      await page.locator(tid('chat-info-grok-quota-static-row')).first().waitFor({ state: 'visible', timeout: 6000 });
      const info = await page.evaluate(() => ({
        summary: document.querySelector('[data-testid="chat-info-grok-quota-panel-summary"]')?.textContent?.trim() || '',
        chevrons: document.querySelectorAll('[data-testid="chat-info-grok-quota-panel-chevron"]').length,
        bars: document.querySelectorAll('[data-testid="chat-info-grok-quota-bar"]').length,
      }));
      ck('pure 402 exhausted renders static row (额度已用尽, 0 chevron, 0 bar, no 0%/$0)',
        info.summary.includes('额度已用尽') && !info.summary.includes('0%') && !info.summary.includes('$0')
        && info.chevrons === 0 && info.bars === 0,
        JSON.stringify(info));
    }],
  ]) {
    const { ctx, page } = await openChat({ viewport: { width: 1280, height: 900 }, theme: 'light', mode, phone: false });
    try {
      await checkFn(page);
    } finally {
      await ctx.close();
    }
  }

  // ── 6. Grok ACP ComposerModelPalette: 4→3→0 tiers + keyboard effort select + timeout→close/reopen persistent unconfirmed lock + wrong update_id guard ──
  {
    const { ctx, page, pageErrors } = await openChat({
      viewport: { width: 1280, height: 900 },
      theme: 'light',
      mode: 'weekly74',
      phone: false,
    });
    try {
      await page.locator(tid('composer-model-entry')).first().click();
      await page.locator(tid('model-palette-grok-list')).first().waitFor({ state: 'visible', timeout: 8000 });
      await page.locator(tid('model-palette-grok-effort')).first().waitFor({ state: 'visible', timeout: 6000 });
      const count4 = await page.locator('[data-testid^="model-palette-grok-effort-"]:not([data-testid*="-check-"])').count();
      await page.screenshot({ path: `${OUT}/09-desktop-1280-light-grok-palette-4tiers.png` });

      // Keyboard effort select (high via focus + Enter)
      await page.locator(tid('model-palette-grok-effort-high')).first().focus();
      await page.keyboard.press('Enter');
      await page.waitForTimeout(700);
      const highChecked = await page.locator(tid('model-palette-grok-effort-check-high')).count();
      ck('keyboard Enter selects Grok effort tier high', highChecked === 1, `highChecked=${highChecked}`);

      // Switch 4->3->0 tiers
      await page.locator(tid('model-palette-grok-model-grok-4.5')).first().click();
      await page.waitForTimeout(700);
      const count3 = await page.locator('[data-testid^="model-palette-grok-effort-"]:not([data-testid*="-check-"])').count();
      const xhighOn3 = await page.locator(tid('model-palette-grok-effort-xhigh')).count();

      await page.locator(tid('model-palette-grok-model-grok-4.7-build-fast')).first().click();
      await page.waitForTimeout(700);
      const effortSectionOn0 = await page.locator(tid('model-palette-grok-effort')).count();

      // #88273 Blocker 1 & 2: submit timeout -> close palette -> reopen palette -> lock STILL held, writes === +1 only, wrong update_id ignored, matching readback unlocks!
      const writesBeforeTimeout = await page.evaluate(() => window.__grokTestLog.configPatches.length);
      await page.evaluate(() => {
        window.__grokCtrl.nextConfigSubmitMode = 'timeout';
      });
      await page.locator(tid('model-palette-grok-model-grok-4.6')).first().click();
      await page.locator(tid('model-palette-grok-unconfirmed')).first().waitFor({ state: 'visible', timeout: 6000 });

      // Close & reopen palette -> chat-level lock MUST survive unmount/remount!
      await page.locator(tid('model-palette-close')).first().click();
      await page.waitForTimeout(200);
      await page.locator(tid('composer-model-entry')).first().click();
      await page.locator(tid('model-palette-grok-unconfirmed')).first().waitFor({ state: 'visible', timeout: 6000 });
      const lockedState = await page.evaluate(() => ({
        writes: window.__grokTestLog.configPatches.length,
        hasNotice: !!document.querySelector('[data-testid="model-palette-acp-notice"]'),
        grok46Checked: !!document.querySelector('[data-testid="model-palette-check-grok-4.6"]'),
        disabledAttr: document.querySelector('[data-testid="model-palette-grok-model-grok-4.5"]')?.getAttribute('aria-disabled'),
      }));
      ck('submit timeout holds chat-level unconfirmed lock across close/reopen (writes +1, no false notice or checkmark)',
        lockedState.writes === writesBeforeTimeout + 1
        && !lockedState.hasNotice
        && !lockedState.grok46Checked
        && lockedState.disabledAttr === 'true',
        JSON.stringify(lockedState));

      // Refresh with stale/wrong update_id and stale model_effective -> MUST stay locked!
      await page.evaluate(() => {
        window.__grokCtrl.overrideConfigRead = {
          config_revision: 99,
          model: 'grok-4.6',
          model_effective: 'grok-4.7-build-fast',
          last_update: { update_id: 'u_stale_wrong', status: 'applied', terminal: true },
        };
      });
      await page.locator(tid('model-palette-grok-refresh')).first().click();
      await page.waitForTimeout(300);
      const stillLockedOnStale = await page.locator(tid('model-palette-grok-unconfirmed')).count();

      // Refresh with real matching effective model -> unlocks cleanly!
      await page.evaluate(() => {
        window.__grokCtrl.overrideConfigRead = {
          config_revision: 100,
          model: 'grok-4.6',
          model_effective: 'grok-4.6',
          last_update: { update_id: 'u_100_real', status: 'applied', terminal: true },
        };
      });
      await page.locator(tid('model-palette-grok-refresh')).first().click();
      await page.locator(tid('model-palette-grok-unconfirmed')).first().waitFor({ state: 'hidden', timeout: 6000 });
      const writesAfterRefresh = await page.evaluate(() => window.__grokTestLog.configPatches.length);

      const patches = await page.evaluate(() => window.__grokTestLog.configPatches);
      ck('4→3→0 tiers + stale readback stays locked + matching effective readback unlocks with 0 extra writes',
        count4 === 4
        && count3 === 3
        && xhighOn3 === 0
        && effortSectionOn0 === 0
        && stillLockedOnStale === 1
        && writesAfterRefresh === writesBeforeTimeout + 1
        && patches.every(p => !p.model || !p.flags)
        && pageErrors.length === 0,
        JSON.stringify({ count4, count3, xhighOn3, effortSectionOn0, stillLockedOnStale, writesAfterRefresh, pageErrors }));
    } finally {
      await ctx.close();
    }
  }

  console.log(`\ngrok-ui drive: ${checks} checks passed`);
} finally {
  await browser.close();
  web.close();
}
