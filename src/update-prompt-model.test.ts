// ck-style (self-executing; run by scripts/run-tests.mjs).
// Desktop update prompt visibility + session dismiss lifecycle (#6101).
import {
  __resetDesktopUpdaterForTest,
  __showDesktopUpdateForFixture,
  checkDesktopUpdate,
  desktopUpdateFromManualCheck,
  desktopUpdatePromptDismissed,
  desktopUpdateSnapshot,
  dismissDesktopUpdatePrompt,
  subscribeDesktopUpdates,
} from './desktop-updater';
import { desktopPromptVisible } from './update-prompt-model';

let p = 0;
let t = 0;
const ck = (name: string, cond: boolean, detail = '') => {
  t++;
  if (cond) {
    p++;
    console.log(`PASS: ${name}`);
  } else {
    console.log(`FAIL: ${name}${detail ? ` — ${detail}` : ''}`);
  }
};

// ── 1. Pure model: desktopPromptVisible with dismissed flag ────────────────
const available = { kind: 'available' as const, version: '0.2.681', notes: 'notes' };
const downloading = { kind: 'downloading' as const, version: '0.2.681', percent: 45 };

ck('available is visible when not dismissed (auto)', desktopPromptVisible(available, { mode: 'auto', fromManualCheck: false, dismissed: false }));
ck('available is visible when dismissed is omitted (backward compatible)', desktopPromptVisible(available, { mode: 'auto', fromManualCheck: false }));
ck('available is hidden when dismissed (auto)', !desktopPromptVisible(available, { mode: 'auto', fromManualCheck: false, dismissed: true }));
ck('available is hidden when dismissed (manual)', !desktopPromptVisible(available, { mode: 'manual', fromManualCheck: true, dismissed: true }));
ck('downloading stays visible even if dismissed is true (auto & manual)',
  desktopPromptVisible(downloading, { mode: 'auto', fromManualCheck: false, dismissed: true })
  && desktopPromptVisible(downloading, { mode: 'manual', fromManualCheck: true, dismissed: true }));

// ── 2. Runtime updater module: dismiss, re-open on manual check or newer version ──
(globalThis as any).__TAURI_INTERNALS__ = {};
__resetDesktopUpdaterForTest();

let notifications = 0;
const unsub = subscribeDesktopUpdates(() => {
  notifications++;
});

const makeUpdate = (version: string) => async () => ({
  version,
  body: `What's new in ${version}:\n- fix`,
  downloadAndInstall: async () => undefined,
});

// Auto check discovers v0.2.681 -> visible, not dismissed.
await checkDesktopUpdate(makeUpdate('0.2.681'));
ck('auto check discovers v0.2.681 and prompt is not dismissed',
  desktopUpdateSnapshot().kind === 'available'
  && !desktopUpdatePromptDismissed()
  && desktopPromptVisible(desktopUpdateSnapshot(), { mode: 'auto', fromManualCheck: desktopUpdateFromManualCheck(), dismissed: desktopUpdatePromptDismissed() }));

// Click close -> dismissed flips true, notifies subscriber once, hides modal.
const beforeDismiss = notifications;
dismissDesktopUpdatePrompt();
ck('dismissDesktopUpdatePrompt marks dismissed and notifies subscribers',
  desktopUpdatePromptDismissed() === true && notifications === beforeDismiss + 1);
ck('dismissed prompt is hidden in auto mode',
  !desktopPromptVisible(desktopUpdateSnapshot(), { mode: 'auto', fromManualCheck: desktopUpdateFromManualCheck(), dismissed: desktopUpdatePromptDismissed() }));

// Second dismiss call is idempotent (no duplicate notification).
dismissDesktopUpdatePrompt();
ck('repeated dismissDesktopUpdatePrompt does not emit duplicate notifications', notifications === beforeDismiss + 1);

// Another auto check returning the SAME version stays dismissed.
await checkDesktopUpdate(makeUpdate('0.2.681'));
ck('auto check returning the same dismissed version keeps prompt dismissed',
  desktopUpdateSnapshot().kind === 'available'
  && desktopUpdatePromptDismissed() === true
  && !desktopPromptVisible(desktopUpdateSnapshot(), { mode: 'auto', fromManualCheck: desktopUpdateFromManualCheck(), dismissed: desktopUpdatePromptDismissed() }));

// Auto check finding a NEWER version resets dismissed and re-opens the prompt.
await checkDesktopUpdate(makeUpdate('0.2.682'));
ck('auto check finding a newer version resets dismissed and re-opens prompt',
  desktopUpdateSnapshot().kind === 'available'
  && desktopUpdatePromptDismissed() === false
  && desktopPromptVisible(desktopUpdateSnapshot(), { mode: 'auto', fromManualCheck: desktopUpdateFromManualCheck(), dismissed: desktopUpdatePromptDismissed() }));

// Dismiss v0.2.682, then manual check in Settings re-opens even for the SAME version.
dismissDesktopUpdatePrompt();
ck('v0.2.682 dismissed before manual check', desktopUpdatePromptDismissed() === true);
await checkDesktopUpdate(makeUpdate('0.2.682'), { manual: true, minVisibleMs: 0 });
ck('manual check resets dismissed and re-opens prompt for same version (auto & manual windows)',
  desktopUpdateSnapshot().kind === 'available'
  && desktopUpdateFromManualCheck() === true
  && desktopUpdatePromptDismissed() === false
  && desktopPromptVisible(desktopUpdateSnapshot(), { mode: 'auto', fromManualCheck: desktopUpdateFromManualCheck(), dismissed: desktopUpdatePromptDismissed() })
  && desktopPromptVisible(desktopUpdateSnapshot(), { mode: 'manual', fromManualCheck: desktopUpdateFromManualCheck(), dismissed: desktopUpdatePromptDismissed() }));

// Manual check joining an in-flight auto check also resets dismissed.
dismissDesktopUpdatePrompt();
let releaseSlow!: () => void;
const slow = () => new Promise<any>(resolve => {
  releaseSlow = () => resolve({ version: '0.2.682', body: 'slow', downloadAndInstall: async () => undefined });
});
const autoCheck = checkDesktopUpdate(slow);
const manualJoin = checkDesktopUpdate(makeUpdate('0.2.682'), { manual: true, minVisibleMs: 0 });
releaseSlow();
await Promise.all([autoCheck, manualJoin]);
ck('manual check joining in-flight auto check clears dismissed and re-opens prompt',
  desktopUpdatePromptDismissed() === false && desktopUpdateFromManualCheck() === true);

// While downloading, dismissDesktopUpdatePrompt is ignored.
__showDesktopUpdateForFixture({ kind: 'downloading', version: '0.2.682', percent: 50 });
const beforeDownloadDismiss = notifications;
dismissDesktopUpdatePrompt();
ck('dismissDesktopUpdatePrompt is ignored during downloading',
  desktopUpdatePromptDismissed() === false && notifications === beforeDownloadDismiss);

// Fixture helper resets dismissed when showing a new state.
__showDesktopUpdateForFixture({ kind: 'available', version: '0.2.683', notes: 'fixture' });
dismissDesktopUpdatePrompt();
ck('dismiss works on fixture available state', desktopUpdatePromptDismissed() === true);
__showDesktopUpdateForFixture({ kind: 'available', version: '0.2.683', notes: 'fixture' });
ck('__showDesktopUpdateForFixture resets dismissed', desktopUpdatePromptDismissed() === false);

unsub();
__resetDesktopUpdaterForTest();

console.log(`\n${p}/${t} passed`);
if (p !== t) process.exit(1);
