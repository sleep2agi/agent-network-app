// #6329 + #6330 + #6331 (parent #6289) — Independent Desktop Collaboration Studio screen:
// PR 1: Top header + searchable multi-org architecture switcher + dark three-zone skeleton.
// PR 2: Dynamic 42px delivery progress strip + upper "people-only" topology canvas.
// PR 3: Lower 2x5 pure project board + right 448px Live HUD <-> Employee Inspector Drawer
//       + sandboxed Live Screen Preview Modal.
// Zero coupling to existing OrgWorkspace / Legion screens.
import { useCallback, useEffect, useMemo, useState } from 'react';
import { ActivityIndicator, Pressable, ScrollView, View, useWindowDimensions } from 'react-native';
import type { HubConfig } from './api';
import { Ionicons } from './icons';
import { useTranslation } from './i18n-react';
import './i18n-studio';
import StudioProjectBoard from './StudioProjectBoard';
import StudioRightHud from './StudioRightHud';
import StudioScreenPreviewModal from './StudioScreenPreviewModal';
import StudioTopologyCanvas from './StudioTopologyCanvas';
import { buildStudioTopology, computeStudioProgressStages } from './studio-canvas-model';
import {
  buildStudioHandoffFeed,
  computeReplayRealTime,
  resolveBoardCardTarget,
  type StudioBoardFilter,
} from './studio-hud-board-model';
import {
  filterStudioOrgOptions,
  type StudioExternalAdapter,
  type StudioExternalPageRef,
  type StudioMember,
  type StudioRequirementItem,
} from './studio-model';
import { colors, mixHex, onThemeChange, radius, spacing } from './theme';
import { Text, TextInput } from './ui-text';
import { useStudioData } from './use-studio-data';

export interface StudioScreenProps {
  cfg: HubConfig;
  externalAdapters?: readonly StudioExternalAdapter[];
  /** Exposed for PR 3 (#6331) right-side Employee Inspector Drawer handoff. */
  onSelectMember?: (member: StudioMember | null) => void;
}

export default function StudioScreen({ cfg, externalAdapters, onSelectMember }: StudioScreenProps) {
  const { t } = useTranslation();
  const { width: winWidth } = useWindowDimensions();
  const [themeTick, setThemeTick] = useState(0);
  useEffect(() => onThemeChange(() => setThemeTick(v => v + 1)), []);

  const [dropdownOpen, setDropdownOpen] = useState(false);
  const [orgQuery, setOrgQuery] = useState('');
  const [selectedMemberId, setSelectedMemberId] = useState<string | null>(null);
  const [boardFilter, setBoardFilter] = useState<StudioBoardFilter>('all');
  const [selectedCardId, setSelectedCardId] = useState<string | null>(null);
  const [previewTarget, setPreviewTarget] = useState<{ pageId: string; commit: string | null } | null>(null);
  const [timelineMode, setTimelineMode] = useState<'live' | 'replay'>('live');
  const [replayPlaying, setReplayPlaying] = useState(false);
  const [replaySpeed, setReplaySpeed] = useState<1 | 5 | 20>(5);
  const [replayProgress, setReplayProgress] = useState(1);

  const allLabel = t('studio.orgAll');
  const data = useStudioData(cfg, { allLabel, externalAdapters });

  const filteredOrgs = useMemo(
    () => filterStudioOrgOptions(data.orgOptions, orgQuery),
    [data.orgOptions, orgQuery],
  );

  // Clear selections when switching organizations so stale highlights never persist.
  useEffect(() => {
    setSelectedMemberId(null);
    setSelectedCardId(null);
    setBoardFilter('all');
    setPreviewTarget(null);
    setTimelineMode('live');
    setReplayPlaying(false);
    setReplayProgress(1);
    onSelectMember?.(null);
  }, [data.selectedOrgId, onSelectMember]);

  const replayFeedForClock = useMemo(
    () => buildStudioHandoffFeed({
      liveFlowEvents: data.liveFlowEvents,
      externalSnapshot: data.externalSnapshot,
      useReplayEvents: true,
      limit: 120,
    }),
    [data.liveFlowEvents, data.externalSnapshot],
  );

  const replayClock = useMemo(
    () => computeReplayRealTime({
      replayPlan: data.externalSnapshot?.replayPlan ?? null,
      feed: replayFeedForClock,
      progress01: replayProgress,
    }),
    [data.externalSnapshot?.replayPlan, replayFeedForClock, replayProgress],
  );

  useEffect(() => {
    if (timelineMode !== 'replay' || !replayPlaying) return;
    const stepMs = 400;
    const durationSec = Math.max(60, replayClock.targetMinutes * 60);
    const delta = (replaySpeed / durationSec) * (stepMs / 1000);
    const timer = setInterval(() => {
      setReplayProgress(prev => {
        const next = prev + delta;
        if (next >= 1) {
          setReplayPlaying(false);
          return 1;
        }
        return Number(next.toFixed(4));
      });
    }, stepMs);
    return () => clearInterval(timer);
  }, [timelineMode, replayPlaying, replaySpeed, replayClock.targetMinutes]);

  const handleTimelineModeChange = useCallback((mode: 'live' | 'replay') => {
    setTimelineMode(mode);
    if (mode === 'live') {
      setReplayPlaying(false);
      setReplayProgress(1);
    }
  }, []);

  const handleToggleReplayPlay = useCallback(() => {
    if (timelineMode === 'live') {
      setTimelineMode('replay');
      setReplayProgress(0.15);
      setReplayPlaying(true);
    } else {
      if (replayProgress >= 1) setReplayProgress(0.1);
      setReplayPlaying(p => !p);
    }
  }, [timelineMode, replayProgress]);

  const handleReplaySeek = useCallback((progress01: number) => {
    if (!Number.isFinite(progress01)) return;
    setTimelineMode('replay');
    setReplayProgress(Math.max(0, Math.min(1, progress01)));
  }, []);

  const progressStages = useMemo(
    () => computeStudioProgressStages({
      members: data.members,
      requirements: data.requirements,
      liveFlowEvents: data.liveFlowEvents,
      externalSnapshot: data.externalSnapshot,
    }),
    [data.members, data.requirements, data.liveFlowEvents, data.externalSnapshot],
  );

  const defaultGroupName = t('studio.canvasDefaultGroup');
  const topology = useMemo(
    () => buildStudioTopology({
      members: data.members,
      requirements: data.requirements,
      metrics: data.metrics,
      orgData: data.orgData,
      selectedOrgId: data.selectedOrgId,
      liveFlowEvents: data.liveFlowEvents,
      liveFlowEdges: data.liveFlowEdges,
      externalSnapshot: data.externalSnapshot,
      defaultGroupName,
    }),
    [
      data.members,
      data.requirements,
      data.metrics,
      data.orgData,
      data.selectedOrgId,
      data.liveFlowEvents,
      data.liveFlowEdges,
      data.externalSnapshot,
      defaultGroupName,
    ],
  );

  const boardItems = useMemo(
    () => (data.externalSnapshot?.items?.length ? data.externalSnapshot.items : data.requirements),
    [data.externalSnapshot?.items, data.requirements],
  );

  const selectedCard = useMemo(
    () => (selectedCardId ? boardItems.find(i => i.id === selectedCardId) ?? null : null),
    [boardItems, selectedCardId],
  );

  const boardHighlight = useMemo(
    () => resolveBoardCardTarget(selectedCard, topology),
    [selectedCard, topology],
  );

  const handleSelectMember = useCallback(
    (nodeId: string | null) => {
      setSelectedMemberId(nodeId);
      if (nodeId) setSelectedCardId(null);
      const found = nodeId ? topology.allNodes.find(n => n.nodeId === nodeId)?.member ?? null : null;
      onSelectMember?.(found);
    },
    [topology.allNodes, onSelectMember],
  );

  const handleSelectBoardCard = useCallback((item: StudioRequirementItem | null) => {
    setSelectedCardId(item?.id ?? null);
    if (item) {
      setSelectedMemberId(null);
      onSelectMember?.(null);
    }
  }, [onSelectMember]);

  const handleClearCanvasSelection = useCallback(() => {
    setSelectedCardId(null);
  }, []);

  const handleOpenScreenPreview = useCallback((page: StudioExternalPageRef, commit: string | null) => {
    setPreviewTarget({ pageId: page.id, commit });
  }, []);

  // Dark command-center surfaces derived from theme tokens (no hardcoded hex).
  const palette = useMemo(() => {
    void themeTick;
    const shellBg = mixHex(colors.bg, colors.card, 0.25);
    const panelBg = mixHex(colors.card, colors.bg, 0.35);
    const cardBg = mixHex(colors.card, colors.subtleFill, 0.4);
    const borderSubtle = colors.border;
    return { shellBg, panelBg, cardBg, borderSubtle };
  }, [themeTick]);

  const wide = winWidth >= 1080;
  const deptCount = Math.max(0, data.orgOptions.length - 1);

  return (
    <View testID="studio-screen" style={{ flex: 1, backgroundColor: palette.shellBg }}>
      {/* Top command bar: multi-org switcher + live counters + mode badge + refresh */}
      <View
        testID="studio-topbar"
        style={{
          flexDirection: 'row',
          alignItems: 'center',
          justifyContent: 'space-between',
          flexWrap: 'wrap',
          gap: spacing.sm,
          paddingHorizontal: spacing.md,
          paddingVertical: spacing.sm,
          borderBottomWidth: 1,
          borderBottomColor: palette.borderSubtle,
          backgroundColor: palette.panelBg,
          zIndex: 20,
        }}
      >
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: spacing.sm, flexWrap: 'wrap', flex: 1, minWidth: 0 }}>
          <Pressable
            testID="studio-org-switcher"
            accessibilityRole="button"
            accessibilityState={{ expanded: dropdownOpen }}
            onPress={() => setDropdownOpen(v => !v)}
            style={({ pressed }) => ({
              flexDirection: 'row',
              alignItems: 'center',
              gap: spacing.xs,
              minHeight: 36,
              paddingHorizontal: spacing.sm + 4,
              paddingVertical: 6,
              borderRadius: radius.item,
              borderWidth: 1,
              borderColor: dropdownOpen ? colors.accent : palette.borderSubtle,
              backgroundColor: pressed ? colors.rowHover : palette.cardBg,
            })}
          >
            <Ionicons name="pulse-outline" size={16} color={colors.accent} />
            <Text style={{ color: colors.text, fontSize: 13, fontWeight: '600', maxWidth: 260 }} numberOfLines={1}>
              {data.selectedOrg.pathLabel}
            </Text>
            <Ionicons name={dropdownOpen ? 'chevron-up' : 'chevron-down'} size={14} color={colors.textSecondary} />
          </Pressable>

          <View
            testID="studio-stats-pill"
            style={{
              paddingHorizontal: spacing.sm + 2,
              paddingVertical: 5,
              borderRadius: radius.pill,
              backgroundColor: palette.cardBg,
              borderWidth: 1,
              borderColor: palette.borderSubtle,
            }}
          >
            <Text style={{ color: colors.textSecondary, fontSize: 12, fontWeight: '500' }}>
              {t('studio.statsMembers', {
                total: data.metrics.totalMembers,
                working: data.metrics.workingCount,
                online: data.metrics.onlineCount,
              })}
            </Text>
          </View>

          <View
            testID="studio-mode-badge"
            style={{
              paddingHorizontal: spacing.sm + 2,
              paddingVertical: 5,
              borderRadius: radius.pill,
              backgroundColor: colors.tonalBg,
            }}
          >
            <Text style={{ color: colors.accent, fontSize: 12, fontWeight: '500' }}>
              {t(data.metrics.mode === 'external' ? 'studio.modeExternal' : 'studio.modeGeneric')}
            </Text>
          </View>
        </View>

        <View style={{ flexDirection: 'row', alignItems: 'center', gap: spacing.sm }}>
          <View
            style={{
              flexDirection: 'row',
              alignItems: 'center',
              gap: 6,
              paddingHorizontal: spacing.sm + 2,
              paddingVertical: 5,
              borderRadius: radius.pill,
              backgroundColor: palette.cardBg,
              borderWidth: 1,
              borderColor: palette.borderSubtle,
            }}
          >
            <View style={{ width: 7, height: 7, borderRadius: radius.pill, backgroundColor: colors.running }} />
            <Text style={{ color: colors.running, fontSize: 11, fontWeight: '600' }}>{t('studio.liveTag')}</Text>
            <Text style={{ color: colors.textSecondary, fontSize: 12 }}>
              {t('studio.statsReqs', { active: data.metrics.activeItems, done: data.metrics.doneItems })}
            </Text>
          </View>

          <Pressable
            testID="studio-refresh"
            accessibilityRole="button"
            accessibilityLabel={t('studio.refresh')}
            onPress={data.refresh}
            disabled={data.refreshing}
            style={({ pressed }) => ({
              flexDirection: 'row',
              alignItems: 'center',
              gap: 4,
              minHeight: 34,
              paddingHorizontal: spacing.sm + 2,
              borderRadius: radius.item,
              borderWidth: 1,
              borderColor: palette.borderSubtle,
              backgroundColor: pressed ? colors.rowHover : palette.cardBg,
              opacity: data.refreshing ? 0.55 : 1,
            })}
          >
            {data.refreshing ? (
              <ActivityIndicator size="small" color={colors.accent} />
            ) : (
              <Ionicons name="refresh-outline" size={14} color={colors.textSecondary} />
            )}
            <Text style={{ color: colors.textSecondary, fontSize: 12, fontWeight: '500' }}>{t('studio.refresh')}</Text>
          </Pressable>
        </View>
      </View>

      {/* Multi-org dropdown overlay */}
      {dropdownOpen ? (
        <View
          testID="studio-org-dropdown"
          style={{
            position: 'absolute',
            top: 52,
            left: spacing.md,
            width: 360,
            maxWidth: Math.max(280, winWidth - 32),
            maxHeight: 380,
            borderRadius: radius.control,
            borderWidth: 1,
            borderColor: colors.floatingBorder,
            backgroundColor: colors.floatingBg,
            padding: spacing.sm + 2,
            gap: spacing.sm,
            zIndex: 50,
          }}
        >
          <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}>
            <Text style={{ color: colors.textSecondary, fontSize: 12, fontWeight: '500' }}>
              {t('studio.orgSwitchTitle')}
            </Text>
            <Text style={{ color: colors.textMuted, fontSize: 11 }}>
              {t('studio.orgDeptCount', { count: deptCount })}
            </Text>
          </View>

          <TextInput
            testID="studio-org-search"
            value={orgQuery}
            onChangeText={setOrgQuery}
            placeholder={t('studio.orgSearchPlaceholder')}
            placeholderTextColor={colors.textMuted}
            autoCapitalize="none"
            autoCorrect={false}
            style={{
              minHeight: 36,
              paddingHorizontal: spacing.sm + 2,
              borderRadius: radius.item,
              borderWidth: 1,
              borderColor: palette.borderSubtle,
              backgroundColor: colors.inputBg,
              color: colors.text,
              fontSize: 13,
            }}
          />

          <ScrollView style={{ maxHeight: 270 }} contentContainerStyle={{ gap: 6 }}>
            {filteredOrgs.length === 0 ? (
              <Text style={{ color: colors.textMuted, fontSize: 12, paddingVertical: spacing.sm }}>
                {t('studio.orgEmpty')}
              </Text>
            ) : filteredOrgs.map(opt => {
              const selected = opt.id === data.selectedOrg.id;
              return (
                <Pressable
                  key={opt.id}
                  testID={`studio-org-option-${opt.id}`}
                  accessibilityRole="button"
                  accessibilityState={{ selected }}
                  onPress={() => {
                    data.setSelectedOrgId(opt.id);
                    setDropdownOpen(false);
                    setOrgQuery('');
                  }}
                  style={({ pressed }) => ({
                    flexDirection: 'row',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                    gap: spacing.sm,
                    paddingHorizontal: spacing.sm + 2,
                    paddingVertical: spacing.sm,
                    borderRadius: radius.item,
                    borderWidth: 1,
                    borderColor: selected ? colors.accent : palette.borderSubtle,
                    backgroundColor: selected ? colors.tonalBg : pressed ? colors.rowHover : palette.cardBg,
                  })}
                >
                  <View style={{ flex: 1, minWidth: 0, gap: 2 }}>
                    <Text style={{ color: colors.text, fontSize: 13, fontWeight: selected ? '600' : '500' }} numberOfLines={1}>
                      {opt.pathLabel}
                    </Text>
                    <Text style={{ color: colors.textMuted, fontSize: 11 }} numberOfLines={1}>
                      {t('studio.orgMembersMeta', { count: opt.memberCount, groups: opt.childCount })}
                    </Text>
                  </View>
                  <View
                    style={{
                      paddingHorizontal: spacing.sm,
                      paddingVertical: 2,
                      borderRadius: radius.pill,
                      backgroundColor: selected ? colors.accent : colors.subtleFill,
                    }}
                  >
                    <Text style={{ color: selected ? colors.onAccent : colors.textSecondary, fontSize: 11, fontWeight: '500' }}>
                      {t(selected ? 'studio.orgCurrent' : opt.isAll ? 'studio.orgAllBadge' : 'studio.orgSwitchable')}
                    </Text>
                  </View>
                </Pressable>
              );
            })}
          </ScrollView>
        </View>
      ) : null}

      {/* 42px Dynamic Global Delivery Progress Strip (strictly computed from live data) */}
      <View
        testID="studio-progress-strip"
        style={{
          height: 42,
          flexDirection: 'row',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: spacing.md,
          paddingHorizontal: spacing.md,
          borderBottomWidth: 1,
          borderBottomColor: palette.borderSubtle,
          backgroundColor: palette.panelBg,
        }}
      >
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: spacing.sm, flex: 1, minWidth: 0 }}>
          <Text testID="studio-progress-pct" style={{ color: colors.textSecondary, fontSize: 12, fontWeight: '600' }}>
            {t('studio.progressLabel', { pct: data.metrics.overallProgressPct })}
          </Text>
          <View style={{ flex: 1, maxWidth: 280, height: 6, borderRadius: radius.pill, backgroundColor: colors.subtleFill, overflow: 'hidden' }}>
            <View
              style={{
                width: `${Math.max(0, Math.min(100, data.metrics.overallProgressPct))}%`,
                height: '100%',
                borderRadius: radius.pill,
                backgroundColor: data.metrics.overallProgressPct >= 100 ? colors.running : colors.accent,
              }}
            />
          </View>
        </View>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6, flexShrink: 0 }}>
          {progressStages.map(stage => {
            const isDone = stage.status === 'done';
            const isActive = stage.status === 'active';
            const stageColor = isDone ? colors.running : isActive ? colors.blocked : colors.textMuted;
            const stageText = stage.label
              ? stage.label
              : stage.labelKey
                ? `${t(stage.labelKey)}${stage.countText ? ` (${stage.countText})` : ''}`
                : '';
            return (
              <View
                key={stage.id}
                testID={`studio-stage-${stage.id}`}
                style={{
                  flexDirection: 'row',
                  alignItems: 'center',
                  gap: 4,
                  paddingHorizontal: spacing.sm,
                  paddingVertical: 3,
                  borderRadius: radius.pill,
                  borderWidth: 1,
                  borderColor: isDone || isActive ? stageColor : palette.borderSubtle,
                  backgroundColor: isDone || isActive ? colors.tonalBg : palette.cardBg,
                }}
              >
                <View style={{ width: 6, height: 6, borderRadius: radius.pill, backgroundColor: stageColor }} />
                <Text style={{ color: stageColor, fontSize: 11, fontWeight: '500' }} numberOfLines={1}>
                  {stageText}
                </Text>
              </View>
            );
          })}
        </View>
      </View>

      {data.error ? (
        <View style={{ paddingHorizontal: spacing.md, paddingVertical: 6, backgroundColor: colors.subtleFill }}>
          <Text style={{ color: colors.failed, fontSize: 12 }}>{t('studio.errorHint')}</Text>
        </View>
      ) : null}

      {/* Main three-zone skeleton: left (canvas + 226px board) + right (448px HUD) */}
      <View style={{ flex: 1, flexDirection: wide ? 'row' : 'column', minHeight: 0 }}>
        {/* Left column: upper canvas + lower 226px board */}
        <View style={{ flex: 1, minWidth: 0, minHeight: 0 }}>
          {/* Upper zone: People-only Collaboration Topology Canvas (PR 2 #6330) */}
          <View testID="studio-canvas-zone" style={{ flex: 1, minHeight: 260 }}>
            {data.loading ? (
              <View style={{ flex: 1, alignItems: 'center', justifyContent: 'center' }}>
                <ActivityIndicator color={colors.accent} />
              </View>
            ) : topology.allNodes.length === 0 ? (
              <View style={{ flex: 1, padding: spacing.md, justifyContent: 'center' }}>
                <View style={{ padding: spacing.lg, borderRadius: radius.control, borderWidth: 1, borderColor: palette.borderSubtle, backgroundColor: palette.panelBg }}>
                  <Text style={{ color: colors.textMuted, fontSize: 13 }}>{t('studio.canvasEmpty')}</Text>
                </View>
              </View>
            ) : (
              <StudioTopologyCanvas
                topology={topology}
                selectedMemberId={selectedMemberId}
                boardHighlightedNodeId={boardHighlight?.ownerNodeId ?? null}
                boardHighlightedGroupId={boardHighlight?.groupId ?? null}
                onSelectMember={handleSelectMember}
                onClearCanvasSelection={handleClearCanvasSelection}
                orgLabel={data.selectedOrg.pathLabel}
                themeTick={themeTick}
              />
            )}
          </View>

          {/* Lower zone: 226px Pure 2x5 Project Delivery Board (PR 3 #6331) */}
          <StudioProjectBoard
            testID="studio-board-zone"
            orgName={data.selectedOrg.name}
            items={boardItems}
            externalSnapshot={data.externalSnapshot}
            filter={boardFilter}
            onFilterChange={setBoardFilter}
            selectedCardId={selectedCardId}
            onSelectCard={handleSelectBoardCard}
            wide={wide}
            themeTick={themeTick}
          />
        </View>

        {/* Right column: 448px Persistent Live HUD <-> Employee Inspector Drawer (PR 3 #6331 + PR 4 #6337) */}
        <StudioRightHud
          testID="studio-hud-zone"
          wide={wide}
          themeTick={themeTick}
          orgLabel={data.selectedOrg.pathLabel}
          topology={topology}
          requirements={boardItems}
          liveFlowEvents={data.liveFlowEvents}
          metrics={data.metrics}
          externalSnapshot={data.externalSnapshot}
          selectedMemberId={selectedMemberId}
          onSelectMember={handleSelectMember}
          onSelectBoardCard={handleSelectBoardCard}
          onOpenScreenPreview={handleOpenScreenPreview}
          timelineMode={timelineMode}
          replayPlaying={replayPlaying}
          replaySpeed={replaySpeed}
          replayClock={replayClock}
          onTimelineModeChange={handleTimelineModeChange}
          onToggleReplayPlay={handleToggleReplayPlay}
          onReplaySpeedChange={setReplaySpeed}
          onReplaySeek={handleReplaySeek}
          fetchPageAt={data.fetchPageAt}
        />
      </View>

      {/* Sandboxed Live Screen Preview Modal (PR 3 #6331 + PR 4 #6337 replay page-at sync) */}
      <StudioScreenPreviewModal
        visible={Boolean(previewTarget)}
        baseUrl={data.externalSnapshot?.baseUrl}
        pages={data.externalSnapshot?.pages ?? []}
        initialPageId={previewTarget?.pageId ?? null}
        initialCommit={previewTarget?.commit ?? null}
        onClose={() => setPreviewTarget(null)}
        timelineMode={timelineMode}
        replayPlaying={replayPlaying}
        replayClock={replayClock}
        onToggleReplayPlay={handleToggleReplayPlay}
        onReplaySeek={handleReplaySeek}
        fetchPageAt={data.fetchPageAt}
      />
    </View>
  );
}
