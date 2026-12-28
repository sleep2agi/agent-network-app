import { useChatTheme } from './chat-theme';
import { useEffect, useState } from 'react';
import { Pressable, View } from 'react-native';
import type { MyMessage, MyTaskScope } from './chat-my-tasks';
import type { ObservedExecution } from './execution-counts';
import { idleReturns, type IdleNode, type ReturnPage } from './idle-queue-return';
import { useTranslation } from './i18n-react';
import { Ionicons } from './icons';
import { spacing, type as size, weight } from './theme';
import { Text } from './ui-text';
import './i18n-chat';

// Session only. Opening or dismissing the hint must survive a trip to another
// conversation, but never hide the actual receipt or another sender's task.
const dismissed = new Set<string>();

export function ChatQueueReturn(props: MyTaskScope & {
  conversation: string; messages: readonly MyMessage[]; node: IdleNode; page: ReturnPage;
  counts: ObservedExecution | null; onLocate: (id: string) => void;
}) {
  const { colors } = useChatTheme();
  const { t } = useTranslation();
  const [, redraw] = useState(0);
  const key = (id: string) => JSON.stringify([props.conversation, props.currentUsername, id]);
  const targets = idleReturns(props.messages, props, props.node, props.page, props.counts, Date.now())
    .filter(item => !dismissed.has(key(item.receipt)));
  const next = targets[0];
  const until = targets.reduce((min, item) => Math.min(item.until, min), Infinity);
  useEffect(() => {
    if (!Number.isFinite(until)) return;
    const timer = setTimeout(() => redraw(n => n + 1), Math.max(1, until - Date.now()));
    return () => clearTimeout(timer);
  }, [until]);
  if (!next) return null;
  const dismiss = () => {
    for (const target of targets) {
      if (dismissed.size >= 256) dismissed.delete(dismissed.values().next().value!);
      dismissed.add(key(target.receipt));
    }
    redraw(n => n + 1);
  };
  return (
    <View testID="idle-queue-return" style={{ flexDirection: 'row', alignItems: 'center',
      paddingLeft: spacing.md, backgroundColor: colors.tonalBg }}>
      <Pressable testID="idle-queue-locate" accessibilityRole="button" onPress={() => {
        if (Date.now() < next.until) props.onLocate(next.taskId);
        dismiss();
      }} style={({ pressed }) => ({ flex: 1, minHeight: 44, flexDirection: 'row', alignItems: 'center',
        gap: spacing.sm, paddingVertical: spacing.xs, opacity: pressed ? 0.65 : 1 })}>
        <Ionicons name="time-outline" color={colors.accent} size={17} />
        <Text style={{ flex: 1, color: colors.text, fontSize: size.small }} numberOfLines={2}>
          {t(targets.length > 1 ? 'chat.queue.idleMany' : 'chat.queue.idleOne', { n: targets.length })}
        </Text>
        <Text style={{ color: colors.accent, fontWeight: weight.strong, fontSize: size.small }}>
          {t(targets.length > 1 ? 'chat.queue.locateLatest' : 'chat.queue.locate')}
        </Text>
      </Pressable>
      <Pressable testID="idle-queue-dismiss" accessibilityRole="button" accessibilityLabel={t('chat.queue.dismissIdle')}
        onPress={dismiss} style={{ minWidth: 44, minHeight: 44, alignItems: 'center', justifyContent: 'center' }}>
        <Ionicons name="close" size={17} color={colors.textSecondary} />
      </Pressable>
    </View>
  );
}
