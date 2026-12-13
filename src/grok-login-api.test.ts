// @ts-nocheck -- repository test scripts run directly under Bun.
// #6175 (PR 3A) — Grok 脱敏账号投影、严格 URL 白名单（含 user_code 校验与安全变异）、
// 凭据泄露拦截、单节点 Device Code 生命周期、409 续查、老 Hub 404/501/403 降级与 best-effort 取消单测
// run: bun src/grok-login-api.test.ts
import {
  cancelGrokLoginBestEffort,
  extractGrokLoginProjection,
  formatGrokCountdown,
  GROK_DEVICE_VERIFICATION_BASE_URL,
  grokLoginGetPath,
  grokLoginPostPath,
  isAllowedGrokVerificationUrl,
  isGrokAcpRuntime,
  isGrokRuntime,
  readGrokLoginStatus,
  runGrokLoginCommand,
  sanitizeGrokAccount,
  sanitizeGrokDeviceLoginView,
  sanitizeGrokLoginState,
  sanitizeGrokVerificationUrl,
  startGrokLogin,
} from './grok-login-api';
import type { HubConfig } from './api';

let pass = 0;
let total = 0;
const ck = (name: string, cond: boolean, detail?: unknown) => {
  total++;
  if (cond) {
    pass++;
    console.log('✅', name);
  } else {
    console.error('❌', name, detail ?? '');
  }
};

// 1. Runtime detection & login state enum
{
  ck('isGrokRuntime 识别各类 grok 运行时并拒绝非 grok',
    isGrokRuntime('grok')
    && isGrokRuntime('grok-build-acp')
    && isGrokRuntime('grok-build-cli')
    && isGrokRuntime('grok-acp')
    && isGrokRuntime('Grok Build ACP')
    && !isGrokRuntime('codex-app-server')
    && !isGrokRuntime('claude-agent-sdk')
    && !isGrokRuntime('antigravity')
    && !isGrokRuntime('opencode-v2')
    && !isGrokRuntime('grokking-other')
    && !isGrokRuntime(null));

  ck('isGrokAcpRuntime 仅匹配 Grok ACP 别名并排除 grok-build-cli',
    isGrokAcpRuntime('grok-build-acp')
    && isGrokAcpRuntime('grok-acp')
    && isGrokAcpRuntime('grok-build')
    && isGrokAcpRuntime('grok')
    && !isGrokAcpRuntime('grok-build-cli')
    && !isGrokAcpRuntime('grok-cli')
    && !isGrokAcpRuntime('codex-app-server'));

  ck('sanitizeGrokLoginState 仅接受 4 种协议枚举值',
    sanitizeGrokLoginState('logged_in') === 'logged_in'
    && sanitizeGrokLoginState('needs_login') === 'needs_login'
    && sanitizeGrokLoginState('expired') === 'expired'
    && sanitizeGrokLoginState('unknown') === 'unknown'
    && sanitizeGrokLoginState('authenticated') === null
    && sanitizeGrokLoginState('') === null
    && sanitizeGrokLoginState(123) === null);
}

// 2. Third-layer account masking & credential leak defense
{
  ck('sanitizeGrokAccount 保留已脱敏邮箱并强脱敏明文邮箱',
    sanitizeGrokAccount('ali***ce@example.com') === 'ali***ce@example.com'
    && sanitizeGrokAccount('al***@x.ai') === 'al***@x.ai'
    && sanitizeGrokAccount('alice.dev@example.com') === 'ali***ev@example.com'
    && sanitizeGrokAccount('ab@x.ai') === 'a***@x.ai'
    && sanitizeGrokAccount('abcde@x.ai') === 'ab***@x.ai'
    && sanitizeGrokAccount('usr***ab') === 'usr***ab');

  const secretMutations = [
    'xai-1234567890abcdef123456',
    'grok_secret_token_987654',
    'Bearer eyJhbGciOiJSUzI1NiJ9.eyJzdWIiOiIxIn0.sig',
    'Basic dXNlcjpwYXNz',
    'eyJhbGciOiJSUzI1NiIsInR5cCI6IkpXVCJ9.eyJlbWFpbCI6ImFAYi5jbyJ9.sig',
    'sk-proj-1234567890abcdef',
    'rt_refresh_secret_12345678',
    'at_access_secret_12345678',
    'sess-abcdefghij1234567890',
    'oa_abcdefghij1234567890',
    'oat_abcdefghij1234567890',
    'ya29' + '.a0AfB_byC1234567890',
    'ghp' + '_1234567890abcdef1234',
    'github_pat' + '_1234567890abcdef',
    'ali***ce@example.com\nX-Inject: 1',
    'plain_unmasked_handle',
    'a_very_long_unmasked_opaque_string_1234567890',
    'xai-secret@example.com',
  ];
  ck('sanitizeGrokAccount 严格拒绝所有 xai-/grok_/Bearer/eyJ/sk-/rt_/at_/控制符与无脱敏串',
    secretMutations.every((s) => sanitizeGrokAccount(s) === null),
    secretMutations.filter((s) => sanitizeGrokAccount(s) !== null));
}

// 3. Three-source projection extraction (configRead > node > session > config_snapshot)
{
  const pFull = extractGrokLoginProjection(
    {
      runtime: 'grok-build-acp',
      grok_login_capable: true,
      grok_login_state: 'logged_in',
      grok_account: 'ali***ce@example.com',
    },
    { runtime: 'grok-build-acp', grok_login_state: 'expired' },
    null,
  );
  ck('node 投影优先于 session，保留脱敏账号与 capable',
    pFull.isGrok && pFull.capable && pFull.state === 'logged_in' && pFull.account === 'ali***ce@example.com');

  const pConfig = extractGrokLoginProjection(
    { runtime: 'grok-build-acp', grok_login_state: 'expired', grok_account: 'old***aa@example.com' },
    null,
    { runtime: 'grok-build-acp', grok_login_capable: true, grok_login_state: 'logged_in', grok_account: 'new.user@example.com' },
  );
  ck('configRead 投影优先于 node/session 并强脱敏意外明文邮箱',
    pConfig.capable && pConfig.state === 'logged_in' && pConfig.account === 'new***er@example.com');

  const pSnap = extractGrokLoginProjection(
    {
      runtime: 'grok-build-cli',
      config_snapshot: {
        grok_login_capable: true,
        grok_login_state: 'logged_in',
        grok_account: 'bob***99@example.com',
      },
    },
    null,
  );
  ck('支持从 config_snapshot 兜底提取 grok 登录态（兼容 grok-build-cli）',
    pSnap.isGrok && pSnap.capable && pSnap.state === 'logged_in' && pSnap.account === 'bob***99@example.com');

  const pNeedsLogin = extractGrokLoginProjection(
    { runtime: 'grok-build-acp', grok_login_capable: true, grok_login_state: 'needs_login', grok_account: 'stale***aa@example.com' },
    null,
  );
  ck('needs_login 时强制清空残留 account',
    pNeedsLogin.isGrok && pNeedsLogin.capable && pNeedsLogin.state === 'needs_login' && pNeedsLogin.account === null);

  const pLegacy = extractGrokLoginProjection({ runtime: 'grok-build-acp' }, { runtime: 'grok-build-acp' });
  ck('老 Hub/老节点无字段时静默返回 capable=false, state=null, account=null',
    pLegacy.isGrok && !pLegacy.capable && pLegacy.state === null && pLegacy.account === null);
}

// 4. Strict URL allowlist & challenge security mutations
{
  ck('isAllowedGrokVerificationUrl 接受裸白名单 URL 与单一匹配 user_code 参数',
    isAllowedGrokVerificationUrl(GROK_DEVICE_VERIFICATION_BASE_URL)
    && sanitizeGrokVerificationUrl(GROK_DEVICE_VERIFICATION_BASE_URL, 'ABCD-EFGH') === GROK_DEVICE_VERIFICATION_BASE_URL
    && sanitizeGrokVerificationUrl('https://accounts.x.ai/oauth2/device?user_code=ABCD-EFGH', 'ABCD-EFGH') === 'https://accounts.x.ai/oauth2/device?user_code=ABCD-EFGH'
    && sanitizeGrokVerificationUrl('https://accounts.x.ai/oauth2/device?user_code=ABCD-EFGH-1234', 'ABCD-EFGH-1234') === 'https://accounts.x.ai/oauth2/device?user_code=ABCD-EFGH-1234');

  const maliciousUrls: Array<[string, string | undefined]> = [
    ['http://accounts.x.ai/oauth2/device', 'ABCD-EFGH'],
    ['https://accounts.x.ai:443/oauth2/device', 'ABCD-EFGH'],
    ['https://accounts.x.ai:8443/oauth2/device', 'ABCD-EFGH'],
    ['https://user:pass@accounts.x.ai/oauth2/device', 'ABCD-EFGH'],
    ['https://accounts.x.ai/oauth2/device/', 'ABCD-EFGH'],
    ['https://accounts.x.ai/oauth2/device?', 'ABCD-EFGH'],
    ['https://accounts.x.ai/oauth2/device#frag', 'ABCD-EFGH'],
    ['https://accounts.x.ai/oauth2/device?user_code=WXYZ-9999', 'ABCD-EFGH'],
    ['https://accounts.x.ai/oauth2/device?user_code=ABCD-EFGH&next=https://evil.test', 'ABCD-EFGH'],
    ['https://accounts.x.ai/oauth2/device?user_code=ABCD-EFGH&user_code=WXYZ-9999', 'ABCD-EFGH'],
    ['https://accounts.x.ai/oauth2/device?redirect_uri=https://evil.test', 'ABCD-EFGH'],
    ['https://accounts.x.ai.evil.test/oauth2/device?user_code=ABCD-EFGH', 'ABCD-EFGH'],
    ['https://evil-accounts.x.ai/oauth2/device', 'ABCD-EFGH'],
    ['https://auth.openai.com/codex/device', 'ABCD-EFGH'],
    ['javascript:alert(1)', 'ABCD-EFGH'],
    ['https://accounts.x.ai/oauth2/device?user_code=bad%20code', undefined],
  ];
  ck('sanitizeGrokVerificationUrl 拦截全部恶意 host/scheme/port/userinfo/extra-param/code-mismatch 变异',
    maliciousUrls.every(([u, code]) => sanitizeGrokVerificationUrl(u, code) === null),
    maliciousUrls.filter(([u, code]) => sanitizeGrokVerificationUrl(u, code) !== null));

  const okView = sanitizeGrokDeviceLoginView({
    loginId: 'gl_01',
    status: 'awaiting_user',
    challenge: {
      loginId: 'gl_01',
      verificationUrl: 'https://accounts.x.ai/oauth2/device?user_code=ABCD-1234',
      userCode: 'ABCD-1234',
      expiresAt: Date.now() + 300_000,
      extraSecret: 'xai-should-be-stripped',
    },
    rawToken: 'xai-must-not-leak',
  });
  ck('合法 awaiting_user challenge 通过校验且剥离未知敏感字段',
    okView.ok
    && okView.view.challenge?.verificationUrl === 'https://accounts.x.ai/oauth2/device?user_code=ABCD-1234'
    && okView.view.challenge?.userCode === 'ABCD-1234'
    && !JSON.stringify(okView.view).includes('xai-'));

  const okSnakeView = sanitizeGrokDeviceLoginView({
    login_id: 'gl_02',
    status: 'awaiting_user',
    challenge: {
      login_id: 'gl_02',
      verification_url: GROK_DEVICE_VERIFICATION_BASE_URL,
      user_code: 'EFGH-5678',
      expires_at: Date.now() + 300_000,
    },
  });
  ck('兼容 snake_case challenge 字段并归一化为 camelCase',
    okSnakeView.ok
    && okSnakeView.view.loginId === 'gl_02'
    && okSnakeView.view.challenge?.verificationUrl === GROK_DEVICE_VERIFICATION_BASE_URL
    && okSnakeView.view.challenge?.userCode === 'EFGH-5678');

  const mismatchDual = sanitizeGrokDeviceLoginView({
    loginId: 'gl_03',
    status: 'awaiting_user',
    challenge: {
      loginId: 'gl_03',
      verificationUrl: GROK_DEVICE_VERIFICATION_BASE_URL,
      verification_url: 'https://evil.example/oauth2/device',
      userCode: 'ABCD-1234',
      expiresAt: Date.now() + 300_000,
    },
  });
  ck('camelCase 与 snake_case 冲突时 fail-closed 拒绝', !mismatchDual.ok && mismatchDual.error === 'invalid_challenge');

  const badUrlView = sanitizeGrokDeviceLoginView({
    loginId: 'gl_04',
    status: 'awaiting_user',
    challenge: {
      loginId: 'gl_04',
      verificationUrl: 'https://evil.example/oauth2/device?user_code=ABCD-1234',
      userCode: 'ABCD-1234',
      expiresAt: Date.now() + 300_000,
    },
  });
  ck('恶意 verificationUrl 立刻拒绝为 invalid_challenge', !badUrlView.ok && badUrlView.error === 'invalid_challenge');

  const missingChallenge = sanitizeGrokDeviceLoginView({ loginId: 'gl_05', status: 'awaiting_user' });
  ck('awaiting_user 缺少 challenge 时拒绝为 invalid_challenge', !missingChallenge.ok);

  ck('formatGrokCountdown 格式化 MM:SS 并钳制到 00:00',
    formatGrokCountdown(1_000 + 95_000, 1_000) === '01:35'
    && formatGrokCountdown(1_000, 5_000) === '00:00');
}

// 5. Path builders
{
  ck('grokLoginPostPath / grokLoginGetPath 精确编码 nodeId、requestId 与 query 参数',
    grokLoginPostPath('n_grok', 'net_a', 15000) === '/api/nodes/n_grok/grok-login?network_id=net_a&wait_ms=15000'
    && grokLoginGetPath('n_grok', 'gl_req_9', 'net_a', 8000) === '/api/nodes/n_grok/grok-login/gl_req_9?network_id=net_a&wait_ms=8000');
}

// 6. Full HTTP lifecycle: start -> pending GET -> status/read -> 409 resume -> poisoned Hub URL rejected -> 404/501/403 downgrade -> cancel best-effort
{
  const cfg: HubConfig = { serverUrl: 'http://hub.invalid', token: 'utok_user', networkId: 'net_1' };

  const calls: { method: string; url: string; body?: string }[] = [];
  const fetchLifecycle = async (url: string, init?: RequestInit) => {
    calls.push({ method: init?.method ?? 'GET', url, body: typeof init?.body === 'string' ? init.body : undefined });
    if (init?.method === 'POST' && init.body?.includes('"start"')) {
      return new Response(JSON.stringify({
        ok: true,
        pending: true,
        request_id: 'gl_req_1',
        node_id: 'n_grok',
        op: 'grok_login_start',
        status: 'pending',
      }), { status: 200, headers: { 'Content-Type': 'application/json' } });
    }
    if ((init?.method ?? 'GET') === 'GET' && url.includes('/gl_req_1')) {
      return new Response(JSON.stringify({
        ok: true,
        request_id: 'gl_req_1',
        node_id: 'n_grok',
        op: 'grok_login_start',
        status: 'done',
        result: {
          loginId: 'login_g1',
          status: 'awaiting_user',
          challenge: {
            loginId: 'login_g1',
            verificationUrl: 'https://accounts.x.ai/oauth2/device?user_code=WXYZ-9876',
            userCode: 'WXYZ-9876',
            expiresAt: Date.now() + 600_000,
          },
        },
      }), { status: 200, headers: { 'Content-Type': 'application/json' } });
    }
    if (init?.method === 'POST' && init.body?.includes('"read"')) {
      return new Response(JSON.stringify({
        ok: true,
        request_id: 'gl_req_2',
        node_id: 'n_grok',
        op: 'grok_login_read',
        status: 'done',
        result: {
          loginId: 'login_g1',
          status: 'authenticated',
          account: 'alice.chen@example.com',
        },
      }), { status: 200, headers: { 'Content-Type': 'application/json' } });
    }
    return new Response('{}', { status: 500 });
  };

  const startRes = await startGrokLogin(cfg, 'n_grok', { fetchImpl: fetchLifecycle as any, pollDelayMs: 0 });
  ck('startGrokLogin pending → GET 续查返回合法 awaiting_user challenge',
    startRes.kind === 'ok'
    && startRes.view.status === 'awaiting_user'
    && startRes.view.challenge?.userCode === 'WXYZ-9876'
    && startRes.view.challenge?.verificationUrl === 'https://accounts.x.ai/oauth2/device?user_code=WXYZ-9876'
    && calls.length === 2
    && calls[0].url.includes('/api/nodes/n_grok/grok-login')
    && calls[1].url.includes('/api/nodes/n_grok/grok-login/gl_req_1'));

  const statusRes = await readGrokLoginStatus(cfg, 'n_grok', 'login_g1', { fetchImpl: fetchLifecycle as any, pollDelayMs: 0 });
  ck('readGrokLoginStatus 返回 authenticated 且客户端第三层强脱敏邮箱',
    statusRes.kind === 'ok'
    && statusRes.view.status === 'authenticated'
    && statusRes.view.account === 'ali***en@example.com');

  // Also accepts action='status' alias cleanly (normalizes to wire 'read')
  const aliasRes = await runGrokLoginCommand(cfg, 'n_grok', 'status', { loginId: 'login_g1', fetchImpl: fetchLifecycle as any, pollDelayMs: 0 });
  ck('runGrokLoginCommand 支持 action=status 别名', aliasRes.kind === 'ok' && aliasRes.view.status === 'authenticated');

  // 409 grok_login_request_in_progress resumes via returned request_id
  let conflictSteps = 0;
  const fetchConflict = async (url: string, init?: RequestInit) => {
    conflictSteps++;
    if (init?.method === 'POST') {
      return new Response(JSON.stringify({
        ok: false,
        error: 'grok_login_request_in_progress',
        request_id: 'gl_existing_9',
      }), { status: 409, headers: { 'Content-Type': 'application/json' } });
    }
    if (url.includes('/gl_existing_9')) {
      return new Response(JSON.stringify({
        ok: true,
        status: 'done',
        result: {
          loginId: 'login_resumed',
          status: 'awaiting_user',
          challenge: {
            loginId: 'login_resumed',
            verificationUrl: GROK_DEVICE_VERIFICATION_BASE_URL,
            userCode: 'QRST-4321',
            expiresAt: Date.now() + 300_000,
          },
        },
      }), { status: 200, headers: { 'Content-Type': 'application/json' } });
    }
    return new Response('{}', { status: 500 });
  };
  const conflictRes = await startGrokLogin(cfg, 'n_grok', { fetchImpl: fetchConflict as any, pollDelayMs: 0 });
  ck('409 grok_login_request_in_progress 自动续查已有 request_id',
    conflictRes.kind === 'ok' && conflictRes.view.loginId === 'login_resumed' && conflictSteps === 2);

  // Poisoned Hub response (spoofed verificationUrl) rejected by client 3rd layer
  const fetchPoisoned = async () => new Response(JSON.stringify({
    ok: true,
    status: 'done',
    result: {
      loginId: 'login_evil',
      status: 'awaiting_user',
      challenge: {
        loginId: 'login_evil',
        verificationUrl: 'https://evil.x.ai/oauth2/device?user_code=ABCD-1234',
        userCode: 'ABCD-1234',
        expiresAt: Date.now() + 300_000,
      },
    },
  }), { status: 200, headers: { 'Content-Type': 'application/json' } });
  const poisonedRes = await startGrokLogin(cfg, 'n_grok', { fetchImpl: fetchPoisoned as any, pollDelayMs: 0 });
  ck('客户端第三层拦下恶意 Hub 返回的伪造 URL', poisonedRes.kind === 'error' && poisonedRes.error === 'invalid_challenge');

  // Legacy Hub 404 / 501 / 403 graceful degradation
  const fetch404 = async () => new Response('Not Found', { status: 404 });
  const res404 = await startGrokLogin(cfg, 'n_grok', { fetchImpl: fetch404 as any });
  ck('老 Hub 404 优雅降级为 unsupported', res404.kind === 'unsupported' && res404.status === 404);

  const fetch501 = async () => new Response('Not Implemented', { status: 501 });
  const res501 = await startGrokLogin(cfg, 'n_grok', { fetchImpl: fetch501 as any });
  ck('老 Hub 501 优雅降级为 unsupported', res501.kind === 'unsupported' && res501.status === 501);

  const fetch403 = async () => new Response(JSON.stringify({ ok: false, error: 'permission_denied' }), {
    status: 403,
    headers: { 'Content-Type': 'application/json' },
  });
  const res403 = await startGrokLogin(cfg, 'n_grok', { fetchImpl: fetch403 as any });
  ck('无权限 403 返回 forbidden', res403.kind === 'forbidden' && res403.error === 'permission_denied');

  // Best-effort cancel sends wait_ms=0 & never throws even on network failure
  let cancelCalled = false;
  await cancelGrokLoginBestEffort(cfg, 'n_grok', 'login_g1', {
    fetchImpl: (async (url: string, init?: RequestInit) => {
      cancelCalled = url.includes('wait_ms=0') && Boolean(init?.body?.toString().includes('"cancel"'));
      throw new Error('offline');
    }) as any,
  });
  ck('cancelGrokLoginBestEffort 发送 wait_ms=0 且异常静默不抛出', cancelCalled);
}

console.log(`\n${pass}/${total} passed`);
if (pass !== total) process.exit(1);
