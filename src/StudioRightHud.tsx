// #6331 (parent #6289) — Right Fixed 448px Persistent Live HUD <-> Employee Inspector Drawer.
// Default mode (Live HUD):
//  1) Live Engineering Ledger (100% dynamic, honest test suite count)
//  2) 8-Hour Activity / Sprint Pulse Bar Chart (auto-peak highlight + LIVE/Replay controls)
//  3) Live Dual-Screen Preview (external mode, auto-switches on page update events) or Org Status (generic)
//  4) Recent Cross-Group Handoff Live Stream
// Selected-member mode (consumes PR 2's selectedMemberId):
//  Flips smoothly into the Employee Inspector Drawer (270° progress ring, role/code, assigned tasks,
//  real delivery/commit records, upstream/downstream collaboration chain, one-click back to HUD).
import { createElement, useEffect, useMemo, useState } from 'react';
import { Platform, Pressable, ScrollView, View } from 'react-native';
import { Ionicons } from './icons';
import { useTranslation } from './i18n-react';
import './i18n-studio';
import { StudioOpenArcAvatar } from './StudioTopologyCanvas';
import type { OrgLiveFlowEvent } from './org-live-flow';
import type { StudioTopologyLayout } from './studio-canvas-model';
import {
  buildEmployeeInspectorData,
  buildStudioHandoffFeed,
  buildStudioHourlyPulse,
  detectLatestChangedScreen,
  formatHonestTestSummary,
  resolveScreenPageRevision,
  resolveScrubberPressRatio,
  resolveScrubberRangeValue,
  sliceHandoffFeedForReplay,
  type StudioReplayClockState,
} from './studio-hud-board-model';
import type {
  StudioExternalPageRef,
  StudioExternalSnapshot,
  StudioMetrics,
  StudioPageAtResult,
  StudioRequirementItem,
} from './studio-model';
import { colors, mixHex, radius, spacing } from './theme';
import { Text } from './ui-text';

export interface StudioRightHudProps {
  testID?: string;
  wide: boolean;
  themeTick: number;
  orgLabel: string;
  topology: StudioTopologyLayout;
  requirements: readonly StudioRequirementItem[];
  liveFlowEvents: readonly OrgLiveFlowEvent[];
  metrics: StudioMetrics;
  externalSnapshot: StudioExternalSnapshot | null;
  selectedMemberId: string | null;
  onSelectMember: (nodeId: string | null) => void;
  onSelectBoardCard: (item: StudioRequirementItem) => void;
  onOpenScreenPreview: (page: StudioExternalPageRef, commit: string | null) => void;
  timelineMode: 'live' | 'replay';
  replayPlaying: boolean;
  replaySpeed: 1 | 5 | 20;
  replayClock: StudioReplayClockState;
  onTimelineModeChange: (mode: 'live' | 'replay') => void;
  onToggleReplayPlay: () => void;
  onReplaySpeedChange: (speed: 1 | 5 | 20) => void;
  onReplaySeek: (progress01: number) => void;
  fetchPageAt?: (screen: string, ts: string, signal: AbortSignal) => Promise<StudioPageAtResult | null>;
}

const REPLAY_SPEEDS = [1, 5, 20] as const;

export default function StudioRightHud({
  testID = 'studio-hud-zone',
  wide,
  themeTick,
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
  timelineMode,
  replayPlaying,
  replaySpeed,
  replayClock,
  onTimelineModeChange,
  onToggleReplayPlay,
  onReplaySpeedChange,
  onReplaySeek,
  fetchPageAt,
}: StudioRightHudProps) {
  const { t } = useTranslation();
  const [trackWidth, setTrackWidth] = useState(0);
  const [pageAtMeta, setPageAtMeta] = useState<StudioPageAtResult | null>(null);

  const panelBg = useMemo(() => {
    void themeTick;
    return mixHex(colors.card, colors.bg, 0.35);
  }, [themeTick]);

  const cardBg = useMemo(() => {
    void themeTick;
    return mixHex(colors.card, colors.subtleFill, 0.4);
  }, [themeTick]);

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

  const fullFeed = useMemo(
    () => buildStudioHandoffFeed({
      liveFlowEvents,
      externalSnapshot,
      useReplayEvents: timelineMode === 'replay',
      limit: 24,
    }),
    [liveFlowEvents, externalSnapshot, timelineMode],
  );

  const visibleFeed = useMemo(
    () => sliceHandoffFeedForReplay(fullFeed, timelineMode, replayClock.progress01, replayClock.tsIso),
    [fullFeed, timelineMode, replayClock.progress01, replayClock.tsIso],
  );

  const testSummary = useMemo(() => formatHonestTestSummary(externalSnapshot), [externalSnapshot]);
  const pages = externalSnapshot?.pages ?? [];
  const latestChanged = useMemo(
    () => detectLatestChangedScreen(pages, externalSnapshot),
    [pages, externalSnapshot],
  );

  const dualScreens = useMemo(() => {
    if (pages.length === 0) return [];
    const primary = latestChanged?.page ?? pages[0];
    const secondary = pages.find(p => p.id !== primary.id) ?? null;
    return secondary ? [primary, secondary] : [primary];
  }, [pages, latestChanged]);

  // Sync primary live screen revision via legion-v4 page-at when scrubbing/playing replay.
  const primaryScreenRef = dualScreens[0]?.path || dualScreens[0]?.id || null;
  useEffect(() => {
    if (timelineMode !== 'replay' || !replayClock.tsIso || !primaryScreenRef || !fetchPageAt) {
      setPageAtMeta(null);
      return;
    }
    const ctrl = new AbortController();
    void fetchPageAt(primaryScreenRef, replayClock.tsIso, ctrl.signal).then(res => {
      if (!ctrl.signal.aborted) setPageAtMeta(res);
    });
    return () => { ctrl.abort(); };
  }, [timelineMode, replayClock.tsIso, primaryScreenRef, fetchPageAt]);

  const hudStyle = {
    width: wide ? 448 : undefined,
    borderLeftWidth: wide ? 1 : 0,
    borderTopWidth: wide ? 0 : 1,
    borderColor: colors.border,
    backgroundColor: panelBg,
  };

  // ── Mode B: Employee Inspector Drawer (consumes PR 2's selectedMemberId) ──
  if (inspector) {
    const node = inspector.node;
    const statusBadgeColor = node.isFaulted
      ? colors.rest
      : node.isWorkingLive
        ? colors.running
        : colors.accent;

    return (
      <ScrollView
        testID={testID}
        style={hudStyle}
        contentContainerStyle={{ padding: spacing.md, gap: spacing.sm + 4 }}
      >
        <View
          testID="studio-inspector-drawer"
          style={{ gap: spacing.sm + 4 }}
        >
          {/* Top header + One-click back to Live HUD */}
          <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: spacing.sm }}>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
              <Ionicons name="person-circle-outline" size={16} color={colors.accent} />
              <Text style={{ color: colors.text, fontSize: 14, fontWeight: '600' }}>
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
                paddingHorizontal: 9,
                paddingVertical: 4,
                borderRadius: radius.pill,
                borderWidth: 1,
                borderColor: colors.border,
                backgroundColor: pressed ? colors.rowHover : cardBg,
              })}
            >
              <Ionicons name="arrow-back" size={12} color={colors.textSecondary} />
              <Text style={{ color: colors.textSecondary, fontSize: 11, fontWeight: '500' }}>
                {t('studio.inspectorBack')}
              </Text>
            </Pressable>
          </View>

          {/* Identity hero card with 270° open-bottom progress arc */}
          <View
            style={{
              flexDirection: 'row',
              alignItems: 'center',
              gap: spacing.md,
              padding: spacing.sm + 4,
              borderRadius: radius.control,
              borderWidth: 1,
              borderColor: node.isFaulted ? colors.rest : colors.accent,
              backgroundColor: cardBg,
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
                <Text style={{ color: colors.text, fontSize: 15, fontWeight: '600' }} numberOfLines={1}>
                  {node.displayName}
                </Text>
                <View style={{ paddingHorizontal: 6, paddingVertical: 1, borderRadius: radius.mark, backgroundColor: colors.subtleFill }}>
                  <Text style={{ color: colors.textSecondary, fontSize: 10, fontWeight: '500' }}>{node.code}</Text>
                </View>
              </View>
              <Text style={{ color: colors.textMuted, fontSize: 11 }} numberOfLines={1}>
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
            <Text style={{ color: colors.textSecondary, fontSize: 12, fontWeight: '600' }}>
              {t('studio.inspectorTasks', { count: inspector.ownedTasks.length })}
            </Text>
            {inspector.ownedTasks.length === 0 ? (
              <View style={{ padding: spacing.sm + 2, borderRadius: radius.item, borderWidth: 1, borderColor: colors.border, backgroundColor: cardBg }}>
                <Text style={{ color: colors.textMuted, fontSize: 11 }}>{t('studio.inspectorTasksEmpty')}</Text>
              </View>
            ) : inspector.ownedTasks.slice(0, 5).map(task => (
              <Pressable
                key={task.id}
                testID={`studio-inspector-task-${task.id}`}
                accessibilityRole="button"
                onPress={() => onSelectBoardCard(task)}
                style={({ pressed }) => ({
                  padding: spacing.sm + 2,
                  borderRadius: radius.item,
                  borderWidth: 1,
                  borderColor: colors.border,
                  backgroundColor: pressed ? colors.rowHover : cardBg,
                  gap: 4,
                })}
              >
                <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 6 }}>
                  <Text style={{ color: colors.accent, fontSize: 11, fontWeight: '600' }}>
                    {task.code || (task.seq ? `#${task.seq}` : task.priority)}
                  </Text>
                  <Text style={{ color: colors.textSecondary, fontSize: 10 }}>{task.progressPct}%</Text>
                </View>
                <Text style={{ color: colors.text, fontSize: 12, fontWeight: '500' }} numberOfLines={2}>
                  {task.title}
                </Text>
              </Pressable>
            ))}
          </View>

          {/* Upstream / Downstream collaboration chain */}
          <View style={{ gap: 6 }}>
            <Text style={{ color: colors.textSecondary, fontSize: 12, fontWeight: '600' }}>
              {t('studio.inspectorChain')}
            </Text>
            {inspector.upstream.length === 0 && inspector.downstream.length === 0 ? (
              <View style={{ padding: spacing.sm + 2, borderRadius: radius.item, borderWidth: 1, borderColor: colors.border, backgroundColor: cardBg }}>
                <Text style={{ color: colors.textMuted, fontSize: 11 }}>{t('studio.inspectorChainEmpty')}</Text>
              </View>
            ) : (
              <View style={{ gap: 6 }}>
                {[
                  { label: t('studio.inspectorUpstream'), list: inspector.upstream, tone: colors.accent },
                  { label: t('studio.inspectorDownstream'), list: inspector.downstream, tone: colors.running },
                ].map(row => (row.list.length > 0 ? (
                  <View key={row.label} style={{ flexDirection: 'row', alignItems: 'center', flexWrap: 'wrap', gap: 5 }}>
                    <Text style={{ color: colors.textMuted, fontSize: 10, fontWeight: '500' }}>{row.label}:</Text>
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
                          backgroundColor: pressed ? colors.rowHover : cardBg,
                        })}
                      >
                        <Text style={{ color: colors.text, fontSize: 10, fontWeight: '500' }}>{peer.displayName}</Text>
                        <Text style={{ color: row.tone, fontSize: 9 }}>×{peer.weight}</Text>
                      </Pressable>
                    ))}
                  </View>
                ) : null))}
              </View>
            )}
          </View>

          {/* Recent delivery / commit / handoff records */}
          <View style={{ gap: 6 }}>
            <Text style={{ color: colors.textSecondary, fontSize: 12, fontWeight: '600' }}>
              {t('studio.inspectorRecords', { count: inspector.records.length })}
            </Text>
            {inspector.records.length === 0 ? (
              <View style={{ padding: spacing.sm + 2, borderRadius: radius.item, borderWidth: 1, borderColor: colors.border, backgroundColor: cardBg }}>
                <Text style={{ color: colors.textMuted, fontSize: 11 }}>{t('studio.inspectorRecordsEmpty')}</Text>
              </View>
            ) : inspector.records.map(rec => (
              <View
                key={rec.id}
                style={{
                  padding: spacing.sm,
                  borderRadius: radius.item,
                  borderWidth: 1,
                  borderColor: colors.border,
                  backgroundColor: cardBg,
                  gap: 2,
                }}
              >
                <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 6 }}>
                  <Text style={{ color: colors.accent, fontSize: 10, fontWeight: '500' }} numberOfLines={1}>
                    {rec.kind} · {rec.peerLabel}
                  </Text>
                  {rec.timeLabel ? (
                    <Text style={{ color: colors.textMuted, fontSize: 10 }}>{rec.timeLabel}</Text>
                  ) : null}
                </View>
                <Text style={{ color: colors.text, fontSize: 11 }} numberOfLines={2}>{rec.summary}</Text>
              </View>
            ))}
          </View>

          <Text style={{ color: colors.textMuted, fontSize: 10 }}>{t('studio.demoNotice')}</Text>
        </View>
      </ScrollView>
    );
  }

  // ── Mode A: Persistent Live HUD (Default) ──
  const ledgerCells = externalSnapshot
    ? [
      { key: 'commits', label: t('studio.hudCommits'), value: String(externalSnapshot.totalCommits ?? 0), accent: true },
      { key: 'handoffs', label: t('studio.hudHandoffs'), value: String(externalSnapshot.totalHandoffs ?? fullFeed.length), accent: false },
      { key: 'artifacts', label: t('studio.hudArtifacts'), value: String(externalSnapshot.totalArtifacts ?? 0), accent: false },
      ...(testSummary
        ? [{
          key: 'tests',
          label: t('studio.hudTestSuites'),
          value: testSummary.kind === 'passed'
            ? t('studio.boardTestsPassed', { count: testSummary.count })
            : t('studio.boardTestSuites', { count: testSummary.count }),
          accent: testSummary.kind === 'passed',
        }]
        : [{ key: 'online', label: t('studio.hudOnline'), value: `${metrics.onlineCount}/${metrics.totalMembers}`, accent: false }]),
    ]
    : [
      { key: 'online', label: t('studio.hudOnline'), value: `${metrics.onlineCount}/${metrics.totalMembers}`, accent: true },
      { key: 'working', label: t('studio.hudWorking'), value: String(metrics.workingCount), accent: false },
      { key: 'active', label: t('studio.hudActiveReqs'), value: String(metrics.activeItems), accent: false },
      { key: 'done', label: t('studio.hudDoneReqs'), value: String(metrics.doneItems), accent: false },
    ];

  return (
    <ScrollView
      testID={testID}
      style={hudStyle}
      contentContainerStyle={{ padding: spacing.md, gap: spacing.sm + 4 }}
    >
      {/* Section 1: Live Engineering Ledger */}
      <View testID="studio-hud-ledger" style={{ gap: 8 }}>
        <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}>
          <Text style={{ color: colors.text, fontSize: 13, fontWeight: '600' }}>{t('studio.hudTitle')}</Text>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 4 }}>
            <View style={{ width: 6, height: 6, borderRadius: radius.pill, backgroundColor: colors.running }} />
            <Text style={{ color: colors.running, fontSize: 10, fontWeight: '600' }}>{t('studio.liveTag')}</Text>
          </View>
        </View>
        <View style={{ flexDirection: 'row', gap: 6 }}>
          {ledgerCells.map(cell => (
            <View
              key={cell.key}
              style={{
                flex: 1,
                padding: spacing.sm,
                borderRadius: radius.item,
                borderWidth: 1,
                borderColor: cell.accent ? colors.accent : colors.border,
                backgroundColor: cell.accent ? colors.tonalBg : cardBg,
                gap: 2,
              }}
            >
              <Text
                style={{ color: cell.accent ? colors.accent : colors.text, fontSize: 13, fontWeight: '600' }}
                numberOfLines={1}
              >
                {cell.value}
              </Text>
              <Text style={{ color: colors.textMuted, fontSize: 10 }} numberOfLines={1}>
                {cell.label}
              </Text>
            </View>
          ))}
        </View>
      </View>

      {/* Section 2: 8-Hour Collaboration Pulse Chart + LIVE / Replay Controls */}
      <View
        testID="studio-hud-pulse"
        style={{
          padding: spacing.sm + 2,
          borderRadius: radius.control,
          borderWidth: 1,
          borderColor: colors.border,
          backgroundColor: cardBg,
          gap: 8,
        }}
      >
        <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 6 }}>
          <Text style={{ color: colors.text, fontSize: 12, fontWeight: '600' }}>{t('studio.hudPulseTitle')}</Text>
          {pulse.peakHours.length > 0 ? (
            <Text testID="studio-hud-pulse-peak" style={{ color: colors.blocked, fontSize: 10, fontWeight: '600' }}>
              {t('studio.hudPulsePeak', { hour: pulse.peakHours[0], count: pulse.maxCount })}
            </Text>
          ) : (
            <Text style={{ color: colors.textMuted, fontSize: 10 }}>{t('studio.hudPulseEmpty')}</Text>
          )}
        </View>

        {/* 8-bar dynamic pulse chart */}
        <View style={{ flexDirection: 'row', alignItems: 'flex-end', justifyContent: 'space-between', height: 68, gap: 6, paddingTop: 12 }}>
          {pulse.buckets.map(b => {
            const barH = pulse.maxCount > 0 ? Math.max(4, Math.round((b.count / pulse.maxCount) * 44)) : 4;
            const barColor = b.isPeak ? colors.blocked : b.count > 0 ? colors.accent : colors.subtleFill;
            return (
              <View key={b.hour} style={{ flex: 1, alignItems: 'center', gap: 3 }}>
                {b.count > 0 ? (
                  <Text fixedSize style={{ color: b.isPeak ? colors.blocked : colors.textSecondary, fontSize: 9, fontWeight: '500' }}>
                    {b.count}
                  </Text>
                ) : null}
                <View
                  style={{
                    width: '68%',
                    height: barH,
                    borderRadius: radius.mark,
                    backgroundColor: barColor,
                  }}
                />
                <Text fixedSize style={{ color: colors.textMuted, fontSize: 9 }}>{b.hour}</Text>
              </View>
            );
          })}
        </View>

        {/* Honest LIVE vs Replay control strip with real-time clock highlight & scrubbable timeline */}
        <View
          style={{
            gap: 6,
            paddingTop: 6,
            borderTopWidth: 1,
            borderTopColor: colors.border,
          }}
        >
          <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 6 }}>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 5 }}>
              <Pressable
                testID="studio-hud-mode-live"
                accessibilityRole="button"
                onPress={() => onTimelineModeChange('live')}
                style={{
                  paddingHorizontal: 7,
                  paddingVertical: 2,
                  borderRadius: radius.pill,
                  borderWidth: 1,
                  borderColor: timelineMode === 'live' ? colors.running : colors.border,
                  backgroundColor: timelineMode === 'live' ? colors.tonalBg : panelBg,
                }}
              >
                <Text style={{ color: timelineMode === 'live' ? colors.running : colors.textMuted, fontSize: 10, fontWeight: '600' }}>
                  {t('studio.hudPulseLive')}
                </Text>
              </Pressable>
              <Pressable
                testID="studio-hud-replay-toggle"
                accessibilityRole="button"
                accessibilityLabel={replayPlaying ? t('studio.hudPulsePause') : t('studio.hudPulsePlay')}
                onPress={onToggleReplayPlay}
                style={{
                  flexDirection: 'row',
                  alignItems: 'center',
                  gap: 3,
                  paddingHorizontal: 7,
                  paddingVertical: 2,
                  borderRadius: radius.pill,
                  borderWidth: 1,
                  borderColor: timelineMode === 'replay' ? colors.accent : colors.border,
                  backgroundColor: timelineMode === 'replay' ? colors.tonalBg : panelBg,
                }}
              >
                <Ionicons name={replayPlaying ? 'pause' : 'play'} size={10} color={timelineMode === 'replay' ? colors.accent : colors.textSecondary} />
                <Text style={{ color: timelineMode === 'replay' ? colors.accent : colors.textSecondary, fontSize: 10, fontWeight: '500' }}>
                  {t('studio.hudPulseReplay')}
                </Text>
              </Pressable>
            </View>

            {/* Highlighted real timestamp badge for presenter pause-and-explain */}
            <View
              testID="studio-replay-real-time"
              style={{
                flexDirection: 'row',
                alignItems: 'center',
                gap: 4,
                paddingHorizontal: 7,
                paddingVertical: 2,
                borderRadius: radius.pill,
                borderWidth: 1,
                borderColor: timelineMode === 'replay' ? colors.blocked : colors.border,
                backgroundColor: timelineMode === 'replay' ? colors.tonalBg : panelBg,
              }}
            >
              <Ionicons name="time-outline" size={11} color={timelineMode === 'replay' ? colors.blocked : colors.textMuted} />
              <Text fixedSize style={{ color: timelineMode === 'replay' ? colors.blocked : colors.textSecondary, fontSize: 10, fontWeight: '600' }}>
                {replayClock.displayTime}
              </Text>
            </View>

            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 4 }}>
              {REPLAY_SPEEDS.map(sp => (
                <Pressable
                  key={sp}
                  accessibilityRole="button"
                  onPress={() => onReplaySpeedChange(sp)}
                  style={{
                    paddingHorizontal: 5,
                    paddingVertical: 1,
                    borderRadius: radius.mark,
                    borderWidth: 1,
                    borderColor: replaySpeed === sp ? colors.accent : colors.border,
                    backgroundColor: replaySpeed === sp ? colors.tonalBg : panelBg,
                  }}
                >
                  <Text style={{ color: replaySpeed === sp ? colors.accent : colors.textMuted, fontSize: 9, fontWeight: '500' }}>
                    {sp}×
                  </Text>
                </Pressable>
              ))}
            </View>
          </View>

          {/* Scrubbable 60-min compressed replay timeline bar */}
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
            <Pressable
              testID="studio-replay-scrubber"
              accessibilityLabel={t('studio.replayScrubA11y')}
              onLayout={e => setTrackWidth(e.nativeEvent.layout.width)}
              onPress={e => {
                const ratio = resolveScrubberPressRatio(e?.nativeEvent?.locationX, trackWidth);
                if (ratio !== null) onReplaySeek(ratio);
              }}
              style={{ flex: 1, height: 18, justifyContent: 'center', position: 'relative' }}
            >
              <View style={{ height: 5, borderRadius: radius.pill, backgroundColor: colors.subtleFill, overflow: 'hidden' }}>
                <View
                  style={{
                    width: `${Math.round(replayClock.progress01 * 100)}%`,
                    height: '100%',
                    borderRadius: radius.pill,
                    backgroundColor: timelineMode === 'replay' ? colors.blocked : colors.accent,
                  }}
                />
              </View>
              {Platform.OS === 'web'
                ? createElement('input', {
                  type: 'range',
                  min: 0,
                  max: 1000,
                  value: Math.round(replayClock.progress01 * 1000),
                  'aria-label': t('studio.replayScrubA11y'),
                  onClick: (ev: any) => { ev?.stopPropagation?.(); },
                  onMouseDown: (ev: any) => { ev?.stopPropagation?.(); },
                  onPointerDown: (ev: any) => { ev?.stopPropagation?.(); },
                  onInput: (ev: any) => {
                    const ratio = resolveScrubberRangeValue(ev?.target?.value, 1000);
                    if (ratio !== null) onReplaySeek(ratio);
                  },
                  onChange: (ev: any) => {
                    const ratio = resolveScrubberRangeValue(ev?.target?.value, 1000);
                    if (ratio !== null) onReplaySeek(ratio);
                  },
                  style: {
                    position: 'absolute',
                    inset: 0,
                    width: '100%',
                    height: '100%',
                    opacity: 0,
                    cursor: 'pointer',
                    margin: 0,
                  },
                })
                : null}
            </Pressable>
            <Text fixedSize style={{ color: colors.textMuted, fontSize: 9, fontWeight: '500' }}>
              {t('studio.replayProgressMeta', {
                elapsed: replayClock.elapsedMinutes,
                total: replayClock.targetMinutes,
              })}
            </Text>
          </View>
        </View>
      </View>

      {/* Section 3: Live Dual-Screen Preview (External mode) or Org Status (Generic CommHub mode) */}
      {dualScreens.length > 0 ? (
        <View
          testID="studio-hud-screens"
          style={{
            padding: spacing.sm + 2,
            borderRadius: radius.control,
            borderWidth: 1,
            borderColor: colors.border,
            backgroundColor: cardBg,
            gap: 8,
          }}
        >
          <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 6 }}>
            <Text style={{ color: colors.text, fontSize: 12, fontWeight: '600' }}>
              {t('studio.hudScreensTitle')}
            </Text>
            <Text style={{ color: colors.running, fontSize: 10, fontWeight: '500' }}>
              {t('studio.hudScreensMeta', {
                screens: pages.length,
                revisions: externalSnapshot?.revisionCount ?? 0,
              })}
            </Text>
          </View>
          <View style={{ flexDirection: 'row', gap: 8 }}>
            {dualScreens.map((page, idx) => {
              const isPageAt = idx === 0 && timelineMode === 'replay' && Boolean(pageAtMeta?.commit);
              const isAuto = idx === 0 && (isPageAt || Boolean(latestChanged?.triggeredByEvent));
              const rev = isPageAt && pageAtMeta?.commit
                ? pageAtMeta.commit
                : idx === 0 && latestChanged?.commit
                  ? latestChanged.commit
                  : resolveScreenPageRevision(page, null);
              return (
                <Pressable
                  key={page.id}
                  testID={`studio-hud-screen-${page.id}`}
                  accessibilityRole="button"
                  onPress={() => onOpenScreenPreview(page, rev)}
                  style={({ pressed }) => ({
                    flex: 1,
                    padding: spacing.sm,
                    borderRadius: radius.item,
                    borderWidth: 1,
                    borderColor: isAuto ? colors.blocked : colors.border,
                    backgroundColor: pressed ? colors.rowHover : panelBg,
                    gap: 6,
                  })}
                >
                  <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 4 }}>
                    <Ionicons name="browsers-outline" size={14} color={isAuto ? colors.blocked : colors.accent} />
                    <Text style={{ color: colors.textMuted, fontSize: 9 }} numberOfLines={1}>
                      {rev ? rev.slice(0, 7) : page.path || page.id}
                    </Text>
                  </View>
                  <Text style={{ color: colors.text, fontSize: 11, fontWeight: '600' }} numberOfLines={1}>
                    {page.name}
                  </Text>
                  <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}>
                    <Text style={{ color: isAuto ? colors.blocked : colors.accent, fontSize: 9, fontWeight: '500' }} numberOfLines={1}>
                      {isPageAt && pageAtMeta?.commit
                        ? t('studio.replayPageAtSynced', { commit: pageAtMeta.commit.slice(0, 7) })
                        : isAuto
                          ? t('studio.hudScreenAutoSwitch')
                          : t('studio.hudScreenOpen')}
                    </Text>
                    <Ionicons name="open-outline" size={11} color={colors.accent} />
                  </View>
                </Pressable>
              );
            })}
          </View>
        </View>
      ) : (
        <View
          testID="studio-hud-org-status"
          style={{
            padding: spacing.sm + 2,
            borderRadius: radius.control,
            borderWidth: 1,
            borderColor: colors.border,
            backgroundColor: cardBg,
            gap: 4,
          }}
        >
          <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}>
            <Text style={{ color: colors.text, fontSize: 12, fontWeight: '600' }}>
              {t('studio.hudOrgStatusTitle')}
            </Text>
            <Text style={{ color: colors.accent, fontSize: 10, fontWeight: '500' }} numberOfLines={1}>
              {orgLabel}
            </Text>
          </View>
          <Text style={{ color: colors.textSecondary, fontSize: 11 }}>
            {t('studio.hudOrgStatusGroups', {
              groups: topology.groups.length,
              links: topology.links.length,
            })}
          </Text>
          <Text style={{ color: colors.textMuted, fontSize: 10 }}>
            {t('studio.hudOrgStatusMode')}
          </Text>
        </View>
      )}

      {/* Section 4: Recent Cross-Group Handoff Live Stream */}
      <View testID="studio-hud-stream" style={{ gap: 6 }}>
        <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}>
          <Text style={{ color: colors.text, fontSize: 12, fontWeight: '600' }}>
            {t('studio.hudStreamTitle')}
          </Text>
          <Text style={{ color: colors.textMuted, fontSize: 10 }}>
            {t('studio.hudStreamCount', { count: visibleFeed.length })}
          </Text>
        </View>
        {visibleFeed.length === 0 ? (
          <View style={{ padding: spacing.sm + 2, borderRadius: radius.item, borderWidth: 1, borderColor: colors.border, backgroundColor: cardBg }}>
            <Text style={{ color: colors.textMuted, fontSize: 11 }}>{t('studio.hudStreamEmpty')}</Text>
          </View>
        ) : visibleFeed.slice(0, 6).map(ev => {
          const actionColor = ev.action === 'ack'
            ? colors.running
            : ev.action === 'merge'
              ? colors.blocked
              : ev.action === 'push_branch'
                ? colors.broadcast
                : colors.accent;
          return (
            <View
              key={ev.id}
              style={{
                paddingHorizontal: spacing.sm + 2,
                paddingVertical: 7,
                borderRadius: radius.item,
                borderWidth: 1,
                borderColor: colors.border,
                backgroundColor: cardBg,
                gap: 2,
              }}
            >
              <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 6 }}>
                <Text style={{ color: actionColor, fontSize: 10, fontWeight: '600', flex: 1 }} numberOfLines={1}>
                  {ev.fromLabel} → {ev.toLabel}
                </Text>
                {ev.timeLabel ? (
                  <Text style={{ color: colors.textMuted, fontSize: 9 }}>{ev.timeLabel}</Text>
                ) : null}
              </View>
              <Text style={{ color: colors.text, fontSize: 11 }} numberOfLines={2}>
                {ev.summary}
              </Text>
            </View>
          );
        })}
      </View>

      <Text style={{ color: colors.textMuted, fontSize: 10 }}>{t('studio.demoNotice')}</Text>
    </ScrollView>
  );
}
