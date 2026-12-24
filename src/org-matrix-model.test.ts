// #6120 — 组织架构「产品线 × 岗位职能」矩阵纯模型单测 + 视图接线守卫 — run: bun src/org-matrix-model.test.ts
// @ts-expect-error app tsconfig 不带 node 类型; 运行时由 bun 提供。
import { readFileSync } from 'node:fs';
import { placeAgents, type AgentOrgData } from './agent-org-model';
import { buildStatusByAlias, DEPT_HUES, liveAgentsFromPlaced } from './org-showcase-model';
import {
  buildOrgMatrix,
  classifyAgentRole,
  directRowIdFor,
  ORG_ROLE_ORDER,
  UNASSIGNED_LINE_ID,
  type OrgMatrixAgentMeta,
} from './org-matrix-model';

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

const orgData: AgentOrgData = {
  directory: true,
  departmentsApi: true,
  agentDepartmentSupported: true,
  departments: [
    { id: 'd_anet', name: 'ANet', parent_id: null },
    { id: 'd_anet_client', name: '客户端团队', parent_id: 'd_anet' },
    { id: 'd_anet_sec', name: '安全与密钥组', parent_id: 'd_anet' },
    { id: 'd_tmai', name: 'TMAI', parent_id: null },
    { id: 'd_tmai_ops', name: 'TM基建', parent_id: 'd_tmai' },
    { id: 'd_tmai_qa', name: '质量测试组', parent_id: 'd_tmai' },
  ],
  owners: [
    {
      userId: 'u_admin',
      username: 'admin',
      displayName: '管理员',
      departmentId: 'd_anet',
      agents: [
        { nodeId: 'n_1', alias: '通信鸽', departmentId: 'd_anet', lifecycleState: 'active' },
        { nodeId: 'n_2', alias: '通信鸽3号', departmentId: 'd_anet_client', lifecycleState: 'active' },
        { nodeId: 'n_3', alias: '通信鸽4号', departmentId: 'd_anet_sec', lifecycleState: 'active' },
        { nodeId: 'n_4', alias: '通信鸽2号', departmentId: 'd_anet', lifecycleState: 'active' },
        { nodeId: 'n_5', alias: '基建甲', departmentId: 'd_tmai_ops', lifecycleState: 'active' },
        { nodeId: 'n_6', alias: '验收官', departmentId: 'd_tmai_qa', lifecycleState: 'active' },
        { nodeId: 'n_7', alias: '品牌设计师', departmentId: 'd_tmai', lifecycleState: 'active' },
      ],
    },
  ],
  unowned: [
    { nodeId: 'n_8', alias: '临时助手', departmentId: null, lifecycleState: 'stopped' },
  ],
};

const placed = placeAgents(orgData, []);
const statusMap = buildStatusByAlias([
  { alias: '通信鸽', status: 'working' },
  { alias: '通信鸽', status: 'offline' }, // 排在后面的旧 offline 行不得覆盖 working
  { alias: '通信鸽3号', status: 'idle' },
  { alias: '通信鸽4号', status: 'working' },
  { alias: '基建甲', status: 'running' },
  { alias: '临时助手', status: 'offline' },
]);

const metaByNodeId = new Map<string, OrgMatrixAgentMeta>([
  ['n_1', { tags: ['产品统筹'], description: '负责全局需求协调与排期' }],
  ['n_4', { description: '后端核心引擎与 Hub 服务端研发' }],
]);

// 1. 确定性岗位职能归类优先级：tags/description > 真实职能子部门 > 节点名称关键词 > 综合
{
  ck('优先级①：节点真实 tags/description 优先于子部门与名称',
    classifyAgentRole({ alias: '普通节点', deptTrailNames: ['ANet', 'TM基建'], meta: { tags: ['安全合规'] } }) === 'sec'
    && classifyAgentRole({ alias: '通信鸽', deptTrailNames: ['ANet'], meta: { description: '负责产品规划与统筹' } }) === 'pm');

  ck('优先级②：所属真实职能子部门（客户端/测试/安全/基建）优先于节点名称',
    classifyAgentRole({ alias: '通信鸽3号', deptTrailNames: ['ANet', '客户端团队'] }) === 'client'
    && classifyAgentRole({ alias: '通信鸽4号', deptTrailNames: ['ANet', '安全与密钥组'] }) === 'sec'
    && classifyAgentRole({ alias: '某节点', deptTrailNames: ['TMAI', 'TM基建'] }) === 'ops'
    && classifyAgentRole({ alias: '某节点', deptTrailNames: ['TMAI', '质量测试组'] }) === 'qa');

  ck('优先级③：无 tags/职能子部门时按节点真实名称关键词归类',
    classifyAgentRole({ alias: '产品经理', deptTrailNames: ['TMAI'] }) === 'pm'
    && classifyAgentRole({ alias: '后端研发', deptTrailNames: ['TMAI'] }) === 'eng'
    && classifyAgentRole({ alias: 'iOS客户端', deptTrailNames: ['TMAI'] }) === 'client'
    && classifyAgentRole({ alias: 'QA测试员', deptTrailNames: ['TMAI'] }) === 'qa'
    && classifyAgentRole({ alias: '运维发布官', deptTrailNames: ['TMAI'] }) === 'ops'
    && classifyAgentRole({ alias: '安全审计员', deptTrailNames: ['TMAI'] }) === 'sec'
    && classifyAgentRole({ alias: '视觉设计师', deptTrailNames: ['TMAI'] }) === 'design');

  ck('优先级④：未命中关键词统一归入综合（general），绝不编造假岗位',
    classifyAgentRole({ alias: '临时助手', deptTrailNames: [] }) === 'general'
    && classifyAgentRole({ alias: '小海豚', deptTrailNames: ['TMAI'] }) === 'general');
}

// 2. 全局大图矩阵构造：产品线抽取、子部门上卷、空列自动隐藏、未归属兜底、在线口径与 liveAgentsFromPlaced 一致
{
  const matrix = buildOrgMatrix({
    data: orgData,
    placed,
    statusByAlias: statusMap,
    metaByNodeId,
  });
  const liveExpected = liveAgentsFromPlaced(placed, statusMap).filter(a => a.online).length;

  ck('产品线按真实根部门顺序抽取并附带未归属行，色系复用 DEPT_HUES',
    matrix.allRows.length === 3
    && matrix.allRows[0].id === 'd_anet' && matrix.allRows[0].hue === DEPT_HUES[0]
    && matrix.allRows[1].id === 'd_tmai' && matrix.allRows[1].hue === DEPT_HUES[1]
    && matrix.allRows[2].id === UNASSIGNED_LINE_ID && matrix.allRows[2].isUnassigned === true
    && matrix.activeProductLine === null);

  ck('总人数与在线计数严格对齐 buildStatusByAlias / liveAgentsFromPlaced 口径',
    matrix.totalAgents === placed.length
    && matrix.onlineAgents === liveExpected
    && matrix.allRows[0].total === 4 && matrix.allRows[0].online === 3
    && matrix.allRows[1].total === 3 && matrix.allRows[1].online === 1
    && matrix.allRows[2].total === 1 && matrix.allRows[2].online === 0);

  ck('单元格准确聚合真实节点与子部门信息（含头像叠）',
    matrix.allRows[0].cells.client.total === 1
    && matrix.allRows[0].cells.client.online === 1
    && matrix.allRows[0].cells.client.agents[0].agent.alias === '通信鸽3号'
    && matrix.allRows[0].cells.client.agents[0].deptName === '客户端团队'
    && matrix.allRows[0].cells.client.avatars[0] === '通信鸽3号'
    && matrix.allRows[0].cells.sec.total === 1
    && matrix.allRows[0].cells.pm.total === 1
    && matrix.allRows[0].cells.eng.total === 1);

  ck('所有可见职能列按 ORG_ROLE_ORDER 排序且不含任何 0 人空列',
    matrix.visibleRoles.every(r => r.count > 0)
    && matrix.visibleRoles.map(r => r.key).every((k, idx, arr) =>
      idx === 0 || ORG_ROLE_ORDER.indexOf(arr[idx - 1]) < ORG_ROLE_ORDER.indexOf(k)));
}

{
  const team = ['周舟', '小雨', '安琪', '白云'].map((alias, i) => ({
    ...placed[0], nodeId: String(i), alias, departmentId: 'd_anet_client',
  }));
  const statusByAlias = new Map([['周舟', 'working'], ['白云', 'idle'], ['安琪', 'offline']]);
  const build = (cellAvatars: number) =>
    buildOrgMatrix({ data: orgData, placed: team, statusByAlias, cellAvatars }).allRows[0].cells.client;
  const cell = build(2);
  ck('名单先在线后离线，同状态按中文名排序，头像与名单前两人一致',
    cell.agents.map(x => x.agent.alias).join() === '白云,周舟,安琪,小雨'
    && cell.avatars.join() === '白云,周舟' && cell.more === 2);
  const none = build(0);
  const all = build(6);
  ck('隐藏头像或展示全部头像时，剩余人数与名单一致',
    none.avatars.length === 0 && none.more === 4
    && all.avatars.join() === '白云,周舟,安琪,小雨' && all.more === 0);
}

// 3. 单产品线聚焦：隐藏该产品线内为空的职能列；无效产品线 ID 自动回退全局大图
{
  const focused = buildOrgMatrix({
    data: orgData,
    placed,
    statusByAlias: statusMap,
    metaByNodeId,
    selectedProductLineId: 'd_tmai',
  });
  const focusedKeys = focused.visibleRoles.map(r => r.key);
  ck('单产品线聚焦仅展示该产品线且自动隐藏空列（TMAI 仅含 qa/ops/design，不含 client/sec/pm/eng/general）',
    focused.activeProductLine?.id === 'd_tmai'
    && focused.productLines.length === 1
    && focusedKeys.join(',') === 'qa,ops,design'
    && focused.totalAgents === 3
    && focused.onlineAgents === 1);

  const fallback = buildOrgMatrix({
    data: orgData,
    placed,
    statusByAlias: statusMap,
    selectedProductLineId: 'd_deleted_id',
  });
  ck('已删除/不存在的产品线 ID 自动安全回退全局大图',
    fallback.activeProductLine === null && fallback.productLines.length === 3);

  // 无未归属节点时不生成未归属行
  const noUnassigned = buildOrgMatrix({
    data: orgData,
    placed: placed.filter(a => a.departmentId !== null),
    statusByAlias: statusMap,
  });
  ck('无未归属 Agent 时不渲染空未归属行',
    noUnassigned.allRows.every(r => !r.isUnassigned) && noUnassigned.allRows.length === 2);
}

// 3b. #6129 多级子团队默认展开、折叠/展开、0 人空子团队保留、直属行不漏算与三级下钻面包屑
{
  const multiData: AgentOrgData = {
    directory: true,
    departmentsApi: true,
    agentDepartmentSupported: true,
    departments: [
      { id: 'd_tmai', name: 'TMAI', parent_id: null, sort: 0 },
      { id: 'd_tmwork', name: 'TMWork', parent_id: 'd_tmai', sort: 0 },
      { id: 'd_law', name: 'TM法律合同', parent_id: 'd_tmai', sort: 1 }, // 0 人空团队
      { id: 'd_kb', name: '知识库军团样板间', parent_id: 'd_tmai', sort: 2 },
      { id: 'd_kb_1', name: '一纵·摄取治理组', parent_id: 'd_kb', sort: 0 },
      { id: 'd_kb_2', name: '二纵·知识引擎组', parent_id: 'd_kb', sort: 1 },
      { id: 'd_kb_3', name: '三纵·质量评测组', parent_id: 'd_kb', sort: 2 },
      { id: 'd_kb_4', name: '四纵·产品交付组', parent_id: 'd_kb', sort: 3 },
      { id: 'd_other', name: '其他', parent_id: null, sort: 1 },
      { id: 'd_a', name: 'A 站', parent_id: 'd_other', sort: 0 },
      { id: 'd_wenxing', name: '闻星团队', parent_id: 'd_other', sort: 1 },
    ],
    owners: [
      {
        userId: 'u_admin',
        username: 'admin',
        displayName: '管理员',
        departmentId: 'd_tmai',
        agents: [
          { nodeId: 'm_dir_1', alias: 'TMAI统筹', departmentId: 'd_tmai', lifecycleState: 'active' },
          { nodeId: 'm_dir_2', alias: 'TMAI研发', departmentId: 'd_tmai', lifecycleState: 'active' },
          { nodeId: 'm_w_1', alias: 'TMWork客户端', departmentId: 'd_tmwork', lifecycleState: 'active' },
          { nodeId: 'm_kb_1', alias: '摄取引擎', departmentId: 'd_kb_1', lifecycleState: 'active' },
          { nodeId: 'm_kb_2', alias: '知识核心', departmentId: 'd_kb_2', lifecycleState: 'active' },
          { nodeId: 'm_kb_3', alias: '评测QA', departmentId: 'd_kb_3', lifecycleState: 'active' },
          { nodeId: 'm_kb_4', alias: '产品经理', departmentId: 'd_kb_4', lifecycleState: 'active' },
          { nodeId: 'm_a_1', alias: 'A站运维', departmentId: 'd_a', lifecycleState: 'active' },
          { nodeId: 'm_wx_1', alias: '闻星设计', departmentId: 'd_wenxing', lifecycleState: 'active' },
        ],
      },
    ],
    unowned: [],
  };
  const multiPlaced = placeAgents(multiData, []);
  const multiStatus = buildStatusByAlias([
    { alias: 'TMAI统筹', status: 'working' },
    { alias: '摄取引擎', status: 'idle' },
  ]);

  const overview = buildOrgMatrix({ data: multiData, placed: multiPlaced, statusByAlias: multiStatus });
  const tmaiRoot = overview.allRows.find(r => r.id === 'd_tmai')!;
  const tmaiSubRows = overview.displayRows.filter(r => r.parentId === 'd_tmai');
  const tmaiSubSum = tmaiSubRows.reduce((s, r) => s + r.total, 0);
  ck('#6129 全局大图默认展开一级根部门直接子团队行（含 0 人空团队 TM法律合同 与 本级直属行），且子行之和严格等于父总数',
    overview.viewMode === 'overview'
    && tmaiSubRows.map(r => r.id).join(',') === `d_tmwork,d_law,d_kb,${directRowIdFor('d_tmai')}`
    && tmaiSubRows.find(r => r.id === 'd_law')?.total === 0
    && tmaiSubRows.find(r => r.id === 'd_kb')?.total === 4
    && tmaiSubRows.find(r => r.id === directRowIdFor('d_tmai'))?.total === 2
    && tmaiSubSum === tmaiRoot.total
    && overview.displayRows.some(r => r.id === 'd_a' && r.parentId === 'd_other')
    && overview.displayRows.some(r => r.id === 'd_wenxing' && r.parentId === 'd_other'));

  const collapsed = buildOrgMatrix({
    data: multiData,
    placed: multiPlaced,
    statusByAlias: multiStatus,
    collapsedIds: new Set(['d_tmai']),
  });
  ck('#6129 折叠 TMAI 后仅隐藏 TMAI 子行，不影响其他根部门展开行',
    !collapsed.displayRows.some(r => r.parentId === 'd_tmai')
    && collapsed.displayRows.some(r => r.id === 'd_tmai')
    && collapsed.displayRows.some(r => r.parentId === 'd_other'));

  const lvl1 = buildOrgMatrix({ data: multiData, placed: multiPlaced, statusByAlias: multiStatus, selectedProductLineId: 'd_tmai' });
  ck('#6129 二级下钻 TMAI：进入 drilldown 矩阵，展示全部子团队（含 0 人空团队）+ 直属行及完整面包屑',
    lvl1.viewMode === 'drilldown'
    && lvl1.breadcrumbs.map(c => c.name).join(' / ') === '全部组织 / TMAI'
    && lvl1.displayRows.map(r => r.id).join(',') === `d_tmwork,d_law,d_kb,${directRowIdFor('d_tmai')}`
    && lvl1.totalAgents === 7);

  const lvl2 = buildOrgMatrix({ data: multiData, placed: multiPlaced, statusByAlias: multiStatus, selectedProductLineId: 'd_kb' });
  ck('#6129 三级下钻 TMAI → 知识库军团样板间：展开一纵/二纵/三纵/四纵子团队矩阵且无多余空直属行',
    lvl2.viewMode === 'drilldown'
    && lvl2.breadcrumbs.map(c => c.name).join(' / ') === '全部组织 / TMAI / 知识库军团样板间'
    && lvl2.displayRows.map(r => r.id).join(',') === 'd_kb_1,d_kb_2,d_kb_3,d_kb_4'
    && lvl2.totalAgents === 4);

  const lvl3 = buildOrgMatrix({ data: multiData, placed: multiPlaced, statusByAlias: multiStatus, selectedProductLineId: 'd_kb_1' });
  ck('#6129 叶子聚焦 一纵·摄取治理组：进入 leaf 视图并给出 4 级面包屑',
    lvl3.viewMode === 'leaf'
    && lvl3.breadcrumbs.map(c => c.name).join(' / ') === '全部组织 / TMAI / 知识库军团样板间 / 一纵·摄取治理组'
    && lvl3.totalAgents === 1);

  const directLeaf = buildOrgMatrix({
    data: multiData,
    placed: multiPlaced,
    statusByAlias: multiStatus,
    selectedProductLineId: directRowIdFor('d_tmai'),
  });
  ck('#6129 直属行聚焦：仅展示 TMAI 本级 2 个直属 Agent，面包屑为 全部组织 / TMAI / 直属',
    directLeaf.viewMode === 'leaf'
    && directLeaf.breadcrumbs.map(c => c.name).join(' / ') === '全部组织 / TMAI / 直属'
    && directLeaf.totalAgents === 2);
}

// 4. 性能守卫：500 个真实形态节点构建多级展开矩阵 < 10ms（纯内存 O(N+D) 计算零网络请求）
{
  const bigDepts = Array.from({ length: 10 }, (_, i) => ({ id: `root_${i}`, name: `产品线${i}`, parent_id: null as string | null }))
    .concat(Array.from({ length: 20 }, (_, i) => ({
      id: `sub_${i}`,
      name: i % 2 === 0 ? '客户端组' : '测试组',
      parent_id: `root_${i % 10}`,
    })));
  const bigAgents = Array.from({ length: 500 }, (_, i) => ({
    nodeId: `n_${i}`,
    alias: `节点${i}`,
    departmentId: i % 15 === 0 ? null : `sub_${i % 20}`,
    lifecycleState: 'active',
  }));
  const bigData: AgentOrgData = {
    directory: true,
    departmentsApi: true,
    agentDepartmentSupported: true,
    departments: bigDepts,
    owners: [{ userId: 'u1', username: 'u1', displayName: 'U1', departmentId: null, agents: bigAgents }],
    unowned: [],
  };
  const bigPlaced = placeAgents(bigData, []);
  // 预热一次 JIT 后测量纯内存计算耗时。
  //
  // 2026-12-12 去抖动：原来只测一次且要求 < 10ms。同一 commit 在 CI 上实测过 19.86ms，
  // 一小时内三次把发版卡住（0.2.695 一次、0.2.696 两条腿各一次）——测的是 runner 负载，不是算法。
  // 保留原本意图（防二次方增长：500 节点若 O(N²) 会是数量级差异），改成 **5 次取中位数、阈值 25ms**：
  // 正常实现仍在 1~3ms 量级，而二次方退化会轻松越过 25ms。
  buildOrgMatrix({ data: bigData, placed: bigPlaced, statusByAlias: new Map() });
  const samples: number[] = [];
  let res = buildOrgMatrix({ data: bigData, placed: bigPlaced, statusByAlias: new Map() });
  for (let i = 0; i < 5; i++) {
    const t0 = performance.now();
    res = buildOrgMatrix({ data: bigData, placed: bigPlaced, statusByAlias: new Map() });
    samples.push(performance.now() - t0);
  }
  samples.sort((a, b) => a - b);
  const median = samples[Math.floor(samples.length / 2)];
  ck(`500 节点多级矩阵计算中位耗时 < 25ms（实测 ${median.toFixed(2)}ms，5 次 ${samples.map((n) => n.toFixed(1)).join('/')}）`,
    res.totalAgents === 500 && res.displayRows.length > 10 && median < 25);
}

// 5. 视图与接线契约守卫（零额外网络请求、零 WebGL/Three.js、不破坏 LiveOrgMap / LiveOrgMapNative）
{
  const matrixModelSrc = readFileSync(new URL('./org-matrix-model.ts', import.meta.url), 'utf8');
  const matrixViewSrc = readFileSync(new URL('./OrgMatrixView.tsx', import.meta.url), 'utf8');
  const orgScreenSrc = readFileSync(new URL('./AgentOrgScreen.tsx', import.meta.url), 'utf8');
  const i18nSrc = readFileSync(new URL('./i18n-agent-org.ts', import.meta.url), 'utf8');

  const stripComments = (src: string) => src.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');
  const matrixModelCode = stripComments(matrixModelSrc);
  const matrixViewCode = stripComments(matrixViewSrc);

  ck('org-matrix-model.ts 零 react-native 依赖、零网络请求，复用 DEPT_HUES 与 liveAgentsFromPlaced',
    !/from\s+['"]react-native['"]/.test(matrixModelCode)
    && !matrixModelCode.includes('fetch(')
    && matrixModelCode.includes('DEPT_HUES')
    && matrixModelCode.includes('liveAgentsFromPlaced'));

  ck('OrgMatrixView.tsx 零 WebGL/Three.js，支持多级展开/折叠、下钻面包屑与可见性受控实时流',
    !matrixViewCode.includes('appFetch')
    && !matrixViewCode.includes('three')
    && !matrixViewCode.includes('WebGL')
    && matrixViewCode.includes('fetchOrgLiveFlow')
    && matrixViewCode.includes('testID="org-matrix-view"')
    && matrixViewCode.includes('testID="org-matrix-grid"')
    && matrixViewCode.includes('testID="org-matrix-focus"')
    && matrixViewCode.includes('testID="org-matrix-drill-grid"')
    && matrixViewCode.includes('testID="org-matrix-breadcrumbs"')
    && matrixViewCode.includes('org-matrix-toggle-')
    && matrixViewCode.includes('AliasAvatar')
    && matrixViewCode.includes('onThemeChange')
    && i18nSrc.includes("'agentOrg.matrix.directRow':")
    && i18nSrc.includes("'agentOrg.matrix.allOrg':"));

  ck('AgentOrgScreen.tsx 桌面端默认矩阵视图并提供矩阵/星图切换，保留 LiveOrgMap 与 LiveOrgMapNative',
    orgScreenSrc.includes("useState<'matrix' | 'star'>('matrix')")
    && orgScreenSrc.includes("'org-chart-mode-matrix'")
    && orgScreenSrc.includes("'org-chart-mode-star'")
    && orgScreenSrc.includes('<OrgMatrixView')
    && orgScreenSrc.includes('<LiveOrgMap ')
    && orgScreenSrc.includes('<LiveOrgMapNative ')
    && i18nSrc.includes("'agentOrg.matrix.modeMatrix':")
    && i18nSrc.includes("'agentOrg.matrix.modeStar':"));
}

console.log(`\norg-matrix-model: ${pass}/${total} passed`);
if (pass !== total) process.exit(1);
