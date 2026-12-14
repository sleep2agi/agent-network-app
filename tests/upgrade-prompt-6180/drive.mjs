// #6180 — Real Chromium verification of redesigned OpenCode V2 node upgrade prompt
// Covers all 5 DoD items from 通信设计师 R0 spec (#88266):
//   DoD #1: 390x844 & 1280x900 neutral/warm-glow light/dark PNGs, height <= 320, footer gap 16–20, 0px checking jump
//   DoD #2: Stacked title/alias, <=2-line calm copy, no orange/legacy/disabled button, 320px/xlarge/English/long-alias 0 overflow
//   DoD #3: 0 Provider/cred/apply RPCs on preview.238, 1 in-flight on rapid clicks, still_outdated/failed/wrong-node/late-switch/upgraded
//   DoD #4: Modal, NodeDetail embedded, HubProviderManagement list; scrollable catalog/form; >=44x44 targets; Tab trap, Enter/Space, Esc focus restore, live region
//   DoD #5: All 5 themes (neutral/warm-glow/mist/sage/dusk) x light/dark computed RGB contrast >= 4.5:1 text & >= 3:1 icon/focus ring
import { mkdirSync, writeFileSync } from 'node:fs';
import { serveExport, initScript, findChromium, TEST_LOCALE, ANDROID_UA } from '../test-layout-sweep/harness.mjs';

const { chromium } = await import(process.env.PLAYWRIGHT_MODULE || 'playwright');
const WEB = process.env.WEB_DIR;
const OUT = process.env.OUT;
if (!WEB || !OUT) throw new Error('WEB_DIR and OUT are required');
mkdirSync(OUT, { recursive: true });

const THEMES = ['neutral', 'warm-glow', 'mist', 'sage', 'dusk'];
const MODES = ['light', 'dark'];
const SHOT_THEMES = ['neutral', 'warm-glow'];

let passed = 0;
let failed = 0;
const report = [];
const pngIndex = [];
const telemetry = [];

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
  await page.screenshot({ path: `${OUT}/${file}` });
  pngIndex.push({ file, desc });
}

const r1 = (n) => Math.round(n * 10) / 10;

function parseRgba(str) {
  const m = /rgba?\(\s*([\d.]+)\s*,\s*([\d.]+)\s*,\s*([\d.]+)(?:\s*,\s*([\d.]+))?/.exec(String(str || ''));
  if (!m) return null;
  const a = m[4] === undefined ? 1 : Number(m[4]);
  return [Number(m[1]), Number(m[2]), Number(m[3]), Number.isFinite(a) ? a : 1];
}

function relLum([r, g, b]) {
  const ch = (v) => {
    const x = v / 255;
    return x <= 0.03928 ? x / 12.92 : Math.pow((x + 0.055) / 1.055, 2.4);
  };
  return 0.2126 * ch(r) + 0.7152 * ch(g) + 0.0722 * ch(b);
}

function rgbContrast(fg, bg) {
  const a = Array.isArray(fg) ? fg : parseRgba(fg);
  const b = Array.isArray(bg) ? bg : parseRgba(bg);
  if (!a || !b) return 0;
  const la = relLum(a);
  const lb = relLum(b);
  return (Math.max(la, lb) + 0.05) / (Math.min(la, lb) + 0.05);
}

function installUpgradeFixtures({
  themeStyle = 'neutral',
  themeMode = 'light',
  language = 'zh',
  fontSize = 'standard',
  alias = '通信设计师',
  nodeVersion = '2.5.0-preview.238',
  extraAlias = '旧版节点二号',
  extraVersion = '2.5.0-preview.238',
}) {
  try {
    localStorage.setItem('theme_mode_v1', themeMode);
    localStorage.setItem('theme_style_v1', themeStyle);
    localStorage.setItem('anet.language.v1', language);
    localStorage.setItem('ui_scale_v1', JSON.stringify({ font: fontSize, density: 'standard' }));
  } catch {}

  const nowIso = new Date().toISOString();
  const mockIntegrations = Array.from({ length: 18 }, (_, i) => ({
    id: i === 0 ? 'openai' : i === 1 ? 'anthropic' : i === 2 ? 'deepseek' : `provider-${i + 1}`,
    name: i === 0 ? 'OpenAI' : i === 1 ? 'Anthropic' : i === 2 ? 'DeepSeek' : `Provider ${i + 1}`,
    modelCount: 12 + i,
    methods: [{ type: 'key', label: 'API Key' }],
    connections: [],
  }));

  window.__u6180 = {
    statusCalls: 0,
    lightStatusCalls: 0,
    statusRequests: [],
    providerCalls: [],
    applyCalls: [],
    // 'normal' | 'still' | 'fail' | 'wrong_node' | 'wrong_network' | 'upgraded_preview' | 'upgraded_stable'
    statusMode: 'normal',
    designerVersion: nodeVersion,
    extraVersion,
  };

  // Real Hub 0.9.6 `GET /api/nodes` omits live `version`; version must come from non-light `/api/status`.
  const makeNodes = () => ([
    {
      node_id: 'n_designer',
      alias,
      lifecycle_state: 'running',
      runtime: 'opencode-cli',
      lifecycle_controllable: true,
      config_revision: 3,
      model: 'opencode/gpt-5.3-codex',
      config_snapshot: { model: 'opencode/gpt-5.3-codex', role: 'UI/UX' },
    },
    {
      node_id: 'n_designer_b',
      alias: extraAlias,
      lifecycle_state: 'running',
      runtime: 'opencode-cli',
      lifecycle_controllable: true,
      config_revision: 2,
      model: 'opencode/gpt-5.3-codex',
      config_snapshot: { model: 'opencode/gpt-5.3-codex', role: null },
    },
    {
      node_id: 'n_ready',
      alias: '已升级节点',
      lifecycle_state: 'running',
      runtime: 'opencode-cli',
      lifecycle_controllable: true,
      config_revision: 4,
      model: 'opencode/gpt-5.3-codex',
      config_snapshot: { model: 'opencode/gpt-5.3-codex', role: null },
    },
  ]);

  const makeDefaultSessions = () => ([
    {
      alias,
      status: 'idle',
      agent: 'opencode',
      runtime: 'opencode-cli',
      node_id: 'n_designer',
      network_id: 'net-sweep',
      hostname: 'host-design',
      project_dir: '/work/design',
      version: window.__u6180.designerVersion,
      model: 'opencode/gpt-5.3-codex',
      updated_at: nowIso,
      rules_file_capable: true,
    },
    {
      alias: extraAlias,
      status: 'idle',
      agent: 'opencode',
      runtime: 'opencode-cli',
      node_id: 'n_designer_b',
      network_id: 'net-sweep',
      hostname: 'host-design-b',
      project_dir: '/work/design-b',
      version: window.__u6180.extraVersion,
      model: 'opencode/gpt-5.3-codex',
      updated_at: nowIso,
    },
    {
      alias: '已升级节点',
      status: 'idle',
      agent: 'opencode',
      runtime: 'opencode-cli',
      node_id: 'n_ready',
      network_id: 'net-sweep',
      hostname: 'host-ready',
      project_dir: '/work/ready',
      version: '2.5.2',
      model: 'opencode/gpt-5.3-codex',
      updated_at: nowIso,
    },
  ]);

  window.__routeOverride = (u, bodyText, method) => {
    const p = u.pathname;
    if (p === '/api/nodes') {
      const wantId = u.searchParams.get('node_id');
      const wantAlias = u.searchParams.get('alias');
      const list = makeNodes().filter((n) => (!wantId || n.node_id === wantId) && (!wantAlias || n.alias === wantAlias));
      return { ok: true, nodes: list, count: list.length };
    }
    if (p === '/api/status') {
      const lightParam = u.searchParams.get('light');
      const aliasParam = u.searchParams.get('alias');
      const networkIdParam = u.searchParams.get('network_id');
      window.__u6180.statusRequests.push({
        light: lightParam,
        alias: aliasParam,
        networkId: networkIdParam,
        search: u.search,
      });
      // Faithfully mirror production Hub 0.9.6: `?light=1` strips `node_id` and `version`.
      if (lightParam === '1') {
        window.__u6180.lightStatusCalls += 1;
        return {
          ok: true,
          sessions: makeDefaultSessions().map((s) => ({
            alias: s.alias,
            status: s.status,
            agent: s.agent,
            task: null,
            server: 'hub-stub',
            updated_at: s.updated_at,
            runtime: s.runtime,
            network_id: s.network_id,
          })),
        };
      }
      window.__u6180.statusCalls += 1;
      const mode = window.__u6180.statusMode;
      const filterByAlias = (list) => (aliasParam ? list.filter((s) => s.alias === aliasParam) : list);
      if (mode === 'fail') return { __status: 500, ok: false, error: 'status_unavailable' };
      if (mode === 'wrong_node') {
        return {
          ok: true,
          sessions: [{
            alias: '无关节点',
            status: 'idle',
            runtime: 'opencode-cli',
            node_id: 'n_unrelated_other',
            network_id: 'net-sweep',
            version: '2.5.9',
            updated_at: new Date().toISOString(),
          }],
        };
      }
      if (mode === 'wrong_network') {
        return {
          ok: true,
          sessions: [{
            alias,
            status: 'idle',
            runtime: 'opencode-cli',
            node_id: 'n_designer',
            network_id: 'net-other-network',
            version: '2.5.9',
            updated_at: new Date().toISOString(),
          }],
        };
      }
      if (mode === 'upgraded_preview') {
        window.__u6180.designerVersion = '2.5.2-preview.1';
        return { ok: true, sessions: filterByAlias(makeDefaultSessions()) };
      }
      if (mode === 'upgraded_stable') {
        window.__u6180.designerVersion = '2.5.2';
        return { ok: true, sessions: filterByAlias(makeDefaultSessions()) };
      }
      if (mode === 'late_designer_upgrade') {
        return {
          ok: true,
          sessions: filterByAlias([
            {
              alias,
              status: 'idle',
              runtime: 'opencode-cli',
              node_id: 'n_designer',
              network_id: 'net-sweep',
              version: '2.5.5',
              updated_at: new Date().toISOString(),
            },
            {
              alias: extraAlias,
              status: 'idle',
              runtime: 'opencode-cli',
              node_id: 'n_designer_b',
              network_id: 'net-sweep',
              version: '2.5.0-preview.238',
              updated_at: new Date().toISOString(),
            },
          ]),
        };
      }
      return { ok: true, sessions: filterByAlias(makeDefaultSessions()) };
    }
    if (/^\/api\/nodes\/[^/]+\/opencode-v2\/provider/.test(p)) {
      let parsed = {};
      try { parsed = JSON.parse(bodyText || '{}'); } catch {}
      window.__u6180.providerCalls.push({ method, path: p, op: parsed.op || 'get', body: parsed });
      if (parsed.op === 'apply_hub_provider') {
        window.__u6180.applyCalls.push({ path: p, body: parsed });
        return { ok: true, request_id: 'req_apply', status: 'succeeded', result: { apply: { strategy: 'controlled_restart', requiresRestart: true } } };
      }
      if (parsed.op === 'list_integrations') {
        return { ok: true, request_id: 'req_int', status: 'succeeded', result: { integrations: mockIntegrations } };
      }
      if (parsed.op === 'list_credentials') {
        return { ok: true, request_id: 'req_cred', status: 'succeeded', result: { credentials: [] } };
      }
      if (parsed.op === 'get_integration') {
        const hit = mockIntegrations.find((x) => x.id === parsed.integrationID) || mockIntegrations[0];
        return { ok: true, request_id: 'req_get', status: 'succeeded', result: { integration: hit } };
      }
      return { ok: true, request_id: 'req_other', status: 'succeeded', result: {} };
    }
    if (/^\/api\/nodes\/[^/]+\/models$/.test(p)) {
      return {
        ok: true,
        supported: true,
        models: [
          { id: 'opencode/gpt-5.3-codex', label: 'GPT-5.3 Codex', provider: 'opencode' },
          { id: 'opencode/claude-sonnet-4-5', label: 'Claude Sonnet 4.5', provider: 'opencode' },
        ],
      };
    }
    if (p === '/api/tasks') {
      return {
        ok: true,
        tasks: [
          {
            task_id: 't_6180_1',
            from_name: 'tester',
            to_name: alias,
            content: '查看 OpenCode V2 模型配置',
            result: '已就绪。',
            status: 'replied',
            priority: 'normal',
            created_at: nowIso,
            updated_at: nowIso,
            completed_at: nowIso,
          },
        ],
      };
    }
    if (p === '/mcp') {
      let rpcBody = {};
      try { rpcBody = JSON.parse(bodyText || '{}'); } catch {}
      const toolName = rpcBody?.params?.name;
      const toolArgs = rpcBody?.params?.arguments || {};
      if (toolName === 'daemon_provider_snapshot' && toolArgs.action === 'hub_read') {
        const payload = {
          ok: true,
          network_id: 'net-sweep',
          secret_reference_supported: true,
          providers: [
            {
              id: 'shared-openai',
              label: 'Shared OpenAI',
              enabled: true,
              protocol: 'openai-responses',
              baseUrl: 'https://api.openai.com/v1',
              models: ['gpt-5.3-codex'],
              revision: 2,
              updated_at: Date.now(),
              source: 'hub',
              credential_present: true,
              verification: 'verified',
              compatible_runtimes: ['codex', 'opencode-v2'],
            },
          ],
        };
        return { jsonrpc: '2.0', id: 1, result: { content: [{ type: 'text', text: JSON.stringify(payload) }] } };
      }
    }
    if (p === '/api/host-supervisors') {
      return { ok: true, daemons: [] };
    }
    if (p === '/api/secrets') {
      return { ok: true, keys: [] };
    }
    return undefined;
  };
}

async function openContext(browser, {
  width,
  height,
  phone = false,
  themeStyle = 'neutral',
  themeMode = 'light',
  language = 'zh',
  fontSize = 'standard',
  alias = '通信设计师',
  nodeVersion = '2.5.0-preview.238',
}) {
  const ctx = await browser.newContext({
    viewport: { width, height },
    locale: language === 'en' ? 'en-US' : TEST_LOCALE,
    ...(phone ? { userAgent: ANDROID_UA } : {}),
  });
  await ctx.addInitScript(initScript, { theme: themeMode });
  await ctx.addInitScript(installUpgradeFixtures, {
    themeStyle,
    themeMode,
    language,
    fontSize,
    alias,
    nodeVersion,
  });
  const page = await ctx.newPage();
  const pageErrors = [];
  page.on('pageerror', (e) => pageErrors.push(String(e)));
  await page.goto(`${web.url}?safeAreaSim=0,0,0,0`, { waitUntil: 'domcontentloaded' });
  await page.waitForFunction(() => Boolean(window.__anetLayoutSweep), null, { timeout: 15_000 });
  return { ctx, page, pageErrors };
}

async function closeModalAndPalette(page) {
  const closeModal = page.getByTestId('opencode-v2-provider-modal-close');
  if ((await closeModal.count()) > 0) {
    await closeModal.click();
    await page.getByTestId('opencode-v2-provider-modal').waitFor({ state: 'detached', timeout: 5_000 }).catch(() => {});
  }
  const palette = page.getByTestId('composer-model-sheet');
  if ((await palette.count()) > 0) {
    await page.keyboard.press('Escape');
    await palette.waitFor({ state: 'detached', timeout: 3_000 }).catch(async () => {
      const closeBtn = page.locator('[data-testid="composer-model-sheet-close"], [aria-label*="关闭"]').first();
      if ((await closeBtn.count()) > 0) await closeBtn.click().catch(() => {});
    });
  }
  await page.waitForTimeout(100);
}

async function openUpgradeModalFromChat(page, alias = '通信设计师') {
  await closeModalAndPalette(page);
  await page.evaluate((a) => window.__anetLayoutSweep.setScreen({ name: 'chat', alias: a }), alias);
  await page.getByTestId('composer-model-entry').waitFor({ timeout: 15_000 });
  await page.waitForTimeout(120);
  await page.getByTestId('composer-model-entry').click();
  await page.getByTestId('model-palette-more-toggle').waitFor({ timeout: 10_000 });
  const providerEntry = page.getByTestId('model-palette-opencode-provider');
  if ((await providerEntry.count()) === 0) {
    await page.getByTestId('model-palette-more-toggle').click();
  }
  await providerEntry.waitFor({ timeout: 10_000 });
  await providerEntry.focus();
  await providerEntry.click();
  await page.getByTestId('opencode-v2-provider-modal').waitFor({ timeout: 10_000 });
  await page.getByTestId('opencode-v2-version-gate').waitFor({ timeout: 10_000 });
  await page.waitForTimeout(160);
}

async function measureModal(page) {
  return page.evaluate(() => {
    const card = document.querySelector('[data-testid="opencode-v2-provider-modal"]');
    const title = document.querySelector('[data-testid="opencode-v2-provider-modal-title"]');
    const subtitle = document.querySelector('[data-testid="opencode-v2-provider-modal-subtitle"]');
    const closeBtn = document.querySelector('[data-testid="opencode-v2-provider-modal-close"]');
    const hint = document.querySelector('[data-testid="opencode-v2-version-gate-hint"]');
    const vBox = document.querySelector('[data-testid="opencode-v2-version-gate-versions"]');
    const vCurrentLabel = document.querySelector('[data-testid="opencode-v2-version-gate-versions-current-label"]');
    const vRequiredLabel = document.querySelector('[data-testid="opencode-v2-version-gate-versions-required-label"]');
    const vCurrent = document.querySelector('[data-testid="opencode-v2-version-gate-versions-current"]');
    const vRequired = document.querySelector('[data-testid="opencode-v2-version-gate-versions-required"]');
    const feedbackWrap = document.querySelector('[data-testid="opencode-v2-version-gate-feedback"]');
    const feedbackTextEl = document.querySelector('[data-testid="opencode-v2-version-gate-feedback-text"]');
    const recheckBtn = document.querySelector('[data-testid="opencode-v2-version-recheck"]');
    const recheckLabel = document.querySelector('[data-testid="opencode-v2-version-recheck-label"]');
    const recheckSpinner = document.querySelector('[data-testid="opencode-v2-version-recheck-spinner"]');
    const blockedFake = document.querySelector('[data-testid="opencode-v2-version-blocked-action"]');
    const stackedVersions = Boolean(document.querySelector('[data-testid="opencode-v2-version-gate-versions-stacked"]'));
    const colVersions = Boolean(document.querySelector('[data-testid="opencode-v2-version-gate-versions-columns"]'));

    const rect = (el) => {
      if (!el) return null;
      const b = el.getBoundingClientRect();
      return { x: Math.round(b.left), y: Math.round(b.top), w: Math.round(b.width), h: Math.round(b.height), right: Math.round(b.right), bottom: Math.round(b.bottom) };
    };
    const cs = (el) => (el ? getComputedStyle(el) : null);

    // True CSS Porter-Duff group-compositing color solver:
    // Walks from documentElement down to `el`, accounting for every ancestor's backgroundColor alpha AND opacity stacking groups.
    const parseColor = (str) => {
      const m = /rgba?\(\s*([\d.]+)\s*,\s*([\d.]+)\s*,\s*([\d.]+)(?:\s*,\s*([\d.]+))?/.exec(String(str || ''));
      if (!m) return [0, 0, 0, 0];
      const a = m[4] === undefined ? 1 : Number(m[4]);
      return [Number(m[1]), Number(m[2]), Number(m[3]), Number.isFinite(a) ? a : 1];
    };
    const srcOver = (src, dst) => {
      const sa = src[3];
      const da = dst[3];
      const outA = sa + da * (1 - sa);
      if (outA <= 0) return [0, 0, 0, 0];
      return [
        (src[0] * sa + dst[0] * da * (1 - sa)) / outA,
        (src[1] * sa + dst[1] * da * (1 - sa)) / outA,
        (src[2] * sa + dst[2] * da * (1 - sa)) / outA,
        outA,
      ];
    };
    const getChain = (el) => {
      const chain = [];
      for (let cur = el; cur && cur.nodeType === 1; cur = cur.parentElement) {
        const s = getComputedStyle(cur);
        const op = Number(s.opacity);
        chain.push({ el: cur, bg: parseColor(s.backgroundColor), op: Number.isFinite(op) ? op : 1 });
      }
      chain.reverse();
      return chain;
    };
    const compositeChain = (chain, leafPaint) => {
      const run = (idx, canvas) => {
        if (idx >= chain.length) {
          return leafPaint ? srcOver(leafPaint, canvas) : canvas;
        }
        const node = chain[idx];
        if (node.op >= 0.9999) {
          const next = node.bg[3] > 0 ? srcOver(node.bg, canvas) : canvas;
          return run(idx + 1, next);
        }
        // CSS opacity < 1 creates an offscreen compositing group over transparent, then blends at node.op.
        const groupInitial = node.bg[3] > 0 ? node.bg : [0, 0, 0, 0];
        const groupPainted = run(idx + 1, groupInitial);
        return srcOver([groupPainted[0], groupPainted[1], groupPainted[2], groupPainted[3] * node.op], canvas);
      };
      const base = [255, 255, 255, 1];
      const out = run(0, base);
      return [Math.round(out[0]), Math.round(out[1]), Math.round(out[2])];
    };
    const effectiveOpacity = (el) => {
      if (!el) return 0;
      let prod = 1;
      for (let cur = el; cur && cur.nodeType === 1; cur = cur.parentElement) {
        const op = Number(getComputedStyle(cur).opacity);
        if (Number.isFinite(op)) prod *= op;
      }
      return Math.round(prod * 1000) / 1000;
    };
    const findLeafIcon = (root) => {
      if (!root) return null;
      const svgShapes = [...root.querySelectorAll('svg circle, svg path, svg line')];
      if (svgShapes.length > 0) {
        // RNW ActivityIndicator renders a decorative 0.2-opacity track circle before the active 1.0-opacity arc;
        // pick the highest-opacity active stroke shape.
        svgShapes.sort((a, b) => {
          const oa = Number(getComputedStyle(a).opacity) || 0;
          const ob = Number(getComputedStyle(b).opacity) || 0;
          if (ob !== oa) return ob - oa;
          const da = getComputedStyle(a).strokeDasharray && getComputedStyle(a).strokeDasharray !== 'none' ? 1 : 0;
          const db = getComputedStyle(b).strokeDasharray && getComputedStyle(b).strokeDasharray !== 'none' ? 1 : 0;
          return db - da;
        });
        return svgShapes[0];
      }
      const leaves = [...root.querySelectorAll('span, div')].filter((n) => n.children.length === 0 && (n.textContent || '').trim().length > 0);
      return leaves[0] || root.querySelector('svg') || root;
    };
    const sampleVisual = (el, mode = 'color') => {
      if (!el) return null;
      const chain = getChain(el);
      const s = getComputedStyle(el);
      let paint;
      if (mode === 'stroke') {
        const stroke = parseColor(s.stroke);
        const borderTop = parseColor(s.borderTopColor);
        const col = parseColor(s.color);
        paint = stroke[3] > 0 ? stroke : (borderTop[3] > 0 ? borderTop : col);
      } else if (mode === 'outline') {
        paint = parseColor(s.outlineColor);
      } else {
        paint = parseColor(s.color);
      }
      const bg = compositeChain(chain, null);
      const fg = compositeChain(chain, paint);
      return { fg, bg, op: effectiveOpacity(el), text: (el.textContent || '').trim() };
    };
    const sampleOutlineOverParent = (el) => {
      if (!el || !el.parentElement) return null;
      const s = getComputedStyle(el);
      const width = parseFloat(s.outlineWidth || '0') || 0;
      const chain = getChain(el);
      // Outline is drawn outside the element's border box, over its parent's composited backdrop,
      // but still subject to the element's and ancestors' opacity.
      const parentBg = compositeChain(chain.slice(0, -1), null);
      const fg = compositeChain(
        chain.map((n, i) => (i === chain.length - 1 ? { ...n, bg: [0, 0, 0, 0] } : n)),
        parseColor(s.outlineColor),
      );
      return { fg, bg: parentBg, width, op: effectiveOpacity(el) };
    };

    const cardR = rect(card);
    const titleR = rect(title);
    const subR = rect(subtitle);
    const closeR = rect(closeBtn);
    const hintR = rect(hint);
    const btnR = rect(recheckBtn);
    const vBoxCs = cs(vBox);
    const hintCs = cs(hint);
    const hintLineH = hintCs ? (parseFloat(hintCs.lineHeight) || 22) : 22;
    const hintLines = hintR ? Math.round(hintR.h / hintLineH) : 0;
    const cardText = card?.textContent || '';
    const vBorderTop = vBoxCs ? parseFloat(vBoxCs.borderTopWidth) || 0 : 0;
    const pageOverflow = Math.max(0, Math.round(document.documentElement.scrollWidth - document.documentElement.clientWidth));
    const cardOverflow = card ? Math.max(0, Math.round(card.scrollWidth - card.clientWidth)) : 0;
    const closeIconLeaf = findLeafIcon(closeBtn);
    const spinnerLeaf = findLeafIcon(recheckSpinner);

    return {
      cardR,
      titleR,
      subR,
      closeR,
      hintR,
      btnR,
      hintLines,
      bottomGap: cardR && btnR ? cardR.bottom - btnR.bottom : null,
      titleGap: titleR && subR ? subR.y - titleR.bottom : null,
      vBorderWidth: vBorderTop,
      vBorderRadius: vBoxCs ? parseFloat(vBoxCs.borderTopLeftRadius) || 0 : 0,
      vCurrentText: vCurrent?.textContent || '',
      vRequiredText: vRequired?.textContent || '',
      vCurrentLabelText: vCurrentLabel?.textContent || '',
      vRequiredLabelText: vRequiredLabel?.textContent || '',
      subtitleText: subtitle?.textContent || '',
      subtitleAria: subtitle?.getAttribute('aria-label') || '',
      recheckText: recheckBtn?.textContent || '',
      feedbackText: feedbackTextEl?.textContent || '',
      hasFakeDisabled: Boolean(blockedFake) || cardText.includes('请先升级节点') || cardText.includes('Upgrade node first'),
      hasLegacyCopy: /anet pair|60 秒|60s|重装|reinstall|需要升级节点版本|Node upgrade required/i.test(cardText),
      stackedVersions,
      colVersions,
      pageOverflow,
      cardOverflow,
      visuals: {
        title: sampleVisual(title),
        subtitle: sampleVisual(subtitle),
        hint: sampleVisual(hint),
        vCurrentLabel: sampleVisual(vCurrentLabel),
        vRequiredLabel: sampleVisual(vRequiredLabel),
        vCurrent: sampleVisual(vCurrent),
        vRequired: sampleVisual(vRequired),
        btnLabel: sampleVisual(recheckLabel),
        feedbackText: sampleVisual(feedbackTextEl),
        closeIcon: sampleVisual(closeIconLeaf),
        spinner: spinnerLeaf ? sampleVisual(spinnerLeaf, 'stroke') : null,
        btnOutline: sampleOutlineOverParent(recheckBtn),
        closeOutline: sampleOutlineOverParent(closeBtn),
      },
      feedbackRole: feedbackWrap?.getAttribute('role') || '',
      feedbackLive: feedbackWrap?.getAttribute('aria-live') || '',
      feedbackAtomic: feedbackWrap?.getAttribute('aria-atomic') || '',
    };
  });
}

const web = await serveExport(WEB);
const executablePath = process.env.CHROMIUM_EXECUTABLE || findChromium();
const browser = await chromium.launch({ headless: true, executablePath, args: ['--no-sandbox'] });

try {
  // ═══════════════════════════════════════════════════════════════════════════
  // 1. DoD #1 — 390x844 & 1280x900 neutral/warm-glow x light/dark (8 PNGs)
  // ═══════════════════════════════════════════════════════════════════════════
  for (const vp of [
    { name: '390', width: 390, height: 844, phone: true, wantW: 358, wantPad: 16 },
    { name: '1280', width: 1280, height: 900, phone: false, wantW: 420, wantPad: 20 },
  ]) {
    for (const themeStyle of SHOT_THEMES) {
      for (const themeMode of MODES) {
        const tag = `${vp.name}-${themeStyle}-${themeMode}`;
        const { ctx, page, pageErrors } = await openContext(browser, {
          width: vp.width,
          height: vp.height,
          phone: vp.phone,
          themeStyle,
          themeMode,
        });
        try {
          await openUpgradeModalFromChat(page);
          const m = await measureModal(page);
          const rpcCounts = await page.evaluate(() => ({
            provider: window.__u6180.providerCalls.length,
            apply: window.__u6180.applyCalls.length,
          }));
          await shot(page, `${tag}-modal.png`, `${vp.width}x${vp.height} ${themeStyle}/${themeMode} compact upgrade modal`);

          ck(tag, 'zero page errors', pageErrors.length === 0, pageErrors.join('; '));
          ck(
            tag,
            `card width=${vp.wantW}, height <= 320, bottom gap 16–20, 0 overflow`,
            m.cardR
              && Math.abs(m.cardR.w - vp.wantW) <= 2
              && m.cardR.h <= 320
              && m.bottomGap !== null && m.bottomGap >= 16 && m.bottomGap <= 20
              && m.pageOverflow === 0 && m.cardOverflow === 0,
            `w=${m.cardR?.w} h=${m.cardR?.h} bottomGap=${m.bottomGap} ov=${m.pageOverflow}/${m.cardOverflow}`,
          );
          ck(
            tag,
            'stacked header (title + alias), <=2-line calm copy, single subtleFill version box (r=12, no border), no orange/fake button',
            m.titleR && m.subR && m.subR.y >= m.titleR.bottom
              && m.hintLines >= 1 && m.hintLines <= 2
              && m.colVersions && m.vBorderWidth === 0 && m.vBorderRadius === 12
              && m.vCurrentText === 'v2.5.0-preview.238' && m.vRequiredText === '≥ 2.5.2'
              && !m.hasFakeDisabled && !m.hasLegacyCopy,
            `titleGap=${m.titleGap} lines=${m.hintLines} r=${m.vBorderRadius} b=${m.vBorderWidth} cur=${m.vCurrentText} req=${m.vRequiredText}`,
          );
          ck(
            tag,
            'close target >= 44x44, primary button >= 46px (phone full-width / desktop right-aligned), 0 Provider RPCs',
            m.closeR && m.closeR.w >= 44 && m.closeR.h >= 44
              && m.btnR && m.btnR.h >= 46
              && (vp.phone
                ? Math.abs(m.btnR.w - (m.cardR.w - vp.wantPad * 2)) <= 2
                : m.btnR.w < m.cardR.w - vp.wantPad * 2 && Math.abs((m.cardR.right - vp.wantPad) - m.btnR.right) <= 2)
              && rpcCounts.provider === 0 && rpcCounts.apply === 0,
            `close=${m.closeR?.w}x${m.closeR?.h} btn=${m.btnR?.w}x${m.btnR?.h} rpc=${rpcCounts.provider}`,
          );

          // Check height stability during "检测中…", single in-flight lock on rapid triple-click,
          // AND repeat still_outdated -> checking -> still_outdated live region stability (#88316)
          if (themeStyle === 'neutral' && themeMode === 'light') {
            await page.evaluate(() => {
              window.__u6180.statusCalls = 0;
              window.__u6180.statusRequests = [];
              window.__u6180.statusMode = 'normal';
              window.__stubDelayMs = 450;
              window.__u6180LiveNode = document.querySelector('[data-testid="opencode-v2-version-gate-feedback"]');
            });
            const idleH = m.cardR.h;
            const btn = page.getByTestId('opencode-v2-version-recheck');
            await btn.click();
            await page.waitForTimeout(80);
            // Attempt rapid duplicate clicks while in-flight
            await btn.click({ force: true }).catch(() => {});
            await btn.click({ force: true }).catch(() => {});
            const during1 = await page.evaluate(() => {
              const live = document.querySelector('[data-testid="opencode-v2-version-gate-feedback"]');
              return {
                h: Math.round(document.querySelector('[data-testid="opencode-v2-provider-modal"]')?.getBoundingClientRect().height || 0),
                btnText: document.querySelector('[data-testid="opencode-v2-version-recheck"]')?.textContent || '',
                liveText: live?.textContent || '',
                sameNode: live === window.__u6180LiveNode,
              };
            });
            await page.waitForFunction(
              () => (document.querySelector('[data-testid="opencode-v2-version-gate-feedback"]')?.textContent || '').includes('仍需升级'),
              null,
              { timeout: 5_000 },
            );
            const after1 = await page.evaluate(() => {
              const live = document.querySelector('[data-testid="opencode-v2-version-gate-feedback"]');
              const nonLightReqs = window.__u6180.statusRequests.filter((r) => r.light !== '1');
              const scopedLightReqs = window.__u6180.statusRequests.filter((r) => r.light === '1' && r.networkId);
              return {
                h: Math.round(document.querySelector('[data-testid="opencode-v2-provider-modal"]')?.getBoundingClientRect().height || 0),
                statusCalls: window.__u6180.statusCalls,
                nonLightReqs,
                scopedLightReqs,
                providerCalls: window.__u6180.providerCalls.length,
                feedback: live?.textContent || '',
                sameNode: live === window.__u6180LiveNode,
                liveRole: live?.getAttribute('role') || '',
                liveAttr: live?.getAttribute('aria-live') || '',
                liveAtomic: live?.getAttribute('aria-atomic') || '',
              };
            });
            ck(
              tag,
              'round 1 checking shows "检测中…" with 0px height jump, sends 1 non-light single-node status read (never light=1), settles to "仍需升级" in same persistent polite live node',
              Math.abs(during1.h - idleH) <= 1
                && during1.btnText.includes('检测中')
                && during1.liveText.includes('检测中')
                && during1.sameNode
                && after1.sameNode
                && after1.statusCalls === 1
                && after1.scopedLightReqs.length === 0
                && after1.nonLightReqs.length === 1
                && after1.nonLightReqs[0].light === null
                && after1.nonLightReqs[0].networkId === 'net-sweep'
                && after1.nonLightReqs[0].alias === '通信设计师'
                && after1.providerCalls === 0
                && after1.feedback.includes('仍需升级')
                && after1.liveRole === 'status' && after1.liveAttr === 'polite' && after1.liveAtomic === 'true',
              `idleH=${idleH} checkingH=${during1.h} afterH=${after1.h} calls=${after1.statusCalls} query=${after1.nonLightReqs[0]?.search || ''} live="${during1.liveText}"->"${after1.feedback}" aria=${after1.liveRole}/${after1.liveAttr}/${after1.liveAtomic} same=${during1.sameNode}/${after1.sameNode}`,
            );

            // Round 2 (#88316): still_outdated -> checking -> still_outdated with delayed response
            await page.evaluate(() => {
              window.__u6180.statusCalls = 0;
              window.__u6180.statusMode = 'normal';
              window.__stubDelayMs = 450;
            });
            await btn.click();
            await page.waitForTimeout(100);
            await btn.click({ force: true }).catch(() => {});
            await btn.click({ force: true }).catch(() => {});
            const during2 = await page.evaluate(() => {
              const live = document.querySelector('[data-testid="opencode-v2-version-gate-feedback"]');
              return {
                h: Math.round(document.querySelector('[data-testid="opencode-v2-provider-modal"]')?.getBoundingClientRect().height || 0),
                btnText: document.querySelector('[data-testid="opencode-v2-version-recheck"]')?.textContent || '',
                liveText: live?.textContent || '',
                sameNode: live === window.__u6180LiveNode,
              };
            });
            if (vp.name === '390') {
              await shot(page, '390-neutral-light-rechecking.png', '390x844 neutral/light repeat checking state (full contrast, no stale result, 0px jump)');
            }
            await page.waitForFunction(
              () => (document.querySelector('[data-testid="opencode-v2-version-gate-feedback"]')?.textContent || '').includes('仍需升级'),
              null,
              { timeout: 5_000 },
            );
            const after2 = await page.evaluate(() => {
              const live = document.querySelector('[data-testid="opencode-v2-version-gate-feedback"]');
              return {
                h: Math.round(document.querySelector('[data-testid="opencode-v2-provider-modal"]')?.getBoundingClientRect().height || 0),
                statusCalls: window.__u6180.statusCalls,
                providerCalls: window.__u6180.providerCalls.length,
                liveText: live?.textContent || '',
                sameNode: live === window.__u6180LiveNode,
              };
            });
            ck(
              tag,
              'round 2 still_outdated -> checking -> still_outdated clears stale hint during checking, keeps 0px jump, mutates live region every phase, and sends only 1 status read',
              during2.sameNode && after2.sameNode
                && during2.btnText.includes('检测中')
                && during2.liveText.includes('检测中')
                && !during2.liveText.includes('仍需升级')
                && after2.liveText.includes('仍需升级')
                && Math.abs(during2.h - after1.h) <= 1
                && Math.abs(after2.h - after1.h) <= 1
                && after2.statusCalls === 1
                && after2.providerCalls === 0,
              `beforeH=${after1.h} during2H=${during2.h} after2H=${after2.h} calls=${after2.statusCalls} seq="${after1.feedback}"->"${during2.liveText}"->"${after2.liveText}"`,
            );
          }

          telemetry.push({ tag, card: m.cardR, bottomGap: m.bottomGap, hintLines: m.hintLines });
        } finally {
          await ctx.close();
        }
      }
    }
  }

  // ═══════════════════════════════════════════════════════════════════════════
  // 2. DoD #2 — 320px + xlarge font + long alias (middle-truncated, full aria) & English locale
  // ═══════════════════════════════════════════════════════════════════════════
  {
    const longAlias = 'production-gateway-east-us-opencode-v2-node-042';
    const { ctx, page, pageErrors } = await openContext(browser, {
      width: 320,
      height: 680,
      phone: true,
      themeStyle: 'warm-glow',
      themeMode: 'light',
      fontSize: 'xlarge',
      alias: longAlias,
      nodeVersion: '2.5.0-preview.238',
    });
    try {
      await openUpgradeModalFromChat(page, longAlias);
      const m = await measureModal(page);
      await shot(page, '320-xlarge-long-alias.png', '320x680 xlarge font + long middle-truncated alias + stacked KV versions');
      ck(
        '320-xlarge',
        '320px + xlarge font stacks version rows, keeps full pre-release readable, middle-truncates alias with full aria-label, 0 overflow',
        pageErrors.length === 0
          && m.stackedVersions
          && m.vCurrentText === 'v2.5.0-preview.238'
          && m.vRequiredText === '≥ 2.5.2'
          && m.subtitleText.includes('…')
          && m.subtitleAria === longAlias
          && m.pageOverflow === 0 && m.cardOverflow === 0,
        `stacked=${m.stackedVersions} sub="${m.subtitleText}" aria="${m.subtitleAria}" ov=${m.pageOverflow}/${m.cardOverflow}`,
      );
    } finally {
      await ctx.close();
    }
  }

  {
    const { ctx, page, pageErrors } = await openContext(browser, {
      width: 390,
      height: 844,
      phone: true,
      themeStyle: 'neutral',
      themeMode: 'light',
      language: 'en',
      alias: 'Design Reviewer',
      nodeVersion: '2.5.0-preview.238',
    });
    try {
      await openUpgradeModalFromChat(page, 'Design Reviewer');
      const m = await measureModal(page);
      await shot(page, '390-english-modal.png', '390x844 English locale upgrade modal');
      ck(
        '390-english',
        'English locale renders calm copy, Check again CTA, full version, 0 overflow',
        pageErrors.length === 0
          && m.recheckText === 'Check again'
          && m.vCurrentText === 'v2.5.0-preview.238'
          && m.vRequiredText === '≥ 2.5.2'
          && !m.hasFakeDisabled && !m.hasLegacyCopy
          && m.pageOverflow === 0 && m.cardOverflow === 0,
        `btn="${m.recheckText}" h=${m.cardR?.h} lines=${m.hintLines}`,
      );
    } finally {
      await ctx.close();
    }
  }

  // ═══════════════════════════════════════════════════════════════════════════
  // 3. DoD #3 — Recheck state machine: fail, wrong node, wrong network, late cross-node switch, upgrade -> scrollable catalog
  // ═══════════════════════════════════════════════════════════════════════════
  {
    const { ctx, page, pageErrors } = await openContext(browser, {
      width: 390,
      height: 844,
      phone: true,
      themeStyle: 'neutral',
      themeMode: 'light',
    });
    try {
      await openUpgradeModalFromChat(page, '通信设计师');

      // 3a. HTTP 500 failure -> "未能获取版本，请重试", AND repeat failure (#88316) with delayed response
      await page.evaluate(() => {
        window.__u6180.statusCalls = 0;
        window.__stubDelayMs = 400;
        window.__u6180.statusMode = 'fail';
        window.__u6180FailLiveNode = document.querySelector('[data-testid="opencode-v2-version-gate-feedback"]');
      });
      await page.getByTestId('opencode-v2-version-recheck').click();
      await page.waitForTimeout(90);
      const duringFail1 = await page.evaluate(() => {
        const live = document.querySelector('[data-testid="opencode-v2-version-gate-feedback"]');
        return { liveText: live?.textContent || '', sameNode: live === window.__u6180FailLiveNode };
      });
      await page.waitForFunction(
        () => (document.querySelector('[data-testid="opencode-v2-version-gate-feedback"]')?.textContent || '').includes('未能获取版本'),
        null,
        { timeout: 5_000 },
      );
      const afterFail = await page.evaluate(() => {
        const live = document.querySelector('[data-testid="opencode-v2-version-gate-feedback"]');
        return {
          h: Math.round(document.querySelector('[data-testid="opencode-v2-provider-modal"]')?.getBoundingClientRect().height || 0),
          fb: live?.textContent || '',
          sameNode: live === window.__u6180FailLiveNode,
          statusCalls: window.__u6180.statusCalls,
          rpc: window.__u6180.providerCalls.length,
        };
      });
      ck(
        'state-machine',
        'HTTP 500 failure transitions "检测中…" -> "未能获取版本，请重试" with 0 Provider RPCs',
        duringFail1.sameNode && duringFail1.liveText.includes('检测中')
          && afterFail.sameNode && afterFail.fb.includes('未能获取版本，请重试')
          && afterFail.statusCalls === 1 && afterFail.rpc === 0,
        JSON.stringify({ duringFail1, afterFail }),
      );

      // 3a-repeat (#88316): Consecutive failed -> checking -> failed with delayed response & rapid click lock
      await page.evaluate(() => {
        window.__u6180.statusCalls = 0;
        window.__stubDelayMs = 400;
        window.__u6180.statusMode = 'fail';
      });
      const failBtn = page.getByTestId('opencode-v2-version-recheck');
      await failBtn.click();
      await page.waitForTimeout(90);
      await failBtn.click({ force: true }).catch(() => {});
      await failBtn.click({ force: true }).catch(() => {});
      const duringFail2 = await page.evaluate(() => {
        const live = document.querySelector('[data-testid="opencode-v2-version-gate-feedback"]');
        return {
          h: Math.round(document.querySelector('[data-testid="opencode-v2-provider-modal"]')?.getBoundingClientRect().height || 0),
          liveText: live?.textContent || '',
          sameNode: live === window.__u6180FailLiveNode,
        };
      });
      await page.waitForFunction(
        () => (document.querySelector('[data-testid="opencode-v2-version-gate-feedback"]')?.textContent || '').includes('未能获取版本'),
        null,
        { timeout: 5_000 },
      );
      const afterFail2 = await page.evaluate(() => {
        const live = document.querySelector('[data-testid="opencode-v2-version-gate-feedback"]');
        return {
          h: Math.round(document.querySelector('[data-testid="opencode-v2-provider-modal"]')?.getBoundingClientRect().height || 0),
          fb: live?.textContent || '',
          sameNode: live === window.__u6180FailLiveNode,
          statusCalls: window.__u6180.statusCalls,
          rpc: window.__u6180.providerCalls.length,
        };
      });
      ck(
        'state-machine',
        'consecutive failed -> checking -> failed clears stale error during checking, keeps 0px jump, mutates live region every round, and sends 1 status read',
        duringFail2.sameNode && afterFail2.sameNode
          && duringFail2.liveText.includes('检测中')
          && !duringFail2.liveText.includes('未能获取版本')
          && afterFail2.fb.includes('未能获取版本，请重试')
          && Math.abs(duringFail2.h - afterFail.h) <= 1
          && Math.abs(afterFail2.h - afterFail.h) <= 1
          && afterFail2.statusCalls === 1 && afterFail2.rpc === 0,
        `beforeH=${afterFail.h} during2H=${duringFail2.h} after2H=${afterFail2.h} calls=${afterFail2.statusCalls} seq="${afterFail.fb}"->"${duringFail2.liveText}"->"${afterFail2.fb}"`,
      );
      await page.evaluate(() => { window.__stubDelayMs = 0; });

      // 3b. Wrong node_id response -> ignored -> "未能获取版本，请重试"
      await page.evaluate(() => { window.__u6180.statusMode = 'wrong_node'; });
      await page.getByTestId('opencode-v2-version-recheck').click();
      await page.waitForTimeout(200);
      const afterWrongNode = await page.evaluate(() => ({
        gateStillOpen: Boolean(document.querySelector('[data-testid="opencode-v2-version-gate"]')),
        fb: document.querySelector('[data-testid="opencode-v2-version-gate-feedback"]')?.textContent || '',
        rpc: window.__u6180.providerCalls.length,
      }));
      ck('state-machine', 'wrong node_id session is ignored and does not unlock node', afterWrongNode.gateStillOpen && afterWrongNode.fb.includes('未能获取版本') && afterWrongNode.rpc === 0, JSON.stringify(afterWrongNode));

      // 3c. Wrong network_id response -> ignored
      await page.evaluate(() => { window.__u6180.statusMode = 'wrong_network'; });
      await page.getByTestId('opencode-v2-version-recheck').click();
      await page.waitForTimeout(200);
      const afterWrongNet = await page.evaluate(() => ({
        gateStillOpen: Boolean(document.querySelector('[data-testid="opencode-v2-version-gate"]')),
        rpc: window.__u6180.providerCalls.length,
      }));
      ck('state-machine', 'wrong network_id session is ignored and does not unlock node', afterWrongNet.gateStillOpen && afterWrongNet.rpc === 0, JSON.stringify(afterWrongNet));

      // 3d. Late async race across node switch: start slow recheck on n_designer returning 2.5.5, switch to n_designer_b before it resolves
      await page.evaluate(() => {
        window.__stubDelayMs = 450;
        window.__u6180.statusMode = 'late_designer_upgrade';
      });
      await page.getByTestId('opencode-v2-version-recheck').click();
      await page.waitForTimeout(60);
      // Close modal & palette, then immediately open second outdated node while first request is still in flight
      await closeModalAndPalette(page);
      await page.evaluate(() => { window.__stubDelayMs = 0; });
      await openUpgradeModalFromChat(page, '旧版节点二号');
      await page.waitForTimeout(650);
      const afterLate = await page.evaluate(() => ({
        gateStillOpen: Boolean(document.querySelector('[data-testid="opencode-v2-version-gate"]')),
        cur: document.querySelector('[data-testid="opencode-v2-version-gate-versions-current"]')?.textContent || '',
        rpc: window.__u6180.providerCalls.length,
      }));
      ck('state-machine', 'late response from previous node never overwrites or unlocks another node', afterLate.gateStillOpen && afterLate.cur === 'v2.5.0-preview.238' && afterLate.rpc === 0, JSON.stringify(afterLate));

      // Close second node and upgrade primary node to 2.5.2-preview.1 -> enters scrollable catalog in-place (0 auto-apply)
      await closeModalAndPalette(page);
      await page.evaluate(() => { window.__stubDelayMs = 0; window.__u6180.statusMode = 'normal'; });
      await openUpgradeModalFromChat(page, '通信设计师');
      await page.evaluate(() => { window.__stubDelayMs = 0; window.__u6180.statusMode = 'upgraded_preview'; });
      await page.getByTestId('opencode-v2-version-recheck').click();
      await page.getByTestId('opencode-v2-provider-panel').waitFor({ timeout: 10_000 });
      await page.getByTestId('opencode-v2-provider-row-openai').waitFor({ timeout: 10_000 });
      await page.waitForTimeout(160);
      await shot(page, '390-upgraded-catalog.png', '390x844 in-place upgrade transition into scrollable Provider catalog');

      const catalogCheck = await page.evaluate(() => {
        const applyCount = window.__u6180.applyCalls.length;
        const rows = document.querySelectorAll('[data-testid^="opencode-v2-provider-row-"]').length;
        const scrollers = [...document.querySelectorAll('[data-testid="opencode-v2-provider-modal"] div')].filter((el) => {
          const cs = getComputedStyle(el);
          return (cs.overflowY === 'auto' || cs.overflowY === 'scroll') && el.scrollHeight > el.clientHeight + 10;
        });
        return { applyCount, rows, hasScrollableCatalog: scrollers.length > 0 };
      });
      // Open OpenAI provider detail form to confirm normal form works cleanly too
      await page.getByTestId('opencode-v2-provider-row-openai').click();
      await page.getByTestId('opencode-v2-provider-detail').waitFor({ timeout: 10_000 });
      const detailOpen = await page.getByTestId('opencode-v2-api-key-input').isVisible();
      ck(
        'state-machine',
        '2.5.2-preview.1 unlocks in-place into scrollable catalog & connect form without auto-applying',
        pageErrors.length === 0 && catalogCheck.applyCount === 0 && catalogCheck.rows >= 10 && catalogCheck.hasScrollableCatalog && detailOpen,
        JSON.stringify({ ...catalogCheck, detailOpen }),
      );
    } finally {
      await ctx.close();
    }
  }

  // ═══════════════════════════════════════════════════════════════════════════
  // 4. DoD #4 — Keyboard focus trap, Enter/Space recheck, Esc focus restore + Sibling entries (NodeDetail embedded + Hub list)
  // ═══════════════════════════════════════════════════════════════════════════
  {
    const { ctx, page, pageErrors } = await openContext(browser, {
      width: 1280,
      height: 900,
      phone: false,
      themeStyle: 'neutral',
      themeMode: 'light',
    });
    try {
      await openUpgradeModalFromChat(page, '通信设计师');

      // Tab / Shift+Tab must stay trapped inside modal
      let escaped = false;
      for (let i = 0; i < 6; i++) {
        await page.keyboard.press('Tab');
        const inside = await page.evaluate(() => {
          const card = document.querySelector('[data-testid="opencode-v2-provider-modal"]');
          return Boolean(card && card.contains(document.activeElement));
        });
        if (!inside) escaped = true;
      }
      for (let i = 0; i < 3; i++) {
        await page.keyboard.press('Shift+Tab');
        const inside = await page.evaluate(() => {
          const card = document.querySelector('[data-testid="opencode-v2-provider-modal"]');
          return Boolean(card && card.contains(document.activeElement));
        });
        if (!inside) escaped = true;
      }
      ck('keyboard-a11y', 'Tab and Shift+Tab never escape modal focus trap', !escaped);

      // Enter and Space on focused recheck button both trigger recheck
      await page.evaluate(() => { window.__u6180.statusCalls = 0; window.__u6180.statusMode = 'normal'; });
      await page.getByTestId('opencode-v2-version-recheck').focus();
      await page.keyboard.press('Enter');
      await page.waitForFunction(() => window.__u6180.statusCalls >= 1, null, { timeout: 5_000 });
      await page.waitForTimeout(120);
      const afterEnter = await page.evaluate(() => window.__u6180.statusCalls);
      await page.getByTestId('opencode-v2-version-recheck').focus();
      await page.keyboard.press('Space');
      await page.waitForFunction((prev) => window.__u6180.statusCalls > prev, afterEnter, { timeout: 5_000 });
      const afterSpace = await page.evaluate(() => window.__u6180.statusCalls);
      ck('keyboard-a11y', 'Enter and Space on focused primary button both trigger recheck', afterEnter >= 1 && afterSpace > afterEnter, `enter=${afterEnter} space=${afterSpace}`);

      // Escape closes modal and restores focus back to the trigger button
      await page.keyboard.press('Escape');
      await page.getByTestId('opencode-v2-provider-modal').waitFor({ state: 'detached', timeout: 5_000 });
      await page.waitForTimeout(100);
      const restored = await page.evaluate(() => document.activeElement?.getAttribute('data-testid') || '');
      ck('keyboard-a11y', 'Escape closes modal and restores focus to trigger entry', restored === 'model-palette-opencode-provider', `active=${restored}`);

      // Sibling entry B: HubProviderManagementScreen list (compact version summary + real recheck + Apply stays disabled)
      await page.evaluate(() => {
        window.__u6180.statusCalls = 0;
        window.__u6180.applyCalls = [];
        window.__u6180.statusMode = 'normal';
        window.__anetLayoutSweep.setScreen({ name: 'hubProviders' });
      });
      await page.getByTestId('hub-provider-target-preview').click();
      await page.getByTestId('hub-provider-opencode-version-gate-n_designer').waitFor({ timeout: 15_000 });
      await page.getByTestId('hub-provider-opencode-version-gate-n_designer').scrollIntoViewIfNeeded();
      await page.waitForTimeout(160);
      await shot(page, '1280-hub-provider-list.png', '1280x900 HubProviderManagementScreen compact version summary + real recheck');

      const hubBefore = await page.evaluate(() => {
        const gate = document.querySelector('[data-testid="hub-provider-opencode-version-gate-n_designer"]');
        const applyBtn = document.querySelector('[data-testid="hub-provider-apply-opencode-n_designer"]');
        const recheckBtn = document.querySelector('[data-testid="hub-provider-opencode-version-recheck-n_designer"]');
        const text = gate?.textContent || '';
        const applyText = applyBtn?.textContent || '';
        const cs = gate ? getComputedStyle(gate) : null;
        return {
          hasGate: Boolean(gate),
          hasRecheck: Boolean(recheckBtn),
          recheckH: Math.round(recheckBtn?.getBoundingClientRect().height || 0),
          applyDisabled: applyBtn?.getAttribute('aria-disabled') === 'true' || applyBtn?.disabled === true,
          applyHasFakeLabel: applyText.includes('请先升级节点'),
          gateBorderW: cs ? parseFloat(cs.borderTopWidth) || 0 : 0,
          hasLegacy: /anet pair|60 秒|重装/.test(text),
        };
      });
      // Click disabled Apply -> must fire 0 apply RPCs
      await page.getByTestId('hub-provider-apply-opencode-n_designer').click({ force: true }).catch(() => {});
      await page.evaluate(() => { window.__u6180.statusRequests = []; });
      // Click real Recheck (still outdated -> "仍需升级", repeat delayed recheck clears stale hint -> "检测中…" -> "仍需升级", then upgraded -> gate disappears without auto-apply)
      await page.getByTestId('hub-provider-opencode-version-recheck-n_designer').click();
      await page.waitForFunction(
        () => (document.querySelector('[data-testid="hub-provider-opencode-version-gate-n_designer-feedback"]')?.textContent || '').includes('仍需升级'),
        null,
        { timeout: 5_000 },
      );
      const hubStillText = await page.getByTestId('hub-provider-opencode-version-gate-n_designer-feedback').innerText();
      await page.evaluate(() => { window.__stubDelayMs = 350; });
      await page.getByTestId('hub-provider-opencode-version-recheck-n_designer').click();
      await page.waitForTimeout(80);
      const hubCheckingText = await page.evaluate(
        () => document.querySelector('[data-testid="hub-provider-opencode-version-gate-n_designer-feedback"]')?.textContent || '',
      );
      await page.waitForFunction(
        () => (document.querySelector('[data-testid="hub-provider-opencode-version-gate-n_designer-feedback"]')?.textContent || '').includes('仍需升级'),
        null,
        { timeout: 5_000 },
      );
      await page.evaluate(() => { window.__stubDelayMs = 0; window.__u6180.statusMode = 'upgraded_stable'; });
      await page.getByTestId('hub-provider-opencode-version-recheck-n_designer').click();
      await page.getByTestId('hub-provider-opencode-version-gate-n_designer').waitFor({ state: 'detached', timeout: 5_000 });
      const hubAfter = await page.evaluate(() => ({
        applyCount: window.__u6180.applyCalls.length,
        recheckReqs: window.__u6180.statusRequests.filter((r) => r.light !== '1'),
        scopedLightReqs: window.__u6180.statusRequests.filter((r) => r.light === '1' && r.networkId),
      }));
      ck(
        'hub-list',
        'HubProviderManagementScreen shows compact version summary + non-light single-node recheck (clears stale hint on repeat check), keeps Apply disabled when outdated, and unlocks on 2.5.2 without auto-applying',
        pageErrors.length === 0
          && hubBefore.hasGate && hubBefore.hasRecheck && hubBefore.recheckH >= 44
          && hubBefore.applyDisabled && !hubBefore.applyHasFakeLabel && hubBefore.gateBorderW === 0 && !hubBefore.hasLegacy
          && hubStillText.includes('仍需升级')
          && hubCheckingText.includes('检测中') && !hubCheckingText.includes('仍需升级')
          && hubAfter.applyCount === 0
          && hubAfter.scopedLightReqs.length === 0
          && hubAfter.recheckReqs.length === 3
          && hubAfter.recheckReqs.every((r) => r.light === null && r.networkId === 'net-sweep' && r.alias === '通信设计师'),
        JSON.stringify({ ...hubBefore, hubStillText, hubCheckingText, hubAfter }),
      );
    } finally {
      await ctx.close();
    }
  }

  // Sibling entry A: NodeDetailScreen embedded mode (390x844)
  {
    const { ctx, page, pageErrors } = await openContext(browser, {
      width: 390,
      height: 844,
      phone: true,
      themeStyle: 'warm-glow',
      themeMode: 'light',
    });
    try {
      await page.evaluate(() => window.__anetLayoutSweep.setScreen({ name: 'nodeDetail', alias: '通信设计师' }));
      await page.getByTestId('node-section-nav').waitFor({ timeout: 15_000 });
      if (await page.getByTestId('node-section-picker-trigger').count()) {
        await page.getByTestId('node-section-picker-trigger').click();
        await page.getByTestId('node-section-option-model').click();
      } else {
        await page.getByTestId('node-section-nav').getByText('模型与运行时', { exact: true }).first().click();
      }
      await page.getByTestId('node-detail-opencode-v2-provider').waitFor({ timeout: 10_000 });
      await page.getByTestId('opencode-v2-version-gate').waitFor({ timeout: 10_000 });
      await page.getByTestId('node-detail-opencode-v2-provider').scrollIntoViewIfNeeded();
      await page.waitForTimeout(160);
      await shot(page, '390-node-detail-embedded.png', '390x844 NodeDetailScreen embedded upgrade prompt (no duplicate header/close)');

      const emb = await page.evaluate(() => {
        const sec = document.querySelector('[data-testid="node-detail-opencode-v2-provider"]');
        const closeCount = document.querySelectorAll('[data-testid="opencode-v2-provider-modal-close"]').length;
        const fakeCount = document.querySelectorAll('[data-testid="opencode-v2-version-blocked-action"]').length;
        const text = sec?.textContent || '';
        return {
          closeCount,
          fakeCount,
          hasVersion: text.includes('v2.5.0-preview.238') && text.includes('≥ 2.5.2'),
          hasLegacy: /anet pair|60 秒|请先升级节点/.test(text),
        };
      });
      await page.evaluate(() => { window.__u6180.statusRequests = []; });
      await page.getByTestId('opencode-v2-version-recheck').click();
      await page.waitForFunction(
        () => (document.querySelector('[data-testid="opencode-v2-version-gate-body-feedback"]')?.textContent || '').includes('仍需升级'),
        null,
        { timeout: 5_000 },
      );
      await page.evaluate(() => { window.__u6180.statusMode = 'upgraded_stable'; });
      await page.getByTestId('opencode-v2-version-recheck').click();
      await page.getByTestId('opencode-v2-provider-panel').waitFor({ timeout: 10_000 });
      const embReqs = await page.evaluate(() => ({
        nonLight: window.__u6180.statusRequests.filter((r) => r.light !== '1'),
        scopedLight: window.__u6180.statusRequests.filter((r) => r.light === '1' && r.networkId),
      }));
      ck(
        'node-detail-embedded',
        'NodeDetailScreen embedded prompt reuses body without duplicate modal header/close, uses non-light single-node recheck, and upgrades in-place',
        pageErrors.length === 0
          && emb.closeCount === 0 && emb.fakeCount === 0 && emb.hasVersion && !emb.hasLegacy
          && embReqs.scopedLight.length === 0
          && embReqs.nonLight.length >= 2
          && embReqs.nonLight.every((r) => r.light === null && r.networkId === 'net-sweep' && r.alias === '通信设计师'),
        JSON.stringify({ ...emb, embReqs }),
      );
    } finally {
      await ctx.close();
    }
  }

  // ═══════════════════════════════════════════════════════════════════════════
  // 5. DoD #5 + #88316 — All 5 themes x light/dark (10 pairs) computed DOM RGB contrast
  //    using true Porter-Duff ancestor-opacity compositing on real leaf text nodes,
  //    covering BOTH default idle state AND repeat checking state!
  // ═══════════════════════════════════════════════════════════════════════════
  for (const themeStyle of THEMES) {
    for (const themeMode of MODES) {
      const tag = `contrast-${themeStyle}-${themeMode}`;
      const { ctx, page } = await openContext(browser, {
        width: 1280,
        height: 900,
        phone: false,
        themeStyle,
        themeMode,
      });
      try {
        await openUpgradeModalFromChat(page, '通信设计师');
        // Focus primary recheck button and close button to measure real rendered 2px focus rings
        await page.getByTestId('opencode-v2-version-recheck').focus();
        await page.waitForTimeout(60);
        const btnFocusSnap = await measureModal(page);
        await page.getByTestId('opencode-v2-provider-modal-close').focus();
        await page.waitForTimeout(60);
        const idle = await measureModal(page);
        const iv = idle.visuals;

        const textFloat = rgbContrast(iv.title?.fg, iv.title?.bg);
        const secFloat = rgbContrast(iv.subtitle?.fg, iv.subtitle?.bg);
        const hintFloat = rgbContrast(iv.hint?.fg, iv.hint?.bg);
        const curLblSub = rgbContrast(iv.vCurrentLabel?.fg, iv.vCurrentLabel?.bg);
        const reqLblSub = rgbContrast(iv.vRequiredLabel?.fg, iv.vRequiredLabel?.bg);
        const curValSub = rgbContrast(iv.vCurrent?.fg, iv.vCurrent?.bg);
        const reqValSub = rgbContrast(iv.vRequired?.fg, iv.vRequired?.bg);
        const onAcc = rgbContrast(iv.btnLabel?.fg, iv.btnLabel?.bg);
        const iconFloat = rgbContrast(iv.closeIcon?.fg, iv.closeIcon?.bg);
        const btnRing = rgbContrast(btnFocusSnap.visuals.btnOutline?.fg, btnFocusSnap.visuals.btnOutline?.bg);
        const closeRing = rgbContrast(iv.closeOutline?.fg, iv.closeOutline?.bg);
        const idleLabelsExact = iv.vCurrentLabel?.text === '当前' && iv.vRequiredLabel?.text === '最低要求';
        const idleOpFull = iv.vCurrentLabel?.op === 1 && iv.vRequiredLabel?.op === 1 && iv.btnLabel?.op === 1;

        const idleOk = idleLabelsExact && idleOpFull
          && textFloat >= 4.5 && secFloat >= 4.5 && hintFloat >= 4.5
          && curLblSub >= 4.5 && reqLblSub >= 4.5 && curValSub >= 4.5 && reqValSub >= 4.5 && onAcc >= 4.5
          && iconFloat >= 3.0 && btnRing >= 3.0 && closeRing >= 3.0
          && (btnFocusSnap.visuals.btnOutline?.width || 0) >= 2 && (iv.closeOutline?.width || 0) >= 2;
        ck(
          tag,
          'default state composited RGB contrast (real leaf nodes + ancestor opacity) meets >= 4.5:1 text & >= 3:1 icon/2px focus ring',
          idleOk,
          `text=${r1(textFloat)} sec=${r1(secFloat)} curLbl=${r1(curLblSub)} reqLbl=${r1(reqLblSub)} val=${r1(curValSub)}/${r1(reqValSub)} onAcc=${r1(onAcc)} icon=${r1(iconFloat)} ring=${r1(btnRing)}/${r1(closeRing)}`,
        );

        // Checking state (#88316): settle round 1 so visible status slot is active, then trigger delayed round 2
        // and measure composited RGB contrast WHILE checking === true (button "检测中…" + visible status "检测中…" + icon + 2px focus ring)
        await page.evaluate(() => { window.__stubDelayMs = 0; window.__u6180.statusMode = 'normal'; });
        await page.getByTestId('opencode-v2-version-recheck').click();
        await page.waitForFunction(
          () => (document.querySelector('[data-testid="opencode-v2-version-gate-feedback"]')?.textContent || '').includes('仍需升级'),
          null,
          { timeout: 5_000 },
        );
        await page.evaluate(() => { window.__stubDelayMs = 650; window.__u6180.statusMode = 'normal'; });
        await page.getByTestId('opencode-v2-version-recheck').click();
        await page.waitForTimeout(100);
        await page.getByTestId('opencode-v2-provider-modal-close').focus();
        await page.waitForTimeout(40);
        const checkingSnap = await measureModal(page);
        const cv = checkingSnap.visuals;

        const chkStatus = rgbContrast(cv.feedbackText?.fg, cv.feedbackText?.bg);
        const chkBtn = rgbContrast(cv.btnLabel?.fg, cv.btnLabel?.bg);
        const chkCurLbl = rgbContrast(cv.vCurrentLabel?.fg, cv.vCurrentLabel?.bg);
        const chkReqLbl = rgbContrast(cv.vRequiredLabel?.fg, cv.vRequiredLabel?.bg);
        const chkIcon = rgbContrast(cv.closeIcon?.fg, cv.closeIcon?.bg);
        const chkSpinner = cv.spinner ? rgbContrast(cv.spinner.fg, cv.spinner.bg) : chkBtn;
        const chkCloseRing = rgbContrast(cv.closeOutline?.fg, cv.closeOutline?.bg);
        const chkOpFull = cv.feedbackText?.op === 1 && cv.btnLabel?.op === 1 && cv.vCurrentLabel?.op === 1 && cv.vRequiredLabel?.op === 1;
        const chkTextsValid = cv.feedbackText?.text.includes('检测中')
          && !cv.feedbackText?.text.includes('仍需升级')
          && cv.btnLabel?.text.includes('检测中');

        const chkOk = chkTextsValid && chkOpFull
          && chkStatus >= 4.5 && chkBtn >= 4.5 && chkCurLbl >= 4.5 && chkReqLbl >= 4.5
          && chkIcon >= 3.0 && chkSpinner >= 3.0 && chkCloseRing >= 3.0
          && (cv.closeOutline?.width || 0) >= 2;
        ck(
          `${tag}-checking`,
          'checking state composited RGB contrast (with ancestor opacity) meets >= 4.5:1 text & >= 3:1 icon/spinner/2px focus ring',
          chkOk,
          `status=${r1(chkStatus)} btn=${r1(chkBtn)} curLbl=${r1(chkCurLbl)} reqLbl=${r1(chkReqLbl)} icon=${r1(chkIcon)} spin=${r1(chkSpinner)} ring=${r1(chkCloseRing)} op=${cv.feedbackText?.op}/${cv.btnLabel?.op}`,
        );
      } finally {
        await ctx.close();
      }
    }
  }
} finally {
  await browser.close();
  web.close();
}

writeFileSync(
  `${OUT}/metrics-6180.json`,
  JSON.stringify({ passed, failed, pngCount: pngIndex.length, pngIndex, telemetry, report }, null, 2),
);
console.log(`\nupgrade-prompt-6180: ${passed}/${passed + failed} passed, ${pngIndex.length} PNGs written`);
if (failed > 0) process.exit(1);
