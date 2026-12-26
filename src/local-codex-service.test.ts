import assert from 'node:assert/strict';
import type { HostSupervisorDaemon } from './api';
import { canCheckLocalCodexService, codexServiceUpdatePlan, readRestartedCodexHost } from './local-codex-service';
import type { LocalDaemonScan } from './local-daemon';

const url = 'http://127.0.0.1:9200';
const host: HostSupervisorDaemon = {
  alias: 'office', daemon_node_id: 'local', online: true, can_create_nodes: true,
  runtimes_supported: ['codex-app-server'],
  runtime_readiness: { 'codex-app-server': { state: 'missing_cli' } },
};
const scan: LocalDaemonScan = {
  supported: true, shell: 'sh', profileExists: true, nodeId: 'local', daemonName: 'local-daemon',
  hostname: 'office', hubEndpoint: url + '/', daemonDir: '/example', agentNodeCompatible: false,
  agentNode: { path: '/example/bin/agent-node', version: '2.5.0-preview.210' },
};
assert.equal(codexServiceUpdatePlan(host, url, scan), 'confirm');
assert.equal(codexServiceUpdatePlan(host, url, { ...scan, agentNodeCompatible: true }), 'current');
assert.equal(codexServiceUpdatePlan(host, url, { ...scan, agentNodeCompatible: undefined }), 'unknown');
assert.equal(codexServiceUpdatePlan(host, url, { ...scan, agentNode: null }), 'unknown');
assert.equal(codexServiceUpdatePlan(host, url, { ...scan, hubEndpoint: url + '/different' }), 'changed');
assert.equal(canCheckLocalCodexService(host, null), false);
assert.equal(canCheckLocalCodexService(host, { ...scan, profileExists: false }), false);
assert.equal(canCheckLocalCodexService(host, { ...scan, nodeId: 'other', localDaemonIds: ['local'] }), false);
assert.equal(canCheckLocalCodexService({ ...host, online: false }, scan), false);
assert.equal(canCheckLocalCodexService({ ...host, runtime_install_capable: false }, scan), false);
assert.equal(canCheckLocalCodexService({ ...host, installable_runtimes: [] }, scan), false);
assert.equal(canCheckLocalCodexService({ ...host, runtime_install_capable: true }, scan), false);
assert.equal(canCheckLocalCodexService({ ...host, daemon_capabilities: { runtime_install_capable: true } }, scan), false);
assert.equal(canCheckLocalCodexService({ ...host, runtime_readiness: {} }, scan), false);
console.log('PASS local Codex service eligibility, identity and paired version checks');

const restarted = { ...host, runtime_install_capable: true, installable_runtimes: ['codex'] };
const report = (d: HostSupervisorDaemon) => ({ ok: true as const, daemons: [d], count: 1 });
const signal = new AbortController().signal;
const sequence = [
  report({ ...restarted, daemon_node_id: 'different' }),
  report({ ...restarted, runtime_readiness: {} }),
  report({ ...host, runtime_install_capable: true }),
  report(restarted),
];
assert.deepEqual(await readRestartedCodexHost('local', signal, async () => sequence.shift()!), report(restarted));
assert.equal(sequence.length, 0);
for (const response of [
  report({ ...host, daemon_capabilities: { runtime_install_capable: true, installable_runtimes: ['codex'] } }),
  report({ ...host, runtime_install_capable: false }),
  report({ ...host, runtime_readiness: { 'codex-app-server': { state: 'not_logged_in' } } }),
  { ok: false as const, unconfirmed: false as const, error: 'forbidden' },
]) {
  let reads = 0;
  assert.equal(await readRestartedCodexHost('local', signal, async () => {
    assert.equal(++reads, 1);
    return response;
  }), response);
}
const closed = new AbortController();
assert.equal(await readRestartedCodexHost('local', closed.signal, async () => {
  closed.abort();
  return report(restarted);
}), undefined);
assert.equal(await readRestartedCodexHost('local', closed.signal, async () => assert.fail('guide closed')), undefined);
console.log('PASS wait for the selected host only, respect refusals and discard results after close');
const exiting = new AbortController();
const pending = readRestartedCodexHost('local', exiting.signal, () => new Promise(() => {}));
exiting.abort();
assert.equal(await Promise.race([pending, new Promise(resolve => setTimeout(() => resolve('still waiting'), 150))]), undefined);
console.log('PASS hanging host read cannot keep the service update busy after exit');
