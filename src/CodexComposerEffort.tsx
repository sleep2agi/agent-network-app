import { useChatTheme } from './chat-theme';
import { useState, type ReactNode } from 'react';
import { ActivityIndicator, Pressable, View } from 'react-native';
import type { NodeConfigRead } from './api';
import {
  codexEffortsForModel, normalizeCodexReasoningEffort, parseCodexModelEfforts, type CodexReasoningEffort,
} from './codex-reasoning-effort';
import type { CodexComposerChange } from './use-codex-composer-change';
import { modelControlAvailability } from './node-model-change';
import { colors } from './theme';
import { t } from './i18n';
import { Text } from './ui-text';
import CodexEffortSelector from './CodexEffortSelector';

type Props = {
  view: NodeConfigRead; id: string; model: string; hot: boolean;
  entries?: string[] | null; disabled: boolean; write: CodexComposerChange;
  renderModels?: (disabled: boolean, select: (model: string) => void) => ReactNode;
  inset?: number; previous?: CodexReasoningEffort;
};

export default function CodexComposerEffort({
  id, view, model, entries, hot, disabled, write, renderModels, inset = 0, previous,
}: Props) {
  const { colors } = useChatTheme();
  const [incompatible, setIncompatible] = useState(false);
  const active = normalizeCodexReasoningEffort(view.flags?.modelReasoningEffort);
  const choices = codexEffortsForModel(model, entries, active);
  const blocked = disabled || write.pending || !modelControlAvailability(view, { hotModel: hot }).enabled;
  const select = (next: string) => {
    if (blocked || next === model) return;
    const advertised = parseCodexModelEfforts(entries)[next];
    if (active === 'persistent' && advertised && !advertised.includes('persistent')) {
      setIncompatible(true);
      return;
    }
    setIncompatible(false);
    void write.change(view, hot, { model: next });
  };
  const note = incompatible && active === 'persistent' ? t('chat.persist.incompatible') : write.notice;
  return <>
    {renderModels?.(blocked, select)}
    <View style={{ gap: 6, paddingHorizontal: inset, paddingTop: renderModels ? 8 : 0 }}>
      <CodexEffortSelector key={view.node_id + ':' + model} id={id} active={active} choices={choices}
        previous={previous} hot={hot} disabled={blocked} onPick={effort => {
          if (blocked || active === effort || !choices.includes(effort)) return;
          setIncompatible(false);
          void write.change(view, hot, { effort });
        }} />
      {write.busy ? <View style={{ flexDirection: 'row', alignItems: 'center', gap: 7 }}>
        <ActivityIndicator color={colors.accent} size="small" />
        <Text style={{ fontSize: 13, color: colors.textSecondary }}>{t('chat.modelPicker.switching')}</Text>
      </View> : write.pending ? (
        <Pressable testID={id + '-refresh'} onPress={() => void write.change(view, hot)} accessibilityRole="button"
          style={{ minHeight: 44, justifyContent: 'center' }}>
          <Text accessibilityLiveRegion="polite" style={{ color: colors.accent, fontSize: 13 }}>{t('chat.persist.unconfirmed')}</Text>
        </Pressable>
      ) : note ? <Text accessibilityLiveRegion="polite" style={{ color: colors.failed, fontSize: 13 }}>{note}</Text> : null}
    </View>
  </>;
}
