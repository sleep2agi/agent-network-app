// 登录流纯逻辑(App战线① PR4):URL 规范化 + 失败分类。可单测。
//
// 🔴 判据(通信龙 08-18):断的是**分叉本身**——「凭据错」和「网络不可达」用户动作完全
// 不同(改密码 vs 等网络/查地址),必须结构可分(kind),不许合并成一句「登录失败」。
// witnessed-red:pre-fix 两种失败同为 {ok:false,error:<散文>},结构不可分(已录红)。

import { isLoopbackHost } from './provider-create-options';

export type LoginFailureKind =
  | 'bad-url'
  | 'unreachable'
  | 'bad-credentials'
  | 'login-locked'
  | 'rate-limited'
  | 'server-error';

export interface LoginFailureCopy {
  /** 发生了什么(人话) */
  what: string;
  /** 下一步做什么 */
  next: string;
}

// 每种失败:说清楚发生了什么 + 下一步做什么(不许「出错了请重试」)。
// UI 断言用 kind/testID(结构),不耦合这些文案——文案可改,分叉不可合并。
export const LOGIN_FAILURE_COPY: Record<LoginFailureKind, LoginFailureCopy> = {
  'bad-url': {
    what: 'Hub 地址格式不对',
    next: '请填 Hub 地址，例如 https://hub.example.com。省略协议时默认使用 HTTPS。',
  },
  unreachable: {
    what: '连不上 Hub',
    next: '核对地址和端口。连接内网 Hub 时，先连上同一局域网或团队 VPN。',
  },
  'bad-credentials': {
    what: '用户名或密码不对',
    next: '请用这个 Hub 的账号登录。忘记密码可以联系管理员。',
  },
  'login-locked': {
    what: '密码连续输错过多，已暂时锁定',
    next: '请稍后再试，并确认输入的是该 Hub 对应的密码。忘记密码可以联系管理员。',
  },
  'rate-limited': {
    what: '登录请求过于频繁',
    next: '请稍等片刻后再试。',
  },
  'server-error': {
    what: 'Hub 响应异常',
    next: '请确认填的是 Hub 地址。如果地址正确，请稍后重试或联系管理员。',
  },
};

const EN_LOGIN_FAILURE_COPY: Record<LoginFailureKind, LoginFailureCopy> = {
  'bad-url': { what: 'Check the Hub URL', next: 'Enter an address such as https://hub.example.com. HTTPS is the default.' },
  unreachable: { what: 'Cannot reach the Hub', next: 'Check the address and port. For a private Hub, join the same local network or your team VPN.' },
  'bad-credentials': { what: 'Incorrect username or password', next: 'Use the account for this Hub. Ask your admin if you forgot your password.' },
  'login-locked': {
    what: 'Too many incorrect password attempts',
    next: 'This account is temporarily locked. Wait a moment, confirm you are using the password for this Hub, and try again.',
  },
  'rate-limited': {
    what: 'Too many login requests',
    next: 'Please wait a moment before trying to sign in again.',
  },
  'server-error': { what: 'Unexpected Hub response', next: 'Check that the address points to a Hub, then try again or contact your admin.' },
};

/** 解析 Hub 返回的 retry_after_ms 或 HTTP Retry-After 响应头（秒数 / HTTP-date），返回正毫秒数。 */
export function parseRetryAfterMs(
  bodyRetryAfterMs?: unknown,
  retryAfterHeader?: string | null,
  now = Date.now(),
): number | undefined {
  if (typeof bodyRetryAfterMs === 'number' && Number.isFinite(bodyRetryAfterMs) && bodyRetryAfterMs > 0) {
    return Math.ceil(bodyRetryAfterMs);
  }
  if (typeof bodyRetryAfterMs === 'string' && /^\d+(\.\d+)?$/.test(bodyRetryAfterMs.trim())) {
    const parsed = Number(bodyRetryAfterMs.trim());
    if (Number.isFinite(parsed) && parsed > 0) return Math.ceil(parsed);
  }
  const rawHeader = typeof retryAfterHeader === 'string' ? retryAfterHeader.trim() : '';
  if (!rawHeader) return undefined;
  if (/^\d+(\.\d+)?$/.test(rawHeader)) {
    const seconds = Number(rawHeader);
    if (Number.isFinite(seconds) && seconds > 0) return Math.ceil(seconds * 1000);
    return undefined;
  }
  const timestamp = Date.parse(rawHeader);
  if (Number.isFinite(timestamp) && timestamp > now) {
    return Math.ceil(timestamp - now);
  }
  return undefined;
}

/** 将剩余锁定/限流毫秒数格式化为清晰的人话等待时长（同时给出可读分/秒与精确秒数）。 */
export function formatLoginRetryWait(retryAfterMs: number | undefined, en: boolean): string | null {
  if (typeof retryAfterMs !== 'number' || !Number.isFinite(retryAfterMs) || retryAfterMs <= 0) return null;
  const secs = Math.max(1, Math.ceil(retryAfterMs / 1000));
  if (secs < 60) {
    return en ? `about ${secs} ${secs === 1 ? 'second' : 'seconds'}` : `约 ${secs} 秒`;
  }
  const mins = Math.floor(secs / 60);
  const rem = secs % 60;
  if (rem === 0) {
    return en
      ? `about ${mins} ${mins === 1 ? 'minute' : 'minutes'} (${secs}s)`
      : `约 ${mins} 分钟（${secs} 秒）`;
  }
  return en
    ? `about ${mins}m ${rem}s (${secs}s)`
    : `约 ${mins} 分 ${rem} 秒（${secs} 秒）`;
}

export function loginFailureCopy(kind: LoginFailureKind, en: boolean, retryAfterMs?: number): LoginFailureCopy {
  const base = (en ? EN_LOGIN_FAILURE_COPY : LOGIN_FAILURE_COPY)[kind];
  const wait = formatLoginRetryWait(retryAfterMs, en);
  if (!wait) return base;
  if (kind === 'login-locked') {
    return {
      what: base.what,
      next: en
        ? `This account is temporarily locked. Please wait ${wait} before trying again, and confirm you are using the password for this Hub.`
        : `请等待${wait}后再试，并确认输入的是该 Hub 对应的密码。`,
    };
  }
  if (kind === 'rate-limited') {
    return {
      what: base.what,
      next: en
        ? `Please wait ${wait} before trying to sign in again.`
        : `请等待${wait}后再重试登录。`,
    };
  }
  return base;
}

/** 规范化服务器地址:trim、自动补 https://、去尾斜杠;不合法 → bad-url。 */
export function normalizeServerUrl(raw: string): { ok: true; url: string } | { ok: false; kind: 'bad-url' } {
  let u = (raw || '').trim();
  if (!u) return { ok: false, kind: 'bad-url' };
  if (/\s/.test(u)) return { ok: false, kind: 'bad-url' };
  if (!/^https?:\/\//i.test(u)) u = `https://${u}`; // 用户常漏协议——补上而不是报错
  u = u.replace(/\/+$/, '');
  try {
    const parsed = new URL(u);
    // WHATWG URL 对垃圾宿主名过于宽容(https://ht!tp… 也能 parse)——宿主名限
    // 域名/IP 合法字符集(测试「纯垃圾 → bad-url」钉着这条)。
    if (!parsed.hostname || !['http:', 'https:'].includes(parsed.protocol)) return { ok: false, kind: 'bad-url' };
    // IPv6 字面量宿主名(WHATWG 会保留方括号)。
    //
    // 🔴 这里刻意**不**写成「转义左方括号 + 紧跟一个字符类」的那种正则:仓库的
    // scrub 门按「连续两个左方括号」找 memory slug,而那种写法在源码里恰好produce
    // 出那两个字符 —— 一条完全合法的 IPv6 正则会被判成 slug 泄漏。PR #34 就是这么
    // 把 main 弄红的。拆成「先去掉方括号、再验里面」既躲开误判,也更好读。
    //
    //(这条注释本身也不能带上那个序列 —— 第一版注释就因为举例说明而自己触发了
    // 同一道门。解释一个陷阱的文字掉进那个陷阱,今晚已经是第三次。)
    const host = parsed.hostname;
    const v6 = host.startsWith('[') && host.endsWith(']') && /^[0-9a-f:]+$/i.test(host.slice(1, -1));
    if (!/^[a-z0-9.-]+$/i.test(host) && !v6) return { ok: false, kind: 'bad-url' };
  } catch {
    return { ok: false, kind: 'bad-url' };
  }
  return { ok: true, url: u };
}

/** Advisory only. Keep local test Hubs, tunnels and ordinary sign-in available. */
export function showPhoneLoopbackHint(raw: string, os: string): boolean {
  if (os !== 'android' && os !== 'ios') return false;
  const normalized = normalizeServerUrl(raw);
  return normalized.ok && isLoopbackHost(new URL(normalized.url).hostname.replace(/\.$/, ''));
}

/** 把 login() 的失败原料分类成 kind。
 *  network=fetch 抛了(连接拒绝/DNS/超时) → unreachable;
 *  errorCode === 'login_locked' → login-locked(连续输错密码触发 Hub 账号临时锁定);
 *  HTTP 429 或 errorCode === 'rate_limited' → rate-limited(请求过于频繁限流);
 *  HTTP 401/403 → bad-credentials(服务器活着且明确拒了凭据);
 *  其余(5xx/非 JSON/空响应/缺 token)→ server-error。 */
export function classifyLoginFailure(
  network: boolean,
  status: number | null,
  errorCode?: string | null,
): LoginFailureKind {
  if (network) return 'unreachable';
  const code = (errorCode ?? '').trim().toLowerCase();
  if (code === 'login_locked') return 'login-locked';
  if (status === 429 || code === 'rate_limited') return 'rate-limited';
  if (status === 401 || status === 403) return 'bad-credentials';
  return 'server-error';
}
