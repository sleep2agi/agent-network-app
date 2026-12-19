import { useEffect, useRef, useState } from 'react';
import { Pressable, View } from 'react-native';
import { Ionicons } from './icons';
import { Text } from './ui-text';
import { colors, radius } from './theme';
import { pickAccessibleColor } from './codex-quota-model';
import { useTranslation } from './i18n-react';
import { CODEX_REASONING_EFFORT_LABELS, codexEffortOptions, type CodexReasoningEffort } from './codex-reasoning-effort';

export default function CodexEffortSelector({ id, active, choices, disabled, onPick, hot, previous }: {
  id: string; active: CodexReasoningEffort; previous?: CodexReasoningEffort; choices: CodexReasoningEffort[];
  disabled: boolean; onPick: (value: CodexReasoningEffort) => void; hot: boolean;
}) {
  const { t, language } = useTranslation();
  const prior = useRef<CodexReasoningEffort | undefined>(previous);
  const [available, setAvailable] = useState(0);
  useEffect(() => { if (active !== 'persistent') prior.current = active; }, [active]);
  const { regular, on, visible, resume } = codexEffortOptions(choices, active, prior.current);
  // Distribute wrapped rows evenly, including 320px phones and English labels.
  const min = language === 'zh' ? 44 : 70;
  const fit = Math.max(1, Math.floor((available + 5) / (min + 5)));
  const columns = regular.length ? Math.ceil(regular.length / Math.ceil(regular.length / fit)) : 1;
  const basis = Math.max(min, Math.floor((available + 5) / columns) - 5);
  const label = (e: CodexReasoningEffort) => language === 'zh' ? CODEX_REASONING_EFFORT_LABELS[e] : e;
  const blocked = disabled || (on && !resume);
  const accent = pickAccessibleColor(colors.accent, colors.tonalBg, 4.5, colors.text);
  const hint = t(!resume ? 'chat.persist.only' : on ? (hot ? 'chat.persist.exit' : 'chat.persist.restartExit') : 'chat.persist.help',
    { effort: resume ? label(resume) : '' });
  return (
    <View testID={id} style={{ gap: 8 }}>
      {visible && <Pressable testID={id + '-persistent'} accessibilityRole="switch"
        accessibilityLabel={t('chat.persist.title')} accessibilityHint={hint}
        accessibilityState={{ checked: on, disabled: blocked }} aria-checked={on}
        disabled={blocked} onPress={() => on ? resume && onPick(resume) : onPick('persistent')}
        style={({ pressed }) => ({ minHeight: 58, paddingHorizontal: 10, paddingVertical: 9, gap: 9,
          flexDirection: 'row', alignItems: 'center', borderRadius: radius.control, opacity: pressed ? 0.75 : 1,
          backgroundColor: on ? colors.tonalBg : colors.subtleFill })}>
        <Ionicons name="infinite-outline" size={23} color={on ? accent : colors.textSecondary} />
        <View style={{ flex: 1, minWidth: 0, gap: 3 }}>
          <Text style={{ fontSize: 15, lineHeight: 20, fontWeight: '600', color: on ? accent : colors.text }}>
            {t('chat.persist.title')}
          </Text>
          <Text style={{ color: colors.textSecondary, fontSize: 12, lineHeight: 17 }}>{hint}</Text>
        </View>
        <View style={{ width: 42, height: 25, borderRadius: radius.pill, padding: 3, opacity: blocked ? 0.55 : 1,
          alignItems: on ? 'flex-end' : 'flex-start', backgroundColor: on ? colors.accent : colors.textMuted }}>
          <View style={{ width: 19, height: 19, backgroundColor: on ? colors.onAccent : colors.card, borderRadius: radius.pill }} />
        </View>
      </Pressable>}
      {!!regular.length && <>
        <View style={{ flexDirection: 'row', alignItems: 'center', flexWrap: 'wrap', gap: 5 }}>
          <Text style={{ flexGrow: 1, color: colors.textSecondary, fontSize: 13, fontWeight: '500' }}>
            {t(on ? 'chat.persist.alternative' : 'chat.persist.effort')}
          </Text>
          <Text style={{ fontSize: 12, color: colors.textSecondary }}>{t(hot ? 'chat.persist.next' : 'chat.persist.restart')}</Text>
        </View>
        <View accessibilityRole="radiogroup" accessibilityLabel={t('chat.persist.effort')}
          onLayout={event => setAvailable(Math.floor(event.nativeEvent.layout.width))}
          style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 5 }}>
          {regular.map(e => <Pressable key={e} testID={id + '-' + e} accessibilityRole="radio"
            accessibilityLabel={label(e)} accessibilityState={{ checked: e === active, disabled }} aria-checked={e === active}
            disabled={disabled} onPress={() => { if (e !== active) onPick(e); }}
            style={({ pressed }) => ({ flexGrow: 1, flexBasis: basis, minWidth: 44, minHeight: 44, paddingHorizontal: 4,
              alignItems: 'center', justifyContent: 'center', borderRadius: radius.item, borderWidth: 1,
              borderColor: e === active ? colors.accent : colors.border, backgroundColor: e === active ? colors.tonalBg : colors.card,
              opacity: pressed || disabled ? 0.65 : 1 })}>
            <Text style={{ fontSize: 14, color: e === active ? accent : colors.text, fontWeight: e === active ? '600' : '400' }}>
              {label(e)}
            </Text>
          </Pressable>)}
        </View>
      </>}
    </View>
  );
}
