import { useEffect, useRef, useState } from 'react';
import { ActivityIndicator, Pressable, View } from 'react-native';
import { Text, TextInput } from './ui-text';
import { fetchHubNodes, fetchNodeStatus, type HubConfig, type HubNode } from './api';
import { readManagedProviders, providerWriteTransportAllowed, providerHttpWarning } from './daemon-provider-management-api';
import { OpenCodeV2ProviderPanel } from './OpenCodeV2ProviderPanel';
import { filterOpenCodeV2Nodes } from './opencode-v2-provider-model';
import { checkOpenCodeV2NodeVersion, enrichNodesWithStatusVersions } from './opencode-v2-version-gate';
import { providerConfiguredCounts, providerKeyWrite, providerEnabledWrite, scopedProviderSave, EMPTY_PROVIDER_KEY_FORM, type ProviderKeyForm, type ProviderRead, type ProviderSaveState } from './daemon-provider-management';
import { PendingCardTitle, PendingPanelCard } from './backend-pending-ui';
import { buttonStyle, buttonTextStyle } from './elevation';
import { useTranslation } from './i18n-react';
import './i18n-hub-provider-management';
import './i18n-provider-management';
import { colors, spacing, type, radius } from './theme';
import DaemonProviderSelection from './DaemonProviderSelection';
import { PROVIDER_VERIFIED_VERSIONS } from './daemon-provider-management';
import DaemonCodexAccounts from './DaemonCodexAccounts';
import DaemonCodexInventoryRow from './DaemonCodexInventoryRow';
import DaemonProviderCollection from './DaemonProviderCollection';
import { providerCollectionConfirmed, type ProviderCollectionWrite } from './daemon-provider-collection';

export default function DaemonProvidersPane({ cfg, daemonId, alias, daemonVersion, offline = false }: {
  cfg: HubConfig; daemonId?: string; alias: string; daemonVersion?: string | null; offline?: boolean;
}) {
  const { t } = useTranslation();
  const [tick, refresh] = useState(0);
  // Identity includes the credential, but stays in memory and never enters logs/DOM/storage.
  const identity = JSON.stringify([cfg.serverUrl, cfg.networkId, cfg.token, daemonId, offline, tick]);
  const [result, setResult] = useState<{ identity: string; value: ProviderRead } | null>(null);
  const [v2NodesState, setV2NodesState] = useState<{ identity: string; nodes: HubNode[] } | null>(null);
  const [expandedV2NodeId, setExpandedV2NodeId] = useState<string | null>(null);
  const [editing, setEditing] = useState<{ identity: string; form: ProviderKeyForm } | null>(null);
  const [saveState, setSaveState] = useState<ProviderSaveState | null>(null);
  const [toggleRequest, setToggleRequest] = useState<{ scope: string; providerId: string } | null>(null);
  const saveNote = scopedProviderSave(saveState, identity);
  const saving = saveNote === 'saving';
  const writeController = useRef<AbortController | null>(null);
  const form = editing?.identity === identity ? editing.form : EMPTY_PROVIDER_KEY_FORM;
  const setField = (field: keyof ProviderKeyForm, text: string) => setEditing({ identity, form: { ...form, [field]: text } });
  useEffect(() => {
    setSaveState(null); setEditing(null);
    if (!daemonId || !cfg.networkId || offline) return;
    const ctrl = new AbortController();
    void readManagedProviders(cfg, daemonId, ctrl.signal).then(value => {
      if (!ctrl.signal.aborted) setResult({ identity, value });
    });
    return () => { ctrl.abort(); writeController.current?.abort(); };
  }, [identity]);
  useEffect(() => {
    setExpandedV2NodeId(null);
    if (!daemonId || !cfg.networkId || offline) return;
    let alive = true;
    void Promise.all([fetchHubNodes(cfg, { light: true }), Promise.resolve().then(() => fetchNodeStatus(cfg)).catch(() => null)])
      .then(([res, statusRes]) => {
        if (!alive) return;
        setV2NodesState({
          identity,
          nodes: enrichNodesWithStatusVersions(filterOpenCodeV2Nodes(res.nodes, daemonId), statusRes?.sessions),
        });
      })
      .catch(() => {
        if (alive) setV2NodesState({ identity, nodes: [] });
      });
    return () => { alive = false; };
  }, [identity]);
  // Render-time scope barrier: even the first frame after changing daemon cannot show old data.
  const value = result?.identity === identity ? result.value : null;
  const openCodeV2Nodes = v2NodesState?.identity === identity ? v2NodesState.nodes : null;
  const snapshot = value?.kind === 'ready' && !offline ? value.snapshot : null;
  const counts = snapshot ? providerConfiguredCounts(snapshot) : null;
  const reason = !daemonId || !cfg.networkId ? 'noTarget' : offline ? 'offline' : value?.kind ?? 'loading';
  const write = snapshot ? providerKeyWrite(snapshot, form) : null;
  const secure = providerWriteTransportAllowed(cfg.serverUrl);
  const toggleScope = JSON.stringify([identity, snapshot?.revision]);
  const save = async (requested: { revision: number; provider: unknown; action?: 'put' | 'collect' } | null = write) => {
    if (!requested || !daemonId || !secure || saving || writeController.current && !writeController.current.signal.aborted) return;
    setSaveState({ identity, phase: 'saving' });
    setToggleRequest(null);
    const ctrl = new AbortController(); writeController.current = ctrl;
    setEditing({ identity, form: { ...form, key: '' } });
    let saved = await readManagedProviders(cfg, daemonId, ctrl.signal, requested);
    if (ctrl.signal.aborted) return;
    if (requested.action === 'collect' && saved.kind === 'ready' && (!snapshot
      || !providerCollectionConfirmed(snapshot, requested as ProviderCollectionWrite, saved.snapshot))) saved = { kind: 'error' };
    setResult({ identity, value: saved });
    setSaveState({ identity, phase: saved.kind === 'ready' ? 'saved' : 'unconfirmed' });
    ctrl.abort();
  };
  return <View testID="daemon-providers-real" style={{ gap: spacing.md }}>
    <PendingPanelCard>
      <PendingCardTitle title={t('providerManagement.title')} />
      <Text style={{ color: colors.textSecondary }}>{alias} · {daemonId ?? '—'}</Text>
      <Text style={{ color: colors.textSecondary }}>{t('providerManagement.boundary')}</Text>
      {providerHttpWarning(cfg.serverUrl) && <Text testID="daemon-provider-http-advisory" style={{ color: colors.textSecondary }}>{t('providerManagement.httpWarning')}</Text>}
      <Text testID="daemon-provider-current-version" style={{ color: colors.textSecondary }}>
        {t('providerManagement.currentVersion', { runtime: daemonVersion?.trim() || t('providerManagement.versionUnknown') })}
      </Text>
      {reason === 'loading' ? <ActivityIndicator color={colors.accent} /> : null}
      {reason !== 'ready' ? <Text testID="daemon-providers-state" style={{ color: colors.textSecondary }}>{t(`providerManagement.${reason}`)}</Text> : null}
      {['unsupported', 'timeout', 'error'].includes(reason) || (snapshot && !snapshot.codex_inventory) ? <View testID="daemon-provider-upgrade-guidance" style={{ gap: spacing.xs }}>
        <Text style={{ color: colors.textSecondary }}>{t('providerManagement.verifiedVersions', PROVIDER_VERIFIED_VERSIONS)}</Text>
        <Text style={{ color: colors.textSecondary }}>{t(`providerManagement.${reason === 'unsupported' ? 'upgradeHubAction' : 'checkDaemonAction'}`)}</Text>
      </View> : null}
      {counts ? <>
        <Text testID="daemon-providers-counts" style={{ color: colors.text }}>{t('providerManagement.counts', counts)}</Text>
        <Text style={{ color: colors.textSecondary }}>{t('providerManagement.observed', { revision: snapshot!.revision, time: new Date(value!.kind === 'ready' ? value!.observedAt : 0).toLocaleString() })}</Text>
      </> : null}
      <Pressable testID="daemon-providers-refresh" accessibilityRole="button"
        disabled={!daemonId || !cfg.networkId || offline || reason === 'loading' || saving} onPress={() => refresh(n => n + 1)}
        style={buttonStyle('secondary')}><Text style={buttonTextStyle('secondary')}>{t('providerManagement.refresh')}</Text></Pressable>
    </PendingPanelCard>
    {saveNote ? <Text testID="daemon-provider-save-status" style={{ color: colors.textSecondary }}>{t(`providerManagement.${saveNote}`)}</Text> : null}
    {!offline && daemonId ? (
      <PendingPanelCard testID="daemon-opencode-v2-providers">
        <PendingCardTitle title={t('providerManagement.opencodeV2Title')} />
        <Text style={{ color: colors.textSecondary }}>{t('providerManagement.opencodeV2Hint')}</Text>
        {openCodeV2Nodes === null ? (
          <ActivityIndicator color={colors.accent} />
        ) : openCodeV2Nodes.length === 0 ? (
          <Text style={{ color: colors.textSecondary }}>{t('providerManagement.opencodeV2Empty')}</Text>
        ) : (
          openCodeV2Nodes.map(n => {
            const open = expandedV2NodeId === n.node_id;
            const versionGate = checkOpenCodeV2NodeVersion(n.version);
            return (
              <View key={n.node_id} style={{ gap: spacing.sm, borderTopWidth: 1, borderTopColor: colors.border, paddingTop: spacing.sm }}>
                <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: spacing.sm }}>
                  <View style={{ flex: 1, minWidth: 0, gap: 2 }}>
                    <Text style={{ color: colors.text, fontWeight: '600' }} numberOfLines={1}>{n.alias}</Text>
                    <Text style={{ color: colors.textSecondary, fontSize: type.small }} numberOfLines={1}>
                      {n.lifecycle_state ?? 'unknown'}{versionGate.displayVersion ? ` · ${versionGate.displayVersion}` : ''}{n.model ? ` · ${n.model}` : ''}
                    </Text>
                    {versionGate.blocked && versionGate.currentVersion ? (
                      <Text testID={`daemon-opencode-v2-version-badge-${n.node_id}`} style={{ color: colors.blocked, fontSize: type.small, fontWeight: '600' }}>
                        {t('hubProvider.opencodeV2VersionBadge', {
                          current: versionGate.currentVersion,
                          required: versionGate.requiredVersion,
                        })}
                      </Text>
                    ) : null}
                  </View>
                  <Pressable
                    testID={`daemon-opencode-v2-manage-${n.node_id}`}
                    accessibilityRole="button"
                    onPress={() => setExpandedV2NodeId(open ? null : n.node_id)}
                    style={buttonStyle(open ? 'secondary' : 'primary')}
                  >
                    <Text style={buttonTextStyle(open ? 'secondary' : 'primary')}>
                      {t(open ? 'providerManagement.opencodeV2Collapse' : 'providerManagement.opencodeV2Manage')}
                    </Text>
                  </Pressable>
                </View>
                {open ? (
                  <OpenCodeV2ProviderPanel
                    cfg={cfg}
                    node={n}
                    embedded
                    onCatalogChanged={() => refresh(k => k + 1)}
                  />
                ) : null}
              </View>
            );
          })
        )}
      </PendingPanelCard>
    ) : null}
    {snapshot ? <PendingPanelCard testID="daemon-codex-inventory">
      <PendingCardTitle title={t('providerManagement.inventoryTitle')} />
      <Text style={{ color: colors.textSecondary }}>{t('providerManagement.inventoryBoundary')}</Text>
      {!snapshot.codex_inventory ? <Text style={{ color: colors.textSecondary }}>{t('providerManagement.inventoryUnavailable')}</Text> : <>
        <Text style={{ color: colors.textSecondary }}>{new Date(snapshot.codex_inventory.observed_at).toLocaleString()}</Text>
        <Text style={{ color: colors.textSecondary }}>Codex · {t(`providerManagement.installation.${snapshot.codex_inventory.installation?.status ?? 'unknown'}`)} · {snapshot.codex_inventory.installation?.version ?? '—'}</Text>
        {!snapshot.codex_inventory.rows.length ? <Text style={{ color: colors.textSecondary }}>{t('providerManagement.inventoryEmpty')}</Text> : null}
        {snapshot.codex_inventory.rows.map(row => <DaemonCodexInventoryRow key={`${identity}:${row.node_id}`} row={row} />)}
        <View testID="daemon-codex-local-discovery" style={{ gap: spacing.sm, borderTopWidth: 1, borderTopColor: colors.border, paddingTop: spacing.md }}>
          <Text style={{ color: colors.text, fontWeight: '600' }}>{t('providerManagement.discoveryTitle')}</Text>
          <Text style={{ color: colors.textSecondary }}>{t('providerManagement.discoveryBoundary')}</Text>
          <Text style={{ color: colors.textSecondary }}>{t(`providerManagement.discovery.${snapshot.codex_inventory.local_discovery?.status ?? 'unsupported'}`)}</Text>
          {snapshot.codex_inventory.local_discovery?.rows.map(row => <DaemonCodexInventoryRow key={`${identity}:local:${row.node_id}`} row={row} />)}
          {snapshot.codex_inventory.local_discovery?.status === 'observed' && !snapshot.codex_inventory.local_discovery.rows.length
            ? <Text style={{ color: colors.textSecondary }}>{t('providerManagement.discoveryEmpty')}</Text> : null}
        </View>
      </>}
    </PendingPanelCard> : null}
    {snapshot ? <DaemonProviderCollection snapshot={snapshot} identity={identity} secure={secure} busy={saving} collect={save} /> : null}
    {snapshot ? <DaemonProviderSelection snapshot={snapshot} identity={identity} cfg={cfg}
      onApplied={() => refresh(n => n + 1)} /> : null}
    {snapshot && daemonId ? <DaemonCodexAccounts key={identity} cfg={cfg} daemonId={daemonId}
      scope={JSON.stringify([cfg.serverUrl, cfg.networkId, cfg.token, daemonId])} snapshot={snapshot} bind={save} binding={saving} /> : null}
    {snapshot ? <PendingPanelCard testID="daemon-provider-key-form">
      <PendingCardTitle title={t('providerManagement.keyForm')} />
      <Text style={{ color: colors.textSecondary }}>{t('providerManagement.writeHint')}</Text>
      {(['id', 'label', 'authId', 'baseUrl', 'models', 'key'] as const).map(field => <View key={field} style={{ gap: spacing.xs }}>
        <Text style={{ color: colors.textSecondary }}>{t(`providerManagement.field.${field}`)}</Text>
        <TextInput testID={`daemon-provider-input-${field}`} accessibilityLabel={t(`providerManagement.field.${field}`)}
          value={form[field]} onChangeText={text => setField(field, text)} editable={!saving}
          secureTextEntry={field === 'key'} autoCorrect={false} autoCapitalize="none"
          style={{ color: colors.text, backgroundColor: colors.bg, padding: spacing.sm, borderWidth: 1, borderColor: colors.border, borderRadius: radius.control }} />
      </View>)}
      {!secure ? <Text style={{ color: colors.textSecondary }}>{t('providerManagement.insecure')}</Text> : null}
      {providerHttpWarning(form.baseUrl) && <Text style={{ color: colors.textSecondary }}>{t('providerManagement.httpEndpointWarning')}</Text>}
      <Pressable testID="daemon-provider-save" accessibilityRole="button" disabled={!write || !secure || saving} onPress={() => { void save(); }}
        style={[buttonStyle('secondary'), (!write || !secure || saving) && { opacity: 0.45 }]}>
        <Text style={buttonTextStyle('secondary')}>{t('providerManagement.save')}</Text>
      </Pressable>
    </PendingPanelCard> : null}
    {snapshot?.providers.length === 0 ? <Text testID="daemon-providers-empty" style={{ color: colors.textSecondary }}>{t('providerManagement.empty')}</Text> : null}
    {snapshot?.providers.map(provider => <PendingPanelCard key={provider.id} testID={`daemon-provider-${provider.id}`}>
      <PendingCardTitle title={provider.label} />
      <Text style={{ color: colors.textSecondary }}>{provider.id} · {t(provider.enabled ? 'providerManagement.enabled' : 'providerManagement.disabled')}</Text>
      {toggleRequest?.scope === toggleScope && toggleRequest.providerId === provider.id ? <View testID={`daemon-provider-toggle-confirm-${provider.id}`} style={{ gap: spacing.sm }}>
        <Text style={{ color: colors.textSecondary }}>{t('providerManagement.toggleHint')}</Text>
        <Pressable testID={`daemon-provider-toggle-submit-${provider.id}`} accessibilityRole="button" disabled={saving || !secure}
          onPress={() => { void save(providerEnabledWrite(snapshot, provider.id, !provider.enabled)); }} style={buttonStyle('secondary')}>
          <Text style={buttonTextStyle('secondary')}>{t(provider.enabled ? 'providerManagement.confirmDisable' : 'providerManagement.confirmEnable')}</Text>
        </Pressable>
        <Pressable accessibilityRole="button" disabled={saving} onPress={() => setToggleRequest(null)}>
          <Text style={{ color: colors.accent }}>{t('providerManagement.cancelToggle')}</Text>
        </Pressable>
      </View> : <Pressable testID={`daemon-provider-toggle-${provider.id}`} accessibilityRole="button" disabled={saving || !secure}
        onPress={() => setToggleRequest({ scope: toggleScope, providerId: provider.id })}>
        <Text style={{ color: colors.accent }}>{t(provider.enabled ? 'providerManagement.disable' : 'providerManagement.enable')}</Text>
      </Pressable>}
      {provider.runtimes.map(runtime => <View key={runtime.runtime} style={{ gap: spacing.sm }}>
        <Text style={{ color: colors.text, fontWeight: '600' }}>{runtime.runtime}</Text>
        {runtime.auth.map(auth => <View key={auth.id} style={{ gap: spacing.xs, paddingLeft: spacing.sm }}>
          <Text style={{ color: colors.text }}>{t(`providerManagement.${auth.kind}`)} · {auth.id}</Text>
          <Text style={{ color: colors.textSecondary, fontSize: type.small }}>{t(auth.credential_present ? 'providerManagement.keyStored' : 'providerManagement.loginUnverified')}</Text>
          {auth.baseUrl ? <Text style={{ color: colors.textSecondary }}>{auth.baseUrl}</Text> : null}
          <Text style={{ color: colors.textSecondary }}>{auth.models.join(' · ')}</Text>
          <Text style={{ color: colors.textSecondary }}>{t('providerManagement.notApplied')}</Text>
          {auth.kind === 'api_key' ? <Pressable accessibilityRole="button" disabled={saving} onPress={() => {
            setEditing({ identity, form: { id: provider.id, label: provider.label, authId: auth.id, baseUrl: auth.baseUrl ?? '', models: auth.models.join(', '), key: '' } });
          }}><Text style={{ color: colors.accent }}>{t('providerManagement.edit')}</Text></Pressable> : null}
        </View>)}
      </View>)}
    </PendingPanelCard>)}
  </View>;
}
