import { useEffect, useState } from 'react';
import type { HubConfig } from './api';
import AliasAvatar from './AliasAvatar';
import ChatInfoPanel from './ChatInfoPanel';
import { ProfileCard } from './ProfileCard';
import { fetchProfileCard, resultToView } from './profile-card-api';
import type { ProfileCardView } from './profile-card-model';
import { fetchMessageAvatarData } from './message-avatar-data';
import { messageAvatarTarget, type MessageAvatarTarget } from './message-avatar-target';
import type { ChatInfoPresentation } from './chat-info-model';
import { fetchAuthMe } from './user-admin-api';
import { useTranslation } from './i18n-react';
import './i18n-users';

type Loaded = { target: MessageAvatarTarget; name: string; role: string; department: string };

/** A separate read scope prevents another sender's card from inheriting chat actions. */
export default function MessageSenderInfo({ cfg, networkId, author, currentAlias, presentation, paneWidth, headerHeight, onClose, onMessage }: {
  cfg: HubConfig;
  networkId: string;
  author: { nodeId?: string; userId?: string; label?: string };
  currentAlias: string;
  presentation: ChatInfoPresentation;
  paneWidth: number;
  headerHeight?: number;
  onClose: () => void;
  onMessage?: (target: { alias: string; networkId: string }) => void;
}) {
  const [loaded, setLoaded] = useState<Loaded | null>(null);
  // #6140：托管名片。老 Hub 404 / 无托管块 → card 保持 null，面板退化成原来的基本信息（0 报错）。
  const [card, setCard] = useState<ProfileCardView | null>(null);
  const { t } = useTranslation();
  const [failed, setFailed] = useState(false);
  const [retryTick, setRetryTick] = useState(0);
  useEffect(() => {
    let active = true;
    setLoaded(null);
    setFailed(false);
    void (async () => {
      let effectiveNetworkId = networkId.trim();
      if (!effectiveNetworkId) {
        const me = await fetchAuthMe(cfg).catch(() => null);
        effectiveNetworkId = ((me as { current_network?: string | null } | null)?.current_network || me?.networks?.[0]?.network_id || '').trim();
      }
      return fetchMessageAvatarData(cfg, effectiveNetworkId);
    })().then(data => {
      const resolvedNet = data.networkId;
      const nodes = data.nodes.filter(n => n.node_id && n.alias).map(n => ({ networkId: resolvedNet, nodeId: n.node_id, alias: n.alias }));
      const users = data.members.map(u => ({ networkId: resolvedNet, userId: u.user_id, username: u.username }));
      const target = messageAvatarTarget({ networkId: resolvedNet, author, nodes, users });
      if (!active) return;
      if (target.kind === 'unresolved') { setFailed(true); return; }
      const member = target.kind === 'user' ? data.members.find(u => u.user_id === target.userId) : undefined;
      const node = target.kind === 'node' ? data.nodes.find(n => n.node_id === target.nodeId) : undefined;
      const name = target.kind === 'node' ? node?.node_name || target.alias : member?.display_name || target.username;
      const placement = target.kind === 'user' ? data.org?.members.find(m => m.user_id === target.userId) : undefined;
      const departmentId = target.kind === 'node' ? node?.department_id : placement?.department_id;
      const department = departmentId ? data.org?.departments.find(d => d.id === departmentId)?.name : undefined;
      // Missing metadata is unknown, not evidence that a sender has no department.
      const userRole = member?.role || 'member';
      const role = target.kind === 'node' ? node?.role || 'Agent' : t(`users.role.${userRole}`);
      setLoaded({
        target, name, role,
        department: department || t(departmentId === null ? 'chat.sender.noDepartment' : 'chat.sender.unknownDepartment'),
      });
    }).catch(() => { if (active) setFailed(true); });
    return () => { active = false; };
  }, [cfg.serverUrl, cfg.token, cfg.profileId, networkId, author.nodeId, author.userId, author.label, retryTick, t]);

  const nodeTarget = loaded?.target?.kind === 'node' ? loaded.target : null;
  useEffect(() => {
    if (!nodeTarget) { setCard(null); return; }
    let active = true;
    void fetchProfileCard(
      { serverUrl: cfg.serverUrl, token: cfg.token, networkId: nodeTarget.networkId },
      nodeTarget.nodeId,
    ).then(result => {
      if (!active) return;
      const view = resultToView(result, nodeTarget.alias);
      setCard(view.kind === 'managed' ? view : null);
    }).catch(() => { if (active) setCard(null); });
    return () => { active = false; };
  }, [cfg.serverUrl, cfg.token, nodeTarget?.nodeId, nodeTarget?.networkId, nodeTarget?.alias]);

  const target = loaded?.target;
  const profile = nodeTarget && card && (card.nodeId ? card.nodeId === nodeTarget.nodeId : card.alias === nodeTarget.alias)
    ? card : null;
  const message = target?.kind === 'node' && target.alias !== currentAlias && onMessage
    ? { label: t('chat.sender.message'), onPress: () => { onClose(); onMessage({ alias: target.alias, networkId: target.networkId }); } }
    : undefined;
  const retry = failed
    ? { label: t('chat.modelPicker.retry'), onPress: () => setRetryTick(n => n + 1) }
    : undefined;
  const name = loaded?.name || author.label || t('chat.sender.title');
  // Avatar lookup is keyed by alias/username, not the mutable display name.
  const avatarAlias = target?.kind === 'node' ? target.alias
    : target?.kind === 'user' ? target.username : author.label || '';
  return <ChatInfoPanel
    visible presentation={presentation} groups={[]} alias={name}
    paneWidth={paneWidth} headerHeight={headerHeight} onClose={onClose} onRow={() => {}}
    identity={{
      avatar: <AliasAvatar alias={avatarAlias} size={56} />, name,
      handle: loaded && avatarAlias !== name ? avatarAlias : undefined,
      current: target?.kind === 'node' && target.alias === currentAlias,
      facts: loaded ? {
        role: loaded.role,
        department: profile?.departmentPath.join(' / ') || loaded.department,
      } : undefined,
      status: !loaded ? t(failed ? 'chat.sender.unavailable' : 'chat.sender.loading') : undefined,
      message, retry,
    }}
    cardSlot={profile ? <ProfileCard embedded view={profile} compact={false} showMessage={false} actions={{ onClose, onMessage: alias => onMessage?.({ alias, networkId: nodeTarget?.networkId || networkId }) }} /> : null}
  />;
}
