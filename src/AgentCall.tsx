import { useEffect, useState, type ComponentProps } from 'react';
import { Linking, Platform, Pressable, ScrollView, StyleSheet, useWindowDimensions, View } from 'react-native';
import { Ionicons } from './icons';
import { useTranslation } from './i18n-react';
import { colors, mixHex, onThemeChange, radius } from './theme';
import { Text } from './ui-text';
import { formatElapsed } from './voice-input-model';
import { useAgentCall, type CallProps } from './useAgentCall';
import { voiceConfirmationAllowed } from './agent-call';
import './i18n-call';

type Icon = ComponentProps<typeof Ionicons>['name'];
function Action({ id, title, icon, onPress, label, tone = 'normal', disabled = false }: {
  id: string; title: string; icon: Icon; onPress(): void;
  label?: boolean; tone?: 'normal' | 'danger' | 'selected' | 'primary' | 'plain'; disabled?: boolean;
}) {
  const backgroundColor = tone === 'danger' ? colors.failed : tone === 'primary' ? colors.solidBrand :
    tone === 'selected' ? colors.tonalBg : tone === 'plain' ? 'transparent' : colors.subtleFill;
  const color = tone === 'danger' || tone === 'primary' ? colors.onSolid :
    tone === 'selected' ? colors.accent : colors.text;
  return (
    <Pressable testID={'call-' + id} accessibilityRole="button" accessibilityLabel={title}
      accessibilityState={{ disabled }} disabled={disabled} onPress={onPress}
      {...(Platform.OS === 'web' ? { title } : {})}
      style={({ pressed, hovered }: any) => [s.action, label && s.labeled, { backgroundColor,
        opacity: disabled ? 0.45 : pressed ? 0.68 : hovered ? 0.84 : 1 }]}>
      <Ionicons name={icon} size={label ? 16 : 19} color={color} style={icon === 'call' && tone === 'danger' ? s.hang : undefined} />
      {label && <Text numberOfLines={1} style={[s.label, { color }]}>{title}</Text>}
    </Pressable>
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

// Real mic history. Idle and muted states must never animate.
function Level({ value }: { value: number }) {
  const [levels, setLevels] = useState<number[]>(() => Array(9).fill(0));
  useEffect(() => {
    if (value > 0) setLevels(prev => [...prev.slice(1), value]);
    else setLevels(Array(9).fill(0));
  }, [value]);
  return <View style={s.wave} accessible={false}>
    {levels.map((v, i) => <View key={i} style={{ height: 3 + Math.min(23, Math.round(v * 40)),
      width: 3, borderRadius: radius.inline, backgroundColor: colors.accent, opacity: 0.36 + i * 0.08 }} />)}
  </View>;
}

export default function AgentCall(props: CallProps) {
  const { t } = useTranslation();
  const c = useAgentCall(props);
  const { stage, live, session } = c;
  const [collapsed, collapse] = useState(false);
  const [width, setWidth] = useState(0);
  const { height } = useWindowDimensions();
  const wide = props.desktop && width >= 610;
  useEffect(() => { if (live.pending || live.playbackFailed || live.stopTarget) collapse(false); }, [live.pending, live.playbackFailed, live.stopTarget]);
  const ready = stage === 'ready';
  const wait = stage === 'checking' || stage === 'connecting';
  const setup = stage === 'needAsr';
  const primary = ready ? 'call.start' : setup && props.onSettings ? 'call.setup' : stage === 'closed' ? 'call.resume' : 'call.retry';
  const help = ready ? 'call.about' : setup ? 'call.setupHelp' : stage === 'targetError' ? 'call.targetHelp' :
    stage === 'inUse' ? 'call.inUseHelp' : stage === 'closed' ? 'call.closedHelp' : 'call.micHelp';
  const title = stage === 'connecting' ? 'chat.call.connecting' : 'call.' + stage;
  const playing = live.output !== 'idle';
  const micStatus = live.muted ? 'chat.call.muted' : live.input === 'listening' ? 'chat.call.listening' : 'call.' + live.input;
  const status = live.output === 'speaking' ? 'chat.call.speaking' : playing ? 'call.buffering' : micStatus;
  const stopping = !!live.stopTarget;
  const pending = !!live.pending && !stopping && live.input !== 'sending';
  const held = !session?.canConfirm();
  const busy = live.input !== 'listening';
  const steerable = !!session?.tasks.controls(live.task);
  const canStop = steerable && !busy;
  const statusShown = live.task && !live.task.terminal && live.task.status === live.caption;
  const hint = t(playing ? 'call.turnHint' : steerable ? 'call.activeHint' : 'call.checkHint');
  const route = live.device || (wide ? c.speech?.output : undefined);
  const spoken = !held && voiceConfirmationAllowed(live.pending);
  const foreground = { color: colors.text };
  const secondary = { color: colors.textSecondary };
  const chip = { backgroundColor: colors.tonalBg };
  const systemSettings = stage === 'unsupported' && (Platform.OS === 'ios' || Platform.OS === 'android');
  const close = <Action id="close" title={t('chat.call.close')} tone="plain" icon="close-outline" onPress={c.end} />;
  return (
    <ScrollView testID="agent-call" onLayout={e => setWidth(e.nativeEvent.layout.width)}
      keyboardShouldPersistTaps="handled" bounces={false}
      style={{ maxHeight: Math.max(160, height - 174), flexGrow: 0,
        backgroundColor: mixHex(colors.card, colors.tonalBg, 0.18), borderColor: colors.border,
        borderBottomWidth: StyleSheet.hairlineWidth }}
      contentContainerStyle={[s.surface, wide && s.wide, collapsed && stage === 'live' && s.collapsed]}>
      {stage !== 'live' ? <>
        <View style={s.row}>
          <View style={[s.badge, chip]}>
            <Ionicons name={setup ? 'mic-outline' : wait ? 'radio-outline' : 'call-outline'} size={20} color={colors.accent} />
          </View>
          <View style={s.fill}>
            <Text style={[s.title, foreground]} numberOfLines={1} accessibilityLiveRegion="polite">
              {ready ? props.alias : t(title)}
            </Text>
            {ready && <Text style={[s.meta, secondary]} numberOfLines={1}>{t('call.title')}</Text>}
          </View>
          {close}
        </View>
        {!wait && <View style={[s.intro, wide && s.indent]}>
          <Text style={[s.body, secondary]}>{t(ready && !c.speech?.canSend ? 'call.legacy' : help, { name: props.alias })}</Text>
          <View style={[s.actions, !wide && s.wrap]}>
            {ready && <View style={[s.sources, wide && s.fill]}>
              <Text numberOfLines={1} style={[s.meta, secondary]}>{t('call.input')} · {c.speech?.input}</Text>
              <Text numberOfLines={1} style={[s.meta, secondary]}>{t('call.output')} · {c.speech?.output}</Text>
            </View>}
            {systemSettings && <Action id="permissions" label icon="settings-outline" title={t('call.permissions')}
              onPress={() => void Linking.openSettings().catch(() => {})} />}
            {ready && props.onSettings && <Action id="settings" icon="options-outline" title={t('call.setup')} onPress={c.settings} />}
            <Action id={ready ? 'start' : setup && props.onSettings ? 'setup' : 'retry'} label tone="primary"
              icon={ready ? 'call' : setup && props.onSettings ? 'options-outline' : 'refresh'}
              title={t(primary)} onPress={ready ? () => void c.start() : setup && props.onSettings ? c.settings : c.retry} />
          </View>
        </View>}
      </> : <>
        <View style={s.row}>
          <Pressable accessibilityRole="button" testID="call-toggle"
            accessibilityLabel={t(collapsed ? 'call.expand' : 'call.collapse')} accessibilityState={{ expanded: !collapsed }}
            onPress={() => collapse(v => !v)} style={[s.row, s.fill]}>
            {wide && <Level value={live.muted || playing ? 0 : c.level} />}
            <View style={s.fill}>
              <View style={s.tight}>
                <Text style={[s.title, foreground, s.shrink]} numberOfLines={1}>{t(status)}</Text>
                <Ionicons name={collapsed ? 'chevron-down' : 'chevron-up'} size={12} color={colors.textMuted} />
              </View>
              <View style={s.tight}>
                <Timer since={live.since} />
                {!wide && <Level value={live.muted || playing ? 0 : c.level} />}
                {wide && <Text numberOfLines={1} style={[s.meta, secondary, s.shrink]}>{live.mic || t('call.device')} · {route}</Text>}
              </View>
            </View>
          </Pressable>
          <View style={s.tools}>
            <Action id="mic" icon={live.muted ? 'mic-off' : 'mic-outline'} label={wide}
              title={t(live.muted ? 'chat.call.unmute' : 'chat.call.mute')} tone={live.muted ? 'selected' : 'normal'}
              onPress={() => session?.mute()} />
            <Action id="speaker" icon={live.quiet ? 'volume-mute-outline' : 'volume-high-outline'}
              title={t(live.quiet ? 'call.unquiet' : 'call.quiet')} tone={live.quiet ? 'selected' : 'normal'}
              onPress={() => session?.setQuiet(!live.quiet)} />
            <Action id="hangup" icon="call" tone="danger" title={t('chat.call.end')} onPress={c.end} />
          </View>
        </View>
        {!collapsed && <View style={[s.details, wide && s.detailWide]}>
          {!wide && !!route && <View style={s.tight}>
            <Ionicons name="headset-outline" size={14} color={colors.textSecondary} />
            <Text numberOfLines={1} style={[s.meta, secondary, s.shrink]}>{t('call.route')} · {route}</Text>
          </View>}
          {live.task && <View style={[s.tight, s.task, { backgroundColor: colors.card, borderColor: colors.border }]} testID="call-task">
            <View style={s.fill}>
              {!!live.taskTitle && <Text testID="call-task-subject" style={[s.label, foreground]}
                numberOfLines={stopping ? 2 : 1}>{live.taskTitle}</Text>}
              <View style={s.tight}>
                <Ionicons name={live.task.terminal ? 'chatbubble-ellipses-outline' : 'time-outline'} size={14} color={colors.accent} />
                <Text numberOfLines={2} style={[s.meta, secondary, s.shrink]}>{live.task.status}</Text>
                <Text style={[s.time, secondary]}>{live.task.time}</Text>
              </View>
            </View>
            {canStop && !pending && !stopping && <Action id="stop-task" icon="stop-circle-outline" label tone="plain"
              title={t('call.stopTask')} onPress={() => session?.requestStop(live.task)} />}
          </View>}
          {!stopping && (pending || live.heard) && <View testID="call-transcript" style={[s.transcript, { backgroundColor: colors.card }]}>
            <Text style={[s.meta, { color: colors.accent }]}>{t(live.heard ? 'call.capturing' : held ? 'call.blocked' : live.followUp ? 'call.supplement' : 'call.next')}</Text>
            <ScrollView nestedScrollEnabled style={s.scroll}>
              <Text style={[s.body, foreground]} selectable>{live.heard || live.pending}</Text>
            </ScrollView>
          </View>}
          {live.playbackFailed && <Text accessibilityRole="alert" style={[s.meta, secondary]}>{t('call.playbackError')}</Text>}
          <View style={[s.actions, !wide && s.wrap]}>
            <Text testID="call-caption" accessibilityLiveRegion="polite" style={[s.body, foreground, wide ? s.fill : s.caption]} numberOfLines={3}>
              {stopping ? t('call.stopReview') : pending && spoken ? t(playing ? 'call.afterPrompt' : live.followUp ? 'call.appendHint' : 'call.confirmHint') :
                !pending && statusShown ? hint : live.caption}
            </Text>
            <View style={[s.tools, s.actionGroup]}>
              {playing && !stopping && <Action id="cut" icon="pause-outline" label tone="plain" title={t('call.pause')} onPress={() => session?.cut()} />}
              {stopping ? <>
                <Action id="keep" icon="play" label title={t('call.stopCancel')} onPress={() => session?.cancelStop()} />
                <Action id="stop-confirm" icon="stop" label tone="danger" title={t('call.stopConfirm')}
                  disabled={busy} onPress={() => void session?.confirmStop()} />
              </> : pending ? <>
                <Action id="discard" icon="close" tone="plain" title={t('call.discard')} onPress={() => session?.dismiss()} />
                <Action id="edit" icon="create-outline" label={!!held} tone="plain" title={t('call.toDraft')} onPress={c.edit} />
                {!held && <Action id="send" icon="arrow-up" label tone="primary" disabled={live.input !== 'listening'}
                  title={t(live.followUp ? 'call.append' : 'call.send')} onPress={() => void session?.confirm()} />}
              </> : <>
                {!playing && <Action id="replay" label icon="play-outline" tone="plain" title={t('call.replay')} onPress={() => session?.replay()} />}
                {live.task && !live.task.terminal && <Action id="status" icon="refresh-outline" label tone="plain"
                  title={t('call.status')} onPress={() => session?.status()} />}
                {live.uncertain && !live.task && <Action id="status" icon="pulse-outline" label title={t('call.status')} onPress={() => session?.status()} />}
              </>}
            </View>
          </View>
        </View>}
      </>}
    </ScrollView>
  );
}

const createStyles = () => StyleSheet.create({
  surface: { paddingHorizontal: 16, paddingTop: 10, paddingBottom: 8, gap: 8 },
  task: { borderRadius: radius.control, borderWidth: StyleSheet.hairlineWidth, paddingLeft: 12, paddingRight: 6, paddingVertical: 7 },
  wide: { paddingHorizontal: 22, paddingVertical: 14 },
  collapsed: { paddingVertical: 5 },
  fill: { flex: 1, minWidth: 0 },
  shrink: { flexShrink: 1, minWidth: 0 },
  intro: { gap: 12 },
  indent: { paddingLeft: 50 },
  details: { gap: 8 },
  detailWide: { paddingLeft: 54 },
  scroll: { maxHeight: 96 },
  actionGroup: { gap: 3, maxWidth: '100%', flexWrap: 'wrap', justifyContent: 'flex-end' },
  transcript: { borderRadius: radius.control, paddingVertical: 9, paddingHorizontal: 12, gap: 4 },
  row: { flexDirection: 'row', alignItems: 'center', gap: 10, minHeight: 44 },
  tight: { flexDirection: 'row', alignItems: 'center', gap: 7 },
  tools: { flexDirection: 'row', alignItems: 'center', gap: 7 },
  actions: { flexDirection: 'row', alignItems: 'center', gap: 10, justifyContent: 'flex-end' },
  wrap: { flexWrap: 'wrap' },
  caption: { width: '100%' },
  sources: { flexDirection: 'row', gap: 16, flexWrap: 'wrap', marginRight: 'auto', flexShrink: 1 },
  title: { fontSize: 15, fontWeight: '600', lineHeight: 21 },
  body: { fontSize: 14, lineHeight: 21 },
  time: { fontSize: 12, fontVariant: ['tabular-nums'], lineHeight: 18 },
  meta: { fontSize: 12, lineHeight: 18 },
  badge: { width: 40, height: 40, borderRadius: radius.pill, alignItems: 'center', justifyContent: 'center' },
  wave: { flexDirection: 'row', alignItems: 'center', gap: 2, height: 18 },
  action: { justifyContent: 'center', alignItems: 'center', height: 44, minWidth: 44, borderRadius: radius.pill, paddingHorizontal: 10 },
  labeled: { flexDirection: 'row', gap: 5, paddingHorizontal: 11 },
  label: { fontSize: 14, fontWeight: '600' },
  hang: { transform: [{ rotate: '135deg' }] },
});
let s = createStyles();
onThemeChange(() => { s = createStyles(); });
