// Two different client message ids can have the same body. A legacy Hub
// may have set started_at on the second while the first still owned the TUI.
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
  const knob = '可用 OPENCODE_TIMEOUT_MS 或 config.json flags.timeout / flags.opencodeTimeoutMs 调整（单位 ms，0 = 不设上限）。';
  const timeout = '[示例-A] ⏳ opencode 任务仍在节点的 TUI 会话里运行，没有被中止；bridge 等待回复已达 30 分钟 上限，停止等待。这一轮的最终结果不会再自动回传到这里，请到节点 TUI 查看进度和结果。' + knob;
  const queueTimeout = '[示例-A] opencode 任务未提交：共享会话忙，30 分钟 内未获提交 —— 这段时间共享会话一直被 TUI 里的一轮占着（不是节点卡死），本任务没有发出，可稍后重发。排队上限可用 OPENCODE_ADMISSION_CAP_MS 调整（默认 10 分钟，0 = 不额外限制）。' + knob;
  const original = row('original', 52, { status: 'failed', result: timeout, completed_at: ago(19) });
  const copy = row('copy', 44, { status: 'running', started_at: ago(42) });
  const earlier = row('earlier', 46, { content: '再看看表格格式。', runtime_submitted_at: ago(18) });
  window.__chatTasksFixture = scenario === 'queue'
    ? [row('follow', 1, { content: '进度怎么样了？' }), copy, earlier, original]
    : scenario === 'withdrawn'
      ? [{ ...copy, runtime_submitted_at: ago(1) }, { ...earlier, status: 'failed', completed_at: ago(1), result: queueTimeout }]
      : scenario === 'tool'
        ? [{ ...copy, runtime_submitted_at: ago(8), consumed_at: ago(1), stage: 'tool', detail: '正在核对表格', stage_updated_at: ago(0) }]
        : [copy];
  const node = { alias, node_id: 'n_sweep_a', runtime: 'opencode-sdk', agent: 'agent-node:opencode', model: 'demo-model', status: 'working', updated_at: ago(0) };
  if (scenario === 'lost') {
    node.status = 'idle';
    window.__chatTasksFixture = [
      row('waiting', 3, { content: '进度怎么样了？' }),
      { ...copy, status: 'failed', completed_at: ago(5),
        result: '[示例-A] opencode 错误: OpenCode v2 serve exited while the network turn was pending' },
    ];
  }
  window.writes = [];
  window.checks = [];
  window.__routeOverride = (u, body, method) => {
    if (/^\/api\/tasks\/[^/]+$/.test(u.pathname)) {
      window.checks.push([method, u.pathname, u.searchParams.get('network_id')]);
      const task = window.__chatTasksFixture[0];
      const restored = window.checks.length > 1;
      return { ok: true, task, diagnostic: {
        schema_version: 1, code: restored ? 'delivered_waiting_for_agent' : 'target_no_live_sse',
        evidence: { task_status: task.status, runtime_submitted: false, runtime_consumed: false,
          target_ever_reported_runtime_evidence: true, target_session_status: 'idle', live_sse_connections: restored ? 1 : 0 },
      } };
    }
    if (u.pathname === '/api/status') return { ok: true, sessions: [node] };
    if (u.pathname === '/api/nodes') return { ok: true, count: 1, nodes: [{ ...node, lifecycle_state: 'running', config_snapshot: { model: node.model } }] };
    if (method === 'POST' && ['/api/task', '/api/tasks', '/api/messages', '/api/send'].includes(u.pathname)) window.writes.push(u.pathname);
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
    const expected = scenario === 'lost' ? 'Hub 已收到，等待节点接收' : scenario === 'tool' ? '正在核对表格' : scenario === 'awaiting'
      ? (language === 'en' ? 'awaiting submission' : '等待提交给 OpenCode')
      : '已提交给 OpenCode，等待执行';
    await page.getByText(expected, { exact: false }).first().waitFor();
    await page.evaluate(() => document.fonts.ready);
    const body = await page.locator('body').innerText();
    assert.doesNotMatch(body, /正在启动 OpenCode|Starting OpenCode|OPENCODE_TIMEOUT_MS|chat\.waiting\.|42m/);
    if (scenario === 'queue') {
      assert.equal(await id('chat-waiting-stage-queued').count(), 2);
      assert.match(body, /排队中，等待前面的消息/);
      assert.match(body, /回复超时，结果待确认/);
    }
    if (scenario === 'withdrawn') assert.match(body, /排队超时，未执行/);
    assert.deepEqual(await page.evaluate(() => window.checks), []);
    assert.equal(await id('chat-receipt-inspect').count(), scenario === 'tool' ? 0 : 1);
    if (scenario === 'lost') {
      assert.match(body, /OpenCode 服务已退出/);
      assert.doesNotMatch(body, /serve exited/);
      await id('chat-opencode-wait-toggle').click();
      assert.match(await id('chat-opencode-wait-details').innerText(), /serve exited/);
      await id('chat-opencode-wait-toggle').click();
    } else if (scenario === 'tool') assert.equal(await id('chat-waiting-stage-submitted').count(), 0);
    else {
      const header = page.getByText(scenario === 'awaiting' ? 'Awaiting handoff' : 'OpenCode 排队中', { exact: true });
      await header.waitFor();
      assert.ok(await header.evaluate(el => el.scrollWidth <= el.clientWidth + 1), 'Queue header must fit');
      const receipt = id('chat-waiting-stage-' + (scenario === 'awaiting' ? 'awaiting' : 'submitted'));
      await receipt.waitFor();
      const b = await receipt.boundingBox();
      assert.ok(b.width > 50 && b.x >= 0 && b.x + b.width <= width + 1);
      assert.ok(await receipt.evaluate(el => [...el.querySelectorAll('*')].every(c => !c.clientWidth || c.scrollWidth <= c.clientWidth + 1)));
      assert.doesNotMatch(body, /正在思考|Thinking…/);
    }
    await snap('view');
    if (scenario === 'lost' || scenario === 'awaiting') {
      await id('chat-receipt-inspect').click();
      const result = id('chat-receipt-result');
      await result.waitFor();
      assert.match(await result.innerText(), /接收连接已断开|Node connection lost/);
      const key = scenario === 'lost' ? 'waiting' : 'copy';
      assert.deepEqual(await page.evaluate(() => window.checks), [['GET', '/api/tasks/' + key, 'net-sweep']]);
      assert.ok(await result.evaluate(el => el.scrollWidth <= el.clientWidth + 1));
      await snap('checked');
      await id('chat-receipt-inspect').click();
      await result.waitFor();
      assert.match(await result.innerText(), /Hub 已收到|At Hub/);
      assert.equal(await page.evaluate(() => window.checks.length), 2);
    }
    if (scenario === 'queue' || scenario === 'withdrawn') {
      await id('chat-opencode-wait-toggle').click();
      assert.match(await id('chat-opencode-wait-details').innerText(), /OPENCODE_TIMEOUT_MS/);
      await id('chat-opencode-wait-toggle').click();
    }
    assert.deepEqual(await page.evaluate(() => window.writes), []);
    assert.deepEqual(errors, []);
    console.log('PASS', scenario, width, language);
  } catch (e) {
    await snap('error');
    console.log((await page.locator('body').innerText()).slice(0, 560), errors);
    throw e;
  } finally { await ctx.close(); }
}

try {
  await check('queue', 1450, 860, 'light');
  await check('withdrawn', 390, 740, 'dark');
  await check('awaiting', 320, 640, 'light', 'en');
  await check('tool', 390, 720, 'light');
  await check('lost', 390, 760, 'dark');
  await check('lost', 1450, 860, 'light');
} finally {
  await browser.close();
  await web.close();
}
