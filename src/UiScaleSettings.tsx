import { t as tr } from './i18n';
import { useTranslation } from './i18n-react';
import { settingsText } from './i18n-settings';
import { localizedScaleSummary } from './i18n-settings-presentation';
// 设置 → 外观:字体大小 + 界面密度 两个分段控件、实时预览、恢复默认。
// The model (options, defaults, OS-scale composition, storage) is src/ui-scale.ts. Choosing an
// option re-keys the whole tree (App.tsx), so the preview below — built from the same Text /
// Ionicons / AliasAvatar / ds() as the real screens — is always rendered at the chosen scale.
import { useSyncExternalStore, type ReactNode } from 'react';
import { isTauriShell } from './window-shell';
import { Pressable, StyleSheet, useWindowDimensions, View } from 'react-native';
import { Text } from './ui-text';
import { Ionicons } from './icons';
import AliasAvatar from './AliasAvatar';
import { colors, radius, spacing } from './theme';
import { saveUiScalePrefs } from './storage';
import { onRailLabelsChange, railLabelsNow, setRailLabels } from './agent-list-prefs';
import { railIconsOnly } from './nav-chrome';
import './i18n-rail';
import { agentRowGeometry } from './agent-row-model';
import {
  DENSITY_OPTIONS,
  FONT_SIZE_OPTIONS,
  ds,
  listText,
  onUiScalePrefsChange,
  setUiScalePrefs,
  uiScale,
  uiScaleLayoutWide,
  uiScalePrefs,
  uiScalePrefsKey,
  type UiScalePrefs,
} from './ui-scale';

type SharedStyles = {
  row: object; themeRow: object; rowCopy: object; themeRowCopy: object; rowLabel: object; rowHint: object;
  segmented: object; segment: object; segmentSelected: object; segmentText: object; segmentTextSelected: object;
  actionButton: object; actionButtonText: object;
};

/** 存盘 + 生效。手机子页(SettingsPhonePages.tsx)的单选行也用它。 */
export const persistUiScale = (next: Partial<UiScalePrefs>) => {
  setUiScalePrefs(next);
  void saveUiScalePrefs(uiScalePrefs());
};

function Segmented<K extends string>({ label, options, selectedKey, isDefault, onPick, s, testPrefix }: {
  label: string;
  options: readonly { key: K; label: string }[];
  selectedKey: K;
  isDefault: boolean;
  onPick: (k: K) => void;
  s: SharedStyles;
  testPrefix: string;
}) {
  useTranslation();
  return (
    <View style={s.segmented} accessibilityRole="radiogroup" accessibilityLabel={label}>
      {options.map(o => {
        const selected = selectedKey === o.key;
        return (
          <Pressable
            key={o.key}
            accessibilityRole="radio"
            accessibilityState={{ selected, checked: selected }}
            aria-checked={selected}
            accessibilityLabel={settingsText(o.label)}
            testID={`${testPrefix}-${o.key}`}
            style={({ pressed }) => [s.segment, selected && s.segmentSelected, pressed && !selected && { opacity: 0.6 }]}
            // Picking the option that is only the *default* stores it explicitly (so unfolding /
            // folding no longer changes it); picking the already-stored one is a no-op.
            onPress={() => { if (!selected || isDefault) onPick(o.key); }}
          >
            <Text style={[s.segmentText, selected && s.segmentTextSelected]} numberOfLines={1}>{settingsText(o.label)}</Text>
          </Pressable>
        );
      })}
    </View>
  );
}

export default function UiScaleSettings({ s, showFont, showDensity }: { s: SharedStyles; showFont: boolean; showDensity: boolean }) {
  useTranslation();
  // Re-render on a preference change even when nothing visible changes (「默认」 label).
  useSyncExternalStore(onUiScalePrefsChange, uiScalePrefsKey, uiScalePrefsKey);
  // 折叠屏 / 平板左侧导航:纯图标(默认,对齐桌面)还是「图标 + 文字」。
  const rail = useSyncExternalStore(onRailLabelsChange, railLabelsNow, railLabelsNow);
  // 这一项只在「会出现左侧 rail」的宽度上有意义(折叠屏/平板 ≥900 dp)。桌面端 rail 恒为纯图标、
  // 手机上根本没有 rail,在这里显示只会让人困惑。
  const winWidth = useWindowDimensions().width;
  const desktop = isTauriShell();
  const railRowApplies = !desktop && railIconsOnly(winWidth);
  const r = uiScale();
  const wide = uiScaleLayoutWide();
  const summary = localizedScaleSummary(r, wide);
  const anyStored = !r.fontIsDefault || !r.densityIsDefault;
  if (!showFont && !showDensity) return null;
  const reset = (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={tr('settings.copy.103')}
      testID="settings-ui-scale-reset"
      accessibilityState={{ disabled: !anyStored }}
      aria-disabled={!anyStored}
      disabled={!anyStored}
      onPress={() => persistUiScale({ font: null, density: null })}
      style={({ pressed }) => [{ paddingHorizontal: spacing.md, paddingVertical: spacing.sm, minHeight: 34, justifyContent: 'center' }, !anyStored && { opacity: 0.45 }, pressed && { opacity: 0.6 }]}
    >
      <Text style={{ color: anyStored ? colors.accent : colors.textSecondary, fontSize: 13 }}>{tr('settings.copy.102')}</Text>
    </Pressable>
  );
  return (
    <View testID="settings-ui-scale">
      {showFont ? (
        <View style={[s.row, s.themeRow]} testID="settings-font-size-row">
          <View style={[s.rowCopy, s.themeRowCopy]}>
            <Text style={[s.rowLabel, desktop && { fontSize: 15, fontWeight: '600' }]}>{tr('settings.copy.99')}</Text>
            <Text style={s.rowHint} testID="settings-font-size-summary">{desktop ? tr('settings.scale.fontHint') : summary.font}</Text>
            {summary.osNote ? <Text style={s.rowHint} testID="settings-font-size-os">{summary.osNote}</Text> : null}
          </View>
          <Segmented label={tr('settings.copy.99')} options={FONT_SIZE_OPTIONS} selectedKey={r.font} isDefault={r.fontIsDefault} s={s} testPrefix="settings-font-size" onPick={font => persistUiScale({ font })} />
        </View>
      ) : null}
      {showDensity ? (
        <View style={[s.row, s.themeRow, desktop && showFont && { borderTopColor: colors.border, borderTopWidth: StyleSheet.hairlineWidth }]} testID="settings-density-row">
          <View style={[s.rowCopy, s.themeRowCopy]}>
            <Text style={[s.rowLabel, desktop && { fontSize: 15, fontWeight: '600' }]}>{tr('settings.copy.100')}</Text>
            {!desktop && <Text style={s.rowHint} testID="settings-density-summary">{summary.density}</Text>}
            <Text style={s.rowHint}>{tr('settings.copy.155')}</Text>
          </View>
          <Segmented label={tr('settings.copy.100')} options={DENSITY_OPTIONS} selectedKey={r.density} isDefault={r.densityIsDefault} s={s} testPrefix="settings-density" onPick={density => persistUiScale({ density })} />
        </View>
      ) : null}
      {railRowApplies ? <View style={[s.row, s.themeRow]} testID="settings-rail-labels-row">
        <View style={[s.rowCopy, s.themeRowCopy]}>
          <Text style={s.rowLabel}>{tr('railForm.title')}</Text>
          <Text style={s.rowHint}>{tr('railForm.hint')}</Text>
        </View>
        <Segmented
          label={tr('railForm.title')}
          options={[{ key: 'icons' as const, label: tr('railForm.icons') }, { key: 'labels' as const, label: tr('railForm.labels') }]}
          selectedKey={rail}
          isDefault={rail === 'icons'}
          s={s}
          testPrefix="settings-rail-labels"
          onPick={setRailLabels}
        />
      </View> : null}
      <UiScalePreview compact={desktop} action={desktop ? reset : undefined} />
      {!desktop && <View style={[s.row, { justifyContent: 'flex-end' }]}>{reset}</View>}
    </View>
  );
}

/** Use the same list metrics as chat. Desktop shows just the row to keep theme controls in view. */
export function UiScalePreview({ compact = false, action }: { compact?: boolean; action?: ReactNode } = {}) {
  useTranslation();
  const st = makePreviewStyles();
  return (
    <View style={[st.frame, compact && st.compactFrame]} testID="settings-ui-scale-preview" accessibilityLabel={tr('settings.copy.101')}>
      {compact ? (
        <View style={st.previewHead}>
          <Text style={st.previewTitle}>{tr('settings.scale.example')}</Text>
          {action}
        </View>
      ) : <Text style={st.caption}>{tr('settings.copy.101')}</Text>}
      <View style={[st.row, compact && st.sample]}>
        <View style={st.avatar}>
          <AliasAvatar alias={tr('settings.copy.156')} size={agentRowGeometry(uiScale().listDense, uiScale().densityFactor).avatar} fixedSize />
          <View style={[st.dot, { backgroundColor: colors.running, borderColor: colors.card }]} />
        </View>
        <View style={st.body}>
          <View style={st.line}>
            <Text dense numberOfLines={1} style={st.name}>{tr('settings.copy.156')}</Text>
            {!compact && <Ionicons name="pin" size={12} color={colors.textMuted} />}
            <Text dense style={st.time}>10:24</Text>
          </View>
          <View style={st.line}>
            <Text dense numberOfLines={1} style={st.preview}>{tr('settings.copy.157')}</Text>
            {!compact && <View style={st.badge}><Text dense style={st.badgeText}>2</Text></View>}
          </View>
        </View>
      </View>
      {!compact && <>
        <View style={st.chat}>
          <View style={[st.bubble, st.bubbleThem]}><Text style={st.bubbleText}>{tr('settings.copy.158')}</Text></View>
          <View style={[st.bubble, st.bubbleMe]}><Text style={[st.bubbleText, { color: colors.onBubbleMine }]}>{tr('settings.copy.159')}</Text></View>
        </View>
        <View style={st.buttons}>
          <View style={st.button}>
            <Ionicons name="send" size={16} color={colors.textSecondary} />
            <Text style={st.buttonText}>{tr('settings.copy.72')}</Text>
          </View>
        </View>
      </>}
    </View>
  );
}

// Built per render (cheap, a handful of entries): it must follow both the theme and the scale.
const makePreviewStyles = () => { const g = agentRowGeometry(uiScale().listDense, uiScale().densityFactor); return StyleSheet.create({
  frame: { marginHorizontal: spacing.md, marginTop: spacing.sm, borderWidth: 1, borderColor: colors.border, borderRadius: radius.surface, backgroundColor: colors.card, overflow: 'hidden' },
  compactFrame: { marginTop: 0, marginHorizontal: 0, borderWidth: 0, borderRadius: 0, backgroundColor: 'transparent', marginBottom: spacing.md },
  previewHead: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingLeft: spacing.lg, paddingRight: spacing.xs, flexWrap: 'wrap' },
  previewTitle: { color: colors.textSecondary, fontSize: 12, fontWeight: '500' },
  sample: { marginHorizontal: spacing.lg, backgroundColor: colors.subtleFill, borderRadius: radius.control },
  caption: { color: colors.textMuted, fontSize: 11, paddingHorizontal: spacing.md, paddingTop: spacing.sm },
  // Same geometry and list text as AgentsScreen's phone row (makeRowStyles / agentRowGeometry).
  row: { flexDirection: 'row', alignItems: 'center', gap: g.gap, minHeight: g.height, paddingHorizontal: g.padX, paddingVertical: g.padY },
  avatar: { width: g.avatar, height: g.avatar },
  dot: { position: 'absolute', right: -1, bottom: -1, width: g.dot, height: g.dot, borderRadius: radius.pill, borderWidth: 2 },
  body: { flex: 1, minWidth: 0, gap: g.bodyGap },
  line: { flexDirection: 'row', alignItems: 'center', gap: ds(6), minHeight: g.lineMin },
  name: { flexShrink: 1, color: colors.text, ...listText('name'), fontWeight: '500' },
  time: { marginLeft: 'auto', color: colors.textMuted, ...listText('meta'), flexShrink: 0 }, // #683: as the real list row
  preview: { flex: 1, minWidth: 0, color: colors.textMuted, ...listText('preview') },
  badge: { minWidth: 18, height: 18, paddingHorizontal: 5, borderRadius: radius.pill, backgroundColor: colors.failed, alignItems: 'center', justifyContent: 'center' },
  badgeText: { color: '#ffffff', fontSize: 10, fontWeight: '600', lineHeight: 12 },
  chat: { gap: spacing.sm, paddingHorizontal: spacing.md, paddingVertical: spacing.sm, borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colors.border, backgroundColor: colors.bg },
  bubble: { maxWidth: '80%', borderRadius: radius.bubble, paddingHorizontal: spacing.md, paddingVertical: spacing.sm },
  bubbleThem: { alignSelf: 'flex-start', backgroundColor: colors.card, borderWidth: 1, borderColor: colors.border },
  // 与聊天里「我发出的」气泡同一个 token(#545:预览曾用 accent,和真聊天对不上)。
  bubbleMe: { alignSelf: 'flex-end', backgroundColor: colors.bubbleMine },
  bubbleText: { color: colors.text, fontSize: 14, lineHeight: 20 },
  buttons: { flexDirection: 'row', justifyContent: 'flex-end', padding: spacing.md, borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colors.border },
  button: { flexDirection: 'row', alignItems: 'center', gap: spacing.xs, height: ds(36), paddingHorizontal: spacing.lg, borderRadius: radius.control, backgroundColor: colors.bg },
  buttonText: { color: colors.textSecondary, fontSize: 13, fontWeight: '600' },
}); };
