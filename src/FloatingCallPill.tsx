// #6997 PR2/2 — WeChat-style draggable edge-snapping floating voice call capsule.
import { useContext, useEffect, useMemo, useRef, useState } from 'react';
import { AccessibilityInfo, Animated, PanResponder, Platform, Pressable, StyleSheet, useWindowDimensions, View } from 'react-native';
import { SafeAreaInsetsContext } from 'react-native-safe-area-context';
import AliasAvatar from './AliasAvatar';
import { elevated } from './elevation';
import { Ionicons } from './icons';
import { useTranslation } from './i18n-react';
import './i18n-call';
import { colors, onThemeChange, radius, spacing, themeMode, type as typeScale, weight } from './theme';
import { Text } from './ui-text';
import { formatElapsed } from './voice-input-model';
import type { GlobalCallSnapshot } from './global-call-model';
import {
  createPillDragHandlers, defaultPillPosition, floatingPillStatusKey, PILL_HEIGHT,
  pillPlayableRect, reclampPillOnResize, type FloatingPillBounds, type FloatingPillPosition,
} from './floating-call-pill-model';

export interface FloatingCallPillProps {
  call: GlobalCallSnapshot;
  topInset?: number;
  onReturn: () => void;
  onToggleMute: () => void;
  onEnd: () => void;
}

export default function FloatingCallPill({ call, topInset = 0, onReturn, onToggleMute, onEnd }: FloatingCallPillProps) {
  const { t } = useTranslation();
  const [, setThemeTick] = useState(0);
  useEffect(() => onThemeChange(() => setThemeTick(v => v + 1)), []);

  const { width, height } = useWindowDimensions();
  const insets = useContext(SafeAreaInsetsContext) ?? { top: 0, bottom: 0, left: 0, right: 0 };
  const bounds: FloatingPillBounds = useMemo(
    () => ({ width, height, topInset, bottomInset: insets.bottom, leftInset: insets.left, rightInset: insets.right }),
    [width, height, topInset, insets.bottom, insets.left, insets.right],
  );
  const playable = pillPlayableRect(bounds);

  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(id);
  }, []);

  const [reducedMotion, setReducedMotion] = useState(true);
  const pulse = useRef(new Animated.Value(1)).current;
  useEffect(() => {
    let alive = true;
    void AccessibilityInfo.isReduceMotionEnabled().then(v => { if (alive) setReducedMotion(v); }).catch(() => {});
    const sub = AccessibilityInfo.addEventListener('reduceMotionChanged', setReducedMotion);
    return () => { alive = false; sub?.remove(); };
  }, []);

  const isMuted = call.view.muted;
  useEffect(() => {
    if (reducedMotion || isMuted) { pulse.setValue(1); return; }
    const step = (toValue: number) => Animated.timing(pulse, {
      toValue, duration: 750, useNativeDriver: Platform.OS !== 'web', isInteraction: false,
    });
    const loop = Animated.loop(Animated.sequence([step(0.35), step(1)]));
    loop.start();
    return () => { loop.stop(); pulse.setValue(1); };
  }, [reducedMotion, isMuted, pulse]);

  const [dragging, setDragging] = useState(false);
  const boundsRef = useRef(bounds);
  boundsRef.current = bounds;
  const reducedRef = useRef(reducedMotion);
  reducedRef.current = reducedMotion;

  const posRef = useRef<FloatingPillPosition>(defaultPillPosition(bounds));
  const posAnim = useRef(new Animated.ValueXY({ x: posRef.current.x, y: posRef.current.y })).current;

  useEffect(() => {
    const next = reclampPillOnResize(posRef.current, bounds);
    posRef.current = next;
    posAnim.setValue({ x: next.x, y: next.y });
  }, [bounds, posAnim]);

  const dragHandlersRef = useRef<ReturnType<typeof createPillDragHandlers> | null>(null);
  if (!dragHandlersRef.current) {
    dragHandlersRef.current = createPillDragHandlers({
      getBounds: () => boundsRef.current,
      getPosition: () => posRef.current,
      onDragChange: setDragging,
      onMove: next => { posRef.current = next; posAnim.setValue({ x: next.x, y: next.y }); },
      onSnap: next => {
        posRef.current = next;
        if (reducedRef.current) { posAnim.setValue({ x: next.x, y: next.y }); return; }
        Animated.spring(posAnim, {
          toValue: { x: next.x, y: next.y }, useNativeDriver: Platform.OS !== 'web',
          damping: 22, stiffness: 240, mass: 0.8, isInteraction: false,
        }).start();
      },
    });
  }

  // Created once with empty deps so dragging never resets mid-gesture (composer-resize.ts contract).
  const panResponder = useMemo(() => PanResponder.create(dragHandlersRef.current!), []);
  const guardTap = (fn: () => void) => () => { if (!dragHandlersRef.current?.recentlyDragged()) fn(); };

  const surfaceBg = themeMode() === 'dark' ? colors.floatingBg : colors.card;
  const elapsed = formatElapsed(Math.max(0, now - call.target.since));
  const statusLabel = t(floatingPillStatusKey(call.view));
  const webDragStyle = Platform.OS === 'web'
    ? ({ cursor: dragging ? 'grabbing' : 'grab', touchAction: 'none', userSelect: 'none' } as any)
    : undefined;

  return (
    <View pointerEvents="box-none" style={styles.overlay} testID="floating-call-overlay">
      <Animated.View
        testID="floating-call-pill"
        {...panResponder.panHandlers}
        style={[
          styles.pill,
          { width: playable.pillW, backgroundColor: colors.card },
          elevated('floating') as any,
          { transform: posAnim.getTranslateTransform() },
          webDragStyle,
        ]}
      >
        <Pressable
          testID="floating-call-return"
          accessibilityRole="button"
          accessibilityLabel={t('call.floating.return', { name: call.target.alias })}
          accessibilityHint={t('call.floating.dragHint')}
          onPress={guardTap(onReturn)}
          style={({ pressed }) => [styles.bodyBtn, { opacity: pressed ? 0.78 : 1 }]}
        >
          <View style={styles.avatarWrap}>
            <AliasAvatar alias={call.target.alias} size={34} />
            <Animated.View
              testID="floating-call-dot"
              style={[styles.liveDot, { backgroundColor: isMuted ? colors.textMuted : colors.running, borderColor: surfaceBg, opacity: isMuted ? 1 : pulse }]}
            />
          </View>
          <View style={styles.meta}>
            <Text numberOfLines={1} style={[styles.alias, { color: colors.text }]}>{call.target.alias}</Text>
            <View style={styles.subRow}>
              <Text testID="floating-call-timer" numberOfLines={1} style={[styles.timer, { color: isMuted ? colors.textMuted : colors.running }]}>{elapsed}</Text>
              <Text numberOfLines={1} style={[styles.status, { color: colors.textSecondary }]}>{`· ${statusLabel}`}</Text>
            </View>
          </View>
        </Pressable>

        <View style={styles.actions}>
          <Pressable
            testID="floating-call-mute"
            accessibilityRole="button"
            accessibilityLabel={t(isMuted ? 'chat.call.unmute' : 'chat.call.mute')}
            onPress={guardTap(onToggleMute)}
            style={({ pressed }) => [styles.iconHit, { opacity: pressed ? 0.7 : 1 }]}
          >
            <View style={[styles.iconCircle, { backgroundColor: isMuted ? colors.tonalBg : colors.subtleFill }]}>
              <Ionicons name={isMuted ? 'mic-off' : 'mic-outline'} size={17} color={isMuted ? colors.accent : colors.text} />
            </View>
          </Pressable>
          <Pressable
            testID="floating-call-hangup"
            accessibilityRole="button"
            accessibilityLabel={t('chat.call.end')}
            onPress={guardTap(onEnd)}
            style={({ pressed }) => [styles.iconHit, { opacity: pressed ? 0.72 : 1 }]}
          >
            <View style={[styles.iconCircle, { backgroundColor: colors.failed }]}>
              <Ionicons name="call" size={16} color={colors.onSolid} style={styles.hangIcon} />
            </View>
          </Pressable>
        </View>
      </Animated.View>
    </View>
  );
}

const makeStyles = () => StyleSheet.create({
  overlay: { position: 'absolute', top: 0, right: 0, bottom: 0, left: 0, zIndex: 900, elevation: 16 },
  pill: { position: 'absolute', top: 0, left: 0, height: PILL_HEIGHT, borderRadius: radius.pill, flexDirection: 'row', alignItems: 'center', paddingLeft: spacing.sm, paddingRight: 4 },
  bodyBtn: { flex: 1, minHeight: 44, flexDirection: 'row', alignItems: 'center', gap: spacing.xs, overflow: 'hidden' },
  avatarWrap: { position: 'relative', width: 34, height: 34, flexShrink: 0 },
  liveDot: { position: 'absolute', right: -1, bottom: -1, width: 11, height: 11, borderRadius: radius.pill, borderWidth: 2 },
  meta: { flex: 1, minWidth: 0, justifyContent: 'center' },
  alias: { fontSize: typeScale.small, fontWeight: weight.strong, lineHeight: 17 },
  subRow: { flexDirection: 'row', alignItems: 'center', gap: 4, marginTop: 1 },
  timer: { fontSize: typeScale.caption, fontWeight: weight.medium, fontVariant: ['tabular-nums'], lineHeight: 15 },
  status: { fontSize: typeScale.caption, lineHeight: 15, flexShrink: 1 },
  actions: { flexDirection: 'row', alignItems: 'center', flexShrink: 0 },
  iconHit: { width: 44, height: 44, alignItems: 'center', justifyContent: 'center' },
  iconCircle: { width: 32, height: 32, borderRadius: radius.pill, alignItems: 'center', justifyContent: 'center' },
  hangIcon: { transform: [{ rotate: '135deg' }] },
});

let styles = makeStyles();
onThemeChange(() => { styles = makeStyles(); });
