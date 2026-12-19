// Drive the exported client with a stub Hub and Tauri bridge. No model or real account.
import assert from 'node:assert/strict';
import { mkdirSync } from 'node:fs';
import { serveExport, initScript, ANDROID_UA } from '../test-layout-sweep/harness.mjs';

const { chromium } = await import(process.env.PLAYWRIGHT_MODULE || 'playwright');
const out = process.env.SHOT_DIR || process.env.OUT || '/tmp/anet/first-use';
mkdirSync(out, { recursive: true });
const web = await serveExport(process.env.WEB_DIR);
const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH, args: ['--no-sandbox'] });

function fixture({ state, theme, freshDesktop }) {
  localStorage.setItem('theme_mode_v1', theme);
  const fx = window.__tips = { state, sends: [], writes: 0, signIns: 0, localStarts: 0 };
  const network_id = 'net-sweep';
  const alias = '创作助手';
  if (freshDesktop) {
    // Fresh desktop workspace. The other runs restore an existing account.
    const original = window.__TAURI_INTERNALS__.invoke;
    window.__TAURI_INTERNALS__.invoke = async (cmd, args) => {
      if (cmd === 'load_active_desktop_profile') return null;
      if (cmd === 'local_hub_status') return JSON.stringify({ state: 'stopped', requiresMigration: false });
      if (cmd === 'start_local_hub') {
        fx.localStarts++;
        const profile = JSON.parse(await original('load_active_desktop_profile'));
        return JSON.stringify({ state: 'running', session: { ...profile, profileId: 'local-workspace' } });
      }
      if (cmd === 'local_daemon_scan') return JSON.stringify({ supported: true, profileExists: true, anetCompatible: true, agentNodeCompatible: true });
      return original(cmd, args);
    };
  }
  const viewer = state === 'viewer';
  const restricted = state === 'restricted';
  const member = restricted || state === 'member';
  window.__routeOverride = (url, body, method) => {
    const status = ['working', 'offline'].includes(fx.state) ? fx.state : 'idle';
    const sessions = ['empty', 'restricted', 'member'].includes(fx.state) ? [] : [
      { alias, status, runtime: 'codex-app-server', node_id: 'n_writer', network_id, updated_at: new Date().toISOString() },
    ];
    const path = url.pathname;
    if (state === 'entry' && path === '/api/auth/login') {
      fx.signIns++;
      return fx.allowLogin ? { ok: true, token: 'fixture-session' } : { __status: 401, ok: false, error: 'invalid credentials' };
    }
    if (path === '/api/auth/me') return { ok: true, user: { username: 'tester', role: 'user' }, current_network: network_id,
      networks: [{ network_id, member_role: viewer ? 'viewer' : member ? 'member' : 'owner', agent_access: restricted ? 'granted' : 'all' }] };
    if (path === '/api/status') return { ok: true, sessions };
    if (path === '/api/nodes') return { ok: true, nodes: sessions };
    if (state === 'hub' && path === '/mcp' && method === 'POST') {
      const action = JSON.parse(body).params?.arguments?.action;
      if (action === 'hub_read') {
        const catalog = { ok: true, network_id, source: 'hub', providers: [] };
        return { result: { content: [{ type: 'text', text: JSON.stringify(catalog) }] } };
      }
      if (action === 'hub_put') fx.writes++;
    }
    if (path === '/api/host-supervisors') return { ok: true, daemons: [] };
    if (path === '/api/requirements' && method === 'POST') fx.writes++;
    if (path === '/api/task' && method === 'POST') {
      const request = JSON.parse(body);
      fx.sends.push(request);
      fx.reply = { task_id: 't_first', from_name: 'tester', to_name: alias, content: request.task,
        result: '收到，这是第一条回复。', status: 'replied', created_at: new Date().toISOString(), meta: request.meta };
      return { ok: true, task_id: 't_first' };
    }
    if (path === '/api/tasks') return { ok: true, tasks: fx.reply ? [fx.reply] : [] };
  };
}

async function run(state, width, height, theme) {
  const phone = width < 720;
  const name = state + '-' + width + '-' + theme;
  const context = await browser.newContext({ viewport: { width, height }, locale: 'zh-CN', colorScheme: theme,
    ...(phone ? { isMobile: true, hasTouch: true, userAgent: ANDROID_UA } : {}) });
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', e => errors.push(e.message));
  page.setDefaultTimeout(9000);
  const el = id => page.getByTestId(id).first();
  const chat = () => el('agent-row-创作助手').click();
  const shot = async (suffix = '') => {
    await page.evaluate(() => document.fonts.ready);
    assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1));
    await page.screenshot({ path: out + '/' + name + suffix + '.png', animations: 'disabled' });
  };
  const sends = () => page.evaluate(() => window.__tips.sends);
  const noStarter = async () => assert.equal(await page.getByTestId('chat-starter-empty').count(), 0);
  try {
    if (state !== 'login') {
      await page.addInitScript({ content: '(' + initScript.toString() + ')(' + JSON.stringify({ theme }) +
        '); (' + fixture.toString() + ')(' + JSON.stringify({ state, theme, freshDesktop: !phone && (state === 'empty' || state === 'entry') }) + ');' });
    }
    await page.goto(web.url + (phone ? '?safeAreaSim=0,0,0,0' : ''));
    if (state === 'entry') {
      const step = async name => {
        await page.locator(`[data-testid="desktop-tour-spot"][data-step="${name}"]`).waitFor();
        await page.waitForFunction(() => {
          const spot = document.querySelector('[data-testid="desktop-tour-spot"]')?.getBoundingClientRect();
          const card = document.querySelector('[data-testid="desktop-tour-card"]')?.getBoundingClientRect();
          return spot && card && card.left >= 0 && card.right <= innerWidth && card.bottom <= innerHeight &&
            (spot.left > card.right || spot.bottom < card.top || spot.top > card.bottom);
        });
      };
      await el('entry-remote').waitFor();
      await shot('-welcome');
      await el('entry-tour-help').click();
      await step('local');
      await page.keyboard.press('ArrowRight');
      await step('team');
      await el('tour-next').click();
      await el('entry-remote').click();
      const addr = page.getByLabel('Hub 地址', { exact: true });
      await addr.fill('https://mock-hub.invalid');
      await addr.press('Enter');
      const user = page.getByLabel('用户名', { exact: true });
      assert(await user.evaluate(node => document.activeElement === node));
      await user.fill('tester');
      await page.getByLabel('密码', { exact: true }).fill('demo-input');
      const top = (await addr.boundingBox()).y;
      await el('login-address-guide').click();
      await el('login-address-examples').waitFor();
      assert(Math.abs((await addr.boundingBox()).y - top) < 2);
      await shot('-help');
      await el('login-address-guide').click();
      await el('entry-tour-help').click();
      await step('address');
      await el('tour-next').click();
      await step('account');
      await el('tour-next').click();
      await step('signin');
      await page.keyboard.press('Escape');
      assert.equal(await addr.inputValue(), 'https://mock-hub.invalid');
      assert.equal(await user.inputValue(), 'tester');
      assert.equal(await page.getByLabel('密码', { exact: true }).inputValue(), 'demo-input');
      await el('login-mode-toggle').click();
      await el('entry-tour-help').click();
      await step('address');
      await el('tour-next').click();
      await step('signup');
      await el('tour-skip').click();
      await el('login-mode-toggle').click();
      await addr.fill('not a url');
      await el('login-submit').click();
      await el('login-error-bad-url').waitFor();
      assert.deepEqual(await page.evaluate(() => [window.__tips.signIns, window.__tips.localStarts]), [0, 0]);
      await addr.fill('https://mock-hub.invalid');
      await page.evaluate(() => { window.__stubFail = true; });
      await el('login-submit').click();
      await el('login-error-unreachable').waitFor();
      await page.evaluate(() => { window.__stubFail = false; });
      await el('login-submit').click();
      await el('login-error-bad-credentials').waitFor();
      await page.evaluate(() => { window.__tips.allowLogin = true; });
      await el('login-submit').click();
      await el('desktop-shell').waitFor();
      await page.locator('[data-testid="desktop-tour-spot"][data-step="agents"]').waitFor();
      assert.equal(await page.evaluate(() => window.__tips.signIns), 2);
      assert.deepEqual(await sends(), []);
    } else if (state === 'login') {
      const guide = el('login-address-guide');
      await guide.click();
      await el('login-address-examples').waitFor();
      await shot();
      await guide.click();
      const url = page.getByLabel('Hub 地址', { exact: true });
      await url.fill('http://localhost:9200');
      await el('login-loopback-hint').waitFor();
      await shot('-loopback');
      await url.fill('http://192.168.1.20:9200');
      await el('login-loopback-hint').waitFor({ state: 'detached' });
      assert.equal(await url.inputValue(), 'http://192.168.1.20:9200');
    } else if (state === 'empty') {
      if (!phone) await page.getByText('创建本地工作区', { exact: true }).click();
      await el('setup-add-agent').waitFor();
      if (!phone) {
        await el('first-message-route').waitFor();
        await el('tour-jump-provider').waitFor();
        await el('tour-jump-keys').waitFor();
        await el('tour-next').click();
        await page.locator('[data-testid="desktop-tour-spot"][data-step="create"]').waitFor();
        await shot('-tour');
        await el('tour-skip').click();
        await page.reload();
        await page.getByText('创建本地工作区', { exact: true }).click();
        await el('setup-add-agent').waitFor();
      }
      assert.equal(await el('desktop-tour').count(), 0);
      assert.equal(await el('desktop-tour-help').count(), phone ? 0 : 1);
      await shot();
      await el('setup-template-entry').click();
      await el('setup-none').waitFor();
      assert.equal(await el('setup-none').getAttribute('role'), 'tab');
      assert.equal(await el('setup-none').getAttribute('aria-selected'), 'true');
      assert.equal(await el('setup-api').getAttribute('aria-selected'), 'false');
      assert.equal(await el('setup-key').count(), 0);
      await el('setup-next').click();
      await el('setup-publish').click();
      await el('setup-next').click();
      await el('setup-title').waitFor();
      assert.equal(await page.evaluate(() => window.__tips.writes), 0);
      for (let i = 0; i < 3; i++) await el('setup-back').click();
      await el('setup-add-agent').click();
      await el(phone ? 'picker-empty' : 'quick-create-close').waitFor();
      await shot('-create');
      if (phone) {
        assert.equal(await el('picker-cli-disclosure-body').count(), 0);
        await el('picker-cli-disclosure-toggle').click();
        await el('picker-cli-disclosure-body').waitFor();
      }
    } else if (state === 'restricted' || state === 'member') {
      if (state === 'restricted') await el('agents-empty-restricted').waitFor();
      await el('setup-refresh-agents').waitFor();
      if (!phone) await el('first-message-route').waitFor();
      assert.equal(await el('setup-add-agent').count(), 0);
      assert.equal(await page.getByLabel('新建节点', { exact: true }).count(), 0);
      await el('setup-template-entry').waitFor();
      if (!phone) {
        assert.equal(await el('desktop-tour').count(), 0);
        await el('desktop-tour-help').click();
        await el('tour-next').click();
        await page.locator('[data-testid="desktop-tour-spot"][data-step="invite"]').waitFor();
        await el('tour-back').click();
        await el('tour-jump-keys').click();
        await el('tour-owner-hint').filter({ hasText: '网络所有者' }).waitFor();
        assert.equal(await page.locator('[data-testid^="tour-open-"]').count(), 0);
        await shot('-keys');
        await el('tour-back').click();
        await el('tour-owner-hint').filter({ hasText: '接入新服务' }).waitFor();
        assert.equal(await page.locator('[data-testid^="tour-open-"]').count(), 0);
        await page.keyboard.press('Escape');
      }
      await shot();
      await page.evaluate(() => { window.__tips.state = 'idle'; });
      await el('setup-refresh-agents').click();
      await el('agent-row-创作助手').waitFor();
      await el('first-message-route').waitFor({ state: 'detached' });
      await chat();
      await el('chat-starter-empty').waitFor();
    } else if (state === 'hub') {
      await chat();
      const input = page.locator('textarea:visible').first();
      await input.fill('不要发送这段草稿');
      await el('desktop-tour-help').click();
      await el('tour-jump-provider').waitFor();
      await shot('-jump');
      await el('tour-jump-provider').click();
      await el('tour-open-providers').waitFor();
      await shot('-provider');
      await el('tour-open-providers').click();
      await el('hub-providers-real').waitFor();
      assert.match(await el('server-nav-hubTokens').innerText(), /密钥库/);
      assert.match(await el('server-nav-hubEnv').innerText(), /密钥授权/);
      await el('desktop-tour-help').click();
      await el('tour-next').click();
      await el('tour-open-tokens').waitFor();
      await shot('-vault');
      await el('tour-open-tokens').click();
      await el('hub-tokens-real').waitFor();
      await el('desktop-tour-help').click();
      await el('tour-next').click();
      await el('tour-next').click();
      await el('tour-open-env').click();
      await el('hub-secrets-pane').waitFor();
      await el('desktop-rail-agents').click();
      await chat();
      assert.equal(await input.inputValue(), '不要发送这段草稿');
      assert.deepEqual(await sends(), []);
      assert.equal(await page.evaluate(() => window.__tips.writes), 0);
    } else if (state === 'viewer') {
      await chat();
      await page.getByText(/账号只能查看对话/).waitFor();
      await shot();
      assert.equal(await el('chat-starter-readonly-send').count() + await el('chat-starter-example-plan').count(), 0);
    } else {
      await chat();
      const example = el('chat-starter-example-write');
      const readonly = el('chat-starter-readonly-send');
      const input = page.locator('textarea:visible').first();
      await example.waitFor();
      if (state === 'working' || state === 'offline') {
        await page.getByText(state === 'working' ? /节点正在忙/ : /节点暂不可用/).first().waitFor();
        assert.equal(await readonly.count(), 0);
        await shot();
        await example.click();
        assert.match(await input.inputValue(), /公众号/);
        assert.equal((await sends()).length, 0);
      } else {
        await readonly.waitFor();
        await shot();
        if (state === 'check') {
          await readonly.click();
        } else {
          await input.fill('保留我的草稿');
          await example.waitFor({ state: 'detached' });
          if (!phone) {
            await el('desktop-tour-help').click();
            await el('tour-next').waitFor();
            await page.keyboard.press('ArrowRight');
            await el('tour-back').click();
            await page.setViewportSize({ width: 912, height: 610 });
            await page.waitForFunction(() => {
              const r = id => document.querySelector('[data-testid="' + id + '"]').getBoundingClientRect();
              const a = r('desktop-tour-card'), b = r('desktop-tour-spot');
              return a.right <= innerWidth && a.bottom <= innerHeight
                && (a.left >= b.right || a.right <= b.left || a.bottom <= b.top || a.top >= b.bottom);
            });
            await shot('-tour');
            const seen = [];
            for (let i = 0; i < 7 && await el('tour-next').isVisible(); i++) {
              const step = await el('desktop-tour-spot').getAttribute('data-step');
              seen.push(step);
              if (step === 'providers' || step === 'tokens') {
                await el('tour-open-' + step).waitFor();
                await shot('-' + step);
              }
              await el('tour-next').click();
            }
            assert.deepEqual(seen.slice(-3), ['tasks', 'providers', 'tokens']);
            await el('desktop-tour').waitFor({ state: 'detached' });
            await page.setViewportSize({ width, height });
            assert.equal((await sends()).length, 0);
          }
          assert.equal(await readonly.count(), 0);
          assert.equal(await input.inputValue(), '保留我的草稿');
          await input.fill('');
          await example.click();
          assert.match(await input.inputValue(), /公众号/);
          assert.equal((await sends()).length, 0);
          await input.fill('改完再发，只需要一段开场白');
          await shot('-draft');
          if (phone) await el('composer-send').click();
          else await page.getByText('发送', { exact: true }).last().click();
        }
        await page.waitForFunction(() => window.__tips.sends.length);
        await el('chat-starter-empty').waitFor({ state: 'detached' });
        const sent = await sends();
        assert.equal(sent.length, 1);
        assert.equal(sent[0].alias, '创作助手');
        assert.equal(sent[0].network_id, 'net-sweep');
        if (state === 'check') assert.match(sent[0].task, /只读验证.*不要修改/);
        else assert.equal(sent[0].task, '改完再发，只需要一段开场白');
        await page.getByText('收到，这是第一条回复。').first().waitFor();
        await noStarter();
        await shot('-reply');
      }
    }
    assert.deepEqual(errors, []);
    console.log('PASS', name);
  } catch (error) {
    await shot('-error');
    console.error(name, error.message.slice(0, 350));
    process.exitCode = 1;
  } finally {
    await context.close();
  }
}

try {
  if (!process.env.CASE || process.env.CASE === 'entry') await run('entry', 960, 650, 'light');
  if (!process.env.CASE || process.env.CASE === 'hub') await run('hub', 1280, 842, 'light');
  for (const state of ['empty', 'ready', 'restricted', 'other']) {
    if (process.env.CASE && process.env.CASE !== state) continue;
    if (state === 'other') {
      await Promise.all([run('login', 375, 812, 'light'), run('check', 390, 844, 'dark')]);
      await run('viewer', 375, 812, 'light');
      await Promise.all([run('offline', 320, 640, 'light'), run('working', 390, 844, 'dark')]);
    } else {
      await Promise.all([run(state, 390, 844, 'light'), run(state === 'restricted' ? 'member' : state, 1240, 786, 'dark')]);
    }
  }
} finally {
  await browser.close();
  web.close();
}
