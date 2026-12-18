// 多用户账号与 Agent 权限(hub agent-network#2084)—— 客户端纯逻辑。ck 风格,自执行。
import { readFileSync } from 'node:fs';
import {
  ASSIGNABLE_ROLES, accessSummaryText, agentsEmptyKind, groupEditChanged, groupGrantsPayload, groupSelectionFromGrants, validGroupName, groupAgents, selectAgents, selectionState, toggleAgents, aliasOnlyGrants, canManageUsers, filterPickable, grantsChanged, grantsEditable, grantsPayload,
  initialAccessMode, firstAgentActions, isRestrictedIn, memberAccessSummary, memberActions, memberSavePlan, pickDefaultNetworkId, prefillOnRestrict,
  selectionFromGrants, setCanMessage, showsCanMessage, toggleAgent, validateNewUser,
  type AuthMe,
} from './user-admin';
import { filterSettings, phoneSettingsGroups } from './settings-model';
import { t } from './i18n';
import './i18n-users';

let p = 0, n = 0;
const ck = (name: string, ok: boolean) => { n++; if (ok) { p++; console.log(`  ✓ ${name}`); } else console.log(`  ✗ ${name}`); };

// —— 谁能看到「用户管理」——
{
  const net = 'net_a';
  const me = (role: string, memberRole: string, access?: 'all' | 'granted'): AuthMe => ({ user: { role }, networks: [{ network_id: net, member_role: memberRole, agent_access: access }, { network_id: 'net_b', member_role: 'owner' }] });
  ck('新手 · 只用当前网络权限，不借另一个网络的 owner', !firstAgentActions(me('user', 'member'), net).create);
  ck('新手 · 有授权的普通成员能先做清单，不能新建节点', firstAgentActions(me('user', 'member', 'granted'), net).plan && !firstAgentActions(me('user', 'member', 'granted'), net).create);
  ck('新手 · viewer 和未取得身份时隐藏写操作', [me('user', 'viewer'), null].every(v => {
    const a = firstAgentActions(v, net);
    return !a.create && !a.plan;
  }));
  ck('新手 · 管理员可添加 Agent，缺少目标网络时不引导建卡', firstAgentActions(me('user', 'admin'), net).create && !firstAgentActions(me('user', 'owner'), undefined).plan);
  ck('Hub 管理员(任何网络角色)能管', canManageUsers(me('admin', 'member'), net));
  ck('当前网络 owner 能管', canManageUsers(me('user', 'owner'), net));
  ck('当前网络 admin 能管', canManageUsers(me('user', 'admin'), net));
  ck('普通成员不能管', !canManageUsers(me('user', 'member'), net));
  ck('viewer 不能管', !canManageUsers(me('user', 'viewer'), net));
  ck('看的是**当前**网络的角色:在别的网络是 owner 不算', !canManageUsers(me('user', 'member'), net) && canManageUsers(me('user', 'member'), 'net_b'));
  ck('auth/me 还没回来 → 不显示', !canManageUsers(null, net));
  ck('受限判断:agent_access=granted', isRestrictedIn(me('user', 'member', 'granted'), net));
  ck('旧 Hub 没有 agent_access → 不受限', !isRestrictedIn(me('user', 'member'), net));
  ck('agent_access=all → 不受限', !isRestrictedIn(me('user', 'member', 'all'), net));
}

// —— 「用户管理」分类只在允许时出现,且在手机分组里 ——
{
  ck('不允许 → 设置里没有成员管理行(「组织与权限」只剩部门与 Agent)', !filterSettings('', {}).find(c => c.key === 'users')?.rows.some(r => r.key === 'members' || r.key === 'newUser'));
  ck('允许 → 出现', filterSettings('', { users: true }).some(c => c.key === 'users'));
  ck('搜「权限」能搜到', filterSettings('权限', { users: true }).some(c => c.key === 'users'));
  ck('搜英文 permission 也能搜到', filterSettings('permission', { users: true }).some(c => c.key === 'users'));
  const groups = phoneSettingsGroups(filterSettings('', { users: true }));
  ck('手机:用户管理在「通用」组第一行', groups.find(g => g.title === '通用')?.rows[0]?.key === 'users');
}

// —— 新建用户表单校验(与 hub register() 同规则)——
{
  ck('合法', validateNewUser({ username: 'alice', password: '12345678' }) === null);
  ck('用户名太短', validateNewUser({ username: 'a', password: '12345678' }) === 'username');
  ck('用户名 51 位太长', validateNewUser({ username: 'a'.repeat(51), password: '12345678' }) === 'username');
  ck('用户名含空格 / 点', validateNewUser({ username: 'a b', password: '12345678' }) === 'usernameChars' && validateNewUser({ username: 'a.b', password: '12345678' }) === 'usernameChars');
  ck('中文用户名可以', validateNewUser({ username: '张三', password: '12345678' }) === null);
  ck('密码 7 位不行', validateNewUser({ username: 'alice', password: '1234567' }) === 'password');
  ck('密码恰好 8 位可以(边界)', validateNewUser({ username: 'alice', password: 'abcdefgh' }) === null);
  ck('用户名首尾空格不算进长度', validateNewUser({ username: ' ab ', password: '12345678' }) === null);
}

// —— 成员行摘要与可编辑 ——
{
  ck('owner 行:全部、不可编辑', memberAccessSummary({ user_id: 'u', username: 'o', role: 'owner' }).kind === 'all' && !grantsEditable({ role: 'owner' }));
  ck('admin 行:全部、不可编辑', !grantsEditable({ role: 'admin' }));
  ck('member + agent_access=all:全部', memberAccessSummary({ user_id: 'u', username: 'm', role: 'member', agent_access: 'all' }).kind === 'all');
  const c = memberAccessSummary({ user_id: 'u', username: 'm', role: 'member', agent_access: 'granted', agent_grant_count: 3 });
  ck('受限成员:显示个数', c.kind === 'count' && c.count === 3);
  const z = memberAccessSummary({ user_id: 'u', username: 'm', role: 'viewer', agent_access: 'granted' });
  ck('没有 count 字段 → 0 个', z.kind === 'count' && z.count === 0);
}

// —— 授权编辑:勾选、可对话、保存的形状 ——
{
  const grants = [
    { node_id: 'node_b', alias: null, can_message: false },
    { node_id: 'node_a', alias: null, can_message: true },
    { node_id: null, alias: 'legacy-x', can_message: true },
  ];
  const sel = selectionFromGrants(grants);
  ck('只取有 node_id 的进选择器', sel.size === 2 && sel.get('node_b') === false);
  ck('alias 授权另存,保存时带回', aliasOnlyGrants(grants).length === 1 && aliasOnlyGrants(grants)[0].alias === 'legacy-x');
  const body = grantsPayload(sel, aliasOnlyGrants(grants));
  ck('payload 按 node_id 排序并带回 alias 授权(默认 granted)', JSON.stringify(body) === JSON.stringify({ agent_access: 'granted', grants: [{ node_id: 'node_a', can_message: true }, { node_id: 'node_b', can_message: false }, { alias: 'legacy-x', can_message: true }] }));
  ck('未改动 → 不算变化', !grantsChanged(sel, selectionFromGrants(grants)));
  const added = toggleAgent(sel, 'node_c');
  ck('新勾上的默认可对话', added.get('node_c') === true && grantsChanged(sel, added));
  ck('再点一次取消', !toggleAgent(added, 'node_c').has('node_c'));
  ck('toggle 不改原 Map', !sel.has('node_c'));
  const muted = setCanMessage(sel, 'node_a', false);
  ck('关掉可对话算变化', muted.get('node_a') === false && grantsChanged(sel, muted));
  ck('没勾选的 Agent 设可对话无效', !setCanMessage(sel, 'node_z', true).has('node_z'));
  ck('全部取消 → 空授权(PUT grants: [])', JSON.stringify(grantsPayload(new Map())) === JSON.stringify({ agent_access: 'granted', grants: [] }));
}

// —— RFC-038 G1:保存一律带 agent_access(两种模式)——
{
  const sel = new Map([['node_a', true]]);
  const granted = grantsPayload(sel, [], { mode: 'granted' });
  ck('G1 仅指定 → agent_access=granted + 勾选', granted.agent_access === 'granted' && JSON.stringify(granted.grants) === JSON.stringify([{ node_id: 'node_a', can_message: true }]));
  const all = grantsPayload(sel, [], { mode: 'all' });
  ck('G1 全部 → agent_access=all,勾选照带(切回来不用重勾)', all.agent_access === 'all' && all.grants.length === 1);
  ck('G1 body 里永远有 agent_access 键(旧 bug:只有 grants,hub 不改模式)', 'agent_access' in grantsPayload(new Map()) && 'agent_access' in grantsPayload(sel, [], { mode: 'all' }));
  ck('G1 初始模式:all → all', initialAccessMode('all') === 'all');
  ck('G1 初始模式:granted / null / 缺字段 → granted', initialAccessMode('granted') === 'granted' && initialAccessMode(null) === 'granted' && initialAccessMode(undefined) === 'granted');
}

// —— G1 预填:从「全部」切到「仅指定」时预填此刻可见的全部 Agent ——
{
  const agents = [
    { node_id: 'n2', alias: 'beta' },
    { node_id: 'n1', alias: 'alpha' },
    { node_id: 'd1', alias: 'daemon', role: 'host_supervisor' },
  ];
  const pre = prefillOnRestrict(new Map(), agents, 'member');
  ck('预填:全部可对话 Agent,daemon 不算', pre.size === 2 && pre.get('n1') === true && pre.get('n2') === true && !pre.has('d1'));
  const preViewer = prefillOnRestrict(new Map(), agents, 'viewer');
  ck('预填:viewer 一律只读', preViewer.size === 2 && [...preViewer.values()].every(v => v === false));
  const kept = prefillOnRestrict(new Map([['n2', false]]), agents, 'member');
  ck('已有勾选(以前存下的授权)→ 原样保留不预填', kept.size === 1 && kept.get('n2') === false);
  ck('网络里没有 Agent → 预填为空', prefillOnRestrict(new Map(), [], 'member').size === 0);
  const body = grantsPayload(pre, [], { mode: 'granted', role: 'member' });
  ck('预填后保存的 body = granted + 两个可对话', body.agent_access === 'granted' && body.grants.map(g => `${g.node_id}:${g.can_message}`).join() === 'n1:true,n2:true');
}

// —— G2:viewer 不出「可对话」,授权一律只读 ——
{
  ck('viewer 不显示可对话开关', !showsCanMessage('viewer'));
  ck('member 显示可对话开关', showsCanMessage('member'));
  const body = grantsPayload(new Map([['n1', true], ['n2', true]]), [{ node_id: null, alias: 'legacy', can_message: true }], { mode: 'granted', role: 'viewer' });
  ck('viewer 的 body:node 与 alias 授权全是 can_message=false', body.grants.every(g => g.can_message === false) && body.grants.length === 3);
  const member = grantsPayload(new Map([['n1', true]]), [], { mode: 'granted', role: 'member' });
  ck('member 的 can_message 原样保留(反例)', member.grants[0].can_message === true);
}

// —— G3:改角色 / 移出 —— 谁能做什么(与 hub 路由对齐)——
{
  const net = 'net_a';
  const me = (memberRole: string, userRole = 'user'): AuthMe => ({ user: { user_id: 'me', role: userRole }, networks: [{ network_id: net, member_role: memberRole }] });
  const m = (role: string, user_id = 'u1') => ({ user_id, role });
  const o = memberActions(me('owner'), net, m('member'));
  ck('owner 对 member:授权 + 改角色 + 移出', o.editAccess && o.editRole && o.remove);
  const a = memberActions(me('admin'), net, m('member'));
  ck('网络 admin:能授权、能移出,不能改角色(hub PUT 只认 owner)', a.editAccess && !a.editRole && a.remove);
  const h = memberActions(me('member', 'admin'), net, m('member'));
  ck('Hub 管理员但网络里只是 member:能授权,不能改角色 / 移出', h.editAccess && !h.editRole && !h.remove);
  const oo = memberActions(me('admin'), net, m('owner'));
  ck('owner 行:什么都不能做', !oo.editAccess && !oo.editRole && !oo.remove);
  const self = memberActions(me('owner'), net, m('admin', 'me'));
  ck('自己那一行:不改自己的角色、不移出自己', !self.editRole && !self.remove);
  const adm = memberActions(me('owner'), net, m('admin'));
  ck('owner 对网络 admin:能改角色 / 移出,但授权不适用(admin 恒全部)', adm.editRole && adm.remove && !adm.editAccess);
  ck('可选角色:成员 / 只读成员 / 管理员(不含 owner)', ASSIGNABLE_ROLES.join() === 'member,viewer,admin');
}

// —— 保存计划:先改角色,再按新角色决定写不写授权 ——
{
  const e = new Map<string, boolean>();
  const one = new Map([['n1', true]]);
  const base = { role: 'member', nextRole: 'member', mode: 'all' as const, nextMode: 'all' as const, before: e, after: e };
  ck('什么都没改 → 两个请求都不发', JSON.stringify(memberSavePlan(base)) === JSON.stringify({ role: false, grants: false }));
  ck('只切模式 all→granted → 只写授权', JSON.stringify(memberSavePlan({ ...base, nextMode: 'granted', after: one })) === JSON.stringify({ role: false, grants: true }));
  ck('只改勾选 → 只写授权', JSON.stringify(memberSavePlan({ ...base, mode: 'granted', nextMode: 'granted', after: one })) === JSON.stringify({ role: false, grants: true }));
  ck('改成管理员 → 只改角色,不写授权', JSON.stringify(memberSavePlan({ ...base, nextRole: 'admin', nextMode: 'granted', after: one })) === JSON.stringify({ role: true, grants: false }));
  ck('改成 viewer → 改角色 + 重写授权(规整成只读)', JSON.stringify(memberSavePlan({ ...base, nextRole: 'viewer' })) === JSON.stringify({ role: true, grants: true }));
  ck('viewer 改回 member、授权没动 → 只改角色', JSON.stringify(memberSavePlan({ ...base, role: 'viewer', nextRole: 'member' })) === JSON.stringify({ role: true, grants: false }));
}

// —— 批量勾选:按机器 / 按类型 / 全选搜索结果 / 清空(Vincent 2026-09-30「而不是一个一个去选」)——
{
  const A = [
    { node_id: 'n1', alias: 'alpha', hostname: 'host-a', runtime: 'codex' },
    { node_id: 'n2', alias: 'beta', hostname: 'host-a', runtime: 'claude-code' },
    { node_id: 'n3', alias: 'gamma', hostname: 'host-b', runtime: 'codex' },
    { node_id: 'n4', alias: 'delta', hostname: null, runtime: '  ' },
  ];
  const byHost = groupAgents(A, 'host');
  ck('按机器:host-a / host-b / 未知(null 排最后)', byHost.map(g => `${g.label}:${g.agents.map(a => a.alias).join('+')}`).join(' ') === 'host-a:alpha+beta host-b:gamma null:delta');
  const byType = groupAgents(A, 'runtime');
  ck('按类型:claude-code / codex / 空白算未知', byType.map(g => `${g.label}:${g.agents.length}`).join(' ') === 'claude-code:1 codex:2 null:1');
  const hostA = byHost[0].agents;
  ck('三态:没选 → none', selectionState(new Map(), hostA) === 'none');
  ck('三态:选一个 → some', selectionState(new Map([['n1', true]]), hostA) === 'some');
  ck('三态:全选 → all', selectionState(new Map([['n1', true], ['n2', false]]), hostA) === 'all');
  ck('三态:空组 → none', selectionState(new Map([['n1', true]]), []) === 'none');
  const t1 = toggleAgents(new Map([['n1', false]]), hostA, 'member');
  ck('点部分选中的组 → 补齐;已选的可对话不变,新补的默认可对话', t1.get('n1') === false && t1.get('n2') === true && t1.size === 2);
  const t2 = toggleAgents(t1, hostA, 'member');
  ck('点全选的组 → 这组全部取消,别的组不动', t2.size === 0 && toggleAgents(new Map([['n1', true], ['n2', true], ['n3', true]]), hostA).size === 1);
  ck('viewer 补齐的一律只读', toggleAgents(new Map(), hostA, 'viewer').get('n2') === false);
  ck('toggleAgents 不改原 Map', (() => { const m = new Map([['n1', true]]); toggleAgents(m, hostA); return m.size === 1; })());
  const results = filterPickable(A, 'host-b');
  ck('搜索也匹配机器名 / 类型', results.map(a => a.alias).join() === 'gamma' && filterPickable(A, 'claude').map(a => a.alias).join() === 'beta');
  const s1 = selectAgents(new Map([['n1', false]]), results, 'member');
  ck('全选搜索结果:只加结果里的,已选的保持', s1.size === 2 && s1.get('n1') === false && s1.get('n3') === true);
  const body = grantsPayload(toggleAgents(new Map(), byType[1].agents, 'member'), [], { mode: 'granted', role: 'member' });
  ck('按类型全选后保存 = 逐个节点的授权(一次性展开,没有「组」概念)', JSON.stringify(body) === JSON.stringify({ agent_access: 'granted', grants: [{ node_id: 'n1', can_message: true }, { node_id: 'n3', can_message: true }] }));
}

// —— Agent 分组(RFC-038 §8,hub #2131):组授权动态生效 ——
{
  const gs = groupSelectionFromGrants([{ group_id: 'g2', name: 'B', can_message: false }, { group_id: 'g1', can_message: true }]);
  ck('组授权 → 选择', gs.size === 2 && gs.get('g2') === false && gs.get('g1') === true);
  ck('旧 Hub 没有 group_grants → 空', groupSelectionFromGrants(undefined).size === 0);
  ck('group_grants payload 按 id 排序', JSON.stringify(groupGrantsPayload(gs)) === JSON.stringify([{ group_id: 'g1', can_message: true }, { group_id: 'g2', can_message: false }]));
  ck('viewer 的组授权一律只读', groupGrantsPayload(gs, 'viewer').every(g => !g.can_message));
  const e = new Map<string, boolean>();
  const base = { role: 'member', nextRole: 'member', mode: 'granted' as const, nextMode: 'granted' as const, before: e, after: e };
  ck('只改组授权 → 要写授权', memberSavePlan({ ...base, beforeGroups: new Map(), afterGroups: new Map([['g1', true]]) }).grants);
  ck('组授权没变 → 不写', !memberSavePlan({ ...base, beforeGroups: new Map([['g1', true]]), afterGroups: new Map([['g1', true]]) }).grants);
  ck('Hub 不支持分组(不传)→ 与原来一样', !memberSavePlan(base).grants);
  ck('分组名 1–64', validGroupName('a') && validGroupName('x'.repeat(64)) && !validGroupName('  ') && !validGroupName('x'.repeat(65)));
  ck('分组改动:改名 / 成员增删 / 顺序不同算没改', groupEditChanged({ name: 'A', nodeIds: ['n1'] }, { name: 'B', nodeIds: ['n1'] }) && groupEditChanged({ name: 'A', nodeIds: ['n1'] }, { name: 'A', nodeIds: ['n1', 'n2'] }) && !groupEditChanged({ name: 'A', nodeIds: ['n2', 'n1'] }, { name: ' A ', nodeIds: ['n1', 'n2'] }));
  const t = (m: any) => { const r = accessSummaryText(memberAccessSummary(m)); return `${r.key}:${JSON.stringify(r.params ?? {})}:${r.empty}`; };
  ck('成员行摘要:直接 + 分组', t({ user_id: 'u', username: 'm', role: 'member', agent_access: 'granted', agent_grant_count: 3, agent_group_count: 2 }) === 'users.access.countGroups:{"count":3,"groups":2}:false');
  ck('成员行摘要:只有分组也不算「未分配」', t({ user_id: 'u', username: 'm', role: 'member', agent_access: 'granted', agent_grant_count: 0, agent_group_count: 1 }) === 'users.access.groups:{"groups":1}:false');
  ck('成员行摘要:都没有 → 未分配(红)', t({ user_id: 'u', username: 'm', role: 'member', agent_access: 'granted' }) === 'users.access.none:{}:true');
}

// —— 选择器过滤 ——
{
  const nodes = [
    { node_id: 'n1', alias: 'beta-agent', display_name: '贝塔' },
    { node_id: 'n2', alias: 'alpha-agent' },
    { node_id: 'n3', alias: 'daemon-x', role: 'host_supervisor' },
  ];
  ck('daemon 不出现', !filterPickable(nodes, '').some(n => n.node_id === 'n3'));
  ck('按 alias 排序', filterPickable(nodes, '').map(n => n.alias).join(',') === 'alpha-agent,beta-agent');
  ck('按显示名搜', filterPickable(nodes, '贝塔').map(n => n.node_id).join() === 'n1');
  ck('不分大小写', filterPickable(nodes, 'ALPHA').length === 1);
}

// —— Agent 列表空态 ——
{
  ck('受限且没 Agent → restricted 文案', agentsEmptyKind({ query: '', filtering: false, restricted: true }) === 'restricted');
  ck('不受限 → 原来的「还没有 agent」', agentsEmptyKind({ query: '', filtering: false, restricted: false }) === 'none');
  ck('搜索优先于受限', agentsEmptyKind({ query: 'x', filtering: false, restricted: true }) === 'search');
  ck('空格搜索词不算搜索', agentsEmptyKind({ query: '  ', filtering: false, restricted: true }) === 'restricted');
  ck('筛选优先于受限', agentsEmptyKind({ query: '', filtering: true, restricted: true }) === 'filter');
  ck('受限文案逐字', t('agents.restrictedEmpty') === '还没有被分配任何 Agent，请联系管理员' || t('agents.restrictedEmpty') === 'No agents have been assigned to you yet. Ask an admin.');
}

// —— 登录后的默认网络 ——
{
  ck('current_network 优先', pickDefaultNetworkId({ current_network: 'net_x', networks: [{ network_id: 'net_own', agent_access: 'all' }] }) === 'net_x');
  ck('current_network 对象形状', pickDefaultNetworkId({ current_network: { network_id: 'net_x' } }) === 'net_x');
  ck('旧 Hub(无 agent_access)→ networks[0](与原来逐字相同)', pickDefaultNetworkId({ networks: [{ network_id: 'net_own' }, { network_id: 'net_team' }] }) === 'net_own');
  ck('被建进团队网络的受限成员 → 落在团队网络', pickDefaultNetworkId({ networks: [{ network_id: 'net_own', member_role: 'owner', agent_access: 'all' }, { network_id: 'net_team', member_role: 'member', agent_access: 'granted' }] }) === 'net_team');
  ck('没有网络 → undefined', pickDefaultNetworkId({ networks: [] }) === undefined && pickDefaultNetworkId(null) === undefined);
}

// —— 接线:组件与入口真的用到了这些判断(源码级,防止函数有测试但没人调)——
{
  const read = (f: string) => readFileSync(new URL(f, import.meta.url), 'utf8');
  const settings = read('./SettingsScreen.tsx');
  ck('设置页按 canManageUsers 决定用户管理可见', settings.includes('canManageUsers(authMe, me.networkId)') && settings.includes('users: usersAvailable'));
  const agents = read('./AgentsScreen.tsx');
  ck('Agent 列表空态接了受限判断', agents.includes("t('agents.restrictedEmpty')") && agents.includes('isRestrictedIn('));
  const api = read('./api.ts');
  ck('登录后默认网络走 pickDefaultNetworkId', api.includes('pickDefaultNetworkId(d)'));
  // 成员编辑器 #417 起在 MemberEditor.tsx(状态 + 两端画法),保存逻辑在 member-editor.ts;分组编辑仍在 UserManagementPanel.tsx。
  const panel = read('./UserManagementPanel.tsx');
  const editor = read('./MemberEditor.tsx');
  const model = read('./member-editor.ts');
  const pickerState = read('./agent-picker-state.ts');
  ck('G1 保存时把模式和角色交给 grantsPayload', model.includes('grantsPayload(d.selection, aliasOnlyGrants(d.original), { mode: d.nextMode, role: d.nextRole })'));
  ck('G1 切到「仅指定」走 prefillOnRestrict', editor.includes('prefillOnRestrict(s, agents ?? [], role)'));
  ck('G1 初始模式来自 hub 的 agent_access', editor.includes('initialAccessMode(grants.agent_access)'));
  ck('G2 两端的可对话都看 showsCanMessage', (editor.match(/showsCanMessage\(ed\.role\)/g) ?? []).length >= 3);
  ck('G3 改角色 / 移出真的调了 hub', editor.includes('updateMemberRole(cfg, networkId, member.user_id, r.body.role)') && editor.includes('removeNetworkMember(cfg, networkId, member.user_id)'));
  ck('G3 行可点看 memberActions(不再只看 grantsEditable)', panel.includes('memberActions(me, networkId, m)'));
  ck('批量:两端都接了 按机器 / 按类型 / 全选结果 / 清空', model.includes("['none', 'host', 'runtime', 'groups']") && (editor.match(/testID="grants-select-visible"/g) ?? []).length === 2 && (editor.match(/testID="grants-clear"/g) ?? []).length === 2);
  ck('批量:组复选框走 toggleAgents,三态走 selectionState', pickerState.includes('toggleAgents(s, list, role)') && model.includes('state: selectionState(sel, agents)') && (editor.match(/p\.toggleGroup\(sec\.agents\)/g) ?? []).length === 2);
  ck('批量:两端都写明「一次性,以后新建的不会自动加入」', (editor.match(/users\.oneTimeNote/g) ?? []).length === 2);
  ck('批量:节点带上 hostname / runtime(分组依据)', editor.includes('hostname: n.hostname ?? null, runtime: n.runtime ?? null') && panel.includes('hostname: n.hostname ?? null, runtime: n.runtime ?? null'));
  ck('分组:保存只在 Hub 支持时带 group_grants', model.includes('...(d.groups ? { group_grants: groupGrantsPayload(d.groups.after, d.nextRole) } : {})') && editor.includes('...(groupsSupported ? { groups: { before: groupsBefore, after: groupSel } } : {})'));
  ck('分组:旧 Hub(404)→ agentGroups=null → 整块不显示', panel.includes('{showWhenUsed(agentGroups) ? (') && read('./user-admin-api.ts').includes('e.status === 404') && editor.includes('pickerTabs(groups.length > 0)'));
  ck('分组:编辑复用同一套选择器(桌面 + 手机)', (panel.match(/<DesktopAgentPicker p=\{g\.picker\}/g) ?? []).length === 1 && (panel.match(/<PhoneAgentPicker p=\{g\.picker\}/g) ?? []).length === 1);
  ck('分组:接口 GET/POST/PATCH/PUT members/DELETE', ['fetchAgentGroups', 'createAgentGroup', 'renameAgentGroup', 'saveAgentGroupMembers', 'deleteAgentGroup'].every(f => panel.includes(f)));
  const adminApi = read('./user-admin-api.ts');
  ck('G3 API:PUT /members/:uid {role}、DELETE /members/:uid', /members\/\$\{net\(userId\)\}`, \{ method: 'PUT', body: \{ role \} \}/.test(adminApi) && /members\/\$\{net\(userId\)\}`, \{ method: 'DELETE' \}/.test(adminApi));
  const phonePages = read('./SettingsPhonePages.tsx');
  ck('手机:成员是设置三级页 userMember', phonePages.includes("const detail = ctx.detail === 'userMember' || ctx.detail === 'userGroup' ? ctx.detail : null;") && phonePages.includes('renderMembers={() => ctx.renderUsers(detail)}') && settings.includes("openDetail('userMember')"));
  const app = read('../App.tsx');
  ck('登录页有注册入口并调 /api/auth/register', app.includes('registerHubAccount(') && app.includes('login-mode-toggle'));
}

console.log(`\n${p}/${n} passed`);
if (p !== n) process.exit(1);
