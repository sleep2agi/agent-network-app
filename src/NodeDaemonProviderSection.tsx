import { useEffect, useState } from 'react';
import { ActivityIndicator, Pressable, View } from 'react-native';
import { Text } from './ui-text';
import { fetchNodeConfig, updateNodeConfig, type HubConfig, type HubNode, type NodeConfigRead } from './api';
import { readManagedProviders } from './daemon-provider-management-api';
import { PROVIDER_VERIFIED_VERSIONS, type ProviderRead } from './daemon-provider-management';
import DaemonProviderSelection from './DaemonProviderSelection';
import { nodeProviderDaemon } from './node-provider-target';
import { isOpenCodeV2Node } from './opencode-v2-model-list';
import { OpenCodeV2ProviderPanel } from './OpenCodeV2ProviderPanel';
import { codexModelChoices } from './codex-reasoning-effort';
import { modelControlAvailability } from './node-model-change';
import { colors, radius, spacing, type as typeScale, weight } from './theme';

/** Node detail uses the same daemon catalog/application receipt as management. */
export default function NodeDaemonProviderSection({ cfg, node, onManageBinding, onCatalogChanged }: {
  cfg: HubConfig; node: HubNode; onManageBinding: () => void; onCatalogChanged?: () => void;
}) {
  if (isOpenCodeV2Node(node)) {
    return (
      <View testID="node-opencode-v2-provider" style={{ gap: spacing.sm, marginTop: spacing.lg }}>
        <Text style={{ color: colors.text, fontWeight: '600' }}>OpenCode V2 Provider 与多账号</Text>
        <OpenCodeV2ProviderPanel cfg={cfg} node={node} embedded onCatalogChanged={() => onCatalogChanged?.()} />
      </View>
    );
  }
  const daemonId = nodeProviderDaemon(node);
  const [tick, refresh] = useState(0);
  const [nodeCfg, setNodeCfg] = useState<NodeConfigRead | null>(null);
  const [switchingModel, setSwitchingModel] = useState<string | null>(null);
  const [modelNotice, setModelNotice] = useState<string | null>(null);
  const [modelError, setModelError] = useState<string | null>(null);
  const identity = JSON.stringify([cfg.serverUrl, cfg.networkId, cfg.token, daemonId, node.node_id, tick]);
  const [result, setResult] = useState<{ identity: string; value: ProviderRead } | null>(null);
  useEffect(() => {
    let live = true;
    void fetchNodeConfig(cfg, node.node_id).then(v => { if (live) setNodeCfg(v); }).catch(() => {});
    return () => { live = false; };
  }, [cfg, node.node_id, tick]);
  useEffect(() => {
    if (!daemonId || !cfg.networkId) return;
    const ctrl = new AbortController();
    void readManagedProviders(cfg, daemonId, ctrl.signal).then(value => {
      if (!ctrl.signal.aborted) setResult({ identity, value });
    });
    return () => ctrl.abort();
  }, [identity]);
  const value = result?.identity === identity ? result.value : null;
  const snapshot = value?.kind === 'ready' ? value.snapshot : null;
  const observed = snapshot?.codex_inventory?.rows.find(row => row.node_id === node.node_id);
  const currentModel = observed?.configured_model ?? nodeCfg?.model ?? node.model ?? null;
  const reportedModels = codexModelChoices(nodeCfg?.codex_models ?? node.codex_models, currentModel);
  const codexHotCapable = nodeCfg?.codex_hot_config_capable === true || node.codex_hot_config_capable === true;
  const directAvailability = modelControlAvailability(nodeCfg, { hotModel: codexHotCapable });
  const pickReportedModel = async (targetModel: string) => {
    if (!nodeCfg || switchingModel || targetModel === currentModel) return;
    setSwitchingModel(targetModel);
    setModelError(null);
    setModelNotice(null);
    try {
      const res = await updateNodeConfig(cfg, {
        nodeId: node.node_id,
        baseRevision: nodeCfg.config_revision,
        patch: { model: targetModel },
      });
      if (!res.ok) {
        setModelError(res.conflict ? '配置已被修改，请刷新后重试' : res.error);
        refresh(n => n + 1);
        return;
      }
      setModelNotice(res.apply_mode === 'hot' ? `已切换为 ${targetModel}（下回合生效）` : `已下发 ${targetModel}，节点正在重启应用`);
      refresh(n => n + 1);
    } finally {
      setSwitchingModel(null);
    }
  };
  return <View testID="node-daemon-provider" style={{ gap: spacing.md, marginTop: spacing.lg }}>
    <Text style={{ color: colors.text, fontWeight: '600' }}>Provider 与模型</Text>
    <Text testID="node-provider-current-config" style={{ color: colors.textSecondary }}>当前配置：{observed?.configured_provider ?? '未上报 Provider'} · {currentModel ?? '未上报模型'}</Text>
    {!daemonId && reportedModels.length > 0 ? (
      <View testID="node-codex-reported-models" style={{ gap: spacing.sm }}>
        <Text style={{ color: colors.textMuted, fontSize: typeScale.small }}>
          节点上报的可用模型（{reportedModels.length} 个）
        </Text>
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm }}>
          {reportedModels.map(id => {
            const active = id === currentModel;
            const disabled = !directAvailability.enabled || !!switchingModel;
            return (
              <Pressable
                key={id}
                testID={`node-codex-model-${id}`}
                accessibilityRole="button"
                disabled={disabled}
                onPress={() => { void pickReportedModel(id); }}
                style={({ pressed }) => [
                  {
                    borderWidth: 1,
                    borderRadius: radius.control,
                    paddingHorizontal: spacing.md,
                    height: 32,
                    justifyContent: 'center',
                    borderColor: active ? colors.accent : colors.border,
                    backgroundColor: active ? colors.tonalBg : colors.card,
                  },
                  pressed && { opacity: 0.7 },
                  disabled && { opacity: 0.5 },
                ]}
              >
                <Text style={{ color: active ? colors.accent : colors.text, fontSize: typeScale.small, fontWeight: active ? weight.strong : '400' }}>
                  {id}{active ? '（当前）' : ''}
                </Text>
              </Pressable>
            );
          })}
        </View>
        {!directAvailability.enabled ? <Text style={{ color: colors.textMuted, fontSize: typeScale.small }}>{directAvailability.hint}</Text> : null}
        {modelNotice ? <Text style={{ color: colors.running, fontSize: typeScale.small }}>{modelNotice}</Text> : null}
        {modelError ? <Text style={{ color: colors.failed, fontSize: typeScale.small }}>{modelError}</Text> : null}
      </View>
    ) : null}
    {!daemonId ? <>
      <Text style={{ color: colors.textSecondary }}>此节点尚未绑定 Daemon。先在概览确认所属 Daemon，随后可在此选择 Provider 与模型；不会自动接管或复制登录账号。</Text>
      <Pressable testID="node-provider-manage-binding" accessibilityRole="button" onPress={onManageBinding}>
        <Text style={{ color: colors.accent }}>去概览绑定 Daemon ›</Text>
      </Pressable>
    </> : <>
      <Text style={{ color: colors.textSecondary }}>所属 Daemon：{daemonId}。仅切换当前节点，确认后由 Daemon 应用并回读。</Text>
      {!value ? <ActivityIndicator color={colors.accent} /> : null}
      {value && value.kind !== 'ready' ? <Text style={{ color: colors.textSecondary }}>Provider 目录未读到（{value.kind}）。请确认 Daemon 在线及版本；已验证版本：CLI {PROVIDER_VERIFIED_VERSIONS.cli} / runtime {PROVIDER_VERIFIED_VERSIONS.runtime} / Hub {PROVIDER_VERIFIED_VERSIONS.hub}。</Text> : null}
      {snapshot && !observed ? <Text style={{ color: colors.textSecondary }}>Daemon 尚未确认该节点的配置，暂不能提交切换。请刷新目录，核实绑定和 Daemon 状态。</Text> : null}
      {snapshot ? <DaemonProviderSelection cfg={cfg} identity={identity} snapshot={snapshot} nodeId={node.node_id}
        onApplied={() => refresh(n => n + 1)} /> : null}
      <Pressable testID="node-provider-refresh" accessibilityRole="button" onPress={() => refresh(n => n + 1)}>
        <Text style={{ color: colors.accent }}>刷新 Provider 与节点配置</Text>
      </Pressable>
    </>}
  </View>;
}
