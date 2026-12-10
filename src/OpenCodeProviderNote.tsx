import { useState } from 'react';
import { Pressable, View } from 'react-native';
import { Text } from './ui-text';
import { useTranslation } from './i18n-react';
import './i18n-provider';
import type { HubConfig, HubNode } from './api';
import { OpenCodeV2ProviderModal } from './OpenCodeV2ProviderPanel';
import { colors, radius, spacing } from './theme';

export interface OpenCodeProviderNoteProps {
  cfg?: HubConfig;
  generation?: 'v1' | 'v2';
  hostNodes?: readonly HubNode[];
  onProviderChanged?: () => void;
}

/** OpenCode V2 native Provider guidance & live host-node configuration entry in CreateNodeWizardScreen. */
export default function OpenCodeProviderNote({
  cfg,
  generation,
  hostNodes,
  onProviderChanged,
}: OpenCodeProviderNoteProps = {}) {
  const { t } = useTranslation();
  const [modalNode, setModalNode] = useState<HubNode | null>(null);
  const isV2 = generation === 'v2';
  const liveHostNodes = isV2 && cfg && Array.isArray(hostNodes) ? hostNodes : [];

  return (
    <View testID="opencode-provider-note" style={{ gap: spacing.xs }}>
      <Text style={{ color: colors.text, fontSize: 13, fontWeight: '600' }}>
        {t(isV2 ? 'provider.opencodeV2Title' : 'provider.opencodeTitle')}
      </Text>
      <Text style={{ color: colors.textMuted, fontSize: 12, lineHeight: 18 }}>
        {t(isV2 ? 'provider.opencodeV2Body' : 'provider.opencodeBody')}
      </Text>
      {liveHostNodes.length > 0 ? (
        <View style={{ gap: spacing.xs, marginTop: spacing.xs }} testID="opencode-v2-wizard-host-actions">
          <Text style={{ color: colors.textSecondary, fontSize: 12 }}>
            {t('provider.opencodeV2HostNodes')}
          </Text>
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: spacing.xs }}>
            {liveHostNodes.slice(0, 4).map(node => (
              <Pressable
                key={node.node_id}
                testID={`opencode-v2-wizard-open-provider-${node.node_id}`}
                accessibilityRole="button"
                onPress={() => setModalNode(node)}
                style={({ pressed }) => ({
                  paddingHorizontal: spacing.sm + 2,
                  paddingVertical: 6,
                  borderRadius: radius.pill,
                  backgroundColor: colors.subtleFill,
                  borderWidth: 1,
                  borderColor: colors.border,
                  opacity: pressed ? 0.75 : 1,
                })}
              >
                <Text style={{ color: colors.accent, fontSize: 12, fontWeight: '600' }}>
                  {t('provider.opencodeV2ConfigureHost', { alias: node.alias })}
                </Text>
              </Pressable>
            ))}
          </View>
        </View>
      ) : null}
      {cfg && modalNode ? (
        <OpenCodeV2ProviderModal
          visible={Boolean(modalNode)}
          cfg={cfg}
          node={modalNode}
          onClose={() => setModalNode(null)}
          onCatalogChanged={() => onProviderChanged?.()}
        />
      ) : null}
    </View>
  );
}
