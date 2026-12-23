import { strict as assert } from 'node:assert';
import { readFileSync } from 'node:fs';
import {
  canUsePersonalDoubaoTts,
  DEFAULT_DOUBAO_TTS_VOICE,
  DOUBAO_TTS_COOLDOWN_MS,
  DOUBAO_TTS_PRESETS,
  doubaoVoiceShortName,
  markPersonalDoubaoTtsUnavailable,
  personalDoubaoTtsUnavailableReason,
  resetPersonalDoubaoTtsState,
  resolveCallOutputVoiceSummary,
  subscribePersonalDoubaoTtsState,
  synthesizeDoubaoTts,
} from './doubao-tts';
import type { VoiceCredentials } from './voice-credentials-model';

let passed = 0;
let total = 0;
function check(name: string, fn: () => void) {
  total++;
  fn();
  passed++;
  console.log(`  ✓ ${name}`);
}
async function checkAsync(name: string, fn: () => Promise<void>) {
  total++;
  await fn();
  passed++;
  console.log(`  ✓ ${name}`);
}

const read = (rel: string) => readFileSync(new URL(rel, import.meta.url), 'utf8');
const pickerSrc = read('./CallVoicePicker.tsx');
const fsSrc = read('./AgentCallFullscreen.tsx');
const hostSrc = read('./AgentCall.tsx');
const mediaSrc = read('./call-media.ts');
const hookSrc = read('./useAgentCall.ts');

// 1. Active voice summary derivation across Team TTS, Personal Doubao, 403 fallback, and System voice
check('resolveCallOutputVoiceSummary derives accurate zh/en labels and 403 fallback notice visibility', () => {
  assert.deepEqual(
    resolveCallOutputVoiceSummary({
      hasTeamTts: true,
      teamTtsLabel: '团队语音 · 豆包超拟人',
      hasPersonalDoubao: true,
      doubaoUnavailableReason: 'not_enabled',
      personalDoubaoVoiceId: DEFAULT_DOUBAO_TTS_VOICE,
      systemVoiceName: '婷婷',
      lang: 'zh',
    }),
    {
      activeSource: 'team',
      activeVoiceLabel: '团队语音 · 豆包超拟人',
      showDoubaoPresets: false,
      showDoubao403Notice: false,
    },
  );

  assert.deepEqual(
    resolveCallOutputVoiceSummary({
      hasTeamTts: false,
      hasPersonalDoubao: true,
      doubaoUnavailableReason: null,
      personalDoubaoVoiceId: 'zh_female_xiaohe_uranus_bigtts',
      systemVoiceName: '婷婷',
      lang: 'zh',
    }),
    {
      activeSource: 'personal_doubao',
      activeVoiceLabel: '豆包超拟人 · 小何 2.0',
      showDoubaoPresets: true,
      showDoubao403Notice: false,
    },
  );

  assert.deepEqual(
    resolveCallOutputVoiceSummary({
      hasTeamTts: false,
      hasPersonalDoubao: true,
      doubaoUnavailableReason: 'not_enabled',
      personalDoubaoVoiceId: DEFAULT_DOUBAO_TTS_VOICE,
      systemVoiceName: '婷婷',
      lang: 'zh',
    }),
    {
      activeSource: 'system',
      activeVoiceLabel: '系统语音 · 婷婷',
      showDoubaoPresets: false,
      showDoubao403Notice: true,
    },
  );

  assert.deepEqual(
    resolveCallOutputVoiceSummary({
      hasTeamTts: false,
      hasPersonalDoubao: true,
      doubaoUnavailableReason: 'not_enabled',
      personalDoubaoVoiceId: DEFAULT_DOUBAO_TTS_VOICE,
      systemVoiceName: 'Samantha',
      lang: 'en',
    }),
    {
      activeSource: 'system',
      activeVoiceLabel: 'System voice · Samantha',
      showDoubaoPresets: false,
      showDoubao403Notice: true,
    },
  );

  assert.equal(doubaoVoiceShortName('zh_female_vv_uranus_bigtts', 'zh'), 'Vivi 2.0');
  assert.equal(doubaoVoiceShortName('zh_female_xiaohe_uranus_bigtts', 'zh'), '小何 2.0');
  assert.equal(doubaoVoiceShortName('zh_male_m191_uranus_bigtts', 'zh'), '云舟 2.0');
  assert.equal(doubaoVoiceShortName('zh_female_cancan_mars_bigtts', 'zh'), '灿灿');
  assert.equal(DOUBAO_TTS_PRESETS.length, 4);
});

// 2. Doubao TTS 403 reason tracking, live subscriber notification & TTL expiry (secret-free)
check('personalDoubaoTtsUnavailableReason tracks 403 not_enabled, notifies listeners, expires after TTL, and leaks zero secrets', () => {
  resetPersonalDoubaoTtsState();
  const creds: VoiceCredentials = {
    provider: 'doubao',
    appId: 'app_demo_123',
    accessToken: 'secret_token_never_echo_9999',
  };
  let ticks = 0;
  const off = subscribePersonalDoubaoTtsState(() => { ticks++; });
  const t0 = 1_766_600_000_000;
  assert.equal(canUsePersonalDoubaoTts(creds, t0), true);
  assert.equal(personalDoubaoTtsUnavailableReason(creds, t0), null);

  markPersonalDoubaoTtsUnavailable(creds, t0, DOUBAO_TTS_COOLDOWN_MS, 'not_enabled');
  assert.equal(ticks, 1, 'notifies subscribers immediately on 403 fallback');
  assert.equal(canUsePersonalDoubaoTts(creds, t0 + 1000), false);
  assert.equal(personalDoubaoTtsUnavailableReason(creds, t0 + 1000), 'not_enabled');

  const summary = resolveCallOutputVoiceSummary({
    hasTeamTts: false,
    hasPersonalDoubao: true,
    doubaoUnavailableReason: personalDoubaoTtsUnavailableReason(creds, t0 + 1000),
    systemVoiceName: '婷婷',
    lang: 'zh',
  });
  assert.equal(summary.showDoubao403Notice, true);
  assert.ok(!summary.activeVoiceLabel.includes('secret_token'), 'zero token leak in summary');

  // After cooldown expires -> automatically clears
  assert.equal(personalDoubaoTtsUnavailableReason(creds, t0 + DOUBAO_TTS_COOLDOWN_MS + 1), null);
  assert.equal(canUsePersonalDoubaoTts(creds, t0 + DOUBAO_TTS_COOLDOWN_MS + 1), true);
  off();
  resetPersonalDoubaoTtsState();
});

// 3. Switching Doubao speaker passes new speaker ID on the very next synthesizeDoubaoTts call
await checkAsync('synthesizeDoubaoTts applies switched speaker ID on the next sentence immediately', async () => {
  const seenSpeakers: string[] = [];
  const fakeMp3 = Buffer.from([0x49, 0x44, 0x33, 0x03, 0x00, 0x00, 0x00, 0x00]).toString('base64');
  const fetchImpl = async (_url: string, init: { body: string }) => {
    const parsed = JSON.parse(init.body);
    seenSpeakers.push(parsed.req_params.speaker);
    return {
      status: 200,
      headers: { get: (k: string) => (k.toLowerCase() === 'content-type' ? 'application/json' : null) },
      text: async () => `${JSON.stringify({ code: 0, data: fakeMp3 })}\n`,
      arrayBuffer: async () => new ArrayBuffer(0),
    };
  };
  const creds: VoiceCredentials = { provider: 'doubao', appId: '', accessToken: 'api_key_sample' };
  await synthesizeDoubaoTts(creds, '第一句', { speaker: 'zh_female_vv_uranus_bigtts', fetchImpl });
  await synthesizeDoubaoTts(creds, '第二句', { speaker: 'zh_male_m191_uranus_bigtts', fetchImpl });
  assert.deepEqual(seenSpeakers, ['zh_female_vv_uranus_bigtts', 'zh_male_m191_uranus_bigtts']);
});

// 4. Wiring & hygiene: fullscreen + bar entries, zero disconnect on voice pref change, 403 notice, zero console.* / Modal / fontWeight > 600
check('in-call voice picker wires fullscreen ⋯ menu, bar options, live next-sentence read, 403 notice & hygiene rules', () => {
  // Live next-sentence read in call-media.ts + non-disconnecting voice pref store
  assert.ok(mediaSrc.includes('const speaker = currentPersonalDoubaoVoiceId() || undefined;'), 'call-media reads personal Doubao voice pref dynamically on every sentence');
  assert.ok(mediaSrc.includes('markPersonalDoubaoTtsUnavailable(personalTts, Date.now(), DOUBAO_TTS_COOLDOWN_MS, err.code)'), 'call-media propagates 403 not_enabled reason');
  assert.ok(!hookSrc.includes('subscribeVoicePrefs'), 'useAgentCall does not end call when voice preference changes');

  // Fullscreen & Bar UI entry points
  assert.ok(fsSrc.includes('testID="call-fs-menu-voice"') && fsSrc.includes('testID="call-fs-voice-popover"'), 'AgentCallFullscreen exposes 朗读音色 entry in ⋯ menu and inline picker');
  assert.ok(hostSrc.includes('useCallVoicePickerState') && hostSrc.includes('testID="call-bar-voice-entry"'), 'AgentCall hosts voicePicker state and exposes bar entry');

  // Picker features & hygiene
  assert.ok(pickerSrc.includes('testID="call-voice-403-notice"'), 'renders transparent 403 fallback banner');
  assert.ok(pickerSrc.includes('当前豆包密钥未开通语音合成（403），已回退使用系统音色'), 'zh 403 copy present');
  assert.ok(pickerSrc.includes('Doubao key lacks TTS permission (403); using system voice'), 'en 403 copy present');
  assert.ok(pickerSrc.includes('DOUBAO_TTS_PRESETS.map'), 'lists curated Doubao super-natural presets');
  assert.ok(pickerSrc.includes('selectableSystemVoices('), 'filters novelty/robotic system voices via system-voice-rank');
  assert.ok(pickerSrc.includes('testID="call-voice-open-settings"'), 'provides quick shortcut to full Voice Settings');
  assert.ok(!/\bconsole\.(log|warn|error|debug|info)\b/.test(pickerSrc), 'zero console.* in CallVoicePicker');
  assert.ok(!/<Modal\b/.test(pickerSrc), 'zero extra raw Modal in CallVoicePicker');
  assert.ok(!/fontWeight:\s*['"](?:700|800|900|bold)['"]/.test(pickerSrc), 'respects max fontWeight 600');
});

console.log(`call-voice-picker: ${passed}/${total} checks passed`);
if (passed !== total) process.exit(1);
