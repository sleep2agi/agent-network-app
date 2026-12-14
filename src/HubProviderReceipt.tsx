import { useState } from 'react';
import { ActivityIndicator, Pressable, View } from 'react-native';
import { Ionicons } from './icons';
import { Text } from './ui-text';
import { colors, radius, spacing, type, weight } from './theme';
import { useTranslation } from './i18n-react';
import { HUB_PROTOCOL_LABELS, type HubProvider } from './hub-provider-management';
import type { DeliveryReceipt, DeliveryTarget } from './hub-provider-receipt';
import './i18n-hub-provider-management';

type Props = {
  testID: string;
  provider: Pick<HubProvider, 'label' | 'revision' | 'protocol' | 'models'>;
  kind: DeliveryTarget;
  alias: string;
  targetId: string;
  receipt: DeliveryReceipt;
  palette: { errorText: string; warnText: string; okText: string };
};

export default function HubProviderReceipt({ testID, provider, kind, alias, targetId, receipt, palette }: Props) {
  const { t } = useTranslation();
  const [expanded, setExpanded] = useState(false);
  const { phase, at, pendingRequest } = receipt;
  const waiting = phase === 'sending' || phase === 'submitted';
  const written = phase === 'bound' || phase === 'refresh';
  const warning = phase === 'restart' || phase === 'unknown';
  const tint = waiting ? colors.accent : written ? palette.okText : warning ? palette.warnText : palette.errorText;
  const status = phase === 'bound' ? t('hubProvider.synced')
    : t(waiting || written || warning ? 'hubDelivery.' + phase : 'hubDelivery.failed');
  const daemon = kind === 'daemon';
  const detail = (label: string, value: string) => (
    <View style={{ flexDirection: 'row', gap: spacing.sm }}>
      <Text style={{ color: colors.textSecondary, width: 65, fontSize: type.small }}>{t(label)}</Text>
      <Text selectable style={{ flex: 1, color: colors.text, fontSize: type.small }}>{value}</Text>
    </View>
  );
  return (
    <View testID={testID}>
      <Pressable
        testID={testID + '-toggle'}
        accessibilityRole="button"
        accessibilityLabel={alias + ' · ' + status + ' · ' + t('hubDelivery.details')}
        accessibilityState={{ expanded }}
        aria-expanded={expanded}
        onPress={() => setExpanded(old => !old)}
        style={({ pressed }) => ({
          flexDirection: 'row', alignItems: 'center', minHeight: 44, gap: spacing.sm,
          paddingHorizontal: daemon ? spacing.sm : 0, borderRadius: radius.item,
          backgroundColor: pressed ? colors.rowActive : 'transparent',
        })}
      >
        {waiting && !pendingRequest
          ? <ActivityIndicator size="small" color={tint} />
          : <Ionicons name={written ? 'checkmark-circle-outline' : warning || waiting ? 'time-outline' : 'alert-circle-outline'} size={16} color={tint} />}
        <Text style={{ flex: 1, color: tint, fontSize: type.small, fontWeight: weight.medium }}>{status}</Text>
        <Text style={{ color: colors.textSecondary, fontSize: type.small }}>{t('hubDelivery.shortDetails')}</Text>
        <Ionicons name={expanded ? 'chevron-up' : 'chevron-down'} size={14} color={colors.textSecondary} />
      </Pressable>
      {expanded ? (
        <View testID={testID + '-details'} style={{ padding: spacing.md, gap: spacing.sm, backgroundColor: daemon ? colors.subtleFill : colors.card, borderRadius: radius.item }}>
          {detail('hubDelivery.config', provider.label + ' · v' + provider.revision)}
          {detail('hubDelivery.target', alias === targetId ? alias : alias + ' · ' + targetId)}
          {detail('hubDelivery.runtime', daemon ? 'Codex TUI' : 'OpenCode V2')}
          {detail('hubDelivery.protocol', HUB_PROTOCOL_LABELS[daemon ? 'openai-responses' : provider.protocol])}
          {detail('hubDelivery.models', provider.models.join(', ') || '—')}
          {detail('hubDelivery.time', new Date(at).toLocaleTimeString())}
          <Text style={{ color: colors.text, fontSize: type.small, lineHeight: 18 }}>
            {t(pendingRequest ? 'hubDelivery.pending' : 'hubDelivery.' + phase + '.next')}
          </Text>
        </View>
      ) : null}
    </View>
  );
}
