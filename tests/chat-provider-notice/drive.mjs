// Exercise the production ChatScreen on an Expo export with a synthetic Hub.
import assert from 'node:assert/strict';
import { mkdirSync } from 'node:fs';
import { serveExport, initScript, findChromium, ANDROID_UA } from '../test-layout-sweep/harness.mjs';
const { chromium } = await import(process.env.PLAYWRIGHT_MODULE || 'playwright');
const { WEB_DIR, OUT, BASELINE } = process.env;
if (OUT) mkdirSync(OUT, { recursive: true });
const web = await serveExport(WEB_DIR);
const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_EXECUTABLE_PATH || findChromium(), headless: true });
const failure = 'opencode 错误: 模型调用失败（provider.internal: personal-team-blocked:spending-limit: gRPC error: You have run out of credits or need a Grok subscription. Add credits at https://grok.com/?_s=usage or upgrade at https://grok.com/supergrok.）';
async function run(width, height, theme, language = 'zh', large = false, partial = false) {
  const phone = width < 750;
  const test = width + '-' + theme + '-' + language + (partial ? '-partial' : '');
  const ctx = await browser.newContext({ viewport: { width, height }, colorScheme: theme, locale: language === 'zh' ? 'zh-CN' : 'en-US',
    ...(phone ? { hasTouch: true, userAgent: ANDROID_UA, deviceScaleFactor: 2 } : {}) });
  const page = await ctx.newPage();
  const errors = [];
  page.on('pageerror', e => errors.push(e.message));
  page.setDefaultTimeout(9200);
  const get = id => page.getByTestId(id);
  const shot = async label => {
    if (OUT) await page.screenshot({ path: OUT + '/' + test + '-' + label + '.png', animations: 'disabled' });
  };
  try {
    await page.addInitScript(initScript, { theme });
    await page.addInitScript(({ language, large }) => {
      localStorage.setItem('anet.language.v1', language);
      if (large) localStorage.setItem('ui_scale_v1', JSON.stringify({ font: 'xlarge' }));
    }, { language, large });
    await page.goto(web.url + '?safeAreaSim=' + (phone ? '44,0,24,0' : '0,0,0,0'));
    await page.waitForFunction(() => !!window.__anetLayoutSweep);
    await page.evaluate(({ failure, language, partial }) => {
      const at = (s) => new Date(Date.now() - s * 1000).toISOString();
      const alias = '示例-A';
      const zh = language === 'zh';
      const task = (id, content, result, status, age) => ({ task_id: id, from_name: 'tester', to_name: alias,
        content, result, status, created_at: at(age), completed_at: at(age - 4) });
      const output = partial ? failure + '\n\n失败前已产出的部分文本：\n已生成的第一段\n\n```ts\nconst reason = "invalid_api_key";\n```' : failure;
      window.__chatTasksPaged = true;
      window.__chatTasksFixture = [
        task('retry', zh ? '继续' : 'Continue', zh ? '好的，我接着整理。' : 'Sure, continuing the draft.', 'replied', 18),
        task('quota', zh ? '把这周的更新整理成一份简报' : 'Summarize the weekly updates.', output, partial ? 'replied' : 'failed', 45),
        task('ok', zh ? '这周做了哪些改进？' : 'What changed this week?', zh ? '手机端可以按团队查看用量了。' : 'Team usage is available on mobile.', 'replied', 80),
      ];
      window.__anetLayoutSweep.setScreen({ name: 'chat', alias });
    }, { failure, language, partial });
    const notice = page.locator('[data-testid^="chat-provider-error-reply-"]');
    await notice.waitFor();
    await page.evaluate(() => document.fonts.ready);
    await notice.scrollIntoViewIfNeeded();
    const bounds = await notice.boundingBox();
    await shot('chat');
    console.log('notice', test, bounds);
    if (BASELINE === '1') return;
    assert.equal(await notice.count(), 1);
    assert.ok(bounds.x >= 0 && bounds.x + bounds.width <= width && bounds.height <= (large ? 164 : 104));
    const toggle = get('chat-provider-error-toggle');
    const details = get('chat-provider-error-details');
    const switchModel = get('chat-provider-error-action');
    const settings = get('chat-provider-error-hub-link');
    assert.match(await notice.innerText(), language === 'zh' ? /Grok 额度不足/ : /Grok limit reached/);
    assert.ok(!(await page.locator('body').innerText()).includes('personal-team-blocked'), 'raw error leaked above notice');
    for (const action of [toggle, switchModel, settings]) {
      const rect = await action.boundingBox();
      assert.ok(rect && rect.height >= 44 && rect.x >= bounds.x && rect.x + rect.width <= bounds.x + bounds.width + 1);
      assert.ok(await action.evaluate(el => el.scrollWidth <= el.clientWidth + 1), 'actions fit');
    }
    if (partial) {
      assert.ok(await page.getByText('已生成的第一段', { exact: true }).isVisible());
      assert.match(await page.locator('body').innerText(), /invalid_api_key/);
    }
    assert.equal(await details.count(), 0);
    await toggle.click();
    await details.waitFor();
    assert.match(await details.innerText(), /personal-team-blocked/);
    assert.equal(await details.getByRole('link').count(), 2);
    if (partial) assert.doesNotMatch(await details.innerText(), /已生成的第一段|invalid_api_key/);
    assert.equal(await toggle.getAttribute('aria-expanded'), 'true');
    await details.scrollIntoViewIfNeeded();
    await shot('details');
    await toggle.click();
    await details.waitFor({ state: 'detached' });
    if (partial) assert.ok(await page.getByText('已生成的第一段', { exact: true }).isVisible());
    await switchModel.click();
    await get('model-palette-close').first().waitFor();
    await get('model-palette-close').first().click();
    await settings.click();
    await get('hub-providers-real').waitFor();
    assert.deepEqual(errors, []);
    console.log('PASS', test, 'details, model picker, provider settings');
  } catch (e) {
    await shot('failure');
    console.log(test, errors.slice(0,2), (await page.locator('body').innerText()).slice(-340));
    throw e;
  } finally { await ctx.close(); }
}
try {
  await run(390, 844, 'light');
  await run(1440, 900, 'dark');
  if (BASELINE !== '1') {
    await run(390, 844, 'dark');
    await run(320, 700, 'light', 'en', true);
    await run(390, 844, 'light', 'zh', false, true);
  }
} finally { await browser.close(); web.close(); }
