import { useChatTheme, chatStyles } from './chat-theme';
import { Pressable, StyleSheet, View } from 'react-native';
import { Text } from './ui-text';
import { Ionicons } from './icons';
import { colors as appColors, onThemeChange, radius, weight } from './theme';
import { formatFileSize } from './attachment-file-model';
import { formatVideoDuration } from './media-picker-model';
import { useTranslation } from './i18n-react';
import type { PickedImage } from './attach';
import './i18n-chat';

export interface DraftVideoTileProps {
  item: PickedImage;
  tooBig: boolean;
  limitMb: number;
  onRemove: () => void;
  testID?: string;
}

/**
 * Pending composer preview chip for video attachments.
 * Never renders `<Image>` against `.mov` / `.mp4` URIs (which causes broken thumbnails or errors on iOS/Web);
 * displays a crisp video icon badge, filename (keeping extension visible), duration and file size,
 * and an oversize warning badge when over the upload cap.
 */
export default function DraftVideoTile({
  item,
  tooBig,
  limitMb,
  onRemove,
  testID = 'composer-draft-video',
}: DraftVideoTileProps) {
  const { mode: chatMode } = useChatTheme();
  const styles = useStyles(appStyles);
  const { t } = useTranslation();
  const isDark = chatMode === 'dark';
  const durationText = formatVideoDuration(item.durationMs);
  const sizeText = formatFileSize(item.fileSize ?? item.webFile?.size);
  const metaParts = [durationText, sizeText].filter((part): part is string => Boolean(part));
  const metaLine = metaParts.length ? metaParts.join(' · ') : t('chat.videoTag');
  const iconColor = isDark ? '#fb923c' : '#c2410c';
  const iconBg = isDark ? 'rgba(251, 146, 60, 0.14)' : 'rgba(194, 65, 12, 0.09)';
  const iconBorder = isDark ? 'rgba(251, 146, 60, 0.28)' : 'rgba(194, 65, 12, 0.2)';

  return (
    <View
      style={[styles.card, tooBig && styles.cardTooBig]}
      testID={testID}
      accessibilityLabel={`${t('chat.videoTag')} ${item.fileName}, ${metaLine}`}
    >
      <View
        style={[styles.badge, { backgroundColor: iconBg, borderColor: iconBorder }]}
        accessibilityElementsHidden
        importantForAccessibility="no-hide-descendants"
      >
        <Ionicons name="videocam" size={18} color={iconColor} />
      </View>
      <View style={styles.body}>
        <Text style={styles.name} numberOfLines={1} ellipsizeMode="middle">
          {item.fileName}
        </Text>
        <View style={styles.metaRow}>
          {tooBig ? (
            <View style={styles.tooBigPill} testID={`${testID}-oversize`}>
              <Text style={styles.tooBigText} numberOfLines={1}>
                {t('chat.tooLargeMb', { mb: limitMb })}
              </Text>
            </View>
          ) : null}
          <Text style={[styles.meta, tooBig && styles.metaTooBig]} numberOfLines={1}>
            {metaLine}
          </Text>
        </View>
      </View>
      <Pressable
        onPress={onRemove}
        hitSlop={8}
        style={styles.removeBtn}
        accessibilityRole="button"
        accessibilityLabel={t('chat.removeName', { name: item.fileName })}
      >
        <Ionicons name="close" size={11} color="#ffffff" />
      </Pressable>
    </View>
  );
}

const makeStyles = (colors = appColors) =>
  StyleSheet.create({
    card: {
      width: 156,
      height: 64,
      flexDirection: 'row',
      alignItems: 'center',
      gap: 8,
      paddingLeft: 8,
      paddingRight: 18,
      paddingVertical: 8,
      borderRadius: radius.thumb,
      backgroundColor: colors.inputBg,
      borderWidth: 1,
      borderColor: colors.border,
      overflow: 'visible',
    },
    cardTooBig: {
      borderColor: colors.failed,
      borderWidth: 1.5,
    },
    badge: {
      width: 36,
      height: 36,
      borderRadius: radius.control,
      borderWidth: 1,
      alignItems: 'center',
      justifyContent: 'center',
      flexShrink: 0,
    },
    body: {
      flex: 1,
      minWidth: 0,
      justifyContent: 'center',
      gap: 3,
    },
    name: {
      fontSize: 12,
      lineHeight: 16,
      fontWeight: weight.medium,
      color: colors.text,
    },
    metaRow: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 4,
    },
    meta: {
      flexShrink: 1,
      fontSize: 10,
      lineHeight: 14,
      color: colors.textMuted,
    },
    metaTooBig: {
      color: colors.failed,
    },
    tooBigPill: {
      backgroundColor: colors.failed,
      borderRadius: radius.mark,
      paddingHorizontal: 4,
      paddingVertical: 1,
      flexShrink: 0,
    },
    tooBigText: {
      color: '#ffffff',
      fontSize: 9,
      lineHeight: 12,
      fontWeight: weight.strong,
    },
    removeBtn: {
      position: 'absolute',
      top: -5,
      right: -5,
      width: 18,
      height: 18,
      borderRadius: radius.pill,
      backgroundColor: 'rgba(0,0,0,0.68)',
      alignItems: 'center',
      justifyContent: 'center',
    },
  });

const useStyles = chatStyles(({ colors }) => makeStyles(colors));
let appStyles = makeStyles();
onThemeChange(() => {
  appStyles = makeStyles();
});
