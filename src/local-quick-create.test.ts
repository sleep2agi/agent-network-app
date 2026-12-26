// #5997 桌面端「本机创建节点」一屏极速创建单测与源码守卫
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { HostSupervisorDaemon } from './api';
import { buildCreateNodeSpec } from './create-node-request';
import { checkNodeName } from './node-name';
import {
  advancedQuickCreateRuntimes,
  auditQuickCreateThemeContrast,
  classifyRuntimesForDaemon,
  quickCodexSetupAction,
  codexAutoExecuteForMode,
  codexPermissionScopeDescription,
  DEFAULT_QUICK_CREATE_CODEX_PERMISSION,
  detectOpenCodeV2Only,
  friendlyLocalDaemonError,
  isCodexQuickCreateRuntime,
  isLocalDaemonMatch,
  loadRecentWorkdirs,
  LOCAL_DAEMON_CONFIRM_TEXT,
  needsLocalDaemonInstallConfirm,
  nextSelectableRuntimeId,
  orderDaemonsLocalFirst,
  partitionQuickCreateRuntimes,
  pickDefaultDaemon,
  pickNativeDirectory,
  pickRecommendedRuntime,
  primaryQuickCreateRuntimes,
  QUICK_CREATE_CODEX_PERMISSION_OPTIONS,
  QUICK_CREATE_FORBIDDEN_NOISE_PHRASES,
  QUICK_CREATE_RUNTIMES,
  rememberRecentWorkdir,
  resolveQuickCreateHostView,
  resolveQuickCreatePrimaryAction,
  setDirectoryPickerForTest,
  shortUnavailableRuntimeReason,
  shouldShowNameError,
  suggestDefaultNodeName,
  windowsQuickCreateAlternatives,
} from './local-quick-create';
import { resolvePalette, THEME_STYLE_IDS } from './theme';

let pass = 0;
let total = 0;
const ck = (name: string, cond: boolean, detail?: unknown) => {
  total++;
  if (cond) {
    pass++;
    console.log(`  ✓ ${name}`);
  } else {
    console.error(`  ✗ ${name}`, detail ?? '');
  }
};

console.log('local-quick-create (#5997 桌面端一屏本机创建节点)');

const makeDaemon = (over: Partial<HostSupervisorDaemon>): HostSupervisorDaemon => ({
  daemon_node_id: 'd_remote_1',
  alias: 'remote-box',
  hostname: 'remote.lan',
  online: true,
  can_create_nodes: true,
  runtimes_supported: ['claude-code-cli', 'codex-app-server', 'opencode-cli'],
  ...over,
});

// #6251 — the default desktop path must honor the same host restrictions as the wizard.
{
  const denied = (runtime: string) => ({
    runtime, kind: 'cli_only' as const, daemon_create_supported: false,
    cli_path_available: true, reason: '只能通过命令行接入',
  });
  const boundaries = {
    'codex-app-server': denied('codex-app-server'),
    'codex-sdk': denied('codex-sdk'),
    'opencode-cli': { ...denied('opencode-cli'), kind: 'cli_shared_v2_only' as const },
  };
  const windows = makeDaemon({
    host_platform: 'win32',
    windows_runtime_boundaries: boundaries,
    runtimes_supported: Object.keys(boundaries),
    runtime_readiness: {
      'codex-app-server': { state: 'ready', cli: 'found' },
      'codex-sdk': { state: 'ready', cli: 'found' },
      'opencode-cli': { state: 'not_logged_in' },
    },
  });
  const rows = classifyRuntimesForDaemon(windows);
  const parts = partitionQuickCreateRuntimes(rows);
  const action = resolveQuickCreatePrimaryAction({ classified: rows, daemon: windows });
  ck('#6251 显式禁止优先于旧的已就绪、未登录和兼容版，不能凭空选到另一种 AI',
    !pickRecommendedRuntime(rows) && !parts.primaryItems.length && !parts.advancedSelectable.length
    && action.kind === 'ways' && !action.steps.length);
  const nested = makeDaemon({
    runtimes_supported: ['codex-app-server'],
    daemon_capabilities: { host_platform: 'win32', windows_runtime_boundaries: boundaries,
      runtime_install_capable: true, installable_runtimes: ['codex'] },
    runtime_readiness: { 'codex-app-server': { state: 'missing_cli', cli: 'missing' } },
  });
  const missing = resolveQuickCreatePrimaryAction({ daemon: nested, classified: classifyRuntimesForDaemon(nested) });
  ck('#6251 嵌套拒绝字段优先于缺 CLI 提示，无手动或一键安装', missing.kind === 'ways'
    && !missing.canOneClickCodexInstall && missing.steps.length === 0);
  const legacy = makeDaemon({ runtimes_supported: ['claude-agent-sdk'] });
  const scan = { nodeId: legacy.daemon_node_id };
  const legacyRows = classifyRuntimesForDaemon(legacy);
  ck('#6251 旧版仅在确认同一台 Windows 电脑时补指引，不更改运行时权限',
    windowsQuickCreateAlternatives(legacy, legacyRows, scan, true).join('/') === 'Codex/OpenCode'
    && pickRecommendedRuntime(legacyRows)?.def.id === 'claude-agent-sdk'
    && !windowsQuickCreateAlternatives(legacy, legacyRows, { nodeId: 'another' }, true).length
    && !windowsQuickCreateAlternatives(legacy, legacyRows, scan, false).length
    && !windowsQuickCreateAlternatives({ ...legacy, host_platform: 'linux' }, legacyRows, scan, true).length);
  const partial = makeDaemon({ host_platform: 'win32', runtimes_supported: ['claude-agent-sdk', 'opencode-cli'] });
  ck('#6251 将来支持的 Windows AI 仍可用，只提示当前缺项',
    windowsQuickCreateAlternatives(partial, classifyRuntimesForDaemon(partial), null, false).join('/') === 'Codex');
}

// 1. 本机 daemon 识别与置顶排序
{
  const remoteA = makeDaemon({ daemon_node_id: 'd_remote_a', alias: 'alpha-srv', hostname: 'alpha.prod' });
  const localD = makeDaemon({ daemon_node_id: 'd_local_1', alias: 'local-daemon', hostname: 'my-mac.local' });
  const remoteOffline = makeDaemon({ daemon_node_id: 'd_remote_off', alias: 'beta-off', online: false });

  const scan = { nodeId: 'd_local_1', daemonName: 'local-daemon', hostname: 'my-mac', localDaemonIds: ['d_local_1'] };
  ck('通过 nodeId / localDaemonIds / hostname 精准识别本机 daemon',
    isLocalDaemonMatch(localD, scan)
    && isLocalDaemonMatch({ daemon_node_id: 'd_manual', alias: 'dev', hostname: 'MY-MAC.local' }, { ...scan, nodeId: null, localDaemonIds: [] })
    && !isLocalDaemonMatch(remoteA, scan));

  const ordered = orderDaemonsLocalFirst([remoteA, remoteOffline, localD], scan);
  ck('本机 daemon 置顶并展示「这台电脑（本机）」，其余按在线可建优先排序',
    ordered[0]?.daemon.daemon_node_id === 'd_local_1'
    && ordered[0]?.isLocal === true
    && ordered[0]?.displayLabel === '这台电脑（本机）'
    && ordered[1]?.daemon.daemon_node_id === 'd_remote_a'
    && ordered[2]?.daemon.daemon_node_id === 'd_remote_off');

  ck('pickDefaultDaemon 优先默认选中本机可建 daemon',
    pickDefaultDaemon(ordered)?.daemon.daemon_node_id === 'd_local_1');
}

// 2. 自动探测并按就绪度排序 AI 运行时
{
  const d = makeDaemon({
    daemon_node_id: 'd_local_1',
    runtimes_supported: ['claude-code-cli', 'codex-app-server', 'opencode-cli', 'antigravity-acp'],
    runtime_readiness: {
      'claude-code-cli': { state: 'missing_cli', reason: '未安装 claude CLI' },
      'codex-app-server': { state: 'ready', cli: 'found' },
      'opencode-cli': { state: 'unknown' },
      'antigravity-acp': { state: 'ready', cli: 'found' },
    } as any,
  });
  const classified = classifyRuntimesForDaemon(d);
  const rec = pickRecommendedRuntime(classified);
  ck('已就绪运行时自动排最前，未就绪排后并携带原因且不可误选',
    classified[0]?.status === 'ready'
    && rec?.def.id === 'codex-app-server'
    && classified.find(x => x.def.id === 'claude-code-cli')?.selectable === false
    && classified.find(x => x.def.id === 'claude-code-cli')?.status === 'unavailable'
    && classified.find(x => x.def.id === 'grok-build-acp')?.status === 'unavailable');
}

// 3. ANet负责人 硬标准 1：按 AI + 序号自动生成默认名，且 100% 满足 Hub checkNodeName（无空格）
{
  const n1 = suggestDefaultNodeName('claude-code-cli', []);
  const n2 = suggestDefaultNodeName('claude-code-cli', ['Claude助手1', 'claude助手2']);
  const n3 = suggestDefaultNodeName('codex-app-server', ['Codex助手1']);
  const n4 = suggestDefaultNodeName('antigravity-acp', []);
  ck('默认名按 AI + 序号自动避重，且全部通过 Hub checkNodeName 校验',
    n1 === 'Claude助手1'
    && n2 === 'Claude助手3'
    && n3 === 'Codex助手2'
    && n4 === 'Antigravity助手1'
    && [n1, n2, n3, n4].every(n => checkNodeName(n).ok));
}

// 4. ANet负责人 硬标准 2：首次装后台服务前弹 1 句人话确认，之后不再询问
{
  ck('首次安装确认文案准确为 1 句人话',
    LOCAL_DAEMON_CONFIRM_TEXT === '将在这台电脑上安装 ANet 后台服务，用于运行 AI');
  ck('未装过且未确认过 → 需要弹确认',
    needsLocalDaemonInstallConfirm({ profileExists: false }, false) === true);
  ck('已确认过 → 不再重复弹确认',
    needsLocalDaemonInstallConfirm({ profileExists: false }, true) === false);
  ck('本机已有 daemon profile → 不再弹首次安装确认',
    needsLocalDaemonInstallConfirm({ profileExists: true }, false) === false);
}

// 5. 失败原因人话化
{
  const e1 = friendlyLocalDaemonError('local Hub 0.9.0-preview.50 is incompatible; desktop requires Hub >= 0.9.0-preview.128');
  const e2 = friendlyLocalDaemonError('npm 安装超时(10 分钟)。');
  const e3 = friendlyLocalDaemonError('HTTP 401 unauthorized');
  ck('daemon 启动失败按场景给出人话原因与下一步指引',
    e1.summary.includes('Hub 版本较旧') && e1.nextStep.length > 0
    && e2.summary.includes('超时') && e2.nextStep.includes('重试')
    && e3.summary.includes('登录态') && e3.nextStep.includes('重新登录'));
}

// 6. 原生目录选择与最近目录记忆
{
  const store = new Map<string, string>();
  (globalThis as any).localStorage = {
    getItem: (k: string) => store.get(k) ?? null,
    setItem: (k: string, v: string) => { store.set(k, v); },
    removeItem: (k: string) => { store.delete(k); },
  };
  setDirectoryPickerForTest(async def => def ? `${def}/picked` : '/Users/alice/projects/demo');
  const picked = await pickNativeDirectory('/Users/alice/projects');
  setDirectoryPickerForTest(null);
  ck('原生文件夹选择返回绝对路径', picked === '/Users/alice/projects/picked');

  rememberRecentWorkdir('scopeA', '/Users/alice/p1');
  rememberRecentWorkdir('scopeA', '/Users/alice/p2');
  const recents = rememberRecentWorkdir('scopeA', '/Users/alice/p1');
  ck('最近目录按新到旧去重记忆且按作用域隔离',
    JSON.stringify(recents) === JSON.stringify(['/Users/alice/p1', '/Users/alice/p2'])
    && loadRecentWorkdirs('scopeB').length === 0);
}

// 7. 源码与 Rust 权限接线守卫
{
  const root = join(import.meta.dir, '..');
  const read = (rel: string) => readFileSync(join(root, rel), 'utf8');
  const cap = read('src-tauri/capabilities/default.json');
  const lib = read('src-tauri/src/lib.rs');
  const daemonRs = read('src-tauri/src/local_daemon.rs');
  ck('Tauri capability 放行 dialog:allow-open（兼容保留 dialog:allow-save）',
    cap.includes('"dialog:allow-open"') && cap.includes('"dialog:allow-save"'));
  ck('Rust 注册支持任意 Hub 的 local_daemon_scan_for_hub / local_daemon_install_for_hub 并暴露本机 hostname 与 local_daemon_ids',
    lib.includes('local_daemon_scan_for_hub,')
    && lib.includes('local_daemon_install_for_hub,')
    && daemonRs.includes('pub fn session_from_hub_args(')
    && daemonRs.includes('pub hostname: Option<String>')
    && daemonRs.includes('pub local_daemon_ids: Vec<String>'));
  ck('Rust local_daemon.rs 使用 RAII Drop 守卫在 daemon init 后立即擦除私有 HOME 中的用户 session.token',
    daemonRs.includes('struct PrivateHomeTokenGuard')
    && daemonRs.includes('impl Drop for PrivateHomeTokenGuard')
    && daemonRs.includes('fn run_daemon_init_with_scoped_token')
    && daemonRs.includes('private_home_token_is_scrubbed_after_init_success')
    && daemonRs.includes('private_home_token_is_scrubbed_on_init_failure_timeout_and_err'));

  const screen = read('src/LocalQuickCreateScreen.tsx');
  const app = read('App.tsx');
  ck('桌面端主侧栏点「+」直达一屏 LocalQuickCreateScreen，建完自动进入聊天页',
    app.includes("name: 'quickCreate'")
    && app.includes("onOpenPicker={() => setScreen({ name: 'quickCreate' })}")
    && app.includes('<LocalQuickCreateScreen')
    && app.includes("onCreated={(alias, networkId) => setScreen({ name: 'chat', alias, networkId })}"));
  ck('LocalQuickCreateScreen 具备本机置顶、预填名回车直建、更多选项原生选目录、首次安装 1 句人话确认与云端/本地一键拉起',
    screen.includes('orderDaemonsLocalFirst(')
    && screen.includes('suggestDefaultNodeName(')
    && screen.includes('onSubmitEditing={() => { void handleCreate(); }}')
    && screen.includes('pickNativeDirectory(')
    && screen.includes('LOCAL_DAEMON_CONFIRM_TEXT')
    && screen.includes('needsLocalDaemonInstallConfirm(')
    && screen.includes('installLocalDaemonForHub('));

  // 8. #6162 Codex 入口收敛：主列表扶正 codex-app-server，codex-sdk 收进高级/兼容模式且移除写死 gpt-5.5
  const primaryIds = primaryQuickCreateRuntimes(QUICK_CREATE_RUNTIMES).map(r => r.id);
  const advIds = advancedQuickCreateRuntimes(QUICK_CREATE_RUNTIMES).map(r => r.id);
  const codexMain = QUICK_CREATE_RUNTIMES.find(r => r.id === 'codex-app-server');
  const codexLegacy = QUICK_CREATE_RUNTIMES.find(r => r.id === 'codex-sdk');
  ck('#6162 一屏创建主列表仅展示 Codex（推荐）并写明流式过程/停止/插话/登录管理；codex-sdk 收进高级兼容项且移除 gpt-5.5',
    primaryIds.includes('codex-app-server')
    && !primaryIds.includes('codex-sdk')
    && advIds.includes('codex-sdk')
    && codexMain?.label === 'Codex（推荐）'
    && !!codexMain?.subtitle.includes('流式过程')
    && !!codexMain?.subtitle.includes('停止')
    && !!codexMain?.subtitle.includes('插话')
    && !!codexMain?.subtitle.includes('登录管理')
    && codexLegacy?.label === 'Codex SDK（兼容模式）'
    && codexLegacy?.models.length === 0
    && !!codexLegacy?.subtitle.includes('无停止')
    && !!codexLegacy?.subtitle.includes('无本机实时流'));

  const bothCodexDaemon = makeDaemon({
    runtimes_supported: ['codex-sdk', 'codex-app-server'],
    runtime_readiness: {
      'codex-sdk': { state: 'ready', cli: 'found' },
      'codex-app-server': { state: 'ready', cli: 'found' },
    } as any,
  });
  const onlyLegacyDaemon = makeDaemon({
    runtimes_supported: ['codex-sdk'],
    runtime_readiness: { 'codex-sdk': { state: 'ready', cli: 'found' } } as any,
  });
  ck('#6162 同时就绪时优先推荐 codex-app-server；仅支持 codex-sdk 的老主机仍可回退选中不死胡同',
    pickRecommendedRuntime(classifyRuntimesForDaemon(bothCodexDaemon))?.def.id === 'codex-app-server'
    && pickRecommendedRuntime(classifyRuntimesForDaemon(onlyLegacyDaemon))?.def.id === 'codex-sdk');

  ck('#6162 LocalQuickCreateScreen 渲染主运行时与「高级 / 兼容模式」折叠项及 codex-sdk 可选手填模型框',
    screen.includes('quick-create-advanced-runtimes-toggle')
    && screen.includes('quick-create-codex-sdk-model'));

  // 9. #6166 苹果极简重构：去噪音、去蓝框堆叠、去自动聚焦、单列分区、主机状态机与 10 组 WCAG 对比度
  const leakedNoise = QUICK_CREATE_FORBIDDEN_NOISE_PHRASES.filter(p => screen.includes(p));
  ck('#6166 源码零残留 7 类常驻工程唠叨文案', leakedNoise.length === 0, leakedNoise);
  ck('#6166 取消名称输入框 autoFocus 且移除全部 borderColor: colors.accent 蓝框堆叠与 2 列网格',
    !screen.includes('autoFocus')
    && !screen.includes('borderColor: colors.accent')
    && !screen.includes('runtimeGrid')
    && !screen.includes('quick-create-local-badge')
    && screen.includes('maxWidth: 560')
    && screen.includes('正在检查本机服务…')
    && screen.includes('本机服务未启动')
    && screen.includes('启动本机服务'));

  const scanLocal = { nodeId: 'd_local', daemonName: 'local-mac', hostname: 'my-mac', localDaemonIds: ['d_local'] };
  const localOff = makeDaemon({ daemon_node_id: 'd_local', alias: 'local-mac', hostname: 'my-mac.local', online: false, can_create_nodes: false });
  const localBlocked = makeDaemon({ daemon_node_id: 'd_local', alias: 'local-mac', hostname: 'my-mac.local', online: true, can_create_nodes: false, create_nodes_blocked_reason: 'anet_bin_permission' });
  const remoteReady = makeDaemon({ daemon_node_id: 'd_remote', alias: 'gpu-east', hostname: 'gpu-east.lan', online: true, can_create_nodes: true });

  const orderedOfflineOnly = orderDaemonsLocalFirst([localOff], scanLocal);
  const viewOfflineNoRemote = resolveQuickCreateHostView({
    loading: false,
    loadError: null,
    selectedItem: pickDefaultDaemon(orderedOfflineOnly),
    orderedDaemons: orderedOfflineOnly,
  });
  ck('#6166 本机离线且无远端备选：隐藏表单与切换按钮，标题为在本机新建节点',
    viewOfflineNoRemote.phase === 'local_offline'
    && !viewOfflineNoRemote.canShowForm
    && !viewOfflineNoRemote.showHostSwitch
    && viewOfflineNoRemote.readyRemoteAlternatives.length === 0
    && viewOfflineNoRemote.screenTitle === '在本机新建节点');

  const orderedOfflineWithRemote = orderDaemonsLocalFirst([localOff, remoteReady], scanLocal);
  const viewOfflineWithRemote = resolveQuickCreateHostView({
    loading: false,
    loadError: null,
    selectedItem: pickDefaultDaemon(orderedOfflineWithRemote),
    orderedDaemons: orderedOfflineWithRemote,
  });
  const viewSwitchedRemote = resolveQuickCreateHostView({
    loading: false,
    loadError: null,
    selectedItem: orderedOfflineWithRemote.find(x => x.daemon.daemon_node_id === 'd_remote') ?? null,
    orderedDaemons: orderedOfflineWithRemote,
  });
  ck('#6166 本机离线有可建远端提供切换；切远端后标题改「新建节点」且允许展开表单',
    viewOfflineWithRemote.phase === 'local_offline'
    && viewOfflineWithRemote.readyRemoteAlternatives.length === 1
    && viewSwitchedRemote.phase === 'ready'
    && viewSwitchedRemote.canShowForm
    && viewSwitchedRemote.screenTitle === '新建节点'
    && viewSwitchedRemote.hostRowLabel === 'gpu-east');

  const orderedBlocked = orderDaemonsLocalFirst([localBlocked, remoteReady], scanLocal);
  const viewBlocked = resolveQuickCreateHostView({
    loading: false,
    loadError: null,
    selectedItem: pickDefaultDaemon(orderedBlocked),
    orderedDaemons: orderedBlocked,
  });
  ck('#6166 已在线但不可建进入 online_blocked（不误导为未启动）',
    viewBlocked.phase === 'online_blocked'
    && !viewBlocked.canShowForm
    && viewBlocked.otherReadyAlternatives.length === 1);

  const viewLoadErr = resolveQuickCreateHostView({
    loading: false,
    loadError: 'HTTP 503',
    selectedItem: null,
    orderedDaemons: [],
  });
  ck('#6166 读取失败进入 load_error，不误判为未安装',
    viewLoadErr.phase === 'load_error' && !viewLoadErr.canShowForm);

  // 4 / 5 / 6 主列表分区 & 仅兼容模式自动显式展开
  const d4 = makeDaemon({ runtimes_supported: ['claude-code-cli', 'codex-app-server', 'antigravity-acp', 'opencode-cli'] });
  const d5 = makeDaemon({ runtimes_supported: ['claude-agent-sdk', 'claude-code-cli', 'codex-app-server', 'antigravity-acp', 'opencode-cli'] });
  const d6 = makeDaemon({ runtimes_supported: ['claude-agent-sdk', 'claude-code-cli', 'codex-app-server', 'antigravity-acp', 'opencode-cli', 'grok-build-acp', 'codex-sdk'] });
  const p4 = partitionQuickCreateRuntimes(classifyRuntimesForDaemon(d4));
  const p5 = partitionQuickCreateRuntimes(classifyRuntimesForDaemon(d5));
  const p6 = partitionQuickCreateRuntimes(classifyRuntimesForDaemon(d6));
  const pLegacyOnly = partitionQuickCreateRuntimes(classifyRuntimesForDaemon(onlyLegacyDaemon));
  ck('#6166 4/5/6 主运行时分区精准且绝不混入 codex-sdk；仅兼容版可选时显式标记 onlyCompatibleSelectable',
    p4.primaryItems.length === 4 && !p4.primaryItems.some(x => x.def.id === 'codex-sdk')
    && p5.primaryItems.length === 5 && p5.primaryItems.filter(x => x.def.id === 'codex-app-server').length === 1
    && p6.primaryItems.length === 6 && p6.advancedSelectable.length === 1
    && pLegacyOnly.primaryItems.length === 0
    && pLegacyOnly.onlyCompatibleSelectable === true
    && pLegacyOnly.advancedSelectable[0]?.def.id === 'codex-sdk');

  // 不可用短因 & 方向键切单选（跳过不可用项）
  const dMixed = makeDaemon({
    runtimes_supported: ['claude-code-cli', 'codex-app-server', 'antigravity-acp', 'opencode-cli'],
    runtime_readiness: {
      'claude-code-cli': { state: 'missing_cli', reason: '未安装 claude CLI' },
      'codex-app-server': { state: 'ready', cli: 'found' },
      'antigravity-acp': { state: 'not_logged_in', reason: '请先登录 Google' },
      'opencode-cli': { state: 'ready', cli: 'found' },
    } as any,
  });
  const pMixed = partitionQuickCreateRuntimes(classifyRuntimesForDaemon(dMixed));
  const claudeUnavail = pMixed.primaryItems.find(x => x.def.id === 'claude-code-cli')!;
  const agyUnavail = pMixed.primaryItems.find(x => x.def.id === 'antigravity-acp')!;
  ck('#6166 不可用短因收敛为「未安装」「需登录」，方向键循环跳过不可用项',
    shortUnavailableRuntimeReason(claudeUnavail) === '未安装'
    && shortUnavailableRuntimeReason(agyUnavail) === '需登录'
    && nextSelectableRuntimeId(pMixed.primaryItems, 'codex-app-server', 1) === 'opencode-cli'
    && nextSelectableRuntimeId(pMixed.primaryItems, 'opencode-cli', 1) === 'codex-app-server'
    && nextSelectableRuntimeId(pMixed.primaryItems, 'codex-app-server', -1) === 'opencode-cli');

  // 名称错误显示时机（初入/编辑未失焦不提前红字，失焦或提交失败才展示）
  const badCheck = checkNodeName('-bad');
  const goodCheck = checkNodeName('Claude助手1');
  ck('#6166 名称校验错误仅在失焦或提交失败后显示',
    !shouldShowNameError({ nameTouched: false, submitAttempted: false, nameCheck: badCheck })
    && shouldShowNameError({ nameTouched: true, submitAttempted: false, nameCheck: badCheck })
    && shouldShowNameError({ nameTouched: false, submitAttempted: true, nameCheck: badCheck })
    && !shouldShowNameError({ nameTouched: true, submitAttempted: true, nameCheck: goodCheck }));

  // DoD 5: 5 主题 × 浅深 10 组 WCAG 对比度实测
  const contrastFailures: string[] = [];
  for (const styleId of THEME_STYLE_IDS) {
    for (const mode of ['light', 'dark'] as const) {
      const audit = auditQuickCreateThemeContrast(resolvePalette(mode, styleId));
      if (!audit.allPass) {
        const failed = audit.checks.filter(c => !c.pass).map(c => `${c.pair}=${c.ratio}<${c.min}`);
        contrastFailures.push(`${styleId}/${mode}: ${failed.join(', ')}`);
      }
    }
  }
  ck('#6166 5 主题 × 浅深 10 组 WCAG 对比度全部达标（文字/错误/原因/onAccent ≥4.5:1，勾/图标/焦点环 ≥3:1）',
    contrastFailures.length === 0,
    contrastFailures);

  // 10. #6237 无可用 AI 时将空点「创建节点」换成可执行「登录 / 安装 / 查看可用方式」
  const adminAuth = { allowed: true as const, reason: 'ok' as const };
  const memberAuth = { allowed: false as const, reason: 'forbidden' as const };

  const dReady = makeDaemon({
    runtimes_supported: ['claude-code-cli', 'codex-app-server'],
    runtime_readiness: {
      'claude-code-cli': { state: 'ready', cli: 'found' },
      'codex-app-server': { state: 'not_logged_in', reason: '未登录' },
    } as any,
  });
  const actReady = resolveQuickCreatePrimaryAction({
    classified: classifyRuntimesForDaemon(dReady),
    daemon: dReady,
    auth: adminAuth,
  });
  ck('#6237 有至少 1 个可用 AI 时主 CTA 保持「创建节点」',
    actReady.kind === 'create' && actReady.label === '创建节点');

  const dNeedLogin = makeDaemon({
    runtimes_supported: ['claude-code-cli', 'codex-app-server'],
    runtime_readiness: {
      'claude-code-cli': { state: 'missing_cli', reason: '未安装 claude CLI' },
      'codex-app-server': { state: 'not_logged_in', reason: '尚未登录 Codex' },
    } as any,
  });
  const actLogin = resolveQuickCreatePrimaryAction({
    classified: classifyRuntimesForDaemon(dNeedLogin),
    daemon: dNeedLogin,
    auth: adminAuth,
    allowInAppCodexLogin: true,
  });
  ck('#6237 无可用 AI 且存在未登录运行时 → 主 CTA 为「登录」，优先引导 Codex 登录并携带命令',
    actLogin.kind === 'login'
    && actLogin.label === '登录'
    && actLogin.targetRuntime?.def.id === 'codex-app-server'
    && actLogin.canInAppCodexLogin === true
    && actLogin.steps[0]?.command === 'codex login --device-auth',
    actLogin);

  const dAllMissingOneClick = makeDaemon({
    runtimes_supported: ['claude-code-cli', 'codex-app-server'],
    runtime_readiness: {
      'claude-code-cli': { state: 'missing_cli', reason: '未安装 claude CLI' },
      'codex-app-server': { state: 'missing_cli', reason: '未安装 codex CLI' },
    } as any,
    daemon_capabilities: { runtime_install_capable: true, installable_runtimes: ['codex'] },
  });
  const actInstallOneClick = resolveQuickCreatePrimaryAction({
    classified: classifyRuntimesForDaemon(dAllMissingOneClick),
    daemon: dAllMissingOneClick,
    auth: adminAuth,
  });
  const actInstallManual = resolveQuickCreatePrimaryAction({
    classified: classifyRuntimesForDaemon(dAllMissingOneClick),
    daemon: dAllMissingOneClick,
    auth: memberAuth,
  });
  ck('#6237 全部未安装时主 CTA 为「安装」；有权管理员开放一键安装，无权/老主机退回手动安装命令',
    actInstallOneClick.kind === 'install'
    && actInstallOneClick.label === '安装'
    && actInstallOneClick.canOneClickCodexInstall === true
    && actInstallManual.kind === 'install'
    && actInstallManual.label === '安装'
    && actInstallManual.canOneClickCodexInstall === false
    && actInstallManual.steps[0]?.command === 'npm i -g @openai/codex',
    { actInstallOneClick, actInstallManual });

  const mixed = makeDaemon({
    ...dAllMissingOneClick,
    runtime_readiness: { ...dAllMissingOneClick.runtime_readiness, 'claude-code-cli': { state: 'ready' } },
  });
  const mixedRows = classifyRuntimesForDaemon(mixed);
  const missing = mixedRows.find(row => row.def.id === 'codex-app-server')!;
  const codexOnly = resolveQuickCreatePrimaryAction({ classified: [missing], daemon: mixed, auth: adminAuth });
  ck('#6777 Claude 可创建时，未安装的 Codex 保留独立安装入口，不能直接选用',
    resolveQuickCreatePrimaryAction({ classified: mixedRows, daemon: mixed, auth: adminAuth }).kind === 'create'
    && !missing.selectable && quickCodexSetupAction(missing, { phase: 'idle' }, codexOnly) === 'setup.cli.installAction'
    && quickCodexSetupAction(missing, { phase: 'failed' }, codexOnly) === 'setup.cli.retryInstall'
    && mixedRows.filter(r => quickCodexSetupAction(r, { phase: 'idle' }, codexOnly)).length === 1);
  ck('#6777 无权安装仅给指引，不向不支持的主机开放安装',
    quickCodexSetupAction(missing, { phase: 'idle' }, actInstallManual) === 'setup.cli.installGuide'
    && !quickCodexSetupAction({ ...missing, supported: false }, { phase: 'idle' }, codexOnly));
  const pending = classifyRuntimesForDaemon(makeDaemon({ ...mixed, runtime_readiness: {} }), undefined, { phase: 'unconfirmed' });
  const waiting = pending.find(r => r.def.id === 'codex-app-server')!;
  ck('#6777 暂缺检测结果不解锁，查看进度或刷新而不重复安装',
    !waiting.selectable && quickCodexSetupAction(waiting, { phase: 'unconfirmed' }, codexOnly) === 'setup.cli.refresh'
    && quickCodexSetupAction(missing, { phase: 'installing' }, codexOnly) === 'setup.cli.installing');
  ck('#6777 安装后需要登录的 Codex 引向登录',
    quickCodexSetupAction(actLogin.targetRuntime!, { phase: 'idle' }, actLogin) === 'setup.cli.loginAction');

  const dNoNetwork = makeDaemon({
    runtimes_supported: ['claude-code-cli', 'codex-app-server'],
    runtime_readiness: {
      'claude-code-cli': { state: 'no_network', reason: '无法连接服务' },
      'codex-app-server': { state: 'no_network', reason: '无法连接服务' },
    } as any,
  });
  const actWays = resolveQuickCreatePrimaryAction({
    classified: classifyRuntimesForDaemon(dNoNetwork),
    daemon: dNoNetwork,
    auth: adminAuth,
  });
  ck('#6237 均非登录/缺失 CLI 阻断（如断网/无已知支持运行时）时主 CTA 为「查看可用方式」',
    actWays.kind === 'ways' && actWays.label === '查看可用方式' && actWays.steps.length === 2,
    actWays);

  ck('#6237 LocalQuickCreateScreen 接线可执行恢复面板、原地重检与主 CTA/Enter 统一入口',
    screen.includes('resolveQuickCreatePrimaryAction(')
    && screen.includes('testID="quick-create-recovery-panel"')
    && screen.includes('testID="quick-create-recovery-recheck"')
    && screen.includes('onSubmitEditing={() => { void handleCreate(); }}')
    && screen.includes('onPress={() => { void handleCreate(); }}'));

  // 11. #6240 OpenCode V1/V2 绝不混用代际 + Codex 取消静默自动执行并显式选择权限
  const dOpencodeV2ByVersion = makeDaemon({
    runtimes_supported: ['opencode-cli'],
    runtime_readiness: {
      'opencode-cli': { state: 'unknown', cli: 'found', version: '2.0.22', reason: '检测到 OpenCode V2' },
    } as any,
  });
  const dOpencodeV2SharedWin = makeDaemon({
    host_platform: 'win32',
    runtimes_supported: ['claude-agent-sdk'],
    runtime_readiness: {
      'claude-agent-sdk': { state: 'ready', cli: 'bundled' },
      'opencode-cli': { state: 'unknown', cli: 'found' },
    } as any,
    windows_runtime_boundaries: {
      'claude-agent-sdk': {
        runtime: 'claude-agent-sdk',
        kind: 'daemon_supported',
        daemon_create_supported: true,
        cli_path_available: true,
        reason: 'ok',
      },
      'opencode-cli': {
        runtime: 'opencode-cli',
        kind: 'cli_shared_v2_only',
        daemon_create_supported: false,
        cli_path_available: true,
        reason: 'shared v2 only',
        entry_hint: '%USERPROFILE%\\.anet\\opencode-shared-server.json',
      },
    },
  });
  const dOpencodeV1Normal = makeDaemon({
    runtimes_supported: ['opencode-cli'],
    runtime_readiness: {
      'opencode-cli': { state: 'ready', cli: 'found', version: '1.4.2' },
    } as any,
  });

  const v2Info = detectOpenCodeV2Only(dOpencodeV2ByVersion);
  const v2WinInfo = detectOpenCodeV2Only(dOpencodeV2SharedWin);
  const v1Info = detectOpenCodeV2Only(dOpencodeV1Normal);
  ck('#6240 精准识别仅 OpenCode V2（版本号/reason/Windows 共享 V2），不误伤正常 V1',
    v2Info !== null && v2Info.detectedVersion === '2.0.22' && !v2Info.isSharedV2Only
    && v2WinInfo !== null && v2WinInfo.isSharedV2Only
    && v1Info === null);

  const classifiedV2 = classifyRuntimesForDaemon(dOpencodeV2ByVersion);
  const opencodeRowV2 = classifiedV2.find(r => r.def.id === 'opencode-cli')!;
  const actV2Only = resolveQuickCreatePrimaryAction({
    classified: classifiedV2,
    daemon: dOpencodeV2ByVersion,
    auth: adminAuth,
  });
  ck('#6240 仅 OpenCode V2 时不可按旧 V1 选中或直接创建，主 CTA 转为解释代际并导向高级向导且不附误导性安装命令',
    opencodeRowV2.opencodeV2Only === true
    && opencodeRowV2.selectable === false
    && shortUnavailableRuntimeReason(opencodeRowV2).includes('V2')
    && actV2Only.kind === 'ways'
    && actV2Only.headline.includes('V2')
    && actV2Only.steps.every(s => s.command === null));

  const safeSpec = buildCreateNodeSpec({
    name: 'Codex安全1',
    runtimeId: 'codex-app-server',
    model: '',
    runtimeModels: [],
    permissionMode: 'default',
    maxTurns: '',
    budget: '',
    opencodeGeneration: 'v1',
    opencodeUnsafeTools: false,
    codexAutoExecute: codexAutoExecuteForMode(DEFAULT_QUICK_CREATE_CODEX_PERMISSION),
    workdirField: {},
  });
  const autoSpec = buildCreateNodeSpec({
    name: 'Codex自动1',
    runtimeId: 'codex-app-server',
    model: '',
    runtimeModels: [],
    permissionMode: 'default',
    maxTurns: '',
    budget: '',
    opencodeGeneration: 'v1',
    opencodeUnsafeTools: false,
    codexAutoExecute: codexAutoExecuteForMode('auto_execute'),
    workdirField: {},
  });
  ck('#6240 Codex 快速创建默认安全模式不带自动执行/完全访问参数；用户显式选择自动执行后才附带',
    DEFAULT_QUICK_CREATE_CODEX_PERMISSION === 'safe'
    && isCodexQuickCreateRuntime('codex-app-server')
    && isCodexQuickCreateRuntime('codex-sdk')
    && !isCodexQuickCreateRuntime('claude-agent-sdk')
    && QUICK_CREATE_CODEX_PERMISSION_OPTIONS.length === 2
    && codexPermissionScopeDescription('safe').includes('受限')
    && codexPermissionScopeDescription('auto_execute').includes('danger-full-access')
    && safeSpec.flags?.copresence === true
    && safeSpec.flags?.approvalPolicy === undefined
    && safeSpec.flags?.sandboxMode === undefined
    && safeSpec.flags?.skipGitRepoCheck === undefined
    && safeSpec.flags?.copresenceFullAccess === undefined
    && autoSpec.flags?.approvalPolicy === 'never'
    && autoSpec.flags?.sandboxMode === 'danger-full-access'
    && autoSpec.flags?.skipGitRepoCheck === true
    && autoSpec.flags?.copresenceFullAccess === true);

  ck('#6240 LocalQuickCreateScreen 取消硬编码 codexAutoExecute: true 并接入 V2 代际说明、权限确认与一键安装按钮',
    !screen.includes('codexAutoExecute: true')
    && screen.includes('codexAutoExecute: codexAutoExecuteForMode(codexPermissionMode)')
    && screen.includes('testID="quick-create-opencode-v2-card"')
    && screen.includes('testID="quick-create-opencode-v2-wizard"')
    && screen.includes('testID="quick-create-codex-perm-section"')
    && screen.includes('testID={`quick-create-codex-perm-${opt.mode}`}')
    && screen.includes('testID="quick-create-codex-oneclick-btn"'));
}

console.log(`${pass}/${total} passed`);
process.exit(pass === total ? 0 : 1);
