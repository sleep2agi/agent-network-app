// ANet 6348. Measure the actual workspace after navigation, with a synthetic large network.
import assert from 'node:assert/strict';
import { serveExport, initScript, findChromium, TEST_LOCALE } from '../test-layout-sweep/harness.mjs';

// Check rendered paths, including transforms and stroke width, against DOM
// bounds. A path hidden behind an opaque portrait still counts as a crossing.
function mapGeometry() {
  const byPrefix = prefix => [...document.querySelectorAll('[data-testid^="studio-' + prefix + '"]')];
  const rect = el => el.getBoundingClientRect();
  const stage = rect(byPrefix('canvas-zone')[0]);
  const nodes = byPrefix('node-n_').filter(el => !el.dataset.testid.endsWith('-pct'));
  const boxes = [...nodes, ...byPrefix('hub-card'), ...byPrefix('overview-node-'),
    ...byPrefix('link-callout-'), ...byPrefix('overview-event-'), ...byPrefix('node-artifact-')].map(el => ({
    name: el.dataset.testid.replace(/^studio-(overview-)?node-/, '').replace('studio-hub-card', 'n_0'), bounds: rect(el),
  }));
  for (const group of byPrefix('group-')) boxes.push({ name: group.dataset.testid, bounds: rect(group.lastElementChild) });
  const outside = boxes.filter(({ bounds: b }) =>
    b.left < stage.left - 0.5 || b.right > stage.right + 0.5 || b.top < stage.top - 0.5 || b.bottom > stage.bottom + 0.5);
  const edges = byPrefix('edge-').concat(byPrefix('spoke-'));
  const hits = [];
  for (const edge of edges) {
    const id = edge.getAttribute('data-testid');
    const [from, to] = id.replace(/^studio-(edge|spoke)-(link|hier)-/, '').split('->');
    const obstacles = boxes.filter(b => b.name !== from && b.name !== to &&
      b.name !== 'artifact-' + from && b.name !== 'artifact-' + to);
    const matrix = edge.getScreenCTM();
    const length = edge.getTotalLength();
    const half = Number(edge.getAttribute('stroke-width')) / 2;
    if (!from || !to || !matrix || !length) throw new Error('Invalid edge ' + id);
    for (let t = 0; t <= length; t += 1.5) {
      const p = edge.getPointAtLength(t).matrixTransform(matrix);
      const hit = obstacles.find(({ bounds: b }) => p.x >= b.left - half && p.x <= b.right + half &&
        p.y >= b.top - half && p.y <= b.bottom + half);
      if (hit) {
        hits.push([id, hit.name]);
        break;
      }
    }
  }
  const bg = byPrefix('canvas-bg')[0];
  const scale = bg ? new DOMMatrix(getComputedStyle(bg.firstElementChild).transform).a : 1;
  const text = [...byPrefix('canvas-zone')[0].querySelectorAll('*')].filter(el =>
    el.offsetWidth > 0 && el.firstChild?.nodeType === 3 && el.textContent.trim().length > 1);
  return { nodes: nodes.length + byPrefix('hub-card').length + byPrefix('overview-node-').length,
    edges: edges.length, groups: byPrefix('group-').length, artifacts: byPrefix('node-artifact-').length, hits,
    minFont: Math.min(...text.map(el => parseFloat(getComputedStyle(el).fontSize) * Math.min(1, scale))),
    outside: outside.map(b => b.name), overflow: document.documentElement.scrollWidth - innerWidth };
}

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
    const count = Number(new URL(location.href).searchParams.get('people')) || 495;
    const groupCount = count === 21 ? 8 : count === 14 ? 6 : 45;
    const departments = Array.from({ length: groupCount }, (_, i) => ({
      id: 'd' + i, name: 'Team ' + i, parent_id: null, sort: i, network_id: 'net-sweep',
    }));
    const nodes = Array.from({ length: count }, (_, i) => ({
      department_id: 'd' + i % groupCount, node_id: 'n_' + i, alias: 'Agent ' + i, network_id: 'net-sweep', runtime: 'codex',
      lifecycle_state: i < 6 ? 'running' : 'idle', config_revision: 1, config_snapshot: {},
    }));
    const pairs = [[0, 1], [0, 2], [1, 3], [2, 4], [3, 5], [3, 6], [6, 7],
      [5, 8], [4, 9], [8, 10], [10, 11], [7, 12], [9, 13], [12, 10]];
    const events = pairs.map(([a, b], i) => ({
      task_id: 'event-' + i, from_name: nodes[a].alias, to_name: nodes[b].alias,
      from_node_id: nodes[a].node_id, to_node_id: nodes[b].node_id, status: 'working',
      created_at: now, message_preview: 'Review layout',
      deliverables: i === 3 ? [{ kind: 'pr', label: '#1234' }] : [],
    }));
    const requirements = nodes.map((n, i) => ({
      id: 'r' + i, seq: 1000 + i, name: 'Task ' + i, column: i < 20 ? 'doing' : 'done',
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
  assert.equal(cards.length, 10);
  assert.equal(new Set(cards.map(x => x.y)).size, 2);
  assert.equal(new Set(cards.map(x => x.x)).size, 5);
  for (const card of cards) {
    assert(card.right <= board.x + board.width && card.bottom <= board.y + board.height, 'all cards fit');
  }

  const surface = await item('screen').evaluate(el => getComputedStyle(el).backgroundColor);
  assert.equal(surface, 'rgb(16, 21, 30)', 'Studio keeps its own dark palette in light mode');
  const rail = await page.getByTestId('desktop-rail').evaluate(el => getComputedStyle(el).backgroundColor);
  assert.equal(rail, 'rgb(21, 28, 39)', 'no light rail against Studio');
  const recent = await page.evaluate(mapGeometry);
  assert.equal(recent.nodes, 7);
  assert(recent.edges > 0);
  assert.deepEqual(recent.hits, []);
  assert.deepEqual(recent.outside, []);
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
  await item('edge-link-n_0->n_1').waitFor({ state: 'attached' });
  const full = await page.evaluate(mapGeometry);
  assert.equal(full.nodes, 495);
  assert.equal(full.edges, 14);
  assert.deepEqual(full.hits, []);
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
  for (const count of [21, 14]) {
    await page.goto(web.url + '?safeAreaSim=0,0,0,0&people=' + count);
    await page.waitForFunction(() => !!window.__anetLayoutSweep);
    await page.evaluate(() => window.__anetLayoutSweep.setScreen({ name: 'studio' }));
    await item('edge-link-n_0->n_1').waitFor({ state: 'attached' });
    await page.evaluate(() => document.fonts.ready);
    for (const [width, height] of [[1200, 834], [1600, 940]]) {
      await page.setViewportSize({ width, height });
      await page.waitForFunction(w => document.querySelector('[data-testid="studio-hud-zone"]').offsetWidth === w,
        width === 1200 ? 329 : 448);
      await page.evaluate(() => new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r))));
      const layout = await page.evaluate(mapGeometry);
      assert.equal(layout.nodes, count);
      assert.equal(layout.groups, count === 21 ? 8 : 6);
      assert.equal(layout.artifacts, 1);
      assert.equal(layout.edges, 14);
      assert.deepEqual(layout.hits, []);
      assert.deepEqual(layout.outside, []);
      assert(layout.minFont >= 11);
      assert.equal(layout.overflow, 0);
      assert.equal(await pageTwo.count(), 10);
      if (width === 1200) {
        await item('link-callout-link-n_0->n_1').click();
        await item('inspector-drawer').waitFor();
        assert((await item('inspector-drawer').innerText()).includes('Agent 1'));
        await item('inspector-back').click();
      }
    }
  }
  assert.deepEqual(errors, []);
  console.log('PASS Studio map geometry (14, 21, 495), inspector, search, paging and short-window tabs');
} finally {
  await browser.close();
  web.close();
}
