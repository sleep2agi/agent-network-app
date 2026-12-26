import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ActivityIndicator, Platform, Pressable, View } from 'react-native';
import { AppSwitch } from './AppSwitch';
import { fetchNodeConfig, updateNodeConfig, type HubConfig, type NodeConfigRead } from './api';
import { useTranslation } from './i18n-react';
import './i18n-parallel-sessions';
import { Ionicons } from './icons';
import { taskCaption } from './node-task-progress';
import { taskPreview } from './node-task-view';
import type { NodeTaskRow } from './node-tasks';
import { sessionBusy, sessionLimits, visibleSlots, sessionOccupancy, confirmationStillCurrent, currentSetting, sessionBlock, sessionResult, taskRef, type ParallelDraft, type SessionRequest } from './parallel-sessions';
import { colors, radius, spacing, type as size, weight } from './theme';
import { Text } from './ui-text';
import { usePoll } from './usePoll';

type Props = {
  cfg: HubConfig; nodeId?: string | null; alias: string; active?: boolean; readOnly?: boolean;
  settingsOnly?: 'chat' | 'overview';
  rows: NodeTaskRow[]; onLocate?: (taskId: string) => void;
};

// The settings shortcut never fetches a task list. The runtime name only
// controls discoverability. The Hub capability response authorizes edits.
export function ParallelSettingsEntry({ runtime, placement, ...props }: Pick<Props, 'cfg' | 'nodeId' | 'alias' | 'readOnly'> & {
  runtime?: string | null; placement: 'chat' | 'overview';
}) {
  if (!/^(?:codex(?:-app-server)?(?:-sdk)?|antigravity(?:-acp|-sdk|-cli)?|agy|grok(?:-build-acp|-acp)?)$/i.test(runtime?.trim() ?? '')) return null;
  return <ParallelSessions {...props} settingsOnly={placement} rows={[]} />;
}

export function ParallelSessions(props: Props) {
  const { cfg, nodeId, alias } = props;
  const stableConfig = useMemo(() => cfg,
    [cfg.serverUrl, cfg.networkId, cfg.profileId, cfg.token, cfg.username, cfg.displayName]);
  if (!nodeId || props.active === false) return null;
  return <CapacityPanel key={JSON.stringify([cfg.serverUrl, cfg.profileId, cfg.networkId, cfg.username, nodeId, alias])}
    {...props} cfg={stableConfig} nodeId={nodeId} />;
}

// RN Web's Switch only covers the track. A wrapping label delegates the
// entire row to its one native checkbox, including disabled and keyboard use.
function SwitchRow({ children, disabled }: { children: React.ReactNode; disabled: boolean }) {
  const row = { flexDirection: 'row', alignItems: 'center', minHeight: 44, gap: spacing.sm } as const;
  if (Platform.OS === 'web') {
    return <label style={{ ...row, display: 'flex', cursor: disabled ? 'default' : 'pointer', userSelect: 'none' }}>
      {children}
    </label>;
  }
  return <View style={row}>{children}</View>;
}

function CapacityPanel({ cfg, nodeId, alias, readOnly, rows, onLocate, settingsOnly }: Props & { nodeId: string }) {
  const { t } = useTranslation();
  const [wide, setWide] = useState(false);
  const [wrapLimits, setWrapLimits] = useState(false);
  const [node, setNode] = useState<NodeConfigRead | null>(null);
  const [draft, setDraft] = useState<ParallelDraft | null>(null);
  const editingRevision = useRef<number | undefined>(undefined);
  const [open, setOpen] = useState(false);
  const [notice, setNotice] = useState<ReturnType<typeof sessionResult> | 'unavailable' | null>(null);
  const [saving, setSaving] = useState(false);
  const request = useRef<SessionRequest | null>(null);
  const writing = useRef(false);
  const confirmedRevision = useRef<number | null>(null);
  const generation = useRef(0);
  const mounted = useRef(true);
  const lastRead = useRef(0);
  useEffect(() => {
    mounted.current = true;
    setNode(null);
    setDraft(null);
    setNotice(null);
    editingRevision.current = undefined;
    confirmedRevision.current = null;
    request.current = null;
    writing.current = false;
    setSaving(false);
    lastRead.current = 0;
    return () => { generation.current++; mounted.current = false; };
  }, [cfg.token]);

  const refresh = useCallback(async () => {
    if (writing.current) return;
    const seq = ++generation.current;
    try {
      const next = await fetchNodeConfig(cfg, nodeId);
      if (seq !== generation.current || !mounted.current || writing.current) return;
      if (!next || next.node_id !== nodeId || (next.alias && next.alias !== alias)) throw new Error('unavailable');
      lastRead.current = Date.now();
      setNode(next);
      if (editingRevision.current !== undefined && editingRevision.current !== next.config_revision) {
        setDraft(null);
        setNotice('changed');
        editingRevision.current = undefined;
      }
      if (request.current) {
        const result = sessionResult(next, request.current, Date.now());
        if (result !== 'pending' && result !== 'unconfirmed') request.current = null;
        const applied = result === 'applied' && !sessionBlock(next);
        confirmedRevision.current = applied ? next.config_revision : null;
        setNotice(result === 'applied' && !applied ? null : result);
      } else {
        const valid = confirmationStillCurrent(next, confirmedRevision.current);
        setNotice(v => v === 'unavailable' || (v === 'applied' && !valid) ? null : v);
      }
    } catch {
      if (seq !== generation.current || !mounted.current) return;
      setNode(null);
      setNotice(request.current ? 'unconfirmed' : 'unavailable');
    }
  }, [cfg, nodeId, alias]);
  const state = node?.multi_session;
  const waiting = saving || notice === 'pending';
  const interval = waiting ? 2_000 : state?.enabled ? 5_000 : 30_000;
  // Changing the interval runs the poll immediately, even right after a receipt.
  // Don't poll when visiting the overview. Keep a pending save observable even if folded.
  const folded = settingsOnly && !open && !waiting;
  usePoll(() => { if (Date.now() - lastRead.current >= 1000) return refresh(); },
    interval, [refresh, interval], folded ? false : undefined);
  const captions = useMemo(() => {
    const out = new Map<string, { id: string; text: string }>();
    if (state?.enabled && state.slots.length) for (const r of rows) {
      const ref = taskRef(r.taskId);
      if (!state.slots.some(s => s.task_ref === ref)) continue;
      const { text, names } = taskCaption(r.content || r.summary);
      out.set(ref, { id: r.taskId, text: taskPreview(text || names[0], r.from, 58) });
    }
    return out;
  }, [state, rows]);

  const loading = !node && !notice && !saving;
  if (loading && !settingsOnly) return null;
  const block = node ? sessionBlock(node) ?? (readOnly ? 'readOnly' : null) : 'unavailable';
  const current = node && currentSetting(node);
  const proposed = draft || current;
  const dirty = !!(current && draft && (draft.enabled !== current.enabled ||
    (draft.enabled && draft.maxWriteWorkers !== current.maxWriteWorkers)));
  const canEdit = !block && !waiting && !request.current;
  const busy = sessionBusy(state);
  const canToggle = canEdit && !busy;
  const liveResize = !!(state?.live_resize_max && state.enabled && proposed?.enabled);
  const canApply = canEdit && !!draft && sessionLimits(state).includes(draft.maxWriteWorkers) && (!busy || liveResize);
  const edit = (next: ParallelDraft | null) => {
    editingRevision.current = next ? node?.config_revision : undefined;
    setDraft(next);
    if (next) setNotice(null);
  };
  const submit = async () => {
    if (!node || !draft || !dirty || writing.current || !canApply) return;
    editingRevision.current = undefined;
    const operation = ++generation.current;
    writing.current = true;
    setSaving(true);
    setNotice('pending');
    const record: SessionRequest = { base: node.config_revision, draft, at: Date.now() };
    try {
      const result = await updateNodeConfig(cfg, { nodeId, baseRevision: record.base,
        patch: { flags: { experimentalMultiSession: draft } } });
      if (!mounted.current || operation !== generation.current) return;
      if (result.ok) request.current = { ...record, id: result.update_id };
      else if (result.conflict) setNotice('changed');
      else if (result.uncertain) request.current = record;
      else setNotice('rejected');
    } catch {
      if (mounted.current && operation === generation.current) request.current = record;
    } finally {
      if (mounted.current && operation === generation.current) {
        writing.current = false;
        setSaving(false);
        setDraft(null);
        void refresh();
      }
    }
  };
  const hint = { color: colors.textSecondary, fontSize: size.small, lineHeight: 18 } as const;
  const label = { color: colors.text, fontSize: size.body, fontWeight: weight.strong } as const;
  const show = open || (!settingsOnly && !!state?.enabled);
  const freshAfterRestart = /^(?:antigravity(?:-acp|-sdk|-cli)?|agy)$/i.test(node?.runtime ?? '');
  const codex = ['codex', 'codex-sdk', 'codex-app-server', 'codex-app-server-sdk'].includes(node?.runtime ?? '');
  return <View testID="parallel-sessions" onLayout={e => setWide(e.nativeEvent.layout.width >= 600)} style={{
    marginBottom: settingsOnly ? 0 : spacing.sm, paddingHorizontal: spacing.md,
    ...(settingsOnly === 'chat' ? { marginHorizontal: spacing.lg, marginTop: spacing.md } : {}),
    borderWidth: 1, borderColor: colors.border, borderRadius: settingsOnly ? radius.surface : radius.control, backgroundColor: colors.card }}>
    <Pressable accessibilityRole="button" testID="parallel-toggle" accessibilityState={{ expanded: open }}
      onPress={() => {
        setOpen(!open);
        edit(null);
        if (!open && folded) {
          // Recheck the revision and idle state before allowing edits.
          lastRead.current = 0;
          setNode(null);
          if (!request.current) setNotice(null);
        } else if (!open && !node && !settingsOnly) void refresh();
      }}
      style={{ flexDirection: 'row', gap: spacing.sm, alignItems: 'center', minHeight: 46 }}>
      <Ionicons name="git-branch-outline" size={17} color={state?.enabled ? colors.accent : colors.textSecondary} />
      <View style={{ flex: 1, flexDirection: wide ? 'row' : 'column', gap: wide ? spacing.md : 1,
        alignItems: wide ? 'center' : 'flex-start', paddingVertical: spacing.sm }}>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: spacing.sm }}>
          <Text style={label}>{t('parallel.title')}</Text>
          <Text style={hint}>{t('parallel.experimental')}</Text>
        </View>
        {!folded && <Text testID="parallel-occupancy" style={[hint, { flexShrink: 1, marginLeft: wide ? 'auto' : 0 }]}>
          {state?.enabled ?
            t(sessionOccupancy(state), { count: state.slots.length, max: state.max_slots }) +
              (state.waiting ? ' · ' + t('parallel.waiting', { n: state.waiting }) : '') :
            dirty ? t('parallel.unsaved') : state && !block ? t('parallel.off') : t('parallel.settings')}
        </Text>}
      </View>
      <Ionicons name={open ? 'chevron-up' : 'chevron-down'} size={16} color={colors.textMuted} />
    </Pressable>
    {notice && (show || notice !== 'unavailable') && <View style={{ paddingBottom: spacing.md, flexDirection: 'row', alignItems: 'center', gap: spacing.sm }}>
      <Text accessibilityLiveRegion="polite" testID="parallel-notice" style={[hint, { flex: 1,
        color: notice === 'applied' ? colors.running : notice === 'rejected' ? colors.failed : colors.textSecondary }]}>{t('parallel.' + notice)}</Text>
      {notice !== 'pending' && notice !== 'applied' && <Pressable accessibilityRole="button" onPress={() => void refresh()}
        style={{ minHeight: 44, justifyContent: 'center' }}><Text style={[label, { color: colors.accent }]}>{t('parallel.refresh')}</Text></Pressable>}
    </View>}
    {open && <View style={{ paddingVertical: spacing.md, borderTopWidth: 1, borderTopColor: colors.border, gap: spacing.sm }}>
      {proposed && state && !state.blocked && <View style={{ gap: spacing.sm }}>
        <View style={{ flexDirection: wide ? 'row' : 'column', gap: wide ? spacing.xl : spacing.sm }}>
          <View style={{ flex: wide ? 1 : undefined, gap: spacing.xs }}>
            <SwitchRow disabled={!canToggle}>
              <Text style={[label, { flex: 1 }]}>{t('parallel.enable')}</Text>
              <AppSwitch hitSlop={12} testID="parallel-switch" accessibilityLabel={t('parallel.enable')} value={proposed.enabled} disabled={!canToggle}
                onValueChange={enabled => edit({ ...proposed, enabled })} />
            </SwitchRow>
            <Text style={hint}>{t(liveResize ? busy ? 'parallel.liveBusy' : 'parallel.live'
              : freshAfterRestart ? 'parallel.renew' : dirty && !proposed.enabled ? 'parallel.disable' : 'parallel.help')}</Text>
          </View>
          {proposed.enabled && <View style={{ width: wide ? state.live_resize_max ? 344 : 260 : '100%', gap: spacing.sm }}>
            <Text style={label}>{t('parallel.limit')}</Text>
            <View accessibilityRole="radiogroup" accessibilityLabel={t('parallel.limit')}
              onLayout={e => setWrapLimits(e.nativeEvent.layout.width < 332)}
              style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 4 }}>
              {sessionLimits(state).map(n => {
                const selected = n === proposed.maxWriteWorkers;
                return <Pressable key={n} accessibilityRole="radio" accessibilityState={{ selected, disabled: !canEdit }}
                  testID={'parallel-limit-' + n} accessibilityLabel={t('parallel.count', { n })} disabled={!canEdit}
                  onPress={() => edit({ ...proposed, maxWriteWorkers: n })}
                  style={{ flexGrow: 1, flexBasis: wrapLimits && state.live_resize_max ? '22%' : 0,
                    minWidth: 44, minHeight: 44, alignItems: 'center', justifyContent: 'center', borderRadius: radius.item,
                    backgroundColor: selected ? colors.tonalBg : colors.bg, borderWidth: 1, borderColor: selected ? colors.accent : colors.border }}>
                  <Text style={[label, { color: selected ? colors.accent : colors.text }]}>{n}</Text>
                </Pressable>;
              })}
            </View>
          </View>}
        </View>
        {proposed.enabled && !state.live_resize_max && !block && <Text style={hint}>{t('parallel.legacy')}</Text>}
        {liveResize && busy && <Text style={hint}>{t('parallel.live')}</Text>}
      </View>}
      {loading && <ActivityIndicator color={colors.textSecondary} />}
      {!loading && block && notice !== block && <Text testID="parallel-reason" style={hint}>{t('parallel.' + block)}</Text>}
      {dirty && <View style={{ flexDirection: 'row', alignItems: 'center', gap: spacing.sm, alignSelf: wide ? 'flex-end' : 'stretch' }}>
        <Pressable accessibilityRole="button" testID="parallel-cancel" onPress={() => edit(null)}
          style={{ minHeight: 44, justifyContent: 'center', paddingHorizontal: spacing.md }}>
          <Text style={label}>{t('parallel.cancel')}</Text>
        </Pressable>
        <Pressable accessibilityRole="button" testID="parallel-save" disabled={!canApply} accessibilityState={{ disabled: !canApply }} onPress={() => void submit()}
          style={{ flex: wide ? undefined : 1, paddingHorizontal: spacing.lg, minHeight: 44, alignItems: 'center', justifyContent: 'center', borderRadius: radius.item, opacity: canApply ? 1 : 0.5, backgroundColor: colors.accent }}>
          <Text style={[label, { color: colors.onAccent }]}>{t(liveResize ? 'parallel.resize' : 'parallel.apply')}</Text>
        </Pressable>
      </View>}
      {proposed?.enabled && <Text style={hint}>{t('parallel.cost')} {t(codex ? 'parallel.codexPin' : 'parallel.pin')}</Text>}
    </View>}
    {show && state?.enabled && <View style={{ paddingVertical: spacing.sm, borderTopColor: colors.border, borderTopWidth: 1 }}>
      {visibleSlots(state).map(id => {
        const slot = state.slots.find(s => s.slot === id);
        const caption = slot?.task_ref ? captions.get(slot.task_ref) : undefined;
        const jump = caption && onLocate ? () => onLocate(caption.id) : undefined;
        return <Pressable key={id} testID={'parallel-slot-' + id} disabled={!jump} accessibilityRole={jump ? 'button' : undefined}
          onPress={jump} style={({ pressed }) => ({ minHeight: jump ? 44 : 33, flexDirection: 'row', alignItems: 'center',
            gap: spacing.sm, opacity: pressed ? 0.65 : 1 })}>
          <View style={{ width: 7, height: 7, borderRadius: radius.mark, backgroundColor: slot ? colors.running : colors.border }} />
          <Text style={[hint, { fontWeight: weight.strong, color: colors.text }]}>{id !== 1 ? t('parallel.extra', { n: id }) : t('parallel.main')}</Text>
          <Text style={[hint, { flex: 1 }]} numberOfLines={1}>{caption?.text}</Text>
          {id > state.max_slots && <Text style={hint}>{t('parallel.retiring')}</Text>}
          <Text style={[hint, { color: slot ? colors.running : colors.textSecondary }]}>{t('parallel.' + (slot?.phase || 'idle'))}</Text>
          {jump && <Ionicons name="chevron-forward" size={13} color={colors.textMuted} />}
        </Pressable>;
      })}
    </View>}
  </View>;
}
