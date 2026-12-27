// 只读:部门树 + 需求通讯录(人、部门、名下 Agent)。没有写接口。
// 两个源都 404/405 才当「这个 Hub 没有组织架构」;一边没有就用另一边能给出的部分。
import { appFetch } from './app-fetch';
import type { HubConfig } from './api';
import type { AgentOrgData, OrgAgent, OrgOwner } from './agent-org-model';
import { fetchOrg, OrgRequestError } from './org-api';
import { notifyNodeDepartmentChanged } from './node-department-edit';
import type { Department, OrgData } from './org-model';
import { registerClearMemoryCacheHook } from './swr-cache';

// 手机经中转从国内读,通讯录一页可能要十几秒;12 s 太紧(admin 2026-11-16 手机上「组织架构没有读到」)。
const TIMEOUT_MS = 20_000;
export const DIRECTORY_PAGE_LIMIT = 200;
export const DIRECTORY_MAX_PAGES = 20;

export type DirectoryPerson = OrgOwner & { departmentName: string | null };
export type DirectoryPage = {
  people: DirectoryPerson[];
  unowned: OrgAgent[];
  hasMore: boolean;
  nextOffset: number | null;
  /** #1976 —— Hub 支持显式给 Agent 设部门。没有这一格 = 老 Hub(客户端保留旧的推断口径)。 */
  agentDepartmentSupported: boolean;
};

function agentOf(value: unknown, fallbackNetworkId?: string): OrgAgent | null {
  if (!value || typeof value !== 'object') return null;
  const row = value as Record<string, unknown>;
  if (typeof row.node_id !== 'string' || !row.node_id.trim()) return null;
  const alias = typeof row.alias === 'string' && row.alias.trim() ? row.alias : row.node_id;
  // 只在 Hub 显式给出 department_id 时带上;没有这个键 = 仍按负责人部门推断(旧 Hub 形状)。
  let departmentId: string | null | undefined;
  if (row.department_id === null) departmentId = null;
  else if (typeof row.department_id === 'string' && row.department_id.trim()) departmentId = row.department_id.trim();
  // #2596 / #2965 —— Hub 目录行带 updated_at / lifecycle_state / created_at / last_seen_at / session_count / network_id。
  // 老 Hub 没有这些格 ⇒ undefined ⇒ placeAgents 保持旧行为（不去重、不过滤）。
  const agent: OrgAgent = departmentId === undefined
    ? { nodeId: row.node_id, alias }
    : { nodeId: row.node_id, alias, departmentId };
  const rowNet = typeof row.network_id === 'string' && row.network_id.trim() ? row.network_id.trim() : undefined;
  const effectiveNet = rowNet ?? (fallbackNetworkId?.trim() || undefined);
  if (effectiveNet) agent.networkId = effectiveNet;
  if (typeof row.updated_at === 'string' && row.updated_at.trim()) agent.updatedAt = row.updated_at.trim();
  else if (row.updated_at === null) agent.updatedAt = null;
  if (typeof row.created_at === 'string' && row.created_at.trim()) agent.createdAt = row.created_at.trim();
  else if (row.created_at === null) agent.createdAt = null;
  if (typeof row.last_seen_at === 'string' && row.last_seen_at.trim()) agent.lastSeenAt = row.last_seen_at.trim();
  else if (row.last_seen_at === null) agent.lastSeenAt = null;
  if (typeof row.lifecycle_state === 'string' && row.lifecycle_state.trim()) agent.lifecycleState = row.lifecycle_state.trim();
  else if (row.lifecycle_state === null) agent.lifecycleState = null;
  const rawSessions = row.session_count ?? row.sessions_count ?? row.active_sessions;
  if (typeof rawSessions === 'number' && Number.isFinite(rawSessions) && rawSessions >= 0) {
    agent.sessionCount = Math.trunc(rawSessions);
  }
  return agent;
}

function agentsOf(value: unknown, fallbackNetworkId?: string): OrgAgent[] {
  if (!Array.isArray(value)) return [];
  const out: OrgAgent[] = [];
  const seen = new Set<string>();
  for (const item of value) {
    const agent = agentOf(item, fallbackNetworkId);
    if (!agent || seen.has(agent.nodeId)) continue;
    seen.add(agent.nodeId);
    out.push(agent);
  }
  return out;
}

function personOf(value: unknown, fallbackNetworkId?: string): DirectoryPerson | null {
  if (!value || typeof value !== 'object') return null;
  const row = value as Record<string, unknown>;
  if (typeof row.user_id !== 'string' || !row.user_id.trim()) return null;
  if (typeof row.username !== 'string' || !row.username.trim()) return null;
  let departmentId: string | null = null;
  let departmentName: string | null = null;
  if (row.department && typeof row.department === 'object') {
    const dept = row.department as Record<string, unknown>;
    if (typeof dept.id === 'string' && dept.id.trim() && typeof dept.name === 'string' && dept.name.trim()) {
      departmentId = dept.id;
      departmentName = dept.name;
    }
  }
  return {
    userId: row.user_id,
    username: row.username,
    displayName: typeof row.display_name === 'string' ? row.display_name : '',
    departmentId,
    departmentName,
    agents: agentsOf(row.agents, fallbackNetworkId),
  };
}

/** 缺字段、垃圾项丢掉,不把整页判死。 */
export function parseDirectoryPage(json: unknown, fallbackNetworkId?: string): DirectoryPage {
  if (!json || typeof json !== 'object') return { people: [], unowned: [], hasMore: false, nextOffset: null, agentDepartmentSupported: false };
  const row = json as Record<string, unknown>;
  const people = Array.isArray(row.people) ? row.people.flatMap(item => { const person = personOf(item, fallbackNetworkId); return person ? [person] : []; }) : [];
  return {
    people,
    unowned: agentsOf(row.agents_without_owner, fallbackNetworkId),
    hasMore: row.has_more === true,
    nextOffset: typeof row.next_offset === 'number' && Number.isFinite(row.next_offset) ? row.next_offset : null,
    agentDepartmentSupported: row.agent_department_supported === true,
  };
}

async function getJson(cfg: HubConfig, path: string): Promise<{ status: number; body: unknown }> {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), TIMEOUT_MS);
  try {
    const res = await appFetch(`${cfg.serverUrl}${path}`, {
      method: 'GET',
      headers: { Authorization: `Bearer ${cfg.token}`, Accept: 'application/json' },
      signal: ctrl.signal,
    });
    const text = await res.text();
    if (!text || !res.ok) return { status: res.status, body: null };
    try { return { status: res.status, body: JSON.parse(text) as unknown }; }
    catch {
      throw new Error('directory response was not json');
    }
  } finally {
    clearTimeout(timer);
  }
}

type DirectoryRead = { missing: true } | { missing: false; owners: OrgOwner[]; unowned: OrgAgent[]; deptNames: Map<string, string>; agentDepartmentSupported: boolean };

async function readDirectory(cfg: HubConfig, networkId: string, active?: () => boolean): Promise<DirectoryRead> {
  const owners = new Map<string, OrgOwner>();
  const deptNames = new Map<string, string>();
  let unowned: OrgAgent[] = [];
  let offset = 0;
  // #1976 —— 能力位只看第一页(顶层字段,每页都一样)。
  let agentDepartmentSupported = false;
  for (let page = 0; page < DIRECTORY_MAX_PAGES; page++) {
    const path = `/api/requirements/people/directory?network_id=${encodeURIComponent(networkId)}&limit=${DIRECTORY_PAGE_LIMIT}&offset=${offset}`;
    // 只补读失败的那一页，保留之前已读取的页。
    const res = await retryRead(async () => {
      const result = await getJson(cfg, path);
      if (result.status >= 500) throw new Error(`directory HTTP ${result.status}`);
      return result;
    }, active);
    if ((res.status === 404 || res.status === 405) && offset === 0) return { missing: true };
    if (res.status === 404 || res.status === 405) throw new Error(`directory HTTP ${res.status}`);
    if (res.status < 200 || res.status >= 300) throw new Error(`directory HTTP ${res.status}`);
    if (res.body && typeof res.body === 'object' && (res.body as { ok?: unknown }).ok === false) throw new Error('directory not ok');
    const parsed = parseDirectoryPage(res.body, networkId);
    if (offset === 0) { unowned = parsed.unowned; agentDepartmentSupported = parsed.agentDepartmentSupported; }
    for (const person of parsed.people) {
      if (person.departmentId && person.departmentName && !deptNames.has(person.departmentId)) deptNames.set(person.departmentId, person.departmentName);
      if (owners.has(person.userId)) continue;
      owners.set(person.userId, { userId: person.userId, username: person.username, displayName: person.displayName, departmentId: person.departmentId, agents: person.agents });
    }
    if (!parsed.hasMore || parsed.nextOffset === null || parsed.nextOffset <= offset) break;
    offset = parsed.nextOffset;
  }
  return { missing: false, owners: [...owners.values()], unowned, deptNames, agentDepartmentSupported };
}

function flatDepartments(names: Map<string, string>, owners: readonly OrgOwner[]): Department[] {
  return [...names.entries()]
    .sort((a, b) => a[1].localeCompare(b[1], 'zh') || a[0].localeCompare(b[0]))
    .map(([id, name], sort) => ({
      id,
      name,
      parent_id: null,
      leader_user_id: null,
      sort,
      member_count: owners.filter(o => o.departmentId === id).length,
    }));
}

/** 把 Agent 显式移到某个部门(departmentId=null 表示清空,回到按负责人推断)。
 *  写接口:PUT /api/networks/:net/nodes/:nodeId/department,需要网络 owner/admin 或该部门负责人。 */
export type MoveAgentResult =
  | { ok: true }
  /** detail = Hub 原文（例如 403 的具体原因）。#4863：调用方要能原样显示，不许吞成「失败」。 */
  | { ok: false; reason: 'forbidden' | 'node' | 'department' | 'unsupported' | 'error'; detail?: string };

export async function moveAgentDepartment(
  cfg: HubConfig,
  networkId: string,
  nodeId: string,
  departmentId: string | null,
): Promise<MoveAgentResult> {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), TIMEOUT_MS);
  try {
    const res = await appFetch(
      `${cfg.serverUrl}/api/networks/${encodeURIComponent(networkId)}/nodes/${encodeURIComponent(nodeId)}/department`,
      {
        method: 'PUT',
        headers: { Authorization: `Bearer ${cfg.token}`, 'Content-Type': 'application/json', Accept: 'application/json' },
        body: JSON.stringify({ department_id: departmentId }),
        signal: ctrl.signal,
      },
    );
    const text = await res.text().catch(() => '');
    let body: unknown = null;
    try { body = text ? JSON.parse(text) : null; } catch { body = null; }
    // Hub .140 返回 {ok:false,error:"department_not_found"};早期草案用 code。两种都认。
    const contractError = body && typeof body === 'object'
      ? ((body as { code?: unknown }).code ?? (body as { error?: unknown }).error)
      : undefined;
    // #4863：403 不吞原因 —— Hub 常带「只有负责人能改」之类的原文，调用方原样显示。
    if (res.status === 403) {
      const detail = typeof contractError === 'string' ? contractError : text.trim().slice(0, 200);
      return { ok: false, reason: 'forbidden', ...(detail ? { detail } : {}) };
    }
    if (res.status === 405 || res.status === 501) return { ok: false, reason: 'unsupported' };
    if (res.status === 404) {
      // 契约里的 404 带 node_not_found;旧 Hub 的路由不存在时是 404 + HTML/空正文。
      return { ok: false, reason: contractError === 'node_not_found' ? 'node' : 'unsupported' };
    }
    if (res.status === 400) return { ok: false, reason: contractError === 'department_not_found' ? 'department' : 'error' };
    if (res.status < 200 || res.status >= 300) return { ok: false, reason: 'error' };
    if (body && typeof body === 'object' && (body as { ok?: unknown }).ok === false) return { ok: false, reason: 'error' };
    notifyNodeDepartmentChanged();
    return { ok: true };
  } catch {
    return { ok: false, reason: 'error' };
  } finally {
    clearTimeout(timer);
  }
}

/** 选出组织与权限页的有效网络：若 authMe 已返回所属网络且存储的 networkId 不在其中，自动改用有效网络。 */
export function resolveEffectiveOrgNetworkId(
  authMe: { networks?: ReadonlyArray<{ network_id?: string | null }> } | null | undefined,
  storedNetworkId?: string | null,
): string | undefined {
  const stored = storedNetworkId?.trim() || undefined;
  const nets = Array.isArray(authMe?.networks)
    ? authMe.networks.map(n => n?.network_id?.trim()).filter((id): id is string => Boolean(id))
    : [];
  if (nets.length > 0) {
    if (stored && nets.includes(stored)) return stored;
    return nets[0];
  }
  return stored;
}

/** 读失败时给人看的原因:超时 / 401 / 403 / HTTP 码 / 网络 / 其它。严禁复用写接口兜底文案「没有保存成功」。 */
export function orgLoadErrorReason(e: unknown): string {
  const msg = e instanceof Error ? e.message : String(e ?? '');
  if ((e as { name?: string } | null)?.name === 'AbortError' || /abort/i.test(msg)) return 'timeout';
  const status = e instanceof OrgRequestError
    ? e.status
    : Number(/HTTP (\d{3})/.exec(msg)?.[1] ?? 0);
  if (status === 401) return 'unauthorized';
  if (status === 403) return 'forbidden';
  if (status >= 400) return `HTTP ${status}`;
  if (/network request failed|failed to fetch|load failed|unreachable|ECONN|ENOTFOUND/i.test(msg)) return 'network';
  if (/没有保存成功/.test(msg)) return 'unknown';
  return msg.slice(0, 80) || 'unknown';
}

/** 各自重试，通讯录慢或失败时不重复下载已到的部门树。 */
async function retryRead<T>(read: () => Promise<T>, active?: () => boolean): Promise<T> {
  try {
    return await read();
  } catch (e) {
    const reason = orgLoadErrorReason(e);
    if (reason === 'unauthorized' || reason === 'forbidden' || reason === 'wrong_org_network') throw e;
    await new Promise(r => setTimeout(r, 800));
    if (active && !active()) throw e;
    return read();
  }
}

type ScreenRead = { tree: Promise<OrgData | null>; complete: Promise<AgentOrgData | null> };
type OrgSession = {
  scope: string;
  token: string;
  preview?: { at: number; departments: Department[] };
  tree?: Promise<OrgData | null>;
  screen?: ScreenRead;
};
// Agent 页已为分组读取部门。仅保留当前登录的最近一份树，不缓存部分名单或权限。
let session: OrgSession | undefined;
registerClearMemoryCacheHook(() => { session = undefined; });

export function orgCacheScope(cfg: HubConfig, networkId: string): string {
  return JSON.stringify([cfg.serverUrl, cfg.profileId, cfg.username, networkId]);
}

function sessionFor(cfg: HubConfig, networkId: string): OrgSession {
  const scope = orgCacheScope(cfg, networkId);
  if (!session || session.scope !== scope || session.token !== cfg.token) session = { scope, token: cfg.token };
  return session;
}

export function peekAgentDepartments(cfg: HubConfig, networkId: string): Department[] | undefined {
  if (!session || session.token !== cfg.token || session.scope !== orgCacheScope(cfg, networkId)) return;
  const recent = session.preview;
  return recent && Date.now() - recent.at < 60_000 ? recent.departments : undefined;
}

export function loadAgentDepartments(cfg: HubConfig, networkId: string): Promise<OrgData | null> {
  const current = sessionFor(cfg, networkId);
  if (current.tree) return current.tree;
  const tree = fetchOrg(cfg, networkId);
  current.tree = tree;
  void tree.then(org => {
    current.tree = undefined;
    current.preview = org?.departments.length ? { at: Date.now(), departments: org.departments } : undefined;
  }, () => {
    current.tree = undefined;
    current.preview = undefined;
  });
  return tree;
}

/** 只合并同一登录、同一网络正在进行的页面读取。写操作后的回读必须独立发起。 */
export function openAgentOrg(cfg: HubConfig, networkId: string): ScreenRead {
  const current = sessionFor(cfg, networkId);
  if (current.screen) return current.screen;
  const active = () => session === current && current.screen?.tree === tree;
  const tree: Promise<OrgData | null> = retryRead(() => loadAgentDepartments(cfg, networkId), active);
  const complete = readOrg(cfg, networkId, tree, active);
  current.screen = { tree, complete };
  const release = () => { current.screen = undefined; };
  void complete.then(release, e => {
    release();
    const reason = orgLoadErrorReason(e);
    if (session === current && (reason === 'unauthorized' || reason === 'forbidden')) session = undefined;
  });
  return current.screen;
}

export function loadAgentOrg(cfg: HubConfig, networkId: string): Promise<AgentOrgData | null> {
  return readOrg(cfg, networkId, retryRead(() => fetchOrg(cfg, networkId)));
}

/** null = 部门接口和通讯录都没有(旧 Hub)。其它 HTTP 错误抛出去,让页面重试。 */
async function readOrg(cfg: HubConfig, networkId: string, tree: Promise<OrgData | null>, active?: () => boolean): Promise<AgentOrgData | null> {
  const [org, directory] = await Promise.all([tree, readDirectory(cfg, networkId, active)]);
  if (!org && directory.missing) return null;
  const owners = directory.missing ? [] : directory.owners;
  const departments = org?.departments ?? flatDepartments(directory.missing ? new Map() : directory.deptNames, owners);
  return {
    departments,
    owners,
    unowned: directory.missing ? [] : directory.unowned,
    directory: !directory.missing,
    departmentsApi: !!org,
    // #1976 —— 目录接口说「不支持显式 Agent 部门」时,Agent 的位置退回旧的推断口径。
    agentDepartmentSupported: !directory.missing && directory.agentDepartmentSupported,
  };
}
