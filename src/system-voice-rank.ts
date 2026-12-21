// 跨平台系统朗读音色打分优选（纯函数，不依赖 react-native / DOM / expo-speech）。
// 解决 macOS / iOS / Windows 默认盲选第 1 个音色落入 Apple Eloquence 搞怪机械音
// （Eddy / Flo / Reed / Grandma 等）或老旧 Compact 压缩机械音的问题。

export type SystemVoiceInfo = {
  /** 稳定标识：WebSpeech 为 voiceURI || name，原生 expo-speech 为 identifier。 */
  id: string;
  name: string;
  lang: string;
  /** 可选质量标记（如 iOS AVSpeech / expo-speech 的 'Enhanced' / 'Default'）。 */
  quality?: string;
  localService?: boolean;
  default?: boolean;
};

export type SystemVoiceTier =
  | 'premium'
  | 'enhanced'
  | 'siri'
  | 'natural'
  | 'standard'
  | 'generic'
  | 'compact'
  | 'blocked';

export type RankedSystemVoice = {
  voice: SystemVoiceInfo;
  score: number;
  blocked: boolean;
  tier: SystemVoiceTier;
  regionScore: number;
};

export type PickedSystemVoice = {
  voice: SystemVoiceInfo | null;
  fallback: boolean;
  ranked: RankedSystemVoice[];
};

// Apple Eloquence & Novelty 搞怪机械音 + 低质合成器黑名单。
const NOVELTY_NAMES = [
  'eddy', 'flo', 'grandma', 'grandpa', 'reed', 'rocko', 'sandy', 'shelley',
  'albert', 'bad news', 'bahh', 'bells', 'boing', 'bubbles', 'cellos',
  'good news', 'jester', 'organ', 'superstar', 'trinoids', 'whisper',
  'wobble', 'zarvox', 'fred', 'junior', 'kathy', 'ralph', 'espeak',
] as const;

const NOVELTY_NAME_RE = new RegExp(
  `(?:^|[\\s._:/(-])(?:${NOVELTY_NAMES.map(n => n.replace(/\s+/g, '[\\s._-]*')).join('|')})(?:$|[\\s._:/)-])`,
  'i',
);

const NOVELTY_ID_RE = /(?:com\.apple\.eloquence|\beloquence\b|\bespeak\b|com\.apple\.speech\.synthesis\.voice\.(?:albert|badnews|bahh|bells|boing|bubbles|cellos|goodnews|hysterical|jester|organ|superstar|trinoids|whisper|wobble|zarvox|fred|junior|kathy|ralph)\b)/i;

export function normalizeVoiceLang(lang: string): string {
  return (lang || '').trim().replace(/_/g, '-').toLowerCase();
}

export function targetBaseLang(langTag: string): string {
  const norm = normalizeVoiceLang(langTag);
  if (!norm) return '';
  const primary = norm.split('-')[0];
  if (primary === 'zh' || primary === 'cmn' || primary === 'yue' || primary === 'wuu') return 'zh';
  return primary;
}

export function isNoveltyOrMechanicalVoice(voice: Pick<SystemVoiceInfo, 'id' | 'name'>): boolean {
  const id = (voice.id || '').trim();
  const name = (voice.name || '').trim();
  if (NOVELTY_ID_RE.test(id) || NOVELTY_ID_RE.test(name)) return true;
  if (NOVELTY_NAME_RE.test(name)) return true;
  // 也检查 identifier 末尾段（例如 com.apple.eloquence.zh-CN.Eddy 或自定义前缀.Flo）
  const tail = id.split('.').pop() || '';
  return !!tail && NOVELTY_NAME_RE.test(tail);
}

/**
 * 区域匹配分：不匹配当前大语种返回 -1（不参与该语种优选）。
 * 中文严格优先 zh-CN / cmn-Hans > zh-TW > zh-HK；英文优先 en-US > en-GB > 其他 en-*。
 */
export function languageRegionScore(voiceLang: string, targetLang: string): number {
  const v = normalizeVoiceLang(voiceLang);
  const t = normalizeVoiceLang(targetLang);
  const vBase = targetBaseLang(v);
  const tBase = targetBaseLang(t);
  if (!v || !tBase || vBase !== tBase) return -1;

  if (tBase === 'zh') {
    const parts = v.split('-');
    const has = (tag: string) => parts.includes(tag);
    if (v === 'zh-cn' || v === 'cmn-cn' || (has('hans') && has('cn'))) return 1000;
    if (has('hans') || v === 'cmn') return 980;
    if (has('sg')) return 920;
    if (v === 'zh') return 900;
    if (has('tw') || has('hant')) return 600;
    if (has('hk') || has('mo') || parts[0] === 'yue') return 300;
    return 250;
  }

  if (tBase === 'en') {
    if (v === t) return 1000;
    if (v === 'en-us' || v.startsWith('en-us-')) return 1000;
    if (v === 'en-gb' || v.startsWith('en-gb-')) return 960;
    if (v === 'en') return 920;
    if (/^en-(?:au|ca|ie|nz)\b/.test(v)) return 840;
    return 760;
  }

  return v === t ? 1000 : 800;
}

const PREMIUM_RE = /(?:\.premium\.|\bpremium\b|高级版|高级)/i;
const ENHANCED_RE = /(?:\.enhanced\.|\benhanced\b|增强版|增强)/i;
const SIRI_RE = /(?:com\.apple\.ttsbundle\.siri|\bsiri[_.\s-]|^siri$|\bsiri\b)/i;
const NATURAL_KEYWORD_RE = /(?:\bnatural\b|\bneural\b|\bonline\s*\(\s*natural\s*\))/i;
const NEURAL_VOICE_RE = /(?:\bxiaoxiao\b|\byunxi\b|\bxiaoyi\b|\byunyang\b|\bxiaochen\b|\bxiaohan\b|\bxiaoxuan\b|\byunjian\b|\baria\b|\bjenny\b|\bguy\b|\bava\b|\bandrew\b|\bemma\b|\bbrian\b|晓晓|云希|晓伊|云扬)/i;
const STANDARD_NATURAL_RE = /(?:\bting-?ting\b|\bsin-?ji\b|\bmei-?jia\b|\bhuihui\b|\byaoyao\b|\bkangkang\b|\blili\b|\byu-?shu\b|\bli-?mu\b|\bsamantha\b|\ballison\b|\balex\b|\bdaniel\b|\bkaren\b|\bmoira\b|\btessa\b|\bserena\b|\bzoe\b|\bevan\b|婷婷|美佳|善怡|慧慧|瑶瑶|康康|google\s+(?:普通话|國語|粵語|us english|uk english))/i;
const COMPACT_RE = /(?:\.compact\.|\bsuper-compact\b|[-_(\s]compact\b)/i;

function qualityRank(voice: SystemVoiceInfo): { tier: SystemVoiceTier; score: number } {
  if (isNoveltyOrMechanicalVoice(voice)) return { tier: 'blocked', score: -10000 };
  const hay = `${voice.id} ${voice.name}`;
  const q = (voice.quality || '').trim().toLowerCase();
  const isCompact = COMPACT_RE.test(hay);
  const isPremium = PREMIUM_RE.test(hay);
  const isEnhanced = q === 'enhanced' || ENHANCED_RE.test(hay);
  const isSiri = SIRI_RE.test(hay);
  const isNaturalKey = NATURAL_KEYWORD_RE.test(hay);
  const isNeuralVoice = NEURAL_VOICE_RE.test(hay);
  const isStandard = STANDARD_NATURAL_RE.test(hay);

  if (isPremium) return { tier: 'premium', score: 500 + (isStandard || isSiri ? 20 : 0) };
  if (isEnhanced) return { tier: 'enhanced', score: 420 + (isSiri ? 15 : isStandard || isNeuralVoice ? 10 : 0) };
  if (isSiri) return { tier: 'siri', score: isCompact ? 340 : 360 };
  if (isNaturalKey || isNeuralVoice) {
    let bonus = 0;
    if (isNaturalKey) bonus += 20;
    if (/\bxiaoxiao\b|晓晓/i.test(hay)) bonus += 14;
    else if (/\byunxi\b|\bxiaoyi\b|云希|晓伊/i.test(hay)) bonus += 10;
    else if (isNeuralVoice) bonus += 6;
    return { tier: 'natural', score: 300 + bonus };
  }
  if (isCompact) return { tier: 'compact', score: 40 + (isStandard ? 15 : 0) };
  if (isStandard) {
    const bonus = /\bting-?ting\b|婷婷|\bsamantha\b/i.test(hay) ? 10 : 0;
    return { tier: 'standard', score: 160 + bonus };
  }
  return { tier: 'generic', score: 80 };
}

export function scoreSystemVoice(voice: SystemVoiceInfo, targetLang: string): RankedSystemVoice {
  const regionScore = languageRegionScore(voice.lang, targetLang);
  const { tier, score: qScore } = qualityRank(voice);
  const blocked = tier === 'blocked';
  const localTie = voice.localService ? 2 : 0;
  const score = regionScore < 0 ? Number.NEGATIVE_INFINITY : regionScore + qScore + localTie;
  return { voice, score, blocked, tier, regionScore };
}

/** 按当前语种打分并降序排列（仅保留同大语种音色；相同 ID 去重保留高分项）。 */
export function rankSystemVoices(voices: readonly SystemVoiceInfo[], targetLang: string): RankedSystemVoice[] {
  const byId = new Map<string, { item: RankedSystemVoice; index: number }>();
  for (let i = 0; i < voices.length; i++) {
    const voice = voices[i];
    if (!voice?.id) continue;
    const ranked = scoreSystemVoice(voice, targetLang);
    if (ranked.regionScore < 0) continue;
    const prev = byId.get(voice.id);
    if (!prev || ranked.score > prev.item.score) byId.set(voice.id, { item: ranked, index: prev ? prev.index : i });
  }
  return [...byId.values()]
    .sort((a, b) => (b.item.score - a.item.score) || (a.index - b.index))
    .map(entry => entry.item);
}

/** 给设置页选择器使用的干净列表：优先隐藏搞怪机械音；若设备全为黑名单音色才兜底保留。 */
export function selectableSystemVoices(voices: readonly SystemVoiceInfo[], targetLang: string): RankedSystemVoice[] {
  const ranked = rankSystemVoices(voices, targetLang);
  const natural = ranked.filter(r => !r.blocked);
  return natural.length ? natural : ranked;
}

/** 按用户偏好解析最终音色；手选音色不可用时自动回退打分第一名。 */
export function pickSystemVoice(
  voices: readonly SystemVoiceInfo[],
  targetLang: string,
  preferredId?: string | null,
): PickedSystemVoice {
  const ranked = rankSystemVoices(voices, targetLang);
  const pref = (preferredId || '').trim();
  if (pref) {
    const found = voices.find(v => v.id === pref);
    if (found) return { voice: found, fallback: false, ranked };
    return { voice: ranked[0]?.voice ?? null, fallback: true, ranked };
  }
  return { voice: ranked[0]?.voice ?? null, fallback: false, ranked };
}

const ZH_DISPLAY_ALIASES: readonly [RegExp, string][] = [
  [/^ting-?ting$/i, '婷婷'],
  [/^mei-?jia$/i, '美佳'],
  [/^sin-?ji$/i, '善怡'],
  [/^xiaoxiao$/i, '晓晓'],
  [/^yunxi$/i, '云希'],
  [/^xiaoyi$/i, '晓伊'],
  [/^yunyang$/i, '云扬'],
  [/^xiaochen$/i, '晓辰'],
  [/^huihui$/i, '慧慧'],
  [/^yaoyao$/i, '瑶瑶'],
  [/^kangkang$/i, '康康'],
];

function cleanBaseVoiceName(rawName: string): string {
  let s = (rawName || '').trim();
  // 去掉常见厂商前缀与语言/区域尾注：Microsoft Xiaoxiao Online (Natural) - Chinese (Mainland)
  s = s.replace(/^Microsoft\s+/i, '');
  s = s.replace(/\s+-\s+.*$/, '');
  s = s.replace(/\s+Online\s*(?:\(\s*Natural\s*\))?/i, '');
  s = s.replace(/\s*\(\s*(?:Premium|Enhanced|Compact|Natural|Neural|高级版?|增强版?)\s*\)\s*/gi, ' ');
  // 去掉尾部的语言/地区括号（支持嵌套括号，如 "(中文（中国大陆）)" 或 "(Chinese (China))"）
  s = s.replace(/\s*[（(][^()（）]*(?:[（(][^()（）]*[）)][^()（）]*)*[）)]\s*$/g, '');
  s = s.replace(/\s+/g, ' ').trim();
  return s || rawName.trim();
}

/** 生成通话面板与选择器可用的简洁音色名（如 `Siri`、`婷婷（增强版）`、`晓晓（自然）`）。 */
export function formatSystemVoiceName(
  voice: Pick<SystemVoiceInfo, 'id' | 'name' | 'lang' | 'quality'>,
  uiLang: 'zh' | 'en',
): string {
  const hay = `${voice.id} ${voice.name}`;
  const q = (voice.quality || '').trim().toLowerCase();
  const isPremium = PREMIUM_RE.test(hay);
  const isEnhanced = q === 'enhanced' || ENHANCED_RE.test(hay);
  const isNatural = NATURAL_KEYWORD_RE.test(hay);

  let base = cleanBaseVoiceName(voice.name || voice.id);
  const siriNum = /\bsiri\b(?:\s+voice)?\s*(\d+)/i.exec(base);
  if (SIRI_RE.test(hay)) base = siriNum ? `Siri ${siriNum[1]}` : 'Siri';
  else if (uiLang === 'zh') {
    for (const [re, label] of ZH_DISPLAY_ALIASES) {
      if (re.test(base)) { base = label; break; }
    }
  }

  const tag = isPremium
    ? (uiLang === 'zh' ? '高级版' : 'Premium')
    : isEnhanced
      ? (uiLang === 'zh' ? '增强版' : 'Enhanced')
      : isNatural
        ? (uiLang === 'zh' ? '自然' : 'Natural')
        : '';

  if (!tag) return base;
  return uiLang === 'zh' ? `${base}（${tag}）` : `${base} (${tag})`;
}

/** 设置页选择器展示名：非主区域音色补精简地区标（如 `美佳 · zh-TW`）方便分辨。 */
export function formatSystemVoiceOptionLabel(
  voice: SystemVoiceInfo,
  uiLang: 'zh' | 'en',
  targetLang: string,
): string {
  const label = formatSystemVoiceName(voice, uiLang);
  const region = languageRegionScore(voice.lang, targetLang);
  if (region > 0 && region < 900 && voice.lang) return `${label} · ${voice.lang}`;
  return label;
}

/** 通话面板输出源标签：命中具体音色时返回 `系统语音 · Siri`，无可用音色表时回落 `系统语音`。 */
export function formatCallSystemOutputLabel(
  voice: Pick<SystemVoiceInfo, 'id' | 'name' | 'lang' | 'quality'> | null | undefined,
  systemLabel: string,
  uiLang: 'zh' | 'en',
): string {
  if (!voice) return systemLabel;
  const name = formatSystemVoiceName(voice, uiLang);
  return name ? `${systemLabel} · ${name}` : systemLabel;
}
