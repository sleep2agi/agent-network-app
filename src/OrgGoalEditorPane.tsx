// #6989 — Shared full-height dual-pane Markdown editor for Org Goals (used by both standalone desktop window & in-app overlay).
import { useEffect, useRef, useState } from 'react';
import { ActivityIndicator, Platform, Pressable, ScrollView, StyleSheet, useWindowDimensions, View } from 'react-native';
import { Text, TextInput } from './ui-text';
import { colors, onThemeChange, radius, spacing, type as typeScale, weight } from './theme';
import { useTranslation } from './i18n-react';
import './i18n-agent-org';
import MarkdownMessage from './MarkdownMessage';
import {
  charCount,
  DEFAULT_ORG_GOAL_TEMPLATE,
  ORG_GOAL_DOC_MAX_CHARS,
  ORG_GOAL_MAX_CHARS,
  type OrgGoalEditorDocState,
} from './org-goals';
import {
  applyOrgGoalMarkdownAction,
  isOrgGoalSaveShortcut,
  ORG_GOAL_SPLIT_MIN_WIDTH,
  resolveOrgGoalEditorMode,
  type OrgGoalEditorMode,
  type OrgGoalMarkdownAction,
  type TextSelectionRange,
} from './org-goal-editor-model';

export interface OrgGoalEditorPaneProps {
  goalDraft: string;
  docDraft: string;
  editorDocState: OrgGoalEditorDocState;
  saving: boolean;
  saveErr: string;
  savedToast?: boolean;
  dirty: boolean;
  confirmDiscard: boolean;
  compact?: boolean;
  onChangeGoal: (v: string) => void;
  onChangeDoc: (v: string) => void;
  onRetryDoc: () => void;
  onSave: (opts?: { keepOpen?: boolean }) => void;
  onRequestClose: () => void;
  onCancelDiscard: () => void;
  onConfirmDiscard: () => void;
}

const MD_ACTIONS: ReadonlyArray<{ key: OrgGoalMarkdownAction; labelKey: string }> = [
  { key: 'h2', labelKey: 'orgGoal.mdH2' },
  { key: 'h3', labelKey: 'orgGoal.mdH3' },
  { key: 'list', labelKey: 'orgGoal.mdList' },
  { key: 'bold', labelKey: 'orgGoal.mdBold' },
  { key: 'hr', labelKey: 'orgGoal.mdHr' },
];

export default function OrgGoalEditorPane(p: OrgGoalEditorPaneProps) {
  const { t } = useTranslation();
  const { width } = useWindowDimensions();
  const isCompact = Boolean(p.compact || (width > 0 && width < ORG_GOAL_SPLIT_MIN_WIDTH));
  const [, setThemeTick] = useState(0);
  useEffect(() => onThemeChange(() => setThemeTick(v => v + 1)), []);

  const [modePref, setModePref] = useState<OrgGoalEditorMode>(() => (isCompact ? 'edit' : 'split'));
  const [focusedField, setFocusedField] = useState<'goal' | 'doc' | null>(null);
  const selectionRef = useRef<TextSelectionRange | null>(null);
  const saveRef = useRef(p.onSave);
  saveRef.current = p.onSave;

  const activeMode = resolveOrgGoalEditorMode(modePref, width);
  const goalLen = charCount(p.goalDraft.replace(/[\r\n\t]+/g, ' ').trim());
  const docLen = charCount(p.docDraft.replace(/\r\n/g, '\n').trim());
  const goalTooLong = goalLen > ORG_GOAL_MAX_CHARS;
  const docTooLong = docLen > ORG_GOAL_DOC_MAX_CHARS;
  const editorDocLocked = p.editorDocState !== 'ready' || p.saving;
  const canSave = !p.saving && !goalTooLong && !docTooLong && !editorDocLocked;
  const canSaveRef = useRef(canSave);
  canSaveRef.current = canSave;

  useEffect(() => {
    if (Platform.OS !== 'web' || typeof window === 'undefined') return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (!isOrgGoalSaveShortcut(e)) return;
      e.preventDefault();
      e.stopPropagation();
      if (canSaveRef.current) saveRef.current({ keepOpen: true });
    };
    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, []);

  const insertMarkdown = (action: OrgGoalMarkdownAction) => {
    if (editorDocLocked) return;
    const res = applyOrgGoalMarkdownAction(p.docDraft, selectionRef.current, action, t('orgGoal.mdBoldPlaceholder'));
    selectionRef.current = res.selection;
    p.onChangeDoc(res.text);
    if (activeMode === 'preview') setModePref(isCompact ? 'edit' : 'split');
  };

  const insertTemplate = () => {
    if (editorDocLocked) return;
    p.onChangeDoc(p.docDraft.trim() ? `${p.docDraft.trim()}\n\n${DEFAULT_ORG_GOAL_TEMPLATE}` : DEFAULT_ORG_GOAL_TEMPLATE);
    if (activeMode === 'preview') setModePref(isCompact ? 'edit' : 'split');
  };

  const modeChoices: ReadonlyArray<{ key: OrgGoalEditorMode; labelKey: string }> = isCompact
    ? [{ key: 'edit', labelKey: 'orgGoal.modeEdit' }, { key: 'preview', labelKey: 'orgGoal.modePreview' }]
    : [{ key: 'edit', labelKey: 'orgGoal.modeEdit' }, { key: 'split', labelKey: 'orgGoal.modeSplit' }, { key: 'preview', labelKey: 'orgGoal.modePreview' }];

  const webNoOutline = Platform.OS === 'web' ? ({ outlineStyle: 'none' } as any) : null;
  const focusRing = (active: boolean, invalid = false) => ({
    borderColor: invalid ? colors.failed : active ? colors.accent : colors.border,
    ...(Platform.OS === 'web' && active ? ({ boxShadow: `0 0 0 2px ${colors.tonalBg}` } as any) : null),
  });

  return (
    <View testID="org-goal-editor-pane" style={[styles.root, { backgroundColor: colors.card }]}>
      <View style={[styles.goalSection, { borderBottomColor: colors.border }]}>
        <View style={styles.fieldHead}>
          <Text style={[styles.fieldLabel, { color: colors.text }]}>{t('orgGoal.goalLabel')}</Text>
          <Text style={[styles.counter, { color: goalTooLong ? colors.failed : colors.textMuted }]}>{`${goalLen} / ${ORG_GOAL_MAX_CHARS}`}</Text>
        </View>
        <TextInput
          testID="org-goal-input"
          value={p.goalDraft}
          onFocus={() => setFocusedField('goal')}
          onBlur={() => setFocusedField(f => (f === 'goal' ? null : f))}
          onChangeText={p.onChangeGoal}
          placeholder={t('orgGoal.goalPlaceholder')}
          placeholderTextColor={colors.textMuted}
          style={[styles.goalInput, { color: colors.text, backgroundColor: colors.inputBg }, focusRing(focusedField === 'goal', goalTooLong), webNoOutline]}
        />
      </View>

      <View style={[styles.toolbar, { borderBottomColor: colors.border, backgroundColor: colors.subtleFill }]}>
        <View style={[styles.segmented, { backgroundColor: colors.inputBg, borderColor: colors.border }]}>
          {modeChoices.map(m => {
            const active = activeMode === m.key;
            return (
              <Pressable
                key={m.key}
                testID={`org-goal-mode-${m.key}`}
                accessibilityRole="radio"
                accessibilityState={{ checked: active }}
                aria-checked={active}
                onPress={() => setModePref(m.key)}
                style={[styles.segBtn, isCompact && styles.touchActionBtn, active && { backgroundColor: colors.accent }]}
              >
                <Text dense style={[styles.segText, { color: active ? colors.onAccent : colors.textSecondary }]}>{t(m.labelKey)}</Text>
              </Pressable>
            );
          })}
        </View>

        <View style={styles.mdTools}>
          {MD_ACTIONS.map(act => (
            <Pressable
              key={act.key}
              testID={`org-goal-md-${act.key}`}
              accessibilityRole="button"
              disabled={editorDocLocked}
              onPress={() => insertMarkdown(act.key)}
              style={({ pressed }) => [styles.toolBtn, isCompact && styles.touchActionBtn, { borderColor: colors.border, backgroundColor: colors.inputBg, opacity: editorDocLocked ? 0.45 : pressed ? 0.72 : 1 }]}
            >
              <Text dense style={[styles.toolText, { color: colors.text }]}>{t(act.labelKey)}</Text>
            </Pressable>
          ))}
          <Pressable
            testID="org-goal-template-btn"
            accessibilityRole="button"
            disabled={editorDocLocked}
            onPress={insertTemplate}
            style={({ pressed }) => [styles.toolBtn, isCompact && styles.touchActionBtn, { borderColor: colors.border, backgroundColor: colors.tonalBg, opacity: editorDocLocked ? 0.45 : pressed ? 0.72 : 1 }]}
          >
            <Text dense style={[styles.toolText, { color: colors.accent }]}>{t('orgGoal.fillTemplate')}</Text>
          </Pressable>
        </View>

        <Text testID="org-goal-doc-counter" style={[styles.counter, { color: docTooLong ? colors.failed : colors.textMuted }]}>{`${docLen} / ${ORG_GOAL_DOC_MAX_CHARS}`}</Text>
      </View>

      {p.editorDocState === 'loading' ? (
        <View testID="org-goal-doc-loading" style={[styles.statusBanner, { backgroundColor: colors.inputBg, borderBottomColor: colors.border }]}>
          <ActivityIndicator size="small" color={colors.accent} />
          <Text style={[styles.statusText, { color: colors.textSecondary }]}>{t('orgGoal.docLoading')}</Text>
        </View>
      ) : p.editorDocState === 'error' ? (
        <View testID="org-goal-doc-load-error" style={[styles.statusBanner, { backgroundColor: colors.inputBg, borderBottomColor: colors.failed }]}>
          <Text style={[styles.errText, { color: colors.failed, flex: 1 }]}>{t('orgGoal.docLoadFailed')}</Text>
          <Pressable
            testID="org-goal-doc-retry"
            accessibilityRole="button"
            onPress={p.onRetryDoc}
            style={({ pressed }) => [styles.toolBtn, isCompact && styles.touchActionBtn, { borderColor: colors.border, backgroundColor: colors.tonalBg, opacity: pressed ? 0.78 : 1 }]}
          >
            <Text dense style={[styles.toolText, { color: colors.accent }]}>{t('orgGoal.retry')}</Text>
          </Pressable>
        </View>
      ) : null}

      <View style={[styles.workspace, activeMode === 'split' && styles.workspaceSplit]}>
        {activeMode !== 'preview' ? (
          <View style={[styles.editorPane, activeMode === 'split' && { borderRightWidth: StyleSheet.hairlineWidth, borderRightColor: colors.border }]}>
            <TextInput
              testID="org-goal-doc-input"
              value={p.docDraft}
              editable={!editorDocLocked}
              onFocus={() => setFocusedField('doc')}
              onBlur={() => setFocusedField(f => (f === 'doc' ? null : f))}
              onSelectionChange={e => { selectionRef.current = e.nativeEvent.selection; }}
              onChangeText={v => { if (!editorDocLocked) p.onChangeDoc(v); }}
              placeholder={p.editorDocState === 'loading' ? t('orgGoal.docLoading') : t('orgGoal.docPlaceholder')}
              placeholderTextColor={colors.textMuted}
              multiline
              textAlignVertical="top"
              style={[styles.textarea, { color: colors.text, backgroundColor: colors.inputBg, opacity: editorDocLocked ? 0.6 : 1 }, focusRing(focusedField === 'doc', docTooLong), webNoOutline]}
            />
          </View>
        ) : null}

        {activeMode !== 'edit' ? (
          <View testID="org-goal-preview-pane" style={[styles.previewPane, { backgroundColor: colors.bg }]}>
            {activeMode === 'split' ? (
              <View style={[styles.previewHeader, { borderBottomColor: colors.border }]}>
                <Text style={[styles.previewTitle, { color: colors.textMuted }]}>{t('orgGoal.previewPaneTitle')}</Text>
              </View>
            ) : null}
            <ScrollView style={styles.previewScroll} contentContainerStyle={styles.previewContent} keyboardShouldPersistTaps="handled">
              {p.docDraft.trim() ? (
                <MarkdownMessage>{p.docDraft}</MarkdownMessage>
              ) : (
                <Text style={[styles.previewEmpty, { color: colors.textMuted }]}>{t('orgGoal.previewEmpty')}</Text>
              )}
            </ScrollView>
          </View>
        ) : null}
      </View>

      {p.confirmDiscard ? (
        <View testID="org-goal-discard-confirm" style={[styles.discardBar, { backgroundColor: colors.subtleFill, borderTopColor: colors.border }]}>
          <Text style={[styles.discardText, { color: colors.text }]}>{t('orgGoal.unsavedPrompt')}</Text>
          <View style={styles.footerBtns}>
            <Pressable testID="org-goal-keep-editing" accessibilityRole="button" onPress={p.onCancelDiscard}
              style={[styles.secondaryBtn, isCompact && styles.touchRowBtn, { borderColor: colors.border }]}>
              <Text style={[styles.secondaryBtnText, { color: colors.text }]}>{t('orgGoal.keepEditing')}</Text>
            </Pressable>
            <Pressable testID="org-goal-discard-close" accessibilityRole="button" onPress={p.onConfirmDiscard}
              style={[styles.primaryBtn, isCompact && styles.touchRowBtn, { backgroundColor: colors.failed }]}>
              <Text style={[styles.primaryBtnText, { color: colors.onAccent }]}>{t('orgGoal.discardAndClose')}</Text>
            </Pressable>
          </View>
        </View>
      ) : null}

      <View style={[styles.footer, { borderTopColor: colors.border, backgroundColor: colors.card }]}>
        <View style={styles.footerInfo}>
          {p.saveErr ? (
            <Text testID="org-goal-save-error" style={[styles.errText, { color: colors.failed }]}>{p.saveErr}</Text>
          ) : p.savedToast ? (
            <Text testID="org-goal-saved-toast" style={[styles.statusText, { color: colors.running }]}>{t('orgGoal.savedToast')}</Text>
          ) : (
            <Text testID="org-goal-visibility" style={[styles.statusText, { color: colors.textMuted }]} numberOfLines={2}>
              {Platform.OS === 'web' && !isCompact ? `${t('orgGoal.shortcutHint')} · ${t('orgGoal.boardVisibility')}` : t('orgGoal.boardVisibility')}
            </Text>
          )}
        </View>
        <View style={styles.footerBtns}>
          <Pressable testID="org-goal-cancel-btn" accessibilityRole="button" disabled={p.saving} onPress={p.onRequestClose}
            style={[styles.secondaryBtn, isCompact && styles.touchRowBtn, { borderColor: colors.border }]}>
            <Text style={[styles.secondaryBtnText, { color: colors.text }]}>{t('orgGoal.cancel')}</Text>
          </Pressable>
          <Pressable testID="org-goal-save-btn" accessibilityRole="button" disabled={!canSave} onPress={() => p.onSave({ keepOpen: false })}
            style={[styles.primaryBtn, isCompact && styles.touchRowBtn, { backgroundColor: colors.accent, opacity: canSave ? 1 : 0.45 }]}>
            <Text style={[styles.primaryBtnText, { color: colors.onAccent }]}>{t(p.saving ? 'agentOrg.saving' : 'orgGoal.save')}</Text>
          </Pressable>
        </View>
      </View>
    </View>
  );
}

const makeStyles = () => StyleSheet.create({
  root: { flex: 1, minHeight: 0 },
  goalSection: { paddingHorizontal: spacing.lg, paddingVertical: spacing.md, gap: 6, borderBottomWidth: StyleSheet.hairlineWidth },
  fieldHead: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: spacing.xs },
  fieldLabel: { fontSize: typeScale.small, fontWeight: weight.strong },
  counter: { fontSize: typeScale.caption },
  goalInput: { borderRadius: radius.control, borderWidth: 1, paddingHorizontal: spacing.md, paddingVertical: spacing.sm, fontSize: typeScale.body, lineHeight: 22 },
  toolbar: { flexDirection: 'row', alignItems: 'center', flexWrap: 'wrap', gap: spacing.sm, paddingHorizontal: spacing.lg, paddingVertical: spacing.sm, borderBottomWidth: StyleSheet.hairlineWidth },
  segmented: { flexDirection: 'row', borderRadius: radius.control, borderWidth: StyleSheet.hairlineWidth, padding: 2, gap: 2 },
  segBtn: { paddingHorizontal: spacing.sm, paddingVertical: 5, borderRadius: radius.item, alignItems: 'center', justifyContent: 'center' },
  segText: { fontSize: typeScale.caption, fontWeight: weight.strong },
  mdTools: { flexDirection: 'row', alignItems: 'center', flexWrap: 'wrap', gap: spacing.xs, flex: 1, minWidth: 0 },
  toolBtn: { paddingHorizontal: spacing.sm, paddingVertical: 5, borderRadius: radius.item, borderWidth: StyleSheet.hairlineWidth, alignItems: 'center', justifyContent: 'center' },
  toolText: { fontSize: typeScale.caption, fontWeight: weight.strong },
  touchActionBtn: { minHeight: 44, minWidth: 44, paddingHorizontal: spacing.sm, justifyContent: 'center', alignItems: 'center' },
  touchRowBtn: { minHeight: 44, minWidth: 44, paddingHorizontal: spacing.md, justifyContent: 'center', alignItems: 'center' },
  statusBanner: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm, paddingHorizontal: spacing.lg, paddingVertical: spacing.sm, borderBottomWidth: StyleSheet.hairlineWidth },
  statusText: { fontSize: typeScale.caption, flexShrink: 1, lineHeight: 17 },
  errText: { fontSize: typeScale.small, lineHeight: 18 },
  workspace: { flex: 1, minHeight: 0, flexDirection: 'column' },
  workspaceSplit: { flexDirection: 'row' },
  editorPane: { flex: 1, minWidth: 0, minHeight: 0, padding: spacing.md },
  textarea: { flex: 1, minHeight: 180, borderRadius: radius.control, borderWidth: 1, paddingHorizontal: spacing.md, paddingVertical: spacing.md, fontSize: typeScale.body, lineHeight: 24 },
  previewPane: { flex: 1, minWidth: 0, minHeight: 0 },
  previewHeader: { paddingHorizontal: spacing.lg, paddingVertical: spacing.xs, borderBottomWidth: StyleSheet.hairlineWidth },
  previewTitle: { fontSize: typeScale.caption, fontWeight: weight.strong },
  previewScroll: { flex: 1, minHeight: 0 },
  previewContent: { padding: spacing.lg, paddingBottom: spacing.xl },
  previewEmpty: { fontSize: typeScale.small, lineHeight: 20 },
  discardBar: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: spacing.sm, paddingHorizontal: spacing.lg, paddingVertical: spacing.sm, borderTopWidth: StyleSheet.hairlineWidth },
  discardText: { fontSize: typeScale.small, fontWeight: weight.medium, flexShrink: 1 },
  footer: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: spacing.sm, paddingHorizontal: spacing.lg, paddingVertical: spacing.md, borderTopWidth: StyleSheet.hairlineWidth, flexShrink: 0 },
  footerInfo: { flex: 1, minWidth: 160 },
  footerBtns: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm, flexShrink: 0 },
  secondaryBtn: { paddingHorizontal: spacing.md, paddingVertical: spacing.sm, borderRadius: radius.control, borderWidth: 1, alignItems: 'center', justifyContent: 'center' },
  secondaryBtnText: { fontSize: typeScale.small, fontWeight: weight.medium },
  primaryBtn: { paddingHorizontal: spacing.md, paddingVertical: spacing.sm, borderRadius: radius.control, alignItems: 'center', justifyContent: 'center' },
  primaryBtnText: { fontSize: typeScale.small, fontWeight: weight.strong },
});

let styles = makeStyles();
onThemeChange(() => { styles = makeStyles(); });
