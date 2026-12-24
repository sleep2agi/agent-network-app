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
import {
  buildStudioCallScopedConfig,
  resolveStudioCallPhase,
  resolveStudioCallVoiceActivity,
  shouldAutoStartStudioCall,
  type StudioCallControllerState,
  type StudioCallErrorKind,
  type StudioCallStage,
  type StudioCallTarget,
  type StudioCallVoiceActivity,
} from './studio-node-call';
import { radius } from './theme';
import { Text } from './ui-text';
import { useAgentCall } from './useAgentCall';
import { formatElapsed } from './voice-input-model';

type IconName = ComponentProps<typeof Ionicons>['name'];

export interface StudioNodeCallPanelProps {
  cfg: HubConfig;
  state: StudioCallControllerState;
  desktop?: boolean;
  compact?: boolean;
  onHangup: (info: { since: number; outcome?: CallExit }) => void;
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

function CallActionBtn({ testID, label, icon, tone = 'neutral', selected, onPress, compact }: {
  testID: string; label: string; icon?: IconName; compact: boolean;
  tone?: 'neutral' | 'accent' | 'warn' | 'danger' | 'ghost'; selected?: boolean; onPress: () => void;
}) {
  const P = useStudioPalette();
  const dangerBg = P.mode === 'dark' ? '#C9444B' : '#DC2626';
  const bg = tone === 'danger' ? dangerBg : tone === 'accent' ? P.cyanSoft
    : tone === 'warn' ? P.amberSoft : tone === 'ghost' ? 'transparent' : P.inputBg;
  const fg = tone === 'danger' ? '#FFFFFF' : tone === 'accent' ? P.cyan
    : tone === 'warn' ? P.amber : tone === 'ghost' ? P.textSecondary : P.text;
  const border = tone === 'accent' ? P.cyanBorder : tone === 'warn' ? P.amberBorder : P.border;
  return (
    <Pressable testID={testID} accessibilityRole="button" accessibilityLabel={label}
      accessibilityState={selected === undefined ? undefined : { selected }} onPress={onPress}
      style={({ pressed }) => ({
        minHeight: compact ? 40 : 32, flexGrow: compact ? 1 : 0, justifyContent: 'center',
        paddingHorizontal: compact ? 8 : tone === 'danger' ? 12 : 10, borderRadius: radius.item,
        flexDirection: 'row', alignItems: 'center', gap: 5,
        backgroundColor: pressed && tone !== 'danger' ? P.cardHoverBg : bg,
        borderWidth: tone === 'danger' ? 0 : 1, borderColor: border,
        opacity: pressed && tone === 'danger' ? 0.78 : 1,
      })}>
      {icon && <Ionicons name={icon} size={14} color={fg}
        style={icon === 'call' && tone === 'danger' ? { transform: [{ rotate: '135deg' }] } : undefined} />}
      <Text style={{ color: fg, fontSize: 12, fontWeight: tone === 'ghost' ? '500' : '600' }}>{label}</Text>
    </Pressable>
  );
}

function CallTimer({ since, color }: { since: number; color: string }) {
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(id);
  }, []);
  return <Text testID="studio-call-timer" style={{ color, fontSize: 12, fontWeight: '600', fontVariant: ['tabular-nums'] }}>{formatElapsed(Math.max(0, now - since))}</Text>;
}

function CallLevelMeter({ level, muted, activeColor, idleColor }: { level: number; muted: boolean; activeColor: string; idleColor: string }) {
  const eff = muted ? 0 : Math.max(0, Math.min(1, level));
  return (
    <View testID="studio-call-level" accessible={false} style={{ flexDirection: 'row', alignItems: 'center', gap: 2, height: 16 }}>
      {[0.45, 0.75, 1, 0.85, 0.55].map((w, i) => (
        <View key={i} style={{ width: 3, height: 4 + Math.round(eff * w * 12), borderRadius: radius.inline, backgroundColor: eff > 0.02 ? activeColor : idleColor }} />
      ))}
    </View>
  );
}

function StudioNodeCallSession({ cfg, target, callSeq, desktop, compact, onHangup, onClose, onOpenChat, onOpenVoiceSettings, useCallHook }: {
  cfg: HubConfig; target: StudioCallTarget; callSeq: number; desktop: boolean; compact: boolean;
  onHangup: (info: { since: number; outcome?: CallExit }) => void; onClose: () => void;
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
      onHangup({ since: liveSinceRef.current, outcome });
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
  const subtitle = [target.departmentName, target.code].filter(Boolean).join(' · ') || target.alias;
  const voice = resolveStudioCallVoiceActivity(call.live);
  const errorCopy = error ? ERROR_COPY[error] : null;

  return (
    <View testID="studio-node-call-panel" style={{
      backgroundColor: P.cardElevatedBg, borderWidth: 1, borderRadius: radius.control,
      borderColor: phase === 'connected' ? P.emeraldBorder : error ? P.amberBorder : P.cyanBorder,
      paddingHorizontal: 14, paddingVertical: 10, gap: 8,
    }}>
      <View style={{ flexDirection: compact ? 'column' : 'row', alignItems: compact ? 'stretch' : 'center', gap: 10 }}>
        <View testID="studio-call-identity" style={{ flexDirection: 'row', alignItems: 'center', gap: 10, flex: compact ? undefined : 1, minWidth: 0 }}>
          <StudioPersonMark alias={target.alias} avatarUrl={target.avatarUrl} size={36} working={phase === 'connected'} />
          <View style={{ flex: 1, minWidth: 0, gap: 2 }}>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
              <Text numberOfLines={1} style={{ color: P.textBright, fontSize: 14, fontWeight: '600', flexShrink: 1 }}>{target.displayName}</Text>
              {phase === 'connected' ? (
                <View style={{ flexDirection: 'row', alignItems: 'center', gap: 5, paddingHorizontal: 7, paddingVertical: 2, borderRadius: radius.pill, backgroundColor: P.emeraldSoft, borderWidth: 1, borderColor: P.emeraldBorder }}>
                  <View style={{ width: 6, height: 6, borderRadius: radius.pill, backgroundColor: P.emerald }} />
                  <Text style={{ color: P.emerald, fontSize: 11, fontWeight: '600' }}>{t('studio.call.connected')}</Text>
                  <CallTimer since={call.live.since} color={P.emerald} />
                </View>
              ) : !error ? (
                <View style={{ flexDirection: 'row', alignItems: 'center', gap: 5, paddingHorizontal: 7, paddingVertical: 2, borderRadius: radius.pill, backgroundColor: P.cyanSoft, borderWidth: 1, borderColor: P.cyanBorder }}>
                  <ActivityIndicator size="small" color={P.cyan} />
                  <Text style={{ color: P.cyan, fontSize: 11, fontWeight: '600' }}>{t('studio.call.calling')}</Text>
                </View>
              ) : null}
            </View>
            <Text numberOfLines={1} style={{ color: P.textSecondary, fontSize: 12 }}>{subtitle}</Text>
          </View>
        </View>
        <View testID="studio-call-actions" style={{ flexDirection: 'row', alignItems: 'center', gap: 6, flexWrap: 'wrap', maxWidth: '100%' }}>
          {phase === 'connected' && (
            <>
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
              <CallActionBtn compact={compact} testID="studio-call-retry" label={t('studio.call.retry')} onPress={() => { autoStartedSeqRef.current = 0; call.retry(); }} />
              <CallActionBtn compact={compact} testID="studio-call-close" label={t('studio.call.close')} tone="ghost" onPress={onClose} />
            </>
          ) : (
            <CallActionBtn compact={compact} testID="studio-call-hangup" label={t(phase === 'connected' ? 'studio.call.hangup' : 'studio.call.cancel')}
              icon="call" tone="danger" onPress={call.end} />
          )}
        </View>
      </View>
      {phase === 'connected' && (
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10, paddingTop: 2 }}>
          <CallLevelMeter level={call.level} muted={call.live.muted} activeColor={P.emerald} idleColor={P.borderBright} />
          <Text style={{ color: call.live.muted ? P.amber : P.cyan, fontSize: 12, fontWeight: '500' }}>{t(ACTIVITY_KEY[voice.activity])}</Text>
          {!!voice.summary && <Text numberOfLines={1} style={{ flex: 1, color: P.textSecondary, fontSize: 12 }}>{voice.summary}</Text>}
        </View>
      )}
      {errorCopy && (
        <View style={{ paddingHorizontal: 10, paddingVertical: 7, borderRadius: radius.item, backgroundColor: P.amberSoft, borderWidth: 1, borderColor: P.amberBorder, gap: 2 }}>
          <Text style={{ color: P.workspace.attention, fontSize: 12, fontWeight: '600' }}>{t(errorCopy.title)}</Text>
          <Text style={{ color: P.textSecondary, fontSize: 12 }}>{t(errorCopy.help)}</Text>
        </View>
      )}
    </View>
  );
}

export function StudioNodeCallPanel({ cfg, state, desktop = true, compact = false, onHangup, onRedial, onClose, onOpenChat, onOpenVoiceSettings, useCallHook = useAgentCall }: StudioNodeCallPanelProps) {
  const P = useStudioPalette();
  const { t } = useTranslation();
  if (!state.target) return null;
  if (state.active && !state.ended) {
    return (
      <StudioNodeCallSession key={state.callSeq} cfg={cfg} target={state.target} callSeq={state.callSeq}
        desktop={desktop} compact={compact} onHangup={onHangup} onClose={onClose} onOpenChat={onOpenChat}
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
      backgroundColor: P.cardElevatedBg, borderColor: P.borderBright, borderWidth: 1, borderRadius: radius.control,
      paddingHorizontal: 14, paddingVertical: 10, flexDirection: compact ? 'column' : 'row', alignItems: compact ? 'stretch' : 'center', gap: 10,
    }}>
      <View testID="studio-call-identity" style={{ flexDirection: 'row', alignItems: 'center', gap: 10, flex: compact ? undefined : 1, minWidth: 0 }}>
        <StudioPersonMark alias={target.alias} avatarUrl={target.avatarUrl} size={36} />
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
      <View testID="studio-call-actions" style={{ flexDirection: 'row', alignItems: 'center', gap: 6, flexWrap: 'wrap', maxWidth: '100%' }}>
        <CallActionBtn compact={compact} testID="studio-call-redial" label={t('studio.call.redial')} icon="call-outline" tone="accent" onPress={onRedial} />
        <CallActionBtn compact={compact} testID="studio-call-close" label={t('studio.call.close')} tone="ghost" onPress={onClose} />
      </View>
    </View>
  );
}

export default StudioNodeCallPanel;
