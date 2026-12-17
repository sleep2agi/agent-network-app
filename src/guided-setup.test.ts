import assert from 'node:assert/strict';
import { setLanguagePreference } from './i18n';
import { createRequirementBody, requirementFromHub } from './requirements-hub';
import { canSaveModel, matchesPlan } from './guided-setup-api';
import {
  availableTargets, containsCredential, draftPrompt, handoff, modelRequest, modelText, normalizeModel,
  parsePlan, planPrompt, recipes, templatePlan, validPlan, type SetupModel,
} from './guided-setup';

const cfg = { serverUrl: 'https://hub.example.test', networkId: 'one', token: 'hub-fixture-only' };
const custom: SetupModel = { protocol: 'openai-chat-completions', baseUrl: 'http://127.0.0.1:11434/v1/chat/completions', model: 'qwen:35b', key: '' };
const cloud: SetupModel = { ...custom, baseUrl: 'https://ai.example.test/v1/', key: 'sample-credential' };
assert.equal(normalizeModel(custom)?.baseUrl, 'http://127.0.0.1:11434/v1');
assert.equal(normalizeModel({ ...custom, baseUrl: 'http://192.168.4.2:8080/v1' })?.model, custom.model);
assert.equal(normalizeModel({ ...cloud, baseUrl: 'https://ai.example.test' })?.baseUrl, 'https://ai.example.test/v1');
for (const baseUrl of ['http://remote.example.test', 'http://10.0.2.2:11434', 'http://127.0.0.1.evil.test',
  'https://user:pass@host', 'ftp://host', 'https://host/v1?key=value', 'https://host/v1#x', 'https://host/v1/messages']) {
  assert.equal(normalizeModel({ ...cloud, baseUrl }), null);
}
for (const model of ['../x', '', 'a,b']) assert.equal(normalizeModel({ ...cloud, model }), null);
assert.equal(normalizeModel({ ...cloud, key: 'abc\ndef' }), null);
assert.equal(canSaveModel(cfg, custom), false);
assert.equal(canSaveModel(cfg, cloud), true);
assert.equal(canSaveModel({ ...cfg, serverUrl: 'http://public.example.test' }, cloud), false);

for (const protocol of ['openai-chat-completions', 'openai-responses', 'anthropic-messages'] as const) {
  const m = normalizeModel({ ...cloud, protocol })!;
  const req = modelRequest(m, planPrompt('Draft my newsletter'), 1200);
  const message = 'A short plan';
  const body = JSON.parse(req.body);
  assert(!req.url.includes(m.key) && !req.body.includes(m.key) && !JSON.stringify(req).includes(cfg.token));
  assert.equal(body.model, m.model);
  if (protocol === 'openai-responses') {
    assert(req.url.endsWith('/v1/responses') && body.input && body.store === false);
    assert.equal(modelText({ output: [{ content: [{ type: 'output_text', text: message }] }] }, protocol), message);
  } else if (protocol === 'anthropic-messages') {
    assert(req.url.endsWith('/v1/messages') && req.headers['x-api-key'] === m.key && !req.headers.Authorization);
    assert.equal(modelText({ content: [{ type: 'thinking', text: 'hidden' }, { type: 'text', text: message }] }, protocol), message);
  } else {
    assert(req.url.endsWith('/v1/chat/completions') && body.messages[0].role === 'user' && req.headers.Authorization === 'Bearer ' + m.key);
    assert.equal(modelText({ choices: [{ message: { content: message } }] }, protocol), message);
    assert(!modelText({ choices: [{ message: { content: message }, finish_reason: 'length' }] }, protocol));
  }
}
assert(containsCredential('password=foo', ''));
assert(containsCredential(cloud.key, cloud.key));
const payload = { title: 'My task', steps: ['First', 'Second', 'Third'] };
const plan = parsePlan(JSON.stringify({ ...payload, to: 'other', owner: 'admin', goal: 'change it' }), 'My goal', '')!;
assert.deepEqual(plan, { ...payload, goal: 'My goal' });
for (const bad of ['{}', 'not json', '{"title":"t","steps":[1,2,3]}', JSON.stringify({ ...payload, title: cloud.key }),
  JSON.stringify({ ...payload, steps: ['same', 'same', 'third'] }), JSON.stringify({ ...payload, steps: Array(6).fill('step') })]) {
  assert.equal(parsePlan(bad, 'goal', cloud.key), null);
}
for (const lang of ['zh', 'en'] as const) {
  setLanguagePreference(lang);
  for (const r of recipes) {
    const item = templatePlan(r, '');
    assert(validPlan(item, '') && !JSON.stringify(item).includes('setup.'));
    assert(draftPrompt(item, ['outline']).includes(item.steps[1]) && draftPrompt(item, ['outline']).includes('outline'));
    assert(handoff(item, 12).includes('#12'));
  }
}

const input = { name: plan.title, assignee: '', due: '', priority: 'normal' as const };
const old = createRequirementBody(cfg, input);
assert(!('description' in old) && !('checklist' in old));
const body = createRequirementBody(cfg, { ...input, description: plan.goal, checklist: plan.steps, clientId: 'same-id' });
assert.equal(body.client_id, 'same-id');
assert.equal(body.network_id, 'one');
assert.deepEqual(body.checklist, plan.steps.map(text => ({ text, done: false })));
const row = requirementFromHub({ id: 'req_example', ...JSON.parse(JSON.stringify(body)), checklist: plan.steps.map((text, id) => ({ id: String(id), text })) })!;
assert(matchesPlan(row, plan) && !matchesPlan({ ...row, checklist: [] }, plan) && !matchesPlan({ ...row, name: 'other' }, plan));

const nodes = ['ok', 'foreign', 'offline', 'host', 'changed'].map(alias => ({ alias, node_id: alias, role: alias === 'host' ? 'host_supervisor' : 'agent' }));
const sessions = nodes.map(n => ({ ...n, alias: n.alias === 'changed' ? 'someone-else' : n.alias,
  network_id: n.alias === 'foreign' ? 'two' : 'one', status: n.alias === 'offline' ? 'offline' : 'idle' }));
assert.deepEqual(availableTargets('one', sessions, nodes).map(x => x.alias), ['ok']);
const light = sessions.map(row => ({ ...row, node_id: undefined }));
assert.deepEqual(availableTargets('one', light, nodes).map(x => x.id), ['ok']);
assert.deepEqual(availableTargets('one', light, [...nodes, { alias: 'ok', node_id: 'collision' }]), []);
assert.deepEqual(availableTargets('one', [...light, light[0]], nodes), []);
console.log('guided setup: protocols, privacy, templates, dispatch scope, checklist creation and receipts passed');
