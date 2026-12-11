import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  EMPTY_HUB_PROVIDER,
  hubProviderInput,
  isValidHubProviderModelId,
  parseHubProvider,
  parseHubProviderCatalog,
  parseHubProviderModelsInput,
  sanitizeHubProviderKey,
  toggleHubProviderModel,
} from './hub-provider-management';
import {
  HUB_PROVIDER_PRESETS,
  applyHubProviderPreset,
  detectHubProviderPresetId,
} from './hub-provider-presets';
let passed = 0;
const test = (name: string, fn: () => void) => { fn(); passed++; console.log(`PASS ${name}`); };
const row = () => ({ id: 'shared', label: 'Shared', enabled: true, protocol: 'openai-responses', baseUrl: 'https://api.example.test/v1',
  models: ['model-a'], revision: 1, updated_at: 100, source: 'hub', credential_present: true, verification: 'not_checked', compatible_runtimes: ['codex-tui'] });
test('new config requires key; edit can omit it, models and protocol remain exact', () => {
  const f = { ...EMPTY_HUB_PROVIDER, id: 'shared', label: ' Shared ', baseUrl: 'https://api.example.test/v1', models: 'model-a, model-b', key: 'TEST-ONLY-key' };
  assert.deepEqual(hubProviderInput(f)?.models, ['model-a', 'model-b']); assert.equal(hubProviderInput(f)?.label, 'Shared');
  assert.equal(hubProviderInput({ ...f, key: '' }), null);
  assert(!('key' in hubProviderInput({ ...f, key: '', revision: 1 })!));
  assert.equal(hubProviderInput({ ...f, protocol: 'openai-chat-completions' })?.protocol, 'openai-chat-completions');
  assert.equal(hubProviderInput({ ...f, baseUrl: 'http://api.example.test/v1' })?.baseUrl, 'http://api.example.test/v1');
  assert(parseHubProvider({ ...row(), baseUrl: 'http://api.example.test/v1' }));
  for (const baseUrl of ['ftp://api.example.test', 'https://api.example.test?key=fake', 'https://user:pass@api.example.test', 'http://user:pass@api.example.test']) assert.equal(hubProviderInput({ ...f, baseUrl }), null);
});
test('catalog pins network, metadata, revision and adapter capabilities', () => {
  const catalog = { ok: true, network_id: 'net-a', source: 'hub', providers: [row()] };
  const rows = parseHubProviderCatalog(catalog, 'net-a')!; assert.equal(rows.length, 1);
  catalog.providers[0].label = 'changed'; assert.equal(rows[0].label, 'Shared');
  assert.equal(parseHubProviderCatalog(catalog, 'net-b'), null);
  assert.equal(parseHubProviderCatalog({ ...catalog, providers: [row(), row()] }, 'net-a'), null);
  for (const patch of [{ key: 'TEST-ONLY-key' }, { revision: 0 }, { verification: 'unknown_status' }, { verified_at: -1 }, { verification_latency_ms: -5 }, { id: null }, { label: null }, { compatible_runtimes: ['opencode-v2'] }]) assert.equal(parseHubProvider({ ...row(), ...patch }), null);
  const verifiedRow = parseHubProvider({
    ...row(),
    verification: 'verified',
    verified_at: 1700000001000,
    verification_message: 'Connected via /models',
    verification_latency_ms: 240,
  });
  assert(verifiedRow && verifiedRow.verification === 'verified' && verifiedRow.verification_latency_ms === 240 && verifiedRow.verified_at === 1700000001000);
  const failedRow = parseHubProvider({ ...row(), verification: 'failed', verification_message: 'Authentication failed' });
  assert(failedRow && failedRow.verification === 'failed' && failedRow.verification_message === 'Authentication failed');
  const notCheckedRow = parseHubProvider({
    ...row(),
    verification: 'not_checked',
    verified_at: 1700000002000,
    verification_message: 'Custom host is not in the Hub probe allowlist; save succeeds, verify on target node instead',
    verification_latency_ms: 3,
  });
  assert(notCheckedRow && notCheckedRow.verification === 'not_checked' && notCheckedRow.verification_message?.includes('allowlist'));
  assert(parseHubProvider({ ...row(), protocol: 'anthropic-messages', compatible_runtimes: [] }));
});
test('key input paste safety trims edge spaces, newlines and invisible chars while rejecting embedded whitespace', () => {
  assert.equal(sanitizeHubProviderKey('  \n\t\uFEFF\u200BTEST-ONLY-key\r\n \u200B '), 'TEST-ONLY-key');
  const form = { ...EMPTY_HUB_PROVIDER, id: 'shared', label: 'Shared', baseUrl: 'https://api.example.test/v1', models: 'model-a', key: ' \n\uFEFFTEST-ONLY-key\r\n ' };
  assert.equal(hubProviderInput(form)?.key, 'TEST-ONLY-key');
  assert.equal(hubProviderInput({ ...form, key: '   \n\t  ' }), null);
  assert.equal(hubProviderInput({ ...form, key: 'TEST ONLY key' }), null);
  assert.equal(hubProviderInput({ ...form, key: 'TEST\nONLY' }), null);
});
test('saved-key references accept only names, never a mixed plaintext key', () => {
  const form = { ...EMPTY_HUB_PROVIDER, id: 'shared', label: 'Shared', baseUrl: 'https://api.example.test/v1', models: 'model-a', secretKeyRef: 'SHARED_API_KEY' };
  assert.equal(hubProviderInput(form)?.secretKeyRef, 'SHARED_API_KEY');
  assert(!('key' in hubProviderInput(form)!));
  assert.equal(hubProviderInput({ ...form, key: 'TEST-ONLY-key' }), null);
  assert.equal(hubProviderInput({ ...form, secretKeyRef: '../other' }), null);
  assert.equal(parseHubProvider({ ...row(), secret_key_ref: 'SHARED_API_KEY' })?.secret_key_ref, 'SHARED_API_KEY');
  assert.equal(parseHubProvider({ ...row(), secret_key_ref: 'lower-case' }), null);
});
test('both live routes select the real scoped page, not demo storage', () => {
  const app = readFileSync(new URL('../App.tsx', import.meta.url), 'utf8');
  const pending = readFileSync(new URL('./HubPendingScreen.tsx', import.meta.url), 'utf8');
  assert(app.includes("screen.name === 'hubProviders' ? <HubProviderManagementScreen cfg={cfg}"));
  assert(pending.includes("if (tab === 'provider') return <HubProviderManagementScreen cfg={cfg}"));
  const screen = readFileSync(new URL('./HubProviderManagementScreen.tsx', import.meta.url), 'utf8');
  assert(!/demo|localStorage|AsyncStorage|simulateProvider/.test(screen));
  assert(screen.includes('key={JSON.stringify([cfg.serverUrl, cfg.networkId, cfg.token])}'));
  assert(screen.includes('hub-provider-presets'));
  assert(screen.includes('applyHubProviderPreset'));
});
test('slash-namespaced model IDs are accepted while unsafe slash/traversal/control inputs are rejected', () => {
  for (const valid of [
    'gpt-4.1',
    'deepseek-chat',
    'anthropic/claude-sonnet-4-5',
    'deepseek/deepseek-chat',
    'meta-llama/llama-3.3-70b-instruct:free',
    'openai/gpt-4.1-mini',
    'org/family/model-v1.2',
  ]) {
    assert.equal(isValidHubProviderModelId(valid), true, `expected valid: ${valid}`);
  }
  for (const invalid of [
    '',
    '/anthropic/claude-sonnet-4-5',
    'anthropic/claude-sonnet-4-5/',
    'anthropic//claude-sonnet-4-5',
    '../claude',
    'anthropic/..',
    'anthropic/../openai',
    'a..b',
    'anthropic/.hidden',
    'anthropic/claude\x00',
    'anthropic/claude\n',
    'anthropic/ claude',
    'a'.repeat(101),
  ]) {
    assert.equal(isValidHubProviderModelId(invalid), false, `expected invalid: ${JSON.stringify(invalid)}`);
  }
  const f = {
    ...EMPTY_HUB_PROVIDER,
    id: 'openrouter',
    label: 'OpenRouter',
    protocol: 'openai-chat-completions' as const,
    baseUrl: 'https://openrouter.ai/api/v1',
    models: 'anthropic/claude-sonnet-4-5, deepseek/deepseek-chat',
    secretKeyRef: 'OPENROUTER_API_KEY',
  };
  assert.deepEqual(hubProviderInput(f)?.models, ['anthropic/claude-sonnet-4-5', 'deepseek/deepseek-chat']);
  assert.equal(hubProviderInput({ ...f, models: '/bad-leading' }), null);
  assert.equal(hubProviderInput({ ...f, models: 'bad-trailing/' }), null);
  assert.equal(hubProviderInput({ ...f, models: 'bad//double' }), null);
  assert.equal(hubProviderInput({ ...f, models: 'bad/../traversal' }), null);
  assert(parseHubProvider({
    ...row(),
    protocol: 'openai-chat-completions',
    compatible_runtimes: [],
    models: ['anthropic/claude-sonnet-4-5', 'deepseek/deepseek-chat'],
  }));
});
test('9 provider presets prefill valid editable forms and preserve credentials / locked edit ID', () => {
  assert.equal(HUB_PROVIDER_PRESETS.length, 9);
  assert.deepEqual(
    HUB_PROVIDER_PRESETS.map(p => p.presetId),
    ['openai', 'anthropic', 'deepseek', 'openrouter', 'dashscope', 'kimi', 'minimax', 'zhipu', 'custom'],
  );
  const expected: Record<string, { protocol: string; baseUrl: string }> = {
    openai: { protocol: 'openai-responses', baseUrl: 'https://api.openai.com/v1' },
    anthropic: { protocol: 'anthropic-messages', baseUrl: 'https://api.anthropic.com' },
    deepseek: { protocol: 'openai-chat-completions', baseUrl: 'https://api.deepseek.com/v1' },
    openrouter: { protocol: 'openai-chat-completions', baseUrl: 'https://openrouter.ai/api/v1' },
    dashscope: { protocol: 'openai-chat-completions', baseUrl: 'https://dashscope.aliyuncs.com/compatible-mode/v1' },
    kimi: { protocol: 'openai-chat-completions', baseUrl: 'https://api.moonshot.cn/v1' },
    minimax: { protocol: 'anthropic-messages', baseUrl: 'https://api.minimaxi.com/anthropic' },
    zhipu: { protocol: 'openai-chat-completions', baseUrl: 'https://open.bigmodel.cn/api/paas/v4' },
  };
  for (const [presetId, spec] of Object.entries(expected)) {
    const applied = applyHubProviderPreset(
      { ...EMPTY_HUB_PROVIDER, secretKeyRef: 'MY_VAULT_KEY' },
      presetId as any,
    );
    assert.equal(applied.protocol, spec.protocol, presetId);
    assert.equal(applied.baseUrl, spec.baseUrl, presetId);
    assert.equal(applied.secretKeyRef, 'MY_VAULT_KEY', `${presetId} preserves secretKeyRef`);
    assert(hubProviderInput(applied) !== null, `${presetId} produces valid hubProviderInput with Vault key`);
    assert(hubProviderInput({ ...applied, secretKeyRef: undefined, key: 'TEST-ONLY-key' }) !== null, `${presetId} produces valid hubProviderInput with API key`);
    assert.equal(detectHubProviderPresetId(applied), presetId);
  }
  const deepseek = applyHubProviderPreset(EMPTY_HUB_PROVIDER, 'deepseek');
  assert(deepseek.models.includes('deepseek-chat') && deepseek.models.includes('deepseek-reasoner'));
  const openrouter = applyHubProviderPreset(EMPTY_HUB_PROVIDER, 'openrouter');
  assert(openrouter.models.includes('/'));

  // Custom preset clears template fields on new form while preserving credentials
  const cleared = applyHubProviderPreset({ ...deepseek, key: 'TEST-ONLY-key' }, 'custom');
  assert.equal(cleared.id, '');
  assert.equal(cleared.label, '');
  assert.equal(cleared.baseUrl, '');
  assert.equal(cleared.models, '');
  assert.equal(cleared.key, 'TEST-ONLY-key');

  // Editing an existing provider (revision > 0) preserves locked id and revision
  const editing = { ...EMPTY_HUB_PROVIDER, id: 'my-existing-id', label: 'Old', baseUrl: 'https://old.example/v1', models: 'm1', revision: 3 };
  const editedPreset = applyHubProviderPreset(editing, 'deepseek');
  assert.equal(editedPreset.id, 'my-existing-id');
  assert.equal(editedPreset.revision, 3);
  assert.equal(editedPreset.baseUrl, 'https://api.deepseek.com/v1');
  const editedCustom = applyHubProviderPreset(editing, 'custom');
  assert.equal(editedCustom.id, 'my-existing-id');
  assert.equal(editedCustom.revision, 3);
  assert.equal(editedCustom.baseUrl, 'https://old.example/v1');
});
test('discovered model toggle helper adds/removes slash models cleanly while ignoring invalid IDs', () => {
  assert.deepEqual(parseHubProviderModelsInput('anthropic/claude-sonnet-4-5，deepseek/deepseek-chat\nanthropic/claude-sonnet-4-5'), [
    'anthropic/claude-sonnet-4-5',
    'deepseek/deepseek-chat',
  ]);
  const added = toggleHubProviderModel('', 'anthropic/claude-sonnet-4-5');
  assert.equal(added, 'anthropic/claude-sonnet-4-5');
  const addedSecond = toggleHubProviderModel(added, 'deepseek/deepseek-chat');
  assert.equal(addedSecond, 'anthropic/claude-sonnet-4-5, deepseek/deepseek-chat');
  const removedFirst = toggleHubProviderModel(addedSecond, 'anthropic/claude-sonnet-4-5');
  assert.equal(removedFirst, 'deepseek/deepseek-chat');
  assert.equal(toggleHubProviderModel(removedFirst, '../escape'), removedFirst);
  assert.equal(toggleHubProviderModel(removedFirst, 'bad//model'), removedFirst);
  assert.equal(toggleHubProviderModel(removedFirst, 'has space'), removedFirst);
});
console.log(`${passed}/8 core tests passed`);
