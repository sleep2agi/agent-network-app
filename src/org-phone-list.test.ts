// admin 2026-11-17「这个里面真的是有点太丑了……要有那种很舒适的感觉」—— 手机「组织」页每行的数据与布局约束。
import { readFileSync } from 'node:fs';
import { attentionAgents, needsAttention, phoneDeptFacts, phoneLevel, phoneRowAction, phoneSearch, PHONE_SEARCH_CAP } from './org-phone-list';
import { agentsDirectlyIn, orgTree, type AgentOrgData, type PlacedAgent } from './agent-org-model';
import { childrenOf } from './org-model';

let pass = 0;
const fails: string[] = [];
const ck = (name: string, ok: boolean) => { if (ok) pass += 1; else fails.push(name); };

const now = new Date().toISOString();
const old = new Date(Date.now() - 30 * 86400_000).toISOString();
const agent = (alias: string, dept: string | null, running: boolean): PlacedAgent => ({
  nodeId: `n_${alias}`, alias, ownerUserId: null, ownerName: null, sourceDepartmentId: dept, departmentId: dept, demo: false,
  updatedAt: running ? now : old, lifecycleState: running ? 'active' : 'stopped',
} as PlacedAgent);
const data = { departments: [
  { id: 'root', name: '研发', parent_id: null },
  { id: 'child', name: '前端', parent_id: 'root' },
] } as unknown as AgentOrgData;
const placed = [
  agent('zeta', 'root', false), agent('alpha', 'root', true), agent('beta', 'child', true),
  agent('gamma', 'child', false), agent('delta', null, false),
];

const root = phoneDeptFacts(placed, data, 'root');
ck('department counts include sub-departments', root.count === 4);
ck('running counts only active, recently seen agents', root.running === 2);
ck('avatar stack shows running agents first, at most 3', root.avatars.length === 3 && root.avatars[0] === 'alpha' && root.avatars[1] === 'beta');
const child = phoneDeptFacts(placed, data, 'child');
ck('child department counts only its own subtree', child.count === 2 && child.running === 1);
const none = phoneDeptFacts(placed, data, null);
ck('未归属 counts agents without a department', none.count === 1 && none.avatars[0] === 'delta');
ck('empty department has no avatars', phoneDeptFacts([], data, 'root').avatars.length === 0);

const screen = readFileSync(new URL('./AgentOrgScreen.tsx', import.meta.url), 'utf8');
ck('phone page has no outer card frame', screen.includes("p.phone ? styles.workspacePhone : styles.workspace") && screen.includes('workspacePhone: {}'));
ck('phone page drops the summary toolbar and the settings-style chart row', screen.includes("{data && !p.fill && !p.phone ? <View style={styles.toolbar}") && !screen.includes('agent-org-phone-nav'));
ck('phone shows the chart as a card carrying the totals', screen.includes('<PhoneChartCard data={data} placed={placed}') && screen.includes("t('agentOrg.phone.chartSub'"));
const list = screen.slice(screen.indexOf('function PhoneDepartmentList'), screen.indexOf('function IconAction'));
ck('phone department rows: avatar stack + name + count/running line, no folder icon', list.includes('<AvatarStack aliases={f.avatars} />') && list.includes("t('agentOrg.phone.deptSub'") && !list.includes('folder-outline'));
ck('long-press only on touch (mouse press selects text)', (screen.match(/onLongPress=\{pointerUi\(\) \? undefined : p\.onMenu \?/g) ?? []).length === 2);
ck('avatar stack has a fixed width so names line up', screen.includes('phoneStack: { width: PHONE_STACK_WIDTH,') && screen.includes('size={PHONE_AVATAR} fixedSize'));
ck('phone hides the jargon info line', screen.includes('{data && !p.fill && !p.phone ? <View testID="agent-org-info"'));

// admin 2026-11-17 第二张截图（手机架构图）「这个现在也是很难看」：手机上的架构图不再是桌面海报。
const showcase = readFileSync(new URL('./OrgShowcase.tsx', import.meta.url), 'utf8');
ck('phone chart: no brand row / headline / avatar cloud, only the numbers', /\{c \? \(here \? <Text numberOfLines=\{1\} style=\{styles\.phoneHereTitle\}>/.test(showcase));
ck('phone chart: full-width department cards, no root pill or connector lines', showcase.includes('testID="org-showcase-phone-list"') && /org-showcase-phone-list[\s\S]*?stem=\{false\}/.test(showcase));
ck('phone chart: no card frame around the chart, hero is a flat row', showcase.includes('c ? styles.chartPhone : styles.chartCard') && showcase.includes("heroCompact: { padding: 0, gap: spacing.sm, backgroundColor: 'transparent', borderWidth: 0 }"));
ck('phone chart: crumbs only after drilling in; no footer', showcase.includes('{c && !here ? null : <View style={styles.chartHead}>') && showcase.includes('{c ? null : <View style={styles.footerRow} testID="org-showcase-footer">'));
// admin 2026-11-21「这个理解成本很高」+「是不是这边可以直接下掉」：手机上不只是架构图，
// 列表视图也一样收掉——那三步表单和聊天页头像点开的「所属部门」编辑器是同一件事。
ck('phone hides the 调整结构 block in every view, not just chart', /!p\.fill && !p\.phone \? \(\r?\n\s*<DemoAdjust/.test(screen));

// admin 2026-11-17「你来做吧」—— 调研方案第一步：逐层进入 + 先搜索 + 需要关注。
{
  const top = phoneLevel(data, null);
  ck('first screen lists only top-level departments', top.length === 1 && top[0].dept.id === 'root' && top[0].hasChildren === true);
  ck('a level lists that department\'s children', phoneLevel(data, 'root').map(r => r.dept.id).join() === 'child');
  ck('row with children drills, leaf opens', phoneRowAction(true) === 'drill' && phoneRowAction(false) === 'open');
  ck('blocked / error / failed need attention; idle / working / offline do not', ['blocked', 'error', 'failed'].every(needsAttention) && !['idle', 'working', 'offline', '', null, undefined].some(x => needsAttention(x as any)));
  const statuses = new Map([['zeta', 'blocked'], ['alpha', 'working'], ['gamma', 'error']]);
  ck('attention list = blocked + error agents, by name', attentionAgents(placed, statuses).map(a => a.alias).join() === 'gamma,zeta');
  ck('empty search ⇒ no search mode', phoneSearch(data, placed, '   ') === null);
  const byDept = phoneSearch(data, placed, '前端')!;
  ck('search finds departments by name', byDept.departments.map(d => d.id).join() === 'child' && byDept.agents.length === 0);
  const byAgent = phoneSearch(data, placed, 'ALP')!;
  ck('search finds agents case-insensitively', byAgent.agents.map(a => a.alias).join() === 'alpha');
  const many = Array.from({ length: 50 }, (_, i) => agent(`x${i}`, 'root', false));
  ck('search results are capped', phoneSearch(data, many, 'x')!.agents.length === PHONE_SEARCH_CAP);
  ck('phone list renders search, attention and only the top level', screen.includes('testID="agent-org-search"') && screen.includes('testID="agent-org-attention"') && screen.includes('const rows = phoneLevel(p.data, null);'));
  ck('status for attention comes from the light status read, phone only', screen.includes('fetchScopedStatus(p.cfg)') && /if \(!p\.phone \|\| chartPollsStatus\) return;\s*let live = true;\s*fetchScopedStatus/.test(screen));
  // #5427：手机组织首页总览与部门行均传入 statusByAlias，与架构图统一在线口径。
  const liveMap = new Map([['alpha', 'working'], ['beta', 'offline'], ['gamma', 'idle']]);
  const liveRoot = phoneDeptFacts(placed, data, 'root', 3, liveMap);
  ck('#5427: phoneDeptFacts uses live statusByAlias when available (alpha working + gamma idle, beta offline excluded)', liveRoot.running === 2 && liveRoot.avatars.slice(0, 2).join() === 'alpha,gamma');
  ck('#5427: PhoneChartCard and PhoneDepartmentList pass statusByAlias into live counts', screen.includes('<PhoneChartCard data={data} placed={placed} statusByAlias={statusByAlias}') && screen.includes('phoneDeptFacts(p.placed, p.data, row.dept.id, PHONE_AVATAR_STACK, p.statusByAlias)'));
}

// #6128（admin 2026-12-12 手机截图反馈）：手机端进入多子团队部门（如 TMAI 14 个子团队 + 14 个直属 Agent）
// 不得在 OrgWorkspace 外层 ScrollView 里再嵌套带 maxHeight 的内层 ScrollView，且全部子团队（含 0 人空团队与新建团队）不截断。
{
  const subNames = [
    'TMWork', 'TM智能体空间', 'TMWork云+TMBot团队', 'TM门户', 'TM知识库', 'TM基建', 'TMAI网关团队',
    'OODA', 'TM安全团队', 'TM法律合同', 'TM云盘', 'TM数字化', '部署', '知识库军团样板间',
  ];
  const tmaiData = {
    departments: [
      { id: 'd_tmai', name: 'TMAI', parent_id: null, sort: 0 },
      ...subNames.map((name, idx) => ({ id: `d_sub_${idx}`, name, parent_id: 'd_tmai', sort: idx })),
    ],
  } as unknown as AgentOrgData;
  // TM法律合同（index 9）0 人、知识库军团样板间（index 13）新建 1 人，TMAI 直属 14 人
  const tmaiPlaced: PlacedAgent[] = [
    ...subNames.flatMap((name, idx) => (idx === 9 ? [] : [agent(`${name}-agent`, `d_sub_${idx}`, idx % 2 === 0)])),
    ...Array.from({ length: 14 }, (_, idx) => agent(`TMAI直属-${idx + 1}`, 'd_tmai', idx < 4)),
  ];
  const kids = childrenOf(orgTree(tmaiData), 'd_tmai');
  const direct = agentsDirectlyIn(tmaiPlaced, 'd_tmai');
  ck('#6128: TMAI 14 个子团队（含 0 人 TM法律合同与第 14 个知识库军团样板间）及 14 个直属 Agent 全量不截断',
    kids.length === 14
    && kids[9]?.name === 'TM法律合同'
    && kids[13]?.name === '知识库军团样板间'
    && direct.length === 14);

  const detailSrc = screen.slice(screen.indexOf('function DepartmentDetail'), screen.indexOf('function AgentLine'));
  const workspaceSrc = readFileSync(new URL('./OrgWorkspace.tsx', import.meta.url), 'utf8');
  ck('#6128: 手机端 DepartmentDetail 使用自然撑开的 View（无嵌套 ScrollView、无 maxHeight 截断）',
    detailSrc.includes('if (p.phone)')
    && detailSrc.includes('<View testID="agent-org-member-list" style={styles.memberListPhone}>')
    && !detailSrc.includes('win.height - 280')
    && screen.includes('memberListPhone: { paddingBottom: spacing.sm }'));
  ck('#6128: 桌面/设置非 phone 态保留内层 ScrollView 与 memberScroll 安全回顶',
    detailSrc.includes('<ScrollView ref={memberScroll} testID="agent-org-member-list" style={styles.memberList}')
    && detailSrc.includes('memberScroll.current?.scrollTo({ y: 0, animated: false })'));
  ck('#6128: OrgWorkspace 手机外层 ScrollView 支持切部门回顶（onScrollTop）',
    workspaceSrc.includes('ref={phoneScroll} testID="org-workspace-phone"')
    && workspaceSrc.includes('onScrollTop={scrollPhoneTop}'));
}

console.log(`org-phone-list: ${pass}/${pass + fails.length}`);
if (fails.length) { console.error('FAILED:', fails.join(' | ')); process.exit(1); }
