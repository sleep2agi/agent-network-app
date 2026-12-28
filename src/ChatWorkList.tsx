import { useChatTheme } from './chat-theme';
import { Pressable, View } from 'react-native';
import { chatTaskTitle, taskDisplayState, type ChatWork } from './chat-work';
import { useTranslation } from './i18n-react';
import './i18n-parallel-sessions';
import './i18n-chat-only-me';
import './i18n-chat';
import { Ionicons } from './icons';
import type { SessionCapacity } from './parallel-sessions';
import { taskUpdate } from './task-update';
import { radius, spacing, type as size, weight } from './theme';
import { Text } from './ui-text';

export function ChatWorkList({ state, work, wide, onLocate }: {
  state: SessionCapacity; work: ChatWork; wide: boolean;
  onLocate: (id: string) => void;
}) {
  const { colors } = useChatTheme();
  const { t, language } = useTranslation();
  const { items, otherRunning, otherWaiting } = work;
  const columns = wide && items.length > 1;
  const other = [
    otherRunning && t('parallel.workingCount', { n: otherRunning }),
    otherWaiting && t('parallel.waiting', { n: otherWaiting }),
  ].filter(Boolean).join(' · ');
  const tones = { running: colors.running, verifying: colors.broadcast, repairing: colors.blocked, queued: colors.textSecondary };
  const now = new Date();
  const small = { fontSize: size.small, lineHeight: 18, color: colors.textSecondary } as const;
  return <View>
    <View style={{ flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', columnGap: spacing.sm, paddingVertical: spacing.xs }}>
      <Text style={{ fontSize: size.body, fontWeight: weight.strong, color: colors.text }}>{t('parallel.progress')}</Text>
      <Text testID="composer-work-capacity" style={[small, { marginLeft: 'auto' }]}>
        {t(state.slots.length > state.max_slots ? 'parallel.draining' : 'parallel.capacity',
          { max: state.max_slots, count: state.slots.length })}
      </Text>
    </View>
    <View style={{ flexDirection: 'row', flexWrap: 'wrap' }}>
      {items.map(({ row, phase, primaryWait }, index) => {
        const title = chatTaskTitle(row) || t('chat.myTasks.untitled');
        const expired = phase === 'queued' && taskDisplayState({ state: 'queued', row }, now) === 'stale';
        const status = t(phase !== 'queued' ? 'parallel.' + phase : expired ? 'chat.myTasks.stale'
          : primaryWait ? 'chat.queue.primary' : 'chat.myTasks.queued');
        const detail = phase === 'queued' || (phase === 'running' && row.stage && row.stage !== 'starting')
          ? taskUpdate({ row, state: phase === 'queued' ? 'queued' : 'running' }, now, language).now : '';
        const steps = phase !== 'queued' && row.stepCount && row.stepCount > 0
          ? t('parallel.steps', { n: row.stepCount }) : '';
        const subtitle = [detail, steps].filter(Boolean).join(' · ');
        return <Pressable key={row.taskId} testID={'composer-work-' + row.taskId} accessibilityRole="button"
          accessibilityLabel={[title, status, subtitle].filter(Boolean).join(' · ')} accessibilityHint={t('parallel.locate')}
          onPress={() => onLocate(row.taskId)}
          style={({ pressed, hovered }: { pressed: boolean; hovered?: boolean }) => ({
            flexDirection: 'row', alignItems: 'center', minHeight: 48, gap: spacing.sm, paddingVertical: spacing.sm,
            width: columns ? '50%' : '100%', paddingLeft: columns && index % 2 ? spacing.lg : 0,
            paddingRight: columns && !(index % 2) ? spacing.lg : 0,
            borderTopWidth: 1, borderTopColor: colors.border,
            backgroundColor: pressed ? colors.rowActive : hovered ? colors.rowHover : 'transparent',
          })}>
          <View style={{ flex: 1, minWidth: 0, gap: 2 }}>
            <Text numberOfLines={2} style={{ fontSize: size.body, color: colors.text, fontWeight: weight.medium }}>{title}</Text>
            {!!subtitle && <Text numberOfLines={1} style={small}>{subtitle}</Text>}
          </View>
          <View style={{ width: 6, height: 6, borderRadius: radius.pill, backgroundColor: tones[phase] }} />
          <Text style={[small, { fontWeight: weight.medium, maxWidth: '34%' }]}>{status}</Text>
          <Ionicons name="chevron-forward" size={14} color={colors.textMuted} />
        </Pressable>;
      })}
    </View>
    {!!other && <Text testID="composer-work-other" style={[small, { paddingVertical: spacing.xs }]}>
      {t('parallel.hiddenWork', { counts: other })}
    </Text>}
  </View>;
}
