// ANet 6486. Capture the actual workspace with synthetic data only. Run against a web export.
import { mkdir } from 'node:fs/promises';
import assert from 'node:assert/strict';
import { serveExport, initScript, findChromium, TEST_LOCALE } from '../test-layout-sweep/harness.mjs';

const { chromium } = await import(process.env.PLAYWRIGHT_MODULE || 'playwright');
const web = await serveExport(process.env.WEB_DIR);
const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH || findChromium(), headless: true });

try {
  const out = process.env.OUT || '/tmp/anet-studio-6486';
  await mkdir(out, { recursive: true });
  const page = await browser.newPage({ locale: TEST_LOCALE, deviceScaleFactor: 2, viewport: { width: 1240, height: 818 } });
  page.setDefaultTimeout(9000);
  const errors = [];
  page.on('pageerror', e => errors.push(e.message));
  const item = id => page.getByTestId('studio-' + id);
  // Don't install the desktop shell or touch storage inside sandboxed frames.
  await page.addInitScript({ content: `if (window === window.top) (${initScript})({ theme: '${process.env.DARK ? 'dark' : 'light'}' });` });
  await page.addInitScript(mode => {
    if (window !== window.top) return;
    localStorage.setItem('theme_mode_v1', mode);
    const now = new Date().toISOString();
    const count = 507;
    const groupCount = 50;
    const teams = ['研发', '设计', '运营', '客服', '内容', '视频', '测试', '前端', '移动端', '后端'];
    const departments = Array.from({ length: groupCount }, (_, i) => ({
      id: 'd' + i, name: teams[i] || '团队 ' + i, parent_id: null, sort: i, network_id: 'net-sweep',
    }));
    const nodes = Array.from({ length: count }, (_, i) => ({
      department_id: 'd' + i % groupCount, node_id: 'n_' + i, alias: teams[i % 10] + ' ' + (i + 1), network_id: 'net-sweep', runtime: 'codex',
      lifecycle_state: i < 6 ? 'running' : 'idle', config_revision: 1, config_snapshot: {},
    }));
    // Matching display names must not override the employee IDs on the cards.
    nodes[0].node_name = nodes[1].node_name = '值班同事';
    nodes[0].avatar_url = '/avatars/avatar-08.webp';
    nodes[1].avatar_url = '/avatars/avatar-12.webp';
    const titles = [
      '跟进桌面端新用户引导', '首页和下载页深色主题适配', '优化每周简报排版', '整理近期用户反馈',
      '更新团队知识库', '三分钟上手视频剪辑', '验证跨端登录与通知', '管理端增加按团队筛选',
      '移动端消息列表回归测试', '附件传输进度与断点续传',
    ];
    const events = [3, 6, 1, 10, 0, 3, 8, 4].flatMap((n, h) => Array.from({ length: n }, (_, i) => ({
      task_id: 'event-' + h + '-' + i, from_name: nodes[i].alias, to_name: nodes[i + 1].alias,
      from_node_id: nodes[i].node_id, to_node_id: nodes[i + 1].node_id, status: 'working',
      created_at: new Date(Date.now() - (7 - h) * 3600000 - i * 1000).toISOString(),
      message_preview: titles[i],
    })));
    const requirements = nodes.map((n, i) => ({
      id: 'r' + i, seq: 1000 + i, name: titles[i % 10], column: i < 6 ? 'doing' : 'done',
      checklist_count: i === 1 ? { done: 3, total: 8 } : undefined,
      owner: null, agent_owner: { kind: 'node', id: n.node_id }, priority: i % 4 ? 'normal' : 'high',
      assignee: n.alias, start: '', due: '', network_id: 'net-sweep', tags: [], participants: [], archived: false, createdAt: now, updatedAt: now,
    }));
    window.__tasksFixture = { meId: 'studio-user', requirements, projects: [], people: [], capabilities: ['agent_owner', 'projects', 'description', 'tags'] };
    window.__routeOverride = url => {
      if (url.pathname.endsWith('/departments')) return { ok: true, departments, members: [] };
      if (url.pathname.includes('/departments/') && url.pathname.endsWith('/nodes')) {
        return { ok: true, nodes: nodes.filter(n => url.pathname.includes('/' + n.department_id + '/')) };
      }
      if (url.pathname === '/api/nodes') return { ok: true, nodes };
      if (url.pathname === '/api/status') return { ok: true, sessions: nodes.slice(0, 6).map(({ node_id, alias }, i) =>
        ({ node_id, alias, status: 'working', task: '[scheduled by agent scheduled-operations (n_0001)] ' + titles[i] })) };
      if (url.pathname === '/api/org/live-flow') return { ok: true, events, edges: [] };
    };
  }, process.env.DARK ? 'dark' : 'light');
  await page.goto(web.url + '?safeAreaSim=0,0,0,0');
  await page.waitForFunction(() => !!window.__anetLayoutSweep);
  await page.evaluate(() => window.__anetLayoutSweep.setScreen({ name: 'studio' }));
  await page.getByTestId('studio-panorama-canvas').waitFor();
  await item('req-r0').waitFor();
  await page.evaluate(() => document.fonts.ready);
  const skyIsLight = await page.getByTestId('panorama-stage-hit').locator('canvas').first().evaluate(el => {
    const [r, g, b] = el.getContext('2d').getImageData(2, 2, 1, 1).data;
    return r + g + b > 480;
  });
  assert.equal(skyIsLight, !process.env.DARK, 'the painted sky matches the saved theme');
  await page.screenshot({ scale: 'css', path: out + '/workspace.png' });
  const light = page.getByTestId('panorama-stage-hit').locator('canvas[aria-hidden="true"]');
  assert.equal(await light.evaluate(el => getComputedStyle(el).pointerEvents), 'none');
  // Sample only the transparent light canvas. Polling the Hub or rebuilding
  // the base graph should not be necessary to see motion.
  const moved = () => light.evaluate(async el => {
    const before = el.toDataURL();
    for (let i = 0; i < 12; i++) await new Promise(requestAnimationFrame);
    return before !== el.toDataURL();
  });
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
  assert.equal(await moved(), false, 'reduced motion keeps a stationary trail');
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  assert.equal(await moved(), true, 'live starlight resumes');
  // At a Retina density the two canvases must stay aligned. Verify the real
  // wheel path, then go back without losing the crisp layer or its animation.
  const sky = page.getByTestId('panorama-stage-hit').locator('canvas').first();
  const sample = await sky.evaluate(async el => {
    const light = el.nextElementSibling;
    const box = el.getBoundingClientRect();
    const before = el.width;
    el.dispatchEvent(new WheelEvent('wheel', { deltaY: -165, cancelable: true, bubbles: true,
      clientX: box.left + box.width / 2, clientY: box.top + box.height / 2 }));
    for (let i = 0; i < 18; i++) {
      await new Promise(requestAnimationFrame);
      if (getComputedStyle(light).visibility === 'hidden') break;
    }
    const [r, g, b] = el.getContext('2d').getImageData(2, 2, 1, 1).data;
    return { before, during: el.width, expected: Math.round(box.width), brightness: r + g + b };
  });
  assert.equal(sample.before, 2 * sample.expected);
  assert.equal(sample.during, sample.expected);
  // alpha is always 255 on the opaque main canvas, even for a blank frame.
  assert(sample.brightness > 12, 'the moving map must not flash black');
  assert.equal(sample.brightness > 480, skyIsLight, 'the moving map keeps the chosen theme');
  const checkRestored = async () => {
    await light.waitFor({ state: 'visible' });
    assert.equal(await sky.evaluate(el => el.width), sample.before);
    assert.equal(await moved(), true, 'trails resume after moving');
  };
  await checkRestored();
  await page.getByTestId('panorama-reset-view').click();
  await page.getByTestId('panorama-reset-view').waitFor({ state: 'hidden' });
  await checkRestored();
  // The canvas owns gestures. An employee label opens the right inspector,
  // not a team with a similar display name. Panning from it isn't a click.
  const tasks = page.locator('[data-testid^="panorama-work-"]');
  assert.equal(await tasks.count(), 0);
  await page.getByTestId('panorama-filter-working').click();
  if (skyIsLight) {
    const task = tasks.first();
    await task.waitFor();
    assert((await tasks.count()) <= 6);
    const box = await task.boundingBox();
    const x = box.x + box.width / 2, y = box.y + box.height / 2;
    await page.mouse.move(x, y);
    await page.mouse.down();
    await page.mouse.move(x + 24, y + 16, { steps: 5 });
    await page.mouse.up();
    assert.equal(await item('inspector-drawer').count(), 0);
    const current = await task.boundingBox();
    const text = await task.innerText();
    assert.doesNotMatch(text, /scheduled by agent/);
    await page.mouse.click(current.x + current.width / 2, current.y + current.height / 2);
    await item('inspector-drawer').waitFor();
    assert(text.includes(await item('inspector-current').innerText()));
    await item('inspector-back').click();
    await task.waitFor();
  } else assert.equal(await tasks.count(), 0);
  await page.getByTestId('panorama-filter-all').click();
  await page.getByTestId('panorama-fit').click();
  await page.getByTestId('panorama-reset-view').waitFor({ state: 'hidden' });
  assert(!/\d+%/.test(await item('req-r0').innerText()), 'unknown progress must not be shown');
  assert.match(await item('req-r1').innerText(), /38%/);
  for (const [card, file] of [['req-r0', '08'], ['req-r1', '12']]) {
    const portrait = item(card).getByTestId('studio-portrait');
    assert.equal(await portrait.count(), 1);
    const src = await portrait.locator('img').evaluate(async img => { await img.decode(); return img.currentSrc; });
    assert(src.includes('avatar-' + file + '.'));
  }
  // At 1240×818 the preview fits three wide cards with two lines for the title.
  // Expansion below must still give us ten compact cards on two rows.
  const preview = await item('board-zone').locator('[data-testid^="studio-req-"]').evaluateAll(cards =>
    cards.map(el => {
      const { x, y, width, height } = el.getBoundingClientRect();
      return { x, y, width, height };
    }));
  assert.equal(preview.length, 3);
  const zone = await item('board-zone').boundingBox();
  for (const [i, card] of preview.entries()) {
    assert.equal(card.y, preview[0].y);
    assert(card.width >= 246 && card.height >= 80, 'keep the two-line preview readable');
    assert(card.x >= (i ? preview[i - 1].x + preview[i - 1].width : zone.x));
    assert(card.x + card.width <= zone.x + zone.width + 1 && card.y + card.height <= zone.y + zone.height + 1);
  }
  await item('board-rows').click();
  assert(!/100%/.test(await item('req-r6').innerText()), 'no duplicated progress for done tasks');
  const checkLayout = async () => {
    const result = await page.evaluate(() => {
      const byId = id => document.querySelector('[data-testid="studio-' + id + '"]');
      const board = byId('board-zone')?.getBoundingClientRect();
      const hud = byId('hud-zone')?.getBoundingClientRect();
      const cards = Array.from(document.querySelectorAll('[data-testid^="studio-req-"]'));
      const issues = cards.filter(el => {
        const box = el.getBoundingClientRect();
        return !board || box.right > board.right + 1 || box.bottom > board.bottom + 1
          || box.left < board.left - 1 || el.scrollHeight > el.clientHeight + 1;
      }).map(el => el.dataset.testid);
      const status = byId('hud-org-status');
      if (status) {
        for (const el of status.querySelectorAll('div')) {
          if (!el.childElementCount && el.scrollWidth > el.clientWidth + 1) issues.push(el.textContent);
        }
      }
      return { issues, overflow: Math.max(0, document.documentElement.scrollWidth - innerWidth),
        hudOverflow: hud ? Math.max(0, hud.right - innerWidth) : 0, count: cards.length };
    });
    assert.deepEqual(result.issues, []);
    assert.equal(result.overflow, 0);
    assert.equal(result.hudOverflow, 0);
    return result.count;
  };
  assert.equal(await checkLayout(), 10);
  assert((await item('board-zone').boundingBox()).height <= 170, 'keep the two-row board compact');
  assert.equal(await item('board-zone').getByTestId('studio-board-status-dot').count(), 10);
  assert((await item('req-r0').boundingBox()).height >= 44, 'keep the whole card touchable');
  const bg = () => item('req-r0').evaluate(el => getComputedStyle(el).backgroundColor);
  const rest = await bg();
  await item('req-r0').hover();
  await page.waitForFunction(before => getComputedStyle(document.querySelector('[data-testid="studio-req-r0"]')).backgroundColor !== before, rest);
  await item('req-r0').focus();
  assert.equal(await item('req-r0').evaluate(el => document.activeElement === el), true);
  assert.doesNotMatch(await item('req-r0').innerText(), /#1000|P0/);
  assert.match(await item('req-r0').getAttribute('aria-label'), /#1000.*P0/);
  await page.keyboard.press('Enter');
  await item('board-detail').waitFor();
  assert.match(await item('board-detail').innerText(), /跟进桌面端新用户引导[\s\S]*#1000.*P0/);
  await item('board-close').click();
  await item('board-detail').waitFor({ state: 'detached' });
  await item('req-r0').click();
  await item('board-detail').waitFor();
  await item('next').click();
  await item('req-r0').waitFor({ state: 'detached' });
  await item('previous').click();
  await item('req-r0').waitFor();
  assert.equal(await item('board-detail').count(), 0, 'paging back must not resurrect a task highlight');
  await item('board-filter-p0').click();
  await item('req-r0').waitFor();
  assert.equal(await item('req-r1').count(), 0);
  await item('req-r0').click();
  await item('board-detail').waitFor();
  await item('board-filter-done').click();
  await item('req-r6').waitFor();
  await item('board-filter-all').click();
  await item('req-r1').waitFor();
  assert.equal(await item('board-detail').count(), 0, 'changing filters clears the old selection');
  for (const [width, height, id] of [[1192, 917, 'desktop'], [1520, 920, 'wide'], [1024, 700, 'short'], [976, 768, 'compact'], [1024, 440, 'tabs'], [900, 680, 'narrow']]) {
    await page.setViewportSize({ width, height });
    // The wide workspace now supports unfolded devices down to 620 by
    // 460. Constrain the actual pane to exercise narrow navigation too.
    await item('screen').evaluate((el, narrow) => { el.style.maxWidth = narrow ? '590px' : ''; }, id === 'narrow');
    if (id === 'tabs' || id === 'narrow') {
      await item('tab-activity').click();
      await item('hud-ledger').waitFor();
      await item('hud-pulse-live-bar').waitFor();
      await page.screenshot({ scale: 'css', path: out + '/' + id + '-hud.png' });
      await checkLayout();
      await item('tab-board').click();
    }
    await item('req-r0').waitFor();
    await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
    const count = await checkLayout();
    assert(count > 0);
    if (id === 'desktop') assert.equal(count, 10);
    if (id === 'compact' || id === 'desktop' || id === 'wide') {
      // A narrow strip intentionally reveals half of the next chip. The last
      // count must be reachable within the strip, never under the pager.
      const strip = item('board-filters');
      const overflow = await strip.evaluate(el => el.scrollWidth - el.clientWidth);
      if (id === 'wide') assert(overflow <= 1, 'a wide board fits all counts at once');
      if (id === 'compact') assert(overflow > 0);
      if (overflow > 1) {
        await strip.hover();
        await page.mouse.wheel(overflow, 0);
        await page.waitForFunction(() => {
          const el = document.querySelector('[data-testid="studio-board-filters"]');
          return el.scrollLeft + el.clientWidth >= el.scrollWidth - 1;
        });
      }
      const lastFilter = await item('board-filter-done').boundingBox();
      const pager = await item('previous').boundingBox();
      const viewport = await strip.boundingBox();
      assert(lastFilter.x >= viewport.x - 1 && lastFilter.x + lastFilter.width <= viewport.x + viewport.width + 1);
      assert(lastFilter.x + lastFilter.width <= pager.x, 'the last status count fits before paging controls');
    }
    await page.screenshot({ scale: 'css', path: out + '/' + id + '.png' });
    console.log(id, count, 'cards visible');
  }
  // Presentation keeps the same canvas and gives it the full workspace.
  assert.equal(await item('present').count(), 0, 'narrow tab navigation is unchanged');
  await item('screen').evaluate(el => { el.style.maxWidth = ''; });
  await page.setViewportSize({ width: 1440, height: 880 });
  await item('board-zone').waitFor();
  const map = await sky.elementHandle();
  await item('present').click();
  await item('on-stage').waitFor();
  assert.equal(await item('hud-zone').count(), 0);
  assert.equal(await item('board-zone').count(), 0);
  assert.equal(await map.evaluate(el => el.isConnected), true);
  assert.equal((await item('canvas-zone').boundingBox()).width, (await item('screen').boundingBox()).width);
  await page.keyboard.press('Escape');
  await item('board-zone').waitFor();
  await item('hud-zone').waitFor();
  assert.equal(await item('on-stage').count(), 0);
  assert.equal(await map.evaluate(el => el.isConnected), true);
  assert.deepEqual(errors, []);
} finally {
  await browser.close();
  web.close();
}
