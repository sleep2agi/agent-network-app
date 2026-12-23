// #6690: SpeechPlayback error code clarity (Volcengine 403 not enabled vs 401 auth vs rate_limited/timed_out + console deep-link).
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import type { HubConfig } from './api';
import {
  __resetHubSpeechApiForTest,
  readSpeechErrorCode,
  runSpeechModel,
  speechPlaybackErrorKey,
  type SpeechHttpError,
} from './hub-speech-api';
import {
  __resetHubVoiceForTest,
  captureSpeech,
  refreshHubVoiceConfig,
  setActiveHubVoiceConfig,
} from './hub-voice';
import { setLanguagePreference, t } from './i18n';
import './i18n-hub-voice';
import { __setOpenExternalDeps, openExternal } from './open-external';
import { VOLC_CONSOLE_URL } from './voice-credentials-model';

const read = (rel: string) => readFileSync(new URL(rel, import.meta.url), 'utf8');

async function run() {
  // 1) Pure mapping: known error codes -> exact i18n key; unknown/raw errors -> speech.failed with zero leakage.
  const knownCases: Array<[string, string]> = [
    ['provider_not_enabled', 'speech.provider_not_enabled'],
    ['provider_auth', 'speech.provider_auth'],
    ['rate_limited', 'speech.rate_limited'],
    ['timed_out', 'speech.timed_out'],
    ['permission_denied', 'speech.permission_denied'],
    ['voice_changed', 'speech.voice_changed'],
    ['unsupported', 'speech.unsupported'],
  ];
  for (const [code, expectedKey] of knownCases) {
    assert.equal(readSpeechErrorCode(new Error(code)), code, `Error("${code}") parsed`);
    assert.equal(readSpeechErrorCode({ errorCode: code }), code, `structured { errorCode: "${code}" } parsed`);
    assert.equal(speechPlaybackErrorKey(code), expectedKey, `code "${code}" maps to "${expectedKey}"`);
  }

  for (const unknown of [
    null,
    undefined,
    new Error('provider_failed'),
    new Error('voice_unavailable'),
    new Error('invalid_response'),
    new Error('raw upstream secret token sk-test-12345'),
    { errorCode: 'unknown_legacy_code' },
  ]) {
    const parsed = readSpeechErrorCode(unknown);
    assert.equal(parsed, null, 'unknown or raw error must never pass through as a known code');
    assert.equal(speechPlaybackErrorKey(parsed), 'speech.failed', 'unknown error falls back to speech.failed');
  }

  // 2) End-to-end runSpeechModel error propagation aligned with Hub #6689 /api/voice/tts contract.
  __resetHubSpeechApiForTest();
  __resetHubVoiceForTest();
  const cfg: HubConfig = {
    serverUrl: 'https://hub-tts-6690.example.test',
    token: 'tok_secret_never_leak',
    username: 'admin',
    networkId: 'net_6690',
    profileId: 'p_6690',
  };
  const voiceCfgFetch = async () => ({
    status: 200,
    json: async () => ({
      ok: true,
      enabled: false,
      configured: false,
      voice_tasks_v1: true,
      network_id: 'net_6690',
      speech: {
        asr: null,
        tts: { available: true, label: 'Doubao TTS', model: 'seed-tts-2.0', host: 'openspeech.bytedance.com', revision: 'rev_tts_1' },
      },
    }),
  });

  const realFetch = globalThis.fetch;
  try {
    setActiveHubVoiceConfig(cfg, { fetchImpl: voiceCfgFetch });
    await refreshHubVoiceConfig(cfg, { fetchImpl: voiceCfgFetch, force: true });

    const cases: Array<{
      name: string;
      status: number;
      body: Record<string, unknown> | null;
      expectedCode: string | null;
      expectedKey: string;
    }> = [
      {
        name: 'Volcengine 403 / 45000030 -> Hub 502 provider_not_enabled',
        status: 502,
        body: { ok: false, error: 'provider_not_enabled' },
        expectedCode: 'provider_not_enabled',
        expectedKey: 'speech.provider_not_enabled',
      },
      {
        name: 'Volcengine 401 / 45000010 -> Hub 502 provider_auth',
        status: 502,
        body: { ok: false, error: 'provider_auth' },
        expectedCode: 'provider_auth',
        expectedKey: 'speech.provider_auth',
      },
      {
        name: 'Hub 429 explicit rate_limited',
        status: 429,
        body: { ok: false, error: 'rate_limited' },
        expectedCode: 'rate_limited',
        expectedKey: 'speech.rate_limited',
      },
      {
        name: 'Hub 429 without JSON error body still maps to rate_limited',
        status: 429,
        body: null,
        expectedCode: 'rate_limited',
        expectedKey: 'speech.rate_limited',
      },
      {
        name: 'Hub 502 provider_failed falls back smoothly to speech.failed',
        status: 502,
        body: { ok: false, error: 'provider_failed' },
        expectedCode: null,
        expectedKey: 'speech.failed',
      },
      {
        name: 'Older Hub 404 maps to unsupported',
        status: 404,
        body: { ok: false, error: 'not_found' },
        expectedCode: 'unsupported',
        expectedKey: 'speech.unsupported',
      },
    ];

    for (const tc of cases) {
      const session = captureSpeech('tts');
      assert.ok(session, `TTS session captured for ${tc.name}`);
      globalThis.fetch = (async () =>
        tc.body
          ? Response.json(tc.body, { status: tc.status })
          : new Response('', { status: tc.status })) as unknown as typeof fetch;

      let caught: unknown = null;
      try {
        await runSpeechModel(session, '你好，测试语音朗读。');
      } catch (err) {
        caught = err;
      }
      assert.ok(caught instanceof Error, `${tc.name} throws Error`);
      const httpErr = caught as SpeechHttpError;
      assert.equal(httpErr.status, tc.status, `${tc.name} preserves HTTP status`);
      assert.ok(typeof httpErr.errorCode === 'string' && httpErr.errorCode.length > 0, `${tc.name} attaches errorCode`);
      assert.ok(!httpErr.message.includes(cfg.token), `${tc.name} does not leak bearer token`);
      const parsed = readSpeechErrorCode(caught);
      assert.equal(parsed, tc.expectedCode, `${tc.name} parsed code`);
      assert.equal(speechPlaybackErrorKey(parsed), tc.expectedKey, `${tc.name} i18n key`);
    }
  } finally {
    globalThis.fetch = realFetch;
    __resetHubSpeechApiForTest();
    __resetHubVoiceForTest();
  }

  // 3) Bilingual zh/en i18n messages exist and remain crisp & actionable.
  for (const lang of ['zh', 'en'] as const) {
    setLanguagePreference(lang);
    for (const [, key] of knownCases) {
      const text = t(key);
      assert.notEqual(text, key, `${lang} translation registered for ${key}`);
      assert.ok(text.trim().length > 0, `${lang} translation non-empty for ${key}`);
    }
    const notEnabled = t('speech.provider_not_enabled');
    const authFail = t('speech.provider_auth');
    const consoleBtn = t('speech.openVolcConsole');
    assert.ok(notEnabled.includes('403'), `${lang} provider_not_enabled mentions 403`);
    assert.ok(authFail.includes('401'), `${lang} provider_auth mentions 401`);
    assert.notEqual(consoleBtn, 'speech.openVolcConsole', `${lang} openVolcConsole translated`);
  }
  setLanguagePreference('zh');

  // 4) Safe external console deep-link via openExternal(VOLC_CONSOLE_URL).
  assert.equal(VOLC_CONSOLE_URL, 'https://console.volcengine.com/speech/app');
  const opened: string[] = [];
  __setOpenExternalDeps({
    tauri: true,
    os: 'web',
    tauriOpen: async url => { opened.push(url); },
    windowOpen: null,
    linkingOpen: async () => { throw new Error('must not use Linking.openURL on desktop'); },
  });
  try {
    const ok = await openExternal(VOLC_CONSOLE_URL);
    assert.equal(ok, true, 'openExternal opens Volcengine console on Tauri desktop');
    assert.deepEqual(opened, [VOLC_CONSOLE_URL]);
  } finally {
    __setOpenExternalDeps(undefined);
  }

  // 5) SpeechPlayback.tsx static wiring & guard checks.
  const src = read('./SpeechPlayback.tsx');
  assert.ok(src.includes('readSpeechErrorCode'), 'SpeechPlayback extracts structured speech error codes');
  assert.ok(src.includes('speechPlaybackErrorKey(errorCode)'), 'SpeechPlayback maps errorCode to exact i18n key');
  assert.ok(src.includes("errorCode === 'provider_not_enabled'"), 'Volcengine console link gated on provider_not_enabled');
  assert.ok(src.includes('openExternal(VOLC_CONSOLE_URL)'), 'Volcengine console link uses openExternal(VOLC_CONSOLE_URL)');
  assert.ok(src.includes('testID="speech-open-volc-console"'), 'Volcengine console button has stable testID');
  assert.ok(!src.includes('Linking.openURL'), 'SpeechPlayback never calls raw Linking.openURL');
  assert.ok(!/\bconsole\.(log|info|warn|error|debug)\b/.test(src), 'SpeechPlayback has zero console.* calls');

  console.log('PASS #6690: SpeechPlayback TTS error clarity (provider_not_enabled/provider_auth/rate_limited/fallback + Volcengine console link)');
}

await run();
