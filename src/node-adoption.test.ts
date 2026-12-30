import {
  adoptionSupported,
  isAdopted,
  adoptionOutcome,
  adoptionError,
  adoptDaemonList,
  adoptEmptyMessage,
  adoptScopeKey,
  daemonsOnHost,
  getAdoptOp,
  markAdoptOpUncertain,
  recheckUncertainAdoptOp,
  reconcileSelectedDaemon,
  resetAdoptOpStoreForTest,
  resolveAdoptSetupView,
  submitAdoptOperation,
  syncAdoptOpFromNode,
} from './node-adoption';
import { ACCENT } from './theme';
import { THEME_STYLE_IDS, THEME_STYLE_OVERRIDES } from './theme-styles';
import { contrastRatio } from './task-dashboard-model';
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
ck('detail isolates accounts and nodes',source.includes('key={JSON.stringify([effectiveCfg.serverUrl, effectiveCfg.token, effectiveCfg.networkId, node.node_id])}'));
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
const ready=adoptDaemonList({ok:true,daemons:[{daemon_node_id:'d1',alias:'a',hostname:'h',adopt_capable:true} as any,{daemon_node_id:'d2',alias:'b',hostname:'h',adopt_capable:false} as any,{daemon_node_id:'d3',alias:'c',hostname:'h'} as any]},'h');
ck('ready keeps only adopt_capable daemons',ready.kind==='ready'&&ready.daemons.map(d=>d.daemon_node_id).join()==='d1');
ck('empty ready list is a real empty',(()=>{const r=adoptDaemonList({ok:true,daemons:[]},'h');return r.kind==='ready'&&r.daemons.length===0&&r.emptyReason==='no_daemon_on_host';})());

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

  // #6152 DoD 2: 缺主机名/空白主机名时严禁冒认外机服务（单外机与多外机均返回 host_unknown 且零选择/零路径/零提交）
  const singleForeign = adoptDaemonList({ ok: true, daemons: [fleet[0]] }, null);
  const blankHostMulti = adoptDaemonList({ ok: true, daemons: fleet }, '   ');
  const nullHostMulti = adoptDaemonList({ ok: true, daemons: fleet }, null);
  ck('#6152 DoD2: missing hostname + 1 foreign daemon → host_unknown, zero candidates, zero auto-select',
    daemonsOnHost([fleet[0]], null).length === 0
    && singleForeign.kind === 'ready'
    && singleForeign.daemons.length === 0
    && singleForeign.emptyReason === 'host_unknown'
    && adoptEmptyMessage(singleForeign) === '无法确认节点所在机器，请刷新'
    && reconcileSelectedDaemon('', singleForeign) === '');
  ck('#6152 DoD2: missing/blank hostname + multiple foreign daemons → host_unknown, zero candidates',
    daemonsOnHost(fleet, '  ').length === 0
    && blankHostMulti.kind === 'ready' && blankHostMulti.daemons.length === 0 && blankHostMulti.emptyReason === 'host_unknown'
    && nullHostMulti.kind === 'ready' && nullHostMulti.daemons.length === 0 && nullHostMulti.emptyReason === 'host_unknown');
  const unknownHostView = resolveAdoptSetupView({ embedded: true, expanded: true, opPhase: null, list: singleForeign, selectedDaemonId: '', path: '/work', busy: false });
  ck('#6152 DoD2: host_unknown view hides service picker/readonly, path input, and submit button',
    unknownHostView.phase === 'empty'
    && !unknownHostView.showServicePicker
    && !unknownHostView.showReadonlyService
    && !unknownHostView.showPathInput
    && !unknownHostView.showSubmitButton
    && unknownHostView.showRecheckButton);

  setLanguagePreference('en');
  ck('en empty messages include host and host_unknown copy',
    adoptEmptyMessage(noHostDaemon as any).includes('MY-LAPTOP')
    && adoptEmptyMessage(hostOffline as any).includes('offline')
    && adoptEmptyMessage(winUnsupported as any).includes('T03G2601136719')
    && adoptEmptyMessage(singleForeign as any).includes('refresh'));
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
  ck('#6152 DoD3: NodeAdoptionControls keeps persistent scoped lock, uncertain lock, and refresh status button',
    src.includes('submitAdoptOperation(')
    && src.includes('recheckUncertainAdoptOp(')
    && src.includes('syncAdoptOpFromNode(')
    && src.includes('adopt-refresh-status')
    && src.includes("t('adopt.uncertain')"));

  // #6152 DoD 3: Delayed receipt + dropped receipt + transport error + close/reopen lock + scope isolation
  resetAdoptOpStoreForTest();
  {
    const scopeCfg: HubConfig = { serverUrl: 'https://hub-a.invalid', token: 'tok-a', networkId: 'net-1' };
    const otherNetCfg: HubConfig = { serverUrl: 'https://hub-a.invalid', token: 'tok-a', networkId: 'net-2' };
    const otherAccCfg: HubConfig = { serverUrl: 'https://hub-a.invalid', token: 'tok-b', networkId: 'net-1' };
    const targetNode: HubNode = { node_id: 'n-lock-1', alias: 'n1', managed: 'none', adoption: null };
    const otherNode: HubNode = { node_id: 'n-lock-2', alias: 'n2', managed: 'none', adoption: null };
    const scope = adoptScopeKey(scopeCfg, targetNode.node_id);

    // 3a. Delayed submit: double-click in original window AND close/reopen mid-flight both locked → strictly 1 submit
    let submitCalls = 0;
    let resolveDelayed!: (v: { ok: boolean; request_id?: string; error?: string }) => void;
    const delayedPromise = submitAdoptOperation(
      scopeCfg,
      targetNode,
      { kind: 'adopt', daemonNodeId: 'd1', workdir: '/work' },
      {
        adoptKnownNode: () => {
          submitCalls++;
          return new Promise(r => { resolveDelayed = r; });
        },
      },
    );
    ck('#6152 DoD3a: in-flight submit enters submitting phase in scoped store', getAdoptOp(scope)?.phase === 'submitting');
    const dupSameWin = await submitAdoptOperation(scopeCfg, targetNode, { kind: 'adopt', daemonNodeId: 'd1', workdir: '/work' }, { adoptKnownNode: async () => { submitCalls++; return { ok: true, request_id: 'dup' }; } });
    // Simulated close & reopen: new component reads scoped store via getAdoptOp(scope)
    const reopenedViewMidFlight = resolveAdoptSetupView({ embedded: true, expanded: true, opPhase: getAdoptOp(scope)?.phase ?? null, list: singleList, selectedDaemonId: 'd1', path: '/work', busy: false });
    const dupAfterReopen = await submitAdoptOperation(scopeCfg, targetNode, { kind: 'adopt', daemonNodeId: 'd1', workdir: '/work' }, { adoptKnownNode: async () => { submitCalls++; return { ok: true, request_id: 'dup2' }; } });
    ck('#6152 DoD3a: duplicate click and close+reopen mid-flight stay locked with strictly 1 submit',
      dupSameWin.status === 'locked' && dupAfterReopen.status === 'locked' && submitCalls === 1
      && reopenedViewMidFlight.phase === 'pending' && !reopenedViewMidFlight.showSubmitButton && !reopenedViewMidFlight.showPathInput);

    // Scope isolation: another network / account / node is unaffected
    ck('#6152 DoD3a: lock is isolated by (serverUrl, token, network_id, node_id)',
      getAdoptOp(adoptScopeKey(otherNetCfg, targetNode.node_id)) === null
      && getAdoptOp(adoptScopeKey(otherAccCfg, targetNode.node_id)) === null
      && getAdoptOp(adoptScopeKey(scopeCfg, otherNode.node_id)) === null);

    // Delayed receipt arrives after modal closed → transitions cleanly to pending with request_id
    resolveDelayed({ ok: true, request_id: 'req-delayed-1' });
    const delayedRes = await delayedPromise;
    const opAfterReceipt = getAdoptOp(scope);
    ck('#6152 DoD3a: late receipt transitions store to pending for reopened modal to resume polling',
      delayedRes.status === 'pending' && opAfterReceipt?.phase === 'pending' && opAfterReceipt.requestId === 'req-delayed-1');

    // Polling failure / timeout transitions pending -> uncertain WITHOUT releasing lock
    markAdoptOpUncertain(scope, opAfterReceipt!.opId, opAfterReceipt!.requestId);
    const uncertainView = resolveAdoptSetupView({ embedded: true, expanded: true, opPhase: getAdoptOp(scope)?.phase ?? null, list: singleList, selectedDaemonId: 'd1', path: '/work', busy: false });
    const dupDuringUncertain = await submitAdoptOperation(scopeCfg, targetNode, { kind: 'adopt', daemonNodeId: 'd1', workdir: '/work' }, { adoptKnownNode: async () => { submitCalls++; return { ok: true, request_id: 'dup3' }; } });
    ck('#6152 DoD3b: uncertain keeps lock held, hides submit/input, exposes only refresh status',
      getAdoptOp(scope)?.phase === 'uncertain'
      && uncertainView.phase === 'uncertain' && !uncertainView.showSubmitButton && !uncertainView.showPathInput && uncertainView.showRefreshStatusButton && !uncertainView.canSubmit
      && dupDuringUncertain.status === 'locked' && submitCalls === 1);

    // Refresh while still offline -> stays uncertain (lock NOT released)
    const stillUnconfirmed = await recheckUncertainAdoptOp(scopeCfg, targetNode.node_id, {
      fetchNodeLifecycleRequest: async () => { throw new Error('network_down'); },
    });
    ck('#6152 DoD3b: failed status refresh keeps uncertain lock held',
      stillUnconfirmed.status === 'still_uncertain' && getAdoptOp(scope)?.phase === 'uncertain');

    // Refresh confirms active -> clears lock and reports success
    const confirmedActive = await recheckUncertainAdoptOp(scopeCfg, targetNode.node_id, {
      fetchNodeLifecycleRequest: async () => ({ kind: 'adopt', request_id: 'req-delayed-1', node_id: targetNode.node_id, status: 'active', error: null }),
    });
    ck('#6152 DoD3b: confirmed active clears uncertain lock cleanly',
      confirmedActive.status === 'success' && getAdoptOp(scope) === null);

    // 3c. Dropped receipt (no request_id) -> uncertain, persists across reopen, refresh recovers pending or clears on confirmed none
    let dropCalls = 0;
    const dropped = await submitAdoptOperation(scopeCfg, targetNode, { kind: 'adopt', daemonNodeId: 'd1', workdir: '/work' }, {
      adoptKnownNode: async () => { dropCalls++; return { ok: true }; },
    });
    const dupAfterDrop = await submitAdoptOperation(scopeCfg, targetNode, { kind: 'adopt', daemonNodeId: 'd1', workdir: '/work' }, {
      adoptKnownNode: async () => { dropCalls++; return { ok: true, request_id: 'bad' }; },
    });
    ck('#6152 DoD3c: dropped receipt locks in uncertain across reopen with strictly 1 submit',
      dropped.status === 'uncertain' && dupAfterDrop.status === 'locked' && dropCalls === 1 && getAdoptOp(scope)?.phase === 'uncertain');

    const recoveredPending = await recheckUncertainAdoptOp(scopeCfg, targetNode.node_id, {
      fetchHubNodes: async () => ({
        ok: true,
        nodes: [{ ...targetNode, adoption: { request_id: 'req-hub-found', daemon_node_id: 'd1', status: 'pending', error: null } }],
      } as any),
    });
    ck('#6152 DoD3c: status refresh recovers Hub pending request_id and resumes polling',
      recoveredPending.status === 'pending' && getAdoptOp(scope)?.phase === 'pending' && getAdoptOp(scope)?.requestId === 'req-hub-found');

    // Reopen with node.adoption.status === 'pending' syncs cleanly into store
    resetAdoptOpStoreForTest();
    const synced = syncAdoptOpFromNode(scope, { ...targetNode, adoption: { request_id: 'req-reopen', daemon_node_id: 'd1', status: 'pending', error: null } });
    ck('#6152 DoD3c: reopen with Hub pending node syncs pending lock', synced?.phase === 'pending' && synced.requestId === 'req-reopen');

    // 3d. Real adoptKnownNode transport/5xx/missing-receipt -> uncertain (never releases lock); explicit refusal -> refused (releases lock)
    const prevFetch = globalThis.fetch;
    try {
      resetAdoptOpStoreForTest();
      globalThis.fetch = async () => { throw new Error('network reset'); };
      const netErr = await submitAdoptOperation(scopeCfg, targetNode, { kind: 'adopt', daemonNodeId: 'd1', workdir: '/work' });
      ck('#6152 DoD3d: real adoptKnownNode network error enters uncertain lock', netErr.status === 'uncertain' && getAdoptOp(scope)?.phase === 'uncertain');

      resetAdoptOpStoreForTest();
      globalThis.fetch = async () => new Response('Bad Gateway', { status: 502 });
      const http502 = await submitAdoptOperation(scopeCfg, targetNode, { kind: 'adopt', daemonNodeId: 'd1', workdir: '/work' });
      ck('#6152 DoD3d: real adoptKnownNode HTTP 502 enters uncertain lock', http502.status === 'uncertain' && getAdoptOp(scope)?.phase === 'uncertain');

      resetAdoptOpStoreForTest();
      globalThis.fetch = async () => new Response(JSON.stringify({ result: { content: [{ text: JSON.stringify({ ok: true }) }] } }));
      const noReqId = await submitAdoptOperation(scopeCfg, targetNode, { kind: 'adopt', daemonNodeId: 'd1', workdir: '/work' });
      ck('#6152 DoD3d: real adoptKnownNode missing request_id enters uncertain lock', noReqId.status === 'uncertain' && getAdoptOp(scope)?.phase === 'uncertain');

      resetAdoptOpStoreForTest();
      globalThis.fetch = async () => new Response(JSON.stringify({ result: { content: [{ text: JSON.stringify({ ok: false, error: 'daemon_offline' }) }] } }));
      const explicitRefusal = await submitAdoptOperation(scopeCfg, targetNode, { kind: 'adopt', daemonNodeId: 'd1', workdir: '/work' });
      ck('#6152 DoD3d: real adoptKnownNode explicit Hub refusal releases lock', explicitRefusal.status === 'refused' && getAdoptOp(scope) === null);
    } finally {
      globalThis.fetch = prevFetch;
      resetAdoptOpStoreForTest();
    }

    // 3e (#87909 Point A): Stale refused record A NEVER unlocks uncertain B (both with requestId and dropped receipt).
    {
      resetAdoptOpStoreForTest();
      const staleRefusedA: HubNode = {
        ...targetNode,
        adoption: { request_id: 'req-A', daemon_node_id: 'd1', status: 'refused', error: 'daemon_offline' },
      };
      let callsA1 = 0;
      const b1 = await submitAdoptOperation(scopeCfg, staleRefusedA, { kind: 'adopt', daemonNodeId: 'd1', workdir: '/work' }, {
        adoptKnownNode: async () => { callsA1++; return { ok: true, request_id: 'req-B1' }; },
      });
      ck('#6152 DoD3e: B1 submits once with req-B1 over prior refused A', b1.status === 'pending' && callsA1 === 1);
      markAdoptOpUncertain(scope, b1.status === 'pending' ? b1.opId : '', 'req-B1');
      // Reopen reads stale A refusal -> MUST stay uncertain; resubmit blocked (calls stay 1)
      syncAdoptOpFromNode(scope, staleRefusedA);
      const dupDuringStaleA1 = await submitAdoptOperation(scopeCfg, staleRefusedA, { kind: 'adopt', daemonNodeId: 'd1', workdir: '/work' }, {
        adoptKnownNode: async () => { callsA1++; return { ok: true, request_id: 'req-dup' }; },
      });
      const viewStaleA1 = resolveAdoptSetupView({ embedded: true, expanded: true, opPhase: getAdoptOp(scope)?.phase ?? null, list: singleList, selectedDaemonId: 'd1', path: '/work', busy: false });
      ck('#6152 DoD3e: stale refused A does not unlock uncertain B1 (known request_id); submit count stays 1',
        getAdoptOp(scope)?.phase === 'uncertain'
        && dupDuringStaleA1.status === 'locked'
        && callsA1 === 1
        && !viewStaleA1.showSubmitButton
        && viewStaleA1.showRefreshStatusButton);
      // Confirmed refusal of B1 itself (matching req-B1) unlocks cleanly
      syncAdoptOpFromNode(scope, { ...targetNode, adoption: { request_id: 'req-B1', daemon_node_id: 'd1', status: 'refused', error: 'workdir_not_found' } });
      ck('#6152 DoD3e: matching req-B1 refusal cleanly unlocks B1', getAdoptOp(scope) === null);

      // Receipt-less B2 over prior refused A
      resetAdoptOpStoreForTest();
      let callsA2 = 0;
      const b2 = await submitAdoptOperation(scopeCfg, staleRefusedA, { kind: 'adopt', daemonNodeId: 'd1', workdir: '/work' }, {
        adoptKnownNode: async () => { callsA2++; return { ok: true }; },
      });
      syncAdoptOpFromNode(scope, staleRefusedA);
      const refreshStaleA2 = await recheckUncertainAdoptOp(scopeCfg, targetNode.node_id, {
        fetchHubNodes: async () => ({ ok: true, nodes: [staleRefusedA] } as any),
      });
      const dupDuringStaleA2 = await submitAdoptOperation(scopeCfg, staleRefusedA, { kind: 'adopt', daemonNodeId: 'd1', workdir: '/work' }, {
        adoptKnownNode: async () => { callsA2++; return { ok: true, request_id: 'req-dup2' }; },
      });
      ck('#6152 DoD3e: stale refused A does not unlock receipt-less B2 on reopen or refresh; submit count stays 1',
        b2.status === 'uncertain'
        && refreshStaleA2.status === 'still_uncertain'
        && getAdoptOp(scope)?.phase === 'uncertain'
        && dupDuringStaleA2.status === 'locked'
        && callsA2 === 1);
      // Confirmed B2 active unlocks cleanly
      const confirmB2 = await recheckUncertainAdoptOp(scopeCfg, targetNode.node_id, {
        fetchHubNodes: async () => ({
          ok: true,
          nodes: [{ ...targetNode, managed: 'adopted', adoption: { request_id: 'req-B2', daemon_node_id: 'd1', status: 'active', error: null } }],
        } as any),
      });
      ck('#6152 DoD3e: confirmed B2 active unlocks cleanly with submit count still 1',
        confirmB2.status === 'success' && getAdoptOp(scope) === null && callsA2 === 1);
    }

    // 3f (#87909 Point B): Receipt-less start/stop NEVER unlocks on unchanged old state; unlocks only on confirmed target terminal state.
    {
      resetAdoptOpStoreForTest();
      const stoppedAdopted: HubNode = {
        ...targetNode,
        managed: 'adopted',
        lifecycle_state: 'stopped',
        adoption: { request_id: 'req-active', daemon_node_id: 'd1', status: 'active', error: null },
      };
      let startCalls = 0;
      const startDrop = await submitAdoptOperation(scopeCfg, stoppedAdopted, { kind: 'start' }, {
        runNodeLifecycleAction: async () => { startCalls++; return { ok: true }; },
      });
      syncAdoptOpFromNode(scope, stoppedAdopted);
      const refreshOldStopped = await recheckUncertainAdoptOp(scopeCfg, targetNode.node_id, {
        fetchHubNodes: async () => ({ ok: true, nodes: [stoppedAdopted] } as any),
      });
      const refreshStarting = await recheckUncertainAdoptOp(scopeCfg, targetNode.node_id, {
        fetchHubNodes: async () => ({ ok: true, nodes: [{ ...stoppedAdopted, lifecycle_state: 'starting' }] } as any),
      });
      const dupStart = await submitAdoptOperation(scopeCfg, stoppedAdopted, { kind: 'start' }, {
        runNodeLifecycleAction: async () => { startCalls++; return { ok: true, request_id: 'dup-start' }; },
      });
      ck('#6152 DoD3f: receipt-less start stays uncertain on stopped/starting and blocks duplicate submit',
        startDrop.status === 'uncertain'
        && refreshOldStopped.status === 'still_uncertain'
        && refreshStarting.status === 'still_uncertain'
        && getAdoptOp(scope)?.phase === 'uncertain'
        && dupStart.status === 'locked'
        && startCalls === 1);
      const confirmStarted = await recheckUncertainAdoptOp(scopeCfg, targetNode.node_id, {
        fetchHubNodes: async () => ({ ok: true, nodes: [{ ...stoppedAdopted, lifecycle_state: 'active' }] } as any),
      });
      ck('#6152 DoD3f: receipt-less start unlocks cleanly once Hub confirms active',
        confirmStarted.status === 'success' && getAdoptOp(scope) === null && startCalls === 1);

      // Receipt-less stop over active node
      resetAdoptOpStoreForTest();
      const runningAdopted: HubNode = { ...stoppedAdopted, lifecycle_state: 'active' };
      let stopCalls = 0;
      const stopDrop = await submitAdoptOperation(scopeCfg, runningAdopted, { kind: 'stop' }, {
        runNodeLifecycleAction: async () => { stopCalls++; return { ok: false, error: 'HTTP 502', uncertain: true }; },
      });
      syncAdoptOpFromNode(scope, runningAdopted);
      const refreshOldActive = await recheckUncertainAdoptOp(scopeCfg, targetNode.node_id, {
        fetchHubNodes: async () => ({ ok: true, nodes: [runningAdopted] } as any),
      });
      const refreshStopping = await recheckUncertainAdoptOp(scopeCfg, targetNode.node_id, {
        fetchHubNodes: async () => ({ ok: true, nodes: [{ ...runningAdopted, lifecycle_state: 'stopping' }] } as any),
      });
      const dupStop = await submitAdoptOperation(scopeCfg, runningAdopted, { kind: 'stop' }, {
        runNodeLifecycleAction: async () => { stopCalls++; return { ok: true, request_id: 'dup-stop' }; },
      });
      ck('#6152 DoD3f: receipt-less stop stays uncertain on active/stopping and blocks duplicate submit',
        stopDrop.status === 'uncertain'
        && refreshOldActive.status === 'still_uncertain'
        && refreshStopping.status === 'still_uncertain'
        && getAdoptOp(scope)?.phase === 'uncertain'
        && dupStop.status === 'locked'
        && stopCalls === 1);
      const confirmStopped = await recheckUncertainAdoptOp(scopeCfg, targetNode.node_id, {
        fetchHubNodes: async () => ({ ok: true, nodes: [{ ...runningAdopted, lifecycle_state: 'stopped' }] } as any),
      });
      ck('#6152 DoD3f: receipt-less stop unlocks cleanly once Hub confirms stopped',
        confirmStopped.status === 'success' && getAdoptOp(scope) === null && stopCalls === 1);

      // #87924: Retrying start from prior `start_failed` with dropped receipt must stay locked on unchanged `start_failed`
      resetAdoptOpStoreForTest();
      const priorStartFailed: HubNode = { ...stoppedAdopted, lifecycle_state: 'start_failed' };
      let retryStartCalls = 0;
      const retryStartDrop = await submitAdoptOperation(scopeCfg, priorStartFailed, { kind: 'start' }, {
        runNodeLifecycleAction: async () => { retryStartCalls++; return { ok: true }; },
      });
      syncAdoptOpFromNode(scope, priorStartFailed);
      const refreshSameStartFailed = await recheckUncertainAdoptOp(scopeCfg, targetNode.node_id, {
        fetchHubNodes: async () => ({ ok: true, nodes: [priorStartFailed] } as any),
      });
      const dupRetryStart = await submitAdoptOperation(scopeCfg, priorStartFailed, { kind: 'start' }, {
        runNodeLifecycleAction: async () => { retryStartCalls++; return { ok: true, request_id: 'dup-retry-start' }; },
      });
      ck('#6152 DoD3f: start_failed retry with dropped receipt stays uncertain on unchanged start_failed (count=1)',
        retryStartDrop.status === 'uncertain'
        && refreshSameStartFailed.status === 'still_uncertain'
        && getAdoptOp(scope)?.phase === 'uncertain'
        && dupRetryStart.status === 'locked'
        && retryStartCalls === 1);
      // After observing in-flight `starting`, a subsequent `start_failed` confirms this new request failed and unlocks
      const seenStarting = await recheckUncertainAdoptOp(scopeCfg, targetNode.node_id, {
        fetchHubNodes: async () => ({ ok: true, nodes: [{ ...priorStartFailed, lifecycle_state: 'starting' }] } as any),
      });
      const confirmedNewStartFailed = await recheckUncertainAdoptOp(scopeCfg, targetNode.node_id, {
        fetchHubNodes: async () => ({ ok: true, nodes: [priorStartFailed] } as any),
      });
      ck('#6152 DoD3f: start_failed retry unlocks after observing starting -> start_failed (count=1)',
        seenStarting.status === 'still_uncertain'
        && confirmedNewStartFailed.status === 'failed'
        && getAdoptOp(scope) === null
        && retryStartCalls === 1);

      // #87924: Retrying stop from prior `stop_failed` with dropped receipt must stay locked on unchanged `stop_failed`
      resetAdoptOpStoreForTest();
      const priorStopFailed: HubNode = { ...stoppedAdopted, lifecycle_state: 'stop_failed' };
      let retryStopCalls = 0;
      const retryStopDrop = await submitAdoptOperation(scopeCfg, priorStopFailed, { kind: 'stop' }, {
        runNodeLifecycleAction: async () => { retryStopCalls++; return { ok: false, error: 'HTTP 502', uncertain: true }; },
      });
      syncAdoptOpFromNode(scope, priorStopFailed);
      const refreshSameStopFailed = await recheckUncertainAdoptOp(scopeCfg, targetNode.node_id, {
        fetchHubNodes: async () => ({ ok: true, nodes: [priorStopFailed] } as any),
      });
      const dupRetryStop = await submitAdoptOperation(scopeCfg, priorStopFailed, { kind: 'stop' }, {
        runNodeLifecycleAction: async () => { retryStopCalls++; return { ok: true, request_id: 'dup-retry-stop' }; },
      });
      ck('#6152 DoD3f: stop_failed retry with dropped receipt stays uncertain on unchanged stop_failed (count=1)',
        retryStopDrop.status === 'uncertain'
        && refreshSameStopFailed.status === 'still_uncertain'
        && getAdoptOp(scope)?.phase === 'uncertain'
        && dupRetryStop.status === 'locked'
        && retryStopCalls === 1);
      // After observing in-flight `stopping`, a subsequent `stop_failed` confirms this new request failed and unlocks
      const seenStopping = await recheckUncertainAdoptOp(scopeCfg, targetNode.node_id, {
        fetchHubNodes: async () => ({ ok: true, nodes: [{ ...priorStopFailed, lifecycle_state: 'stopping' }] } as any),
      });
      const confirmedNewStopFailed = await recheckUncertainAdoptOp(scopeCfg, targetNode.node_id, {
        fetchHubNodes: async () => ({ ok: true, nodes: [priorStopFailed] } as any),
      });
      ck('#6152 DoD3f: stop_failed retry unlocks after observing stopping -> stop_failed (count=1)',
        seenStopping.status === 'still_uncertain'
        && confirmedNewStopFailed.status === 'failed'
        && getAdoptOp(scope) === null
        && retryStopCalls === 1);
      resetAdoptOpStoreForTest();
    }
  }

  // DoD 4: Standalone detail collapsed/expanded + adopted start/stop + zh/en copy
  const standaloneCollapsed = resolveAdoptSetupView({ embedded: false, expanded: false, hasPending: false, list: singleList, selectedDaemonId: 'd1', path: '/work', busy: false });
  const standaloneExpanded = resolveAdoptSetupView({ embedded: false, expanded: true, hasPending: false, list: singleList, selectedDaemonId: 'd1', path: '/work', busy: false });
  ck('#6152 DoD4: standalone toggles cleanly between entry and expanded form with single collapse button',
    standaloneCollapsed.phase === 'collapsed' && standaloneCollapsed.showEntryButton && !standaloneCollapsed.showPathInput && !standaloneCollapsed.showCollapseButton
    && standaloneExpanded.phase === 'ready' && !standaloneExpanded.showEntryButton && standaloneExpanded.showPathInput && standaloneExpanded.showCollapseButton);

  setLanguagePreference('zh');
  ck('#6152 DoD4: zh copy uses plain hosting terms per spec #87853',
    tr('chat.forkAdoptHint') === '先给原节点启用托管，确认后再选择 Fork 方式。'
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

  // DoD 5: Theme tokens, >=44x44 touch targets, focus ring, live region, ellipsis + 5 themes × light/dark WCAG contrast
  ck('#6152 DoD5: dynamic onThemeChange styles, hairline card border, >=44x44 buttons, focusRing, live region, ellipsis',
    src.includes('onThemeChange(')
    && src.includes('StyleSheet.hairlineWidth')
    && src.includes('borderRadius: radius.surface')
    && src.includes('minHeight: 44')
    && src.includes('minWidth: 44')
    && src.includes('focused && s.focusRing')
    && src.includes('accessibilityLiveRegion="polite"')
    && src.includes('ellipsizeMode="middle"'));

  const NEUTRAL_BASE = {
    light: { bg: '#f6f7f9', card: '#ffffff', subtleFill: '#f0f1f3', text: '#1d2026', textSecondary: '#5d6470', failed: '#dc2626', accent: ACCENT.light.accent, onAccent: ACCENT.light.onAccent, tonalBg: ACCENT.light.tonalBg },
    dark: { bg: '#111113', card: '#18181b', subtleFill: '#1e1e22', text: '#ededef', textSecondary: '#a1a1aa', failed: '#ef4444', accent: ACCENT.dark.accent, onAccent: ACCENT.dark.onAccent, tonalBg: ACCENT.dark.tonalBg },
  };
  for (const styleId of THEME_STYLE_IDS) {
    for (const mode of ['light', 'dark'] as const) {
      const pal = styleId === 'neutral' ? NEUTRAL_BASE[mode] : { ...NEUTRAL_BASE[mode], ...THEME_STYLE_OVERRIDES[styleId][mode] };
      const bodyOnCard = contrastRatio(pal.text, pal.card);
      const secOnCard = contrastRatio(pal.textSecondary, pal.card);
      const secOnBg = contrastRatio(pal.textSecondary, pal.bg);
      const priBtn = contrastRatio(pal.onAccent, pal.accent);
      const secBtn = contrastRatio(pal.text, pal.subtleFill);
      const choiceSel = contrastRatio(pal.accent, pal.tonalBg);
      const errOnCard = contrastRatio(pal.failed, pal.card);
      const closeIcon = contrastRatio(pal.textSecondary, pal.card);
      ck(
        `#6152 DoD5 WCAG ${styleId}/${mode}: body=${bodyOnCard.toFixed(2)} sec=${secOnCard.toFixed(2)} pri=${priBtn.toFixed(2)} secBtn=${secBtn.toFixed(2)} choice=${choiceSel.toFixed(2)} err=${errOnCard.toFixed(2)} icon=${closeIcon.toFixed(2)}`,
        bodyOnCard >= 4.5 && secOnCard >= 4.5 && secOnBg >= 4.5 && priBtn >= 4.5 && secBtn >= 4.5 && choiceSel >= 4.5 && errOnCard >= 4.5 && closeIcon >= 3.0,
      );
    }
  }
}
console.log(`${p}/${t}`);
