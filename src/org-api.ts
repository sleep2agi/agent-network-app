// 组织架构(board #419)—— Hub REST。旧 Hub 没有 /departments(404)→ fetchOrg 回 null:整块不出现,与升级前一样。
import { ACCEPT_COLUMNS_HEADERS } from './requirement-columns';
import { appFetch } from './app-fetch';
import type { HubConfig } from './api';
import type { Department, OrgData } from './org-model';
import { requirementFromHub } from './requirements-hub';
import type { Requirement } from './requirements-model';

const TIMEOUT_MS = 12_000;

export class OrgRequestError extends Error {
  constructor(message: string, readonly status: number, readonly code: string, readonly detail?: Record<string, unknown>) { super(message); }
}

/** Hub 的错误码 → 一句人话(界面照这个说,不显示码)。 */
export function orgErrorText(code: string, detail?: Record<string, unknown>): string {
  switch (code) {
    case 'department_name_taken': return '同一上级下已经有同名部门';
    case 'invalid_department_name': return '部门名称 1–40 个字';
    case 'department_id_taken': return '这个部门 ID 已被占用';
    case 'invalid_department_id': return '部门 ID 只能用字母、数字、- 和 _(最多 64 个)';
    case 'parent_not_found': return '上级部门不存在了,刷新后再试';
    case 'department_cycle': return '不能移到自己或自己的下级部门下面';
    case 'department_too_deep': return '部门最多 10 层';
    case 'leader_not_member': return '负责人必须是本网络成员';
    case 'department_not_empty': return `部门里还有${detail?.children ? ` ${detail.children} 个子部门` : ''}${detail?.children && detail?.members ? '、' : ''}${detail?.members ? ` ${detail.members} 个成员` : ''},先移走再删除`;
    case 'department_not_found': return '这个部门已经不存在了';
    case 'member_not_found': return '这个人已不在本网络';
    case 'too_many_departments': return '部门数量已达上限(500)';
    case 'owner/admin required': return '只有网络所有者和管理员能修改组织架构';
    case 'department_scope_denied': return '只能在你负责的部门里操作;调进 / 调出本部门请找管理员';
    default: return '没有保存成功,请重试';
  }
}

/** 读接口（GET）失败时的诚实提示，绝不复用写接口的「没有保存成功,请重试」。 */
export function orgReadErrorText(status: number, code: string): string {
  if (status === 401) return '登录已失效，请重新登录';
  if (status === 403) return '当前账号不在所选网络或无权查看';
  if (status >= 500) return `HTTP ${status}`;
  return code && code !== `HTTP ${status}` ? `HTTP ${status} (${code})` : `HTTP ${status}`;
}

async function call<T>(cfg: HubConfig, path: string, init: { method?: string; body?: unknown } = {}): Promise<T> {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), TIMEOUT_MS);
  try {
    const method = (init.method ?? 'GET').toUpperCase();
    const res = await appFetch(`${cfg.serverUrl}${path}`, {
      method,
      // 需求接口(本部门任务)声明认识「废弃」(#724),否则 Hub 把它投影成「完成」。
      headers: { Authorization: `Bearer ${cfg.token}`, 'Content-Type': 'application/json', ...(path.startsWith('/api/requirements') ? ACCEPT_COLUMNS_HEADERS : {}) },
      ...(init.body !== undefined ? { body: JSON.stringify(init.body) } : {}),
      signal: ctrl.signal,
    });
    const text = await res.text();
    let data: any = null;
    try { data = text ? JSON.parse(text) : null; } catch { /* 按状态码说 */ }
    if (!res.ok || data?.ok === false) {
      const code = String(data?.error ?? `HTTP ${res.status}`);
      const msg = method === 'GET' ? orgReadErrorText(res.status, code) : orgErrorText(code, data ?? undefined);
      throw new OrgRequestError(msg, res.status, code, data ?? undefined);
    }
    return data as T;
  } finally {
    clearTimeout(timer);
  }
}

const net = (id: string) => encodeURIComponent(id);

/** null = 这个 Hub 还没有组织架构(旧 Hub)。 */
export async function fetchOrg(cfg: HubConfig, networkId: string): Promise<OrgData | null> {
  try {
    const d = await call<{ network_id?: string; departments?: Department[]; members?: OrgData['members'] }>(cfg, `/api/networks/${net(networkId)}/departments`);
    if (d.network_id != null && d.network_id !== networkId) throw new Error('wrong_org_network');
    if (!Array.isArray(d.departments) || d.departments.some(dept => !dept?.id || typeof dept.name !== 'string')) throw new Error('invalid_departments');
    return { departments: d.departments, members: Array.isArray(d.members) ? d.members : [] };
  } catch (e) {
    if (e instanceof OrgRequestError && (e.status === 404 || e.status === 405)) return null;
    throw e;
  }
}

export type DepartmentInput = { name: string; parent_id?: string | null; id?: string; leader_user_id?: string | null };
export const createDepartment = (cfg: HubConfig, networkId: string, input: DepartmentInput) =>
  call<{ department: Department }>(cfg, `/api/networks/${net(networkId)}/departments`, { method: 'POST', body: input }).then(d => d.department);
export const updateDepartment = (cfg: HubConfig, networkId: string, id: string, patch: Partial<Pick<Department, 'name' | 'parent_id' | 'leader_user_id' | 'sort'>>) =>
  call<{ department: Department }>(cfg, `/api/networks/${net(networkId)}/departments/${encodeURIComponent(id)}`, { method: 'PATCH', body: patch }).then(d => d.department);
export const deleteDepartment = (cfg: HubConfig, networkId: string, id: string) =>
  call<{ deleted: string }>(cfg, `/api/networks/${net(networkId)}/departments/${encodeURIComponent(id)}`, { method: 'DELETE' });
export const setMemberDepartment = (cfg: HubConfig, networkId: string, userId: string, departmentId: string | null) =>
  call<{ department_id: string | null }>(cfg, `/api/networks/${net(networkId)}/members/${encodeURIComponent(userId)}/department`, { method: 'PUT', body: { department_id: departmentId } });

// ── 部门负责人(RFC-040,Hub ≥ .91)──

/** GET …/departments/:dept/nodes 的一项:本部门(含下级)成员的 Agent,只读状态与健康。 */
export type DepartmentNode = {
  node_id: string; alias: string | null; display_name: string | null; owner_user_id: string | null;
  status: string; last_seen_at: string | null; degraded: Array<{ layer: string; label: string; reason: string }>;
};
export const fetchDepartmentNodes = (cfg: HubConfig, networkId: string, departmentId: string) =>
  call<{ nodes?: DepartmentNode[] }>(cfg, `/api/networks/${net(networkId)}/departments/${encodeURIComponent(departmentId)}/nodes`)
    .then(d => (Array.isArray(d.nodes) ? d.nodes : []).map(n => ({ ...n, degraded: Array.isArray(n.degraded) ? n.degraded : [] })));

/** 本部门(含下级)的任务卡:GET /api/requirements?department_id=(精简行,仍在我能看见的范围里)。 */
export const fetchDepartmentRequirements = (cfg: HubConfig, networkId: string, departmentId: string) =>
  call<{ requirements?: unknown[] }>(cfg, `/api/requirements?network_id=${net(networkId)}&department_id=${encodeURIComponent(departmentId)}&view=summary&limit=500`)
    .then(d => (Array.isArray(d.requirements) ? d.requirements : []).map(requirementFromHub).filter((r): r is Requirement => !!r));
