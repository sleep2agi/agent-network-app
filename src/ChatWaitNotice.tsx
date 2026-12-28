import { useChatTheme } from './chat-theme';
import { useState } from 'react';
import { Pressable, View } from 'react-native';
import { Ionicons } from './icons';
import { Text } from './ui-text';
import { t } from './i18n';
import './i18n-chat';
import { useTranslation } from './i18n-react';
import { colors } from './theme';
import type { CodexWaitNotice } from './chat-codex-timeout';
import type { OpenCodeWaitNotice } from './chat-opencode-timeout';

type WaitNotice = CodexWaitNotice | OpenCodeWaitNotice;

function duration(ms: number) {
  if (ms % 60_000 === 0) return t('chat.codexIdle.minutes', { n: ms / 60_000 });
  if (ms % 1000 === 0) return t('chat.codexIdle.seconds', { n: ms / 1000 });
  return t('chat.openCodeWait.ms', { n: ms });
}

function describeWait(notice: WaitNotice) {
  switch (notice.kind) {
    case 'codexQueue': return [t('chat.peer.queueExpired'), t('chat.codexQueue.note', { time: duration(notice.seconds * 1000) })];
    case 'idle': return [t('chat.codexIdle.title'), t('chat.codexIdle.note', { time: duration(notice.seconds * 1000) })];
    case 'notSubmitted': return [t('chat.codexIdle.unsent'), t('chat.codexIdle.unsentNote')];
    case 'openCodeQueue': return [t('chat.openCodeWait.queue'), t('chat.openCodeWait.queueNote', { time: duration(notice.milliseconds) })];
    case 'openCodeReply': return [t('chat.openCodeWait.reply'), t('chat.openCodeWait.replyNote', { time: duration(notice.milliseconds) })];
    case 'openCodeExited': return [t('chat.openCodeWait.exited'), t('chat.openCodeWait.exitedNote')];
  }
}

export default function ChatWaitNotice({ notice, original }: { notice: WaitNotice; original: string }) {
  const { colors } = useChatTheme();
  useTranslation();
  const [expanded, setExpanded] = useState(false);
  const waiting = notice.kind === 'codexQueue' || notice.kind === 'idle' || notice.kind === 'openCodeReply';
  const prefix = notice.kind.startsWith('openCode') ? 'chat-opencode-wait' : 'chat-codex-wait';
  const [title, reason] = describeWait(notice);
  return (
    <View testID={`${prefix}-notice`} style={{ gap: 6 }}>
      <Pressable
        testID={`${prefix}-toggle`}
        accessibilityRole="button"
        accessibilityState={{ expanded }}
        accessibilityLabel={`${title} · ${expanded ? t('chat.codexIdle.collapse') : t('chat.codexIdle.expand')}`}
        onPress={() => setExpanded(open => !open)}
        style={({ pressed }) => ({ flexDirection: 'row', alignItems: 'center', gap: 6, minHeight: 44, marginVertical: -6, opacity: pressed ? 0.7 : 1 })}
      >
        <Ionicons name={waiting ? 'time-outline' : 'alert-circle-outline'} size={18} color={colors.accent} />
        <Text style={{ flex: 1, color: colors.text, fontSize: 16, fontWeight: '600' }}>{title}</Text>
        <Text style={{ color: colors.textSecondary, fontSize: 13 }}>{expanded ? t('chat.codexIdle.less') : t('chat.codexIdle.more')}</Text>
        <Ionicons name={expanded ? 'chevron-up' : 'chevron-down'} size={14} color={colors.textSecondary} />
      </Pressable>
      <Text style={{ color: colors.textSecondary, fontSize: 14, lineHeight: 21 }}>{reason}</Text>
      {expanded ? (
        <Text selectable testID={`${prefix}-details`} style={{ color: colors.textSecondary, fontSize: 13, lineHeight: 20, borderTopColor: colors.border, borderTopWidth: 1, paddingTop: 8 }}>{original}</Text>
      ) : null}
    </View>
  );
}
