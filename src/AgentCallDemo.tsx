import { useEffect, useId, useReducer, useRef, useState, type ComponentProps } from 'react';
import { AccessibilityInfo, Animated, Easing, Modal, Platform, Pressable, ScrollView, StyleSheet, useWindowDimensions, View } from 'react-native';
import { useModalSafePadding } from './safe-area-runtime';
import { withBasePadding } from './modal-safe-area';
import Svg, { Circle, Defs, RadialGradient, Stop } from 'react-native-svg';
import AliasAvatar from './AliasAvatar';
import DialogFrame from './DialogFrame';
import { callStep, callView, initialCall, phaseDelay } from './agent-call-demo';
import { useChatForeground } from './chat-foreground';
import { isHarmonyShell, registerHarmonyBackHandler } from './harmony-bridge';
import { Ionicons } from './icons';
import { useTranslation } from './i18n-react';
import { colors, onThemeChange, radius } from './theme';
import { Text } from './ui-text';
import { formatElapsed } from './voice-input-model';

type Props = { desktop?: boolean; alias: string; runtime: string | null; model: string; onEnd: () => void };

function CallTimer() {
  const [start] = useState(Date.now);
  const [elapsed, setElapsed] = useState(0);
  useEffect(() => {
    const id = setInterval(() => setElapsed(Date.now() - start), 1000);
    return () => clearInterval(id);
  }, [start]);
  return <Text style={styles.time}>{formatElapsed(elapsed)}</Text>;
}

function VoicePortrait({ alias, size, speaking, quiet }: {
  alias: string; size: number; speaking: boolean; quiet: boolean;
}) {
  const id = useId().replace(/[^a-z0-9]/gi, '');
  const [reduce, setReduce] = useState(true);
  const pulse = useRef(new Animated.Value(0)).current;
  useEffect(() => {
    let alive = true;
    void AccessibilityInfo.isReduceMotionEnabled().then(value => { if (alive) setReduce(value); });
    const sub = AccessibilityInfo.addEventListener('reduceMotionChanged', setReduce);
    return () => { alive = false; sub.remove(); };
  }, []);
  useEffect(() => {
    pulse.setValue(0);
    if (reduce || quiet) return;
    const loop = Animated.loop(Animated.timing(pulse, {
      toValue: 1, duration: speaking ? 1100 : 3300, easing: Easing.linear,
      useNativeDriver: Platform.OS !== 'web', isInteraction: false,
    }));
    loop.start();
    return () => loop.stop();
  }, [pulse, quiet, reduce, speaking]);
  const tone = quiet ? colors.textMuted : colors.accent;
  const scale = pulse.interpolate({ inputRange: [0, 0.5, 1], outputRange: [1, speaking ? 1.1 : 1.05, 1] });
  return (
    <View accessible={false} pointerEvents="none" style={[styles.center, { width: size, height: size }]}>
      <Animated.View style={[StyleSheet.absoluteFill, { transform: [{ scale }] }]}>
        <Svg width={size} height={size} viewBox="0 0 240 240">
          <Defs>
            <RadialGradient id={id} cx="50%" cy="50%" r="50%">
              <Stop offset="0%" stopColor={tone} stopOpacity={0.31} />
              <Stop offset="55%" stopColor={tone} stopOpacity={0.13} />
              <Stop offset="100%" stopColor={tone} stopOpacity={0} />
            </RadialGradient>
          </Defs>
          <Circle cx={120} cy={120} r={120} fill={`url(#${id})`} />
          {[65, 81, 99].map((r, i) => (
            <Circle key={r} cx={120} cy={120} r={r} fill="none" stroke={tone} strokeOpacity={0.3 - i * 0.1} />
          ))}
        </Svg>
      </Animated.View>
      <View style={{ padding: 4, borderRadius: radius.pill, backgroundColor: colors.card }}>
        <AliasAvatar alias={alias} size={Math.round(size * 0.42)} fixedSize borderless />
      </View>
      <View style={[styles.wave, { bottom: size * 0.16, backgroundColor: quiet ? colors.subtleFill : colors.accent }]}>
        {[6, 11, 17, 10, 14, 8, 5].map((height, i) => (
          <Animated.View key={i} style={{
            width: 2.5, height: quiet ? 3 : height, borderRadius: radius.pill, backgroundColor: quiet ? colors.textMuted : colors.onAccent,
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

function Control({ icon, label, active, disabled, end, onPress, testID }: {
  icon: ComponentProps<typeof Ionicons>['name']; label: string; active?: boolean; disabled?: boolean;
  end?: boolean; onPress: () => void; testID: string;
}) {
  const backgroundColor = end ? colors.failed : active ? colors.accent : colors.card;
  return (
    <Pressable
      testID={testID} accessibilityRole="button" accessibilityLabel={label}
      accessibilityState={{ disabled: !!disabled, selected: active }} disabled={disabled} onPress={onPress}
      style={({ pressed }) => [styles.control, pressed && { opacity: 0.72 }]}
    >
      <View style={[styles.disc, { backgroundColor, borderColor: end || active ? backgroundColor : colors.border }]}>
        <View style={end ? { transform: [{ rotate: '135deg' }] } : undefined}>
          <Ionicons name={icon} size={26} color={end ? colors.onSolid : active ? colors.onAccent : disabled ? colors.textMuted : colors.text} />
        </View>
      </View>
      <Text style={[styles.label, { color: disabled ? colors.textMuted : colors.textSecondary }]}>{label}</Text>
    </Pressable>
  );
}

/** A self-contained rehearsal. Ending a call unmounts its clock, animation and pending turn. */
export default function AgentCallDemo({ desktop = false, alias, runtime, model, onEnd }: Props) {
  const { t } = useTranslation();
  const { width, height } = useWindowDimensions();
  const safe = useModalSafePadding('fullScreen');
  const foreground = useChatForeground();
  const [state, dispatch] = useReducer(callStep, initialCall);
  const { phase, muted } = state;
  const { status, caption, action, canTalk } = callView(state);
  const detail = [runtime, model].filter(Boolean).join(' · ');
  const landscape = !desktop && width >= 480 && height < 540 && width > height;
  const size = Math.max(132, Math.min(width - safe.paddingLeft - safe.paddingRight - 44,
    Math.round((height - safe.paddingTop - safe.paddingBottom) * 0.34), desktop ? 208 : 292));
  useEffect(() => {
    if (!foreground || !phaseDelay[phase]) return;
    const id = setTimeout(() => dispatch({ elapsed: phase }), phaseDelay[phase]);
    return () => clearTimeout(id);
  }, [foreground, phase]);
  useEffect(() => {
    if (Platform.OS === 'web' && isHarmonyShell()) return registerHarmonyBackHandler(() => { onEnd(); return true; });
  }, [onEnd]);

  const identity = (
    <View style={styles.identity}>
      <Text style={[styles.name, { color: colors.text }, (desktop || landscape) && styles.smallName]} numberOfLines={1}>{alias}</Text>
      {detail ? <Text style={[styles.detail, { color: colors.textSecondary }]} numberOfLines={1}>{detail}</Text> : null}
    </View>
  );
  const stage = (
    <>
      {!landscape ? identity : null}
      <VoicePortrait alias={alias} size={size} quiet={!foreground || status === 'muted'} speaking={phase === 'asking' || phase === 'speaking'} />
      <View style={[styles.caption, landscape && styles.sideCaption]} accessibilityLiveRegion="polite">
        {landscape ? identity : null}
        <Text testID="call-phase" style={[styles.status, { color: colors.accent }]}>{t(`chat.call.${status}`)}</Text>
        <Text testID="call-caption" style={[styles.words, { color: colors.text }, landscape && styles.smallWords]}>{caption ? t(`chat.call.${caption}`) : ''}</Text>
      </View>
    </>
  );
  const controls = (
    <>
      <View style={styles.controls}>
        <Control testID="call-mute" icon={muted ? 'mic-off' : 'mic-outline'} active={muted}
          label={t(muted ? 'chat.call.unmute' : 'chat.call.mute')} onPress={() => dispatch('mute')} />
        <Control testID="call-end" icon="call" label={t('chat.call.end')} end onPress={onEnd} />
        <Control testID="call-talk" icon={action === 'interrupt' ? 'hand-left-outline' : 'chatbubble-ellipses-outline'}
          label={t(`chat.call.${action}`)} disabled={!canTalk} onPress={() => dispatch('talk')} />
      </View>
      <Text style={[styles.note, { color: colors.textSecondary }]}>{t('chat.call.notice')}</Text>
    </>
  );
  if (desktop) {
    return (
      <DialogFrame title={t('chat.plusHint.call')} closeLabel={t('chat.call.close')} testID="desktop-call"
        trapFocus maxWidth={456} onClose={onEnd} footer={controls}>
        <View testID="agent-call-demo" style={styles.stage}>
          {phase !== 'connecting' ? <CallTimer /> : <Text style={styles.time}>00:00</Text>}
          {stage}
        </View>
      </DialogFrame>
    );
  }
  return (
    <Modal visible presentationStyle="fullScreen" animationType={Platform.OS === 'web' ? 'none' : 'fade'} onRequestClose={onEnd} statusBarTranslucent>
      <View testID="agent-call-demo" accessibilityViewIsModal style={[styles.screen, withBasePadding(safe, 12)]}>
        <View style={styles.header}>
          <Ionicons name="call-outline" size={16} color={colors.textSecondary} />
          <Text style={styles.time}>{t('chat.plusHint.call')}</Text>
          {phase !== 'connecting' ? <CallTimer /> : null}
        </View>
        <ScrollView style={styles.scroll} contentContainerStyle={[styles.stage, landscape && styles.landscape]} showsVerticalScrollIndicator={false}>
          {stage}
        </ScrollView>
        {controls}
      </View>
    </Modal>
  );
}

const makeStyles = () => StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.bg },
  scroll: { flex: 1 },
  center: { justifyContent: 'center', alignItems: 'center' },
  header: { flexDirection: 'row', gap: 8, justifyContent: 'center', alignItems: 'center', minHeight: 32 },
  time: { fontSize: 14, color: colors.textSecondary, fontVariant: ['tabular-nums'], fontWeight: '500' },
  stage: { flexGrow: 1, justifyContent: 'center', alignItems: 'center', paddingHorizontal: 10, paddingVertical: 12 },
  landscape: { flexDirection: 'row', paddingVertical: 0, gap: 12 },
  identity: { alignItems: 'center', maxWidth: '100%' },
  smallName: { fontSize: 20 },
  smallWords: { fontSize: 16, lineHeight: 22 },
  sideCaption: { flex: 1, gap: 5 },
  name: { fontSize: 28, fontWeight: '600', textAlign: 'center', maxWidth: '100%' },
  detail: { fontSize: 14, marginTop: 6, maxWidth: '100%' },
  wave: { position: 'absolute', height: 30, borderRadius: radius.pill, paddingHorizontal: 11, flexDirection: 'row', alignItems: 'center', gap: 3 },
  caption: { minHeight: 100, alignItems: 'center', maxWidth: 320, gap: 10 },
  status: { fontSize: 15, fontWeight: '600' },
  words: { fontSize: 19, lineHeight: 28, fontWeight: '500', textAlign: 'center' },
  controls: { flexDirection: 'row', width: '100%', maxWidth: 360, alignSelf: 'center', justifyContent: 'space-between', paddingTop: 6 },
  control: { alignItems: 'center', flex: 1, gap: 9, paddingVertical: 6 },
  disc: { width: 64, height: 64, borderRadius: radius.pill, borderWidth: StyleSheet.hairlineWidth, alignItems: 'center', justifyContent: 'center' },
  label: { fontSize: 14, textAlign: 'center' },
  note: { fontSize: 12, textAlign: 'center', marginTop: 12 },
});
let styles = makeStyles();
onThemeChange(() => { styles = makeStyles(); });
