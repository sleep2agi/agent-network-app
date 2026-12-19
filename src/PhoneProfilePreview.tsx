import { Pressable, ScrollView, View } from 'react-native';
import AliasAvatar from './AliasAvatar';
import { Ionicons } from './icons';
import { useTranslation } from './i18n-react';
import { isProfileOnlineStatus, type ProfileCardView } from './profile-card-model';
import { colors, radius } from './theme';
import { Text } from './ui-text';
import './i18n-profile-card';

/** Compact first step inside the existing sheet. Never stack a second native Modal. */
export default function PhoneProfilePreview({ view, loading, onClose, onDetails, onMessage }: {
  view: ProfileCardView;
  loading: boolean;
  onClose: () => void;
  onDetails: () => void;
  onMessage?: (alias: string) => void;
}) {
  const { t } = useTranslation();
  const name = view.standardName || view.alias;
  const online = isProfileOnlineStatus(view.status);
  const role = view.grade || view.gradeLine;
  const org = view.departmentPath.at(-1) || view.departmentDisplay;
  const subtitle = loading ? t('profileCard.loading') : [org, role].filter(Boolean).join(' · ');
  return (
    <View testID="profile-card-preview" style={{ flexShrink: 1, backgroundColor: colors.card }}>
      <ScrollView style={{ flexShrink: 1 }} contentContainerStyle={{ padding: 18, paddingRight: 10 }}>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12 }}>
          <AliasAvatar alias={view.alias} size={48} />
          <View style={{ flex: 1, minWidth: 0, gap: 4 }}>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
              <Text numberOfLines={1} style={{ fontSize: 18, fontWeight: '600', flexShrink: 1, color: colors.text }}>{name}</Text>
              {view.status && (online || view.status === 'offline') ? (
                <View style={{ flexDirection: 'row', alignItems: 'center', gap: 4 }}>
                  <View style={{ width: 7, height: 7, borderRadius: radius.pill, backgroundColor: online ? colors.running : colors.textMuted }} />
                  <Text style={{ fontSize: 12, color: colors.textSecondary }}>{t(online ? 'profileCard.statusOnline' : 'profileCard.statusOffline')}</Text>
                </View>
              ) : null}
            </View>
            {subtitle ? <Text numberOfLines={2} style={{ fontSize: 13, lineHeight: 19, color: colors.textSecondary }}>{subtitle}</Text> : null}
          </View>
          <Pressable testID="profile-preview-close" accessibilityRole="button" accessibilityLabel={t('profileCard.close')}
            onPress={onClose} style={({ pressed }) => ({ width: 44, height: 44, justifyContent: 'center', alignItems: 'center', opacity: pressed ? 0.6 : 1 })}>
            <Ionicons name="close" size={21} color={colors.textSecondary} />
          </Pressable>
        </View>
      </ScrollView>
      <View style={{ flexDirection: 'row', gap: 10, paddingHorizontal: 18, paddingBottom: 14 }}>
        <Pressable testID="profile-preview-details" accessibilityRole="button" accessibilityState={{ disabled: loading }} disabled={loading}
          onPress={onDetails} style={({ pressed }) => ({
            flex: 1, minHeight: 44, borderRadius: radius.control, alignItems: 'center', justifyContent: 'center',
            backgroundColor: colors.subtleFill, opacity: pressed || loading ? 0.6 : 1,
          })}>
          <Text style={{ fontSize: 15, fontWeight: '500', color: colors.text }}>{t('profileCard.fullProfile')}</Text>
        </Pressable>
        {onMessage ? <Pressable testID="profile-preview-message" accessibilityRole="button" onPress={() => onMessage(view.alias)}
          style={({ pressed }) => ({
            flex: 1.35, minHeight: 44, borderRadius: radius.control, alignItems: 'center', justifyContent: 'center',
            backgroundColor: colors.accent, opacity: pressed ? 0.8 : 1,
          })}>
          <Text style={{ fontSize: 15, fontWeight: '600', color: colors.onAccent }}>{t('profileCard.message')}</Text>
        </Pressable> : null}
      </View>
    </View>
  );
}
