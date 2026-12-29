// #6989 — Standalone desktop native window for editing an Org / Department Recent Goal.
import { useEffect, useRef, useState } from 'react';
import { ActivityIndicator, Pressable, StyleSheet, View } from 'react-native';
import { Text } from './ui-text';
import { Ionicons } from './icons';
import { colors, onThemeChange, parseStoredThemePreference, setThemePreference, spacing, themeMode, type as typeScale, weight } from './theme';
import { useTranslation } from './i18n-react';
import './i18n-agent-org';
import type { HubConfig } from './api';
import { loadConfig, loadHubProfile, onDesktopThemeStorageChange } from './storage';
import { sameServer } from './image-window-model';
import { applyWindowBackground } from './window-background';
import { followThemeInSettingsTitleBar, SETTINGS_SESSION_EVENT } from './desktop-settings-window';
import MacTitleStrip from './mac-title-strip';
import OrgGoalEditorPane from './OrgGoalEditorPane';
import { fetchOrgGoalDetail, isOrgGoalForbiddenError, ORG_GOAL_DOC_MAX_CHARS, ORG_GOAL_MAX_CHARS, ORG_ROOT_SCOPE_ID, putOrgGoal, resolveOrgGoalSavePayload, type OrgGoalEditorDocState } from './org-goals';
import { applyFetchedOrgGoalDetailToDraft, hasUnsavedOrgGoalChanges, sameOrgGoalEditorCfg } from './org-goal-editor-model';
import { closeOrgGoalWindow, emitOrgGoalWindowSaved, readOrgGoalWindow } from './org-goal-window';

export default function OrgGoalEditorWindow() {
  const { t } = useTranslation();
  const [scope] = useState(() => readOrgGoalWindow());
  const [cfg, setCfg] = useState<HubConfig | null>(null);
  const [accountErr, setAccountErr] = useState('');
  const [sessionRev, setSessionRev] = useState(0);
  const [theme, setTheme] = useState(themeMode());
  const [docState, setDocState] = useState<OrgGoalEditorDocState>('loading');
  const [goalDraft, setGoalDraft] = useState('');
  const [docDraft, setDocDraft] = useState('');
  const [saving, setSaving] = useState(false);
  const [saveErr, setSaveErr] = useState('');
  const [savedToast, setSavedToast] = useState(false);
  const [confirmDiscard, setConfirmDiscard] = useState(false);
  const [retrySeq, setRetrySeq] = useState(0);

  const initialRef = useRef({ goal: '', doc: '' });
  const touchedRef = useRef({ goal: false, doc: false });
  const goalDraftRef = useRef(goalDraft);
  const docDraftRef = useRef(docDraft);
  goalDraftRef.current = goalDraft;
  docDraftRef.current = docDraft;
  const loadedKeyRef = useRef('');
  const dirtyRef = useRef(false);
  const allowCloseRef = useRef(false);
  const toastTimerRef = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const dirty = hasUnsavedOrgGoalChanges(initialRef.current, { goal: goalDraft, doc: docDraft }, touchedRef.current);
  dirtyRef.current = dirty;

  useEffect(() => {
    void applyWindowBackground(themeMode());
    const offTitle = followThemeInSettingsTitleBar();
    const offStorage = onDesktopThemeStorageChange(mode => setThemePreference(parseStoredThemePreference(mode)));
    const offTheme = onThemeChange(mode => { setTheme(mode); void applyWindowBackground(mode); });
    return () => { clearTimeout(toastTimerRef.current); offTitle(); offTheme(); offStorage(); };
  }, []);

  useEffect(() => {
    let alive = true;
    const unsubs: Array<() => void> = [];
    void Promise.all([import('@tauri-apps/api/webviewWindow'), import('@tauri-apps/api/event')]).then(async ([{ getCurrentWebviewWindow }, { listen }]) => {
      const offClose = await getCurrentWebviewWindow().onCloseRequested(ev => {
        if (allowCloseRef.current || !dirtyRef.current) return;
        ev.preventDefault();
        setConfirmDiscard(true);
      });
      const offSession = await listen(SETTINGS_SESSION_EVENT, () => setSessionRev(n => n + 1));
      if (alive) unsubs.push(offClose, offSession); else { offClose(); offSession(); }
    }).catch(() => {});
    return () => { alive = false; for (const off of unsubs) off(); };
  }, []);

  useEffect(() => {
    let alive = true;
    if (!scope) { setAccountErr(t('orgGoal.windowAccountMissing')); return; }
    const loader = scope.profileId ? loadHubProfile(scope.profileId) : loadConfig();
    void loader.then(stored => {
      if (!alive) return;
      if (!stored || !sameServer(stored.serverUrl, scope.serverUrl) || (scope.profileId && stored.profileId !== scope.profileId)) {
        if (dirtyRef.current) setSaveErr(t('orgGoal.windowAccountMissing'));
        else { setCfg(null); setAccountErr(t('orgGoal.windowAccountMissing')); }
        return;
      }
      setAccountErr('');
      const nextCfg: HubConfig = { ...stored, networkId: scope.networkId };
      setCfg(prev => (sameOrgGoalEditorCfg(prev, nextCfg) ? prev : nextCfg));
    }).catch(() => {
      if (!alive) return;
      if (dirtyRef.current) setSaveErr(t('orgGoal.windowAccountMissing'));
      else { setCfg(null); setAccountErr(t('orgGoal.windowAccountMissing')); }
    });
    return () => { alive = false; };
  }, [scope, sessionRev, t]);

  useEffect(() => {
    if (!cfg || !scope) return;
    const loadKey = `${scope.profileId ?? ''}|${scope.serverUrl}|${scope.networkId}|${scope.scopeId}|${retrySeq}`;
    if (loadedKeyRef.current === loadKey) return;
    let alive = true;
    setDocState('loading');
    setSaveErr('');
    void fetchOrgGoalDetail(cfg, scope.networkId, scope.scopeId).then(detail => {
      if (!alive) return;
      if (!detail) { setDocState('error'); return; }
      const merged = applyFetchedOrgGoalDetailToDraft({
        currentGoal: goalDraftRef.current,
        currentDoc: docDraftRef.current,
        fetchedGoal: detail.goal ?? '',
        fetchedDoc: detail.doc ?? '',
        touched: touchedRef.current,
      });
      initialRef.current = merged.initial;
      touchedRef.current = merged.nextTouched;
      setGoalDraft(merged.nextGoal);
      setDocDraft(merged.nextDoc);
      loadedKeyRef.current = loadKey;
      setDocState('ready');
    }).catch(() => { if (alive) setDocState('error'); });
    return () => { alive = false; };
  }, [cfg, scope, retrySeq]);

  const forceClose = () => { allowCloseRef.current = true; void closeOrgGoalWindow(); };
  const handleRequestClose = () => { if (!saving) { if (dirtyRef.current) setConfirmDiscard(true); else forceClose(); } };

  const handleSave = async (opts?: { keepOpen?: boolean }) => {
    if (!cfg || !scope || saving || docState !== 'ready') return;
    const check = resolveOrgGoalSavePayload({
      goalDraft, docDraft, docState,
      goalTouched: touchedRef.current.goal && goalDraft !== initialRef.current.goal,
      docTouched: touchedRef.current.doc && docDraft !== initialRef.current.doc,
    });
    if (!check.ok) {
      if (check.error !== 'doc_not_ready') {
        setSaveErr(t(check.error === 'goal_too_long' ? 'orgGoal.goalTooLong' : 'orgGoal.docTooLong', { max: check.error === 'goal_too_long' ? ORG_GOAL_MAX_CHARS : ORG_GOAL_DOC_MAX_CHARS }));
      }
      return;
    }
    if (!Object.keys(check.changes).length) { if (!opts?.keepOpen) forceClose(); return; }
    setSaving(true);
    setSaveErr('');
    try {
      const saved = await putOrgGoal(cfg, scope.networkId, scope.scopeId, check.changes);
      initialRef.current = { goal: saved.goal ?? '', doc: saved.doc ?? '' };
      touchedRef.current = { goal: false, doc: false };
      setConfirmDiscard(false);
      await emitOrgGoalWindowSaved({ profileId: scope.profileId, serverUrl: cfg.serverUrl, networkId: scope.networkId, scopeId: scope.scopeId, detail: saved });
      if (opts?.keepOpen) {
        setSavedToast(true);
        clearTimeout(toastTimerRef.current);
        toastTimerRef.current = setTimeout(() => setSavedToast(false), 2600);
      } else forceClose();
    } catch (e) {
      setSaveErr(isOrgGoalForbiddenError(e) ? t('orgGoal.saveForbidden') : t('orgGoal.saveFailed'));
    } finally { setSaving(false); }
  };

  const titleText = scope
    ? t(scope.scopeId === ORG_ROOT_SCOPE_ID ? 'orgGoal.editorRootTitle' : 'orgGoal.editorTitle', { name: scope.scopeName })
    : t('orgGoal.title');

  return (
    <View key={theme} testID="org-goal-editor-window" style={[styles.root, { backgroundColor: colors.bg }]}>
      <MacTitleStrip />
      <View style={[styles.header, { backgroundColor: colors.card, borderBottomColor: colors.border }]}>
        <Ionicons name="flag-outline" size={16} color={colors.accent} />
        <Text style={[styles.title, { color: colors.text }]} numberOfLines={1}>{titleText}</Text>
      </View>
      {cfg && scope ? (
        <OrgGoalEditorPane
          goalDraft={goalDraft} docDraft={docDraft} editorDocState={docState}
          saving={saving} saveErr={saveErr} savedToast={savedToast} dirty={dirty} confirmDiscard={confirmDiscard}
          onChangeGoal={v => { touchedRef.current.goal = true; setGoalDraft(v); if (saveErr) setSaveErr(''); setSavedToast(false); }}
          onChangeDoc={v => { touchedRef.current.doc = true; setDocDraft(v); if (saveErr) setSaveErr(''); setSavedToast(false); }}
          onRetryDoc={() => setRetrySeq(n => n + 1)}
          onSave={opts => { void handleSave(opts); }}
          onRequestClose={handleRequestClose}
          onCancelDiscard={() => setConfirmDiscard(false)}
          onConfirmDiscard={forceClose}
        />
      ) : (
        <View style={styles.center}>
          {accountErr ? (
            <>
              <Text testID="org-goal-window-error" style={{ color: colors.failed, textAlign: 'center' }}>{accountErr}</Text>
              <Pressable accessibilityRole="button" onPress={forceClose} style={{ paddingHorizontal: spacing.md, paddingVertical: spacing.sm }}>
                <Text style={{ color: colors.accent }}>{t('orgGoal.cancel')}</Text>
              </Pressable>
            </>
          ) : <ActivityIndicator color={colors.accent} />}
        </View>
      )}
    </View>
  );
}

const makeStyles = () => StyleSheet.create({
  root: { flex: 1, minHeight: 0 },
  header: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm, paddingHorizontal: spacing.lg, paddingVertical: spacing.md, borderBottomWidth: StyleSheet.hairlineWidth },
  title: { flex: 1, fontSize: typeScale.title, fontWeight: weight.strong },
  center: { flex: 1, justifyContent: 'center', alignItems: 'center', gap: spacing.md, padding: spacing.xl },
});

let styles = makeStyles();
onThemeChange(() => { styles = makeStyles(); });
