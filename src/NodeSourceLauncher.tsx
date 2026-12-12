// #6151 — 新建节点「从已有项目或会话创建」一步直达 + 优先级排序 + 五组人话空态与「返回直接新建」。
//
// 契约：
//   - 仅从 pickSourceNodes 的真实绑定 OpenCode V2 候选中选，绝不把 daemon 自己当来源，绝不静默 fallback 创建。
//   - 有可用来源时一步直达 NodeSourcePalette 浏览「已有项目 / 已有会话」，绝不自动触发启动或创建；
//     仅当多个可用源时在标题下展示「通过 <alias> 浏览 · 切换」，切换时立即以新 key 重挂清除旧列表与选择。
//   - 全部停止 / 同机未绑定 / 无兼容节点 / 读取失败各自给出人话说明与「返回直接新建」（回焦名称、保留表单）；
//     全停仅在有权限且有能力时提供手动「启动 <alias>」，确认运行后自动重新读取并直达浏览。
import { useEffect, useMemo, useRef, useState } from 'react';
import { ActivityIndicator, Platform, Pressable, View } from 'react-native';
import { fetchHubNodes, fetchNodeLifecycleRequest, runNodeLifecycleAction, type HubConfig, type HubNode } from './api';
import { Ionicons } from './icons';
import { useTranslation } from './i18n-react';
import './i18n-node-source';
import {
  canStartStoppedSource,
  getSourceProbeState,
  loadSourceProbe,
  pickSourceNodes,
  recordSourceReadSuccess,
  resolveLauncherMode,
  selectDefaultSource,
  shouldShowPaletteSearch,
  sourceDetail,
  sourceMatches,
  sourceScopeKey,
  subscribeSourceProbe,
} from './node-source-launcher-model';
import { startErrorMessage } from './node-danger-actions';
import NodeSourcePalette from './NodeSourcePalette';
import {
  PaletteEmpty,
  PaletteError,
  PaletteList,
  PaletteLoading,
  PaletteOverlay,
  PaletteRow,
  PaletteSearch,
  PaletteSectionLabel,
  makePaletteStyles,
} from './palette-kit';
import { colors, onThemeChange } from './theme';
import { Text } from './ui-text';

const START_POLL_MS = 1500;
const START_POLL_DEADLINE_MS = 45000;
const RUNNING_STATES = new Set(['active', 'running', 'online']);

export interface NodeSourceLauncherProps {
  cfg: HubConfig;
  daemonNodeId: string;
  daemonLabel?: string | null;
  daemonOnline?: boolean;
  onClose: () => void;
  /** 点击「返回直接新建」：关闭面板、回焦名称输入框、保留已填表单，绝不提交创建。 */
  onReturnDirectCreate?: () => void;
  /** 可达节点管理页时，全停且无直接启动权限/能力场景可提供「前往节点页」。 */
  onOpenNode?: (node: HubNode) => void;
}

export default function NodeSourceLauncher({
  cfg,
  daemonNodeId,
  daemonLabel,
  daemonOnline = true,
  onClose,
  onReturnDirectCreate,
  onOpenNode,
}: NodeSourceLauncherProps) {
  const { t } = useTranslation();
  const [themeRev, setThemeRev] = useState(0);
  useEffect(() => onThemeChange(() => setThemeRev(n => n + 1)), []);
  const styles = useMemo(makePaletteStyles, [themeRev]);

  const scopeKey = sourceScopeKey(cfg, daemonNodeId);
  const [, setProbeRev] = useState(0);
  useEffect(() => subscribeSourceProbe(scopeKey, () => setProbeRev(n => n + 1)), [scopeKey]);
  useEffect(() => {
    void loadSourceProbe(cfg, daemonNodeId);
  }, [cfg.serverUrl, cfg.token, cfg.networkId, daemonNodeId]);

  const probe = getSourceProbeState(scopeKey);
  const [activeSourceId, setActiveSourceId] = useState<string | null>(null);
  const [switching, setSwitching] = useState(false);
  const [query, setQuery] = useState('');
  const [skipRestoreFocus, setSkipRestoreFocus] = useState(false);

  // 全停手动启动状态（仅用户主动点击触发，绝不自动启动）
  const [startingNodeId, setStartingNodeId] = useState<string | null>(null);
  const [startError, setStartError] = useState<string | null>(null);
  const aliveRef = useRef(true);
  useEffect(() => {
    aliveRef.current = true;
    return () => { aliveRef.current = false; };
  }, []);

  // 切机器时立即清掉上一台机器的选中源、搜索词与启动状态，绝不残留旧结果。
  useEffect(() => {
    setActiveSourceId(null);
    setSwitching(false);
    setQuery('');
    setStartingNodeId(null);
    setStartError(null);
  }, [scopeKey]);

  const pick = probe.pick;
  const sources = pick?.sources ?? [];
  const selectableSources = useMemo(() => sources.filter(c => c.active), [sources]);
  const defaultSource = useMemo(() => selectDefaultSource(sources), [sources]);
  const effectiveSource = useMemo(() => {
    if (activeSourceId) {
      const found = selectableSources.find(c => c.node.node_id === activeSourceId);
      if (found) return found;
    }
    return defaultSource;
  }, [activeSourceId, selectableSources, defaultSource]);

  const mode = resolveLauncherMode({
    probe,
    activeSourceId: effectiveSource?.node.node_id ?? null,
    switching,
  });

  const handleDirectCreate = () => {
    setSkipRestoreFocus(true);
    if (onReturnDirectCreate) onReturnDirectCreate();
    else onClose();
  };

  const handleRetryProbe = () => {
    setStartError(null);
    void loadSourceProbe(cfg, daemonNodeId, { force: true });
  };

  const handleStartStopped = async (target: HubNode) => {
    if (startingNodeId) return;
    setStartingNodeId(target.node_id);
    setStartError(null);
    const alias = target.alias || target.node_id;
    try {
      const res = await runNodeLifecycleAction(cfg, 'start_node', target);
      if (!aliveRef.current) return;
      if (!res.ok) {
        setStartError(startErrorMessage(res.error));
        setStartingNodeId(null);
        return;
      }
      const deadline = Date.now() + START_POLL_DEADLINE_MS;
      const reqId = res.request_id ?? null;
      while (aliveRef.current && Date.now() < deadline) {
        if (reqId) {
          const req = await fetchNodeLifecycleRequest(cfg, 'start', reqId).catch(() => null);
          if (!aliveRef.current) return;
          if (req && req.node_id === target.node_id) {
            if (req.status === 'started') break;
            if (req.status !== 'pending' && req.status !== 'delivered') {
              setStartError(startErrorMessage(req.error || req.status));
              setStartingNodeId(null);
              return;
            }
          }
        }
        const refreshed = await fetchHubNodes(cfg, { light: true }).catch(() => null);
        if (!aliveRef.current) return;
        if (refreshed) {
          const freshPick = pickSourceNodes(refreshed.nodes ?? [], daemonNodeId);
          const freshRow = freshPick.sources.find(s => s.node.node_id === target.node_id);
          if (freshRow && RUNNING_STATES.has((freshRow.node.lifecycle_state ?? '').trim())) break;
          if (freshRow && (freshRow.node.lifecycle_state ?? '').trim() === 'start_failed') {
            setStartError(startErrorMessage('start_failed'));
            setStartingNodeId(null);
            return;
          }
        }
        await new Promise<void>(resolve => setTimeout(resolve, START_POLL_MS));
      }
      if (!aliveRef.current) return;
      const finalProbe = await loadSourceProbe(cfg, daemonNodeId, { force: true });
      if (!aliveRef.current) return;
      const liveTarget = finalProbe.pick?.sources.find(s => s.node.node_id === target.node_id && s.active);
      if (liveTarget) {
        setActiveSourceId(liveTarget.node.node_id);
        setSwitching(false);
        setStartError(null);
      } else {
        setStartError(t('sourceLauncher.startTimeout', { alias }));
      }
    } catch (e: unknown) {
      if (aliveRef.current) setStartError(e instanceof Error ? e.message : String(e));
    } finally {
      if (aliveRef.current) setStartingNodeId(null);
    }
  };

  // ── 一步直达浏览：有可用来源时在同一浮层直接加载「已有项目 / 已有会话」 ──
  if (mode === 'browse' && effectiveSource) {
    const sourceAlias = effectiveSource.node.alias || effectiveSource.node.node_id;
    const multiSource = selectableSources.length > 1;
    const switcherBar = multiSource ? (
      <View
        testID="source-palette-switcher-bar"
        style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8, paddingHorizontal: 6, paddingBottom: 6 }}
      >
        <Text style={[styles.headerSub, { paddingHorizontal: 0, paddingBottom: 0, flexShrink: 1 }]} numberOfLines={1}>
          {t('sourceLauncher.browsingVia', { alias: sourceAlias })}
        </Text>
        <Pressable
          testID="source-palette-switch-source"
          accessibilityRole="button"
          accessibilityLabel={t('sourceLauncher.switchAction')}
          onPress={() => { setQuery(''); setSwitching(true); }}
          hitSlop={8}
          style={{ minHeight: 44, minWidth: 44, paddingHorizontal: 8, alignItems: 'center', justifyContent: 'center' }}
        >
          <Text style={{ color: colors.accent, fontSize: styles.headerSub.fontSize, fontWeight: '600' }}>
            {t('sourceLauncher.switchAction')}
          </Text>
        </Pressable>
      </View>
    ) : null;

    return (
      <NodeSourcePalette
        key={`${scopeKey}:${effectiveSource.node.node_id}`}
        cfg={cfg}
        sourceNodeId={effectiveSource.node.node_id}
        daemonNodeId={daemonNodeId}
        networkId={cfg.networkId ?? null}
        sessionId={null}
        title={t('sourceLauncher.browseTitle')}
        headerSubSlot={switcherBar}
        hideInternalSourceLine
        onDirectoryReady={id => recordSourceReadSuccess(scopeKey, id)}
        onReturnDirectCreate={handleDirectCreate}
        onSwitchSource={multiSource ? () => { setQuery(''); setSwitching(true); } : undefined}
        onClose={onClose}
      />
    );
  }

  // ── 其余状态：加载 / 探测失败 / 全停 / 同机未绑定 / 无兼容 / 手动切换来源 ──
  const primaryStopped = sources[0]?.node ?? null;
  const primaryStoppedAlias = primaryStopped ? (primaryStopped.alias || primaryStopped.node_id) : (daemonLabel || daemonNodeId);
  const canStartPrimary = primaryStopped ? canStartStoppedSource(primaryStopped, daemonOnline) : false;

  const filteredSources = sources.filter(c => sourceMatches(c, query));
  const showSourceSearch = mode === 'switch_source' && shouldShowPaletteSearch(sources.length, query);

  const headerTitle = mode === 'switch_source'
    ? t('sourceLauncher.switchTitle')
    : mode === 'all_stopped'
      ? t('sourceLauncher.allStoppedTitle')
      : mode === 'unbound_on_host'
        ? t('sourceLauncher.unboundTitle')
        : mode === 'no_compatible'
          ? t('sourceLauncher.noneTitle')
          : mode === 'probe_failed'
            ? t('sourceLauncher.probeFailedTitle')
            : t('sourceLauncher.browseTitle');

  return (
    <PaletteOverlay
      testID="create-source-launcher"
      onClose={onClose}
      onKey={k => { if (k === 'escape') onClose(); }}
      skipRestoreFocus={skipRestoreFocus}
    >
      <View style={styles.header}>
        <Ionicons name="folder-open-outline" size={16} color={colors.accent} />
        <Text style={styles.headerTitle} numberOfLines={1} testID="create-source-title">{headerTitle}</Text>
        <Pressable
          onPress={onClose}
          accessibilityRole="button"
          accessibilityLabel={t('sourcePalette.close')}
          hitSlop={8}
          style={styles.closeBtn}
          testID="create-source-close"
        >
          <Ionicons name="close" size={18} color={colors.textSecondary} />
        </Pressable>
      </View>

      {mode === 'loading' ? (
        <PaletteLoading testID="create-source-loading" text={t('sourceLauncher.loading')} />
      ) : null}

      {mode === 'probe_failed' ? (
        <PaletteError
          testID="create-source-error"
          text={probe.error || t('sourceLauncher.probeFailedTitle')}
          detail={t('sourceLauncher.probeFailedHint')}
          actions={(
            <>
              <Pressable
                testID="create-source-retry"
                accessibilityRole="button"
                onPress={handleRetryProbe}
                style={styles.primaryBtn}
              >
                <Text style={styles.primaryBtnText}>{t('sourceLauncher.retry')}</Text>
              </Pressable>
              <Pressable
                testID="create-source-direct-create"
                accessibilityRole="button"
                onPress={handleDirectCreate}
                style={styles.secondaryBtn}
              >
                <Text style={styles.secondaryBtnText}>{t('sourceLauncher.directCreate')}</Text>
              </Pressable>
            </>
          )}
        />
      ) : null}

      {mode === 'all_stopped' && primaryStopped ? (
        <PaletteEmpty
          testID="create-source-empty-all-stopped"
          title={t('sourceLauncher.allStoppedTitle')}
          hint={sources.length === 1
            ? t('sourceLauncher.allStoppedBodySingle', { alias: primaryStoppedAlias })
            : t('sourceLauncher.allStoppedBodyMulti', { count: String(sources.length), alias: primaryStoppedAlias })}
          actions={(
            <>
              <Pressable
                testID="create-source-direct-create"
                accessibilityRole="button"
                onPress={handleDirectCreate}
                style={styles.primaryBtn}
              >
                <Text style={styles.primaryBtnText}>{t('sourceLauncher.directCreate')}</Text>
              </Pressable>
              {canStartPrimary ? (
                <Pressable
                  testID="create-source-start-node"
                  accessibilityRole="button"
                  disabled={!!startingNodeId}
                  accessibilityState={{ disabled: !!startingNodeId }}
                  aria-disabled={!!startingNodeId}
                  onPress={() => void handleStartStopped(primaryStopped)}
                  style={[styles.secondaryBtn, !!startingNodeId && { opacity: 0.6 }]}
                >
                  {startingNodeId ? (
                    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }} testID="create-source-starting">
                      <ActivityIndicator size="small" color={colors.accent} />
                      <Text style={styles.secondaryBtnText}>{t('sourceLauncher.startingNode', { alias: primaryStoppedAlias })}</Text>
                    </View>
                  ) : (
                    <Text style={styles.secondaryBtnText}>
                      {startError ? t('sourceLauncher.retryStart') : t('sourceLauncher.startNode', { alias: primaryStoppedAlias })}
                    </Text>
                  )}
                </Pressable>
              ) : onOpenNode ? (
                <Pressable
                  testID="create-source-open-node"
                  accessibilityRole="button"
                  onPress={() => { onClose(); onOpenNode(primaryStopped); }}
                  style={styles.secondaryBtn}
                >
                  <Text style={styles.secondaryBtnText}>{t('sourceLauncher.openNodePage')}</Text>
                </Pressable>
              ) : null}
            </>
          )}
        />
      ) : null}

      {mode === 'all_stopped' && startError ? (
        <PaletteError testID="create-source-start-error" text={startError} />
      ) : null}

      {mode === 'unbound_on_host' ? (
        <PaletteEmpty
          testID="create-source-empty-unbound"
          title={t('sourceLauncher.unboundBody')}
          hint={t('sourceLauncher.unboundHint')}
          actions={(
            <Pressable
              testID="create-source-direct-create"
              accessibilityRole="button"
              onPress={handleDirectCreate}
              style={styles.primaryBtn}
            >
              <Text style={styles.primaryBtnText}>{t('sourceLauncher.directCreate')}</Text>
            </Pressable>
          )}
        />
      ) : null}

      {mode === 'no_compatible' ? (
        <PaletteEmpty
          testID="create-source-empty-none"
          title={t('sourceLauncher.noneTitle')}
          hint={t('sourceLauncher.noneBody')}
          actions={(
            <Pressable
              testID="create-source-direct-create"
              accessibilityRole="button"
              onPress={handleDirectCreate}
              style={styles.primaryBtn}
            >
              <Text style={styles.primaryBtnText}>{t('sourceLauncher.directCreate')}</Text>
            </Pressable>
          )}
        />
      ) : null}

      {mode === 'switch_source' ? (
        <>
          <Text style={styles.headerSub}>{t('sourceLauncher.switchSub')}</Text>
          {showSourceSearch ? (
            <PaletteSearch
              value={query}
              onChangeText={setQuery}
              placeholder={t('sourceLauncher.searchSource')}
              accessibilityLabel={t('sourceLauncher.searchSourceLabel')}
              testID="create-source-search"
              autoFocus={Platform.OS === 'web'}
            />
          ) : null}
          {filteredSources.length === 0 ? (
            <PaletteEmpty
              testID="create-source-empty"
              title={t('sourceLauncher.noMatchTitle')}
              hint={t('sourceLauncher.noMatchHint')}
              actions={(
                <Pressable
                  testID="create-source-clear-search"
                  accessibilityRole="button"
                  onPress={() => setQuery('')}
                  style={styles.secondaryBtn}
                >
                  <Text style={styles.secondaryBtnText}>{t('sourceLauncher.clearSearch')}</Text>
                </Pressable>
              )}
            />
          ) : (
            <>
              <PaletteSectionLabel title={t('sourceLauncher.countLabel', { count: String(filteredSources.length) })} testID="create-source-count" />
              <PaletteList testID="create-source-list">
                {filteredSources.map(c => (
                  <PaletteRow
                    key={c.node.node_id}
                    testID={`create-source-${c.node.node_id}`}
                    label={c.node.alias || c.node.node_id}
                    accessibilityLabel={c.node.alias || c.node.node_id}
                    detail={sourceDetail(c) || c.node.node_id}
                    current={effectiveSource?.node.node_id === c.node.node_id}
                    disabled={!c.active}
                    onPress={() => {
                      if (!c.active) return;
                      setActiveSourceId(c.node.node_id);
                      setSwitching(false);
                      setQuery('');
                    }}
                  />
                ))}
              </PaletteList>
            </>
          )}
          {effectiveSource ? (
            <View style={[styles.actionsRow, { paddingHorizontal: 6, paddingTop: 8 }]}>
              <Pressable
                testID="create-source-switch-back"
                accessibilityRole="button"
                onPress={() => { setSwitching(false); setQuery(''); }}
                style={styles.secondaryBtn}
              >
                <Text style={styles.secondaryBtnText}>{t('sourceLauncher.switchBack')}</Text>
              </Pressable>
            </View>
          ) : null}
        </>
      ) : null}
    </PaletteOverlay>
  );
}
