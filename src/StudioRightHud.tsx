// Studio activity, live screens and the selected member's work share one rail.
import { createElement, memo, useMemo } from 'react';
import { ActivityIndicator, Platform, Pressable, ScrollView, View } from 'react-native';
import { useStudioFrame } from './use-studio-frame';
import { Ionicons } from './icons';
import { useTranslation } from './i18n-react';
import './i18n-studio';
import { StudioOpenArcAvatar } from './StudioTopologyCanvas';
import type { OrgLiveFlowEvent } from './org-live-flow';
import type { StudioTopologyLayout } from './studio-canvas-model';
import {
  buildEmployeeInspectorData,
  buildSafeScreenPageUrl,
  buildStudioHandoffFeed,
  buildStudioHourlyPulse,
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
import { STUDIO_PALETTE } from './studio-palette';
import { radius, spacing } from './theme';
import { Text } from './ui-text';

const P = STUDIO_PALETTE;

export interface StudioRightHudProps {
  testID?: string;
  width: number;
  wide: boolean;
  degraded: boolean;
  orgLabel: string;
  topology: StudioTopologyLayout;
  requirements: readonly StudioRequirementItem[];
  liveFlowEvents: readonly OrgLiveFlowEvent[];
  metrics: StudioMetrics;
  externalSnapshot: StudioExternalSnapshot | null;
  externalStatus?: StudioExternalAdapterStatus;
  onRetryExternal?: () => void;
  selectedMemberId: string | null;
  onSelectMember: (nodeId: string | null) => void;
  onSelectBoardCard: (item: StudioRequirementItem) => void;
  onOpenScreenPreview: (page: StudioExternalPageRef) => void;
}

const RECORD_LABELS = {
  dispatch: 'studio.recordDispatch',
  ack: 'studio.recordAck',
  push_branch: 'studio.recordPush',
  merge: 'studio.recordMerge',
} as const;

const glassCardStyle = {
  backgroundColor: P.cardBg,
  borderRadius: radius.control,
  borderWidth: 1,
  borderColor: P.border,
  padding: 14,
  gap: 11,
  ...(Platform.OS === 'web'
    ? ({ boxShadow: '0 4px 18px rgba(0, 0, 0, 0.30), inset 0 1px 0 rgba(255, 255, 255, 0.04)' } as any)
    : null),
} as const;

const LEDGER_VALUE_COLORS = [P.cyan, P.emerald, P.amber, P.purple] as const;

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
  wide,
  degraded,
  externalStatus = 'idle',
  onRetryExternal,
  orgLabel,
  topology,
  requirements,
  liveFlowEvents,
  metrics,
  externalSnapshot,
  selectedMemberId,
  onSelectMember,
  onSelectBoardCard,
  onOpenScreenPreview,
}: StudioRightHudProps) {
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
    () => buildStudioHourlyPulse({ liveFlowEvents, externalSnapshot }),
    [liveFlowEvents, externalSnapshot],
  );

  const visibleFeed = useMemo(
    () => buildStudioHandoffFeed({
      liveFlowEvents,
      externalSnapshot,
      limit: 16,
    }),
    [liveFlowEvents, externalSnapshot],
  );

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
    backgroundColor: P.panelBg,
  };

  // ── Mode B: Employee Inspector Drawer ──
  if (inspector) {
    const node = inspector.node;
    const statusBadgeColor = node.isFaulted
      ? P.fault
      : node.isWorkingLive
        ? P.emerald
        : P.cyan;

    return (
      <View testID={testID} style={hudContainerStyle}>
        <ScrollView
          style={{ flex: 1 }}
          contentContainerStyle={{ padding: 14, gap: 12 }}
        >
        <View testID="studio-inspector-drawer" style={{ gap: 12 }}>
          <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: spacing.sm }}>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
              <Ionicons name="person-circle-outline" size={16} color={P.cyan} />
              <Text style={{ color: P.textBright, fontSize: 13, fontWeight: '600' }}>
                {t('studio.inspectorTitle')}
              </Text>
            </View>
            <Pressable
              testID="studio-inspector-back"
              accessibilityRole="button"
              onPress={() => onSelectMember(null)}
              style={({ pressed }) => ({
                flexDirection: 'row',
                alignItems: 'center',
                gap: 4,
                paddingHorizontal: 10,
                paddingVertical: 4,
                borderRadius: radius.pill,
                borderWidth: 1,
                borderColor: P.borderBright,
                backgroundColor: pressed ? P.cardHoverBg : P.cardBg,
              })}
            >
              <Ionicons name="arrow-back" size={12} color={P.cyan} />
              <Text style={{ color: P.text, fontSize: 11, fontWeight: '500' }}>
                {t('studio.inspectorBack')}
              </Text>
            </Pressable>
          </View>

          {/* Identity hero card */}
          <View
            style={{
              flexDirection: 'row',
              alignItems: 'center',
              gap: spacing.md,
              padding: 12,
              borderRadius: radius.control,
              borderWidth: 1,
              borderColor: node.isFaulted ? P.faultBorder : P.cyanBorder,
              backgroundColor: P.cardBg,
            }}
          >
            <StudioOpenArcAvatar
              alias={node.alias}
              avatarUrl={node.member.avatarUrl}
              size={74}
              strokeWidth={4.5}
              progressPct={node.progressPct}
              tone={node.tone}
              isFaulted={node.isFaulted}
              isSelected
              testIDPrefix="studio-inspector-arc"
            />
            <View style={{ flex: 1, minWidth: 0, gap: 4 }}>
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
                <Text style={{ color: P.textBright, fontSize: 15, fontWeight: '600' }} numberOfLines={1}>
                  {node.displayName}
                </Text>
                <View style={{ paddingHorizontal: 6, paddingVertical: 1, borderRadius: radius.mark, backgroundColor: P.cyanSoft, borderWidth: 1, borderColor: P.cyanBorder }}>
                  <Text style={{ color: P.cyan, fontSize: 11, fontWeight: '600' }}>{node.code}</Text>
                </View>
              </View>
              <Text style={{ color: P.textSecondary, fontSize: 11 }} numberOfLines={1}>
                {[inspector.groupName, node.member.role, node.member.runtime].filter(Boolean).join(' · ') || node.alias}
              </Text>
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 5 }}>
                <View style={{ width: 6, height: 6, borderRadius: radius.pill, backgroundColor: statusBadgeColor }} />
                <Text style={{ color: statusBadgeColor, fontSize: 11, fontWeight: '500' }} numberOfLines={1}>
                  {node.isFaulted
                    ? `${t('studio.nodeFaulted')}${node.member.faultReason ? ` · ${node.member.faultReason}` : ''}`
                    : node.isWorkingLive
                      ? t('studio.nodeWorkingLive')
                      : node.statusLine}
                </Text>
              </View>
            </View>
          </View>

          {/* Assigned / Owned tasks */}
          <View style={{ gap: 6 }}>
            <Text style={{ color: P.textSecondary, fontSize: 12, fontWeight: '600' }}>
              {t('studio.inspectorTasks', { count: inspector.ownedTasks.length })}
            </Text>
            {inspector.ownedTasks.length === 0 ? (
              <View style={{ padding: 10, borderRadius: radius.item, borderWidth: 1, borderColor: P.border, backgroundColor: P.cardBg }}>
                <Text style={{ color: P.textMuted, fontSize: 11 }}>{t('studio.inspectorTasksEmpty')}</Text>
              </View>
            ) : inspector.ownedTasks.slice(0, 5).map(task => (
              <Pressable
                key={task.id}
                testID={`studio-inspector-task-${task.id}`}
                accessibilityRole="button"
                onPress={() => onSelectBoardCard(task)}
                style={({ pressed }) => ({
                  padding: 10,
                  borderRadius: radius.item,
                  borderWidth: 1,
                  borderColor: P.border,
                  backgroundColor: pressed ? P.cardHoverBg : P.cardBg,
                  gap: 4,
                })}
              >
                <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 6 }}>
                  <Text style={{ color: P.cyan, fontSize: 11, fontWeight: '600' }}>
                    {task.code || (task.seq ? `#${task.seq}` : task.priority)}
                  </Text>
                  <Text style={{ color: P.emerald, fontSize: 11, fontWeight: '600' }}>{task.progressPct}%</Text>
                </View>
                <Text style={{ color: P.text, fontSize: 12, fontWeight: '500' }} numberOfLines={2}>
                  {task.title}
                </Text>
              </Pressable>
            ))}
          </View>

          {/* Upstream / Downstream collaboration chain */}
          <View style={{ gap: 6 }}>
            <Text style={{ color: P.textSecondary, fontSize: 12, fontWeight: '600' }}>
              {t('studio.inspectorChain')}
            </Text>
            {inspector.upstream.length === 0 && inspector.downstream.length === 0 ? (
              <View style={{ padding: 10, borderRadius: radius.item, borderWidth: 1, borderColor: P.border, backgroundColor: P.cardBg }}>
                <Text style={{ color: P.textMuted, fontSize: 11 }}>{t('studio.inspectorChainEmpty')}</Text>
              </View>
            ) : (
              <View style={{ gap: 6 }}>
                {[
                  { label: t('studio.inspectorUpstream'), list: inspector.upstream, tone: P.cyan, bg: P.cyanSoft },
                  { label: t('studio.inspectorDownstream'), list: inspector.downstream, tone: P.emerald, bg: P.emeraldSoft },
                ].map(row => (row.list.length > 0 ? (
                  <View key={row.label} style={{ flexDirection: 'row', alignItems: 'center', flexWrap: 'wrap', gap: 5 }}>
                    <Text style={{ color: P.textMuted, fontSize: 11, fontWeight: '500' }}>{row.label}:</Text>
                    {row.list.map(peer => (
                      <Pressable
                        key={`${row.label}-${peer.nodeId}`}
                        accessibilityRole="button"
                        onPress={() => onSelectMember(peer.nodeId)}
                        style={({ pressed }) => ({
                          flexDirection: 'row',
                          alignItems: 'center',
                          gap: 4,
                          paddingHorizontal: 8,
                          paddingVertical: 3,
                          borderRadius: radius.pill,
                          borderWidth: 1,
                          borderColor: P.borderBright,
                          maxWidth: '100%',
                          backgroundColor: pressed ? P.cardHoverBg : row.bg,
                        })}
                      >
                        <Text numberOfLines={1} style={{ color: P.textBright, fontSize: 11, flexShrink: 1, fontWeight: '500' }}>{peer.displayName}</Text>
                        <Text style={{ color: row.tone, fontSize: 11, fontWeight: '600' }}>×{peer.weight}</Text>
                      </Pressable>
                    ))}
                  </View>
                ) : null))}
              </View>
            )}
          </View>

          {/* Recent delivery / handoff records */}
          <View style={{ gap: 6 }}>
            <Text style={{ color: P.textSecondary, fontSize: 12, fontWeight: '600' }}>
              {t('studio.inspectorRecords', { count: inspector.records.length })}
            </Text>
            {inspector.records.length === 0 ? (
              <View style={{ padding: 10, borderRadius: radius.item, borderWidth: 1, borderColor: P.border, backgroundColor: P.cardBg }}>
                <Text style={{ color: P.textMuted, fontSize: 11 }}>{t('studio.inspectorRecordsEmpty')}</Text>
              </View>
            ) : inspector.records.map(rec => (
              <View
                key={rec.id}
                style={{
                  padding: 9,
                  borderRadius: radius.item,
                  borderWidth: 1,
                  borderColor: P.border,
                  backgroundColor: P.cardBg,
                  gap: 2,
                }}
              >
                <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 6 }}>
                  <Text style={{ color: P.cyan, fontSize: 11, fontWeight: '500', flex: 1 }} numberOfLines={1}>
                    {t(RECORD_LABELS[rec.kind])} · {rec.peerLabel}
                  </Text>
                  {rec.timeLabel ? (
                    <Text style={{ color: P.textMuted, fontSize: 11 }}>{rec.timeLabel}</Text>
                  ) : null}
                </View>
                <Text style={{ color: P.text, fontSize: 12, lineHeight: 17 }} numberOfLines={2}>{rec.summary}</Text>
              </View>
            ))}
          </View>
        </View>
        </ScrollView>
      </View>
    );
  }

  // ── Mode A: Persistent Dark Tactical Live HUD (Default) ──
  const showCommits = externalSnapshot?.pulseUnit === 'commits';
  const ledgerCells = externalSnapshot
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
    : [
      { key: 'online', label: t('studio.hudOnline'), value: wide && width < 400 ? String(metrics.onlineCount) : `${metrics.onlineCount}/${metrics.totalMembers}` },
      { key: 'active', label: t('studio.hudActiveReqs'), value: String(metrics.activeItems) },
      { key: 'done', label: t('studio.hudDoneReqs'), value: String(metrics.doneItems) },
    ];

  return (
    <View testID={testID} style={hudContainerStyle}>
      <ScrollView
        style={{ flex: 1 }}
        contentContainerStyle={{ padding: wide && width >= 400 ? 14 : 12, gap: 12, paddingBottom: 18 }}
      >
      {/* Card 1: Live Engineering / Organization Ledger (#111726 glass card + 3 inset #0A0F1A KPI cells + ● LIVE) */}
      <View
        testID="studio-hud-ledger"
        style={glassCardStyle}
      >
        <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
          <Text style={{ color: P.textBright, fontSize: 13, fontWeight: '600' }}>
            {t(externalSnapshot ? 'studio.hudDeliveryTitle' : 'studio.hudTitle')}
          </Text>
          <View
            style={{
              flexDirection: 'row',
              alignItems: 'center',
              gap: 5,
              paddingHorizontal: 8,
              paddingVertical: 2,
              borderRadius: radius.pill,
              borderWidth: 1,
              borderColor: P.emeraldBorder,
              backgroundColor: P.emeraldSoft,
            }}
          >
            <View style={{ width: 6, height: 6, borderRadius: radius.pill, backgroundColor: P.emerald }} />
            <Text style={{ color: P.emerald, fontSize: 11, fontWeight: '600', letterSpacing: 0.4 }}>
              LIVE
            </Text>
          </View>
        </View>
        <View style={{ flexDirection: 'row', gap: 8 }}>
          {ledgerCells.map((cell, idx) => (
            <View
              key={cell.key}
              style={{
                flex: 1,
                minWidth: 0,
                paddingHorizontal: 8,
                paddingVertical: 10,
                borderRadius: radius.item,
                borderWidth: 1,
                borderColor: P.borderSubtle,
                backgroundColor: P.insetBg,
                alignItems: 'center',
                gap: 4,
              }}
            >
              <Text
                style={{
                  color: LEDGER_VALUE_COLORS[idx % LEDGER_VALUE_COLORS.length],
                  fontSize: wide && width >= 400 ? 22 : 19,
                  fontVariant: ['tabular-nums'],
                  fontWeight: '600',
                }}
                numberOfLines={1}
              >
                {cell.value}
              </Text>
              <Text style={{ color: P.textSecondary, fontSize: 11, fontWeight: '500' }} numberOfLines={1}>
                {cell.label}
              </Text>
            </View>
          ))}
        </View>
      </View>

      {/* Card 2: 8-Hour Live Collaboration Pulse Glowing Bar Chart (Pure LIVE, recessed #0A0F1A trough) */}
      <View
        testID="studio-hud-pulse"
        style={glassCardStyle}
      >
        <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 6 }}>
          <Text style={{ color: P.textBright, fontSize: 13, fontWeight: '600' }}>
            {t(showCommits ? 'studio.hudCommitPulse' : 'studio.hudPulseTitle')}
          </Text>
          {pulse.peakHours.length > 0 ? (
            <View
              style={{
                paddingHorizontal: 8,
                paddingVertical: 2,
                borderRadius: radius.pill,
                borderWidth: 1,
                borderColor: P.amberBorder,
                backgroundColor: P.amberSoft,
              }}
            >
              <Text testID="studio-hud-pulse-peak" style={{ color: P.amber, fontSize: 11, fontWeight: '600', fontVariant: ['tabular-nums'] }}>
                {t('studio.hudPulsePeak', { hour: pulse.peakHours[0].replace(/:00$/, ''), count: pulse.maxCount })}
              </Text>
            </View>
          ) : (
            <View
              style={{
                paddingHorizontal: 8,
                paddingVertical: 2,
                borderRadius: radius.pill,
                borderWidth: 1,
                borderColor: P.cyanBorder,
                backgroundColor: P.cyanSoft,
              }}
            >
              <Text style={{ color: P.cyan, fontSize: 11, fontWeight: '600' }}>{t('studio.hudPulseLive')}</Text>
            </View>
          )}
        </View>

        <View
          style={{
            borderRadius: radius.item,
            borderWidth: 1,
            borderColor: P.borderSubtle,
            backgroundColor: P.insetBg,
            paddingHorizontal: 10,
            paddingTop: 12,
            paddingBottom: 8,
            gap: 8,
          }}
        >
          <View style={{ flexDirection: 'row', alignItems: 'flex-end', justifyContent: 'space-between', height: 84, gap: 6 }}>
            {pulse.buckets.map(b => {
              const barH = pulse.maxCount > 0 && b.count > 0
                ? Math.max(10, Math.round((b.count / pulse.maxCount) * 52))
                : 6;
              const barColor = b.isPeak ? P.amberStrong : b.count > 0 ? P.blueStrong : P.trackBg;
              const webBarBg = b.isPeak
                ? 'linear-gradient(180deg, #FBBF24 0%, #F59E0B 100%)'
                : b.count > 0
                  ? 'linear-gradient(180deg, #22D3EE 0%, #3B82F6 100%)'
                  : undefined;
              const webBarGlow = b.isPeak
                ? '0 0 12px rgba(245, 158, 11, 0.45)'
                : b.count > 0
                  ? '0 0 10px rgba(34, 211, 238, 0.30)'
                  : undefined;
              return (
                <View key={b.hour} style={{ flex: 1, alignItems: 'center', gap: 4 }}>
                  {b.count > 0 ? (
                    <Text fixedSize style={{ color: b.isPeak ? P.amber : P.cyan, fontSize: 11, fontWeight: '600', fontVariant: ['tabular-nums'] }}>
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
                      borderRadius: radius.mark,
                      backgroundColor: barColor,
                      ...(Platform.OS === 'web' && webBarBg
                        ? ({ backgroundImage: webBarBg, boxShadow: webBarGlow } as any)
                        : null),
                    }}
                  />
                  <Text fixedSize style={{ color: b.isPeak ? P.amber : P.textMuted, fontSize: 11, fontVariant: ['tabular-nums'] }}>{b.hour}</Text>
                </View>
              );
            })}
          </View>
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
          <Ionicons name="pulse-outline" size={14} color={P.cyan} />
        </View>
      </View>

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
      ) : (
        <View
          testID="studio-hud-org-status"
          style={glassCardStyle}
        >
          <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 6 }}>
            <Text style={{ color: P.textBright, fontSize: 13, fontWeight: '600' }}>
              {t('studio.hudOrgStatusTitle')}
            </Text>
            <Text style={{ color: P.cyan, flexShrink: 1, fontSize: 11, fontWeight: '600' }} numberOfLines={1}>
              {orgLabel}
            </Text>
          </View>

          {/* 2x2 dark #0A0F1A recessed status cards (zero fake bar-chart placeholders) */}
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
            {[
              {
                key: 'groups',
                title: t('studio.hudOrgCardGroups'),
                val: `${topology.groups.length}`,
                dot: P.cyan,
              },
              {
                key: 'links',
                title: t('studio.hudOrgCardLinks'),
                val: `${topology.links.filter(edge => edge.action !== 'hierarchy').length}`,
                dot: P.blue,
              },
              {
                key: 'events',
                title: t('studio.hudOrgCardEvents'),
                val: `${liveFlowEvents.length}`,
                dot: P.purple,
              },
              {
                key: 'sync',
                title: t('studio.hudOrgCardSync'),
                val: t(degraded ? 'studio.hudOrgCardPartial' : 'studio.hudOrgCardSyncOk'),
                dot: degraded ? P.amber : P.emerald,
              },
            ].map(card => (
              <View
                key={card.key}
                style={{
                  width: '48%',
                  flexGrow: 1,
                  flexDirection: 'row',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  paddingHorizontal: 10,
                  paddingVertical: 8,
                  borderRadius: radius.item,
                  borderWidth: 1,
                  borderColor: P.borderSubtle,
                  backgroundColor: P.insetBg,
                  gap: 6,
                }}
              >
                <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6, flex: 1, minWidth: 0 }}>
                  <View style={{ width: 6, height: 6, borderRadius: radius.pill, backgroundColor: card.dot }} />
                  <Text style={{ flex: 1, color: P.textSecondary, fontSize: 11, fontWeight: '500' }} numberOfLines={1}>{card.title}</Text>
                </View>
                <Text
                  style={{
                    color: card.key === 'sync' ? card.dot : P.textBright,
                    fontVariant: ['tabular-nums'],
                    fontSize: 12,
                    fontWeight: '600',
                    maxWidth: '54%',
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

      {/* Card 4: Recent Cross-Group Handoff Live Stream (individual #0A0F1A cards with left semantic bar) */}
      <View
        testID="studio-hud-stream"
        style={glassCardStyle}
      >
        <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}>
          <Text style={{ color: P.textBright, fontSize: 13, fontWeight: '600' }}>
            {t('studio.hudStreamTitle')}
          </Text>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
            <Text style={{ color: P.cyan, fontSize: 11, fontWeight: '600' }}>
              {t('studio.hudStreamLiveTail')}
            </Text>
            <Text style={{ color: P.textMuted, fontSize: 11, fontVariant: ['tabular-nums'] }}>
              {t('studio.hudStreamCount', { count: visibleFeed.length })}
            </Text>
          </View>
        </View>

        {visibleFeed.length === 0 ? (
          <View style={{ padding: 10, borderRadius: radius.item, borderWidth: 1, borderColor: P.borderSubtle, backgroundColor: P.insetBg }}>
            <Text style={{ color: P.textMuted, fontSize: 11 }}>{t('studio.hudStreamEmpty')}</Text>
          </View>
        ) : (
          <View style={{ gap: 7 }}>
            {visibleFeed.map(ev => {
              const target = ev.targetId && topology.allNodes.some(n => n.nodeId === ev.targetId) ? ev.targetId : null;
              const actionColor = ev.action === 'ack'
                ? P.emerald
                : ev.action === 'merge'
                  ? P.amber
                  : ev.action === 'push_branch'
                    ? P.purple
                    : P.blue;
              return (
                <Pressable
                  key={ev.id}
                  testID={`studio-event-${ev.id}`}
                  accessibilityRole={target ? 'button' : undefined}
                  disabled={!target}
                  onPress={() => onSelectMember(target)}
                  style={({ pressed }) => ({
                    flexDirection: 'row',
                    borderRadius: radius.item,
                    borderWidth: 1,
                    borderColor: P.borderSubtle,
                    backgroundColor: pressed ? P.cardHoverBg : P.insetBg,
                    overflow: 'hidden',
                  })}
                >
                  {/* Left 3px colored semantic accent bar */}
                  <View style={{ width: 3, backgroundColor: actionColor }} />
                  <View style={{ flex: 1, minWidth: 0, paddingHorizontal: 10, paddingVertical: 8, gap: 3 }}>
                    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
                      <View style={{ width: 6, height: 6, borderRadius: radius.pill, backgroundColor: actionColor }} />
                      <Text style={{ color: P.textBright, fontSize: 11, fontWeight: '600', flex: 1 }} numberOfLines={1}>
                        {ev.fromLabel} → {ev.toLabel}
                      </Text>
                      {ev.timeLabel ? (
                        <Text style={{ color: P.textMuted, fontVariant: ['tabular-nums'], fontSize: 11 }}>{ev.timeLabel}</Text>
                      ) : null}
                      {target ? <Ionicons name="chevron-forward" size={12} color={P.textMuted} /> : null}
                    </View>
                    <Text style={{ color: P.textSecondary, fontSize: 11, lineHeight: 16 }} numberOfLines={2}>
                      {ev.summary}
                    </Text>
                  </View>
                </Pressable>
              );
            })}
          </View>
        )}
      </View>
      </ScrollView>
    </View>
  );
}
