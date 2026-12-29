import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ActivityIndicator, FlatList, Pressable, StyleSheet, View } from 'react-native';
import { Text, TextInput } from './ui-text';
import { Ionicons } from './icons';
import { fetchMessages, type HubConfig, type HubMessage } from './api';
import { connectivityState } from './connectivity';
import { fullTextTitleRef } from './full-text-title';
import { registerTranslations } from './i18n';
import { useTranslation } from './i18n-react';
import {
  filterMessages, isScheduler, messagePreview, messagesViewState, MESSAGE_LIMIT, MESSAGE_PAGE,
  type FeedFilter,
} from './messages-view-state';
import { colors, mixHex, onThemeChange, spacing, radius } from './theme';
import { parseHubTime } from './time';
import { usePoll } from './usePoll';

registerTranslations({
  'feed.hour': ['近 1 小时', 'Last hour'],
  'feed.loaded': ['已加载 {n} 条', '{n} loaded'],
  'feed.team': ['协作', 'Team'],
  'feed.scheduled': ['定时', 'Scheduled'],
  'feed.all': ['全部', 'All'],
  'feed.scheduler': ['定时任务', 'Scheduler'],
  'feed.task': ['派单', 'Task'],
  'feed.reply': ['回复', 'Reply'],
  'feed.broadcast': ['广播', 'Broadcast'],
  'feed.message': ['消息', 'Message'],
  'feed.high': ['高优先级', 'High priority'],
  'feed.search': ['搜索已加载的成员或内容', 'Search names or text in loaded activity'],
  'feed.placeholder': ['搜索成员或内容', 'Search names or text'],
  'feed.clear': ['清除搜索', 'Clear search'],
  'feed.more': ['加载更早的消息', 'Load earlier messages'],
  'feed.limit': ['仅显示最近 500 条消息', 'Showing the latest 500 messages'],
  'feed.loading': ['正在加载动态…', 'Loading activity…'],
  'feed.failed': ['无法加载协作动态', 'Couldn’t load activity'],
  'feed.last': ['上次成功连接 Hub 是 {time}', 'Last connected to the Hub at {time}'],
  'feed.offline': ['本次启动后尚未连上 Hub', 'No Hub connection yet this session'],
  'feed.retry': ['重试', 'Retry'],
  'feed.empty': ['最近一小时暂无动态', 'No activity in the last hour'],
  'feed.about': ['这里会显示当前网络中你可见的派单、回复和广播。', 'Tasks, replies and broadcasts visible to you on this network appear here.'],
  'feed.onlyScheduled': ['已加载的消息都是定时任务', 'Only scheduled activity loaded'],
  'feed.noSchedule': ['已加载的消息中没有定时任务', 'No scheduled activity loaded'],
  'feed.noResult': ['已加载的消息中没有匹配项', 'No matches in loaded activity'],
  'feed.otherMatches': ['其他分类中有匹配的消息', 'Matches found in another tab'],
  'feed.showMatches': ['查看全部匹配项（{n}）', 'Show all matches ({n})'],
  'feed.reset': ['查看全部消息', 'Show all messages'],
  'feed.noText': ['无文字内容', 'No text'],
});

const typeColor = (type: string): string => {
  if (type === 'task') return colors.running;
  if (type === 'reply') return colors.accent;
  if (type === 'broadcast') return colors.broadcast;
  return colors.textSecondary;
};
const glyph = { task: 'paper-plane-outline', reply: 'return-up-back-outline', broadcast: 'megaphone-outline', message: 'chatbubble-outline' } as const;
const clock = (date: Date | null) => date ? [date.getHours(), date.getMinutes()].map(n => String(n).padStart(2, '0')).join(':') : '';

function ActivityRow({ item, open, toggle, narrow }: {
  item: HubMessage; open: boolean; toggle(): void; narrow: boolean;
}) {
  const { t } = useTranslation();
  const kind = item.type === 'task' || item.type === 'reply' || item.type === 'broadcast' ? item.type : 'message';
  const tint = typeColor(kind);
  const name = (alias?: string) => isScheduler(alias) ? t('feed.scheduler') : alias || '—';
  const from = name(item.from_alias);
  const to = name(item.to_alias);
  const time = clock(parseHubTime(item.created_at));
  const preview = useMemo(() => messagePreview(item), [item.content, item.from_alias]);
  const high = item.priority === 'high';
  const label = [t('feed.' + kind), from + ' → ' + to, high && t('feed.high'), time, preview].filter(Boolean).join(', ');
  return <View style={[styles.row, open && styles.open]}>
    <Pressable testID={'messages-row-' + item.id} accessibilityRole="button" accessibilityLabel={label}
      accessibilityState={{ expanded: open }} aria-expanded={open} onPress={toggle}
      style={state => [styles.item, narrow && styles.compact, state.pressed ? styles.pressed :
        (state as { hovered?: boolean }).hovered && styles.hover]}>
      <View style={[styles.badge, { backgroundColor: mixHex(colors.card, tint, 0.10) }]}>
        <Ionicons name={glyph[kind]} size={18} color={tint} />
      </View>
      <View style={styles.fill}>
        <View style={styles.line}>
          {open ? <Text dense style={styles.name}>{from} → {to}</Text> : <>
            <Text dense numberOfLines={1} style={styles.name} ref={fullTextTitleRef(from)}>{from}</Text>
            <Ionicons name="arrow-forward" size={14} color={colors.textMuted} />
            <Text dense numberOfLines={1} style={styles.name} ref={fullTextTitleRef(to)}>{to}</Text>
          </>}
          {high && <Ionicons name="flag" size={14} color={colors.failed} />}
          <View style={styles.fill} />
          <Text dense style={styles.time}>{time}</Text>
          <Ionicons name={open ? 'chevron-up' : 'chevron-down'} size={14} color={colors.textMuted} />
        </View>
        <View style={[styles.line, styles.summary]}>
          <Text dense style={[styles.kind, { color: tint }]}>{t('feed.' + kind)}</Text>
          {open ? high && <Text dense style={[styles.kind, { color: colors.failed }]}>{t('feed.high')}</Text> :
            <Text dense numberOfLines={narrow ? 2 : 1} style={[styles.preview, styles.fill]}>{preview || t('feed.noText')}</Text>}
        </View>
      </View>
    </Pressable>
    {open && <Text testID="messages-original" selectable style={[styles.original, !narrow && styles.originalWide]}>{item.content || t('feed.noText')}</Text>}
  </View>;
}

// The API returns newest first. Keep that order under the fixed filter bar,
// and grow the same foreground-only polling window on scroll or explicit tap.
export default function MessagesScreen({ cfg }: { cfg: HubConfig }) {
  const { t } = useTranslation();
  const [messages, setMessages] = useState<HubMessage[]>([]);
  const [loadedFor, setLoadedFor] = useState<HubConfig>();
  const [lastLoadFailed, setLastLoadFailed] = useState(false);
  const [limit, setLimit] = useState(MESSAGE_PAGE);
  const [confirmedLimit, setConfirmedLimit] = useState(0);
  const [filter, setFilter] = useState<FeedFilter>('team');
  const [query, setQuery] = useState('');
  const [focused, setFocused] = useState(false);
  const input = useRef<TextInput>(null);
  const [expanded, setExpanded] = useState<string>();
  const [narrow, setNarrow] = useState(false);
  const list = useRef<FlatList<HubMessage>>(null);
  const scrolled = useRef(false);
  const request = useRef(0);

  const currentLimit = loadedFor === cfg ? limit : MESSAGE_PAGE;
  const load = useCallback(async () => {
    const seq = ++request.current;
    try {
      const data = await fetchMessages(cfg, currentLimit);
      if (seq !== request.current) return;
      setMessages(data.messages ?? []);
      setConfirmedLimit(currentLimit);
      setLastLoadFailed(false);
    } catch {
      if (seq === request.current) setLastLoadFailed(true);
    } finally {
      if (seq === request.current) setLoadedFor(cfg);
    }
  }, [cfg, currentLimit]);

  useEffect(() => {
    setMessages([]);
    setQuery('');
    setFilter('team');
    setLimit(MESSAGE_PAGE);
    setConfirmedLimit(0);
    setExpanded(undefined);
  }, [cfg]);
  useEffect(() => () => { request.current++; }, [load]);
  usePoll(load, 10000, [load]);

  const { counts, visible } = useMemo(() => filterMessages(messages, filter, query), [messages, filter, query]);
  const view = messagesViewState(loadedFor === cfg, messages.length, lastLoadFailed);
  const hasOlder = confirmedLimit < MESSAGE_LIMIT && messages.length >= confirmedLimit;
  const loadingOlder = limit > confirmedLimit && !lastLoadFailed;
  const more = () => {
    if (loadingOlder || !hasOlder) return;
    scrolled.current = false;
    if (lastLoadFailed && limit > confirmedLimit) {
      setLastLoadFailed(false);
      void load();
    } else setLimit(Math.min(MESSAGE_LIMIT, limit + MESSAGE_PAGE));
  };
  const resetList = () => {
    scrolled.current = false;
    setExpanded(undefined);
    list.current?.scrollToOffset({ offset: 0, animated: false });
  };
  const action = (id: string, label: string, onPress: () => void) => (
    <Pressable accessibilityRole="button" testID={'messages-' + id} onPress={onPress}
      style={({ pressed }) => [styles.action, pressed && styles.pressed]}>
      <Text style={styles.actionText}>{label}</Text>
    </Pressable>
  );
  const search = (text: string) => { resetList(); setQuery(text); };
  const since = connectivityState().lastSuccessAt;
  const otherMatches = !!query.trim() && counts.all > 0 && !visible.length;
  const empty = view === 'failed' ? 'failed' : view === 'empty' ? 'empty' :
    otherMatches ? 'otherMatches' : query.trim() ? 'noResult' : filter === 'scheduled' ? 'noSchedule' : 'onlyScheduled';

  return <View testID="messages-screen" style={styles.screen}
    onLayout={e => setNarrow(e.nativeEvent.layout.width < 540)}>
    <View style={[styles.wrap, styles.fill]}>
      <View style={[styles.head, narrow && styles.compact]}>
        <View style={[styles.line, narrow && styles.stack]}>
          <View style={styles.heading}>
            <Text accessibilityRole="header" style={styles.title}>{t('nav.messages')}</Text>
            <Text dense style={styles.meta}>{t('feed.hour')}</Text>
          </View>
          {view === 'list' && <View style={[styles.search, !narrow && styles.searchWide, focused && styles.focused]}>
            <Ionicons name="search-outline" size={17} color={colors.textMuted} />
            <TextInput ref={input} testID="messages-search" accessibilityLabel={t('feed.search')} placeholder={t('feed.placeholder')}
              placeholderTextColor={colors.textMuted} style={[styles.input, styles.fill, { outlineStyle: 'none' } as object]}
              value={query} onChangeText={search} onFocus={() => setFocused(true)} onBlur={() => setFocused(false)}
              onKeyPress={e => {
                if (e.nativeEvent.key === 'Escape') query ? search('') : input.current?.blur();
              }} autoCapitalize="none" autoCorrect={false} returnKeyType="search" />
            {!!query && <Pressable accessibilityRole="button" accessibilityLabel={t('feed.clear')} testID="messages-clear"
              style={styles.clear} onPress={() => { search(''); input.current?.focus(); }}>
              <Ionicons name="close-circle" size={18} color={colors.textSecondary} />
            </Pressable>}
          </View>}
        </View>
        {view === 'list' && <View accessibilityRole="tablist" style={[styles.tabs, narrow && styles.tabsNarrow]}>
          {(['team', 'scheduled', 'all'] as const).map(key => (
            <Pressable key={key} testID={'messages-filter-' + key} accessibilityRole="tab"
              accessibilityState={{ selected: filter === key }} aria-selected={filter === key}
              onPress={() => { resetList(); setFilter(key); }} style={[styles.tab, filter === key && styles.selected]}>
              <Text dense style={[styles.tabLabel, filter === key && styles.active]}>{t('feed.' + key)}</Text>
              <Text dense style={[styles.time, filter === key && styles.active]}>{counts[key]}</Text>
            </Pressable>
          ))}
          {!narrow && <Text dense style={[styles.meta, styles.count]}>{t('feed.loaded', { n: messages.length })}</Text>}
        </View>}
      </View>
      {view === 'loading' ? <View testID="messages-loading" style={styles.center}>
        <ActivityIndicator color={colors.accent} />
        <Text style={styles.meta}>{t('feed.loading')}</Text>
      </View> : view !== 'list' ? <View style={styles.center} testID={'messages-' + view}>
        <Ionicons name={view === 'failed' ? 'cloud-offline-outline' : 'chatbubbles-outline'} size={32} color={colors.textMuted} />
        <Text style={styles.emptyTitle}>{t('feed.' + empty)}</Text>
        <Text style={styles.meta}>{view === 'empty' ? t('feed.about') :
          since ? t('feed.last', { time: clock(new Date(since)) }) : t('feed.offline')}</Text>
        {view === 'failed' && action('retry', t('feed.retry'), () => { setLoadedFor(undefined); void load(); })}
      </View> : (
        <FlatList ref={list} testID="messages-list" data={visible} keyExtractor={item => item.id}
          keyboardShouldPersistTaps="handled" onScroll={e => { scrolled.current = e.nativeEvent.contentOffset.y > 0; }}
          onEndReached={() => { if (scrolled.current && !lastLoadFailed) more(); }} onEndReachedThreshold={0.2}
          renderItem={({ item }) => <ActivityRow item={item} narrow={narrow} open={item.id === expanded}
            toggle={() => setExpanded(id => item.id === id ? undefined : item.id)} />}
          ListEmptyComponent={<View testID="messages-filter-empty" style={styles.center}>
            <Text style={styles.emptyTitle}>{t('feed.' + empty)}</Text>
            {action('reset', otherMatches ? t('feed.showMatches', { n: counts.all }) : t('feed.reset'), () => {
              search(otherMatches ? query : '');
              setFilter('all');
            })}
          </View>}
          ListFooterComponent={loadingOlder ? <ActivityIndicator style={styles.action} color={colors.accent} /> :
            hasOlder ? action('more', t(lastLoadFailed && limit > confirmedLimit ? 'feed.retry' : 'feed.more'), more) :
            messages.length >= MESSAGE_LIMIT ? <Text style={[styles.meta, styles.action]}>{t('feed.limit')}</Text> : null}
        />
      )}
    </View>
  </View>;
}

const makeStyles = () => StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.listBg },
  compact: { paddingHorizontal: spacing.lg },
  wrap: { width: '100%', maxWidth: 980, alignSelf: 'center' },
  fill: { flex: 1, minWidth: 0 },
  head: { paddingTop: spacing.lg, paddingHorizontal: spacing.xl, gap: spacing.sm, borderBottomWidth: StyleSheet.hairlineWidth, borderColor: colors.border },
  heading: { flexDirection: 'row', alignItems: 'center', gap: 12, flexGrow: 1, minHeight: 36 },
  title: { color: colors.text, fontSize: 20, fontWeight: '600', letterSpacing: -0.3 },
  meta: { color: colors.textMuted, fontSize: 13, lineHeight: 20, textAlign: 'center' },
  line: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
  summary: { alignItems: 'flex-start', marginTop: 2 },
  stack: { flexDirection: 'column', alignItems: 'stretch' },
  search: { flexDirection: 'row', alignItems: 'center', gap: 8, paddingLeft: 12, backgroundColor: colors.subtleFill,
    borderWidth: 1, borderColor: 'transparent', borderRadius: radius.control },
  focused: { borderColor: colors.accent, backgroundColor: colors.card },
  searchWide: { width: '40%', maxWidth: 300 },
  input: { padding: 0, minHeight: 42, fontSize: 13, color: colors.text },
  clear: { width: 44, height: 42, alignItems: 'center', justifyContent: 'center' },
  tabs: { flexDirection: 'row', gap: spacing.xl },
  count: { marginLeft: 'auto', alignSelf: 'center' },
  tabsNarrow: { justifyContent: 'space-between', gap: 2 },
  tab: { minWidth: 44, minHeight: 44, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 6, borderBottomWidth: 2, borderColor: 'transparent' },
  selected: { borderColor: colors.accent },
  tabLabel: { fontSize: 14, color: colors.textSecondary, fontWeight: '500' },
  active: { color: colors.accent, fontWeight: '600' },
  row: { borderBottomWidth: StyleSheet.hairlineWidth, borderColor: colors.border },
  open: { backgroundColor: colors.card },
  item: { flexDirection: 'row', alignItems: 'flex-start', gap: spacing.md, paddingVertical: spacing.lg, paddingHorizontal: spacing.xl },
  hover: { backgroundColor: colors.rowHover },
  pressed: { backgroundColor: colors.rowActive },
  badge: { height: 36, width: 36, borderRadius: radius.control, alignItems: 'center', justifyContent: 'center', marginTop: 4 },
  name: { color: colors.text, fontSize: 14, lineHeight: 22, fontWeight: '600', flexShrink: 1, minWidth: 0 },
  time: { color: colors.textMuted, fontSize: 12, fontVariant: ['tabular-nums'], flexShrink: 0 },
  kind: { fontSize: 12, lineHeight: 21, fontWeight: '500' },
  preview: { color: colors.textSecondary, fontSize: 14, lineHeight: 21 },
  original: { color: colors.text, fontSize: 14, lineHeight: 23, marginHorizontal: spacing.xl, marginBottom: spacing.lg },
  originalWide: { marginLeft: spacing.xl + spacing.md + 36 },
  emptyTitle: { color: colors.text, fontSize: 16, fontWeight: '600', textAlign: 'center' },
  center: { flex: 1, padding: spacing.xl, alignItems: 'center', justifyContent: 'center', gap: spacing.sm },
  action: { minHeight: 44, alignItems: 'center', justifyContent: 'center', paddingHorizontal: spacing.md, paddingVertical: spacing.sm },
  actionText: { color: colors.accent, fontSize: 14, fontWeight: '600' },
});

let styles = makeStyles();
onThemeChange(() => {
  styles = makeStyles();
});
