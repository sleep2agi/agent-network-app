// #6197 — 新建节点 Step 2 未就绪 AI 直出 + 一键安装 Codex CLI 单测（Windows CRLF 兼容）。
// @ts-expect-error app tsconfig 不带 node 类型；运行时由 bun 提供。
import { readFileSync } from 'node:fs';
import type { HostSupervisorDaemon } from './api';
import type { AuthMe } from './user-admin';
import type { WizardRuntime } from './wizard-runtime-groups';
import {
  describeRuntimeInstallError,
  INSTALLABLE_CODEX_RUNTIME_ID,
  sanitizeInstallErrorCode,
  sanitizeInstallRequestId,
} from './runtime-install-api';
import {
  buildScopeFromConfig,
  daemonCanRecheckRoute,
  evaluateCodexInstallEligibility,
  evaluateOperatorInstallAuth,
  getRuntimeInstallEntry,
  idleInstallEntry,
  isCodexInstallUnconfirmedGate,
  isRuntimeSelectableOnDaemon,
  partitionWizardRuntimes,
  phaseDisplayLabel,
  reducePollResult,
  reducePostInstallReadback,
  reduceStartResult,
  releaseInstallStartLock,
  resetRuntimeInstallStoreForTest,
  runtimeInstallScopeKey,
  shortUnavailableReason,
  tryAcquireInstallStart,
} from './runtime-install-model';

let passed = 0;
let total = 0;
const failures: string[] = [];
function ck(name: string, ok: boolean, detail?: string) {
  total++;
  if (ok) passed++;
  else failures.push(`${name}${detail ? ` (${detail})` : ''}`);
}

const SAMPLE_RUNTIMES: WizardRuntime[] = [
  { id: 'claude-agent-sdk', label: 'Claude Agent SDK', models: ['claude-sonnet-4-6'] },
  { id: 'codex-app-server', label: 'Codex（推荐）', models: [] },
  { id: 'codex-sdk', label: 'Codex SDK（兼容模式）', models: [], advancedOf: 'codex-app-server' },
  { id: 'grok-build-acp', label: 'Grok', models: ['grok-build'] },
  { id: 'claude-code-cli', label: 'Claude Code（TUI 共存）', models: [] },
  { id: 'grok-build-cli', label: '共存模式（实验性）', models: [], advancedOf: 'grok-build-acp' },
  { id: 'opencode-cli', label: 'OpenCode', models: ['opencode/mimo-v2.6-flash-free'] },
  { id: 'antigravity-acp', label: 'Antigravity（ACP）', models: ['gemini-4-neon-high'] },
];

const ownerMe: AuthMe = {
  user: { user_id: 'u_owner', username: 'owner', role: 'owner' },
  current_network: 'net-a',
  networks: [{ network_id: 'net-a', member_role: 'owner' }],
};
const adminMe: AuthMe = {
  user: { user_id: 'u_admin', username: 'admin', role: 'member' },
  current_network: 'net-a',
  networks: [{ network_id: 'net-a', member_role: 'admin' }],
};
const memberMe: AuthMe = {
  user: { user_id: 'u_mem', username: 'mem', role: 'member' },
  current_network: 'net-a',
  networks: [{ network_id: 'net-a', member_role: 'member' }],
};

const stdDaemon: HostSupervisorDaemon = {
  daemon_node_id: 'd_macmini',
  alias: 'daemon-macmini',
  hostname: 'macmini.local',
  online: true,
  runtimes_supported: ['claude-agent-sdk', 'opencode-cli', 'codex-app-server', 'grok-build-acp', 'codex-sdk'],
  runtime_readiness: {
    'claude-agent-sdk': { ok: true, state: 'ready' },
    'opencode-cli': { ok: true, state: 'ready' },
    'codex-app-server': { ok: false, state: 'missing_cli', reason: '未安装 codex' },
    'grok-build-acp': { ok: false, state: 'not_logged_in', reason: '未登录' },
    'codex-sdk': { ok: false, state: 'no_network', reason: '网络不通' },
  },
  daemon_capabilities: {
    runtime_install_capable: true,
    installable_runtimes: ['codex'],
  },
};

// 1. 权限与能力门槛
{
  const ownerAuth = evaluateOperatorInstallAuth(ownerMe, 'net-a');
  const adminAuth = evaluateOperatorInstallAuth(adminMe, 'net-a');
  const memberAuth = evaluateOperatorInstallAuth(memberMe, 'net-a');
  const wrongNet = evaluateOperatorInstallAuth(ownerMe, 'net-other');
  const loadingAuth = evaluateOperatorInstallAuth(undefined, 'net-a');

  ck('owner and admin in same network are authorized', ownerAuth.allowed && adminAuth.allowed);
  ck('member, wrong-network, and unloaded auth fail closed',
    !memberAuth.allowed && !wrongNet.allowed && !loadingAuth.allowed && wrongNet.reason === 'wrong_network');

  const okElig = evaluateCodexInstallEligibility({
    runtimeId: 'codex-app-server',
    daemon: stdDaemon,
    supported: true,
    readinessState: 'missing_cli',
    auth: ownerAuth,
  });
  ck('codex-app-server with full capability + owner + online + missing_cli unlocks install', okElig.canInstall === true);

  const projected: HostSupervisorDaemon = {
    ...stdDaemon, daemon_capabilities: undefined, runtime_install_capable: true, installable_runtimes: ['codex'],
  };
  const permits = (daemon: HostSupervisorDaemon, auth = ownerAuth) => evaluateCodexInstallEligibility({
    runtimeId: 'codex-app-server', daemon, supported: true, readinessState: 'missing_cli', auth,
  }).canInstall;
  ck('Hub REST host projection enables install and recheck', permits(projected) && daemonCanRecheckRoute(projected, adminAuth));
  ck('REST host still requires role and connectivity', !permits(projected, memberAuth) && !permits({ ...projected, online: false }));
  ck('explicit top-level denial overrides older nested permissions',
    !permits({ ...stdDaemon, runtime_install_capable: false, installable_runtimes: ['codex'] })
    && !permits({ ...stdDaemon, runtime_install_capable: true, installable_runtimes: [] }));
  ck('never combine a partial REST projection with stale nested fields',
    !permits({ ...stdDaemon, runtime_install_capable: true }) && !permits({ ...stdDaemon, installable_runtimes: ['codex'] }));

  const sdkElig = evaluateCodexInstallEligibility({
    runtimeId: 'codex-sdk',
    daemon: stdDaemon,
    supported: true,
    readinessState: 'missing_cli',
    auth: ownerAuth,
  });
  ck('codex-sdk NEVER gets one-click install button', !sdkElig.canInstall && sdkElig.blockReason === 'not_codex_primary');

  const oldDaemon: HostSupervisorDaemon = { ...stdDaemon, daemon_capabilities: undefined };
  const oldElig = evaluateCodexInstallEligibility({
    runtimeId: 'codex-app-server',
    daemon: oldDaemon,
    supported: true,
    readinessState: 'missing_cli',
    auth: ownerAuth,
  });
  ck('old daemon without runtime_install_capable blocks install with upgrade guidance',
    !oldElig.canInstall && oldElig.blockReason === 'old_daemon' && oldElig.guidance.includes('请升级主机服务后再安装')
    && !daemonCanRecheckRoute(oldDaemon, ownerAuth));

  const noCodexAllowlist: HostSupervisorDaemon = {
    ...stdDaemon,
    daemon_capabilities: { runtime_install_capable: true, installable_runtimes: ['opencode'] },
  };
  const allowElig = evaluateCodexInstallEligibility({
    runtimeId: 'codex-app-server',
    daemon: noCodexAllowlist,
    supported: true,
    readinessState: 'missing_cli',
    auth: ownerAuth,
  });
  ck('missing codex in installable_runtimes shows 此主机不支持自动安装',
    !allowElig.canInstall && allowElig.blockReason === 'not_allowlisted' && allowElig.guidance === '此主机不支持自动安装');

  const offlineElig = evaluateCodexInstallEligibility({
    runtimeId: 'codex-app-server',
    daemon: { ...stdDaemon, online: false },
    supported: true,
    readinessState: 'missing_cli',
    auth: ownerAuth,
  });
  ck('offline daemon blocks install and recheck route',
    !offlineElig.canInstall && offlineElig.blockReason === 'offline' && !daemonCanRecheckRoute({ ...stdDaemon, online: false }, ownerAuth));

  const unauthElig = evaluateCodexInstallEligibility({
    runtimeId: 'codex-app-server',
    daemon: stdDaemon,
    supported: true,
    readinessState: 'missing_cli',
    auth: memberAuth,
  });
  ck('member user cannot install or call recheck route',
    !unauthElig.canInstall && unauthElig.blockReason === 'forbidden' && !daemonCanRecheckRoute(stdDaemon, memberAuth));

  const loginElig = evaluateCodexInstallEligibility({
    runtimeId: 'codex-app-server',
    daemon: stdDaemon,
    supported: true,
    readinessState: 'not_logged_in',
    auth: ownerAuth,
  });
  const netElig = evaluateCodexInstallEligibility({
    runtimeId: 'codex-app-server',
    daemon: stdDaemon,
    supported: true,
    readinessState: 'no_network',
    auth: ownerAuth,
  });
  ck('not_logged_in and no_network show guidance and never offer install',
    !loginElig.canInstall && loginElig.guidance === '先在该主机登录'
    && !netElig.canInstall && netElig.guidance === '检查主机网络或代理');
}

// 2. 双组拆分、排序、去重、搜索、父阻断 SDK 独立可选、缺上报与空组
{
  const ownerAuth = evaluateOperatorInstallAuth(ownerMe, 'net-a');
  const p = partitionWizardRuntimes({
    runtimes: SAMPLE_RUNTIMES,
    daemon: stdDaemon,
    query: '',
    selectedRuntimeId: 'claude-agent-sdk',
    advancedOpen: false,
    auth: ownerAuth,
  });
  ck('standard fixture yields 2 available + 3 unavailable with Codex first and unique IDs',
    p.availableVisibleCount === 2
    && p.unavailableItems.length === 3
    && p.unavailableItems[0].runtime.id === 'codex-app-server'
    && p.unavailableItems[0].canOneClickInstall === true
    && p.unavailableItems[0].shortReason === '未安装 CLI'
    && p.unavailableItems[1].runtime.id === 'grok-build-acp'
    && p.unavailableItems[1].shortReason === '未登录'
    && p.unavailableItems[2].runtime.id === 'codex-sdk'
    && p.unavailableItems[2].shortReason === '网络不通'
    && !p.searchEmpty);

  const searchCodex = partitionWizardRuntimes({
    runtimes: SAMPLE_RUNTIMES,
    daemon: stdDaemon,
    query: 'codex',
    selectedRuntimeId: 'claude-agent-sdk',
    advancedOpen: false,
    auth: ownerAuth,
  });
  ck('search filters both groups simultaneously without duplication',
    searchCodex.availableVisibleCount === 0
    && searchCodex.unavailableItems.length === 2
    && !searchCodex.searchEmpty);

  const searchMiss = partitionWizardRuntimes({
    runtimes: SAMPLE_RUNTIMES,
    daemon: stdDaemon,
    query: 'does-not-exist',
    selectedRuntimeId: 'claude-agent-sdk',
    advancedOpen: false,
    auth: ownerAuth,
  });
  ck('unmatched search sets searchEmpty=true cleanly',
    searchMiss.searchEmpty && searchMiss.availableVisibleCount === 0 && searchMiss.unavailableItems.length === 0);

  const sdkReadyDaemon: HostSupervisorDaemon = {
    ...stdDaemon,
    runtime_readiness: {
      ...stdDaemon.runtime_readiness,
      'codex-sdk': { ok: true, state: 'ready' },
    },
  };
  const pSdk = partitionWizardRuntimes({
    runtimes: SAMPLE_RUNTIMES,
    daemon: sdkReadyDaemon,
    query: '',
    selectedRuntimeId: 'claude-agent-sdk',
    advancedOpen: false,
    auth: ownerAuth,
  });
  ck('when parent codex-app-server is blocked and codex-sdk is ready, codex-sdk promotes independently to 可选 AI with zero duplicates',
    pSdk.availableVisibleCount === 3
    && pSdk.availableGroups.some(g => g.primary.id === 'codex-sdk' && g.promoted)
    && !pSdk.unavailableItems.some(i => i.runtime.id === 'codex-sdk')
    && pSdk.unavailableItems.some(i => i.runtime.id === 'codex-app-server'));

  const allBlockedDaemon: HostSupervisorDaemon = {
    ...stdDaemon,
    runtimes_supported: ['codex-app-server', 'grok-build-acp', 'codex-sdk'],
    runtime_readiness: {
      'codex-app-server': { ok: false, state: 'missing_cli', reason: '未安装 codex' },
      'grok-build-acp': { ok: false, state: 'not_logged_in', reason: '未登录' },
      'codex-sdk': { ok: false, state: 'no_network', reason: '网络不通' },
    },
  };
  const pAllBlocked = partitionWizardRuntimes({
    runtimes: SAMPLE_RUNTIMES,
    daemon: allBlockedDaemon,
    query: '',
    selectedRuntimeId: 'codex-app-server',
    advancedOpen: false,
    auth: ownerAuth,
  });
  ck('all-blocked host keeps 0 available and shows all 3 repair rows',
    pAllBlocked.totalAvailableCount === 0 && pAllBlocked.unavailableItems.length === 3);

  const noReadinessDaemon: HostSupervisorDaemon = {
    daemon_node_id: 'd_old',
    alias: 'daemon-old',
    online: true,
    runtimes_supported: ['claude-agent-sdk', 'opencode-cli'],
  };
  const pUnreported = partitionWizardRuntimes({
    runtimes: SAMPLE_RUNTIMES,
    daemon: noReadinessDaemon,
    query: '',
    selectedRuntimeId: 'claude-agent-sdk',
    advancedOpen: false,
    auth: ownerAuth,
  });
  ck('missing runtime_readiness never marks runtimes unavailable and hides empty bottom group',
    pUnreported.availableVisibleCount === 2 && pUnreported.unavailableItems.length === 0);

  const unsupportedDaemon: HostSupervisorDaemon = {
    ...stdDaemon,
    runtime_readiness: {
      ...stdDaemon.runtime_readiness,
      'antigravity-acp': { ok: false, state: 'unsupported_version' },
    },
  };
  const pUnsup = partitionWizardRuntimes({
    runtimes: SAMPLE_RUNTIMES,
    daemon: unsupportedDaemon,
    query: '',
    selectedRuntimeId: 'claude-agent-sdk',
    advancedOpen: false,
    auth: ownerAuth,
  });
  const agyRow = pUnsup.unavailableItems.find(i => i.runtime.id === 'antigravity-acp');
  ck('explicitly unsupported runtime renders 此主机暂不支持',
    !!agyRow && agyRow.shortReason === '此主机暂不支持' && shortUnavailableReason('unsupported_version', true) === '此主机暂不支持');
}

// 3. 状态机、并发单在途去重、错号丢弃、超时未确认、成功回读分流与脱敏错误映射
{
  resetRuntimeInstallStoreForTest();
  const scope1 = runtimeInstallScopeKey({ serverUrl: 'http://hub.a', token: 'tok1', networkId: 'net-a', daemonNodeId: 'd_1' });
  const scope2 = runtimeInstallScopeKey({ serverUrl: 'http://hub.a', token: 'tok1', networkId: 'net-a', daemonNodeId: 'd_2' });
  const scopeFromCfg = buildScopeFromConfig({ serverUrl: 'http://hub.a/', token: 'tok1', networkId: 'net-a' }, 'd_1');
  ck('scope key normalizes trailing slash and isolates same-alias hosts by daemon_node_id',
    scope1 === scopeFromCfg && scope1 !== scope2);

  const lock1 = tryAcquireInstallStart(scope1, 100);
  const lockDup = tryAcquireInstallStart(scope1, 101);
  ck('single in-flight start lock deduplicates rapid clicks',
    lock1 !== null && lock1.generation === 1 && lockDup === null
    && getRuntimeInstallEntry(scope1).phase === 'installing');
  releaseInstallStartLock(scope1);
  // Still installing → cannot acquire again until settled
  ck('busy installing phase blocks second start even after lock release',
    tryAcquireInstallStart(scope1, 102) === null);

  let cur = reduceStartResult(getRuntimeInstallEntry(scope1), 1, {
    kind: 'ok',
    requestId: 'req_codex_1',
    runtime: 'codex',
    state: 'installing',
    stage: 'download',
    version: null,
    errorCode: null,
  }, 200);
  ck('start ok binds requestId and stays installing',
    cur.phase === 'installing' && cur.requestId === 'req_codex_1' && phaseDisplayLabel(cur) === '正在安装…');

  // Wrong request_id response MUST be dropped without polluting state
  const afterWrongId = reducePollResult(cur, 1, 'req_codex_1', {
    kind: 'ok',
    requestId: 'req_other_999',
    runtime: 'codex',
    state: 'failed',
    stage: null,
    version: null,
    errorCode: 'network_error',
  }, 250);
  ck('mismatched request_id response is dropped with zero pollution',
    afterWrongId === cur && afterWrongId.phase === 'installing');

  // Stale generation response MUST be dropped
  const afterStaleGen = reducePollResult(cur, 0, 'req_codex_1', {
    kind: 'ok',
    requestId: 'req_codex_1',
    runtime: 'codex',
    state: 'failed',
    stage: null,
    version: null,
    errorCode: 'network_error',
  }, 260);
  ck('stale generation response is dropped', afterStaleGen === cur);

  // installing -> verifying -> succeeded(rechecking)
  cur = reducePollResult(cur, 1, 'req_codex_1', {
    kind: 'ok',
    requestId: 'req_codex_1',
    runtime: 'codex',
    state: 'verifying',
    stage: 'version_check',
    version: null,
    errorCode: null,
  }, 300);
  ck('verifying transition updates label without losing requestId',
    cur.phase === 'verifying' && phaseDisplayLabel(cur) === '正在验证…' && cur.requestId === 'req_codex_1');

  // Timeout/5xx during polling lands in unconfirmed while keeping requestId
  const unconf = reducePollResult(cur, 1, 'req_codex_1', {
    kind: 'unconfirmed',
    status: 502,
    requestId: 'req_codex_1',
  }, 350);
  ck('5xx/timeout falls into unconfirmed and preserves requestId for refresh (no blind reinstall)',
    unconf.phase === 'unconfirmed' && unconf.requestId === 'req_codex_1' && phaseDisplayLabel(unconf) === '结果待确认 · 刷新状态');

  // Refresh succeeds -> rechecking
  cur = reducePollResult(unconf, 1, 'req_codex_1', {
    kind: 'ok',
    requestId: 'req_codex_1',
    runtime: 'codex',
    state: 'succeeded',
    stage: 'done',
    version: '0.177.4',
    errorCode: null,
  }, 400);
  ck('succeeded enters rechecking with 已安装，正在检测… before readiness confirmation',
    cur.phase === 'rechecking' && phaseDisplayLabel(cur) === '已安装，正在检测…');

  // Post-install readback: not_logged_in -> NOT prematurely ready!
  const needsLogin = reducePostInstallReadback(cur, 1, {
    ...stdDaemon,
    runtime_readiness: {
      ...stdDaemon.runtime_readiness,
      'codex-app-server': { ok: false, state: 'not_logged_in', reason: '未登录' },
    },
  }, 450);
  ck('post-install readback not_logged_in clears install phase and never promotes to ready',
    needsLogin.phase === 'idle' && needsLogin.announcement.includes('登录'));

  // Post-install readback: missing codex-app-server or unknown -> unconfirmed AND locked out of 可选 AI!
  const missingCodexDaemon: HostSupervisorDaemon = {
    ...stdDaemon,
    runtime_readiness: {
      'claude-agent-sdk': { ok: true, state: 'ready' },
      'opencode-cli': { ok: true, state: 'ready' },
      'grok-build-acp': { ok: false, state: 'not_logged_in', reason: '未登录' },
      'codex-sdk': { ok: false, state: 'no_network', reason: '网络不通' },
    },
  };
  const unknownCodexDaemon: HostSupervisorDaemon = {
    ...stdDaemon,
    runtime_readiness: {
      ...stdDaemon.runtime_readiness,
      'codex-app-server': { ok: false, state: 'unknown', reason: '检测超时' },
    },
  };
  const unconfMissing = reducePostInstallReadback(cur, 1, missingCodexDaemon, 455);
  const unconfUnknown = reducePostInstallReadback(cur, 1, unknownCodexDaemon, 456);
  const ownerAuth2 = evaluateOperatorInstallAuth(ownerMe, 'net-a');
  const partMissing = partitionWizardRuntimes({
    runtimes: SAMPLE_RUNTIMES,
    daemon: missingCodexDaemon,
    query: '',
    selectedRuntimeId: 'claude-agent-sdk',
    advancedOpen: false,
    auth: ownerAuth2,
    installEntry: unconfMissing,
  });
  const partUnknown = partitionWizardRuntimes({
    runtimes: SAMPLE_RUNTIMES,
    daemon: unknownCodexDaemon,
    query: '',
    selectedRuntimeId: 'claude-agent-sdk',
    advancedOpen: false,
    auth: ownerAuth2,
    installEntry: unconfUnknown,
  });
  ck('succeeded -> missing/unknown keeps Codex unconfirmed, non-selectable, in 尚未启用 with refresh enabled, while legacy idle host remains selectable',
    unconfMissing.phase === 'unconfirmed'
    && unconfMissing.requestId === null
    && unconfUnknown.phase === 'unconfirmed'
    && isCodexInstallUnconfirmedGate(unconfMissing)
    && !isRuntimeSelectableOnDaemon(missingCodexDaemon, 'codex-app-server', unconfMissing)
    && !isRuntimeSelectableOnDaemon(unknownCodexDaemon, 'codex-app-server', unconfUnknown)
    && isRuntimeSelectableOnDaemon(missingCodexDaemon, 'codex-app-server', idleInstallEntry(0))
    && isRuntimeSelectableOnDaemon(unknownCodexDaemon, 'codex-app-server', idleInstallEntry(0))
    && partMissing.availableVisibleCount === 2
    && partMissing.unavailableItems.some(i => i.runtime.id === 'codex-app-server' && i.canOneClickInstall && i.shortReason === '安装结果待确认')
    && partUnknown.availableVisibleCount === 2
    && partUnknown.unavailableItems.some(i => i.runtime.id === 'codex-app-server' && i.canOneClickInstall && i.shortReason === '安装结果待确认'));

  // Post-install readback: still missing_cli -> stays unconfirmed
  const stillMissing = reducePostInstallReadback(cur, 1, stdDaemon, 460);
  ck('post-install readback still missing_cli stays unconfirmed', stillMissing.phase === 'unconfirmed');

  // Post-install readback: ready -> moves to ready & announces Codex 已可用
  const readyDone = reducePostInstallReadback(cur, 1, {
    ...stdDaemon,
    runtime_readiness: {
      ...stdDaemon.runtime_readiness,
      'codex-app-server': { ok: true, state: 'ready', version: '0.177.4' },
    },
  }, 500);
  ck('post-install readback ready announces Codex 已可用 and unlocks gate',
    readyDone.phase === 'ready' && readyDone.announcement === 'Codex 已可用' && !isCodexInstallUnconfirmedGate(readyDone));

  // Sanitized error mapping never leaks raw paths / secrets
  ck('describeRuntimeInstallError maps allowlisted codes and drops raw paths/secrets',
    describeRuntimeInstallError('download_failed') === '下载失败，请检查主机网络'
    && describeRuntimeInstallError('npm_not_found').includes('npm')
    && describeRuntimeInstallError('/Users/secret/token=sk-12345') === '安装失败，请重试或手动安装'
    && sanitizeInstallErrorCode('/etc/passwd; rm -rf') === null
    && sanitizeInstallRequestId('req_ok-123') === 'req_ok-123'
    && sanitizeInstallRequestId('bad req id with spaces') === null);

  // Start timeout lands in unconfirmed with null requestId
  const startTimeout = reduceStartResult(
    { ...idleInstallEntry(2), phase: 'installing' },
    2,
    { kind: 'unconfirmed', status: 504, requestId: null },
    600,
  );
  ck('start timeout lands in unconfirmed with null requestId',
    startTimeout.phase === 'unconfirmed' && startTimeout.requestId === null);
}

// 4. 源码接线护栏（Windows CRLF 兼容）
{
  const read = (p: string) => readFileSync(new URL(p, import.meta.url), 'utf8').replace(/\r\n?/g, '\n');
  const apiSrc = read('./api.ts');
  const wizSrc = read('./CreateNodeWizardScreen.tsx');
  const secSrc = read('./UnavailableAiSection.tsx');

  ck('api.ts adds optional daemon_capabilities projection without breaking old hubs',
    apiSrc.includes('daemon_capabilities?: {')
    && apiSrc.includes('runtime_install_capable?: boolean;')
    && apiSrc.includes('installable_runtimes?: string[];'));

  const availIdx = wizSrc.indexOf('testID="create-runtime-available-group"');
  const unavailIdx = wizSrc.indexOf('<UnavailableAiSection');
  const genIdx = wizSrc.indexOf('testID="opencode-generation-options"');
  const provIdx = wizSrc.indexOf('<WizardHubProviderPicker');
  ck('CreateNodeWizardScreen mounts UnavailableAiSection right after 可选 AI and before 代际/Provider, replacing old UnavailableAi, with unified unconfirmed gate, epoch guard, honest recheck, and focusin guard',
    availIdx > 0 && unavailIdx > availIdx && unavailIdx < genIdx && unavailIdx < provIdx
    && !wizSrc.includes('<UnavailableAi ')
    && wizSrc.includes('testID="runtime-install-live-region"')
    && wizSrc.includes('isCodexInstallUnconfirmedGate(installEntry)')
    && wizSrc.includes('snapshotAppliedEpochRef')
    && wizSrc.includes('检测结果待确认')
    && wizSrc.includes("addEventListener('focusin'"));

  ck('UnavailableAiSection enforces >=64 row height, >=88x44 install button, >=44x44 actions, AA contrast, real icon testIDs, and unavailableAiCommand',
    secSrc.includes('minHeight: 64,')
    && secSrc.includes('minWidth: 88,')
    && secSrc.includes('minHeight: 44,')
    && secSrc.includes('pickAccessibleColor(')
    && secSrc.includes('testID="create-runtime-recheck-icon"')
    && secSrc.includes('testID={`unavailable-help-icon-${id}`}')
    && secSrc.includes("unavailableAiCommand('codex-app-server', 'missing_cli')"));
}

if (failures.length) {
  for (const f of failures) console.error(`FAIL: ${f}`);
  console.log(`\n${passed}/${total} passed`);
  process.exit(1);
}
console.log(`runtime-install-6197: ${passed}/${total} passed`);
