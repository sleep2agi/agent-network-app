// Agent 组织架构页的纯数据:部门树来自 Hub departments,Agent 挂在负责人(人)所在的部门上。
// Hub 支持显式给 Agent 设部门(department_id)时优先于负责人部门;未设置才按负责人推断。
// 调整写入 Hub,内存里的 moves 只用于乐观更新与失败回滚。不 import react-native。
import type { Department, OrgData } from './org-model';
import { subtreeIds } from './org-model';

/** departmentId: Hub 显式设置的部门;undefined = 没设置,沿用负责人部门(旧形状)。
 *
 *  #2596 —— `updatedAt` / `lifecycleState` 来自 Hub `.162` 的
 *  `/api/requirements/people/directory`（`updated_at` / `lifecycle_state`）。
 *  两个都是可选的：老 Hub 没有这两格 ⇒ undefined ⇒ **行为必须与以前完全一致**
 *  （不过滤、不去重），否则一次客户端升级会把老 Hub 上的 Agent 全藏起来。
 */
export type OrgAgent = {
  nodeId: string;
  alias: string;
  networkId?: string | null;
  departmentId?: string | null;
  createdAt?: string | null;
  updatedAt?: string | null;
  lastSeenAt?: string | null;
  lifecycleState?: string | null;
  sessionCount?: number | null;
};

/** #2965 —— 同 (network_id, alias) 下被折叠的历史 / 0 会话注册行摘要（只读展示，绝不删除服务端数据）。 */
export type PriorAgentRegistration = {
  nodeId: string;
  networkId?: string | null;
  createdAt?: string | null;
  updatedAt?: string | null;
  lastSeenAt?: string | null;
  lifecycleState?: string | null;
  sessionCount?: number | null;
};
export type OrgOwner = {
  userId: string;
  username: string;
  displayName: string;
  /** 通讯录里的部门;不在部门树里时界面按未归属算。 */
  departmentId: string | null;
  agents: OrgAgent[];
};
export type AgentOrgData = {
  departments: Department[];
  owners: OrgOwner[];
  unowned: OrgAgent[];
  /** GET /api/requirements/people/directory 有响应。 */
  directory: boolean;
  /** GET /api/networks/:id/departments 有响应。false 时部门是从通讯录摊平的。 */
  departmentsApi: boolean;
  /**
   * Hub 支持「显式给 Agent 设部门」(nodes.department_id)。
   *
   * #1976(admin 2026-10-21:「Agent 组织架构和人类组织架构是两个独立的」):
   * true ⇒ Agent 放哪个部门**只由显式设置**决定,没有显式归属就是「未归属」,
   * **不再**从「负责人在哪个部门」推断 —— 人类的部门树不该决定 Agent 的位置。
   * false ⇒ 老 Hub 没有显式归属这回事,保留旧的推断口径(此时树本身也是从通讯录摊平的)。
   */
  agentDepartmentSupported: boolean;
};

export type DemoMove = { nodeId: string; departmentId: string | null };

export type PlacedAgent = {
  nodeId: string;
  alias: string;
  networkId?: string | null;
  ownerUserId: string | null;
  ownerName: string | null;
  sourceDepartmentId: string | null;
  departmentId: string | null;
  demo: boolean;
  /** Hub 的 `created_at`（原样，ISO / SQLite 串）；老 Hub 为 null。 */
  createdAt?: string | null;
  /** Hub 的 `updated_at`（原样，ISO 串）；老 Hub 为 null。 */
  updatedAt?: string | null;
  /** Hub 的 `last_seen_at`（原样，ISO 串）；老 Hub 为 null。 */
  lastSeenAt?: string | null;
  /** Hub 的 `lifecycle_state`（`active` / `stopped` / …）；老 Hub 为 undefined。 */
  lifecycleState?: string | null;
  /** Hub 投影的活跃会话数（0 表示从未上线/无活跃会话）；老 Hub 为 null/undefined。 */
  sessionCount?: number | null;
  /**
   * #2596 —— 与这一行**同 alias**、但被合并掉的其它 nodeId（按活跃度降序）。
   *
   * 为什么不是直接丢掉：同 alias 多节点在 Hub 里是**真实数据**（重装/换机后旧 node 行还在），
   * 静默隐藏会让人以为“我的节点不见了”。保留 id 才能让界面说“另有 N 个同名节点”。
   */
  duplicateNodeIds?: string[];
  /** #2965 —— 同 (network_id, alias) 下被折叠的历史注册明细（供 UI 展开查看 node_id / 创建时间 / 会话状态）。 */
  priorRegistrations?: PriorAgentRegistration[];
};

/** #2596 —— 同 alias 去重 + 近 N 天过滤的开关。两者都只在 Hub 给出 `updatedAt` 时生效。 */
export type PlaceOptions = {
  /** 只显示最近 N 天活跃过的 Agent；0 / undefined = 不过滤。默认 7。 */
  recentDays?: number;
  /** 现在的时间（测试注入用）。 */
  now?: number;
};

const DAY_MS = 86_400_000;
/** 超过这么多天没动的 Agent 算「久未上线」:组织页照常显示,但变灰、排在后面、不算运行中。 */
export const STALE_DAYS = 7;

/** admin 2026-11-16「没有在线的那些 agent 也在架构里显示一下,要不然空着挺难看」:
 *  久未上线 → 返回多少天没上线;否则(含不知道多久)null。 */
export function staleDays(agent: Pick<OrgAgent, 'updatedAt'>, now: number = Date.now()): number | null {
  const ms = agentUpdatedMs(agent);
  if (ms === null) return null;
  const days = Math.floor((now - ms) / DAY_MS);
  return days > STALE_DAYS ? days : null;
}

/** 解析 SQLite（"2026-10-26 14:01:21"）或 ISO 时间串为毫秒；解析不了返回 null。 */
export function agentTimeMs(raw: string | null | undefined): number | null {
  const trimmed = (raw ?? '').trim();
  if (!trimmed) return null;
  const sqliteish = /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/.test(trimmed) ? trimmed.replace(' ', 'T') + 'Z' : trimmed;
  const ms = Date.parse(sqliteish);
  return Number.isFinite(ms) ? ms : null;
}

/** `updated_at` 可能是 "2026-10-26 14:01:21"（SQLite）或 ISO；解析不了返回 null。 */
export function agentUpdatedMs(agent: Pick<OrgAgent, 'updatedAt' | 'lastSeenAt'>): number | null {
  const lastSeen = agentTimeMs(agent.lastSeenAt);
  const updated = agentTimeMs(agent.updatedAt);
  if (lastSeen !== null && updated !== null) return Math.max(lastSeen, updated);
  return lastSeen ?? updated;
}

/**
 * #2596 / #2965 —— 同 (network_id, alias) 多行按“谁是主活节点”排序：
 *   1. 有活跃会话（sessionCount > 0）绝对优先于 0 会话历史注册；
 *   2. 有 `lastSeenAt` / `updatedAt` 且更新 ⇒ 更靠前；
 *   3. `lifecycle_state === 'active'` 优先；
 *   4. 同为 0 会话/未上线时，`createdAt` 更新者优先；
 *   5. 仍相同 ⇒ nodeId 字典序（稳定，避免每次渲染抖动）。
 */
export function compareAgentLiveness(a: OrgAgent, b: OrgAgent): number {
  const aHasSess = typeof a.sessionCount === 'number' && a.sessionCount > 0 ? 1 : 0;
  const bHasSess = typeof b.sessionCount === 'number' && b.sessionCount > 0 ? 1 : 0;
  if (aHasSess !== bHasSess) return bHasSess - aHasSess;
  if (aHasSess && bHasSess && (a.sessionCount ?? 0) !== (b.sessionCount ?? 0)) {
    return (b.sessionCount ?? 0) - (a.sessionCount ?? 0);
  }
  const am = agentUpdatedMs(a);
  const bm = agentUpdatedMs(b);
  if (am !== null && bm !== null && am !== bm) return bm - am;
  if (am !== null && bm === null) return -1;
  if (am === null && bm !== null) return 1;
  const aActive = (a.lifecycleState ?? '') === 'active' ? 1 : 0;
  const bActive = (b.lifecycleState ?? '') === 'active' ? 1 : 0;
  if (aActive !== bActive) return bActive - aActive;
  const ac = agentTimeMs(a.createdAt);
  const bc = agentTimeMs(b.createdAt);
  if (ac !== null && bc !== null && ac !== bc) return bc - ac;
  if (ac !== null && bc === null) return -1;
  if (ac === null && bc !== null) return 1;
  return a.nodeId.localeCompare(b.nodeId);
}

export function ownerLabel(owner: Pick<OrgOwner, 'displayName' | 'username'>): string {
  const display = owner.displayName.trim();
  return display || owner.username;
}

const known = (data: AgentOrgData, id: string | null): id is string => !!id && data.departments.some(d => d.id === id);

function sourceDepartment(data: AgentOrgData, departmentId: string | null): string | null {
  return known(data, departmentId) ? departmentId : null;
}

/** 负责人名下的 Agent 优先于「没有负责人」名单;同一节点只留第一次。
 *  部门优先级:Hub 显式 department_id > 负责人部门 > 未归属;moves 是内存里的乐观覆盖。
 *
 *  #2596 —— 同一个 alias 可能对应多个 nodeId（重装/换机后旧 node 行还在 Hub 里）。
 *  以前这些行会**全部**显示成同名 Agent，看起来像“重复数据”。现在：
 *    · 同一 alias 只留**最活跃**的那一行（`compareAgentLiveness`）；
 *    · 被合并的 nodeId 不丢，挂在 `duplicateNodeIds` 上；
 *    · 只有 Hub 给出 `updatedAt` 时才启用「近 N 天过滤」——老 Hub 一律照旧全显示。
 */
export function placeAgents(data: AgentOrgData, moves: readonly DemoMove[], options: PlaceOptions = {}): PlacedAgent[] {
  const byNode = new Map<string, PlacedAgent>();
  const add = (agent: OrgAgent, owner: OrgOwner | null) => {
    const nodeId = agent.nodeId.trim();
    if (!nodeId || byNode.has(nodeId)) return;
    const explicit = agent.departmentId !== undefined ? sourceDepartment(data, agent.departmentId) : null;
    // #1976 —— 两种口径:
    //   * Hub 支持显式归属:只认显式的;没有显式归属 ⇒ 未归属。**不从负责人部门推断。**
    //   * 老 Hub(不支持):没有显式归属这回事 ⇒ 退回「按负责人部门推断」的老口径。
    const source = agent.departmentId !== undefined
      ? explicit
      : (data.agentDepartmentSupported
        ? null
        : (owner ? sourceDepartment(data, owner.departmentId) : null));
    byNode.set(nodeId, {
      nodeId,
      alias: agent.alias.trim() || nodeId,
      networkId: agent.networkId ?? null,
      ownerUserId: owner?.userId ?? null,
      ownerName: owner ? ownerLabel(owner) : null,
      sourceDepartmentId: source,
      departmentId: source,
      demo: false,
      createdAt: agent.createdAt ?? null,
      updatedAt: agent.updatedAt ?? null,
      lastSeenAt: agent.lastSeenAt ?? null,
      lifecycleState: agent.lifecycleState ?? null,
      sessionCount: agent.sessionCount ?? null,
    });
  };
  for (const owner of data.owners) for (const agent of owner.agents) add(agent, owner);
  for (const agent of data.unowned) add(agent, null);
  for (const move of moves) {
    const row = byNode.get(move.nodeId);
    if (!row) continue;
    const next = sourceDepartment(data, move.departmentId);
    row.departmentId = next;
    row.demo = next !== row.sourceDepartmentId;
  }

  // #2596 / #2965 ① — 按 (network_id, alias) 折叠同名多 node 行（不同 network_id 严格隔离，绝不跨网误并）。
  // 仅当至少一条具备活跃度/注册元数据（updatedAt/lastSeenAt/createdAt/sessionCount/networkId）时折叠，
  // 保留老 Hub（无任何时间戳与注册元数据时）的向后兼容行为。
  const rows = [...byNode.values()];
  const byNetAlias = new Map<string, PlacedAgent[]>();
  for (const row of rows) {
    const netKey = (row.networkId ?? '').trim().toLocaleLowerCase();
    const key = `${netKey}\u0000${row.alias.toLocaleLowerCase()}`;
    const list = byNetAlias.get(key);
    if (list) list.push(row); else byNetAlias.set(key, [row]);
  }
  const kept: PlacedAgent[] = [];
  for (const list of byNetAlias.values()) {
    if (list.length === 1) { kept.push(list[0]); continue; }
    const hasRegistrationMeta = list.some(row =>
      agentUpdatedMs(row) !== null
      || agentTimeMs(row.createdAt) !== null
      || typeof row.sessionCount === 'number'
      || !!(row.networkId && row.networkId.trim()),
    );
    if (!hasRegistrationMeta) { kept.push(...list); continue; }
    const sorted = [...list].sort(compareAgentLiveness);
    const winner = sorted[0];
    const priorRows = sorted.slice(1);
    kept.push({
      ...winner,
      duplicateNodeIds: priorRows.map(row => row.nodeId),
      priorRegistrations: priorRows.map(row => ({
        nodeId: row.nodeId,
        networkId: row.networkId ?? null,
        createdAt: row.createdAt ?? null,
        updatedAt: row.updatedAt ?? null,
        lastSeenAt: row.lastSeenAt ?? null,
        lifecycleState: row.lifecycleState ?? null,
        sessionCount: row.sessionCount ?? null,
      })),
    });
  }

  // #2596 ② — 近 N 天过滤。没有 updatedAt 的行**一律保留**（向后兼容）：
  // “不知道多久没动”不能等同于“很久没动”。
  const recentDays = options.recentDays ?? 7;
  const now = options.now ?? Date.now();
  const cutoff = recentDays > 0 ? now - recentDays * DAY_MS : null;
  const visible = cutoff === null ? kept : kept.filter(row => {
    const ms = agentUpdatedMs(row);
    return ms === null || ms >= cutoff;
  });

  return visible.sort((a, b) => a.alias.localeCompare(b.alias, 'zh') || a.nodeId.localeCompare(b.nodeId));
}

export function agentsDirectlyIn(placed: readonly PlacedAgent[], dept: string | null): PlacedAgent[] {
  return placed.filter(a => a.departmentId === dept);
}

/** admin 2026-11-16「里面明明没有」：部门树只显示近 7 天动过的 Agent，但 Hub 删部门时
 *  数的是**所有**显式归属在该部门的节点（nodes.department_id）。于是树上是 0、删除却说
 *  「还有 6 个 Agent」。这里把**直接**挂在该部门、却因为太久没上线而没显示的那些找出来
 *  （按 node_id，同名旧行也算 —— Hub 是按行数的）。 */
export function hiddenAgentsDirectlyIn(data: AgentOrgData, placed: readonly PlacedAgent[], dept: string): { nodeId: string; alias: string }[] {
  const shown = new Set(placed.map(a => a.nodeId));
  const seen = new Set<string>();
  const out: { nodeId: string; alias: string }[] = [];
  const all = [...data.owners.flatMap(o => o.agents), ...data.unowned];
  for (const a of all) {
    const id = a.nodeId.trim();
    if (!id || seen.has(id) || a.departmentId !== dept || shown.has(id)) continue;
    seen.add(id);
    out.push({ nodeId: id, alias: a.alias.trim() || id });
  }
  return out.sort((x, y) => x.alias.localeCompare(y.alias, 'zh') || x.nodeId.localeCompare(y.nodeId));
}

/** 树上的数字:该部门含下级。未归属(null)只算直接挂在外面的。 */
export function agentCount(placed: readonly PlacedAgent[], data: Pick<AgentOrgData, 'departments'>, dept: string | null): number {
  if (dept === null) return placed.filter(a => a.departmentId === null).length;
  const ids = subtreeIds(orgTree(data), dept);
  return placed.filter(a => a.departmentId !== null && ids.has(a.departmentId)).length;
}

export function orgTree(data: Pick<AgentOrgData, 'departments'>): OrgData {
  const ids = new Set(data.departments.map(d => d.id));
  // A parent may be outside this user's visible directory. Keep that branch
  // reachable from the root without inventing a department for it.
  return { departments: data.departments.map(d => d.parent_id && (!ids.has(d.parent_id) || d.parent_id === d.id)
    ? { ...d, parent_id: null } : d), members: [] };
}

export const showUnassigned = (count: number) => count > 0;

/** #2965 —— 搜索匹配聚合后的 Agent：匹配 alias / ownerName / 主 nodeId / 任一折叠历史注册 nodeId。 */
export function matchesPlacedAgentQuery(agent: PlacedAgent, rawQuery: string): boolean {
  const needle = rawQuery.trim().toLocaleLowerCase();
  if (!needle) return true;
  if (`${agent.alias} ${agent.ownerName ?? ''} ${agent.nodeId}`.toLocaleLowerCase().includes(needle)) return true;
  return (agent.priorRegistrations ?? []).some(r => r.nodeId.toLocaleLowerCase().includes(needle));
}

function shortDate(raw: string | null | undefined): string | null {
  const ms = agentTimeMs(raw);
  if (ms === null) return null;
  const d = new Date(ms);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`;
}

/** #2965 —— 格式化单条折叠历史注册的可读摘要（创建时间 + 会话/上线状态），由调用方传入双语译文。 */
export function formatPriorRegistrationMeta(
  reg: PriorAgentRegistration,
  labels: {
    zeroSessions: string;
    sessionsCount: (count: number) => string;
    neverOnline: string;
    createdAt: (date: string) => string;
    lastSeen: (date: string) => string;
  },
): string {
  const parts: string[] = [];
  const created = shortDate(reg.createdAt);
  if (created) parts.push(labels.createdAt(created));
  const seen = shortDate(reg.lastSeenAt ?? reg.updatedAt);
  if (typeof reg.sessionCount === 'number') {
    parts.push(reg.sessionCount > 0 ? labels.sessionsCount(reg.sessionCount) : labels.zeroSessions);
  } else if (!seen) {
    parts.push(labels.zeroSessions);
  }
  if (seen) parts.push(labels.lastSeen(seen));
  else parts.push(labels.neverOnline);
  return parts.join(' · ');
}
