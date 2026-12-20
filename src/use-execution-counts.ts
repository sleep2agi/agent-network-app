import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { fetchExecutionCounts, type HubConfig } from './api';
import { executionWake, readExecution, type ObservedExecution } from './execution-counts';
import { subscribeHubTraffic } from './reply-wake';

/** Existing chat/Studio reads provide the first snapshot and recovery after missed SSE.
 * The shared stream wakes a counts-only read on transitions, never one request per step. */
export function useExecutionCounts(cfg: HubConfig, target: string | null, enabled = true) {
  const scope = useMemo(() => ({ issued: 0, applied: 0 }),
    [cfg.profileId, cfg.serverUrl, cfg.networkId, cfg.token, target, enabled]);
  const current = useRef(scope);
  current.current = scope;
  const [sample, setSample] = useState<{ scope: typeof scope; value: ObservedExecution } | null>(null);
  const value = enabled && sample?.scope === scope ? sample.value : null;
  const net = value?.network_id;
  const begin = useCallback(() => {
    const seq = ++scope.issued;
    return (raw: unknown, network = cfg.networkId) => {
      if (!enabled || current.current !== scope || seq < scope.applied) return;
      scope.applied = seq;
      const summary = readExecution(raw, network, target);
      setSample(summary ? { scope, value: { ...summary, observedAt: Date.now() } } : null);
    };
  }, [scope, target, cfg.networkId, enabled]);

  useEffect(() => {
    if (!value) return;
    const expiry = setTimeout(() => setSample(s => s?.value === value ? null : s), 45_000);
    return () => clearTimeout(expiry);
  }, [value]);

  useEffect(() => {
    if (!net || !enabled) return;
    const scoped = { ...cfg, networkId: net };
    const needed = executionWake(target);
    let disposed = false;
    let due: ReturnType<typeof setTimeout> | undefined;
    let busy = false;
    let dirty = false;
    let last = 0;
    const request = () => {
      if (disposed || busy || due) return;
      due = setTimeout(() => {
        due = undefined;
        dirty = false;
        busy = true;
        last = Date.now();
        const accept = begin();
        fetchExecutionCounts(scoped, target)
          .then(raw => { if (!disposed) accept(raw, net); })
          .catch(() => { if (!disposed) accept(null); })
          .finally(() => { busy = false; if (dirty) request(); });
      }, Math.max(150, 1000 - (Date.now() - last)));
    };
    const unsubscribe = subscribeHubTraffic(scoped, event => {
      if (!needed(event)) return;
      dirty = true;
      request();
    });
    return () => { disposed = true; unsubscribe(); if (due) clearTimeout(due); };
  }, [begin, net, enabled, target, cfg.serverUrl, cfg.profileId, cfg.token]);

  return { value, begin };
}
