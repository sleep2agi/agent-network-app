// 新建节点 → 「从已有项目或会话创建」来源挑选、优先级排序、共享探测缓存、空态与搜索阈值（#6151 DoD 1/2/3）。
//   run: bun src/node-source-launcher-model.test.ts
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { HubConfig, HubNode } from './api';
import {
  PALETTE_SEARCH_THRESHOLD,
  canStartStoppedSource,
  getSourceProbeState,
  loadSourceProbe,
  nodeWorkdir,
  pickSourceNodes,
  recheckUnconfirmedSourceStart,
  recordSourceReadSuccess,
  resetSourceProbeStoreForTest,
  resolveLauncherMode,
  selectDefaultSource,
  shouldShowPaletteSearch,
  sourceDetail,
  sourceEntryState,
  sourceMatches,
  sourceScopeKey,
  startStoppedSourceAndConfirm,
} from './node-source-launcher-model';

let p = 0, t = 0;
const ck = (name: string, ok: boolean, extra = '') => { t++; if (ok) p++; console.log(`${ok ? 'PASS' : 'FAIL'}: ${name}${extra ? ` (${extra})` : ''}`); };
const root = join(import.meta.dir, '..');
const read = (f: string) => readFileSync(join(root, f), 'utf8');

const D = 'node_daemon_vdev';
const D2 = 'node_daemon_mac';
const n = (o: Partial<HubNode> & { node_id: string }): HubNode => ({ alias: o.node_id, ...o } as HubNode);
const nodes: HubNode[] = [
  n({ node_id: D, alias: 'daemon-vdev', runtime: 'daemon', hostname: 'vdev' }),
  // Hub /api/nodes 真机报的是 opencode-sdk —— 旧代码只认 opencode-cli，所以一个都没有。
  n({ node_id: 'a', alias: 'B客户端', runtime: 'opencode-sdk', opencode_generation: 'v2', lifecycle_daemon_node_id: D, hostname: 'vdev', model: 'xai/grok-4.7', config_path: '/data/ws/client-5x/.anet/nodes/B/config.json' }),
  n({ node_id: 'b', alias: 'A设计', runtime: 'opencode-cli', opencode_generation: 'v2', hostname: 'vdev', adoption: { request_id: 'r', daemon_node_id: D, status: 'active', error: null } }),
  n({ node_id: 'c', alias: 'C停了', runtime: 'opencode-sdk', opencode_generation: 'v2', lifecycle_daemon_node_id: D, lifecycle_state: 'stopped', hostname: 'vdev' }),
  n({ node_id: 'v1', runtime: 'opencode-sdk', opencode_generation: 'v1', lifecycle_daemon_node_id: D, hostname: 'vdev' }),
  n({ node_id: 'cx', runtime: 'codex-app-server-sdk', lifecycle_daemon_node_id: D, hostname: 'vdev' }),
  n({ node_id: 'tw', runtime: 'tmwork-opencode-plugin', opencode_generation: 'v2', lifecycle_daemon_node_id: D, hostname: 'vdev' }),
  n({ node_id: 'hand1', runtime: 'opencode-sdk', opencode_generation: 'v2', hostname: 'vdev' }),
  n({ node_id: 'hand2', runtime: 'opencode-sdk', opencode_generation: 'v2', hostname: 'vdev' }),
  n({ node_id: 'other', runtime: 'opencode-sdk', opencode_generation: 'v2', hostname: 'mac' }),
];
const pick = pickSourceNodes(nodes, D);
const ids = pick.sources.map(s => s.node.node_id);
ck('A1 🔴 runtime opencode-sdk（Hub 真机报法）算 OpenCode V2 来源', ids.includes('a'));
ck('A2 opencode-cli 仍然算；接管 adoption=active 也算归属', ids.includes('b'));
ck('A3 v1 / codex / tmwork 插件 / daemon 自己都不算', !ids.some(i => ['v1', 'cx', 'tw', D].includes(i)), ids.join(','));
ck('A4 没绑到这个 daemon 的不列（不按 hostname 猜归属）', !ids.includes('hand1') && !ids.includes('other'));
ck('A5 排序：运行中在前，同组按名字', ids.join(',') === 'b,a,c', ids.join(','));
ck('A6 同机未接管的 V2 节点单独计数（别的机器不算）', pick.unboundOnHost === 2, String(pick.unboundOnHost));
ck('A7 换个 daemon 一个都没有 → unboundOnHost 不靠 hostname 缺失时乱数', pickSourceNodes(nodes, 'nope').unboundOnHost === 0);

ck('B1 工作目录取 /.anet/ 之前', nodeWorkdir('/data/ws/client-5x/.anet/nodes/B/config.json') === '/data/ws/client-5x');
ck('B2 Windows 路径也行；没有 .anet 就是 null', nodeWorkdir('C:\\w\\proj\\.anet\\nodes\\x\\config.json') === 'C:\\w\\proj' && nodeWorkdir('/x/y.json') === null && nodeWorkdir(null) === null);
const a = pick.sources.find(s => s.node.node_id === 'a')!;
const c = pick.sources.find(s => s.node.node_id === 'c')!;
ck('B3 第二行 = 文件夹 · 模型', sourceDetail(a) === 'client-5x · xai/grok-4.7', sourceDetail(a));
ck('关闭模型显示时不留分隔符，仍能搜目录', sourceDetail(a, false) === 'client-5x' && !sourceMatches(a, 'GROK', false) && sourceMatches(a, 'client-5x', false));
ck('B4 停止的节点标「已停止」', sourceDetail(c).includes('已停止') && !c.active);
ck('B5 running / 缺失都算可用；start_failed 置灰；明确 running 排在缺失 lifecycle 前',
  pickSourceNodes([
    nodes[0],
    n({ node_id: 'x', alias: 'A缺失', runtime: 'opencode-sdk', opencode_generation: 'v2', lifecycle_daemon_node_id: D }),
    n({ node_id: 'r', alias: 'Z运行', runtime: 'opencode-sdk', opencode_generation: 'v2', lifecycle_daemon_node_id: D, lifecycle_state: 'running' }),
    n({ node_id: 'f', alias: 'B失败', runtime: 'opencode-sdk', opencode_generation: 'v2', lifecycle_daemon_node_id: D, lifecycle_state: 'start_failed' }),
  ], D).sources.map(s => `${s.node.node_id}:${s.active}:${s.availability}`).join(',') === 'r:true:running,x:true:unknown,f:false:stopped');
ck('C1 能按文件夹 / 模型 / 名字搜', sourceMatches(a, 'client-5x') && sourceMatches(a, 'GROK') && sourceMatches(a, 'B客户') && !sourceMatches(a, 'zzz'));

// ── #6151 DoD 1: 优先级排序（上次成功且仍在线 > 明确运行 > 缺 lifecycle > 停用），停用/跨机/未绑定绝不自动选 ──
{
  const fleet: HubNode[] = [
    n({ node_id: D, alias: 'daemon-vdev', runtime: 'daemon', hostname: 'vdev' }),
    n({ node_id: 'unk', alias: '01-缺失状态', runtime: 'opencode-sdk', opencode_generation: 'v2', lifecycle_daemon_node_id: D, hostname: 'vdev' }),
    n({ node_id: 'runA', alias: '02-运行甲', runtime: 'opencode-sdk', opencode_generation: 'v2', lifecycle_daemon_node_id: D, lifecycle_state: 'active', hostname: 'vdev' }),
    n({ node_id: 'runB', alias: '03-运行乙', runtime: 'opencode-sdk', opencode_generation: 'v2', lifecycle_daemon_node_id: D, lifecycle_state: 'running', hostname: 'vdev' }),
    n({ node_id: 'stop1', alias: '00-已停', runtime: 'opencode-sdk', opencode_generation: 'v2', lifecycle_daemon_node_id: D, lifecycle_state: 'stopped', hostname: 'vdev' }),
    n({ node_id: 'unbound', alias: '00-未绑', runtime: 'opencode-sdk', opencode_generation: 'v2', lifecycle_state: 'running', hostname: 'vdev' }),
    n({ node_id: 'otherHost', alias: '00-跨机', runtime: 'opencode-sdk', opencode_generation: 'v2', lifecycle_daemon_node_id: D2, lifecycle_state: 'running', hostname: 'mac' }),
  ];
  const basePick = pickSourceNodes(fleet, D);
  ck('DoD1a: 明确运行者优先于缺失 lifecycle_state；停用/未绑定/跨机不排前或不入选',
    basePick.sources.map(s => s.node.node_id).join(',') === 'runA,runB,unk,stop1'
    && selectDefaultSource(basePick.sources)?.node.node_id === 'runA'
    && basePick.unboundOnHost === 1);

  const prefPick = pickSourceNodes(fleet, D, { lastSuccessSourceId: 'runB' });
  ck('DoD1b: 上次在本机成功读取且仍在线者排第一',
    prefPick.sources[0].node.node_id === 'runB'
    && selectDefaultSource(prefPick.sources)?.node.node_id === 'runB');

  const stoppedPref = pickSourceNodes(fleet, D, { lastSuccessSourceId: 'stop1' });
  ck('DoD1c: 上次成功者已停止时绝不被自动选中',
    selectDefaultSource(stoppedPref.sources)?.node.node_id === 'runA');

  const probedPick = pickSourceNodes(fleet, D, { lastSuccessSourceId: 'unk', probedAvailableIds: ['unk'] });
  ck('DoD1d: 缺 lifecycle_state 节点只读探测成功后晋升为 running 且记为优先',
    probedPick.sources[0].node.node_id === 'unk'
    && probedPick.sources[0].availability === 'running');

  const onlyStopped = pickSourceNodes([
    n({ node_id: D, alias: 'daemon-vdev', runtime: 'daemon', hostname: 'vdev' }),
    n({ node_id: 's1', alias: '小苹果营销欧', runtime: 'opencode-sdk', opencode_generation: 'v2', lifecycle_daemon_node_id: D, lifecycle_state: 'stopped', hostname: 'vdev' }),
  ], D);
  ck('DoD1e: 仅停用节点时 selectDefaultSource 返回 null（绝不自动选）', selectDefaultSource(onlyStopped.sources) === null);
}

// ── #6151 DoD 1/2: 共享按 (network, daemon) 分键缓存 + 切机器丢弃旧响应 + 失败重试 + 五组状态判定 ──
{
  resetSourceProbeStoreForTest();
  const cfg: HubConfig = { serverUrl: 'https://hub.example', token: 'tok', networkId: 'net_1' };
  const key1 = sourceScopeKey(cfg, D);
  const key2 = sourceScopeKey(cfg, D2);
  ck('DoD2a: 作用域按 (serverUrl, token, networkId, daemonNodeId) 隔离',
    key1 !== key2 && key1 !== sourceScopeKey({ ...cfg, networkId: 'net_2' }, D));

  // 1) 模拟并发慢响应 vs 重试新响应：慢响应晚到必须被丢弃
  let resolveSlow!: (v: any) => void;
  let fetchCount = 0;
  const slowPromise = loadSourceProbe(cfg, D, {
    force: true,
    fetchNodes: () => {
      fetchCount++;
      return new Promise(r => { resolveSlow = r; });
    },
  });
  const fastPromise = loadSourceProbe(cfg, D, {
    force: true,
    fetchNodes: async () => {
      fetchCount++;
      return {
        nodes: [
          n({ node_id: D, alias: 'daemon-vdev', runtime: 'daemon', hostname: 'vdev' }),
          n({ node_id: 'fresh', alias: '新运行节点', runtime: 'opencode-sdk', opencode_generation: 'v2', lifecycle_daemon_node_id: D, lifecycle_state: 'active', hostname: 'vdev' }),
        ],
      };
    },
  });
  await fastPromise;
  // 旧慢响应此时到达（空列表），必须被丢弃，不能覆写新结果
  resolveSlow({ nodes: [] });
  await slowPromise;
  const afterRace = getSourceProbeState(key1);
  ck('DoD2b: 旧慢响应晚到被严格丢弃，不覆写新探测结果',
    fetchCount === 2 && afterRace.status === 'ready' && afterRace.pick?.sources[0]?.node.node_id === 'fresh');

  // 2) 只读成功记录晋升优先级
  recordSourceReadSuccess(key1, 'fresh');
  ck('DoD2c: recordSourceReadSuccess 记录本机优先来源', getSourceProbeState(key1).lastSuccessSourceId === 'fresh');

  // 3) 四组夹具：仅一个已停 / 零节点 / 同机未绑定 / 请求失败
  const failState = await loadSourceProbe(cfg, 'd_fail', {
    force: true,
    fetchNodes: async () => { throw new Error('network_timeout'); },
  });
  ck('DoD2d: 请求失败不误报为空，resolveLauncherMode 为 probe_failed，入口态为 failed',
    failState.status === 'failed'
    && sourceEntryState({ loading: false, failed: true, sources: [] }) === 'failed'
    && resolveLauncherMode({ probe: failState, activeSourceId: null, switching: false }) === 'probe_failed');

  // 失败后真实重试成功
  const retryOk = await loadSourceProbe(cfg, 'd_fail', {
    force: true,
    fetchNodes: async () => ({
      nodes: [
        n({ node_id: 'd_fail', alias: 'daemon-f', runtime: 'daemon', hostname: 'h-f' }),
        n({ node_id: 'n_ok', alias: '恢复节点', runtime: 'opencode-sdk', opencode_generation: 'v2', lifecycle_daemon_node_id: 'd_fail', lifecycle_state: 'running', hostname: 'h-f' }),
      ],
    }),
  });
  ck('DoD2e: 失败后真实重试可恢复为 ready 并直达 browse',
    retryOk.status === 'ready' && resolveLauncherMode({ probe: retryOk, activeSourceId: null, switching: false }) === 'browse');

  const stoppedState = await loadSourceProbe(cfg, 'd_stop', {
    force: true,
    fetchNodes: async () => ({
      nodes: [
        n({ node_id: 'd_stop', alias: 'daemon-s', runtime: 'daemon', hostname: 'h-s' }),
        n({ node_id: 'n_s', alias: '小苹果营销欧', runtime: 'opencode-sdk', opencode_generation: 'v2', lifecycle_daemon_node_id: 'd_stop', lifecycle_state: 'stopped', hostname: 'h-s' }),
      ],
    }),
  });
  ck('DoD2f: 仅一个已停节点 → 入口 allStopped，面板 all_stopped（非死列表）',
    sourceEntryState({ loading: false, failed: false, sources: stoppedState.pick!.sources }) === 'allStopped'
    && resolveLauncherMode({ probe: stoppedState, activeSourceId: null, switching: false }) === 'all_stopped');

  const unboundState = await loadSourceProbe(cfg, 'd_unb', {
    force: true,
    fetchNodes: async () => ({
      nodes: [
        n({ node_id: 'd_unb', alias: 'daemon-u', runtime: 'daemon', hostname: 'h-u' }),
        n({ node_id: 'n_u', alias: '手动节点', runtime: 'opencode-sdk', opencode_generation: 'v2', hostname: 'h-u' }),
      ],
    }),
  });
  ck('DoD2g: 同机未绑定 → 入口 none，面板 unbound_on_host',
    sourceEntryState({ loading: false, failed: false, sources: unboundState.pick!.sources }) === 'none'
    && resolveLauncherMode({ probe: unboundState, activeSourceId: null, switching: false }) === 'unbound_on_host');

  const zeroState = await loadSourceProbe(cfg, 'd_zero', {
    force: true,
    fetchNodes: async () => ({
      nodes: [n({ node_id: 'd_zero', alias: 'daemon-z', runtime: 'daemon', hostname: 'h-z' })],
    }),
  });
  ck('DoD2h: 零节点 → 入口 none，面板 no_compatible',
    sourceEntryState({ loading: false, failed: false, sources: zeroState.pick!.sources }) === 'none'
    && resolveLauncherMode({ probe: zeroState, activeSourceId: null, switching: false }) === 'no_compatible');

  // canStartStoppedSource 能力门控
  ck('DoD2i: canStartStoppedSource 仅允许可控受管/托管节点，拒绝手动未托管与离线守护',
    canStartStoppedSource({ lifecycle_controllable: true, managed: 'created' }, true) === true
    && canStartStoppedSource({ lifecycle_controllable: true, managed: 'adopted', adoption: { request_id: 'r', daemon_node_id: D, status: 'active', error: null } }, true) === true
    && canStartStoppedSource({ lifecycle_controllable: false, managed: 'created' }, true) === false
    && canStartStoppedSource({ lifecycle_controllable: true, managed: 'none', adoption: null }, true) === false
    && canStartStoppedSource({ lifecycle_controllable: true, managed: 'created' }, false) === false);

  // #87966 DoD2j: lifecycle_state === 'starting' 绝不算 active，不自动进 browse
  {
    const startingPick = pickSourceNodes([
      n({ node_id: 'd_st', alias: 'daemon-st', runtime: 'daemon', hostname: 'h-st' }),
      n({ node_id: 'n_st', alias: '启动中节点', runtime: 'opencode-sdk', opencode_generation: 'v2', lifecycle_daemon_node_id: 'd_st', lifecycle_state: 'starting', hostname: 'h-st' }),
    ], 'd_st');
    ck('DoD2j (#87966): starting 节点 availability=starting 且 active=false，默认选择返回 null',
      startingPick.sources[0]?.availability === 'starting'
      && startingPick.sources[0]?.active === false
      && selectDefaultSource(startingPick.sources) === null);
  }

  // #87966 DoD2k: 手动启动后回执一直 pending + starting/缺状态直到超时 -> 绝不误入 browse，启动=1、创建=0；确认运行后刷新直达
  {
    resetSourceProbeStoreForTest();
    const dTo = 'd_start_to';
    const target = n({ node_id: 'n_stopped_one', alias: '小苹果营销欧', runtime: 'opencode-sdk', opencode_generation: 'v2', lifecycle_daemon_node_id: dTo, lifecycle_state: 'stopped', lifecycle_controllable: true, managed: 'created', hostname: 'h-to' });
    const daemonRow = n({ node_id: dTo, alias: 'daemon-to', runtime: 'daemon', hostname: 'h-to' });
    const kTo = sourceScopeKey(cfg, dTo);
    await loadSourceProbe(cfg, dTo, { force: true, fetchNodes: async () => ({ nodes: [daemonRow, target] }) });

    let startCalls = 0;
    let fakeClock = 0;
    const timeoutRes = await startStoppedSourceAndConfirm(cfg, dTo, target, {
      runNodeLifecycleAction: async () => { startCalls++; return { ok: true, request_id: 'req_to_1' }; },
      fetchNodeLifecycleRequest: async () => ({ kind: 'start', request_id: 'req_to_1', node_id: target.node_id, status: 'pending', error: null }),
      fetchNodes: async () => ({ nodes: [daemonRow, { ...target, lifecycle_state: 'starting' }] }),
      now: () => fakeClock,
      sleep: async ms => { fakeClock += ms; },
      pollMs: 20,
      deadlineMs: 60,
    });
    const stAfterTimeout = getSourceProbeState(kTo);
    const dupStart = await startStoppedSourceAndConfirm(cfg, dTo, target, {
      runNodeLifecycleAction: async () => { startCalls++; return { ok: true, request_id: 'req_dup' }; },
    });
    ck('DoD2k1 (#87966): pending + starting 超时停留在 timed_out 与 all_stopped，绝不进 browse，启动计数严格为 1',
      timeoutRes.status === 'timed_out'
      && stAfterTimeout.unconfirmedStart?.status === 'timed_out'
      && resolveLauncherMode({ probe: stAfterTimeout, activeSourceId: null, switching: false }) === 'all_stopped'
      && selectDefaultSource(stAfterTimeout.pick?.sources ?? []) === null
      && dupStart.status === 'locked'
      && startCalls === 1);

    // 刷新时节点缺 lifecycle_state（undefined）且回执仍 pending：绝不能当初次未知只读探测放行！
    const recheckMissing = await recheckUnconfirmedSourceStart(cfg, dTo, {
      fetchNodeLifecycleRequest: async () => ({ kind: 'start', request_id: 'req_to_1', node_id: target.node_id, status: 'pending', error: null }),
      fetchNodes: async () => ({ nodes: [daemonRow, { ...target, lifecycle_state: undefined }] }),
    });
    const stAfterMissing = getSourceProbeState(kTo);
    ck('DoD2k2 (#87966): 未确认期间刷新遇到缺 lifecycle_state + pending 仍严格锁定，绝不误入 browse',
      recheckMissing.status === 'still_unconfirmed'
      && stAfterMissing.unconfirmedStart?.status === 'timed_out'
      && resolveLauncherMode({ probe: stAfterMissing, activeSourceId: null, switching: false }) === 'all_stopped'
      && selectDefaultSource(stAfterMissing.pick?.sources ?? []) === null
      && startCalls === 1);

    // Hub 确认节点已运行（active）后点刷新 -> 解除锁定并直达 browse
    const recheckConfirmed = await recheckUnconfirmedSourceStart(cfg, dTo, {
      fetchNodeLifecycleRequest: async () => ({ kind: 'start', request_id: 'req_to_1', node_id: target.node_id, status: 'started', error: null }),
      fetchNodes: async () => ({ nodes: [daemonRow, { ...target, lifecycle_state: 'active' }] }),
    });
    const stAfterConfirmed = getSourceProbeState(kTo);
    ck('DoD2k3 (#87966): 确认运行后刷新解锁并直达 browse，启动计数保持 1',
      recheckConfirmed.status === 'confirmed'
      && stAfterConfirmed.unconfirmedStart === null
      && resolveLauncherMode({ probe: stAfterConfirmed, activeSourceId: target.node_id, switching: false }) === 'browse'
      && selectDefaultSource(stAfterConfirmed.pick?.sources ?? [])?.node.node_id === target.node_id
      && startCalls === 1);
  }

  resetSourceProbeStoreForTest();
}

// ── #6151 DoD 3: 搜索框阈值（0/1/4 隐藏，≥ 5 显示；输入后不撤框；远程搜索保留） ──
{
  ck('DoD3a: 阈值常量为 5；0 / 1 / 4 项且无输入时隐藏搜索框',
    PALETTE_SEARCH_THRESHOLD === 5
    && !shouldShowPaletteSearch(0, '')
    && !shouldShowPaletteSearch(1, '')
    && !shouldShowPaletteSearch(4, ''));
  ck('DoD3b: 5 项及以上显示搜索框',
    shouldShowPaletteSearch(5, '') && shouldShowPaletteSearch(12, ''));
  ck('DoD3c: 已有输入时即使过滤剩 0/1 项仍保留搜索框，方便清空恢复',
    shouldShowPaletteSearch(0, 'alpha') && shouldShowPaletteSearch(1, 'beta'));
  ck('DoD3d: 远程搜索/分页场景始终保留搜索框',
    shouldShowPaletteSearch(0, '', { remoteSearch: true }));
}

const launcher = read('src/NodeSourceLauncher.tsx');
const palette = read('src/NodeSourcePalette.tsx');
ck('D1 🔴 面板不再写死 runtime === \'opencode-cli\'', !launcher.includes("'opencode-cli'") && !palette.includes("node.runtime === 'opencode-cli'"));
ck('D2 面板走共享探测模型与未确认启动守卫；切换列表中停止行不可点',
  launcher.includes('loadSourceProbe(')
  && launcher.includes('startStoppedSourceAndConfirm(')
  && launcher.includes('recheckUnconfirmedSourceStart(')
  && /disabled=\{!c\.active\}/.test(launcher));
ck('D3 NodeSourcePalette 接入 shouldShowPaletteSearch、0 匹配一键清空与多源切换恢复',
  palette.includes('shouldShowPaletteSearch(')
  && palette.includes('testID="source-palette-clear-search"')
  && palette.includes('testID="source-palette-retry-directory"'));

console.log(`\n${p}/${t} passed`);
if (p !== t) process.exit(1);
