import assert from 'node:assert/strict';
import type { HostSupervisorDaemon, HubNode, Session } from './api';
import {
  forkHosts, localCloneCommand, manualForkName, manualForkSource, planManualFork, suggestManualForkName,
} from './manual-node-fork';

const alias = '设计助手';
const sourceNode: HubNode = {
  node_id: 'original', alias, runtime: 'antigravity', managed: 'none',
  hostname: 'offline-pc', department_id: 'design', config_path: 'private', model: 'stale',
};
const session: Session = {
  network_id: 'net', alias, node_id: 'original', model: 'gemini-4-neon-high', session_id: 'original-session',
  status: 'idle', project_dir: 'C:\\project\\unsafe && path',
};
const host: HostSupervisorDaemon = {
  daemon_node_id: 'target', alias: 'Remote', hostname: 'server', online: true,
  can_create_nodes: true, runtimes_supported: ['antigravity-acp', 'opencode-cli'],
};
const source = manualForkSource([session], [sourceNode], 'net', alias)!;
assert.equal(source.runtime, 'antigravity-acp');
assert.equal(source.model, session.model);
assert.equal(suggestManualForkName(alias, [alias, '设计助手2号']), '设计助手3号');
assert.deepEqual(manualForkName(' 设计助手 ', [alias]), { error: 'taken' });
assert.deepEqual(manualForkName('🙂', []), { error: 'invalid' });
const intent = { source, name: '设计助手2号', host, allowTools: false, suffix: 'e3a2c0' };
const plan = (nodes = [sourceNode], hosts = [host], sessions = [session]) =>
  planManualFork(intent, 'net', sessions, nodes, hosts);
assert.deepEqual(plan(), { request: {
  network_id: 'net', daemon_node_id: 'target', department_id: 'design',
  node_spec: { name: '设计助手2号', runtime: 'antigravity-acp', model: session.model },
} });
assert.deepEqual(plan([sourceNode, { ...sourceNode, node_id: 'dup', alias: intent.name }]), { error: 'taken' });
assert.deepEqual(plan([sourceNode, sourceNode]), { error: 'changed' });
assert.deepEqual(plan([sourceNode], [host], [session, session]), { error: 'changed' });
assert.deepEqual(plan([sourceNode], [host], [{ ...session, network_id: 'other' }]), { error: 'changed' });
assert.deepEqual(plan([sourceNode], [host], [{ ...session, model: 'different' }]), { error: 'changed' });
assert.deepEqual(plan([{ ...sourceNode, managed: 'adopted' }]), { error: 'changed' });
assert.deepEqual(plan([{ ...sourceNode, alias: 'changed' }]), { error: 'changed' });
assert.deepEqual(plan([{ ...sourceNode, department_id: 'other' }]), { error: 'changed' });
assert.deepEqual(plan([{ ...sourceNode, node_id: 'swapped' }], [host], [{ ...session, node_id: 'swapped' }]), { error: 'changed' });
assert.deepEqual(plan(undefined, [{ ...host, hostname: 'swapped' }]), { error: 'target' });
assert.deepEqual(plan(undefined, [host, host]), { error: 'target' });
for (const root of ['C:\\Users\\sample', '/home/fixture']) {
  const machine = { ...host, default_workdir_root: root };
  const copy = planManualFork({ ...intent, host: machine, name: 'Demo' }, 'net', [session], [sourceNode], [machine]);
  assert('request' in copy);
  assert.equal(copy.request.node_spec.workdir, root + (root.startsWith('/') ? '/' : '\\') + 'fork-demo-e3a2c0');
  assert.deepEqual(plan(undefined, [machine]), { error: 'target' });
  assert.deepEqual(planManualFork({ ...intent, host: machine, suffix: '../bad' }, 'net', [session], [sourceNode], [machine]), { error: 'target' });
}
assert.deepEqual(plan(undefined, []), { error: 'target' });
for (const changes of [
  { online: false }, { online: undefined }, { can_create_nodes: false },
  { runtimes_supported: [] }, { runtimes_supported: ['codex-sdk'] },
  { runtime_readiness: { 'antigravity-acp': { state: 'not_logged_in' } } },
  { windows_runtime_boundaries: { 'antigravity-acp': { daemon_create_supported: false } } },
]) {
  const machine = { ...host, ...changes } as HostSupervisorDaemon;
  assert.deepEqual(forkHosts([machine], source.runtime), [], JSON.stringify(changes));
}
assert.equal(localCloneCommand(source, intent.name), "anet node clone '设计助手' '设计助手2号' --start");
for (const unsafe of ["a'", 'a && whoami', 'b\n', '../x', '$a', 'a`cmd', '--help', 'a '.repeat(60)]) {
  assert.equal(localCloneCommand(source, unsafe), null);
  assert.equal(localCloneCommand({ ...source, alias: unsafe }, intent.name), null);
}
const v2node: HubNode = { ...sourceNode, runtime: 'opencode-sdk', opencode_generation: 'v2' };
const v2session = { ...session, model: 'test/sample' };
const v2source = manualForkSource([v2session], [v2node], 'net', alias)!;
assert.equal(localCloneCommand(v2source, intent.name), null);
assert.equal(manualForkSource([v2session], [{ ...v2node, opencode_generation: 'v1' }], 'net', alias), null);
const v2Plan = (allowTools: boolean) => planManualFork({ ...intent, source: v2source, allowTools }, 'net', [v2session], [v2node], [host]);
assert.deepEqual(v2Plan(false), { error: 'consent' });
assert.deepEqual(v2Plan(true), { request: {
  network_id: 'net', daemon_node_id: 'target', department_id: 'design',
  node_spec: { name: intent.name, runtime: 'opencode-cli', model: 'test/sample', flags: { opencodeGeneration: 'v2', opencodeUnsafeTools: true } },
} });
console.log('PASS manual Fork: scoped source + selected host, isolated payload, local clone, explicit V2 consent');
