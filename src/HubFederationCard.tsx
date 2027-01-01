// RFC-044 PR5 (#41) — Server entry & management modal for Cross-Hub Federation:
// - Visible only to Hub admins or current network owner/admin (matches backend authorize()).
// - Graceful degradation on old Hubs / disabled federation (never crashes, clear message).
// - This Hub Identity card (hub_id + SHA-256 fingerprint + one-click copy).
// - 30-second Pairing Wizard (Start Pairing / Join Remote Hub).
// - Paired Hubs list with Pause / Resume / Revoke (2-step confirm) / Delete (2-step confirm).
// - Explicit node whitelist editor (inbound exposed_aliases + outbound allowed_senders).
import './i18n-federation';
import { useCallback, useEffect, useRef, useState } from 'react';
import { ActivityIndicator, Keyboard, Pressable, StyleSheet, useWindowDimensions, View } from 'react-native';
import * as Clipboard from 'expo-clipboard';
import { Text, TextInput } from './ui-text';
import { Ionicons } from './icons';
import DialogFrame from './DialogFrame';
import { a11yChecked } from './a11y-checked';
import { buttonStyle, buttonTextStyle } from './elevation';
import { colors, mixHex, onThemeChange, radius, spacing, type as typeScale, weight } from './theme';
import { useTranslation } from './i18n-react';
import { formatTime } from './time';
import { fetchHubNodes, type HubConfig } from './api';
import { federationPairingKv, listHubProfiles, type HubProfile } from './storage';
import { fetchAuthMe } from './user-admin-api';
import { pickDefaultNetworkId, type AuthMe } from './user-admin';
import {
  FEDERATION_PAIRING_TTL_MS,
  acceptFederationInvite,
  canManageFederation,
  clearFederationPairingState,
  createFederationInvite,
  deleteFederationPeer,
  encodeFederationPairBundle,
  fetchFederationPeers,
  fetchFederationSelf,
  fetchRemoteHubIdentity,
  filterSavedRemoteHubs,
  filterWhitelistCandidateNodes,
  findCrossHubCopiedFingerprint,
  findCrossHubPendingInvite,
  findOwnPendingInvite,
  formatRemoteLookupTarget,
  isFormLevelFederationError,
  isValidFingerprint,
  loadFederationPairingState,
  normalizeExpiresAtMs,
  normalizeFingerprint,
  parseFederationPairInput,
  peerRouteSets,
  saveFederationPairingState,
  saveFederationPeerRoutes,
  shortFingerprint,
  updateFederationPeerStatus,
  validateAcceptDraft,
  validateInviteDraft,
  type FederationErrorCode,
  type FederationInviteResult,
  type FederationPairingLocalState,
  type FederationPeer,
  type FederationPeerStatus,
  type FederationSelfInfo,
  type RemoteHubLookupErrorCode,
  type WhitelistCandidateNode,
} from './hub-federation';

const authCache = new Map<string, AuthMe>();

function useFederationAccess(cfg: HubConfig): { allowed: boolean; networkId: string | undefined } {
  const scopeKey = `${cfg.serverUrl}|${cfg.token}|${cfg.networkId ?? ''}`;
  const [me, setMe] = useState<AuthMe | null>(() => authCache.get(scopeKey) ?? null);
  useEffect(() => {
    let alive = true;
    const cached = authCache.get(scopeKey);
    if (cached) { setMe(cached); return; }
    setMe(null);
    void fetchAuthMe(cfg).then(res => {
      if (!alive) return;
      authCache.set(scopeKey, res);
      setMe(res);
    }).catch(() => { if (alive) setMe(null); });
    return () => { alive = false; };
  }, [cfg, scopeKey]);
  const networkId = cfg.networkId || pickDefaultNetworkId(me);
  return { allowed: canManageFederation(me, networkId), networkId };
}

type EntryProps = { cfg: HubConfig; placement: 'nav' | 'server' };

export function HubFederationEntry({ cfg, placement }: EntryProps) {
  useTranslation();
  const [, setThemeTick] = useState(0);
  useEffect(() => onThemeChange(() => setThemeTick(v => v + 1)), []);
  const { allowed, networkId } = useFederationAccess(cfg);
  const [open, setOpen] = useState(false);
  if (!allowed) return null;
  const nav = placement === 'nav';
  return (
    <>
      <FederationLauncherButton placement={placement} nav={nav} onPress={() => setOpen(true)} />
      {open ? <HubFederationModal cfg={cfg} networkId={networkId} onClose={() => setOpen(false)} /> : null}
    </>
  );
}

function FederationLauncherButton({
  placement,
  nav,
  onPress,
}: {
  placement: 'nav' | 'server';
  nav: boolean;
  onPress: () => void;
}) {
  const { t } = useTranslation();
  return (
    <Pressable
      testID={`${placement}-hub-federation-entry`}
      accessibilityRole="button"
      accessibilityLabel={t('federation.title')}
      onPress={onPress}
      style={({ pressed }) => [nav ? styles.navBtn : styles.serverEntry, pressed && styles.pressed]}
    >
      <View style={nav ? styles.navMark : styles.serverMark}>
        <Ionicons name="globe-outline" size={nav ? 18 : 20} color={nav ? colors.textSecondary : colors.accent} />
      </View>
      <View style={styles.grow}>
        <Text style={nav ? styles.navText : styles.entryTitle} numberOfLines={1}>{t('federation.title')}</Text>
        {!nav ? <Text style={styles.entrySub} numberOfLines={1}>{t('federation.subtitle')}</Text> : null}
      </View>
      {!nav ? <Ionicons name="chevron-forward" size={16} color={colors.textMuted} /> : null}
    </Pressable>
  );
}

function errorTextForCode(
  t: (k: string, params?: Record<string, string | number>) => string,
  code: FederationErrorCode,
  detail?: string,
): string {
  switch (code) {
    case 'disabled': return t('federation.disabledBody');
    case 'public_url_required': return t('federation.publicUrlRequired');
    case 'forbidden': return t('federation.err.forbidden');
    case 'peer_conflict': return t('federation.err.peerConflict');
    case 'invite_unavailable': return t('federation.err.inviteUnavailable');
    case 'peer_revoked': return t('federation.err.peerRevoked');
    case 'not_found': return t('federation.err.notFound');
    case 'invalid': return t('federation.err.invalid', { detail: detail || '' });
    case 'network': return t('federation.err.network');
    default: return detail || t('federation.err.generic');
  }
}

function statusPalette(status: FederationPeerStatus): { fg: string; bg: string } {
  if (status === 'active') {
    return { fg: colors.running, bg: mixHex(colors.card, colors.running, 0.14) };
  }
  if (status === 'suspended') {
    return { fg: colors.blocked, bg: mixHex(colors.card, colors.blocked, 0.15) };
  }
  return { fg: colors.failed, bg: mixHex(colors.card, colors.failed, 0.14) };
}

type ConfirmState = { peerId: string; action: 'revoke' | 'delete' } | null;
type FormErrorState = { field?: 'code' | 'fingerprint' | 'peerName' | 'form'; message: string } | null;

function QuickFillBanner({
  testID, text, subtext, fillTestID, dismissTestID, fillLabel, dismissLabel, onFill, onDismiss,
}: {
  testID: string; text: string; subtext?: string; fillTestID: string; dismissTestID: string;
  fillLabel: string; dismissLabel: string; onFill: () => void; onDismiss: () => void;
}) {
  return (
    <View style={styles.quickFillBanner} testID={testID}>
      <Text style={styles.quickFillText}>{text}</Text>
      {subtext ? <Text style={styles.monoSmall} numberOfLines={1}>{subtext}</Text> : null}
      <View style={styles.actionRow}>
        <Pressable testID={fillTestID} accessibilityRole="button" onPress={onFill}
          style={({ pressed }) => [styles.actionBtnAccent, pressed && styles.pressed]}>
          <Ionicons name="flash-outline" size={14} color={colors.accent} />
          <Text style={styles.actionBtnAccentText}>{fillLabel}</Text>
        </Pressable>
        <Pressable testID={dismissTestID} accessibilityRole="button" onPress={onDismiss}
          style={({ pressed }) => [styles.actionBtn, pressed && styles.pressed]}>
          <Text style={styles.actionBtnText}>{dismissLabel}</Text>
        </Pressable>
      </View>
    </View>
  );
}

function HubFederationModal({
  cfg,
  networkId,
  onClose,
}: {
  cfg: HubConfig;
  networkId?: string;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const { width: winWidth } = useWindowDimensions();
  const isNarrow = winWidth < 520;
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [disabled, setDisabled] = useState(false);
  const [selfInfo, setSelfInfo] = useState<FederationSelfInfo | null>(null);
  const [selfExpanded, setSelfExpanded] = useState(false);
  const [peers, setPeers] = useState<FederationPeer[]>([]);
  const [bannerErr, setBannerErr] = useState<string | null>(null);
  const [bannerOk, setBannerOk] = useState<string | null>(null);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const [nowMs, setNowMs] = useState(() => Date.now());
  const [localState, setLocalState] = useState<FederationPairingLocalState | null>(null);
  const localStateRef = useRef<FederationPairingLocalState | null>(null);
  const hydratedHubRef = useRef<string | null>(null);

  // 30-second Pairing Wizard state
  const [wizardTab, setWizardTab] = useState<'invite' | 'accept'>('invite');
  const [invFingerprint, setInvFingerprint] = useState('');
  const [invPeerName, setInvPeerName] = useState('');
  const [invError, setInvError] = useState<FormErrorState>(null);
  const [invBusy, setInvBusy] = useState(false);
  const [inviteOut, setInviteOut] = useState<FederationInviteResult | null>(null);
  const [savedProfiles, setSavedProfiles] = useState<HubProfile[]>([]);
  const [remoteDomainInput, setRemoteDomainInput] = useState('');
  const [selectedSavedHubId, setSelectedSavedHubId] = useState<string | null>(null);
  const [lookupBusy, setLookupBusy] = useState(false);
  const [lookupChipId, setLookupChipId] = useState<string | null>(null);
  const [lookupLoadingTarget, setLookupLoadingTarget] = useState<string | null>(null);
  const [lookupErr, setLookupErr] = useState<string | null>(null);
  const [lookupVerified, setLookupVerified] = useState<{ hostLabel: string; hubId: string; fingerprint: string } | null>(null);
  const autoInvAliasRef = useRef('');

  const [accCode, setAccCode] = useState('');
  const [accFingerprint, setAccFingerprint] = useState('');
  const [accPeerName, setAccPeerName] = useState('');
  const [accError, setAccError] = useState<FormErrorState>(null);
  const [bundleSourceHost, setBundleSourceHost] = useState<string | null>(null);
  const [accBusy, setAccBusy] = useState(false);

  // Peer row operations
  const [rowBusyId, setRowBusyId] = useState<string | null>(null);
  const [confirmState, setConfirmState] = useState<ConfirmState>(null);

  // Whitelist editor sub-view
  const [editingPeer, setEditingPeer] = useState<FederationPeer | null>(null);
  const [candidateNodes, setCandidateNodes] = useState<WhitelistCandidateNode[]>([]);
  const [nodesLoading, setNodesLoading] = useState(false);
  const [exposedSet, setExposedSet] = useState<Set<string>>(() => new Set());
  const [allowedSet, setAllowedSet] = useState<Set<string>>(() => new Set());
  const [savingRoutes, setSavingRoutes] = useState(false);

  const flashCopied = useCallback(async (key: string, value: string) => {
    try {
      await Clipboard.setStringAsync(value);
      setCopiedKey(key);
      setTimeout(() => setCopiedKey(cur => (cur === key ? null : cur)), 1800);
    } catch { /* clipboard unavailable */ }
  }, []);

  const loadAll = useCallback(async (isRefresh = false) => {
    if (isRefresh) setRefreshing(true);
    else setLoading(true);
    setBannerErr(null);

    const selfRes = await fetchFederationSelf(cfg);
    if (!selfRes.ok) {
      if (selfRes.code === 'disabled') {
        setDisabled(true);
        setSelfInfo(null);
        setPeers([]);
      } else {
        setDisabled(false);
        setBannerErr(errorTextForCode(t, selfRes.code, selfRes.message));
      }
      setLoading(false);
      setRefreshing(false);
      return;
    }

    setDisabled(false);
    setSelfInfo(selfRes.data);

    if (!networkId) {
      setPeers([]);
      setLoading(false);
      setRefreshing(false);
      return;
    }

    const peersRes = await fetchFederationPeers(cfg, networkId);
    if (!peersRes.ok) {
      if (peersRes.code === 'disabled') {
        setDisabled(true);
        setPeers([]);
      } else {
        setBannerErr(errorTextForCode(t, peersRes.code, peersRes.message));
      }
    } else {
      setPeers(peersRes.data);
    }
    setLoading(false);
    setRefreshing(false);
  }, [cfg, networkId, t]);

  useEffect(() => {
    void loadAll(false);
  }, [loadAll]);

  useEffect(() => {
    let alive = true;
    void listHubProfiles()
      .then(reg => { if (alive) setSavedProfiles(reg.profiles ?? []); })
      .catch(() => { if (alive) setSavedProfiles([]); });
    return () => { alive = false; };
  }, [cfg.serverUrl]);

  // Refresh remaining countdown every 15s and auto-clear expired invite cards.
  useEffect(() => {
    const id = setInterval(() => {
      const tick = Date.now();
      setNowMs(tick);
      setInviteOut(prev => (prev && prev.expires_at > 0 && normalizeExpiresAtMs(prev.expires_at, tick) <= tick ? null : prev));
    }, 15_000);
    return () => clearInterval(id);
  }, []);

  const persistLocalState = useCallback(async (patch: Partial<FederationPairingLocalState>) => {
    const cur = localStateRef.current;
    const base: FederationPairingLocalState = {
      v: 1,
      pendingInvite: cur?.pendingInvite ?? null,
      copiedFingerprint: cur?.copiedFingerprint ?? null,
      draft: cur?.draft ?? null,
      ...patch,
    };
    const saved = await saveFederationPairingState(federationPairingKv, base, Date.now());
    localStateRef.current = saved;
    setLocalState(saved);
    return saved;
  }, []);

  useEffect(() => {
    if (!selfInfo || hydratedHubRef.current === selfInfo.hub_id) return;
    let alive = true;
    void loadFederationPairingState(federationPairingKv).then(state => {
      if (!alive) return;
      const now = Date.now();
      setNowMs(now);
      localStateRef.current = state;
      setLocalState(state);
      const own = findOwnPendingInvite(state, selfInfo.hub_id, now);
      setInviteOut(own ? { code: own.code, fingerprint: own.sourceFingerprint, expires_at: Math.floor(own.expiresAt / 1000) } : null);
      const draft = state?.draft?.hubId === selfInfo.hub_id ? state.draft : null;
      if (draft) {
        setInvFingerprint(draft.invFingerprint); setInvPeerName(draft.invPeerName);
        setAccCode(draft.accCode); setAccFingerprint(draft.accFingerprint); setAccPeerName(draft.accPeerName);
        setWizardTab(draft.wizardTab);
      } else {
        setInvFingerprint(''); setInvPeerName(''); setAccCode(''); setAccFingerprint(''); setAccPeerName('');
        setBundleSourceHost(null);
        setWizardTab(findCrossHubPendingInvite(state, selfInfo.hub_id, now) ? 'accept' : 'invite');
      }
      hydratedHubRef.current = selfInfo.hub_id;
    });
    return () => { alive = false; };
  }, [selfInfo]);

  useEffect(() => {
    if (!selfInfo || hydratedHubRef.current !== selfInfo.hub_id) return;
    const timer = setTimeout(() => {
      const hasInput = Boolean(invFingerprint.trim() || invPeerName.trim() || accCode.trim() || accFingerprint.trim() || accPeerName.trim());
      void persistLocalState({
        draft: hasInput ? {
          hubId: selfInfo.hub_id, wizardTab, invFingerprint, invPeerName, accCode, accFingerprint, accPeerName,
          expiresAt: Date.now() + FEDERATION_PAIRING_TTL_MS,
        } : null,
      });
    }, 250);
    return () => clearTimeout(timer);
  }, [selfInfo, wizardTab, invFingerprint, invPeerName, accCode, accFingerprint, accPeerName, persistLocalState]);

  const handleCopySelfFingerprint = async () => {
    if (!selfInfo) return;
    await flashCopied('fp', selfInfo.fingerprint);
    await persistLocalState({
      copiedFingerprint: {
        fingerprint: selfInfo.fingerprint,
        hubId: selfInfo.hub_id,
        hubUrl: cfg.serverUrl,
        expiresAt: Date.now() + FEDERATION_PAIRING_TTL_MS,
      },
    });
  };

  const bundleErrorText = (reason: 'malformed' | 'invalid_fingerprint' | 'missing_code' | 'expired'): string => {
    if (reason === 'expired') return t('federation.val.bundleExpired');
    if (reason === 'invalid_fingerprint') return t('federation.val.bundleInvalidFp');
    return t('federation.val.bundleMalformed');
  };

  const lookupErrorText = (code: RemoteHubLookupErrorCode, target: string): string => {
    if (code === 'invalid_url') return t('federation.lookupErr.invalidUrl');
    if (code === 'self_hub') return t('federation.lookupErr.selfHub', { target });
    if (code === 'disabled') return t('federation.lookupErr.disabled', { target });
    if (code === 'invalid_response') return t('federation.lookupErr.invalidResponse', { target });
    if (code === 'timeout') return t('federation.lookupErr.timeout', { target });
    return t('federation.lookupErr.network', { target });
  };

  const handleFetchRemoteFingerprint = async (targetEndpoint: string, chipId?: string, displayName?: string) => {
    if (lookupBusy) return;
    Keyboard.dismiss();
    const targetLabel = formatRemoteLookupTarget(targetEndpoint, displayName);
    setBannerErr(null);
    setBannerOk(null);
    setLookupErr(null);
    setLookupBusy(true);
    setLookupChipId(chipId ?? null);
    setLookupLoadingTarget(targetLabel || null);
    try {
      const res = await fetchRemoteHubIdentity(targetEndpoint, selfInfo?.hub_id);
      if (!res.ok) {
        setLookupVerified(null);
        setLookupErr(lookupErrorText(res.code, targetLabel || res.maskedHost || ''));
        return;
      }
      setInvError(null);
      setInvFingerprint(res.data.fingerprint);
      if (res.data.suggestedAlias) {
        setInvPeerName(prev => {
          if (!prev.trim() || prev === autoInvAliasRef.current) {
            autoInvAliasRef.current = res.data.suggestedAlias;
            return res.data.suggestedAlias;
          }
          return prev;
        });
      }
      setLookupVerified({ hostLabel: res.data.maskedHost, hubId: res.data.hub_id, fingerprint: res.data.fingerprint });
    } finally {
      setLookupBusy(false);
      setLookupChipId(null);
      setLookupLoadingTarget(null);
    }
  };

  const handleAcceptCodeInput = (raw: string) => {
    const parsed = parseFederationPairInput(raw);
    if (parsed.kind === 'bundle') {
      setBannerErr(null);
      setAccError(null);
      setAccCode(parsed.code);
      setAccFingerprint(parsed.fingerprint);
      if (parsed.suggestedAlias) {
        setAccPeerName(prev => (prev.trim() ? prev : parsed.suggestedAlias));
      }
      setBundleSourceHost(parsed.hubHost || shortFingerprint(parsed.fingerprint));
      return;
    }
    setBundleSourceHost(null);
    setAccCode(raw);
    if (parsed.kind === 'invalid_bundle') {
      setAccError({ field: 'code', message: bundleErrorText(parsed.reason) });
    } else {
      setAccError(null);
    }
  };

  const handleGenerateInvite = async () => {
    if (invBusy) return;
    setBannerErr(null);
    setBannerOk(null);
    setInvError(null);
    if (!networkId) {
      setInvError({ field: 'form', message: t('federation.val.networkRequired') });
      return;
    }
    const checked = validateInviteDraft({ peerFingerprint: invFingerprint, peerName: invPeerName });
    if (!checked.ok) {
      const key = checked.field === 'fingerprint'
        ? (checked.reason === 'required' ? 'federation.val.fingerprintRequired' : 'federation.val.fingerprintInvalid')
        : 'federation.val.peerNameInvalid';
      setInvError({ field: checked.field, message: t(key) });
      return;
    }
    setInvBusy(true);
    try {
      const res = await createFederationInvite(cfg, networkId, {
        peerFingerprint: checked.peerFingerprint,
        peerName: checked.peerName,
      });
      if (!res.ok) {
        if (res.code === 'disabled') setDisabled(true);
        else setInvError({ field: 'form', message: errorTextForCode(t, res.code, res.message) });
        return;
      }
      const now = Date.now();
      setNowMs(now);
      setInviteOut(res.data);
      if (selfInfo) {
        await persistLocalState({
          pendingInvite: {
            sourceHubUrl: cfg.serverUrl,
            sourceHubId: selfInfo.hub_id,
            sourceFingerprint: selfInfo.fingerprint,
            targetFingerprint: checked.peerFingerprint,
            code: res.data.code,
            peerName: checked.peerName ?? '',
            expiresAt: normalizeExpiresAtMs(res.data.expires_at, now),
          },
        });
      }
    } finally {
      setInvBusy(false);
    }
  };

  const handleAcceptInvite = async () => {
    if (accBusy) return;
    setBannerErr(null);
    setBannerOk(null);
    setAccError(null);
    if (!networkId) {
      setAccError({ field: 'form', message: t('federation.val.networkRequired') });
      return;
    }
    const parsedInput = parseFederationPairInput(accCode);
    if (parsedInput.kind === 'invalid_bundle') {
      setAccError({ field: 'code', message: bundleErrorText(parsedInput.reason) });
      return;
    }
    const effectiveCode = parsedInput.kind === 'bundle' ? parsedInput.code : accCode;
    const effectiveFp = accFingerprint.trim() || (parsedInput.kind === 'bundle' ? parsedInput.fingerprint : '');
    const effectiveAlias = accPeerName.trim() || (parsedInput.kind === 'bundle' ? parsedInput.suggestedAlias : '');
    const checked = validateAcceptDraft({
      code: effectiveCode,
      fingerprint: effectiveFp,
      peerName: effectiveAlias,
    });
    if (!checked.ok) {
      const key = checked.field === 'code'
        ? 'federation.val.codeRequired'
        : checked.field === 'fingerprint'
          ? (checked.reason === 'required' ? 'federation.val.fingerprintRequired' : 'federation.val.fingerprintInvalid')
          : (checked.reason === 'required' ? 'federation.val.peerNameRequired' : 'federation.val.peerNameInvalid');
      setAccError({ field: checked.field, message: t(key) });
      return;
    }
    setAccBusy(true);
    try {
      const res = await acceptFederationInvite(cfg, networkId, {
        code: checked.code,
        fingerprint: checked.fingerprint,
        peerName: checked.peerName,
      });
      if (!res.ok) {
        if (res.code === 'disabled') setDisabled(true);
        else setAccError({ field: 'form', message: errorTextForCode(t, res.code, res.message) });
        return;
      }
      setAccCode(''); setAccFingerprint(''); setAccPeerName(''); setBundleSourceHost(null);
      localStateRef.current = null;
      setLocalState(null);
      await clearFederationPairingState(federationPairingKv);
      setBannerOk(t('federation.joinSuccess', { name: checked.peerName }));
      await loadAll(true);
    } finally {
      setAccBusy(false);
    }
  };

  const handleStatusChange = async (peer: FederationPeer, status: FederationPeerStatus) => {
    if (rowBusyId || !networkId) return;
    setBannerErr(null);
    setBannerOk(null);
    setRowBusyId(peer.peer_id);
    try {
      const res = await updateFederationPeerStatus(cfg, networkId, peer.peer_id, status);
      if (!res.ok) {
        setBannerErr(errorTextForCode(t, res.code, res.message));
        return;
      }
      setConfirmState(null);
      await loadAll(true);
    } finally {
      setRowBusyId(null);
    }
  };

  const handleDeletePeer = async (peer: FederationPeer) => {
    if (rowBusyId || !networkId) return;
    setBannerErr(null);
    setBannerOk(null);
    setRowBusyId(peer.peer_id);
    try {
      const res = await deleteFederationPeer(cfg, networkId, peer.peer_id);
      if (!res.ok) {
        setBannerErr(errorTextForCode(t, res.code, res.message));
        return;
      }
      setConfirmState(null);
      await loadAll(true);
    } finally {
      setRowBusyId(null);
    }
  };

  const openWhitelistEditor = async (peer: FederationPeer) => {
    setBannerErr(null);
    setBannerOk(null);
    setConfirmState(null);
    const sets = peerRouteSets(peer);
    setExposedSet(new Set(sets.exposedAliases));
    setAllowedSet(new Set(sets.allowedSenders));
    setEditingPeer(peer);
    setNodesLoading(true);
    const savedAll = [...sets.exposedAliases, ...sets.allowedSenders];
    try {
      const res = await fetchHubNodes({ ...cfg, networkId }, { light: true });
      setCandidateNodes(filterWhitelistCandidateNodes(res.nodes ?? [], savedAll));
    } catch {
      setCandidateNodes(filterWhitelistCandidateNodes([], savedAll));
    } finally {
      setNodesLoading(false);
    }
  };

  const toggleAlias = (setter: React.Dispatch<React.SetStateAction<Set<string>>>, alias: string) => {
    setter(prev => {
      const next = new Set(prev);
      if (next.has(alias)) next.delete(alias);
      else next.add(alias);
      return next;
    });
  };

  const handleSaveWhitelist = async () => {
    if (!editingPeer || !networkId || savingRoutes) return;
    setBannerErr(null);
    setSavingRoutes(true);
    try {
      const res = await saveFederationPeerRoutes(cfg, networkId, editingPeer.peer_id, {
        exposedAliases: Array.from(exposedSet),
        allowedSenders: Array.from(allowedSet),
      });
      if (!res.ok) {
        setBannerErr(errorTextForCode(t, res.code, res.message));
        return;
      }
      const peerName = editingPeer.peer_name;
      setEditingPeer(null);
      setBannerOk(t('federation.whitelistSaved', { name: peerName }));
      await loadAll(true);
    } finally {
      setSavingRoutes(false);
    }
  };

  const modalTitle = editingPeer
    ? t('federation.whitelistTitle', { name: editingPeer.peer_name })
    : t('federation.title');

  const footer = editingPeer ? (
    <View style={styles.footerRow}>
      <Pressable
        testID="federation-whitelist-back"
        accessibilityRole="button"
        disabled={savingRoutes}
        onPress={() => { setEditingPeer(null); setBannerErr(null); }}
        style={({ pressed }) => [styles.footerSecondary, (pressed || savingRoutes) && styles.pressed]}
      >
        <Text style={styles.secondaryBtnText}>{t('federation.back')}</Text>
      </Pressable>
      <Pressable
        testID="federation-whitelist-save"
        accessibilityRole="button"
        disabled={savingRoutes}
        onPress={() => { void handleSaveWhitelist(); }}
        style={({ pressed }) => [styles.footerPrimary, (pressed || savingRoutes) && styles.pressed]}
      >
        {savingRoutes
          ? <ActivityIndicator size="small" color={colors.onSolid} />
          : <Ionicons name="checkmark-outline" size={16} color={colors.onSolid} />}
        <Text style={styles.primaryBtnText}>
          {t(savingRoutes ? 'federation.savingWhitelist' : 'federation.saveWhitelist')}
        </Text>
      </Pressable>
    </View>
  ) : (
    <View style={styles.footerRow}>
      {!disabled && !loading ? (
        <Pressable
          testID="federation-refresh-btn"
          accessibilityRole="button"
          disabled={refreshing}
          onPress={() => { void loadAll(true); }}
          style={({ pressed }) => [styles.footerSecondary, (pressed || refreshing) && styles.pressed]}
        >
          {refreshing
            ? <ActivityIndicator size="small" color={colors.textSecondary} />
            : <Ionicons name="refresh-outline" size={16} color={colors.textSecondary} />}
          <Text style={styles.secondaryBtnText}>{t('federation.refresh')}</Text>
        </Pressable>
      ) : null}
      <Pressable
        testID="federation-close-btn"
        accessibilityRole="button"
        onPress={onClose}
        style={({ pressed }) => [styles.footerPrimary, pressed && styles.pressed]}
      >
        <Text style={styles.primaryBtnText}>{t('federation.close')}</Text>
      </Pressable>
    </View>
  );

  const crossHubPendingInvite = findCrossHubPendingInvite(localState, selfInfo?.hub_id, nowMs);
  const crossHubCopiedFp = findCrossHubCopiedFingerprint(localState, selfInfo?.hub_id, nowMs);
  const savedRemoteHubs = filterSavedRemoteHubs(savedProfiles, cfg.serverUrl);
  const inviteBundle = inviteOut && selfInfo
    ? encodeFederationPairBundle({
        code: inviteOut.code,
        fingerprint: selfInfo.fingerprint,
        hubUrl: cfg.serverUrl,
        expiresAt: inviteOut.expires_at,
      })
    : null;
  const inviteRemainingMin = inviteOut
    ? Math.max(1, Math.ceil((normalizeExpiresAtMs(inviteOut.expires_at, nowMs) - nowMs) / 60_000))
    : 0;

  return (
    <DialogFrame
      title={modalTitle}
      closeLabel={t('federation.close')}
      onClose={onClose}
      maxWidth={680}
      cardPadding={isNarrow ? spacing.md : undefined}
      testID="hub-federation-modal"
      footer={footer}
    >
      <View style={styles.body}>
        {bannerErr ? (
          <View style={styles.errBox} testID="federation-error-banner">
            <Ionicons name="alert-circle-outline" size={16} color={colors.failed} />
            <Text style={styles.errText}>{bannerErr}</Text>
          </View>
        ) : null}

        {bannerOk ? (
          <View style={styles.okBox} testID="federation-ok-banner">
            <Ionicons name="checkmark-circle-outline" size={16} color={colors.running} />
            <Text style={styles.okText}>{bannerOk}</Text>
          </View>
        ) : null}

        {loading ? (
          <View style={styles.loadingRow} testID="federation-loading">
            <ActivityIndicator size="small" color={colors.accent} />
            <Text style={styles.hint}>{t('federation.loading')}</Text>
          </View>
        ) : disabled ? (
          <View style={styles.card} testID="federation-disabled-card">
            <View style={styles.warnHeader}>
              <Ionicons name="information-circle-outline" size={18} color={colors.blocked} />
              <Text style={styles.sectionTitle}>{t('federation.disabledTitle')}</Text>
            </View>
            <Text style={styles.hint}>{t('federation.disabledBody')}</Text>
            <Pressable
              testID="federation-retry-btn"
              accessibilityRole="button"
              onPress={() => { void loadAll(false); }}
              style={({ pressed }) => [styles.secondaryBtn, pressed && styles.pressed]}
            >
              <Ionicons name="refresh-outline" size={16} color={colors.text} />
              <Text style={styles.secondaryBtnText}>{t('federation.retry')}</Text>
            </Pressable>
          </View>
        ) : editingPeer ? (
          <View style={styles.body} testID="federation-whitelist-editor">
            <View style={styles.warnBox}>
              <Ionicons name="shield-checkmark-outline" size={16} color={colors.blocked} />
              <Text style={styles.warnText}>{t('federation.zeroExposureNote')}</Text>
            </View>

            {nodesLoading ? (
              <View style={styles.loadingRow}>
                <ActivityIndicator size="small" color={colors.accent} />
                <Text style={styles.hint}>{t('federation.nodesLoading')}</Text>
              </View>
            ) : candidateNodes.length === 0 ? (
              <View style={styles.card}>
                <Text style={styles.hint}>{t('federation.nodesEmpty')}</Text>
              </View>
            ) : (
              <>
                <View style={styles.card} testID="federation-inbound-list">
                  <View style={styles.sectionHeader}>
                    <Text style={styles.sectionTitle}>{t('federation.inboundHeading')}</Text>
                    <Text style={styles.countChip}>{t('federation.inboundCount', { count: exposedSet.size })}</Text>
                  </View>
                  {candidateNodes.map(node => {
                    const checked = exposedSet.has(node.alias);
                    return (
                      <Pressable
                        key={`in-${node.alias}`}
                        testID={`federation-inbound-${node.alias}`}
                        accessibilityRole="checkbox"
                        {...a11yChecked(checked)}
                        onPress={() => toggleAlias(setExposedSet, node.alias)}
                        style={({ pressed }) => [styles.checkRow, pressed && styles.pressed]}
                      >
                        <Ionicons
                          name={checked ? 'checkbox' : 'square-outline'}
                          size={20}
                          color={checked ? colors.accent : colors.textSecondary}
                        />
                        <Text style={styles.checkLabel} numberOfLines={1}>{node.alias}</Text>
                      </Pressable>
                    );
                  })}
                </View>

                <View style={styles.card} testID="federation-outbound-list">
                  <View style={styles.sectionHeader}>
                    <Text style={styles.sectionTitle}>{t('federation.outboundHeading')}</Text>
                    <Text style={styles.countChip}>{t('federation.outboundCount', { count: allowedSet.size })}</Text>
                  </View>
                  {candidateNodes.map(node => {
                    const checked = allowedSet.has(node.alias);
                    return (
                      <Pressable
                        key={`out-${node.alias}`}
                        testID={`federation-outbound-${node.alias}`}
                        accessibilityRole="checkbox"
                        {...a11yChecked(checked)}
                        onPress={() => toggleAlias(setAllowedSet, node.alias)}
                        style={({ pressed }) => [styles.checkRow, pressed && styles.pressed]}
                      >
                        <Ionicons
                          name={checked ? 'checkbox' : 'square-outline'}
                          size={20}
                          color={checked ? colors.accent : colors.textSecondary}
                        />
                        <Text style={styles.checkLabel} numberOfLines={1}>{node.alias}</Text>
                      </Pressable>
                    );
                  })}
                </View>
              </>
            )}
          </View>
        ) : (
          <>
            {/* Section 1: Compact collapsible This Hub Identity bar */}
            {selfInfo ? (
              <View style={styles.selfCompactCard} testID="federation-self-card">
                <View style={styles.selfCompactRow}>
                  <Text style={styles.selfCompactText} numberOfLines={1}>
                    {t('federation.selfCompactFingerprint', { fp: shortFingerprint(selfInfo.fingerprint) })}
                  </Text>
                  <View style={styles.selfCompactActions}>
                    <Pressable
                      testID="federation-copy-fingerprint"
                      accessibilityRole="button"
                      onPress={() => { void handleCopySelfFingerprint(); }}
                      style={({ pressed }) => [styles.copyPill, pressed && styles.pressed]}
                    >
                      <Ionicons
                        name={copiedKey === 'fp' ? 'checkmark-outline' : 'copy-outline'}
                        size={13}
                        color={colors.accent}
                      />
                      <Text style={styles.copyPillText}>
                        {t(copiedKey === 'fp' ? 'federation.copied' : 'federation.copyFingerprint')}
                      </Text>
                    </Pressable>
                    <Pressable
                      testID="federation-self-toggle"
                      accessibilityRole="button"
                      accessibilityState={{ expanded: selfExpanded }}
                      onPress={() => setSelfExpanded(prev => !prev)}
                      style={({ pressed }) => [styles.togglePill, pressed && styles.pressed]}
                    >
                      <Text style={styles.togglePillText}>
                        {t(selfExpanded ? 'federation.collapse' : 'federation.expand')}
                      </Text>
                      <Ionicons
                        name={selfExpanded ? 'chevron-up' : 'chevron-down'}
                        size={13}
                        color={colors.textSecondary}
                      />
                    </Pressable>
                  </View>
                </View>

                {selfExpanded ? (
                  <View style={styles.selfExpandedBody} testID="federation-self-details">
                    <Text style={styles.hint}>{t('federation.selfHint')}</Text>
                    <View style={styles.kvBlock}>
                      <View style={styles.kvHeader}>
                        <Text style={styles.kvLabel}>{t('federation.hubIdLabel')}</Text>
                        <Pressable
                          testID="federation-copy-hub-id"
                          accessibilityRole="button"
                          onPress={() => { void flashCopied('hub_id', selfInfo.hub_id); }}
                          style={({ pressed }) => [styles.copyPill, pressed && styles.pressed]}
                        >
                          <Ionicons
                            name={copiedKey === 'hub_id' ? 'checkmark-outline' : 'copy-outline'}
                            size={13}
                            color={colors.accent}
                          />
                          <Text style={styles.copyPillText}>
                            {t(copiedKey === 'hub_id' ? 'federation.copied' : 'federation.copyHubId')}
                          </Text>
                        </Pressable>
                      </View>
                      <Text style={styles.monoBox} selectable>{selfInfo.hub_id}</Text>
                    </View>
                    <View style={styles.kvBlock}>
                      <Text style={styles.kvLabel}>{t('federation.fingerprintLabel')}</Text>
                      <Text style={styles.monoBox} selectable>{selfInfo.fingerprint}</Text>
                    </View>
                  </View>
                ) : null}
              </View>
            ) : null}

            {/* Section 2: 30-Second Pairing Wizard */}
            <View style={styles.card} testID="federation-wizard-card">
              <Text style={styles.sectionTitle}>{t('federation.wizardHeading')}</Text>
              <View style={styles.tabRow}>
                {(['invite', 'accept'] as const).map(tab => {
                  const active = wizardTab === tab;
                  return (
                    <Pressable
                      key={tab}
                      testID={`federation-tab-${tab}`}
                      accessibilityRole="tab"
                      accessibilityState={{ selected: active }}
                      onPress={() => { setWizardTab(tab); setBannerErr(null); setInvError(null); setAccError(null); setLookupErr(null); }}
                      style={({ pressed }) => [
                        styles.tabChip,
                        active && styles.tabChipOn,
                        pressed && styles.pressed,
                      ]}
                    >
                      <Text style={[styles.tabChipText, active && styles.tabChipTextOn]}>
                        {t(tab === 'invite' ? 'federation.tabInvite' : 'federation.tabAccept')}
                      </Text>
                    </Pressable>
                  );
                })}
              </View>

              {wizardTab === 'invite' ? (
                <View style={styles.formStack} testID="federation-invite-form">
                  <Text style={styles.hint}>{t('federation.inviteDesc')}</Text>

                  {crossHubCopiedFp ? (
                    <QuickFillBanner
                      testID="federation-copied-fp-bar"
                      text={t('federation.copiedFpDetected', {
                        host: crossHubCopiedFp.sourceHost,
                        fp: shortFingerprint(crossHubCopiedFp.fingerprint),
                        minutes: crossHubCopiedFp.remainingMinutes,
                      })}
                      fillTestID="federation-fill-copied-fp"
                      dismissTestID="federation-dismiss-copied-fp"
                      fillLabel={t('federation.oneTapFill')}
                      dismissLabel={t('federation.clearPending')}
                      onFill={() => {
                        setBannerErr(null);
                        setInvFingerprint(crossHubCopiedFp.fingerprint);
                        if (crossHubCopiedFp.suggestedAlias) setInvPeerName(prev => (prev.trim() ? prev : crossHubCopiedFp.suggestedAlias));
                      }}
                      onDismiss={() => { void persistLocalState({ copiedFingerprint: null }); }}
                    />
                  ) : null}

                  <View style={styles.lookupBox} testID="federation-remote-lookup">
                    <Text style={styles.fieldLabel}>{t('federation.lookupHeading')}</Text>
                    {savedRemoteHubs.length > 0 ? (
                      <View style={styles.field}>
                        <Text style={styles.hint}>{t('federation.savedHubsLabel')}</Text>
                        <View style={styles.actionRow}>
                          {savedRemoteHubs.map(item => {
                            const chipBusy = lookupBusy && lookupChipId === item.profileId;
                            const chipSelected = selectedSavedHubId === item.profileId;
                            return (
                              <Pressable
                                key={item.profileId}
                                testID={`federation-saved-hub-${item.profileId}`}
                                accessibilityRole="button"
                                accessibilityState={{ selected: chipSelected }}
                                hitSlop={6}
                                disabled={lookupBusy}
                                onPress={() => {
                                  Keyboard.dismiss();
                                  setSelectedSavedHubId(item.profileId);
                                  setRemoteDomainInput(item.host);
                                  void handleFetchRemoteFingerprint(item.baseUrl, item.profileId, item.displayName);
                                }}
                                style={({ pressed }) => [
                                  styles.savedHubChip,
                                  chipSelected && styles.savedHubChipSelected,
                                  (pressed || lookupBusy) && styles.pressed,
                                ]}
                              >
                                {chipBusy
                                  ? <ActivityIndicator size="small" color={chipSelected ? colors.onSolid : colors.accent} />
                                  : <Ionicons name="globe-outline" size={14} color={chipSelected ? colors.onSolid : colors.accent} />}
                                <Text
                                  style={[styles.savedHubChipText, chipSelected && styles.savedHubChipTextSelected]}
                                  numberOfLines={1}
                                >
                                  {item.displayName || item.maskedHost}
                                </Text>
                              </Pressable>
                            );
                          })}
                        </View>
                      </View>
                    ) : null}
                    <View style={styles.lookupRow}>
                      <TextInput
                        testID="federation-remote-domain-input"
                        value={remoteDomainInput}
                        onChangeText={v => {
                          setRemoteDomainInput(v);
                          setLookupErr(null);
                          if (selectedSavedHubId) {
                            const sel = savedRemoteHubs.find(h => h.profileId === selectedSavedHubId);
                            if (!sel || sel.host !== v.trim()) setSelectedSavedHubId(null);
                          }
                        }}
                        placeholder={t('federation.remoteDomainPlaceholder')}
                        placeholderTextColor={colors.textMuted}
                        autoCapitalize="none"
                        autoCorrect={false}
                        style={[styles.input, styles.grow]}
                      />
                      <Pressable
                        testID="federation-fetch-fp-btn"
                        accessibilityRole="button"
                        hitSlop={6}
                        disabled={lookupBusy}
                        onPress={() => {
                          const sel = selectedSavedHubId
                            ? savedRemoteHubs.find(h => h.profileId === selectedSavedHubId && h.host === remoteDomainInput.trim())
                            : undefined;
                          void handleFetchRemoteFingerprint(sel ? sel.baseUrl : remoteDomainInput, undefined, sel?.displayName);
                        }}
                        style={({ pressed }) => [styles.lookupBtn, (pressed || lookupBusy) && styles.pressed]}
                      >
                        {lookupBusy && !lookupChipId
                          ? <ActivityIndicator size="small" color={colors.accent} />
                          : <Ionicons name="cloud-download-outline" size={15} color={colors.accent} />}
                        <Text style={styles.actionBtnAccentText}>
                          {t(lookupBusy && !lookupChipId ? 'federation.fetchingFingerprint' : 'federation.fetchFingerprintAction')}
                        </Text>
                      </Pressable>
                    </View>
                    {lookupBusy && lookupLoadingTarget ? (
                      <View style={styles.lookupLoadingRow} testID="federation-lookup-loading">
                        <ActivityIndicator size="small" color={colors.accent} />
                        <Text style={styles.hint}>
                          {t('federation.lookupFetchingTarget', { target: lookupLoadingTarget })}
                        </Text>
                      </View>
                    ) : null}
                    {lookupErr ? (
                      <View style={styles.errBox} testID="federation-lookup-error">
                        <Ionicons name="alert-circle-outline" size={16} color={colors.failed} />
                        <Text style={styles.errText}>{lookupErr}</Text>
                      </View>
                    ) : null}
                    {lookupVerified && normalizeFingerprint(invFingerprint) === lookupVerified.fingerprint ? (
                      <View style={styles.okBox} testID="federation-lookup-verified">
                        <Ionicons name="shield-checkmark-outline" size={16} color={colors.running} />
                        <Text style={styles.okText}>
                          {t('federation.lookupVerifiedHint', {
                            host: lookupVerified.hostLabel,
                            hubId: lookupVerified.hubId,
                          })}
                        </Text>
                      </View>
                    ) : null}
                  </View>

                  <View style={styles.field}>
                    <Text style={styles.fieldLabel}>{t('federation.remoteFingerprintLabel')}</Text>
                    <TextInput
                      testID="federation-invite-fp-input"
                      value={invFingerprint}
                      onChangeText={v => { setInvFingerprint(v); setInvError(null); }}
                      placeholder={t('federation.remoteFingerprintPlaceholder')}
                      placeholderTextColor={colors.textMuted}
                      autoCapitalize="none"
                      autoCorrect={false}
                      style={[styles.input, styles.monoInput]}
                    />
                    {invError?.field === 'fingerprint' ? (
                      <Text style={styles.fieldErrText} testID="federation-invite-field-error">{invError.message}</Text>
                    ) : null}
                  </View>

                  <View style={styles.field}>
                    <Text style={styles.fieldLabel}>{t('federation.optionalAliasLabel')}</Text>
                    <TextInput
                      testID="federation-invite-alias-input"
                      value={invPeerName}
                      onChangeText={v => { setInvPeerName(v); setInvError(null); }}
                      placeholder={t('federation.aliasPlaceholder')}
                      placeholderTextColor={colors.textMuted}
                      autoCapitalize="none"
                      autoCorrect={false}
                      style={styles.input}
                    />
                    <Text style={styles.hint}>{t('federation.aliasFormatHint')}</Text>
                    {invError?.field === 'peerName' ? (
                      <Text style={styles.fieldErrText} testID="federation-invite-field-error">{invError.message}</Text>
                    ) : null}
                  </View>

                  {isFormLevelFederationError(invError) && invError ? (
                    <View style={styles.errBox} testID="federation-invite-error">
                      <Ionicons name="alert-circle-outline" size={16} color={colors.failed} />
                      <Text style={styles.errText}>{invError.message}</Text>
                    </View>
                  ) : null}

                  <Pressable
                    testID="federation-generate-code-btn"
                    accessibilityRole="button"
                    disabled={invBusy}
                    onPress={() => { void handleGenerateInvite(); }}
                    style={({ pressed }) => [styles.primaryBtn, (pressed || invBusy) && styles.pressed]}
                  >
                    {invBusy
                      ? <ActivityIndicator size="small" color={colors.onSolid} />
                      : <Ionicons name="key-outline" size={16} color={colors.onSolid} />}
                    <Text style={styles.primaryBtnText}>
                      {t(invBusy ? 'federation.generating' : 'federation.generateCodeAction')}
                    </Text>
                  </Pressable>

                  {inviteOut ? (
                    <View style={styles.infoBox} testID="federation-invite-result">
                      <View style={styles.kvHeader}>
                        <Text style={styles.infoTitle}>{t('federation.inviteReadyTitle')}</Text>
                        <Text style={styles.countChip}>
                          {t('federation.inviteRemaining', { minutes: inviteRemainingMin })}
                        </Text>
                      </View>
                      <Pressable
                        testID="federation-copy-bundle"
                        accessibilityRole="button"
                        onPress={() => { void flashCopied('bundle', inviteBundle ?? inviteOut.code); }}
                        style={({ pressed }) => [styles.primaryBtn, pressed && styles.pressed]}
                      >
                        <Ionicons
                          name={copiedKey === 'bundle' ? 'checkmark-outline' : 'copy-outline'}
                          size={16}
                          color={colors.onSolid}
                        />
                        <Text style={styles.primaryBtnText}>
                          {t(copiedKey === 'bundle' ? 'federation.copied' : 'federation.copyBundle')}
                        </Text>
                      </Pressable>
                      <View style={styles.actionRow}>
                        <Pressable
                          testID="federation-copy-code"
                          accessibilityRole="button"
                          onPress={() => { void flashCopied('code', inviteOut.code); }}
                          style={({ pressed }) => [styles.actionBtn, pressed && styles.pressed]}
                        >
                          <Ionicons
                            name={copiedKey === 'code' ? 'checkmark-outline' : 'copy-outline'}
                            size={13}
                            color={colors.textSecondary}
                          />
                          <Text style={styles.actionBtnText}>
                            {t(copiedKey === 'code' ? 'federation.copied' : 'federation.copyCodeOnly')}
                          </Text>
                        </Pressable>
                        <Pressable
                          testID="federation-clear-invite"
                          accessibilityRole="button"
                          onPress={() => {
                            setInviteOut(null);
                            void persistLocalState({ pendingInvite: null });
                          }}
                          style={({ pressed }) => [styles.actionBtn, pressed && styles.pressed]}
                        >
                          <Text style={styles.actionBtnText}>{t('federation.clearPending')}</Text>
                        </Pressable>
                      </View>
                      <Text style={styles.monoBox} selectable numberOfLines={2}>{inviteOut.code}</Text>
                      {inviteOut.expires_at > 0 ? (
                        <Text style={styles.hint}>
                          {t('federation.inviteExpires', {
                            time: formatTime(new Date(inviteOut.expires_at * 1000).toISOString()) || '',
                          })}
                        </Text>
                      ) : null}
                      <Text style={styles.hint}>{t('federation.inviteBundleTip')}</Text>
                    </View>
                  ) : null}
                </View>
              ) : (
                <View style={styles.formStack} testID="federation-accept-form">
                  <Text style={styles.hint}>{t('federation.acceptDesc')}</Text>

                  {crossHubPendingInvite ? (
                    <QuickFillBanner
                      testID="federation-pending-invite-banner"
                      text={t('federation.pendingInviteDetected', {
                        host: crossHubPendingInvite.sourceHost,
                        minutes: crossHubPendingInvite.remainingMinutes,
                      })}
                      subtext={t('federation.peerFingerprintShort', { fp: shortFingerprint(crossHubPendingInvite.sourceFingerprint) })}
                      fillTestID="federation-fill-pending-invite"
                      dismissTestID="federation-dismiss-pending-invite"
                      fillLabel={t('federation.oneTapFill')}
                      dismissLabel={t('federation.clearPending')}
                      onFill={() => {
                        setBannerErr(null);
                        setAccCode(crossHubPendingInvite.code);
                        setAccFingerprint(crossHubPendingInvite.sourceFingerprint);
                        if (crossHubPendingInvite.suggestedAlias) setAccPeerName(prev => (prev.trim() ? prev : crossHubPendingInvite.suggestedAlias));
                        setBundleSourceHost(crossHubPendingInvite.sourceHost);
                      }}
                      onDismiss={() => { void persistLocalState({ pendingInvite: null }); }}
                    />
                  ) : null}

                  <View style={styles.field}>
                    <Text style={styles.fieldLabel}>{t('federation.codeOrBundleLabel')}</Text>
                    <TextInput
                      testID="federation-accept-code-input"
                      value={accCode}
                      onChangeText={handleAcceptCodeInput}
                      placeholder={t('federation.codeOrBundlePlaceholder')}
                      placeholderTextColor={colors.textMuted}
                      autoCapitalize="none"
                      autoCorrect={false}
                      style={[styles.input, styles.monoInput]}
                    />
                    {accError?.field === 'code' ? (
                      <Text style={styles.fieldErrText} testID="federation-accept-field-error">{accError.message}</Text>
                    ) : null}
                  </View>

                  {bundleSourceHost && isValidFingerprint(accFingerprint) ? (
                    <View style={styles.okBox} testID="federation-bundle-parsed-hint">
                      <Ionicons name="shield-checkmark-outline" size={16} color={colors.running} />
                      <Text style={styles.okText}>
                        {t('federation.bundleParsedHint', {
                          host: bundleSourceHost,
                          fp: shortFingerprint(accFingerprint),
                        })}
                      </Text>
                    </View>
                  ) : null}

                  <View style={styles.field}>
                    <Text style={styles.fieldLabel}>{t('federation.remoteFingerprintLabel')}</Text>
                    <TextInput
                      testID="federation-accept-fp-input"
                      value={accFingerprint}
                      onChangeText={v => { setAccFingerprint(v); setAccError(null); }}
                      placeholder={t('federation.remoteFingerprintPlaceholder')}
                      placeholderTextColor={colors.textMuted}
                      autoCapitalize="none"
                      autoCorrect={false}
                      style={[styles.input, styles.monoInput]}
                    />
                    {accError?.field === 'fingerprint' ? (
                      <Text style={styles.fieldErrText} testID="federation-accept-field-error">{accError.message}</Text>
                    ) : null}
                  </View>

                  <View style={styles.field}>
                    <Text style={styles.fieldLabel}>{t('federation.aliasLabel')}</Text>
                    <TextInput
                      testID="federation-accept-alias-input"
                      value={accPeerName}
                      onChangeText={v => { setAccPeerName(v); setAccError(null); }}
                      placeholder={t('federation.aliasPlaceholder')}
                      placeholderTextColor={colors.textMuted}
                      autoCapitalize="none"
                      autoCorrect={false}
                      style={styles.input}
                    />
                    <Text style={styles.hint}>{t('federation.aliasFormatHint')}</Text>
                    {accError?.field === 'peerName' ? (
                      <Text style={styles.fieldErrText} testID="federation-accept-field-error">{accError.message}</Text>
                    ) : null}
                  </View>

                  {isFormLevelFederationError(accError) && accError ? (
                    <View style={styles.errBox} testID="federation-accept-error">
                      <Ionicons name="alert-circle-outline" size={16} color={colors.failed} />
                      <Text style={styles.errText}>{accError.message}</Text>
                    </View>
                  ) : null}

                  <Pressable
                    testID="federation-join-btn"
                    accessibilityRole="button"
                    disabled={accBusy}
                    onPress={() => { void handleAcceptInvite(); }}
                    style={({ pressed }) => [styles.primaryBtn, (pressed || accBusy) && styles.pressed]}
                  >
                    {accBusy
                      ? <ActivityIndicator size="small" color={colors.onSolid} />
                      : <Ionicons name="link-outline" size={16} color={colors.onSolid} />}
                    <Text style={styles.primaryBtnText}>
                      {t(accBusy ? 'federation.joining' : 'federation.joinAction')}
                    </Text>
                  </Pressable>
                </View>
              )}
            </View>

            {/* Section 3: Paired Hubs List */}
            <View style={styles.card} testID="federation-peers-card">
              <Text style={styles.sectionTitle}>
                {t('federation.peersHeading', { count: peers.length })}
              </Text>

              {peers.length === 0 ? (
                <Text style={styles.hint} testID="federation-peers-empty">
                  {t('federation.peersEmpty')}
                </Text>
              ) : (
                <View style={styles.peerList}>
                  {peers.map(peer => {
                    const palette = statusPalette(peer.status);
                    const routes = peerRouteSets(peer);
                    const busy = rowBusyId === peer.peer_id;
                    const confirming = confirmState?.peerId === peer.peer_id ? confirmState.action : null;

                    return (
                      <View
                        key={peer.peer_id}
                        testID={`federation-peer-${peer.peer_name}`}
                        style={styles.peerRow}
                      >
                        <View style={styles.peerHeader}>
                          <Text style={styles.peerName} numberOfLines={1}>{peer.peer_name}</Text>
                          <View style={[styles.statusPill, { backgroundColor: palette.bg }]}>
                            <Text style={[styles.statusPillText, { color: palette.fg }]}>
                              {t(`federation.status.${peer.status}`)}
                            </Text>
                          </View>
                        </View>

                        <Text style={styles.monoSmall} numberOfLines={1}>
                          {t('federation.peerFingerprintShort', { fp: shortFingerprint(peer.fingerprint) })}
                        </Text>
                        {peer.base_url ? (
                          <Text style={styles.hint} numberOfLines={1}>{peer.base_url}</Text>
                        ) : null}
                        <Text style={styles.hint}>
                          {t('federation.peerRoutesSummary', {
                            exposed: routes.exposedAliases.length,
                            outbound: routes.allowedSenders.length,
                          })}
                        </Text>

                        <View style={styles.actionRow}>
                          {peer.status === 'active' ? (
                            <Pressable
                              testID={`federation-peer-whitelist-${peer.peer_name}`}
                              accessibilityRole="button"
                              disabled={busy}
                              onPress={() => { void openWhitelistEditor(peer); }}
                              style={({ pressed }) => [styles.actionBtnAccent, (pressed || busy) && styles.pressed]}
                            >
                              <Ionicons name="options-outline" size={14} color={colors.accent} />
                              <Text style={styles.actionBtnAccentText}>{t('federation.actionWhitelist')}</Text>
                            </Pressable>
                          ) : null}

                          {peer.status === 'active' ? (
                            <Pressable
                              testID={`federation-peer-pause-${peer.peer_name}`}
                              accessibilityRole="button"
                              disabled={busy}
                              onPress={() => { void handleStatusChange(peer, 'suspended'); }}
                              style={({ pressed }) => [styles.actionBtn, (pressed || busy) && styles.pressed]}
                            >
                              <Text style={styles.actionBtnText}>{t('federation.actionPause')}</Text>
                            </Pressable>
                          ) : null}

                          {peer.status === 'suspended' ? (
                            <Pressable
                              testID={`federation-peer-resume-${peer.peer_name}`}
                              accessibilityRole="button"
                              disabled={busy}
                              onPress={() => { void handleStatusChange(peer, 'active'); }}
                              style={({ pressed }) => [styles.actionBtnAccent, (pressed || busy) && styles.pressed]}
                            >
                              <Text style={styles.actionBtnAccentText}>{t('federation.actionResume')}</Text>
                            </Pressable>
                          ) : null}

                          {peer.status !== 'revoked' ? (
                            <Pressable
                              testID={`federation-peer-revoke-${peer.peer_name}`}
                              accessibilityRole="button"
                              disabled={busy}
                              onPress={() => setConfirmState({ peerId: peer.peer_id, action: 'revoke' })}
                              style={({ pressed }) => [styles.actionBtnDanger, (pressed || busy) && styles.pressed]}
                            >
                              <Text style={styles.actionBtnDangerText}>{t('federation.actionRevoke')}</Text>
                            </Pressable>
                          ) : null}

                          <Pressable
                            testID={`federation-peer-delete-${peer.peer_name}`}
                            accessibilityRole="button"
                            disabled={busy}
                            onPress={() => setConfirmState({ peerId: peer.peer_id, action: 'delete' })}
                            style={({ pressed }) => [styles.actionBtn, (pressed || busy) && styles.pressed]}
                          >
                            <Text style={styles.actionBtnText}>{t('federation.actionDelete')}</Text>
                          </Pressable>
                        </View>

                        {confirming ? (
                          <View style={styles.confirmBox} testID={`federation-peer-confirm-${peer.peer_name}`}>
                            <Text style={styles.errText}>
                              {t(
                                confirming === 'revoke'
                                  ? 'federation.revokeConfirmText'
                                  : 'federation.deleteConfirmText',
                                { name: peer.peer_name },
                              )}
                            </Text>
                            <View style={styles.actionRow}>
                              <Pressable
                                testID={`federation-peer-confirm-cancel-${peer.peer_name}`}
                                accessibilityRole="button"
                                disabled={busy}
                                onPress={() => setConfirmState(null)}
                                style={({ pressed }) => [styles.actionBtn, pressed && styles.pressed]}
                              >
                                <Text style={styles.actionBtnText}>{t('federation.cancel')}</Text>
                              </Pressable>
                              <Pressable
                                testID={`federation-peer-confirm-ok-${peer.peer_name}`}
                                accessibilityRole="button"
                                disabled={busy}
                                onPress={() => {
                                  if (confirming === 'revoke') void handleStatusChange(peer, 'revoked');
                                  else void handleDeletePeer(peer);
                                }}
                                style={({ pressed }) => [styles.confirmDangerBtn, (pressed || busy) && styles.pressed]}
                              >
                                {busy ? (
                                  <ActivityIndicator size="small" color={colors.onSolid} />
                                ) : (
                                  <Text style={styles.confirmDangerText}>
                                    {t(confirming === 'revoke'
                                      ? 'federation.revokeConfirmBtn'
                                      : 'federation.deleteConfirmBtn')}
                                  </Text>
                                )}
                              </Pressable>
                            </View>
                          </View>
                        ) : null}
                      </View>
                    );
                  })}
                </View>
              )}
            </View>
          </>
        )}
      </View>
    </DialogFrame>
  );
}

const makeStyles = () => StyleSheet.create({
  body: { gap: spacing.md, paddingBottom: spacing.xs },
  grow: { flex: 1, minWidth: 0 },
  selfCompactCard: {
    gap: spacing.sm,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.sm,
    borderRadius: radius.surface,
    backgroundColor: colors.subtleFill,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: colors.border,
  },
  selfCompactRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: spacing.xs,
    flexWrap: 'wrap',
  },
  selfCompactText: {
    flex: 1,
    minWidth: 140,
    color: colors.text,
    fontSize: typeScale.caption,
    fontWeight: weight.strong,
    fontVariant: ['tabular-nums'],
  },
  selfCompactActions: { flexDirection: 'row', alignItems: 'center', gap: spacing.xs },
  togglePill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 2,
    paddingHorizontal: spacing.xs + 2,
    paddingVertical: 4,
    borderRadius: radius.pill,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: colors.border,
    backgroundColor: colors.card,
  },
  togglePillText: { color: colors.textSecondary, fontSize: typeScale.caption, fontWeight: weight.medium },
  selfExpandedBody: {
    gap: spacing.sm,
    paddingTop: spacing.xs,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: colors.border,
  },
  quickFillBanner: {
    gap: 6,
    padding: spacing.sm,
    borderRadius: radius.control,
    backgroundColor: colors.tonalBg,
    borderWidth: 1,
    borderColor: mixHex(colors.border, colors.accent, 0.45),
  },
  quickFillText: { color: colors.text, fontSize: typeScale.caption, fontWeight: weight.strong, lineHeight: 18 },
  lookupBox: {
    gap: spacing.xs,
    padding: spacing.sm,
    borderRadius: radius.control,
    backgroundColor: colors.card,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: colors.border,
  },
  lookupRow: { flexDirection: 'row', alignItems: 'center', gap: spacing.xs },
  lookupLoadingRow: { flexDirection: 'row', alignItems: 'center', gap: spacing.xs, paddingTop: 2 },
  savedHubChip: {
    minHeight: 40,
    paddingHorizontal: spacing.sm + 2,
    borderRadius: radius.control,
    borderWidth: 1,
    borderColor: colors.accent,
    backgroundColor: colors.tonalBg,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
  },
  savedHubChipSelected: { backgroundColor: colors.accent, borderColor: colors.accent },
  savedHubChipText: { color: colors.accent, fontSize: typeScale.caption, fontWeight: weight.strong },
  savedHubChipTextSelected: { color: colors.onSolid },
  lookupBtn: {
    minHeight: 42,
    paddingHorizontal: spacing.sm,
    borderRadius: radius.control,
    borderWidth: 1,
    borderColor: colors.accent,
    backgroundColor: colors.tonalBg,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
  },
  pressed: { opacity: 0.65 },
  navBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    minHeight: 38,
    paddingHorizontal: spacing.sm,
    borderRadius: radius.item,
  },
  navMark: { width: 24, alignItems: 'center', justifyContent: 'center' },
  navText: { color: colors.text, fontSize: typeScale.small, fontWeight: weight.medium },
  serverEntry: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.md,
    minHeight: 56,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.sm,
    borderRadius: radius.surface,
    backgroundColor: colors.card,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: colors.border,
  },
  serverMark: {
    width: 38,
    height: 38,
    borderRadius: radius.control,
    backgroundColor: colors.tonalBg,
    alignItems: 'center',
    justifyContent: 'center',
  },
  entryTitle: { color: colors.text, fontSize: typeScale.body, fontWeight: weight.strong },
  entrySub: { color: colors.textSecondary, fontSize: typeScale.caption, marginTop: 2 },
  card: {
    gap: spacing.sm,
    padding: spacing.md,
    borderRadius: radius.surface,
    backgroundColor: colors.subtleFill,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: colors.border,
  },
  sectionHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: spacing.sm,
  },
  sectionTitle: { color: colors.text, fontSize: typeScale.body, fontWeight: weight.strong, flexShrink: 1 },
  countChip: { color: colors.accent, fontSize: typeScale.caption, fontWeight: weight.strong },
  hint: { color: colors.textSecondary, fontSize: typeScale.caption, lineHeight: 18 },
  warnHeader: { flexDirection: 'row', alignItems: 'center', gap: spacing.xs },
  kvBlock: { gap: 4 },
  kvHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: spacing.sm,
  },
  kvLabel: { color: colors.textSecondary, fontSize: typeScale.caption, fontWeight: weight.medium },
  monoBox: {
    color: colors.text,
    fontSize: typeScale.caption,
    fontVariant: ['tabular-nums'],
    paddingHorizontal: spacing.sm,
    paddingVertical: spacing.xs,
    borderRadius: radius.control,
    backgroundColor: colors.card,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: colors.border,
    lineHeight: 18,
  },
  monoSmall: { color: colors.textSecondary, fontSize: typeScale.caption, fontVariant: ['tabular-nums'] },
  copyPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: spacing.xs + 2,
    paddingVertical: 4,
    borderRadius: radius.pill,
    backgroundColor: colors.tonalBg,
  },
  copyPillText: { color: colors.accent, fontSize: typeScale.caption, fontWeight: weight.strong },
  tabRow: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.xs },
  tabChip: {
    minHeight: 40,
    paddingHorizontal: spacing.md,
    borderRadius: radius.pill,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.card,
    alignItems: 'center',
    justifyContent: 'center',
  },
  tabChipOn: { borderColor: colors.accent, backgroundColor: colors.tonalBg },
  tabChipText: { color: colors.textSecondary, fontSize: typeScale.small, fontWeight: weight.medium },
  tabChipTextOn: { color: colors.accent, fontWeight: weight.strong },
  formStack: { gap: spacing.sm },
  field: { gap: 4 },
  fieldLabel: { color: colors.text, fontSize: typeScale.caption, fontWeight: weight.medium },
  input: {
    minHeight: 42,
    paddingHorizontal: spacing.sm,
    paddingVertical: spacing.xs,
    borderRadius: radius.control,
    backgroundColor: colors.card,
    borderWidth: 1,
    borderColor: colors.border,
    color: colors.text,
    fontSize: typeScale.small,
  },
  monoInput: { fontVariant: ['tabular-nums'] },
  primaryBtn: {
    ...buttonStyle('primary'),
    minHeight: 44,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: spacing.xs,
    borderRadius: radius.control,
  },
  primaryBtnText: { ...buttonTextStyle('primary'), fontSize: typeScale.small },
  secondaryBtn: {
    ...buttonStyle('secondary'),
    minHeight: 44,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: spacing.xs,
    borderRadius: radius.control,
  },
  secondaryBtnText: { ...buttonTextStyle('secondary'), fontSize: typeScale.small },
  footerRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'flex-end',
    gap: spacing.sm,
  },
  footerPrimary: {
    ...buttonStyle('primary'),
    minHeight: 40,
    paddingHorizontal: spacing.md,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: spacing.xs,
    borderRadius: radius.control,
  },
  footerSecondary: {
    ...buttonStyle('secondary'),
    minHeight: 40,
    paddingHorizontal: spacing.md,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: spacing.xs,
    borderRadius: radius.control,
  },
  infoBox: {
    gap: 6,
    padding: spacing.sm,
    borderRadius: radius.control,
    backgroundColor: colors.card,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: colors.border,
  },
  infoTitle: { color: colors.text, fontSize: typeScale.small, fontWeight: weight.strong },
  loadingRow: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm, paddingVertical: spacing.sm },
  warnBox: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: spacing.sm,
    padding: spacing.sm,
    borderRadius: radius.control,
    backgroundColor: mixHex(colors.card, colors.blocked, 0.14),
  },
  warnText: { flex: 1, color: colors.blocked, fontSize: typeScale.caption, fontWeight: weight.strong, lineHeight: 18 },
  errBox: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: spacing.sm,
    padding: spacing.sm,
    borderRadius: radius.control,
    backgroundColor: mixHex(colors.card, colors.failed, 0.12),
  },
  errText: { flex: 1, color: colors.failed, fontSize: typeScale.caption, fontWeight: weight.strong, lineHeight: 18 },
  fieldErrText: { color: colors.failed, fontSize: typeScale.caption, fontWeight: weight.medium, lineHeight: 16 },
  okBox: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: spacing.sm,
    padding: spacing.sm,
    borderRadius: radius.control,
    backgroundColor: mixHex(colors.card, colors.running, 0.12),
  },
  okText: { flex: 1, color: colors.running, fontSize: typeScale.caption, fontWeight: weight.strong, lineHeight: 18 },
  peerList: { gap: spacing.sm },
  peerRow: {
    gap: 6,
    padding: spacing.sm,
    borderRadius: radius.control,
    backgroundColor: colors.card,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: colors.border,
  },
  peerHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: spacing.sm,
  },
  peerName: { color: colors.text, fontSize: typeScale.body, fontWeight: weight.strong, flex: 1 },
  statusPill: {
    paddingHorizontal: spacing.xs + 2,
    paddingVertical: 2,
    borderRadius: radius.pill,
  },
  statusPillText: { fontSize: typeScale.caption, fontWeight: weight.strong },
  actionRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: spacing.xs,
    marginTop: 4,
  },
  actionBtn: {
    minHeight: 34,
    paddingHorizontal: spacing.sm,
    borderRadius: radius.control,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.subtleFill,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
  },
  actionBtnText: { color: colors.text, fontSize: typeScale.caption, fontWeight: weight.medium },
  actionBtnAccent: {
    minHeight: 34,
    paddingHorizontal: spacing.sm,
    borderRadius: radius.control,
    borderWidth: 1,
    borderColor: colors.accent,
    backgroundColor: colors.tonalBg,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
  },
  actionBtnAccentText: { color: colors.accent, fontSize: typeScale.caption, fontWeight: weight.strong },
  actionBtnDanger: {
    minHeight: 34,
    paddingHorizontal: spacing.sm,
    borderRadius: radius.control,
    borderWidth: 1,
    borderColor: colors.failed,
    backgroundColor: mixHex(colors.card, colors.failed, 0.10),
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
  },
  actionBtnDangerText: { color: colors.failed, fontSize: typeScale.caption, fontWeight: weight.strong },
  confirmBox: {
    gap: spacing.xs,
    marginTop: spacing.xs,
    padding: spacing.sm,
    borderRadius: radius.control,
    backgroundColor: mixHex(colors.card, colors.failed, 0.08),
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: mixHex(colors.border, colors.failed, 0.4),
  },
  confirmDangerBtn: {
    minHeight: 34,
    paddingHorizontal: spacing.md,
    borderRadius: radius.control,
    backgroundColor: colors.failed,
    alignItems: 'center',
    justifyContent: 'center',
  },
  confirmDangerText: { color: colors.onSolid, fontSize: typeScale.caption, fontWeight: weight.strong },
  checkRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    minHeight: 40,
    paddingVertical: 4,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: colors.border,
  },
  checkLabel: { flex: 1, color: colors.text, fontSize: typeScale.small, fontWeight: weight.medium },
});

let styles = makeStyles();
onThemeChange(() => { styles = makeStyles(); });
