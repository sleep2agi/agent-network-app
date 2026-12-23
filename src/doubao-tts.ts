// 豆包 V3 大模型单向超拟人 TTS 客户端（与 Hub server/src/voice-upstream.ts 协议完全对齐）。
// 仅在「网络未配置 Hub TTS、但本机已配置个人豆包语音凭据」时用于通话直连朗读；
// 未开通 TTS 资源或网络波动时抛类型化错误，由调用方无感降级回 #6555 优选系统自然音色。
//
// 🔴 安全红线：不打任何 console.*；错误与状态中严禁包含密钥、请求头或上游响应正文。

import { appFetch } from './app-fetch';
import { authMode, type VoiceCredentials } from './voice-credentials-model';
import { bytesToBase64 } from './voice-wav';

export const DOUBAO_TTS_V3_ENDPOINT = 'https://openspeech.bytedance.com/api/v3/tts/unidirectional';
export const DOUBAO_TTS_RESOURCE_V2 = 'seed-tts-2.0';
export const DOUBAO_TTS_RESOURCE_V1 = 'volc.service_type.10029';
export const DOUBAO_TTS_MODELS = ['bigmodel', DOUBAO_TTS_RESOURCE_V2, 'seed-tts-1.0'] as const;
export const DEFAULT_DOUBAO_TTS_VOICE = 'zh_female_vv_uranus_bigtts';
export const FALLBACK_DOUBAO_TTS_V1_VOICE = 'zh_female_cancan_mars_bigtts';

export type DoubaoTtsPreset = {
  readonly id: string;
  readonly nameKey: string;
  readonly noteKey: string;
};

export const DOUBAO_TTS_PRESETS: readonly DoubaoTtsPreset[] = [
  { id: 'zh_female_vv_uranus_bigtts', nameKey: 'speech.doubaoVoice.vivi', noteKey: 'speech.doubaoVoice.viviNote' },
  { id: 'zh_female_xiaohe_uranus_bigtts', nameKey: 'speech.doubaoVoice.xiaohe', noteKey: 'speech.doubaoVoice.xiaoheNote' },
  { id: 'zh_male_m191_uranus_bigtts', nameKey: 'speech.doubaoVoice.yunzhou', noteKey: 'speech.doubaoVoice.yunzhouNote' },
  { id: 'zh_female_cancan_mars_bigtts', nameKey: 'speech.doubaoVoice.cancan', noteKey: 'speech.doubaoVoice.cancanNote' },
];

const MAX_TTS_BYTES = 6 * 1024 * 1024;
const MAX_TTS_BASE64_LEN = 8_388_608;
const DEFAULT_TIMEOUT_MS = 10_000;
// Only real resource-not-granted codes fall back V2 -> V1 and map to 'not_enabled'.
// Transient server errors (55000000) and single-sentence param issues (45000000) must NOT trip the breaker.
const RESOURCE_FALLBACK_CODES = new Set(['45000010', '45000030']);
export const DOUBAO_TTS_COOLDOWN_MS = 60_000;
export const DOUBAO_TTS_NEW_CALL_PROBE_MIN_ELAPSED_MS = 15_000;

export type DoubaoTtsErrorCode =
  | 'not_configured'
  | 'auth_failed'
  | 'not_enabled'
  | 'rate_limited'
  | 'invalid_response'
  | 'timeout'
  | 'network'
  | 'aborted';

export class DoubaoTtsError extends Error {
  constructor(public readonly code: DoubaoTtsErrorCode, public readonly upstream?: string) {
    super(upstream ? `${code} (${upstream})` : code);
    this.name = 'DoubaoTtsError';
  }
}

export type DoubaoTtsResponse = {
  status: number;
  headers: { get(name: string): string | null };
  text(): Promise<string>;
  arrayBuffer(): Promise<ArrayBuffer>;
};

export type DoubaoTtsFetch = (
  url: string,
  init: { method: string; headers: Record<string, string>; body: string; signal?: AbortSignal },
) => Promise<DoubaoTtsResponse>;

const defaultFetch: DoubaoTtsFetch = (url, init) => appFetch(url, init as RequestInit) as Promise<DoubaoTtsResponse>;

const B64_TABLE = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';

export function base64ToBytes(b64: string): Uint8Array {
  const clean = b64.trim();
  if (!clean || clean.length % 4 !== 0 || !/^[A-Za-z0-9+/]*={0,2}$/.test(clean)) {
    throw new DoubaoTtsError('invalid_response');
  }
  const pad = clean.endsWith('==') ? 2 : clean.endsWith('=') ? 1 : 0;
  const out = new Uint8Array((clean.length / 4) * 3 - pad);
  let oi = 0;
  for (let i = 0; i < clean.length; i += 4) {
    const a = B64_TABLE.indexOf(clean[i]);
    const b = B64_TABLE.indexOf(clean[i + 1]);
    const c = clean[i + 2] === '=' ? 0 : B64_TABLE.indexOf(clean[i + 2]);
    const d = clean[i + 3] === '=' ? 0 : B64_TABLE.indexOf(clean[i + 3]);
    if (a < 0 || b < 0 || c < 0 || d < 0) throw new DoubaoTtsError('invalid_response');
    const n = (a << 18) | (b << 12) | (c << 6) | d;
    out[oi++] = (n >> 16) & 0xff;
    if (clean[i + 2] !== '=') out[oi++] = (n >> 8) & 0xff;
    if (clean[i + 3] !== '=') out[oi++] = n & 0xff;
  }
  return out;
}

function concatBytes(parts: readonly Uint8Array[], total: number): Uint8Array {
  const out = new Uint8Array(total);
  let offset = 0;
  for (const part of parts) { out.set(part, offset); offset += part.byteLength; }
  return out;
}

export function resolveDoubaoTtsResourceIds(model: string, speaker: string): string[] {
  if (model === DOUBAO_TTS_RESOURCE_V2) return [DOUBAO_TTS_RESOURCE_V2];
  if (model === 'seed-tts-1.0' || model === DOUBAO_TTS_RESOURCE_V1) return [DOUBAO_TTS_RESOURCE_V1];
  if (/(?:_mars_bigtts|_moon_bigtts)$/i.test(speaker)) return [DOUBAO_TTS_RESOURCE_V1, DOUBAO_TTS_RESOURCE_V2];
  return [DOUBAO_TTS_RESOURCE_V2, DOUBAO_TTS_RESOURCE_V1];
}

export function buildDoubaoTtsHeaders(creds: VoiceCredentials, resourceId: string, requestId: string): Record<string, string> {
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    'X-Api-Resource-Id': resourceId,
    'X-Api-Request-Id': requestId,
  };
  if (authMode(creds) === 'app-token') {
    headers['X-Api-App-Id'] = creds.appId;
    headers['X-Api-App-Key'] = creds.appId;
    headers['X-Api-Access-Key'] = creds.accessToken;
  } else {
    headers['X-Api-Key'] = creds.accessToken;
  }
  return headers;
}

export function parseDoubaoTtsNdjson(rawText: string, limit = MAX_TTS_BYTES): { audio?: Uint8Array; errorCode?: string } {
  const lines = rawText.split(/\r?\n/);
  const chunks: Uint8Array[] = [];
  let total = 0;
  let sawFrame = false;
  for (const rawLine of lines) {
    const line = rawLine.trim().replace(/^data:\s*/i, '');
    if (!line || line === '[DONE]') continue;
    let frame: unknown;
    try { frame = JSON.parse(line); } catch { throw new DoubaoTtsError('invalid_response'); }
    if (!frame || typeof frame !== 'object' || Array.isArray(frame)) throw new DoubaoTtsError('invalid_response');
    sawFrame = true;
    const rec = frame as Record<string, unknown>;
    const code = rec.code;
    if (code !== undefined && code !== 0 && code !== '0' && code !== 20000000 && code !== '20000000') {
      return { errorCode: String(code) };
    }
    if (typeof rec.data === 'string' && rec.data.length > 0) {
      const part = base64ToBytes(rec.data);
      total += part.byteLength;
      if (total > limit) throw new DoubaoTtsError('invalid_response');
      chunks.push(part);
    }
  }
  if (!sawFrame || !chunks.length) throw new DoubaoTtsError('invalid_response');
  return { audio: concatBytes(chunks, total) };
}

export function validateMp3Audio(bytes: Uint8Array, secret = '', limit = MAX_TTS_BYTES): string {
  const validHeader = bytes.byteLength >= 4 && (
    (bytes[0] === 0x49 && bytes[1] === 0x44 && bytes[2] === 0x33) ||
    (bytes[0] === 0xff && (bytes[1] & 0xe0) === 0xe0)
  );
  if (!validHeader || bytes.byteLength > limit) throw new DoubaoTtsError('invalid_response');
  const b64 = bytesToBase64(bytes);
  if (b64.length > MAX_TTS_BASE64_LEN || (secret && b64.includes(secret))) {
    throw new DoubaoTtsError('invalid_response');
  }
  return b64;
}

const newRequestId = (): string => {
  const c = (globalThis as { crypto?: { randomUUID?: () => string } }).crypto;
  if (c?.randomUUID) return c.randomUUID();
  const h = () => Math.floor(Math.random() * 0x10000).toString(16).padStart(4, '0');
  return `${h()}${h()}-${h()}-4${h().slice(1)}-a${h().slice(1)}-${h()}${h()}${h()}`;
};

function mapErrorCode(code: string): DoubaoTtsError {
  if (/^(?:429|45000292)/.test(code)) return new DoubaoTtsError('rate_limited', code);
  if (/^401/.test(code)) return new DoubaoTtsError('auth_failed', code);
  if (code === '55000000' || /^55\d{6}$/.test(code)) return new DoubaoTtsError('network', code);
  if (code === '45000000') return new DoubaoTtsError('invalid_response', code);
  if (/^403/.test(code) || RESOURCE_FALLBACK_CODES.has(code) || /^450000(?:1[0-9]|3[0-9])$/.test(code)) {
    return new DoubaoTtsError('not_enabled', code);
  }
  return new DoubaoTtsError('invalid_response', code);
}

/** 个人豆包凭据直连 V3 单向 TTS，返回 base64 MP3（可直接交给 playSpeech 播放）。 */
export async function synthesizeDoubaoTts(
  creds: VoiceCredentials | null,
  text: string,
  opts: {
    speaker?: string;
    model?: string;
    signal?: AbortSignal;
    fetchImpl?: DoubaoTtsFetch;
    timeoutMs?: number;
    requestId?: () => string;
  } = {},
): Promise<string> {
  if (!creds?.accessToken) throw new DoubaoTtsError('not_configured');
  const cleanText = text.trim();
  if (!cleanText || cleanText.length > 1200) throw new DoubaoTtsError('invalid_response');
  if (opts.signal?.aborted) throw new DoubaoTtsError('aborted');

  const baseSpeaker = (opts.speaker || '').trim() || DEFAULT_DOUBAO_TTS_VOICE;
  const resourceIds = resolveDoubaoTtsResourceIds(opts.model || 'bigmodel', baseSpeaker);
  const fetchImpl = opts.fetchImpl ?? defaultFetch;
  const timeoutMs = opts.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const reqId = opts.requestId ?? newRequestId;

  for (let i = 0; i < resourceIds.length; i++) {
    const resourceId = resourceIds[i];
    const hasFallback = i + 1 < resourceIds.length;
    const speaker = resourceId === DOUBAO_TTS_RESOURCE_V1 && /_uranus_bigtts$/i.test(baseSpeaker)
      ? FALLBACK_DOUBAO_TTS_V1_VOICE
      : baseSpeaker;
    const headers = buildDoubaoTtsHeaders(creds, resourceId, reqId());
    const body = JSON.stringify({
      user: { uid: 'agent-network-app' },
      req_params: { text: cleanText, speaker, audio_params: { format: 'mp3', sample_rate: 24000 } },
    });

    const ctrl = typeof AbortController !== 'undefined' ? new AbortController() : undefined;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let onAbort: (() => void) | undefined;
    const raceTimeout = new Promise<never>((_, reject) => {
      onAbort = () => { ctrl?.abort(); reject(new DoubaoTtsError('aborted')); };
      opts.signal?.addEventListener('abort', onAbort, { once: true });
      timer = setTimeout(() => { ctrl?.abort(); reject(new DoubaoTtsError('timeout')); }, timeoutMs);
    });

    try {
      const res = await Promise.race([
        fetchImpl(DOUBAO_TTS_V3_ENDPOINT, { method: 'POST', headers, body, signal: ctrl?.signal }),
        raceTimeout,
      ]);
      const apiStatus = (res.headers.get('X-Api-Status-Code') ?? '').trim();
      const contentType = (res.headers.get('Content-Type') ?? '').trim();
      if (res.status === 429) throw new DoubaoTtsError('rate_limited', '429');
      if (res.status !== 200) {
        const canRetry = hasFallback && (
          (res.status === 403 && (!apiStatus || RESOURCE_FALLBACK_CODES.has(apiStatus))) ||
          RESOURCE_FALLBACK_CODES.has(apiStatus)
        );
        if (canRetry) continue;
        if (res.status === 401) throw new DoubaoTtsError('auth_failed', '401');
        if (res.status === 403) throw new DoubaoTtsError('not_enabled', apiStatus || '403');
        throw new DoubaoTtsError('network', res.status ? String(res.status) : undefined);
      }
      if (apiStatus && apiStatus !== '20000000' && apiStatus !== '0') {
        if (hasFallback && RESOURCE_FALLBACK_CODES.has(apiStatus)) continue;
        throw mapErrorCode(apiStatus);
      }
      if (/^audio\/(?:mpeg|mp3)\b/i.test(contentType)) {
        const buf = await Promise.race([res.arrayBuffer(), raceTimeout]);
        return validateMp3Audio(new Uint8Array(buf), creds.accessToken);
      }
      const rawText = await Promise.race([res.text(), raceTimeout]);
      if (rawText.includes(creds.accessToken)) throw new DoubaoTtsError('invalid_response');
      const parsed = parseDoubaoTtsNdjson(rawText);
      if (parsed.errorCode !== undefined) {
        if (hasFallback && RESOURCE_FALLBACK_CODES.has(parsed.errorCode)) continue;
        throw mapErrorCode(parsed.errorCode);
      }
      return validateMp3Audio(parsed.audio!, creds.accessToken);
    } catch (err) {
      if (err instanceof DoubaoTtsError) throw err;
      throw new DoubaoTtsError('network');
    } finally {
      if (onAbort) opts.signal?.removeEventListener('abort', onAbort);
      if (timer) clearTimeout(timer);
    }
  }
  throw new DoubaoTtsError('not_enabled');
}

// ── 本次运行内个人豆包 TTS 冷却记忆（60s TTL，不存明文密钥；到期/新通话/换 Key 自动重探） ────────
export type PersonalDoubaoTtsUnavailableReason = 'not_enabled' | 'auth_failed';
const disabledFingerprints = new Map<string, { expiresAt: number; reason: PersonalDoubaoTtsUnavailableReason }>();
const ttsStateListeners = new Set<() => void>();
const emitTtsState = () => { for (const fn of ttsStateListeners) { try { fn(); } catch { /* ignore */ } } };

export function subscribePersonalDoubaoTtsState(listener: () => void): () => void {
  ttsStateListeners.add(listener);
  return () => { ttsStateListeners.delete(listener); };
}

function credentialFingerprint(creds: VoiceCredentials): string {
  const token = creds.accessToken || '';
  const tail = token.slice(-4);
  return `${authMode(creds)}|${creds.appId || ''}|${token.length}|${tail}`;
}

export function personalDoubaoTtsUnavailableReason(
  creds: VoiceCredentials | null | undefined,
  now = Date.now(),
): PersonalDoubaoTtsUnavailableReason | null {
  if (!creds?.accessToken) return null;
  const fp = credentialFingerprint(creds);
  const entry = disabledFingerprints.get(fp);
  if (!entry) return null;
  if (now >= entry.expiresAt) {
    disabledFingerprints.delete(fp);
    return null;
  }
  return entry.reason;
}

export function canUsePersonalDoubaoTts(creds: VoiceCredentials | null | undefined, now = Date.now()): boolean {
  if (!creds?.accessToken) return false;
  return personalDoubaoTtsUnavailableReason(creds, now) === null;
}

export function markPersonalDoubaoTtsUnavailable(
  creds: VoiceCredentials,
  now = Date.now(),
  ttlMs = DOUBAO_TTS_COOLDOWN_MS,
  reason: PersonalDoubaoTtsUnavailableReason = 'not_enabled',
): void {
  if (!creds.accessToken) return;
  disabledFingerprints.set(credentialFingerprint(creds), { expiresAt: now + Math.max(0, ttlMs), reason });
  emitTtsState();
}

/**
 * 新发起一通电话时，若上次冷却已超过 15 秒，则清除冷却记录允许重新探活恢复。
 */
export function allowPersonalDoubaoTtsReprobeOnNewCall(
  creds: VoiceCredentials | null | undefined,
  now = Date.now(),
): boolean {
  if (!creds?.accessToken) return false;
  const fp = credentialFingerprint(creds);
  const entry = disabledFingerprints.get(fp);
  if (!entry) return true;
  const reprobeAfter = entry.expiresAt - (DOUBAO_TTS_COOLDOWN_MS - DOUBAO_TTS_NEW_CALL_PROBE_MIN_ELAPSED_MS);
  if (now >= reprobeAfter) {
    disabledFingerprints.delete(fp);
    emitTtsState();
    return true;
  }
  return false;
}

export function resetPersonalDoubaoTtsState(): void {
  disabledFingerprints.clear();
  emitTtsState();
}

const DOUBAO_SHORT_NAMES: Record<string, [string, string]> = {
  zh_female_vv_uranus_bigtts: ['Vivi 2.0', 'Vivi 2.0'],
  zh_female_xiaohe_uranus_bigtts: ['小何 2.0', 'Xiaohe 2.0'],
  zh_male_m191_uranus_bigtts: ['云舟 2.0', 'Yunzhou 2.0'],
  zh_female_cancan_mars_bigtts: ['灿灿', 'Cancan'],
};

export function doubaoVoiceShortName(voiceId: string | null | undefined, lang: 'zh' | 'en' = 'zh'): string {
  const id = (voiceId || '').trim() || DEFAULT_DOUBAO_TTS_VOICE;
  const pair = DOUBAO_SHORT_NAMES[id] ?? DOUBAO_SHORT_NAMES[DEFAULT_DOUBAO_TTS_VOICE];
  return lang === 'en' ? pair[1] : pair[0];
}

export interface CallOutputVoiceSummary {
  activeSource: 'team' | 'personal_doubao' | 'system';
  activeVoiceLabel: string;
  showDoubaoPresets: boolean;
  showDoubao403Notice: boolean;
}

/** Compute effective in-call output voice label & 403 fallback banner visibility (secret-free). */
export function resolveCallOutputVoiceSummary(input: {
  hasTeamTts: boolean;
  teamTtsLabel?: string;
  hasPersonalDoubao: boolean;
  doubaoUnavailableReason: PersonalDoubaoTtsUnavailableReason | null;
  personalDoubaoVoiceId?: string;
  systemVoiceName?: string | null;
  lang: 'zh' | 'en';
}): CallOutputVoiceSummary {
  if (input.hasTeamTts) {
    const fallback = input.lang === 'en' ? 'Team voice' : '团队语音';
    return {
      activeSource: 'team',
      activeVoiceLabel: (input.teamTtsLabel || '').trim() || fallback,
      showDoubaoPresets: false,
      showDoubao403Notice: false,
    };
  }
  if (input.hasPersonalDoubao && !input.doubaoUnavailableReason) {
    const short = doubaoVoiceShortName(input.personalDoubaoVoiceId, input.lang);
    return {
      activeSource: 'personal_doubao',
      activeVoiceLabel: input.lang === 'en' ? `Doubao Natural · ${short}` : `豆包超拟人 · ${short}`,
      showDoubaoPresets: true,
      showDoubao403Notice: false,
    };
  }
  const sysPrefix = input.lang === 'en' ? 'System voice' : '系统语音';
  const sysName = (input.systemVoiceName || '').trim();
  return {
    activeSource: 'system',
    activeVoiceLabel: sysName ? `${sysPrefix} · ${sysName}` : sysPrefix,
    showDoubaoPresets: false,
    showDoubao403Notice: input.hasPersonalDoubao && input.doubaoUnavailableReason === 'not_enabled',
  };
}

// ── HubVoiceModels 共享纯逻辑（ASR / TTS 渠道的 Doubao 模型与保存载荷构造） ──────────────────
export type SpeechChannelLike = 'asr' | 'tts';
export type SpeechSourceLike = { id: string; label: string; host: string; revision: string; models: string[] };

const DOUBAO_BASE_SOURCE: SpeechSourceLike = {
  id: 'doubao', label: 'Doubao', revision: '', models: ['bigmodel'], host: 'openspeech.bytedance.com',
};

export function doubaoModelsForChannel(channel: SpeechChannelLike, hubModels?: readonly string[]): string[] {
  if (channel === 'asr') return ['bigmodel'];
  const merged = new Set<string>(DOUBAO_TTS_MODELS);
  for (const m of hubModels ?? []) if (m && m.trim()) merged.add(m.trim());
  return [...merged];
}

export function speechSourceChoices(sources: readonly SpeechSourceLike[], channel: SpeechChannelLike): SpeechSourceLike[] {
  const providers = sources.filter(s => s.id !== 'doubao');
  const saved = sources.find(s => s.id === 'doubao');
  const doubaoSource: SpeechSourceLike = {
    ...(saved ?? DOUBAO_BASE_SOURCE),
    models: doubaoModelsForChannel(channel, saved?.models),
  };
  providers.unshift(doubaoSource);
  return providers;
}

export function doubaoModelLabelKey(model: string): string | null {
  if (model === 'bigmodel') return 'speech.doubaoModel.bigmodel';
  if (model === DOUBAO_TTS_RESOURCE_V2) return 'speech.doubaoModel.v2';
  if (model === 'seed-tts-1.0') return 'speech.doubaoModel.v1';
  return null;
}

export function defaultVoiceForSource(sourceId: string | undefined, channel: SpeechChannelLike, existingVoice?: string): string {
  if (channel === 'asr') return '';
  if (existingVoice && existingVoice.trim()) return existingVoice.trim();
  return sourceId === 'doubao' ? DEFAULT_DOUBAO_TTS_VOICE : '';
}

