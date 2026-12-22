import { createElement, useEffect, useRef } from 'react';
import { Platform, Pressable, ScrollView, StyleSheet, View } from 'react-native';
import { Ionicons } from './icons';
import { useTranslation } from './i18n-react';
import { colors, onThemeChange, radius } from './theme';
import { Text } from './ui-text';
import {
  formatVisionBytes,
  type CallVisionController,
  type VisionSource,
  type VisionState,
} from './call-vision';

function CameraPreviewVideo({
  stream,
  controller,
}: {
  stream: MediaStream | null;
  controller: CallVisionController;
}) {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  useEffect(() => {
    const el = videoRef.current;
    if (!el) return;
    el.srcObject = stream;
    if (stream) {
      controller.attachCameraVideo(el);
      void el.play?.().catch(() => {});
    } else {
      controller.attachCameraVideo(null);
    }
    return () => {
      controller.attachCameraVideo(null);
      if (el.srcObject === stream) el.srcObject = null;
    };
  }, [stream, controller]);

  if (Platform.OS !== 'web') return null;
  return createElement('video', {
    ref: videoRef,
    autoPlay: true,
    muted: true,
    playsInline: true,
    'data-testid': 'call-vision-camera-video',
    style: {
      width: '100%',
      height: 112,
      objectFit: 'cover',
      borderRadius: radius.item,
      backgroundColor: colors.bg,
      display: 'block',
    },
  });
}

function ScreenPreviewImage({ src, alt }: { src: string; alt: string }) {
  if (Platform.OS !== 'web') return null;
  return createElement('img', {
    src,
    alt,
    'data-testid': 'call-vision-screen-img',
    style: {
      width: '100%',
      height: 112,
      objectFit: 'contain',
      borderRadius: radius.item,
      backgroundColor: colors.bg,
      display: 'block',
    },
  });
}

/**
 * Always-visible red recording indicator bar whenever screen/window/camera is active,
 * even when call captions are collapsed (hard privacy requirement #6638).
 */
export function CallVisionIndicator({
  state,
  controller,
  localVisionActive = false,
}: {
  state: VisionState;
  controller: CallVisionController;
  localVisionActive?: boolean;
}) {
  const { t } = useTranslation();
  if (!state.activeKind) return null;
  const label =
    state.activeKind === 'camera'
      ? t('call.vision.cameraActive')
      : state.activeKind === 'window'
        ? t('call.vision.sharingWindow', { name: state.sourceTitle || 'Window' })
        : t('call.vision.sharingScreen', { name: state.sourceTitle || 'Display' });
  return (
    <View
      testID="call-vision-indicator"
      accessibilityRole="alert"
      style={[s.indicatorBar, { backgroundColor: colors.subtleFill, borderColor: colors.failed }]}
    >
      <View style={s.indicatorLeft}>
        <View testID="call-vision-red-dot" style={[s.redDot, { backgroundColor: colors.failed }]} />
        <Text numberOfLines={1} style={[s.indicatorText, { color: colors.text }]}>
          {label}
        </Text>
        {localVisionActive && (
          <View testID="call-vision-local-badge" style={[s.localBadge, { backgroundColor: colors.tonalBg }]}>
            <Text style={[s.localBadgeText, { color: colors.accent }]}>{t('call.vision.localBadge')}</Text>
          </View>
        )}
      </View>
      <View style={s.indicatorActions}>
        <Pressable
          testID="call-vision-pip-toggle"
          accessibilityRole="button"
          accessibilityLabel={t(state.pipCollapsed ? 'call.vision.showPreview' : 'call.vision.hidePreview')}
          onPress={() => controller.setPipCollapsed(!state.pipCollapsed)}
          style={({ pressed, hovered }: any) => [
            s.pillBtn,
            { backgroundColor: colors.card, opacity: pressed ? 0.72 : hovered ? 0.88 : 1 },
          ]}
        >
          <Ionicons
            name={state.pipCollapsed ? 'eye-outline' : 'eye-off-outline'}
            size={14}
            color={colors.textSecondary}
          />
          <Text style={[s.pillLabel, { color: colors.text }]}>
            {t(state.pipCollapsed ? 'call.vision.showPreview' : 'call.vision.hidePreview')}
          </Text>
        </Pressable>
        <Pressable
          testID="call-vision-stop"
          accessibilityRole="button"
          accessibilityLabel={t('call.vision.stopNow')}
          onPress={() => controller.stopAll()}
          style={({ pressed, hovered }: any) => [
            s.pillBtn,
            { backgroundColor: colors.failed, opacity: pressed ? 0.72 : hovered ? 0.88 : 1 },
          ]}
        >
          <Ionicons name="stop-circle-outline" size={14} color={colors.onSolid} />
          <Text style={[s.pillLabel, { color: colors.onSolid }]}>{t('call.vision.stopNow')}</Text>
        </Pressable>
      </View>
    </View>
  );
}

/**
 * Desktop visual collaboration overlay: permission guidance, explicit screen/window picker,
 * and collapsible local PiP preview.
 */
export function CallVisionOverlay({
  state,
  controller,
  notice,
}: {
  state: VisionState;
  controller: CallVisionController;
  notice?: string | null;
}) {
  const { t } = useTranslation();
  const screens = state.sources.filter(item => item.kind === 'screen');
  const windows = state.sources.filter(item => item.kind === 'window');

  const errorMessage =
    state.error === 'screen_permission_denied'
      ? t('call.vision.screenDenied')
      : state.error === 'camera_permission_denied'
        ? t('call.vision.cameraDenied')
        : state.error === 'camera_unavailable'
          ? t('call.vision.cameraUnavailable')
          : state.error === 'unsupported'
            ? t('call.vision.unsupported')
            : state.error === 'capture_failed'
              ? t('call.vision.captureFailed')
              : null;

  const canOpenSettings =
    state.error === 'screen_permission_denied' || state.error === 'camera_permission_denied';

  const renderSourceRow = (src: VisionSource) => {
    const selected = state.sourceId === src.id;
    const dims = src.width && src.height ? `${src.width}×${src.height}` : '';
    const sub = [src.app_name, dims].filter(Boolean).join(' · ');
    return (
      <Pressable
        key={src.id}
        testID={`call-vision-source-${src.id}`}
        accessibilityRole="button"
        onPress={() => void controller.selectScreenSource(src, 'user_tap')}
        style={({ pressed, hovered }: any) => [
          s.sourceRow,
          {
            backgroundColor: selected ? colors.tonalBg : pressed || hovered ? colors.rowHover : colors.card,
            borderColor: selected ? colors.accent : colors.border,
          },
        ]}
      >
        <Ionicons
          name={src.kind === 'screen' ? 'desktop-outline' : 'browsers-outline'}
          size={15}
          color={selected ? colors.accent : colors.textSecondary}
        />
        <View style={s.fill}>
          <Text numberOfLines={1} style={[s.sourceTitle, { color: colors.text }]}>
            {src.title}
          </Text>
          {!!sub && (
            <Text numberOfLines={1} style={[s.meta, { color: colors.textSecondary }]}>
              {sub}
            </Text>
          )}
        </View>
      </Pressable>
    );
  };

  return (
    <>
      {!!notice && state.activeKind && (
        <View
          testID="call-vision-notice"
          style={[s.noticeBox, { backgroundColor: colors.subtleFill, borderColor: colors.border }]}
        >
          <Ionicons name="information-circle-outline" size={14} color={colors.textSecondary} />
          <Text style={[s.meta, s.fill, { color: colors.textSecondary }]}>{notice}</Text>
        </View>
      )}
      {errorMessage && (
        <View
          testID="call-vision-error"
          accessibilityRole="alert"
          style={[s.errorBox, { backgroundColor: colors.subtleFill, borderColor: colors.failed }]}
        >
          <Ionicons name="alert-circle-outline" size={15} color={colors.failed} />
          <Text style={[s.meta, s.fill, { color: colors.failed }]}>{errorMessage}</Text>
          {canOpenSettings && (
            <Pressable
              testID="call-vision-open-settings"
              accessibilityRole="button"
              onPress={() =>
                void controller.openPermissionSettings(
                  state.error === 'camera_permission_denied' ? 'camera' : 'screen',
                )
              }
              style={({ pressed }: any) => [
                s.smallBtn,
                { backgroundColor: colors.card, opacity: pressed ? 0.72 : 1 },
              ]}
            >
              <Ionicons name="settings-outline" size={13} color={colors.text} />
              <Text style={[s.meta, { color: colors.text }]}>{t('call.vision.openSettings')}</Text>
            </Pressable>
          )}
          <Pressable
            accessibilityRole="button"
            onPress={() => controller.clearError()}
            style={s.iconClose}
          >
            <Ionicons name="close-outline" size={16} color={colors.textSecondary} />
          </Pressable>
        </View>
      )}

      {state.pickerOpen && (
        <View
          testID="call-vision-picker"
          style={[s.card, { backgroundColor: colors.card, borderColor: colors.border }]}
        >
          <View style={s.cardHeader}>
            <Text style={[s.cardTitle, { color: colors.text }]}>{t('call.vision.pickTitle')}</Text>
            <View style={s.rowGap}>
              <Pressable
                testID="call-vision-picker-refresh"
                accessibilityRole="button"
                onPress={() => void controller.openScreenPicker('user_tap')}
                style={({ pressed }: any) => [s.smallBtn, { backgroundColor: colors.subtleFill, opacity: pressed ? 0.72 : 1 }]}
              >
                <Ionicons name="refresh-outline" size={13} color={colors.textSecondary} />
                <Text style={[s.meta, { color: colors.text }]}>{t('call.vision.refresh')}</Text>
              </Pressable>
              <Pressable
                testID="call-vision-picker-close"
                accessibilityRole="button"
                onPress={() => controller.closeScreenPicker()}
                style={s.iconClose}
              >
                <Ionicons name="close-outline" size={16} color={colors.textSecondary} />
              </Pressable>
            </View>
          </View>
          <Text style={[s.meta, { color: colors.textSecondary }]}>{t('call.vision.privacyNote')}</Text>
          {state.loadingSources ? (
            <Text style={[s.meta, { color: colors.textSecondary }]}>{t('call.vision.loading')}</Text>
          ) : state.sources.length === 0 ? (
            <Text style={[s.meta, { color: colors.textSecondary }]}>{t('call.vision.empty')}</Text>
          ) : (
            <ScrollView style={s.pickerScroll} nestedScrollEnabled>
              {screens.length > 0 && (
                <View style={s.section}>
                  <Text style={[s.sectionTitle, { color: colors.textSecondary }]}>{t('call.vision.screens')}</Text>
                  <View style={s.sourceGrid}>{screens.map(renderSourceRow)}</View>
                </View>
              )}
              {windows.length > 0 && (
                <View style={s.section}>
                  <Text style={[s.sectionTitle, { color: colors.textSecondary }]}>{t('call.vision.windows')}</Text>
                  <View style={s.sourceGrid}>{windows.map(renderSourceRow)}</View>
                </View>
              )}
            </ScrollView>
          )}
        </View>
      )}

      {state.activeKind && !state.pipCollapsed && (
        <View
          testID="call-vision-pip"
          style={[s.pipCard, { backgroundColor: colors.card, borderColor: colors.border }]}
        >
          <View style={s.pipPreviewWrap}>
            {state.activeKind === 'camera' ? (
              <CameraPreviewVideo stream={state.cameraStream} controller={controller} />
            ) : state.previewDataUrl ? (
              <ScreenPreviewImage src={state.previewDataUrl} alt={state.sourceTitle} />
            ) : null}
          </View>
          <View style={s.pipFooter}>
            <View style={s.fill}>
              <Text numberOfLines={1} style={[s.sourceTitle, { color: colors.text }]}>
                {state.activeKind === 'camera' ? t('call.vision.cameraActive') : state.sourceTitle}
              </Text>
              <Text numberOfLines={1} style={[s.meta, { color: colors.textSecondary }]}>
                {state.lastFrame
                  ? `${state.lastFrame.width}×${state.lastFrame.height} · ${formatVisionBytes(state.lastFrame.bytes)}`
                  : t('call.vision.privacyNote')}
              </Text>
            </View>
            {state.activeKind !== 'camera' && (
              <View style={s.rowGap}>
                <Pressable
                  testID="call-vision-refresh-frame"
                  accessibilityRole="button"
                  onPress={() => void controller.refreshPreview()}
                  style={({ pressed }: any) => [s.smallBtn, { backgroundColor: colors.subtleFill, opacity: pressed ? 0.72 : 1 }]}
                >
                  <Ionicons name="refresh-outline" size={13} color={colors.textSecondary} />
                </Pressable>
                <Pressable
                  testID="call-vision-switch-source"
                  accessibilityRole="button"
                  onPress={() => void controller.openScreenPicker('user_tap')}
                  style={({ pressed }: any) => [s.smallBtn, { backgroundColor: colors.subtleFill, opacity: pressed ? 0.72 : 1 }]}
                >
                  <Text style={[s.meta, { color: colors.text }]}>{t('call.vision.switchSource')}</Text>
                </Pressable>
              </View>
            )}
          </View>
        </View>
      )}
    </>
  );
}

const createStyles = () =>
  StyleSheet.create({
    fill: { flex: 1, minWidth: 0 },
    rowGap: { flexDirection: 'row', alignItems: 'center', gap: 6 },
    indicatorBar: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      gap: 8,
      paddingHorizontal: 10,
      paddingVertical: 5,
      borderRadius: radius.control,
      borderWidth: StyleSheet.hairlineWidth,
    },
    indicatorLeft: { flexDirection: 'row', alignItems: 'center', gap: 7, flex: 1, minWidth: 0 },
    redDot: { width: 8, height: 8, borderRadius: radius.pill },
    indicatorText: { fontSize: 12, fontWeight: '600', flexShrink: 1 },
    localBadge: { paddingHorizontal: 6, paddingVertical: 2, borderRadius: radius.pill },
    localBadgeText: { fontSize: 10, fontWeight: '600' },
    noticeBox: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 6,
      paddingHorizontal: 10,
      paddingVertical: 5,
      borderRadius: radius.control,
      borderWidth: StyleSheet.hairlineWidth,
    },
    indicatorActions: { flexDirection: 'row', alignItems: 'center', gap: 6 },
    pillBtn: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 4,
      minHeight: 28,
      paddingHorizontal: 8,
      borderRadius: radius.pill,
    },
    pillLabel: { fontSize: 12, fontWeight: '600' },
    errorBox: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 8,
      paddingHorizontal: 10,
      paddingVertical: 7,
      borderRadius: radius.control,
      borderWidth: StyleSheet.hairlineWidth,
    },
    card: {
      borderRadius: radius.control,
      borderWidth: StyleSheet.hairlineWidth,
      padding: 10,
      gap: 6,
    },
    cardHeader: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8 },
    cardTitle: { fontSize: 13, fontWeight: '600' },
    pickerScroll: { maxHeight: 168 },
    section: { gap: 4, marginBottom: 6 },
    sectionTitle: { fontSize: 11, fontWeight: '600' },
    sourceGrid: { gap: 4 },
    sourceRow: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 8,
      paddingHorizontal: 9,
      paddingVertical: 6,
      borderRadius: radius.item,
      borderWidth: StyleSheet.hairlineWidth,
    },
    sourceTitle: { fontSize: 12, fontWeight: '500' },
    meta: { fontSize: 11, lineHeight: 16 },
    smallBtn: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 4,
      paddingHorizontal: 8,
      paddingVertical: 4,
      borderRadius: radius.item,
    },
    iconClose: { width: 28, height: 28, alignItems: 'center', justifyContent: 'center' },
    pipCard: {
      width: 240,
      maxWidth: '100%',
      borderRadius: radius.control,
      borderWidth: StyleSheet.hairlineWidth,
      padding: 8,
      gap: 6,
    },
    pipPreviewWrap: { width: '100%', overflow: 'hidden', borderRadius: radius.item },
    pipFooter: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  });

let s = createStyles();
onThemeChange(() => { s = createStyles(); });
