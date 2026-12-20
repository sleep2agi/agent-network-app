// Walk the real Studio screen with a synthetic three-level organization and a restricted parent feed.
import assert from 'node:assert/strict';
import { serveExport, initScript, findChromium, TEST_LOCALE } from '../test-layout-sweep/harness.mjs';

const { chromium } = await import(process.env.PLAYWRIGHT_MODULE || 'playwright');
const web = await serveExport(process.env.WEB_DIR);
const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH || findChromium(), headless: true });
try {
  const page = await browser.newPage({ viewport: { width: 1280, height: 720 }, locale: TEST_LOCALE });
  const id = key => page.getByTestId(key);
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  page.setDefaultTimeout(8000);
  await page.addInitScript(initScript, { theme: 'dark' });
  await page.addInitScript(() => {
    const departments = [['org','Factory',null], ['plant','MES','org'], ['line','Line','plant'], ['qa','QA','plant']]
      .map(([id, name, parent_id], sort) => ({ id, name, parent_id, sort, network_id: 'net-sweep' }));
    const nodes = ['plant', 'line', 'line', 'line', 'qa', 'qa'].map((department_id, i) => ({
      node_id: 'n' + i, alias: 'MES-' + ['Lead','Display','UI','Design','Check','Review'][i],
      department_id, runtime: 'codex', network_id: 'net-sweep', lifecycle_state: 'idle',
    }));
    window.__tasksFixture = { meId: 'test', requirements: [], people: [], projects: [], capabilities: [] };
    window.teamScopes = [];
    window.__routeOverride = url => {
      if (url.pathname.startsWith('/api/studio/mes/')) {
        window.teamScopes.push(url.searchParams.get('department_id'));
        return { __status: 403, ok: false };
      }
      if (url.pathname.endsWith('/departments')) return { ok: true, departments, members: [] };
      if (url.pathname.endsWith('/requirements')) return { ok: true, requirements: [] };
      if (url.pathname.includes('/departments/') && url.pathname.endsWith('/nodes')) {
        return { ok: true, nodes: nodes.filter(n => url.pathname.includes('/' + n.department_id + '/')) };
      }
      if (url.pathname === '/api/nodes') return { ok: true, nodes };
      if (url.pathname === '/api/status') return { ok: true, sessions: [] };
      if (url.pathname === '/api/org/live-flow') return { ok: true, events: [], edges: [] };
    };
  });
  await page.goto(web.url + '?safeAreaSim=0,0,0,0');
  await page.waitForFunction(() => !!window.__anetLayoutSweep);
  await page.evaluate(() => window.__anetLayoutSweep.setScreen({ name: 'studio' }));
  await id('studio-panorama-canvas').waitFor();
  const search = id('studio-top-search');
  await search.fill('MES');
  await id('studio-locate-team-plant').click();
  await id('panorama-dept-drawer').waitFor();
  await id('panorama-enter-topology').click();
  await id('studio-hud-screens-unauthorized').waitFor();
  await id('studio-open-group-line').click();
  await id('studio-peer-qa').waitFor();
  const nodes = page.locator('[data-testid^="studio-node-label-"]');
  assert.equal(await nodes.count(), 3);
  assert.equal(await id('studio-hub-card').count(), 0);
  assert.equal(await id('studio-progress-pct').count(), 0);
  assert.equal(await id('studio-board-zone').count(), 0);
  await id('studio-node-n1').click();
  assert((await id('studio-inspector-drawer').innerText()).includes('MES-Display'));
  await id('studio-inspector-back').click();
  await id('studio-peer-qa').click();
  await id('studio-node-n4').waitFor();
  assert.equal(await nodes.count(), 2);
  assert.equal(await id('studio-hud-screens-unauthorized').count(), 0);
  assert.deepEqual(await page.evaluate(() => [...new Set(window.teamScopes)]), ['plant']);
  await id('studio-parent-team').click();
  await id('studio-open-group-line').waitFor();
  await id('studio-back-panorama').click();
  await id('studio-panorama-canvas').waitFor();
  assert.equal(await search.inputValue(), 'MES');
  await search.press('Enter');
  await id('studio-open-group-line').waitFor();
  assert.deepEqual(errors, []);
  console.log('PASS Studio locate, open, child-only members, inspector, sibling, parent, home and keyboard entry');
} finally {
  await browser.close();
  web.close();
}
