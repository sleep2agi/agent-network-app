// Run against an Expo web export with WEB_DIR=dist node tests/parallel-sessions/drive.mjs
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdirSync } from 'node:fs';
import { serveExport, initScript, findChromium, ANDROID_UA, TEST_LOCALE } from '../test-layout-sweep/harness.mjs';

const { chromium } = await import(process.env.PLAYWRIGHT_MODULE || 'playwright');
const { WEB_DIR, OUT } = process.env;
if (!WEB_DIR) throw Error('Set WEB_DIR to a web export');
if (OUT) mkdirSync(OUT, { recursive: true });
const web = await serveExport(WEB_DIR);
const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH || findChromium(), args: ['--no-sandbox'] });
const ref = id => createHash('sha256').update(id).digest('hex').slice(0, 16);

function fixture({ language, theme, refs, large, photos, documents }) {
  localStorage.setItem('anet.language.v1', language);
  localStorage.setItem('theme_mode_v1', theme);
  localStorage.setItem('theme_style_v1', 'warm-glow');
  if (large) localStorage.setItem('ui_scale_v1', JSON.stringify({ font: 'xlarge', density: 'comfortable' }));
  const ago = n => new Date(Date.now() - n * 60_000).toISOString();
  const node = { alias: '示例-A', network_id: 'net-sweep', node_id: 'n_sweep_a', runtime: 'codex-app-server', status: 'working', updated_at: ago(0) };
  const other = { ...node, alias: '示例-B', node_id: 'n_sweep_b', status: 'idle' };
  const base = { from_name: 'tester', to_name: node.alias, to_node_id: node.node_id, network_id: node.network_id, status: 'running',
    delivered_at: ago(6), consumed_at: ago(5), stage: 'thinking', stage_updated_at: ago(1) };
  window.__chatTasksFixture = [
    { ...base, task_id: 'worker', created_at: ago(6), content: '汇总 iOS 和 Android 的崩溃报告，按影响人数排序并标出共同原因' },
    { ...base, task_id: 'main', created_at: ago(9), content: '/main 接着整理上周的访谈记录' },
    { ...base, task_id: 'peer', created_at: ago(15), from_name: 'other', content: '其他人的任务', thread_id: 'private-thread' },
  ];
  window.__chatTasksPaged = true;
  window.capacity = {
    version: 1, enabled: true, primary_slot: 1, max_slots: 4, waiting: 1, supervised: true, can_manage: true,
    ...(photos || documents ? { live_resize_max: 8, image_workers: true, max_slots: 8, waiting: 0 } : {}),
    ...(documents ? { attachment_workers: true } : {}),
    slots: [
      { slot: 4, task_ref: refs.worker, phase: 'verifying' },
      { slot: 1, task_ref: refs.main, phase: 'running' },
      { slot: 2, task_ref: refs.peer, phase: 'repairing' },
    ],
  };
  window.reads = 0;
  window.sent = [];
  window.sends = [];
  let uploads = 0;
  window.writes = [];
  window.revision = 5;
  window.__routeOverride = (u, body, method) => {
    if (u.pathname === '/api/status') return { ok: true, sessions: [node, other] };
    if (u.pathname === '/api/nodes') return { ok: true, count: 2, nodes: [node, other].map(n => ({ ...n, lifecycle_state: 'running' })) };
    if (u.pathname === '/api/nodes/n_sweep_b/config') {
      return { ok: true, node_id: other.node_id, alias: other.alias, runtime: other.runtime, model: 'model-x', config_revision: 1,
        multi_session: { ...window.capacity, max_slots: 2, slots: [], waiting: 0, can_manage: false } };
    }
    if (u.pathname === '/api/nodes/n_sweep_a/config') {
      window.reads++;
      if (window.failConfig) return { __status: 503, ok: false };
      return { ok: true, node_id: node.node_id, alias: node.alias, runtime: node.runtime, model: 'model-x',
        config_revision: window.revision, last_update: window.lastUpdate, config_update_capable: true, multi_session: window.capacity };
    }
    if (method === 'POST' && u.pathname === '/api/upload') {
      const mime = body.includes('report.csv') ? 'text/csv' : 'image/png';
      return { ok: true, file_id: 'upload_test_' + ++uploads, size: 68, mime };
    }
    if (method === 'POST' && u.pathname === '/api/task') {
      window.sends.push(JSON.parse(body));
      window.sent.push(JSON.parse(body).task);
      return { ok: true, task_id: 'msg-' + window.sent.length };
    }
    if (u.pathname === '/mcp' && method === 'POST' && body?.includes('update_node_config')) {
      const args = JSON.parse(body).params.arguments;
      window.writes.push(args);
      window.lastUpdate = { update_id: 'receipt', status: 'restarting', terminal: false };
      return { jsonrpc: '2.0', id: 1, result: { content: [{ type: 'text', text: JSON.stringify({ ok: true, update_id: 'receipt' }) }] } };
    }
  };
}

async function check(width, height, theme, language = 'zh', scenario = '') {
  const large = scenario === 'large';
  const photos = scenario === 'photos';
  const documents = scenario === 'documents';
  const phone = width < 700;
  const ctx = await browser.newContext({ viewport: { width, height }, colorScheme: theme, locale: language === 'en' ? 'en-US' : TEST_LOCALE,
    ...(phone ? { userAgent: ANDROID_UA, hasTouch: true } : {}) });
  const page = await ctx.newPage();
  const errors = [];
  page.on('pageerror', e => errors.push(e.message));
  page.setDefaultTimeout(8000);
  await page.addInitScript(initScript, { theme });
  await page.addInitScript(fixture, { language, theme, large, photos, documents, refs: { main: ref('main'), worker: ref('worker'), peer: ref('peer') } });
  const id = key => page.getByTestId(key);
  const snap = async name => {
    if (OUT) await page.screenshot({ path: OUT + '/' + [width, language, name].join('-') + '.png', animations: 'disabled' });
  };
  try {
    await page.goto(web.url + (phone ? '?safeAreaSim=27,0,17,0&keyboardSim=1' : ''), { waitUntil: 'domcontentloaded' });
    await page.locator('[data-agent-alias="示例-A"]').first().click();
    await id('chat-item-worker').waitFor();
    await page.waitForFunction(() => window.reads > 0);
    const toggle = id('composer-parallel-toggle');
    const input = page.locator('textarea').last();
    const send = id(phone ? 'composer-send' : 'desktop-composer-send');
    const waitForSend = async () => {
      await send.waitFor();
      if (phone) await page.waitForFunction(() => {
        const reveal = document.querySelector('[data-testid="composer-send-reveal"]');
        return reveal && getComputedStyle(reveal).opacity === '1';
      });
    };
    await toggle.waitFor();
    await page.evaluate(() => document.fonts.ready);
    if (documents) {
      const csv = { name: 'report.csv', mimeType: 'text/csv', buffer: Buffer.from('a,b\n1,2\n') };
      const png = { name: 'photo.png', mimeType: 'image/png',
        buffer: Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64') };
      for (const primary of [false, true]) {
        const files = phone ? [csv] : [csv, png];
        await input.fill(primary ? '接着核对上一份表' : phone ? '' : '对比图片和表格');
        if (phone) await id('composer-plus').click();
        const [chooser] = await Promise.all([page.waitForEvent('filechooser'),
          phone ? page.getByText('文件', { exact: true }).first().click() : id('composer-desktop-plus').click()]);
        await chooser.setFiles(files);
        await id('composer-parallel-hint').getByText(/空闲的副会话也能处理附件/).waitFor();
        assert.equal(await id('composer-parallel-fixed').count(), 0);
        if (primary) {
          await id('composer-target-primary').click();
          await id('composer-parallel-hint').getByText(/主会话忙/).waitFor();
        }
        await waitForSend();
        assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
        await snap(primary ? 'files-main' : 'files-auto');
        await send.click();
        await page.waitForFunction(n => window.sends.length === n, primary ? 2 : 1);
        const sent = await page.evaluate(() => window.sends.at(-1));
        assert.deepEqual(sent.attachments.map(f => f.name), files.map(f => f.name));
        assert.equal(sent.attachments[0].mime, 'text/csv');
        assert.equal(sent.task.startsWith('/main '), primary);
        assert.match(sent.task, /📎 附件 report\.csv（text\/csv）/);
        if (!primary) assert.doesNotMatch(sent.task, /服务器路径|API: GET|本机相对路径/);
        assert.equal(sent.meta.parallel_images, undefined);
        assert.deepEqual(sent.meta.parallel_attachments, primary ? undefined : { node_id: 'n_sweep_a', count: files.length });
        assert.equal(await id('composer-target-auto').getAttribute('aria-checked'), 'true');
      }
      if (!phone) {
        await id('chat-item-main').getByText('接着整理上周的访谈记录').first().click({ button: 'right' });
        await page.getByText('引用', { exact: true }).first().click();
        await input.fill('请结合访谈记录检查这份表');
        const [chooser] = await Promise.all([page.waitForEvent('filechooser'), id('composer-desktop-plus').click()]);
        await chooser.setFiles([csv]);
        await id('composer-parallel-fixed').getByText('附件走主会话').waitFor();
        assert.equal(await id('composer-target-auto').count(), 0);
        await send.click();
        await page.waitForFunction(() => window.sends.length === 3);
        const quoted = await page.evaluate(() => window.sends.at(-1));
        assert.match(quoted.task, /^「@[^:]+: 接着整理上周的访谈记录」\n请结合访谈记录检查这份表/);
        assert.equal(quoted.attachments[0].name, 'report.csv');
        assert.equal(quoted.meta.parallel_attachments, undefined);
      }
      assert.deepEqual(errors, []);
      console.log('PASS document routing', width, theme);
      return;
    }
    if (photos) {
      for (const primary of [false, true]) {
        await input.fill(primary ? '接着看上一张图' : '看看这张图里的排班');
        if (phone) {
          await id('composer-plus').click();
          const [chooser] = await Promise.all([page.waitForEvent('filechooser'), page.getByText('相册', { exact: true }).first().click()]);
          const buffer = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64');
          await chooser.setFiles({ name: 'photo.png', mimeType: 'image/png', buffer });
        } else {
          await input.focus();
          await page.evaluate(async () => {
            const png = await new Promise(resolve => document.createElement('canvas').toBlob(resolve));
            const data = new DataTransfer();
            data.items.add(new File([png], 'photo.png', { type: 'image/png' }));
            window.dispatchEvent(new ClipboardEvent('paste', { clipboardData: data, bubbles: true, cancelable: true }));
          });
        }
        await id('composer-parallel-hint').getByText(/图片可交给空闲会话/).waitFor();
        if (primary) {
          await id('composer-target-primary').click();
          await id('composer-parallel-hint').getByText(/主会话忙/).waitFor();
        }
        await waitForSend();
        await snap(primary ? 'photo-main' : 'photo-auto');
        await send.click();
        await page.waitForFunction(n => window.sends.length === n, primary ? 2 : 1);
        const sent = await page.evaluate(() => window.sends.at(-1));
        assert.equal(sent.attachments.length, 1);
        assert.equal(sent.task.startsWith('/main '), primary);
        assert.deepEqual(sent.meta.parallel_images, primary ? undefined : { node_id: 'n_sweep_a', count: 1 });
        assert.equal(await id('composer-target-auto').getAttribute('aria-checked'), 'true');
      }
      assert.deepEqual(errors, []);
      console.log('PASS image routing', width, theme);
      return;
    }
    assert.equal(await page.evaluate(() => window.reads), 1);
    assert.equal(await id('composer-target-auto').getAttribute('aria-checked'), 'true');
    assert.match(await toggle.getAttribute('aria-label'), /3\/4.*1/);
    assert.match(await id('composer-parallel-summary').innerText(), /进行中 3 · 排队 1|3 active · 1 queued/);
    assert.match(await id('chat-item-worker').getByTestId('chat-author-sent').innerText(), /质检中|Verifying/);
    assert.equal(await id('composer-parallel-list').count(), 0);
    const surface = id('composer-input-surface');
    assert.equal(await surface.count(), phone ? 1 : 0);
    if (phone) {
      const summary = id('composer-parallel-summary');
      const box = await toggle.boundingBox();
      const auto = await id('composer-target-auto').boundingBox();
      assert.ok(box.height >= 44 && box.x + box.width <= auto.x, 'summary leaves room for the route switch');
      if (width >= 390 && !large) {
        assert.match(await summary.innerText(), /进行中 3|3 active/);
        assert.ok(await summary.evaluate(el => el.clientHeight <= parseFloat(getComputedStyle(el).lineHeight) + 1),
          'occupancy and queue fit on a single line');
      }
    }
    await snap('chat');
    if (!phone) {
      await id('composer-target-auto').press('ArrowRight');
      assert.equal(await id('composer-target-primary').getAttribute('aria-checked'), 'true');
      assert.ok(await id('composer-target-primary').evaluate(el => el === document.activeElement));
      await page.keyboard.press('ArrowLeft');
      assert.equal(await id('composer-target-auto').getAttribute('aria-checked'), 'true');
    }
    await toggle.click();
    const list = id('composer-parallel-list');
    await list.waitFor();
    assert.equal(await toggle.getAttribute('aria-expanded'), 'true');
    assert.match(await id('composer-work-main').innerText(), /上周的访谈记录/);
    assert.doesNotMatch(await id('chat-item-main').innerText(), /\/main/);
    assert.match(await id('composer-work-main').innerText(), /执行中|Working/);
    assert.match(await id('composer-work-worker').innerText(), /质检中|Verifying/);
    assert.match(await id('composer-work-capacity').innerText(), /同时最多 4 项|Limit 4/);
    assert.match(await id('composer-work-other').innerText(), /进行中 1 · 排队 1|1 active · 1 queued/);
    assert.equal(await list.getByRole('button').count(), 2);
    assert.doesNotMatch(await list.innerText(), /副会话 [0-9]|Worker [0-9]|空闲|Idle/);
    assert.match(await id('composer-work-worker').innerText(), /崩溃报告/);
    assert.doesNotMatch(await list.innerText(), /其他人的任务|private-thread|parallel\.|\/main/);
    assert.notEqual(await id('composer-work-other').getAttribute('role'), 'button');
    for (const key of ['composer-target-auto', 'composer-target-primary', 'composer-work-main', 'composer-work-worker']) {
      const box = await id(key).boundingBox();
      assert.ok(box.width >= 44 && box.height >= 44 && box.x >= 0 && box.x + box.width <= width + 1, key);
    }
    const first = await id('composer-work-main').boundingBox();
    const last = await id('composer-work-worker').boundingBox();
    assert.ok(phone ? last.y > first.y : last.x > first.x);
    await snap('slots');
    if (phone) {
      const keyboard = Math.round(height * 0.45);
      const emit = (name, h) => page.evaluate(({ name, h }) => {
        window.__anetKeyboardSim.emit(name, { endCoordinates: { screenY: innerHeight - h, height: h, screenX: 0, width: innerWidth } });
      }, { name, h });
      await input.focus();
      await emit('keyboardWillShow', keyboard);
      await page.waitForFunction(h => document.querySelector('textarea:last-of-type').getBoundingClientRect().bottom <= innerHeight - h + 2, keyboard,
        { timeout: 2500 });
      const box = await list.boundingBox();
      assert.ok(box.height >= 44 && box.height < (height - keyboard) / 2);
      assert.ok((await input.boundingBox()).y > box.y + box.height);
      await snap('keyboard');
      await emit('keyboardWillHide', 0);
      await page.waitForFunction(() => document.querySelector('textarea:last-of-type').getBoundingClientRect().bottom > innerHeight - 120);
    }
    await id('composer-work-main').click();
    await list.waitFor({ state: 'hidden' });
    await id('chat-item-main').waitFor();
    await input.fill('继续整理');
    if (phone) {
      const area = await surface.boundingBox();
      const field = await input.boundingBox();
      assert.ok(area.y < field.y && area.y + area.height > field.y + field.height, 'focus surrounds the full input row');
      assert.notEqual(await surface.evaluate(el => getComputedStyle(el).borderTopColor), 'rgba(0, 0, 0, 0)');
      assert.equal(await input.evaluate(el => getComputedStyle(el).outlineWidth), '0px', 'no second focus ring around the text');
    }
    await id('composer-target-primary').click();
    assert.equal(await input.inputValue(), '继续整理');
    if (!phone) assert.ok(await input.evaluate(el => el === document.activeElement));
    assert.equal(await id('composer-target-primary').getAttribute('aria-checked'), 'true');
    assert.match(await id('composer-parallel-hint').innerText(), /主会话忙|primary is busy/);
    await waitForSend();
    await snap('primary');
    await id('composer-target-auto').click();
    assert.equal(await input.inputValue(), '继续整理');
    assert.deepEqual(await page.evaluate(() => window.sent), []);
    await id('composer-target-primary').click();
    await send.click();
    await page.waitForFunction(() => window.sent.length === 1);
    assert.equal(await id('composer-target-auto').getAttribute('aria-checked'), 'true');
    await input.fill('另一件独立任务');
    await send.click();
    await page.waitForFunction(() => window.sent.length === 2);
    await input.fill('/主会话 请继续');
    await id('composer-parallel-fixed').waitFor();
    await send.click();
    await page.waitForFunction(() => window.sent.length === 3);
    assert.deepEqual(await page.evaluate(() => window.sent), ['/main 继续整理', '另一件独立任务', '/主会话 请继续']);
    await input.fill('/btw separate');
    assert.equal(await id('composer-target-auto').count(), 0);
    await input.fill('');
    if (!phone) {
      await id('chat-item-main').getByText('接着整理上周的访谈记录').first().click({ button: 'right' });
      await page.getByText('引用', { exact: true }).first().click();
      await input.fill('请继续');
      await id('composer-target-primary').click();
      await send.click();
      await page.waitForFunction(() => window.sent.length === 4);
      assert.match(await page.evaluate(() => window.sent[3]), /^\/main 「@[^:]+: 接着整理上周的访谈记录」\n请继续$/);
      await input.focus();
      await page.evaluate(async () => {
        const image = document.createElement('canvas');
        const png = await new Promise(resolve => image.toBlob(resolve));
        const data = new DataTransfer();
        data.items.add(new File([png], 'sample.png', { type: 'image/png' }));
        window.dispatchEvent(new ClipboardEvent('paste', { clipboardData: data, bubbles: true, cancelable: true }));
      });
      await id('composer-parallel-fixed').getByText('附件走主会话').waitFor();
      assert.equal(await id('composer-target-auto').count(), 0);
      await id('composer-draft-thumb').getByLabel(/^移除/).click();
      await id('composer-target-auto').waitFor();
      assert.equal(await page.evaluate(() => window.sent.length), 4);
    }
    await id('chat-header-more').or(id('chat-tool-more')).first().click();
    const info = id('chat-info-panel');
    assert.match(await info.getByTestId('parallel-occupancy').innerText(), /最多 4 项|Up to 4 tasks/);
    await info.getByTestId('parallel-toggle').click();
    await info.getByTestId('parallel-slot-1').waitFor();
    assert.match(await info.getByTestId('parallel-slot-1').innerText(), /上周的访谈记录/);
    assert.doesNotMatch(await info.getByTestId('parallel-sessions').innerText(), /其他人的任务|private-thread/);
    assert.ok(await info.getByTestId('parallel-switch').locator('input').isDisabled());
    await snap('info');
    await info.getByTestId('parallel-slot-1').click();
    await info.waitFor({ state: 'hidden' });
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
    assert.deepEqual(await page.evaluate(() => window.writes), []);
    if (!phone) {
      // A waiting count with a free worker does not mean all sessions are busy.
      await toggle.click();
      assert.equal(await id('composer-parallel-hint').count(), 0);
      await page.evaluate(() => { window.capacity.slots.push({ slot: 3, phase: 'running' }); });
      await id('composer-parallel-hint').getByText(/所有会话都在忙/).waitFor();
      await snap('full');
      // Temporarily losing the read must hide old task links and give a way back.
      await page.evaluate(() => { window.failConfig = true; });
      await id('composer-parallel-summary').getByText(/状态读取失败/).waitFor();
      assert.equal(await list.count(), 0);
      await page.evaluate(() => {
        window.failConfig = false;
        window.capacity = { ...window.capacity, slots: [], waiting: 0 };
      });
      await toggle.click();
      await page.locator('[data-testid="composer-parallel-toggle"][aria-label*="0/4"]').waitFor();
      assert.match(await id('composer-parallel-summary').innerText(), /当前空闲/);
      await list.waitFor();
      assert.doesNotMatch(await list.innerText(), /访谈记录|崩溃报告/);
      await toggle.click();
      await id('chat-header-more').or(id('chat-tool-more')).first().click();
      await info.getByTestId('parallel-toggle').click();
      await info.getByTestId('parallel-limit-4').press('ArrowLeft');
      assert.ok(await info.getByTestId('parallel-limit-3').evaluate(el => el === document.activeElement));
      assert.equal(await info.getByTestId('parallel-limit-3').getAttribute('aria-checked'), 'true');
      assert.match(await info.getByTestId('parallel-composition').innerText(), /1 个主会话.*2 个独立副会话/);
      assert.deepEqual(await page.evaluate(() => window.writes), []);
      await info.getByTestId('parallel-save').click();
      await info.getByTestId('parallel-notice').getByText(/等待节点/).waitFor();
      assert.deepEqual(await page.evaluate(() => window.writes), [{
        node_id: 'n_sweep_a', network_id: 'net-sweep', base_revision: 5,
        patch: { flags: { experimentalMultiSession: { enabled: true, maxWriteWorkers: 3 } } },
      }]);
      await page.evaluate(() => {
        window.revision++;
        window.capacity.max_slots = 3;
        window.lastUpdate = { update_id: 'receipt', status: 'applied', terminal: true };
      });
      await info.getByTestId('parallel-notice').getByText(/节点已确认设置/).waitFor();
      await id('chat-info-backdrop').click();
      await page.locator('[data-testid="composer-parallel-toggle"][aria-label*="0/3"]').waitFor();
      assert.match(await id('composer-parallel-summary').innerText(), /当前空闲/);
      await id('chat-only-me-toggle').click();
      const own = id('chat-my-tasks-toggle');
      await own.getByText(/进行中 2/).waitFor();
      assert.doesNotMatch(await own.innerText(), /访谈记录|崩溃报告/);
      await toggle.click();
      await list.waitFor();
      await id('chat-my-tasks-toggle').click();
      await id('chat-my-tasks-list').getByTestId('parallel-occupancy').getByText(/0\/3/).waitFor();
      assert.equal(await id('chat-my-tasks-list').getByTestId('parallel-slot-1').count(), 0);
      assert.equal(await list.count(), 0);
      const before = await page.evaluate(() => window.reads);
      await page.waitForFunction(n => window.reads > n, before);
      assert.equal(await page.evaluate(() => window.reads), before + 1);
      await toggle.click();
      await list.waitFor();
      assert.equal(await id('chat-my-tasks-list').count(), 0);
      await id('chat-only-me-toggle').click();
      await list.waitFor({ state: 'hidden' });
      const divider = await page.getByLabel('拖动调整输入框高度').boundingBox();
      const x = divider.x + divider.width / 2;
      await page.mouse.move(x, divider.y + divider.height / 2);
      await page.mouse.down();
      await page.mouse.move(x, 10, { steps: 12 });
      await page.mouse.up();
      const card = id('desktop-composer-card');
      await page.waitForFunction(() => document.querySelector('[data-testid="desktop-composer-card"]').clientHeight > 500);
      const tall = await card.boundingBox();
      await toggle.click();
      await list.waitFor();
      await page.waitForFunction(h => document.querySelector('[data-testid="desktop-composer-card"]').clientHeight < h - 20, tall.height);
      const fitted = await card.boundingBox();
      assert.ok(fitted.y + fitted.height <= height);
      assert.ok((await list.boundingBox()).y >= 150);
      await toggle.click();
      await id('composer-target-primary').click();
      await page.locator('[data-agent-alias="示例-B"]').first().click();
      await page.locator('[data-testid="composer-parallel-toggle"][aria-label*="0/2"]').waitFor();
      assert.match(await id('composer-parallel-summary').innerText(), /当前空闲/);
      assert.equal(await id('composer-target-auto').getAttribute('aria-checked'), 'true');
      assert.equal(await page.evaluate(() => window.writes.length), 1);
    }
    assert.deepEqual(errors, []);
    console.log('PASS', width, language, theme);
  } catch (err) {
    await snap('error');
    console.error('Browser errors', errors);
    throw err;
  } finally { await ctx.close(); }
}
try {
  await check(390, 844, 'light', 'zh', 'documents');
  await check(1440, 900, 'dark', 'zh', 'documents');
  await check(390, 844, 'light', 'zh', 'photos');
  await check(1440, 900, 'dark', 'zh', 'photos');
  await check(390, 844, 'light');
  await check(320, 670, 'dark', 'en');
  await check(360, 760, 'light', 'en', 'large');
  await check(1440, 900, 'dark');
} finally { await browser.close(); await web.close(); }
