import { useState } from 'react';
import { View } from 'react-native';
import { getActiveHubVoiceConfig, refreshHubVoiceConfig, type HubVoiceConfigState } from './hub-voice';
import { HubVoiceModels } from './HubVoiceModels';
import { useTranslation } from './i18n-react';
import './i18n-hub-voice';
import { SettingsActionRow, SettingsCardContent, SettingsControlRow, SettingsGroup, SettingsTextField } from './settings-kit';
import { SpeechPlayback } from './SpeechPlayback';

export function SpeechSettings({ hub, personal }: { hub: HubVoiceConfigState; personal: boolean }) {
  const { t } = useTranslation();
  const [sample, edit] = useState(() => t('speech.sample'));
  const [busy, setBusy] = useState(false);
  const cfg = getActiveHubVoiceConfig();
  if (!cfg || !hub.speech) return null;
  const { asr, tts, grok } = hub.speech;
  if (!asr && !tts && !grok?.available && !hub.canManage) return null;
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
    {grok?.available && <SettingsGroup testID="speech-grok-grant" title={t('speech.grok')} footer={t('speech.grokMember')}>
      <SettingsControlRow label="Grok Voice" subtitle={grok.model} />
    </SettingsGroup>}
    {tts?.available && <SettingsGroup testID="speech-preview" title={t('speech.tts')}>
      <SettingsControlRow label={t('speech.listen')} subtitle={t('speech.via', { name: tts.label, model: tts.model })} />
      <SettingsTextField value={sample} onChangeText={edit} maxLength={1200} accessibilityLabel={t('speech.test')}
        placeholder={t('speech.test')} testID="speech-sample" />
      <SettingsCardContent><View><SpeechPlayback cfg={cfg} text={sample} /></View></SettingsCardContent>
    </SettingsGroup>}
  </>;
}
