// #6803 regression tests:
// 1. Org GET read errors (401/403/500/502) never reuse write-fallback "没有保存成功,请重试".
// 2. Write department error text contract remains intact.
// 3. Settings org network alignment prefers a network actually owned by authMe.
// 4. Desktop settings window bidirectional session sync prevents self-echo loops.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { OrgRequestError, createDepartment, fetchOrg, orgErrorText, orgReadErrorText } from './org-api';
import { orgLoadErrorReason, resolveEffectiveOrgNetworkId } from './agent-org-api';
import { agentOrgTranslations } from './i18n-agent-org';
import { SETTINGS_WINDOW_LABEL, sameSessionSnapshot, shouldApplySessionEvent } from './desktop-settings-window';

let passed = 0;
let failed = 0;
async function test(name: string, fn: () => void | Promise<void>) {
  try {
    await fn();
    passed++;
    console.log(`PASS: ${name}`);
  } catch (err) {
    failed++;
    console.error(`FAIL: ${name}:`, err instanceof Error ? err.message : err);
  }
}

await test('orgLoadErrorReason classifies OrgRequestError 401/403/500/502 honestly and never returns 没有保存成功', () => {
  assert.equal(orgLoadErrorReason(new OrgRequestError('没有保存成功,请重试', 401, 'auth required')), 'unauthorized');
  assert.equal(orgLoadErrorReason(new OrgRequestError('登录已失效，请重新登录', 401, 'auth_required')), 'unauthorized');
  assert.equal(orgLoadErrorReason(new OrgRequestError('没有保存成功,请重试', 403, 'not a member of this network')), 'forbidden');
  assert.equal(orgLoadErrorReason(new OrgRequestError('HTTP 500', 500, 'internal_error')), 'HTTP 500');
  assert.equal(orgLoadErrorReason(new OrgRequestError('HTTP 502', 502, 'bad_gateway')), 'HTTP 502');
  assert.equal(orgLoadErrorReason(new Error('directory HTTP 401')), 'unauthorized');
  assert.equal(orgLoadErrorReason(new Error('directory HTTP 403')), 'forbidden');
  assert.equal(orgLoadErrorReason(new Error('directory HTTP 502')), 'HTTP 502');
  const abort = new Error('The operation was aborted');
  abort.name = 'AbortError';
  assert.equal(orgLoadErrorReason(abort), 'timeout');
  assert.equal(orgLoadErrorReason(new Error('Network request failed')), 'network');
  assert.equal(orgLoadErrorReason(new Error('没有保存成功,请重试')), 'unknown');
});

await test('fetchOrg GET failures never carry write fallback copy, while write APIs keep orgErrorText unchanged', async () => {
  const realFetch = globalThis.fetch;
  let reply: { status: number; body: unknown } = { status: 401, body: { ok: false, error: 'auth required' } };
  (globalThis as any).fetch = async () => new Response(JSON.stringify(reply.body), {
    status: reply.status,
    headers: { 'Content-Type': 'application/json' },
  });
  const cfg = { serverUrl: 'http://hub.invalid', token: 'utok_stale', networkId: 'net_old' } as never;
  try {
    for (const [status, error, expectedReason] of [
      [401, 'auth required', 'unauthorized'],
      [403, 'not a member of this network', 'forbidden'],
      [500, 'internal_error', 'HTTP 500'],
      [502, 'bad_gateway', 'HTTP 502'],
    ] as const) {
      reply = { status, body: { ok: false, error } };
      let caught: unknown = null;
      try {
        await fetchOrg(cfg, 'net_old');
      } catch (e) {
        caught = e;
      }
      assert(caught instanceof OrgRequestError, `GET ${status} throws OrgRequestError`);
      assert.equal(caught.status, status);
      assert(!caught.message.includes('没有保存成功'), `GET ${status} message must not say 没有保存成功: ${caught.message}`);
      assert.equal(orgLoadErrorReason(caught), expectedReason);
    }

    // Write path keeps orgErrorText contract intact
    reply = { status: 500, body: { ok: false, error: 'unexpected_write_error' } };
    let writeCaught: unknown = null;
    try {
      await createDepartment(cfg, 'net_old', { name: '研发部' });
    } catch (e) {
      writeCaught = e;
    }
    assert(writeCaught instanceof OrgRequestError);
    assert.equal(writeCaught.message, orgErrorText('unexpected_write_error'));
    assert.equal(orgErrorText('department_name_taken'), '同一上级下已经有同名部门');
    assert(!orgReadErrorText(401, 'auth required').includes('没有保存成功'));
  } finally {
    (globalThis as any).fetch = realFetch;
  }
});

await test('resolveEffectiveOrgNetworkId aligns stale/missing stored networkId to active authMe networks', () => {
  const me = { networks: [{ network_id: 'net_remote_a' }, { network_id: 'net_remote_b' }] };
  assert.equal(resolveEffectiveOrgNetworkId(me, 'net_local_stale'), 'net_remote_a');
  assert.equal(resolveEffectiveOrgNetworkId(me, undefined), 'net_remote_a');
  assert.equal(resolveEffectiveOrgNetworkId(me, 'net_remote_b'), 'net_remote_b');
  assert.equal(resolveEffectiveOrgNetworkId(null, 'net_local_stale'), 'net_local_stale');
  assert.equal(resolveEffectiveOrgNetworkId({ networks: [] }, 'net_fallback'), 'net_fallback');
});

await test('bidirectional desktop settings session sync short-circuits self-events and unchanged snapshots', () => {
  const s1 = { profileId: 'p_local', serverUrl: 'http://127.0.0.1:9300', token: 't1', networkId: 'n1' };
  const s2 = { profileId: 'p_remote', serverUrl: 'https://hub.anet.sh', token: 't2', networkId: 'n2' };
  assert.equal(sameSessionSnapshot(s1, { ...s1 }), true);
  assert.equal(sameSessionSnapshot(s1, s2), false);
  assert.equal(sameSessionSnapshot(s1, { ...s1, token: 't1_refreshed' }), false);
  assert.equal(sameSessionSnapshot(s1, { ...s1, networkId: 'n_fixed' }), false);

  assert.equal(shouldApplySessionEvent(SETTINGS_WINDOW_LABEL, { source: SETTINGS_WINDOW_LABEL }), false);
  assert.equal(shouldApplySessionEvent('main', { source: 'main' }), false);
  assert.equal(shouldApplySessionEvent(SETTINGS_WINDOW_LABEL, { source: 'main' }), true);
  assert.equal(shouldApplySessionEvent('main', { source: SETTINGS_WINDOW_LABEL }), true);
  assert.equal(shouldApplySessionEvent(SETTINGS_WINDOW_LABEL, {}), true);
});

await test('bilingual 401/403/relogin copy and SettingsScreen / AgentOrgScreen wiring are in place', () => {
  for (const key of ['agentOrg.reason.unauthorized', 'agentOrg.reason.forbidden', 'agentOrg.relogin'] as const) {
    const pair = (agentOrgTranslations as Record<string, readonly string[]>)[key];
    assert(Array.isArray(pair) && pair.length === 2 && pair[0].length > 0 && pair[1].length > 0, `missing zh/en for ${key}`);
    assert(!pair[0].includes('没有保存成功') && !pair[1].toLowerCase().includes('save'));
  }
  const settings = readFileSync(new URL('./SettingsScreen.tsx', import.meta.url), 'utf8').replace(/\r\n/g, '\n');
  const orgScreen = readFileSync(new URL('./AgentOrgScreen.tsx', import.meta.url), 'utf8').replace(/\r\n/g, '\n');
  assert(settings.includes('resolveEffectiveOrgNetworkId(d, cfg.networkId)'), 'SettingsScreen aligns org networkId via resolveEffectiveOrgNetworkId');
  assert(settings.includes('AgentOrgErrorActionsContext.Provider value={orgErrorActions}') && settings.includes('forgetAuthMeFor(cfg)'), 'SettingsScreen wires retry session refresh and relogin');
  assert(orgScreen.includes('testID="agent-org-relogin"') && orgScreen.includes("t('agentOrg.reason.unauthorized')"), 'AgentOrgScreen renders 401 guidance and relogin action');
});

console.log(`\nSUMMARY: ${passed}/${passed + failed} passed`);
if (failed > 0) process.exit(1);
