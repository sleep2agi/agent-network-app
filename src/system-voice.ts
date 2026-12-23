// 跨平台系统音色获取、优选解析与试听桥接（WebSpeech + 原生 expo-speech）。
// 排序与命名规则全部委托纯函数 src/system-voice-rank.ts。
import { Platform } from 'react-native';
import { claimAudioPlayback, releaseAudioPlayback } from './attachment-audio-model';
import { pickSystemVoice, type SystemVoiceInfo } from './system-voice-rank';
import { loadSystemVoiceId } from './voice-prefs';

export type SystemVoiceEntry = {
  info: SystemVoiceInfo;
  /** WebSpeech 原始对象；原生平台为 undefined。 */
  webVoice?: SpeechSynthesisVoice;
};

export type ResolvedSystemVoice = {
  voice: SystemVoiceInfo | null;
  webVoice?: SpeechSynthesisVoice;
  fallback: boolean;
  entries: SystemVoiceEntry[];
};

const WEB_VOICES_WAIT_MS = 350;
let nativeVoiceCache: SystemVoiceEntry[] | null = null;
let nativeVoiceInflight: Promise<SystemVoiceEntry[]> | null = null;

function toWebEntry(v: SpeechSynthesisVoice): SystemVoiceEntry | null {
  const id = (v.voiceURI || v.name || '').trim();
  if (!id) return null;
  return {
    info: {
      id,
      name: (v.name || id).trim(),
      lang: (v.lang || '').trim(),
      localService: Boolean(v.localService),
      default: Boolean(v.default),
    },
    webVoice: v,
  };
}

function readWebEntries(): SystemVoiceEntry[] {
  const engine = globalThis.speechSynthesis;
  if (!engine || typeof engine.getVoices !== 'function') return [];
  try {
    return (engine.getVoices() ?? []).map(toWebEntry).filter((x): x is SystemVoiceEntry => !!x);
  } catch { return []; }
}

/**
 * WebSpeech 首次 getVoices() 常返回空数组（macOS WKWebView / Chromium 异步加载），
 * 若引擎支持 voiceschanged 则等待极短超时兜底，绝不阻塞首播；极简测试桩立即返回。
 */
async function listWebSystemVoices(waitMs = WEB_VOICES_WAIT_MS): Promise<SystemVoiceEntry[]> {
  const initial = readWebEntries();
  if (initial.length > 0 || waitMs <= 0) return initial;
  const engine = globalThis.speechSynthesis;
  if (!engine || typeof engine.addEventListener !== 'function') return initial;
  return new Promise<SystemVoiceEntry[]>(resolve => {
    let settled = false;
    const done = () => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      try { engine.removeEventListener('voiceschanged', onChanged); } catch { /* ignore */ }
      resolve(readWebEntries());
    };
    const onChanged = () => { if (readWebEntries().length > 0) done(); };
    const timer = setTimeout(done, waitMs);
    try { engine.addEventListener('voiceschanged', onChanged); } catch { done(); }
  });
}

async function listNativeSystemVoices(refresh = false): Promise<SystemVoiceEntry[]> {
  if (!refresh && nativeVoiceCache) return nativeVoiceCache;
  if (!refresh && nativeVoiceInflight) return nativeVoiceInflight;
  const load = (async (): Promise<SystemVoiceEntry[]> => {
    try {
      const speech = await import('expo-speech');
      if (typeof speech.getAvailableVoicesAsync !== 'function') return [];
      const list = await speech.getAvailableVoicesAsync();
      const entries = (list ?? []).map(v => ({
        info: {
          id: (v.identifier || v.name || '').trim(),
          name: (v.name || v.identifier || '').trim(),
          lang: (v.language || '').trim(),
          quality: typeof v.quality === 'string' ? v.quality : undefined,
        },
      })).filter(e => !!e.info.id);
      if (entries.length > 0) nativeVoiceCache = entries;
      return entries;
    } catch { return []; }
  })();
  nativeVoiceInflight = load;
  try { return await load; } finally {
    if (nativeVoiceInflight === load) nativeVoiceInflight = null;
  }
}

export function __resetNativeVoiceCacheForTest(): void {
  nativeVoiceCache = null;
  nativeVoiceInflight = null;
}

export function listSystemVoices(options?: { waitMs?: number; refresh?: boolean }): Promise<SystemVoiceEntry[]> {
  if (Platform.OS === 'web') return listWebSystemVoices(options?.waitMs ?? WEB_VOICES_WAIT_MS);
  return listNativeSystemVoices(options?.refresh ?? false);
}

/** 监听 WebSpeech voiceschanged（macOS / 浏览器异步加载完音色后自动刷新设置选择器）。 */
export function subscribeSystemVoices(listener: () => void): () => void {
  if (Platform.OS !== 'web') return () => {};
  const engine = globalThis.speechSynthesis;
  if (!engine || typeof engine.addEventListener !== 'function') return () => {};
  try {
    engine.addEventListener('voiceschanged', listener);
    return () => { try { engine.removeEventListener('voiceschanged', listener); } catch { /* ignore */ } };
  } catch { return () => {}; }
}

/** 解析当前应使用的系统音色（手选有效则用之，否则按质量打分取第一名）。 */
export async function resolveSystemVoice(
  targetLang: string,
  preferredId?: string | null,
  waitMs = WEB_VOICES_WAIT_MS,
): Promise<ResolvedSystemVoice> {
  const [entries, savedId] = await Promise.all([
    listSystemVoices({ waitMs }),
    preferredId !== undefined ? Promise.resolve(preferredId ?? '') : loadSystemVoiceId(),
  ]);
  const picked = pickSystemVoice(entries.map(e => e.info), targetLang, savedId);
  const entry = picked.voice ? entries.find(e => e.info.id === picked.voice!.id) : undefined;
  return {
    voice: picked.voice,
    webVoice: entry?.webVoice,
    fallback: picked.fallback,
    entries,
  };
}

/** 一句话试听当前选中（或自动推荐）的系统音色，返回立即停止函数。 */
export function previewSystemVoice(
  text: string,
  targetLang: string,
  voiceId: string | null | undefined,
  callbacks: { onStart?: () => void; onDone?: () => void; onError?: () => void } = {},
): () => void {
  const claimId = 'anet-voice-preview';
  let stopped = false;
  let stopImpl: (() => void) | undefined;

  const stop = (notifyDone = false) => {
    if (stopped) return;
    stopped = true;
    stopImpl?.();
    stopImpl = undefined;
    releaseAudioPlayback(claimId);
    if (notifyDone) callbacks.onDone?.();
  };

  claimAudioPlayback(claimId, () => stop(true));

  void (async () => {
    const resolved = await resolveSystemVoice(targetLang, voiceId ?? '');
    if (stopped) return;
    const lang = resolved.voice?.lang || targetLang;
    if (Platform.OS === 'web') {
      const engine = globalThis.speechSynthesis;
      if (!engine || typeof SpeechSynthesisUtterance === 'undefined') {
        stop(false);
        callbacks.onError?.();
        return;
      }
      engine.cancel();
      const phrase = new SpeechSynthesisUtterance(text);
      phrase.lang = lang;
      if (resolved.webVoice) phrase.voice = resolved.webVoice;
      phrase.onstart = () => { if (!stopped) callbacks.onStart?.(); };
      phrase.onend = () => stop(true);
      phrase.onerror = () => {
        if (stopped) return;
        stop(false);
        callbacks.onError?.();
      };
      stopImpl = () => { try { engine.cancel(); } catch { /* ignore */ } };
      engine.speak(phrase);
    } else {
      const speech = await import('expo-speech');
      if (stopped) return;
      await speech.stop().catch(() => {});
      if (stopped) return;
      stopImpl = () => { void speech.stop().catch(() => {}); };
      speech.speak(text, {
        language: lang,
        voice: resolved.voice?.id,
        useApplicationAudioSession: true,
        onStart: () => { if (!stopped) callbacks.onStart?.(); },
        onDone: () => stop(true),
        onStopped: () => stop(true),
        onError: () => {
          if (stopped) return;
          stop(false);
          callbacks.onError?.();
        },
      });
    }
  })().catch(() => {
    if (!stopped) {
      stop(false);
      callbacks.onError?.();
    }
  });

  return () => stop(true);
}
