// A split panel, distinct from the single-pane back chevron. The touch target
// occupies its own slot so a tap on the adjacent portrait never folds the list.
import { Platform, Pressable } from 'react-native';
import * as Haptics from 'expo-haptics';
import Svg, { Line, Rect } from 'react-native-svg';
import { PHONE_HEADER_TOUCH_MIN } from './chat-header-layout';
import { colors, radius } from './theme';
import { useTranslation } from './i18n-react';
import './i18n-chat';

export default function ListPaneToggleButton({
  collapsed,
  onPress,
  testID = 'toggle-list-pane',
}: {
  collapsed: boolean;
  onPress: () => void;
  testID?: string;
}) {
  const { t } = useTranslation();
  const stroke = collapsed ? colors.accent : colors.textSecondary;
  const label = t(collapsed ? 'chat.list.show' : 'chat.list.hide');
  return (
    <Pressable
      testID={testID}
      accessibilityRole="button"
      accessibilityLabel={label}
      aria-expanded={!collapsed}
      accessibilityState={{ expanded: !collapsed }}
      onPress={() => {
        if (Platform.OS === 'android' || Platform.OS === 'ios') void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(() => {});
        onPress();
      }}
      {...(Platform.OS === 'web' ? { title: label, dataSet: { collapsed: collapsed ? '1' : '0' } } : {})}
      style={({ pressed, hovered, focused }: any) => [
        s.btn,
        { backgroundColor: pressed ? colors.rowActive : hovered ? colors.rowHover : 'transparent' },
        focused && { borderColor: colors.accent, borderWidth: 1.5 },
      ]}
    >
      <Svg width={23} height={23} viewBox="0 0 24 24" fill="none">
        <Rect x={2} y={3.5} width={20} height={17} rx={3.5} stroke={stroke} strokeWidth={1.6} />
        <Line x1={9} y1={4} x2={9} y2={20} stroke={stroke} strokeWidth={1.5} />
        {!collapsed ? <Rect x={4.5} y={6} width={2} height={12} rx={1} fill={stroke} fillOpacity={0.55} /> : null}
      </Svg>
    </Pressable>
  );
}

const s = {
  btn: {
    width: PHONE_HEADER_TOUCH_MIN,
    height: PHONE_HEADER_TOUCH_MIN,
    borderRadius: radius.item,
    alignItems: 'center',
    justifyContent: 'center',
    flexShrink: 0,
  },
} as const;
