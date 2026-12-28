// #6648 (parent #6644) — Pure controlled fullscreen immersive voice call stage.
// Restores #6341/#6441 VoicePortrait (3-ring RadialGradient breathing aura + 7-bar wave +
// 28pt name + 19pt live caption + 64pt dock) without ever owning or unmounting useAgentCall,
// CallVisionController, or CallTaskQueue (which stay mounted in AgentCall host).
import { useEffect, useId, useRef, useState, type ComponentProps } from 'react';
import {
  AccessibilityInfo, Animated, Easing, Linking, Modal, Platform, Pressable,
  ScrollView, StyleSheet, useWindowDimensions, View,
} from 'react-native';
import Svg, { Circle, Defs, RadialGradient, Stop } from 'react-native-svg';
import type { HubConfig } from './api';
import MobileCallVideo from './MobileCallVideo';
import { CallCaption } from './CallCaption';
import { HeldMic, PickupSwitch } from './CallPickup';
import AliasAvatar from './AliasAvatar';
import { CallVisionIndicator, CallVisionOverlay } from './CallVisionBar';
import { CallQueuePanel, CallSpotlightCard } from './CallTaskQueueViews';
import { CallVoicePickerPanel, type CallVoicePickerState } from './CallVoicePicker';
import type { CallSession, LiveView } from './call-session';
import { resolveCallQueueLayout, type CallQueueItem } from './call-task-queue';
import { computeCallStagePortraitSize } from './call-fullscreen-layout';
import type { CallVisionController, VisionState } from './call-vision';
import { useChatForeground } from './chat-foreground';
import { isHarmonyShell, registerHarmonyBackHandler } from './harmony-bridge';
import { registerTranslations } from './i18n';
import { useTranslation } from './i18n-react';
import { Ionicons } from './icons';
import { withBasePadding } from './modal-safe-area';
import { useModalSafePadding } from './safe-area-runtime';
import { colors, onThemeChange, radius } from './theme';
import { Text } from './ui-text';
import { formatElapsed } from './voice-input-model';

registerTranslations({
  'call.fullscreen.minimize': ['收起看聊天', 'Minimize to chat'],
  'call.fullscreen.expand': ['全屏通话视图', 'Fullscreen call view'],
  'call.fullscreen.more': ['更多通话选项', 'More call options'],
  'call.fullscreen.tasks': ['任务队列', 'Tasks'],
  'call.fullscreen.vision': ['视觉协同', 'Vision'],
  'call.fullscreen.readyHint': ['点击下方开始语音通话', 'Tap below to start voice call'],
});

type Icon = ComponentProps<typeof Ionicons>['name'];

export interface AgentCallFullscreenProps {
  cfg: HubConfig;
  mobileVideoBlocked?: string;
  videoRequested?: boolean;
  onVideoHandled?(): void;
  desktop: boolean;
  alias: string;
  runtime?: string | null;
  model?: string;
  stage: string;
  live: LiveView;
  session?: CallSession;
  level: number;
  statusKey: string;
  captionText: string;
  about: string;
  titleKey: string;
  primaryKey: string;
  manual: boolean;
  hold: boolean;
  onToggleHold(): void;
  canSend: boolean;
  speechInput?: string;
  speechOutput?: string;
  systemSettings: boolean;
  hasSettings: boolean;
  actionLabel: string;
  pending: boolean;
  retaking: boolean;
  stopping: boolean;
  draftOnly: boolean;
  canSteer?: boolean;
  busy: boolean;
  playing: boolean;
  speaking: boolean;
  canTalk: boolean;
  desktopVisionEnabled: boolean;
  visionCtrl: CallVisionController | null;
  visionState: VisionState;
  visionNotice: string | null;
  localVisionActive: boolean;
  onMinimize(): void;
  onEnd(): void;
  onStart(): void;
  onRetry(): void;
  onSettings(): void;
  onToggleManual(): void;
  onEditDraft(): void;
  onStopTask(item: CallQueueItem): Promise<void> | void;
  onLocateTask(taskId: string): void;
  onOpenTargetChat(targetAlias: string): void;
  voicePicker: CallVoicePickerState;
}

function LiveTimer({ since, live }: { since: number; live: boolean }) {
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    if (!live || !since) return;
    const id = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(id);
  }, [live, since]);
  return <Text testID="call-fs-timer" style={[st.time, { color: colors.textSecondary }]}>{live && since ? formatElapsed(Math.max(0, now - since)) : '00:00'}</Text>;
}

/** #6341/#6441 VoicePortrait: 3-ring RadialGradient breathing aura + centered avatar + 7-bar wave capsule. */
function VoicePortrait({ alias, size, speaking, quiet, level }: {
  alias: string; size: number; speaking: boolean; quiet: boolean; level: number;
}) {
  const gradId = useId().replace(/[^a-z0-9]/gi, '');
  const [reduced, setReduced] = useState(true);
  const pulse = useRef(new Animated.Value(0)).current;
  useEffect(() => {
    let alive = true;
    void AccessibilityInfo.isReduceMotionEnabled().then(v => { if (alive) setReduced(v); }).catch(() => {});
    const sub = AccessibilityInfo.addEventListener('reduceMotionChanged', setReduced);
    return () => { alive = false; sub?.remove(); };
  }, []);
  useEffect(() => {
    pulse.setValue(0);
    if (reduced || quiet) return;
    const loop = Animated.loop(Animated.timing(pulse, {
      toValue: 1, duration: speaking ? 1100 : 3300, easing: Easing.linear,
      useNativeDriver: Platform.OS !== 'web', isInteraction: false,
    }));
    loop.start();
    return () => loop.stop();
  }, [pulse, quiet, reduced, speaking]);
  const tone = quiet ? colors.textMuted : colors.accent;
  const scale = pulse.interpolate({ inputRange: [0, 0.5, 1], outputRange: [1, speaking ? 1.1 : 1.05, 1] });
  const boost = quiet ? 0 : Math.min(6, Math.round(level * 12));
  return (
    <View testID="call-voice-portrait" accessible={false} pointerEvents="none" style={[st.center, { width: size, height: size }]}>
      <Animated.View style={[StyleSheet.absoluteFill, { transform: [{ scale }] }]}>
        <Svg width={size} height={size} viewBox="0 0 240 240">
          <Defs>
            <RadialGradient id={gradId} cx="50%" cy="50%" r="50%">
              <Stop offset="0%" stopColor={tone} stopOpacity={0.31} />
              <Stop offset="55%" stopColor={tone} stopOpacity={0.13} />
              <Stop offset="100%" stopColor={tone} stopOpacity={0} />
            </RadialGradient>
          </Defs>
          <Circle cx={120} cy={120} r={120} fill={`url(#${gradId})`} />
          {[65, 81, 99].map((r, i) => (
            <Circle key={r} cx={120} cy={120} r={r} fill="none" stroke={tone} strokeOpacity={0.3 - i * 0.1} />
          ))}
        </Svg>
      </Animated.View>
      <View style={{ padding: 4, borderRadius: radius.pill, backgroundColor: colors.card }}>
        <AliasAvatar alias={alias} size={Math.round(size * 0.42)} fixedSize borderless />
      </View>
      <View testID="call-fs-wave" style={[st.wave, { bottom: size < 132 ? -3 : size * 0.16, backgroundColor: quiet ? colors.subtleFill : colors.accent }, size < 132 && st.smallWave]}>
        {[6, 11, 17, 10, 14, 8, 5].map((h, i) => (
          <Animated.View key={i} style={{
            width: 2.5, height: quiet ? 3 : Math.min(20, h + (i % 2 ? boost : Math.floor(boost / 2))),
            borderRadius: radius.pill, backgroundColor: quiet ? colors.textMuted : colors.onAccent,
            transform: [{ scaleY: pulse.interpolate({
              inputRange: [0, 0.25, 0.5, 0.75, 1],
              outputRange: i % 2 ? [1, 0.55, 1, 0.65, 1] : [0.72, 1.1, 0.65, 1, 0.72],
            }) }],
          }} />
        ))}
      </View>
    </View>
  );
}

function DockDisc({ testID, icon, label, active, end, disabled, badge, discSize, onPress }: {
  testID: string; icon: Icon; label: string; active?: boolean; end?: boolean;
  disabled?: boolean; badge?: number; discSize: number; onPress(): void;
}) {
  const bg = end ? colors.failed : active ? colors.accent : colors.card;
  const fg = end ? colors.onSolid : active ? colors.onAccent : disabled ? colors.textMuted : colors.text;
  return (
    <Pressable testID={testID} accessibilityRole="button" accessibilityLabel={label}
      accessibilityState={{ disabled: !!disabled, selected: active }} disabled={disabled} onPress={onPress}
      style={({ pressed }) => [st.control, pressed && { opacity: 0.72 }]}>
      <View style={[st.disc, { width: discSize, height: discSize, backgroundColor: bg, borderColor: end || active ? bg : colors.border }]}>
        <View style={end ? st.hang : undefined}><Ionicons name={icon} size={discSize < 60 ? 23 : 26} color={fg} /></View>
        {!!badge && badge > 0 && (
          <View testID={`${testID}-badge`} style={[st.badge, { backgroundColor: colors.solidBrand }]}>
            <Text style={[st.badgeText, { color: colors.onSolid }]}>{badge > 99 ? '99+' : badge}</Text>
          </View>
        )}
      </View>
      <Text numberOfLines={1} style={[st.dockLabel, { color: disabled ? colors.textMuted : colors.textSecondary }]}>{label}</Text>
    </Pressable>
  );
}

export default function AgentCallFullscreen(p: AgentCallFullscreenProps) {
  const { t } = useTranslation();
  const { width, height } = useWindowDimensions();
  const safe = useModalSafePadding('fullScreen');
  const foreground = useChatForeground();
  const [videoSession, setVideoSession] = useState<CallSession | null>(null);
  const consented = useRef(false);
  const [moreOpen, setMoreOpen] = useState(false);
  const [voicePickerOpen, setVoicePickerOpen] = useState(false);
  const [visionMenuOpen, setVisionMenuOpen] = useState(false);
  const [rightTab, setRightTab] = useState<'queue' | 'vision'>('queue');
  const [confirmingSend, setConfirmingSend] = useState(false);
  const confirmingSendRef = useRef(false);

  useEffect(() => {
    confirmingSendRef.current = false;
    setConfirmingSend(false);
  }, [p.pending, p.live.pending, p.stage]);

  const handleConfirmSend = () => {
    if (confirmingSendRef.current || p.live.input !== 'listening' || !p.session) return;
    confirmingSendRef.current = true;
    setConfirmingSend(true);
    void Promise.resolve(p.session.confirm()).catch(() => {
      confirmingSendRef.current = false;
      setConfirmingSend(false);
    });
  };
  const handleConfirmSteer = () => {
    if (confirmingSendRef.current || p.live.input !== 'listening' || !p.session) return;
    confirmingSendRef.current = true;
    setConfirmingSend(true);
    void Promise.resolve(p.session.confirmSteer()).finally(() => {
      confirmingSendRef.current = false;
      setConfirmingSend(false);
    });
  };

  useEffect(() => {
    if (Platform.OS === 'web' && isHarmonyShell()) return registerHarmonyBackHandler(() => { p.onMinimize(); return true; });
  }, [p.onMinimize]);

  useEffect(() => {
    if (Platform.OS !== 'web' || typeof window === 'undefined') return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || e.repeat || e.isComposing) return;
      if (voicePickerOpen) { p.voicePicker.stopPreview(); setVoicePickerOpen(false); return; }
      if (moreOpen) { setMoreOpen(false); return; }
      if (visionMenuOpen) { setVisionMenuOpen(false); return; }
      if (p.live.taskQueue?.queueDrawerOpen) { p.session?.taskQueue.setQueueDrawerOpen(false); return; }
      p.onMinimize();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [voicePickerOpen, moreOpen, visionMenuOpen, p.live.taskQueue?.queueDrawerOpen, p.session, p.onMinimize, p.voicePicker]);

  const isLive = p.stage === 'live';
  const mobileCamera = !p.desktop && (Platform.OS === 'android' || Platform.OS === 'ios');
  const withVideo = mobileCamera && isLive && !!p.session && videoSession === p.session;
  useEffect(() => { if (!isLive) setVideoSession(null); }, [isLive]);
  const ready = p.stage === 'ready';
  const wantsVideo = mobileCamera && p.videoRequested;
  const videoReady = ready && wantsVideo && !p.mobileVideoBlocked;
  useEffect(() => {
    // Opening from an existing, minimized call only shows the consent panel.
    // On a new call permission follows the explicit Start video call tap.
    if (!wantsVideo || !isLive || !p.session) return;
    setVideoSession(p.session);
    p.onVideoHandled?.();
  }, [wantsVideo, isLive, p.session]);
  const waiting = p.stage === 'checking' || p.stage === 'connecting';
  const setup = p.stage === 'needAsr';
  const landscape = width >= 540 && height < 540 && width > height;
  const discSize = width < 360 ? 56 : 64;
  const portraitSize = Math.max(132, Math.min(width - safe.paddingLeft - safe.paddingRight - 44,
    Math.round((height - safe.paddingTop - safe.paddingBottom) * 0.34), p.desktop ? 220 : 284));
  const detail = [p.runtime, p.model].filter(Boolean).join(' · ');
  const activeTaskCount = p.live.taskQueue?.summary.activeCount ?? (p.live.task && !p.live.task.terminal ? 1 : 0);
  const queueDrawerOpen = p.live.taskQueue?.queueDrawerOpen === true;
  const queueLayout = isLive ? resolveCallQueueLayout({ desktop: p.desktop, width, height, drawerOpen: queueDrawerOpen }) : 'spotlight';
  const screenActive = p.visionState.activeKind === 'screen' || p.visionState.activeKind === 'window';
  const cameraActive = p.visionState.activeKind === 'camera';
  const visionActive = screenActive || cameraActive;
  const hasVisionOverlay = p.desktopVisionEnabled && !!p.visionCtrl && (visionActive || p.visionState.pickerOpen || !!p.visionState.error);
  const compactSplitRight = queueLayout === 'split_board' && hasVisionOverlay && height < 640;
  const compactPortraitSize = Math.max(72, Math.min(124, Math.round(height * 0.14)));
  const quietPortrait = !foreground || !isLive || p.live.muted;
  const primaryHandler = ready ? () => {
    consented.current = !!videoReady;
    if (wantsVideo && !videoReady) p.onVideoHandled?.();
    p.onStart();
  } : setup && p.hasSettings ? p.onSettings : p.onRetry;
  const closeQueueDrawer = () => p.session?.taskQueue.setQueueDrawerOpen(false);
  const hasConfirmOverlay = isLive && (p.pending || p.retaking || p.stopping);

  // Reserve room for the caption, lock-screen hint and the complete current
  // task above the dock. Keep the large portrait when there are no tasks.
  const availableHeight = height - safe.paddingTop - safe.paddingBottom -
    (ready || (p.hold && isLive && !hasConfirmOverlay) ? 46 : 0);
  const compactSetup = ready && availableHeight < 590;
  const sideActions = landscape && queueLayout === 'spotlight';
  const showSummary = !withVideo && isLive && !p.desktop && !landscape && queueLayout === 'spotlight' &&
    !hasConfirmOverlay && !!p.live.taskQueue?.items.length;
  const tightSummary = showSummary && availableHeight < 715;
  const summaryPill = showSummary && availableHeight < 542;
  const compactConfirm = hasConfirmOverlay && availableHeight < 760;
  const stagePortraitSize = computeCallStagePortraitSize({
    portraitSize,
    availableHeight,
    queueLayout,
    sideActions,
    hasConfirmOverlay,
    ready,
    wantsVideo: Boolean(wantsVideo),
    hold: p.hold,
    isLive,
    landscape,
    tightSummary,
    hasDetail: Boolean(detail),
  });

  const identity = (
    <View style={st.identity}>
      <Text testID="call-fs-name" style={[st.name, { color: colors.text }, (p.desktop || landscape || tightSummary || compactSetup || compactConfirm || (ready && wantsVideo)) && st.smallName]} numberOfLines={1}>{p.alias}</Text>
      {!!detail && <Text testID="call-fs-detail" style={[st.detail, { color: colors.textSecondary }]} numberOfLines={1}>{detail}</Text>}
    </View>
  );

  return (
    <Modal visible presentationStyle="fullScreen" animationType={Platform.OS === 'web' ? 'none' : 'fade'}
      onRequestClose={Platform.OS === 'web' ? undefined : p.onMinimize} statusBarTranslucent>
      <View testID="agent-call-fullscreen" accessibilityViewIsModal style={[st.screen, { backgroundColor: colors.bg }, withBasePadding(safe, 12)]}>
        {/* Top bar: Minimize (↙) · Center Timer + Live Status · Right More (⋯) */}
        <View style={st.topBar}>
          <Pressable testID="call-minimize-to-bar" accessibilityRole="button" accessibilityLabel={t('call.fullscreen.minimize')}
            onPress={p.onMinimize} style={({ pressed }) => [st.topBtn, { backgroundColor: colors.subtleFill, opacity: pressed ? 0.72 : 1 }]}>
            <Ionicons name="contract-outline" size={18} color={colors.text} />
            {width >= 360 && <Text numberOfLines={1} style={[st.topBtnText, { color: colors.text }]}>{t('call.fullscreen.minimize')}</Text>}
          </Pressable>
          <View style={st.topCenter}>
            <LiveTimer since={p.live.since} live={isLive} />
            <Text testID="call-fs-status" numberOfLines={1} style={[st.topStatus, { color: colors.accent }]}>
              {isLive ? t(p.statusKey) : videoReady ? t('chat.plus.videoCall') : t(p.titleKey)}
            </Text>
          </View>
          {mobileCamera && isLive && (
            <Pressable testID="call-fs-camera" accessibilityRole="button"
              accessibilityLabel={t(withVideo ? 'call.video.close' : 'call.video.open')}
              accessibilityState={{ selected: withVideo }} hitSlop={3}
              onPress={() => { setMoreOpen(false); setVoicePickerOpen(false); consented.current = false; setVideoSession(withVideo ? null : p.session ?? null); }}
              style={[st.iconBtn, { backgroundColor: withVideo ? colors.solidBrand : colors.subtleFill }]}>
              <Ionicons name={withVideo ? 'videocam-off-outline' : 'videocam-outline'} size={20}
                color={withVideo ? colors.onSolid : colors.text} />
            </Pressable>
          )}
          <Pressable testID="call-fullscreen-more" accessibilityRole="button" accessibilityLabel={t('call.fullscreen.more')}
            onPress={() => { setVisionMenuOpen(false); setVoicePickerOpen(false); setMoreOpen(v => !v); }}
            style={({ pressed }) => [st.iconBtn, { backgroundColor: moreOpen || voicePickerOpen ? colors.tonalBg : colors.subtleFill, opacity: pressed ? 0.72 : 1 }]}>
            <Ionicons name="ellipsis-horizontal" size={20} color={moreOpen || voicePickerOpen ? colors.accent : colors.text} />
            {p.voicePicker.summary.showDoubao403Notice && <View style={[st.warnDot, { backgroundColor: colors.blocked }]} />}
          </Pressable>
        </View>

        {moreOpen && (
          <View testID="call-fs-more-menu" style={[st.popover, { backgroundColor: colors.card, borderColor: colors.border }]}>
            <Pressable testID="call-fs-menu-voice" accessibilityRole="button"
              onPress={() => { setMoreOpen(false); setVoicePickerOpen(true); }} style={st.menuRow}>
              <Ionicons name="musical-notes-outline" size={17} color={p.voicePicker.summary.showDoubao403Notice ? colors.blocked : colors.accent} />
              <Text numberOfLines={1} style={[st.menuText, { color: colors.text }]}>
                {`${t('call.voicePicker.label')} · ${p.voicePicker.summary.activeVoiceLabel}`}
              </Text>
              <Ionicons name="chevron-forward" size={15} color={colors.textSecondary} />
            </Pressable>
            {isLive && <PickupSwitch enabled={p.hold} disabled={p.live.input === 'sending'}
              toggle={() => { p.onToggleHold(); setMoreOpen(false); }} />}
            {p.canSend && !p.hold && (
              <Pressable testID="call-fs-manual" accessibilityRole="switch" accessibilityState={{ checked: p.manual }} aria-checked={p.manual}
                onPress={p.onToggleManual} style={st.menuRow}>
                <Text style={[st.menuText, { color: colors.text }]}>{t('call.manual')}</Text>
                <View style={[st.switchTrack, { backgroundColor: p.manual ? colors.solidBrand : colors.textMuted, alignItems: p.manual ? 'flex-end' : 'flex-start' }]}>
                  <View style={st.switchThumb} />
                </View>
              </Pressable>
            )}
            {isLive && (
              <Pressable testID="call-fs-menu-quiet" accessibilityRole="button"
                onPress={() => { p.session?.setQuiet(!p.live.quiet); setMoreOpen(false); }} style={st.menuRow}>
                <Ionicons name={p.live.quiet ? 'volume-high-outline' : 'volume-mute-outline'} size={17} color={colors.text} />
                <Text style={[st.menuText, { color: colors.text }]}>{t(p.live.quiet ? 'call.unquiet' : 'call.quiet')}</Text>
              </Pressable>
            )}
            {isLive && p.session?.canReplay && (
              <Pressable testID="call-fs-menu-replay" accessibilityRole="button"
                onPress={() => { p.session?.replay(); setMoreOpen(false); }} style={st.menuRow}>
                <Ionicons name="play-outline" size={17} color={colors.text} />
                <Text style={[st.menuText, { color: colors.text }]}>{t('call.replay')}</Text>
              </Pressable>
            )}
            {p.hasSettings && (
              <Pressable testID="call-fs-menu-settings" accessibilityRole="button"
                onPress={() => { setMoreOpen(false); p.onSettings(); }} style={st.menuRow}>
                <Ionicons name="options-outline" size={17} color={colors.text} />
                <Text style={[st.menuText, { color: colors.text }]}>{t('call.setup')}</Text>
              </Pressable>
            )}
          </View>
        )}

        {voicePickerOpen && (
          <View testID="call-fs-voice-popover" style={st.voicePopoverWrap}>
            <CallVoicePickerPanel
              state={p.voicePicker}
              hasSettings={p.hasSettings}
              onOpenSettings={p.onSettings}
              onClose={() => setVoicePickerOpen(false)}
            />
          </View>
        )}

        {p.desktopVisionEnabled && p.visionCtrl && p.visionState.activeKind && (
          <View style={st.visionWrap}>
            <CallVisionIndicator state={p.visionState} controller={p.visionCtrl} localVisionActive={p.localVisionActive} />
          </View>
        )}

        {withVideo && p.session && (
          <MobileCallVideo key={p.mobileVideoBlocked ? 'blocked' : 'enabled'} cfg={p.cfg} session={p.session}
            maxHeight={Math.max(96, Math.min(queueDrawerOpen || hasConfirmOverlay ? 158 : 460,
              availableHeight - (queueDrawerOpen || hasConfirmOverlay ? 480 : 335)))}
            notice={p.visionNotice || undefined} blocked={p.mobileVideoBlocked} requestOnOpen={consented.current}
            onClose={() => { consented.current = false; setVideoSession(null); }} />
        )}

        {queueLayout === 'phone_drawer' ? (
          <View testID="call-fs-phone-drawer" style={st.drawerContainer}>
            {/* Compact breathing portrait + live caption + quick interrupt */}
            <View testID="call-fs-drawer-top" style={[st.drawerTop, height >= 760 && { maxHeight: 168 }]}>
              {!withVideo && <VoicePortrait alias={p.alias} size={compactPortraitSize} quiet={quietPortrait} speaking={p.speaking || p.live.input === 'capturing'} level={p.level} />}
              <View style={st.drawerTopMeta} accessibilityLiveRegion="polite">
                <Text numberOfLines={1} style={[st.drawerAlias, { color: colors.text }]}>{p.alias}</Text>
                <CallCaption testID="call-fullscreen-caption" text={p.live.heard || p.live.pending || p.captionText}
                  style={[st.drawerCaption, { color: colors.textSecondary }]} />
                {p.canTalk && (
                  <Pressable testID="call-fs-drawer-cut" accessibilityRole="button" onPress={() => p.session?.talkNow()}
                    style={[st.miniCutBtn, { backgroundColor: colors.tonalBg }]}>
                    <Ionicons name="pause" size={13} color={colors.accent} />
                    <Text style={[st.miniCutText, { color: colors.accent }]}>{t('call.talkShort')}</Text>
                  </Pressable>
                )}
              </View>
            </View>
            {/* Use the remaining height for the grouped 5-element task queue drawer */}
            <View testID="call-fs-drawer-sheet" style={st.drawerSheet}>
              <CallQueuePanel
                snapshot={p.live.taskQueue}
                onClose={closeQueueDrawer}
                onStopTask={p.onStopTask}
                onLocateTask={p.onLocateTask}
                onOpenTargetChat={p.onOpenTargetChat}
              />
            </View>
          </View>
        ) : (
          <View testID={queueLayout === 'split_board' ? 'call-fs-split-board' : 'call-fs-main'} style={[st.mainWrap, queueLayout === 'split_board' && st.splitWrap]}>
            <ScrollView style={st.scroll} contentContainerStyle={[st.stage, (compactSetup || compactConfirm) && st.tightStage, landscape && queueLayout !== 'split_board' && st.landscape]} showsVerticalScrollIndicator={hasConfirmOverlay} keyboardShouldPersistTaps="handled">
              {(!landscape || queueLayout === 'split_board') && identity}
              {!withVideo && <VoicePortrait alias={p.alias} size={stagePortraitSize} quiet={quietPortrait} speaking={p.speaking || p.live.input === 'capturing'} level={p.level} />}
              <View style={[st.captionBox, landscape && queueLayout !== 'split_board' && st.sideCaption]} accessibilityLiveRegion="polite">
                {landscape && queueLayout !== 'split_board' && identity}
                {isLive ? <CallCaption testID="call-fullscreen-caption" text={p.live.heard || p.live.pending || p.captionText}
                  style={[st.words, { color: colors.text }, (landscape || tightSummary || wantsVideo || queueLayout === 'split_board') && st.smallWords]} />
                  : <Text testID="call-fullscreen-caption" style={[st.words, { color: colors.text }, (landscape || tightSummary || compactSetup || compactConfirm || (ready && wantsVideo) || queueLayout === 'split_board') && st.smallWords]}>{p.about}</Text>}
                {isLive && !withVideo && p.live.androidBackground && (
                  <View testID="call-android-background" style={st.backgroundInfo}>
                    <Ionicons name={p.live.androidBackground === 'ready' ? 'lock-closed-outline' : 'information-circle-outline'}
                      size={14} color={colors.textSecondary} />
                    <Text style={[st.backgroundText, { color: colors.textSecondary }]}>
                      {t(p.live.androidBackground === 'ready' ? 'call.backgroundReady' :
                        p.live.androidBackground === 'notice' ? 'call.backgroundNotice' : 'call.backgroundLimited')}
                    </Text>
                  </View>
                )}
                {isLive && p.live.playbackFailed && (
                  <Text testID="call-fs-playback-error" style={[st.alert, { color: colors.failed }]}>{t('call.playbackError')}</Text>
                )}
              </View>

              {queueLayout === 'spotlight' && hasVisionOverlay && p.visionCtrl && (
                <View style={st.visionOverlayWrap}>
                  <CallVisionOverlay state={p.visionState} controller={p.visionCtrl} notice={p.visionNotice} />
                </View>
              )}

              {/* Active Task Spotlight (hidden when 0 tasks; yields to confirmation bar as 1-line pill when manual confirming) */}
              {isLive && queueLayout === 'spotlight' && !hasConfirmOverlay && (
                <CallSpotlightCard
                  compactPill={summaryPill}
                  snapshot={p.live.taskQueue}
                  onOpenQueue={() => p.session?.taskQueue.setQueueDrawerOpen(true)}
                  onStep={d => p.session?.taskQueue.stepSpotlight(d)}
                />
              )}

              {/* Pre-call ready / error / connecting action card */}
              {!isLive && !waiting && (
                <View testID="call-fs-precall" style={[st.actionCard, sideActions && st.sideCard, (compactSetup || sideActions) && st.tightCard, { backgroundColor: colors.card, borderColor: colors.border }]}>
                  {ready && <PickupSwitch enabled={p.hold} toggle={p.onToggleHold} />}
                  {ready && wantsVideo && <Text style={[st.meta, { color: colors.text }]}>{p.mobileVideoBlocked || t('call.video.info')}</Text>}
                  {ready && !wantsVideo && !!p.speechInput && (
                    <Text numberOfLines={1} style={[st.meta, { color: colors.textSecondary }]}>
                      {t('call.input')} · {p.speechInput} · {t('call.output')} · {p.speechOutput}
                    </Text>
                  )}
                  <View style={st.inlineRow}>
                    {p.systemSettings && (
                      <Pressable testID="call-fs-permissions" accessibilityRole="button" onPress={() => void Linking.openSettings().catch(() => {})}
                        style={[st.pill, { backgroundColor: colors.subtleFill }]}>
                        <Text style={[st.pillText, { color: colors.text }]}>{t('call.permissions')}</Text>
                      </Pressable>
                    )}
                    <Pressable testID={ready ? 'call-fs-start' : 'call-fs-primary'} accessibilityRole="button" onPress={primaryHandler}
                      style={[st.pill, { backgroundColor: colors.solidBrand }]}>
                      <Ionicons name={videoReady ? 'videocam' : ready ? 'call' : setup && p.hasSettings ? 'options-outline' : 'refresh'} size={16} color={colors.onSolid} />
                      <Text style={[st.pillText, { color: colors.onSolid }]}>{t(videoReady ? 'call.video.start' : wantsVideo && ready ? 'call.video.voiceOnly' : p.primaryKey)}</Text>
                    </Pressable>
                  </View>
                </View>
              )}

              {isLive && queueLayout === 'spotlight' && hasConfirmOverlay && (
                <CallSpotlightCard
                  snapshot={p.live.taskQueue}
                  compactPill
                  onOpenQueue={() => p.session?.taskQueue.setQueueDrawerOpen(true)}
                  onStep={d => p.session?.taskQueue.stepSpotlight(d)}
                />
              )}
            </ScrollView>

            {/* Right column in desktop/landscape split mode: Vision preview above + Task Queue below (or Tab switch on short screens) */}
            {queueLayout === 'split_board' && (
              <View testID="call-fs-right-board" style={st.rightBoard}>
                {compactSplitRight && (
                  <View testID="call-fs-right-tabs" style={[st.tabRow, { backgroundColor: colors.subtleFill }]}>
                    <Pressable testID="call-fs-tab-queue" accessibilityRole="tab" accessibilityState={{ selected: rightTab === 'queue' }}
                      onPress={() => setRightTab('queue')} style={[st.tabBtn, rightTab === 'queue' && { backgroundColor: colors.card }]}>
                      <Text style={[st.tabText, { color: rightTab === 'queue' ? colors.accent : colors.textSecondary }]}>{`${t('call.queue.tabQueue')}${activeTaskCount > 0 ? ` (${activeTaskCount})` : ''}`}</Text>
                    </Pressable>
                    <Pressable testID="call-fs-tab-vision" accessibilityRole="tab" accessibilityState={{ selected: rightTab === 'vision' }}
                      onPress={() => setRightTab('vision')} style={[st.tabBtn, rightTab === 'vision' && { backgroundColor: colors.card }]}>
                      <Text style={[st.tabText, { color: rightTab === 'vision' ? colors.accent : colors.textSecondary }]}>{t('call.queue.tabVision')}</Text>
                    </Pressable>
                  </View>
                )}
                {hasVisionOverlay && p.visionCtrl && (!compactSplitRight || rightTab === 'vision') && (
                  <View testID="call-fs-right-vision" style={st.rightVisionSlot}>
                    <CallVisionOverlay state={p.visionState} controller={p.visionCtrl} notice={p.visionNotice} />
                  </View>
                )}
                {(!compactSplitRight || rightTab === 'queue') && (
                  <CallQueuePanel
                    snapshot={p.live.taskQueue}
                    onClose={closeQueueDrawer}
                    onStopTask={p.onStopTask}
                    onLocateTask={p.onLocateTask}
                    onOpenTargetChat={p.onOpenTargetChat}
                  />
                )}
              </View>
            )}
          </View>
        )}

        {visionMenuOpen && p.desktopVisionEnabled && p.visionCtrl && (
          <View testID="call-fs-vision-menu" style={[st.visionPopover, { backgroundColor: colors.card, borderColor: colors.border }]}>
            <Pressable testID="call-fs-vision-screen" accessibilityRole="button" style={st.menuRow}
              onPress={() => { setVisionMenuOpen(false); if (screenActive) p.visionCtrl!.stopAll(); else void p.visionCtrl!.openScreenPicker('user_tap'); }}>
              <Ionicons name="desktop-outline" size={17} color={screenActive ? colors.accent : colors.text} />
              <Text style={[st.menuText, { color: screenActive ? colors.accent : colors.text }]}>{t(screenActive ? 'call.vision.stopScreen' : 'call.vision.shareScreen')}</Text>
            </Pressable>
            <Pressable testID="call-fs-vision-camera" accessibilityRole="button" style={st.menuRow}
              onPress={() => { setVisionMenuOpen(false); void p.visionCtrl!.toggleCamera('user_tap'); }}>
              <Ionicons name={cameraActive ? 'videocam' : 'videocam-outline'} size={17} color={cameraActive ? colors.accent : colors.text} />
              <Text style={[st.menuText, { color: cameraActive ? colors.accent : colors.text }]}>{t(cameraActive ? 'call.vision.cameraOff' : 'call.vision.cameraOn')}</Text>
            </Pressable>
          </View>
        )}

        {/* #6850: Pin manual confirmation / retake / stop action bar directly above the bottom hangup dock */}
        {hasConfirmOverlay && (
          <View testID="call-fs-confirm-bar" style={[st.actionCard, st.pinnedConfirmBar, compactConfirm && st.tightCard, { backgroundColor: colors.card, borderColor: colors.border }]}>
            <View style={st.inlineRow}>
              {p.stopping ? <>
                <Pressable testID="call-fs-stop-cancel" accessibilityRole="button" onPress={() => p.session?.cancelStop()}
                  style={[st.pill, { backgroundColor: colors.subtleFill }]}>
                  <Text style={[st.pillText, { color: colors.text }]}>{t('call.stopCancel')}</Text>
                </Pressable>
                <Pressable testID="call-fs-stop-confirm" accessibilityRole="button" disabled={p.busy} onPress={() => void p.session?.confirmStop()}
                  style={[st.pill, { borderColor: colors.failed, borderWidth: 1 }]}>
                  <Text style={[st.pillText, { color: colors.failed }]}>{t('call.stopTask')}</Text>
                </Pressable>
              </> : p.retaking ? (
                <Pressable testID="call-fs-retake-cancel" accessibilityRole="button" onPress={() => p.session?.cancelRetake()}
                  style={[st.pill, { backgroundColor: colors.subtleFill }]}>
                  <Text style={[st.pillText, { color: colors.text }]}>{t('call.retakeCancel')}</Text>
                </Pressable>
              ) : <>
                <Pressable testID="call-fs-discard" accessibilityRole="button" onPress={() => p.session?.dismiss()}
                  style={[st.pill, { backgroundColor: colors.subtleFill }]}>
                  <Text style={[st.pillText, { color: colors.text }]}>{t('call.discard')}</Text>
                </Pressable>
                <Pressable testID="call-fs-retake" accessibilityRole="button" disabled={p.busy || p.live.muted} onPress={() => p.session?.retake()}
                  style={[st.pill, { backgroundColor: colors.tonalBg }]}>
                  <Text style={[st.pillText, { color: colors.accent }]}>{t(width < 360 ? 'call.retakeShort' : 'call.retake')}</Text>
                </Pressable>
                {p.draftOnly ? (
                  <Pressable testID="call-fs-edit" accessibilityRole="button" onPress={p.onEditDraft}
                    style={[st.pill, { backgroundColor: colors.solidBrand }]}>
                    <Text style={[st.pillText, { color: colors.onSolid }]}>{t('call.toDraftShort')}</Text>
                  </Pressable>
                ) : <>
                  {p.canSteer && (
                    <Pressable testID="call-fs-steer" accessibilityRole="button" disabled={p.live.input !== 'listening' || confirmingSend} onPress={handleConfirmSteer}
                      style={[st.pill, { backgroundColor: colors.tonalBg, opacity: p.live.input !== 'listening' || confirmingSend ? 0.55 : 1 }]}>
                      <Ionicons name="add-circle-outline" size={16} color={colors.accent} />
                      <Text style={[st.pillText, { color: colors.accent }]}>{t('call.append')}</Text>
                    </Pressable>
                  )}
                  <Pressable testID="call-fs-send" accessibilityRole="button" disabled={p.live.input !== 'listening' || confirmingSend} onPress={handleConfirmSend}
                    style={[st.pill, { backgroundColor: colors.solidBrand, opacity: p.live.input !== 'listening' || confirmingSend ? 0.55 : 1 }]}>
                    <Ionicons name="arrow-up" size={16} color={colors.onSolid} />
                    <Text style={[st.pillText, { color: colors.onSolid }]}>{p.actionLabel}</Text>
                  </Pressable>
                </>}
              </>}
            </View>
          </View>
        )}

        {isLive && p.hold && <HeldMic live={p.live} session={p.session} />}
        {/* Bottom 64pt dock: Phone = 4 buttons; Desktop = 5 buttons (adds Vision 2-in-1). Single row 320-1920px. */}
        <View testID="call-fs-dock" style={[st.dock, p.desktop && st.dockDesktop]}>
          <DockDisc testID="call-fs-mute" discSize={discSize} icon={p.live.muted ? 'mic-off' : 'mic-outline'}
            active={p.live.muted} disabled={!isLive} label={t(p.live.muted ? 'chat.call.unmute' : 'chat.call.mute')}
            onPress={() => p.session?.mute()} />
          <DockDisc testID="call-fs-audio" discSize={discSize}
            icon={p.canTalk ? 'pause' : p.live.quiet ? 'volume-mute-outline' : 'volume-high-outline'}
            active={p.canTalk || p.live.quiet} disabled={!isLive}
            label={t(p.canTalk ? 'call.talkShort' : p.live.quiet ? 'call.unquiet' : 'call.quiet')}
            onPress={() => { if (p.canTalk) p.session?.talkNow(); else p.session?.setQuiet(!p.live.quiet); }} />
          <DockDisc testID="call-fs-tasks" discSize={discSize} icon="layers-outline"
            active={queueDrawerOpen} disabled={!isLive} badge={activeTaskCount}
            label={t('call.fullscreen.tasks')} onPress={() => p.session?.taskQueue.setQueueDrawerOpen(!queueDrawerOpen)} />
          {p.desktop && (
            <DockDisc testID="call-fs-vision" discSize={discSize} icon={cameraActive ? 'videocam' : 'desktop-outline'}
              active={visionActive || visionMenuOpen} disabled={!isLive || !p.desktopVisionEnabled || !p.visionCtrl}
              label={t('call.fullscreen.vision')} onPress={() => { setMoreOpen(false); setVisionMenuOpen(v => !v); }} />
          )}
          <DockDisc testID="call-fs-hangup" discSize={discSize} icon="call" end label={t('chat.call.end')} onPress={p.onEnd} />
        </View>
      </View>
    </Modal>
  );
}

const makeStyles = () => StyleSheet.create({
  screen: { flex: 1 },
  scroll: { flex: 1, minHeight: 0 },
  center: { justifyContent: 'center', alignItems: 'center' },
  topBar: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', minHeight: 44, gap: 8 },
  topBtn: { flexDirection: 'row', alignItems: 'center', gap: 5, minHeight: 38, paddingHorizontal: 11, borderRadius: radius.pill },
  topBtnText: { fontSize: 13, fontWeight: '600' },
  topCenter: { flex: 1, alignItems: 'center', justifyContent: 'center', minWidth: 0 },
  time: { fontSize: 14, fontVariant: ['tabular-nums'], fontWeight: '600' },
  topStatus: { fontSize: 12, fontWeight: '600', marginTop: 1 },
  iconBtn: { width: 38, height: 38, borderRadius: radius.pill, alignItems: 'center', justifyContent: 'center' },
  warnDot: { position: 'absolute', top: 6, right: 6, width: 7, height: 7, borderRadius: radius.pill },
  voicePopoverWrap: { position: 'absolute', top: 64, right: 16, left: 16, zIndex: 25, alignItems: 'flex-end' },
  popover: { position: 'absolute', top: 64, right: 16, zIndex: 20, minWidth: 220, borderRadius: radius.surface, borderWidth: StyleSheet.hairlineWidth, padding: 8, gap: 4 },
  visionPopover: { alignSelf: 'center', marginBottom: 8, minWidth: 200, borderRadius: radius.surface, borderWidth: StyleSheet.hairlineWidth, padding: 8, gap: 4 },
  menuRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 10, minHeight: 40, paddingHorizontal: 10 },
  menuText: { fontSize: 14, fontWeight: '500', flex: 1 },
  switchTrack: { width: 34, height: 20, borderRadius: radius.pill, padding: 2 },
  switchThumb: { width: 16, height: 16, borderRadius: radius.pill, backgroundColor: '#fff' },
  visionWrap: { marginTop: 6, width: '100%', maxWidth: 520, alignSelf: 'center' },
  visionOverlayWrap: { width: '100%', maxWidth: 520, marginTop: 8 },
  stage: { flexGrow: 1, justifyContent: 'center', alignItems: 'center', paddingHorizontal: 12, paddingVertical: 10, gap: 8 },
  tightStage: { gap: 4, paddingVertical: 4 },
  landscape: { flexDirection: 'row', paddingVertical: 0, gap: 16 },
  identity: { alignItems: 'center', maxWidth: '100%' },
  name: { fontSize: 28, fontWeight: '600', textAlign: 'center', maxWidth: '100%' },
  smallName: { fontSize: 20 },
  detail: { fontSize: 14, marginTop: 4, maxWidth: '100%' },
  smallWave: { transform: [{ scale: 0.64 }] },
  wave: { position: 'absolute', height: 30, borderRadius: radius.pill, paddingHorizontal: 11, flexDirection: 'row', alignItems: 'center', gap: 3 },
  backgroundInfo: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 5 },
  backgroundText: { fontSize: 12, lineHeight: 17, flexShrink: 1 },
  captionBox: { minHeight: 72, alignItems: 'center', maxWidth: 420, gap: 6, paddingHorizontal: 8 },
  sideCaption: { flex: 1, gap: 5 },
  words: { fontSize: 19, lineHeight: 28, fontWeight: '500', textAlign: 'center' },
  smallWords: { fontSize: 16, lineHeight: 22 },
  alert: { fontSize: 13, fontWeight: '500', textAlign: 'center' },
  actionCard: { width: '100%', maxWidth: 420, borderRadius: radius.surface, borderWidth: StyleSheet.hairlineWidth, padding: 12, gap: 10, alignItems: 'center' },
  pinnedConfirmBar: { alignSelf: 'center', flexShrink: 0, marginTop: 6 },
  meta: { fontSize: 12 },
  sideCard: { width: '50%' },
  tightCard: { padding: 8, gap: 4 },
  inlineRow: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'center', gap: 8 },
  pill: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 6, minHeight: 44, minWidth: 44, paddingHorizontal: 14, borderRadius: radius.pill },
  pillText: { fontSize: 14, fontWeight: '600' },
  dock: { flexDirection: 'row', flexWrap: 'nowrap', width: '100%', maxWidth: 380, alignSelf: 'center', justifyContent: 'space-between', paddingTop: 8, paddingBottom: 4 },
  dockDesktop: { maxWidth: 460 },
  control: { alignItems: 'center', flex: 1, minWidth: 0, gap: 7, paddingVertical: 4 },
  disc: { borderRadius: radius.pill, borderWidth: StyleSheet.hairlineWidth, alignItems: 'center', justifyContent: 'center' },
  hang: { transform: [{ rotate: '135deg' }] },
  badge: { position: 'absolute', top: -3, right: -3, minWidth: 20, height: 20, borderRadius: radius.pill, paddingHorizontal: 5, alignItems: 'center', justifyContent: 'center' },
  badgeText: { fontSize: 11, fontWeight: '600', fontVariant: ['tabular-nums'] },
  dockLabel: { fontSize: 12, textAlign: 'center' },
  mainWrap: { flex: 1, minHeight: 0 },
  splitWrap: { flexDirection: 'row', gap: 14, paddingTop: 6 },
  rightBoard: { flex: 1, maxWidth: 440, minHeight: 0, gap: 8 },
  rightVisionSlot: { width: '100%' },
  tabRow: { flexDirection: 'row', borderRadius: radius.control, padding: 3, gap: 4 },
  tabBtn: { flex: 1, minHeight: 32, borderRadius: radius.item, alignItems: 'center', justifyContent: 'center' },
  tabText: { fontSize: 12, fontWeight: '600' },
  drawerContainer: { flex: 1, minHeight: 0, gap: 8, paddingTop: 4 },
  drawerTop: { flex: 4, minHeight: 80, maxHeight: 118, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 12, paddingHorizontal: 8 },
  drawerTopMeta: { flex: 1, minWidth: 0, gap: 5 },
  drawerAlias: { fontSize: 17, fontWeight: '600' },
  drawerCaption: { fontSize: 14, lineHeight: 20 },
  miniCutBtn: { flexDirection: 'row', alignItems: 'center', alignSelf: 'flex-start', gap: 4, paddingHorizontal: 10, paddingVertical: 5, borderRadius: radius.pill },
  miniCutText: { fontSize: 12, fontWeight: '600' },
  drawerSheet: { flex: 6, minHeight: 0 },
});
let st = makeStyles();
onThemeChange(() => { st = makeStyles(); });
