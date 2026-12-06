// Hub 级技能目录的**纯**展示与交互逻辑（#1473 / #909 / #5992）。
//
// 抽出来的理由不是好看：这批断言要能在没有 DOM / 没有网络的情况下跑。
// 三态必须分清 —— 不支持(404/501) ≠ 没权限(403) ≠ 真的空目录。
// 把「不支持」渲染成空列表，就等于告诉用户「这个 Hub 没有技能」，
// 而事实是这个 Hub 还没有这个接口；两者要修的机器完全不同。
import type { HubNode, HubSkillRow, HubSkillsResult, NodeSkillRequestStatus, Session } from './api';
import { isHostSupervisorNode } from './daemon-node';
import type { SkillSummary } from './node-skills';

export type SkillsView =
  | { kind: 'loading' }
  | { kind: 'error'; text: string; retryable: boolean }
  | { kind: 'empty'; text: string }
  | { kind: 'list'; rows: HubSkillRow[] };

export type HubSkillsTab = 'published' | 'pending' | 'all';

export const HUB_SKILLS_EMPTY = '这个网络还没有已发布的技能';
export const HUB_SKILLS_EMPTY_PENDING = '这个网络还没有已发布的技能（也没有待审提交）';
export const HUB_SKILLS_EMPTY_PENDING_ONLY = '当前没有待审核的技能';
export const HUB_SKILLS_EMPTY_SEARCH = '没有找到匹配的技能';

export const HUB_SKILL_SLUG_RE = /^[a-z0-9][a-z0-9._-]{0,63}$/;
export const HUB_SKILL_MAX_CONTENT_BYTES = 256 * 1024;

/** 把一次读取结果折成四态之一。`includePending` 只影响空态措辞：
 *  reviewer 打开了待审开关时，「空」的含义比默认更宽。 */
export function hubSkillsView(result: HubSkillsResult | null, includePending = false): SkillsView {
  if (result === null) return { kind: 'loading' };
  if (result.ok) {
    if (result.skills.length === 0) {
      const text = includePending && result.reviewer ? HUB_SKILLS_EMPTY_PENDING : HUB_SKILLS_EMPTY;
      // 普通成员即使请求了 includePending，服务端也不会给出 pending；
      // 所以这句话只在 reviewer 时才有意义。
      return { kind: 'empty', text };
    }
    return { kind: 'list', rows: result.skills };
  }
  return { kind: 'error', text: result.error, retryable: !result.unsupported };
}

/** 状态角标。pending 必须是**第三态**，不能和 published 共用一种颜色：
 *  待审技能还没有被任何人批准，把它渲染成「已上架」会让审核形同虚设。 */
export function hubSkillBadge(status: string): { text: string; tone: 'ok' | 'warn' | 'muted' } {
  if (status === 'published') return { text: '已发布', tone: 'ok' };
  if (status === 'pending') return { text: '待审', tone: 'warn' };
  if (status === 'rejected') return { text: '已驳回', tone: 'muted' };
  if (status === 'archived') return { text: '已归档', tone: 'muted' };
  return { text: status || '未知', tone: 'muted' };
}

/** 一行副标题：版本 · 来源 · 更新时间。缺字段不补假值，直接省略。 */
export function hubSkillSubtitle(row: HubSkillRow): string {
  const parts: string[] = [];
  if (row.version) parts.push(`v${row.version}`);
  if (row.source_alias) parts.push(`来自 ${row.source_alias}`);
  else if (row.source_type) parts.push(row.source_type);
  if (row.updated_at) parts.push(String(row.updated_at).slice(0, 16));
  return parts.join(' · ');
}

/** reviewer 才显示「显示待审」开关；普通成员请求了也没用（服务端会拒绝降级）。 */
export function showPendingToggle(result: HubSkillsResult | null): boolean {
  return !!(result && result.ok && result.reviewer);
}

/** 服务端可能返回 boolean 或 SQLite 0/1，统一折为布尔值。 */
export function isAutoSyncEnabled(row: Pick<HubSkillRow, 'auto_sync_network'>): boolean {
  return row.auto_sync_network === true || row.auto_sync_network === 1;
}

/**
 * 判断当前 Hub 是否支持 #5990 技能控制面（详情/新建/审核/安装/全网同步）：
 * - 新 Hub 的 GET /api/skills 响应带 `pending_count`（数字）或行内带 `auto_sync_network` 字段；
 * - 老 Hub 只返回 `{ ok, reviewer, skills }` 元数据，无这些字段 ⇒ 首帧即静默降级为只读展示，零报错零闪屏。
 */
export function hubSkillsSupportsWrite(result: HubSkillsResult | null): boolean {
  if (!result || !result.ok) return false;
  if (typeof result.pending_count === 'number') return true;
  return result.skills.some(s => s.auto_sync_network !== undefined);
}

/** 统计待审数量：优先用服务端权威 `pending_count`，否则按列表中的 pending 行计数。 */
export function pendingSkillsCount(result: HubSkillsResult | null): number {
  if (!result || !result.ok || !result.reviewer) return 0;
  if (typeof result.pending_count === 'number' && result.pending_count >= 0) return result.pending_count;
  return result.skills.filter(s => s.status === 'pending').length;
}

/** 按页签（已发布 / 待审核 / 全部）与关键字过滤技能列表。 */
export function filterHubSkills(
  rows: readonly HubSkillRow[],
  tab: HubSkillsTab,
  query?: string,
): HubSkillRow[] {
  const q = (query ?? '').trim().toLowerCase();
  return rows.filter(row => {
    if (tab === 'published' && row.status !== 'published') return false;
    if (tab === 'pending' && row.status !== 'pending') return false;
    if (!q) return true;
    const hay = `${row.name ?? ''}\n${row.slug ?? ''}\n${row.description ?? ''}\n${row.source_alias ?? ''}`.toLowerCase();
    return hay.includes(q);
  });
}

/** 按页签/搜索返回自然中文空态文案。 */
export function hubSkillsTabEmptyText(tab: HubSkillsTab, query?: string, reviewer = false): string {
  if ((query ?? '').trim()) return HUB_SKILLS_EMPTY_SEARCH;
  if (tab === 'pending') return HUB_SKILLS_EMPTY_PENDING_ONLY;
  if (tab === 'all' && reviewer) return HUB_SKILLS_EMPTY_PENDING;
  return HUB_SKILLS_EMPTY;
}

/** 校验「新建技能」表单字段，通过返回 null，否则返回简短中文提示。 */
export function validateNewHubSkillForm(input: {
  name: string;
  slug: string;
  version: string;
  content: string;
}): string | null {
  if (!input.name.trim()) return '请填写技能名称';
  const slug = input.slug.trim();
  if (!slug) return '请填写技能标识（slug）';
  if (!HUB_SKILL_SLUG_RE.test(slug)) return '标识仅支持小写字母、数字和 . _ -，且需以字母或数字开头（最多 64 字）';
  if (!input.version.trim()) return '请填写版本号，例如 1.0.0';
  if (!input.content.trim()) return '请填写技能正文内容';
  const bytes = new TextEncoder().encode(input.content).length;
  if (bytes > HUB_SKILL_MAX_CONTENT_BYTES) return '技能正文不能超过 256 KB';
  return null;
}

/** 从英文名称顺手生成建议 slug（中文名称返回空串，交由用户手填）。 */
export function suggestSlugFromName(name: string): string {
  const s = name
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9._-]+/g, '-')
    .replace(/^[^a-z0-9]+/, '')
    .replace(/-+$/, '')
    .slice(0, 64);
  return HUB_SKILL_SLUG_RE.test(s) ? s : '';
}

export interface InstallableNodeOption {
  node_id: string;
  alias: string;
  runtime: string | null;
}

/**
 * 筛选本网可安装技能的在线节点：
 * - 必须有权威 `node_id`（来自 `/api/nodes`）；
 * - 排除 host_supervisor 守护节点；
 * - 仅保留当前在线（`status !== 'offline'`）会话，按 alias 排序。
 */
export function selectInstallableOnlineNodes(
  nodes: readonly HubNode[],
  sessions: readonly Session[],
): InstallableNodeOption[] {
  const onlineByNodeId = new Set<string>();
  const onlineByAlias = new Set<string>();
  for (const s of sessions) {
    if (s.status && s.status !== 'offline') {
      if (s.node_id) onlineByNodeId.add(s.node_id);
      if (s.alias) onlineByAlias.add(s.alias);
    }
  }
  const seen = new Set<string>();
  const out: InstallableNodeOption[] = [];
  for (const n of nodes) {
    if (!n.node_id || !n.alias || seen.has(n.node_id)) continue;
    if (isHostSupervisorNode(n)) continue;
    if (!onlineByNodeId.has(n.node_id) && !onlineByAlias.has(n.alias)) continue;
    seen.add(n.node_id);
    out.push({ node_id: n.node_id, alias: n.alias, runtime: n.runtime ?? null });
  }
  out.sort((a, b) => a.alias.localeCompare(b.alias, 'zh-Hans-CN'));
  return out;
}

/** 按节点安装/卸载的轮询状态 → 自然人话提示。 */
export function nodeSkillOpMessage(
  status: NodeSkillRequestStatus | 'submitting',
  action: 'install' | 'uninstall',
  error?: string | null,
): { text: string; tone: 'muted' | 'ok' | 'error' } {
  const verb = action === 'install' ? '安装' : '卸载';
  if (status === 'submitting' || status === 'pending' || status === 'in_progress') {
    return { text: `正在${verb}…`, tone: 'muted' };
  }
  if (status === 'done') {
    return { text: `已${verb}`, tone: 'ok' };
  }
  if (status === 'timeout') {
    return { text: '节点响应超时，请稍后重试', tone: 'error' };
  }
  return { text: error?.trim() ? error.trim() : `${verb}失败`, tone: 'error' };
}

/** 判断节点上的某条技能是否由 Hub 托管（可安全卸载/更新，绝不误删用户手写技能）。 */
export function isHubManagedNodeSkill(
  skill: Pick<SkillSummary, 'name' | 'origin' | 'path_rel'>,
  publishedHubSlugs?: ReadonlySet<string>,
): boolean {
  if (skill.origin === 'hub' || skill.origin === 'team') return true;
  if (skill.path_rel && /(^|[\\/])\.anet[\\/]skills[\\/]/.test(skill.path_rel)) return true;
  if (publishedHubSlugs && publishedHubSlugs.has(skill.name) && skill.origin !== undefined) return true;
  return false;
}
