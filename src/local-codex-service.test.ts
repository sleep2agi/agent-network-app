import assert from 'node:assert/strict';
import type { HostSupervisorDaemon } from './api';
import { canCheckLocalCodexService, codexServiceUpdatePlan } from './local-codex-service';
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
