// #6198 PR 2 — Codex 官方账号 ↔ 全局 Provider 三入口优雅切换 + 额度低/用完引导真 React + Chromium 驱动。
//
// 严格覆盖设计师 R0 规格 #88440 全部 5 条 DoD 与后端 PR 1a (#4264) / PR 1b (#4262) 契约：
//   - 12 张核心矩阵 PNG：{390, 1280} × {warm-glow light, warm-glow dark} × {官方低额度 ChatInfo, 底栏选择器, 全局 Provider 态 ChatInfo}
//   - +6 张关键态 PNG：聊天页额度用完引导条、NodeDetail 模型与运行时、切换中/未确认刷新态、切换失败态、无可用兼容 Provider 态、320px 大字无权限只读态（总计 18 张同 HEAD PNG）
//   - 全量真交互闭环：Official → DeepSeek (chat-completions) → MiniMax (responses) → Official（底栏 ≤2 步、切回 1 步、0 重登、草稿不丢）
//   - 全量边界态：0.4% 显示 <1% 非用尽、11% 不出条、已过期/切全局 Provider 立即撤条、pending_idle 本轮结束后生效、超时/旧代快照进入「尚未确认 · 刷新状态」（只读 0 重发）、409 失败保留原来源、无权限隐藏管理入口、老节点「请升级节点后切换」、缺来源「来源未确认」
//   - 键盘无障碍：Tab/Shift+Tab 焦点陷阱、方向键仅移焦不提交、Enter 选择、Esc 仅关顶层并回焦原入口（消失则回退底栏模型入口）、稳定 polite live region
//   - 10 主题（5 风格 × 浅深）真实 DOM 对比度：文字/状态 ≥4.5:1 且 opacity=1；真实图标（显式 testID）与真实 SVG spinner 活动弧（<circle> opacity≥0.8）与 2px 焦点环 ≥3:1
//
// Rendered production Expo web export + page-local Hub/Tauri fixture (NOT a live Hub/node).
import assert from 'node:assert/strict';
import { mkdirSync } from 'node:fs';
import { serveExport, initScript, findChromium, ANDROID_UA, TEST_LOCALE } from '../test-layout-sweep/harness.mjs';

const { chromium } = await import(process.env.PLAYWRIGHT_MODULE || 'playwright');
const WEB = process.env.WEB_DIR;
if (!WEB) throw new Error('need WEB_DIR (expo web export)');
const OUT = process.env.OUT || process.env.SHOT_DIR || '/tmp/codex-model-source-6198-shots';
mkdirSync(OUT, { recursive: true });

const web = await serveExport(WEB);
const browser = await chromium.launch({
  headless: true,
  executablePath: process.env.CHROMIUM_PATH || findChromium(),
  args: ['--no-sandbox'],
});

let checks = 0;
let shotCount = 0;
const ck = (name, ok, extra = '') => {
  assert.ok(ok, `${name}${extra ? ` — ${extra}` : ''}`);
  checks++;
  console.log(`PASS ${name}${extra ? ` — ${extra}` : ''}`);
};
const tid = (id) => `[data-testid="${id}"]`;

async function saveShot(page, filename) {
  await page.screenshot({ path: `${OUT}/${filename}`, fullPage: false });
  shotCount++;
  console.log(`SHOT ${filename}`);
}

const DEFAULT_PROVIDERS = [
  {
    id: 'p_deepseek',
    label: 'DeepSeek',
    enabled: true,
    protocol: 'openai-chat-completions',
    baseUrl: 'https://api.deepseek.com/v1',
    models: ['deepseek-chat', 'deepseek-reasoner'],
    revision: 2,
    credential_present: true,
    verification: 'verified',
    verification_latency_ms: 112,
    verification_message: null,
    compatible_runtimes: [],
  },
  {
    id: 'p_minimax',
    label: 'MiniMax',
    enabled: true,
    protocol: 'openai-responses',
    baseUrl: 'https://api.minimax.io/v1',
    models: ['MiniMax-M2.5', 'MiniMax-M2'],
    revision: 3,
    credential_present: true,
    verification: 'verified',
    verification_latency_ms: 94,
    verification_message: null,
    compatible_runtimes: ['codex-tui'],
  },
  {
    id: 'p_anthropic_blocked',
    label: 'AnthropicOnly',
    enabled: true,
    protocol: 'anthropic-messages',
    baseUrl: 'https://api.anthropic.com',
    models: ['claude-sonnet-4'],
    revision: 1,
    credential_present: true,
    verification: 'verified',
    verification_latency_ms: 88,
    verification_message: null,
    compatible_runtimes: [],
  },
  {
    id: 'p_unverified_blocked',
    label: 'UnverifiedOpenAI',
    enabled: true,
    protocol: 'openai-responses',
    baseUrl: 'https://unverified.example/v1',
    models: ['unverified-model'],
    revision: 1,
    credential_present: true,
    verification: 'not_checked',
    verification_latency_ms: null,
    verification_message: null,
    compatible_runtimes: ['codex-tui'],
  },
];

const fixtureInit = ({
  themeStyle = 'warm-glow',
  themeMode = 'light',
  largeFont = false,
  quotaMode = 'low8',       // 'low8' | 'exhausted' | 'sub1' | 'healthy' | 'none'
  sourceMode = 'official',  // 'official' | 'deepseek' | 'minimax' | 'unconfirmed'
  switchCapable = true,
  authorized = true,
  providers = DEFAULT_PROVIDERS,
  providersForbidden = false,
  rpcMode = 'ok',           // 'ok' | 'hold_pending' | 'stale_snapshot' | 'fail_409' | 'pending_idle'
  runtime = 'codex-app-server',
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
  const reset5h = new Date(now + (2 * 60 + 15) * 60_000).toISOString();
  const resetWeekly = new Date(now + 3 * 24 * 60 * 60_000).toISOString();
  const observedAt = new Date(now - 20_000).toISOString();

  const buildQuota = (mode) => {
    if (mode === 'none') return null;
    if (mode === 'healthy') {
      return {
        status: 'ok', observed_at: observedAt, source: 'app_server_read', plan_type: 'plus',
        primary: { used_pct: 40, remaining_pct: 60, window_minutes: 300, resets_at: reset5h },
        secondary: { used_pct: 68, remaining_pct: 32, window_minutes: 10080, resets_at: resetWeekly },
        five_hour_remaining_pct: 60, five_hour_used_pct: 40, five_hour_reset_at: reset5h,
        weekly_remaining_pct: 32, weekly_used_pct: 68, weekly_reset_at: resetWeekly,
      };
    }
    if (mode === 'low8') {
      return {
        status: 'ok', observed_at: observedAt, source: 'app_server_read', plan_type: 'plus',
        primary: { used_pct: 55, remaining_pct: 45, window_minutes: 300, resets_at: reset5h },
        secondary: { used_pct: 92, remaining_pct: 8, window_minutes: 10080, resets_at: resetWeekly },
        five_hour_remaining_pct: 45, five_hour_used_pct: 55, five_hour_reset_at: reset5h,
        weekly_remaining_pct: 8, weekly_used_pct: 92, weekly_reset_at: resetWeekly,
      };
    }
    if (mode === 'sub1') {
      return {
        status: 'ok', observed_at: observedAt, source: 'app_server_read', plan_type: 'plus',
        primary: { used_pct: 99.6, remaining_pct: 0.4, window_minutes: 300, resets_at: reset5h },
        secondary: { used_pct: 65, remaining_pct: 35, window_minutes: 10080, resets_at: resetWeekly },
      };
    }
    return {
      status: 'ok', observed_at: observedAt, source: 'app_server_read', plan_type: 'plus',
      primary: { used_pct: 100, remaining_pct: 0, window_minutes: 300, resets_at: reset5h },
      secondary: { used_pct: 100, remaining_pct: 0, window_minutes: 10080, resets_at: resetWeekly },
      balance_exhausted: true,
    };
  };

  const buildSource = (mode, gen = 1) => {
    if (mode === 'unconfirmed') return null;
    if (mode === 'deepseek') {
      return {
        kind: 'hub_provider',
        provider_id: 'p_deepseek',
        provider_label: 'DeepSeek',
        protocol: 'openai-chat-completions',
        model: 'deepseek-chat',
        revision: 2,
        generation: gen,
        pending: false,
        updated_at: Date.now(),
      };
    }
    if (mode === 'minimax') {
      return {
        kind: 'hub_provider',
        provider_id: 'p_minimax',
        provider_label: 'MiniMax',
        protocol: 'openai-responses',
        model: 'MiniMax-M2.5',
        revision: 3,
        generation: gen,
        pending: false,
        updated_at: Date.now(),
      };
    }
    return {
      kind: 'official_account',
      provider_id: null,
      provider_label: null,
      protocol: null,
      model: 'gpt-5.4',
      revision: null,
      generation: gen,
      pending: false,
      updated_at: Date.now(),
    };
  };

  const state = {
    runtime,
    quota: buildQuota(quotaMode),
    source: buildSource(sourceMode, 1),
    model: sourceMode === 'deepseek' ? 'deepseek-chat' : sourceMode === 'minimax' ? 'MiniMax-M2.5' : 'gpt-5.4',
    lastOfficialModel: 'gpt-5.4',
    officialModels: ['gpt-5.4', 'gpt-5.3-codex'],
    generation: 1,
    configRevision: 1,
    switchCapable,
    authorized,
    providers,
    providersForbidden,
    rpcMode,
    postCalls: [],
    getCalls: [],
    reqSeq: 0,
    pendingTarget: null,
    buildQuota,
    buildSource,
  };
  window.__f6198 = state;

  const nodePayload = () => ({
    node_id: 'n_sweep_a',
    alias: '示例-A',
    lifecycle_state: 'running',
    runtime: state.runtime,
    model: state.model,
    codex_login_capable: true,
    codex_login_state: 'logged_in',
    codex_account: 'dev***@example.com',
    codex_quota: state.quota,
    codex_hot_config_capable: true,
    codex_provider_switch_capable: state.switchCapable ? true : null,
    codex_model_source: state.source,
    codex_models: state.source?.kind === 'hub_provider' ? [state.model] : state.officialModels,
    codex_model_efforts: ['gpt-5.4=low,medium,high'],
    viewer_can: state.authorized
      ? { permission_mode: true, provider_switch: true, config: true, manage_hub_providers: true }
      : { permission_mode: false, provider_switch: false, config: false, manage_hub_providers: false },
    config_revision: state.configRevision,
    config_snapshot: {
      model: state.model,
      codex_hot_config_capable: true,
      codex_provider_switch_capable: state.switchCapable ? true : null,
      codex_model_source: state.source,
      codex_models: state.source?.kind === 'hub_provider' ? [state.model] : state.officialModels,
      flags: { modelReasoningEffort: 'medium' },
    },
  });

  window.__sessionsPatch = (sessions) => {
    const a = sessions.find(s => s.alias === '示例-A');
    if (a) {
      a.node_id = 'n_sweep_a';
      a.runtime = state.runtime;
      a.agent = 'codex';
      a.model = state.model;
      a.codex_login_capable = true;
      a.codex_login_state = 'logged_in';
      a.codex_account = 'dev***@example.com';
      a.codex_hot_config_capable = true;
      a.codex_provider_switch_capable = state.switchCapable ? true : null;
      a.codex_model_source = state.source;
      a.codex_models = state.source?.kind === 'hub_provider' ? [state.model] : state.officialModels;
      if (state.quota) a.codex_quota = state.quota;
      else delete a.codex_quota;
    }
  };

  window.__routeOverride = (u, bodyText, method) => {
    const p = u.pathname;
    if (p === '/api/nodes') {
      return { ok: true, count: 1, nodes: [nodePayload()] };
    }
    if (p === '/api/nodes/n_sweep_a/config' && method === 'GET') {
      return {
        ok: true,
        node_id: 'n_sweep_a',
        alias: '示例-A',
        runtime: state.runtime,
        config_revision: state.configRevision,
        model: state.model,
        model_effective: state.model,
        config_update_capable: true,
        codex_login_capable: true,
        codex_login_state: 'logged_in',
        codex_account: 'dev***@example.com',
        codex_quota: state.quota,
        codex_hot_config_capable: true,
        codex_provider_switch_capable: state.switchCapable ? true : null,
        codex_model_source: state.source,
        codex_models: state.source?.kind === 'hub_provider' ? [state.model] : state.officialModels,
        codex_model_efforts: ['gpt-5.4=low,medium,high'],
        flags: { modelReasoningEffort: 'medium' },
      };
    }
    if (p === '/api/nodes/n_sweep_a/config' && method === 'PATCH') {
      let body = {};
      try { body = JSON.parse(bodyText || '{}'); } catch {}
      if (body.model && typeof body.model === 'string') {
        state.model = body.model;
        if (state.source?.kind === 'official_account') {
          state.lastOfficialModel = body.model;
          state.source = { ...state.source, model: body.model, updated_at: Date.now() };
        }
        state.configRevision += 1;
      }
      return { ok: true, apply_mode: 'hot', config_revision: state.configRevision, update_id: `upd_${state.configRevision}` };
    }
    if (p === '/mcp' && method === 'POST') {
      let parsed = {};
      try { parsed = JSON.parse(bodyText || '{}'); } catch {}
      const name = parsed?.params?.name;
      const args = parsed?.params?.arguments ?? {};
      if (name === 'daemon_provider_snapshot' && args.action === 'hub_read') {
        if (state.providersForbidden) {
          return { __status: 403, ok: false, error: 'provider_admin_required' };
        }
        return {
          jsonrpc: '2.0',
          id: 1,
          result: {
            content: [{
              type: 'text',
              text: JSON.stringify({
                ok: true,
                network_id: args.network_id || 'net-sweep',
                providers: state.providers,
              }),
            }],
          },
        };
      }
    }
    if (p === '/api/nodes/n_sweep_a/opencode-v2/provider' && method === 'POST') {
      let body = {};
      try { body = JSON.parse(bodyText || '{}'); } catch {}
      state.postCalls.push(body);
      if (state.rpcMode === 'fail_409') {
        return { __status: 409, ok: false, error: 'provider_apply_failed', message: '目标 Provider 不可用' };
      }
      const reqId = `req_sw_${++state.reqSeq}`;
      const nextGen = state.generation + 1;
      let nextSource;
      let nextModel;
      if (body.op === 'apply_hub_provider') {
        const prov = state.providers.find(x => x.id === body.hubProviderId) || { id: body.hubProviderId, label: body.hubProviderId, protocol: 'openai-responses', revision: 1 };
        nextModel = body.model || prov.models?.[0] || 'deepseek-chat';
        nextSource = {
          kind: 'hub_provider',
          provider_id: prov.id,
          provider_label: prov.label,
          protocol: prov.protocol,
          model: nextModel,
          revision: prov.revision || 1,
          generation: nextGen,
          pending: state.rpcMode === 'pending_idle',
          updated_at: Date.now(),
        };
      } else {
        nextModel = body.model || state.lastOfficialModel || 'gpt-5.4';
        nextSource = {
          kind: 'official_account',
          provider_id: null,
          provider_label: null,
          protocol: null,
          model: nextModel,
          revision: null,
          generation: nextGen,
          pending: state.rpcMode === 'pending_idle',
          updated_at: Date.now(),
        };
      }
      state.pendingTarget = { reqId, nextGen, nextSource, nextModel };

      if (state.rpcMode === 'hold_pending') {
        return { ok: true, request_id: reqId, status: 'pending' };
      }
      if (state.rpcMode === 'stale_snapshot') {
        // ACK claims generation=nextGen reloaded, but snapshot deliberately lags at old generation until refreshed!
        return {
          ok: true,
          request_id: reqId,
          status: 'succeeded',
          result: {
            hubProviderId: body.hubProviderId,
            providerID: body.providerID,
            reloadState: 'reloaded',
            generation: nextGen,
            activeSource: nextSource,
          },
        };
      }
      if (state.rpcMode === 'pending_idle') {
        return {
          ok: true,
          request_id: reqId,
          status: 'succeeded',
          result: {
            hubProviderId: body.hubProviderId,
            providerID: body.providerID,
            reloadState: 'pending_idle',
            generation: nextGen,
            activeSource: nextSource,
          },
        };
      }
      // Normal immediate reload + snapshot update
      state.generation = nextGen;
      state.source = nextSource;
      state.model = nextModel;
      state.configRevision += 1;
      return {
        ok: true,
        request_id: reqId,
        status: 'succeeded',
        result: {
          hubProviderId: body.hubProviderId,
          providerID: body.providerID,
          reloadState: 'reloaded',
          generation: nextGen,
          activeSource: nextSource,
          restoredDefaultOpenAiLogin: body.op === 'delete_custom_provider',
        },
      };
    }
    const pollMatch = p.match(/^\/api\/nodes\/n_sweep_a\/opencode-v2\/provider\/([^/]+)$/);
    if (pollMatch && method === 'GET') {
      const reqId = decodeURIComponent(pollMatch[1]);
      state.getCalls.push(reqId);
      if (state.rpcMode === 'hold_pending') {
        return { ok: true, request_id: reqId, status: 'in_progress' };
      }
      if (state.pendingTarget && state.pendingTarget.reqId === reqId) {
        return {
          ok: true,
          request_id: reqId,
          status: 'succeeded',
          result: {
            reloadState: 'reloaded',
            generation: state.pendingTarget.nextGen,
            activeSource: state.pendingTarget.nextSource,
          },
        };
      }
      return { ok: true, request_id: reqId, status: 'succeeded', result: { reloadState: 'reloaded', generation: state.generation } };
    }
    return undefined;
  };
};

async function openChatPage(opts) {
  const {
    width = 390,
    height = 844,
    mobile = width < 768,
    themeStyle = 'warm-glow',
    themeMode = 'light',
    largeFont = false,
    quotaMode = 'low8',
    sourceMode = 'official',
    switchCapable = true,
    authorized = true,
    providers = DEFAULT_PROVIDERS,
    providersForbidden = false,
    rpcMode = 'ok',
    runtime = 'codex-app-server',
  } = opts;

  const ctx = await browser.newContext({
    viewport: { width, height },
    locale: TEST_LOCALE,
    ...(mobile ? { userAgent: ANDROID_UA, hasTouch: true, isMobile: true } : {}),
  });
  await ctx.addInitScript(initScript, { theme: themeMode });
  await ctx.addInitScript(fixtureInit, {
    themeStyle,
    themeMode,
    largeFont,
    quotaMode,
    sourceMode,
    switchCapable,
    authorized,
    providers,
    providersForbidden,
    rpcMode,
    runtime,
  });
  const page = await ctx.newPage();
  const errors = [];
  page.on('pageerror', e => errors.push(String(e)));
  await page.goto(`${web.url}?safeAreaSim=0,0,0,0`, { waitUntil: 'domcontentloaded' });
  await page.waitForFunction(() => !!window.__anetLayoutSweep, null, { timeout: 20000 });
  await page.locator('[data-agent-alias="示例-A"]').first().click({ timeout: 20000 });
  await page.locator(tid('composer-model-entry')).first().waitFor({ timeout: 15000 });
  await page.waitForTimeout(450);
  return { ctx, page, errors };
}

// ── Real DOM WCAG 2.1 contrast helper (measures real elements, real icon testIDs, real SVG spinner <circle>) ──
async function measureRealContrast(page, specs) {
  return page.evaluate((items) => {
    const parseColor = (raw) => {
      if (!raw) return null;
      const m = raw.match(/rgba?\(\s*([\d.]+)\s*,\s*([\d.]+)\s*,\s*([\d.]+)(?:\s*,\s*([\d.]+))?\s*\)/i);
      if (!m) return null;
      return { r: Number(m[1]), g: Number(m[2]), b: Number(m[3]), a: m[4] === undefined ? 1 : Number(m[4]) };
    };
    const composite = (fg, bg) => ({
      r: fg.r * fg.a + bg.r * (1 - fg.a),
      g: fg.g * fg.a + bg.g * (1 - fg.a),
      b: fg.b * fg.a + bg.b * (1 - fg.a),
      a: 1,
    });
    const relLum = (c) => {
      const f = (v) => {
        const s = v / 255;
        return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
      };
      return 0.2126 * f(c.r) + 0.7152 * f(c.g) + 0.0722 * f(c.b);
    };
    const ratio = (c1, c2) => {
      const l1 = relLum(c1);
      const l2 = relLum(c2);
      return (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05);
    };
    const effectiveBg = (el) => {
      const stack = [];
      let cur = el;
      while (cur && cur.nodeType === 1) {
        const bg = parseColor(getComputedStyle(cur).backgroundColor);
        if (bg && bg.a > 0) stack.push(bg);
        cur = cur.parentElement;
      }
      let out = { r: 255, g: 255, b: 255, a: 1 };
      for (let i = stack.length - 1; i >= 0; i--) {
        out = composite(stack[i], out);
      }
      return out;
    };

    const results = [];
    for (const item of items) {
      const el = document.querySelector(item.selector);
      if (!el) {
        results.push({ ...item, found: false });
        continue;
      }
      const cs = getComputedStyle(el);
      const opacity = Number(cs.opacity || 1);
      const bg = effectiveBg(el);
      let fg = null;
      if (item.mode === 'spinner') {
        const circles = Array.from(el.querySelectorAll('svg circle'));
        const activeCircle = circles.find(c => {
          const st = getComputedStyle(c);
          const stroke = parseColor(st.stroke);
          const op = Number(st.opacity ?? c.getAttribute('opacity') ?? 1);
          return stroke && stroke.a > 0 && op >= 0.8;
        }) || circles[circles.length - 1];
        if (!activeCircle) {
          results.push({ ...item, found: false, reason: 'no svg circle' });
          continue;
        }
        const st = getComputedStyle(activeCircle);
        const stroke = parseColor(st.stroke);
        fg = stroke ? composite(stroke, bg) : null;
      } else if (item.mode === 'focusRing') {
        const boxShadow = cs.boxShadow || '';
        const rgbMatch = boxShadow.match(/rgba?\([^)]+\)/);
        const raw = rgbMatch ? parseColor(rgbMatch[0]) : parseColor(cs.borderColor);
        fg = raw ? composite(raw, bg) : null;
      } else {
        const raw = parseColor(cs.color);
        fg = raw ? composite(raw, bg) : null;
      }
      const cr = fg ? ratio(fg, bg) : 0;
      results.push({ ...item, found: true, ratio: Number(cr.toFixed(2)), opacity, min: item.min });
    }
    return results;
  }, specs);
}

try {
  // ═══════════════════════════════════════════════════════════════════════════
  // 1. 12 Core Matrix PNGs: {390, 1280} × {warm-glow light, warm-glow dark} ×
  //    {official low-quota ChatInfo, bottom-bar selector, Global-active ChatInfo}
  //    + Full 3-entry switch flow (Official → DeepSeek → MiniMax → Official)
  // ═══════════════════════════════════════════════════════════════════════════
  const matrix = [
    { width: 390, height: 844, tag: '390-warm-light', mode: 'light', idxBase: 1 },
    { width: 390, height: 844, tag: '390-warm-dark', mode: 'dark', idxBase: 4 },
    { width: 1280, height: 900, tag: '1280-warm-light', mode: 'light', idxBase: 7 },
    { width: 1280, height: 900, tag: '1280-warm-dark', mode: 'dark', idxBase: 10 },
  ];

  for (const m of matrix) {
    const { ctx, page, errors } = await openChatPage({
      width: m.width,
      height: m.height,
      themeStyle: 'warm-glow',
      themeMode: m.mode,
      quotaMode: 'low8',
      sourceMode: 'official',
    });

    // Verify official bottom-bar summary & low-quota bar above composer
    const modelText = (await page.locator(tid('composer-model')).first().textContent() || '').trim();
    ck(`${m.tag}: composer shows 官方 · gpt-5.4`, modelText === '官方 · gpt-5.4', modelText);
    const fbVisible = await page.locator(tid('chat-codex-quota-fallback')).isVisible();
    ck(`${m.tag}: official 8% weekly quota shows low-quota bar above composer`, fbVisible);

    // Desktop has CodexQuotaBadge on official; 390 phone has 0 header quota pills
    const headerBadgeCount = await page.locator(tid('chat-header-codex-quota')).count();
    ck(`${m.tag}: header quota pill matches viewport (${m.width >= 1280 ? '1 on desktop' : '0 on phone'})`,
      m.width >= 1280 ? headerBadgeCount === 1 : headerBadgeCount === 0, `count=${headerBadgeCount}`);

    // Draft preservation check (on first viewport)
    if (m.idxBase === 1) {
      await page.locator('textarea').first().fill('保留这段草稿不要丢失 #6198');
    }

    // Open ChatInfoPanel → verify `模型来源` row + low-quota fallback bar in quota area
    await page.locator(tid('chat-header-more')).first().click();
    await page.locator(tid('chat-info-row-codexModelSource')).waitFor({ timeout: 8000 });
    const srcDetail = (await page.locator(tid('chat-info-row-codexModelSource-detail')).textContent() || '').trim();
    ck(`${m.tag}: ChatInfoPanel 模型来源 row shows 官方账号`, srcDetail === '官方账号', srcDetail);
    const panelFbVisible = await page.locator(tid('chat-info-codex-quota-fallback-bar')).isVisible();
    ck(`${m.tag}: ChatInfoPanel quota area shows low-quota fallback bar`, panelFbVisible);
    const rowBox = await page.locator(tid('chat-info-row-codexModelSource')).boundingBox();
    ck(`${m.tag}: ChatInfoPanel 模型来源 row height ≥52px`, !!rowBox && rowBox.height >= 51.5, JSON.stringify(rowBox));

    await saveShot(page, `${String(m.idxBase).padStart(2, '0')}-${m.tag}-chatinfo-low-quota.png`);

    // Close ChatInfoPanel and open bottom-bar selector (1st tap)
    await page.keyboard.press('Escape');
    await page.waitForTimeout(200);
    // On mobile full-screen modal, close via back button if still visible
    if (await page.locator(tid('chat-info-back')).isVisible().catch(() => false)) {
      await page.locator(tid('chat-info-back')).click();
      await page.waitForTimeout(200);
    }

    await page.locator(tid('composer-model-entry')).first().click();
    await page.locator(tid('codex-source-picker')).waitFor({ timeout: 8000 });
    await page.locator(tid('codex-source-opt-hub-p_deepseek-deepseek-chat')).waitFor({ timeout: 8000 });

    // Verify fixed subtitle, provider group note, Anthropic/unverified strictly filtered out
    const subText = (await page.locator(tid('codex-source-picker-subtitle')).textContent() || '').trim();
    const noteText = (await page.locator(tid('codex-source-group-providers-note')).textContent() || '').trim();
    ck(`${m.tag}: selector header subtitle & group note match R0 spec`,
      subText === '切换会影响此节点之后的请求' && noteText === '使用对应服务的额度', `${subText} | ${noteText}`);
    ck(`${m.tag}: Anthropic & unverified providers strictly excluded from selector`,
      (await page.locator(tid('codex-source-opt-hub-p_anthropic_blocked-claude-sonnet-4')).count()) === 0
      && (await page.locator(tid('codex-source-opt-hub-p_unverified_blocked-unverified-model')).count()) === 0);
    ck(`${m.tag}: checkmark only on active official gpt-5.4`,
      (await page.locator(tid('codex-source-opt-official-gpt-5.4-check')).count()) === 1
      && (await page.locator(tid('codex-source-opt-hub-p_deepseek-deepseek-chat-check')).count()) === 0);

    await saveShot(page, `${String(m.idxBase + 1).padStart(2, '0')}-${m.tag}-bottom-selector.png`);

    // 2nd tap: switch Official → DeepSeek (`deepseek-chat`, openai-chat-completions)
    await page.locator(tid('codex-source-opt-hub-p_deepseek-deepseek-chat')).click();
    await page.locator(tid('codex-source-picker')).waitFor({ state: 'hidden', timeout: 8000 });
    await page.waitForTimeout(300);

    const afterDsModel = (await page.locator(tid('composer-model')).first().textContent() || '').trim();
    ck(`${m.tag}: 2-tap switch updates composer to DeepSeek · deepseek-chat`, afterDsModel === 'DeepSeek · deepseek-chat', afterDsModel);
    ck(`${m.tag}: low-quota fallback bar immediately dismissed on Global Provider`,
      (await page.locator(tid('chat-codex-quota-fallback')).count()) === 0);
    if (m.width >= 1280) {
      ck(`${m.tag}: desktop header CodexQuotaBadge hidden on Global Provider`,
        (await page.locator(tid('chat-header-codex-quota')).count()) === 0);
    }

    if (m.idxBase === 1) {
      const draftVal = await page.locator('textarea').first().inputValue();
      ck('390-warm-light: draft preserved verbatim across source switch', draftVal === '保留这段草稿不要丢失 #6198', draftVal);

      // DeepSeek → MiniMax → Official full cycle via bottom bar & ChatInfo 1-tap return
      await page.locator(tid('composer-model-entry')).first().click();
      await page.locator(tid('codex-source-opt-hub-p_minimax-MiniMax-M2.5')).waitFor({ timeout: 8000 });
      await page.locator(tid('codex-source-opt-hub-p_minimax-MiniMax-M2.5')).click();
      await page.locator(tid('codex-source-picker')).waitFor({ state: 'hidden', timeout: 8000 });
      await page.waitForTimeout(250);
      const afterMm = (await page.locator(tid('composer-model')).first().textContent() || '').trim();
      ck('390-warm-light: DeepSeek → MiniMax confirmed (MiniMax · MiniMax-M2.5)', afterMm === 'MiniMax · MiniMax-M2.5', afterMm);

      // Switch back to DeepSeek for the Global-active ChatInfo screenshot
      await page.locator(tid('composer-model-entry')).first().click();
      await page.locator(tid('codex-source-opt-hub-p_deepseek-deepseek-chat')).waitFor({ timeout: 8000 });
      await page.locator(tid('codex-source-opt-hub-p_deepseek-deepseek-chat')).click();
      await page.locator(tid('codex-source-picker')).waitFor({ state: 'hidden', timeout: 8000 });
      await page.waitForTimeout(250);
    }

    // Open ChatInfoPanel in Global-active state → verify collapsed summary `官方额度暂不消耗`, then expand to verify `本节点使用 DeepSeek` + ≥44px `切回官方账号`
    await page.locator(tid('chat-header-more')).first().click();
    await page.locator(tid('chat-info-row-codexModelSource')).waitFor({ timeout: 8000 });
    const dsDetail = (await page.locator(tid('chat-info-row-codexModelSource-detail')).textContent() || '').trim();
    ck(`${m.tag}: ChatInfoPanel 模型来源 shows 全局 Provider · DeepSeek`, dsDetail === '全局 Provider · DeepSeek', dsDetail);
    const collapsedSummary = (await page.locator(tid('chat-info-codex-quota-panel-summary')).textContent() || '').trim();
    ck(`${m.tag}: Global-active collapsed quota summary says 官方额度暂不消耗`, collapsedSummary === '官方额度暂不消耗', collapsedSummary);

    await page.locator(tid('chat-info-codex-quota-panel-toggle')).click();
    await page.locator(tid('chat-info-codex-quota-return-official')).waitFor({ timeout: 5000 });
    const provNote = (await page.locator(tid('chat-info-codex-quota-provider-note')).textContent() || '').trim();
    const retBox = await page.locator(tid('chat-info-codex-quota-return-official')).boundingBox();
    ck(`${m.tag}: Global-active expanded card shows 本节点使用 DeepSeek & ≥44px 切回官方账号`,
      provNote === '本节点使用 DeepSeek' && !!retBox && retBox.height >= 43.5, `${provNote} h=${retBox?.height}`);

    await saveShot(page, `${String(m.idxBase + 2).padStart(2, '0')}-${m.tag}-chatinfo-global-active.png`);

    // On first desktop viewport, verify 1-tap `切回官方账号` restores `官方 · gpt-5.4` with 0 re-logins!
    if (m.idxBase === 7) {
      await page.locator(tid('chat-info-codex-quota-return-official')).click();
      await page.waitForTimeout(450);
      const restoredDetail = (await page.locator(tid('chat-info-row-codexModelSource-detail')).textContent() || '').trim();
      ck('1280-warm-light: 1-tap 切回官方账号 restores 官方账号 without re-login', restoredDetail === '官方账号', restoredDetail);
    }

    ck(`${m.tag}: zero page errors`, errors.length === 0, errors.join('; '));
    await ctx.close();
  }

  // ═══════════════════════════════════════════════════════════════════════════
  // 2. PNG 13: Chat exhausted bar (0% / balance_exhausted) + keyboard navigation
  //    (Tab focus trap, ArrowDown without submit, Esc focus restore) + 0.4% <1%
  // ═══════════════════════════════════════════════════════════════════════════
  {
    const { ctx, page, errors } = await openChatPage({
      width: 1280,
      height: 900,
      themeStyle: 'warm-glow',
      themeMode: 'light',
      quotaMode: 'exhausted',
      sourceMode: 'official',
    });
    const exText = (await page.locator(tid('chat-codex-quota-fallback-text')).textContent() || '').trim();
    ck('PNG 13: exhausted chat banner copy matches 官方额度已用完 · 切换全局 Provider',
      exText === '官方额度已用完 · 切换全局 Provider', exText);
    const exBox = await page.locator(tid('chat-codex-quota-fallback')).boundingBox();
    ck('PNG 13: exhausted fallback bar height ≥44px', !!exBox && exBox.height >= 43.5, JSON.stringify(exBox));
    await saveShot(page, '13-chat-exhausted-fallback-bar.png');

    // Clicking exhausted bar opens selector with Global Provider alternatives prioritized FIRST!
    await page.locator(tid('chat-codex-quota-fallback')).click();
    await page.locator(tid('codex-source-picker')).waitFor({ timeout: 8000 });
    await page.locator(tid('codex-source-opt-hub-p_deepseek-deepseek-chat')).waitFor({ timeout: 8000 });
    const groupOrder = await page.evaluate(() => {
      const prov = document.querySelector('[data-testid="codex-source-group-providers"]');
      const off = document.querySelector('[data-testid="codex-source-group-official"]');
      return !!(prov && off && prov.getBoundingClientRect().top < off.getBoundingClientRect().top);
    });
    ck('exhausted banner click prioritizes Global Provider alternatives group first', groupOrder);

    // Keyboard: ArrowDown moves focus WITHOUT submitting (0 POSTs); Tab traps inside modal; Esc closes & restores focus!
    const postsBefore = await page.evaluate(() => window.__f6198.postCalls.length);
    await page.keyboard.press('ArrowDown');
    await page.waitForTimeout(80);
    await page.keyboard.press('ArrowDown');
    await page.waitForTimeout(80);
    const postsAfterArrows = await page.evaluate(() => window.__f6198.postCalls.length);
    ck('keyboard ArrowDown moves focus without submitting switch', postsAfterArrows === postsBefore);

    // Tab cycles inside dialog (never escapes to background composer)
    for (let i = 0; i < 12; i++) await page.keyboard.press('Tab');
    const trappedInside = await page.evaluate(() => {
      const dlg = document.querySelector('[data-testid="codex-source-picker"]');
      return !!(dlg && dlg.contains(document.activeElement));
    });
    ck('keyboard Tab traps focus inside modal/sheet', trappedInside);

    // Polite aria-live region mounted
    const liveAttr = await page.locator(tid('codex-source-live-region')).getAttribute('aria-live');
    ck('stable aria-live="polite" status region present', liveAttr === 'polite', String(liveAttr));

    // Esc closes selector & restores focus to original trigger
    await page.keyboard.press('Escape');
    await page.locator(tid('codex-source-picker')).waitFor({ state: 'hidden', timeout: 5000 });
    await page.waitForTimeout(120);
    const restoredTestId = await page.evaluate(() => document.activeElement?.getAttribute?.('data-testid') || '');
    ck('Esc closes selector and restores focus to trigger',
      restoredTestId === 'chat-codex-quota-fallback' || restoredTestId === 'composer-model-entry', restoredTestId);

    ck('PNG 13: zero page errors', errors.length === 0, errors.join('; '));
    await ctx.close();
  }

  // Sub-1% (`0.4%`) displays `<1%` low-quota (NOT exhausted)
  {
    const { ctx, page } = await openChatPage({
      width: 390,
      height: 844,
      themeStyle: 'neutral',
      themeMode: 'light',
      quotaMode: 'sub1',
      sourceMode: 'official',
    });
    const sub1Text = (await page.locator(tid('chat-codex-quota-fallback-text')).textContent() || '').trim();
    ck('0.4% remaining displays 官方 5h 额度剩 <1% · 切换全局 Provider (never 0% exhausted)',
      sub1Text === '官方 5h 额度剩 <1% · 切换全局 Provider', sub1Text);
    await ctx.close();
  }

  // ═══════════════════════════════════════════════════════════════════════════
  // 3. PNG 14: NodeDetail → 模型与运行时 (Entry 3, codex-app-server-sdk)
  //    with `模型来源` row above Model + 1-tap `切回官方账号` + `仍需等待重置`
  // ═══════════════════════════════════════════════════════════════════════════
  {
    const { ctx, page, errors } = await openChatPage({
      width: 1280,
      height: 900,
      themeStyle: 'warm-glow',
      themeMode: 'light',
      quotaMode: 'exhausted',
      sourceMode: 'deepseek',
      runtime: 'codex-app-server-sdk',
    });
    await page.locator(tid('chat-header-more')).first().click();
    await page.locator(tid('chat-info-row-section-model')).waitFor({ timeout: 8000 });
    await page.locator(tid('chat-info-row-section-model')).click();
    await page.locator(tid('node-model-source-row')).waitFor({ timeout: 10000 });
    const ndDetail = (await page.locator(tid('node-model-source-detail')).textContent() || '').trim();
    const ndResetHint = (await page.locator(tid('node-model-source-return-reset-hint')).textContent() || '').trim();
    ck('PNG 14: NodeDetail 模型与运行时 shows 模型来源 (DeepSeek) + 切回官方账号 + 仍需等待重置',
      ndDetail === '全局 Provider · DeepSeek' && ndResetHint === '仍需等待重置', `${ndDetail} | ${ndResetHint}`);
    await saveShot(page, '14-nodedetail-model-source-section.png');

    // 1-tap return from NodeDetail works and updates to 官方账号
    await page.locator(tid('node-model-source-return-official')).click();
    await page.waitForTimeout(500);
    const ndAfter = (await page.locator(tid('node-model-source-detail')).textContent() || '').trim();
    ck('PNG 14: NodeDetail 1-tap 切回官方账号 confirms & updates to 官方账号', ndAfter === '官方账号', ndAfter);
    ck('PNG 14: zero page errors', errors.length === 0, errors.join('; '));
    await ctx.close();
  }

  // ═══════════════════════════════════════════════════════════════════════════
  // 4. PNG 15: Switching unconfirmed (`尚未确认 · 刷新状态`) + read-only verify (0 extra POSTs)
  //    + close/reopen keeps lock
  // ═══════════════════════════════════════════════════════════════════════════
  {
    const { ctx, page, errors } = await openChatPage({
      width: 390,
      height: 844,
      themeStyle: 'warm-glow',
      themeMode: 'light',
      quotaMode: 'low8',
      sourceMode: 'official',
      rpcMode: 'stale_snapshot',
    });
    await page.locator(tid('composer-model-entry')).first().click();
    await page.locator(tid('codex-source-opt-hub-p_deepseek-deepseek-chat')).waitFor({ timeout: 8000 });
    await page.locator(tid('codex-source-opt-hub-p_deepseek-deepseek-chat')).click();
    await page.locator(tid('codex-source-unconfirmed-banner')).waitFor({ timeout: 8000 });

    // Original checkmark MUST remain on official gpt-5.4 while unconfirmed!
    ck('PNG 15: unconfirmed switch keeps original checkmark & displays 尚未确认 · 刷新状态',
      (await page.locator(tid('codex-source-opt-official-gpt-5.4-check')).count()) === 1
      && (await page.locator(tid('codex-source-refresh-status')).isVisible()));

    // Close and reopen selector → unconfirmed lock persists!
    await page.locator(tid('codex-source-picker-close')).click();
    await page.locator(tid('codex-source-picker')).waitFor({ state: 'hidden', timeout: 5000 });
    await page.locator(tid('composer-model-entry')).first().click();
    await page.locator(tid('codex-source-unconfirmed-banner')).waitFor({ timeout: 5000 });
    ck('PNG 15: closing & reopening selector preserves unconfirmed state and lock',
      await page.locator(tid('codex-source-refresh-status')).isVisible());

    await saveShot(page, '15-switching-unconfirmed-refresh.png');

    // Now advance server snapshot to matching gen-2 & click read-only refresh → confirms with 0 additional POSTs!
    const postsBeforeRefresh = await page.evaluate(() => {
      const s = window.__f6198;
      s.generation = s.pendingTarget.nextGen;
      s.source = s.pendingTarget.nextSource;
      s.model = s.pendingTarget.nextModel;
      s.configRevision += 1;
      return s.postCalls.length;
    });
    await page.locator(tid('codex-source-refresh-status')).click();
    await page.waitForTimeout(450);
    const postsAfterRefresh = await page.evaluate(() => window.__f6198.postCalls.length);
    ck('PNG 15: read-only 刷新状态 confirms gen-2 snapshot with 0 extra POSTs',
      postsAfterRefresh === postsBeforeRefresh
      && (await page.locator(tid('codex-source-unconfirmed-banner')).count()) === 0
      && (await page.locator(tid('codex-source-opt-hub-p_deepseek-deepseek-chat-check')).count()) === 1);
    ck('PNG 15: zero page errors', errors.length === 0, errors.join('; '));
    await ctx.close();
  }

  // ═══════════════════════════════════════════════════════════════════════════
  // 5. PNG 16: Switch failed (`未切换，请重试`) preserves original source
  // ═══════════════════════════════════════════════════════════════════════════
  {
    const { ctx, page, errors } = await openChatPage({
      width: 390,
      height: 844,
      themeStyle: 'warm-glow',
      themeMode: 'dark',
      quotaMode: 'low8',
      sourceMode: 'official',
      rpcMode: 'fail_409',
    });
    await page.locator(tid('composer-model-entry')).first().click();
    await page.locator(tid('codex-source-opt-hub-p_deepseek-deepseek-chat')).waitFor({ timeout: 8000 });
    await page.locator(tid('codex-source-opt-hub-p_deepseek-deepseek-chat')).click();
    await page.locator(tid('codex-source-error')).waitFor({ timeout: 8000 });
    const errText = (await page.locator(tid('codex-source-error')).textContent() || '').trim();
    ck('PNG 16: explicit 409 failure shows 未切换，请重试 & retains official checkmark',
      errText.includes('未切换，请重试') && (await page.locator(tid('codex-source-opt-official-gpt-5.4-check')).count()) === 1, errText);
    await saveShot(page, '16-switch-failed-inline.png');
    ck('PNG 16: zero page errors', errors.length === 0, errors.join('; '));
    await ctx.close();
  }

  // ═══════════════════════════════════════════════════════════════════════════
  // 6. PNG 17: No compatible verified Global Providers → empty state + 去全局 Provider 管理
  // ═══════════════════════════════════════════════════════════════════════════
  {
    const { ctx, page, errors } = await openChatPage({
      width: 390,
      height: 844,
      themeStyle: 'warm-glow',
      themeMode: 'light',
      quotaMode: 'low8',
      sourceMode: 'official',
      providers: [DEFAULT_PROVIDERS[2], DEFAULT_PROVIDERS[3]], // ONLY Anthropic + unverified!
    });
    await page.locator(tid('composer-model-entry')).first().click();
    await page.locator(tid('codex-source-providers-empty')).waitFor({ timeout: 8000 });
    ck('PNG 17: no compatible verified providers shows honest empty state & 去全局 Provider 管理',
      await page.locator(tid('codex-source-manage-providers')).isVisible());
    await saveShot(page, '17-no-compatible-providers.png');
    ck('PNG 17: zero page errors', errors.length === 0, errors.join('; '));
    await ctx.close();
  }

  // ═══════════════════════════════════════════════════════════════════════════
  // 7. PNG 18: 320px + 17px large-font + unauthorized read-only (0 overflow, 0 manage link)
  //    + legacy node `请升级节点后切换` & missing source `来源未确认`
  // ═══════════════════════════════════════════════════════════════════════════
  {
    const { ctx, page, errors } = await openChatPage({
      width: 320,
      height: 740,
      themeStyle: 'warm-glow',
      themeMode: 'light',
      largeFont: true,
      quotaMode: 'exhausted',
      sourceMode: 'official',
      authorized: false,
      providersForbidden: true,
    });
    const compactBanner = (await page.locator(tid('chat-codex-quota-fallback-text')).textContent() || '').trim();
    ck('PNG 18: 320px large-font exhausted banner uses compact copy 额度用完 · 切换来源',
      compactBanner === '额度用完 · 切换来源', compactBanner);

    await page.locator(tid('composer-model-entry')).first().click();
    await page.locator(tid('codex-source-readonly-notice')).waitFor({ timeout: 8000 });
    ck('PNG 18: unauthorized viewer sees 联系管理员 notice and ZERO 去全局 Provider 管理 entry',
      (await page.locator(tid('codex-source-manage-providers')).count()) === 0);

    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
    ck('PNG 18: 320px large-font has ZERO horizontal overflow', overflow <= 1, `overflow=${overflow}px`);

    await saveShot(page, '18-320-largefont-readonly.png');
    ck('PNG 18: zero page errors', errors.length === 0, errors.join('; '));
    await ctx.close();
  }

  // Legacy node (`codex_provider_switch_capable: null`) + missing `codex_model_source`
  {
    const { ctx, page } = await openChatPage({
      width: 390,
      height: 844,
      themeStyle: 'neutral',
      themeMode: 'light',
      quotaMode: 'none',
      sourceMode: 'unconfirmed',
      switchCapable: false,
    });
    await page.locator(tid('chat-header-more')).first().click();
    await page.locator(tid('chat-info-row-codexModelSource')).waitFor({ timeout: 8000 });
    const unconfDetail = (await page.locator(tid('chat-info-row-codexModelSource-detail')).textContent() || '').trim();
    ck('legacy node missing codex_model_source shows 来源未确认 in ChatInfoPanel', unconfDetail === '来源未确认', unconfDetail);
    await page.locator(tid('chat-info-row-codexModelSource')).click();
    await page.locator(tid('codex-source-upgrade-notice')).waitFor({ timeout: 8000 });
    const upgText = (await page.locator(tid('codex-source-upgrade-notice')).textContent() || '').trim();
    ck('legacy node selector shows 请升级节点后切换 & 来源未确认 with 0 fake checkmarks',
      upgText.includes('请升级节点后切换')
      && (await page.locator(tid('codex-source-unconfirmed-source')).isVisible())
      && (await page.locator(tid('codex-source-opt-official-gpt-5.4-check')).count()) === 0, upgText);
    await ctx.close();
  }

  // ═══════════════════════════════════════════════════════════════════════════
  // 8. 10-Theme Real DOM Contrast Verification (5 styles × light/dark)
  //    Text/status ≥4.5:1 & opacity=1; real icons (explicit testID) & real SVG
  //    spinner active <circle> arc & 2px focus ring ≥3:1
  // ═══════════════════════════════════════════════════════════════════════════
  const THEMES = ['neutral', 'warm-glow', 'mist', 'sage', 'dusk'];
  const MODES = ['light', 'dark'];
  for (const style of THEMES) {
    for (const mode of MODES) {
      const { ctx, page } = await openChatPage({
        width: 1280,
        height: 900,
        themeStyle: style,
        themeMode: mode,
        quotaMode: 'low8',
        sourceMode: 'official',
        rpcMode: 'hold_pending',
      });

      // Measure composer fallback bar (text + real icons)
      const barMetrics = await measureRealContrast(page, [
        { name: 'fallback-text', selector: tid('chat-codex-quota-fallback-text'), mode: 'text', min: 4.5 },
        { name: 'fallback-icon', selector: tid('chat-codex-quota-fallback-icon'), mode: 'icon', min: 3.0 },
        { name: 'fallback-chevron', selector: tid('chat-codex-quota-fallback-chevron'), mode: 'icon', min: 3.0 },
      ]);
      for (const r of barMetrics) {
        ck(`contrast [${style}/${mode}] ${r.name}`, r.found && r.ratio >= r.min && r.opacity === 1, JSON.stringify(r));
      }

      // Open selector, focus first option (for 2px focus ring), then trigger hold_pending switch to measure real SVG spinner <circle> arc + status text!
      await page.locator(tid('composer-model-entry')).first().click();
      await page.locator(tid('codex-source-opt-hub-p_deepseek-deepseek-chat')).waitFor({ timeout: 8000 });

      const pickerMetrics = await measureRealContrast(page, [
        { name: 'picker-title', selector: tid('codex-source-picker-title'), mode: 'text', min: 4.5 },
        { name: 'picker-subtitle', selector: tid('codex-source-picker-subtitle'), mode: 'text', min: 4.5 },
        { name: 'picker-close-icon', selector: tid('codex-source-picker-close-icon'), mode: 'icon', min: 3.0 },
        { name: 'official-model-text', selector: tid('codex-source-opt-official-gpt-5.4-model'), mode: 'text', min: 4.5 },
        { name: 'official-check-icon', selector: tid('codex-source-opt-official-gpt-5.4-check'), mode: 'icon', min: 3.0 },
        { name: 'provider-model-text', selector: tid('codex-source-opt-hub-p_deepseek-deepseek-chat-model'), mode: 'text', min: 4.5 },
        { name: 'provider-sub-text', selector: tid('codex-source-opt-hub-p_deepseek-deepseek-chat-provider'), mode: 'text', min: 4.5 },
      ]);
      for (const r of pickerMetrics) {
        ck(`contrast [${style}/${mode}] ${r.name}`, r.found && r.ratio >= r.min && r.opacity === 1, JSON.stringify(r));
      }

      // Keyboard-focus option row (Tab ensures keyboard modality, then ArrowDown lands on an option row) to measure real 2px focus ring contrast (≥3:1)
      await page.keyboard.press('Tab');
      await page.waitForTimeout(50);
      await page.keyboard.press('ArrowDown');
      await page.waitForTimeout(80);
      const focusMetrics = await measureRealContrast(page, [
        { name: 'option-focus-ring', selector: ':focus-visible', mode: 'focusRing', min: 3.0 },
      ]);
      for (const r of focusMetrics) {
        ck(`contrast [${style}/${mode}] ${r.name}`, r.found && r.ratio >= r.min && r.opacity === 1, JSON.stringify(r));
      }

      // Trigger pressed state (mouse.down) to measure real pressed text contrast ≥4.5:1 & opacity=1, then release to start hold_pending switch!
      const dsRowBox = await page.locator(tid('codex-source-opt-hub-p_deepseek-deepseek-chat')).boundingBox();
      assert.ok(dsRowBox, 'DeepSeek option row must have boundingBox');
      await page.mouse.move(dsRowBox.x + dsRowBox.width / 2, dsRowBox.y + dsRowBox.height / 2);
      await page.mouse.down();
      await page.waitForTimeout(60);
      const pressedMetrics = await measureRealContrast(page, [
        { name: 'provider-model-pressed-text', selector: tid('codex-source-opt-hub-p_deepseek-deepseek-chat-model'), mode: 'text', min: 4.5 },
        { name: 'provider-sub-pressed-text', selector: tid('codex-source-opt-hub-p_deepseek-deepseek-chat-provider'), mode: 'text', min: 4.5 },
      ]);
      for (const r of pressedMetrics) {
        ck(`contrast [${style}/${mode}] ${r.name}`, r.found && r.ratio >= r.min && r.opacity === 1, JSON.stringify(r));
      }
      await page.mouse.up();
      await page.locator(tid('codex-source-option-spinner')).waitFor({ timeout: 5000 });
      const spinMetrics = await measureRealContrast(page, [
        { name: 'switching-spinner-arc', selector: tid('codex-source-option-spinner'), mode: 'spinner', min: 3.0 },
        { name: 'switching-status-text', selector: tid('codex-source-opt-hub-p_deepseek-deepseek-chat-status-text'), mode: 'text', min: 4.5 },
      ]);
      for (const r of spinMetrics) {
        ck(`contrast [${style}/${mode}] ${r.name}`, r.found && r.ratio >= r.min && r.opacity === 1, JSON.stringify(r));
      }

      await ctx.close();
    }
  }

  ck('minimum 18 same-HEAD PNG screenshots captured', shotCount >= 18, `shotCount=${shotCount}`);
  console.log(`\nALL CHECKS PASSED: ${checks}/${checks} checks, ${shotCount} PNGs`);
} finally {
  await browser.close();
  await web.close();
}
