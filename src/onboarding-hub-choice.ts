// #6929 / #6938 (parent #6926 / #6927 / #6925) — First-run Hub choice state machine, v1 error mapper & cloud onboarding API.
import { parseRetryAfterMs } from './login-flow';
import { validateNewUser } from './user-admin';
export const CLOUD_HUB_URL = 'https://cloud.anet.sh';
export const CLOUD_HUB_HOST = 'cloud.anet.sh';

export type LocalTunnelState = 'off' | 'connecting' | 'online' | 'reconnecting' | 'sleeping' | 'error';
export type LocalTunnelTier = 'free' | 'pro' | 'team';
export type HubCapabilities = { ok: true; cloud_mode: boolean; self_register: boolean; turnstile_required: boolean; plan_upsell_url: string | null };
export type CloudQuotaSummary = {
  tier: LocalTunnelTier; nodes_used: number; nodes_limit: number;
  storage_used_bytes: number; storage_limit_bytes: number; tasks_today?: number; tasks_daily_limit?: number;
};

export type OnboardingPlatform = 'desktop' | 'mobile' | 'web';
export type OnboardingHubChoice = 'cloud' | 'local' | 'custom';
export type OnboardingStep = 'choose' | 'cloud_auth' | 'local_boot' | 'mobile_scan' | 'custom_login';
export type OnboardingErrorCode =
  | 'pair_expired' | 'pair_used' | 'pair_disabled' | 'rate_limited'
  | 'tunnel_offline' | 'tunnel_disconnected' | 'username_taken'
  | 'weak_password' | 'registration_closed' | 'quota_exceeded' | 'turnstile_required'
  | 'network_unreachable' | 'unknown';

export type OnboardingChoiceState = {
  platform: OnboardingPlatform;
  step: OnboardingStep;
  choice: OnboardingHubChoice | null;
  cloudMode: 'register' | 'login';
  advancedExpanded: boolean;
  errorCode: OnboardingErrorCode | null;
  retryAfterMs?: number;
};

export type OnboardingChoiceAction =
  | { type: 'select'; choice: OnboardingHubChoice }
  | { type: 'set_cloud_mode'; mode: 'register' | 'login' }
  | { type: 'toggle_advanced' }
  | { type: 'set_error'; code: OnboardingErrorCode; retryAfterMs?: number }
  | { type: 'clear_error' }
  | { type: 'back' };

export type OnboardingOptionDescriptor = {
  choice: 'cloud' | 'local';
  recommended: boolean;
  actionKind: 'open_cloud_auth' | 'start_local_hub' | 'scan_qr';
};

export const createInitialOnboardingState = (platform: OnboardingPlatform): OnboardingChoiceState => (
  { platform, step: 'choose', choice: null, cloudMode: 'register', advancedExpanded: false, errorCode: null }
);

export const onboardingOptionsFor = (platform: OnboardingPlatform): readonly OnboardingOptionDescriptor[] => [
  { choice: 'cloud', recommended: true, actionKind: 'open_cloud_auth' },
  { choice: 'local', recommended: false, actionKind: platform === 'desktop' ? 'start_local_hub' : 'scan_qr' },
];

export function reduceOnboardingChoice(state: OnboardingChoiceState, action: OnboardingChoiceAction): OnboardingChoiceState {
  switch (action.type) {
    case 'select': {
      const step: OnboardingStep = action.choice === 'cloud' ? 'cloud_auth'
        : action.choice === 'custom' ? 'custom_login'
          : state.platform === 'desktop' ? 'local_boot' : 'mobile_scan';
      return { ...state, step, choice: action.choice, advancedExpanded: action.choice === 'custom' ? true : state.advancedExpanded, errorCode: null, retryAfterMs: undefined };
    }
    case 'set_cloud_mode': return { ...state, cloudMode: action.mode, errorCode: null, retryAfterMs: undefined };
    case 'toggle_advanced': return { ...state, advancedExpanded: !state.advancedExpanded };
    case 'set_error': return { ...state, errorCode: action.code, retryAfterMs: action.retryAfterMs };
    case 'clear_error': return { ...state, errorCode: null, retryAfterMs: undefined };
    case 'back': return { ...state, step: 'choose', choice: null, errorCode: null, retryAfterMs: undefined };
  }
}

export function targetHubUrlForChoice(choice: OnboardingHubChoice, customUrl?: string): string | null {
  if (choice === 'cloud') return CLOUD_HUB_URL;
  return choice === 'custom' ? (customUrl?.trim() || null) : null;
}

export function classifyPairRedeemError(status: number, errorCode?: string | null): OnboardingErrorCode {
  const c = (errorCode ?? '').trim().toLowerCase();
  if (status === 0) return 'network_unreachable';
  if (c === 'pair_expired' || status === 410) return 'pair_expired';
  if (c === 'pair_used' || status === 409) return 'pair_used';
  if (c === 'pair_disabled' || status === 403) return 'pair_disabled';
  if (c === 'rate_limited' || status === 429) return 'rate_limited';
  if (c === 'tunnel_disconnected') return 'tunnel_disconnected';
  if (c === 'tunnel_offline' || status === 502 || status === 503) return 'tunnel_offline';
  return 'unknown';
}

export function classifyCloudRegisterError(status: number, errorCode?: string | null): OnboardingErrorCode {
  const c = (errorCode ?? '').trim().toLowerCase();
  if (status === 0) return 'network_unreachable';
  if (c === 'turnstile_required' || c === 'captcha_required') return 'turnstile_required';
  if (c === 'quota_exceeded') return 'quota_exceeded';
  if (c === 'username_taken') return 'username_taken';
  if (c === 'weak_password') return 'weak_password';
  if (c === 'rate_limited') return 'rate_limited';
  if (c === 'registration_closed') return 'registration_closed';
  if (status === 409) return 'username_taken';
  if (status === 429) return 'rate_limited';
  if (status === 403) return 'registration_closed';
  if (status === 400) return 'weak_password';
  return 'unknown';
}

const ERROR_COPY: Record<OnboardingErrorCode, { zh: [string, string]; en: [string, string]; retryable: boolean }> = {
  pair_expired: { zh: ['二维码已过期', '配对二维码仅在几分钟内有效，请在电脑端刷新二维码后再扫一次。'], en: ['QR code expired', 'Pairing codes expire quickly. Refresh the QR code on your computer and scan again.'], retryable: true },
  pair_used: { zh: ['这个二维码已经用过了', '每个配对二维码只能使用一次，请在电脑端重新生成后再扫。'], en: ['QR code already used', 'Each pairing code can only be used once. Generate a fresh code on your computer.'], retryable: true },
  pair_disabled: { zh: ['电脑端已关闭远程访问', '请在电脑端打开「开启手机远程访问」开关后再试。'], en: ['Remote access is turned off', 'Turn on Phone Remote Access on your computer and try again.'], retryable: true },
  rate_limited: { zh: ['操作太频繁了', '请稍等片刻后再试。'], en: ['Too many attempts', 'Please wait a moment and try again.'], retryable: true },
  tunnel_offline: { zh: ['暂时连不上你的电脑', '电脑可能已休眠或关闭了远程访问。唤醒电脑并保持 ANet 打开后点击重试。'], en: ['Cannot reach your computer', 'Your computer may be asleep or remote access is off. Wake it with ANet open, then retry.'], retryable: true },
  tunnel_disconnected: { zh: ['电脑连接刚刚断开', '电脑正在重连网络，请稍等几秒后点击重试。'], en: ['Computer connection dropped', 'Your computer is reconnecting. Wait a few seconds and retry.'], retryable: true },
  username_taken: { zh: ['这个用户名已被使用', '请换一个用户名，或者切换到「已有账号登录」。'], en: ['Username is already taken', 'Choose another username, or switch to Sign in.'], retryable: false },
  weak_password: { zh: ['密码强度不够', '请设置至少 8 位且包含字母与数字的密码。'], en: ['Password is too weak', 'Use at least 8 characters with letters and numbers.'], retryable: false },
  registration_closed: { zh: ['暂未开放新用户注册', '请稍后再试，或使用已有账号登录。'], en: ['Sign-ups are temporarily paused', 'Try again later, or sign in with an existing account.'], retryable: false },
  quota_exceeded: { zh: ['当前免费额度已满', '可先清理闲置设备，或升级 ANet Plan Pro 解锁更高配额。'], en: ['Free tier limit reached', 'Remove an unused device or upgrade to ANet Plan Pro for higher limits.'], retryable: false },
  turnstile_required: { zh: ['需要完成人机验证', '官方云当前启用了安全人机验证，请稍后重试或先在网页端完成验证后登录。'], en: ['Human verification required', 'Official Cloud requires human verification right now. Please retry shortly or verify in your browser first.'], retryable: true },
  network_unreachable: { zh: ['当前网络不可用', '请检查手机或电脑的 5G / Wi-Fi 连接后点击重试。'], en: ['No network connection', 'Check your 5G or Wi-Fi connection and tap Retry.'], retryable: true },
  unknown: { zh: ['暂时未能完成连接', '请稍等片刻后重试；如持续失败，请确认电脑端已打开 ANet。'], en: ['Could not connect right now', 'Wait a moment and try again. Make sure ANet is open on your computer.'], retryable: true },
};

export function describeOnboardingError(
  code: OnboardingErrorCode,
  lang: 'zh' | 'en',
  opts: { retryAfterMs?: number } = {},
): { code: OnboardingErrorCode; title: string; guidance: string; retryable: boolean } {
  const entry = ERROR_COPY[code] ?? ERROR_COPY.unknown;
  const [title, base] = lang === 'en' ? entry.en : entry.zh;
  let guidance = base;
  if (code === 'rate_limited' && opts.retryAfterMs && opts.retryAfterMs > 0) {
    const secs = Math.max(1, Math.ceil(opts.retryAfterMs / 1000));
    guidance = lang === 'en' ? `Please wait about ${secs}s and try again.` : `请等待约 ${secs} 秒后再试。`;
  }
  return { code, title, guidance, retryable: entry.retryable };
}

export type CloudFetchLike = (input: string, init?: { method?: string; headers?: Record<string, string>; body?: string; signal?: AbortSignal }) => Promise<{
  ok: boolean; status: number; headers?: { get?: (k: string) => string | null }; text: () => Promise<string>;
}>;

export type CloudRegisterResult =
  | { ok: true; cfg: { serverUrl: string; token: string; username: string; networkId?: string } }
  | { ok: false; code: OnboardingErrorCode; retryAfterMs?: number; validationKey?: string; detail?: string };

const FALLBACK_CAPS: HubCapabilities = { ok: true, cloud_mode: true, self_register: true, turnstile_required: false, plan_upsell_url: null };

export async function probeCloudCapabilities(hubUrl: string = CLOUD_HUB_URL, fetcher: CloudFetchLike = globalThis.fetch): Promise<HubCapabilities | null> {
  const ctrl = new AbortController(), timer = setTimeout(() => ctrl.abort(), 6_000);
  try {
    const res = await fetcher(`${hubUrl}/api/hub/capabilities`, { method: 'GET', signal: ctrl.signal });
    if (res.status === 404 || res.status === 405) return { ...FALLBACK_CAPS };
    if (!res.ok) return null;
    const text = await res.text();
    const d = text ? JSON.parse(text) as Record<string, unknown> : null;
    if (!d || typeof d !== 'object') return null;
    return {
      ok: true, cloud_mode: Boolean(d.cloud_mode), self_register: d.self_register !== false,
      turnstile_required: Boolean(d.turnstile_required), plan_upsell_url: typeof d.plan_upsell_url === 'string' ? d.plan_upsell_url : null,
    };
  } catch { return null; } finally { clearTimeout(timer); }
}

export async function submitCloudRegister(input: {
  username: string; password: string; clientLabel?: string; hubUrl?: string;
  fetcher?: CloudFetchLike; resolveNetworkId?: (cfg: { serverUrl: string; token: string }) => Promise<string | undefined>;
}): Promise<CloudRegisterResult> {
  const hubUrl = input.hubUrl ?? CLOUD_HUB_URL, u = input.username.trim();
  const problem = validateNewUser({ username: u, password: input.password });
  if (problem === 'password') return { ok: false, code: 'weak_password' };
  if (problem) return { ok: false, code: 'unknown', validationKey: `users.err.${problem}` };
  const ctrl = new AbortController(), timer = setTimeout(() => ctrl.abort(), 12_000);
  try {
    const res = await (input.fetcher ?? globalThis.fetch)(`${hubUrl}/api/auth/register`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, signal: ctrl.signal,
      body: JSON.stringify({ username: u, password: input.password, ...(input.clientLabel ? { client_label: input.clientLabel } : {}) }),
    });
    const retryHeader = res.headers?.get?.('retry-after') ?? res.headers?.get?.('Retry-After') ?? null;
    const text = await res.text();
    let data: Record<string, unknown> | null = null;
    try { data = text ? JSON.parse(text) as Record<string, unknown> : null; } catch { data = null; }
    if (!res.ok || data?.ok === false) {
      const errorCode = typeof data?.error === 'string' ? data.error : undefined;
      return { ok: false, code: classifyCloudRegisterError(res.status, errorCode), retryAfterMs: parseRetryAfterMs(data?.retry_after_ms, retryHeader), detail: errorCode };
    }
    const token = String(data?.token ?? data?.user_token ?? data?.access_token ?? '');
    if (!token) return { ok: false, code: 'unknown' };
    const inlineNet = typeof data?.default_network_id === 'string' ? data.default_network_id
      : typeof data?.network_id === 'string' ? data.network_id : undefined;
    const cfg = { serverUrl: hubUrl, token, username: u, ...(inlineNet ? { networkId: inlineNet } : {}) };
    if (!cfg.networkId && input.resolveNetworkId) cfg.networkId = await input.resolveNetworkId(cfg).catch(() => undefined);
    return { ok: true, cfg };
  } catch { return { ok: false, code: 'network_unreachable' }; } finally { clearTimeout(timer); }
}
