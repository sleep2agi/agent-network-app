import { useEffect, useMemo, useState, useSyncExternalStore } from 'react';
import { ActivityIndicator, Modal, Platform, Pressable, type PressableStateCallbackType, ScrollView, StyleSheet, View } from 'react-native';
import { Text } from './ui-text';
import { Ionicons } from './icons';
import { useTranslation } from './i18n-react';
import './i18n-update';
import { openExternal } from './open-external';
import {
  checkDesktopUpdate,
  desktopUpdateFromManualCheck,
  desktopUpdatePromptDismissed,
  desktopUpdateSnapshot,
  dismissDesktopUpdatePrompt,
  installDesktopUpdate,
  subscribeDesktopUpdates,
  switchDesktopUpdateRoute,
} from './desktop-updater';
import { colors, onThemeChange, spacing, themeMode, radius } from './theme';
import { desktopPromptView, desktopPromptVisible } from './update-prompt-model';
import { parseReleaseNotes } from './release-notes';
import { APP_VERSION } from './version';
import { useModalSafePadding } from './safe-area-runtime';
import { withBasePadding } from './modal-safe-area';
import { elevated, buttonStyle, buttonTextStyle } from './elevation';
import { heroBackground, ReleaseNoteGroups, tint, UpdateBrandMark } from './update-screen-parts';
import { listenEscapeClose } from './escape-close';

// 下载中的状态不带说明;记住最近一次「有新版本」的那一份,点了更新之后说明不消失、卡片不跳。
// 在模块级订阅:状态可能在弹窗还没渲染时就从 available 走到 downloading。
let lastAvailableNotes = '';
subscribeDesktopUpdates(() => {
  const s = desktopUpdateSnapshot();
  if (s.kind === 'available') lastAvailableNotes = s.notes;
});

/**
 * 桌面「发现新版本」卡片(owner 2026-09-30「这是每次都要发社交媒体的」)。和安卓全屏页同一套视觉
 * (品牌图标 + 渐变头部 + 解析后的说明),但按桌面排:居中的窗口级卡片,头部横排,说明区单独滚动,
 * 底部一行固定 —— 左边一句签名校验、右边主按钮(下载中原地变成带 % 和 MB 的进度条)。
 * `manualOnly`:设置窗用 —— 不跑启动自动检查,只为本窗口里手动点出来的结果弹(见 desktopPromptMode)。
 */
export default function DesktopUpdatePrompt({ manualOnly = false }: { manualOnly?: boolean }) {
  const [installing, setInstalling] = useState(false);
  const { t, language } = useTranslation();
  const en = language === 'en';
  const update = useSyncExternalStore(subscribeDesktopUpdates, desktopUpdateSnapshot, desktopUpdateSnapshot);
  const dismissed = useSyncExternalStore(subscribeDesktopUpdates, desktopUpdatePromptDismissed, desktopUpdatePromptDismissed);
  // 挂在 AppRoot 的 key={theme} 重挂树外面:弹窗开着时系统配色一变(跟随系统),模块级 styles
  // 已重建,但不订阅就不重画 —— 半边新主题半边旧主题。
  useSyncExternalStore(onThemeChange, themeMode, themeMode);
  useEffect(() => {
    if (manualOnly || !(globalThis as any).__TAURI_INTERNALS__) return;
    const timer = setTimeout(() => { void checkDesktopUpdate(); }, 2500);
    return () => clearTimeout(timer);
  }, [manualOnly]);

  const canClose = !installing && update.kind !== 'downloading';
  const baseVisible = desktopPromptVisible(update, { mode: manualOnly ? 'manual' : 'auto', fromManualCheck: desktopUpdateFromManualCheck() });
  const visible = baseVisible && (!dismissed || !canClose);
  const handleClose = () => {
    if (!canClose) return;
    dismissDesktopUpdatePrompt();
  };
  useEffect(() => {
    if (!visible || Platform.OS !== 'web') return;
    return listenEscapeClose(() => {
      if (canClose) dismissDesktopUpdatePrompt();
    });
  }, [visible, canClose]);
  // 当前版本 → 新版本、下载进度与大小。
  const view = desktopPromptView(update, APP_VERSION, { lang: en ? 'en' : 'zh' });
  const current = ('currentVersion' in update && update.currentVersion) || APP_VERSION;
  const mirrorOnly = view?.mirrorOnly === true && !!view.mirrorUpdate;
  const next = mirrorOnly ? view.mirrorUpdate!.version : ('version' in update ? update.version : undefined);
  const notes = mirrorOnly
    ? (view.mirrorUpdate!.notes ?? '')
    : (update.kind === 'available' ? update.notes : lastAvailableNotes);
  const groups = useMemo(() => parseReleaseNotes(notes, { currentVersion: current, targetVersion: next }), [notes, current, next]);
  const safe = useModalSafePadding('fullScreen'); // 0 on desktop; the rule is uniform (modal-safe-area.ts)
  const progress = view?.progress;
  const mirrorUpdate = view?.mirrorUpdate;
  return (
    <Modal visible={visible} transparent animationType="fade" onRequestClose={handleClose}>
      <View style={[styles.backdrop, withBasePadding(safe, 24)]}>
        <View style={styles.card} testID="desktop-update-card">
          <View style={[styles.hero, heroBackground(colors.floatingBg)]} testID="desktop-update-hero">
            <UpdateBrandMark size={64} />
            <View style={styles.heroText} testID="desktop-update-versions">
              <Text style={styles.kicker}>
                {view?.errorMessage
                  ? (en ? 'Auto-update failed · download from mirror' : '自动下载受阻 · 可改用国内镜像')
                  : mirrorOnly
                    ? (en ? 'Newer version on mirror' : '国内镜像已有新版')
                    : (en ? 'Update available' : '发现新版本')}
              </Text>
              <Text style={styles.version}>{view?.versions.next ?? ''}</Text>
              {view?.versions.current ? <Text style={styles.meta}>{en ? `Current ${view.versions.current}` : `当前 ${view.versions.current}`}</Text> : null}
              {/* admin 2026-10-27：更新弹窗要有时间戳。取不到发布日期就不画这一行。 */}
              {view?.released ? <Text style={styles.meta} testID="desktop-update-released">{view.released}</Text> : null}
            </View>
          </View>
          <Pressable
            testID="desktop-update-close"
            accessibilityRole="button"
            accessibilityLabel="关闭"
            accessibilityState={{ disabled: !canClose }}
            disabled={!canClose}
            hitSlop={6}
            onPress={handleClose}
            style={({ pressed, hovered }: PressableStateCallbackType & { hovered?: boolean }) => [
              styles.closeButton,
              hovered && canClose && styles.closeButtonHover,
              pressed && canClose && styles.closeButtonPressed,
              !canClose && styles.closeButtonDisabled,
            ]}
          >
            <Ionicons name="close" size={18} color={colors.text} />
          </Pressable>
          {groups.length ? (
            // 说明单独滚动、能收缩;按钮行在滚动区外面,永远看得见。
            <ScrollView style={[styles.notesScroll, styles.noFocusRing]} contentContainerStyle={styles.notesContent} testID="desktop-update-notes">
              <ReleaseNoteGroups groups={groups} surface={colors.bg} testID="desktop-update-note-groups" />
            </ScrollView>
          ) : null}
          {view?.errorMessage ? (
            <View testID="desktop-update-error-banner" style={styles.errorBanner}>
              <Ionicons name="alert-circle-outline" size={15} color={colors.failed} />
              <Text style={styles.errorBannerText} numberOfLines={2}>
                {en ? `Download failed: ${view.errorMessage}` : `自动更新失败：${view.errorMessage}，请点下方按钮从国内镜像直接下载安装`}
              </Text>
            </View>
          ) : null}
          {!mirrorOnly && mirrorUpdate ? (
            <Pressable
              testID="desktop-update-mirror-newer"
              accessibilityRole="link"
              onPress={() => { void openExternal(mirrorUpdate.downloadUrl).catch(() => {}); }}
              style={({ pressed }) => [styles.mirrorBanner, pressed && { opacity: 0.7 }]}
            >
              <Ionicons name="cloud-download-outline" size={15} color={colors.accent} />
              <Text style={styles.mirrorBannerText} numberOfLines={2}>
                {en
                  ? `Mirror has v${mirrorUpdate.version} — download installer`
                  : `国内镜像已有新版 v${mirrorUpdate.version}，点此下载安装包`}
              </Text>
            </Pressable>
          ) : null}
          <View style={styles.footer} testID="desktop-update-footer">
            <View style={styles.trust}>
              <Ionicons name="shield-checkmark-outline" size={13} color={colors.textMuted} />
              <Text style={styles.trustText} numberOfLines={2}>
                {mirrorOnly
                  ? (en ? 'Primary endpoint is behind; download manually from ModelScope mirror (no silent install)' : '主源暂未同步，可从国内镜像手动下载安装（不会静默安装）')
                  : '更新包经签名校验，不会静默安装'}
              </Text>
            </View>
            {mirrorOnly && mirrorUpdate ? (
              <Pressable
                style={({ pressed }) => [styles.button, pressed && { opacity: 0.75 }]}
                testID="desktop-update-mirror-download"
                accessibilityRole="link"
                onPress={() => { void openExternal(mirrorUpdate.downloadUrl).catch(() => {}); }}
              >
                <Ionicons name="download-outline" size={16} color={colors.onAccent} />
                <Text style={styles.buttonText}>{en ? 'Download installer' : '点此下载安装包'}</Text>
              </Pressable>
            ) : update.kind === 'downloading' ? (
              <View style={styles.progressBlock}>
                <View style={styles.progress} testID="desktop-update-progress" accessibilityRole="progressbar" accessibilityLabel={view?.progressLine}>
                  {progress?.percent != null ? <View style={[styles.progressFill, { width: `${progress.percent}%` }]} /> : null}
                  <View style={styles.progressLabel}>
                    {progress?.verifying || progress?.percent == null ? <ActivityIndicator color={colors.accent} size="small" /> : null}
                    <Text style={styles.progressText} numberOfLines={1}>
                      {progress?.verifying
                        ? t('update.desktop.verifying')
                        : `${en ? 'Downloading' : '正在下载'} ${progress?.percent != null ? `${progress.percent}%` : ''}`.trim()}
                    </Text>
                    {!progress?.verifying && progress?.bytes ? <Text style={styles.progressBytes} numberOfLines={1}>{progress.bytes}</Text> : null}
                  </View>
                </View>
                {!progress?.verifying && progress?.routeLabel ? (
                  <View style={styles.routeRow} testID="desktop-update-route-row">
                    <View style={styles.routeMeta}>
                      <Text style={styles.routeStatus} numberOfLines={1} testID="desktop-update-route-status">
                        {progress.switchingRoute
                          ? t('update.route.switching')
                          : [progress.routeLabel, progress.speedText].filter(Boolean).join(' · ')}
                      </Text>
                      {progress.slow && !progress.switchingRoute ? (
                        <Text style={styles.routeSlowHint} numberOfLines={1} testID="desktop-update-slow-hint">
                          {t('update.route.slowHint')}
                        </Text>
                      ) : null}
                    </View>
                    {progress.switchTarget && progress.switchLabel ? (
                      <Pressable
                        testID="desktop-update-switch-route"
                        accessibilityRole="button"
                        accessibilityLabel={t('update.route.switchA11y', { target: progress.switchLabel })}
                        disabled={progress.switchingRoute}
                        hitSlop={6}
                        onPress={() => { void switchDesktopUpdateRoute(progress.switchTarget); }}
                        style={({ pressed }) => [styles.routeSwitchBtn, { opacity: progress.switchingRoute ? 0.5 : pressed ? 0.72 : 1 }]}
                      >
                        <Ionicons name="swap-horizontal-outline" size={13} color={colors.accent} />
                        <Text style={styles.routeSwitchText} numberOfLines={1}>{progress.switchLabel}</Text>
                      </Pressable>
                    ) : null}
                  </View>
                ) : null}
              </View>
            ) : (
              <Pressable
                style={[styles.button, installing && { opacity: 0.6 }]}
                testID="desktop-update-install"
                disabled={installing}
                accessibilityRole="button"
                accessibilityState={{ disabled: installing, busy: installing }}
                onPress={() => {
                  if (installing) return;
                  setInstalling(true);
                  void installDesktopUpdate().finally(() => setInstalling(false));
                }}
              >
                {installing ? <ActivityIndicator size="small" color={colors.onAccent} /> : null}
                <Text style={styles.buttonText}>{installing ? '更新中…' : '立即更新并重启'}</Text>
              </Pressable>
            )}
          </View>
        </View>
      </View>
    </Modal>
  );
}

const makeStyles = () =>
  StyleSheet.create({
    backdrop: { flex: 1, backgroundColor: '#0009', alignItems: 'center', justifyContent: 'center', padding: 24 },
    card: { width: '100%', maxWidth: 560, maxHeight: '88%', borderRadius: radius.surface, backgroundColor: colors.card, overflow: 'hidden', ...elevated('floating') },
    hero: { flexDirection: 'row', alignItems: 'center', gap: 18, paddingLeft: 28, paddingRight: 56, paddingTop: 28, paddingBottom: 22 },
    closeButton: {
      position: 'absolute',
      top: 14,
      right: 14,
      zIndex: 2,
      width: 32,
      height: 32,
      borderRadius: radius.pill,
      alignItems: 'center',
      justifyContent: 'center',
      backgroundColor: themeMode() === 'dark' ? 'rgba(255, 255, 255, 0.08)' : 'rgba(0, 0, 0, 0.05)',
      ...(Platform.OS === 'web' ? ({ outlineStyle: 'none', cursor: 'pointer' } as object) : null),
    },
    closeButtonHover: {
      backgroundColor: themeMode() === 'dark' ? 'rgba(255, 255, 255, 0.16)' : 'rgba(0, 0, 0, 0.10)',
    },
    closeButtonPressed: {
      backgroundColor: themeMode() === 'dark' ? 'rgba(255, 255, 255, 0.22)' : 'rgba(0, 0, 0, 0.15)',
    },
    closeButtonDisabled: {
      opacity: 0.35,
      ...(Platform.OS === 'web' ? ({ cursor: 'not-allowed' } as object) : null),
    },
    heroText: { flex: 1 },
    kicker: { color: colors.textSecondary, fontSize: 13, lineHeight: 18 },
    version: { color: colors.text, fontSize: 28, lineHeight: 34, fontWeight: '600', letterSpacing: 0.3 },
    meta: { color: colors.textMuted, fontSize: 12, lineHeight: 17, marginTop: 2 },
    // web 上可滚动的 div 会拿到焦点并画一圈白框(截图里像裂缝);键盘滚动不受影响。
    notesScroll: { flexGrow: 0, flexShrink: 1 },
    noFocusRing: (Platform.OS === 'web' ? { outlineStyle: 'none' } : {}) as object,
    notesContent: { paddingHorizontal: 20, paddingBottom: spacing.lg },
    mirrorBanner: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: spacing.sm,
      marginHorizontal: 20,
      marginBottom: spacing.sm,
      paddingHorizontal: spacing.md,
      paddingVertical: spacing.sm,
      borderRadius: radius.control,
      backgroundColor: colors.tonalBg,
    },
    mirrorBannerText: { flex: 1, color: colors.accent, fontSize: 12, lineHeight: 17, fontWeight: '600' },
    errorBanner: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: spacing.sm,
      marginHorizontal: 20,
      marginBottom: spacing.sm,
      paddingHorizontal: spacing.md,
      paddingVertical: spacing.sm,
      borderRadius: radius.control,
      backgroundColor: tint(colors.failed, themeMode() === 'dark' ? 0.18 : 0.1),
    },
    errorBannerText: { flex: 1, color: colors.failed, fontSize: 12, lineHeight: 17, fontWeight: '600' },
    footer: { flexDirection: 'row', alignItems: 'center', gap: spacing.lg, paddingHorizontal: 20, paddingVertical: spacing.lg, borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colors.border },
    trust: { flex: 1, flexDirection: 'row', alignItems: 'center', gap: 6, minWidth: 0 },
    trustText: { flexShrink: 1, color: colors.textMuted, fontSize: 12, lineHeight: 17 },
    button: { ...buttonStyle('primary'), flexDirection: 'row', alignItems: 'center', gap: 6, height: 40, paddingHorizontal: 22 },
    buttonText: { ...buttonTextStyle('primary') },
    progressBlock: { width: 272 },
    progress: { width: '100%', height: 40, borderRadius: radius.control, backgroundColor: colors.tonalBg, overflow: 'hidden', justifyContent: 'center' },
    progressFill: { position: 'absolute', left: 0, top: 0, bottom: 0, backgroundColor: tint(colors.accent, themeMode() === 'dark' ? 0.34 : 0.22) },
    progressLabel: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: spacing.sm, paddingHorizontal: spacing.md },
    progressText: { color: colors.accent, fontSize: 14, fontWeight: '600' },
    progressBytes: { color: colors.textSecondary, fontSize: 12 },
    routeRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: spacing.xs, marginTop: 6 },
    routeMeta: { flex: 1, minWidth: 0 },
    routeStatus: { color: colors.textSecondary, fontSize: 11, lineHeight: 15, fontVariant: ['tabular-nums'] },
    routeSlowHint: { color: colors.blocked, fontSize: 11, lineHeight: 15, marginTop: 1 },
    routeSwitchBtn: { flexDirection: 'row', alignItems: 'center', gap: 3, minHeight: 28, paddingHorizontal: 8, borderRadius: radius.pill, backgroundColor: colors.tonalBg },
    routeSwitchText: { color: colors.accent, fontSize: 11, fontWeight: '600' },
  });

// 🔴 模块级 StyleSheet 是在 import 那一刻按当时的 colors 算死的。
// 不重建的话,这个文件永远停在 DARK —— 白色主题下侧栏/弹窗仍是黑的。
// 同 ServerScreen.tsx 的写法;有一道测试守着,见 theme-restyle-coverage.test.ts。
let styles = makeStyles();
onThemeChange(() => {
  styles = makeStyles();
});
