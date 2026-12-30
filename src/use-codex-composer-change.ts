import { useEffect, useMemo, useRef, useState } from 'react';
import { fetchNodeConfig, updateNodeConfig, type HubConfig, type NodeConfigRead } from './api';
import { codexChangeStatus, formatCodexChangeNotice, type CodexChange, type PendingCodexChange } from './codex-reasoning-effort';
import { isUncertainNodeConfigWriteResult } from './composer-variant-state';
import { t } from './i18n';

type State = {
  scope: object;
  before: NodeConfigRead;
  pending?: PendingCodexChange;
  reading?: boolean;
  notice?: string;
};

// The chat owns the pending operation, not either sheet. Dismissing a sheet
// never cancels verification or allows a second mutation. No background timer
// survives a confirmed change, navigation to another node, or account change.
export function useCodexComposerChange(cfg: HubConfig, session: object, nodeId: string | null,
  onReadback: (view: NodeConfigRead) => void) {
  const scope = useMemo(() => ({}), [session, cfg.token, nodeId]);
  const [state, setState] = useState<State | null>(null);
  const current = state?.scope === scope ? state : null;
  const lock = useRef<object | null>(null);
  const latest = useRef(scope);
  latest.current = scope;
  useEffect(() => () => { if (lock.current === scope) lock.current = null; }, [scope]);

  async function change(view: NodeConfigRead, hot: boolean, target?: CodexChange) {
    if (!nodeId || view.node_id !== nodeId || latest.current !== scope || lock.current === scope) return;
    if (target && current?.pending) return;
    const before = current?.before && !target ? current.before : view;
    let expected: PendingCodexChange | undefined = target
      ? { nodeId, revision: before.config_revision, hot, target } : current?.pending;
    if (!expected) return;
    const live = () => lock.current === scope && latest.current === scope;
    lock.current = scope;
    setState({ scope, before, pending: expected, reading: true });
    try {
      if (target) {
        const patch = 'model' in target ? { model: target.model } : { flags: { modelReasoningEffort: target.effort } };
        const res = await updateNodeConfig(cfg, { nodeId, baseRevision: before.config_revision, patch });
        if (!live()) return;
        if (!res.ok && !isUncertainNodeConfigWriteResult(res)) {
          if (res.conflict) {
            const fresh = await fetchNodeConfig(cfg, nodeId).catch(() => null);
            if (!live()) return;
            if (fresh?.node_id === nodeId) onReadback(fresh);
          }
          setState({ scope, before, notice: res.conflict ? t('chat.modelPicker.conflict')
            : t('chat.modelPicker.failed', { message: res.error }) });
          return;
        }
        if (res.ok) {
          expected = { ...expected, updateId: res.update_id, hot: res.apply_mode ? res.apply_mode === 'hot' : hot };
        }
      }
      for (const delay of target ? [260, 570, 1050, 1650] : [0]) {
        if (delay) await new Promise(resolve => setTimeout(resolve, delay));
        if (!live()) return;
        const fresh = await fetchNodeConfig(cfg, nodeId).catch(() => null);
        if (!live()) return;
        const status = codexChangeStatus(fresh, expected);
        if (!fresh || status === 'pending' || (status === 'superseded' && target)) continue;
        onReadback(fresh);
        setState(status === 'applied' ? null : { scope, before, notice: formatCodexChangeNotice(
          status,
          fresh.last_update?.error,
          {
            notApplied: () => t('chat.persist.notApplied'),
            notAppliedWithReason: reason => t('chat.persist.notAppliedReason', { reason }),
            conflict: () => t('chat.modelPicker.conflict'),
          },
        ) });
        return;
      }
    } catch {
      // A possibly delivered change is read-only until the user refreshes.
    } finally {
      if (live()) {
        lock.current = null;
        setState(prev => prev?.scope === scope && prev.reading ? { scope, before, pending: expected } : prev);
      }
    }
  }
  return { busy: !!current?.reading, pending: !!current?.pending, notice: current?.notice,
    before: current?.pending ? current.before : null, change };
}

export type CodexComposerChange = ReturnType<typeof useCodexComposerChange>;
