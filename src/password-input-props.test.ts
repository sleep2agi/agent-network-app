// #6664 — Regression tests for Android password reveal truncation fix (LoginScreen & ChangePasswordPanel).
import { strict as assert } from 'node:assert';
import { readFileSync } from 'node:fs';
import {
  clampPasswordSelection,
  passwordInputPlatformStyle,
  passwordRevealInputProps,
} from './password-input-props';

// 1) Android reveal props: distinct remount key + visible-password keyboardType + full horizontal scroll.
{
  const hidden = passwordRevealInputProps('android', false, 'login-password');
  const shown = passwordRevealInputProps('android', true, 'login-password');
  assert.equal(hidden.inputKey, 'login-password-secure');
  assert.equal(shown.inputKey, 'login-password-plain');
  assert.notEqual(hidden.inputKey, shown.inputKey, 'Android remounts ReactEditText cleanly on visibility toggle');
  assert.equal(hidden.keyboardType, 'default');
  assert.equal(shown.keyboardType, 'visible-password', 'Android uses TYPE_TEXT_VARIATION_VISIBLE_PASSWORD when revealed');
  for (const props of [hidden, shown]) {
    assert.equal(props.multiline, false);
    assert.equal(props.autoCapitalize, 'none');
    assert.equal(props.autoCorrect, false);
    assert.equal(props.spellCheck, false);
    assert.equal(props.scrollEnabled, true);
    assert.equal(props.textAlign, 'left');
  }
}

// 2) iOS / Web / Desktop: never remount unnecessarily (inputKey undefined), keep single-line / non-autocorrect guards.
for (const os of ['ios', 'web', 'macos', 'windows']) {
  const hidden = passwordRevealInputProps(os, false, 'login-password');
  const shown = passwordRevealInputProps(os, true, 'login-password');
  assert.equal(hidden.inputKey, undefined, `${os} does not remount TextInput when toggling password visibility`);
  assert.equal(shown.inputKey, undefined, `${os} does not remount TextInput when toggling password visibility`);
  assert.equal(hidden.keyboardType, undefined);
  assert.equal(shown.keyboardType, undefined);
  assert.equal(shown.multiline, false);
  assert.equal(shown.autoCorrect, false);
  assert.equal(shown.scrollEnabled, true);
}

// 3) Selection clamping for Android focus/caret restoration (no IndexOutOfBounds, no jump to 0).
{
  assert.deepEqual(clampPasswordSelection(null, 14), { start: 14, end: 14 });
  assert.deepEqual(clampPasswordSelection(undefined, 0), { start: 0, end: 0 });
  assert.deepEqual(clampPasswordSelection({ start: 7, end: 7 }, 14), { start: 7, end: 7 });
  assert.deepEqual(clampPasswordSelection({ start: 4, end: 9 }, 14), { start: 4, end: 9 });
  assert.deepEqual(clampPasswordSelection({ start: -5, end: 99 }, 12), { start: 0, end: 12 });
  assert.deepEqual(clampPasswordSelection({ start: 10, end: 3 }, 12), { start: 10, end: 10 });
}

// 4) Platform style: Android sets width:'100%', includeFontPadding:false, textAlignVertical:'center'.
{
  assert.deepEqual(passwordInputPlatformStyle('android'), {
    width: '100%',
    includeFontPadding: false,
    textAlignVertical: 'center',
  });
  assert.deepEqual(passwordInputPlatformStyle('ios'), { width: '100%' });
  assert.deepEqual(passwordInputPlatformStyle('web'), { width: '100%' });
}

// 5) Wiring checks in App.tsx (LoginScreen) & src/ChangePasswordPanel.tsx.
{
  const read = (rel: string) => readFileSync(new URL(rel, import.meta.url), 'utf8');
  const appSrc = read('../App.tsx');
  assert.ok(
    appSrc.includes("passwordRevealInputProps(Platform.OS, passwordVisible, 'login-password')") &&
      appSrc.includes('key={passwordRevealProps.inputKey}') &&
      appSrc.includes('keyboardType={passwordRevealProps.keyboardType}') &&
      appSrc.includes('multiline={passwordRevealProps.multiline}') &&
      appSrc.includes('scrollEnabled={passwordRevealProps.scrollEnabled}') &&
      appSrc.includes('secureTextEntry={!passwordVisible}') &&
      appSrc.includes('style={loginStyles.inputWrap}') &&
      appSrc.includes('inputWrap: { flex: 1, minWidth: 0, justifyContent: \'center\' }') &&
      appSrc.includes('...passwordInputPlatformStyle(Platform.OS)') &&
      appSrc.includes('clampPasswordSelection(passwordSelectionRef.current, password.length)') &&
      appSrc.includes('input.setSelection?.(target.start, target.end)'),
    'App.tsx LoginScreen wires full-width inputWrap, Android reveal props/remount, and focus/selection restoration',
  );

  const panelSrc = read('./ChangePasswordPanel.tsx');
  assert.ok(
    panelSrc.includes('passwordRevealInputProps(Platform.OS, visible, id)') &&
      panelSrc.includes('key={revealProps.inputKey}') &&
      panelSrc.includes('style={styles.inputWrap}') &&
      panelSrc.includes('...passwordInputPlatformStyle(Platform.OS)') &&
      panelSrc.includes('clampPasswordSelection(selectionRef.current, value.length)') &&
      panelSrc.includes('input.setSelection?.(target.start, target.end)'),
    'ChangePasswordPanel.tsx wires matching full-width inputWrap, Android reveal props, and focus/selection restoration',
  );

  const helperSrc = read('./password-input-props.ts');
  assert.ok(!/\bconsole\.(log|info|warn|error|debug)\b/.test(helperSrc), 'password-input-props.ts has no console.*');
}

console.log('PASS #6664: Android password reveal full-width layout, remount key, visible-password keyboardType & cursor restore');
