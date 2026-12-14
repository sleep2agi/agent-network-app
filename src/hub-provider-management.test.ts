import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  EMPTY_HUB_PROVIDER,
  buildHubProviderPendingSaveIntent,
  checkHubProviderTestRevisionBinding,
  classifyHubProviderSaveTestOutcome,
  deleteHubProviderVersionCacheForId,
  hubProviderInput,
  hubProviderScopeIdKey,
  hubProviderVersionCacheKey,
  isValidHubProviderModelId,
  parseHubProvider,
  parseHubProviderCatalog,
  parseHubProviderModelsInput,
  pruneHubProviderVersionCache,
  reconcileUnconfirmedHubProviderSave,
  resolveHubProviderTestAvailability,
  sanitizeHubProviderKey,
  shouldTriggerPostSaveTest,
  toggleHubProviderModel,
  validateHubProviderForm,
} from './hub-provider-management';
import {
  formatProbeDiagnostic,
  parseHubProviderTestResult,
} from './hub-provider-diagnostics';
import {
  HUB_PROVIDER_PRESETS,
  applyHubProviderPreset,
  buildHubProviderSummary,
  detectHubProviderPresetId,
  extractHubProviderHostname,
  findExactMatchingHubProviderPreset,
  matchesHubProviderPresetDefaults,
  sameHubProviderEndpoint,
} from './hub-provider-presets';
import { setLanguagePreference, t as translate } from './i18n';
import './i18n-hub-provider-management';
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

  // Cross-endpoint security (#6207): switching from a populated endpoint to custom or another endpoint CLEARS credentials
  const clearedToCustom = applyHubProviderPreset({ ...deepseek, key: 'TEST-ONLY-key', secretKeyRef: 'OLD_SECRET' }, 'custom');
  assert.equal(clearedToCustom.id, '');
  assert.equal(clearedToCustom.label, '');
  assert.equal(clearedToCustom.baseUrl, '');
  assert.equal(clearedToCustom.models, '');
  assert.equal(clearedToCustom.key, '');
  assert.equal(clearedToCustom.secretKeyRef, undefined);

  const switchedToOpenAI = applyHubProviderPreset({ ...deepseek, key: 'TEST-ONLY-ds-key' }, 'openai');
  assert.equal(switchedToOpenAI.baseUrl, 'https://api.openai.com/v1');
  assert.equal(switchedToOpenAI.key, '');
  assert.equal(switchedToOpenAI.secretKeyRef, undefined);

  // Re-applying the SAME endpoint (case-insensitive scheme/host, trailing slash normalized) preserves credentials
  const sameEndpointReapply = applyHubProviderPreset(
    { ...deepseek, baseUrl: 'HTTPS://API.DEEPSEEK.COM/v1/', key: 'TEST-ONLY-ds-key' },
    'deepseek',
  );
  assert.equal(sameEndpointReapply.key, 'TEST-ONLY-ds-key');

  // Path case difference is treated as a DIFFERENT endpoint and clears credentials
  const diffPathCase = applyHubProviderPreset(
    { ...deepseek, baseUrl: 'https://api.deepseek.com/V1', key: 'TEST-ONLY-ds-key' },
    'deepseek',
  );
  assert.equal(diffPathCase.key, '');

  // Editing an existing provider (revision > 0) preserves locked id and revision; changing endpoint clears old credentials
  const editing = { ...EMPTY_HUB_PROVIDER, id: 'my-existing-id', label: 'Old', baseUrl: 'https://old.example/v1', models: 'm1', revision: 3, secretKeyRef: 'OLD_REF' };
  const editedPreset = applyHubProviderPreset(editing, 'deepseek');
  assert.equal(editedPreset.id, 'my-existing-id');
  assert.equal(editedPreset.revision, 3);
  assert.equal(editedPreset.baseUrl, 'https://api.deepseek.com/v1');
  assert.equal(editedPreset.key, '');
  assert.equal(editedPreset.secretKeyRef, undefined);
  const editedCustom = applyHubProviderPreset(editing, 'custom');
  assert.equal(editedCustom.id, 'my-existing-id');
  assert.equal(editedCustom.revision, 3);
  assert.equal(editedCustom.baseUrl, 'https://old.example/v1');
  assert.equal(editedCustom.secretKeyRef, 'OLD_REF');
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
test('strict 6-field preset match requires exact id, localized label, path-case URL, ordered models, protocol, enabled', () => {
  const ds = applyHubProviderPreset(EMPTY_HUB_PROVIDER, 'deepseek');
  assert.equal(matchesHubProviderPresetDefaults(ds, 'deepseek'), true);
  assert.equal(findExactMatchingHubProviderPreset(ds), 'deepseek');

  // Accepts built-in zh/en localized labels (e.g. DashScope & Zhipu) and case-insensitive host + trailing slash
  const dashZh = applyHubProviderPreset(EMPTY_HUB_PROVIDER, 'dashscope', { label: '阿里云百炼' });
  const dashEn = applyHubProviderPreset(EMPTY_HUB_PROVIDER, 'dashscope', { label: 'Alibaba DashScope' });
  assert.equal(findExactMatchingHubProviderPreset({ ...dashZh, baseUrl: 'HTTPS://DASHSCOPE.ALIYUNCS.COM/compatible-mode/v1/' }), 'dashscope');
  assert.equal(findExactMatchingHubProviderPreset(dashEn), 'dashscope');

  // Any single difference across the 6 fields MUST NOT match (forces Advanced Settings expanded on edit)
  assert.equal(findExactMatchingHubProviderPreset({ ...ds, id: 'deepseek-alt' }), null);
  assert.equal(findExactMatchingHubProviderPreset({ ...ds, id: 'DeepSeek' }), null);
  assert.equal(findExactMatchingHubProviderPreset({ ...ds, label: 'My DeepSeek' }), null);
  assert.equal(findExactMatchingHubProviderPreset({ ...ds, baseUrl: 'https://api.deepseek.com/V1' }), null);
  assert.equal(findExactMatchingHubProviderPreset({ ...ds, baseUrl: 'https://proxy.example.com/v1' }), null);
  assert.equal(findExactMatchingHubProviderPreset({ ...ds, models: 'deepseek-reasoner, deepseek-chat' }), null);
  assert.equal(findExactMatchingHubProviderPreset({ ...ds, models: 'deepseek-chat' }), null);
  assert.equal(findExactMatchingHubProviderPreset({ ...ds, models: 'deepseek-chat, deepseek-reasoner, deepseek-chat' }), null);
  assert.equal(findExactMatchingHubProviderPreset({ ...ds, protocol: 'openai-responses' }), null);
  assert.equal(findExactMatchingHubProviderPreset({ ...ds, enabled: false }), null);

  // Chip detection by URL still highlights deepseek even when other fields changed — proves detection != folding
  assert.equal(detectHubProviderPresetId({ ...ds, models: 'custom-model' }), 'deepseek');
  assert.equal(sameHubProviderEndpoint('https://API.deepseek.com/v1/', 'https://api.deepseek.com/v1'), true);
  assert.equal(sameHubProviderEndpoint('https://api.deepseek.com/V1', 'https://api.deepseek.com/v1'), false);
  assert.equal(extractHubProviderHostname('https://gateway.example.test:8443/v1'), 'gateway.example.test:8443');
});
test('live preset summary reflects full vs compact models, official vs custom host, modified and disabled states', () => {
  setLanguagePreference('zh');
  const ds = applyHubProviderPreset(EMPTY_HUB_PROVIDER, 'deepseek');
  const desktopSummary = buildHubProviderSummary(ds, { narrow: false, referencePresetId: 'deepseek', translate });
  assert.equal(desktopSummary.text, 'DeepSeek · deepseek-chat, deepseek-reasoner · 官方地址');

  const narrowSummary = buildHubProviderSummary(ds, { narrow: true, referencePresetId: 'deepseek', translate });
  assert.equal(narrowSummary.text, 'DeepSeek · 2 个模型 · 官方地址');

  const modifiedHostSummary = buildHubProviderSummary(
    { ...ds, baseUrl: 'http://gateway.corp.test:8080/v1', enabled: false },
    { narrow: false, referencePresetId: 'deepseek', translate },
  );
  assert.equal(modifiedHostSummary.isOfficialEndpoint, false);
  assert.equal(modifiedHostSummary.isModified, true);
  assert.equal(modifiedHostSummary.isDisabled, true);
  assert.equal(modifiedHostSummary.text, 'DeepSeek · deepseek-chat, deepseek-reasoner · gateway.corp.test:8080 · 已调整 · 未启用');
});
test('field-level validation catches duplicate ID, endpoint-changed re-auth, and aligns with hubProviderInput', () => {
  const ds = applyHubProviderPreset(EMPTY_HUB_PROVIDER, 'deepseek');
  // Missing key on new preset -> key is first error, no advanced errors
  const missingKey = validateHubProviderForm(ds, {
    credentialMode: 'key',
    secretReferences: true,
    secretNames: ['DS_KEY'],
    existingIds: [],
  });
  assert.equal(missingKey.valid, false);
  assert.equal(missingKey.firstErrorField, 'key');
  assert.equal(missingKey.hasAdvancedError, false);
  assert.equal(missingKey.errors.key, 'key_required');

  // Duplicate ID on create
  const dup = validateHubProviderForm({ ...ds, key: 'TEST-ONLY-key' }, {
    credentialMode: 'key',
    secretReferences: true,
    secretNames: ['DS_KEY'],
    existingIds: ['deepseek'],
  });
  assert.equal(dup.valid, false);
  assert.equal(dup.isDuplicateId, true);
  assert.equal(dup.errors.id, 'id_duplicate');

  // Same ID on edit (revision > 0) with unchanged URL is allowed without re-entering key
  const editSameUrl = validateHubProviderForm({ ...ds, revision: 1, key: '' }, {
    credentialMode: 'key',
    secretReferences: true,
    secretNames: ['DS_KEY'],
    existingIds: ['deepseek'],
    requireFreshCredential: false,
  });
  assert.equal(editSameUrl.valid, true);

  // Endpoint changed on edit blocks submission until fresh key or saved ref is provided
  const editChangedUrl = validateHubProviderForm({ ...ds, revision: 1, baseUrl: 'https://proxy.example.test/v1', key: '' }, {
    credentialMode: 'key',
    secretReferences: true,
    secretNames: ['DS_KEY'],
    existingIds: ['deepseek'],
    requireFreshCredential: true,
  });
  assert.equal(editChangedUrl.valid, false);
  assert.equal(editChangedUrl.errors.key, 'key_reenter_endpoint_changed');
  assert.equal(editChangedUrl.firstErrorField, 'key');

  // Error inside collapsed advanced fields reports firstAdvancedErrorField in exact visual order
  const badAdvanced = validateHubProviderForm({ ...ds, key: 'TEST-ONLY-key', baseUrl: 'ftp://bad', models: '' }, {
    credentialMode: 'key',
    secretReferences: true,
    secretNames: ['DS_KEY'],
  });
  assert.equal(badAdvanced.valid, false);
  assert.equal(badAdvanced.hasAdvancedError, true);
  assert.equal(badAdvanced.firstAdvancedErrorField, 'baseUrl');
  assert.equal(badAdvanced.firstErrorField, 'baseUrl');
  assert.equal(badAdvanced.errors.baseUrl, 'base_url_invalid');
  assert.equal(badAdvanced.errors.models, 'models_required');
});
test('serial Save-and-Test state machine gates post-save test strictly and classifies all outcomes', () => {
  assert.equal(resolveHubProviderTestAvailability({ enabled: true, testCapability: 'unknown' }).canSaveAndTest, true);
  assert.equal(resolveHubProviderTestAvailability({ enabled: false, testCapability: 'supported' }).canSaveAndTest, false);
  assert.equal(resolveHubProviderTestAvailability({ enabled: true, testCapability: 'unsupported' }).canSaveAndTest, false);
  assert.equal(resolveHubProviderTestAvailability({ enabled: true, testCapability: 'forbidden' }).canSaveAndTest, false);

  const saved = parseHubProvider({ ...row(), id: 'deepseek', revision: 2, protocol: 'openai-chat-completions', compatible_runtimes: [] })!;
  assert.equal(shouldTriggerPostSaveTest({ mode: 'save_and_test', saved, expectedId: 'deepseek', expectedRevision: 2, testCapability: 'unknown' }), true);
  assert.equal(shouldTriggerPostSaveTest({ mode: 'save_only', saved, expectedId: 'deepseek', expectedRevision: 2, testCapability: 'unknown' }), false);
  assert.equal(shouldTriggerPostSaveTest({ mode: 'save_and_test', saved: null, expectedId: 'deepseek', expectedRevision: 2, testCapability: 'unknown' }), false);
  assert.equal(shouldTriggerPostSaveTest({ mode: 'save_and_test', saved, expectedId: 'deepseek', expectedRevision: 3, testCapability: 'unknown' }), false);
  assert.equal(shouldTriggerPostSaveTest({ mode: 'save_and_test', saved: { ...saved, enabled: false }, expectedId: 'deepseek', expectedRevision: 2, testCapability: 'unknown' }), false);
  assert.equal(shouldTriggerPostSaveTest({ mode: 'save_and_test', saved, expectedId: 'deepseek', expectedRevision: 2, testCapability: 'unsupported' }), false);

  assert.equal(classifyHubProviderSaveTestOutcome({ kind: 'ok', result: { verification: 'verified', probe: { reachable: true, reason: 'ok' } } }), 'verified');
  assert.equal(classifyHubProviderSaveTestOutcome({ kind: 'ok', result: { verification: 'failed', probe: { reachable: false, reason: 'auth_fail' } } }), 'test_failed');
  assert.equal(classifyHubProviderSaveTestOutcome({ kind: 'ok', result: { verification: 'failed', probe: { reachable: false, reason: 'timeout' } } }), 'test_uncertain');
  assert.equal(classifyHubProviderSaveTestOutcome({ kind: 'error' }), 'test_uncertain');
  assert.equal(classifyHubProviderSaveTestOutcome({ kind: 'unsupported' }), 'test_unsupported');
  assert.equal(classifyHubProviderSaveTestOutcome({ kind: 'forbidden' }), 'test_forbidden');

  // R1 #88608: authoritative verification wins over probe.reachable / reason='ok', and revision must match
  assert.equal(
    classifyHubProviderSaveTestOutcome(
      { kind: 'ok', result: { provider_id: 'deepseek', verification: 'failed', probe: { reachable: true, reason: 'ok' }, provider: { id: 'deepseek', revision: 2, verification: 'failed' } } },
      { providerId: 'deepseek', revision: 2 },
    ),
    'test_failed',
  );
  assert.equal(
    classifyHubProviderSaveTestOutcome(
      { kind: 'ok', result: { provider_id: 'deepseek', verification: 'not_checked', probe: { reachable: true, reason: 'ok' }, provider: { id: 'deepseek', revision: 2, verification: 'not_checked' } } },
      { providerId: 'deepseek', revision: 2 },
    ),
    'test_uncertain',
  );
  assert.equal(
    classifyHubProviderSaveTestOutcome(
      { kind: 'ok', result: { provider_id: 'deepseek', verification: 'verified', probe: { reachable: true, reason: 'ok' }, provider: { id: 'deepseek', revision: 3, verification: 'verified' } } },
      { providerId: 'deepseek', revision: 2 },
    ),
    'test_revision_mismatch',
  );
  assert.equal(
    classifyHubProviderSaveTestOutcome(
      { kind: 'ok', result: { provider_id: 'deepseek', verification: 'verified', probe: { reachable: true, reason: 'ok' }, provider: null } },
      { providerId: 'deepseek', revision: 2 },
    ),
    'test_uncertain',
  );
  assert.equal(
    checkHubProviderTestRevisionBinding({ provider_id: 'deepseek', provider: { id: 'deepseek', revision: 2 } }, 'deepseek', 2).status,
    'matched',
  );
  assert.equal(
    checkHubProviderTestRevisionBinding({ provider_id: 'deepseek', provider: { id: 'deepseek', revision: 3 } }, 'deepseek', 2).status,
    'mismatched',
  );

  // formatProbeDiagnostic with authoritativeVerification='failed' never reports green verified
  const failedReachableDiag = formatProbeDiagnostic(
    { reachable: true, endpoint: '/models', http_status: 200, reason: 'ok' },
    translate,
    'Hub rejected verification',
    120,
    'failed',
  );
  assert.equal(failedReachableDiag.tone, 'failed');
  assert.equal(failedReachableDiag.advice, 'Hub rejected verification');

  // parseHubProviderTestResult rejects mismatched embedded provider.id or conflicting provider_revision
  assert.equal(
    parseHubProviderTestResult(
      {
        ok: true,
        network_id: 'net-a',
        provider_id: 'deepseek',
        verification: 'verified',
        verified_at: 100,
        verification_message: 'ok',
        verification_latency_ms: 50,
        probe: { reachable: true, endpoint: '/models', http_status: 200, reason: 'ok' },
        provider: { ...row(), id: 'other-id', revision: 2 },
      },
      'net-a',
      'deepseek',
    ),
    null,
  );
});
test('save_unconfirmed pending intent strips plaintext key and reconciles committed, not_committed, and conflict states', () => {
  const editForm = {
    ...EMPTY_HUB_PROVIDER,
    id: 'deepseek',
    label: 'DeepSeek Pro',
    protocol: 'openai-chat-completions' as const,
    baseUrl: 'https://api.deepseek.com/v1',
    models: 'deepseek-chat, deepseek-reasoner',
    key: 'TEST-ONLY-secret-never-retained',
    revision: 1,
  };
  const intent = buildHubProviderPendingSaveIntent(editForm, 'save_and_test')!;
  assert.equal(intent.id, 'deepseek');
  assert.equal(intent.baseRevision, 1);
  assert.equal(intent.expectedRevision, 2);
  assert.equal('key' in intent, false);

  const remoteCommitted = parseHubProvider({
    ...row(),
    id: 'deepseek',
    label: 'DeepSeek Pro',
    protocol: 'openai-chat-completions',
    baseUrl: 'https://api.deepseek.com/v1',
    models: ['deepseek-chat', 'deepseek-reasoner'],
    revision: 2,
    compatible_runtimes: [],
  })!;
  assert.equal(reconcileUnconfirmedHubProviderSave(intent, null).kind, 'read_failed');
  assert.equal(reconcileUnconfirmedHubProviderSave(intent, [remoteCommitted]).kind, 'committed');

  const remoteUnchanged = { ...remoteCommitted, label: 'DeepSeek Old', revision: 1 };
  assert.equal(reconcileUnconfirmedHubProviderSave(intent, [remoteUnchanged]).kind, 'not_committed');

  const remoteConflictSameRevDiffConfig = { ...remoteCommitted, label: 'Edited by colleague', models: ['other-model'] };
  const conflict1 = reconcileUnconfirmedHubProviderSave(intent, [remoteConflictSameRevDiffConfig]);
  assert.equal(conflict1.kind, 'conflict');
  if (conflict1.kind === 'conflict') assert.equal(conflict1.remote?.revision, 2);

  const remoteConflictNewerRev = { ...remoteCommitted, revision: 3 };
  assert.equal(reconcileUnconfirmedHubProviderSave(intent, [remoteConflictNewerRev]).kind, 'conflict');
});
test('zh/en protocol compatibility copy splits Codex source-switching, OpenCode V2 and legacy daemon honestly', () => {
  setLanguagePreference('zh');
  assert.equal(translate('hubProvider.presetsHint'), '选服务商，填密钥即可');
  const zhCompat = translate('hubProvider.compatibility');
  assert(zhCompat.includes('openai-responses') && zhCompat.includes('openai-chat-completions') && zhCompat.includes('anthropic-messages'));
  assert(zhCompat.includes('旧 Daemon'));

  setLanguagePreference('en');
  assert.equal(translate('hubProvider.presetsHint'), 'Pick a provider and enter a key');
  const enCompat = translate('hubProvider.compatibility');
  assert(enCompat.includes('openai-responses') && enCompat.includes('openai-chat-completions') && enCompat.includes('anthropic-messages'));
  assert(enCompat.includes('Legacy daemon'));
  setLanguagePreference('zh');

  // MiniMax preset uses anthropic-messages; never falsely claims Codex support by brand
  const minimax = HUB_PROVIDER_PRESETS.find(p => p.presetId === 'minimax')!;
  assert.equal(minimax.protocol, 'anthropic-messages');
});
test('scope/id lock keys and scope/id/revision cache helpers isolate scopes and evict stale revisions', () => {
  const scopeA = JSON.stringify(['https://hub-a.example.test', 'net-a']);
  const scopeB = JSON.stringify(['https://hub-b.example.test', 'net-b']);
  assert.equal(hubProviderScopeIdKey('', 'kimi'), null);
  assert.equal(hubProviderScopeIdKey(scopeA, '  '), null);
  assert.notEqual(hubProviderScopeIdKey(scopeA, 'kimi'), hubProviderScopeIdKey(scopeB, 'kimi'));

  // Create mode (revision 0) never binds to a versioned diagnostic/discovered-model cache key
  assert.equal(hubProviderVersionCacheKey(scopeA, 'kimi', 0), null);
  assert.equal(hubProviderVersionCacheKey(scopeA, 'kimi', -1), null);
  const kV2 = hubProviderVersionCacheKey(scopeA, 'kimi', 2)!;
  const kV3 = hubProviderVersionCacheKey(scopeA, 'kimi', 3)!;
  const dsV1 = hubProviderVersionCacheKey(scopeA, 'deepseek', 1)!;
  const otherScopeV2 = hubProviderVersionCacheKey(scopeB, 'kimi', 2)!;
  assert.notEqual(kV2, kV3);
  assert.notEqual(kV2, otherScopeV2);

  // Version bump from v2 -> v3 evicts v2 cache immediately while preserving untouched providers
  const cache = { [kV2]: ['old-v2-model'], [dsV1]: ['deepseek-chat'], [otherScopeV2]: ['other-scope'] };
  const pruned = pruneHubProviderVersionCache(cache, scopeA, [
    { id: 'kimi', revision: 3 },
    { id: 'deepseek', revision: 1 },
  ]);
  assert.equal(kV2 in pruned, false);
  assert.equal(otherScopeV2 in pruned, false);
  assert.deepEqual(pruned[dsV1], ['deepseek-chat']);

  // Deleting all revisions for one provider in scopeA preserves deepseek and scopeB
  const afterDelete = deleteHubProviderVersionCacheForId(
    { [kV2]: 'v2', [kV3]: 'v3', [dsV1]: 'ds', [otherScopeV2]: 'scopeB' },
    scopeA,
    'kimi',
  );
  assert.equal(kV2 in afterDelete, false);
  assert.equal(kV3 in afterDelete, false);
  assert.equal(afterDelete[dsV1], 'ds');
  assert.equal(afterDelete[otherScopeV2], 'scopeB');
});
console.log(`${passed}/15 core tests passed`);
