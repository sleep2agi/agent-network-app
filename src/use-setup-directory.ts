import { useEffect, useState } from 'react';
import type { HubConfig } from './api';
import { fetchAuthMe } from './user-admin-api';
import { currentNetworkRow } from './user-admin';
import { loadSetupDirectory } from './setup-provider-api';
import type { SetupDirectory } from './setup-providers';

export type SetupTool = 'providers' | 'keys';
export function useSetupDirectory(cfg: HubConfig, tool: SetupTool | null) {
  const [directory, setDirectory] = useState<SetupDirectory | null>();
  const [manager, setManager] = useState<boolean | null>(null);
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    setDirectory(undefined);
    setManager(null);
    if (tool || !cfg.networkId) return;
    const ctrl = new AbortController();
    void fetchAuthMe(cfg).then(me => {
      if (ctrl.signal.aborted) return;
      const role = currentNetworkRow(me, cfg.networkId)?.member_role;
      setManager(role === 'owner' || (!role && me.user?.role === 'admin'));
    }).catch(() => { if (!ctrl.signal.aborted) setManager(null); });
    void loadSetupDirectory(cfg, ctrl.signal).catch(() => null).then(result => {
      if (!ctrl.signal.aborted) setDirectory(result);
    });
    return () => ctrl.abort();
  }, [cfg, tool, attempt]);
  return { directory, manager, reload: () => setAttempt(n => n + 1) };
}
