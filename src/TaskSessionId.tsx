import { useEffect, useState } from 'react';
import * as Clipboard from 'expo-clipboard';
import { Pressable, View } from 'react-native';
import { Text } from './ui-text';
import { Ionicons } from './icons';
import { WRAP_ANYWHERE } from './MarkdownMessage';
import { colors, spacing, type as typeScale } from './theme';
import { shortSessionId } from './node-task-progress';
import { useTranslation } from './i18n-react';
import './i18n-chat-only-me';

export function SessionId({ id, expanded }: { id: string; expanded: boolean }) {
  const { t } = useTranslation();
  const [feedback, setFeedback] = useState('');
  useEffect(() => {
    if (!feedback) return;
    const timer = setTimeout(() => setFeedback(''), 1800);
    return () => clearTimeout(timer);
  }, [feedback]);
  async function copy() {
    try {
      const copied = await Clipboard.setStringAsync(id);
      setFeedback(copied === false ? 'chat.myTasks.failedCopy' : 'chat.myTasks.copied');
    } catch { setFeedback('chat.myTasks.failedCopy'); }
  }
  return (
    <View style={{ paddingBottom: spacing.xs }}>
      <Pressable accessibilityLabel={t('chat.myTasks.copy')} accessibilityRole="button" hitSlop={4} onPress={() => void copy()}
        style={({ pressed }) => ({ minHeight: 38, flexDirection: 'row', alignItems: 'center',
          alignSelf: 'flex-start', maxWidth: '100%', gap: spacing.sm, opacity: pressed ? 0.65 : 1 })}>
        <Text style={{ fontSize: typeScale.small, color: colors.textMuted }}>{t('chat.myTasks.session')}</Text>
        {!expanded ? <Text numberOfLines={1} style={{ flexShrink: 1, fontSize: typeScale.small, color: colors.textSecondary, fontVariant: ['tabular-nums'] }}>{shortSessionId(id)}</Text> : null}
        {feedback ? <Text accessibilityLiveRegion="polite" style={{ color: colors.accent, fontSize: typeScale.small }}>{t(feedback)}</Text> :
          <Ionicons name="copy-outline" size={15} color={colors.accent} />}
      </Pressable>
      {expanded ? <Text selectable style={[{ fontSize: typeScale.small, lineHeight: 18, color: colors.text }, WRAP_ANYWHERE]}>{id}</Text> : null}
    </View>
  );
}
