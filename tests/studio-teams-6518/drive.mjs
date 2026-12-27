// Walk the real Studio screen with a synthetic three-level organization and a restricted parent feed.
import assert from 'node:assert/strict';
import { ANDROID_UA, serveExport, initScript, findChromium, TEST_LOCALE } from '../test-layout-sweep/harness.mjs';

const { chromium } = await import(process.env.PLAYWRIGHT_MODULE || 'playwright');
const web = await serveExport(process.env.WEB_DIR);
const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH || findChromium(), headless: true });
try {
  if (process.argv.includes('--fold')) await checkFoldable();
  else await checkDesktop();
} finally {
  await browser.close();
  web.close();
}

async function seedStudio(page, fold = false) {
  await page.addInitScript(initScript, { theme: 'dark' });
  await page.addInitScript(withTask => {
    if (window === window.top) {
      localStorage.setItem('theme_mode_v1', 'dark');
      localStorage.setItem('theme_style_v1', 'warm-glow');
    }
    const departments = [['org','Factory',null], ['plant','MES','org'], ['line','Line','plant'], ['qa','QA','plant']]
      .map(([id, name, parent_id], sort) => ({ id, name, parent_id, sort, network_id: 'net-sweep' }));
    const nodes = ['plant', 'line', 'line', 'line', 'qa', 'qa'].map((department_id, i) => ({
      node_id: 'n' + i, alias: 'MES-' + ['Lead','Display','UI','Design','Check','Review'][i],
      department_id, runtime: 'codex', network_id: 'net-sweep', lifecycle_state: 'idle',
    }));
    // The chosen portrait differs from the default for MES-Display (14).
    nodes[1].avatar_url = '/avatars/avatar-12.webp';
    const originalCount = nodes.length;
    window.extraRoster = enabled => {
      nodes.length = originalCount;
      if (enabled) for (let i = 1; i <= 84; i++) {
        nodes.push({ ...nodes[0], node_id: 'extra-' + i, alias: 'Worker-' + String(i).padStart(2, '0'),
          department_id: null, lifecycle_state: i === 1 ? 'working' : 'idle' });
      }
    };
    window.__tasksFixture = { meId: 'test', requirements: [], people: [], projects: [], capabilities: [] };
    window.teamScopes = [];
    window.liveTransfers = [];
    if (withTask) {
      const now = new Date().toISOString();
      window.drawerTasks = [{
        id: 'r120', seq: 1020, name: 'Check A17', column: 'doing', priority: 'high', assignee: 'MES-Display',
        agent_owner: { kind: 'node', id: 'n1' }, network_id: 'net-sweep', createdAt: now, updatedAt: now,
        owner: null, start: '', due: '', tags: [], participants: [], archived: false,
      }];
      window.liveTransfers = [{
        task_id: 'fold', from_node_id: 'n1', from_name: 'MES-Display', to_node_id: 'n2', to_name: 'MES-UI',
        status: 'created', created_at: now, message_preview: 'Check shipment', deliverables: [],
      }];
    }
    window.studioSends = [];
    window.__routeOverride = (url, body, method) => {
      if (url.pathname === '/api/task' && method === 'POST') {
        window.studioSends.push(JSON.parse(body));
        return { ok: true, task_id: 'studio-test-' + window.studioSends.length };
      }
      if (url.pathname === '/api/studio/permission-check') return window.hiddenAccess ? { __status: 403 } : {
        ok: true, from_node_id: url.searchParams.get('from'), to_node_id: url.searchParams.get('to'),
        forward: { status: 'restricted', reason: 'allowlist_restricted' }, reverse: { status: 'allowed', reason: 'allowed' },
      };
      if (url.pathname.startsWith('/api/studio/mes/')) {
        window.teamScopes.push(url.searchParams.get('department_id'));
        if (window.availableTeamFeed) return { ok: true, title: 'MES', items: [], pages: [], events: [], screens: [] };
        return { __status: 403, ok: false };
      }
      if (url.pathname.endsWith('/departments')) return { ok: true, departments, members: [] };
      if (url.pathname.endsWith('/requirements')) return { ok: true, requirements: window.drawerTasks ?? [] };
      if (url.pathname.includes('/departments/') && url.pathname.endsWith('/nodes')) {
        return { ok: true, nodes: nodes.filter(n => url.pathname.includes('/' + n.department_id + '/')) };
      }
      if (url.pathname === '/api/nodes') return { ok: true, nodes: window.showUnassigned
        ? [...nodes, { ...nodes[1], department_id: null, node_id: 'solo', alias: 'Shift-cover', lifecycle_state: 'working' }] : nodes };
      if (url.pathname === '/api/status') return { ok: true, sessions: [
        { node_id: 'n1', alias: 'MES-Display', status: 'working', task: 'Verify status display' },
        { node_id: 'n2', alias: 'MES-UI', status: 'idle', task: 'Previous task' },
      ] };
      if (url.pathname === '/api/org/live-flow') return { ok: true, events: window.liveTransfers, edges: [] };
    };
  }, fold);
}

async function checkDesktop() {
  const page = await browser.newPage({ viewport: { width: 1280, height: 720 }, locale: TEST_LOCALE, hasTouch: true });
  const id = key => page.getByTestId(key);
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  page.setDefaultTimeout(8000);
  await seedStudio(page);
  await page.goto(web.url + '?safeAreaSim=0,0,0,0');
  await page.waitForFunction(() => !!window.__anetLayoutSweep);
  await page.evaluate(() => window.__anetLayoutSweep.setScreen({ name: 'studio' }));
  await id('studio-panorama-canvas').waitFor();
  await id('studio-view-organization').click();
  const overview = id('studio-org-count');
  await overview.waitFor();
  assert.match(await overview.innerText(), /6/);
  await page.evaluate(() => window.extraRoster(true));
  await id('studio-refresh').click();
  await id('studio-root-ungrouped').click();
  await id('studio-org-working').click();
  await id('studio-employee-extra-1').waitFor();
  const orgSearch = id('studio-top-search');
  await orgSearch.fill('Worker-84');
  await id('studio-found-extra-84').click();
  await id('studio-inspector-drawer').waitFor();
  await id('studio-employee-extra-84').waitFor();
  assert.match(await id('studio-inspector-drawer').innerText(), /Worker-84/);
  await id('studio-inspector-back').click();
  await id('studio-employee-extra-1').waitFor();
  assert.equal(await id('studio-employee-extra-84').count(), 0);
  await page.setViewportSize({ width: 1024, height: 560 });
  await orgSearch.fill('MES');
  await id('studio-locate-team-plant').click();
  await id('studio-child-team-line').waitFor();
  // A team search in a short window must reveal the team and its people
  // without requiring a second click or scrolling past the root cards.
  await page.waitForFunction(() => {
    const bounds = key => document.querySelector('[data-testid="' + key + '"]')?.getBoundingClientRect();
    const chart = bounds('studio-organization');
    const team = bounds('studio-breadcrumb-team-plant');
    const member = bounds('studio-branch-person-n1');
    return chart && team && member && team.top >= chart.top && member.bottom <= chart.bottom;
  });
  await page.setViewportSize({ width: 1280, height: 720 });
  await id('studio-root-team-org').click();
  await orgSearch.fill('MES');
  await orgSearch.press('Enter');
  await id('studio-child-team-line').waitFor();
  await page.evaluate(() => window.extraRoster(false));
  await id('studio-refresh').click();
  await id('studio-root-ungrouped').waitFor({ state: 'detached' });
  await id('studio-root-team-org').click();
  await id('studio-child-team-plant').click();
  await id('studio-child-team-line').waitFor();
  assert.equal(await page.locator('[data-testid^="studio-branch-person-"]').count(), 5);
  await id('studio-branch-person-n1').click();
  await id('studio-inspector-drawer').waitFor();
  await id('studio-inspector-back').click();
  await id('studio-org-open').click();
  await id('studio-open-group-line').waitFor();
  await id('studio-back-panorama').click();
  await id('studio-child-team-line').waitFor();
  await id('studio-view-panorama').click();
  const stage = id('panorama-zoom-stage');
  await id('panorama-zoom-in').click();
  await id('panorama-zoom-in').click();
  await stage.filter({ hasText: '156%' }).waitFor();
  const surface = () => id('studio-screen').evaluate(el => getComputedStyle(el).backgroundColor);
  assert.equal(await surface(), 'rgb(20, 18, 16)');
  for (const key of ['classic', 'follow']) {
    await id('studio-theme-menu').click();
    await id('studio-theme-' + key).click();
    await page.waitForFunction(value => localStorage.getItem('studio_appearance_v1') === value, key);
    assert.equal(await surface(), key === 'classic' ? 'rgb(8, 11, 18)' : 'rgb(20, 18, 16)');
    assert.match(await stage.innerText(), /156%/);
  }
  await id('studio-appearance').click();
  assert.equal(await surface(), 'rgb(250, 246, 240)');
  assert.match(await stage.innerText(), /156%/);
  assert.equal(await page.evaluate(() => localStorage.getItem('theme_mode_v1')), 'dark');
  await id('panorama-fit').click();
  await stage.filter({ hasText: '100%' }).waitFor();
  const canvas = id('panorama-stage-hit').locator('canvas').first();
  await canvas.dispatchEvent('wheel', { deltaY: -120, deltaMode: 0, clientX: 330, clientY: 300 });
  await stage.filter({ hasText: '124%' }).waitFor();
  await id('panorama-fit').click();
  await stage.filter({ hasText: '100%' }).waitFor();
  // Cross the gap with real mouse events. Teleporting to the action would
  // miss the regression where the card disappeared between the two targets.
  const plant = await id('panorama-team-anchor-plant').boundingBox();
  const aim = { x: plant.x + plant.width / 2, y: plant.y + plant.height / 2 };
  // A mouse travelling across MES must not spawn a card over its next
  // destination. Check on paint while the pointer is still in motion.
  const previewDuringMove = await canvas.evaluate(async (surface, point) => {
    for (let i = -3; i <= 3; i++) {
      const t = performance.now();
      surface.dispatchEvent(new PointerEvent('pointermove', {
        pointerType: 'mouse', clientX: point.x + i, clientY: point.y, bubbles: true,
      }));
      await new Promise(resolve => requestAnimationFrame(resolve));
      if (performance.now() - t < 100 && document.querySelector('[data-testid="panorama-hover-card"]')) return true;
    }
    return false;
  }, aim);
  assert.equal(previewDuringMove, false, 'a passing pointer should keep the map clear');
  await page.mouse.move(aim.x, aim.y);
  const hover = id('panorama-hover-card').filter({ hasText: 'MES' });
  await hover.waitFor();
  // The two buttons are siblings. Crossing the gap to Chat must not open
  // details, move the team, or send anything until the user presses Send.
  const chatAction = id('panorama-hover-chat');
  const chatBox = await chatAction.boundingBox();
  await page.mouse.move(chatBox.x + chatBox.width / 2, chatBox.y + chatBox.height / 2, { steps: 22 });
  await page.mouse.down();
  await page.mouse.up();
  const chat = id('studio-chat-rail');
  await chat.waitFor();
  await id('chat-header-title').filter({ hasText: 'MES-Lead' }).waitFor();
  assert.equal(await id('panorama-dept-drawer').count(), 0);
  const composer = chat.locator('textarea:visible').last();
  await composer.fill('Check the inspection result');
  for (const key of ['classic', 'light']) {
    await id('studio-theme-menu').click();
    await id('studio-theme-' + key).click();
    assert.equal(await composer.inputValue(), 'Check the inspection result');
  }
  assert.deepEqual(await page.evaluate(() => window.studioSends), []);
  await id('desktop-composer-send').click();
  await page.waitForFunction(() => window.studioSends.length > 0);
  const sends = await page.evaluate(() => window.studioSends);
  assert.equal(sends.length, 1);
  assert.equal(sends[0].alias, 'MES-Lead');
  assert.equal(sends[0].network_id, 'net-sweep');
  assert.equal(sends[0].task, 'Check the inspection result');
  await id('studio-chat-back').click();
  await chat.waitFor({ state: 'hidden' });
  await stage.filter({ hasText: '100%' }).waitFor();
  await page.mouse.move(aim.x, aim.y);
  await hover.waitFor();
  const action = await id('panorama-hover-action').boundingBox();
  await page.mouse.move(action.x + action.width / 2, action.y + action.height / 2, { steps: 22 });
  assert(await hover.isVisible(), 'the same team must remain under the pointer');
  await page.mouse.down();
  await page.mouse.up();
  await id('panorama-subteam-line').waitFor();
  await id('studio-appearance').click();
  assert.equal(await surface(), 'rgb(20, 18, 16)');
  assert(await id('panorama-subteam-line').isVisible(), 'keep the selected team open when switching');
  await hover.waitFor({ state: 'hidden' });
  await page.keyboard.press('Escape');
  await id('panorama-dept-drawer').waitFor({ state: 'hidden' });
  await stage.filter({ hasText: '100%' }).waitFor();
  await page.mouse.move(aim.x, aim.y);
  await hover.waitFor();
  await page.mouse.move(10, 15);
  await hover.waitFor({ state: 'hidden' });
  await id('studio-working-n1').waitFor();
  // A short desktop window should still show the summary and live work together.
  const summaryBox = await id('studio-hud-ledger').boundingBox();
  const work = await id('studio-working-now').boundingBox();
  assert(summaryBox.y >= 0 && summaryBox.y + summaryBox.height <= work.y);
  assert(work.y + work.height <= page.viewportSize().height);
  assert.match(await id('studio-hud-pulse').innerText(), /15 (分钟|min)/);
  assert.equal(await id('studio-minute-trend').count(), 0, 'do not draw a trend on an empty feed');
  assert.match(await id('studio-working-now').innerText(), /Verify status display/);
  assert.doesNotMatch(await id('studio-working-now').innerText(), /Previous task/);
  await page.evaluate(() => { window.showUnassigned = true; });
  await id('studio-refresh').click();
  await id('studio-working-solo').click();
  await stage.filter({ hasText: '165%' }).waitFor();
  assert.match(await stage.innerText(), /员工|People/);
  assert.match(await id('panorama-located-employee').innerText(), /Shift-cover/);
  await id('panorama-located-employee').getByTestId('studio-portrait').locator('img').evaluate(img => img.decode());
  assert.match(await id('studio-inspector-drawer').innerText(), /未分组|Ungrouped/);
  assert.match(await id('studio-inspector-current').innerText(), /尚未同步任务内容|Task details not reported/);
  assert.equal(await id('panorama-dept-drawer').count(), 0);
  await id('studio-inspector-back').click();
  await id('panorama-fit').click();
  await id('panorama-located-employee').waitFor({ state: 'detached' });
  await page.evaluate(() => { window.showUnassigned = false; });
  await id('studio-refresh').click();
  await id('studio-working-solo').waitFor({ state: 'detached' });
  await page.setViewportSize({ width: 1600, height: 870 });
  const reportName = 'W'.repeat(43) + '-review.pdf';
  await publish({ to_node_id: 'n4', to_name: 'MES-Check', status: 'replied', reply_preview: 'Report ready', deliverables: [{ kind: 'file', label: reportName }] }, 'delivery');
  await page.evaluate(() => {
    const before = new Date(Date.now() - 90000).toISOString();
    window.liveTransfers.push({
      ...window.liveTransfers[0], task_id: 'earlier-report', status: 'failed',
      message_preview: 'Check stock', reply_preview: 'Truck delayed', deliverables: [],
      created_at: before, completed_at: before,
    });
  });
  await id('studio-refresh').click();
  await id('studio-event-hub-earlier-report').waitFor();
  const openPair = id('panorama-exchange');
  const endpoints = page.locator('[data-testid="panorama-exchange-0"],[data-testid="panorama-exchange-1"]');
  await openPair.waitFor();
  assert.equal(await openPair.getByTestId('studio-portrait').or(endpoints.getByTestId('studio-portrait')).count(), 2,
    'the map and headline share one pair of portraits');
  await openPair.click();
  const pair = id('panorama-pair-card');
  await pair.waitFor();
  assert.equal(await id('panorama-pair-title').getByTestId('studio-portrait').count(), 2);
  assert.equal(await endpoints.count(), 0, 'the detail replaces the map portraits');
  assert.equal(await openPair.getByTestId('studio-portrait').count(), 0, 'do not repeat the portraits above the selected pair');
  assert.match(await id('panorama-route-forward').getAttribute('aria-label'), /MES-Check → MES-Display/);
  assert.match(await pair.innerText(), /Report ready/);
  assert.doesNotMatch(await pair.innerText(), /Inspect/);
  await id('panorama-record-live').press('Enter');
  assert.match(await id('panorama-record-request').innerText(), /Inspect/);
  const fits = el => el.scrollWidth <= el.clientWidth + 1;
  assert.ok(await id('panorama-record-live').evaluate(fits), 'expanded filename fits inside the record');
  await id('panorama-record-earlier-report').press('Enter');
  assert.match(await id('panorama-record-request').innerText(), /Check stock/);
  assert.match(await id('panorama-route-reverse').getAttribute('aria-label'), /MES-Display → MES-Check.*(中断|Stopped)/);
  assert.doesNotMatch(await id('panorama-record-live').innerText(), /Inspect/);
  assert.equal(await id('panorama-record-request').count(), 1);
  assert.match(await openPair.innerText(), /MES-Display[\s\S]*MES-Check[\s\S]*(回看|History)[\s\S]*Truck delayed/);
  await openPair.click();
  assert.match(await openPair.innerText(), /MES-Check[\s\S]*MES-Display[\s\S]*Report ready/);
  assert.equal(await id('panorama-record-request').count(), 0);
  assert.equal(await id('panorama-pair-latest').count(), 0);
  await id('panorama-record-earlier-report').click();
  await page.evaluate(() => {
    const now = new Date().toISOString();
    window.liveTransfers.unshift({
      ...window.liveTransfers[0], task_id: 'just-in', created_at: now, completed_at: now,
      reply_preview: '420 units confirmed', deliverables: [],
    });
  });
  await id('studio-refresh').click();
  await id('panorama-record-just-in').waitFor();
  assert.match(await id('panorama-exchange-outcome').innerText(), /Truck delayed/, 'a live reply cannot interrupt history');
  await id('panorama-pair-latest').press('Enter');
  assert.ok(await pair.isVisible(), 'returning to the latest result keeps both people in view');
  assert.match(await id('panorama-exchange-outcome').innerText(), /420 units confirmed/);
  assert.match(await id('panorama-route-forward').getAttribute('aria-label'), /MES-Check → MES-Display/);
  assert.equal(await id('panorama-pair-latest').count(), 0);
  await id('panorama-record-earlier-report').click();
  await id('panorama-pair-tab-files').click();
  assert.doesNotMatch(await openPair.innerText(), /回看|History/);
  assert.ok(await id('panorama-pair-files').evaluate(fits), 'the files tab wraps long filenames');
  assert.match(await id('panorama-pair-files').innerText(), /review.pdf[\s\S]*MES-Check → MES-Display/);
  await id('panorama-pair-tab-permissions').click();
  assert.equal(await pair.locator('[data-testid^="panorama-route-"]').count(), 0, 'a historical handoff cannot indicate permission');
  assert.match(await id('panorama-perm-forward').innerText(), /MES-Check → MES-Display[\s\S]*(白名单|allowlist)/i);
  await id('panorama-pair-swap').click();
  assert.match(await id('panorama-perm-forward').innerText(), /MES-Display → MES-Check[\s\S]*(可派单|allowed)/i);
  await id('panorama-pair-tab-files').click();
  assert.match(await id('panorama-pair-files').innerText(), /MES-Check → MES-Display/);
  await id('panorama-pair-close').click();
  await page.evaluate(() => { window.hiddenAccess = true; });
  await openPair.click();
  await id('panorama-pair-tab-permissions').click();
  await id('panorama-perm-fallback').waitFor();
  assert.equal(await id('panorama-perm-forward').count(), 0);
  await page.keyboard.press('Escape');
  await pair.waitFor({ state: 'detached' });
  await page.setViewportSize({ width: 1280, height: 720 });
  // A reply within Line also has a visible route on the overview.
  await publish({ status: 'replied', reply_preview: 'Ready for review' }, 'reply');
  const result = id('panorama-exchange-outcome').filter({ hasText: 'Ready for review' });
  await result.waitFor();
  assert.match(await openPair.innerText(), /MES-UI[\s\S]*MES-Display/);
  const area = await openPair.boundingBox();
  const line = await result.boundingBox();
  assert.ok(line.height > 0 && line.y >= area.y && line.y + line.height <= area.y + area.height + 1,
    'the handoff result stays visible on a short laptop screen');
  await page.evaluate(() => {
    const head = window.liveTransfers[0];
    window.drawerTasks = [{ id: 'display', name: 'Verify status display', seq: 112,
      column: 'doing', agent_owner: { kind: 'node', id: 'n1' } }];
    window.liveTransfers = [head, ...[1, 2].map(i => ({
      ...head, task_id: 'earlier-' + i, completed_at: new Date(Date.now() - 60000 * i).toISOString(),
    }))];
  });
  await id('studio-refresh').click();
  const search = id('studio-top-search');
  await search.fill('MES');
  await id('studio-locate-team-plant').click();
  const teamDetail = id('panorama-dept-drawer');
  await teamDetail.waitFor();
  const mapBox = await id('studio-canvas-zone').boundingBox();
  const teamBox = await teamDetail.boundingBox();
  assert(teamBox.x >= mapBox.x + mapBox.width - 1, 'team detail must not cover the map');
  assert.equal(await id('studio-hud-ledger').isVisible(), false);
  const handoff = id('panorama-handoff-hub-live');
  const task = id('panorama-task-display');
  assert.match((await handoff.innerText()).replace(/\s+/g, ' '), /MES-UI → MES-Display/);
  assert.equal(await handoff.getByTestId('studio-flow-sender').innerText(), 'MES-UI');
  assert.equal(await handoff.getByTestId('studio-flow-recipient').innerText(), 'MES-Display');
  const photos = handoff.getByTestId('studio-portrait').locator('img');
  assert.equal(await photos.count(), 2);
  assert.match(await photos.nth(1).getAttribute('src'), /avatar-12[.]/);
  assert.match(await task.getByTestId('studio-portrait').locator('img').getAttribute('src'), /avatar-12[.]/);
  await task.press('Enter');
  await id('studio-inspector-drawer').waitFor();
  assert.match(await id('studio-inspector-drawer').innerText(), /MES-Display/);
  await id('studio-inspector-back').click();
  await teamDetail.waitFor();
  await id('panorama-handoffs-next').click();
  await id('panorama-handoff-hub-earlier-2').waitFor();
  assert.equal(await id('panorama-handoffs-next').isDisabled(), true);
  await id('panorama-drawer-member-n1').click();
  await id('studio-inspector-drawer').waitFor();
  assert.equal(await teamDetail.isVisible(), false);
  await id('studio-inspector-back').click();
  await teamDetail.waitFor();
  assert.match(await teamDetail.innerText(), /MES/);
  assert.equal(await id('panorama-handoff-hub-earlier-2').isVisible(), true);
  // The selected team must survive resizing across the drawer breakpoint.
  await page.setViewportSize({ width: 1280, height: 580 });
  await page.waitForFunction(() => document.querySelector('[data-testid="studio-screen"]')?.clientHeight <= 580);
  await teamDetail.waitFor();
  const shortMap = await id('studio-canvas-zone').boundingBox();
  assert((await teamDetail.boundingBox()).x >= shortMap.x + shortMap.width - 1, '580px keeps team detail beside the map');
  await page.setViewportSize({ width: 1280, height: 440 });
  await id('studio-tab-map').waitFor();
  await teamDetail.waitFor();
  assert.equal(await id('studio-canvas-zone').getByTestId('panorama-dept-drawer').count(), 1);
  await page.setViewportSize({ width: 1280, height: 720 });
  await id('studio-tab-map').waitFor({ state: 'detached' });
  await teamDetail.waitFor();
  assert.equal(await id('studio-canvas-zone').getByTestId('panorama-dept-drawer').count(), 0);
  await page.evaluate(() => { window.liveTransfers = []; window.drawerTasks = []; });
  await id('panorama-enter-topology').click();
  await id('studio-hud-screens-unauthorized').waitFor();
  await id('studio-zoom-out').click();
  const smaller = await id('studio-zoom-fit').innerText();
  assert(parseInt(smaller, 10) < 100, smaller);
  await id('studio-zoom-in').click();
  assert(parseInt(await id('studio-zoom-fit').innerText(), 10) > parseInt(smaller, 10));
  await id('studio-zoom-fit').click();
  await id('studio-open-group-line').click();
  await id('studio-peer-qa').waitFor();
  assert.equal(await id('studio-peer-line').getAttribute('aria-disabled'), 'true');
  assert.equal(await id('studio-peer-qa').getAttribute('aria-label'), 'QA');
  const nodes = page.locator('[data-testid^="studio-node-label-"]');
  assert.equal(await nodes.count(), 3);
  assert.equal(await id('studio-hub-card').count(), 0);
  assert.equal(await id('studio-progress-pct').count(), 0);
  assert.equal(await id('studio-board-zone').count(), 0);
  async function publish(change, phase) {
    await page.evaluate(change => {
      const now = new Date().toISOString();
      window.liveTransfers = [{
        task_id: 'live', from_node_id: 'n1', from_name: 'MES-Display', to_node_id: 'n2', to_name: 'MES-UI',
        created_at: now, completed_at: change.status === 'replied' ? now : null,
        message_preview: 'Inspect', reply_preview: '', deliverables: [], ...change,
      }];
    }, change);
    await id('studio-refresh').click();
    await id('studio-flow-' + phase).waitFor();
  }
  const record = id('studio-event-hub-live');
  const handoffPhotos = () => record.getByTestId('studio-portrait').locator('img')
    .evaluateAll(images => Promise.all(images.map(async img => { await img.decode(); return img.currentSrc; })));
  await publish({ status: 'created' }, 'task');
  const trend = id('studio-minute-trend');
  await trend.locator('svg').waitFor();
  const samples = (await trend.getAttribute('aria-label')).match(/\d+/g).map(Number);
  assert.equal(samples.length, 15);
  assert.equal(samples.reduce((sum, n) => sum + n, 0), 1);
  assert.equal(await trend.locator('path').count(), 2);
  const checkDirection = async (from, to) => {
    const direction = `${from} → ${to}`;
    assert((await record.innerText()).replace(/\s+/g, ' ').includes(direction));
    assert((await record.getAttribute('aria-label')).startsWith(direction));
    const senderLabel = record.getByTestId('studio-flow-sender');
    const recipientLabel = record.getByTestId('studio-flow-recipient');
    assert.equal(await senderLabel.innerText(), from);
    assert.equal(await recipientLabel.innerText(), to);
    const [a, b] = await record.getByTestId('studio-portrait')
      .evaluateAll(faces => faces.map(face => face.getBoundingClientRect().toJSON()));
    const left = await senderLabel.boundingBox(), right = await recipientLabel.boundingBox();
    assert(left.width && right.width && a.right <= left.x && left.x + left.width <= b.left && b.right <= right.x,
      'each portrait precedes its own name, in the direction of this handoff');
  };
  await checkDirection('MES-Display', 'MES-UI');
  const sent = await handoffPhotos();
  assert.equal(sent.length, 2);
  assert.match(sent[0], /avatar-12[.]/);
  assert.notEqual(sent[0], sent[1]);
  const [sender, recipient] = await record.getByTestId('studio-portrait')
    .evaluateAll(faces => faces.map(face => face.getBoundingClientRect().toJSON()));
  assert(sender.width > 0 && recipient.width > 0 && sender.right <= recipient.left,
    'the sender and recipient should be visible in reading order without overlapping');
  const tip = id('studio-transfer-task').locator('circle').last();
  await tip.waitFor({ state: 'attached' });
  await page.waitForFunction(point => {
    const tip = document.querySelector('[data-testid="studio-transfer-task"] circle:last-child');
    return tip && tip.getAttribute('cx') !== point;
  }, await tip.getAttribute('cx'));
  await tip.waitFor({ state: 'detached' });
  await publish({ status: 'replied', deliverables: [{ kind: 'file', label: 'review.pdf' }] }, 'delivery');
  await checkDirection('MES-UI', 'MES-Display');
  assert.deepEqual(await handoffPhotos(), [sent[1], sent[0]], 'the reply reverses both names and portraits');
  await id('studio-transfer-delivery').waitFor({ state: 'attached' });
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await id('studio-transfer-delivery').waitFor({ state: 'detached' });
  await publish({ status: 'working', task_id: 'next' }, 'seen');
  await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
  assert.equal(await id('studio-transfer-seen').count(), 0);
  const portrait = async container => {
    const photo = id(container).getByTestId('studio-portrait').locator('img').first();
    await photo.waitFor({ state: 'attached' });
    return photo.evaluate(async image => {
      await image.decode();
      return image.currentSrc;
    });
  };
  const workingPhoto = await portrait('studio-working-n1');
  assert.match(workingPhoto, /avatar-12[.]/);
  await id('studio-working-n1').click();
  await id('studio-inspector-drawer').waitFor();
  assert.equal(await portrait('studio-inspector-drawer'), workingPhoto);
  assert.match(await id('studio-inspector-drawer').innerText(), /MES-Display/);
  assert.match(await id('studio-inspector-current').innerText(), /Verify status display/);
  assert.match(await id('studio-inspector-drawer').innerText(), /暂无关联任务卡|No linked task cards/);
  await id('studio-inspector-back').click();
  await page.evaluate(() => {
    window.liveTransfers = ['one', 'two'].map(task_id => ({
      ...window.liveTransfers[0], status: 'delivered', task_id, message_preview: '',
    }));
  });
  await id('studio-refresh').click();
  await id('studio-handoffs-expand').waitFor();
  assert.match(await id('studio-hud-stream').innerText(), /×2/);
  assert.doesNotMatch(await id('studio-hud-stream').innerText(), /delivered/);
  await id('studio-handoffs-expand').click();
  await id('studio-event-hub-one').waitFor();
  await id('studio-event-hub-two').waitFor();
  await id('studio-node-n1').click();
  assert((await id('studio-inspector-drawer').innerText()).includes('MES-Display'));
  await id('studio-records-expand').waitFor();
  assert.match(await id('studio-inspector-drawer').innerText(), /(?:接收|Received) ×2 · MES-Display → MES-UI/);
  await id('studio-records-expand').click();
  await id('studio-record-hub-one').waitFor();
  await id('studio-record-hub-two').waitFor();
  await id('studio-inspector-back').click();
  await id('studio-peer-qa').focus();
  await page.keyboard.press('Enter');
  await id('studio-node-n4').waitFor();
  assert.equal(await id('studio-peer-qa').getAttribute('aria-disabled'), 'true');
  assert.equal(await id('studio-working-n1').count(), 0);
  assert.equal(await nodes.count(), 2);
  assert.equal(await id('studio-hud-screens-unauthorized').count(), 0);
  await id('studio-peer-line').click();
  await id('studio-node-n1').waitFor();
  assert.equal(await id('studio-peer-line').getAttribute('aria-disabled'), 'true');
  assert.deepEqual(await page.evaluate(() => [...new Set(window.teamScopes)]), ['plant']);
  await id('studio-parent-team').click();
  await id('studio-open-group-line').waitFor();
  await id('studio-back-panorama').click();
  await id('studio-panorama-canvas').waitFor();
  assert.equal(await search.inputValue(), 'MES');
  await id('panorama-dept-drawer').waitFor();
  assert.doesNotMatch(await stage.innerText(), /100%/);
  await id('panorama-fit').click();
  await id('studio-hud-ledger').waitFor();
  assert.equal(await teamDetail.count(), 0);
  await search.press('Enter');
  await id('studio-open-group-line').waitFor();
  // Studio is a desktop workspace. Exercise a narrow pane without switching
  // to the phone navigator, which unmounts this screen.
  await id('studio-screen').evaluate(el => { el.style.maxWidth = '390px'; });
  await id('studio-tab-map').waitFor();
  await search.fill('QA');
  await id('studio-clear-search').waitFor();
  assert((await search.boundingBox()).width >= 48, 'search needs space after team breadcrumbs and clear');
  await id('studio-clear-search').click();
  await id('studio-back-panorama').click();
  if (await id('studio-clear-search').isVisible()) await id('studio-clear-search').click();
  await id('panorama-fit').click();
  await stage.filter({ hasText: '100%' }).waitFor();
  const controls = await id('panorama-zoom-controls').boundingBox();
  const zone = await id('studio-canvas-zone').boundingBox();
  assert(controls.y + controls.height <= zone.y + zone.height, 'zoom must fit below compact mode tabs');
  const target = await id('panorama-team-anchor-plant').boundingBox();
  await page.evaluate(() => {
    window.studioTouchClicks = 0;
    document.addEventListener('click', () => window.studioTouchClicks++, { capture: true });
  });
  await page.touchscreen.tap(target.x + target.width / 2, target.y + target.height / 2);
  await id('panorama-subteam-line').waitFor();
  assert.equal(await page.evaluate(() => window.studioTouchClicks), 0, 'one tap should not click the new sheet');
  assert.equal(await id('panorama-focus-pill').isVisible(), false);
  assert.equal(await id('panorama-grade-legend').isVisible(), false);
  await id('panorama-enter-topology').tap();
  await id('studio-open-group-line').waitFor();
  // Go back from a team with a successful external snapshot. A layout
  // effect can hide a whole intermediate DOM commit from screenshots.
  await id('studio-screen').evaluate(el => { el.style.maxWidth = ''; });
  await page.evaluate(() => { window.extraRoster(true); window.availableTeamFeed = true; });
  await id('studio-refresh').click();
  await id('studio-hud-screens-empty').waitFor();
  await page.evaluate(() => {
    window.transientEmployees = new Set();
    const match = '[data-testid^="studio-node-extra-"]';
    const observer = new MutationObserver(entries => {
      for (const entry of entries) for (const el of entry.addedNodes) {
        if (el.nodeType !== Node.ELEMENT_NODE) continue;
        if (el.matches(match)) window.transientEmployees.add(el.dataset.testid);
        for (const node of el.querySelectorAll(match)) window.transientEmployees.add(node.dataset.testid);
      }
    });
    observer.observe(document.body, { childList: true, subtree: true });
    window.stopWatching = () => { observer.disconnect(); return window.transientEmployees.size; };
  });
  await id('studio-back-panorama').click();
  await id('studio-panorama-canvas').waitFor();
  assert.equal(await page.evaluate(() => window.stopWatching()), 0, 'do not build the full network in the outgoing team');
  assert.deepEqual(errors, []);
  console.log('PASS Studio locate, open, child-only members, inspector, sibling, parent, home and keyboard entry');
}

// WEB_DIR=<expo web export> node tests/studio-teams-6518/drive.mjs --fold
// Use touch events and the public navigation instead of forcing a Studio route.
async function checkFoldable() {
  const page = await browser.newPage({ viewport: { width: 772, height: 730 }, locale: TEST_LOCALE,
    hasTouch: true, isMobile: true, userAgent: ANDROID_UA });
  const id = key => page.getByTestId(key);
  const errors = [];
  page.on('pageerror', e => errors.push(e.message));
  page.setDefaultTimeout(8500);
  await seedStudio(page, true);
  await page.goto(web.url + '?safeAreaSim=26,0,16,0');
  await id('nav-rail-studio').tap();
  await id('studio-panorama-canvas').waitFor();
  await page.setViewportSize({ width: 704, height: 568 });
  await id('studio-board-zone').waitFor();
  await page.waitForFunction(() => document.querySelector('[data-testid=studio-hud-zone]')?.clientWidth <= 225);
  const bounds = key => id(key).boundingBox();
  const legend = await bounds('panorama-grade-legend');
  const zoom = await bounds('panorama-zoom-controls');
  assert(legend.x + legend.width < zoom.x && Math.abs(legend.y - zoom.y) < 10, 'foldable footer must fit in one row');
  await id('studio-minute-trend').waitFor();
  assert((await bounds('studio-minute-trend')).width >= 48, 'trend must have room for the full series');
  const row = id('studio-event-hub-fold');
  const sender = await row.getByTestId('studio-flow-sender').boundingBox();
  const time = await row.getByTestId('studio-flow-time').boundingBox();
  assert(time.y >= sender.y + sender.height, 'time must leave the first line for both people');
  await page.setViewportSize({ width: 772, height: 730 });
  await page.waitForFunction(() => document.querySelector('[data-testid=studio-hud-zone]')?.clientWidth > 225);
  const hit = id('panorama-stage-hit');
  const rect = await hit.boundingBox();
  const cdp = await page.context().newCDPSession(page);
  // The second finger may land on top of the first finger's team preview.
  // During the gesture the card must stay transparent to touch, then recover.
  for (const key of ['classic', 'follow']) {
    await id('studio-theme-menu').tap();
    await id('studio-theme-' + key).tap();
    await id('studio-theme-options').waitFor({ state: 'hidden' });
    await page.waitForFunction(value => localStorage.getItem('studio_appearance_v1') === value, key);
  }
  const mes = await id('panorama-team-anchor-plant').boundingBox();
  const first = { x: mes.x + mes.width / 2, y: mes.y + mes.height / 2, id: 1 };
  const touch = (type, ...touchPoints) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints });
  const preview = id('panorama-hover-card');
  await touch('touchStart', first);
  await preview.waitFor();
  const intercepts = () => preview.evaluate(el => {
    const r = el.getBoundingClientRect();
    return el.contains(document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2));
  });
  assert.equal(await intercepts(), false, 'preview intercepted the second finger');
  await touch('touchMove', { ...first, x: first.x + 12 });
  await touch('touchEnd');
  await page.waitForFunction(() => {
    const el = document.querySelector('[data-testid=panorama-hover-card]');
    return el && getComputedStyle(el).pointerEvents !== 'none';
  });
  assert.equal(await intercepts(), true, 'preview should be tappable after gliding');
  // Hide the open preview with a touch on unoccupied space.
  await page.touchscreen.tap(rect.x + 18, rect.y + 66);
  await preview.waitFor({ state: 'detached' });
  const pinch = (type, gap) => cdp.send('Input.dispatchTouchEvent', { type,
    touchPoints: gap ? [-1, 1].map((sign, i) => ({
      x: rect.x + rect.width / 2 + sign * gap, y: rect.y + rect.height / 2, id: i + 1,
    })) : [],
  });
  await pinch('touchStart', 65);
  await pinch('touchMove', 86);
  await pinch('touchMove', 106);
  await pinch('touchEnd', 0);
  const stage = id('panorama-zoom-stage');
  await stage.filter({ hasText: /1[3-8]\d%/ }).waitFor();
  // Some Android browsers suppress the synthetic click after multi-touch.
  // Deliberately rely only on touch here so the regression test is deterministic.
  await id('panorama-fit').evaluate(el => el.addEventListener('click', e => e.stopPropagation(), { capture: true, once: true }));
  await id('panorama-fit').tap();
  await stage.filter({ hasText: '100%' }).waitFor();
  assert.equal(await id('panorama-dept-drawer').count(), 0, 'lifting two fingers is not a tap');
  const plant = await id('panorama-team-anchor-plant').boundingBox();
  await page.touchscreen.tap(plant.x + plant.width / 2, plant.y + plant.height / 2);
  await id('panorama-drawer-chat').tap();
  await id('chat-header-title').filter({ hasText: 'MES-Lead' }).waitFor();
  await id('studio-chat-back').tap();
  await id('panorama-drawer-chat').waitFor();
  // No hover on touch. A named teammate has a separate labelled action,
  // never a button for someone else beside the commander's portrait.
  const search = id('studio-top-search');
  await search.fill('MES-Display');
  await id('studio-results').waitFor();
  await page.touchscreen.tap(84, 400); // dismiss results outside the input
  await id('studio-results').waitFor({ state: 'hidden' });
  await id('panorama-drawer-chat').filter({ hasText: 'MES-Display' }).tap();
  await id('chat-header-title').filter({ hasText: 'MES-Display' }).waitFor();
  await id('studio-chat-back').tap();
  await id('panorama-drawer-chat').filter({ hasText: 'MES-Display' }).waitFor();
  await page.setViewportSize({ width: 390, height: 844 });
  await id('mobile-tab-org').waitFor();
  await page.waitForFunction(() => document.querySelector('[data-testid=studio-top-search]')?.value === 'MES-Display');
  await id('studio-clear-search').waitFor();
  assert((await search.boundingBox()).width >= 48, 'cover search stays usable with a query');
  const folded = await id('panorama-team-anchor-plant').boundingBox();
  await page.touchscreen.tap(folded.x + folded.width / 2, folded.y + folded.height / 2);
  await id('panorama-drawer-chat').filter({ hasText: 'MES-Display' }).waitFor();
  await id('studio-clear-search').tap();
  assert.match(await id('panorama-drawer-chat').getAttribute('aria-label'), /MES-Lead/);
  assert.deepEqual(await page.evaluate(() => window.studioSends), []);
  await id('panorama-enter-topology').tap();
  // Narrow covers use an icon with the same accessible name.
  const selected = id('studio-org-switcher').and(page.getByRole('button', { name: 'MES', exact: true }));
  await selected.waitFor();
  await page.waitForFunction(() => window.teamScopes.includes('plant'));
  // The cover has three tabs. The open workspace shows all three zones
  // simultaneously and must retain the cover selection across remounts.
  for (const [pane, zone] of [['board', 'board'], ['activity', 'hud'], ['map', 'canvas']]) {
    await id('studio-tab-' + pane).tap();
    await id('studio-' + zone + '-zone').waitFor();
    for (const [width, height] of [[772, 730], [365, 814], [700, 726], [830, 774], [930, 783], [390, 844]]) {
      await page.setViewportSize({ width, height });
      await id(width < 700 ? 'mobile-tab-org' : 'nav-rail-studio').waitFor();
      await selected.waitFor();
      await id('studio-' + zone + '-zone').waitFor();
      if (width < 700) {
        await id('studio-tab-' + pane).waitFor();
        for (const part of ['canvas', 'board', 'hud']) {
          if (part !== zone) await id('studio-' + part + '-zone').waitFor({ state: 'hidden' });
        }
      } else {
        for (const part of ['canvas', 'board', 'hud']) await id('studio-' + part + '-zone').waitFor();
        assert.equal(await id('studio-tab-board').count(), 0);
      }
    }
  }
  await id('studio-back-panorama').tap();
  await id('studio-panorama-canvas').waitFor();
  await id('studio-tab-board').tap();
  await id('studio-board-zone').waitFor();
  await page.setViewportSize({ width: 640, height: 753 });
  await id('mobile-tab-org').waitFor();
  await id('studio-board-zone').waitFor();
  await id('mobile-tab-org').tap();
  await id('org-open-studio').tap();
  await id('studio-panorama-canvas').waitFor();
  assert.equal(await selected.count(), 0, 'leaving the room ends the saved selection');
  assert.deepEqual(errors, []);
  console.log('PASS Android viewport: rail, pinch, team and global panes survive folding, narrow Org entry starts fresh');
}
