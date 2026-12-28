import { useChatTheme } from './chat-theme';
import { useEffect, useState } from 'react';
import { View } from 'react-native';
import { Text } from './ui-text';
import { fetchHubNodes, fetchNodeStatus, type HubConfig, type HubNode } from './api';
import { chatForkSource, describeForkSourceError } from './chat-fork-source';
import NodeSourcePalette from './NodeSourcePalette';
import NodeAdoptionControls from './NodeAdoptionControls';
import ManualNodeFork from './ManualNodeFork';
import { manualForkSource, type ManualForkSource } from './manual-node-fork';
import { PaletteLoading, PaletteOverlay } from './palette-kit';
import { useTranslation } from './i18n-react';
import { spacing, type as typeScale } from './theme';
import './i18n-node-source';

/**
 * Manual sources can explicitly create an independent copy or opt into
 * hosting first. A native fork error never triggers ordinary creation.
 */
export default function ChatForkPalette({ cfg, alias, onClose, onChat }: {
  cfg: HubConfig; alias: string; onClose: () => void;
  onChat?: (target: { alias: string; networkId: string }) => void;
}) {
  const { colors } = useChatTheme();
  const { t } = useTranslation();
  const [result, setResult] = useState<ReturnType<typeof chatForkSource> | null>(null);
  const [sourceNode, setSourceNode] = useState<HubNode | null>(null);
  const [manual, setManual] = useState<{ source: ManualForkSource; aliases: string[] } | null>(null);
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
      const resolved = chatForkSource(sessions, all, cfg.networkId, alias);
      setResult(resolved);
      const source = !resolved.ok && resolved.error === 'fork_source_not_managed'
        ? manualForkSource(sessions, all, cfg.networkId, alias) : null;
      setManual(source ? { source, aliases: all.map(n => n.alias) } : null);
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
    <View style={{ gap: spacing.md, ...(!manual ? { paddingHorizontal: spacing.lg, paddingTop: spacing.xs, paddingBottom: spacing.lg } : {}) }}>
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
  const action = adoptAction && manual ? (
    <ManualNodeFork key={JSON.stringify([cfg.serverUrl, cfg.token, cfg.networkId, manual.source.nodeId])}
      cfg={cfg} source={manual.source} aliases={manual.aliases} hostname={sourceNode?.hostname ?? sessionHostname}
      projectDir={projectDir} onClose={onClose} onChat={onChat}>
      {adoptAction}
    </ManualNodeFork>
  ) : adoptAction;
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
    forkSourceError={notManaged ? null : result.ok ? null : describeForkSourceError(result.error)} forkSourceAction={action} onClose={onClose} />;
}
