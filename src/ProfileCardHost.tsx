// 名片的全局宿主（#6140 part 2 + 1:1 桌面 Popover 锚定）。挂在 AppRoot 一次，负责取数并渲染浮层。
//
// 入口：任何头像处调用 `requestProfileCard(alias, nodeId, anchorOrEvent)`（见 profile-card-bus.ts）。
// 这样「聊天气泡头像 / 会话列表头像 / 组织架构节点头像」都不需要各自挂 Modal，
// 也不会出现三个浮层同时存在的状态。
import { useEffect, useState } from 'react';
import { useWindowDimensions } from 'react-native';
import { pointerUi } from './pointer-ui';
import PhoneProfilePreview from './PhoneProfilePreview';
import { degradedProfileCard } from './profile-card-model';
import type { HubConfig } from './api';
import { ProfileCardModal } from './ProfileCard';
import { setProfileCardListener } from './profile-card-bus';
import { useProfileCard } from './use-profile-card';

export default function ProfileCardHost({
  cfg,
  onMessage,
  onOpenRules,
}: {
  cfg: Pick<HubConfig, 'serverUrl' | 'token' | 'networkId'> | null;
  /** 名片底部「发消息 / 派任务」：交给 App 的会话导航。 */
  onMessage?: (alias: string) => void;
  /** 「查看原始 AGENTS.md」：交给节点详情的只读规则区。 */
  onOpenRules?: (alias: string) => void;
}) {
  // cfg 没就绪时仍要调用 hook（hooks 顺序固定），用空值占位；open 之前会先有 cfg。
  const hub = cfg ?? { serverUrl: '', token: '', networkId: '' };
  const card = useProfileCard(hub, {
    onMessage: alias => onMessage?.(alias),
    onOpenRules: alias => onOpenRules?.(alias),
  });

  const { width } = useWindowDimensions();
  const phone = width < 700 && !pointerUi();
  const [expanded, setExpanded] = useState(false);

  useEffect(() => {
    if (!cfg) return;
    setProfileCardListener(req => {
      setExpanded(false);
      card.open(req.alias, req.nodeId, req.anchorRect);
    });
    return () => setProfileCardListener(null);
  }, [cfg?.serverUrl, cfg?.token, cfg?.networkId, card.open]);

  const first = card.stack[0];
  // The user can dismiss the request immediately, without waiting for the Hub.
  const view = card.view ?? (phone && first && card.stack.length === 1
    ? degradedProfileCard('no_profile', first) : null);
  return (
    <ProfileCardModal
      view={view}
      preview={phone && !expanded && view ? (
        <PhoneProfilePreview view={view} loading={!card.view} onClose={card.closeAll}
          onDetails={() => setExpanded(true)} onMessage={card.actions.onMessage} />
      ) : null}
      actions={card.actions}
      visible={card.visible}
      anchorRect={card.anchorRect}
      stackDepth={card.stack.length}
    />
  );
}
