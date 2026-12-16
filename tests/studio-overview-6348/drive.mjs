// ANet 6348. Measure the actual workspace after navigation, with a synthetic large network.
import assert from 'node:assert/strict';
import { serveExport, initScript, findChromium, TEST_LOCALE } from '../test-layout-sweep/harness.mjs';

const { chromium } = await import(process.env.PLAYWRIGHT_MODULE || 'playwright');
const web = await serveExport(process.env.WEB_DIR);
const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH || findChromium(), headless: true });

try {
  const page = await browser.newPage({ locale: TEST_LOCALE, viewport: { width: 1200, height: 834 } });
  const errors = [];
  page.on('pageerror', e => errors.push(e.message));
  const item = id => page.getByTestId('studio-' + id);
  await page.addInitScript(initScript, { theme: 'light' });
  await page.addInitScript(() => {
    const now = new Date().toISOString();
    const nodes = Array.from({ length: 495 }, (_, i) => ({
      node_id: 'n_' + i, alias: 'Agent ' + i, network_id: 'net-sweep', runtime: 'codex',
      lifecycle_state: i < 6 ? 'running' : 'idle', config_revision: 1, config_snapshot: {},
    }));
    const events = nodes.slice(1, 9).map(n => ({
      task_id: 'event-' + n.node_id, from_name: nodes[0].alias, to_name: n.alias,
      from_node_id: nodes[0].node_id, to_node_id: n.node_id, status: 'working',
      created_at: now, message_preview: 'Review layout', deliverables: [],
    }));
    const requirements = nodes.map((n, i) => ({
      id: 'r' + i, seq: 1000 + i, name: 'Task ' + i, column: i < 20 ? 'doing' : 'done',
      owner: null, agent_owner: { kind: 'node', id: n.node_id }, priority: i % 4 ? 'normal' : 'high',
      assignee: n.alias, start: '', due: '', network_id: 'net-sweep', tags: [], participants: [], archived: false, createdAt: now, updatedAt: now,
    }));
    window.__tasksFixture = { meId: 'studio-user', requirements, projects: [], people: [], capabilities: ['agent_owner', 'projects', 'description', 'tags'] };
    window.__routeOverride = url => {
      if (url.pathname === '/api/nodes') return { ok: true, nodes };
      if (url.pathname === '/api/status') return { ok: true, sessions: [] };
      if (url.pathname === '/api/org/live-flow') return { ok: true, events, edges: [] };
    };
  });
  await page.goto(web.url + '?safeAreaSim=0,0,0,0');
  await page.waitForFunction(() => !!window.__anetLayoutSweep);
  await page.evaluate(() => window.__anetLayoutSweep.setScreen({ name: 'studio' }));
  await item('overview-node-n_0').waitFor();
  await item('req-r0').waitFor();
  await page.evaluate(() => document.fonts.ready);

  const workspace = await item('screen').boundingBox();
  const canvas = await item('canvas-zone').boundingBox();
  const side = await item('hud-zone').boundingBox();
  assert(canvas.width >= workspace.width * 0.6 && side.width <= 384, 'activity must not crowd out the canvas');
  const cards = await page.locator('[data-testid^="studio-req-"]').evaluateAll(els =>
    els.map(el => el.getBoundingClientRect().toJSON()));
  const board = await item('board-zone').boundingBox();
  assert(cards.length >= 6);
  for (const card of cards) {
    assert(card.right <= board.x + board.width && card.bottom <= board.y + board.height, 'all cards fit');
  }

  const surface = await item('screen').evaluate(el => getComputedStyle(el).backgroundColor);
  assert.equal(surface, 'rgb(7, 11, 20)', 'Studio keeps its own dark palette in light mode');
  assert.equal(await item('hud-replay-toggle').count(), 0);
  assert.equal(await item('replay-scrubber').count(), 0);
  await item('top-search').fill('Agent 406');
  await item('found-n_406').click();
  await item('inspector-drawer').waitFor();
  await item('overview-node-n_406').waitFor();
  await item('inspector-back').click();
  await item('next').click();
  await item('req-r0').waitFor({ state: 'detached' });
  await item('board-filter-p0').click();
  await item('req-r0').waitFor();
  assert.equal(await item('req-r1').count(), 0);
  await item('board-filter-done').click();
  await item('req-r20').click();
  await item('overview-node-n_20').click();
  await item('inspector-drawer').waitFor();
  await item('clear-focus').click();
  await item('overview-node-n_0').waitFor();
  await item('full').click();
  await item('zoom-in').waitFor();
  await item('recent').click();
  await item('overview-node-n_0').waitFor();
  await page.setViewportSize({ width: 1024, height: 560 });
  await item('tab-activity').click();
  await item('hud-pulse').waitFor();
  await item('tab-board').click();
  await item('req-r20').waitFor();
  await item('next').click();
  const pageTwo = page.locator('[data-testid^="studio-req-"]');
  const anchor = await pageTwo.last().getAttribute('data-testid');
  await pageTwo.last().click();
  await item('overview').waitFor();
  await item('tab-board').click();
  assert.equal(await pageTwo.last().getAttribute('data-testid'), anchor, 'switching panes must retain the current page');
  await page.setViewportSize({ width: 1200, height: 834 });
  await item('tab-board').waitFor({ state: 'detached' });
  await page.getByTestId(anchor).waitFor();
  assert.deepEqual(errors, []);
  console.log('PASS Studio layout, search, paging, owner focus and short-window tabs');
} finally {
  await browser.close();
  web.close();
}
