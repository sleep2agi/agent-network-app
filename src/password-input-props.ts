/**
 * Cross-platform password reveal props & Android ReactEditText layout safeguards (#6664).
 *
 * Verified root causes in React Native 0.85.3 Android source (`ReactTextInputManager.kt`,
 * `ReactEditText.kt`, `AndroidTextInputShadowNode.cpp`, `AndroidTextInputComponentDescriptor.h`):
 * 1. Yoga axis mismatch (`inputWrap` defaulting to `flexDirection: 'column'` without fixed height +
 *    `TextInput` carrying `flex: 1`): Yoga resolves `flexBasis: 0` on the vertical axis, collapsing
 *    `TextInput` height to padding-only (16dp) and skipping `AndroidTextInputShadowNode::measureContent`.
 *    Using an explicit `flexDirection: 'row', alignItems: 'center', flex: 1, minWidth: 0` wrapper,
 *    measuring its layout width via `onLayout`, and passing an exact numeric `width` (without `flex: 1`)
 *    forces Yoga `MeasureMode::Exactly` at full container width.
 * 2. `editable={!busy}` maps directly to `view.isEnabled = editable` (`ReactTextInputManager.kt:597-600`).
 *    Toggling `setEnabled(false -> true)` during login/submit triggers Android `EditText` disabled
 *    truncation/relayout under `SingleLineTransformationMethod`, while `ReactEditText` overrides
 *    `isLayoutRequested() = false` (`ReactEditText.kt:285`), causing Fabric to skip re-measure.
 *    Keeping `editable={true}` and gating interaction via outer `pointerEvents={busy ? 'none' : 'auto'}`
 *    plus callback guards avoids `setEnabled(false)` altogether.
 * 3. `keyboardType="visible-password"` in RN 0.85 (`ReactTextInputManager.kt:746-755`) sets
 *    `flagsToSet = TYPE_TEXT_VARIATION_VISIBLE_PASSWORD` (`0x90`, missing `TYPE_CLASS_TEXT = 0x1`) and
 *    clears `TYPE_MASK_CLASS` (`0x0f`), leaving `stagedInputType = 0x80090` (`TYPE_NULL` class!).
 *    Using `keyboardType="default"` (`TYPE_CLASS_TEXT`) with `autoCorrect={false}` (`TYPE_TEXT_FLAG_NO_SUGGESTIONS`)
 *    produces a valid `0x80001` plain text input without corrupting the class bits.
 * 4. Explicit `paddingHorizontal: 0` prevents `AndroidTextInputComponentDescriptor.h:90-100` from
 *    injecting OEM EditText theme horizontal padding; Android visibility/post-busy remount keys
 *    ensure zero stale `mLayout` / `ellipsize` state survives.
 */

export interface PasswordRevealSelection {
  start: number;
  end: number;
}

export interface PasswordRevealProps {
  /** Remount key on Android when toggling visibility or recovering after busy; undefined elsewhere. */
  inputKey: string | undefined;
  /** Android stays on `'default'` (`TYPE_CLASS_TEXT`) to avoid RN 0.85 `visible-password` `TYPE_NULL` bug. */
  keyboardType: 'default' | undefined;
  /** Always `true` so Android never triggers `EditText.setEnabled(false -> true)`; gate busy via pointerEvents. */
  editable: true;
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
  resetEpoch = 0,
): PasswordRevealProps {
  const isAndroid = os === 'android';
  const epoch = Number.isFinite(resetEpoch) && resetEpoch > 0 ? `-${Math.floor(resetEpoch)}` : '';
  return {
    inputKey: isAndroid ? `${idPrefix}-${visible ? 'plain' : 'secure'}${epoch}` : undefined,
    keyboardType: isAndroid ? 'default' : undefined,
    editable: true,
    multiline: false,
    autoCapitalize: 'none',
    autoCorrect: false,
    spellCheck: false,
    scrollEnabled: true,
    textAlign: 'left',
  };
}

/** Floor positive finite container widths from `onLayout`; returns 0 until a valid width is measured. */
export function measurePasswordWrapWidth(layoutWidth: number): number {
  return Number.isFinite(layoutWidth) && layoutWidth > 0 ? Math.floor(layoutWidth) : 0;
}

/** Exact numeric width once `inputWrap` is measured (forces Yoga `MeasureMode::Exactly`), else `'100%'`. */
export function passwordInputWidthStyle(wrapWidth: number): { width: number | '100%' } {
  const measured = measurePasswordWrapWidth(wrapWidth);
  return { width: measured > 0 ? measured : '100%' };
}

/** Outer container `pointerEvents` while submitting, avoiding Android `EditText.setEnabled(false)`. */
export function passwordInputPointerEvents(busy: boolean): 'none' | 'auto' {
  return busy ? 'none' : 'auto';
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
 * Platform-specific static style properties for password inputs inside a row `inputWrap` host
 * (never includes `flex: 1`; width is supplied via `passwordInputWidthStyle`).
 */
export function passwordInputPlatformStyle(os: string): Record<string, unknown> {
  if (os === 'android') {
    return {
      paddingHorizontal: 0,
      includeFontPadding: false,
      textAlignVertical: 'center',
    };
  }
  return { paddingHorizontal: 0 };
}
