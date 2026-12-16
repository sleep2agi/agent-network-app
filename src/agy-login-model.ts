/** Values in an error can include callback URLs or codes. Only these keys reach the UI. */
export function agyLoginProblem(reason: unknown, stage: 'start' | 'submit') {
  const message = typeof reason === 'string' ? reason : '';
  if (/alias is not defined|unknown tool|not supported|不支持节点规则文件|升级 Hub/i.test(message)) return 'agy.login.upgrade';
  if (/expired|cancelled|已过期|已失效/i.test(message)) return 'agy.login.expired';
  if (/invalid_code|invalid code/i.test(message)) return 'agy.login.invalid';
  if (/permission|forbidden|unauthorized|401|403|权限不足|无权/i.test(message)) return 'agy.login.denied';
  if (/offline|timeout|timed out|离线|超时/i.test(message)) return 'agy.login.timeout';
  return stage === 'start' ? 'agy.login.startFailed' : 'agy.login.submitFailed';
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
