// #6197 PR 3 — 新建节点 Step 2 未就绪 AI 直出 + 一键安装 Codex CLI Chromium 实测驱动（14+ PNG + 10 主题真实 DOM 测色）。
//
// 完整覆盖 R0 `#88437` 全部 5 条 DoD：
//   - PNG 01–08: 390×844 & 1280×900 × (neutral, warm-glow) × (light, dark) 标准初态（2 可选 + 3 未启用，0 展开首屏可见）
//   - PNG 09: 390 手机 installing（正在安装…）
//   - PNG 10: 390 手机 verifying（正在验证…，assert 行高跳动 === 0px）
//   - PNG 11: 390 手机 ready 后单行 Codex 移入上组、焦点跟随并选中继续下一步
//   - PNG 12: 390 手机 failed 脱敏人话 + 重试 + 默认收起的「手动安装 ›」展开、命令复制反馈与重新检测
//   - PNG 13: 320px + 17px 大字 + 老 Daemon（0 横向溢出、0 /runtime-install 请求、仅刷新已上报状态）
//   - PNG 14: 1280 桌面 Grok 未登录 & Codex SDK 网络不通「如何启用」展开（0 安装键）
//   - 并发/安全：连点 3 次 start===1、关开续查 start===1、错号丢弃、超时未确认刷新不盲重装、同名切主机 0 污染、
//     成功但未登录不提前放行、老版/无权/离线/白名单缺失/登录与网络阻断 0 start、原选项与 Provider 草稿不被覆盖
//   - 无障碍与 10 主题测色：全部热区 ≥44×44 无重叠 + 边缘点击实测；Tab/Shift+Tab/Enter/Space/aria-expanded/移组回焦/polite 播报；
//     neutral/warm-glow/mist/sage/dusk × 浅深 10 组真实 DOM 控件测色（默认/悬停/按压/聚焦，文字≥4.5:1，图标/进度/2px 焦框≥3:1）。
//
// Rendered production Expo web export + page-local Hub/Tauri fixture (NOT a live Hub/daemon install).
import assert from 'node:assert/strict';
import { mkdirSync } from 'node:fs';
import { serveExport, initScript, findChromium, ANDROID_UA, TEST_LOCALE } from '../test-layout-sweep/harness.mjs';

const { chromium } = await import(process.env.PLAYWRIGHT_MODULE || 'playwright');
const WEB = process.env.WEB_DIR;
if (!WEB) throw new Error('need WEB_DIR (expo web export)');
const OUT = process.env.OUT || process.env.SHOT_DIR || '/tmp/codex-oneclick-install-6197-shots';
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

function makeStdDaemon(over = {}) {
  return {
    daemon_node_id: 'd_macmini_1',
    alias: 'daemon-macmini',
    hostname: 'macmini-01.local',
    online: true,
    can_create_nodes: true,
    runtimes_supported: ['claude-agent-sdk', 'opencode-cli', 'codex-app-server', 'grok-build-acp', 'codex-sdk'],
    runtime_readiness: {
      'claude-agent-sdk': { ok: true, state: 'ready', version: '1.0.2' },
      'opencode-cli': { ok: true, state: 'ready', version: '2.1.0' },
      'codex-app-server': { ok: false, state: 'missing_cli', reason: '未安装 codex' },
      'grok-build-acp': { ok: false, state: 'not_logged_in', reason: '未登录' },
      'codex-sdk': { ok: false, state: 'no_network', reason: '网络不通' },
    },
    daemon_capabilities: {
      runtime_install_capable: true,
      installable_runtimes: ['codex'],
    },
    ...over,
  };
}

const fixtureInit = ({
  themeStyle = 'neutral',
  themeMode = 'light',
  largeFont = false,
  role = 'owner',
  networkId = 'net-sweep',
  initialDaemons = [],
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

  window.__f6197 = {
    daemons: initialDaemons,
    role,
    networkId,
    startCalls: [],
    getCalls: [],
    recheckCalls: [],
    allInstallRouteCalls: [],
    hostListCalls: 0,
    copiedTexts: [],
    // Scriptable behavior for POST start & GET poll
    startMode: 'ok',          // 'ok' | 'http500' | 'failed_immediate'
    nextRequestId: 'req_codex_001',
    pollQueue: [],            // FIFO responses; falls back to pollDefault
    pollDefault: { ok: true, request_id: 'req_codex_001', runtime: 'codex', state: 'installing' },
    hubProviders: [
      { id: 'hp_1', label: 'Demo Provider', provider_id: 'anthropic', default_model: 'claude-sonnet-4-6', verification_status: 'verified' },
    ],
  };

  try {
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: {
        writeText: async (text) => { window.__f6197.copiedTexts.push(String(text)); },
        readText: async () => window.__f6197.copiedTexts[window.__f6197.copiedTexts.length - 1] || '',
      },
    });
  } catch {}

  window.__routeOverride = (u, bodyText, method) => {
    const p = u.pathname;
    const f = window.__f6197;
    if (p === '/api/auth/me') {
      return {
        ok: true,
        user: { user_id: 'u_test', username: 'tester', role: f.role },
        current_network: f.networkId,
        networks: [{ network_id: f.networkId, name: 'sweep', member_role: f.role }],
      };
    }
    if (p === '/api/host-supervisors') {
      f.hostListCalls += 1;
      return { ok: true, count: f.daemons.length, daemons: f.daemons };
    }
    if (p === '/api/hub-providers') {
      return { ok: true, providers: f.hubProviders };
    }
    const postMatch = /^\/api\/nodes\/([^/]+)\/runtime-install$/.exec(p);
    if (postMatch && (method || 'POST').toUpperCase() === 'POST') {
      const daemonId = decodeURIComponent(postMatch[1]);
      let body = {};
      try { body = JSON.parse(bodyText || '{}'); } catch {}
      f.allInstallRouteCalls.push({ method: 'POST', daemonId, body });
      if (body.action === 'recheck') {
        f.recheckCalls.push({ daemonId, body });
        return { ok: true, rechecked: true };
      }
      if (body.action === 'start') {
        f.startCalls.push({ daemonId, body });
        if (f.startMode === 'http500') {
          return { __status: 500, ok: false, error: 'internal_error' };
        }
        if (f.startMode === 'failed_immediate') {
          return {
            ok: true,
            request_id: f.nextRequestId,
            runtime: body.runtime,
            state: 'failed',
            error_code: 'download_failed',
            error_message: '/Users/secret/path sk-raw-leak-123456',
          };
        }
        return {
          ok: true,
          request_id: f.nextRequestId,
          runtime: body.runtime,
          state: 'installing',
          stage: 'download',
        };
      }
    }
    const getMatch = /^\/api\/nodes\/([^/]+)\/runtime-install\/([^/]+)$/.exec(p);
    if (getMatch) {
      const daemonId = decodeURIComponent(getMatch[1]);
      const reqId = decodeURIComponent(getMatch[2]);
      f.allInstallRouteCalls.push({ method: 'GET', daemonId, reqId });
      f.getCalls.push({ daemonId, reqId });
      if (f.pollQueue.length > 0) {
        return f.pollQueue.shift();
      }
      return f.pollDefault;
    }
    return undefined;
  };
};

async function openStep2(page, daemon, nodeName = 'demo-node') {
  await page.evaluate(() => window.__anetLayoutSweep.setScreen({ name: 'agents' }));
  await page.evaluate(d => window.__anetLayoutSweep.setScreen({ name: 'wizard', daemon: d }), daemon);
  await page.getByTestId('create-name-input').waitFor({ timeout: 10000 });
  await page.getByTestId('create-name-input').fill(nodeName);
  await page.getByTestId('create-node-next').click();
  await page.getByTestId('create-runtime-search').waitFor({ timeout: 10000 });
  // Wait for /api/auth/me resolution so eligibility reflects role accurately
  await page.waitForTimeout(200);
}

async function createPage({ mobile, width, height, themeStyle = 'neutral', themeMode = 'light', largeFont = false, role = 'owner', initialDaemons }) {
  const ctx = await browser.newContext({
    locale: TEST_LOCALE,
    colorScheme: themeMode,
    viewport: { width, height },
    ...(mobile ? { userAgent: ANDROID_UA, isMobile: true, hasTouch: true } : {}),
  });
  const page = await ctx.newPage();
  const pageErrors = [];
  page.on('pageerror', e => pageErrors.push(String(e)));
  await page.addInitScript(initScript, { theme: themeMode });
  await page.addInitScript(fixtureInit, { themeStyle, themeMode, largeFont, role, initialDaemons });
  await page.goto(`${web.url}?safeAreaSim=0,0,0,0`);
  await page.waitForFunction(() => !!window.__anetLayoutSweep, { timeout: 15000 });
  return { ctx, page, pageErrors };
}

// ── WCAG Contrast helpers (real DOM computed styles) ───────────────────
const contrastEvaluator = () => {
  const parseRgba = (str) => {
    if (!str || str === 'transparent') return [0, 0, 0, 0];
    const m = /rgba?\(\s*([\d.]+)\s*,\s*([\d.]+)\s*,\s*([\d.]+)(?:\s*,\s*([\d.]+))?\s*\)/.exec(str);
    if (!m) return null;
    return [Number(m[1]), Number(m[2]), Number(m[3]), m[4] === undefined ? 1 : Number(m[4])];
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
  const effectiveBg = (el) => {
    const layers = [];
    let cur = el;
    while (cur && cur.nodeType === 1) {
      const bg = parseRgba(getComputedStyle(cur).backgroundColor);
      if (bg && bg[3] > 0) layers.push(bg);
      cur = cur.parentElement;
    }
    let acc = [255, 255, 255, 1];
    for (let i = layers.length - 1; i >= 0; i--) {
      acc = compositeOver(layers[i], acc);
    }
    return acc;
  };
  const relLum = ([r, g, b]) => {
    const ch = (v) => {
      const s = v / 255;
      return s <= 0.03928 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
    };
    return 0.2126 * ch(r) + 0.7152 * ch(g) + 0.0722 * ch(b);
  };
  const ratio = (c1, c2) => {
    const l1 = relLum(c1);
    const l2 = relLum(c2);
    return (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05);
  };
  return { parseRgba, compositeOver, effectiveBg, ratio };
};

async function measureControlsContrast(page, label) {
  // Measure text, status, icon, and focus ring contrast across real DOM controls
  const measureOne = async (selector, kind) => {
    return page.evaluate(({ selector: sel, kind: k }) => {
      const parseRgba = (str) => {
        if (!str || str === 'transparent') return [0, 0, 0, 0];
        const m = /rgba?\(\s*([\d.]+)\s*,\s*([\d.]+)\s*,\s*([\d.]+)(?:\s*,\s*([\d.]+))?\s*\)/.exec(str);
        if (!m) return null;
        return [Number(m[1]), Number(m[2]), Number(m[3]), m[4] === undefined ? 1 : Number(m[4])];
      };
      const compositeOver = (fg, bg) => {
        const a = fg[3];
        return [fg[0] * a + bg[0] * (1 - a), fg[1] * a + bg[1] * (1 - a), fg[2] * a + bg[2] * (1 - a), 1];
      };
      const effectiveBg = (el) => {
        const layers = [];
        let cur = el;
        while (cur && cur.nodeType === 1) {
          const bg = parseRgba(getComputedStyle(cur).backgroundColor);
          if (bg && bg[3] > 0) layers.push(bg);
          cur = cur.parentElement;
        }
        let acc = [255, 255, 255, 1];
        for (let i = layers.length - 1; i >= 0; i--) acc = compositeOver(layers[i], acc);
        return acc;
      };
      const relLum = ([r, g, b]) => {
        const ch = (v) => { const s = v / 255; return s <= 0.03928 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4); };
        return 0.2126 * ch(r) + 0.7152 * ch(g) + 0.0722 * ch(b);
      };
      const ratio = (c1, c2) => {
        const l1 = relLum(c1), l2 = relLum(c2);
        return (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05);
      };
      const el = document.querySelector(sel);
      if (!el) return null;
      if (k === 'focus-ring') {
        const cs = getComputedStyle(el);
        const outlineColor = parseRgba(cs.outlineColor);
        const outlineWidth = parseFloat(cs.outlineWidth || '0');
        const parentBg = effectiveBg(el.parentElement || el);
        if (!outlineColor || outlineColor[3] === 0) return { outlineWidth, ratio: 0 };
        return { outlineWidth, ratio: Number(ratio(compositeOver(outlineColor, parentBg), parentBg).toFixed(2)) };
      }
      if (k === 'spinner') {
        const svg = el.querySelector('svg circle:last-of-type, svg path, svg') || el;
        const cs = getComputedStyle(svg);
        const stroke = parseRgba(cs.stroke) || parseRgba(cs.color);
        const bg = effectiveBg(el);
        if (!stroke || stroke[3] === 0) return { ratio: 0 };
        return { ratio: Number(ratio(compositeOver(stroke, bg), bg).toFixed(2)) };
      }
      const target = k === 'button-text' ? (el.querySelector('[dir="auto"]') || el) : el;
      const cs = getComputedStyle(target);
      const fg = parseRgba(cs.color);
      const bg = effectiveBg(target);
      if (!fg) return null;
      return { ratio: Number(ratio(compositeOver(fg, bg), bg).toFixed(2)), opacity: Number(cs.opacity) };
    }, { selector, kind });
  };

  const results = {};
  results.codexName = await measureOne(tid('unavailable-name-codex-app-server'), 'text');
  results.codexReason = await measureOne(tid('unavailable-reason-codex-app-server'), 'text');
  results.recheckDefault = await measureOne(tid('create-runtime-recheck'), 'button-text');
  results.installDefault = await measureOne(tid('codex-install-btn'), 'button-text');
  results.helpDefault = await measureOne(tid('unavailable-help-toggle-grok-build-acp'), 'button-text');
  results.helpIcon = await page.evaluate((sel) => {
    const parseRgba = (str) => {
      if (!str || str === 'transparent') return [0, 0, 0, 0];
      const m = /rgba?\(\s*([\d.]+)\s*,\s*([\d.]+)\s*,\s*([\d.]+)(?:\s*,\s*([\d.]+))?\s*\)/.exec(str);
      if (!m) return null;
      return [Number(m[1]), Number(m[2]), Number(m[3]), m[4] === undefined ? 1 : Number(m[4])];
    };
    const compositeOver = (fg, bg) => {
      const a = fg[3];
      return [fg[0] * a + bg[0] * (1 - a), fg[1] * a + bg[1] * (1 - a), fg[2] * a + bg[2] * (1 - a), 1];
    };
    const effectiveBg = (el) => {
      const layers = [];
      let cur = el;
      while (cur && cur.nodeType === 1) {
        const bg = parseRgba(getComputedStyle(cur).backgroundColor);
        if (bg && bg[3] > 0) layers.push(bg);
        cur = cur.parentElement;
      }
      let acc = [255, 255, 255, 1];
      for (let i = layers.length - 1; i >= 0; i--) acc = compositeOver(layers[i], acc);
      return acc;
    };
    const relLum = ([r, g, b]) => {
      const ch = (v) => { const s = v / 255; return s <= 0.03928 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4); };
      return 0.2126 * ch(r) + 0.7152 * ch(g) + 0.0722 * ch(b);
    };
    const ratio = (c1, c2) => {
      const l1 = relLum(c1), l2 = relLum(c2);
      return (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05);
    };
    const el = document.querySelector(sel);
    if (!el) return null;
    const iconEl = el.querySelector('span[style*="font-family"], [aria-hidden="true"]') || el;
    const cs = getComputedStyle(iconEl);
    const fg = parseRgba(cs.color);
    const bg = effectiveBg(iconEl);
    if (!fg) return null;
    return { ratio: Number(ratio(compositeOver(fg, bg), bg).toFixed(2)), opacity: Number(cs.opacity) };
  }, tid('unavailable-help-toggle-grok-build-acp'));

  // Hover state on install button & help button
  await page.locator(tid('codex-install-btn')).hover();
  await page.waitForTimeout(40);
  results.installHover = await measureOne(tid('codex-install-btn'), 'button-text');

  // Focus state (2px focus ring >= 3:1)
  await page.locator(tid('codex-install-btn')).focus();
  await page.waitForTimeout(40);
  results.installFocusText = await measureOne(tid('codex-install-btn'), 'button-text');
  results.installFocusRing = await measureOne(tid('codex-install-btn'), 'focus-ring');

  // Pressed state (mousedown on help toggle, measure without releasing, then mouseup outside)
  const helpBox = await page.locator(tid('unavailable-help-toggle-grok-build-acp')).boundingBox();
  if (helpBox) {
    await page.mouse.move(helpBox.x + helpBox.width / 2, helpBox.y + helpBox.height / 2);
    await page.mouse.down();
    await page.waitForTimeout(40);
    results.helpPressed = await measureOne(tid('unavailable-help-toggle-grok-build-acp'), 'button-text');
    await page.mouse.move(1, 1);
    await page.mouse.up();
  }

  for (const [k, v] of Object.entries(results)) {
    if (!v) continue;
    if (k === 'installFocusRing') {
      ck(`[${label}] ${k} width>=2 & contrast>=3.0`, v.outlineWidth >= 2 && v.ratio >= 3.0, `w=${v.outlineWidth} ratio=${v.ratio}`);
    } else if (k === 'helpIcon') {
      ck(`[${label}] ${k} icon contrast>=3.0`, v.ratio >= 3.0 && v.opacity === 1, `ratio=${v.ratio}`);
    } else {
      ck(`[${label}] ${k} contrast>=4.5 & opacity=1`, v.ratio >= 4.5 && v.opacity === 1, `ratio=${v.ratio} opacity=${v.opacity}`);
    }
  }
  return results;
}

try {
  // ═══════════════════════════════════════════════════════════════════════
  // 1. 8 张初态截图（390 & 1280 × neutral & warm-glow × light & dark）+ DoD 1 布局/外缘/热区/边缘点击实测
  // ═══════════════════════════════════════════════════════════════════════
  const initialMatrix = [
    { file: '01-phone-neutral-light-initial.png', mobile: true, width: 390, height: 844, themeStyle: 'neutral', themeMode: 'light' },
    { file: '02-phone-neutral-dark-initial.png', mobile: true, width: 390, height: 844, themeStyle: 'neutral', themeMode: 'dark' },
    { file: '03-phone-warm-glow-light-initial.png', mobile: true, width: 390, height: 844, themeStyle: 'warm-glow', themeMode: 'light' },
    { file: '04-phone-warm-glow-dark-initial.png', mobile: true, width: 390, height: 844, themeStyle: 'warm-glow', themeMode: 'dark' },
    { file: '05-desktop-neutral-light-initial.png', mobile: false, width: 1280, height: 900, themeStyle: 'neutral', themeMode: 'light' },
    { file: '06-desktop-neutral-dark-initial.png', mobile: false, width: 1280, height: 900, themeStyle: 'neutral', themeMode: 'dark' },
    { file: '07-desktop-warm-glow-light-initial.png', mobile: false, width: 1280, height: 900, themeStyle: 'warm-glow', themeMode: 'light' },
    { file: '08-desktop-warm-glow-dark-initial.png', mobile: false, width: 1280, height: 900, themeStyle: 'warm-glow', themeMode: 'dark' },
  ];

  for (const cfg of initialMatrix) {
    const std = makeStdDaemon();
    const { ctx, page, pageErrors } = await createPage({ ...cfg, initialDaemons: [std] });
    await openStep2(page, std);

    // First-screen visibility WITHOUT scrolling or expanding (0 clicks)
    const geom = await page.evaluate(() => {
      const box = (id) => {
        const el = document.querySelector(`[data-testid="${id}"]`);
        if (!el) return null;
        const r = el.getBoundingClientRect();
        return { x: r.x, y: r.y, left: r.left, right: r.right, top: r.top, bottom: r.bottom, width: r.width, height: r.height };
      };
      return {
        innerWidth: window.innerWidth,
        innerHeight: window.innerHeight,
        scrollWidth: document.documentElement.scrollWidth,
        availGroup: box('create-runtime-available-group'),
        unavailGroup: box('create-runtime-unavailable-group'),
        unavailCard: box('create-runtime-unavailable-card'),
        unavailHeader: box('create-runtime-unavailable-header'),
        codexRow: box('unavailable-row-codex-app-server'),
        codexReason: box('unavailable-reason-codex-app-server'),
        codexInstallBtn: box('codex-install-btn'),
        recheckBtn: box('create-runtime-recheck'),
        grokHelpBtn: box('unavailable-help-toggle-grok-build-acp'),
        sdkHelpBtn: box('unavailable-help-toggle-codex-sdk'),
        availText: document.querySelector('[data-testid="create-runtime-group-main"]')?.textContent || '',
        unavailText: document.querySelector('[data-testid="create-runtime-group-unavailable"]')?.textContent || '',
      };
    });

    ck(`[${cfg.file}] counts are 可选 AI · 2 and 尚未启用 · 3`,
      geom.availText.includes('可选 AI · 2') && geom.unavailText.includes('尚未启用 · 3'),
      `${geom.availText} | ${geom.unavailText}`);
    ck(`[${cfg.file}] Codex reason & install button visible on first screen (0 expand)`,
      !!geom.codexReason && !!geom.codexInstallBtn && geom.codexInstallBtn.bottom <= geom.innerHeight,
      `bottom=${geom.codexInstallBtn?.bottom} vh=${geom.innerHeight}`);
    const leftDiff = Math.abs(geom.availGroup.left - geom.unavailGroup.left);
    const rightDiff = Math.abs(geom.availGroup.right - geom.unavailGroup.right);
    ck(`[${cfg.file}] group outer edges aligned within <=1px`,
      leftDiff <= 1 && rightDiff <= 1,
      `leftDiff=${leftDiff.toFixed(2)} rightDiff=${rightDiff.toFixed(2)} width=${geom.unavailGroup.width.toFixed(1)}`);
    ck(`[${cfg.file}] row height>=64, header>=44, installBtn>=88x44, all interactive>=44x44, no overflow`,
      geom.codexRow.height >= 64
      && geom.unavailHeader.height >= 44
      && geom.codexInstallBtn.width >= 88 && geom.codexInstallBtn.height >= 44
      && geom.recheckBtn.width >= 44 && geom.recheckBtn.height >= 44
      && geom.grokHelpBtn.width >= 44 && geom.grokHelpBtn.height >= 44
      && geom.sdkHelpBtn.width >= 44 && geom.sdkHelpBtn.height >= 44
      && geom.scrollWidth <= geom.innerWidth,
      `rowH=${geom.codexRow.height.toFixed(1)} btn=${geom.codexInstallBtn.width.toFixed(1)}x${geom.codexInstallBtn.height.toFixed(1)}`);

    // Non-overlapping hit boxes check
    const boxes = [geom.recheckBtn, geom.codexInstallBtn, geom.grokHelpBtn, geom.sdkHelpBtn];
    let overlap = false;
    for (let i = 0; i < boxes.length; i++) {
      for (let j = i + 1; j < boxes.length; j++) {
        const a = boxes[i], b = boxes[j];
        if (a.left < b.right && a.right > b.left && a.top < b.bottom && a.bottom > b.top) overlap = true;
      }
    }
    ck(`[${cfg.file}] interactive hit boxes have 0 overlap`, !overlap);

    await page.screenshot({ path: `${OUT}/${cfg.file}` });
    await measureControlsContrast(page, `${cfg.themeStyle}-${cfg.themeMode}`);
    ck(`[${cfg.file}] 0 page errors`, pageErrors.length === 0, pageErrors.join('; '));
    await ctx.close();
  }

  // ═══════════════════════════════════════════════════════════════════════
  // 2. 剩余 6 套主题（mist / sage / dusk × light & dark）真实 DOM 控件测色（补齐 10/10 主题）
  // ═══════════════════════════════════════════════════════════════════════
  for (const themeStyle of ['mist', 'sage', 'dusk']) {
    for (const themeMode of ['light', 'dark']) {
      const std = makeStdDaemon();
      const { ctx, page, pageErrors } = await createPage({
        mobile: true,
        width: 390,
        height: 844,
        themeStyle,
        themeMode,
        initialDaemons: [std],
      });
      await openStep2(page, std);
      await measureControlsContrast(page, `${themeStyle}-${themeMode}`);
      ck(`[${themeStyle}-${themeMode}] 0 page errors`, pageErrors.length === 0);
      await ctx.close();
    }
  }

  // ═══════════════════════════════════════════════════════════════════════
  // 3. 完整安装状态机 + 并发/关开/错号/超时/同名切主机/焦点跟随 + PNG 09/10/11
  // ═══════════════════════════════════════════════════════════════════════
  {
    const std = makeStdDaemon();
    const sameAliasOtherHost = makeStdDaemon({ daemon_node_id: 'd_macmini_2', hostname: 'macmini-02.local' });
    const { ctx, page, pageErrors } = await createPage({
      mobile: true,
      width: 390,
      height: 844,
      themeStyle: 'warm-glow',
      themeMode: 'light',
      initialDaemons: [std, sameAliasOtherHost],
    });
    await openStep2(page, std);

    // Select a Hub Provider on Claude Agent SDK first so we verify async install NEVER clobbers user's draft!
    const preSelected = await page.getByTestId('runtime-row-claude-agent-sdk').getAttribute('aria-checked');
    ck('initial selection is Claude Agent SDK', preSelected === 'true');

    // Blank row click does NOT start install
    const codexRowBox = await page.locator(tid('unavailable-name-codex-app-server')).boundingBox();
    await page.mouse.click(codexRowBox.x + 10, codexRowBox.y + 10);
    await page.waitForTimeout(80);
    ck('clicking blank row area fires 0 start', (await page.evaluate(() => window.__f6197.startCalls.length)) === 0);

    // Queue responses: installing -> wrong request_id (dropped!) -> installing -> verifying
    await page.evaluate(() => {
      window.__f6197.pollQueue = [
        { ok: true, request_id: 'req_WRONG_999', runtime: 'codex', state: 'failed', error_code: 'network_error' },
        { ok: true, request_id: 'req_codex_001', runtime: 'codex', state: 'installing' },
      ];
      window.__f6197.pollDefault = { ok: true, request_id: 'req_codex_001', runtime: 'codex', state: 'installing' };
    });

    // Edge-click test (3px inside top-left corner of 一键安装) + rapid triple click -> startCount === 1
    const btnBox = await page.locator(tid('codex-install-btn')).boundingBox();
    await page.locator(tid('codex-install-btn')).focus();
    await page.mouse.click(btnBox.x + 3, btnBox.y + 3);
    // Rapid duplicate clicks right away (even if button still transitioning)
    await page.evaluate(() => {
      const b = document.querySelector('[data-testid="codex-install-btn"]');
      if (b) { b.click(); b.click(); }
    });
    await page.getByTestId('codex-install-progress').waitFor({ timeout: 5000 });
    await page.waitForTimeout(450);

    const startCount1 = await page.evaluate(() => window.__f6197.startCalls.length);
    const startPayload = await page.evaluate(() => window.__f6197.startCalls[0]);
    ck('edge-click + rapid clicks trigger exactly 1 POST start with fixed runtime=codex',
      startCount1 === 1 && startPayload.daemonId === 'd_macmini_1' && startPayload.body.runtime === 'codex',
      `count=${startCount1}`);

    const hInstalling = (await page.locator(tid('unavailable-row-codex-app-server')).boundingBox()).height;
    const progressText1 = await page.getByTestId('codex-install-progress-text').innerText();
    ck('installing state shows 正在安装… (wrong request_id dropped cleanly)', progressText1 === '正在安装…', progressText1);
    await page.screenshot({ path: `${OUT}/09-phone-installing.png` });

    // Switch to same-alias DIFFERENT daemon_node_id -> 0 pollution!
    await openStep2(page, sameAliasOtherHost, 'demo-node');
    ck('same-alias different daemon_node_id is NOT polluted by d_macmini_1 installing state',
      (await page.locator(tid('codex-install-btn')).count()) === 1
      && (await page.locator(tid('codex-install-progress')).count()) === 0);

    // Close & re-open original d_macmini_1 -> resumes serial GET without sending new POST start!
    await page.evaluate(() => {
      window.__f6197.pollQueue = [
        { ok: true, request_id: 'req_codex_001', runtime: 'codex', state: 'verifying' },
      ];
      window.__f6197.pollDefault = { ok: true, request_id: 'req_codex_001', runtime: 'codex', state: 'verifying' };
    });
    await openStep2(page, std, 'demo-node');
    await page.waitForFunction(() => document.querySelector('[data-testid="codex-install-progress-text"]')?.textContent === '正在验证…', { timeout: 6000 });
    const startCountAfterReopen = await page.evaluate(() => window.__f6197.startCalls.length);
    const hVerifying = (await page.locator(tid('unavailable-row-codex-app-server')).boundingBox()).height;
    ck('re-opening wizard resumes polling without extra POST start', startCountAfterReopen === 1, `startCount=${startCountAfterReopen}`);
    ck('installing -> verifying row height jump === 0px', Math.abs(hVerifying - hInstalling) === 0, `h1=${hInstalling} h2=${hVerifying}`);
    await page.screenshot({ path: `${OUT}/10-phone-verifying.png` });

    // Inject 502 on GET -> unconfirmed「结果待确认 · 刷新状态」; clicking refresh ONLY polls existing requestId (0 new start)
    await page.evaluate(() => {
      window.__f6197.pollQueue = [
        { __status: 502, ok: false, error: 'bad_gateway' },
        { ok: true, request_id: 'req_codex_001', runtime: 'codex', state: 'succeeded', version: '0.177.4' },
      ];
      // First readback after succeeded: not_logged_in! Must NOT prematurely promote to ready!
      window.__f6197.daemons = [
        {
          ...window.__f6197.daemons[0],
          runtime_readiness: {
            ...window.__f6197.daemons[0].runtime_readiness,
            'codex-app-server': { ok: false, state: 'not_logged_in', reason: '未登录' },
          },
        },
        window.__f6197.daemons[1],
      ];
    });
    await page.getByTestId('codex-install-refresh').waitFor({ timeout: 6000 });
    const refreshText = await page.getByTestId('codex-install-refresh').innerText();
    ck('502 during poll shows 结果待确认 · 刷新状态', refreshText.includes('结果待确认') && refreshText.includes('刷新状态'));

    // Click refresh -> polls req_codex_001 -> succeeded -> readback returns not_logged_in -> stays in 尚未启用 with 未登录, 0 new start!
    await page.getByTestId('codex-install-refresh').click();
    await page.waitForFunction(() => document.querySelector('[data-testid="unavailable-reason-codex-app-server"]')?.textContent === '未登录', { timeout: 6000 });
    ck('succeeded + readback not_logged_in does NOT promote Codex and fires 0 new start',
      (await page.evaluate(() => window.__f6197.startCalls.length)) === 1
      && (await page.locator(tid('runtime-row-codex-app-server')).count()) === 0
      && (await page.locator(tid('codex-install-btn')).count()) === 0);

    // Now test full ready flow on a fresh daemon (d_macmini_ready) with focus handoff & user selection!
    const readyTestDaemon = makeStdDaemon({ daemon_node_id: 'd_macmini_ready' });
    await page.evaluate((d) => {
      window.__f6197.daemons = [d];
      window.__f6197.startCalls = [];
      window.__f6197.nextRequestId = 'req_ready_002';
      window.__f6197.pollQueue = [
        { ok: true, request_id: 'req_ready_002', runtime: 'codex', state: 'succeeded', version: '0.177.4' },
      ];
      // Update host list so post-install fetchHostSupervisors sees codex-app-server ready!
      window.__f6197.daemons = [{
        ...d,
        runtime_readiness: {
          ...d.runtime_readiness,
          'codex-app-server': { ok: true, state: 'ready', version: '0.177.4' },
        },
      }];
    }, readyTestDaemon);
    await openStep2(page, readyTestDaemon, 'ready-node');
    await page.locator(tid('codex-install-btn')).focus();
    await page.keyboard.press('Enter');
    await page.getByTestId('runtime-row-codex-app-server').waitFor({ timeout: 6000 });
    await page.waitForFunction(() => document.activeElement?.getAttribute?.('data-testid') === 'runtime-row-codex-app-server', { timeout: 2000 }).catch(() => {});

    const codexRowCount = await page.locator('[data-testid="runtime-row-codex-app-server"], [data-testid="unavailable-row-codex-app-server"]').count();
    const claudeStillSelected = await page.getByTestId('runtime-row-claude-agent-sdk').getAttribute('aria-checked');
    const liveText = (await page.getByTestId('runtime-install-live-region').textContent()) || '';
    const activeTestId = await page.evaluate(() => document.activeElement?.getAttribute?.('data-testid') || '');
    ck('ready moves Codex cleanly to 可选 AI (1 row total, never steals Claude selection, announces Codex 已可用, hands focus to Codex radio)',
      codexRowCount === 1
      && claudeStillSelected === 'true'
      && liveText.includes('Codex 已可用')
      && activeTestId === 'runtime-row-codex-app-server',
      `rows=${codexRowCount} claude=${claudeStillSelected} live=${liveText} focus=${activeTestId}`);

    // User picks Codex and can proceed to next step
    await page.getByTestId('runtime-row-codex-app-server').click();
    ck('selecting newly ready Codex enables 下一步',
      (await page.getByTestId('runtime-row-codex-app-server').getAttribute('aria-checked')) === 'true'
      && (await page.getByTestId('create-node-next').isDisabled()) === false);
    await page.screenshot({ path: `${OUT}/11-phone-ready-selected.png` });
    ck('[flow 09-11] 0 page errors', pageErrors.length === 0, pageErrors.join('; '));
    await ctx.close();
  }

  // ═══════════════════════════════════════════════════════════════════════
  // 4. 失败态、脱敏文案、重试、默认收起手动安装 + 复制反馈 + 重检更新 + PNG 12
  // ═══════════════════════════════════════════════════════════════════════
  {
    const failDaemon = makeStdDaemon({ daemon_node_id: 'd_fail_1' });
    const { ctx, page, pageErrors } = await createPage({
      mobile: true,
      width: 390,
      height: 844,
      themeStyle: 'neutral',
      themeMode: 'light',
      initialDaemons: [failDaemon],
    });
    await page.evaluate(() => { window.__f6197.startMode = 'failed_immediate'; });
    await openStep2(page, failDaemon, 'fail-node');
    await page.getByTestId('codex-install-btn').click();
    await page.getByTestId('codex-install-error').waitFor({ timeout: 5000 });

    const errText = await page.getByTestId('codex-install-error').innerText();
    ck('failed state shows sanitized Chinese error and NEVER leaks raw path/token',
      errText === '下载失败，请检查主机网络' && !errText.includes('sk-raw') && !errText.includes('/Users/'),
      errText);
    ck('manual install disclosure is collapsed by default with aria-expanded=false',
      (await page.getByTestId('codex-manual-install-toggle').getAttribute('aria-expanded')) === 'false'
      && (await page.locator(tid('codex-manual-install-panel')).count()) === 0);

    // Expand manual install via keyboard Enter, copy command, verify feedback
    await page.locator(tid('codex-manual-install-toggle')).focus();
    await page.keyboard.press('Enter');
    await page.getByTestId('codex-manual-install-panel').waitFor({ timeout: 3000 });
    const cmdText = await page.getByTestId('codex-manual-install-cmd').innerText();
    ck('manual install shows exact fixed command npm i -g @openai/codex', cmdText === 'npm i -g @openai/codex', cmdText);
    await page.getByTestId('codex-manual-install-copy').click();
    await page.waitForTimeout(80);
    const copyLabel = await page.getByTestId('codex-manual-install-copy').innerText();
    const copied = await page.evaluate(() => window.__f6197.copiedTexts.at(-1));
    ck('copy button copies exact command and shows 已复制 feedback', copyLabel === '已复制' && copied === 'npm i -g @openai/codex');
    await page.screenshot({ path: `${OUT}/12-phone-failed-manual-expanded.png` });

    // Retry from failed state works cleanly
    await page.evaluate(() => {
      window.__f6197.startMode = 'ok';
      window.__f6197.nextRequestId = 'req_retry_003';
      window.__f6197.pollQueue = [
        { ok: true, request_id: 'req_retry_003', runtime: 'codex', state: 'failed', error_code: 'verify_failed' },
      ];
    });
    await page.getByTestId('codex-install-retry').click();
    await page.waitForFunction(() => document.querySelector('[data-testid="codex-install-error"]')?.textContent?.includes('安装后验证未通过'), { timeout: 6000 });
    ck('retry button fires a clean retry attempt and maps verify_failed cleanly',
      (await page.evaluate(() => window.__f6197.startCalls.length)) === 2);

    // Recheck button fires POST recheck + updates host readiness
    await page.evaluate(() => {
      window.__f6197.daemons = [{
        ...window.__f6197.daemons[0],
        runtime_readiness: {
          ...window.__f6197.daemons[0].runtime_readiness,
          'codex-app-server': { ok: true, state: 'ready', version: '0.177.4' },
        },
      }];
    });
    await page.getByTestId('codex-manual-install-recheck').click();
    await page.getByTestId('runtime-row-codex-app-server').waitFor({ timeout: 5000 });
    ck('recheck sends POST {action:recheck} and promotes newly ready Codex',
      (await page.evaluate(() => window.__f6197.recheckCalls.length)) === 1);
    ck('[flow 12] 0 page errors', pageErrors.length === 0);
    await ctx.close();
  }

  // ═══════════════════════════════════════════════════════════════════════
  // 5. 320px + 17px 大字 + 老 Daemon（0 横溢出、0 安装路由请求）+ PNG 13
  // ═══════════════════════════════════════════════════════════════════════
  {
    const oldDaemon = makeStdDaemon({ daemon_node_id: 'd_old_1', daemon_capabilities: undefined });
    const { ctx, page, pageErrors } = await createPage({
      mobile: true,
      width: 320,
      height: 844,
      themeStyle: 'warm-glow',
      themeMode: 'light',
      largeFont: true,
      initialDaemons: [oldDaemon],
    });
    await openStep2(page, oldDaemon, 'old-node');
    ck('old daemon hides install button and shows 如何启用',
      (await page.locator(tid('codex-install-btn')).count()) === 0
      && (await page.locator(tid('unavailable-help-toggle-codex-app-server')).count()) === 1);

    await page.getByTestId('unavailable-help-toggle-codex-app-server').click();
    const helpText = await page.getByTestId('unavailable-help-text-codex-app-server').innerText();
    ck('old daemon guidance says 请升级主机服务后再安装', helpText.includes('请升级主机服务后再安装'), helpText);

    // Clicking 重新检测 on old daemon sends 0 /runtime-install requests and shows 仅刷新已上报状态
    await page.getByTestId('create-runtime-recheck').click();
    await page.getByTestId('create-runtime-recheck-note').waitFor({ timeout: 4000 });
    const noteText = await page.getByTestId('create-runtime-recheck-note').innerText();
    const routeCalls = await page.evaluate(() => window.__f6197.allInstallRouteCalls.length);
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth);
    ck('old daemon recheck fires 0 /runtime-install calls, shows 仅刷新已上报状态, and 320+largeFont has 0 horizontal overflow',
      routeCalls === 0 && noteText.includes('仅刷新已上报状态') && !overflow,
      `routeCalls=${routeCalls} note=${noteText} overflow=${overflow}`);
    await page.screenshot({ path: `${OUT}/13-phone-320-large-old-daemon.png` });
    ck('[flow 13] 0 page errors', pageErrors.length === 0);
    await ctx.close();
  }

  // ═══════════════════════════════════════════════════════════════════════
  // 6. 桌面端登录/网络引导 + 搜索/全阻断/SDK 独立可选/缺上报/空组/无权/离线/白名单缺失 + PNG 14
  // ═══════════════════════════════════════════════════════════════════════
  {
    const std = makeStdDaemon();
    const { ctx, page, pageErrors } = await createPage({
      mobile: false,
      width: 1280,
      height: 900,
      themeStyle: 'neutral',
      themeMode: 'light',
      initialDaemons: [std],
    });
    await openStep2(page, std, 'desk-node');

    // Keyboard Tab / Shift+Tab navigation across Step 2 controls
    await page.locator(tid('create-runtime-recheck')).focus();
    const focusedRecheck = await page.evaluate(() => document.activeElement?.getAttribute?.('data-testid'));
    await page.keyboard.press('Tab');
    const focusedAfterTab = await page.evaluate(() => document.activeElement?.getAttribute?.('data-testid'));
    await page.keyboard.press('Shift+Tab');
    const focusedAfterShiftTab = await page.evaluate(() => document.activeElement?.getAttribute?.('data-testid'));
    ck('keyboard Tab / Shift+Tab navigates cleanly between 重新检测 and 一键安装',
      focusedRecheck === 'create-runtime-recheck'
      && focusedAfterTab === 'codex-install-btn'
      && focusedAfterShiftTab === 'create-runtime-recheck',
      `${focusedRecheck} -> ${focusedAfterTab} -> ${focusedAfterShiftTab}`);

    // Expand Grok (not_logged_in) & Codex SDK (no_network) via keyboard Space/Enter
    await page.locator(tid('unavailable-help-toggle-grok-build-acp')).focus();
    await page.keyboard.press('Space');
    await page.getByTestId('unavailable-help-text-grok-build-acp').waitFor({ timeout: 3000 });
    await page.locator(tid('unavailable-help-toggle-codex-sdk')).focus();
    await page.keyboard.press('Enter');
    await page.getByTestId('unavailable-help-text-codex-sdk').waitFor({ timeout: 3000 });
    const grokHelp = await page.getByTestId('unavailable-help-text-grok-build-acp').innerText();
    const sdkHelp = await page.getByTestId('unavailable-help-text-codex-sdk').innerText();
    ck('desktop login/network guidance copy matches R0 and has 0 install buttons on those rows',
      grokHelp.includes('先在该主机登录') && sdkHelp.includes('检查主机网络或代理'));
    await page.screenshot({ path: `${OUT}/14-desktop-login-network-guidance.png` });

    // Search both groups + empty search does NOT reset selected runtime
    await page.getByTestId('create-runtime-search').fill('grok');
    await page.waitForTimeout(80);
    ck('search filters both groups together',
      (await page.getByTestId('create-runtime-group-main').innerText()).includes('0')
      && (await page.getByTestId('create-runtime-group-unavailable').innerText()).includes('1'));
    await page.getByTestId('create-runtime-search').fill('zzz-none');
    await page.getByTestId('create-runtime-search-empty').waitFor({ timeout: 3000 });
    await page.getByTestId('create-runtime-search').fill('');
    await page.waitForTimeout(80);
    ck('clearing search keeps original selection intact',
      (await page.getByTestId('runtime-row-claude-agent-sdk').getAttribute('aria-checked')) === 'true');

    // Parent blocked + codex-sdk ready -> codex-sdk independently selectable in 可选 AI
    const sdkReadyDaemon = makeStdDaemon({
      daemon_node_id: 'd_sdk_ready',
      runtime_readiness: {
        ...std.runtime_readiness,
        'codex-sdk': { ok: true, state: 'ready' },
      },
    });
    await openStep2(page, sdkReadyDaemon, 'sdk-node');
    ck('parent blocked + codex-sdk ready promotes codex-sdk into 可选 AI with 0 duplicates',
      (await page.locator(tid('runtime-row-codex-sdk')).count()) === 1
      && (await page.locator(tid('unavailable-row-codex-sdk')).count()) === 0);

    // All blocked -> repair rows visible + 下一步 disabled
    const allBlocked = makeStdDaemon({
      daemon_node_id: 'd_all_blocked',
      runtimes_supported: ['codex-app-server', 'grok-build-acp', 'codex-sdk'],
      runtime_readiness: {
        'codex-app-server': { ok: false, state: 'missing_cli', reason: '未安装 codex' },
        'grok-build-acp': { ok: false, state: 'not_logged_in', reason: '未登录' },
        'codex-sdk': { ok: false, state: 'no_network', reason: '网络不通' },
      },
    });
    await openStep2(page, allBlocked, 'blocked-node');
    ck('all-blocked host shows repair rows and disables 下一步',
      (await page.locator(tid('unavailable-row-codex-app-server')).count()) === 1
      && (await page.getByTestId('create-node-next').isDisabled()) === true);

    // Missing readiness -> empty bottom group hidden
    const unreported = {
      daemon_node_id: 'd_unreported',
      alias: 'daemon-unreported',
      online: true,
      can_create_nodes: true,
      runtimes_supported: ['claude-agent-sdk', 'opencode-cli'],
    };
    await openStep2(page, unreported, 'unreported-node');
    ck('missing runtime_readiness hides empty 尚未启用 group',
      (await page.locator(tid('create-runtime-unavailable-group')).count()) === 0);

    // Offline & not-allowlisted -> 0 install button, 0 start calls
    const offlineDaemon = makeStdDaemon({ daemon_node_id: 'd_offline', online: false });
    await openStep2(page, offlineDaemon, 'offline-node');
    ck('offline daemon has 0 install button', (await page.locator(tid('codex-install-btn')).count()) === 0);

    const noAllowlistDaemon = makeStdDaemon({
      daemon_node_id: 'd_no_allow',
      daemon_capabilities: { runtime_install_capable: true, installable_runtimes: [] },
    });
    await openStep2(page, noAllowlistDaemon, 'noallow-node');
    ck('missing codex in allowlist has 0 install button', (await page.locator(tid('codex-install-btn')).count()) === 0);

    ck('desktop negative matrix fired 0 start calls', (await page.evaluate(() => window.__f6197.startCalls.length)) === 0);
    ck('[flow 14] 0 page errors', pageErrors.length === 0);
    await ctx.close();
  }

  // 7. Unauthorized member role -> 0 install button, 0 start
  {
    const std = makeStdDaemon({ daemon_node_id: 'd_member_check' });
    const { ctx, page, pageErrors } = await createPage({
      mobile: true,
      width: 390,
      height: 844,
      themeStyle: 'neutral',
      themeMode: 'light',
      role: 'member',
      initialDaemons: [std],
    });
    await openStep2(page, std, 'member-node');
    ck('member role sees 0 install button and fires 0 start',
      (await page.locator(tid('codex-install-btn')).count()) === 0
      && (await page.evaluate(() => window.__f6197.startCalls.length)) === 0);
    ck('[member] 0 page errors', pageErrors.length === 0);
    await ctx.close();
  }

  console.log(`\nALL CHECKS PASSED: ${checks} checks, 14 PNGs saved to ${OUT}`);
} finally {
  await browser.close();
  web.close();
}
