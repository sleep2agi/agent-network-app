// The 2 x 5 board scales down by column, never by clipping a card.
import { memo, useMemo } from 'react';
import { Pressable, ScrollView, View } from 'react-native';
import { Ionicons } from './icons';
import { studioBoardPage } from './studio-layout';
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
import { radius } from './theme';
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
  rows: number;
  width: number;
  expanded: boolean;
  anchor: number;
  onPageChange: (index: number) => void;
}

const BoardCard = memo(function BoardCard({
  item,
  selected,
  width,
  onPress,
}: {
  item: StudioRequirementItem;
  selected: boolean;
  width: number;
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
        width,
        height: 76,
        paddingHorizontal: 9,
        paddingVertical: 7,
        borderRadius: radius.item,
        borderWidth: 1,
        borderLeftWidth: 3,
        borderLeftColor: selected ? P.cyan : statusColor,
        borderColor,
        backgroundColor: pressed ? P.cardHoverBg : cardBg,
        justifyContent: 'space-between',
      })}
    >
      {/* Row 1: Code + P0 Badge + Group Tag + Colored Status Pill (ZERO avatars) */}
      <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 4 }}>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 4, flex: 1, minWidth: 0 }}>
          <Text fixedSize style={{ color: P.cyan, fontSize: 10, fontWeight: '600', flexShrink: 0 }} numberOfLines={1}>
            {codeText}
          </Text>
          {isP0 ? (
            <View
              style={{
                flexShrink: 0,
                paddingHorizontal: 4,
                paddingVertical: 1,
                borderRadius: radius.mark,
                backgroundColor: P.roseSoft,
                borderWidth: 1,
                borderColor: P.roseBorder,
              }}
            >
              <Text fixedSize style={{ color: P.rose, fontSize: 10, fontWeight: '600' }}>
                {t('studio.boardPriorityP0')}
              </Text>
            </View>
          ) : null}
          {item.groupName && width >= 225 ? (
            <Text fixedSize style={{ color: P.textSecondary, fontSize: 10, flexShrink: 1 }} numberOfLines={1}>
              {item.groupName}
            </Text>
          ) : null}
        </View>
        <View
          style={{
            paddingHorizontal: 6,
            paddingVertical: 1,
            borderRadius: radius.pill,
            backgroundColor: statusBg,
            borderWidth: 1,
            borderColor: statusBorder,
          }}
        >
          <Text fixedSize style={{ color: statusColor, fontSize: 10, flexShrink: 1, fontWeight: '600' }}>
            {t(statusKey)}
          </Text>
        </View>
      </View>

      {/* Row 2: Crisp white task title */}
      <Text fixedSize style={{ color: P.textBright, fontSize: 12, fontWeight: '600' }} numberOfLines={1}>
        {item.title}
      </Text>

      {/* Row 3: Delivery evidence + Owner code + Glowing bottom progress bar */}
      <View style={{ gap: 4 }}>
        <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 6 }}>
          <Text fixedSize style={{ color: P.textSecondary, fontSize: 10, flex: 1 }} numberOfLines={1}>
            {item.evidence || t('studio.boardEvidencePending')}
          </Text>
          <Text fixedSize style={{ color: statusColor, fontSize: 10, flexShrink: 1, fontWeight: '600' }} numberOfLines={1}>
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
  rows,
  width,
  expanded,
  anchor,
  onPageChange,
}: StudioProjectBoardProps) {
  const { t } = useTranslation();
  const matches = useMemo(
    () => filterStudioBoardItems(items, 'all', items.length, searchQuery),
    [items, searchQuery],
  );
  const counts = useMemo(() => computeBoardFilterCounts(matches), [matches]);
  const filtered = useMemo(
    () => filter === 'all' ? matches : filterStudioBoardItems(matches, filter, matches.length),
    [matches, filter],
  );
  const { current, pages, perPage, cardWidth } = studioBoardPage(width, rows, filtered.length, anchor);
  const visibleItems = filtered.slice(current * perPage, (current + 1) * perPage);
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
        ...(expanded ? { flex: 1 } : { height: 58 + rows * 84 }),
        borderTopWidth: 1,
        borderTopColor: P.border,
        backgroundColor: P.panelBg,
        paddingHorizontal: 12,
        paddingVertical: 9,
        gap: 8,
      }}
    >
      <View style={{ flexDirection: 'row', alignItems: 'center', height: 30, gap: 8 }}>
        {width >= 710 ? (
          <Text numberOfLines={1} style={{ color: P.textBright, fontSize: 13, fontWeight: '600', maxWidth: width >= 1020 ? 260 : 96 }}>
            {width >= 1020 ? t('studio.boardTitle', { org: orgName }) : t('studio.boardTab')}
          </Text>
        ) : null}
        <ScrollView horizontal showsHorizontalScrollIndicator={false} style={{ flex: 1 }} contentContainerStyle={{ alignItems: 'center', gap: 5 }}>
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
                  paddingVertical: 4,
                  borderRadius: radius.pill,
                  borderWidth: 1,
                  borderColor: active ? f.border : P.border,
                  backgroundColor: active ? f.bg : pressed ? P.cardHoverBg : P.cardBg,
                })}
              >
                <Text style={{ color: active ? f.color : P.textSecondary, fontSize: 11, fontWeight: '600' }}>
                  {f.label}
                </Text>
              </Pressable>
            );
          })}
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
        </ScrollView>
        {pages > 1 ? (
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 5 }}>
            <PageButton forward={false} disabled={current === 0} onPress={() => onPageChange((current - 1) * perPage)} />
            <Text testID="studio-page" style={{ color: P.textSecondary, fontSize: 12, fontVariant: ['tabular-nums'] }}>
              {current + 1} / {pages}
            </Text>
            <PageButton forward disabled={current === pages - 1} onPress={() => onPageChange((current + 1) * perPage)} />
          </View>
        ) : null}
      </View>
      {visibleItems.length === 0 ? (
        <View style={{ flex: 1, alignItems: 'center', justifyContent: 'center' }}>
          <Text style={{ color: P.textSecondary, fontSize: 12 }}>{t('studio.boardEmpty')}</Text>
        </View>
      ) : (
        <View testID="studio-board-grid" style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
          {visibleItems.map((item, index) => (
            <BoardCard
              key={item.id}
              item={item}
              width={cardWidth}
              selected={selectedCardId === item.id}
              onPress={() => {
                onPageChange(current * perPage + index);
                onSelectCard(selectedCardId === item.id ? null : item);
              }}
            />
          ))}
        </View>
      )}
    </View>
  );
}

function PageButton({ forward, disabled, onPress }: { forward: boolean; disabled: boolean; onPress: () => void }) {
  const { t } = useTranslation();
  return (
    <Pressable testID={forward ? 'studio-next' : 'studio-previous'} accessibilityRole="button"
      accessibilityLabel={t(forward ? 'studio.next' : 'studio.previous')} disabled={disabled} onPress={onPress}
      style={({ pressed }) => ({
        width: 30, height: 30, alignItems: 'center', justifyContent: 'center', opacity: disabled ? 0.38 : 1,
        borderRadius: radius.item, backgroundColor: pressed ? P.blueSoft : P.cardBg, borderWidth: 1, borderColor: P.borderBright,
      })}>
      <Ionicons size={15} name={forward ? 'chevron-forward' : 'chevron-back'} color={P.text} />
    </Pressable>
  );
}
