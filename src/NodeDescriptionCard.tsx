// 节点页「职责介绍」卡(#6186 苹果极简收敛):
// - 空态：单行 52px「职责介绍　　＋ 添加」（无编辑权显纯文字「未填写」，Hub 缺 description 字段由父级整行移除）；
// - 已有内容：单卡直出，长文默认预览两行可展开全文；
// - 编辑态：仅展示一次简短提示「告诉同事这个节点负责什么。」+ 模板/字数/保存及 409 冲突处理；
// - 全控件热区 ≥44×44、2px 键盘焦点环、不透明实底按压态（零降透明）。
import { useEffect, useState } from 'react';
import { Platform, Pressable, StyleSheet, View } from 'react-native';
import { Text, TextInput } from './ui-text';
import { Ionicons } from './icons';
import { colors, onThemeChange, radius, spacing, themeMode, type as typeScale, weight } from './theme';
import { t } from './i18n';
import { useTranslation } from './i18n-react';
import './i18n-node-desc';
import { putNodeAttrs, type HubConfig, type HubNode } from './api';
import { pickAccessibleColor } from './codex-quota-model';
import { resolveNodeDetailSurfaceColors } from './node-page-model';
import { DESCRIPTION_MAX, DESCRIPTION_TEMPLATE, descriptionDraftError, descriptionLength, normalizeDraft, saveErrorKey } from './node-description';

const WEB_PRESSABLE_RESET = Platform.OS === 'web'
  ? ({ outlineStyle: 'none', WebkitTapHighlightColor: 'transparent' } as any)
  : null;

function isKeyboardFocusEvent(e: any): boolean {
  if (Platform.OS !== 'web') return true;
  const el = e?.currentTarget ?? e?.target ?? e?.nativeEvent?.target;
  return typeof el?.matches === 'function' ? el.matches(':focus-visible') : true;
}

function shouldOfferExpand(text: string): boolean {
  const lines = text.split('\n');
  if (lines.length > 2) return true;
  return text.trim().length > 72;
}

export default function NodeDescriptionCard(p: {
  cfg: HubConfig;
  node: HubNode;
  canEdit: boolean;
  desktopOverview?: boolean;
  onSaved: (description: string | null, attrsRevision: number) => void;
  onConflict?: () => void;
}) {
  useTranslation();
  const [, setThemeTick] = useState(0);
  useEffect(() => onThemeChange(() => setThemeTick(v => v + 1)), []);

  const current = p.node.description ?? null;
  const [editing, setEditing] = useState(false);
  const [expanded, setExpanded] = useState(false);
  const [draft, setDraft] = useState(current ?? '');
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<{ key: string; ok: boolean } | null>(null);
  const [focusedKey, setFocusedKey] = useState<string | null>(null);

  useEffect(() => { if (!editing) setDraft(current ?? ''); }, [current, editing]);
  useEffect(() => { if (!p.canEdit && editing) setEditing(false); }, [p.canEdit, editing]);
  useEffect(() => { setExpanded(false); }, [p.node.node_id, current]);
  useEffect(() => {
    if (!note?.ok) return;
    const id = setTimeout(() => setNote(null), 3000);
    return () => clearTimeout(id);
  }, [note]);

  const tooLong = descriptionDraftError(draft) === 'tooLong';
  const currentMode = themeMode();
  const subColor = pickAccessibleColor(colors.textSecondary, colors.card, 4.5, colors.text);
  const accentTextOnCard = pickAccessibleColor(colors.accent, colors.card, 4.5, colors.text);
  const focusRingColor = pickAccessibleColor(colors.accent, colors.card, 3, colors.text);
  const okNoteColor = pickAccessibleColor(colors.running, colors.bg, 4.5, colors.text);
  const errNoteColor = pickAccessibleColor(colors.failed, colors.bg, 4.5, colors.text);
  const errOnCard = pickAccessibleColor(colors.failed, colors.card, 4.5, colors.text);

  const focusStyle = (key: string) => (
    focusedKey === key && Platform.OS === 'web'
      ? ({ boxShadow: `0 0 0 2px ${focusRingColor}` } as any)
      : null
  );

  const openEditor = () => {
    if (!p.canEdit) return;
    setDraft(current ?? '');
    setEditing(true);
    setNote(null);
  };

  const save = async () => {
    if (!p.canEdit || busy || tooLong) return;
    setBusy(true);
    setNote(null);
    const r = await putNodeAttrs(p.cfg, p.node.node_id || p.node.alias, {
      base_attrs_revision: p.node.attrs_revision ?? 0,
      description: normalizeDraft(draft),
    });
    setBusy(false);
    if (r.ok) {
      p.onSaved(r.description, r.attrs_revision);
      setEditing(false);
      setNote({ key: 'nodeDesc.saved', ok: true });
      return;
    }
    if (r.error === 'attrs_revision_conflict') p.onConflict?.();
    setNote({ key: saveErrorKey(r.error, r.status), ok: false });
  };

  const cardBase = {
    backgroundColor: colors.card,
    borderRadius: radius.surface,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: colors.border,
  } as const;

  const noteEl = note ? (
    <Text
      testID="node-description-note"
      accessibilityLiveRegion="polite"
      style={{ marginTop: spacing.xs, color: note.ok ? okNoteColor : errNoteColor, fontSize: typeScale.small, lineHeight: 18 }}
    >
      {t(note.key, { max: DESCRIPTION_MAX })}
    </Text>
  ) : null;

  // ── 1. 空态：单行 52px「职责介绍　　＋ 添加」（无编辑权显纯文字「未填写」）──
  if (!editing && !current) {
    if (p.canEdit && p.desktopOverview) {
      return (
        <View testID="node-description">
          <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: spacing.xs }}>
            <Text accessibilityRole="header" style={{ color: colors.text, fontSize: typeScale.heading, fontWeight: '600' }}>{t('nodeOverview.title')}</Text>
            <Pressable testID="node-description-edit" accessibilityRole="button" accessibilityLabel={t('nodeOverview.addIntro')}
              onFocus={(e: any) => isKeyboardFocusEvent(e) && setFocusedKey('add')} onBlur={() => setFocusedKey(null)}
              onPress={openEditor} style={({ hovered, pressed }: any) => [
                { minHeight: 44, justifyContent: 'center', borderRadius: radius.item, paddingHorizontal: 8, marginRight: -8,
                  backgroundColor: hovered || pressed ? colors.tonalBg : 'transparent' }, WEB_PRESSABLE_RESET, focusStyle('add'),
              ]}>
              <View testID="node-description-empty" style={styles.addActionWrap}>
                <Ionicons name="add" size={16} color={colors.accent} />
                <Text testID="node-description-add-text" style={[styles.addActionText, { color: colors.accent }]}>{t('nodeOverview.addIntro')}</Text>
              </View>
            </Pressable>
          </View>
          {noteEl}
        </View>
      );
    }
    if (p.canEdit) {
      return (
        <View testID="node-description">
          <Pressable
            testID="node-description-edit"
            accessibilityRole="button"
            accessibilityLabel={`${t('nodeDesc.title')}，${t('nodeDesc.add')}`}
            onPress={openEditor}
            onFocus={(e: any) => isKeyboardFocusEvent(e) && setFocusedKey('add')}
            onBlur={() => setFocusedKey(null)}
            style={({ pressed, hovered }: any) => {
              const rowColors = resolveNodeDetailSurfaceColors(colors, currentMode, {
                kind: 'cardRow',
                state: pressed ? 'pressed' : hovered ? 'hovered' : 'default',
              });
              return [
                cardBase,
                styles.emptyRow,
                WEB_PRESSABLE_RESET,
                { backgroundColor: rowColors.bg },
                focusStyle('add'),
              ];
            }}
          >
            {({ pressed, hovered }: any) => {
              const rowColors = resolveNodeDetailSurfaceColors(colors, currentMode, {
                kind: 'cardRow',
                state: pressed ? 'pressed' : hovered ? 'hovered' : 'default',
              });
              const addColor = pickAccessibleColor(colors.accent, rowColors.bg, 4.5, colors.text);
              return (
                <>
                  <Text style={[styles.emptyTitle, { color: rowColors.fg }]} numberOfLines={1}>
                    {t('nodeDesc.title')}
                  </Text>
                  <View testID="node-description-empty" style={styles.addActionWrap}>
                    <Ionicons name="add" size={16} color={addColor} />
                    <Text testID="node-description-add-text" style={[styles.addActionText, { color: addColor }]} numberOfLines={1}>
                      {t('nodeDesc.add')}
                    </Text>
                  </View>
                </>
              );
            }}
          </Pressable>
          {noteEl}
        </View>
      );
    }

    return (
      <View testID="node-description">
        <View style={[cardBase, styles.emptyRow]}>
          <Text style={[styles.emptyTitle, { color: colors.text }]} numberOfLines={1}>
            {t('nodeDesc.title')}
          </Text>
          <Text testID="node-description-empty" style={[styles.unfilledText, { color: subColor }]} numberOfLines={1}>
            {t('nodeDesc.unfilled')}
          </Text>
        </View>
        {noteEl}
      </View>
    );
  }

  // ── 2. 编辑态：仅展示一次简短提示「告诉同事这个节点负责什么。」──
  if (editing) {
    const saveDisabled = busy || tooLong;
    return (
      <View testID="node-description">
        <View style={[cardBase, styles.editCard]}>
          <View style={styles.editHeader}>
            <Text style={[styles.cardTitle, { color: colors.text }]}>{t('nodeDesc.title')}</Text>
            <Text testID="node-description-edit-hint" style={[styles.editHint, { color: subColor }]}>
              {t('nodeDesc.editHint')}
            </Text>
          </View>
          <TextInput
            testID="node-description-input"
            multiline
            autoFocus
            value={draft}
            onChangeText={setDraft}
            editable={!busy}
            placeholder={t('nodeDesc.placeholder')}
            placeholderTextColor={subColor}
            accessibilityLabel={t('nodeDesc.title')}
            style={[
              styles.input,
              {
                color: colors.text,
                borderColor: tooLong ? colors.failed : colors.border,
                backgroundColor: colors.inputBg,
              },
            ]}
          />
          <View style={styles.editActionsRow}>
            {!draft.trim() ? (
              <Pressable
                testID="node-description-template"
                accessibilityRole="button"
                accessibilityLabel={t('nodeDesc.template')}
                onPress={() => setDraft(DESCRIPTION_TEMPLATE)}
                onFocus={(e: any) => isKeyboardFocusEvent(e) && setFocusedKey('template')}
                onBlur={() => setFocusedKey(null)}
                style={({ pressed, hovered }: any) => {
                  const c = resolveNodeDetailSurfaceColors(colors, currentMode, {
                    kind: 'cardRow',
                    state: pressed ? 'pressed' : hovered ? 'hovered' : 'default',
                  });
                  return [
                    styles.secondaryBtn,
                    WEB_PRESSABLE_RESET,
                    { backgroundColor: c.bg, borderWidth: 1, borderColor: colors.border },
                    focusStyle('template'),
                  ];
                }}
              >
                {({ pressed, hovered }: any) => {
                  const c = resolveNodeDetailSurfaceColors(colors, currentMode, {
                    kind: 'cardRow',
                    state: pressed ? 'pressed' : hovered ? 'hovered' : 'default',
                  });
                  return <Text style={[styles.secondaryBtnText, { color: c.subFg }]}>{t('nodeDesc.template')}</Text>;
                }}
              </Pressable>
            ) : null}
            <Text
              testID="node-description-count"
              style={{
                color: tooLong ? errOnCard : subColor,
                fontSize: typeScale.small,
                fontVariant: ['tabular-nums'],
              }}
            >
              {t('nodeDesc.count', { count: descriptionLength(draft), max: DESCRIPTION_MAX })}
            </Text>
            <View style={{ flex: 1 }} />
            <Pressable
              testID="node-description-cancel"
              accessibilityRole="button"
              accessibilityLabel={t('nodeDesc.cancel')}
              disabled={busy}
              onPress={() => { setEditing(false); setNote(null); }}
              onFocus={(e: any) => isKeyboardFocusEvent(e) && setFocusedKey('cancel')}
              onBlur={() => setFocusedKey(null)}
              style={({ pressed, hovered }: any) => {
                const c = resolveNodeDetailSurfaceColors(colors, currentMode, {
                  kind: 'cardRow',
                  state: pressed ? 'pressed' : hovered ? 'hovered' : 'default',
                });
                return [
                  styles.secondaryBtn,
                  WEB_PRESSABLE_RESET,
                  { backgroundColor: c.bg },
                  focusStyle('cancel'),
                ];
              }}
            >
              {({ pressed, hovered }: any) => {
                const c = resolveNodeDetailSurfaceColors(colors, currentMode, {
                  kind: 'cardRow',
                  state: pressed ? 'pressed' : hovered ? 'hovered' : 'default',
                });
                return <Text style={[styles.cancelBtnText, { color: c.subFg }]}>{t('nodeDesc.cancel')}</Text>;
              }}
            </Pressable>
            <Pressable
              testID="node-description-save"
              accessibilityRole="button"
              accessibilityLabel={t(busy ? 'nodeDesc.saving' : 'nodeDesc.save')}
              accessibilityState={{ disabled: saveDisabled }}
              disabled={saveDisabled}
              onPress={() => void save()}
              onFocus={(e: any) => isKeyboardFocusEvent(e) && setFocusedKey('save')}
              onBlur={() => setFocusedKey(null)}
              style={({ pressed, hovered }: any) => {
                const btn = saveDisabled
                  ? { bg: colors.subtleFill, fg: pickAccessibleColor(colors.textSecondary, colors.subtleFill, 4.5, colors.text) }
                  : resolveNodeDetailSurfaceColors(colors, currentMode, {
                      kind: 'primary',
                      state: pressed ? 'pressed' : hovered ? 'hovered' : 'default',
                    });
                return [
                  styles.primaryBtn,
                  WEB_PRESSABLE_RESET,
                  { backgroundColor: btn.bg },
                  focusStyle('save'),
                ];
              }}
            >
              {({ pressed, hovered }: any) => {
                const btn = saveDisabled
                  ? { bg: colors.subtleFill, fg: pickAccessibleColor(colors.textSecondary, colors.subtleFill, 4.5, colors.text) }
                  : resolveNodeDetailSurfaceColors(colors, currentMode, {
                      kind: 'primary',
                      state: pressed ? 'pressed' : hovered ? 'hovered' : 'default',
                    });
                return (
                  <Text style={[styles.primaryBtnText, { color: btn.fg }]}>
                    {t(busy ? 'nodeDesc.saving' : 'nodeDesc.save')}
                  </Text>
                );
              }}
            </Pressable>
          </View>
          {tooLong ? (
            <Text style={{ color: errOnCard, fontSize: typeScale.small }}>
              {t('nodeDesc.tooLong', { max: DESCRIPTION_MAX })}
            </Text>
          ) : null}
        </View>
        {noteEl}
      </View>
    );
  }

  // ── 3. 已有内容：单卡直出，长文默认预览两行可展开全文 ──
  const canExpand = shouldOfferExpand(current ?? '');
  return (
    <View testID="node-description">
      <View style={[cardBase, styles.filledCard]}>
        <View style={styles.filledHeader}>
          <Text style={[styles.cardTitle, { color: colors.text }]}>{t('nodeDesc.title')}</Text>
          {p.canEdit ? (
            <Pressable
              testID="node-description-edit"
              accessibilityRole="button"
              accessibilityLabel={`${t('nodeDesc.edit')}${t('nodeDesc.title')}`}
              onPress={openEditor}
              onFocus={(e: any) => isKeyboardFocusEvent(e) && setFocusedKey('edit')}
              onBlur={() => setFocusedKey(null)}
              style={({ pressed, hovered }: any) => {
                const c = resolveNodeDetailSurfaceColors(colors, currentMode, {
                  kind: 'cardRow',
                  state: pressed ? 'pressed' : hovered ? 'hovered' : 'default',
                });
                return [
                  styles.inlineActionHit,
                  WEB_PRESSABLE_RESET,
                  { backgroundColor: c.bg },
                  focusStyle('edit'),
                ];
              }}
            >
              {({ pressed, hovered }: any) => {
                const c = resolveNodeDetailSurfaceColors(colors, currentMode, {
                  kind: 'cardRow',
                  state: pressed ? 'pressed' : hovered ? 'hovered' : 'default',
                });
                const col = pickAccessibleColor(colors.accent, c.bg, 4.5, colors.text);
                return (
                  <>
                    <Ionicons name="create-outline" size={15} color={col} />
                    <Text style={[styles.inlineActionText, { color: col }]}>{t('nodeDesc.edit')}</Text>
                  </>
                );
              }}
            </Pressable>
          ) : null}
        </View>
        <Text
          testID="node-description-text"
          selectable
          numberOfLines={canExpand && !expanded ? 2 : undefined}
          style={[styles.bodyText, { color: colors.text }]}
        >
          {current}
        </Text>
        {canExpand ? (
          <Pressable
            testID="node-description-expand"
            accessibilityRole="button"
            accessibilityState={{ expanded }}
            onPress={() => setExpanded(v => !v)}
            onFocus={(e: any) => isKeyboardFocusEvent(e) && setFocusedKey('expand')}
            onBlur={() => setFocusedKey(null)}
            style={({ pressed, hovered }: any) => {
              const c = resolveNodeDetailSurfaceColors(colors, currentMode, {
                kind: 'cardRow',
                state: pressed ? 'pressed' : hovered ? 'hovered' : 'default',
              });
              return [
                styles.expandBtn,
                WEB_PRESSABLE_RESET,
                { backgroundColor: c.bg },
                focusStyle('expand'),
              ];
            }}
          >
            <Text style={[styles.expandText, { color: accentTextOnCard }]}>
              {t(expanded ? 'nodeDesc.collapse' : 'nodeDesc.expand')}
            </Text>
          </Pressable>
        ) : null}
      </View>
      {noteEl}
    </View>
  );
}

const makeStyles = () => StyleSheet.create({
  emptyRow: {
    height: 52,
    minHeight: 52,
    paddingHorizontal: spacing.lg,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: spacing.md,
  },
  emptyTitle: {
    fontSize: 15,
    lineHeight: 20,
    fontWeight: weight.strong,
  },
  addActionWrap: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 3,
    minHeight: 44,
    justifyContent: 'flex-end',
  },
  addActionText: {
    fontSize: 14,
    lineHeight: 20,
    fontWeight: weight.strong,
  },
  unfilledText: {
    fontSize: 14,
    lineHeight: 20,
  },
  filledCard: {
    padding: spacing.lg,
    gap: spacing.xs + 2,
  },
  filledHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: spacing.md,
    minHeight: 32,
  },
  cardTitle: {
    fontSize: 15,
    lineHeight: 20,
    fontWeight: weight.strong,
  },
  inlineActionHit: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 4,
    minHeight: 44,
    minWidth: 44,
    paddingHorizontal: spacing.sm,
    marginVertical: -10,
    marginRight: -spacing.sm,
    borderRadius: radius.item,
  },
  inlineActionText: {
    fontSize: 13,
    lineHeight: 18,
    fontWeight: weight.strong,
  },
  bodyText: {
    fontSize: typeScale.body,
    lineHeight: 22,
  },
  expandBtn: {
    alignSelf: 'flex-start',
    minHeight: 44,
    justifyContent: 'center',
    paddingHorizontal: spacing.xs,
    marginLeft: -spacing.xs,
    marginVertical: -spacing.xs,
    borderRadius: radius.item,
  },
  expandText: {
    fontSize: 13,
    lineHeight: 18,
    fontWeight: weight.strong,
  },
  editCard: {
    padding: spacing.lg,
    gap: spacing.sm + 2,
  },
  editHeader: {
    gap: 2,
  },
  editHint: {
    fontSize: 13,
    lineHeight: 18,
  },
  input: {
    minHeight: 120,
    fontSize: typeScale.body,
    lineHeight: 22,
    textAlignVertical: 'top',
    padding: spacing.sm,
    borderRadius: radius.control,
    borderWidth: 1,
  },
  editActionsRow: {
    flexDirection: 'row',
    alignItems: 'center',
    flexWrap: 'wrap',
    gap: spacing.sm,
  },
  secondaryBtn: {
    paddingHorizontal: spacing.md,
    minHeight: 44,
    justifyContent: 'center',
    alignItems: 'center',
    borderRadius: radius.control,
  },
  secondaryBtnText: {
    fontSize: typeScale.small,
    fontWeight: weight.medium,
  },
  cancelBtnText: {
    fontSize: typeScale.body,
    fontWeight: weight.medium,
  },
  primaryBtn: {
    paddingHorizontal: spacing.lg,
    minHeight: 44,
    minWidth: 72,
    justifyContent: 'center',
    alignItems: 'center',
    borderRadius: radius.control,
  },
  primaryBtnText: {
    fontSize: typeScale.body,
    fontWeight: weight.strong,
  },
});
let styles = makeStyles();
onThemeChange(() => { styles = makeStyles(); });
