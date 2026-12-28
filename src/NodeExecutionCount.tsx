import { useChatTheme } from './chat-theme';
import { View } from 'react-native';
import { Text } from './ui-text';
import { spacing, type as size, weight } from './theme';
import { useTranslation } from './i18n-react';
import { scopeExecution, type ObservedExecution } from './execution-counts';
import './i18n-execution-counts';

export function NodeExecutionCount({ value, nodeId, compact, limit }: {
  value: ObservedExecution | null; nodeId?: string | null; compact?: boolean; limit?: number;
}) {
  const { colors } = useChatTheme();
  const { t } = useTranslation();
  if (!value?.target) return null;
  const v = nodeId ? scopeExecution(value, [{ alias: value.target, nodeId }])! : value;
  const counts = [
    [t('executionCounts.active'), v.executing],
    [t('executionCounts.queued'), v.queued],
    [t('executionCounts.waiting'), v.waiting],
  ].map(([name, n]) => name + ' ' + (v.partial ? '≥' : '') + n);
  const label = [v.restricted && t('executionCounts.visible'), ...counts, t('executionCounts.range')].filter(Boolean).join(' · ');
  if (compact) {
    return <Text testID="chat-executing-count" accessibilityLabel={label} numberOfLines={1}
      style={{ color: v.executing ? colors.running : colors.textSecondary, fontWeight: weight.medium,
        fontSize: size.caption, marginRight: spacing.xs, fontVariant: ['tabular-nums'] }}>
      {counts[0]}
    </Text>;
  }
  return <View testID="node-executing-count" accessible accessibilityLabel={label} style={{ gap: spacing.xs }}>
    <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: spacing.md }}>
      {counts.map((count, index) => <Text key={index} style={{ fontSize: size.body, fontWeight: weight.medium,
        color: index === 0 && v.executing ? colors.running : colors.textSecondary,
        fontVariant: ['tabular-nums'] }}>{count}</Text>)}
    </View>
    <Text style={{ fontSize: size.caption, color: colors.textMuted }}>
      {[v.restricted && t('executionCounts.visible'), v.partial && t('executionCounts.partial'), t('executionCounts.range'),
        limit && t('executionCounts.recent', { count: limit })].filter(Boolean).join(' ')}
    </Text>
  </View>;
}
