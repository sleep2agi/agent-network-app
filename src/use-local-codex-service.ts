import { useLayoutEffect, useRef, useState } from 'react';
import { fetchHostSupervisors, type HostSupervisorDaemon, type HubConfig } from './api';
import { installLocalDaemon, scanLocalDaemonForHub } from './local-daemon';
import { codexServiceUpdatePlan } from './local-codex-service';
import { evaluateOperatorInstallAuth } from './runtime-install-model';
import { fetchAuthMe, forgetAuthMeFor } from './user-admin-api';

// A native install continues if the user closes the dialog. Never start a
// second one when the guide is reopened in this window.
let updating = false;
type Stage = 'idle' | 'checking' | 'updating' | 'done' | 'failed' | ReturnType<typeof codexServiceUpdatePlan>;

export function useLocalCodexService(cfg: HubConfig | undefined, host: HostSupervisorDaemon, refresh: (opts: { afterLocalRestart: AbortSignal }) => Promise<void>) {
  const [stage, setStage] = useState<Stage>('idle');
  const active = useRef<AbortController | null>(null);
  useLayoutEffect(() => {
    setStage('idle');
    return () => { active.current?.abort(); active.current = null; };
  }, [cfg?.serverUrl, cfg?.networkId, cfg?.profileId, cfg?.token, host.daemon_node_id]);

  async function check(confirmed: boolean) {
    if (!cfg || active.current) return;
    if (updating) return setStage('unknown');
    const op = active.current = new AbortController();
    setStage('checking');
    try {
      let target = host;
      if (confirmed) {
        // A role can change while the restart warning is visible.
        forgetAuthMeFor(cfg);
        const [me, hosts] = await Promise.all([fetchAuthMe(cfg), fetchHostSupervisors(cfg)]);
        if (op.signal.aborted) return;
        const selected = hosts.ok && hosts.daemons.find(d => d.daemon_node_id === host.daemon_node_id);
        if (!selected || !evaluateOperatorInstallAuth(me, cfg.networkId).allowed) return setStage('changed');
        target = selected;
      }
      // Scan through the background IPC command. The native local workspace
      // owns the session. Never forward a remote Hub credential here.
      const scan = await scanLocalDaemonForHub();
      if (op.signal.aborted) return;
      const plan = codexServiceUpdatePlan(target, cfg.serverUrl, scan);
      if (plan !== 'confirm' || !confirmed) return setStage(plan);
      if (updating) return setStage('unknown');
      updating = true;
      setStage('updating');
      try {
        const result = await installLocalDaemon();
        if (op.signal.aborted) return;
        if (!result.ok || result.nodeId !== host.daemon_node_id) return setStage('failed');
        await refresh({ afterLocalRestart: op.signal });
        if (!op.signal.aborted) setStage('done');
      } finally {
        updating = false;
      }
    } catch {
      if (!op.signal.aborted) setStage(confirmed ? 'failed' : 'unknown');
    } finally {
      if (active.current === op) active.current = null;
    }
  }

  if (!cfg) return undefined;
  const confirm = stage === 'confirm';
  return {
    stage, busy: stage === 'checking' || stage === 'updating',
    action: confirm ? 'update' : stage === 'idle' || stage === 'unknown' ? 'check' : null,
    run: () => { void check(confirm); },
    cancel: confirm ? () => setStage('idle') : undefined,
  };
}

export type LocalServiceAction = ReturnType<typeof useLocalCodexService>;
