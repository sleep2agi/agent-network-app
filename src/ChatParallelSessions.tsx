import { useChatTheme } from './chat-theme';
import { useEffect, useRef, useState } from 'react';
import { Platform, Pressable, ScrollView, View } from 'react-native';
import { shadowOnly } from './elevation';
import { useTranslation } from './i18n-react';
import './i18n-parallel-sessions';
import { Ionicons } from './icons';
import { parallelRadioKeys } from './ParallelSessions';
import { ChatWorkList } from './ChatWorkList';
import type { ChatWork } from './chat-work';
import { sessionOccupancy, type AttachmentChoice, type ParallelTarget, type SessionCapacity } from './parallel-sessions';
import { radius, spacing, type as size, weight } from './theme';
import { uiScale } from './ui-scale';
import { Text } from './ui-text';
import { usePoll } from './usePoll';

type Props = {
  state: SessionCapacity;
  work: ChatWork | null;
  fetchedAt: number;
  stale: boolean;
  active: boolean;
  busy: boolean;
  open: boolean;
  setOpen: (open: boolean) => void;
  roomHeight: number;
  mobileWidth?: number;
  onHeightChange?: (height: number) => void;
  refresh: () => Promise<unknown>;
  target: ParallelTarget | null;
  attachmentChoice?: AttachmentChoice;
  onChoose: (primary: boolean) => void;
  onLocate: (taskId: string) => void;
};

const keepDraftFocus = Platform.OS === 'web' ? {
  onMouseDown: (e: React.MouseEvent) => {
    if (document.activeElement?.tagName === 'TEXTAREA') e.preventDefault();
  },
} : null;

// A one-message choice, separate from the node's restart-required settings.
export function ChatParallelSessions({ state, work, fetchedAt, stale, active, busy, open, setOpen,
  mobileWidth, roomHeight, onHeightChange, refresh, target, attachmentChoice, onChoose, onLocate }: Props) {
  const { colors, mode: chatMode } = useChatTheme();
  const { t } = useTranslation();
  useEffect(() => () => onHeightChange?.(0), [onHeightChange]);
  const mobile = mobileWidth !== undefined;
  const [width, setWidth] = useState(mobileWidth ?? 0);
  const fontScale = Math.max(1, uiScale().fontMultiplier);
  const scaledWidth = width / fontScale;
  const wide = scaledWidth >= 560;
  // Leave room for input, model picker and route controls. Keep at least
  // one task reachable when the soft keyboard takes most of a small screen.
  const listHeight = Math.max(56, Math.min(280 * fontScale, (roomHeight - 170) * 0.65));
  const lastRead = useRef(fetchedAt);
  lastRead.current = fetchedAt;
  // Reuse the composer's authorized read and in-flight request. No extra first
  // paint request, idle timer or history fetch just to show the capacity.
  const observing = active && (open || busy || !!state.slots.length || !!state.waiting || stale);
  usePoll(() => {
    if (Date.now() - lastRead.current >= 1_000) return refresh();
  }, 5_000, [refresh], observing);

  const full = state.slots.length >= state.max_slots;
  const primaryBusy = state.slots.some(slot => slot.slot === 1);
  const pinned = target !== null && target !== 'auto';
  const note = stale || !target ? null : pinned && primaryBusy ? 'parallel.primaryBusy'
    : target === 'primary' ? 'parallel.primaryNext' : full ? 'parallel.allBusy'
    : target !== 'auto' ? null : attachmentChoice === 'images' ? 'parallel.imageAuto'
    : attachmentChoice === 'attachments' ? 'parallel.attachmentAuto' : null;
  const counts = { count: state.slots.length, max: state.max_slots };
  const queued = state.waiting ? ' · ' + t('parallel.waiting', { n: state.waiting }) : '';
  const summary = stale ? t('parallel.unavailable') : t(sessionOccupancy(state), counts) + queued;
  const draining = counts.count > counts.max;
  const workStatus = stale ? summary : draining ? t(mobile && scaledWidth < 390 ? 'parallel.mobileDraining' : 'parallel.draining', counts) + queued
    : counts.count ? t('parallel.workingCount', { n: counts.count }) + (queued || (full ? ' · ' + t('parallel.atLimit') : ''))
    : state.waiting ? t('parallel.waiting', { n: state.waiting }) : t('parallel.noWork');
  // In dark themes the card and track are almost the same shade, and there
  // is no raised shadow. Use the lighter surface edge for the selected tab.
  const selectedFill = !mobile ? colors.tonalBg : chatMode === 'dark' ? colors.floatingBorder : colors.card;
  const small = { fontSize: size.small, lineHeight: 18, color: colors.textSecondary } as const;
  const emphasis = { ...small, fontWeight: weight.strong, color: colors.text } as const;
  return <View testID="composer-parallel" onLayout={e => {
    setWidth(e.nativeEvent.layout.width);
    onHeightChange?.(e.nativeEvent.layout.height);
  }}
    style={mobile ? { paddingHorizontal: spacing.lg } : {
      paddingHorizontal: spacing.md, borderTopWidth: 1, borderTopColor: colors.border, backgroundColor: colors.card,
    }}>
    {open && work && !stale && <ScrollView testID="composer-parallel-list" keyboardShouldPersistTaps="handled" nestedScrollEnabled
      style={{ maxHeight: listHeight, flexGrow: 0 }} contentContainerStyle={{ paddingVertical: spacing.xs, gap: spacing.xs }}>
      <ChatWorkList state={state} work={work} wide={wide} onLocate={id => { setOpen(false); onLocate(id); }} />
      {target === 'auto' && <Text style={small}>{t('parallel.routeHelp')}</Text>}
    </ScrollView>}
    <View style={{ minHeight: mobile ? 44 : 46, flexDirection: 'row', alignItems: 'center', gap: spacing.sm }}>
      <Pressable testID="composer-parallel-toggle" accessibilityRole="button"
        {...keepDraftFocus}
        accessibilityState={{ expanded: open && !stale }} aria-expanded={open && !stale}
        accessibilityLabel={[t('parallel.progress'), summary, stale && t('parallel.refresh')].filter(Boolean).join(' · ')}
        onPress={() => {
          if (!stale) setOpen(!open);
          if (stale || (!open && Date.now() - lastRead.current >= 1_000)) void refresh();
        }}
        style={({ pressed }) => ({ flex: 1, minWidth: 0, minHeight: 44, flexDirection: 'row',
          alignItems: 'center', gap: spacing.sm, opacity: pressed ? 0.65 : 1 })}>
        {scaledWidth >= 340 && <Ionicons name="list-outline" size={18} color={colors.textSecondary} />}
        <Text testID="composer-parallel-summary" style={{ flexShrink: 1, minWidth: 0,
          fontVariant: ['tabular-nums'], fontSize: mobile ? 13 : size.small, lineHeight: 18,
          fontWeight: weight.medium, color: stale || draining ? colors.blocked : colors.text }}>
          {workStatus}
        </Text>
        <Ionicons name={stale ? 'refresh' : open ? 'chevron-down' : 'chevron-up'} size={15} color={colors.textSecondary} />
      </Pressable>
      {target === 'attachment' || target === 'command' ? (
        <Text testID="composer-parallel-fixed" style={[emphasis, { color: colors.accent, maxWidth: '45%' }]}>{t('parallel.' + target)}</Text>
      ) : target && <View accessibilityRole="radiogroup" accessibilityLabel={t('parallel.next')}
        style={{ flexDirection: 'row', alignItems: 'center', gap: mobile ? 0 : spacing.xs }}>
        {mobile && <View pointerEvents="none" style={{ position: 'absolute', left: -3, right: -3,
          top: 6, bottom: 6, backgroundColor: colors.subtleFill, borderRadius: radius.pill }} />}
        {wide && !mobile && <Text style={[small, { marginRight: spacing.sm }]}>{t('parallel.next')}</Text>}
        {(['auto', 'primary'] as const).map(mode => {
          const selected = mode === target;
          return <Pressable key={mode} testID={'composer-target-' + mode} accessibilityRole="radio"
            {...keepDraftFocus} {...parallelRadioKeys(selected)}
            accessibilityState={{ checked: selected, selected }} aria-checked={selected}
            accessibilityLabel={t(mode === 'auto' ? 'parallel.chooseAuto' : 'parallel.choosePrimary')}
            onPress={() => onChoose(mode === 'primary')}
            style={{ justifyContent: 'center', minHeight: 44, minWidth: 44 }}>
            {({ pressed }) => <View style={{ borderRadius: mobile ? radius.pill : radius.item, alignItems: 'center',
              paddingHorizontal: mobile && scaledWidth >= 340 ? 12 : spacing.sm, paddingVertical: mobile ? 4 : 6,
              backgroundColor: selected ? selectedFill : pressed ? colors.rowActive : 'transparent',
              ...(mobile && selected ? shadowOnly('raised') : {}) }}>
              <Text style={[emphasis, { color: selected ? colors.accent : colors.textSecondary },
                mobile && { fontWeight: selected ? weight.strong : weight.regular }]}>{t(mode === 'primary' ? 'parallel.continue' : 'parallel.auto')}</Text>
            </View>}
          </Pressable>;
        })}
      </View>}
    </View>
    {note && (pinned || open || !!attachmentChoice) && <Text testID="composer-parallel-hint" accessibilityLiveRegion="polite"
      style={[small, { color: primaryBusy && (pinned || full) ? colors.blocked : colors.textSecondary, paddingBottom: spacing.sm }]}>{t(note)}</Text>}
  </View>;
}
