import { useEffect, useMemo, useRef, useState } from 'react';
import { ActivityIndicator, FlatList, Pressable, StyleSheet, View } from 'react-native';
import Svg, { Circle, Path } from 'react-native-svg';
import { fetchHubNodes, type HubConfig } from './api';
import { colors, mixHex, onThemeChange, radius, spacing, type, weight } from './theme';
import { Text, TextInput } from './ui-text';
import { uiScale } from './ui-scale';
import { useTranslation } from './i18n-react';
import { useShowModelInfo } from './model-display-prefs';
import './i18n-hub-usage';
import './i18n-chat';
import { Ionicons } from './icons';
import { PANE_BACK_TEST_ID, paneShowsBack } from './pane-header';
import { UsageScopeBar, UsageScopePicker, useUsageTrees } from './HubUsageScope';
import { allUsage, groupUsage, scopeUsage, type UsageAxis, type UsageItem, type UsageSelection, type UsageView } from './hub-usage-groups';
import { readUsage, resolveUsageNetwork, UsageHttpError } from './hub-usage-api';
import {
  compactUsage, parseUsageModels, parseUsageResponse, summarizeUsage, usageNodeErrorKey, visibleUsageRows,
  type Counts, type UsageAccessScope, type UsageDirectory, type UsageFilter, type UsageHours, type UsageRow,
} from './hub-usage-model';

type Props = { cfg: HubConfig; onBack?: () => void; desktop?: boolean };
type Styles = ReturnType<typeof makeStyles>;
type Scope = { cfg: HubConfig; network: string; hours: UsageHours };
const filters: UsageFilter[] = ['reported', 'missing', 'all'];
const metrics = ['input', 'output', 'cache'] as const;
const ranges: UsageHours[] = [24, 168, 720];
const integer = (n: number) => n.toLocaleString('en-US');
const share = (n: number, total: number) => total > 0 && n > 0
  ? n / total < 0.001 ? '<0.1%' : (100 * n / total).toFixed(1).replace(/\.0$/, '') + '%'
  : '0%';

export default function HubUsageScreen({ cfg, onBack, desktop }: Props) {
  // Discard the old network's data immediately, including any expanded per-model request.
  return <UsagePage key={JSON.stringify([cfg.serverUrl, cfg.profileId, cfg.networkId, cfg.token])} cfg={cfg} onBack={onBack} desktop={desktop} />;
}

function UsagePage({ cfg, onBack, desktop }: Props) {
  const { t, language } = useTranslation();
  const [theme, setTheme] = useState(0);
  useEffect(() => onThemeChange(() => setTheme(n => n + 1)), []);
  const s = useMemo(makeStyles, [theme]);
  const [hours, setHours] = useState<UsageHours>(24);
  const [tick, setTick] = useState(0);
  const [width, setWidth] = useState(0);
  const [network, setNetwork] = useState('');
  const lastNetwork = useRef('');
  const [directory, setDirectory] = useState<UsageDirectory | null>();
  const [rows, setRows] = useState<UsageRow[] | null>(null);
  const [accessScope, setAccessScope] = useState<UsageAccessScope | null>(null);
  const [error, setError] = useState('');
  const [query, setQuery] = useState('');
  const [ascending, setAscending] = useState(false);
  const [expanded, setExpanded] = useState<string | null>(null);
  const [filter, setFilter] = useState<UsageFilter>('reported');
  const [searching, setSearching] = useState(false);
  const [view, setView] = useState<UsageView>('node');
  const [picker, setPicker] = useState<UsageAxis | null>(null);
  const [selection, setSelection] = useState<UsageSelection>(allUsage);
  const [showExact, setShowExact] = useState(false);
  const { fontMultiplier, denseFontMultiplier } = uiScale();
  const wide = width >= (language === 'zh' ? 660 : 740) * denseFontMultiplier;
  const inlinePeriods = width >= (language === 'zh' ? 375 : 400) * fontMultiplier;
  const narrow = width < 366 * denseFontMultiplier;
  const searchVisible = wide || searching || !!query;
  const refresh = (next: UsageHours) => {
    setExpanded(null);
    setShowExact(false);
    setRows(null);
    setAccessScope(null);
    setError('');
    if (next !== hours) setHours(next);
    else {
      setDirectory(undefined);
      setNetwork('');
      setTick(n => n + 1);
    }
  };
  useEffect(() => {
    let active = true;
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 12000);
    void resolveUsageNetwork(cfg).then(async id => {
      if (!active) return;
      if (!id) { setError('hubUsage.choose'); return; }
      if (id !== network) setDirectory(undefined);
      // Implicit network selection may change on refresh without remounting this page.
      if (lastNetwork.current && lastNetwork.current !== id) {
        clear();
        setAscending(false);
      }
      lastNetwork.current = id;
      setNetwork(id);
      const raw = await readUsage(cfg, id, hours, ctrl.signal);
      if (active) {
        const parsed = parseUsageResponse(raw, id, hours);
        setRows(parsed.rows);
        setAccessScope(parsed.scope);
      }
    }).catch(e => {
      if (!active) return;
      const code = e instanceof UsageHttpError ? e.status : 0;
      setError(code === 401 || code === 403 ? 'hubUsage.denied' : code === 404 ? 'hubUsage.unsupported' : 'hubUsage.failed');
    }).finally(() => clearTimeout(timer));
    return () => { active = false; clearTimeout(timer); ctrl.abort(); };
  }, [cfg.serverUrl, cfg.token, cfg.networkId, hours, tick]);

  // Directory metadata doesn't vary by reporting window. Never wait on it to render totals.
  useEffect(() => {
    if (!network) return;
    let active = true;
    void fetchHubNodes({ ...cfg, networkId: network }, { light: true }).then(result => {
      if (active) setDirectory(Array.isArray(result.nodes) ? result.nodes : null);
    }).catch(() => { if (active) setDirectory(null); });
    return () => { active = false; };
  }, [cfg.serverUrl, cfg.token, network, tick]);

  const full = useMemo(() => summarizeUsage(rows ?? [], directory ?? [], network, accessScope), [rows, directory, network, accessScope]);
  const { trees, problem, unavailable } = useUsageTrees(cfg, network, tick, directory, full.rows, selection, view);
  const isPermissionScoped = accessScope?.level === 'scoped';
  const isZeroVisibleScope = isPermissionScoped && accessScope.visibleNodeCount === 0 && full.rows.length === 0;
  const scoped = !!(selection.org || selection.team);
  const report = useMemo(() => scopeUsage(full, trees, selection), [full, trees, selection]);
  const byNode = view === 'node';
  const ranked = useMemo<UsageItem[]>(() => {
    if (byNode) return report.rows;
    const tree = trees[view];
    return tree ? groupUsage(report, tree, selection[view]) : [];
  }, [report, view, trees, selection]);
  const changeView = (next: UsageView) => {
    setView(next);
    setExpanded(null);
    setQuery('');
    setSearching(false);
    setFilter('reported');
  };
  const pick = (axis: UsageAxis, key: string | null) => {
    setPicker(null);
    setSelection(prev => ({ ...prev, [axis]: key }));
    changeView(view);
  };
  const clear = () => { setPicker(null); setSelection(allUsage); changeView('node'); };
  const { reported, totals } = report;
  // The directory loads independently. Never imply "0 missing" before it arrives.
  const count = { reported, all: report.rows.length, missing: Math.max(0, report.rows.length - reported) };
  const scope: UsageFilter = !directory ? 'reported' : count[filter] ? filter : 'all';
  const visible = useMemo(() => visibleUsageRows(ranked, query, ascending, byNode ? scope : 'all'),
    [ranked, query, ascending, byNode, scope]);
  const busy = !rows && !error;
  const selectFilter = (next: UsageFilter) => {
    setExpanded(null);
    setFilter(next);
  };
  const periods = (
    <View accessibilityRole="tablist" style={[s.segments, wide ? s.segmentsWide : inlinePeriods && { width: 156 * denseFontMultiplier }]}>
      {ranges.map(n => (
        <Pressable key={n} testID={`usage-period-${n}`} hitSlop={3} accessibilityRole="tab" aria-selected={n === hours} accessibilityState={{ selected: n === hours }}
          accessibilityLabel={t(`hubUsage.window${n}`)} onPress={() => { if (n !== hours) refresh(n); }}
          style={({ pressed }) => [s.tab, n === hours && s.selected, pressed && s.pressed]}>
          <Text dense style={[s.tabLabel, n === hours && s.selectedLabel]}>
            {t(`hubUsage.${!wide && inlinePeriods ? 'short' : 'window'}${n}`)}
          </Text>
        </Pressable>
      ))}
    </View>
  );
  const header = (
    <View style={s.head}>
      <View style={s.headerRow}>
        {paneShowsBack(desktop) && onBack ? (
          <Pressable testID={PANE_BACK_TEST_ID} accessibilityRole="button" accessibilityLabel={t('chat.back')} onPress={onBack} style={s.back}>
            <Ionicons name="chevron-back" size={22} color={colors.text} />
          </Pressable>
        ) : null}
        <Text testID="usage-title" style={[s.title, s.flex]}>{t('server.hub.usage')}</Text>
        {inlinePeriods && periods}
        <Pressable testID="usage-refresh" accessibilityRole="button" accessibilityLabel={t('hubUsage.refresh')}
          disabled={busy} style={({ pressed }) => [s.icon, pressed && s.pressed]} onPress={() => refresh(hours)}>
          {busy ? <ActivityIndicator size="small" color={colors.accent} /> : <Ionicons name="refresh-outline" size={20} color={colors.textSecondary} />}
        </Pressable>
      </View>
      {!inlinePeriods && periods}
    </View>
  );

  const searchLabel = t(byNode ? 'hubUsage.search' : 'hubUsage.search.' + view);
  const search = (
    <View style={[s.search, wide && s.searchWide]}>
      <Ionicons name="search-outline" size={17} color={colors.textSecondary} />
      <TextInput testID="usage-search" style={[s.flex, s.field]} value={query} autoFocus={!wide}
        onChangeText={text => { setQuery(text); setExpanded(null); }} returnKeyType="search"
        autoCorrect={false} autoCapitalize="none" placeholder={searchLabel} accessibilityLabel={searchLabel}
        placeholderTextColor={colors.textSecondary} />
      {!!query && <Pressable style={s.icon} accessibilityRole="button" accessibilityLabel={t('hubUsage.clear')}
        testID="usage-clear" onPress={() => setQuery('')}>
        <Ionicons name="close-circle" size={17} color={colors.textSecondary} />
      </Pressable>}
    </View>
  );
  const sortLabel = t(ascending ? 'hubUsage.up' : 'hubUsage.down');
  const actions = (
    <View style={s.actions}>
      {wide ? search : <Pressable accessibilityRole="button" testID="usage-toggle-search"
        accessibilityLabel={searchVisible ? t('hubUsage.cancelSearch') : searchLabel}
        accessibilityState={{ expanded: searchVisible }} aria-expanded={searchVisible}
        onPress={() => { setSearching(!searchVisible); setQuery(''); }}
        style={({ pressed }) => [s.icon, pressed && s.pressed]}>
        <Ionicons name={searchVisible ? 'close' : 'search-outline'} size={19}
          color={searchVisible ? colors.accent : colors.textSecondary} />
      </Pressable>}
      {(byNode ? scope !== 'missing' && reported > 1 : ranked.filter(r => r.counts).length > 1) ? (
        <Pressable accessibilityRole="button" accessibilityLabel={sortLabel} testID="usage-sort"
          onPress={() => setAscending(a => !a)} style={({ pressed }) => [s.sort, pressed && s.pressed]}>
          {wide && <Text dense style={s.muted}>{sortLabel}</Text>}
          <Svg width={19} height={19} viewBox="0 0 20 20">
            <Path d={ascending ? 'M2 5H5 M2 10H8 M2 15H11 M15 16V4 M12 7L15 4L18 7'
              : 'M2 5H11 M2 10H8 M2 15H5 M15 4V16 M12 13L15 16L18 13'}
              fill="none" stroke={ascending ? colors.accent : colors.textSecondary} strokeWidth={1.6}
              strokeLinecap="round" strokeLinejoin="round" />
          </Svg>
        </Pressable>
      ) : null}
    </View>
  );
  const summary = (
    <View style={s.overview}>
      <UsageScopeBar view={view} selection={selection} trees={trees} width={width} wide={wide}
        changeView={changeView} setPicker={setPicker} clear={clear} />
      {problem ? <View style={s.message} testID="usage-scope-problem">
        <Text style={s.notice}>{t(problem)}</Text>
        {problem !== 'hubUsage.scopeLoading' && <View style={s.line}>
          <Pressable style={s.retry} onPress={clear} accessibilityRole="button" testID="usage-return-all">
            <Text style={s.activeLabel}>{t('hubUsage.returnToNodes')}</Text>
          </Pressable>
          <Pressable style={s.retry} onPress={() => refresh(hours)} accessibilityRole="button">
            <Text style={s.activeLabel}>{t('hubUsage.retry')}</Text>
          </Pressable>
        </View>}
      </View> : <>
      <Overview scoped={scoped} accessScope={accessScope} zeroVisible={isZeroVisibleScope}
        totals={totals} reported={reported} wide={wide} width={width} s={s}
        expanded={showExact} toggle={() => setShowExact(v => !v)} />
      {!directory && !isZeroVisibleScope && <Text style={s.muted}>{t(directory === null ? 'hubUsage.directory' : 'hubUsage.directoryLoading')}</Text>}
      {!isZeroVisibleScope && <View style={s.toolbar}>
        {!byNode ? <View style={[s.flex, s.nameColumn]}>
          <Text dense style={s.name} testID="usage-group-coverage">{t('hubUsage.coverage', { reported, total: count.all })}</Text>
          <Text dense style={s.muted}>{t('hubUsage.includingChildren')}</Text>
        </View> : <View testID="usage-coverage" accessibilityRole="tablist" style={[s.filters, wide && s.filtersWide, narrow && s.filtersTight]}>
          {(directory ? filters : filters.slice(0, 1)).map(key => {
            const active = key === scope;
            const disabled = !count[key];
            return (
              <Pressable key={key} testID={`usage-filter-${key}`} accessibilityRole="tab" aria-selected={active}
                accessibilityState={{ selected: active, disabled }} disabled={disabled} onPress={() => selectFilter(key)}
                style={({ pressed }) => [s.filter, active && s.filterActive, pressed && s.pressed]}>
                <Text dense style={[s.filterLabel, narrow && s.smallFilter, active && s.activeLabel]}>
                  {t(`hubUsage.filter.${key}`)} {count[key]}
                </Text>
              </Pressable>
            );
          })}
        </View>}
        {actions}
      </View>}
      {!wide && !isZeroVisibleScope && searchVisible ? <View style={s.searchWrap}>{search}</View> : null}
      {wide && visible.length > 0 ? <View style={s.tableLabels}>
        <Text style={[s.flex, s.muted]}>{t('hubUsage.view.' + view)}</Text>
        {([...metrics, 'amount'] as const).map(k => (
          <Text dense key={k} style={[s.muted, s.heading]}>{t(`hubUsage.${k}`)}</Text>
        ))}
        <Text dense style={[s.muted, s.shareColumn, s.right]}>
          {t(scoped ? 'hubUsage.inScope' : isPermissionScoped ? 'hubUsage.scopeShare' : 'hubUsage.share')}
        </Text>
        <View style={s.chevron} />
      </View> : null}
      </>}
    </View>
  );
  return (
    <View testID="hub-usage" style={s.root} onLayout={e => setWidth(e.nativeEvent.layout.width)}>
      <View style={[s.page, narrow && s.narrowPage]}>
        {header}
        {rows ? <FlatList<UsageItem> key={JSON.stringify([view, selection.org, selection.team])} testID="usage-list" keyboardShouldPersistTaps="handled" keyboardDismissMode="on-drag"
          style={s.flex} contentContainerStyle={s.list} data={problem ? [] : visible} keyExtractor={row => view + ':' + row.id}
          ListHeaderComponent={summary}
          ListEmptyComponent={problem ? null : query.trim() ? <View style={s.message}>
            <Text style={s.notice}>{t('hubUsage.empty')}</Text>
            {byNode && !visible.length && directory && scope !== 'all' && visibleUsageRows(report.rows, query, false).length > 0 &&
              <Pressable style={s.retry} testID="usage-search-all" accessibilityRole="button" onPress={() => selectFilter('all')}>
                <Text style={s.activeLabel}>{t('hubUsage.searchAll')}</Text>
              </Pressable>}
          </View> : scoped ? <View style={s.message} testID="usage-empty-scope">
            <Text style={s.notice}>{t('hubUsage.noMembers')}</Text>
            <Pressable accessibilityRole="button" style={s.retry} onPress={clear}>
              <Text style={s.activeLabel}>{t('hubUsage.returnToNodes')}</Text>
            </Pressable>
          </View> : null}
          renderItem={({ item, index }) => <NodeRow row={item} network={network} hours={hours} cfg={cfg} total={totals.total}
            s={s} wide={wide} first={index === 0} last={index === visible.length - 1} open={expanded === item.id}
            toggle={() => {
              if (!byNode && item.group) {
                setSelection(prev => ({ ...prev, [view]: item.id }));
                changeView('node');
                if (!item.counts) setFilter('all');
              } else setExpanded(v => v === item.id ? null : item.id);
            }} />}
        /> : (
          <View style={s.message} testID={error ? 'usage-error' : 'usage-loading'}>
            <Text accessibilityLiveRegion="polite" style={s.notice}>{t(error || 'hubUsage.loading')}</Text>
            {error ? <Pressable style={s.retry} testID="usage-retry" accessibilityRole="button" onPress={() => refresh(hours)}>
              <Text style={s.subtitle}>{t('hubUsage.retry')}</Text>
            </Pressable> : null}
          </View>
        )}
      </View>
      {picker && <UsageScopePicker picker={picker} selection={selection} trees={trees} unavailable={unavailable}
        close={() => setPicker(null)} pick={pick} />}
    </View>
  );
}

function Overview({ scoped, accessScope, zeroVisible, totals, reported, wide, width, expanded, toggle, s }: {
  scoped: boolean; accessScope: UsageAccessScope | null; zeroVisible: boolean;
  totals: Counts; reported: number; wide: boolean; width: number; expanded: boolean; toggle: () => void; s: Styles;
}) {
  const { t, language } = useTranslation();
  const { total, input, output } = totals;
  const space = width / uiScale().denseFontMultiplier;
  const narrow = space < 366;
  const compact = wide && space < 800;
  const diameter = wide && !compact ? 64 : narrow ? 46 : 54;
  const metricColors = {
    input: colors.accent,
    output: mixHex(colors.accent, colors.card, 0.48),
    cache: mixHex(colors.accent, colors.text, 0.54),
  };
  const circumference = 2 * Math.PI * 24;
  const stacked = compact || (!wide && (language === 'en' || narrow));
  const isPermissionScoped = accessScope?.level === 'scoped';
  const totalTitleKey = scoped
    ? 'hubUsage.scoped'
    : isPermissionScoped
      ? 'hubUsage.visibleTotal'
      : 'hubUsage.total';
  const scopeCaption = isPermissionScoped
    ? (accessScope.visibleNodeCount === 1
      ? t('hubUsage.accessScopeOne')
      : t('hubUsage.accessScope', { count: accessScope.visibleNodeCount }))
    : '';
  const emptyKey = zeroVisible ? 'hubUsage.noVisibleNodes' : 'hubUsage.none';
  return (
    <View style={[s.card, wide && s.cardWide]}>
      <View style={[s.summaryContent, wide && s.summaryWide]}>
        <Pressable testID="usage-exact" accessibilityRole="button" accessibilityState={{ expanded, disabled: !reported }} aria-expanded={expanded}
          disabled={!reported} onPress={toggle} style={({ pressed }) => [s.summaryLine, pressed && s.pressed]}>
          {!!reported && space >= 300 && <View accessible={false}>
            <Svg width={diameter} height={diameter} viewBox="0 0 56 56">
              <Circle cx={28} cy={28} r={24} stroke={total ? metricColors.cache : colors.subtleFill} strokeWidth={7} fill="none" />
              {output > 0 && <Circle cx={28} cy={28} r={24} stroke={metricColors.output} strokeWidth={7} fill="none"
                transform="rotate(-90 28 28)" strokeDasharray={[circumference * (input + output) / total, circumference]} />}
              {input > 0 && <Circle cx={28} cy={28} r={24} stroke={metricColors.input} strokeWidth={7} fill="none"
                transform="rotate(-90 28 28)" strokeDasharray={[circumference * input / total, circumference]} />}
            </Svg>
            <View style={[StyleSheet.absoluteFill, s.ringIcon]}><Ionicons name="pulse-outline" size={wide ? 25 : 20} color={colors.accent} /></View>
          </View>}
          <View style={wide ? undefined : s.flex}>
            <Text testID="usage-total-label" style={s.muted}>
              {t(totalTitleKey)}{reported ? t('hubUsage.includesCache') : ''}
            </Text>
            <Text testID="usage-total" style={[s.total, (narrow || compact) && s.totalSmall]} dense
              accessibilityLabel={reported ? integer(total) : t(emptyKey)}>
              {reported ? compactUsage(total, language) : '—'}
            </Text>
          </View>
          {!!reported && <View style={s.disclose}>
            <Text dense style={s.link}>{t(expanded ? 'hubUsage.hideExact' : 'hubUsage.exact')}</Text>
            <Ionicons name={expanded ? 'chevron-up' : 'chevron-down'} size={13} color={colors.accent} />
          </View>}
        </Pressable>
        {reported ? <View style={[s.metrics, wide && s.metricsWide]}>
          {metrics.map(key => {
            const caption = <Text dense testID={`usage-share-${key}`} style={s.percent}>
              {share(totals[key], total)}
            </Text>;
            const label = t(`hubUsage.${key}`);
            const short = key === 'cache' && (space < 300 || (narrow && language === 'en'));
            return <View key={key} style={[s.metric, key === 'cache' && s.cache]}>
              <View style={s.legend}>
                <View style={[s.dot, { backgroundColor: metricColors[key] }]} />
                <Text dense accessibilityLabel={label} style={[s.muted, narrow && s.tiny]}>
                  {short ? t('hubUsage.cacheShort') : label}
                </Text>
                {!stacked && caption}
              </View>
              <Text testID={`usage-${key}`} dense accessibilityLabel={integer(totals[key])}
                style={[s.metricValue, wide && !compact && s.metricLarge, narrow && s.metricSmall]}>
                {compactUsage(totals[key], language)}
              </Text>
              {stacked && caption}
            </View>;
          })}
        </View> : <Text testID={zeroVisible ? 'usage-no-visible-nodes' : 'usage-empty-period'} style={s.notice}>{t(emptyKey)}</Text>}
      </View>
      {isPermissionScoped && (
        <View testID="usage-access-scope" style={s.scopeBanner}>
          <Ionicons name="shield-checkmark-outline" size={14} color={colors.accent} />
          <Text dense style={[s.scopeBannerText, s.flex]}>{scopeCaption}</Text>
        </View>
      )}
      {!!reported && expanded && <View style={s.exact} testID="usage-exact-panel">
        <Text style={s.muted}>{t('hubUsage.note')}</Text>
        <ExactCounts counts={totals} s={s} wide={wide} />
      </View>}
    </View>
  );
}

function ExactCounts({ counts, s, wide, node }: { counts: Counts; s: Styles; wide: boolean; node?: boolean }) {
  const { t } = useTranslation();
  return (
    <View style={wide ? s.summaryWide : s.exactLines}>
      {(['total', ...metrics, 'turns'] as const).map(k => (
        <View key={k} style={wide ? s.flex : s.line}>
          <Text style={[s.muted, !wide && s.flex]}>{t(`hubUsage.${k === 'total' ? 'amount' : k}`)}</Text>
          <Text selectable testID={`usage-${node ? 'node-' : ''}exact-${k}`} style={s.figure}>{integer(counts[k])}</Text>
        </View>
      ))}
    </View>
  );
}

function NodeRow({ row, total, cfg, network, hours, s, wide, open, first, last, toggle }: Scope & {
  row: UsageItem; total: number; s: Styles; wide: boolean; open: boolean;
  first: boolean; last: boolean; toggle: () => void;
}) {
  const { t, language } = useTranslation();
  const showModelInfo = useShowModelInfo();
  const c = row.counts;
  const name = row.name || row.alias || row.id;
  const top = !!row.rank && row.rank <= 3 && !!c?.total;
  const meter = c && total > 0 ? (
    <View style={s.track}>
      <View style={[s.bar, { width: `${100 * c.total / total}%` }]} />
    </View>
  ) : null;
  return (
    <View style={[s.row, first && s.first, last && s.last]}>
      <Pressable testID={`usage-${row.group ? 'group' : 'row'}-${row.id}`} accessibilityRole="button"
        accessibilityState={row.group ? undefined : { expanded: open }} aria-expanded={row.group ? undefined : open} onPress={toggle}
        style={({ pressed, hovered }: { pressed: boolean; hovered?: boolean }) =>
          [s.node, (hovered || open) && s.hover, pressed && s.pressed]}>
        <View style={[s.rankBox, top && s.rankTop]}>
          <Text dense style={[s.rank, top && s.activeLabel]}>{row.rank ?? '—'}</Text>
        </View>
        <View style={[s.flex, s.nameColumn]}>
          <Text style={s.name} numberOfLines={open ? undefined : 1}>{name}</Text>
          {row.group && <Text dense style={s.muted} numberOfLines={1}>
            {t('hubUsage.coverage', { reported: row.group.reported, total: row.group.size })}
          </Text>}
          {wide && row.alias && row.alias !== name ? <Text numberOfLines={1} style={s.muted}>@{row.alias}</Text> : null}
          {!wide && meter}
        </View>
        {wide && metrics.map(k => <View key={k} style={s.column}>
          <Text dense style={s.figure}>{c ? compactUsage(c[k], language) : '—'}</Text>
        </View>)}
        <View style={wide ? s.column : s.number}>
          {c ? <>
            <Text dense testID={`usage-amount-${row.id}`} accessibilityLabel={integer(c.total)} style={s.value}>
              {compactUsage(c.total, language)}
            </Text>
            {!wide && <Text dense style={s.muted}>{share(c.total, total)}</Text>}
          </> : <Text dense style={s.muted}>{t('hubUsage.unreported')}</Text>}
        </View>
        {wide && <View style={[s.shareColumn, s.line]}>
          <View style={s.flex}>{meter}</View>
          <Text dense style={[s.muted, s.shareNumber]}>{c ? share(c.total, total) : '—'}</Text>
        </View>}
        <View style={s.chevron}>
          <Ionicons name={row.group ? 'chevron-forward' : open ? 'chevron-up' : 'chevron-down'} size={15} color={open ? colors.accent : colors.textMuted} />
        </View>
      </Pressable>
      {open ? <View style={s.details} testID={`usage-detail-${row.id}`}>
        {row.name && row.alias && row.alias !== name ? <Text selectable style={s.figure}>@{row.alias}</Text> : null}
        <Text selectable style={s.muted}>{t('hubUsage.id')}　{row.id}</Text>
        {c && <>
          <ExactCounts counts={c} s={s} wide={wide} node />
          {showModelInfo ? <ModelDetail cfg={cfg} hours={hours} network={network} id={row.id} s={s} /> : null}
        </>}
      </View> : null}
    </View>
  );
}


// No per-node requests until a user asks for a reported node's breakdown.
function ModelDetail({ cfg, network, hours, id, s }: Scope & { id: string; s: Styles }) {
  const { t } = useTranslation();
  const [models, setModels] = useState<ReturnType<typeof parseUsageModels>>();
  const [errorKey, setErrorKey] = useState<'hubUsage.nodeDenied' | 'hubUsage.modelFailed' | ''>('');
  useEffect(() => {
    const ctrl = new AbortController();
    let active = true;
    const timer = setTimeout(() => ctrl.abort(), 12000);
    setErrorKey('');
    setModels(undefined);
    void readUsage(cfg, network, hours, ctrl.signal, id)
      .then(raw => { if (active) setModels(parseUsageModels(raw, network, hours, id)); })
      .catch(err => {
        if (!active) return;
        const status = err instanceof UsageHttpError ? err.status : 0;
        setErrorKey(usageNodeErrorKey(status));
      })
      .finally(() => clearTimeout(timer));
    return () => { active = false; clearTimeout(timer); ctrl.abort(); };
  }, [cfg.serverUrl, cfg.token, network, hours, id]);
  if (!models?.length) return <Text testID={errorKey ? `usage-model-error-${id}` : undefined} style={s.muted}>
    {t(errorKey || (models === undefined ? 'hubUsage.loading' : 'hubUsage.modelNone'))}
  </Text>;
  return <View style={s.models}>
    <Text style={s.muted}>{t('hubUsage.model')}</Text>
    {models.map(m => <View style={s.line} key={m.model}>
      <Text style={[s.flex, s.figure]} selectable>{m.model}</Text>
      <Text style={s.value} selectable>{integer(m.total)}</Text>
    </View>)}
  </View>;
}

const makeStyles = () => StyleSheet.create({
  root: { flex: 1, backgroundColor: colors.bg, alignItems: 'center' },
  page: { flex: 1, width: '100%', maxWidth: 1024, minHeight: 0, paddingHorizontal: spacing.lg },
  narrowPage: { paddingHorizontal: 10 },
  flex: { flex: 1, minWidth: 0 },
  head: { gap: spacing.xs, paddingVertical: 6 },
  line: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
  title: { color: colors.text, fontSize: type.heading - 2, fontWeight: weight.strong },
  subtitle: { color: colors.text, fontSize: type.title, fontWeight: weight.strong },
  back: { height: 44, width: 44, marginLeft: -spacing.md, alignItems: 'center', justifyContent: 'center' },
  icon: { width: 40, height: 44, justifyContent: 'center', alignItems: 'center', borderRadius: radius.item },
  pressed: { opacity: 0.6 },
  segments: { flexDirection: 'row', backgroundColor: colors.subtleFill, borderRadius: radius.control, padding: 3 },
  segmentsWide: { width: 298 },
  headerRow: { flexDirection: 'row', alignItems: 'center', gap: spacing.xs },
  tab: { minHeight: 34, flex: 1, justifyContent: 'center', alignItems: 'center', borderRadius: radius.item },
  selected: { backgroundColor: colors.card },
  tabLabel: { color: colors.textSecondary, fontSize: type.small, textAlign: 'center' },
  selectedLabel: { color: colors.text, fontWeight: weight.strong },
  list: { paddingBottom: spacing.xl * 2 },
  overview: { gap: 6 },
  card: { paddingHorizontal: spacing.lg, paddingVertical: 14, borderRadius: radius.surface, backgroundColor: colors.card, gap: spacing.md },
  cardWide: { padding: spacing.xl },
  summaryContent: { gap: 14 },
  summaryWide: { flexDirection: 'row', alignItems: 'center', gap: spacing.lg },
  summaryLine: { flexDirection: 'row', alignItems: 'center', gap: spacing.md },
  ringIcon: { justifyContent: 'center', alignItems: 'center' },
  total: { color: colors.text, fontSize: 30, fontWeight: weight.strong, fontVariant: ['tabular-nums'] },
  totalSmall: { fontSize: 24 },
  disclose: { flexDirection: 'row', alignItems: 'center', gap: 3, borderRadius: radius.item, paddingHorizontal: spacing.sm,
    paddingVertical: 6, backgroundColor: colors.tonalBg },
  link: { fontSize: type.small, color: colors.accent, fontWeight: weight.medium },
  metrics: { flexDirection: 'row', gap: 6 },
  metricsWide: { flex: 1, marginLeft: spacing.sm },
  metric: { flex: 1, minWidth: 0, gap: 3, justifyContent: 'space-between' },
  cache: { flex: 1.24 },
  legend: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: spacing.xs },
  dot: { height: 7, width: 7, borderRadius: radius.pill },
  muted: { color: colors.textSecondary, fontSize: type.small, lineHeight: 18 },
  percent: { fontSize: type.caption, color: colors.textSecondary, fontVariant: ['tabular-nums'] },
  tiny: { fontSize: type.caption },
  metricValue: { color: colors.text, fontSize: type.title, fontWeight: weight.strong, fontVariant: ['tabular-nums'] },
  metricLarge: { fontSize: type.heading - 2 },
  metricSmall: { fontSize: type.small },
  exact: { paddingTop: spacing.md, borderTopColor: colors.border, borderTopWidth: StyleSheet.hairlineWidth, gap: spacing.sm },
  scopeBanner: {
    flexDirection: 'row', alignItems: 'center', gap: spacing.xs,
    paddingHorizontal: spacing.sm, paddingVertical: 6,
    borderRadius: radius.item, backgroundColor: colors.tonalBg,
    borderWidth: StyleSheet.hairlineWidth, borderColor: colors.border,
  },
  scopeBannerText: { color: colors.textSecondary, fontSize: type.caption, lineHeight: 16 },
  exactLines: { gap: spacing.xs },
  toolbar: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  filters: { flexDirection: 'row', alignItems: 'center', gap: spacing.md, flexShrink: 1 },
  filtersWide: { gap: spacing.xl },
  filtersTight: { gap: spacing.sm },
  filter: { minHeight: 44, flexShrink: 1, justifyContent: 'center', borderBottomWidth: 2, borderBottomColor: 'transparent' },
  filterActive: { borderBottomColor: colors.accent },
  filterLabel: { textAlign: 'center', fontSize: type.body - 1, color: colors.textSecondary, fontVariant: ['tabular-nums'] },
  smallFilter: { fontSize: type.caption },
  activeLabel: { color: colors.accent, fontWeight: weight.strong },
  actions: { flexDirection: 'row', alignItems: 'center' },
  sort: { minHeight: 44, minWidth: 40, alignItems: 'center', justifyContent: 'center', flexDirection: 'row', gap: spacing.xs },
  searchWrap: { marginBottom: spacing.sm },
  search: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm, paddingLeft: spacing.md,
    backgroundColor: colors.card, borderRadius: radius.control },
  searchWide: { width: 232, marginRight: spacing.lg },
  field: { minHeight: 40, fontSize: type.body, color: colors.text, paddingVertical: spacing.sm },
  message: { alignItems: 'center', paddingVertical: spacing.xl, gap: spacing.lg },
  retry: { backgroundColor: colors.tonalBg, borderRadius: radius.control, paddingHorizontal: spacing.lg, minHeight: 44, justifyContent: 'center' },
  notice: { fontSize: type.body, color: colors.textSecondary, textAlign: 'center' },
  tableLabels: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm, paddingHorizontal: spacing.md, paddingVertical: 9 },
  heading: { width: '12%', textAlign: 'right' },
  shareColumn: { width: '17%', paddingLeft: spacing.sm },
  right: { textAlign: 'right' },
  shareNumber: { minWidth: 44, textAlign: 'right', fontVariant: ['tabular-nums'] },
  row: { backgroundColor: colors.card, overflow: 'hidden', borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: colors.border },
  first: { borderTopLeftRadius: radius.surface, borderTopRightRadius: radius.surface },
  last: { borderBottomLeftRadius: radius.surface, borderBottomRightRadius: radius.surface, borderBottomWidth: 0 },
  node: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm, minHeight: 54, paddingHorizontal: spacing.md, paddingVertical: spacing.sm },
  rankBox: { width: 24, height: 24, borderRadius: radius.item, alignItems: 'center', justifyContent: 'center' },
  rankTop: { backgroundColor: colors.tonalBg },
  rank: { color: colors.textSecondary, fontSize: type.small, fontVariant: ['tabular-nums'] },
  nameColumn: { gap: 5 },
  name: { color: colors.text, fontSize: type.body, fontWeight: weight.medium },
  track: { overflow: 'hidden', backgroundColor: colors.subtleFill, height: 4, borderRadius: radius.pill },
  bar: { height: '100%', borderRadius: radius.pill, backgroundColor: colors.accent },
  column: { alignItems: 'flex-end', width: '12%' },
  number: { alignItems: 'flex-end', maxWidth: '42%', minWidth: '24%' },
  value: { color: colors.text, fontSize: type.body, fontWeight: weight.strong, fontVariant: ['tabular-nums'] },
  figure: { color: colors.text, fontSize: type.body - 1, fontVariant: ['tabular-nums'] },
  chevron: { width: 16, alignItems: 'center' },
  hover: { backgroundColor: colors.subtleFill },
  details: { padding: spacing.lg, gap: spacing.md, borderTopColor: colors.border, borderTopWidth: StyleSheet.hairlineWidth },
  models: { gap: spacing.sm },
});
