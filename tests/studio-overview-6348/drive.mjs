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
    ...byPrefix('link-callout-'), ...byPrefix('overview-event-')].map(el => ({
    name: el.dataset.testid.replace(/^studio-(overview-)?node-/, '').replace('studio-hub-card', 'n_0'), bounds: rect(el),
  }));
  // Endpoint text (name + status) and artifact badges are NEVER excluded even for their own from/to endpoints!
  const strictTextBoxes = [...byPrefix('node-label-'), ...byPrefix('node-artifact-')].map(el => ({
    name: el.dataset.testid, bounds: rect(el),
  }));
  for (const group of byPrefix('group-')) boxes.push({ name: group.dataset.testid, bounds: rect(group.lastElementChild) });
  const outside = boxes.filter(({ bounds: b }) =>
    b.left < stage.left - 0.5 || b.right > stage.right + 0.5 || b.top < stage.top - 0.5 || b.bottom > stage.bottom + 0.5);
  const edges = byPrefix('edge-').concat(byPrefix('spoke-'));
  const hits = [];
  const sampledEdges = [];
  const nonMonotonicEdges = [];
  for (const edge of edges) {
    const id = edge.getAttribute('data-testid');
    const [from, to] = id.replace(/^studio-(edge|spoke)-(link|hier)-/, '').split('->');
    const obstacles = [
      ...boxes.filter(b => b.name !== from && b.name !== to),
      ...strictTextBoxes,
    ];
    const matrix = edge.getScreenCTM();
    const length = edge.getTotalLength();
    const half = Number(edge.getAttribute('stroke-width')) / 2;
    if (!from || !to || !matrix || !length) throw new Error('Invalid edge ' + id);
    const dAttr = (edge.getAttribute('d') || '').trim();
    const mCubic = dAttr.match(
      /^M\s*(-?\d+(?:\.\d+)?)\s+(-?\d+(?:\.\d+)?)\s+C\s*(-?\d+(?:\.\d+)?)\s+(-?\d+(?:\.\d+)?),?\s*(-?\d+(?:\.\d+)?)\s+(-?\d+(?:\.\d+)?),?\s*(-?\d+(?:\.\d+)?)\s+(-?\d+(?:\.\d+)?)$/,
    );
    if (!mCubic) {
      nonMonotonicEdges.push([id, 'not-single-C']);
    } else {
      const x1 = Number(mCubic[1]), y1 = Number(mCubic[2]);
      const cx1 = Number(mCubic[3]), cy1 = Number(mCubic[4]);
      const cx2 = Number(mCubic[5]), cy2 = Number(mCubic[6]);
      const x2 = Number(mCubic[7]), y2 = Number(mCubic[8]);
      const mx = (x1 + x2) / 2;
      if (!(x2 > x1 + 4) || Math.abs(cx1 - mx) > 0.35 || Math.abs(cx2 - mx) > 0.35 ||
          Math.abs(cy1 - y1) > 0.35 || Math.abs(cy2 - y2) > 0.35) {
        nonMonotonicEdges.push([id, dAttr]);
      }
    }
    const pts = [];
    for (let t = 0; t <= length; t += 1.5) {
      const p = edge.getPointAtLength(t).matrixTransform(matrix);
      pts.push({ x: p.x, y: p.y });
      const hit = obstacles.find(({ bounds: b }) => p.x >= b.left - half && p.x <= b.right + half &&
        p.y >= b.top - half && p.y <= b.bottom + half);
      if (hit) {
        hits.push([id, hit.name]);
        break;
      }
    }
    sampledEdges.push({ id, from, to, pts });
  }
  // Check pairwise interior edge-edge crossings (excluding only coincidences within 8px of a shared endpoint)
  const edgeCrossings = [];
  const segHit = (a1, a2, b1, b2) => {
    const rX = a2.x - a1.x, rY = a2.y - a1.y, sX = b2.x - b1.x, sY = b2.y - b1.y;
    const denom = rX * sY - rY * sX;
    if (Math.abs(denom) < 1e-6) return null;
    const qpX = b1.x - a1.x, qpY = b1.y - a1.y;
    const t = (qpX * sY - qpY * sX) / denom;
    const u = (qpX * rY - qpY * rX) / denom;
    if (t >= 0 && t <= 1 && u >= 0 && u <= 1) return { x: a1.x + t * rX, y: a1.y + t * rY };
    return null;
  };
  for (let i = 0; i < sampledEdges.length; i++) {
    const ea = sampledEdges[i];
    if (ea.pts.length < 2) continue;
    const aStart = ea.pts[0], aEnd = ea.pts[ea.pts.length - 1];
    for (let j = i + 1; j < sampledEdges.length; j++) {
      const eb = sampledEdges[j];
      if (eb.pts.length < 2) continue;
      const bStart = eb.pts[0], bEnd = eb.pts[eb.pts.length - 1];
      const shared = [];
      if (ea.from === eb.from) shared.push(aStart, bStart);
      if (ea.from === eb.to) shared.push(aStart, bEnd);
      if (ea.to === eb.from) shared.push(aEnd, bStart);
      if (ea.to === eb.to) shared.push(aEnd, bEnd);
      let crossed = false;
      for (let p = 0; p < ea.pts.length - 1 && !crossed; p += 2) {
        const a1 = ea.pts[p], a2 = ea.pts[Math.min(ea.pts.length - 1, p + 2)];
        for (let q = 0; q < eb.pts.length - 1; q += 2) {
          const b1 = eb.pts[q], b2 = eb.pts[Math.min(eb.pts.length - 1, q + 2)];
          const hit = segHit(a1, a2, b1, b2);
          if (hit && !shared.some(sp => Math.hypot(hit.x - sp.x, hit.y - sp.y) <= 8)) {
            edgeCrossings.push([ea.id, eb.id, Math.round(hit.x), Math.round(hit.y)]);
            crossed = true;
            break;
          }
        }
      }
    }
  }
  const bg = byPrefix('canvas-bg')[0];
  const scale = bg ? new DOMMatrix(getComputedStyle(bg.firstElementChild).transform).a : 1;
  const text = [...byPrefix('canvas-zone')[0].querySelectorAll('*')].filter(el =>
    el.offsetWidth > 0 && el.firstChild?.nodeType === 3 && el.textContent.trim().length > 1);
  return { nodes: nodes.length + byPrefix('hub-card').length + byPrefix('overview-node-').length,
    edges: edges.length, groups: byPrefix('group-').length, artifacts: byPrefix('node-artifact-').length, hits,
    edgeCrossings, nonMonotonicEdges,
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
  // Don't install the desktop shell or touch storage inside sandboxed frames.
  await page.addInitScript({ content: `if (window === window.top) (${initScript})({ theme: 'light' });` });
  await page.addInitScript(() => {
    if (window !== window.top) return;
    localStorage.setItem('theme_style_v1', 'warm-glow');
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
    if (count === 14) departments[0].name = 'MES';
    window.__screens = { revision: 1, denied: false };
    window.__routeOverride = url => {
      if (url.pathname.startsWith('/api/studio/mes/')) {
        if (url.searchParams.get('network_id') !== 'net-sweep' || url.searchParams.get('department_id') !== 'd0') return null;
        const { revision, denied } = window.__screens;
        if (url.pathname.endsWith('/snapshot')) return { title: 'MES' };
        if (url.pathname.endsWith('/pages')) return denied ? { __status: 403 } : { pages: [{ id: 'line' }, { id: 'stock' }] };
        if (url.pathname.endsWith('/now')) return { display: ['line', 'stock'].map(id => ({
          id, page_at: '/api/studio/mes/page-at?screen=' + id + '&v=' + revision,
        })) };
        if (url.pathname.endsWith('/events') && url.searchParams.get('mode') === 'live' && url.searchParams.get('format') === 'json') return { events: [] };
        return null;
      }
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
  // #6414: All-network default lands on Panorama with one-click fallback to Classic view.
  await page.getByTestId('studio-panorama-canvas').waitFor();
  await item('refresh-status').waitFor();
  assert(await item('call-launcher').isVisible());
  assert.doesNotMatch(await item('topbar').innerText(), /\d+\s*(ms|毫秒)/);
  assert.match(await item('refresh').getAttribute('title'), /\d+\s*(ms|毫秒)/);
  await item('board-rows').waitFor();
  const firstPage = page.locator('[data-testid^="studio-req-"]');
  assert.equal(await firstPage.count(), 3);
  const preview = await firstPage.evaluateAll(els => els.map(el => el.getBoundingClientRect().toJSON()));
  assert.equal(new Set(preview.map(card => card.y)).size, 1);
  assert(preview.every(card => card.width >= 246 && card.height >= 80 && card.bottom <= page.viewportSize().height));
  // The reading rail shows the roster and activity directly, without a summary toggle.
  assert(await item('hud-ledger').isVisible());
  assert(await item('hud-pulse').isVisible());
  assert.equal(await item('summary-toggle').count(), 0);
  assert.equal(await item('summary-details').count(), 0);
  assert.equal(await item('board-zone').getByTestId('studio-progress-pct').count(), 1);
  const heightBefore = (await item('canvas-zone').boundingBox()).height;
  await item('board-filter-doing').click();
  assert.match(await item('board-filter-doing').innerText(), /20/);
  await item('req-r0').click();
  assert.match(await item('board-detail').innerText(), /Task 0/);
  assert(await item('board-locate').isVisible());
  await item('board-close').click();
  await item('board-detail').waitFor({ state: 'detached' });
  assert.equal((await item('canvas-zone').boundingBox()).height, heightBefore);
  await item('board-filter-all').click();
  await item('next').click();
  const firstOnSecond = await firstPage.first().getAttribute('data-testid');
  await item('board-rows').click();
  assert.equal(await firstPage.count(), 10);
  await page.getByTestId(firstOnSecond).waitFor();
  await item('board-rows').click();
  assert.equal(await firstPage.first().getAttribute('data-testid'), firstOnSecond);
  await item('previous').click();
  await item('view-classic').click();
  assert.equal(await item('board-rows').count(), 0);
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

  const surface = () => item('screen').evaluate(el => getComputedStyle(el).backgroundColor);
  const rail = () => page.getByTestId('desktop-rail').evaluate(el => getComputedStyle(el).backgroundColor);
  assert.equal(await surface(), 'rgb(250, 246, 240)');
  assert.equal(await rail(), 'rgb(243, 236, 226)');
  await item('appearance').click();
  assert.equal(await surface(), 'rgb(20, 18, 16)');
  assert.equal(await rail(), 'rgb(16, 14, 12)');
  await item('appearance').click();
  assert.equal(await surface(), 'rgb(250, 246, 240)');
  assert.equal(await rail(), 'rgb(243, 236, 226)');
  const recent = await page.evaluate(mapGeometry);
  assert.equal(recent.nodes, 7);
  assert(recent.edges > 0);
  assert.deepEqual(recent.hits, []);
  assert.deepEqual(recent.edgeCrossings, []);
  assert.deepEqual(recent.nonMonotonicEdges, []);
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
  // An unfolded device now uses the docked layout. A phone-height workspace still has tabs.
  await page.setViewportSize({ width: 1024, height: 560 });
  await item('hud-zone').waitFor();
  assert.equal(await item('tab-board').count(), 0);
  await page.setViewportSize({ width: 1024, height: 458 });
  await item('tab-activity').click();
  await item('hud-pulse').waitFor();
  await item('tab-board').click();
  await item('req-r20').waitFor();
  await item('next').click();
  const pageTwo = page.locator('[data-testid^="studio-req-"]');
  await page.waitForFunction(() => document.querySelectorAll('[data-testid^="studio-req-"]').length === 10);
  const compactCards = await pageTwo.evaluateAll(els => els.map(el => el.getBoundingClientRect().toJSON()));
  assert.equal(new Set(compactCards.map(card => card.y)).size, 2);
  assert.equal(new Set(compactCards.map(card => card.x)).size, 5);
  assert(compactCards.every(card => card.height >= 128 && card.bottom <= 458 && card.right <= 1024));
  const anchor = await pageTwo.last().getAttribute('data-testid');
  const border = () => page.getByTestId(anchor).evaluate(el => getComputedStyle(el).borderTopColor);
  const before = await border();
  await pageTwo.last().click();
  await item('overview').waitFor();
  await item('tab-board').click();
  assert.equal(await pageTwo.last().getAttribute('data-testid'), anchor, 'switching panes must retain the current page');
  const selected = await border();
  assert.notEqual(selected, before, 'selected task remains highlighted after tab switch');
  await page.setViewportSize({ width: 1200, height: 834 });
  await item('tab-board').waitFor({ state: 'detached' });
  await page.getByTestId(anchor).waitFor();
  assert.equal(await border(), selected);
  for (const count of [21, 14]) {
    await page.goto(web.url + '?safeAreaSim=0,0,0,0&people=' + count);
    await page.waitForFunction(() => !!window.__anetLayoutSweep);
    await page.evaluate(() => window.__anetLayoutSweep.setScreen({ name: 'studio' }));
    await page.getByTestId('studio-panorama-canvas').waitFor();
    await item('view-classic').click();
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
      assert(layout.edges >= 2 && layout.edges <= 14, `expected 2..14 primary forward edges, got ${layout.edges}`);
      assert.deepEqual(layout.hits, []);
      assert.deepEqual(layout.edgeCrossings, []);
      assert.deepEqual(layout.nonMonotonicEdges, []);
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
  // Change teams through the desktop entry. The synthetic origin below
  // serves only the sandboxed document, never a real MES or Hub.
  const requested = [];
  await page.route('http://mock-hub.invalid/api/studio/mes/**', async route => {
    const request = route.request();
    requested.push({ authorized: Boolean(request.headers().authorization), url: request.url() });
    await route.fulfill({ contentType: 'text/html', body: '<!doctype html><title>Current screen</title>' });
  });
  const chooseOrg = async id => {
    await item('org-switcher').click();
    await item('org-option-' + id).click();
  };
  const frames = item('hud-screens').locator('iframe');
  await chooseOrg('d0');
  await item('hud-screen-stock').waitFor();
  assert.equal(await frames.count(), 2);
  await chooseOrg('d1');
  await item('hud-screens').waitFor({ state: 'detached' });
  await item('hud-ledger').waitFor();
  assert.equal(await page.locator('iframe').count(), 0);
  await chooseOrg('d0');
  await item('hud-screen-line').click();
  await item('preview-page-stock').click();
  const stage = item('preview-stage');
  const waitForStock = async version => page.waitForFunction(v => {
    const frame = document.querySelector('[data-testid="studio-preview-stage"] iframe');
    return frame?.src.endsWith('screen=stock&v=' + v);
  }, version);
  await waitForStock(1);
  const modal = item('screen-preview-modal');
  assert.equal(await modal.evaluate(el => getComputedStyle(el).backgroundColor), 'rgb(250, 246, 240)');
  assert((await stage.boundingBox()).height > (await modal.boundingBox()).height * 0.70);
  // Drive the refresh handler without changing the current screen.
  const refresh = async next => {
    await page.waitForFunction(() => document.querySelector('[data-testid="studio-refresh"]')?.getAttribute('aria-disabled') !== 'true');
    await page.evaluate(state => {
      Object.assign(window.__screens, state);
      document.querySelector('[data-testid="studio-refresh"]').click();
    }, next);
  };
  await refresh({ revision: 2 });
  await waitForStock(2);
  await refresh({ revision: 3 });
  await waitForStock(3);
  await item('preview-live-badge').waitFor();
  await refresh({ denied: true });
  await item('preview-retry-btn').waitFor();
  await item('hud-screens-unauthorized').waitFor({ state: 'attached' });
  assert.equal(await item('preview-live-badge').count(), 0);
  assert.equal(await item('refresh-status').count(), 0);
  assert.doesNotMatch(await item('refresh').getAttribute('title'), /\d+\s*(ms|毫秒)/);
  assert.equal(await page.locator('iframe').count(), 0);
  await page.evaluate(() => { window.__screens.denied = false; });
  await item('preview-retry-btn').click();
  await waitForStock(3);
  await item('screen-preview-modal-close').click();
  assert(requested.length >= 3 && requested.every(r => !r.authorized && !r.url.includes('token')));

  // Versioned screen directory and protected HTML served by the host. No
  // bearer header, session or raw Hub URL belongs in either sandbox.
  await page.evaluate(() => {
    const prior = window.__routeOverride;
    window.__routeOverride = url => {
      const current = window.__screens;
      if (url.pathname === '/api/studio/mes/snapshot') return {
        hub_ok: true, commander_id: 'main', groups: [{ name: 'QA' }],
        dev_ledger: { commits: 10, merges: 8, files: { total: 32 } },
        events: [{ id: 'handoff', from_node: 'main', to_node: 'satellite', event_type: 'task.dispatch', title: 'QA review' }],
        nodes: [{ id: 'main', alias: 'Lead', state: 'online' },
          { id: 'satellite', alias: 'Away', state: 'offline', group: 'QA' }],
      };
      if (url.pathname === '/api/studio/mes/pages') return { screens: ['line', 'stock'].map((screen, i) => ({
        screen: screen + '.html', title: screen === 'stock' ? 'Stock overview' : 'Production line', revisions: [{ ts: '2026-12-16 09:30', commit: String(current.revision + i).repeat(40) }],
      })) };
      if (url.pathname === '/api/studio/mes/now') return { display: '2026-12-16 09:31' };
      return prior(url);
    };
    const shell = window.__TAURI_INTERNALS__;
    const invoke = shell.invoke;
    const requests = new Map();
    const parts = new Map();
    shell.invoke = async (cmd, args) => {
      if (cmd === 'plugin:http|fetch_read_body' && parts.has(args.rid)) {
        const bytes = parts.get(args.rid);
        parts.set(args.rid, [1]);
        return bytes;
      }
      const res = await invoke(cmd, args);
      if (cmd === 'plugin:http|fetch' && args.clientConfig.url.includes('/api/studio/mes/page-at?')) {
        requests.set(res, args.clientConfig);
      }
      if (cmd !== 'plugin:http|fetch_send' || !requests.has(args.rid)) return res;
      const config = requests.get(args.rid);
      const url = new URL(config.url);
      if (!new Headers(config.headers).has('authorization') || config.maxRedirections !== 0 ||
          url.origin !== 'http://mock-hub.invalid' || url.searchParams.get('department_id') !== 'd0' ||
          url.searchParams.get('network_id') !== 'net-sweep') return { ...res, status: 403 };
      const screen = url.searchParams.get('screen');
      const { revision, blocked, mismatch } = window.__screens;
      const hash = String(mismatch ? 0 : revision + Number(screen === 'stock.html')).repeat(9);
      const html = '<h1>' + screen + ' ' + revision + '</h1>';
      parts.set(res.rid, [...new TextEncoder().encode(html), 0]);
      return { ...res, status: blocked ? 403 : 200, headers: [['Content-Type', 'text/html'], ['X-Page-Commit', hash]] };
    };
  });
  await refresh({ revision: 4 });
  const protectedScreen = version => page.waitForFunction(v =>
    document.querySelector('[data-testid="studio-preview-stage"] iframe')?.srcdoc.includes('stock.html ' + v), version);
  await page.waitForFunction(() => document.querySelector('[data-testid="studio-hud-screen-stock.html"] iframe')?.srcdoc.includes('stock.html 4'));
  assert(await item('node-satellite').evaluate(el => [...el.querySelectorAll('*')].some(n => getComputedStyle(n).opacity === '0.42')));
  const handoff = item('event-ext-handoff');
  assert.match(await handoff.innerText(), /Lead\s*→\s*Away/);
  assert.equal(await page.locator('[data-testid^="studio-event-hub-"]').count(), 0);
  assert((await item('hub-merge-pulse').innerText()).includes('8'));
  await handoff.click();
  await item('inspector-drawer').waitFor();
  await item('inspector-back').click();
  assert.match(await item('hud-screen-stock.html').innerText(), /Stock overview/);
  await item('hud-screen-stock.html').click();
  await protectedScreen(4);
  await refresh({ revision: 5 });
  await protectedScreen(5);
  await item('preview-live-badge').waitFor();
  assert(await stage.locator('iframe').evaluate(f => !f.hasAttribute('src') &&
    f.sandbox.value === 'allow-scripts' && f.srcdoc.startsWith('<meta http-equiv="Content-Security-Policy"')));
  await refresh({ mismatch: true, revision: 6 });
  await item('preview-unavailable').waitFor();
  assert.equal(await stage.locator('iframe').count(), 0);
  await refresh({ mismatch: false, blocked: true, revision: 7 });
  await item('preview-unauthorized').waitFor();
  await page.waitForFunction(() => !document.querySelector('iframe') &&
    !document.querySelector('[data-testid="studio-preview-live-badge"]'));
  await page.evaluate(() => { window.__screens.blocked = false; });
  await item('preview-retry-btn').click();
  await protectedScreen(7);
  await page.waitForFunction(() => document.querySelectorAll('[data-testid="studio-hud-screens"] iframe').length === 2);
  assert.equal(await page.locator('iframe').count(), 3);
  await item('screen-preview-modal-close').click();
  assert.deepEqual(errors, []);
  console.log('PASS Studio map geometry (14, 21, 495), inspector, search, paging, short-window tabs and live screen refresh');
} finally {
  await browser.close();
  web.close();
}
