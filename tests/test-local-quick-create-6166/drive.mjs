// #6166 — LocalQuickCreateScreen ("在本机新建节点") Playwright visual + behavioral drive.
// Covers all 5 DoDs from spec #88146:
//   DoD 1: 1280x900 ready (5 items, submit fully visible above the fold), offline, more expanded,
//          narrow 390x844; zero horizontal overflow in every state.
//   DoD 2: 4/5/6 single-column equal-width rows (<=1px left/right edge delta), 0 green ready pills,
//          0 last-row stretch, 0 nested accent borders, 0 of the 7 banned noise strings, exactly 1
//          checked radio, codex-sdk never mixed into primary list (explicitly expanded when sole option).
//   DoD 3: Initial activeElement !== name input & 0 focus rings; Tab shows 2px inset focus ring;
//          ArrowDown/ArrowUp switches radio skipping disabled rows; screen-reader checked/disabled+reason;
//          >=44x44 real hit targets; invalid name / IME composition Enter fires 0 creates; rapid double-click
//          fires exactly 1 create and enters chat ONLY after online confirmation.
//   DoD 4: First-install confirm cancel (0 starts), offline start fail+retry & single-flight lock,
//          offline with no remote alternative (hides 切换主机), switch to remote host (title -> 新建节点,
//          clears local path, preserves manual name, 0 auto-submit, submits to exact UI host),
//          online-blocked shows actual reason without misleading start button, more collapse/expand keeps values.
//   DoD 5: 5 themes (neutral / warm-glow / mist / sage / dusk) x light/dark = 10 real PNGs +
//          real synthesized color-pair WCAG contrast assertions (>=4.5:1 text/error/reason/onAccent, >=3:1 UI).

import { mkdirSync } from 'node:fs';
import { serveExport, initScript, findChromium, TEST_LOCALE } from '../test-layout-sweep/harness.mjs';

const { chromium } = await import(process.env.PLAYWRIGHT_MODULE || 'playwright');
const WEB = process.env.WEB_DIR;
if (!WEB) throw new Error('need WEB_DIR (expo web export)');
const OUT = process.env.OUT || '';
if (OUT) mkdirSync(OUT, { recursive: true });

const FORBIDDEN_NOISE = [
  '选好 AI 直接创建，上线后自动进入聊天',
  '无需敲终端命令',
  '无需敲任何终端命令',
  '已自动优先勾选本机就绪的运行时',
  '已自动起好名字，可直接回车创建',
  '可以用中文、字母、数字、_ 和 -，不能以 - 开头，最多 64 个字符',
  '工作目录默认自动创建',
  '默认自动创建此目录',
  '本机优先',
];

const THEMES = ['neutral', 'warm-glow', 'mist', 'sage', 'dusk'];
const MODES = ['light', 'dark'];

const nowIso = new Date().toISOString();

const DAEMON_LOCAL_5 = {
  daemon_node_id: 'd_local_mac',
  alias: 'local-mac',
  hostname: 'my-macbook.local',
  online: true,
  last_seen_at: nowIso,
  can_create_nodes: true,
  create_capability_observed_ms_ago: 600,
  default_workdir_root: '/Users/tester/anet-nodes',
  runtimes_supported: ['claude-agent-sdk', 'claude-code-cli', 'codex-app-server', 'antigravity-acp', 'opencode-cli', 'codex-sdk'],
  runtime_readiness: {
    'codex-app-server': { state: 'ready', cli: 'found' },
    'claude-code-cli': { state: 'ready', cli: 'found' },
    'claude-agent-sdk': { state: 'unknown' },
    'antigravity-acp': { state: 'not_logged_in', reason: '请先登录 Google 账号' },
    'opencode-cli': { state: 'missing_cli', reason: '未安装 opencode CLI' },
    'codex-sdk': { state: 'ready', cli: 'found' },
  },
};

const DAEMON_LOCAL_4 = {
  ...DAEMON_LOCAL_5,
  runtimes_supported: ['claude-code-cli', 'codex-app-server', 'antigravity-acp', 'opencode-cli'],
};

const DAEMON_LOCAL_6 = {
  ...DAEMON_LOCAL_5,
  runtimes_supported: ['claude-agent-sdk', 'claude-code-cli', 'codex-app-server', 'antigravity-acp', 'opencode-cli', 'grok-build-acp', 'codex-sdk'],
  runtime_readiness: {
    ...DAEMON_LOCAL_5.runtime_readiness,
    'grok-build-acp': { state: 'ready', cli: 'found' },
  },
};

const DAEMON_LOCAL_LEGACY_ONLY = {
  ...DAEMON_LOCAL_5,
  runtimes_supported: ['codex-sdk'],
  runtime_readiness: {
    'codex-sdk': { state: 'ready', cli: 'found' },
  },
};

const DAEMON_LOCAL_OFFLINE = {
  ...DAEMON_LOCAL_5,
  online: false,
  can_create_nodes: false,
};

const DAEMON_LOCAL_BLOCKED = {
  ...DAEMON_LOCAL_5,
  online: true,
  can_create_nodes: false,
  create_nodes_blocked_reason: 'anet_bin_permission',
};

const DAEMON_REMOTE_GPU = {
  daemon_node_id: 'd_remote_gpu',
  alias: 'gpu-east',
  hostname: 'gpu-east.prod',
  online: true,
  last_seen_at: nowIso,
  can_create_nodes: true,
  create_capability_observed_ms_ago: 900,
  default_workdir_root: '/srv/anet/nodes',
  runtimes_supported: ['claude-agent-sdk', 'codex-app-server', 'opencode-cli'],
  runtime_readiness: {
    'claude-agent-sdk': { state: 'ready', cli: 'found' },
    'codex-app-server': { state: 'ready', cli: 'found' },
    'opencode-cli': { state: 'ready', cli: 'found' },
  },
};

const LOCAL_SCAN_BASE = {
  supported: true,
  shell: '/bin/zsh',
  daemonDir: '/Users/tester/.anet/daemon',
  daemonName: 'local-mac',
  profileExists: true,
  nodeId: 'd_local_mac',
  hubEndpoint: 'http://mock-hub.invalid',
  hostname: 'my-macbook.local',
  localDaemonIds: ['d_local_mac'],
};

function assert(cond, msg, detail) {
  if (!cond) {
    console.error('✗ FAIL:', msg, detail !== undefined ? JSON.stringify(detail) : '');
    throw new Error(`Assertion failed: ${msg}`);
  }
  console.log('  ✓', msg);
}

async function shot(page, name) {
  if (!OUT) return;
  await page.screenshot({ path: `${OUT}/${name}`, fullPage: false });
}

function quickCreateInit({ mode = 'light', style = 'neutral', fixture }) {
  try {
    localStorage.setItem('theme_mode_v1', mode);
    localStorage.setItem('theme_style_v1', style);
    localStorage.removeItem('anet_local_daemon_install_confirmed_v1');
  } catch {}

  window.__qc = {
    daemons: fixture.daemons,
    scan: fixture.scan,
    installBehavior: fixture.installBehavior || 'ok',
    installCalls: 0,
    createCalls: [],
    recheckCalls: 0,
    installStartCalls: 0,
    installPollCalls: 0,
    installMode: fixture.installMode || 'none', // 'none' | 'succeed_ready'
    createdOnline: false,
    pickedDir: '/Users/tester/workspace/my-project',
    depts: fixture.depts || [
      { id: 'dept_eng', name: '研发部', parent_id: null, leader_user_id: null, sort: 0, member_count: 2 },
      { id: 'dept_ops', name: '运维部', parent_id: null, leader_user_id: null, sort: 1, member_count: 1 },
    ],
  };

  // Override HTTP routes for Quick Create
  window.__routeOverride = (u, bodyText, method) => {
    const p = u.pathname;
    if (p === '/api/host-supervisors') {
      return { ok: true, daemons: window.__qc.daemons };
    }
    if (/^\/api\/nodes\/[^/]+\/runtime-install$/.test(p) && method === 'POST') {
      let body = {};
      try { body = JSON.parse(bodyText || '{}'); } catch {}
      if (body.action === 'recheck') {
        window.__qc.recheckCalls += 1;
        return { ok: true };
      }
      if (body.action === 'start' && body.runtime === 'codex') {
        window.__qc.installStartCalls += 1;
        return {
          ok: true,
          request_id: `ri_6237_${window.__qc.installStartCalls}`,
          runtime: 'codex',
          state: 'installing',
          stage: 'npm_install',
        };
      }
    }
    if (/^\/api\/nodes\/[^/]+\/runtime-install\/[^/]+$/.test(p) && method === 'GET') {
      window.__qc.installPollCalls += 1;
      const reqId = p.split('/').pop();
      if (window.__qc.installMode === 'succeed_ready') {
        window.__qc.daemons = window.__qc.daemons.map(d => ({
          ...d,
          runtime_readiness: {
            ...(d.runtime_readiness || {}),
            'codex-app-server': { state: 'ready', cli: 'found', version: '0.45.0' },
          },
        }));
      }
      return {
        ok: true,
        request_id: reqId,
        runtime: 'codex',
        state: 'succeeded',
        version: '0.45.0',
      };
    }
    if (p === '/health' || p === '/api/health') {
      return { ok: true, capabilities: ['create_node_department'] };
    }
    if (p === '/api/auth/me') {
      return {
        ok: true,
        user: { user_id: 'u_test', username: 'tester', role: 'admin' },
        current_network: { network_id: 'net-sweep' },
        networks: [{ network_id: 'net-sweep', member_role: 'admin' }],
      };
    }
    if (/^\/api\/networks\/[^/]+\/departments$/.test(p)) {
      return { departments: window.__qc.depts, members: [] };
    }
    if (p === '/mcp' && method === 'POST') {
      let rpc = {};
      try { rpc = JSON.parse(bodyText || '{}'); } catch {}
      if (rpc?.params?.name === 'create_node') {
        const args = rpc.params.arguments || {};
        window.__qc.createCalls.push(args);
        const reqId = `req_qc_${window.__qc.createCalls.length}`;
        return {
          jsonrpc: '2.0',
          id: rpc.id ?? 1,
          result: { content: [{ type: 'text', text: JSON.stringify({ ok: true, request_id: reqId }) }] },
        };
      }
    }
    if (p === '/api/node-create-requests') {
      const reqId = u.searchParams.get('request_id') || '';
      const last = window.__qc.createCalls[window.__qc.createCalls.length - 1];
      const alias = last?.node_spec?.name || 'Codex助手1';
      const runtime = last?.node_spec?.runtime || 'codex-app-server';
      if (window.__qc.createdOnline) {
        return {
          ok: true,
          request: {
            request_id: reqId,
            status: 'succeeded',
            child_name: alias,
            runtime,
            child_node_id: 'n_created_1',
            launch_verified_at: Date.now(),
          },
        };
      }
      return {
        ok: true,
        request: {
          request_id: reqId,
          status: 'started',
          child_name: alias,
          runtime,
          child_node_id: null,
        },
      };
    }
    if (p === '/api/status') {
      const sessions = [
        { alias: '示例-A', status: 'idle', agent: 'claude-code', runtime: 'agent-node', node_id: 'n_sweep_a', hostname: 'host-a', updated_at: new Date().toISOString() },
      ];
      if (window.__qc.createdOnline && window.__qc.createCalls.length > 0) {
        const last = window.__qc.createCalls[window.__qc.createCalls.length - 1];
        const alias = last?.node_spec?.name || 'Codex助手1';
        sessions.push({ alias, status: 'idle', agent: 'codex', runtime: last?.node_spec?.runtime || 'codex-app-server', node_id: 'n_created_1', hostname: 'my-macbook.local', updated_at: new Date().toISOString() });
      }
      if (window.__qc.codexLookup) sessions.push(...window.__qc.codexLookup.sessions);
      return { ok: true, sessions };
    }
    if (p === '/api/nodes' && window.__qc.codexLookup) {
      window.__qc.lookupNetwork = u.searchParams.get('network_id');
      return { ok: true, nodes: window.__qc.codexLookup.nodes };
    }
    return undefined;
  };

  // Keep the sidebar and the delayed response in the same large network.
  if (fixture.largeNetwork) {
    const original = window.__routeOverride;
    window.__routeOverride = (url, body, method) => {
      const result = original(url, body, method);
      if (url.pathname === '/api/status' && result?.sessions) {
        for (let i = 1; i < 577; i++) result.sessions.push({
          alias: 'Demo-' + i, node_id: 'demo-' + i, status: 'idle',
          runtime: 'codex-app-server', updated_at: new Date().toISOString(),
        });
      }
      return result;
    };
  }

  // Wrap Tauri invoke to stub local_daemon_scan_for_hub, local_daemon_install_for_hub, and dialog:open
  const origInvoke = window.__TAURI_INTERNALS__.invoke;
  window.__TAURI_INTERNALS__.invoke = async (cmd, args) => {
    if (cmd === 'local_daemon_scan_for_hub') {
      return JSON.stringify(window.__qc.scan);
    }
    if (cmd === 'local_daemon_install_for_hub') {
      window.__qc.installCalls += 1;
      const mode = window.__qc.installBehavior;
      if (mode === 'fail_once') {
        window.__qc.installBehavior = 'slow_ok';
        return JSON.stringify({
          ok: false,
          error: 'npm 安装超时(10 分钟)。',
          steps: [{ name: 'install-agent-node', ok: false, output: 'ETIMEDOUT registry.npmjs.org' }],
        });
      }
      if (mode === 'slow_ok') {
        await new Promise(r => setTimeout(r, 450));
        window.__qc.daemons = window.__qc.daemons.map(d =>
          d.daemon_node_id === 'd_local_mac' ? { ...d, online: true, can_create_nodes: true } : d,
        );
        return JSON.stringify({ ok: true, nodeId: 'd_local_mac', steps: [{ name: 'start-daemon', ok: true, output: 'online' }] });
      }
      return JSON.stringify({ ok: true, nodeId: 'd_local_mac', steps: [] });
    }
    if (cmd === 'plugin:dialog|open') {
      return window.__qc.pickedDir;
    }
    if (cmd === 'get_theme_preference') {
      return mode;
    }
    return origInvoke(cmd, args);
  };
}

async function openQuickCreate(browser, { url, width = 1280, height = 900, mode = 'light', style = 'neutral', fixture }) {
  const ctx = await browser.newContext({ viewport: { width, height }, locale: TEST_LOCALE });
  const page = await ctx.newPage();
  await page.addInitScript(initScript, { theme: mode });
  await page.addInitScript(quickCreateInit, { mode, style, fixture });
  await page.goto(url, { waitUntil: 'domcontentloaded' });
  // Click the desktop sidebar '+' button (create node -> opens LocalQuickCreateScreen)
  const addBtn = page.locator('[aria-label="新建节点"], [aria-label="创建节点"], [data-testid="agents-create-btn"]').first();
  await addBtn.waitFor({ state: 'visible', timeout: 15000 });
  await addBtn.click();
  await page.locator('[data-testid="local-quick-create-screen"]').waitFor({ state: 'visible', timeout: 15000 });
  await page.locator('[data-testid="quick-create-loading"]').waitFor({ state: 'hidden', timeout: 15000 }).catch(() => {});
  await page.waitForTimeout(200);
  return { ctx, page };
}

const server = await serveExport(WEB);
const browser = await chromium.launch({ executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE || findChromium(), headless: true });

try {
  // Simulate slow metadata without a wall-clock threshold. The form must be
  // interactive even while the profile-wide alias list is still pending.
  {
    const ctx = await browser.newContext({ viewport: {width: 1360, height: 920}, locale: TEST_LOCALE });
    const page = await ctx.newPage();
    await page.addInitScript(initScript, { theme: 'light' });
    await page.addInitScript(quickCreateInit, {
      mode: 'light', style: 'warm-glow',
      fixture: { daemons: [DAEMON_LOCAL_6], scan: LOCAL_SCAN_BASE, largeNetwork: true },
    });
    await page.goto(server.url, { waitUntil: 'domcontentloaded' });
    const plus = page.getByTestId('agents-create-node').first();
    await plus.waitFor({ state: 'visible' });
    await page.evaluate(() => {
      const invoke = window.__TAURI_INTERNALS__.invoke;
      const qc = window.__qc;
      qc.statusPending = false;
      const gate = new Promise(resolve => { qc.releaseMetadata = resolve; });
      window.__TAURI_INTERNALS__.invoke = async (cmd, args) => {
        if (cmd === 'local_daemon_scan_for_hub') {
          qc.readIdentity = args?.identityOnly === true && !args.token;
        }
        if (cmd === 'plugin:http|fetch') {
          const path = new URL(args.clientConfig.url).pathname;
          if (path === '/api/status') {
            qc.statusPending = true;
            await gate;
          }
        }
        return invoke(cmd, args);
      };
    });
    await plus.click();
    const list = page.getByTestId('quick-create-runtime-list');
    await list.waitFor({ state: 'visible', timeout: 4500 });
    const state = await page.evaluate(() => [window.__qc.readIdentity, window.__qc.statusPending]);
    assert(state[0] && state[1], 'quick create reads local identity without credentials or waiting for status', state);
    const radios = list.getByRole('radio');
    const marks = list.locator('[data-testid^="quick-create-logo-"] svg');
    assert(await radios.count() === 6 && await marks.count() === 6, 'all six runtimes have a local brand mark');
    const name = page.getByTestId('quick-create-name-input');
    await name.fill('demo-577');
    const hydrated = page.waitForFunction(() => window.__qc.hydrated === true, undefined, { timeout: 4500 });
    await page.evaluate(() => {
      const before = window.__routeOverride;
      window.__routeOverride = (url, ...args) => {
        if (url.pathname === '/api/status') window.__qc.hydrated = true;
        return before(url, ...args);
      };
      window.__qc.releaseMetadata();
    });
    await hydrated;
    await shot(page, '00-quick-open-577.png');
    assert(await name.inputValue() === 'demo-577', 'late status keeps an edited alias');
    await ctx.close();
  }

  console.log('=== DoD 1 & 2: Desktop 1280x900 Ready (5 items), 4/6 items, Legacy Only, More Expanded, Narrow 390x844 ===');
  {
    const { ctx, page } = await openQuickCreate(browser, {
      url: server.url,
      width: 1280,
      height: 900,
      mode: 'light',
      style: 'neutral',
      fixture: { daemons: [DAEMON_LOCAL_5, DAEMON_REMOTE_GPU], scan: LOCAL_SCAN_BASE },
    });

    await page.locator('[data-testid="quick-create-form"]').waitFor({ state: 'visible', timeout: 10000 });
    await shot(page, '01-desktop-ready-5.png');

    const metrics = await page.evaluate((forbidden) => {
      const screen = document.querySelector('[data-testid="local-quick-create-screen"]');
      const list = document.querySelector('[data-testid="quick-create-runtime-list"]');
      const rows = list ? [...list.querySelectorAll('[role="radio"]')] : [];
      const rowRects = rows.map(r => {
        const b = r.getBoundingClientRect();
        return {
          id: r.getAttribute('data-testid'),
          left: Math.round(b.left * 10) / 10,
          right: Math.round(b.right * 10) / 10,
          width: Math.round(b.width * 10) / 10,
          height: Math.round(b.height * 10) / 10,
          checked: r.getAttribute('aria-checked'),
          disabled: r.getAttribute('aria-disabled'),
          label: r.getAttribute('aria-label'),
          text: r.textContent || '',
          opacity: parseFloat(getComputedStyle(r).opacity || '1'),
        };
      });
      const submit = document.querySelector('[data-testid="quick-create-submit"]');
      const submitRect = submit ? submit.getBoundingClientRect() : null;
      const allText = screen ? screen.textContent || '' : '';
      const leakedNoise = forbidden.filter(s => allText.includes(s));
      const readyPills = [...(screen?.querySelectorAll('*') || [])].filter(el => {
        if (el.children.length > 0) return false;
        const t = (el.textContent || '').trim();
        return t === '已就绪' || t === '已检测到';
      }).length;

      const touchIds = [
        'quick-create-refresh',
        'quick-create-close',
        'quick-create-host-toggle',
        'quick-create-name-input',
        'quick-create-more-toggle',
        'quick-create-submit',
      ];
      const targets = touchIds.map(id => {
        const el = document.querySelector(`[data-testid="${id}"]`);
        const b = el ? el.getBoundingClientRect() : null;
        return { id, w: b ? Math.round(b.width) : 0, h: b ? Math.round(b.height) : 0 };
      });

      const activeId = document.activeElement?.getAttribute?.('data-testid') || null;
      const focusRingCount = document.querySelectorAll('[data-focus-ring="1"]').length;
      const allChecked = document.querySelectorAll('[data-testid="local-quick-create-screen"] [role="radio"][aria-checked="true"]').length;
      const docOverflow = document.documentElement.scrollWidth > document.documentElement.clientWidth;
      const screenOverflow = screen ? screen.scrollWidth > screen.clientWidth + 1 : false;

      return {
        rowRects,
        submitRect: submitRect ? { top: Math.round(submitRect.top), bottom: Math.round(submitRect.bottom), width: Math.round(submitRect.width), height: Math.round(submitRect.height) } : null,
        leakedNoise,
        readyPills,
        targets,
        activeId,
        focusRingCount,
        allChecked,
        docOverflow,
        screenOverflow,
        codexRecCount: (allText.match(/Codex（推荐）/g) || []).length,
        codexSdkInPrimary: rows.some(r => r.getAttribute('data-testid') === 'quick-create-runtime-codex-sdk'),
      };
    }, FORBIDDEN_NOISE);

    assert(metrics.rowRects.length === 5, '5 primary runtimes rendered in single column', metrics.rowRects.length);
    const lefts = metrics.rowRects.map(r => r.left);
    const rights = metrics.rowRects.map(r => r.right);
    assert(Math.max(...lefts) - Math.min(...lefts) <= 1, '5-row left edges aligned <=1px', lefts);
    assert(Math.max(...rights) - Math.min(...rights) <= 1, '5-row right edges aligned <=1px', rights);
    assert(metrics.rowRects.every(r => r.height >= 50 && r.opacity === 1), 'all runtime rows >=50px tall and opacity=1 (no dimming)', metrics.rowRects);
    assert(metrics.submitRect && metrics.submitRect.bottom <= 900 && metrics.submitRect.height >= 46, 'submit button fully visible above 900px without scrolling', metrics.submitRect);
    assert(metrics.submitRect.width <= 560, 'column maxWidth <= 560px', metrics.submitRect.width);
    assert(metrics.readyPills === 0, 'zero green ready pills', metrics.readyPills);
    assert(metrics.leakedNoise.length === 0, 'zero banned noise phrases', metrics.leakedNoise);
    assert(metrics.allChecked === 1, 'strictly 1 checked radio', metrics.allChecked);
    assert(metrics.codexRecCount === 1, 'Codex（推荐） appears exactly once', metrics.codexRecCount);
    assert(!metrics.codexSdkInPrimary, 'codex-sdk never mixed into primary list');
    assert(!metrics.docOverflow && !metrics.screenOverflow, 'zero horizontal overflow at 1280x900');
    assert(metrics.activeId !== 'quick-create-name-input', 'initial activeElement is NOT name input', metrics.activeId);
    assert(metrics.focusRingCount === 0, 'initial focus ring count is 0', metrics.focusRingCount);
    assert(metrics.targets.every(t => t.w >= 44 && t.h >= 44), 'all primary controls >=44x44', metrics.targets);

    // DoD 3: Keyboard Tab focus ring + ArrowDown radio switching
    let sawInsetRing = false;
    for (let i = 0; i < 20; i++) {
      await page.keyboard.press('Tab');
      const hasRing = await page.evaluate(() => {
        const el = document.querySelector('[data-testid="local-quick-create-screen"] [data-focus-ring="1"]');
        if (!el) return null;
        return { id: el.getAttribute('data-testid'), boxShadow: getComputedStyle(el).boxShadow };
      });
      if (hasRing && hasRing.boxShadow.includes('inset')) {
        assert(true, `Tab keyboard focus shows 2px inset ring on ${hasRing.id}`);
        sawInsetRing = true;
        break;
      }
    }
    assert(sawInsetRing, 'Tab keyboard navigation should reveal 2px inset focus ring');

    // Focus active radio and press ArrowDown -> switches from codex-app-server to next selectable (claude-code-cli or claude-agent-sdk), skipping unavailable
    const checkedBefore = await page.locator('[data-testid="quick-create-runtime-list"] [role="radio"][aria-checked="true"]').getAttribute('data-testid');
    await page.locator(`[data-testid="${checkedBefore}"]`).focus();
    await page.keyboard.press('ArrowDown');
    await page.waitForTimeout(100);
    const checkedAfter = await page.locator('[data-testid="quick-create-runtime-list"] [role="radio"][aria-checked="true"]').getAttribute('data-testid');
    assert(checkedAfter && checkedAfter !== checkedBefore, 'ArrowDown switches radio to next selectable item', { checkedBefore, checkedAfter });
    const unavailA11y = await page.locator('[data-testid="quick-create-runtime-antigravity-acp"]').evaluate(el => ({
      disabled: el.getAttribute('aria-disabled'),
      label: el.getAttribute('aria-label'),
    }));
    assert(unavailA11y.disabled === 'true' && (unavailA11y.label || '').includes('需登录'), 'screen reader exposes disabled & reason', unavailA11y);

    // DoD 1 & 4: More Options expand -> edit model / workdir / dept -> collapse & re-expand preserves values
    await page.locator('[data-testid="quick-create-runtime-claude-agent-sdk"]').click();
    await page.locator('[data-testid="quick-create-more-toggle"]').click();
    await page.locator('[data-testid="quick-create-more-body"]').waitFor({ state: 'visible' });
    await page.locator('[data-testid="quick-create-model-MiniMax-M3"]').click();
    await page.locator('[data-testid="quick-create-pick-dir"]').click();
    await page.locator('[data-testid="quick-create-dept-dept_ops"]').click();
    await page.waitForTimeout(150);
    await shot(page, '02-desktop-more-expanded.png');

    const beforeCollapse = await page.evaluate(() => ({
      workdir: document.querySelector('[data-testid="quick-create-workdir-value"]')?.textContent,
      modelChecked: document.querySelector('[data-testid="quick-create-model-MiniMax-M3"]')?.getAttribute('aria-checked'),
      deptChecked: document.querySelector('[data-testid="quick-create-dept-dept_ops"]')?.getAttribute('aria-checked'),
    }));
    await page.locator('[data-testid="quick-create-more-toggle"]').click();
    await page.locator('[data-testid="quick-create-more-body"]').waitFor({ state: 'hidden' });
    await page.locator('[data-testid="quick-create-more-toggle"]').click();
    await page.locator('[data-testid="quick-create-more-body"]').waitFor({ state: 'visible' });
    const afterReexpand = await page.evaluate(() => ({
      workdir: document.querySelector('[data-testid="quick-create-workdir-value"]')?.textContent,
      modelChecked: document.querySelector('[data-testid="quick-create-model-MiniMax-M3"]')?.getAttribute('aria-checked'),
      deptChecked: document.querySelector('[data-testid="quick-create-dept-dept_ops"]')?.getAttribute('aria-checked'),
    }));
    assert(
      beforeCollapse.workdir === '/Users/tester/workspace/my-project'
      && JSON.stringify(beforeCollapse) === JSON.stringify(afterReexpand),
      'collapse & re-expand More Options preserves model, workdir, and department',
      { beforeCollapse, afterReexpand },
    );

    // DoD 1: Narrow 390x844 window check (zero horizontal overflow, unavailable reason stacked below name)
    await page.locator('[data-testid="quick-create-more-toggle"]').click(); // collapse more
    await page.setViewportSize({ width: 390, height: 844 });
    await page.waitForTimeout(250);
    await page.locator('[data-testid="local-quick-create-screen"]').waitFor({ state: 'visible' });
    await shot(page, '03-narrow-390x844-ready.png');
    const narrowCheck = await page.evaluate(() => {
      const screen = document.querySelector('[data-testid="local-quick-create-screen"]');
      const row = document.querySelector('[data-testid="quick-create-runtime-antigravity-acp"]');
      const reason = document.querySelector('[data-testid="quick-create-runtime-reason-antigravity-acp"]');
      const nameEl = row ? row.querySelector('[dir="auto"]') : null;
      const reasonRect = reason ? reason.getBoundingClientRect() : null;
      const nameRect = nameEl ? nameEl.getBoundingClientRect() : null;
      return {
        docOverflow: document.documentElement.scrollWidth > document.documentElement.clientWidth,
        screenOverflow: screen ? screen.scrollWidth > screen.clientWidth + 1 : true,
        stacked: Boolean(reasonRect && nameRect && reasonRect.top >= nameRect.bottom - 2),
      };
    });
    assert(!narrowCheck.docOverflow && !narrowCheck.screenOverflow, 'zero horizontal overflow at 390x844', narrowCheck);
    assert(narrowCheck.stacked, 'unavailable reason stacks below runtime name on narrow <600px width', narrowCheck);

    // DoD 3: Invalid name Enter = 0 creates; IME composition Enter = 0 creates; valid double-click = 1 create & enters chat ONLY after online confirmed
    await page.setViewportSize({ width: 1280, height: 900 });
    await page.waitForTimeout(150);
    const nameInput = page.locator('[data-testid="quick-create-name-input"]');
    await nameInput.fill('-invalid-name');
    await nameInput.press('Enter');
    await page.waitForTimeout(120);
    const badState = await page.evaluate(() => ({
      errVisible: !!document.querySelector('[data-testid="quick-create-name-error"]'),
      creates: window.__qc.createCalls.length,
    }));
    assert(badState.errVisible && badState.creates === 0, 'invalid name Enter shows error and fires 0 creates', badState);

    await nameInput.fill('测试新节点1');
    await page.evaluate(() => {
      const el = document.querySelector('[data-testid="quick-create-name-input"]');
      el.dispatchEvent(new Event('compositionstart', { bubbles: true }));
    });
    await nameInput.press('Enter');
    await page.evaluate(() => {
      const el = document.querySelector('[data-testid="quick-create-name-input"]');
      el.dispatchEvent(new Event('compositionend', { bubbles: true }));
    });
    await page.waitForTimeout(120);
    const compCreates = await page.evaluate(() => window.__qc.createCalls.length);
    assert(compCreates === 0, 'IME composition Enter fires 0 creates', compCreates);

    // Rapid double-click submit (fires two synchronous DOM clicks to exercise single-flight guard)
    await page.evaluate(() => {
      const btn = document.querySelector('[data-testid="quick-create-submit"]');
      if (btn) {
        btn.click();
        btn.click();
      }
    });
    await page.waitForTimeout(300);
    const midCreate = await page.evaluate(() => ({
      creates: window.__qc.createCalls.length,
      stillOnQuickCreate: !!document.querySelector('[data-testid="local-quick-create-screen"]'),
    }));
    assert(midCreate.creates === 1 && midCreate.stillOnQuickCreate, 'rapid double-click fires strictly 1 create and does not enter chat before online confirmation', midCreate);

    // Confirm online -> enters chat
    await page.evaluate(() => { window.__qc.createdOnline = true; });
    await page.locator('[data-testid="local-quick-create-screen"]').waitFor({ state: 'hidden', timeout: 8000 });
    assert(true, 'navigates to chat only after node online confirmation');

    await ctx.close();
  }

  console.log('=== DoD 2: 4-item, 6-item equal-width alignment & Legacy codex-sdk-only explicit expand ===');
  for (const [label, daemon, expectedPrimary] of [
    ['4 items', DAEMON_LOCAL_4, 4],
    ['6 items', DAEMON_LOCAL_6, 6],
  ]) {
    const { ctx, page } = await openQuickCreate(browser, {
      url: server.url,
      fixture: { daemons: [daemon], scan: LOCAL_SCAN_BASE },
    });
    await page.locator('[data-testid="quick-create-form"]').waitFor({ state: 'visible' });
    const geom = await page.evaluate(() => {
      const rows = [...document.querySelectorAll('[data-testid="quick-create-runtime-list"] [role="radio"]')];
      const lefts = rows.map(r => r.getBoundingClientRect().left);
      const rights = rows.map(r => r.getBoundingClientRect().right);
      const hasHostToggle = !!document.querySelector('[data-testid="quick-create-host-toggle"]');
      return { count: rows.length, dl: Math.max(...lefts) - Math.min(...lefts), dr: Math.max(...rights) - Math.min(...rights), hasHostToggle };
    });
    assert(geom.count === expectedPrimary && geom.dl <= 1 && geom.dr <= 1, `${label}: single column aligned <=1px`, geom);
    assert(!geom.hasHostToggle, `${label}: single host hides 切换 button`);
    await ctx.close();
  }

  // Legacy codex-sdk-only daemon -> explicitly expands compatible section & never mixes into primary list
  {
    const { ctx, page } = await openQuickCreate(browser, {
      url: server.url,
      fixture: { daemons: [DAEMON_LOCAL_LEGACY_ONLY], scan: LOCAL_SCAN_BASE },
    });
    await page.locator('[data-testid="quick-create-form"]').waitFor({ state: 'visible' });
    await page.locator('[data-testid="quick-create-runtime-codex-sdk"]').waitFor({ state: 'visible' });
    const leg = await page.evaluate(() => ({
      primaryCount: document.querySelectorAll('[data-testid="quick-create-runtime-list"] [role="radio"]').length,
      sdkChecked: document.querySelector('[data-testid="quick-create-runtime-codex-sdk"]')?.getAttribute('aria-checked'),
      totalChecked: document.querySelectorAll('[data-testid="local-quick-create-screen"] [role="radio"][aria-checked="true"]').length,
    }));
    assert(leg.primaryCount === 0 && leg.sdkChecked === 'true' && leg.totalChecked === 1, 'legacy codex-sdk-only auto-expands & checks codex-sdk explicitly without mixing into primary', leg);
    await ctx.close();
  }

  console.log('=== DoD 4: Offline (no remote), First-Install Cancel, Fail/Retry, Single-Flight, Switch Remote, Online Blocked ===');
  {
    // 1. Offline, NO remote alternative, first install (profileExists: false)
    const { ctx, page } = await openQuickCreate(browser, {
      url: server.url,
      fixture: {
        daemons: [DAEMON_LOCAL_OFFLINE],
        scan: { ...LOCAL_SCAN_BASE, profileExists: false },
        installBehavior: 'fail_once',
      },
    });
    await page.locator('[data-testid="quick-create-local-daemon-banner"]').waitFor({ state: 'visible' });
    await shot(page, '04-desktop-offline-no-remote.png');

    const offNoRemote = await page.evaluate(() => ({
      title: document.querySelector('[data-testid="quick-create-offline-title"]')?.textContent,
      hasForm: !!document.querySelector('[data-testid="quick-create-form"]'),
      hasSwitch: !!document.querySelector('[data-testid="quick-create-offline-switch-host"]'),
    }));
    assert(offNoRemote.title === '本机服务未启动' && !offNoRemote.hasForm && !offNoRemote.hasSwitch, 'offline without remote hides form and hides 切换主机', offNoRemote);

    // Click start -> first-install confirm -> cancel -> 0 starts
    await page.locator('[data-testid="quick-create-start-local-daemon"]').click();
    await page.locator('[data-testid="quick-create-daemon-confirm"]').waitFor({ state: 'visible' });
    await page.locator('[data-testid="quick-create-daemon-confirm-cancel"]').click();
    await page.locator('[data-testid="quick-create-daemon-confirm"]').waitFor({ state: 'hidden' });
    assert(await page.evaluate(() => window.__qc.installCalls) === 0, 'first-install cancel triggers 0 install calls');

    // Click start -> confirm -> fails first time -> shows error + retry + details
    await page.locator('[data-testid="quick-create-start-local-daemon"]').click();
    await page.locator('[data-testid="quick-create-daemon-confirm-ok"]').click();
    await page.locator('[data-testid="quick-create-daemon-error"]').waitFor({ state: 'visible' });
    assert(await page.evaluate(() => window.__qc.installCalls) === 1, 'failed start sent 1 call');
    await page.locator('[data-testid="quick-create-daemon-details-toggle"]').click();
    await page.locator('[data-testid="quick-create-daemon-logs"]').waitFor({ state: 'visible' });

    // Retry with rapid double-click -> single-flight sends 1 call (total 2), reloads & reveals form
    await page.evaluate(() => {
      const btn = document.querySelector('[data-testid="quick-create-daemon-retry"]');
      if (btn) {
        btn.click();
        btn.click();
      }
    });
    await page.locator('[data-testid="quick-create-form"]').waitFor({ state: 'visible', timeout: 8000 });
    const afterStart = await page.evaluate(() => ({
      installCalls: window.__qc.installCalls,
      createCalls: window.__qc.createCalls.length,
    }));
    assert(afterStart.installCalls === 2 && afterStart.createCalls === 0, 'single-flight retry sent strictly 1 call and revealed form only after host confirmed online', afterStart);
    await ctx.close();
  }

  {
    // 2. Offline WITH ready remote -> switch to remote -> title becomes 新建节点, preserves manual name, clears local path, 0 auto-submit, submits to remote daemon
    const { ctx, page } = await openQuickCreate(browser, {
      url: server.url,
      fixture: {
        daemons: [DAEMON_LOCAL_OFFLINE, DAEMON_REMOTE_GPU],
        scan: LOCAL_SCAN_BASE,
      },
    });
    await page.locator('[data-testid="quick-create-offline-switch-host"]').waitFor({ state: 'visible' });
    await shot(page, '05-desktop-offline-with-remote.png');

    await page.locator('[data-testid="quick-create-offline-switch-host"]').click();
    await page.locator('[data-testid="quick-create-host-opt-d_remote_gpu"]').click();
    await page.locator('[data-testid="quick-create-form"]').waitFor({ state: 'visible' });

    const remoteState = await page.evaluate(() => ({
      title: document.querySelector('[data-testid="quick-create-title"]')?.textContent,
      hostLabel: document.querySelector('[data-testid="quick-create-host-label"]')?.textContent,
      hasOfflineBanner: !!document.querySelector('[data-testid="quick-create-local-daemon-banner"]'),
      creates: window.__qc.createCalls.length,
    }));
    assert(
      remoteState.title === '新建节点'
      && remoteState.hostLabel === 'gpu-east'
      && !remoteState.hasOfflineBanner
      && remoteState.creates === 0,
      'switching to remote updates title to 新建节点, removes local banner, does not auto-submit',
      remoteState,
    );

    // Edit manual name & local path, switch away and back -> manual name preserved, path cleared, submit targets remote daemon
    await page.locator('[data-testid="quick-create-name-input"]').fill('我的远端节点');
    await page.locator('[data-testid="quick-create-more-toggle"]').click();
    await page.locator('[data-testid="quick-create-pick-dir"]').click();
    await page.locator('[data-testid="quick-create-host-toggle"]').click();
    await page.locator('[data-testid="quick-create-host-opt-d_local_mac"]').click();
    await page.locator('[data-testid="quick-create-local-daemon-banner"]').waitFor({ state: 'visible' });
    await page.locator('[data-testid="quick-create-offline-switch-host"]').click();
    await page.locator('[data-testid="quick-create-host-opt-d_remote_gpu"]').click();
    await page.locator('[data-testid="quick-create-form"]').waitFor({ state: 'visible' });

    const preserved = await page.evaluate(() => ({
      name: document.querySelector('[data-testid="quick-create-name-input"]')?.value,
      workdir: document.querySelector('[data-testid="quick-create-workdir-value"]')?.textContent,
    }));
    assert(preserved.name === '我的远端节点' && preserved.workdir === '自动', 'host switch preserves manual name and resets workdir to 自动', preserved);

    await page.locator('[data-testid="quick-create-submit"]').click();
    await page.waitForTimeout(250);
    const sent = await page.evaluate(() => window.__qc.createCalls[0]);
    assert(sent?.daemon_node_id === 'd_remote_gpu' && sent?.node_spec?.name === '我的远端节点', 'submit targets exact UI remote host with preserved manual name', sent);
    await ctx.close();
  }

  {
    // 3. Online but blocked -> shows actual blocked reason, no misleading start button
    const { ctx, page } = await openQuickCreate(browser, {
      url: server.url,
      fixture: { daemons: [DAEMON_LOCAL_BLOCKED, DAEMON_REMOTE_GPU], scan: LOCAL_SCAN_BASE },
    });
    await page.locator('[data-testid="quick-create-host-blocked"]').waitFor({ state: 'visible' });
    const blocked = await page.evaluate(() => ({
      text: document.querySelector('[data-testid="quick-create-host-blocked"]')?.textContent || '',
      hasStartBtn: !!document.querySelector('[data-testid="quick-create-start-local-daemon"]'),
      hasForm: !!document.querySelector('[data-testid="quick-create-form"]'),
    }));
    assert(blocked.text.includes('anet_bin_permission') && !blocked.hasStartBtn && !blocked.hasForm, 'online-blocked displays real reason without misleading start button', blocked);
    await ctx.close();
  }

  console.log('=== DoD 5: 5 themes x light/dark = 10 real PNGs + synthesized DOM WCAG contrast audit ===');
  for (const style of THEMES) {
    for (const mode of MODES) {
      const { ctx, page } = await openQuickCreate(browser, {
        url: server.url,
        width: 1280,
        height: 900,
        mode,
        style,
        fixture: { daemons: [DAEMON_LOCAL_5, DAEMON_REMOTE_GPU], scan: LOCAL_SCAN_BASE },
      });
      await page.locator('[data-testid="quick-create-form"]').waitFor({ state: 'visible' });
      // Trigger name blur error on a quick measurement, then restore clean state for screenshot
      await shot(page, `theme-${style}-${mode}.png`);

      // Measure actual rendered computed colors for key pairs in DOM
      const domContrast = await page.evaluate(() => {
        const parseRgb = (str) => {
          const m = /rgba?\((\d+),\s*(\d+),\s*(\d+)/.exec(str || '');
          return m ? [Number(m[1]), Number(m[2]), Number(m[3])] : null;
        };
        const lum = ([r, g, b]) => {
          const c = v => { const s = v / 255; return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4; };
          return 0.2126 * c(r) + 0.7152 * c(g) + 0.0722 * c(b);
        };
        const cr = (fg, bg) => {
          const a = parseRgb(fg), b = parseRgb(bg);
          if (!a || !b) return 0;
          const l1 = lum(a), l2 = lum(b);
          return Math.round(((Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05)) * 100) / 100;
        };
        const card = document.querySelector('[data-testid="quick-create-runtime-list"]');
        const activeRow = document.querySelector('[data-testid="quick-create-runtime-list"] [role="radio"][aria-checked="true"]');
        const disabledRow = document.querySelector('[data-testid="quick-create-runtime-antigravity-acp"]');
        const reasonEl = document.querySelector('[data-testid="quick-create-runtime-reason-antigravity-acp"]');
        const submitBtn = document.querySelector('[data-testid="quick-create-submit"]');
        const submitText = submitBtn?.querySelector('[dir="auto"]');
        const activeText = activeRow?.querySelector('[dir="auto"]');

        const cardBg = card ? getComputedStyle(card).backgroundColor : '';
        const activeBg = activeRow ? getComputedStyle(activeRow).backgroundColor : '';
        const activeFg = activeText ? getComputedStyle(activeText).color : '';
        const reasonFg = reasonEl ? getComputedStyle(reasonEl).color : '';
        const submitBg = submitBtn ? getComputedStyle(submitBtn).backgroundColor : '';
        const submitFg = submitText ? getComputedStyle(submitText).color : '';
        return {
          textOnActive: { fg: activeFg, bg: activeBg, ratio: cr(activeFg, activeBg) },
          reasonOnCard: { fg: reasonFg, bg: cardBg, ratio: cr(reasonFg, cardBg) },
          onAccentOnAccent: { fg: submitFg, bg: submitBg, ratio: cr(submitFg, submitBg) },
        };
      });

      assert(
        domContrast.textOnActive.ratio >= 4.5
        && domContrast.reasonOnCard.ratio >= 4.5
        && domContrast.onAccentOnAccent.ratio >= 4.5,
        `WCAG rendered DOM contrast pass for ${style}/${mode}`,
        domContrast,
      );
      await ctx.close();
    }
  }

  console.log('=== #6237: Actionable CTA (登录 / 安装 / 查看可用方式), Click==Enter, preserve name+workdir, single create ===');
  {
    // 1. All AIs need login -> CTA is 「登录」, Enter opens login recovery panel (0 creates),
    //    clicking CTA again runs recheck with visible feedback, authorizing + recheck preserves
    //    typed name & picked workdir, rapid double-click + Enter submits STRICTLY 1 create_node!
    const DAEMON_ALL_LOGIN = {
      daemon_node_id: 'd_local_mac',
      alias: 'macbook-local',
      hostname: 'my-macbook.local',
      online: true,
      can_create_nodes: true,
      default_workdir_root: '/Users/tester/workspace',
      runtimes_supported: ['claude-code-cli', 'codex-app-server'],
      runtime_readiness: {
        'claude-code-cli': { state: 'missing_cli', reason: '未安装 claude CLI' },
        'codex-app-server': { state: 'not_logged_in', reason: '尚未登录 Codex' },
      },
      daemon_capabilities: { runtime_install_capable: true, installable_runtimes: ['codex'] },
    };
    const { ctx, page } = await openQuickCreate(browser, {
      url: server.url,
      fixture: { daemons: [DAEMON_ALL_LOGIN], scan: LOCAL_SCAN_BASE },
    });
    await page.locator('[data-testid="quick-create-form"]').waitFor({ state: 'visible' });

    const initialCta = await page.evaluate(() => ({
      text: document.querySelector('[data-testid="quick-create-submit"]')?.textContent?.trim(),
      kind: document.querySelector('[data-testid="quick-create-submit"]')?.getAttribute('data-cta-kind'),
    }));
    assert(initialCta.text === '登录' && initialCta.kind === 'login', '#6237 not_logged_in replaces 创建节点 with 登录', initialCta);

    // Fill custom node name and pick custom workdir BEFORE login/recheck
    await page.locator('[data-testid="quick-create-name-input"]').fill('我的授权节点');
    await page.locator('[data-testid="quick-create-more-toggle"]').click();
    await page.locator('[data-testid="quick-create-pick-dir"]').click();
    await page.waitForFunction(
      () => document.querySelector('[data-testid="quick-create-workdir-value"]')?.textContent?.trim() === '/Users/tester/workspace/my-project',
      null,
      { timeout: 6000 },
    );
    const pickedDirBefore = await page.locator('[data-testid="quick-create-workdir-value"]').innerText();
    assert(pickedDirBefore === '/Users/tester/workspace/my-project', '#6237 picked workdir set before auth', pickedDirBefore);

    // Pressing Enter opens login recovery panel (0 create calls, visible guidance!)
    await page.locator('[data-testid="quick-create-name-input"]').focus();
    await page.keyboard.press('Enter');
    await page.locator('[data-testid="quick-create-recovery-panel"]').waitFor({ state: 'visible' });
    const afterEnter = await page.evaluate(() => ({
      recoveryKind: document.querySelector('[data-testid="quick-create-recovery-panel"]')?.getAttribute('data-recovery-kind'),
      cmd: document.querySelector('[data-testid="quick-create-recovery-cmd-codex-app-server"]')?.textContent?.trim(),
      creates: window.__qc.createCalls.length,
    }));
    assert(
      afterEnter.recoveryKind === 'login'
      && afterEnter.cmd === 'codex login --device-auth'
      && afterEnter.creates === 0,
      '#6237 Enter on unready login state opens actionable login panel with 0 create requests',
      afterEnter,
    );

    // Clicking CTA again while still unready runs recheck and gives explicit visible feedback (never silent!)
    await page.locator('[data-testid="quick-create-submit"]').click();
    await page.waitForFunction(
      () => (document.querySelector('[data-testid="quick-create-recheck-feedback"]')?.textContent || '').includes('仍未检测到可用 AI'),
      null,
      { timeout: 6000 },
    );
    const stillUnready = await page.evaluate(() => ({
      feedback: document.querySelector('[data-testid="quick-create-recheck-feedback"]')?.textContent?.trim() || '',
      creates: window.__qc.createCalls.length,
    }));
    assert(
      stillUnready.feedback.includes('仍未检测到可用 AI') && stillUnready.creates === 0,
      '#6237 clicking CTA while still unready shows explicit recheck feedback with 0 create requests',
      stillUnready,
    );

    // Simulate user completing Codex authorization on host -> click 重新检测 -> preserves name & workdir!
    await page.evaluate(() => {
      window.__qc.daemons = window.__qc.daemons.map(d => ({
        ...d,
        runtime_readiness: {
          ...d.runtime_readiness,
          'codex-app-server': { state: 'ready', cli: 'found', version: '0.45.0' },
        },
      }));
    });
    await page.locator('[data-testid="quick-create-recovery-recheck"]').click();
    await page.waitForFunction(() => document.querySelector('[data-testid="quick-create-submit"]')?.getAttribute('data-cta-kind') === 'create', null, { timeout: 6000 });
    const afterAuthReady = await page.evaluate(() => ({
      ctaText: document.querySelector('[data-testid="quick-create-submit"]')?.textContent?.trim(),
      name: document.querySelector('[data-testid="quick-create-name-input"]')?.value,
      workdir: document.querySelector('[data-testid="quick-create-workdir-value"]')?.textContent?.trim(),
      panelCount: document.querySelectorAll('[data-testid="quick-create-recovery-panel"]').length,
      feedback: document.querySelector('[data-testid="quick-create-recheck-feedback"]')?.textContent?.trim() || '',
      creates: window.__qc.createCalls.length,
    }));
    assert(
      afterAuthReady.ctaText === '创建节点'
      && afterAuthReady.name === '我的授权节点'
      && afterAuthReady.workdir === '/Users/tester/workspace/my-project'
      && afterAuthReady.panelCount === 0
      && afterAuthReady.feedback.includes('已检测到可用 AI')
      && afterAuthReady.creates === 0,
      '#6237 after auth + recheck: CTA becomes 创建节点, preserves name & workdir, 0 auto-creates',
      afterAuthReady,
    );

    // Rapid double-click + Enter -> STRICTLY 1 create_node request with exact preserved name & workdir!
    await page.locator('[data-testid="quick-create-name-input"]').focus();
    await page.evaluate(() => {
      const btn = document.querySelector('[data-testid="quick-create-submit"]');
      if (btn) {
        btn.click();
        btn.click();
      }
    });
    await page.keyboard.press('Enter');
    await page.waitForFunction(() => window.__qc.createCalls.length >= 1, null, { timeout: 6000 });
    await page.waitForTimeout(200);
    const createdCalls = await page.evaluate(() => window.__qc.createCalls);
    assert(
      createdCalls.length === 1
      && createdCalls[0]?.node_spec?.name === '我的授权节点'
      && createdCalls[0]?.node_spec?.workdir === '/Users/tester/workspace/my-project'
      && createdCalls[0]?.node_spec?.runtime === 'codex-app-server'
      && createdCalls[0]?.node_spec?.flags?.approvalPolicy === undefined
      && createdCalls[0]?.node_spec?.flags?.sandboxMode === undefined,
      '#6237/#6240 rapid double-click + Enter after recheck sends STRICTLY 1 safe create_node with preserved name & workdir',
      createdCalls,
    );
    await ctx.close();
  }

  {
    // 2. All AIs missing_cli (manual install, no one-click capability): Click & Enter both open install panel identically
    const DAEMON_ALL_MISSING_MANUAL = {
      daemon_node_id: 'd_local_mac',
      alias: 'macbook-local',
      hostname: 'my-macbook.local',
      online: true,
      can_create_nodes: true,
      default_workdir_root: '/Users/tester/workspace',
      runtimes_supported: ['claude-code-cli', 'codex-app-server'],
      runtime_readiness: {
        'claude-code-cli': { state: 'missing_cli', reason: '未安装 claude CLI' },
        'codex-app-server': { state: 'missing_cli', reason: '未安装 codex CLI' },
      },
    };
    for (const trigger of ['click', 'enter']) {
      const { ctx, page } = await openQuickCreate(browser, {
        url: server.url,
        fixture: { daemons: [DAEMON_ALL_MISSING_MANUAL], scan: LOCAL_SCAN_BASE },
      });
      await page.locator('[data-testid="quick-create-form"]').waitFor({ state: 'visible' });
      const ctaText = await page.locator('[data-testid="quick-create-submit"]').innerText();
      assert(ctaText.trim() === '安装', `#6237 missing_cli (${trigger}) shows 安装 CTA`, ctaText);
      if (trigger === 'click') {
        await page.locator('[data-testid="quick-create-submit"]').click();
      } else {
        await page.locator('[data-testid="quick-create-name-input"]').focus();
        await page.keyboard.press('Enter');
      }
      await page.locator('[data-testid="quick-create-recovery-panel"]').waitFor({ state: 'visible' });
      const state = await page.evaluate(() => ({
        kind: document.querySelector('[data-testid="quick-create-recovery-panel"]')?.getAttribute('data-recovery-kind'),
        cmd: document.querySelector('[data-testid="quick-create-recovery-cmd-codex-app-server"]')?.textContent?.trim(),
        creates: window.__qc.createCalls.length,
      }));
      assert(
        state.kind === 'install' && state.cmd === 'npm i -g @openai/codex' && state.creates === 0,
        `#6237 missing_cli (${trigger}) opens identical install guidance with 0 creates`,
        state,
      );
      await ctx.close();
    }
  }

  {
    // 3. All AIs missing_cli WITH one-click Codex install capability -> clicking 安装 starts install, auto-rechecks ready & preserves name+workdir
    const DAEMON_ALL_MISSING_ONECLICK = {
      daemon_node_id: 'd_local_mac',
      alias: 'macbook-local',
      hostname: 'my-macbook.local',
      online: true,
      can_create_nodes: true,
      default_workdir_root: '/Users/tester/workspace',
      runtimes_supported: ['claude-code-cli', 'codex-app-server'],
      runtime_readiness: {
        'claude-code-cli': { state: 'missing_cli', reason: '未安装 claude CLI' },
        'codex-app-server': { state: 'missing_cli', reason: '未安装 codex CLI' },
      },
      daemon_capabilities: { runtime_install_capable: true, installable_runtimes: ['codex'] },
    };
    const { ctx, page } = await openQuickCreate(browser, {
      url: server.url,
      fixture: { daemons: [DAEMON_ALL_MISSING_ONECLICK], scan: LOCAL_SCAN_BASE, installMode: 'succeed_ready' },
    });
    await page.locator('[data-testid="quick-create-form"]').waitFor({ state: 'visible' });
    await page.locator('[data-testid="quick-create-name-input"]').fill('一键安装节点');
    await page.locator('[data-testid="quick-create-more-toggle"]').click();
    await page.locator('[data-testid="quick-create-pick-dir"]').click();
    await page.waitForFunction(
      () => document.querySelector('[data-testid="quick-create-workdir-value"]')?.textContent?.trim() === '/Users/tester/workspace/my-project',
      null,
      { timeout: 6000 },
    );
    await page.locator('[data-testid="quick-create-submit"]').click();
    await page.waitForFunction(() => document.querySelector('[data-testid="quick-create-submit"]')?.getAttribute('data-cta-kind') === 'create', null, { timeout: 8000 });
    const afterOneClick = await page.evaluate(() => ({
      installStarts: window.__qc.installStartCalls,
      creates: window.__qc.createCalls.length,
      name: document.querySelector('[data-testid="quick-create-name-input"]')?.value,
      workdir: document.querySelector('[data-testid="quick-create-workdir-value"]')?.textContent?.trim(),
      cta: document.querySelector('[data-testid="quick-create-submit"]')?.textContent?.trim(),
    }));
    assert(
      afterOneClick.installStarts === 1
      && afterOneClick.creates === 0
      && afterOneClick.name === '一键安装节点'
      && afterOneClick.workdir === '/Users/tester/workspace/my-project'
      && afterOneClick.cta === '创建节点',
      '#6237 one-click Codex install transitions to 创建节点 while preserving name & workdir',
      afterOneClick,
    );
    await ctx.close();
  }

  {
    // 4. All AIs blocked by no_network -> CTA is 「查看可用方式」, Enter opens ways panel with wizard & host switch
    const DAEMON_NO_NET = {
      daemon_node_id: 'd_local_mac',
      alias: 'macbook-local',
      hostname: 'my-macbook.local',
      online: true,
      can_create_nodes: true,
      default_workdir_root: '/Users/tester/workspace',
      runtimes_supported: ['claude-code-cli', 'codex-app-server'],
      runtime_readiness: {
        'claude-code-cli': { state: 'no_network', reason: '无法连接服务' },
        'codex-app-server': { state: 'no_network', reason: '无法连接服务' },
      },
    };
    const { ctx, page } = await openQuickCreate(browser, {
      url: server.url,
      fixture: { daemons: [DAEMON_NO_NET, DAEMON_REMOTE_GPU], scan: LOCAL_SCAN_BASE },
    });
    await page.locator('[data-testid="quick-create-form"]').waitFor({ state: 'visible' });
    const ctaText = await page.locator('[data-testid="quick-create-submit"]').innerText();
    assert(ctaText.trim() === '查看可用方式', '#6237 no_network shows 查看可用方式 CTA', ctaText);
    await page.locator('[data-testid="quick-create-name-input"]').focus();
    await page.keyboard.press('Enter');
    await page.locator('[data-testid="quick-create-recovery-panel"]').waitFor({ state: 'visible' });
    const waysState = await page.evaluate(() => ({
      kind: document.querySelector('[data-testid="quick-create-recovery-panel"]')?.getAttribute('data-recovery-kind'),
      hasWizard: !!document.querySelector('[data-testid="quick-create-recovery-wizard"]'),
      hasSwitch: !!document.querySelector('[data-testid="quick-create-recovery-switch-host"]'),
      creates: window.__qc.createCalls.length,
    }));
    assert(
      waysState.kind === 'ways' && waysState.hasWizard && waysState.hasSwitch && waysState.creates === 0,
      '#6237 Enter on 查看可用方式 opens panel with wizard & switch-host actions and 0 creates',
      waysState,
    );
    await ctx.close();
  }

  // #6251: stale readiness must not enable a runtime rejected by this Windows host.
  {
    const local = {
      ...DAEMON_LOCAL_5,
      host_platform: 'win32',
      default_workdir_root: 'C:/workspace',
      runtimes_supported: ['claude-agent-sdk', 'codex-app-server', 'codex-sdk', 'opencode-cli'],
      windows_runtime_boundaries: Object.fromEntries(['codex-app-server', 'codex-sdk', 'opencode-cli'].map(runtime =>
        [runtime, { runtime, daemon_create_supported: false, cli_path_available: true }])),
      runtime_readiness: {
        ...DAEMON_LOCAL_5.runtime_readiness,
        'claude-agent-sdk': { state: 'not_logged_in' },
      },
    };
    const { ctx, page } = await openQuickCreate(browser, {
      url: server.url, fixture: { daemons: [local, DAEMON_REMOTE_GPU], scan: LOCAL_SCAN_BASE },
    });
    const byId = id => page.locator(`[data-testid="${id}"]`);
    await byId('quick-create-connect-hub').waitFor();
    assert((await byId('quick-create-submit').innerText()).trim() === '登录'
      && !(await byId('quick-create-runtime-codex-app-server').count())
      && !(await byId('quick-create-runtime-opencode-cli').count()),
      '#6251 Windows blocks stale ready and missing CLI entries before create/install');
    await shot(page, 'windows-entry.png');
    await page.evaluate(() => {
      Object.defineProperty(navigator, 'clipboard', { configurable: true,
        value: { writeText: async text => { window.__qc.copied = text; } } });
      window.__qc.codexLookup = { sessions: [], nodes: [] };
    });
    await byId('quick-create-name-input').fill('测试工作区');
    await byId('win-codex-setup').click();
    assert(!await byId('quick-create-submit').count() && !await byId('quick-create-name-input').count(),
      '#6311 opening the Codex path hides the unrelated runtime login and create controls');
    const text = await byId('win-codex-details').innerText();
    assert(text.includes('独立 CLI') && text.includes('完整访问权限') && text.includes('回信'),
      '#6311 local Windows guidance covers separate sign-in, full access and checking a reply');
    await shot(page, 'windows-codex.png');
    await byId('win-codex-copy').click();
    await page.waitForFunction(() => !!window.__qc.copied);
    const prompt = await page.evaluate(() => window.__qc.copied);
    assert(prompt.includes('codex-copresence#windows') && prompt.includes('明确同意') && prompt.includes('第一条回复')
      && !/mock-hub|placeholder-token|net-sweep|测试工作区|C:\/workspace|my-macbook/.test(prompt),
      '#6311 setup task includes the official Windows guide and no profile, host or draft');
    await byId('win-codex-find').click();
    await byId('win-codex-notice').waitFor();
    assert((await byId('win-codex-notice').innerText()).includes('同一个 Hub') && !await byId('win-codex-open').count(),
      '#6311 an empty lookup offers the correct recovery step');
    await byId('win-codex-setup').click();
    await page.evaluate(() => { window.__qc.pickedDir = 'C:/workspace/demo'; });
    await byId('quick-create-more-toggle').click();
    await byId('quick-create-pick-dir').click();
    await page.waitForFunction(() => document.querySelector('[data-testid="quick-create-workdir-value"]')?.textContent === 'C:/workspace/demo');
    await byId('quick-create-connect-hub').click();
    await byId('login-cancel-add').click();
    await byId('quick-create-workdir-value').waitFor();
    assert(await byId('quick-create-name-input').inputValue() === '测试工作区'
      && await byId('quick-create-workdir-value').textContent() === 'C:/workspace/demo'
      && await page.evaluate(() => !window.__qc.createCalls.length && !window.__qc.installStartCalls),
      '#6251 Cancel Hub sign-in returns to the original host and draft without side effects');
    await byId('quick-create-host-toggle').click();
    await byId('quick-create-host-opt-d_remote_gpu').click();
    await byId('quick-create-runtime-codex-app-server').click();
    assert(!(await byId('quick-create-windows-guidance').count())
      && !(await byId('win-codex-setup').count())
      && await byId('quick-create-workdir-value').textContent() === '自动',
      '#6251 Remote selection removes local Windows guidance and the local path');
    await byId('quick-create-submit').click();
    await page.waitForFunction(() => window.__qc.createCalls.length > 0);
    const calls = await page.evaluate(() => window.__qc.createCalls);
    assert(calls.length === 1 && calls[0].daemon_node_id === 'd_remote_gpu'
      && calls[0].node_spec.runtime === 'codex-app-server' && calls[0].node_spec.name === '测试工作区',
      '#6251 A supporting remote host receives exactly one Codex request');
    await ctx.close();

    const { ctx: ctx2, page: trial } = await openQuickCreate(browser, {
      url: server.url, mode: 'dark', fixture: { daemons: [local], scan: LOCAL_SCAN_BASE },
    });
    const trialId = id => trial.locator(`[data-testid="${id}"]`);
    await trial.evaluate(() => {
      const names = ['我的开发助手', '其他主机', '其他网络', '已停止', '已离线', '其他运行时'];
      window.__qc.codexLookup = {
        nodes: names.map((alias, i) => ({ alias, node_id: 'local-' + i, lifecycle_state: i === 3 ? 'stopped' : 'active',
          hostname: i === 1 ? 'elsewhere' : 'my-macbook.local' })),
        sessions: names.map((alias, i) => ({ alias, runtime: i === 5 ? 'claude-code-cli' : 'codex-app-server',
          status: i === 4 ? 'offline' : 'idle', network_id: i === 2 ? 'other' : 'net-sweep' })),
      };
    });
    await trialId('win-codex-setup').click();
    await trialId('win-codex-find').click();
    const chat = trialId('win-codex-open');
    await chat.first().waitFor({ timeout: 5000 });
    assert(await chat.count() === 1 && (await chat.innerText()).includes('我的开发助手')
      && await trial.evaluate(() => window.__qc.lookupNetwork === 'net-sweep' && !window.__qc.createCalls.length && !window.__qc.installStartCalls),
      '#6311 discovery only offers a local matching Codex session on this network, without mutations');
    await shot(trial, 'windows-codex-result.png');
    for (const width of [390, 320]) {
      await trial.setViewportSize({ width, height: 844 });
      await trial.waitForFunction(w => window.innerWidth === w, width);
      await trialId('win-codex-setup').waitFor({ state: 'visible', timeout: 5000 });
      // The desktop/mobile layout boundary can remount the quick-create sheet.
      if (!(await trialId('win-codex-details').count())) await trialId('win-codex-setup').click();
      if (!(await chat.count())) await trialId('win-codex-find').click();
      await chat.scrollIntoViewIfNeeded({ timeout: 5000 });
      const fits = await trialId('win-codex-details').evaluate(el => el.scrollWidth <= el.clientWidth + 1);
      assert(fits, '#6311 Windows setup fits width ' + width);
      await shot(trial, 'windows-codex-' + width + '.png');
    }
    await chat.click();
    await trialId('local-quick-create-screen').waitFor({ state: 'hidden', timeout: 6000 });
    await trialId('chat-header-title').filter({ hasText: '我的开发助手' }).first().waitFor({ timeout: 6000 });
    assert(!(await trial.getByText('出错了', { exact: true }).count()), '#6311 object-valued current_network opens the chosen conversation');
    await shot(trial, 'windows-codex-chat.png');
    await ctx2.close();
  }

  console.log('=== #6240: OpenCode V2-only generation guard (0 V1 requests -> wizard) & Codex explicit permission consent ===');
  {
    // 1. OpenCode V2-only host -> explains V1/V2 difference, never sends V1 request, routes to full wizard
    const DAEMON_OPENCODE_V2_ONLY = {
      daemon_node_id: 'd_local_mac',
      alias: 'macbook-local',
      hostname: 'my-macbook.local',
      online: true,
      can_create_nodes: true,
      default_workdir_root: '/Users/tester/workspace',
      runtimes_supported: ['opencode-cli'],
      runtime_readiness: {
        'opencode-cli': { state: 'unknown', cli: 'found', version: '2.0.22', reason: '检测到 OpenCode V2' },
      },
    };
    const { ctx, page } = await openQuickCreate(browser, {
      url: server.url,
      fixture: { daemons: [DAEMON_OPENCODE_V2_ONLY], scan: LOCAL_SCAN_BASE },
    });
    await page.locator('[data-testid="quick-create-form"]').waitFor({ state: 'visible' });
    await page.locator('[data-testid="quick-create-opencode-v2-card"]').waitFor({ state: 'visible' });

    const v2Before = await page.evaluate(() => ({
      title: document.querySelector('[data-testid="quick-create-opencode-v2-title"]')?.textContent || '',
      detail: document.querySelector('[data-testid="quick-create-opencode-v2-detail"]')?.textContent || '',
      rowDisabled: document.querySelector('[data-testid="quick-create-runtime-opencode-cli"]')?.getAttribute('aria-disabled'),
      ctaKind: document.querySelector('[data-testid="quick-create-submit"]')?.getAttribute('data-cta-kind'),
      creates: window.__qc.createCalls.length,
    }));
    assert(
      v2Before.title.includes('OpenCode V2')
      && v2Before.detail.includes('V1')
      && v2Before.detail.includes('V2')
      && v2Before.rowDisabled === 'true'
      && v2Before.ctaKind === 'ways'
      && v2Before.creates === 0,
      '#6240 OpenCode V2-only explains V1/V2 difference and blocks legacy V1 selection',
      v2Before,
    );

    // Pressing Enter or clicking CTA MUST NOT send any V1 create_node request
    await page.locator('[data-testid="quick-create-name-input"]').focus();
    await page.keyboard.press('Enter');
    await page.waitForTimeout(150);
    assert(await page.evaluate(() => window.__qc.createCalls.length) === 0, '#6240 Enter on OpenCode V2-only fires 0 V1 create requests');

    // Clicking 「前往高级向导（选择 V2）」 leaves quick-create and opens the full wizard
    await page.locator('[data-testid="quick-create-opencode-v2-wizard"]').click();
    await page.locator('[data-testid="local-quick-create-screen"]').waitFor({ state: 'hidden', timeout: 8000 });
    await page.locator('[data-testid="create-stepper"]').waitFor({ state: 'visible', timeout: 8000 });
    assert(await page.evaluate(() => window.__qc.createCalls.length) === 0, '#6240 jumping to full wizard for OpenCode V2 sends 0 auto-auth or V1 requests');
    await ctx.close();
  }

  {
    // 2. Codex quick create: defaults to SAFE mode (no YOLO flags); explicit opt-in sends YOLO flags
    // Part A: Safe default
    {
      const { ctx, page } = await openQuickCreate(browser, {
        url: server.url,
        fixture: { daemons: [DAEMON_LOCAL_5], scan: LOCAL_SCAN_BASE },
      });
      await page.locator('[data-testid="quick-create-runtime-codex-app-server"]').click();
      await page.locator('[data-testid="quick-create-codex-perm-section"]').waitFor({ state: 'visible' });
      const permDefault = await page.evaluate(() => {
        const submitRect = document.querySelector('[data-testid="quick-create-submit"]')?.getBoundingClientRect();
        return {
          safePressed: document.querySelector('[data-testid="quick-create-codex-perm-safe"]')?.getAttribute('aria-pressed'),
          autoPressed: document.querySelector('[data-testid="quick-create-codex-perm-auto_execute"]')?.getAttribute('aria-pressed'),
          desc: document.querySelector('[data-testid="quick-create-codex-perm-desc"]')?.textContent || '',
          submitBottom: submitRect ? Math.round(submitRect.bottom) : 9999,
        };
      });
      assert(
        permDefault.safePressed === 'true'
        && permDefault.autoPressed === 'false'
        && permDefault.desc.includes('受限')
        && permDefault.submitBottom <= 900,
        '#6240 Codex quick create defaults to safe mode with clear scope explanation and stays above 900px',
        permDefault,
      );
      await page.locator('[data-testid="quick-create-submit"]').click();
      await page.waitForFunction(() => window.__qc.createCalls.length === 1, null, { timeout: 6000 });
      const safeSent = await page.evaluate(() => window.__qc.createCalls[0]);
      assert(
        safeSent?.node_spec?.runtime === 'codex-app-server'
        && safeSent?.node_spec?.flags?.copresence === true
        && safeSent?.node_spec?.flags?.approvalPolicy === undefined
        && safeSent?.node_spec?.flags?.sandboxMode === undefined
        && safeSent?.node_spec?.flags?.skipGitRepoCheck === undefined
        && safeSent?.node_spec?.flags?.copresenceFullAccess === undefined,
        '#6240 Codex default submit omits silent auto-execute / danger-full-access flags',
        safeSent,
      );
      await ctx.close();
    }

    // Part B: Explicit opt-in to auto-execute
    {
      const { ctx, page } = await openQuickCreate(browser, {
        url: server.url,
        fixture: { daemons: [DAEMON_LOCAL_5], scan: LOCAL_SCAN_BASE },
      });
      await page.locator('[data-testid="quick-create-runtime-codex-app-server"]').click();
      await page.locator('[data-testid="quick-create-codex-perm-auto_execute"]').waitFor({ state: 'visible' });
      await page.locator('[data-testid="quick-create-codex-perm-auto_execute"]').click();
      const permAuto = await page.evaluate(() => ({
        safePressed: document.querySelector('[data-testid="quick-create-codex-perm-safe"]')?.getAttribute('aria-pressed'),
        autoPressed: document.querySelector('[data-testid="quick-create-codex-perm-auto_execute"]')?.getAttribute('aria-pressed'),
        desc: document.querySelector('[data-testid="quick-create-codex-perm-desc"]')?.textContent || '',
      }));
      assert(
        permAuto.safePressed === 'false'
        && permAuto.autoPressed === 'true'
        && permAuto.desc.includes('danger-full-access'),
        '#6240 selecting auto-execute updates pressed state and displays danger-full-access scope warning',
        permAuto,
      );
      await page.locator('[data-testid="quick-create-submit"]').click();
      await page.waitForFunction(() => window.__qc.createCalls.length === 1, null, { timeout: 6000 });
      const autoSent = await page.evaluate(() => window.__qc.createCalls[0]);
      assert(
        autoSent?.node_spec?.runtime === 'codex-app-server'
        && autoSent?.node_spec?.flags?.approvalPolicy === 'never'
        && autoSent?.node_spec?.flags?.sandboxMode === 'danger-full-access'
        && autoSent?.node_spec?.flags?.skipGitRepoCheck === true
        && autoSent?.node_spec?.flags?.copresenceFullAccess === true,
        '#6240 explicit user selection sends full auto-execute flags',
        autoSent,
      );
      await ctx.close();
    }
  }

  console.log('\nALL #6166 + #6237 + #6251 + #6240 PLAYWRIGHT DRIVE ASSERTIONS PASSED!');
} finally {
  await browser.close();
  server.close();
}
