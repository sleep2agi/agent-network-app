// #6105 (parent #6097) — Verified Global Provider quick picker card for CreateNodeWizardScreen.
// Surfaces network-wide verified Global Providers at the top of Provider/Model configuration
// so users can select a verified provider & auto-fill its default model in one tap.
import { useEffect, useState } from 'react';
import { ActivityIndicator, Pressable, View } from 'react-native';
import { Text } from './ui-text';
import { Ionicons } from './icons';
import { useTranslation } from './i18n-react';
import './i18n-provider';
import { colors, onThemeChange, radius, spacing } from './theme';
import { listHubProviderSupportedProtocols } from './hub-provider-management';
import {
  rankWizardHubProviders,
  shouldShowWizardHubProviders,
  type WizardHubProviderItem,
  type WizardHubProviderOption,
} from './wizard-hub-providers';
import type { OpenCodeGeneration } from './opencode-create-options';

export interface WizardHubProviderPickerProps {
  providers: readonly WizardHubProviderItem[] | null;
  loading: boolean;
  runtimeId: string;
  opencodeGeneration?: OpenCodeGeneration;
  selectedProviderId: string | null;
  onSelect: (option: WizardHubProviderOption) => void;
  onOpenHubProviders?: () => void;
}

export default function WizardHubProviderPicker({
  providers,
  loading,
  runtimeId,
  opencodeGeneration,
  selectedProviderId,
  onSelect,
  onOpenHubProviders,
}: WizardHubProviderPickerProps) {
  const { t } = useTranslation();
  const [, setThemeTick] = useState(0);
  useEffect(() => onThemeChange(() => setThemeTick(v => v + 1)), []);

  if (!shouldShowWizardHubProviders(runtimeId, opencodeGeneration)) return null;

  const ranked = providers ? rankWizardHubProviders(providers, runtimeId, opencodeGeneration) : [];
  const hasCompatible = ranked.some(p => p.compatible);
  const hasVerified = ranked.some(p => p.compatible && p.verification === 'verified');

  return (
    <View
      testID="wizard-hub-provider-picker"
      style={{
        gap: spacing.sm,
        padding: spacing.md,
        borderRadius: radius.md,
        backgroundColor: colors.card,
        borderWidth: 1,
        borderColor: colors.border,
      }}
    >
      <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: spacing.xs }}>
        <View style={{ flex: 1, minWidth: 0, gap: 2 }}>
          <Text style={{ color: colors.text, fontSize: 13, fontWeight: '600' }}>
            {t('wizardHubProvider.title')}
          </Text>
          <Text style={{ color: colors.textMuted, fontSize: 12, lineHeight: 17 }}>
            {t('wizardHubProvider.subtitle')}
          </Text>
        </View>
        {onOpenHubProviders ? (
          <Pressable
            testID="wizard-hub-provider-open-global"
            accessibilityRole="button"
            onPress={onOpenHubProviders}
            style={({ pressed }) => ({
              paddingHorizontal: spacing.sm + 2,
              paddingVertical: 5,
              borderRadius: radius.pill,
              backgroundColor: colors.subtleFill,
              borderWidth: 1,
              borderColor: colors.border,
              opacity: pressed ? 0.72 : 1,
            })}
          >
            <Text style={{ color: colors.accent, fontSize: 12, fontWeight: '600' }}>
              {t('wizardHubProvider.openGlobal')}
            </Text>
          </Pressable>
        ) : null}
      </View>

      {loading ? (
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: spacing.xs }}>
          <ActivityIndicator size="small" color={colors.accent} />
          <Text style={{ color: colors.textMuted, fontSize: 12 }}>{t('wizardHubProvider.loading')}</Text>
        </View>
      ) : ranked.length === 0 ? (
        <View testID="wizard-hub-provider-empty" style={{ gap: spacing.xs }}>
          <Text style={{ color: colors.textSecondary, fontSize: 12, lineHeight: 17 }}>
            {t('wizardHubProvider.empty')}
          </Text>
        </View>
      ) : (
        <View style={{ gap: spacing.xs + 2 }}>
          {!hasVerified && hasCompatible ? (
            <Text style={{ color: colors.textMuted, fontSize: 11, lineHeight: 16 }}>
              {t('wizardHubProvider.noneVerifiedHint')}
            </Text>
          ) : null}
          {ranked.map(opt => {
            const selected = selectedProviderId === opt.id;
            const badgeColor = opt.verification === 'verified'
              ? colors.running
              : opt.verification === 'failed'
                ? colors.failed
                : colors.textMuted;
            const badgeLabel = opt.verification === 'verified'
              ? (opt.verification_latency_ms !== null
                ? t('wizardHubProvider.verifiedLatency', { ms: opt.verification_latency_ms })
                : t('wizardHubProvider.verified'))
              : opt.verification === 'failed'
                ? t('wizardHubProvider.failed')
                : t('wizardHubProvider.unverified');
            const compatText = opt.compatible
              ? t('wizardHubProvider.compatible')
              : opt.compatibilityReason === 'disabled'
                ? t('wizardHubProvider.incompatibleDisabled')
                : opt.compatibilityReason === 'no_credential'
                  ? t('wizardHubProvider.incompatibleKey')
                  : t('wizardHubProvider.incompatibleProtocol');
            return (
              <Pressable
                key={opt.id}
                testID={`wizard-hub-provider-item-${opt.id}`}
                accessibilityRole="button"
                accessibilityState={{ selected, disabled: !opt.compatible }}
                disabled={!opt.compatible}
                onPress={() => onSelect(opt)}
                style={({ pressed }) => ({
                  padding: spacing.sm + 2,
                  borderRadius: radius.sm,
                  borderWidth: 1,
                  borderColor: selected ? colors.accent : colors.border,
                  backgroundColor: selected ? colors.tonalBg : colors.inputBg,
                  opacity: !opt.compatible ? 0.52 : pressed ? 0.8 : 1,
                  gap: 4,
                })}
              >
                <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: spacing.xs }}>
                  <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6, flexShrink: 1 }}>
                    <Text style={{ color: colors.text, fontSize: 13, fontWeight: '600' }} numberOfLines={1}>
                      {opt.label}
                    </Text>
                    {selected ? <Ionicons name="checkmark-circle" size={15} color={colors.accent} /> : null}
                  </View>
                  <View style={{ flexDirection: 'row', alignItems: 'center', flexWrap: 'wrap', gap: 6 }}>
                    <View
                      testID={`wizard-hub-provider-badge-${opt.id}`}
                      style={{
                        paddingHorizontal: 7,
                        paddingVertical: 2,
                        borderRadius: radius.pill,
                        borderWidth: 1,
                        borderColor: badgeColor,
                        backgroundColor: colors.card,
                      }}
                    >
                      <Text style={{ color: badgeColor, fontSize: 11, fontWeight: '600' }}>
                        {opt.verification === 'verified' ? '✓ ' : opt.verification === 'failed' ? '✕ ' : ''}{badgeLabel}
                      </Text>
                    </View>
                    <Text style={{ color: opt.compatible ? colors.accent : colors.textMuted, fontSize: 11, fontWeight: '500' }}>
                      {compatText}
                    </Text>
                  </View>
                </View>
                <Text style={{ color: colors.textSecondary, fontSize: 12 }} numberOfLines={1}>
                  {listHubProviderSupportedProtocols(opt).join(' + ')}
                  {opt.defaultModel ? ` · ${t('wizardHubProvider.defaultModel', { model: opt.defaultModel })}` : ''}
                </Text>
              </Pressable>
            );
          })}
        </View>
      )}
    </View>
  );
}
