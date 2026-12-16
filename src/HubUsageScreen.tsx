import { useEffect, useMemo, useState } from 'react';
import { ActivityIndicator, FlatList, Pressable, StyleSheet, View } from 'react-native';
import { fetchHubNodes, type HubConfig } from './api';
import { colors, onThemeChange, radius, spacing, type, weight } from './theme';
import { Text, TextInput } from './ui-text';
import { uiScale } from './ui-scale';
import { useTranslation } from './i18n-react';
import './i18n-hub-usage';
import './i18n-chat';
import { Ionicons } from './icons';
import { PANE_BACK_TEST_ID, paneShowsBack } from './pane-header';
import { readUsage, resolveUsageNetwork, UsageHttpError } from './hub-usage-api';
import {
  parseUsageModels, parseUsageReport, summarizeUsage, visibleUsageRows,
  type UsageDirectory, type UsageHours, type UsageRow,
} from './hub-usage-model';

type Props = { cfg: HubConfig; onBack?: () => void; desktop?: boolean };
type Styles = ReturnType<typeof makeStyles>;
type Scope = { cfg: HubConfig; network: string; hours: UsageHours };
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
  const { t } = useTranslation();
  const [theme, setTheme] = useState(0);
  useEffect(() => onThemeChange(() => setTheme(n => n + 1)), []);
  const s = useMemo(makeStyles, [theme]);
  const [hours, setHours] = useState<UsageHours>(24);
  const [tick, setTick] = useState(0);
  const [width, setWidth] = useState(0);
  const [network, setNetwork] = useState('');
  const [directory, setDirectory] = useState<UsageDirectory | null>();
  const [rows, setRows] = useState<UsageRow[] | null>(null);
  const [error, setError] = useState('');
  const [query, setQuery] = useState('');
  const [ascending, setAscending] = useState(false);
  const [expanded, setExpanded] = useState<string | null>(null);
  const wide = width >= 740;
  const refresh = (next: UsageHours) => {
    setExpanded(null);
    setRows(null);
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
      setNetwork(id);
      const raw = await readUsage(cfg, id, hours, ctrl.signal);
      if (active) setRows(parseUsageReport(raw, id, hours));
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

  const report = useMemo(() => summarizeUsage(rows ?? [], directory ?? [], network), [rows, directory, network]);
  const visible = useMemo(() => visibleUsageRows(report.rows, query, ascending), [report.rows, query, ascending]);
  const { reported, totals } = report;
  const missing = report.rows.length - reported;
  const busy = !rows && !error;
  const totalLabel = reported ? integer(totals.total) : '—';
  const { fontMultiplier } = uiScale();
  // RN Web ignores adjustsFontSizeToFit. Leave room for the card and page padding.
  const innerWidth = width - 4 * spacing.lg;
  const totalSize = Math.min(30, Math.max(type.small, Math.floor(innerWidth / (0.74 * totalLabel.length * fontMultiplier))));
  const metricDigits = integer(Math.max(totals.input, totals.output, totals.cache)).length;
  const stackedMetrics = innerWidth < 3 * metricDigits * type.body * 0.74 * fontMultiplier + 2 * spacing.sm;
  const periods = (
    <View style={[s.segments, wide && s.segmentsWide]}>
      {ranges.map(n => (
        <Pressable key={n} testID={`usage-period-${n}`} accessibilityRole="button" accessibilityState={{ selected: n === hours }}
          onPress={() => { if (n !== hours) refresh(n); }}
          style={({ pressed }) => [s.tab, n === hours && s.selected, pressed && s.pressed]}>
          <Text style={[s.tabLabel, n === hours && s.selectedLabel]}>{t(`hubUsage.window${n}`)}</Text>
        </Pressable>
      ))}
    </View>
  );
  const header = (
    <View style={s.head}>
      <View style={s.line}>
        {paneShowsBack(desktop) && onBack ? (
          <Pressable testID={PANE_BACK_TEST_ID} accessibilityRole="button" accessibilityLabel={t('chat.back')} onPress={onBack} style={s.back}>
            <Ionicons name="chevron-back" size={23} color={colors.text} />
          </Pressable>
        ) : null}
        <Text style={[s.title, s.flex]}>{t('server.hub.usage')}</Text>
        {wide && periods}
        <Pressable testID="usage-refresh" accessibilityRole="button" accessibilityLabel={t('hubUsage.refresh')}
          disabled={busy} style={({ pressed }) => [s.icon, pressed && s.pressed]} onPress={() => refresh(hours)}>
          {busy ? <ActivityIndicator size="small" color={colors.accent} /> : <Ionicons name="refresh-outline" size={20} color={colors.accent} />}
        </Pressable>
      </View>
      {!wide && periods}
    </View>
  );

  const summary = (
    <View style={s.overview}>
      <View style={s.card}>
        <View style={s.wrap}>
          <Text style={s.muted}>{t('hubUsage.total')}</Text>
          <Text style={s.muted} testID="usage-coverage">{t('hubUsage.reported', { count: reported })}
            {missing ? ' · ' + t('hubUsage.missing', { count: missing }) : ''}</Text>
        </View>
        <Text style={[s.total, { fontSize: totalSize }]} testID="usage-total" selectable>{totalLabel}</Text>
        {reported ? (
          <View style={[s.metrics, stackedMetrics && s.stacked]}>
            {(['input', 'output', 'cache'] as const).map(k => (
              <View key={k} style={stackedMetrics ? s.metricLine : s.flex}>
                <Text style={s.muted}>{t(`hubUsage.${k}`)}</Text>
                <Text testID={`usage-${k}`} style={s.value}>{integer(totals[k])}</Text>
              </View>
            ))}
          </View>
        ) : null}
        <Text style={s.note}>{t(reported ? 'hubUsage.note' : 'hubUsage.none')}</Text>
        {!directory && <Text style={s.note}>{t(directory === null ? 'hubUsage.directory' : 'hubUsage.directoryLoading')}</Text>}
      </View>
      <View style={s.line}>
        <Text style={[s.subtitle, s.flex]}>{t('hubUsage.nodes')} · {visible.length}</Text>
        <Pressable accessibilityRole="button" testID="usage-sort" onPress={() => setAscending(a => !a)}
          style={({ pressed }) => [s.line, s.sort, pressed && s.pressed]}>
          <Text style={s.muted}>{t(ascending ? 'hubUsage.up' : 'hubUsage.down')}</Text>
          <Ionicons name={ascending ? 'arrow-up' : 'arrow-down'} size={15} color={colors.textSecondary} />
        </Pressable>
      </View>
      <View style={s.search}>
        <Ionicons name="search-outline" size={18} color={colors.textSecondary} />
        <TextInput testID="usage-search" style={[s.flex, s.field]} value={query} onChangeText={setQuery}
          autoCorrect={false} autoCapitalize="none" placeholder={t('hubUsage.search')} accessibilityLabel={t('hubUsage.search')}
          placeholderTextColor={colors.textSecondary} />
        {query ? <Pressable style={s.icon} accessibilityRole="button" accessibilityLabel={t('hubUsage.clear')} onPress={() => setQuery('')}>
          <Ionicons name="close-circle" size={17} color={colors.textSecondary} />
        </Pressable> : null}
      </View>
      {wide && visible.length > 0 ? <View style={s.tableLabels}>
        <Text style={[s.flex, s.muted]}>{t('hubUsage.node')}</Text>
        {(['input', 'output', 'cache', 'amount'] as const).map(k => (
          <Text key={k} style={[s.muted, s.heading]}>{t(`hubUsage.${k}`)}</Text>
        ))}
        <View style={{ width: 16 }} />
      </View> : null}
    </View>
  );
  return (
    <View testID="hub-usage" style={s.root} onLayout={e => setWidth(e.nativeEvent.layout.width)}>
      <View style={s.page}>
        {header}
        {rows ? <FlatList<UsageRow> testID="usage-list" keyboardShouldPersistTaps="handled" keyboardDismissMode="on-drag"
          style={s.flex} contentContainerStyle={s.list} data={visible} keyExtractor={row => row.id}
          ListHeaderComponent={summary}
          ListEmptyComponent={query.trim() ? <Text style={s.notice}>{t('hubUsage.empty')}</Text> : null}
          renderItem={({ item }) => <NodeRow row={item} network={network} hours={hours} cfg={cfg} total={totals.total}
            s={s} wide={wide} open={expanded === item.id} toggle={() => setExpanded(v => v === item.id ? null : item.id)} />}
        /> : (
          <View style={s.message} testID={error ? 'usage-error' : 'usage-loading'}>
            <Text accessibilityLiveRegion="polite" style={s.notice}>{t(error || 'hubUsage.loading')}</Text>
            {error ? <Pressable style={s.retry} testID="usage-retry" accessibilityRole="button" onPress={() => refresh(hours)}>
              <Text style={s.subtitle}>{t('hubUsage.retry')}</Text>
            </Pressable> : null}
          </View>
        )}
      </View>
    </View>
  );
}

function NodeRow({ row, total, cfg, network, hours, s, wide, open, toggle }: Scope & {
  row: UsageRow; total: number; s: Styles; wide: boolean; open: boolean; toggle: () => void;
}) {
  const { t } = useTranslation();
  const c = row.counts;
  const name = row.name || row.alias || row.id;
  return (
    <View style={[s.row, wide ? s.tableRow : s.mobileRow]}>
      <Pressable testID={`usage-row-${row.id}`} accessibilityRole="button" accessibilityState={{ expanded: open }} onPress={toggle}
        style={({ pressed, hovered }: any) => [s.node, (hovered || open) && s.hover, pressed && s.pressed]}>
        <View style={s.flex}>
          <Text style={s.name} numberOfLines={1}>{name}</Text>
          {row.alias && row.alias !== name ? <Text numberOfLines={1} style={s.muted}>@{row.alias}</Text> : null}
          {c && total > 0 ? <View style={s.track}>
            <View style={[s.bar, { width: `${100 * c.total / total}%` }]} />
          </View> : null}
        </View>
        {wide && (['input', 'output', 'cache'] as const).map(k => <View key={k} style={s.column}>
          <Text style={s.figure}>{c ? integer(c[k]) : '—'}</Text>
        </View>)}
        <View style={wide ? s.column : s.number}>
          {c ? <>
            <Text testID={`usage-amount-${row.id}`} style={s.value}>{integer(c.total)}</Text>
            <Text style={s.muted}>{share(c.total, total)}</Text>
          </> : <Text style={s.muted}>{t('hubUsage.unreported')}</Text>}
        </View>
        <Ionicons name={open ? 'chevron-up' : 'chevron-down'} size={16} color={colors.textSecondary} />
      </Pressable>
      {open ? <View style={s.details} testID={`usage-detail-${row.id}`}>
        <Text selectable style={s.note}>{t('hubUsage.id')}　{row.id}</Text>
        {c ? <>
          <View style={s.wrap}>
            {(wide ? ['turns'] as const : ['input', 'output', 'cache', 'turns'] as const).map(k =>
              <Text key={k} style={s.figure}>{t(`hubUsage.${k}`)}　{integer(c[k])}</Text>)}
          </View>
          <ModelDetail cfg={cfg} hours={hours} network={network} id={row.id} s={s} />
        </> : null}
      </View> : null}
    </View>
  );
}

// No per-node requests until a user asks for a reported node's breakdown.
function ModelDetail({ cfg, network, hours, id, s }: Scope & { id: string; s: Styles }) {
  const { t } = useTranslation();
  const [models, setModels] = useState<ReturnType<typeof parseUsageModels>>();
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    const ctrl = new AbortController();
    let active = true;
    const timer = setTimeout(() => ctrl.abort(), 12000);
    void readUsage(cfg, network, hours, ctrl.signal, id)
      .then(raw => { if (active) setModels(parseUsageModels(raw, network, hours, id)); })
      .catch(() => { if (active) setFailed(true); })
      .finally(() => clearTimeout(timer));
    return () => { active = false; clearTimeout(timer); ctrl.abort(); };
  }, [cfg.serverUrl, cfg.token, network, hours, id]);
  if (!models?.length) return <Text style={s.note}>
    {t(failed ? 'hubUsage.modelFailed' : models === undefined ? 'hubUsage.loading' : 'hubUsage.modelNone')}
  </Text>;
  return <View style={s.models}>
    <Text style={s.muted}>{t('hubUsage.model')}</Text>
    {models.map(m => <View style={s.line} key={m.model}>
      <Text style={[s.flex, s.figure]} selectable>{m.model}</Text>
      <Text style={s.value}>{integer(m.total)}</Text>
    </View>)}
  </View>;
}

const makeStyles = () => StyleSheet.create({
  root: { flex: 1, backgroundColor: colors.bg, alignItems: 'center' },
  page: { flex: 1, width: '100%', maxWidth: 980, minHeight: 0, paddingHorizontal: spacing.lg },
  flex: { flex: 1, minWidth: 0 },
  head: { gap: spacing.sm, paddingTop: spacing.sm, paddingBottom: spacing.md },
  line: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
  wrap: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', gap: spacing.sm },
  title: { color: colors.text, fontSize: type.heading, fontWeight: weight.strong },
  subtitle: { color: colors.text, fontSize: type.title, fontWeight: weight.strong },
  back: { height: 44, width: 44, marginLeft: -spacing.md, alignItems: 'center', justifyContent: 'center' },
  icon: { width: 44, height: 44, justifyContent: 'center', alignItems: 'center', borderRadius: radius.item },
  pressed: { opacity: 0.6 },
  segments: { flexDirection: 'row', backgroundColor: colors.subtleFill, borderRadius: radius.control, padding: 3 },
  segmentsWide: { width: 362 },
  tab: { minHeight: 40, flex: 1, justifyContent: 'center', alignItems: 'center', borderRadius: radius.item, paddingHorizontal: 2 },
  selected: { backgroundColor: colors.card },
  tabLabel: { color: colors.textSecondary, fontSize: type.body - 1, textAlign: 'center' },
  selectedLabel: { color: colors.text, fontWeight: weight.strong },
  list: { paddingBottom: spacing.xl * 2 },
  overview: { gap: spacing.sm, paddingBottom: spacing.md },
  card: { padding: spacing.lg, borderRadius: radius.surface, backgroundColor: colors.card, gap: spacing.sm },
  total: { color: colors.text, fontWeight: weight.strong, fontVariant: ['tabular-nums'] },
  tableLabels: { flexDirection: 'row', gap: spacing.md, paddingHorizontal: spacing.md, paddingTop: spacing.sm },
  heading: { width: '15%', textAlign: 'right' },
  tableRow: { borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: colors.border },
  stacked: { flexDirection: 'column' },
  metricLine: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: spacing.sm },
  metrics: { flexDirection: 'row', gap: spacing.sm, paddingTop: spacing.md, borderTopColor: colors.border, borderTopWidth: StyleSheet.hairlineWidth },
  muted: { color: colors.textSecondary, fontSize: type.small, lineHeight: 18 },
  value: { fontSize: type.body, color: colors.text, fontVariant: ['tabular-nums'], fontWeight: weight.strong },
  figure: { color: colors.text, fontSize: type.body - 1, fontVariant: ['tabular-nums'] },
  note: { fontSize: type.small, lineHeight: 18, color: colors.textSecondary },
  sort: { minHeight: 44, gap: spacing.xs },
  search: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm, minHeight: 44,
    backgroundColor: colors.card, borderRadius: radius.control, paddingLeft: spacing.md },
  field: { minHeight: 44, fontSize: type.body, color: colors.text, paddingVertical: spacing.sm },
  message: { alignItems: 'center', paddingVertical: spacing.xl, gap: spacing.lg },
  retry: { backgroundColor: colors.tonalBg, borderRadius: radius.control, paddingHorizontal: spacing.lg, minHeight: 44, justifyContent: 'center' },
  notice: { fontSize: type.body, color: colors.textSecondary, textAlign: 'center', marginTop: spacing.lg },
  row: { backgroundColor: colors.card, overflow: 'hidden' },
  mobileRow: { borderRadius: radius.control, marginBottom: spacing.sm },
  node: { flexDirection: 'row', alignItems: 'center', gap: spacing.md, minHeight: 70, paddingHorizontal: spacing.md, paddingVertical: spacing.md },
  name: { color: colors.text, fontSize: type.body, fontWeight: weight.medium },
  track: { marginTop: spacing.sm, overflow: 'hidden', backgroundColor: colors.subtleFill, height: 4, borderRadius: radius.pill, maxWidth: 260 },
  bar: { height: '100%', borderRadius: radius.pill, backgroundColor: colors.accent },
  column: { alignItems: 'flex-end', width: '15%' },
  number: { alignItems: 'flex-end', maxWidth: '48%' },
  hover: { backgroundColor: colors.subtleFill },
  details: { padding: spacing.md, gap: spacing.md, borderTopColor: colors.border, borderTopWidth: StyleSheet.hairlineWidth },
  models: { gap: spacing.sm },
});
