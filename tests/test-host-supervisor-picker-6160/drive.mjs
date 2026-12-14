// #6160 — HostSupervisorPickerScreen ("选服务器") Playwright visual + behavioral drive.
// Covers DoD 1–4 across 390x844 (phone) and 1280x900 (desktop):
//   - 13 mixed-state servers (ready, duplicate names, long name, unknown capability, secret keys some/empty/none, offline, no-permission, blocked)
//   - Search threshold (4 hidden vs 5 shown), 13 -> 1 -> 0 -> clear restores 13, Esc clears query first
//   - Single-server & multi-server click + rapid double-click enters wizard ONCE with 0 create_node calls; auto-refresh never navigates
//   - Non-enterable (offline / no_permission / blocked) rows have no chevron and never enter; unknown capability shows 创建能力未上报 and enters
//   - Initial skeleton, transient refresh error + retry preserves list, 401/403 permission loss withdraws stale list
//   - True empty list + desktop Local Hub LocalDaemonSetupCard + post-install reload
//   - Keyboard Tab + Enter activation, >=44x44 targets, accessible labels, zero horizontal overflow
//
// Writes all required PNGs into process.env.OUT (for CI drives-shard-* artifacts).

import { mkdirSync } from 'node:fs';
import { serveExport, initScript, findChromium, ANDROID_UA, TEST_LOCALE } from '../test-layout-sweep/harness.mjs';

const { chromium } = await import(process.env.PLAYWRIGHT_MODULE || 'playwright');
const WEB = process.env.WEB_DIR;
if (!WEB) throw new Error('need WEB_DIR (expo web export)');
const OUT = process.env.OUT || '';
if (OUT) mkdirSync(OUT, { recursive: true });

const nowIso = new Date().toISOString();
const readyMap = (count, extra = {}) => {
  const out = {};
  for (let i = 1; i <= count; i++) out[`rt-${i}`] = { ok: true, state: 'ready', reason: 'ok' };
  return { ...out, ...extra };
};

const MIXED_13 = [
  {
    daemon_node_id: 'd_6160_01',
    alias: 'daemon-vansins-Mac-mini',
    hostname: 'vansins-Mac-mini.local',
    online: true,
    last_seen_at: nowIso,
    can_create_nodes: true,
    create_capability_observed_ms_ago: 1200,
    host_telemetry: { alert_level: 'green', cpu_cores: 16, mem_gb: 31 },
    runtime_readiness: readyMap(8, { 'missing-rt': { ok: false, state: 'missing_cli', reason: '未安装' }, 'unk-rt': { ok: false, state: 'unknown' } }),
    allowed_secret_keys: [],
  },
  {
    daemon_node_id: 'd_6160_02',
    alias: 'daemon-gpu-cluster',
    hostname: 'h100-east.lan',
    online: true,
    last_seen_at: nowIso,
    can_create_nodes: true,
    create_capability_observed_ms_ago: 800,
    host_telemetry: { alert_level: 'green', cpu_cores: 32, mem_gb: 128 },
    runtime_readiness: readyMap(5),
    allowed_secret_keys: ['OPENAI_API_KEY', 'GITHUB_TOKEN'],
  },
  {
    daemon_node_id: 'd_6160_03',
    alias: 'daemon-gpu-cluster',
    hostname: 'h100-west.lan',
    online: true,
    last_seen_at: nowIso,
    can_create_nodes: true,
    create_capability_observed_ms_ago: 900,
    host_telemetry: { alert_level: 'green', cpu_cores: 64, mem_gb: 256 },
    runtimes_supported: ['claude-code-cli', 'codex-app-server', 'antigravity-acp'],
  },
  {
    daemon_node_id: 'd_6160_04_aaaa',
    alias: 'daemon-gpu-cluster',
    hostname: 'h100-west.lan',
    online: true,
    last_seen_at: nowIso,
    can_create_nodes: true,
    create_capability_observed_ms_ago: 950,
    host_telemetry: { alert_level: 'green', cpu_cores: 8, mem_gb: 16 },
    runtime_readiness: readyMap(3),
  },
  {
    daemon_node_id: 'd_6160_05',
    alias: 'daemon-production-ap-southeast-singapore-worker-node-09',
    hostname: 'sg-worker-09.internal',
    online: true,
    last_seen_at: nowIso,
    can_create_nodes: true,
    create_capability_observed_ms_ago: 1500,
    host_telemetry: { alert_level: 'yellow', cpu_cores: 12, mem_gb: 24 },
    runtime_readiness: readyMap(4),
  },
  {
    daemon_node_id: 'd_6160_06_unk',
    alias: 'daemon-legacy-compat',
    hostname: 'legacy-compat.lan',
    online: true,
    last_seen_at: nowIso,
    can_create_nodes: undefined,
    host_telemetry: { alert_level: 'green', cpu_cores: 4, mem_gb: 8 },
    runtimes_supported: ['claude-code-cli', 'codex-sdk'],
  },
  {
    daemon_node_id: 'd_6160_07',
    alias: 'daemon-build-runner-01',
    hostname: 'runner-01.lan',
    online: true,
    last_seen_at: nowIso,
    can_create_nodes: true,
    create_capability_observed_ms_ago: 500,
    host_telemetry: { alert_level: 'green', cpu_cores: 8, mem_gb: 16 },
    runtime_readiness: readyMap(6),
  },
  {
    daemon_node_id: 'd_6160_08',
    alias: 'daemon-build-runner-02',
    hostname: 'runner-02.lan',
    online: true,
    last_seen_at: nowIso,
    can_create_nodes: true,
    create_capability_observed_ms_ago: 500,
    host_telemetry: { alert_level: 'green', cpu_cores: 8, mem_gb: 16 },
    runtime_readiness: readyMap(2),
  },
  {
    daemon_node_id: 'd_6160_09',
    alias: 'daemon-qa-sandbox',
    hostname: 'qa-sandbox.lan',
    online: true,
    last_seen_at: nowIso,
    can_create_nodes: true,
    create_capability_observed_ms_ago: 500,
    host_telemetry: { alert_level: 'green', cpu_cores: 4, mem_gb: 12 },
    runtime_readiness: readyMap(3),
  },
  {
    daemon_node_id: 'd_6160_10',
    alias: 'daemon-staging-eu',
    hostname: 'eu-west-1.lan',
    online: true,
    last_seen_at: nowIso,
    can_create_nodes: true,
    create_capability_observed_ms_ago: 500,
    host_telemetry: { alert_level: 'green', cpu_cores: 16, mem_gb: 64 },
    runtime_readiness: readyMap(7),
  },
  {
    daemon_node_id: 'd_6160_11_off',
    alias: 'daemon-edge-offline',
    hostname: 'edge-off.lan',
    online: false,
    last_seen_at: nowIso,
    can_create_nodes: true,
    host_telemetry: { alert_level: 'gray', cpu_cores: 4, mem_gb: 8 },
  },
  {
    daemon_node_id: 'd_6160_12_noperm',
    alias: 'daemon-finance-locked',
    hostname: 'finance-01.lan',
    online: true,
    last_seen_at: nowIso,
    can_create_nodes: false,
    create_nodes_blocked_reason: 'permission_denied',
    create_capability_observed_ms_ago: 1000,
  },
  {
    daemon_node_id: 'd_6160_13_blk',
    alias: 'daemon-broken-cli',
    hostname: 'broken-cli.lan',
    online: true,
    last_seen_at: nowIso,
    can_create_nodes: false,
    create_nodes_blocked_reason: 'anet_bin_missing',
    create_capability_observed_ms_ago: 2000,
  },
];

let fails = 0;
const ck = (name, ok, extra = '') => {
  if (!ok) fails++;
  console.log(`${ok ? 'PASS' : 'FAIL'}: ${name}${extra ? ` (${extra})` : ''}`);
};

const web = await serveExport(WEB);
const browser = await chromium.launch({ headless: true, executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH || findChromium() });
const settle = (page, ms = 250) => page.waitForTimeout(ms);
const q = (id) => `[data-testid="${id}"]`;
const ROW_SEL = '[data-testid^="daemon-card-"]:not([data-testid="daemon-card-title"])';

const installPickerFixture = ({ initialMode, daemons, localProfile = false }) => {
  window.__pickerFixture = {
    mode: initialMode || 'ok',
    daemons: daemons || [],
    fetches: 0,
    createCalls: 0,
    installed: false,
  };
  window.__pickerRace = {
    holdNext: 0,
    pending: [],
    overrideOnce: null,
    releaseOldest() {
      const item = this.pending.shift();
      if (!item) return false;
      item.resolve();
      return true;
    },
  };
  window.__routeOverride = (u, bodyText) => {
    if (u.pathname === '/mcp' && bodyText && bodyText.includes('"create_node"')) {
      window.__pickerFixture.createCalls++;
    }
    if (u.pathname === '/api/host-supervisors') {
      window.__pickerFixture.fetches++;
      if (window.__pickerRace.overrideOnce) {
        const res = window.__pickerRace.overrideOnce;
        window.__pickerRace.overrideOnce = null;
        return res;
      }
      const m = window.__pickerFixture.mode;
      if (m === 'error500') return { __status: 500, ok: false, error: 'HTTP 500' };
      if (m === 'error401') return { __status: 401, ok: false, error: 'unauthorized' };
      const list = window.__pickerFixture.daemons;
      return { ok: true, count: list.length, daemons: list };
    }
    return undefined;
  };
  const urlByRid = new Map();
  const origInvoke = window.__TAURI_INTERNALS__.invoke.bind(window.__TAURI_INTERNALS__);
  window.__TAURI_INTERNALS__.invoke = async (cmd, args) => {
    if (cmd === 'plugin:http|fetch') {
      const rid = await origInvoke(cmd, args);
      if (args?.clientConfig?.url) urlByRid.set(rid, args.clientConfig.url);
      return rid;
    }
    if (cmd === 'plugin:http|fetch_send') {
      const url = urlByRid.get(args?.rid) || '';
      if (window.__pickerRace.holdNext > 0 && url.includes('/api/host-supervisors')) {
        window.__pickerRace.holdNext--;
        const capturedDaemons = JSON.parse(JSON.stringify(window.__pickerFixture.daemons));
        await new Promise((resolve) => {
          window.__pickerRace.pending.push({ resolve, capturedDaemons });
        });
        window.__pickerRace.overrideOnce = { ok: true, count: capturedDaemons.length, daemons: capturedDaemons };
      }
      return origInvoke(cmd, args);
    }
    if (localProfile) {
      if (cmd === 'load_active_desktop_profile') {
        const raw = await origInvoke(cmd, args);
        const parsed = JSON.parse(raw);
        parsed.profileId = 'local-workspace';
        return JSON.stringify(parsed);
      }
      if (cmd === 'start_local_hub' || cmd === 'local_hub_status') {
        const raw = await origInvoke('load_active_desktop_profile', {});
        const parsed = JSON.parse(raw);
        parsed.profileId = 'local-workspace';
        return JSON.stringify({
          state: 'running',
          endpoint: parsed.serverUrl,
          port: 9200,
          hubVersion: '0.2.702',
          pid: 1234,
          session: parsed,
          error: null,
          logsPath: '/tmp/local-hub.log',
          requiresMigration: false,
        });
      }
      if (cmd === 'local_daemon_scan') {
        return JSON.stringify({
          supported: true,
          shell: '/bin/zsh',
          daemonDir: '/tmp/local-daemon',
          daemonName: 'local-mac',
          hubEndpoint: 'http://127.0.0.1:9200',
          node: { path: '/usr/local/bin/node', version: '22.14.0' },
          npm: { path: '/usr/local/bin/npm', version: '10.9.0' },
          anet: window.__pickerFixture.installed ? { path: '/app/anet', version: '2.3.4' } : null,
          agentNode: window.__pickerFixture.installed ? { path: '/app/agent-node', version: '2.5.4' } : null,
          anetCompatible: window.__pickerFixture.installed,
          agentNodeCompatible: window.__pickerFixture.installed,
          profileExists: window.__pickerFixture.installed,
          nodeId: window.__pickerFixture.installed ? 'd_local_installed' : null,
          hostname: 'local-mac.local',
        });
      }
      if (cmd === 'local_daemon_install') {
        window.__pickerFixture.installed = true;
        window.__pickerFixture.daemons = [{
          daemon_node_id: 'd_local_installed',
          alias: 'daemon-local-mac',
          hostname: 'local-mac.local',
          online: true,
          last_seen_at: new Date().toISOString(),
          can_create_nodes: true,
          create_capability_observed_ms_ago: 200,
          host_telemetry: { alert_level: 'green', cpu_cores: 10, mem_gb: 32 },
          runtimes_supported: ['claude-code-cli', 'codex-app-server'],
        }];
        return JSON.stringify({
          ok: true,
          nodeId: 'd_local_installed',
          steps: [{ name: 'install', ok: true, output: 'done' }],
        });
      }
    }
    return origInvoke(cmd, args);
  };
};

const VIEWPORTS = [
  { name: 'phone-390x844', w: 390, h: 844, mobile: true },
  { name: 'desktop-1280x900', w: 1280, h: 900, mobile: false },
];

for (const vp of VIEWPORTS) {
  const ctx = await browser.newContext({
    locale: TEST_LOCALE,
    colorScheme: 'light',
    viewport: { width: vp.w, height: vp.h },
    ...(vp.mobile ? { userAgent: ANDROID_UA, isMobile: true, hasTouch: true, deviceScaleFactor: 2 } : {}),
  });
  const page = await ctx.newPage();
  const pageErrors = [];
  page.on('pageerror', (e) => pageErrors.push(String(e?.message || e)));
  await page.addInitScript(initScript, { theme: 'light' });
  await page.addInitScript(installPickerFixture, { initialMode: 'ok', daemons: MIXED_13 });
  await page.goto(`${web.url}?safeAreaSim=0,0,0,0`);
  await page.waitForFunction(() => !!window.__anetLayoutSweep, null, { timeout: 15000 });

  const shot = async (suffix) => {
    if (OUT) await page.screenshot({ path: `${OUT}/${vp.name}-${suffix}.png` });
  };
  const reopenPicker = async (nextDaemons) => {
    await page.evaluate((list) => {
      window.__pickerFixture.daemons = list;
      window.__anetLayoutSweep.setScreen({ name: 'agents' });
    }, nextDaemons);
    await page.waitForFunction(
      () => !document.querySelector('[data-testid="picker-group-card"], [data-testid="picker-empty"], [data-testid="picker-skeleton"], [data-testid="picker-error"]'),
      null,
      { timeout: 10000 },
    );
    await page.evaluate(() => window.__anetLayoutSweep.setScreen({ name: 'picker' }));
  };

  // ── A. Initial skeleton (with delayed response) ──
  await page.evaluate(() => { window.__stubDelayMs = 450; window.__anetLayoutSweep.setScreen({ name: 'picker' }); });
  await page.locator(q('picker-skeleton')).first().waitFor({ timeout: 3000 });
  const skelCount = await page.locator(q('picker-skeleton')).count();
  ck(`${vp.name}: initial load renders equal-height skeleton`, skelCount === 1);
  await page.evaluate(() => { window.__stubDelayMs = 0; });
  await page.locator(q('daemon-card-d_6160_01')).first().waitFor({ timeout: 10000 });
  await settle(page, 300);
  await shot('mixed-13');

  // ── B. Layout, density, naming, noise removal (DoD #1 & #3) ──
  const geom = await page.evaluate((rowSel) => {
    const group = document.querySelector('[data-testid="picker-group-card"]');
    const rows = [...document.querySelectorAll(rowSel)];
    const fullyVisible = rows.filter((el) => {
      const r = el.getBoundingClientRect();
      return r.top >= 0 && r.bottom <= window.innerHeight + 0.5 && r.height > 0;
    }).length;
    const firstRow = rows[0]?.getBoundingClientRect();
    const text = document.body.innerText;
    const targets = [...document.querySelectorAll(`[data-testid="picker-search-input"], ${rowSel}`)].map((el) => {
      const r = el.getBoundingClientRect();
      return { id: el.getAttribute('data-testid'), w: r.width, h: r.height };
    });
    const searchInputRect = document.querySelector('[data-testid="picker-search-input"]')?.getBoundingClientRect();
    return {
      groupW: group ? group.getBoundingClientRect().width : 0,
      rowCount: rows.length,
      fullyVisible,
      firstRowH: firstRow ? firstRow.height : 0,
      scrollW: document.documentElement.scrollWidth,
      innerW: window.innerWidth,
      hasDupTitle: /选择服务器（/.test(text),
      hasMachineId: /机器 ID/.test(text),
      hasNoSecretsNoise: /未授权任何密钥/.test(text),
      radios: document.querySelectorAll('[data-testid="daemon-radio"]').length,
      chips: document.querySelectorAll('[data-testid^="readiness-chip-"]').length,
      moreChips: document.querySelectorAll('[data-testid="readiness-more"]').length,
      footerNext: document.querySelectorAll('[data-testid="picker-next"]').length,
      firstTitle: rows[0]?.querySelector('[data-testid="daemon-card-title"]')?.textContent || '',
      firstSub: rows[0]?.querySelector('[data-testid="daemon-row-subtitle"]')?.textContent || '',
      dup1Title: document.querySelector('[data-testid="daemon-card-d_6160_02"] [data-testid="daemon-card-title"]')?.textContent || '',
      dup2Title: document.querySelector('[data-testid="daemon-card-d_6160_03"] [data-testid="daemon-card-title"]')?.textContent || '',
      dup3Title: document.querySelector('[data-testid="daemon-card-d_6160_04_aaaa"] [data-testid="daemon-card-title"]')?.textContent || '',
      unkSub: document.querySelector('[data-testid="daemon-card-d_6160_06_unk"] [data-testid="daemon-row-subtitle"]')?.textContent || '',
      offSub: document.querySelector('[data-testid="daemon-card-d_6160_11_off"] [data-testid="daemon-row-subtitle"]')?.textContent || '',
      nopermSub: document.querySelector('[data-testid="daemon-card-d_6160_12_noperm"] [data-testid="daemon-row-subtitle"]')?.textContent || '',
      blkSub: document.querySelector('[data-testid="daemon-card-d_6160_13_blk"] [data-testid="daemon-row-subtitle"]')?.textContent || '',
      offChev: document.querySelectorAll('[data-testid="daemon-chevron-d_6160_11_off"]').length,
      nopermChev: document.querySelectorAll('[data-testid="daemon-chevron-d_6160_12_noperm"]').length,
      blkChev: document.querySelectorAll('[data-testid="daemon-chevron-d_6160_13_blk"]').length,
      okChev: document.querySelectorAll('[data-testid="daemon-chevron-d_6160_01"]').length,
      okAria: document.querySelector('[data-testid="daemon-card-d_6160_01"]')?.getAttribute('aria-label') || '',
      minTargetW: Math.min(...targets.map((t) => t.w)),
      minTargetH: Math.min(...targets.map((t) => t.h)),
      searchInputW: searchInputRect ? searchInputRect.width : 0,
      searchInputH: searchInputRect ? searchInputRect.height : 0,
    };
  }, ROW_SEL);

  ck(`${vp.name}: 13 rows rendered with zero horizontal overflow (${geom.scrollW} <= ${geom.innerW})`, geom.rowCount === 13 && geom.scrollW <= geom.innerW);
  if (vp.mobile) {
    ck(`${vp.name}: first screen shows >= 6 complete rows (got ${geom.fullyVisible})`, geom.fullyVisible >= 6, `visible=${geom.fullyVisible}, rowH=${Math.round(geom.firstRowH)}`);
    ck(`${vp.name}: phone row height in [72, 86] (got ${Math.round(geom.firstRowH)})`, geom.firstRowH >= 72 && geom.firstRowH <= 86);
  } else {
    ck(`${vp.name}: desktop group centered maxWidth <= 720 (got ${Math.round(geom.groupW)})`, geom.groupW > 0 && geom.groupW <= 720.5);
    ck(`${vp.name}: desktop row height ~68 (got ${Math.round(geom.firstRowH)})`, geom.firstRowH >= 64 && geom.firstRowH <= 76);
  }
  ck(`${vp.name}: no duplicate title, radio, chips/+N, bottom footer, 机器 ID, or 未授权任何密钥`,
    !geom.hasDupTitle && !geom.hasMachineId && !geom.hasNoSecretsNoise && geom.radios === 0 && geom.chips === 0 && geom.moreChips === 0 && geom.footerNext === 0);
  ck(`${vp.name}: strips daemon- once and renders compact ready summary`,
    geom.firstTitle === 'vansins-Mac-mini' && geom.firstSub.includes('在线 · 16 核 · 31 GB · 8 种运行时就绪'),
    `${geom.firstTitle} | ${geom.firstSub}`);
  ck(`${vp.name}: disambiguates duplicate names cleanly`,
    geom.dup1Title !== geom.dup2Title && geom.dup2Title !== geom.dup3Title && geom.dup1Title.includes('h100-east.lan'),
    `${geom.dup1Title} | ${geom.dup2Title} | ${geom.dup3Title}`);
  ck(`${vp.name}: unknown capability shows 创建能力未上报; readonly rows have exact reasons & no chevron`,
    geom.unkSub.includes('创建能力未上报') && geom.offSub.includes('离线 · 等待重新连接') && geom.nopermSub.includes('无创建权限 · 请联系管理员') && geom.blkSub.includes('暂不可创建 · 请检查服务器')
    && geom.offChev === 0 && geom.nopermChev === 0 && geom.blkChev === 0 && geom.okChev === 1);
  ck(`${vp.name}: real picker-search-input & rows >= 44x44 and aria-label carries name + status + action`,
    geom.minTargetW >= 44 && geom.minTargetH >= 44 && geom.searchInputW >= 44 && geom.searchInputH >= 44
    && geom.okAria.includes('vansins-Mac-mini') && geom.okAria.includes('在线') && geom.okAria.includes('向导'),
    `min=${Math.round(geom.minTargetW)}x${Math.round(geom.minTargetH)} input=${Math.round(geom.searchInputW)}x${Math.round(geom.searchInputH)} aria=${geom.okAria}`);

  // ── C. Search 13 -> 1 -> 0 -> clear restores 13 + real >=44x44 edge focus & non-overlapping clear button + Esc (DoD #3 & #4) ──
  const searchInput = page.locator(q('picker-search-input'));
  ck(`${vp.name}: search bar visible for 13 servers`, (await searchInput.count()) === 1);
  // Click/tap top edge (y=top+1) and bottom edge (y=bottom-1) of picker-search-input to verify zero dead zone
  const inputBox = await searchInput.boundingBox();
  const hitPoint = async (x, y) => {
    if (vp.mobile) await page.touchscreen.tap(x, y);
    else await page.mouse.click(x, y);
  };
  await page.evaluate(() => (document.activeElement instanceof HTMLElement) && document.activeElement.blur());
  await hitPoint(inputBox.x + inputBox.width / 2, inputBox.y + 1);
  const topEdgeFocused = await page.evaluate(() => document.activeElement?.getAttribute('data-testid') === 'picker-search-input');
  await page.evaluate(() => (document.activeElement instanceof HTMLElement) && document.activeElement.blur());
  await hitPoint(inputBox.x + inputBox.width / 2, inputBox.y + inputBox.height - 1);
  const bottomEdgeFocused = await page.evaluate(() => document.activeElement?.getAttribute('data-testid') === 'picker-search-input');
  ck(`${vp.name}: clicking top & bottom edges of picker-search-input focuses input (${Math.round(inputBox.width)}x${Math.round(inputBox.height)})`,
    topEdgeFocused && bottomEdgeFocused && inputBox.width >= 44 && inputBox.height >= 44,
    `top=${topEdgeFocused} bottom=${bottomEdgeFocused}`);

  await searchInput.fill('  VANSINS-MAC ');
  await settle(page, 200);
  // Measure real picker-search-input + picker-search-clear both >=44x44 with zero overlap
  const clearGeo = await page.evaluate(() => {
    const inp = document.querySelector('[data-testid="picker-search-input"]')?.getBoundingClientRect();
    const clr = document.querySelector('[data-testid="picker-search-clear"]')?.getBoundingClientRect();
    return inp && clr
      ? { iw: inp.width, ih: inp.height, ir: inp.right, cw: clr.width, ch: clr.height, cl: clr.left }
      : null;
  });
  ck(`${vp.name}: picker-search-input & picker-search-clear both >= 44x44 with zero overlap`,
    !!clearGeo && clearGeo.iw >= 44 && clearGeo.ih >= 44 && clearGeo.cw >= 44 && clearGeo.ch >= 44 && clearGeo.ir <= clearGeo.cl + 0.5,
    JSON.stringify(clearGeo));
  ck(`${vp.name}: search narrows 13 -> 1 ignoring case & whitespace`, (await page.locator(ROW_SEL).count()) === 1);
  await searchInput.fill('definitely-no-match-6160');
  await settle(page, 200);
  ck(`${vp.name}: search zero-match shows 没有匹配的服务器 + 清空搜索 while keeping input`,
    (await page.locator(q('picker-search-empty')).count()) === 1 && (await searchInput.count()) === 1);
  await shot('search-zero');
  await page.locator(q('picker-clear-search-btn')).click();
  await settle(page, 200);
  ck(`${vp.name}: 清空搜索 restores all 13 rows`, (await page.locator(ROW_SEL).count()) === 13);

  // Esc clears search query first
  await searchInput.fill('qa-sandbox');
  await settle(page, 150);
  await page.keyboard.press('Escape');
  await settle(page, 150);
  ck(`${vp.name}: Esc clears active search query first`, (await searchInput.inputValue()) === '' && (await page.locator(ROW_SEL).count()) === 13);

  // ── D. Blocked diagnostic toggle & non-enterable rows never navigate (DoD #2) ──
  await page.locator(q('daemon-detail-toggle-d_6160_13_blk')).click();
  await settle(page, 150);
  ck(`${vp.name}: blocked row expands diagnostic detail`, (await page.locator(q('daemon-detail-text-d_6160_13_blk')).count()) === 1);
  await page.locator(q('daemon-card-d_6160_11_off')).click();
  await page.locator(q('daemon-card-d_6160_12_noperm')).click();
  await page.locator(q('daemon-card-d_6160_13_blk')).click();
  await settle(page, 200);
  ck(`${vp.name}: clicking offline / no-permission / blocked rows does not enter wizard`, (await page.locator(q('picker-group-card')).count()) === 1);

  // ── E. Transient refresh error preserves list, query & scroll + retry recovers; 401 withdraws stale list (DoD #4) ──
  if (!vp.mobile) {
    // Scroll down first to verify refresh preserves scroll offset
    const scrolledY = await page.evaluate(() => {
      const sc = document.querySelector('[data-testid="picker-scroll"]');
      if (sc) sc.scrollTop = 140;
      return sc ? sc.scrollTop : 0;
    });
    await settle(page, 150);
    await page.evaluate(() => { window.__pickerFixture.mode = 'error500'; });
    await page.locator(q('picker-refresh')).click();
    await settle(page, 300);
    const yAfterFail = await page.evaluate(() => document.querySelector('[data-testid="picker-scroll"]')?.scrollTop ?? 0);
    ck(`${vp.name}: transient refresh 500 keeps list, scroll (${Math.round(yAfterFail)}) and shows retry banner`,
      (await page.locator(q('picker-refresh-error')).count()) === 1
      && (await page.locator(ROW_SEL).count()) === 13
      && (scrolledY === 0 || yAfterFail >= 40));
    await page.evaluate(() => { window.__pickerFixture.mode = 'ok'; });
    await page.locator(q('picker-refresh-retry')).click();
    await settle(page, 300);
    const yAfterRetry = await page.evaluate(() => document.querySelector('[data-testid="picker-scroll"]')?.scrollTop ?? 0);
    ck(`${vp.name}: clicking retry recovers cleanly and preserves scroll (${Math.round(yAfterRetry)})`,
      (await page.locator(q('picker-refresh-error')).count()) === 0 && (scrolledY === 0 || yAfterRetry >= 40));

    await page.evaluate(() => { window.__pickerFixture.mode = 'error401'; });
    await page.locator(q('picker-refresh')).click();
    await settle(page, 300);
    ck(`${vp.name}: 401 auth loss withdraws stale server list immediately`,
      (await page.locator(q('picker-error')).count()) === 1 && (await page.locator(q('picker-group-card')).count()) === 0);
    await page.evaluate(() => { window.__pickerFixture.mode = 'ok'; });
    await page.locator(q('picker-retry')).click();
    await page.locator(q('daemon-card-d_6160_01')).first().waitFor({ timeout: 5000 });

    // ── E2. Concurrent out-of-order refresh race (A slow, B fast) (#88032) ──
    const triggerBackgroundPollA = async () => {
      await page.evaluate(() => {
        window.__pickerRace.holdNext = 1;
        document.dispatchEvent(new Event('visibilitychange'));
      });
      await page.waitForFunction(() => window.__pickerRace.pending.length === 1, null, { timeout: 5000 });
    };

    // Case 1: B returns 401 auth loss, then slow stale 200 A arrives -> discarded, list stays withdrawn, onPicked=0
    await triggerBackgroundPollA();
    await page.evaluate(() => { window.__pickerFixture.mode = 'error401'; });
    await page.locator(q('picker-refresh')).click();
    await page.locator(q('picker-error')).first().waitFor({ timeout: 5000 });
    await page.evaluate(() => window.__pickerRace.releaseOldest());
    await settle(page, 350);
    ck(`${vp.name}: race A-slow/B-401 discards stale success A (list stays withdrawn, onPicked=0)`,
      (await page.locator(q('picker-error')).count()) === 1
      && (await page.locator(ROW_SEL).count()) === 0
      && (await page.getByPlaceholder('例如 my-agent-1').count()) === 0);
    await page.evaluate(() => { window.__pickerFixture.mode = 'ok'; });
    await page.locator(q('picker-retry')).click();
    await page.locator(q('daemon-card-d_6160_01')).first().waitFor({ timeout: 5000 });
    await settle(page, 150);

    // Case 2: B removes target d_6160_01, then slow stale 200 A (with d_6160_01) arrives -> discarded, row never restored, onPicked=0
    await triggerBackgroundPollA();
    await page.evaluate((listWithoutFirst) => {
      window.__pickerFixture.daemons = listWithoutFirst;
    }, MIXED_13.slice(1));
    await page.locator(q('picker-refresh')).click();
    await page.waitForFunction(() => !document.querySelector('[data-testid="daemon-card-d_6160_01"]'), null, { timeout: 5000 });
    await page.evaluate(() => window.__pickerRace.releaseOldest());
    await settle(page, 350);
    ck(`${vp.name}: race A-slow/B-removed discards stale success A (removed d_6160_01 stays absent, onPicked=0)`,
      (await page.locator(q('daemon-card-d_6160_01')).count()) === 0
      && (await page.locator(ROW_SEL).count()) === 12
      && (await page.getByPlaceholder('例如 my-agent-1').count()) === 0);
    await page.evaluate((fullList) => { window.__pickerFixture.daemons = fullList; }, MIXED_13);
    await page.locator(q('picker-refresh')).click();
    await page.locator(q('daemon-card-d_6160_01')).first().waitFor({ timeout: 5000 });
    await settle(page, 150);
  }

  // ── F. Rapid double-click on enterable row enters wizard ONCE with 0 create_node requests; Back restores query & focus ──
  await searchInput.fill('vansins');
  await settle(page, 150);
  if (!vp.mobile) {
    // Tab from search input reaches the clear button / enterable row
    await searchInput.focus();
    await page.keyboard.press('Tab');
    await page.keyboard.press('Tab');
    const tabbedId = await page.evaluate(() => document.activeElement?.getAttribute('data-testid') || '');
    ck(`${vp.name}: Tab reaches picker controls / server row`, tabbedId === 'daemon-card-d_6160_01' || tabbedId === 'picker-search-clear', tabbedId);
  }
  await page.evaluate(() => {
    const el = document.querySelector('[data-testid="daemon-card-d_6160_01"]');
    if (el) { el.click(); el.click(); }
  });
  await page.getByPlaceholder('例如 my-agent-1').waitFor({ timeout: 5000 });
  const createsAfterPick = await page.evaluate(() => window.__pickerFixture.createCalls);
  ck(`${vp.name}: rapid double-click enters wizard with 0 create_node requests`, createsAfterPick === 0);

  // Return from wizard restores search query & focus on original row
  await page.getByText('返回服务器', { exact: true }).first().click();
  await page.locator(q('picker-search-input')).first().waitFor({ timeout: 5000 });
  await settle(page, 250);
  const restoredActiveId = await page.evaluate(() => document.activeElement?.getAttribute('data-testid') || '');
  ck(`${vp.name}: returning from wizard restores search query`, (await page.locator(q('picker-search-input')).inputValue()) === 'vansins');
  if (!vp.mobile) {
    ck(`${vp.name}: returning from wizard restores focus to picked row`, restoredActiveId === 'daemon-card-d_6160_01', restoredActiveId);
  }
  await page.locator(q('picker-search-clear')).click();
  await settle(page, 150);

  // Unknown capability row enters wizard on click/Enter; Space key also activates enterable row on desktop
  const unkLoc = page.locator(q('daemon-card-d_6160_06_unk')).first();
  await unkLoc.scrollIntoViewIfNeeded();
  if (!vp.mobile) {
    await unkLoc.focus();
    await page.keyboard.press('Enter');
  } else {
    await unkLoc.tap();
  }
  await page.getByPlaceholder('例如 my-agent-1').waitFor({ timeout: 5000 });
  ck(`${vp.name}: unknown capability row enters wizard (via keyboard Enter on desktop / tap on mobile)`, true);

  if (!vp.mobile) {
    await page.getByText('返回服务器', { exact: true }).first().click();
    await page.locator(q('daemon-card-d_6160_01')).first().waitFor({ timeout: 5000 });
    await settle(page, 200);
    const firstRowLoc = page.locator(q('daemon-card-d_6160_01')).first();
    await firstRowLoc.focus();
    await page.keyboard.press('Space');
    await page.getByPlaceholder('例如 my-agent-1').waitFor({ timeout: 5000 });
    ck(`${vp.name}: Space key activates focused server row`, true);
  }

  // ── G. Search threshold: 4 servers = no search, 5 servers = search shown (DoD #3) ──
  await reopenPicker(MIXED_13.slice(0, 4));
  await page.locator(q('daemon-card-d_6160_01')).first().waitFor({ timeout: 5000 });
  await settle(page, 200);
  ck(`${vp.name}: 4 servers hides search bar`, (await page.locator(q('picker-search-input')).count()) === 0);

  await reopenPicker(MIXED_13.slice(0, 5));
  await page.locator(q('picker-search-input')).first().waitFor({ timeout: 5000 });
  ck(`${vp.name}: 5 servers shows search bar`, (await page.locator(q('picker-search-input')).count()) === 1);

  // ── H. Single server: NO auto-pick (even across refresh), user actively taps to enter (DoD #1 & #2) ──
  await reopenPicker([MIXED_13[0]]);
  await page.locator(q('daemon-card-d_6160_01')).first().waitFor({ timeout: 5000 });
  await settle(page, 250);
  if (!vp.mobile) {
    const beforeRefresh = await page.evaluate(() => window.__pickerFixture.fetches);
    await page.locator(q('picker-refresh')).click();
    await settle(page, 300);
    const afterRefresh = await page.evaluate(() => window.__pickerFixture.fetches);
    ck(`${vp.name}: refresh on single server re-fetches (${beforeRefresh} -> ${afterRefresh}) without auto-navigating`,
      afterRefresh > beforeRefresh && (await page.locator(q('picker-group-card')).count()) === 1);
  }
  await shot('single');
  ck(`${vp.name}: single server stays on picker (no auto-pick) and shows 1 row`,
    (await page.locator(q('picker-group-card')).count()) === 1 && (await page.locator(ROW_SEL).count()) === 1);
  if (vp.mobile) await page.locator(q('daemon-card-d_6160_01')).first().tap();
  else await page.locator(q('daemon-card-d_6160_01')).first().click();
  await page.getByPlaceholder('例如 my-agent-1').waitFor({ timeout: 5000 });
  ck(`${vp.name}: tapping single server enters wizard directly`, true);

  // ── I. All-unavailable servers still render list & reasons (never empty) ──
  await reopenPicker(MIXED_13.slice(10));
  await page.locator(q('daemon-card-d_6160_11_off')).first().waitFor({ timeout: 5000 });
  ck(`${vp.name}: all-unavailable list renders all 3 machines with reasons (not empty)`,
    (await page.locator(ROW_SEL).count()) === 3 && (await page.locator(q('picker-empty')).count()) === 0);

  // ── J. True empty list (DoD #1 & #4) ──
  await reopenPicker([]);
  await page.locator(q('picker-empty')).first().waitFor({ timeout: 5000 });
  await settle(page, 250);
  await shot('empty');
  ck(`${vp.name}: true empty list shows 还没有服务器 + 刷新 button`,
    (await page.locator(q('picker-empty')).textContent()).includes('还没有服务器') && (await page.locator(q('picker-empty-refresh')).count()) === 1);

  // #6256: use actual runtime IDs. A family can have multiple probes on one host.
  const hosts = ['studio', 'dev', 'edge-01', 'office', 'macbook', 'cloud', 'build', 'design', 'qa', 'web', 'linux', 'windows', 'archive'];
  const runtimes = [
    ['codex-app-server', 'codex-sdk', 'opencode-cli', 'claude-code-cli'],
    ['codex-app-server', 'opencode-cli', 'antigravity-acp', 'grok-build-acp', 'claude-code-cli'],
    ['opencode-cli'], ['claude-code-cli'], ['codex-app-server', 'antigravity-acp'], ['grok-build-acp'], ['claude-code-cli'],
  ];
  const branded = hosts.map((name, i) => {
    const ids = runtimes[i % runtimes.length];
    return {
      ...MIXED_13[0], alias: 'daemon-' + name, hostname: name + '.local', daemon_node_id: 'brand-' + i,
      host_telemetry: { alert_level: 'green', cpu_cores: i % 2 ? 8 : 16, mem_gb: i % 3 ? 32 : 16 },
      runtimes_supported: ids,
      runtime_readiness: i === 8 ? undefined : Object.fromEntries(ids.map(id => [id, { ok: true, state: 'ready' }])),
      online: i !== 7, can_create_nodes: i !== 11,
    };
  });
  await reopenPicker(branded);
  const pick = suffix => page.getByTestId('picker-runtime-' + suffix);
  await pick('codex').waitFor();
  const studio = page.getByTestId('daemon-card-brand-0');
  const geometry = await studio.boundingBox();
  const tags = await page.getByTestId('picker-runtime-filters').getByRole('button').evaluateAll(btns =>
    btns.map(b => b.getBoundingClientRect().height));
  ck(vp.name + ': filters hit areas, row stays compact and shows ready brands', tags.length === 6 && tags.every(h => h >= 44)
    && geometry.height <= (vp.mobile ? 86 : 76) && (await studio.innerText()).includes('OpenCode')
    && (await page.getByTestId('daemon-card-brand-1').innerText()).includes(vp.mobile ? '+2' : 'Grok'), { tags, geometry });
  await shot('ready');
  await pick('codex').click();
  ck(vp.name + ': exactly three ready hosts despite duplicate, missing, offline and denied probes',
    await page.locator('[data-testid^="daemon-card-brand-"]').count() === 3 && (await pick('codex').innerText()).includes('3'));
  await searchInput.fill('studio');
  await studio.click();
  await page.getByPlaceholder('例如 my-agent-1').waitFor({ timeout: 5000 });
  await page.getByText('返回服务器', { exact: true }).first().click();
  await pick('codex').waitFor();
  ck(vp.name + ': back from wizard restores brand and query without creating nodes',
    (await pick('codex').getAttribute('aria-pressed')) === 'true' && await searchInput.inputValue() === 'studio'
    && await page.evaluate(() => window.__pickerFixture.createCalls === 0));
  await searchInput.fill('edge-01');
  await page.getByTestId('picker-clear-search-btn').click();
  ck(vp.name + ': clear resets both filters', (await searchInput.inputValue()) === ''
    && await page.locator('[data-testid^="daemon-card-brand-"]').count() === 13);
  await pick('opencode').click();
  await shot('opencode');
  await page.keyboard.press('Escape');
  ck(vp.name + ': Escape removes an active runtime filter', await page.locator('[data-testid^="daemon-card-brand-"]').count() === 13);

  ck(`${vp.name}: zero page errors`, pageErrors.length === 0, pageErrors.slice(0, 3).join(' | '));
  await ctx.close();
}

// ── K. Desktop Local Hub empty state: LocalDaemonSetupCard + post-install reload (DoD #1 & #4) ──
{
  const ctx = await browser.newContext({
    locale: TEST_LOCALE,
    colorScheme: 'light',
    viewport: { width: 1280, height: 900 },
  });
  const page = await ctx.newPage();
  await page.addInitScript(initScript, { theme: 'light' });
  await page.addInitScript(installPickerFixture, { initialMode: 'ok', daemons: [], localProfile: true });
  await page.goto(`${web.url}?safeAreaSim=0,0,0,0`);
  await page.waitForFunction(() => !!window.__anetLayoutSweep, null, { timeout: 15000 });
  await page.evaluate(() => window.__anetLayoutSweep.setScreen({ name: 'picker' }));
  await page.locator(q('local-daemon-setup-card')).first().waitFor({ timeout: 10000 });
  await settle(page, 300);
  if (OUT) await page.screenshot({ path: `${OUT}/desktop-1280x900-local-setup.png` });
  ck('desktop-1280x900-local-setup: LocalDaemonSetupCard renders alongside empty state',
    (await page.locator(q('local-daemon-setup-card')).count()) === 1 && (await page.locator(q('picker-empty')).count()) === 1);

  // Scan then install local daemon and verify post-install reload brings the installed server into the list
  await page.locator(q('local-daemon-scan')).click();
  await page.locator(q('local-daemon-install')).first().waitFor({ timeout: 5000 });
  await page.locator(q('local-daemon-install')).click();
  await page.locator(q('daemon-card-d_local_installed')).first().waitFor({ timeout: 8000 });
  ck('desktop-1280x900-local-setup: post-install reload displays installed local daemon', (await page.locator(q('daemon-card-d_local_installed')).count()) === 1);
  await ctx.close();
}

await browser.close();
web.close();
console.log(`\ntest-host-supervisor-picker-6160: ${fails === 0 ? 'ALL PASS' : `${fails} FAILED`}`);
process.exit(fails ? 1 : 0);
