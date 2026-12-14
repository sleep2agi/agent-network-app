import { View } from 'react-native';
import { Text } from './ui-text';
import { Ionicons } from './icons';
import ProviderMark from './ProviderMark';
import RuntimeLogo from './RuntimeLogo';
import { useTranslation } from './i18n-react';
import { colors, radius, spacing } from './theme';
import {
  HUB_PROTOCOL_LABELS,
  listHubProviderSupportedProtocols,
  type HubProviderForm,
  type HubProviderProtocol,
} from './hub-provider-management';

type Draft = Pick<HubProviderForm, 'protocol' | 'baseUrl' | 'endpoints'>;

/** Explain the protocol selected by Hub without claiming an endpoint was tested or a node is online. */
export default function HubProviderRoutes({ draft }: { draft: Draft | null }) {
  const { t } = useTranslation();
  const protocols = draft ? listHubProviderSupportedProtocols(draft).filter(
    p => p !== draft.protocol || !!draft.baseUrl.trim(),
  ) : [];
  const codex = protocols.find(p => p === 'openai-responses' || p === 'openai-chat-completions');
  const routes = [
    { brand: 'codex', name: 'Codex', label: !draft ? 'OpenAI Responses / Chat Completions' : codex && HUB_PROTOCOL_LABELS[codex] },
    { brand: 'claude', name: 'Claude Code', label: !draft || protocols.includes('anthropic-messages') ? HUB_PROTOCOL_LABELS['anthropic-messages'] : null },
    { brand: 'opencode', name: 'OpenCode V2', label: !draft ? t('hubProvider.routes.primary')
        : draft.baseUrl.trim() && HUB_PROTOCOL_LABELS[draft.protocol] },
  ] as const;

  return (
    <View testID="hub-provider-routes" style={{ gap: spacing.md }}>
      <View style={{ flexDirection: 'row', gap: spacing.sm, alignItems: 'center' }}>
        <Ionicons name="git-branch-outline" color={colors.accent} size={18} />
        <Text style={{ color: colors.text, fontSize: 16, fontWeight: '600', flex: 1 }}>{t('hubProvider.routes.title')}</Text>
      </View>
      <Text style={{ color: colors.textSecondary, fontSize: 13, lineHeight: 19 }}>
        {t(draft ? 'hubProvider.routes.preview' : 'hubProvider.routes.initial')}
      </Text>
      <View style={{ gap: spacing.sm }}>
        {routes.map(({ brand, name, label }) => {
          const active = Boolean(draft && label);
          return (
            <View key={brand} testID={`hub-provider-route-${brand}`}
              style={{ flexDirection: 'row', alignItems: 'center', flexWrap: 'wrap', gap: spacing.sm, minHeight: 40 }}>
              <View style={{ flexDirection: 'row', flexGrow: 1, gap: 10, alignItems: 'center' }}>
                <RuntimeLogo brand={brand} size={21} />
                <Text style={{ fontSize: 14, fontWeight: '500', color: colors.text }}>{name}</Text>
              </View>
              <View style={{ flexDirection: 'row', maxWidth: '100%', gap: 6, alignItems: 'center', paddingVertical: 5,
                paddingHorizontal: 10, borderRadius: radius.pill, backgroundColor: active ? colors.tonalBg : colors.subtleFill }}>
                {active ? <Ionicons name="link-outline" size={14} color={colors.accent} /> : null}
                <Text style={{ flexShrink: 1, color: active ? colors.accent : colors.textSecondary, fontSize: 12, lineHeight: 17, fontWeight: '500' }}>
                  {label || t('hubProvider.routes.unset')}
                </Text>
              </View>
            </View>
          );
        })}
      </View>
      <Text style={{ fontSize: 12, lineHeight: 17, color: colors.textSecondary }}>
        {t('hubProvider.routes.responsesOnly')}
      </Text>
    </View>
  );
}

/** The APIs on this form are independent of the protocols a particular runtime can use. */
export function HubProviderProtocolSummary({ protocols, primary, stacked }: {
  stacked: boolean;
  protocols: readonly HubProviderProtocol[];
  primary: HubProviderProtocol;
}) {
  const { t } = useTranslation();
  if (!protocols.length) return null;
  const multiple = protocols.length > 1;
  return (
    <View testID="hub-provider-protocol-summary" style={{ gap: 5 }}>
      {multiple ? (
        <View style={{ flexDirection: 'row', gap: 5, alignItems: 'center' }}>
          <Ionicons name="key-outline" size={14} color={colors.accent} />
          <Text style={{ color: colors.accent, fontWeight: '500', fontSize: 12, lineHeight: 17, flexShrink: 1 }}>
            {t('hubProvider.summary.sharedKey', { count: protocols.length })}
          </Text>
        </View>
      ) : null}
      <View style={{ flexDirection: stacked ? 'column' : 'row', columnGap: 16, rowGap: 4, flexWrap: 'wrap' }}>
        {protocols.map(protocol => (
          <View key={protocol} testID={`hub-provider-summary-${protocol}`}
            style={{ flexDirection: 'row', alignItems: 'center', gap: 6, maxWidth: '100%', alignSelf: 'flex-start' }}>
            <ProviderMark id={protocol === 'anthropic-messages' ? 'anthropic' : 'openai'} size={14} />
            <Text style={{ color: colors.text, fontSize: 13, lineHeight: 18, flexShrink: 1 }}>
              {HUB_PROTOCOL_LABELS[protocol]}
            </Text>
            {multiple && protocol === primary ? (
              <Text style={{ color: colors.accent, backgroundColor: colors.tonalBg, fontSize: 11,
                lineHeight: 17, paddingHorizontal: 6, borderRadius: radius.control }}>
                {t('hubProvider.routes.primary')}
              </Text>
            ) : null}
          </View>
        ))}
      </View>
    </View>
  );
}
