// The panorama previews one row. Its expanded grid shares the same task selection.
import { studioReadingFont } from './studio-typography';
import { useStudioPalette } from './studio-appearance';
import { STUDIO_DAY, type StudioPalette } from './studio-palette';
import { memo, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { boardFilterMinWidth, boardReturnLabel, filterOffsetReached, filterRestoreReady } from './studio-board-return';
import { Pressable, ScrollView, View } from 'react-native';
import Svg, { Circle } from 'react-native-svg';
import { Ionicons } from './icons';
import { studioBoardPage, studioBoardShelf, studioTeamBoard } from './studio-layout';
import { useTranslation } from './i18n-react';
import './i18n-studio';
import {
  computeBoardFilterCounts,
  filterStudioBoardItems,
  formatHonestTestSummary,
  isP0Priority,
  type StudioBoardFilter,
} from './studio-hud-board-model';
import type { StudioExternalSnapshot, StudioMember, StudioRequirementItem } from './studio-model';
import { StudioMiniPortrait } from './StudioPersonMark';
import { radius } from './theme';
import { Text } from './ui-text';


export interface StudioProjectBoardProps {
  testID?: string;
  teamDock?: boolean;
  overview?: { pct: number };
  onLocate?: () => void;
  orgName: string;
  items: readonly StudioRequirementItem[];
  members: readonly StudioMember[];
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
  filterOffset?: { current: number };
}

export function BoardBack({ item, onPress }: { item: StudioRequirementItem; onPress: () => void }) {
  const W = useStudioPalette().workspace;
  useTranslation();
  const label = boardReturnLabel(item);
  return (
    <Pressable testID="studio-board-close" accessibilityRole="button" accessibilityLabel={label} onPress={onPress}
      style={({ pressed }) => ({
        flexDirection: 'row', alignItems: 'center', alignSelf: 'center', gap: 5, minHeight: 44,
        paddingHorizontal: 10, borderRadius: radius.item, backgroundColor: W.accent, opacity: pressed ? 0.9 : 1,
      })}>
      <Ionicons name="chevron-back" size={16} color={W.surface} />
      <Text fixedSize style={{ color: W.surface, fontSize: 13, fontWeight: '600' }}>{label}</Text>
    </Pressable>
  );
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
  owner,
  selected,
  shelf,
  preview,
  compact,
  width,
  height,
  onPress,
}: {
  item: StudioRequirementItem;
  owner?: StudioMember;
  selected: boolean;
  shelf: boolean;
  preview: boolean;
  compact: boolean;
  width: number;
  height: number;
  onPress: () => void;
}) {
  const P = useStudioPalette();
  const W = preview && P.mode === 'light' ? STUDIO_DAY.workspace : P.workspace;
  const { t } = useTranslation();
  const spacious = height >= 140;
  const detail = height >= 158 ? item.groupName || (item.ownerLabel ? item.evidence : null) : null;
  const { isDone, isDoing, isP0, statusColor, statusKey, codeText } = boardMeta(item, W);
  const summary = compact && shelf;
  const cardBg = selected ? W.activeBg : summary && !preview ? P.panelBg : P.cardBg;
  const borderColor = selected ? W.activeBorder : compact && !preview ? 'transparent' : P.borderSubtle;
  const ownerText = owner?.displayName || item.ownerLabel;
  const measured = !isDone && item.progressMeasured;
  const metaSize = width < 180 ? 11 : 12;

  return (
    <Pressable
      testID={`studio-req-${item.id}`}
      accessibilityRole="button"
      accessibilityLabel={[codeText, isP0 && t('studio.boardPriorityP0'), t(statusKey), item.title, ownerText,
        item.evidence, measured && `${item.progressPct}%`].filter(Boolean).join(' · ')}
      accessibilityState={{ selected, expanded: shelf ? selected : undefined }} aria-pressed={selected}
      onPress={onPress}
      style={({ pressed, hovered, focused }: { pressed: boolean; hovered?: boolean; focused?: boolean }) => ({
        width,
        height,
        flexDirection: 'row',
        borderRadius: radius.item,
        borderWidth: 1,
        borderColor: focused || hovered ? W.activeBorder : borderColor,
        backgroundColor: pressed || hovered ? P.cardHoverBg : cardBg,
        overflow: 'hidden',
      })}
    >
      {summary ? (
        <View style={{ flex: 1, minWidth: 0, justifyContent: 'space-between', paddingHorizontal: preview ? 13 : 8,
          paddingVertical: preview ? 10 : 5 }}>
          <Text fixedSize numberOfLines={preview ? 2 : 1}
            style={{ ...studioReadingFont, color: preview && P.mode === 'light' ? STUDIO_DAY.text : P.textBright, fontSize: preview && width >= 265 ? 15 : preview ? 14 : 13, lineHeight: preview ? 20 : 18, fontWeight: '400',
              ...(preview && studioReadingFont ? { textWrap: 'balance' } : {}) }}>
            {item.title}
          </Text>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6, height: preview ? 21 : 18 }}>
            {!!ownerText && <StudioMiniPortrait member={owner} label={ownerText} size={preview ? 21 : 18} />}
            <Text fixedSize numberOfLines={1} style={{ ...studioReadingFont, flex: 1, minWidth: 0, color: W.secondary,
              fontSize: metaSize, lineHeight: 17 }}>
              {ownerText || item.evidence || t('studio.boardEvidencePending')}
            </Text>
            <View testID="studio-board-status-dot" style={{ flexDirection: 'row', alignItems: 'center', gap: 4 }}>
              {preview && measured ? (
                <View style={{ width: 38, height: 4, borderRadius: radius.inline, backgroundColor: P.trackBg, overflow: 'hidden' }}>
                  <View style={{ height: '100%', width: `${item.progressPct}%`, backgroundColor: statusColor }} />
                </View>
              ) : (preview || width >= 180) ? (
                <Ionicons name={isDone ? 'checkmark-circle-outline' : isDoing ? 'time-outline' : 'ellipse-outline'} size={13} color={statusColor} />
              ) : null}
              <Text fixedSize numberOfLines={1} style={{ ...studioReadingFont, color: statusColor, fontSize: metaSize,
                lineHeight: 17, fontVariant: ['tabular-nums'] }}>
                {measured ? `${item.progressPct}%` : t(statusKey)}
              </Text>
            </View>
          </View>
        </View>
      ) : <View
        style={{
          flex: 1,
          minWidth: 0,
          paddingHorizontal: spacious ? 12 : width < 180 ? 8 : 10,
          paddingVertical: spacious ? 12 : compact ? 6 : 7,
          justifyContent: 'space-between',
        }}
      >
        {!compact && <View style={{ flexDirection: 'row', alignItems: 'center', gap: 5 }}>
          <Text fixedSize style={{ color: W.secondary, fontSize: 11, lineHeight: 14, flexShrink: 1, fontVariant: ['tabular-nums'] }} numberOfLines={1}>
            {codeText}
          </Text>
          {isP0 ? (
            <View style={{ backgroundColor: P.amberSoft, borderRadius: radius.mark, paddingHorizontal: 4 }}>
              <Text fixedSize style={{ color: W.attention, fontSize: 10, lineHeight: 14, fontWeight: '600' }}>{t('studio.boardPriorityP0')}</Text>
            </View>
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
            <Text fixedSize numberOfLines={1} style={{ color: statusColor, fontSize: 11, lineHeight: 14, flexShrink: 1 }}>
              {t(statusKey)}
            </Text>
          </View>
        </View>}

        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6, ...(spacious && { flex: 1 }) }}>
          {compact && <View testID="studio-board-status-dot" style={{ width: 6, height: 6, borderRadius: radius.pill, backgroundColor: statusColor }} />}
          <Text fixedSize numberOfLines={spacious ? 2 : 1}
            style={{ flex: 1, color: P.textBright, fontSize: spacious ? 14 : compact && width >= 160 ? 13 : 12,
              lineHeight: spacious ? 20 : 17, fontWeight: '600' }}>
            {item.title}
          </Text>
        </View>

        {detail ? (
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 5, marginBottom: 8 }}>
            <Ionicons name={item.groupName ? 'people-outline' : 'checkbox-outline'} color={P.textMuted} size={13} />
            <Text fixedSize numberOfLines={1} style={{ color: P.textSecondary, fontSize: 12, flex: 1 }}>{detail}</Text>
          </View>
        ) : null}

        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 5 }}>
          {!!ownerText && <StudioMiniPortrait member={owner} label={ownerText} size={spacious ? 22 : 18} />}
          <Text fixedSize style={{ color: W.secondary, fontSize: spacious || (compact && width >= 190) ? 12 : 11, flex: 1, minWidth: 0 }} numberOfLines={1}>
            {ownerText || item.evidence || t('studio.boardEvidencePending')}
          </Text>
          {compact && isP0 && <Text fixedSize style={{ color: W.attention, fontSize: 10, fontWeight: '600' }}>{t('studio.boardPriorityP0')}</Text>}
          {compact && (!item.progressMeasured || isDone || width >= 190) && (
            <Text fixedSize numberOfLines={1} style={{ color: W.secondary, fontSize: 11, maxWidth: '32%', fontVariant: ['tabular-nums'] }}>{codeText}</Text>
          )}
          {!compact && item.ownerLabel && item.evidence && item.evidence !== detail && (width >= 215 || (spacious && /^\d+\/\d+$/.test(item.evidence))) ? (
            <Text fixedSize style={{ color: W.secondary, fontSize: 11, flexShrink: 1, maxWidth: '40%' }} numberOfLines={1}>
              {item.evidence}
            </Text>
          ) : null}
          {measured ? (
            <Text fixedSize style={{ color: W.accent, fontSize: 11, fontVariant: ['tabular-nums'] }}>{item.progressPct}%</Text>
          ) : null}
        </View>
      </View>}
    </Pressable>
  );
});

export default function StudioProjectBoard({
  testID = 'studio-board-zone',
  teamDock = false,
  overview,
  onLocate,
  orgName,
  items,
  members,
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
  filterOffset,
}: StudioProjectBoardProps) {
  const P = useStudioPalette();
  const W = overview && P.mode === 'light' ? STUDIO_DAY.workspace : P.workspace;
  const { t } = useTranslation();
  const byId = useMemo(() => new Map(members.map(member => [member.nodeId, member])), [members]);
  const ownerFor = (item: StudioRequirementItem) => item.ownerNodeId ? byId.get(item.ownerNodeId) : undefined;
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
  const [filterWidth, setFilterWidth] = useState(0);
  const filterStrip = useRef<ScrollView>(null);
  const [contentWidth, setContentWidth] = useState(0);
  const restoring = useRef(false);
  const takeOver = () => { restoring.current = false; };
  useLayoutEffect(() => {
    restoring.current = expanded && !!filterOffset?.current;
    const node = filterStrip.current?.getScrollableNode?.();
    node?.addEventListener?.('wheel', takeOver, { passive: true });
    return () => node?.removeEventListener?.('wheel', takeOver);
  }, [expanded, filterOffset]);
  useLayoutEffect(() => {
    const target = filterOffset?.current ?? 0;
    if (!restoring.current || !filterRestoreReady(target, filterWidth, contentWidth)) return;
    const frame = requestAnimationFrame(() => {
      if (restoring.current) filterStrip.current?.scrollTo({ x: target, animated: false });
    });
    return () => cancelAnimationFrame(frame);
  }, [contentWidth, filterWidth, filterOffset]);
  const dock = teamDock && !expanded ? studioTeamBoard(width, rows, items.length) : null;
  const single = dock?.inline ?? false;
  const inline = single && !showFilters && filter === 'all' && !selectedCardId;
  const count = expanded
    ? Math.min(5, Math.max(gridHeight >= 160 ? 2 : 1, Math.floor((gridHeight + 8) / 160)))
    : dock?.rows ?? rows;
  const preview = !!overview && count === 1 && !expanded;
  const { current, pages, perPage, cardWidth } = studioBoardPage(
    width, count, filtered.length, anchor, dock ? items.length : undefined, preview,
  );
  const visibleItems = filtered.slice(current * perPage, (current + 1) * perPage);
  const docked = !!(overview || dock);
  const narrowFilters = docked && width < 800;
  const filterGap = narrowFilters ? 2 : 5;
  const chipWidth = boardFilterMinWidth(filterWidth, filterGap);
  const picked = !expanded ? visibleItems.find(item => item.id === selectedCardId) : undefined;
  const pickedMeta = picked && boardMeta(picked, W);
  const shelf = studioBoardShelf(count, !!picked, preview);
  const cardHeight = expanded ? Math.max(76, Math.min(180, Math.floor((gridHeight + 8) / count) - 8)) : shelf.card;
  const testSummary = useMemo(() => formatHonestTestSummary(externalSnapshot), [externalSnapshot]);
  const turnPage = (page: number) => {
    if (selectedCardId) onSelectCard(null);
    onPageChange(page * perPage);
  };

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
        flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8, minHeight: 44, minWidth: 44, paddingHorizontal: 8,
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
        borderTopWidth: 1, borderTopColor: P.border, backgroundColor: P.railBg,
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
            {!!item.ownerLabel && <View style={{ maxWidth: '25%', minWidth: 0, flexDirection: 'row', alignItems: 'center', gap: 5 }}>
              <StudioMiniPortrait member={ownerFor(item)} label={item.ownerLabel} size={20} />
              <Text fixedSize numberOfLines={1} style={{ color: W.secondary, fontSize: 12, flexShrink: 1 }}>{item.ownerLabel}</Text>
            </View>}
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
        ...(expanded ? { flex: 1 } : { height: shelf.height }),
        borderTopWidth: 1,
        borderTopColor: P.border,
        backgroundColor: preview ? P.boardBg : docked ? P.railBg : W.surface,
        paddingHorizontal: 12,
        paddingVertical: expanded ? 9 : 2,
        gap: expanded ? 8 : 2,
      }}
    >
      {picked && pickedMeta && (
        <View testID="studio-board-detail" style={{ flexDirection: 'row', height: 58, marginBottom: 4, alignItems: 'center', gap: 10,
          borderBottomColor: P.borderSubtle, borderBottomWidth: 1, paddingHorizontal: 6, paddingBottom: 6 }}>
          <BoardBack item={picked} onPress={() => onSelectCard(null)} />
          <ScrollView key={picked.id} style={{ flex: 1 }} contentContainerStyle={{ justifyContent: 'center', flexGrow: 1 }}>
            <Text selectable style={{ fontSize: 14, lineHeight: 20, fontWeight: '600', color: P.textBright }}>{picked.title}</Text>
            <Text selectable style={{ fontSize: 12, lineHeight: 18, color: W.secondary }}>
              {[pickedMeta.codeText, pickedMeta.isP0 && t('studio.boardPriorityP0'), t(pickedMeta.statusKey),
                ownerFor(picked)?.displayName || picked.ownerLabel, picked.groupName, picked.evidence].filter(Boolean).join(' · ')}
            </Text>
          </ScrollView>
          {onLocate && <Pressable testID="studio-board-locate" accessibilityRole="button" accessibilityLabel={t('studio.viewOwner')}
            onPress={onLocate} style={({ pressed, hovered, focused }: { pressed: boolean; hovered?: boolean; focused?: boolean }) => ({
              flexDirection: 'row', alignItems: 'center', paddingHorizontal: 11, height: 44, gap: 6,
              borderRadius: radius.item, borderWidth: 1, borderColor: focused || hovered ? W.activeBorder : 'transparent',
              backgroundColor: pressed ? P.cardHoverBg : W.activeBg,
            })}>
            <Ionicons name="person-outline" size={15} color={W.accent} />
            {width >= 540 && <Text style={{ color: W.accent, fontSize: 13, fontWeight: '500' }}>{t('studio.viewOwner')}</Text>}
          </Pressable>}
        </View>
      )}
      <View style={{ flexDirection: 'row', alignItems: 'center', height: 44, gap: narrowFilters ? 5 : 8 }}>
        {overview ? (
          <View testID="studio-progress-strip" accessibilityRole="progressbar" accessibilityLabel={t('studio.progressLabel')}
            accessibilityValue={{ min: 0, max: 100, now: overview.pct }}
            style={{ flexDirection: 'row', alignItems: 'center', gap: 7, paddingLeft: 6, paddingRight: width >= 710 ? 15 : 8,
              borderRightWidth: 1, borderRightColor: P.border }}>
            <Svg width={19} height={19} viewBox="0 0 20 20">
              <Circle cx={10} cy={10} r={8} fill="none" stroke={P.trackBg} strokeWidth={2.5} />
              <Circle cx={10} cy={10} r={8} fill="none" stroke={P.emeraldStrong} strokeWidth={2.5}
                strokeDasharray={[16 * Math.PI * overview.pct / 100, 16 * Math.PI]} transform="rotate(-90 10 10)" />
            </Svg>
            {width >= 710 && <Text style={{ ...studioReadingFont, fontSize: 14, color: P.textBright, fontWeight: '500' }}>{t('studio.boardTab')}</Text>}
            <Text testID="studio-progress-pct" style={{ fontVariant: ['tabular-nums'], fontSize: 13, color: P.emerald, fontWeight: '600' }}>
              {overview.pct}%
            </Text>
          </View>
        ) : !expanded && width >= 710 ? (
          <Text numberOfLines={1} style={{ color: P.textBright, fontSize: dock ? 14 : 13, fontWeight: '600', maxWidth: width >= 1020 ? 260 : 96,
            ...(dock && { paddingLeft: 6, paddingRight: 15, borderRightWidth: 1, borderRightColor: P.border }) }}>
            {!dock && width >= 1020 ? t('studio.boardTitle', { org: orgName }) : t('studio.boardTab')}
          </Text>
        ) : null}
        <ScrollView ref={filterStrip} testID="studio-board-filters" horizontal showsHorizontalScrollIndicator={false}
          style={{ flex: 1, minWidth: 0 }} contentContainerStyle={{ alignItems: 'center', gap: filterGap }}
          onLayout={e => setFilterWidth(Math.floor(e.nativeEvent.layout.width))}
          onContentSizeChange={w => setContentWidth(w)}
          onTouchStart={takeOver} onScrollBeginDrag={takeOver} onPointerDown={takeOver}
          scrollEventThrottle={16} onScroll={e => {
            if (!expanded || !filterOffset) return;
            const x = Math.max(0, e.nativeEvent.contentOffset.x);
            if (restoring.current && !filterOffsetReached(filterOffset.current, x)) return;
            restoring.current = false;
            filterOffset.current = x;
          }}>
          {filters.map(f => {
            const active = filter === f.id;
            return (
              <Pressable
                key={f.id}
                testID={`studio-board-filter-${f.id}`}
                accessibilityRole="button"
                accessibilityState={{ selected: active }} aria-pressed={active}
                onPress={() => onFilterChange(f.id)}
                style={({ pressed }) => ({
                  minWidth: chipWidth, minHeight: 44, justifyContent: 'center', alignItems: 'center', flexShrink: 0,
                  paddingHorizontal: expanded ? 12 : narrowFilters ? 4 : 8,
                  paddingVertical: expanded ? 5 : 4,
                  borderRadius: radius.item,
                  backgroundColor: active ? W.activeBg : pressed ? P.cardHoverBg : 'transparent',
                })}
              >
                <Text numberOfLines={1} dense style={{ ...studioReadingFont, color: active ? W.accent : W.secondary, fontSize: expanded || (docked && width >= 930) ? 13 : docked ? 12 : 11,
                  fontWeight: active ? '500' : '400', fontVariant: ['tabular-nums'] }}>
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
            <PageButton forward={false} disabled={current === 0} onPress={() => turnPage(current - 1)} />
            <Text testID="studio-page" style={{ color: P.textSecondary, fontSize: 12, fontVariant: ['tabular-nums'] }}>
              {current + 1} / {pages}
            </Text>
            <PageButton forward disabled={current === pages - 1} onPress={() => turnPage(current + 1)} />
          </View>
        ) : null}
        {toggle}
        {onChangeRows && (
          <Pressable testID="studio-board-rows" accessibilityRole="button" accessibilityState={{ expanded: rows === 2 }} aria-expanded={rows === 2}
            accessibilityLabel={t(rows === 1 ? 'studio.boardShowTwoRows' : 'studio.boardShowOneRow')}
            onPress={() => onChangeRows(rows === 1 ? 2 : 1)}
            style={({ pressed }) => ({
              width: 44, height: 44, alignItems: 'center', justifyContent: 'center',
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
              owner={ownerFor(item)}
              width={cardWidth}
              height={cardHeight}
              selected={selectedCardId === item.id}
              shelf={docked}
              preview={preview}
              compact={!expanded}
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
        width: 44, height: 44, alignItems: 'center', justifyContent: 'center', opacity: disabled ? 0.38 : 1,
        borderRadius: radius.item, backgroundColor: pressed ? P.blueSoft : 'transparent',
      })}>
      <Ionicons size={15} name={forward ? 'chevron-forward' : 'chevron-back'} color={P.text} />
    </Pressable>
  );
}
