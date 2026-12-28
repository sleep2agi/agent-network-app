import { useChatTheme } from './chat-theme';
import { useRef, useState } from 'react';
import { Pressable, View } from 'react-native';
import { fetchTaskInspection, type HubConfig } from './api';
import { taskExecutionState, type TaskExecutionState } from './task-execution';
import { Ionicons } from './icons';
import { Text } from './ui-text';
import { t } from './i18n';
import { useTranslation } from './i18n-react';
import './i18n-chat';
import './i18n-tasks';
import { radius } from './theme';

type Snapshot = { state: TaskExecutionState; at: string; disconnected: boolean };

// Only the latest waiting message has this action. No request on mount or poll.
// A change of account, task or stage remounts the component, discarding old reads.
export default function ChatReceiptCheck({ cfg, taskId }: { cfg: HubConfig; taskId: string }) {
  const { colors } = useChatTheme();
  useTranslation();
  const pending = useRef(false);
  const [status, setStatus] = useState<Snapshot | 'loading' | 'error' | null>(null);
  const check = async () => {
    if (pending.current) return;
    pending.current = true;
    setStatus('loading');
    try {
      const { task, diagnostic } = await fetchTaskInspection(cfg, taskId);
      if (!task || task.task_id !== taskId) { setStatus('error'); return; }
      const state = taskExecutionState(task, diagnostic);
      const now = new Date();
      const at = [now.getHours(), now.getMinutes()].map(n => String(n).padStart(2, '0')).join(':');
      const disconnected = state === 'disconnected' || (
        (state === 'submitted' || state === 'consumed') && diagnostic?.evidence.task_status === task.status
        && diagnostic?.evidence.live_sse_connections === 0
      );
      setStatus({ state, at, disconnected });
    } catch {
      setStatus('error');
    } finally {
      pending.current = false;
    }
  };
  const snapshot = typeof status === 'object' ? status : null;
  const state = snapshot?.state;
  const label = state === 'disconnected' ? t('chat.receipt.disconnected')
    : state === 'received' ? t('chat.receipt.got')
    : state ? t(`execution.${state}`) : '';
  const hint = snapshot?.disconnected ? t('chat.receipt.disconnectedHint')
    : state === 'offline' || state === 'missing' ? t('execution.connectionHint') : null;
  const busy = status === 'loading';
  return (
    <View style={{ alignItems: 'flex-end', marginTop: 2, maxWidth: '100%' }}>
      {snapshot || status === 'error' ? (
        <View testID="chat-receipt-result" accessibilityLiveRegion="polite"
          style={{ backgroundColor: colors.card, maxWidth: 300, width: '100%', padding: 10, gap: 4, borderRadius: radius.control }}>
          <Text style={{ fontSize: 13, fontWeight: '600', color: colors.text }}>
            {snapshot ? `${snapshot.at} · ${label}` : t('chat.receipt.failed')}
          </Text>
          {hint ? <Text style={{ color: colors.textSecondary, lineHeight: 18, fontSize: 12 }}>{hint}</Text> : null}
        </View>
      ) : null}
      <Pressable testID="chat-receipt-inspect" accessibilityRole="button" onPress={check} disabled={busy}
        accessibilityState={{ disabled: busy, busy }} hitSlop={5}
        style={{ flexDirection: 'row', alignItems: 'center', gap: 4, minHeight: 30, paddingHorizontal: 2 }}>
        <Ionicons name={status ? 'refresh-outline' : 'pulse-outline'} size={14} color={colors.accent} />
        <Text style={{ color: colors.accent, fontSize: 12, fontWeight: '500' }}>
          {busy ? t('chat.receipt.loading') : status ? t('chat.receipt.refresh') : t('chat.receipt.check')}
        </Text>
      </Pressable>
    </View>
  );
}
