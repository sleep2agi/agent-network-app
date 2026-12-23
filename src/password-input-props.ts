/**
 * Cross-platform password reveal props & Android ReactEditText layout safeguards (#6664).
 *
 * Root cause on Android (React Native Fabric / ReactEditText):
 * 1. ReactEditText overrides `isLayoutRequested() = false` and starts with `WRAP_CONTENT` layout params.
 * 2. Toggling `secureTextEntry` (`true` <-> `false`) in-place mutates `inputType` via `TextView.setInputType()`,
 *    which swaps `PasswordTransformationMethod` -> `SingleLineTransformationMethod`, calls `nullLayouts()`,
 *    and calls `requestLayout()` (ignored by RN Fabric when outer Yoga bounds did not change).
 * 3. Without `keyboardType="visible-password"`, `autoCorrect={false}`, `multiline={false}`, an explicit
 *    full-width `flex: 1, minWidth: 0` wrapper host + `width: '100%'`, and a clean Android remount key on
 *    visibility toggle (with focus + cursor selection restoration), Android `EditText` can keep a stale
 *    narrow layout/ellipsize width (~6 chars) leaving ~75% of the input visually blank (`XXXXXX...`).
 */

export interface PasswordRevealSelection {
  start: number;
  end: number;
}

export interface PasswordRevealProps {
  /** Remount key on Android when toggling visibility; undefined on iOS/Web/Desktop so focus stays in-place. */
  inputKey: string | undefined;
  /** Android uses official TYPE_TEXT_VARIATION_VISIBLE_PASSWORD when revealed; undefined elsewhere. */
  keyboardType: 'visible-password' | 'default' | undefined;
  multiline: false;
  autoCapitalize: 'none';
  autoCorrect: false;
  spellCheck: false;
  scrollEnabled: true;
  textAlign: 'left';
}

export function passwordRevealInputProps(
  os: string,
  visible: boolean,
  idPrefix = 'password',
): PasswordRevealProps {
  const isAndroid = os === 'android';
  return {
    inputKey: isAndroid ? `${idPrefix}-${visible ? 'plain' : 'secure'}` : undefined,
    keyboardType: isAndroid ? (visible ? 'visible-password' : 'default') : undefined,
    multiline: false,
    autoCapitalize: 'none',
    autoCorrect: false,
    spellCheck: false,
    scrollEnabled: true,
    textAlign: 'left',
  };
}

/**
 * Clamp a remembered cursor/selection range to the current password length so restoring
 * selection after an Android visibility remount never goes out of bounds or resets to 0.
 */
export function clampPasswordSelection(
  selection: PasswordRevealSelection | null | undefined,
  textLength: number,
): PasswordRevealSelection {
  const max = Math.max(0, Math.floor(textLength));
  if (!selection) return { start: max, end: max };
  const start = Math.max(0, Math.min(max, Math.floor(selection.start)));
  const end = Math.max(start, Math.min(max, Math.floor(selection.end)));
  return { start, end };
}

/**
 * Platform-specific style properties ensuring Android ReactEditText always fills its
 * flex host width without stale padding or vertical clipping.
 */
export function passwordInputPlatformStyle(os: string): Record<string, unknown> {
  if (os === 'android') {
    return {
      width: '100%',
      includeFontPadding: false,
      textAlignVertical: 'center',
    };
  }
  return { width: '100%' };
}
