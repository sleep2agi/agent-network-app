// 豆包 V3 超拟人 TTS 直连客户端、资源回退、NDJSON MP3 拼接、无权限静默回退与 HubVoiceModels 预设单测（ANet #6557）。
import { readFileSync } from 'node:fs';
import {
  DEFAULT_DOUBAO_TTS_VOICE,
  DOUBAO_TTS_COOLDOWN_MS,
  DOUBAO_TTS_NEW_CALL_PROBE_MIN_ELAPSED_MS,
  DOUBAO_TTS_PRESETS,
  DOUBAO_TTS_RESOURCE_V1,
  DOUBAO_TTS_RESOURCE_V2,
  DOUBAO_TTS_V3_ENDPOINT,
  DoubaoTtsError,
  FALLBACK_DOUBAO_TTS_V1_VOICE,
  allowPersonalDoubaoTtsReprobeOnNewCall,
  buildDoubaoTtsHeaders,
  canUsePersonalDoubaoTts,
  defaultVoiceForSource,
  doubaoModelLabelKey,
  markPersonalDoubaoTtsUnavailable,
  parseDoubaoTtsNdjson,
  resetPersonalDoubaoTtsState,
  resolveDoubaoTtsResourceIds,
  speechSourceChoices,
  synthesizeDoubaoTts,
  validateMp3Audio,
  type DoubaoTtsFetch,
} from './doubao-tts';
import { setLanguagePreference, t } from './i18n';
import './i18n-hub-voice';
import type { VoiceCredentials } from './voice-credentials-model';
import { bytesToBase64 } from './voice-wav';

let p = 0, n = 0;
const ck = (name: string, ok: boolean, extra = '') => {
  n++;
  if (ok) { p++; console.log(`  ✓ ${name}`); }
  else console.log(`  ✗ ${name}${extra ? ` (${extra})` : ''}`);
};
const read = (rel: string) => readFileSync(new URL(rel, import.meta.url), 'utf8').replace(/\r\n?/g, '\n');

const mp3Part1 = new Uint8Array([0x49, 0x44, 0x33, 0x03, 0x00, 0x00, 0x00, 0x00]); // ID3 header
const mp3Part2 = new Uint8Array([0xff, 0xfb, 0x90, 0x64, 0x11, 0x22, 0x33, 0x44]); // MPEG frame
const mp3Full = new Uint8Array([...mp3Part1, ...mp3Part2]);
const mp3FullB64 = bytesToBase64(mp3Full);

const apiKeyCreds: VoiceCredentials = { appId: '', accessToken: 'test-api-key-12345678', endpoint: '', streamEndpoint: '', streamResourceId: '' };
const appTokenCreds: VoiceCredentials = { appId: 'app_998877', accessToken: 'test-access-token-8765', endpoint: '', streamEndpoint: '', streamResourceId: '' };

function mkRes(status: number, body: string | Uint8Array, headers: Record<string, string> = {}) {
  const map = new Map(Object.entries(headers).map(([k, v]) => [k.toLowerCase(), v]));
  const bytes = typeof body === 'string' ? new TextEncoder().encode(body) : body;
  const textVal = typeof body === 'string' ? body : new TextDecoder().decode(body);
  return {
    status,
    headers: { get: (k: string) => map.get(k.toLowerCase()) ?? null },
    text: async () => textVal,
    arrayBuffer: async () => bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength),
  };
}

async function run() {
  console.log('# 1 HubVoiceModels Doubao 数据源、模型与 4 档超拟人音色预设');
  {
    const existing = [
      { id: 'openai', label: 'OpenAI', host: 'api.openai.com', revision: 'r1', models: ['tts-1'] },
      { id: 'doubao', label: 'Doubao', host: 'openspeech.bytedance.com', revision: 'r2', models: ['bigmodel', 'seed-tts-2.0', 'seed-tts-1.0'] },
    ];
    const asrList = speechSourceChoices(existing, 'asr');
    const ttsList = speechSourceChoices(existing, 'tts');
    ck('ASR 与 TTS 均首位开放 Doubao', asrList[0].id === 'doubao' && ttsList[0].id === 'doubao');
    ck('ASR 仅暴露 bigmodel（拦截 TTS 专用模型）', JSON.stringify(asrList[0].models) === JSON.stringify(['bigmodel']));
    ck('TTS 暴露 bigmodel / seed-tts-2.0 / seed-tts-1.0',
      ['bigmodel', 'seed-tts-2.0', 'seed-tts-1.0'].every(m => ttsList[0].models.includes(m)));
    ck('未保存过豆包时 TTS 仍补齐默认豆包条目与 3 个模型',
      speechSourceChoices([], 'tts')[0].models.join(',') === 'bigmodel,seed-tts-2.0,seed-tts-1.0');

    const presetIds = DOUBAO_TTS_PRESETS.map(x => x.id);
    ck('内置 4 档男女超拟人预设完整', JSON.stringify(presetIds) === JSON.stringify([
      'zh_female_vv_uranus_bigtts',
      'zh_female_xiaohe_uranus_bigtts',
      'zh_male_m191_uranus_bigtts',
      'zh_female_cancan_mars_bigtts',
    ]));
    ck('TTS 选 Doubao 时默认填充 Vivi 2.0，支持自定义 speaker ID 保留',
      defaultVoiceForSource('doubao', 'tts') === DEFAULT_DOUBAO_TTS_VOICE &&
      defaultVoiceForSource('doubao', 'tts', 'custom_speaker_01') === 'custom_speaker_01' &&
      defaultVoiceForSource('doubao', 'asr', 'anything') === '' &&
      defaultVoiceForSource('openai', 'tts') === '');

    setLanguagePreference('zh');
    const zhOk = DOUBAO_TTS_PRESETS.every(x => t(x.nameKey) !== x.nameKey && t(x.noteKey) !== x.noteKey)
      && t('speech.personalDoubaoOutput') === '个人语音 · 豆包超拟人'
      && ['bigmodel', 'seed-tts-2.0', 'seed-tts-1.0'].every(m => { const k = doubaoModelLabelKey(m); return !!k && t(k) !== k; });
    setLanguagePreference('en');
    const enOk = DOUBAO_TTS_PRESETS.every(x => t(x.nameKey) !== x.nameKey)
      && t('speech.personalDoubaoOutput') === 'Personal · Doubao Natural';
    setLanguagePreference('zh');
    ck('中英文 i18n 预设与通话个人豆包标签完备', zhOk && enOk);
  }

  console.log('# 2 双鉴权头与资源 ID 路由');
  {
    const h1 = buildDoubaoTtsHeaders(apiKeyCreds, DOUBAO_TTS_RESOURCE_V2, 'req-1');
    ck('api-key 鉴权发送 X-Api-Key + Resource-Id + Request-Id',
      h1['X-Api-Key'] === apiKeyCreds.accessToken &&
      !h1['X-Api-App-Id'] &&
      h1['X-Api-Resource-Id'] === DOUBAO_TTS_RESOURCE_V2 &&
      h1['X-Api-Request-Id'] === 'req-1');

    const h2 = buildDoubaoTtsHeaders(appTokenCreds, DOUBAO_TTS_RESOURCE_V1, 'req-2');
    ck('app-token 鉴权发送 X-Api-App-Id / X-Api-App-Key / X-Api-Access-Key',
      h2['X-Api-App-Id'] === 'app_998877' &&
      h2['X-Api-App-Key'] === 'app_998877' &&
      h2['X-Api-Access-Key'] === appTokenCreds.accessToken &&
      !h2['X-Api-Key']);

    ck('资源路由：bigmodel 默认 2.0→1.0，显式模型单路，mars 1.0→2.0',
      JSON.stringify(resolveDoubaoTtsResourceIds('bigmodel', DEFAULT_DOUBAO_TTS_VOICE)) === JSON.stringify([DOUBAO_TTS_RESOURCE_V2, DOUBAO_TTS_RESOURCE_V1]) &&
      JSON.stringify(resolveDoubaoTtsResourceIds('seed-tts-2.0', DEFAULT_DOUBAO_TTS_VOICE)) === JSON.stringify([DOUBAO_TTS_RESOURCE_V2]) &&
      JSON.stringify(resolveDoubaoTtsResourceIds('seed-tts-1.0', DEFAULT_DOUBAO_TTS_VOICE)) === JSON.stringify([DOUBAO_TTS_RESOURCE_V1]) &&
      JSON.stringify(resolveDoubaoTtsResourceIds('bigmodel', FALLBACK_DOUBAO_TTS_V1_VOICE)) === JSON.stringify([DOUBAO_TTS_RESOURCE_V1, DOUBAO_TTS_RESOURCE_V2]));
  }

  console.log('# 3 NDJSON 分片拼接、直接 MP3 响应与校验');
  {
    const ndjson = [
      `data: ${JSON.stringify({ code: 0, data: bytesToBase64(mp3Part1) })}`,
      JSON.stringify({ code: 0, data: bytesToBase64(mp3Part2) }),
      JSON.stringify({ code: 20000000, data: '' }),
      'data: [DONE]',
    ].join('\n');
    const parsed = parseDoubaoTtsNdjson(ndjson);
    ck('NDJSON 多行 base64 MP3 分片正确拼接并校验通过',
      !!parsed.audio && validateMp3Audio(parsed.audio) === mp3FullB64);

    const errFrame = parseDoubaoTtsNdjson(JSON.stringify({ code: 45000010, message: 'resource not granted' }));
    ck('NDJSON 业务错误码（45000010）被准确识别', errFrame.errorCode === '45000010');

    let badMp3Threw = false;
    try { validateMp3Audio(new Uint8Array([0x7b, 0x22, 0x6f, 0x6b])); } catch { badMp3Threw = true; }
    ck('非 MP3 魔数被拒绝', badMp3Threw);

    const seen: { url: string; resource: string; speaker: string }[] = [];
    const fetchNdjson: DoubaoTtsFetch = async (url, init) => {
      const body = JSON.parse(init.body);
      seen.push({ url, resource: init.headers['X-Api-Resource-Id'], speaker: body.req_params.speaker });
      return mkRes(200, ndjson, { 'Content-Type': 'application/json', 'X-Api-Status-Code': '20000000' });
    };
    const out1 = await synthesizeDoubaoTts(apiKeyCreds, '你好，构建已通过。', { fetchImpl: fetchNdjson, requestId: () => 'r1' });
    ck('synthesizeDoubaoTts 直连官方 V3 地址并输出标准 base64 MP3',
      out1 === mp3FullB64 && seen.length === 1 && seen[0].url === DOUBAO_TTS_V3_ENDPOINT && seen[0].resource === DOUBAO_TTS_RESOURCE_V2);

    const fetchRawMp3: DoubaoTtsFetch = async () => mkRes(200, mp3Full, { 'Content-Type': 'audio/mpeg' });
    const out2 = await synthesizeDoubaoTts(appTokenCreds, '测试直出音频', { fetchImpl: fetchRawMp3, requestId: () => 'r2' });
    ck('支持上游直接返回 audio/mpeg 二进制', out2 === mp3FullB64);
  }

  console.log('# 4 资源回退（seed-tts-2.0 → volc.service_type.10029）与无权限降级');
  {
    const attempts: { resource: string; speaker: string }[] = [];
    const fetchFallback: DoubaoTtsFetch = async (_url, init) => {
      const resId = init.headers['X-Api-Resource-Id'];
      const speaker = JSON.parse(init.body).req_params.speaker;
      attempts.push({ resource: resId, speaker });
      if (resId === DOUBAO_TTS_RESOURCE_V2) {
        return mkRes(403, '', { 'X-Api-Status-Code': '45000010' });
      }
      return mkRes(200, JSON.stringify({ code: 0, data: mp3FullB64 }), { 'Content-Type': 'application/json' });
    };
    const out = await synthesizeDoubaoTts(apiKeyCreds, '回退测试', { fetchImpl: fetchFallback, requestId: () => 'r3' });
    ck('2.0 返回 403/45000010 时自动回退 1.0 并自动切换兼容音色灿灿',
      out === mp3FullB64 &&
      attempts.length === 2 &&
      attempts[0].resource === DOUBAO_TTS_RESOURCE_V2 &&
      attempts[0].speaker === DEFAULT_DOUBAO_TTS_VOICE &&
      attempts[1].resource === DOUBAO_TTS_RESOURCE_V1 &&
      attempts[1].speaker === FALLBACK_DOUBAO_TTS_V1_VOICE);

    // 2.0 与 1.0 均未开通 → 抛 not_enabled，绝不泄密
    let errCode = '';
    const fetchDenied: DoubaoTtsFetch = async () => mkRes(403, `denied ${apiKeyCreds.accessToken}`);
    try { await synthesizeDoubaoTts(apiKeyCreds, '无权限', { fetchImpl: fetchDenied, requestId: () => 'r4' }); }
    catch (e) { if (e instanceof DoubaoTtsError) errCode = e.code; }
    ck('两档资源均 403 时抛 DoubaoTtsError(not_enabled)', errCode === 'not_enabled');

    // 401 鉴权失败不重试，直接抛 auth_failed
    let authCalls = 0;
    let authCode = '';
    try {
      await synthesizeDoubaoTts(apiKeyCreds, '错密钥', {
        fetchImpl: async () => { authCalls++; return mkRes(401, ''); },
        requestId: () => 'r5',
      });
    } catch (e) { if (e instanceof DoubaoTtsError) authCode = e.code; }
    ck('401 鉴权失败直接抛 auth_failed 且不重复尝试', authCode === 'auth_failed' && authCalls === 1);

    // 响应体包含密钥时拒绝（防凭据泄露）
    let leakBlocked = false;
    try {
      await synthesizeDoubaoTts(apiKeyCreds, '防泄密', {
        fetchImpl: async () => mkRes(200, JSON.stringify({ code: 0, data: mp3FullB64, echo: apiKeyCreds.accessToken })),
        requestId: () => 'r6',
      });
    } catch (e) { leakBlocked = e instanceof DoubaoTtsError && e.code === 'invalid_response'; }
    ck('上游回显密钥时拦截为 invalid_response', leakBlocked);
  }

  console.log('# 5 个人豆包能力记忆与 call-media / HubVoiceModels 接线契约');
  {
    resetPersonalDoubaoTtsState();
    ck('新凭据默认可用个人豆包 TTS', canUsePersonalDoubaoTts(apiKeyCreds) === true);
    markPersonalDoubaoTtsUnavailable(apiKeyCreds);
    ck('标记无权限后同凭据跳过远端直连（直接走优选系统音色）', canUsePersonalDoubaoTts(apiKeyCreds) === false);
    ck('更换新 Key 后自动重新启用尝试', canUsePersonalDoubaoTts(appTokenCreds) === true);
    resetPersonalDoubaoTtsState();

    const media = read('./call-media.ts');
    const modelsUi = read('./HubVoiceModels.tsx');
    const ttsSrc = read('./doubao-tts.ts');

    ck('call-media.ts 接通个人豆包直连朗读、标签与无权限静默回退优选系统音色',
      media.includes('synthesizeDoubaoTts(') &&
      media.includes("t('speech.personalDoubaoOutput')") &&
      media.includes('markPersonalDoubaoTtsUnavailable(') &&
      media.includes('await speakWithSystemVoice()') &&
      media.includes('timeoutMs: 3500'));

    // #6650: Only true resource-not-granted codes (45000010, 45000030) map to not_enabled and enter 60s TTL cooldown.
    for (const errCode of ['45000010', '45000030']) {
      resetPersonalDoubaoTtsState();
      let calls = 0;
      let mappedCode = '';
      try {
        await synthesizeDoubaoTts(apiKeyCreds, '测试未开通冷却', {
          fetchImpl: async () => {
            calls++;
            return {
              status: 200,
              headers: { get: (k: string) => k === 'X-Api-Status-Code' ? errCode : 'application/json' },
              text: async () => JSON.stringify({ code: Number(errCode), message: 'resource not granted' }),
              arrayBuffer: async () => new ArrayBuffer(0),
            };
          },
        });
      } catch (e) {
        if (e instanceof DoubaoTtsError) {
          mappedCode = e.code;
          if (e.code === 'not_enabled' || e.code === 'auth_failed') markPersonalDoubaoTtsUnavailable(apiKeyCreds, 1_000_000);
        }
      }
      ck(`#6650 未开通错误码 ${errCode} 映射为 not_enabled 并进入 60s TTL 冷却（到期自动恢复）`,
        mappedCode === 'not_enabled' &&
        calls === 2 &&
        canUsePersonalDoubaoTts(apiKeyCreds, 1_000_000 + 30_000) === false &&
        canUsePersonalDoubaoTts(apiKeyCreds, 1_000_000 + DOUBAO_TTS_COOLDOWN_MS) === true,
        `code=${mappedCode}, calls=${calls}`);
    }

    // #6650: Transient server fault (55000000) -> network, single-sentence param issue (45000000) -> invalid_response; NEITHER blacklists credentials!
    for (const [errCode, expectedCode] of [['55000000', 'network'], ['45000000', 'invalid_response']] as const) {
      resetPersonalDoubaoTtsState();
      let calls = 0;
      let mappedCode = '';
      try {
        await synthesizeDoubaoTts(apiKeyCreds, '测试瞬时故障不拉黑', {
          fetchImpl: async () => {
            calls++;
            return {
              status: 200,
              headers: { get: (k: string) => k === 'X-Api-Status-Code' ? errCode : 'application/json' },
              text: async () => JSON.stringify({ code: Number(errCode), message: 'transient error' }),
              arrayBuffer: async () => new ArrayBuffer(0),
            };
          },
        });
      } catch (e) {
        if (e instanceof DoubaoTtsError) {
          mappedCode = e.code;
          if (e.code === 'not_enabled' || e.code === 'auth_failed') markPersonalDoubaoTtsUnavailable(apiKeyCreds);
        }
      }
      ck(`#6650 瞬时错误码 ${errCode} 映射为 ${expectedCode}，单句回退系统语音且绝不拉黑凭据`,
        mappedCode === expectedCode && calls === 1 && canUsePersonalDoubaoTts(apiKeyCreds) === true,
        `code=${mappedCode}, calls=${calls}`);
    }

    // #6650: New call reprobes cooled-down credentials once >= 15s elapsed.
    resetPersonalDoubaoTtsState();
    const t0 = 5_000_000;
    markPersonalDoubaoTtsUnavailable(apiKeyCreds, t0);
    ck('#6650 冷却未满 15s 时新通话保持冷却',
      allowPersonalDoubaoTtsReprobeOnNewCall(apiKeyCreds, t0 + DOUBAO_TTS_NEW_CALL_PROBE_MIN_ELAPSED_MS - 1) === false &&
      canUsePersonalDoubaoTts(apiKeyCreds, t0 + DOUBAO_TTS_NEW_CALL_PROBE_MIN_ELAPSED_MS - 1) === false);
    ck('#6650 冷却超 15s 后发起新通话自动清除冷却放行重探',
      allowPersonalDoubaoTtsReprobeOnNewCall(apiKeyCreds, t0 + DOUBAO_TTS_NEW_CALL_PROBE_MIN_ELAPSED_MS) === true &&
      canUsePersonalDoubaoTts(apiKeyCreds, t0 + DOUBAO_TTS_NEW_CALL_PROBE_MIN_ELAPSED_MS) === true);
    resetPersonalDoubaoTtsState();

    ck('HubVoiceModels.tsx 开放 Doubao TTS 预设、模型选择、自定义音色与试听',
      modelsUi.includes('speechSourceChoices(') &&
      modelsUi.includes('DOUBAO_TTS_PRESETS') &&
      modelsUi.includes('testID="speech-doubao-presets"') &&
      modelsUi.includes('<SpeechPlayback cfg={cfg}'));

    ck('doubao-tts.ts 与 HubVoiceModels.tsx 均无 console.*',
      [ttsSrc, modelsUi].every(s => !/\bconsole\.(log|info|warn|error|debug)\b/.test(s)));
  }

  console.log(`\n${p}/${n} passed`);
  process.exit(p === n ? 0 : 1);
}

void run();
