// #6329 + #6330 + #6331 + #6349 (parent #6289) — Independent Desktop Collaboration Studio screen.
// Locked to deep-space dark tactical visual styling (STUDIO_PALETTE) regardless of App light/dark theme.
// 100% pure real-time LIVE system (zero replay controls, zero demo notices, zero coupling to OrgWorkspace).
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
  resolveBoardCardTarget,
  resolveTopSearchNodeId,
  type StudioBoardFilter,
} from './studio-hud-board-model';
import {
  createDefaultStudioExternalAdapters,
  filterStudioOrgOptions,
  type StudioExternalAdapter,
  type StudioExternalPageRef,
  type StudioMember,
  type StudioRequirementItem,
} from './studio-model';
import { STUDIO_PALETTE } from './studio-palette';
import { radius, spacing } from './theme';
import { Text, TextInput } from './ui-text';
import { useStudioData } from './use-studio-data';

export interface StudioScreenProps {
  cfg: HubConfig;
  externalAdapters?: readonly StudioExternalAdapter[];
  onSelectMember?: (member: StudioMember | null) => void;
}

const P = STUDIO_PALETTE;

/** Adaptive right HUD width: exact 448px on 1600/2240 wide desktop, balanced 336–360px on 1200px laptops. */
export function computeStudioHudWidth(winWidth: number): number {
  if (winWidth >= 1420) return 448;
  return Math.max(324, Math.min(360, Math.round(winWidth * 0.285)));
}

export default function StudioScreen({ cfg, externalAdapters, onSelectMember }: StudioScreenProps) {
  const { t } = useTranslation();
  const { width: winWidth } = useWindowDimensions();

  const [dropdownOpen, setDropdownOpen] = useState(false);
  const [orgQuery, setOrgQuery] = useState('');
  const [topSearch, setTopSearch] = useState('');
  const [selectedMemberId, setSelectedMemberId] = useState<string | null>(null);
  const [boardFilter, setBoardFilter] = useState<StudioBoardFilter>('all');
  const [selectedCardId, setSelectedCardId] = useState<string | null>(null);
  const [previewPageId, setPreviewPageId] = useState<string | null>(null);

  const effectiveAdapters = useMemo(
    () => externalAdapters ?? createDefaultStudioExternalAdapters(cfg),
    [externalAdapters, cfg.serverUrl, cfg.token, cfg.networkId],
  );

  const allLabel = t('studio.orgAll');
  const data = useStudioData(cfg, { allLabel, externalAdapters: effectiveAdapters });

  const filteredOrgs = useMemo(
    () => filterStudioOrgOptions(data.orgOptions, orgQuery),
    [data.orgOptions, orgQuery],
  );

  // Clear selections when switching organizations so stale highlights never persist.
  useEffect(() => {
    setSelectedMemberId(null);
    setSelectedCardId(null);
    setBoardFilter('all');
    setPreviewPageId(null);
    setTopSearch('');
    onSelectMember?.(null);
  }, [data.selectedOrgId, onSelectMember]);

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

  const searchHighlightNodeId = useMemo(
    () => (topSearch.trim() ? resolveTopSearchNodeId(topSearch, topology) : null),
    [topSearch, topology],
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

  const handleOpenScreenPreview = useCallback((page: StudioExternalPageRef) => {
    setPreviewPageId(page.id);
  }, []);

  const wide = winWidth >= 1080;
  const hudWidth = computeStudioHudWidth(winWidth);
  const compactTopbar = winWidth < 1340;
  const deptCount = Math.max(0, data.orgOptions.length - 1);
  const pct = Math.max(0, Math.min(100, data.metrics.overallProgressPct));

  return (
    <View testID="studio-screen" style={{ flex: 1, backgroundColor: P.shellBg, overflow: 'hidden' }}>
      {/* Top command bar: org switcher + inline search + live stats + emerald LIVE pill */}
      <View
        testID="studio-topbar"
        style={{
          minHeight: 48,
          flexDirection: 'row',
          alignItems: 'center',
          justifyContent: 'space-between',
          flexWrap: 'wrap',
          gap: 7,
          paddingHorizontal: 14,
          paddingVertical: 6,
          borderBottomWidth: 1,
          borderBottomColor: P.border,
          backgroundColor: P.topbarBg,
          zIndex: 20,
        }}
      >
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 7, flexWrap: 'wrap', flex: 1, minWidth: 0 }}>
          <Pressable
            testID="studio-org-switcher"
            accessibilityRole="button"
            accessibilityState={{ expanded: dropdownOpen }}
            onPress={() => setDropdownOpen(v => !v)}
            style={({ pressed }) => ({
              flexDirection: 'row',
              alignItems: 'center',
              gap: 6,
              minHeight: 34,
              paddingHorizontal: 10,
              paddingVertical: 5,
              borderRadius: radius.item,
              borderWidth: 1,
              borderColor: dropdownOpen ? P.cyan : P.borderBright,
              backgroundColor: pressed ? P.cardHoverBg : P.cardBg,
            })}
          >
            <Ionicons name="pulse-outline" size={15} color={P.cyan} />
            <Text style={{ color: P.textBright, fontSize: 13, fontWeight: '600', maxWidth: compactTopbar ? 185 : 240 }} numberOfLines={1}>
              {data.selectedOrg.pathLabel}
            </Text>
            <Ionicons name={dropdownOpen ? 'chevron-up' : 'chevron-down'} size={13} color={P.cyan} />
          </Pressable>

          {/* Inline dark search input */}
          <View
            style={{
              flexDirection: 'row',
              alignItems: 'center',
              gap: 6,
              height: 34,
              width: compactTopbar ? 168 : 220,
              paddingHorizontal: 9,
              borderRadius: radius.item,
              borderWidth: 1,
              borderColor: topSearch.trim() ? P.cyanBorder : P.border,
              backgroundColor: P.inputBg,
            }}
          >
            <Ionicons name="search-outline" size={13} color={P.textMuted} />
            <TextInput
              testID="studio-top-search"
              value={topSearch}
              onChangeText={setTopSearch}
              placeholder={t('studio.topSearchPlaceholder')}
              placeholderTextColor={P.textMuted}
              autoCapitalize="none"
              autoCorrect={false}
              style={{
                flex: 1,
                minWidth: 0,
                color: P.text,
                fontSize: 12,
                paddingVertical: 0,
              }}
            />
            {topSearch.length > 0 ? (
              <Pressable accessibilityRole="button" onPress={() => setTopSearch('')}>
                <Ionicons name="close-circle" size={14} color={P.textMuted} />
              </Pressable>
            ) : null}
          </View>

          <View
            testID="studio-stats-pill"
            style={{
              paddingHorizontal: 9,
              paddingVertical: 5,
              borderRadius: radius.pill,
              backgroundColor: P.cardBg,
              borderWidth: 1,
              borderColor: P.border,
            }}
          >
            <Text style={{ color: P.textSecondary, fontSize: 11, fontWeight: '500' }}>
              {t('studio.statsMembers', {
                total: data.metrics.totalMembers,
                working: data.metrics.workingCount,
                online: data.metrics.onlineCount,
              })}
            </Text>
          </View>

          {!compactTopbar ? (
            <View
              testID="studio-mode-badge"
              style={{
                paddingHorizontal: 9,
                paddingVertical: 5,
                borderRadius: radius.pill,
                backgroundColor: data.metrics.mode === 'external' ? P.emeraldSoft : P.blueSoft,
                borderWidth: 1,
                borderColor: data.metrics.mode === 'external' ? P.emeraldBorder : P.blueBorder,
              }}
            >
              <Text style={{ color: data.metrics.mode === 'external' ? P.emerald : P.cyan, fontSize: 11, fontWeight: '500' }}>
                {t(data.metrics.mode === 'external' ? 'studio.modeExternal' : 'studio.modeGeneric')}
              </Text>
            </View>
          ) : null}
        </View>

        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 7 }}>
          <View
            testID="studio-live-pill"
            style={{
              flexDirection: 'row',
              alignItems: 'center',
              gap: 6,
              paddingHorizontal: 10,
              paddingVertical: 5,
              borderRadius: radius.pill,
              backgroundColor: P.emeraldSoft,
              borderWidth: 1,
              borderColor: P.emeraldBorder,
            }}
          >
            <View style={{ width: 7, height: 7, borderRadius: radius.pill, backgroundColor: P.emerald }} />
            <Text style={{ color: P.emerald, fontSize: 11, fontWeight: '600' }}>
              {data.latencyMs !== null
                ? t('studio.liveLatency', {
                  ms: data.latencyMs,
                  online: data.metrics.onlineCount,
                  total: data.metrics.totalMembers,
                })
                : t('studio.liveOnline', {
                  online: data.metrics.onlineCount,
                  total: data.metrics.totalMembers,
                })}
            </Text>
          </View>

          {!compactTopbar ? (
            <View
              style={{
                paddingHorizontal: 9,
                paddingVertical: 5,
                borderRadius: radius.pill,
                backgroundColor: P.cardBg,
                borderWidth: 1,
                borderColor: P.border,
              }}
            >
              <Text style={{ color: P.textSecondary, fontSize: 11, fontWeight: '500' }}>
                {t('studio.statsReqs', { active: data.metrics.activeItems, done: data.metrics.doneItems })}
              </Text>
            </View>
          ) : null}

          <Pressable
            testID="studio-refresh"
            accessibilityRole="button"
            accessibilityLabel={t('studio.refresh')}
            onPress={data.refresh}
            disabled={data.refreshing}
            style={({ pressed }) => ({
              flexDirection: 'row',
              alignItems: 'center',
              gap: 5,
              minHeight: 32,
              paddingHorizontal: 9,
              borderRadius: radius.item,
              borderWidth: 1,
              borderColor: P.borderBright,
              backgroundColor: pressed ? P.cardHoverBg : P.cardBg,
              opacity: data.refreshing ? 0.55 : 1,
            })}
          >
            {data.refreshing ? (
              <ActivityIndicator size="small" color={P.cyan} />
            ) : (
              <Ionicons name="refresh-outline" size={14} color={P.cyan} />
            )}
            <Text style={{ color: P.text, fontSize: 11, fontWeight: '500' }}>{t('studio.refresh')}</Text>
          </Pressable>
        </View>
      </View>

      {/* Multi-org dark glass dropdown overlay */}
      {dropdownOpen ? (
        <View
          testID="studio-org-dropdown"
          style={{
            position: 'absolute',
            top: 48,
            left: 14,
            width: 372,
            maxWidth: Math.max(280, winWidth - 32),
            maxHeight: 400,
            borderRadius: radius.control,
            borderWidth: 1,
            borderColor: P.cyanBorder,
            backgroundColor: P.dropdownBg,
            padding: 12,
            gap: 8,
            zIndex: 50,
          }}
        >
          <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}>
            <Text style={{ color: P.textSecondary, fontSize: 11, fontWeight: '500' }}>
              {t('studio.orgSwitchTitle')}
            </Text>
            <Text style={{ color: P.cyan, fontSize: 11, fontWeight: '500' }}>
              {t('studio.orgDeptCount', { count: deptCount })}
            </Text>
          </View>

          <TextInput
            testID="studio-org-search"
            value={orgQuery}
            onChangeText={setOrgQuery}
            placeholder={t('studio.orgSearchPlaceholder')}
            placeholderTextColor={P.textMuted}
            autoCapitalize="none"
            autoCorrect={false}
            style={{
              minHeight: 34,
              paddingHorizontal: 10,
              borderRadius: radius.item,
              borderWidth: 1,
              borderColor: P.borderBright,
              backgroundColor: P.inputBg,
              color: P.text,
              fontSize: 12,
            }}
          />

          <ScrollView style={{ maxHeight: 290 }} contentContainerStyle={{ gap: 6 }}>
            {filteredOrgs.length === 0 ? (
              <Text style={{ color: P.textMuted, fontSize: 12, paddingVertical: spacing.sm }}>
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
                    paddingHorizontal: 10,
                    paddingVertical: 8,
                    borderRadius: radius.item,
                    borderWidth: 1,
                    borderColor: selected ? P.cyan : P.border,
                    backgroundColor: selected ? P.cyanSoft : pressed ? P.cardHoverBg : P.cardBg,
                  })}
                >
                  <View style={{ flex: 1, minWidth: 0, gap: 2 }}>
                    <Text style={{ color: P.textBright, fontSize: 13, fontWeight: selected ? '600' : '500' }} numberOfLines={1}>
                      {opt.pathLabel}
                    </Text>
                    <Text style={{ color: P.textSecondary, fontSize: 11 }} numberOfLines={1}>
                      {t('studio.orgMembersMeta', { count: opt.memberCount, groups: opt.childCount })}
                    </Text>
                  </View>
                  <View
                    style={{
                      paddingHorizontal: 8,
                      paddingVertical: 2,
                      borderRadius: radius.pill,
                      borderWidth: 1,
                      borderColor: selected ? P.cyan : P.borderBright,
                      backgroundColor: selected ? P.cyan : P.panelBg,
                    }}
                  >
                    <Text style={{ color: selected ? P.shellBg : P.textSecondary, fontSize: 11, fontWeight: '600' }}>
                      {t(selected ? 'studio.orgCurrent' : opt.isAll ? 'studio.orgAllBadge' : 'studio.orgSwitchable')}
                    </Text>
                  </View>
                </Pressable>
              );
            })}
          </ScrollView>
        </View>
      ) : null}

      {/* 42px Dynamic Global Delivery Progress Strip */}
      <View
        testID="studio-progress-strip"
        style={{
          height: 42,
          flexDirection: 'row',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: 12,
          paddingHorizontal: 14,
          borderBottomWidth: 1,
          borderBottomColor: P.border,
          backgroundColor: P.progressBg,
        }}
      >
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10, flex: 1, minWidth: 0 }}>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6, flexShrink: 0 }}>
            <Text style={{ color: P.textSecondary, fontSize: 12, fontWeight: '500' }}>
              {t('studio.progressLabel')}
            </Text>
            <Text testID="studio-progress-pct" style={{ color: P.cyan, fontSize: 13, fontWeight: '600' }}>
              {pct}%
            </Text>
          </View>
          <View style={{ flex: 1, maxWidth: 420, height: 7, borderRadius: radius.pill, backgroundColor: P.trackBg, overflow: 'hidden' }}>
            <View
              style={{
                width: `${pct}%`,
                height: '100%',
                borderRadius: radius.pill,
                backgroundColor: pct >= 90 ? P.emerald : P.cyan,
              }}
            />
          </View>
        </View>

        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6, flexShrink: 0 }}>
          {progressStages.map(stage => {
            const isDone = stage.status === 'done';
            const isActive = stage.status === 'active';
            const stageColor = isDone ? P.emerald : isActive ? P.amber : P.textMuted;
            const stageBg = isDone ? P.emeraldSoft : isActive ? P.amberSoft : P.cardBg;
            const stageBorder = isDone ? P.emeraldBorder : isActive ? P.amberBorder : P.border;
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
                  gap: 5,
                  paddingHorizontal: 8,
                  paddingVertical: 3,
                  borderRadius: radius.pill,
                  borderWidth: 1,
                  borderColor: stageBorder,
                  backgroundColor: stageBg,
                }}
              >
                {isDone ? (
                  <Ionicons name="checkmark-circle" size={11} color={P.emerald} />
                ) : (
                  <View style={{ width: 6, height: 6, borderRadius: radius.pill, backgroundColor: stageColor }} />
                )}
                <Text style={{ color: stageColor, fontSize: 11, fontWeight: '500' }} numberOfLines={1}>
                  {stageText}
                </Text>
              </View>
            );
          })}
        </View>
      </View>

      {data.error ? (
        <Pressable
          testID="studio-error-banner"
          accessibilityRole="button"
          onPress={data.refresh}
          style={{
            flexDirection: 'row',
            alignItems: 'center',
            justifyContent: 'space-between',
            paddingHorizontal: 14,
            paddingVertical: 7,
            backgroundColor: P.roseSoft,
            borderBottomWidth: 1,
            borderBottomColor: P.roseBorder,
          }}
        >
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
            <Ionicons name="warning-outline" size={14} color={P.rose} />
            <Text style={{ color: P.rose, fontSize: 12, fontWeight: '500' }}>{t('studio.errorHint')}</Text>
          </View>
          <Text style={{ color: P.text, fontSize: 11, fontWeight: '600' }}>{t('studio.refresh')}</Text>
        </Pressable>
      ) : null}

      {/* Main three-zone tactical skeleton: left (canvas + 226px board) + right (HUD) */}
      <View style={{ flex: 1, flexDirection: wide ? 'row' : 'column', minHeight: 0, backgroundColor: P.shellBg }}>
        <View style={{ flex: 1, minWidth: 0, minHeight: 0 }}>
          {/* Upper zone: Deep-space Collaboration Topology Canvas */}
          <View testID="studio-canvas-zone" style={{ flex: 1, minHeight: 240, backgroundColor: P.canvasBg }}>
            {data.loading ? (
              <View style={{ flex: 1, alignItems: 'center', justifyContent: 'center' }}>
                <ActivityIndicator color={P.cyan} />
              </View>
            ) : topology.allNodes.length === 0 ? (
              <View style={{ flex: 1, padding: spacing.lg, justifyContent: 'center', alignItems: 'center' }}>
                <View
                  style={{
                    maxWidth: 460,
                    padding: spacing.lg,
                    borderRadius: radius.control,
                    borderWidth: 1,
                    borderColor: P.borderBright,
                    backgroundColor: P.panelBg,
                    alignItems: 'center',
                    gap: 8,
                  }}
                >
                  <Ionicons name="planet-outline" size={26} color={P.cyan} />
                  <Text style={{ color: P.textSecondary, fontSize: 13, textAlign: 'center' }}>
                    {t('studio.canvasEmpty')}
                  </Text>
                </View>
              </View>
            ) : (
              <StudioTopologyCanvas
                topology={topology}
                selectedMemberId={selectedMemberId}
                boardHighlightedNodeId={boardHighlight?.ownerNodeId ?? searchHighlightNodeId}
                boardHighlightedGroupId={boardHighlight?.groupId ?? null}
                onSelectMember={handleSelectMember}
                onClearCanvasSelection={handleClearCanvasSelection}
                orgLabel={data.selectedOrg.pathLabel}
              />
            )}
          </View>

          {/* Lower zone: 226px Pure 2x5 Project Delivery Board */}
          <StudioProjectBoard
            testID="studio-board-zone"
            orgName={data.selectedOrg.name}
            items={boardItems}
            externalSnapshot={data.externalSnapshot}
            filter={boardFilter}
            onFilterChange={setBoardFilter}
            searchQuery={topSearch}
            selectedCardId={selectedCardId}
            onSelectCard={handleSelectBoardCard}
            wide={wide}
          />
        </View>

        {/* Right column: Persistent Live HUD <-> Employee Inspector Drawer */}
        <StudioRightHud
          testID="studio-hud-zone"
          wide={wide}
          hudWidth={hudWidth}
          orgLabel={data.selectedOrg.pathLabel}
          topology={topology}
          requirements={boardItems}
          liveFlowEvents={data.liveFlowEvents}
          metrics={data.metrics}
          externalSnapshot={data.externalSnapshot}
          externalStatus={data.externalStatus}
          onRetryExternal={data.retryExternal}
          selectedMemberId={selectedMemberId}
          onSelectMember={handleSelectMember}
          onSelectBoardCard={handleSelectBoardCard}
          onOpenScreenPreview={handleOpenScreenPreview}
        />
      </View>

      {/* Sandboxed Live Output Preview Modal (follows latest live screens automatically) */}
      <StudioScreenPreviewModal
        visible={Boolean(previewPageId)}
        baseUrl={data.externalSnapshot?.baseUrl}
        pages={data.externalSnapshot?.pages ?? []}
        initialPageId={previewPageId}
        onClose={() => setPreviewPageId(null)}
      />
    </View>
  );
}
