// Desktop Studio uses the available workspace rather than the outer window width.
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
import { studioLayout } from './studio-layout';
import { useStudioData } from './use-studio-data';

export interface StudioScreenProps {
  cfg: HubConfig;
  externalAdapters?: readonly StudioExternalAdapter[];
  /** Exposed for PR 3 (#6331) right-side Employee Inspector Drawer handoff. */
  onSelectMember?: (member: StudioMember | null) => void;
}

export default function StudioScreen({ cfg, externalAdapters, onSelectMember }: StudioScreenProps) {
  const { t } = useTranslation();
  const { width: winWidth, height: winHeight } = useWindowDimensions();
  const [size, setSize] = useState({ width: winWidth, height: winHeight });
  const { wide, side, boardRows } = studioLayout(size.width, size.height);
  const [pane, setPane] = useState<'map' | 'board' | 'activity'>('map');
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
    setPane('map');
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
      if (!wide) setPane(nodeId ? 'activity' : 'map');
      const found = nodeId ? topology.allNodes.find(n => n.nodeId === nodeId)?.member ?? null : null;
      onSelectMember?.(found);
    },
    [topology.allNodes, onSelectMember, wide],
  );

  const handleSelectBoardCard = useCallback((item: StudioRequirementItem | null) => {
    setSelectedCardId(item?.id ?? null);
    if (item) {
      const target = resolveBoardCardTarget(item, topology);
      if (target?.ownerNodeId || target?.groupId) setPane('map');
      setSelectedMemberId(null);
      onSelectMember?.(null);
    }
  }, [onSelectMember, topology]);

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

  const { metrics } = data;
  const compact = size.width < 660;
  const sections = [
    { id: 'map', label: t('studio.canvasTitle') },
    { id: 'board', label: t('studio.boardTitle') },
    { id: 'activity', label: selectedMemberId ? t('studio.inspectorTitle') : t('studio.hudTitle') },
  ] as const;
  const deptCount = Math.max(0, data.orgOptions.length - 1);

  return (
    <View testID="studio-screen" style={{ flex: 1, minWidth: 0, backgroundColor: palette.shellBg }}
      onLayout={e => {
        const { width, height } = e.nativeEvent.layout;
        if (width > 0 && height > 0 && (width !== size.width || height !== size.height)) setSize({ width, height });
      }}>
      <View testID="studio-topbar" style={{ flexDirection: 'row', alignItems: 'center', gap: 12, minHeight: 56, paddingHorizontal: 16, backgroundColor: colors.card, zIndex: 20 }}>
        <Pressable testID="studio-org-switcher" accessibilityRole="button" accessibilityState={{ expanded: dropdownOpen }}
          onPress={() => setDropdownOpen(v => !v)}
          style={({ pressed }) => ({
            flexDirection: 'row', flexShrink: 1, minWidth: 0, alignItems: 'center', gap: 8, minHeight: 38,
            borderRadius: radius.item, backgroundColor: pressed || dropdownOpen ? colors.rowHover : 'transparent',
          })}>
          <Ionicons name="git-network-outline" size={21} color={colors.accent} />
          <Text numberOfLines={1} style={{ flexShrink: 1, color: colors.text, fontSize: 18, fontWeight: '600' }}>{data.selectedOrg.pathLabel}</Text>
          <Ionicons name={dropdownOpen ? 'chevron-up' : 'chevron-down'} size={15} color={colors.textSecondary} />
        </Pressable>
        <View style={{ flex: 1 }} />
        {compact ? null : (
          <View testID="studio-stats-pill" style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
            <View style={{ width: 7, height: 7, borderRadius: radius.pill, backgroundColor: data.error ? colors.failed : colors.running }} />
            <Text style={{ color: colors.textSecondary, fontSize: 13 }}>
              {t('studio.runningCount', { count: metrics.workingCount })}
            </Text>
          </View>
        )}
        <Pressable testID="studio-refresh" accessibilityRole="button" accessibilityLabel={t('studio.refresh')}
          onPress={data.refresh} disabled={data.refreshing}
          style={({ pressed }) => ({
            flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 5, minWidth: 36, minHeight: 34,
            paddingHorizontal: compact ? 6 : 11, borderWidth: 1, borderColor: palette.borderSubtle, borderRadius: radius.item,
            backgroundColor: pressed ? colors.rowHover : colors.card,
          })}>
          {data.refreshing ? <ActivityIndicator size="small" color={colors.accent} /> :
            <Ionicons name="refresh-outline" size={16} color={colors.textSecondary} />}
          {!compact && <Text style={{ fontSize: 13, color: colors.textSecondary }}>{t('studio.refresh')}</Text>}
        </Pressable>
      </View>

      {/* Multi-org dropdown overlay */}
      {dropdownOpen ? (
        <View
          testID="studio-org-dropdown"
          style={{
            position: 'absolute',
            top: 54,
            left: spacing.md,
            width: 360,
            maxWidth: Math.max(0, size.width - 28),
            maxHeight: Math.min(380, size.height - 72),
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

      <View testID="studio-progress-strip" style={{ flexDirection: 'row', alignItems: 'center', gap: compact ? 12 : 20,
        paddingHorizontal: compact ? 16 : 20, paddingBottom: 14, paddingTop: 4, borderBottomWidth: 1,
        borderBottomColor: palette.borderSubtle, backgroundColor: colors.card }}>
        <View style={{ width: compact ? 84 : '22%', maxWidth: 264, gap: 8 }}>
          <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 6 }}>
            <Text style={{ color: colors.textSecondary, fontSize: 12, flexShrink: 1 }}>{t('studio.progressShort')}</Text>
            <Text testID="studio-progress-pct" style={{ color: colors.text, fontSize: 16, fontWeight: '600' }}>{metrics.overallProgressPct}%</Text>
          </View>
          <View style={{ height: 6, backgroundColor: colors.subtleFill, borderRadius: radius.pill, overflow: 'hidden' }}>
            <View style={{ width: `${Math.min(100, Math.max(0, metrics.overallProgressPct))}%`, height: '100%', backgroundColor: colors.accent, borderRadius: radius.pill }} />
          </View>
        </View>
        <ScrollView horizontal showsHorizontalScrollIndicator={false} style={{ flex: 1 }} contentContainerStyle={{ flexGrow: 1 }}>
          {progressStages.map(stage => {
            const [value, total] = (stage.countText || '').split('/');
            return (
              <View key={stage.id} testID={`studio-stage-${stage.id}`}
                style={{ flex: 1, minWidth: compact ? 98 : 114, paddingHorizontal: compact ? 12 : 20, justifyContent: 'center',
                  borderLeftColor: palette.borderSubtle, borderLeftWidth: 1, gap: 2 }}>
                {stage.labelKey ? (
                  <>
                    <Text numberOfLines={1} style={{ fontSize: 12, color: colors.textSecondary }}>{t(stage.labelKey)}</Text>
                    <Text numberOfLines={1} style={{ fontSize: 19, fontWeight: '600', color: colors.text, fontVariant: ['tabular-nums'] }}>
                      {value}{total ? <Text style={{ fontSize: 13, fontWeight: '400', color: colors.textMuted }}> / {total}</Text> : null}
                    </Text>
                  </>
                ) : (
                  <Text numberOfLines={2} style={{ fontSize: 13, color: stage.status === 'done' ? colors.running : colors.text }}>{stage.label}</Text>
                )}
              </View>
            );
          })}
        </ScrollView>
      </View>

      {!wide && (
        <View style={{ flexDirection: 'row', padding: 5, gap: 5 }}>
          {sections.map(section => (
            <Pressable key={section.id} testID={`studio-tab-${section.id}`} accessibilityRole="tab"
              accessibilityState={{ selected: pane === section.id }} onPress={() => setPane(section.id)}
              style={{ flex: 1, minHeight: 36, justifyContent: 'center', alignItems: 'center', borderRadius: radius.item,
                backgroundColor: pane === section.id ? colors.card : 'transparent' }}>
              <Text numberOfLines={1} style={{ fontSize: 13, fontWeight: '600', color: pane === section.id ? colors.accent : colors.textSecondary }}>{section.label}</Text>
            </Pressable>
          ))}
        </View>
      )}

      {data.error ? (
        <View style={{ paddingHorizontal: spacing.md, paddingVertical: 6, backgroundColor: colors.subtleFill }}>
          <Text style={{ color: colors.failed, fontSize: 12 }}>{t('studio.errorHint')}</Text>
        </View>
      ) : null}

      <View style={{ flex: 1, flexDirection: 'row', minHeight: 0, minWidth: 0, gap: 12, padding: compact ? 6 : 12, paddingTop: wide ? 12 : 0 }}>
        <View style={{ flex: 1, minWidth: 0, minHeight: 0, gap: 12, display: wide || pane !== 'activity' ? 'flex' : 'none' }}>
          <View testID="studio-canvas-zone" style={{ flex: 1, minHeight: 0, borderWidth: 1, borderColor: colors.border, borderRadius: radius.surface, overflow: 'hidden',
            backgroundColor: colors.card, display: wide || pane === 'map' ? 'flex' : 'none' }}>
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
              <StudioTopologyCanvas key={data.selectedOrgId}
                topology={topology}
                selectedMemberId={selectedMemberId}
                boardHighlightedNodeId={boardHighlight?.ownerNodeId ?? null}
                boardHighlightedGroupId={boardHighlight?.groupId ?? null}
                onSelectMember={handleSelectMember}
                onClearCanvasSelection={handleClearCanvasSelection}
                themeTick={themeTick}
              />
            )}
          </View>

          <View style={{ display: wide || pane === 'board' ? 'flex' : 'none', flex: wide ? undefined : 1, minHeight: 0 }}>
            <StudioProjectBoard
              key={data.selectedOrgId}
              testID="studio-board-zone"
              rows={wide ? boardRows : null}
              items={boardItems}
              externalSnapshot={data.externalSnapshot}
              filter={boardFilter}
              onFilterChange={setBoardFilter}
              selectedCardId={selectedCardId}
              onSelectCard={handleSelectBoardCard}
            />
          </View>
        </View>

        <View style={{ width: wide ? side : '100%', flexShrink: 0, minHeight: 0, display: wide || pane === 'activity' ? 'flex' : 'none',
          borderRadius: radius.surface, overflow: 'hidden', borderColor: colors.border, borderWidth: 1, backgroundColor: colors.card }}>
          <StudioRightHud
            testID="studio-hud-zone"
            themeTick={themeTick}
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
