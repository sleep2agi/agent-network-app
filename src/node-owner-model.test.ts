// #7047 —— 节点「人类负责人（owner_user_id）」能力门控、成员过滤、PUT /api/nodes/:id/owner 与错误文案单测。
// @ts-expect-error app tsconfig 不带 node 类型(其余读源码的 ck 测试同样处理);运行时由 bun 提供。
import { readFileSync } from 'node:fs';
import { NODE_OWNER_ASSIGN_CAPABILITY, fetchHubNode, fetchHubNodes, putNodeOwner, type HubConfig } from './api';
import { setLanguagePreference } from './i18n';
import {
  NODE_OWNER_SEARCH_THRESHOLD,
  assignableOwnerMembers,
  canAssignNodeOwner,
  filterOwnerChoices,
  isAssignableOwnerRole,
  ownerAssignErrorText,
  resolveCurrentOwnerDisplay,
  supportsNodeOwnerAssign,
} from './node-owner-model';

let p = 0, t = 0;
const ck = (name: string, ok: boolean, detail?: unknown) => {
  t++;
  if (ok) { p++; console.log(`✓ ${name}`); }
  else { console.log(`✗ ${name}${detail === undefined ? '' : ` (${JSON.stringify(detail)})`}`); }
};

setLanguagePreference('zh');

// 1. /health capability gate & role permission gate
ck('NODE_OWNER_ASSIGN_CAPABILITY 常量为 node_owner_assign', NODE_OWNER_ASSIGN_CAPABILITY === 'node_owner_assign');
ck('supportsNodeOwnerAssign 仅在 capabilities 含 node_owner_assign 时返回 true',
  supportsNodeOwnerAssign(['node_grants', 'node_owner_assign'])
  && !supportsNodeOwnerAssign(['node_grants', 'node_inbox_allowlist'])
  && !supportsNodeOwnerAssign([])
  && !supportsNodeOwnerAssign(null));

const netId = 'net_team_1';
const meOwner = { user: { user_id: 'u_owner', role: 'user' }, networks: [{ network_id: netId, member_role: 'owner' }] };
const meAdmin = { user: { user_id: 'u_admin', role: 'user' }, networks: [{ network_id: netId, member_role: 'admin' }] };
const meHubAdmin = { user: { user_id: 'u_root', role: 'admin' }, networks: [] };
const meMember = { user: { user_id: 'u_mem', role: 'user' }, networks: [{ network_id: netId, member_role: 'member' }] };
const meReadonly = { user: { user_id: 'u_ro', role: 'user' }, networks: [{ network_id: netId, member_role: 'readonly' }] };

ck('canAssignNodeOwner 仅在 Hub 具备能力且当前用户为网络 owner/admin 或 Hub 管理员时放行',
  canAssignNodeOwner({ ownerAssignSupported: true, me: meOwner, networkId: netId })
  && canAssignNodeOwner({ ownerAssignSupported: true, me: meAdmin, networkId: netId })
  && canAssignNodeOwner({ ownerAssignSupported: true, me: meHubAdmin, networkId: netId })
  && !canAssignNodeOwner({ ownerAssignSupported: false, me: meOwner, networkId: netId })
  && !canAssignNodeOwner({ ownerAssignSupported: true, me: meMember, networkId: netId })
  && !canAssignNodeOwner({ ownerAssignSupported: true, me: meReadonly, networkId: netId })
  && !canAssignNodeOwner({ ownerAssignSupported: true, me: null, networkId: netId }));

// 2. Member role filter: allow owner/admin/member, exclude readonly/viewer
ck('isAssignableOwnerRole 允许 owner/admin/member，排除 readonly/viewer/空值',
  isAssignableOwnerRole('owner')
  && isAssignableOwnerRole('admin')
  && isAssignableOwnerRole('member')
  && !isAssignableOwnerRole('readonly')
  && !isAssignableOwnerRole('viewer')
  && !isAssignableOwnerRole('')
  && !isAssignableOwnerRole(null));

const members = [
  { user_id: 'u_ro', username: 'watcher', display_name: '只读访客', role: 'readonly' },
  { user_id: 'u_vw', username: 'viewer1', display_name: '旁观者', role: 'viewer' },
  { user_id: 'u_mem', username: 'hua', display_name: '小华', role: 'member' },
  { user_id: 'u_adm', username: 'alice', display_name: 'Alice', role: 'admin' },
  { user_id: 'u_own', username: 'vansin', display_name: 'Vansin', role: 'owner' },
  { user_id: 'u_mem', username: 'hua', display_name: '小华', role: 'member' }, // duplicate
];
const humans = [
  { user_id: 'u_mem', username: 'hua', display_name: '小华', avatar_url: 'https://cdn.example/hua.png' },
  { user_id: 'u_own', username: 'vansin', display_name: 'Vansin', avatar_url: null },
];
const choices = assignableOwnerMembers(members, humans);
ck('assignableOwnerMembers 保留 owner/admin/member、排除 readonly/viewer、去重并合并头像',
  choices.length === 3
  && choices.some(c => c.user_id === 'u_mem' && c.role === 'member' && c.avatar_url === 'https://cdn.example/hua.png')
  && choices.some(c => c.user_id === 'u_adm' && c.role === 'admin')
  && choices.some(c => c.user_id === 'u_own' && c.role === 'owner')
  && !choices.some(c => c.user_id === 'u_ro' || c.user_id === 'u_vw'),
  choices);

ck('filterOwnerChoices 支持按姓名与用户名不区分大小写搜索',
  filterOwnerChoices(choices, 'HUA').length === 1
  && filterOwnerChoices(choices, '小华')[0]?.user_id === 'u_mem'
  && filterOwnerChoices(choices, '  ').length === 3
  && filterOwnerChoices(choices, 'nobody').length === 0
  && NODE_OWNER_SEARCH_THRESHOLD >= 4);

// 3. Current owner resolution
ck('resolveCurrentOwnerDisplay 正确解析人类名称/头像、保留未知 ID 回退、空值返回 null',
  resolveCurrentOwnerDisplay('u_mem', humans, members)?.display_name === '小华'
  && resolveCurrentOwnerDisplay('u_mem', humans, members)?.avatar_url === 'https://cdn.example/hua.png'
  && resolveCurrentOwnerDisplay('u_unknown', humans, members)?.username === 'u_unknown'
  && resolveCurrentOwnerDisplay(null, humans, members) === null
  && resolveCurrentOwnerDisplay('   ', humans, members) === null);

// 4. putNodeOwner HTTP contract & error mapping (zh + en)
const origFetch = globalThis.fetch;
const cfg: HubConfig = { serverUrl: 'https://hub.example.test', token: 'utok_test', networkId: netId };
try {
  // Saving closes the mobile picker and immediately reopens Chat Info. Reproduce a
  // list request started before that PUT as well as the first TTL read on return.
  const otherNet = { ...cfg, networkId: 'other' };
  const otherProfile = { ...cfg, profileId: 'other' };
  const snapshot = (owner: string | null) => new Response(JSON.stringify({
    nodes: [{ node_id: 'n_123', alias: 'planner', owner_user_id: owner }],
  }), { status: 200, headers: { 'Content-Type': 'application/json' } });
  globalThis.fetch = (async () => snapshot('u_own')) as typeof fetch;
  for (const c of [cfg, otherNet, otherProfile]) await fetchHubNode(c, { nodeId: 'n_123' });
  let finishList!: (response: Response) => void;
  let notify!: () => void;
  const started = new Promise<void>(resolve => { notify = resolve; });
  globalThis.fetch = (async () => new Promise<Response>(resolve => {
    finishList = resolve;
    notify();
  })) as typeof fetch;
  const lateList = fetchHubNodes(cfg, { light: true });
  await started;

  // A first node read may still be pending when the session already supplies its ID.
  const coldNet = { ...cfg, networkId: 'cold' };
  let finishDetail!: (response: Response) => void;
  let notifyDetail!: () => void;
  const startedDetail = new Promise<void>(resolve => { notifyDetail = resolve; });
  globalThis.fetch = (async () => new Promise<Response>(resolve => {
    finishDetail = resolve;
    notifyDetail();
  })) as typeof fetch;
  const lateDetail = fetchHubNode(coldNet, { nodeId: 'n_123' });
  await startedDetail;
  globalThis.fetch = (async () => new Response(JSON.stringify({
    ok: true, node_id: 'n_123', owner_user_id: 'u_mem',
  }), { headers: { 'Content-Type': 'application/json' } })) as typeof fetch;
  await putNodeOwner(coldNet, 'n_123', 'u_mem');
  const sharedDetail = fetchHubNode(coldNet, { nodeId: 'n_123', force: true });
  finishDetail(snapshot('u_own'));
  ck('冷缓存下的旧详情及被复用的请求均不得覆盖保存结果',
    (await lateDetail).node?.owner_user_id === 'u_mem'
    && (await sharedDetail).node?.owner_user_id === 'u_mem'
    && (await fetchHubNode(coldNet, { nodeId: 'n_123' })).node?.owner_user_id === 'u_mem');
  globalThis.fetch = (async () => snapshot(null)) as typeof fetch;
  ck('冷缓存保护结束后仍接受第三方清除',
    (await fetchHubNode(coldNet, { nodeId: 'n_123', force: true })).node?.owner_user_id === null);

  let capturedUrl = '';
  let capturedMethod = '';
  let capturedBody = '';
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    capturedUrl = String(input);
    capturedMethod = init?.method ?? 'GET';
    capturedBody = String(init?.body ?? '');
    return new Response(JSON.stringify({
      ok: true,
      node_id: 'n_123',
      network_id: netId,
      owner_user_id: 'u_mem',
      previous_owner_user_id: 'u_own',
    }), { status: 200, headers: { 'Content-Type': 'application/json' } });
  }) as typeof fetch;

  const okRes = await putNodeOwner(cfg, 'n_123', 'u_mem');
  ck('putNodeOwner 发送 PUT /api/nodes/:id/owner?network_id=... 与 { owner_user_id } 并解析成功回包',
    okRes.ok
    && okRes.owner_user_id === 'u_mem'
    && okRes.previous_owner_user_id === 'u_own'
    && capturedMethod === 'PUT'
    && capturedUrl === `https://hub.example.test/api/nodes/n_123/owner?network_id=${netId}`
    && capturedBody === JSON.stringify({ owner_user_id: 'u_mem' }),
    { okRes, capturedUrl, capturedMethod, capturedBody });

  const reopened = await fetchHubNode(cfg, { nodeId: 'n_123' });
  const viaAlias = await fetchHubNode(cfg, { alias: 'planner' });
  ck('手机保存后重开立即读到新负责人，别名索引一致',
    reopened.fromCache && viaAlias.fromCache && reopened.node?.owner_user_id === 'u_mem'
    && viaAlias.node?.owner_user_id === 'u_mem');
  ck('同 ID 的其他网络和其他账号不受影响',
    (await fetchHubNode(otherNet, { nodeId: 'n_123' })).node?.owner_user_id === 'u_own'
    && (await fetchHubNode(otherProfile, { nodeId: 'n_123' })).node?.owner_user_id === 'u_own');
  finishList(snapshot('u_own'));
  ck('保存前出发的列表不能把新负责人改回旧值',
    (await lateList).nodes[0]?.owner_user_id === 'u_mem'
    && (await fetchHubNode(cfg, { nodeId: 'n_123' })).node?.owner_user_id === 'u_mem');

  // Clear owner (null)
  globalThis.fetch = (async (_input: RequestInfo | URL, init?: RequestInit) => {
    capturedBody = String(init?.body ?? '');
    return new Response(JSON.stringify({
      ok: true,
      node_id: 'n_123',
      network_id: netId,
      owner_user_id: null,
      previous_owner_user_id: 'u_mem',
    }), { status: 200, headers: { 'Content-Type': 'application/json' } });
  }) as typeof fetch;
  const clearRes = await putNodeOwner(cfg, 'n_123', null);
  ck('putNodeOwner 支持清除负责人（owner_user_id: null）',
    clearRes.ok && clearRes.owner_user_id === null && capturedBody === JSON.stringify({ owner_user_id: null }));

  ck('显式清除后重开不再看到旧负责人',
    (await fetchHubNode(cfg, { alias: 'planner' })).node?.owner_user_id === null);
  globalThis.fetch = (async () => snapshot('u_new')) as typeof fetch;
  ck('后续正常刷新仍能看到其他管理员的更新',
    (await fetchHubNode(cfg, { nodeId: 'n_123', force: true })).node?.owner_user_id === 'u_new');

  // Error responses
  for (const [status, code, zhSub, enSub] of [
    [400, 'owner_cannot_be_readonly', '只读', 'Read-only'],
    [403, 'permission_denied', '管理员', 'owner or admin'],
    [403, 'out_of_scope', '部门范围', 'department scope'],
    [404, 'user_not_found', '找不到该成员', 'Member not found'],
  ] as const) {
    globalThis.fetch = (async () => new Response(JSON.stringify({ ok: false, error: code }), { status })) as typeof fetch;
    const fail = await putNodeOwner(cfg, 'n_123', 'u_bad');
    setLanguagePreference('zh');
    const zhMsg = fail.ok ? '' : ownerAssignErrorText(fail);
    setLanguagePreference('en');
    const enMsg = fail.ok ? '' : ownerAssignErrorText(fail);
    setLanguagePreference('zh');
    ck(`putNodeOwner 正确映射错误码 ${code}（中英文人话提示）`,
      !fail.ok && fail.status === status && fail.error === code && zhMsg.includes(zhSub) && enMsg.includes(enSub),
      { fail, zhMsg, enMsg });
  }
  ck('写入失败不改缓存',
    (await fetchHubNode(cfg, { nodeId: 'n_123' })).node?.owner_user_id === 'u_new');
} finally {
  globalThis.fetch = origFetch;
}

// 5. Wiring source contracts
const permSrc = readFileSync(new URL('./NodePermissionSection.tsx', import.meta.url), 'utf8');
const detailSrc = readFileSync(new URL('./NodeDetailScreen.tsx', import.meta.url), 'utf8');
const ownerCardSrc = readFileSync(new URL('./NodeOwnerPickerCard.tsx', import.meta.url), 'utf8');

ck('NodePermissionSection 探测 NODE_OWNER_ASSIGN_CAPABILITY、挂载 NodeOwnerPickerCard 并同步 owner_user_id',
  permSrc.includes('NODE_OWNER_ASSIGN_CAPABILITY')
  && permSrc.includes('supportsNodeOwnerAssign')
  && permSrc.includes('<NodeOwnerPickerCard')
  && permSrc.includes('onOwnerChanged'));
ck('NodeDetailScreen 接入 onOwnerChanged 实时刷新本地 node.owner_user_id',
  detailSrc.includes('onOwnerChanged=') && detailSrc.includes('owner_user_id: ownerUserId'));
ck('NodeOwnerPickerCard 门控编辑按钮、支持清除负责人与双语副文案',
  ownerCardSrc.includes('putNodeOwner')
  && ownerCardSrc.includes('testID="node-owner-card"')
  && ownerCardSrc.includes('testID="node-owner-edit-toggle"')
  && ownerCardSrc.includes('testID="node-owner-clear"')
  && ownerCardSrc.includes("t('nodePerm.owner.hint')"));

console.log(`\nnode owner model: ${p}/${t} passed`);
process.exit(p === t ? 0 : 1);
