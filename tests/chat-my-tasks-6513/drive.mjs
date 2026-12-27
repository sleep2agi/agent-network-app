import assert from 'node:assert/strict';
import { mkdirSync } from 'node:fs';
import { serveExport, initScript, findChromium, ANDROID_UA, TEST_LOCALE } from '../test-layout-sweep/harness.mjs';

const { chromium } = await import(process.env.PLAYWRIGHT_MODULE || 'playwright');
const { WEB_DIR, OUT } = process.env;
if (!WEB_DIR) throw new Error('Set WEB_DIR to an Expo web export');
if (OUT) mkdirSync(OUT, { recursive: true });
const web = await serveExport(WEB_DIR);
const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH || findChromium(), args: ['--no-sandbox'] });

function fixture({ language, theme, scenario }) {
  localStorage.setItem('anet.language.v1', language);
  localStorage.setItem('theme_mode_v1', theme);
  localStorage.setItem('theme_style_v1', 'warm-glow');
  const ago = m => new Date(Date.now() - m * 60_000).toISOString();
  const node = { alias: '示例-A', network_id: 'net-sweep', node_id: 'n_sweep_a', runtime: 'codex-app-server', status: 'working', updated_at: ago(0) };
  const base = { from_name: 'tester', to_name: node.alias, to_node_id: node.node_id, network_id: node.network_id, created_at: ago(5) };
  const mine = { ...base, task_id: 'mine', content: '帮我整理本周的用户反馈', status: 'running', created_at: ago(9), delivered_at: ago(9),
    runtime_submitted_at: ago(8), consumed_at: ago(8), stage: 'tool', stage_updated_at: ago(0),
    detail: '工具完成: commhub/requirements_list', thread_id: '11112222-3333-4444-8555-666677778888', turn_id: 'not-a-thread' };
  const peer = { ...mine, created_at: ago(4), task_id: 'peer', from_name: 'other', thread_id: 'hidden-session', turn_id: 'other-turn', content: '整理其他项目的资料' };
  const done = { ...base, task_id: 'done', status: 'replied', created_at: ago(18), content: '核对各渠道的下载量', result: '已核对，周报里可以看到分渠道数据。' };
  const queue = { ...base, task_id: 'queued', content: '把优先级高的整理到一页', status: 'running', queue: {
    version: 1, phase: 'delayed', queued_at: ago(5), reported_at: ago(2), deadline_at: ago(-25), next_update_at: ago(-5), waiting_ahead: 1,
  } };
  const many = Array.from({ length: 32 }, (_, i) => ({ ...peer, task_id: 'peer-' + i, content: '本周资料 ' + i, status: 'replied', result: '已完成', created_at: ago(i / 10) }));
  window.__chatTasksFixture = scenario === 'fresh' ? []
    : scenario === 'older' ? [...many, mine, done] : scenario === 'empty' ? [peer] : [peer, queue, mine, done];
  window.__chatTasksPaged = true;
  window.userReads = 0;
  window.configReads = 0;
  window.writes = 0;
  window.limits = [];
  let limit = 3;
  window.__routeOverride = (u, body, method) => {
    if (u.pathname === '/api/status') return { ok: true, sessions: [node] };
    if (u.pathname === '/api/nodes') return { ok: true, count: 1, nodes: [{ ...node, lifecycle_state: 'running' }] };
    if (scenario === 'resize' && u.pathname === '/api/nodes/n_sweep_a/config') {
      const pending = window.deferResize && window.limits.length === 1;
      const revision = pending ? 0 : window.limits.length;
      if (pending) window.pendingRead = true;
      return { ok: true, node_id: node.node_id, alias: node.alias, runtime: node.runtime,
        config_revision: revision, config_update_capable: true, flags: {},
        last_update: revision ? { update_id: 'u' + revision, status: 'applied', terminal: true } : null,
        multi_session: { version: 1, can_manage: true, supervised: true, enabled: true,
          max_slots: pending ? 3 : limit, live_resize_max: 8, primary_slot: 1, waiting: revision ? 0 : 1,
          slots: Array.from({ length: revision ? 4 : 3 }, (_, i) => ({ slot: i + 1, phase: 'running' })) } };
    }
    if (scenario === 'resize' && u.pathname === '/mcp' && body?.includes('update_node_config')) {
      const args = JSON.parse(body).params.arguments;
      window.limits.push(args);
      limit = args.patch.flags.experimentalMultiSession.maxWriteWorkers;
      return { jsonrpc: '2.0', id: 1, result: { content: [{ type: 'text', text: JSON.stringify({
        ok: true, apply_mode: 'hot', update_id: 'u' + window.limits.length,
      }) }] } };
    }
    if (['direct', 'member', 'fresh'].includes(scenario) && u.pathname === '/api/nodes/n_sweep_a/config') {
      window.configReads++;
      return { ok: true, node_id: node.node_id, alias: node.alias, runtime: node.runtime,
        config_revision: 0, config_update_capable: true, flags: {},
        multi_session: { version: 1, can_manage: scenario !== 'member', supervised: true, enabled: false,
          max_slots: 1, primary_slot: 1, waiting: 0, slots: [] } };
    }
    if (method === 'POST' && (u.pathname.startsWith('/api/task') || body?.includes('update_node_config'))) window.writes++;
    if (u.pathname === '/api/tasks' && u.searchParams.get('from_name') === 'tester' && u.searchParams.get('to_name') === node.alias) {
      window.userReads++;
      if (u.searchParams.get('network_id') !== 'net-sweep') throw Error('unscoped read');
      return { ok: true, tasks: [mine, done, peer] };
    }
  };
}

async function check(scenario, width, height, theme, language = 'zh') {
  const phone = width < 700;
  const ctx = await browser.newContext({
    viewport: { width, height }, locale: language === 'en' ? 'en-US' : TEST_LOCALE,
    colorScheme: theme, permissions: ['clipboard-read','clipboard-write'], ...(phone ? { userAgent: ANDROID_UA, hasTouch: true } : {}),
  });
  const page = await ctx.newPage(), errors = [];
  page.setDefaultTimeout(6000);
  page.on('pageerror', e => errors.push(e.message));
  await page.addInitScript(initScript, { theme });
  await page.addInitScript(fixture, { language, theme, scenario });
  const snap = async tag => {
    if (OUT) await page.screenshot({ path: OUT + '/' + [scenario, width, language, tag].join('-') + '.png', animations: 'disabled' });
  };
  try {
    await page.goto(web.url + (phone ? '?safeAreaSim=27,0,17,0' : ''), { waitUntil: 'domcontentloaded' });
    await page.locator('[data-agent-alias="示例-A"]').first().click();
    const id = s => page.getByTestId(s);
    if (scenario === 'fresh') {
      await id('chat-starter-empty').waitFor();
      // The Codex model picker already reads node config once on first paint.
      await page.waitForFunction(() => window.configReads > 0);
    } else await page.getByText(scenario === 'older' ? '本周资料 0' : '整理其他项目的资料').first().waitFor();
    assert.equal(await id('chat-my-tasks').count(), 0);
    if (scenario === 'resize') {
      await id('composer-parallel').waitFor();
      assert.match(await id('composer-parallel-toggle').getAttribute('aria-label'), /3\/3/);
      assert.match(await id('composer-parallel-summary').innerText(), /进行中 3 · 排队 1|3 active · 1 queued/);
    } else assert.equal(await id('composer-parallel').count(), 0);
    assert.equal(await page.evaluate(() => window.userReads), 0);
    if (scenario === 'resize') {
      await id('chat-header-more').or(id('chat-tool-more')).first().click();
      const panel = id('chat-info-panel').getByTestId('parallel-sessions');
      await panel.getByTestId('parallel-toggle').click();
      const choice = n => panel.getByTestId('parallel-limit-' + n);
      const save = panel.getByTestId('parallel-save');
      await choice(8).waitFor();
      assert.equal(await panel.getByTestId('parallel-switch').locator('input').isDisabled(), true);
      assert.equal(await choice(9).count(), 0);
      for (let i = 2; i <= 8; ++i) {
        const size = await choice(i).boundingBox();
        assert.ok(size.width >= 43.9 && size.height >= 43.9 && !await choice(i).isDisabled());
      }
      await choice(8).click();
      assert.match(await save.innerText(), /应用上限|Apply limit/);
      const change = panel.getByTestId('parallel-change');
      assert.match(await change.innerText(), /3 → 8/);
      assert.match(await change.innerText(), /额度|quota/);
      assert.deepEqual(await page.evaluate(() => window.limits), []);
      await snap('before');
      if (width === 390) await page.evaluate(() => { window.deferResize = true; });
      await save.click();
      if (width === 390) {
        await page.waitForFunction(() => window.pendingRead);
        await panel.getByTestId('parallel-notice').getByText(/新上限 8/).waitFor();
        assert.match(await panel.getByTestId('parallel-occupancy').innerText(), /3\/3/);
        assert.equal(await choice(8).getAttribute('aria-checked'), 'true');
        assert.equal(await save.count(), 0);
        assert.equal(await panel.getByTestId('parallel-cancel').count(), 0);
        await page.evaluate(() => { window.deferResize = false; });
      }
      const idle = panel.getByTestId('parallel-idle-toggle');
      await idle.waitFor();
      assert.equal(await idle.getAttribute('aria-expanded'), 'false');
      assert.match(await idle.innerText(), /4/);
      assert.equal(await panel.getByTestId('parallel-slot-8').count(), 0);
      assert.equal(await panel.getByTestId('parallel-slot-4').count(), 1);
      await idle.click();
      await panel.getByTestId('parallel-slot-8').waitFor();
      assert.match(await panel.getByTestId('parallel-occupancy').innerText(), /4\/8/);
      await idle.click();
      const guide = panel.getByTestId('parallel-help-toggle');
      await guide.click();
      assert.match(await panel.getByTestId('parallel-help').innerText(), /\/main/);
      await guide.click();
      await choice(7).click();
      assert.match(await change.innerText(), /8 → 7/);
      assert.match(await change.innerText(), /不中断|continue/);
      assert.match(await panel.getByTestId('parallel-occupancy').innerText(), /4\/8/);
      assert.equal(await panel.getByTestId('parallel-help').count(), 0);
      await panel.getByTestId('parallel-cancel').click();
      assert.equal(await choice(8).getAttribute('aria-checked'), 'true');
      assert.equal(await page.evaluate(() => window.limits.length), 1);
      await snap('raised');
      await choice(2).click();
      await save.click();
      await idle.waitFor({ state: 'detached' });
      await panel.getByTestId('parallel-slot-8').waitFor({ state: 'detached' });
      assert.equal(await panel.getByTestId('parallel-slot-4').count(), 1);
      assert.match(await panel.getByTestId('parallel-slot-4').innerText(), /完成后释放|Ends after this task/);
      assert.match(await panel.getByTestId('parallel-occupancy').innerText(), /执行中 4 · 新上限 2|4 running · new limit 2/);
      assert.deepEqual(await page.evaluate(() => window.limits.map(a => [a.node_id, a.base_revision, a.patch])),
        [8, 2].map((maxWriteWorkers, revision) => [ 'n_sweep_a', revision,
          { flags: { experimentalMultiSession: { enabled: true, maxWriteWorkers } } } ]));
      assert.ok(await panel.evaluate(el => el.scrollWidth <= el.clientWidth && document.documentElement.scrollWidth <= innerWidth));
      assert.deepEqual(errors, []);
      await snap('lowered');
      console.log('PASS', scenario, width, language);
      return;
    }
    if (scenario === 'direct' || scenario === 'member') {
      // No "only me" filter, no read of other senders' tasks, no implicit write.
      await id('chat-header-more').or(id('chat-tool-more')).first().click();
      const info = id('chat-info-panel');
      const toggle = info.getByTestId('parallel-toggle');
      await toggle.waitFor();
      const reads = await page.evaluate(() => window.configReads);
      assert.equal(await info.getByTestId('parallel-switch').count(), 0);
      await snap('shortcut');
      await toggle.click();
      const control = info.getByTestId('parallel-switch').locator('input');
      await control.waitFor({ state: 'attached' });
      assert.equal(await page.evaluate(() => window.configReads), reads + 1);
      assert.equal(await control.isChecked(), false);
      if (scenario === 'member') {
        assert.ok(await control.isDisabled());
        await info.getByTestId('parallel-reason').waitFor();
      } else {
        await control.press('Space');
        await info.getByTestId('parallel-limit-4').click();
        await snap('settings');
        await info.getByTestId('parallel-cancel').click();
        assert.equal(await control.isChecked(), false);
      }
      await toggle.click();
      await id('chat-info-row-node').click();
      await info.waitFor({ state: 'hidden' });
      await id('parallel-toggle').click();
      await id('parallel-reason').waitFor();
      if (scenario === 'direct') assert.match(await id('parallel-reason').innerText(), /聊天右上角/);
      assert.ok(await id('parallel-switch').locator('input').isDisabled());
      await snap('overview');
      assert.deepEqual(await page.evaluate(() => [window.userReads, window.writes]), [0, 0]);
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
      assert.deepEqual(errors, []);
      console.log('PASS', scenario, width, language);
      return;
    }
    if (phone) {
      assert.equal(await id('chat-only-me-toggle').count(), 0);
      await id('chat-header-more').click();
      await id('chat-info-row-onlyMe-switch').click();
      await id('chat-info-panel').waitFor({ state: 'hidden' });
      assert.match(await id('chat-only-me-toggle').innerText(), /只看我|Only me/);
    } else {
      await id('chat-only-me-toggle').click();
    }
    await id('chat-my-tasks-toggle').waitFor();
    await page.evaluate(() => document.fonts.ready);
    if (scenario === 'fresh') {
      assert.equal(await id('parallel-sessions').count(), 0);
      assert.equal(await id('composer-parallel').count(), 0);
      assert.equal(await page.evaluate(() => window.configReads), 1);
    }
    if (scenario !== 'fresh' && scenario !== 'empty' && language === 'zh') await id('chat-my-tasks-toggle').getByText(/进行中 1/).waitFor();
    await snap('bar');
    await id('chat-my-tasks-toggle').click();
    const box = id('chat-my-tasks-list');
    await box.waitFor();
    if (scenario === 'fresh') {
      await id('parallel-toggle').click();
      assert.equal(await page.evaluate(() => window.configReads), 2);
      const control = id('parallel-switch').locator('input');
      assert.equal(await control.isChecked(), false);
      await control.press('Space');
      await id('parallel-limit-3').click();
      await id('parallel-cancel').click();
      assert.equal(await control.isChecked(), false);
      await id('chat-starter-empty').waitFor();
    } else if (scenario === 'empty') {
      assert.match(await box.innerText(), /这里会显示/);
    } else {
      await id('chat-my-task-mine').waitFor();
      assert.match(await box.innerText(), /11112222…8888/);
      const current = await id('chat-my-update-mine').innerText();
      assert.match(current, language === 'zh' ? /已查看需求列表/ : /Using a tool/);
      assert.equal(await id('chat-my-history-mine').count(), 0);
      if (scenario === 'normal') {
        const waiting = await id('chat-my-update-queued').innerText();
        assert.match(waiting, language === 'zh' ? /前面还有 1 项/ : /1 ahead at last update/);
        assert.match(waiting, language === 'zh' ? /预计 .* 更新进度/ : /Next update expected at/);
      }
      await snap('quick');
      await id('chat-my-task-details-mine').click();
      await id('chat-my-history-mine').waitFor();
      const content = await box.innerText();
      assert.match(content, /11112222-3333-4444-8555-666677778888/);
      assert.doesNotMatch(content, /hidden-session|整理其他项目|commhub\/|not-a-thread|chat\.myTasks/);
      assert.equal(await id('chat-my-task-mine').count(), 1);
      if (scenario === 'normal') await id('chat-my-task-queued').waitFor();
      await snap('panel');
      await box.getByRole('button', {name:language === 'en' ? 'Copy full session ID' : '复制完整会话 ID'}).click();
      await box.getByText(language === 'en' ? 'Copied' : '已复制', {exact:true}).waitFor();
      assert.equal(await page.evaluate(() => navigator.clipboard.readText()), '11112222-3333-4444-8555-666677778888');
      await id('chat-my-task-open-mine').click();
      await box.waitFor({state:'hidden'});
      await page.getByText('帮我整理本周的用户反馈', {exact:true}).first().waitFor();
    }
    if (scenario === 'empty') await snap('empty');
    assert.equal(await page.evaluate(() => window.userReads), scenario === 'older' ? 1 : 0);
    assert.equal(await page.evaluate(() => window.writes), 0);
    await id('chat-only-me-toggle').click();
    assert.equal(await id('chat-my-tasks').count(),0);
    if (phone) assert.equal(await id('chat-only-me-toggle').count(), 0);
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
    assert.deepEqual(errors, []);
    console.log('PASS', scenario, width, language);
  } catch (e) {
    await snap('error');
    console.error('fixture', scenario, width, errors, await page.evaluate(() => [window.userReads,window.writes]));
    throw e;
  } finally { await ctx.close(); }
}
try {
  await check('resize',390,844,'light');
  await check('resize',320,670,'dark','en');
  await check('resize',1440,900,'light');
  await check('direct',390,844,'light');
  await check('direct',1440,900,'dark');
  await check('member',320,670,'dark','en');
  await check('normal',390,844,'light');
  await check('normal',320,670,'dark','en');
  await check('normal',1440,900,'dark');
  await check('fresh',390,844,'light');
  await check('empty',390,844,'light');
  await check('older',390,844,'light');
} finally { await browser.close(); await web.close(); }
