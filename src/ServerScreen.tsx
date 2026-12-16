import { useCallback, useEffect, useRef, useState } from 'react';
import { ActivityIndicator, Pressable, RefreshControl, ScrollView, StyleSheet, View, type LayoutChangeEvent } from 'react-native';
import { Text } from './ui-text';
import { Ionicons } from './icons';
import * as Clipboard from 'expo-clipboard';
import { fetchHostSupervisors, fetchNodeStatus, fetchServerVersion, fetchStatus, HubConfig, Session, type HostSupervisorDaemon } from './api';
import { hostLevels, HOSTS_COLLAPSED, type HostLevel, type LevelTone, type Meter } from './host-levels';
import { probeHealth, resolveHubMetrics } from './server-ping';
import { displayHubAddress, maskHubAddress } from './mask-hub-address';
import { PANE_BACK_TEST_ID } from './pane-header';
import {
  compactId,
  describeFailure,
  formatDuration,
  formatLatency,
  groupHealth,
  latencyTone,
  nextConnectedSince,
  serverOverviewScopeNote,
  statusCards,
  summarize,
  type AgentListFilter,
} from './server-stats';
import { listHubProfiles, type HubProfile } from './storage';
import { colors, mixHex, onThemeChange, radius, spacing, type, weight } from './theme';
import { usePoll } from './usePoll';
import { elevated, buttonStyle, buttonTextStyle } from './elevation';
import { useTranslation } from './i18n-react';
import './i18n-server-overview';
import './i18n-hub-provider-management';
import './i18n-hub-token-management';

// 服务器页(手机 / 安卓折叠屏 / 桌面「服务器管理 → 概览」共用)。
//
// Vincent 0.2.107(展开的折叠屏):「你这个服务器部分也难看的要死」。旧版是一张
// 「303 在线 Agents」大卡 + 三行信息,其余全空;而 303 是**全部已注册**会话数,不是在线数
// (见 server-stats.ts 顶部)。现在这一屏回答四件事:
//   1. 网络里的 agent 状态(在线/总数、工作中、异常、离线 —— 点卡片进列表并按该状态筛选);
//   2. 各分组的在线比例(与 Agent 列表同一份分组,点一行进列表并筛到该组);
//   3. 连接本身(地址、hub 版本、网络 id、实测延迟、已连接多久;断开时给原因和重试);
//   4. 常用入口(节点管理 / 新建节点 / 定时任务 / 事件与日志),复用已有的屏。
//   5. 「机器」(#618):节点所在每台机器的 CPU / 内存 / 磁盘水位(host-levels.ts 定规则,点一台进该机器的守护进程管理页;没有 daemon 时退回节点列表筛到它)。
// 概况横跨整屏。宽屏下方分两栏:左 = 机器 + 分组,右 = 操作 + 连接。
// 窄屏先放管理入口,避免机器列表把 Provider 等操作埋到页面底部。
// 机器放主栏:三根条要横向长度才读得出差别,右栏 ~440px 放三列条每列不到 100px。

/** 两栏的最小内容宽度(dp)。按本屏自身宽度判断,不按窗口 —— 桌面端它旁边还有侧栏。 */
export const WIDE_MIN = 760;
/** 分组默认显示的行数;更多的折叠在「全部 N 个分组」后面。 */
const GROUPS_COLLAPSED = 8;

// 「已连接多久」的起点按服务器地址记在模块里:切走再回到这一页不应该从零开始计时。
const connectedSinceByServer = new Map<string, number | null>();

export default function ServerScreen({
  cfg,
  onOpenLogs,
  onOpenAgents,
  onOpenNodes,
  onCreateNode,
  onOpenScheduled,
  onOpenProviders,
  onOpenUsage,
  onOpenSecrets,
  onOpenTokens,
  onOpenDaemon,
  onSwitchProfile,
  onAddServer,
  onBack,
}: {
  cfg: HubConfig;
  /** 事件与日志。 */
  onOpenLogs?: () => void;
  /** 点状态卡片 / 分组行:进 Agent 列表并带上筛选。 */
  onOpenAgents?: (filter: AgentListFilter) => void;
  /** 节点管理(不带筛选的列表)。 */
  onOpenNodes?: () => void;
  onCreateNode?: () => void;
  onOpenScheduled?: () => void;
  onOpenProviders?: () => void;
  onOpenUsage?: () => void;
  /** 手机 / 平板:密钥授权、密钥库(桌面在左侧栏,不传)。 */
  onOpenSecrets?: () => void;
  onOpenTokens?: () => void;
  /** 点机器行:这台机器上有 host_supervisor ⇒ 进守护进程管理页(与 Daemon 会话路由一致,传 alias)。 */
  onOpenDaemon?: (alias: string) => void;
  /** 有多个已保存的服务器时显示「切换服务器」(目前只有桌面端会存多个)。 */
  onSwitchProfile?: (profileId: string) => void | Promise<void>;
  onAddServer?: () => void;
  /** 手机:从 设置 → 服务器 推进来的二级页,左上角「‹」回设置(Vincent 2026-09-29 底部 tab 换成 任务)。宽屏 / 桌面不传。 */
  onBack?: () => void;
}) {
  const { t, language } = useTranslation();
  const [sessions, setSessions] = useState<Session[]>([]);
  const [version, setVersion] = useState<string | undefined>();
  const [reachable, setReachable] = useState<boolean | null>(null);
  const [failure, setFailure] = useState<string | null>(null);
  const [latency, setLatency] = useState<number | null>(null);
  const [since, setSince] = useState<number | null>(() => connectedSinceByServer.get(cfg.serverUrl) ?? null);
  const [refreshing, setRefreshing] = useState(false);
  const [retrying, setRetrying] = useState(false);
  const [loaded, setLoaded] = useState(false);
  const [width, setWidth] = useState(0);
  const [allGroups, setAllGroups] = useState(false);
  const [scopeOpen, setScopeOpen] = useState(false);
  const [copied, setCopied] = useState<string | null>(null);
  // #649:地址默认打码。只放在本屏的 state 里:离开这一屏(组件卸载)就回到打码;切服务器也收回。
  const [revealHost, setRevealHost] = useState(false);
  useEffect(() => { setRevealHost(false); }, [cfg.serverUrl]);
  const versionRef = useRef<string | undefined>(undefined);
  const loadSeqRef = useRef(0);
  useEffect(() => {
    loadSeqRef.current += 1;
    versionRef.current = undefined;
    setVersion(undefined);
    setLatency(null);
  }, [cfg.serverUrl]);
  const [profiles, setProfiles] = useState<HubProfile[]>([]);
  const [, setTick] = useState(0);
  // #618:全量 /api/status(带 host 遥测)。null = 还没读到 / 这个连接读不了(没有 network_id)。
  const [hostRows, setHostRows] = useState<Session[] | null>(null);
  const [allHosts, setAllHosts] = useState(false);
  // 「离线机器 N 台」折叠区默认收起。
  const [showOfflineHosts, setShowOfflineHosts] = useState(false);
  // host_supervisor daemon 列表:只用来给机器起显示名(daemon-alpha → alpha)。读不到 = 空,名字退回 hostname 规则。
  const [daemons, setDaemons] = useState<HostSupervisorDaemon[]>([]);

  const load = useCallback(async () => {
    const seq = ++loadSeqRef.current;
    const statusStarted = Date.now();
    // #5429: 与 /api/status 并行探测 /health，确保「已连接 刚刚」首帧即带上真实版本与 RTT，不闪「—」。
    const probePromise = probeHealth(cfg);
    let ok = false;
    let statusRttMs: number | null = null;
    try {
      const data = await fetchStatus(cfg);
      statusRttMs = Math.max(0, Date.now() - statusStarted);
      if (seq !== loadSeqRef.current) return;
      setSessions(data.sessions ?? []);
      setFailure(null);
      ok = true;
    } catch (e) {
      if (seq !== loadSeqRef.current) return;
      setFailure(describeFailure(e, language));
    }
    const probe = ok ? await probePromise : { ms: null, version: undefined };
    if (seq !== loadSeqRef.current) return;
    const metrics = resolveHubMetrics({
      ok,
      probe,
      statusRttMs,
      prevVersion: versionRef.current,
    });
    versionRef.current = metrics.version;
    setVersion(metrics.version);
    setLatency(metrics.latency);
    const next = nextConnectedSince(connectedSinceByServer.get(cfg.serverUrl) ?? null, ok, Date.now());
    connectedSinceByServer.set(cfg.serverUrl, next);
    setSince(next);
    setReachable(ok);
    setLoaded(true);
    setRefreshing(false);
    setRetrying(false);
    if (metrics.needLegacyVersion) {
      const legacy = await fetchServerVersion(cfg);
      if (seq === loadSeqRef.current && legacy) {
        versionRef.current = legacy;
        setVersion(legacy);
      }
    }
  }, [cfg, language]);

  usePoll(load, 10000, [load]);

  // 机器水位走全量投影(light 没有 host 字段),比列表轮询慢一档:心跳本身也不是秒级的,
  // 而全量正文在大网络上是 light 的 ~5 倍。读失败就保留上一份 —— 过期判定按心跳时间走,
  // 旧数会自己变灰并写「数据 N 分钟前」,不会被当成现在。
  const loadHosts = useCallback(async () => {
    if (!cfg.networkId) return;
    try {
      const data = await fetchNodeStatus(cfg);
      setHostRows(data.sessions ?? []);
    } catch {}
  }, [cfg]);
  usePoll(loadHosts, 30000, [loadHosts]);
  // daemon 很少增减,一分钟一次足够;读失败保留上一份。
  const loadDaemons = useCallback(async () => {
    try {
      const r = await fetchHostSupervisors(cfg);
      if (r.ok) setDaemons(r.daemons ?? []);
    } catch {}
  }, [cfg]);
  usePoll(loadDaemons, 60000, [loadDaemons]);

  // 「已连接 N 分钟」每分钟走一格,不必等下一次轮询。
  useEffect(() => {
    const t = setInterval(() => setTick(n => n + 1), 30_000);
    return () => clearInterval(t);
  }, []);

  useEffect(() => {
    if (!onSwitchProfile) return;
    let live = true;
    listHubProfiles().then(r => { if (live) setProfiles(r.profiles); }).catch(() => {});
    return () => { live = false; };
  }, [onSwitchProfile, cfg.profileId]);

  const copy = useCallback((key: string, value: string) => {
    void Clipboard.setStringAsync(value).then(() => {
      setCopied(key);
      setTimeout(() => setCopied(c => (c === key ? null : c)), 1500);
    }).catch(() => {});
  }, []);

  if (!loaded) {
    return (
      <View style={styles.center}>
        <ActivityIndicator color={colors.accent} />
      </View>
    );
  }

  const stats = summarize(sessions);
  const cards = statusCards(stats, language);
  const groups = groupHealth(sessions);
  const shownGroups = allGroups ? groups : groups.slice(0, GROUPS_COLLAPSED);
  const host = displayHubAddress(cfg.serverUrl, revealHost);
  const wide = width >= WIDE_MIN;
  const hasData = sessions.length > 0;
  // 折叠屏以实际内容宽度为准。手机上分母移到下方，四个筛选键仍然同一行。
  const showDenominator = width >= 600;
  const toneColor = { good: colors.running, fair: colors.blocked, slow: colors.blocked, unknown: colors.textMuted }[latencyTone(latency)];
  const otherProfiles = profiles.filter(p => p.profileId !== cfg.profileId);
  const retry = () => { setRetrying(true); void load(); };
  const { hosts, active: activeHosts, offline: offlineHosts, unreported } = hostLevels(hostRows ?? [], Date.now(), daemons, language);
  const shownHosts = allHosts ? activeHosts : activeHosts.slice(0, HOSTS_COLLAPSED);
  const openHost = (h: HostLevel) => {
    if (h.daemonAlias) onOpenDaemon?.(h.daemonAlias);
    else onOpenAgents?.({ host: h.hostname, aliases: h.aliases, hostLabel: h.displayName });
  };
  const hostPressable = !!(onOpenDaemon || onOpenAgents);

  const overview = (
    <View style={styles.overview} testID="server-overview">
      <View style={[styles.panel, styles.cardGrid]}>
        {cards.map((card, index) => (
          <Pressable
            key={card.key}
            testID={`server-card-${card.key}`}
            accessibilityRole="button"
            accessibilityLabel={`${card.label} ${card.value}${card.of != null ? ` / ${card.of}` : ''},${t('server.list')}`}
            disabled={!onOpenAgents}
            onPress={() => onOpenAgents?.(card.filter)}
            style={({ pressed }) => [styles.statCard, index > 0 && styles.columnDivider, pressed && styles.pressedRow]}
          >
            <View style={styles.statHead}>
              <View style={[styles.statDot, { backgroundColor: colors[card.tone] }]} />
              <Text dense style={styles.statLabel}>{card.label}</Text>
              {wide && onOpenAgents ? <Ionicons name="chevron-forward" size={14} color={colors.textMuted} /> : null}
            </View>
            <Text dense style={styles.statValueLine} numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.7}>
              <Text style={[styles.statValue, !showDenominator && styles.statValuePhone, card.key === 'error' && card.value > 0 && { color: colors.failed }]}>
                {hasData || reachable ? String(card.value) : '—'}
              </Text>
              {showDenominator && (hasData || reachable) && card.of != null ? <Text style={styles.statOf}>{` / ${card.of}`}</Text> : null}
            </Text>
          </Pressable>
        ))}
      </View>
      {hasData || reachable ? (
        <>
          <Pressable
            accessibilityRole="button"
            accessibilityState={{ expanded: scopeOpen }}
            testID="server-scope-toggle"
            onPress={() => setScopeOpen(v => !v)}
            style={({ pressed }) => [styles.scopeRow, pressed && styles.pressed]}
          >
            <Text style={styles.scopeSummary}>{t('server.summary', { total: stats.total, idle: stats.idle })}</Text>
            <Text style={styles.linkText}>{t('server.details')}</Text>
            <Ionicons name={scopeOpen ? 'chevron-up' : 'chevron-down'} size={13} color={colors.accent} />
          </Pressable>
          {scopeOpen ? (
            <Text style={styles.overviewScope} testID="server-overview-scope">
              {serverOverviewScopeNote(stats, language)}
            </Text>
          ) : null}
        </>
      ) : null}
    </View>
  );

  const hostPanel = hosts.length ? (
    <View style={styles.section}>
      <View style={styles.sectionHead}>
        <Text style={styles.sectionTitle}>{t('server.hosts')}</Text>
        <Text style={styles.sectionMeta} numberOfLines={2} testID="server-hosts-summary">
          {t('server.hostSummary', { online: activeHosts.length, offline: offlineHosts.length })}
          {unreported ? ' · ' + t('server.unreported', { n: unreported }) : ''}
        </Text>
      </View>
      <View style={styles.panel} testID="server-hosts">
        {wide && (shownHosts.length > 0 || showOfflineHosts) ? (
          <View style={[styles.hostRowWide, styles.hostTableHead]}>
            <Text style={[styles.hostNameCol, styles.meterLabel]}>{t('server.hostName')}</Text>
            <View style={styles.hostMetersWide}>
              {METERS.map(m => <Text key={m.key} style={[styles.meterColWide, styles.meterLabel]}>{t(m.label)}</Text>)}
            </View>
          </View>
        ) : null}
        {shownHosts.map((h, i) => (
          <HostRow key={h.hostname} host={h} wide={wide} first={i === 0} onPress={hostPressable ? () => openHost(h) : undefined} />
        ))}
        {activeHosts.length > HOSTS_COLLAPSED ? (
          <Pressable
            testID="server-hosts-toggle"
            onPress={() => setAllHosts(v => !v)}
            style={({ pressed }) => [styles.groupRow, styles.groupRowBorder, styles.groupMore, pressed && styles.pressedRow]}
          >
            <Text style={styles.linkText}>{allHosts ? t('server.collapse') : t('server.allHosts', { n: activeHosts.length })}</Text>
          </Pressable>
        ) : null}
        {offlineHosts.length ? (
          <Pressable
            testID="server-hosts-offline-toggle"
            accessibilityRole="button"
            accessibilityState={{ expanded: showOfflineHosts }}
            onPress={() => setShowOfflineHosts(v => !v)}
            style={({ pressed }) => [styles.groupRow, activeHosts.length > 0 && styles.groupRowBorder, pressed && styles.pressedRow]}
          >
            <Ionicons name="moon-outline" size={14} color={colors.textMuted} />
            <Text style={styles.offlineHostsLabel} numberOfLines={1}>{t('server.offlineHosts', { n: offlineHosts.length })}</Text>
            <Ionicons name={showOfflineHosts ? 'chevron-up' : 'chevron-down'} size={14} color={colors.textMuted} style={styles.offlineHostsChevron} />
          </Pressable>
        ) : null}
        {showOfflineHosts
          ? offlineHosts.map(h => (
            <HostRow key={h.hostname} host={h} wide={wide} first={false} onPress={hostPressable ? () => openHost(h) : undefined} />
          ))
          : null}
      </View>
    </View>
  ) : null;

  const groupPanel = groups.length ? (
    <View style={styles.section}>
      <View style={styles.sectionHead}>
        <Text style={styles.sectionTitle}>{t('server.groups')}</Text>
        <Text style={styles.sectionMeta}>{t('server.groupSummary', { n: groups.length })}</Text>
      </View>
      <View style={styles.panel} testID="server-groups">
        {shownGroups.map((g, i) => (
          <Pressable
            key={g.title}
            testID={`server-group-${g.title}`}
            accessibilityRole="button"
            accessibilityLabel={`${g.title} ${t('server.online', { online: g.online, total: g.total })}`}
            disabled={!onOpenAgents}
            onPress={() => onOpenAgents?.({ group: g.title })}
            style={({ pressed }) => [styles.groupRow, i > 0 && styles.groupRowBorder, pressed && styles.pressedRow]}
          >
            <Text style={styles.groupName} numberOfLines={1}>{g.title}</Text>
            <View style={styles.groupTrack}>
              {g.online > 0 ? (
                <View style={[styles.groupFill, { width: `${Math.max(2, Math.round(g.ratio * 100))}%`, backgroundColor: colors.running }]} />
              ) : null}
            </View>
            <Text style={styles.groupCount}>
              <Text style={styles.groupOnline}>{g.online}</Text>
              <Text>{`/${g.total}`}</Text>
            </Text>
          </Pressable>
        ))}
        {groups.length > GROUPS_COLLAPSED ? (
          <Pressable
            testID="server-groups-toggle"
            onPress={() => setAllGroups(v => !v)}
            style={({ pressed }) => [styles.groupRow, styles.groupRowBorder, styles.groupMore, pressed && styles.pressedRow]}
          >
            <Text style={styles.linkText}>{allGroups ? t('server.collapse') : t('server.allGroups', { n: groups.length })}</Text>
          </Pressable>
        ) : null}
      </View>
    </View>
  ) : null;

  const connection = (
    <View style={styles.section}>
      <View style={styles.sectionHead}>
        <Text style={styles.sectionTitle}>{t('server.connection')}</Text>
        <Text style={styles.sectionMeta} testID="server-version">{version ? 'v' + version : '—'}</Text>
      </View>
      <View style={styles.panel} testID="server-connection">
        <InfoRow
          icon="globe-outline"
          label={t('server.address')}
          value={host}
          testID="server-address"
          // 复制的永远是完整地址,和是否展开无关。
          onCopy={() => copy('host', cfg.serverUrl)}
          copied={copied === 'host'}
          revealed={revealHost}
          onToggleReveal={() => setRevealHost(v => !v)}
        />
        <InfoRow
          icon="git-network-outline"
          label={t('server.network')}
          value={compactId(cfg.networkId)}
          mono
          onCopy={cfg.networkId ? () => copy('net', cfg.networkId!) : undefined}
          copied={copied === 'net'}
        />
        <InfoRow
          icon="speedometer-outline"
          label={t('server.latency')}
          value={formatLatency(latency)}
          valueColor={latency == null ? undefined : toneColor}
          testID="server-latency"
        />
        <InfoRow
          icon="time-outline"
          label={t('server.uptime')}
          value={reachable ? formatDuration(since == null ? null : Date.now() - since, language) : '—'}
          last
        />
      </View>
    </View>
  );

  const actions = [
    { key: 'nodes', label: t('server.manageNodes'), icon: 'git-network-outline' as const, onPress: onOpenNodes },
    { key: 'create', label: t('server.create'), icon: 'add-circle-outline' as const, onPress: onCreateNode },
    { key: 'scheduled', label: t('nav.scheduled'), icon: 'time-outline' as const, onPress: onOpenScheduled },
    { key: 'providers', label: t('hubProvider.title'), icon: 'options-outline' as const, onPress: onOpenProviders },
    { key: 'secrets', label: t('hubToken.entryGrant'), icon: 'shield-checkmark-outline' as const, onPress: onOpenSecrets },
    { key: 'tokens', label: t('hubToken.entryVault'), icon: 'key-outline' as const, onPress: onOpenTokens },
    { key: 'usage', label: t('server.hub.usage'), icon: 'bar-chart-outline' as const, onPress: onOpenUsage },
  ].filter(a => a.onPress);

  const compactActions = width < 360 && language === 'en';
  const singleActions = actions.length % 2 === 1;
  const actionPanel = actions.length ? (
    <View style={styles.section}>
      <View style={styles.sectionHead}>
        <Text style={styles.sectionTitle}>{t('server.actions')}</Text>
      </View>
      <View style={[styles.panel, styles.actionGrid]}>
        {actions.map((a, index) => (
          <Pressable
            key={a.key}
            testID={`server-action-${a.key}`}
            accessibilityRole="button"
            accessibilityLabel={a.label}
            onPress={a.onPress}
            style={({ pressed }) => [
              styles.actionTile,
              compactActions && styles.actionTileCompact,
              singleActions && index === actions.length - 1 && styles.actionSingle,
              index >= 2 && styles.groupRowBorder,
              index % 2 === 1 && styles.columnDivider,
              pressed && styles.pressedRow,
            ]}
          >
            <Ionicons name={a.icon} size={18} color={colors.accent} />
            <Text dense style={[styles.actionLabel, compactActions && styles.actionLabelCompact]}>{a.label}</Text>
          </Pressable>
        ))}
      </View>
    </View>
  ) : null;

  const switcher = onSwitchProfile && otherProfiles.length ? (
    <View style={styles.section}>
      <View style={styles.sectionHead}>
        <Text style={styles.sectionTitle}>{t('server.switch')}</Text>
      </View>
      <View style={styles.panel} testID="server-switch">
        {otherProfiles.map((p, i) => (
          <Pressable
            key={p.profileId}
            accessibilityRole="button"
            onPress={() => { void onSwitchProfile(p.profileId); }}
            style={({ pressed }) => [styles.groupRow, i > 0 && styles.groupRowBorder, pressed && styles.pressedRow]}
          >
            <Ionicons name="server-outline" size={16} color={colors.textSecondary} />
            <View style={{ flex: 1, minWidth: 0 }}>
              <Text style={styles.profileHost} numberOfLines={1}>{p.displayName || maskHubAddress(p.serverUrl.replace(/^https?:\/\//, '').replace(/\/$/, ''))}</Text>
              <Text style={styles.profileUser} numberOfLines={1}>{p.username}{p.requiresReauth ? ' · ' + t('server.reauth') : ''}</Text>
            </View>
            <Ionicons name="swap-horizontal" size={16} color={colors.textMuted} />
          </Pressable>
        ))}
        {onAddServer ? (
          <Pressable onPress={onAddServer} style={({ pressed }) => [styles.groupRow, styles.groupRowBorder, styles.groupMore, pressed && styles.pressedRow]}>
            <Text style={styles.linkText}>{t('server.add')}</Text>
          </Pressable>
        ) : null}
      </View>
    </View>
  ) : null;

  return (
    <ScrollView
      style={styles.root}
      contentContainerStyle={[styles.content, wide && styles.contentWide]}
      onLayout={(e: LayoutChangeEvent) => setWidth(e.nativeEvent.layout.width)}
      refreshControl={
        <RefreshControl
          refreshing={refreshing}
          onRefresh={() => {
            setRefreshing(true);
            void load();
          }}
          tintColor={colors.accent}
        />
      }
    >
      <View style={styles.header} testID="server-header">
        {onBack ? (
          <Pressable onPress={onBack} hitSlop={8} accessibilityRole="button" accessibilityLabel={t('server.backSettings')} testID={PANE_BACK_TEST_ID} style={({ pressed }) => pressed && styles.pressed}>
            <Ionicons name="chevron-back" size={24} color={colors.text} />
          </Pressable>
        ) : null}
        <Text style={styles.title}>Hub</Text>
        <View style={styles.pill} testID="server-status-pill">
          <View style={[styles.dot, { backgroundColor: reachable ? colors.running : colors.failed }]} />
          <Text dense style={[styles.pillText, !reachable && styles.pillFailure]}>{t(reachable ? 'server.connected' : 'server.failed')}</Text>
        </View>
        {onOpenLogs ? (
          <Pressable
            testID="server-action-logs"
            accessibilityRole="button"
            accessibilityLabel={t('server.logs')}
            onPress={onOpenLogs}
            style={({ pressed }) => [styles.logsBtn, pressed && styles.pressed]}
          >
            <Ionicons name="pulse-outline" size={17} color={colors.accent} />
            <Text dense style={styles.logsText}>{t(width >= (language === 'en' ? 460 : 360) ? 'server.logs' : 'server.shortLogs')}</Text>
          </Pressable>
        ) : null}
      </View>

      {reachable === false ? (
        <View style={styles.failBox} testID="server-disconnected">
          <Ionicons name="alert-circle" size={18} color={colors.failed} />
          <View style={{ flex: 1, minWidth: 0 }}>
            <Text style={styles.failTitle}>{t('server.disconnected')}</Text>
            <Text style={styles.failReason}>{failure ?? t('server.unreachable')}</Text>
            {hasData ? <Text style={styles.failHint}>{t('server.lastKnown')}</Text> : null}
          </View>
          <Pressable
            testID="server-retry"
            accessibilityRole="button"
            onPress={retry}
            disabled={retrying}
            style={({ pressed }) => [styles.retryBtn, (pressed || retrying) && styles.pressed]}
          >
            {retrying ? <ActivityIndicator size="small" color={colors.onAccent} /> : <Text style={styles.retryText}>{t('server.retry')}</Text>}
          </Pressable>
        </View>
      ) : null}
      {overview}
      {wide ? (
        <View style={styles.columns} testID="server-two-column">
          <View style={styles.colMain}>
            {hostPanel}
            {groupPanel}
          </View>
          <View style={styles.colSide}>
            {actionPanel}
            {connection}
            {switcher}
          </View>
        </View>
      ) : (
        <View testID="server-one-column">
          {actionPanel}
          {connection}
          {switcher}
          {hostPanel}
          {groupPanel}
        </View>
      )}
    </ScrollView>
  );
}

const METERS = [
  { key: 'cpu', label: 'server.cpu' },
  { key: 'mem', label: 'server.mem' },
  { key: 'disk', label: 'server.disk' },
] as const;

/**
 * 水位条配色(看板「app 机器水位条配色太丑」,Vincent 2026-10-06「改成那个蓝色,我们蓝色主题的」):
 *   正常 = 主题强调色 accent(晴蓝),轨道 = 强调色的浅底 tonalBg —— 不再是深绿条 + 中性灰轨道。
 *   警告 / 危险仍用主题的 blocked / failed,但向卡片底色淡一档(HOST_ALERT_SOFTEN),
 *   跟晴蓝站在同一亮度上,不再是「泥橙」。全部从主题 token 推出,不写死色值;深浅色各自跟着换。
 *   过期的机器:条灰、轨道也退回中性灰(subtleFill)—— 蓝轨道只给「现在」的数。
 */
const HOST_ALERT_SOFTEN = 0.22;
function toneColor(tone: LevelTone, stale: boolean): string | undefined {
  if (stale) return colors.textMuted;
  if (tone === 'ok') return colors.accent;
  if (tone === 'warn') return mixHex(colors.blocked, colors.card, HOST_ALERT_SOFTEN);
  // 2026-11-19 admin「一眼全是红」：机器忙不是故障，满载也用琥珀色；红色只留给真出错（节点异常 / 连接失败）。
  if (tone === 'danger') return mixHex(colors.blocked, colors.card, 0.05);
  return undefined;
}

/** 一根水位条。缺数据 = 只有轨道(不画 0% 的条);过期 = 灰色。 */
function MeterBar({ meter, stale, testID, grow }: { meter: Meter; stale: boolean; testID: string; grow?: boolean }) {
  const fill = toneColor(meter.tone, stale);
  return (
    <View style={[styles.meterTrack, stale && styles.meterTrackStale, grow && styles.meterTrackGrow]} testID={testID}>
      {meter.pct != null && fill ? (
        <View style={[styles.meterFill, { width: `${Math.max(2, Math.round(meter.pct))}%`, backgroundColor: fill }, stale && styles.meterFillStale]} />
      ) : null}
    </View>
  );
}

/**
 * 一台机器。宽屏:左边固定宽的名字列,右边三列等宽(CPU / 内存 / 磁盘),每列「标签 … 百分比」/ 条 / 细节。
 * 窄屏:名字一行,下面三行「标签 | 条 | 百分比 · 细节」,标签列定宽 —— 两种布局里条的左边缘逐行对齐。
 */
function HostRow({ host: h, wide, first, onPress }: { host: HostLevel; wide: boolean; first: boolean; onPress?: () => void }) {
  const { t } = useTranslation();
  const pctColor = (m: Meter) => (h.stale ? colors.textMuted : m.tone === 'danger' ? colors.blocked : colors.text);
  // 完整 hostname:桌面悬停出提示条;手机点名字展开第二行(灰字)。显示名 = hostname 时都不需要。
  const [hovered, setHovered] = useState(false);
  const [expanded, setExpanded] = useState(false);
  const nameText = (
    <Text style={[styles.hostName, h.stale && styles.hostNameStale]} numberOfLines={1} testID={`server-host-name-${h.hostname}`}>{h.displayName}</Text>
  );
  const nameLine = (
    <View style={styles.hostNameLine}>
      {h.alert ? <View style={styles.alertDot} testID={`server-host-alert-${h.hostname}`} accessibilityLabel={t('server.alert')} /> : null}
      {h.renamed ? (
        <Pressable
          testID={`server-host-namebtn-${h.hostname}`}
          accessibilityRole="button"
          accessibilityLabel={t('server.fullHost', { name: h.hostname })}
          onPress={wide ? onPress : () => setExpanded(v => !v)}
          onHoverIn={() => setHovered(true)}
          onHoverOut={() => setHovered(false)}
          hitSlop={4}
          style={styles.hostNameBtn}
        >
          {nameText}
          {!wide ? <Ionicons name={expanded ? 'chevron-up' : 'chevron-down'} size={12} color={colors.textMuted} /> : null}
        </Pressable>
      ) : nameText}
      {wide && hovered && h.renamed ? (
        <View style={styles.hostTip} pointerEvents="none" testID={`server-host-tip-${h.hostname}`}>
          <Text style={styles.hostTipText} numberOfLines={1}>{h.hostname}</Text>
        </View>
      ) : null}
    </View>
  );
  const counts = (
    <Text style={styles.hostNodes} numberOfLines={1} testID={`server-host-count-${h.hostname}`}>
      <Text style={styles.groupOnline}>{t('server.hostOnline', { n: h.online })}</Text>
      <Text>{' · ' + t('server.hostTotal', { n: h.total })}</Text>
    </Text>
  );
  const staleTag = h.staleLabel ? (
    <View style={styles.staleTag} testID={`server-host-stale-${h.hostname}`}>
      <Ionicons name="time-outline" size={11} color={colors.textMuted} />
      <Text style={styles.staleText} numberOfLines={1}>{h.staleLabel}</Text>
    </View>
  ) : null;
  const name = wide ? (
    <View style={styles.hostNameCol}>
      {nameLine}
      {counts}
      {staleTag}
    </View>
  ) : (
    <View style={styles.hostHeadPhoneWrap}>
      <View style={styles.hostHeadPhone}>
        {nameLine}
        <View style={styles.hostHeadPhoneMeta}>
          {staleTag}
          {counts}
        </View>
      </View>
      {expanded && h.renamed ? (
        <Text style={styles.hostFullName} numberOfLines={1} selectable testID={`server-host-full-${h.hostname}`}>{h.hostname}</Text>
      ) : null}
    </View>
  );
  const a11y = [
    h.renamed ? `${h.displayName} (${h.hostname})` : h.displayName,
    h.alert ? t('server.alert') : null,
    t('server.hostCount', { online: h.online, total: h.total }),
    ...METERS.map(m => `${t(m.label)} ${h[m.key].value}`),
    h.staleLabel,
    t(h.daemonAlias ? 'server.viewDaemon' : 'server.viewNodes'),
  ].filter(Boolean).join(' · ');
  return (
    <Pressable
      testID={`server-hostrow-${h.hostname}`}
      accessibilityRole="button"
      accessibilityLabel={a11y}
      disabled={!onPress}
      onPress={onPress}
      style={({ pressed }) => [wide ? styles.hostRowWide : styles.hostRowPhone, !first && styles.groupRowBorder, pressed && styles.pressedRow, hovered && styles.hostRowRaised]}
    >
      {name}
      {wide ? (
        <View style={styles.hostMetersWide}>
          {METERS.map(m => (
            <View key={m.key} style={styles.meterColWide}>
              <View style={styles.meterHead}>
                <MeterBar grow meter={h[m.key]} stale={h.stale} testID={`server-host-bar-${m.key}-${h.hostname}`} />
                <Text dense style={[styles.meterPct, styles.meterPctWide, { color: pctColor(h[m.key]) }]}>{h[m.key].value}</Text>
              </View>
              {/* #5429:宽屏一行三列,「load 33.16 / 16 核」放不下时以前截成「16...」丢了单位;允许折到第二行。 */}
              <Text style={styles.meterDetail} numberOfLines={2} testID={`server-host-detail-${m.key}-${h.hostname}`}>{h[m.key].detail}</Text>
            </View>
          ))}
        </View>
      ) : (
        <View style={styles.hostMetersPhone}>
          {METERS.map(m => (
            <View key={m.key} style={styles.meterLinePhone}>
              <Text style={styles.meterLabelPhone}>{t(m.label)}</Text>
              <MeterBar meter={h[m.key]} stale={h.stale} grow testID={`server-host-bar-${m.key}-${h.hostname}`} />
              {/* #5429: 手机单列窄屏同样允许折两行，避免「load 33.16 / 16 核」截断丢掉「核」字。 */}
              <Text style={styles.meterValuePhone} numberOfLines={2} testID={`server-host-detail-${m.key}-${h.hostname}`}>
                <Text style={[styles.meterPct, { color: pctColor(h[m.key]) }]}>{h[m.key].value}</Text>
                {h[m.key].detail !== '—' ? <Text style={styles.meterDetailInline}>{`  ${h[m.key].detail}`}</Text> : null}
              </Text>
            </View>
          ))}
        </View>
      )}
    </Pressable>
  );
}

function InfoRow({ icon, label, value, onCopy, copied, mono, valueColor, last, testID, revealed, onToggleReveal }: {
  icon: keyof typeof Ionicons.glyphMap;
  label: string;
  value: string;
  onCopy?: () => void;
  copied?: boolean;
  /** #649:有它就在值后面放一个眼睛按钮(打码 ↔ 完整)。 */
  revealed?: boolean;
  onToggleReveal?: () => void;
  mono?: boolean;
  valueColor?: string;
  last?: boolean;
  testID?: string;
}) {
  const { t } = useTranslation();
  const body = (
    <>
      <Ionicons name={icon} size={15} color={colors.textMuted} />
      <Text style={styles.rowLabel}>{label}</Text>
      <Text
        testID={testID}
        style={[styles.rowValue, mono && styles.mono, valueColor ? { color: valueColor } : null]}
        numberOfLines={1}
      >
        {value}
      </Text>
      {onToggleReveal ? (
        <Pressable
          testID={testID ? `${testID}-reveal` : undefined}
          accessibilityRole="button"
          accessibilityLabel={t(revealed ? 'server.hideField' : 'server.showField', { field: label })}
          accessibilityState={{ selected: !!revealed }}
          hitSlop={8}
          onPress={onToggleReveal}
          style={({ pressed }) => [styles.revealBtn, pressed && styles.pressed]}
        >
          <Ionicons name={revealed ? 'eye-off-outline' : 'eye-outline'} size={15} color={colors.accent} />
        </Pressable>
      ) : null}
      {onCopy ? (
        <Ionicons name={copied ? 'checkmark' : 'copy-outline'} size={14} color={copied ? colors.running : colors.textMuted} />
      ) : null}
    </>
  );
  return onCopy ? (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={t('server.copyField', { field: label })}
      onPress={onCopy}
      style={({ pressed }) => [styles.row, !last && styles.rowBorder, pressed && styles.pressedRow]}
    >
      {body}
    </Pressable>
  ) : (
    <View style={[styles.row, !last && styles.rowBorder]}>{body}</View>
  );
}

const makeStyles = () =>
  StyleSheet.create({
    root: { flex: 1, backgroundColor: colors.bg },
    content: { paddingHorizontal: spacing.lg, paddingTop: spacing.sm, paddingBottom: spacing.xl, width: '100%', maxWidth: 720, alignSelf: 'center' },
    // 两栏:整体上限 1180,再宽就留白居中,不让「地址」和它的值隔着半个屏。
    contentWide: { maxWidth: 1180, paddingHorizontal: spacing.xl, paddingTop: spacing.md },
    center: { flex: 1, alignItems: 'center', justifyContent: 'center', backgroundColor: colors.bg },
    pressed: { opacity: 0.7 },
    pressedRow: { backgroundColor: colors.rowHover },

    header: { flexDirection: 'row', alignItems: 'center', minHeight: 44, gap: spacing.md, marginBottom: spacing.sm },
    title: { color: colors.text, fontSize: type.heading, fontWeight: weight.strong },
    pill: { flexDirection: 'row', alignItems: 'center', gap: 6 },
    dot: { width: 7, height: 7, borderRadius: radius.pill },
    pillText: { color: colors.textSecondary, fontSize: type.small, fontWeight: weight.medium },
    pillFailure: { color: colors.failed },
    logsBtn: { marginLeft: 'auto', minHeight: 44, flexDirection: 'row', alignItems: 'center', gap: 6 },
    logsText: { color: colors.accent, fontSize: type.body, fontWeight: weight.medium },

    columns: { flexDirection: 'row', alignItems: 'flex-start', gap: spacing.xl },
    colMain: { flex: 3, minWidth: 0 },
    colSide: { flex: 2, minWidth: 0 },

    section: { marginBottom: spacing.lg },
    sectionHead: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm, marginBottom: spacing.sm },
    sectionTitle: { color: colors.text, fontSize: type.body, fontWeight: weight.strong },
    sectionMeta: { color: colors.textMuted, fontSize: type.caption, marginLeft: 'auto', flexShrink: 1, textAlign: 'right' },
    panel: { backgroundColor: colors.card, borderRadius: radius.surface, overflow: 'hidden', ...elevated('raised') },

    overview: { marginBottom: spacing.sm },
    cardGrid: { flexDirection: 'row', paddingVertical: spacing.sm },
    statCard: { flex: 1, minWidth: 0, alignItems: 'center', justifyContent: 'center', paddingVertical: spacing.xs },
    columnDivider: { borderLeftColor: colors.border, borderLeftWidth: StyleSheet.hairlineWidth },
    statHead: { flexDirection: 'row', alignItems: 'center', gap: 5 },
    statDot: { width: 6, height: 6, borderRadius: radius.pill },
    statLabel: { color: colors.textSecondary, fontSize: type.small, fontWeight: weight.medium },
    statValueLine: { marginTop: 2, maxWidth: '100%' },
    statValue: { color: colors.text, fontSize: 24, fontWeight: weight.strong, fontVariant: ['tabular-nums'] },
    statValuePhone: { fontSize: type.heading },
    statOf: { color: colors.textMuted, fontSize: type.body, fontWeight: weight.regular },
    scopeRow: { flexDirection: 'row', alignItems: 'center', minHeight: 40, gap: spacing.xs },
    scopeSummary: { flex: 1, color: colors.textMuted, fontSize: type.small, fontVariant: ['tabular-nums'] },
    overviewScope: { color: colors.textSecondary, fontSize: type.small, lineHeight: 19, marginBottom: spacing.md, fontVariant: ['tabular-nums'] },

    groupRow: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: spacing.md,
      paddingHorizontal: spacing.md,
      minHeight: 44,
      paddingVertical: spacing.sm,
    },
    groupRowBorder: { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colors.border },
    groupName: { color: colors.text, fontSize: type.body, width: 88 },
    groupTrack: { flex: 1, height: 6, borderRadius: radius.pill, backgroundColor: colors.subtleFill, overflow: 'hidden' },
    groupFill: { height: 6, borderRadius: radius.pill },
    groupCount: { color: colors.textMuted, fontSize: type.small, minWidth: 52, textAlign: 'right', fontVariant: ['tabular-nums'] },
    groupOnline: { color: colors.text, fontWeight: weight.medium },
    groupMore: { justifyContent: 'center' },
    hostRowWide: { flexDirection: 'row', alignItems: 'center', gap: spacing.md, paddingHorizontal: spacing.md, paddingVertical: spacing.md },
    hostTableHead: { paddingVertical: spacing.sm, backgroundColor: colors.subtleFill },
    hostRowPhone: { paddingHorizontal: spacing.md, paddingVertical: spacing.md, gap: spacing.sm },
    hostNameCol: { width: 114, gap: 2, zIndex: 2 },
    hostRowRaised: { zIndex: 5 },
    hostNameLine: { flexDirection: 'row', alignItems: 'center', gap: 6, minWidth: 0, flexShrink: 1 },
    hostNameBtn: { flexDirection: 'row', alignItems: 'center', gap: 2, minWidth: 0, flexShrink: 1 },
    alertDot: { width: 7, height: 7, borderRadius: radius.pill, backgroundColor: colors.blocked, flexShrink: 0 },
    // 提示条落在名字下方(盖住「N 在线」那行),不出这一行的上下边界 —— 面板 overflow:hidden 会裁掉出界的部分。
    hostTip: { position: 'absolute', top: '100%', left: 0, marginTop: 2, paddingHorizontal: 8, paddingVertical: 3, borderRadius: radius.item, backgroundColor: colors.railTooltipBg, zIndex: 40 },
    hostTipText: { color: colors.railTooltipText, fontSize: 12, lineHeight: 16 },
    hostHeadPhoneWrap: { gap: 2 },
    hostHeadPhone: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
    hostHeadPhoneMeta: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm, marginLeft: 'auto', flexShrink: 0 },
    hostFullName: { color: colors.textMuted, fontSize: type.caption, fontVariant: ['tabular-nums'] },
    offlineHostsLabel: { color: colors.textSecondary, fontSize: type.small, flexShrink: 1 },
    offlineHostsChevron: { marginLeft: 'auto' },
    hostName: { color: colors.text, fontSize: type.body, fontWeight: weight.medium, flexShrink: 1 },
    hostNameStale: { color: colors.textSecondary },
    hostNodes: { color: colors.textMuted, fontSize: type.small, fontVariant: ['tabular-nums'] },
    staleTag: { flexDirection: 'row', alignItems: 'center', gap: 3, alignSelf: 'flex-start', paddingHorizontal: 6, height: 18, borderRadius: radius.pill, backgroundColor: colors.subtleFill },
    staleText: { color: colors.textMuted, fontSize: type.caption },
    hostMetersWide: { flex: 1, minWidth: 0, flexDirection: 'row', gap: spacing.md },
    meterColWide: { flex: 1, flexBasis: 0, minWidth: 0, gap: 4 },
    meterHead: { flexDirection: 'row', alignItems: 'center', gap: spacing.xs },
    meterLabel: { color: colors.textSecondary, fontSize: type.small },
    meterPctWide: { minWidth: 33, textAlign: 'right' },
    meterPct: { fontSize: type.small, fontWeight: weight.medium, fontVariant: ['tabular-nums'] },
    meterDetail: { color: colors.textMuted, fontSize: type.caption, fontVariant: ['tabular-nums'] },
    meterTrackGrow: { flex: 1, minWidth: 0 },
    meterTrack: { height: 6, borderRadius: radius.pill, backgroundColor: colors.tonalBg, overflow: 'hidden' },
    meterTrackStale: { backgroundColor: colors.subtleFill },
    meterFill: { height: 6, borderRadius: radius.pill },
    meterFillStale: { opacity: 0.55 },
    hostMetersPhone: { gap: 6 },
    meterLinePhone: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm, minHeight: 20 },
    meterLabelPhone: { color: colors.textSecondary, fontSize: type.small, width: 32 },
    meterValuePhone: { width: 156, textAlign: 'right', fontVariant: ['tabular-nums'] },
    meterDetailInline: { color: colors.textMuted, fontSize: type.caption, fontWeight: weight.regular },
    linkText: { color: colors.accent, fontSize: type.small, fontWeight: weight.medium },

    row: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm, paddingHorizontal: spacing.md, minHeight: 44 },
    rowBorder: { borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: colors.border },
    rowLabel: { color: colors.textSecondary, fontSize: type.body, minWidth: 52 },
    rowValue: { flex: 1, color: colors.text, fontSize: type.body, textAlign: 'right' },
    revealBtn: { paddingHorizontal: 2, alignItems: 'center', justifyContent: 'center' },
    mono: { fontFamily: 'monospace', fontSize: type.small },

    failBox: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: spacing.sm,
      padding: spacing.md,
      borderRadius: radius.control,
      marginBottom: spacing.md,
      backgroundColor: colors.subtleFill,
    },
    failTitle: { color: colors.failed, fontSize: type.body, fontWeight: weight.strong },
    failReason: { color: colors.text, fontSize: type.small, marginTop: 2 },
    failHint: { color: colors.textMuted, fontSize: type.caption, marginTop: 2 },
    retryBtn: { ...buttonStyle('primary'), minWidth: 56 },
    retryText: { ...buttonTextStyle('primary') },

    actionGrid: { flexDirection: 'row', flexWrap: 'wrap' },
    actionTile: {
      flexBasis: '50%',
      flexGrow: 1,
      flexDirection: 'row',
      alignItems: 'center',
      gap: spacing.sm,
      paddingHorizontal: spacing.md,
      paddingVertical: spacing.sm,
      minHeight: 48,
    },
    actionTileCompact: { paddingHorizontal: spacing.sm, gap: spacing.xs },
    actionLabelCompact: { fontSize: type.body - 1 },
    actionSingle: { flexBasis: '100%' },
    actionLabel: { flexShrink: 1, color: colors.text, fontSize: type.body, fontWeight: weight.medium },

    profileHost: { color: colors.text, fontSize: type.body },
    profileUser: { color: colors.textMuted, fontSize: type.caption, marginTop: 1 },
  });

let styles = makeStyles();
onThemeChange(() => {
  styles = makeStyles();
});
