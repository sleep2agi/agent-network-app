import assert from 'node:assert/strict';
import { classifyRuntimesForDaemon, resolveQuickCreatePrimaryAction } from './local-quick-create';
import { idleInstallEntry, type RuntimeInstallPhase } from './runtime-install-model';
import { guidePlan, guideSummary, guideTargets } from './runtime-setup-guide';

const codex = 'codex-app-server';
const agy = 'antigravity-acp';
const daemon = {
  daemon_node_id: 'local', alias: 'local', online: true,
  runtimes_supported: [codex, agy, 'claude-code-cli', 'codex-sdk'],
  runtime_readiness: {
    'claude-code-cli': { state: 'ready' },
    [codex]: { state: 'missing_cli', reason: 'untrusted input' },
    [agy]: { state: 'not_logged_in' },
  },
  daemon_capabilities: { runtime_install_capable: true, installable_runtimes: ['codex'] },
};
const install = idleInstallEntry(0);
const classify = classifyRuntimesForDaemon(daemon);
const common = { daemon, auth: { allowed: true, reason: 'ok' as const }, installEntry: install };
assert.equal(resolveQuickCreatePrimaryAction({ ...common, classified: classify }).kind, 'create');
const onlyCodex = classify.filter(item => item.def.id === codex);
assert.equal(resolveQuickCreatePrimaryAction({ ...common, classified: onlyCodex }).canOneClickCodexInstall, true);
assert.equal(resolveQuickCreatePrimaryAction({ ...common, auth: null, classified: onlyCodex }).canOneClickCodexInstall, false);
assert.deepEqual(guideTargets(daemon, () => true), [codex, agy]);
assert.deepEqual(guideTargets(daemon, id => id !== codex), [agy]);
const incompatible = { ...daemon, runtime_readiness: { [codex]: { state: 'unsupported_version' } } };
assert.deepEqual(guideTargets(incompatible, () => true), [agy]);
assert.equal(classifyRuntimesForDaemon(incompatible).find(item => item.def.id === codex)?.selectable, false);

const missing = guidePlan(daemon, codex, install);
assert.equal(missing.canSelect, false);
assert.match(missing.agentPrompt!, /Codex CLI.*ChatGPT/);
assert.doesNotMatch(missing.agentPrompt!, /untrusted/);
assert.equal(missing.command, 'npm i -g @openai/codex');
const login = guidePlan(daemon, agy, install);
assert.equal(login.command, 'agy acp --login');
assert.match(guideSummary(login), /Google/);
assert.match(login.agentPrompt!, /agy acp --login.*Google/);
const swapped = { runtime_readiness: { [codex]: { state: 'not_logged_in' }, [agy]: { state: 'missing_cli' } } };
assert.equal(guidePlan(swapped, codex, install).command, 'codex login --device-auth');
assert.equal(guidePlan(swapped, agy, install).command, undefined);
assert.match(guidePlan(swapped, agy, install).agentPrompt!, /Antigravity CLI.*Google/);

for (const id of [codex, agy] as const) {
  const unknown = guidePlan({}, id, install);
  assert.equal(unknown.canSelect, true);
  assert.doesNotMatch(guideSummary(unknown), /已就绪/);
  const cli = guidePlan({ runtime_readiness: { [id]: { state: 'unknown', cli: 'found' } } }, id, install);
  assert.match(guideSummary(cli), /登录状态待确认/);
  const offline = guidePlan({ runtime_readiness: { [id]: { state: 'no_network' } } }, id, install);
  assert.equal(offline.canSelect, false);
  assert.equal(offline.command, undefined);
  assert.match(guideSummary(offline), /主机网络/);
  const ready = guidePlan({ runtime_readiness: { [id]: { state: 'ready', shared_login_count: 4 } } }, id, install);
  assert.ok(ready.canSelect && ready.warning);
}
const bothReady = { runtime_readiness: { [codex]: { state: 'ready' }, [agy]: { state: 'ready' } } };
for (const phase of ['installing', 'verifying', 'rechecking', 'unconfirmed'] as RuntimeInstallPhase[]) {
  const entry = { ...install, phase };
  const blocked = guidePlan(bothReady, codex, entry);
  assert.equal(blocked.status, 'pending');
  assert.equal(blocked.canSelect, false);
  assert.equal(guidePlan(bothReady, agy, entry).canSelect, true);
}
console.log('runtime guide — host boundaries, preparation, recheck and legacy state passed');
