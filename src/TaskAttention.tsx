import { useEffect, useMemo, useState } from 'react';
import { Pressable, View } from 'react-native';
import type { HubConfig } from './api';
import { needsFullText } from './board-sync';
import { t } from './i18n';
import { useTranslation } from './i18n-react';
import { dueInfo, ownerLabel, personDisplay } from './i18n-task-presentation';
import { Ionicons } from './icons';
import type { RequirementPerson } from './requirement-people';
import { fetchRequirementEvents, getRequirementOnHub } from './requirements-hub';
import { titleText, type Requirement } from './requirements-model';
import { canAssignPeople } from './task-assign';
import { attentionComment, attentionGroups, firstOpenStep, reasons, recentReplies, type AttentionReason } from './task-attention';
import { colors, radius, spacing } from './theme';
import { Text } from './ui-text';

// A summary carries counts only. Read one visible request, never the entire
// backlog. Keep this preview separate from the editable detail and its cache.
function useOpenStep(cfg: HubConfig, row: Requirement | undefined) {
  const [preview, setPreview] = useState<Requirement | null>(null);
  const id = row && needsFullText(row) && row.checklistCount && row.checklistCount.total > row.checklistCount.done ? row.id : null;
  const version = row?.updatedAt;
  useEffect(() => {
    setPreview(null);
    if (!id) return;
    let active = true;
    void getRequirementOnHub(cfg, id).then(full => {
      if (active && full?.id === id && full.updatedAt === version && !full.archived) setPreview(full);
    }).catch(() => { /* Keep the title and the normal detail action. */ });
    return () => { active = false; };
  }, [cfg.serverUrl, cfg.networkId, cfg.token, id, version]);
  if (!row) return;
  const full = id && preview?.id === id && preview.updatedAt === version ? preview : row;
  return firstOpenStep(full);
}

export function TaskAttention({ rows, cfg, meId, people, today, partial, eventsCapable, onOpen, onAssign }: {
  rows: readonly Requirement[]; cfg: HubConfig; meId: string | null;
  people: readonly RequirementPerson[]; today: string; partial: boolean; eventsCapable: boolean;
  onOpen: (id: string) => void; onAssign: (id: string) => void;
}) {
  useTranslation();
  const [cursor, setCursor] = useState<{ reason: AttentionReason; id: string }>();
  const groups = useMemo(() => attentionGroups(rows, cfg.username ?? '', meId, { today }), [rows, cfg.username, meId, today]);
  const tabs = reasons.filter(k => groups[k].length);
  const reason = cursor && groups[cursor.reason].length ? cursor.reason : tabs[0];
  const group = groups[reason] ?? [];
  const index = cursor?.reason === reason ? Math.max(0, group.findIndex(it => it.id === cursor.id)) : 0;
  const row = group[index];
  const comment = attentionComment(row);
  const step = useOpenStep(cfg, reason === 'waiting' && !comment ? row : undefined);
  const [progressId, setProgressId] = useState<string | null>(null);
  const canPreview = eventsCapable && reason === 'waiting';
  const expanded = canPreview && row?.id === progressId;
  useEffect(() => { if (!expanded) setProgressId(null); }, [expanded]);
  if (!row) return null;
  const title = titleText(row);
  const assignable = reason === 'unassigned' && canAssignPeople(row);
  const latest = comment && t('tasks.attentionLatest', { text: comment });
  const hint = reason === 'overdue'
    ? [dueInfo(row.due, today, row.column).label, ownerLabel(row, people), latest].filter(Boolean).join(' · ')
    : latest || (reason === 'unassigned' ? t('tasks.attentionAssign')
      : step ? t('tasks.attentionStep', { text: step }) : t('tasks.attentionRequest', { name: cfg.username ?? '' }));
  const advance = (delta: number) => setCursor({ reason, id: group[(index + delta + group.length) % group.length].id });
  const pageButton = (d: -1 | 1) => (
    <Pressable accessibilityRole="button" testID={d < 0 ? 'attention-prev' : 'attention-next'}
      accessibilityLabel={t(d < 0 ? 'tasks.attentionPrev' : 'tasks.attentionNext')} onPress={() => advance(d)}
      style={({ pressed, hovered }: { pressed: boolean; hovered?: boolean }) => ({ width: 32, height: 36, borderRadius: radius.control,
        alignItems: 'center', justifyContent: 'center', backgroundColor: pressed || hovered ? colors.rowHover : 'transparent' })}>
      <Ionicons name={d < 0 ? 'chevron-back' : 'chevron-forward'} size={16} color={colors.textSecondary} />
    </Pressable>
  );
  const strip = (
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
      {tabs.map(key => {
        const active = reason === key;
        const label = t('tasks.attention.' + key);
        const count = (partial ? '≥' : '') + groups[key].length;
        return <Pressable key={key} testID={'attention-' + key} accessibilityRole="button"
          accessibilityState={{ selected: active }} accessibilityLabel={label + ' ' + count}
          onPress={() => setCursor({ reason: key, id: groups[key][0].id })}
          style={({ pressed }) => ({ justifyContent: 'center', alignItems: 'center', minWidth: 68, paddingHorizontal: 10,
            minHeight: 48, borderRadius: radius.control, backgroundColor: active ? colors.accent + '14' : pressed ? colors.rowHover : 'transparent' })}>
          <Text style={{ color: active ? colors.accent : colors.text, fontWeight: '600', fontSize: 17, fontVariant: ['tabular-nums'] }}>{count}</Text>
          <Text style={{ color: active ? colors.accent : colors.textSecondary, fontSize: 12 }}>{label}</Text>
        </Pressable>;
      })}
      <View style={{ width: 1, height: 32, backgroundColor: colors.border }} />
      <Pressable testID="attention-detail" accessibilityRole="button" accessibilityLabel={title + ' · ' + hint} onPress={() => onOpen(row.id)}
        style={({ pressed, hovered }: { pressed: boolean; hovered?: boolean }) => ({ flexDirection: 'row', flex: 1, minWidth: 0,
          alignItems: 'center', minHeight: 48, paddingHorizontal: 10, borderRadius: radius.control, backgroundColor: pressed || hovered ? colors.rowHover : 'transparent' })}>
        <View style={{ flex: 1, minWidth: 0, gap: 3 }}>
          <Text numberOfLines={1} style={{ fontSize: 14, fontWeight: '600', color: colors.text }}>
            {title}{row.seq ? <Text style={{ fontSize: 12, color: colors.textMuted }}>  #{row.seq}</Text> : null}
          </Text>
          <Text numberOfLines={1} style={{ fontSize: 13, color: colors.textSecondary }}>{hint}</Text>
        </View>
        {!assignable && <Text style={{ marginLeft: 8, fontSize: 13, fontWeight: '600', color: colors.accent }}>{t('tasks.attentionOpen')}</Text>}
      </Pressable>
      {canPreview && (
        <Pressable testID="attention-progress" accessibilityRole="button" accessibilityState={{ expanded }}
          accessibilityLabel={t(expanded ? 'tasks.attentionHide' : 'tasks.attentionProgress')}
          onPress={() => setProgressId(expanded ? null : row.id)}
          style={({ pressed }) => ({ minHeight: 36, paddingHorizontal: 8, borderRadius: radius.control, justifyContent: 'center',
            backgroundColor: expanded || pressed ? colors.rowHover : 'transparent' })}>
          <Text style={{ fontSize: 13, color: colors.accent }}>{t(expanded ? 'tasks.attentionHide' : 'tasks.attentionProgress')}</Text>
        </Pressable>
      )}
      {assignable && (
        <Pressable testID="attention-assign" accessibilityRole="button" accessibilityLabel={t('assign.owner') + ' ' + title}
          onPress={() => onAssign(row.id)}
          style={({ pressed, hovered }: { pressed: boolean; hovered?: boolean }) => ({ minHeight: 36, paddingHorizontal: 10, justifyContent: 'center',
            borderRadius: radius.control, backgroundColor: pressed || hovered ? colors.rowHover : colors.accent + '14' })}>
          <Text style={{ fontSize: 13, fontWeight: '600', color: colors.accent }}>{t('assign.owner')}</Text>
        </Pressable>
      )}
      {group.length > 1 && <View style={{ flexDirection: 'row', alignItems: 'center', borderLeftWidth: 1, borderColor: colors.border }}>
        {pageButton(-1)}
        <Text style={{ color: colors.textSecondary, fontSize: 12, fontVariant: ['tabular-nums'] }}>{index + 1} / {group.length}</Text>
        {pageButton(1)}
      </View>}
    </View>
  );
  return (
    <View testID="task-attention" style={{ marginHorizontal: spacing.xl, marginTop: spacing.xs, marginBottom: 4,
      padding: 6, borderRadius: radius.control, backgroundColor: colors.card, borderWidth: 1, borderColor: colors.border }}>
      {strip}
      {expanded && <RecentReplies key={row.id} cfg={cfg} id={row.id} people={people} />}
    </View>
  );
}

function RecentReplies({ cfg, id, people }: { cfg: HubConfig; id: string; people: readonly RequirementPerson[] }) {
  const [replies, setReplies] = useState<ReturnType<typeof recentReplies> | null>();
  useEffect(() => {
    let active = true;
    setReplies(undefined);
    void fetchRequirementEvents(cfg, { requirementId: id, limit: 8 })
      .then(raw => { if (active) setReplies(recentReplies(raw, id)); })
      .catch(() => { if (active) setReplies(null); });
    return () => { active = false; };
  }, [cfg.serverUrl, cfg.networkId, cfg.token, id]);
  return (
    <View testID="attention-replies" accessibilityLiveRegion="polite" style={{ margin: spacing.sm, marginBottom: 0,
      paddingVertical: spacing.sm, gap: spacing.sm, borderTopWidth: 1, borderColor: colors.border }}>
      {replies?.length ? replies.map(reply => (
        <View key={reply.id} style={{ flexDirection: 'row', gap: spacing.md }}>
          <View style={{ width: 124 }}>
            <Text numberOfLines={1} style={{ color: colors.textSecondary, fontWeight: '600', fontSize: 13 }}>
              {reply.actor ? personDisplay(reply.actor, people).name : t('act.unknown')}
            </Text>
            <Text style={{ fontSize: 11, color: colors.textMuted }}>{reply.at}</Text>
          </View>
          <Text numberOfLines={2} style={{ flex: 1, minWidth: 0, color: colors.text, fontSize: 13, lineHeight: 18 }}>{reply.text}</Text>
        </View>
      )) : (
        <Text style={{ color: colors.textSecondary, fontSize: 13 }}>
          {t(replies === undefined ? 'act.loading' : replies === null ? 'tasks.attentionFailed' : 'tasks.attentionNoReply')}
        </Text>
      )}
    </View>
  );
}
