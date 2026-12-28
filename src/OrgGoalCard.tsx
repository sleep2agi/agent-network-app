/**
 * #6761 / #6763 — 「组织」页头部常驻「近期大目标」卡片（全网根组织 + 各级部门共用）。
 * 支持一句话大目标、按需展开 Markdown 重点方向、上级目标温和透出、DialogFrame 编辑与一键同步在线 Agent。
 */
import { useEffect, useMemo, useRef, useState } from 'react';
import { ActivityIndicator, Pressable, StyleSheet, useWindowDimensions, View } from 'react-native';
import { Text, TextInput } from './ui-text';
import { Ionicons } from './icons';
import { fetchScopedStatus, sendTask, type HubConfig } from './api';
import { colors, onThemeChange, radius, spacing, type as typeScale, weight } from './theme';
import { useTranslation } from './i18n-react';
import './i18n-agent-org';
import './i18n-project-doc';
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
  createOrgGoalDetailReader,
  isOrgGoalForbiddenError,
  isSameOrgGoalSession,
  ORG_GOAL_DOC_MAX_CHARS,
  ORG_GOAL_MAX_CHARS,
  ORG_ROOT_SCOPE_ID,
  putOrgGoal,
  resolveFreshOrgGoalDetail,
  resolveOrgGoalSavePayload,
  selectOrgGoalSyncTargets,
  shouldLoadOrgGoalDocForEditor,
  type OrgGoalDetail,
  type OrgGoalEditorDocState,
  type OrgGoalEditorSession,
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
  const { width: viewportWidth } = useWindowDimensions();
  const isCompact = Boolean(p.compact || (viewportWidth > 0 && viewportWidth < 768));
  const [, setThemeTick] = useState(0);
  useEffect(() => onThemeChange(() => setThemeTick(v => v + 1)), []);

  const scopeKey = JSON.stringify([p.cfg.serverUrl, p.cfg.token, p.networkId, p.scopeId]);
  const scopeKeyRef = useRef(scopeKey);
  scopeKeyRef.current = scopeKey;

  const dept = p.scopeId === ORG_ROOT_SCOPE_ID ? null : (p.departments.find(d => d.id === p.scopeId) ?? null);
  const summary = p.scopeId === ORG_ROOT_SCOPE_ID ? p.snapshot.root : p.snapshot.departments[p.scopeId];
  const canEdit = canEditOrgGoal({ scopeId: p.scopeId, summary, dept, canManageStructure: p.canManageStructure });
  const isRoot = p.scopeId === ORG_ROOT_SCOPE_ID;

  const reader = useMemo(
    () => createOrgGoalDetailReader(p.cfg, p.networkId, p.scopeId, summary),
    // Retain a pending read when a new snapshot carries the same summary.
    [scopeKey, summary?.updated_at, summary?.has_doc, summary?.goal, summary?.viewer_can?.edit],
  );
  const currentReader = useRef(reader);
  currentReader.current = reader;
  const [loaded, setLoaded] = useState<{ scopeKey: string; value: OrgGoalDetail } | null>(null);
  const detail = loaded?.scopeKey === scopeKey ? loaded.value : null;
  const [docExpanded, setDocExpanded] = useState(false);
  const [docLoadFailed, setDocLoadFailed] = useState(false);
  const [editorOpen, setEditorOpen] = useState(false);
  const [editorDocState, setEditorDocState] = useState<OrgGoalEditorDocState>('ready');
  const [goalDraft, setGoalDraft] = useState('');
  const [docDraft, setDocDraft] = useState('');
  const [preview, setPreview] = useState(false);
  const [saving, setSaving] = useState(false);
  const [saveErr, setSaveErr] = useState('');
  const [syncOpen, setSyncOpen] = useState(false);
  const [syncMode, setSyncMode] = useState<OrgGoalSyncMode>('inclusive');
  const [syncStatusMap, setSyncStatusMap] = useState<ReadonlyMap<string, string> | null>(null);
  const [syncing, setSyncing] = useState(false);
  const [syncNote, setSyncNote] = useState('');
  const handledSeq = useRef(0);
  const editEpochRef = useRef(0);
  const editorOpenRef = useRef(false);
  const initialFields = useRef({ goal: '', doc: '' });
  const goalTouchedRef = useRef(false);
  const docTouchedRef = useRef(false);

  const scopeDetail = useMemo(
    () => resolveFreshOrgGoalDetail({ scopeId: p.scopeId, summary, detail }),
    [p.scopeId, summary, detail],
  );

  useEffect(() => {
    if (detail && !scopeDetail) setLoaded(null);
  }, [detail, scopeDetail]);

  useEffect(() => {
    editEpochRef.current += 1;
    editorOpenRef.current = false;
    initialFields.current = { goal: '', doc: '' };
    goalTouchedRef.current = false;
    docTouchedRef.current = false;
    setLoaded(null);
    setDocExpanded(false);
    setDocLoadFailed(false);
    setEditorDocState('ready');
    setEditorOpen(false);
    setSyncOpen(false);
    setSyncNote('');
    setSaveErr('');
  }, [p.cfg.serverUrl, p.cfg.token, p.networkId, p.scopeId]);

  const loadDetail = async (): Promise<OrgGoalDetail | null> => {
    if (scopeDetail) return scopeDetail;
    setDocLoadFailed(false);
    const full = reader.peek() ?? await reader.read();
    if (currentReader.current !== reader) return null;
    if (full) setLoaded({ scopeKey, value: full });
    else setDocLoadFailed(true);
    return full;
  };

  useEffect(() => {
    if (!scopeDetail) reader.schedule();
    return reader.cancel;
  }, [reader, scopeDetail]);

  useEffect(() => {
    if (docExpanded && summary?.has_doc && !scopeDetail) void loadDetail();
  }, [reader, docExpanded, scopeDetail]);

  const loadEditorDoc = async (session: OrgGoalEditorSession) => {
    setEditorDocState('loading');
    setSaveErr('');
    try {
      const full = reader.peek() ?? await reader.read();
      if (!editorOpenRef.current || !isSameOrgGoalSession(session, { scopeKey: scopeKeyRef.current, epoch: editEpochRef.current })) {
        return;
      }
      if (!full || currentReader.current !== reader) {
        setEditorDocState('error');
        return;
      }
      setLoaded({ scopeKey, value: full });
      initialFields.current = { goal: full.goal ?? '', doc: full.doc ?? '' };
      if (!goalTouchedRef.current) setGoalDraft(full.goal ?? '');
      setDocDraft(full.doc ?? '');
      docTouchedRef.current = false;
      setEditorDocState('ready');
    } catch {
      if (!editorOpenRef.current || !isSameOrgGoalSession(session, { scopeKey: scopeKeyRef.current, epoch: editEpochRef.current })) {
        return;
      }
      setEditorDocState('error');
    }
  };

  const openEditor = () => {
    setPreview(false);
    if (!canEdit) return;
    const epoch = ++editEpochRef.current;
    const session: OrgGoalEditorSession = { scopeKey, epoch };
    const needsDoc = shouldLoadOrgGoalDocForEditor({ scopeId: p.scopeId, summary, detail: scopeDetail });
    const freshDetail = !needsDoc ? scopeDetail : null;
    goalTouchedRef.current = false;
    docTouchedRef.current = false;
    const goal = (freshDetail ? freshDetail.goal : summary?.goal) ?? '';
    const doc = freshDetail?.doc ?? '';
    initialFields.current = { goal, doc };
    setGoalDraft(goal);
    setDocDraft(doc);
    setSaveErr('');
    setEditorDocState(needsDoc ? 'loading' : 'ready');
    editorOpenRef.current = true;
    setEditorOpen(true);
    if (needsDoc) {
      void loadEditorDoc(session);
    }
  };

  const closeEditor = () => {
    if (saving) return;
    editEpochRef.current += 1;
    editorOpenRef.current = false;
    setEditorOpen(false);
    setEditorDocState('ready');
  };

  const retryEditorDoc = () => {
    if (saving) return;
    const epoch = ++editEpochRef.current;
    void loadEditorDoc({ scopeKey, epoch });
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
      detailAncestors: scopeDetail?.ancestors,
    }),
    [p.scopeId, p.snapshot, p.departments, scopeDetail, t],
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

  const goalText = (scopeDetail ? scopeDetail.goal : summary?.goal) ?? null;
  const hasGoal = Boolean(goalText && goalText.trim());
  const hasDoc = Boolean(scopeDetail?.has_doc ?? summary?.has_doc);
  if (!hasGoal && !hasDoc && !canEdit && ancestors.length === 0) return null;

  const toggleDoc = () => {
    if (docExpanded) { setDocExpanded(false); return; }
    const ready = reader.peek();
    if (!scopeDetail && ready) setLoaded({ scopeKey, value: ready });
    setDocLoadFailed(false);
    setDocExpanded(true);
  };

  const openSync = () => {
    setSyncMode('inclusive');
    setSyncNote('');
    setSyncOpen(true);
    if (hasDoc && !scopeDetail) void loadDetail();
    if (!p.statusByAlias || p.statusByAlias.size === 0) {
      const capturedScope = scopeKey;
      void fetchScopedStatus(p.cfg).then(res => {
        if (scopeKeyRef.current !== capturedScope || !Array.isArray(res?.sessions)) return;
        const map = new Map<string, string>();
        for (const s of res.sessions) if (s?.alias) map.set(s.alias, s.status ?? 'idle');
        setSyncStatusMap(map);
      }).catch(() => undefined);
    }
  };

  const handleSave = async () => {
    if (saving || editorDocState !== 'ready') return;
    const check = resolveOrgGoalSavePayload({
      goalDraft,
      docDraft,
      docState: editorDocState,
      goalTouched: goalTouchedRef.current && goalDraft !== initialFields.current.goal,
      docTouched: docTouchedRef.current && docDraft !== initialFields.current.doc,
    });
    if (!check.ok) {
      if (check.error === 'doc_not_ready') return;
      setSaveErr(t(check.error === 'goal_too_long' ? 'orgGoal.goalTooLong' : 'orgGoal.docTooLong', { max: check.error === 'goal_too_long' ? ORG_GOAL_MAX_CHARS : ORG_GOAL_DOC_MAX_CHARS }));
      return;
    }
    if (!Object.keys(check.changes).length) { closeEditor(); return; }
    const session: OrgGoalEditorSession = { scopeKey, epoch: editEpochRef.current };
    setSaving(true);
    setSaveErr('');
    try {
      const saved = await putOrgGoal(p.cfg, p.networkId, p.scopeId, check.changes);
      if (!isSameOrgGoalSession(session, { scopeKey: scopeKeyRef.current, epoch: editEpochRef.current })) return;
      reader.cancel();
      setLoaded({ scopeKey, value: saved });
      docTouchedRef.current = false;
      p.onSaved(saved);
      editorOpenRef.current = false;
      setEditorOpen(false);
    } catch (e) {
      if (!isSameOrgGoalSession(session, { scopeKey: scopeKeyRef.current, epoch: editEpochRef.current })) return;
      setSaveErr(isOrgGoalForbiddenError(e) ? t('orgGoal.saveForbidden') : t('orgGoal.saveFailed'));
    } finally {
      if (isSameOrgGoalSession(session, { scopeKey: scopeKeyRef.current, epoch: editEpochRef.current })) {
        setSaving(false);
      }
    }
  };

  const handleConfirmSync = async () => {
    if (syncing || activeTargets.length === 0) return;
    setSyncing(true);
    setSyncNote('');
    const full = hasDoc && !scopeDetail ? await loadDetail() : scopeDetail;
    if (currentReader.current !== reader || (hasDoc && !full)) {
      setSyncing(false);
      if (currentReader.current === reader) setSyncNote(t('orgGoal.docExpandFailed'));
      return;
    }
    const text = buildOrgGoalBroadcast({
      scopeId: p.scopeId,
      scopeName: p.scopeName,
      goal: full ? full.goal : goalText,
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
  const editorDocLocked = editorDocState !== 'ready' || saving;

  return (
    <View testID="org-goal-card" style={[styles.card, isCompact && styles.cardCompact, { backgroundColor: colors.card, borderColor: colors.border }]}>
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
            <View style={[styles.actions, isCompact && styles.actionsCompact]}>
              {hasDoc ? (
                <Pressable testID="org-goal-toggle-doc" accessibilityRole="button" onPress={toggleDoc}
                  style={({ pressed }) => [styles.actionBtn, isCompact && styles.touchActionBtn, pressed && { opacity: 0.72 }]}>
                  <Text dense style={[styles.actionText, { color: colors.accent }]}>{t(docExpanded ? 'orgGoal.collapseDoc' : 'orgGoal.expandDoc')}</Text>
                </Pressable>
              ) : null}
              {canEdit ? (
                <Pressable testID="org-goal-edit-btn" accessibilityRole="button" onPress={openEditor}
                  style={({ pressed }) => [styles.actionBtn, isCompact && styles.touchActionBtn, pressed && { opacity: 0.72 }]}>
                  <Text dense style={[styles.actionText, { color: colors.accent }]}>{t('orgGoal.edit')}</Text>
                </Pressable>
              ) : null}
              {inclusiveTargets.length > 0 ? (
                <Pressable testID="org-goal-sync-btn" accessibilityRole="button" onPress={openSync}
                  style={({ pressed }) => [styles.syncBtn, isCompact && styles.touchActionBtn, { backgroundColor: colors.tonalBg }, pressed && { opacity: 0.78 }]}>
                  <Ionicons name="paper-plane-outline" size={12} color={colors.accent} />
                  <Text dense style={[styles.actionText, { color: colors.accent }]}>{t('orgGoal.syncAgents', { count: inclusiveTargets.length })}</Text>
                </Pressable>
              ) : null}
            </View>
          </View>
          {hasGoal ? (
            <Text testID="org-goal-text" style={[styles.goalText, { color: colors.text }]}>{goalText}</Text>
          ) : null}
          {docExpanded && hasDoc ? (
            <View testID="org-goal-doc-body" style={[styles.docBox, { borderTopColor: colors.border }]}>
              {scopeDetail?.doc ? (
                <MarkdownMessage>{scopeDetail.doc}</MarkdownMessage>
              ) : docLoadFailed ? (
                <View style={styles.docStatusRow}>
                  <Text style={[styles.errText, { color: colors.failed, flex: 1 }]}>{t('orgGoal.docExpandFailed')}</Text>
                  <Pressable testID="org-goal-expand-retry" accessibilityRole="button" onPress={() => void loadDetail()}
                    style={({ pressed }) => [styles.actionBtn, isCompact && styles.touchActionBtn, { backgroundColor: colors.tonalBg }, pressed && { opacity: 0.78 }]}>
                    <Text dense style={[styles.actionText, { color: colors.accent }]}>{t('orgGoal.retry')}</Text>
                  </Pressable>
                </View>
              ) : (
                <View testID="org-goal-expand-loading" style={styles.docPending} accessibilityLiveRegion="polite">
                  <ActivityIndicator size="small" color={colors.accent} />
                  <Text style={[styles.statusText, { color: colors.textSecondary }]}>{t('orgGoal.docLoading')}</Text>
                </View>
              )}
            </View>
          ) : null}
        </View>
      ) : canEdit ? (
        <View style={styles.emptyRow}>
          <Ionicons name="flag-outline" size={14} color={colors.textMuted} />
          <Text testID="org-goal-empty" style={[styles.emptyText, { color: colors.textMuted }]} numberOfLines={2}>{t('orgGoal.emptyHint')}</Text>
          <Pressable testID="org-goal-write-btn" accessibilityRole="button" onPress={openEditor}
            style={({ pressed }) => [styles.writeBtn, isCompact && styles.touchActionBtn, { backgroundColor: colors.tonalBg }, pressed && { opacity: 0.78 }]}>
            <Text dense style={[styles.actionText, { color: colors.accent }]}>{t('orgGoal.write')}</Text>
          </Pressable>
        </View>
      ) : null}

      {editorOpen ? (
        <DialogFrame
          testID="org-goal-editor-dialog"
          title={t(isRoot ? 'orgGoal.editorRootTitle' : 'orgGoal.editorTitle', { name: p.scopeName })}
          closeLabel={t('agentOrg.close')}
          onClose={closeEditor}
          compact={isCompact}
          maxWidth={560}
          footer={(
            <View style={styles.footerRow}>
              <Pressable testID="org-goal-cancel-btn" accessibilityRole="button" disabled={saving} onPress={closeEditor}
                style={[styles.secondaryBtn, isCompact && styles.touchRowBtn, { borderColor: colors.border }]}>
                <Text style={[styles.secondaryBtnText, { color: colors.text }]}>{t('orgGoal.cancel')}</Text>
              </Pressable>
              <Pressable testID="org-goal-save-btn" accessibilityRole="button" disabled={saving || goalTooLong || editorDocLocked} onPress={() => void handleSave()}
                style={[styles.primaryBtn, isCompact && styles.touchRowBtn, { backgroundColor: colors.accent, opacity: saving || goalTooLong || editorDocLocked ? 0.5 : 1 }]}>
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
              onChangeText={v => { goalTouchedRef.current = true; setGoalDraft(v); if (saveErr) setSaveErr(''); }}
              placeholder={t('orgGoal.goalPlaceholder')}
              placeholderTextColor={colors.textMuted}
              style={[styles.input, { color: colors.text, backgroundColor: colors.inputBg, borderColor: goalTooLong ? colors.failed : colors.border }]}
            />
          </View>
          <View style={styles.field}>
            <View style={styles.fieldHead}>
              <Text style={[styles.fieldLabel, { color: colors.text, flexShrink: 1 }]}>{t('orgGoal.docLabel')}</Text>
              <Pressable
                testID="org-goal-template-btn"
                accessibilityRole="button"
                disabled={editorDocLocked}
                onPress={() => {
                  if (editorDocLocked) return;
                  docTouchedRef.current = true;
                  setDocDraft(prev => (prev.trim() ? `${prev.trim()}\n\n${DEFAULT_ORG_GOAL_TEMPLATE}` : DEFAULT_ORG_GOAL_TEMPLATE));
                }}
                style={({ pressed }) => [styles.actionBtn, isCompact && styles.touchActionBtn, editorDocLocked && { opacity: 0.45 }, pressed && !editorDocLocked && { opacity: 0.72 }]}
              >
                <Text dense style={[styles.actionText, { color: colors.accent }]}>{t('orgGoal.fillTemplate')}</Text>
              </Pressable>
            </View>
            {editorDocState === 'loading' ? (
              <View testID="org-goal-doc-loading" style={[styles.docStatusRow, { backgroundColor: colors.inputBg, borderColor: colors.border }]}>
                <ActivityIndicator size="small" color={colors.accent} />
                <Text style={[styles.statusText, { color: colors.textSecondary }]}>{t('orgGoal.docLoading')}</Text>
              </View>
            ) : editorDocState === 'error' ? (
              <View testID="org-goal-doc-load-error" style={[styles.docStatusRow, { backgroundColor: colors.inputBg, borderColor: colors.failed }]}>
                <Text style={[styles.errText, { color: colors.failed, flex: 1 }]}>{t('orgGoal.docLoadFailed')}</Text>
                <Pressable
                  testID="org-goal-doc-retry"
                  accessibilityRole="button"
                  onPress={retryEditorDoc}
                  style={({ pressed }) => [styles.actionBtn, isCompact && styles.touchActionBtn, { backgroundColor: colors.tonalBg }, pressed && { opacity: 0.78 }]}
                >
                  <Text dense style={[styles.actionText, { color: colors.accent }]}>{t('orgGoal.retry')}</Text>
                </Pressable>
              </View>
            ) : null}
            <Pressable accessibilityRole="button" disabled={editorDocLocked} onPress={() => setPreview(v => !v)}
              style={{ minHeight: 44, alignSelf: 'flex-start', justifyContent: 'center' }}>
              <Text style={{ color: colors.accent }}>{t(preview ? 'projDoc.edit' : 'projDoc.preview')}</Text>
            </Pressable>
            {preview ? <MarkdownMessage>{docDraft}</MarkdownMessage> : <TextInput
              testID="org-goal-doc-input"
              value={docDraft}
              editable={!editorDocLocked}
              onChangeText={v => {
                if (editorDocLocked) return;
                docTouchedRef.current = true;
                setDocDraft(v);
                if (saveErr) setSaveErr('');
              }}
              placeholder={editorDocState === 'loading' ? t('orgGoal.docLoading') : t('orgGoal.docPlaceholder')}
              placeholderTextColor={colors.textMuted}
              multiline
              textAlignVertical="top"
              style={[styles.textarea, { color: colors.text, backgroundColor: colors.inputBg, borderColor: colors.border, opacity: editorDocLocked ? 0.6 : 1 }]}
            />}
          </View>
          <Text testID="org-goal-visibility" style={[styles.statusText, { color: colors.textSecondary }]}>
            {t('orgGoal.boardVisibility')}
          </Text>
          {saveErr ? <Text testID="org-goal-save-error" style={[styles.errText, { color: colors.failed }]}>{saveErr}</Text> : null}
        </DialogFrame>
      ) : null}

      {syncOpen ? (
        <DialogFrame
          testID="org-goal-sync-dialog"
          title={t('orgGoal.syncTitle')}
          closeLabel={t('agentOrg.close')}
          onClose={() => !syncing && setSyncOpen(false)}
          compact={isCompact}
          footer={(
            <View style={styles.footerRow}>
              <Pressable testID="org-goal-sync-cancel" accessibilityRole="button" disabled={syncing} onPress={() => setSyncOpen(false)}
                style={[styles.secondaryBtn, isCompact && styles.touchRowBtn, { borderColor: colors.border }]}>
                <Text style={[styles.secondaryBtnText, { color: colors.text }]}>{t('orgGoal.cancel')}</Text>
              </Pressable>
              <Pressable testID="org-goal-sync-confirm" accessibilityRole="button" disabled={syncing || activeTargets.length === 0} onPress={() => void handleConfirmSync()}
                style={[styles.primaryBtn, isCompact && styles.touchRowBtn, { backgroundColor: colors.accent, opacity: syncing || activeTargets.length === 0 ? 0.5 : 1 }]}>
                <Text style={[styles.primaryBtnText, { color: colors.onAccent }]}>{t(syncing ? 'orgGoal.syncing' : 'orgGoal.syncConfirm', { count: activeTargets.length })}</Text>
              </Pressable>
            </View>
          )}
        >
          {hasChildren ? (
            <View style={[styles.scopeSwitch, isCompact && styles.scopeSwitchCompact]}>
              {(['inclusive', 'direct'] as const).map(m => {
                const active = syncMode === m;
                const count = m === 'inclusive' ? inclusiveTargets.length : directTargets.length;
                return (
                  <Pressable key={m} testID={`org-goal-sync-mode-${m}`} accessibilityRole="radio" accessibilityState={{ selected: active }}
                    onPress={() => setSyncMode(m)}
                    style={[styles.scopeChip, isCompact && styles.touchActionBtn, { borderColor: active ? colors.accent : colors.border, backgroundColor: active ? colors.tonalBg : colors.inputBg }]}>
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
  actions: { flexDirection: 'row', alignItems: 'center', flexWrap: 'wrap', gap: spacing.xs, maxWidth: '100%' },
  actionsCompact: { gap: spacing.sm },
  actionBtn: { paddingHorizontal: 6, paddingVertical: 3, borderRadius: radius.item, alignItems: 'center', justifyContent: 'center' },
  syncBtn: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 4, paddingHorizontal: spacing.sm, paddingVertical: 4, borderRadius: radius.item, maxWidth: '100%' },
  writeBtn: { paddingHorizontal: spacing.sm, paddingVertical: 5, borderRadius: radius.item, flexShrink: 0, alignItems: 'center', justifyContent: 'center' },
  touchActionBtn: { minHeight: 44, minWidth: 44, paddingHorizontal: spacing.sm, justifyContent: 'center', alignItems: 'center' },
  touchRowBtn: { minHeight: 44, minWidth: 44, paddingHorizontal: spacing.md, justifyContent: 'center', alignItems: 'center' },
  actionText: { fontSize: typeScale.caption, fontWeight: weight.strong },
  goalText: { fontSize: typeScale.body, lineHeight: 20, fontWeight: weight.medium },
  docBox: { borderTopWidth: StyleSheet.hairlineWidth, paddingTop: spacing.sm, marginTop: 2 },
  docPending: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm, paddingVertical: spacing.xs },
  docStatusRow: { flexDirection: 'row', alignItems: 'center', flexWrap: 'wrap', gap: spacing.sm, paddingHorizontal: spacing.sm, paddingVertical: spacing.xs, borderRadius: radius.item, borderWidth: 1 },
  statusText: { fontSize: typeScale.small, flexShrink: 1 },
  emptyRow: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
  emptyText: { flex: 1, minWidth: 0, fontSize: typeScale.small, lineHeight: 18 },
  field: { gap: 6 },
  fieldHead: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: spacing.xs },
  fieldLabel: { fontSize: typeScale.small, fontWeight: weight.strong },
  counter: { fontSize: typeScale.caption },
  input: { borderRadius: radius.control, borderWidth: 1, paddingHorizontal: spacing.md, paddingVertical: spacing.sm, fontSize: typeScale.body },
  textarea: { borderRadius: radius.control, borderWidth: 1, paddingHorizontal: spacing.md, paddingVertical: spacing.sm, fontSize: typeScale.small, minHeight: 150, lineHeight: 20 },
  errText: { fontSize: typeScale.small },
  footerRow: { flexDirection: 'row', justifyContent: 'flex-end', flexWrap: 'wrap', gap: spacing.sm },
  secondaryBtn: { paddingHorizontal: spacing.md, paddingVertical: spacing.sm, borderRadius: radius.control, borderWidth: 1, alignItems: 'center', justifyContent: 'center' },
  secondaryBtnText: { fontSize: typeScale.small, fontWeight: weight.medium },
  primaryBtn: { paddingHorizontal: spacing.md, paddingVertical: spacing.sm, borderRadius: radius.control, alignItems: 'center', justifyContent: 'center' },
  primaryBtnText: { fontSize: typeScale.small, fontWeight: weight.strong },
  scopeSwitch: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.xs },
  scopeSwitchCompact: { gap: spacing.sm },
  scopeChip: { paddingHorizontal: spacing.sm, paddingVertical: 6, borderRadius: radius.item, borderWidth: 1, maxWidth: '100%' },
  syncDesc: { fontSize: typeScale.small, lineHeight: 19 },
  targetList: { fontSize: typeScale.caption, lineHeight: 18 },
});

let styles = makeStyles();
onThemeChange(() => { styles = makeStyles(); });
