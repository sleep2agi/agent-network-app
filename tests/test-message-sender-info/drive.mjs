import { mkdirSync } from 'node:fs';
import assert from 'node:assert/strict';
import { serveExport, initScript, findChromium, TEST_LOCALE } from '../test-layout-sweep/harness.mjs';
const { chromium } = await import(process.env.PLAYWRIGHT_MODULE || 'playwright');
const { WEB_DIR, OUT } = process.env;
if (!WEB_DIR || !OUT) throw new Error('WEB_DIR and OUT required');
mkdirSync(OUT, { recursive: true });
const web = await serveExport(WEB_DIR);
const browser = await chromium.launch({ headless: true, executablePath: findChromium() });
try {
  // #6377. A busy node may report the same public action many times.
  for (const [width, height, theme] of [[1280, 810, 'light'], [390, 844, 'dark']]) {
    const ctx = await browser.newContext({ viewport: { width, height }, colorScheme: theme, locale: TEST_LOCALE,
      ...(width === 390 ? { userAgent: 'Mozilla/5.0 (Linux; Android 14) AppleWebKit/537.36 Chrome/140.0 Mobile Safari/537.36' } : {}) });
    const page = await ctx.newPage();
    await page.addInitScript(initScript, { theme });
    await page.addInitScript(() => {
      const now = Date.now(), at = n => new Date(now - n * 1000).toISOString();
      const steps = ['bash', 'bash', 'custom', 'bash', 'custom', 'bash', 'custom', 'bash'].map((tool, i) => ({
        stage: 'tool', detail: '调用工具：' + tool + ' · PRIVATE_ARGUMENT', at: at(8 - i),
      }));
      window.__chatTasksFixture = [{
        task_id: 'running-node-task', from_name: '示例-B', from_node_id: 'n_sweep_b', to_name: '示例-A',
        content: '【周报】请整理一份周报，列出需要跟进的事项，并核实各项的负责人和截止日期。' +
          '请保留来源和备注，分类列出人手不足与延迟交付的具体情况。最后附上核对表。源稿路径：/Users/editor/private/story.md',
        status: 'processing', stage: 'tool',
        created_at: at(90), delivered_at: at(89), started_at: at(88), runtime_submitted_at: at(85),
        consumed_at: at(80), stage_updated_at: at(1), step_count: 71, detail: steps[7].detail, stage_steps: steps,
      }];
    });
    await page.goto(web.url);
    await page.locator('[data-agent-alias="示例-A"]').first().click();
    const part = name => page.getByTestId('chat-peer-' + name);
    await part('task-open').click();
    await part('reports').waitFor();
    await page.evaluate(() => document.fonts.ready);
    assert.match(await part('task').innerText(), /71 步/);
    const frame = await part('task').boundingBox();
    if (width === 390) {
      assert.equal(frame.width, width);
      assert(Math.abs(frame.y + frame.height - height) <= 1);
    } else {
      assert(frame.width <= 520 && Math.abs(frame.y * 2 + frame.height - height) <= 1);
    }
    assert.match(await part('phase').innerText(), /进行中/);
    assert.match(await part('request').innerText(), /周报/);
    assert.doesNotMatch(await part('request').innerText(), /核对表/);
    await part('request-toggle').click();
    assert.match(await part('request').innerText(), /核对表/);
    assert.doesNotMatch(await part('request').innerText(), /Users|private/);
    await part('request-toggle').click();
    assert.equal(await part('report-row').count(), 2);
    assert.match(await part('reports').innerText(), /执行命令\s+5 次/);
    assert.equal(await part('events').count(), 0);
    assert(await part('task-body').evaluate(el => el.scrollHeight <= el.clientHeight + 1));
    await part('reports-toggle').click();
    assert.equal(await part('report-row').count(), 8);
    assert(!(await part('task').innerText()).includes('PRIVATE_ARGUMENT'));
    await part('reports-toggle').click();
    await part('events-toggle').click();
    await part('events').waitFor();
    assert.equal(await part('report-row').count(), 2);
    await part('reports-toggle').click();
    assert.equal(await part('report-row').count(), 8);
    assert.equal(await part('events').count(), 1);
    await part('request-toggle').click();
    await part('task-close').click();
    await part('task').waitFor({ state: 'detached' });
    await part('task-open').click();
    await part('reports').waitFor();
    assert.equal(await part('report-row').count(), 2);
    assert.equal(await part('events').count(), 0);
    assert.doesNotMatch(await part('request').innerText(), /核对表/);
    if (width === 390) await page.mouse.click(width / 2, 10);
    else await part('task-close').click();
    await part('task').waitFor({ state: 'detached' });
    await ctx.close();
  }
  // A finished operation is not a finished task. One repeated action needs
  // just one line on a small phone, with access to each public timestamp.
  {
    const page = await browser.newPage({ viewport: { width: 320, height: 568 }, locale: TEST_LOCALE, hasTouch: true });
    page.setDefaultTimeout(6000);
    await page.addInitScript(initScript, { theme: 'dark' });
    await page.addInitScript(() => {
      const now = Date.now(), at = n => new Date(now - n * 1000).toISOString();
      const detail = '工具完成：custom · PRIVATE_ARGUMENT';
      window.__chatTasksFixture = [{
        task_id: 'running-task', from_name: '示例-B', from_node_id: 'n_sweep_b', to_name: '示例-A',
        content: '核对换班表。', status: 'processing', stage: 'tool', created_at: at(90), started_at: at(80),
        stage_updated_at: at(1), step_count: 8, detail,
        stage_steps: [8, 5, 1].map(n => ({ stage: 'tool', detail, at: at(n) })),
      }];
    });
    await page.goto(web.url);
    await page.locator('[data-agent-alias="示例-A"]').first().click();
    const part = name => page.getByTestId('chat-peer-' + name);
    await part('task-open').tap();
    assert.match(await part('phase').innerText(), /进行中\s+8 步 · 上一步已完成/);
    assert.equal(await part('request-toggle').count(), 0);
    assert.equal(await part('report-row').count(), 1);
    assert.match(await part('reports').innerText(), /3 次/);
    await part('reports-toggle').tap();
    assert.equal(await part('report-row').count(), 3);
    assert.doesNotMatch(await part('reports').innerText(), /PRIVATE_ARGUMENT/);
    await part('reports-toggle').tap();
    assert.equal(await part('report-row').count(), 1);
    await page.close();
  }
  // A long peer receipt should not push a human question out of the conversation.
  {
    const page = await browser.newPage({ viewport: { width: 390, height: 844 }, locale: TEST_LOCALE, hasTouch: true });
    page.setDefaultTimeout(6000);
    await page.addInitScript(initScript, { theme: 'light' });
    await page.addInitScript(() => {
      const result = '检查安装包，确认首次登录和更新操作正常。\n'.repeat(10);
      const base = { to_name: '示例-A', to_node_id: 'n_sweep_a', status: 'replied', result };
      window.__chatTasksFixture = [
        { ...base, from_name: 'tester', task_id: 'question', content: '测试结果怎么样？', created_at: new Date().toISOString() },
        { ...base, from_name: '示例-B', from_node_id: 'n_sweep_b', task_id: 'handoff',
          content: '请核验安装包', created_at: new Date(Date.now() - 60_000).toISOString() },
      ];
    });
    await page.goto(web.url);
    await page.locator('[data-agent-alias="示例-A"]').first().click();
    const toggle = page.getByTestId('chat-peer-exchange');
    const handoff = page.getByTestId('chat-item-handoff');
    await toggle.waitFor();
    assert.match(await page.getByTestId('chat-item-question').innerText(), /检查安装包/);
    assert.doesNotMatch(await handoff.innerText(), /请核验|检查安装包/);
    await toggle.tap();
    await handoff.getByTestId('chat-peer-task-open').waitFor();
    assert.match(await handoff.innerText(), /请核验安装包[\s\S]*检查安装包/);
    await toggle.tap();
    assert.equal(await toggle.getAttribute('aria-expanded'), 'false');
    await page.getByTestId('chat-header-more').tap();
    await page.getByTestId('chat-info-row-onlyMe-switch').tap();
    await handoff.waitFor({ state: 'detached' });
    assert.match(await page.getByTestId('chat-item-question').innerText(), /测试结果/);
    await page.close();
  }
  for (const width of [390, 1024, 1440, 320]) for (const theme of ['light', 'dark']) {
    const ctx = await browser.newContext({ viewport: { width, height: width === 320 ? 568 : 900 }, colorScheme: theme, locale: TEST_LOCALE,
      ...(width <= 390 ? { userAgent: 'Mozilla/5.0 (Linux; Android 14) AppleWebKit/537.36 Chrome/140.0 Mobile Safari/537.36' } : {}) });
    const page = await ctx.newPage();
    const errors = [];
    page.on('pageerror', e => errors.push(e.message));
    await page.addInitScript(initScript, { theme });
    await page.addInitScript(() => {
      Object.defineProperty(navigator, 'clipboard', { configurable: true, value: {
        writeText: async value => { window.__copiedPeerId = value; },
      } });
      const end = Date.now(), at = seconds => new Date(end - seconds * 1000).toISOString();
      window.__chatTasksFixture = [{
        task_id: 'sender-card-' + 'a'.repeat(60), from_name: '示例-B', from_node_id: 'n_sweep_b', to_name: '示例-A',
        content: '来自另一节点的消息，请检查 `Toolbar.tsx`', result: '当前节点回复，已修复 **#128**', status: 'replied',
        created_at: at(360), delivered_at: at(360), started_at: at(329),
        runtime_submitted_at: at(325), consumed_at: at(293), completed_at: at(0),
      }];
      window.__chatTasksFixture.push({ task_id: 'human-card', from_name: 'tester', to_name: '示例-A', content: '人类发送方消息', status: 'delivered', created_at: new Date().toISOString() });
      window.__routeOverride = u => {
        if (window.__senderDirectoryFailure && u.pathname.endsWith('/members')) return { ok: false, error: 'permission_denied' };
        if (window.__withSenderProfile && u.pathname.endsWith('/n_sweep_b/profile-card')) return {
          ok: true, node_id: 'n_sweep_b', alias: '示例-B', status: 'idle', has_managed_profile: true,
          department_path: '产品 / 工程', profile_source: 'rules_live',
          governance: { rev: 'demo', standard_name: '客户端工程师', employee_id: 'DEMO-17', category_label: '开发', grade_line: 'P6', mission: '交付桌面应用' },
        };
        if (u.pathname === '/api/nodes') return { nodes: [
          { node_id: 'n_sweep_a', alias: '示例-A', department_id: 'd-anet' },
          { node_id: 'n_sweep_b', alias: '示例-B', node_name: '发送方显示名', department_id: null },
        ] };
        if (u.pathname.endsWith('/members')) return { members: [{ user_id: 'user-tester', username: 'tester', role: 'admin' }] };
        if (u.pathname.endsWith('/departments')) return { departments: [{ id: 'd-anet', name: 'ANet', parent_id: null }], members: [] };
        return undefined;
      };
    });
    await page.goto(web.url);
    await page.locator('[data-agent-alias="示例-A"]').first().click({ timeout: 30000 });
    const sourceAvatar = page.getByTestId('chat-sender-avatar-foreign').first();
    await sourceAvatar.waitFor({ timeout: 15000 });
    // #6283. Only the node-to-node row exposes the read-only peer details.
    const peer = page.getByTestId('chat-peer-task-open');
    assert.equal(await peer.count(), 1);
    await peer.click();
    const detail = page.getByTestId('chat-peer-task');
    await detail.waitFor();
    const body = await detail.innerText();
    assert(body.includes('示例-B → 示例-A') && body.includes('来自另一节点的消息') && body.includes('当前节点回复'));
    assert(body.includes('已回复') && body.includes('sender-card'));
    assert.equal(await detail.locator('[data-testid*="stop"]').count(), 0);
    assert(body.includes('总用时 6 分钟') && body.includes('Toolbar.tsx') && body.includes('#128'));
    assert(!body.includes('**') && !body.includes('`'));
    const reply = await page.getByTestId('chat-peer-result').boundingBox();
    const request = await page.getByTestId('chat-peer-request').boundingBox();
    assert(reply.y + reply.height <= request.y + 1);
    const scroll = page.getByTestId('chat-peer-task-body');
    const original = 'sender-card-' + 'a'.repeat(60);
    assert(body.includes('sender-card-…aaaaaa') && !body.includes(original));
    const toggle = page.getByTestId('chat-peer-events-toggle');
    const events = page.getByTestId('chat-peer-events');
    assert.equal(await events.count(), 0);
    await page.screenshot({ animations: 'disabled', path: `${OUT}/${width}-${theme}-peer.png` });
    const copy = page.getByTestId('chat-peer-id-copy');
    assert.equal(await page.evaluate(() => window.__copiedPeerId), undefined);
    await copy.click();
    await copy.getByText('已复制', { exact: true }).waitFor();
    assert.equal(await page.evaluate(() => window.__copiedPeerId), original);
    await toggle.click();
    await events.waitFor();
    assert.equal(await page.getByTestId('chat-peer-id').innerText(), original);
    assert(await scroll.evaluate(el => el.scrollWidth <= el.clientWidth + 1), 'long task ID must wrap within the dialog');
    const log = await events.innerText();
    for (const label of ['已派发', '送达节点', '开始执行', '提交给运行时', '运行时已接收', '结束']) assert(log.includes(label));
    assert.equal(log.match(/\d\d:\d\d:\d\d/g)?.length, 6);
    await toggle.click();
    await events.waitFor({ state: 'detached' });
    if (width === 320) {
      await page.evaluate(() => { navigator.clipboard.writeText = async () => { throw new Error('denied'); }; });
      await copy.click();
      await detail.getByText('请选中下方的任务 ID 手动复制。', { exact: true }).waitFor();
      assert.equal(await page.getByTestId('chat-peer-id').innerText(), original);
      assert(!(await copy.innerText()).includes('已复制'));
    }
    await page.getByTestId('chat-peer-task-close').click();
    await detail.waitFor({ state: 'detached' });
    const sourceImage = await sourceAvatar.locator('img').getAttribute('src');
    // Hold the first directory lookup open to exercise the actual pre-verification screen.
    await page.evaluate(() => {
      const tauri = window.__TAURI_INTERNALS__, original = tauri.invoke;
      const gate = new Promise(resolve => { window.__releaseMembers = resolve; });
      tauri.invoke = async (cmd, args) => {
        if (cmd === 'plugin:http|fetch') {
          const path = new URL(args.clientConfig.url).pathname;
          if (path.endsWith('/members')) {
            window.__waitingMembers = true;
            await gate;
          }
          if (window.__departmentGate && path.endsWith('/departments')) {
            window.__waitingDepartment = true;
            await window.__departmentGate;
          }
        }
        return original(cmd, args);
      };
    });
    await sourceAvatar.click();
    const card = page.getByTestId('chat-sender-identity');
    const panel = page.getByTestId('chat-info-panel');
    await page.waitForFunction(() => window.__waitingMembers, null, { timeout: 4500 });
    await card.getByText('示例-B', { exact: true }).waitFor({ timeout: 3500 });
    assert.equal(await card.locator('img').getAttribute('src'), sourceImage, 'avatar is visible during lookup');
    assert(!(await card.innerText()).includes('发送者名片'), 'do not repeat the dialog title as a name');
    assert.equal(await page.getByTestId('chat-sender-message').count(), 0, 'no action from unverified preview');
    const checkAnchor = async () => {
      if (width <= 390) return;
      const [p, a, pane] = await Promise.all([panel.boundingBox(), sourceAvatar.boundingBox(),
        page.getByTestId('chat-info-drawer').boundingBox()]);
      assert(p.x >= pane.x && p.x + p.width <= pane.x + pane.width + 1);
      assert(p.y >= pane.y && p.y + p.height <= pane.y + pane.height + 1);
      assert(Math.abs(p.x - a.x - a.width - 10) <= 2 || Math.abs(a.x - p.x - p.width - 10) <= 2,
        JSON.stringify({ p, a, pane }));
      assert(p.y < a.y + a.height && p.y + p.height > a.y, 'card should follow the clicked avatar vertically');
      assert.equal(await page.getByTestId('chat-info-backdrop').evaluate(el => getComputedStyle(el).backgroundColor), 'rgba(0, 0, 0, 0)');
    };
    await checkAnchor();
    await panel.screenshot({ animations: 'disabled', path: `${OUT}/${width}-${theme}-preview.png` });
    await page.evaluate(() => window.__releaseMembers());
    await card.getByText('发送方显示名', { exact: true }).waitFor();
    assert.equal(await card.locator('img').getAttribute('src'), sourceImage, 'display name must not change avatar identity');
    const message = page.getByTestId('chat-sender-message');
    await message.waitFor({ timeout: 15000 });
    assert.equal(await page.getByTestId('chat-info-row-search').count(), 0);
    const checkBounds = async () => {
      await page.waitForFunction(() => {
        const panel = document.querySelector('[data-testid="chat-info-panel"]');
        if (!panel) return false;
        for (let el = panel; el; el = el.parentElement) {
          if (Number(getComputedStyle(el).opacity) < 1) return false;
        }
        return getComputedStyle(panel).backgroundColor.startsWith('rgb(');
      }, null, { timeout: 4000 });
      const rect = await page.getByTestId('chat-info-panel').boundingBox();
      const { height } = page.viewportSize();
      assert.ok(rect.y > 0 && rect.height < height * 0.7, 'sender card must fit its content and leave the chat visible');
      assert.ok(rect.x >= 0 && rect.x + rect.width <= width + 1 && rect.y + rect.height <= height + 1);
      const button = await page.getByTestId('chat-info-panel-close').boundingBox();
      assert.ok(button.width >= 44 && button.height >= 44);
    };
    await checkBounds();
    await checkAnchor();
    await panel.screenshot({ animations: 'disabled', path: `${OUT}/${width}-${theme}-profile.png` });
    await card.getByText('@示例-B', { exact: true }).waitFor();
    await card.getByText('未归属部门', { exact: true }).waitFor();
    await page.screenshot({ animations: 'disabled', path: `${OUT}/${width}-${theme}-sender.png` });
    if (width > 390) {
      const layers = await page.evaluate(() => {
        const panel = document.querySelector('[data-testid="chat-info-panel"]');
        const rect = panel.getBoundingClientRect();
        const x = rect.left + rect.width / 2, y = rect.bottom - 45;
        const hit = document.elementFromPoint(x, y);
        const chain = [];
        for (let el = panel; el; el = el.parentElement) {
          const css = getComputedStyle(el);
          chain.push({ testID: el.getAttribute('data-testid'), background: css.backgroundColor,
            zIndex: css.zIndex, opacity: css.opacity, position: css.position });
        }
        return { panelOwnsBottom: panel.contains(hit), hitTestID: hit?.getAttribute('data-testid'), chain };
      });
      console.log(`LAYERS ${width} ${theme} ${JSON.stringify(layers)}`);
      assert.notEqual(layers.chain[0].background, 'rgba(0, 0, 0, 0)', 'drawer must remain opaque inside glass content');
      assert.equal(layers.panelOwnsBottom, true);
    }
    const closeCard = async () => {
      if (width <= 390) await page.getByTestId('chat-info-panel-close').click();
      else await page.keyboard.press('Escape');
      await card.waitFor({ state: 'detached' });
    };
    await closeCard();
    await page.getByTestId('chat-header').getByText('示例-A', { exact: true }).first().waitFor();
    const ownAvatar = page.getByTestId('chat-sender-avatar-mine').first();
    if (width > 390) {
      await ownAvatar.press('Enter');
      await card.waitFor();
      assert(await panel.evaluate(el => document.activeElement === el), 'keyboard open moves focus to the sender card');
    } else {
      await ownAvatar.click();
    }
    await card.getByText('tester', { exact: true }).waitFor();
    await card.getByText('管理员', { exact: true }).waitFor();
    assert.equal(await message.count(), 0, 'human sender profile is read-only in this release');
    await closeCard();
    if (width > 390) assert(await ownAvatar.evaluate(el => document.activeElement === el), 'Escape returns focus to the avatar');
    // Change profile targets without leaving the conversation: no stale sender action.
    await page.evaluate(() => {
      window.__departmentGate = new Promise(resolve => { window.__releaseDepartment = resolve; });
    });
    const replyAvatar = page.getByTestId('chat-sender-avatar-reply').first();
    await replyAvatar.click();
    await page.waitForFunction(() => window.__waitingDepartment, null, { timeout: 4500 });
    await card.getByText('示例-A', { exact: true }).waitFor();
    await card.getByText('当前会话', { exact: true }).waitFor({ timeout: 3000 });
    await card.getByText('查询中…', { exact: true }).waitFor({ timeout: 3000 });
    await page.evaluate(() => window.__releaseDepartment());
    assert.equal(await message.count(), 0, 'current node profile must not offer a redundant chat jump');
    assert.equal(await card.getByText('发送方显示名', { exact: true }).count(), 0);
    for (const text of ['角色', 'Agent', '所属部门', 'ANet', '当前会话']) {
      await card.getByText(text, { exact: true }).waitFor({ timeout: 5000 });
    }
    await checkBounds();
    await page.screenshot({ animations: 'disabled', path: OUT + '/' + width + '-' + theme + '-current.png' });
    await page.getByTestId('chat-sender-return').click();
    await card.waitFor({ state: 'detached' });
    await page.getByTestId('chat-header').getByText('示例-A', { exact: true }).first().waitFor();
    await page.evaluate(() => { window.__senderDirectoryFailure = true; });
    await sourceAvatar.click();
    await card.getByText('暂时无法确认发送者身份', { exact: true }).waitFor();
    assert.equal(await message.count(), 0, 'directory failure must not expose a guessed navigation target');
    assert.equal(await page.getByTestId('chat-sender-return').count(), 0);
    await page.evaluate(() => { window.__senderDirectoryFailure = false; window.__withSenderProfile = true; });
    await page.getByTestId('chat-sender-retry').click();
    await card.getByText('发送方显示名', { exact: true }).waitFor();
    await card.getByText('客户端工程师', { exact: true }).waitFor({ timeout: 5000 });
    await card.getByText('DEMO-17', { exact: true }).waitFor();
    assert.equal(await card.getByText('产品 / 工程', { exact: true }).count(), 1);
    assert.equal(await card.getByText('未归属部门', { exact: true }).count(), 0);
    assert.equal(await page.getByTestId('chat-info-panel-close').count(), 1);
    await page.screenshot({ animations: 'disabled', path: OUT + '/' + width + '-' + theme + '-managed.png' });
    await message.click();
    await page.getByTestId('chat-header').getByText('示例-B', { exact: true }).first().waitFor({ timeout: 10000 });
    assert.equal(await card.count(), 0);
    assert.deepEqual(errors, []);
    console.log(`PASS ${width} ${theme}: identity, close preserves chat, target switch, self has no message action, directory error, retry recovery, message navigation`);
    await ctx.close();
  }
} finally {
  await browser.close();
  web.close();
}
