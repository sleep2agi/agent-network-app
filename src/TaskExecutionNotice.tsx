import { Pressable, View } from 'react-native';
import { Text } from './ui-text';
import { t } from './i18n';
import './i18n-tasks';
import './i18n-chat';
import { useTranslation } from './i18n-react';
import type { HubTask } from './api';
import { taskExecutionState, type TaskDiagnostic } from './task-execution';
import { resolveChatWaitingState } from './chat-waiting-stage';
import type { QueueFrontViewState } from './task-queue-front';
import { stripInternalProcessJargon } from './chat-process';
import { colors, spacing, weight } from './theme';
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
  queueFrontState,
  queueFrontBusy = false,
  onBumpToFront,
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
  queueFrontState?: QueueFrontViewState;
  queueFrontBusy?: boolean;
  onBumpToFront?: () => void;
}) {
  useTranslation();

  if (chatMode) {
    const waiting = resolveChatWaitingState({ task, runtime, sessionStatus, isLatestWaiting, hasEarlierActiveTask, nowMs });
    if (!waiting) return null;
    const preStart = waiting.stage === 'delivered' || waiting.stage === 'queued' || waiting.stage === 'awaiting';
    if (preStart && queueFrontState?.mode === 'front') {
      return (
        <View testID="chat-waiting-stage-queued" style={{ alignItems: 'flex-end', marginTop: 3 }}>
          <Text
            testID="chat-queue-front-status"
            numberOfLines={2}
            style={{ color: colors.textSecondary, fontSize: 11, textAlign: 'right' }}
          >
            {t('chat.queueFront.movedToFront')}
          </Text>
        </View>
      );
    }
    if (preStart && queueFrontState?.mode === 'bumpable' && onBumpToFront) {
      return (
        <View
          testID="chat-waiting-stage-queued"
          style={{ flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'flex-end', alignItems: 'center', marginTop: 3 }}
        >
          <Text style={{ color: colors.textSecondary, fontSize: 11, textAlign: 'right' }}>
            {`${t('chat.queueFront.busyPrefix')} · `}
          </Text>
          <Pressable
            testID={`chat-queue-front-btn-${task.task_id ?? 'row'}`}
            accessibilityRole="button"
            accessibilityLabel={t('chat.queueFront.actionA11y')}
            disabled={queueFrontBusy}
            onPress={onBumpToFront}
            hitSlop={{ top: 6, bottom: 6, left: 4, right: 4 }}
            style={({ pressed }) => [
              queueFrontBusy && { opacity: 0.55 },
              pressed && !queueFrontBusy && { opacity: 0.65 },
            ]}
          >
            <Text style={{ color: colors.accent, fontSize: 11, fontWeight: weight.strong }}>
              {t(queueFrontBusy ? 'chat.queueFront.bumping' : 'chat.queueFront.action')}
            </Text>
          </Pressable>
        </View>
      );
    }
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
