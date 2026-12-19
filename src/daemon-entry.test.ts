// Hub 域集成里的 Daemon：一台直接进管理页，多台先列出来，点下去仍是 openDaemonFromHub。
import { readFileSync } from 'node:fs';
import { setLanguagePreference, t } from './i18n';
import './i18n-daemon';
import { daemonAttention, daemonEntryTarget, daemonFleet, heartbeatLabel, indexDaemonChildren } from './daemon-entry';

let passed = 0;
let total = 0;
const ck = (name: string, ok: boolean) => {
  total++;
  if (ok) passed++;
  console.log(`${ok ? 'PASS' : 'FAIL'}: ${name}`);
};

const row = (alias: string, extra: { hostname?: string | null; online?: boolean | null } = {}) => ({ alias, ...extra });

ck('one daemon opens that alias', daemonEntryTarget({ ok: true, daemons: [row('daemon-alpha', { hostname: 'host-a', online: true })] }).kind === 'open'
  && (daemonEntryTarget({ ok: true, daemons: [row('daemon-alpha')] }) as { alias: string }).alias === 'daemon-alpha');
ck('blank alias is skipped, the remaining one still opens', (daemonEntryTarget({ ok: true, daemons: [row('  '), row('only')] }) as { kind: string; alias?: string }).kind === 'open'
  && (daemonEntryTarget({ ok: true, daemons: [row('  '), row('only')] }) as { alias: string }).alias === 'only');
ck('duplicate alias collapses to one open', (daemonEntryTarget({ ok: true, daemons: [row('same', { hostname: 'a' }), row('same', { hostname: 'b' })] }) as { kind: string; alias?: string }).alias === 'same');
const many = daemonEntryTarget({
  ok: true,
  daemons: [row('daemon-a', { hostname: ' host-a ', online: true }), row('daemon-b', { online: false }), row('daemon-a'), row('', { hostname: 'x' })],
});
ck('several daemons stay a list in hub order', many.kind === 'choose'
  && many.kind === 'choose'
  && many.daemons.map(d => d.alias).join(',') === 'daemon-a,daemon-b'
  && many.daemons[0].hostname === 'host-a'
  && many.daemons[0].online === true
  && many.daemons[1].hostname === null
  && many.daemons[1].online === false);
ck('online omitted stays unknown', (daemonEntryTarget({ ok: true, daemons: [row('a', { online: null }), row('b')] }) as { daemons: { online: boolean | null }[] }).daemons[0].online === null);
ck('no daemon is missing, not an empty shell to invent', daemonEntryTarget({ ok: true, daemons: [] }).kind === 'missing'
  && daemonEntryTarget({ ok: true }).kind === 'missing');
ck('old hub is unsupported; other failures stay errors', daemonEntryTarget({ ok: false, unconfirmed: true }).kind === 'unsupported'
  && daemonEntryTarget({ ok: false }).kind === 'error');

setLanguagePreference('zh');
const fleet = daemonEntryTarget({ ok: true, daemons: [
  { daemon_node_id: 'd1', alias: 'Studio', hostname: 'shared', online: false, can_create_nodes: true },
  { daemon_node_id: 'd2', alias: 'Lab', hostname: 'shared', online: true, can_create_nodes: false,
    agent_node_version: '2.5.6', last_seen_at: '2026-12-01 09:25:00' },
  { daemon_node_id: 'd3', alias: 'Archive', online: null },
] });
const nodes = [
  ...['d1', 'd2', 'd3'].map(node_id => ({ node_id, role: 'host_supervisor', alias: node_id, lifecycle_daemon_node_id: null })),
  { node_id: 'a', alias: 'Editor', node_name: '编辑', lifecycle_daemon_node_id: 'd1' },
  { node_id: 'a', alias: 'Editor', lifecycle_daemon_node_id: 'd1' },
  { node_id: 'd2', alias: 'Lab', lifecycle_daemon_node_id: 'd2' },
  { node_id: 'b', alias: 'Unmanaged', hostname: 'shared', lifecycle_daemon_node_id: null },
];
const children = indexDaemonChildren(nodes);
ck('child IDs counted once, excluding self or merely sharing a hostname',
  children.get('d1')?.length === 1 && children.get('d2')?.length === 0);
ck('no lifecycle data is not a known zero', !indexDaemonChildren([{ node_id: 'd1', role: 'host_supervisor' }]).has('d1'));
if (fleet.kind !== 'choose') throw new Error('expected a fleet');
const withIssue = indexDaemonChildren([
  ...nodes, { node_id: 'x', alias: 'x', lifecycle_daemon_node_id: 'd1', lifecycle_state: 'active' },
  { node_id: 'y', alias: 'y', lifecycle_daemon_node_id: 'd1', lifecycle_state: 'stop_failed' },
  { node_id: 'z', alias: 'z', lifecycle_daemon_node_id: 'd1', lifecycle_state: 'stopped' },
]);
const attention = daemonAttention(fleet.daemons[0]!, withIssue.get('d1'), t);
ck('offline caution separates enabled from live and excludes stopped children',
  attention.includes('1 个节点上次启停失败') && attention.includes('核实 1 个已启用节点') && !attention.includes('在线'));
ck('unread children do not create warnings', !daemonAttention(fleet.daemons[0]!, undefined, t));
const all = daemonFleet(fleet.daemons, children, 'all', '');
ck('counts do not conflate unreported and offline', all.counts.all === 3 && all.counts.online === 1
  && all.counts.offline === 1 && all.counts.unknown === 1);
ck('stable presence order, explicit creation restriction only on live row',
  all.matches.map(d => d.alias).join(',') === 'Lab,Studio,Archive' && all.matches[0].blocked && !all.matches[1].blocked);
ck('search by host, version, managed alias or display name without changing ownership',
  daemonFleet(fleet.daemons, children, 'online', ' SHARED ').matches.length === 1 &&
  ['EditOR', '编辑'].every(q => daemonFleet(fleet.daemons, children, 'offline', q).matches[0]?.id === 'd1') &&
  daemonFleet(fleet.daemons, children, 'all', '2.5.6').matches[0]?.id === 'd2' &&
  daemonFleet(fleet.daemons, children, 'all', 'unmanaged').matches.length === 0);
ck('late refresh never jumps from list to a machine', daemonEntryTarget({ ok: true, daemons: [row('one')] }, false).kind === 'choose');
const now = Date.parse('2026-12-01T09:27:00Z');
ck('Hub stamps are UTC, future and missing readings do not say just now',
  heartbeatLabel(all.matches[0].lastSeen, now, t) === '2 分钟前' &&
  heartbeatLabel(0, now, t) === '—' && heartbeatLabel(now + 125000, now, t) === '—');
ck('zh entry copy names the management page', t('daemon.entry.choose').includes('管理页') && t('server.integrations.daemon') === 'Daemon' && t('daemon.entry.loading').includes('守护进程'));
setLanguagePreference('en');
ck('English age labels', heartbeatLabel(now - 86400000, now, t) === '1 d ago');
ck('en entry copy names the management page', t('daemon.entry.choose').includes('management page') && t('daemon.entry.missing').includes('has not reported'));
setLanguagePreference('system');

const root = new URL('../', import.meta.url);
const sidebar = readFileSync(new URL('./ServerSidebar.tsx', import.meta.url), 'utf8');
const app = readFileSync(new URL('./App.tsx', root), 'utf8');
const screen = readFileSync(new URL('./HubDaemonEntryScreen.tsx', import.meta.url), 'utf8');
const pending = sidebar.slice(sidebar.indexOf('testID="server-pending-tabs"'), sidebar.indexOf('testID="server-nav-hub"'));
ck('sidebar lists Daemon after the runtime tab and before Hub', pending.includes('server-pending-tabs')
  && pending.includes('server-nav-daemon')
  && pending.indexOf('server-nav-daemon') > pending.indexOf('server-pending-tabs')
  && sidebar.includes("t('server.integrations.daemon')"));
ck('Daemon is not a pending demo tab', !/PENDING_TABS[^\]]*'daemon'/.test(sidebar) && !sidebar.includes("tab: 'daemon'"));
ck('desktop and phone both render the entry inside the server workspace', app.includes("'serverDaemon'")
  && app.includes('<HubDaemonEntryScreen')
  && (app.match(/<HubDaemonEntryScreen\b/g) ?? []).length >= 2
  && app.includes("section === 'daemon'")
  && app.includes("setScreen({ name: 'serverDaemon' })"));
ck('opening a daemon reuses openDaemonFromHub', (app.match(/onOpenDaemon=\{alias => setScreen\(openDaemonFromHub\(alias\)\)\}/g) ?? []).length >= 3
  && screen.includes('daemonEntryTarget')
  && screen.includes('fetchHostSupervisors')
  && screen.includes('onOpenDaemon(row.alias)')
  && screen.includes('openRef.current(target.alias)'));
ck('entry is the real route, not a pending shell', !screen.includes('BackendPendingIntegration') && !screen.includes('HubPendingScreen') && !screen.includes('backend-pending-demo'));

console.log(`${passed}/${total} passed`);
process.exit(passed === total ? 0 : 1);
