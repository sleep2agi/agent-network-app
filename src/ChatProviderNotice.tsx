import { useChatTheme } from './chat-theme';
import { useState, type ReactNode } from 'react';
import { Pressable, View } from 'react-native';
import { Ionicons } from './icons';
import { Text } from './ui-text';
import { currentLanguage, t } from './i18n';
import { uiScale } from './ui-scale';
import './i18n-chat';
import { useTranslation } from './i18n-react';
import { radius, spacing, weight } from './theme';
import type { ChatProviderErrorDiagnosis } from './chat-provider-error';

const icons = {
  quota_exceeded: 'wallet-outline',
  auth_invalid: 'lock-closed-outline',
  key_missing: 'key-outline',
  rate_limit: 'time-outline',
  provider_unavailable: 'cloud-offline-outline',
} as const;

type Props = {
  diagnosis: ChatProviderErrorDiagnosis;
  availableWidth: number;
  testID: string;
  onSwitchModel?: () => void;
  onOpenProviders?: () => void;
  onOpenNodeSettings?: () => void;
  children?: ReactNode;
};

export default function ChatProviderNotice({
  diagnosis, testID, availableWidth, onSwitchModel, onOpenProviders, onOpenNodeSettings, children,
}: Props) {
  const { colors } = useChatTheme();
  useTranslation();
  const [expanded, setExpanded] = useState(false);
  const title = t(diagnosis.titleKey);
  const primary = onSwitchModel ?? onOpenProviders ?? onOpenNodeSettings;
  const label = onSwitchModel ? 'chat.providerError.action'
    : onOpenProviders ? 'chat.providerError.openGlobal' : 'chat.providerError.openNode';
  const secondary = onSwitchModel && onOpenProviders;
  const compact = availableWidth < (currentLanguage() === 'en' ? 264 : 206) * uiScale().fontMultiplier;
  const button = [actionStyle, compact && stackedAction];
  return (
    <View testID={testID} style={{ width: availableWidth, maxWidth: '100%' }}>
      <Pressable
        testID="chat-provider-error-toggle"
        accessibilityRole="button"
        accessibilityState={{ expanded }}
        aria-expanded={expanded}
        accessibilityLabel={`${title} · ${t(expanded ? 'chat.codexIdle.less' : 'chat.codexIdle.more')}`}
        onPress={() => setExpanded(open => !open)}
        style={({ pressed }) => ({
          flexDirection: 'row', alignItems: 'center', minHeight: 48, paddingVertical: spacing.sm, gap: spacing.xs, opacity: pressed ? 0.7 : 1,
        })}
      >
        <View style={{ width: 28, height: 28, borderRadius: radius.pill, backgroundColor: colors.tonalBg, alignItems: 'center', justifyContent: 'center', marginRight: spacing.xs }}>
          <Ionicons name={icons[diagnosis.kind]} size={17} color={colors.accent} />
        </View>
        <Text style={{ flex: 1, minWidth: 0, fontSize: 15, fontWeight: weight.strong, color: colors.text }}>{title}</Text>
        {!compact ? <Text style={{ fontSize: 13, color: colors.textSecondary }}>{t(expanded ? 'chat.codexIdle.less' : 'chat.codexIdle.more')}</Text> : null}
        <Ionicons name={expanded ? 'chevron-up' : 'chevron-down'} size={14} color={colors.textSecondary} />
      </Pressable>
      {expanded ? (
        <View testID="chat-provider-error-details" style={{ gap: spacing.sm, paddingBottom: spacing.md }}>
          <Text style={{ fontSize: 14, lineHeight: 21, color: colors.textSecondary }}>{t(diagnosis.hintKey)}</Text>
          {children}
        </View>
      ) : null}
      {primary ? (
        <View style={{ flexDirection: compact ? 'column' : 'row', alignItems: compact ? 'stretch' : 'center', borderTopWidth: 1, borderTopColor: colors.border }}>
          <Pressable
            testID="chat-provider-error-action"
            accessibilityRole="button" accessibilityLabel={t(label)} onPress={primary}
            style={({ pressed }) => [button, pressed && { opacity: 0.65 }]}
          >
            <Ionicons name={onSwitchModel ? 'swap-horizontal' : 'settings-outline'} size={16} color={colors.accent} />
            <Text style={{ ...actionText, color: colors.accent, fontWeight: weight.strong }}>{t(label)}</Text>
          </Pressable>
          {secondary ? (
            <>
              {!compact ? <View style={{ width: 1, height: 15, backgroundColor: colors.border }} /> : null}
              <Pressable
                testID="chat-provider-error-hub-link"
                accessibilityRole="button" accessibilityLabel={t('chat.providerError.openGlobal')} onPress={secondary}
                style={({ pressed }) => [button, pressed && { opacity: 0.65 }]}
              >
                <Ionicons name="settings-outline" size={16} color={colors.textSecondary} />
                <Text style={{ ...actionText, color: colors.textSecondary }}>{t('chat.providerError.openGlobal')}</Text>
              </Pressable>
            </>
          ) : null}
        </View>
      ) : null}
    </View>
  );
}

const actionStyle = {
  flex: 1, minWidth: 0, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 5, minHeight: 44,
} as const;
const stackedAction = { flex: -1, justifyContent: 'flex-start', gap: 10, paddingHorizontal: 6 } as const;
const actionText = { fontSize: 14, flexShrink: 1, textAlign: 'center' } as const;
