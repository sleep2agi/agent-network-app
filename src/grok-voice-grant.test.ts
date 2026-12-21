import assert from 'node:assert/strict';
import { captureSpeech, getHubVoiceSnapshot, hasHubVoiceSettings, hubVoiceReady, refreshHubVoiceConfig, setActiveHubVoiceConfig } from './hub-voice';
import { issueGrokVoice, runSpeechModel } from './hub-speech-api';
import { GROK_HOST, GROK_MODEL } from './grok-voice';

const cfg = { serverUrl: 'https://example.invalid', networkId: 'net-one', profileId: 'one', token: 'utok_fixture' };
const grant = { available: true, model: GROK_MODEL, host: GROK_HOST, label: 'Example', revision: 'grant-a' };
const secret = 'fixture-temporary-only';
let grok: object | undefined;
let n = 0;
const fetchImpl = async (url: string) => {
  assert.equal(url, cfg.serverUrl + '/api/voice/config?network_id=net-one');
  return { status: 200, json: async () => ({
    ok: true, configured: false, enabled: false, network_id: cfg.networkId, speech: { asr: null, tts: null, grok },
  }) };
};
const refresh = async (value?: object) => {
  grok = value;
  await refreshHubVoiceConfig(cfg, { force: true, fetchImpl });
};
setActiveHubVoiceConfig(cfg, { fetchImpl });
await refresh();
assert.equal(captureSpeech('grok'), null);
for (const candidate of [{ ...grant, available: false }, { ...grant, host: 'other.invalid' }, { ...grant, model: 'chat' }]) {
  await refresh(candidate);
  assert.equal(captureSpeech('grok'), null);
}
await refresh(grant);
const session = captureSpeech('grok')!;
assert.ok(session.current());
assert.ok(hasHubVoiceSettings(getHubVoiceSnapshot()));
assert.equal(hubVoiceReady(), false);
assert.equal(captureSpeech('asr'), null);
const ctl = new AbortController();
const original = globalThis.fetch;
let before: (() => Promise<void>) | undefined;
let override = {};
try {
  globalThis.fetch = (async (url: string, init: RequestInit) => {
    n++;
    assert.equal(url, cfg.serverUrl + '/api/voice/models?network_id=net-one');
    assert.equal(init.method, 'POST');
    assert.equal(init.redirect, 'error');
    assert.deepEqual(JSON.parse(String(init.body)), { channel: 'grok', revision: grant.revision });
    await before?.();
    return Response.json({ ok: true, network_id: cfg.networkId, revision: grant.revision, channel: 'grok',
      client_secret: secret, expires_at: Math.floor(Date.now() / 1000) + 60, ...override });
  }) as typeof fetch;
  await assert.rejects(runSpeechModel(session, 'private', ctl.signal));
  assert.equal(n, 0);
  assert.equal(await issueGrokVoice(session, ctl.signal), secret);
  assert.ok(!JSON.stringify(getHubVoiceSnapshot()).includes(secret));
  for (override of [{ channel: 'tts' }, { revision: 'other' }, { network_id: 'other' }, { expires_at: 5 },
    { client_secret: 'invalid token with spaces' }]) await assert.rejects(issueGrokVoice(session, ctl.signal));
  override = {};
  before = async () => refresh({ ...grant, revision: 'grant-b' });
  await assert.rejects(issueGrokVoice(session, ctl.signal), /voice_changed/);
  const calls = n;
  await assert.rejects(issueGrokVoice(session, ctl.signal));
  assert.equal(n, calls);
  await refresh(grant);
  const second = captureSpeech('grok')!;
  before = async () => { setActiveHubVoiceConfig(null); };
  await assert.rejects(issueGrokVoice(second, ctl.signal));
  assert.equal(second.current(), false);
} finally {
  globalThis.fetch = original;
  setActiveHubVoiceConfig(null);
}
console.log('PASS Grok call credentials, late rotation, switch, malformed grant, no speech or key fallback');
