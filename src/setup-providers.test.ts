import assert from 'node:assert/strict';
import { normalizeModel, modelRequest } from './guided-setup';
import { canSaveModel } from './guided-setup-api';
import { setupHubRequest } from './setup-provider-api';
import { availableSetupProviders, freshSetupModel, initialSetupModel, moreSources, needsKey, primarySources, selectSavedProvider } from './setup-providers';
import type { HubProvider } from './hub-provider-management';

const cfg = { serverUrl: 'https://hub.example.test/', networkId: 'network', token: 'only-an-example' };
for (const source of [...primarySources, ...moreSources]) {
  const raw = freshSetupModel(source);
  const normalized = normalizeModel(raw)!;
  assert(normalized?.model, source);
  assert(needsKey(normalized), source);
  assert(!needsKey({ ...normalized, key: 'fixture-personal' }));
  assert.equal(raw.key, '');
}
assert.equal(modelRequest(normalizeModel(freshSetupModel('minimax'))!, 'Hello', 1200).url,
  'https://api.minimax.cn/anthropic/v1/messages');
assert.equal(modelRequest(normalizeModel(freshSetupModel('deepseek'))!, 'Hello', 1200).url,
  'https://api.deepseek.com/v1/chat/completions');
assert.equal(freshSetupModel('custom').baseUrl, '');
assert.equal(freshSetupModel('local').key, '');
const sample: HubProvider = { id: 'company', label: 'Team', protocol: 'openai-chat-completions', baseUrl: 'https://ai.example.test/v1',
  enabled: true, revision: 6, updated_at: 90, source: 'hub', verification: 'not_checked', credential_present: true,
  models: ['alpha', 'beta'], compatible_runtimes: [], secret_key_ref: 'SHOULD_NOT_APPEAR' };
const catalog = availableSetupProviders([{ ...sample, enabled: false, id: 'off' },
  { ...sample, credential_present: false, id: 'empty' }, sample], ['company', 'off', 'empty']);
assert.deepEqual(catalog.providers.map(p => p.id), ['company', 'empty']);
assert.equal(selectSavedProvider(catalog, 'network', 'off'), null);
assert.equal(selectSavedProvider(catalog, '', 'company'), null);
assert(needsKey(selectSavedProvider(catalog, 'network', 'empty')!));
const configured = normalizeModel(selectSavedProvider(catalog, 'network')!)!;
assert(!needsKey(configured));
assert.equal(initialSetupModel(catalog, 'network').saved?.id, 'company');
assert.equal(initialSetupModel(availableSetupProviders([sample], []), 'network').source, 'deepseek');
assert.equal(initialSetupModel(null, 'network').source, 'deepseek');
assert(!JSON.stringify(configured).includes('SHOULD_NOT_APPEAR'));
assert(!normalizeModel({ ...configured, key: 'unwanted' }));
assert.throws(() => modelRequest(configured, 'test', 12));
assert.throws(() => setupHubRequest({ ...cfg, networkId: 'other' }, configured, { goal: 'test' }));
const req = setupHubRequest(cfg, configured, { goal: 'test' });
assert.equal(req.url, 'https://hub.example.test/api/providers/company/guided-setup?network_id=network');
assert.deepEqual(Object.keys(JSON.parse(req.body)).sort(), ['goal', 'kind', 'language', 'model', 'revision']);
assert.equal(JSON.parse(req.body).revision, 6);
const legacy = selectSavedProvider(availableSetupProviders([sample], undefined), 'network')!;
assert(needsKey(legacy));
assert.throws(() => setupHubRequest(cfg, legacy, { goal: 'test' }));
assert(!canSaveModel(cfg, { ...legacy, key: 'personal-only' }));
console.log('PASS provider presets, scoped catalog, no secret reference or routing override, legacy Hub');
