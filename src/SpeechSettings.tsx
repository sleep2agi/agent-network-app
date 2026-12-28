import { useEffect, useRef, useState } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';
import * as Clipboard from 'expo-clipboard';
import { getActiveHubVoiceConfig, refreshHubVoiceConfig, type HubVoiceConfigState } from './hub-voice';
import { HubVoiceModels } from './HubVoiceModels';
import { useTranslation } from './i18n-react';
import './i18n-hub-voice';
import { SettingsActionRow, SettingsCardContent, SettingsControlRow, SettingsGroup, SettingsSwitchRow, SettingsTextField } from './settings-kit';
import { SpeechPlayback } from './SpeechPlayback';
import {
  clearSpeakerVerifyDiagnostics, enrollSpeakerProfile, formatSpeakerVerifyDiagnostics,
  getSpeakerVerifyDiagnostics, subscribeSpeakerVerifyDiagnostics,
  type SpeakerProfile, type SpeakerVerifyDiagnostic,
} from './speaker-profile';
import { colors, onThemeChange, radius, spacing } from './theme';
import { Text } from './ui-text';
import { useVoiceRecorder } from './useVoiceRecorder';
import {
  currentPrimarySpeakerOnly, currentSpeakerProfile, loadPrimarySpeakerOnly, loadSpeakerProfile,
  savePrimarySpeakerOnly, saveSpeakerProfile, subscribeVoicePrefs,
} from './voice-prefs';

const ENROLL_RECORD_MS = 4000;

function PrimarySpeakerSettings() {
  const { t } = useTranslation();
  const recorder = useVoiceRecorder();
  const [enabled, setEnabled] = useState(currentPrimarySpeakerOnly);
  const [profile, setProfile] = useState<SpeakerProfile | null>(currentSpeakerProfile);
  const [recordingUntil, setRecordingUntil] = useState(0);
  const [notice, setNotice] = useState<{ ok: boolean; text: string } | null>(null);
  const [diagOpen, setDiagOpen] = useState(false);
  const [diagCopied, setDiagCopied] = useState(false);
  const [diagnostics, setDiagnostics] = useState<readonly SpeakerVerifyDiagnostic[]>(getSpeakerVerifyDiagnostics);
  const [, tick] = useState(0);
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const copyTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    void loadPrimarySpeakerOnly().then(setEnabled);
    void loadSpeakerProfile().then(setProfile);
    const offPrefs = subscribeVoicePrefs(() => {
      setEnabled(currentPrimarySpeakerOnly());
      setProfile(currentSpeakerProfile());
    });
    const offDiag = subscribeSpeakerVerifyDiagnostics(() => {
      setDiagnostics(getSpeakerVerifyDiagnostics());
    });
    return () => { offPrefs(); offDiag(); };
  }, []);

  useEffect(() => () => {
    if (timerRef.current) clearTimeout(timerRef.current);
    if (copyTimerRef.current) clearTimeout(copyTimerRef.current);
    recorder.discard();
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (!recordingUntil) return;
    const id = setInterval(() => tick(n => n + 1), 250);
    return () => clearInterval(id);
  }, [recordingUntil]);

  const recording = recordingUntil > 0;
  const remainSec = recording ? Math.max(1, Math.ceil((recordingUntil - Date.now()) / 1000)) : 0;

  const onToggle = (next: boolean) => {
    if (next && !profile) {
      setNotice({ ok: false, text: t('speech.primarySpeakerNeedEnroll') });
      return;
    }
    setNotice(null);
    setEnabled(next);
    void savePrimarySpeakerOnly(next);
  };

  const onEnroll = async () => {
    if (recording) return;
    setNotice(null);
    let started = await recorder.start();
    if (!started.ok && started.permissionJustGranted) started = await recorder.start();
    if (!started.ok) {
      setNotice({ ok: false, text: started.reason });
      return;
    }
    setRecordingUntil(Date.now() + ENROLL_RECORD_MS);
    timerRef.current = setTimeout(() => {
      timerRef.current = null;
      const captured = recorder.stop();
      setRecordingUntil(0);
      const enrolled = captured ? enrollSpeakerProfile(captured.chunks, captured.sampleRate, captured.channels) : null;
      if (!enrolled) {
        setNotice({ ok: false, text: t('speech.speakerEnrollTooQuiet') });
        return;
      }
      setProfile(enrolled);
      setEnabled(true);
      setNotice({ ok: true, text: t('speech.speakerEnrollDone') });
      void saveSpeakerProfile(enrolled).then(() => savePrimarySpeakerOnly(true));
    }, ENROLL_RECORD_MS);
  };

  const onClear = () => {
    if (recording) return;
    setProfile(null);
    setEnabled(false);
    clearSpeakerVerifyDiagnostics();
    setNotice({ ok: true, text: t('speech.speakerCleared') });
    void saveSpeakerProfile(null).then(() => savePrimarySpeakerOnly(false));
  };

  const onCopyDiag = () => {
    void Clipboard.setStringAsync(formatSpeakerVerifyDiagnostics(diagnostics)).then(() => {
      setDiagCopied(true);
      if (copyTimerRef.current) clearTimeout(copyTimerRef.current);
      copyTimerRef.current = setTimeout(() => setDiagCopied(false), 1800);
    }).catch(() => {});
  };

  const isLegacyV1 = profile?.version === 1;
  const enrollSubtitle = recording
    ? t('speech.speakerRecording', { sec: remainSec })
    : notice
      ? notice.text
      : isLegacyV1
        ? t('speech.speakerV1UpgradeHint')
        : profile
          ? t('speech.primarySpeakerEnrolled')
          : t('speech.primarySpeakerNeedEnroll');

  const passCount = diagnostics.filter(d => d.verified).length;
  const blockCount = diagnostics.length - passCount;
  const diagSubtitle = diagnostics.length
    ? t('speech.speakerDiagSummary', { count: diagnostics.length, pass: passCount, block: blockCount })
    : t('speech.speakerDiagEmpty');

  return (
    <SettingsGroup
      title={t('speech.speakerTitle')}
      footer={t('speech.primarySpeakerFooter')}
      testID="speech-speaker-profile"
    >
      <SettingsSwitchRow
        label={t('speech.primarySpeakerOnly')}
        subtitle={profile ? t('speech.primarySpeakerEnrolled') : t('speech.primarySpeakerNeedEnroll')}
        value={enabled && !!profile}
        disabled={!profile && !enabled}
        onValueChange={onToggle}
        testID="speech-primary-speaker-toggle"
      />
      <SettingsActionRow
        label={t('speech.speakerEnrollLabel')}
        subtitle={enrollSubtitle}
        subtitleTone={notice && !notice.ok ? 'danger' : !recording && !notice && isLegacyV1 ? 'warn' : undefined}
        action={profile ? t('speech.speakerReenroll') : t('speech.speakerEnroll')}
        busyLabel={t('speech.speakerRecordingBtn')}
        busy={recording}
        disabled={!recorder.supported}
        onPress={() => void onEnroll()}
        testID="speech-speaker-enroll"
        buttonTestID="speech-speaker-enroll-btn"
      />
      {profile || diagnostics.length > 0 ? (
        <SettingsActionRow
          label={t('speech.speakerDiagLabel')}
          subtitle={diagSubtitle}
          action={diagOpen ? t('speech.hide') : t('speech.speakerDiagShow')}
          onPress={() => setDiagOpen(open => !open)}
          testID="speech-speaker-diagnostics-toggle"
          buttonTestID="speech-speaker-diagnostics-toggle-btn"
        />
      ) : null}
      {diagOpen && (profile || diagnostics.length > 0) ? (
        <SettingsCardContent testID="speech-speaker-diagnostics-panel">
          <View style={diagStyles.box}>
            <View style={diagStyles.header}>
              <Text style={diagStyles.meta}>{diagSubtitle}</Text>
              {diagnostics.length > 0 ? (
                <Pressable
                  testID="speech-speaker-diagnostics-copy"
                  accessibilityRole="button"
                  onPress={onCopyDiag}
                  style={diagStyles.copyBtn}
                >
                  <Text style={diagStyles.copyText}>
                    {t(diagCopied ? 'speech.speakerDiagCopied' : 'speech.speakerDiagCopy')}
                  </Text>
                </Pressable>
              ) : null}
            </View>
            {diagnostics.map((d, i) => (
              <Text key={`${d.at}-${i}`} style={diagStyles.line} selectable>
                {`${new Date(d.at).toISOString().slice(11, 19)} · ${t(d.verified ? 'speech.speakerDiagPass' : 'speech.speakerDiagBlock')} · ${d.reason} · v${d.profileVersion} · ${d.score.toFixed(3)}/${d.threshold.toFixed(2)} · F0 ${d.f0Mean.toFixed(0)}/${d.profileF0Mean.toFixed(0)}Hz · ${(d.ownerWindowRatio * 100).toFixed(0)}%`}
              </Text>
            ))}
          </View>
        </SettingsCardContent>
      ) : null}
      {profile ? (
        <SettingsActionRow
          label={t('speech.speakerClearLabel')}
          action={t('speech.speakerClear')}
          tone="danger"
          disabled={recording}
          onPress={onClear}
          testID="speech-speaker-clear"
          buttonTestID="speech-speaker-clear-btn"
        />
      ) : null}
    </SettingsGroup>
  );
}

const makeDiagStyles = () => StyleSheet.create({
  box: { gap: spacing.xs },
  header: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: spacing.sm },
  meta: { flex: 1, fontSize: 12, color: colors.textMuted },
  copyBtn: {
    paddingHorizontal: spacing.sm,
    paddingVertical: spacing.xs,
    borderRadius: radius.sm,
    backgroundColor: colors.tonalBg,
  },
  copyText: { fontSize: 12, fontWeight: '600', color: colors.accent },
  line: { fontSize: 11, color: colors.textSecondary },
});
let diagStyles = makeDiagStyles();
onThemeChange(() => { diagStyles = makeDiagStyles(); });

export function SpeechSettings({ hub, personal }: { hub: HubVoiceConfigState; personal: boolean }) {
  const { t } = useTranslation();
  const [sample, edit] = useState(() => t('speech.sample'));
  const [busy, setBusy] = useState(false);
  const cfg = getActiveHubVoiceConfig();
  if (!cfg || !hub.speech) return null;
  const { asr, tts } = hub.speech;
  if (!asr && !tts && !hub.canManage) return null;
  const description = asr?.available ? t('speech.via', { name: asr.label, model: asr.model }) : t('speech.noGrant');
  const note = asr?.available
    ? personal ? t('speech.fallback', { name: description }) : t('speech.relay', { host: asr.host })
    : undefined;
  return <>
    {(asr || hub.canManage) && <SettingsGroup title={t('speech.title')} footer={note} testID="speech-settings">
      {asr && <SettingsActionRow label={t('speech.actual')} subtitle={personal ? t('speech.personal') : description}
        action={t('speech.refresh')} busy={busy} onPress={() => {
          setBusy(true);
          void refreshHubVoiceConfig(undefined, { force: true }).finally(() => setBusy(false));
        }} testID="speech-route" buttonTestID="speech-refresh" />}
      {hub.canManage && <SettingsCardContent><HubVoiceModels cfg={cfg} inSettings /></SettingsCardContent>}
    </SettingsGroup>}
    <PrimarySpeakerSettings />
    {tts?.available && <SettingsGroup testID="speech-preview" title={t('speech.tts')}>
      <SettingsControlRow label={t('speech.listen')} subtitle={t('speech.via', { name: tts.label, model: tts.model })} />
      <SettingsTextField value={sample} onChangeText={edit} maxLength={1200} accessibilityLabel={t('speech.test')}
        placeholder={t('speech.test')} testID="speech-sample" />
      <SettingsCardContent><View><SpeechPlayback cfg={cfg} text={sample} /></View></SettingsCardContent>
    </SettingsGroup>}
  </>;
}
