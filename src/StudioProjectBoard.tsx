// The 2 x 5 board scales down by column, never by clipping a card.
import { useStudioPalette } from './studio-appearance';
import type { StudioPalette } from './studio-palette';
import { memo, useMemo, useState } from 'react';
import { Pressable, ScrollView, View } from 'react-native';
import Svg, { Circle } from 'react-native-svg';
import { Ionicons } from './icons';
import { studioBoardPage, studioTeamBoard } from './studio-layout';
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
import { radius } from './theme';
import { Text } from './ui-text';


export interface StudioProjectBoardProps {
  testID?: string;
  teamDock?: boolean;
  overview?: { pct: number; onLocate?: () => void };
  orgName: string;
  items: readonly StudioRequirementItem[];
  externalSnapshot: StudioExternalSnapshot | null;
  filter: StudioBoardFilter;
  onFilterChange: (next: StudioBoardFilter) => void;
  searchQuery?: string;
  selectedCardId: string | null;
  onSelectCard: (item: StudioRequirementItem | null) => void;
  rows: number;
  onChangeRows?: (rows: 1 | 2) => void;
  width: number;
  expanded: boolean;
  anchor: number;
  onPageChange: (index: number) => void;
}

function boardMeta(item: StudioRequirementItem, W: StudioPalette['workspace']) {
  const isDone = item.column === 'done';
  const isDoing = item.column === 'doing';
  const isP0 = isP0Priority(item.priority);
  const statusColor = isDone ? W.success : isDoing ? W.accent : W.secondary;
  const statusKey = isDone
    ? 'studio.boardStatusDone'
    : isDoing
      ? 'studio.boardStatusDoing'
      : 'studio.boardStatusTodo';
  const codeText = item.code || (typeof item.seq === 'number' ? `#${item.seq}` : item.id.slice(0, 6).toUpperCase());
  return { isDone, isDoing, isP0, statusColor, statusKey, codeText } as const;
}

const BoardCard = memo(function BoardCard({
  item,
  selected,
  divider,
  width,
  height,
  onPress,
}: {
  item: StudioRequirementItem;
  selected: boolean;
  divider?: boolean;
  width: number;
  height: number;
  onPress: () => void;
}) {
  const P = useStudioPalette();
  const W = P.workspace;
  const { t } = useTranslation();
  const spacious = height >= 140;
  const detail = height >= 158 ? item.groupName || (item.ownerLabel ? item.evidence : null) : null;
  const { isDone, isDoing, isP0, statusColor, statusKey, codeText } = boardMeta(item, W);
  const shelf = divider !== undefined;
  const cardBg = selected ? W.activeBg : shelf ? P.railBg : P.cardBg;
  const borderColor = selected ? W.activeBorder : shelf ? 'transparent' : P.borderSubtle;

  return (
    <Pressable
      testID={`studio-req-${item.id}`}
      accessibilityRole="button"
      accessibilityState={{ selected, expanded: shelf ? selected : undefined }} aria-pressed={selected}
      onPress={onPress}
      style={({ pressed, hovered, focused }: { pressed: boolean; hovered?: boolean; focused?: boolean }) => ({
        width,
        height,
        flexDirection: 'row',
        borderRadius: radius.item,
        borderWidth: 1,
        borderColor: focused ? W.activeBorder : borderColor,
        backgroundColor: pressed || hovered ? P.cardHoverBg : cardBg,
        overflow: 'hidden',
      })}
    >
      <View
        style={{
          flex: 1,
          minWidth: 0,
          paddingHorizontal: spacious ? 12 : width < 180 ? 7 : 9,
          paddingVertical: spacious ? 12 : shelf ? 3 : 7,
          justifyContent: 'space-between',
        }}
      >
        {divider && !selected && <View style={{ position: 'absolute', right: 0, top: 9, bottom: 9, width: 1, backgroundColor: P.borderSubtle }} />}
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 5 }}>
          <Text fixedSize style={{ color: W.secondary, fontSize: 11, flexShrink: 1, fontVariant: ['tabular-nums'] }} numberOfLines={1}>
            {codeText}
          </Text>
          {isP0 ? (
            <Text fixedSize style={{ color: W.attention, fontSize: 10, fontWeight: '600' }}>{t('studio.boardPriorityP0')}</Text>
          ) : null}
          <View style={{ flex: 1, minWidth: 0 }}>
            {!detail && item.groupName && width >= 225 ? (
              <Text fixedSize style={{ color: W.secondary, fontSize: 11 }} numberOfLines={1}>{item.groupName}</Text>
            ) : null}
          </View>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 4, maxWidth: '48%' }}>
            <Ionicons
              name={isDone ? 'checkmark-circle-outline' : isDoing ? 'time-outline' : 'ellipse-outline'}
              size={12}
              color={statusColor}
            />
            <Text fixedSize numberOfLines={1} style={{ color: W.label, fontSize: 11, flexShrink: 1 }}>
              {t(statusKey)}
            </Text>
          </View>
        </View>

        <Text
          fixedSize
          style={{
            color: P.text,
            fontSize: spacious ? 14 : shelf && width >= 160 ? 13 : 12,
            ...(shelf && { lineHeight: 17 }),
            fontWeight: '600',
            ...(spacious ? { lineHeight: 20, flex: 1, marginTop: 6 } : {}),
          }}
          numberOfLines={spacious || shelf ? 2 : 1}
        >
          {item.title}
        </Text>

        {detail ? (
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 5, marginBottom: 8 }}>
            <Ionicons name={item.groupName ? 'people-outline' : 'checkbox-outline'} color={P.textMuted} size={13} />
            <Text fixedSize numberOfLines={1} style={{ color: P.textSecondary, fontSize: 12, flex: 1 }}>{detail}</Text>
          </View>
        ) : null}

        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 5 }}>
          {spacious && item.ownerLabel ? <Ionicons name="person-outline" color={W.secondary} size={13} /> : null}
          <Text fixedSize style={{ color: W.secondary, fontSize: spacious || shelf ? 12 : 11, flex: 1 }} numberOfLines={1}>
            {item.ownerLabel || item.evidence || t('studio.boardEvidencePending')}
          </Text>
          {item.ownerLabel && item.evidence && item.evidence !== detail && (width >= 215 || (spacious && /^\d+\/\d+$/.test(item.evidence))) ? (
            <Text fixedSize style={{ color: W.secondary, fontSize: 11, flexShrink: 1, maxWidth: '40%' }} numberOfLines={1}>
              {item.evidence}
            </Text>
          ) : null}
          {!isDone && item.progressMeasured ? (
            <Text fixedSize style={{ color: W.accent, fontSize: 11, fontVariant: ['tabular-nums'] }}>{item.progressPct}%</Text>
          ) : null}
        </View>
      </View>
    </Pressable>
  );
});

export default function StudioProjectBoard({
  testID = 'studio-board-zone',
  teamDock = false,
  overview,
  orgName,
  items,
  externalSnapshot,
  filter,
  onFilterChange,
  searchQuery = '',
  selectedCardId,
  onSelectCard,
  rows,
  onChangeRows,
  width,
  expanded,
  anchor,
  onPageChange,
}: StudioProjectBoardProps) {
  const P = useStudioPalette();
  const W = P.workspace;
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
  // In tab mode use the full height, keeping the selected card on the same page as the docked board.
  const [gridHeight, setGridHeight] = useState(0);
  const [showFilters, setShowFilters] = useState(false);
  const dock = teamDock && !expanded ? studioTeamBoard(width, rows, items.length) : null;
  const single = dock?.inline ?? false;
  const inline = single && !showFilters && filter === 'all';
  const count = expanded
    ? Math.min(5, Math.max(gridHeight >= 160 ? 2 : 1, Math.floor((gridHeight + 8) / 160)))
    : dock?.rows ?? rows;
  const cardHeight = expanded ? Math.max(76, Math.min(180, Math.floor((gridHeight + 8) / count) - 8)) : 76;
  const { current, pages, perPage, cardWidth, columns } = studioBoardPage(width, count, filtered.length, anchor);
  const visibleItems = filtered.slice(current * perPage, (current + 1) * perPage);
  const picked = overview && visibleItems.find(item => item.id === selectedCardId);
  const testSummary = useMemo(() => formatHonestTestSummary(externalSnapshot), [externalSnapshot]);

  const filters: Array<{ id: StudioBoardFilter; label: string }> = [
    { id: 'all', label: t('studio.boardFilterAll', { count: counts.all }) },
    { id: 'p0', label: t('studio.boardFilterP0', { count: counts.p0 }) },
    { id: 'active', label: t('studio.boardFilterActive', { count: counts.active }) },
    { id: 'doing', label: t('studio.boardStatusDoing') + ' ' + counts.doing },
    { id: 'done', label: t('studio.boardFilterDone', { count: counts.done }) },
  ];

  const toggle = single && (
    <Pressable testID="studio-board-toggle" accessibilityRole="button" accessibilityState={{ expanded: !inline }} aria-expanded={!inline}
      accessibilityLabel={t(inline ? 'studio.boardExpand' : 'studio.boardCollapse')}
      onPress={() => {
        if (!inline && filter !== 'all') onFilterChange('all');
        setShowFilters(inline);
      }}
      style={({ pressed, hovered, focused }: { pressed: boolean; hovered?: boolean; focused?: boolean }) => ({
        flexDirection: 'row', alignItems: 'center', gap: 8, minHeight: 32, paddingHorizontal: 8,
        borderRadius: radius.item, backgroundColor: pressed || hovered || focused ? P.cardHoverBg : 'transparent',
      })}>
      {inline && <Text fixedSize style={{ color: W.label, fontSize: 13, fontWeight: '600' }}>{t('studio.boardTab')}</Text>}
      <Ionicons name={inline ? 'chevron-up' : 'chevron-down'} size={16} color={W.secondary} />
    </Pressable>
  );
  if (inline) {
    const item = items[0];
    const selected = selectedCardId === item.id;
    const { isDone, isDoing, isP0, statusColor, statusKey, codeText } = boardMeta(item, W);
    return (
      <View testID={testID} style={{
        height: 54, paddingHorizontal: 12, flexDirection: 'row', alignItems: 'center', gap: 10,
        borderTopWidth: 1, borderTopColor: P.border, backgroundColor: W.surface,
      }}>
        {toggle}
        <View style={{ width: 1, height: 18, backgroundColor: W.line }} />
        {!visibleItems.length ? (
          <Text numberOfLines={1} style={{ flex: 1, color: W.secondary, fontSize: 12 }}>{t('studio.boardEmpty')}</Text>
        ) : (
          <Pressable testID={`studio-req-${item.id}`} accessibilityRole="button" accessibilityState={{ selected }} aria-pressed={selected}
            onPress={() => onSelectCard(selected ? null : item)}
            style={({ pressed, hovered, focused }: { pressed: boolean; hovered?: boolean; focused?: boolean }) => ({
              flex: 1, flexDirection: 'row', alignItems: 'center', paddingHorizontal: 10, height: 38, gap: 10,
              borderRadius: radius.item, borderWidth: 1, borderColor: selected || focused ? W.activeBorder : 'transparent',
              backgroundColor: pressed || hovered || selected ? P.cardHoverBg : 'transparent',
            })}>
            <Text fixedSize numberOfLines={1} style={{ color: W.secondary, fontSize: 12, maxWidth: '14%' }}>
              {codeText}
            </Text>
            {isP0 && <Text fixedSize style={{ color: W.attention, fontSize: 11 }}>{t('studio.boardPriorityP0')}</Text>}
            <Text fixedSize numberOfLines={1} style={{ flex: 1, color: P.text, fontSize: 13, fontWeight: '600' }}>{item.title}</Text>
            {item.ownerLabel && <Text fixedSize numberOfLines={1} style={{ color: W.secondary, fontSize: 12, maxWidth: '22%' }}>{item.ownerLabel}</Text>}
            {item.evidence && width >= 760 && <Text fixedSize numberOfLines={1} style={{ color: W.secondary, fontSize: 12, maxWidth: '16%' }}>{item.evidence}</Text>}
            {!isDone && item.progressMeasured && <Text fixedSize style={{ color: W.accent, fontSize: 12 }}>{item.progressPct}%</Text>}
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 5 }}>
              <Ionicons name={isDone ? 'checkmark-circle-outline' : isDoing ? 'time-outline' : 'ellipse-outline'}
                size={15} color={statusColor} />
              <Text fixedSize style={{ color: isDone ? W.success : W.label, fontSize: 12 }}>
                {t(statusKey)}
              </Text>
            </View>
          </Pressable>
        )}
      </View>
    );
  }

  return (
    <View
      testID={testID}
      style={{
        ...(expanded ? { flex: 1 } : { height: 58 + count * 84 + (picked ? 66 : 0) }),
        borderTopWidth: 1,
        borderTopColor: P.border,
        backgroundColor: overview ? P.railBg : W.surface,
        paddingHorizontal: 12,
        paddingVertical: 9,
        gap: 8,
      }}
    >
      {picked && (
        <View testID="studio-board-detail" style={{ flexDirection: 'row', height: 58, alignItems: 'center', gap: 10,
          borderBottomColor: P.borderSubtle, borderBottomWidth: 1, paddingHorizontal: 6, paddingBottom: 6 }}>
          <ScrollView key={picked.id} style={{ flex: 1 }} contentContainerStyle={{ justifyContent: 'center', flexGrow: 1 }}>
            <Text selectable style={{ fontSize: 14, lineHeight: 20, fontWeight: '600', color: P.textBright }}>{picked.title}</Text>
            <Text selectable style={{ fontSize: 12, lineHeight: 18, color: W.secondary }}>
              {[boardMeta(picked, W).codeText, picked.ownerLabel, picked.groupName, picked.evidence].filter(Boolean).join(' · ')}
            </Text>
          </ScrollView>
          {overview.onLocate && <Pressable testID="studio-board-locate" accessibilityRole="button"
            onPress={overview.onLocate} style={({ pressed }) => ({ flexDirection: 'row', alignItems: 'center',
              paddingHorizontal: 10, height: 32, gap: 6, borderRadius: radius.item, backgroundColor: pressed ? P.cardHoverBg : P.cyanSoft })}>
            <Ionicons name="locate-outline" size={16} color={P.cyan} />
            <Text style={{ color: P.cyan, fontSize: 12 }}>{t('studio.locateTeam')}</Text>
          </Pressable>}
          <Pressable accessibilityRole="button" testID="studio-board-close" accessibilityLabel={t('studio.pairClose')}
            onPress={() => onSelectCard(null)} style={{ padding: 8 }}>
            <Ionicons name="close" color={W.label} size={17} />
          </Pressable>
        </View>
      )}
      <View style={{ flexDirection: 'row', alignItems: 'center', height: 30, gap: 8 }}>
        {overview ? (
          <View testID="studio-progress-strip" accessibilityRole="progressbar" accessibilityLabel={t('studio.progressLabel')}
            accessibilityValue={{ min: 0, max: 100, now: overview.pct }}
            style={{ flexDirection: 'row', alignItems: 'center', gap: 7, paddingHorizontal: 5 }}>
            <Svg width={19} height={19} viewBox="0 0 20 20">
              <Circle cx={10} cy={10} r={8} fill="none" stroke={P.trackBg} strokeWidth={2.5} />
              <Circle cx={10} cy={10} r={8} fill="none" stroke={P.emeraldStrong} strokeWidth={2.5}
                strokeDasharray={[16 * Math.PI * overview.pct / 100, 16 * Math.PI]} transform="rotate(-90 10 10)" />
            </Svg>
            {width >= 710 && <Text style={{ fontSize: 14, color: P.textBright, fontWeight: '600' }}>{t('studio.boardTab')}</Text>}
            <Text testID="studio-progress-pct" style={{ fontVariant: ['tabular-nums'], fontSize: 13, color: P.emerald, fontWeight: '600' }}>
              {overview.pct}%
            </Text>
          </View>
        ) : !expanded && width >= 710 ? (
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
                  paddingHorizontal: expanded ? 12 : 8,
                  paddingVertical: expanded ? 5 : 4,
                  borderRadius: radius.item,
                  backgroundColor: active ? W.activeBg : pressed ? P.cardHoverBg : 'transparent',
                })}
              >
                <Text style={{ color: active ? P.text : W.secondary, fontSize: expanded ? 13 : overview ? 12 : 11, fontWeight: active ? '600' : '500' }}>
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
                  fontSize: 11,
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
        {toggle}
        {onChangeRows && (
          <Pressable testID="studio-board-rows" accessibilityRole="button" accessibilityState={{ expanded: rows === 2 }}
            accessibilityLabel={t(rows === 1 ? 'studio.boardShowTwoRows' : 'studio.boardShowOneRow')}
            onPress={() => onChangeRows(rows === 1 ? 2 : 1)}
            style={({ pressed }) => ({
              width: 30, height: 30, alignItems: 'center', justifyContent: 'center',
              borderRadius: radius.item, backgroundColor: pressed ? P.blueSoft : 'transparent',
            })}>
            <Ionicons size={16} name={rows === 1 ? 'chevron-up' : 'chevron-down'} color={P.textSecondary} />
          </Pressable>
        )}
      </View>
      {visibleItems.length === 0 ? (
        <View style={{ flex: 1, alignItems: 'center', justifyContent: 'center' }}>
          <Text style={{ color: P.textSecondary, fontSize: 12 }}>{t('studio.boardEmpty')}</Text>
        </View>
      ) : (
        <View testID="studio-board-grid"
          onLayout={expanded ? e => setGridHeight(Math.floor(e.nativeEvent.layout.height)) : undefined}
          style={{ flex: expanded ? 1 : undefined, minHeight: 0, flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
          {visibleItems.map((item, index) => (
            <BoardCard
              key={item.id}
              item={item}
              width={cardWidth}
              height={cardHeight}
              selected={selectedCardId === item.id}
              divider={overview ? index % columns !== columns - 1 && index < visibleItems.length - 1 : undefined}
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
  const P = useStudioPalette();
  const { t } = useTranslation();
  return (
    <Pressable testID={forward ? 'studio-next' : 'studio-previous'} accessibilityRole="button"
      accessibilityLabel={t(forward ? 'studio.next' : 'studio.previous')} disabled={disabled} onPress={onPress}
      style={({ pressed }) => ({
        width: 30, height: 30, alignItems: 'center', justifyContent: 'center', opacity: disabled ? 0.38 : 1,
        borderRadius: radius.item, backgroundColor: pressed ? P.blueSoft : 'transparent',
      })}>
      <Ionicons size={15} name={forward ? 'chevron-forward' : 'chevron-back'} color={P.text} />
    </Pressable>
  );
}
