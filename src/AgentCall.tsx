import { useEffect, useImperativeHandle, useLayoutEffect, useRef, useState, type ComponentProps, type ReactNode, type Ref } from 'react';
import { AccessibilityInfo, Animated, Linking, Platform, Pressable, ScrollView, StyleSheet, useWindowDimensions, View } from 'react-native';
import { Ionicons } from './icons';
import { useTranslation } from './i18n-react';
import { colors, mixHex, onThemeChange, radius } from './theme';
import { Text } from './ui-text';
import { uiScale } from './ui-scale';
import { fullTextTitleRef } from './full-text-title';
import { formatElapsed } from './voice-input-model';
import { useAgentCall, type CallProps } from './useAgentCall';
import { callAboutKey, callHint, canSummarizeCall, type CallExit } from './agent-call';
import { CallVisionController, INITIAL_VISION_STATE, isDesktopVisionAvailable, isTauriDesktopRuntime, type VisionState } from './call-vision';
import { createDesktopCallVisionBridge } from './call-vision-bridge';
import { CallVisionIndicator, CallVisionOverlay } from './CallVisionBar';
import { CallQueueBarCapsule } from './CallTaskQueueViews';
import { CallVoicePickerPanel, useCallVoicePickerState } from './CallVoicePicker';
import AgentCallFullscreen from './AgentCallFullscreen';
import type { CallSession } from './call-session';
import { CallCaption, canTalkNow } from './CallCaption';
import { HeldMic, PickupSwitch } from './CallPickup';
import { controlVoiceTask, createDashboardRequestId, fetchTaskInspection, recallTask } from './api';
import { getHubVoiceSnapshot } from './hub-voice';
import type { CallQueueItem, CallQueueViewMode } from './call-task-queue';
import './i18n-call';

type Icon = ComponentProps<typeof Ionicons>['name'];
// Allow two 44 pt rows and a readable line of transcript between them.
const stackedHeight = 144;
function Action({ id, title, icon, onPress, label, tone = 'normal', disabled = false, pulse, textOnly, expanded }: {
  id: string; title: string; icon: Icon; onPress(): void;
  label?: boolean | string; tone?: 'normal' | 'danger' | 'outline' | 'selected' | 'primary' | 'plain';
  disabled?: boolean; pulse?: Animated.Value; textOnly?: boolean; expanded?: boolean;
}) {
  const backgroundColor = tone === 'danger' ? colors.failed : tone === 'primary' ? colors.solidBrand :
    tone === 'selected' ? colors.tonalBg : tone === 'plain' || tone === 'outline' ? 'transparent' : colors.subtleFill;
  const color = tone === 'outline' ? colors.failed : tone === 'danger' || tone === 'primary' ? colors.onSolid :
    tone === 'selected' ? colors.accent : colors.text;
  const glyph = <Ionicons name={icon} size={label ? 16 : 19} color={color}
    style={icon === 'call' && tone === 'danger' ? s.hang : undefined} />;
  return (
    <Pressable testID={'call-' + id} accessibilityRole="button" accessibilityLabel={title}
      accessibilityState={{ disabled, expanded }} aria-expanded={expanded} disabled={disabled} onPress={onPress}
      ref={fullTextTitleRef(title)}
      style={({ pressed, hovered }: any) => [s.action, !!label && s.labeled, !!label && id === 'mic' && s.micAction,
        id === 'cut' && !!label && textOnly && s.compactCut,
        tone === 'outline' && { borderColor: colors.failed, borderWidth: 1 },
        { backgroundColor: tone === 'plain' && hovered && !disabled ? colors.rowHover : backgroundColor,
        opacity: disabled ? 0.45 : pressed ? 0.68 : hovered ? 0.84 : 1 }]}>
      {pulse ? <Animated.View testID="call-playback" style={{ opacity: pulse }}>{glyph}</Animated.View> : !textOnly && glyph}
      {label && <Text numberOfLines={1} style={[s.label, s.shrink, { color }]}>{label === true ? title : label}</Text>}
    </Pressable>
  );
}

function PhoneTaskSummary({ title, status, caption, queue, onPress }: {
  title?: string; status: string; caption: string; queue: ReactNode; onPress(): void;
}) {
  const { t } = useTranslation();
  const detail = caption === status ? '' : caption;
  return (
    <View style={[s.phoneTask, { backgroundColor: colors.subtleFill }]}>
      <View style={s.tight}>
        <Pressable accessibilityRole="button" testID="call-task" onPress={onPress}
          accessibilityLabel={[title, status, t('call.details')].filter(Boolean).join(', ')}
          style={({ pressed }) => [s.fill, s.tight, { minHeight: 44, backgroundColor: pressed ? colors.rowActive : 'transparent' }]}>
          <View style={[s.fill, s.tight]}>
            {!!title && <Text dense testID="call-task-subject" numberOfLines={2}
              style={[s.fill, s.phoneSubject, { color: colors.text }]}>{title}</Text>}
            <Text dense numberOfLines={2} style={[s.meta, { color: colors.accent }, title ? s.phoneStatus : s.fill]}>{status}</Text>
          </View>
          <Ionicons name="chevron-forward" size={13} color={colors.textSecondary} />
        </Pressable>
        {queue}
      </View>
      <CallCaption text={detail} style={[s.meta, { color: colors.textSecondary }]} />
    </View>
  );
}

function Timer({ since }: { since: number }) {
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, []);
  return <Text style={[s.time, { color: colors.textSecondary }]}>{formatElapsed(now - since)}</Text>;
}

// The session owns the deadline. This indicator may remount on rotation.
function SendProgress({ until }: { until: number }) {
  const [left] = useState(() => new Animated.Value(1));
  useEffect(() => {
    const duration = Math.max(0, until - Date.now());
    left.setValue(Math.min(1, duration / 1500));
    const motion = Animated.timing(left, { toValue: 0, duration, useNativeDriver: false, isInteraction: false });
    motion.start();
    return () => motion.stop();
  }, [left, until]);
  return <Animated.View pointerEvents="none" testID="call-countdown" style={{
    position: 'absolute', bottom: 0, left: 0, height: 2, backgroundColor: colors.accent,
    width: left.interpolate({ inputRange: [0, 1], outputRange: ['0%', '100%'] }),
  }} />;
}

// RN Web maps this subscription to prefers-reduced-motion. Start still until
// the platform has reported the preference, including on a newly opened call.
function useCallMotion(speaking: boolean) {
  const [reduced, setReduced] = useState(true);
  const [opacity] = useState(() => new Animated.Value(1));
  useEffect(() => {
    let active = true;
    const sub = AccessibilityInfo.addEventListener('reduceMotionChanged', setReduced);
    void AccessibilityInfo.isReduceMotionEnabled().then(v => { if (active) setReduced(v); }).catch(() => {});
    return () => { active = false; sub?.remove(); };
  }, []);
  useEffect(() => {
    if (!speaking || reduced) return;
    const fade = (toValue: number) => Animated.timing(opacity, {
      toValue, duration: 750, useNativeDriver: Platform.OS !== 'web', isInteraction: false,
    });
    const pulse = Animated.loop(Animated.sequence([fade(0.65), fade(1)]));
    pulse.start();
    return () => { pulse.stop(); opacity.setValue(1); };
  }, [speaking, reduced, opacity]);
  return { reduced, opacity };
}

// Real mic history. Idle and muted states must never animate.
function Level({ value }: { value: number }) {
  const [levels, setLevels] = useState<number[]>(() => Array(9).fill(0));
  useEffect(() => {
    if (value > 0) setLevels(prev => [...prev.slice(1), value]);
    else setLevels(Array(9).fill(0));
  }, [value]);
  return <View style={s.wave} accessible={false}>
    {levels.map((v, i) => <View key={i} style={{ height: 3 + Math.min(15, Math.round(v * 24)),
      width: 3, borderRadius: radius.inline, backgroundColor: colors.accent, opacity: 0.36 + i * 0.08 }} />)}
  </View>;
}

export function CallOutcome({ state }: { state: CallExit['state'] }) {
  const { t } = useTranslation();
  const icon = state === 'reply' ? 'chatbubble-ellipses-outline' : state === 'unverified' ? 'help-circle-outline' :
    state === 'working' ? 'pulse-outline' : state === 'ended' ? 'stop-circle-outline' : 'time-outline';
  return (
    <View testID="call-outcome" accessibilityLiveRegion="polite" style={[s.tight, s.outcome, { backgroundColor: colors.tonalBg }]}>
      <Ionicons name={icon} size={16} color={colors.accent} />
      <Text style={[s.meta, s.shrink, { color: colors.text }]}>{t('call.exit.' + state)}</Text>
    </View>
  );
}

// A handoff across the two-pane breakpoint remounts this view, but the
// session and its queue survive. Only the first host seeds the view mode.
const initializedViews = new WeakSet<CallSession>();

export default function AgentCall(props: CallProps & {
  endRef: Ref<() => void>;
  videoRequested?: boolean;
  onVideoHandled?: () => void;
  runtime?: string | null;
  model?: string;
  onLocateTask?: (taskId: string) => void;
  onOpenTargetChat?: (targetAlias: string) => void;
}) {
  const { t } = useTranslation();
  const c = useAgentCall(props);
  const { stage, live, session } = c;
  const [beforeStart, setBeforeStart] = useState(false);
  const [viewMode, setViewModeState] = useState<CallQueueViewMode>(() => (props.desktop ? 'bar' : 'fullscreen'));
  const manual = session ? live.manual : beforeStart;
  const [holdAtStart, setHoldAtStart] = useState(false);
  const hold = session ? !!live.pushToTalk : holdAtStart;
  const toggleHold = () => {
    if (live.input === 'sending') return;
    session?.setPushToTalk(!hold);
    setHoldAtStart(!hold);
  };
  const switchViewMode = (next: CallQueueViewMode) => {
    setViewModeState(next);
    session?.taskQueue.setViewMode(next);
  };
  useLayoutEffect(() => {
    if (!session) return;
    if (!initializedViews.has(session)) {
      initializedViews.add(session);
      session.taskQueue.setViewMode(viewMode);
    } else {
      setViewModeState(session.taskQueue.getSnapshot().viewMode);
    }
  }, [session, live.taskQueue?.viewMode]);
  useEffect(() => {
    if (props.videoRequested && !props.desktop) switchViewMode('fullscreen');
  }, [props.videoRequested]);
  const { collapsed, onCollapse: collapse } = props;
  const desktopVisionEnabled = isDesktopVisionAvailable(props.desktop);
  const visionRef = useRef<CallVisionController | null>(null);
  if (desktopVisionEnabled && !visionRef.current) {
    visionRef.current = new CallVisionController();
  }
  const [visionState, setVisionState] = useState<VisionState>(INITIAL_VISION_STATE);
  useEffect(() => {
    const ctrl = visionRef.current;
    if (!ctrl) return;
    setVisionState(ctrl.snapshot);
    return ctrl.subscribe(setVisionState);
  }, [desktopVisionEnabled]);
  const visionBridgeRef = useRef<(ReturnType<typeof createDesktopCallVisionBridge>) | null>(null);
  useEffect(() => {
    const ctrl = visionRef.current;
    if (!desktopVisionEnabled) return; // Native preview owns its session binding.
    if (!ctrl || stage !== 'live' || !session || !c.nodeId) {
      session?.setVision(undefined);
      visionBridgeRef.current?.dispose();
      visionBridgeRef.current = null;
      return;
    }
    const bridge = createDesktopCallVisionBridge(props.cfg, c.nodeId, ctrl);
    visionBridgeRef.current = bridge;
    session.setVision(bridge);
    return () => {
      session.setVision(undefined);
      bridge.dispose();
      if (visionBridgeRef.current === bridge) visionBridgeRef.current = null;
    };
  }, [desktopVisionEnabled, stage, session, c.nodeId, props.cfg.serverUrl, props.cfg.token, props.cfg.networkId, props.cfg.profileId]);
  useEffect(() => {
    if (!desktopVisionEnabled || stage !== 'live') {
      visionRef.current?.stopAll();
    }
  }, [desktopVisionEnabled, stage, props.alias, props.nodeId]);
  useEffect(() => {
    if (!desktopVisionEnabled || Platform.OS !== 'web' || typeof document === 'undefined' || typeof window === 'undefined') {
      return;
    }
    const onHidden = () => {
      if (document.visibilityState !== 'hidden') return;
      // Never stop the voice call, and never stop Tauri desktop screen/camera sharing when
      // switching windows or minimizing to the tray. Only pause camera capture in non-Tauri browser tabs.
      if (isTauriDesktopRuntime()) return;
      if (visionRef.current?.snapshot.activeKind === 'camera') {
        visionRef.current.stopAll();
      }
    };
    const onUnload = () => { visionRef.current?.stopAll(); };
    document.addEventListener('visibilitychange', onHidden);
    window.addEventListener('pagehide', onUnload);
    window.addEventListener('beforeunload', onUnload);
    return () => {
      document.removeEventListener('visibilitychange', onHidden);
      window.removeEventListener('pagehide', onUnload);
      window.removeEventListener('beforeunload', onUnload);
    };
  }, [desktopVisionEnabled]);
  useEffect(() => () => {
    visionBridgeRef.current?.dispose();
    visionBridgeRef.current = null;
    visionRef.current?.dispose();
    visionRef.current = null;
  }, []);
  const endCall = () => {
    visionBridgeRef.current?.dispose();
    visionBridgeRef.current = null;
    visionRef.current?.stopAll();
    c.end();
  };
  // ChatScreen handles Escape in capture. The fullscreen view handles its own
  // Escape (close menu, task drawer or minimize), so it must not hang up too.
  useImperativeHandle(props.endRef, () => () => { if (viewMode === 'bar') endCall(); });
  const [{ width, height: panelHeight }, setPanelSize] = useState({ width: 0, height: 0 });
  const { height } = useWindowDimensions();
  const wide = props.desktop && width >= 610;
  const narrow = width <= 375;
  const short = height < 480;
  const phone = !props.desktop && !short && width > 0 && width < 610;
  const [optionsOpen, setOptionsOpen] = useState(false);
  const [barVoiceOpen, setBarVoiceOpen] = useState(false);
  const voicePicker = useCallVoicePickerState({
    hasTeamTts: Boolean(getHubVoiceSnapshot().speech?.tts),
    teamTtsLabel: c.speech?.output,
  });
  const ready = stage === 'ready';
  const wait = stage === 'checking' || stage === 'connecting';
  const setup = stage === 'needAsr';
  const primary = ready ? 'call.start' : setup && props.onSettings ? 'call.setup' : stage === 'closed' ? 'call.resume' : 'call.retry';
  const help = ready ? 'call.about' : setup ? 'call.setupHelp' : stage === 'targetError' ? 'call.targetHelp' :
    stage === 'inUse' ? 'call.inUseHelp' : stage === 'closed' ? 'call.closedHelp' : 'call.micHelp';
  const title = stage === 'connecting' ? 'chat.call.connecting' : 'call.' + stage;
  const playing = live.output !== 'idle';
  const speaking = live.output === 'speaking';
  const thinking = !!live.thinking && !playing && live.input === 'listening';
  const motion = useCallMotion(speaking);
  const canTalk = canTalkNow(live);
  const smallCut = !wide || width < 760 || collapsed || uiScale().fontMultiplier > 1.2;
  const level = live.input === 'capturing' && !live.muted && !playing && !motion.reduced ? c.level : 0;
  const micStatus = live.muted ? 'chat.call.muted' : live.holding ? 'call.capturing' :
    hold && live.pending && !live.retake && live.input === 'listening' ? 'call.holdReview' :
    hold && live.input === 'listening' ? 'call.holdIdle' : live.input === 'listening' ? 'chat.call.listening' : 'call.' + live.input;
  const retaking = live.retake === 'active';
  const status = speaking && !hold && live.handsFree && canTalk && width >= 375 ? 'call.speakOver' :
    speaking ? 'chat.call.speaking' : playing ? 'call.buffering' :
    thinking ? 'call.stage.thinking' :
    retaking && live.input !== 'recognizing' ? 'call.retaking' : micStatus;
  const stopping = !!live.stopTarget;
  const pending = !!live.pending && !stopping && live.input !== 'sending';
  const draftOnly = !session?.canConfirm();
  const busy = live.input !== 'listening';
  const steerable = !!session?.tasks.controls(live.task);
  const canStop = steerable && !busy;
  const running = !!live.task && !live.task.terminal;
  const append = !!session?.steerTarget();
  const canSteer = !append && !!session?.explicitSteerTarget();
  const hint = callHint(live, !draftOnly, pending ? append : steerable);
  const action = live.sendAt ? t(append ? 'call.appendNow' : 'call.sendNow') : t(append ? 'call.append' : 'call.send');
  const inlineHint = width >= 460 && !!hint;
  const showTranscript = !stopping && (pending || !!live.heard);
  // Keep the transcript and every decision visible. Only secondary controls
  // move behind the options button while the user is free to keep talking.
  const canCondense = phone && canSummarizeCall(live);
  const concise = canCondense && !optionsOpen;
  // An explicit tap opens the scrollable detail. Keep room for the transcript
  // and action row when confirmation or a retake takes over instead.
  const taskLines = canCondense && optionsOpen ? undefined : stopping || !wide ? 2 : 1;
  const showLastHeard = !concise && !stopping && !showTranscript && !live.task && !!live.lastHeard;
  const showOptions = canCondense && !playing;
  const desktopBar = props.desktop && !short;
  const audioTone = phone || desktopBar ? 'plain' : 'normal';
  const showAudioSettings = desktopBar && !pending && !stopping && !showTranscript;
  const toolbarTight = desktopBar && width < 410;
  const showVoice = !concise && !pending && !stopping && (!desktopBar || (showAudioSettings && optionsOpen));
  const showSignal = desktopBar && width >= 680;
  const queueInHeader = collapsed ? desktopBar && width >= 820 : !!live.task && short && width >= 460;
  const embedQueue = queueInHeader || (!collapsed && !!live.task);
  const queueStyle = embedQueue ? (wide && !queueInHeader ? 'label' : 'icon') : undefined;
  const queue = live.taskQueue && live.taskQueue.items.length > 0 ? (
    <CallQueueBarCapsule snapshot={live.taskQueue} compact={queueStyle}
      onPress={() => {
        session?.taskQueue.setQueueDrawerOpen(true);
        switchViewMode('fullscreen');
      }} />
  ) : null;
  const phoneTimerInline = width >= 410 && uiScale().fontMultiplier <= 1.15;
  const captionText = hint ? t(hint, { action }) : live.caption;
  // A multiline draft can leave less room than the window size suggests. Let the
  // transcript share a row with the bottom actions instead of shrinking it away.
  const beside = short && width >= 460 && panelHeight < stackedHeight && !collapsed &&
    (pending || ((running || stopping) && !!live.taskTitle));
  // Leave space for a two-line hint (or the transcript in a short window).
  // Drop redundant icons before shortening labels, keeping all targets 44pt.
  const actionWidth = beside ? 0 : (width - (width >= 460 ? 180 : 0) - (wide ? 54 : 0)) /
    Math.max(1, uiScale().fontMultiplier);
  const editLabel = actionWidth >= 550 || (draftOnly && actionWidth >= 400) ||
    ((draftOnly || actionWidth >= 370) && t('call.toDraftShort'));
  const split = short && width >= (beside ? 640 : 460) && !!live.task && showTranscript;
  const compactText = beside || (split && width < 560);
  const route = live.device || (wide ? c.speech?.output : undefined);
  const foreground = { color: colors.text };
  const secondary = { color: colors.textSecondary };
  const chip = { backgroundColor: colors.tonalBg };
  const systemSettings = stage === 'unsupported' && (Platform.OS === 'ios' || Platform.OS === 'android');
  const compactSetup = ready && short;
  const about = ready && hold ? t('call.holdHint') : t(ready ? callAboutKey({
    canSend: !!c.speech?.canSend,
    canRealtime: c.speech?.canRealtime,
    manual,
    compact: compactSetup,
  }) : help, { name: props.alias });
  const pickup = <PickupSwitch enabled={hold} toggle={toggleHold} disabled={live.input === 'sending'} />;
  const confirmation = !hold && c.speech?.canSend && (
    <Pressable testID="call-manual" accessibilityRole="switch" accessibilityLabel={t('call.manual')}
      accessibilityState={{ checked: manual }} aria-checked={manual} style={[s.tight, { minHeight: 44 }]}
      onPress={() => { setBeforeStart(!manual); session?.setManual(!manual); }}>
      <Text numberOfLines={1} style={[s.phoneSubject, s.shrink, foreground]}>{t(short || (running && actionWidth < 420) || (phone && stage === 'live') ? 'call.manualShort' : 'call.manual')}</Text>
      <View style={[s.switchTrack, { backgroundColor: manual ? colors.solidBrand : colors.textMuted,
        alignItems: manual ? 'flex-end' : 'flex-start' }]}>
        <View style={s.switchThumb} />
      </View>
    </Pressable>
  );
  const close = <Action id="close" title={t('chat.call.close')} tone="plain" icon="close-outline" onPress={endCall} />;
  const visionCtrl = desktopVisionEnabled ? visionRef.current : null;
  const screenActive = visionState.activeKind === 'screen' || visionState.activeKind === 'window';
  const cameraActive = visionState.activeKind === 'camera';
  const showVisionToolbar = desktopVisionEnabled && !!visionCtrl && stage === 'live' && wide;
  const showVisionInlineButtons = desktopVisionEnabled && !!visionCtrl && stage === 'live' && !showVisionToolbar && !short;
  const visionButtons = visionCtrl ? <>
    <Action
      id="vision-screen"
      icon="desktop-outline"
      title={t(screenActive ? 'call.vision.stopScreen' : 'call.vision.shareScreen')}
      tone={screenActive || visionState.pickerOpen ? 'selected' : audioTone}
      onPress={() => {
        if (screenActive) visionCtrl.stopAll();
        else if (visionState.pickerOpen) visionCtrl.closeScreenPicker();
        else {
          if (collapsed) collapse(false);
          void visionCtrl.openScreenPicker('user_tap');
        }
      }}
    />
    <Action
      id="vision-camera"
      icon={cameraActive ? 'videocam' : 'videocam-outline'}
      title={t(cameraActive ? 'call.vision.cameraOff' : 'call.vision.cameraOn')}
      tone={cameraActive ? 'selected' : audioTone}
      onPress={() => {
        if (!cameraActive && collapsed) collapse(false);
        void visionCtrl.toggleCamera('user_tap');
      }}
    />
  </> : null;
  const inFooter = inlineHint || (desktopBar && width >= 460 && (!playing || running || !!live.uncertain));
  const caption = <CallCaption text={captionText} fill={inFooter} leading={desktopBar}
    ink={desktopBar ? colors.textSecondary : colors.text}
    style={desktopBar && !pending && !stopping ? [s.caption, secondary] : [s.body, foreground]} />;
  const mode = hold ? t('call.hold') : manual ? t('call.manualShort') : c.speech?.canSend ? t('call.autoSend') : '';
  const pickingVoice = showVoice && barVoiceOpen;
  useEffect(() => {
    if (barVoiceOpen && (!showVoice || collapsed || viewMode !== 'bar')) {
      voicePicker.stopPreview();
      setBarVoiceOpen(false);
    }
  }, [barVoiceOpen, showVoice, collapsed, viewMode, voicePicker.stopPreview]);
  const devices = [live.mic || t('call.device'), route].filter(Boolean).join(' · ');
  const visionNoticeText = live.visionNotice ||
    (visionState.activeKind && c.speech?.canHubVision === false && visionBridgeRef.current?.canLocalVision?.() !== true
      ? t('call.vision.hubUnsupported') : null);
  const expandBtn = (
    <Action id="expand-fullscreen" icon="expand-outline" tone={props.desktop && stage !== 'live' ? 'selected' : 'plain'}
      label={props.desktop && (stage === 'live' ? width >= 820 : width >= 380) && t('voice.expand')}
      title={t('call.fullscreen.expand')} onPress={() => switchViewMode('fullscreen')} />
  );
  const stopQueueTask = async (item: CallQueueItem): Promise<boolean> => {
    if (item.direction !== 'inbound' || !item.taskId) return false;
    let stopped = false;
    if (item.status === 'working' && c.nodeId) {
      const inspected = await fetchTaskInspection(props.cfg, item.taskId).catch(() => ({ task: null, diagnostic: null }));
      const turnId = inspected.task?.turn_id;
      const threadId = inspected.task?.thread_id;
      if (turnId && threadId) {
        const res = await controlVoiceTask(props.cfg, {
          task_id: item.taskId,
          node_id: c.nodeId,
          thread_id: threadId,
          turn_id: turnId,
          operation: 'interrupt',
          request_id: createDashboardRequestId(),
          text: '',
        }, new AbortController().signal).catch(() => 'unknown' as const);
        if (res === 'applied') stopped = true;
      }
    }
    if (!stopped) {
      const recalled = await recallTask(props.cfg, item.taskId).catch(() => ({ ok: false as const }));
      if (recalled.ok) stopped = true;
    }
    if (stopped) {
      session?.taskQueue.ingestTaskCompleted(item.taskId, 'cancelled');
      props.onRefresh();
    }
    void session?.taskQueue.reconcileNow();
    return stopped;
  };
  const locateQueueTask = (taskId: string) => {
    switchViewMode('bar');
    props.onLocateTask?.(taskId);
  };
  const openQueueTargetChat = (targetAlias: string) => {
    switchViewMode('bar');
    props.onOpenTargetChat?.(targetAlias);
  };
  if (viewMode === 'fullscreen') {
    return (
      <AgentCallFullscreen
        videoRequested={props.videoRequested} onVideoHandled={props.onVideoHandled}
        cfg={props.cfg} mobileVideoBlocked={!c.speech?.canSend ? t('call.legacy') :
          !live.realtime && c.speech.canRealtime && !c.speech.canHubVision ? t('call.video.upgrade') : undefined}
        desktop={props.desktop} alias={props.alias} runtime={props.runtime} model={props.model}
        stage={stage} live={live} session={session} level={level} statusKey={status}
        captionText={captionText} about={about} titleKey={title} primaryKey={primary}
        hold={hold} onToggleHold={toggleHold}
        manual={manual} canSend={!!c.speech?.canSend} speechInput={c.speech?.input} speechOutput={c.speech?.output}
        systemSettings={systemSettings} hasSettings={!!props.onSettings} actionLabel={action}
        pending={pending} retaking={retaking} stopping={stopping} draftOnly={draftOnly} canSteer={canSteer} busy={busy}
        playing={playing} speaking={speaking} canTalk={canTalk}
        desktopVisionEnabled={desktopVisionEnabled} visionCtrl={visionCtrl} visionState={visionState}
        visionNotice={visionNoticeText} localVisionActive={visionBridgeRef.current?.canLocalVision?.() === true}
        onMinimize={() => { props.onVideoHandled?.(); switchViewMode('bar'); }} onEnd={endCall} onStart={() => void c.start(manual, hold)}
        onRetry={c.retry} onSettings={c.settings}
        onToggleManual={() => { setBeforeStart(!manual); session?.setManual(!manual); }}
        onEditDraft={c.edit}
        onStopTask={stopQueueTask}
        onLocateTask={locateQueueTask}
        onOpenTargetChat={openQueueTargetChat}
        voicePicker={voicePicker}
      />
    );
  }
  return (
    <View testID="agent-call" onLayout={e => setPanelSize(e.nativeEvent.layout)}
      style={[{ maxHeight: Math.max(160, height - 174), flexShrink: 1,
        backgroundColor: mixHex(colors.card, colors.tonalBg, 0.18), borderColor: colors.border,
        borderBottomWidth: StyleSheet.hairlineWidth }, stage === 'live' && [
          s.surface, wide && s.wide, desktopBar && s.desktopBar, narrow && s.narrow, (short || collapsed) && s.compact,
          beside && s.beside, phone && s.phone,
        ]]}>
      {stage !== 'live' ? <ScrollView keyboardShouldPersistTaps="handled" bounces={false}
        contentContainerStyle={[s.surface, wide && s.wide, narrow && s.narrow, compactSetup && s.compact]}>
        <View style={s.row}>
          {compactSetup ? <Text testID="call-about" style={[s.body, foreground, s.fill]}>{about}</Text> : <>
            <View style={[s.badge, chip]}>
              <Ionicons name={setup ? 'mic-outline' : wait ? 'radio-outline' : 'call-outline'} size={20} color={colors.accent} />
            </View>
            <View style={s.fill}>
              <Text style={[s.title, foreground]} numberOfLines={1} accessibilityLiveRegion="polite">
                {ready ? props.alias : t(title)}
              </Text>
              {ready && <Text style={[s.meta, secondary]} numberOfLines={1}>{t('call.title')}</Text>}
            </View>
          </>}
          {expandBtn}
          {close}
        </View>
        {!wait && <View style={[s.intro, wide && !short && s.indent]}>
          {!compactSetup && <Text testID="call-about" style={[s.body, secondary]}>{about}</Text>}
          {ready && <View style={[s.row, s.wrap, wide && s.settings]}>{pickup}{!short && confirmation}</View>}
          <View style={[s.actions, !ready && s.wrap]}>
            {compactSetup && confirmation}
            {ready && <View style={[s.sources, s.fill]}>
              <Text numberOfLines={1} style={[s.meta, secondary, s.source]}>{t('call.input')} · {c.speech?.input}</Text>
              <Text numberOfLines={1} style={[s.meta, secondary, s.source]}>{t('call.output')} · {c.speech?.output}</Text>
            </View>}
            {systemSettings && <Action id="permissions" label icon="settings-outline" title={t('call.permissions')}
              onPress={() => void Linking.openSettings().catch(() => {})} />}
            {ready && props.onSettings && <Action id="settings" icon="options-outline" title={t('call.setup')} onPress={c.settings} />}
            <Action id={ready ? 'start' : setup && props.onSettings ? 'setup' : 'retry'} label tone="primary"
              icon={ready ? 'call' : setup && props.onSettings ? 'options-outline' : 'refresh'}
              title={t(primary)} onPress={ready ? () => void c.start(manual, hold) : setup && props.onSettings ? c.settings : c.retry} />
          </View>
        </View>}
      </ScrollView> : <>
        <View style={[s.row, (phone || narrow || beside) && s.closeGap]}>
          <Pressable accessibilityRole="button" testID="call-toggle"
            accessibilityLabel={t(collapsed ? 'call.expand' : 'call.collapse')} accessibilityState={{ expanded: !collapsed }} aria-expanded={!collapsed}
            onPress={() => { setOptionsOpen(false); collapse(!collapsed); }} style={[s.row, s.fill, beside && s.smallStatus]}>
            {phone ? <View style={[s.fill, s.phoneTitle]}>
              <View style={[s.tight, narrow && s.closeGap]}>
                <View style={[s.indicator, { backgroundColor: live.muted ? colors.textMuted : playing ? colors.accent : colors.running }]} />
                <Text style={[s.smallTitle, s.shrink, foreground, s.strong]} numberOfLines={2}>{t(status)}</Text>
                {phoneTimerInline && (live.input === 'capturing' ? <Level value={level} /> : <Timer since={live.since} />)}
                <Ionicons name={collapsed ? 'chevron-down' : 'chevron-up'} size={12} color={colors.textSecondary} />
              </View>
              {!phoneTimerInline && <View style={s.tight}>
                <Timer since={live.since} />
                {live.input === 'capturing' && <Level value={level} />}
              </View>}
              {live.androidBackground && <Text testID="call-android-background-brief" numberOfLines={1} style={[s.meta, secondary]}>
                {t(live.androidBackground === 'foreground' ? 'call.foregroundShort' : 'call.backgroundShort')}
              </Text>}
            </View> : <>
              {showSignal ? (
                <View style={[s.signal, { backgroundColor: live.muted ? colors.subtleFill : colors.tonalBg }]}>
                  {live.input === 'capturing' && !live.muted && !playing && !motion.reduced ? <Level value={level} /> :
                    <Ionicons name={live.muted ? 'mic-off-outline' : playing ? 'volume-high-outline' : 'mic-outline'}
                      size={21} color={live.muted ? colors.textMuted : colors.accent} />}
                </View>
              ) : wide && !desktopBar && <Level value={level} />}
              <View style={s.fill}>
                <View style={[s.tight, narrow && s.closeGap]}>
                  <Text testID="call-current-state" dense style={[s.title, foreground, s.shrink, (narrow || toolbarTight) && s.smallTitle]}
                    numberOfLines={narrow || toolbarTight ? 2 : 1}>{t(status)}</Text>
                  {showSignal && <Timer since={live.since} />}
                  <Ionicons name={collapsed ? 'chevron-down' : 'chevron-up'} size={12} color={colors.textMuted} />
                </View>
                {showSignal ? (
                  <Text ref={fullTextTitleRef(devices)} numberOfLines={1} style={[s.meta, secondary]}>
                    {[mode, devices].filter(Boolean).join(' · ')}
                  </Text>
                ) : <View style={s.tight}>
                  <Timer since={live.since} />
                  {(!wide || desktopBar) && (desktopBar && mode && live.input !== 'capturing' ?
                    <Text dense numberOfLines={1} style={[s.meta, s.shrink, secondary]}>{mode}</Text> : <Level value={level} />)}
                  {wide && !desktopBar && <Text numberOfLines={1} style={[s.meta, secondary, s.shrink]}>{devices}</Text>}
                </View>}
              </View>
            </>}
          </Pressable>
          {beside && inlineHint && caption}
          <View style={[s.tools, (narrow || beside) && s.closeGap, (phone || desktopBar) && s.phoneTools]}>
            {showOptions && <Action id="options" icon="options-outline" expanded={optionsOpen && !collapsed}
              title={t('call.options')} tone={optionsOpen && !collapsed ? 'selected' : 'plain'}
              onPress={() => { setOptionsOpen(collapsed || !optionsOpen); if (collapsed) collapse(false); }} />}
            {queueInHeader && queue}
            {(!toolbarTight || !showAudioSettings) && expandBtn}
            {showVisionToolbar && visionButtons}
            {showAudioSettings && <Action id="audio-options" title={t('call.options')} icon="options-outline"
              expanded={optionsOpen && !collapsed} tone={optionsOpen && !collapsed ? 'selected' : 'plain'}
              label={width >= 920}
              onPress={() => {
                setOptionsOpen(collapsed || !optionsOpen);
                if (collapsed) collapse(false);
              }} />}
            {desktopBar && wide && <View style={[s.divider, { backgroundColor: colors.border }]} />}
            {(!phone || playing) && <Action id="cut" icon="pause" title={t(canTalk ? 'call.talkNow' : 'call.pause')} disabled={!playing}
              label={canTalk && (smallCut ? t('call.talkShort') : true)} textOnly={smallCut && canTalk}
              tone={playing ? 'selected' : audioTone} onPress={() => session?.talkNow()} />}
            <Action id="mic" icon={live.muted ? 'mic-off' : 'mic-outline'} label={wide && width >= 720}
              title={t(live.muted ? 'chat.call.unmute' : 'chat.call.mute')} tone={live.muted ? 'selected' : audioTone}
              onPress={() => session?.mute()} />
            <Action id="speaker" icon={live.quiet ? 'volume-mute-outline' : speaking ? 'volume-high' : 'volume-high-outline'}
              pulse={speaking ? motion.opacity : undefined}
              title={t(live.quiet ? 'call.unquiet' : 'call.quiet')} tone={live.quiet || speaking ? 'selected' : audioTone}
              onPress={() => session?.setQuiet(!live.quiet)} />
            <Action id="hangup" icon="call" tone="danger" title={t('chat.call.end')} onPress={endCall} />
          </View>
        </View>
        {hold && <HeldMic session={session} live={live} />}
        {!embedQueue && queue}
        {desktopVisionEnabled && visionCtrl && visionState.activeKind && (
          <CallVisionIndicator
            state={visionState}
            controller={visionCtrl}
            localVisionActive={visionBridgeRef.current?.canLocalVision?.() === true}
          />
        )}
        {!collapsed && <View style={[s.content, (phone || short) && s.closeGap, beside && s.sideRow]}>
          <ScrollView testID="call-details" keyboardShouldPersistTaps="handled" bounces={false}
            style={[s.scroll, beside && s.sideText]}
            contentContainerStyle={[s.details, (phone || short) && s.closeGap]}>
            {!desktopBar && !concise && !stopping && !pending && !short && !wide && pickup}
            {!pickingVoice && (showVisionInlineButtons || toolbarTight) && (!desktopBar || (optionsOpen && showAudioSettings)) && <View style={s.tools}>
              {toolbarTight && expandBtn}{showVisionInlineButtons && visionButtons}
            </View>}
            {desktopVisionEnabled && visionCtrl && (
              <CallVisionOverlay
                state={visionState}
                controller={visionCtrl}
                notice={
                  live.visionNotice ||
                  (visionState.activeKind &&
                  c.speech?.canHubVision === false &&
                  visionBridgeRef.current?.canLocalVision?.() !== true
                    ? t('call.vision.hubUnsupported')
                    : null)
                }
              />
            )}
            {showVoice && !pickingVoice && <View style={desktopBar && s.settingsRow}>
              <Pressable testID="call-bar-voice-entry" accessibilityRole="button"
                onPress={() => setBarVoiceOpen(true)}
                style={({ pressed }) => [s.tight, s.voiceRow, desktopBar && s.settingsVoice,
                  { backgroundColor: colors.subtleFill, opacity: pressed ? 0.76 : 1 }]}>
                <Ionicons name="musical-notes-outline" size={14} color={voicePicker.summary.showDoubao403Notice ? colors.blocked : colors.accent} />
                <Text numberOfLines={1} style={[s.meta, foreground, s.fill]}>
                  {`${t('call.voicePicker.label')} · ${voicePicker.summary.activeVoiceLabel}`}
                </Text>
                <Ionicons name="chevron-down" size={13} color={colors.textSecondary} />
              </Pressable>
              {desktopBar && <View style={[s.tight, s.wrap, s.settings]}>{pickup}{confirmation}</View>}
            </View>}
            {pickingVoice && (
              <CallVoicePickerPanel
                state={voicePicker}
                hasSettings={!!props.onSettings}
                onOpenSettings={c.settings}
                onClose={() => setBarVoiceOpen(false)}
              />
            )}
            {showVoice && !pickingVoice && !showSignal && !!route && <View style={s.tight}>
              <Ionicons name="headset-outline" size={14} color={colors.textSecondary} />
              <Text numberOfLines={1} style={[s.meta, secondary, s.shrink]}>{t('call.route')} · {route}</Text>
            </View>}
            {(live.task || showTranscript || showLastHeard) && <View style={[s.details, beside && s.reviewFirst, split && s.columns]}>
              {live.task && (concise ? <PhoneTaskSummary title={live.taskTitle} status={live.task.status}
                queue={embedQueue && queue} caption={captionText} onPress={() => setOptionsOpen(true)} /> : <View style={[s.tight, s.task, short && s.shortCard, split && s.taskColumn,
                desktopBar && s.desktopTask,
                phone || desktopBar ? { backgroundColor: colors.subtleFill, borderWidth: 0 } :
                  { backgroundColor: colors.card, borderColor: colors.border }]} testID="call-task">
                <View style={s.fill}>
                  {!!live.taskTitle && <Text testID="call-task-subject" style={[s.label, compactText && s.compactText, foreground]}
                    numberOfLines={taskLines}>{live.taskTitle}</Text>}
                  <View style={s.tight}>
                    <Ionicons name={live.task.terminal ? 'chatbubble-ellipses-outline' : 'time-outline'} size={14} color={colors.accent} />
                    <Text numberOfLines={2} style={[s.meta, secondary, s.shrink]}>{live.task.status}</Text>
                    {!!live.task.attachments?.length && (
                      <Ionicons name="image-outline" size={13} color={colors.accent} />
                    )}
                    <Text style={[s.time, secondary]}>{live.task.time}</Text>
                  </View>
                </View>
                {embedQueue && !queueInHeader && queue}
                {canStop && !pending && !stopping && <Action id="stop-task" icon="stop-circle-outline" label={width >= 490 || !embedQueue} tone="plain"
                  title={t('call.stopTask')} onPress={() => session?.requestStop(live.task)} />}
              </View>)}
              {showTranscript && <View testID="call-transcript"
                style={[s.transcript, short && s.shortCard, beside && s.sideTranscript, split && s.fill, { backgroundColor: colors.card }]}>
                {(!beside || draftOnly || !!live.heard) && <Text style={[s.meta, { color: colors.accent }]}>
                  {t(live.heard ? 'call.capturing' : retaking ? 'call.retakeOriginal' :
                    draftOnly ? 'call.blocked' : append ? 'call.supplement' : live.followUp !== undefined ? 'call.nextTask' : 'call.next')}
                </Text>}
                <Text style={[s.body, compactText && s.compactText, foreground]} selectable>{live.heard || live.pending}</Text>
                {!!live.sendAt && !motion.reduced && <SendProgress until={live.sendAt} />}
              </View>}
              {showLastHeard && <View testID="call-last-heard"
                style={[s.transcript, short && s.shortCard, beside && s.sideTranscript, { backgroundColor: colors.card }]}>
                <Text style={[s.meta, secondary]}>{t('call.lastHeard')}</Text>
                <Text style={[s.body, compactText && s.compactText, foreground]} numberOfLines={3} selectable>{live.lastHeard}</Text>
              </View>}
            </View>}
            {live.playbackFailed && (
              <View testID="call-playback-error" accessibilityRole="alert" style={[s.tight, s.playbackAlert, { backgroundColor: colors.subtleFill }]}>
                <Ionicons name="volume-mute-outline" size={14} color={colors.failed} />
                <Text style={[s.meta, s.fill, { color: colors.failed }]}>{t('call.playbackError')}</Text>
              </View>
            )}
            {concise ? !live.task && <CallCaption text={captionText} style={[s.phoneCaption, secondary]} /> : !inFooter && caption}
          </ScrollView>
          {!concise && (stopping || pending || !playing || running || live.uncertain) && <View style={[s.actions, beside && s.bottom]}>
            {!beside && inFooter && caption}
            <View style={[s.actionGroup, phone && !stopping && !pending && !retaking && s.phoneActions]}>
              {stopping ? <>
                <Action id="keep" icon="play" label title={t('call.stopCancel')} onPress={() => session?.cancelStop()} />
                <Action id="stop-confirm" icon="stop" label tone="outline" title={t('call.stopTask')}
                  disabled={busy} onPress={() => void session?.confirmStop()} />
              </> : retaking ? (
                <Action id="retake-cancel" icon="close" label title={t('call.retakeCancel')}
                  onPress={() => session?.cancelRetake()} />
              ) : pending ? <>
                <Action id="discard" icon="close" tone="plain" title={t('call.discard')} onPress={() => session?.dismiss()} />
                <Action id="edit" icon="create-outline" label={editLabel} textOnly={!!editLabel && !draftOnly && actionWidth < 405}
                  tone="plain" title={t('call.toDraft')} onPress={c.edit} />
                <Action id="retake" icon="mic-outline" label={actionWidth < 310 ? t('call.retakeShort') : true}
                  tone="selected" textOnly={actionWidth < 430} title={t('call.retake')}
                  disabled={busy || live.muted} onPress={() => session?.retake()} />
                {!draftOnly && canSteer && <Action id="steer" icon="add-circle-outline" label tone="outline"
                  disabled={live.input !== 'listening'} title={t('call.append')} onPress={() => void session?.confirmSteer()} />}
                {!draftOnly && <Action id="send" icon="arrow-up" label tone="primary" disabled={live.input !== 'listening'}
                  title={action} onPress={() => void session?.confirm()} />}
              </> : <>
                {!desktopBar && (wide || short) && pickup}
                {!desktopBar && confirmation}
                {!playing && session?.canReplay && <Action id="replay" label={actionWidth >= 420 || (phone && actionWidth >= 365)} icon="play-outline"
                  tone="plain" title={t('call.replay')} onPress={() => session.replay()} />}
                {running && <Action id="status" icon="refresh-outline" label tone="plain"
                  title={t('call.status')} onPress={() => session?.status()} />}
                {live.uncertain && !live.task && <Action id="status" icon="pulse-outline" label title={t('call.status')} onPress={() => session?.status()} />}
              </>}
            </View>
          </View>}
        </View>}
      </>}
    </View>
  );
}

const createStyles = () => StyleSheet.create({
  switchTrack: { width: 34, height: 20, borderRadius: radius.pill, padding: 2 },
  switchThumb: { width: 16, height: 16, borderRadius: radius.pill, backgroundColor: '#fff' },
  surface: { paddingHorizontal: 16, paddingTop: 10, paddingBottom: 8, gap: 8 },
  desktopBar: { paddingTop: 8, paddingBottom: 6, gap: 6 },
  signal: { width: 44, height: 44, alignItems: 'center', justifyContent: 'center', borderRadius: radius.pill },
  divider: { width: StyleSheet.hairlineWidth, height: 21, marginHorizontal: 7 },
  caption: { fontSize: 13, lineHeight: 19 },
  desktopTask: { paddingVertical: 6, paddingHorizontal: 12 },
  settingsRow: { flexDirection: 'row', alignItems: 'center', flexWrap: 'wrap', gap: 8 },
  settingsVoice: { flexGrow: 1, flexBasis: 190, maxWidth: '100%', minHeight: 44 },
  settings: { columnGap: 24, maxWidth: '100%', rowGap: 0 },
  phone: { paddingHorizontal: 12, paddingTop: 2, paddingBottom: 2, gap: 2 },
  phoneTitle: { justifyContent: 'center', paddingLeft: 4 },
  phoneTools: { gap: 2 },
  indicator: { width: 7, height: 7, borderRadius: radius.mark },
  strong: { fontWeight: '600' },
  phoneTask: { minHeight: 44, paddingHorizontal: 10, borderRadius: radius.control },
  phoneActions: { flex: 1, justifyContent: 'space-between', paddingLeft: 4 },
  phoneStatus: { maxWidth: '40%', flexShrink: 1 },
  phoneSubject: { fontSize: 13, lineHeight: 19, fontWeight: '500' },
  phoneCaption: { paddingHorizontal: 4, fontSize: 13, lineHeight: 18 },
  task: { borderRadius: radius.control, borderWidth: StyleSheet.hairlineWidth, paddingLeft: 12, paddingRight: 6, paddingVertical: 7 },
  wide: { paddingHorizontal: 22, paddingVertical: 14 },
  compact: { paddingTop: 5, paddingBottom: 5, gap: 4 },
  beside: { height: stackedHeight, paddingHorizontal: 10, paddingTop: 3, paddingBottom: 3 },
  smallStatus: { maxWidth: 112 },
  content: { flexShrink: 1, minHeight: 0, gap: 8 },
  sideRow: { flexDirection: 'row', flexGrow: 1 },
  sideText: { flexGrow: 1, minWidth: 0, flexBasis: 0 },
  sideTranscript: { minHeight: 44, justifyContent: 'center' },
  reviewFirst: { flexDirection: 'column-reverse' },
  bottom: { alignSelf: 'flex-end' },
  narrow: { paddingHorizontal: 10 },
  closeGap: { gap: 4 },
  smallTitle: { fontSize: 14, lineHeight: 18 },
  fill: { flex: 1, minWidth: 0 },
  shrink: { flexShrink: 1, minWidth: 0 },
  intro: { gap: 8 },
  indent: { paddingLeft: 50 },
  details: { gap: 8 },
  columns: { flexDirection: 'row', alignItems: 'flex-start' },
  // Leave room for the original chat even when the transcript runs to several paragraphs.
  scroll: { flexGrow: 0, flexShrink: 1, minHeight: 0, maxHeight: 240 },
  actionGroup: { flexDirection: 'row', alignItems: 'center', gap: 3, maxWidth: '100%' },
  transcript: { borderRadius: radius.control, paddingVertical: 9, paddingHorizontal: 12, gap: 4 },
  shortCard: { paddingVertical: 2, paddingLeft: 8, paddingRight: 8, gap: 2 },
  taskColumn: { flex: 1.15, minWidth: 0 },
  compactText: { fontSize: 13, lineHeight: 19 },
  row: { flexDirection: 'row', alignItems: 'center', gap: 10, minHeight: 44 },
  tight: { flexDirection: 'row', alignItems: 'center', gap: 7 },
  outcome: { justifyContent: 'center', paddingHorizontal: 12, paddingVertical: 6 },
  voiceRow: { paddingHorizontal: 10, paddingVertical: 6, borderRadius: radius.control, minHeight: 34 },
  playbackAlert: { paddingHorizontal: 10, paddingVertical: 6, borderRadius: radius.item },
  tools: { flexDirection: 'row', alignItems: 'center', gap: 7 },
  actions: { flexDirection: 'row', alignItems: 'center', gap: 10, justifyContent: 'flex-end' },
  wrap: { flexWrap: 'wrap' },
  sources: { flexDirection: 'row', rowGap: 2, columnGap: 12, flexWrap: 'wrap' },
  source: { maxWidth: '100%' },
  title: { fontSize: 15, fontWeight: '600', lineHeight: 21 },
  body: { fontSize: 14, lineHeight: 21 },
  time: { fontSize: 12, fontVariant: ['tabular-nums'], lineHeight: 18 },
  meta: { fontSize: 12, lineHeight: 18 },
  badge: { width: 40, height: 40, borderRadius: radius.pill, alignItems: 'center', justifyContent: 'center' },
  wave: { flexDirection: 'row', alignItems: 'center', gap: 2, height: 18 },
  action: { justifyContent: 'center', alignItems: 'center', height: 44, width: 44, borderRadius: radius.pill },
  labeled: { flexDirection: 'row', width: 'auto', minWidth: 44, flexShrink: 1, gap: 5, paddingHorizontal: 10 },
  compactCut: { width: 44, paddingHorizontal: 2 },
  micAction: { minWidth: 98 },
  label: { fontSize: 14, fontWeight: '600' },
  hang: { transform: [{ rotate: '135deg' }] },
});
let s = createStyles();
onThemeChange(() => { s = createStyles(); });
