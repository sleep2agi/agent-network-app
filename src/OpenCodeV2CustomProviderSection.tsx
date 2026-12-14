// #6077 (parent #6072 PR5) — OpenCode V2 Custom Provider (`opencode.json` `providers`)
// CRUD form + Hub Provider one-click apply (`apply_hub_provider`) + ApplyHint restart banner.
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ActivityIndicator, Platform, Pressable, ScrollView, StyleSheet, View } from 'react-native';
import { Text, TextInput } from './ui-text';
import { Ionicons } from './icons';
import { AppSwitch } from './AppSwitch';
import { useTranslation } from './i18n-react';
import './i18n-hub-provider-management';
import {
  fetchHubSecrets,
  runNodeLifecycleAction,
  type HubConfig,
  type HubNode,
  type HubSecretKey,
} from './api';
import { readHubProviderCatalog } from './hub-provider-management-api';
import { HUB_PROTOCOL_LABELS, type HubProvider } from './hub-provider-management';
import OpenCodeProtocolFields from './OpenCodeProtocolFields';
import { colors, onThemeChange, radius, spacing, type as typeScale, weight } from './theme';
import { checkOpenCodeV2NodeVersion } from './opencode-v2-version-gate';
import {
  applyHubProviderToOpenCodeV2,
  deleteOpenCodeV2CustomProvider,
  listOpenCodeV2CustomProviders,
  upsertOpenCodeV2CustomProvider,
  type OpenCodeV2ApplyHint,
  type OpenCodeV2CustomProviderSummary,
} from './opencode-v2-provider-api';
import {
  buildUpsertCustomProviderPayload,
  createEmptyCustomModelDraft,
  createEmptyCustomProviderDraft,
  customPackageShortLabel,
  customProviderDraftFromSummary,
  formatApplyHintMessage,
  formatOpenCodeV2ProviderError,
  isHubProviderApplicableToOpenCodeV2,
  type CustomProviderFormDraft,
  type CustomProviderModelDraft,
} from './opencode-v2-provider-model';

export type OpenCodeV2CustomNodeRef = Pick<HubNode, 'node_id' | 'alias' | 'runtime' | 'model'>
  & Partial<Pick<HubNode, 'version' | 'lifecycle_controllable' | 'lifecycle_daemon_node_id' | 'managed' | 'adoption'>>;

export interface OpenCodeV2CustomProviderSectionProps {
  cfg: HubConfig;
  node: OpenCodeV2CustomNodeRef;
  embedded?: boolean;
  onCountChanged?: (count: number) => void;
  onCatalogChanged?: () => void;
}

export function OpenCodeV2CustomProviderSection({
  cfg,
  node,
  embedded = false,
  onCountChanged,
  onCatalogChanged,
}: OpenCodeV2CustomProviderSectionProps) {
  const { t } = useTranslation();
  const [, setThemeTick] = useState(0);
  useEffect(() => onThemeChange(() => setThemeTick(v => v + 1)), []);
  const versionGate = useMemo(() => checkOpenCodeV2NodeVersion(node.version), [node.version]);

  const [loading, setLoading] = useState(() => !checkOpenCodeV2NodeVersion(node.version).blocked);
  const [customProviders, setCustomProviders] = useState<OpenCodeV2CustomProviderSummary[]>([]);
  const [customUnsupported, setCustomUnsupported] = useState<string | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);

  const [hubProviders, setHubProviders] = useState<HubProvider[] | null>(null);
  const [hubLoading, setHubLoading] = useState(() => !checkOpenCodeV2NodeVersion(node.version).blocked);
  const [applyingHubId, setApplyingHubId] = useState<string | null>(null);

  const [draft, setDraft] = useState<CustomProviderFormDraft | null>(null);
  const [showOptions, setShowOptions] = useState(false);
  const [keyVisible, setKeyVisible] = useState(false);
  const [vaultSecrets, setVaultSecrets] = useState<HubSecretKey[] | null>(null);
  const [vaultLoading, setVaultLoading] = useState(false);
  const [vaultQuery, setVaultQuery] = useState('');
  const [vaultError, setVaultError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [deletingId, setDeletingId] = useState<string | null>(null);

  const [actionError, setActionError] = useState<string | null>(null);
  const [actionNotice, setActionNotice] = useState<string | null>(null);
  const [applyHint, setApplyHint] = useState<OpenCodeV2ApplyHint | null>(null);
  const [restarting, setRestarting] = useState(false);
  const [restartNote, setRestartNote] = useState<string | null>(null);

  const mountedRef = useRef(true);
  const abortRef = useRef<AbortController | null>(null);
  const onCountRef = useRef(onCountChanged);
  onCountRef.current = onCountChanged;
  const onCatalogRef = useRef(onCatalogChanged);
  onCatalogRef.current = onCatalogChanged;
  const vaultScope = `${cfg.serverUrl}|${cfg.token}|${cfg.networkId ?? ''}`;
  const vaultLoadedScopeRef = useRef<string | null>(null);
  const vaultCfgRef = useRef(cfg);
  vaultCfgRef.current = cfg;
  const vaultActive = draft?.credentialSource === 'vault';

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      abortRef.current?.abort();
      setDraft(null);
    };
  }, []);

  const loadData = useCallback(async (opts?: { silent?: boolean }) => {
    abortRef.current?.abort();
    if (checkOpenCodeV2NodeVersion(node.version).blocked) {
      setLoading(false);
      setHubLoading(false);
      setLoadError(null);
      setCustomUnsupported(null);
      return;
    }
    const ctrl = new AbortController();
    abortRef.current = ctrl;
    if (!opts?.silent) {
      setLoading(true);
      setHubLoading(true);
    }
    setLoadError(null);
    setCustomUnsupported(null);
    const [customRes, hubList] = await Promise.all([
      listOpenCodeV2CustomProviders(cfg, node.node_id, { signal: ctrl.signal }),
      readHubProviderCatalog(cfg, ctrl.signal).catch(() => null),
    ]);
    if (!mountedRef.current || ctrl.signal.aborted) return;
    setLoading(false);
    setHubLoading(false);
    setHubProviders(hubList);
    if (!customRes.ok) {
      if (customRes.unsupported) {
        setCustomUnsupported(customRes.message || '当前 Hub 或节点版本暂不支持自定义 Provider 配置，请升级后重试。');
      } else if (!customRes.cancelled) {
        setLoadError(formatOpenCodeV2ProviderError(customRes.error, customRes.message));
      }
      return;
    }
    const list = Array.isArray(customRes.result?.providers) ? customRes.result.providers : [];
    setCustomProviders(list);
    onCountRef.current?.(list.length);
  }, [cfg.serverUrl, cfg.token, cfg.networkId, node.node_id, node.version]);

  useEffect(() => { void loadData(); }, [loadData]);

  useEffect(() => {
    setVaultSecrets(null);
    setVaultError(null);
    setVaultLoading(false);
    vaultLoadedScopeRef.current = null;
  }, [vaultScope]);

  // Lazy-load Hub Vault key names when user switches to Vault mode inside the custom form.
  // Intentionally exclude `vaultLoading` from deps so setVaultLoading(true) never triggers cleanup.
  useEffect(() => {
    if (!vaultActive || vaultLoadedScopeRef.current === vaultScope) return;
    let alive = true;
    setVaultLoading(true);
    setVaultError(null);
    void fetchHubSecrets(vaultCfgRef.current)
      .then(res => {
        if (!alive) return;
        vaultLoadedScopeRef.current = vaultScope;
        setVaultLoading(false);
        if (res.ok) setVaultSecrets(res.keys);
        else {
          setVaultSecrets([]);
          setVaultError(res.error);
        }
      })
      .catch(err => {
        if (!alive) return;
        setVaultLoading(false);
        setVaultSecrets([]);
        setVaultError(err instanceof Error ? err.message : '无法读取网络密钥清单');
      });
    return () => { alive = false; };
  }, [vaultActive, vaultScope]);

  const closeForm = () => {
    setDraft(null);
    setKeyVisible(false);
    setActionError(null);
  };

  const handleSaveCustom = async () => {
    if (!draft || saving || versionGate.blocked) return;
    setActionError(null);
    setActionNotice(null);
    const built = buildUpsertCustomProviderPayload(draft);
    if (!built.ok) {
      setActionError(built.error);
      return;
    }
    setSaving(true);
    // Clear sensitive inputs immediately from React state before awaiting network round-trip.
    setDraft(prev => prev ? { ...prev, apiKey: '', headers: prev.headers.map(h => ({ key: h.key, value: '' })) } : null);
    setKeyVisible(false);
    try {
      const { op: _op, ...params } = built.payload;
      const res = await upsertOpenCodeV2CustomProvider(cfg, node.node_id, params);
      if (!mountedRef.current) return;
      if (!res.ok) {
        setActionError(formatOpenCodeV2ProviderError(res.error, res.message));
        return;
      }
      setDraft(null);
      setApplyHint(res.result.apply ?? { strategy: 'controlled_restart', requiresRestart: true });
      setRestartNote(null);
      setActionNotice(
        `${res.result.created ? '已创建' : '已更新'}自定义 Provider「${res.result.provider?.name || built.payload.id}」`,
      );
      await loadData({ silent: true });
      onCatalogRef.current?.();
    } finally {
      if (mountedRef.current) setSaving(false);
    }
  };

  const handleDeleteCustom = async (providerID: string) => {
    if (deletingId || versionGate.blocked) return;
    setDeletingId(providerID);
    setActionError(null);
    setActionNotice(null);
    try {
      const res = await deleteOpenCodeV2CustomProvider(cfg, node.node_id, { providerID });
      if (!mountedRef.current) return;
      if (!res.ok) {
        setActionError(formatOpenCodeV2ProviderError(res.error, res.message));
        return;
      }
      setConfirmDeleteId(null);
      setApplyHint(res.result.apply ?? { strategy: 'controlled_restart', requiresRestart: true });
      setRestartNote(null);
      setActionNotice(`已删除自定义 Provider「${providerID}」`);
      await loadData({ silent: true });
      onCatalogRef.current?.();
    } finally {
      if (mountedRef.current) setDeletingId(null);
    }
  };

  const handleApplyHubProvider = async (hp: HubProvider) => {
    if (applyingHubId || versionGate.blocked) return;
    setApplyingHubId(hp.id);
    setActionError(null);
    setActionNotice(null);
    try {
      const res = await applyHubProviderToOpenCodeV2(cfg, node.node_id, { hubProviderId: hp.id });
      if (!mountedRef.current) return;
      if (!res.ok) {
        setActionError(formatOpenCodeV2ProviderError(res.error, res.message));
        return;
      }
      setApplyHint(res.result.apply ?? { strategy: 'controlled_restart', requiresRestart: true });
      setRestartNote(null);
      setActionNotice(`已将 Hub Provider「${hp.label}」下发到当前节点`);
      await loadData({ silent: true });
      onCatalogRef.current?.();
    } finally {
      if (mountedRef.current) setApplyingHubId(null);
    }
  };

  const handleRestartNode = async () => {
    if (restarting) return;
    setRestarting(true);
    setRestartNote(null);
    try {
      const res = await runNodeLifecycleAction(cfg, 'restart_node', node);
      if (!mountedRef.current) return;
      if (!res.ok) {
        if (res.error === 'adopted_restart_requires_daemon') {
          setRestartNote('该节点为托管接管节点，请在宿主 Daemon 或节点控制页手动重启生效。');
        } else {
          setRestartNote(res.error || '未能发起节点重启，请在节点控制页手动重启。');
        }
        return;
      }
      setRestartNote('已发送重启指令，节点重启完成后将自动刷新模型列表。');
      onCatalogRef.current?.();
    } finally {
      if (mountedRef.current) setRestarting(false);
    }
  };

  const updateModelRow = (idx: number, patch: Partial<CustomProviderModelDraft>) => {
    setDraft(prev => {
      if (!prev) return prev;
      const next = prev.models.map((m, i) => (i === idx ? { ...m, ...patch } : m));
      return { ...prev, models: next };
    });
  };

  if (versionGate.blocked && versionGate.currentVersion) {
    return (
      <View
        style={[styles.rootBase, embedded ? styles.rootEmbedded : styles.rootModal]}
        testID="opencode-v2-custom-version-gate"
      >
        <View style={[styles.applyBanner, { borderColor: colors.blocked }]}>
          <View style={styles.inlineRow}>
            <Ionicons name="alert-circle-outline" size={18} color={colors.blocked} />
            <Text style={styles.cardTitle}>{t('hubProvider.opencodeV2VersionTitle')}</Text>
          </View>
          <Text style={[styles.rowTitle, { color: colors.blocked }]}>
            {t('hubProvider.opencodeV2VersionLine', {
              current: versionGate.currentVersion,
              required: versionGate.requiredVersion,
            })}
          </Text>
          <Text style={styles.mutedText}>
            {t('hubProvider.opencodeV2VersionHint', {
              current: versionGate.currentVersion,
              required: versionGate.requiredVersion,
            })}
          </Text>
        </View>
      </View>
    );
  }

  // ── Create / Edit Custom Provider Form ──
  if (draft) {
    const filteredVault = (vaultSecrets ?? []).filter(k =>
      !vaultQuery.trim() || k.key.toLowerCase().includes(vaultQuery.trim().toLowerCase()),
    );
    const formFieldsBody = (
      <>
          <OpenCodeProtocolFields
            adapter={draft.package}
            baseURL={draft.baseURL}
            saving={saving}
            onAdapter={pkg => { setDraft(prev => prev ? { ...prev, package: pkg } : prev); setActionError(null); }}
            onUrl={url => { setDraft(prev => prev ? { ...prev, baseURL: url } : prev); setActionError(null); }}
          />
          <View style={styles.identityRow}>
            <View style={styles.identityField}>
              <Text style={styles.fieldLabel}>{t('hubProvider.ocID')}</Text>
              <TextInput
                testID="opencode-v2-custom-id"
                value={draft.id}
                editable={!draft.editing && !saving}
                onChangeText={t => { setDraft(p => p ? { ...p, id: t } : p); setActionError(null); }}
                placeholder="my-gateway"
                accessibilityLabel={t('hubProvider.ocID')}
                accessibilityHint={t('hubProvider.ocIDHint')}
                placeholderTextColor={colors.textMuted}
                autoCapitalize="none"
                autoCorrect={false}
                style={[styles.input, styles.identityInput, draft.editing && { opacity: 0.65 }, Platform.OS === 'web' && ({ outlineStyle: 'none' } as object)]}
              />
            </View>

            <View style={styles.identityField}>
              <Text style={styles.fieldLabel}>{t('hubProvider.ocName')}</Text>
              <TextInput
                testID="opencode-v2-custom-name"
                value={draft.name}
                editable={!saving}
                onChangeText={t => setDraft(p => p ? { ...p, name: t } : p)}
                placeholder={t('hubProvider.ocDisplayHint')}
                accessibilityLabel={t('hubProvider.ocName')}
                placeholderTextColor={colors.textMuted}
                style={[styles.input, styles.identityInput, Platform.OS === 'web' && ({ outlineStyle: 'none' } as object)]}
              />
            </View>
          </View>

          {/* Custom Models list */}
          <View style={styles.subCard} testID="opencode-v2-custom-models-section">
            <View style={styles.inlineBetween}>
              <Text style={styles.cardTitle}>{t('hubProvider.ocModelsLabel')}</Text>
              <Pressable
                accessibilityRole="button"
                testID="opencode-v2-custom-add-model"
                onPress={() => setDraft(p => p ? { ...p, models: [...p.models, createEmptyCustomModelDraft()] } : p)}
                style={styles.smallBtn}
              >
                <Ionicons name="add" size={14} color={colors.accent} />
                <Text style={styles.linkText}>{t('hubProvider.ocMoreModels')}</Text>
              </Pressable>
            </View>
            {draft.models.map((m, idx) => (
              <View key={idx} style={[styles.nestedRow, idx > 0 && styles.dividerTop]}>
                {draft.models.length > 1 ? (
                  <View style={styles.inlineBetween}>
                    <Text style={styles.fieldHint}>模型 #{idx + 1}</Text>
                    <Pressable
                      accessibilityRole="button"
                      onPress={() => setDraft(p => p ? { ...p, models: p.models.filter((_, i) => i !== idx) } : p)}
                      style={styles.smallBtn}
                    >
                      <Text style={styles.dangerText}>移除</Text>
                    </Pressable>
                  </View>
                ) : null}
                <TextInput
                  testID={`opencode-v2-custom-model-id-${idx}`}
                  value={m.modelID}
                  editable={!saving}
                  onChangeText={t => updateModelRow(idx, { modelID: t })}
                  accessibilityLabel={t('hubProvider.ocModelsLabel') + ' ' + (idx + 1)}
                  placeholder="model-id"
                  placeholderTextColor={colors.textMuted}
                  autoCapitalize="none"
                  autoCorrect={false}
                  style={[styles.input, Platform.OS === 'web' && ({ outlineStyle: 'none' } as object)]}
                />
                {showOptions ? (
                  <>
                    <TextInput
                      value={m.name}
                      editable={!saving}
                      onChangeText={t => updateModelRow(idx, { name: t })}
                      placeholder="显示名称（留空默认同 modelID）"
                      placeholderTextColor={colors.textMuted}
                      style={[styles.input, Platform.OS === 'web' && ({ outlineStyle: 'none' } as object)]}
                    />
                    <TextInput
                      testID={`opencode-v2-custom-model-variants-${idx}`}
                      value={m.variantsCsv}
                      editable={!saving}
                      onChangeText={t => updateModelRow(idx, { variantsCsv: t })}
                      placeholder="思考档位 variants（逗号分隔，如 low, medium, high）"
                      placeholderTextColor={colors.textMuted}
                      autoCapitalize="none"
                      autoCorrect={false}
                      style={[styles.input, Platform.OS === 'web' && ({ outlineStyle: 'none' } as object)]}
                    />
                    <View style={styles.row3}>
                      <TextInput
                        value={m.contextLimit}
                        editable={!saving}
                        onChangeText={t => updateModelRow(idx, { contextLimit: t })}
                        placeholder="上下文上限"
                        placeholderTextColor={colors.textMuted}
                        keyboardType="numeric"
                        style={[styles.input, { flex: 1 }, Platform.OS === 'web' && ({ outlineStyle: 'none' } as object)]}
                      />
                      <TextInput
                        value={m.inputLimit}
                        editable={!saving}
                        onChangeText={t => updateModelRow(idx, { inputLimit: t })}
                        placeholder="输入上限"
                        placeholderTextColor={colors.textMuted}
                        keyboardType="numeric"
                        style={[styles.input, { flex: 1 }, Platform.OS === 'web' && ({ outlineStyle: 'none' } as object)]}
                      />
                      <TextInput
                        value={m.outputLimit}
                        editable={!saving}
                        onChangeText={t => updateModelRow(idx, { outputLimit: t })}
                        placeholder="输出上限"
                        placeholderTextColor={colors.textMuted}
                        keyboardType="numeric"
                        style={[styles.input, { flex: 1 }, Platform.OS === 'web' && ({ outlineStyle: 'none' } as object)]}
                      />
                    </View>
                    <View style={styles.chipWrap}>
                      <View style={styles.capToggle}>
                        <Text style={styles.fieldHint}>思考</Text>
                        <AppSwitch value={m.reasoning} onValueChange={v => updateModelRow(idx, { reasoning: v })} />
                      </View>
                      <View style={styles.capToggle}>
                        <Text style={styles.fieldHint}>视觉/图片</Text>
                        <AppSwitch value={m.imageInput} onValueChange={v => updateModelRow(idx, { imageInput: v })} />
                      </View>
                      <View style={styles.capToggle}>
                        <Text style={styles.fieldHint}>工具调用</Text>
                        <AppSwitch value={m.toolcall} onValueChange={v => updateModelRow(idx, { toolcall: v })} />
                      </View>
                    </View>
                  </>
                ) : null}
              </View>
            ))}
          </View>

          {/* Credential source: manual API Key vs Hub Vault secretKeyRef */}
          <View style={styles.fieldGroup}>
            <Text style={styles.fieldLabel}>{t('hubProvider.ocSource')}</Text>
            <View style={styles.segBar}>
              <Pressable
                accessibilityRole="button"
                accessibilityState={{ selected: draft.credentialSource === 'manual' }}
                testID="opencode-v2-custom-cred-manual"
                onPress={() => setDraft(p => p ? { ...p, credentialSource: 'manual', secretKeyRef: '' } : p)}
                style={[styles.segBtn, draft.credentialSource === 'manual' && styles.segBtnOn]}
              >
                <Text style={[styles.segText, draft.credentialSource === 'manual' && styles.segTextOn]}>{t('hubProvider.ocManual')}</Text>
              </Pressable>
              <Pressable
                accessibilityRole="button"
                accessibilityState={{ selected: draft.credentialSource === 'vault' }}
                testID="opencode-v2-custom-cred-vault"
                onPress={() => setDraft(p => p ? { ...p, credentialSource: 'vault', apiKey: '' } : p)}
                style={[styles.segBtn, draft.credentialSource === 'vault' && styles.segBtnOn]}
              >
                <Text style={[styles.segText, draft.credentialSource === 'vault' && styles.segTextOn]}>{t('hubProvider.ocVault')}</Text>
              </Pressable>
            </View>

            {draft.credentialSource === 'manual' ? (
              <View style={{ gap: 5 }}>
                <View style={styles.secretInputRow}>
                  <TextInput
                    testID="opencode-v2-custom-apikey"
                    value={draft.apiKey}
                    editable={!saving}
                    onChangeText={t => { setDraft(p => p ? { ...p, apiKey: t } : p); setActionError(null); }}
                    placeholder={draft.editing && draft.existingCredentialPresent ? '留空表示保留已存凭据' : 'sk-…'}
                    placeholderTextColor={colors.textMuted}
                    secureTextEntry={!keyVisible}
                    autoCapitalize="none"
                    autoCorrect={false}
                    style={[styles.secretInput, Platform.OS === 'web' && ({ outlineStyle: 'none' } as object)]}
                  />
                  <Pressable onPress={() => setKeyVisible(v => !v)} accessibilityRole="button" hitSlop={6} style={{ padding: 4 }}>
                    <Ionicons name={keyVisible ? 'eye-off-outline' : 'eye-outline'} size={17} color={colors.textMuted} />
                  </Pressable>
                </View>
                <Text style={styles.fieldHint}>
                  {draft.editing && draft.existingCredentialPresent
                    ? t('hubProvider.ocKeep')
                    : t('hubProvider.ocStore')}
                </Text>
              </View>
            ) : (
              <View style={{ gap: 6 }}>
                <TextInput
                  value={vaultQuery}
                  onChangeText={setVaultQuery}
                  placeholder="按密钥名筛选…"
                  placeholderTextColor={colors.textMuted}
                  autoCapitalize="none"
                  autoCorrect={false}
                  style={[styles.input, Platform.OS === 'web' && ({ outlineStyle: 'none' } as object)]}
                />
                {vaultLoading ? (
                  <View style={styles.inlineRow}>
                    <ActivityIndicator size="small" color={colors.textMuted} />
                    <Text style={styles.mutedText}>正在读取网络密钥清单…</Text>
                  </View>
                ) : vaultError ? (
                  <Text style={styles.fieldError}>{vaultError}</Text>
                ) : filteredVault.length === 0 ? (
                  <Text style={styles.fieldHint}>当前网络密钥库暂无可用密钥。</Text>
                ) : (
                  <View style={styles.chipWrap}>
                    {filteredVault.slice(0, 24).map(k => {
                      const on = draft.secretKeyRef === k.key;
                      return (
                        <Pressable
                          key={k.key}
                          accessibilityRole="button"
                          accessibilityState={{ selected: on }}
                          onPress={() => { setDraft(p => p ? { ...p, secretKeyRef: k.key } : p); setActionError(null); }}
                          style={[styles.choiceChip, on && styles.choiceChipOn]}
                        >
                          <Ionicons name="key-outline" size={12} color={on ? colors.accent : colors.textMuted} />
                          <Text style={[styles.choiceChipText, on && styles.choiceChipTextOn]}>{k.key}</Text>
                        </Pressable>
                      );
                    })}
                  </View>
                )}
              </View>
            )}
          </View>

          {(draft.existingHeaderKeys?.length ?? 0) > 0 && !showOptions ? (
            <Text style={styles.fieldError}>{t('hubProvider.ocHeaderWarning')}</Text>
          ) : null}
          <Pressable testID="opencode-v2-custom-options" accessibilityRole="button"
            aria-expanded={showOptions} accessibilityState={{ expanded: showOptions }}
            onPress={() => setShowOptions(show => !show)}
            style={[styles.inlineBetween, { minHeight: 44, paddingHorizontal: 12, backgroundColor: colors.subtleFill, borderRadius: radius.control }]}
          >
            <Text style={[styles.linkText, { flexShrink: 1 }]}>{t('hubProvider.ocOptions')}</Text>
            <Ionicons name={showOptions ? 'chevron-up' : 'chevron-down'} size={16} color={colors.accent} />
          </Pressable>
          {showOptions ? (
            <>
              <View style={styles.fieldGroup}>
                <Text style={styles.fieldLabel}>密钥环境变量名（选填）</Text>
                <TextInput
                  testID="opencode-v2-custom-envname"
                  value={draft.apiKeyEnvName}
                  editable={!saving}
                  onChangeText={t => setDraft(p => p ? { ...p, apiKeyEnvName: t } : p)}
                  placeholder="MY_GATEWAY_API_KEY"
                  placeholderTextColor={colors.textMuted}
                  autoCapitalize="none"
                  autoCorrect={false}
                  style={[styles.input, Platform.OS === 'web' && ({ outlineStyle: 'none' } as object)]}
                />
              </View>

              {/* Custom Headers */}
              <View style={styles.subCard} testID="opencode-v2-custom-headers-section">
                <View style={styles.inlineBetween}>
                  <Text style={styles.cardTitle}>自定义 Headers（可选）</Text>
                  <Pressable
                    accessibilityRole="button"
                    testID="opencode-v2-custom-add-header"
                    onPress={() => setDraft(p => p ? { ...p, headers: [...p.headers, { key: '', value: '' }] } : p)}
                    style={styles.smallBtn}
                  >
                    <Ionicons name="add" size={14} color={colors.accent} />
                    <Text style={styles.linkText}>添加 Header</Text>
                  </Pressable>
                </View>
                {draft.editing && (draft.existingHeaderKeys?.length ?? 0) > 0 ? (
                  <Text style={styles.fieldHint}>
                    已存 Header 键：{draft.existingHeaderKeys!.join('、')}（全量替换语义：若需保留自定义 Header，请在此重新填入键值对；提交后值立即清空）。
                  </Text>
                ) : (
                  <Text style={styles.fieldHint}>例如 X-Org-Id 或网关鉴权头；提交后自动清空输入，读回仅展示键名不暴露值。</Text>
                )}
                {draft.headers.map((h, idx) => (
                  <View key={idx} style={styles.row2}>
                    <TextInput
                      testID={`opencode-v2-custom-header-key-${idx}`}
                      value={h.key}
                      editable={!saving}
                      onChangeText={t => setDraft(p => p ? { ...p, headers: p.headers.map((x, i) => i === idx ? { ...x, key: t } : x) } : p)}
                      placeholder="Header 名称"
                      placeholderTextColor={colors.textMuted}
                      autoCapitalize="none"
                      autoCorrect={false}
                      style={[styles.input, { flex: 1 }, Platform.OS === 'web' && ({ outlineStyle: 'none' } as object)]}
                    />
                    <TextInput
                      testID={`opencode-v2-custom-header-val-${idx}`}
                      value={h.value}
                      editable={!saving}
                      onChangeText={t => setDraft(p => p ? { ...p, headers: p.headers.map((x, i) => i === idx ? { ...x, value: t } : x) } : p)}
                      placeholder="Header 值"
                      placeholderTextColor={colors.textMuted}
                      secureTextEntry
                      autoCapitalize="none"
                      autoCorrect={false}
                      style={[styles.input, { flex: 1 }, Platform.OS === 'web' && ({ outlineStyle: 'none' } as object)]}
                    />
                    <Pressable
                      accessibilityRole="button"
                      onPress={() => setDraft(p => p ? { ...p, headers: p.headers.filter((_, i) => i !== idx) } : p)}
                      style={styles.iconBtn}
                    >
                      <Ionicons name="close" size={14} color={colors.textMuted} />
                    </Pressable>
                  </View>
                ))}
              </View>

              {/* Timeout settings */}
              <View style={styles.subCard}>
                <Text style={styles.cardTitle}>超时设置（毫秒，timeout 可填 false 关闭）</Text>
                <View style={styles.row3}>
                  <TextInput
                    value={draft.timeout}
                    editable={!saving}
                    onChangeText={t => setDraft(p => p ? { ...p, timeout: t } : p)}
                    placeholder="timeout / false"
                    placeholderTextColor={colors.textMuted}
                    autoCapitalize="none"
                    autoCorrect={false}
                    style={[styles.input, { flex: 1 }, Platform.OS === 'web' && ({ outlineStyle: 'none' } as object)]}
                  />
                  <TextInput
                    value={draft.headerTimeout}
                    editable={!saving}
                    onChangeText={t => setDraft(p => p ? { ...p, headerTimeout: t } : p)}
                    placeholder="headerTimeout"
                    placeholderTextColor={colors.textMuted}
                    keyboardType="numeric"
                    style={[styles.input, { flex: 1 }, Platform.OS === 'web' && ({ outlineStyle: 'none' } as object)]}
                  />
                  <TextInput
                    value={draft.chunkTimeout}
                    editable={!saving}
                    onChangeText={t => setDraft(p => p ? { ...p, chunkTimeout: t } : p)}
                    placeholder="chunkTimeout"
                    placeholderTextColor={colors.textMuted}
                    keyboardType="numeric"
                    style={[styles.input, { flex: 1 }, Platform.OS === 'web' && ({ outlineStyle: 'none' } as object)]}
                  />
                </View>
              </View>
            </>
          ) : null}

          {actionError ? <Text style={styles.errorBanner} testID="opencode-v2-custom-error">{actionError}</Text> : null}

          <Pressable
            testID="opencode-v2-custom-submit"
            accessibilityRole="button"
            disabled={saving}
            onPress={() => void handleSaveCustom()}
            style={({ pressed }) => [styles.primaryBtn, saving && { opacity: 0.6 }, pressed && { opacity: 0.85 }]}
          >
            {saving ? <ActivityIndicator size="small" color={colors.onAccent} /> : null}
            <Text style={styles.primaryBtnText}>{saving ? t('hubProvider.ocSaving') : t('hubProvider.ocSave')}</Text>
          </Pressable>
      </>
    );

    return (
      <View style={[styles.rootBase, embedded ? styles.rootEmbedded : styles.rootModal]} testID="opencode-v2-custom-form">
        <View style={styles.detailHeader}>
          <Pressable
            onPress={closeForm}
            accessibilityRole="button"
            testID="opencode-v2-custom-form-back"
            hitSlop={8}
            style={styles.backBtn}
          >
            <Ionicons name="chevron-back" size={18} color={colors.accent} />
            <Text style={styles.linkText}>{t('hubProvider.ocBack')}</Text>
          </Pressable>
          <Text style={styles.cardTitle}>
            {draft.editing ? `编辑 ${draft.id}` : t('hubProvider.ocNew')}
          </Text>
        </View>

        {embedded ? (
          <View style={styles.formBody}>{formFieldsBody}</View>
        ) : (
          <ScrollView style={styles.scrollArea} contentContainerStyle={styles.formBody} keyboardShouldPersistTaps="handled">
            {formFieldsBody}
          </ScrollView>
        )}
      </View>
    );
  }

  const mainContent = (
    <>
      {applyHint ? (
        <View style={styles.applyBanner} testID="opencode-v2-apply-hint-banner">
          <View style={styles.inlineRow}>
            <Ionicons name="checkmark-circle-outline" size={16} color={colors.accent} />
            <Text style={styles.cardTitle}>配置已保存，待重启生效</Text>
          </View>
          <Text style={styles.mutedText}>{formatApplyHintMessage(applyHint)}</Text>
          {restartNote ? <Text style={styles.fieldHint}>{restartNote}</Text> : null}
          {node.lifecycle_controllable !== false ? (
            <View style={styles.inlineRow}>
              <Pressable
                accessibilityRole="button"
                testID="opencode-v2-restart-node"
                disabled={restarting}
                onPress={() => void handleRestartNode()}
                style={[styles.smallPrimaryBtn, restarting && { opacity: 0.6 }]}
              >
                <Text style={styles.smallPrimaryBtnText}>{restarting ? '正在重启…' : '立即重启节点生效'}</Text>
              </Pressable>
              <Pressable
                accessibilityRole="button"
                onPress={() => { setApplyHint(null); setRestartNote(null); }}
                style={styles.smallBtn}
              >
                <Text style={styles.mutedText}>稍后手动重启</Text>
              </Pressable>
            </View>
          ) : null}
        </View>
      ) : null}

      {actionError ? <Text style={styles.errorBanner} testID="opencode-v2-custom-error">{actionError}</Text> : null}
      {actionNotice ? <Text style={styles.noticeBanner}>{actionNotice}</Text> : null}

      {/* Section 1: One-click apply from network Hub Providers (all 3 protocols supported) */}
      <View style={styles.groupCard} testID="opencode-v2-hub-apply-section">
        <View style={styles.inlineBetween}>
          <View style={{ flex: 1, minWidth: 0, gap: 2 }}>
            <Text style={styles.cardTitle}>{t('hubProvider.ocShared')}</Text>
            <Text style={styles.fieldHint}>{t('hubProvider.ocPrimary')}</Text>
          </View>
        </View>
        {hubLoading ? (
          <View style={styles.inlineRow}>
            <ActivityIndicator size="small" color={colors.textMuted} />
            <Text style={styles.mutedText}>正在读取网络 Hub Provider…</Text>
          </View>
        ) : !hubProviders || hubProviders.length === 0 ? (
          <Text style={styles.fieldHint}>{t('hubProvider.ocNoShared')}</Text>
        ) : (
          hubProviders.map((hp, idx) => {
            const applicable = isHubProviderApplicableToOpenCodeV2(hp);
            const busy = applyingHubId === hp.id;
            return (
              <View key={hp.id} style={[styles.hubRow, idx > 0 && styles.dividerTop]} testID={`opencode-v2-hub-item-${hp.id}`}>
                <View style={{ flex: 1, minWidth: 0, gap: 2 }}>
                  <View style={styles.inlineRow}>
                    <Text style={styles.rowTitle} numberOfLines={1}>{hp.label}</Text>
                    {!hp.enabled ? (
                      <View style={styles.disabledTag}>
                        <Text style={styles.disabledTagText}>已停用</Text>
                      </View>
                    ) : null}
                  </View>
                  <Text style={styles.mutedText}>{HUB_PROTOCOL_LABELS[hp.protocol]}</Text>
                  <Text style={styles.fieldHint} numberOfLines={1}>
                    {hp.id} · {hp.models.length} 个模型{hp.secret_key_ref ? ` · Vault ${hp.secret_key_ref}` : ''}
                  </Text>
                </View>
                <Pressable
                  accessibilityRole="button"
                  testID={`opencode-v2-apply-hub-${hp.id}`}
                  disabled={!applicable || Boolean(applyingHubId)}
                  onPress={() => void handleApplyHubProvider(hp)}
                  style={[styles.smallPrimaryBtn, (!applicable || Boolean(applyingHubId)) && { opacity: 0.45 }]}
                >
                  <Text style={styles.smallPrimaryBtnText}>{busy ? '下发中…' : '一键下发'}</Text>
                </Pressable>
              </View>
            );
          })
        )}
      </View>

      {/* Section 2: Custom Providers (opencode.json `providers`) */}
      <View style={styles.groupCard} testID="opencode-v2-custom-list">
        <View style={styles.inlineBetween}>
          <View style={{ flex: 1, minWidth: 0, gap: 2 }}>
            <Text style={styles.cardTitle}>{t('hubProvider.ocLocal')}</Text>
          </View>
          {!customUnsupported ? (
            <Pressable
              accessibilityRole="button"
              testID="opencode-v2-custom-add"
              onPress={() => { setActionError(null); setShowOptions(false); setDraft(createEmptyCustomProviderDraft()); }}
              style={[styles.smallPrimaryBtn, { minHeight: 44, flexDirection: 'row', alignItems: 'center', gap: 4 }]}
            >
              <Ionicons name="add" size={16} color={colors.onAccent} />
              <Text style={styles.smallPrimaryBtnText}>{t('hubProvider.ocAdd')}</Text>
            </Pressable>
          ) : null}
        </View>

        {loading ? (
          <View style={styles.inlineRow}>
            <ActivityIndicator size="small" color={colors.textMuted} />
            <Text style={styles.mutedText}>正在读取自定义 Provider…</Text>
          </View>
        ) : customUnsupported ? (
          <Text style={styles.fieldHint}>{customUnsupported}</Text>
        ) : loadError ? (
          <View style={{ gap: 6 }}>
            <Text style={styles.fieldError}>{loadError}</Text>
            <Pressable onPress={() => void loadData()} accessibilityRole="button" style={styles.smallBtn}>
              <Text style={styles.linkText}>重试</Text>
            </Pressable>
          </View>
        ) : customProviders.length === 0 ? (
          <Text style={styles.fieldHint}>{t('hubProvider.ocLocalEmpty')}</Text>
        ) : (
          customProviders.map((cp, idx) => {
            const confirmingDel = confirmDeleteId === cp.id;
            const deleting = deletingId === cp.id;
            return (
              <View key={cp.id} style={[styles.customItem, idx > 0 && styles.dividerTop]} testID={`opencode-v2-custom-row-${cp.id}`}>
                <View style={styles.inlineRow}>
                  <Text style={styles.rowTitle} numberOfLines={1}>{cp.name || cp.id}</Text>
                  <View style={cp.credentialPresent ? styles.activeTag : styles.disabledTag}>
                    <Text style={cp.credentialPresent ? styles.activeTagText : styles.disabledTagText}>
                      {cp.credentialPresent ? '已存凭据' : '无凭据'}
                    </Text>
                  </View>
                </View>
                <Text style={styles.mutedText}>{customPackageShortLabel(cp.package)}</Text>
                <Text style={styles.fieldHint} numberOfLines={1}>
                  {cp.id}{cp.settings?.baseURL ? ` · ${cp.settings.baseURL}` : ''} · {cp.models?.length ?? 0} 个模型
                </Text>
                {(cp.headerKeys?.length ?? 0) > 0 ? (
                  <View style={styles.chipWrap}>
                    {cp.headerKeys.map(hk => (
                      <View key={hk} style={styles.tag}>
                        <Text style={styles.tagText}>Header: {hk}</Text>
                      </View>
                    ))}
                  </View>
                ) : null}
                <View style={styles.inlineRow}>
                  <Pressable
                    accessibilityRole="button"
                    testID={`opencode-v2-custom-edit-${cp.id}`}
                    disabled={Boolean(deletingId)}
                    onPress={() => { setActionError(null); setConfirmDeleteId(null); setShowOptions(true); setDraft(customProviderDraftFromSummary(cp)); }}
                    style={styles.smallBtn}
                  >
                    <Text style={styles.linkText}>编辑</Text>
                  </Pressable>
                  {confirmingDel ? (
                    <>
                      <Pressable
                        accessibilityRole="button"
                        testID={`opencode-v2-custom-delete-confirm-${cp.id}`}
                        disabled={deleting}
                        onPress={() => void handleDeleteCustom(cp.id)}
                        style={styles.smallDangerBtn}
                      >
                        <Text style={styles.dangerText}>{deleting ? '删除中…' : '确认删除'}</Text>
                      </Pressable>
                      <Pressable
                        accessibilityRole="button"
                        onPress={() => setConfirmDeleteId(null)}
                        style={styles.smallBtn}
                      >
                        <Text style={styles.mutedText}>取消</Text>
                      </Pressable>
                    </>
                  ) : (
                    <Pressable
                      accessibilityRole="button"
                      testID={`opencode-v2-custom-delete-${cp.id}`}
                      disabled={Boolean(deletingId)}
                      onPress={() => setConfirmDeleteId(cp.id)}
                      style={styles.smallBtn}
                    >
                      <Text style={styles.dangerText}>删除</Text>
                    </Pressable>
                  )}
                </View>
              </View>
            );
          })
        )}
      </View>
    </>
  );

  if (embedded) {
    return (
      <View style={[styles.rootEmbedded, styles.listContent]} testID="opencode-v2-custom-tab">
        {mainContent}
      </View>
    );
  }

  return (
    <ScrollView
      style={styles.scrollArea}
      contentContainerStyle={styles.listContent}
      keyboardShouldPersistTaps="handled"
      testID="opencode-v2-custom-tab"
    >
      {mainContent}
    </ScrollView>
  );
}

const makeStyles = () => StyleSheet.create({
  rootBase: {
    gap: spacing.sm,
  },
  rootModal: {
    flex: 1,
    minHeight: 0,
  },
  rootEmbedded: {
    flexGrow: 0,
    flexShrink: 0,
  },
  scrollArea: {
    flex: 1,
    minHeight: 0,
  },
  listContent: {
    gap: spacing.sm + 2,
    paddingBottom: spacing.md,
  },
  formBody: {
    gap: spacing.md,
    paddingBottom: spacing.lg,
  },
  detailHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: spacing.sm,
    paddingBottom: spacing.xs,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: colors.border,
  },
  backBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 2,
  },
  applyBanner: {
    backgroundColor: `${colors.accent}12`,
    borderRadius: radius.surface,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: `${colors.accent}44`,
    padding: spacing.md,
    gap: spacing.xs + 2,
  },
  groupCard: {
    backgroundColor: colors.card,
    borderRadius: radius.surface,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: colors.border,
    padding: spacing.md,
    gap: spacing.sm,
  },
  subCard: {
    backgroundColor: colors.subtleFill,
    borderRadius: radius.control,
    padding: spacing.sm + 2,
    gap: spacing.sm,
  },
  nestedRow: {
    gap: 6,
  },
  dividerTop: {
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: colors.border,
    paddingTop: spacing.sm,
  },
  hubRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
  },
  customItem: {
    gap: 6,
  },
  rowTitle: {
    fontSize: typeScale.body,
    color: colors.text,
    fontWeight: weight.medium,
    flexShrink: 1,
  },
  cardTitle: {
    fontSize: 14,
    fontWeight: weight.strong,
    color: colors.text,
  },
  identityRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 10 },
  identityField: { flexBasis: 122, flexGrow: 1, minWidth: 0, gap: 5 },
  identityInput: { minHeight: 44, minWidth: 0, width: '100%' },
  fieldGroup: {
    gap: 5,
  },
  fieldLabel: {
    fontSize: typeScale.small,
    color: colors.text,
    fontWeight: weight.medium,
  },
  fieldHint: {
    fontSize: 12,
    color: colors.textMuted,
    lineHeight: 17,
  },
  fieldError: {
    fontSize: 12,
    color: colors.failed,
  },
  mutedText: {
    fontSize: typeScale.small,
    color: colors.textSecondary,
    lineHeight: 18,
  },
  input: {
    minWidth: 0,
    backgroundColor: colors.card,
    borderRadius: radius.control,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: colors.border,
    paddingHorizontal: spacing.sm + 2,
    paddingVertical: 8,
    color: colors.text,
    fontSize: typeScale.body,
  },
  secretInputRow: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: colors.card,
    borderRadius: radius.control,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: colors.border,
    paddingHorizontal: spacing.sm + 2,
  },
  secretInput: {
    flex: 1,
    minWidth: 0,
    paddingVertical: 8,
    color: colors.text,
    fontSize: typeScale.body,
  },
  segBar: {
    flexDirection: 'row',
    backgroundColor: colors.subtleFill,
    borderRadius: radius.pill,
    padding: 3,
    gap: 2,
  },
  segBtn: {
    flex: 1,
    paddingVertical: 6,
    paddingHorizontal: spacing.sm,
    borderRadius: radius.pill,
    alignItems: 'center',
    justifyContent: 'center',
  },
  segBtnOn: {
    backgroundColor: colors.card,
  },
  segText: {
    fontSize: typeScale.small,
    color: colors.textMuted,
    fontWeight: weight.medium,
  },
  segTextOn: {
    color: colors.text,
    fontWeight: weight.strong,
  },
  chipWrap: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 6,
  },
  choiceChip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: radius.pill,
    backgroundColor: colors.subtleFill,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: 'transparent',
  },
  choiceChipOn: {
    backgroundColor: colors.card,
    borderColor: colors.accent,
  },
  choiceChipText: {
    fontSize: 12,
    color: colors.textSecondary,
  },
  choiceChipTextOn: {
    color: colors.accent,
    fontWeight: weight.strong,
  },
  tag: {
    paddingHorizontal: 6,
    paddingVertical: 1.5,
    borderRadius: radius.pill,
    backgroundColor: colors.subtleFill,
  },
  tagText: {
    fontSize: 11,
    color: colors.textSecondary,
  },
  activeTag: {
    paddingHorizontal: 6,
    paddingVertical: 1.5,
    borderRadius: radius.pill,
    backgroundColor: `${colors.running}1f`,
  },
  activeTagText: {
    fontSize: 11,
    color: colors.running,
    fontWeight: weight.strong,
  },
  disabledTag: {
    paddingHorizontal: 6,
    paddingVertical: 1.5,
    borderRadius: radius.pill,
    backgroundColor: colors.subtleFill,
  },
  disabledTagText: {
    fontSize: 11,
    color: colors.textMuted,
  },
  row2: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.xs + 2,
  },
  row3: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.xs,
  },
  capToggle: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingRight: spacing.sm,
  },
  inlineRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.xs + 2,
    flexWrap: 'wrap',
  },
  inlineBetween: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: spacing.sm,
  },
  iconBtn: {
    width: 30,
    height: 30,
    borderRadius: radius.pill,
    backgroundColor: colors.card,
    alignItems: 'center',
    justifyContent: 'center',
  },
  primaryBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    backgroundColor: colors.accent,
    borderRadius: radius.control,
    paddingVertical: 11,
    paddingHorizontal: spacing.md,
  },
  primaryBtnText: {
    color: colors.onAccent,
    fontSize: typeScale.body,
    fontWeight: weight.strong,
  },
  smallPrimaryBtn: {
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: radius.control,
    backgroundColor: colors.accent,
  },
  smallPrimaryBtnText: {
    fontSize: 12,
    color: colors.onAccent,
    fontWeight: weight.strong,
  },
  smallBtn: {
    minHeight: 36,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 3,
    paddingHorizontal: 8,
    paddingVertical: 4,
    borderRadius: radius.control,
    backgroundColor: colors.subtleFill,
  },
  smallDangerBtn: {
    paddingHorizontal: 8,
    paddingVertical: 4,
    borderRadius: radius.control,
    backgroundColor: `${colors.failed}1a`,
  },
  linkText: {
    fontSize: 12,
    color: colors.accent,
    fontWeight: weight.medium,
  },
  dangerText: {
    fontSize: 12,
    color: colors.failed,
    fontWeight: weight.medium,
  },
  errorBanner: {
    fontSize: 12.5,
    color: colors.failed,
    lineHeight: 18,
  },
  noticeBanner: {
    fontSize: 12.5,
    color: colors.running,
    lineHeight: 18,
  },
});

let styles = makeStyles();
onThemeChange(() => { styles = makeStyles(); });
