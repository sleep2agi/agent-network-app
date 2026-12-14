// #6230 Baseline capture on unmodified main@376ce26d4b9d28fc0d3145bd5c31c033d42a8c62
// Captures 2x warm-glow light desktop (1280x900) and phone (390x844) before-change screenshots
// reproducing the exact admin screenshot scenario: `示例-A` requesting `DASHSCOPE_API_KEY`
// while Hub vault holds `HUB_ALI_BAILIAN` (non-similar name, unreachable in baseline UI).
import { mkdirSync } from 'node:fs';
import { serveExport, initScript, findChromium, ANDROID_UA, TEST_LOCALE } from '../test-layout-sweep/harness.mjs';

const { chromium } = await import(process.env.PLAYWRIGHT_MODULE || 'playwright');
const WEB = process.env.WEB_DIR;
if (!WEB) throw new Error('need WEB_DIR');
const OUT = process.env.OUT || process.env.SHOT_DIR || '/tmp/secret-request-card-6230-baseline';
mkdirSync(OUT, { recursive: true });

const web = await serveExport(WEB);
const browser = await chromium.launch({
  headless: true,
  executablePath: process.env.CHROMIUM_PATH || findChromium(),
  args: ['--no-sandbox'],
});

try {
  for (const [tag, width, height, mobile] of [
    ['before-376ce26d-1280-warm-light', 1280, 900, false],
    ['before-376ce26d-390-warm-light', 390, 844, true],
  ]) {
    const ctx = await browser.newContext({
      viewport: { width, height },
      deviceScaleFactor: 2,
      locale: TEST_LOCALE,
      colorScheme: 'light',
      ...(mobile ? { hasTouch: true, userAgent: ANDROID_UA, isMobile: true } : {}),
    });
    const page = await ctx.newPage();
    await page.addInitScript(initScript, { theme: 'light' });
    await page.addInitScript(() => {
      try {
        localStorage.setItem('theme_style_v1', 'warm-glow');
        localStorage.setItem('theme_mode_v1', 'light');
      } catch {}
      const t0 = Date.now() - 120000;
      window.__chatTasksFixture = [{
        task_id: 'task-6230-baseline',
        from_name: 'tester',
        to_name: '示例-A',
        content: '帮我配置一下百炼语音合成能力',
        result: '🔑 请在下方卡片里填写「闻星音色可用的百炼 API Key」，不要把它直接发在聊天里。',
        status: 'replied',
        created_at: new Date(t0).toISOString(),
        completed_at: new Date(t0 + 5000).toISOString(),
        meta_json: JSON.stringify({
          reply_secret_request: {
            node_id: 'n_sweep_a',
            key: 'DASHSCOPE_API_KEY',
            label: '闻星音色可用的百炼 API Key',
            hint: '保险库已有 HUB_ALI_BAILIAN 可授权，或粘贴新的百炼 API Key（仅作说明文本）。',
          },
        }),
      }];
      window.__chatTasksPaged = true;
      window.__routeOverride = (u) => {
        if (u.pathname === '/api/secrets') {
          return {
            ok: true,
            keys: [
              { key: 'HUB_ALI_BAILIAN', description: '阿里百炼通用 API Key（全网共享）', updated_at: new Date(t0).toISOString() },
              { key: 'OPENAI_API_KEY', description: 'OpenAI 生产密钥', updated_at: new Date(t0).toISOString() },
            ],
          };
        }
        return undefined;
      };
    });
    await page.goto(`${web.url}?safeAreaSim=0,0,0,0`);
    await page.waitForFunction(() => !!window.__anetLayoutSweep, null, { timeout: 20000 });
    await page.evaluate(() => window.__anetLayoutSweep.setScreen({ name: 'chat', alias: '示例-A' }));
    await page.getByTestId('chat-secret-DASHSCOPE_API_KEY').waitFor({ timeout: 10000 });
    await page.waitForTimeout(300);
    await page.screenshot({ path: `${OUT}/${tag}.png` });
    console.log(`SHOT ${tag}.png`);
    await ctx.close();
  }
  console.log('BASELINE CAPTURED: 2/2 PNGs');
} finally {
  await browser.close();
  await web.close();
}
