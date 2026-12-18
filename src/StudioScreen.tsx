// #6329 + #6330 + #6331 + #6349 (parent #6289) — Independent Desktop Collaboration Studio screen.
// Locked to deep-space dark tactical visual styling (STUDIO_PALETTE) regardless of App light/dark theme.
// 100% pure real-time LIVE system (zero replay controls, zero demo notices, zero coupling to OrgWorkspace).
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ActivityIndicator, Platform, Pressable, ScrollView, View, useWindowDimensions } from 'react-native';
import type { HubConfig } from './api';
import { Ionicons } from './icons';
import { useTranslation } from './i18n-react';
import './i18n-studio';
import StudioPanoramaCanvas from './StudioPanoramaCanvas';
import StudioProjectBoard from './StudioProjectBoard';
import StudioRightHud from './StudioRightHud';
import StudioScreenPreviewModal from './StudioScreenPreviewModal';
import StudioTopologyCanvas from './StudioTopologyCanvas';
import StudioOverview from './StudioOverview';
import {
  EMPTY_PANORAMA_SELECTION,
  fetchStudioPermissionCheck,
  swapPanoramaSelection,
  swapPermissionOutcome,
  type PanoramaPairSelection,
  type PanoramaPermissionUiState,
} from './studio-panorama-interaction';
import type { PanoramaStatusFilter, PanoramaTeamDisc } from './studio-panorama-model';
import { PANORAMA_3D_HOME_CAMERA, type Panorama3DCamera } from './studio-panorama-3d';
import { studioLayout } from './studio-layout';
import { buildStudioTopology, computeStudioProgressStages } from './studio-canvas-model';
import {
  resolveBoardCardTarget,
  resolveTopSearchNodeId,
  type StudioBoardFilter,
} from './studio-hud-board-model';
import {
  STUDIO_ALL_ORG_ID,
  filterStudioOrgOptions,
  createDefaultStudioExternalAdapters,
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

export default function StudioScreen({ cfg, externalAdapters, onSelectMember }: StudioScreenProps) {
  const { t } = useTranslation();
  const { width: winWidth, height: winHeight } = useWindowDimensions();
  const [size, setSize] = useState({ width: winWidth, height: winHeight });
  const { wide, side, boardRows } = studioLayout(size.width, size.height);
  const [pane, setPane] = useState<'map' | 'board' | 'activity'>('map');
  const [graphMode, setGraphMode] = useState<'recent' | 'full' | null>(null);
  const [searchX, setSearchX] = useState(126);
  const [showResults, setShowResults] = useState(false);

  const [dropdownOpen, setDropdownOpen] = useState(false);
  const [orgQuery, setOrgQuery] = useState('');
  const [topSearch, setTopSearch] = useState('');
  const [selectedMemberId, setSelectedMemberId] = useState<string | null>(null);
  // Keep the selected item (or the first one on a new page) in view even
  // when a pane unmounts or a resize changes the column count.
  const [boardAnchor, setBoardAnchor] = useState(0);
  const [boardFilter, setBoardFilter] = useState<StudioBoardFilter>('all');
  const [selectedCardId, setSelectedCardId] = useState<string | null>(null);
  const [previewPageId, setPreviewPageId] = useState<string | null>(null);
  // #6414: All-network default panorama entry with instant fallback switch & stateful team drill-down.
  const [allViewMode, setAllViewMode] = useState<'panorama' | 'classic'>('panorama');
  const [panoramaSearch, setPanoramaSearch] = useState('');
  const [panoramaFilter, setPanoramaFilter] = useState<PanoramaStatusFilter>('all');
  const [panoramaSelection, setPanoramaSelection] = useState<PanoramaPairSelection>(EMPTY_PANORAMA_SELECTION);
  const [panoramaCamera, setPanoramaCamera] = useState<Panorama3DCamera>(PANORAMA_3D_HOME_CAMERA);
  const [panoramaAutoSpin, setPanoramaAutoSpin] = useState<boolean>(true);
  const [drilledFromPanorama, setDrilledFromPanorama] = useState(false);
  const [permissionState, setPermissionState] = useState<PanoramaPermissionUiState>({ phase: 'idle' });
  const savedPanoramaRef = useRef<{ search: string; filter: PanoramaStatusFilter; selection: PanoramaPairSelection; camera: Panorama3DCamera; autoSpin: boolean } | null>(null);
  const pendingDrillRef = useRef(false);

  const allLabel = t('studio.orgAll');
  const effectiveAdapters = useMemo(
    () => externalAdapters ?? createDefaultStudioExternalAdapters(cfg),
    [externalAdapters, cfg.serverUrl, cfg.token, cfg.networkId],
  );
  const data = useStudioData(cfg, { allLabel, externalAdapters: effectiveAdapters });

  const filteredOrgs = useMemo(
    () => filterStudioOrgOptions(data.orgOptions, orgQuery),
    [data.orgOptions, orgQuery],
  );

  // Clear selections when switching organizations so stale highlights never persist.
  useEffect(() => {
    const isDrill = pendingDrillRef.current;
    pendingDrillRef.current = false;
    setSelectedMemberId(null);
    setSelectedCardId(null);
    setBoardFilter('all');
    setPreviewPageId(null);
    setTopSearch('');
    setPane('map');
    setGraphMode(isDrill ? 'full' : null);
    if (!isDrill && data.selectedOrgId !== STUDIO_ALL_ORG_ID) setDrilledFromPanorama(false);
    setShowResults(false);
    onSelectMember?.(null);
  }, [data.selectedOrgId, onSelectMember]);

  useEffect(() => {
    setBoardAnchor(0);
  }, [data.selectedOrgId, boardFilter, topSearch]);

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
      deferRouting: true,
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
  const matches = useMemo(() => {
    const query = topSearch.trim().toLowerCase();
    if (!query) return [];
    return topology.allNodes.filter(n => [n.displayName, n.alias, n.code, n.member.role]
      .some(value => value?.toLowerCase().includes(query))).slice(0, 6);
  }, [topSearch, topology]);
  const isAllOrg = data.selectedOrgId === STUDIO_ALL_ORG_ID;
  const showPanorama = isAllOrg && !data.externalSnapshot && allViewMode === 'panorama';
  const largeNetwork = topology.allNodes.length > 24 && !data.externalSnapshot;
  const empty = data.externalStatus === 'idle' && !data.externalSnapshot && !topology.allNodes.length && !boardItems.length && !data.liveFlowEvents.length;
  // A failed initial poll gets one automatic retry before the hook reports an error.
  const awaitingFirstPoll = Boolean(cfg.serverUrl && cfg.token && !data.lastUpdatedAt && !data.error);
  const recent = graphMode ? graphMode === 'recent' : largeNetwork;

  // Read-only Hub permission check when both A and B stars are selected in Panorama (#6414 + Hub #6417).
  const permFromId = showPanorama ? panoramaSelection.nodeAId : null;
  const permToId = showPanorama ? panoramaSelection.nodeBId : null;
  useEffect(() => {
    if (!permFromId || !permToId) {
      setPermissionState({ phase: 'idle' });
      return;
    }
    if (
      permissionState.phase === 'ready'
      && permissionState.outcome.kind === 'ok'
      && permissionState.outcome.fromNodeId === permFromId
      && permissionState.outcome.toNodeId === permToId
    ) {
      return;
    }
    const ctrl = new AbortController();
    setPermissionState({ phase: 'loading', fromNodeId: permFromId, toNodeId: permToId });
    void fetchStudioPermissionCheck(cfg, permFromId, permToId, {
      networkId: data.resolvedNetworkId,
      signal: ctrl.signal,
    }).then(outcome => {
      if (!ctrl.signal.aborted) setPermissionState({ phase: 'ready', outcome });
    });
    return () => ctrl.abort();
  }, [permFromId, permToId, cfg.serverUrl, cfg.token, cfg.networkId, data.resolvedNetworkId]); // eslint-disable-line react-hooks/exhaustive-deps

  const handleEnterTeamFromPanorama = useCallback((team: PanoramaTeamDisc) => {
    if (team.isUngrouped) return;
    savedPanoramaRef.current = {
      search: panoramaSearch,
      filter: panoramaFilter,
      selection: panoramaSelection,
      camera: panoramaCamera,
      autoSpin: false,
    };
    setPanoramaAutoSpin(false);
    pendingDrillRef.current = true;
    setDrilledFromPanorama(true);
    setGraphMode('full');
    data.setSelectedOrgId(team.id);
  }, [panoramaSearch, panoramaFilter, panoramaSelection, panoramaCamera, data.setSelectedOrgId]);

  const handleBackToPanorama = useCallback(() => {
    const saved = savedPanoramaRef.current;
    setDrilledFromPanorama(false);
    setAllViewMode('panorama');
    if (saved) {
      setPanoramaSearch(saved.search);
      setPanoramaFilter(saved.filter);
      setPanoramaSelection(saved.selection);
      setPanoramaCamera(saved.camera);
      setPanoramaAutoSpin(saved.autoSpin);
    }
    data.setSelectedOrgId(STUDIO_ALL_ORG_ID);
  }, [data.setSelectedOrgId]);

  const handleSwapPanoramaPair = useCallback(() => {
    setPanoramaSelection(prev => swapPanoramaSelection(prev));
    setPermissionState(prev => (prev.phase === 'ready' ? { phase: 'ready', outcome: swapPermissionOutcome(prev.outcome) } : prev));
  }, []);
  const tabs = [
    { id: 'map', label: t('studio.mapTab') },
    { id: 'board', label: t('studio.boardTab') },
    { id: 'activity', label: t('studio.activityTab') },
  ] as const;

  const handleSelectMember = useCallback(
    (nodeId: string | null) => {
      setSelectedMemberId(nodeId);
      setShowResults(false);
      setPane(nodeId ? 'activity' : 'map');
      if (nodeId) setSelectedCardId(null);
      const found = nodeId ? topology.allNodes.find(n => n.nodeId === nodeId)?.member ?? null : null;
      onSelectMember?.(found);
    },
    [topology.allNodes, onSelectMember],
  );

  const handleSelectBoardCard = useCallback((item: StudioRequirementItem | null) => {
    setSelectedCardId(item?.id ?? null);
    if (item) {
      if (largeNetwork && resolveBoardCardTarget(item, topology)?.ownerNodeId) setGraphMode('recent');
      setPane('map');
      setShowResults(false);
      setSelectedMemberId(null);
      onSelectMember?.(null);
    }
  }, [largeNetwork, topology, onSelectMember]);

  function chooseNode(nodeId: string) {
    setTopSearch('');
    setGraphMode('recent');
    handleSelectMember(nodeId);
  }

  const handleClearCanvasSelection = useCallback(() => {
    setSelectedCardId(null);
    setTopSearch('');
    handleSelectMember(null);
  }, [handleSelectMember]);

  const handleOpenScreenPreview = useCallback((page: StudioExternalPageRef) => {
    setPreviewPageId(page.id);
  }, []);

  const handleOpenScreenPreviewById = useCallback((pageId: string) => {
    setPreviewPageId(pageId);
  }, []);

  const allViewToggle = isAllOrg && !data.externalSnapshot && topology.allNodes.length > 0 && !data.loading ? (
    <View style={{ flexDirection: 'row', alignItems: 'center', borderRadius: radius.control, padding: 3,
      backgroundColor: P.inputBg, borderWidth: 1, borderColor: P.border }}>
      {(['panorama', 'classic'] as const).map(mode => {
        const active = allViewMode === mode;
        return (
          <Pressable key={mode} accessibilityRole="tab" accessibilityState={{ selected: active }}
            testID={`studio-view-${mode}`} onPress={() => setAllViewMode(mode)}
            style={({ pressed }) => ({ flexDirection: 'row', alignItems: 'center', height: 28, gap: 5,
              paddingHorizontal: 9, borderRadius: radius.item,
              backgroundColor: active ? P.cardHoverBg : pressed ? P.blueSoft : 'transparent' })}>
            <Ionicons name={mode === 'panorama' ? 'planet-outline' : 'git-network-outline'}
              size={14} color={active ? P.cyan : P.textSecondary} />
            <Text style={{ color: active ? P.textBright : P.textSecondary, fontSize: 12, fontWeight: active ? '600' : '500' }}>
              {t(mode === 'panorama' ? 'studio.viewPanorama' : 'studio.viewClassic')}
            </Text>
          </Pressable>
        );
      })}
    </View>
  ) : null;

  const mapControls = !showPanorama && topology.allNodes.length > 0 && !data.loading && (largeNetwork || graphMode !== null) ? (
    <View style={{ flexDirection: 'row', alignItems: 'center', paddingHorizontal: wide ? 0 : 12, gap: 12,
      height: wide ? 36 : 44 }}>
      <View style={{ flexDirection: 'row', alignItems: 'center', borderRadius: radius.control, padding: 3,
        backgroundColor: P.inputBg, borderWidth: 1, borderColor: P.border }}>
        {(['recent', 'full'] as const).map(mode => {
          const active = mode === 'recent' ? recent : !recent;
          return (
            <Pressable key={mode} accessibilityRole="tab" accessibilityState={{ selected: active }}
              testID={`studio-${mode}`} onPress={() => { setGraphMode(mode); handleClearCanvasSelection(); }}
              style={({ pressed }) => ({ flexDirection: 'row', alignItems: 'center', height: 28, gap: 6,
                paddingHorizontal: 10, borderRadius: radius.item,
                backgroundColor: active ? P.cardHoverBg : pressed ? P.blueSoft : 'transparent' })}>
              <Ionicons name={mode === 'recent' ? 'pulse-outline' : 'git-network-outline'}
                size={15} color={active ? P.cyan : P.textSecondary} />
              <Text style={{ color: active ? P.textBright : P.textSecondary, fontSize: 12, fontWeight: active ? '600' : '500' }}>
                {mode === 'recent' ? t('studio.recent') : t('studio.full', { count: topology.allNodes.length })}
              </Text>
            </Pressable>
          );
        })}
      </View>
      {recent && (selectedMemberId || boardHighlight?.ownerNodeId || searchHighlightNodeId) && (
        <Pressable testID="studio-clear-focus" accessibilityRole="button" onPress={handleClearCanvasSelection}
          accessibilityLabel={t('studio.clearFocus')}
          style={{ flexDirection: 'row', alignItems: 'center', gap: 5, paddingVertical: 6 }}>
          <Ionicons name="close-circle-outline" color={P.cyan} size={16} />
          {size.width >= 1020 && <Text style={{ color: P.cyan, fontSize: 12 }}>{t('studio.clearFocus')}</Text>}
        </Pressable>
      )}
    </View>
  ) : null;

  const deptCount = Math.max(0, data.orgOptions.length - 1);
  const pct = Math.max(0, Math.min(100, data.metrics.overallProgressPct));

  return (
    <View testID="studio-screen" style={{ flex: 1, backgroundColor: P.shellBg }}
      onLayout={e => {
        const { width, height } = e.nativeEvent.layout;
        if (width > 0 && height > 0 && (width !== size.width || height !== size.height)) setSize({ width, height });
      }}>
      {/* Keep navigation, map mode and search on a single desktop row (48px #0C1019). */}
      <View
        testID="studio-topbar"
        style={{
          height: 48,
          flexDirection: 'row',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: spacing.sm,
          paddingHorizontal: spacing.md,
          paddingVertical: 6,
          borderBottomWidth: 1,
          borderBottomColor: P.border,
          backgroundColor: P.topbarBg,
          zIndex: 20,
        }}
      >
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: wide ? 16 : 8, flex: 1, minWidth: 0 }}>
          <Pressable
            testID="studio-org-switcher"
            accessibilityRole="button"
            accessibilityState={{ expanded: dropdownOpen }}
            onPress={() => { setShowResults(false); setDropdownOpen(v => !v); }}
            style={({ pressed }) => ({
              flexDirection: 'row',
              alignItems: 'center',
              gap: 7,
              minHeight: 32,
              paddingHorizontal: 10,
              paddingVertical: 5,
              borderRadius: radius.item,
              borderWidth: 1,
              borderColor: dropdownOpen ? P.cyanBorder : P.border,
              backgroundColor: pressed || dropdownOpen ? P.cardHoverBg : P.cardBg,
            })}
          >
            <Ionicons name="git-network-outline" size={16} color={P.cyan} />
            <Text style={{ color: P.textBright, fontSize: wide ? 14 : 13, fontWeight: '600', maxWidth: Math.min(240, size.width * 0.2) }} numberOfLines={1}>
              {data.selectedOrg.pathLabel}
            </Text>
            <Ionicons name={dropdownOpen ? 'chevron-up' : 'chevron-down'} size={13} color={P.cyan} />
          </Pressable>

          {drilledFromPanorama && !isAllOrg && (
            <Pressable
              testID="studio-back-panorama"
              accessibilityRole="button"
              onPress={handleBackToPanorama}
              style={({ pressed }) => ({
                flexDirection: 'row',
                alignItems: 'center',
                gap: 5,
                minHeight: 32,
                paddingHorizontal: 10,
                borderRadius: radius.item,
                borderWidth: 1,
                borderColor: P.cyanBorder,
                backgroundColor: pressed ? P.cardHoverBg : P.cyanSoft,
              })}
            >
              <Ionicons name="arrow-back-outline" size={14} color={P.cyan} />
              <Text style={{ color: P.cyan, fontSize: 12, fontWeight: '600' }}>{t('studio.backToPanorama')}</Text>
            </Pressable>
          )}
          {wide && allViewToggle}
          {wide && mapControls}
          {wide && <View style={{ flex: 1 }} />}
          <View
            onLayout={e => setSearchX(e.nativeEvent.layout.x + spacing.md)}
            style={{
              flexDirection: 'row',
              alignItems: 'center',
              gap: 6,
              height: 34,
              flex: wide ? undefined : 1, minWidth: 0, width: wide ? Math.min(320, size.width * 0.235) : undefined,
              paddingHorizontal: 10,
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
              onChangeText={value => { setTopSearch(value); setShowResults(true); }}
              onFocus={() => { setShowResults(true); setDropdownOpen(false); }}
              onKeyPress={({ nativeEvent }) => { if (nativeEvent.key === 'Escape') setShowResults(false); }}
              onSubmitEditing={() => {
                if (searchHighlightNodeId) chooseNode(searchHighlightNodeId);
                else if (topSearch.trim()) setPane('board');
              }}
              accessibilityLabel={t('studio.topSearchPlaceholder')}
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
              <Pressable testID="studio-clear-search" accessibilityRole="button" accessibilityLabel={t('studio.clear')} onPress={() => { setTopSearch(''); setShowResults(false); }}>
                <Ionicons name="close-circle" size={14} color={P.textMuted} />
              </Pressable>
            ) : null}
          </View>
        </View>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
          {!empty && !data.error && data.externalStatus !== 'unauthorized' && data.externalStatus !== 'offline' && (
            <View
              testID="studio-live-pill"
              style={{
                flexDirection: 'row',
                alignItems: 'center',
                gap: 6,
                paddingHorizontal: 9,
                paddingVertical: 4,
                borderRadius: radius.pill,
                borderWidth: 1,
                borderColor: P.emeraldBorder,
                backgroundColor: P.emeraldSoft,
              }}
            >
              <View style={{ width: 6, height: 6, borderRadius: radius.pill, backgroundColor: P.emerald }} />
              {size.width >= 640 && <Text style={{ color: P.emerald, fontSize: 11, fontWeight: '600', fontVariant: ['tabular-nums'] }}>
                {data.latencyMs !== null ? t('studio.liveLatency', { ms: data.latencyMs }) : t('studio.liveTag')}
              </Text>}
            </View>
          )}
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
              paddingHorizontal: 10,
              borderRadius: radius.item,
              backgroundColor: pressed ? P.cardHoverBg : 'transparent',
              opacity: data.refreshing ? 0.55 : 1,
            })}
          >
            {data.refreshing ? (
              <ActivityIndicator size="small" color={P.cyan} />
            ) : (
              <Ionicons name="refresh-outline" size={17} color={P.textSecondary} />
            )}
          </Pressable>
        </View>
      </View>

      {showResults && matches.length > 0 && (
        <>
          <Pressable accessible={false} onPress={() => setShowResults(false)}
            style={{ position: 'absolute', top: 48, bottom: 0, left: 0, right: 0, zIndex: 21 }} />
          <View testID="studio-results" style={{ position: 'absolute', top: 48, left: Math.min(searchX, size.width - Math.min(336, size.width * 0.7) - 8),
            width: Math.min(336, size.width * 0.7), borderWidth: 1, borderColor: P.borderBright,
            borderRadius: radius.control, padding: 6, backgroundColor: P.dropdownBg, zIndex: 25 }}>
            {matches.map(node => (
              <Pressable key={node.nodeId} testID={`studio-found-${node.nodeId}`} accessibilityRole="button"
                onPress={() => chooseNode(node.nodeId)}
                style={({ pressed }) => ({ flexDirection: 'row', alignItems: 'center', gap: 8,
                  padding: 9, borderRadius: radius.item, backgroundColor: pressed ? P.blueSoft : P.dropdownBg })}>
                <View style={{ width: 7, height: 7, borderRadius: radius.pill, backgroundColor: node.isFaulted ? P.fault : P.emerald }} />
                <Text numberOfLines={1} style={{ flex: 1, fontSize: 13, color: P.text }}>{node.displayName}</Text>
                <Text numberOfLines={1} style={{ maxWidth: '45%', fontSize: 11, color: P.textSecondary }}>{node.member.role || node.code}</Text>
              </Pressable>
            ))}
          </View>
        </>
      )}
      {/* Multi-org dark glass dropdown overlay */}
      {dropdownOpen ? (
        <View
          testID="studio-org-dropdown"
          style={{
            position: 'absolute',
            top: 48,
            left: spacing.md,
            width: 372,
            maxWidth: Math.max(280, size.width - 32),
            maxHeight: Math.min(400, size.height - 58),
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
                    <Text style={{ color: selected ? P.shellBg : P.textSecondary, fontSize: 10, fontWeight: '600' }}>
                      {t(selected ? 'studio.orgCurrent' : opt.isAll ? 'studio.orgAllBadge' : 'studio.orgSwitchable')}
                    </Text>
                  </View>
                </Pressable>
              );
            })}
          </ScrollView>
        </View>
      ) : null}

      {!empty && (
        <View
          testID="studio-progress-strip"
          style={{
            height: 42,
            flexDirection: 'row',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: spacing.md,
            paddingHorizontal: 18,
            borderBottomWidth: 1,
            borderBottomColor: P.border,
            backgroundColor: P.progressBg,
            ...(Platform.OS === 'web' ? ({ backgroundImage: P.progressStripGradient } as any) : null),
          }}
        >
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10, flex: 1, minWidth: 0 }}>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
              <Text style={{ color: P.textSecondary, fontSize: 12, fontWeight: '500' }}>
                {t('studio.progressLabel')}
              </Text>
              <Text testID="studio-progress-pct" style={{ color: P.cyan, fontSize: 14, fontWeight: '600', fontVariant: ['tabular-nums'] }}>
                {pct}%
              </Text>
            </View>
            <View style={{ flex: 1, maxWidth: 340, height: 6, borderRadius: radius.pill, backgroundColor: P.trackBg, overflow: 'hidden', borderWidth: 0.5, borderColor: P.border }}>
              <View
                testID="studio-progress-fill"
                style={{
                  width: `${pct}%`,
                  height: '100%',
                  borderRadius: radius.pill,
                  backgroundColor: pct >= 90 ? P.emeraldStrong : P.cyanStrong,
                  ...(Platform.OS === 'web'
                    ? ({
                      backgroundImage: P.rainbowProgressGradient,
                      boxShadow: '0 0 10px rgba(34, 211, 238, 0.45)',
                    } as any)
                    : null),
                }}
              />
            </View>
          </View>
          {size.width >= 910 && (
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, flexShrink: 1, maxWidth: '72%' }}>
              {progressStages.slice(0, 4).map(stage => {
                const isDone = stage.status === 'done';
                const isActive = stage.status === 'active';
                const stageBg = isDone ? P.emeraldSoft : isActive ? P.amberSoft : 'rgba(148, 163, 184, 0.08)';
                const stageBorder = isDone ? P.emeraldBorder : isActive ? P.amberBorder : P.border;
                const stageColor = isDone ? P.emerald : isActive ? P.amber : P.textSecondary;
                const stageText = stage.label
                  ? stage.label
                  : stage.labelKey
                    ? t(stage.labelKey)
                    : '';
                return (
                  <View
                    key={stage.id}
                    testID={`studio-stage-${stage.id}`}
                    style={{
                      flexDirection: 'row',
                      alignItems: 'center',
                      gap: 5,
                      flexShrink: 1,
                      minWidth: 0,
                      paddingHorizontal: 10,
                      paddingVertical: 4,
                      borderRadius: radius.pill,
                      borderWidth: 1,
                      borderColor: stageBorder,
                      backgroundColor: stageBg,
                      ...(Platform.OS === 'web' && (isDone || isActive)
                        ? ({
                          boxShadow: isDone
                            ? '0 0 10px rgba(16, 185, 129, 0.16)'
                            : '0 0 12px rgba(245, 158, 11, 0.22)',
                        } as any)
                        : null),
                    }}
                  >
                    <View
                      style={{
                        width: 6,
                        height: 6,
                        borderRadius: radius.pill,
                        backgroundColor: stageColor,
                      }}
                    />
                    <Text style={{ color: stageColor, flexShrink: 1, fontSize: 11, fontWeight: '600' }} numberOfLines={1}>
                      {stageText}
                    </Text>
                    {!stage.label && stage.countText && (
                      <Text style={{ color: P.textBright, fontSize: 11, fontWeight: '600', fontVariant: ['tabular-nums'] }}>{stage.countText}</Text>
                    )}
                  </View>
                );
              })}
            </View>
          )}
        </View>
      )}
      {!empty && !wide && (
        <View style={{ flexDirection: 'row', padding: 5, gap: 5 }}>
          {tabs.map(section => (
            <Pressable key={section.id} testID={`studio-tab-${section.id}`} accessibilityRole="tab"
              accessibilityState={{ selected: pane === section.id }} onPress={() => setPane(section.id)}
              style={{ flex: 1, minHeight: 36, justifyContent: 'center', alignItems: 'center', borderRadius: radius.item,
                backgroundColor: pane === section.id ? P.blueSoft : 'transparent' }}>
              <Text numberOfLines={1} style={{ fontSize: 13, fontWeight: '600', color: pane === section.id ? P.cyan : P.textSecondary }}>{section.label}</Text>
            </Pressable>
          ))}
        </View>
      )}
      {data.error && !empty ? (
        <Pressable
          testID="studio-error-banner"
          accessibilityRole="button"
          onPress={data.refresh}
          style={{
            flexDirection: 'row',
            alignItems: 'center',
            justifyContent: 'space-between',
            paddingHorizontal: spacing.md,
            paddingVertical: 7,
            backgroundColor: P.roseSoft,
            borderBottomWidth: 1,
            borderBottomColor: P.roseBorder,
          }}
        >
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6, flex: 1, minWidth: 0 }}>
            <Ionicons name="warning-outline" size={14} color={P.rose} />
            <Text numberOfLines={2} style={{ flexShrink: 1, color: P.rose, fontSize: 12, fontWeight: '500' }}>{t('studio.errorHint')}</Text>
          </View>
          <Text style={{ color: P.text, fontSize: 11, fontWeight: '600' }}>{t('studio.refresh')}</Text>
        </Pressable>
      ) : null}

      {empty ? (
        <View testID="studio-empty" style={{ flex: 1, alignItems: 'center', justifyContent: 'center', gap: 12, padding: 24 }}>
          {data.loading || data.refreshing || awaitingFirstPoll ? <ActivityIndicator color={P.cyan} /> : (
            <>
              <Ionicons name={data.error ? 'cloud-offline-outline' : 'git-network-outline'} size={32} color={data.error ? P.amber : P.cyan} />
              <Text style={{ color: P.textBright, fontSize: 17, fontWeight: '600' }}>
                {t(data.error ? 'studio.loadFailed' : 'studio.emptyTitle')}
              </Text>
              <Text style={{ maxWidth: 400, textAlign: 'center', color: P.textSecondary, fontSize: 13 }}>
                {t(data.error ? 'studio.loadAdvice' : 'studio.emptyAdvice')}
              </Text>
              <Pressable testID="studio-empty-action" accessibilityRole="button"
                onPress={() => data.error ? data.refresh() : setDropdownOpen(true)}
                style={({ pressed }) => ({
                  marginTop: 6, paddingHorizontal: 16, paddingVertical: 10, borderRadius: radius.item,
                  backgroundColor: pressed ? P.cardHoverBg : P.blueSoft, borderWidth: 1, borderColor: P.blueBorder,
                })}>
                <Text style={{ color: P.cyan, fontSize: 13, fontWeight: '600' }}>
                  {t(data.error ? 'studio.retry' : 'studio.switchOrg')}
                </Text>
              </Pressable>
            </>
          )}
        </View>
      ) : (
        <View style={{ flex: 1, flexDirection: 'row', minHeight: 0, backgroundColor: P.shellBg }}>
          {(wide || pane !== 'activity') && (
            <View style={{ flex: 1, minWidth: 0, minHeight: 0 }}>
              {(wide || pane === 'map') && (
                <View testID="studio-canvas-zone" style={{ flex: 1, minHeight: 0, backgroundColor: P.canvasBg }}>
                  {!wide && (
                    <View style={{ flexDirection: 'row', alignItems: 'center', flexWrap: 'wrap', gap: 6, paddingHorizontal: 12, paddingTop: 6 }}>
                      {allViewToggle}
                      {mapControls}
                    </View>
                  )}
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
                  ) : showPanorama ? (
                    <StudioPanoramaCanvas
                      members={data.members}
                      orgData={data.orgData}
                      liveFlowEvents={data.liveFlowEvents}
                      liveFlowEdges={data.liveFlowEdges}
                      searchQuery={panoramaSearch}
                      onSearchQueryChange={setPanoramaSearch}
                      statusFilter={panoramaFilter}
                      onStatusFilterChange={setPanoramaFilter}
                      selection={panoramaSelection}
                      onSelectionChange={setPanoramaSelection}
                      camera={panoramaCamera}
                      onCameraChange={setPanoramaCamera}
                      autoSpin={panoramaAutoSpin}
                      onAutoSpinChange={setPanoramaAutoSpin}
                      permissionState={permissionState}
                      onSwapPair={handleSwapPanoramaPair}
                      onSelectTeam={handleEnterTeamFromPanorama}
                      disconnected={Boolean(data.error)}
                    />
                  ) : recent ? (
                    <StudioOverview topology={topology}
                      selectedId={selectedMemberId ?? boardHighlight?.ownerNodeId ?? searchHighlightNodeId}
                      onSelect={nodeId => nodeId === selectedMemberId ? handleClearCanvasSelection() : handleSelectMember(nodeId)}
                      onClear={handleClearCanvasSelection}
                      liveFlowEvents={data.liveFlowEvents}
                      requirements={boardItems}
                      externalSnapshot={data.externalSnapshot}
                      externalStatus={data.externalStatus}
                      onOpenScreenPreview={handleOpenScreenPreviewById} />
                  ) : (
                    <StudioTopologyCanvas
                      topology={topology}
                      selectedMemberId={selectedMemberId}
                      boardHighlightedNodeId={boardHighlight?.ownerNodeId ?? searchHighlightNodeId}
                      boardHighlightedGroupId={boardHighlight?.groupId ?? null}
                      onSelectMember={handleSelectMember}
                      onClearCanvasSelection={handleClearCanvasSelection}
                      onOpenScreenPreview={handleOpenScreenPreviewById}
                      liveFlowEvents={data.liveFlowEvents}
                      requirements={boardItems}
                      externalSnapshot={data.externalSnapshot}
                      externalStatus={data.externalStatus}
                      orgLabel={data.selectedOrg.pathLabel}
                    />
                  )}
                </View>
              )}
              {(wide || pane === 'board') && (
                <StudioProjectBoard
                  anchor={boardAnchor}
                  onPageChange={setBoardAnchor}
                  width={size.width - side}
                  rows={boardRows}
                  expanded={!wide}
                  testID="studio-board-zone"
                  orgName={data.selectedOrg.name}
                  items={boardItems}
                  externalSnapshot={data.externalSnapshot}
                  filter={boardFilter}
                  onFilterChange={setBoardFilter}
                  searchQuery={topSearch}
                  selectedCardId={selectedCardId}
                  onSelectCard={handleSelectBoardCard}
                />
              )}
            </View>
          )}
          {(wide || pane === 'activity') && (
            <StudioRightHud
              key={selectedMemberId ?? 'live'}
              width={side}
              testID="studio-hud-zone"
              wide={wide}
              degraded={Boolean(data.error)}
              externalStatus={data.externalStatus}
              onRetryExternal={data.retryExternal}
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
            />
          )}
        </View>
      )}
      {/* Sandboxed Live Output Preview Modal */}
      <StudioScreenPreviewModal
        key={previewPageId ?? 'closed'}
        visible={Boolean(previewPageId)}
        baseUrl={data.externalSnapshot?.baseUrl}
        pages={data.externalSnapshot?.pages ?? []}
        initialPageId={previewPageId}
        status={data.externalStatus}
        onRetry={data.retryExternal}
        onClose={() => setPreviewPageId(null)}
      />
    </View>
  );
}
