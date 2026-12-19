/** Values in an error can include callback URLs or codes. Only these keys reach the UI. */
export function agyLoginProblem(reason: unknown, stage: 'start' | 'submit' | 'confirm') {
  const message = typeof reason === 'string' ? reason : '';
  // Only the pre-enqueue submit error identifies the broken Hub handler (#4335).
  if (stage === 'submit' && /\balias is not defined\b/i.test(message)) return 'agy.login.upgrade';
  if (/permission|forbidden|unauthorized|\b40[13]\b|not_granted|cross_network_node|权限不足|无权/i.test(message)) return 'agy.login.denied';
  if (/login_request_not_found|expired|cancelled|已过期|已失效/i.test(message)) return 'agy.login.expired';
  if (/invalid_login_code_payload|invalid_code|invalid code/i.test(message)) return 'agy.login.invalid';
  if (/request_in_flight/i.test(message)) return 'agy.login.busy';
  // After hand-off we can't tell if the node has signed in. Do not repeat the action.
  if (stage === 'confirm') return 'agy.login.submitFailed';
  if (/unknown tool|not supported|HTTP (404|501)\b|不支持节点规则文件|未返回兼容的响应|升级 Hub/i.test(message)) return 'agy.login.unavailable';
  if (stage === 'submit') return 'agy.login.submitFailed';
  if (/offline|离线/i.test(message)) return 'agy.login.offline';
  if (/timeout|timed out|超时|秒内没有.*响应/i.test(message)) return 'agy.login.timeout';
  return 'agy.login.startFailed';
}

export type AgyLoginIssue = ReturnType<typeof agyLoginProblem>;

export function agyLoginRecovery(issue: AgyLoginIssue) {
  switch (issue) {
    case 'agy.login.upgrade':
    case 'agy.login.unavailable':
      return 'hub';
    case 'agy.login.denied':
      return 'permission';
    case 'agy.login.expired':
    case 'agy.login.invalid':
      return 'renew';
    case 'agy.login.busy':
    case 'agy.login.submitFailed':
      return 'check';
    default:
      return 'retry';
  }
}

export const AGY_TERMINAL_LOGIN = 'agy login --no-browser';

// A queued code or an old account heartbeat is not a sign-in confirmation.
// Older Hubs may omit the echoed request id and operation.
export function agyLoginConfirmed(requestId: unknown, result: {
  ok?: boolean; request_id?: string; op?: string; status?: string; error?: string | null;
} | null | undefined): boolean {
  return typeof requestId === 'string' && requestId.trim().length > 0 &&
    result?.status === 'done' && !result.error && result.ok !== false &&
    (result.request_id === undefined || result.request_id === requestId) &&
    (result.op === undefined || result.op === 'agy_login_submit');
}

// A foreground refresh can temporarily omit the node. Keep the original binding
// for that case, but never transfer a live request to a different identity.
export type AgyLoginTarget = { scope: object; nodeId: string | null };
export function currentAgyLoginTarget(target: AgyLoginTarget | null, scope: object, nodeId?: string | null) {
  if (!target || target.scope !== scope) return null;
  if (nodeId && nodeId !== target.nodeId) return null;
  return target;
}

export type AgyLoginSession = {
  requestId: string;
  loginId: string;
  url: string;
  expiresAt?: number;
};

export function agyLoginSession(requestId: string, raw: unknown): AgyLoginSession | null {
  try {
    const data = typeof raw === 'string' ? JSON.parse(raw) : raw;
    // Match the node's Google OAuth origin, including for older Hub payloads.
    if (typeof data?.url !== 'string' || !/^https:\/\/accounts\.google\.com\/[^\s"'<>]+$/.test(data.url)) return null;
    if (typeof data.login_id !== 'string' || !data.login_id.trim()) return null;
    return {
      requestId,
      loginId: data.login_id,
      url: data.url,
      expiresAt: Number.isFinite(data.expires_at) ? data.expires_at : undefined,
    };
  } catch {
    return null;
  }
}
