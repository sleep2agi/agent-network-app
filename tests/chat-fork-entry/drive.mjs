// Real production React mount, synthetic transport only. No native/live account.
import assert from 'node:assert/strict';
import { mkdirSync } from 'node:fs';
import { serveExport, initScript, TEST_LOCALE, ANDROID_UA } from '../test-layout-sweep/harness.mjs';
const { chromium } = await import(process.env.PLAYWRIGHT_MODULE || 'playwright');
const out = process.env.SHOT_DIR || '/tmp/opencode/chat-fork-shots';
mkdirSync(out, { recursive: true });
const web = await serveExport(process.env.WEB_DIR);
const browser = await chromium.launch({ headless: true, executablePath: process.env.CHROMIUM_PATH, args: ['--no-sandbox'] });
let checks = 0;
const ck = (name, result) => { assert.ok(result, name); checks++; console.log(`PASS ${name}`); };
function fixture() {
  window.__chatFork = { mode: 'fail', missing: false, unmanaged: false, prevRefused: false, adoptCapable: true, hostMissing: false, manual: false, machines: true, registrations: [], receipt: true, online: false, adoptMode: 'ok', adoptCalls: 0, calls: [], directory: 0, creates: 0, gets: 0 };
  window.__routeOverride = (url, raw, method) => {
    const p = new URL(url).pathname;
    const fx = window.__chatFork;
    // Independent configuration copy with an unmanaged Windows source and no local service.
    if (fx.manual) {
      const v2 = fx.manual === 'v2';
      const runtime = v2 ? 'opencode-cli' : 'antigravity-acp';
      const source = { alias: 'A', node_id: 'manual_a', network_id: 'net-sweep', status: 'idle',
        hostname: 'work-pc', runtime: v2 ? 'opencode-sdk' : 'antigravity', opencode_generation: v2 ? 'v2' : undefined,
        model: v2 ? 'demo/sample' : 'gemini-4-neon-high', managed: 'none',
        department_id: 'design', project_dir: 'C:\\work\\project', session_id: 'private-source' };
      const name = 'A3号';
      if (p === '/api/status') return { sessions: [source, { ...source, alias: name, node_id: fx.online ? 'new_id' : 'unrelated' }] };
      if (p === '/api/nodes') return { nodes: [source, { alias: 'A2号', node_id: 'used' }] };
      if (p === '/health') return { ok: true, capabilities: ['create_node_department'] };
      if (p === '/api/host-supervisors') return { ok: true, daemons: [
        { daemon_node_id: 'same', alias: '本机', hostname: 'work-pc', online: false, runtimes_supported: [runtime] },
        { daemon_node_id: 'other', alias: '创作工作站', hostname: 'studio', online: fx.machines, can_create_nodes: true,
          default_workdir_root: v2 ? undefined : '/projects',
          runtimes_supported: [runtime], runtime_readiness: { [runtime]: { state: 'ready' } } },
        ...(v2 ? [{ daemon_node_id: 'another', alias: '测试机器', hostname: 'test', online: true, runtimes_supported: [runtime] }] : []),
      ] };
      if (p === '/mcp' && method === 'POST') {
        const body = JSON.parse(raw);
        if (body.params?.name === 'create_node') {
          fx.registrations.push(body.params.arguments);
          const reply = v2 ? { ok: false, error: 'insufficient_role_for_create_node' }
            : fx.receipt ? { ok: true, request_id: 'req_new' } : { ok: true };
          return { result: { content: [{ type: 'text', text: JSON.stringify(reply) }] } };
        }
      }
      if (p === '/api/node-create-requests') {
        fx.statusReads = (fx.statusReads || 0) + 1;
        return { ok: true, request: { status: 'succeeded', request_id: 'req_new', child_name: name,
          runtime: 'antigravity-acp', child_node_id: 'new_id' } };
      }
    }
    if (p === '/api/status') return { ok: true, sessions: ['A', 'B'].map(alias => ({
      alias, node_id: `n_${alias}`, network_id: 'net-sweep', runtime: 'opencode-cli', status: 'idle',
      session_id: fx.missing ? undefined : `ses_${alias}123`, project_dir: '/work/current-project',
    })) };
    if (p === '/api/nodes') return { ok: true, nodes: ['A', 'B'].map(alias => ({ alias, node_id: `n_${alias}`,
      runtime: 'opencode-cli', opencode_generation: 'v2', lifecycle_daemon_node_id: 'd_fixture',
      ...(fx.hostMissing ? {} : { hostname: 'host-a' }),
      ...(fx.unmanaged
        ? {
            managed: 'none',
            adoption: fx.prevRefused
              ? { request_id: 'adopt_req_prev_A', daemon_node_id: 'd_fixture', status: 'refused', error: 'daemon_offline' }
              : { status: 'none' },
          }
        : { managed: 'adopted', adoption: { request_id: 'adopt_req_B', daemon_node_id: 'd_fixture', status: 'active', error: null } }) })) };
    // 2026-11-27 / #6152：手动启动的源（managed:'none'）—— fork 弹窗里就地启用托管。
    if (p === '/api/host-supervisors') return { ok: true, daemons: [{ daemon_node_id: 'd_fixture', alias: '示例守护', hostname: 'host-a', online: true, adopt_capable: fx.adoptCapable }] };
    if (p === '/mcp' && method === 'POST') {
      const parsed = JSON.parse(raw || '{}');
      if (parsed?.params?.name === 'request_adopt_node') {
        fx.adoptCalls++;
        if (fx.adoptMode === 'drop_receipt') {
          return { result: { content: [{ text: JSON.stringify({ ok: true }) }] } };
        }
        return { result: { content: [{ text: JSON.stringify({ ok: true, request_id: 'adopt_req_1' }) }] } };
      }
    }
    if (p.includes('/source/directory')) { fx.directory++; return { ok: false, error: 'directory_must_not_be_called' }; }
    if (p.includes('/source/project-create')) { fx.creates++; return { ok: false, error: 'create_must_not_be_called' }; }
    if (p === '/api/node-session-control/source' && method === 'POST') {
      fx.calls.push(JSON.parse(raw));
      if (fx.mode === 'unknown') return { ok: true, request_id: 'fork_fixture', status: 'unknown_rotation_required' };
      return { ok: false, error: 'source_preview_unavailable' };
    }
    if (p === '/api/node-session-control/source/fork_fixture') { fx.gets++; return { ok: true, request_id: 'fork_fixture', status: 'unknown_rotation_required' }; }
    return undefined;
  };
}
async function mount(viewport) {
  const ctx = await browser.newContext({ viewport, locale: TEST_LOCALE, ...(viewport.width < 600 ? { userAgent: ANDROID_UA, isMobile: true, hasTouch: true, deviceScaleFactor: 2 } : {}) });
  const page = await ctx.newPage();
  const errors = [];
  page.on('pageerror', error => errors.push(String(error)));
  await page.addInitScript(initScript, { theme: 'light' });
  await page.addInitScript(fixture);
  await page.goto(`${web.url}?safeAreaSim=0,0,0,0`);
  await page.waitForFunction(() => !!window.__anetLayoutSweep);
  await page.evaluate(() => window.__anetLayoutSweep.setScreen({ name: 'chat', alias: 'A' }));
  await page.getByTestId('chat-header-more').waitFor();
  return { ctx, page, errors };
}
async function open(page) {
  await page.getByTestId('chat-header-more').click();
  await page.getByTestId('chat-info-row-fork').click();
  await page.getByTestId('source-fork-frame').waitFor();
}
async function bounds(page, viewport) {
  const box = await page.getByTestId('source-fork-frame').boundingBox();
  ck('palette fits viewport', box && box.x >= 0 && box.y >= 0 && box.x + box.width <= viewport.width + 1 && box.y + box.height <= viewport.height + 1);
}
try {
  for (const [name, viewport] of [['desktop', { width: 1280, height: 900 }], ['phone', { width: 390, height: 844 }]]) {
    const { ctx, page, errors } = await mount(viewport);
    const composerBefore = await page.getByTestId('composer-model-entry').boundingBox();
    await page.getByTestId('chat-header-more').click();
    await page.getByTestId('chat-info-row-fork').waitFor();
    ck(`${name}: fork is a node menu row, not a composer pill`, await page.getByTestId('chat-info-row-fork').count() === 1);
    await page.screenshot({ path: `${out}/${name}-entry.png` });
    await page.getByTestId('chat-info-row-fork').click();
    await page.getByTestId('source-palette-row-ses_A123-check').waitFor();
    ck(`${name}: current node only, unique checked native session`, await page.locator('[data-testid$="-check"]').count() === 1 && await page.getByTestId('source-palette-row-ses_B123').count() === 0);
    ck(`${name}: no directory/create side effects`, await page.evaluate(() => window.__chatFork.directory === 0 && window.__chatFork.creates === 0));
    ck(`${name}: path group has count 1`, (await page.getByTestId('source-palette-group-fork:/work/current-project-count').innerText()) === '1');
    await bounds(page, viewport);
    await page.screenshot({ path: `${out}/${name}-open.png` });
    // 只有一个源会话时 Fork 浮层不放搜索框（admin 11-11「有点丑」），也不摆 network / mode= 这类内部字段。
    ck(`${name}: single-source fork has no search box and no internal ids`, await page.getByTestId('source-palette-search').count() === 0 && await page.getByTestId('source-fork-network').count() === 0 && !(await page.getByTestId('source-fork-frame').innerText()).includes('fork_independent'));
    await page.getByTestId('source-palette-row-ses_A123').click();
    await page.getByTestId('source-fork-child-name').fill('chat-fork-child');
    ck(`${name}: fork offers new-folder and same-folder`, await page.getByTestId('source-fork-folder-new').count() === 1 && await page.getByTestId('source-fork-folder-same').count() === 1);
    await bounds(page, viewport);
    await page.screenshot({ path: `${out}/${name}-selected.png` });
    // 这些用例测的是同目录 source fork；fork 默认是「新目录」（admin 2026-11-10），先切到同目录。
    await page.getByTestId('source-fork-folder-same').click();
    await page.getByTestId('source-fork-submit').click();
    await page.getByTestId('source-fork-message').waitFor();
    const error = await page.getByTestId('source-fork-message').innerText();
    ck(`${name}: real gate error visible, no fallback`, error.includes('source_preview_unavailable') && error.includes('不会退回普通创建'));
    const calls = await page.evaluate(() => window.__chatFork.calls);
    assert.deepEqual(Object.keys(calls[0]).sort(), ['child_name', 'intent_id', 'mode', 'network_id', 'session_id', 'source_node_id']);
    ck(`${name}: exact current source/native session and fork mode`, calls.length === 1 && calls[0].session_id === 'ses_A123' && calls[0].source_node_id === 'n_A' && calls[0].mode === 'fork_independent' && calls[0].network_id === 'net-sweep');
    await bounds(page, viewport);
    await page.screenshot({ path: `${out}/${name}-failure.png` });
    await page.getByTestId('source-fork-frame-close').click();
    const composerAfter = await page.getByTestId('composer-model-entry').boundingBox();
    ck(`${name}: composer layout unchanged`, composerBefore && composerAfter && Math.abs(composerAfter.height - composerBefore.height) <= 1 && Math.abs(composerAfter.width - composerBefore.width) <= 1);
    await page.evaluate(() => { window.__chatFork.mode = 'unknown'; });
    await open(page);
    // 这些用例测的是同目录 source fork；fork 默认是「新目录」（admin 2026-11-10），先切到同目录。
    await page.getByTestId('source-fork-folder-same').click();
    await page.getByTestId('source-fork-submit').click();
    await page.getByTestId('source-fork-status').waitFor();
    ck(`${name}: unknown disables submit rather than generating another intent`, await page.getByTestId('source-fork-submit').getAttribute('aria-disabled') === 'true');
    ck(`${name}: unknown added only one POST`, await page.evaluate(() => window.__chatFork.calls.length === 2));
    await page.getByTestId('source-fork-frame-close').click();
    await page.evaluate(() => { window.__chatFork.missing = true; });
    await open(page);
    await page.getByTestId('chat-fork-source-error').waitFor();
    // #1328 turned the raw codes into human text (describeForkSourceError). The drive
    // was still asserting the code string, so it went red on a behaviour that was
    // deliberately changed. Assert what the user sees, and keep the structural parts
    // (no submit, no preselection) that actually carry the guarantee.
    const missingText = await page.getByTestId('chat-fork-source-error').innerText();
    ck(`${name}: missing native id means explicit error and no preselection`,
      missingText.includes('还没有 OpenCode 会话')
      && await page.getByTestId('source-fork-submit').count() === 0
      && await page.locator('[data-testid$="-check"]').count() === 0);
    await page.getByTestId('source-fork-frame-close').click();
    await page.evaluate(() => { window.__chatFork.manual = true; window.__chatFork.machines = false; });
    const by = id => page.getByTestId('manual-fork-' + id);
    await open(page);
    await by('host-state').filter({ hasText: '暂无可用' }).waitFor();
    ck(name + ': local CLI remains usable with no service', await by('local').isVisible() && !await by('create').count());
    await by('local').click();
    ck(name + ': local command uses only valid names, no path or session',
      await by('command').innerText() === "anet node clone 'A' 'A3号' --start");
    await by('name').fill('A && x');
    ck(name + ': invalid arguments disable copy', (await by('command').count()) === 0 && await by('copy').isDisabled());
    await by('name').fill('A3号');
    await page.evaluate(() => { window.__chatFork.machines = true; });
    await by('template').click();
    await by('machine-other').waitFor();
    ck(name + ': single remote must be selected; offline source machine is absent',
      await by('create').isDisabled() && !await by('machine-same').count());
    await by('machine-other').click();
    await by('name').fill('A2号');
    ck(name + ': name collision blocked', await by('create').isDisabled());
    await by('name').fill('A3号');
    await bounds(page, viewport);
    await page.screenshot({ path: out + '/' + name + '-manual-copy.png' });
    await page.evaluate(() => { window.__chatFork.machines = false; });
    await by('create').click();
    await by('failed').waitFor();
    ck(name + ': host goes offline before submission, no write', !await page.evaluate(() => window.__chatFork.registrations.length));
    await page.evaluate(() => { window.__chatFork.machines = true; window.__chatFork.receipt = false; });
    await by('back').click();
    await by('machine-other').click();
    await by('create').click();
    await by('unknown').waitFor();
    await page.getByTestId('source-fork-frame-close').click();
    await open(page);
    await by('unknown').waitFor();
    ck(name + ': missing receipt survives reopen with one POST', await page.evaluate(() => window.__chatFork.registrations.length === 1));
    await by('back').click();
    await page.evaluate(() => { window.__chatFork.receipt = true; });
    await by('machine-other').click();
    await by('create').click();
    await page.waitForFunction(() => window.__chatFork.statusReads > 0);
    await by('waiting').waitFor();
    const sent = await page.evaluate(() => window.__chatFork.registrations[1]);
    assert.match(sent.node_spec.workdir, /^\/projects\/fork-[a-z0-9-]+-[a-f0-9]{6}$/);
    assert.deepEqual(sent, {
      network_id: 'net-sweep', daemon_node_id: 'other', department_id: 'design',
      node_spec: { name: 'A3号', runtime: 'antigravity-acp', model: 'gemini-4-neon-high', workdir: sent.node_spec.workdir },
    });
    await page.getByTestId('source-fork-frame-close').click();
    await page.evaluate(() => { window.__chatFork.online = true; });
    await open(page);
    await by('done').waitFor();
    ck(name + ': confirm only registered identity; reopen reads the receipt without a new write',
      await page.evaluate(() => window.__chatFork.registrations.length === 2 && window.__chatFork.adoptCalls === 0));
    await by('open').click();
    await page.getByTestId('source-fork-frame').waitFor({ state: 'hidden' });
    await page.evaluate(() => { window.__chatFork.manual = 'v2'; window.__anetLayoutSweep.setScreen({ name: 'chat', alias: 'A' }); });
    await page.getByTestId('chat-header-more').waitFor();
    await open(page);
    await by('machine-other').click();
    ck(name + ': default folder is explicit when the host cannot isolate', (await by('workdir').innerText()).includes('共享'));
    ck(name + ': V2 has no unsupported CLI option and requires explicit consent',
      !await by('local').count() && await by('create').isDisabled());
    await by('consent').click();
    await by('machine-another').click();
    ck(name + ': changing machines clears tool consent', await by('create').isDisabled());
    await by('consent').click();
    await by('create').click();
    await by('failed').filter({ hasText: '管理员' }).waitFor();
    assert.deepEqual(await page.evaluate(() => window.__chatFork.registrations[2]?.node_spec), {
      name: 'A3号', runtime: 'opencode-cli', model: 'demo/sample', flags: { opencodeGeneration: 'v2', opencodeUnsafeTools: true },
    });
    await page.getByTestId('source-fork-frame-close').click();
    await page.evaluate(() => { window.__chatFork.manual = false; });
    await page.getByTestId('chat-header-more').waitFor();
    // #6152：手动启动的节点 fork 时直接就地启用托管：普通说明文字（非红框）、无重复入口/取消按钮、单候选免选。
    await page.evaluate(() => { window.__chatFork.missing = false; window.__chatFork.unmanaged = true; window.__chatFork.adoptCapable = true; });
    await open(page);
    await page.getByTestId('manual-fork-host').click();
    await page.getByTestId('chat-fork-adopt-hint').waitFor();
    await page.getByTestId('adopt-confirm').waitFor();
    const unmanagedText = await page.getByTestId('source-fork-frame').innerText();
    ck(`${name}: unmanaged source explains plainly and offers single-close embedded hosting`,
      unmanagedText.includes('先给原节点启用托管，确认后再选择 Fork 方式。')
      && await page.getByTestId('chat-fork-source-error').count() === 0
      && await page.getByTestId('source-palette-cancel').count() === 0
      && await page.getByTestId('adopt-cancel').count() === 0
      && await page.getByTestId('adopt-open').count() === 0
      && await page.getByTestId('adopt-daemon-readonly').count() === 1
      && !unmanagedText.includes('当前 Hub 版本不提供该能力')
      && !unmanagedText.includes('没有可选的节点来源')
      && await page.getByTestId('chat-fork-source-action').count() === 1);
    await bounds(page, viewport);
    await page.getByTestId('adopt-confirm').scrollIntoViewIfNeeded().catch(() => {});
    const frame = await page.getByTestId('source-fork-frame').boundingBox();
    const confirm = await page.getByTestId('adopt-confirm').boundingBox().catch(() => null);
    ck(`${name}: adopt confirm is reachable inside the palette`, !!confirm && !!frame && confirm.y >= frame.y && confirm.y + confirm.height <= frame.y + frame.height + 1);
    ck(`${name}: single daemon + reported folder ⇒ confirm is enabled without typing`, await page.getByTestId('adopt-confirm').getAttribute('aria-disabled') !== 'true');
    await page.screenshot({ path: `${out}/${name}-unmanaged-adopt.png` });
    await page.getByTestId('source-fork-frame-close').click();

    // #6152 DoD 1/2 (11746 reproduction): 同机服务未开放托管时零目录框、零灰置提交、零底部取消，仅给「重新检查」。
    await page.evaluate(() => { window.__chatFork.adoptCapable = false; });
    await open(page);
    await page.getByTestId('manual-fork-host').click();
    await page.getByTestId('adopt-daemons-empty').waitFor();
    ck(`${name}: unsupported host hides workdir input and submit button, keeps only recheck + header close`,
      await page.getByTestId('adopt-daemons-retry').count() === 1
      && await page.getByTestId('adopt-workdir').count() === 0
      && await page.getByTestId('adopt-confirm').count() === 0
      && await page.getByTestId('adopt-cancel').count() === 0
      && await page.getByTestId('source-palette-cancel').count() === 0
      && await page.getByTestId('adopt-open').count() === 0);
    await page.screenshot({ path: `${out}/${name}-unmanaged-empty.png` });
    await page.getByTestId('source-fork-frame-close').click();

    // #6152 DoD 2: 缺失主机名 + 存在外机服务时返回 host_unknown，绝不自动选中外机服务、零输入框/提交按钮。
    await page.evaluate(() => { window.__chatFork.adoptCapable = true; window.__chatFork.hostMissing = true; });
    await open(page);
    await page.getByTestId('manual-fork-host').click();
    await page.getByTestId('adopt-daemons-empty').waitFor();
    const unknownText = await page.getByTestId('adopt-daemons-empty').innerText();
    ck(`${name}: missing hostname rejects foreign daemon with host_unknown and zero form`,
      unknownText.includes('无法确认节点所在机器，请刷新')
      && await page.getByTestId('adopt-daemon-readonly').count() === 0
      && await page.getByTestId('adopt-workdir').count() === 0
      && await page.getByTestId('adopt-confirm').count() === 0);
    await page.getByTestId('source-fork-frame-close').click();

    // #6152 DoD 3 (#87909): 先存在旧拒绝 A，提交 B 丢回执进入 uncertain 锁定态；原窗、关窗重开与刷新均仍读到 A 的旧拒绝，绝不提前解锁且严格 1 次提交；Hub 确认 B 已托管后回到 Fork 步骤且绝不自动 Fork。
    const forkCallsBeforeAdopt = await page.evaluate(() => window.__chatFork.calls.length);
    await page.evaluate(() => { window.__chatFork.hostMissing = false; window.__chatFork.adoptCapable = true; window.__chatFork.prevRefused = true; window.__chatFork.adoptMode = 'drop_receipt'; });
    await open(page);
    await page.getByTestId('manual-fork-host').click();
    await page.getByTestId('adopt-confirm').waitFor();
    await page.getByTestId('adopt-confirm').click();
    await page.getByTestId('adopt-refresh-status').waitFor();
    const uncertainMsg1 = await page.getByTestId('adopt-message').innerText();
    ck(`${name}: dropped receipt enters uncertain lock and hides submit`,
      uncertainMsg1.includes('尚未确认结果，请先刷新状态')
      && await page.getByTestId('adopt-confirm').count() === 0
      && await page.evaluate(() => window.__chatFork.adoptCalls === 1));
    await page.getByTestId('source-fork-frame-close').click();
    await open(page);
    await page.getByTestId('adopt-refresh-status').waitFor();
    const uncertainMsg2 = await page.getByTestId('adopt-message').innerText();
    ck(`${name}: close and reopen with stale refused A preserves uncertain lock without duplicate submit`,
      uncertainMsg2.includes('尚未确认结果，请先刷新状态')
      && await page.getByTestId('adopt-confirm').count() === 0
      && await page.evaluate(() => window.__chatFork.adoptCalls === 1));
    // Refresh while Hub still returns stale refused A -> MUST stay locked in uncertain
    await page.getByTestId('adopt-refresh-status').click();
    await page.waitForTimeout(150);
    ck(`${name}: refresh still returning stale refused A keeps uncertain lock and submit count 1`,
      await page.getByTestId('adopt-refresh-status').count() === 1
      && await page.getByTestId('adopt-confirm').count() === 0
      && await page.evaluate(() => window.__chatFork.adoptCalls === 1));
    await page.evaluate(() => { window.__chatFork.unmanaged = false; window.__chatFork.prevRefused = false; });
    await page.getByTestId('adopt-refresh-status').click();
    await page.getByTestId('source-fork-submit').waitFor();
    ck(`${name}: confirmed hosting returns to Fork confirmation without auto-forking`,
      await page.evaluate((before) => window.__chatFork.calls.length === before && window.__chatFork.adoptCalls === 1, forkCallsBeforeAdopt));
    ck(`${name}: no JS errors`, errors.length === 0);
    await ctx.close();
  }
  console.log(`${checks}/${checks} checks passed; synthetic React transport, not native acceptance`);
} finally { await browser.close(); web.close(); }
