// #6674 — Guardrails for slimmed CI/CD workflows in sleep2agi/agent-network-app:
// - Keeps branch-protection required check names exact (`unit-tests (ubuntu-latest)` and `scrub`).
// - Prevents regressions back to redundant PR/push triggers that starved release runners.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

let p = 0;
let n = 0;
const ck = (name: string, ok: boolean, extra = '') => {
  n++;
  if (ok) {
    p++;
    console.log(`  ✓ ${name}`);
  } else {
    console.log(`  ✗ ${name}${extra ? ` (${extra})` : ''}`);
  }
};

const ROOT = join(__dirname, '..');
const wf = (name: string) => readFileSync(join(ROOT, '.github/workflows', name), 'utf8').replace(/\r\n?/g, '\n');

const drives = wf('drives.yml');
ck('drives.yml keeps schedule + workflow_dispatch and removes pull_request',
  /\n  workflow_dispatch:/.test(drives) && /\n  schedule:/.test(drives) && !/\n  pull_request:/.test(drives));

const desktopTauri = wf('desktop-tauri.yml');
ck('desktop-tauri.yml removes push:main and keeps workflow_dispatch',
  /\n  workflow_dispatch:/.test(desktopTauri) && !/\n  push:/.test(desktopTauri));

const unitTests = wf('unit-tests.yml');
ck('unit-tests.yml preserves exact required check name `unit-tests (ubuntu-latest)`',
  /\n    name: unit-tests \(ubuntu-latest\)\n/.test(unitTests));
ck('unit-tests.yml removes push:main and gates 6 legacy Docker jobs + windows to workflow_dispatch',
  !/\n  push:/.test(unitTests)
  && /\n  pull_request:/.test(unitTests)
  && (unitTests.match(/if: github\.event_name == 'workflow_dispatch'/g)?.length ?? 0) === 7);

const scrub = wf('scrub-guard.yml');
ck('scrub-guard.yml preserves exact required job `scrub` and removes push:main',
  /\n  scrub:\n/.test(scrub) && /\n  pull_request:/.test(scrub) && !/\n  push:/.test(scrub));

const taskExec = wf('task-execution.yml');
ck('task-execution.yml removes push:main', !/\n  push:/.test(taskExec) && /\n  pull_request:/.test(taskExec));

const localDaemon = wf('local-daemon-init.yml');
ck('local-daemon-init.yml removes push:main', !/\n  push:/.test(localDaemon) && /\n  pull_request:/.test(localDaemon));

const codexDiscovery = wf('daemon-codex-discovery.yml');
ck('daemon-codex-discovery.yml narrows paths away from broad src/**',
  !codexDiscovery.includes("- 'src/**'")
  && codexDiscovery.includes("- 'src/*daemon*'")
  && codexDiscovery.includes("- 'src/*codex*'")
  && codexDiscovery.includes("- 'src/*provider*'"));

const iosPods = wf('ios-pods-check.yml');
ck('ios-pods-check.yml skips macOS runner on version-bump-only PRs via ubuntu scope job',
  /\n  scope:\n\s+runs-on: ubuntu-latest/.test(iosPods)
  && /needs: scope\n\s+if: needs\.scope\.outputs\.run == 'true'/.test(iosPods)
  && iosPods.includes('versionCode'));

const wixIdentity = wf('wix-install-identity.yml');
ck('wix-install-identity.yml skips native runners on version-bump-only PRs via ubuntu scope job',
  /\n  scope:\n\s+runs-on: ubuntu-latest/.test(wixIdentity)
  && (wixIdentity.match(/if: needs\.scope\.outputs\.run == 'true'/g)?.length ?? 0) === 3);

const iosAutoretry = wf('ios-pods-autoretry.yml');
ck('ios-pods-autoretry.yml disables workflow_run blind auto-retry in favor of workflow_dispatch',
  /\n  workflow_dispatch:/.test(iosAutoretry) && !/\n  workflow_run:/.test(iosAutoretry));

console.log(`ci-workflow-slim: ${p}/${n} passed`);
if (p !== n) process.exit(1);
