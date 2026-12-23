// #6664 — Regression tests for Android password reveal truncation fix (LoginScreen & ChangePasswordPanel).
import { strict as assert } from 'node:assert';
import { readFileSync } from 'node:fs';
import Yoga, { Align, Edge, FlexDirection, Gutter, Justify, MeasureMode } from 'yoga-layout';
import {
  clampPasswordSelection,
  measurePasswordWrapWidth,
  passwordInputPlatformStyle,
  passwordInputPointerEvents,
  passwordInputWidthStyle,
  passwordRevealInputProps,
} from './password-input-props';

// 1) Android reveal props: distinct remount key + safe TYPE_CLASS_TEXT keyboardType ('default', NOT 'visible-password') + editable:true.
{
  const hidden = passwordRevealInputProps('android', false, 'login-password');
  const shown = passwordRevealInputProps('android', true, 'login-password');
  const afterBusy = passwordRevealInputProps('android', true, 'login-password', 1);
  assert.equal(hidden.inputKey, 'login-password-secure');
  assert.equal(shown.inputKey, 'login-password-plain');
  assert.equal(afterBusy.inputKey, 'login-password-plain-1');
  assert.notEqual(hidden.inputKey, shown.inputKey, 'Android remounts ReactEditText cleanly on visibility toggle');
  assert.notEqual(shown.inputKey, afterBusy.inputKey, 'Android remounts ReactEditText cleanly when busy epoch advances');
  // RN 0.85 ReactTextInputManager.kt:746-755 strips TYPE_CLASS_TEXT when keyboardType='visible-password' (0x90 & 0x0f == 0).
  assert.equal(hidden.keyboardType, 'default');
  assert.equal(shown.keyboardType, 'default', 'Android avoids RN 0.85 visible-password TYPE_NULL bitmask bug and preserves TYPE_CLASS_TEXT');
  for (const props of [hidden, shown, afterBusy]) {
    assert.equal(props.editable, true, 'Password TextInput stays editable=true to avoid Android EditText.setEnabled(false) truncation');
    assert.equal(props.multiline, false);
    assert.equal(props.autoCapitalize, 'none');
    assert.equal(props.autoCorrect, false, 'autoCorrect=false sets TYPE_TEXT_FLAG_NO_SUGGESTIONS without dropping TYPE_CLASS_TEXT');
    assert.equal(props.spellCheck, false);
    assert.equal(props.scrollEnabled, true);
    assert.equal(props.textAlign, 'left');
  }
}

// 2) iOS / Web / Desktop: never remount unnecessarily (inputKey undefined), keep single-line / non-autocorrect / editable guards.
for (const os of ['ios', 'web', 'macos', 'windows']) {
  const hidden = passwordRevealInputProps(os, false, 'login-password', 0);
  const shown = passwordRevealInputProps(os, true, 'login-password', 2);
  assert.equal(hidden.inputKey, undefined, `${os} does not remount TextInput when toggling password visibility`);
  assert.equal(shown.inputKey, undefined, `${os} does not remount TextInput after busy epoch`);
  assert.equal(hidden.keyboardType, undefined);
  assert.equal(shown.keyboardType, undefined);
  assert.equal(shown.editable, true);
  assert.equal(shown.multiline, false);
  assert.equal(shown.autoCorrect, false);
  assert.equal(shown.scrollEnabled, true);
}

// 3) Wrap width measurement, exact numeric width style & busy pointerEvents helper.
{
  assert.equal(measurePasswordWrapWidth(234.8), 234);
  assert.equal(measurePasswordWrapWidth(0), 0);
  assert.equal(measurePasswordWrapWidth(-12), 0);
  assert.equal(measurePasswordWrapWidth(Number.NaN), 0);
  assert.equal(measurePasswordWrapWidth(Number.POSITIVE_INFINITY), 0);

  assert.deepEqual(passwordInputWidthStyle(0), { width: '100%' });
  assert.deepEqual(passwordInputWidthStyle(-5), { width: '100%' });
  assert.deepEqual(passwordInputWidthStyle(234.9), { width: 234 });

  assert.equal(passwordInputPointerEvents(true), 'none');
  assert.equal(passwordInputPointerEvents(false), 'auto');
}

// 4) Selection clamping for Android focus/caret restoration (no IndexOutOfBounds, no jump to 0).
{
  assert.deepEqual(clampPasswordSelection(null, 14), { start: 14, end: 14 });
  assert.deepEqual(clampPasswordSelection(undefined, 0), { start: 0, end: 0 });
  assert.deepEqual(clampPasswordSelection({ start: 7, end: 7 }, 14), { start: 7, end: 7 });
  assert.deepEqual(clampPasswordSelection({ start: 4, end: 9 }, 14), { start: 4, end: 9 });
  assert.deepEqual(clampPasswordSelection({ start: -5, end: 99 }, 12), { start: 0, end: 12 });
  assert.deepEqual(clampPasswordSelection({ start: 10, end: 3 }, 12), { start: 10, end: 10 });
}

// 5) Platform style: explicit paddingHorizontal:0 + Android font padding / vertical centering + exact width when measured.
{
  assert.deepEqual(passwordInputPlatformStyle('android'), {
    paddingHorizontal: 0,
    includeFontPadding: false,
    textAlignVertical: 'center',
  });
  assert.deepEqual(passwordInputPlatformStyle('ios'), { paddingHorizontal: 0 });
  assert.deepEqual(passwordInputPlatformStyle('web'), { paddingHorizontal: 0 });
}

// 6) Real Yoga layout proof: old column inputWrap + input flex:1 collapses height to 16dp and skips measureContent;
//    new row inputWrap + exact numeric width (without flex:1) forces MeasureMode.Exactly at full wrap width and full height.
{
  const runLoginYoga = (opts: { wrapRow: boolean; inputFlex1: boolean; exactWidth?: number }) => {
    const root = Yoga.Node.create();
    root.setWidth(390);
    root.setHeight(844);
    root.setAlignItems(Align.Center);
    root.setJustifyContent(Justify.Center);
    root.setPadding(Edge.Horizontal, 16);

    const scroll = Yoga.Node.create();
    scroll.setWidthPercent(100);
    const scrollContent = Yoga.Node.create();
    scrollContent.setFlexGrow(1);
    scrollContent.setAlignItems(Align.Center);
    scrollContent.setJustifyContent(Justify.Center);
    scrollContent.setPadding(Edge.Horizontal, 4);

    const card = Yoga.Node.create();
    card.setWidthPercent(100);
    card.setMaxWidth(448);
    card.setFlexDirection(FlexDirection.Row);

    const col = Yoga.Node.create();
    col.setFlex(1.14);
    col.setMinWidth(0);
    col.setJustifyContent(Justify.Center);
    col.setPadding(Edge.Horizontal, 20);

    const form = Yoga.Node.create();
    form.setGap(Gutter.All, 10);
    const field = Yoga.Node.create();
    field.setGap(Gutter.All, 5);

    const shell = Yoga.Node.create();
    shell.setMinHeight(42);
    shell.setFlexDirection(FlexDirection.Row);
    shell.setAlignItems(Align.Center);
    shell.setGap(Gutter.All, 10);
    shell.setPadding(Edge.Horizontal, 14);
    shell.setBorder(Edge.All, 1);

    const icon = Yoga.Node.create();
    icon.setWidth(18);
    icon.setHeight(18);

    const wrap = Yoga.Node.create();
    wrap.setFlex(1);
    wrap.setMinWidth(0);
    if (opts.wrapRow) {
      wrap.setFlexDirection(FlexDirection.Row);
      wrap.setAlignItems(Align.Center);
    } else {
      wrap.setJustifyContent(Justify.Center);
    }

    const input = Yoga.Node.create();
    if (opts.inputFlex1) input.setFlex(1);
    input.setMinWidth(0);
    if (opts.exactWidth && opts.exactWidth > 0) input.setWidth(opts.exactWidth);
    else input.setWidthPercent(100);
    input.setPadding(Edge.Vertical, 8);

    const widthModes: MeasureMode[] = [];
    input.setMeasureFunc((w, wMode, h, hMode) => {
      widthModes.push(wMode);
      // Placeholder "输入密码" (4 CJK chars ≈ 56dp wide, 19dp tall).
      const textW = 56;
      const textH = 19;
      return {
        width: wMode === MeasureMode.Exactly ? w : wMode === MeasureMode.AtMost ? Math.min(textW, w) : textW,
        height: hMode === MeasureMode.Exactly ? h : hMode === MeasureMode.AtMost ? Math.min(textH, h) : textH,
      };
    });

    const eye = Yoga.Node.create();
    eye.setWidth(28);
    eye.setHeight(34);
    eye.setFlexShrink(0);

    wrap.insertChild(input, 0);
    shell.insertChild(icon, 0);
    shell.insertChild(wrap, 1);
    shell.insertChild(eye, 2);
    field.insertChild(shell, 0);
    form.insertChild(field, 0);
    col.insertChild(form, 0);
    card.insertChild(col, 0);
    scrollContent.insertChild(card, 0);
    scroll.insertChild(scrollContent, 0);
    root.insertChild(scroll, 0);

    root.calculateLayout(390, 844);
    const result = {
      wrapWidth: wrap.getComputedWidth(),
      inputWidth: input.getComputedWidth(),
      inputHeight: input.getComputedHeight(),
      widthModes,
    };
    root.freeRecursive();
    return result;
  };

  // Old app#2327 bug reproduction: column wrap + input flex:1 collapses height to padding-only (16dp) & skips measureFunc.
  const broken = runLoginYoga({ wrapRow: false, inputFlex1: true });
  assert.equal(broken.inputHeight, 16, 'Old column wrap + flex:1 collapses TextInput height to padding-only 16dp');
  assert.equal(broken.widthModes.length, 0, 'Old column wrap + flex:1 skips AndroidTextInputShadowNode::measureContent');

  // Fixed layout before onLayout (width:'100%') and after onLayout (exact numeric dp width).
  const fixedInitial = runLoginYoga({ wrapRow: true, inputFlex1: false });
  assert.equal(fixedInitial.wrapWidth, 214);
  assert.equal(fixedInitial.inputWidth, 214);
  assert.equal(fixedInitial.inputHeight, 35);
  assert.ok(fixedInitial.widthModes.includes(MeasureMode.Exactly));

  const fixedMeasured = runLoginYoga({ wrapRow: true, inputFlex1: false, exactWidth: fixedInitial.wrapWidth });
  assert.equal(fixedMeasured.inputWidth, 214);
  assert.equal(fixedMeasured.inputHeight, 35);
  assert.deepEqual(fixedMeasured.widthModes, [MeasureMode.Exactly]);
}

// 7) Wiring checks in App.tsx (LoginScreen) & src/ChangePasswordPanel.tsx.
{
  const read = (rel: string) => readFileSync(new URL(rel, import.meta.url), 'utf8');
  const appSrc = read('../App.tsx');
  const loginStylesBlock = appSrc.slice(appSrc.indexOf('const makeLoginStyles ='));
  const appInputWrapLine = loginStylesBlock.match(/inputWrap:\s*\{[^}]*\}/)?.[0] ?? '';
  const appPasswordInputLine = loginStylesBlock.match(/passwordInput:\s*\{[^}]*\}/)?.[0] ?? '';
  const appPasswordShellStart = appSrc.indexOf("focused === 'password' && loginStyles.focused");
  const appPasswordSection = appSrc.slice(
    appPasswordShellStart,
    appSrc.indexOf('eye-off-outline', appPasswordShellStart),
  );

  assert.ok(
    appInputWrapLine.includes("flexDirection: 'row'") &&
      appInputWrapLine.includes("alignItems: 'center'") &&
      appInputWrapLine.includes('flex: 1') &&
      appInputWrapLine.includes('minWidth: 0'),
    `App.tsx loginStyles.inputWrap must be an explicit row flex host (got: ${appInputWrapLine})`,
  );
  assert.ok(
    appPasswordInputLine.length > 0 &&
      !appPasswordInputLine.includes('flex: 1') &&
      appPasswordInputLine.includes('...passwordInputPlatformStyle(Platform.OS)'),
    `App.tsx loginStyles.passwordInput must not set flex: 1 and must spread passwordInputPlatformStyle (got: ${appPasswordInputLine})`,
  );
  assert.ok(
    appSrc.includes("passwordRevealInputProps(Platform.OS, passwordVisible, 'login-password', passwordResetEpoch)") &&
      appPasswordSection.includes('pointerEvents={passwordInputPointerEvents(busy)}'),
    'App.tsx LoginScreen guards busy via outer pointerEvents and wires Android reset epoch',
  );
  assert.ok(
    appPasswordSection.includes('onLayout={') &&
      appPasswordSection.includes('measurePasswordWrapWidth(') &&
      appPasswordSection.includes('passwordInputWidthStyle(passwordWrapWidth)') &&
      appPasswordSection.includes('key={passwordRevealProps.inputKey}') &&
      appPasswordSection.includes('keyboardType={passwordRevealProps.keyboardType}') &&
      appPasswordSection.includes('multiline={passwordRevealProps.multiline}') &&
      appPasswordSection.includes('scrollEnabled={passwordRevealProps.scrollEnabled}') &&
      appPasswordSection.includes('editable={passwordRevealProps.editable}') &&
      !appPasswordSection.includes('editable={!busy}') &&
      !appPasswordSection.includes('ellipsizeMode') &&
      !appPasswordSection.includes('numberOfLines') &&
      appPasswordSection.includes('if (busy) return;') &&
      appSrc.includes('clampPasswordSelection(passwordSelectionRef.current, password.length)') &&
      appSrc.includes('input.setSelection?.(target.start, target.end)'),
    'App.tsx LoginScreen password TextInput uses exact measured width, never toggles editable={!busy}, and has no ellipsizeMode/numberOfLines',
  );

  const panelSrc = read('./ChangePasswordPanel.tsx');
  const panelStylesBlock = panelSrc.slice(panelSrc.indexOf('const makeStyles ='));
  const panelInputWrapLine = panelStylesBlock.match(/inputWrap:\s*\{[^}]*\}/)?.[0] ?? '';
  const panelInputLine = panelStylesBlock.match(/input:\s*\{[^}]*\}/)?.[0] ?? '';
  const panelFieldSection = panelSrc.slice(panelSrc.indexOf('function Field('), panelSrc.indexOf('export default function ChangePasswordPanel'));

  assert.ok(
    panelInputWrapLine.includes("flexDirection: 'row'") &&
      panelInputWrapLine.includes("alignItems: 'center'") &&
      panelInputWrapLine.includes('flex: 1') &&
      panelInputWrapLine.includes('minWidth: 0'),
    `ChangePasswordPanel.tsx styles.inputWrap must be an explicit row flex host (got: ${panelInputWrapLine})`,
  );
  assert.ok(
    panelInputLine.length > 0 &&
      !panelInputLine.includes('flex: 1') &&
      panelInputLine.includes('...passwordInputPlatformStyle(Platform.OS)'),
    `ChangePasswordPanel.tsx styles.input must not set flex: 1 and must spread passwordInputPlatformStyle (got: ${panelInputLine})`,
  );
  assert.ok(
    panelFieldSection.includes('pointerEvents={passwordInputPointerEvents(busy)}') &&
      panelFieldSection.includes('measurePasswordWrapWidth(') &&
      panelFieldSection.includes('passwordInputWidthStyle(wrapWidth)') &&
      panelFieldSection.includes('passwordRevealInputProps(Platform.OS, visible, id, resetEpoch)') &&
      panelFieldSection.includes('key={revealProps.inputKey}') &&
      panelFieldSection.includes('editable={revealProps.editable}') &&
      !panelFieldSection.includes('editable={!busy}') &&
      !panelFieldSection.includes('ellipsizeMode') &&
      !panelFieldSection.includes('numberOfLines') &&
      panelFieldSection.includes('clampPasswordSelection(selectionRef.current, value.length)') &&
      panelFieldSection.includes('input.setSelection?.(target.start, target.end)'),
    'ChangePasswordPanel.tsx Field uses exact measured width, outer pointerEvents for busy, and never toggles editable={!busy}',
  );

  const helperSrc = read('./password-input-props.ts');
  assert.ok(!/\bconsole\.(log|info|warn|error|debug)\b/.test(helperSrc), 'password-input-props.ts has no console.*');
}

console.log('PASS #6664: Android password reveal exact measured width, row wrap, TYPE_CLASS_TEXT safe keyboardType & no editable=false');
process.exit(0);
