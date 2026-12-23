// #6151 — 新建节点「从已有项目或会话创建」一步直达 + 优先级排序 + 五组人话空态与「返回直接新建」。
//
// 契约（#87850 / #87966）：
//   - 仅从 pickSourceNodes 的真实绑定 OpenCode V2 候选中选，绝不把 daemon 自己当来源，绝不静默 fallback 创建。
//   - 有可用来源时一步直达 NodeSourcePalette 浏览「已有项目 / 已有会话」，绝不自动触发启动或创建；
//     仅当多个可用源时在标题下展示「通过 <alias> 浏览 · 切换」，切换时立即以新 key 重挂清除旧列表与选择。
//   - 全部停止 / 同机未绑定 / 无兼容节点 / 读取失败各自给出人话说明与「返回直接新建」（回焦名称、保留表单）；
//     全停仅在有权限且有能力时提供手动「启动 <alias>」：轮询超时（仍 pending + starting/缺状态）严格留在
//     未确认状态并仅给「刷新状态 / 返回直接新建」，绝不误入 browse 或重复启动；确认运行后刷新直达列表。
import { useEffect, useMemo, useRef, useState } from 'react';
import { ActivityIndicator, Platform, Pressable, View } from 'react-native';
import { type HubConfig, type HubNode } from './api';
import { Ionicons } from './icons';
import { useTranslation } from './i18n-react';
import { useShowModelInfo } from './model-display-prefs';
import './i18n-node-source';
import {
  canStartStoppedSource,
  getSourceProbeState,
  loadSourceProbe,
  recheckUnconfirmedSourceStart,
  recordSourceReadSuccess,
  resolveLauncherMode,
  selectDefaultSource,
  shouldShowPaletteSearch,
  sourceDetail,
  sourceMatches,
  sourceScopeKey,
  startStoppedSourceAndConfirm,
  subscribeSourceProbe,
} from './node-source-launcher-model';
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
  const showModelInfo = useShowModelInfo();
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
  const [startError, setStartError] = useState<string | null>(null);
  const [refreshingStart, setRefreshingStart] = useState(false);
  const aliveRef = useRef(true);
  useEffect(() => {
    aliveRef.current = true;
    return () => { aliveRef.current = false; };
  }, []);

  // 切机器时立即清掉上一台机器的选中源、搜索词与错误状态，绝不残留旧结果。
  useEffect(() => {
    setActiveSourceId(null);
    setSwitching(false);
    setQuery('');
    setStartError(null);
    setRefreshingStart(false);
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

  const unconfirmed = probe.unconfirmedStart;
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
    if (unconfirmed) return;
    setStartError(null);
    const res = await startStoppedSourceAndConfirm(cfg, daemonNodeId, target);
    if (!aliveRef.current) return;
    if (res.status === 'confirmed') {
      setActiveSourceId(res.nodeId);
      setSwitching(false);
      setStartError(null);
      return;
    }
    if (res.status === 'failed') {
      setStartError(res.error);
    }
    // timed_out: probe.unconfirmedStart === { status: 'timed_out' }, stays on all_stopped with refresh/direct-create!
  };

  const handleRefreshStartStatus = async () => {
    if (refreshingStart || !unconfirmed || unconfirmed.status === 'starting') return;
    setRefreshingStart(true);
    setStartError(null);
    try {
      const res = await recheckUnconfirmedSourceStart(cfg, daemonNodeId);
      if (!aliveRef.current) return;
      if (res.status === 'confirmed') {
        setActiveSourceId(res.nodeId);
        setSwitching(false);
      } else if (res.status === 'failed') {
        setStartError(res.error);
      }
    } finally {
      if (aliveRef.current) setRefreshingStart(false);
    }
  };

  // ── 一步直达浏览：有可用来源且无未确认启动时在同一浮层直接加载「已有项目 / 已有会话」 ──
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

  // ── 其余状态：加载 / 探测失败 / 全停（含启动中与超时未确认）/ 同机未绑定 / 无兼容 / 手动切换来源 ──
  const primaryStopped = sources[0]?.node ?? null;
  const primaryStoppedAlias = unconfirmed?.alias
    || (primaryStopped ? (primaryStopped.alias || primaryStopped.node_id) : (daemonLabel || daemonNodeId));
  const canStartPrimary = primaryStopped ? canStartStoppedSource(primaryStopped, daemonOnline) : false;

  const filteredSources = sources.filter(c => sourceMatches(c, query, showModelInfo));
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

      {mode === 'all_stopped' ? (
        <PaletteEmpty
          testID="create-source-empty-all-stopped"
          title={t('sourceLauncher.allStoppedTitle')}
          hint={unconfirmed?.status === 'timed_out'
            ? t('sourceLauncher.startTimeout', { alias: primaryStoppedAlias })
            : sources.length <= 1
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
              {unconfirmed?.status === 'timed_out' ? (
                <Pressable
                  testID="create-source-start-refresh"
                  accessibilityRole="button"
                  disabled={refreshingStart}
                  accessibilityState={{ disabled: refreshingStart }}
                  aria-disabled={refreshingStart}
                  onPress={() => void handleRefreshStartStatus()}
                  style={[styles.secondaryBtn, refreshingStart && { opacity: 0.6 }]}
                >
                  <Text style={styles.secondaryBtnText}>
                    {refreshingStart ? t('sourceLauncher.refreshingStartStatus') : t('sourceLauncher.refreshStartStatus')}
                  </Text>
                </Pressable>
              ) : unconfirmed?.status === 'starting' ? (
                <View style={[styles.secondaryBtn, { opacity: 0.75, flexDirection: 'row', gap: 6 }]} testID="create-source-starting">
                  <ActivityIndicator size="small" color={colors.accent} />
                  <Text style={styles.secondaryBtnText}>{t('sourceLauncher.startingNode', { alias: primaryStoppedAlias })}</Text>
                </View>
              ) : primaryStopped && canStartPrimary ? (
                <Pressable
                  testID="create-source-start-node"
                  accessibilityRole="button"
                  onPress={() => void handleStartStopped(primaryStopped)}
                  style={styles.secondaryBtn}
                >
                  <Text style={styles.secondaryBtnText}>
                    {startError ? t('sourceLauncher.retryStart') : t('sourceLauncher.startNode', { alias: primaryStoppedAlias })}
                  </Text>
                </Pressable>
              ) : primaryStopped && onOpenNode ? (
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

      {mode === 'all_stopped' && unconfirmed?.status === 'timed_out' ? (
        <View testID="create-source-start-unconfirmed" style={{ paddingHorizontal: 12, paddingBottom: 4 }}>
          <Text style={styles.errorDetail}>{t('sourceLauncher.startTimeout', { alias: primaryStoppedAlias })}</Text>
        </View>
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
              placeholder={t(showModelInfo ? 'sourceLauncher.searchSource' : 'sourceLauncher.searchSourceLabel')}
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
                    detail={sourceDetail(c, showModelInfo) || c.node.node_id}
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
