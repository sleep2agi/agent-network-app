import { useState } from 'react';
import { Pressable, View } from 'react-native';
import { Ionicons } from './icons';
import { Text } from './ui-text';
import { t } from './i18n';
import './i18n-chat';
import { useTranslation } from './i18n-react';
import { colors } from './theme';
import type { CodexWaitNotice } from './chat-codex-timeout';

export default function ChatCodexWaitNotice({ notice, original }: { notice: CodexWaitNotice; original: string }) {
  useTranslation();
  const [expanded, setExpanded] = useState(false);
  const idle = notice.kind === 'idle';
  const title = idle ? t('chat.codexIdle.title') : t('chat.codexIdle.unsent');
  const reason = idle
    ? t('chat.codexIdle.note', {
        time: notice.seconds % 60 === 0
          ? t('chat.codexIdle.minutes', { n: notice.seconds / 60 })
          : t('chat.codexIdle.seconds', { n: notice.seconds }),
      })
    : t('chat.codexIdle.unsentNote');
  return (
    <View testID="chat-codex-wait-notice" style={{ gap: 6 }}>
      <Pressable
        testID="chat-codex-wait-toggle"
        accessibilityRole="button"
        accessibilityState={{ expanded }}
        accessibilityLabel={`${title} · ${expanded ? t('chat.codexIdle.collapse') : t('chat.codexIdle.expand')}`}
        onPress={() => setExpanded(open => !open)}
        style={({ pressed }) => ({ flexDirection: 'row', alignItems: 'center', gap: 6, minHeight: 44, marginVertical: -6, opacity: pressed ? 0.7 : 1 })}
      >
        <Ionicons name={idle ? 'time-outline' : 'alert-circle-outline'} size={18} color={colors.accent} />
        <Text style={{ flex: 1, color: colors.text, fontSize: 16, fontWeight: '600' }}>{title}</Text>
        <Text style={{ color: colors.textSecondary, fontSize: 13 }}>{expanded ? t('chat.codexIdle.less') : t('chat.codexIdle.more')}</Text>
        <Ionicons name={expanded ? 'chevron-up' : 'chevron-down'} size={14} color={colors.textSecondary} />
      </Pressable>
      <Text style={{ color: colors.textSecondary, fontSize: 14, lineHeight: 21 }}>{reason}</Text>
      {expanded ? (
        <Text selectable testID="chat-codex-wait-details" style={{ color: colors.textSecondary, fontSize: 13, lineHeight: 20, borderTopColor: colors.border, borderTopWidth: 1, paddingTop: 8 }}>{original}</Text>
      ) : null}
    </View>
  );
}
