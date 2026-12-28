// #4685 —— 回合在飞时的「插话」次级动作：把这条内容**注入当前正在跑的那一轮**（原生 steer），
// 不停上一轮，也不新开一轮。
//
// 与 ComposerStopButton / 「打断并发送」的区别：
//   · 停止按钮      → 停下，什么也不发
//   · 打断并发送    → 停下，再以新指令开新一轮
//   · 插话（这里）  → 不停，把内容并入当前轮
// 三者互不兜底：插话失败不会自动改成打断，也不会自动降级成普通发送（那会让用户以为插进去了）。
import { useChatTheme } from './chat-theme';
import { Pressable } from 'react-native';
import { Text } from './ui-text';

import { Ionicons } from './icons';
import { t } from './i18n';
import { spacing } from './theme';
import { ds } from './ui-scale';

export default function ComposerInjectButton(props: {
  enabled: boolean;
  desktop?: boolean;
  compact?: boolean;
  onPress: () => void;
}) {
  const { colors } = useChatTheme();
  const { enabled, desktop = false, onPress } = props;
  if (!enabled) return null;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={t('chat.inject.action')}
      accessibilityHint={t('chat.inject.actionHint')}
      testID="composer-inject"
      onPress={onPress}
      hitSlop={desktop ? { top: 6, bottom: 6 } : undefined}
      style={({ pressed }) => [
        { flexDirection: 'row', alignItems: 'center', justifyContent: 'center' },
        desktop ? { gap: ds(3), paddingHorizontal: ds(2) }
          : { gap: spacing.xs, paddingHorizontal: spacing.xs, minHeight: 44, minWidth: 44 },
        pressed && { opacity: 0.7 },
      ]}
    >
      {!props.compact && <Ionicons name="git-merge-outline" size={desktop ? 12 : 14} color={desktop ? colors.textMuted : colors.textSecondary} />}
      <Text style={{ fontSize: desktop ? 11 : 13, color: desktop ? colors.textMuted : colors.textSecondary }} numberOfLines={1}>{t('chat.inject.action')}</Text>
    </Pressable>
  );
}
