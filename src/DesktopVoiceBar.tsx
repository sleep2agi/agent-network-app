import { t } from './i18n';
import { useTranslation } from './i18n-react';
import './i18n-chat';
// 桌面语音输入的界面(模型与理由见 desktop-voice-bar-model.ts):
//   · DesktopMicButton:输入框工具栏里的 🎤,点一下开始录音(不是按住)。
//   · DesktopVoiceBar:录音中代替工具栏那一行的录音条 —— 红点 · 电平条 · 计时 · 提示 ……「取消 ✕」「完成 ✓」,
//     Enter = 完成、Esc = 取消;流式中间结果作为灰色预览字显示在输入框里(条的上方)。
// 状态全在 useVoiceInput,动作(开始 / 完成 / 取消)由 ChatScreen 传进来,和它的选区冻结、插到光标处同一条路。
import { useEffect, useRef, useState } from 'react';
import { ActivityIndicator, Modal, Platform, Pressable, ScrollView, StyleSheet, useWindowDimensions, View } from 'react-native';
import { Text } from './ui-text';
import { Ionicons } from './icons';
import { colors, onThemeChange, radius, spacing } from './theme';
import { ds } from './ui-scale';
import { formatElapsed } from './voice-input-model';
import { barKeyAction, isRecordingPhase } from './desktop-voice-bar-model';
import { LIMITS, type VoiceInput } from './useVoiceInput';
import { withBasePadding } from './modal-safe-area';
import { useModalSafePadding } from './safe-area-runtime';

// mousedown 的默认动作会把焦点从输入框挪到按钮上:阻止它 → 录音期间输入框保持焦点、选区不动。
const keepInputFocus = Platform.OS === 'web' ? { onMouseDown: (e: { preventDefault(): void }) => e.preventDefault() } : null;

export function DesktopMicButton({ voice, onPress }: { voice: VoiceInput; onPress: () => void }) {
  useTranslation();
  return (
    <Pressable
      {...keepInputFocus}
      accessibilityRole="button"
      accessibilityLabel={voice.configured ? t('voice.input') : t('voice.unconfigured')}
      accessibilityHint={voice.configured ? t('voice.tapHint') : t('voice.setupHint')}
      onPress={onPress}
      hitSlop={6}
      testID="voice-mic"
      style={({ pressed, hovered }: any) => [styles.mic, (hovered || pressed) && styles.micHover]}
    >
      <Ionicons name="mic-outline" size={20} color={voice.configured ? colors.textSecondary : colors.textMuted} />
    </Pressable>
  );
}

const BARS = 7;

/** This is another view of the composer's current take. It never opens or sends audio. */
function FullscreenDictation({ voice, hint, target, onShrink, onDone, onCancel }: {
  voice: VoiceInput; hint?: string; target?: string; onShrink(): void; onDone(): void; onCancel(): void;
}) {
  const { phase } = voice.state;
  const active = isRecordingPhase(phase);
  const busy = phase === 'transcribing';
  const safe = useModalSafePadding('fullScreen');
  const { width, height } = useWindowDimensions();
  const compact = width < 520 || height < 480;
  const status = t(busy ? 'voice.transcribing' : phase === 'starting' ? 'voice.preparing' : 'voice.dictating');
  const [samples, setSamples] = useState<number[]>([]);
  // Read the existing microphone level. No second recorder or animation timer.
  useEffect(() => {
    if (phase !== 'recording') return;
    setSamples(history => [...history.slice(-15), Math.max(0, Math.min(1, voice.level))]);
  }, [phase, voice.level, voice.elapsedMs]);
  const transcript = useRef<ScrollView>(null);
  const finish = useRef<View>(null);
  return (
    <Modal visible presentationStyle="fullScreen" animationType="none" onRequestClose={onShrink} onShow={() => finish.current?.focus()}>
      <View testID="voice-fullscreen" accessibilityViewIsModal
        style={[styles.screen, withBasePadding(safe, compact ? 16 : 28)]}>
        <View style={styles.top}>
          <View style={styles.heading}>
            <Ionicons name="mic-outline" size={20} color={colors.accent} />
            <Text style={styles.headingText} numberOfLines={1}>{t('voice.input')}</Text>
            <Text style={styles.target} numberOfLines={1}>{target}</Text>
          </View>
          <Pressable testID="voice-fullscreen-shrink" accessibilityRole="button"
            accessibilityLabel={t('voice.shrink')} onPress={onShrink}
            style={({ pressed, hovered }: { pressed: boolean; hovered?: boolean }) => [styles.shrink, (pressed || hovered) && styles.buttonHover]}>
            <Ionicons name="contract-outline" size={18} color={colors.text} />
            <Text style={styles.buttonText}>{t('voice.shrink')}</Text>
          </Pressable>
        </View>
        <ScrollView ref={transcript} style={styles.scroll} contentContainerStyle={styles.center}
          onContentSizeChange={() => { if (voice.interim) transcript.current?.scrollToEnd({ animated: false }); }}>
          <Text style={[styles.status, compact && styles.statusSmall]} accessibilityLiveRegion="polite">{status}</Text>
          {busy ? <ActivityIndicator size="large" color={colors.accent} style={styles.wave} /> : (
            <>
              <View style={[styles.wave, compact && styles.waveSmall]} accessible={false} testID="voice-fullscreen-level">
                {Array.from({ length: 31 }, (_, i) => {
                  const distance = Math.abs(15 - i);
                  const sample = samples[samples.length - 1 - distance] ?? 0;
                  return <View key={i} style={[styles.sample, { height: 5 + Math.round(sample * (compact ? 46 : 78)),
                    opacity: 1 - 0.7 * distance / 15 }]} />;
                })}
              </View>
              <Text style={styles.time} testID="voice-fullscreen-elapsed">
                {formatElapsed(voice.elapsedMs)}<Text style={styles.limit}>{' / ' + formatElapsed(LIMITS.maxSeconds * 1000)}</Text>
              </Text>
            </>
          )}
          {voice.interim ? <Text testID="voice-fullscreen-interim" style={styles.transcript}>{voice.interim}</Text> : null}
          <Text style={styles.description}>{t(target ? 'voice.draftAfterDone' : 'voice.textAfterDone')}</Text>
          {!!voice.sourceLabel && <Text style={styles.source}>{voice.sourceLabel}</Text>}
        </ScrollView>
        <View style={[styles.footer, !compact && styles.footerWide]}>
          <View style={styles.actions}>
            <Pressable testID="voice-fullscreen-cancel" accessibilityRole="button" disabled={!active}
              accessibilityLabel={t('voice.cancelRecording')} onPress={onCancel}
              style={({ pressed, hovered }: { pressed: boolean; hovered?: boolean }) => [styles.cta, (pressed || hovered) && styles.buttonHover, !active && styles.disabled]}>
              <Ionicons name="close-outline" size={20} color={colors.text} />
              <Text style={styles.ctaLabel}>{t('chat.cancel')}</Text>
            </Pressable>
            <Pressable ref={finish} testID="voice-fullscreen-done" accessibilityRole="button" disabled={!active}
              accessibilityLabel={t('voice.doneRecording')} onPress={onDone}
              style={({ pressed }) => [styles.cta, styles.done, pressed && { opacity: 0.8 }, !active && styles.disabled]}>
              <Ionicons name="checkmark" size={20} color={colors.onAccent} />
              <Text style={[styles.ctaLabel, styles.doneText]}>{t(target ? 'voice.insertDraft' : 'voice.done')}</Text>
            </Pressable>
          </View>
          {active && <Text style={styles.shortcuts}>{hint ?? t('voice.dictationKeys')}</Text>}
        </View>
      </View>
    </Modal>
  );
}


/** hint:用键盘快捷键录音时换成快捷键自己的结束 / 取消说法(voice-shortcut-model.ts kbdVoiceHint)。 */
export function DesktopVoiceBar({ voice, target, onDone, onCancel, hint }: { voice: VoiceInput; target?: string; onDone: () => void; onCancel: () => void; hint?: string }) {
  useTranslation();
  const { phase } = voice.state;
  const [expanded, setExpanded] = useState(false);
  const [barWidth, setBarWidth] = useState(0);
  const tight = barWidth > 0 && barWidth < 342;
  const recording = isRecordingPhase(phase);
  const live = phase === 'recording' || phase === 'cancelArmed';
  const actions = useRef({ onDone, onCancel, phase });
  actions.current = { onDone, onCancel, phase };
  // Enter / Esc:window 捕获阶段,先于输入框自己的 Enter 发送。
  useEffect(() => {
    const win = (globalThis as any).window;
    if (!win?.addEventListener) return;
    const onKey = (e: KeyboardEvent) => {
      const a = barKeyAction(actions.current.phase, e);
      if (!a || e.defaultPrevented) return;
      // Respect a button explicitly focused via Tab; Enter must not confirm a
      // take while the user is on Cancel or Minimize.
      if (a === 'done' && (e.target as Element | null)?.closest?.('[role="button"]')) return;
      e.preventDefault();
      e.stopPropagation();
      if (a === 'done') actions.current.onDone();
      else if (a === 'cancel') actions.current.onCancel();
    };
    win.addEventListener('keydown', onKey, true);
    return () => win.removeEventListener('keydown', onKey, true);
  }, []);
  return (
    <>
      {voice.sourceLabel && !voice.interim && live ? (
        <Text style={styles.ghost} numberOfLines={1} testID="voice-bar-source">{voice.sourceLabel}</Text>
      ) : null}
      {voice.interim ? (
        <Text style={styles.ghost} numberOfLines={2} ellipsizeMode="head" testID="voice-bar-interim">{voice.interim}</Text>
      ) : null}
      <View style={[styles.bar, tight && styles.tight]} testID="voice-bar" onLayout={e => setBarWidth(e.nativeEvent.layout.width)} accessibilityLiveRegion="polite">
        <View style={[styles.dot, !live && styles.dotIdle]} testID="voice-bar-dot" />
        {phase === 'transcribing' ? (
          <ActivityIndicator size="small" color={colors.textSecondary} testID="voice-bar-spinner" />
        ) : (
          <View style={styles.levels} testID="voice-bar-level">
            {Array.from({ length: BARS }, (_, i) => {
              const shape = 1 - Math.abs(i - (BARS - 1) / 2) / ((BARS + 1) / 2);
              const h = live ? 4 + Math.round(14 * Math.min(1, voice.level * (0.6 + shape) * 2)) : 4;
              return <View key={i} style={[styles.level, { height: h }]} />;
            })}
          </View>
        )}
        <Text style={styles.elapsed} testID="voice-bar-elapsed">{formatElapsed(voice.elapsedMs)}</Text>
        <Text style={[styles.hint, tight && { flexBasis: 0 }]} numberOfLines={1} testID="voice-bar-hint">{hint ?? t(phase === 'transcribing' ? 'voice.transcribing' : phase === 'starting' ? 'voice.preparing' : 'voice.recordingDesktop')}</Text>
        <Pressable {...keepInputFocus} testID="voice-bar-expand" accessibilityRole="button"
          accessibilityLabel={t('voice.expandLabel')} accessibilityState={{ expanded }}
          onPress={() => setExpanded(true)}
          style={({ pressed, hovered }: { pressed: boolean; hovered?: boolean }) => [styles.expand, (pressed || hovered) && styles.buttonHover]}>
          <Ionicons name="expand-outline" size={16} color={colors.accent} />
          {barWidth >= 396 && <Text style={styles.expandText}>{t('voice.expand')}</Text>}
        </Pressable>
        <Pressable
          {...keepInputFocus}
          accessibilityRole="button"
          accessibilityLabel={t('voice.cancelRecording')}
          disabled={!recording}
          onPress={onCancel}
          testID="voice-bar-cancel"
          style={({ pressed, hovered }: any) => [styles.button, (hovered || pressed) && styles.buttonHover, !recording && styles.disabled]}
        >
          <Ionicons name="close" size={16} color={colors.textSecondary} />
          {!tight && <Text style={styles.buttonText}>{t('chat.cancel')}</Text>}
        </Pressable>
        <Pressable
          {...keepInputFocus}
          accessibilityRole="button"
          accessibilityLabel={t('voice.doneRecording')}
          disabled={!recording}
          onPress={onDone}
          testID="voice-bar-done"
          style={({ pressed }) => [styles.button, styles.done, pressed && { opacity: 0.75 }, !recording && styles.disabled]}
        >
          <Ionicons name="checkmark" size={16} color={colors.onAccent} />
          {!tight && <Text style={[styles.buttonText, styles.doneText]}>{t('voice.done')}</Text>}
        </Pressable>
      </View>
      {expanded && <FullscreenDictation voice={voice} hint={hint} target={target}
        onShrink={() => setExpanded(false)} onDone={onDone} onCancel={onCancel} />}
    </>
  );
}

const makeStyles = () => StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.bg },
  top: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 12 },
  heading: { flex: 1, flexDirection: 'row', gap: 10, alignItems: 'center', minWidth: 0 },
  headingText: { color: colors.text, fontSize: 16, fontWeight: '600' },
  target: { flex: 1, color: colors.textSecondary, fontSize: 14, minWidth: 0 },
  shrink: { flexDirection: 'row', gap: 6, alignItems: 'center', paddingHorizontal: 14, minHeight: 44, borderRadius: radius.pill, backgroundColor: colors.subtleFill },
  scroll: { flex: 1, minHeight: 0 },
  center: { flexGrow: 1, alignItems: 'center', justifyContent: 'center', paddingVertical: 16 },
  status: { color: colors.text, textAlign: 'center', fontSize: 32, lineHeight: 46, fontWeight: '600' },
  statusSmall: { fontSize: 24, lineHeight: 34 },
  wave: { flexDirection: 'row', alignItems: 'center', gap: 6, height: 112, marginVertical: 12 },
  waveSmall: { height: 64, gap: 2, marginVertical: 6 },
  sample: { borderRadius: radius.pill, backgroundColor: colors.accent, width: 5 },
  time: { color: colors.text, fontSize: 17, fontVariant: ['tabular-nums'], fontWeight: '500' },
  limit: { color: colors.textMuted, fontSize: 14, fontWeight: '400' },
  transcript: { maxWidth: 720, textAlign: 'center', fontSize: 23, lineHeight: 35, color: colors.text, marginTop: 24 },
  description: { color: colors.textSecondary, fontSize: 15, lineHeight: 23, textAlign: 'center', marginTop: 14 },
  source: { color: colors.textMuted, fontSize: 13, marginTop: 8, textAlign: 'center' },
  footer: { alignItems: 'center', gap: 14, paddingTop: 12 },
  footerWide: { paddingBottom: 28 },
  actions: { flexDirection: 'row', justifyContent: 'center', gap: 12 },
  cta: { minHeight: 50, paddingHorizontal: 22, borderRadius: radius.pill, backgroundColor: colors.card,
    flexDirection: 'row', justifyContent: 'center', alignItems: 'center', gap: 7, flexShrink: 1 },
  ctaLabel: { color: colors.text, fontSize: 16, fontWeight: '600', flexShrink: 1 },
  shortcuts: { fontSize: 13, color: colors.textSecondary, textAlign: 'center' },
  expand: { minWidth: 32, height: 32, borderRadius: radius.item, paddingHorizontal: 6, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 4 },
  expandText: { color: colors.accent, fontSize: 13, fontWeight: '500' },
  mic: { width: ds(32), height: ds(32), borderRadius: radius.pill, alignItems: 'center', justifyContent: 'center' },
  micHover: { backgroundColor: colors.rowHover },
  // 与工具栏同高、同一个 paddingTop:换上来时输入框不跳。
  // 2026-09-29 卡片化输入区:工具栏是 paddingTop 4 + 34 = 38 高(ChatScreen desktopToolbar),这里一致。
  tight: { gap: 3 },
  bar: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm, paddingTop: 4, height: 38 },
  dot: { width: 8, height: 8, borderRadius: radius.pill, backgroundColor: colors.failed },
  dotIdle: { backgroundColor: colors.textMuted },
  levels: { flexDirection: 'row', alignItems: 'center', gap: 2, height: 18 },
  level: { width: 3, borderRadius: radius.pill, backgroundColor: colors.accent },
  elapsed: { color: colors.text, fontSize: 12, fontVariant: ['tabular-nums'] },
  hint: { flex: 1, color: colors.textMuted, fontSize: 11 },
  button: { flexDirection: 'row', alignItems: 'center', gap: 4, height: ds(32), paddingHorizontal: spacing.md, borderRadius: radius.control, borderWidth: 1, borderColor: colors.border },
  buttonHover: { backgroundColor: colors.rowHover },
  buttonText: { color: colors.text, fontSize: 13, fontWeight: '600' },
  done: { backgroundColor: colors.accent, borderColor: colors.accent },
  doneText: { color: colors.onAccent },
  disabled: { opacity: 0.45 },
  ghost: { color: colors.textMuted, fontSize: 14, lineHeight: 21, fontStyle: 'italic' },
});

// 与其它组件同一套主题写法:模块级 styles 随主题重建。
let styles = makeStyles();
onThemeChange(() => { styles = makeStyles(); });
