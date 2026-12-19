// #6178 PR 2 — Real Chromium verification of ScopedSecretsSection vault catalog refresh,
// retryable failure UI, RBAC 403 distinction, stale-response guard, and secretGrantsCapable=false guidance.
import { mkdirSync, writeFileSync } from 'node:fs';
import { serveExport, initScript, findChromium, TEST_LOCALE } from '../test-layout-sweep/harness.mjs';

const { chromium } = await import(process.env.PLAYWRIGHT_MODULE || 'playwright');
const WEB = process.env.WEB_DIR;
const OUT = process.env.OUT;
if (!WEB || !OUT) throw new Error('WEB_DIR and OUT are required');
mkdirSync(OUT, { recursive: true });

let passed = 0;
let failed = 0;
const report = [];
const pngIndex = [];

function ck(tag, name, ok, detail = '') {
  report.push({ tag, name, ok, detail });
  if (ok) {
    passed++;
    console.log(`PASS [${tag}] ${name}${detail ? ` — ${detail}` : ''}`);
  } else {
    failed++;
    console.error(`FAIL [${tag}] ${name}${detail ? ` — ${detail}` : ''}`);
  }
}

async function shot(page, file, desc) {
  await page.screenshot({ path: `${OUT}/${file}` });
  pngIndex.push({ file, desc });
}

function installVaultFixtures({
  themeMode = 'light',
  secretsMode = 'ok',
  secretGrantsCapable = true,
  externalSecretServer = false,
  initialVaultKeys = ['ANTHROPIC_API_KEY', 'OPENAI_API_KEY'],
  initialNodeKeys = ['EXISTING_NODE_KEY'],
  pending = [],
  groups = {},
  initialGrants = [],
  alias = '通信牛测试',
  nodeId = 'n_cow_test',
}) {
  try {
    localStorage.setItem('theme_mode_v1', themeMode);
    localStorage.setItem('theme_style_v1', 'warm-glow');
    localStorage.setItem('anet.language.v1', 'zh');
  } catch {}

  const nowIso = new Date().toISOString();
  window.__s6178 = {
    secretsMode, // 'ok' | 'error' | 'forbidden' | 'empty' | 'unsupported'
    vaultKeys: [...initialVaultKeys],
    secretGrantsCapable,
    externalSecretServer,
    initialGrants: [...initialGrants],
    vaultReads: 0,
    grantWrites: 0,
    nodeSecretReads: 0,
    vaultReadPlan: null, // optional queue of { keys?, mode? }
  };

  const makeNode = () => ({
    node_id: nodeId,
    alias,
    lifecycle_state: 'running',
    runtime: window.__s6178.externalSecretServer ? 'opencode-v2' : 'codex-app-server',
    version: '2.5.5',
    lifecycle_controllable: false,
    node_secrets_capable: true,
    secrets_hot_capable: true,
    secret_grants_capable: window.__s6178.secretGrantsCapable,
    external_secret_server: window.__s6178.externalSecretServer,
    config_revision: 2,
    config_snapshot: {
      model: 'gpt-5.3-codex',
      role: null,
      external_secret_server: window.__s6178.externalSecretServer,
    },
  });

  const makeSession = () => ({
    alias,
    status: 'idle',
    agent: 'codex',
    runtime: 'codex-app-server',
    node_id: nodeId,
    network_id: 'net-sweep',
    hostname: 'host-cow',
    project_dir: '/work/cow',
    version: '2.5.5',
    model: 'gpt-5.3-codex',
    node_secrets_capable: true,
    secrets_hot_capable: true,
    secret_grants_capable: window.__s6178.secretGrantsCapable,
    updated_at: nowIso,
  });

  window.__routeOverride = (u, bodyText) => {
    const p = u.pathname;
    if (p === '/api/nodes') {
      return { ok: true, nodes: [makeNode()], count: 1 };
    }
    if (p === '/api/status') {
      return { ok: true, sessions: [makeSession()] };
    }
    if (p === '/api/secrets') {
      window.__s6178.vaultReads += 1;
      const step = Array.isArray(window.__s6178.vaultReadPlan) && window.__s6178.vaultReadPlan.length > 0
        ? window.__s6178.vaultReadPlan.shift()
        : null;
      const mode = step?.mode ?? window.__s6178.secretsMode;
      const keys = step?.keys ?? window.__s6178.vaultKeys;
      if (mode === 'error') return { __status: 503, ok: false, error: 'vault_temporarily_unavailable' };
      if (mode === 'forbidden') return { __status: 403, ok: false, error: 'forbidden' };
      if (mode === 'unsupported') return { __status: 404, ok: false, error: 'not_found' };
      if (mode === 'empty') return { ok: true, keys: [] };
      return {
        ok: true,
        keys: keys.map((k) => ({ key: k, description: `synthetic ${k}`, group_name: groups[k] ?? '默认分组' })),
      };
    }
    if (p === '/api/secrets/grants' || p === '/api/secret-grants' || p === '/api/secrets/grants/batch') {
      if (bodyText) {
        window.__s6178.grantWrites += 1;
        return { __status: 400, ok: false, error: 'grant_target_unsupported', reason: 'external_secret_server_unsupported' };
      }
      if (window.__s6178.secretsMode === 'forbidden') return { __status: 403, ok: false };
      return { ok: true, grants: window.__s6178.initialGrants };
    }
    if (p === `/api/nodes/${nodeId}/secrets`) {
      return { ok: true, pending };
    }
    if (p === '/mcp') {
      let rpc = {};
      try { rpc = JSON.parse(bodyText || '{}'); } catch {}
      const name = rpc?.params?.name;
      const args = rpc?.params?.arguments || {};
      if (name === 'daemon_provider_snapshot' && (args.action === 'node_secret_list' || args.action === 'secret_list')) {
        window.__s6178.nodeSecretReads += 1;
        const payload = { ok: true, request_id: 'nsk_11111111-1111-4111-8111-111111111111', status: 'pending' };
        return { jsonrpc: '2.0', id: 1, result: { content: [{ type: 'text', text: JSON.stringify(payload) }] } };
      }
      if (name === 'daemon_provider_snapshot' && args.action === 'secret_read') {
        const payload = {
          ok: true,
          request_id: 'nsk_11111111-1111-4111-8111-111111111111',
          daemon_node_id: null,
          node_id: nodeId,
          status: 'succeeded',
          snapshot: {
            network_id: 'net-sweep',
            daemon_node_id: null,
            node_id: nodeId,
            revision: 1,
            activation: 'hot_applied',
            keys: initialNodeKeys.map(key => ({ key, source: 'node' })),
          },
        };
        return { jsonrpc: '2.0', id: 1, result: { content: [{ type: 'text', text: JSON.stringify(payload) }] } };
      }
    }
    return undefined;
  };
}

async function openNodeSecrets(browser, opts) {
  const ctx = await browser.newContext({ viewport: opts.viewport ?? { width: 1200, height: 860 }, locale: TEST_LOCALE });
  await ctx.addInitScript(initScript, { theme: opts.themeMode || 'light' });
  await ctx.addInitScript(installVaultFixtures, opts);
  const page = await ctx.newPage();
  const pageErrors = [];
  page.on('pageerror', (e) => pageErrors.push(String(e)));
  await page.goto(`${web.url}?safeAreaSim=0,0,0,0`, { waitUntil: 'domcontentloaded' });
  await page.waitForFunction(() => Boolean(window.__anetLayoutSweep), null, { timeout: 15_000 });
  await page.evaluate((alias) => window.__anetLayoutSweep.setScreen({ name: 'nodeDetail', alias }), opts.alias || '通信牛测试');
  await page.getByTestId('node-section-nav').waitFor({ timeout: 15_000 });
  if (await page.getByTestId('node-section-picker-trigger').count()) {
    await page.getByTestId('node-section-picker-trigger').click();
    await page.getByTestId('node-section-option-secrets').click();
  } else {
    await page.getByTestId('node-section-rail-secrets').click();
  }
  await page.getByTestId('scoped-secrets').waitFor({ timeout: 15_000 });
  await page.getByTestId('scoped-secret-vault-import').waitFor({ timeout: 15_000 });
  return { ctx, page, pageErrors };
}

const web = await serveExport(WEB);
const executablePath = process.env.CHROMIUM_EXECUTABLE || findChromium();
const browser = await chromium.launch({ headless: true, executablePath, args: ['--no-sandbox'] });

try {
  // 1. Failure visible & retryable (never silently hidden), then Retry recovers + Refresh dual-refreshes both lists
  {
    const { ctx, page, pageErrors } = await openNodeSecrets(browser, {
      themeMode: 'light',
      secretsMode: 'error',
      secretGrantsCapable: true,
      initialVaultKeys: ['ANTHROPIC_API_KEY', 'OPENAI_API_KEY'],
    });
    try {
      await page.getByTestId('scoped-secret-vault-error').waitFor({ timeout: 10_000 });
      await page.waitForTimeout(120);
      await shot(page, 'scoped-secrets-error-retry.png', 'Vault catalog fetch failure shows visible error + Retry button instead of hiding');
      const errText = await page.getByTestId('scoped-secret-vault-error').innerText();
      const hasRetry = (await page.getByTestId('scoped-secret-vault-catalog-retry').count()) > 0;
      ck('vault-error-retry', 'failed vault catalog is visible with Retry button (never silently hidden)', pageErrors.length === 0 && hasRetry && errText.includes('重试'), errText);

      // Click Retry after Hub recovers -> vault keys appear!
      await page.evaluate(() => { window.__s6178.secretsMode = 'ok'; });
      await page.getByTestId('scoped-secret-vault-catalog-retry').click();
      await page.getByTestId('scoped-secret-vault-toggle').waitFor({ timeout: 10_000 });
      const toggleBefore = await page.getByTestId('scoped-secret-vault-toggle').innerText();
      ck('vault-error-retry', 'clicking Retry recovers vault catalog (2 keys available)', toggleBefore.includes('2 把可用'), toggleBefore);

      // Click top "刷新密钥名称" -> must refresh BOTH node secrets AND Hub vault catalog (2 -> 3 keys)
      const countsBefore = await page.evaluate(() => ({
        vaultReads: window.__s6178.vaultReads,
        nodeReads: window.__s6178.nodeSecretReads,
      }));
      await page.evaluate(() => {
        window.__s6178.vaultKeys = ['ANTHROPIC_API_KEY', 'DEEPSEEK_API_KEY', 'OPENAI_API_KEY'];
      });
      await page.getByTestId('scoped-secret-refresh').click();
      await page.waitForFunction(
        (prev) => window.__s6178.vaultReads > prev.vaultReads && window.__s6178.nodeSecretReads > prev.nodeReads,
        countsBefore,
        { timeout: 10_000 },
      );
      await page.waitForFunction(
        () => (document.querySelector('[data-testid="scoped-secret-vault-toggle"]')?.textContent || '').includes('3 把可用'),
        null,
        { timeout: 10_000 },
      );
      const toggleAfter = await page.getByTestId('scoped-secret-vault-toggle').innerText();
      await page.getByTestId('scoped-secret-vault-toggle').click();
      await page.getByTestId('scoped-secret-vault-key-DEEPSEEK_API_KEY').waitFor({ timeout: 5_000 });
      await shot(page, 'scoped-secrets-vault-ready.png', 'Clicking Refresh updates both node secret names and Hub vault catalog');
      ck('dual-refresh', 'clicking Refresh sync-refreshes both node secrets and Hub vault catalog', toggleAfter.includes('3 把可用'), toggleAfter);

      // Stale slow response guard: launch slow refresh returning STALE_OLD_KEY, immediately supersede with fast refresh returning FRESH_NEW_KEY
      await page.evaluate(() => {
        window.__stubDelayMs = 450;
        window.__s6178.vaultReadPlan = [
          { mode: 'ok', keys: ['STALE_OLD_KEY'] },
          { mode: 'ok', keys: ['FRESH_NEW_KEY', 'OPENAI_API_KEY'] },
        ];
      });
      await page.getByTestId('scoped-secret-refresh').click();
      await page.waitForTimeout(80);
      await page.evaluate(() => { window.__stubDelayMs = 0; });
      await page.getByTestId('scoped-secret-refresh').click();
      await page.getByTestId('scoped-secret-vault-key-FRESH_NEW_KEY').waitFor({ timeout: 5_000 });
      await page.waitForTimeout(600);
      const staleLeaked = (await page.locator('[data-testid="scoped-secret-vault-key-STALE_OLD_KEY"]').count()) > 0;
      const freshKept = (await page.locator('[data-testid="scoped-secret-vault-key-FRESH_NEW_KEY"]').count()) > 0;
      ck('stale-seq-guard', 'late stale vault catalog response does not overwrite fresher refresh', !staleLeaked && freshKept, `stale=${staleLeaked} fresh=${freshKept}`);
    } finally {
      await ctx.close();
    }
  }

  // 2. RBAC 403 boundary distinct from network failure
  {
    const { ctx, page, pageErrors } = await openNodeSecrets(browser, {
      themeMode: 'light',
      secretsMode: 'forbidden',
      secretGrantsCapable: true,
    });
    try {
      await page.getByTestId('scoped-secret-vault-forbidden').waitFor({ timeout: 10_000 });
      await page.waitForTimeout(100);
      await shot(page, 'scoped-secrets-forbidden.png', 'RBAC 403 displays distinct permission guidance instead of generic failure or hiding');
      const text = await page.getByTestId('scoped-secret-vault-forbidden').innerText();
      const hasGenericErr = (await page.locator('[data-testid="scoped-secret-vault-error"]').count()) > 0;
      ck('rbac-403', 'RBAC 403 renders distinct forbidden notice (not error, not hidden)', pageErrors.length === 0 && !hasGenericErr && text.includes('权限'), text);
    } finally {
      await ctx.close();
    }
  }

  // 3. secretGrantsCapable === false explicit human-readable guidance (no Daemon jargon, manual save still editable)
  {
    const { ctx, page, pageErrors } = await openNodeSecrets(browser, {
      themeMode: 'dark',
      secretsMode: 'ok',
      secretGrantsCapable: false,
      initialVaultKeys: ['S2AGI_GITHUB_PAT'],
    });
    try {
      await page.getByTestId('scoped-secret-vault-capability-notice').waitFor({ timeout: 10_000 });
      await page.waitForTimeout(100);
      await shot(page, 'scoped-secrets-capability-false.png', 'Dark mode explicit guidance when node reports secretGrantsCapable=false');
      const noticeText = await page.getByTestId('scoped-secret-vault-capability-notice').innerText();
      const wholeText = await page.getByTestId('scoped-secrets').innerText();
      const saveDisabled = await page.getByTestId('scoped-secret-save').getAttribute('aria-disabled');
      const toggleCount = await page.locator('[data-testid="scoped-secret-vault-toggle"]').count();
      const applyCount = await page.locator('[data-testid="scoped-secret-vault-apply"]').count();
      const retryCount = await page.locator('[data-testid="scoped-secret-vault-retry"]').count();
      const readsAndWrites = await page.evaluate(() => ({
        vaultReads: window.__s6178.vaultReads,
        grantWrites: window.__s6178.grantWrites,
      }));
      ck(
        'capability-false',
        'secretGrantsCapable=false pre-gates vault picker/apply/retry, renders upgrade guidance, avoids Daemon jargon, keeps manual form editable',
        pageErrors.length === 0
          && noticeText.includes('未开启密钥库授权')
          && noticeText.includes('agent-node')
          && !wholeText.includes('Daemon')
          && saveDisabled !== 'true'
          && toggleCount === 0
          && applyCount === 0
          && retryCount === 0
          && readsAndWrites.grantWrites === 0,
        `${noticeText.slice(0, 60)} | toggle=${toggleCount} apply=${applyCount} retry=${retryCount} reads=${readsAndWrites.vaultReads}`,
      );
    } finally {
      await ctx.close();
    }
  }

  // 4. #6262 shared OpenCode V2 (external_secret_server=true) pre-gates picker, shows shared-service guidance + read-only grants, 0 invalid writes
  {
    const { ctx, page, pageErrors } = await openNodeSecrets(browser, {
      themeMode: 'light',
      secretsMode: 'ok',
      secretGrantsCapable: false,
      externalSecretServer: true,
      initialVaultKeys: ['FEISHU_APP_ID', 'FEISHU_APP_SECRET'],
      initialGrants: [
        {
          grant_id: 'g_ro_1',
          vault_key: 'FEISHU_APP_ID',
          target_type: 'node',
          target_id: 'n_cow_test',
          usage_scope: 'runtime_env',
          status: 'active',
          sync_state: 'unsupported',
          synced_version: 0,
          vault_version: 1,
        },
      ],
    });
    try {
      await page.getByTestId('scoped-secret-vault-capability-notice').waitFor({ timeout: 10_000 });
      await page.getByTestId('scoped-secret-vault-readonly-grants').waitFor({ timeout: 10_000 });
      await page.waitForTimeout(100);
      await shot(page, 'scoped-secrets-shared-opencode-v2.png', 'Shared OpenCode V2 pre-gates vault checkboxes/confirm/retry and shows read-only notice');
      const noticeText = await page.getByTestId('scoped-secret-vault-capability-notice').innerText();
      const readonlyText = await page.getByTestId('scoped-secret-vault-readonly-grants').innerText();
      const wholeText = await page.getByTestId('scoped-secrets').innerText();
      const saveDisabled = await page.getByTestId('scoped-secret-save').getAttribute('aria-disabled');
      const toggleCount = await page.locator('[data-testid="scoped-secret-vault-toggle"]').count();
      const checkboxCount = await page.locator('[data-testid^="scoped-secret-vault-key-"]').count();
      const applyCount = await page.locator('[data-testid="scoped-secret-vault-apply"]').count();
      const retryCount = await page.locator('[data-testid="scoped-secret-vault-retry"]').count();
      const grantWrites = await page.evaluate(() => window.__s6178.grantWrites);
      ck(
        'shared-external-server-6262',
        'external_secret_server=true pre-gates vault picker/confirm/retry, explains shared OpenCode V2 + Global Provider, shows read-only record, keeps manual save',
        pageErrors.length === 0
          && noticeText.includes('共享服务节点不支持从密钥库自动授权')
          && noticeText.includes('全局 Provider')
          && readonlyText.includes('FEISHU_APP_ID')
          && !wholeText.includes('Daemon')
          && saveDisabled !== 'true'
          && toggleCount === 0
          && checkboxCount === 0
          && applyCount === 0
          && retryCount === 0
          && grantWrites === 0,
        `toggle=${toggleCount} cb=${checkboxCount} apply=${applyCount} retry=${retryCount} writes=${grantWrites}`,
      );
    } finally {
      await ctx.close();
    }
  }
  // Long environment names, selection across groups and delete review use only mock data.
  for (const [width, height, themeMode] of [[1664, 1008, 'light'], [390, 844, 'light'], [320, 700, 'dark']]) {
    const long = 'BUILD_' + 'A'.repeat(122);
    const { ctx, page, pageErrors } = await openNodeSecrets(browser, {
      viewport: { width, height }, themeMode, initialNodeKeys: [long, 'CLOUD_REGION', 'RELEASE_KEY'],
      pending: width === 1664 ? [{key: 'PENDING_TEST'}] : [],
      initialVaultKeys: [long, 'CI_TEAM', 'DEPLOY_PROJECT'],
      groups: { [long]: 'CI', CI_TEAM: 'CI', DEPLOY_PROJECT: 'Deploy' },
    });
    try {
      const id = name => page.getByTestId('scoped-secret-' + name);
      const tag = 'layout-' + width;
      await id('list').waitFor();
      await page.evaluate(() => document.fonts.ready);
      const row = await id('row-CLOUD_REGION').boundingBox();
      const remove = await id('delete-CLOUD_REGION').boundingBox();
      ck(tag, 'Delete stays on the trailing edge of its row', remove.x > row.x + row.width / 2
        && remove.y + remove.height <= row.y + row.height + 1 && (width >= 700 ? row.height < 56 : remove.width >= 44 && remove.height >= 44));
      await id('details').click();
      ck(tag, 'Apply and storage details remain accessible', (await id('boundary').innerText()).includes('值不回显'));
      await id('details').click();
      await id('vault-toggle').click();
      const filters = id('vault-group-filters');
      await filters.getByText(/^CI /).click();
      await id('vault-group-all-CI').click();
      await filters.getByText(/^Deploy /).click();
      await id('vault-key-DEPLOY_PROJECT').click();
      await id('unselect-CI_TEAM').click();
      await id('unselect-DEPLOY_PROJECT').click();
      await id('vault-toggle').click();
      ck(tag, 'Removing selections from other groups keeps the remaining selection on collapse',
        (await id('vault-toggle').innerText()).includes('已选 1 把') && !(await id('vault-confirm-box').count()));
      await id('vault-toggle').click();
      await filters.getByText(/^CI /).click();
      await id('vault-apply').waitFor();
      const overflow = await page.getByTestId('scoped-secrets').evaluate(root => [root, ...root.querySelectorAll('*')]
        .filter(el => el.tagName !== 'INPUT' && el.clientWidth && el.scrollWidth > el.clientWidth + 2)
        .map(el => el.closest('[data-testid]')?.dataset.testid?.slice(0, 25)));
      ck(tag, '128-character keys fit the list, picker and review', overflow.length === 0, JSON.stringify(overflow));
      ck(tag, 'Checkboxes remain accurate and selection alone never submits',
        await id('vault-key-' + long).getAttribute('aria-checked') === 'true'
        && await id('vault-key-CI_TEAM').getAttribute('aria-checked') === 'false'
        && await page.evaluate(() => window.__s6178.grantWrites === 0) && pageErrors.length === 0);
      if (width === 1664) {
        const request = suffix => page.getByTestId('secret-request-PENDING_TEST-' + suffix);
        await request('input').fill('synthetic-draft');
        ck(tag, 'Request draft starts editable', await request('submit').isEnabled());
        await id('vault-key-CI_TEAM').click();
        await id('delete-CLOUD_REGION').click();
        await id('confirm-delete').waitFor();
        await page.evaluate(() => { window.__stubDelayMs = 1500; });
        await id('vault-apply').click();
        await id('vault-progress').waitFor({ timeout: 5000 });
        const locked = await page.evaluate(() => {
          const el = id => document.querySelector('[data-testid="scoped-secret-' + id + '"]');
          return el('save')?.getAttribute('aria-disabled') === 'true'
            && el('delete-CLOUD_REGION')?.getAttribute('aria-disabled') === 'true'
            && !el('confirm-delete');
        });
        ck(tag, 'Batch grants cancel a pending deletion and lock manual writes', locked && await request('submit').isDisabled());
        await page.evaluate(() => { window.__stubDelayMs = 0; });
        await id('vault-progress').waitFor({state:'detached'});
        await id('delete-CLOUD_REGION').waitFor();
        ck(tag, 'Writes are available again when the batch ends', await id('save').isEnabled() && await id('delete-CLOUD_REGION').isEnabled()
          && await request('submit').isEnabled() && await request('input').inputValue() === 'synthetic-draft');
      }
    } finally {
      await ctx.close();
    }
  }
} finally {
  await browser.close();
  web.close();
}

writeFileSync(`${OUT}/metrics-6178.json`, JSON.stringify({ passed, failed, pngCount: pngIndex.length, pngIndex, report }, null, 2));
console.log(`\nscoped-secrets-vault-6178: ${passed}/${passed + failed} passed, ${pngIndex.length} PNGs written`);
if (failed > 0) process.exit(1);
