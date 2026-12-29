// #6329 + #6330 + #6331 + #6349 (parent #6289) — Independent Desktop Collaboration Studio screen.
// 100% pure real-time LIVE system (zero replay controls, zero demo notices, zero coupling to OrgWorkspace).
import { CommandBar } from './CommandBar';
import { formatRuntimeBrandLabel } from './runtime-brand';
import { setActiveStudioChromePalette, useStudioPalette } from './studio-appearance';
import { memo, type ReactNode, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { ActivityIndicator, BackHandler, Platform, Pressable, ScrollView, View, useWindowDimensions } from 'react-native';
import type { HubConfig } from './api';
import { fullTextTitleRef } from './full-text-title';
import { pointerUi } from './pointer-ui';
import { Ionicons } from './icons';
import { useTranslation } from './i18n-react';
import { isMacKeyboard } from './shortcuts-store';
import {
  isWindowFullscreenSupported,
  toggleWindowFullscreen,
  useWindowFullscreen,
  windowFullscreenShortcutLabel,
} from './window-fullscreen';
import { useShowModelInfo } from './model-display-prefs';
import './i18n-studio';
import StudioOrgGoals from './StudioOrgGoals';
import ChatScreen from './ChatScreen';
import { ChatThemeContext, useStudioChatTheme } from './chat-theme';
import { StudioThemeControl } from './StudioThemeControl';
import { StudioExecutionCount } from './StudioExecutionCount';
import { StudioPersonMark } from './StudioPersonMark';
import { StudioOnStage } from './StudioOnStage';
import { focusEscapeLayer, studioEscape } from './studio-focus';
import StudioPanoramaCanvas, { type StudioPanoramaNavigation, type StudioPanoramaView } from './StudioPanoramaCanvas';
import ProjectBoard, { BoardBack } from './StudioProjectBoard';
import RightHud from './StudioRightHud';
import { StudioCallLauncher } from './StudioCallLauncher';
import { StudioNodeCallPanel } from './StudioNodeCallPanel';
import { peekResumableCall, releaseUnclaimedCall } from './useAgentCall';
import {
  INITIAL_STUDIO_CALL_STATE,
  canCallStudioNode,
  confirmSwitchStudioCall,
  dialStudioNode,
  dismissStudioCall,
  enrichStudioCall,
  hangupStudioNode,
  redialStudioNode,
  reportStudioCallStatus,
  resolveStudioCallIntent,
  resumeStudioCall,
  type StudioCallControllerState,
  type StudioCallReportedStatus,
  type StudioCallTarget,
} from './studio-node-call';
import DialogFrame from './DialogFrame';
import StudioScreenPreviewModal from './StudioScreenPreviewModal';
import StudioTopologyCanvas from './StudioTopologyCanvas';
import StudioTeamMap from './StudioTeamMap';
import { teamMapTargets, prefersTeamMap } from './studio-team-map';
import StudioOrganization from './StudioOrganization';
import StudioOverview from './StudioOverview';
import { findStudioTeams, studioTeamLinks } from './studio-team-navigation';
import {
  EMPTY_PANORAMA_SELECTION,
  fetchStudioPermissionCheck,
  swapPanoramaSelection,
  swapPermissionOutcome,
  type PanoramaPairSelection,
  type PanoramaPermissionUiState,
} from './studio-panorama-interaction';
import type { PanoramaStatusFilter, PanoramaTeamDisc } from './studio-panorama-model';
import { STUDIO_CALL_TOUCH_TARGET, shouldSeparateCanvasCallAction, studioBoardShelf, studioLayout } from './studio-layout';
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
import { radius, spacing } from './theme';
import { Text, TextInput } from './ui-text';
import { useStudioData } from './use-studio-data';

type StudioPane = 'map' | 'board' | 'activity';
export type MobileStudioVisit = { current: {
  orgId: string; pane: StudioPane; search: string; filter: PanoramaStatusFilter;
} | null };

export interface StudioScreenProps {
  onToggleAppearance?: () => void;
  mobileVisit?: MobileStudioVisit;
  cfg: HubConfig;
  externalAdapters?: readonly StudioExternalAdapter[];
  onSelectMember?: (member: StudioMember | null) => void;
  /** #6808: Switch from Studio inspector or docked chat rail to the full Agent chat workspace. */
  onOpenAgentChat?: (target: { alias: string; networkId?: string }) => void;
}

// The board and the live rail should not render on every camera frame.
const StudioProjectBoard = memo(ProjectBoard);
const StudioRightHud = memo(RightHud);

export default function StudioScreen({ cfg, externalAdapters, onSelectMember, onToggleAppearance, mobileVisit, onOpenAgentChat }: StudioScreenProps) {
  const P = useStudioPalette();
  const chatTheme = useStudioChatTheme(P.mode);
  // Publish before paint. Only leaving Studio clears the override, never a
  // palette change or opening/closing the nested screen preview.
  useLayoutEffect(() => { setActiveStudioChromePalette(P); }, [P]);
  useLayoutEffect(() => () => setActiveStudioChromePalette(null), []);

  const { t } = useTranslation();
  const { width: winWidth, height: winHeight } = useWindowDimensions();
  const [size, setSize] = useState({ width: winWidth, height: winHeight });
  const { wide, side, boardRows } = studioLayout(size.width, size.height);
  const separateCanvasCall = shouldSeparateCanvasCallAction(size.width, size.height, Platform.OS !== 'web' || Boolean(mobileVisit));
  const compactBar = size.width < 480;
  // Reserve room for search and Call before adding tab icons or full-length labels.
  const compactWide = wide && size.width < 1040;
  const shortTabs = compactWide && size.width < 820;
  // Keep the call button and search usable when the desktop rail is visible.
  const tightBar = wide && size.width < 1200;
  const inlineMapControls = wide && size.width >= 1400;
  const barInset = compactBar ? 4 : compactWide ? 6 : spacing.md;
  const [pane, setPane] = useState<StudioPane>('map');
  const [graphMode, setGraphMode] = useState<'recent' | 'full' | 'people' | null>(null);
  const [searchX, setSearchX] = useState(126);
  const [shortSearch, setShortSearch] = useState(false);
  const [showResults, setShowResults] = useState(false);

  const [dropdownOpen, setDropdownOpen] = useState(false);
  const [orgQuery, setOrgQuery] = useState('');
  const [topSearch, setTopSearch] = useState('');
  const [chat, setChat] = useState<{ id: string; networkId: string; alias: string; direct: boolean } | null>(null);
  const [callState, setCallState] = useState<StudioCallControllerState>(INITIAL_STUDIO_CALL_STATE);
  const callStateRef = useRef(callState);
  callStateRef.current = callState;
  const [pendingCallSwitch, setPendingCallSwitch] = useState<{ current: StudioCallTarget; next: StudioCallTarget } | null>(null);
  const [callDockPulse, setCallDockPulse] = useState(false);
  const callDockRef = useRef<View | null>(null);
  const callDockPulseTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [selectedMemberId, setSelectedMemberId] = useState<string | null>(null);
  // Keep the selected item (or the first one on a new page) in view even
  // when a pane unmounts or a resize changes the column count.
  const [boardAnchor, setBoardAnchor] = useState(0);
  const boardFilterOffset = useRef(0);
  const [panoramaRows, setPanoramaRows] = useState<1 | 2>(1);
  const [boardFilter, setBoardFilter] = useState<StudioBoardFilter>('all');
  const [selectedCardId, setSelectedCardId] = useState<string | null>(null);
  const [previewPageId, setPreviewPageId] = useState<string | null>(null);
  // #6414: All-network default panorama entry with instant fallback switch & stateful team drill-down.
  const [allViewMode, setAllViewMode] = useState<'panorama' | 'organization' | 'classic'>('panorama');
  const [orgFocus, setOrgFocus] = useState<string | null>();
  const [orgSearchRevision, setOrgSearchRevision] = useState(0);
  useEffect(() => { setOrgFocus(undefined); savedPanoramaRef.current = null; }, [cfg.networkId, cfg.serverUrl, cfg.token]);
  const [panoramaSearch, setPanoramaSearch] = useState('');
  const [panoramaFilter, setPanoramaFilter] = useState<PanoramaStatusFilter>('all');
  const [panoramaSelection, setPanoramaSelection] = useState<PanoramaPairSelection>(EMPTY_PANORAMA_SELECTION);
  const navigationRef = useRef<StudioPanoramaNavigation | null>(null);
  const [permissionState, setPermissionState] = useState<PanoramaPermissionUiState>({ phase: 'idle' });
  const savedPanoramaRef = useRef<{ search: string; filter: PanoramaStatusFilter; selection: PanoramaPairSelection; view?: StudioPanoramaView } | null>(null);
  const pendingDrillRef = useRef(false);

  const allLabel = t('studio.orgAll');
  const effectiveAdapters = useMemo(
    () => externalAdapters ?? createDefaultStudioExternalAdapters(cfg),
    [externalAdapters, cfg.serverUrl, cfg.token, cfg.networkId],
  );
  const showModelInfo = useShowModelInfo();
  const data = useStudioData(cfg, {
    allLabel, externalAdapters: effectiveAdapters, showModelInfo,
    progressiveMap: Platform.OS === 'web' && wide && !mobileVisit,
  });

  // Restore after the Hub has returned the departments visible to this user.
  // No cached staff, tasks or permissions are carried across a remount.
  const restored = useRef(false);
  useLayoutEffect(() => {
    if (!mobileVisit || data.loading || !data.orgData) return;
    const saved = mobileVisit.current;
    const orgId = data.selectedOrgId;
    if (!restored.current) {
      if (saved && orgId === STUDIO_ALL_ORG_ID && saved.orgId !== orgId &&
          data.orgOptions.some(option => option.id === saved.orgId)) {
        pendingDrillRef.current = true;
        data.setSelectedOrgId(saved.orgId);
        return; // Wait for the saved team before restoring its pane.
      }
      restored.current = true;
      if (saved?.orgId === orgId) {
        setPane(saved.pane);
        if (orgId === STUDIO_ALL_ORG_ID) {
          setPanoramaSearch(saved.search);
          setPanoramaFilter(saved.filter);
        }
        return;
      }
    }
    // A different team (including fallback on access loss) starts on the map.
    const nextPane = saved && saved.orgId !== orgId ? 'map' : pane;
    if (nextPane !== pane) setPane(nextPane);
    mobileVisit.current = { orgId, pane: nextPane, search: panoramaSearch, filter: panoramaFilter };
  }, [mobileVisit, pane, panoramaSearch, panoramaFilter, data.loading, data.orgData,
    data.orgOptions, data.selectedOrgId, data.setSelectedOrgId]);

  const orgTitle = data.selectedOrg.displayAlias ?? data.selectedOrg.name;
  const displayOrg = useMemo(() => {
    const org = data.orgData;
    const alias = data.selectedOrg.displayAlias;
    if (!org || !alias) return org;
    return { ...org, departments: org.departments.map(d =>
      d.id === data.selectedOrgId ? { ...d, name: alias } : d) };
  }, [data.orgData, data.selectedOrgId, data.selectedOrg.displayAlias]);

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
    boardFilterOffset.current = 0;
    setPreviewPageId(null);
    setTopSearch('');
    if (!mobileVisit) setPane('map');
    setGraphMode(isDrill ? 'full' : null);
    setShowResults(false);
    onSelectMember?.(null);
  }, [data.selectedOrgId, onSelectMember, mobileVisit]);

  useEffect(() => {
    setBoardAnchor(0);
    // A new result set must not leave an invisible task dimming the team map.
    setSelectedCardId(null);
  }, [data.selectedOrgId, boardFilter, topSearch, panoramaSearch]);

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
      orgData: displayOrg,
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
      displayOrg,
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

  const isAllOrg = data.selectedOrgId === STUDIO_ALL_ORG_ID;
  const orgIconOnly = (wide && size.width < 720) || size.width < (isAllOrg ? 360 : 426);
  const showPanorama = isAllOrg && !data.externalSnapshot && allViewMode === 'panorama';
  const boardOwner = boardHighlight?.ownerNodeId;
  const showOrg = isAllOrg && !data.externalSnapshot && allViewMode === 'organization';
  const queryText = showPanorama ? panoramaSearch : topSearch;
  const setQueryText = showPanorama ? setPanoramaSearch : setTopSearch;
  const teamNames = useMemo(() => new Map(data.orgOptions.filter(option => !option.isAll)
    .map(option => [option.id, option.displayAlias ?? option.name])), [data.orgOptions]);
  const teamMatches = useMemo(() => findStudioTeams(data.orgOptions, queryText, data.selectedOrgId),
    [data.orgOptions, queryText, data.selectedOrgId]);
  const { parent, groupTargets, peers, quickPeers } = useMemo(() => studioTeamLinks(data.orgData, data.selectedOrgId, topology.groups),
    [data.orgData, data.selectedOrgId, topology.groups]);
  const compactPeer = !wide && size.width >= 620 && quickPeers.find(peer => peer.id !== data.selectedOrgId);
  const searchHighlightNodeId = useMemo(
    () => (topSearch.trim() ? resolveTopSearchNodeId(topSearch, topology) : null),
    [topSearch, topology],
  );
  const matches = useMemo(() => {
    const query = queryText.trim().toLowerCase();
    if (!query) return [];
    return topology.allNodes.filter(n => [n.displayName, n.alias, n.code, n.member.role]
      .some(value => value?.toLowerCase().includes(query))).slice(0, 6);
  }, [queryText, topology]);
  const largeNetwork = topology.allNodes.length > 24 && !data.externalSnapshot;
  const empty = data.externalStatus === 'idle' && !data.externalSnapshot && !topology.allNodes.length && !boardItems.length && !data.liveFlowEvents.length;
  // A failed initial poll gets one automatic retry before the hook reports an error.
  const awaitingFirstPoll = Boolean(cfg.serverUrl && cfg.token && !data.lastUpdatedAt && !data.error);
  // The measured time is for fetching the workspace, not for the voice connection.
  const [showRefreshTime, setShowRefreshTime] = useState(false);
  const refreshDetail = !empty && !data.loading && !data.refreshing && !data.error && data.latencyMs !== null
    && (data.externalStatus === 'idle' || data.externalStatus === 'ready')
    ? t('studio.refreshDuration', { ms: data.latencyMs }) : null;
  const refreshLabel = refreshDetail ? t('studio.refresh') + ' · ' + refreshDetail : t('studio.refresh');
  const revealRefreshTime = refreshDetail ? () => setShowRefreshTime(true) : undefined;
  const recent = graphMode ? graphMode === 'recent' : largeNetwork;
  const teamMap = prefersTeamMap(isAllOrg, topology, data.externalSnapshot);
  const TeamCanvas = teamMap && graphMode !== 'people' ? StudioTeamMap : StudioTopologyCanvas;
  const canvasTargets = useMemo(() => teamMap && graphMode !== 'people' ? teamMapTargets(data.orgData, data.selectedOrgId, topology.groups) : groupTargets,
    [teamMap, graphMode, data.orgData, data.selectedOrgId, topology.groups, groupTargets]);

  const callScopeKey = useMemo(() => ({}), [cfg.serverUrl, cfg.profileId, cfg.username, cfg.token,
    cfg.networkId, data.resolvedNetworkId, !!data.externalSnapshot]);
  const [panelScope, setPanelScope] = useState(callScopeKey);
  // The previous chat gives up its stream in layout cleanup, after this
  // screen's render. Claim it before paint, even on an empty first poll.
  useLayoutEffect(() => {
    if (panelScope !== callScopeKey) {
      // Hide the old host in this commit so its cleanup precedes disposal.
      releaseUnclaimedCall();
      setPanelScope(callScopeKey);
      setPendingCallSwitch(null);
      setCallState(prev => prev.target ? dismissStudioCall(prev) : prev);
      return;
    }
    const pending = !data.externalSnapshot && peekResumableCall(cfg);
    if (pending) setCallState(resumeStudioCall(pending, cfg.networkId));
    else releaseUnclaimedCall();
  }, [callScopeKey, panelScope]);
  useEffect(() => {
    if (callState.target) setCallState(prev => enrichStudioCall(prev, data.members, teamNames));
  }, [data.members, teamNames, callState.target?.nodeId]);

  const canCallNode = useCallback((nodeId: string) => {
    const member = data.members.find(m => m.nodeId === nodeId);
    return canCallStudioNode(member, data.chatAliases, data.externalSnapshot);
  }, [data.members, data.chatAliases, data.externalSnapshot]);

  useEffect(() => () => {
    if (callDockPulseTimerRef.current) clearTimeout(callDockPulseTimerRef.current);
  }, []);

  const focusActiveCallDock = useCallback(() => {
    setShowResults(false);
    setDropdownOpen(false);
    setCallDockPulse(true);
    if (callDockPulseTimerRef.current) clearTimeout(callDockPulseTimerRef.current);
    callDockPulseTimerRef.current = setTimeout(() => setCallDockPulse(false), 900);
    if (Platform.OS === 'web') {
      const el = callDockRef.current as unknown as { scrollIntoView?: (arg?: unknown) => void } | null;
      el?.scrollIntoView?.({ block: 'nearest', behavior: 'smooth' });
    }
  }, []);

  const startNodeCall = useCallback((nodeId: string) => {
    const member = data.members.find(m => m.nodeId === nodeId);
    if (!member) return;
    const deptName = member.departmentId ? teamNames.get(member.departmentId) ?? null : null;
    const dialInput = {
      member,
      chatAliases: data.chatAliases,
      externalSnapshot: data.externalSnapshot,
      resolvedNetworkId: data.resolvedNetworkId,
      departmentName: deptName,
      cfgNetworkId: cfg.networkId,
    };
    const intent = resolveStudioCallIntent(callStateRef.current, dialInput);
    if (intent.kind === 'blocked') return;
    if (intent.kind === 'focus') {
      focusActiveCallDock();
      return;
    }
    if (intent.kind === 'confirmSwitch') {
      setShowResults(false);
      setDropdownOpen(false);
      setPendingCallSwitch({ current: intent.current, next: intent.next });
      return;
    }
    setPendingCallSwitch(null);
    setCallState(prev => dialStudioNode(prev, dialInput));
  }, [data.members, data.chatAliases, data.externalSnapshot, data.resolvedNetworkId, teamNames, cfg.networkId, focusActiveCallDock]);

  const confirmCallSwitch = useCallback(() => {
    if (!pendingCallSwitch) return;
    const { next } = pendingCallSwitch;
    setPendingCallSwitch(null);
    setCallState(prev => confirmSwitchStudioCall(prev, next));
  }, [pendingCallSwitch]);

  const handleCallStatusChange = useCallback((callSeq: number, status: StudioCallReportedStatus) => {
    setCallState(prev => reportStudioCallStatus(prev, callSeq, status));
  }, []);

  // #6852: Only highlight nodes green across canvas/search when truly connected (never during dialing/failed).
  const activeCallNodeId = callState.active && callState.status === 'connected' && callState.target ? callState.target.nodeId : null;
  const hudCallNodeId = callState.active && callState.target ? callState.target.nodeId : null;
  const hudCallStatus = callState.active && callState.target ? (callState.status ?? 'dialing') : null;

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

  const openTeam = useCallback((id: string) => {
    if (id === data.selectedOrgId || id === STUDIO_ALL_ORG_ID) return;
    if (showOrg) setOrgFocus(id);
    if (showPanorama) {
      savedPanoramaRef.current = { search: panoramaSearch, filter: panoramaFilter, selection: panoramaSelection, view: navigationRef.current?.snapshot() };
    }
    pendingDrillRef.current = true;
    setShowResults(false);
    setGraphMode('full');
    data.setSelectedOrgId(id);
  }, [showOrg, showPanorama, panoramaSearch, panoramaFilter, panoramaSelection, data.selectedOrgId, data.setSelectedOrgId]);

  const handleEnterTeamFromPanorama = useCallback((team: PanoramaTeamDisc) => {
    if (!team.isUngrouped) openTeam(team.id);
  }, [openTeam]);

  const handleBackToPanorama = useCallback(() => {
    const saved = savedPanoramaRef.current;
    if (allViewMode !== 'organization') setAllViewMode('panorama');
    if (allViewMode !== 'organization' && saved) {
      setPanoramaSearch(saved.search);
      setPanoramaFilter(saved.filter);
      setPanoramaSelection(saved.selection);
    }
    data.setSelectedOrgId(STUDIO_ALL_ORG_ID);
  }, [data.setSelectedOrgId, allViewMode]);

  const handleSwapPanoramaPair = useCallback(() => {
    setPanoramaSelection(prev => swapPanoramaSelection(prev));
    setPermissionState(prev => (prev.phase === 'ready' ? { phase: 'ready', outcome: swapPermissionOutcome(prev.outcome) } : prev));
  }, []);
  const tabs = [
    { id: 'map', label: t('studio.mapTab') },
    { id: 'board', label: t('studio.boardTab') },
    { id: 'activity', label: t('studio.activityTab') },
  ] as const;

  // Pin the conversation to one identity. Never retarget a live draft when
  // a roster refresh changes the selection, alias, or active network.
  const recipient = selectedMemberId && data.chatAliases.get(selectedMemberId);
  const chatMember = chat && recipient === chat.alias && chat.id === selectedMemberId && chat.networkId === data.resolvedNetworkId
    ? data.members.find(m => m.nodeId === chat.id && m.alias === chat.alias) : undefined;
  const inChat = Boolean(chatMember);
  useEffect(() => { if (chat && !inChat) setChat(null); }, [chat, inChat]);
  const handleSelectMember = useCallback(
    (nodeId: string | null) => {
      if (nodeId && showPanorama && navigationRef.current) {
        // A narrow workspace temporarily unmounts the map for the activity tab.
        savedPanoramaRef.current = { search: panoramaSearch, filter: panoramaFilter,
          selection: panoramaSelection, view: navigationRef.current.snapshot() };
      }
      setChat(null);
      setSelectedMemberId(nodeId);
      setShowResults(false);
      setPane(nodeId ? 'activity' : 'map');
      if (nodeId) setSelectedCardId(null);
      const found = nodeId ? topology.allNodes.find(n => n.nodeId === nodeId)?.member ?? null : null;
      onSelectMember?.(found);
    },
    [topology.allNodes, onSelectMember, showPanorama, panoramaSearch, panoramaFilter, panoramaSelection],
  );

  const closeChat = useCallback(() => {
    if (chat?.direct) handleSelectMember(null);
    else setChat(null);
  }, [chat, handleSelectMember]);
  useEffect(() => {
    if (!inChat || wide || pane !== 'activity' || Platform.OS !== 'android') return;
    const back = BackHandler.addEventListener('hardwareBackPress', () => { closeChat(); return true; });
    return () => back.remove();
  }, [inChat, pane, wide, closeChat]);

  const openChat = useCallback((id: string, direct = false) => {
    const alias = data.chatAliases.get(id);
    const networkId = data.resolvedNetworkId;
    if (!alias || !networkId || !data.members.some(m => m.nodeId === id && m.alias === alias)) return;
    handleSelectMember(id);
    setChat({ id, networkId, alias, direct });
  }, [data.chatAliases, data.members, data.resolvedNetworkId, handleSelectMember]);

  const openFullChat = useCallback((id: string) => {
    if (!onOpenAgentChat) return;
    const alias = data.chatAliases.get(id);
    const networkId = data.resolvedNetworkId;
    if (!alias || !networkId || !data.members.some(m => m.nodeId === id && m.alias === alias)) return;
    onOpenAgentChat({ alias, networkId });
  }, [onOpenAgentChat, data.chatAliases, data.members, data.resolvedNetworkId]);

  const handleCallOpenChat = useCallback((target: StudioCallTarget) => {
    openChat(target.nodeId, false);
  }, [openChat]);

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

  function selectTeamResult(id: string) {
    if (!showOrg) return openTeam(id);
    setOrgFocus(id);
    setOrgSearchRevision(n => n + 1);
    setQueryText('');
    handleSelectMember(null);
  }

  function chooseNode(nodeId: string) {
    setQueryText('');
    const node = topology.allNodes.find(n => n.nodeId === nodeId);
    if (showPanorama && node) navigationRef.current?.locate(node.member.departmentId, nodeId);
    if (largeNetwork) setGraphMode('recent');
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

  const desktopMap = wide && showPanorama;
  const openingMap = desktopMap && topology.allNodes.length > 0 ? data.pendingDetails : undefined;
  const fullscreen = useWindowFullscreen();
  const fullscreenSupported = isWindowFullscreenSupported(Platform.OS);
  const fullscreenLabel = t(fullscreen ? 'studio.windowExit' : 'studio.windowEnter', {
    shortcut: windowFullscreenShortcutLabel(isMacKeyboard()),
  });
  const [stage, setStage] = useState(false);
  const canPresent = desktopMap && topology.allNodes.length > 0 && !data.loading;
  const presenting = stage && canPresent;
  const focusLabel = t(presenting ? 'studio.exitStage' : 'studio.present');
  const focusHint = t(presenting ? 'studio.focusExitHint' : 'studio.focusEnterHint');
  useEffect(() => {
    if (Platform.OS !== 'web' || !presenting) return;
    const exit = (e: KeyboardEvent) => {
      if (!studioEscape(e)) return;
      const layer = focusEscapeLayer({
        modal: !!(previewPageId || pendingCallSwitch), menu: dropdownOpen, results: showResults,
        chat: inChat, inspector: !!selectedMemberId,
        panorama: !!(navigationRef.current?.snapshot().team || (permFromId && permToId)),
      });
      // Panorama drawers handle their own dismissal at window bubble phase.
      if (layer === 'modal' || layer === 'panorama') return;
      e.preventDefault();
      if (layer === 'menu') setDropdownOpen(false);
      else if (layer === 'results') setShowResults(false);
      else if (layer === 'chat') closeChat();
      else if (layer === 'inspector') handleSelectMember(null);
      else setStage(false);
    };
    document.addEventListener('keydown', exit);
    return () => document.removeEventListener('keydown', exit);
  }, [presenting, dropdownOpen, showResults, previewPageId, pendingCallSwitch, inChat, closeChat,
    selectedMemberId, handleSelectMember, permFromId, permToId]);
  // Use the board for progress, and keep the actual queue count in reach even
  // with no tasks on the board. Do not infer it from employee availability.
  const executionCount = data.execution && <StudioExecutionCount value={data.execution} onNode={chooseNode}
    team={isAllOrg ? null : orgTitle} />;
  const allViewToggle = isAllOrg && !data.externalSnapshot && topology.allNodes.length > 0 && !data.loading ? (
    <View style={[{ flexDirection: 'row', alignItems: 'center' }, wide ? {
      gap: compactWide ? 0 : tightBar ? 1 : 5,
    } : { borderRadius: radius.control, padding: 3, backgroundColor: P.inputBg, borderWidth: 1, borderColor: P.border }]}>
      {(['panorama', 'organization', 'classic'] as const).map(mode => {
        const active = allViewMode === mode;
        const title = t(mode === 'panorama' ? 'studio.viewPanorama' : mode === 'organization' ? 'studio.orgChart' : 'studio.viewClassic');
        return (
          <Pressable key={mode} accessibilityRole="tab" accessibilityLabel={title} accessibilityState={{ selected: active }}
            testID={`studio-view-${mode}`} onPress={() => {
              if (active) return;
              if (showPanorama) savedPanoramaRef.current = { search: panoramaSearch, filter: panoramaFilter,
                selection: panoramaSelection, view: navigationRef.current?.snapshot() };
              handleClearCanvasSelection();
              setAllViewMode(mode);
            }}
            style={({ pressed, hovered, focused }: { pressed: boolean; hovered?: boolean; focused?: boolean }) => ({
              flexDirection: 'row', alignItems: 'center', height: wide ? 36 : 28, gap: 6,
              paddingHorizontal: compactWide ? 4 : tightBar ? 6 : 9, borderRadius: radius.item,
              backgroundColor: pressed || hovered || focused || (active && !wide) ? P.cardHoverBg : 'transparent',
            })}>
            {wide && active && <View style={{ position: 'absolute', bottom: -6, height: 2, left: compactWide ? 4 : 8, right: compactWide ? 4 : 8,
              backgroundColor: P.cyan, borderRadius: radius.inline }} />}
            {!compactWide && <Ionicons name={mode === 'panorama' ? 'people-outline' : mode === 'organization' ? 'git-network-outline' : 'git-compare-outline'}
              size={wide ? 16 : 14} color={active ? P.cyan : P.textSecondary} />}
            <Text numberOfLines={1} style={{ color: active ? P.textBright : P.textSecondary, fontSize: compactWide ? 12 : wide ? 13 : 12, fontWeight: active ? '600' : '500' }}>
              {shortTabs ? t(mode === 'panorama' ? 'studio.shortMap' : mode === 'organization' ? 'studio.shortOrg' : 'studio.shortFlow') : title}
            </Text>
          </Pressable>
        );
      })}
    </View>
  ) : null;

  const mapControls = !showOrg && !showPanorama && topology.allNodes.length > 0 && !data.loading && (teamMap || largeNetwork || graphMode !== null) ? (
    <View style={{ flexDirection: 'row', alignItems: 'center', paddingHorizontal: wide ? 0 : 12, gap: 12,
      height: wide ? 36 : 44 }}>
      <View style={{ flexDirection: 'row', alignItems: 'center', borderRadius: radius.control, padding: 3,
        backgroundColor: P.inputBg, borderWidth: 1, borderColor: P.border }}>
        {(teamMap ? ['recent', 'full', 'people'] as const : ['recent', 'full'] as const).map(mode => {
          const active = recent ? mode === 'recent' : mode === (teamMap && graphMode === 'people' ? 'people' : 'full');
          return (
            <Pressable key={mode} accessibilityRole="tab" accessibilityState={{ selected: active }}
              testID={`studio-${mode}`} onPress={() => { setGraphMode(mode); handleClearCanvasSelection(); }}
              style={({ pressed }) => ({ flexDirection: 'row', alignItems: 'center', height: 28, gap: 6,
                paddingHorizontal: 10, borderRadius: radius.item,
                backgroundColor: active ? P.cardHoverBg : pressed ? P.blueSoft : 'transparent' })}>
              <Ionicons name={mode === 'recent' ? 'pulse-outline' : mode === 'people' ? 'people-outline' : 'git-network-outline'}
                size={15} color={active ? P.cyan : P.textSecondary} />
              <Text style={{ color: active ? P.textBright : P.textSecondary, fontSize: 12, fontWeight: active ? '600' : '500' }}>
                {mode === 'recent' ? t('studio.recent') : mode === 'people' ? t('studio.teamMembers') : t('studio.full', { count: topology.allNodes.length })}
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

  // Keep the search field and its clear button usable beside the team
  // breadcrumb and voice call. Reuse the tab row on narrow cover screens.
  const controlsBesideTabs = compactBar && !wide && !empty;
  const displayControls = <>
    {!data.externalSnapshot && <CommandBar cfg={cfg} network={data.resolvedNetworkId ?? undefined} mode={P.mode} />}
    {onToggleAppearance && (
      <StudioThemeControl onToggle={onToggleAppearance} showName={wide && size.width >= 1260} />
    )}
    {fullscreenSupported && (
      <Pressable
        testID="studio-fullscreen"
        accessibilityRole="button"
        accessibilityLabel={fullscreenLabel}
        aria-pressed={fullscreen}
        {...(Platform.OS === 'web' ? { title: fullscreenLabel } : {})}
        onPress={() => { void toggleWindowFullscreen(Platform.OS); }}
        style={({ pressed, hovered, focused }: { pressed: boolean; hovered?: boolean; focused?: boolean }) => ({
          width: 44, height: 44, borderRadius: radius.item,
          alignItems: 'center', justifyContent: 'center',
          backgroundColor: pressed || hovered || focused ? P.cardHoverBg : fullscreen ? P.cyanSoft : wide ? 'transparent' : P.insetBg,
        })}
      >
        <Ionicons name={fullscreen ? 'contract-outline' : 'expand-outline'} size={17} color={fullscreen ? P.workspace.accent : P.text} />
      </Pressable>
    )}
  </>;

  const deptCount = Math.max(0, data.orgOptions.length - 1);
  const hasProgress = boardItems.length > 0 || data.externalSnapshot?.overallProgressPct != null;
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
          gap: compactBar || compactWide ? 4 : spacing.sm,
          paddingHorizontal: barInset,
          paddingVertical: 0,
          borderBottomWidth: 1,
          borderBottomColor: P.border,
          backgroundColor: P.topbarBg,
          zIndex: 20,
        }}
      >
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: wide && !tightBar ? 16 : compactBar || compactWide ? 4 : 8, flex: 1, minWidth: 0 }}>
          {!isAllOrg && (
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: compactBar ? 0 : 5 }}>
              <Pressable testID="studio-back-panorama" accessibilityRole="button" accessibilityLabel={t('studio.backToPanorama')}
                onPress={handleBackToPanorama}
                style={({ pressed }) => ({ flexDirection: 'row', alignItems: 'center', gap: 5, minHeight: 34,
                  paddingHorizontal: 6, borderRadius: radius.item, backgroundColor: pressed ? P.cyanSoft : 'transparent' })}>
                <Ionicons name="planet-outline" size={17} color={P.cyan} />
                {wide && size.width >= 1150 && <Text style={{ color: P.textSecondary, fontSize: 12 }}>{t(allViewMode === 'organization' ? 'studio.orgChart' : 'studio.allStars')}</Text>}
              </Pressable>
              {parent && (
                <>
                  {!compactBar && <Ionicons name="chevron-forward" size={12} color={P.textMuted} />}
                  <Pressable testID="studio-parent-team" accessibilityRole="button"
                    accessibilityLabel={t('studio.backParent', { group: parent.name })} onPress={() => openTeam(parent.id)}
                    style={{ justifyContent: 'center', minHeight: 34, paddingHorizontal: 4 }}>
                    {wide ? <Text numberOfLines={1} style={{ color: P.textSecondary, fontSize: 13, maxWidth: 132 }}>{parent.name}</Text>
                      : <Ionicons name="arrow-up-outline" size={16} color={P.textSecondary} />}
                  </Pressable>
                </>
              )}
              {!compactBar && <Ionicons name="chevron-forward" size={12} color={P.textMuted} />}
            </View>
          )}
          <Pressable
            testID="studio-org-switcher"
            accessibilityLabel={orgTitle}
            accessibilityRole="button"
            accessibilityState={{ expanded: dropdownOpen }}
            onPress={() => { setShowResults(false); setDropdownOpen(v => !v); }}
            style={({ pressed }) => ({
              flexDirection: 'row',
              alignItems: 'center',
              gap: compactWide ? 3 : compactBar ? 4 : 7,
              flexShrink: compactBar && !orgIconOnly ? 1 : 0,
              minHeight: 32,
              paddingHorizontal: compactWide ? 4 : compactBar ? 6 : 10,
              paddingVertical: 5,
              borderRadius: radius.item,
              borderWidth: wide ? 0 : 1,
              borderColor: dropdownOpen ? P.cyanBorder : P.border,
              backgroundColor: pressed || dropdownOpen ? P.cardHoverBg : wide ? 'transparent' : P.cardBg,
            })}
          >
            {(!compactBar || orgIconOnly) && <Ionicons name="git-network-outline" size={compactWide ? 14 : 16} color={P.cyan} />}
            {!orgIconOnly && <Text style={{ color: P.textBright, fontSize: compactWide ? 13 : wide ? 16 : 13, fontWeight: '600', flexShrink: 1, maxWidth: Math.min(240, size.width * (compactBar ? .24 : compactWide ? .18 : .2)) }} numberOfLines={1}>
              {orgTitle}
            </Text>}
            {!orgIconOnly && <Ionicons name={dropdownOpen ? 'chevron-up' : 'chevron-down'} size={13} color={P.cyan} />}
          </Pressable>
          {!data.externalSnapshot && data.resolvedNetworkId && cfg.serverUrl && cfg.token ? (
            <StudioOrgGoals key={JSON.stringify([cfg.serverUrl, cfg.token, cfg.networkId, data.resolvedNetworkId])}
              cfg={cfg} network={data.resolvedNetworkId} wide={wide && !compactWide} tint={P.cyan} />
          ) : null}
          {compactPeer && (
            <Pressable testID="studio-compact-peer" accessibilityRole="button"
              accessibilityLabel={t('studio.enterGroup', { group: compactPeer.name })}
              onPress={() => openTeam(compactPeer.id)}
              style={({ pressed }) => ({ flexDirection: 'row', alignItems: 'center', gap: 6,
                paddingHorizontal: 8, height: 34, borderRadius: radius.item,
                backgroundColor: pressed ? P.cardHoverBg : 'transparent' })}>
              <Ionicons name="swap-horizontal-outline" size={15} color={P.textSecondary} />
              <Text numberOfLines={1} style={{ color: P.cyan, fontSize: 13 }}>{compactPeer.name}</Text>
            </Pressable>
          )}
          {wide && allViewToggle && <View style={{ width: 1, height: 18, backgroundColor: P.border }} />}
          {wide && allViewToggle}
          {inlineMapControls && mapControls}
          {wide && <View style={{ flex: 1 }} />}
          {desktopMap && !empty && executionCount}
          <View
            onLayout={({ nativeEvent: { layout } }) => {
              setSearchX(layout.x + barInset);
              setShortSearch(layout.width < 234);
            }}
            style={{
              flexDirection: 'row',
              alignItems: 'center',
              gap: compactBar || compactWide ? 4 : 6,
              height: 34,
              flex: wide ? undefined : 1, flexShrink: 1, minWidth: compactWide ? 48 : canPresent ? 92 : wide ? 116 : controlsBesideTabs ? 76 : compactBar ? 56 : 0,
              width: compactWide ? Math.min(180, size.width * 0.16) : wide ? Math.min(320, size.width * 0.235) : undefined,
              paddingHorizontal: compactBar ? 4 : compactWide ? 6 : 10,
              borderRadius: radius.item,
              borderWidth: 1,
              borderColor: queryText.trim() || showResults ? P.cyanBorder : wide ? 'transparent' : P.border,
              backgroundColor: P.inputBg,
            }}
          >
            {/* On a cover screen the clear action takes the magnifier's place in the width budget. */}
            {(!compactBar || !queryText.length) && <Ionicons name="search-outline" size={13} color={P.textMuted} />}
            <TextInput
              testID="studio-top-search"
              value={queryText}
              onChangeText={value => { setQueryText(value); setShowResults(true); }}
              onFocus={() => { setShowResults(true); setDropdownOpen(false); }}
              onKeyPress={({ nativeEvent }) => { if (nativeEvent.key === 'Escape') setShowResults(false); }}
              onSubmitEditing={() => {
                if (teamMatches[0]) selectTeamResult(teamMatches[0].id);
                else if (matches[0]) chooseNode(matches[0].nodeId);
                else if (queryText.trim()) { setShowResults(false); setPane('board'); }
              }}
              accessibilityLabel={t('studio.topSearchPlaceholder')}
              placeholder={t(shortSearch ? 'studio.shortSearch' : 'studio.topSearchPlaceholder')}
              placeholderTextColor={P.textMuted}
              autoCapitalize="none"
              autoCorrect={false}
              style={{
                flex: 1,
                minWidth: 0,
                color: P.text,
                fontSize: 12,
                ...(Platform.OS === 'web' ? { outlineWidth: 0 } : {}),
                paddingVertical: 0,
              }}
            />
            {queryText.length > 0 ? (
              <Pressable testID="studio-clear-search" accessibilityRole="button" accessibilityLabel={t('studio.clear')} onPress={() => { setQueryText(''); setShowResults(false); }}>
                <Ionicons name="close-circle" size={14} color={P.textMuted} />
              </Pressable>
            ) : null}
          </View>
        </View>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: compactBar || compactWide ? 4 : 8 }}>
          {!data.externalSnapshot && panelScope === callScopeKey && (
            <StudioCallLauncher key={data.selectedOrgId} members={data.members} aliases={data.chatAliases}
              teams={teamNames} selectedId={selectedMemberId} loading={data.loading || awaitingFirstPoll}
              activeTarget={callState.active ? callState.target : null}
              activeStatus={callState.active ? (callState.status ?? 'dialing') : 'idle'}
              compact={size.width < 1120}
              onOpen={() => { setShowResults(false); setDropdownOpen(false); }} onCall={startNodeCall} />
          )}
          {canPresent && (
            <Pressable testID="studio-present" accessibilityRole="button"
              accessibilityLabel={`${focusLabel} · ${focusHint}`}
              {...(Platform.OS === 'web' ? { title: `${focusLabel} · ${focusHint}` } : {})}
              aria-pressed={presenting}
              onPress={() => setStage(v => !v)}
              style={({ pressed, hovered, focused }: { pressed: boolean; hovered?: boolean; focused?: boolean }) => ({
                alignItems: 'center', justifyContent: 'center', flexDirection: 'row', gap: 6,
                paddingHorizontal: compactWide ? 6 : 8, minWidth: 44, height: 44, borderRadius: radius.item,
                backgroundColor: pressed || hovered || focused ? P.cardHoverBg : presenting ? P.cyanSoft : P.inputBg,
              })}>
              <Ionicons name={presenting ? 'eye-outline' : 'eye-off-outline'} size={18} color={P.workspace.accent} />
              {size.width >= 1110 && <Text style={{ fontSize: 13, color: P.textBright, fontWeight: '500' }}>
                {focusLabel}
              </Text>}
            </Pressable>
          )}
          {!controlsBesideTabs && displayControls}
          <Pressable
            testID="studio-refresh"
            accessibilityRole="button"
            accessibilityLabel={refreshLabel}
            ref={fullTextTitleRef(refreshLabel)}
            onLongPress={pointerUi() ? undefined : revealRefreshTime}
            onPressOut={() => setShowRefreshTime(false)}
            onPress={data.refresh}
            hitSlop={{ top: 6, bottom: 6, left: 2, right: 2 }}
            disabled={data.refreshing}
            style={({ pressed }) => ({
              flexDirection: 'row',
              alignItems: 'center',
              gap: 5,
              minHeight: 32,
              paddingHorizontal: compactBar || compactWide ? 4 : 10,
              borderRadius: radius.item,
              backgroundColor: pressed ? P.cardHoverBg : 'transparent',
              opacity: data.refreshing ? 0.55 : 1,
            })}
          >
            <View style={{ width: 18, height: 18, alignItems: 'center', justifyContent: 'center' }}>
              {data.refreshing ? <ActivityIndicator size="small" color={P.cyan} /> :
                <Ionicons name="refresh-outline" size={17} color={P.textSecondary} />}
              {refreshDetail && <View testID="studio-refresh-status" style={{
                position: 'absolute', top: -2, right: -2, width: 7, height: 7, borderRadius: radius.pill,
                borderWidth: 1, borderColor: P.topbarBg, backgroundColor: P.emerald,
              }} />}
              {showRefreshTime && refreshDetail &&
                <View pointerEvents="none" style={{ position: 'absolute', top: 34, right: 0, width: 196,
                  padding: 8, borderRadius: radius.item, backgroundColor: P.dropdownBg, borderWidth: 1, borderColor: P.border }}>
                  <Text style={{ color: P.text, textAlign: 'center', fontSize: 12 }}>{refreshDetail}</Text>
                </View>}
            </View>
          </Pressable>
        </View>
      </View>

      {showResults && (teamMatches.length > 0 || matches.length > 0) && (
        <>
          <Pressable accessible={false} onPress={() => setShowResults(false)}
            style={{ position: 'absolute', top: 48, bottom: 0, left: 0, right: 0, zIndex: 21 }} />
          <View testID="studio-results" style={{ position: 'absolute', top: 48, left: Math.min(searchX, size.width - Math.min(336, size.width * 0.7) - 8),
            width: Math.min(336, size.width * 0.7), borderWidth: 1, borderColor: P.borderBright,
            borderRadius: radius.control, padding: 6, backgroundColor: P.dropdownBg, zIndex: 25 }}>
            {teamMatches.map(team => (
              <View key={team.id} style={{ flexDirection: 'row', alignItems: 'center', backgroundColor: P.cyanSoft,
                gap: 6, paddingHorizontal: 10, borderRadius: radius.item, marginBottom: 3 }}>
                <Pressable testID={showOrg ? `studio-locate-team-${team.id}` : `studio-enter-team-${team.id}`} accessibilityRole="button"
                  accessibilityLabel={showOrg ? t('studio.locateTeam') + ' ' + (team.displayAlias ?? team.pathLabel)
                    : t('studio.enterGroup', { group: team.displayAlias ?? team.pathLabel })}
                  onPress={() => selectTeamResult(team.id)}
                  style={{ flex: 1, alignItems: 'center', flexDirection: 'row', paddingVertical: 9, gap: 9 }}>
                  <Ionicons name="git-network-outline" size={18} color={P.cyan} />
                  <View style={{ flex: 1, gap: 3 }}>
                    <Text numberOfLines={1} style={{ color: P.textBright, fontSize: 14, fontWeight: '600' }}>{team.displayAlias ?? team.name}</Text>
                    <Text numberOfLines={1} style={{ color: P.textSecondary, fontSize: 11 }}>{team.pathLabel}</Text>
                  </View>
                  <Ionicons name="chevron-forward" size={14} color={P.cyan} />
                </Pressable>
                {showOrg && (
                  <Pressable testID={`studio-enter-team-${team.id}`} accessibilityRole="button"
                    accessibilityLabel={t('studio.enterGroup', { group: team.pathLabel })}
                    onPress={() => openTeam(team.id)}
                    style={{ minHeight: 34, justifyContent: 'center', paddingHorizontal: 8 }}>
                    <Text style={{ fontSize: 12, color: P.cyan }}>{t('studio.orgCollaboration')}</Text>
                  </Pressable>
                )}
                {showPanorama && (
                  <Pressable testID={`studio-locate-team-${team.id}`} accessibilityRole="button"
                    onPress={() => { setShowResults(false); setPane('map'); navigationRef.current?.locate(team.id); }}
                    style={{ minHeight: 34, justifyContent: 'center', paddingHorizontal: 8 }}>
                    <Text style={{ fontSize: 12, color: P.cyan }}>{t('studio.locateTeam')}</Text>
                  </Pressable>
                )}
              </View>
            ))}
            {matches.slice(0, teamMatches.length ? 3 : 6).map(node => (
              <Pressable key={node.nodeId} testID={`studio-found-${node.nodeId}`} accessibilityRole="button"
                onPress={() => chooseNode(node.nodeId)}
                style={({ pressed }) => ({ flexDirection: 'row', alignItems: 'center', gap: 8,
                  minHeight: 48, paddingHorizontal: 9, paddingVertical: 4, borderRadius: radius.item, backgroundColor: pressed ? P.blueSoft : P.dropdownBg })}>
                <StudioPersonMark alias={node.member.alias} avatarUrl={node.member.avatarUrl}
                  size={24} working={node.isWorkingLive} offline={node.isFaulted} />
                <Text numberOfLines={1} style={{ flex: 1, fontSize: 13, color: P.text }}>{node.displayName}</Text>
                <Text numberOfLines={1} style={{ maxWidth: '38%', fontSize: 11, color: P.textSecondary }}>{node.member.role || formatRuntimeBrandLabel(node.member.runtime) || node.member.code}</Text>
                {canCallNode(node.nodeId) && (
                  <Pressable testID={`studio-search-call-${node.nodeId}`} accessibilityRole="button"
                    accessibilityLabel={t('studio.call.callNode', { name: node.displayName })}
                    accessibilityState={{ selected: activeCallNodeId === node.nodeId }}
                    onPress={e => { e?.stopPropagation?.(); setShowResults(false); startNodeCall(node.nodeId); }}
                    style={{
                      width: STUDIO_CALL_TOUCH_TARGET,
                      height: STUDIO_CALL_TOUCH_TARGET,
                      minWidth: STUDIO_CALL_TOUCH_TARGET,
                      minHeight: STUDIO_CALL_TOUCH_TARGET,
                      flexShrink: 0,
                      borderRadius: radius.pill,
                      alignItems: 'center',
                      justifyContent: 'center',
                    }}>
                    {({ pressed }) => (
                      <View style={{
                        width: 34, height: 34, borderRadius: radius.pill, alignItems: 'center', justifyContent: 'center',
                        borderWidth: 1, borderColor: activeCallNodeId === node.nodeId ? P.emeraldBorder : P.cyanBorder,
                        backgroundColor: pressed ? P.cardHoverBg : activeCallNodeId === node.nodeId ? P.emeraldSoft : P.cyanSoft,
                      }}>
                        <Ionicons name={activeCallNodeId === node.nodeId ? 'call' : 'call-outline'} size={15}
                          color={activeCallNodeId === node.nodeId ? P.emerald : P.cyan} />
                      </View>
                    )}
                  </Pressable>
                )}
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
                    if (opt.isAll || (isAllOrg && !showPanorama)) data.setSelectedOrgId(opt.id);
                    else openTeam(opt.id);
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
                      {opt.displayAlias ? opt.displayAlias + ' · ' + opt.pathLabel : opt.pathLabel}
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

      {!empty && !desktopMap && (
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
          {hasProgress ? <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10, flex: 1, minWidth: 0 }}>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
              <Text style={{ color: P.textSecondary, fontSize: 12, fontWeight: '500' }}>
                {t('studio.progressLabel')}
              </Text>
              <Text testID="studio-progress-pct" style={{ color: P.workspace.accent, fontSize: 14, fontWeight: '600', fontVariant: ['tabular-nums'] }}>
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
                  backgroundColor: P.workspace.accent,
                  ...(Platform.OS === 'web' ? ({ backgroundImage: P.rainbowProgressGradient } as any) : null),
                }}
              />
            </View>
          </View>
          : <View testID="studio-presence" style={{ flexDirection: 'row', alignItems: 'center', gap: 7, flex: 1 }}>
            <Ionicons name="pulse-outline" size={16} color={P.emerald} />
            <Text numberOfLines={1} style={{ color: P.textBright, fontSize: 13, fontWeight: '600' }}>
              {t('studio.liveTeamStatus', { count: data.metrics.workingCount })}
            </Text>
            {showPanorama && size.width > 1020 && !data.execution &&
              <Text style={{ color: P.textSecondary, fontSize: 12 }}> · {t('studio.findTeamHint')}</Text>}
          </View>}
          {executionCount}
          {size.width >= 910 && (
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, flexShrink: 1, maxWidth: '72%' }}>
              {progressStages.slice(0, 4).filter(stage => hasProgress || data.externalSnapshot ||
                stage.labelKey === 'studio.progressStageOrg' || stage.labelKey === 'studio.progressStageCollab').map(stage => {
                const isDone = stage.status === 'done';
                const isActive = stage.status === 'active';
                const stageColor = isDone ? P.workspace.success : isActive ? P.workspace.accent : P.workspace.secondary;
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
                      paddingHorizontal: 6,
                      paddingVertical: 4,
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
                    <Text style={{ color: P.workspace.label, flexShrink: 1, fontSize: 11, fontWeight: '500' }} numberOfLines={1}>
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
        <View style={{ flexDirection: 'row', alignItems: 'center', paddingHorizontal: 5, paddingVertical: 1, gap: 5 }}>
          {tabs.map(section => (
            <Pressable key={section.id} testID={`studio-tab-${section.id}`} accessibilityRole="tab"
              accessibilityState={{ selected: pane === section.id }} onPress={() => setPane(section.id)}
              style={{ flex: 1, minHeight: 44, justifyContent: 'center', alignItems: 'center', borderRadius: radius.item,
                backgroundColor: pane === section.id ? P.blueSoft : 'transparent' }}>
              <Text numberOfLines={1} style={{ fontSize: 13, fontWeight: '600', color: pane === section.id ? P.cyan : P.textSecondary }}>{section.label}</Text>
            </Pressable>
          ))}
          {controlsBesideTabs && displayControls}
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

      {callState.target && panelScope === callScopeKey && (
        <View ref={callDockRef} testID="studio-call-dock" style={{
          paddingHorizontal: barInset, paddingVertical: 7, backgroundColor: callDockPulse ? P.cyanSoft : P.topbarBg,
          borderBottomWidth: 1, borderBottomColor: callDockPulse ? P.cyan : P.border, zIndex: 18,
        }}>
          <StudioNodeCallPanel
            cfg={cfg}
            state={callState}
            desktop={Platform.OS === 'web' && !mobileVisit}
            compact={size.width < 760}
            onHangup={info => setCallState(prev => hangupStudioNode(prev, info))}
            onStatusChange={handleCallStatusChange}
            onRedial={() => setCallState(prev => redialStudioNode(prev))}
            onClose={() => setCallState(prev => dismissStudioCall(prev))}
            onOpenChat={handleCallOpenChat}
          />
        </View>
      )}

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
      ) : showPanorama && (wide || pane === 'map') && (!data.loading || openingMap) && topology.allNodes.length > 0 ? (
        <StudioPanoramaCanvas
          members={data.members}
          presenting={presenting}
          paused={Boolean(data.error)}
          orgData={data.orgData}
          liveFlowEvents={data.liveFlowEvents}
          liveFlowEdges={data.liveFlowEdges}
          requirements={boardItems}
          searchQuery={panoramaSearch}
          navigationRef={navigationRef}
          initialView={savedPanoramaRef.current?.view}
          statusFilter={panoramaFilter}
          onStatusFilterChange={setPanoramaFilter}
          selection={panoramaSelection}
          onSelectionChange={setPanoramaSelection}
          permissionState={permissionState}
          onSwapPair={handleSwapPanoramaPair}
          onSelectTeam={handleEnterTeamFromPanorama}
          onInspectMember={handleSelectMember}
          chatAliases={data.chatAliases}
          onChat={id => openChat(id, true)}
          canCallNode={canCallNode}
          activeCallNodeId={activeCallNodeId}
          onCallNode={startNodeCall}
          onDismissInspector={selectedMemberId ? () => handleSelectMember(null) : undefined}
          workspace={{ docked: wide, render: renderWorkspace }}
        />
      ) : renderWorkspace()}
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
      {pendingCallSwitch ? (
        <DialogFrame
          testID="studio-call-switch-dialog"
          title={t('studio.call.switchTitle')}
          closeLabel={t('studio.call.close')}
          compact={!wide}
          trapFocus
          maxWidth={420}
          palette={{
            card: P.panelBg, floatingBg: P.panelBg, text: P.textBright, textMuted: P.textMuted,
            textSecondary: P.textSecondary, accent: P.cyan, border: P.border,
          }}
          onClose={() => setPendingCallSwitch(null)}
          footer={(
            <View style={{ flexDirection: 'row', justifyContent: 'flex-end', flexWrap: 'wrap', gap: spacing.sm }}>
              <Pressable
                testID="studio-call-switch-cancel"
                accessibilityRole="button"
                onPress={() => setPendingCallSwitch(null)}
                style={({ pressed }) => ({
                  minHeight: 44, minWidth: 44, paddingHorizontal: 14, borderRadius: radius.control,
                  borderWidth: 1, borderColor: P.border, backgroundColor: P.inputBg,
                  alignItems: 'center', justifyContent: 'center', opacity: pressed ? 0.75 : 1,
                })}
              >
                <Text style={{ color: P.text, fontSize: 13, fontWeight: '500' }}>{t('studio.call.keepCurrent')}</Text>
              </Pressable>
              <Pressable
                testID="studio-call-switch-confirm"
                accessibilityRole="button"
                onPress={confirmCallSwitch}
                style={({ pressed }) => ({
                  minHeight: 44, minWidth: 44, paddingHorizontal: 16, borderRadius: radius.control,
                  backgroundColor: P.mode === 'dark' ? '#C6424B' : '#C73640',
                  alignItems: 'center', justifyContent: 'center', opacity: pressed ? 0.78 : 1,
                })}
              >
                <Text style={{ color: '#FFFFFF', fontSize: 13, fontWeight: '600' }}>{t('studio.call.switchConfirm')}</Text>
              </Pressable>
            </View>
          )}
        >
          <Text testID="studio-call-switch-message" style={{ color: P.text, fontSize: 14, lineHeight: 21 }}>
            {t('studio.call.switchMessage', {
              current: pendingCallSwitch.current.displayName,
              next: pendingCallSwitch.next.displayName,
            })}
          </Text>
        </DialogFrame>
      ) : null}
    </View>
  );

  function renderWorkspace(panorama?: ReactNode, team?: ReactNode) {
    return (
        <View style={{ flex: 1, flexDirection: 'row', minHeight: 0, backgroundColor: P.shellBg }}>
          {(wide || pane !== 'activity') && (
            <View style={{ flex: 1, minWidth: 0, minHeight: 0 }}>
              {(wide || pane === 'map') && (
                <View testID="studio-canvas-zone" style={{ flex: 1, minHeight: 0, backgroundColor: P.canvasBg }}>
                  {!wide && selectedCard && <BoardBack item={selectedCard} onPress={() => {
                    handleSelectBoardCard(null);
                    setPane('board');
                  }} />}
                  {(!wide || (!inlineMapControls && mapControls)) && (
                    <View style={{ flexDirection: 'row', alignItems: 'center', flexWrap: 'wrap', gap: 6, paddingHorizontal: 12, paddingTop: 6 }}>
                      {!wide && allViewToggle}
                      {mapControls}
                    </View>
                  )}
                  {data.loading && !openingMap ? (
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
                  ) : showOrg ? (
                    <StudioOrganization key={orgSearchRevision} org={data.orgData} members={data.members}
                      expanded={orgFocus} selected={selectedMemberId} onExpand={setOrgFocus}
                      onEmployee={handleSelectMember} onEnter={openTeam}
                      canCallNode={canCallNode} activeCallNodeId={activeCallNodeId} onCallNode={startNodeCall} />
                  ) : panorama ? panorama : recent ? (
                    <StudioOverview topology={topology}
                      selectedId={selectedMemberId ?? boardHighlight?.ownerNodeId ?? searchHighlightNodeId}
                      onSelect={nodeId => nodeId === selectedMemberId ? handleClearCanvasSelection() : handleSelectMember(nodeId)}
                      onClear={handleClearCanvasSelection}
                      liveFlowEvents={data.liveFlowEvents}
                      requirements={boardItems}
                      externalSnapshot={data.externalSnapshot}
                      externalStatus={data.externalStatus}
                      onOpenScreenPreview={handleOpenScreenPreviewById}
                      canCallNode={canCallNode}
                      activeCallNodeId={activeCallNodeId}
                      onCallNode={startNodeCall}
                      separateCanvasCall={separateCanvasCall} />
                  ) : TeamCanvas === StudioTopologyCanvas ? (
                    <StudioTopologyCanvas
                      key={data.selectedOrgId}
                      groupTargets={canvasTargets}
                      onEnterGroup={openTeam}
                      canCallNode={canCallNode}
                      activeCallNodeId={activeCallNodeId}
                      onCallNode={startNodeCall}
                      separateCanvasCall={separateCanvasCall}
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
                  ) : (
                    <TeamCanvas
                      key={data.selectedOrgId}
                      groupTargets={canvasTargets}
                      onEnterGroup={openTeam}
                      canCallNode={canCallNode}
                      activeCallNodeId={activeCallNodeId}
                      onCallNode={startNodeCall}
                      separateCanvasCall={separateCanvasCall}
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
              {presenting && !team && !selectedMemberId && !data.error && size.height >= 480 && (
                <StudioOnStage members={data.members} online={data.metrics.onlineCount} total={data.metrics.totalMembers}
                  width={size.width} onLocate={chooseNode} />
              )}
              {openingMap?.tasks && (
                <View testID="studio-roster-progress" style={{
                  height: studioBoardShelf(1, false, true).height, flexDirection: 'row', gap: 10,
                  alignItems: 'center', justifyContent: 'center', borderTopWidth: 1,
                  borderTopColor: P.workspace.line, backgroundColor: P.railBg,
                }}>
                  <ActivityIndicator size="small" color={P.workspace.accent} />
                  <Text style={{ color: P.workspace.secondary, fontSize: 13 }}>{t('studio.syncTasks')}</Text>
                </View>
              )}
              {(wide ? !showOrg && !presenting && boardItems.length > 0 : pane === 'board') && (
                <StudioProjectBoard
                  key={data.selectedOrgId}
                  teamDock={wide && !isAllOrg && !data.externalSnapshot}
                  overview={desktopMap ? { pct } : undefined}
                  onLocate={boardOwner ? () => chooseNode(boardOwner) : undefined}
                  anchor={boardAnchor}
                  filterOffset={boardFilterOffset}
                  onPageChange={setBoardAnchor}
                  width={size.width - side}
                  rows={showPanorama ? Math.min(boardRows, panoramaRows) : boardRows}
                  onChangeRows={wide && showPanorama && boardRows === 2 ? setPanoramaRows : undefined}
                  expanded={!wide}
                  testID="studio-board-zone"
                  orgName={orgTitle}
                  items={boardItems}
                  members={data.members}
                  externalSnapshot={data.externalSnapshot}
                  filter={boardFilter}
                  onFilterChange={setBoardFilter}
                  searchQuery={queryText}
                  selectedCardId={selectedCardId}
                  onSelectCard={handleSelectBoardCard}
                />
              )}
            </View>
          )}
          {team && (
            <View style={{ width: side, minHeight: 0, display: selectedMemberId ? 'none' : 'flex' }}>{team}</View>
          )}
          {(wide ? (!showOrg && !team && !presenting) || Boolean(selectedMemberId) : pane === 'activity') && (
            inChat && chat ? (
              <View testID="studio-chat-rail" style={{
                ...(wide ? { width: side } : { flex: 1 }), minHeight: 0,
                backgroundColor: P.railBg, borderLeftWidth: wide ? 1 : 0, borderLeftColor: P.railBorder,
              }}>
                <View testID="studio-chat-rail-header" style={{
                  minHeight: wide ? 36 : 44, flexDirection: 'row', alignItems: 'center', gap: 6,
                  paddingLeft: 10, paddingRight: 8, backgroundColor: P.railBg,
                  borderBottomWidth: 1, borderBottomColor: P.railBorder,
                }}>
                  <Pressable accessibilityRole="button" onPress={closeChat} testID="studio-chat-back"
                    style={({ hovered, pressed }: any) => ({
                      flex: 1, minWidth: 0, minHeight: wide ? 32 : 40, flexDirection: 'row', gap: 6,
                      alignItems: 'center', paddingHorizontal: 6, borderRadius: radius.item,
                      backgroundColor: pressed || hovered ? P.cardHoverBg : 'transparent',
                    })}>
                    <Ionicons name="arrow-back" size={15} color={P.workspace.accent} />
                    <Text numberOfLines={1} style={{ fontSize: 13, color: P.workspace.accent, flexShrink: 0 }}>
                      {t(chat.direct ? 'studio.inspectorBack' : 'studio.dispatchBack')}
                    </Text>
                    <Text numberOfLines={1} style={{ flex: 1, minWidth: 0, textAlign: 'right', fontSize: 13, fontWeight: '600', color: P.text }}>
                      {chatMember?.departmentId
                        ? teamNames.get(chatMember.departmentId) || chat.alias : chat.alias}
                    </Text>
                  </Pressable>
                  {onOpenAgentChat ? (
                    <Pressable
                      testID="studio-chat-open-full"
                      accessibilityRole="button"
                      accessibilityLabel={t('studio.openFullChatTo', { name: chat.alias })}
                      {...(Platform.OS === 'web' ? { title: t('studio.openFullChat') } : {})}
                      onPress={() => onOpenAgentChat({ alias: chat.alias, networkId: chat.networkId })}
                      style={({ hovered, pressed, focused }: any) => ({
                        minHeight: wide ? 28 : 34, flexDirection: 'row', alignItems: 'center', justifyContent: 'center',
                        gap: 4, paddingHorizontal: wide && side < 290 ? 7 : 9, borderRadius: radius.item,
                        borderWidth: 1, borderColor: P.border,
                        backgroundColor: pressed || hovered || focused ? P.cardHoverBg : P.cardElevatedBg,
                        flexShrink: 0,
                      })}>
                      <Ionicons name="open-outline" size={14} color={P.workspace.accent} />
                      {(!wide || side >= 290) ? (
                        <Text numberOfLines={1} style={{ fontSize: 12, fontWeight: '500', color: P.text }}>
                          {t('studio.openFullChatShort')}
                        </Text>
                      ) : null}
                    </Pressable>
                  ) : null}
                </View>
                <ChatThemeContext.Provider value={chatTheme}>
                  <ChatScreen key={JSON.stringify([chat.networkId, chat.id, chat.alias])}
                    cfg={cfg} networkId={chat.networkId} alias={chat.alias}
                    desktop={Platform.OS === 'web' && !mobileVisit} hideBack studioDocked
                    estimatedPaneWidth={wide ? side : size.width} onBack={closeChat} />
                </ChatThemeContext.Provider>
              </View>
            ) : openingMap?.activity && !selectedMemberId ? (
              <View style={{ width: side, padding: 20, gap: 10, backgroundColor: P.railBg,
                borderLeftWidth: 1, borderLeftColor: P.railBorder }}>
                <Text style={{ color: P.workspace.secondary, fontSize: 13 }}>{t('studio.hudOnline')}</Text>
                <Text style={{ color: P.text, fontSize: 23, fontWeight: '500', fontVariant: ['tabular-nums'] }}>
                  {data.metrics.onlineCount} / {data.metrics.totalMembers}
                </Text>
                <Text style={{ color: P.workspace.secondary, fontSize: 13 }}>{t('studio.syncHandoffs')}</Text>
              </View>
            ) : <StudioRightHud
              key={data.selectedOrgId + ':' + (selectedMemberId ?? 'live')}
              team={isAllOrg ? null : data.selectedOrg}
              teamNames={teamNames}
              peers={peers}
              quickPeers={quickPeers}
              onEnterTeam={openTeam}
              width={side}
              height={wide ? Math.max(0, size.height - 52) : undefined}
              previewSize={!wide || size.height < 830 ? 3 : size.height < 1000 ? 4 : 5}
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
              snapshotAt={data.lastUpdatedAt}
              externalSnapshot={data.externalSnapshot}
              selectedMemberId={selectedMemberId}
              onSelectMember={handleSelectMember}
              onChat={recipient && selectedMemberId ? () => openChat(selectedMemberId) : undefined}
              onOpenFullChat={onOpenAgentChat && recipient && selectedMemberId ? () => openFullChat(selectedMemberId) : undefined}
              onCall={selectedMemberId && canCallNode(selectedMemberId) ? () => startNodeCall(selectedMemberId) : undefined}
              activeCallNodeId={hudCallNodeId}
              activeCallStatus={hudCallStatus}
              onLocateMember={chooseNode}
              onSelectBoardCard={handleSelectBoardCard}
              onOpenScreenPreview={handleOpenScreenPreview}
            />
          )}
        </View>
    );
  }
}
