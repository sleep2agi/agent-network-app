// #6330 (parent #6289) — Upper "people-only" collaboration topology canvas for StudioScreen.
// Renders:
//  - Left Hub Commander Card (large 270° open-bottom arc + 4 core KPIs + git.merge pulse)
//  - Glassmorphic specialist group containers with zero-overlap auto-layout & responsive zoom
//  - Digital employee avatar nodes (AliasAvatar + 270° open-bottom arc + bottom-center % pill
//    + 2-line name/status + push-branch artifact chip + honest fault-gray degradation)
//  - Weighted glowing SVG Sankey collaboration links coupled to legion-v3 4 live actions
//  - Click-avatar highlight (selected + direct neighbors 100%, unrelated dimmed to 25%;
//    click blank canvas to restore 100%)
import { memo, useMemo, useState } from 'react';
import { Platform, Pressable, ScrollView, View } from 'react-native';
import Svg, { Circle, G, Line, Path, Polygon } from 'react-native-svg';
import AliasAvatar from './AliasAvatar';
import StudioOverview from './StudioOverview';
import { Ionicons } from './icons';
import { useTranslation } from './i18n-react';
import './i18n-studio';
import {
  computeFitScale,
  computeOpenArc270,
  computeStudioHighlight,
  type StudioArcTone,
  type StudioCanvasGroup,
  type StudioCanvasHub,
  type StudioCanvasNode,
  type StudioSankeyLink,
  type StudioTopologyLayout,
} from './studio-canvas-model';
import { colors, mixHex, radius, spacing } from './theme';
import { Text, TextInput } from './ui-text';

export interface StudioTopologyCanvasProps {
  topology: StudioTopologyLayout;
  selectedMemberId: string | null;
  /** Optional reverse-highlight node ID from clicking a Project Board card. */
  boardHighlightedNodeId?: string | null;
  /** Optional reverse-highlight specialist group ID from clicking a Project Board card. */
  boardHighlightedGroupId?: string | null;
  onSelectMember: (nodeId: string | null) => void;
  onClearCanvasSelection?: () => void;
  themeTick: number;
}

function toneToColor(tone: StudioArcTone): string {
  switch (tone) {
    case 'running':
      return colors.running;
    case 'broadcast':
      return colors.broadcast;
    case 'blocked':
      return colors.blocked;
    case 'fault':
      return colors.rest;
    case 'accent':
    default:
      return colors.accent;
  }
}

function linkToneToColor(tone: StudioSankeyLink['tone']): string {
  switch (tone) {
    case 'running':
      return colors.running;
    case 'blocked':
      return colors.blocked;
    case 'broadcast':
      return colors.broadcast;
    case 'muted':
      return colors.textMuted;
    case 'accent':
    default:
      return colors.accent;
  }
}

/** 270° open-bottom progress arc around a centered digital-employee portrait + bottom-gap % pill. */
export const StudioOpenArcAvatar = memo(function StudioOpenArcAvatar({
  alias,
  size,
  strokeWidth,
  progressPct,
  tone,
  isFaulted,
  isSelected,
  testIDPrefix,
}: {
  alias: string;
  size: number;
  strokeWidth: number;
  progressPct: number;
  tone: StudioArcTone;
  isFaulted: boolean;
  isSelected: boolean;
  testIDPrefix: string;
}) {
  const geom = useMemo(
    () => computeOpenArc270(size, strokeWidth, progressPct),
    [size, strokeWidth, progressPct],
  );
  const arcColor = toneToColor(tone);
  const trackColor = mixHex(colors.border, colors.textMuted, 0.35);
  const pillBg = mixHex(colors.card, colors.bg, 0.2);

  return (
    <View style={{ width: geom.size, height: geom.size + 8, alignItems: 'center', justifyContent: 'flex-start' }}>
      <View style={{ width: geom.size, height: geom.size, alignItems: 'center', justifyContent: 'center' }}>
        <Svg
          width={geom.size}
          height={geom.size}
          viewBox={`0 0 ${geom.size} ${geom.size}`}
          style={{ position: 'absolute', top: 0, left: 0 }}
        >
          <G rotation={geom.rotationDeg} origin={`${geom.center}, ${geom.center}`}>
            {/* Background 270° track */}
            <Circle
              cx={geom.center}
              cy={geom.center}
              r={geom.radius}
              fill="none"
              stroke={trackColor}
              strokeWidth={geom.strokeWidth}
              strokeDasharray={geom.trackDashArray}
              strokeLinecap="round"
            />
            {/* Soft glow behind active progress arc */}
            {geom.progressLength > 0 ? (
              <Circle
                cx={geom.center}
                cy={geom.center}
                r={geom.radius}
                fill="none"
                stroke={arcColor}
                strokeWidth={geom.strokeWidth + (isSelected ? 4 : 2.5)}
                strokeOpacity={isSelected ? 0.35 : 0.2}
                strokeDasharray={geom.progressDashArray}
                strokeLinecap="round"
              />
            ) : null}
            {/* Crisp foreground progress arc */}
            {geom.progressLength > 0 ? (
              <Circle
                cx={geom.center}
                cy={geom.center}
                r={geom.radius}
                fill="none"
                stroke={arcColor}
                strokeWidth={geom.strokeWidth}
                strokeDasharray={geom.progressDashArray}
                strokeLinecap="round"
              />
            ) : null}
          </G>
        </Svg>

        {/* Centered real avatar — dimmed/desaturated naturally when faulted or offline */}
        <View style={{ opacity: isFaulted ? 0.45 : 1 }}>
          <AliasAvatar alias={alias} size={geom.innerAvatarSize} fixedSize borderless />
        </View>
      </View>

      {/* Bottom 25% open-gap centered percentage pill — never covers face or name */}
      <View
        testID={`${testIDPrefix}-pct`}
        style={{
          position: 'absolute',
          top: geom.pillTop,
          paddingHorizontal: 6,
          paddingVertical: 1,
          borderRadius: radius.pill,
          borderWidth: 1,
          borderColor: arcColor,
          backgroundColor: pillBg,
        }}
      >
        <Text fixedSize style={{ color: arcColor, fontSize: 10, fontWeight: '600', lineHeight: 13 }}>
          {geom.progressPct}%
        </Text>
      </View>
    </View>
  );
});

const LeftHubCard = memo(function LeftHubCard({
  hub,
  isSelected,
  opacity,
  onPress,
}: {
  hub: StudioCanvasHub;
  isSelected: boolean;
  opacity: number;
  onPress: () => void;
}) {
  const { t } = useTranslation();
  const cardBg = mixHex(colors.card, colors.bg, 0.28);
  const cellBg = mixHex(colors.bg, colors.card, 0.55);
  const borderColor = isSelected
    ? colors.accent
    : hub.mergePulse
      ? colors.blocked
      : mixHex(colors.blocked, colors.border, 0.5);

  return (
    <Pressable
      testID="studio-hub-card"
      accessibilityRole="button"
      accessibilityState={{ selected: isSelected }}
      onPress={e => {
        e?.stopPropagation?.();
        onPress();
      }}
      style={{
        position: 'absolute',
        left: hub.x,
        top: hub.y,
        width: hub.width,
        height: hub.height,
        borderRadius: radius.control,
        borderWidth: isSelected || hub.mergePulse ? 1.5 : 1,
        borderColor,
        backgroundColor: cardBg,
        padding: spacing.sm + 4,
        alignItems: 'center',
        justifyContent: 'space-between',
        opacity,
      }}
    >
      {/* Merge pulse halo indicator when git.merge streams back into Left Hub */}
      {hub.mergePulse ? (
        <View
          testID="studio-hub-merge-pulse"
          style={{
            position: 'absolute',
            top: 8,
            right: 8,
            flexDirection: 'row',
            alignItems: 'center',
            gap: 4,
            paddingHorizontal: 6,
            paddingVertical: 2,
            borderRadius: radius.pill,
            backgroundColor: colors.tonalBg,
            borderWidth: 1,
            borderColor: colors.blocked,
          }}
        >
          <View style={{ width: 6, height: 6, borderRadius: radius.pill, backgroundColor: colors.blocked }} />
          <Text fixedSize style={{ color: colors.blocked, fontSize: 9, fontWeight: '600' }}>
            {t('studio.hubMergePulse', { count: hub.mergeCount })}
          </Text>
        </View>
      ) : null}

      <View style={{ alignItems: 'center', gap: 4, width: '100%', paddingTop: hub.mergePulse ? 14 : 4 }}>
        <StudioOpenArcAvatar
          alias={hub.node.alias}
          size={80}
          strokeWidth={5}
          progressPct={hub.node.progressPct}
          tone={hub.node.tone}
          isFaulted={hub.node.isFaulted}
          isSelected={isSelected}
          testIDPrefix="studio-hub-arc"
        />
        <Text
          fixedSize
          numberOfLines={1}
          style={{ color: colors.text, fontSize: 14, fontWeight: '600', textAlign: 'center', marginTop: 2 }}
        >
          {hub.node.displayName}
        </Text>
        <Text
          fixedSize
          numberOfLines={1}
          style={{ color: colors.blocked, fontSize: 11, fontWeight: '500', textAlign: 'center' }}
        >
          {hub.roleLine}
        </Text>
      </View>

      {/* 4-cell core KPI grid (strictly live data) */}
      <View style={{ width: '100%', flexDirection: 'row', flexWrap: 'wrap', gap: 6 }}>
        {hub.kpis.slice(0, 4).map(kpi => (
          <View
            key={kpi.key}
            testID={`studio-hub-kpi-${kpi.key}`}
            style={{
              width: '47%',
              paddingVertical: 6,
              paddingHorizontal: 6,
              borderRadius: radius.item,
              borderWidth: 1,
              borderColor: colors.border,
              backgroundColor: cellBg,
              alignItems: 'center',
              gap: 1,
            }}
          >
            <Text fixedSize style={{ color: colors.text, fontSize: 14, fontWeight: '600' }} numberOfLines={1}>
              {kpi.value}
            </Text>
            <Text fixedSize style={{ color: colors.textMuted, fontSize: 10 }} numberOfLines={1}>
              {t(kpi.labelKey)}
            </Text>
          </View>
        ))}
      </View>
    </Pressable>
  );
});

const SpecialistNodeTile = memo(function SpecialistNodeTile({
  node,
  isSelected,
  opacity,
  onPress,
}: {
  node: StudioCanvasNode;
  isSelected: boolean;
  opacity: number;
  onPress: () => void;
}) {
  const { t } = useTranslation();
  const statusDisplay = node.isFaulted
    ? (node.member.faultReason ? `${t('studio.nodeFaulted')} · ${node.member.faultReason}` : t('studio.nodeFaulted'))
    : node.isWorkingLive
      ? (node.member.statusDetail ? `${t('studio.nodeWorkingLive')} · ${node.member.statusDetail}` : t('studio.nodeWorkingLive'))
      : node.member.statusDetail
        ? node.member.statusDetail
        : node.member.status === 'online'
          ? t('studio.nodeStatusOnline')
          : t('studio.nodeStatusIdle');

  const statusColor = node.isFaulted
    ? colors.rest
    : node.isWorkingLive
      ? colors.running
      : colors.textMuted;

  const artifactIcon = node.artifactBadge?.kind === 'pr'
    ? 'git-pull-request-outline'
    : node.artifactBadge?.kind === 'doc'
      ? 'document-text-outline'
      : node.artifactBadge?.kind === 'file'
        ? 'cube-outline'
        : 'git-branch-outline';

  return (
    <Pressable
      testID={`studio-node-${node.nodeId}`}
      accessibilityRole="button"
      accessibilityState={{ selected: isSelected }}
      onPress={e => {
        e?.stopPropagation?.();
        onPress();
      }}
      style={{
        position: 'absolute',
        left: node.x,
        top: node.y,
        width: node.width,
        height: node.height,
        alignItems: 'center',
        justifyContent: 'flex-start',
        paddingHorizontal: 4,
        paddingTop: 2,
        borderRadius: radius.item,
        borderWidth: isSelected ? 1 : 0,
        borderColor: isSelected ? colors.accent : 'transparent',
        backgroundColor: isSelected ? colors.tonalBg : 'transparent',
        opacity,
      }}
    >
      {/* Top tiny role/code badge */}
      <Text fixedSize numberOfLines={1} style={{ color: colors.textMuted, fontSize: 9, fontWeight: '500', marginBottom: 2 }}>
        {node.code}
      </Text>

      {/* Avatar + 270° open-bottom progress arc + bottom-center % pill */}
      <View style={{ position: 'relative', alignItems: 'center' }}>
        <StudioOpenArcAvatar
          alias={node.alias}
          size={62}
          strokeWidth={4}
          progressPct={node.progressPct}
          tone={node.tone}
          isFaulted={node.isFaulted}
          isSelected={isSelected}
          testIDPrefix={`studio-node-${node.nodeId}`}
        />

        {/* Floating push-branch / deliverable artifact icon beside the node */}
        {node.artifactBadge ? (
          <View
            testID={`studio-node-artifact-${node.nodeId}`}
            style={{
              position: 'absolute',
              top: -2,
              right: -28,
              flexDirection: 'row',
              alignItems: 'center',
              gap: 2,
              paddingHorizontal: 5,
              paddingVertical: 2,
              borderRadius: radius.pill,
              borderWidth: 1,
              borderColor: colors.broadcast,
              backgroundColor: colors.floatingBg,
              maxWidth: 64,
            }}
          >
            <Ionicons name={artifactIcon} size={10} color={colors.broadcast} />
            <Text fixedSize numberOfLines={1} style={{ color: colors.text, fontSize: 8, fontWeight: '500' }}>
              {node.artifactBadge.label}
            </Text>
          </View>
        ) : null}
      </View>

      {/* Line 1: Employee display name */}
      <Text
        fixedSize
        numberOfLines={1}
        style={{
          color: node.isFaulted ? colors.textMuted : colors.text,
          fontSize: 11,
          fontWeight: '600',
          marginTop: 2,
          maxWidth: node.width - 8,
          textAlign: 'center',
        }}
      >
        {node.displayName}
      </Text>

      {/* Line 2: Live action / status (honest fault-gray when offline/faulted) */}
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 3, maxWidth: node.width - 8 }}>
        {node.isWorkingLive ? (
          <View style={{ width: 5, height: 5, borderRadius: radius.pill, backgroundColor: colors.running }} />
        ) : node.isFaulted ? (
          <View style={{ width: 5, height: 5, borderRadius: radius.pill, backgroundColor: colors.rest }} />
        ) : null}
        <Text fixedSize numberOfLines={1} style={{ color: statusColor, fontSize: 10 }}>
          {statusDisplay}
        </Text>
      </View>
    </Pressable>
  );
});

const SpecialistGroupBox = memo(function SpecialistGroupBox({
  group,
  dimmed,
  highlighted,
}: {
  group: StudioCanvasGroup;
  dimmed: boolean;
  highlighted: boolean;
}) {
  const glassBg = mixHex(colors.card, colors.bg, 0.45);
  const borderCol = highlighted ? colors.accent : mixHex(colors.border, colors.accent, 0.2);

  return (
    <View
      testID={`studio-group-${group.id}`}
      pointerEvents="none"
      style={{
        position: 'absolute',
        left: group.x,
        top: group.y,
        width: group.width,
        height: group.height,
        borderRadius: radius.control,
        borderWidth: highlighted ? 1.5 : 1,
        borderColor: borderCol,
        backgroundColor: glassBg,
        opacity: dimmed ? 0.35 : 0.96,
      }}
    >
      <View
        style={{
          height: 30,
          paddingHorizontal: 12,
          flexDirection: 'row',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: 8,
        }}
      >
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6, flex: 1, minWidth: 0 }}>
          <View style={{ width: 3, height: 12, borderRadius: radius.inline, backgroundColor: colors.accent }} />
          <Text fixedSize numberOfLines={1} style={{ color: colors.text, fontSize: 12, fontWeight: '600' }}>
            {group.name}
          </Text>
        </View>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 4 }}>
          <View
            style={{
              width: 6,
              height: 6,
              borderRadius: radius.pill,
              backgroundColor: group.onlineCount > 0 ? colors.running : colors.rest,
            }}
          />
          <Text fixedSize style={{ color: colors.textMuted, fontSize: 10, fontWeight: '500' }}>
            {group.badge}
          </Text>
        </View>
      </View>
    </View>
  );
});

export default function StudioTopologyCanvas({
  topology,
  selectedMemberId,
  boardHighlightedNodeId,
  boardHighlightedGroupId,
  onSelectMember,
  onClearCanvasSelection,
  themeTick,
}: StudioTopologyCanvasProps) {
  const { t } = useTranslation();
  const [viewport, setViewport] = useState({ width: 0, height: 0 });
  const [showAll, setShowAll] = useState(false);
  const [search, setSearch] = useState<string | null>(null);
  const [searchFocused, setSearchFocused] = useState(false);
  const matches = useMemo(() => {
    if (search === null) return [];
    const query = search.trim().toLowerCase();
    return topology.allNodes.filter(n => [n.displayName, n.alias, n.nodeId].some(value =>
      value.toLowerCase().includes(query))).slice(0, 12);
  }, [topology.allNodes, search]);
  const focusNode = (nodeId: string) => {
    setSearch(null); setShowAll(false); onSelectMember(nodeId);
  };
  const [manualScale, setManualScale] = useState<number | null>(null);

  const effectiveSelectedId = selectedMemberId ?? boardHighlightedNodeId ?? null;
  const full = (!boardHighlightedNodeId && showAll) || (!!boardHighlightedGroupId && !effectiveSelectedId);
  const clear = () => { onSelectMember(null); onClearCanvasSelection?.(); };
  const highlight = useMemo(
    () => computeStudioHighlight(topology, effectiveSelectedId),
    [topology, effectiveSelectedId],
  );

  const fitScale = useMemo(
    () => computeFitScale(topology.canvasWidth, topology.canvasHeight, viewport.width, viewport.height - 102),
    [topology.canvasWidth, topology.canvasHeight, viewport.width, viewport.height],
  );
  const scale = manualScale ?? fitScale;
  const scaledW = Math.round(topology.canvasWidth * scale);
  const scaledH = Math.round(topology.canvasHeight * scale);
  const zoomPct = Math.round(scale * 100);

  const selectedNode = useMemo(
    () => (highlight.selectedNodeId ? topology.allNodes.find(n => n.nodeId === highlight.selectedNodeId) ?? null : null),
    [topology.allNodes, highlight.selectedNodeId],
  );

  const canvasBg = useMemo(() => {
    void themeTick;
    return mixHex(colors.bg, colors.card, 0.16);
  }, [themeTick]);

  const gridLineColor = useMemo(() => {
    void themeTick;
    return mixHex(colors.border, colors.bg, 0.55);
  }, [themeTick]);

  // Subtle dark architectural grid step
  const gridStep = 44;
  const verticalLines = useMemo(() => {
    const out: number[] = [];
    for (let x = gridStep; x < topology.canvasWidth; x += gridStep) out.push(x);
    return out;
  }, [topology.canvasWidth]);
  const horizontalLines = useMemo(() => {
    const out: number[] = [];
    for (let y = gridStep; y < topology.canvasHeight; y += gridStep) out.push(y);
    return out;
  }, [topology.canvasHeight]);

  const adjustZoom = (delta: number) => {
    setManualScale(prev => {
      const base = prev ?? fitScale;
      return Number(Math.max(0.55, Math.min(1.4, base + delta)).toFixed(2));
    });
  };

  return (
    <View
      testID="studio-topology-canvas"
      onLayout={e => {
        const { width, height } = e.nativeEvent.layout;
        if (Math.abs(width - viewport.width) > 4 || Math.abs(height - viewport.height) > 4) {
          setViewport({ width, height });
        }
      }}
      style={{ flex: 1, backgroundColor: canvasBg, position: 'relative', overflow: 'hidden' }}
    >
      <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap',
        gap: 8, paddingHorizontal: 15, minHeight: 54, paddingVertical: 9, borderBottomWidth: 1,
        borderBottomColor: colors.border, backgroundColor: colors.card }}>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
          <Text style={{ color: colors.text, fontSize: 15, fontWeight: '600' }}>{t('studio.canvasTitle')}</Text>
          {viewport.width >= 556 && (
            <Text style={{ color: colors.textMuted, fontSize: 12 }}>
              {t('studio.focusMeta', { count: topology.allNodes.length, groups: topology.groups.length })}
            </Text>
          )}
        </View>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
          <Pressable testID="studio-find" accessibilityLabel={t('studio.find')} accessibilityRole="button"
            accessibilityState={{ expanded: search !== null }} onPress={() => setSearch(search === null ? '' : null)}
            style={({ pressed }) => ({ flexDirection: 'row', alignItems: 'center', justifyContent: 'center',
              gap: 6, minHeight: 34, minWidth: 34, borderRadius: radius.item, paddingHorizontal: 8,
              backgroundColor: pressed || search !== null ? colors.subtleFill : 'transparent' })}>
            <Ionicons name="search-outline" size={16} color={colors.textSecondary} />
            {viewport.width >= 700 && <Text style={{ color: colors.textSecondary, fontSize: 12 }}>{t('studio.find')}</Text>}
          </Pressable>
          <View style={{ flexDirection: 'row', alignItems: 'center', padding: 3, gap: 2,
            backgroundColor: colors.subtleFill, borderRadius: radius.item }}>
            {[false, true].map(all => (
              <Pressable key={String(all)} testID={all ? 'studio-all' : 'studio-focus'} accessibilityRole="tab"
                accessibilityState={{ selected: full === all }} onPress={() => { if (full !== all) { clear(); setShowAll(all); } }}
                style={{ paddingHorizontal: 11, minHeight: 28, justifyContent: 'center',
                  borderRadius: radius.item, backgroundColor: full === all ? colors.card : 'transparent' }}>
                <Text style={{ color: full === all ? colors.text : colors.textSecondary, fontWeight: full === all ? '600' : '400', fontSize: 12 }}>
                  {all ? t('studio.allNodes', { count: topology.allNodes.length }) : t('studio.focus')}
                </Text>
              </Pressable>
            ))}
          </View>
        </View>
      </View>
      {search !== null && (
        <View style={{ position: 'absolute', top: 0, left: 0, right: 0, bottom: 0, zIndex: 4, padding: 10 }}>
          <Pressable onPress={() => setSearch(null)} accessible={false} style={{ position: 'absolute', top: 0, bottom: 0, left: 0, right: 0 }} />
          <View style={{ width: '100%', maxWidth: 348, alignSelf: 'flex-end', maxHeight: '100%', backgroundColor: colors.floatingBg,
            borderRadius: radius.control, borderColor: colors.border, borderWidth: 1, padding: 8, gap: 6 }}>
            <View style={{ flexDirection: 'row', gap: 8, alignItems: 'center', paddingHorizontal: 9, backgroundColor: colors.subtleFill, borderRadius: radius.item,
              borderWidth: 1, borderColor: searchFocused ? colors.accent : colors.border }}>
              <Ionicons name="search-outline" size={16} color={colors.textSecondary} />
              <TextInput testID="studio-find-input" value={search} autoFocus autoCapitalize="none" autoCorrect={false}
                style={{ flex: 1, minWidth: 0, minHeight: 36, fontSize: 14, color: colors.text,
                  ...(Platform.OS === 'web' ? { outlineStyle: 'none' } as object : {}) }}
                onFocus={() => setSearchFocused(true)} onBlur={() => setSearchFocused(false)}
                accessibilityLabel={t('studio.find')} placeholderTextColor={colors.textMuted} placeholder={t('studio.findHint')}
                onChangeText={setSearch} onKeyPress={e => { if (e.nativeEvent.key === 'Escape') setSearch(null); }}
                onSubmitEditing={() => { if (matches.length) focusNode(matches[0].nodeId); }} />
              <Pressable accessibilityLabel={t('studio.closeSearch')} onPress={() => setSearch(null)} accessibilityRole="button" hitSlop={8}>
                <Ionicons name="close" size={18} color={colors.textSecondary} />
              </Pressable>
            </View>
            <ScrollView style={{ flexGrow: 0, flexShrink: 1 }} keyboardShouldPersistTaps="handled">
              {matches.length ? matches.map(n => (
                <Pressable key={n.nodeId} testID={`studio-found-${n.nodeId}`} accessibilityRole="button" onPress={() => focusNode(n.nodeId)}
                  style={({ pressed }) => ({ flexDirection: 'row', alignItems: 'center', minHeight: 42, gap: 10,
                    paddingHorizontal: 9, borderRadius: radius.item, backgroundColor: pressed ? colors.rowHover : 'transparent' })}>
                  <AliasAvatar alias={n.alias} size={26} fixedSize />
                  <Text numberOfLines={1} style={{ flex: 1, fontSize: 13, color: colors.text }}>{n.displayName}</Text>
                  <Text numberOfLines={1} style={{ fontSize: 12, maxWidth: '42%', color: colors.textMuted }}>{n.alias === n.displayName ? n.code : n.alias}</Text>
                </Pressable>
              )) : <Text style={{ padding: 10, fontSize: 13, color: colors.textMuted }}>{t('studio.findEmpty')}</Text>}
            </ScrollView>
          </View>
        </View>
      )}

      {!full ? (
        <>
          <StudioOverview topology={topology} selectedId={effectiveSelectedId} onSelect={onSelectMember} onClear={clear} />
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 14, flexWrap: 'wrap',
            paddingHorizontal: 16, paddingVertical: 11, borderTopWidth: 1, borderTopColor: colors.border, backgroundColor: colors.card }}>
            {[
              { key: 'dispatch', label: t('studio.actionDispatch', { count: topology.activeActions.dispatch }), color: colors.accent },
              { key: 'ack', label: t('studio.actionAck', { count: topology.activeActions.ack }), color: colors.running },
              { key: 'push', label: t('studio.actionPush', { count: topology.activeActions.push_branch }), color: colors.broadcast },
              { key: 'merge', label: t('studio.actionMerge', { count: topology.activeActions.merge }), color: colors.blocked },
            ].map(badge => (
              <View key={badge.key} testID={`studio-action-pill-${badge.key}`} style={{ flexDirection: 'row', alignItems: 'center', gap: 5 }}>
                <View style={{ width: 7, height: 7, borderRadius: radius.pill, backgroundColor: badge.color }} />
                <Text style={{ color: colors.textSecondary, fontSize: 12 }}>{badge.label}</Text>
              </View>
            ))}
            {viewport.width >= 540 ? (
              <Text numberOfLines={1} style={{ color: colors.textMuted, fontSize: 12, flex: 1, textAlign: 'right' }}>
                {t(topology.hasLiveFlow ? 'studio.focusHelp' : 'studio.focusEmpty')}
              </Text>
            ) : null}
          </View>
        </>
      ) : <>
      {/* Scrollable + auto-scaled people-only topology stage */}
      <ScrollView
        style={{ flex: 1 }}
        contentContainerStyle={{ flexGrow: 1 }}
      >
        <ScrollView
          horizontal
          contentContainerStyle={{
            flexGrow: 1,
            alignItems: 'center',
            justifyContent: 'center',
            padding: spacing.sm,
          }}
        >
          <Pressable
            testID="studio-canvas-bg"
            onPress={() => {
              onSelectMember(null);
              onClearCanvasSelection?.();
            }}
            style={{
              width: scaledW,
              height: scaledH,
              overflow: 'hidden',
              position: 'relative',
            }}
          >
            <View
              style={{
                width: topology.canvasWidth,
                height: topology.canvasHeight,
                transform: [{ scale }],
                transformOrigin: 'top left',
                position: 'relative',
              }}
            >
              {/* Layer 1: Dark micro-grid + glassmorphic specialist group boxes */}
              <Svg
                width={topology.canvasWidth}
                height={topology.canvasHeight}
                viewBox={`0 0 ${topology.canvasWidth} ${topology.canvasHeight}`}
                pointerEvents="none"
                style={{ position: 'absolute', top: 0, left: 0 }}
              >
                {verticalLines.map(x => (
                  <Line
                    key={`v-${x}`}
                    x1={x}
                    y1={0}
                    x2={x}
                    y2={topology.canvasHeight}
                    stroke={gridLineColor}
                    strokeWidth={1}
                    strokeOpacity={0.35}
                  />
                ))}
                {horizontalLines.map(y => (
                  <Line
                    key={`h-${y}`}
                    x1={0}
                    y1={y}
                    x2={topology.canvasWidth}
                    y2={y}
                    stroke={gridLineColor}
                    strokeWidth={1}
                    strokeOpacity={0.35}
                  />
                ))}
              </Svg>

              {topology.groups.map(group => {
                const isBoardGroup = Boolean(boardHighlightedGroupId && group.id === boardHighlightedGroupId);
                const groupHasActive = isBoardGroup
                  || (!highlight.selectedNodeId && !boardHighlightedGroupId)
                  || group.nodes.some(n => highlight.activeNodeIds.has(n.nodeId));
                return (
                  <SpecialistGroupBox
                    key={group.id}
                    group={group}
                    dimmed={!groupHasActive}
                    highlighted={isBoardGroup}
                  />
                );
              })}

              {/* Layer 2: Weighted glowing SVG Sankey collaboration links */}
              <Svg
                testID="studio-sankey-svg"
                width={topology.canvasWidth}
                height={topology.canvasHeight}
                viewBox={`0 0 ${topology.canvasWidth} ${topology.canvasHeight}`}
                pointerEvents="none"
                style={{ position: 'absolute', top: 0, left: 0 }}
              >
                {topology.links.map(link => {
                  const isActive = highlight.activeLinkIds.has(link.id);
                  const strokeCol = linkToneToColor(link.tone);
                  const coreOpacity = isActive ? (link.dashed ? 0.55 : 0.92) : highlight.dimOpacity;
                  const glowOpacity = isActive ? (link.dashed ? 0.12 : 0.28) : 0.05;
                  return (
                    <G key={link.id}>
                      {/* Outer glow beam */}
                      <Path
                        d={link.pathD}
                        fill="none"
                        stroke={strokeCol}
                        strokeWidth={link.glowWidth}
                        strokeOpacity={glowOpacity}
                        strokeLinecap="round"
                      />
                      {/* Core weighted Sankey beam */}
                      <Path
                        d={link.pathD}
                        fill="none"
                        stroke={strokeCol}
                        strokeWidth={isActive && highlight.selectedNodeId ? link.strokeWidth + 0.6 : link.strokeWidth}
                        strokeOpacity={coreOpacity}
                        strokeLinecap="round"
                        strokeDasharray={link.dashed ? '6,5' : undefined}
                      />
                      {/* Bright white core pulse bead along live link */}
                      {!link.dashed && isActive ? (
                        <Circle
                          cx={link.midX}
                          cy={link.midY}
                          r={Math.min(4.2, 2.2 + link.strokeWidth * 0.35)}
                          fill={colors.text}
                          fillOpacity={0.95}
                        />
                      ) : null}
                      {/* Directional flow arrowhead */}
                      <Polygon
                        points={link.arrowPoints}
                        fill={strokeCol}
                        fillOpacity={coreOpacity}
                      />
                    </G>
                  );
                })}
              </Svg>

              {/* Layer 3: Left Hub Commander Card */}
              {topology.hub ? (
                <LeftHubCard
                  hub={topology.hub}
                  isSelected={highlight.selectedNodeId === topology.hub.node.nodeId}
                  opacity={highlight.activeNodeIds.has(topology.hub.node.nodeId) ? 1 : highlight.dimOpacity}
                  onPress={() => {
                    const id = topology.hub!.node.nodeId;
                    onSelectMember(selectedMemberId === id ? null : id);
                  }}
                />
              ) : null}

              {/* Layer 4: Digital Employee Avatar Nodes (270° open arc + bottom % pill) */}
              {topology.groups.flatMap(g => g.nodes).map(node => (
                <SpecialistNodeTile
                  key={node.nodeId}
                  node={node}
                  isSelected={highlight.selectedNodeId === node.nodeId}
                  opacity={highlight.activeNodeIds.has(node.nodeId) ? 1 : highlight.dimOpacity}
                  onPress={() => onSelectMember(selectedMemberId === node.nodeId ? null : node.nodeId)}
                />
              ))}
            </View>
          </Pressable>
        </ScrollView>
      </ScrollView>

      {/* Bottom-left zoom & legend bar */}
      <View
        style={{
          flexDirection: 'row',
          alignItems: 'center',
          justifyContent: 'space-between',
          flexWrap: 'wrap',
          gap: spacing.sm,
          paddingHorizontal: spacing.md,
          paddingVertical: 6,
          borderTopWidth: 1,
          borderTopColor: colors.border,
          backgroundColor: mixHex(colors.card, colors.bg, 0.35),
        }}
      >
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
          <Pressable
            testID="studio-zoom-out"
            accessibilityRole="button"
            accessibilityLabel={t('studio.canvasZoomOut')}
            onPress={() => adjustZoom(-0.1)}
            style={({ pressed }) => ({
              width: 24,
              height: 24,
              borderRadius: radius.mark,
              borderWidth: 1,
              borderColor: colors.border,
              backgroundColor: pressed ? colors.rowHover : colors.card,
              alignItems: 'center',
              justifyContent: 'center',
            })}
          >
            <Ionicons name="remove" size={13} color={colors.textSecondary} />
          </Pressable>
          <Pressable
            testID="studio-zoom-reset"
            accessibilityRole="button"
            accessibilityLabel={t('studio.canvasZoomFit')}
            onPress={() => setManualScale(null)}
            style={({ pressed }) => ({
              minWidth: 46,
              height: 24,
              paddingHorizontal: 6,
              borderRadius: radius.mark,
              borderWidth: 1,
              borderColor: colors.border,
              backgroundColor: pressed ? colors.rowHover : colors.card,
              alignItems: 'center',
              justifyContent: 'center',
            })}
          >
            <Text style={{ color: colors.textSecondary, fontSize: 11, fontWeight: '500' }}>{zoomPct}%</Text>
          </Pressable>
          <Pressable
            testID="studio-zoom-in"
            accessibilityRole="button"
            accessibilityLabel={t('studio.canvasZoomIn')}
            onPress={() => adjustZoom(0.1)}
            style={({ pressed }) => ({
              width: 24,
              height: 24,
              borderRadius: radius.mark,
              borderWidth: 1,
              borderColor: colors.border,
              backgroundColor: pressed ? colors.rowHover : colors.card,
              alignItems: 'center',
              justifyContent: 'center',
            })}
          >
            <Ionicons name="add" size={13} color={colors.textSecondary} />
          </Pressable>
          <View
            style={{
              paddingHorizontal: 8,
              paddingVertical: 3,
              borderRadius: radius.pill,
              backgroundColor: colors.card,
              borderWidth: 1,
              borderColor: colors.border,
            }}
          >
            <Text style={{ color: colors.textMuted, fontSize: 10 }}>{t('studio.canvasArcLegend')}</Text>
          </View>
        </View>

        <Text testID="studio-canvas-selection-hint" style={{ color: selectedNode ? colors.accent : colors.textMuted, fontSize: 11 }}>
          {selectedNode
            ? t('studio.canvasSelectedHint', { name: selectedNode.displayName })
            : t('studio.canvasClickHint')}
        </Text>
      </View>
      </>}
    </View>
  );
}
