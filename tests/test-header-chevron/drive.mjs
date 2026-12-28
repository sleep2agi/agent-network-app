// #6149 — 390px phone chat header cleanup + warm-glow scroll edge + return-focus handoff verification:
//   - No standalone `>` chevron or quota/usage pills crowding the title line
//   - Title column keeps at least 170px at 390px with a call shortcut — 8-char 「主微软审核机器人」 fits unclipped
//   - Only Back and More remain on the phone by default, each >= 44x44 and non-overlapping
//   - warm-glow theme (?glowSim=native) keeps transparent header over continuous warm glow + 10px edge scroll fade
//   - Keyboard two-step handoff (identity / more → ChatInfoPanel → ChatContextPopover → Esc) restores exact trigger
//   - Desktop direct click/activation on valid ChatContextRingButton → ChatContextPopover → Esc restores ring focus
import { mkdirSync } from 'node:fs';
import assert from 'node:assert/strict';
import { serveExport, initScript, findChromium, TEST_LOCALE } from '../test-layout-sweep/harness.mjs';
const { chromium } = await import(process.env.PLAYWRIGHT_MODULE || 'playwright');
const { WEB_DIR, OUT } = process.env;
mkdirSync(OUT, { recursive: true });
const web = await serveExport(WEB_DIR);
const browser = await chromium.launch({ headless: true, executablePath: findChromium() });

const MOBILE_UA = 'Mozilla/5.0 (Linux; Android 14) AppleWebKit/537.36 Chrome/140.0 Mobile Safari/537.36';

async function verifyTwoStepFocusReturn(page, triggerTestId, label) {
  const trigger = page.locator(`[data-testid="${triggerTestId}"]`);
  await trigger.waitFor({ state: 'visible', timeout: 5000 });
  await trigger.focus();
  const focusedBefore = await page.evaluate(() => document.activeElement?.getAttribute('data-testid') ?? null);
  assert.equal(focusedBefore, triggerTestId, `${label}: focus armed on ${triggerTestId}`);

  await page.keyboard.press('Enter');
  await page.locator('[data-testid="chat-info-panel"]').waitFor({ state: 'visible', timeout: 5000 });
  // Let RN-web Modal slide-in animation & focus trap settle if in phone Modal mode.
  await page.waitForTimeout(320);

  const detailsBtn = page.locator('[data-testid="chat-info-context-details"]');
  await detailsBtn.waitFor({ state: 'visible', timeout: 5000 });
  await detailsBtn.focus();
  await page.keyboard.press('Enter');
  await page.locator('[data-testid="chat-context-popover"]').waitFor({ state: 'visible', timeout: 5000 });
  await page.waitForTimeout(320);

  await page.keyboard.press('Escape');
  await page.waitForFunction(() => !document.querySelector('[data-testid="chat-context-popover"]'), null, { timeout: 5000 });
  await page.waitForFunction(
    (expected) => document.activeElement?.getAttribute('data-testid') === expected,
    triggerTestId,
    { timeout: 3000 },
  );
  const focusedAfter = await page.evaluate(() => document.activeElement?.getAttribute('data-testid') ?? null);
  assert.equal(focusedAfter, triggerTestId, `${label}: Esc from ChatContextPopover restores focus to ${triggerTestId}`);
  console.log(`PASS ${label} → activeElement=${focusedAfter}`);
}

try {
  // ── Part A: 390px phone neutral light/dark + two-step keyboard focus return ──
  for (const theme of ['light', 'dark']) {
    const ctx = await browser.newContext({
      viewport: { width: 390, height: 844 },
      colorScheme: theme,
      locale: TEST_LOCALE,
      userAgent: MOBILE_UA,
    });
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
        hasScrollFade: !!document.querySelector('[data-testid="chat-header-scroll-fade"]'),
        header: box('chat-header'),
        back: box('chat-header-back'),
        identity: box('chat-header-identity'),
        titleCol: box('chat-header-title'),
        onlyMe: box('chat-only-me-toggle'),
        call: box('chat-header-call'),
        more: box('chat-header-more'),
      };
    });
    console.log(`phone-neutral-${theme}`, result);
    assert.equal(result.titleLineChildren, 1, 'phone title line has only the node name (no standalone chevron or badges)');
    assert.equal(result.hasHeaderAgyBadge, false, 'no AgyQuotaBadge in 390px phone header');
    assert.equal(result.hasHeaderTokenBadge, false, 'no TokenUsageBadge in 390px phone header');
    assert.equal(result.hasHeaderContextRing, false, 'no empty context ring in 390px phone header');
    assert.equal(result.hasSessionStrip, false, 'no white NodeSessionControl strip under phone chat header');
    assert.equal(result.hasScrollFade, true, 'header bottom scroll fade is present');
    assert.ok(result.titleCol && result.titleCol.w >= 170, `title column has generous width (${result.titleCol?.w})`);
    assert.equal(result.call, null, 'top-right chat-header-call entry is hidden (#6660)');
    assert.equal(result.onlyMe, null, 'no redundant person button on mobile');
    for (const key of ['back', 'more']) {
      const b = result[key];
      assert.ok(b && b.w >= 43.5 && b.h >= 43.5, `${key} touch target >= 44x44 (${b?.w}x${b?.h})`);
    }
    assert.ok(result.back.r <= result.identity.x + 0.5, 'back and identity do not overlap');
    assert.ok(result.identity.r <= result.more.x + 0.5, 'identity and more do not overlap');
    await page.screenshot({ path: `${OUT}/phone-${theme}.png` });

    if (theme === 'light') {
      await verifyTwoStepFocusReturn(page, 'chat-header-identity', 'phone identity → info → context → Esc');
      await verifyTwoStepFocusReturn(page, 'chat-header-more', 'phone more → info → context → Esc');
    }
    await ctx.close();
  }

  // ── Part B: 390px phone 8-char 「主微软审核机器人」 + warm-glow (?glowSim=native) + scrolled message edge ──
  const warmGlowStub = () => {
    localStorage.setItem('theme_style_v1', 'warm-glow');
    const now = Date.now();
    const iso = (m) => new Date(now - m * 60000).toISOString();
    const alias8 = '主微软审核机器人';
    window.__sessionsPatch = (sessions) => {
      if (!sessions.some((s) => s.alias === alias8)) {
        sessions.unshift({
          alias: alias8,
          status: 'working',
          agent: 'antigravity-acp',
          runtime: 'antigravity-acp',
          node_id: 'n_ms_review_8',
          network_id: 'net-sweep',
          hostname: 'host-review',
          task: '核对 6149 顶栏留白与滚边衔接',
          updated_at: iso(0),
          rules_file_capable: true,
          skills_capable: true,
          files_capable: true,
        });
      }
    };
    window.__chatTasksFixture = Array.from({ length: 14 }, (_, idx) => {
      const i = 14 - idx;
      return {
        task_id: `t_warm_${i}`,
        from_name: 'tester',
        to_name: alias8,
        content: `第 ${i} 条核验指令：请确认 390px 手机端暖光主题下滚动消息触碰顶栏底边时无生硬腰斩感。`,
        result: `第 ${i} 条回复摘要：已核对顶栏姓名和通话入口，8 字名称完整展示不截断，顶栏下沿 10px 柔化渐隐层正常生效，无实底白条遮挡暖光背景。`,
        status: 'replied',
        priority: 'normal',
        created_at: iso(40 - idx * 2),
        updated_at: iso(39 - idx * 2),
        completed_at: iso(39 - idx * 2),
      };
    });
  };

  for (const theme of ['light', 'dark']) {
    const ctx = await browser.newContext({
      viewport: { width: 390, height: 844 },
      colorScheme: theme,
      locale: TEST_LOCALE,
      userAgent: MOBILE_UA,
    });
    const page = await ctx.newPage();
    await page.addInitScript(initScript, { theme });
    await page.addInitScript(warmGlowStub);
    await page.goto(`${web.url}?glowSim=native`);
    await page.locator('[data-agent-alias="主微软审核机器人"]').first().click({ timeout: 30000 });
    await page.getByTestId('chat-header-title').waitFor();
    await page.waitForTimeout(400);

    const warmMetrics = await page.evaluate(() => {
      const box = (id) => {
        const el = document.querySelector(`[data-testid="${id}"]`);
        if (!el) return null;
        const r = el.getBoundingClientRect();
        return { x: r.left, y: r.top, w: r.width, h: r.height, r: r.right, b: r.bottom };
      };
      const col = document.querySelector('[data-testid="chat-header-title"]');
      const titleLine = col?.firstElementChild;
      const titleEl = titleLine?.firstElementChild;
      const headerEl = document.querySelector('[data-testid="chat-header"]');
      const fadeEl = document.querySelector('[data-testid="chat-header-scroll-fade"]');
      return {
        titleText: titleEl?.textContent ?? '',
        titleScrollWidth: titleEl?.scrollWidth ?? 0,
        titleClientWidth: titleEl?.clientWidth ?? 0,
        titleClipped: titleEl ? titleEl.scrollWidth > titleEl.clientWidth + 1 : true,
        titleCol: box('chat-header-title'),
        header: box('chat-header'),
        headerBg: headerEl ? getComputedStyle(headerEl).backgroundColor : '',
        fadeRect: fadeEl ? fadeEl.getBoundingClientRect().toJSON() : null,
        hasMobileWindowGlow: !!document.querySelector('[data-testid="mobile-window-glow"]'),
        hasSessionStrip: !!document.querySelector('[data-testid="node-session-control"]'),
        hasHeaderAgyBadge: !!document.querySelector('[data-testid="chat-header-agy-quota"]'),
        hasHeaderTokenBadge: !!document.querySelector('[data-testid="chat-header-token-usage"]'),
        hasHeaderContextRing: !!document.querySelector('[data-testid="chat-header-context-ring"]'),
        back: box('chat-header-back'),
        identity: box('chat-header-identity'),
        onlyMe: box('chat-only-me-toggle'),
        call: box('chat-header-call'),
        more: box('chat-header-more'),
      };
    });
    console.log(`phone-warm-glow-${theme}-scrolled`, warmMetrics);
    assert.equal(warmMetrics.titleText, '主微软审核机器人', '8-char alias rendered');
    assert.equal(warmMetrics.onlyMe, null);
    assert.equal(warmMetrics.titleClipped, false, `8-char alias 「主微软审核机器人」 must NOT clip (scrollWidth=${warmMetrics.titleScrollWidth}, clientWidth=${warmMetrics.titleClientWidth})`);
    assert.ok(warmMetrics.titleCol && warmMetrics.titleCol.w >= 170, `title column >= 170px (${warmMetrics.titleCol?.w})`);
    assert.equal(warmMetrics.hasMobileWindowGlow, true, 'warm-glow MobileWindowGlow layer is active');
    assert.equal(warmMetrics.headerBg, 'rgba(0, 0, 0, 0)', 'warm-glow header is transparent with zero opaque white strip');
    assert.ok(warmMetrics.fadeRect && warmMetrics.fadeRect.height >= 8, `10px scroll-edge fade rendered (${warmMetrics.fadeRect?.height})`);
    assert.equal(warmMetrics.hasSessionStrip, false, 'no white NodeSessionControl strip under warm-glow header');
    assert.equal(warmMetrics.hasHeaderAgyBadge, false, 'no AgyQuotaBadge in warm-glow phone header');
    assert.equal(warmMetrics.hasHeaderTokenBadge, false, 'no TokenUsageBadge in warm-glow phone header');
    assert.equal(warmMetrics.hasHeaderContextRing, false, 'no context ring in warm-glow phone header');
    await page.screenshot({ path: `${OUT}/phone-warm-glow-${theme}-scrolled.png` });
    await ctx.close();
  }

  // ── Part C: 1280×800 desktop focus return (identity / more two-step + direct context ring) ──
  {
    const desktopCtx = await browser.newContext({
      viewport: { width: 1280, height: 800 },
      colorScheme: 'light',
      locale: TEST_LOCALE,
    });
    const page = await desktopCtx.newPage();
    await page.addInitScript(initScript, { theme: 'light' });
    await page.addInitScript(() => {
      window.__sessionsPatch = (sessions) => {
        const a = sessions.find((s) => s.alias === '示例-A');
        if (a) {
          a.runtime = 'opencode-cli';
          a.opencode_usage = {
            observed_at: new Date().toISOString(),
            context_tokens: 64000,
            context_limit: 200000,
            session_input: 52000,
            session_output: 12000,
            session_cache_read: 18000,
            cost_usd: 0.42,
          };
        }
      };
    });
    await page.goto(web.url);
    await page.locator('[data-agent-alias="示例-A"]').first().click({ timeout: 30000 });
    await page.getByTestId('chat-header-title').waitFor();
    const ringBtn = page.locator('[data-testid="chat-header-context-ring"]');
    await ringBtn.waitFor({ state: 'visible', timeout: 8000 });
    const hint = await ringBtn.getAttribute('title');
    assert.equal((await page.getByTestId('chat-header-context-ring-label').textContent())?.trim(), '用量');
    assert(hint?.includes('32%'), `desktop usage tooltip preserves context: ${hint}`);

    // Desktop two-step keyboard focus return: identity → drawer ChatInfoPanel → ChatContextPopover → Esc
    await verifyTwoStepFocusReturn(page, 'chat-header-identity', 'desktop identity → info → context → Esc');
    // Desktop two-step keyboard focus return: more → drawer ChatInfoPanel → ChatContextPopover → Esc
    await verifyTwoStepFocusReturn(page, 'chat-header-more', 'desktop more → info → context → Esc');

    // Desktop direct click on context ring → ChatContextPopover → Esc restores ring focus
    await ringBtn.click();
    await page.locator('[data-testid="chat-context-popover"]').waitFor({ state: 'visible', timeout: 5000 });
    await page.waitForTimeout(320);
    await page.keyboard.press('Escape');
    await page.waitForFunction(() => !document.querySelector('[data-testid="chat-context-popover"]'), null, { timeout: 5000 });
    await page.waitForFunction(
      () => document.activeElement?.getAttribute('data-testid') === 'chat-header-context-ring',
      null,
      { timeout: 3000 },
    );
    const ringAfter = await page.evaluate(() => document.activeElement?.getAttribute('data-testid') ?? null);
    assert.equal(ringAfter, 'chat-header-context-ring', 'desktop direct ring → popover → Esc restores focus to ring');
    console.log(`PASS desktop direct ring → popover → Esc → activeElement=${ringAfter}`);
    await page.screenshot({ path: `${OUT}/desktop-context-ring.png` });
    await desktopCtx.close();
  }
} finally {
  await browser.close();
  web.close();
}
