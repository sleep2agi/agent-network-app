/**
 * #6120 / #6129 — 组织架构「产品线 / 多级子团队 × 岗位职能」矩阵纯模型（零网络请求、零 react-native 依赖、O(N+D) 内存索引 < 5ms）。
 *
 * 100% 复用父页已加载的真实 `AgentOrgData`、`PlacedAgent[]` 与 `statusByAlias`，
 * 在线口径与 `buildStatusByAlias` / `liveAgentsFromPlaced` 完全一致，绝不虚构假岗位或假数据。
 *
 * #6129 多级展开与逐层下钻规则：
 * - 全局大图（overview）：展示一级根部门并在每个含子团队的根部门下默认展开其直接子团队行（支持 `collapsedIds` 折叠/展开），
 *   0 人空子团队同样清晰可见；若父部门同时有子团队与直属 Agent，追加本级「直属」汇总行保证总数精确严丝合缝；
 * - 逐层下钻（drilldown）：选中任意含子团队的部门（支持二级/三级及以上，如 `TMAI → 知识库军团样板间 → 一纵/二纵`），
 *   展示其「直接子团队 × 岗位职能」矩阵与完整面包屑；
 * - 叶子聚焦（leaf）：选中叶子团队、本级「直属」行或「未归属」，展开其真实 Agent 职能分栏卡片。
 */
import { childrenOf, type Department } from './org-model';
import { orgTree, type AgentOrgData, type PlacedAgent } from './agent-org-model';
import { DEPT_HUES, isAgentLive, liveAgentsFromPlaced } from './org-showcase-model';

export const UNASSIGNED_LINE_ID = '__unassigned__';
export const DIRECT_ROW_PREFIX = '__direct__:';
const UNASSIGNED_HUE = '#7a828e';

export type OrgRoleKey = 'pm' | 'eng' | 'client' | 'qa' | 'ops' | 'sec' | 'design' | 'general';

export const ORG_ROLE_ORDER: readonly OrgRoleKey[] = [
  'pm',
  'eng',
  'client',
  'qa',
  'ops',
  'sec',
  'design',
  'general',
];

export const ORG_ROLE_I18N: Record<OrgRoleKey, string> = {
  pm: 'agentOrg.matrix.role.pm',
  eng: 'agentOrg.matrix.role.eng',
  client: 'agentOrg.matrix.role.client',
  qa: 'agentOrg.matrix.role.qa',
  ops: 'agentOrg.matrix.role.ops',
  sec: 'agentOrg.matrix.role.sec',
  design: 'agentOrg.matrix.role.design',
  general: 'agentOrg.matrix.role.general',
};

export interface OrgMatrixAgentMeta {
  tags?: readonly string[] | null;
  description?: string | null;
}

export interface OrgMatrixAgent {
  agent: PlacedAgent;
  online: boolean;
  status: string;
  role: OrgRoleKey;
  deptId: string | null;
  deptName: string | null;
  productLineId: string;
}

export interface OrgMatrixCell {
  productLineId: string;
  role: OrgRoleKey;
  agents: OrgMatrixAgent[];
  total: number;
  online: number;
  avatars: string[];
  more: number;
}

export interface OrgRoleColumn {
  key: OrgRoleKey;
  labelKey: string;
  count: number;
  online: number;
}

export interface OrgMatrixCrumb {
  id: string | null;
  name: string;
}

export interface OrgProductLine {
  id: string;
  name: string;
  hue: string;
  isUnassigned: boolean;
  /** 缩进深度：0 = 顶层/当前焦点直接行，1 = 全局大图中展开显示的子团队/直属行。 */
  depth: number;
  /** 所属父部门 ID（顶层根部门与未归属为 null）。 */
  parentId: string | null;
  /** 是否为「父部门既有子团队又有直属 Agent」时拆出的本级直属汇总行。 */
  isDirectRow: boolean;
  /** 是否拥有直接子部门（可展开/折叠或继续下钻）。 */
  hasChildren: boolean;
  /** 直接子部门数量。 */
  directChildCount: number;
  departmentIds: string[];
  childDepartments: Department[];
  total: number;
  online: number;
  cells: Record<OrgRoleKey, OrgMatrixCell>;
}

export interface OrgMatrixModel {
  totalAgents: number;
  onlineAgents: number;
  /** 兼容视图聚焦字段：全局态为顶层产品线（含未归属），单选中态为 [activeProductLine]。 */
  productLines: OrgProductLine[];
  /** 顶层根产品线（含未归属），用于顶部快速筛选胶囊与全局配色索引。 */
  allRows: OrgProductLine[];
  /** 当前矩阵表格实际渲染的行序列（全局大图含展开的直接子团队与直属行；下钻态含当前部门的直接子团队与直属行）。 */
  displayRows: OrgProductLine[];
  visibleRoles: OrgRoleColumn[];
  activeProductLine: OrgProductLine | null;
  /** 当前视图模式：全局大图 / 含子团队部门下钻矩阵 / 叶子团队 Agent 卡片聚焦。 */
  viewMode: 'overview' | 'drilldown' | 'leaf';
  /** 当前所在层级的完整面包屑（`id: null` 代表「全部组织」）。 */
  breadcrumbs: OrgMatrixCrumb[];
}

export function directRowIdFor(deptId: string): string {
  return `${DIRECT_ROW_PREFIX}${deptId}`;
}

export function parseDirectRowParentId(rowId: string | null | undefined): string | null {
  if (!rowId || !rowId.startsWith(DIRECT_ROW_PREFIX)) return null;
  const parentId = rowId.slice(DIRECT_ROW_PREFIX.length);
  return parentId || null;
}

/** 确定性岗位关键词规则：具体专业职能优先于泛化研发，避免「密钥安全研发」「客户端测试」被宽词吞并。 */
const ROLE_RULES: readonly [OrgRoleKey, RegExp][] = [
  ['sec', /安全|密钥|secret|security|vault|auth|合规|风控|审计/i],
  ['client', /客户端|前端|ui\/?ux|ios|android|flutter|react\s*native|\brn\b|桌面|desktop|鸿蒙|harmony|app端|web端|小程序|frontend/i],
  ['qa', /测试|\bqa\b|质检|验收|回归|巡检|\be2e\b|质量/i],
  ['ops', /运维|基建|infra|devops|\bsre\b|发布|发版|ci\/?cd|部署|监控|服务器|daemon|集群|打包|签名/i],
  ['design', /设计|内容|营销|运营|文档|文案|宣传|视觉|品牌|视频|媒体|design|content|marketing|growth/i],
  ['pm', /统筹|产品|\bpm\b|需求|协调|调度|总监|负责人|主管|管家|架构师|总控|product|coord/i],
  ['eng', /研发|工程|后端|服务端|服务|核心|引擎|模型|算法|数据|\bhub\b|runtime|backend|server|\bdev\b|\beng\b|coder?/i],
];

function matchRoleKeyword(text: string): OrgRoleKey | null {
  const cleaned = text.trim();
  if (!cleaned) return null;
  for (const [role, re] of ROLE_RULES) {
    if (re.test(cleaned)) return role;
  }
  return null;
}

/**
 * 100% 基于真实数据的确定性岗位职能归类：
 * ① 节点真实 `tags` / `description` → ② 所属真实职能子部门（自叶向根，不含顶层产品线名）
 * → ③ 节点真实名称关键词 → ④ 顶层部门名（纯职能根部门兜底）→ ⑤ `general`（综合）。
 */
export function classifyAgentRole(input: {
  alias: string;
  deptTrailNames: readonly string[];
  meta?: OrgMatrixAgentMeta | null;
}): OrgRoleKey {
  const tagsText = Array.isArray(input.meta?.tags)
    ? input.meta!.tags.filter(t => typeof t === 'string' && t.trim()).join(' ')
    : '';
  const descText = typeof input.meta?.description === 'string' ? input.meta.description : '';
  const metaHit = matchRoleKeyword(`${tagsText} ${descText}`);
  if (metaHit) return metaHit;

  // 子部门优先（leaf → parent，跳过 index 0 产品线根名）
  for (let i = input.deptTrailNames.length - 1; i >= 1; i--) {
    const subHit = matchRoleKeyword(input.deptTrailNames[i]);
    if (subHit) return subHit;
  }

  const aliasHit = matchRoleKeyword(input.alias);
  if (aliasHit) return aliasHit;

  // 若根部门本身是职能部门（如「安全部」「测试组」），作最后兜底
  if (input.deptTrailNames.length > 0) {
    const rootHit = matchRoleKeyword(input.deptTrailNames[0]);
    if (rootHit) return rootHit;
  }

  return 'general';
}

function emptyCells(productLineId: string): Record<OrgRoleKey, OrgMatrixCell> {
  const cells = {} as Record<OrgRoleKey, OrgMatrixCell>;
  for (const role of ORG_ROLE_ORDER) {
    cells[role] = {
      productLineId,
      role,
      agents: [],
      total: 0,
      online: 0,
      avatars: [],
      more: 0,
    };
  }
  return cells;
}

export function buildOrgMatrix(input: {
  data: AgentOrgData;
  placed: readonly PlacedAgent[];
  statusByAlias?: ReadonlyMap<string, string> | null;
  metaByNodeId?: ReadonlyMap<string, OrgMatrixAgentMeta> | null;
  selectedProductLineId?: string | null;
  /** 全局大图中被折叠的根部门 ID 集合；未传或空集合时，所有含子团队的根部门默认展开其直接子团队行。 */
  collapsedIds?: ReadonlySet<string> | null;
  unassignedLabel?: string;
  directLabel?: string;
  allOrgLabel?: string;
  cellAvatars?: number;
}): OrgMatrixModel {
  const { data, placed, statusByAlias, metaByNodeId, selectedProductLineId, collapsedIds } = input;
  const cellAvatars = input.cellAvatars ?? 3;
  const unassignedLabel = input.unassignedLabel ?? '未归属';
  const directLabel = input.directLabel ?? '直属';
  const allOrgLabel = input.allOrgLabel ?? '全部组织';

  const tree = orgTree(data);
  const roots = childrenOf(tree, null);

  // 1. O(D) 部门树一次性预索引：直属子部门列表、根产品线 ID、配色、路径链、子树部门 ID。
  const deptById = new Map<string, Department>(data.departments.map(d => [d.id, d]));
  const directChildrenById = new Map<string, Department[]>();
  const rootOfDept = new Map<string, string>();
  const rootHueById = new Map<string, string>();
  const trailIdsOfDept = new Map<string, string[]>();
  const trailNamesOfDept = new Map<string, string[]>();
  const subtreeIdsByDept = new Map<string, string[]>();
  const descendantsByDept = new Map<string, Department[]>();

  for (let i = 0; i < roots.length; i++) {
    rootHueById.set(roots[i].id, DEPT_HUES[i % DEPT_HUES.length]);
  }

  for (const d of data.departments) {
    directChildrenById.set(d.id, childrenOf(tree, d.id));
  }

  const walkDept = (
    dept: Department,
    rootId: string,
    parentTrailIds: readonly string[],
    parentTrailNames: readonly string[],
    visiting: Set<string>,
  ): { ids: string[]; descendants: Department[] } => {
    if (visiting.has(dept.id)) return { ids: [], descendants: [] };
    visiting.add(dept.id);
    const idsTrail = [...parentTrailIds, dept.id];
    const namesTrail = [...parentTrailNames, dept.name];
    rootOfDept.set(dept.id, rootId);
    trailIdsOfDept.set(dept.id, idsTrail);
    trailNamesOfDept.set(dept.id, namesTrail);

    const subIds: string[] = [dept.id];
    const desc: Department[] = [];
    const kids = directChildrenById.get(dept.id) ?? [];
    for (const child of kids) {
      desc.push(child);
      const childSub = walkDept(child, rootId, idsTrail, namesTrail, visiting);
      for (const cid of childSub.ids) subIds.push(cid);
      for (const cd of childSub.descendants) desc.push(cd);
    }
    subtreeIdsByDept.set(dept.id, subIds);
    descendantsByDept.set(dept.id, desc);
    return { ids: subIds, descendants: desc };
  };

  for (const r of roots) {
    walkDept(r, r.id, [], [], new Set<string>());
  }

  // 2. O(N) 一次性归一化所有真实 Agent（与 LiveOrgMap / LiveOrgMapNative 共用 liveAgentsFromPlaced 口径）。
  const liveFlags = statusByAlias != null
    ? liveAgentsFromPlaced(placed, statusByAlias)
    : placed.map(a => ({ alias: a.alias, departmentId: a.departmentId, online: isAgentLive(a, undefined) }));

  const directAgentsByDept = new Map<string, OrgMatrixAgent[]>();
  const unassignedAgents: OrgMatrixAgent[] = [];

  for (let i = 0; i < placed.length; i++) {
    const agent = placed[i];
    const online = liveFlags[i]?.online ?? false;
    const status = statusByAlias?.get(agent.alias) ?? (online ? 'active' : 'offline');
    const deptId = agent.departmentId && rootOfDept.has(agent.departmentId) ? agent.departmentId : null;
    const productLineId = deptId ? rootOfDept.get(deptId)! : UNASSIGNED_LINE_ID;
    const trailNames = deptId ? (trailNamesOfDept.get(deptId) ?? []) : [];
    const inlineMeta = agent as PlacedAgent & OrgMatrixAgentMeta;
    const meta = metaByNodeId?.get(agent.nodeId)
      ?? (inlineMeta.tags || inlineMeta.description
        ? { tags: inlineMeta.tags, description: inlineMeta.description }
        : null);
    const role = classifyAgentRole({ alias: agent.alias, deptTrailNames: trailNames, meta });
    const entry: OrgMatrixAgent = {
      agent,
      online,
      status,
      role,
      deptId,
      deptName: deptId ? (deptById.get(deptId)?.name ?? null) : null,
      productLineId,
    };
    if (deptId) {
      let bucket = directAgentsByDept.get(deptId);
      if (!bucket) {
        bucket = [];
        directAgentsByDept.set(deptId, bucket);
      }
      bucket.push(entry);
    } else {
      unassignedAgents.push(entry);
    }
  }

  // 同一矩阵的根行和子行共享中文排序规则，避免每次比较都重新解析语言。
  const compareAlias = typeof Intl !== 'undefined' && typeof Intl.Collator === 'function'
    ? new Intl.Collator('zh').compare
    : (a: string, b: string) => a.localeCompare(b, 'zh');
  const compareAgents = (a: OrgMatrixAgent, b: OrgMatrixAgent) =>
    Number(b.online) - Number(a.online) || compareAlias(a.agent.alias, b.agent.alias);

  // 3. 仅为当前展示的行构建单元格和头像叠。
  const populateRow = (
    meta: {
      id: string;
      name: string;
      hue: string;
      isUnassigned: boolean;
      depth: number;
      parentId: string | null;
      isDirectRow: boolean;
      hasChildren: boolean;
      directChildCount: number;
      departmentIds: string[];
      childDepartments: Department[];
    },
    agents: readonly OrgMatrixAgent[],
  ): OrgProductLine => {
    const cells = emptyCells(meta.id);
    let total = 0;
    let online = 0;
    for (const entry of agents) {
      const cell = cells[entry.role];
      cell.agents.push(entry);
      cell.total += 1;
      total += 1;
      if (entry.online) {
        cell.online += 1;
        online += 1;
      }
    }
    for (const role of ORG_ROLE_ORDER) {
      const cell = cells[role];
      if (!cell.agents.length) continue;
      cell.agents.sort(compareAgents);
      // 头像与名单按同一顺序展示，直接截取已排序的前几位。
      cell.avatars = cell.agents.slice(0, cellAvatars).map(entry => entry.agent.alias);
      cell.more = Math.max(0, cell.total - cellAvatars);
    }
    return { ...meta, total, online, cells };
  };

  const collectSubtreeAgents = (deptId: string): OrgMatrixAgent[] => {
    const ids = subtreeIdsByDept.get(deptId) ?? [deptId];
    const out: OrgMatrixAgent[] = [];
    for (const id of ids) {
      const bucket = directAgentsByDept.get(id);
      if (!bucket) continue;
      for (const item of bucket) out.push(item);
    }
    return out;
  };

  const buildDeptRow = (deptId: string, depth: number, parentId: string | null): OrgProductLine => {
    const dept = deptById.get(deptId)!;
    const rootId = rootOfDept.get(deptId) ?? deptId;
    const kids = directChildrenById.get(deptId) ?? [];
    return populateRow(
      {
        id: dept.id,
        name: dept.name,
        hue: rootHueById.get(rootId) ?? DEPT_HUES[0],
        isUnassigned: false,
        depth,
        parentId,
        isDirectRow: false,
        hasChildren: kids.length > 0,
        directChildCount: kids.length,
        departmentIds: subtreeIdsByDept.get(deptId) ?? [deptId],
        childDepartments: descendantsByDept.get(deptId) ?? [],
      },
      collectSubtreeAgents(deptId),
    );
  };

  const buildDirectRow = (parentDeptId: string, depth: number): OrgProductLine | null => {
    const directAgents = directAgentsByDept.get(parentDeptId);
    if (!directAgents || directAgents.length === 0) return null;
    const parent = deptById.get(parentDeptId);
    if (!parent) return null;
    const rootId = rootOfDept.get(parentDeptId) ?? parentDeptId;
    return populateRow(
      {
        id: directRowIdFor(parentDeptId),
        name: directLabel,
        hue: rootHueById.get(rootId) ?? DEPT_HUES[0],
        isUnassigned: false,
        depth,
        parentId: parentDeptId,
        isDirectRow: true,
        hasChildren: false,
        directChildCount: 0,
        departmentIds: [parentDeptId],
        childDepartments: [],
      },
      directAgents,
    );
  };

  const unassignedRow: OrgProductLine | null = unassignedAgents.length > 0
    ? populateRow(
      {
        id: UNASSIGNED_LINE_ID,
        name: unassignedLabel,
        hue: UNASSIGNED_HUE,
        isUnassigned: true,
        depth: 0,
        parentId: null,
        isDirectRow: false,
        hasChildren: false,
        directChildCount: 0,
        departmentIds: [],
        childDepartments: [],
      },
      unassignedAgents,
    )
    : null;

  // 顶层产品线行（含未归属），保持 allRows 语义不变
  const rootRowMap = new Map<string, OrgProductLine>();
  const allRows: OrgProductLine[] = roots.map(r => {
    const row = buildDeptRow(r.id, 0, null);
    rootRowMap.set(r.id, row);
    return row;
  });
  if (unassignedRow) {
    allRows.push(unassignedRow);
    rootRowMap.set(UNASSIGNED_LINE_ID, unassignedRow);
  }

  const buildBreadcrumbs = (deptId: string, extra?: OrgMatrixCrumb): OrgMatrixCrumb[] => {
    const ids = trailIdsOfDept.get(deptId) ?? [deptId];
    const crumbs: OrgMatrixCrumb[] = [{ id: null, name: allOrgLabel }];
    for (const id of ids) {
      const d = deptById.get(id);
      if (d) crumbs.push({ id: d.id, name: d.name });
    }
    if (extra) crumbs.push(extra);
    return crumbs;
  };

  // 4. 解析当前聚焦目标（支持任意深度部门、本级直属行与未归属；无效 ID 安全回退全局大图）。
  let activeProductLine: OrgProductLine | null = null;
  let viewMode: 'overview' | 'drilldown' | 'leaf' = 'overview';
  let displayRows: OrgProductLine[] = [];
  let breadcrumbs: OrgMatrixCrumb[] = [{ id: null, name: allOrgLabel }];

  const directParentId = parseDirectRowParentId(selectedProductLineId);

  if (selectedProductLineId === UNASSIGNED_LINE_ID && unassignedRow) {
    activeProductLine = unassignedRow;
    viewMode = 'leaf';
    displayRows = [unassignedRow];
    breadcrumbs = [{ id: null, name: allOrgLabel }, { id: UNASSIGNED_LINE_ID, name: unassignedRow.name }];
  } else if (directParentId && rootOfDept.has(directParentId)) {
    const directRow = buildDirectRow(directParentId, 0);
    if (directRow) {
      activeProductLine = directRow;
      viewMode = 'leaf';
      displayRows = [directRow];
      breadcrumbs = buildBreadcrumbs(directParentId, { id: directRow.id, name: directLabel });
    }
  } else if (selectedProductLineId && rootOfDept.has(selectedProductLineId)) {
    activeProductLine = rootRowMap.get(selectedProductLineId) ?? buildDeptRow(selectedProductLineId, 0, null);
    breadcrumbs = buildBreadcrumbs(selectedProductLineId);
    const kids = directChildrenById.get(selectedProductLineId) ?? [];
    if (kids.length > 0) {
      viewMode = 'drilldown';
      displayRows = kids.map(child => buildDeptRow(child.id, 0, selectedProductLineId));
      const directRow = buildDirectRow(selectedProductLineId, 0);
      if (directRow) displayRows.push(directRow);
    } else {
      viewMode = 'leaf';
      displayRows = [activeProductLine];
    }
  }

  if (!activeProductLine) {
    viewMode = 'overview';
    breadcrumbs = [{ id: null, name: allOrgLabel }];
    displayRows = [];
    for (const rootRow of allRows) {
      displayRows.push(rootRow);
      if (rootRow.isUnassigned || !rootRow.hasChildren) continue;
      if (collapsedIds?.has(rootRow.id)) continue;
      const kids = directChildrenById.get(rootRow.id) ?? [];
      for (const child of kids) {
        displayRows.push(buildDeptRow(child.id, 1, rootRow.id));
      }
      const directRow = buildDirectRow(rootRow.id, 1);
      if (directRow) displayRows.push(directRow);
    }
  }

  const productLines = activeProductLine ? [activeProductLine] : allRows;

  // 空列自动隐藏：只保留当前视图范围（全部大图或当前聚焦部门）内人数 > 0 的真实职能列。
  const visibleRoles: OrgRoleColumn[] = [];
  for (const role of ORG_ROLE_ORDER) {
    let count = 0;
    let online = 0;
    for (const row of productLines) {
      count += row.cells[role].total;
      online += row.cells[role].online;
    }
    if (count > 0) {
      visibleRoles.push({ key: role, labelKey: ORG_ROLE_I18N[role], count, online });
    }
  }

  const totalAgents = productLines.reduce((sum, r) => sum + r.total, 0);
  const onlineAgents = productLines.reduce((sum, r) => sum + r.online, 0);

  return {
    totalAgents,
    onlineAgents,
    productLines,
    allRows,
    displayRows,
    visibleRoles,
    activeProductLine,
    viewMode,
    breadcrumbs,
  };
}
