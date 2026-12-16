import { useMemo, useState } from 'react';
import { Pressable, ScrollView, View } from 'react-native';
import { Ionicons } from './icons';
import { useTranslation } from './i18n-react';
import './i18n-studio';
import {
  computeBoardFilterCounts, filterStudioBoardItems, formatHonestTestSummary, isP0Priority,
  type StudioBoardFilter,
} from './studio-hud-board-model';
import type { StudioExternalSnapshot, StudioRequirementItem } from './studio-model';
import { colors, radius } from './theme';
import { Text } from './ui-text';

export interface StudioProjectBoardProps {
  testID?: string;
  items: readonly StudioRequirementItem[];
  externalSnapshot: StudioExternalSnapshot | null;
  filter: StudioBoardFilter;
  onFilterChange: (next: StudioBoardFilter) => void;
  selectedCardId: string | null;
  onSelectCard: (item: StudioRequirementItem | null) => void;
  rows: number | null;
}

const GAP = 9;
const CARD_HEIGHT = 88;

function BoardCard({ item, selected, width, onPress }: {
  item: StudioRequirementItem;
  selected: boolean;
  width: number;
  onPress: () => void;
}) {
  const { t } = useTranslation();
  const done = item.column === 'done';
  const doing = item.column === 'doing';
  const statusColor = done ? colors.running : doing ? colors.accent : colors.textMuted;
  const status = t(done ? 'studio.boardStatusDone' : doing ? 'studio.boardStatusDoing' : 'studio.boardStatusTodo');
  const code = item.code || (typeof item.seq === 'number' ? '#' + item.seq : item.id.slice(0, 6).toUpperCase());
  const owner = [item.groupName, item.ownerLabel].filter(Boolean).join(' · ');
  return (
    <Pressable testID={`studio-req-${item.id}`} accessibilityRole="button" accessibilityState={{ selected }}
      accessibilityLabel={[code, item.title, status, owner, item.evidence, item.progressPct + '%'].filter(Boolean).join(', ')}
      onPress={onPress} style={({ pressed }) => ({
        width, minHeight: CARD_HEIGHT, borderRadius: radius.control, paddingHorizontal: 12, paddingVertical: 9,
        borderColor: selected ? colors.accent : colors.border, borderWidth: 1, gap: 5, justifyContent: 'space-between',
        backgroundColor: selected ? colors.tonalBg : pressed ? colors.rowHover : colors.card,
      })}>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
        <Text numberOfLines={1} style={{ color: colors.textSecondary, fontSize: 12, flexShrink: 1 }}>{code}</Text>
        {isP0Priority(item.priority) && (
          <Text style={{ fontSize: 11, fontWeight: '600', color: colors.failed }}>{t('studio.boardPriorityP0')}</Text>
        )}
        <View style={{ flex: 1 }} />
        <View style={{ height: 6, width: 6, backgroundColor: statusColor, borderRadius: radius.pill }} />
        <Text style={{ fontSize: 11, color: colors.textSecondary }}>{status}</Text>
      </View>
      <Text numberOfLines={1} style={{ fontSize: 14, fontWeight: '600', color: colors.text }}>{item.title}</Text>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
        <Text numberOfLines={1} style={{ color: colors.textSecondary, fontSize: 11, flex: 1 }}>{owner || t('studio.boardNoOwner')}</Text>
        {item.evidence ? <Text numberOfLines={1} style={{ color: colors.textMuted, fontSize: 11, maxWidth: '32%' }}>{item.evidence}</Text> : null}
        <Text style={{ fontSize: 11, color: colors.textSecondary, fontVariant: ['tabular-nums'] }}>{item.progressPct}%</Text>
      </View>
      <View style={{ height: 3, borderRadius: radius.pill, overflow: 'hidden', backgroundColor: colors.subtleFill }}>
        <View style={{ width: `${Math.max(0, Math.min(100, item.progressPct))}%`, height: '100%', backgroundColor: statusColor }} />
      </View>
    </Pressable>
  );
}

export default function StudioProjectBoard({
  testID = 'studio-board-zone', items, externalSnapshot, filter, onFilterChange, selectedCardId, onSelectCard, rows,
}: StudioProjectBoardProps) {
  const { t } = useTranslation();
  const [width, setWidth] = useState(0);
  const [offset, setOffset] = useState(0);
  const counts = useMemo(() => computeBoardFilterCounts(items), [items]);
  const filtered = useMemo(() => filterStudioBoardItems(items, filter, items.length), [items, filter]);
  const summary = formatHonestTestSummary(externalSnapshot);
  const filters: Array<{ id: StudioBoardFilter; label: string }> = [
    { id: 'all', label: t('studio.boardFilterAll', { count: counts.all }) },
    { id: 'p0', label: t('studio.boardFilterP0', { count: counts.p0 }) },
    { id: 'active', label: t('studio.boardFilterActive', { count: counts.active }) },
    { id: 'done', label: t('studio.boardFilterDone', { count: counts.done }) },
  ];
  // A fixed 5-column grid left entire rows beyond the bottom of a small window.
  const available = Math.max(0, width - 30);
  const columns = Math.max(1, Math.min(5, Math.floor((available + GAP) / (212 + GAP))));
  const cardWidth = Math.floor((available + GAP) / columns) - GAP;
  const limit = columns * (rows ?? 8);
  const pages = Math.max(1, Math.ceil(filtered.length / limit));
  const page = Math.min(pages - 1, Math.floor(offset / limit));
  const visible = filtered.slice(page * limit, (page + 1) * limit);
  const narrow = width < 640;
  const filterTabs = (
    <ScrollView horizontal showsHorizontalScrollIndicator={false} style={{ flexGrow: 0, flexShrink: 1 }}
      contentContainerStyle={{ gap: 2, alignItems: 'center' }}>
      {filters.map(f => {
        const active = filter === f.id;
        return (
          <Pressable key={f.id} testID={`studio-board-filter-${f.id}`} accessibilityRole="tab"
            accessibilityState={{ selected: active }} onPress={() => {
              onFilterChange(f.id); setOffset(0); onSelectCard(null);
            }}
            style={({ pressed }) => ({ paddingHorizontal: 9, minHeight: 30, justifyContent: 'center', borderRadius: radius.item,
              backgroundColor: active ? colors.tonalBg : pressed ? colors.rowHover : 'transparent' })}>
            <Text style={{ fontSize: 12, fontWeight: active ? '600' : '400', color: active ? colors.accent : colors.textSecondary }}>{f.label}</Text>
          </Pressable>
        );
      })}
    </ScrollView>
  );

  return (
    <View testID={testID} onLayout={e => { if (e.nativeEvent.layout.width > 0) setWidth(e.nativeEvent.layout.width); }}
      style={{ flex: rows ? undefined : 1, minHeight: 0, paddingHorizontal: 14, paddingVertical: 12, gap: 10,
        borderRadius: radius.surface, borderWidth: 1, borderColor: colors.border, backgroundColor: colors.card }}>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12, minHeight: 30 }}>
        <Text style={{ fontSize: 15, color: colors.text, fontWeight: '600' }}>{t('studio.boardTitle')}</Text>
        {!narrow && filterTabs}
        <View style={{ flex: 1 }} />
        {summary && width >= 880 ? (
          <Text testID="studio-board-test-summary" style={{ fontSize: 12, color: summary.kind === 'passed' ? colors.running : colors.textSecondary }}>
            {t(summary.kind === 'passed' ? 'studio.boardTestsPassed' : 'studio.boardTestSuites', { count: summary.count })}
          </Text>
        ) : null}
        {pages > 1 ? (
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 3 }}>
            {([-1, 1] as const).map(step => {
              const enabled = page + step >= 0 && page + step < pages;
              return (
                <Pressable key={step} testID={step < 0 ? 'studio-prev' : 'studio-next'} accessibilityRole="button"
                  accessibilityLabel={t(step < 0 ? 'studio.boardPrev' : 'studio.boardNext')} disabled={!enabled}
                  onPress={() => setOffset((page + step) * limit)}
                  style={({ pressed }) => ({ minWidth: 30, minHeight: 30, alignItems: 'center', justifyContent: 'center',
                    backgroundColor: pressed ? colors.rowHover : colors.subtleFill, borderRadius: radius.item, opacity: enabled ? 1 : 0.45 })}>
                  <Ionicons name={step < 0 ? 'chevron-back' : 'chevron-forward'} size={15} color={colors.textSecondary} />
                </Pressable>
              );
            })}
            <Text style={{ marginLeft: 4, fontSize: 12, color: colors.textSecondary }}>{page + 1} / {pages}</Text>
          </View>
        ) : null}
      </View>
      {narrow && filterTabs}
      <ScrollView testID="studio-board-grid" key={filter + page} style={rows ? { height: rows * (CARD_HEIGHT + GAP) - GAP, flexGrow: 0 } : { flex: 1 }}
        contentContainerStyle={{ flexDirection: 'row', gap: GAP, flexWrap: 'wrap', alignContent: 'flex-start' }}>
        {!visible.length ? <Text style={{ color: colors.textMuted, padding: 10, fontSize: 13 }}>{t('studio.boardEmpty')}</Text> :
          cardWidth > 0 && visible.map(item => (
            <BoardCard key={item.id} width={cardWidth} item={item} selected={selectedCardId === item.id}
              onPress={() => onSelectCard(selectedCardId === item.id ? null : item)} />
          ))}
      </ScrollView>
    </View>
  );
}
