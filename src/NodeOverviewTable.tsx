import { useEffect, useState, type ReactNode } from 'react';
import { Platform, Pressable, StyleSheet, View } from 'react-native';
import * as Clipboard from 'expo-clipboard';
import { Text } from './ui-text';
import { Ionicons } from './icons';
import { colors, mixHex, radius, spacing, type as typeScale, weight } from './theme';
import { pickAccessibleColor } from './codex-quota-model';
import { useTranslation } from './i18n-react';
import './i18n-node-desc';
import { factText } from './node-page-model';
import type { NodeInfoFact } from './node-info';

const icons = {
  '服务器': 'server-outline', Hostname: 'desktop-outline', '所属部门': 'people-outline',
  '工作路径': 'folder-open-outline', codex_home: 'terminal-outline', '文件直传': 'cloud-upload-outline',
  '节点 ID': 'finger-print-outline', '创建来源': 'git-branch-outline',
} as const;
const order = Object.keys(icons);
const copyKeys = new Set(['工作路径', 'codex_home', '节点 ID']);

export function NodeTaskShortcut({ title, onPress, narrow }: { title: string; onPress: () => void; narrow: boolean }) {
  const { t } = useTranslation();
  return (
    <Pressable testID="node-overview-tasks-link" accessibilityRole="button" accessibilityLabel={t('nodeOverview.openTasks')}
      onPress={onPress} style={({ pressed, hovered }: any) => ({
        flexDirection: 'row', alignItems: 'center', gap: 12, minHeight: 48, paddingHorizontal: 6, marginLeft: -6,
        borderRadius: radius.item, backgroundColor: pressed || hovered ? colors.subtleFill : 'transparent',
      })}>
      {!narrow && <View style={{ width: 36, height: 36, backgroundColor: colors.tonalBg, borderRadius: radius.control, alignItems: 'center', justifyContent: 'center' }}>
        <Ionicons name="list-outline" size={20} color={colors.accent} />
      </View>}
      <View style={{ gap: 3, flexShrink: 1 }}>
        <Text style={{ color: colors.text, fontSize: typeScale.body, fontWeight: weight.strong }}>{title}</Text>
        <Text testID="node-task-hidden" style={{ color: colors.textSecondary, fontSize: typeScale.small }}>{t('nodeOverview.openTasks')}</Text>
      </View>
      <Ionicons name="chevron-forward" size={15} color={colors.textSecondary} />
    </Pressable>
  );
}

export function NodeOverviewTable({ primary, secondary, expanded, toggle, department, creator, narrow }: {
  primary: NodeInfoFact[];
  secondary: NodeInfoFact[];
  expanded: boolean;
  toggle: () => void;
  department: ReactNode;
  creator?: string | null;
  narrow: boolean;
}) {
  const { t } = useTranslation();
  const [copied, setCopied] = useState<string | null>(null);
  useEffect(() => {
    if (!copied) return;
    const timer = setTimeout(() => setCopied(null), 1800);
    return () => clearTimeout(timer);
  }, [copied]);
  const byLabel = new Map(primary.map(f => [f.label, f]));
  const updated = byLabel.get('最后更新')?.value;
  const host = byLabel.get('Hostname');
  // Some nodes report the same value under both fields. Keep the raw hostname in Details.
  const sameHost = !!host?.value && host.value === byLabel.get('服务器')?.value;
  const extra = sameHost ? [host, ...secondary] : secondary;
  const main = primary.filter(f => f.label !== '最后更新' && !(sameHost && f.label === 'Hostname'));
  if (creator && !byLabel.has('创建来源')) main.push({ label: '创建来源', value: creator });
  main.sort((a, b) => order.indexOf(a.label) - order.indexOf(b.label));
  const secondaryInk = pickAccessibleColor(colors.textSecondary, colors.card, 4.5, colors.text);
  const accent = pickAccessibleColor(colors.accent, colors.card, 4.5, colors.text);
  const divider = mixHex(colors.card, colors.border, 0.8);
  const renderFact = (fact: NodeInfoFact, index: number) => {
    const label = fact.label;
    const icon = icons[label as keyof typeof icons];
    const canCopy = copyKeys.has(label) && !!fact.value && fact.value !== '未上报';
    const tone = fact.tone === 'ok' ? colors.running : fact.tone === 'warn' ? colors.blocked : null;
    return (
      <View key={label} testID={label === '创建来源' ? 'node-detail-creator-badge' : undefined}
        style={{ flexDirection: 'row', alignItems: 'center', minHeight: 50, gap: narrow ? 8 : 18,
          borderTopWidth: index === 0 ? 0 : StyleSheet.hairlineWidth, borderColor: divider }}>
        <View style={{ width: narrow ? 86 : 123, flexDirection: 'row', alignItems: 'center', gap: 10, paddingVertical: 10 }}>
          {!narrow && icon && <Ionicons name={icon} size={16} color={secondaryInk} />}
          <Text style={{ color: secondaryInk, fontSize: typeScale.body, flexShrink: 1 }}>{label === 'Hostname' ? t('nodeOverview.hostname') : label}</Text>
        </View>
        <View style={{ flex: 1, minWidth: 0, paddingVertical: label === '所属部门' && department ? 0 : 10 }}>
          {label === '所属部门' && department ? department : (
            <Text selectable testID={fact.testID} style={[{
              color: tone ? pickAccessibleColor(tone, colors.card, 4.5, colors.text) : colors.text,
              fontSize: typeScale.body, lineHeight: 21, fontWeight: weight.medium,
            }, canCopy && { fontFamily: Platform.OS === 'web' ? 'ui-monospace, Consolas, monospace' : 'monospace', fontSize: 13 },
            Platform.OS === 'web' && { overflowWrap: 'anywhere' } as any]}>{factText(fact.value)}</Text>
          )}
        </View>
        {canCopy && (
          <Pressable testID={'node-fact-copy-' + (label === '节点 ID' ? 'id' : label === '工作路径' ? 'path' : 'home')}
            accessibilityRole="button" accessibilityLabel={t('nodeOverview.copy', { label })}
            onPress={() => { void Clipboard.setStringAsync(fact.value!).then(ok => { if (ok) setCopied(label); }).catch(() => {}); }}
            style={({ pressed, hovered }: any) => ({ width: 44, height: 44, marginRight: -10, borderRadius: radius.item,
              alignItems: 'center', justifyContent: 'center', backgroundColor: pressed || hovered ? colors.subtleFill : 'transparent' })}>
            <Ionicons name={copied === label ? 'checkmark' : 'copy-outline'} size={16} color={copied === label ? accent : secondaryInk} />
          </Pressable>
        )}
      </View>
    );
  };
  return (
    <View testID="node-overview-facts-card" style={{ backgroundColor: colors.card, borderColor: colors.border,
      borderWidth: StyleSheet.hairlineWidth, borderRadius: radius.surface, paddingHorizontal: narrow ? spacing.md : 20 }}>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: spacing.sm, paddingVertical: 12, minHeight: 56,
        borderBottomWidth: StyleSheet.hairlineWidth, borderColor: colors.border }}>
        <Text accessibilityRole="header" style={{ flex: 1, color: colors.text, fontSize: typeScale.title, fontWeight: weight.strong }}>{t('nodeOverview.details')}</Text>
        {updated ? <Text style={{ color: secondaryInk, fontSize: typeScale.small, maxWidth: '60%' }}>{t('nodeOverview.updated', { time: updated })}</Text> : null}
      </View>
      {main.map(renderFact)}
      {extra.length > 0 && (
        <Pressable testID="node-overview-more-facts" accessibilityRole="button" accessibilityState={{ expanded }}
          onPress={toggle} style={({ hovered, pressed }: any) => ({
            flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', minHeight: 48,
            borderTopWidth: StyleSheet.hairlineWidth, borderColor: colors.border,
            backgroundColor: pressed || hovered ? colors.subtleFill : 'transparent',
          })}>
          <Text style={{ fontSize: typeScale.body, color: accent, fontWeight: weight.medium }}>
            {expanded ? t('nodeOverview.collapse') : t('nodeOverview.more', { count: extra.length })}
          </Text>
          <Ionicons name={expanded ? 'chevron-up' : 'chevron-down'} size={16} color={accent} />
        </Pressable>
      )}
      {expanded && <View testID="node-overview-secondary-facts-card">{extra.map(renderFact)}</View>}
    </View>
  );
}
