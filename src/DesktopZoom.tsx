import { useEffect, useState, useSyncExternalStore } from 'react';
import { Platform, Pressable, View } from 'react-native';
import { desktopZoom, ZOOM_MIN, ZOOM_MAX, type ZoomAction } from './desktop-zoom';
import { useTranslation } from './i18n-react';
import './i18n-settings';
import { Ionicons } from './icons';
import { SettingsCardContent, SettingsGroup } from './settings-kit';
import { colors, onThemeChange, radius, spacing, themeVisualKey, type as size } from './theme';
import { Text } from './ui-text';
import { tauriShellPlatform } from './window-shell';

const useZoom = () => useSyncExternalStore(desktopZoom.subscribe, desktopZoom.snapshot, desktopZoom.snapshot);

export function DesktopZoomSettings() {
  const { t } = useTranslation();
  const { percent, error } = useZoom();
  const platform = tauriShellPlatform(Platform.OS);
  if (!platform) return null;
  const shortcut = platform === 'mac' ? '⌘' : 'Ctrl';
  const button = (action: ZoomAction, icon: 'add' | 'remove' | 'refresh', disabled: boolean) =>
    <Pressable testID={`zoom-${action}`} accessibilityRole="button" accessibilityLabel={t(`zoom.${action}`)}
      accessibilityState={{ disabled }} disabled={disabled} onPress={() => void desktopZoom.change(action)}
      style={({ pressed }) => ({
        minWidth: 44, minHeight: 44, flexDirection: 'row', alignItems: 'center', justifyContent: 'center',
        gap: 4, paddingHorizontal: 6, borderRadius: radius.control, opacity: disabled ? 0.4 : pressed ? 0.65 : 1,
        backgroundColor: action === 'reset' ? 'transparent' : colors.subtleFill,
      })}>
      <Ionicons name={icon} size={action === 'reset' ? 16 : 20} color={colors.text} />
      {action === 'reset' && <Text style={{ color: colors.text, fontSize: size.small }}>{t('zoom.reset')}</Text>}
    </Pressable>;
  return <SettingsGroup testID="settings-zoom">
    <SettingsCardContent>
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: spacing.sm }}>
        <View style={{ flexGrow: 1, flexShrink: 1, flexBasis: 180, gap: 4 }}>
          <Text style={{ color: colors.text, fontSize: size.body, fontWeight: '600' }}>{t('zoom.label')}</Text>
          <Text style={{ color: colors.textSecondary, fontSize: size.small }}>{t('zoom.keys', { mod: shortcut })}</Text>
        </View>
        <View style={{ flexDirection: 'row', alignItems: 'center', flexWrap: 'wrap', gap: 4 }}>
          <View style={{ flexDirection: 'row', alignItems: 'center' }}>
            {button('out', 'remove', percent <= ZOOM_MIN)}
            <Text testID="zoom-value" accessibilityLiveRegion="polite"
              style={{ minWidth: 64, textAlign: 'center', color: colors.text, fontWeight: '600', fontSize: size.body, fontVariant: ['tabular-nums'] }}>{percent}%</Text>
            {button('in', 'add', percent >= ZOOM_MAX)}
          </View>
          {button('reset', 'refresh', percent === 100 && !error)}
        </View>
      </View>
      {error && <Text accessibilityRole="alert" style={{ color: colors.failed, fontSize: size.small }}>{t(`zoom.${error}`)}</Text>}
    </SettingsCardContent>
  </SettingsGroup>;
}

export function DesktopZoomNotice() {
  const { t } = useTranslation();
  useSyncExternalStore(onThemeChange, themeVisualKey);
  const { percent, notice, error } = useZoom();
  const [seen, setSeen] = useState(notice);
  useEffect(() => {
    if (notice === seen) return;
    const timeout = setTimeout(() => setSeen(notice), error ? 3600 : 1400);
    return () => clearTimeout(timeout);
  }, [notice, seen, error]);
  if (notice === seen) return null;
  return <View pointerEvents="none" style={{ position: 'absolute', top: 54, alignSelf: 'center', zIndex: 101, maxWidth: '92%',
    backgroundColor: colors.card, borderRadius: radius.control, borderWidth: 1, borderColor: colors.border,
    paddingHorizontal: spacing.lg, paddingVertical: spacing.sm }}>
    <Text accessibilityLiveRegion="polite" style={{ fontSize: size.body, fontWeight: '600', color: colors.text }}>
      {error ? t(`zoom.${error}`) : `${t('zoom.label')}  ${percent}%`}
    </Text>
  </View>;
}
