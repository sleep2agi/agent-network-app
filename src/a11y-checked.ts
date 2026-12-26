/**
 * #547 — react-native-web 0.21 does not map `accessibilityState.checked` to DOM `aria-checked`.
 * Spread `a11yChecked(checked, extraState)` onto Pressable / View so native platforms continue
 * reading `accessibilityState.checked` while web/desktop emits `aria-checked` for screen readers
 * and DOM-level tests.
 */
export type A11yCheckedValue = boolean | 'mixed';

export interface A11yExtraState {
  selected?: boolean;
  disabled?: boolean;
  busy?: boolean;
  expanded?: boolean;
}

export function a11yChecked(
  checked: A11yCheckedValue,
  extraState?: A11yExtraState,
): {
  accessibilityState: A11yExtraState & { checked: A11yCheckedValue };
  'aria-checked': A11yCheckedValue;
} {
  return {
    accessibilityState: extraState ? { ...extraState, checked } : { checked },
    'aria-checked': checked,
  };
}
