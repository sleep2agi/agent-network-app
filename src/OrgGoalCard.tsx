/**
 * #6761 / #6763 — 「组织」页头部常驻「近期大目标」卡片（全网根组织 + 各级部门共用）。
 * 支持一句话大目标、按需展开 Markdown 重点方向、上级目标温和透出、DialogFrame 编辑与一键同步在线 Agent。
 */
import { useEffect, useMemo, useRef, useState } from 'react';
import { ActivityIndicator, Pressable, StyleSheet, View } from 'react-native';
import { Text, TextInput } from './ui-text';
import { Ionicons } from './icons';
import { fetchScopedStatus, sendTask, type HubConfig } from './api';
import { colors, onThemeChange, radius, spacing, type as typeScale, weight } from './theme';
import { useTranslation } from './i18n-react';
import './i18n-agent-org';
import DialogFrame from './DialogFrame';
import MarkdownMessage from './MarkdownMessage';
import type { Department } from './org-model';
import type { PlacedAgent } from './agent-org-model';
import {
  buildOrgGoalBroadcast,
  canEditOrgGoal,
  charCount,
  DEFAULT_ORG_GOAL_TEMPLATE,
  deriveOrgGoalAncestors,
  fetchOrgGoalDetail,
  ORG_GOAL_DOC_MAX_CHARS,
  ORG_GOAL_MAX_CHARS,
  ORG_ROOT_SCOPE_ID,
  putOrgGoal,
  selectOrgGoalSyncTargets,
  validateOrgGoalInput,
  type OrgGoalDetail,
  type OrgGoalsSnapshot,
  type OrgGoalSyncMode,
} from './org-goals';

export interface OrgGoalCardProps {
  cfg: HubConfig;
  networkId: string;
  scopeId: string;
  scopeName: string;
  snapshot: OrgGoalsSnapshot;
  departments: readonly Department[];
  placed: readonly PlacedAgent[];
  statusByAlias?: ReadonlyMap<string, string>;
  canManageStructure: boolean;
  compact?: boolean;
  editRequestSeq?: number;
  onSaved: (detail: OrgGoalDetail) => void;
}

export default function OrgGoalCard(p: OrgGoalCardProps) {
  const { t } = useTranslation();
  const [, setThemeTick] = useState(0);
  useEffect(() => onThemeChange(() => setThemeTick(v => v + 1)), []);

  const dept = p.scopeId === ORG_ROOT_SCOPE_ID ? null : (p.departments.find(d => d.id === p.scopeId) ?? null);
  const summary = p.scopeId === ORG_ROOT_SCOPE_ID ? p.snapshot.root : p.snapshot.departments[p.scopeId];
  const canEdit = canEditOrgGoal({ scopeId: p.scopeId, summary, dept, canManageStructure: p.canManageStructure });
  const isRoot = p.scopeId === ORG_ROOT_SCOPE_ID;

  const [detail, setDetail] = useState<OrgGoalDetail | null>(null);
  const [docExpanded, setDocExpanded] = useState(false);
  const [docLoading, setDocLoading] = useState(false);
  const [editorOpen, setEditorOpen] = useState(false);
  const [goalDraft, setGoalDraft] = useState('');
  const [docDraft, setDocDraft] = useState('');
  const [saving, setSaving] = useState(false);
  const [saveErr, setSaveErr] = useState('');
  const [syncOpen, setSyncOpen] = useState(false);
  const [syncMode, setSyncMode] = useState<OrgGoalSyncMode>('inclusive');
  const [syncStatusMap, setSyncStatusMap] = useState<ReadonlyMap<string, string> | null>(null);
  const [syncing, setSyncing] = useState(false);
  const [syncNote, setSyncNote] = useState('');
  const handledSeq = useRef(0);

  useEffect(() => {
    setDetail(null);
    setDocExpanded(false);
    setDocLoading(false);
    setEditorOpen(false);
    setSyncOpen(false);
    setSyncNote('');
    setSaveErr('');
  }, [p.cfg.serverUrl, p.cfg.token, p.networkId, p.scopeId]);

  const loadDetail = async (): Promise<OrgGoalDetail | null> => {
    if (detail && detail.scope_id === p.scopeId) return detail;
    setDocLoading(true);
    try {
      const full = await fetchOrgGoalDetail(p.cfg, p.networkId, p.scopeId);
      if (full) setDetail(full);
      return full;
    } finally {
      setDocLoading(false);
    }
  };

  const openEditor = () => {
    if (!canEdit) return;
    setGoalDraft(detail?.goal ?? summary?.goal ?? '');
    setDocDraft(detail?.doc ?? '');
    setSaveErr('');
    setEditorOpen(true);
    if (summary?.has_doc && !detail) {
      void loadDetail().then(full => {
        if (full) {
          setGoalDraft(prev => prev || full.goal || '');
          setDocDraft(prev => prev || full.doc || '');
        }
      });
    }
  };

  useEffect(() => {
    if (!p.editRequestSeq || p.editRequestSeq === handledSeq.current) return;
    handledSeq.current = p.editRequestSeq;
    openEditor();
  }, [p.editRequestSeq]); // eslint-disable-line react-hooks/exhaustive-deps

  const ancestors = useMemo(
    () => deriveOrgGoalAncestors({
      scopeId: p.scopeId,
      snapshot: p.snapshot,
      departments: p.departments,
      rootLabel: t('orgGoal.rootLabel'),
      detailAncestors: detail?.ancestors,
    }),
    [p.scopeId, p.snapshot, p.departments, detail, t],
  );

  const effectiveStatus = syncStatusMap ?? p.statusByAlias ?? null;
  const inclusiveTargets = useMemo(
    () => selectOrgGoalSyncTargets({ placed: p.placed, departments: p.departments, scopeId: p.scopeId, mode: 'inclusive', statusByAlias: effectiveStatus }),
    [p.placed, p.departments, p.scopeId, effectiveStatus],
  );
  const directTargets = useMemo(
    () => (isRoot ? inclusiveTargets : selectOrgGoalSyncTargets({ placed: p.placed, departments: p.departments, scopeId: p.scopeId, mode: 'direct', statusByAlias: effectiveStatus })),
    [p.placed, p.departments, p.scopeId, isRoot, inclusiveTargets, effectiveStatus],
  );
  const activeTargets = syncMode === 'direct' && !isRoot ? directTargets : inclusiveTargets;
  const hasChildren = !isRoot && p.departments.some(d => d.parent_id === p.scopeId);

  const goalText = detail?.goal ?? summary?.goal ?? null;
  const hasGoal = Boolean(goalText && goalText.trim());
  const hasDoc = Boolean(detail?.has_doc ?? summary?.has_doc);
  if (!hasGoal && !hasDoc && !canEdit && ancestors.length === 0) return null;

  const toggleDoc = () => {
    if (docExpanded) { setDocExpanded(false); return; }
    setDocExpanded(true);
    if (!detail) void loadDetail();
  };

  const openSync = () => {
    setSyncMode('inclusive');
    setSyncNote('');
    setSyncOpen(true);
    if (hasDoc && !detail) void loadDetail();
    if (!p.statusByAlias || p.statusByAlias.size === 0) {
      void fetchScopedStatus(p.cfg).then(res => {
        if (!Array.isArray(res?.sessions)) return;
        const map = new Map<string, string>();
        for (const s of res.sessions) if (s?.alias) map.set(s.alias, s.status ?? 'idle');
        setSyncStatusMap(map);
      }).catch(() => undefined);
    }
  };

  const handleSave = async () => {
    if (saving) return;
    const check = validateOrgGoalInput(goalDraft, docDraft);
    if (!check.ok) {
      setSaveErr(t(check.error === 'goal_too_long' ? 'orgGoal.goalTooLong' : 'orgGoal.docTooLong', { max: check.error === 'goal_too_long' ? ORG_GOAL_MAX_CHARS : ORG_GOAL_DOC_MAX_CHARS }));
      return;
    }
    setSaving(true);
    setSaveErr('');
    try {
      const saved = await putOrgGoal(p.cfg, p.networkId, p.scopeId, { goal: check.goal, doc: check.doc });
      setDetail(saved);
      p.onSaved(saved);
      setEditorOpen(false);
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      setSaveErr(/forbidden|403|denied/i.test(msg) ? t('orgGoal.saveForbidden') : t('orgGoal.saveFailed'));
    } finally {
      setSaving(false);
    }
  };

  const handleConfirmSync = async () => {
    if (syncing || activeTargets.length === 0) return;
    setSyncing(true);
    setSyncNote('');
    const full = hasDoc && !detail ? await loadDetail() : detail;
    const text = buildOrgGoalBroadcast({
      scopeId: p.scopeId,
      scopeName: p.scopeName,
      goal: full?.goal ?? goalText,
      doc: full?.doc ?? null,
      ancestors,
    });
    let ok = 0;
    let fail = 0;
    for (const target of activeTargets) {
      try { await sendTask(p.cfg, target.alias, text); ok += 1; } catch { fail += 1; }
    }
    setSyncing(false);
    setSyncNote(fail === 0 ? t('orgGoal.syncDoneOk', { ok }) : t('orgGoal.syncDoneMixed', { ok, fail }));
  };

  const goalLen = charCount(goalDraft.replace(/[\r\n\t]+/g, ' ').trim());
  const goalTooLong = goalLen > ORG_GOAL_MAX_CHARS;

  return (
    <View testID="org-goal-card" style={[styles.card, p.compact && styles.cardCompact, { backgroundColor: colors.card, borderColor: colors.border }]}>
      {ancestors.map(anc => (
        <Text key={anc.scope_id} testID={`org-goal-ancestor-${anc.scope_id}`} numberOfLines={2} style={[styles.ancestorText, { color: colors.textMuted }]}>
          {t('orgGoal.ancestorLine', { name: anc.name, goal: anc.goal ?? '' })}
        </Text>
      ))}

      {hasGoal || hasDoc ? (
        <View style={styles.mainBlock}>
          <View style={styles.headRow}>
            <View style={styles.labelWrap}>
              <Ionicons name="flag-outline" size={14} color={colors.accent} />
              <Text style={[styles.label, { color: colors.accent }]}>{t(isRoot ? 'orgGoal.rootTitle' : 'orgGoal.title')}</Text>
            </View>
            <View style={styles.actions}>
              {hasDoc ? (
                <Pressable testID="org-goal-toggle-doc" accessibilityRole="button" onPress={toggleDoc} style={({ pressed }) => [styles.actionBtn, pressed && { opacity: 0.72 }]}>
                  <Text dense style={[styles.actionText, { color: colors.accent }]}>{t(docExpanded ? 'orgGoal.collapseDoc' : 'orgGoal.expandDoc')}</Text>
                </Pressable>
              ) : null}
              {canEdit ? (
                <Pressable testID="org-goal-edit-btn" accessibilityRole="button" onPress={openEditor} style={({ pressed }) => [styles.actionBtn, pressed && { opacity: 0.72 }]}>
                  <Text dense style={[styles.actionText, { color: colors.accent }]}>{t('orgGoal.edit')}</Text>
                </Pressable>
              ) : null}
              {inclusiveTargets.length > 0 ? (
                <Pressable testID="org-goal-sync-btn" accessibilityRole="button" onPress={openSync}
                  style={({ pressed }) => [styles.syncBtn, { backgroundColor: colors.tonalBg }, pressed && { opacity: 0.78 }]}>
                  <Ionicons name="paper-plane-outline" size={12} color={colors.accent} />
                  <Text dense style={[styles.actionText, { color: colors.accent }]}>{t('orgGoal.syncAgents', { count: inclusiveTargets.length })}</Text>
                </Pressable>
              ) : null}
            </View>
          </View>
          {hasGoal ? (
            <Text testID="org-goal-text" style={[styles.goalText, { color: colors.text }]}>{goalText}</Text>
          ) : null}
          {docExpanded ? (
            <View testID="org-goal-doc-body" style={[styles.docBox, { borderTopColor: colors.border }]}>
              {docLoading ? <ActivityIndicator size="small" color={colors.accent} /> : detail?.doc ? <MarkdownMessage>{detail.doc}</MarkdownMessage> : null}
            </View>
          ) : null}
        </View>
      ) : canEdit ? (
        <View style={styles.emptyRow}>
          <Ionicons name="flag-outline" size={14} color={colors.textMuted} />
          <Text testID="org-goal-empty" style={[styles.emptyText, { color: colors.textMuted }]} numberOfLines={2}>{t('orgGoal.emptyHint')}</Text>
          <Pressable testID="org-goal-write-btn" accessibilityRole="button" onPress={openEditor}
            style={({ pressed }) => [styles.writeBtn, { backgroundColor: colors.tonalBg }, pressed && { opacity: 0.78 }]}>
            <Text dense style={[styles.actionText, { color: colors.accent }]}>{t('orgGoal.write')}</Text>
          </Pressable>
        </View>
      ) : null}

      {editorOpen ? (
        <DialogFrame
          testID="org-goal-editor-dialog"
          title={t(isRoot ? 'orgGoal.editorRootTitle' : 'orgGoal.editorTitle', { name: p.scopeName })}
          closeLabel={t('agentOrg.close')}
          onClose={() => !saving && setEditorOpen(false)}
          maxWidth={560}
          footer={(
            <View style={styles.footerRow}>
              <Pressable testID="org-goal-cancel-btn" accessibilityRole="button" disabled={saving} onPress={() => setEditorOpen(false)}
                style={[styles.secondaryBtn, { borderColor: colors.border }]}>
                <Text style={[styles.secondaryBtnText, { color: colors.text }]}>{t('orgGoal.cancel')}</Text>
              </Pressable>
              <Pressable testID="org-goal-save-btn" accessibilityRole="button" disabled={saving || goalTooLong} onPress={() => void handleSave()}
                style={[styles.primaryBtn, { backgroundColor: colors.accent, opacity: saving || goalTooLong ? 0.5 : 1 }]}>
                <Text style={[styles.primaryBtnText, { color: colors.onAccent }]}>{t(saving ? 'agentOrg.saving' : 'orgGoal.save')}</Text>
              </Pressable>
            </View>
          )}
        >
          <View style={styles.field}>
            <View style={styles.fieldHead}>
              <Text style={[styles.fieldLabel, { color: colors.text }]}>{t('orgGoal.goalLabel')}</Text>
              <Text style={[styles.counter, { color: goalTooLong ? colors.failed : colors.textMuted }]}>{`${goalLen} / ${ORG_GOAL_MAX_CHARS}`}</Text>
            </View>
            <TextInput
              testID="org-goal-input"
              value={goalDraft}
              onChangeText={v => { setGoalDraft(v); if (saveErr) setSaveErr(''); }}
              placeholder={t('orgGoal.goalPlaceholder')}
              placeholderTextColor={colors.textMuted}
              style={[styles.input, { color: colors.text, backgroundColor: colors.inputBg, borderColor: goalTooLong ? colors.failed : colors.border }]}
            />
          </View>
          <View style={styles.field}>
            <View style={styles.fieldHead}>
              <Text style={[styles.fieldLabel, { color: colors.text }]}>{t('orgGoal.docLabel')}</Text>
              <Pressable testID="org-goal-template-btn" accessibilityRole="button" onPress={() => setDocDraft(prev => (prev.trim() ? `${prev.trim()}\n\n${DEFAULT_ORG_GOAL_TEMPLATE}` : DEFAULT_ORG_GOAL_TEMPLATE))}>
                <Text dense style={[styles.actionText, { color: colors.accent }]}>{t('orgGoal.fillTemplate')}</Text>
              </Pressable>
            </View>
            <TextInput
              testID="org-goal-doc-input"
              value={docDraft}
              onChangeText={v => { setDocDraft(v); if (saveErr) setSaveErr(''); }}
              placeholder={t('orgGoal.docPlaceholder')}
              placeholderTextColor={colors.textMuted}
              multiline
              textAlignVertical="top"
              style={[styles.textarea, { color: colors.text, backgroundColor: colors.inputBg, borderColor: colors.border }]}
            />
          </View>
          {saveErr ? <Text testID="org-goal-save-error" style={[styles.errText, { color: colors.failed }]}>{saveErr}</Text> : null}
        </DialogFrame>
      ) : null}

      {syncOpen ? (
        <DialogFrame
          testID="org-goal-sync-dialog"
          title={t('orgGoal.syncTitle')}
          closeLabel={t('agentOrg.close')}
          onClose={() => !syncing && setSyncOpen(false)}
          footer={(
            <View style={styles.footerRow}>
              <Pressable testID="org-goal-sync-cancel" accessibilityRole="button" disabled={syncing} onPress={() => setSyncOpen(false)}
                style={[styles.secondaryBtn, { borderColor: colors.border }]}>
                <Text style={[styles.secondaryBtnText, { color: colors.text }]}>{t('orgGoal.cancel')}</Text>
              </Pressable>
              <Pressable testID="org-goal-sync-confirm" accessibilityRole="button" disabled={syncing || activeTargets.length === 0} onPress={() => void handleConfirmSync()}
                style={[styles.primaryBtn, { backgroundColor: colors.accent, opacity: syncing || activeTargets.length === 0 ? 0.5 : 1 }]}>
                <Text style={[styles.primaryBtnText, { color: colors.onAccent }]}>{t(syncing ? 'orgGoal.syncing' : 'orgGoal.syncConfirm', { count: activeTargets.length })}</Text>
              </Pressable>
            </View>
          )}
        >
          {hasChildren ? (
            <View style={styles.scopeSwitch}>
              {(['inclusive', 'direct'] as const).map(m => {
                const active = syncMode === m;
                const count = m === 'inclusive' ? inclusiveTargets.length : directTargets.length;
                return (
                  <Pressable key={m} testID={`org-goal-sync-mode-${m}`} accessibilityRole="radio" accessibilityState={{ selected: active }}
                    onPress={() => setSyncMode(m)}
                    style={[styles.scopeChip, { borderColor: active ? colors.accent : colors.border, backgroundColor: active ? colors.tonalBg : colors.inputBg }]}>
                    <Text dense style={[styles.actionText, { color: active ? colors.accent : colors.textSecondary }]}>
                      {t(m === 'inclusive' ? 'orgGoal.syncInclusive' : 'orgGoal.syncDirect', { count })}
                    </Text>
                  </Pressable>
                );
              })}
            </View>
          ) : null}
          <Text style={[styles.syncDesc, { color: colors.textSecondary }]}>
            {t('orgGoal.syncHint', { name: p.scopeName, count: activeTargets.length })}
          </Text>
          {activeTargets.length > 0 ? (
            <Text style={[styles.targetList, { color: colors.textMuted }]} numberOfLines={4}>
              {activeTargets.map(a => a.alias).join('、')}
            </Text>
          ) : null}
          {syncNote ? <Text testID="org-goal-sync-result" style={[styles.syncDesc, { color: colors.running }]}>{syncNote}</Text> : null}
        </DialogFrame>
      ) : null}
    </View>
  );
}

const makeStyles = () => StyleSheet.create({
  card: { borderRadius: radius.control, borderWidth: StyleSheet.hairlineWidth, paddingHorizontal: spacing.md, paddingVertical: spacing.sm, gap: spacing.xs, marginBottom: spacing.sm },
  cardCompact: { paddingHorizontal: spacing.sm, paddingVertical: spacing.xs },
  ancestorText: { fontSize: typeScale.caption, lineHeight: 16 },
  mainBlock: { gap: spacing.xs },
  headRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: spacing.xs },
  labelWrap: { flexDirection: 'row', alignItems: 'center', gap: 5 },
  label: { fontSize: typeScale.caption, fontWeight: weight.strong },
  actions: { flexDirection: 'row', alignItems: 'center', flexWrap: 'wrap', gap: spacing.xs },
  actionBtn: { paddingHorizontal: 6, paddingVertical: 3, borderRadius: radius.item },
  syncBtn: { flexDirection: 'row', alignItems: 'center', gap: 4, paddingHorizontal: spacing.sm, paddingVertical: 4, borderRadius: radius.item },
  writeBtn: { paddingHorizontal: spacing.sm, paddingVertical: 5, borderRadius: radius.item, flexShrink: 0 },
  actionText: { fontSize: typeScale.caption, fontWeight: weight.strong },
  goalText: { fontSize: typeScale.body, lineHeight: 20, fontWeight: weight.medium },
  docBox: { borderTopWidth: StyleSheet.hairlineWidth, paddingTop: spacing.sm, marginTop: 2 },
  emptyRow: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
  emptyText: { flex: 1, fontSize: typeScale.small, lineHeight: 18 },
  field: { gap: 6 },
  fieldHead: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: spacing.sm },
  fieldLabel: { fontSize: typeScale.small, fontWeight: weight.strong },
  counter: { fontSize: typeScale.caption },
  input: { borderRadius: radius.control, borderWidth: 1, paddingHorizontal: spacing.md, paddingVertical: spacing.sm, fontSize: typeScale.body },
  textarea: { borderRadius: radius.control, borderWidth: 1, paddingHorizontal: spacing.md, paddingVertical: spacing.sm, fontSize: typeScale.small, minHeight: 150, lineHeight: 20 },
  errText: { fontSize: typeScale.small },
  footerRow: { flexDirection: 'row', justifyContent: 'flex-end', gap: spacing.sm },
  secondaryBtn: { paddingHorizontal: spacing.md, paddingVertical: spacing.sm, borderRadius: radius.control, borderWidth: 1 },
  secondaryBtnText: { fontSize: typeScale.small, fontWeight: weight.medium },
  primaryBtn: { paddingHorizontal: spacing.md, paddingVertical: spacing.sm, borderRadius: radius.control },
  primaryBtnText: { fontSize: typeScale.small, fontWeight: weight.strong },
  scopeSwitch: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.xs },
  scopeChip: { paddingHorizontal: spacing.sm, paddingVertical: 6, borderRadius: radius.item, borderWidth: 1 },
  syncDesc: { fontSize: typeScale.small, lineHeight: 19 },
  targetList: { fontSize: typeScale.caption, lineHeight: 18 },
});

let styles = makeStyles();
onThemeChange(() => { styles = makeStyles(); });
