// 设置 → 语音输入 → 系统朗读音色：展示过滤掉搞怪机械音后的自然系统音色、记忆偏好并支持一句话试听。
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';
import { Text } from './ui-text';
import { colors, onThemeChange, spacing } from './theme';
import { currentLanguage, t as tr } from './i18n';
import { useTranslation } from './i18n-react';
import './i18n-call';
import AppSelect from './AppSelect';
import { SettingsCardContent, SettingsGroup, SettingsRow } from './settings-kit';
import { buttonStyle, buttonTextStyle } from './elevation';
import {
  formatSystemVoiceName,
  formatSystemVoiceOptionLabel,
  pickSystemVoice,
  selectableSystemVoices,
  type SystemVoiceInfo,
} from './system-voice-rank';
import { listSystemVoices, previewSystemVoice, subscribeSystemVoices } from './system-voice';
import { currentSystemVoiceId, loadSystemVoiceId, saveSystemVoiceId, subscribeVoicePrefs } from './voice-prefs';

export default function SystemVoiceSetting({ phone = false }: { phone?: boolean }) {
  useTranslation();
  const uiLang: 'zh' | 'en' = currentLanguage() === 'zh' ? 'zh' : 'en';
  const targetLang = uiLang === 'zh' ? 'zh-CN' : 'en-US';
  const [voices, setVoices] = useState<SystemVoiceInfo[] | null>(null);
  const [savedId, setSavedId] = useState<string>(() => currentSystemVoiceId());
  const [playing, setPlaying] = useState(false);
  const [previewErr, setPreviewErr] = useState(false);
  const stopRef = useRef<(() => void) | null>(null);

  const refresh = useCallback((forceNative = false) => {
    void listSystemVoices({ refresh: forceNative }).then(entries => {
      setVoices(entries.map(e => e.info));
    });
  }, []);

  useEffect(() => {
    void loadSystemVoiceId().then(setSavedId);
    refresh(true);
    const offVoices = subscribeSystemVoices(() => refresh(false));
    const offPrefs = subscribeVoicePrefs(() => setSavedId(currentSystemVoiceId()));
    return () => {
      offVoices();
      offPrefs();
      stopRef.current?.();
      stopRef.current = null;
    };
  }, [refresh]);

  const list = voices ?? [];
  const selectable = useMemo(() => selectableSystemVoices(list, targetLang), [list, targetLang]);
  const picked = useMemo(() => pickSystemVoice(list, targetLang, savedId), [list, targetLang, savedId]);
  const recommended = picked.ranked[0]?.voice ?? null;
  const fallbackNotice = voices !== null && list.length > 0 && Boolean(savedId) && picked.fallback;
  const effectiveValue = fallbackNotice ? '' : savedId;

  const options = useMemo(() => {
    const autoLabel = recommended
      ? tr('call.voice.autoWith', { name: formatSystemVoiceName(recommended, uiLang) })
      : tr('call.voice.auto');
    const seen = new Set<string>();
    const items = [{ value: '', label: autoLabel }];
    for (const item of selectable) {
      if (seen.has(item.voice.id)) continue;
      seen.add(item.voice.id);
      items.push({
        value: item.voice.id,
        label: formatSystemVoiceOptionLabel(item.voice, uiLang, targetLang),
      });
    }
    if (savedId && !fallbackNotice && !seen.has(savedId) && picked.voice) {
      items.push({
        value: picked.voice.id,
        label: formatSystemVoiceOptionLabel(picked.voice, uiLang, targetLang),
      });
    }
    return items;
  }, [recommended, selectable, savedId, fallbackNotice, picked.voice, uiLang, targetLang]);

  const onPick = (nextId: string) => {
    stopRef.current?.();
    stopRef.current = null;
    setPlaying(false);
    setPreviewErr(false);
    setSavedId(nextId);
    void saveSystemVoiceId(nextId);
  };

  const onPreview = () => {
    if (playing) {
      stopRef.current?.();
      stopRef.current = null;
      setPlaying(false);
      return;
    }
    setPreviewErr(false);
    setPlaying(true);
    stopRef.current = previewSystemVoice(tr('call.voice.sample'), targetLang, effectiveValue, {
      onDone: () => {
        stopRef.current = null;
        setPlaying(false);
      },
      onError: () => {
        stopRef.current = null;
        setPlaying(false);
        setPreviewErr(true);
      },
    });
  };

  const select = (
    <AppSelect
      testID="voice-system-select"
      title={tr('call.voice.title')}
      icon="volume-high-outline"
      sheet={phone}
      value={effectiveValue}
      options={options}
      disabled={voices === null}
      onChange={onPick}
    />
  );

  const statusText = previewErr
    ? tr('call.voice.previewError')
    : fallbackNotice
      ? tr('call.voice.fallback')
      : voices !== null && selectable.length === 0
        ? tr('call.voice.empty')
        : null;

  if (phone) {
    return (
      <SettingsGroup
        footer={statusText ?? tr('call.voice.hint')}
        footerTone={previewErr ? 'danger' : fallbackNotice ? 'accent' : undefined}
        testID="voice-system-group"
      >
        {select}
        <SettingsRow
          testID="voice-system-preview"
          label={playing ? tr('call.voice.stopPreview') : tr('call.voice.preview')}
          value={picked.voice ? formatSystemVoiceName(picked.voice, uiLang) : undefined}
          onPress={onPreview}
        />
      </SettingsGroup>
    );
  }

  return (
    <SettingsGroup footer={tr('call.voice.hint')} testID="voice-system-group">
      <SettingsCardContent>
        <View style={styles.block} testID="voice-system">
          <Text style={styles.label}>{tr('call.voice.title')}</Text>
          <View style={styles.row}>
            <View style={styles.selectWrap}>{select}</View>
            <Pressable
              testID="voice-system-preview"
              accessibilityRole="button"
              accessibilityLabel={playing ? tr('call.voice.stopPreview') : tr('call.voice.preview')}
              onPress={onPreview}
              style={({ pressed }) => [styles.previewBtn, pressed && { opacity: 0.7 }]}
            >
              <Text style={styles.previewText}>
                {playing ? tr('call.voice.stopPreview') : tr('call.voice.preview')}
              </Text>
            </Pressable>
          </View>
          {statusText ? (
            <Text
              style={[styles.hint, previewErr ? styles.error : fallbackNotice ? styles.warn : null]}
              testID={previewErr ? 'voice-system-error' : fallbackNotice ? 'voice-system-fallback' : 'voice-system-empty'}
            >
              {statusText}
            </Text>
          ) : null}
        </View>
      </SettingsCardContent>
    </SettingsGroup>
  );
}

const makeStyles = () => StyleSheet.create({
  block: { paddingVertical: spacing.xs, gap: spacing.sm },
  label: { color: colors.text, fontSize: 14 },
  row: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
  selectWrap: { flex: 1, minWidth: 0 },
  previewBtn: { ...buttonStyle('secondary'), minHeight: 38, justifyContent: 'center' },
  previewText: { ...buttonTextStyle('secondary') },
  hint: { color: colors.textMuted, fontSize: 12, lineHeight: 18 },
  error: { color: colors.failed },
  warn: { color: colors.accent },
});

let styles = makeStyles();
onThemeChange(() => { styles = makeStyles(); });
