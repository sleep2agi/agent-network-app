// #6003（Local 体验 ⑧）独立弹出聊天窗自动探测本机节点并建立本机 IPC 单测 + 源码接线守卫
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  activateLocalNodesScope,
  clearLocalNodesStore,
  findLocalNodeIdForScope,
  getLocalNodesGeneration,
  getLocalNodesSnapshot,
  isLocalNodeForScope,
} from './local-node-direct';
import {
  clearCachedLogTails,
  ensureLocalNodesForScope,
  localNodeLogsScope,
  peekNodeIdForAlias,
  setLocalNodeLogsInvokerForTest,
  syncAuthorizedLocalNodes,
} from './local-node-logs';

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

console.log('local-ipc-popout-6003 (#6003 独立聊天窗本机探测与 IPC 建连)');

const cfgA = {
  serverUrl: 'http://y.vansin.top:9300',
  token: 'utok_popout_a',
  networkId: 'net_main',
  profileId: 'p_a',
  username: 'admin',
};
const cfgB = {
  serverUrl: 'http://y.vansin.top:9300',
  token: 'utok_popout_b',
  networkId: 'net_other',
  profileId: 'p_b',
  username: 'guest',
};
const scopeA = localNodeLogsScope(cfgA);
const scopeB = localNodeLogsScope(cfgB);

// 1. 独立弹出聊天窗（未挂载 AgentsScreen，store 初始为空）命中 Rust 离线缓存并立即激活「本机」与 nodeId
{
  clearLocalNodesStore();
  clearCachedLogTails();
  const calls: Array<{ op: string; refresh: boolean }> = [];
  setLocalNodeLogsInvokerForTest(async (_cmd, args) => {
    const req = args.req;
    calls.push({ op: String(req.op), refresh: req.refresh === true });
    return {
      nodes: [{ node_id: 'n_apple_244', alias: '主苹果天启鸽' }],
    } as any;
  });

  ck('初始状态下 store 未就绪且不认识本机节点',
    getLocalNodesSnapshot().hydrated === false
    && !isLocalNodeForScope(scopeA, { alias: '主苹果天启鸽' }));

  const found = await ensureLocalNodesForScope(cfgA, { alias: '主苹果天启鸽', now: 10_000 });
  ck('独立聊天窗调用 ensureLocalNodesForScope 走轻量 refresh=false 即刻回填本机节点与 nodeId',
    found.length === 1
    && calls.length === 1
    && calls[0]!.op === 'list_authorized'
    && calls[0]!.refresh === false
    && getLocalNodesSnapshot().hydrated === true
    && isLocalNodeForScope(scopeA, { alias: '主苹果天启鸽' })
    && findLocalNodeIdForScope(scopeA, { alias: '主苹果天启鸽' }) === 'n_apple_244'
    && peekNodeIdForAlias(scopeA, '主苹果天启鸽') === 'n_apple_244');

  // 再次调用同一作用域与已命中节点：零额外磁盘/Hub I/O
  const second = await ensureLocalNodesForScope(cfgA, { alias: '主苹果天启鸽', nodeId: 'n_apple_244', now: 10_500 });
  ck('已就绪且命中当前节点时不再重复刷盘或请求 Hub',
    second.length === 1 && calls.length === 1);
}

// 2. 冷缓存（refresh=false 返回空）时回退触发一次节流 refresh=true，且并发调用严格去重
{
  clearLocalNodesStore();
  clearCachedLogTails();
  let resolveSlow!: () => void;
  const gate = new Promise<void>(r => { resolveSlow = r; });
  const calls: Array<{ refresh: boolean }> = [];

  setLocalNodeLogsInvokerForTest(async (_cmd, args) => {
    const refresh = args.req.refresh === true;
    calls.push({ refresh });
    if (!refresh) {
      await gate;
      return { nodes: [] } as any;
    }
    return { nodes: [{ node_id: 'n_apple_244', alias: '主苹果天启鸽' }] } as any;
  });

  const p1 = ensureLocalNodesForScope(cfgA, { alias: '主苹果天启鸽', now: 20_000 });
  const p2 = ensureLocalNodesForScope(cfgA, { alias: '主苹果天启鸽', now: 20_000 });
  resolveSlow();
  const [r1, r2] = await Promise.all([p1, p2]);
  ck('并发探测去重为单次链路，且冷缓存未命中时自动补一次 refresh=true 同步回填本机态',
    calls.length === 2
    && calls[0]!.refresh === false
    && calls[1]!.refresh === true
    && r1.length === 1
    && r2.length === 1
    && isLocalNodeForScope(scopeA, { nodeId: 'n_apple_244', alias: '主苹果天启鸽' }));
}

// 3. 切账号立即重置 hydrated 并隔离旧账号本机节点
{
  activateLocalNodesScope(scopeB);
  ck('切到账号 B 后旧账号本机态清零且 hydrated 重置为 false',
    getLocalNodesSnapshot().scope === scopeB
    && getLocalNodesSnapshot().hydrated === false
    && !isLocalNodeForScope(scopeB, { nodeId: 'n_apple_244', alias: '主苹果天启鸽' })
    && findLocalNodeIdForScope(scopeB, { alias: '主苹果天启鸽' }) === null);

  setLocalNodeLogsInvokerForTest(null);
  clearLocalNodesStore();
  clearCachedLogTails();
}

// 3b. 复审加固 #1：登出 clearCachedLogTails() 后，在途慢响应晚到绝不回填 store（generation 拦截）
{
  clearLocalNodesStore();
  clearCachedLogTails();
  let resolveLate!: () => void;
  const gate = new Promise<void>(r => { resolveLate = r; });

  setLocalNodeLogsInvokerForTest(async () => {
    await gate;
    return { nodes: [{ node_id: 'n_apple_244', alias: '主苹果天启鸽' }] } as any;
  });

  const genBefore = getLocalNodesGeneration();
  const inflight = ensureLocalNodesForScope(cfgA, { alias: '主苹果天启鸽', now: 30_000 });
  // 请求仍在途时用户登出
  clearCachedLogTails();
  const genAfterLogout = getLocalNodesGeneration();
  resolveLate();
  await inflight;

  ck('登出 clearCachedLogTails() 递增 generation 且在途晚到响应绝不回填 store',
    genAfterLogout > genBefore
    && getLocalNodesSnapshot().nodes.length === 0
    && getLocalNodesSnapshot().hydrated === false
    && !isLocalNodeForScope(scopeA, { nodeId: 'n_apple_244', alias: '主苹果天启鸽' })
    && peekNodeIdForAlias(scopeA, '主苹果天启鸽') === null);

  setLocalNodeLogsInvokerForTest(null);
  clearLocalNodesStore();
  clearCachedLogTails();
}

// 3c. 复审加固 #2：主窗 source=nodes 刚同步后，独立聊天窗未命中缓存仍可触发 refresh=true；且失败不锁死 10 分钟槽位
{
  clearLocalNodesStore();
  clearCachedLogTails();
  const calls: Array<{ refresh: boolean }> = [];
  let failRefreshOnce = true;

  setLocalNodeLogsInvokerForTest(async (_cmd, args) => {
    const refresh = args.req.refresh === true;
    calls.push({ refresh });
    if (!refresh) {
      return { nodes: [] } as any;
    }
    if (calls.length === 1) {
      // 主窗首次同步（节点尚未上线）
      return { nodes: [] } as any;
    }
    if (failRefreshOnce) {
      failRefreshOnce = false;
      throw new Error('temporary_hub_timeout');
    }
    return { nodes: [{ node_id: 'n_apple_244', alias: '主苹果天启鸽' }] } as any;
  });

  // 1) 主窗以 source='nodes' 刚刚同步过一次
  await syncAuthorizedLocalNodes(cfgA, { nodeIds: ['n_other'], source: 'nodes', now: 50_000 });
  // 2) 独立聊天窗 5 秒后打开，目标未命中离线缓存 → 必须放行 source='chat' 的 refresh=true（首次模拟超时失败）
  await ensureLocalNodesForScope(cfgA, { alias: '主苹果天启鸽', now: 55_000 });
  // 3) 10 秒后重试 → 因为上次 refresh=true 失败未锁死 10 分钟槽位，必须再次触发 refresh=true 并命中目标节点
  const recovered = await ensureLocalNodesForScope(cfgA, { alias: '主苹果天启鸽', now: 65_000 });

  ck('主窗刚同步后独立聊天窗未命中缓存仍触发 refresh=true，且失败不锁死 10 分钟槽位',
    calls.filter(c => c.refresh).length === 3
    && recovered.length === 1
    && isLocalNodeForScope(scopeA, { nodeId: 'n_apple_244', alias: '主苹果天启鸽' }));

  setLocalNodeLogsInvokerForTest(null);
  clearLocalNodesStore();
  clearCachedLogTails();
}

// 4. 源码接线守卫：ChatScreen 不依赖 AgentsScreen 即可激活作用域、自动探测本机节点并建连 local IPC
{
  const root = join(import.meta.dir, '..');
  const chat = readFileSync(join(root, 'src/ChatScreen.tsx'), 'utf8');
  const rustIpc = readFileSync(join(root, 'src-tauri/src/local_ipc.rs'), 'utf8');

  ck('ChatScreen 挂载/切作用域时主动激活本机节点作用域并触发 ensureLocalNodesForScope',
    chat.includes('activateLocalNodesScope(localChatScope)')
    && chat.includes('ensureLocalNodesForScope(')
    && chat.includes('findLocalNodeIdForScope(')
    && chat.includes('connectLocalIpc(cfg, localProcessNodeId'));

  ck('Rust local_ipc.rs 保持强安全门禁并强制精确 RFC 6454 origin（拒绝跨端口/跨协议）+ network_id + node_id 核验',
    rustIpc.includes('hub_origins_match_exact(')
    && !rustIpc.includes('hub_origins_match_same_host(')
    && rustIpc.includes('resolve_local_node_by_id_scoped(')
    && rustIpc.includes('ensure_hub_authorized(')
    && rustIpc.includes('network_id_mismatch')
    && rustIpc.includes('node_id_mismatch')
    && rustIpc.includes('SO_PEERCRED')
    && rustIpc.includes('getpeereid'));
}

console.log(`${pass}/${total} passed`);
process.exit(pass === total ? 0 : 1);
