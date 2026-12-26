import { useMemo, useState } from 'react';
import { FlatList, Modal, Platform, Pressable, StyleSheet, View } from 'react-native';
import { Ionicons } from './icons';
import { useTranslation } from './i18n-react';
import './i18n-studio';
import ModalKeyboardAvoider from './ModalKeyboardAvoider';
import { withBasePadding } from './modal-safe-area';
import { useModalSafePadding } from './safe-area-runtime';
import { StudioPersonMark } from './StudioPersonMark';
import { useStudioPalette } from './studio-appearance';
import { STUDIO_CALL_TOUCH_TARGET } from './studio-layout';
import type { StudioMember } from './studio-model';
import { studioCallDirectory, type StudioCallStatus, type StudioCallTarget } from './studio-node-call';
import { radius } from './theme';
import { Text, TextInput } from './ui-text';

type Props = {
  members: readonly StudioMember[];
  aliases: ReadonlyMap<string, string>;
  teams: ReadonlyMap<string, string>;
  selectedId: string | null;
  activeTarget: StudioCallTarget | null;
  activeStatus?: StudioCallStatus;
  loading: boolean;
  compact: boolean;
  onOpen: () => void;
  onCall: (id: string) => void;
};
type Interaction = { pressed: boolean; hovered?: boolean; focused?: boolean };

export function StudioCallLauncher(props: Props) {
  const P = useStudioPalette();
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  const label = t('studio.call.voiceCall');
  const effectiveStatus: StudioCallStatus = props.activeTarget ? (props.activeStatus ?? 'connected') : 'idle';
  const isConnected = effectiveStatus === 'connected';
  const isDialing = effectiveStatus === 'dialing';
  const isFailed = effectiveStatus === 'failed';
  const bg = isConnected ? P.emeraldSoft : isFailed ? P.amberSoft : isDialing ? P.inputBg : P.cyanSoft;
  const iconName = isConnected ? 'call' : isFailed ? 'refresh-outline' : 'call-outline';
  const iconColor = isConnected ? P.workspace.success : isFailed ? P.workspace.attention : isDialing ? P.textSecondary : P.cyan;
  const text = isFailed
    ? t('studio.call.retry')
    : isDialing
      ? (props.compact ? t('studio.call.short') : t('studio.call.calling'))
      : (props.compact ? t('studio.call.short') : label);
  return <>
    <Pressable testID="studio-call-launcher" accessibilityRole="button" accessibilityLabel={label}
      accessibilityState={{ expanded: open }}
      onPress={() => { props.onOpen(); setOpen(true); }}
      style={({ pressed, hovered, focused }: Interaction) => ({
        flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 6,
        minWidth: STUDIO_CALL_TOUCH_TARGET, minHeight: STUDIO_CALL_TOUCH_TARGET, height: STUDIO_CALL_TOUCH_TARGET,
        paddingHorizontal: props.compact ? 7 : 10, borderRadius: radius.item,
        borderWidth: 1, borderColor: focused ? P.cyan : hovered ? P.cyanBorder : 'transparent',
        backgroundColor: pressed ? P.cardHoverBg : bg,
      })}>
      <Ionicons name={iconName} size={16} color={iconColor} />
      <Text numberOfLines={1} style={{ color: P.textBright, fontSize: 13, fontWeight: '500' }}>
        {text}
      </Text>
    </Pressable>
    {open && <CallPicker {...props} onClose={() => setOpen(false)} />}
  </>;
}

// Only build the directory while open. The map's search and selection stay untouched.
function CallPicker({ members, aliases, teams, selectedId, activeTarget, activeStatus, loading, onCall, onClose }: Props & { onClose: () => void }) {
  const P = useStudioPalette();
  const { t } = useTranslation();
  const safe = useModalSafePadding('overlay');
  const [focused, setFocused] = useState(false);
  const [query, setQuery] = useState('');
  const people = useMemo(() => studioCallDirectory(members, aliases, teams, selectedId),
    [members, aliases, teams, selectedId]);
  const q = query.trim().toLowerCase();
  const results = useMemo(() => q ? people.filter(row => row.search.includes(q)) : people, [people, q]);
  return <Modal transparent visible animationType="fade" onRequestClose={onClose}>
    <ModalKeyboardAvoider scrim="rgba(0,0,0,0.38)"
      style={[{ alignItems: 'center', justifyContent: 'center' }, withBasePadding(safe, 16)]}>
      <Pressable accessible={false} style={StyleSheet.absoluteFill} onPress={onClose} />
      <View testID="studio-call-picker" accessibilityViewIsModal style={{
        width: '100%', maxWidth: 416, maxHeight: 524, flexShrink: 1, padding: 16, gap: 12,
        borderRadius: radius.surface, borderWidth: 1, borderColor: P.border, backgroundColor: P.panelBg,
      }}>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
          <Ionicons name="call-outline" size={19} color={P.cyan} />
          <Text accessibilityRole="header" style={{ flex: 1, fontSize: 18, fontWeight: '600', color: P.textBright }}>
            {t('studio.call.voiceCall')}
          </Text>
          <Pressable testID="studio-call-picker-close" accessibilityRole="button" accessibilityLabel={t('studio.call.close')}
            onPress={onClose} style={{ width: STUDIO_CALL_TOUCH_TARGET, height: STUDIO_CALL_TOUCH_TARGET, minWidth: STUDIO_CALL_TOUCH_TARGET, minHeight: STUDIO_CALL_TOUCH_TARGET, alignItems: 'center', justifyContent: 'center' }}>
            <Ionicons name="close" size={22} color={P.textSecondary} />
          </Pressable>
        </View>
        {activeTarget ? (() => {
          const status = activeStatus ?? 'connected';
          const isFailed = status === 'failed';
          const isDialing = status === 'dialing';
          return (
            <Pressable
              accessibilityRole="button"
              testID={isFailed ? 'studio-call-launcher-retry' : 'studio-call-return'}
              onPress={() => {
                onClose();
                if (isFailed) onCall(activeTarget.nodeId);
              }}
              style={{ flexDirection: 'row', alignItems: 'center', gap: 10, paddingVertical: 10 }}
            >
              <StudioPersonMark alias={activeTarget.alias} avatarUrl={activeTarget.avatarUrl} size={38} />
              <Text numberOfLines={1} style={{ flex: 1, fontSize: 15, color: P.textBright }}>{activeTarget.displayName}</Text>
              <Text style={{ color: isFailed ? P.workspace.attention : isDialing ? P.textSecondary : P.workspace.success }}>
                {t(isFailed ? 'studio.call.retry' : isDialing ? 'studio.call.calling' : 'studio.call.return')}
              </Text>
            </Pressable>
          );
        })() : <>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, paddingHorizontal: 12, height: 40,
            backgroundColor: P.inputBg, borderRadius: radius.item, borderWidth: 1, borderColor: focused ? P.cyan : P.borderBright }}>
            <Ionicons name="search-outline" size={16} color={P.textSecondary} />
            <TextInput testID="studio-call-search" accessibilityLabel={t('studio.call.search')} placeholder={t('studio.call.search')}
              placeholderTextColor={P.textMuted} autoFocus={Platform.OS === 'web'} autoCorrect={false} autoCapitalize="none"
              value={query} onChangeText={setQuery} onFocus={() => setFocused(true)} onBlur={() => setFocused(false)}
              style={{ flex: 1, minWidth: 0, paddingVertical: 0, fontSize: 14, color: P.text,
                ...(Platform.OS === 'web' ? { outlineStyle: 'none' } as object : {}) }} />
            {!!query && <Pressable onPress={() => setQuery('')} hitSlop={6} accessibilityRole="button" accessibilityLabel={t('studio.clear')}>
              <Ionicons name="close-circle" size={17} color={P.textMuted} />
            </Pressable>}
          </View>
          {results.length > 0 ? <>
            <Text style={{ fontSize: 12, color: P.textSecondary }}>{t('studio.call.pick', { n: results.length })}</Text>
            <FlatList testID="studio-call-list" style={{ flexShrink: 1, flexGrow: 0 }} keyboardShouldPersistTaps="handled"
              initialNumToRender={8} windowSize={3} data={results} keyExtractor={row => row.member.nodeId}
              renderItem={({ item: { member, name, detail } }) => (
                <Pressable testID={`studio-call-person-${member.nodeId}`} accessibilityRole="button"
                  accessibilityLabel={t('studio.call.callNode', { name: detail ? name + ' · ' + detail : name })}
                  onPress={() => { onClose(); onCall(member.nodeId); }}
                  style={({ pressed, hovered, focused }: Interaction) => ({
                    flexDirection: 'row', alignItems: 'center', paddingHorizontal: 8, minHeight: 58, gap: 12,
                    borderRadius: radius.item, backgroundColor: pressed || hovered || focused ? P.cardHoverBg : 'transparent',
                  })}>
                  <StudioPersonMark alias={member.alias} avatarUrl={member.avatarUrl} size={36} working={member.status === 'working'} />
                  <View style={{ flex: 1, gap: 3, minWidth: 0 }}>
                    <Text numberOfLines={1} style={{ fontSize: 15, fontWeight: '500', color: P.textBright }}>{name}</Text>
                    <Text numberOfLines={1} style={{ fontSize: 12, color: P.textSecondary }}>
                      {[t(member.status === 'working' ? 'studio.nodeWorkingLive' : 'studio.nodeStatusOnline'), detail].filter(Boolean).join(' · ')}
                    </Text>
                  </View>
                  <Ionicons name="call-outline" size={19} color={P.cyan} />
                </Pressable>
              )} />
          </> : (
            <Text testID="studio-call-empty" style={{ color: P.textSecondary, textAlign: 'center', paddingVertical: 24 }}>
              {t(people.length ? 'studio.call.noMatch' : loading ? 'studio.call.loading' : 'studio.call.unavailable')}
            </Text>
          )}
        </>}
      </View>
    </ModalKeyboardAvoider>
  </Modal>;
}
