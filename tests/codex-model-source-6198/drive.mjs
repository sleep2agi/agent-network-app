// #6198 PR 2 (R1 Remediation) — Codex 官方账号 ↔ 全局 Provider 三入口优雅切换 + 额度低/用完引导真 React + Chromium 驱动。
//
// 严格覆盖设计师 R0 `#88440` 全部 5 条 DoD 与 R1 `#88552` 全部 5 项必改与复测：
//   - 18 张稳态清晰同 HEAD PNG（每次截图前等待过渡动画完成、目标在视口内、连续帧几何与全部祖先 opacity === 1 稳定）：
//       01–12: {390, 1280} × {warm-glow 浅/深} × {官方低额度 ChatInfo, 底栏选择器, 全局 Provider 态 ChatInfo}
//       13–18: 聊天页额度用完引导条、NodeDetail 模型与运行时、切换未确认刷新态、切换失败态、无可用兼容 Provider 态、320px 大字无权限只读态
//   - R1 必补 1（切换确认与断网待确认）：错号/仍在途 GET + 恰好同目标新快照、source.model 相符但 model_effective 冲突、首次 POST 抛 Failed to fetch 无号断网重开 → 不误勾、不误解锁、总 POST=1，仅核实正确终态+非 pending 新快照才完成
//   - R1 必补 2（真实 Hub 权限 fail-closed）：仅使用真实 Hub `viewer_can: { permission_mode }`（0 伪造字段），重放普通无权成员 + 当前全局来源 → 三入口（含外部切回按钮）0 写请求、0 管理入口；有权者仍可正常切换
//   - R1 必补 3（跨重置时刻自动撤条）：5h=0% 到期 → 即使只读刷新失败/数据未变也立即切换为有效周 8% → 周到期后彻底撤条；外加仅 `balance_exhausted: true` 无窗口用例
//   - R1 必补 4（失败/待确认字对比度 + 去兜底实测）：10 主题 ×（默认/按压/聚焦/切换中/待确认/失败）真实 DOM 对比度 ≥4.5:1 且 opacity=1；真实 SVG spinner 活动弧（无末尾 circle 兜底）≥3:1；真实选项 2px 焦框（无 borderColor 兜底，测行内与外底双表面）≥3:1；三入口热区 ≥44×44 且 0 重叠
//   - R1 必补 5（完整行为计数）：文本草稿 + 真实附件保留、信息页实际触发切换、自动重发请求数 === 0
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

/**
 * Wait until every selector in `selectors` is mounted, inside viewport, has all ancestors at `opacity === 1`,
 * and maintains identical bounding geometry across 3 consecutive checks (~60ms apart).
 * Guarantees zero mid-slide, half-transparent, or off-screen screenshots.
 */
async function waitUntilSteady(page, selectors, opts = {}) {
  const { timeoutMs = 6000, scrollContainerSelector = null, scrollTop = null } = opts;
  if (scrollContainerSelector !== null && scrollTop !== null) {
    await page.evaluate(({ sc, top }) => {
      const el = document.querySelector(sc);
      if (el) el.scrollTop = top;
    }, { sc: scrollContainerSelector, top: scrollTop });
  }
  const deadline = Date.now() + timeoutMs;
  let lastReport = null;
  let stableStreak = 0;
  let prevBoxes = null;

  while (Date.now() < deadline) {
    const report = await page.evaluate((sels) => {
      const out = [];
      for (const sel of sels) {
        const el = document.querySelector(sel);
        if (!el) {
          out.push({ sel, ok: false, reason: 'missing' });
          continue;
        }
        const rect = el.getBoundingClientRect();
        let minOpacity = 1;
        let hiddenAnc = false;
        let cur = el;
        while (cur && cur.nodeType === 1) {
          const cs = getComputedStyle(cur);
          const op = parseFloat(cs.opacity || '1');
          if (op < minOpacity) minOpacity = op;
          if (cs.visibility === 'hidden' || cs.display === 'none') hiddenAnc = true;
          cur = cur.parentElement;
        }
        const inViewport = rect.width > 1 && rect.height > 1
          && rect.bottom > 4 && rect.top < window.innerHeight - 4
          && rect.right > 4 && rect.left < window.innerWidth - 4;
        const ok = !hiddenAnc && minOpacity >= 0.999 && inViewport;
        out.push({
          sel,
          ok,
          minOpacity: Number(minOpacity.toFixed(3)),
          inViewport,
          rect: { x: Math.round(rect.x * 10) / 10, y: Math.round(rect.y * 10) / 10, w: Math.round(rect.width * 10) / 10, h: Math.round(rect.height * 10) / 10 },
        });
      }
      return out;
    }, selectors);

    lastReport = report;
    const allOk = report.every(r => r.ok);
    if (allOk) {
      const curBoxes = report.map(r => r.rect);
      const sameAsPrev = prevBoxes && curBoxes.length === prevBoxes.length && curBoxes.every((b, i) => {
        const p = prevBoxes[i];
        return Math.abs(b.x - p.x) <= 0.5 && Math.abs(b.y - p.y) <= 0.5
          && Math.abs(b.w - p.w) <= 0.5 && Math.abs(b.h - p.h) <= 0.5;
      });
      if (sameAsPrev) {
        stableStreak += 1;
        if (stableStreak >= 3) {
          return { ok: true, report };
        }
      } else {
        stableStreak = 1;
      }
      prevBoxes = curBoxes;
    } else {
      stableStreak = 0;
      prevBoxes = null;
    }
    await page.waitForTimeout(60);
  }
  return { ok: false, report: lastReport };
}

async function saveSteadyShot(page, filename, requiredSelectors, opts = {}) {
  const steady = await waitUntilSteady(page, requiredSelectors, opts);
  ck(`steady-shot ${filename}`, steady.ok, JSON.stringify(steady.report));
  await page.screenshot({ path: `${OUT}/${filename}`, fullPage: false });
  shotCount++;
  console.log(`SHOT ${filename}`);
}

/** Assert every given testID has bounding box ≥44×44 and zero pairwise overlap. */
async function assertHitboxes(page, label, testIds) {
  const res = await page.evaluate((ids) => {
    const rects = [];
    for (const id of ids) {
      const el = document.querySelector(`[data-testid="${id}"]`);
      if (!el) return { ok: false, reason: `missing ${id}`, rects };
      const r = el.getBoundingClientRect();
      rects.push({ id, x: Math.round(r.x), y: Math.round(r.y), w: Math.round(r.width), h: Math.round(r.height), right: Math.round(r.right), bottom: Math.round(r.bottom) });
      if (r.width < 43.5 || r.height < 43.5) {
        return { ok: false, reason: `${id} too small (${r.width.toFixed(1)}x${r.height.toFixed(1)})`, rects };
      }
    }
    for (let i = 0; i < rects.length; i++) {
      for (let j = i + 1; j < rects.length; j++) {
        const a = rects[i], b = rects[j];
        const overlapX = Math.min(a.right, b.right) - Math.max(a.x, b.x);
        const overlapY = Math.min(a.bottom, b.bottom) - Math.max(a.y, b.y);
        if (overlapX > 1 && overlapY > 1) {
          return { ok: false, reason: `overlap ${a.id} & ${b.id} (${overlapX}x${overlapY})`, rects };
        }
      }
    }
    return { ok: true, rects };
  }, testIds);
  ck(`hitboxes [${label}] ≥44×44 & 0 overlap`, res.ok, res.ok ? JSON.stringify(res.rects.map(r => `${r.id}:${r.w}x${r.h}`)) : `${res.reason} ${JSON.stringify(res.rects)}`);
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
  quotaMode = 'low8',            // 'low8' | 'exhausted' | 'sub1' | 'healthy' | 'none' | 'balance_only' | 'short_reset'
  sourceMode = 'official',       // 'official' | 'deepseek' | 'minimax' | 'unconfirmed'
  switchCapable = true,
  permissionMode = true,         // REAL Hub `viewer_can: { permission_mode }` ONLY (true | false | undefined)
  providers = DEFAULT_PROVIDERS,
  providersForbidden = false,
  rpcMode = 'ok',                // 'ok' | 'hold_pending' | 'stale_snapshot' | 'fail_409' | 'pending_idle' | 'wrong_id_matching_snap' | 'model_conflict' | 'network_drop_no_id'
  runtime = 'codex-app-server',
  failQuotaRefresh = false,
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
    if (mode === 'balance_only') {
      return { status: 'ok', observed_at: observedAt, source: 'app_server_read', balance_exhausted: true, primary: null, secondary: null };
    }
    if (mode === 'short_reset') {
      // Long initial timestamps so app boot / bundle load never races before ChatScreen mounts;
      // armed lazily to +2.2s / +4.4s once ChatScreen fetches node config.
      return {
        status: 'ok', observed_at: observedAt, source: 'app_server_read', plan_type: 'plus',
        primary: { used_pct: 100, remaining_pct: 0, window_minutes: 300, resets_at: reset5h },
        secondary: { used_pct: 92, remaining_pct: 8, window_minutes: 10080, resets_at: resetWeekly },
      };
    }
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
    model: sourceMode === 'unconfirmed' ? 'gpt-6.3-astra' : sourceMode === 'deepseek' ? 'deepseek-chat' : sourceMode === 'minimax' ? 'MiniMax-M2.5' : 'gpt-5.4',
    effectiveModelOverride: null,
    lastOfficialModel: 'gpt-5.4',
    officialModels: ['gpt-5.4', 'gpt-5.3-codex'],
    generation: 1,
    configRevision: 1,
    switchCapable,
    permissionMode,
    providers,
    providersForbidden,
    rpcMode,
    failQuotaRefresh,
    shortResetMode: quotaMode === 'short_reset',
    shortResetArmed: false,
    postCalls: [],
    getCalls: [],
    messageSendCalls: [],
    nodesReadCount: 0,
    reqSeq: 0,
    pendingTarget: null,
    wrongIdPollPhase: 'mismatch', // 'mismatch' | 'in_progress' | 'succeeded'
    buildQuota,
    buildSource,
  };
  window.__f6198 = state;

  // Wrap Tauri HTTP fetch_send so we can simulate true transport-level network drop (`Failed to fetch`) on first POST!
  if (window.__TAURI_INTERNALS__ && typeof window.__TAURI_INTERNALS__.invoke === 'function') {
    const origInvoke = window.__TAURI_INTERNALS__.invoke;
    const reqUrls = new Map();
    window.__TAURI_INTERNALS__.invoke = async (cmd, args) => {
      if (cmd === 'plugin:http|fetch') {
        const rid = await origInvoke(cmd, args);
        reqUrls.set(rid, { url: args?.clientConfig?.url || '', method: args?.clientConfig?.method || 'GET', data: args?.clientConfig?.data });
        return rid;
      }
      if (cmd === 'plugin:http|fetch_send') {
        const info = reqUrls.get(args?.rid);
        if (info && info.method === 'POST' && info.url.includes('/opencode-v2/provider') && state.rpcMode === 'network_drop_no_id') {
          let body = {};
          try { body = JSON.parse(new TextDecoder().decode(new Uint8Array(info.data || []))); } catch {}
          state.postCalls.push(body);
          // Write actually landed on Hub (gen 2 pending target), but HTTP transport dropped before returning request_id!
          state.pendingTarget = {
            reqId: null,
            nextGen: state.generation + 1,
            nextSource: {
              kind: 'hub_provider',
              provider_id: body.hubProviderId || 'p_deepseek',
              provider_label: 'DeepSeek',
              protocol: 'openai-chat-completions',
              model: body.model || 'deepseek-chat',
              revision: 2,
              generation: state.generation + 1,
              pending: false,
              updated_at: Date.now(),
            },
            nextModel: body.model || 'deepseek-chat',
          };
          throw new TypeError('Failed to fetch');
        }
      }
      return origInvoke(cmd, args);
    };
  }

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
    // STRICT REAL HUB PROJECTION (server/src/server.ts:9946): ONLY `permission_mode`! Zero fabricated fields!
    ...(state.permissionMode === undefined ? {} : { viewer_can: { permission_mode: state.permissionMode } }),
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
    if (method === 'POST' && (p === '/api/task' || p === '/api/tasks' || p === '/api/send' || p === '/api/messages')) {
      state.messageSendCalls.push({ path: p, body: bodyText });
    }
    const armShortReset = () => {
      if (!state.shortResetMode || state.shortResetArmed) return;
      state.shortResetArmed = true;
      const r5 = new Date(Date.now() + 2200).toISOString();
      const rw = new Date(Date.now() + 4400).toISOString();
      state.quota = {
        status: 'ok', observed_at: new Date().toISOString(), source: 'app_server_read', plan_type: 'plus',
        primary: { used_pct: 100, remaining_pct: 0, window_minutes: 300, resets_at: r5 },
        secondary: { used_pct: 92, remaining_pct: 8, window_minutes: 10080, resets_at: rw },
      };
    };
    if (p === '/api/nodes') {
      state.nodesReadCount += 1;
      if (state.nodesReadCount >= 2) armShortReset();
      if (state.failQuotaRefresh && state.nodesReadCount > 2) {
        return { __status: 500, ok: false, error: 'upstream_timeout' };
      }
      return { ok: true, count: 1, nodes: [nodePayload()] };
    }
    if (p === '/api/nodes/n_sweep_a/config' && method === 'GET') {
      armShortReset();
      const effModel = state.effectiveModelOverride !== null ? state.effectiveModelOverride : state.model;
      return {
        ok: true,
        node_id: 'n_sweep_a',
        alias: '示例-A',
        runtime: state.runtime,
        config_revision: state.configRevision,
        model: state.model,
        model_effective: effModel,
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
      if (state.rpcMode === 'wrong_id_matching_snap') {
        // Snapshot ALREADY looks like target gen 2, while POST starts pending and GET returns wrong request_id!
        state.generation = nextGen;
        state.source = nextSource;
        state.model = nextModel;
        state.configRevision += 1;
        return { ok: true, request_id: reqId, status: 'pending' };
      }
      if (state.rpcMode === 'model_conflict') {
        // Source claims target model (`deepseek-chat`) at gen 2, but `model_effective` still conflicts (`gpt-5.4`)!
        state.generation = nextGen;
        state.source = nextSource;
        state.model = nextModel;
        state.effectiveModelOverride = 'gpt-5.4';
        state.configRevision += 1;
        return {
          ok: true,
          request_id: reqId,
          status: 'succeeded',
          result: { hubProviderId: body.hubProviderId, reloadState: 'reloaded', generation: nextGen, activeSource: nextSource },
        };
      }
      if (state.rpcMode === 'stale_snapshot') {
        return {
          ok: true,
          request_id: reqId,
          status: 'succeeded',
          result: { hubProviderId: body.hubProviderId, providerID: body.providerID, reloadState: 'reloaded', generation: nextGen, activeSource: nextSource },
        };
      }
      if (state.rpcMode === 'pending_idle') {
        return {
          ok: true,
          request_id: reqId,
          status: 'succeeded',
          result: { hubProviderId: body.hubProviderId, providerID: body.providerID, reloadState: 'pending_idle', generation: nextGen, activeSource: nextSource },
        };
      }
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
      if (state.rpcMode === 'wrong_id_matching_snap') {
        if (state.wrongIdPollPhase === 'mismatch') {
          return { ok: true, request_id: 'req_wrong_other_999', status: 'succeeded', result: { reloadState: 'reloaded', generation: state.generation } };
        }
        if (state.wrongIdPollPhase === 'in_progress') {
          return { ok: true, request_id: reqId, status: 'in_progress' };
        }
        return { ok: true, request_id: reqId, status: 'succeeded', result: { reloadState: 'reloaded', generation: state.generation, activeSource: state.source } };
      }
      if (state.pendingTarget && state.pendingTarget.reqId === reqId) {
        return {
          ok: true,
          request_id: reqId,
          status: 'succeeded',
          result: { reloadState: 'reloaded', generation: state.pendingTarget.nextGen, activeSource: state.pendingTarget.nextSource },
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
    permissionMode = true,
    providers = DEFAULT_PROVIDERS,
    providersForbidden = false,
    rpcMode = 'ok',
    runtime = 'codex-app-server',
    failQuotaRefresh = false,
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
    permissionMode,
    providers,
    providersForbidden,
    rpcMode,
    runtime,
    failQuotaRefresh,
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

/**
 * STRICT Real DOM WCAG 2.1 contrast helper (R1 Item 4):
 *   - NO fallback to last `<circle>` for spinners: MUST find active arc `<circle>` with opacity ≥ 0.8 and visible stroke!
 *   - NO fallback to `borderColor` for focusRing: MUST parse real `boxShadow` ring width ≥ 2px on an actual option row,
 *     and assert contrast ≥ 3.0 against BOTH row background AND outer card surface!
 */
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
        results.push({ ...item, found: false, reason: 'element not found' });
        continue;
      }
      const cs = getComputedStyle(el);
      const opacity = Number(cs.opacity || 1);
      const bg = effectiveBg(el);
      if (item.mode === 'spinner') {
        const circles = Array.from(el.querySelectorAll('svg circle'));
        const activeCircle = circles.find(c => {
          const st = getComputedStyle(c);
          const stroke = parseColor(st.stroke);
          const op = Number(st.opacity ?? c.getAttribute('opacity') ?? 1);
          const dashArray = st.strokeDasharray || c.getAttribute('stroke-dasharray') || '';
          return stroke && stroke.a > 0 && op >= 0.8 && dashArray !== 'none';
        }) || circles.find(c => {
          const st = getComputedStyle(c);
          const stroke = parseColor(st.stroke);
          const op = Number(st.opacity ?? c.getAttribute('opacity') ?? 1);
          return stroke && stroke.a > 0 && op >= 0.8;
        });
        if (!activeCircle) {
          results.push({ ...item, found: false, reason: 'no active svg circle with opacity>=0.8' });
          continue;
        }
        const st = getComputedStyle(activeCircle);
        const stroke = parseColor(st.stroke);
        const fg = stroke ? composite(stroke, bg) : null;
        const cr = fg ? ratio(fg, bg) : 0;
        results.push({ ...item, found: true, ratio: Number(cr.toFixed(2)), opacity, min: item.min });
      } else if (item.mode === 'focusRing') {
        const boxShadow = cs.boxShadow || '';
        const rgbMatch = boxShadow.match(/rgba?\([^)]+\)/);
        // Extract spread/width from `inset 0px 0px 0px 2px` or `0px 0px 0px 2px`
        const pxTokens = boxShadow.match(/([\d.]+)px/g) || [];
        const maxPx = pxTokens.reduce((mx, t) => Math.max(mx, parseFloat(t)), 0);
        if (!rgbMatch || maxPx < 2) {
          results.push({ ...item, found: false, reason: `no >=2px boxShadow ring (${boxShadow})`, ringWidthPx: maxPx });
          continue;
        }
        const raw = parseColor(rgbMatch[0]);
        const ringColor = raw ? composite(raw, bg) : null;
        const parentBg = el.parentElement ? effectiveBg(el.parentElement) : bg;
        const crInner = ringColor ? ratio(ringColor, bg) : 0;
        const crOuter = ringColor ? ratio(ringColor, parentBg) : 0;
        const cr = Math.min(crInner, crOuter);
        results.push({
          ...item,
          found: true,
          ringWidthPx: maxPx,
          ratio: Number(cr.toFixed(2)),
          ratioInner: Number(crInner.toFixed(2)),
          ratioOuter: Number(crOuter.toFixed(2)),
          opacity,
          min: item.min,
        });
      } else {
        const raw = parseColor(cs.color);
        const fg = raw ? composite(raw, bg) : null;
        const cr = fg ? ratio(fg, bg) : 0;
        results.push({ ...item, found: true, ratio: Number(cr.toFixed(2)), opacity, min: item.min });
      }
    }
    return results;
  }, specs);
}

try {
  // ═══════════════════════════════════════════════════════════════════════════
  // 1. 12 Core Matrix PNGs (ALL STEADY-STATE VERIFIED) + Full 3-Entry Flows
  //    + Attachment Preservation + ChatInfoPanel Direct Switch + 0 Auto-Resend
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

    const modelText = (await page.locator(tid('composer-model')).first().textContent() || '').trim();
    ck(`${m.tag}: composer shows 官方 · gpt-5.4`, modelText === '官方 · gpt-5.4', modelText);
    const fbVisible = await page.locator(tid('chat-codex-quota-fallback')).isVisible();
    ck(`${m.tag}: official 8% weekly quota shows low-quota bar above composer`, fbVisible);

    const headerBadgeCount = await page.locator(tid('chat-header-codex-quota')).count();
    ck(`${m.tag}: header quota pill matches viewport (${m.width >= 1280 ? '1 on desktop' : '0 on phone'})`,
      m.width >= 1280 ? headerBadgeCount === 1 : headerBadgeCount === 0, `count=${headerBadgeCount}`);

    // Entry 2 hitboxes (composer model entry + fallback bar)
    await assertHitboxes(page, `${m.tag} composer`, ['composer-model-entry', 'chat-codex-quota-fallback']);

    // Draft preservation (phone 390) + REAL attachment preservation (desktop 1280 via drop)
    if (m.idxBase === 1) {
      await page.locator('textarea').first().fill('保留这段草稿不要丢失 #6198');
    }
    if (m.idxBase === 7) {
      await page.locator('textarea').first().fill('桌面草稿与附件保留 #6198');
      await page.evaluate(() => {
        const pane = document.querySelector('[data-testid="chat-pane"]');
        const dt = new DataTransfer();
        dt.items.add(new File(['hello attachment #6198'], 'notes-6198.txt', { type: 'text/plain' }));
        const ev = new DragEvent('drop', { bubbles: true, cancelable: true, dataTransfer: dt });
        pane.dispatchEvent(ev);
      });
      await page.locator(tid('composer-draft-count')).waitFor({ timeout: 5000 });
      const attBefore = (await page.locator(tid('composer-draft-count')).textContent() || '').trim();
      ck('1280-warm-light: synthetic attachment attached before source switch', attBefore.length > 0, attBefore);
    }

    // Open ChatInfoPanel → steady-state verify BOTH 模型来源 row AND low-quota fallback bar in viewport!
    await page.locator(tid('chat-header-more')).first().click();
    await page.locator(tid('chat-info-row-codexModelSource')).waitFor({ timeout: 8000 });
    const srcDetail = (await page.locator(tid('chat-info-row-codexModelSource-detail')).textContent() || '').trim();
    ck(`${m.tag}: ChatInfoPanel 模型来源 row shows 官方账号`, srcDetail === '官方账号', srcDetail);
    const panelFbVisible = await page.locator(tid('chat-info-codex-quota-fallback-bar')).isVisible();
    ck(`${m.tag}: ChatInfoPanel quota area shows low-quota fallback bar`, panelFbVisible);
    const rowBox = await page.locator(tid('chat-info-row-codexModelSource')).boundingBox();
    ck(`${m.tag}: ChatInfoPanel 模型来源 row height ≥52px`, !!rowBox && rowBox.height >= 51.5, JSON.stringify(rowBox));
    await assertHitboxes(page, `${m.tag} ChatInfo low-quota`, ['chat-info-row-codexModelSource', 'chat-info-codex-quota-panel-toggle', 'chat-info-codex-quota-fallback-bar']);

    await saveSteadyShot(
      page,
      `${String(m.idxBase).padStart(2, '0')}-${m.tag}-chatinfo-low-quota.png`,
      [tid('chat-info-panel'), tid('chat-info-row-codexModelSource'), tid('chat-info-codex-quota-fallback-bar')],
      { scrollContainerSelector: tid('chat-info-list'), scrollTop: 0 },
    );

    // Close ChatInfoPanel and open bottom-bar selector (1st tap)
    if (await page.locator(tid('chat-info-back')).isVisible().catch(() => false)) {
      await page.locator(tid('chat-info-back')).click();
      await page.locator(tid('chat-info-panel')).waitFor({ state: 'hidden', timeout: 5000 }).catch(() => {});
    } else {
      await page.keyboard.press('Escape');
      await page.locator(tid('chat-info-panel')).waitFor({ state: 'hidden', timeout: 5000 }).catch(() => {});
    }
    await page.waitForTimeout(250);

    await page.locator(tid('composer-model-entry')).first().click();
    await page.locator(tid('codex-source-opt-hub-p_deepseek-deepseek-chat')).waitFor({ timeout: 8000 });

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
    await assertHitboxes(page, `${m.tag} picker`, ['codex-source-picker-close', 'codex-source-opt-official-gpt-5.4', 'codex-source-opt-hub-p_deepseek-deepseek-chat']);

    await saveSteadyShot(
      page,
      `${String(m.idxBase + 1).padStart(2, '0')}-${m.tag}-bottom-selector.png`,
      [tid('codex-source-picker'), tid('codex-source-picker-subtitle'), tid('codex-source-opt-official-gpt-5.4'), tid('codex-source-opt-hub-p_deepseek-deepseek-chat')],
    );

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
    }
    if (m.idxBase === 7) {
      const draftVal = await page.locator('textarea').first().inputValue();
      const attAfter = (await page.locator(tid('composer-draft-count')).textContent() || '').trim();
      ck('1280-warm-light: BOTH draft text AND attachment preserved across source switch',
        draftVal === '桌面草稿与附件保留 #6198' && attAfter.length > 0, `draft=${draftVal} att=${attAfter}`);
    }

    // Open ChatInfoPanel in Global-active state → verify collapsed summary `官方额度暂不消耗`, expand, verify BOTH 模型来源 AND 切回官方账号 are in frame!
    await page.locator(tid('chat-header-more')).first().click();
    await page.locator(tid('chat-info-row-codexModelSource')).waitFor({ timeout: 8000 });
    const dsDetail = (await page.locator(tid('chat-info-row-codexModelSource-detail')).textContent() || '').trim();
    ck(`${m.tag}: ChatInfoPanel 模型来源 shows 全局 Provider · DeepSeek`, dsDetail === '全局 Provider · DeepSeek', dsDetail);
    const collapsedSummary = (await page.locator(tid('chat-info-codex-quota-panel-summary')).textContent() || '').trim();
    ck(`${m.tag}: Global-active collapsed quota summary says 官方额度暂不消耗`, collapsedSummary === '官方额度暂不消耗', collapsedSummary);

    await page.locator(tid('chat-info-codex-quota-panel-toggle')).click();
    await page.locator(tid('chat-info-codex-quota-return-official')).waitFor({ timeout: 5000 });
    const provNote = (await page.locator(tid('chat-info-codex-quota-provider-note')).textContent() || '').trim();
    ck(`${m.tag}: Global-active expanded card shows 本节点使用 DeepSeek`, provNote === '本节点使用 DeepSeek', provNote);
    await assertHitboxes(page, `${m.tag} ChatInfo global-active`, ['chat-info-row-codexModelSource', 'chat-info-codex-quota-panel-toggle', 'chat-info-codex-quota-return-official']);

    // Frame BOTH `模型来源` row AND `切回官方账号` button cleanly in viewport (never scrolled past `模型来源`!)
    await saveSteadyShot(
      page,
      `${String(m.idxBase + 2).padStart(2, '0')}-${m.tag}-chatinfo-global-active.png`,
      [tid('chat-info-panel'), tid('chat-info-row-codexModelSource'), tid('chat-info-codex-quota-provider-note'), tid('chat-info-codex-quota-return-official')],
      { scrollContainerSelector: tid('chat-info-list'), scrollTop: 0 },
    );

    // R1 Item 5: Actual switch performed DIRECTLY FROM ChatInfoPanel (`模型来源` row) → DeepSeek → MiniMax → 1-tap Official!
    if (m.idxBase === 7) {
      await page.locator(tid('chat-info-row-codexModelSource')).click();
      await page.locator(tid('codex-source-opt-hub-p_minimax-MiniMax-M2.5')).waitFor({ timeout: 8000 });
      await page.locator(tid('codex-source-opt-hub-p_minimax-MiniMax-M2.5')).click();
      await page.locator(tid('codex-source-picker')).waitFor({ state: 'hidden', timeout: 8000 });
      await page.waitForTimeout(300);
      const infoAfterMm = (await page.locator(tid('chat-info-row-codexModelSource-detail')).textContent() || '').trim();
      const compAfterMm = (await page.locator(tid('composer-model')).first().textContent() || '').trim();
      ck('1280-warm-light: switching directly from ChatInfoPanel updates BOTH ChatInfo (全局 Provider · MiniMax) & composer (MiniMax · MiniMax-M2.5)',
        infoAfterMm === '全局 Provider · MiniMax' && compAfterMm === 'MiniMax · MiniMax-M2.5', `${infoAfterMm} | ${compAfterMm}`);

      // 1-tap `切回官方账号` restores `官方账号` + `gpt-5.4` without re-login!
      await page.locator(tid('chat-info-codex-quota-return-official')).click();
      await page.waitForTimeout(450);
      const restoredDetail = (await page.locator(tid('chat-info-row-codexModelSource-detail')).textContent() || '').trim();
      const restoredComp = (await page.locator(tid('composer-model')).first().textContent() || '').trim();
      ck('1280-warm-light: 1-tap 切回官方账号 restores 官方账号 & 官方 · gpt-5.4 without re-login',
        restoredDetail === '官方账号' && restoredComp === '官方 · gpt-5.4', `${restoredDetail} | ${restoredComp}`);
    }

    // Explicit zero auto-resend verification!
    const autoResends = await page.evaluate(() => window.__f6198.messageSendCalls.length);
    ck(`${m.tag}: autoResendCount === 0 across all quota banners & source switches`, autoResends === 0, `autoResends=${autoResends}`);
    ck(`${m.tag}: zero page errors`, errors.length === 0, errors.join('; '));
    await ctx.close();
  }

  // ═══════════════════════════════════════════════════════════════════════════
  // 2. PNG 13: Chat exhausted bar + keyboard focus trap/arrows/Esc + 0.4% <1%
  //    + R1 Item 3: cross-reset automatic dismissal & balance_exhausted-only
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
    await saveSteadyShot(page, '13-chat-exhausted-fallback-bar.png', [tid('chat-codex-quota-fallback'), tid('composer-model-entry')]);

    await page.locator(tid('chat-codex-quota-fallback')).click();
    await page.locator(tid('codex-source-opt-hub-p_deepseek-deepseek-chat')).waitFor({ timeout: 8000 });
    const groupOrder = await page.evaluate(() => {
      const prov = document.querySelector('[data-testid="codex-source-group-providers"]');
      const off = document.querySelector('[data-testid="codex-source-group-official"]');
      return !!(prov && off && prov.getBoundingClientRect().top < off.getBoundingClientRect().top);
    });
    ck('exhausted banner click prioritizes Global Provider alternatives group first', groupOrder);

    const postsBefore = await page.evaluate(() => window.__f6198.postCalls.length);
    await page.keyboard.press('ArrowDown');
    await page.waitForTimeout(80);
    await page.keyboard.press('ArrowDown');
    await page.waitForTimeout(80);
    const postsAfterArrows = await page.evaluate(() => window.__f6198.postCalls.length);
    ck('keyboard ArrowDown moves focus without submitting switch', postsAfterArrows === postsBefore);

    const backdrop = page.locator(tid('codex-source-picker-backdrop'));
    ck('the backdrop never participates in the focus order', await backdrop.evaluate(el => el.tabIndex < 0));
    for (const key of ['Tab', 'Shift+Tab']) {
      const visited = new Set();
      for (let i = 0; i < 12; i++) {
        await page.keyboard.press(key);
        const active = await page.evaluate(() => {
          const dlg = document.querySelector('[data-testid="codex-source-picker"]');
          return dlg?.contains(document.activeElement) && document.activeElement?.getAttribute('data-testid');
        });
        assert.ok(active, `${key} escaped at step ${i + 1}`);
        visited.add(active);
      }
      ck(`keyboard ${key} cycles through search and close inside modal/sheet`,
        visited.has('codex-source-picker-close') && visited.has('codex-source-picker-search'));
    }

    const liveAttr = await page.locator(tid('codex-source-live-region')).getAttribute('aria-live');
    ck('stable aria-live="polite" status region present', liveAttr === 'polite', String(liveAttr));

    await page.keyboard.press('Escape');
    await page.locator(tid('codex-source-picker')).waitFor({ state: 'hidden', timeout: 5000 });
    await page.waitForTimeout(120);
    const restoredTestId = await page.evaluate(() => document.activeElement?.getAttribute?.('data-testid') || '');
    ck('Esc closes selector and restores focus to trigger',
      restoredTestId === 'chat-codex-quota-fallback' || restoredTestId === 'composer-model-entry', restoredTestId);
    await page.locator(tid('chat-codex-quota-fallback')).click();
    await backdrop.click({ position: { x: 8, y: 8 }, timeout: 6000 });
    await page.locator(tid('codex-source-picker')).waitFor({ state: 'hidden', timeout: 5000 });
    ck('clicking the backdrop still closes without a switch', await page.evaluate(() => window.__f6198.postCalls.length) === postsBefore);
    const autoResends13 = await page.evaluate(() => window.__f6198.messageSendCalls.length);
    ck('PNG 13: autoResendCount === 0 & zero page errors', autoResends13 === 0 && errors.length === 0, errors.join('; '));
    await ctx.close();
  }

  // Sub-1% (`0.4%`) displays `<1%` low-quota (NOT exhausted)
  {
    const { ctx, page } = await openChatPage({ width: 390, height: 844, themeStyle: 'neutral', themeMode: 'light', quotaMode: 'sub1', sourceMode: 'official' });
    const sub1Text = (await page.locator(tid('chat-codex-quota-fallback-text')).textContent() || '').trim();
    ck('0.4% remaining displays 官方 5h 额度剩 <1% · 切换全局 Provider (never 0% exhausted)',
      sub1Text === '官方 5h 额度剩 <1% · 切换全局 Provider', sub1Text);
    await ctx.close();
  }

  // R1 Item 3: balance_exhausted=true WITHOUT any numeric windows!
  {
    const { ctx, page } = await openChatPage({ width: 390, height: 844, themeStyle: 'neutral', themeMode: 'light', quotaMode: 'balance_only', sourceMode: 'official' });
    const balText = (await page.locator(tid('chat-codex-quota-fallback-text')).textContent() || '').trim();
    ck('R1 Item 3: balance_exhausted=true with zero numeric windows still displays 官方额度已用完 · 切换全局 Provider',
      balText === '官方额度已用完 · 切换全局 Provider', balText);
    await ctx.close();
  }

  // R1 Item 3: Crossing resets_at automatically withdraws expired window (even when refresh fails / returns stale data)!
  {
    const { ctx, page } = await openChatPage({
      width: 390,
      height: 844,
      themeStyle: 'neutral',
      themeMode: 'light',
      quotaMode: 'short_reset',
      sourceMode: 'official',
      failQuotaRefresh: true,
    });
    const t0 = (await page.locator(tid('chat-codex-quota-fallback-text')).textContent() || '').trim();
    ck('R1 Item 3 cross-reset t0: shows 5h exhausted banner before 5h resets_at', t0 === '官方额度已用完 · 切换全局 Provider', t0);
    // Wait past 5h resets_at (~2.2s): valid weekly 8% MUST take over even though server refresh fails/unchanged!
    await page.waitForFunction(
      () => (document.querySelector('[data-testid="chat-codex-quota-fallback-text"]')?.textContent || '').trim() === '官方周额度剩 8% · 切换全局 Provider',
      { timeout: 7000 },
    );
    const t1 = (await page.locator(tid('chat-codex-quota-fallback-text')).textContent() || '').trim();
    ck('R1 Item 3 cross-reset t1: crossing 5h reset hands over to valid weekly 8% banner without server change',
      t1 === '官方周额度剩 8% · 切换全局 Provider', t1);
    // Wait past weekly resets_at (~4.4s): banner MUST disappear completely!
    await page.waitForFunction(
      () => !document.querySelector('[data-testid="chat-codex-quota-fallback"]'),
      { timeout: 7000 },
    );
    const t2Count = await page.locator(tid('chat-codex-quota-fallback')).count();
    ck('R1 Item 3 cross-reset t2: crossing weekly reset withdraws banner completely even with failed/stale refresh', t2Count === 0, `count=${t2Count}`);
    await ctx.close();
  }

  // ═══════════════════════════════════════════════════════════════════════════
  // 3. PNG 14: NodeDetail → 模型与运行时 (Entry 3, codex-app-server-sdk)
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
    await page.locator(tid('node-model-source-return-official')).waitFor({ timeout: 8000 });
    const ndDetail = (await page.locator(tid('node-model-source-detail')).textContent() || '').trim();
    const ndResetHint = (await page.locator(tid('node-model-source-return-reset-hint')).textContent() || '').trim();
    ck('PNG 14: NodeDetail 模型与运行时 shows 模型来源 (DeepSeek) + 切回官方账号 + 仍需等待重置',
      ndDetail === '全局 Provider · DeepSeek' && ndResetHint === '仍需等待重置', `${ndDetail} | ${ndResetHint}`);
    await assertHitboxes(page, 'NodeDetail entry', ['node-model-source-row', 'node-model-source-return-official']);
    await saveSteadyShot(page, '14-nodedetail-model-source-section.png', [tid('node-model-source-row'), tid('node-model-source-return-official')]);

    await page.locator(tid('node-model-source-return-official')).click();
    await page.waitForTimeout(500);
    const ndAfter = (await page.locator(tid('node-model-source-detail')).textContent() || '').trim();
    ck('PNG 14: NodeDetail 1-tap 切回官方账号 confirms & updates to 官方账号', ndAfter === '官方账号', ndAfter);
    ck('PNG 14: zero page errors', errors.length === 0, errors.join('; '));
    await ctx.close();
  }

  // ═══════════════════════════════════════════════════════════════════════════
  // 4. PNG 15 + R1 Item 1 E2E: Unconfirmed refresh + wrong-ID/in-flight + model conflict + no-ID network drop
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

    ck('PNG 15: unconfirmed switch keeps original checkmark & displays 尚未确认 · 刷新状态',
      (await page.locator(tid('codex-source-opt-official-gpt-5.4-check')).count()) === 1
      && (await page.locator(tid('codex-source-refresh-status')).isVisible()));

    await page.locator(tid('codex-source-picker-close')).click();
    await page.locator(tid('codex-source-picker')).waitFor({ state: 'hidden', timeout: 5000 });
    await page.locator(tid('composer-model-entry')).first().click();
    await page.locator(tid('codex-source-unconfirmed-banner')).waitFor({ timeout: 5000 });
    await saveSteadyShot(
      page,
      '15-switching-unconfirmed-refresh.png',
      [tid('codex-source-picker'), tid('codex-source-unconfirmed-banner'), tid('codex-source-refresh-status'), tid('codex-source-opt-official-gpt-5.4-check')],
    );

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

  // R1 Item 1 + #88564 E2E (a): wrong-ID & in-flight GET + coincidentally matching new snapshot MUST NOT unlock OR move checkmark/summary/low-quota bar until matching succeeded receipt!
  {
    const { ctx, page, errors } = await openChatPage({
      width: 390, height: 844, themeStyle: 'neutral', themeMode: 'light',
      quotaMode: 'low8', sourceMode: 'official', rpcMode: 'wrong_id_matching_snap',
    });
    const assertPinnedOfficialDuringUnconfirmed = async (phaseLabel) => {
      const offChk = await page.locator(tid('codex-source-opt-official-gpt-5.4-check')).count();
      const offAria = await page.locator(tid('codex-source-opt-official-gpt-5.4')).getAttribute('aria-checked');
      const dsChk = await page.locator(tid('codex-source-opt-hub-p_deepseek-deepseek-chat-check')).count();
      const dsAria = await page.locator(tid('codex-source-opt-hub-p_deepseek-deepseek-chat')).getAttribute('aria-checked');
      const unconfVis = await page.locator(tid('codex-source-unconfirmed-banner')).isVisible();
      const comp = (await page.locator(tid('composer-model')).first().textContent() || '').trim();
      const fbCount = await page.locator(tid('chat-codex-quota-fallback')).count();
      ck(`R1 #88564 (${phaseLabel}): official keeps sole check & aria-checked=true, target unchecked/false, composer & low-quota bar preserved`,
        unconfVis && offChk === 1 && offAria === 'true' && dsChk === 0 && dsAria === 'false' && comp === '官方 · gpt-5.4' && fbCount === 1,
        `unconf=${unconfVis} offChk=${offChk}/${offAria} dsChk=${dsChk}/${dsAria} comp=${comp} fb=${fbCount}`);
    };
    await page.locator(tid('composer-model-entry')).first().click();
    await page.locator(tid('codex-source-opt-hub-p_deepseek-deepseek-chat')).waitFor({ timeout: 8000 });
    await page.locator(tid('codex-source-opt-hub-p_deepseek-deepseek-chat')).click();
    await page.locator(tid('codex-source-unconfirmed-banner')).waitFor({ timeout: 8000 });
    // Refresh with wrong request_id (`mismatch`) while server snapshot ALREADY shows DeepSeek gen 2 → MUST hold official display!
    await page.locator(tid('codex-source-refresh-status')).click();
    await page.waitForTimeout(300);
    await assertPinnedOfficialDuringUnconfirmed('wrong_id mismatch');
    // Refresh with `in_progress` → STILL holds official display!
    await page.evaluate(() => { window.__f6198.wrongIdPollPhase = 'in_progress'; });
    await page.locator(tid('codex-source-refresh-status')).click();
    await page.waitForTimeout(300);
    await assertPinnedOfficialDuringUnconfirmed('wrong_id in_progress');
    // Close picker → check ChatInfoPanel STILL says 官方账号 → reopen picker → STILL holds official display!
    await page.locator(tid('codex-source-picker-close')).click();
    await page.locator(tid('codex-source-picker')).waitFor({ state: 'hidden', timeout: 5000 });
    await page.locator(tid('chat-header-more')).first().click();
    await page.locator(tid('chat-info-row-codexModelSource')).waitFor({ timeout: 8000 });
    const infoDuringWrongId = (await page.locator(tid('chat-info-row-codexModelSource-detail')).textContent() || '').trim();
    ck('R1 #88564 (wrong_id close/reopen): ChatInfoPanel 模型来源 stays 官方账号', infoDuringWrongId === '官方账号', infoDuringWrongId);
    await page.locator(tid('chat-info-back')).click();
    await page.locator(tid('chat-info-panel')).waitFor({ state: 'hidden', timeout: 5000 }).catch(() => {});
    await page.locator(tid('composer-model-entry')).first().click();
    await page.locator(tid('codex-source-unconfirmed-banner')).waitFor({ timeout: 5000 });
    await assertPinnedOfficialDuringUnconfirmed('wrong_id after reopen');
    // Now matching succeeded receipt arrives → checkmark moves ONCE, low-quota bar dismissed, total POST === 1!
    await page.evaluate(() => { window.__f6198.wrongIdPollPhase = 'succeeded'; });
    await page.locator(tid('codex-source-refresh-status')).click();
    await page.waitForTimeout(400);
    const unlockedOk = (await page.locator(tid('codex-source-unconfirmed-banner')).count()) === 0;
    const offAfter = await page.locator(tid('codex-source-opt-official-gpt-5.4-check')).count();
    const offAriaAfter = await page.locator(tid('codex-source-opt-official-gpt-5.4')).getAttribute('aria-checked');
    const dsAfter = await page.locator(tid('codex-source-opt-hub-p_deepseek-deepseek-chat-check')).count();
    const dsAriaAfter = await page.locator(tid('codex-source-opt-hub-p_deepseek-deepseek-chat')).getAttribute('aria-checked');
    const compAfter = (await page.locator(tid('composer-model')).first().textContent() || '').trim();
    const fbAfter = await page.locator(tid('chat-codex-quota-fallback')).count();
    const totalPosts = await page.evaluate(() => window.__f6198.postCalls.length);
    ck('R1 Item 1 + #88564 E2E: wrong_id/in-flight unlocks & moves checkmark ONCE only on matching succeeded receipt (total POST=1)',
      unlockedOk && offAfter === 0 && offAriaAfter === 'false' && dsAfter === 1 && dsAriaAfter === 'true' && compAfter === 'DeepSeek · deepseek-chat' && fbAfter === 0 && totalPosts === 1 && errors.length === 0,
      `unlocked=${unlockedOk} off=${offAfter}/${offAriaAfter} ds=${dsAfter}/${dsAriaAfter} comp=${compAfter} fb=${fbAfter} posts=${totalPosts}`);
    await ctx.close();
  }

  // R1 Item 1 + #88564 E2E (b): source.model matches target (`deepseek-chat`) BUT model_effective conflicts (`gpt-5.4`)!
  // Captures steady-state conflict PNG 19 proving official checkmark + composer + low-quota bar stay intact while target shows 尚未确认 (unchecked)!
  {
    const { ctx, page, errors } = await openChatPage({
      width: 1280, height: 900, themeStyle: 'warm-glow', themeMode: 'light',
      quotaMode: 'low8', sourceMode: 'official', rpcMode: 'model_conflict',
    });
    const assertConflictPinned = async (label) => {
      const stayedUnconf = await page.locator(tid('codex-source-unconfirmed-banner')).isVisible();
      const offChk = await page.locator(tid('codex-source-opt-official-gpt-5.4-check')).count();
      const offAria = await page.locator(tid('codex-source-opt-official-gpt-5.4')).getAttribute('aria-checked');
      const dsChk = await page.locator(tid('codex-source-opt-hub-p_deepseek-deepseek-chat-check')).count();
      const dsAria = await page.locator(tid('codex-source-opt-hub-p_deepseek-deepseek-chat')).getAttribute('aria-checked');
      const dsStatus = (await page.locator(tid('codex-source-opt-hub-p_deepseek-deepseek-chat-status-text')).textContent() || '').trim();
      const comp = (await page.locator(tid('composer-model')).first().textContent() || '').trim();
      const fbVis = await page.locator(tid('chat-codex-quota-fallback')).isVisible();
      ck(`R1 #88564 model_conflict (${label}): sole official check & aria-checked=true, DeepSeek unchecked/false with 尚未确认, composer & low-quota bar preserved`,
        stayedUnconf && offChk === 1 && offAria === 'true' && dsChk === 0 && dsAria === 'false' && dsStatus === '尚未确认' && comp === '官方 · gpt-5.4' && fbVis,
        `unconf=${stayedUnconf} off=${offChk}/${offAria} ds=${dsChk}/${dsAria}/${dsStatus} comp=${comp} fb=${fbVis}`);
    };
    await page.locator(tid('composer-model-entry')).first().click();
    await page.locator(tid('codex-source-opt-hub-p_deepseek-deepseek-chat')).waitFor({ timeout: 8000 });
    await page.locator(tid('codex-source-opt-hub-p_deepseek-deepseek-chat')).click();
    await page.locator(tid('codex-source-unconfirmed-banner')).waitFor({ timeout: 8000 });
    await assertConflictPinned('initial');
    // Close picker → verify ChatInfoPanel STILL shows 官方账号 + low-quota bar → reopen picker → STILL pinned!
    await page.locator(tid('codex-source-picker-close')).click();
    await page.locator(tid('codex-source-picker')).waitFor({ state: 'hidden', timeout: 5000 });
    await page.locator(tid('chat-header-more')).first().click();
    await page.locator(tid('chat-info-row-codexModelSource')).waitFor({ timeout: 8000 });
    const infoConflict = (await page.locator(tid('chat-info-row-codexModelSource-detail')).textContent() || '').trim();
    const infoFbConflict = await page.locator(tid('chat-info-codex-quota-fallback-bar')).isVisible();
    ck('R1 #88564 model_conflict: ChatInfoPanel keeps 官方账号 & low-quota bar during conflict',
      infoConflict === '官方账号' && infoFbConflict, `${infoConflict} | fb=${infoFbConflict}`);
    await page.keyboard.press('Escape');
    await page.locator(tid('chat-info-panel')).waitFor({ state: 'hidden', timeout: 5000 }).catch(() => {});
    await page.waitForTimeout(200);
    await page.locator(tid('composer-model-entry')).first().click();
    await page.locator(tid('codex-source-unconfirmed-banner')).waitFor({ timeout: 5000 });
    await assertConflictPinned('after close/reopen');
    // Capture steady-state same-HEAD conflict PNG 19!
    await saveSteadyShot(
      page,
      '19-conflict-unconfirmed-no-premature-check.png',
      [
        tid('codex-source-picker'),
        tid('codex-source-unconfirmed-banner'),
        tid('codex-source-opt-official-gpt-5.4-check'),
        tid('codex-source-opt-hub-p_deepseek-deepseek-chat-status-text'),
        tid('chat-codex-quota-fallback'),
        tid('composer-model-entry'),
      ],
    );
    // Now resolve model_effective → click read-only 刷新状态 → checkmark moves ONCE, low-quota bar dismissed, total POST === 1!
    await page.evaluate(() => { window.__f6198.effectiveModelOverride = 'deepseek-chat'; });
    await page.locator(tid('codex-source-refresh-status')).click();
    await page.waitForTimeout(400);
    const resolvedAfterMatch = (await page.locator(tid('codex-source-unconfirmed-banner')).count()) === 0;
    const offAfter = await page.locator(tid('codex-source-opt-official-gpt-5.4-check')).count();
    const offAriaAfter = await page.locator(tid('codex-source-opt-official-gpt-5.4')).getAttribute('aria-checked');
    const dsAfter = await page.locator(tid('codex-source-opt-hub-p_deepseek-deepseek-chat-check')).count();
    const dsAriaAfter = await page.locator(tid('codex-source-opt-hub-p_deepseek-deepseek-chat')).getAttribute('aria-checked');
    const compAfter = (await page.locator(tid('composer-model')).first().textContent() || '').trim();
    const fbAfter = await page.locator(tid('chat-codex-quota-fallback')).count();
    const totalPosts = await page.evaluate(() => window.__f6198.postCalls.length);
    ck('R1 Item 1 + #88564 E2E: conflicting model_effective holds official display until resolved, then transitions ONCE (total POST=1)',
      resolvedAfterMatch && offAfter === 0 && offAriaAfter === 'false' && dsAfter === 1 && dsAriaAfter === 'true' && compAfter === 'DeepSeek · deepseek-chat' && fbAfter === 0 && totalPosts === 1 && errors.length === 0,
      `resolved=${resolvedAfterMatch} off=${offAfter}/${offAriaAfter} ds=${dsAfter}/${dsAriaAfter} comp=${compAfter} fb=${fbAfter} posts=${totalPosts}`);
    await ctx.close();
  }

  // R1 Item 1 E2E (c): first POST throws `Failed to fetch` (no requestId) → enters unconfirmed, survives close/reopen, read-only refresh confirms (total POST=1)!
  {
    const { ctx, page } = await openChatPage({
      width: 390, height: 844, themeStyle: 'neutral', themeMode: 'light',
      quotaMode: 'low8', sourceMode: 'official', rpcMode: 'network_drop_no_id',
    });
    await page.locator(tid('composer-model-entry')).first().click();
    await page.locator(tid('codex-source-opt-hub-p_deepseek-deepseek-chat')).waitFor({ timeout: 8000 });
    await page.locator(tid('codex-source-opt-hub-p_deepseek-deepseek-chat')).click();
    await page.locator(tid('codex-source-unconfirmed-banner')).waitFor({ timeout: 8000 });
    const noErrorBox = (await page.locator(tid('codex-source-error')).count()) === 0;
    // Close & reopen → unconfirmed lock persists!
    await page.locator(tid('codex-source-picker-close')).click();
    await page.locator(tid('codex-source-picker')).waitFor({ state: 'hidden', timeout: 5000 });
    await page.locator(tid('composer-model-entry')).first().click();
    await page.locator(tid('codex-source-unconfirmed-banner')).waitFor({ timeout: 5000 });
    // Now advance server snapshot to gen 2 (write had actually reached Hub) & refresh read-only → confirms with total POST=1!
    await page.evaluate(() => {
      const s = window.__f6198;
      s.generation = s.pendingTarget.nextGen;
      s.source = s.pendingTarget.nextSource;
      s.model = s.pendingTarget.nextModel;
      s.configRevision += 1;
    });
    await page.locator(tid('codex-source-refresh-status')).click();
    await page.waitForTimeout(400);
    const confirmedOk = (await page.locator(tid('codex-source-unconfirmed-banner')).count()) === 0
      && (await page.locator(tid('codex-source-opt-hub-p_deepseek-deepseek-chat-check')).count()) === 1;
    const totalPosts = await page.evaluate(() => window.__f6198.postCalls.length);
    ck('R1 Item 1 E2E: first POST Failed to fetch (no requestId) enters unconfirmed (not failed), keeps lock on reopen, confirms on refresh (total POST=1)',
      noErrorBox && confirmedOk && totalPosts === 1, `noErr=${noErrorBox} confirmed=${confirmedOk} posts=${totalPosts}`);
    await ctx.close();
  }

  // ═══════════════════════════════════════════════════════════════════════════
  // 5. PNG 16: Switch failed (`未切换，请重试`) preserves original source (warm-glow dark)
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
    await page.locator(tid('codex-source-error-text')).waitFor({ timeout: 8000 });
    const errText = (await page.locator(tid('codex-source-error-text')).textContent() || '').trim();
    ck('PNG 16: explicit 409 failure shows 未切换，请重试 & retains official checkmark',
      errText.includes('未切换，请重试') && (await page.locator(tid('codex-source-opt-official-gpt-5.4-check')).count()) === 1, errText);
    await saveSteadyShot(
      page,
      '16-switch-failed-inline.png',
      [tid('codex-source-picker'), tid('codex-source-error'), tid('codex-source-error-text'), tid('codex-source-opt-official-gpt-5.4-check')],
    );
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
      providers: [DEFAULT_PROVIDERS[2], DEFAULT_PROVIDERS[3]],
    });
    await page.locator(tid('composer-model-entry')).first().click();
    await page.locator(tid('codex-source-providers-empty')).waitFor({ timeout: 8000 });
    ck('PNG 17: no compatible verified providers shows honest empty state & 去全局 Provider 管理',
      await page.locator(tid('codex-source-manage-providers')).isVisible());
    await saveSteadyShot(
      page,
      '17-no-compatible-providers.png',
      [tid('codex-source-picker'), tid('codex-source-providers-empty'), tid('codex-source-manage-providers')],
    );
    ck('PNG 17: zero page errors', errors.length === 0, errors.join('; '));
    await ctx.close();
  }

  // ═══════════════════════════════════════════════════════════════════════════
  // 7. PNG 18 + R1 Item 2 E2E: 320px large-font + REAL Hub unauthorized member
  //    (ONLY viewer_can: { permission_mode: false }, 0 fabricated fields)
  //    on BOTH official exhausted AND Global-active across ALL 3 entries (0 writes!)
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
      permissionMode: false,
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

    await saveSteadyShot(
      page,
      '18-320-largefont-readonly.png',
      [tid('codex-source-picker'), tid('codex-source-readonly-notice'), tid('codex-source-providers-forbidden')],
    );
    ck('PNG 18: zero page errors', errors.length === 0, errors.join('; '));
    await ctx.close();
  }

  // R1 Item 2 E2E: Regular unauthorized member (`viewer_can: { permission_mode: false }`, `hub_read: 403`) on Global-active node → ALL 3 entries emit 0 writes & hide external 切回官方账号!
  {
    const { ctx, page } = await openChatPage({
      width: 1280,
      height: 900,
      themeStyle: 'neutral',
      themeMode: 'light',
      quotaMode: 'low8',
      sourceMode: 'deepseek',
      permissionMode: false,
      providersForbidden: true,
      runtime: 'codex-app-server-sdk',
    });
    // Entry 1: ChatInfoPanel (no external 切回官方账号 button!)
    await page.locator(tid('chat-header-more')).first().click();
    await page.locator(tid('chat-info-codex-quota-panel-toggle')).click();
    await page.locator(tid('chat-info-codex-quota-provider-note')).waitFor({ timeout: 5000 });
    const infoHasReturn = await page.locator(tid('chat-info-codex-quota-return-official')).count();
    // Open NodeDetail (Entry 3) → no external 切回官方账号 button!
    await page.locator(tid('chat-info-row-section-model')).click();
    await page.locator(tid('node-model-source-row')).waitFor({ timeout: 10000 });
    const nodeHasReturn = await page.locator(tid('node-model-source-return-official')).count();
    await page.locator(tid('node-model-source-row')).click();
    await page.locator(tid('codex-source-readonly-notice')).waitFor({ timeout: 8000 });
    const manageCount = await page.locator(tid('codex-source-manage-providers')).count();
    const totalPosts = await page.evaluate(() => window.__f6198.postCalls.length);
    ck('R1 Item 2 E2E: real Hub unauthorized member on Global-active node has 0 external 切回官方账号 buttons, 0 manage entry, 0 write POSTs across all 3 entries',
      infoHasReturn === 0 && nodeHasReturn === 0 && manageCount === 0 && totalPosts === 0,
      `infoReturn=${infoHasReturn} nodeReturn=${nodeHasReturn} manage=${manageCount} posts=${totalPosts}`);
    await ctx.close();
  }

  // A cold Hub-active node has no official catalog. Never send a made-up model.
  {
    const { ctx, page } = await openChatPage({
      width: 390, height: 740, themeStyle: 'warm-glow', themeMode: 'dark',
      quotaMode: 'healthy', sourceMode: 'deepseek',
    });
    await page.locator(tid('chat-header-more')).first().click();
    await page.locator(tid('chat-info-row-codexModelSource')).click();
    const restore = page.locator(tid('codex-source-restore-official'));
    await restore.waitFor({ timeout: 6000 });
    ck('cold official catalog does not invent gpt-5.4', !(await page.locator(tid('codex-source-opt-official-gpt-5.4')).count()));
    await restore.click();
    await restore.waitFor({ state: 'hidden', timeout: 6000 });
    const calls = await page.evaluate(() => window.__f6198.postCalls);
    const detail = await page.locator(tid('chat-info-row-codexModelSource-detail')).textContent();
    ck('restore sends a single request without a model and confirms the account',
      calls.length === 1 && !('model' in calls[0]) && detail?.trim() === '官方账号');
    await ctx.close();
  }

  // Legacy node (`codex_provider_switch_capable: null`) + missing `codex_model_source`
  {
    const { ctx, page } = await openChatPage({
      width: 390, height: 844, themeStyle: 'neutral', themeMode: 'light',
      quotaMode: 'healthy', sourceMode: 'unconfirmed', switchCapable: false,
    });
    await page.locator(tid('chat-header-more')).first().click();
    await page.locator(tid('chat-info-row-codexModelSource')).waitFor({ timeout: 8000 });
    const unconfDetail = (await page.locator(tid('chat-info-row-codexModelSource-detail')).textContent() || '').trim();
    ck('legacy node shows the reported model in ChatInfoPanel', unconfDetail === 'gpt-6.3-astra', unconfDetail);
    await page.locator(tid('chat-info-row-codexModelSource')).click();
    await page.locator(tid('codex-source-current-model')).waitFor({ timeout: 8000 });
    const text = await page.locator(tid('codex-source-picker')).innerText();
    ck('legacy summary separates current model and unreported source without guessing official from login or quota',
      text.includes('gpt-6.3-astra') && text.includes('节点未上报来源') && !text.includes('gpt-5.4')
      && !text.includes('官方账号') && !text.includes('请升级节点后切换')
      && !(await page.locator(tid('codex-source-picker-search')).count())
      && !(await page.locator('[data-testid^="codex-source-opt-"]').count()), text);
    const reads = await page.evaluate(() => window.__f6198.nodesReadCount);
    await page.locator(tid('codex-source-refresh-current')).click();
    await page.waitForFunction(n => window.__f6198.nodesReadCount > n, reads, { timeout: 6000 });
    ck('refresh reads this node without posting a source change',
      await page.evaluate(() => window.__f6198.postCalls.length === 0 && window.__f6198.messageSendCalls.length === 0));
    await ctx.close();
  }

  // ═══════════════════════════════════════════════════════════════════════════
  // 8. 10-Theme STRICT Real DOM Contrast Verification (5 styles × light/dark)
  //    Covers: default/pressed/focused/switching/unconfirmed/FAILED on actual surfaces!
  //    Zero fallback on spinner <circle> or option 2px focus ring!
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
        rpcMode: 'fail_409',
      });

      const barMetrics = await measureRealContrast(page, [
        { name: 'fallback-text', selector: tid('chat-codex-quota-fallback-text'), mode: 'text', min: 4.5 },
        { name: 'fallback-icon', selector: tid('chat-codex-quota-fallback-icon'), mode: 'icon', min: 3.0 },
        { name: 'fallback-chevron', selector: tid('chat-codex-quota-fallback-chevron'), mode: 'icon', min: 3.0 },
      ]);
      for (const r of barMetrics) {
        ck(`contrast [${style}/${mode}] ${r.name}`, r.found && r.ratio >= r.min && r.opacity === 1, JSON.stringify(r));
      }

      await page.locator(tid('composer-model-entry')).first().click();
      await page.locator(tid('codex-source-opt-hub-p_deepseek-deepseek-chat')).waitFor({ timeout: 8000 });
      await waitUntilSteady(page, [tid('codex-source-picker'), tid('codex-source-opt-hub-p_deepseek-deepseek-chat')]);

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

      // STRICT 2px focus ring on an ACTUAL option row (no borderColor fallback, checks both inner & outer bg!)
      await page.keyboard.press('Tab');
      await page.waitForTimeout(40);
      await page.keyboard.press('ArrowDown');
      await page.waitForTimeout(80);
      const focusMetrics = await measureRealContrast(page, [
        { name: 'option-focus-ring', selector: '[data-testid^="codex-source-opt-"]:focus-visible', mode: 'focusRing', min: 3.0 },
      ]);
      for (const r of focusMetrics) {
        ck(`contrast [${style}/${mode}] ${r.name}`, r.found && r.ringWidthPx >= 2 && r.ratio >= r.min && r.opacity === 1, JSON.stringify(r));
      }

      // Trigger 409 failure → measure FAILED error text & icon on ACTUAL `subtleFill` surface (≥4.5:1 / ≥3:1, opacity=1)!
      await page.locator(tid('codex-source-opt-hub-p_deepseek-deepseek-chat')).click();
      await page.locator(tid('codex-source-error-text')).waitFor({ timeout: 5000 });
      const errMetrics = await measureRealContrast(page, [
        { name: 'failed-error-text', selector: tid('codex-source-error-text'), mode: 'text', min: 4.5 },
        { name: 'failed-error-icon', selector: tid('codex-source-error-icon'), mode: 'icon', min: 3.0 },
      ]);
      for (const r of errMetrics) {
        ck(`contrast [${style}/${mode}] ${r.name}`, r.found && r.ratio >= r.min && r.opacity === 1, JSON.stringify(r));
      }

      // Switch to `stale_snapshot` → trigger unconfirmed → measure UNCONFIRMED text + refresh button text on ACTUAL surfaces!
      await page.evaluate(() => { window.__f6198.rpcMode = 'stale_snapshot'; });
      await page.locator(tid('codex-source-opt-hub-p_deepseek-deepseek-chat')).click();
      await page.locator(tid('codex-source-unconfirmed-text')).waitFor({ timeout: 8000 });
      const unconfMetrics = await measureRealContrast(page, [
        { name: 'unconfirmed-text', selector: tid('codex-source-unconfirmed-text'), mode: 'text', min: 4.5 },
        { name: 'unconfirmed-refresh-text', selector: tid('codex-source-refresh-status-text'), mode: 'text', min: 4.5 },
      ]);
      for (const r of unconfMetrics) {
        ck(`contrast [${style}/${mode}] ${r.name}`, r.found && r.ratio >= r.min && r.opacity === 1, JSON.stringify(r));
      }

      // Unlock by confirming snapshot, then test pressed state + real SVG spinner active <circle> arc!
      await page.evaluate(() => {
        const s = window.__f6198;
        s.generation = s.pendingTarget.nextGen;
        s.source = s.pendingTarget.nextSource;
        s.model = s.pendingTarget.nextModel;
        s.configRevision += 1;
      });
      await page.locator(tid('codex-source-refresh-status')).click();
      await page.locator(tid('codex-source-unconfirmed-banner')).waitFor({ state: 'hidden', timeout: 5000 });

      await page.evaluate(() => { window.__f6198.rpcMode = 'hold_pending'; });
      const mmBox = await page.locator(tid('codex-source-opt-hub-p_minimax-MiniMax-M2.5')).boundingBox();
      assert.ok(mmBox, 'MiniMax option row must have boundingBox');
      await page.mouse.move(mmBox.x + mmBox.width / 2, mmBox.y + mmBox.height / 2);
      await page.mouse.down();
      await page.waitForTimeout(60);
      const pressedMetrics = await measureRealContrast(page, [
        { name: 'provider-model-pressed-text', selector: tid('codex-source-opt-hub-p_minimax-MiniMax-M2.5-model'), mode: 'text', min: 4.5 },
        { name: 'provider-sub-pressed-text', selector: tid('codex-source-opt-hub-p_minimax-MiniMax-M2.5-provider'), mode: 'text', min: 4.5 },
      ]);
      for (const r of pressedMetrics) {
        ck(`contrast [${style}/${mode}] ${r.name}`, r.found && r.ratio >= r.min && r.opacity === 1, JSON.stringify(r));
      }
      await page.mouse.up();
      await page.locator(tid('codex-source-option-spinner')).waitFor({ timeout: 5000 });
      const spinMetrics = await measureRealContrast(page, [
        { name: 'switching-spinner-arc', selector: tid('codex-source-option-spinner'), mode: 'spinner', min: 3.0 },
        { name: 'switching-status-text', selector: tid('codex-source-opt-hub-p_minimax-MiniMax-M2.5-status-text'), mode: 'text', min: 4.5 },
      ]);
      for (const r of spinMetrics) {
        ck(`contrast [${style}/${mode}] ${r.name}`, r.found && r.ratio >= r.min && r.opacity === 1, JSON.stringify(r));
      }

      await ctx.close();
    }
  }

  // #6654: a real Appearance switch in another window has to dismiss an open
  // source picker, update a live conversation and leave the unsent draft intact.
  for (const width of [375, 1280]) {
    const { ctx, page, errors } = await openChatPage({ width, sourceMode: 'deepseek', quotaMode: 'healthy' });
    const settings = await ctx.newPage();
    settings.on('pageerror', error => errors.push(String(error)));
    await settings.goto(web.url + '?safeAreaSim=0,0,0,0' + (width < 640 ? '' : '&settings=1&category=appearance'));
    if (width < 640) {
      await settings.waitForFunction(() => !!window.__anetLayoutSweep);
      await settings.evaluate(() => window.__anetLayoutSweep.setScreen({ name: 'settings' }));
      await settings.getByTestId('settings-row-appearance').click();
    }
    const toggle = settings.getByTestId('settings-model-display-row-switch');
    const entry = page.getByTestId('composer-model-entry');
    const draft = page.locator('textarea').first();
    ck('default on ' + width, await toggle.locator('input').isChecked() && /deepseek/i.test(await entry.innerText()));
    await draft.fill('Keep this draft');
    await entry.click();
    await page.getByTestId('codex-source-picker').waitFor();
    await toggle.click();
    await entry.waitFor({ state: 'detached' });
    await page.getByTestId('codex-source-picker').waitFor({ state: 'detached' });
    ck('draft survives hiding ' + width, await draft.inputValue() === 'Keep this draft');
    await page.getByTestId('chat-header-more').click();
    await page.getByTestId('chat-info-row-section-model').waitFor();
    ck('no model summary or source in chat info ' + width,
      await page.getByTestId('chat-info-row-codexModelSource').count() === 0
      && !/deepseek/i.test(await page.getByTestId('chat-info-panel').innerText()));
    await toggle.click();
    await page.getByTestId('chat-info-row-codexModelSource').waitFor();
    ck('source restored in place ' + width, /deepseek/i.test(await page.getByTestId('chat-info-panel').innerText()) && !errors.length);
    await ctx.close();
  }

  ck('minimum 18 steady-state same-HEAD PNG screenshots captured', shotCount >= 18, `shotCount=${shotCount}`);
  console.log(`\nALL CHECKS PASSED: ${checks}/${checks} checks, ${shotCount} PNGs`);
} finally {
  await browser.close();
  await web.close();
}
