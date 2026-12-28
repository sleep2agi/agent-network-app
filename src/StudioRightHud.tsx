// Studio activity, live screens and the selected member's work share one rail.
import { StudioHandoffLine } from './StudioHandoffLine';
import { StudioPersonMark, StudioPortrait } from './StudioPersonMark';
import { studioRailFont, studioReadingFont } from './studio-typography';
import { formatRuntimeBrandLabel } from './runtime-brand';
import { useStudioPalette } from './studio-appearance';
import { STUDIO_DAY } from './studio-palette';
import { createElement, memo, useEffect, useId, useMemo, useRef, useState } from 'react';
import { scrollFeed, updateFeed, type FeedAnchor } from './studio-feed-anchor';
import { ActivityIndicator, Platform, Pressable, ScrollView, View } from 'react-native';
import Svg, { Circle, Defs, LinearGradient, Path, Stop } from 'react-native-svg';
import { useStudioFrame } from './use-studio-frame';
import { Ionicons } from './icons';
import { useTranslation } from './i18n-react';
import { studioStreamLabel } from './i18n-studio';
import { StudioOpenArcAvatar } from './StudioTopologyCanvas';
import { ORG_LIVE_FLOW_WINDOW_MINUTES, type OrgLiveFlowEvent } from './org-live-flow';
import type { StudioTopologyLayout } from './studio-canvas-model';
import type { StudioCallStatus } from './studio-node-call';
import {
  buildEmployeeInspectorData,
  buildSafeScreenPageUrl,
  buildStudioHandoffFeed,
  FLOW_LABELS,
  STUDIO_FEED_MAX_VISIBLE,
  studioHandoffPreview,
  studioRightRailPreviewLimit,
  buildStudioHourlyPulse,
  studioMinuteActivity,
  detectLatestChangedScreen,
  formatHonestTestSummary,
  selectLiveDualScreens,
} from './studio-hud-board-model';
import type {
  StudioExternalAdapterStatus,
  StudioExternalPageRef,
  StudioExternalSnapshot,
  StudioMetrics,
  StudioRequirementItem,
} from './studio-model';
import { radius, spacing } from './theme';
import { Text } from './ui-text';


// A horizontal tangent at each sample keeps the path within the measured
// range. No extra samples, timer or animation between snapshots.
function MinuteTrend({ counts, peak, color, compact }: { counts: readonly number[]; peak: number; color: string; compact: boolean }) {
  const id = 'minutes' + useId().replace(/\W/g, '');
  if (!peak || counts.length < 2) return null;
  const step = 168 / (counts.length - 1);
  const y = (i: number) => 38 - counts[i] / peak * 31;
  let d = `M6 ${y(0)}`;
  for (let i = 1; i < counts.length; i++) {
    const mid = 6 + (i - .5) * step;
    d += ` C${mid} ${y(i - 1)} ${mid} ${y(i)} ${6 + i * step} ${y(i)}`;
  }
  return (
    <Svg width="100%" height={compact ? 24 : 44} viewBox="0 0 180 44" preserveAspectRatio="none" pointerEvents="none">
      <Defs>
        <LinearGradient id={id} x1="0%" y1="0%" x2="0%" y2="100%">
          <Stop offset="0%" stopColor={color} stopOpacity={.19} />
          <Stop offset="100%" stopColor={color} stopOpacity={.015} />
        </LinearGradient>
      </Defs>
      <Path d={d + ' V42 H6 Z'} fill={`url(#${id})`} />
      <Path d={d} stroke={color} strokeWidth={1.7} fill="none" strokeLinecap="round" />
      <Circle cx={174} cy={y(counts.length - 1)} r={3} fill={color} />
    </Svg>
  );
}

type InspectorInteraction = { pressed: boolean; hovered?: boolean; focused?: boolean };

function HandoffSummary({ summary }: { summary: string }) {
  const P = useStudioPalette();
  const [open, setOpen] = useState(false);
  const style = { ...studioRailFont, color: P.text, fontSize: 14, lineHeight: 21 };
  // Only offer expansion if there is more content, even when the rail is wide.
  const chars = Array.from(summary.trim());
  if (chars.length <= 56) return <Text style={style}>{summary}</Text>;
  return (
    <Pressable accessibilityRole="button" accessibilityState={{ expanded: open }} aria-expanded={open} onPress={() => setOpen(!open)}
      style={({ pressed, hovered, focused }: InspectorInteraction) => ({
        flexDirection: 'row', alignItems: 'flex-start', gap: 6, minHeight: 40, borderRadius: radius.item,
        backgroundColor: pressed || hovered || focused ? P.cardHoverBg : undefined,
      })}>
      <Text style={{ ...style, flex: 1 }} numberOfLines={open ? undefined : 2}>
        {open ? summary : chars.slice(0, 52).join('').trimEnd() + '…'}
      </Text>
      <Ionicons name={open ? 'chevron-up' : 'chevron-down'} size={16} color={P.workspace.secondary} />
    </Pressable>
  );
}

export interface StudioRightHudProps {
  testID?: string;
  width: number;
  height?: number;
  previewSize?: 3 | 4 | 5;
  wide: boolean;
  degraded: boolean;
  orgLabel: string;
  team?: { id: string; name: string } | null;
  teamNames?: ReadonlyMap<string, string>;
  peers?: readonly { id: string; name: string }[];
  quickPeers?: readonly { id: string; name: string }[];
  onEnterTeam?: (id: string) => void;
  topology: StudioTopologyLayout;
  requirements: readonly StudioRequirementItem[];
  liveFlowEvents: readonly OrgLiveFlowEvent[];
  metrics: StudioMetrics;
  snapshotAt?: number | null;
  externalSnapshot: StudioExternalSnapshot | null;
  externalStatus?: StudioExternalAdapterStatus;
  onRetryExternal?: () => void;
  selectedMemberId: string | null;
  onSelectMember: (nodeId: string | null) => void;
  onChat?: () => void;
  /** #6808: Switch directly to the full Agent chat workspace for this member. */
  onOpenFullChat?: () => void;
  onCall?: () => void;
  activeCallNodeId?: string | null;
  activeCallStatus?: StudioCallStatus | null;
  onLocateMember?: (nodeId: string) => void;
  onSelectBoardCard: (item: StudioRequirementItem) => void;
  onOpenScreenPreview: (page: StudioExternalPageRef) => void;
}

const RECORD_LABELS = {
  dispatch: 'studio.recordDispatch',
  ack: 'studio.recordAck',
  push_branch: 'studio.recordPush',
  merge: 'studio.recordMerge',
} as const;

/** Live sandboxed screen preview thumbnail card — zero fake rectangles or hardcoded percentages. */
const LiveScreenThumbnailCard = memo(function LiveScreenThumbnailCard({
  page,
  baseUrl,
  isLiveUpdated,
  onRetry,
  onOpen,
}: {
  page: StudioExternalPageRef;
  baseUrl?: string;
  isLiveUpdated: boolean;
  onRetry?: () => void;
  onOpen: () => void;
}) {
  const P = useStudioPalette();
  const { t } = useTranslation();
  const safeUrl = useMemo(
    () => buildSafeScreenPageUrl(baseUrl, page, page.latestCommit),
    [baseUrl, page],
  );

  const { frameState, denied, source, key, onLoad, onError, retry } = useStudioFrame(page, safeUrl);

  return (
    <Pressable
      testID={`studio-hud-screen-${page.id}`}
      accessibilityRole="button"
      onPress={onOpen}
      style={({ pressed }) => ({
        flex: 1,
        minWidth: 0,
        padding: 8,
        borderRadius: radius.item,
        borderWidth: 1,
        borderColor: isLiveUpdated ? P.cyanBorder : P.borderBright,
        backgroundColor: pressed ? P.cardHoverBg : P.hubCellBg,
        gap: 6,
      })}
    >
      {/* Scale the sandboxed document into the preview bounds. */}
      <View
        testID={`studio-hud-screen-frame-${page.id}`}
        style={{
          aspectRatio: 1.6,
          width: '100%',
          borderRadius: radius.mark,
          borderWidth: 1,
          borderColor: P.border,
          backgroundColor: P.shellBg,
          overflow: 'hidden',
          position: 'relative',
        }}
      >
        {Platform.OS === 'web' && safeUrl && source && frameState !== 'error' ? (
          createElement('iframe', {
            key,
            ...source,
            title: page.name,
            sandbox: 'allow-scripts',
            referrerPolicy: 'no-referrer',
            onLoad, onError,
            style: {
              position: 'absolute',
              inset: 0,
              width: '222.222%',
              height: '222.222%',
              border: 'none',
              transform: 'scale(0.45)',
              transformOrigin: '0 0',
              pointerEvents: 'none',
              backgroundColor: P.shellBg,
            },
          })
        ) : null}

        {frameState === 'loading' && Platform.OS === 'web' && safeUrl ? (
          <View
            pointerEvents="none"
            style={{
              position: 'absolute',
              top: 0,
              left: 0,
              right: 0,
              bottom: 0,
              alignItems: 'center',
              justifyContent: 'center',
              backgroundColor: P.hubCellBg,
              gap: 6,
            }}
          >
            <ActivityIndicator size="small" color={P.cyan} />
            <Text style={{ color: P.textSecondary, fontSize: 11 }}>{t('studio.hudScreenLoading')}</Text>
          </View>
        ) : null}

        {frameState === 'error' || !safeUrl || Platform.OS !== 'web' ? (
          <View
            style={{
              flex: 1,
              alignItems: 'center',
              justifyContent: 'center',
              padding: 8,
              gap: 5,
            }}
          >
            <Ionicons name="alert-circle-outline" size={18} color={P.amber} />
            <Text style={{ color: P.textSecondary, fontSize: 11, textAlign: 'center' }} numberOfLines={2}>
              {t(denied ? 'studio.hudScreenUnauthorized' : 'studio.hudScreenError')}
            </Text>
            {safeUrl && Platform.OS === 'web' ? (
              <Pressable
                accessibilityRole="button"
                onPress={e => {
                  e?.stopPropagation?.();
                  if (page.loadDocument && onRetry) onRetry();
                  else retry();
                }}
                style={{
                  paddingHorizontal: 8,
                  paddingVertical: 2,
                  borderRadius: radius.pill,
                  borderWidth: 1,
                  borderColor: P.cyanBorder,
                  backgroundColor: P.cyanSoft,
                }}
              >
                <Text style={{ color: P.cyan, fontSize: 11, fontWeight: '600' }}>{t('studio.hudScreenRetry')}</Text>
              </Pressable>
            ) : null}
          </View>
        ) : null}
      </View>

      <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 4 }}>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 4, flex: 1, minWidth: 0 }}>
          <View style={{ width: 6, height: 6, borderRadius: radius.pill, backgroundColor: frameState !== 'loaded' ? P.textMuted : isLiveUpdated ? P.amber : P.emerald }} />
          <Text style={{ color: P.textBright, fontSize: 11, fontWeight: '600', flexShrink: 1 }} numberOfLines={1}>
            {page.name}
          </Text>
        </View>
        <Ionicons name="open-outline" size={13} color={isLiveUpdated ? P.amber : P.cyan} />
      </View>
    </Pressable>
  );
});

export default function StudioRightHud({
  testID = 'studio-hud-zone',
  width,
  height,
  previewSize = 3,
  wide,
  degraded,
  externalStatus = 'idle',
  onRetryExternal,
  orgLabel,
  team,
  teamNames,
  peers = [],
  quickPeers = [],
  onEnterTeam,
  topology,
  requirements,
  liveFlowEvents,
  metrics,
  snapshotAt,
  externalSnapshot,
  selectedMemberId,
  onSelectMember,
  onChat,
  onOpenFullChat,
  onCall,
  activeCallNodeId,
  activeCallStatus,
  onLocateMember = onSelectMember,
  onSelectBoardCard,
  onOpenScreenPreview,
}: StudioRightHudProps) {
  const P = useStudioPalette();
  const W = P.workspace;
  const glassCardStyle = {
    backgroundColor: P.cardBg,
    borderRadius: radius.control,
    borderWidth: 1,
    borderColor: P.borderSubtle,
    padding: 14,
    gap: 12,
  } as const;
  const { t } = useTranslation();

  const inspector = useMemo(
    () => buildEmployeeInspectorData({
      selectedMemberId,
      topology,
      requirements,
      liveFlowEvents,
      externalSnapshot,
    }),
    [selectedMemberId, topology, requirements, liveFlowEvents, externalSnapshot],
  );

  const pulse = useMemo(
    () => externalSnapshot?.hourlyPulse?.length
      ? buildStudioHourlyPulse({ liveFlowEvents: [], externalSnapshot }) : null,
    [externalSnapshot],
  );

  // Keep the chart aligned with the snapshot, including 304 responses.
  const activity = useMemo(
    () => pulse ? null : studioMinuteActivity(
      liveFlowEvents, ORG_LIVE_FLOW_WINDOW_MINUTES, snapshotAt ?? Date.now(), externalSnapshot?.events,
    ),
    [pulse, externalSnapshot, liveFlowEvents, snapshotAt],
  );

  const [showRoster, setShowRoster] = useState(false);
  const [showFeed, setShowFeed] = useState(false);
  const [measuredHeight, setMeasuredHeight] = useState(0);
  const [expandedHistory, setExpandedHistory] = useState<string | null>(null);
  const readingRail = !externalSnapshot && !inspector;
  const daylight = !externalSnapshot && P.mode === 'light';
  const ink = daylight ? STUDIO_DAY : P;
  const roomy = readingRail && width >= 380;
  const active = useMemo(() => topology.allNodes.filter(node => node.member.status === 'working'), [topology.allNodes]);
  const byId = useMemo(() => new Map(topology.allNodes.map(node => [node.nodeId, node])), [topology.allNodes]);
  const latestFeed = useMemo(
    () => buildStudioHandoffFeed({
      liveFlowEvents,
      externalSnapshot,
      limit: STUDIO_FEED_MAX_VISIBLE,
    }),
    [liveFlowEvents, externalSnapshot],
  );
  const scrollRef = useRef<ScrollView>(null);
  const [anchor, setAnchor] = useState<FeedAnchor<typeof latestFeed[number]> | null>(null);
  const external = !!externalSnapshot;
  useEffect(() => { setAnchor(null); }, [external, selectedMemberId]);
  useEffect(() => { setAnchor(prev => updateFeed(prev, latestFeed)); }, [latestFeed]);
  const visibleFeed = anchor && latestFeed.length ? anchor.rows : latestFeed;
  const unread = anchor?.unread ?? 0;
  const unreadLabel = t(unread === 1 ? 'studio.hudNewUpdate' : 'studio.hudNewUpdates', { count: unread });

  const visibleWorkingCount = !externalSnapshot && active.length > 0
    ? (showRoster ? active.length : Math.min(active.length, previewSize))
    : 0;
  const effectivePreviewSize = useMemo(
    () => (readingRail
      ? studioRightRailPreviewLimit({
        railHeight: measuredHeight || height || 0,
        basePreviewSize: previewSize,
        visibleWorkingCount,
        roomy,
        hasQuickPeers: quickPeers.length > 0 && Boolean(onEnterTeam),
        hasPeers: peers.length > 0 && Boolean(onEnterTeam),
        degraded,
      })
      : previewSize),
    [readingRail, measuredHeight, height, previewSize, visibleWorkingCount, roomy, quickPeers.length, peers.length, onEnterTeam, degraded],
  );
  const preview = useMemo(() => studioHandoffPreview(visibleFeed, effectivePreviewSize), [visibleFeed, effectivePreviewSize]);
  const feedRows = showFeed || externalSnapshot ? visibleFeed.map(event => ({ event, count: 1 })) : preview;
  const testSummary = useMemo(() => formatHonestTestSummary(externalSnapshot), [externalSnapshot]);
  const pages = externalSnapshot?.pages ?? [];
  const latestChanged = useMemo(
    () => detectLatestChangedScreen(pages, externalSnapshot),
    [pages, externalSnapshot],
  );

  const dualScreens = useMemo(
    () => selectLiveDualScreens(pages, externalSnapshot),
    [pages, externalSnapshot],
  );

  const hudContainerStyle = {
    width: wide ? width : undefined,
    flex: wide ? undefined : 1,
    flexGrow: wide ? 0 : 1,
    flexShrink: wide ? 0 : 1,
    borderLeftWidth: wide ? 1 : 0,
    borderTopWidth: wide ? 0 : 1,
    borderColor: P.border,
    backgroundColor: daylight ? P.cardBg : readingRail ? P.railBg : W.surface,
  };

  const workTeam = (id: string | null) => id ? teamNames?.get(id) : t('studio.panoramaUngrouped');

  const label = (id: string | undefined, name: string) => {
    const person = id && byId.get(id);
    if (person) return person.member.displayName;
    return /^(?:node|n_[a-f0-9-]{8,}|node_[a-z0-9-]+)$/i.test(name) ? t('studio.workEmployee') : name;
  };

  // ── Mode B: Employee Inspector Drawer ──
  if (inspector) {
    const node = inspector.node;
    const historyPreview = studioHandoffPreview(inspector.records);
    const historyOpen = expandedHistory === node.nodeId;
    const history = externalSnapshot || historyOpen
      ? inspector.records.map(event => ({ event, count: 1 })) : historyPreview;
    // Layout buckets can group by role. Show the same actual affiliation as the roster.
    const affiliation = externalSnapshot ? inspector.groupName : workTeam(node.member.departmentId);
    const runtime = node.member.runtime?.trim();
    const brand = formatRuntimeBrandLabel(runtime);
    const teamAndRole = [affiliation, node.member.role].filter(Boolean).join(' · ')
      || (!brand && node.alias !== node.displayName ? node.alias : '');
    const font = daylight ? studioReadingFont : studioRailFont;
    const heading = { ...font, color: ink.textBright, fontSize: 15, lineHeight: 22, fontWeight: '600' } as const;
    const note = { ...font, color: W.secondary, fontSize: 13, lineHeight: 19 } as const;
    const section = { borderTopWidth: 1, borderColor: P.border, paddingTop: 15, gap: 8 };
    const statusBadgeColor = node.isFaulted ? P.fault : node.isWorkingLive ? W.success : W.secondary;
    const current = node.member.statusDetail?.trim();
    const primaryInk = daylight ? STUDIO_DAY.cardBg : P.railBg;

    return (
      <View testID={testID} style={[hudContainerStyle, { backgroundColor: daylight ? P.cardBg : P.railBg }]}>
        <ScrollView key={node.nodeId} style={{ flex: 1 }}
          contentContainerStyle={{ paddingHorizontal: wide && width >= 380 ? 22 : 16, paddingBottom: 24 }}>
        <View testID="studio-inspector-drawer" accessibilityLabel={t('studio.inspectorTitle')} style={{ gap: 16 }}>
          <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: spacing.sm }}>
            <Pressable testID="studio-inspector-back" accessibilityRole="button"
              onPress={() => onSelectMember(null)}
              style={({ pressed, hovered, focused }: InspectorInteraction) => ({
                flexDirection: 'row', alignItems: 'center', gap: 3, minHeight: 44,
                paddingHorizontal: 6, marginLeft: -8, borderRadius: radius.item,
                backgroundColor: pressed || hovered || focused ? P.cardHoverBg : undefined,
              })}>
              <Ionicons name="chevron-back" size={16} color={W.secondary} />
              <Text style={note}>{t('studio.inspectorBack')}</Text>
            </Pressable>
            {!!node.member.code && <Text style={[note, { flexShrink: 1 }]} numberOfLines={1}>{node.code}</Text>}
          </View>

          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12 }}>
            {node.member.progressMeasured || node.isFaulted ? (
              <StudioOpenArcAvatar
                alias={node.member.alias}
                avatarUrl={node.member.avatarUrl}
                size={72}
                strokeWidth={3}
                progressPct={node.progressPct}
                progressMeasured={node.member.progressMeasured}
                tone={node.tone}
                isFaulted={node.isFaulted}
                isSelected
                testIDPrefix="studio-inspector-arc"
              />
            ) : <StudioPortrait alias={node.member.alias} avatarUrl={node.member.avatarUrl} size={60} />}
            <View style={{ flex: 1, minWidth: 0, gap: 4 }}>
              <Text style={{ ...heading, fontSize: 20, lineHeight: 26 }} numberOfLines={2}>{node.displayName}</Text>
              {!!teamAndRole && <Text style={note} numberOfLines={2}>{teamAndRole}</Text>}
              <View style={{ flexDirection: 'row', alignItems: 'center', flexWrap: 'wrap', columnGap: 12, rowGap: 2 }}>
                <View style={{ flexDirection: 'row', alignItems: 'center', maxWidth: '100%', gap: 6 }}>
                  <View style={{ width: 7, height: 7, borderRadius: radius.pill, backgroundColor: statusBadgeColor }} />
                  <Text style={{ ...note, flexShrink: 1, color: node.isFaulted ? P.fault : W.label }} numberOfLines={2}>
                    {node.isFaulted
                      ? studioStreamLabel(node.member.faultReason) ?? `${t('studio.nodeFaulted')}${node.member.faultReason ? ` · ${node.member.faultReason}` : ''}`
                      : node.isWorkingLive
                        ? t('studio.nodeWorkingLive')
                        : (externalSnapshot && node.member.statusDetail) || t(node.member.status === 'online' ? 'studio.nodeStatusOnline' : 'studio.nodeStatusIdle')}
                  </Text>
                </View>
                {brand && (
                  <Text testID="studio-inspector-runtime" style={[note, { maxWidth: '100%' }]} numberOfLines={1} accessibilityLabel={runtime}>
                    {Platform.OS === 'web' ? createElement('span', { title: runtime }, brand) : brand}
                  </Text>
                )}
              </View>
            </View>
          </View>

          {!externalSnapshot && node.member.status === 'working' && (
            <Text testID="studio-inspector-current" style={{ ...font, color: current ? ink.text : W.secondary, fontSize: 15, lineHeight: 23 }}>
              {current || t(node.member.scheduled ? 'studio.orgScheduled' : 'studio.workNoTask')}
            </Text>
          )}
          {(onChat || onCall || onOpenFullChat) && !externalSnapshot && (() => {
            const tightActions = wide && width < 270;
            return (
              <View testID="studio-inspector-actions" style={{ gap: 8 }}>
                {(onChat || onCall) && (
                  <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
                    {onChat && (
                      <Pressable testID="studio-inspector-chat" accessibilityRole="button"
                        accessibilityLabel={t('studio.dispatchTo', { name: node.member.alias })} onPress={onChat}
                        style={({ pressed, hovered, focused }: InspectorInteraction) => ({
                          flex: 1, minWidth: 0, borderRadius: radius.control, minHeight: 44, paddingHorizontal: tightActions ? 8 : 12,
                          backgroundColor: daylight ? ink.blue : P.textBright, opacity: pressed ? .72 : hovered || focused ? .9 : 1,
                          flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: tightActions ? 5 : 7,
                        })}>
                        <Ionicons name="chatbubble-outline" size={16} color={primaryInk} />
                        <Text style={{ ...font, color: primaryInk, fontWeight: '600', fontSize: tightActions ? 13 : 14 }} numberOfLines={1}>
                          {t('studio.dispatch')}
                        </Text>
                      </Pressable>
                    )}
                    {onCall && (() => {
                      const matchesNode = activeCallNodeId === node.nodeId;
                      const callStatus: StudioCallStatus | null = matchesNode ? (activeCallStatus ?? 'connected') : null;
                      const isConnected = callStatus === 'connected';
                      const isDialing = callStatus === 'dialing';
                      const isFailed = callStatus === 'failed';
                      const bg = isConnected ? P.emeraldSoft : isFailed ? P.amberSoft : isDialing ? P.inputBg : daylight ? ink.blueSoft : P.cardElevatedBg;
                      const fg = isConnected ? W.success : isFailed ? W.attention : isDialing ? P.textSecondary : daylight ? ink.blue : P.text;
                      const iconName = isConnected ? 'call' : isFailed ? 'refresh-outline' : 'call-outline';
                      const labelKey = isConnected ? 'studio.call.connected' : isDialing ? 'studio.call.calling' : isFailed ? 'studio.call.retry' : 'studio.call.voiceCall';
                      return (
                        <Pressable testID="studio-inspector-call" accessibilityRole="button"
                          accessibilityLabel={t('studio.call.callNode', { name: node.displayName })}
                          accessibilityState={{ selected: isConnected }}
                          onPress={onCall}
                          style={({ pressed, hovered, focused }: InspectorInteraction) => ({
                            flex: 1, minWidth: 0, borderRadius: radius.control, minHeight: 44, paddingHorizontal: tightActions ? 8 : 12,
                            backgroundColor: pressed || hovered || focused ? P.cardHoverBg : bg,
                            flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: tightActions ? 5 : 7,
                          })}>
                          <Ionicons name={iconName} size={16} color={fg} />
                          <Text style={{ ...font, color: fg, fontWeight: '600', fontSize: tightActions ? 13 : 14 }} numberOfLines={1}>
                            {t(labelKey)}
                          </Text>
                        </Pressable>
                      );
                    })()}
                  </View>
                )}
                {onOpenFullChat && (
                  <Pressable testID="studio-inspector-open-full-chat" accessibilityRole="button"
                    accessibilityLabel={t('studio.openFullChatTo', { name: node.member.alias })}
                    {...(Platform.OS === 'web' ? { title: t('studio.openFullChat') } : {})}
                    onPress={onOpenFullChat}
                    style={({ pressed, hovered, focused }: InspectorInteraction) => ({
                      borderRadius: radius.control, minHeight: 40, paddingHorizontal: 12,
                      borderWidth: 1, borderColor: P.border,
                      backgroundColor: pressed || hovered || focused ? P.cardHoverBg : P.cardElevatedBg,
                      flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 7,
                    })}>
                    <Ionicons name="open-outline" size={16} color={W.accent} />
                    <Text style={{ ...font, color: P.text, fontWeight: '600', fontSize: 13 }} numberOfLines={1}>
                      {t('studio.openFullChat')}
                    </Text>
                  </Pressable>
                )}
              </View>
            );
          })()}

          {inspector.ownedTasks.length === 0 ? (
            <Text style={note}>{t('studio.inspectorTasksEmpty')}</Text>
          ) : (
            <View style={section}>
              <Text style={heading}>{t('studio.inspectorTasks', { count: inspector.ownedTasks.length })}</Text>
              {inspector.ownedTasks.slice(0, 5).map(task => (
                <Pressable
                  key={task.id}
                  testID={`studio-inspector-task-${task.id}`}
                  accessibilityRole="button"
                  onPress={() => onSelectBoardCard(task)}
                  style={({ pressed, hovered, focused }: InspectorInteraction) => ({
                    minHeight: 44, flexDirection: 'row', alignItems: 'center', gap: 8,
                    marginHorizontal: -8, paddingHorizontal: 8, paddingVertical: 5,
                    borderRadius: radius.item, backgroundColor: pressed || hovered || focused ? P.cardHoverBg : undefined,
                  })}
                >
                  <Text style={{ ...note, maxWidth: '25%' }} numberOfLines={1}>
                    {task.code || (task.seq ? `#${task.seq}` : task.priority)}
                  </Text>
                  <Text style={{ ...font, flex: 1, color: P.text, fontSize: 14, lineHeight: 21 }} numberOfLines={2}>
                    {task.title}
                  </Text>
                  {task.progressMeasured && <Text style={note}>{task.progressPct}%</Text>}
                  <Ionicons name="chevron-forward" size={15} color={W.secondary} />
                </Pressable>
              ))}
            </View>
          )}

          {/* Upstream / Downstream collaboration chain */}
          <View style={section}>
            {inspector.upstream.length === 0 && inspector.downstream.length === 0 ? (
              <Text style={note}>{t('studio.inspectorChainEmpty')}</Text>
            ) : (
              <>
                <Text style={heading}>{t('studio.inspectorChain')}</Text>
                {[
                  { label: t('studio.inspectorUpstream'), list: inspector.upstream },
                  { label: t('studio.inspectorDownstream'), list: inspector.downstream },
                ].map(row => (row.list.length > 0 ? (
                  <View key={row.label} style={{ flexDirection: 'row', alignItems: 'flex-start', gap: 10 }}>
                    <Text style={{ ...note, maxWidth: '35%', paddingTop: 10 }}>{row.label}</Text>
                    <View style={{ flex: 1, flexDirection: 'row', flexWrap: 'wrap', columnGap: 12 }}>
                      {row.list.map(peer => {
                        const person = byId.get(peer.nodeId)?.member;
                        return <Pressable
                          key={`${row.label}-${peer.nodeId}`}
                          accessibilityRole="button"
                          onPress={() => onSelectMember(peer.nodeId)}
                          style={({ pressed, hovered, focused }: InspectorInteraction) => ({
                            flexDirection: 'row', alignItems: 'center', gap: 6, minHeight: 40,
                            paddingHorizontal: 4, borderRadius: radius.item, maxWidth: '100%',
                            backgroundColor: pressed || hovered || focused ? P.cardHoverBg : undefined,
                          })}
                        >
                          {person && <StudioPersonMark alias={person.alias} avatarUrl={person.avatarUrl}
                            working={person.status === 'working'} offline={person.status === 'offline'} size={23} />}
                          <Text numberOfLines={1} style={{ ...font, color: P.text, fontSize: 14, flexShrink: 1 }}>{peer.displayName}</Text>
                          <Text style={note}>×{peer.weight}</Text>
                        </Pressable>;
                      })}
                    </View>
                  </View>
                ) : null))}
              </>
            )}
          </View>

          <View style={section}>
            {inspector.records.length > 0 && (
              <Text style={heading}>{t('studio.inspectorRecords', { count: inspector.records.length })}</Text>
            )}
            {inspector.records.length === 0 ? (
              <Text style={note}>{t('studio.inspectorRecordsEmpty')}</Text>
            ) : history.map(({ event: rec, count }) => (
              <View
                testID={`studio-record-${rec.id}`}
                key={rec.id}
                style={{ paddingVertical: 5, gap: 4 }}
              >
                <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
                  <Text style={{ ...note, color: W.label, fontWeight: '500', flex: 1 }} numberOfLines={2}>
                    {rec.source === 'external'
                      ? t(RECORD_LABELS[rec.action]) + ' · ' + rec.peerLabel
                      : t(FLOW_LABELS[rec.phase]) + (count > 1 ? ' ×' + count : '') + ' · '
                        + label(rec.sourceId, rec.fromLabel) + ' → ' + label(rec.targetId, rec.toLabel)}
                  </Text>
                  {rec.timeLabel ? (
                    <Text style={{ ...note, fontSize: 12 }}>{rec.timeLabel}</Text>
                  ) : null}
                </View>
                {!!rec.summary && <HandoffSummary summary={rec.summary} />}
              </View>
            ))}
            {!externalSnapshot && historyPreview.length < inspector.records.length ? (
              <Pressable testID="studio-records-expand" accessibilityRole="button" accessibilityState={{ expanded: historyOpen }} aria-expanded={historyOpen}
                style={{ minHeight: 40, justifyContent: 'center' }} onPress={() => setExpandedHistory(historyOpen ? null : node.nodeId)}>
                <Text style={{ ...note, color: W.accent, textAlign: 'center' }}>
                  {historyOpen ? t('studio.workCollapse') : t('studio.workMoreEvents', { count: inspector.records.length })}
                </Text>
              </Pressable>
            ) : null}
          </View>
        </View>
        </ScrollView>
      </View>
    );
  }

  // Short previews keep the work, its owners and recent handoffs together.
  // A docked foldable rail can be only 224 dp. Give the chart the space
  // beside the count instead of squeezing it next to the longer caption.
  const narrowRail = readingRail && wide && width < 300;
  const gutter = roomy ? 22 : narrowRail ? 12 : 16;
  const trend = activity?.peak ? (
    <View accessible testID="studio-minute-trend" style={{ flex: 1 }}
      accessibilityLabel={t('studio.hudMinuteCounts', { counts: activity.counts.join(', ') })}>
      <MinuteTrend counts={activity.counts} peak={activity.peak} compact={narrowRail} color={degraded ? W.attention : daylight ? ink.cyan : W.bar} />
    </View>
  ) : null;
  const railFont = readingRail && !daylight ? studioRailFont : studioReadingFont;
  const actionStyle = { ...railFont, color: P.textSecondary, fontSize: roomy ? 13 : 12, fontWeight: '400' } as const;
  const titleStyle = { ...railFont, color: ink.text, flexShrink: 1, fontSize: roomy ? 17 : readingRail ? 16 : 13, fontWeight: '600', lineHeight: 24 } as const;
  const compactCard = readingRail
    ? { paddingTop: roomy ? 20 : 15, paddingBottom: roomy ? 14 : 10, gap: 8, borderBottomWidth: 1, borderBottomColor: P.borderSubtle }
    : { ...glassCardStyle, paddingVertical: 12, gap: 8 };
  const switcher = (rows: typeof peers, quick = false) => rows.length > 0 && onEnterTeam ? (
    <View testID={quick ? 'studio-quick-teams' : 'studio-other-teams'}
      accessibilityLabel={t('studio.otherGroups')}
      style={quick ? { marginTop: 12 } : compactCard}>
      {!quick && <Text style={titleStyle}>{t('studio.otherGroups')}</Text>}
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'space-between', rowGap: 3 }}>
        {rows.map(group => {
          const active = group.id === team?.id;
          return (
            <Pressable key={group.id} testID={`studio-peer-${group.id}`} accessibilityRole="button"
              disabled={active} accessibilityLabel={group.name} accessibilityState={{ selected: active, disabled: active }}
              onPress={() => onEnterTeam(group.id)}
              style={({ pressed, hovered, focused }: { pressed: boolean; hovered?: boolean; focused?: boolean }) => ({
                width: '49%', gap: 4, flexDirection: 'row', alignItems: 'center', minHeight: wide ? 36 : 44,
                borderWidth: 1, borderColor: focused ? W.activeBorder : 'transparent', paddingHorizontal: 9,
                backgroundColor: active ? W.activeBg : pressed || hovered ? P.cardHoverBg : 'transparent',
                borderRadius: radius.item,
              })}>
              <Text numberOfLines={1} style={{ flex: 1, color: active ? W.accent : W.label,
                fontSize: 13, fontWeight: active ? '600' : '500' }}>{group.name}</Text>
              <Ionicons name={active ? 'checkmark' : 'chevron-forward'} size={14} color={active ? W.accent : P.textMuted} />
            </Pressable>
          );
        })}
      </View>
    </View>
  ) : null;

  const working = !externalSnapshot && active.length > 0 ? (
    <View testID="studio-working-now" style={compactCard}>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 7 }}>
        <Text style={titleStyle}>{t(degraded ? 'studio.lastWorking' : 'studio.workNow')}</Text>
        <Text dense style={{ ...railFont, color: degraded ? W.attention : daylight ? W.success : P.textSecondary, fontWeight: '500',
          ...(daylight && !degraded && { backgroundColor: P.emeraldSoft, borderRadius: radius.item, paddingHorizontal: 7 }),
          fontSize: 14, lineHeight: 22, fontVariant: ['tabular-nums'] }}>{active.length}</Text>
        <View style={{ flex: 1 }} />
        {active.length > previewSize ? (
          <Pressable testID="studio-working-expand" accessibilityRole="button" accessibilityState={{ expanded: showRoster }} aria-expanded={showRoster}
            hitSlop={6} onPress={() => setShowRoster(value => !value)}
            style={{ flexDirection: 'row', alignItems: 'center', gap: 4, minHeight: 24 }}>
            <Text style={actionStyle}>{showRoster ? t('studio.workCollapse') : t('studio.workShowMore', { count: active.length - previewSize })}</Text>
            {readingRail && <Ionicons name={showRoster ? 'chevron-up' : 'chevron-down'} color={W.secondary} size={13} />}
          </Pressable>
        ) : null}
      </View>
      <View>
        {(showRoster ? active : active.slice(0, previewSize)).map(({ member, nodeId }, index) => {
          const group = workTeam(member.departmentId);
          const detail = member.statusDetail?.trim() || t(member.scheduled ? 'studio.orgScheduled' : 'studio.workNoTask');
          return (
            <Pressable key={nodeId} testID={`studio-working-${nodeId}`} accessibilityRole="button"
              onPress={() => onLocateMember(nodeId)}
              style={({ pressed, hovered, focused }: { pressed: boolean; hovered?: boolean; focused?: boolean }) => ({
                flexDirection: 'row', alignItems: 'center', gap: 11, minHeight: roomy ? 62 : 56, paddingVertical: 7,
                borderTopWidth: !readingRail && index ? 1 : 0, borderTopColor: P.borderSubtle,
                ...(readingRail && { marginHorizontal: -7, paddingHorizontal: 7, borderRadius: radius.item }),
                backgroundColor: pressed || hovered || focused ? P.cardHoverBg : 'transparent',
              })}>
              {degraded ? (
                <View style={{ width: 28, height: 28, borderRadius: radius.item, alignItems: 'center', justifyContent: 'center',
                  backgroundColor: P.amberSoft }}>
                  <Ionicons name="pulse" size={16} color={W.attention} />
                </View>
              ) : <StudioPersonMark alias={member.alias} avatarUrl={member.avatarUrl} size={roomy ? 38 : readingRail ? 34 : 30} working />}
              <View style={{ flex: 1, minWidth: 0, gap: 3 }}>
                <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
                  <Text dense numberOfLines={1} style={{ ...railFont, color: ink.text, fontSize: roomy ? 15 : 14, lineHeight: 21,
                    fontWeight: '500', flex: 1 }}>{member.displayName}</Text>
                  {group && !member.displayName.startsWith(group + '·') ? (
                    <Text dense numberOfLines={1} style={{ ...railFont, maxWidth: '43%', color: P.textMuted, fontSize: 12, lineHeight: 18 }}>{group}</Text>
                  ) : null}
                </View>
                <Text dense numberOfLines={showRoster ? 3 : 1} style={{ ...railFont, color: member.statusDetail?.trim() ? ink.textSecondary : ink.textMuted, fontWeight: '400', fontSize: roomy ? 14 : 13, lineHeight: 21 }}>{detail}</Text>
              </View>
            </Pressable>
          );
        })}
      </View>
    </View>
  ) : null;

  const stream = (
    <View
      testID="studio-hud-stream"
      style={readingRail ? { ...compactCard, borderBottomWidth: peers.length > 0 || degraded ? 1 : 0 } : compactCard}
    >
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
        <Text style={titleStyle}>{t('studio.hudStreamTitle')}</Text>
        <View style={{ flex: 1 }} />
        {!externalSnapshot && preview.length < visibleFeed.length ? (
          <Pressable testID="studio-handoffs-expand" accessibilityRole="button" accessibilityState={{ expanded: showFeed }} aria-expanded={showFeed}
            accessibilityLabel={showFeed ? t('studio.workCollapse') : t('studio.workMoreEvents', { count: visibleFeed.length })}
            hitSlop={6} onPress={() => setShowFeed(value => !value)}
            style={{ flexDirection: 'row', alignItems: 'center', gap: 4, minHeight: 24 }}>
            <Text style={actionStyle}>{showFeed ? t('studio.workCollapse') : t('studio.hudAll')}</Text>
            {readingRail && <Ionicons name={showFeed ? 'chevron-up' : 'chevron-down'} color={W.secondary} size={13} />}
          </Pressable>
        ) : visibleFeed.length > 0 ? (
          <Text style={{ color: W.secondary, fontSize: 11 }}>{t('studio.hudStreamCount', { count: visibleFeed.length })}</Text>
        ) : null}
      </View>
      {visibleFeed.length === 0 ? (
        <Text style={{ color: W.secondary, fontSize: 12 }}>{t('studio.hudStreamEmpty')}</Text>
      ) : (
        <View style={{ marginHorizontal: readingRail ? -7 : -4 }}>
          {feedRows.map(({ event: ev, count }, index) => {
            const target = [ev.targetId, ev.sourceId].find(id => id && byId.has(id)) ?? null;
            // The feed resolves the direction of replies and deliveries. Match its
            // endpoints, including for people whose display names are identical.
            const source = ev.sourceId ? byId.get(ev.sourceId)?.member : undefined;
            const recipient = ev.targetId ? byId.get(ev.targetId)?.member : undefined;
            const from = label(ev.sourceId, ev.fromLabel);
            const to = label(ev.targetId, ev.toLabel);
            const phase = t(FLOW_LABELS[ev.phase]) + (count > 1 ? ' ×' + count : '');
            return (
              <Pressable key={ev.id} testID={`studio-event-${ev.id}`}
                accessibilityRole={target ? 'button' : undefined} disabled={!target}
                accessibilityLabel={[`${from} → ${to}`, phase, ev.timeLabel, ev.summary].filter(Boolean).join(' · ')}
                onPress={() => target && onLocateMember(target)}
                style={({ pressed, hovered, focused }: { pressed: boolean; hovered?: boolean; focused?: boolean }) => ({
                  borderTopWidth: !readingRail && index ? 1 : 0, borderTopColor: P.borderSubtle,
                  backgroundColor: target && (pressed || hovered || focused) ? P.cardHoverBg : 'transparent',
                  paddingVertical: readingRail ? 0 : 8, paddingHorizontal: readingRail ? 7 : 4, minHeight: 60, borderRadius: radius.item,
                })}>
                <StudioHandoffLine event={ev} phase={phase} source={source} recipient={recipient}
                  from={from} to={to} roomy={roomy} narrowRail={narrowRail} compact={!readingRail} expanded={showFeed} timeline={readingRail} />
              </Pressable>
            );
          })}
        </View>
      )}
    </View>
  );
  const showCommits = externalSnapshot?.pulseUnit === 'commits';
  const hasLedger = externalSnapshot && (testSummary || [
    externalSnapshot.totalCommits, externalSnapshot.totalMerges, externalSnapshot.totalHandoffs,
    externalSnapshot.totalFiles, externalSnapshot.totalArtifacts,
  ].some(value => value != null));
  const ledgerCells = hasLedger
    ? [
      { key: 'commits', label: t('studio.hudCommits'), value: String(externalSnapshot.totalCommits ?? '—') },
      externalSnapshot.totalMerges != null
        ? { key: 'merges', label: t('studio.hudMerges'), value: String(externalSnapshot.totalMerges) }
        : { key: 'handoffs', label: t('studio.hudHandoffs'), value: String(externalSnapshot.totalHandoffs ?? '—') },
      externalSnapshot.totalFiles != null
        ? { key: 'files', label: t('studio.hudFiles'), value: String(externalSnapshot.totalFiles) }
        : { key: 'artifacts', label: t('studio.hudArtifacts'), value: String(externalSnapshot.totalArtifacts ?? '—') },
      ...(testSummary
        ? [{
          key: 'tests',
          label: t('studio.hudTestSuites'),
          value: String(testSummary.count),
        }]
        : []),
    ]
    : requirements.length === 0 ? [
      { key: 'members', label: t('studio.teamMembers'), value: String(metrics.totalMembers) },
      { key: 'ready', label: t('studio.teamReady'), value: String(Math.max(0, metrics.onlineCount - metrics.workingCount)) },
      { key: 'working', label: t('studio.nodeWorkingLive'), value: String(metrics.workingCount) },
    ] : [
      { key: 'online', label: t('studio.hudOnline'), value: wide && width < 400 ? String(metrics.onlineCount) : `${metrics.onlineCount}/${metrics.totalMembers}` },
      { key: 'active', label: t('studio.hudActiveReqs'), value: String(metrics.activeItems) },
      { key: 'done', label: t('studio.hudDoneReqs'), value: String(metrics.doneItems) },
    ];

  return (
    <View
      testID={testID}
      style={hudContainerStyle}
      onLayout={({ nativeEvent: { layout } }) => {
        const next = Math.round(layout.height);
        if (next > 0) setMeasuredHeight(prev => (Math.abs(prev - next) >= 8 ? next : prev));
      }}
    >
      <ScrollView
        ref={scrollRef} testID="studio-feed-scroll" scrollEventThrottle={16}
        onScroll={({ nativeEvent: { contentOffset } }) => {
          const y = contentOffset.y;
          if ((y > 12) !== !!anchor) setAnchor(prev => scrollFeed(prev, latestFeed, y));
        }}
        style={{ flex: 1 }}
        contentContainerStyle={readingRail ? { paddingHorizontal: gutter, paddingBottom: 20 }
          : { padding: wide && width >= 400 ? 14 : 12, gap: 10, paddingBottom: 18 }}
      >
      {/* The dock already shows open and closed task counts. Keep the live rail
          about people and handoffs, with the full numbers under Team details. */}
      {readingRail && activity ? (
        <View testID="studio-hud-ledger" style={{ paddingTop: gutter, paddingBottom: roomy ? 18 : 14, gap: 10,
          borderBottomWidth: 1, borderBottomColor: P.borderSubtle }}>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: roomy ? 17 : 12 }}>
            <View style={{ gap: 5 }}>
              <Text dense style={{ ...railFont, fontSize: roomy ? 13 : 12, color: P.textSecondary }}>{t('studio.hudStaffOnline')}</Text>
              <View style={{ flexDirection: 'row', alignItems: 'baseline', gap: 5 }}>
                <Text dense style={{ ...railFont, fontSize: roomy ? 26 : 22, color: P.text,
                  fontVariant: ['tabular-nums'], fontWeight: '500', ...(daylight && { color: ink.text }) }}>{metrics.onlineCount}</Text>
                <Text dense style={{ ...railFont, fontSize: 13, color: P.textSecondary,
                  fontVariant: ['tabular-nums'] }}>/ {metrics.totalMembers}</Text>
              </View>
            </View>
            <View style={{ height: 36, width: 1, backgroundColor: W.line }} />
            <View testID="studio-hud-pulse" style={{ flex: 1, minWidth: 0, flexDirection: 'row', alignItems: 'center', gap: 8 }}>
              <View testID="studio-hud-pulse-live-bar" style={{ gap: 5, flexShrink: 1, flexGrow: narrowRail ? 1 : 0 }}>
                <Text dense style={{ ...railFont, fontSize: roomy ? 13 : 12, color: P.textSecondary }}>
                  {t('studio.hudMinutes', { count: activity.counts.length })}
                </Text>
                <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
                  <Text dense accessibilityLabel={activity.total ? t('studio.hudStreamCount', { count: activity.total }) : t('studio.hudNoRecords')}
                    style={{ ...railFont, color: daylight && activity.total && !degraded ? ink.blue : P.text, fontVariant: ['tabular-nums'],
                      fontSize: activity.total ? (roomy ? 26 : 22) : 14, fontWeight: '500' }}>
                    {activity.total || t('studio.hudNoRecords')}
                  </Text>
                  {narrowRail && trend}
                </View>
              </View>
              {!narrowRail && trend}
            </View>
          </View>
          {degraded && <Text style={{ color: W.attention, fontSize: 12 }}>{t('studio.hudOrgCardPartial')}</Text>}
        </View>
      ) : (
      <View testID="studio-hud-ledger" style={glassCardStyle}>
        <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
          <Text style={titleStyle}>
            {t(hasLedger ? 'studio.hudDeliveryTitle' : team ? 'studio.teamOverview' : 'studio.hudTitle')}
          </Text>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
            <View style={{ width: 6, height: 6, borderRadius: radius.pill, backgroundColor: degraded ? W.attention : W.success }} />
            <Text style={{ color: degraded ? W.attention : W.secondary, fontSize: 11, fontWeight: '500', letterSpacing: 0.4 }}>
              {degraded ? t('studio.hudOrgCardPartial') : 'LIVE'}
            </Text>
          </View>
        </View>
        <View style={{ flexDirection: 'row', paddingVertical: 2 }}>
          {ledgerCells.map((cell, idx) => (
            <View
              key={cell.key}
              style={{
                flex: 1,
                minWidth: 0,
                paddingHorizontal: 4,
                borderLeftWidth: idx === 0 ? 0 : 1,
                borderLeftColor: W.line,
                alignItems: 'center',
                gap: 4,
              }}
            >
              <Text
                style={{
                  color: P.textBright,
                  fontSize: wide && width >= 400 ? 23 : 21,
                  fontVariant: ['tabular-nums'],
                  fontWeight: '600',
                }}
                numberOfLines={1}
              >
                {cell.value}
              </Text>
              <Text dense style={{ color: W.secondary, fontSize: 12 }} numberOfLines={1}>
                {cell.label}
              </Text>
            </View>
          ))}
        </View>
        {activity ? (
          <View testID="studio-hud-pulse" style={{ borderTopWidth: 1, borderTopColor: W.line, paddingTop: 9, gap: 6 }}>
            <View testID="studio-hud-pulse-live-bar" style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}>
              <Text style={{ color: W.secondary, fontSize: 12 }}>{t('studio.hudMinutes', { count: activity.counts.length })}</Text>
              <Text style={{ color: W.label, fontSize: 12, fontVariant: ['tabular-nums'] }}>
                {activity.total ? t('studio.hudStreamCount', { count: activity.total }) : t('studio.hudNoRecords')}
              </Text>
            </View>
            {activity.peak > 0 && (
              <View accessible accessibilityLabel={t('studio.hudMinuteCounts', { counts: activity.counts.join(', ') })}
                style={{ flexDirection: 'row', alignItems: 'flex-end', height: 34, gap: 4 }}>
                {activity.counts.map((count, i) => (
                  <View key={i} style={{
                    flex: 1, height: count ? Math.max(4, Math.round(count / activity.peak * 34)) : 2,
                    borderTopLeftRadius: radius.mark, borderTopRightRadius: radius.mark,
                    backgroundColor: count === 0 ? W.line : count === activity.peak ? W.accent : W.bar,
                  }} />
                ))}
              </View>
            )}
          </View>
        ) : null}
      </View>
      )}

      {switcher(quickPeers, true)}
      {working}
      {!externalSnapshot && visibleFeed.length > 0 ? stream : null}

      {/* The external adapter can supply the full eight-hour history. */}
      {pulse && (
      <View
        testID="studio-hud-pulse"
        style={glassCardStyle}
      >
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', gap: 6 }}>
          <Text style={{ color: P.text, fontSize: 13, fontWeight: '600' }}>
            {t(showCommits ? 'studio.hudCommitPulse' : 'studio.hudPulseTitle')}
          </Text>
          {pulse.peakHours.length > 0 ? (
            <Text testID="studio-hud-pulse-peak" style={{ color: W.accent, fontSize: 11, fontVariant: ['tabular-nums'] }}>
              {t('studio.hudPulsePeak', { hour: pulse.peakHours[0].replace(/:00$/, ''), count: pulse.maxCount })}
            </Text>
          ) : null}
        </View>

        <View style={{ flexDirection: 'row', alignItems: 'flex-end', height: 91, gap: 6 }}>
          {pulse.buckets.map(b => {
            const barH = pulse.maxCount > 0 && b.count > 0
              ? Math.max(3, Math.round((b.count / pulse.maxCount) * 52))
              : 1;
            const barColor = b.count === 0 ? W.line : b.isPeak ? W.accent : W.bar;
            return (
              <View key={b.hour} style={{ flex: 1, alignItems: 'center', gap: 4 }}>
                {b.count > 0 ? (
                  <Text fixedSize style={{ color: b.isPeak ? P.text : W.label, fontSize: 11, fontWeight: '500', fontVariant: ['tabular-nums'] }}>
                    {b.count}
                  </Text>
                ) : (
                  <View style={{ height: 13 }} />
                )}
                <View
                  style={{
                    width: '62%',
                    maxWidth: 24,
                    height: barH,
                    borderTopLeftRadius: radius.mark,
                    borderTopRightRadius: radius.mark,
                    backgroundColor: barColor,
                  }}
                />
                <Text fixedSize style={{ color: b.isPeak ? W.accent : W.secondary, fontSize: 11, fontVariant: ['tabular-nums'] }}>{b.hour}</Text>
              </View>
            );
          })}
        </View>

        <View
          testID="studio-hud-pulse-live-bar"
          style={{
            flexDirection: 'row',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: 8,
          }}
        >
          <Text style={{ color: P.textSecondary, fontSize: 11, fontWeight: '500' }} numberOfLines={1}>
            {t(showCommits ? 'studio.hudCommitSummary' : 'studio.hudPulseLiveSummary', { count: pulse.totalEvents })}
          </Text>
          <Ionicons name="pulse-outline" size={14} color={W.secondary} />
        </View>
      </View>
      )}

      {switcher(peers)}

      {/* Card 3: Real Live Dual-Screen Output (MES mode) / Explicit Status / Refined 2x2 Org & Service Status Cards */}
      {dualScreens.length > 0 ? (
        <View
          testID="studio-hud-screens"
          style={glassCardStyle}
        >
          <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 6 }}>
            <Text style={{ color: P.textBright, fontSize: 13, fontWeight: '600' }}>
              {t('studio.hudScreensTitle')}
            </Text>
            <View style={{ paddingHorizontal: 8, paddingVertical: 2, borderRadius: radius.pill, borderWidth: 1, borderColor: P.emeraldBorder, backgroundColor: P.emeraldSoft }}>
              <Text style={{ color: P.emerald, fontSize: 11, fontWeight: '600' }}>
                {t('studio.hudScreensMeta', { screens: pages.length })}
              </Text>
            </View>
          </View>
          <View style={{ flexDirection: 'row', gap: 8 }}>
            {dualScreens.map(page => (
              <LiveScreenThumbnailCard
                key={page.id}
                page={page}
                baseUrl={externalSnapshot?.baseUrl}
                isLiveUpdated={Boolean(latestChanged?.triggeredByEvent && latestChanged.page.id === page.id)}
                onRetry={onRetryExternal}
                onOpen={() => onOpenScreenPreview(page)}
              />
            ))}
          </View>
        </View>
      ) : externalStatus === 'loading' ? (
        <View
          testID="studio-hud-screens-loading"
          style={[glassCardStyle, { flexDirection: 'row', alignItems: 'center' }]}
        >
          <ActivityIndicator size="small" color={P.cyan} />
          <Text style={{ color: P.textSecondary, fontSize: 12 }}>{t('studio.hudScreenLoading')}</Text>
        </View>
      ) : externalStatus === 'empty' || externalStatus === 'unauthorized' || externalStatus === 'offline' ? (
        <View
          testID={`studio-hud-screens-${externalStatus}`}
          style={glassCardStyle}
        >
          <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 6 }}>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6, flex: 1 }}>
              <Ionicons
                name={externalStatus === 'unauthorized' ? 'lock-closed-outline' : externalStatus === 'empty' ? 'desktop-outline' : 'cloud-offline-outline'}
                size={15}
                color={externalStatus === 'empty' ? P.textMuted : P.amber}
              />
              <Text style={{ color: P.textBright, fontSize: 13, fontWeight: '600' }} numberOfLines={1}>
                {t('studio.hudScreensTitle')}
              </Text>
            </View>
            {onRetryExternal ? (
              <Pressable
                testID="studio-hud-screens-retry"
                accessibilityRole="button"
                onPress={onRetryExternal}
                hitSlop={5}
                style={({ pressed }) => ({
                  paddingHorizontal: 10,
                  paddingVertical: 4,
                  borderRadius: radius.pill,
                  borderWidth: 1,
                  borderColor: P.cyanBorder,
                  backgroundColor: pressed ? P.cardHoverBg : P.cyanSoft,
                })}
              >
                <Text style={{ color: P.cyan, fontSize: 11, fontWeight: '600' }}>{t('studio.hudScreenRetry')}</Text>
              </Pressable>
            ) : null}
          </View>
          <View style={{ padding: 10, borderRadius: radius.item, backgroundColor: P.insetBg, borderWidth: 1, borderColor: P.borderSubtle }}>
            <Text style={{ color: P.textSecondary, fontSize: 12, lineHeight: 17 }}>
              {t(
                externalStatus === 'unauthorized'
                  ? 'studio.hudScreenUnauthorized'
                  : externalStatus === 'empty'
                    ? 'studio.hudScreenEmpty'
                    : 'studio.hudScreenOffline',
              )}
            </Text>
          </View>
        </View>
      ) : readingRail ? (
        degraded ? (
          <View
            testID="studio-hud-degraded-notice"
            style={{
              marginTop: 10,
              paddingHorizontal: 12,
              paddingVertical: 9,
              borderRadius: radius.item,
              borderWidth: 1,
              borderColor: P.amberBorder,
              backgroundColor: P.amberSoft,
              flexDirection: 'row',
              alignItems: 'center',
              gap: 8,
            }}
          >
            <Ionicons name="alert-circle-outline" size={14} color={W.attention} />
            <Text style={{ flex: 1, color: W.attention, fontSize: 12, lineHeight: 17 }}>
              {t('studio.errorHint')}
            </Text>
          </View>
        ) : null
      ) : (
        <View
          testID="studio-hud-org-status"
          style={glassCardStyle}
        >
          <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 6 }}>
            <Text style={{ color: P.textBright, fontSize: 13, fontWeight: '600' }}>
              {t('studio.hudOrgStatusTitle')}
            </Text>
            <Text style={{ color: W.secondary, flexShrink: 1, fontSize: 11 }} numberOfLines={1}>
              {orgLabel}
            </Text>
          </View>

          <View testID="studio-summary-details" style={{ flexDirection: 'row', flexWrap: 'wrap', rowGap: 12 }}>
            {[
              {
                key: 'groups',
                title: t('studio.hudOrgCardGroups'),
                val: `${topology.groups.length}`,
              },
              {
                key: 'links',
                title: t('studio.hudOrgCardLinks'),
                val: `${topology.links.filter(edge => edge.action !== 'hierarchy').length}`,
              },
              {
                key: 'events',
                title: t('studio.hudOrgCardEvents'),
                val: `${liveFlowEvents.length}`,
              },
              {
                key: 'sync',
                title: t('studio.hudOrgCardSync'),
                val: t(degraded ? 'studio.hudOrgCardPartial' : 'studio.hudOrgCardSyncOk'),
              },
            ].map((card, index) => (
              <View
                key={card.key}
                style={{
                  width: '50%',
                  flexDirection: 'row',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  paddingLeft: index % 2 ? 12 : 0,
                  paddingRight: index % 2 ? 0 : 12,
                  borderLeftWidth: index % 2,
                  borderLeftColor: W.line,
                  gap: 6,
                }}
              >
                <Text style={{ flex: 1, color: W.secondary, fontSize: 12 }} numberOfLines={1}>{card.title}</Text>
                <Text
                  style={{
                    color: card.key === 'sync' ? (degraded ? W.attention : W.success) : P.text,
                    fontVariant: ['tabular-nums'],
                    fontSize: 12,
                    fontWeight: '600',
                    maxWidth: '70%',
                  }}
                  numberOfLines={1}
                >
                  {card.val}
                </Text>
              </View>
            ))}
          </View>
        </View>
      )}

      {externalSnapshot || visibleFeed.length === 0 ? stream : null}
      </ScrollView>
      {unread > 0 && (
        <Pressable testID="studio-feed-unread" accessibilityRole="button" accessibilityLabel={unreadLabel}
          accessibilityLiveRegion="polite" onPress={() => scrollRef.current?.scrollTo({ y: 0, animated: true })}
          style={({ pressed }) => ({
            position: 'absolute', top: 10, alignSelf: 'center', minHeight: 44, minWidth: 44,
            paddingHorizontal: 16, borderRadius: radius.pill, backgroundColor: W.accent,
            flexDirection: 'row', gap: 6, alignItems: 'center', justifyContent: 'center',
            transform: [{ scale: pressed ? 0.98 : 1 }],
          })}>
          <Ionicons name="arrow-up" size={16} color={W.surface} />
          <Text style={{ color: W.surface, fontSize: 14, fontWeight: '600' }}>{unreadLabel}</Text>
        </Pressable>
      )}
    </View>
  );
}
