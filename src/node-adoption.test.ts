import { adoptionSupported, isAdopted, adoptionOutcome, adoptionError, adoptDaemonList, adoptEmptyMessage, resolveAdoptSetupView, reconcileSelectedDaemon } from './node-adoption';
import { t as tr } from './i18n';
import './i18n-node-source';
import { adoptKnownNode, fetchNodeLifecycleRequest, runNodeLifecycleAction, type HubConfig, type HubNode } from './api';
import { readFileSync } from 'node:fs';
import { nodeIsDown } from './node-danger-actions';
import { setLanguagePreference } from './i18n';
let p=0,t=0; const ck=(name:string,ok:boolean)=>{t++;if(!ok)throw Error(name);p++;console.log(`PASS ${name}`);};
const node:HubNode={node_id:'fixture-node',alias:'fixture'};
ck('old Hub hidden',!adoptionSupported(node));
ck('partial response hidden',!adoptionSupported({...node,managed:'none'}));
ck('known manual supported',adoptionSupported({...node,managed:'none',adoption:null}));
ck('active authority adopted',isAdopted({...node,managed:'adopted',adoption:null}));
ck('pending not adopted',!isAdopted({...node,managed:'none',adoption:{request_id:'a',daemon_node_id:'d',status:'pending',error:null}}));
for(const kind of ['adopt','start','stop'] as const){
 ck(`${kind} pending not success`,adoptionOutcome(kind,'pending')==='pending');
 ck(`${kind} timeout failure`,adoptionOutcome(kind,'timeout')==='failed');
}
ck('noop stop not success',adoptionOutcome('stop','noop_not_my_child')==='failed');
ck('raw error not displayed',!adoptionError('bin: /private/fixture').includes('/private'));
const cfg:HubConfig={serverUrl:'https://fixture.invalid',token:'user-fixture',networkId:'net-fixture'};
const guarded=await runNodeLifecycleAction(cfg,'restart_node',{...node,managed:'adopted'});
ck('restart locally refused before network',!guarded.ok&&guarded.error==='adopted_restart_requires_daemon');
const source=readFileSync(new URL('./NodeDetailScreen.tsx',import.meta.url),'utf8').replace(/\r\n/g,'\n');
ck('detail isolates accounts and nodes',source.includes('key={JSON.stringify([cfg.serverUrl, cfg.token, cfg.networkId, node.node_id])}'));
ck('adopted skips legacy restart UI',source.includes('node && isAdopted(node) ? null : node ?'));
setLanguagePreference('zh');
ck('restart refusal readable',adoptionError('adopted_restart_requires_daemon')==='收编节点请先停止再启动。');
ck('legacy message maps restart refusal',source.includes("'adopted_restart_requires_daemon', 'lifecycle_identity_unavailable'" )&&source.includes('adoptionError(result.error)'));
ck('starting shares down state',nodeIsDown(true,'starting'));
const panel=readFileSync(new URL('./NodeAdoptionControls.tsx',import.meta.url),'utf8').replace(/\r\n/g,'\n');
ck('panel uses shared down definition',panel.includes('nodeIsDown(online, node.lifecycle_state)'));
ck('no adopted delete or silent unadopt',!panel.includes("'delete_node'")&&!panel.includes("'unadopt_node'"));
let restarts=0;
for(const row of [
  {...node,managed:'adopted'},
  {...node,managed:'none',adoption:{status:'active'}},
  null,
  node,
  {...node,managed:'created',adoption:null},
]) {
 globalThis.fetch=async(url:any)=>String(url).includes('/api/nodes')
  ? new Response(JSON.stringify({nodes:row?[row]:[]}))
  : (restarts++,new Response(JSON.stringify({result:{content:[{text:JSON.stringify({ok:true})}]}})));
 const before=restarts, result=await runNodeLifecycleAction(cfg,'restart_node',node);
 const expected=row!==null&&(row as any).managed!=='adopted'&&(row as any).adoption?.status!=='active';
 ck('id-only caller resolves authority '+String((row as any)?.managed),result.ok===expected&&restarts-before===(expected?1:0));
}
globalThis.fetch=async()=>{throw Error('offline');};
ck('id-only lookup failure blocks restart',!(await runNodeLifecycleAction(cfg,'restart_node',node)).ok);
let calls:any[]=[];
globalThis.fetch=async(url:any,init:any)=>{calls.push({url:String(url),init});return new Response(JSON.stringify({ok:true,request:{kind:'start',request_id:'r1',node_id:node.node_id,status:'timeout',error:null}}));};
ck('timeout preserved',(await fetchNodeLifecycleRequest(cfg,'start','r1'))?.status==='timeout');
ck('selector/network explicit',calls[0].url.includes('request_id=r1')&&calls[0].url.includes('network_id=net-fixture'));
ck('header auth only',calls[0].init.headers.Authorization==='Bearer user-fixture'&&!calls[0].url.includes(cfg.token));
globalThis.fetch=async()=>new Response('',{status:404});
ck('old request endpoint unavailable',await fetchNodeLifecycleRequest(cfg,'start','r1')===null);
globalThis.fetch=async(url:any,init:any)=>{calls.push({url:String(url),init});return new Response(JSON.stringify({result:{content:[{text:JSON.stringify({ok:true,request_id:'adopt1'})}]}}));};
ck('adopt accepted not completed',(await adoptKnownNode(cfg,node.node_id,'daemon-fixture','/fixture/node')).ok);
const args=JSON.parse(calls.at(-1).init.body).params;
ck('public adopt contract',args.name==='request_adopt_node'&&args.arguments.node_id===node.node_id&&args.arguments.workdir==='/fixture/node'&&args.arguments.network_id===cfg.networkId);

// A failed/timed-out daemon list is not "no daemon supports adoption" (prod: 15 s Hub vs 12 s client timeout).
const failedList=adoptDaemonList({ok:false,error:'The operation was aborted.'});
ck('list failure is not empty',failedList.kind==='failed'&&failedList.error.includes('aborted'));
ck('list failure without text still failed',adoptDaemonList({ok:false}).kind==='failed');
const ready=adoptDaemonList({ok:true,daemons:[{daemon_node_id:'d1',alias:'a',hostname:'h',adopt_capable:true} as any,{daemon_node_id:'d2',alias:'b',hostname:'h',adopt_capable:false} as any,{daemon_node_id:'d3',alias:'c',hostname:'h'} as any]});
ck('ready keeps only adopt_capable daemons',ready.kind==='ready'&&ready.daemons.map(d=>d.daemon_node_id).join()==='d1');
ck('empty ready list is a real empty',(()=>{const r=adoptDaemonList({ok:true,daemons:[]});return r.kind==='ready'&&r.daemons.length===0;})());

// admin 2026-11-29 截图：收编只应列出当前节点所在机器且在线的支持收编 daemon，不该倒出跨机或离线 daemon。
{
  const fleet = [
    { daemon_node_id: 'd-aws', alias: 'daemon-aws-dev', hostname: 'ip-172-31-32-91', online: true, adopt_capable: true },
    { daemon_node_id: 'd-dev', alias: 'daemon-dev', hostname: 'iZrj93pr2rcf5r2y9uo1oyZ', online: true, adopt_capable: true },
    { daemon_node_id: 'd-vdev', alias: 'daemon-vdev', hostname: 'vansin-dev-64g-1t', online: false, adopt_capable: true },
    { daemon_node_id: 'd-win', alias: 'daemon-tmwork', hostname: 'T03G2601136719', online: true, adopt_capable: false },
  ] as any[];
  const winUnsupported = adoptDaemonList({ ok: true, daemons: fleet }, 'T03G2601136719');
  ck('cross-host Linux daemons excluded for Windows host; reports host_daemon_not_capable',
    winUnsupported.kind === 'ready' && winUnsupported.daemons.length === 0 && winUnsupported.emptyReason === 'host_daemon_not_capable' && adoptEmptyMessage(winUnsupported).includes('T03G2601136719'));

  const sameHostCapable = adoptDaemonList({ ok: true, daemons: [...fleet, { daemon_node_id: 'd-win-ok', alias: 'daemon-win-ok', hostname: 't03g2601136719.corp.local', online: true, adopt_capable: true } as any] }, 'T03G2601136719');
  ck('same-host matching ignores case and FQDN suffix and excludes other hosts',
    sameHostCapable.kind === 'ready' && sameHostCapable.daemons.map(d => d.daemon_node_id).join() === 'd-win-ok');

  const noHostDaemon = adoptDaemonList({ ok: true, daemons: fleet }, 'MY-LAPTOP');
  ck('no daemon on node host → empty with no_daemon_on_host',
    noHostDaemon.kind === 'ready' && noHostDaemon.daemons.length === 0 && noHostDaemon.emptyReason === 'no_daemon_on_host' && adoptEmptyMessage(noHostDaemon).includes('MY-LAPTOP'));

  const hostOffline = adoptDaemonList({ ok: true, daemons: fleet }, 'vansin-dev-64g-1t');
  ck('offline daemon on same host excluded → host_daemon_offline',
    hostOffline.kind === 'ready' && hostOffline.daemons.length === 0 && hostOffline.emptyReason === 'host_daemon_offline' && adoptEmptyMessage(hostOffline).includes('离线'));

  const unknownHost = adoptDaemonList({ ok: true, daemons: fleet }, null);
  ck('without hostname, offline daemons are still excluded',
    unknownHost.kind === 'ready' && unknownHost.daemons.map(d => d.daemon_node_id).join() === 'd-aws,d-dev');

  setLanguagePreference('en');
  ck('en empty messages include host',
    adoptEmptyMessage(noHostDaemon as any).includes('MY-LAPTOP')
    && adoptEmptyMessage(hostOffline as any).includes('offline')
    && adoptEmptyMessage(winUnsupported as any).includes('T03G2601136719'));
  setLanguagePreference('zh');
}

const src=readFileSync(new URL('./NodeAdoptionControls.tsx',import.meta.url),'utf8');
ck('controls render failed state with retry',src.includes("adopt-daemons-failed")&&src.includes("adopt-daemons-retry")&&src.includes("adopt.listFailed"));
ck('controls pass node hostname to adoptDaemonList and render specific empty message',
  src.includes('adoptDaemonList(r, targetHostname)') && src.includes('adoptEmptyMessage(list)') && src.includes('adopt-daemons-empty'));
const forkSrc=readFileSync(new URL('./ChatForkPalette.tsx',import.meta.url),'utf8');
ck('ChatForkPalette passes node/session hostname to NodeAdoptionControls',
  forkSrc.includes('hostname={sourceNode!.hostname ?? sessionHostname}'));
ck('NodeDetailScreen passes node/session hostname to both NodeAdoptionControls slots',
  (source.match(/<NodeAdoptionControls\b[^>]*hostname=\{node\.hostname \?\? s\.hostname\}/g) ?? []).length === 2);

// ── #6152 DoD 1–5: Fork embedded & Node detail standalone visual/interaction redesign ──
{
  const paletteSrc = readFileSync(new URL('./NodeSourcePalette.tsx', import.meta.url), 'utf8').replace(/\r\n?/g, '\n');
  const codeOnly = (raw: string) => raw.replace(/\/\/[^\n]*/g, '').replace(/\/\*[\s\S]*?\*\//g, '');

  // DoD 1: Reproduce 11746 embedded state — zero #1b65db / hardcoded hex/rgba, single close, no dup entry/cancel/input
  const adoptCode = codeOnly(src);
  const forkCode = codeOnly(forkSrc);
  ck('#6152 DoD1: NodeAdoptionControls and ChatForkPalette have zero #1b65db or hardcoded hex/rgba colors',
    !adoptCode.includes('#1b65db')
    && !/#[0-9a-fA-F]{3,8}\b/.test(adoptCode)
    && !/rgba?\(/i.test(adoptCode)
    && !/#[0-9a-fA-F]{3,8}\b/.test(forkCode)
    && !/rgba?\(/i.test(forkCode));
  ck('#6152 DoD1: ChatForkPalette renders plain forkAdoptHint (not red error) and passes embedded + scoped key',
    forkSrc.includes('forkSourceError={notManaged ? null :')
    && forkSrc.includes('embedded')
    && forkSrc.includes("JSON.stringify(['fork-adopt', cfg.serverUrl, cfg.token, cfg.networkId, sourceNode!.node_id])"));
  ck('#6152 DoD1: NodeSourcePalette omits bottom cancel bar when inlineForkAction is active and keeps >=44x44 header close',
    paletteSrc.includes('const inlineForkAction = !!(forkOnly && forkSourceAction);')
    && paletteSrc.includes('inlineForkAction ? null : (')
    && paletteSrc.includes("minWidth: 44, minHeight: 44")
    && paletteSrc.includes("accessibilityLabel={t('sourcePalette.close')}"));

  // DoD 2: Loading / Failed / Empty (no_daemon_on_host, offline, not_capable, unknown) — zero path input & zero submit button
  const checkingView = resolveAdoptSetupView({ embedded: true, expanded: true, hasPending: false, list: { kind: 'loading' }, selectedDaemonId: '', path: '', busy: false });
  const failedView = resolveAdoptSetupView({ embedded: true, expanded: true, hasPending: false, list: { kind: 'failed', error: 'timeout' }, selectedDaemonId: '', path: '', busy: false });
  const emptyView = resolveAdoptSetupView({ embedded: true, expanded: true, hasPending: false, list: { kind: 'ready', daemons: [], emptyReason: 'host_daemon_not_capable', hostname: 'h1' }, selectedDaemonId: '', path: '', busy: false });
  ck('#6152 DoD2: embedded checking/failed/empty hide path input, submit, entry, and inner cancel',
    checkingView.phase === 'checking' && !checkingView.showPathInput && !checkingView.showSubmitButton && !checkingView.showEntryButton && !checkingView.showCollapseButton && !checkingView.showRecheckButton
    && failedView.phase === 'failed' && !failedView.showPathInput && !failedView.showSubmitButton && failedView.showRecheckButton && !failedView.showCollapseButton
    && emptyView.phase === 'empty' && !emptyView.showPathInput && !emptyView.showSubmitButton && emptyView.showRecheckButton && !emptyView.showCollapseButton);

  // Single vs multi candidate reconciliation & selection
  const d1 = { daemon_node_id: 'd1', alias: 'svc-one', hostname: 'host-a', online: true, adopt_capable: true } as any;
  const d2 = { daemon_node_id: 'd2', alias: 'svc-two', hostname: 'host-a', online: true, adopt_capable: true } as any;
  const singleList = { kind: 'ready' as const, daemons: [d1] };
  const multiList = { kind: 'ready' as const, daemons: [d1, d2] };
  ck('#6152 DoD2: single candidate auto-selects and renders readonly; multi renders picker; stale id cleared',
    reconcileSelectedDaemon('', singleList) === 'd1'
    && reconcileSelectedDaemon('stale', singleList) === 'd1'
    && reconcileSelectedDaemon('', multiList) === ''
    && reconcileSelectedDaemon('stale', multiList) === ''
    && reconcileSelectedDaemon('d2', multiList) === 'd2');
  const singleReadyView = resolveAdoptSetupView({ embedded: true, expanded: true, hasPending: false, list: singleList, selectedDaemonId: 'd1', path: '/work', busy: false });
  const multiReadyView = resolveAdoptSetupView({ embedded: true, expanded: true, hasPending: false, list: multiList, selectedDaemonId: '', path: '/work', busy: false });
  ck('#6152 DoD2: single ready shows readonly service; multi ready shows service picker',
    singleReadyView.phase === 'ready' && singleReadyView.showReadonlyService && !singleReadyView.showServicePicker && singleReadyView.canSubmit
    && multiReadyView.phase === 'ready' && !multiReadyView.showReadonlyService && multiReadyView.showServicePicker && !multiReadyView.canSubmit);

  // DoD 3: Path required, busy/pending lock, uncertain timeout copy, no auto-fork
  const blankPathView = resolveAdoptSetupView({ embedded: true, expanded: true, hasPending: false, list: singleList, selectedDaemonId: 'd1', path: '   ', busy: false });
  const busyView = resolveAdoptSetupView({ embedded: true, expanded: true, hasPending: false, list: singleList, selectedDaemonId: 'd1', path: '/work', busy: true });
  const pendingView = resolveAdoptSetupView({ embedded: true, expanded: true, hasPending: true, list: singleList, selectedDaemonId: 'd1', path: '/work', busy: false });
  ck('#6152 DoD3: empty path and busy block submit; pending locks controls until Hub confirmation',
    !blankPathView.canSubmit && !busyView.canSubmit
    && pendingView.phase === 'pending' && !pendingView.showSubmitButton && !pendingView.showPathInput && !pendingView.showEntryButton);
  ck('#6152 DoD3: NodeAdoptionControls keeps request lock, reopen pending sync, and uncertain refresh button',
    src.includes('if (!kind || lock.current || pending) return;')
    && src.includes("node.adoption?.status === 'pending'")
    && src.includes('adopt-refresh-status')
    && src.includes("t('adopt.uncertain')"));

  // DoD 4: Standalone detail collapsed/expanded + adopted start/stop + zh/en copy
  const standaloneCollapsed = resolveAdoptSetupView({ embedded: false, expanded: false, hasPending: false, list: singleList, selectedDaemonId: 'd1', path: '/work', busy: false });
  const standaloneExpanded = resolveAdoptSetupView({ embedded: false, expanded: true, hasPending: false, list: singleList, selectedDaemonId: 'd1', path: '/work', busy: false });
  ck('#6152 DoD4: standalone toggles cleanly between entry and expanded form with single collapse button',
    standaloneCollapsed.phase === 'collapsed' && standaloneCollapsed.showEntryButton && !standaloneCollapsed.showPathInput && !standaloneCollapsed.showCollapseButton
    && standaloneExpanded.phase === 'ready' && !standaloneExpanded.showEntryButton && standaloneExpanded.showPathInput && standaloneExpanded.showCollapseButton);

  setLanguagePreference('zh');
  ck('#6152 DoD4: zh copy uses plain hosting terms per spec #87853',
    tr('chat.forkAdoptHint') === '这个节点是手动启动的，需要先启用托管才能从它创建副本。'
    && tr('adopt.title') === '节点托管'
    && tr('adopt.entry') === '设置托管'
    && tr('adopt.confirm') === '启用托管'
    && tr('adopt.explain') === '只登记当前节点，不会重启进程。'
    && tr('adopt.loadingDaemons') === '正在检查这台机器能否托管…'
    && tr('adopt.uncertain') === '尚未确认结果，请先刷新状态');
  setLanguagePreference('en');
  ck('#6152 DoD4: en copy is paired and non-empty across all redesigned keys',
    tr('chat.forkAdoptHint').includes('Enable hosting')
    && tr('adopt.title') === 'Node hosting'
    && tr('adopt.confirm') === 'Enable hosting'
    && tr('adopt.uncertain').includes('refresh status'));
  setLanguagePreference('zh');

  // DoD 5: Theme tokens, >=44x44 touch targets, focus ring, live region, ellipsis for long hostnames
  ck('#6152 DoD5: dynamic onThemeChange styles, hairline card border, >=44x44 buttons, focusRing, live region, ellipsis',
    src.includes('onThemeChange(')
    && src.includes('StyleSheet.hairlineWidth')
    && src.includes('borderRadius: radius.surface')
    && src.includes('minHeight: 44')
    && src.includes('minWidth: 44')
    && src.includes('focused && s.focusRing')
    && src.includes('accessibilityLiveRegion="polite"')
    && src.includes('ellipsizeMode="middle"'));
}
console.log(`${p}/${t}`);
