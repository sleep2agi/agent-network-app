// The Hub daemon entry is read-only. Opening a server still uses openDaemonFromHub(alias).
import { useCallback, useEffect, useRef, useState } from 'react';
import { ActivityIndicator, Pressable, ScrollView, StyleSheet, View } from 'react-native';
import { Text, TextInput } from './ui-text';
import { Ionicons } from './icons';
import { fetchHostSupervisors, fetchHubNodes, type HubConfig } from './api';
import {
  daemonAttention, daemonEntryTarget, daemonFleet, daemonPresenceKey, heartbeatLabel, indexDaemonChildren,
  type DaemonEntryChoice, type DaemonEntryTarget, type DaemonFilter,
} from './daemon-entry';
import { useTranslation } from './i18n-react';
import './i18n-daemon';
import './i18n-chat';
import { PANE_BACK_TEST_ID, paneShowsBack } from './pane-header';
import { colors, onThemeChange, radius, spacing, type, weight } from './theme';
import { buttonStyle, buttonTextStyle } from './elevation';
import { usePoll } from './usePoll';

type ViewState = { kind: 'loading' } | DaemonEntryTarget;
const filters: DaemonFilter[] = ['all', 'online', 'offline', 'unknown'];

export default function HubDaemonEntryScreen({
  cfg, onOpenDaemon, onBack, desktop = false,
}: {
  cfg: HubConfig;
  onOpenDaemon: (alias: string) => void;
  onBack: () => void;
  desktop?: boolean;
}) {
  const { t } = useTranslation();
  const openRef = useRef(onOpenDaemon);
  openRef.current = onOpenDaemon;
  const [view, setView] = useState<ViewState>({ kind: 'loading' });
  const [children, setChildren] = useState<ReturnType<typeof indexDaemonChildren>>(() => new Map());
  const [refreshing, setRefreshing] = useState(false);
  const [notice, setNotice] = useState('');
  const [query, setQuery] = useState('');
  const [filter, setFilter] = useState<DaemonFilter>('all');
  const [width, setWidth] = useState(0);
  const [focused, setFocused] = useState(false);
  const [now, setNow] = useState(Date.now);
  const wide = width >= 780;
  const showBack = paneShowsBack(desktop);
  const request = useRef(0);
  const busy = useRef(false);
  const listed = useRef(false);

  useEffect(() => {
    listed.current = false;
    busy.current = false;
    setView({ kind: 'loading' });
    setChildren(new Map());
    setQuery('');
    setFilter('all');
    setNotice('');
    return () => { request.current++; };
  }, [cfg]);

  const load = useCallback(async () => {
    if (busy.current) return;
    const id = ++request.current;
    busy.current = true;
    setRefreshing(true);
    try {
      const result = await fetchHostSupervisors(cfg);
      if (id !== request.current) return;
      // A poll while searching must not navigate, even if only one server remains.
      const target = daemonEntryTarget(result, !listed.current);
      if (target.kind === 'open') {
        openRef.current(target.alias);
        return;
      }
      if (target.kind === 'error' && listed.current) {
        setNotice('daemon.entry.stale');
        return;
      }
      setNow(Date.now());
      setView(target);
      setNotice('');
      if (target.kind !== 'choose') {
        setChildren(new Map());
        return;
      }
      listed.current = true;
      // Render immediately. One scoped light read supplies every row, never one request per host.
      const nodes = await fetchHubNodes(cfg, { light: true }).catch(() => null);
      if (id !== request.current) return;
      setChildren(indexDaemonChildren(nodes?.nodes ?? []));
      if (!nodes) setNotice('daemon.entry.childrenFailed');
    } finally {
      if (id === request.current) {
        busy.current = false;
        setRefreshing(false);
      }
    }
  }, [cfg]);
  usePoll(load, 30_000, [load]);

  const rows = view.kind === 'choose' ? view.daemons : [];
  const { counts, matches } = daemonFleet(rows, children, filter, query);
  const reset = () => { setQuery(''); setFilter('all'); };
  const note = view.kind === 'missing' ? t('daemon.entry.missing')
    : view.kind === 'unsupported' ? t('daemon.entry.unsupported') : t('daemon.entry.error');

  const renderRow = (row: DaemonEntryChoice, i: number) => {
    const status = t('daemon.entry.' + daemonPresenceKey(row));
    const version = row.version ? row.version.replace(/^v(?=\d)/, '') : '—';
    const age = heartbeatLabel(row.lastSeen, now, t);
    const n = children.get(row.id ?? '')?.length;
    const managed = n == null ? null : n === 1 ? t('daemon.entry.node') : t('daemon.entry.nodes', { n });
    const host = row.hostname !== row.alias ? row.hostname : null;
    const attention = daemonAttention(row, children.get(row.id ?? ''), t);
    const presence = (
      <View style={styles.presence}>
        <View style={[styles.dot, { backgroundColor: row.online ? colors.running : colors.textMuted }]} />
        <Text style={styles.status}>{status}</Text>
      </View>
    );
    return (
      <Pressable
        key={row.id ?? row.alias}
        testID={`hub-daemon-entry-${row.alias}`}
        accessibilityRole="button"
        accessibilityLabel={[row.alias, host, status, attention, managed, t('daemon.entry.version') + ' ' + version,
          t('daemon.entry.heartbeat') + ' ' + age].filter(Boolean).join(', ')}
        accessibilityHint={t('daemon.entry.inspect')}
        onPress={() => onOpenDaemon(row.alias)}
        style={({ pressed, hovered, focused: hasFocus }: any) => [styles.row, !wide && styles.narrowRow,
          (wide || i > 0) && styles.rule, hovered && styles.hover, pressed && styles.pressed, hasFocus && styles.active]}
      >
        <View style={styles.host}>
          {wide ? (
            <View style={[styles.icon, row.online && styles.onlineIcon]}>
              <Ionicons name="server-outline" size={18} color={row.online ? colors.accent : colors.textSecondary} />
            </View>
          ) : null}
          <View style={styles.names}>
            <View style={styles.nameLine}>
              <Text style={styles.name} numberOfLines={1} ellipsizeMode="middle">{row.alias}</Text>
              {!wide ? presence : null}
            </View>
            {host ? <Text style={styles.meta} numberOfLines={1} ellipsizeMode="middle">{host}</Text> : null}
            {!wide ? (
              <View style={styles.compactFacts} testID={`daemon-meta-${row.alias}`}>
                {managed ? <Text style={styles.meta}>{managed}</Text> : null}
                {row.version ? <Text style={styles.meta} numberOfLines={1} ellipsizeMode="middle">{version}</Text> : null}
                {age !== '—' ? <Text style={styles.meta}>{age}</Text> : null}
              </View>
            ) : null}
            {attention ? <Text style={styles.attention} testID={`daemon-attention-${row.alias}`}>{attention}</Text> : null}
          </View>
        </View>
        {wide ? (
          <>
            <View style={styles.stateCell}>{presence}</View>
            <Text style={[styles.cell, styles.countCell]}>{n ?? '—'}</Text>
            <Text style={[styles.cell, styles.versionCell]} numberOfLines={1} ellipsizeMode="middle">{version}</Text>
            <Text style={[styles.cell, styles.timeCell]} numberOfLines={1}>{age}</Text>
          </>
        ) : null}
        <Ionicons name="chevron-forward" size={16} color={colors.textSecondary} />
      </Pressable>
    );
  };

  return (
    <View testID="hub-daemon-entry" style={styles.root} onLayout={e => setWidth(e.nativeEvent.layout.width)}>
      <View style={styles.header}>
        {showBack ? (
          <Pressable testID={PANE_BACK_TEST_ID} accessibilityRole="button" accessibilityLabel={t('chat.back')}
            onPress={onBack} hitSlop={8} style={styles.iconButton}>
            <Ionicons name="chevron-back" size={22} color={colors.text} />
          </Pressable>
        ) : null}
        <Text style={styles.title} numberOfLines={1}>{t('server.integrations.daemon')}</Text>
        <Pressable testID="hub-daemon-refresh" accessibilityRole="button" accessibilityLabel={t('daemon.mgmt.refresh')}
          disabled={refreshing} onPress={() => void load()} style={({ pressed }) => [styles.refresh, pressed && styles.pressed]}>
          {refreshing ? <ActivityIndicator size="small" color={colors.accent} /> :
            <Ionicons name="refresh-outline" size={17} color={colors.textSecondary} />}
          <Text style={styles.status}>{t('daemon.mgmt.refresh')}</Text>
        </Pressable>
      </View>
      {view.kind === 'loading' ? (
        <View style={styles.center}>
          <ActivityIndicator color={colors.accent} />
          <Text style={styles.meta}>{t('daemon.entry.loading')}</Text>
        </View>
      ) : view.kind !== 'choose' ? (
        <View style={styles.center}>
          <Text style={styles.message}>{note}</Text>
          <Pressable testID="hub-daemon-entry-retry" accessibilityRole="button" disabled={refreshing}
            onPress={() => void load()} style={buttonStyle('primary')}>
            <Text style={buttonTextStyle('primary')}>{t('daemon.mgmt.retry')}</Text>
          </Pressable>
        </View>
      ) : (
        <ScrollView style={styles.scroll} contentContainerStyle={styles.inner} keyboardShouldPersistTaps="handled">
          <View style={[styles.tools, wide && styles.toolsWide]}>
            <View style={styles.filters}>
              {filters.map(key => {
                if (key === 'unknown' && !counts.unknown && filter !== key) return null;
                const active = key === filter;
                return (
                  <Pressable key={key} testID={`daemon-filter-${key}`} accessibilityRole="button"
                    accessibilityState={{ selected: active }} onPress={() => setFilter(key)}
                    style={({ pressed }) => [styles.filter, active && styles.active, pressed && styles.pressed]}>
                    <Text style={[styles.filterText, active && styles.activeText]}>{t('daemon.entry.' + key)}</Text>
                    <Text style={[styles.total, active && styles.activeText]}>{counts[key]}</Text>
                  </Pressable>
                );
              })}
            </View>
            <View style={[styles.search, wide && styles.searchWide, focused && styles.searchFocus]}>
              <Ionicons name="search-outline" size={17} color={colors.textSecondary} />
              <TextInput testID="daemon-search" accessibilityLabel={t('daemon.entry.search')}
                style={styles.input} placeholder={t('daemon.entry.search')} placeholderTextColor={colors.textSecondary}
                autoCorrect={false} autoCapitalize="none" returnKeyType="search" value={query}
                onChangeText={setQuery} onFocus={() => setFocused(true)} onBlur={() => setFocused(false)} />
              {query ? (
                <Pressable accessibilityRole="button" accessibilityLabel={t('daemon.entry.clear')}
                  testID="daemon-search-clear" style={styles.iconButton} onPress={() => setQuery('')}>
                  <Ionicons name="close-circle" color={colors.textSecondary} size={17} />
                </Pressable>
              ) : null}
            </View>
          </View>
          {notice ? <Text accessibilityLiveRegion="polite" style={styles.attention}>{t(notice)}</Text> : null}
          {filter === 'offline' && matches.length ? <Text style={styles.note}>{t('daemon.entry.offlineHint')}</Text> : null}
          {!matches.length ? (
            <View style={styles.center}>
              <Text style={styles.message}>{t('daemon.entry.empty')}</Text>
              <Pressable testID="daemon-filter-reset" accessibilityRole="button" onPress={reset} style={styles.filter}>
                <Text style={styles.activeText}>{t('daemon.entry.reset')}</Text>
              </Pressable>
            </View>
          ) : (
            <View style={styles.table} testID="hub-daemon-entry-list">
              {wide ? (
                <View style={styles.columns}>
                  <Text style={[styles.meta, styles.host]}>{t('daemon.entry.host')}</Text>
                  <Text style={[styles.meta, styles.stateCell]}>{t('daemon.entry.state')}</Text>
                  <Text style={[styles.meta, styles.countCell]}>{t('daemon.entry.managed')}</Text>
                  <Text style={[styles.meta, styles.versionCell]}>{t('daemon.entry.version')}</Text>
                  <Text style={[styles.meta, styles.timeCell]}>{t('daemon.entry.heartbeat')}</Text>
                  <View style={{ width: 16 }} />
                </View>
              ) : null}
              {matches.map(renderRow)}
            </View>
          )}
        </ScrollView>
      )}
    </View>
  );
}

const makeStyles = () => StyleSheet.create({
  root: { flex: 1, backgroundColor: colors.bg },
  header: {
    flexDirection: 'row', alignItems: 'center', paddingHorizontal: spacing.lg, paddingVertical: spacing.sm,
    borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: colors.border,
  },
  title: { flex: 1, color: colors.text, fontSize: type.title, fontWeight: weight.strong },
  refresh: {
    flexDirection: 'row', alignItems: 'center', minHeight: 44, gap: 6,
    paddingHorizontal: spacing.sm, borderRadius: radius.item,
  },
  iconButton: { width: 40, height: 44, alignItems: 'center', justifyContent: 'center' },
  scroll: { flex: 1 },
  inner: { width: '100%', maxWidth: 1240, alignSelf: 'center', padding: spacing.lg, gap: spacing.md, paddingBottom: spacing.xl * 2 },
  center: { flex: 1, alignItems: 'center', justifyContent: 'center', gap: spacing.md, padding: spacing.xl * 2 },
  message: { color: colors.textSecondary, textAlign: 'center', lineHeight: 21 },
  note: { color: colors.textSecondary, fontSize: type.small, lineHeight: 18 },
  tools: { gap: spacing.sm },
  toolsWide: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', gap: spacing.lg },
  filters: { flexDirection: 'row', alignItems: 'center', flexWrap: 'wrap', gap: spacing.xs, flexShrink: 1 },
  filter: { flexDirection: 'row', minHeight: 44, paddingHorizontal: spacing.md, borderRadius: radius.item, alignItems: 'center', justifyContent: 'center', gap: 6 },
  filterText: { fontSize: type.body, fontWeight: weight.medium, color: colors.textSecondary },
  total: { fontSize: type.small, fontVariant: ['tabular-nums'], color: colors.textSecondary },
  active: { backgroundColor: colors.tonalBg },
  activeText: { color: colors.accent, fontWeight: weight.strong },
  search: {
    minHeight: 44, flexDirection: 'row', alignItems: 'center', gap: spacing.sm, borderRadius: radius.control,
    paddingLeft: spacing.md, borderWidth: 1, borderColor: colors.border, backgroundColor: colors.card,
  },
  searchWide: { width: 310 },
  searchFocus: { borderColor: colors.accent },
  input: { flex: 1, minWidth: 0, minHeight: 42, paddingVertical: 0, paddingRight: 4, color: colors.text, fontSize: 13 },
  table: {
    backgroundColor: colors.card, borderRadius: radius.surface, overflow: 'hidden',
    borderWidth: StyleSheet.hairlineWidth, borderColor: colors.border,
  },
  columns: { flexDirection: 'row', alignItems: 'center', minHeight: 38, paddingHorizontal: spacing.lg, backgroundColor: colors.subtleFill },
  row: { flexDirection: 'row', alignItems: 'center', minHeight: 62, paddingHorizontal: spacing.lg, paddingVertical: spacing.sm },
  narrowRow: { paddingVertical: spacing.md, paddingHorizontal: spacing.md, gap: spacing.sm },
  rule: { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colors.border },
  hover: { backgroundColor: colors.rowHover },
  pressed: { backgroundColor: colors.rowActive },
  host: { flex: 1, minWidth: 0, flexDirection: 'row', gap: spacing.md, alignItems: 'center' },
  icon: { width: 34, height: 34, justifyContent: 'center', alignItems: 'center', borderRadius: radius.item, backgroundColor: colors.subtleFill },
  onlineIcon: { backgroundColor: colors.tonalBg },
  names: { flex: 1, minWidth: 0, gap: 2 },
  compactFacts: { flexDirection: 'row', flexWrap: 'wrap', columnGap: spacing.sm },
  nameLine: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: spacing.sm },
  name: { flexShrink: 1, fontSize: type.body, fontWeight: weight.strong, color: colors.text, lineHeight: 20 },
  meta: { fontSize: type.small, color: colors.textSecondary, lineHeight: 18 },
  presence: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  status: { color: colors.textSecondary, fontSize: 13, fontWeight: weight.medium },
  dot: { width: 7, height: 7, borderRadius: radius.pill },
  stateCell: { width: 92 },
  countCell: { width: 108, textAlign: 'center' },
  timeCell: { width: 114, textAlign: 'right', marginRight: spacing.md },
  versionCell: { width: 152, paddingLeft: spacing.lg },
  cell: { fontSize: 13, fontVariant: ['tabular-nums'], color: colors.text },
  attention: { fontSize: type.small, lineHeight: 18, color: colors.accent, fontWeight: weight.medium },
});

let styles = makeStyles();
onThemeChange(() => { styles = makeStyles(); });
