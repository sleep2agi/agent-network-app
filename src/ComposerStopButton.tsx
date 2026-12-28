// #4591 / #6049 —— 聊天页「停止当前回合」极简胶囊按钮（苹果 / 微信克制质感）。
//
// 只负责画精致轻盈的语义胶囊：什么时候能点由 ChatScreen 用 interruptable(sessionStatus) 决定，
// 详细超时/失败解释走输入框上方的 composerNotice 轻提示，不再把一长串灰字焊在工具栏里。
import { useChatTheme } from './chat-theme';
import { ActivityIndicator, Pressable, StyleSheet } from 'react-native';
import { Text } from './ui-text';

import { Ionicons } from './icons';
import { t } from './i18n';
import { radius, spacing, weight } from './theme';
import { ds } from './ui-scale';
import { classifyInterruptFailure, stopButtonPresentation, type InterruptState } from './turn-interrupt';

export default function ComposerStopButton(props: {
  state: InterruptState;
  enabled: boolean;
  desktop?: boolean;
  onPress: () => void;
}) {
  const { colors, mode: chatMode } = useChatTheme();
  const { state, enabled, desktop, onPress } = props;
  const busy = state.phase === 'sending' || state.phase === 'waiting';
  const view = stopButtonPresentation(state.phase);
  const label = t(view.labelKey);
  const a11yLabel = state.phase === 'unconfirmed'
    ? t('chat.interrupt.unconfirmed')
    : state.phase === 'failed'
      ? t(classifyInterruptFailure(state.detail))
      : state.phase === 'unsupported'
        ? t('chat.interrupt.unsupported')
        : label;
  const actionable = enabled && !busy && state.phase !== 'interrupted';
  const isDark = chatMode === 'dark';
  // Soft restrained coral-red / mint-teal palette aligned with AgyQuotaCard & TokenUsageCard.
  const accent = view.tone === 'success'
    ? (isDark ? '#5BBF98' : '#3E9E7A')
    : view.tone === 'muted'
      ? colors.textMuted
      : (isDark ? '#E36B6B' : '#D94B4B');
  const pillBg = view.tone === 'muted'
    ? colors.subtleFill
    : view.tone === 'success'
      ? (isDark ? 'rgba(91,191,152,0.14)' : 'rgba(62,158,122,0.09)')
      : (isDark ? 'rgba(227,107,107,0.14)' : 'rgba(217,75,75,0.08)');
  const pillBorder = view.tone === 'muted'
    ? colors.border
    : view.tone === 'success'
      ? (isDark ? 'rgba(91,191,152,0.30)' : 'rgba(62,158,122,0.24)')
      : (isDark ? 'rgba(227,107,107,0.32)' : 'rgba(217,75,75,0.22)');
  const iconSize = desktop ? 10 : 17;

  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={a11yLabel}
      accessibilityHint={enabled ? t('chat.interrupt.a11y') : t('chat.interrupt.idleHint')}
      testID="composer-stop-entry"
      onPress={onPress}
      disabled={!actionable}
      hitSlop={desktop ? { top: 6, bottom: 6 } : undefined}
      style={({ pressed }) => [
        {
          flexDirection: 'row',
          alignItems: 'center',
          justifyContent: 'center',
          gap: ds(4),
          flexShrink: 0,
        },
        desktop ? {
          height: ds(28),
          paddingHorizontal: spacing.sm + 4,
          borderRadius: radius.pill,
          borderWidth: StyleSheet.hairlineWidth,
          backgroundColor: pillBg,
          borderColor: pillBorder,
        } : { minHeight: 44, minWidth: 44, paddingHorizontal: spacing.xs },
        !actionable && !busy && view.tone !== 'success' && { opacity: 0.48 },
        pressed && actionable && { opacity: 0.72 },
      ]}
    >
      {view.kind === 'spinner' ? (
        <ActivityIndicator size="small" color={accent} style={{ transform: [{ scale: 0.68 }] }} />
      ) : view.kind === 'check' ? (
        <Ionicons name="checkmark" size={desktop ? 12 : 16} color={accent} />
      ) : view.kind === 'retry' ? (
        <Ionicons name="refresh" size={desktop ? 11 : 16} color={accent} />
      ) : (
        <Ionicons name={desktop ? 'stop' : 'stop-circle-outline'} size={iconSize} color={accent} />
      )}
      <Text
        style={{ fontSize: desktop ? 12 : 13, lineHeight: desktop ? 15 : 18, fontWeight: weight.strong, color: accent }}
        numberOfLines={1}
        testID="composer-stop-label"
      >
        {label}
      </Text>
    </Pressable>
  );
}
