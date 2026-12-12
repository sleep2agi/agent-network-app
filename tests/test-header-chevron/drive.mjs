// #6149 — 390px phone chat header cleanup verification:
//   - No standalone `>` chevron or quota/usage pills crowding the title line
//   - Title column gets generous horizontal budget (~190px at 390px)
//   - Back, Only-Me icon switch, and More touch targets are each >= 44x44 and non-overlapping
//   - Tapping the avatar+name identity still opens ChatInfoPanel
import { mkdirSync } from 'node:fs';
import assert from 'node:assert/strict';
import { serveExport, initScript, findChromium, TEST_LOCALE } from '../test-layout-sweep/harness.mjs';
const { chromium } = await import(process.env.PLAYWRIGHT_MODULE || 'playwright');
const { WEB_DIR, OUT } = process.env;
mkdirSync(OUT, { recursive: true });
const web = await serveExport(WEB_DIR);
const browser = await chromium.launch({ headless: true, executablePath: findChromium() });
try {
  for (const theme of ['light', 'dark']) {
    const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, colorScheme: theme, locale: TEST_LOCALE,
      userAgent: 'Mozilla/5.0 (Linux; Android 14) AppleWebKit/537.36 Chrome/140.0 Mobile Safari/537.36' });
    const page = await ctx.newPage();
    await page.addInitScript(initScript, { theme });
    await page.goto(web.url);
    await page.locator('[data-agent-alias="示例-A"]').first().click({ timeout: 30000 });
    await page.getByTestId('chat-header-title').waitFor();
    const result = await page.evaluate(() => {
      const box = (id) => {
        const el = document.querySelector(`[data-testid="${id}"]`);
        if (!el) return null;
        const r = el.getBoundingClientRect();
        return { x: r.left, y: r.top, w: r.width, h: r.height, r: r.right, b: r.bottom };
      };
      const col = document.querySelector('[data-testid="chat-header-title"]');
      const titleLine = col?.firstElementChild;
      return {
        titleLineChildren: titleLine ? titleLine.children.length : -1,
        hasHeaderAgyBadge: !!document.querySelector('[data-testid="chat-header-agy-quota"]'),
        hasHeaderTokenBadge: !!document.querySelector('[data-testid="chat-header-token-usage"]'),
        hasHeaderContextRing: !!document.querySelector('[data-testid="chat-header-context-ring"]'),
        hasSessionStrip: !!document.querySelector('[data-testid="node-session-control"]'),
        header: box('chat-header'),
        back: box('chat-header-back'),
        identity: box('chat-header-identity'),
        titleCol: box('chat-header-title'),
        onlyMe: box('chat-only-me-toggle'),
        more: box('chat-header-more'),
      };
    });
    console.log(theme, result);
    assert.equal(result.titleLineChildren, 1, 'phone title line has only the node name (no standalone chevron or badges)');
    assert.equal(result.hasHeaderAgyBadge, false, 'no AgyQuotaBadge in 390px phone header');
    assert.equal(result.hasHeaderTokenBadge, false, 'no TokenUsageBadge in 390px phone header');
    assert.equal(result.hasHeaderContextRing, false, 'no empty context ring in 390px phone header');
    assert.equal(result.hasSessionStrip, false, 'no white NodeSessionControl strip under phone chat header');
    assert.ok(result.titleCol && result.titleCol.w >= 170, `title column has generous width (${result.titleCol?.w})`);
    for (const key of ['back', 'onlyMe', 'more']) {
      const b = result[key];
      assert.ok(b && b.w >= 43.5 && b.h >= 43.5, `${key} touch target >= 44x44 (${b?.w}x${b?.h})`);
    }
    assert.ok(result.back.r <= result.identity.x + 0.5, 'back and identity do not overlap');
    assert.ok(result.identity.r <= result.onlyMe.x + 0.5, 'identity and onlyMe do not overlap');
    assert.ok(result.onlyMe.r <= result.more.x + 0.5, 'onlyMe and more do not overlap');
    await page.screenshot({ path: `${OUT}/phone-${theme}.png` });

    // Tapping avatar+name identity still opens ChatInfoPanel even without the standalone chevron.
    await page.getByTestId('chat-header-identity').click();
    await page.getByTestId('chat-info-panel').waitFor({ timeout: 5000 });
    await ctx.close();
  }
} finally {
  await browser.close();
  web.close();
}
