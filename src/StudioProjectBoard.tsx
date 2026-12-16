// #6331 + #6349 (parent #6289) — Lower 226px Dark Tactical Pure Project Management Board (2x5 clean card array).
// Locked to STUDIO_PALETTE regardless of App light/dark theme.
// Strictly NO stacked avatars on cards, ZERO replay controls, ZERO demo notices.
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
import { STUDIO_PALETTE } from './studio-palette';
import { radius, spacing } from './theme';
import { Text } from './ui-text';

const P = STUDIO_PALETTE;

export interface StudioProjectBoardProps {
  testID?: string;
  orgName: string;
  items: readonly StudioRequirementItem[];
  externalSnapshot: StudioExternalSnapshot | null;
  filter: StudioBoardFilter;
  onFilterChange: (next: StudioBoardFilter) => void;
  searchQuery?: string;
  selectedCardId: string | null;
  onSelectCard: (item: StudioRequirementItem | null) => void;
  wide: boolean;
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

  const statusColor = isDone ? P.emerald : isDoing ? P.cyan : P.amber;
  const statusBg = isDone ? P.emeraldSoft : isDoing ? P.cyanSoft : P.amberSoft;
  const statusBorder = isDone ? P.emeraldBorder : isDoing ? P.cyanBorder : P.amberBorder;
  const statusKey = isDone
    ? 'studio.boardStatusDone'
    : isDoing
      ? 'studio.boardStatusDoing'
      : 'studio.boardStatusTodo';

  const cardBg = selected ? P.cardElevatedBg : P.cardBg;
  const borderColor = selected ? P.cyan : P.border;
  const codeText = item.code || (typeof item.seq === 'number' ? `#${item.seq}` : item.id.slice(0, 6).toUpperCase());

  return (
    <Pressable
      testID={`studio-req-${item.id}`}
      accessibilityRole="button"
      accessibilityState={{ selected }}
      onPress={onPress}
      style={({ pressed }) => ({
        width: wide ? '19.1%' : 220,
        minWidth: wide ? 128 : 220,
        height: 76,
        paddingHorizontal: 8,
        paddingVertical: 7,
        borderRadius: radius.item,
        borderWidth: selected ? 1.5 : 1,
        borderColor,
        backgroundColor: pressed ? P.cardHoverBg : cardBg,
        justifyContent: 'space-between',
      })}
    >
      {/* Row 1: Code + P0 Badge + Group Tag + Colored Status Pill (ZERO avatars) */}
      <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 4 }}>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 4, flex: 1, minWidth: 0 }}>
          <Text fixedSize style={{ color: P.cyan, fontSize: 11, fontWeight: '600', flexShrink: 0 }} numberOfLines={1}>
            {codeText}
          </Text>
          {isP0 ? (
            <View
              style={{
                flexShrink: 0,
                paddingHorizontal: 4,
                paddingVertical: 1,
                borderRadius: radius.mark,
                backgroundColor: P.purpleSoft,
                borderWidth: 1,
                borderColor: P.purpleBorder,
              }}
            >
              <Text fixedSize style={{ color: P.purple, fontSize: 10, fontWeight: '600' }}>
                {t('studio.boardPriorityP0')}
              </Text>
            </View>
          ) : null}
          {item.groupName ? (
            <Text fixedSize style={{ color: P.textMuted, fontSize: 11, flexShrink: 1 }} numberOfLines={1}>
              {item.groupName}
            </Text>
          ) : null}
        </View>
        <View
          style={{
            flexShrink: 0,
            paddingHorizontal: 5,
            paddingVertical: 1,
            borderRadius: radius.pill,
            backgroundColor: statusBg,
            borderWidth: 1,
            borderColor: statusBorder,
          }}
        >
          <Text fixedSize style={{ color: statusColor, fontSize: 10, fontWeight: '600' }}>
            {t(statusKey)}
          </Text>
        </View>
      </View>

      {/* Row 2: Crisp white task title */}
      <Text fixedSize style={{ color: P.textBright, fontSize: 11, fontWeight: '600' }} numberOfLines={1}>
        {item.title}
      </Text>

      {/* Row 3: Delivery evidence + Owner code + Glowing bottom progress bar */}
      <View style={{ gap: 4 }}>
        <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 5 }}>
          <Text fixedSize style={{ color: P.textMuted, fontSize: 11, flex: 1 }} numberOfLines={1}>
            {item.evidence || t('studio.boardEvidencePending')}
          </Text>
          <Text fixedSize style={{ color: statusColor, fontSize: 11, fontWeight: '600', flexShrink: 0 }} numberOfLines={1}>
            {item.ownerLabel ? `${item.ownerLabel} ${item.progressPct}%` : `${item.progressPct}%`}
          </Text>
        </View>
        <View style={{ height: 3, borderRadius: radius.pill, backgroundColor: P.trackBg, overflow: 'hidden' }}>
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
  searchQuery = '',
  selectedCardId,
  onSelectCard,
  wide,
}: StudioProjectBoardProps) {
  const { t } = useTranslation();

  const counts = useMemo(() => computeBoardFilterCounts(items), [items]);
  const visibleItems = useMemo(
    () => filterStudioBoardItems(items, filter, 10, searchQuery),
    [items, filter, searchQuery],
  );
  const testSummary = useMemo(() => formatHonestTestSummary(externalSnapshot), [externalSnapshot]);

  const filters: Array<{ id: StudioBoardFilter; label: string; color: string; bg: string; border: string }> = [
    { id: 'all', label: t('studio.boardFilterAll', { count: counts.all }), color: P.cyan, bg: P.cyanSoft, border: P.cyanBorder },
    { id: 'p0', label: t('studio.boardFilterP0', { count: counts.p0 }), color: P.purple, bg: P.purpleSoft, border: P.purpleBorder },
    { id: 'active', label: t('studio.boardFilterActive', { count: counts.active }), color: P.blue, bg: P.blueSoft, border: P.blueBorder },
    { id: 'done', label: t('studio.boardFilterDone', { count: counts.done }), color: P.emerald, bg: P.emeraldSoft, border: P.emeraldBorder },
  ];

  return (
    <View
      testID={testID}
      style={{
        height: 226,
        borderTopWidth: 1,
        borderTopColor: P.border,
        backgroundColor: P.panelBg,
        paddingHorizontal: spacing.md,
        paddingVertical: 9,
        gap: 8,
      }}
    >
      {/* Header row: Board title + colored filter pills + honest test summary & pure live sync hint */}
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
          <Text style={{ color: P.textBright, fontSize: 12, fontWeight: '600' }}>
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
                    paddingVertical: 2,
                    borderRadius: radius.pill,
                    borderWidth: 1,
                    borderColor: active ? f.border : P.border,
                    backgroundColor: active ? f.bg : pressed ? P.cardHoverBg : P.cardBg,
                  })}
                >
                  <Text style={{ color: active ? f.color : P.textSecondary, fontSize: 10, fontWeight: '600' }}>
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
                paddingHorizontal: 8,
                paddingVertical: 2,
                borderRadius: radius.pill,
                borderWidth: 1,
                borderColor: testSummary.kind === 'passed' ? P.emeraldBorder : P.borderBright,
                backgroundColor: testSummary.kind === 'passed' ? P.emeraldSoft : P.cardBg,
              }}
            >
              <Text
                style={{
                  color: testSummary.kind === 'passed' ? P.emerald : P.textSecondary,
                  fontSize: 10,
                  fontWeight: '600',
                }}
              >
                {testSummary.kind === 'passed'
                  ? t('studio.boardTestsPassed', { count: testSummary.count })
                  : t('studio.boardTestSuites', { count: testSummary.count })}
              </Text>
            </View>
          ) : null}
          <Text style={{ color: P.textMuted, fontSize: 10 }}>{t('studio.boardLiveHint')}</Text>
        </View>
      </View>

      {/* 2x5 Pure Card Array */}
      {visibleItems.length === 0 ? (
        <View style={{ flex: 1, alignItems: 'center', justifyContent: 'center' }}>
          <Text style={{ color: P.textMuted, fontSize: 12 }}>{t('studio.boardEmpty')}</Text>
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
