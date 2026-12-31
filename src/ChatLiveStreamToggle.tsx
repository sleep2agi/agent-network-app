import { useEffect, useState } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';
import { Text } from './ui-text';
import { Ionicons } from './icons';
import { colors, onThemeChange, radius, spacing, weight } from './theme';
import { useTranslation } from './i18n-react';
import './i18n-chat';
import { ds } from './ui-scale';

export function ChatLiveStreamToggle({
  enabled,
  onToggle,
  compact = false,
  iconOnly = false,
}: {
  enabled: boolean;
  onToggle: () => void;
  compact?: boolean;
  iconOnly?: boolean;
}) {
  const { t } = useTranslation();
  const [, setThemeTick] = useState(0);
  useEffect(() => onThemeChange(() => setThemeTick(v => v + 1)), []);

  const color = enabled ? colors.accent : colors.textSecondary;
  const icon = <Ionicons name={enabled ? 'flash' : 'flash-outline'} size={16} color={color} />;
  return (
    <Pressable
      testID="chat-live-stream-toggle"
      accessibilityRole="switch"
      accessibilityState={{ checked: enabled }}
      aria-checked={enabled}
      accessibilityLabel={t(enabled ? 'chat.live.a11yOn' : 'chat.live.a11yOff')}
      onPress={onToggle}
      hitSlop={iconOnly ? 0 : 6}
      style={({ pressed, hovered, focused }: any) => [
        iconOnly ? styles.iconBtn : styles.toggle,
        !iconOnly && compact && styles.toggleCompact,
        {
          backgroundColor: enabled ? colors.tonalBg : (hovered ? colors.subtleFill : 'transparent'),
          borderColor: focused ? colors.accent : 'transparent',
        },
        pressed && { opacity: 0.72 },
      ]}
    >
      {iconOnly ? <View>{icon}</View> : icon}
      {!iconOnly && (
        <Text dense numberOfLines={1} style={{
          color, fontSize: 13, lineHeight: 18, fontWeight: enabled ? weight.strong : weight.medium,
        }}>
          {t('chat.live.label')}
        </Text>
      )}
    </Pressable>
  );
}

const makeStyles = () => StyleSheet.create({
  toggle: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    paddingHorizontal: spacing.sm,
    minHeight: Math.max(28, ds(30)),
    borderRadius: radius.item,
    borderWidth: 1.5,
    flexShrink: 0,
  },
  toggleCompact: { paddingHorizontal: 7, paddingVertical: 3 },
  iconBtn: {
    width: Math.max(44, ds(44)),
    height: Math.max(44, ds(44)),
    borderRadius: radius.item,
    borderWidth: 1.5,
    alignItems: 'center',
    justifyContent: 'center',
    flexShrink: 0,
  },
});

let styles = makeStyles();
onThemeChange(() => { styles = makeStyles(); });
