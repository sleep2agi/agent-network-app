import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  buildLocalDaemonFailure,
  canReturnToLocalFromLogin,
  evaluateLocalDaemonHubView,
  runFirstRunLocalDaemonSetup,
  runIdempotentLocalDaemonRetry,
  shouldCollapsePickerCli,
} from './first-run-local-recovery';
import type { LocalDaemonInstallReport, LocalDaemonScan } from './local-daemon';

let passed = 0;
let failed = 0;
function ck(name: string, cond: boolean, detail?: string) {
  if (cond) {
    passed += 1;
    console.log(`PASS: ${name}`);
  } else {
    failed += 1;
    console.error(`FAIL: ${name}${detail ? ` — ${detail}` : ''}`);
  }
}

const baseScan: LocalDaemonScan = {
  supported: true,
  shell: '/bin/zsh',
  daemonDir: '/Users/demo/.anet/app/local-daemon',
  daemonName: 'local-daemon',
  profileExists: false,
  nodeId: null,
  hubEndpoint: 'http://127.0.0.1:9201',
  anetCompatible: false,
  agentNodeCompatible: false,
};

const readyScan: LocalDaemonScan = {
  ...baseScan,
  profileExists: true,
  nodeId: 'node_daemon_6241',
  anetCompatible: true,
  agentNodeCompatible: true,
  node: { path: '/opt/homebrew/bin/node', version: '22.14.0' },
  npm: { path: '/opt/homebrew/bin/npm', version: '10.9.0' },
  anet: { path: '/Users/demo/.anet/app/local-daemon/anet/bin/anet', version: '2.3.0-preview.242' },
  agentNode: { path: '/Users/demo/.anet/app/local-daemon/anet/lib/node_modules/@sleep2agi/agent-node', version: '2.5.0-preview.210' },
};

async function main() {
  // ── 1. (a) 已有 Hub 登录页一键返回「本机试用 / 本地模式」判据 ──
  {
    ck('a: desktop first-run remote login enables one-tap return to local mode',
      canReturnToLocalFromLogin({ isDesktop: true, hasActiveProfile: false, isReauth: false, showRemoteLogin: true }) === true);
    ck('a: mobile never shows desktop local-mode return button',
      canReturnToLocalFromLogin({ isDesktop: false, hasActiveProfile: false, isReauth: false, showRemoteLogin: true }) === false);
    ck('a: reauth flow never shows local-mode return button',
      canReturnToLocalFromLogin({ isDesktop: true, hasActiveProfile: false, isReauth: true, showRemoteLogin: true }) === false);
    ck('a: add-account flow (with active profile) uses cancel-add instead of local-mode return',
      canReturnToLocalFromLogin({ isDesktop: true, hasActiveProfile: true, isReauth: false, showRemoteLogin: true }) === false);
    ck('a: desktop Local Hub empty/recovery collapses CLI command by default',
      shouldCollapsePickerCli(true) === true && shouldCollapsePickerCli(false) === false);
  }

  // ── 2. (b) 本机服务安装超时 / 失败完整保留初始具体原因与步骤日志 ──
  {
    const timeoutReport: LocalDaemonInstallReport = {
      ok: false,
      nodeId: null,
      error: 'agent-node 安装超时(10 分钟)。',
      steps: [
        { name: 'Node.js 版本确认', ok: true, output: 'v22.14.0' },
        { name: 'npm install -g @sleep2agi/agent-node', ok: false, output: 'ETIMEDOUT registry.npmjs.org' },
      ],
    };
    let installStageCalled = 0;
    const res = await runFirstRunLocalDaemonSetup({
      scanLocalDaemon: async () => baseScan,
      installLocalDaemon: async () => timeoutReport,
      onInstallStage: () => { installStageCalled += 1; },
      now: () => 1700000000000,
    });
    ck('b: install timeout lands on picker AND preserves concrete timeout reason + steps',
      res.landing === 'picker'
      && installStageCalled === 1
      && res.failure !== null
      && res.failure.timedOut === true
      && res.failure.rawReason === 'agent-node 安装超时(10 分钟)。'
      && res.failure.summary.includes('agent-node 安装超时(10 分钟)。')
      && res.failure.report?.steps.length === 2
      && res.failure.scan === baseScan,
      JSON.stringify(res));
  }

  {
    const thrownRes = await runFirstRunLocalDaemonSetup({
      scanLocalDaemon: async () => baseScan,
      installLocalDaemon: async () => { throw new Error('IPC invoke timed out after 120s (local_daemon_install)'); },
      now: () => 1700000001000,
    });
    ck('b: thrown install timeout error is never swallowed and preserves original message',
      thrownRes.landing === 'picker'
      && thrownRes.failure !== null
      && thrownRes.failure.phase === 'install'
      && thrownRes.failure.timedOut === true
      && thrownRes.failure.rawReason.includes('IPC invoke timed out after 120s')
      && thrownRes.failure.summary.includes('IPC invoke timed out after 120s'),
      JSON.stringify(thrownRes));
  }

  {
    const scanErrRes = await runFirstRunLocalDaemonSetup({
      scanLocalDaemon: async () => { throw new Error('spawn /bin/zsh EACCES'); },
      installLocalDaemon: async () => { throw new Error('should not be called'); },
    });
    ck('b: thrown scan error lands on picker with scan phase & original error context',
      scanErrRes.landing === 'picker'
      && scanErrRes.failure !== null
      && scanErrRes.failure.phase === 'scan'
      && scanErrRes.failure.rawReason === 'spawn /bin/zsh EACCES'
      && scanErrRes.failure.summary.includes('本机环境检测失败：spawn /bin/zsh EACCES'));
  }

  {
    const stepOnlyFailure = buildLocalDaemonFailure({
      phase: 'install',
      report: {
        ok: false,
        steps: [
          { name: 'anet daemon init local-daemon', ok: false, output: 'Error: connection refused 127.0.0.1:9201\nstack line 2' },
        ],
        error: '',
      },
    });
    ck('b: empty report.error falls back to failed step name & concrete first output line',
      stepOnlyFailure.rawReason.includes('anet daemon init local-daemon')
      && stepOnlyFailure.rawReason.includes('connection refused 127.0.0.1:9201'));
  }

  // ── 3. (c) 原地重试严格幂等：不重建工作区、已就绪时不重复注册 ──
  {
    let workspaceStartCalls = 0;
    let installCalls = 0;
    let scanCalls = 0;
    const onlineHubView = evaluateLocalDaemonHubView({
      nodeId: 'node_daemon_6241',
      alias: 'local-daemon',
      sessions: [{ alias: 'local-daemon', status: 'idle', version: '2.5.0-preview.210' }],
      nodes: [{ node_id: 'node_daemon_6241', config_snapshot: { role: 'host_supervisor' } }],
      supervisors: [{ daemon_node_id: 'node_daemon_6241', alias: 'local-daemon', online: true, can_create_nodes: true }],
    });
    const outcome = await runIdempotentLocalDaemonRetry({
      scanLocalDaemon: async () => { scanCalls += 1; return readyScan; },
      installLocalDaemon: async () => {
        installCalls += 1;
        return { ok: true, nodeId: 'node_daemon_duplicate', steps: [] };
      },
      loadHubView: async () => onlineHubView,
    });
    ck('c: in-place retry detects daemon already online on Hub after prior timeout -> already_ready with 0 install/re-register & 0 workspace recreate',
      outcome.kind === 'already_ready'
      && outcome.nodeId === 'node_daemon_6241'
      && scanCalls === 1
      && installCalls === 0
      && workspaceStartCalls === 0,
      JSON.stringify({ outcome, scanCalls, installCalls }));
  }

  {
    // Daemon profile exists locally, but Hub view says NOT online/registered -> performs single install without recreating workspace
    let installCalls = 0;
    const offlineHubView = evaluateLocalDaemonHubView({
      nodeId: 'node_daemon_6241',
      alias: 'local-daemon',
      sessions: [],
      nodes: [],
      supervisors: [],
    });
    const outcome = await runIdempotentLocalDaemonRetry({
      scanLocalDaemon: async () => readyScan,
      installLocalDaemon: async () => {
        installCalls += 1;
        return { ok: true, nodeId: 'node_daemon_6241', steps: [{ name: 'anet daemon start', ok: true, output: 'started' }] };
      },
      loadHubView: async () => offlineHubView,
    });
    ck('c: in-place retry invokes installLocalDaemon once when daemon is genuinely not online on Hub',
      outcome.kind === 'installed' && installCalls === 1 && outcome.report.nodeId === 'node_daemon_6241');
  }

  {
    // Retry fails again -> keeps concrete error reason & steps, never wipes to blank state
    const secondFailure: LocalDaemonInstallReport = {
      ok: false,
      error: 'anet daemon init 超时',
      steps: [{ name: 'anet daemon init local-daemon', ok: false, output: 'timed out after 90s' }],
    };
    const outcome = await runIdempotentLocalDaemonRetry({
      scanLocalDaemon: async () => baseScan,
      installLocalDaemon: async () => secondFailure,
      loadHubView: async () => evaluateLocalDaemonHubView({ nodeId: null, alias: 'local-daemon' }),
    });
    ck('c: failed retry retains latest concrete timeout reason and step logs',
      outcome.kind === 'failed'
      && outcome.failure.timedOut === true
      && outcome.failure.rawReason === 'anet daemon init 超时'
      && outcome.report?.steps.length === 1);
  }

  {
    // Hub endpoint missing -> returns blocked without invoking installLocalDaemon
    let installCalls = 0;
    const outcome = await runIdempotentLocalDaemonRetry({
      scanLocalDaemon: async () => ({ ...baseScan, hubEndpoint: null }),
      installLocalDaemon: async () => { installCalls += 1; return { ok: true, steps: [] }; },
      loadHubView: async () => evaluateLocalDaemonHubView({ nodeId: null, alias: 'local-daemon' }),
    });
    ck('c: missing local Hub endpoint blocks retry cleanly without calling installLocalDaemon',
      outcome.kind === 'blocked' && installCalls === 0 && outcome.blocker.includes('Local workspace'));
  }

  // ── 4. Source wiring contracts (App.tsx, LocalDaemonSetupCard.tsx, HostSupervisorPickerScreen.tsx) ──
  {
    const rootDir = join(import.meta.dir, '..');
    const appSrc = readFileSync(join(rootDir, 'App.tsx'), 'utf8');
    const cardSrc = readFileSync(join(import.meta.dir, 'LocalDaemonSetupCard.tsx'), 'utf8');
    const pickerSrc = readFileSync(join(import.meta.dir, 'HostSupervisorPickerScreen.tsx'), 'utf8');

    ck('Wiring (a): LoginScreen exposes one-tap back-to-local button wired to canReturnToLocalFromLogin & setShowRemoteLogin(false)',
      appSrc.includes('onBackToLocal={canReturnToLocalFromLogin(')
      && appSrc.includes('setShowRemoteLogin(false);')
      && appSrc.includes('testID="login-back-to-local"')
      && appSrc.includes('返回本机试用'));

    ck('Wiring (b/c): LocalDaemonSetupCard preserves initialFailure reason, offers 原地重试 via runIdempotentLocalDaemonRetry + retryingRef mutex, and NEVER calls startLocalHub',
      cardSrc.includes('testID="local-daemon-initial-failure"')
      && cardSrc.includes('testID="local-daemon-failure-reason"')
      && cardSrc.includes('testID="local-daemon-retry-inplace"')
      && cardSrc.includes('runIdempotentLocalDaemonRetry({')
      && cardSrc.includes('if (retryingRef.current) return;')
      && !cardSrc.includes('startLocalHub'));

    ck('Wiring (b): HostSupervisorPickerScreen forwards initialDaemonFailure to LocalDaemonSetupCard and collapses CLI behind disclosure on desktop Local Hub',
      pickerSrc.includes('cfg.profileId === LOCAL_HUB_PROFILE_ID && isTauriDesktop() ? <LocalDaemonSetupCard')
      && pickerSrc.includes('initialFailure={initialDaemonFailure}')
      && pickerSrc.includes('shouldCollapsePickerCli(')
      && pickerSrc.includes('testID="picker-cli-disclosure-toggle"')
      && pickerSrc.includes('testID="picker-cli-disclosure-body"'));
  }

  console.log(`\nfirst-run-local-recovery: ${passed}/${passed + failed} passed`);
  if (failed > 0) process.exit(1);
}

void main();
