import { useEffect, useRef, useState } from 'react';
import { Platform, Pressable, ScrollView, View } from 'react-native';
import { shadowOnly } from './elevation';
import { useTranslation } from './i18n-react';
import './i18n-parallel-sessions';
import { Ionicons } from './icons';
import { parallelRadioKeys, ParallelSlots } from './ParallelSessions';
import { sessionOccupancy, type AttachmentChoice, type ParallelTarget, type SessionCapacity, type SessionSlot } from './parallel-sessions';
import { colors, radius, spacing, themeMode, type as size, weight } from './theme';
import { uiScale } from './ui-scale';
import { Text } from './ui-text';
import { usePoll } from './usePoll';

type Props = {
  state: SessionCapacity;
  slots: readonly SessionSlot[];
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
export function ChatParallelSessions({ state, slots, fetchedAt, stale, active, busy, open, setOpen,
  mobileWidth, roomHeight, onHeightChange, refresh, target, attachmentChoice, onChoose, onLocate }: Props) {
  const { t } = useTranslation();
  useEffect(() => () => onHeightChange?.(0), [onHeightChange]);
  const mobile = mobileWidth !== undefined;
  const [width, setWidth] = useState(mobileWidth ?? 0);
  const fontScale = Math.max(1, uiScale().fontMultiplier);
  const scaledWidth = width / fontScale;
  const wide = scaledWidth >= 560;
  // Leave room for input, model picker and route controls. Keep at least
  // one slot reachable when the soft keyboard takes most of a small screen.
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
  const compact = scaledWidth < 360 && queued && !stale && !full;
  // A shrinking limit can leave more running jobs than slots. Never show a
  // misleading full meter (or stale capacity) in place of that explanation.
  const draining = counts.count > counts.max;
  // Drop the decoration before wrapping the count or squeezing the routing
  // buttons. Each bar uses 4pt plus a 3pt gap.
  const meter = mobile && !stale && !draining && scaledWidth >= 330 + counts.max * 7;
  const mobileStatus = !stale && draining && scaledWidth < 390
    ? t('parallel.mobileDraining', counts) + queued
    : stale || full ? summary
    : t(scaledWidth < 310 ? 'parallel.compact' : 'parallel.mobileCount', counts) + queued;
  // In dark themes the card and track are almost the same shade, and there
  // is no raised shadow. Use the lighter surface edge for the selected tab.
  const selectedFill = !mobile ? colors.tonalBg : themeMode() === 'dark' ? colors.floatingBorder : colors.card;
  const small = { fontSize: size.small, lineHeight: 18, color: colors.textSecondary } as const;
  const emphasis = { ...small, fontWeight: weight.strong, color: colors.text } as const;
  return <View testID="composer-parallel" onLayout={e => {
    setWidth(e.nativeEvent.layout.width);
    onHeightChange?.(e.nativeEvent.layout.height);
  }}
    style={mobile ? { paddingHorizontal: spacing.lg } : {
      paddingHorizontal: spacing.md, borderTopWidth: 1, borderTopColor: colors.border, backgroundColor: colors.card,
    }}>
    {open && !stale && <ScrollView testID="composer-parallel-list" keyboardShouldPersistTaps="handled" nestedScrollEnabled
      style={{ maxHeight: listHeight, flexGrow: 0 }} contentContainerStyle={{ paddingVertical: spacing.sm, gap: spacing.xs }}>
      <ParallelSlots slots={slots} width={width - 2 * (mobile ? spacing.lg : spacing.md)} prefix="composer" onLocate={id => { setOpen(false); onLocate(id); }} />
      {target === 'auto' && <Text style={small}>{t('parallel.routeHelp')}</Text>}
    </ScrollView>}
    <View style={{ minHeight: mobile ? 44 : 46, flexDirection: 'row', alignItems: 'center', gap: spacing.sm }}>
      <Pressable testID="composer-parallel-toggle" accessibilityRole="button"
        {...keepDraftFocus}
        accessibilityState={{ expanded: open && !stale }} aria-expanded={open && !stale}
        accessibilityLabel={[t('parallel.title'), summary, stale && t('parallel.refresh')].filter(Boolean).join(' · ')}
        onPress={() => {
          if (!stale) setOpen(!open);
          if (stale || (!open && Date.now() - lastRead.current >= 1_000)) void refresh();
        }}
        style={({ pressed }) => ({ flex: 1, minWidth: 0, minHeight: 44, flexDirection: 'row',
          alignItems: 'center', gap: spacing.sm, opacity: pressed ? 0.65 : 1 })}>
        {meter && <View style={{ flexDirection: 'row', gap: 3 }} accessible={false}>
          {Array.from({ length: counts.max }, (_, i) => (
            <View key={i} style={{ width: 4, height: 14, borderRadius: radius.mark,
              backgroundColor: i < counts.count ? colors.running : colors.border }} />
          ))}
        </View>}
        {!mobile && scaledWidth >= 310 && <Ionicons name="layers-outline" size={17} color={colors.accent} />}
        <View style={{ flexShrink: 1, minWidth: 0, flexDirection: wide ? 'row' : 'column', gap: wide ? spacing.sm : 0 }}>
          {!mobile && <Text style={emphasis}>{t('parallel.title')}</Text>}
          <Text testID="composer-parallel-summary" style={[small, { fontVariant: ['tabular-nums'],
            color: stale || full || state.waiting ? colors.blocked : colors.textSecondary },
            mobile && { fontSize: 13, fontWeight: weight.medium, color: stale || draining ? colors.blocked : colors.text }]}>
            {mobile ? mobileStatus : compact ? t('parallel.compact', counts) + queued : summary}
          </Text>
        </View>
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
                mobile && { fontWeight: selected ? weight.strong : weight.regular }]}>{t('parallel.' + mode)}</Text>
            </View>}
          </Pressable>;
        })}
      </View>}
    </View>
    {note && (pinned || open || !!attachmentChoice) && <Text testID="composer-parallel-hint" accessibilityLiveRegion="polite"
      style={[small, { color: primaryBusy && (pinned || full) ? colors.blocked : colors.textSecondary, paddingBottom: spacing.sm }]}>{t(note)}</Text>}
  </View>;
}
