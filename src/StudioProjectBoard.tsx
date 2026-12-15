// #6331 (parent #6289) — Lower 226px "Pure Project Management Board" (2x5 clean card array).
// Strictly NO stacked avatars on cards. Focuses on: code, priority badge, group tag, status badge,
// title, delivery evidence, and bottom progress bar. Supports 1-click filtering (All/P0/Active/Done),
// honest test suite reporting, and bidirectional reverse-highlight with the upper topology canvas.
import { memo, useMemo } from 'react';
import { Pressable, ScrollView, View } from 'react-native';
import { useTranslation } from './i18n-react';
import './i18n-studio';
import {
  computeBoardFilterCounts,
  filterStudioBoardItems,
  formatHonestTestSummary,
  isP0Priority,
  type StudioBoardFilter,
} from './studio-hud-board-model';
import type { StudioExternalSnapshot, StudioRequirementItem } from './studio-model';
import { colors, mixHex, radius, spacing } from './theme';
import { Text } from './ui-text';

export interface StudioProjectBoardProps {
  testID?: string;
  orgName: string;
  items: readonly StudioRequirementItem[];
  externalSnapshot: StudioExternalSnapshot | null;
  filter: StudioBoardFilter;
  onFilterChange: (next: StudioBoardFilter) => void;
  selectedCardId: string | null;
  onSelectCard: (item: StudioRequirementItem | null) => void;
  wide: boolean;
  themeTick: number;
}

const BoardCard = memo(function BoardCard({
  item,
  selected,
  wide,
  onPress,
}: {
  item: StudioRequirementItem;
  selected: boolean;
  wide: boolean;
  onPress: () => void;
}) {
  const { t } = useTranslation();
  const isDone = item.column === 'done';
  const isDoing = item.column === 'doing';
  const isP0 = isP0Priority(item.priority);

  const statusColor = isDone ? colors.running : isDoing ? colors.accent : colors.textMuted;
  const statusKey = isDone
    ? 'studio.boardStatusDone'
    : isDoing
      ? 'studio.boardStatusDoing'
      : 'studio.boardStatusTodo';

  const cardBg = selected ? colors.tonalBg : mixHex(colors.card, colors.subtleFill, 0.35);
  const borderColor = selected ? colors.accent : colors.border;
  const codeText = item.code || (typeof item.seq === 'number' ? `#${item.seq}` : item.id.slice(0, 6).toUpperCase());

  return (
    <Pressable
      testID={`studio-req-${item.id}`}
      accessibilityRole="button"
      accessibilityState={{ selected }}
      onPress={onPress}
      style={({ pressed }) => ({
        width: wide ? '19.1%' : 216,
        minWidth: wide ? 156 : 216,
        height: 76,
        paddingHorizontal: 9,
        paddingVertical: 7,
        borderRadius: radius.item,
        borderWidth: selected ? 1.5 : 1,
        borderColor,
        backgroundColor: pressed ? colors.rowHover : cardBg,
        justifyContent: 'space-between',
      })}
    >
      {/* Row 1: Code + Priority + Group + Status Badge (ZERO avatars) */}
      <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 4 }}>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 4, flex: 1, minWidth: 0 }}>
          <Text fixedSize style={{ color: colors.accent, fontSize: 10, fontWeight: '600' }} numberOfLines={1}>
            {codeText}
          </Text>
          {isP0 ? (
            <View
              style={{
                paddingHorizontal: 4,
                paddingVertical: 1,
                borderRadius: radius.mark,
                backgroundColor: mixHex(colors.blocked, colors.card, 0.78),
                borderWidth: 1,
                borderColor: colors.blocked,
              }}
            >
              <Text fixedSize style={{ color: colors.blocked, fontSize: 8, fontWeight: '600' }}>
                {t('studio.boardPriorityP0')}
              </Text>
            </View>
          ) : null}
          {item.groupName ? (
            <Text fixedSize style={{ color: colors.textMuted, fontSize: 9, flexShrink: 1 }} numberOfLines={1}>
              {item.groupName}
            </Text>
          ) : null}
        </View>
        <View
          style={{
            paddingHorizontal: 5,
            paddingVertical: 1,
            borderRadius: radius.pill,
            backgroundColor: mixHex(statusColor, colors.card, 0.82),
          }}
        >
          <Text fixedSize style={{ color: statusColor, fontSize: 9, fontWeight: '500' }}>
            {t(statusKey)}
          </Text>
        </View>
      </View>

      {/* Row 2: Task title */}
      <Text fixedSize style={{ color: colors.text, fontSize: 11, fontWeight: '600' }} numberOfLines={1}>
        {item.title}
      </Text>

      {/* Row 3: Delivery evidence + Owner text code + Bottom progress bar */}
      <View style={{ gap: 3 }}>
        <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 6 }}>
          <Text fixedSize style={{ color: colors.textMuted, fontSize: 9, flex: 1 }} numberOfLines={1}>
            {item.evidence || t('studio.boardEvidencePending')}
          </Text>
          <Text fixedSize style={{ color: colors.textSecondary, fontSize: 9, fontWeight: '500' }} numberOfLines={1}>
            {item.ownerLabel ? `${item.ownerLabel} · ${item.progressPct}%` : `${item.progressPct}%`}
          </Text>
        </View>
        <View style={{ height: 3, borderRadius: radius.pill, backgroundColor: colors.subtleFill, overflow: 'hidden' }}>
          <View
            style={{
              width: `${Math.max(0, Math.min(100, item.progressPct))}%`,
              height: '100%',
              borderRadius: radius.pill,
              backgroundColor: statusColor,
            }}
          />
        </View>
      </View>
    </Pressable>
  );
});

export default function StudioProjectBoard({
  testID = 'studio-board-zone',
  orgName,
  items,
  externalSnapshot,
  filter,
  onFilterChange,
  selectedCardId,
  onSelectCard,
  wide,
  themeTick,
}: StudioProjectBoardProps) {
  const { t } = useTranslation();

  const counts = useMemo(() => computeBoardFilterCounts(items), [items]);
  const visibleItems = useMemo(() => filterStudioBoardItems(items, filter, 10), [items, filter]);
  const testSummary = useMemo(() => formatHonestTestSummary(externalSnapshot), [externalSnapshot]);

  const panelBg = useMemo(() => {
    void themeTick;
    return mixHex(colors.card, colors.bg, 0.35);
  }, [themeTick]);

  const filters: Array<{ id: StudioBoardFilter; label: string }> = [
    { id: 'all', label: t('studio.boardFilterAll', { count: counts.all }) },
    { id: 'p0', label: t('studio.boardFilterP0', { count: counts.p0 }) },
    { id: 'active', label: t('studio.boardFilterActive', { count: counts.active }) },
    { id: 'done', label: t('studio.boardFilterDone', { count: counts.done }) },
  ];

  return (
    <View
      testID={testID}
      style={{
        height: 226,
        borderTopWidth: 1,
        borderTopColor: colors.border,
        backgroundColor: panelBg,
        paddingHorizontal: spacing.md,
        paddingVertical: spacing.sm,
        gap: 8,
      }}
    >
      {/* Header row: Board title + 1-click filter pills + honest test summary & demo notice */}
      <View
        style={{
          flexDirection: 'row',
          alignItems: 'center',
          justifyContent: 'space-between',
          flexWrap: 'wrap',
          gap: 6,
        }}
      >
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
          <Text style={{ color: colors.text, fontSize: 13, fontWeight: '600' }}>
            {t('studio.boardTitle', { org: orgName })}
          </Text>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 5 }}>
            {filters.map(f => {
              const active = filter === f.id;
              return (
                <Pressable
                  key={f.id}
                  testID={`studio-board-filter-${f.id}`}
                  accessibilityRole="button"
                  accessibilityState={{ selected: active }}
                  onPress={() => onFilterChange(f.id)}
                  style={({ pressed }) => ({
                    paddingHorizontal: 8,
                    paddingVertical: 3,
                    borderRadius: radius.pill,
                    borderWidth: 1,
                    borderColor: active ? colors.accent : colors.border,
                    backgroundColor: active ? colors.tonalBg : pressed ? colors.rowHover : colors.card,
                  })}
                >
                  <Text style={{ color: active ? colors.accent : colors.textSecondary, fontSize: 10, fontWeight: '500' }}>
                    {f.label}
                  </Text>
                </Pressable>
              );
            })}
          </View>
        </View>

        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
          {testSummary ? (
            <View
              testID="studio-board-test-summary"
              style={{
                paddingHorizontal: 7,
                paddingVertical: 2,
                borderRadius: radius.pill,
                borderWidth: 1,
                borderColor: testSummary.kind === 'passed' ? colors.running : colors.border,
                backgroundColor: colors.card,
              }}
            >
              <Text
                style={{
                  color: testSummary.kind === 'passed' ? colors.running : colors.textSecondary,
                  fontSize: 10,
                  fontWeight: '500',
                }}
              >
                {testSummary.kind === 'passed'
                  ? t('studio.boardTestsPassed', { count: testSummary.count })
                  : t('studio.boardTestSuites', { count: testSummary.count })}
              </Text>
            </View>
          ) : null}
          <Text style={{ color: colors.textMuted, fontSize: 10 }}>{t('studio.demoNotice')}</Text>
        </View>
      </View>

      {/* 2x5 Pure Card Array (desktop grid / narrow horizontal scroll) */}
      {visibleItems.length === 0 ? (
        <View style={{ flex: 1, alignItems: 'center', justifyContent: 'center' }}>
          <Text style={{ color: colors.textMuted, fontSize: 12 }}>{t('studio.boardEmpty')}</Text>
        </View>
      ) : wide ? (
        <View
          testID="studio-board-grid"
          style={{
            flex: 1,
            flexDirection: 'row',
            flexWrap: 'wrap',
            justifyContent: 'flex-start',
            alignContent: 'flex-start',
            gap: 8,
          }}
        >
          {visibleItems.map(item => (
            <BoardCard
              key={item.id}
              item={item}
              selected={selectedCardId === item.id}
              wide
              onPress={() => onSelectCard(selectedCardId === item.id ? null : item)}
            />
          ))}
        </View>
      ) : (
        <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 8, alignItems: 'center' }}>
          {visibleItems.map(item => (
            <BoardCard
              key={item.id}
              item={item}
              selected={selectedCardId === item.id}
              wide={false}
              onPress={() => onSelectCard(selectedCardId === item.id ? null : item)}
            />
          ))}
        </ScrollView>
      )}
    </View>
  );
}
