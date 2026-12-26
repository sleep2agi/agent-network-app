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
import { sessionBusy, sessionLimits, sessionOccupancy, confirmationStillCurrent, currentSetting, primaryBody, sessionBlock, sessionResult, sessionSlots, settingsSlots,
  type ParallelDraft, type SessionCapacity, type SessionRequest, type SessionSlot } from './parallel-sessions';
import { colors, radius, spacing, type as size, weight } from './theme';
import { uiScale } from './ui-scale';
import { Text } from './ui-text';
import { usePoll } from './usePoll';

type Props = {
  cfg: HubConfig; nodeId?: string | null; alias: string; active?: boolean; readOnly?: boolean;
  settingsOnly?: 'chat' | 'overview';
  rows: readonly NodeTaskRow[]; onLocate?: (taskId: string) => void;
  readConfig?: () => Promise<NodeConfigRead | null>;
  preview?: SessionCapacity;
};

// The settings shortcut never fetches a task list. The runtime name only
// controls discoverability. The Hub capability response authorizes edits.
export function ParallelSettingsEntry({ runtime, placement, rows = [], ...props }: Omit<Props, 'rows' | 'settingsOnly'> & {
  rows?: readonly NodeTaskRow[];
  runtime?: string | null; placement: 'chat' | 'overview';
}) {
  if (!/^(?:codex(?:-app-server)?(?:-sdk)?|antigravity(?:-acp|-sdk|-cli)?|agy|grok(?:-build-acp|-acp)?)$/i.test(runtime?.trim() ?? '')) return null;
  return <ParallelSessions {...props} settingsOnly={placement} rows={rows} />;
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

// Pressable renders a role rather than an HTML radio. Give the group a single
// tab stop and let the arrow keys move focus and selection together.
export function parallelRadioKeys(selected: boolean, disabled = false) {
  if (Platform.OS !== 'web' || disabled) return {};
  return {
    tabIndex: selected ? 0 as const : -1 as const,
    onKeyDown: (event: React.KeyboardEvent<HTMLElement>) => {
      if (event.altKey || event.ctrlKey || event.metaKey) return;
      const step = event.key === 'ArrowRight' || event.key === 'ArrowDown' ? 1
        : event.key === 'ArrowLeft' || event.key === 'ArrowUp' ? -1 : 0;
      if (!step) return;
      const radios = Array.from(event.currentTarget.parentElement?.querySelectorAll<HTMLElement>('[role="radio"]') ?? []);
      if (!radios.length) return;
      event.preventDefault();
      const next = radios[(radios.indexOf(event.currentTarget) + step + radios.length) % radios.length];
      next.focus();
      next.click();
    },
  };
}

export function ParallelSlots({ slots, onLocate, width, prefix = 'parallel' }: Pick<Props, 'onLocate'> & {
  slots: readonly SessionSlot[]; width: number; prefix?: string;
}) {
  const { t } = useTranslation();
  const tones = { running: colors.running, verifying: colors.broadcast, repairing: colors.blocked, idle: colors.textSecondary };
  const icons = { running: 'play-circle-outline', verifying: 'shield-checkmark-outline', repairing: 'build-outline', idle: 'ellipse-outline' } as const;
  const small = { color: colors.textSecondary, fontSize: size.small, lineHeight: 18 } as const;
  // Only place slots side by side when all of them fit at the user's text size.
  const tiles = slots.length > 1 && width >= slots.length * 222 * Math.max(1, uiScale().fontMultiplier);
  const inline = !tiles && width >= 560;
  return <View style={{ flexDirection: tiles ? 'row' : 'column', gap: tiles ? spacing.sm : 0 }}>
    {slots.map(({ number, phase, row, retiring }) => {
      const active = phase !== 'idle';
      const primary = number === 1;
      const name = primary ? t('parallel.main') : t('parallel.extra', { n: number });
      const status = t('parallel.' + phase) + (retiring ? ' · ' + t('parallel.retiring') : '');
      const caption = row && taskCaption(primaryBody(row.content || row.summary));
      const subject = caption?.text.trim() || caption?.names[0];
      const title = row && subject ? taskPreview(subject, row.from, 90) : '';
      const jump = row && onLocate ? () => onLocate(row.taskId) : undefined;
      const detail = title || (active && onLocate ? t('parallel.unmatched') : tiles ?
        t(primary ? 'parallel.context' : 'parallel.independent') : '');
      const preview = !!detail && <Text numberOfLines={inline ? 1 : 2} style={[small, {
        flex: inline ? 1 : undefined, color: title ? colors.text : colors.textSecondary,
      }]}>{detail}</Text>;
      return <Pressable key={number} testID={prefix + '-slot-' + number} disabled={!jump}
        accessibilityRole={jump ? 'button' : 'text'} accessibilityLabel={[name, status, detail].filter(Boolean).join(' · ')}
        accessibilityHint={jump ? t('parallel.locate') : undefined}
        onPress={jump} style={({ pressed, hovered }: { pressed: boolean; hovered?: boolean }) => ({
          minHeight: jump ? 44 : 36, justifyContent: 'center', paddingVertical: spacing.xs, borderRadius: radius.item,
          ...(tiles && { flex: 1, minWidth: 0, gap: spacing.xs, paddingHorizontal: spacing.md,
            paddingVertical: spacing.sm, justifyContent: 'flex-start', borderWidth: 1, borderColor: colors.border }),
          backgroundColor: pressed ? colors.rowActive : jump && hovered ? colors.rowHover : tiles ? colors.bg : 'transparent',
        })}>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: spacing.sm }}>
          <View style={{ minWidth: 24, minHeight: 24, paddingHorizontal: spacing.xs, alignItems: 'center', justifyContent: 'center',
            borderRadius: radius.item, backgroundColor: primary ? colors.tonalBg : colors.subtleFill }}>
            <Text style={{ color: primary ? colors.accent : active ? colors.text : colors.textSecondary,
              fontSize: size.small, fontWeight: weight.strong, fontVariant: ['tabular-nums'] }}>{number}</Text>
          </View>
          <Text style={[small, { fontWeight: weight.strong, color: active || primary ? colors.text : colors.textSecondary,
            flexShrink: 1 }]}>{t(primary ? 'parallel.primary' : 'parallel.worker')}</Text>
          {inline && preview}
          <View style={{ flexDirection: 'row', marginLeft: 'auto', alignItems: 'center', gap: spacing.xs }}>
            <Ionicons name={icons[phase]} size={14} color={tones[phase]} />
            <Text style={[small, { color: tones[phase], fontWeight: weight.medium }]}>{status}</Text>
          </View>
          {onLocate && <View style={{ width: 15 }}>{jump && <Ionicons name="chevron-forward" size={15} color={colors.textSecondary} />}</View>}
        </View>
        {!inline && !!detail && <View style={{ paddingLeft: tiles ? 0 : 24 + spacing.sm }}>{preview}</View>}
      </Pressable>;
    })}
  </View>;
}

function SessionDetails({ slots, onLocate, width, live, codex }: Pick<Props, 'onLocate'> & {
  slots: readonly SessionSlot[]; width: number; live: boolean; codex: boolean;
}) {
  const { t } = useTranslation();
  const [expanded, setExpanded] = useState(false);
  const [help, setHelp] = useState(false);
  const { visible, idle } = settingsSlots(slots, expanded);
  const hint = { color: colors.textSecondary, fontSize: size.small, lineHeight: 18 } as const;
  const action = { flexDirection: 'row', alignItems: 'center', gap: spacing.xs, minHeight: 44, maxWidth: '100%' } as const;
  return <>
    <ParallelSlots slots={visible} onLocate={onLocate} width={width} />
    <View style={{ flexDirection: 'row', alignItems: 'center', flexWrap: 'wrap', columnGap: spacing.sm }}>
      {idle > 1 && <Pressable testID="parallel-idle-toggle" accessibilityRole="button" accessibilityState={{ expanded }}
        aria-expanded={expanded} onPress={() => setExpanded(!expanded)} style={action}>
        <Text style={[hint, { flexShrink: 1 }]}>{t('parallel.idleWorkers', { n: idle })}</Text>
        <Ionicons name={expanded ? 'chevron-up' : 'chevron-down'} size={14} color={colors.textSecondary} />
      </Pressable>}
      <Pressable testID="parallel-help-toggle" accessibilityRole="button" accessibilityState={{ expanded: help }}
        aria-expanded={help} onPress={() => setHelp(!help)} style={[action, { marginLeft: 'auto' }]}>
        <Ionicons name="information-circle-outline" size={16} color={colors.textSecondary} />
        <Text style={[hint, { flexShrink: 1 }]}>{t('parallel.guide')}</Text>
      </Pressable>
    </View>
    {help && <View testID="parallel-help" style={{ gap: spacing.xs, paddingBottom: spacing.sm }}>
      <Text style={hint}>{t('parallel.help')}</Text>
      {live && <Text style={hint}>{t('parallel.live')}</Text>}
      <Text style={hint}>{t('parallel.cost')}</Text>
      {codex && <Text style={hint}>{t('parallel.codexPin')}</Text>}
      <Text style={hint}>{t('parallel.pin')}</Text>
    </View>}
  </>;
}

function CapacityPanel({ cfg, nodeId, alias, readOnly, rows, onLocate, settingsOnly, readConfig, preview }: Props & { nodeId: string }) {
  const { t } = useTranslation();
  const [width, setWidth] = useState(0);
  const wide = width >= 600;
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
      const next = await (readConfig ? readConfig() : fetchNodeConfig(cfg, nodeId));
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
  }, [cfg, nodeId, alias, readConfig]);
  const state = node?.multi_session;
  const slots = useMemo(() => state?.enabled ? sessionSlots(state, rows) : [], [state, rows]);
  const waiting = saving || notice === 'pending';
  const interval = waiting ? 2_000 : state?.enabled ? 5_000 : 30_000;
  // Changing the interval runs the poll immediately, even right after a receipt.
  // Don't poll when visiting the overview. Keep a pending save observable even if folded.
  const folded = settingsOnly && !open && !waiting;
  // The shortcut may show the last known limit. Always re-read before edits.
  const summary = folded ? preview : state;
  usePoll(() => { if (Date.now() - lastRead.current >= 1000) return refresh(); },
    interval, [refresh, interval], folded ? false : undefined);
  const loading = !node && !notice && !saving;
  if (loading && !settingsOnly) return null;
  const block = node ? sessionBlock(node) ?? (readOnly ? 'readOnly' : null) : 'unavailable';
  const current = node && currentSetting(node);
  // While a live resize is being confirmed, keep the submitted number selected.
  // Occupancy and the list below still come exclusively from the node.
  const pending = waiting && state?.enabled && state.live_resize_max ? draft ?? request.current?.draft : null;
  const proposed = draft ?? (pending?.enabled ? pending : current);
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
  const impact = liveResize && dirty && draft && state
    ? t(draft.maxWriteWorkers < state.max_slots ? 'parallel.lower' : 'parallel.raise') : null;
  return <View testID="parallel-sessions" onLayout={e => setWidth(e.nativeEvent.layout.width)} style={{
    marginBottom: settingsOnly ? 0 : spacing.sm, paddingHorizontal: spacing.md,
    ...(settingsOnly === 'chat' ? { marginHorizontal: spacing.lg, marginTop: spacing.md } : {}),
    borderWidth: 1, borderColor: colors.border, borderRadius: settingsOnly ? radius.surface : radius.control, backgroundColor: colors.card }}>
    <Pressable accessibilityRole="button" testID="parallel-toggle" accessibilityState={{ expanded: open }} aria-expanded={open}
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
      <Ionicons name="layers-outline" size={17} color={summary?.enabled ? colors.accent : colors.textSecondary} />
      <View style={{ flex: 1, flexDirection: 'row', flexWrap: 'wrap', columnGap: spacing.sm,
        alignItems: 'center', paddingVertical: spacing.sm }}>
        <View style={{ flexDirection: 'row', alignItems: 'center', flexWrap: 'wrap', columnGap: spacing.sm }}>
          <Text style={label}>{t('parallel.title')}</Text>
          <Text style={hint}>{t('parallel.experimental')}</Text>
        </View>
        {(!folded || summary) && <Text testID="parallel-occupancy" style={[hint, { flexShrink: 1, marginLeft: 'auto', fontVariant: ['tabular-nums'],
          color: !folded && summary?.enabled && (summary.waiting || summary.slots.length >= summary.max_slots) ? colors.blocked : colors.textSecondary }]}>
          {summary?.enabled ?
            folded ? t('parallel.enabled', { n: summary.max_slots }) :
              t(sessionOccupancy(summary), { count: summary.slots.length, max: summary.max_slots }) +
                (summary.waiting ? ' · ' + t('parallel.waiting', { n: summary.waiting }) : '') :
            dirty ? t('parallel.unsaved') : summary && !summary.blocked ? t('parallel.off') : t('parallel.settings')}
        </Text>}
      </View>
      <Ionicons name={open ? 'chevron-up' : 'chevron-down'} size={16} color={colors.textMuted} />
    </Pressable>
    {notice && (show || notice !== 'unavailable') && <View style={{ paddingBottom: spacing.md, flexDirection: 'row', alignItems: 'center', gap: spacing.sm }}>
      <Text accessibilityLiveRegion="polite" testID="parallel-notice" style={[hint, { flex: 1,
        color: notice === 'applied' ? colors.running : notice === 'rejected' ? colors.failed : colors.textSecondary }]}>
        {notice === 'pending' && pending?.enabled
          ? t('parallel.confirmLimit', { n: pending.maxWriteWorkers }) : t('parallel.' + notice)}
      </Text>
      {notice !== 'pending' && notice !== 'applied' && <Pressable accessibilityRole="button" onPress={() => void refresh()}
        style={{ minHeight: 44, justifyContent: 'center' }}><Text style={[label, { color: colors.accent }]}>{t('parallel.refresh')}</Text></Pressable>}
    </View>}
    {open && <View style={{ paddingVertical: spacing.sm, borderTopWidth: 1, borderTopColor: colors.border, gap: spacing.sm }}>
      {!loading && block && notice !== block && <View style={{ flexDirection: 'row', gap: spacing.sm, alignItems: 'center' }}>
        <Ionicons name={block === 'busy' || block === 'pending' ? 'time-outline' : 'information-circle-outline'}
          size={16} color={colors.textSecondary} />
        <Text testID="parallel-reason" style={[hint, { flex: 1 }]}>{t('parallel.' + block)}</Text>
      </View>}
      {proposed && state && !state.blocked && <View style={{ gap: spacing.sm }}>
        <View style={{ flexDirection: wide ? 'row' : 'column', gap: wide ? spacing.xl : spacing.sm }}>
          <View style={{ flex: wide ? 1 : undefined, gap: spacing.xs }}>
            <SwitchRow disabled={!canToggle}>
              <View style={{ flex: 1, flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', columnGap: spacing.sm }}>
                <Text style={label}>{t('parallel.enable')}</Text>
                {liveResize && busy && canEdit && <Text style={hint}>{t('parallel.liveBusy')}</Text>}
              </View>
              <AppSwitch hitSlop={12} testID="parallel-switch" accessibilityLabel={t('parallel.enable')} value={proposed.enabled} disabled={!canToggle}
                onValueChange={enabled => edit({ ...proposed, enabled })} />
            </SwitchRow>
            {!liveResize && <Text style={hint}>{t(freshAfterRestart ? 'parallel.renew'
              : dirty && !proposed.enabled ? 'parallel.disable' : 'parallel.help')}</Text>}
          </View>
          {proposed.enabled && <View style={{ width: wide ? state.live_resize_max ? 344 : 260 : '100%', gap: spacing.sm }}>
            <View style={{ flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', columnGap: spacing.sm }}>
              <Text style={label}>{t('parallel.limitTitle')}</Text>
              <Text testID="parallel-composition" style={hint}>{t(proposed.maxWriteWorkers === 2 ? 'parallel.pair' : 'parallel.composition',
                { n: proposed.maxWriteWorkers - 1 })}</Text>
            </View>
            <View accessibilityRole="radiogroup" accessibilityLabel={t('parallel.limit')}
              onLayout={e => setWrapLimits(e.nativeEvent.layout.width < 7 * 44)}
              style={{ flexDirection: 'row', flexWrap: 'wrap', marginHorizontal: -spacing.xs, backgroundColor: colors.bg, borderRadius: radius.control }}>
              {sessionLimits(state).map(n => {
                const selected = n === proposed.maxWriteWorkers;
                return <Pressable key={n} accessibilityRole="radio" aria-checked={selected} accessibilityState={{ selected, checked: selected, disabled: !canEdit }}
                  {...parallelRadioKeys(selected, !canEdit)}
                  testID={'parallel-limit-' + n} accessibilityLabel={t('parallel.count', { n })} disabled={!canEdit}
                  onPress={() => edit({ ...proposed, maxWriteWorkers: n })}
                  style={{ flexGrow: 1, flexBasis: wrapLimits && state.live_resize_max ? '22%' : 0,
                    minWidth: 44, minHeight: 44, justifyContent: 'center', padding: spacing.xs }}>
                  <View style={{ minHeight: 36, alignItems: 'center', justifyContent: 'center', borderRadius: radius.item,
                    backgroundColor: selected ? colors.card : 'transparent', borderWidth: 1, borderColor: selected ? colors.accent : 'transparent' }}>
                    <Text style={[label, { fontVariant: ['tabular-nums'], color: selected ? colors.accent : colors.textSecondary }]}>{n}</Text>
                  </View>
                </Pressable>;
              })}
            </View>
          </View>}
        </View>
        {proposed.enabled && !state.live_resize_max && !block && <Text style={hint}>{t('parallel.legacy')}</Text>}
        {proposed.enabled && !liveResize && canEdit && <Text style={hint}>
          {[t('parallel.cost'), !state.enabled && codex && t('parallel.codexPin')].filter(Boolean).join(' ')}
        </Text>}
      </View>}
      {loading && <ActivityIndicator color={colors.textSecondary} />}
      {dirty && !waiting && <View style={{ flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', columnGap: spacing.sm }}>
        {impact && state && draft && <View testID="parallel-change" accessible accessibilityLiveRegion="polite"
          accessibilityLabel={[t('parallel.change', { from: state.max_slots, to: draft.maxWriteWorkers }), impact].join(' · ')}
          style={{ flexGrow: 1, flexBasis: 100, flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', columnGap: spacing.sm }}>
          <Text style={[label, { fontVariant: ['tabular-nums'] }]}>{state.max_slots} → {draft.maxWriteWorkers}</Text>
          <Text style={hint}>{impact}</Text>
        </View>}
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: spacing.xs, justifyContent: 'flex-end', marginLeft: 'auto', maxWidth: '100%' }}>
          <Pressable accessibilityRole="button" testID="parallel-cancel" onPress={() => edit(null)}
            style={{ minHeight: 44, minWidth: 44, justifyContent: 'center', paddingHorizontal: spacing.sm }}>
            <Text style={[label, { color: colors.textSecondary, fontWeight: weight.medium }]}>{t('parallel.cancel')}</Text>
          </Pressable>
          <Pressable accessibilityRole="button" testID="parallel-save" disabled={!canApply} accessibilityState={{ disabled: !canApply }} onPress={() => void submit()}
            style={{ minHeight: 44, maxWidth: '100%', justifyContent: 'center', opacity: canApply ? 1 : 0.5 }}>
            <View style={{ paddingHorizontal: spacing.lg, paddingVertical: spacing.sm, minHeight: 36,
              justifyContent: 'center', borderRadius: radius.control, backgroundColor: colors.accent }}>
              <Text style={[label, { color: colors.onAccent, textAlign: 'center' }]}>{t(liveResize ? 'parallel.resize' : 'parallel.apply')}</Text>
            </View>
          </Pressable>
        </View>
      </View>}
    </View>}
    {show && state?.enabled && <View style={{ paddingTop: spacing.sm, paddingBottom: open ? 0 : spacing.sm, borderTopWidth: 1, borderTopColor: colors.border }}>
      {open ? <SessionDetails slots={slots} onLocate={onLocate} width={width - 2 * spacing.md} live={!!state.live_resize_max} codex={codex} />
        : <ParallelSlots slots={slots} onLocate={onLocate} width={width - 2 * spacing.md} />}
    </View>}
  </View>;
}
