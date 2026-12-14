// #6238 Step 3 — 原生 Windows Daemon 运行时边界解析、向导内说明、拒绝错误文案与向后兼容回归单测（CRLF 兼容）。
// @ts-expect-error app tsconfig 不带 node 类型；运行时由 bun 提供。
import { readFileSync } from 'node:fs';
import type { HostSupervisorDaemon } from './api';
import { buildDaemonOverview } from './daemon-overview';
import { evaluateOperatorInstallAuth, partitionWizardRuntimes } from './runtime-install-model';
import type { AuthMe } from './user-admin';
import type { WizardRuntime } from './wizard-runtime-groups';
import {
  buildWindowsWizardGuidance,
  daemonForWizardPartition,
  daemonHostPlatform,
  daemonWindowsRuntimeBoundaries,
  describeWindowsRuntimeRefusalError,
  formatHostPlatformLabel,
  isNativeWindowsDaemon,
  isRuntimeBlockedByWindowsBoundary,
  normalizeHostSupervisorWindowsFields,
  parseWindowsRuntimeBoundaries,
  type WindowsRuntimeBoundariesMap,
} from './windows-runtime-boundaries';

let passed = 0;
let total = 0;
const failures: string[] = [];
function ck(name: string, ok: boolean, detail?: string) {
  total++;
  if (ok) {
    passed++;
    console.log('✅', name);
  } else {
    failures.push(`${name}${detail ? ` (${detail})` : ''}`);
    console.error('❌', name, detail ?? '');
  }
}

const STEP1_WIN_BOUNDARIES: WindowsRuntimeBoundariesMap = {
  'claude-agent-sdk': {
    runtime: 'claude-agent-sdk',
    kind: 'daemon_supported',
    daemon_create_supported: true,
    cli_path_available: true,
    reason: 'Supported by native Windows daemon create_node.',
  },
  'codex-app-server': {
    runtime: 'codex-app-server',
    kind: 'cli_only',
    daemon_create_supported: false,
    cli_path_available: true,
    reason: 'Not supported by native Windows daemon create_node; use Windows CLI co-presence.',
    entry_hint: 'anet node create <name> --runtime codex-app-server --copresence',
  },
  'codex-sdk': {
    runtime: 'codex-sdk',
    kind: 'unsupported',
    daemon_create_supported: false,
    cli_path_available: false,
    reason: 'Headless codex-sdk is not supported on native Windows daemon.',
  },
  'opencode-cli': {
    runtime: 'opencode-cli',
    kind: 'cli_shared_v2_only',
    daemon_create_supported: false,
    cli_path_available: true,
    reason: 'Native Windows does not support OpenCode V1 or node-owned server; CLI client to shared V2 server only.',
    entry_hint: '%USERPROFILE%\\.anet\\opencode-shared-server.json',
  },
  'antigravity-acp': {
    runtime: 'antigravity-acp',
    kind: 'opt_in_disabled',
    daemon_create_supported: false,
    cli_path_available: false,
    reason: 'Disabled by default on native Windows daemon.',
    entry_hint: 'ANET_ALLOW_ACP_WINDOWS=1',
  },
  'claude-code-cli': {
    runtime: 'claude-code-cli',
    kind: 'unsupported',
    daemon_create_supported: false,
    cli_path_available: false,
    reason: 'Not supported on native Windows daemon.',
  },
  'grok-build-acp': {
    runtime: 'grok-build-acp',
    kind: 'unsupported',
    daemon_create_supported: false,
    cli_path_available: false,
    reason: 'Not supported on native Windows daemon.',
  },
  'grok-build-cli': {
    runtime: 'grok-build-cli',
    kind: 'unsupported',
    daemon_create_supported: false,
    cli_path_available: false,
    reason: 'Not supported on native Windows daemon.',
  },
};

const WIZARD_RUNTIMES: WizardRuntime[] = [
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
  current_network: 'net-win',
  networks: [{ network_id: 'net-win', member_role: 'owner' }],
};

// 1. Forward-compatible parsing (top-level, nested daemon_capabilities, malformed inputs)
{
  const topWinDaemon: HostSupervisorDaemon = {
    daemon_node_id: 'd_win_top',
    alias: 'win-box',
    hostname: 'WIN-DESKTOP',
    online: true,
    runtimes_supported: ['claude-agent-sdk'],
    host_platform: 'WIN32 ',
    windows_runtime_boundaries: STEP1_WIN_BOUNDARIES,
    runtime_readiness: {
      'claude-agent-sdk': { ok: true, state: 'ready', cli: 'bundled' },
    },
  };
  const normalized = normalizeHostSupervisorWindowsFields(topWinDaemon);
  ck('normalizes top-level host_platform and windows_runtime_boundaries',
    normalized.host_platform === 'win32'
    && normalized.windows_runtime_boundaries?.['codex-app-server']?.kind === 'cli_only'
    && isNativeWindowsDaemon(normalized));

  const nestedCapDaemon: HostSupervisorDaemon = {
    daemon_node_id: 'd_win_cap',
    alias: 'win-cap-box',
    online: true,
    runtimes_supported: ['claude-agent-sdk'],
    daemon_capabilities: {
      runtime_install_capable: false,
      installable_runtimes: [],
      host_platform: 'win32',
      windows_runtime_boundaries: STEP1_WIN_BOUNDARIES,
    },
  };
  const normalizedCap = normalizeHostSupervisorWindowsFields(nestedCapDaemon);
  ck('reads host_platform and windows_runtime_boundaries from daemon_capabilities',
    daemonHostPlatform(nestedCapDaemon) === 'win32'
    && daemonWindowsRuntimeBoundaries(nestedCapDaemon)?.['opencode-cli']?.kind === 'cli_shared_v2_only'
    && normalizedCap.host_platform === 'win32'
    && isNativeWindowsDaemon(normalizedCap));

  const badMixed = parseWindowsRuntimeBoundaries({
    good: { runtime: 'codex-app-server', kind: 'cli_only', daemon_create_supported: false, cli_path_available: true, reason: 'ok' },
    badNull: null,
    badMissingBool: { runtime: 'x', kind: 'unsupported', reason: 'missing bool' },
    badArray: ['not', 'an', 'object'],
    unknownKind: { runtime: 'future-rt', kind: 'future_kind', daemon_create_supported: false, reason: 'future' },
  });
  ck('drops malformed entries safely and keeps valid/forward-compatible entries',
    badMixed !== null
    && Object.keys(badMixed).length === 2
    && badMixed['codex-app-server']?.kind === 'cli_only'
    && badMixed['future-rt']?.kind === 'unsupported');

  ck('returns null on non-object or empty boundaries',
    parseWindowsRuntimeBoundaries(null) === null
    && parseWindowsRuntimeBoundaries([]) === null
    && parseWindowsRuntimeBoundaries({}) === null);
}

// 2. Legacy Hub missing fields & Linux / macOS zero-regression
{
  const legacyDaemon: HostSupervisorDaemon = {
    daemon_node_id: 'd_legacy',
    alias: 'legacy-host',
    hostname: 'legacy-1',
    online: true,
    runtimes_supported: ['claude-agent-sdk', 'codex-app-server', 'opencode-cli'],
    runtime_readiness: {
      'claude-agent-sdk': { ok: true, state: 'ready' },
      'codex-app-server': { ok: false, state: 'missing_cli', reason: 'codex missing' },
    },
  };
  const normalizedLegacy = normalizeHostSupervisorWindowsFields(legacyDaemon);
  ck('legacy Hub daemon without new fields degrades cleanly and returns identical reference',
    normalizedLegacy === legacyDaemon
    && !isNativeWindowsDaemon(legacyDaemon)
    && !isRuntimeBlockedByWindowsBoundary(legacyDaemon, 'codex-app-server')
    && buildWindowsWizardGuidance(legacyDaemon, { selectedRuntimeId: 'codex-app-server', canSwitchToClaudeSdk: true }) === null
    && daemonForWizardPartition(legacyDaemon, WIZARD_RUNTIMES.map(r => r.id)) === legacyDaemon);

  const linuxDaemon: HostSupervisorDaemon = {
    daemon_node_id: 'd_linux',
    alias: 'linux-host',
    hostname: 'ubuntu-1',
    online: true,
    host_platform: 'linux',
    runtimes_supported: ['claude-agent-sdk', 'codex-app-server', 'opencode-cli'],
    runtime_readiness: {
      'claude-agent-sdk': { ok: true, state: 'ready' },
      'opencode-cli': { ok: false, state: 'missing_cli', cli: 'missing', reason: 'opencode not found' },
    },
  };
  const macDaemon: HostSupervisorDaemon = {
    daemon_node_id: 'd_mac',
    alias: 'mac-mini',
    hostname: 'macmini.local',
    online: true,
    host_platform: 'darwin',
    runtimes_supported: ['claude-agent-sdk', 'codex-app-server'],
  };
  ck('Linux and macOS daemons never show Windows boundary panel or block runtimes',
    !isNativeWindowsDaemon(linuxDaemon)
    && !isNativeWindowsDaemon(macDaemon)
    && formatHostPlatformLabel(daemonHostPlatform(linuxDaemon)) === 'Linux'
    && formatHostPlatformLabel(daemonHostPlatform(macDaemon)) === 'macOS'
    && buildWindowsWizardGuidance(linuxDaemon, { selectedRuntimeId: 'opencode-cli', canSwitchToClaudeSdk: true }) === null
    && buildWindowsWizardGuidance(macDaemon, { selectedRuntimeId: 'codex-app-server', canSwitchToClaudeSdk: true }) === null);

  const linuxOverview = buildDaemonOverview({
    nowMs: Date.parse('2026-12-14T10:00:00Z'),
    hostsLoaded: true,
    sessions: [],
    alias: 'linux-host',
    nodeId: 'd_linux',
    supervisor: linuxDaemon,
    listing: 'listed',
    daemonVersion: '2.6.0',
    localScan: null,
    scanned: false,
  });
  ck('Linux overview reports OS=Linux and preserves normal opencode missing_cli install gap',
    linuxOverview.os.find(row => row.key === 'os')?.value === 'Linux'
    && linuxOverview.hostPlatform === 'linux'
    && linuxOverview.windowsRuntimeBoundaries === null
    && linuxOverview.gaps.some(g => g.id === 'opencode-cli' && g.command === 'npm install -g opencode-ai'));
}

// 3. Native Windows gating, guidance, partition & daemon-overview integration
{
  const winDaemon: HostSupervisorDaemon = {
    daemon_node_id: 'd_win',
    alias: 'win-dev',
    hostname: 'WIN11-WORK',
    online: true,
    host_platform: 'win32',
    // Intentionally include codex-app-server & runtime_install_capable to prove defense-in-depth gating!
    runtimes_supported: ['claude-agent-sdk', 'codex-app-server'],
    runtime_readiness: {
      'claude-agent-sdk': { ok: true, state: 'ready', cli: 'bundled' },
      'codex-app-server': { ok: false, state: 'missing_cli', cli: 'missing' },
      'opencode-cli': { ok: false, state: 'missing_cli', cli: 'missing' },
      'antigravity-acp': { ok: false, state: 'unknown' },
    },
    daemon_capabilities: {
      runtime_install_capable: true,
      installable_runtimes: ['codex'],
    },
    windows_runtime_boundaries: STEP1_WIN_BOUNDARIES,
  };

  ck('blocks unsupported Windows runtimes while allowing claude-agent-sdk',
    !isRuntimeBlockedByWindowsBoundary(winDaemon, 'claude-agent-sdk')
    && isRuntimeBlockedByWindowsBoundary(winDaemon, 'codex-app-server')
    && isRuntimeBlockedByWindowsBoundary(winDaemon, 'codex-sdk')
    && isRuntimeBlockedByWindowsBoundary(winDaemon, 'opencode-cli')
    && isRuntimeBlockedByWindowsBoundary(winDaemon, 'antigravity-acp')
    && isRuntimeBlockedByWindowsBoundary(winDaemon, 'claude-code-cli')
    && isRuntimeBlockedByWindowsBoundary(winDaemon, 'grok-build-acp'));

  const winWithAgyEnabled: HostSupervisorDaemon = {
    ...winDaemon,
    windows_runtime_boundaries: {
      ...STEP1_WIN_BOUNDARIES,
      'antigravity-acp': {
        runtime: 'antigravity-acp',
        kind: 'daemon_supported',
        daemon_create_supported: true,
        cli_path_available: true,
        reason: 'Enabled via ANET_ALLOW_ACP_WINDOWS=1.',
      },
    },
  };
  ck('allows antigravity-acp when Windows daemon explicitly reports daemon_create_supported=true',
    !isRuntimeBlockedByWindowsBoundary(winWithAgyEnabled, 'antigravity-acp'));

  const partitionedDaemon = daemonForWizardPartition(winDaemon, WIZARD_RUNTIMES.map(r => r.id));
  const part = partitionWizardRuntimes({
    runtimes: WIZARD_RUNTIMES,
    daemon: partitionedDaemon,
    query: '',
    selectedRuntimeId: 'claude-agent-sdk',
    advancedOpen: false,
    auth: evaluateOperatorInstallAuth(ownerMe, 'net-win'),
  });
  const codexUnavailable = part.unavailableItems.find(item => item.runtime.id === 'codex-app-server');
  ck('wizard partition excludes Windows-blocked runtimes from available and never offers one-click Codex install on Windows',
    part.availableVisibleCount === 1
    && part.availableGroups[0]?.primary.id === 'claude-agent-sdk'
    && codexUnavailable !== undefined
    && codexUnavailable.canOneClickInstall === false);

  const guidance = buildWindowsWizardGuidance(winDaemon, {
    selectedRuntimeId: 'opencode-cli',
    canSwitchToClaudeSdk: true,
  });
  ck('builds actionable Windows wizard guidance with supported summary, selected refusal, switch button, and CLI/V2 guides',
    guidance !== null
    && guidance.supportedLabels.includes('Claude Agent SDK')
    && guidance.canSwitchToClaudeSdk === true
    && guidance.selectedBlockedReason !== null && guidance.selectedBlockedReason.includes('OpenCode')
    && guidance.unsupportedRows.some(r => r.runtimeId === 'codex-app-server' && r.shortTag === '仅本机 CLI 共存')
    && guidance.unsupportedRows.some(r => r.runtimeId === 'opencode-cli' && r.entryHint === '%USERPROFILE%\\.anet\\opencode-shared-server.json')
    && guidance.cliGuides.some(g => g.id === 'codex-cli' && g.command?.includes('--runtime codex-app-server --copresence'))
    && guidance.cliGuides.some(g => g.id === 'opencode-v2-shared' && g.detail.includes('opencodeUnsafeTools=true') && g.command?.includes('opencode-shared-server.json'))
    && guidance.cliGuides.some(g => g.id === 'antigravity-opt-in' && g.command === 'ANET_ALLOW_ACP_WINDOWS=1'));

  const guidanceOnClaude = buildWindowsWizardGuidance(winDaemon, {
    selectedRuntimeId: 'claude-agent-sdk',
    canSwitchToClaudeSdk: true,
  });
  ck('hides switch-to-Claude button and selectedBlockedReason when Claude Agent SDK is already selected',
    guidanceOnClaude !== null
    && guidanceOnClaude.canSwitchToClaudeSdk === false
    && guidanceOnClaude.selectedBlockedReason === null);

  const winPlatformOnly: HostSupervisorDaemon = {
    daemon_node_id: 'd_win_min',
    alias: 'win-minimal',
    online: true,
    host_platform: 'win32',
  };
  const minimalGuidance = buildWindowsWizardGuidance(winPlatformOnly, {
    selectedRuntimeId: 'claude-agent-sdk',
    canSwitchToClaudeSdk: true,
  });
  ck('host_platform=win32 without boundaries still surfaces accurate default Codex and OpenCode guidance',
    minimalGuidance !== null
    && minimalGuidance.unsupportedRows.some(r => r.runtimeId === 'codex-app-server')
    && minimalGuidance.unsupportedRows.some(r => r.runtimeId === 'opencode-cli'));

  const winOverview = buildDaemonOverview({
    nowMs: Date.parse('2026-12-14T10:00:00Z'),
    hostsLoaded: true,
    sessions: [],
    alias: 'win-dev',
    nodeId: 'd_win',
    supervisor: winDaemon,
    listing: 'listed',
    daemonVersion: '2.6.0',
    localScan: null,
    scanned: false,
  });
  ck('Windows daemon overview reports OS=Windows, attaches boundaries, and omits bogus Linux CLI install gaps',
    winOverview.os.find(row => row.key === 'os')?.value === 'Windows'
    && winOverview.hostPlatform === 'win32'
    && winOverview.windowsRuntimeBoundaries?.['opencode-cli']?.kind === 'cli_shared_v2_only'
    && winOverview.runtimes.find(r => r.id === 'codex-app-server')?.windowsBoundary?.daemon_create_supported === false
    && !winOverview.gaps.some(g => g.id === 'codex-app-server' || g.id === 'opencode-cli' || g.id === 'antigravity-acp'));
}

// 4. runtime_unsupported_on_windows: friendly refusal error formatting
{
  const codexAppErr = describeWindowsRuntimeRefusalError(
    'runtime_unsupported_on_windows: codex-app-server is not supported via native Windows daemon create_node; use Windows CLI co-presence.',
  );
  const codexSdkErr = describeWindowsRuntimeRefusalError(
    'daemon rejected: runtime_unsupported_on_windows: codex-sdk is unavailable on native Windows daemon.',
  );
  const opencodeErr = describeWindowsRuntimeRefusalError(
    'runtime_unsupported_on_windows: opencode-cli V1/V2 daemon creation is unsupported on native Windows.',
  );
  const agyErr = describeWindowsRuntimeRefusalError(
    'runtime_unsupported_on_windows: antigravity-acp requires ANET_ALLOW_ACP_WINDOWS=1 on native Windows.',
  );
  const genericErr = describeWindowsRuntimeRefusalError(
    'runtime_unsupported_on_windows: claude-code-cli is not supported on native Windows daemon.',
  );

  ck('formats codex-app-server refusal with Claude SDK / host switch / CLI co-presence guidance',
    !!codexAppErr && codexAppErr.includes('Claude Agent SDK') && codexAppErr.includes('Linux / macOS / WSL') && codexAppErr.includes('--copresence'));
  ck('formats codex-sdk refusal with actionable guidance',
    !!codexSdkErr && codexSdkErr.includes('codex-sdk') && codexSdkErr.includes('Claude Agent SDK'));
  ck('formats opencode refusal with shared V2 server config & opencodeUnsafeTools=true guidance',
    !!opencodeErr && opencodeErr.includes('opencode-shared-server.json') && opencodeErr.includes('opencodeUnsafeTools=true'));
  ck('formats antigravity-acp refusal with ANET_ALLOW_ACP_WINDOWS=1 guidance',
    !!agyErr && agyErr.includes('ANET_ALLOW_ACP_WINDOWS=1'));
  ck('formats generic Windows refusal with Claude SDK & host switch guidance',
    !!genericErr && genericErr.includes('Claude Agent SDK') && genericErr.includes('Linux / macOS / WSL'));
  ck('returns null for unrelated errors',
    describeWindowsRuntimeRefusalError('node_name_invalid: bad') === null
    && describeWindowsRuntimeRefusalError('') === null
    && describeWindowsRuntimeRefusalError(null) === null);
}

// 5. Source wiring checks (CRLF-safe)
{
  const apiSrc = readFileSync(new URL('./api.ts', import.meta.url), 'utf8');
  const overviewSrc = readFileSync(new URL('./daemon-overview.ts', import.meta.url), 'utf8');
  const wizardSrc = readFileSync(new URL('./CreateNodeWizardScreen.tsx', import.meta.url), 'utf8');

  ck('api.ts exposes optional host_platform/windows_runtime_boundaries and normalizes fetchHostSupervisors',
    apiSrc.includes('host_platform?: string | null;')
    && apiSrc.includes('windows_runtime_boundaries?: WindowsRuntimeBoundariesMap | null;')
    && apiSrc.includes('normalizeHostSupervisorWindowsFields(d)'));

  ck('daemon-overview.ts integrates hostPlatform and windowsRuntimeBoundaries without breaking legacy OS row',
    overviewSrc.includes('daemonHostPlatform(input.supervisor)')
    && overviewSrc.includes('daemonWindowsRuntimeBoundaries(input.supervisor)')
    && overviewSrc.includes('row.windowsBoundary?.daemon_create_supported === false'));

  ck('CreateNodeWizardScreen.tsx gates blocked Windows runtimes, renders boundary guidance, and formats refusal errors',
    wizardSrc.includes('isRuntimeBlockedByWindowsBoundary(daemon, id)')
    && wizardSrc.includes('daemonForWizardPartition(daemon, RUNTIMES.map(r => r.id))')
    && wizardSrc.includes('testID="wizard-windows-runtime-boundaries"')
    && wizardSrc.includes('testID="wizard-windows-switch-claude-sdk"')
    && wizardSrc.includes('testID="wizard-windows-switch-host"')
    && wizardSrc.includes('testID="wizard-windows-cli-guide-toggle"')
    && wizardSrc.includes('describeWindowsRuntimeRefusalError(res.error)')
    && wizardSrc.includes('describeWindowsRuntimeRefusalError(lastVerdict.text)'));
}

console.log(`\nwindows runtime boundaries: ${passed}/${total} passed`);
if (failures.length > 0) {
  console.error('Failed checks:', failures.join('; '));
  process.exit(1);
}
