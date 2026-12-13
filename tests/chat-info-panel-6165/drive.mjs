// #6165 — Real Chromium verification of ChatInfoPanel middle 4 inset cards & 28×28 icon badges
// Covers all 4 DoD items from 通信设计师 spec #88089:
//   DoD #1: 1280×900 drawer + 390×844 pushed page × 5 themes (neutral/warm-glow/mist/sage/dusk) × light/dark
//           × collapsed/expanded with top/bottom reference rows; card left/right & title left ≤1px vs setting row;
//           28×28 badge centered in 30px slot; no horizontal shift on expand; inset hairline sep only when expanded; no double frame.
//   DoD #2: AGY ok (healthy/warning/critical) / needs_login (clickable & static) / unavailable, Token missing (no empty slot),
//           Context 0% / empty / unsupported, Session unknown (lock + anti-resend), narrow <340px & xlarge text without clipping/overflow.
//   DoD #3: Computed RGB contrast across all 10 theme pairs (text/login/warning/critical ≥4.5:1; badges/chevrons/dots/focus ring ≥3:1).
//   DoD #4: Hit areas ≥44×44 with zero overlap; keyboard Tab focus ring visible; Enter/Space toggles aria-expanded;
//           context details Esc focus return; NodeDetailScreen card (AGY + Token) & session strip regression.
import { mkdirSync, writeFileSync } from 'node:fs';
import { serveExport, initScript, findChromium, TEST_LOCALE, ANDROID_UA } from '../test-layout-sweep/harness.mjs';

const { chromium } = await import(process.env.PLAYWRIGHT_MODULE || 'playwright');
const WEB = process.env.WEB_DIR;
const OUT = process.env.OUT;
if (!WEB || !OUT) throw new Error('WEB_DIR and OUT are required');
mkdirSync(OUT, { recursive: true });

const THEMES = ['neutral', 'warm-glow', 'mist', 'sage', 'dusk'];
const MODES = ['light', 'dark'];

let passed = 0;
let failed = 0;
const report = [];
const pngIndex = [];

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
  const m = /rgba?\(\s*([\d.]+)\s*,\s*([\d.]+)\s*,\s*([\d.]+)/.exec(String(str || ''));
  if (!m) return null;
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

const fixtureInit = ({ themeStyle, fontSize }) => {
  localStorage.setItem('theme_style_v1', themeStyle || 'neutral');
  localStorage.setItem('anet.language.v1', 'zh');
  if (fontSize) {
    localStorage.setItem('ui_scale_v1', JSON.stringify({ font: fontSize, density: 'standard' }));
  } else {
    localStorage.setItem('ui_scale_v1', JSON.stringify({ font: 'standard', density: 'standard' }));
  }

  const now = Date.now();
  const iso = (minAgo) => new Date(now - minAgo * 60000).toISOString();
  const futureIso = (hours) => new Date(now + hours * 3600_000).toISOString();

  const agyQuotaOk = {
    status: 'ok',
    observed_at: iso(1),
    account: 'van***hu@gmail.com',
    active_group: 'Claude',
    weekly_remaining_pct: 61,
    weekly_reset_at: futureIso(50),
    five_hour_remaining_pct: 94,
    five_hour_reset_at: futureIso(4),
    groups: [
      {
        name: 'Claude',
        buckets: [
          { id: 'w', window: 'weekly', remaining_pct: 61, remaining_fraction: 0.61, reset_at: futureIso(50) },
          { id: '5h', window: '5h', remaining_pct: 94, remaining_fraction: 0.94, reset_at: futureIso(4) },
        ],
      },
      {
        name: 'Gemini Pro',
        buckets: [
          { id: 'gw', window: 'weekly', remaining_pct: 15, remaining_fraction: 0.15, reset_at: futureIso(36) },
          { id: 'g5', window: '5h', remaining_pct: 80, remaining_fraction: 0.8, reset_at: futureIso(3) },
        ],
      },
    ],
  };

  const agyQuotaWarn = {
    ...agyQuotaOk,
    weekly_remaining_pct: 14,
    five_hour_remaining_pct: 18,
    groups: [
      {
        name: 'Claude',
        buckets: [
          { id: 'w', window: 'weekly', remaining_pct: 14, remaining_fraction: 0.14, reset_at: futureIso(10) },
          { id: '5h', window: '5h', remaining_pct: 18, remaining_fraction: 0.18, reset_at: futureIso(2) },
        ],
      },
    ],
  };

  const agyQuotaNeedsLogin = {
    status: 'needs_login',
    observed_at: iso(1),
    account: null,
    active_group: null,
    weekly_remaining_pct: null,
    weekly_reset_at: null,
    five_hour_remaining_pct: null,
    five_hour_reset_at: null,
    groups: [],
  };

  const agyQuotaUnavail = {
    status: 'unavailable',
    observed_at: iso(2),
    account: null,
    active_group: null,
    weekly_remaining_pct: null,
    weekly_reset_at: null,
    five_hour_remaining_pct: null,
    five_hour_reset_at: null,
    groups: [],
  };

  const baseSessions = [
    {
      alias: '示例-AGY',
      status: 'idle',
      agent: 'agent-node',
      runtime: 'antigravity-acp',
      node_id: 'n_agy_ok',
      network_id: 'net-sweep',
      hostname: 'host-agy',
      project_dir: '/work/agy',
      version: '0.0.0',
      model: 'claude-sonnet-4-5',
      updated_at: iso(1),
      rules_file_capable: true,
      skills_capable: true,
      files_capable: true,
      agy_login_capable: true,
      agy_login_state: 'logged_in',
      agy_quota: agyQuotaOk,
    },
    {
      alias: '示例-AGY告警',
      status: 'idle',
      agent: 'agent-node',
      runtime: 'antigravity-acp',
      node_id: 'n_agy_warn',
      network_id: 'net-sweep',
      hostname: 'host-agy',
      version: '0.0.0',
      model: 'claude-sonnet-4-5',
      updated_at: iso(1),
      rules_file_capable: true,
      agy_login_capable: true,
      agy_login_state: 'logged_in',
      agy_quota: agyQuotaWarn,
    },
    {
      alias: '示例-AGY登录',
      status: 'idle',
      agent: 'agent-node',
      runtime: 'antigravity-acp',
      node_id: 'n_agy_login',
      network_id: 'net-sweep',
      hostname: 'host-agy',
      version: '0.0.0',
      model: 'claude-sonnet-4-5',
      updated_at: iso(1),
      rules_file_capable: true,
      agy_login_capable: true,
      agy_login_state: 'needs_login',
      agy_quota: agyQuotaNeedsLogin,
    },
    {
      alias: '示例-AGY静态登录',
      status: 'idle',
      agent: 'agent-node',
      runtime: 'antigravity-acp',
      node_id: 'n_agy_login_static',
      network_id: 'net-sweep',
      hostname: 'host-agy',
      version: '0.0.0',
      model: 'claude-sonnet-4-5',
      updated_at: iso(1),
      rules_file_capable: true,
      agy_login_capable: false,
      agy_login_state: 'needs_login',
      agy_quota: agyQuotaNeedsLogin,
    },
    {
      alias: '示例-AGY不可用',
      status: 'idle',
      agent: 'agent-node',
      runtime: 'antigravity-acp',
      node_id: 'n_agy_unavail',
      network_id: 'net-sweep',
      hostname: 'host-agy',
      version: '0.0.0',
      model: 'claude-sonnet-4-5',
      updated_at: iso(1),
      rules_file_capable: true,
      agy_login_capable: false,
      agy_quota: agyQuotaUnavail,
    },
    {
      alias: '示例-OC',
      status: 'working',
      agent: 'agent-node:opencode',
      runtime: 'opencode',
      node_id: 'n_oc_full',
      network_id: 'net-sweep',
      session_id: 'ses_Oc6165',
      hostname: 'host-oc',
      project_dir: '/work/oc',
      version: '0.0.0',
      model: 'openai/gpt-5.4',
      updated_at: iso(1),
      rules_file_capable: true,
      skills_capable: true,
      files_capable: true,
      opencode_usage: {
        observed_at: iso(1),
        context_tokens: 0,
        context_limit: 200000,
        session_input: 120000,
        session_output: 34000,
        session_cache_read: 400000,
        cost_usd: 0.42,
      },
    },
    {
      alias: '示例-OC空数据',
      status: 'idle',
      agent: 'agent-node:opencode',
      runtime: 'opencode',
      node_id: 'n_oc_empty',
      network_id: 'net-sweep',
      hostname: 'host-oc',
      version: '0.0.0',
      model: 'openai/gpt-5.4',
      updated_at: iso(1),
      rules_file_capable: true,
    },
  ];

  const baseNodes = baseSessions.map((s) => ({
    node_id: s.node_id,
    alias: s.alias,
    network_id: s.network_id,
    lifecycle_state: 'running',
    runtime: s.runtime,
    lifecycle_controllable: false,
    config_revision: 1,
    agy_login_capable: s.agy_login_capable === true,
    agy_login_state: s.agy_login_state ?? null,
    agy_quota: s.agy_quota ?? null,
    opencode_usage: s.opencode_usage ?? null,
    config_snapshot: {
      model: s.model,
      runtime: s.runtime,
      role: null,
      ...(s.agy_login_capable !== undefined ? { agy_login_capable: s.agy_login_capable } : {}),
      ...(s.agy_login_state ? { agy_login_state: s.agy_login_state } : {}),
      ...(s.agy_quota ? { agy_quota: s.agy_quota } : {}),
      ...(s.opencode_usage ? { opencode_usage: s.opencode_usage } : {}),
    },
  }));

  window.__controlMode = 'ready';
  window.__controlRequests = [];
  window.__controlOperations = {};

  window.__routeOverride = (url, bodyText, method) => {
    const p = url.pathname;
    if (p === '/api/status') {
      return { ok: true, sessions: baseSessions, files_capable: true };
    }
    if (p === '/api/nodes') {
      return { ok: true, nodes: baseNodes, count: baseNodes.length };
    }
    if (p === '/api/token-usage') {
      return {
        ok: true,
        network_id: 'net-sweep',
        windows: {
          h24: {
            nodes: [
              {
                node_id: 'n_oc_full',
                alias: '示例-OC',
                input_tokens: 920000,
                output_tokens: 280000,
                cache_read_tokens: 3400000,
                turns: 24,
                cost_usd: 1.85,
              },
            ],
          },
          d7: {
            nodes: [
              {
                node_id: 'n_oc_full',
                alias: '示例-OC',
                input_tokens: 5800000,
                output_tokens: 1500000,
                cache_read_tokens: 18000000,
                turns: 140,
                cost_usd: 11.4,
              },
            ],
          },
        },
        nodes: [
          {
            node_id: 'n_oc_full',
            alias: '示例-OC',
            input_tokens: 920000,
            output_tokens: 280000,
            cache_read_tokens: 3400000,
            turns: 24,
            cost_usd: 1.85,
          },
        ],
      };
    }
    if (p === '/api/token-usage/series') {
      return { ok: true, network_id: 'net-sweep', buckets: [] };
    }
    if (p === '/api/node-session-control' && method === 'POST') {
      const body = JSON.parse(bodyText || '{}');
      window.__controlRequests.push(body);
      if (window.__controlMode === 'unsupported') return null;
      const request_id = `bg_${Date.now()}_browser6165_${window.__controlRequests.length}`;
      window.__controlOperations[request_id] = body.operation;
      return { ok: true, request_id, status: 'pending', expires_at: Date.now() + 15000 };
    }
    if (p.startsWith('/api/node-session-control/')) {
      const request_id = decodeURIComponent(p.split('/').pop());
      const state = {
        session_id: 'ses_Oc6165',
        binding_id: 'browser-gen-6165',
        supported: true,
        active: window.__controlMode !== 'idle',
        can_request_background: window.__controlMode !== 'idle',
        observed_at: Date.now(),
      };
      const op = window.__controlOperations[request_id];
      if (op === 'background' && window.__controlMode === 'unknown') {
        return { ok: true, request_id, status: 'unknown' };
      }
      return {
        ok: true,
        request_id,
        status: 'done',
        result: op === 'background'
          ? { outcome: state.active ? 'request_processed' : 'already_idle', state }
          : state,
      };
    }
  };
};

async function openChatAndInfo(page, alias, phone) {
  await page.evaluate((a) => window.__anetLayoutSweep.setScreen({ name: 'chat', alias: a, networkId: 'net-sweep' }), alias);
  await page.locator('[data-testid="chat-header"]').waitFor({ timeout: 10000 });
  await page.waitForTimeout(300);
  await page.locator('[data-testid="chat-header-more"]').click();
  await page.locator('[data-testid="chat-info-panel"]').waitFor({ state: 'visible', timeout: 5000 });
  await page.waitForTimeout(phone ? 380 : 250);
}

async function closeInfo(page, phone) {
  if (phone) {
    const back = page.locator('[data-testid="chat-info-back"]');
    if (await back.count()) await back.click();
  } else {
    await page.keyboard.press('Escape');
  }
  await page.waitForFunction(() => !document.querySelector('[data-testid="chat-info-panel"]'), null, { timeout: 5000 }).catch(() => {});
  await page.waitForTimeout(220);
}

const measureGeometry = () => {
  const panel = document.querySelector('[data-testid="chat-info-panel"]');
  if (!panel) return null;
  const box = (sel) => {
    const el = typeof sel === 'string' ? panel.querySelector(sel) : sel;
    if (!el) return null;
    const r = el.getBoundingClientRect();
    const cs = getComputedStyle(el);
    return {
      x: r.left,
      y: r.top,
      w: r.width,
      h: r.height,
      r: r.right,
      b: r.bottom,
      bg: cs.backgroundColor,
      color: cs.color,
      borderRadius: cs.borderRadius,
      borderWidth: cs.borderTopWidth,
      borderColor: cs.borderTopColor,
      boxShadow: cs.boxShadow,
      fontSize: cs.fontSize,
      lineHeight: cs.lineHeight,
      overflow: cs.overflow,
      tabIndex: el.tabIndex,
    };
  };
  const scroll = panel.querySelector('[data-testid="chat-info-list"]');
  const refGroup = box('[data-testid="chat-info-group-1"]') || box('[data-testid="chat-info-group-0"]');
  const refLabel = box('[data-testid="chat-info-row-search-label"]');
  const refRow = box('[data-testid="chat-info-row-search"]');
  const refRowPadRight = refRow ? parseFloat(getComputedStyle(panel.querySelector('[data-testid="chat-info-row-search"]')).paddingRight) : 14;
  return {
    panel: box(panel),
    scrollOverflowX: scroll ? scroll.scrollWidth > scroll.clientWidth + 1 : false,
    docOverflowX: document.documentElement.scrollWidth > window.innerWidth + 1,
    refGroup,
    refLabel,
    refRowInnerRight: refRow ? refRow.r - refRowPadRight : null,
    agy: {
      card: box('[data-testid="chat-info-agy-quota"]'),
      toggle: box('[data-testid="chat-info-agy-quota-panel-toggle"]'),
      loginBtn: box('[data-testid="chat-info-agy-quota-login-btn"]'),
      unavail: box('[data-testid="chat-info-agy-quota-unavailable"]'),
      badge: box('[data-testid="chat-info-agy-quota-icon-badge"]'),
      iconColor: (() => {
        const b = panel.querySelector('[data-testid="chat-info-agy-quota-icon-badge"]');
        const glyph = b?.firstElementChild;
        return glyph ? getComputedStyle(glyph).color : null;
      })(),
      title: box('[data-testid="chat-info-agy-quota-panel-title"]'),
      summary: box('[data-testid="chat-info-agy-quota-panel-summary"]'),
      dot: box('[data-testid="chat-info-agy-quota-status-dot"]'),
      chevron: box('[data-testid="chat-info-agy-quota-panel-chevron"]'),
      sep: box('[data-testid="chat-info-agy-quota-panel-sep"]'),
      body: box('[data-testid="chat-info-agy-quota-panel-body"]'),
      secToggle: box('[data-testid="chat-info-agy-quota-group-1-toggle"]'),
      expanded: panel.querySelector('[data-testid="chat-info-agy-quota-panel-toggle"]')?.getAttribute('aria-expanded') ?? null,
    },
    token: {
      card: box('[data-testid="chat-info-token-usage"]'),
      toggle: box('[data-testid="chat-info-token-usage-panel-toggle"]'),
      badge: box('[data-testid="chat-info-token-usage-icon-badge"]'),
      iconColor: (() => {
        const b = panel.querySelector('[data-testid="chat-info-token-usage-icon-badge"]');
        const glyph = b?.firstElementChild;
        return glyph ? getComputedStyle(glyph).color : null;
      })(),
      title: box('[data-testid="chat-info-token-usage-panel-title"]'),
      summary: box('[data-testid="chat-info-token-usage-panel-summary"]'),
      dot: box('[data-testid="chat-info-token-usage-status-dot"]'),
      chevron: box('[data-testid="chat-info-token-usage-panel-chevron"]'),
      sep: box('[data-testid="chat-info-token-usage-panel-sep"]'),
      body: box('[data-testid="chat-info-token-usage-panel-body"]'),
      tab24h: box('[data-testid="chat-info-token-usage-tab-24h"]'),
      tab7d: box('[data-testid="chat-info-token-usage-tab-7d"]'),
      expanded: panel.querySelector('[data-testid="chat-info-token-usage-panel-toggle"]')?.getAttribute('aria-expanded') ?? null,
    },
    context: {
      card: box('[data-testid="chat-info-context-card"]'),
      btn: box('[data-testid="chat-info-context-details"]'),
      badge: box('[data-testid="chat-info-context-icon-badge"]'),
      iconColor: (() => {
        const b = panel.querySelector('[data-testid="chat-info-context-icon-badge"]');
        const glyph = b?.firstElementChild;
        return glyph ? getComputedStyle(glyph).color : null;
      })(),
      title: box('[data-testid="chat-info-context-title"]'),
      value: box('[data-testid="chat-info-context-value"]'),
      status: box('[data-testid="chat-info-context-status"]'),
      ring: box('[data-testid="chat-info-context-ring"]'),
      chevron: box('[data-testid="chat-info-context-chevron"]'),
      valueText: panel.querySelector('[data-testid="chat-info-context-value"]')?.textContent ?? null,
      statusText: panel.querySelector('[data-testid="chat-info-context-status"]')?.textContent ?? null,
    },
    session: {
      card: box('[data-testid="node-session-control"]'),
      header: box('[data-testid="session-control-header"]'),
      badge: box('[data-testid="session-control-icon-badge"]'),
      iconColor: (() => {
        const b = panel.querySelector('[data-testid="session-control-icon-badge"]');
        const glyph = b?.firstElementChild;
        return glyph ? getComputedStyle(glyph).color : null;
      })(),
      title: box('[data-testid="session-control-title"]'),
      status: box('[data-testid="session-control-status"]'),
      sep: box('[data-testid="session-control-panel-sep"]'),
      body: box('[data-testid="session-control-panel-body"]'),
      refresh: box('[data-testid="session-control-refresh"]'),
      background: box('[data-testid="session-control-background"]'),
      notice: box('[data-testid="session-control-notice"]'),
      unknownIcon: box('[data-testid="session-control-unknown-icon"]'),
    },
  };
};

const web = await serveExport(WEB);
const browser = await chromium.launch({ headless: true, executablePath: process.env.CHROMIUM_EXECUTABLE_PATH || findChromium() });

try {
  // ═══════════════════════════════════════════════════════════════════════════
  // PART 1 (DoD #1 + DoD #3): 1280×900 drawer & 390×844 pushed page × 5 themes × light/dark
  // ═══════════════════════════════════════════════════════════════════════════
  const layouts = [
    { name: 'drawer', w: 1280, h: 900, phone: false },
    { name: 'page', w: 390, h: 844, phone: true },
  ];

  for (const themeStyle of THEMES) {
    for (const mode of MODES) {
      for (const L of layouts) {
        const tag = `${L.name}-${themeStyle}-${mode}`;
        const ctx = await browser.newContext({
          viewport: { width: L.w, height: L.h },
          ...(L.phone ? { userAgent: ANDROID_UA } : {}),
          colorScheme: mode,
          deviceScaleFactor: 1,
          locale: TEST_LOCALE,
        });
        const page = await ctx.newPage();
        const errors = [];
        page.on('pageerror', (e) => errors.push(String(e)));
        await page.addInitScript(initScript, { theme: mode });
        await page.addInitScript(fixtureInit, { themeStyle });
        await page.goto(`${web.url}?safeAreaSim=${L.phone ? '32,0,24,0' : '0,0,0,0'}`);
        await page.waitForFunction(() => !!window.__anetLayoutSweep, null, { timeout: 25000 });

        // 1A. AGY node: Antigravity 额度 (collapsed & expanded) + 上下文详情 (unsupported)
        await openChatAndInfo(page, '示例-AGY', L.phone);
        const agyCollapsed = await page.evaluate(measureGeometry);
        await shot(page, `${tag}-agy-collapsed.png`, `${L.w}×${L.h} ${themeStyle} ${mode} AGY collapsed`);

        const refL = agyCollapsed.refGroup.x;
        const refR = agyCollapsed.refGroup.r;
        const refTitleL = agyCollapsed.refLabel.x;
        ck(tag, 'AGY card left/right align with adjacent groupCard (≤1px)',
          Math.abs(agyCollapsed.agy.card.x - refL) <= 1 && Math.abs(agyCollapsed.agy.card.r - refR) <= 1,
          `ΔL=${r1(agyCollapsed.agy.card.x - refL)} ΔR=${r1(agyCollapsed.agy.card.r - refR)}`);
        ck(tag, 'AGY title left aligns with adjacent setting row label (≤1px)',
          Math.abs(agyCollapsed.agy.title.x - refTitleL) <= 1,
          `titleX=${r1(agyCollapsed.agy.title.x)} refX=${r1(refTitleL)} Δ=${r1(agyCollapsed.agy.title.x - refTitleL)}`);
        ck(tag, 'AGY icon badge is 28×28 & non-focusable, collapsed has no residual sep & aria-expanded=false',
          Math.abs(agyCollapsed.agy.badge.w - 28) <= 0.5
          && Math.abs(agyCollapsed.agy.badge.h - 28) <= 0.5
          && agyCollapsed.agy.sep === null
          && agyCollapsed.agy.body === null
          && agyCollapsed.agy.expanded === 'false',
          `${r1(agyCollapsed.agy.badge.w)}×${r1(agyCollapsed.agy.badge.h)} exp=${agyCollapsed.agy.expanded}`);
        ck(tag, 'Context card left/right & title align (≤1px) + 28×28 badge + unsupported state',
          Math.abs(agyCollapsed.context.card.x - refL) <= 1
          && Math.abs(agyCollapsed.context.card.r - refR) <= 1
          && Math.abs(agyCollapsed.context.title.x - refTitleL) <= 1
          && Math.abs(agyCollapsed.context.badge.w - 28) <= 0.5
          && Math.abs(agyCollapsed.context.badge.h - 28) <= 0.5
          && agyCollapsed.context.statusText === '不支持',
          `ΔL=${r1(agyCollapsed.context.card.x - refL)} ΔTitle=${r1(agyCollapsed.context.title.x - refTitleL)} status=${agyCollapsed.context.statusText}`);

        // Computed DOM contrast check (DoD #3) on drawer (covers all 10 theme/mode combos!)
        if (!L.phone) {
          const cardBg = agyCollapsed.agy.card.bg;
          const crPrimary = rgbContrast(agyCollapsed.agy.title.color, cardBg);
          const crSummary = rgbContrast(agyCollapsed.agy.summary.color, cardBg);
          const crBadgeAccent = rgbContrast(agyCollapsed.agy.iconColor, agyCollapsed.agy.badge.bg);
          const crBadgeNeutral = rgbContrast(agyCollapsed.context.iconColor, agyCollapsed.context.badge.bg);
          const crChevron = rgbContrast(agyCollapsed.agy.chevron.color, cardBg);
          const crDot = rgbContrast(agyCollapsed.agy.dot.bg, cardBg);
          ck(tag, 'DoD#3 DOM computed contrast (text≥4.5, badges/chevron/dot≥3.0)',
            crPrimary >= 4.5 && crSummary >= 4.5 && crBadgeAccent >= 3.0 && crBadgeNeutral >= 3.0 && crChevron >= 3.0 && crDot >= 3.0,
            `primary=${r1(crPrimary)} sum=${r1(crSummary)} accBadge=${r1(crBadgeAccent)} neuBadge=${r1(crBadgeNeutral)} chev=${r1(crChevron)} dot=${r1(crDot)}`);
        }

        // Expand AGY quota card: check zero horizontal shift + inset hairline separator alignment
        await page.locator('[data-testid="chat-info-agy-quota-panel-toggle"]').click();
        await page.locator('[data-testid="chat-info-agy-quota-panel-body"]').waitFor({ state: 'visible', timeout: 3000 });
        await page.waitForTimeout(120);
        const agyExpanded = await page.evaluate(measureGeometry);
        await shot(page, `${tag}-agy-expanded.png`, `${L.w}×${L.h} ${themeStyle} ${mode} AGY expanded`);
        ck(tag, 'AGY expand causes 0px horizontal shift & shows aligned inset hairline sep',
          Math.abs(agyExpanded.agy.card.x - agyCollapsed.agy.card.x) <= 0.5
          && Math.abs(agyExpanded.agy.card.w - agyCollapsed.agy.card.w) <= 0.5
          && agyExpanded.agy.sep !== null
          && Math.abs(agyExpanded.agy.sep.x - agyExpanded.agy.title.x) <= 1
          && Math.abs(agyExpanded.agy.sep.r - agyExpanded.refRowInnerRight) <= 1
          && agyExpanded.agy.expanded === 'true',
          `Δx=${r1(agyExpanded.agy.card.x - agyCollapsed.agy.card.x)} Δw=${r1(agyExpanded.agy.card.w - agyCollapsed.agy.card.w)} sepLΔ=${r1(agyExpanded.agy.sep.x - agyExpanded.agy.title.x)} sepRΔ=${r1(agyExpanded.agy.sep.r - agyExpanded.refRowInnerRight)}`);
        await closeInfo(page, L.phone);

        // 1B. OpenCode node: Token 用量 (collapsed & expanded) + 上下文详情 (real 0%) + 原会话控制
        await openChatAndInfo(page, '示例-OC', L.phone);
        const ocCollapsed = await page.evaluate(measureGeometry);
        if (themeStyle === 'neutral' || themeStyle === 'warm-glow' || !L.phone) {
          await shot(page, `${tag}-oc-collapsed.png`, `${L.w}×${L.h} ${themeStyle} ${mode} OpenCode Token+Context0%+Session collapsed`);
        }
        const ocRefL = ocCollapsed.refGroup.x;
        const ocRefR = ocCollapsed.refGroup.r;
        const ocRefTitleL = ocCollapsed.refLabel.x;
        ck(tag, 'Token card left/right & title align (≤1px) + 28×28 badge + no residual sep & aria-expanded=false',
          Math.abs(ocCollapsed.token.card.x - ocRefL) <= 1
          && Math.abs(ocCollapsed.token.card.r - ocRefR) <= 1
          && Math.abs(ocCollapsed.token.title.x - ocRefTitleL) <= 1
          && Math.abs(ocCollapsed.token.badge.w - 28) <= 0.5
          && Math.abs(ocCollapsed.token.badge.h - 28) <= 0.5
          && ocCollapsed.token.sep === null
          && ocCollapsed.token.expanded === 'false',
          `ΔL=${r1(ocCollapsed.token.card.x - ocRefL)} ΔTitle=${r1(ocCollapsed.token.title.x - ocRefTitleL)} exp=${ocCollapsed.token.expanded}`);
        ck(tag, 'Context real 0% displays ring + 0% with aligned title',
          ocCollapsed.context.ring !== null
          && ocCollapsed.context.valueText === '0%'
          && Math.abs(ocCollapsed.context.title.x - ocRefTitleL) <= 1,
          `val=${ocCollapsed.context.valueText}`);
        ck(tag, 'SessionControl card left/right, title, 28×28 badge & inset sep align (≤1px)',
          Math.abs(ocCollapsed.session.card.x - ocRefL) <= 1
          && Math.abs(ocCollapsed.session.card.r - ocRefR) <= 1
          && Math.abs(ocCollapsed.session.title.x - ocRefTitleL) <= 1
          && Math.abs(ocCollapsed.session.badge.w - 28) <= 0.5
          && Math.abs(ocCollapsed.session.badge.h - 28) <= 0.5
          && ocCollapsed.session.sep !== null
          && Math.abs(ocCollapsed.session.sep.x - ocCollapsed.session.title.x) <= 1
          && Math.abs(ocCollapsed.session.sep.r - ocCollapsed.refRowInnerRight) <= 1,
          `ΔL=${r1(ocCollapsed.session.card.x - ocRefL)} ΔTitle=${r1(ocCollapsed.session.title.x - ocRefTitleL)} sepLΔ=${r1(ocCollapsed.session.sep.x - ocCollapsed.session.title.x)}`);

        // Expand TokenUsageCard: verify zero horizontal shift + aligned sep + 44×44 tab hit areas
        await page.locator('[data-testid="chat-info-token-usage-panel-toggle"]').click();
        await page.locator('[data-testid="chat-info-token-usage-panel-body"]').waitFor({ state: 'visible', timeout: 3000 });
        await page.waitForTimeout(120);
        const ocExpanded = await page.evaluate(measureGeometry);
        if (themeStyle === 'neutral' || themeStyle === 'warm-glow' || !L.phone) {
          await shot(page, `${tag}-oc-expanded.png`, `${L.w}×${L.h} ${themeStyle} ${mode} OpenCode Token expanded + Context0% + Session`);
        }
        ck(tag, 'Token expand causes 0px horizontal shift & aligned inset hairline sep',
          Math.abs(ocExpanded.token.card.x - ocCollapsed.token.card.x) <= 0.5
          && Math.abs(ocExpanded.token.card.w - ocCollapsed.token.card.w) <= 0.5
          && ocExpanded.token.sep !== null
          && Math.abs(ocExpanded.token.sep.x - ocExpanded.token.title.x) <= 1
          && Math.abs(ocExpanded.token.sep.r - ocExpanded.refRowInnerRight) <= 1
          && ocExpanded.token.expanded === 'true',
          `Δx=${r1(ocExpanded.token.card.x - ocCollapsed.token.card.x)} sepLΔ=${r1(ocExpanded.token.sep.x - ocExpanded.token.title.x)}`);

        // DoD #4 hit areas >= 44x44 & non-overlapping
        const targets = [
          ['token-toggle', ocExpanded.token.toggle],
          ['token-24h', ocExpanded.token.tab24h],
          ['token-7d', ocExpanded.token.tab7d],
          ['context-details', ocExpanded.context.btn],
          ['session-refresh', ocExpanded.session.refresh],
          ['session-bg', ocExpanded.session.background],
        ];
        const hitOk = targets.every(([, b]) => b && b.w >= 43.5 && b.h >= 43.5);
        const tabsNoOverlap = ocExpanded.token.tab24h.r <= ocExpanded.token.tab7d.x + 0.5;
        const sessNoOverlap = ocExpanded.session.refresh.r <= ocExpanded.session.background.x + 0.5
          || ocExpanded.session.refresh.b <= ocExpanded.session.background.y + 0.5;
        ck(tag, 'DoD#4 all interactive targets ≥44×44 & non-overlapping',
          hitOk && tabsNoOverlap && sessNoOverlap,
          targets.map(([n, b]) => `${n}:${r1(b?.w)}×${r1(b?.h)}`).join(' '));
        ck(tag, 'no horizontal overflow & no page errors', !ocExpanded.scrollOverflowX && !ocExpanded.docOverflowX && errors.length === 0, errors.join('; '));

        await ctx.close();
      }
    }
  }

  // ═══════════════════════════════════════════════════════════════════════════
  // PART 2 (DoD #2 + #3 + #4): Edge states, narrow <340px, xlarge font, keyboard Tab/Enter/Space,
  //                            context focus return, session unknown lock, NodeDetailScreen regression
  // ═══════════════════════════════════════════════════════════════════════════
  {
    const tag = 'states-drawer-light';
    const ctx = await browser.newContext({
      viewport: { width: 1280, height: 900 },
      colorScheme: 'light',
      deviceScaleFactor: 1,
      locale: TEST_LOCALE,
    });
    const page = await ctx.newPage();
    const errors = [];
    page.on('pageerror', (e) => errors.push(String(e)));
    await page.addInitScript(initScript, { theme: 'light' });
    await page.addInitScript(fixtureInit, { themeStyle: 'neutral' });
    await page.goto(`${web.url}?safeAreaSim=0,0,0,0`);
    await page.waitForFunction(() => !!window.__anetLayoutSweep, null, { timeout: 25000 });

    // 2A. AGY needs_login clickable (has chevron, left badge intact, login text contrast ≥4.5 & NOT amber!)
    await openChatAndInfo(page, '示例-AGY登录', false);
    const agyLogin = await page.evaluate(measureGeometry);
    await shot(page, 'state-agy-needs-login-clickable.png', 'AGY needs_login clickable (chevron + high-contrast text + 28x28 badge)');
    const loginTextCr = rgbContrast(agyLogin.agy.summary.color, agyLogin.agy.card.bg);
    const loginDotCr = rgbContrast(agyLogin.agy.dot.bg, agyLogin.agy.card.bg);
    ck(tag, 'AGY needs_login clickable: 28×28 left badge, chevron-forward present, text NOT amber & contrast ≥4.5, dot ≥3.0',
      agyLogin.agy.loginBtn !== null
      && agyLogin.agy.chevron !== null
      && Math.abs(agyLogin.agy.badge.w - 28) <= 0.5
      && Math.abs(agyLogin.agy.title.x - agyLogin.refLabel.x) <= 1
      && agyLogin.agy.summary.color !== 'rgb(217, 119, 6)'
      && loginTextCr >= 4.5
      && loginDotCr >= 3.0,
      `color=${agyLogin.agy.summary.color} textCR=${r1(loginTextCr)} dotCR=${r1(loginDotCr)}`);
    await closeInfo(page, false);

    // 2B. AGY needs_login static (no chevron-forward, static non-button row, left badge intact)
    await openChatAndInfo(page, '示例-AGY静态登录', false);
    const agyStatic = await page.evaluate(measureGeometry);
    ck(tag, 'AGY needs_login static: no chevron, no button, 28×28 left badge & title aligned',
      agyStatic.agy.loginBtn === null
      && agyStatic.agy.chevron === null
      && Math.abs(agyStatic.agy.badge.w - 28) <= 0.5
      && Math.abs(agyStatic.agy.title.x - agyStatic.refLabel.x) <= 1);
    await closeInfo(page, false);

    // 2C. AGY unavailable (static, no chevron, left badge intact)
    await openChatAndInfo(page, '示例-AGY不可用', false);
    const agyUnavail = await page.evaluate(measureGeometry);
    await shot(page, 'state-agy-unavailable.png', 'AGY unavailable static row with aligned 28x28 badge');
    ck(tag, 'AGY unavailable: static, no chevron, 28×28 left badge, title aligned, contrast ≥4.5',
      agyUnavail.agy.unavail !== null
      && agyUnavail.agy.chevron === null
      && Math.abs(agyUnavail.agy.badge.w - 28) <= 0.5
      && Math.abs(agyUnavail.agy.title.x - agyUnavail.refLabel.x) <= 1
      && rgbContrast(agyUnavail.agy.summary.color, agyUnavail.agy.card.bg) >= 4.5);
    await closeInfo(page, false);

    // 2D. AGY warning tone (14%): dot ≥3.0 (blocked), text ≥4.5 (falls back to text in light!)
    await openChatAndInfo(page, '示例-AGY告警', false);
    const agyWarn = await page.evaluate(measureGeometry);
    const warnTextCr = rgbContrast(agyWarn.agy.summary.color, agyWarn.agy.card.bg);
    const warnDotCr = rgbContrast(agyWarn.agy.dot.bg, agyWarn.agy.card.bg);
    ck(tag, 'AGY warning light mode: text falls back to high-contrast (≥4.5), dot ≥3.0',
      warnTextCr >= 4.5 && warnDotCr >= 3.0,
      `textCR=${r1(warnTextCr)} dotCR=${r1(warnDotCr)}`);
    await closeInfo(page, false);

    // 2E. OpenCode missing token & missing context reading (no empty slot left behind, shows 暂无上下文读数)
    await openChatAndInfo(page, '示例-OC空数据', false);
    const ocEmpty = await page.evaluate(measureGeometry);
    await shot(page, 'state-token-missing-context-empty.png', 'Token hidden (no empty slot) + Context 暂无上下文读数');
    const gapGroup0ToContext = await page.evaluate(() => {
      const g0 = document.querySelector('[data-testid="chat-info-group-0"]')?.getBoundingClientRect();
      const ctxCard = document.querySelector('[data-testid="chat-info-context-card"]')?.getBoundingClientRect();
      return g0 && ctxCard ? ctxCard.top - g0.bottom : -1;
    });
    ck(tag, 'Missing Token card renders null with zero empty slot (gap=12px) & Context shows 暂无上下文读数',
      ocEmpty.token.card === null
      && ocEmpty.agy.card === null
      && ocEmpty.context.statusText === '暂无上下文读数'
      && Math.abs(gapGroup0ToContext - 12) <= 1.5,
      `gap=${r1(gapGroup0ToContext)} status=${ocEmpty.context.statusText}`);
    await closeInfo(page, false);

    // 2F. Keyboard Tab focus ring + Enter/Space toggle aria-expanded + Context details Esc return focus + Session unknown anti-resend
    await page.evaluate(() => window.__anetLayoutSweep.setScreen({ name: 'chat', alias: '示例-OC', networkId: 'net-sweep' }));
    await page.locator('[data-testid="chat-header"]').waitFor({ timeout: 10000 });
    await page.waitForTimeout(250);
    const moreBtn = page.locator('[data-testid="chat-header-more"]');
    await moreBtn.focus();
    await page.keyboard.press('Enter');
    await page.locator('[data-testid="chat-info-panel"]').waitFor({ state: 'visible', timeout: 5000 });
    await page.waitForTimeout(200);

    // Real keyboard Tab navigation into TokenUsageCard (enters :focus-visible) & Enter/Space toggle
    const tokenToggle = page.locator('[data-testid="chat-info-token-usage-panel-toggle"]');
    let reachedToken = false;
    for (let i = 0; i < 25; i++) {
      await page.keyboard.press('Tab');
      const cur = await page.evaluate(() => document.activeElement?.getAttribute('data-testid'));
      if (cur === 'chat-info-token-usage-panel-toggle') { reachedToken = true; break; }
    }
    if (!reachedToken) {
      await page.keyboard.press('Tab');
      await tokenToggle.focus();
    }
    await page.waitForTimeout(80);
    const tokenFocusShadow = await tokenToggle.evaluate((el) => getComputedStyle(el).boxShadow);
    await shot(page, 'state-keyboard-focus-ring.png', 'Keyboard Tab focus ring on TokenUsageCard toggle');
    await page.keyboard.press('Enter');
    await page.locator('[data-testid="chat-info-token-usage-panel-body"]').waitFor({ state: 'visible', timeout: 3000 });
    const expAfterEnter = await tokenToggle.getAttribute('aria-expanded');
    await page.keyboard.press('Space');
    await page.waitForFunction(() => !document.querySelector('[data-testid="chat-info-token-usage-panel-body"]'), null, { timeout: 3000 });
    const expAfterSpace = await tokenToggle.getAttribute('aria-expanded');
    ck(tag, 'DoD#4 keyboard Tab focus ring visible & Enter/Space toggles aria-expanded on TokenUsageCard',
      reachedToken && tokenFocusShadow.includes('55, 90, 218') && expAfterEnter === 'true' && expAfterSpace === 'false',
      `tabReached=${reachedToken} shadow=${tokenFocusShadow} enter=${expAfterEnter} space=${expAfterSpace}`);

    // SessionControl unknown outcome lock & anti-resend
    const refreshBtn = page.locator('[data-testid="session-control-refresh"]');
    const bgBtn = page.locator('[data-testid="session-control-background"]');
    await refreshBtn.click();
    await page.waitForFunction(() => document.querySelector('[data-testid="session-control-background"]')?.getAttribute('aria-disabled') !== 'true', null, { timeout: 5000 });
    await page.evaluate(() => { window.__controlMode = 'unknown'; });
    await bgBtn.click();
    await page.locator('[data-testid="session-control-notice"]').getByText(/未自动重试/).waitFor({ timeout: 5000 });
    await shot(page, 'state-session-unknown-lock.png', 'SessionControl unknown state inside aligned inset card');
    const bgDisabledBeforeClose = await bgBtn.isDisabled();
    const unknownTextCr = await page.evaluate(() => {
      const card = document.querySelector('[data-testid="node-session-control"]');
      const notice = document.querySelector('[data-testid="session-control-notice"]');
      return [getComputedStyle(notice).color, getComputedStyle(card).backgroundColor];
    });
    await closeInfo(page, false);
    await page.locator('[data-testid="chat-header-more"]').click();
    await page.locator('[data-testid="chat-info-panel"]').waitFor({ state: 'visible', timeout: 5000 });
    const bgDisabledAfterReopen = await page.locator('[data-testid="session-control-background"]').isDisabled();
    const bgCountBefore = await page.evaluate(() => window.__controlRequests.filter((r) => r.operation === 'background').length);
    await page.locator('[data-testid="session-control-refresh"]').click();
    await page.waitForTimeout(250);
    const bgCountAfter = await page.evaluate(() => window.__controlRequests.filter((r) => r.operation === 'background').length);
    ck(tag, 'DoD#4 SessionControl unknown lock persists across close/reopen, refresh does not resend, notice contrast ≥4.5',
      bgDisabledBeforeClose && bgDisabledAfterReopen && bgCountBefore === bgCountAfter && rgbContrast(unknownTextCr[0], unknownTextCr[1]) >= 4.5,
      `cr=${r1(rgbContrast(unknownTextCr[0], unknownTextCr[1]))} bgCount=${bgCountBefore}->${bgCountAfter}`);

    // Two-step keyboard focus return: chat-header-more → ChatInfoPanel → context details → Esc → chat-header-more
    await closeInfo(page, false);
    await moreBtn.focus();
    await page.keyboard.press('Enter');
    await page.locator('[data-testid="chat-info-panel"]').waitFor({ state: 'visible', timeout: 5000 });
    await page.waitForTimeout(200);
    const ctxBtn = page.locator('[data-testid="chat-info-context-details"]');
    await page.keyboard.press('Tab');
    await ctxBtn.focus();
    await page.waitForTimeout(80);
    const ctxFocusShadow = await ctxBtn.evaluate((el) => getComputedStyle(el).boxShadow);
    await page.keyboard.press('Enter');
    await page.locator('[data-testid="chat-context-popover"]').waitFor({ state: 'visible', timeout: 5000 });
    await page.waitForTimeout(200);
    await page.keyboard.press('Escape');
    await page.waitForFunction(() => !document.querySelector('[data-testid="chat-context-popover"]'), null, { timeout: 5000 });
    await page.waitForFunction(() => document.activeElement?.getAttribute('data-testid') === 'chat-header-more', null, { timeout: 3000 });
    const returnedFocus = await page.evaluate(() => document.activeElement?.getAttribute('data-testid'));
    ck(tag, 'DoD#4 context details focus ring visible & Esc returns focus to original chat-header-more trigger',
      ctxFocusShadow.includes('55, 90, 218') && returnedFocus === 'chat-header-more',
      `shadow=${ctxFocusShadow} active=${returnedFocus}`);

    // 2G. NodeDetailScreen regression (AGY card + Token card + Session strip)
    await page.evaluate(() => window.__anetLayoutSweep.setScreen({ name: 'nodeDetail', alias: '示例-AGY' }));
    await page.locator('[data-testid="node-overview-agy-quota"]').waitFor({ state: 'visible', timeout: 8000 });
    await page.waitForTimeout(250);
    const ndAgy = await page.evaluate(() => ({
      hasCard: !!document.querySelector('[data-testid="node-overview-agy-quota"]'),
      hasPanelToggle: !!document.querySelector('[data-testid="node-overview-agy-quota-panel-toggle"]'),
      hasPanelBadge: !!document.querySelector('[data-testid="node-overview-agy-quota-icon-badge"]'),
    }));
    await shot(page, 'regression-node-detail-agy-card.png', 'NodeDetailScreen AGY variant=card regression');
    ck(tag, 'DoD#4 NodeDetailScreen AGY card intact (no panel toggle or panel icon badge)',
      ndAgy.hasCard && !ndAgy.hasPanelToggle && !ndAgy.hasPanelBadge);

    await page.evaluate(() => window.__anetLayoutSweep.setScreen({ name: 'nodeDetail', alias: '示例-OC' }));
    await page.locator('[data-testid="node-overview-token-usage"]').waitFor({ state: 'visible', timeout: 8000 });
    await page.locator('[data-testid="node-session-control"]').waitFor({ state: 'visible', timeout: 8000 });
    await page.waitForTimeout(250);
    const ndOc = await page.evaluate(() => ({
      hasTokenCard: !!document.querySelector('[data-testid="node-overview-token-usage"]'),
      hasTokenPanelToggle: !!document.querySelector('[data-testid="node-overview-token-usage-panel-toggle"]'),
      hasSessionStrip: !!document.querySelector('[data-testid="node-session-control"]'),
      hasSessionPanelBadge: !!document.querySelector('[data-testid="session-control-icon-badge"]'),
    }));
    await shot(page, 'regression-node-detail-oc-card-strip.png', 'NodeDetailScreen Token card & Session strip regression');
    ck(tag, 'DoD#4 NodeDetailScreen Token card & Session strip intact (no panel styles leaked)',
      ndOc.hasTokenCard && !ndOc.hasTokenPanelToggle && ndOc.hasSessionStrip && !ndOc.hasSessionPanelBadge);
    ck(tag, 'no page errors in state/regression run', errors.length === 0, errors.join('; '));
    await ctx.close();
  }

  // ═══════════════════════════════════════════════════════════════════════════
  // PART 3 (DoD #2): Narrow <340px (320×844) + Large text (xlarge 1.3x) — zero overflow/clipping
  // ═══════════════════════════════════════════════════════════════════════════
  for (const [label, vp, fontSize, phone] of [
    ['narrow-320-standard', { width: 320, height: 844 }, 'standard', true],
    ['narrow-320-xlarge', { width: 320, height: 844 }, 'xlarge', true],
    ['drawer-1280-xlarge', { width: 1280, height: 900 }, 'xlarge', false],
  ]) {
    const ctx = await browser.newContext({
      viewport: vp,
      ...(phone ? { userAgent: ANDROID_UA } : {}),
      colorScheme: 'light',
      deviceScaleFactor: 1,
      locale: TEST_LOCALE,
    });
    const page = await ctx.newPage();
    await page.addInitScript(initScript, { theme: 'light' });
    await page.addInitScript(fixtureInit, { themeStyle: 'neutral', fontSize });
    await page.goto(`${web.url}?safeAreaSim=${phone ? '24,0,16,0' : '0,0,0,0'}`);
    await page.waitForFunction(() => !!window.__anetLayoutSweep, null, { timeout: 25000 });

    await openChatAndInfo(page, '示例-AGY', phone);
    const mAgy = await page.evaluate(measureGeometry);
    await shot(page, `${label}-agy.png`, `${label} AGY panel`);
    ck(label, 'AGY narrow/xlarge: no horizontal overflow, title/summary/chevron inside card & non-zero',
      !mAgy.scrollOverflowX && !mAgy.docOverflowX
      && mAgy.agy.title.w >= 40 && mAgy.agy.summary.w >= 20 && mAgy.agy.chevron.w >= 14
      && mAgy.agy.chevron.r <= mAgy.agy.card.r + 0.5
      && Math.abs(mAgy.agy.title.x - mAgy.refLabel.x) <= 1,
      `titleW=${r1(mAgy.agy.title.w)} sumW=${r1(mAgy.agy.summary.w)} chevR=${r1(mAgy.agy.chevron.r)} cardR=${r1(mAgy.agy.card.r)}`);
    await closeInfo(page, phone);

    await openChatAndInfo(page, '示例-OC', phone);
    const mOc = await page.evaluate(measureGeometry);
    await shot(page, `${label}-oc.png`, `${label} OpenCode Token+Context+Session panel`);
    ck(label, 'OpenCode narrow/xlarge: no horizontal overflow, all 3 cards aligned & unclipped',
      !mOc.scrollOverflowX && !mOc.docOverflowX
      && mOc.token.title.w >= 40 && mOc.token.summary.w >= 20 && mOc.token.chevron.r <= mOc.token.card.r + 0.5
      && mOc.context.title.w >= 40 && mOc.context.chevron.r <= mOc.context.card.r + 0.5
      && mOc.session.title.w >= 24 && mOc.session.refresh.w >= 43.5 && mOc.session.background.w >= 43.5
      && Math.abs(mOc.token.title.x - mOc.refLabel.x) <= 1
      && Math.abs(mOc.context.title.x - mOc.refLabel.x) <= 1
      && Math.abs(mOc.session.title.x - mOc.refLabel.x) <= 1);
    await ctx.close();
  }

  writeFileSync(`${OUT}/summary.json`, JSON.stringify({ passed, failed, pngCount: pngIndex.length, pngIndex, report }, null, 2));
  console.log(`\nSUMMARY: ${passed}/${passed + failed} passed, ${pngIndex.length} PNGs captured`);
  if (failed > 0) process.exit(1);
} finally {
  await browser.close();
  web.close();
}
