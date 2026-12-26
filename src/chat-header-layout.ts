/**
 * #6149 — Pure layout & telemetry-priority rules for the ChatScreen header.
 *
 * Zero react-native imports so unit tests run directly under Bun.
 *
 * 390px phone, unfiltered: back and more are the only fixed buttons.
 * 238px remain for the name and status after the avatar, gaps and padding.
 *
 * Desktop (1280px+):
 *   When the chat pane has room (>= 620px), preserve quota/usage badge summary,
 *   labeled Only-Me switch, and valid context ring. As width narrows, drop
 *   telemetry badges first, then the header context ring, keeping identity and
 *   primary actions intact.
 */

export const PHONE_HEADER_MIN_HEIGHT = 56;
export const PHONE_HEADER_PAD_X = 8;
export const PHONE_HEADER_GAP = 4;
export const PHONE_HEADER_TOUCH_MIN = 44;
export const PHONE_HEADER_AVATAR = 32;
export const PHONE_HEADER_IDENTITY_GAP = 8;
export const PHONE_HEADER_TITLE_SIZE = 17;
export const PHONE_HEADER_TITLE_LINE_HEIGHT = 22;
export const PHONE_HEADER_SUBTITLE_SIZE = 12;
export const PHONE_HEADER_SUBTITLE_LINE_HEIGHT = 16;

// Only the touch two-pane header has a list toggle. Use the same status
// line for availability and work, without covering the avatar with rings.
export function splitHeaderStatus(status?: string | null, processing = false) {
  switch (status) {
    case 'blocked': return { tone: 'blocked', label: 'chat.statusBlocked' } as const;
    case 'failed':
    case 'error': return { tone: 'failed', label: 'chat.progress.error' } as const;
    case 'offline': return { tone: 'textMuted', label: 'chat.statusOffline' } as const;
    default:
      return { tone: processing || status === 'working' || status === 'running' ? 'accent' : 'running', label: null } as const;
  }
}

export const DESKTOP_HEADER_TELEMETRY_MIN_WIDTH = 620;
export const DESKTOP_HEADER_RING_MIN_WIDTH = 480;
export const DESKTOP_HEADER_FULL_ONLY_ME_MIN_WIDTH = 680;

export type ChatOnlyMeDisplayMode = 'info' | 'icon' | 'compact' | 'full';

export interface ChatHeaderLayoutInput {
  desktop: boolean;
  /** Truthy when rendered as a detached popout window titlebar (`PopoutChrome`). */
  windowChrome?: unknown;
  /** Measured chat pane width excluding tool rail (0 before first layout). */
  paneWidth: number;
  /** Window width fallback before paneWidth is measured. */
  windowWidth: number;
}

export interface ChatHeaderLayout {
  isPhone: boolean;
  /** Show AgyQuotaBadge / TokenUsageBadge inside header title line. Never on phone. */
  showTelemetryBadges: boolean;
  /** Allow ChatContextRingButton in header (still gated on valid context ratio). Never on phone. */
  showContextRing: boolean;
  /** 'info' moves activation into Chat Info. Only an active filter needs a clear button. */
  onlyMeMode: ChatOnlyMeDisplayMode;
  /** Standalone chevron `>` next to title is removed to eliminate clutter. */
  showIdentityChevron: boolean;
  /** Second line shows nodeDescription only on desktop; phone keeps online/working status only. */
  showSubtitleDescription: boolean;
}

export function resolveChatHeaderLayout(input: ChatHeaderLayoutInput): ChatHeaderLayout {
  if (!input.desktop) {
    return {
      isPhone: true,
      showTelemetryBadges: false,
      showContextRing: false,
      onlyMeMode: 'info',
      showIdentityChevron: false,
      showSubtitleDescription: false,
    };
  }

  const effectiveWidth = input.paneWidth > 0 ? input.paneWidth : input.windowWidth;
  const hasTelemetryRoom = !input.windowChrome && effectiveWidth >= DESKTOP_HEADER_TELEMETRY_MIN_WIDTH;
  const hasRingRoom = effectiveWidth >= DESKTOP_HEADER_RING_MIN_WIDTH;
  const onlyMeMode: ChatOnlyMeDisplayMode = effectiveWidth >= DESKTOP_HEADER_FULL_ONLY_ME_MIN_WIDTH
    ? 'full'
    : effectiveWidth >= DESKTOP_HEADER_RING_MIN_WIDTH
      ? 'compact'
      : 'icon';

  return {
    isPhone: false,
    showTelemetryBadges: hasTelemetryRoom,
    showContextRing: hasRingRoom,
    onlyMeMode,
    showIdentityChevron: false,
    showSubtitleDescription: true,
  };
}

// Preserve the visible phone touch targets and the avatar. Spend extra width on
// outer padding and then row gaps only after reserving the name and status.
export function phoneCallInsets(width: number, touch = PHONE_HEADER_TOUCH_MIN, slots = 2) {
  const spare = Math.max(0, width - slots * touch - PHONE_HEADER_AVATAR - PHONE_HEADER_IDENTITY_GAP - 170);
  const paddingHorizontal = Math.min(PHONE_HEADER_PAD_X, Math.floor(spare / 2));
  const gap = Math.min(PHONE_HEADER_GAP, Math.floor((spare - paddingHorizontal * 2) / Math.max(1, slots)));
  return { paddingHorizontal, gap };
}

/**
 * Pure horizontal budget estimator for the 390px phone header title column.
 * Guarantees 8 CJK characters (e.g. "主微软审核机器人", ~136px at 17px) fit comfortably
 * with generous breathing room (~238px budget at 390px).
 */
export function estimatePhoneHeaderTitleWidth(
  viewportWidth: number,
  opts?: {
    showBack?: boolean;
    showOnlyMe?: boolean;
    showMore?: boolean;
    showCall?: boolean;
    touchSize?: number;
    avatarSize?: number;
  },
): number {
  const showBack = opts?.showBack ?? true;
  const showOnlyMe = opts?.showOnlyMe ?? false;
  const showMore = opts?.showMore ?? true;
  const touch = Math.max(PHONE_HEADER_TOUCH_MIN, opts?.touchSize ?? PHONE_HEADER_TOUCH_MIN);
  const avatar = opts?.avatarSize ?? PHONE_HEADER_AVATAR;

  const fixedSlots = (showBack ? 1 : 0) + (showOnlyMe ? 1 : 0) + (showMore ? 1 : 0) + (opts?.showCall ? 1 : 0);
  const insets = showBack ? phoneCallInsets(viewportWidth, touch, fixedSlots)
    : { paddingHorizontal: PHONE_HEADER_PAD_X, gap: PHONE_HEADER_GAP };
  const itemCount = fixedSlots + 1; // +1 for identity flex container
  const totalGaps = Math.max(0, itemCount - 1) * insets.gap;
  const identityWidth = viewportWidth - insets.paddingHorizontal * 2 - fixedSlots * touch - totalGaps;
  return Math.max(0, identityWidth - avatar - PHONE_HEADER_IDENTITY_GAP);
}

/**
 * #6149 DoD #5 — Return-focus handoff state machine for the two-step overlay flow
 * (`chat-header-identity` / `chat-header-more` → `ChatInfoPanel` → `ChatContextPopover` → `Esc`)
 * and direct desktop entry (`chat-header-context-ring` → `ChatContextPopover` → `Esc`).
 *
 * Pure and DOM-agnostic so Bun unit tests verify every transition directly.
 */
export interface FocusTargetLike {
  focus?: () => void;
  isConnected?: boolean;
}

export interface OverlayFocusHandoffState<T extends FocusTargetLike = FocusTargetLike> {
  infoReturn: T | null;
  contextReturn: T | null;
  pendingInfoRestore: T | null;
  pendingContextRestore: T | null;
}

export function createOverlayFocusHandoffState<T extends FocusTargetLike = FocusTargetLike>(): OverlayFocusHandoffState<T> {
  return {
    infoReturn: null,
    contextReturn: null,
    pendingInfoRestore: null,
    pendingContextRestore: null,
  };
}

/** Record the trigger that opened ChatInfoPanel (`infoOpen: false -> true`). */
export function recordInfoOpenFocus<T extends FocusTargetLike>(
  state: OverlayFocusHandoffState<T>,
  activeElement: T | null,
): void {
  state.infoReturn = activeElement;
  state.pendingInfoRestore = null;
}

/**
 * Hand off ChatInfoPanel's original trigger to ChatContextPopover BEFORE calling
 * `setInfoOpen(false); setContextPopoverOpen(true);`, so ChatInfoPanel's close effect
 * never drops the original trigger before ChatContextPopover adopts it.
 */
export function handoffInfoFocusToContext<T extends FocusTargetLike>(
  state: OverlayFocusHandoffState<T>,
  fallbackActive: T | null = null,
): T | null {
  const target = state.infoReturn ?? fallbackActive;
  state.contextReturn = target;
  state.infoReturn = null;
  state.pendingInfoRestore = null;
  state.pendingContextRestore = null;
  return target;
}

/**
 * Record the trigger for ChatContextPopover (`contextPopoverOpen: false -> true` or direct ring press).
 * Preserves any already-handed-off target from `handoffInfoFocusToContext`.
 */
export function recordContextOpenFocus<T extends FocusTargetLike>(
  state: OverlayFocusHandoffState<T>,
  activeElement: T | null,
): T | null {
  if (!state.contextReturn) {
    state.contextReturn = state.infoReturn ?? activeElement;
  }
  state.pendingContextRestore = null;
  return state.contextReturn;
}

/**
 * Consume ChatInfoPanel's stored trigger when closing (`infoOpen: true -> false`).
 * When suppressed (e.g. handing off to ChatContextPopover / search / login), returns null
 * and leaves `contextReturn` intact.
 */
export function consumeInfoCloseFocus<T extends FocusTargetLike>(
  state: OverlayFocusHandoffState<T>,
  suppressRestore: boolean,
): T | null {
  const target = state.infoReturn;
  state.infoReturn = null;
  if (suppressRestore || !target) {
    state.pendingInfoRestore = null;
    return null;
  }
  state.pendingInfoRestore = target;
  return target;
}

/**
 * Consume ChatContextPopover's stored trigger when closing (`contextPopoverOpen: true -> false`),
 * staging it in `pendingContextRestore` so Modal `onDismiss` restores focus cleanly AFTER
 * react-native-web's ModalFocusTrap finishes unmounting.
 */
export function consumeContextCloseFocus<T extends FocusTargetLike>(
  state: OverlayFocusHandoffState<T>,
  suppressRestore: boolean,
): T | null {
  const target = state.contextReturn;
  state.contextReturn = null;
  if (suppressRestore || !target) {
    state.pendingContextRestore = null;
    return null;
  }
  state.pendingContextRestore = target;
  return target;
}

/** Flush staged focus restore once ChatContextPopover's Modal finishes dismissing. */
export function flushPendingContextFocus<T extends FocusTargetLike>(
  state: OverlayFocusHandoffState<T>,
  stillOpen: boolean,
): T | null {
  const target = state.pendingContextRestore;
  state.pendingContextRestore = null;
  if (stillOpen) return null;
  return target;
}

/** Flush staged focus restore once ChatInfoPanel's phone Modal finishes dismissing. */
export function flushPendingInfoFocus<T extends FocusTargetLike>(
  state: OverlayFocusHandoffState<T>,
  stillOpen: boolean,
): T | null {
  const target = state.pendingInfoRestore;
  state.pendingInfoRestore = null;
  if (stillOpen) return null;
  return target;
}
