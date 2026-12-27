// #6731 (parent #6730) — Non-blocking Studio single-node call panel wired to real useAgentCall.
import { useEffect, useMemo, useRef, useState, type ComponentProps } from 'react';
import { ActivityIndicator, Pressable, View } from 'react-native';
import type { HubConfig } from './api';
import type { CallExit } from './agent-call';
import { Ionicons } from './icons';
import { useTranslation } from './i18n-react';
import './i18n-call';
import './i18n-studio';
import { StudioPersonMark } from './StudioPersonMark';
import { useStudioPalette } from './studio-appearance';
import { STUDIO_CALL_ACTION_GAP, STUDIO_CALL_TOUCH_TARGET } from './studio-layout';
import {
  buildStudioCallScopedConfig,
  resolveStudioCallPhase,
  resolveStudioCallReportedStatus,
  resolveStudioCallVoiceActivity,
  shouldAutoStartStudioCall,
  type StudioCallControllerState,
  type StudioCallErrorKind,
  type StudioCallReportedStatus,
  type StudioCallStage,
  type StudioCallTarget,
  type StudioCallVoiceActivity,
} from './studio-node-call';
import { radius } from './theme';
import { Text } from './ui-text';
import { useAgentCall } from './useAgentCall';
import { CallCaption, canTalkNow } from './CallCaption';
import { formatElapsed } from './voice-input-model';

type IconName = ComponentProps<typeof Ionicons>['name'];

export interface StudioNodeCallPanelProps {
  cfg: HubConfig;
  state: StudioCallControllerState;
  desktop?: boolean;
  compact?: boolean;
  onHangup: (info: { callSeq: number; since: number; outcome?: CallExit }) => void;
  onStatusChange?: (callSeq: number, status: StudioCallReportedStatus) => void;
  onRedial: () => void;
  onClose: () => void;
  onOpenChat?: (target: StudioCallTarget) => void;
  onOpenVoiceSettings?: () => void;
  useCallHook?: typeof useAgentCall;
}

const ERROR_COPY: Record<StudioCallErrorKind, { title: string; help: string }> = {
  needAsr: { title: 'call.needAsr', help: 'call.setupHelp' },
  inUse: { title: 'call.inUse', help: 'call.inUseHelp' },
  targetError: { title: 'call.targetError', help: 'call.targetHelp' },
  unsupported: { title: 'call.unsupported', help: 'call.micHelp' },
  closed: { title: 'call.closed', help: 'call.closedHelp' },
  grokLost: { title: 'call.grokLost', help: 'call.grokLostHelp' },
  grokDenied: { title: 'call.grokDenied', help: 'call.grokDeniedHelp' },
  grokLimited: { title: 'call.grokLimited', help: 'call.grokLimitedHelp' },
};

const ACTIVITY_KEY: Record<StudioCallVoiceActivity, string> = {
  muted: 'studio.call.stateMuted', speaking: 'studio.call.stateSpeaking',
  buffering: 'studio.call.stateBuffering', thinking: 'studio.call.stateThinking',
  recognizing: 'studio.call.stateRecognizing', sending: 'studio.call.stateSending',
  capturing: 'studio.call.stateCapturing', listening: 'studio.call.stateListening',
};

// Only suppress the session's own hint for the current state. Actual speech
// (even if it happens to match the hint), delivery receipts and errors stay visible.
const ACTIVITY_HINT: Partial<Record<StudioCallVoiceActivity, string>> = {
  thinking: 'call.thinkingCaption', recognizing: 'call.recognizing',
  sending: 'call.sending', buffering: 'call.buffering', capturing: 'call.capturing',
};
const WELCOME_HINTS = ['call.welcome', 'call.welcomeManual', 'call.welcomeRealtime', 'call.welcomeLegacy', 'call.grokWelcome'];

function CallActionBtn({ testID, label, icon, tone = 'neutral', selected, onPress, compact }: {
  testID: string; label: string; icon?: IconName; compact: boolean;
  tone?: 'neutral' | 'accent' | 'warn' | 'danger' | 'ghost'; selected?: boolean; onPress: () => void;
}) {
  const P = useStudioPalette();
  const dangerBg = P.mode === 'dark' ? '#C6424B' : '#C73640';
  const bg = tone === 'danger' ? dangerBg : tone === 'accent' ? P.cyanSoft
    : tone === 'warn' ? P.amberSoft : compact && tone !== 'ghost' ? P.inputBg : 'transparent';
  const fg = tone === 'danger' ? '#FFFFFF' : tone === 'accent' ? P.workspace.accent
    : tone === 'warn' ? P.workspace.attention : tone === 'ghost' ? P.textSecondary : P.text;
  return (
    <Pressable testID={testID} accessibilityRole="button" accessibilityLabel={label}
      accessibilityState={selected === undefined ? undefined : { selected }} onPress={onPress}
      style={({ pressed, hovered, focused }: { pressed: boolean; hovered?: boolean; focused?: boolean }) => ({
        minHeight: STUDIO_CALL_TOUCH_TARGET, minWidth: STUDIO_CALL_TOUCH_TARGET, flexGrow: compact ? 1 : 0, justifyContent: 'center',
        paddingHorizontal: compact ? 10 : tone === 'danger' ? 14 : 12, borderRadius: radius.pill,
        flexDirection: 'row', alignItems: 'center', gap: 6,
        backgroundColor: (pressed || hovered || focused) && tone !== 'danger' ? P.cardHoverBg : bg,
        opacity: pressed ? 0.72 : hovered && tone === 'danger' ? 0.88 : 1,
      })}>
      {icon && <Ionicons name={icon} size={16} color={fg}
        style={icon === 'call' && tone === 'danger' ? { transform: [{ rotate: '135deg' }] } : undefined} />}
      <Text dense style={{ color: fg, fontSize: 13, fontWeight: tone === 'danger' ? '600' : '500' }}>{label}</Text>
    </Pressable>
  );
}

function CallTimer({ since, color }: { since: number; color: string }) {
  const { t } = useTranslation();
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(id);
  }, []);
  const time = formatElapsed(Math.max(0, now - since));
  return <Text dense testID="studio-call-timer" accessibilityLabel={`${t('studio.call.connected')} ${time}`}
    style={{ color, fontSize: 13, fontWeight: '500', fontVariant: ['tabular-nums'] }}>{time}</Text>;
}

function CallLevelMeter({ level, muted, activeColor, idleColor }: { level: number; muted: boolean; activeColor: string; idleColor: string }) {
  const eff = muted ? 0 : Math.max(0, Math.min(1, level));
  return (
    <View testID="studio-call-level" accessible={false} style={{ flexDirection: 'row', alignItems: 'center', gap: 2, height: 16 }}>
      {[0.3, 0.65, 1, 0.75, 0.4].map((w, i) => (
        <View key={i} style={{ width: 2, height: 3 + Math.round((4 + eff * 9) * w), borderRadius: radius.inline, backgroundColor: muted ? idleColor : activeColor }} />
      ))}
    </View>
  );
}

function StudioNodeCallSession({ cfg, target, callSeq, desktop, compact, onHangup, onStatusChange, onClose, onOpenChat, onOpenVoiceSettings, useCallHook }: {
  cfg: HubConfig; target: StudioCallTarget; callSeq: number; desktop: boolean; compact: boolean;
  onHangup: (info: { callSeq: number; since: number; outcome?: CallExit }) => void;
  onStatusChange?: (callSeq: number, status: StudioCallReportedStatus) => void;
  onClose: () => void;
  onOpenChat?: (target: StudioCallTarget) => void; onOpenVoiceSettings?: () => void; useCallHook: typeof useAgentCall;
}) {
  const P = useStudioPalette();
  const { t } = useTranslation();
  const scopedCfg = useMemo(() => buildStudioCallScopedConfig(cfg, target.networkId), [cfg, target.networkId]);
  const liveSinceRef = useRef(0);
  const autoStartedSeqRef = useRef(0);
  const endedHandledRef = useRef(false);

  const call = useCallHook({
    cfg: scopedCfg, alias: target.alias, nodeId: target.nodeId, desktop, collapsed: false,
    onCollapse: () => {}, onRefresh: () => {}, onDraft: () => {}, onSettings: onOpenVoiceSettings,
    onEnd: outcome => {
      if (endedHandledRef.current) return;
      endedHandledRef.current = true;
      onHangup({ callSeq, since: liveSinceRef.current, outcome });
    },
  });

  liveSinceRef.current = call.live.since;
  const stage = call.stage as StudioCallStage;
  useEffect(() => {
    if (shouldAutoStartStudioCall(stage, autoStartedSeqRef.current, callSeq)) {
      autoStartedSeqRef.current = callSeq;
      void call.start();
    }
  }, [stage, callSeq, call]);

  const { phase, error } = resolveStudioCallPhase(stage, call.live.since, null);
  const reportedStatus = resolveStudioCallReportedStatus(stage, call.live.since, null);
  useEffect(() => {
    onStatusChange?.(callSeq, reportedStatus);
  }, [callSeq, reportedStatus, onStatusChange]);
  const subtitle = [target.departmentName, target.code].filter(Boolean).join(' · ') || target.alias;
  const voice = resolveStudioCallVoiceActivity(call.live);
  const errorCopy = error ? ERROR_COPY[error] : null;
  const hintKey = ACTIVITY_HINT[voice.activity];
  const showingCaption = !call.live.heard && !call.live.pending;
  const detail = showingCaption && call.live.muted && WELCOME_HINTS.some(key => call.live.caption === t(key))
    ? t('studio.call.resumeHint')
    : showingCaption && hintKey && call.live.caption === t(hintKey) ? call.live.lastHeard?.trim() : voice.summary;
  const connected = phase === 'connected';
  const [interrupted, setInterrupted] = useState(false);
  const canTalk = connected && canTalkNow(call.live) && !!call.session;
  const listening = connected && voice.activity === 'listening';
  useEffect(() => {
    if (!interrupted) return;
    if (!listening) { setInterrupted(false); return; }
    const id = setTimeout(() => setInterrupted(false), 1800);
    return () => clearTimeout(id);
  }, [interrupted, listening]);
  const statusColor = call.live.muted ? P.workspace.attention : P.workspace.success;

  return (
    <View testID="studio-node-call-panel" style={{ gap: 8 }}>
      <View style={{ flexDirection: compact ? 'column' : 'row', alignItems: compact ? 'stretch' : 'center', gap: compact ? 7 : 16 }}>
        <View testID="studio-call-identity" style={{
          flexDirection: 'row', alignItems: 'center', gap: 10, minWidth: 0,
          flex: compact || connected ? undefined : 1, maxWidth: !compact && connected ? '46%' : '100%',
        }}>
          <StudioPersonMark alias={target.alias} avatarUrl={target.avatarUrl} size={32} working={connected} />
          <View style={{ flex: compact ? 1 : undefined, flexShrink: 1, minWidth: 0, gap: 1 }}>
            <Text dense numberOfLines={1} style={{ color: P.textBright, fontSize: 14, fontWeight: '600' }}>{target.displayName}</Text>
            {subtitle !== target.displayName && <Text dense numberOfLines={1} style={{ color: P.textSecondary, fontSize: 12 }}>{subtitle}</Text>}
          </View>
          {connected ? (
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 7, paddingLeft: compact ? 0 : 14,
              borderLeftWidth: compact ? 0 : 1, borderLeftColor: P.borderBright }}>
              <CallLevelMeter level={call.level} muted={call.live.muted} activeColor={P.workspace.success} idleColor={P.textMuted} />
              <Text dense style={{ color: statusColor, fontSize: 13, fontWeight: '500' }}>{t(ACTIVITY_KEY[voice.activity])}</Text>
              <CallTimer since={call.live.since} color={statusColor} />
            </View>
          ) : !error ? (
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
              <ActivityIndicator size="small" color={P.workspace.accent} />
              <Text dense style={{ color: P.textSecondary, fontSize: 13 }}>{t('studio.call.calling')}</Text>
            </View>
          ) : null}
        </View>
        {connected && (
          <View testID="studio-call-activity" style={{ flex: compact ? undefined : 1, minWidth: 0, minHeight: 18 }}>
            <CallCaption testID="studio-call-caption" lines={1} text={detail} ink={P.textBright}
              style={{ color: P.textSecondary, fontSize: 13 }} />
          </View>
        )}
        <View testID="studio-call-actions" style={{ flexDirection: 'row', alignItems: 'center', gap: STUDIO_CALL_ACTION_GAP, flexWrap: 'wrap', maxWidth: '100%' }}>
          {phase === 'connected' && (
            <>
              {canTalk && <CallActionBtn compact={compact} testID="studio-call-interrupt" tone="accent"
                label={t('call.interruptAudio')} onPress={() => {
                  call.session?.talkNow();
                  setInterrupted(true);
                }} />}
              {interrupted && listening && <Text accessibilityLiveRegion="polite" style={{ color: statusColor, fontSize: 13 }}>
                {t('call.backToListening')}
              </Text>}
              <CallActionBtn compact={compact} testID="studio-call-mute" label={t(call.live.muted ? 'studio.call.unmute' : 'studio.call.mute')}
                icon={call.live.muted ? 'mic-off-outline' : 'mic-outline'} tone={call.live.muted ? 'warn' : 'neutral'}
                selected={call.live.muted} onPress={() => call.session?.mute()} />
              {onOpenChat && <CallActionBtn compact={compact} testID="studio-call-chat" label={t('studio.call.chat')}
                icon="chatbubble-ellipses-outline" onPress={() => onOpenChat(target)} />}
            </>
          )}
          {error ? (
            <>
              {error === 'needAsr' && onOpenVoiceSettings && <CallActionBtn compact={compact} testID="studio-call-settings" label={t('call.setup')} tone="accent" onPress={call.settings} />}
              <CallActionBtn compact={compact} testID="studio-call-retry" label={t('studio.call.retry')} onPress={() => { autoStartedSeqRef.current = 0; onStatusChange?.(callSeq, 'dialing'); call.retry(); }} />
              <CallActionBtn compact={compact} testID="studio-call-close" label={t('studio.call.close')} tone="ghost" onPress={onClose} />
            </>
          ) : (
            <CallActionBtn compact={compact} testID="studio-call-hangup" label={t(phase === 'connected' ? 'studio.call.hangup' : 'studio.call.cancel')}
              icon="call" tone="danger" onPress={call.end} />
          )}
        </View>
      </View>
      {errorCopy && (
        <View style={{ paddingHorizontal: 10, paddingVertical: 7, borderRadius: radius.item, backgroundColor: P.amberSoft, borderWidth: 1, borderColor: P.amberBorder, gap: 2 }}>
          <Text style={{ color: P.workspace.attention, fontSize: 12, fontWeight: '600' }}>{t(errorCopy.title)}</Text>
          <Text style={{ color: P.textSecondary, fontSize: 12 }}>{t(errorCopy.help)}</Text>
        </View>
      )}
    </View>
  );
}

export function StudioNodeCallPanel({ cfg, state, desktop = true, compact = false, onHangup, onStatusChange, onRedial, onClose, onOpenChat, onOpenVoiceSettings, useCallHook = useAgentCall }: StudioNodeCallPanelProps) {
  const P = useStudioPalette();
  const { t } = useTranslation();
  if (!state.target) return null;
  if (state.active && !state.ended) {
    return (
      <StudioNodeCallSession key={state.callSeq} cfg={cfg} target={state.target} callSeq={state.callSeq}
        desktop={desktop} compact={compact} onHangup={onHangup} onStatusChange={onStatusChange} onClose={onClose} onOpenChat={onOpenChat}
        onOpenVoiceSettings={onOpenVoiceSettings} useCallHook={useCallHook} />
    );
  }
  if (!state.ended) return null;

  const { target, ended } = state;
  const subtitle = [target.departmentName, target.code].filter(Boolean).join(' · ') || target.alias;
  const durationText = ended.durationMs > 0 ? t('studio.call.duration', { time: formatElapsed(ended.durationMs) }) : '';
  const outcomeText = ended.outcome ? t('call.exit.' + ended.outcome.state) : '';
  const summaryLine = [outcomeText, durationText].filter(Boolean).join(' · ');

  return (
    <View testID="studio-node-call-panel" style={{
      flexDirection: compact ? 'column' : 'row', alignItems: compact ? 'stretch' : 'center', gap: 8,
    }}>
      <View testID="studio-call-identity" style={{ flexDirection: 'row', alignItems: 'center', gap: 10, flex: compact ? undefined : 1, minWidth: 0 }}>
        <StudioPersonMark alias={target.alias} avatarUrl={target.avatarUrl} size={32} />
        <View style={{ flex: 1, minWidth: 0, gap: 2 }}>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
            <Text numberOfLines={1} style={{ color: P.textBright, fontSize: 14, fontWeight: '600', flexShrink: 1 }}>{target.displayName}</Text>
            <View style={{ paddingHorizontal: 7, paddingVertical: 2, borderRadius: radius.pill, backgroundColor: P.insetBg, borderWidth: 1, borderColor: P.border }}>
              <Text style={{ color: P.textSecondary, fontSize: 11, fontWeight: '600' }}>{t('studio.call.ended')}</Text>
            </View>
          </View>
          <Text numberOfLines={1} style={{ color: P.textSecondary, fontSize: 12 }}>{summaryLine || subtitle}</Text>
        </View>
      </View>
      <View testID="studio-call-actions" style={{ flexDirection: 'row', alignItems: 'center', gap: STUDIO_CALL_ACTION_GAP, flexWrap: 'wrap', maxWidth: '100%' }}>
        <CallActionBtn compact={compact} testID="studio-call-redial" label={t('studio.call.redial')} icon="call-outline" tone="accent" onPress={onRedial} />
        <CallActionBtn compact={compact} testID="studio-call-close" label={t('studio.call.close')} tone="ghost" onPress={onClose} />
      </View>
    </View>
  );
}

export default StudioNodeCallPanel;
