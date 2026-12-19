// 节点「模型与运行时」—— Codex 思考程度 (flags.modelReasoningEffort, hot apply)。
import { useCallback, useEffect, useRef, useState } from 'react';
import { ActivityIndicator, View } from 'react-native';
import { Text } from './ui-text';

import { fetchNodeConfig, updateNodeConfig, type HubConfig, type HubNode, type NodeConfigRead } from './api';
import CodexEffortSelector from './CodexEffortSelector';
import {
  codexEffortsForModel, codexChangeStatus, type PendingCodexChange,
  type CodexReasoningEffort,
} from './codex-reasoning-effort';
import {
  afterPollReasoning,
  afterSubmit,
  currentReasoningEffort,
  phaseIsBusy,
  reasoningPhaseText,
  RESTART_POLL_MS,
  RESTART_TIMEOUT_MS,
  type ModelChangePhase,
} from './node-codex-reasoning';
import { modelControlAvailability } from './node-model-change';
import { colors, spacing, radius, type as typeScale } from './theme';

export default function NodeCodexReasoningSection({ cfg, node }: { cfg: HubConfig; node: HubNode }) {
  const [view, setView] = useState<NodeConfigRead | null | undefined>(undefined);
  const [readFailed, setReadFailed] = useState(false);
  const [phase, setPhase] = useState<ModelChangePhase>({ kind: 'idle' });
  const submitted = useRef<PendingCodexChange | null>(null);

  const reload = useCallback(async () => {
    try {
      const v = await fetchNodeConfig(cfg, node.node_id);
      if (v && v.node_id !== node.node_id) return null;
      setView(v);
      setReadFailed(false);
      return v;
    } catch {
      setReadFailed(true);
      return null;
    }
  }, [cfg, node.node_id]);

  useEffect(() => { void reload(); }, [reload]);

  const requested = phase.kind === 'restarting' ? phase.requested : null;
  const baseRevision = phase.kind === 'restarting' ? phase.baseRevision : null;
  const phaseHot = phase.kind === 'restarting' ? phase.hot : undefined;

  useEffect(() => {
    if (requested === null || baseRevision === null) return;
    let active = true;
    let current: Extract<ModelChangePhase, { kind: 'restarting' }> = { kind: 'restarting', requested, baseRevision, polls: 0, hot: phaseHot };
    let timer: ReturnType<typeof setTimeout>;
    const deadline = Date.now() + RESTART_TIMEOUT_MS;
    const expire = () => {
      if (!active) return;
      active = false;
      clearTimeout(timer);
      setPhase({ kind: 'timeout', requested });
    };
    const deadlineTimer = setTimeout(expire, RESTART_TIMEOUT_MS);
    const tick = async () => {
      if (!active) return;
      if (Date.now() >= deadline) { expire(); return; }
      let v: NodeConfigRead | null = null;
      let failed = false;
      try { v = await fetchNodeConfig(cfg, node.node_id); } catch { failed = true; }
      if (!active) return;
      const status = submitted.current ? codexChangeStatus(v, submitted.current) : 'pending';
      if (!failed && v && status !== 'pending') setView(v);
      setReadFailed(failed);
      const next: ModelChangePhase = status === 'rejected'
        ? { kind: 'error', message: '节点未应用这次设置，已刷新当前档位。' }
        : status === 'superseded' ? { kind: 'conflict' }
          : afterPollReasoning(current, status === 'applied' ? v : null);
      setPhase(next);
      if (next.kind === 'restarting') {
        current = next;
        timer = setTimeout(tick, RESTART_POLL_MS);
      } else {
        active = false;
        clearTimeout(deadlineTimer);
      }
    };
    timer = setTimeout(tick, RESTART_POLL_MS);
    return () => { active = false; clearTimeout(timer); clearTimeout(deadlineTimer); };
  }, [requested, baseRevision, phaseHot, cfg, node.node_id]);

  const codexHotCapable = view?.codex_hot_config_capable === true
    || node.codex_hot_config_capable === true
    || (node.config_snapshot as Record<string, unknown> | null | undefined)?.codex_hot_config_capable === true;
  const availability = modelControlAvailability(view === undefined ? null : view, { hotModel: codexHotCapable });
  const busy = phaseIsBusy(phase);
  const current = currentReasoningEffort(view === undefined ? null : view);
  const activeModel = view?.model ?? node.model ?? null;
  const effortChoices = codexEffortsForModel(
    activeModel,
    view?.codex_model_efforts ?? node.codex_model_efforts,
    current,
  );

  const pick = async (effort: CodexReasoningEffort) => {
    if (!view || view.node_id !== node.node_id || busy || effort === current || !effortChoices.includes(effort)) return;
    setPhase({ kind: 'submitting', requested: effort });
    const res = await updateNodeConfig(cfg, {
      nodeId: node.node_id,
      baseRevision: view.config_revision,
      patch: { flags: { modelReasoningEffort: effort } },
    });
    const hot = res.ok && res.apply_mode ? res.apply_mode === 'hot' : codexHotCapable;
    submitted.current = res.ok ? { nodeId: node.node_id, revision: view.config_revision,
      updateId: res.update_id, target: { effort }, hot } : null;
    const next = afterSubmit(effort, view.config_revision, res, current, { hot });
    if (next.kind === 'conflict') void reload();
    setPhase(next);
  };

  return (
    <View style={{ paddingTop: spacing.xl }} testID="node-codex-reasoning-section">
      <Text style={{ color: colors.textMuted, fontSize: typeScale.small, marginBottom: spacing.sm }}>思考程度</Text>
      <View style={{ backgroundColor: colors.card, borderRadius: radius.surface, padding: spacing.lg, gap: spacing.md }}>
        <Text style={{ color: colors.textMuted, fontSize: typeScale.small, lineHeight: 18 }}>
          {codexHotCapable
            ? '对这个节点的下一轮对话生效，正在执行的任务不变。'
            : '更改设置需要重启节点，请先确认当前任务已完成。'}
        </Text>
        {readFailed && view === undefined ? (
          <Text style={{ color: colors.failed, fontSize: typeScale.small }}>
            读取节点配置失败。<Text style={{ color: colors.accent }} onPress={() => void reload()}>重试</Text>
          </Text>
        ) : null}
        {!availability.enabled ? (
          <Text style={{ color: colors.textMuted, fontSize: typeScale.small, lineHeight: 18 }}>{availability.hint}</Text>
        ) : (
          <CodexEffortSelector key={node.node_id + ':' + activeModel} id="node-reasoning-effort" active={current}
            choices={effortChoices} disabled={busy} hot={codexHotCapable} onPick={effort => void pick(effort)} />
        )}
        {busy ? <ActivityIndicator size="small" color={colors.accent} style={{ alignSelf: 'flex-start' }} /> : null}
        {phase.kind !== 'idle' ? (
          <Text
            testID="node-reasoning-phase"
            style={{
              color: phase.kind === 'applied' ? colors.running : phase.kind === 'error' || phase.kind === 'timeout' || phase.kind === 'conflict' ? colors.failed : colors.textMuted,
              fontSize: typeScale.small,
              lineHeight: 18,
            }}
          >
            {reasoningPhaseText(phase)}
          </Text>
        ) : null}
      </View>
    </View>
  );
}
