import { compareVersions } from './android-update-core';
import { maskAgyAccount, parseValidIsoMs, type AgyQuotaSnapshot } from './agy-quota-model';
import type { AgyLoginDisplayState } from './chat-info-model';
import type { t } from './i18n';

// agent-network #4165. This is the node's version, not the Hub, daemon or app version.
export const AGY_ACCOUNT_MIN_VERSION = '2.5.4';

/** An account switch can finish before the next quota heartbeat arrives. Compare
 * two observations from the same node, never the phone's clock to the server's. */
export function agyAccountView(
  state: AgyLoginDisplayState,
  snapshot: AgyQuotaSnapshot | null,
  version: string | null | undefined,
  previousObservation: string | null,
  tr: typeof t,
) {
  const previousMs = parseValidIsoMs(previousObservation);
  const waiting = previousMs !== null && (parseValidIsoMs(snapshot?.observed_at) ?? 0) <= previousMs;
  const quota = waiting ? null : snapshot;
  const login = quota?.status === 'needs_login' ? 'needs_login' : state;
  const account = login === 'logged_in' && quota?.status === 'ok' ? maskAgyAccount(quota.account) : null;
  const current = /^v?(\d+\.\d+\.\d+)(?:-preview\.\d+)?$/.exec(version?.trim() ?? '')?.[1];
  const detail = login !== 'logged_in' ? tr(`chat.info.agyLoginState.${login}`)
    : account ?? (waiting ? tr('chat.info.agyUpdating')
    : current && compareVersions(current, AGY_ACCOUNT_MIN_VERSION) === -1
      ? tr('chat.info.agyUpgrade', { current, minimum: AGY_ACCOUNT_MIN_VERSION })
      : tr('chat.info.agyUnreported'));
  return {
    state: login,
    detail,
    account,
    // The expanded quota card must not reveal a previous account after sign-out.
    quota: quota?.account && !account ? { ...quota, account: null } : quota,
  };
}
