import { useChatTheme } from './chat-theme';
import { useEffect, useRef, useState } from 'react';
import { Pressable, View } from 'react-native';
import { cancelQueuedDelivery, fetchScopedStatus, replaceQueuedDelivery, type HubConfig, type QueueActionResult } from './api';
import { Ionicons } from './icons';
import { Text, TextInput } from './ui-text';
import { radius, spacing, type as typeScale, weight } from './theme';
import { parseHubTimestampMs } from './chat-waiting-stage';
import { confirmedQueueOutcome, idleRecipients, type Recipient, queueClock, queueDisplay, type TaskQueueReceipt } from './task-queue-receipt';
import { t } from './i18n';
import './i18n-chat';
import { useTranslation } from './i18n-react';

type Props = {
  cfg: HubConfig; taskId: string; original?: string; queue: TaskQueueReceipt; foreground: boolean; canAct: boolean;
  primaryRoute?: 'attachment' | 'command';
  replacement?: Recipient & { content: string; network: string; expires: string };
  refresh: () => Promise<unknown>;
};

const queueAction = (colors: ReturnType<typeof useChatTheme>['colors']) =>
  (label: string, run: () => void, testID: string, tone: 'danger' | 'quiet' | 'primary' = 'primary') => {
  return (
    <Pressable onPress={run} testID={'task-queue-' + testID} accessibilityRole="button" accessibilityLabel={label}
      style={({ pressed }) => ({ minHeight: 44, flexGrow: 1, alignItems: 'center', justifyContent: 'center', opacity: pressed ? 0.6 : 1 })}>
      <Text style={{ fontSize: typeScale.body, fontWeight: weight.strong, color: tone === 'danger' ? colors.failed : tone === 'quiet' ? colors.textSecondary : colors.accent }}>{label}</Text>
    </Pressable>
  );
}

function ReplacementActions({ cfg, taskId, queue, replacement: source, refresh, revision, waiting }: Props & {
  waiting?: { keep: () => void; cancel: () => void };
  revision: string; replacement: NonNullable<Props['replacement']>;
}) {
  const { colors } = useChatTheme();
  const action = queueAction(colors);
  const [targets, setTargets] = useState<Recipient[] | null>(null);
  const [target, setTarget] = useState<Recipient | null>(null);
  const [search, setSearch] = useState('');
  const [page, setPage] = useState(0);
  const [state, setState] = useState<'fetchFailed' | 'missingIds' | 'loading' | 'working' | Awaited<ReturnType<typeof replaceQueuedDelivery>> | null>(null);
  const busy = useRef(false);
  const request = useRef(0);
  const canTransfer = queue.actions?.includes('transfer');
  const valid = () => (parseHubTimestampMs(source.expires) ?? 0) > Date.now() &&
    (!waiting || queueDisplay(queue, Date.now()).waitingTransfer === revision);
  async function choose() {
    if (!canTransfer || busy.current) return;
    if (!valid()) { setState('changed'); return; }
    const attempt = ++request.current;
    setState('loading');
    try {
      const { sessions } = await fetchScopedStatus({ ...cfg, networkId: source.network }, { includeNodeId: true });
      if (attempt !== request.current) return;
      const idle = idleRecipients(sessions, source.network, source);
      if (!idle.length && sessions.some(row => row.network_id === source.network && row.status === 'idle' &&
        row.alias !== source.alias && !row.node_id)) {
        setState('missingIds');
        return;
      }
      setTargets(idle);
      setState(null);
    } catch {
      if (attempt === request.current) setState('fetchFailed');
    }
  }
  async function send() {
    if (!target || busy.current) return;
    if (!valid()) { setState('changed'); return; }
    const move = source.node_id !== target.node_id;
    if (move ? !canTransfer : !!waiting) return;
    busy.current = true;
    setState('working');
    const result = await replaceQueuedDelivery(cfg, taskId, revision, move ? target.node_id : undefined);
    setState(result);
    await refresh().catch(() => {});
    busy.current = false;
  }
  const hint = (s: string) => <Text accessibilityLiveRegion="polite" style={{ color: colors.textSecondary,
    fontSize: typeScale.small, lineHeight: 20, marginTop: spacing.sm }}>{s}</Text>;
  const buttons = (children: React.ReactNode) => <View style={{ flexDirection: 'row', flexWrap: 'wrap', columnGap: spacing.sm }}>{children}</View>;
  const back = action(t('chat.queue.back'), () => {
    request.current++; setTarget(null); setTargets(null); setSearch(''); setPage(0); setState(null);
  }, 'return', 'quiet');
  if (state) return <>{hint(t('chat.queue.' + state))}
    {state === 'loading' || state === 'fetchFailed' || state === 'missingIds' ? back : waiting && state !== 'working'
      ? action(t('chat.queue.refresh'), () => { void refresh().catch(() => {}); }, 'refresh') : null}</>;
  if (target) return <>
    <Text style={{ color: colors.text, fontSize: typeScale.body, fontWeight: weight.strong }}>
      {t('chat.queue.sendTo', { name: target.alias })}
    </Text>
    <Text selectable style={{ fontSize: typeScale.body, lineHeight: 21, marginVertical: spacing.sm, color: colors.text }}>{source.content}</Text>
    {hint(t(waiting ? 'chat.queue.moveScope' : 'chat.queue.scope'))}
    {buttons(<>{back}{action(t(waiting ? 'chat.queue.moveOnce' : 'chat.queue.sendOnce'), () => { void send(); }, 'send-once')}</>)}
  </>;
  if (targets) {
    const matches = targets.filter(r => r.alias.toLowerCase().includes(search.trim().toLowerCase()));
    return <>
      {hint(t(!targets.length ? 'chat.queue.none' : 'chat.queue.choose'))}
      {targets.length > 5 && <TextInput testID="task-queue-search" value={search} onChangeText={value => { setPage(0); setSearch(value); }}
        autoCapitalize="none" autoCorrect={false} placeholder={t('chat.queue.search')} accessibilityLabel={t('chat.queue.search')}
        placeholderTextColor={colors.textMuted} style={{ minHeight: 44, color: colors.text, fontSize: typeScale.body,
          borderBottomColor: colors.border, borderBottomWidth: 1 }} />}
      {matches.length === 0 && targets.length > 0 && hint(t('chat.queue.noMatch'))}
      {matches.slice(page * 5, page * 5 + 5).map(r =>
        <Pressable key={r.node_id} testID="task-queue-recipient" accessibilityRole="button" accessibilityLabel={r.alias}
          onPress={() => setTarget(r)} style={({ pressed }) => ({ minHeight: 44, flexDirection: 'row', alignItems: 'center', opacity: pressed ? 0.6 : 1 })}>
          <Text style={{ flex: 1, fontSize: typeScale.body, color: colors.text }}>{r.alias}</Text>
          <Ionicons name="chevron-forward" size={16} color={colors.textMuted} />
        </Pressable>)}
      {buttons(<>{back}
        {page > 0 && action(t('chat.queue.previous'), () => setPage(page - 1), 'previous')}
        {matches.length > page * 5 + 5 && action(t('chat.queue.more'), () => setPage(page + 1), 'more')}
      </>)}
    </>;
  }
  return buttons(<>
    {waiting ? action(t('chat.queue.keep'), waiting.keep, 'keep', 'quiet')
      : action(t('chat.queue.retry'), () => setTarget(source), 'retry')}
    {canTransfer ? action(t('chat.queue.transfer'), () => { void choose(); }, 'transfer') : null}
    {waiting ? action(t('chat.queue.cancel'), waiting.cancel, 'cancel', 'quiet') : null}
  </>);
}

export default function TaskQueueNotice(props: Props) {
  const { colors } = useChatTheme();
  const action = queueAction(colors);
  const { cfg, taskId, queue, foreground, canAct, refresh, original, replacement } = props;
  useTranslation();
  const [expanded, setExpanded] = useState(false);
  const [kept, setKept] = useState(false);
  const [diagnostic, setDiagnostic] = useState(false);
  const [confirm, setConfirm] = useState(false);
  const [result, setResult] = useState<QueueActionResult | 'working' | null>(null);
  const [clock, setClock] = useState(Date.now);
  const busy = useRef(false);
  const view = queueDisplay(queue, Math.max(Date.now(), clock));
  const { removed, verify, cancellation } = view;
  const outcome = confirmedQueueOutcome(queue);
  const revision = canAct && !confirm && !result && replacement && (!cfg.networkId || cfg.networkId === replacement.network) &&
    (parseHubTimestampMs(replacement.expires) ?? 0) > Date.now() ? view.replacement ?? view.waitingTransfer : undefined;
  // Just update relative labels. No per-message network polling or retries.
  useEffect(() => {
    if (!foreground || removed || verify) return;
    const now = Date.now();
    const next = Math.min(now + 60_000, ...[queue.deadline_at, queue.next_update_at].map(s => Date.parse(s ?? '')).filter(n => n > now));
    const id = setTimeout(() => setClock(Date.now()), next - now + 20);
    return () => clearTimeout(id);
  }, [foreground, removed, verify, queue.deadline_at, queue.next_update_at, clock]);
  const route = !removed && !verify && !outcome ? props.primaryRoute : undefined;
  const waitTitle = route === 'attachment' ? 'chat.queue.filePrimary' : route === 'command' ? 'chat.queue.primary'
    : queue.phase === 'waiting' ? 'chat.queue.waiting' : 'chat.queue.busy';
  const title = outcome ? t('chat.queue.' + outcome) : removed ? (queue.reason === 'sender_limit' ? t('chat.queue.senderLimit') :
    queue.reason === 'queue_full' ? t('chat.queue.full') : t('chat.queue.held')) :
    verify ? t('chat.queue.verify') : t(waitTitle);
  const elapsed = view.minutes ? t('chat.queue.elapsed', { n: view.minutes }) : t('chat.queue.justNow');
  const update = t(view.time === 'next' ? 'chat.queue.next' : 'chat.queue.deadline', { time: view.clock });
  const detail = outcome ? t('chat.queue.once') : removed && revision ? t(queue.actions?.includes('transfer') ? 'chat.queue.options' : 'chat.queue.retry') : removed ? t('chat.queue.saved') : verify ? t('chat.queue.verifyHelp') :
    [elapsed, update].join(' · ');
  const show = expanded || (queue.phase === 'attention' && !kept && canAct && !!cancellation) || confirm;
  const compact = show && !route ? (removed || verify ? '' : elapsed) : route && !view.minutes ? update : detail;
  const body = removed || verify ? detail : [
    route === 'attachment' ? t('chat.queue.filePrimaryHelp') : route ? t('chat.queue.primaryHelp') : null,
    queue.waiting_ahead ? t('chat.queue.position', { n: queue.waiting_ahead }) : null,
    t('chat.queue.keepUntil', { time: queueClock(queue.deadline_at) }),
  ].filter(Boolean).join(route ? '\n' : ' ');
  async function cancel() {
    if (!canAct || !cancellation || busy.current) return;
    busy.current = true;
    setConfirm(false);
    setExpanded(true);
    setResult('working');
    const outcome = await cancelQueuedDelivery(cfg, taskId, cancellation);
    setResult(outcome);
    await refresh().catch(() => {});
    busy.current = false;
  }
  const keep = () => { setKept(true); setExpanded(false); };
  const askCancel = () => setConfirm(true);
  const full = show && !original;
  const toggle = () => { setExpanded(!show); setKept(true); setConfirm(false); setDiagnostic(false); };
  return (
    <View testID="task-queue-notice" style={{ alignSelf: 'flex-end', maxWidth: 360, width: '100%', marginTop: original ? 0 : spacing.sm,
      paddingHorizontal: full ? spacing.md : 0, borderRadius: radius.surface, backgroundColor: full ? colors.card : 'transparent' }}>
      <Pressable testID="task-queue-toggle" accessibilityRole="button" accessibilityState={{ expanded: show }}
        accessibilityLabel={title + ' · ' + detail} onPress={toggle}
        style={({ pressed }) => ({ minHeight: 44, flexDirection: 'row', alignItems: 'center', justifyContent: show ? 'flex-start' : 'flex-end',
          gap: spacing.sm, opacity: pressed ? 0.7 : 1 })}>
        <Ionicons name={removed ? 'pause-circle-outline' : 'time-outline'} size={17} color={show ? colors.accent : colors.textSecondary} />
        <Text style={{ flexGrow: show ? 1 : 0, flexShrink: 1, fontSize: show ? typeScale.body : typeScale.small,
          color: colors.textSecondary, lineHeight: 20 }}>
          <Text style={{ fontWeight: weight.strong, color: colors.text }}>{title}</Text>{compact ? ' · ' + compact : ''}
        </Text>
        <Ionicons name={show ? 'chevron-up' : 'chevron-down'} size={14} color={colors.textMuted} />
      </Pressable>
      {show ? <>
        {(!revision || !removed) && <Text accessibilityLiveRegion="polite" style={{ fontSize: typeScale.body, lineHeight: 21, color: colors.textSecondary, marginBottom: spacing.sm }}>
          {result ? t('chat.queue.' + result) : confirm && cancellation ? t('chat.queue.ask') : body}
        </Text>}
        {revision && replacement ? <ReplacementActions key={removed ? 'exited' : 'waiting'} {...props}
          revision={revision} replacement={replacement} waiting={removed ? undefined : { keep, cancel: askCancel }} /> : null}
        {diagnostic && original ? <Text selectable style={{ fontSize: typeScale.small, lineHeight: 19, color: colors.textSecondary }}>{original}</Text> : null}
        {result !== 'working' && (!revision || removed) && <View style={{ flexDirection: 'row', flexWrap: 'wrap', borderTopWidth: 1, borderTopColor: colors.border, columnGap: spacing.sm }}>
          {result || verify || removed || !canAct || !cancellation ? <>
            {original ? action(t(diagnostic ? 'chat.codexIdle.collapse' : 'chat.codexIdle.expand'), () => setDiagnostic(v => !v), 'diagnostic', 'quiet') : null}
            {action(t('chat.queue.refresh'), () => { void refresh().catch(() => {}); }, 'refresh')}
          </> : confirm ? <>
            {action(t('chat.queue.back'), () => setConfirm(false), 'back')}
            {action(t('chat.queue.yes'), () => { void cancel(); }, 'confirm', 'danger')}
          </> : <>
            {action(t('chat.queue.keep'), keep, 'keep')}
            {action(t('chat.queue.cancel'), askCancel, 'cancel', 'quiet')}
          </>}
        </View>}
      </> : null}
    </View>
  );
}
