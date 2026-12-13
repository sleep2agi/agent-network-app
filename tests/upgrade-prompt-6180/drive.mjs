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

function parseRgb(str) {
  const m = /rgba?\(\s*([\d.]+)\s*,\s*([\d.]+)\s*,\s*([\d.]+)(?:\s*,\s*([\d.]+))?/.exec(String(str || ''));
  if (!m) return null;
  const a = m[4] === undefined ? 1 : Number(m[4]);
  if (a === 0) return null;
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
    providerCalls: [],
    applyCalls: [],
    // 'normal' | 'still' | 'fail' | 'wrong_node' | 'wrong_network' | 'upgraded_preview' | 'upgraded_stable'
    statusMode: 'normal',
    designerVersion: nodeVersion,
    extraVersion,
  };

  const makeNodes = () => ([
    {
      node_id: 'n_designer',
      alias,
      lifecycle_state: 'running',
      runtime: 'opencode-cli',
      version: window.__u6180.designerVersion,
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
      version: window.__u6180.extraVersion,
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
      version: '2.5.2',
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
      window.__u6180.statusCalls += 1;
      const mode = window.__u6180.statusMode;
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
        return { ok: true, sessions: makeDefaultSessions() };
      }
      if (mode === 'upgraded_stable') {
        window.__u6180.designerVersion = '2.5.2';
        return { ok: true, sessions: makeDefaultSessions() };
      }
      if (mode === 'late_designer_upgrade') {
        return {
          ok: true,
          sessions: [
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
          ],
        };
      }
      return { ok: true, sessions: makeDefaultSessions() };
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
    const vCurrent = document.querySelector('[data-testid="opencode-v2-version-gate-versions-current"]');
    const vRequired = document.querySelector('[data-testid="opencode-v2-version-gate-versions-required"]');
    const recheckBtn = document.querySelector('[data-testid="opencode-v2-version-recheck"]');
    const blockedFake = document.querySelector('[data-testid="opencode-v2-version-blocked-action"]');
    const stackedVersions = Boolean(document.querySelector('[data-testid="opencode-v2-version-gate-versions-stacked"]'));
    const colVersions = Boolean(document.querySelector('[data-testid="opencode-v2-version-gate-versions-columns"]'));

    const rect = (el) => {
      if (!el) return null;
      const b = el.getBoundingClientRect();
      return { x: Math.round(b.left), y: Math.round(b.top), w: Math.round(b.width), h: Math.round(b.height), right: Math.round(b.right), bottom: Math.round(b.bottom) };
    };
    const cs = (el) => (el ? getComputedStyle(el) : null);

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
      subtitleText: subtitle?.textContent || '',
      subtitleAria: subtitle?.getAttribute('aria-label') || '',
      recheckText: recheckBtn?.textContent || '',
      hasFakeDisabled: Boolean(blockedFake) || cardText.includes('请先升级节点') || cardText.includes('Upgrade node first'),
      hasLegacyCopy: /anet pair|60 秒|60s|重装|reinstall|需要升级节点版本|Node upgrade required/i.test(cardText),
      stackedVersions,
      colVersions,
      pageOverflow,
      cardOverflow,
      cardBg: cs(card)?.backgroundColor || '',
      titleColor: cs(title)?.color || '',
      subtitleColor: cs(subtitle)?.color || '',
      hintColor: cs(hint)?.color || '',
      vBoxBg: vBoxCs?.backgroundColor || '',
      vLabelColor: cs(vBox?.querySelector('div, span'))?.color || '',
      vValueColor: cs(vCurrent)?.color || '',
      btnBg: cs(recheckBtn)?.backgroundColor || '',
      btnTextColor: cs(recheckBtn?.querySelector('div, span'))?.color || '',
      closeIconColor: cs(closeBtn?.querySelector('svg, div, span'))?.color || '',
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

          // Check height stability during "检测中…" and single in-flight lock on rapid triple-click (first combo per viewport)
          if (themeStyle === 'neutral' && themeMode === 'light') {
            await page.evaluate(() => {
              window.__u6180.statusCalls = 0;
              window.__u6180.statusMode = 'normal';
              window.__stubDelayMs = 450;
            });
            const idleH = m.cardR.h;
            const btn = page.getByTestId('opencode-v2-version-recheck');
            await btn.click();
            await page.waitForTimeout(80);
            // Attempt rapid duplicate clicks while in-flight
            await btn.click({ force: true }).catch(() => {});
            await btn.click({ force: true }).catch(() => {});
            const during = await page.evaluate(() => ({
              h: Math.round(document.querySelector('[data-testid="opencode-v2-provider-modal"]')?.getBoundingClientRect().height || 0),
              text: document.querySelector('[data-testid="opencode-v2-version-recheck"]')?.textContent || '',
            }));
            await page.waitForSelector('[data-testid="opencode-v2-version-gate-feedback"]', { timeout: 5_000 });
            const after = await page.evaluate(() => ({
              statusCalls: window.__u6180.statusCalls,
              providerCalls: window.__u6180.providerCalls.length,
              feedback: document.querySelector('[data-testid="opencode-v2-version-gate-feedback"]')?.textContent || '',
              liveRole: document.querySelector('[data-testid="opencode-v2-version-gate-feedback"]')?.getAttribute('role') || '',
              liveAttr: document.querySelector('[data-testid="opencode-v2-version-gate-feedback"]')?.getAttribute('aria-live') || '',
            }));
            ck(
              tag,
              'checking shows "检测中…" with 0px height jump, rapid clicks send only 1 status read, still outdated shows "仍需升级"',
              Math.abs(during.h - idleH) <= 1
                && during.text.includes('检测中')
                && after.statusCalls === 1
                && after.providerCalls === 0
                && after.feedback.includes('仍需升级')
                && after.liveRole === 'status' && after.liveAttr === 'polite',
              `idleH=${idleH} checkingH=${during.h} calls=${after.statusCalls} fb=${after.feedback}`,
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

      // 3a. HTTP 500 failure -> "未能获取版本，请重试", never treats cached version as fresh
      await page.evaluate(() => { window.__stubDelayMs = 0; window.__u6180.statusMode = 'fail'; });
      await page.getByTestId('opencode-v2-version-recheck').click();
      await page.waitForFunction(
        () => (document.querySelector('[data-testid="opencode-v2-version-gate-feedback"]')?.textContent || '').includes('未能获取版本'),
        null,
        { timeout: 5_000 },
      );
      const afterFail = await page.evaluate(() => ({
        fb: document.querySelector('[data-testid="opencode-v2-version-gate-feedback"]')?.textContent || '',
        rpc: window.__u6180.providerCalls.length,
      }));
      ck('state-machine', 'HTTP 500 failure shows "未能获取版本，请重试" with 0 Provider RPCs', afterFail.fb.includes('未能获取版本，请重试') && afterFail.rpc === 0, JSON.stringify(afterFail));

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
      // Click real Recheck (still outdated -> "仍需升级", then upgraded -> gate disappears & Apply enabled without auto-apply)
      await page.getByTestId('hub-provider-opencode-version-recheck-n_designer').click();
      await page.waitForSelector('[data-testid="hub-provider-opencode-version-gate-n_designer-feedback"]', { timeout: 5_000 });
      const hubStillText = await page.getByTestId('hub-provider-opencode-version-gate-n_designer-feedback').innerText();
      await page.evaluate(() => { window.__u6180.statusMode = 'upgraded_stable'; });
      await page.getByTestId('hub-provider-opencode-version-recheck-n_designer').click();
      await page.getByTestId('hub-provider-opencode-version-gate-n_designer').waitFor({ state: 'detached', timeout: 5_000 });
      const hubApplyCount = await page.evaluate(() => window.__u6180.applyCalls.length);
      ck(
        'hub-list',
        'HubProviderManagementScreen shows compact version summary + real recheck, keeps Apply disabled when outdated, and unlocks on 2.5.2 without auto-applying',
        pageErrors.length === 0
          && hubBefore.hasGate && hubBefore.hasRecheck && hubBefore.recheckH >= 44
          && hubBefore.applyDisabled && !hubBefore.applyHasFakeLabel && hubBefore.gateBorderW === 0 && !hubBefore.hasLegacy
          && hubStillText.includes('仍需升级')
          && hubApplyCount === 0,
        JSON.stringify({ ...hubBefore, hubStillText, hubApplyCount }),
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
      await page.getByTestId('node-section-nav').getByText('模型与运行时', { exact: true }).first().click();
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
      await page.getByTestId('opencode-v2-version-recheck').click();
      await page.waitForSelector('[data-testid="opencode-v2-version-gate-body-feedback"]', { timeout: 5_000 });
      await page.evaluate(() => { window.__u6180.statusMode = 'upgraded_stable'; });
      await page.getByTestId('opencode-v2-version-recheck').click();
      await page.getByTestId('opencode-v2-provider-panel').waitFor({ timeout: 10_000 });
      ck(
        'node-detail-embedded',
        'NodeDetailScreen embedded prompt reuses body without duplicate modal header/close and upgrades in-place',
        pageErrors.length === 0 && emb.closeCount === 0 && emb.fakeCount === 0 && emb.hasVersion && !emb.hasLegacy,
        JSON.stringify(emb),
      );
    } finally {
      await ctx.close();
    }
  }

  // ═══════════════════════════════════════════════════════════════════════════
  // 5. DoD #5 — All 5 themes x light/dark (10 pairs) computed DOM RGB contrast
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
        await page.waitForTimeout(80);
        const btnOutline = await page.evaluate(() => {
          const el = document.querySelector('[data-testid="opencode-v2-version-recheck"]');
          const cs = el ? getComputedStyle(el) : null;
          return { color: cs?.outlineColor || '', width: parseFloat(cs?.outlineWidth || '0') || 0 };
        });
        await page.getByTestId('opencode-v2-provider-modal-close').focus();
        await page.waitForTimeout(80);
        const closeOutline = await page.evaluate(() => {
          const el = document.querySelector('[data-testid="opencode-v2-provider-modal-close"]');
          const cs = el ? getComputedStyle(el) : null;
          return { color: cs?.outlineColor || '', width: parseFloat(cs?.outlineWidth || '0') || 0 };
        });
        const m = await measureModal(page);

        const textFloat = rgbContrast(m.titleColor, m.cardBg);
        const secFloat = rgbContrast(m.subtitleColor, m.cardBg);
        const hintFloat = rgbContrast(m.hintColor, m.cardBg);
        const valSub = rgbContrast(m.vValueColor, m.vBoxBg);
        const lblSub = rgbContrast(m.vLabelColor, m.vBoxBg);
        const onAcc = rgbContrast(m.btnTextColor, m.btnBg);
        const iconFloat = rgbContrast(m.closeIconColor || m.subtitleColor, m.cardBg);
        const btnRing = rgbContrast(btnOutline.color, m.cardBg);
        const closeRing = rgbContrast(closeOutline.color, m.cardBg);

        const ok = textFloat >= 4.5 && secFloat >= 4.5 && hintFloat >= 4.5
          && valSub >= 4.5 && lblSub >= 4.5 && onAcc >= 4.5
          && iconFloat >= 3.0 && btnRing >= 3.0 && closeRing >= 3.0
          && btnOutline.width >= 2 && closeOutline.width >= 2;
        ck(
          tag,
          'computed RGB contrast meets >= 4.5:1 text & >= 3:1 icon/2px focus ring',
          ok,
          `text/f=${r1(textFloat)} sec/f=${r1(secFloat)} val/s=${r1(valSub)} lbl/s=${r1(lblSub)} onAcc=${r1(onAcc)} icon=${r1(iconFloat)} ring=${r1(btnRing)}/${r1(closeRing)}`,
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
