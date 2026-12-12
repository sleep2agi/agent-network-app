/**
 * #6149 — Pure layout & telemetry-priority rules for the ChatScreen header.
 *
 * Zero react-native imports so unit tests run directly under Bun.
 *
 * 390px phone budget (87842):
 *   paddingLeft(8) + back(44) + gap(4) + [avatar(32) + gap(8) + title(flex ≈190px)]
 *   + gap(4) + onlyMe(44) + gap(4) + more(44) + paddingRight(8) = 390px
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

export const DESKTOP_HEADER_TELEMETRY_MIN_WIDTH = 620;
export const DESKTOP_HEADER_RING_MIN_WIDTH = 480;
export const DESKTOP_HEADER_FULL_ONLY_ME_MIN_WIDTH = 680;

export type ChatOnlyMeDisplayMode = 'icon' | 'compact' | 'full';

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
  /** Visual density of ChatOnlyMeToggle in the header. */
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
      onlyMeMode: 'icon',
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

/**
 * Pure horizontal budget estimator for the 390px phone header title column.
 * Guarantees 8 CJK characters (e.g. "主微软审核机器人", ~136px at 17px) fit comfortably
 * with generous breathing room (~190px budget at 390px).
 */
export function estimatePhoneHeaderTitleWidth(
  viewportWidth: number,
  opts?: {
    showBack?: boolean;
    showOnlyMe?: boolean;
    showMore?: boolean;
    touchSize?: number;
    avatarSize?: number;
  },
): number {
  const showBack = opts?.showBack ?? true;
  const showOnlyMe = opts?.showOnlyMe ?? true;
  const showMore = opts?.showMore ?? true;
  const touch = Math.max(PHONE_HEADER_TOUCH_MIN, opts?.touchSize ?? PHONE_HEADER_TOUCH_MIN);
  const avatar = opts?.avatarSize ?? PHONE_HEADER_AVATAR;

  const fixedSlots = (showBack ? 1 : 0) + (showOnlyMe ? 1 : 0) + (showMore ? 1 : 0);
  const itemCount = fixedSlots + 1; // +1 for identity flex container
  const totalGaps = Math.max(0, itemCount - 1) * PHONE_HEADER_GAP;
  const identityWidth = viewportWidth - PHONE_HEADER_PAD_X * 2 - fixedSlots * touch - totalGaps;
  return Math.max(0, identityWidth - avatar - PHONE_HEADER_IDENTITY_GAP);
}
