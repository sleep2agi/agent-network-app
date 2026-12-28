// #6929 (parent #6926 / #6925) — First-run hub choice state machine & v1 error copy tests.
import { strict as assert } from 'node:assert';
import { readFileSync } from 'node:fs';
import {
  CLOUD_HUB_URL,
  classifyCloudRegisterError,
  classifyPairRedeemError,
  createInitialOnboardingState,
  describeOnboardingError,
  onboardingOptionsFor,
  reduceOnboardingChoice,
  targetHubUrlForChoice,
  type OnboardingErrorCode,
} from './onboarding-hub-choice';

let passed = 0, total = 0;
function check(name: string, fn: () => void) {
  total++;
  fn();
  passed++;
  console.log(`  ✓ ${name}`);
}

check('initializes clean two-choice onboarding with official cloud default and hidden advanced entry', () => {
  const desktop = createInitialOnboardingState('desktop');
  assert.equal(desktop.step, 'choose');
  assert.equal(desktop.choice, null);
  assert.equal(desktop.cloudMode, 'register');
  assert.equal(desktop.advancedExpanded, false);

  const optsDesktop = onboardingOptionsFor('desktop');
  assert.deepEqual(optsDesktop.map(o => o.choice), ['cloud', 'local']);
  assert.equal(optsDesktop[0].recommended, true);

  const optsMobile = onboardingOptionsFor('mobile');
  assert.deepEqual(optsMobile.map(o => o.choice), ['cloud', 'local']);
  assert.equal(optsMobile[1].actionKind, 'scan_qr');
  assert.equal(optsDesktop[1].actionKind, 'start_local_hub');
});

check('state machine transitions cleanly across cloud, local/mobile_scan, custom and back', () => {
  let st = createInitialOnboardingState('desktop');
  st = reduceOnboardingChoice(st, { type: 'select', choice: 'cloud' });
  assert.equal(st.step, 'cloud_auth');
  assert.equal(targetHubUrlForChoice(st.choice!), CLOUD_HUB_URL);

  st = reduceOnboardingChoice(st, { type: 'set_cloud_mode', mode: 'login' });
  assert.equal(st.cloudMode, 'login');

  st = reduceOnboardingChoice(st, { type: 'back' });
  assert.equal(st.step, 'choose');
  assert.equal(st.choice, null);

  st = reduceOnboardingChoice(st, { type: 'select', choice: 'local' });
  assert.equal(st.step, 'local_boot');
  assert.equal(targetHubUrlForChoice('local'), null);

  let mobile = createInitialOnboardingState('mobile');
  mobile = reduceOnboardingChoice(mobile, { type: 'select', choice: 'local' });
  assert.equal(mobile.step, 'mobile_scan');

  mobile = reduceOnboardingChoice(mobile, { type: 'select', choice: 'custom' });
  assert.equal(mobile.step, 'custom_login');
  assert.equal(mobile.advancedExpanded, true);
  assert.equal(targetHubUrlForChoice('custom', ' https://hub.team.example '), 'https://hub.team.example');
});

check('classifies all v1 pair-redeem and cloud-register error codes accurately', () => {
  assert.equal(classifyPairRedeemError(410, 'pair_expired'), 'pair_expired');
  assert.equal(classifyPairRedeemError(409, 'pair_used'), 'pair_used');
  assert.equal(classifyPairRedeemError(403, 'pair_disabled'), 'pair_disabled');
  assert.equal(classifyPairRedeemError(429, 'rate_limited'), 'rate_limited');
  assert.equal(classifyPairRedeemError(503, 'tunnel_offline'), 'tunnel_offline');
  assert.equal(classifyPairRedeemError(502, 'tunnel_disconnected'), 'tunnel_disconnected');
  assert.equal(classifyPairRedeemError(502, undefined), 'tunnel_offline');
  assert.equal(classifyPairRedeemError(0, undefined), 'network_unreachable');

  assert.equal(classifyCloudRegisterError(409, 'username_taken'), 'username_taken');
  assert.equal(classifyCloudRegisterError(400, 'weak_password'), 'weak_password');
  assert.equal(classifyCloudRegisterError(429, 'rate_limited'), 'rate_limited');
  assert.equal(classifyCloudRegisterError(403, 'registration_closed'), 'registration_closed');
  assert.equal(classifyCloudRegisterError(403, 'quota_exceeded'), 'quota_exceeded');
  assert.equal(classifyCloudRegisterError(400, 'quota_exceeded'), 'quota_exceeded');
  assert.equal(classifyCloudRegisterError(400, 'registration_closed'), 'registration_closed');
  assert.equal(classifyCloudRegisterError(400, 'rate_limited'), 'rate_limited');
  assert.equal(classifyCloudRegisterError(400, 'turnstile_required'), 'turnstile_required');
  assert.equal(classifyCloudRegisterError(403, 'captcha_required'), 'turnstile_required');
  assert.equal(classifyCloudRegisterError(0, undefined), 'network_unreachable');
});

check('produces non-empty zh & en beginner-friendly copy for every v1 error code and formats retryAfterMs', () => {
  const codes: OnboardingErrorCode[] = [
    'pair_expired', 'pair_used', 'pair_disabled', 'rate_limited',
    'tunnel_offline', 'tunnel_disconnected', 'username_taken',
    'weak_password', 'registration_closed', 'quota_exceeded', 'turnstile_required',
    'network_unreachable', 'unknown',
  ];
  for (const code of codes) {
    const zh = describeOnboardingError(code, 'zh', { retryAfterMs: 45_000 });
    const en = describeOnboardingError(code, 'en', { retryAfterMs: 45_000 });
    assert.ok(zh.title.length > 0 && zh.guidance.length > 0, `zh copy missing for ${code}`);
    assert.ok(en.title.length > 0 && en.guidance.length > 0, `en copy missing for ${code}`);
    assert.notEqual(zh.title, en.title, `zh/en title must be distinct for ${code}`);
    if (code === 'rate_limited') {
      assert.ok(zh.guidance.includes('45'), 'zh rate_limited includes wait seconds');
      assert.ok(en.guidance.includes('45'), 'en rate_limited includes wait seconds');
    }
  }
});

check('new core modules contain zero console.* calls', () => {
  for (const rel of ['./qr-pair-uri.ts', './onboarding-hub-choice.ts']) {
    const src = readFileSync(new URL(rel, import.meta.url), 'utf8');
    assert.ok(!/\bconsole\.(log|info|warn|error|debug)\b/.test(src), `no console.* in ${rel}`);
  }
});

console.log(`onboarding-hub-choice: ${passed}/${total} passed`);
