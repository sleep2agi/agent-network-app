import { t } from './i18n';
import './i18n-accounts';
import { useTranslation } from './i18n-react';
import { useCallback, useEffect, useRef, useState, useSyncExternalStore, type ReactNode } from 'react';
import { Modal, Platform, Pressable, ScrollView, StyleSheet, View, useWindowDimensions } from 'react-native';
import { Text, TextInput } from './ui-text';
import { Ionicons } from './icons';
import type { HubProfile } from './storage';
import { maskedHubHost } from './mask-hub-address';
import { LOCAL_HUB_PROFILE_ID } from './local-hub';
import { avatarRadius, colors, mixHex, onThemeChange, radius, spacing, themeMode } from './theme';
import { ds, fs } from './ui-scale';
import { listenEscapeClose } from './escape-close';
import { elevated } from './elevation';
import ModalKeyboardAvoider from './ModalKeyboardAvoider';
import { useModalSafePadding } from './safe-area-runtime';
import { fullTextTitleRef } from './full-text-title';
import { accountMruSnapshot, accountSwitcherKeyAction, computeMinimalScrollOffset, disambiguatedAccountTag, disambiguatedMaskedHost, isIndependentSwitcherControl, orderProfilesByMru, subscribeAccountMru } from './account-mru';
import { ACCOUNT_NICKNAME_MAX_LEN, accountNicknameFor, accountNicknamesSnapshot, canOpenAccountInNewWindow, setAccountNickname, subscribeAccountNicknames, type AccountNicknamesMap } from './account-nicknames';

type Profile = Pick<HubProfile, 'profileId' | 'serverUrl' | 'username' | 'displayName' | 'requiresReauth'>;

// 读屏仍一次读完「账号 @ 打码主机」；有本地备注名时优先展示备注名。视觉上拆成两行，长账号不会挤掉用来区分同名账号的端口。
export const accountLabel = (
  p: Pick<Profile, 'profileId' | 'serverUrl' | 'username' | 'displayName'>,
  allProfiles?: readonly Pick<Profile, 'profileId' | 'serverUrl' | 'username' | 'displayName'>[],
  nicknames: AccountNicknamesMap = accountNicknamesSnapshot(),
): string => {
  if (p.profileId === LOCAL_HUB_PROFILE_ID) return t('accounts.local');
  const base = `${p.username || p.displayName || '?'} @ ${maskedHubHost(p.serverUrl)}`;
  const tag = disambiguatedAccountTag(p, allProfiles);
  const nick = accountNicknameFor(p.profileId, nicknames);
  if (nick) {
    const user = p.username || p.displayName || '?';
    const core = nick === user ? nick : `${nick} · ${user}`;
    return tag ? `${core} ${tag}` : core;
  }
  return tag ? `${base} ${tag}` : base;
};

const AVATAR_HUES = [212, 165, 30, 258, 345, 196];
const removable = (p: Profile) => p.profileId !== LOCAL_HUB_PROFILE_ID;

// 同名、不同 Hub 的首字头像有稳定的浅色差异。仅当前账号使用主题实色。
export function accountAvatarTone(profile: Profile, current: boolean) {
  if (current) return { fill: colors.solidBrand, ink: colors.onSolid };
  if (!removable(profile)) return { fill: colors.subtleFill, ink: colors.textSecondary };
  let hash = 0;
  for (const ch of `${profile.serverUrl}|${profile.username}`) hash = (hash * 31 + ch.charCodeAt(0)) >>> 0;
  const hue = AVATAR_HUES[hash % AVATAR_HUES.length];
  return themeMode() === 'dark'
    ? { fill: `hsl(${hue}, 24%, 22%)`, ink: `hsl(${hue}, 54%, 82%)` }
    : { fill: `hsl(${hue}, 50%, 94%)`, ink: `hsl(${hue}, 42%, 32%)` };
}

function AccountIdentity({ profile, current, action, allProfiles, nicknames }: { profile: Profile; current: boolean; action?: ReactNode; allProfiles?: readonly Profile[]; nicknames: AccountNicknamesMap }) {
  const local = !removable(profile);
  const rawName = local ? t('accounts.local') : profile.username || profile.displayName || '?';
  const nick = !local ? accountNicknameFor(profile.profileId, nicknames) : '';
  const hasDistinctNick = Boolean(nick && nick !== rawName);
  const primary = nick || rawName;
  const inlineAlias = !local && !nick && profile.displayName && profile.displayName !== rawName ? profile.displayName : undefined;
  const { fill, ink } = accountAvatarTone(profile, current);
  return (
    <>
      <View style={[styles.avatar, { backgroundColor: fill }]}>
        {local ? <Ionicons name="desktop-outline" size={20} color={ink} />
          : <Text fixedSize style={[styles.avatarText, { color: ink }]}>{[...primary][0]?.toUpperCase()}</Text>}
        {current && !profile.requiresReauth ? (
          <View testID="account-switch-current" style={styles.checked}>
            <Ionicons name="checkmark" size={13} color={colors.onAccent} />
          </View>
        ) : null}
      </View>
      <View style={styles.rowCopy}>
        <View style={styles.nameLine}>
          <Text dense style={styles.rowTitle} numberOfLines={1} testID={`account-switch-label-${profile.profileId}`}>
            {primary}{inlineAlias ? <Text dense style={styles.alias}>{`  ${inlineAlias}`}</Text> : null}
          </Text>
          {action}
        </View>
        {!local ? (
          <View style={styles.metaLine}>
            {hasDistinctNick ? (
              <Text dense style={styles.metaUser} numberOfLines={1} testID={`account-switch-username-${profile.profileId}`}>
                {`${rawName} ·`}
              </Text>
            ) : null}
            <Text dense style={styles.host} numberOfLines={1} ellipsizeMode="middle" testID={`account-switch-host-${profile.profileId}`}>
              {disambiguatedMaskedHost(profile, allProfiles)}
            </Text>
          </View>
        ) : null}
      </View>
    </>
  );
}

const HEADER_HEIGHT = 64;
const FOOTER_HEIGHT = 68;

export default function AccountSwitcher({
  visible,
  variant,
  profiles,
  currentId,
  onPick,
  onAdd,
  onRemove,
  onOpenWindow,
  onClose,
}: {
  visible: boolean;
  variant: 'sheet' | 'dialog';
  profiles: readonly Profile[];
  currentId: string | undefined;
  onPick: (profile: Profile) => void;
  onAdd: () => void;
  onRemove?: (profile: Profile) => void;
  onOpenWindow?: (profile: Profile) => void;
  onClose: () => void;
}) {
  useTranslation();
  const safe = useModalSafePadding('overlay');
  const { height, width } = useWindowDimensions();
  const [managing, setManaging] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [nickDraft, setNickDraft] = useState('');
  const [openWinTipId, setOpenWinTipId] = useState<string | null>(null);
  const [focusIdx, setFocusIdx] = useState(0);
  const [kbdNavActive, setKbdNavActive] = useState(false);
  const listRef = useRef<ScrollView | null>(null);
  const scrollYRef = useRef(0);
  const viewportHRef = useRef(0);
  const contentHRef = useRef(0);
  const rowLayoutsRef = useRef<Record<string, { y: number; height: number }>>({});
  const rowNodesRef = useRef<Record<string, any>>({});
  const close = useCallback(() => { setManaging(false); setEditingId(null); setOpenWinTipId(null); setKbdNavActive(false); onClose(); }, [onClose]);
  const onEscape = useCallback(() => {
    if (editingId) { setEditingId(null); return; }
    close();
  }, [editingId, close]);
  // RN Web 直到入场动画结束才接管 Esc。期间也只关闭这个面板（编辑备注名时先退出编辑）。
  useEffect(() => visible ? listenEscapeClose(onEscape) : undefined, [visible, onEscape]);
  const dialog = variant === 'dialog';
  const mru = useSyncExternalStore(subscribeAccountMru, accountMruSnapshot, accountMruSnapshot);
  const nicknames = useSyncExternalStore(subscribeAccountNicknames, accountNicknamesSnapshot, accountNicknamesSnapshot);
  const ordered = orderProfilesByMru(profiles, currentId, mru);
  const active = ordered.find(p => p.profileId === currentId);
  const saveEditingNick = useCallback(() => {
    if (!editingId) return;
    setAccountNickname(editingId, nickDraft);
    setEditingId(null);
  }, [editingId, nickDraft]);
  const innerWidth = width - safe.paddingLeft - safe.paddingRight;
  const compact = (dialog ? Math.min(innerWidth - 2 * spacing.xl, 420) : innerWidth) < fs(336, true);

  // 只滚动账号列表，优先按整行收口，避免底部动作遮住半个头像。短横屏仍由面板的 maxHeight 兜底。
  const rowHeight = Math.max(ds(64, 56), Math.ceil(fs(40, true)) + 16);
  const available = dialog
    ? (height - safe.paddingTop - safe.paddingBottom - spacing.xl * 2) * 0.8 - 2
    : (height - safe.paddingTop) * 0.9 - safe.paddingBottom;
  const fit = Math.max(1, Math.floor((available - HEADER_HEIGHT - FOOTER_HEIGHT) / rowHeight));
  useEffect(() => {
    if (visible) {
      setFocusIdx(0);
      setEditingId(null);
      setOpenWinTipId(null);
      setKbdNavActive(false);
      scrollYRef.current = 0;
      listRef.current?.scrollTo?.({ y: 0, animated: false });
    }
  }, [visible]);
  useEffect(() => {
    if (focusIdx >= ordered.length && ordered.length > 0) setFocusIdx(ordered.length - 1);
  }, [focusIdx, ordered.length]);
  // 键盘移动焦点时，按目标行实测上下界做最小滚动，保证唯一焦框始终完整可见，Enter 目标与可见行严格一致。
  useEffect(() => {
    if (!visible || !dialog || !kbdNavActive || managing) return;
    const target = ordered[focusIdx];
    if (!target) return;
    if (Platform.OS === 'web') {
      const scrollEl = (listRef.current as any)?.getScrollableNode?.();
      const rowEl = rowNodesRef.current[target.profileId];
      if (scrollEl && rowEl && typeof scrollEl.getBoundingClientRect === 'function' && typeof rowEl.getBoundingClientRect === 'function') {
        const sRect = scrollEl.getBoundingClientRect();
        const rRect = rowEl.getBoundingClientRect();
        const currentScrollTop = typeof scrollEl.scrollTop === 'number' ? scrollEl.scrollTop : scrollYRef.current;
        const viewportHeight = scrollEl.clientHeight || sRect.height || viewportHRef.current || fit * rowHeight;
        const itemTop = (rRect.top - sRect.top) + currentScrollTop;
        const itemHeight = rRect.height || rowHeight;
        const contentHeight = scrollEl.scrollHeight || contentHRef.current || ordered.length * rowHeight;
        const nextY = computeMinimalScrollOffset({ scrollTop: currentScrollTop, viewportHeight, itemTop, itemHeight, contentHeight });
        if (nextY !== null) {
          scrollYRef.current = nextY;
          listRef.current?.scrollTo?.({ y: nextY, animated: false });
          if (typeof scrollEl.scrollTop === 'number' && Math.abs(scrollEl.scrollTop - nextY) >= 1) {
            scrollEl.scrollTop = nextY;
          }
        }
        return;
      }
    }
    const layout = rowLayoutsRef.current[target.profileId] ?? { y: focusIdx * rowHeight, height: rowHeight };
    const viewportHeight = viewportHRef.current > 0 ? viewportHRef.current : fit * rowHeight;
    const contentHeight = contentHRef.current > 0 ? contentHRef.current : ordered.length * rowHeight;
    const nextY = computeMinimalScrollOffset({
      scrollTop: scrollYRef.current,
      viewportHeight,
      itemTop: layout.y,
      itemHeight: layout.height,
      contentHeight,
    });
    if (nextY !== null) {
      scrollYRef.current = nextY;
      listRef.current?.scrollTo?.({ y: nextY, animated: false });
    }
  }, [visible, dialog, kbdNavActive, managing, focusIdx, ordered, rowHeight, fit]);
  useEffect(() => {
    // 在普通列表里也能直接改备注。编辑期间数字、方向键和回车只交给输入框。
    if (!visible || !dialog || editingId !== null) return;
    const doc = (globalThis as { document?: { activeElement?: unknown; addEventListener?: (t: string, fn: (e: KeyboardEvent) => void, c?: boolean) => void; removeEventListener?: (t: string, fn: (e: KeyboardEvent) => void, c?: boolean) => void } }).document;
    if (!doc?.addEventListener) return;
    const testIdOf = (node: unknown): string | null => {
      const el = node as { getAttribute?: (k: string) => string | null; closest?: (sel: string) => { getAttribute?: (k: string) => string | null } | null } | null;
      return el?.getAttribute?.('data-testid') ?? el?.closest?.('[data-testid]')?.getAttribute?.('data-testid') ?? null;
    };
    const onKey = (e: KeyboardEvent) => {
      // 焦点落在独立操作按钮（开窗、管理、关闭、添加账号等）上时，放行按钮自身的 Enter/Space 键盘激活。
      if (e.key === 'Enter' && (isIndependentSwitcherControl(testIdOf(e.target)) || isIndependentSwitcherControl(testIdOf(doc.activeElement)))) {
        return;
      }
      const act = accountSwitcherKeyAction(e, ordered.length, focusIdx, managing);
      if (!act) return;
      e.preventDefault();
      e.stopPropagation();
      if (act.kind === 'move') {
        setKbdNavActive(true);
        setFocusIdx(act.index);
        return;
      }
      const target = ordered[act.index];
      if (!target) return;
      close();
      if (target !== active || target.requiresReauth) onPick(target);
    };
    doc.addEventListener('keydown', onKey, true);
    return () => doc.removeEventListener?.('keydown', onKey, true);
  }, [visible, dialog, editingId, ordered, focusIdx, managing, active, close, onPick]);

  const body = (
    <>
      <View style={styles.header}>
        <Text dense accessibilityRole="header" style={[styles.title, compact && styles.compactTitle]}>{managing ? t('accounts.manageTitle') : t('accounts.switch')}</Text>
        {profiles.some(removable) ? (
          <Pressable testID="account-switch-manage" accessibilityRole="button" onPress={() => { setEditingId(null); setOpenWinTipId(null); setManaging(m => !m); }}
            style={({ pressed }) => [styles.manage, pressed && styles.pressed]}>
            <Text dense style={styles.manageText}>{managing ? t('accounts.done') : t('accounts.manage')}</Text>
          </Pressable>
        ) : null}
        <Pressable testID="account-switch-close" accessibilityRole="button" accessibilityLabel={t('accounts.close')} onPress={close}
          style={({ pressed }) => [styles.iconButton, pressed && styles.pressed]}>
          <View style={styles.closeIcon}><Ionicons name="close" size={19} color={colors.textSecondary} /></View>
        </Pressable>
      </View>
      <ScrollView
        ref={listRef}
        testID="account-switch-list"
        style={[styles.list, { maxHeight: fit * rowHeight }]}
        contentContainerStyle={styles.listContent}
        keyboardShouldPersistTaps="handled"
        persistentScrollbar={ordered.length > fit}
        scrollEventThrottle={16}
        onScroll={e => { scrollYRef.current = e.nativeEvent.contentOffset.y; }}
        onLayout={e => { viewportHRef.current = e.nativeEvent.layout.height; }}
        onContentSizeChange={(_w, h) => { contentHRef.current = h; }}
      >
        {ordered.map((profile, idx) => {
          const current = profile === active;
          const name = accountLabel(profile, ordered, nicknames);
          const label = removable(profile) && profile.displayName && profile.username && profile.username !== profile.displayName && !accountNicknameFor(profile.profileId, nicknames)
            ? `${profile.displayName}, ${name}` : name;
          const rowId = `account-switch-row-${profile.profileId}`;
          const relogin = !managing && profile.requiresReauth ? (
            <Text dense style={styles.relogin} testID={`account-switch-reauth-${profile.profileId}`}>{t('accounts.relogin')}</Text>
          ) : null;
          // 有开窗列或行宽受限时，重登动作靠齐首行，给脱敏地址和端口留出完整的第二行。
          const windowColumn = dialog && !!onOpenWindow;
          const inlineRelogin = compact || windowColumn;
          const identity = <AccountIdentity profile={profile} current={current} action={inlineRelogin && relogin} allProfiles={ordered} nicknames={nicknames} />;
          const kbdFocused = dialog && !managing && kbdNavActive && focusIdx === idx;
          const rowStyle = [styles.row, { minHeight: rowHeight }, current && styles.selected, kbdFocused && styles.kbdFocused];
          if (editingId === profile.profileId && removable(profile)) {
            return (
              <View key={profile.profileId} testID={rowId} style={[styles.rowWrap, { minHeight: rowHeight }, current && styles.selected]}>
                <View testID={`account-switch-nick-editor-${profile.profileId}`} style={styles.nickEditRow}>
                  <View style={styles.nickInputWrap}>
                    <TextInput
                      testID="account-switch-nick-input"
                      value={nickDraft}
                      onChangeText={setNickDraft}
                      maxLength={ACCOUNT_NICKNAME_MAX_LEN}
                      placeholder={t('accounts.nicknamePlaceholder')}
                      placeholderTextColor={colors.textMuted}
                      accessibilityLabel={t('accounts.nicknameInputLabel')}
                      autoFocus
                      returnKeyType="done"
                      onSubmitEditing={saveEditingNick}
                      style={styles.nickInput}
                    />
                    <Text dense style={styles.host} numberOfLines={1} ellipsizeMode="middle">
                      {`${profile.username || profile.displayName || '?'} @ ${disambiguatedMaskedHost(profile, ordered)}`}
                    </Text>
                  </View>
                  <Pressable testID="account-switch-nick-save" accessibilityRole="button" accessibilityLabel={t('accounts.save')}
                    onPress={saveEditingNick}
                    style={({ pressed }) => [styles.iconButton, pressed && styles.pressed]}>
                    <Ionicons name="checkmark" color={colors.accent} size={22} />
                  </Pressable>
                  <Pressable testID="account-switch-nick-cancel" accessibilityRole="button" accessibilityLabel={t('accounts.cancel')}
                    onPress={() => setEditingId(null)}
                    style={({ pressed }) => [styles.iconButton, pressed && styles.pressed]}>
                    <Ionicons name="close" color={colors.textSecondary} size={20} />
                  </Pressable>
                </View>
              </View>
            );
          }
          const editNickname = removable(profile) ? (
            <Pressable testID={`account-switch-edit-nick-${profile.profileId}`} accessibilityRole="button"
              ref={fullTextTitleRef(t('accounts.nicknameEditLabel', { name: label }))}
              accessibilityLabel={t('accounts.nicknameEditLabel', { name: label })}
              onPress={() => {
                setKbdNavActive(false);
                setOpenWinTipId(null);
                setNickDraft(accountNicknameFor(profile.profileId, nicknames));
                setEditingId(profile.profileId);
              }}
              style={({ pressed, hovered }: any) => [styles.nickButton, hovered && styles.hovered, pressed && styles.pressed]}>
              {managing || compact
                ? <Ionicons name="create-outline" color={colors.textSecondary} size={19} />
                : <Text dense style={styles.nickButtonText}>{t('accounts.nicknameAction')}</Text>}
            </Pressable>
          ) : null;
          if (managing) {
            return (
              <View key={profile.profileId} testID={rowId} style={rowStyle}>
                {identity}
                {editNickname}
                {onRemove && removable(profile) ? (
                  <Pressable testID={`account-switch-remove-${profile.profileId}`} accessibilityRole="button"
                    accessibilityLabel={t('accounts.removeLabel', { name: label })}
                    onPress={() => { close(); onRemove(profile); }}
                    style={({ pressed }) => [styles.iconButton, pressed && styles.pressed]}>
                    <Ionicons name="remove-circle-outline" color={colors.failed} size={23} />
                  </Pressable>
                ) : null}
              </View>
            );
          }
          const showOpenWindow = canOpenAccountInNewWindow(profile, { isDesktopDialog: dialog, canOpenWindow: Boolean(onOpenWindow) });
          return (
            <View
              key={profile.profileId}
              ref={node => {
                if (node) rowNodesRef.current[profile.profileId] = node;
                else delete rowNodesRef.current[profile.profileId];
              }}
              onLayout={e => {
                rowLayoutsRef.current[profile.profileId] = { y: e.nativeEvent.layout.y, height: e.nativeEvent.layout.height };
              }}
              testID={rowId}
              style={[styles.rowWrap, { minHeight: rowHeight }, current && styles.selected, kbdFocused && styles.kbdFocused]}
            >
              <Pressable
                testID={`account-switch-pick-${profile.profileId}`}
                accessibilityRole="button"
                accessibilityLabel={profile.requiresReauth ? `${label}, ${t('accounts.reauth')}`
                  : current ? `${label}, ${t('accounts.current')}` : t('accounts.pick', { name: label })}
                accessibilityState={{ selected: current }}
                onFocus={() => setFocusIdx(idx)}
                onPress={() => { close(); if (!current || profile.requiresReauth) onPick(profile); }}
                style={({ pressed, hovered }: any) => [styles.rowMain, { minHeight: rowHeight }, hovered && !current && styles.hovered, pressed && styles.rowPressed]}
              >
                {identity}
                {!inlineRelogin && relogin}
                {dialog && idx < 9 ? (
                  <View testID={`account-switch-kbd-${idx + 1}`} style={styles.kbdBadge}>
                    <Text fixedSize style={styles.kbdBadgeText}>{String(idx + 1)}</Text>
                  </View>
                ) : null}
              </Pressable>
              {editNickname ?? (dialog && !compact ? <View pointerEvents="none" style={styles.nickButton} /> : null)}
              {showOpenWindow ? (
                <>
                  <Pressable
                    ref={fullTextTitleRef(t('accounts.openWindow'))}
                    testID={`account-switch-open-window-${profile.profileId}`}
                    accessibilityRole="button"
                    accessibilityLabel={t('accounts.openWindowLabel', { name: label })}
                    onHoverIn={() => setOpenWinTipId(profile.profileId)}
                    onHoverOut={() => setOpenWinTipId(prev => prev === profile.profileId ? null : prev)}
                    onFocus={() => setOpenWinTipId(profile.profileId)}
                    onBlur={() => setOpenWinTipId(prev => prev === profile.profileId ? null : prev)}
                    onPress={() => { setOpenWinTipId(null); close(); onOpenWindow!(profile); }}
                    style={({ pressed, hovered }: any) => [styles.openWinBtn, hovered && styles.hovered, pressed && styles.rowPressed]}
                  >
                    <Ionicons name="open-outline" size={18} color={colors.textSecondary} />
                  </Pressable>
                  {openWinTipId === profile.profileId ? (
                    <View testID={`account-switch-open-window-tooltip-${profile.profileId}`} pointerEvents="none" style={styles.openWinTooltip}>
                      <Text fixedSize style={styles.openWinTooltipText} numberOfLines={1}>{t('accounts.openWindow')}</Text>
                    </View>
                  ) : null}
                </>
              ) : windowColumn && !compact ? <View pointerEvents="none" style={styles.openWinBtn} /> : null}
            </View>
          );
        })}
      </ScrollView>
      <View style={styles.footer}>
        {managing || editingId !== null ? (
          <Text dense style={styles.note}>{onRemove && editingId === null ? t('accounts.removeHint') : t('accounts.nicknameHint')}</Text>
        ) : (
          <Pressable testID="account-switch-add" accessibilityRole="button" accessibilityLabel={t('accounts.add')}
            onPress={() => { close(); onAdd(); }}
            style={({ pressed, hovered }: any) => [styles.add, (pressed || hovered) && styles.rowPressed]}>
            <Ionicons name="add" size={21} color={colors.accent} />
            <Text dense style={styles.addText}>{t('accounts.add')}</Text>
          </Pressable>
        )}
      </View>
    </>
  );

  return (
    <Modal transparent visible={visible} animationType={dialog ? 'fade' : 'slide'} onRequestClose={onEscape}>
      <ModalKeyboardAvoider
        scrim={SCRIM_BG}
        style={[styles.root, dialog ? styles.rootCenter : styles.rootBottom, dialog ? { paddingTop: safe.paddingTop + spacing.xl, paddingBottom: safe.paddingBottom + spacing.xl, paddingLeft: safe.paddingLeft + spacing.xl, paddingRight: safe.paddingRight + spacing.xl } : { paddingTop: safe.paddingTop }]}
      >
        <Pressable testID="account-switch-backdrop" accessibilityLabel={t('accounts.close')} focusable={false} onPress={close} style={StyleSheet.absoluteFill} />
        {dialog ? (
          <View testID="account-switch-dialog" accessibilityViewIsModal style={[styles.panel, styles.dialog]}>{body}</View>
        ) : (
          <View testID="account-switch-sheet" accessibilityViewIsModal style={[styles.panel, styles.sheet, { paddingBottom: safe.paddingBottom, paddingLeft: safe.paddingLeft, paddingRight: safe.paddingRight }]}>
            {body}
          </View>
        )}
      </ModalKeyboardAvoider>
    </Modal>
  );
}

const SCRIM_BG = '#10121a66';
const secondaryFill = () => themeMode() === 'dark' ? mixHex(colors.floatingBg, colors.accent, 0.1) : colors.subtleFill;

const makeStyles = () => StyleSheet.create({
  root: { flex: 1 },
  rootBottom: { justifyContent: 'flex-end' },
  rootCenter: { alignItems: 'center', justifyContent: 'center' },
  panel: { backgroundColor: colors.floatingBg, overflow: 'hidden' },
  sheet: { width: '100%', maxHeight: '90%', borderTopLeftRadius: radius.sheet, borderTopRightRadius: radius.sheet },
  dialog: { width: '100%', maxWidth: 420, maxHeight: '80%', borderRadius: radius.sheet, ...elevated('floating') } as any,
  header: { flexDirection: 'row', alignItems: 'center', minHeight: HEADER_HEIGHT, paddingLeft: spacing.xl, paddingRight: spacing.md },
  title: { flex: 1, color: colors.text, fontSize: 20, fontWeight: '600', lineHeight: 25 },
  compactTitle: { fontSize: 17, lineHeight: 21 },
  manage: { minWidth: 44, minHeight: 44, alignItems: 'center', justifyContent: 'center', paddingHorizontal: spacing.sm },
  manageText: { color: colors.accent, fontSize: 15, fontWeight: '500' },
  iconButton: { width: 44, height: 44, alignItems: 'center', justifyContent: 'center' },
  closeIcon: { width: 30, height: 30, borderRadius: radius.pill, alignItems: 'center', justifyContent: 'center', backgroundColor: secondaryFill() },
  pressed: { opacity: 0.55 },
  list: { flexGrow: 0 },
  listContent: { paddingHorizontal: spacing.md },
  row: { flexDirection: 'row', alignItems: 'center', gap: spacing.md, borderRadius: radius.control, paddingLeft: spacing.md, paddingRight: spacing.sm },
  rowWrap: { flexDirection: 'row', alignItems: 'center', borderRadius: radius.control },
  rowMain: { flex: 1, minWidth: 0, flexDirection: 'row', alignItems: 'center', gap: spacing.md, borderRadius: radius.control, paddingLeft: spacing.md, paddingRight: spacing.sm },
  openWinBtn: { width: 44, height: 44, borderRadius: radius.control, alignItems: 'center', justifyContent: 'center', flexShrink: 0, marginRight: 2 },
  openWinTooltip: { position: 'absolute', right: 48, paddingHorizontal: 8, paddingVertical: 4, borderRadius: radius.item, backgroundColor: colors.railTooltipBg, zIndex: 20 },
  openWinTooltipText: { color: colors.railTooltipText, fontSize: 12, fontWeight: '500', lineHeight: 16 },
  nickButton: { minWidth: 44, minHeight: 44, paddingHorizontal: spacing.xs, borderRadius: radius.control, alignItems: 'center', justifyContent: 'center', flexShrink: 0 },
  nickButtonText: { color: colors.textSecondary, fontSize: 13, fontWeight: '500', lineHeight: 18 },
  nickEditRow: { flex: 1, minWidth: 0, flexDirection: 'row', alignItems: 'center', gap: spacing.xs, paddingLeft: spacing.md, paddingRight: spacing.xs, paddingVertical: spacing.xs },
  nickInputWrap: { flex: 1, minWidth: 0, gap: 3 },
  nickInput: { height: 36, paddingHorizontal: spacing.sm, borderRadius: radius.item, borderWidth: 1, borderColor: colors.accent, backgroundColor: colors.inputBg, color: colors.text, fontSize: 14 },
  selected: { backgroundColor: colors.tonalBg },
  kbdFocused: { borderWidth: 1.5, borderColor: colors.accent, backgroundColor: colors.rowHover },
  hovered: { backgroundColor: colors.rowHover },
  rowPressed: { backgroundColor: colors.groupedRowPressed },
  kbdBadge: { minWidth: 22, height: 22, paddingHorizontal: 5, borderRadius: radius.item, borderWidth: 1, borderColor: colors.border, backgroundColor: colors.inputBg, alignItems: 'center', justifyContent: 'center', marginRight: spacing.xs },
  kbdBadgeText: { color: colors.textMuted, fontSize: 11, fontWeight: '600', lineHeight: 14 },
  rowCopy: { flex: 1, minWidth: 0, gap: 2 },
  nameLine: { flexDirection: 'row', gap: spacing.sm, alignItems: 'baseline' },
  rowTitle: { flex: 1, minWidth: 0, color: colors.text, fontSize: 16, lineHeight: 21, fontWeight: '600' },
  alias: { fontSize: 13, fontWeight: '400', color: colors.textSecondary },
  metaLine: { flexDirection: 'row', alignItems: 'center', minWidth: 0, gap: spacing.xs },
  metaUser: { color: colors.textSecondary, fontSize: 13, lineHeight: 17, flexShrink: 1, maxWidth: '48%' },
  host: { flex: 1, minWidth: 0, color: colors.textSecondary, fontSize: 13, lineHeight: 17 },
  avatar: { width: ds(40, 34), height: ds(40, 34), borderRadius: avatarRadius(ds(40)), alignItems: 'center', justifyContent: 'center' },
  avatarText: { fontSize: ds(17, 15), fontWeight: '600' },
  checked: { position: 'absolute', bottom: -3, right: -3, width: 18, height: 18, borderWidth: 1.5, borderColor: colors.tonalBg, borderRadius: radius.pill, backgroundColor: colors.accent, alignItems: 'center', justifyContent: 'center' },
  relogin: { marginRight: spacing.sm, color: colors.blocked, fontSize: 13, lineHeight: 18, fontWeight: '500' },
  footer: { minHeight: FOOTER_HEIGHT, justifyContent: 'center', paddingHorizontal: spacing.lg },
  add: { flexDirection: 'row', gap: spacing.xs, minHeight: 46, alignItems: 'center', justifyContent: 'center', borderRadius: radius.control, backgroundColor: secondaryFill() },
  addText: { color: colors.accent, fontSize: 15, fontWeight: '600' },
  note: { color: colors.textSecondary, fontSize: 13, lineHeight: 18, textAlign: 'center' },
});

let styles = makeStyles();
onThemeChange(() => { styles = makeStyles(); });
