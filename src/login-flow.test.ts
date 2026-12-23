// 纯逻辑单测(bun/node 可跑)。run: bun src/login-flow.test.ts
// 登录失败分类+URL 规范化(App战线① PR4)。断的是分叉本身,不耦合文案(通信龙 08-18)。
import http from 'node:http';
import { readFileSync } from 'node:fs';
import {
  classifyLoginFailure,
  formatLoginRetryWait,
  LOGIN_FAILURE_COPY,
  loginFailureCopy,
  normalizeServerUrl,
  parseRetryAfterMs,
  showPhoneLoopbackHint,
  type LoginFailureKind,
} from './login-flow';
import { login } from './api';

let p = 0, t = 0;
const ck = (n: string, c: boolean) => { t++; if (c) { p++; console.log('✅', n); } else console.log('❌', n); };

ck('phone flags loopback URLs even without a scheme',
  ['localhost:9200', 'HTTP://LOCALHOST.:9200', 'http://127.0.0.1:9200', 'https://[::1]/'].every(url =>
    showPhoneLoopbackHint(url, 'android') && showPhoneLoopbackHint(url, 'ios')));
ck('desktop, emulator host, LAN, incomplete and remote URLs are unaffected',
  !showPhoneLoopbackHint('localhost', 'web') &&
  ['', 'http://', 'https://localhost.example.com', 'http://10.0.2.2:9200', 'http://192.168.1.20:9200'].every(url =>
    !showPhoneLoopbackHint(url, 'android')));

// ── 🔴 分叉本身:六种 kind 两两不同(合并任何两种=用户动作被误导) ─────────────────
const kinds: LoginFailureKind[] = [
  classifyLoginFailure(true, null),                    // fetch 抛 → unreachable
  classifyLoginFailure(false, 401),                    // 401 → bad-credentials
  classifyLoginFailure(false, 429, 'login_locked'),    // 429 login_locked → login-locked
  classifyLoginFailure(false, 429, 'rate_limited'),    // 429 rate_limited → rate-limited
  classifyLoginFailure(false, 500),                    // 5xx → server-error
  'bad-url',                                           // 预检产生(不经网络)
];
ck('🔴 网络抛→unreachable', kinds[0] === 'unreachable');
ck('🔴 401→bad-credentials(改密码,不是等网络)', kinds[1] === 'bad-credentials');
ck('🔴 #6662 429+login_locked→login-locked(绝不落入 server-error)', kinds[2] === 'login-locked');
ck('🔴 #6662 429+rate_limited / 裸429→rate-limited(绝不落入 server-error)',
  kinds[3] === 'rate-limited' && classifyLoginFailure(false, 429) === 'rate-limited');
ck('403→bad-credentials·500→server-error', classifyLoginFailure(false, 403) === 'bad-credentials' && kinds[4] === 'server-error');
ck('🔴 六种 kind 两两不同(结构可分·非文案可分)', new Set(kinds).size === 6);
ck('边界:200 但业务失败(!data.ok 非 401/403/429)→ server-error 而非 credentials', classifyLoginFailure(false, 200) === 'server-error');

// ── 文案契约:每种都有「发生了什么」+「下一步」,且不是「出错了请重试」式空话 ────────
for (const k of kinds) {
  const c = LOGIN_FAILURE_COPY[k];
  const en = loginFailureCopy(k, true);
  ck(k + ': localized recovery instructions', loginFailureCopy(k, false) === c &&
    en.what.length > 4 && en.next.length > 10 && !/[一-龥]/.test(en.what + en.next));
  ck(`${k}: what+next 都非空且 next 是具体动作(≥8字)`, !!c && c.what.length >= 4 && c.next.length >= 8 && !/^出错|^请重试$/.test(c.next));
}

// ── #6662 锁定/限流等待时间解析与中英文文案 ──────────────────────────────────
{
  const lockedZh = loginFailureCopy('login-locked', false, 215223);
  const lockedEn = loginFailureCopy('login-locked', true, 215223);
  ck('#6662 login-locked 中文标题与精确剩余时间，且绝不含「Hub 响应异常」',
    lockedZh.what === '密码连续输错过多，已暂时锁定' &&
    lockedZh.next.includes('3 分 36 秒') && lockedZh.next.includes('216 秒') &&
    !lockedZh.what.includes('Hub 响应异常') && !lockedZh.next.includes('确认填的是 Hub 地址'));
  ck('#6662 login-locked 英文文案含剩余等待时长且无中文',
    lockedEn.what.includes('password') && lockedEn.next.includes('3m 36s') && lockedEn.next.includes('216s') &&
    !/[一-龥]/.test(lockedEn.what + lockedEn.next));

  const shortZh = loginFailureCopy('login-locked', false, 35000);
  ck('#6662 login-locked <60s 直接显示秒数', shortZh.next.includes('35 秒'));

  const rateZh = loginFailureCopy('rate-limited', false, 45000);
  const rateEn = loginFailureCopy('rate-limited', true, 45000);
  ck('#6662 rate-limited 中英文均明确提示请求频繁及等待秒数',
    rateZh.what === '登录请求过于频繁' && rateZh.next.includes('45 秒') &&
    rateEn.what === 'Too many login requests' && rateEn.next.includes('45 seconds'));

  const now = 1_700_000_000_000;
  ck('#6662 parseRetryAfterMs 优先 retry_after_ms，其次 Retry-After 秒数与 HTTP-date',
    parseRetryAfterMs(215223, '10', now) === 215223 &&
    parseRetryAfterMs(undefined, '45', now) === 45000 &&
    parseRetryAfterMs(undefined, new Date(now + 90_000).toUTCString(), now) === 90_000 &&
    parseRetryAfterMs(0, '', now) === undefined &&
    formatLoginRetryWait(120_000, false) === '约 2 分钟（120 秒）');
}

// ── URL 规范化:用户常见输入形态 ────────────────────────────────────────────────
const n = normalizeServerUrl;
ck('漏协议自动补 https://', (() => { const r = n('hub.example.com'); return r.ok && r.url === 'https://hub.example.com'; })());
ck('去尾斜杠+trim', (() => { const r = n('  https://hub.example.com///  '); return r.ok && r.url === 'https://hub.example.com'; })());
ck('http:// 保留(内网明文)', (() => { const r = n('http://192.168.1.5:9999'); return r.ok && r.url === 'http://192.168.1.5:9999'; })());
ck('空串 → bad-url', !n('').ok && !n('   ').ok);
ck('含空格 → bad-url(不发请求)', !n('http://exa mple.com').ok);
ck('纯垃圾 → bad-url', !n('ht!tp:/:/x').ok);

// ── N 组:🔴「这不是 hub」的 401 ≠「密码错」(review-fix·pre-fix 已录红) ────────────
// 401+HTML(basic-auth nginx)/ 401+空体 → server-error;判 bad-credentials 会让用户
// 对着错误的地址反复重打密码。规则=响应形状不对与 HTTP 状态码无关(同 no-token 行)。
{
  const mk = (body: string) => http.createServer((rq, rs) => { rs.writeHead(401, { 'content-type': 'text/html' }); rs.end(body); });
  const h1 = mk('<html>401 Authorization Required — nginx</html>');
  const h2 = mk('');
  await new Promise<void>(r => h1.listen(5816, '127.0.0.1', () => r()));
  await new Promise<void>(r => h2.listen(5817, '127.0.0.1', () => r()));
  const htmlCase = await login('http://127.0.0.1:5816', 'u', 'p');
  const emptyCase = await login('http://127.0.0.1:5817', 'u', 'p');
  h1.close(); h2.close();
  ck('🔴 N1 401+HTML 体 → server-error(非 bad-credentials·kind 与文案同向)', !htmlCase.ok && htmlCase.kind === 'server-error');
  ck('🔴 N2 401+空体 → server-error', !emptyCase.ok && emptyCase.kind === 'server-error');
  // 正控:真 hub 的 401(合法 JSON {ok:false})仍是 bad-credentials——收紧没有误伤真凭据错
  const hub = http.createServer((rq, rs) => { rs.writeHead(401, { 'content-type': 'application/json' }); rs.end('{"ok":false,"error":"invalid credentials"}'); });
  await new Promise<void>(r => hub.listen(5818, '127.0.0.1', () => r()));
  const cred = await login('http://127.0.0.1:5818', 'u', 'p');
  hub.close();
  ck('N3 正控:JSON 401(真 hub 拒凭据)仍 → bad-credentials', !cred.ok && cred.kind === 'bad-credentials');

  // #6662: HTTP 429 login_locked + retry_after_ms
  const lockedSrv = http.createServer((rq, rs) => {
    rs.writeHead(429, { 'content-type': 'application/json', 'retry-after': '216' });
    rs.end(JSON.stringify({
      ok: false,
      error: 'login_locked',
      message: 'Too many failed login attempts. Try again later.',
      retry_after_ms: 215223,
    }));
  });
  await new Promise<void>(r => lockedSrv.listen(5819, '127.0.0.1', () => r()));
  const lockedRes = await login('http://127.0.0.1:5819', 'admin', 'wrong');
  lockedSrv.close();
  ck('🔴 #6662 HTTP 429 + login_locked + retry_after_ms → login-locked（透传 retryAfterMs）',
    !lockedRes.ok &&
    lockedRes.kind === 'login-locked' &&
    lockedRes.errorCode === 'login_locked' &&
    lockedRes.retryAfterMs === 215223);

  // #6662: HTTP 429 rate_limited + Retry-After header fallback
  const rateSrv = http.createServer((rq, rs) => {
    rs.writeHead(429, { 'content-type': 'application/json', 'Retry-After': '45' });
    rs.end(JSON.stringify({ ok: false, error: 'rate_limited', message: 'Too many requests' }));
  });
  await new Promise<void>(r => rateSrv.listen(5820, '127.0.0.1', () => r()));
  const rateRes = await login('http://127.0.0.1:5820', 'admin', 'wrong');
  rateSrv.close();
  ck('🔴 #6662 HTTP 429 + rate_limited + Retry-After 头兜底 → rate-limited (45000ms)',
    !rateRes.ok &&
    rateRes.kind === 'rate-limited' &&
    rateRes.errorCode === 'rate_limited' &&
    rateRes.retryAfterMs === 45000);

  // #6662: HTTP 429 non-JSON proxy response + Retry-After header -> still rate-limited, never server-error
  const proxy429 = http.createServer((rq, rs) => {
    rs.writeHead(429, { 'content-type': 'text/plain', 'Retry-After': '30' });
    rs.end('Too Many Requests');
  });
  await new Promise<void>(r => proxy429.listen(5821, '127.0.0.1', () => r()));
  const proxyRes = await login('http://127.0.0.1:5821', 'admin', 'wrong');
  proxy429.close();
  ck('#6662 HTTP 429 非 JSON 代理限流 + Retry-After 头 → rate-limited (30000ms)',
    !proxyRes.ok && proxyRes.kind === 'rate-limited' && proxyRes.retryAfterMs === 30000);

  // #6662: App.tsx passes result.retryAfterMs into loginFailureCopy
  const appSrc = readFileSync(new URL('../App.tsx', import.meta.url), 'utf8');
  ck('#6662 App.tsx 登录/添加账号错误卡片透传 retryAfterMs 到 loginFailureCopy',
    appSrc.includes('loginFailureCopy(failKind, en, failRetryAfterMs)') &&
    appSrc.includes('setFailRetryAfterMs(result.retryAfterMs)'));
}

console.log(`\n${p}/${t} passed`);
if (p !== t) { if (typeof process !== 'undefined') process.exit(1); }
