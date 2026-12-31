// #7047 —— 节点「人类负责人（owner_user_id）」能力门控、可选非只读成员过滤、展示回退与错误映射纯逻辑。
// 不 import react-native，便于 Bun 直接单测。
import type { Human } from './human-dm';
import { t } from './i18n';
import './i18n-node-permissions';
import { canManageUsers, type AuthMe, type NetworkMember } from './user-admin';

export const NODE_OWNER_SEARCH_THRESHOLD = 6;

export type OwnerMemberChoice = {
  user_id: string;
  username: string;
  display_name?: string | null;
  avatar_url?: string | null;
  role: 'owner' | 'admin' | 'member';
};

export type ResolvedOwnerDisplay = {
  user_id: string;
  username: string;
  display_name?: string | null;
  avatar_url?: string | null;
  role?: string;
};

/** 仅当 Hub /health capabilities 宣告 `node_owner_assign` 时返回 true（旧 Hub 绝不暴露会 404 的编辑入口）。 */
export function supportsNodeOwnerAssign(caps: readonly string[] | null | undefined): boolean {
  return Array.isArray(caps) && caps.includes('node_owner_assign');
}

/** 仅当 Hub 具备能力且当前用户为当前网络 owner/admin 或 Hub 管理员时允许编辑节点人类负责人。 */
export function canAssignNodeOwner(params: {
  ownerAssignSupported: boolean;
  me: AuthMe | null | undefined;
  networkId: string | undefined;
}): boolean {
  return params.ownerAssignSupported && canManageUsers(params.me, params.networkId);
}

/** 与 Hub #7046 契约一致：允许 owner / admin / member，严格排除 readonly / viewer。 */
export function isAssignableOwnerRole(role: string | null | undefined): role is 'owner' | 'admin' | 'member' {
  const normalized = (role ?? '').trim().toLowerCase();
  return normalized === 'owner' || normalized === 'admin' || normalized === 'member';
}

const ROLE_ORDER: Record<OwnerMemberChoice['role'], number> = { owner: 0, admin: 1, member: 2 };

export function assignableOwnerMembers(
  members: readonly NetworkMember[],
  humans: readonly Human[] = [],
): OwnerMemberChoice[] {
  const humanById = new Map(humans.map(h => [h.user_id, h] as const));
  const seen = new Set<string>();
  const out: OwnerMemberChoice[] = [];
  for (const m of members) {
    if (!m || typeof m.user_id !== 'string') continue;
    const uid = m.user_id.trim();
    if (!uid || seen.has(uid) || !isAssignableOwnerRole(m.role)) continue;
    seen.add(uid);
    const human = humanById.get(uid);
    const role = m.role.trim().toLowerCase() as OwnerMemberChoice['role'];
    out.push({
      user_id: uid,
      username: m.username || human?.username || uid,
      display_name: m.display_name ?? human?.display_name ?? null,
      avatar_url: human?.avatar_url ?? null,
      role,
    });
  }
  return out.sort((a, b) => {
    const ra = ROLE_ORDER[a.role] ?? 9;
    const rb = ROLE_ORDER[b.role] ?? 9;
    if (ra !== rb) return ra - rb;
    const na = (a.display_name?.trim() || a.username).toLowerCase();
    const nb = (b.display_name?.trim() || b.username).toLowerCase();
    return na.localeCompare(nb);
  });
}

export function filterOwnerChoices(
  choices: readonly OwnerMemberChoice[],
  query: string,
): OwnerMemberChoice[] {
  const q = query.trim().toLowerCase();
  if (!q) return [...choices];
  return choices.filter(c =>
    (c.display_name ?? '').toLowerCase().includes(q)
    || c.username.toLowerCase().includes(q)
    || c.user_id.toLowerCase().includes(q),
  );
}

export function resolveCurrentOwnerDisplay(
  ownerUserId: string | null | undefined,
  humans: readonly Human[],
  members: readonly NetworkMember[] = [],
): ResolvedOwnerDisplay | null {
  const uid = typeof ownerUserId === 'string' ? ownerUserId.trim() : '';
  if (!uid) return null;
  const human = humans.find(h => h.user_id === uid);
  const member = members.find(m => m.user_id === uid);
  if (human || member) {
    return {
      user_id: uid,
      username: human?.username || member?.username || uid,
      display_name: human?.display_name ?? member?.display_name ?? null,
      avatar_url: human?.avatar_url ?? null,
      role: member?.role,
    };
  }
  return { user_id: uid, username: uid, display_name: null, avatar_url: null };
}

export function ownerAssignErrorText(res: { status?: number; error?: string; message?: string }): string {
  switch (res.error) {
    case 'owner_cannot_be_readonly':
      return t('nodePerm.owner.errReadonly');
    case 'permission_denied':
      return t('nodePerm.owner.errPermissionDenied');
    case 'out_of_scope':
      return t('nodePerm.owner.errOutOfScope');
    case 'user_not_found':
      return t('nodePerm.owner.errUserNotFound');
    case 'node_not_found':
      return t('nodePerm.error.notFound');
    case 'user_token_required':
      return t('nodePerm.error.userToken');
    default:
      if (res.status === 403) return t('nodePerm.owner.errPermissionDenied');
      if (res.status === 404) return t('nodePerm.error.notFound');
      return t('nodePerm.error.saveFailed', { error: res.message || res.error || t('nodePerm.error.network') });
  }
}
