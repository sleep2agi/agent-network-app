/**
 * #6120 — 组织架构「产品线 × 岗位职能」矩阵纯模型（零网络请求、零 react-native 依赖、首帧 < 50ms）。
 *
 * 100% 复用父页已加载的真实 `AgentOrgData`、`PlacedAgent[]` 与 `statusByAlias`，
 * 在线口径与 `buildStatusByAlias` / `liveAgentsFromPlaced` 完全一致，绝不虚构假岗位或假数据。
 */
import { childrenOf, type Department } from './org-model';
import { orgTree, type AgentOrgData, type PlacedAgent } from './agent-org-model';
import { DEPT_HUES, isAgentLive, liveAgentsFromPlaced, pickAvatars } from './org-showcase-model';

export const UNASSIGNED_LINE_ID = '__unassigned__';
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

export interface OrgProductLine {
  id: string;
  name: string;
  hue: string;
  isUnassigned: boolean;
  departmentIds: string[];
  childDepartments: Department[];
  total: number;
  online: number;
  cells: Record<OrgRoleKey, OrgMatrixCell>;
}

export interface OrgMatrixModel {
  totalAgents: number;
  onlineAgents: number;
  productLines: OrgProductLine[];
  allRows: OrgProductLine[];
  visibleRoles: OrgRoleColumn[];
  activeProductLine: OrgProductLine | null;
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

function sortMatrixAgents(agents: OrgMatrixAgent[]): OrgMatrixAgent[] {
  return agents.sort((a, b) =>
    Number(b.online) - Number(a.online) || a.agent.alias.localeCompare(b.agent.alias, 'zh'));
}

export function buildOrgMatrix(input: {
  data: AgentOrgData;
  placed: readonly PlacedAgent[];
  statusByAlias?: ReadonlyMap<string, string> | null;
  metaByNodeId?: ReadonlyMap<string, OrgMatrixAgentMeta> | null;
  selectedProductLineId?: string | null;
  unassignedLabel?: string;
  cellAvatars?: number;
}): OrgMatrixModel {
  const { data, placed, statusByAlias, metaByNodeId, selectedProductLineId } = input;
  const cellAvatars = input.cellAvatars ?? 3;
  const tree = orgTree(data);
  const roots = childrenOf(tree, null);

  // 为每个部门一次性预计算：所属根产品线 ID + 从根到叶的部门名称链（O(D)）。
  const deptById = new Map<string, Department>(data.departments.map(d => [d.id, d]));
  const rootOfDept = new Map<string, string>();
  const trailNamesOfDept = new Map<string, string[]>();
  const childrenByRoot = new Map<string, Department[]>();
  const deptIdsByRoot = new Map<string, string[]>();

  for (const r of roots) {
    childrenByRoot.set(r.id, []);
    deptIdsByRoot.set(r.id, [r.id]);
  }

  for (const d of data.departments) {
    const names: string[] = [];
    let cur: Department | undefined = d;
    let rootId = d.id;
    const seen = new Set<string>();
    while (cur && !seen.has(cur.id)) {
      seen.add(cur.id);
      names.unshift(cur.name);
      rootId = cur.id;
      cur = cur.parent_id ? deptById.get(cur.parent_id) : undefined;
    }
    if (deptIdsByRoot.has(rootId)) {
      rootOfDept.set(d.id, rootId);
      trailNamesOfDept.set(d.id, names);
      if (d.id !== rootId) {
        deptIdsByRoot.get(rootId)!.push(d.id);
        childrenByRoot.get(rootId)!.push(d);
      }
    }
  }

  // 与 LiveOrgMap / LiveOrgMapNative 共用 liveAgentsFromPlaced（传入实时表时 100% 同口径）。
  const liveFlags = statusByAlias != null
    ? liveAgentsFromPlaced(placed, statusByAlias)
    : placed.map(a => ({ alias: a.alias, departmentId: a.departmentId, online: isAgentLive(a, undefined) }));

  const rowMap = new Map<string, OrgProductLine>();
  const allRows: OrgProductLine[] = roots.map((r, i) => {
    const row: OrgProductLine = {
      id: r.id,
      name: r.name,
      hue: DEPT_HUES[i % DEPT_HUES.length],
      isUnassigned: false,
      departmentIds: deptIdsByRoot.get(r.id) ?? [r.id],
      childDepartments: childrenByRoot.get(r.id) ?? [],
      total: 0,
      online: 0,
      cells: emptyCells(r.id),
    };
    rowMap.set(r.id, row);
    return row;
  });

  let unassignedRow: OrgProductLine | null = null;
  const ensureUnassigned = (): OrgProductLine => {
    if (!unassignedRow) {
      unassignedRow = {
        id: UNASSIGNED_LINE_ID,
        name: input.unassignedLabel ?? '未归属',
        hue: UNASSIGNED_HUE,
        isUnassigned: true,
        departmentIds: [],
        childDepartments: [],
        total: 0,
        online: 0,
        cells: emptyCells(UNASSIGNED_LINE_ID),
      };
    }
    return unassignedRow;
  };

  for (let i = 0; i < placed.length; i++) {
    const agent = placed[i];
    const online = liveFlags[i]?.online ?? false;
    const status = statusByAlias?.get(agent.alias) ?? (online ? 'active' : 'offline');
    const deptId = agent.departmentId && rootOfDept.has(agent.departmentId) ? agent.departmentId : null;
    const productLineId = deptId ? rootOfDept.get(deptId)! : UNASSIGNED_LINE_ID;
    const row = deptId ? rowMap.get(productLineId)! : ensureUnassigned();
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
    const cell = row.cells[role];
    cell.agents.push(entry);
    cell.total += 1;
    if (online) cell.online += 1;
    row.total += 1;
    if (online) row.online += 1;
  }

  if (unassignedRow) {
    allRows.push(unassignedRow);
    rowMap.set(UNASSIGNED_LINE_ID, unassignedRow);
  }

  for (const row of allRows) {
    for (const role of ORG_ROLE_ORDER) {
      const cell = row.cells[role];
      if (!cell.agents.length) continue;
      sortMatrixAgents(cell.agents);
      const picked = pickAvatars(cell.agents.map(x => x.agent), cellAvatars, statusByAlias);
      cell.avatars = picked.aliases;
      cell.more = picked.more;
    }
  }

  const activeProductLine = selectedProductLineId ? (rowMap.get(selectedProductLineId) ?? null) : null;
  const productLines = activeProductLine ? [activeProductLine] : allRows;

  // 空列自动隐藏：只保留当前视图范围（全部大图或单产品线）内人数 > 0 的真实职能列。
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
    visibleRoles,
    activeProductLine,
  };
}
