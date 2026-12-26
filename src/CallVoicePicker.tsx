// #6687 — In-call lightweight reading voice picker (Doubao presets + ranked natural system voices
// + inline preview + transparent Doubao 403 fallback banner). Zero console.*, zero fontWeight > '600'.
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Pressable, ScrollView, StyleSheet, View } from 'react-native';
import {
  DEFAULT_DOUBAO_TTS_VOICE,
  DOUBAO_TTS_COOLDOWN_MS,
  DOUBAO_TTS_PRESETS,
  DoubaoTtsError,
  doubaoVoiceShortName,
  markPersonalDoubaoTtsUnavailable,
  personalDoubaoTtsUnavailableReason,
  resolveCallOutputVoiceSummary,
  subscribePersonalDoubaoTtsState,
  synthesizeDoubaoTts,
  type CallOutputVoiceSummary,
} from './doubao-tts';
import { currentLanguage, registerTranslations } from './i18n';
import { useTranslation } from './i18n-react';
import { Ionicons } from './icons';
import { playSpeech } from './SpeechPlayback';
import { listSystemVoices, previewSystemVoice, subscribeSystemVoices } from './system-voice';
import {
  formatSystemVoiceName,
  formatSystemVoiceOptionLabel,
  pickSystemVoice,
  selectableSystemVoices,
  type SystemVoiceInfo,
} from './system-voice-rank';
import { colors, onThemeChange, radius } from './theme';
import { Text } from './ui-text';
import { loadVoiceCredentials, subscribeVoiceCredentials } from './voice-credentials';
import type { VoiceCredentials } from './voice-credentials-model';
import {
  currentPersonalDoubaoVoiceId,
  currentSystemVoiceId,
  loadPersonalDoubaoVoiceId,
  loadSystemVoiceId,
  savePersonalDoubaoVoiceId,
  saveSystemVoiceId,
  subscribeVoicePrefs,
} from './voice-prefs';

registerTranslations({
  'call.voicePicker.label': ['朗读音色', 'Voice'],
  'call.voicePicker.doubaoSection': ['豆包超拟人音色', 'Doubao Natural Voices'],
  'call.voicePicker.systemSection': ['系统自然音色', 'System Natural Voices'],
  'call.voicePicker.doubao403': [
    '当前豆包密钥未开通语音合成（403），已回退使用系统音色',
    'Doubao key lacks TTS permission (403); using system voice',
  ],
  'call.voicePicker.teamSettings': ['前往语音设置（配置团队语音生成）', 'Open Voice Settings (Team TTS)'],
  'call.voicePicker.nextSentenceHint': ['切换后下一句立即生效，不中断当前通话', 'Applies to the next sentence without dropping the call'],
});

export interface CallVoicePickerState {
  summary: CallOutputVoiceSummary;
  doubaoVoiceId: string;
  systemVoiceId: string;
  recommendedSystem: SystemVoiceInfo | null;
  systemChoices: readonly SystemVoiceInfo[];
  previewingKey: string | null;
  previewError: boolean;
  selectDoubaoVoice(id: string): void;
  selectSystemVoice(id: string): void;
  togglePreviewDoubao(id: string): void;
  togglePreviewSystem(id: string): void;
  stopPreview(): void;
}

export function useCallVoicePickerState(opts: {
  hasTeamTts: boolean;
  teamTtsLabel?: string;
}): CallVoicePickerState {
  const { t } = useTranslation();
  const uiLang: 'zh' | 'en' = currentLanguage() === 'zh' ? 'zh' : 'en';
  const targetLang = uiLang === 'zh' ? 'zh-CN' : 'en-US';
  const [creds, setCreds] = useState<VoiceCredentials | null>(null);
  const [voices, setVoices] = useState<SystemVoiceInfo[]>([]);
  const [sysId, setSysId] = useState<string>(() => currentSystemVoiceId());
  const [doubaoId, setDoubaoId] = useState<string>(() => currentPersonalDoubaoVoiceId());
  const [, setTtsTick] = useState(0);
  const [previewingKey, setPreviewingKey] = useState<string | null>(null);
  const [previewError, setPreviewError] = useState(false);
  const stopRef = useRef<(() => void) | null>(null);

  const stopPreview = useCallback(() => {
    stopRef.current?.();
    stopRef.current = null;
    setPreviewingKey(null);
  }, []);

  useEffect(() => {
    let alive = true;
    const refreshCreds = () => {
      void loadVoiceCredentials().then(c => { if (alive) setCreds(c); }).catch(() => {});
    };
    const refreshVoices = () => {
      void listSystemVoices().then(entries => { if (alive) setVoices(entries.map(e => e.info)); }).catch(() => {});
    };
    refreshCreds();
    refreshVoices();
    void loadSystemVoiceId().then(v => { if (alive) setSysId(v); }).catch(() => {});
    void loadPersonalDoubaoVoiceId().then(v => { if (alive) setDoubaoId(v); }).catch(() => {});
    const offPrefs = subscribeVoicePrefs(() => {
      setSysId(currentSystemVoiceId());
      setDoubaoId(currentPersonalDoubaoVoiceId());
    });
    const offVoices = subscribeSystemVoices(refreshVoices);
    const offTts = subscribePersonalDoubaoTtsState(() => setTtsTick(n => n + 1));
    const offCreds = subscribeVoiceCredentials(refreshCreds);
    return () => {
      alive = false;
      offPrefs();
      offVoices();
      offTts();
      offCreds();
      stopPreview();
    };
  }, [stopPreview]);

  const picked = useMemo(() => pickSystemVoice(voices, targetLang, sysId), [voices, targetLang, sysId]);
  const systemChoices = useMemo(() => selectableSystemVoices(voices, targetLang).map(x => x.voice), [voices, targetLang]);
  const effectiveSysId = voices.length > 0 && sysId && picked.fallback ? '' : sysId;
  const effectiveDoubaoId = doubaoId || DEFAULT_DOUBAO_TTS_VOICE;
  const unavailableReason = personalDoubaoTtsUnavailableReason(creds);
  const systemVoiceName = picked.voice ? formatSystemVoiceName(picked.voice, uiLang) : null;

  const summary = useMemo(() => resolveCallOutputVoiceSummary({
    hasTeamTts: opts.hasTeamTts,
    teamTtsLabel: opts.teamTtsLabel,
    hasPersonalDoubao: Boolean(creds?.accessToken),
    doubaoUnavailableReason: unavailableReason,
    personalDoubaoVoiceId: effectiveDoubaoId,
    systemVoiceName,
    lang: uiLang,
  }), [opts.hasTeamTts, opts.teamTtsLabel, creds, unavailableReason, effectiveDoubaoId, systemVoiceName, uiLang]);

  const selectDoubaoVoice = useCallback((id: string) => {
    setDoubaoId(id);
    setPreviewError(false);
    void savePersonalDoubaoVoiceId(id);
  }, []);

  const selectSystemVoice = useCallback((id: string) => {
    setSysId(id);
    setPreviewError(false);
    void saveSystemVoiceId(id);
  }, []);

  const togglePreviewSystem = useCallback((id: string) => {
    const key = `sys:${id}`;
    if (previewingKey === key) { stopPreview(); return; }
    stopPreview();
    setPreviewError(false);
    setPreviewingKey(key);
    stopRef.current = previewSystemVoice(t('call.voice.sample'), targetLang, id, {
      onDone: () => { stopRef.current = null; setPreviewingKey(cur => (cur === key ? null : cur)); },
      onError: () => { stopRef.current = null; setPreviewingKey(cur => (cur === key ? null : cur)); setPreviewError(true); },
    });
  }, [previewingKey, stopPreview, t, targetLang]);

  const togglePreviewDoubao = useCallback((id: string) => {
    const key = `doubao:${id}`;
    if (previewingKey === key) { stopPreview(); return; }
    if (!creds?.accessToken) return;
    stopPreview();
    setPreviewError(false);
    setPreviewingKey(key);
    const ctrl = new AbortController();
    stopRef.current = () => ctrl.abort();
    void (async () => {
      try {
        const audio = await synthesizeDoubaoTts(creds, t('call.voice.sample'), { speaker: id, signal: ctrl.signal, timeoutMs: 4500 });
        if (ctrl.signal.aborted) return;
        await playSpeech(audio, ctrl.signal, failed => {
          if (ctrl.signal.aborted) return;
          stopRef.current = null;
          setPreviewingKey(cur => (cur === key ? null : cur));
          if (failed) setPreviewError(true);
        });
      } catch (err) {
        if (ctrl.signal.aborted) return;
        stopRef.current = null;
        setPreviewingKey(cur => (cur === key ? null : cur));
        if (err instanceof DoubaoTtsError && (err.code === 'not_enabled' || err.code === 'auth_failed')) {
          markPersonalDoubaoTtsUnavailable(creds, Date.now(), DOUBAO_TTS_COOLDOWN_MS, err.code);
        } else {
          setPreviewError(true);
        }
      }
    })();
  }, [creds, previewingKey, stopPreview, t]);

  return {
    summary,
    doubaoVoiceId: effectiveDoubaoId,
    systemVoiceId: effectiveSysId,
    recommendedSystem: picked.ranked[0]?.voice ?? null,
    systemChoices,
    previewingKey,
    previewError,
    selectDoubaoVoice,
    selectSystemVoice,
    togglePreviewDoubao,
    togglePreviewSystem,
    stopPreview,
  };
}

export function CallVoicePickerPanel({
  state,
  hasSettings,
  onOpenSettings,
  onClose,
}: {
  state: CallVoicePickerState;
  hasSettings: boolean;
  onOpenSettings(): void;
  onClose(): void;
}) {
  const { t } = useTranslation();
  const uiLang: 'zh' | 'en' = currentLanguage() === 'zh' ? 'zh' : 'en';
  const targetLang = uiLang === 'zh' ? 'zh-CN' : 'en-US';
  const autoLabel = state.recommendedSystem
    ? t('call.voice.autoWith', { name: formatSystemVoiceName(state.recommendedSystem, uiLang) })
    : t('call.voice.auto');

  return (
    <View testID="call-voice-picker" style={[st.panel, { backgroundColor: colors.card, borderColor: colors.border }]}>
      <View style={[st.header, { borderBottomColor: colors.border }]}>
        <View style={st.headerLeft}>
          <Ionicons name="musical-notes-outline" size={15} color={colors.accent} />
          <Text numberOfLines={1} style={[st.title, { color: colors.text }]}>{t('call.voicePicker.label')}</Text>
        </View>
        <Pressable testID="call-voice-picker-close" accessibilityRole="button" accessibilityLabel={t('chat.call.close')}
          onPress={() => { state.stopPreview(); onClose(); }}
          style={({ pressed }) => [st.closeBtn, { backgroundColor: colors.subtleFill, opacity: pressed ? 0.7 : 1 }]}>
          <Ionicons name="close" size={15} color={colors.text} />
        </Pressable>
      </View>

      {state.summary.showDoubao403Notice && (
        <View testID="call-voice-403-notice" style={[st.notice, { backgroundColor: colors.subtleFill }]}>
          <Ionicons name="alert-circle-outline" size={14} color={colors.blocked} />
          <Text style={[st.noticeText, { color: colors.text }]}>{t('call.voicePicker.doubao403')}</Text>
        </View>
      )}

      <ScrollView style={st.scroll} contentContainerStyle={st.body} showsVerticalScrollIndicator={false} keyboardShouldPersistTaps="handled">
        {state.summary.showDoubaoPresets && (
          <View testID="call-voice-doubao-section" style={st.section}>
            <Text style={[st.sectionTitle, { color: colors.textSecondary }]}>{t('call.voicePicker.doubaoSection')}</Text>
            {DOUBAO_TTS_PRESETS.map(preset => {
              const selected = state.doubaoVoiceId === preset.id;
              const previewing = state.previewingKey === `doubao:${preset.id}`;
              return (
                <View key={preset.id} testID={`call-voice-doubao-${preset.id}`} style={[st.row, selected && { backgroundColor: colors.tonalBg }]}>
                  <Pressable accessibilityRole="radio" accessibilityState={{ checked: selected }} aria-checked={selected}
                    onPress={() => state.selectDoubaoVoice(preset.id)} style={st.rowMain}>
                    <Ionicons name={selected ? 'checkmark-circle' : 'ellipse-outline'} size={16} color={selected ? colors.accent : colors.textMuted} />
                    <Text numberOfLines={1} style={[st.rowLabel, { color: selected ? colors.accent : colors.text }]}>
                      {`${doubaoVoiceShortName(preset.id, uiLang)} · ${t(preset.nameKey).split('·').slice(1).join('·').trim() || t(preset.nameKey)}`}
                    </Text>
                  </Pressable>
                  <Pressable testID={`call-voice-preview-doubao-${preset.id}`} accessibilityRole="button"
                    onPress={() => state.togglePreviewDoubao(preset.id)}
                    style={[st.previewBtn, { backgroundColor: previewing ? colors.accent : colors.subtleFill }]}>
                    <Text style={[st.previewText, { color: previewing ? colors.onAccent : colors.text }]}>
                      {t(previewing ? 'call.voice.stopPreview' : 'call.voice.preview')}
                    </Text>
                  </Pressable>
                </View>
              );
            })}
          </View>
        )}

        <View testID="call-voice-system-section" style={st.section}>
          <Text style={[st.sectionTitle, { color: colors.textSecondary }]}>{t('call.voicePicker.systemSection')}</Text>
          {[{ id: '', label: autoLabel }, ...state.systemChoices.slice(0, 12).map(v => ({
            id: v.id,
            label: formatSystemVoiceOptionLabel(v, uiLang, targetLang),
          }))].map(opt => {
            const selected = state.summary.activeSource === 'system' && state.systemVoiceId === opt.id;
            const previewing = state.previewingKey === `sys:${opt.id}`;
            return (
              <View key={opt.id || '__auto__'} style={[st.row, selected && { backgroundColor: colors.tonalBg }]}>
                <Pressable accessibilityRole="radio" accessibilityState={{ checked: selected }} aria-checked={selected}
                  onPress={() => state.selectSystemVoice(opt.id)} style={st.rowMain}>
                  <Ionicons name={selected ? 'checkmark-circle' : 'ellipse-outline'} size={16} color={selected ? colors.accent : colors.textMuted} />
                  <Text numberOfLines={1} style={[st.rowLabel, { color: selected ? colors.accent : colors.text }]}>{opt.label}</Text>
                </Pressable>
                <Pressable accessibilityRole="button" onPress={() => state.togglePreviewSystem(opt.id)}
                  style={[st.previewBtn, { backgroundColor: previewing ? colors.accent : colors.subtleFill }]}>
                  <Text style={[st.previewText, { color: previewing ? colors.onAccent : colors.text }]}>
                    {t(previewing ? 'call.voice.stopPreview' : 'call.voice.preview')}
                  </Text>
                </Pressable>
              </View>
            );
          })}
        </View>
      </ScrollView>

      {state.previewError && (
        <Text testID="call-voice-preview-err" style={[st.hint, { color: colors.failed }]}>{t('call.voice.previewError')}</Text>
      )}
      <Text style={[st.hint, { color: colors.textMuted }]}>{t('call.voicePicker.nextSentenceHint')}</Text>

      {hasSettings && (
        <Pressable testID="call-voice-open-settings" accessibilityRole="button"
          onPress={() => { state.stopPreview(); onClose(); onOpenSettings(); }}
          style={[st.footerLink, { borderTopColor: colors.border }]}>
          <Text numberOfLines={1} style={[st.footerText, { color: colors.accent }]}>{t('call.voicePicker.teamSettings')}</Text>
          <Ionicons name="chevron-forward" size={14} color={colors.accent} />
        </Pressable>
      )}
    </View>
  );
}

const makeStyles = () => StyleSheet.create({
  panel: { width: '100%', maxWidth: 380, borderRadius: radius.surface, borderWidth: StyleSheet.hairlineWidth, overflow: 'hidden' },
  header: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingHorizontal: 12, paddingVertical: 8, borderBottomWidth: StyleSheet.hairlineWidth },
  headerLeft: { flexDirection: 'row', alignItems: 'center', gap: 6, flex: 1, minWidth: 0 },
  title: { fontSize: 13, fontWeight: '600' },
  closeBtn: { width: 26, height: 26, borderRadius: radius.pill, alignItems: 'center', justifyContent: 'center' },
  notice: { flexDirection: 'row', alignItems: 'center', gap: 6, paddingHorizontal: 12, paddingVertical: 7 },
  noticeText: { fontSize: 11, flex: 1, lineHeight: 16 },
  scroll: { maxHeight: 210 },
  body: { padding: 8, gap: 8 },
  section: { gap: 4 },
  sectionTitle: { fontSize: 11, fontWeight: '600', paddingHorizontal: 6, paddingBottom: 2 },
  row: { flexDirection: 'row', alignItems: 'center', gap: 6, minHeight: 34, paddingHorizontal: 6, paddingVertical: 4, borderRadius: radius.item },
  rowMain: { flex: 1, flexDirection: 'row', alignItems: 'center', gap: 6, minWidth: 0 },
  rowLabel: { fontSize: 12, fontWeight: '500', flex: 1, minWidth: 0 },
  previewBtn: { paddingHorizontal: 8, paddingVertical: 3, borderRadius: radius.pill },
  previewText: { fontSize: 11, fontWeight: '600' },
  hint: { fontSize: 11, paddingHorizontal: 12, paddingBottom: 6 },
  footerLink: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingHorizontal: 12, paddingVertical: 9, borderTopWidth: StyleSheet.hairlineWidth },
  footerText: { fontSize: 12, fontWeight: '600', flex: 1 },
});
let st = makeStyles();
onThemeChange(() => { st = makeStyles(); });
