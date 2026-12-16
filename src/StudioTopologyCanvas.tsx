// #6330 + #6349 (parent #6289) — Upper "people-only" deep-space tactical topology canvas.
// Locked to STUDIO_PALETTE regardless of App light/dark theme:
//  - Deep navy-black micro-grid canvas (#070C17)
//  - Amber-gold glowing Left Hub Commander Card (82px portrait + 270° arc + 2x2 KPI tiles)
//  - Semi-transparent glassmorphic specialist group boxes with per-group glowing colored borders
//  - Circular digital employee portraits + 270° glowing progress arcs + centered bottom % pill
//  - Obstacle-avoiding glowing cubic-Bezier Sankey links (0 non-target collisions) + pulse beads
//  - Scale-compensated typography guaranteeing effective font size >= 11px at minimum fit scale
//  - Click-avatar highlight (selected + direct neighbors 100%, unrelated dimmed to 25%; click blank to restore)
import { memo, useMemo, useState } from 'react';
import { Pressable, ScrollView, View } from 'react-native';
import Svg, { Circle, G, Line, Path, Polygon } from 'react-native-svg';
import AliasAvatar from './AliasAvatar';
import { Ionicons } from './icons';
import { useTranslation } from './i18n-react';
import './i18n-studio';
import {
  computeEffectiveFontSize,
  computeFitScale,
  computeOpenArc270,
  computeStudioHighlight,
  countCurveObstacleCollisions,
  type StudioArcTone,
  type StudioCanvasGroup,
  type StudioCanvasHub,
  type StudioCanvasNode,
  type StudioObstacleBox,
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
  scale = 1,
  testIDPrefix,
}: {
  alias: string;
  size: number;
  strokeWidth: number;
  progressPct: number;
  tone: StudioArcTone;
  isFaulted: boolean;
  isSelected: boolean;
  scale?: number;
  testIDPrefix: string;
}) {
  const geom = useMemo(
    () => computeOpenArc270(size, strokeWidth, progressPct),
    [size, strokeWidth, progressPct],
  );
  const arcColor = toneToColor(tone);
  const pctFont = computeEffectiveFontSize(11, scale);
  const pillExtraH = Math.max(10, pctFont + 2);

  return (
    <View style={{ width: geom.size, height: geom.size + pillExtraH, alignItems: 'center', justifyContent: 'flex-start' }}>
      <View style={{ width: geom.size, height: geom.size, alignItems: 'center', justifyContent: 'center' }}>
        <Svg
          width={geom.size}
          height={geom.size}
          viewBox={`0 0 ${geom.size} ${geom.size}`}
          style={{ position: 'absolute', top: 0, left: 0 }}
        >
          <G rotation={geom.rotationDeg} origin={`${geom.center}, ${geom.center}`}>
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

      {/* Bottom 25% open-gap centered percentage pill (effective font >= 11px) */}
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
          backgroundColor: P.arcPillBg,
        }}
      >
        <Text fixedSize style={{ color: arcColor, fontSize: pctFont, fontWeight: '600', lineHeight: pctFont + 3 }}>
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
  scale,
  onPress,
}: {
  hub: StudioCanvasHub;
  isSelected: boolean;
  opacity: number;
  scale: number;
  onPress: () => void;
}) {
  const { t } = useTranslation();
  const borderColor = isSelected ? P.cyan : P.amber;
  const nameFont = computeEffectiveFontSize(14, scale);
  const roleFont = computeEffectiveFontSize(11, scale);
  const kpiValFont = computeEffectiveFontSize(15, scale);
  const kpiLabelFont = computeEffectiveFontSize(11, scale);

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
        padding: 12,
        alignItems: 'center',
        justifyContent: 'space-between',
        opacity,
      }}
    >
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
            right: 8,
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
          <Text fixedSize style={{ color: P.amber, fontSize: roleFont, fontWeight: '600' }}>
            {t('studio.hubMergePulse', { count: hub.mergeCount })}
          </Text>
        </View>
      ) : null}

      <View style={{ alignItems: 'center', gap: 3, width: '100%', paddingTop: hub.mergePulse ? 18 : 6 }}>
        <StudioOpenArcAvatar
          alias={hub.node.alias}
          size={82}
          strokeWidth={5}
          progressPct={hub.node.progressPct}
          tone={hub.node.tone}
          isFaulted={hub.node.isFaulted}
          isSelected={isSelected}
          scale={scale}
          testIDPrefix="studio-hub-arc"
        />
        <Text
          fixedSize
          numberOfLines={1}
          style={{ color: P.textBright, fontSize: nameFont, fontWeight: '600', textAlign: 'center', marginTop: 2 }}
        >
          {hub.node.displayName}
        </Text>
        <Text
          fixedSize
          numberOfLines={1}
          style={{ color: P.amber, fontSize: roleFont, fontWeight: '500', textAlign: 'center' }}
        >
          {hub.roleLine}
        </Text>
      </View>

      <View style={{ width: '100%', flexDirection: 'row', flexWrap: 'wrap', gap: 6 }}>
        {hub.kpis.slice(0, 4).map((kpi, idx) => (
          <View
            key={kpi.key}
            testID={`studio-hub-kpi-${kpi.key}`}
            style={{
              width: '47%',
              paddingVertical: 6,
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
              style={{ color: HUB_KPI_COLORS[idx % HUB_KPI_COLORS.length], fontSize: kpiValFont, fontWeight: '600' }}
              numberOfLines={1}
            >
              {kpi.value}
            </Text>
            <Text fixedSize style={{ color: P.textSecondary, fontSize: kpiLabelFont }} numberOfLines={1}>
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
  scale,
  onPress,
}: {
  node: StudioCanvasNode;
  isSelected: boolean;
  opacity: number;
  scale: number;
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

  const artifactIcon = node.artifactBadge?.kind === 'pr'
    ? 'git-pull-request-outline'
    : node.artifactBadge?.kind === 'doc'
      ? 'document-text-outline'
      : node.artifactBadge?.kind === 'file'
        ? 'cube-outline'
        : 'git-branch-outline';

  const codeFont = computeEffectiveFontSize(11, scale);
  const nameFont = computeEffectiveFontSize(12, scale);
  const statusFont = computeEffectiveFontSize(11, scale);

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
        paddingTop: 1,
        borderRadius: radius.item,
        borderWidth: isSelected ? 1 : 0,
        borderColor: isSelected ? P.cyan : 'transparent',
        backgroundColor: isSelected ? P.cyanSoft : 'transparent',
        opacity,
      }}
    >
      <Text fixedSize numberOfLines={1} style={{ color: P.textMuted, fontSize: codeFont, fontWeight: '500', marginBottom: 1 }}>
        {node.code}
      </Text>

      <View style={{ position: 'relative', alignItems: 'center' }}>
        <StudioOpenArcAvatar
          alias={node.alias}
          size={62}
          strokeWidth={4}
          progressPct={node.progressPct}
          tone={node.tone}
          isFaulted={node.isFaulted}
          isSelected={isSelected}
          scale={scale}
          testIDPrefix={`studio-node-${node.nodeId}`}
        />

        {node.artifactBadge ? (
          <View
            testID={`studio-node-artifact-${node.nodeId}`}
            style={{
              position: 'absolute',
              top: -2,
              right: -30,
              flexDirection: 'row',
              alignItems: 'center',
              gap: 3,
              paddingHorizontal: 5,
              paddingVertical: 2,
              borderRadius: radius.pill,
              borderWidth: 1,
              borderColor: P.purpleBorder,
              backgroundColor: P.calloutCardBg,
              maxWidth: 74,
            }}
          >
            <Ionicons name={artifactIcon} size={10} color={P.purple} />
            <Text fixedSize numberOfLines={1} style={{ color: P.text, fontSize: codeFont, fontWeight: '500' }}>
              {node.artifactBadge.label}
            </Text>
          </View>
        ) : null}
      </View>

      <Text
        fixedSize
        numberOfLines={1}
        style={{
          color: node.isFaulted ? P.textMuted : P.textBright,
          fontSize: nameFont,
          lineHeight: nameFont + 6,
          fontWeight: '600',
          marginTop: 3,
          maxWidth: node.width - 4,
          textAlign: 'center',
        }}
      >
        {node.displayName}
      </Text>

      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 3, maxWidth: node.width - 4 }}>
        {node.isWorkingLive ? (
          <View style={{ width: 5, height: 5, borderRadius: radius.pill, backgroundColor: P.emerald }} />
        ) : node.isFaulted ? (
          <View style={{ width: 5, height: 5, borderRadius: radius.pill, backgroundColor: P.fault }} />
        ) : null}
        <Text fixedSize numberOfLines={1} style={{ color: statusColor, fontSize: statusFont, lineHeight: statusFont + 5 }}>
          {statusDisplay}
        </Text>
      </View>
    </Pressable>
  );
});

const SpecialistGroupBox = memo(function SpecialistGroupBox({
  group,
  accent,
  dimmed,
  highlighted,
  scale,
}: {
  group: StudioCanvasGroup;
  accent: StudioGroupAccent;
  dimmed: boolean;
  highlighted: boolean;
  scale: number;
}) {
  const titleFont = computeEffectiveFontSize(13, scale);
  const badgeFont = computeEffectiveFontSize(11, scale);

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
          height: 36,
          paddingHorizontal: 12,
          flexDirection: 'row',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: 8,
        }}
      >
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6, flex: 1, minWidth: 0 }}>
          <View style={{ width: 3, height: 13, borderRadius: radius.inline, backgroundColor: accent.bar }} />
          <Text fixedSize numberOfLines={1} style={{ color: P.textBright, fontSize: titleFont, fontWeight: '600' }}>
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
            backgroundColor: accent.pillBg,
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
          <Text fixedSize style={{ color: P.textSecondary, fontSize: badgeFont, fontWeight: '500' }}>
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
}: StudioTopologyCanvasProps) {
  const { t } = useTranslation();
  const [viewport, setViewport] = useState({ width: 0, height: 0 });
  const [manualScale, setManualScale] = useState<number | null>(null);

  const effectiveSelectedId = selectedMemberId ?? boardHighlightedNodeId ?? null;
  const highlight = useMemo(
    () => computeStudioHighlight(topology, effectiveSelectedId),
    [topology, effectiveSelectedId],
  );

  const fitScale = useMemo(
    () => computeFitScale(topology.canvasWidth, topology.canvasHeight, viewport.width, viewport.height),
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

  // Place up to 2 floating live deliverable callouts ONLY in verified collision-free gaps
  // (never overlapping any group box, hub card, or unrelated live curve).
  const linkCallouts = useMemo(() => {
    const out: StudioSankeyLink[] = [];
    const calloutW = 192;
    const calloutH = 48;
    const overlapsBox = (x: number, y: number, box: { x: number; y: number; width: number; height: number }) =>
      x < box.x + box.width + 6
      && x + calloutW > box.x - 6
      && y < box.y + box.height + 6
      && y + calloutH > box.y - 6;

    for (const link of topology.links) {
      if (!link.label || link.dashed) continue;
      const cx = Math.max(12, Math.min(topology.canvasWidth - calloutW - 12, Math.round(link.midX - calloutW / 2)));
      const cy = Math.max(8, Math.min(topology.canvasHeight - calloutH - 8, Math.round(link.midY - calloutH / 2)));
      if (topology.hub && overlapsBox(cx, cy, topology.hub)) continue;
      if (topology.groups.some(g => overlapsBox(cx, cy, g))) continue;
      const calloutBox: StudioObstacleBox = { id: `callout-${link.id}`, x: cx, y: cy, width: calloutW, height: calloutH };
      const hitsOtherCurve = topology.links.some(other =>
        other.id !== link.id && countCurveObstacleCollisions(other.pathD, [calloutBox]) > 0,
      );
      if (hitsOtherCurve) continue;
      const tooClose = out.some(prev => Math.hypot(prev.midX - link.midX, prev.midY - link.midY) < 210);
      if (tooClose) continue;
      out.push(link);
      if (out.length >= 2) break;
    }
    return out;
  }, [topology.links, topology.groups, topology.hub, topology.canvasWidth, topology.canvasHeight]);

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
      return Number(Math.max(0.55, Math.min(1.4, base + delta)).toFixed(2));
    });
  };

  const calloutFont = computeEffectiveFontSize(11, scale);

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
                    accent={pickStudioGroupAccent(idx)}
                    dimmed={!groupHasActive}
                    highlighted={isBoardGroup}
                    scale={scale}
                  />
                );
              })}

              {/* Layer 2: Obstacle-avoiding glowing SVG cubic-Bezier Sankey collaboration links */}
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
                  const coreOpacity = isActive ? (link.dashed ? 0.55 : 0.94) : highlight.dimOpacity;
                  const glowOpacity = isActive ? (link.dashed ? 0.1 : 0.28) : 0.04;
                  return (
                    <G key={link.id}>
                      <Path
                        d={link.pathD}
                        fill="none"
                        stroke={strokeCol}
                        strokeWidth={link.glowWidth + 2}
                        strokeOpacity={glowOpacity}
                        strokeLinecap="round"
                      />
                      <Path
                        d={link.pathD}
                        fill="none"
                        stroke={strokeCol}
                        strokeWidth={isActive && highlight.selectedNodeId ? link.strokeWidth + 0.8 : link.strokeWidth}
                        strokeOpacity={coreOpacity}
                        strokeLinecap="round"
                        strokeDasharray={link.dashed ? '6,5' : undefined}
                      />
                      {!link.dashed && isActive ? (
                        <G>
                          <Circle
                            cx={link.midX}
                            cy={link.midY}
                            r={Math.min(7, 4 + link.strokeWidth * 0.45)}
                            fill={strokeCol}
                            fillOpacity={0.35}
                          />
                          <Circle
                            cx={link.midX}
                            cy={link.midY}
                            r={Math.min(3.8, 2.2 + link.strokeWidth * 0.25)}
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

              {/* Layer 2B: Floating dark glass live deliverable callout cards (strictly collision-free) */}
              {linkCallouts.map(link => {
                const isActive = highlight.activeLinkIds.has(link.id);
                const accentCol = linkToneToColor(link.tone);
                return (
                  <View
                    key={`callout-${link.id}`}
                    testID={`studio-link-callout-${link.id}`}
                    pointerEvents="none"
                    style={{
                      position: 'absolute',
                      left: Math.max(12, Math.min(topology.canvasWidth - 204, Math.round(link.midX - 96))),
                      top: Math.max(8, Math.min(topology.canvasHeight - 56, Math.round(link.midY - 24))),
                      width: 192,
                      paddingHorizontal: 9,
                      paddingVertical: 6,
                      borderRadius: radius.item,
                      borderWidth: 1,
                      borderColor: accentCol,
                      backgroundColor: P.calloutCardBg,
                      opacity: isActive ? 0.96 : highlight.dimOpacity,
                      gap: 2,
                    }}
                  >
                    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 5 }}>
                      <View style={{ width: 5, height: 5, borderRadius: radius.pill, backgroundColor: accentCol }} />
                      <Text fixedSize numberOfLines={1} style={{ color: accentCol, fontSize: calloutFont, fontWeight: '600' }}>
                        {link.action.toUpperCase()}
                      </Text>
                    </View>
                    <Text fixedSize numberOfLines={1} style={{ color: P.text, fontSize: calloutFont, fontWeight: '500' }}>
                      {link.label}
                    </Text>
                  </View>
                );
              })}

              {/* Layer 3: Left Hub Commander Card */}
              {topology.hub ? (
                <LeftHubCard
                  hub={topology.hub}
                  isSelected={highlight.selectedNodeId === topology.hub.node.nodeId}
                  opacity={highlight.activeNodeIds.has(topology.hub.node.nodeId) ? 1 : highlight.dimOpacity}
                  scale={scale}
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
                  scale={scale}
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
          onPress={() => adjustZoom(-0.1)}
          style={{ paddingHorizontal: 4 }}
        >
          <Ionicons name="remove-outline" size={14} color={P.textSecondary} />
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
          onPress={() => adjustZoom(0.1)}
          style={{ paddingHorizontal: 4 }}
        >
          <Ionicons name="add-outline" size={14} color={P.textSecondary} />
        </Pressable>
        <View style={{ width: 1, height: 12, backgroundColor: P.borderBright, marginHorizontal: 2 }} />
        <Text fixedSize style={{ color: P.textSecondary, fontSize: 11 }}>
          {t('studio.canvasArcLegend')}
        </Text>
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
