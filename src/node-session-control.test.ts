import { canBackgroundSession, errorDetailLabel, readSessionControlState, runSessionControl, sessionControlLine, sessionControlTarget } from './node-session-control';
import {
  executeSessionControl,
  getSessionControlRecord,
  resetSessionControlStoreForTest,
  sessionControlScopeKey,
  subscribeSessionControl,
} from './node-session-control-store';
import { sessionControlTranslations } from './i18n-session-control';
// @ts-expect-error -- bun test runner only
import { readFileSync } from 'node:fs';
let pass = 0, total = 0;
function ck(name: string, condition: boolean) { total++; if (condition) { pass++; console.log('✅', name); } else console.log('❌', name); }
// 失败原因要能落到一句短标签上（HTTP 404 / 超时 / 网络错误 / 响应不是预期格式），
// 但不含 URL、token、响应正文 —— 用户看到「为什么读不出来」，我们也能立刻分辨
// 「Hub 还没上线这个接口」与「网络抖动」。
ck('http status becomes a short label', errorDetailLabel('http', 404) === 'HTTP 404');
ck('missing status still labelled', errorDetailLabel('http', undefined) === 'HTTP ?');
ck('timeout labelled', errorDetailLabel('timeout') === '超时');
ck('network labelled', errorDetailLabel('network') === '网络错误');
ck('non-json body labelled', errorDetailLabel('body') === '响应不是预期格式');


const cfg = { serverUrl: 'https://fixture.invalid/', token: 'fixture-user-token', networkId: 'net_fixture' };
const target = { node_id: 'n_target', network_id: 'net_fixture', session_id: 'ses_Target2014' };
const state = { session_id: target.session_id, binding_id: 'generation-2014', supported: true, active: true, can_request_background: true, observed_at: Date.now() };
const session = { alias: 'target', status: 'working', agent: 'agent-node:opencode', ...target };
ck('exact network/node OpenCode target', sessionControlTarget(cfg, session, 'target')?.node_id === 'n_target');
ck('foreign network refused', sessionControlTarget(cfg, { ...session, network_id: 'net_peer' }, 'target') === null);
ck('same alias is not node identity', sessionControlTarget(cfg, { ...session, node_id: undefined }, 'target') === null);
ck('other alias refused on navigation', sessionControlTarget(cfg, session, 'peer') === null);
ck('non OpenCode has no entry', sessionControlTarget(cfg, { ...session, agent: 'codex' }, 'target') === null);
ck('busy alone not a background capability', !canBackgroundSession(null, 1, 2));
ck('fresh positive capability allows request', canBackgroundSession(state, 1000, 2000));
ck('stale state refuses', !canBackgroundSession(state, 1000, 31000));
ck('clock reversal refuses', !canBackgroundSession(state, 1000, 999));
ck('malformed state refuses', readSessionControlState({ ...state, supported: false }) === null);
ck('unknown binding shape refuses', readSessionControlState({ ...state, binding_id: 'x/y' }) === null);

const original = globalThis.fetch;
const id = `bg_${Date.now()}_request2014`;
type Call = { url: string; method: string; body: any; authorization: string | null };
const calls: Call[] = [];
let mode = 'state';
globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
  const url = String(input), method = init?.method || 'GET';
  calls.push({ url, method, body: init?.body ? JSON.parse(String(init.body)) : null, authorization: new Headers(init?.headers).get('authorization') });
  if (mode === 'http404') return new Response(null, { status: 404 });
  // 旧 Hub 的真实形态：未知 /api 路径落到帮助页，HTTP 200 + text/plain
  if (mode === 'oldhub') return new Response('CommHub MCP Server v0.9.0-preview.144 (Streamable HTTP + SSE Push)\n', { status: 200, headers: { 'content-type': 'text/plain; charset=utf-8' } });
  if (mode === 'denied') return new Response(null, { status: 403 });
  if (mode === 'lost') throw Error('private token/endpoint detail');
  if (mode === 'binding409') return Response.json({ ok: false, error: 'session_control_changed' }, { status: 409 });
  if (method === 'POST') return Response.json({ ok: true, request_id: id, status: 'pending', expires_at: Date.now() + 15_000 });
  if (mode === 'receipt-gone') return new Response(null, { status: 404 });
  if (mode === 'unknown') return Response.json({ ok: true, request_id: id, status: 'unknown' });
  if (mode === 'foreign-receipt') return Response.json({ ok: true, request_id: `bg_${Date.now()}_peer2014`, status: 'done', result: state });
  const s = mode === 'changed' ? { ...state, session_id: 'ses_Peer2014' } : state;
  return Response.json({ ok: true, request_id: id, status: 'done', result: mode === 'state' || mode === 'changed' || mode === 'foreign-receipt' ? s : { outcome: mode === 'bad-outcome' ? 'background_succeeded' : mode === 'idle' ? 'already_idle' : 'request_processed', state: s } });
}) as typeof fetch;
try {
  let result = await runSessionControl(cfg, target);
  ck('read goes to fixed Hub endpoint', result.ok && calls[0].url === 'https://fixture.invalid/api/node-session-control');
  ck('request carries original immutable target', calls[0].body.node_id === target.node_id && calls[0].body.network_id === target.network_id && calls[0].body.operation === 'state');
  ck('transport uses configured Hub auth', calls.every(c => c.authorization === 'Bearer fixture-user-token'));
  calls.length = 0; mode = 'background'; result = await runSessionControl(cfg, target, state);
  ck('204 semantics rendered only as processed', result.ok && result.outcome === 'request_processed');
  ck('one mutation enqueue and receipt GET', calls.filter(c => c.method === 'POST').length === 1 && calls.filter(c => c.method === 'GET').length === 1);
  ck('mutation carries expected binding, no commands', calls[0].body.expected.binding_id === state.binding_id && !('keys' in calls[0].body) && !('command' in calls[0].body));
  mode = 'oldhub'; calls.length = 0;
  result = await runSessionControl(cfg, target);
  ck('old Hub help page is unsupported, not a transient read failure', !result.ok && result.error === 'unsupported');
  ck('old Hub read never enqueues', calls.length === 1 && calls[0].method === 'POST');
  for (const scenario of ['http404', 'oldhub', 'denied', 'binding409', 'lost', 'unknown', 'receipt-gone', 'foreign-receipt', 'changed', 'bad-outcome', 'idle']) {
    mode = scenario; calls.length = 0;
    result = await runSessionControl(cfg, target, scenario === 'changed' ? undefined : state);
    const expected = ({ http404: 'unsupported', oldhub: 'unsupported', denied: 'access', binding409: 'changed', lost: 'unknown', unknown: 'unknown', 'receipt-gone': 'unknown', 'foreign-receipt': 'unknown', changed: 'changed', 'bad-outcome': 'unknown' } as Record<string, string>)[scenario];
    ck(`${scenario} truthful outcome`, scenario === 'idle' ? result.ok && result.outcome === 'already_idle' : !result.ok && result.error === expected);
    ck(`${scenario} never re-enqueues`, calls.filter(c => c.method === 'POST').length === 1);
  }
  calls.length = 0; result = await runSessionControl({ ...cfg, networkId: 'net_peer' }, target, state);
  ck('network switch rejected before send', !result.ok && calls.length === 0);
  result = await runSessionControl(cfg, target, { ...state, session_id: 'ses_Peer2014' });
  ck('foreign expected session rejected before mutation', !result.ok && calls.length === 0);
  ck('bilingual UI covers every key', Object.values(sessionControlTranslations).every(pair => pair[0].length > 0 && pair[1].length > 0));
  ck('unknown explicitly says not retried', /not retried/.test(sessionControlTranslations['sessionControl.error.unknown'][1]));
  const component = readFileSync(new URL('./NodeSessionControl.tsx', import.meta.url), 'utf8');
  const storeSrc = readFileSync(new URL('./node-session-control-store.ts', import.meta.url), 'utf8');
  const chatSrc = readFileSync(new URL('./ChatScreen.tsx', import.meta.url), 'utf8');
  const infoSrc = readFileSync(new URL('./ChatInfoPanel.tsx', import.meta.url), 'utf8');
  const nodeDetailSrc = readFileSync(new URL('./NodeDetailScreen.tsx', import.meta.url), 'utf8');
  ck('unknown disables further background writes', component.includes('!unknown && canBackgroundSession') && storeSrc.includes("result.error === 'unknown'"));
  ck('no eager status traffic blocks chat or info panel open', !component.includes('useEffect(() => { void run(') && !component.includes('useEffect(() => { run('));
  ck('#6149 ChatScreen removes header-adjacent NodeSessionControl strip and passes scoped target into ChatInfoPanel',
    chatSrc.includes('sessionControlTarget(cfg,')
    && !chatSrc.includes('<NodeSessionControl')
    && chatSrc.includes('sessionControlTarget={backgroundTarget}')
    && infoSrc.includes('<NodeSessionControl')
    && infoSrc.includes('variant="panel"')
    && infoSrc.includes('key={JSON.stringify([cfg.serverUrl, cfg.token, sessionControlTarget])}'));
  ck('NodeDetailScreen still scopes and keys NodeSessionControl',
    nodeDetailSrc.includes('sessionControlTarget(effectiveCfg,')
    && nodeDetailSrc.includes('key={JSON.stringify([effectiveCfg.serverUrl, effectiveCfg.token, backgroundTarget])}'));
  ck('#6149 Ctrl+B hint is copy-only and never registered as a global keyboard shortcut',
    !component.includes('addEventListener') && !infoSrc.includes("key === 'b'"));
} finally { globalThis.fetch = original; }

// #6149 — Scoped store invariants: closing & reopening ChatInfoPanel MUST NOT bypass
// an in-flight lock or an unknown-outcome lock, and MUST NOT bleed across Hub/token/network/node/session.
{
  resetSessionControlStoreForTest();
  const tr = (k: string) => (sessionControlTranslations as Record<string, readonly [string, string]>)[k]?.[0] ?? k;
  const scopeA = sessionControlScopeKey(cfg, target);
  const scopeOtherSession = sessionControlScopeKey(cfg, { ...target, session_id: 'ses_Other2014' });
  const scopeOtherNode = sessionControlScopeKey(cfg, { ...target, node_id: 'n_other' });
  const scopeOtherToken = sessionControlScopeKey({ ...cfg, token: 'other-tok' }, target);
  const scopeOtherHub = sessionControlScopeKey({ ...cfg, serverUrl: 'https://hub2.invalid/' }, target);
  ck('scope key isolates Hub, token, network, node, and session independently',
    new Set([scopeA, scopeOtherSession, scopeOtherNode, scopeOtherToken, scopeOtherHub]).size === 5);

  let nowMs = 10_000;
  let readCalls = 0;
  let resolveInFlight!: (v: any) => void;
  const inFlightPromise = new Promise<any>(r => { resolveInFlight = r; });

  // Simulate panel mounted → click read → panel unmounts while in-flight → panel remounts & clicks read again.
  let subNotifies = 0;
  const unsub1 = subscribeSessionControl(scopeA, () => { subNotifies++; });
  const firstRead = executeSessionControl(cfg, target, false, {
    translate: tr,
    now: () => nowMs,
    run: async () => { readCalls++; return inFlightPromise; },
  });
  ck('in-flight read sets locked + busy immediately',
    getSessionControlRecord(scopeA).locked === true
    && getSessionControlRecord(scopeA).busy === 'state'
    && subNotifies >= 1);

  // Close panel (unsubscribe), then reopen panel (re-subscribe) while request is still pending.
  unsub1();
  const unsub2 = subscribeSessionControl(scopeA, () => { subNotifies++; });
  const dupAttempt = await executeSessionControl(cfg, target, false, {
    translate: tr,
    now: () => nowMs,
    run: async () => { readCalls++; return { ok: true, state }; },
  });
  ck('closing and reopening panel during pending op cannot duplicate dispatch',
    dupAttempt === false && readCalls === 1 && getSessionControlRecord(scopeA).busy === 'state');

  // Settle the in-flight read cleanly.
  resolveInFlight({ ok: true, state });
  await firstRead;
  ck('settled read populates state for reopened panel and releases lock',
    getSessionControlRecord(scopeA).locked === false
    && getSessionControlRecord(scopeA).state?.binding_id === state.binding_id
    && getSessionControlRecord(scopeOtherSession).state === null);

  // Trigger background mutation that ends in unknown outcome, then unmount/remount panel.
  let bgCalls = 0;
  await executeSessionControl(cfg, target, true, {
    translate: tr,
    now: () => nowMs + 500,
    run: async () => { bgCalls++; return { ok: false, error: 'unknown' }; },
  });
  unsub2();
  const afterReopen = getSessionControlRecord(scopeA);
  const blockedRetry = await executeSessionControl(cfg, target, true, {
    translate: tr,
    now: () => nowMs + 1000,
    run: async () => { bgCalls++; return { ok: true, state, outcome: 'request_processed' }; },
  });
  ck('unknown outcome persists across panel close/reopen and blocks further background writes',
    afterReopen.unknown === true && blockedRetry === false && bgCalls === 1);

  // Read-only refresh after unknown updates displayed status but NEVER unlocks unknown or clears warning.
  await executeSessionControl(cfg, target, false, {
    translate: tr,
    now: () => nowMs + 1500,
    run: async () => ({ ok: true, state }),
  });
  const blockedAfterRefresh = await executeSessionControl(cfg, target, true, {
    translate: tr,
    now: () => nowMs + 1600,
    run: async () => { bgCalls++; return { ok: true, state, outcome: 'request_processed' }; },
  });
  ck('read-only refresh keeps unknown lock latched and blocks resend while isolated session remains unaffected',
    getSessionControlRecord(scopeA).unknown === true
    && getSessionControlRecord(scopeA).state?.active === true
    && getSessionControlRecord(scopeA).notice.includes('未自动重试')
    && blockedAfterRefresh === false && bgCalls === 1
    && getSessionControlRecord(scopeOtherSession).unknown === false);

  // Hard refusal (unsupported) on subsequent read surfaces refusal notice while keeping unknown lock latched.
  await executeSessionControl(cfg, target, false, {
    translate: tr,
    now: () => nowMs + 2000,
    run: async () => ({ ok: false, error: 'unsupported' }),
  });
  ck('subsequent unsupported read surfaces unsupported refusal while keeping unknown lock latched',
    getSessionControlRecord(scopeA).unknown === true
    && getSessionControlRecord(scopeA).notice.includes('尚不支持此控制'));
  resetSessionControlStoreForTest();
}

// #0.294 + #6149: 禁用的「转到后台」必须给理由（含未读取态与空闲态解释）。
const labels = { unknown: 'U', unsupported: 'S', stale: 'T' };
ck('no state → no line (strip default)', sessionControlLine({ notice: '', unknown: false, unsupported: false, stale: false, labels }) === '');
ck('panel unread state explains why background is disabled', sessionControlLine({ notice: '', unknown: false, unsupported: false, stale: false, unread: true, labels: { ...labels, unread: 'UNREAD' } }) === 'UNREAD');
ck('panel idle state explains why background is disabled', sessionControlLine({ notice: '', unknown: false, unsupported: false, stale: false, idle: true, labels: { ...labels, idle: 'IDLE' } }) === 'IDLE');
ck('stale state explains the disabled button', sessionControlLine({ notice: '', unknown: false, unsupported: false, stale: true, labels }) === 'T');
ck('unsupported wins over stale', sessionControlLine({ notice: '', unknown: false, unsupported: true, stale: true, labels }) === 'S');
ck('a notice (error) wins over everything', sessionControlLine({ notice: 'E', unknown: true, unsupported: true, stale: true, labels }) === 'E');

console.log(`${pass}/${total} passed`);
if (pass !== total) throw new Error(`${total - pass} session-control checks failed`);
