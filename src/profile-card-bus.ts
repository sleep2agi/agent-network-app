// 数字员工名片的全局打开通道（#6140 part 2 + 1:1 Popover 锚定重构）。
//
// 任何头像处调用 `requestProfileCard(alias, nodeId, anchorOrEvent)`，
// 挂在 AppRoot 的宿主负责取数、按锚点坐标弹出轻量飞书 Popover 与展示。
//
// 约束：宿主只有一个；没挂宿主时调用是安全的空操作（例如单元测试 / 极端早启动阶段）。
import type { HubConfig } from './api';
import type { ProfileCardAnchorRect, ProfileCardView } from './profile-card-model';
import type { ProfileCardActions } from './ProfileCard';

export type ProfileCardRequest = {
  alias: string;
  nodeId?: string;
  anchorRect?: ProfileCardAnchorRect | null;
};

type Listener = (req: ProfileCardRequest) => void;
type DepartmentListener = (departmentId: string | undefined, departmentPath: string) => boolean;

let listener: Listener | null = null;
let deptListener: DepartmentListener | null = null;

function isAnchorRect(v: unknown): v is ProfileCardAnchorRect {
  if (!v || typeof v !== 'object') return false;
  const r = v as Record<string, unknown>;
  return (
    typeof r.x === 'number' && Number.isFinite(r.x)
    && typeof r.y === 'number' && Number.isFinite(r.y)
    && typeof r.width === 'number' && Number.isFinite(r.width)
    && typeof r.height === 'number' && Number.isFinite(r.height)
  );
}

/** 从显式坐标对象或 Pressable onPress 事件提取屏幕锚点矩形（桌面端 Popover 贴头像弹出）。 */
export function extractAnchorRect(anchorOrEvent?: ProfileCardAnchorRect | unknown): ProfileCardAnchorRect | null {
  if (!anchorOrEvent) return null;
  if (isAnchorRect(anchorOrEvent)) return anchorOrEvent;
  if (typeof anchorOrEvent !== 'object') return null;
  const ev = anchorOrEvent as Record<string, any>;
  // Web / Tauri：优先读取触发按钮元素自身的 bounding box，保证卡片精确贴在头像右侧
  const candidates = [ev.currentTarget, ev.nativeEvent?.currentTarget, ev.nativeEvent?.target, ev.target];
  for (const el of candidates) {
    if (el && typeof el.getBoundingClientRect === 'function') {
      try {
        const rect = el.getBoundingClientRect();
        if (rect && Number.isFinite(rect.left) && Number.isFinite(rect.top) && (rect.width > 0 || rect.height > 0)) {
          return { x: rect.left, y: rect.top, width: rect.width, height: rect.height };
        }
      } catch {
        /* 忽略不可测量节点，继续回退 */
      }
    }
  }
  // 兜底：原生或无 DOM 元素时读点击指针坐标
  const px = ev.nativeEvent?.pageX ?? ev.clientX ?? ev.pageX;
  const py = ev.nativeEvent?.pageY ?? ev.clientY ?? ev.pageY;
  if (typeof px === 'number' && Number.isFinite(px) && typeof py === 'number' && Number.isFinite(py) && (px > 0 || py > 0)) {
    return { x: px - 18, y: py - 18, width: 36, height: 36 };
  }
  return null;
}

/** 登记当前宿主（AppRoot 里挂一次；卸载时注销）。 */
export function setProfileCardListener(next: Listener | null): void {
  listener = next;
}

/** 从任意头像处请求打开名片。可透传点击事件或显式 anchorRect 供桌面 Popover 锚定。 */
export function requestProfileCard(
  alias: string,
  nodeId?: string,
  anchorOrEvent?: ProfileCardAnchorRect | unknown,
): void {
  const a = (alias ?? '').trim();
  if (!a && !nodeId) return;
  listener?.({
    alias: a,
    nodeId: nodeId?.trim() || undefined,
    anchorRect: extractAnchorRect(anchorOrEvent),
  });
}

/** 组织架构页挂载时登记部门定位监听：名片里点击「部门」蓝链可直接定位部门。 */
export function setProfileCardDepartmentListener(next: DepartmentListener | null): void {
  deptListener = next;
}

/** 尝试通知当前挂载的组织架构页定位到对应部门；若组织页未挂载则返回 false。 */
export function requestProfileCardDepartment(departmentId: string | undefined, departmentPath: string): boolean {
  if (!deptListener) return false;
  try {
    return deptListener(departmentId, departmentPath);
  } catch {
    return false;
  }
}

/** 仅供测试：当前是否已挂宿主。 */
export function hasProfileCardListener(): boolean {
  return listener !== null;
}

export type { ProfileCardAnchorRect, ProfileCardView, ProfileCardActions, HubConfig };
