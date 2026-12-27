import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { mock } from 'bun:test';
import { createElement as h } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import type { HubConfig } from './api';
import { initialLive, type LiveView } from './call-session';
import { setLanguagePreference, t } from './i18n';
import './i18n-call';
import './i18n-studio';
import { StudioAppearance } from './studio-appearance';
import { studioPalette } from './studio-palette';
import type { StudioExternalSnapshot, StudioMember } from './studio-model';
import {
  INITIAL_STUDIO_CALL_STATE,
  buildStudioCallScopedConfig,
  canCallStudioNode,
  confirmSwitchStudioCall,
  dialStudioNode,
  dismissStudioCall,
  hangupStudioNode,
  redialStudioNode,
  reportStudioCallStatus,
  resolveStudioCallIntent,
  resolveStudioCallPhase,
  resolveStudioCallReportedStatus,
  resolveStudioCallVoiceActivity,
  shouldAutoStartStudioCall,
  studioCallDirectory,
  type StudioCallStage,
} from './studio-node-call';

let passed = 0;
let total = 0;
const ck = (name: string, cond: boolean, detail = '') => {
  total++;
  if (cond) {
    passed++;
    console.log(`PASS: ${name}`);
  } else {
    console.log(`FAIL: ${name}${detail ? ` (${detail})` : ''}`);
  }
};

const mkMember = (overrides: Partial<StudioMember> = {}): StudioMember => ({
  nodeId: 'n_1',
  alias: 'worker-alpha',
  displayName: '研发一号',
  status: 'online',
  departmentId: 'dept_rd',
  runtime: 'codex-app-server',
  model: 'gpt-5',
  progressPct: 0,
  code: 'DE-001',
  avatarUrl: null,
  ...overrides,
});

const baseCfg: HubConfig = {
  serverUrl: 'https://hub.example.com',
  token: 'tok_demo',
  username: 'admin',
  profileId: 'prof_1',
  networkId: 'net_default',
};

// ── 1. Eligibility guards (canCallStudioNode) ───────────────────────────────
{
  const aliases = new Map<string, string>([
    ['n_1', 'worker-alpha'],
    ['n_2', 'worker-beta'],
  ]);
  const online = mkMember({ nodeId: 'n_1', status: 'online' });
  const working = mkMember({ nodeId: 'n_2', alias: 'worker-beta', status: 'working' });
  const offline = mkMember({ nodeId: 'n_1', status: 'offline' });
  const unmapped = mkMember({ nodeId: 'n_missing', status: 'online' });
  const extSnap: StudioExternalSnapshot = { source: 'external', adapterId: 'mes', events: [] };

  ck('online member with unique alias is callable', canCallStudioNode(online, aliases, null) === true);
  ck('working member with unique alias is callable', canCallStudioNode(working, aliases, null) === true);
  ck('offline member is NOT callable', canCallStudioNode(offline, aliases, null) === false);
  ck('member missing from chatAliases is NOT callable', canCallStudioNode(unmapped, aliases, null) === false);
  ck('external read-only snapshot blocks calling', canCallStudioNode(online, aliases, extSnap) === false);

  const dupAliases = new Map<string, string>([
    ['n_1', 'same-alias'],
    ['n_2', 'same-alias'],
  ]);
  ck('duplicate/ambiguous alias in chatAliases is NOT callable', canCallStudioNode(online, dupAliases, null) === false);
}

// The launcher must never offer somebody the call controller would reject.
{
  const members = [
    mkMember(), mkMember({ nodeId: 'n_2', status: 'working', alias: 'team-B' }),
    mkMember({ nodeId: 'n_3', status: 'idle', alias: 'other' }),
    mkMember({ nodeId: 'n_4', status: 'offline' }), mkMember({ nodeId: 'missing' }),
    mkMember({ nodeId: 'duplicate' }), mkMember({ nodeId: 'blank' }),
  ];
  const aliases = new Map([
    ['n_1', 'worker-alpha'], ['n_2', 'team-B'], ['n_3', 'other'], ['n_4', 'offline'],
    ['duplicate', ' collision '], ['outside-team', 'collision'], ['blank', '  '],
  ]);
  const teams = new Map([['dept_rd', '研发部']]);
  const rows = studioCallDirectory(members, aliases, teams, 'n_3');
  assert.deepEqual(rows.map(row => row.member.nodeId), ['n_3', 'n_2', 'n_1']);
  assert.deepEqual(rows.map(r => r.member.nodeId).sort(),
    members.filter(m => canCallStudioNode(m, aliases)).map(m => m.nodeId).sort());
  assert.ok(rows[1].search.includes('team-b') && rows[1].search.includes('研发部') && rows[1].search.includes('de-001'));
  assert.ok(rows[1].detail.includes('team-B'), 'disambiguate people with the same display name');
  assert.equal(studioCallDirectory(members, new Map(), teams, null).length, 0);
  assert.equal(studioCallDirectory(members, aliases, teams, null)[0].member.nodeId, 'n_2');
}

// ── 2. Network scope isolation (buildStudioCallScopedConfig) ────────────────
{
  const scoped = buildStudioCallScopedConfig(baseCfg, 'net_studio_resolved');
  ck('resolvedNetworkId overrides stale cfg.networkId', scoped.networkId === 'net_studio_resolved' && scoped.token === baseCfg.token && scoped.serverUrl === baseCfg.serverUrl);
  const fallback = buildStudioCallScopedConfig(baseCfg, null);
  ck('null resolvedNetworkId preserves cfg.networkId', fallback.networkId === 'net_default');
}

// ── 3. Explicit 3-phase mapping (resolveStudioCallPhase) ────────────────────
{
  for (const s of ['checking', 'ready', 'connecting'] as StudioCallStage[]) {
    const res = resolveStudioCallPhase(s, 0, null);
    ck(`stage=${s} maps to calling without error`, res.phase === 'calling' && res.error === null);
  }
  const liveNoSince = resolveStudioCallPhase('live', 0, null);
  ck('stage=live with since=0 stays calling (never fakes connected)', liveNoSince.phase === 'calling' && liveNoSince.error === null);

  const liveConnected = resolveStudioCallPhase('live', Date.now() - 5000, null);
  ck('stage=live with since>0 maps to connected', liveConnected.phase === 'connected' && liveConnected.error === null);

  for (const errStage of ['needAsr', 'inUse', 'targetError', 'unsupported', 'closed', 'grokLost', 'grokDenied', 'grokLimited'] as StudioCallStage[]) {
    const res = resolveStudioCallPhase(errStage, 0, null);
    ck(`recoverable error stage=${errStage} maps to calling + error`, res.phase === 'calling' && res.error === errStage);
  }

  const ended = resolveStudioCallPhase('live', 12345, { durationMs: 42_000, endedAt: 54345, outcome: { nodeId: 'n_1', taskId: 't_1', state: 'working' } });
  ck('ended snapshot always resolves to ended phase', ended.phase === 'ended' && ended.error === null);
}

// ── 4. Auto-start once-per-callSeq guard (shouldAutoStartStudioCall) ────────
{
  ck('ready + fresh callSeq triggers auto-start', shouldAutoStartStudioCall('ready', 0, 1) === true);
  ck('same callSeq already started does NOT re-trigger', shouldAutoStartStudioCall('ready', 1, 1) === false);
  ck('non-ready stages never auto-start', (
    !shouldAutoStartStudioCall('checking', 0, 1)
    && !shouldAutoStartStudioCall('connecting', 0, 1)
    && !shouldAutoStartStudioCall('live', 0, 1)
    && !shouldAutoStartStudioCall('needAsr', 0, 1)
  ));
  ck('incremented callSeq after switch/redial auto-starts again', shouldAutoStartStudioCall('ready', 1, 2) === true);
}

// ── 5. Controller transitions & cross-node callSeq isolation ────────────────
{
  const aliases = new Map<string, string>([
    ['n_1', 'worker-alpha'],
    ['n_2', 'worker-beta'],
  ]);
  const m1 = mkMember({ nodeId: 'n_1', alias: 'worker-alpha', displayName: '研发一号' });
  const m2 = mkMember({ nodeId: 'n_2', alias: 'worker-beta', displayName: '测试二号' });
  const mOffline = mkMember({ nodeId: 'n_1', status: 'offline' });

  const s1 = dialStudioNode(INITIAL_STUDIO_CALL_STATE, {
    member: m1,
    chatAliases: aliases,
    externalSnapshot: null,
    resolvedNetworkId: 'net_team_a',
    departmentName: '客户端团队',
    cfgNetworkId: baseCfg.networkId,
  });
  ck('dialStudioNode activates call with callSeq=1 and resolved networkId', (
    s1.active === true
    && s1.callSeq === 1
    && s1.target?.nodeId === 'n_1'
    && s1.target?.alias === 'worker-alpha'
    && s1.target?.networkId === 'net_team_a'
    && s1.ended === null
  ));

  const sBlocked = dialStudioNode(s1, {
    member: mOffline,
    chatAliases: aliases,
    externalSnapshot: null,
    resolvedNetworkId: 'net_team_a',
  });
  ck('dialStudioNode refuses offline member without disturbing active call', sBlocked === s1);

  const s2 = dialStudioNode(s1, {
    member: m2,
    chatAliases: aliases,
    externalSnapshot: null,
    resolvedNetworkId: 'net_team_a',
    departmentName: '测试团队',
  });
  ck('switching target increments callSeq for strict unmount/remount lock isolation', (
    s2.active === true
    && s2.callSeq === 2
    && s2.target?.nodeId === 'n_2'
    && s2.target?.alias === 'worker-beta'
    && s2.ended === null
  ));

  const s3 = hangupStudioNode(s2, {
    since: 100_000,
    now: 165_000,
    outcome: { nodeId: 'n_2', taskId: 'task_99', state: 'reply' },
  });
  ck('hangupStudioNode transitions to ended with duration and outcome preserved', (
    s3.active === false
    && s3.target?.nodeId === 'n_2'
    && s3.ended?.durationMs === 65_000
    && s3.ended?.outcome?.state === 'reply'
  ));

  const s4 = redialStudioNode(s3);
  ck('redialStudioNode increments callSeq and clears ended snapshot', (
    s4.active === true
    && s4.callSeq === 3
    && s4.target?.nodeId === 'n_2'
    && s4.ended === null
  ));

  const s5 = dismissStudioCall(s4);
  ck('dismissStudioCall clears target/ended while preserving monotonic callSeq', (
    s5.active === false
    && s5.target === null
    && s5.ended === null
    && s5.callSeq === 3
  ));

  // #6851 — Same-node redial guard & cross-node switch confirmation guard
  const sameDialDirect = dialStudioNode(s1, {
    member: m1,
    chatAliases: aliases,
    externalSnapshot: null,
    resolvedNetworkId: 'net_team_a',
    departmentName: '客户端团队',
    cfgNetworkId: baseCfg.networkId,
  });
  ck('#6851 dialStudioNode on already-active same node keeps callSeq unchanged (no remount / no double start)', (
    sameDialDirect === s1
    && sameDialDirect.callSeq === 1
    && shouldAutoStartStudioCall('ready', 1, sameDialDirect.callSeq) === false
  ));

  const sameIntent = resolveStudioCallIntent(s1, {
    member: m1,
    chatAliases: aliases,
    externalSnapshot: null,
    resolvedNetworkId: 'net_team_a',
    departmentName: '客户端团队',
    cfgNetworkId: baseCfg.networkId,
  });
  ck('#6851 clicking active same node resolves to focus without incrementing callSeq', (
    sameIntent.kind === 'focus'
    && sameIntent.current.nodeId === 'n_1'
  ));

  const switchIntent = resolveStudioCallIntent(s1, {
    member: m2,
    chatAliases: aliases,
    externalSnapshot: null,
    resolvedNetworkId: 'net_team_a',
    departmentName: '测试团队',
    cfgNetworkId: baseCfg.networkId,
  });
  ck('#6851 clicking different node while in call requests confirmSwitch without interrupting current call A', (
    switchIntent.kind === 'confirmSwitch'
    && switchIntent.current.nodeId === 'n_1'
    && switchIntent.next.nodeId === 'n_2'
    && switchIntent.next.displayName === '测试二号'
    && s1.active === true
    && s1.callSeq === 1
  ));

  const switched = switchIntent.kind === 'confirmSwitch'
    ? confirmSwitchStudioCall(s1, switchIntent.next)
    : s1;
  ck('#6851 confirming switch transitions cleanly from A to B with incremented callSeq', (
    switched.active === true
    && switched.callSeq === 2
    && switched.target?.nodeId === 'n_2'
    && switched.ended === null
  ));

  const blockedIntent = resolveStudioCallIntent(s1, {
    member: mOffline,
    chatAliases: aliases,
    externalSnapshot: null,
    resolvedNetworkId: 'net_team_a',
  });
  ck('#6851 clicking offline node while in call returns blocked without interrupting A', blockedIntent.kind === 'blocked');

  const endedA = hangupStudioNode(s1, { since: 1000, now: 31_000 });
  const redialSameAfterEnd = resolveStudioCallIntent(endedA, {
    member: m1,
    chatAliases: aliases,
    externalSnapshot: null,
    resolvedNetworkId: 'net_team_a',
  });
  const dialOtherAfterEnd = resolveStudioCallIntent(endedA, {
    member: m2,
    chatAliases: aliases,
    externalSnapshot: null,
    resolvedNetworkId: 'net_team_a',
  });
  ck('#6851 after hangup, clicking same or different node dials immediately without switch dialog', (
    redialSameAfterEnd.kind === 'dial' && redialSameAfterEnd.nextState.callSeq === 2 && redialSameAfterEnd.nextState.target?.nodeId === 'n_1'
    && dialOtherAfterEnd.kind === 'dial' && dialOtherAfterEnd.nextState.callSeq === 2 && dialOtherAfterEnd.nextState.target?.nodeId === 'n_2'
  ));

  // #6852 — Status truth sync by callSeq (dialing / connected / failed / ended) & stale callSeq drop
  ck('#6852 dialStudioNode starts in dialing (never connected prematurely)', s1.status === 'dialing');
  ck('#6852 resolveStudioCallReportedStatus maps stages accurately without fake connected', (
    resolveStudioCallReportedStatus('checking', 0, null) === 'dialing'
    && resolveStudioCallReportedStatus('connecting', 0, null) === 'dialing'
    && resolveStudioCallReportedStatus('live', 0, null) === 'dialing'
    && resolveStudioCallReportedStatus('live', 12345, null) === 'connected'
    && resolveStudioCallReportedStatus('needAsr', 0, null) === 'failed'
    && resolveStudioCallReportedStatus('targetError', 0, null) === 'failed'
    && resolveStudioCallReportedStatus('live', 12345, { durationMs: 5000, endedAt: 17345 }) === 'ended'
  ));

  const s1Connected = reportStudioCallStatus(s1, 1, 'connected');
  ck('#6852 matching callSeq transitions dialing -> connected', s1Connected.status === 'connected' && s1Connected.callSeq === 1);

  const s1Failed = reportStudioCallStatus(s1, 1, 'failed');
  ck('#6852 matching callSeq transitions dialing -> failed', s1Failed.status === 'failed' && s1Failed.active === true);

  const retryFailedIntent = resolveStudioCallIntent(s1Failed, {
    member: m1,
    chatAliases: aliases,
    externalSnapshot: null,
    resolvedNetworkId: 'net_team_a',
  });
  ck('#6852 clicking same node in failed status retries immediately with incremented callSeq and dialing status', (
    retryFailedIntent.kind === 'dial'
    && retryFailedIntent.nextState.callSeq === 2
    && retryFailedIntent.nextState.status === 'dialing'
    && retryFailedIntent.nextState.target?.nodeId === 'n_1'
  ));

  const s2Dialing = confirmSwitchStudioCall(s1Connected, {
    nodeId: 'n_2', alias: 'worker-beta', displayName: '测试二号', networkId: 'net_team_a',
  });
  const afterStaleFailed = reportStudioCallStatus(s2Dialing, 1, 'failed');
  const afterStaleConnected = reportStudioCallStatus(s2Dialing, 1, 'connected');
  const afterStaleHangup = hangupStudioNode(s2Dialing, { callSeq: 1, since: 1000, now: 2000 });
  ck('#6852 stale callSeq callbacks (failed/connected/hangup) are strictly dropped without polluting next call', (
    s2Dialing.callSeq === 2 && s2Dialing.status === 'dialing'
    && afterStaleFailed === s2Dialing
    && afterStaleConnected === s2Dialing
    && afterStaleHangup === s2Dialing
  ));
}

// ── 6. Voice sub-state activity mapping ─────────────────────────────────────
{
  const muted = resolveStudioCallVoiceActivity({ ...initialLive, since: 1, muted: true });
  ck('muted maps to muted state', muted.activity === 'muted');
  const speaking = resolveStudioCallVoiceActivity({ ...initialLive, since: 1, output: 'speaking', caption: '正在播报结果' });
  ck('speaking output maps to speaking + caption summary', speaking.activity === 'speaking' && speaking.summary === '正在播报结果');
  const thinking = resolveStudioCallVoiceActivity({ ...initialLive, since: 1, thinking: true, lastHeard: '帮我看下 CI' });
  ck('thinking maps to thinking + lastHeard summary', thinking.activity === 'thinking' && thinking.summary === '帮我看下 CI');
  const recognizing = resolveStudioCallVoiceActivity({ ...initialLive, since: 1, input: 'recognizing', heard: '测试语音' });
  ck('recognizing maps to recognizing + heard summary', recognizing.activity === 'recognizing' && recognizing.summary === '测试语音');
}

// ── 7. StudioNodeCallPanel rendering across phases & both palettes ──────────
function host({ children, testID, accessibilityLabel, style }: any) {
  const props: Record<string, string> = {};
  if (testID) props['data-testid'] = testID;
  if (style?.flexDirection) props['data-direction'] = style.flexDirection;
  if (accessibilityLabel) props['aria-label'] = accessibilityLabel;
  return h('div', Object.keys(props).length ? props : null, typeof children === 'function' ? children({ pressed: false, hovered: false, focused: false }) : children ?? null);
}
mock.module('react-native', () => ({
  Platform: { OS: 'web' },
  View: host,
  Pressable: host,
  ActivityIndicator: host,
}));
mock.module('./ui-text', () => ({ Text: host }));
mock.module('./DialogFrame', () => ({ default: host }));
mock.module('./icons', () => ({ Ionicons: ({ name }: any) => h('span', { 'data-icon': name }) }));
mock.module('./StudioPersonMark', () => ({ StudioPersonMark: ({ alias }: any) => h('span', { 'data-mark': alias }) }));
mock.module('./useAgentCall', () => ({ useAgentCall: () => { throw new Error('useCallHook override expected in test'); } }));

const { StudioNodeCallPanel } = await import('./StudioNodeCallPanel');

function makeMockCallHook(stage: StudioCallStage, live: Partial<LiveView> = {}, level = 0) {
  let calls = 0;
  const hook = () => {
    calls++;
    return {
      stage,
      live: { ...initialLive, ...live },
      level,
      nodeId: 'n_1',
      speech: null,
      session: { mute: () => {} } as any,
      start: async () => {},
      end: () => {},
      retry: () => {},
      settings: () => {},
      edit: () => {},
    };
  };
  return { hook, count: () => calls };
}

setLanguagePreference('zh');

const activeState = dialStudioNode(INITIAL_STUDIO_CALL_STATE, {
  member: mkMember(),
  chatAliases: new Map([['n_1', 'worker-alpha']]),
  externalSnapshot: null,
  resolvedNetworkId: 'net_1',
  departmentName: '客户端团队',
});

for (const mode of ['dark', 'light'] as const) {
  // Calling phase
  const callingMock = makeMockCallHook('connecting');
  const callingHtml = renderToStaticMarkup(
    h(StudioAppearance.Provider, { value: studioPalette(mode) },
      h(StudioNodeCallPanel, {
        cfg: baseCfg,
        state: activeState,
        onHangup: () => {},
        onRedial: () => {},
        onClose: () => {},
        useCallHook: callingMock.hook as any,
      }),
    ),
  );
  ck(`${mode} calling renders panel, identity, calling badge, and hangup button`, (
    callingHtml.includes('studio-node-call-panel')
    && callingHtml.includes('研发一号')
    && callingHtml.includes('客户端团队')
    && callingHtml.includes('呼叫中…')
    && callingHtml.includes('studio-call-hangup')
  ));

  // Error sub-state (needAsr)
  const errMock = makeMockCallHook('needAsr');
  const errHtml = renderToStaticMarkup(
    h(StudioAppearance.Provider, { value: studioPalette(mode) },
      h(StudioNodeCallPanel, {
        cfg: baseCfg,
        state: activeState,
        onHangup: () => {},
        onRedial: () => {},
        onClose: () => {},
        useCallHook: errMock.hook as any,
      }),
    ),
  );
  ck(`${mode} needAsr renders error explanation + retry & close buttons`, (
    errHtml.includes('还没启用语音识别')
    && errHtml.includes('studio-call-retry')
    && errHtml.includes('studio-call-close')
  ));

  // Connected phase
  const liveMock = makeMockCallHook('live', { since: Date.now() - 75_000, heard: '请帮我核对 PR', muted: false }, 0.45);
  const liveHtml = renderToStaticMarkup(
    h(StudioAppearance.Provider, { value: studioPalette(mode) },
      h(StudioNodeCallPanel, {
        cfg: baseCfg,
        state: activeState,
        onHangup: () => {},
        onRedial: () => {},
        onClose: () => {},
        onOpenChat: () => {},
        useCallHook: liveMock.hook as any,
      }),
    ),
  );
  ck(`${mode} connected renders accessible call status, MM:SS timer, level meter, transcript, mute, chat, hangup`, (
    liveHtml.includes('通话中')
    && liveHtml.includes('studio-call-timer')
    && liveHtml.includes('01:15')
    && liveHtml.includes('studio-call-level')
    && liveHtml.includes('请帮我核对 PR')
    && liveHtml.includes('studio-call-mute')
    && liveHtml.includes('studio-call-chat')
    && liveHtml.includes('studio-call-hangup')
  ));
}

// Compact phone panels stack the controls below the identity so they cannot cover the timer.
for (const compact of [true, false]) {
  const live = makeMockCallHook('live', { since: Date.now() - 35_000 });
  const html = renderToStaticMarkup(h(StudioAppearance.Provider, { value: studioPalette('light') },
    h(StudioNodeCallPanel, {
      cfg: baseCfg, state: activeState, compact, onOpenChat: () => {}, onHangup: () => {},
      onRedial: () => {}, onClose: () => {}, useCallHook: live.hook as any,
    }),
  ));
  ck(`call identity and actions use ${compact ? 'separate rows' : 'one desktop row'}`, (
    html.includes(`data-direction="${compact ? 'column' : 'row'}"><div data-testid="studio-call-identity"`)
    && html.indexOf('研发一号') > 0
    && html.indexOf('studio-call-timer') > html.indexOf('研发一号')
    && html.indexOf('studio-call-activity') > html.indexOf('studio-call-timer')
    && html.indexOf('studio-call-actions') > html.indexOf('studio-call-activity')
    && html.indexOf('studio-call-hangup') > html.indexOf('studio-call-actions')
  ));
}

for (const language of ['zh', 'en'] as const) {
  setLanguagePreference(language);
  const display = (live: Partial<LiveView>) => renderToStaticMarkup(
    h(StudioAppearance.Provider, { value: studioPalette('dark') },
      h(StudioNodeCallPanel, {
        cfg: baseCfg, state: activeState, onHangup: () => {}, onRedial: () => {}, onClose: () => {},
        useCallHook: makeMockCallHook('live', { since: Date.now(), ...live }).hook as any,
      }),
    ),
  );
  const caption = t('call.thinkingCaption');
  const speech = { output: 'speaking', input: 'listening', muted: false } as const;
  const phrase = '请核对'.repeat(80) + '未经确认请勿执行';
  const speaking = display({ ...speech, caption: phrase });
  ck(`${language} full confirmation and independent interruption during playback`, (
    speaking.includes('studio-call-caption') && speaking.includes(phrase)
    && speaking.includes('studio-call-interrupt') && speaking.includes(t('call.interruptAudio'))
    && speaking.includes('studio-call-mute') && speaking.includes('studio-call-hangup')
  ));
  ck(`${language} queued audio can be interrupted`, display({ ...speech, output: 'buffering' }).includes('studio-call-interrupt'));
  for (const override of [{ muted: true }, { output: 'idle' }, { input: 'capturing' }] as const) {
    ck(`${language} no interrupt for ${JSON.stringify(override)}`,
      !display({ ...speech, ...override }).includes('studio-call-interrupt'));
  }
  const thinking = display({ thinking: true, caption, lastHeard: 'A17' });
  ck(`${language} one thinking status alongside the actual last instruction`, (
    thinking.includes(t('studio.call.stateThinking')) && !thinking.includes(caption) && thinking.includes('A17')
  ));
  ck(`${language} keep actual speech or pending text even if it matches a status hint`, (
    display({ thinking: true, caption, heard: caption }).includes(caption)
    && display({ thinking: true, caption, pending: caption }).includes(caption)
  ));
  const warning = t('call.asrBadAudio');
  const muted = display({ muted: true, caption: t('call.welcome') });
  ck(`${language} don't tell a muted caller that speech will be sent`, (
    muted.includes(t('studio.call.resumeHint')) && !muted.includes(t('call.welcome'))
  ));
  ck(`${language} retain substantive session feedback`, (
    display({ thinking: true, caption: warning }).includes(warning)
    && display({ muted: true, caption: warning }).includes(warning)
  ));
}
setLanguagePreference('zh');

// Ended phase does NOT mount useCallHook (mic & lock guaranteed released)
const endedState = hangupStudioNode(activeState, {
  since: 1000,
  now: 66_000,
  outcome: { nodeId: 'n_1', taskId: 't_1', state: 'working' },
});
const neverCalled = makeMockCallHook('live', { since: 1 });
const endedHtml = renderToStaticMarkup(
  h(StudioAppearance.Provider, { value: studioPalette('dark') },
    h(StudioNodeCallPanel, {
      cfg: baseCfg,
      state: endedState,
      onHangup: () => {},
      onRedial: () => {},
      onClose: () => {},
      useCallHook: neverCalled.hook as any,
    }),
  ),
);
ck('ended phase renders ended status, duration, CallExit summary, redial & close without mounting useAgentCall', (
  neverCalled.count() === 0
  && endedHtml.includes('已挂断')
  && endedHtml.includes('01:05')
  && endedHtml.includes('任务仍在进行')
  && endedHtml.includes('studio-call-redial')
  && endedHtml.includes('studio-call-close')
));

// ── 8. Bilingual i18n & Studio palette guard ────────────────────────────────
for (const key of [
  'studio.call.calling',
  'studio.call.connected',
  'studio.call.ended',
  'studio.call.hangup',
  'studio.call.mute',
  'studio.call.unmute',
  'studio.call.redial',
  'studio.call.close',
  'studio.call.retry',
  'studio.call.chat',
  'studio.call.switchTitle',
  'studio.call.switchMessage',
  'studio.call.keepCurrent',
  'studio.call.switchConfirm',
]) {
  setLanguagePreference('zh');
  const zh = t(key);
  setLanguagePreference('en');
  const en = t(key);
  ck(`i18n key ${key} has distinct zh/en copy`, zh !== key && en !== key && zh !== en, `${zh} / ${en}`);
}
setLanguagePreference('system');

const panelSrc = readFileSync(new URL('./StudioNodeCallPanel.tsx', import.meta.url), 'utf8');
ck('StudioNodeCallPanel wires CallSession.mute() and uses useStudioPalette without global theme colors', (
  panelSrc.includes('call.session?.mute()')
  && panelSrc.includes('useStudioPalette(')
  && !/\bcolors\.(bg|card|text|border|subtleFill|floatingBg)\b/.test(panelSrc)
));

const screenSrc = readFileSync(new URL('./StudioScreen.tsx', import.meta.url), 'utf8');
ck('#6851 StudioScreen wires resolveStudioCallIntent, confirmSwitchStudioCall & DialogFrame switch confirmation', (
  screenSrc.includes('resolveStudioCallIntent')
  && screenSrc.includes('confirmSwitchStudioCall')
  && screenSrc.includes('testID="studio-call-switch-dialog"')
  && screenSrc.includes('testID="studio-call-switch-cancel"')
  && screenSrc.includes('testID="studio-call-switch-confirm"')
));

ck('#6852 StudioNodeCallPanel & StudioScreen wire callSeq-scoped status truth sync', (
  panelSrc.includes('resolveStudioCallReportedStatus')
  && panelSrc.includes('onStatusChange?.(callSeq,')
  && screenSrc.includes('reportStudioCallStatus')
  && screenSrc.includes("callState.status === 'connected'")
));

console.log(`\nstudio-node-call: ${passed}/${total} passed`);
assert.equal(passed, total);
