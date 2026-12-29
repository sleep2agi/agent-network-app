// #6349 (parent #6289) — Team collaboration topology.
// 1:1 aligned with spec1_mes_dropdown.html / spec2_anet_org.html:
//   - Day and night backdrop with fine micro-dot & line grid
//   - 62px outer progress arc and the same 46px employee portrait as chat
//   - Left glowing amber Commander Card -> Middle colored glassmorphic Specialist Group boxes -> Right QA/Delivery
//   - Silky glowing cubic Bézier handoff curves with ambient glow + bright flow beads + refined chevrons
//   - Floating `edge-toast` callouts (left semantic bar) & `mini-win` deliverable preview window (macOS 3-dot bar)
import { useStudioPalette } from './studio-appearance';
import { formatRuntimeBrandLabel } from './runtime-brand';
import type { StudioPalette } from './studio-palette';
import { StudioTransferLights } from './StudioTransferLights';
import { shouldSeparateCanvasCallAction } from './studio-layout';
import { studioMapNames, studioRoleLines } from './studio-team-navigation';
import { studioPortrait, studioStage } from './studio-stage';
import { createElement, memo, useId, useMemo, useState } from 'react';
import { Platform, Pressable, ScrollView, View } from 'react-native';
import type { OrgLiveFlowEvent } from './org-live-flow';
import type {
  StudioExternalAdapterStatus,
  StudioExternalPageRef,
  StudioExternalSnapshot,
  StudioRequirementItem,
} from './studio-model';
import {
  resolveStudioCorridorArtifacts,
  type StudioCorridorArtifact,
} from './studio-hud-board-model';
import { useStudioZoom } from './use-studio-zoom';
import { useStudioFrame } from './use-studio-frame';
import Svg, {
  Circle,
  Defs,
  G,
  Line,
  LinearGradient,
  Path,
  Pattern,
  Polygon,
  RadialGradient,
  Rect,
  Stop,
} from 'react-native-svg';
import { StudioPortrait } from './StudioPersonMark';
import { Ionicons } from './icons';
import { useTranslation } from './i18n-react';
import { studioStreamLabel } from './i18n-studio';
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
  pickStudioGroupAccent,
  type StudioGroupAccent,
} from './studio-palette';
import { radius, spacing } from './theme';
import { Text } from './ui-text';


export type StudioCanvasPreviewArtifact = StudioCorridorArtifact;

const StudioMiniScreenThumb = memo(function StudioMiniScreenThumb({
  page,
  safeUrl,
  title,
  height,
}: {
  page: StudioExternalPageRef;
  safeUrl: string;
  title: string;
  height: number;
}) {
  const P = useStudioPalette();
  const frame = useStudioFrame(page, safeUrl, true);
  if (Platform.OS !== 'web' || !frame.source) {
    return (
      <View
        style={{
          width: 76,
          height,
          borderRadius: radius.mark,
          borderWidth: 1,
          borderColor: P.border,
          backgroundColor: P.insetBg,
          alignItems: 'center',
          justifyContent: 'center',
          flexShrink: 0,
        }}
      >
        <Ionicons name="tv-outline" size={14} color={P.cyan} />
      </View>
    );
  }
  return (
    <View
      pointerEvents="none"
      style={{
        width: 76,
        height,
        borderRadius: radius.mark,
        overflow: 'hidden',
        borderWidth: 1,
        borderColor: P.borderBright,
        backgroundColor: P.shellBg,
        flexShrink: 0,
      }}
    >
      {createElement('iframe', {
        key: frame.key,
        title,
        ...frame.source,
        sandbox: 'allow-scripts',
        referrerPolicy: 'no-referrer',
        onLoad: frame.onLoad,
        onError: frame.onError,
        style: {
          width: 380,
          height: 220,
          border: 'none',
          transform: 'scale(0.2)',
          transformOrigin: 'top left',
          pointerEvents: 'none',
          backgroundColor: P.canvasBg,
        },
      })}
    </View>
  );
});

export interface StudioTopologyCanvasProps {
  topology: StudioTopologyLayout;
  selectedMemberId: string | null;
  boardHighlightedNodeId?: string | null;
  boardHighlightedGroupId?: string | null;
  onSelectMember: (nodeId: string | null) => void;
  onClearCanvasSelection?: () => void;
  onOpenScreenPreview?: (pageId: string) => void;
  liveFlowEvents?: readonly OrgLiveFlowEvent[];
  requirements?: readonly StudioRequirementItem[];
  externalSnapshot?: StudioExternalSnapshot | null;
  externalStatus?: StudioExternalAdapterStatus;
  orgLabel: string;
  groupTargets?: ReadonlyMap<string, string>;
  onEnterGroup?: (id: string) => void;
  canCallNode?: (nodeId: string) => boolean;
  activeCallNodeId?: string | null;
  onCallNode?: (nodeId: string) => void;
  /** #6855: Hide mini canvas card call buttons on dense touch/compact viewports so taps select cleanly. */
  separateCanvasCall?: boolean;
}

/** Deterministic pixel-width estimate (CJK ~ 1.04em, Latin/digits ~ 0.62em) so we drop secondary
 *  metadata before ellipsis truncation ever occurs — without shrinking font sizes. */
function estTextWidth(text: string, fontSize: number): number {
  let w = 0;
  for (const ch of text) {
    w += ch.charCodeAt(0) > 0xff ? fontSize * 1.04 : fontSize * 0.62;
  }
  return Math.ceil(w);
}

function toneToColor(tone: StudioArcTone, P: StudioPalette): string {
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

function toneToGradientPair(tone: StudioArcTone, P: StudioPalette): [string, string] {
  switch (tone) {
    case 'running':
      return [P.emeraldStrong, P.emerald];
    case 'broadcast':
      return [P.purpleStrong, P.purple];
    case 'blocked':
      return [P.amberStrong, P.amber];
    case 'fault':
      return [P.fault, P.textSecondary];
    case 'accent':
    default:
      return [P.cyanStrong, P.blue];
  }
}

function linkToneToColor(tone: StudioSankeyLink['tone'], P: StudioPalette): string {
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

/** Keep the progress arc and the independently selected employee portrait. */
export const StudioOpenArcAvatar = memo(function StudioOpenArcAvatar({
  alias,
  avatarUrl,
  size,
  strokeWidth,
  progressPct,
  progressMeasured,
  tone,
  isFaulted,
  isSelected,
  testIDPrefix,
}: {
  alias: string;
  avatarUrl?: string | null;
  size: number;
  strokeWidth: number;
  progressPct: number;
  progressMeasured?: boolean;
  tone: StudioArcTone;
  isFaulted: boolean;
  isSelected: boolean;
  testIDPrefix: string;
}) {
  const P = useStudioPalette();
  const gradId = useId().replace(/[^a-zA-Z0-9]/g, '') + 'arc';
  const geom = useMemo(
    () => computeOpenArc270(size, Math.min(strokeWidth, 1.8), progressPct),
    [size, strokeWidth, progressPct],
  );
  const arcColor = toneToColor(tone, P);
  const [gradStart, gradEnd] = toneToGradientPair(tone, P);
  // 46px inner portrait on 62px ring, scaled cleanly for smaller/larger rings
  const innerSize = Math.max(20, Math.min(geom.innerAvatarSize, Math.round(size * 0.742)));

  return (
    <View style={{ width: geom.size, height: geom.size + 8, alignItems: 'center', justifyContent: 'flex-start' }}>
      <View style={{ width: geom.size, height: geom.size, alignItems: 'center', justifyContent: 'center' }}>
        {/* Unknown progress should never look like a completed task. */}
        {progressMeasured && <Svg
          width={geom.size}
          height={geom.size}
          viewBox={`0 0 ${geom.size} ${geom.size}`}
          style={{ position: 'absolute', top: 0, left: 0 }}
        >
          <Defs>
            <LinearGradient id={gradId} x1="0%" y1="0%" x2="100%" y2="100%">
              <Stop offset="0%" stopColor={gradStart} />
              <Stop offset="100%" stopColor={gradEnd} />
            </LinearGradient>
          </Defs>
          <G rotation={geom.rotationDeg} origin={`${geom.center}, ${geom.center}`}>
            {/* Background 270° subtle dark track */}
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
            {isSelected && geom.progressLength > 0 ? (
              <Circle
                cx={geom.center}
                cy={geom.center}
                r={geom.radius}
                fill="none"
                stroke={arcColor}
                strokeWidth={geom.strokeWidth + 3}
                strokeOpacity={0.16}
                strokeDasharray={geom.progressDashArray}
                strokeLinecap="round"
              />
            ) : null}
            {/* Crisp foreground 270° gradient progress arc */}
            {geom.progressLength > 0 ? (
              <Circle
                cx={geom.center}
                cy={geom.center}
                r={geom.radius}
                fill="none"
                stroke={`url(#${gradId})`}
                strokeWidth={geom.strokeWidth}
                strokeDasharray={geom.progressDashArray}
                strokeLinecap="round"
              />
            ) : null}
          </G>
        </Svg>}

        <View style={{ opacity: isFaulted ? .42 : 1 }}>
          <StudioPortrait alias={alias} avatarUrl={avatarUrl} size={innerSize - 4} />
        </View>
      </View>

      {/* Bottom 25% open-gap centered deep-dark percentage pill (#0A0F1C) */}
      {progressMeasured && (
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
        <Text fixedSize style={{ color: arcColor, fontSize: 11, fontWeight: '600', lineHeight: 13, fontVariant: ['tabular-nums'] }}>
          {geom.progressPct}%
        </Text>
      </View>
      )}
    </View>
  );
});


const LeftHubCard = memo(function LeftHubCard({
  hub,
  isSelected,
  opacity,
  onPress,
  canCall,
  isCallActive,
  onCall,
}: {
  hub: StudioCanvasHub;
  isSelected: boolean;
  opacity: number;
  onPress: () => void;
  canCall?: boolean;
  isCallActive?: boolean;
  onCall?: () => void;
}) {
  const P = useStudioPalette();
  const HUB_KPI_COLORS = [P.cyan, P.emerald, P.purple, P.amber] as const;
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
        ...(Platform.OS === 'web'
          ? ({
            boxShadow: isSelected
              ? '0 0 16px rgba(34, 170, 238, 0.16)'
              : '0 3px 12px rgba(8, 23, 43, 0.08)',
          } as any)
          : null),
      }}
    >
      {/* Top luminous amber-gold accent bar */}
      <View
        pointerEvents="none"
        style={{
          position: 'absolute',
          top: 0,
          left: 18,
          right: 18,
          height: 2,
          borderRadius: radius.pill,
          backgroundColor: isSelected ? P.cyan : P.amber,
          opacity: 0.92,
        }}
      />

      {canCall && onCall ? (
        <Pressable
          testID={`studio-node-call-${hub.node.nodeId}`}
          accessibilityRole="button"
          accessibilityLabel={t('studio.call.callNode', { name: hub.node.displayName })}
          accessibilityState={{ selected: Boolean(isCallActive) }}
          hitSlop={4}
          onPress={e => {
            e?.stopPropagation?.();
            onCall();
          }}
          style={({ pressed, hovered }: any) => ({
            position: 'absolute',
            top: 8,
            left: 8,
            width: 24,
            height: 24,
            borderRadius: radius.pill,
            alignItems: 'center',
            justifyContent: 'center',
            borderWidth: 1,
            borderColor: isCallActive ? P.emeraldBorder : P.cyanBorder,
            backgroundColor: pressed || hovered ? P.cardHoverBg : isCallActive ? P.emeraldSoft : P.cyanSoft,
            zIndex: 5,
          })}
        >
          <Ionicons name={isCallActive ? 'call' : 'call-outline'} size={12} color={isCallActive ? P.emerald : P.cyan} />
        </Pressable>
      ) : null}

      {hub.mergePulse ? (
        <View
          testID="studio-hub-merge-pulse"
          style={{
            position: 'absolute',
            top: 8,
            right: 7,
            maxWidth: hub.width - 14,
            flexDirection: 'row',
            alignItems: 'center',
            gap: 4,
            paddingHorizontal: 7,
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

      <View style={{ alignItems: 'center', gap: 3, width: '100%', paddingTop: hub.mergePulse ? (compact ? 26 : 22) : 6 }}>
        <StudioOpenArcAvatar
          alias={hub.node.member.alias}
          avatarUrl={hub.node.member.avatarUrl}
          size={compact ? 66 : 78}
          strokeWidth={4.5}
          progressPct={hub.node.progressPct}
          progressMeasured={hub.node.member.progressMeasured}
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
          style={{ color: P.amber, fontSize: 11, fontWeight: '600', textAlign: 'center' }}
        >
          {hub.roleLine}
        </Text>
      </View>

      {/* Recessed #0A0F1A KPI cells */}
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
              paddingHorizontal: 6,
              borderRadius: radius.item,
              borderWidth: 1,
              borderColor: P.borderSubtle,
              backgroundColor: P.hubCellBg,
              alignItems: 'center',
              gap: 1,
            }}
          >
            <Text
              fixedSize
              style={{ color: HUB_KPI_COLORS[idx % HUB_KPI_COLORS.length], fontSize: compact ? 12 : 15, fontWeight: '600', fontVariant: ['tabular-nums'] }}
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
  shortName,
  isSelected,
  opacity,
  onPress,
  canCall,
  isCallActive,
  onCall,
}: {
  node: StudioCanvasNode;
  shortName?: string;
  isSelected: boolean;
  opacity: number;
  onPress: () => void;
  canCall?: boolean;
  isCallActive?: boolean;
  onCall?: () => void;
}) {
  const P = useStudioPalette();
  const { t } = useTranslation();
  const hasDot = node.isWorkingLive || node.isFaulted;
  const maxStatusW = Math.max(24, node.width - 6 - (hasDot ? 8 : 0));
  const fitsStatus = (txt: string) => estTextWidth(txt, 11) <= maxStatusW;
  const statusDisplay = (() => {
    if (node.isFaulted) {
      const base = t('studio.nodeFaulted');
      const stream = studioStreamLabel(node.member.faultReason);
      if (stream) return fitsStatus(stream) ? stream : base;
      const full = node.member.faultReason ? `${base} · ${node.member.faultReason}` : base;
      return fitsStatus(full) ? full : base;
    }
    if (node.isWorkingLive) {
      const base = t('studio.nodeWorkingLive');
      const full = node.member.statusDetail ? `${base} · ${node.member.statusDetail}` : base;
      return fitsStatus(full) ? full : base;
    }
    const fallback = node.member.status === 'online' ? t('studio.nodeStatusOnline') : t('studio.nodeStatusIdle');
    if (node.member.statusDetail && fitsStatus(node.member.statusDetail)) return node.member.statusDetail;
    return fallback;
  })();

  const statusColor = node.isFaulted
    ? P.fault
    : node.isWorkingLive
      ? P.emerald
      : P.textSecondary;

  const portrait = studioPortrait(node.height);
  const compact = node.height < 108;
  const peer = node.height >= 146 && node.width >= 140;
  const allowWrap = !node.member.progressMeasured && !node.isFaulted && !node.isWorkingLive && !node.member.statusDetail;
  const name = shortName ?? node.displayName;
  const wrapped = allowWrap && estTextWidth(name, node.width < 76 ? 11 : 12) > node.width - 9;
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
      accessibilityLabel={node.displayName}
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
        borderWidth: isSelected || peer ? 1 : 0,
        borderColor: isSelected ? P.cyan : peer ? P.borderBright : 'transparent',
        backgroundColor: isSelected ? P.cyanSoft : peer ? P.cardBg : 'transparent',
        opacity,
      }}
    >
      {/* Subtle top-left lightweight code tag */}
      {!compact && (
        <View style={{ width: '100%', flexDirection: 'row', justifyContent: 'flex-start', paddingLeft: 2, marginBottom: 1 }}>
          <Text fixedSize numberOfLines={1} style={{ color: P.textMuted, fontSize: 11, lineHeight: 13, fontWeight: '500', opacity: 0.85 }}>
            {node.member.code || node.member.grade || ''}
          </Text>
        </View>
      )}

      {canCall && onCall ? (
        <Pressable
          testID={`studio-node-call-${node.nodeId}`}
          accessibilityRole="button"
          accessibilityLabel={t('studio.call.callNode', { name: node.displayName })}
          accessibilityState={{ selected: Boolean(isCallActive) }}
          hitSlop={4}
          onPress={e => {
            e?.stopPropagation?.();
            onCall();
          }}
          style={({ pressed, hovered }: any) => ({
            position: 'absolute',
            top: 2,
            ...(node.artifactBadge ? { left: 2 } : { right: 2 }),
            width: 22,
            height: 22,
            borderRadius: radius.pill,
            alignItems: 'center',
            justifyContent: 'center',
            borderWidth: 1,
            borderColor: isCallActive ? P.emeraldBorder : P.cyanBorder,
            backgroundColor: pressed || hovered ? P.cardHoverBg : isCallActive ? P.emeraldSoft : P.cardBg,
            zIndex: 5,
          })}
        >
          <Ionicons name={isCallActive ? 'call' : 'call-outline'} size={11} color={isCallActive ? P.emerald : P.cyan} />
        </Pressable>
      ) : null}

      <View style={{ position: 'relative', alignItems: 'center' }}>
        <StudioOpenArcAvatar
          alias={node.member.alias}
          avatarUrl={node.member.avatarUrl}
          size={portrait}
          strokeWidth={compact ? 2.8 : 3.5}
          progressPct={node.progressPct}
          progressMeasured={node.member.progressMeasured}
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
              maxWidth: Math.min(node.width, 72),
            }}
          >
            <Ionicons name={artifactIcon} size={9} color={P.purple} />
            {node.width >= 98 && (
              <Text fixedSize numberOfLines={1} style={{ color: P.textBright, flexShrink: 1, fontSize: 11, fontWeight: '600' }}>
                {node.artifactBadge.label}
              </Text>
            )}
          </View>
        ) : null}
      </View>

      {/* Name + status block tagged for strict Playwright endpoint-text 0-crossing assertions */}
      <View
        testID={`studio-node-label-${node.nodeId}`}
        style={{ alignItems: 'center', maxWidth: node.width - 2 }}
      >
        {/* Line 1: Crisp bright employee name */}
        <Text
          fixedSize
          numberOfLines={allowWrap ? 2 : 1}
          style={{
            color: node.isFaulted ? P.textSecondary : P.textBright,
            fontSize: peer ? 13 : node.width < 76 ? 11 : 12,
            lineHeight: 14,
            fontWeight: '600',
            marginTop: 1,
            maxWidth: node.width - 4,
            textAlign: 'center',
          }}
        >
          {wrapped ? studioRoleLines(name) : name}
        </Text>

        {/* Keep both lines available for a specialist's name in compact groups. */}
        {(!compact || !wrapped) && <View
          style={{
            flexDirection: 'row',
            alignItems: 'center',
            gap: 3,
            maxWidth: node.width - 6,
            paddingHorizontal: 1,
          }}
        >
          {node.isWorkingLive ? (
            <View style={{ width: 5, height: 5, borderRadius: radius.pill, backgroundColor: P.emerald }} />
          ) : node.isFaulted ? (
            <View style={{ width: 5, height: 5, borderRadius: radius.pill, backgroundColor: P.fault }} />
          ) : null}
          <Text fixedSize numberOfLines={1} style={{ color: statusColor, fontSize: 11, lineHeight: 14, flexShrink: 1 }}>
            {statusDisplay}
          </Text>
        </View>}
        {peer && node.member.runtime && (
          <Text fixedSize numberOfLines={1} style={{ color: P.textMuted, fontSize: 11, marginTop: 5 }}>{formatRuntimeBrandLabel(node.member.runtime) ?? node.member.runtime}</Text>
        )}
      </View>
    </Pressable>
  );
});

const SpecialistGroupBox = memo(function SpecialistGroupBox({
  group,
  onEnter,
  headingHeight,
  accent,
  dimmed,
  highlighted,
}: {
  group: StudioCanvasGroup;
  onEnter?: () => void;
  headingHeight: number;
  accent: StudioGroupAccent;
  dimmed: boolean;
  highlighted: boolean;
}) {
  const P = useStudioPalette();
  const { t } = useTranslation();
  return (
    <View
      testID={`studio-group-${group.id}`}
      pointerEvents={onEnter ? "box-none" : "none"}
      style={{
        position: 'absolute',
        left: group.x,
        top: group.y,
        width: group.width,
        height: group.height,
        borderRadius: radius.control,
        borderWidth: 1,
        borderColor: highlighted ? accent.stroke : P.borderSubtle,
        backgroundColor: P.groupGlassBg,
        opacity: dimmed ? 0.3 : 1,
        ...(Platform.OS === 'web'
          ? ({
            boxShadow: highlighted
              ? `0 0 12px ${accent.glow}, inset 0 1px 0 rgba(255,255,255,0.06)`
              : P.mode === 'light' ? '0 4px 16px rgba(58, 92, 145, 0.09)' : '0 4px 18px rgba(0, 0, 0, 0.32), inset 0 1px 0 rgba(255,255,255,0.04)',
          } as any)
          : null),
      }}
    >
      {/* Luminous top edge highlight */}
      <View
        style={{
          position: 'absolute',
          top: 0,
          left: 14,
          right: 14,
          height: 2,
          borderRadius: radius.pill,
          backgroundColor: accent.stroke,
          opacity: highlighted ? 0.95 : 0.62,
        }}
      />
      <Pressable
        testID={onEnter ? `studio-open-group-${group.id}` : undefined}
        disabled={!onEnter}
        accessible={Boolean(onEnter)}
        accessibilityRole={onEnter ? 'button' : undefined}
        accessibilityLabel={onEnter ? t('studio.enterGroup', { group: group.name }) : undefined}
        onPress={event => { event.stopPropagation(); onEnter?.(); }}
        hitSlop={{ top: 4, bottom: 2 }}
        style={({ pressed }) => ({
          backgroundColor: pressed ? P.cyanSoft : 'transparent',
          height: headingHeight,
          paddingHorizontal: group.width < 220 ? 8 : 12,
          flexDirection: 'row',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: group.width < 220 ? 4 : 8,
        })}
      >
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 5, flex: 1, minWidth: 0 }}>
          <View style={{ width: 3, height: 12, borderRadius: radius.inline, backgroundColor: accent.bar }} />
          <Text fixedSize numberOfLines={1} style={{ color: P.textBright, flexShrink: 1, fontSize: 12, fontWeight: '600' }}>
            {group.name}
          </Text>
          {onEnter && <Ionicons name="chevron-forward" size={13} color={P.cyan} />}
        </View>
        {(() => {
          const onlineOnly = `${group.onlineCount}/${group.totalCount}`;
          if (group.width < 178) {
            return <Text fixedSize numberOfLines={1} style={{ color: group.onlineCount ? P.textSecondary : P.fault, fontSize: 11 }}>{onlineOnly}</Text>;
          }
          const padH = group.width < 220 ? 16 : 24;
          const availHeaderW = group.width - padH - 12;
          const titleW = estTextWidth(group.name, 12) + (onEnter ? 26 : 8);
          const fullBadgeW = estTextWidth(group.badge, 11) + 24;
          const badgeText = titleW + fullBadgeW + 6 <= availHeaderW ? group.badge : onlineOnly;
          return (
            <View
              style={{
                flexDirection: 'row',
                alignItems: 'center',
                gap: 4,
                paddingHorizontal: 6,
                paddingVertical: 1,
                borderRadius: radius.pill,
                flexShrink: 0,
                backgroundColor: P.insetBg,
                borderWidth: 1,
                borderColor: P.borderSubtle,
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
              <Text fixedSize numberOfLines={1} style={{ color: P.textSecondary, fontSize: 11, fontWeight: '600', fontVariant: ['tabular-nums'] }}>
                {badgeText}
              </Text>
            </View>
          );
        })()}
      </Pressable>
    </View>
  );
});

export default function StudioTopologyCanvas({
  groupTargets,
  onEnterGroup,
  canCallNode,
  activeCallNodeId,
  onCallNode,
  separateCanvasCall,
  topology: source,
  selectedMemberId,
  boardHighlightedNodeId,
  boardHighlightedGroupId,
  onSelectMember,
  onClearCanvasSelection,
  onOpenScreenPreview,
  liveFlowEvents = [],
  requirements = [],
  externalSnapshot = null,
  externalStatus,
}: StudioTopologyCanvasProps) {
  const P = useStudioPalette();
  const { t } = useTranslation();
  const gridId = useId().replace(/[^a-zA-Z0-9]/g, '') + 'grid';
  const [viewport, setViewport] = useState({ width: 0, height: 0 });
  const hideCanvasCall = separateCanvasCall ?? shouldSeparateCanvasCallAction(viewport.width, viewport.height);

  const mapNames = useMemo(() => studioMapNames(source.allNodes), [source.allNodes]);
  const hasProgress = source.allNodes.some(n => n.member.progressMeasured);
  const corridor = useMemo(
    () => resolveStudioCorridorArtifacts({
      links: source.links,
      allNodes: source.allNodes,
      liveFlowEvents,
      requirements,
      externalSnapshot,
      externalStatus,
    }),
    [source.links, source.allNodes, liveFlowEvents, requirements, externalSnapshot, externalStatus],
  );
  const previewArtifact = corridor.previewArtifact;

  const topology = useMemo(
    () => studioStage(source, Math.max(0, viewport.width - 20), Math.max(0, viewport.height - 54), {
      hasPreviewArtifact: Boolean(previewArtifact),
      toastLinkId: corridor.toastLinkId,
      previewLinkId: corridor.previewLinkId,
      hasNeutralPreview: Boolean(previewArtifact && !corridor.previewLinkId),
    }),
    [source, viewport.width, viewport.height, previewArtifact, corridor.toastLinkId, corridor.previewLinkId],
  );
  const effectiveSelectedId = selectedMemberId ?? boardHighlightedNodeId ?? null;
  const highlight = useMemo(
    () => computeStudioHighlight(topology, effectiveSelectedId),
    [topology, effectiveSelectedId],
  );

  const fitScale = useMemo(
    () => computeFitScale(topology.canvasWidth, topology.canvasHeight, viewport.width, viewport.height - 38),
    [topology.canvasWidth, topology.canvasHeight, viewport.width, viewport.height],
  );
  const zoom = useStudioZoom(viewport, { width: topology.canvasWidth, height: topology.canvasHeight }, fitScale, spacing.sm);
  const { scale } = zoom;
  const scaledW = Math.round(topology.canvasWidth * scale);
  const scaledH = Math.round(topology.canvasHeight * scale);
  const zoomPct = Math.round(scale * 100);

  const selectedNode = useMemo(
    () => (highlight.selectedNodeId ? topology.allNodes.find(n => n.nodeId === highlight.selectedNodeId) ?? null : null),
    [topology.allNodes, highlight.selectedNodeId],
  );

  const transferRoutes = useMemo(
    // Reverse paths are secondary and hidden at rest. Briefly light them for
    // new deliveries, respecting a member selection when one is active.
    () => highlight.selectedNodeId ? topology.links.filter(link => highlight.activeLinkIds.has(link.id)) : topology.links,
    [topology.links, highlight.selectedNodeId, highlight.activeLinkIds],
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


  return (
    <View
      ref={zoom.surface}
      {...zoom.native}
      testID="studio-topology-canvas"
      onLayout={e => {
        const { width, height } = e.nativeEvent.layout;
        if (Math.abs(width - viewport.width) > 4 || Math.abs(height - viewport.height) > 4) {
          setViewport({ width, height });
        }
      }}
      style={{ flex: 1, backgroundColor: P.canvasBg, position: 'relative', overflow: 'hidden' }}
    >
      {/* Scrollable + auto-scaled deep-space topology stage */}
      <ScrollView ref={zoom.vertical} style={{ flex: 1 }} contentContainerStyle={{ flexGrow: 1 }}
        scrollEventThrottle={16} onScroll={e => { zoom.offset.current.y = e.nativeEvent.contentOffset.y; }}>
        <ScrollView
          ref={zoom.horizontal}
          scrollEventThrottle={16} onScroll={e => { zoom.offset.current.x = e.nativeEvent.contentOffset.x; }}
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
              {/* Layer 1: Deep-space #080B12 tactical micro-dot matrix + fine grid + subtle ambient glow */}
              <Svg
                width={topology.canvasWidth}
                height={topology.canvasHeight}
                viewBox={`0 0 ${topology.canvasWidth} ${topology.canvasHeight}`}
                pointerEvents="none"
                style={{ position: 'absolute', top: 0, left: 0 }}
              >
                <Defs>
                  <Pattern id={gridId + 'dots'} patternUnits="userSpaceOnUse" x="0" y="0" width={20} height={20}>
                    <Circle cx={1} cy={1} r={0.85} fill={P.gridDot} />
                  </Pattern>
                  <RadialGradient id={gridId + 'glow'} cx="44%" cy="48%" r="58%">
                    <Stop offset="0%" stopColor={P.blueStrong} stopOpacity={0.09} />
                    <Stop offset="55%" stopColor={P.cyanStrong} stopOpacity={0.03} />
                    <Stop offset="100%" stopColor={P.canvasBg} stopOpacity={0} />
                  </RadialGradient>
                </Defs>
                <Rect width={topology.canvasWidth} height={topology.canvasHeight} fill={`url(#${gridId}glow)`} />
                <Rect width={topology.canvasWidth} height={topology.canvasHeight} fill={`url(#${gridId}dots)`} />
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

              {/* Layer 1B: Glassmorphic specialist group boxes with luminous colored borders */}
              {topology.groups.map((group, idx) => {
                const target = groupTargets?.get(group.id);
                const isBoardGroup = Boolean(boardHighlightedGroupId && group.id === boardHighlightedGroupId);
                const groupHasActive = isBoardGroup
                  || (!highlight.selectedNodeId && !boardHighlightedGroupId)
                  || group.nodes.some(n => highlight.activeNodeIds.has(n.nodeId));
                return (
                  <SpecialistGroupBox
                    key={group.id}
                    group={group}
                    onEnter={target && onEnterGroup ? () => onEnterGroup(target) : undefined}
                    headingHeight={topology.headingHeight}
                    accent={pickStudioGroupAccent(idx, P)}
                    dimmed={!groupHasActive}
                    highlighted={isBoardGroup}
                  />
                );
              })}

              {/* Layer 2: Silky glowing cubic Bézier handoffs + ambient halo + bright flow beads */}
              <Svg
                testID="studio-sankey-svg"
                width={topology.canvasWidth}
                height={topology.canvasHeight}
                viewBox={`0 0 ${topology.canvasWidth} ${topology.canvasHeight}`}
                pointerEvents="none"
                style={{ position: 'absolute', top: 0, left: 0 }}
              >
                {topology.links.map(link => {
                  // Restrained default view (1:1 with design spec & Web dashboard#487):
                  // Hide return-to-commander / reverse / multi-hop secondary edges when no node is selected;
                  // reveal them cleanly when the user selects a connected node (events & inspector stay intact).
                  if (link.secondary && !highlight.selectedNodeId) return null;
                  const isActive = highlight.activeLinkIds.has(link.id);
                  const strokeCol = linkToneToColor(link.tone, P);
                  const focused = isActive && !link.dashed && (highlight.selectedNodeId
                    ? link.fromNodeId === highlight.selectedNodeId || link.toNodeId === highlight.selectedNodeId
                    : link.id === corridor.toastLinkId || link.id === corridor.previewLinkId);
                  const coreOpacity = !isActive ? highlight.dimOpacity : focused ? .96 : link.dashed ? .32 : .62;
                  const glowOpacity = focused ? .14 : 0;
                  const strokeW = focused ? 2 : Math.max(1, Math.min(1.5, link.strokeWidth * .36));
                  const dashArray = link.dashed ? '6,5' : (link.secondary ? '5,4' : undefined);
                  const showBeads = focused && !link.secondary;
                  return (
                    <G key={link.id}>
                      {/* Ambient outer luminous glow beam */}
                      {glowOpacity > 0 ? (
                        <Path
                          d={link.pathD}
                          fill="none"
                          stroke={strokeCol}
                          strokeWidth={5}
                          strokeOpacity={glowOpacity}
                          strokeLinecap="round"
                        />
                      ) : null}
                      <Path
                        testID={`studio-edge-${link.id}`}
                        d={link.pathD}
                        fill="none"
                        stroke={strokeCol}
                        strokeWidth={strokeW}
                        strokeOpacity={coreOpacity}
                        strokeLinecap="round"
                        strokeDasharray={dashArray}
                      />
                      {/* 1-2 bright flowing light beads along primary single-span S-curve */}
                      {showBeads ? (
                        <G>
                          <Circle cx={link.midX} cy={link.midY} r={4.6} fill={strokeCol} fillOpacity={0.38} />
                          <Circle cx={link.midX} cy={link.midY} r={1.9} fill={P.textBright} fillOpacity={0.98} />
                          {link.bead2X != null && link.bead2Y != null ? (
                            <>
                              <Circle cx={link.bead2X} cy={link.bead2Y} r={3.6} fill={strokeCol} fillOpacity={0.30} />
                              <Circle cx={link.bead2X} cy={link.bead2Y} r={1.5} fill={P.textBright} fillOpacity={0.92} />
                            </>
                          ) : null}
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
                <StudioTransferLights routes={transferRoutes} events={liveFlowEvents} external={externalSnapshot} />
              </Svg>

              {/* Layer 2B: Floating dark glass `edge-toast` & real-artifact `mini-win` cards in inter-group handoff corridors */}
              {topology.callouts.map(({ link, kind, x, y, width, height }) => {
                const isActive = link ? highlight.activeLinkIds.has(link.id) : !highlight.selectedNodeId;
                const accentCol = link ? linkToneToColor(link.tone, P) : P.cyan;
                const nameOf = (id: string) => topology.allNodes.find(n => n.nodeId === id)?.displayName ?? id;
                const fromName = kind === 'preview' && previewArtifact?.fromName
                  ? previewArtifact.fromName
                  : (link ? nameOf(link.fromNodeId) : '');
                const toName = kind === 'preview' && previewArtifact?.toName
                  ? previewArtifact.toName
                  : (link ? nameOf(link.toNodeId) : '');
                const hasDirection = Boolean(fromName && toName);
                const directionLabel = hasDirection ? `${fromName} → ${toName}` : (previewArtifact?.title ?? '');
                const isMiniWin = kind === 'preview' && width >= 140;
                const showLiveScreen = isMiniWin && height >= 58 && previewArtifact?.kind === 'screen' && Boolean(previewArtifact.page && previewArtifact.safeUrl);
                const showDocExcerpt = isMiniWin && height >= 58 && previewArtifact?.kind === 'doc';
                const calloutKey = link ? `callout-${link.id}-${kind}` : `callout-neutral-${kind}`;
                const calloutTestId = link ? `studio-link-callout-${link.id}` : `studio-link-callout-neutral-${kind}`;
                return (
                  <Pressable
                    key={calloutKey}
                    testID={calloutTestId}
                    accessibilityRole="button"
                    accessibilityLabel={hasDirection ? `${directionLabel} · ${previewArtifact?.title ?? link?.label ?? ''}` : (previewArtifact?.title ?? '')}
                    onPress={e => {
                      e?.stopPropagation?.();
                      if (showLiveScreen && previewArtifact?.pageId && onOpenScreenPreview) {
                        onOpenScreenPreview(previewArtifact.pageId);
                      } else if (link) {
                        onSelectMember(link.toNodeId);
                      }
                    }}
                    style={({ pressed }) => ({
                      position: 'absolute',
                      left: x,
                      top: y,
                      width,
                      height,
                      borderRadius: radius.item,
                      borderWidth: 1,
                      borderColor: isMiniWin ? P.borderBright : P.border,
                      backgroundColor: pressed ? P.cardHoverBg : P.calloutCardBg,
                      opacity: isActive ? 0.98 : highlight.dimOpacity,
                      overflow: 'hidden',
                      flexDirection: isMiniWin ? 'column' : 'row',
                      ...(Platform.OS === 'web'
                        ? ({ boxShadow: P.mode === 'light' ? '0 6px 18px rgba(58, 92, 145, 0.13)' : '0 8px 22px rgba(0, 0, 0, 0.52), 0 0 0 1px rgba(148,163,184,0.08)' } as any)
                        : null),
                    })}
                  >
                    {isMiniWin ? (
                      <>
                        {/* macOS 3-dot mini-win topbar */}
                        <View
                          style={{
                            height: 20,
                            paddingHorizontal: 7,
                            flexDirection: 'row',
                            alignItems: 'center',
                            gap: 4,
                            backgroundColor: P.insetBg,
                            borderBottomWidth: 1,
                            borderBottomColor: P.borderSubtle,
                          }}
                        >
                          <View style={{ width: 5, height: 5, borderRadius: radius.pill, backgroundColor: P.roseStrong }} />
                          <View style={{ width: 5, height: 5, borderRadius: radius.pill, backgroundColor: P.amberStrong }} />
                          <View style={{ width: 5, height: 5, borderRadius: radius.pill, backgroundColor: P.emeraldStrong }} />
                          <Text fixedSize numberOfLines={1} style={{ color: accentCol, fontSize: 11, fontWeight: '600', marginLeft: 3, flex: 1 }}>
                            {directionLabel}
                          </Text>
                          {previewArtifact?.badge ? (
                            <View style={{ paddingHorizontal: 4, paddingVertical: 0.5, borderRadius: radius.inline, backgroundColor: P.purpleSoft, borderWidth: 1, borderColor: P.purpleBorder }}>
                              <Text fixedSize numberOfLines={1} style={{ color: P.purple, fontSize: 11, lineHeight: 13, fontWeight: '600' }}>
                                {previewArtifact.badge}
                              </Text>
                            </View>
                          ) : null}
                        </View>
                        {showLiveScreen && previewArtifact?.page && previewArtifact.safeUrl ? (
                          <View style={{ flex: 1, flexDirection: 'row', alignItems: 'center', gap: 7, paddingHorizontal: 7, paddingVertical: 4 }}>
                            <StudioMiniScreenThumb
                              page={previewArtifact.page}
                              safeUrl={previewArtifact.safeUrl}
                              title={previewArtifact.title}
                              height={Math.max(36, height - 28)}
                            />
                            <View style={{ flex: 1, minWidth: 0, justifyContent: 'center', gap: 2 }}>
                              <Text fixedSize numberOfLines={1} style={{ color: P.textBright, fontSize: 11, lineHeight: 14, fontWeight: '600' }}>
                                {previewArtifact.title}
                              </Text>
                              {previewArtifact.subtitle ? (
                                <Text fixedSize numberOfLines={2} style={{ color: P.textSecondary, fontSize: 11, lineHeight: 13 }}>
                                  {previewArtifact.subtitle}
                                </Text>
                              ) : null}
                            </View>
                          </View>
                        ) : showDocExcerpt && previewArtifact ? (
                          <View style={{ flex: 1, flexDirection: 'row', alignItems: 'center', gap: 6, paddingHorizontal: 8, paddingVertical: 4 }}>
                            <View
                              style={{
                                width: 24,
                                height: 28,
                                borderRadius: radius.mark,
                                backgroundColor: P.insetBg,
                                borderWidth: 1,
                                borderColor: P.borderBright,
                                alignItems: 'center',
                                justifyContent: 'center',
                                flexShrink: 0,
                              }}
                            >
                              <Ionicons name="document-text-outline" size={13} color={accentCol} />
                            </View>
                            <View style={{ flex: 1, minWidth: 0, justifyContent: 'center', gap: 1 }}>
                              <Text fixedSize numberOfLines={1} style={{ color: P.textBright, fontSize: 11, lineHeight: 14, fontWeight: '600' }}>
                                {previewArtifact.title}
                              </Text>
                              {previewArtifact.subtitle ? (
                                <Text fixedSize numberOfLines={2} style={{ color: P.textSecondary, fontSize: 11, lineHeight: 13 }}>
                                  {previewArtifact.subtitle}
                                </Text>
                              ) : null}
                            </View>
                          </View>
                        ) : (
                          <View style={{ flex: 1, paddingHorizontal: 8, justifyContent: 'center' }}>
                            <Text fixedSize numberOfLines={1} style={{ color: P.text, fontSize: 11, fontWeight: '500' }}>
                              {link?.label ?? previewArtifact?.title ?? ''}
                            </Text>
                          </View>
                        )}
                      </>
                    ) : (
                      <>
                        {/* Left 3px colored semantic accent strip (`edge-toast`) */}
                        <View style={{ width: 3, backgroundColor: accentCol }} />
                        <View style={{ flex: 1, minWidth: 0, paddingHorizontal: 8, paddingVertical: 5, justifyContent: 'center', gap: 2 }}>
                          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 4 }}>
                            <Text fixedSize numberOfLines={1} style={{ color: accentCol, flexShrink: 1, fontSize: 11, fontWeight: '600' }}>{fromName}</Text>
                            <Ionicons name="arrow-forward" size={11} color={accentCol} />
                            <Text fixedSize numberOfLines={1} style={{ color: accentCol, flexShrink: 1, fontSize: 11, fontWeight: '600' }}>{toName}</Text>
                          </View>
                          <Text fixedSize numberOfLines={1} style={{ color: P.text, fontSize: 11, fontWeight: '500' }}>
                            {link?.label ?? ''}
                          </Text>
                        </View>
                      </>
                    )}
                  </Pressable>
                );
              })}

              {/* Layer 3: Left Hub Commander Card */}
              {topology.hub ? (
                <LeftHubCard
                  hub={topology.hub}
                  isSelected={highlight.selectedNodeId === topology.hub.node.nodeId}
                  opacity={highlight.activeNodeIds.has(topology.hub.node.nodeId) ? 1 : highlight.dimOpacity}
                  canCall={!hideCanvasCall && Boolean(canCallNode?.(topology.hub.node.nodeId))}
                  isCallActive={activeCallNodeId === topology.hub.node.nodeId}
                  onCall={onCallNode ? () => onCallNode(topology.hub!.node.nodeId) : undefined}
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
                  shortName={mapNames.get(node.nodeId)}
                  isSelected={highlight.selectedNodeId === node.nodeId}
                  opacity={highlight.activeNodeIds.has(node.nodeId) ? 1 : highlight.dimOpacity}
                  canCall={!hideCanvasCall && Boolean(canCallNode?.(node.nodeId))}
                  isCallActive={activeCallNodeId === node.nodeId}
                  onCall={onCallNode ? () => onCallNode(node.nodeId) : undefined}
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
          paddingHorizontal: 10,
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
          disabled={scale <= zoom.min}
          onPress={() => zoom.step(1 / 1.2)}
          style={{ width: 32, height: 32, justifyContent: 'center', alignItems: 'center' }}
        >
          <Ionicons name="remove-outline" size={14} color={scale <= zoom.min ? P.textMuted : P.textSecondary} />
        </Pressable>
        <Pressable
          testID="studio-zoom-fit"
          accessibilityRole="button"
          accessibilityLabel={t('studio.canvasZoomFit')}
          onPress={zoom.fit}
          style={{ flexDirection: 'row', alignItems: 'center', minHeight: 32, gap: 4 }}
        >
          <Text fixedSize style={{ color: P.textBright, fontSize: 11, fontWeight: '600', fontVariant: ['tabular-nums'] }}>
            {zoomPct}%
          </Text>
          <Ionicons name="scan-outline" size={14} color={P.textSecondary} />
        </Pressable>
        <Pressable
          testID="studio-zoom-in"
          accessibilityRole="button"
          accessibilityLabel={t('studio.canvasZoomIn')}
          disabled={scale >= zoom.max}
          onPress={() => zoom.step(1.2)}
          style={{ width: 32, height: 32, justifyContent: 'center', alignItems: 'center' }}
        >
          <Ionicons name="add-outline" size={14} color={scale >= zoom.max ? P.textMuted : P.textSecondary} />
        </Pressable>
        {viewport.width >= 600 && hasProgress && (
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
            : t(groupTargets?.size ? 'studio.enterTeamHint' : 'studio.canvasClickHint')}
        </Text>
      </View>
    </View>
  );
}
