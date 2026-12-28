import { useChatTheme } from './chat-theme';
import { View } from 'react-native';
import { Text } from './ui-text';
import { t } from './i18n';
import './i18n-tasks';
import './i18n-chat';
import { useTranslation } from './i18n-react';
import type { HubTask } from './api';
import { taskExecutionState, type TaskDiagnostic } from './task-execution';
import { resolveChatWaitingState } from './chat-waiting-stage';
import { stripInternalProcessJargon } from './chat-process';
import { spacing } from './theme';
import { parseHubTime } from './time';
import { Ionicons } from './icons';

/** Pure receipt view: chat/list reuse their existing poll, only detail reads diagnostic. */
export default function TaskExecutionNotice({
  task,
  diagnostic,
  detail = false,
  chatMode = false,
  runtime,
  sessionStatus,
  isLatestWaiting = false,
  hasEarlierActiveTask = false,
  nowMs,
}: {
  task: HubTask;
  diagnostic?: TaskDiagnostic | null;
  detail?: boolean;
  chatMode?: boolean;
  runtime?: string | null;
  sessionStatus?: string | null;
  isLatestWaiting?: boolean;
  hasEarlierActiveTask?: boolean;
  nowMs?: number;
}) {
  const { colors } = useChatTheme();
  useTranslation();

  if (chatMode) {
    const waiting = resolveChatWaitingState({ task, runtime, sessionStatus, isLatestWaiting, hasEarlierActiveTask, nowMs });
    if (!waiting) return null;
    if (waiting.stage === 'awaiting' || waiting.stage === 'submitted') {
      const submitted = waiting.stage === 'submitted';
      const stamp = submitted ? parseHubTime(task.runtime_submitted_at ?? undefined) : null;
      const clock = stamp && [stamp.getHours(), stamp.getMinutes()].map(v => String(v).padStart(2, '0')).join(':');
      const label = submitted ? t('chat.waiting.openCodeSubmitted') : t('chat.waiting.openCodeAwaiting');
      return (
        <View testID={`chat-waiting-stage-${waiting.stage}`} style={{ marginTop: 5, alignItems: 'flex-end', gap: 3 }}>
          <View style={{ flexDirection: 'row', gap: 4, alignItems: 'center' }}>
            <Ionicons name="time-outline" size={14} color={colors.accent} />
            <Text style={{ color: colors.textSecondary, fontSize: 12, textAlign: 'right', flexShrink: 1 }}>
              {clock ? `${clock} · ${label}` : label}
            </Text>
          </View>
          {isLatestWaiting ? (
            <Text style={{ color: colors.textMuted, fontSize: 12, textAlign: 'right' }}>
              {t('chat.waiting.openCodeConfirm')}
            </Text>
          ) : null}
        </View>
      );
    }
    const label = waiting.stage === 'delivered'
      ? (waiting.runtimeName === 'OpenCode' ? t('chat.receipt.got') : t('chat.waiting.delivered'))
      : waiting.stage === 'queued'
        ? (waiting.runtimeName === 'OpenCode' ? t('chat.waiting.openCodeQueued') : t('chat.waiting.queued'))
        : waiting.stage === 'starting'
          ? (waiting.runtimeName ? t('chat.waiting.starting', { runtime: waiting.runtimeName }) : t('chat.waiting.startingGeneric'))
          : waiting.stage === 'thinking'
            ? (waiting.detail ? stripInternalProcessJargon(waiting.detail, t('chat.waiting.thinking')) : t('chat.waiting.thinking'))
            : waiting.stage === 'failed'
              ? t('execution.failed')
              : t('execution.ended');
    return (
      <View
        testID={`chat-waiting-stage-${waiting.stage}`}
        style={{ alignItems: 'flex-end', marginTop: 3, gap: 2 }}
      >
        <Text
          numberOfLines={2}
          style={{
            color: waiting.stage === 'failed' ? colors.failed : colors.textSecondary,
            fontSize: 11,
            textAlign: 'right',
          }}
        >
          {label}
        </Text>
        {waiting.showSlowHint ? (
          <Text
            testID="chat-waiting-slow-hint"
            style={{
              color: colors.textMuted,
              fontSize: 11,
              textAlign: 'right',
            }}
          >
            {t('chat.waiting.slowHint')}
          </Text>
        ) : null}
      </View>
    );
  }

  const state = taskExecutionState(task, diagnostic);
  const hint = state === 'received' || state === 'submitted' ? 'waitHint'
    : state === 'evidenceAbsent' || state === 'unconfirmed' ? 'evidenceHint'
    : ['missing', 'offline', 'disconnected'].includes(state) ? 'connectionHint' : null;
  return <View testID={`task-execution-${state}`} style={{ gap: spacing.xs }}>
    <Text style={{ color: state === 'failed' ? colors.failed : colors.textSecondary, fontSize: detail ? 14 : 11 }}>
      {t(`execution.${state}`)}
    </Text>
    {detail && hint ? <Text style={{ color: colors.textSecondary, fontSize: 13 }}>{t(`execution.${hint}`)}</Text> : null}
  </View>;
}
