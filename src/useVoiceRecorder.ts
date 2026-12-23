// 麦克风 → PCM 分段。按平台两条路,对外一个接口(VoiceRecorder)。
//
//   iOS 通话单独保持 playAndRecord 和蓝牙路由，常规听写沿用原来的录音模式。
//   安卓 / iOS:expo-audio 的 AudioStream(原生 AudioRecord / AVAudioEngine),请求 16 kHz
//              单声道 int16;设备给不了 16 kHz 时会回落到别的采样率,buffer 里带着实际值,
//              voice-wav.ts 统一重采样。
//   桌面(Tauri webview)/ 网页:mic-device.ts 开流(设置里选的麦克风,那台没了回落系统默认)
//              + Web Audio(ScriptProcessor,WKWebView / WebView2 / Chromium 都有),float32 → int16。macOS 要 Info.plist 的
//              NSMicrophoneUsageDescription + hardened runtime 的 audio-input entitlement
//              (src-tauri/Info.plist、Entitlements.plist),wry 自己会 grant 媒体权限请求。
//
// 🔴 录到的音频只在内存里,stop() 交出去后这里就丢掉引用;不落盘、不打日志。

import { useCallback, useEffect, useRef, useState } from 'react';
import { Platform } from 'react-native';
import { getRecordingPermissionsAsync, requestRecordingPermissionsAsync, setAudioModeAsync, useAudioStream } from 'expo-audio';
import { float32ToInt16, levelOf, TARGET_SAMPLE_RATE } from './voice-wav';
import { iosCallAvailable, openIOSCall } from '../modules/anet-call-audio';
import { micApiAvailable, openMicStream, stopStream } from './mic-device';
import { stopAllAudioPlayback } from './attachment-audio-model';
import { isCallAudioLocked } from './call-audio-lock';

export type Captured = { chunks: Int16Array[]; sampleRate: number; channels: number };

/** 录音中每段 PCM 的实时回调(流式识别用)。整段录音照样攒在 chunks 里,供回退极速版。 */
export type ChunkListener = (pcm: Int16Array, sampleRate: number, channels: number) => void;

export type StartResult =
  | { ok: true; echoCancellation?: boolean; mic?: string; output?: string }
  /** 刚弹过系统授权框(按住的手势已被打断):授权成功也要用户再按一次。 */
  | { ok: false; reason: string; permissionJustGranted?: boolean };

export type VoiceRecorder = {
  /** 本平台能不能录音(纯网页无 getUserMedia 时为 false)。 */
  supported: boolean;
  start(): Promise<StartResult>;
  /** 停止并交出录到的 PCM;没在录返回 null。 */
  stop(): Captured | null;
  /** 停止并丢弃。 */
  discard(): void;
  /** 0..1,约 10 次/秒刷新,只在录音中有意义。 */
  level: number;
  /** 设置 / 清除实时分段回调。null = 不要。 */
  setChunkListener(listener: ChunkListener | null): void;
};

const isNative = Platform.OS === 'android' || Platform.OS === 'ios';

type WebSession = { stream: MediaStream; ctx: AudioContext; node: ScriptProcessorNode; source: MediaStreamAudioSourceNode };

const webSupported = (): boolean => {
  const AC = (globalThis as { AudioContext?: unknown; webkitAudioContext?: unknown }).AudioContext
    ?? (globalThis as { webkitAudioContext?: unknown }).webkitAudioContext;
  return micApiAvailable() && !!AC;
};

export function useVoiceRecorder(streamOnly = false, onInterrupted?: () => void): VoiceRecorder {
  const duplex = streamOnly && Platform.OS === 'ios';
  const iosCall = useRef<ReturnType<typeof openIOSCall> | null>(null);
  const onLost = useRef(onInterrupted);
  onLost.current = onInterrupted;
  const generation = useRef(0);
  const chunksRef = useRef<Int16Array[]>([]);
  const rateRef = useRef<number>(TARGET_SAMPLE_RATE);
  const channelsRef = useRef<number>(1);
  const activeRef = useRef(false);
  const webRef = useRef<WebSession | null>(null);
  const [level, setLevel] = useState(0);
  const levelAtRef = useRef(0);
  const chunkListenerRef = useRef<ChunkListener | null>(null);
  const emitChunk = (pcm: Int16Array, rate: number, ch: number) => {
    const l = chunkListenerRef.current;
    if (!l) return;
    try { l(pcm, rate, ch); } catch { /* 流式出错不能影响录音本身 */ }
  };

  const pushLevel = (l: number) => {
    const now = Date.now();
    if (now - levelAtRef.current < 100) return;
    levelAtRef.current = now;
    setLevel(l);
  };

  const { stream: nativeStream } = useAudioStream({
    sampleRate: TARGET_SAMPLE_RATE,
    channels: 1,
    encoding: 'int16',
    onBuffer: (buf) => {
      if (!activeRef.current) return;
      // 拷贝一份:原生 buffer 可能被复用。
      const copy = new Int16Array(buf.data.slice(0));
      rateRef.current = buf.sampleRate || rateRef.current;
      channelsRef.current = buf.channels || channelsRef.current;
      if (!streamOnly) chunksRef.current.push(copy);
      pushLevel(levelOf(copy));
      emitChunk(copy, rateRef.current, channelsRef.current);
    },
  });

  const teardownWeb = () => {
    const s = webRef.current;
    webRef.current = null;
    if (!s) return;
    try { s.node.onaudioprocess = null; s.node.disconnect(); s.source.disconnect(); } catch { /* already gone */ }
    for (const t of s.stream.getTracks()) { try { t.stop(); } catch { /* ignore */ } }
    void s.ctx.close().catch(() => {});
  };

  const stopCapture = () => {
    ++generation.current;
    activeRef.current = false;
    if (duplex) {
      iosCall.current?.stop();
      iosCall.current = null;
    } else if (isNative) {
      try { nativeStream?.stop(); } catch { /* not started */ }
      if (Platform.OS === 'ios' && !isCallAudioLocked()) void setAudioModeAsync({ allowsRecording: false }).catch(() => {});
    } else {
      teardownWeb();
    }
    setLevel(0);
  };

  useEffect(() => () => {
    ++generation.current;
    if (activeRef.current) stopCapture();
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const start = useCallback(async (): Promise<StartResult> => {
    if (activeRef.current) return { ok: true };
    const id = ++generation.current;
    const stale = () => id !== generation.current;
    const cancelled = { ok: false, reason: 'cancelled' } as const;
    stopAllAudioPlayback();
    chunksRef.current = [];
    if (isNative) {
      if (!nativeStream) return { ok: false, reason: '当前设备不支持录音' };
      try {
        const current = await getRecordingPermissionsAsync();
        if (stale()) return cancelled;
        if (!current.granted) {
          if (!current.canAskAgain) return { ok: false, reason: '麦克风权限被拒绝,请到系统设置里允许' };
          const asked = await requestRecordingPermissionsAsync();
          if (stale()) return cancelled;
          if (!asked.granted) return { ok: false, reason: '需要麦克风权限才能语音输入' };
          if (!streamOnly) return { ok: false, reason: '已允许麦克风,请再次按住说话', permissionJustGranted: true };
        }
        if (duplex) {
          activeRef.current = true;
          const handle = iosCall.current = openIOSCall((chunk, rate) => {
            if (stale() || !activeRef.current) return;
            pushLevel(levelOf(chunk));
            emitChunk(chunk, rate, 1);
          }, () => { if (!stale()) onLost.current?.(); });
          const route = await handle.ready;
          if (stale()) { handle.stop(); return cancelled; }
          return { ok: true, mic: route.input, output: route.output };
        }
        if (Platform.OS === 'ios') await setAudioModeAsync({ allowsRecording: true, playsInSilentMode: true });
        if (stale()) {
          if (!activeRef.current && Platform.OS === 'ios' && !isCallAudioLocked()) {
            void setAudioModeAsync({ allowsRecording: false }).catch(() => {});
          }
          return cancelled;
        }
        rateRef.current = TARGET_SAMPLE_RATE;
        channelsRef.current = 1;
        activeRef.current = true;
        await nativeStream.start();
        if (stale()) {
          if (!activeRef.current) nativeStream.stop();
          return cancelled;
        }
        return { ok: true };
      } catch {
        if (stale()) return cancelled;
        stopCapture();
        return { ok: false, reason: '麦克风被占用或无法启动' };
      }
    }
    if (!webSupported()) return { ok: false, reason: '当前环境不支持录音' };
    let acquired: MediaStream | undefined;
    let context: AudioContext | undefined;
    try {
      const { stream: media } = await openMicStream();
      if (stale()) { stopStream(media); return cancelled; }
      acquired = media;
      const AC = (globalThis as any).AudioContext ?? (globalThis as any).webkitAudioContext;
      const ctx: AudioContext = new AC();
      context = ctx;
      const source = ctx.createMediaStreamSource(media);
      const node = ctx.createScriptProcessor(streamOnly ? 1024 : 4096, 1, 1);
      rateRef.current = ctx.sampleRate;
      channelsRef.current = 1;
      node.onaudioprocess = (e) => {
        if (!activeRef.current) return;
        const pcm = float32ToInt16(new Float32Array(e.inputBuffer.getChannelData(0)));
        if (!streamOnly) chunksRef.current.push(pcm);
        pushLevel(levelOf(pcm));
        emitChunk(pcm, rateRef.current, 1);
      };
      source.connect(node);
      node.connect(ctx.destination); // ScriptProcessor 不接到 destination 在部分引擎里不回调;输出是静音
      webRef.current = { stream: media, ctx, node, source };
      activeRef.current = true;
      if (ctx.state === 'suspended') await ctx.resume().catch(() => {});
      if (stale()) return cancelled;
      const track = media.getAudioTracks()[0];
      if (streamOnly) track?.addEventListener('ended', () => {
        if (!stale()) onLost.current?.();
      }, { once: true });
      return { ok: true, echoCancellation: track?.getSettings?.().echoCancellation === true, mic: track?.label };
    } catch (e) {
      if (stale()) return cancelled;
      stopStream(acquired);
      if (!webRef.current) void context?.close().catch(() => {});
      teardownWeb();
      const name = (e as { name?: string })?.name;
      if (name === 'NotAllowedError' || name === 'SecurityError') return { ok: false, reason: '麦克风权限被拒绝' };
      if (name === 'NotFoundError') return { ok: false, reason: '没有找到麦克风' };
      return { ok: false, reason: '麦克风无法启动' };
    }
  }, [nativeStream, streamOnly]);

  const stop = useCallback((): Captured | null => {
    const was = activeRef.current;
    stopCapture();
    const chunks = chunksRef.current;
    chunksRef.current = [];
    if (!was && chunks.length === 0) return null;
    return { chunks, sampleRate: rateRef.current, channels: channelsRef.current };
  }, [nativeStream, duplex]); // eslint-disable-line react-hooks/exhaustive-deps

  const discard = useCallback(() => {
    stopCapture();
    chunksRef.current = [];
  }, [nativeStream, duplex]); // eslint-disable-line react-hooks/exhaustive-deps

  const setChunkListener = useCallback((listener: ChunkListener | null) => { chunkListenerRef.current = listener; }, []);

  return { supported: duplex ? iosCallAvailable : isNative ? !!nativeStream : webSupported(), start, stop, discard, level, setChunkListener };
}
