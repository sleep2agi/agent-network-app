import { useEffect, useState } from 'react';
import { View } from 'react-native';
import { Text } from './ui-text';
import { fetchHubNodes, fetchNodeStatus, type HubConfig, type HubNode } from './api';
import { chatForkSource, describeForkSourceError } from './chat-fork-source';
import NodeSourcePalette from './NodeSourcePalette';
import NodeAdoptionControls from './NodeAdoptionControls';
import { PaletteLoading, PaletteOverlay } from './palette-kit';
import { useTranslation } from './i18n-react';
import { colors, spacing, type as typeScale } from './theme';
import './i18n-node-source';

/**
 * 2026-11-27 / #6152：手动启动、尚未托管的节点在 Fork 弹窗内直接就地启用托管：
 * - 宿主仅显示唯一一句普通说明文字（不用红色错误条）；
 * - 内嵌 NodeAdoptionControls(embedded) 无外框、不重复标题/入口/取消按钮；
 * - 确认绑定成功并刷新后自动回到 Fork 选择步骤，创建副本仍由用户确认。
 */
export default function ChatForkPalette({ cfg, alias, onClose }: { cfg: HubConfig; alias: string; onClose: () => void }) {
  const { t } = useTranslation();
  const [result, setResult] = useState<ReturnType<typeof chatForkSource> | null>(null);
  const [sourceNode, setSourceNode] = useState<HubNode | null>(null);
  const [online, setOnline] = useState(false);
  const [projectDir, setProjectDir] = useState<string | null>(null);
  const [sessionHostname, setSessionHostname] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    let live = true;
    void Promise.all([fetchNodeStatus(cfg, alias), fetchHubNodes(cfg, { light: true })]).then(([status, nodes]) => {
      if (!live) return;
      const sessions = status.sessions ?? [];
      const all = nodes.nodes ?? [];
      setResult(chatForkSource(sessions, all, cfg.networkId, alias));
      const session = sessions.find(row => row.alias === alias && row.network_id === cfg.networkId);
      setSourceNode(session?.node_id ? all.find(n => n.node_id === session.node_id) ?? null : null);
      setOnline(!!session && session.status !== 'offline');
      setProjectDir(session?.project_dir ?? null);
      setSessionHostname(session?.hostname ?? null);
    }).catch(error => { if (live) setResult({ ok: false, error: String(error?.message ?? error) }); });
    return () => { live = false; };
  }, [cfg, alias, attempt]);
  if (!result) return <PaletteOverlay testID="chat-fork-loading-frame" onClose={onClose}><PaletteLoading testID="chat-fork-loading" text={t('chat.forkLoading')} /></PaletteOverlay>;
  const notManaged = !result.ok && result.error === 'fork_source_not_managed' && sourceNode;
  const adoptAction = notManaged ? (
    <View style={{ gap: spacing.md, paddingHorizontal: spacing.lg, paddingTop: spacing.xs, paddingBottom: spacing.lg }}>
      <Text style={{ color: colors.textSecondary, fontSize: typeScale.body, lineHeight: 20 }} testID="chat-fork-adopt-hint">{t('chat.forkAdoptHint')}</Text>
      <NodeAdoptionControls
        key={JSON.stringify(['fork-adopt', cfg.serverUrl, cfg.token, cfg.networkId, sourceNode!.node_id])}
        cfg={cfg}
        node={sourceNode!}
        online={online}
        hostname={sourceNode!.hostname ?? sessionHostname}
        onRefresh={() => setAttempt(a => a + 1)}
        initialDialog="adopt"
        initialPath={projectDir}
        embedded
      />
    </View>
  ) : null;
  return <NodeSourcePalette cfg={cfg} title={t('chat.info.fork')} forkOnly
    sourceNodeId={result.ok ? result.nodeId : ''} networkId={cfg.networkId ?? null}
    sessionId={result.ok ? result.sessionId : null}
    forkSessions={result.ok ? [{
      sessionId: result.sessionId,
      nodeId: result.nodeId,
      label: result.label,
      path: result.path,
      ...('forkMode' in result ? { forkMode: result.forkMode } : {}),
    }] : []}
    forkSourceError={notManaged ? null : result.ok ? null : describeForkSourceError(result.error)} forkSourceAction={adoptAction} onClose={onClose} />;
}
