// 跨平台系统朗读音色优选、黑名单排除、回退、展示名与接线回归单测（ANet #6555）。
import { readFileSync } from 'node:fs';
import {
  formatCallSystemOutputLabel,
  formatSystemVoiceName,
  formatSystemVoiceOptionLabel,
  isNoveltyOrMechanicalVoice,
  languageRegionScore,
  pickSystemVoice,
  rankSystemVoices,
  selectableSystemVoices,
  type SystemVoiceInfo,
} from './system-voice-rank';
import { filterSettings } from './settings-model';

let p = 0, t = 0;
const ck = (name: string, ok: boolean, extra = '') => {
  t++;
  if (ok) { p++; console.log(`  ✓ ${name}`); }
  else console.log(`  ✗ ${name}${extra ? ` (${extra})` : ''}`);
};
const read = (rel: string) => readFileSync(new URL(rel, import.meta.url), 'utf8').replace(/\r\n?/g, '\n');

console.log('# 1 黑名单：Apple Eloquence & Novelty 搞怪机械音 + eSpeak');
{
  const blockedSamples: SystemVoiceInfo[] = [
    { id: 'com.apple.eloquence.zh-CN.Eddy', name: 'Eddy (中文（中国大陆）)', lang: 'zh-CN', localService: true },
    { id: 'com.apple.eloquence.zh-CN.Flo', name: 'Flo (中文（中国大陆）)', lang: 'zh-CN', localService: true },
    { id: 'com.apple.eloquence.zh-CN.Grandma', name: 'Grandma (中文（中国大陆）)', lang: 'zh-CN', localService: true },
    { id: 'com.apple.eloquence.zh-CN.Grandpa', name: 'Grandpa (中文（中国大陆）)', lang: 'zh-CN', localService: true },
    { id: 'com.apple.eloquence.zh-CN.Reed', name: 'Reed (中文（中国大陆）)', lang: 'zh-CN', localService: true },
    { id: 'com.apple.eloquence.zh-CN.Rocko', name: 'Rocko (中文（中国大陆）)', lang: 'zh-CN', localService: true },
    { id: 'com.apple.eloquence.zh-CN.Sandy', name: 'Sandy (中文（中国大陆）)', lang: 'zh-CN', localService: true },
    { id: 'com.apple.eloquence.zh-CN.Shelley', name: 'Shelley (中文（中国大陆）)', lang: 'zh-CN', localService: true },
    { id: 'com.apple.speech.synthesis.voice.Albert', name: 'Albert', lang: 'en-US', localService: true },
    { id: 'com.apple.speech.synthesis.voice.BadNews', name: 'Bad News', lang: 'en-US', localService: true },
    { id: 'com.apple.speech.synthesis.voice.Bahh', name: 'Bahh', lang: 'en-US', localService: true },
    { id: 'com.apple.speech.synthesis.voice.Bells', name: 'Bells', lang: 'en-US', localService: true },
    { id: 'com.apple.speech.synthesis.voice.Boing', name: 'Boing', lang: 'en-US', localService: true },
    { id: 'com.apple.speech.synthesis.voice.Bubbles', name: 'Bubbles', lang: 'en-US', localService: true },
    { id: 'com.apple.speech.synthesis.voice.Cellos', name: 'Cellos', lang: 'en-US', localService: true },
    { id: 'com.apple.speech.synthesis.voice.GoodNews', name: 'Good News', lang: 'en-US', localService: true },
    { id: 'com.apple.speech.synthesis.voice.Jester', name: 'Jester', lang: 'en-US', localService: true },
    { id: 'com.apple.speech.synthesis.voice.Organ', name: 'Organ', lang: 'en-US', localService: true },
    { id: 'com.apple.speech.synthesis.voice.Superstar', name: 'Superstar', lang: 'en-US', localService: true },
    { id: 'com.apple.speech.synthesis.voice.Trinoids', name: 'Trinoids', lang: 'en-US', localService: true },
    { id: 'com.apple.speech.synthesis.voice.Whisper', name: 'Whisper', lang: 'en-US', localService: true },
    { id: 'com.apple.speech.synthesis.voice.Wobble', name: 'Wobble', lang: 'en-US', localService: true },
    { id: 'com.apple.speech.synthesis.voice.Zarvox', name: 'Zarvox', lang: 'en-US', localService: true },
    { id: 'com.apple.speech.synthesis.voice.Fred', name: 'Fred', lang: 'en-US', localService: true },
    { id: 'com.apple.speech.synthesis.voice.Junior', name: 'Junior', lang: 'en-US', localService: true },
    { id: 'com.apple.speech.synthesis.voice.Kathy', name: 'Kathy', lang: 'en-US', localService: true },
    { id: 'com.apple.speech.synthesis.voice.Ralph', name: 'Ralph', lang: 'en-US', localService: true },
    { id: 'espeak-ng-zh', name: 'eSpeak Mandarin', lang: 'zh-CN', localService: true },
  ];
  const missed = blockedSamples.filter(v => !isNoveltyOrMechanicalVoice(v)).map(v => v.name);
  ck(`全部 ${blockedSamples.length} 个机械/搞怪音被识别`, missed.length === 0, missed.join(','));

  const naturalSamples: SystemVoiceInfo[] = [
    { id: 'com.apple.voice.enhanced.zh-CN.Tingting', name: 'Tingting (Enhanced)', lang: 'zh-CN', quality: 'Enhanced' },
    { id: 'com.apple.ttsbundle.siri_Li-Mu_zh-CN_compact', name: 'Siri', lang: 'zh-CN' },
    { id: 'Microsoft Xiaoxiao Online (Natural) - Chinese (Mainland)', name: 'Microsoft Xiaoxiao Online (Natural) - Chinese (Mainland)', lang: 'zh-CN' },
    { id: 'com.apple.voice.enhanced.en-US.Samantha', name: 'Samantha (Enhanced)', lang: 'en-US', quality: 'Enhanced' },
    { id: 'com.apple.voice.premium.en-US.Ava', name: 'Ava (Premium)', lang: 'en-US' },
  ];
  const falsePos = naturalSamples.filter(v => isNoveltyOrMechanicalVoice(v)).map(v => v.name);
  ck('自然音色不会被误杀', falsePos.length === 0, falsePos.join(','));
}

console.log('# 2 macOS WebKit 真实 getVoices() 回归（Eddy 排在 Tingting / Siri 前面）');
{
  const macVoices: SystemVoiceInfo[] = [
    // macOS Sonoma/Sequoia WebKit 实际列表顺序：Eddy/Flo/Grandma/Reed 等排在最前
    { id: 'com.apple.eloquence.zh-CN.Eddy', name: 'Eddy (中文（中国大陆）)', lang: 'zh-CN', localService: true },
    { id: 'com.apple.eloquence.zh-CN.Flo', name: 'Flo (中文（中国大陆）)', lang: 'zh-CN', localService: true },
    { id: 'com.apple.eloquence.zh-CN.Grandma', name: 'Grandma (中文（中国大陆）)', lang: 'zh-CN', localService: true },
    { id: 'com.apple.eloquence.zh-CN.Reed', name: 'Reed (中文（中国大陆）)', lang: 'zh-CN', localService: true },
    { id: 'com.apple.eloquence.zh-CN.Rocko', name: 'Rocko (中文（中国大陆）)', lang: 'zh-CN', localService: true },
    { id: 'com.apple.voice.compact.zh-CN.Tingting', name: 'Tingting', lang: 'zh-CN', localService: true },
    { id: 'com.apple.voice.compact.zh-HK.Sinji', name: 'Sinji', lang: 'zh-HK', localService: true },
    { id: 'com.apple.voice.compact.zh-TW.Meijia', name: 'Meijia', lang: 'zh-TW', localService: true },
    { id: 'com.apple.ttsbundle.siri_Yu-Shu_zh-CN_compact', name: 'Siri (中文（中国大陆）)', lang: 'zh-CN', localService: true },
    { id: 'com.apple.voice.enhanced.zh-CN.Tingting', name: 'Tingting (Enhanced)', lang: 'zh-CN', localService: true },
    { id: 'com.apple.voice.premium.zh-CN.Tingting', name: 'Tingting (Premium)', lang: 'zh-CN', localService: true },
    { id: 'com.apple.voice.compact.en-US.Samantha', name: 'Samantha', lang: 'en-US', localService: true },
  ];
  const ranked = rankSystemVoices(macVoices, 'zh-CN');
  const ids = ranked.map(r => r.voice.id);
  ck('过滤掉无关英文音色', !ids.includes('com.apple.voice.compact.en-US.Samantha'));
  ck('梯度顺序：Premium > Enhanced > Siri > Tingting compact > zh-TW > zh-HK >>> Eddy/Flo',
    ids[0] === 'com.apple.voice.premium.zh-CN.Tingting' &&
    ids[1] === 'com.apple.voice.enhanced.zh-CN.Tingting' &&
    ids[2] === 'com.apple.ttsbundle.siri_Yu-Shu_zh-CN_compact' &&
    ids[3] === 'com.apple.voice.compact.zh-CN.Tingting' &&
    ids[4] === 'com.apple.voice.compact.zh-TW.Meijia' &&
    ids[5] === 'com.apple.voice.compact.zh-HK.Sinji',
    ids.slice(0, 6).join(' > '));

  // 即使设备没装 Premium/Enhanced/Siri，仅剩 Eddy + Tingting compact 时也绝不选 Eddy
  const minimalMac = macVoices.filter(v => /Eddy|Flo|Reed|compact\.zh-CN\.Tingting|Meijia/.test(v.id));
  const pickedMinimal = pickSystemVoice(minimalMac, 'zh-CN');
  ck('无 Siri/Enhanced 时仍避开 Eddy 选中 Tingting', pickedMinimal.voice?.id === 'com.apple.voice.compact.zh-CN.Tingting', pickedMinimal.voice?.id);

  // 设置页选择器隐藏所有 Eloquence 搞怪音
  const selectable = selectableSystemVoices(macVoices, 'zh-CN');
  ck('选择器列表完全剔除 Eddy/Flo/Grandma/Reed/Rocko', selectable.every(r => !r.blocked) && selectable.length === 6, String(selectable.length));
}

console.log('# 3 iOS AVSpeechSynthesisVoice（Enhanced / Premium vs compact）');
{
  const iosZh: SystemVoiceInfo[] = [
    { id: 'com.apple.eloquence.zh-CN.Sandy', name: 'Sandy', lang: 'zh-CN', quality: 'Default' },
    { id: 'com.apple.voice.compact.zh-CN.Tingting', name: '婷婷', lang: 'zh-CN', quality: 'Default' },
    { id: 'com.apple.voice.enhanced.zh-CN.Tingting', name: '婷婷', lang: 'zh-CN', quality: 'Enhanced' },
    { id: 'com.apple.voice.premium.zh-CN.Tingting', name: '婷婷', lang: 'zh-CN', quality: 'Enhanced' },
  ];
  const rZh = rankSystemVoices(iosZh, 'zh-CN');
  ck('iOS 中文：Premium > Enhanced > compact > Sandy',
    rZh[0].voice.id === 'com.apple.voice.premium.zh-CN.Tingting' &&
    rZh[1].voice.id === 'com.apple.voice.enhanced.zh-CN.Tingting' &&
    rZh[2].voice.id === 'com.apple.voice.compact.zh-CN.Tingting' &&
    rZh[3].blocked === true);

  const iosEn: SystemVoiceInfo[] = [
    { id: 'com.apple.speech.synthesis.voice.Fred', name: 'Fred', lang: 'en-US', quality: 'Default' },
    { id: 'com.apple.voice.compact.en-US.Samantha', name: 'Samantha', lang: 'en-US', quality: 'Default' },
    { id: 'com.apple.voice.enhanced.en-GB.Daniel', name: 'Daniel', lang: 'en-GB', quality: 'Enhanced' },
    { id: 'com.apple.voice.enhanced.en-US.Ava', name: 'Ava', lang: 'en-US', quality: 'Enhanced' },
    { id: 'com.apple.voice.enhanced.en-US.Samantha', name: 'Samantha', lang: 'en-US', quality: 'Enhanced' },
  ];
  const rEn = rankSystemVoices(iosEn, 'en-US');
  ck('iOS 英文：en-US Enhanced (Samantha/Ava) > en-GB Enhanced > en-US compact > Fred',
    rEn[0].voice.lang === 'en-US' && rEn[0].tier === 'enhanced' &&
    rEn[2].voice.id === 'com.apple.voice.enhanced.en-GB.Daniel' &&
    rEn[3].voice.id === 'com.apple.voice.compact.en-US.Samantha' &&
    rEn[4].blocked === true,
    rEn.map(x => x.voice.id).join(' > '));
}

console.log('# 4 Windows Edge / SAPI（Xiaoxiao Online Natural vs Huihui / Yaoyao）');
{
  const winVoices: SystemVoiceInfo[] = [
    { id: 'Microsoft Huihui - Chinese (Simplified, PRC)', name: 'Microsoft Huihui - Chinese (Simplified, PRC)', lang: 'zh-CN', localService: true },
    { id: 'Microsoft Yaoyao - Chinese (Simplified, PRC)', name: 'Microsoft Yaoyao - Chinese (Simplified, PRC)', lang: 'zh-CN', localService: true },
    { id: 'Microsoft Yunxi Online (Natural) - Chinese (Mainland)', name: 'Microsoft Yunxi Online (Natural) - Chinese (Mainland)', lang: 'zh-CN', localService: false },
    { id: 'Microsoft Xiaoxiao Online (Natural) - Chinese (Mainland)', name: 'Microsoft Xiaoxiao Online (Natural) - Chinese (Mainland)', lang: 'zh-CN', localService: false },
    { id: 'Microsoft Hanhan - Chinese (Traditional, Taiwan)', name: 'Microsoft Hanhan - Chinese (Traditional, Taiwan)', lang: 'zh-TW', localService: true },
  ];
  const rWin = rankSystemVoices(winVoices, 'zh-CN');
  ck('Windows：Xiaoxiao Online (Natural) 胜过本地 Huihui/Yaoyao',
    rWin[0].voice.id.includes('Xiaoxiao') && rWin[1].voice.id.includes('Yunxi') &&
    rWin[2].voice.id.includes('Huihui') && rWin[3].voice.id.includes('Yaoyao'),
    rWin.map(x => x.voice.id).join(' > '));
}

console.log('# 5 语言区域严格优先级与手选偏好回退');
{
  ck('中文区域：zh-CN / cmn-Hans-CN > cmn-Hans > zh-TW > zh-HK',
    languageRegionScore('zh-CN', 'zh-CN') === languageRegionScore('cmn-Hans-CN', 'zh-CN') &&
    languageRegionScore('cmn-Hans-CN', 'zh-CN') > languageRegionScore('cmn-Hans', 'zh-CN') &&
    languageRegionScore('cmn-Hans', 'zh-CN') > languageRegionScore('zh-TW', 'zh-CN') &&
    languageRegionScore('zh-TW', 'zh-CN') > languageRegionScore('zh-HK', 'zh-CN') &&
    languageRegionScore('en-US', 'zh-CN') === -1);

  const pool: SystemVoiceInfo[] = [
    { id: 'v-siri', name: 'Siri', lang: 'zh-CN' },
    { id: 'v-meijia', name: 'Meijia', lang: 'zh-TW' },
  ];
  const chosen = pickSystemVoice(pool, 'zh-CN', 'v-meijia');
  ck('用户手选有效音色时按偏好命中且不标回退', chosen.voice?.id === 'v-meijia' && chosen.fallback === false);

  const missing = pickSystemVoice(pool, 'zh-CN', 'v-removed-voice');
  ck('用户手选音色消失时自动回退打分第一名并标 fallback=true', missing.voice?.id === 'v-siri' && missing.fallback === true);

  const onlyBlocked: SystemVoiceInfo[] = [{ id: 'espeak-zh', name: 'eSpeak', lang: 'zh-CN' }];
  ck('极端设备仅有黑名单音色时兜底保留不返回空', selectableSystemVoices(onlyBlocked, 'zh-CN').length === 1);
}

console.log('# 6 通话标签与选择器展示名');
{
  ck('中文展示名简洁友好',
    formatSystemVoiceName({ id: 'com.apple.ttsbundle.siri_Li-Mu_zh-CN', name: 'Siri (中文（中国大陆）)', lang: 'zh-CN' }, 'zh') === 'Siri' &&
    formatSystemVoiceName({ id: 'com.apple.voice.enhanced.zh-CN.Tingting', name: 'Tingting (Enhanced)', lang: 'zh-CN', quality: 'Enhanced' }, 'zh') === '婷婷（增强版）' &&
    formatSystemVoiceName({ id: 'com.apple.voice.premium.zh-CN.Tingting', name: 'Tingting (Premium)', lang: 'zh-CN' }, 'zh') === '婷婷（高级版）' &&
    formatSystemVoiceName({ id: 'win-xx', name: 'Microsoft Xiaoxiao Online (Natural) - Chinese (Mainland)', lang: 'zh-CN' }, 'zh') === '晓晓（自然）');

  ck('通话面板输出源带真实音色名；无音色表回落「系统语音」',
    formatCallSystemOutputLabel({ id: 'com.apple.ttsbundle.siri_Li-Mu_zh-CN', name: 'Siri', lang: 'zh-CN' }, '系统语音', 'zh') === '系统语音 · Siri' &&
    formatCallSystemOutputLabel({ id: 'com.apple.voice.enhanced.zh-CN.Tingting', name: 'Tingting', lang: 'zh-CN', quality: 'Enhanced' }, '系统语音', 'zh') === '系统语音 · 婷婷（增强版）' &&
    formatCallSystemOutputLabel({ id: 'com.apple.voice.enhanced.en-US.Samantha', name: 'Samantha (Enhanced)', lang: 'en-US', quality: 'Enhanced' }, 'System voice', 'en') === 'System voice · Samantha (Enhanced)' &&
    formatCallSystemOutputLabel(null, '系统语音', 'zh') === '系统语音');

  ck('次要区域在选择器带地区标签，主区域不冗余',
    formatSystemVoiceOptionLabel({ id: 'v-tw', name: 'Meijia', lang: 'zh-TW' }, 'zh', 'zh-CN') === '美佳 · zh-TW' &&
    formatSystemVoiceOptionLabel({ id: 'v-cn', name: 'Tingting', lang: 'zh-CN' }, 'zh', 'zh-CN') === '婷婷');
}

console.log('# 7 源码接线与安全边界');
{
  const media = read('./call-media.ts');
  const bridge = read('./system-voice.ts');
  const setting = read('./SystemVoiceSetting.tsx');
  const voiceSec = read('./VoiceSettingsSection.tsx');
  const phonePages = read('./SettingsPhonePages.tsx');

  ck('call-media.ts 已移除盲选 getVoices().find(localService)',
    !media.includes('engine.getVoices().find(') &&
    media.includes('resolveSystemVoice(') &&
    media.includes('formatCallSystemOutputLabel(') &&
    media.includes('voice: resolved.voice.id'));
  ck('system-voice.ts 支持 WebSpeech voiceschanged 短超时与原生 getAvailableVoicesAsync 缓存',
    bridge.includes("addEventListener('voiceschanged'") &&
    bridge.includes('getAvailableVoicesAsync()') &&
    bridge.includes('nativeVoiceCache'));
  ck('语音设置（桌面 + 手机）均挂载 SystemVoiceSetting',
    voiceSec.includes('<SystemVoiceSetting') && phonePages.includes('<SystemVoiceSetting phone'));
  ck('设置搜索能命中「系统朗读音色」「siri」「试听」，且纯网页未开 Hub 语音时不泄露',
    ['系统朗读音色', 'siri', '试听', 'system voice'].every(q => filterSettings(q, {}, undefined, 'desktop').some(c => c.key === 'voice' && c.rows.some(r => r.key === 'speaker'))) &&
    !filterSettings('', {}, undefined, 'web').some(c => c.key === 'voice'));
  ck('新增系统语音模块均无 console.*',
    [read('./system-voice-rank.ts'), bridge, setting].every(s => !/\bconsole\.(log|info|warn|error|debug)\b/.test(s)));
  ck('saveSystemVoiceId 先持久化再 emit，防止订阅方读回旧值覆盖',
    /export async function saveSystemVoiceId[\s\S]*?await writeKey\(SYSTEM_VOICE_KEY, clean\);\s*emit\(\);/.test(read('./voice-prefs.ts')));
}

console.log(`\n${p}/${t} passed`);
if (p !== t) process.exit(1);
