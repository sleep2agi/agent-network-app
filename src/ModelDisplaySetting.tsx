import type { HubConfig } from './api';
import { useTranslation } from './i18n-react';
import { settingsText } from './i18n-settings';
import { setShowModelInfo, useShowModelInfo } from './model-display-prefs';
import { SettingsGroup, SettingsSwitchRow } from './settings-kit';

export default function ModelDisplaySetting({ cfg }: { cfg: HubConfig }) {
  const { t } = useTranslation();
  const showModelInfo = useShowModelInfo();
  return (
    <SettingsGroup footer={t('settings.modelDisplay.scope')}>
      <SettingsSwitchRow
        testID="settings-model-display-row"
        label={settingsText('模型显示')}
        subtitle={t(showModelInfo ? 'settings.modelDisplay.on' : 'settings.modelDisplay.off')}
        value={showModelInfo}
        onValueChange={value => { void setShowModelInfo(cfg, value); }}
      />
    </SettingsGroup>
  );
}
