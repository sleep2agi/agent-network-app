import { View } from 'react-native';
import { Ionicons } from './icons';
import { useTranslation } from './i18n-react';
import { settingsText } from './i18n-settings';
import { SettingsButton } from './settings-kit';
import { colors, radius, spacing } from './theme';
import { Text } from './ui-text';

export default function ModelInfoHidden({ page, onBack }: { page?: boolean; onBack?: () => void }) {
  const { t } = useTranslation();
  if (page) return (
    <View testID="model-info-hidden" style={{ flexGrow: 1, justifyContent: 'center', alignItems: 'center', padding: spacing.lg, gap: spacing.md }}>
      <Ionicons name="eye-off-outline" size={28} color={colors.textSecondary} />
      <Text style={{ color: colors.text, fontSize: 18, fontWeight: '600' }}>{t('settings.modelDisplay.title')}</Text>
      <Text style={{ maxWidth: 360, color: colors.textSecondary, textAlign: 'center', fontSize: 14, lineHeight: 21 }}>{t('settings.modelDisplay.manage')}</Text>
      {onBack ? <SettingsButton label={settingsText('返回')} variant="plain" onPress={onBack} /> : null}
    </View>
  );
  return (
    <View style={{ padding: spacing.md, gap: spacing.sm }}>
      <View testID="model-info-hidden" style={{ flexDirection: 'row', alignItems: 'center', gap: spacing.sm, padding: spacing.md, borderRadius: radius.control, backgroundColor: colors.subtleFill }}>
        <Ionicons name="eye-off-outline" size={18} color={colors.textSecondary} />
        <Text style={{ flex: 1, color: colors.textSecondary, fontSize: 14, lineHeight: 21 }}>{t('settings.modelDisplay.hidden')}</Text>
      </View>
    </View>
  );
}
