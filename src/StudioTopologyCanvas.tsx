// Full collaboration map. Geometry and type stay in screen pixels even
// when the network is larger than the available desktop workspace.
import { studioPortrait, studioStage } from './studio-stage';
import { memo, useMemo, useState } from 'react';
import { Pressable, ScrollView, View } from 'react-native';
import Svg, { Circle, G, Line, Path, Polygon } from 'react-native-svg';
import AliasAvatar from './AliasAvatar';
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
import {
  STUDIO_PALETTE,
  pickStudioGroupAccent,
  type StudioGroupAccent,
} from './studio-palette';
import { radius, spacing } from './theme';
import { Text } from './ui-text';

const P = STUDIO_PALETTE;

export interface StudioTopologyCanvasProps {
  topology: StudioTopologyLayout;
  selectedMemberId: string | null;
  boardHighlightedNodeId?: string | null;
  boardHighlightedGroupId?: string | null;
  onSelectMember: (nodeId: string | null) => void;
  onClearCanvasSelection?: () => void;
  orgLabel: string;
}

function toneToColor(tone: StudioArcTone): string {
  switch (tone) {
    case 'running':
      return P.emerald;
    case 'broadcast':
      return P.purple;
    case 'blocked':
      return P.amber;
    case 'fault':
      return P.fault;
    case 'accent':
    default:
      return P.cyan;
  }
}

function linkToneToColor(tone: StudioSankeyLink['tone']): string {
  switch (tone) {
    case 'running':
      return P.emerald;
    case 'blocked':
      return P.amber;
    case 'broadcast':
      return P.purple;
    case 'muted':
      return P.textMuted;
    case 'accent':
    default:
      return P.cyan;
  }
}

/** 270° open-bottom glowing progress arc around a centered digital-employee portrait + bottom-gap % pill. */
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
            {/* Background 270° dark track */}
            <Circle
              cx={geom.center}
              cy={geom.center}
              r={geom.radius}
              fill="none"
              stroke={P.arcTrack}
              strokeWidth={geom.strokeWidth}
              strokeDasharray={geom.trackDashArray}
              strokeLinecap="round"
            />
            {/* Ambient luminous outer glow */}
            {geom.progressLength > 0 ? (
              <Circle
                cx={geom.center}
                cy={geom.center}
                r={geom.radius}
                fill="none"
                stroke={arcColor}
                strokeWidth={geom.strokeWidth + (isSelected ? 5 : 3.5)}
                strokeOpacity={isSelected ? 0.42 : 0.24}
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

        <View style={{ opacity: isFaulted ? 0.42 : 1 }}>
          <AliasAvatar alias={alias} size={geom.innerAvatarSize} fixedSize borderless />
        </View>
      </View>

      {/* Bottom 25% open-gap centered percentage pill */}
      <View
        testID={`${testIDPrefix}-pct`}
        style={{
          position: 'absolute',
          top: geom.pillTop,
          paddingHorizontal: 6,
          paddingVertical: 1,
          borderRadius: radius.pill,
          borderWidth: 1,
          borderColor: P.borderBright,
          backgroundColor: P.arcPillBg,
        }}
      >
        <Text fixedSize style={{ color: arcColor, fontSize: 11, fontWeight: '600', lineHeight: 13 }}>
          {geom.progressPct}%
        </Text>
      </View>
    </View>
  );
});

const HUB_KPI_COLORS = [P.cyan, P.emerald, P.purple, P.amber] as const;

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
  const borderColor = isSelected ? P.cyan : P.amberBorder;
  const compact = hub.width < 165;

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
        borderWidth: 1.5,
        borderColor,
        backgroundColor: P.hubCardBg,
        padding: compact ? 8 : 12,
        alignItems: 'center',
        justifyContent: 'space-between',
        opacity,
      }}
    >
      {/* Top luminous amber-gold accent bar */}
      <View
        pointerEvents="none"
        style={{
          position: 'absolute',
          top: 0,
          left: 20,
          right: 20,
          height: 2,
          borderRadius: radius.pill,
          backgroundColor: borderColor,
          opacity: 0.85,
        }}
      />

      {hub.mergePulse ? (
        <View
          testID="studio-hub-merge-pulse"
          style={{
            position: 'absolute',
            top: 8,
            right: 6,
            maxWidth: hub.width - 12,
            flexDirection: 'row',
            alignItems: 'center',
            gap: 4,
            paddingHorizontal: 6,
            paddingVertical: 2,
            borderRadius: radius.pill,
            backgroundColor: P.amberSoft,
            borderWidth: 1,
            borderColor: P.amberBorder,
          }}
        >
          <View style={{ width: 5, height: 5, borderRadius: radius.pill, backgroundColor: P.amber }} />
          <Text fixedSize numberOfLines={1} style={{ color: P.amber, flexShrink: 1, fontSize: 11, fontWeight: '600' }}>
            {t(hub.hasMergeLedger ? 'studio.hubMergePulse' : 'studio.hubDeliveries', { count: hub.mergeCount })}
          </Text>
        </View>
      ) : null}

      <View style={{ alignItems: 'center', gap: 3, width: '100%', paddingTop: hub.mergePulse ? (compact ? 26 : 21) : 6 }}>
        <StudioOpenArcAvatar
          alias={hub.node.alias}
          size={compact ? 68 : 80}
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
          style={{ color: P.textBright, fontSize: 14, fontWeight: '600', textAlign: 'center', marginTop: 2 }}
        >
          {hub.node.displayName}
        </Text>
        <Text
          fixedSize
          numberOfLines={1}
          style={{ color: P.amber, fontSize: 11, fontWeight: '500', textAlign: 'center' }}
        >
          {hub.roleLine}
        </Text>
      </View>

      {/* Keep KPI pairs readable when the command card is narrow. */}
      <View style={{ width: '100%', flexDirection: compact ? 'column' : 'row', flexWrap: 'wrap', gap: 5 }}>
        {hub.kpis.slice(0, 4).map((kpi, idx) => (
          <View
            key={kpi.key}
            testID={`studio-hub-kpi-${kpi.key}`}
            style={{
              width: compact ? '100%' : '47%',
              flexDirection: compact ? 'row-reverse' : 'column',
              justifyContent: 'space-between',
              paddingVertical: compact ? 4 : 6,
              paddingHorizontal: 5,
              borderRadius: radius.item,
              borderWidth: 1,
              borderColor: P.border,
              backgroundColor: P.hubCellBg,
              alignItems: 'center',
              gap: 1,
            }}
          >
            <Text
              fixedSize
              style={{ color: HUB_KPI_COLORS[idx % HUB_KPI_COLORS.length], fontSize: compact ? 12 : 15, fontWeight: '600' }}
              numberOfLines={1}
            >
              {kpi.value}
            </Text>
            <Text fixedSize style={{ color: P.textSecondary, fontSize: 11, flexShrink: 1 }} numberOfLines={1}>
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
    ? P.fault
    : node.isWorkingLive
      ? P.emerald
      : P.textSecondary;

  const portrait = studioPortrait(node.height);
  const compact = node.height < 108;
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
        borderColor: isSelected ? P.cyan : 'transparent',
        backgroundColor: isSelected ? P.cyanSoft : 'transparent',
        opacity,
      }}
    >
      {!compact && (
        <Text fixedSize numberOfLines={1} style={{ color: P.textMuted, fontSize: 11, lineHeight: 13, marginBottom: 2 }}>
          {node.code}
        </Text>
      )}

      <View style={{ position: 'relative', alignItems: 'center' }}>
        <StudioOpenArcAvatar
          alias={node.alias}
          size={portrait}
          strokeWidth={compact ? 2.5 : 3.5}
          progressPct={node.progressPct}
          tone={node.tone}
          isFaulted={node.isFaulted}
          isSelected={isSelected}
          testIDPrefix={`studio-node-${node.nodeId}`}
        />

        {node.artifactBadge ? (
          <View
            testID={`studio-node-artifact-${node.nodeId}`}
            style={{
              position: 'absolute',
              top: -2,
              right: -Math.max(0, (node.width - portrait) / 2 - 1),
              flexDirection: 'row',
              alignItems: 'center',
              gap: 3,
              paddingHorizontal: 5,
              paddingVertical: 2,
              borderRadius: radius.pill,
              borderWidth: 1,
              borderColor: P.purpleBorder,
              backgroundColor: P.calloutCardBg,
              maxWidth: Math.min(node.width, 68),
            }}
          >
            <Ionicons name={artifactIcon} size={9} color={P.purple} />
            {node.width >= 98 && (
              <Text fixedSize numberOfLines={1} style={{ color: P.text, flexShrink: 1, fontSize: 11, fontWeight: '500' }}>
                {node.artifactBadge.label}
              </Text>
            )}
          </View>
        ) : null}
      </View>

      {/* Line 1: Crisp white employee name */}
      <Text
        fixedSize
        numberOfLines={1}
        style={{
          color: node.isFaulted ? P.textSecondary : P.textBright,
          fontSize: node.width < 76 ? 11 : 12, lineHeight: 14,
          fontWeight: '600',
          marginTop: 1,
          maxWidth: node.width - 4,
          textAlign: 'center',
        }}
      >
        {node.displayName}
      </Text>

      {/* Line 2: Live action / status */}
      <View style={{
        flexDirection: 'row', alignItems: 'center', gap: 3, maxWidth: node.width - 6,
        paddingHorizontal: 1,
      }}>
        {node.isWorkingLive ? (
          <View style={{ width: 5, height: 5, borderRadius: radius.pill, backgroundColor: P.emerald }} />
        ) : node.isFaulted ? (
          <View style={{ width: 5, height: 5, borderRadius: radius.pill, backgroundColor: P.fault }} />
        ) : null}
        <Text fixedSize numberOfLines={1} style={{ color: statusColor, fontSize: 11, lineHeight: 14, flexShrink: 1 }}>
          {statusDisplay}
        </Text>
      </View>
    </Pressable>
  );
});

const SpecialistGroupBox = memo(function SpecialistGroupBox({
  group,
  headingHeight,
  accent,
  dimmed,
  highlighted,
}: {
  group: StudioCanvasGroup;
  headingHeight: number;
  accent: StudioGroupAccent;
  dimmed: boolean;
  highlighted: boolean;
}) {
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
        borderColor: highlighted ? accent.stroke : accent.border,
        backgroundColor: P.groupGlassBg,
        opacity: dimmed ? 0.3 : 1,
      }}
    >
      {/* Subtle luminous top edge highlight */}
      <View
        style={{
          position: 'absolute',
          top: 0,
          left: 16,
          right: 16,
          height: 1.5,
          borderRadius: radius.pill,
          backgroundColor: accent.stroke,
          opacity: highlighted ? 0.9 : 0.45,
        }}
      />
      <View
        style={{
          height: headingHeight,
          paddingHorizontal: group.width < 180 ? 7 : 12,
          flexDirection: 'row',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: 8,
        }}
      >
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6, flex: 1, minWidth: 0 }}>
          <View style={{ width: 3, height: 12, borderRadius: radius.inline, backgroundColor: accent.bar }} />
          <Text fixedSize numberOfLines={1} style={{ color: P.textBright, flexShrink: 1, fontSize: 12, fontWeight: '600' }}>
            {group.name}
          </Text>
        </View>
        <View
          style={{
            flexDirection: 'row',
            alignItems: 'center',
            gap: 4,
            paddingHorizontal: 6,
            paddingVertical: 1,
            borderRadius: radius.pill,
            maxWidth: '45%',
            backgroundColor: P.hubCellBg,
          }}
        >
          <View
            style={{
              width: 5,
              height: 5,
              borderRadius: radius.pill,
              backgroundColor: group.onlineCount > 0 ? P.emerald : P.fault,
            }}
          />
          <Text fixedSize numberOfLines={1} style={{ color: P.textSecondary, flexShrink: 1, fontSize: 11, fontWeight: '500' }}>
            {group.width < 180 ? `${group.onlineCount}/${group.totalCount}` : group.badge}
          </Text>
        </View>
      </View>
    </View>
  );
});

export default function StudioTopologyCanvas({
  topology: source,
  selectedMemberId,
  boardHighlightedNodeId,
  boardHighlightedGroupId,
  onSelectMember,
  onClearCanvasSelection,
}: StudioTopologyCanvasProps) {
  const { t } = useTranslation();
  const [viewport, setViewport] = useState({ width: 0, height: 0 });
  const [manualScale, setManualScale] = useState<number | null>(null);

  const topology = useMemo(() => studioStage(source, Math.max(0, viewport.width - 20),
    Math.max(0, viewport.height - 54)), [source, viewport.width, viewport.height]);
  const effectiveSelectedId = selectedMemberId ?? boardHighlightedNodeId ?? null;
  const highlight = useMemo(
    () => computeStudioHighlight(topology, effectiveSelectedId),
    [topology, effectiveSelectedId],
  );

  const fitScale = useMemo(
    () => computeFitScale(topology.canvasWidth, topology.canvasHeight, viewport.width, viewport.height - 38),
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

  const gridStep = 40;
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
      return Number(Math.max(1, Math.min(1.5, base + delta)).toFixed(2));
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
      style={{ flex: 1, backgroundColor: P.canvasBg, position: 'relative', overflow: 'hidden' }}
    >
      {/* Scrollable + auto-scaled deep-space topology stage (maximizes vertical breathing room) */}
      <ScrollView style={{ flex: 1 }} contentContainerStyle={{ flexGrow: 1 }}>
        <ScrollView
          horizontal
          contentContainerStyle={{
            flexGrow: 1,
            alignItems: 'center',
            justifyContent: 'center',
            paddingHorizontal: spacing.sm,
            paddingTop: 10,
            paddingBottom: 44,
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
              {/* Layer 1: Deep-space tactical micro-grid */}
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
                    stroke={P.gridLine}
                    strokeWidth={1}
                  />
                ))}
                {horizontalLines.map(y => (
                  <Line
                    key={`h-${y}`}
                    x1={0}
                    y1={y}
                    x2={topology.canvasWidth}
                    y2={y}
                    stroke={P.gridLine}
                    strokeWidth={1}
                  />
                ))}
              </Svg>

              {/* Layer 1B: Glassmorphic specialist group boxes with colored luminous borders */}
              {topology.groups.map((group, idx) => {
                const isBoardGroup = Boolean(boardHighlightedGroupId && group.id === boardHighlightedGroupId);
                const groupHasActive = isBoardGroup
                  || (!highlight.selectedNodeId && !boardHighlightedGroupId)
                  || group.nodes.some(n => highlight.activeNodeIds.has(n.nodeId));
                return (
                  <SpecialistGroupBox
                    key={group.id}
                    group={group}
                    headingHeight={topology.headingHeight}
                    accent={pickStudioGroupAccent(idx)}
                    dimmed={!groupHasActive}
                    highlighted={isBoardGroup}
                  />
                );
              })}

              {/* Weighted handoffs routed through free lanes between people and labels. */}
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
                  const coreOpacity = isActive ? (link.dashed ? 0.46 : 0.86) : highlight.dimOpacity;
                  const glowOpacity = isActive ? (link.dashed ? 0.04 : 0.10) : 0.04;
                  return (
                    <G key={link.id}>
                      {/* Ambient outer glow beam */}
                      <Path
                        d={link.pathD}
                        fill="none"
                        stroke={strokeCol}
                        strokeWidth={Math.min(8, link.glowWidth)}
                        strokeOpacity={glowOpacity}
                        strokeLinecap="round"
                      />
                      <Path
                        testID={`studio-edge-${link.id}`}
                        d={link.pathD}
                        fill="none"
                        stroke={strokeCol}
                        strokeWidth={Math.min(3.5, link.strokeWidth * 0.62) + (isActive && highlight.selectedNodeId ? 0.6 : 0)}
                        strokeOpacity={coreOpacity}
                        strokeLinecap="round"
                        strokeDasharray={link.dashed ? '6,5' : undefined}
                      />
                      {/* Bright glowing flow core bead */}
                      {!link.dashed && isActive ? (
                        <G>
                          <Circle
                            cx={link.midX}
                            cy={link.midY}
                            r={4}
                            fill={strokeCol}
                            fillOpacity={0.35}
                          />
                          <Circle
                            cx={link.midX}
                            cy={link.midY}
                            r={1.8}
                            fill={P.textBright}
                            fillOpacity={0.98}
                          />
                        </G>
                      ) : null}
                      <Polygon
                        points={link.arrowPoints}
                        fill={strokeCol}
                        fillOpacity={coreOpacity}
                      />
                    </G>
                  );
                })}
              </Svg>

              {/* Layer 2B: Floating dark glass live event / deliverable callout cards on active links */}
              {topology.callouts.map(({ link, x, y, width, height }) => {
                const isActive = highlight.activeLinkIds.has(link.id);
                const accentCol = linkToneToColor(link.tone);
                const nameOf = (id: string) => topology.allNodes.find(n => n.nodeId === id)?.displayName ?? id;
                const fromName = nameOf(link.fromNodeId), toName = nameOf(link.toNodeId);
                const label = fromName + ' → ' + toName;
                return (
                  <Pressable
                    key={`callout-${link.id}`}
                    testID={`studio-link-callout-${link.id}`}
                    accessibilityRole="button"
                    accessibilityLabel={label + ' · ' + link.label}
                    onPress={e => {
                      e?.stopPropagation?.();
                      onSelectMember(link.toNodeId);
                    }}
                    style={({ pressed }) => ({
                      position: 'absolute',
                      left: x, top: y, width, height,
                      paddingHorizontal: 6,
                      paddingVertical: 7,
                      borderRadius: radius.item,
                      borderWidth: 1,
                      borderColor: P.borderBright,
                      backgroundColor: pressed ? P.cardHoverBg : P.calloutCardBg,
                      opacity: isActive ? 0.96 : highlight.dimOpacity,
                      gap: 3,
                    })}
                  >
                    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 5 }}>
                      <Text fixedSize numberOfLines={1} style={{ color: accentCol, flexShrink: 1, fontSize: 11 }}>{fromName}</Text>
                      <Ionicons name="arrow-forward" size={11} color={accentCol} />
                      <Text fixedSize numberOfLines={1} style={{ color: accentCol, flexShrink: 1, fontSize: 11 }}>{toName}</Text>
                    </View>
                    <Text fixedSize numberOfLines={1} style={{ color: P.text, fontSize: 11, fontWeight: '500' }}>
                      {link.label}
                    </Text>
                  </Pressable>
                );
              })}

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

              {/* Layer 4: Digital employee avatar nodes inside specialist groups */}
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

      {/* Floating bottom-left zoom controls & 270° arc legend */}
      <View
        style={{
          position: 'absolute',
          left: 12,
          bottom: 10,
          flexDirection: 'row',
          alignItems: 'center',
          gap: 6,
          paddingHorizontal: 9,
          paddingVertical: 4,
          borderRadius: radius.pill,
          borderWidth: 1,
          borderColor: P.borderBright,
          backgroundColor: P.floatingPillBg,
        }}
      >
        <Pressable
          testID="studio-zoom-out"
          accessibilityRole="button"
          accessibilityLabel={t('studio.canvasZoomOut')}
          disabled={scale <= 1}
          onPress={() => adjustZoom(-0.1)}
          style={{ paddingHorizontal: 4 }}
        >
          <Ionicons name="remove-outline" size={14} color={scale <= 1 ? P.borderBright : P.textSecondary} />
        </Pressable>
        <Pressable
          testID="studio-zoom-fit"
          accessibilityRole="button"
          accessibilityLabel={t('studio.canvasZoomFit')}
          onPress={() => setManualScale(null)}
        >
          <Text fixedSize style={{ color: P.text, fontSize: 11, fontWeight: '600' }}>
            {zoomPct}%
          </Text>
        </Pressable>
        <Pressable
          testID="studio-zoom-in"
          accessibilityRole="button"
          accessibilityLabel={t('studio.canvasZoomIn')}
          disabled={scale >= 1.5}
          onPress={() => adjustZoom(0.1)}
          style={{ paddingHorizontal: 4 }}
        >
          <Ionicons name="add-outline" size={14} color={P.textSecondary} />
        </Pressable>
        {viewport.width >= 600 && (
          <Text fixedSize style={{ color: P.textSecondary, fontSize: 11, paddingLeft: 4 }}>
            {t('studio.canvasArcLegend')}
          </Text>
        )}
      </View>

      {/* Floating bottom-right telemetry / selection hint pill */}
      <View
        style={{
          position: 'absolute',
          right: 12,
          bottom: 10,
          flexDirection: 'row',
          alignItems: 'center',
          gap: 6,
          paddingHorizontal: 10,
          paddingVertical: 4,
          borderRadius: radius.pill,
          borderWidth: 1,
          borderColor: selectedNode ? P.cyanBorder : P.border,
          backgroundColor: P.floatingPillBg,
          maxWidth: '44%',
        }}
      >
        <View style={{ width: 6, height: 6, borderRadius: radius.pill, backgroundColor: selectedNode ? P.cyan : P.emerald }} />
        <Text fixedSize numberOfLines={1} style={{ color: selectedNode ? P.cyan : P.textSecondary, fontSize: 11 }}>
          {selectedNode
            ? t('studio.canvasSelectedHint', { name: selectedNode.displayName })
            : t('studio.canvasClickHint')}
        </Text>
      </View>
    </View>
  );
}
