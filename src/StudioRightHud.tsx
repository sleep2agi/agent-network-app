// #6331 + #6349 (parent #6289) — Right Persistent Dark Tactical Live HUD <-> Employee Inspector Drawer.
// 100% pure real-time LIVE system (ZERO replay controls, ZERO demo notices, ZERO fake placeholder bars):
//  1) Live Engineering / Org Ledger (large luminous KPI numbers + emerald LIVE badge)
//  2) 8-Hour Activity Pulse Bar Chart (amber-gold peak bars + cyan active bars + pure LIVE summary strip)
//  3) Real Live Dual-Screen Sandboxed Preview (when matched external live screens exist, with loading/error/empty/unauthorized/offline states)
//     or 2x2 Dark Telemetry Cards (generic CommHub mode)
//  4) Recent Cross-Team Handoff Live Stream (LIVE TAIL badge + colored left-accent dark cards)
//  5) Employee Inspector Drawer when a canvas avatar is clicked
import { createElement, memo, useEffect, useMemo, useState } from 'react';
import { ActivityIndicator, Platform, Pressable, ScrollView, View } from 'react-native';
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
  wide: boolean;
  hudWidth?: number;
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

const LEDGER_VALUE_COLORS = [P.textBright, P.cyan, P.emerald, P.amber] as const;

/** Live sandboxed screen preview thumbnail card — zero fake rectangles or hardcoded percentages. */
const LiveScreenThumbnailCard = memo(function LiveScreenThumbnailCard({
  page,
  baseUrl,
  isLiveUpdated,
  onOpen,
}: {
  page: StudioExternalPageRef;
  baseUrl?: string;
  isLiveUpdated: boolean;
  onOpen: () => void;
}) {
  const { t } = useTranslation();
  const [frameState, setFrameState] = useState<'loading' | 'loaded' | 'error'>('loading');
  const [reloadNonce, setReloadNonce] = useState(0);

  const safeUrl = useMemo(
    () => buildSafeScreenPageUrl(baseUrl, page, page.latestCommit),
    [baseUrl, page],
  );

  useEffect(() => {
    setFrameState(safeUrl ? 'loading' : 'error');
  }, [safeUrl, reloadNonce]);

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
      {/* Real sandboxed live screen viewport (16:10 scaled live iframe on Web/Tauri) */}
      <View
        testID={`studio-hud-screen-frame-${page.id}`}
        style={{
          height: 112,
          borderRadius: radius.mark,
          borderWidth: 1,
          borderColor: P.border,
          backgroundColor: P.shellBg,
          overflow: 'hidden',
          position: 'relative',
        }}
      >
        {Platform.OS === 'web' && safeUrl && frameState !== 'error' ? (
          createElement('iframe', {
            key: `${safeUrl}#${reloadNonce}`,
            src: safeUrl,
            title: page.name,
            sandbox: 'allow-scripts allow-forms',
            referrerPolicy: 'no-referrer',
            onLoad: () => setFrameState('loaded'),
            onError: () => setFrameState('error'),
            style: {
              width: '222%',
              height: '222%',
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
              {t('studio.hudScreenError')}
            </Text>
            {safeUrl && Platform.OS === 'web' ? (
              <Pressable
                accessibilityRole="button"
                onPress={e => {
                  e?.stopPropagation?.();
                  setReloadNonce(n => n + 1);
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
          <View style={{ width: 6, height: 6, borderRadius: radius.pill, backgroundColor: isLiveUpdated ? P.amber : P.emerald }} />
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
  wide,
  hudWidth = 448,
  orgLabel,
  topology,
  requirements,
  liveFlowEvents,
  metrics,
  externalSnapshot,
  externalStatus = 'idle',
  onRetryExternal,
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
    width: wide ? hudWidth : undefined,
    flexGrow: 0,
    flexShrink: 0,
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
                size={74}
                strokeWidth={5}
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
                            borderColor: row.tone,
                            backgroundColor: pressed ? P.cardHoverBg : row.bg,
                          })}
                        >
                          <Text style={{ color: P.textBright, fontSize: 11, fontWeight: '500' }}>{peer.displayName}</Text>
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
                    borderLeftWidth: 3,
                    borderLeftColor: P.cyan,
                    backgroundColor: P.cardBg,
                    gap: 2,
                  }}
                >
                  <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 6 }}>
                    <Text style={{ color: P.cyan, fontSize: 11, fontWeight: '500' }} numberOfLines={1}>
                      {rec.kind} · {rec.peerLabel}
                    </Text>
                    {rec.timeLabel ? (
                      <Text style={{ color: P.textMuted, fontSize: 11 }}>{rec.timeLabel}</Text>
                    ) : null}
                  </View>
                  <Text style={{ color: P.text, fontSize: 11 }} numberOfLines={2}>{rec.summary}</Text>
                </View>
              ))}
            </View>
          </View>
        </ScrollView>
      </View>
    );
  }

  // ── Mode A: Persistent Dark Tactical Live HUD (Default) ──
  const ledgerCells = externalSnapshot
    ? [
      { key: 'commits', label: t('studio.hudCommits'), value: String(externalSnapshot.totalCommits ?? 0) },
      { key: 'handoffs', label: t('studio.hudHandoffs'), value: String(externalSnapshot.totalHandoffs ?? visibleFeed.length) },
      { key: 'artifacts', label: t('studio.hudArtifacts'), value: String(externalSnapshot.totalArtifacts ?? 0) },
      ...(testSummary
        ? [{ key: 'tests', label: t('studio.hudTestSuites'), value: String(testSummary.count) }]
        : []),
    ]
    : [
      { key: 'online', label: t('studio.hudOnline'), value: `${metrics.onlineCount}/${metrics.totalMembers}` },
      { key: 'active', label: t('studio.hudActiveReqs'), value: String(metrics.activeItems) },
      { key: 'done', label: t('studio.hudDoneReqs'), value: String(metrics.doneItems) },
    ];

  return (
    <View testID={testID} style={hudContainerStyle}>
      <ScrollView
        style={{ flex: 1 }}
        contentContainerStyle={{ padding: 13, gap: 11 }}
      >
        {/* Section 1: Live Engineering / Organization Ledger */}
        <View
          testID="studio-hud-ledger"
          style={{
            padding: 11,
            borderRadius: radius.control,
            borderWidth: 1,
            borderColor: P.border,
            backgroundColor: P.cardBg,
            gap: 9,
          }}
        >
          <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}>
            <Text style={{ color: P.textBright, fontSize: 12, fontWeight: '600' }}>{t('studio.hudTitle')}</Text>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 5 }}>
              <View style={{ width: 6, height: 6, borderRadius: radius.pill, backgroundColor: P.emerald }} />
              <Text style={{ color: P.emerald, fontSize: 11, fontWeight: '600' }}>{t('studio.liveTag')}</Text>
            </View>
          </View>
          <View style={{ flexDirection: 'row', gap: 7 }}>
            {ledgerCells.map((cell, idx) => (
              <View
                key={cell.key}
                style={{
                  flex: 1,
                  paddingHorizontal: 9,
                  paddingVertical: 8,
                  borderRadius: radius.item,
                  borderWidth: 1,
                  borderColor: P.border,
                  backgroundColor: P.hubCellBg,
                  gap: 2,
                }}
              >
                <Text
                  style={{ color: LEDGER_VALUE_COLORS[idx % LEDGER_VALUE_COLORS.length], fontSize: 18, fontWeight: '600' }}
                  numberOfLines={1}
                >
                  {cell.value}
                </Text>
                <Text style={{ color: P.textSecondary, fontSize: 11 }} numberOfLines={1}>
                  {cell.label}
                </Text>
              </View>
            ))}
          </View>
        </View>

        {/* Section 2: 8-Hour Activity Pulse Bar Chart (100% Pure LIVE) */}
        <View
          testID="studio-hud-pulse"
          style={{
            padding: 11,
            borderRadius: radius.control,
            borderWidth: 1,
            borderColor: P.border,
            backgroundColor: P.cardBg,
            gap: 8,
          }}
        >
          <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 6 }}>
            <Text style={{ color: P.textBright, fontSize: 12, fontWeight: '600' }}>{t('studio.hudPulseTitle')}</Text>
            {pulse.peakHours.length > 0 ? (
              <View
                style={{
                  paddingHorizontal: 7,
                  paddingVertical: 2,
                  borderRadius: radius.pill,
                  backgroundColor: P.amberSoft,
                  borderWidth: 1,
                  borderColor: P.amberBorder,
                }}
              >
                <Text testID="studio-hud-pulse-peak" style={{ color: P.amber, fontSize: 11, fontWeight: '600' }}>
                  {t('studio.hudPulsePeak', { hour: pulse.peakHours[0], count: pulse.maxCount })}
                </Text>
              </View>
            ) : (
              <Text style={{ color: P.cyan, fontSize: 11, fontWeight: '500' }}>{t('studio.hudPulseLive')}</Text>
            )}
          </View>

          <View style={{ flexDirection: 'row', alignItems: 'flex-end', justifyContent: 'space-between', height: 86, gap: 6, paddingTop: 14 }}>
            {pulse.buckets.map((b, idx) => {
              const barH = pulse.maxCount > 0 && b.count > 0
                ? Math.max(10, Math.round((b.count / pulse.maxCount) * 50))
                : 6;
              const isHigh = pulse.maxCount > 0 && b.count >= pulse.maxCount * 0.72;
              const barColor = b.isPeak
                ? P.amber
                : isHigh
                  ? P.cyan
                  : b.count > 0
                    ? (idx % 2 === 0 ? P.blue : P.cyan)
                    : P.trackBg;
              const capColor = b.isPeak ? P.textBright : b.count > 0 ? P.cyan : P.border;
              return (
                <View key={b.hour} style={{ flex: 1, alignItems: 'center', gap: 4 }}>
                  {b.count > 0 ? (
                    <Text fixedSize style={{ color: b.isPeak ? P.amber : P.textSecondary, fontSize: 11, fontWeight: '600' }}>
                      {b.count}
                    </Text>
                  ) : (
                    <View style={{ height: 14 }} />
                  )}
                  <View
                    style={{
                      width: '54%',
                      maxWidth: 26,
                      height: barH,
                      borderRadius: radius.mark,
                      backgroundColor: barColor,
                      overflow: 'hidden',
                      justifyContent: 'flex-start',
                    }}
                  >
                    {b.count > 0 ? (
                      <View style={{ height: 3, width: '100%', backgroundColor: capColor, opacity: 0.75 }} />
                    ) : null}
                  </View>
                  <Text fixedSize style={{ color: P.textMuted, fontSize: 11 }}>{b.hour}</Text>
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
              paddingTop: 8,
              borderTopWidth: 1,
              borderTopColor: P.border,
            }}
          >
            <Text style={{ color: P.textSecondary, fontSize: 11, fontWeight: '500', flex: 1 }} numberOfLines={1}>
              {t('studio.hudPulseLiveSummary', { count: pulse.totalEvents })}
            </Text>
            <View
              style={{
                flexDirection: 'row',
                alignItems: 'center',
                gap: 5,
                paddingHorizontal: 8,
                paddingVertical: 2,
                borderRadius: radius.pill,
                backgroundColor: P.emeraldSoft,
                borderWidth: 1,
                borderColor: P.emeraldBorder,
              }}
            >
              <View style={{ width: 6, height: 6, borderRadius: radius.pill, backgroundColor: P.emerald }} />
              <Text style={{ color: P.emerald, fontSize: 11, fontWeight: '600' }}>{t('studio.liveTag')}</Text>
            </View>
          </View>
        </View>

        {/* Section 3: Real Live Dual-Screen Output (External mode) / Explicit Status / 2x2 Generic Telemetry */}
        {dualScreens.length > 0 ? (
          <View
            testID="studio-hud-screens"
            style={{
              padding: 11,
              borderRadius: radius.control,
              borderWidth: 1,
              borderColor: P.border,
              backgroundColor: P.cardBg,
              gap: 9,
            }}
          >
            <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 6 }}>
              <Text style={{ color: P.textBright, fontSize: 12, fontWeight: '600' }}>
                {t('studio.hudScreensTitle')}
              </Text>
              <Text style={{ color: P.emerald, fontSize: 11, fontWeight: '600' }}>
                {t('studio.hudScreensMeta', { screens: pages.length })}
              </Text>
            </View>
            <View style={{ flexDirection: 'row', gap: 8 }}>
              {dualScreens.map((page, idx) => (
                <LiveScreenThumbnailCard
                  key={page.id}
                  page={page}
                  baseUrl={externalSnapshot?.baseUrl}
                  isLiveUpdated={idx === 0 && Boolean(latestChanged?.triggeredByEvent)}
                  onOpen={() => onOpenScreenPreview(page)}
                />
              ))}
            </View>
          </View>
        ) : externalStatus === 'loading' ? (
          <View
            testID="studio-hud-screens-loading"
            style={{
              padding: 14,
              borderRadius: radius.control,
              borderWidth: 1,
              borderColor: P.cyanBorder,
              backgroundColor: P.cardBg,
              flexDirection: 'row',
              alignItems: 'center',
              justifyContent: 'center',
              gap: 8,
            }}
          >
            <ActivityIndicator size="small" color={P.cyan} />
            <Text style={{ color: P.textSecondary, fontSize: 12 }}>{t('studio.hudScreenLoading')}</Text>
          </View>
        ) : externalStatus === 'empty' || externalStatus === 'unauthorized' || externalStatus === 'offline' ? (
          <View
            testID={`studio-hud-screens-${externalStatus}`}
            style={{
              padding: 12,
              borderRadius: radius.control,
              borderWidth: 1,
              borderColor: externalStatus === 'unauthorized' ? P.roseBorder : P.amberBorder,
              backgroundColor: P.cardBg,
              gap: 8,
            }}
          >
            <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 6 }}>
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6, flex: 1 }}>
                <Ionicons
                  name={externalStatus === 'unauthorized' ? 'lock-closed-outline' : 'cloud-offline-outline'}
                  size={15}
                  color={externalStatus === 'unauthorized' ? P.rose : P.amber}
                />
                <Text style={{ color: P.textBright, fontSize: 12, fontWeight: '600' }} numberOfLines={1}>
                  {t('studio.hudScreensTitle')}
                </Text>
              </View>
              {onRetryExternal ? (
                <Pressable
                  testID="studio-hud-screens-retry"
                  accessibilityRole="button"
                  onPress={onRetryExternal}
                  style={{
                    paddingHorizontal: 9,
                    paddingVertical: 3,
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
            <Text style={{ color: P.textSecondary, fontSize: 11 }}>
              {t(
                externalStatus === 'unauthorized'
                  ? 'studio.hudScreenUnauthorized'
                  : externalStatus === 'empty'
                    ? 'studio.hudScreenEmpty'
                    : 'studio.hudScreenOffline',
              )}
            </Text>
          </View>
        ) : (
          <View
            testID="studio-hud-org-status"
            style={{
              padding: 11,
              borderRadius: radius.control,
              borderWidth: 1,
              borderColor: P.border,
              backgroundColor: P.cardBg,
              gap: 8,
            }}
          >
            <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 6 }}>
              <Text style={{ color: P.textBright, fontSize: 12, fontWeight: '600' }}>
                {t('studio.hudOrgStatusTitle')}
              </Text>
              <Text style={{ color: P.emerald, fontSize: 11, fontWeight: '600', flexShrink: 1 }} numberOfLines={1}>
                {orgLabel}
              </Text>
            </View>

            <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 7 }}>
              {[
                { key: 'groups', title: t('studio.hudOrgCardGroups'), val: `${topology.groups.length}`, accent: P.cyan, bg: P.cyanSoft },
                { key: 'links', title: t('studio.hudOrgCardLinks'), val: `${topology.links.length}`, accent: P.purple, bg: P.purpleSoft },
                { key: 'events', title: t('studio.hudOrgCardEvents'), val: `${visibleFeed.length}`, accent: P.amber, bg: P.amberSoft },
                { key: 'sync', title: t('studio.hudOrgCardSync'), val: t('studio.hudOrgCardSyncOk'), accent: P.emerald, bg: P.emeraldSoft },
              ].map(card => (
                <View
                  key={card.key}
                  style={{
                    width: '48.4%',
                    paddingHorizontal: 9,
                    paddingVertical: 7,
                    borderRadius: radius.item,
                    borderWidth: 1,
                    borderColor: P.border,
                    backgroundColor: P.hubCellBg,
                    gap: 4,
                  }}
                >
                  <Text style={{ color: P.textSecondary, fontSize: 11, fontWeight: '500' }} numberOfLines={1}>
                    {card.title}
                  </Text>
                  <View style={{ alignSelf: 'flex-start', paddingHorizontal: 6, paddingVertical: 2, borderRadius: radius.mark, backgroundColor: card.bg }}>
                    <Text style={{ color: card.accent, fontSize: 11, fontWeight: '600' }} numberOfLines={1}>
                      {card.val}
                    </Text>
                  </View>
                </View>
              ))}
            </View>
          </View>
        )}

        {/* Section 4: Recent Cross-Group Handoff Live Stream */}
        <View
          testID="studio-hud-stream"
          style={{
            padding: 11,
            borderRadius: radius.control,
            borderWidth: 1,
            borderColor: P.border,
            backgroundColor: P.cardBg,
            gap: 8,
          }}
        >
          <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}>
            <Text style={{ color: P.textBright, fontSize: 12, fontWeight: '600' }}>
              {t('studio.hudStreamTitle')}
            </Text>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
              <Text style={{ color: P.cyan, fontSize: 11, fontWeight: '600' }}>
                {t('studio.hudStreamLiveTail')}
              </Text>
              <Text style={{ color: P.textMuted, fontSize: 11 }}>
                {t('studio.hudStreamCount', { count: visibleFeed.length })}
              </Text>
            </View>
          </View>

          {visibleFeed.length === 0 ? (
            <View style={{ padding: 10, borderRadius: radius.item, borderWidth: 1, borderColor: P.border, backgroundColor: P.hubCellBg }}>
              <Text style={{ color: P.textMuted, fontSize: 11 }}>{t('studio.hudStreamEmpty')}</Text>
            </View>
          ) : visibleFeed.slice(0, 6).map(ev => {
            const actionColor = ev.action === 'ack'
              ? P.emerald
              : ev.action === 'merge'
                ? P.amber
                : ev.action === 'push_branch'
                  ? P.purple
                  : P.cyan;
            return (
              <View
                key={ev.id}
                style={{
                  paddingHorizontal: 10,
                  paddingVertical: 8,
                  borderRadius: radius.item,
                  borderWidth: 1,
                  borderColor: P.border,
                  borderLeftWidth: 3,
                  borderLeftColor: actionColor,
                  backgroundColor: P.hubCellBg,
                  gap: 3,
                }}
              >
                <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 6 }}>
                  <View style={{ flexDirection: 'row', alignItems: 'center', gap: 5, flex: 1, minWidth: 0 }}>
                    {ev.timeLabel ? (
                      <Text style={{ color: P.textMuted, fontSize: 11, fontWeight: '500' }}>{ev.timeLabel}</Text>
                    ) : null}
                    <Text style={{ color: actionColor, fontSize: 11, fontWeight: '600', flexShrink: 1 }} numberOfLines={1}>
                      {ev.fromLabel} → {ev.toLabel}
                    </Text>
                  </View>
                </View>
                <Text style={{ color: P.text, fontSize: 11 }} numberOfLines={2}>
                  {ev.summary}
                </Text>
              </View>
            );
          })}
        </View>
      </ScrollView>
    </View>
  );
}
