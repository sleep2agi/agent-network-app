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
  const ago = minutes => new Date(Date.now() - minutes * 60_000).toISOString();
  const alias = '示例-A';
  const base = {
    from_name: 'tester', to_name: alias, priority: 'normal',
    content: language === 'en' ? 'Review the weekly report.' : '帮我核对一下周报。',
  };
  const row = (task_id, age, fields) => ({
    ...base, task_id, status: 'delivered', created_at: ago(age), delivered_at: ago(age), ...fields,
  });
  const node = { alias, node_id: 'n_sweep_a', runtime: 'codex-app-server', agent: 'agent-node:codex', status: 'working', updated_at: ago(0) };
  const replacement = ['retry', 'transfer', 'expired', 'other'].includes(scenario);
  const queue = {
    version: 1, phase: (replacement || scenario === 'held') ? 'not_started' : scenario === 'late' ? 'delayed' : 'attention',
    queued_at: ago(12), reported_at: ago(2), deadline_at: ago(scenario === 'late' ? 1 : -18),
    waiting_ahead: 1, guarded: scenario !== 'v1', receipt_id: 'c56eee4e-887a-44fe-9177-05dae2551751',
  };
  const current = row('q1', 12, { status: 'running', started_at: ago(12), queue });
  const routed = scenario.startsWith('route-');
  if (routed) {
    node.network_id = 'net-sweep';
    Object.assign(queue, { phase: 'waiting', queued_at: ago(.1), reported_at: ago(.05), next_update_at: ago(-3), waiting_ahead: 0 });
    Object.assign(current, { network_id: node.network_id, to_node_id: node.node_id, status: 'delivered',
      created_at: ago(.1), delivered_at: ago(.1), started_at: undefined });
    if (scenario === 'route-file' || scenario === 'route-auto-file') current.meta_json = JSON.stringify({
      ...(scenario === 'route-auto-file' ? { parallel_attachments: { node_id: node.node_id, count: 1 } } : {}),
      attachments: [
      { type: 'file', file_id: 'report-0001', mime: 'application/pdf', name: 'report.pdf' },
    ] });
    if (scenario === 'route-main') current.content = '/main ' + current.content;
  }
  const early = scenario.startsWith('early');
  if (replacement || early) {
    queue.actions = early ? ['transfer'] : ['retry', 'transfer'];
    Object.assign(current, { network_id: 'net-sweep', to_node_id: node.node_id, expires_at: ago(scenario === 'expired' ? 1 : -15) });
    if (scenario === 'other') current.from_name = 'someone else';
  }
  if (replacement || scenario === 'held') Object.assign(current, { status: 'failed', completed_at: ago(1),
    result: '[示例-A] codex-app-server 错误: 任务 q1 在队列中等待 10 分钟仍未开始' });
  if (scenario === 'old') delete current.queue;
  if (scenario === 'claimed') current.consumed_at = ago(1);
  if (scenario === 'peer') current.from_name = '示例-B';
  window.__chatTasksFixture = [current, row('history', 17, {
    content: '把本周各渠道反馈整理到一份文档里。', status: 'replied', completed_at: ago(14),
    result: '已按渠道整理好。移动端集中在登录和升级，桌面端主要是多窗口切换。'
  })];
  window.pickerReads = 0;
  window.writes = [];
  window.__routeOverride = (u, body, method) => {
    if (routed && u.pathname === '/api/nodes') return { ok: true, count: 1, nodes: [{ ...node, lifecycle_state: 'running' }] };
    if (routed && u.pathname === '/api/nodes/n_sweep_a/config') {
      return { ok: true, alias, node_id: node.node_id, runtime: node.runtime, model: 'model-x', config_revision: 5,
        config_update_capable: true, multi_session: { version: 1, enabled: true, primary_slot: 1, live_resize_max: 8,
          ...(scenario === 'route-auto-file' ? { attachment_workers: true } : {}),
          max_slots: 8, waiting: 1, supervised: true, can_manage: true, slots: [{ slot: 1, phase: 'running' }] } };
    }
    if (u.pathname === '/api/status') {
      const target = { ...node, network_id: 'net-sweep', node_id: 'target', alias: '示例-B', status: 'idle' };
      // Ordinary light reads omit IDs, as does a Hub predating this projection.
      const picker = u.searchParams.get('light') === '1' && u.searchParams.get('include_node_id') === '1'
        && u.searchParams.get('network_id') === 'net-sweep';
      // The chat's existing status poll asks for only this alias, never all candidates.
      if (picker && u.searchParams.has('alias')) {
        const scoped = [{ ...node, network_id: 'net-sweep' }].filter(row => row.alias === u.searchParams.get('alias'));
        return { ok: true, sessions: scenario === 'early-legacy' ? scoped.map(({ node_id, ...rest }) => rest) : scoped };
      }
      if (picker) window.pickerReads++;
      if (u.searchParams.get('light') === '1' && (!picker || scenario === 'early-legacy')) {
        return { ok: true, sessions: [node, target].map(({ node_id, ...rest }) => rest) };
      }
      return { ok: true, sessions: scenario === 'transfer' || scenario === 'early' ? [node, target,
        ...Array.from({ length: 5 }, (_, i) => ({ ...target, alias: '示例-C' + i, node_id: 'extra-' + i })),
        { ...target, alias: '忙碌', status: 'busy', node_id: 'busy' },
        { ...target, alias: '其他网络', network_id: 'another', node_id: 'wrong' }] : [node] };
    }
    if (u.pathname === '/api/nodes') return { ok: true, count: 1, nodes: [{ ...node, lifecycle_state: 'running' }] };
    if (method === 'POST' && u.pathname.startsWith('/api/task')) {
      window.writes.push([u.pathname, JSON.parse(body || '{}')]);
      if (early && u.pathname === '/api/tasks/q1/queue/transfer') {
        Object.assign(current, { status: 'failed', completed_at: ago(0), result: '发送人已确认转交，原节点未开始执行。' });
        Object.assign(queue, { phase: 'not_started', outcome: 'transferred' });
        delete queue.actions;
        return { ok: true, task_id: 'replacement' };
      }
      if (replacement && u.pathname === '/api/tasks/q1/queue/' + scenario) {
        queue.outcome = scenario === 'transfer' ? 'transferred' : 'requeued';
        delete queue.actions;
        return { ok: true, task_id: 'replacement' };
      }
      if (u.pathname === '/api/tasks/q1/queue/cancel') {
        current.status = 'cancelled';
        current.meta_json = JSON.stringify({ recalled: true, recalled_at: ago(0) });
        delete current.queue;
        return { ok: true, task_id: 'q1', recalled: true };
      }
    }
  };
}

async function check(scenario, width, height, theme, language = 'zh') {
  const phone = width < 700;
  const ctx = await browser.newContext({
    viewport: { width, height }, locale: language === 'en' ? 'en-US' : TEST_LOCALE,
    colorScheme: theme, ...(phone ? { userAgent: ANDROID_UA, hasTouch: true } : {}),
  });
  const page = await ctx.newPage(), errors = [];
  page.setDefaultTimeout(7000);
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
    await page.getByText(language === 'en' ? 'Review the weekly report.' : '帮我核对一下周报。').first().waitFor();
    await page.evaluate(() => document.fonts.ready);
    if (scenario.startsWith('route-')) {
      assert.match(await id('composer-parallel-toggle').getAttribute('aria-label'), /1\/8.*1/);
      assert.match(await id('composer-parallel-summary').innerText(), /进行中 1 · 排队 1|1 active · 1 queued/);
      assert.equal(await id('composer-target-auto').getAttribute('aria-checked'), 'true');
      const toggle = id('task-queue-toggle');
      const title = scenario === 'route-file' ? /主会话忙，附件排队中|File queued for primary/
        : scenario === 'route-main' ? /等待主会话/ : /已排队/;
      await toggle.getByText(title).first().waitFor();
      assert.match(await toggle.innerText(), /再更新|Next update/);
      await snap('compact');
      await toggle.click();
      const detail = await id('task-queue-notice').innerText();
      if (scenario === 'route-text' || scenario === 'route-auto-file') assert.doesNotMatch(detail, /主会话|副会话/);
      else assert.match(detail, /下一条消息|next message/);
      if (scenario === 'route-file') assert.match(detail, /这条附件消息需要主会话|This attachment needs the primary/);
      await snap('open');
      await id('composer-parallel-toggle').click();
      const work = id('composer-work-q1');
      await work.waitFor();
      assert.match(await work.innerText(), /周报|weekly report/);
      assert.doesNotMatch(await work.innerText(), /\/main/);
      if (scenario === 'route-file' || scenario === 'route-main') {
        assert.match(await work.innerText(), /等待主会话|Queued for primary/);
      } else {
        assert.match(await work.innerText(), /排队中|Queued/);
        assert.doesNotMatch(await work.innerText(), /主会话|primary/);
      }
      await work.click();
      await id('composer-parallel-list').waitFor({ state: 'hidden' });
      await id('chat-item-q1').waitFor();
    } else if (scenario === 'old' || scenario === 'claimed') {
      assert.equal(await id('task-queue-notice').count(), 0);
    } else {
      await id('task-queue-toggle').waitFor();
      const notice = await id('task-queue-toggle').innerText();
      assert.doesNotMatch(notice, /chat\\.queue|codex-app-server|[0-9a-f]{8}-/);
      if (scenario === 'late' || scenario === 'held') {
        assert.match(notice, scenario === 'late' ? /核实/ : /未执行/);
        await id('task-queue-toggle').click();
      }
      await snap('first');
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
      if (['retry', 'transfer', 'expired', 'other'].includes(scenario)) {
        await id('task-queue-toggle').click();
        if (scenario === 'expired' || scenario === 'other') {
          assert.equal(await id('task-queue-retry').count(), 0);
          assert.equal(await id('task-queue-transfer').count(), 0);
        } else {
          await id('task-queue-' + scenario).click();
          if (scenario === 'transfer') {
            const row = id('task-queue-recipient');
            await row.first().waitFor();
            assert.equal(await row.count(), 5);
            await id('task-queue-more').click();
            assert.equal(await row.count(), 1);
            await id('task-queue-search').fill('示例-B');
            await row.first().waitFor();
            assert.equal(await row.count(), 1);
            assert.equal(await row.first().innerText().then(text => text.includes('示例-B')), true);
            await row.first().click();
          }
          await id('task-queue-send-once').waitFor();
          assert.match(await id('task-queue-notice').innerText(), scenario === 'transfer' ? /示例-B/ : /示例-A/);
          await snap('confirm');
          assert.deepEqual(await page.evaluate(() => window.writes), []);
          await id('task-queue-send-once').click();
          await page.getByText(scenario === 'transfer' ? '已转交其他节点' : '已重新发送').first().waitFor();
          assert.equal(await id('task-queue-send-once').count(), 0);
        }
      } else if (scenario.startsWith('early')) {
        assert.equal(await id('task-queue-retry').count(), 0);
        await id('task-queue-keep').click();
        assert.equal(await id('task-queue-transfer').count(), 0);
        await id('task-queue-toggle').click();
        await id('task-queue-cancel').click();
        assert.equal(await id('task-queue-transfer').count(), 0);
        await id('task-queue-back').click();
        await id('task-queue-transfer').click();
        await id('task-queue-return').waitFor();
        assert.equal(await id('task-queue-cancel').count(), 0);
        if (scenario === 'early-none' || scenario === 'early-legacy') {
          await page.getByText(scenario === 'early-legacy' ? /Hub 未提供空闲节点的编号/ : /同一网络暂时没有其他空闲节点/).first().waitFor();
          assert.equal(await id('task-queue-recipient').count(), 0);
          await snap('unavailable');
          await id('task-queue-return').click();
          await id('task-queue-keep').waitFor();
        } else {
          const row = id('task-queue-recipient').first();
          await row.waitFor();
          await snap('choose');
          await row.click();
          await id('task-queue-send-once').waitFor();
          const card = await id('task-queue-notice').innerText();
          assert.match(card, /示例-B/);
          assert.match(card, language === 'en' ? /deadline stays the same/ : /截止时间不变/);
          await snap('confirm');
          assert.deepEqual(await page.evaluate(() => window.writes), []);
          await id('task-queue-send-once').evaluate(el => { el.click(); el.click(); });
          await page.getByText(language === 'en' ? 'Sent to another node' : '已转交其他节点').first().waitFor();
          assert.equal(await id('task-queue-send-once').count(), 0);
          assert.equal(await id('task-queue-transfer').count(), 0);
          await snap('done');
        }
      } else if (scenario === 'active') {
        await id('task-queue-keep').click();
        assert.equal(await id('task-queue-cancel').count(), 0);
        await id('task-queue-toggle').click();
        await id('task-queue-cancel').click();
        await id('task-queue-back').click();
        await id('task-queue-cancel').click();
        assert.deepEqual(await page.evaluate(() => window.writes), []);
        await id('task-queue-confirm').click();
        await id('task-queue-notice').waitFor({ state: 'hidden' });
      } else {
        assert.equal(await id('task-queue-cancel').count(), 0);
      }
    }
    assert.deepEqual(await page.evaluate(() => window.writes), scenario === 'active' ?
      [['/api/tasks/q1/queue/cancel', { receipt_id: 'c56eee4e-887a-44fe-9177-05dae2551751' }]] :
      ['retry', 'transfer', 'early'].includes(scenario) ? [['/api/tasks/q1/queue/' + (scenario === 'early' ? 'transfer' : scenario), {
        receipt_id: 'c56eee4e-887a-44fe-9177-05dae2551751', confirm: true,
        ...(scenario !== 'retry' ? { target_node_id: 'target' } : {}),
      }]] : []);
    assert.equal(await page.evaluate(() => window.pickerReads), scenario === 'transfer' || scenario.startsWith('early') ? 1 : 0);
    assert.deepEqual(errors, []);
    console.log('PASS', scenario, width, language);
  } catch (e) {
    await snap('error');
    console.log((await page.locator('body').innerText()).slice(0, 560), errors);
    throw e;
  } finally { await ctx.close(); }
}

try {
  await check('route-auto-file', 390, 760, 'light');
  await check('route-file', 425, 622, 'light');
  await check('route-file', 320, 680, 'dark', 'en');
  await check('route-main', 390, 760, 'light');
  await check('route-text', 1440, 900, 'dark');
  await check('active', 390, 844, 'light');
  await check('active', 320, 640, 'dark', 'en');
  await check('active', 1440, 900, 'dark');
  await check('early', 390, 844, 'light');
  await check('early', 320, 680, 'dark', 'en');
  await check('early', 1440, 900, 'dark');
  await check('early-none', 390, 760, 'light');
  await check('early-legacy', 320, 680, 'dark');
  await check('transfer', 390, 844, 'light');
  await check('retry', 320, 640, 'dark');
  for (const state of ['expired', 'other', 'v1', 'late', 'held', 'peer', 'old', 'claimed']) await check(state, 390, 760, 'light');
} finally {
  await browser.close();
  await web.close();
}
