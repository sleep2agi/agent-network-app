// #6331 + #6349 (parent #6289) — Right Fixed 448px Persistent Dark Tactical Live HUD <-> Employee Inspector Drawer.
// 100% pure real-time LIVE system (ZERO replay controls, ZERO demo notices, locked STUDIO_PALETTE):
//  1) Live Engineering / Org Ledger (large luminous KPI numbers + emerald LIVE badge)
//  2) 8-Hour Activity Pulse Bar Chart (amber-gold peak bars + cyan active bars + pure LIVE summary strip)
//  3) Live Dual-Screen Output (external mode) or 2x2 Dark Telemetry Cards (generic CommHub mode)
//  4) Recent Cross-Team Handoff Live Stream (LIVE TAIL badge + colored left-accent dark cards)
//  5) Employee Inspector Drawer when a canvas avatar is clicked
import { useMemo } from 'react';
import { Pressable, ScrollView, View } from 'react-native';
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
} from './studio-hud-board-model';
import type {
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
}

const LEDGER_VALUE_COLORS = [P.textBright, P.cyan, P.emerald, P.amber] as const;

export default function StudioRightHud({
  testID = 'studio-hud-zone',
  width,
  wide,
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

  const dualScreens = useMemo(() => {
    if (pages.length === 0) return [];
    const primary = latestChanged?.page ?? pages[0];
    const secondary = pages.find(p => p.id !== primary.id) ?? null;
    return secondary ? [primary, secondary] : [primary];
  }, [pages, latestChanged]);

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
                  <Text style={{ color: P.cyan, fontSize: 10, fontWeight: '600' }}>{node.code}</Text>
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
                  <Text style={{ color: P.emerald, fontSize: 10, fontWeight: '600' }}>{task.progressPct}%</Text>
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
                    <Text style={{ color: P.textMuted, fontSize: 10, fontWeight: '500' }}>{row.label}:</Text>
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
                        <Text style={{ color: P.textBright, fontSize: 10, fontWeight: '500' }}>{peer.displayName}</Text>
                        <Text style={{ color: row.tone, fontSize: 9, fontWeight: '600' }}>×{peer.weight}</Text>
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
                  <Text style={{ color: P.cyan, fontSize: 10, fontWeight: '500' }} numberOfLines={1}>
                    {rec.kind} · {rec.peerLabel}
                  </Text>
                  {rec.timeLabel ? (
                    <Text style={{ color: P.textMuted, fontSize: 10 }}>{rec.timeLabel}</Text>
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
        contentContainerStyle={{ padding: 14, gap: 12 }}
      >
      {/* Section 1: Live Engineering / Organization Ledger */}
      <View
        testID="studio-hud-ledger"
        style={{
          padding: 12,
          borderRadius: radius.control,
          borderWidth: 1,
          borderColor: P.border,
          backgroundColor: P.cardBg,
          gap: 10,
        }}
      >
        <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}>
          <Text style={{ color: P.textBright, fontSize: 12, fontWeight: '600' }}>{t('studio.hudTitle')}</Text>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 5 }}>
            <View style={{ width: 6, height: 6, borderRadius: radius.pill, backgroundColor: P.emerald }} />
            <Text style={{ color: P.emerald, fontSize: 10, fontWeight: '600' }}>{t('studio.liveTag')}</Text>
          </View>
        </View>
        <View style={{ flexDirection: 'row', gap: 8 }}>
          {ledgerCells.map((cell, idx) => (
            <View
              key={cell.key}
              style={{
                flex: 1,
                paddingHorizontal: 10,
                paddingVertical: 9,
                borderRadius: radius.item,
                borderWidth: 1,
                borderColor: P.border,
                backgroundColor: P.hubCellBg,
                gap: 3,
              }}
            >
              <Text
                style={{ color: LEDGER_VALUE_COLORS[idx % LEDGER_VALUE_COLORS.length], fontSize: 19, fontWeight: '600' }}
                numberOfLines={1}
              >
                {cell.value}
              </Text>
              <Text style={{ color: P.textMuted, fontSize: 10 }} numberOfLines={1}>
                {cell.label}
              </Text>
            </View>
          ))}
        </View>
      </View>

      {/* Section 2: 8-Hour Activity Pulse Bar Chart (100% Pure LIVE — ZERO Replay Controls!) */}
      <View
        testID="studio-hud-pulse"
        style={{
          padding: 12,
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
              <Text testID="studio-hud-pulse-peak" style={{ color: P.amber, fontSize: 10, fontWeight: '600' }}>
                {t('studio.hudPulsePeak', { hour: pulse.peakHours[0], count: pulse.maxCount })}
              </Text>
            </View>
          ) : (
            <Text style={{ color: P.cyan, fontSize: 10, fontWeight: '500' }}>{t('studio.hudPulseLive')}</Text>
          )}
        </View>

        {pulse.totalEvents > 0 && (
          <View style={{ flexDirection: 'row', alignItems: 'flex-end', justifyContent: 'space-between', height: 84, gap: 7, paddingTop: 14 }}>
            {pulse.buckets.map((b, idx) => {
              const barH = pulse.maxCount > 0 && b.count > 0
                ? Math.max(10, Math.round((b.count / pulse.maxCount) * 52))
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
                    <Text fixedSize style={{ color: b.isPeak ? P.amber : P.textSecondary, fontSize: 9, fontWeight: '600' }}>
                      {b.count}
                    </Text>
                  ) : (
                    <View style={{ height: 11 }} />
                  )}
                  <View
                    style={{
                      width: '52%',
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
                  <Text fixedSize style={{ color: P.textMuted, fontSize: 9 }}>{b.hour}</Text>
                </View>
              );
            })}
          </View>
        )}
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
          <Text style={{ color: P.textSecondary, fontSize: 10, fontWeight: '500' }} numberOfLines={1}>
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
            <Text style={{ color: P.emerald, fontSize: 10, fontWeight: '600' }}>{t('studio.liveTag')}</Text>
          </View>
        </View>
      </View>

      {/* Section 3: Live Dual-Screen Output (External mode) or 2x2 Dark Telemetry Grid (Generic mode) */}
      {dualScreens.length > 0 ? (
        <View
          testID="studio-hud-screens"
          style={{
            padding: 12,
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
            <Text style={{ color: P.emerald, fontSize: 10, fontWeight: '600' }}>
              {t('studio.hudScreensMeta', {
                screens: pages.length,
                revisions: externalSnapshot?.revisionCount ?? 0,
              })}
            </Text>
          </View>
          <View style={{ flexDirection: 'row', gap: 8 }}>
            {dualScreens.map((page, idx) => {
              const isAuto = idx === 0 && Boolean(latestChanged?.triggeredByEvent);
              const rev = idx === 0 && latestChanged?.commit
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
                    padding: 9,
                    borderRadius: radius.item,
                    borderWidth: 1,
                    borderColor: isAuto ? P.cyanBorder : P.borderBright,
                    backgroundColor: pressed ? P.cardHoverBg : P.hubCellBg,
                    gap: 7,
                  })}
                >
                  {/* Mini dark screen frame preview */}
                  <View
                    style={{
                      height: 62,
                      borderRadius: radius.mark,
                      borderWidth: 1,
                      borderColor: P.border,
                      backgroundColor: P.shellBg,
                      padding: 6,
                      justifyContent: 'space-between',
                    }}
                  >
                    <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}>
                      <View style={{ flexDirection: 'row', gap: 3 }}>
                        <View style={{ width: 4, height: 4, borderRadius: radius.pill, backgroundColor: P.cyan }} />
                        <View style={{ width: 4, height: 4, borderRadius: radius.pill, backgroundColor: P.emerald }} />
                        <View style={{ width: 4, height: 4, borderRadius: radius.pill, backgroundColor: P.amber }} />
                      </View>
                      <Text fixedSize style={{ color: P.emerald, fontSize: 8, fontWeight: '600' }}>
                        {rev ? rev.slice(0, 7) : t('studio.liveTag')}
                      </Text>
                    </View>
                    <View style={{ gap: 4 }}>
                      <View style={{ height: 4, width: '78%', borderRadius: radius.inline, backgroundColor: P.blueSoft }} />
                      <View style={{ flexDirection: 'row', gap: 4 }}>
                        <View style={{ flex: 1, height: 14, borderRadius: radius.inline, backgroundColor: P.cardBg }} />
                        <View style={{ flex: 1, height: 14, borderRadius: radius.inline, backgroundColor: P.cardBg }} />
                      </View>
                    </View>
                  </View>

                  <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 4 }}>
                    <Text style={{ color: P.textBright, fontSize: 11, fontWeight: '600', flex: 1 }} numberOfLines={1}>
                      {page.name}
                    </Text>
                    <Ionicons name="open-outline" size={12} color={isAuto ? P.amber : P.cyan} />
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
            padding: 12,
            borderRadius: radius.control,
            borderWidth: 1,
            borderColor: P.border,
            backgroundColor: P.cardBg,
            gap: 9,
          }}
        >
          <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 6 }}>
            <Text style={{ color: P.textBright, fontSize: 12, fontWeight: '600' }}>
              {t('studio.hudOrgStatusTitle')}
            </Text>
            <Text style={{ color: P.emerald, fontSize: 10, fontWeight: '600' }} numberOfLines={1}>
              {orgLabel}
            </Text>
          </View>

          {/* 2x2 dark telemetry status grid matching design-2.png */}
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 7 }}>
            {[
              {
                key: 'groups',
                title: t('studio.hudOrgCardGroups'),
                val: `${topology.groups.length}`,
                accent: P.cyan,
                bg: P.cyanSoft,
              },
              {
                key: 'links',
                title: t('studio.hudOrgCardLinks'),
                val: `${topology.links.filter(edge => edge.action !== 'hierarchy').length}`,
                accent: P.purple,
                bg: P.purpleSoft,
              },
              {
                key: 'events',
                title: t('studio.hudOrgCardEvents'),
                val: `${liveFlowEvents.length}`,
                accent: P.amber,
                bg: P.amberSoft,
              },
              {
                key: 'sync',
                title: t('studio.hudOrgCardSync'),
                val: t('studio.hudOrgCardSyncOk'),
                accent: P.emerald,
                bg: P.emeraldSoft,
              },
            ].map(card => (
              <View
                key={card.key}
                style={{
                  width: '48.5%',
                  paddingHorizontal: 9,
                  paddingVertical: 8,
                  borderRadius: radius.item,
                  borderWidth: 1,
                  borderColor: P.border,
                  backgroundColor: P.hubCellBg,
                  gap: 4,
                }}
              >
                <Text style={{ color: P.textSecondary, fontSize: 10, fontWeight: '500' }} numberOfLines={1}>
                  {card.title}
                </Text>
                <View style={{ alignSelf: 'flex-start', maxWidth: '100%', paddingHorizontal: 6, paddingVertical: 2, borderRadius: radius.mark, backgroundColor: card.bg }}>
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
          padding: 12,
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
            <Text style={{ color: P.cyan, fontSize: 10, fontWeight: '600' }}>
              {t('studio.hudStreamLiveTail')}
            </Text>
            <Text style={{ color: P.textMuted, fontSize: 10 }}>
              {t('studio.hudStreamCount', { count: visibleFeed.length })}
            </Text>
          </View>
        </View>

        {visibleFeed.length === 0 ? (
          <View style={{ padding: 10, borderRadius: radius.item, borderWidth: 1, borderColor: P.border, backgroundColor: P.hubCellBg }}>
            <Text style={{ color: P.textMuted, fontSize: 11 }}>{t('studio.hudStreamEmpty')}</Text>
          </View>
        ) : visibleFeed.slice(0, 6).map(ev => {
          const target = ev.targetId && topology.allNodes.some(n => n.nodeId === ev.targetId) ? ev.targetId : null;
          const actionColor = ev.action === 'ack'
            ? P.emerald
            : ev.action === 'merge'
              ? P.amber
              : ev.action === 'push_branch'
                ? P.purple
                : P.cyan;
          return (
            <Pressable
              key={ev.id}
              testID={`studio-event-${ev.id}`}
              accessibilityRole={target ? 'button' : undefined}
              disabled={!target}
              onPress={() => onSelectMember(target)}
              style={({ pressed }) => ({
                paddingHorizontal: 10,
                paddingVertical: 8,
                borderRadius: radius.item,
                borderWidth: 1,
                borderColor: P.border,
                borderLeftWidth: 3,
                borderLeftColor: actionColor,
                backgroundColor: pressed ? P.blueSoft : P.hubCellBg,
                gap: 3,
              })}
            >
              <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 6 }}>
                <View style={{ flexDirection: 'row', alignItems: 'center', gap: 5, flex: 1, minWidth: 0 }}>
                  {ev.timeLabel ? (
                    <Text style={{ color: P.textMuted, fontSize: 10, fontWeight: '500' }}>{ev.timeLabel}</Text>
                  ) : null}
                  <Text style={{ color: actionColor, fontSize: 10, fontWeight: '600', flexShrink: 1 }} numberOfLines={1}>
                    {ev.fromLabel} → {ev.toLabel}
                  </Text>
                </View>
                {target ? <Ionicons name="chevron-forward" size={12} color={P.textSecondary} /> : null}
              </View>
              <Text style={{ color: P.text, fontSize: 11 }} numberOfLines={2}>
                {ev.summary}
              </Text>
            </Pressable>
          );
        })}
      </View>
      </ScrollView>
    </View>
  );
}
