// @ts-nocheck -- repository test scripts run directly under Bun.
// #6138 (父卡 #6131 PR 3) — Codex 脱敏账号投影、严格 URL 白名单、单节点 Device Code 生命周期、
// 老 Hub 降级、关闭/卸载清理及 NeedsYou codex_login 联动完整单测
// run: bun src/codex-login-api.test.ts
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  cancelCodexLoginBestEffort,
  CODEX_DEVICE_VERIFICATION_URL,
  codexLoginGetPath,
  codexLoginPostPath,
  extractCodexLoginProjection,
  formatCodexCountdown,
  isAllowedCodexVerificationUrl,
  isCodexRuntime,
  runCodexLoginCommand,
  sanitizeCodexAccount,
  sanitizeCodexDeviceLoginView,
  sanitizeCodexLoginState,
} from './codex-login-api';
import { parseNeedsYouPayload, resolveNeedsYouRoute } from './needs-you-api';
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

// 1. Runtime & state & 3rd-layer account masking / credential rejection
{
  ck('isCodexRuntime 识别各类 codex 运行时并拒绝非 codex',
    isCodexRuntime('codex')
    && isCodexRuntime('codex-tui')
    && isCodexRuntime('codex-app-server')
    && isCodexRuntime('codex-sdk')
    && !isCodexRuntime('antigravity')
    && !isCodexRuntime('opencode-v2')
    && !isCodexRuntime(null));

  ck('sanitizeCodexLoginState 仅接受 3 种枚举值',
    sanitizeCodexLoginState('logged_in') === 'logged_in'
    && sanitizeCodexLoginState('expired') === 'expired'
    && sanitizeCodexLoginState('needs_login') === 'needs_login'
    && sanitizeCodexLoginState('unknown') === null
    && sanitizeCodexLoginState('') === null);

  ck('sanitizeCodexAccount 保留已脱敏邮箱，强脱敏明文邮箱，拒绝 JWT/API Key/rt_/sess-/oa_/Bearer/控制符',
    sanitizeCodexAccount('van***hu@gmail.com') === 'van***hu@gmail.com'
    && sanitizeCodexAccount('al***@gmail.com') === 'al***@gmail.com'
    && sanitizeCodexAccount('vincent.hu@gmail.com') === 'vin***hu@gmail.com'
    && sanitizeCodexAccount('ab@gmail.com') === 'a***@gmail.com'
    && sanitizeCodexAccount('eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjMifQ.sig') === null
    && sanitizeCodexAccount('sk-proj-1234567890abcdef') === null
    && sanitizeCodexAccount('rt_abcdefghij1234567890') === null
    && sanitizeCodexAccount('sess-abcdefghij1234567890') === null
    && sanitizeCodexAccount('oa_abcdefghij1234567890') === null
    && sanitizeCodexAccount('oat_abcdefghij1234567890') === null
    && sanitizeCodexAccount('Bearer abcdefgh123456') === null
    && sanitizeCodexAccount('van***hu@gmail.com\nX-Inject: 1') === null
    && sanitizeCodexAccount('plain_unmasked_handle') === null
    && sanitizeCodexAccount('usr***ab') === 'usr***ab');
}

// 2. Projection extraction across node / session / configRead + needs_login account clearing
{
  const pFull = extractCodexLoginProjection(
    {
      runtime: 'codex-tui',
      codex_login_capable: true,
      codex_login_state: 'logged_in',
      codex_account: 'van***hu@gmail.com',
    },
    { runtime: 'codex-tui', codex_login_state: 'expired' },
    null,
  );
  ck('node 投影优先于 session，保留脱敏账号与 capable',
    pFull.isCodex && pFull.capable && pFull.state === 'logged_in' && pFull.account === 'van***hu@gmail.com');

  const pConfig = extractCodexLoginProjection(
    { runtime: 'codex', codex_login_state: 'expired', codex_account: 'old***aa@example.com' },
    null,
    { runtime: 'codex', codex_login_capable: true, codex_login_state: 'logged_in', codex_account: 'new***bb@example.com' },
  );
  ck('configRead 投影优先于 node/session',
    pConfig.capable && pConfig.state === 'logged_in' && pConfig.account === 'new***bb@example.com');

  const pNeedsLogin = extractCodexLoginProjection(
    { runtime: 'codex', codex_login_capable: true, codex_login_state: 'needs_login', codex_account: 'stale***aa@example.com' },
    null,
  );
  ck('needs_login 时强制清空残留 account',
    pNeedsLogin.isCodex && pNeedsLogin.capable && pNeedsLogin.state === 'needs_login' && pNeedsLogin.account === null);

  const pLegacy = extractCodexLoginProjection({ runtime: 'codex-tui' }, { runtime: 'codex-tui' });
  ck('老 Hub/老节点无字段时返回 capable=false, state=null, account=null（静默不占位）',
    pLegacy.isCodex && !pLegacy.capable && pLegacy.state === null && pLegacy.account === null);
}

// 3. Strict URL allowlist & challenge validation
{
  ck('isAllowedCodexVerificationUrl 仅接受精确匹配 https://auth.openai.com/codex/device',
    isAllowedCodexVerificationUrl(CODEX_DEVICE_VERIFICATION_URL)
    && !isAllowedCodexVerificationUrl('https://auth.openai.com/codex/device/')
    && !isAllowedCodexVerificationUrl('https://auth.openai.com/codex/device?next=https://evil.test')
    && !isAllowedCodexVerificationUrl('http://auth.openai.com/codex/device')
    && !isAllowedCodexVerificationUrl('https://auth.openai.com.evil.test/codex/device')
    && !isAllowedCodexVerificationUrl('javascript:alert(1)'));

  const okView = sanitizeCodexDeviceLoginView({
    loginId: 'login_01',
    status: 'awaiting_user',
    challenge: {
      loginId: 'login_01',
      verificationUrl: 'https://auth.openai.com/codex/device',
      userCode: 'ABCD-1234',
      expiresAt: Date.now() + 300_000,
    },
  });
  ck('合法 awaiting_user challenge 通过校验',
    okView.ok && okView.view.challenge?.verificationUrl === CODEX_DEVICE_VERIFICATION_URL && okView.view.challenge?.userCode === 'ABCD-1234');

  const badUrl = sanitizeCodexDeviceLoginView({
    loginId: 'login_02',
    status: 'awaiting_user',
    challenge: {
      loginId: 'login_02',
      verificationUrl: 'https://evil.example/codex/device',
      userCode: 'ABCD-1234',
      expiresAt: Date.now() + 300_000,
    },
  });
  ck('非法 verificationUrl 立刻拒绝为 invalid_challenge', !badUrl.ok && badUrl.error === 'invalid_challenge');

  const badCode = sanitizeCodexDeviceLoginView({
    loginId: 'login_03',
    status: 'awaiting_user',
    challenge: {
      loginId: 'login_03',
      verificationUrl: 'https://auth.openai.com/codex/device',
      userCode: 'not a valid code!!',
      expiresAt: Date.now() + 300_000,
    },
  });
  ck('非法 userCode 立刻拒绝为 invalid_challenge', !badCode.ok && badCode.error === 'invalid_challenge');

  const missingChallenge = sanitizeCodexDeviceLoginView({
    loginId: 'login_04',
    status: 'awaiting_user',
  });
  ck('awaiting_user 缺少 challenge 时拒绝为 invalid_challenge', !missingChallenge.ok);

  ck('formatCodexCountdown 格式化 MM:SS 并钳制到 00:00',
    formatCodexCountdown(1_000 + 95_000, 1_000) === '01:35'
    && formatCodexCountdown(1_000, 5_000) === '00:00');
}

// 4. Path builders
{
  ck('codexLoginPostPath / codexLoginGetPath 编码 nodeId、requestId 与 query 参数',
    codexLoginPostPath('n_123', 'net_a', 15000) === '/api/nodes/n_123/codex-login?network_id=net_a&wait_ms=15000'
    && codexLoginGetPath('n_123', 'req_9', 'net_a', 8000) === '/api/nodes/n_123/codex-login/req_9?network_id=net_a&wait_ms=8000');
}

// 5. Full command lifecycle: start (pending -> GET -> awaiting_user) -> read (authenticated) -> 409 resume -> old Hub 404/501/403 -> cancel best-effort
{
  const cfg: HubConfig = { serverUrl: 'http://hub.invalid', token: 'tok_user', networkId: 'net_1' };

  // 5a. start returns pending -> GET returns awaiting_user -> read returns authenticated
  const calls: { method: string; url: string; body?: string }[] = [];
  const fetchLifecycle = async (url: string, init?: RequestInit) => {
    calls.push({ method: init?.method ?? 'GET', url, body: typeof init?.body === 'string' ? init.body : undefined });
    if (init?.method === 'POST' && init.body?.includes('"start"')) {
      return new Response(JSON.stringify({
        ok: true,
        pending: true,
        request_id: 'req_start_1',
        node_id: 'n_codex',
        op: 'start',
        status: 'in_progress',
      }), { status: 200, headers: { 'Content-Type': 'application/json' } });
    }
    if ((init?.method ?? 'GET') === 'GET' && url.includes('/req_start_1')) {
      return new Response(JSON.stringify({
        ok: true,
        request_id: 'req_start_1',
        node_id: 'n_codex',
        op: 'start',
        status: 'done',
        result: {
          loginId: 'login_abc1',
          status: 'awaiting_user',
          challenge: {
            loginId: 'login_abc1',
            verificationUrl: CODEX_DEVICE_VERIFICATION_URL,
            userCode: 'WXYZ-9876',
            expiresAt: Date.now() + 600_000,
          },
        },
      }), { status: 200, headers: { 'Content-Type': 'application/json' } });
    }
    if (init?.method === 'POST' && init.body?.includes('"read"')) {
      return new Response(JSON.stringify({
        ok: true,
        request_id: 'req_read_1',
        node_id: 'n_codex',
        op: 'read',
        status: 'done',
        result: {
          loginId: 'login_abc1',
          status: 'authenticated',
          account: 'alice.chen@example.com',
        },
      }), { status: 200, headers: { 'Content-Type': 'application/json' } });
    }
    return new Response('{}', { status: 500 });
  };

  const startRes = await runCodexLoginCommand(cfg, 'n_codex', 'start', {
    fetchImpl: fetchLifecycle as any,
    pollDelayMs: 0,
  });
  ck('start pending → GET 续查返回合法 awaiting_user challenge',
    startRes.kind === 'ok'
    && startRes.view.status === 'awaiting_user'
    && startRes.view.challenge?.userCode === 'WXYZ-9876'
    && calls.length === 2
    && calls[0].method === 'POST'
    && calls[1].method === 'GET');

  const readRes = await runCodexLoginCommand(cfg, 'n_codex', 'read', {
    loginId: 'login_abc1',
    fetchImpl: fetchLifecycle as any,
    pollDelayMs: 0,
  });
  ck('read 完成返回 authenticated 且第三层强脱敏账号',
    readRes.kind === 'ok'
    && readRes.view.status === 'authenticated'
    && readRes.view.account === 'ali***en@example.com');

  // 5b. 409 codex_login_request_in_progress resumes polling via returned request_id
  let conflictSteps = 0;
  const fetchConflict = async (url: string, init?: RequestInit) => {
    conflictSteps++;
    if (init?.method === 'POST') {
      return new Response(JSON.stringify({
        ok: false,
        error: 'codex_login_request_in_progress',
        request_id: 'req_existing_409',
        op: 'start',
      }), { status: 409, headers: { 'Content-Type': 'application/json' } });
    }
    return new Response(JSON.stringify({
      ok: true,
      request_id: 'req_existing_409',
      status: 'done',
      result: {
        loginId: 'login_409',
        status: 'awaiting_user',
        challenge: {
          loginId: 'login_409',
          verificationUrl: CODEX_DEVICE_VERIFICATION_URL,
          userCode: 'QRST-5678',
          expiresAt: Date.now() + 600_000,
        },
      },
    }), { status: 200, headers: { 'Content-Type': 'application/json' } });
  };
  const conflictRes = await runCodexLoginCommand(cfg, 'n_codex', 'start', {
    fetchImpl: fetchConflict as any,
    pollDelayMs: 0,
  });
  ck('409 codex_login_request_in_progress 自动沿用 request_id 续查成功',
    conflictRes.kind === 'ok' && conflictRes.view.challenge?.userCode === 'QRST-5678' && conflictSteps === 2);

  // 5c. Old Hub 404 / 501 / 403 / empty-200 graceful degradation
  const res404 = await runCodexLoginCommand(cfg, 'n_codex', 'start', {
    fetchImpl: (async () => new Response('Not Found', { status: 404 })) as any,
  });
  const res501 = await runCodexLoginCommand(cfg, 'n_codex', 'start', {
    fetchImpl: (async () => new Response('Not Implemented', { status: 501 })) as any,
  });
  const res403 = await runCodexLoginCommand(cfg, 'n_codex', 'start', {
    fetchImpl: (async () => new Response(JSON.stringify({ ok: false, error: 'node_access_denied' }), { status: 403 })) as any,
  });
  const resStub200 = await runCodexLoginCommand(cfg, 'n_codex', 'start', {
    fetchImpl: (async () => new Response(JSON.stringify({ ok: true }), { status: 200 })) as any,
  });
  ck('老 Hub 404 / 501 / 403 / 空 200 均优雅返回结构化状态不抛异常',
    res404.kind === 'unsupported'
    && res501.kind === 'unsupported'
    && res403.kind === 'forbidden'
    && resStub200.kind === 'unsupported');

  // 5d. Malicious verificationUrl returned by compromised node is blocked as invalid_challenge
  const resPhish = await runCodexLoginCommand(cfg, 'n_codex', 'start', {
    fetchImpl: (async () => new Response(JSON.stringify({
      ok: true,
      status: 'done',
      result: {
        loginId: 'login_evil',
        status: 'awaiting_user',
        challenge: {
          loginId: 'login_evil',
          verificationUrl: 'https://phish.openai.attacker.test/codex/device',
          userCode: 'EVIL-0000',
          expiresAt: Date.now() + 600_000,
        },
      },
    }), { status: 200 })) as any,
  });
  ck('恶意 verificationUrl 被命令层拦截为 invalid_challenge',
    resPhish.kind === 'error' && resPhish.error === 'invalid_challenge');

  // 5e. Best-effort cancel sends action=cancel + login_id + wait_ms=0 and swallows errors
  let cancelSeen: { url: string; body: string } | null = null;
  await cancelCodexLoginBestEffort(cfg, 'n_codex', 'login_abc1', {
    fetchImpl: (async (url: string, init?: RequestInit) => {
      cancelSeen = { url, body: String(init?.body ?? '') };
      return new Response(JSON.stringify({ ok: true, pending: true, request_id: 'req_c1' }), { status: 200 });
    }) as any,
  });
  ck('cancelCodexLoginBestEffort 发送 cancel + login_id + wait_ms=0',
    !!cancelSeen
    && cancelSeen.url.includes('wait_ms=0')
    && cancelSeen.body.includes('"action":"cancel"')
    && cancelSeen.body.includes('"login_id":"login_abc1"'));

  let threw = false;
  try {
    await cancelCodexLoginBestEffort(cfg, 'n_codex', 'login_abc1', {
      fetchImpl: (async () => { throw new Error('offline'); }) as any,
    });
  } catch {
    threw = true;
  }
  ck('cancelCodexLoginBestEffort 网络异常时静默吞错不崩 UI', !threw);
}

// 6. NeedsYou codex_login alert parsing & routing
{
  const payload = parseNeedsYouPayload({
    ok: true,
    total: 1,
    counts: { replies: 0, alerts: 1, approvals: 0, failed_tasks: 0 },
    items: [
      {
        kind: 'alert',
        id: 'alert:codex:n_99',
        title: 'Codex 登录态已过期',
        preview: '请重新登录以恢复任务处理',
        alias: 'codex-worker-1',
        node_id: 'n_99',
        action_target: { kind: 'node', alias: 'codex-worker-1', node_id: 'n_99', reason: 'codex_login' },
        at: '2026-12-12T06:00:00Z',
      },
    ],
  });
  const route = payload ? resolveNeedsYouRoute(payload.items[0], 'net_1') : null;
  ck('NeedsYou codex_login 告警完整解析并路由到 node + reason=codex_login',
    !!payload
    && payload.items.length === 1
    && route?.kind === 'node'
    && route.alias === 'codex-worker-1'
    && route.reason === 'codex_login');
}

// 7. Source-level UI & security wiring guards
{
  const cardSrc = readFileSync(join(import.meta.dir, 'CodexLoginCard.tsx'), 'utf8');
  const detailSrc = readFileSync(join(import.meta.dir, 'NodeDetailScreen.tsx'), 'utf8');
  const nySrc = readFileSync(join(import.meta.dir, 'NeedsYouBar.tsx'), 'utf8');
  const appSrc = readFileSync(join(import.meta.dir, '..', 'App.tsx'), 'utf8');

  ck('CodexLoginCard 使用 DialogFrame（无裸 Modal），仅通过 CODEX_DEVICE_VERIFICATION_URL 调用 openExternal，并含 unmount/close 清理',
    cardSrc.includes('DialogFrame')
    && !/<Modal[\s>]/.test(cardSrc)
    && cardSrc.includes('openExternal(CODEX_DEVICE_VERIFICATION_URL)')
    && cardSrc.includes('cancelCodexLoginBestEffort')
    && cardSrc.includes('isAllowedCodexVerificationUrl'));

  ck('NodeDetailScreen 在概览与模型页渲染 CodexLoginCard，并挂载单实例 CodexLoginModal + highlightCodexLogin',
    detailSrc.includes('testID="node-overview-codex-login"')
    && detailSrc.includes('testID="node-model-codex-login"')
    && detailSrc.includes('<CodexLoginModal')
    && detailSrc.includes('highlightCodexLogin'));

  ck('NeedsYouBar 与 App.tsx 贯通 codex_login -> focusCodexLogin -> highlightCodexLogin',
    nySrc.includes("route.reason === 'codex_login'")
    && appSrc.includes('focusCodexLogin')
    && appSrc.includes('highlightCodexLogin={screen.focusCodexLogin}'));
}

console.log(`\nSUMMARY: ${pass}/${total} passed`);
if (pass !== total) process.exit(1);
