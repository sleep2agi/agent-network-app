// #6353 (parent #6351 PR 2) — Unit tests for Hub subscription accounts & unified quotas overview.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  SUBSCRIPTION_PROVIDERS,
  canDeleteSubscriptionAccount,
  computeSubscriptionAccountsSummary,
  filterSubscriptionAccounts,
  formatSubscriptionResetCountdown,
  formatSubscriptionUsd,
  parseHubSubscriptionAccountsResponse,
  removeSubscriptionAccountFromResponse,
  resolveSubscriptionAgyGroups,
  resolveSubscriptionQuotaBars,
  subscriptionAccountTone,
  subscriptionAccountRows,
  type HubSubscriptionAccountItem,
} from './hub-subscription-accounts';
import {
  deleteHubSubscriptionAccount,
  readHubSubscriptionAccounts,
} from './hub-subscription-accounts-api';
import { setLanguagePreference, t as translate } from './i18n';
import './i18n-hub-provider-management';
import type { AuthMe } from './user-admin';

let passed = 0;
const syncTests: Array<[string, () => void | Promise<void>]> = [];
const test = (name: string, fn: () => void | Promise<void>) => {
  syncTests.push([name, fn]);
};

const NOW_MS = Date.parse('2026-12-16T02:00:00.000Z');

const samplePayload = () => ({
  ok: true as const,
  network_id: 'net_main',
  summary: {
    total_accounts: 3,
    by_provider: { openai: 1, grok: 1, antigravity: 1 },
    low_quota_count: 2,
  },
  accounts: [
    {
      id: 'sub_openai_1',
      network_id: 'net_main',
      provider: 'openai',
      account_key: 'acct:ali***@example.com',
      account_label: 'ali***@example.com',
      is_anonymous_fallback: false,
      plan_type: 'Pro',
      status: 'ok',
      low_quota: false,
      quota: {
        observed_at: '2026-12-16T01:55:00.000Z',
        five_hour: { remaining_pct: 72, used_pct: 28, reset_at: '2026-12-16T05:15:00.000Z' },
        weekly: { remaining_pct: 64, used_pct: 36, reset_at: '2026-12-20T02:00:00.000Z' },
        monthly: null,
        credits: { has_credits: true, unlimited: false, balance: '$14.20' },
        ordinary_usage_allowed: true,
        rate_limit_reached_type: null,
      },
      first_seen_at: '2026-12-01T00:00:00.000Z',
      last_observed_at: '2026-12-16T01:55:00.000Z',
      updated_at: '2026-12-16T01:55:00.000Z',
      online_node_count: 2,
      total_node_count: 3,
      nodes: [
        { node_id: 'n_1', alias: 'codex-a', status: 'running', online: true, login_state: 'logged_in', last_seen_at: '2026-12-16T01:58:00.000Z' },
        { node_id: 'n_2', alias: 'codex-b', status: 'idle', online: true, login_state: 'logged_in', last_seen_at: '2026-12-16T01:59:00.000Z' },
        { node_id: 'n_3', alias: 'codex-old', status: 'offline', online: false, login_state: 'expired', last_seen_at: '2026-12-10T01:00:00.000Z' },
      ],
    },
    {
      id: 'sub_grok_1',
      network_id: 'net_main',
      provider: 'grok',
      account_key: 'node:n_grok_legacy',
      account_label: null,
      is_anonymous_fallback: true,
      plan_type: 'SuperGrok',
      status: 'exhausted',
      low_quota: true,
      quota: {
        observed_at: '2026-12-16T01:50:00.000Z',
        five_hour: null,
        weekly: null,
        monthly: { remaining_pct: 0, used_pct: 100, reset_at: '2027-01-01T00:00:00.000Z' },
        billing_cycle: 'monthly',
        balance_exhausted: true,
        remaining_usd: 0,
        limit_usd: 30,
      },
      first_seen_at: '2026-12-02T00:00:00.000Z',
      last_observed_at: '2026-12-16T01:50:00.000Z',
      updated_at: '2026-12-16T01:50:00.000Z',
      online_node_count: 1,
      total_node_count: 1,
      nodes: [
        { node_id: 'n_grok_legacy', alias: 'grok-worker', status: 'idle', online: true, login_state: 'logged_in', last_seen_at: '2026-12-16T01:59:00.000Z' },
      ],
    },
    {
      id: 'sub_agy_1',
      network_id: 'net_main',
      provider: 'antigravity',
      account_key: 'acct:van***hu@gmail.com',
      account_label: 'van***hu@gmail.com',
      is_anonymous_fallback: false,
      plan_type: 'Ultra',
      status: 'ok',
      low_quota: true,
      quota: {
        observed_at: '2026-12-16T01:59:00.000Z',
        five_hour: { remaining_pct: 15, used_pct: 85, reset_at: '2026-12-16T03:30:00.000Z' },
        weekly: { remaining_pct: 48, used_pct: 52, reset_at: '2026-12-21T02:00:00.000Z' },
        monthly: null,
        active_group: 'Claude / GPT',
        groups: [
          {
            name: 'Gemini Pro',
            buckets: [
              { id: 'gp-w', window: 'weekly', remaining_pct: 80, remaining_fraction: 0.8, reset_at: '2026-12-21T02:00:00.000Z' },
              { id: 'gp-5h', window: '5h', remaining_pct: 90, remaining_fraction: 0.9, reset_at: '2026-12-16T04:00:00.000Z' },
            ],
          },
          {
            name: 'Claude / GPT',
            buckets: [
              { id: 'cg-w', window: 'weekly', remaining_pct: 48, remaining_fraction: 0.48, reset_at: '2026-12-21T02:00:00.000Z' },
              { id: 'cg-5h', window: '5h', remaining_pct: 15, remaining_fraction: 0.15, reset_at: '2026-12-16T03:30:00.000Z' },
            ],
          },
        ],
      },
      first_seen_at: '2026-12-03T00:00:00.000Z',
      last_observed_at: '2026-12-16T01:59:00.000Z',
      updated_at: '2026-12-16T01:59:00.000Z',
      online_node_count: 1,
      total_node_count: 2,
      nodes: [
        { node_id: 'n_agy_1', alias: 'pigeon3', status: 'running', online: true, login_state: 'logged_in', last_seen_at: '2026-12-16T01:59:00.000Z' },
        { node_id: 'n_agy_2', alias: 'pigeon-old', status: 'offline', online: false, login_state: 'needs_login', last_seen_at: null },
      ],
    },
  ],
});

test('parses #6352 contract across all three providers, pins network_id, and rejects mismatched networks', () => {
  const parsed = parseHubSubscriptionAccountsResponse(samplePayload(), 'net_main');
  assert(parsed, 'valid payload should parse');
  assert.equal(parsed.network_id, 'net_main');
  assert.equal(parsed.summary.total_accounts, 3);
  assert.deepEqual(parsed.summary.by_provider, { openai: 1, grok: 1, antigravity: 1 });
  assert.equal(parsed.summary.low_quota_count, 2);
  assert.equal(parsed.accounts.length, 3);

  // Wrong network_id must be rejected cleanly
  assert.equal(parseHubSubscriptionAccountsResponse(samplePayload(), 'net_other'), null);
  assert.equal(parseHubSubscriptionAccountsResponse({ ok: false, accounts: [] }, 'net_main'), null);
  assert.equal(parseHubSubscriptionAccountsResponse(null, 'net_main'), null);
});

test('three-provider quota bars, AGY active-group ordering, Grok USD & low-quota/exhausted tones', () => {
  const parsed = parseHubSubscriptionAccountsResponse(samplePayload(), 'net_main')!;
  const [openai, grok, agy] = parsed.accounts;

  // OpenAI: 5h (72%) + weekly (64%) + healthy tone + credits
  assert.equal(subscriptionAccountTone(openai), 'ok');
  const openaiBars = resolveSubscriptionQuotaBars(openai);
  assert.deepEqual(openaiBars.map(b => [b.id, b.remainingPct, b.tone]), [
    ['five_hour', 72, 'ok'],
    ['weekly', 64, 'ok'],
  ]);
  assert.equal(openai.quota.credits?.balance, '$14.20');

  // Grok: anonymous fallback + exhausted tone + monthly 0% + USD
  assert.equal(grok.is_anonymous_fallback, true);
  assert.equal(grok.account_label, null);
  assert.equal(subscriptionAccountTone(grok), 'exhausted');
  const grokBars = resolveSubscriptionQuotaBars(grok);
  assert.deepEqual(grokBars.map(b => [b.id, b.remainingPct, b.tone]), [['monthly', 0, 'exhausted']]);
  assert.equal(formatSubscriptionUsd(grok.quota.remaining_usd), '$0.00');
  assert.equal(formatSubscriptionUsd(grok.quota.limit_usd), '$30.00');

  // Grok top-level remaining_pct fallback when sub-windows are null
  const grokFallback: HubSubscriptionAccountItem = {
    ...grok,
    status: 'ok',
    low_quota: true,
    quota: {
      observed_at: '2026-12-16T01:55:00.000Z',
      five_hour: null,
      weekly: null,
      monthly: null,
      billing_cycle: 'weekly',
      remaining_pct: 18,
      reset_at: '2026-12-20T02:00:00.000Z',
    },
  };
  assert.equal(subscriptionAccountTone(grokFallback), 'low');
  const grokFallbackBars = resolveSubscriptionQuotaBars(grokFallback);
  assert.equal(grokFallbackBars.length, 1);
  assert.equal(grokFallbackBars[0].labelKey, 'hubSub.window.weekly');
  assert.equal(grokFallbackBars[0].remainingPct, 18);
  assert.equal(grokFallbackBars[0].tone, 'low');

  // Antigravity: low-quota tone + 5h (15% low) + weekly (48% ok) + active_group sorted first
  assert.equal(subscriptionAccountTone(agy), 'low');
  const agyBars = resolveSubscriptionQuotaBars(agy);
  assert.deepEqual(agyBars.map(b => [b.id, b.remainingPct, b.tone]), [
    ['five_hour', 15, 'low'],
    ['weekly', 48, 'ok'],
  ]);
  const groups = resolveSubscriptionAgyGroups(agy);
  assert.equal(groups.length, 2);
  assert.equal(groups[0].name, 'Claude / GPT');
  assert.equal(groups[0].active, true);
  assert.equal(groups[0].fiveHourPct, 15);
  assert.equal(groups[1].name, 'Gemini Pro');
  assert.equal(groups[1].active, false);
});

test('reset countdown formats zh/en cleanly and rejects invalid or epoch-0 timestamps', () => {
  assert.equal(formatSubscriptionResetCountdown('2026-12-16T05:15:00.000Z', NOW_MS, 'zh'), '3 小时 15 分后重置');
  assert.equal(formatSubscriptionResetCountdown('2026-12-16T05:15:00.000Z', NOW_MS, 'en'), 'Resets in 3h 15m');
  assert.equal(formatSubscriptionResetCountdown('2026-12-18T06:00:00.000Z', NOW_MS, 'zh'), '2 天 4 小时后重置');
  assert.equal(formatSubscriptionResetCountdown('2026-12-18T06:00:00.000Z', NOW_MS, 'en'), 'Resets in 2d 4h');
  assert.equal(formatSubscriptionResetCountdown('2026-12-16T02:00:20.000Z', NOW_MS, 'zh'), '即将重置');
  assert.equal(formatSubscriptionResetCountdown('2026-12-16T02:00:20.000Z', NOW_MS, 'en'), 'Resetting soon');
  assert.equal(formatSubscriptionResetCountdown('1970-01-01T00:00:00.000Z', NOW_MS, 'zh'), null);
  assert.equal(formatSubscriptionResetCountdown('not-a-date', NOW_MS, 'en'), null);
  assert.equal(formatSubscriptionResetCountdown(null, NOW_MS, 'zh'), null);
});

test('provider filtering and local removal recompute summary counts accurately', () => {
  const parsed = parseHubSubscriptionAccountsResponse(samplePayload(), 'net_main')!;
  assert.equal(filterSubscriptionAccounts(parsed.accounts, 'all').length, 3);
  for (const p of SUBSCRIPTION_PROVIDERS) {
    const sub = filterSubscriptionAccounts(parsed.accounts, p);
    assert.equal(sub.length, 1);
    assert.equal(sub[0].provider, p);
  }
  const afterDelete = removeSubscriptionAccountFromResponse(parsed, 'sub_grok_1');
  assert.equal(afterDelete.accounts.length, 2);
  assert.equal(afterDelete.summary.total_accounts, 2);
  assert.deepEqual(afterDelete.summary.by_provider, { openai: 1, grok: 0, antigravity: 1 });
  assert.equal(afterDelete.summary.low_quota_count, 1);
  assert.deepEqual(computeSubscriptionAccountsSummary(afterDelete.accounts), afterDelete.summary);
});

test('owner/admin cleanup permission boundary strictly blocks member, viewer, unknown & cross-network owners', () => {
  const mkMe = (userRole: string, networks: AuthMe['networks']): AuthMe => ({
    user: { user_id: 'u_1', username: 'alice', role: userRole },
    networks,
  });

  // Allowed: network owner, network admin, global Hub admin
  assert.equal(canDeleteSubscriptionAccount(mkMe('user', [{ network_id: 'net_main', member_role: 'owner' }]), 'net_main'), true);
  assert.equal(canDeleteSubscriptionAccount(mkMe('user', [{ network_id: 'net_main', member_role: 'admin' }]), 'net_main'), true);
  assert.equal(canDeleteSubscriptionAccount(mkMe('admin', [{ network_id: 'net_other', member_role: 'viewer' }]), 'net_main'), true);

  // Blocked: network member, viewer, missing role, cross-network owner, unloaded me
  assert.equal(canDeleteSubscriptionAccount(mkMe('user', [{ network_id: 'net_main', member_role: 'member' }]), 'net_main'), false);
  assert.equal(canDeleteSubscriptionAccount(mkMe('user', [{ network_id: 'net_main', member_role: 'viewer' }]), 'net_main'), false);
  assert.equal(canDeleteSubscriptionAccount(mkMe('user', [{ network_id: 'net_other', member_role: 'owner' }, { network_id: 'net_main', member_role: 'member' }]), 'net_main'), false);
  assert.equal(canDeleteSubscriptionAccount(mkMe('user', []), 'net_main'), false);
  assert.equal(canDeleteSubscriptionAccount(null, 'net_main'), false);
  assert.equal(canDeleteSubscriptionAccount(undefined, 'net_main'), false);
});

test('REST client degrades gracefully on legacy Hub 404/405/501/HTML and forwards auth + query params cleanly', async () => {
  const cfg = { serverUrl: 'https://hub.example.test/', token: 'tok_user_123', networkId: 'net_main' };
  const ctrl = new AbortController();

  // 1. Legacy Hub 404 → unsupported (never error!)
  const legacy404 = await readHubSubscriptionAccounts(cfg, {
    signal: ctrl.signal,
    fetchFn: async () => new Response('Not Found', { status: 404, headers: { 'content-type': 'text/plain' } }),
  });
  assert.deepEqual(legacy404, { kind: 'unsupported' });

  // 2. Legacy Hub 404 JSON without domain error → unsupported
  const legacy404Json = await readHubSubscriptionAccounts(cfg, {
    signal: ctrl.signal,
    fetchFn: async () => new Response(JSON.stringify({ error: 'route_not_found' }), { status: 404, headers: { 'content-type': 'application/json' } }),
  });
  assert.deepEqual(legacy404Json, { kind: 'unsupported' });

  // 3. Legacy Hub 200 HTML SPA fallback → unsupported
  const legacyHtml = await readHubSubscriptionAccounts(cfg, {
    signal: ctrl.signal,
    fetchFn: async () => new Response('<!doctype html><html></html>', { status: 200, headers: { 'content-type': 'text/html' } }),
  });
  assert.deepEqual(legacyHtml, { kind: 'unsupported' });

  // 4. 403 → forbidden
  const forbidden = await readHubSubscriptionAccounts(cfg, {
    signal: ctrl.signal,
    fetchFn: async () => new Response(JSON.stringify({ ok: false, error: 'permission_denied' }), { status: 403, headers: { 'content-type': 'application/json' } }),
  });
  assert.deepEqual(forbidden, { kind: 'forbidden' });

  // 5. Success with provider query param + Authorization Bearer header
  let seenUrl = '';
  let seenAuth = '';
  const okRes = await readHubSubscriptionAccounts(cfg, {
    provider: 'openai',
    signal: ctrl.signal,
    fetchFn: async (input, init) => {
      seenUrl = input;
      seenAuth = String((init?.headers as Record<string, string>)?.Authorization ?? '');
      return new Response(JSON.stringify(samplePayload()), { status: 200, headers: { 'content-type': 'application/json' } });
    },
  });
  assert.equal(seenUrl, 'https://hub.example.test/api/hub/subscription-accounts?network_id=net_main&provider=openai');
  assert.equal(seenAuth, 'Bearer tok_user_123');
  assert.equal(okRes.kind, 'ok');
  if (okRes.kind === 'ok') assert.equal(okRes.data.accounts.length, 3);

  // 6. DELETE endpoint: ok / not_found / forbidden / legacy 404 unsupported
  let seenDeleteUrl = '';
  let seenDeleteMethod = '';
  const delOk = await deleteHubSubscriptionAccount(cfg, 'sub_grok_1', {
    signal: ctrl.signal,
    fetchFn: async (input, init) => {
      seenDeleteUrl = input;
      seenDeleteMethod = String(init?.method ?? '');
      return new Response(JSON.stringify({ ok: true, id: 'sub_grok_1' }), { status: 200, headers: { 'content-type': 'application/json' } });
    },
  });
  assert.equal(seenDeleteUrl, 'https://hub.example.test/api/hub/subscription-accounts/sub_grok_1?network_id=net_main');
  assert.equal(seenDeleteMethod, 'DELETE');
  assert.deepEqual(delOk, { kind: 'ok', id: 'sub_grok_1' });

  const delNotFound = await deleteHubSubscriptionAccount(cfg, 'sub_missing', {
    signal: ctrl.signal,
    fetchFn: async () => new Response(JSON.stringify({ ok: false, error: 'not_found' }), { status: 404, headers: { 'content-type': 'application/json' } }),
  });
  assert.deepEqual(delNotFound, { kind: 'not_found' });

  const delHubNotFound = await deleteHubSubscriptionAccount(cfg, 'sub_missing_2', {
    signal: ctrl.signal,
    fetchFn: async () => new Response(JSON.stringify({ ok: false, error: 'subscription_account_not_found' }), { status: 404, headers: { 'content-type': 'application/json' } }),
  });
  assert.deepEqual(delHubNotFound, { kind: 'not_found' });

  const delForbidden = await deleteHubSubscriptionAccount(cfg, 'sub_grok_1', {
    signal: ctrl.signal,
    fetchFn: async () => new Response(JSON.stringify({ ok: false, error: 'permission_denied' }), { status: 403, headers: { 'content-type': 'application/json' } }),
  });
  assert.deepEqual(delForbidden, { kind: 'forbidden' });

  const delLegacy = await deleteHubSubscriptionAccount(cfg, 'sub_grok_1', {
    signal: ctrl.signal,
    fetchFn: async () => new Response('Not Found', { status: 404, headers: { 'content-type': 'text/plain' } }),
  });
  assert.deepEqual(delLegacy, { kind: 'unsupported' });
});

test('UI source guard: zero hardcoded hex, theme-aware, DialogFrame confirmation, silent 404 hide, full zh/en i18n & screen wiring', () => {
  const sectionSrc = readFileSync(new URL('./HubSubscriptionAccountsSection.tsx', import.meta.url), 'utf8');
  const screenSrc = readFileSync(new URL('./HubProviderManagementScreen.tsx', import.meta.url), 'utf8');

  // Zero hardcoded hex color literals in HubSubscriptionAccountsSection.tsx (strip comments first)
  const codeOnly = sectionSrc.replace(/\/\/.*$/gm, '').replace(/\/\*[\s\S]*?\*\//g, '');
  const hexMatches = codeOnly.match(/#[0-9a-fA-F]{3,8}\b/g) ?? [];
  assert.deepEqual(hexMatches, [], `unexpected hardcoded hex literals: ${hexMatches.join(', ')}`);

  // Theme reactive + DialogFrame + silent unsupported hide + permission gate
  assert(sectionSrc.includes('onThemeChange('), 'must react to theme switches');
  assert(sectionSrc.includes("outcome?.kind === 'unsupported'"), 'must handle legacy Hub 404 unsupported');
  assert(sectionSrc.includes('canDeleteSubscriptionAccount('), 'must gate cleanup action by owner/admin');
  assert(sectionSrc.includes('<DialogFrame'), 'must use DialogFrame for secondary delete confirmation');
  assert(screenSrc.includes('<HubSubscriptionAccountsSection'), 'HubProviderManagementScreen must mount HubSubscriptionAccountsSection');

  // Every static hubSub.* i18n key referenced in section & model must exist in BOTH zh and en
  const modelSrc = readFileSync(new URL('./hub-subscription-accounts.ts', import.meta.url), 'utf8');
  const keyMatches = new Set<string>();
  for (const src of [sectionSrc, modelSrc]) {
    for (const m of src.matchAll(/'(hubSub\.[A-Za-z0-9_.]+)'/g)) {
      keyMatches.add(m[1]);
    }
  }
  // Also include dynamic status/provider/loginState keys
  for (const k of [
    'hubSub.provider.openai',
    'hubSub.provider.grok',
    'hubSub.provider.antigravity',
    'hubSub.status.ok',
    'hubSub.status.low',
    'hubSub.status.exhausted',
    'hubSub.status.error',
    'hubSub.status.unknown',
    'hubSub.loginState.logged_in',
    'hubSub.loginState.expired',
    'hubSub.loginState.needs_login',
    'hubSub.loginState.unknown',
  ]) {
    keyMatches.add(k);
  }
  assert(keyMatches.size >= 30, `expected >= 30 hubSub i18n keys, got ${keyMatches.size}`);
  for (const lang of ['zh', 'en'] as const) {
    setLanguagePreference(lang);
    for (const key of keyMatches) {
      const rendered = translate(key);
      assert(rendered && rendered !== key, `missing ${lang} translation for ${key}`);
    }
  }
  // Delete confirmation copy must reflect Hub tombstone behavior (never claim heartbeat resurrection)
  setLanguagePreference('zh');
  const zhBody = translate('hubSub.deleteModalBody', { provider: 'Grok', account: 'a***@x.com' });
  assert.equal(zhBody.includes('自动重新登记'), false, 'zh delete copy must not promise auto re-registration');
  assert(zhBody.includes('删除标记'), 'zh delete copy should mention Hub deletion tombstone');
  setLanguagePreference('en');
  const enBody = translate('hubSub.deleteModalBody', { provider: 'Grok', account: 'a***@x.com' });
  assert.equal(enBody.includes('will re-register'), false, 'en delete copy must not promise auto re-registration');
  assert(enBody.includes('tombstone'), 'en delete copy should mention Hub deletion tombstone');
  setLanguagePreference('zh');
});

test('one card per account key, latest quota and unique node list without merging labels, providers or networks', () => {
  const [account] = parseHubSubscriptionAccountsResponse(samplePayload(), 'net_main')!.accounts;
  const latest = {
    ...account, id: 'new', account_key: account.account_key.toUpperCase().replace('ACCT:', 'acct:'),
    quota: { ...account.quota, observed_at: '2026-12-17T02:00:00Z', weekly: { reset_at: null, used_pct: 79, remaining_pct: 21 } },
    nodes: [
      { ...account.nodes[0], online: false, last_seen_at: '2026-12-17T02:00:00Z' },
      { ...account.nodes[1], node_id: 'extra' },
    ],
  };
  const rows = subscriptionAccountRows([
    account, latest, { ...account, id: 'distinct', account_key: 'opaque:other' },
    { ...account, id: 'grok', provider: 'grok' },
    { ...account, id: 'outside', network_id: 'outside' },
  ]);
  assert.equal(rows.length, 4);
  assert.deepEqual(rows[0].records.map(a => a.id), [account.id, 'new']);
  assert.equal(rows[0].account?.quota.weekly?.remaining_pct, 21);
  assert.equal(rows[0].account?.online_node_count, 2);
  assert.equal(rows[0].account?.total_node_count, 4);
  assert.equal(subscriptionAccountRows([latest, account])[0].account?.id, 'new');
  assert.equal(account.nodes[0].online, true, 'do not change the source used for cleanup');
});

test('anonymous, node-key and redacted records share one provider entry without sharing quota or cleanup', () => {
  const data = parseHubSubscriptionAccountsResponse(samplePayload(), 'net_main')!;
  const [, legacy, named] = data.accounts;
  const second = { ...legacy, id: 'second', account_key: 'node:other', is_anonymous_fallback: false, low_quota: false, status: 'unknown' as const };
  const redacted = { ...second, id: 'no-key', account_key: 'acct:redacted' };
  const all = { ...data, accounts: [legacy, second, redacted, { ...legacy, id: 'agy', provider: named.provider }, named] };
  const rows = subscriptionAccountRows(all.accounts);
  assert.equal(rows.length, 3);
  assert.equal(rows[0].account?.id, named.id);
  assert.equal(rows[1].account, null);
  assert.equal(rows[1].records.length, 3);
  assert.equal(rows[1].lowQuotaCount, 1);
  assert.equal(rows[2].provider, 'antigravity');
  const after = subscriptionAccountRows(removeSubscriptionAccountFromResponse(all, legacy.id).accounts);
  assert.equal(after[1].key, rows[1].key);
  assert.deepEqual(after[1].records.map(a => a.id), ['second', 'no-key']);
  assert.equal(after[1].lowQuotaCount, 0);
  assert.equal(rows[1].records[0].quota.monthly?.remaining_pct, 0);
});

test('drop foreign subscriptions before collecting IDs even if their IDs collide with a local row', () => {
  const data = samplePayload();
  const original = data.accounts[0];
  const raw = { ...data, accounts: [{ ...original, network_id: 'other' }, ...data.accounts, original] };
  const parsed = parseHubSubscriptionAccountsResponse(raw, 'net_main')!;
  assert.equal(parsed.accounts.length, 3);
  assert(parsed.accounts.every(a => a.network_id === 'net_main'));
});

async function main() {
  for (const [name, fn] of syncTests) {
    await fn();
    passed++;
    console.log(`PASS ${name}`);
  }
  console.log(`\nhub-subscription-accounts: ${passed}/${syncTests.length} passed`);
}

main().catch(err => {
  console.error(err);
  process.exit(1);
});
