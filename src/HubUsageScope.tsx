import { useEffect, useMemo, useState } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';
import type { HubConfig } from './api';
import { fetchAgentTeams, type AgentTeam } from './agent-teams';
import { fetchOrg } from './org-api';
import type { Department } from './org-model';
import DialogFrame from './DialogFrame';
import { StructureSelector } from './AgentOrgScreen';
import { Text } from './ui-text';
import { Ionicons } from './icons';
import { useTranslation } from './i18n-react';
import { colors, onThemeChange, radius, spacing, type, weight } from './theme';
import { uiScale } from './ui-scale';
import type { RankedUsageRow, UsageDirectory } from './hub-usage-model';
import { matchingCounts, usageTree, type UsageAxis, type UsageSelection, type UsageTeams, type UsageView } from './hub-usage-groups';
import './i18n-hub-usage';

const axes = ['org', 'team'] as const;
const views = ['node', 'team', 'org'] as const;

// Membership is current, independent of the usage time range. Resolve both
// sources separately so a slow directory never holds up the network report.
export function useUsageTrees(cfg: HubConfig, network: string, tick: number, directory: UsageDirectory | null | undefined,
  rows: RankedUsageRow[], selection: UsageSelection, view: UsageView) {
  const { t, language } = useTranslation();
  const [data, setData] = useState<{ network: string; tick: number; team?: AgentTeam[] | null; org?: Department[] | null }>();
  useEffect(() => {
    if (!network) return;
    let active = true;
    const scoped = { ...cfg, serverUrl: cfg.serverUrl.replace(/\/+$/, ''), networkId: network };
    setData({ network, tick });
    void fetchAgentTeams(scoped, network).catch(() => null).then(team => {
      if (active) setData(prev => ({ ...prev, network, tick, team }));
    });
    void fetchOrg(scoped, network).catch(() => null).then(org => {
      if (active) setData(prev => ({ ...prev, network, tick, org: org?.departments ?? null }));
    });
    return () => { active = false; };
  }, [cfg.serverUrl, cfg.token, network, tick]);
  const current = data?.network === network && data.tick === tick ? data : undefined;
  const trees = useMemo(() => {
    const result: UsageTeams = {};
    for (const key of axes) {
      const groups = current?.[key];
      if (!groups || directory === undefined || (!directory && key === 'org')) continue;
      result[key] = usageTree(key, groups, directory ?? [], network, rows, {
        unassigned: t('hubUsage.unassigned.' + key), unknown: t('hubUsage.unknown'), direct: t('hubUsage.direct'),
      });
    }
    return result;
  }, [current, network, rows, directory, language]);
  const unavailable = { team: current?.team === null, org: current?.org === null || directory === null };
  for (const key of axes) {
    const selected = selection[key];
    if (!selected && view !== key) continue;
    if (unavailable[key]) return { trees, unavailable, problem: 'hubUsage.unavailable.' + key };
    const tree = trees[key];
    if (!tree) return { trees, unavailable, problem: 'hubUsage.scopeLoading' };
    if (selected && !tree.choices.has(selected)) return { trees, unavailable, problem: 'hubUsage.scopeGone' };
  }
  return { trees, unavailable, problem: '' };
}

type Props = {
  view: UsageView; selection: UsageSelection; trees: UsageTeams; wide: boolean; width: number;
  setPicker: (axis: UsageAxis) => void;
  changeView: (view: UsageView) => void;
  clear: () => void;
};

export function UsageScopeBar({ view, selection, trees, wide, width, changeView, setPicker, clear }: Props) {
  const { t, language } = useTranslation();
  const scoped = !!(selection.org || selection.team);
  const narrow = !wide && width < (language === 'en' ? 496 : scoped ? 440 : 365) * uiScale().denseFontMultiplier;
  const twoLines = narrow && scoped;
  const iconsOnly = narrow && !scoped;
  return <View style={[s.root, twoLines && s.stacked]} testID="usage-scopes">
    <View accessibilityRole="tablist" style={[s.tabs, iconsOnly && s.fill]}>
      {views.map(v => <Pressable key={v} testID={'usage-view-' + v} accessibilityRole="tab"
        accessibilityState={{ selected: view === v }} aria-selected={view === v}
        accessibilityLabel={t('hubUsage.rank.' + v)} onPress={() => changeView(v)}
        style={({ pressed }) => [s.tab, wide && s.roomy, narrow && s.fill, view === v && s.picked, pressed && s.pressed]}>
        <Text dense style={[s.label, view === v && s.active]}>{t('hubUsage.' + (wide || (twoLines && language === 'zh') ? 'rank.' : 'view.') + v)}</Text>
      </Pressable>)}
    </View>
    <View style={[s.pickers, !narrow && s.fill]}>
      {axes.map(key => {
        const choice = trees[key]?.choices.get(selection[key] ?? '');
        const label = choice?.name ?? t(selection[key] ? 'hubUsage.view.' + key :
          !wide && language === 'en' && key === 'org' ? 'hubUsage.all.orgShort' : 'hubUsage.all.' + key);
        const icon = key === 'team' ? 'people-outline' : 'git-network-outline';
        return <Pressable key={key} testID={'usage-pick-' + key} accessibilityRole="button" hitSlop={2}
          accessibilityLabel={t('hubUsage.pick.' + key) + ' · ' + (choice?.path ?? label)}
          onPress={() => setPicker(key)}
          style={({ pressed }) => [s.picker, iconsOnly && s.iconButton, wide && s.desktopPicker, !!selection[key] && s.selected, pressed && s.pressed]}>
          {(wide || narrow) && <Ionicons name={icon} size={16} color={selection[key] ? colors.accent : colors.textSecondary} />}
          {!iconsOnly && <Text dense numberOfLines={1} style={[s.label, s.shrink, !!selection[key] && s.active]}>{label}</Text>}
          <Ionicons name="chevron-down" size={13} color={colors.textSecondary} />
        </Pressable>;
      })}
      {scoped && <Pressable testID="usage-reset-scope" accessibilityRole="button" accessibilityLabel={t('hubUsage.resetScope')}
        style={s.reset} onPress={clear}><Ionicons name="close-circle" color={colors.textSecondary} size={19} /></Pressable>}
    </View>
  </View>;
}

// Keep the picker's list outside the ranking FlatList. A nested list with the
// same orientation loses its own scroll viewport, even inside a web modal.
export function UsageScopePicker({ picker, selection, trees, unavailable, close, pick }: {
  picker: UsageAxis; selection: UsageSelection; trees: UsageTeams; unavailable: Record<UsageAxis, boolean>;
  close: () => void; pick: (axis: UsageAxis, key: string | null) => void;
}) {
  const { t } = useTranslation();
  const currentTree = trees[picker];
  const title = t('hubUsage.pick.' + picker);
  if (!currentTree) return <DialogFrame title={title} closeLabel={t('agentOrg.close')}
    onClose={close} maxWidth={480} testID="usage-picker-message">
    <Text style={s.label}>{t(unavailable[picker] ? 'hubUsage.unavailable.' + picker : 'hubUsage.scopeLoading')}</Text>
  </DialogFrame>;
  const counts = matchingCounts(trees, selection, picker);
  return <StructureSelector title={title} selected={selection[picker]} onClose={close} onPick={id => pick(picker, id)}
    options={[{ id: null, label: t('hubUsage.all.' + picker), testID: 'usage-option-all' },
      ...Array.from(currentTree.choices.values()).filter(c => c.count || c.key.startsWith('group:')).map(c => ({
        id: c.key, label: c.name, testID: 'usage-option-' + c.key,
        subtitle: (c.parent && !c.key.startsWith('direct:') ? currentTree.choices.get(c.parent)?.path + ' · ' : '') +
          t('hubUsage.memberCount', { count: counts ? counts.get(c.key) ?? 0 : c.count }),
      }))]} />;
}

const makeStyles = () => StyleSheet.create({
  root: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm, marginBottom: 4 },
  stacked: { flexDirection: 'column', alignItems: 'stretch' },
  tabs: { flexDirection: 'row', gap: 2, padding: 3, borderRadius: radius.control, backgroundColor: colors.subtleFill },
  tab: { minHeight: 34, minWidth: 40, justifyContent: 'center', alignItems: 'center', borderRadius: radius.item },
  roomy: { paddingHorizontal: spacing.md },
  picked: { backgroundColor: colors.card },
  pickers: { flexDirection: 'row', alignItems: 'center', gap: 6, justifyContent: 'flex-end' },
  fill: { flex: 1, minWidth: 0 },
  picker: { flex: 1, minWidth: 0, minHeight: 38, paddingHorizontal: 6, gap: 4, flexDirection: 'row', alignItems: 'center',
    justifyContent: 'center', borderRadius: radius.control, borderWidth: 1, borderColor: colors.border, backgroundColor: colors.card },
  iconButton: { flex: -1, minWidth: 46 },
  desktopPicker: { maxWidth: 178, minHeight: 40, paddingHorizontal: spacing.md, gap: spacing.sm },
  selected: { borderColor: colors.accent, backgroundColor: colors.tonalBg },
  shrink: { flexShrink: 1 },
  reset: { minWidth: 32, minHeight: 40, alignItems: 'center', justifyContent: 'center' },
  label: { color: colors.textSecondary, fontSize: type.body - 1, fontWeight: weight.medium },
  active: { color: colors.accent, fontWeight: weight.strong },
  pressed: { opacity: 0.6 },
});
let s = makeStyles();
onThemeChange(() => { s = makeStyles(); });
