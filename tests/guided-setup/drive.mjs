// Exercise the exported app and real task/provider clients. Only the Tauri bridge is simulated.
import assert from 'node:assert/strict';
import { mkdirSync } from 'node:fs';
import { serveExport, initScript, TEST_LOCALE, ANDROID_UA } from '../test-layout-sweep/harness.mjs';
const { chromium } = await import(process.env.PLAYWRIGHT_MODULE || 'playwright');
const out = process.env.SHOT_DIR || '/tmp/anet/guided-setup';
mkdirSync(out, { recursive: true });
const web = await serveExport(process.env.WEB_DIR);
const browser = await chromium.launch({ headless: true, executablePath: process.env.CHROMIUM_PATH, args: ['--no-sandbox'] });

function fixture() {
  const fx = window.__guide = { setupCalls: [], member: new URLSearchParams(location.search).has('asMember'), create: [], sends: [], saves: [], models: [], requests: [], bad: false,
    lose: false, replaced: false, interrupt: false, empty: true, drafts: 0 };
  const ipc = window.__TAURI_INTERNALS__;
  const invoke = ipc.invoke.bind(ipc);
  ipc.invoke = (cmd, args, ...rest) => {
    if (cmd === 'plugin:http|fetch') {
      const c = args.clientConfig;
      if (fx.hold && c.data && new TextDecoder().decode(new Uint8Array(c.data)).includes('include_guided_setup')) {
        return new Promise(resolve => { fx.resume = () => resolve(invoke(cmd, args, ...rest)); });
      }
      if (c.url.includes('model.example.test')) fx.requests.push({ headers: c.headers, redirects: c.maxRedirections });
    }
    return invoke(cmd, args, ...rest);
  };
  window.__routeOverride = (url, raw, method) => {
    const path = url.pathname;
    if (path === '/api/auth/me') return { user: { role: fx.member ? 'user' : 'admin', username: 'tester' }, current_network: 'net-sweep',
      networks: [{ network_id: 'net-sweep', member_role: fx.member ? 'member' : 'owner' }] };
    if (path === '/api/providers/team/guided-setup' && method === 'POST') {
      const input = JSON.parse(raw);
      fx.setupCalls.push({ network: url.searchParams.get('network_id'), input });
      return { ok: true, network_id: 'net-sweep', provider_id: 'team', revision: 8, model: input.model,
        text: JSON.stringify({ title: '团队模型生成方案', steps: ['选题', '撰写稿件', '排版'] }) };
    }
    const list = fx.empty ? [] : [
      { alias: '创作助手', node_id: fx.replaced ? 'new' : 'writer', network_id: 'net-sweep', runtime: 'codex-app-server', status: 'idle' },
      { alias: '另一网络', node_id: 'away', network_id: 'elsewhere', status: 'idle' },
      { alias: '未连接', node_id: 'off', network_id: 'net-sweep', status: 'offline' },
      { alias: '守护节点', node_id: 'd', network_id: 'net-sweep', status: 'idle', role: 'host_supervisor' },
    ];
    if (path === '/api/status') return { ok: true, sessions: url.searchParams.has('light') ? list.map(r => ({ ...r, node_id: undefined })) : list };
    if (path === '/api/nodes') return { ok: true, nodes: list };
    if (path === '/api/host-supervisors') return { ok: true, daemons: [] };
    if (path === '/api/requirements' && method === 'POST') {
      const req = JSON.parse(raw);
      fx.create.push(req);
      if (fx.lose) { fx.lose = false; return { __status: 503 }; }
      fx.row = { ...req, id: 'req_first', seq: 7, createdAt: new Date().toISOString(),
        checklist: req.checklist.map((s, i) => ({ ...s, id: 'item-' + i })) };
      return { ok: true, requirement: fx.row };
    }
    if (path === '/api/requirements' && method === 'GET') {
      return { ok: true, requirements: fx.row ? [fx.row] : [], capabilities: ['description', 'checklist', 'requirement_seq'] };
    }
    if (path === '/api/requirements/req_first' && method === 'GET') {
      return { ok: true, requirement: fx.row };
    }
    if (path === '/api/task' && method === 'POST') {
      fx.sends.push(JSON.parse(raw));
      return { ok: true, task_id: 'task_first', queued: true };
    }
    if (url.hostname === 'model.example.test') {
      const request = JSON.parse(raw);
      fx.models.push({ path, request });
      if (fx.bad) return { choices: [{ message: { content: 'not-json' } }] };
      const draft = request.messages[0].content.includes('"current":');
      if (draft && fx.interrupt && fx.drafts === 1) { fx.interrupt = false; return { __status: 502 }; }
      const content = draft ? 'draft-result-' + (++fx.drafts) : JSON.stringify({
        title: '本周产品更新', steps: ['确定本期读者与选题', '写一版公众号文章', '拆成 60 秒口播脚本'],
        to: 'untrusted', action: 'send', key: 'ignored',
      });
      return { choices: [{ message: { content } }] };
    }
    if (path === '/mcp' && method === 'POST') {
      const args = JSON.parse(raw).params?.arguments;
      if (args?.action === 'hub_read') {
        const p = { id: 'team', label: '开发团队', protocol: 'openai-chat-completions', baseUrl: 'https://api.deepseek.com/v1',
          enabled: true, revision: 8, models: ['deepseek-flash', 'deepseek-v4-pro'], updated_at: Date.now(), source: 'hub',
          compatible_runtimes: [], credential_present: true, verification: 'verified' };
        const catalog = { ok: true, network_id: 'net-sweep', source: 'hub',
          providers: fx.noProviders ? [] : [p, { ...p, id: 'disabled', enabled: false }, { ...p, id: 'other', label: '市场团队' }] };
        if (!fx.member && !fx.noProviders && args.provider?.include_guided_setup) catalog.guided_setup_provider_ids = ['team'];
        return { result: { content: [{ type: 'text', text: JSON.stringify(catalog) }] } };
      }
      if (args?.action === 'hub_put') {
        const { key, ...input } = args.provider;
        fx.saves.push({ id: args.id, network: args.network_id, credential: key === 'fixture-only-secret', revision: args.revision });
        return { result: { content: [{ type: 'text', text: JSON.stringify({ ok: true, network_id: args.network_id, provider: {
          ...input, revision: 1, updated_at: Date.now(), source: 'hub', credential_present: true, verification: 'not_checked', compatible_runtimes: [],
        } }) }] } };
      }
    }
  };
}

async function run(phone, scenario = 'usual') {
  const viewport = scenario === 'member' || scenario === 'fresh' ? { width: 320, height: 660 } : phone ? { width: 390, height: 844 } : { width: 1280, height: 900 };
  const ctx = await browser.newContext({ viewport, locale: TEST_LOCALE, ...(phone ? { userAgent: ANDROID_UA, isMobile: true, hasTouch: true } : {}) });
  const page = await ctx.newPage();
  page.setDefaultTimeout(6700);
  const errors = [];
  page.on('pageerror', err => errors.push(String(err)));
  // Same mock Hub, with an HTTPS URL so the opt-in shared model action is available.
  await page.addInitScript({ content: '(' + initScript.toString().replace('http://mock-hub.invalid', 'https://mock-hub.invalid')
    + ')(' + JSON.stringify({ theme: phone ? 'light' : 'dark' }) + '); (' + fixture.toString() + ')();' });
  if (!phone || scenario === 'fresh') await page.addInitScript(() => localStorage.setItem('theme_mode_v1', 'dark'));
  const el = id => page.getByTestId('setup-' + id);
  const screenshot = async name => {
    assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), 'No horizontal overflow');
    await page.screenshot({ path: out + '/' + name + '.png', animations: 'disabled' });
  };
  try {
    await page.goto(web.url + '?safeAreaSim=0,0,0,0' + (scenario === 'member' ? '&asMember=1' : ''));
    await page.waitForFunction(() => !!window.__anetLayoutSweep);
    await page.evaluate(phone => window.__anetLayoutSweep.setScreen({ name: phone ? 'picker' : 'quickCreate' }), phone);
    if (scenario === 'fresh') await page.evaluate(() => { window.__guide.noProviders = true; });
    if (scenario === 'slow') await page.evaluate(() => { window.__guide.hold = true; });
    await el('entry').first().click();
    await el('api').waitFor();
    if (scenario === 'fresh') {
      await el('manage-providers').waitFor();
      await el('manage-keys').waitFor();
      assert.equal(await el('savedTab').count(), 0);
      const boundary = await el('next').boundingBox();
      for (const [id, name] of [['providers', 'Provider 管理'], ['keys', '密钥管理']]) {
        const link = el('manage-' + id);
        const rect = await link.boundingBox();
        assert(rect.y >= 0 && rect.height >= 44 && rect.y + rect.height < boundary.y);
        assert((await link.getByText(name, { exact: true }).boundingBox()).height < 26);
        assert(await link.evaluate(node => {
          const { left, top, width, height } = node.getBoundingClientRect();
          return node.contains(document.elementFromPoint(left + width / 2, top + height / 2));
        }));
      }
      await el('minimax').click();
      assert.match(await el('choose-model').innerText(), /MiniMax-M4/);
      assert.equal(await el('base').count(), 0);
      await screenshot('fresh-narrow');
      await el('manage-providers').click();
      await page.getByTestId('hub-providers-real').waitFor();
      // An owner added a provider. The guide should pick it up without relaunching.
      await page.evaluate(() => { window.__guide.noProviders = false; });
      await page.getByTestId('hub-providers-real').getByRole('button', { name: '返回', exact: true }).click();
      await el('savedTab').click();
      await el('choose-saved').waitFor();
      assert.equal(await el('key').count(), 0);
      assert.equal(await page.evaluate(() => window.__guide.setupCalls.length + window.__guide.models.length), 0);
      assert.deepEqual(errors, []);
      console.log('PASS first-run 320px owner, visible shortcuts and newly available Hub provider');
      return;
    }
    if (scenario === 'slow') {
      await page.waitForFunction(() => !!window.__guide.resume);
      await el('minimax').click();
      await el('key').fill('only-a-draft');
      await page.evaluate(() => window.__guide.resume());
      await el('savedTab').waitFor();
      assert.equal(await el('api').getAttribute('aria-selected'), 'true');
      assert.equal(await el('key').inputValue(), 'only-a-draft');
      assert.match(await el('choose-model').innerText(), /MiniMax-M4/);
      assert.equal(await page.evaluate(() => window.__guide.setupCalls.length + window.__guide.models.length), 0);
      assert.deepEqual(errors, []);
      console.log('PASS late provider directory preserves the personal provider and draft');
      return;
    }
    await el('savedTab').waitFor();
    assert.equal(await el(scenario === 'member' ? 'api' : 'savedTab').getAttribute('aria-selected'), 'true');
    if (scenario === 'member') {
      await el('savedTab').click();
      await el('key').waitFor();
      assert.equal(await el('manage-keys').count() + await el('manage-providers').count(), 0);
      const hint = page.getByText(/请联系网络所有者/);
      await hint.waitFor();
      assert((await hint.boundingBox()).y < (await el('key').boundingBox()).y);
      await el('next').click();
      await page.locator('[role=alert]').first().waitFor();
      assert.equal(await page.evaluate(() => window.__guide.setupCalls.length), 0);
      await el('api').click();
      await el('minimax').click();
      await screenshot('narrow-member');
      assert.deepEqual(errors, []);
      console.log('PASS member, older Hub with no shared inference, no administrative actions');
      return;
    }
    if (scenario === 'hub') {
      await el('choose-saved').waitFor();
      assert.equal(await el('key').count(), 0);
      await el('choose-saved').click();
      assert.equal(await el('saved-disabled').count(), 0);
      await el('saved-other').click();
      await el('key').fill('personal-fixture');
      await el('choose-saved').click();
      await el('saved-team').click();
      assert.equal(await el('key').count(), 0);
      await el('choose-model').click();
      await el('model-1').click();
      await screenshot('desktop-saved');
      await el('next').click();
      await el('publish').click();
      assert.equal(await page.evaluate(() => window.__guide.setupCalls.length), 0);
      await el('next').click();
      await el('title').waitFor();
      assert.equal(await el('title').inputValue(), '团队模型生成方案');
      const calls = await page.evaluate(() => window.__guide.setupCalls);
      assert.equal(calls.length, 1);
      assert.equal(calls[0].network, 'net-sweep');
      assert.equal(calls[0].input.model, 'deepseek-v4-pro');
      assert.deepEqual(Object.keys(calls[0].input).sort(), ['goal', 'kind', 'language', 'model', 'revision']);
      assert.deepEqual(errors, []);
      console.log('PASS saved provider selection, explicit generate, only scoped fields forwarded');
      return;
    }
    await el('manage-providers').waitFor();
    if (phone) {
      await el('manage-providers').click();
      await page.getByTestId('hub-providers-real').waitFor();
      await page.getByTestId('hub-providers-real').getByRole('button', { name: '返回', exact: true }).click();
      await el('manage-keys').click();
      await page.getByTestId('hub-tokens-real').waitFor();
      await page.getByTestId('pane-back').last().click();
      await el('savedTab').waitFor();
      await el('savedTab').click();
      await screenshot('phone-saved');
      await el('api').click();
      await el('key').fill('only-here');
      await el('minimax').click();
      assert.equal(await el('key').inputValue(), '');
      assert.match(await el('choose-model').innerText(), /MiniMax-M4/);
      await el('advanced').click();
      assert.equal(await el('base').inputValue(), 'https://api.minimax.cn/anthropic/v1');
      await el('advanced').click();
      await el('more').click();
      await el('dashscope').waitFor();
      await el('more').click();
    } else {
      await el('api').click();
      await screenshot('desktop-providers');
      await el('manage-keys').click();
      await page.getByTestId('hub-tokens-real').waitFor();
      await page.getByTestId('pane-back').last().click();
      await el('manage-providers').click();
      await page.getByTestId('hub-providers-real').getByRole('button', { name: '返回', exact: true }).click();
      await el('savedTab').waitFor();
    }
    if (phone) {
      await screenshot('phone-model');
      await el('skip').click();
      await el('publish').click();
      await screenshot('phone-goal');
      await el('next').click();
      await el('title').fill('本周选题与视频号脚本');
      assert.equal(await page.evaluate(() => window.__guide.create.length), 0);
      await screenshot('phone-review');
      await page.evaluate(() => { window.__guide.lose = true; });
      await el('next').click();
      await page.locator('[role=alert]').first().waitFor();
      await el('next').click();
      await el('open').waitFor();
      const { create, models, sends } = await page.evaluate(() => window.__guide);
      assert.equal(create.length, 2);
      assert.deepEqual(create[0], create[1]);
      assert.equal(create[0].name, '本周选题与视频号脚本');
      assert.equal(create[0].checklist.length, 3);
      assert(create[0].client_id && create[0].network_id === 'net-sweep');
      assert.equal(sends.length + models.length, 0);
      await el('saved-step-2').waitFor();
      assert((await el('saved-step-0').innerText()).includes(create[0].checklist[0].text));
      await screenshot('phone-created');
      await el('checklist').click();
      assert.equal(await el('saved-step-0').count(), 0);
      await el('new').click();
      await page.getByTestId('setup-result').waitFor({ state: 'detached' });
      assert.equal(await el('entry').count(), 0);
    } else {
      await el('api').click();
      await el('custom').click();
      await el('base').fill('https://model.example.test/v1');
      await el('model').fill('my-model');
      const key = el('key');
      await key.fill('fixture-only-secret');
      assert.equal(await key.getAttribute('type'), 'password');
      await el('base').fill('https://model.example.test/custom/v1');
      assert.equal(await key.inputValue(), '');
      await key.fill('fixture-only-secret');
      await el('next').click();
      await el('publish').click();
      await page.evaluate(() => { window.__guide.bad = true; });
      await el('next').click();
      await el('fallback').waitFor();
      await page.evaluate(() => { window.__guide.bad = false; window.__guide.empty = false; });
      await el('next').click();
      await el('title').waitFor();
      assert.equal(await el('title').inputValue(), '本周产品更新');
      assert.equal(await page.evaluate(() => window.__guide.create.length + window.__guide.sends.length), 0);
      await screenshot('desktop-review');
      await el('next').click();
      await el('target-writer').waitFor();
      assert.equal(await el('saved-step-0').count(), 0);
      await el('checklist').click();
      await el('saved-step-2').waitFor();
      assert.equal(await page.locator('[data-testid^="setup-target-"]').count(), 1);
      await page.evaluate(() => { window.__guide.interrupt = true; });
      await el('run').click();
      await el('draft-0').waitFor();
      await page.locator('[role=alert]').first().waitFor();
      await el('run').click();
      await el('draft-2').waitFor();
      await el('save').click();
      assert.equal(await page.evaluate(() => window.__guide.saves.length), 0);
      await el('save').click();
      await el('save').waitFor({ state: 'detached' });
      await el('target-writer').click();
      await page.evaluate(() => { window.__guide.replaced = true; });
      await el('send').click();
      await page.locator('[role=alert]').first().waitFor();
      assert.equal(await page.evaluate(() => window.__guide.sends.length), 0);
      await el('refresh').click();
      await el('target-new').click();
      await el('send').click();
      await el('chat').waitFor();
      const fx = await page.evaluate(() => window.__guide);
      assert.equal(fx.saves.length, 1);
      assert(fx.saves[0].credential && fx.saves[0].revision === 0 && fx.saves[0].network === 'net-sweep');
      assert.equal(fx.models.length, 6);
      assert.equal(fx.requests.length, fx.models.length);
      assert(fx.requests.every(r => r.redirects === 0 && JSON.stringify(r.headers).includes('fixture-only-secret')
        && !JSON.stringify(r.headers).includes('placeholder-token')));
      assert(fx.models.every(m => m.path === '/custom/v1/chat/completions'));
      assert(JSON.stringify(fx.models.at(-1)).includes('draft-result-2'));
      assert.equal(fx.drafts, 3);
      assert.equal(fx.sends.length, 1);
      assert.equal(fx.sends[0].alias, '创作助手');
      assert.equal(fx.sends[0].network_id, 'net-sweep');
      assert(!JSON.stringify([fx.models, fx.create, fx.sends, await page.evaluate(() => ({ ...localStorage }))]).includes('fixture-only-secret'));
      assert(!JSON.stringify(fx.create).includes('untrusted'));
      await page.evaluate(() => {
        Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText: async text => {
          if (!window.__allowCopy) throw new Error('denied');
          window.__copied = text;
        } } });
        document.execCommand = () => false;
      });
      await el('chat').click();
      await el('stay').click();
      await el('draft-2').waitFor();
      await el('close').click();
      await el('leave').waitFor();
      await page.keyboard.press('Escape');
      await el('leave').waitFor({ state: 'detached' });
      await el('open').click();
      await el('copy-leave').click();
      await el('leave').locator('[role=alert]').waitFor();
      assert.equal(await page.getByTestId('req-edit-name').count(), 0);
      await el('stay').click();
      await el('draft-2').waitFor();
      await page.evaluate(() => { window.__allowCopy = true; });
      await el('open').click();
      await el('copy-leave').click();
      await page.getByTestId('req-edit-name').first().waitFor();
      assert.equal(await page.getByTestId('req-edit-name').first().inputValue(), fx.row.name);
      const copy = await page.evaluate(() => window.__copied);
      for (const n of [1, 2, 3]) assert(copy.includes('draft-result-' + n));
      assert(!copy.includes('fixture-only-secret'));
      assert.deepEqual(await page.evaluate(() => [window.__guide.create.length, window.__guide.sends.length]), [1, 1]);
    }
    assert.deepEqual(errors, []);
    console.log('PASS', phone ? 'Phone, template, manual edits, lost receipt and retry' : 'Desktop, model, fallback, draft resume, save, scoped handoff');
  } catch (error) {
    console.error('render errors', errors.slice(0, 2), (await page.locator('body').innerText()).slice(-390));
    await page.screenshot({ path: out + '/failure.png' });
    throw error;
  } finally { await ctx.close(); }
}
try { await run(true); await run(false); await run(false, 'hub'); await run(true, 'member'); await run(true, 'slow'); await run(true, 'fresh'); } finally { await browser.close(); web.close(); }
