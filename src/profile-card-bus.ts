// 数字员工名片的全局打开通道（#6140 part 2）。
//
// 为什么用一条总线而不是给三个页面各加 props：名片要从「聊天气泡头像 / 会话列表头像 /
// 组织架构节点头像」三处打开，而这三处在不同的页面树里、各自有自己的 props 链。
// 逐层接线会把三个大文件都改一遍，且每个入口都要自己挂一个 Modal（同时存在三个浮层状态）。
// 这里只做一件事：任何地方 `requestProfileCard(alias, nodeId)`，挂在 AppRoot 的宿主负责取数与展示。
//
// 约束：宿主只有一个；没挂宿主时调用是安全的空操作（例如单元测试 / 极端早启动阶段）。
import type { HubConfig } from './api';
import type { ProfileCardView } from './profile-card-model';
import type { ProfileCardActions } from './ProfileCard';

export type ProfileCardRequest = { alias: string; nodeId?: string };

type Listener = (req: ProfileCardRequest) => void;

let listener: Listener | null = null;

/** 登记当前宿主（AppRoot 里挂一次；卸载时注销）。 */
export function setProfileCardListener(next: Listener | null): void {
  listener = next;
}

/** 从任意头像处请求打开名片。没有宿主时静默忽略。 */
export function requestProfileCard(alias: string, nodeId?: string): void {
  const a = (alias ?? '').trim();
  if (!a && !nodeId) return;
  listener?.({ alias: a, nodeId: nodeId?.trim() || undefined });
}

/** 仅供测试：当前是否已挂宿主。 */
export function hasProfileCardListener(): boolean {
  return listener !== null;
}

export type { ProfileCardView, ProfileCardActions, HubConfig };
