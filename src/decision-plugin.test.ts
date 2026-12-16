import { strict as assert } from 'node:assert';
import {
  commitSettings, currentDecisions, decisionEvent, decisionSession, disconnectDecisions, readAdvice, readSettings,
  scenes, subscribeDecisions,
} from './decision-plugin';
import { manageDecisions, requestAdvice } from './decision-plugin-api';

const cfg = { serverUrl: 'https://hub.example.test/', networkId: 'network-A', token: 'utok_fixture' };
const other = { ...cfg, networkId: 'network-B' };
const features = { assignment: true, skill: true, group: true, review: false };
const active = { revision: 'r1', features, engine: 'local' as const };
const hello = { type: 'connected', user: true, network_id: cfg.networkId };
const admin = { ...hello, decision_access: 'admin', decision_revision: 'r1', decisions: active };
const changed = { type: 'decision_plugin_changed', network_id: cfg.networkId, decision_revision: 'r2', decisions: null };
const reset = () => disconnectDecisions(cfg);
const answer = { ok: true, scene: 'group', network_id: cfg.networkId, revision: 'r1', count: 2, candidate: { id: 'node', label: 'Alice', detail: 'Android' } };
const settings = { ...active, enabled: true, installed: true, project: '', configured: { jev: false, gemini: false } };
let events = 0;
const stop = subscribeDecisions(() => events++);

// Old Hub, unrelated streams, and unauthorised changes are inert.
decisionEvent(cfg, hello);
decisionEvent(cfg, { ...admin, user: false });
decisionEvent(other, admin);
decisionEvent(cfg, { ...changed, decisions: active, decision_revision: 'r1' });
assert.equal(events, 0);
assert.equal(decisionSession(cfg), null);
decisionEvent(cfg, admin);
decisionEvent(cfg, admin);
assert.equal(events, 1);
assert.equal(currentDecisions(other), null);
assert.equal(currentDecisions({ ...cfg, serverUrl: 'https://other.invalid' }), null);
assert.equal(currentDecisions({ ...cfg, token: 'utok_other' }), null);
assert.deepEqual(currentDecisions({ ...cfg, serverUrl: cfg.serverUrl.slice(0, -1) }), active);

const prior = decisionSession(cfg);
decisionEvent(cfg, changed);
assert.equal(currentDecisions(cfg), null);
assert.throws(() => commitSettings(cfg, prior, settings), /plugin_changed/);
decisionEvent(cfg, { ...admin, decision_access: 'member' });
assert.equal(decisionSession(cfg)?.admin, false);
assert.throws(() => commitSettings(cfg, decisionSession(cfg), settings), /plugin_changed/);
decisionEvent(cfg, hello);
assert.equal(decisionSession(cfg), null);
for (const invalid of [{ ...active, features: {} }, { ...active, engine: 'unknown' }, { ...active, revision: 'mismatch' }]) {
  decisionEvent(cfg, { ...admin, decisions: invalid });
  assert.equal(currentDecisions(cfg), null);
}
const safe = readSettings({ ok: true, admin: true, settings: { ...settings, credential: 'ignored', features: { ...features, extra: 'ignored' } } });
assert.deepEqual(safe, settings);
assert.throws(() => readSettings({ ok: true, admin: false, settings }), /permission_denied/);
for (const scene of scenes) {
  const data = { ...answer, scene, verdict: 'unclear' };
  if (features[scene]) assert.deepEqual(readAdvice(data, active, scene).candidate, answer.candidate);
  else assert.throws(() => readAdvice(data, active, scene), /plugin_changed/);
}
assert.throws(() => readAdvice({ ...answer, revision: 'old' }, active, 'group'), /plugin_changed/);
assert.throws(() => readAdvice({ ...answer, count: 0 }, active, 'group'), /invalid_result/);
assert.throws(() => readAdvice({ ...answer, scene: 'review', verdict: 'approve' }, {
  ...active, features: { ...features, review: true },
}, 'review'), /invalid_result/);

// The real request adapter uses the selected provider snapshot. Simulate a
// remote disable before fetch returns. No fallback or business writes.
const savedFetch = globalThis.fetch;
let requests = 0;
try {
  const signal = new AbortController().signal;
  const input = { text: 'Android', group_id: 'group-1' };
  globalThis.fetch = (async (url, init) => {
    requests++;
    assert.equal(String(url), 'https://hub.example.test/api/plugins/decisions?network_id=network-A');
    assert.equal(init?.method, 'POST');
    assert.equal(init?.redirect, 'error');
    assert.deepEqual(JSON.parse(String(init?.body)), { ...input, revision: 'r1', scene: 'group', confirm_engine: 'local' });
    if (requests === 2) decisionEvent(cfg, changed);
    return Response.json(answer);
  }) as typeof fetch;
  reset();
  await assert.rejects(manageDecisions(cfg, { action: 'install' }, signal), /permission_denied/);
  await assert.rejects(requestAdvice(cfg, active, 'group', input, signal), /plugin_changed/);
  assert.equal(requests, 0);
  decisionEvent(cfg, admin);
  const live = currentDecisions(cfg)!;
  assert.deepEqual((await requestAdvice(cfg, live, 'group', input, signal)).candidate, answer.candidate);
  await assert.rejects(requestAdvice(cfg, live, 'group', input, signal), /plugin_changed/);
  await assert.rejects(requestAdvice(cfg, live, 'group', input, signal), /plugin_changed/);
  assert.equal(requests, 2);
  reset();
  decisionEvent(cfg, { ...changed, decisions: active });
  assert.equal(decisionSession(cfg), null);
} finally { globalThis.fetch = savedFetch; stop(); reset(); }
console.log('PASS decision plugin lifecycle, scopes, stale response and no action when off');
