// Agent list row model (0.2.106 WeChat-style rows) — run: bun src/agent-row-model.test.ts
//
// Pins: the row dimensions; status → dot / label (no 「在线」 word); the right-column time
// format; the preview line; and that the time never comes from session.updated_at (the hub
// bumps it on every heartbeat).

import {
  AGENT_ROW_AVATAR, AGENT_ROW_DOT, AGENT_ROW_GAP, AGENT_ROW_HEIGHT, AGENT_ROW_PAD_X, AGENT_ROW_SEPARATOR_INSET,
  agentRowModel, chatLatestKey, formatRowTime, latestChatMessage, latestForAgentRow, latestMessageByAgent, previewText, rowActivity, rowStatus, stripDuplicateAliasPrefix,
} from './agent-row-model';
import { latestMessageAtByAgent } from './agent-unread-counts';

let p = 0, t = 0;
const ck = (n: string, c: boolean, extra = '') => { t++; if (c) { p++; console.log(`PASS: ${n}`); } else console.log(`FAIL: ${n} ${extra}`); };

// ── dimensions ──
ck('row height is within the 64–72 dp target', AGENT_ROW_HEIGHT >= 64 && AGENT_ROW_HEIGHT <= 72, String(AGENT_ROW_HEIGHT));
ck('avatar is 44 dp', AGENT_ROW_AVATAR === 44);
ck('avatar + vertical padding fits the row', AGENT_ROW_AVATAR + 2 * 12 === AGENT_ROW_HEIGHT);
ck('online dot is small (≤ 14 dp)', AGENT_ROW_DOT > 0 && AGENT_ROW_DOT <= 14);
ck('separator starts under the text (after avatar + gap)', AGENT_ROW_SEPARATOR_INSET === AGENT_ROW_PAD_X + AGENT_ROW_AVATAR + AGENT_ROW_GAP);
ck('row side padding ≥ 16 (the divider strip covers 16 dp of the list edge)', AGENT_ROW_PAD_X >= 16);

// ── status → dot / label ──
const idle = rowStatus('idle');
ck('idle: online, green dot, NO word (the dot already says online)', idle.online && idle.dot === 'running' && idle.label === null);
ck('no status ever produces the word 在线', ['idle', 'working', 'running', 'error', 'failed', 'blocked', 'offline', '', 'weird'].every(s => rowStatus(s).label !== '在线'));
const working = rowStatus('working');
ck('working: 工作中 label in the running tone', working.online && working.label === '工作中' && working.labelTone === 'running');
ck('running is the same as working', JSON.stringify(rowStatus('running')) === JSON.stringify(working));
ck('error / failed: 异常 in the failed tone, red dot', rowStatus('error').label === '异常' && rowStatus('failed').dot === 'failed' && rowStatus('error').labelTone === 'failed');
ck('blocked: 阻塞, amber dot', rowStatus('blocked').label === '阻塞' && rowStatus('blocked').dot === 'blocked');
const off = rowStatus('offline');
ck('offline: not online, grey dot, no word (dimmed avatar says it)', !off.online && off.dot === 'rest' && off.label === null);
ck('missing status reads as offline', !rowStatus(undefined).online && !rowStatus('').online && !rowStatus(null).online);
ck('unknown live status reads as online, no word', rowStatus('thinking').online && rowStatus('thinking').label === null);

// ── time: device-local calendar, built with the local Date constructor so any TZ passes ──
const now = new Date(2026, 8, 26, 15, 30, 0).getTime();   // Sat 2026-09-26 15:30 local
const at = (y: number, mo: number, d: number, h = 0, mi = 0) => new Date(y, mo - 1, d, h, mi).getTime();
ck('0 / NaN / negative → empty column', formatRowTime(0, now) === '' && formatRowTime(NaN, now) === '' && formatRowTime(-1, now) === '');
ck('< 1 min → 刚刚', formatRowTime(now - 30_000, now) === '刚刚');
ck('clock skew (slightly in the future) → 刚刚', formatRowTime(now + 90_000, now) === '刚刚');
ck('today → HH:MM (zero-padded)', formatRowTime(at(2026, 9, 26, 9, 5), now) === '09:05');
ck('today just after midnight → HH:MM, not 昨天', formatRowTime(at(2026, 9, 26, 0, 1), now) === '00:01');
ck('yesterday late evening → 昨天', formatRowTime(at(2026, 9, 25, 23, 59), now) === '昨天');
ck('yesterday early → 昨天', formatRowTime(at(2026, 9, 25, 0, 0), now) === '昨天');
ck('3 days ago (Wed) → 周三', formatRowTime(at(2026, 9, 23, 10), now) === '周三', formatRowTime(at(2026, 9, 23, 10), now));
ck('6 days ago (Sun) → 周日', formatRowTime(at(2026, 9, 20, 10), now) === '周日');
ck('7 days ago → M/D', formatRowTime(at(2026, 9, 19, 10), now) === '9/19');
ck('earlier this year → M/D', formatRowTime(at(2026, 1, 3, 10), now) === '1/3');
ck('previous year → YYYY/M/D', formatRowTime(at(2025, 12, 31, 23), now) === '2025/12/31');
ck('previous year but within the week → still weekday (Jan 2 vs Dec 30)', formatRowTime(at(2026, 12, 30, 10), at(2027, 1, 2, 10)) === '周三');

// ── preview + latest message ──
ck('preview collapses whitespace / newlines', previewText('  第一行\n\n第二行\t尾  ') === '第一行 第二行 尾');
ck('preview is capped', previewText('x'.repeat(200)).length === 80);
ck('non-string preview → empty', previewText(undefined) === '' && previewText(42) === '');

const serverBody = { messages: [
  { from_session: '节点A', created_at: '2026-09-26 06:00:00', content: '旧的' },
  { from_session: '节点A', created_at: '2026-09-26 07:00:00', content: '新的\n一条' },
  { from_session: '节点B', created_at: '2026-09-26 05:00:00', title: '只有标题' },
  { from_session: '', created_at: '2026-09-26 07:00:00', content: '无主' },
] };
const replyRows = [
  { id: 'r1', from_alias: '节点B', to_alias: 'tester', created_at: '2026-09-26 08:00:00', content: '回给我的' },
  { id: 'r2', from_alias: '节点C', to_alias: '别人', created_at: '2026-09-26 09:00:00', content: '不是给我的' },
];
const latest = latestMessageByAgent({ serverBody, replyRows, replyUsername: 'tester' });
ck('latest per agent = newest message text', latest['节点A']?.text === '新的 一条');
ck('reply rows to me count (and win when newer)', latest['节点B']?.text === '回给我的');
ck('reply rows to someone else are ignored', !latest['节点C']);
ck('rows without a sender are ignored', !('' in latest));
ck('title is used when a message has no content', latestMessageByAgent({ serverBody: { messages: [serverBody.messages[2]] } })['节点B']?.text === '只有标题');
const atByAgent = latestMessageAtByAgent({ serverBody, replyRows: replyRows as any, replyUsername: 'tester' });
ck('same times as the 新消息 group sort (latestMessageAtByAgent)', Object.keys(atByAgent).every(a => atByAgent[a] === latest[a]?.at) && Object.keys(latest).length === Object.keys(atByAgent).length);
ck('garbage body → empty map', Object.keys(latestMessageByAgent({ serverBody: null })).length === 0 && Object.keys(latestMessageByAgent({ serverBody: { messages: 'x' } })).length === 0);

// ── row model ──
const heartbeat = { alias: '节点A', status: 'idle', task: '在跑 CI', updated_at: new Date(now).toISOString() } as any;
const noMsg = agentRowModel(heartbeat, { nowMs: now });
ck('no message → time column empty even though updated_at is "now" (heartbeat)', noMsg.time === '', noMsg.time);
ck('no message → preview stays empty (session.task text is never exposed)', noMsg.preview === '' && noMsg.showingTask === true, JSON.stringify(noMsg));
const withMsg = agentRowModel(heartbeat, { latest: { at: at(2026, 9, 26, 14, 2), text: '好的，已经处理' }, nowMs: now, pinned: true });
ck('message → preview is its text, time is its time', withMsg.preview === '好的，已经处理' && withMsg.time === '14:02');
ck('pinned flag carried', withMsg.pinned && !noMsg.pinned);
ck('nothing at all → empty preview (not "undefined")', agentRowModel({ alias: 'x', status: 'offline' }, { nowMs: now }).preview === '');
ck('model status is rowStatus(status)', JSON.stringify(agentRowModel({ alias: 'w', status: 'working' }).status) === JSON.stringify(rowStatus('working')));

// ── preview ↔ time pairing (0.2.114: every row whose preview has a source gets that source's time) ──
const taskAt = at(2026, 9, 26, 8, 13);
const taskRow = agentRowModel(heartbeat, { taskAt, nowMs: now });
ck('task activity → time is that task\'s time, text hidden', taskRow.preview === '' && taskRow.time === '08:13' && taskRow.source === 'task', JSON.stringify(taskRow));
const newerMsgWins = agentRowModel(heartbeat, { latest: { at: at(2026, 9, 26, 14, 2), text: '新消息' }, taskAt, nowMs: now });
ck('newer message preview → message time, never the older task time', newerMsgWins.preview === '新消息' && newerMsgWins.time === '14:02' && newerMsgWins.source === 'message' && !newerMsgWins.showingTask, JSON.stringify(newerMsgWins));
const newerTaskBeatsStaleMsg = agentRowModel(heartbeat, { latest: { at: at(2026, 9, 24, 9), text: '旧消息' }, taskAt, nowMs: now });
ck('newer task beats stale message → task time shown, stale message text dropped (and session.task never leaked)', newerTaskBeatsStaleMsg.preview === '' && newerTaskBeatsStaleMsg.time === '08:13' && newerTaskBeatsStaleMsg.source === 'task' && newerTaskBeatsStaleMsg.showingTask, JSON.stringify(newerTaskBeatsStaleMsg));
const emptyMsg = agentRowModel(heartbeat, { latest: { at: at(2026, 9, 24, 9), text: '' }, taskAt, nowMs: now });
ck('message with no text → task time, text still hidden', emptyMsg.preview === '' && emptyMsg.time === '08:13' && emptyMsg.source === 'task', JSON.stringify(emptyMsg));
const emptyMsgNoTask = agentRowModel({ alias: 'q', status: 'idle' }, { latest: { at: at(2026, 9, 24, 9), text: '' }, nowMs: now });
ck('message with no text and no task → no preview, message time', emptyMsgNoTask.preview === '' && emptyMsgNoTask.time === '周四');
const unmatchedEmptyMsg = agentRowModel(heartbeat, { latest: { at: at(2026, 9, 24, 9), text: '' }, taskAt: 0, nowMs: now });
ck('task activity with no task time never borrows a (textless) message time', unmatchedEmptyMsg.preview === '' && unmatchedEmptyMsg.time === '', JSON.stringify(unmatchedEmptyMsg));
const unmatched = agentRowModel(heartbeat, { taskAt: 0, nowMs: now });
ck('task text with no task row behind it → no time (not a borrowed one)', unmatched.time === '' && unmatched.source === null && unmatched.activityAt === 0);
ck('no data at all → no preview, no time', (() => { const m = agentRowModel({ alias: 'z', status: 'idle' }, { taskAt, nowMs: now }); return m.preview === '' && m.time === '' && m.activityAt === 0; })());
// heartbeat immunity: updated_at moves, activity stays
const hb1 = agentRowModel({ ...heartbeat, updated_at: new Date(now - 3600_000).toISOString() }, { taskAt, nowMs: now });
const hb2 = agentRowModel({ ...heartbeat, updated_at: new Date(now).toISOString() }, { taskAt, nowMs: now });
ck('heartbeat (updated_at moves) → same time and activityAt', hb1.time === hb2.time && hb1.activityAt === hb2.activityAt && hb2.time === '08:13');
ck('activityAt is the shown event\'s ms', taskRow.activityAt === taskAt && newerMsgWins.activityAt === at(2026, 9, 26, 14, 2) && newerTaskBeatsStaleMsg.activityAt === taskAt);
ck('rowActivity is what agentRowModel shows (preview empty: text hidden)', JSON.stringify(rowActivity(heartbeat, undefined, taskAt)) === JSON.stringify({ preview: '', source: 'task', at: taskAt }));

// ── ChatScreen → sidebar sync (latestChatMessage + chatLatest merge) ──
const peerTaskOnly = latestChatMessage([
  { content: '飞书已登录成功并持久化保存到...', created_at: '2026-11-22 07:43:00' },
  { content: '.701 已切到 alpha 官网，立即从官网下载安装验收', created_at: '2026-11-22 15:39:55' },
  { content: '失败草稿不应盖掉时间', created_at: '2026-11-22 15:50:00', _failed: true, _localId: 'loc-1' },
  { content: '本地发送中回显不应盖掉时间', created_at: '2026-11-22 15:51:00', _localId: 'loc-2' },
]);
ck('latestChatMessage picks newest peer task and ignores failed/local echoes',
  peerTaskOnly?.at === Date.parse('2026-11-22T15:39:55Z') && peerTaskOnly.text === '.701 已切到 alpha 官网，立即从官网下载安装验收',
  JSON.stringify(peerTaskOnly));

const withReply = latestChatMessage([
  { content: '派单正文', created_at: '2026-11-22 15:39:55', result: '已完成验收', completed_at: '2026-11-22 15:52:16' },
]);
ck('latestChatMessage prefers reply completed_at + result when present',
  withReply?.at === Date.parse('2026-11-22T15:52:16Z') && withReply.text === '已完成验收',
  JSON.stringify(withReply));

const sameSecondReply = latestChatMessage([
  { content: '问句', created_at: '2026-11-22 15:39:55', result: '秒回' },
]);
ck('latestChatMessage prefers reply on same-second tie (missing completed_at)',
  sameSecondReply?.at === Date.parse('2026-11-22T15:39:55Z') && sameSecondReply.text === '秒回',
  JSON.stringify(sameSecondReply));

const proactiveOnly = latestChatMessage([
  { content: '不该被当作发送侧', created_at: '2026-11-22 15:40:00', result: '主动推送正文', _proactive: true },
]);
ck('latestChatMessage reads proactive rows from reply side only',
  proactiveOnly?.at === Date.parse('2026-11-22T15:40:00Z') && proactiveOnly.text === '主动推送正文',
  JSON.stringify(proactiveOnly));

const baseByAgent = latestMessageByAgent({
  serverBody: { messages: [
    { from_session: '微软测试鸽', created_at: '2026-11-22 07:43:00', content: '飞书已登录成功并持久化保存到...' },
    { from_session: '另一节点', created_at: '2026-11-22 15:55:00', content: '更新的推送' },
  ] },
});
const scopedChatLatest = {
  [chatLatestKey('微软测试鸽', 'net_A')]: { at: Date.parse('2026-11-22T15:39:55Z'), text: '.701 已切到 alpha 官网' },
  [chatLatestKey('微软测试鸽', 'net_B')]: { at: Date.parse('2026-11-22T07:43:00Z'), text: '网络B独立消息' },
  [chatLatestKey('另一节点', 'net_A')]: { at: Date.parse('2026-11-22T15:30:00Z'), text: '较旧的已打开对话' },
};
const resolvedNetA = latestForAgentRow(baseByAgent, scopedChatLatest, '微软测试鸽', 'net_A');
ck('newer chatLatest in the same network overrides stale user_inbox message for the sidebar',
  resolvedNetA?.at === Date.parse('2026-11-22T15:39:55Z') && resolvedNetA?.text === '.701 已切到 alpha 官网',
  JSON.stringify(resolvedNetA));
const resolvedNetB = latestForAgentRow(baseByAgent, scopedChatLatest, '微软测试鸽', 'net_B');
ck('same-alias node in network B never reads network A chatLatest (stays isolated at net_B entry)',
  resolvedNetB?.at === Date.parse('2026-11-22T07:43:00Z') && resolvedNetB?.text === '网络B独立消息',
  JSON.stringify(resolvedNetB));
const resolvedNetC = latestForAgentRow({}, scopedChatLatest, '微软测试鸽', 'net_C');
ck('unvisited network C with same alias does not inherit net_A or net_B chatLatest',
  resolvedNetC === undefined,
  JSON.stringify(resolvedNetC));
const resolvedOther = latestForAgentRow(baseByAgent, scopedChatLatest, '另一节点', 'net_A');
ck('newer server user_inbox message still beats older chatLatest in the same network',
  resolvedOther?.at === Date.parse('2026-11-22T15:55:00Z') && resolvedOther?.text === '更新的推送',
  JSON.stringify(resolvedOther));

// ── #5429: strip redundant leading [Agent名] / 【Agent名】 self-prefix from row previews ──
ck('#5429 stripDuplicateAliasPrefix strips [alias] and 【alias】 self-prefixes (with optional colon)',
  stripDuplicateAliasPrefix('[通信欧] 已审合并入 PR #473', '通信欧') === '已审合并入 PR #473'
  && stripDuplicateAliasPrefix('[通信欧]：已完成复核', '通信欧') === '已完成复核'
  && stripDuplicateAliasPrefix('[通信欧]: Done', '通信欧') === 'Done'
  && stripDuplicateAliasPrefix('【通信鸽3号】收到，马上跟进', '通信鸽3号') === '收到，马上跟进'
  && stripDuplicateAliasPrefix('【通信鸽3号】：测试全绿', '通信鸽3号') === '测试全绿');

ck('#5429 stripDuplicateAliasPrefix keeps other-agent prefixes and prefix-only text intact',
  stripDuplicateAliasPrefix('[通信鸽] 转交任务', '通信欧') === '[通信鸽] 转交任务'
  && stripDuplicateAliasPrefix('[通信欧]', '通信欧') === '[通信欧]'
  && stripDuplicateAliasPrefix('[通信欧] [附件] report.pdf', '通信欧') === '[附件] report.pdf');

const strippedMdSelf = previewText('[通信欧] **已审合** PR `#1948`\n```text\nCI 21/21\n```', 80, '通信欧');
ck('#5429 previewText strips both Markdown markers and self [alias] prefix together',
  strippedMdSelf === '已审合 PR #1948 CI 21/21',
  JSON.stringify(strippedMdSelf));

const byAgentSelf = latestMessageByAgent({
  serverBody: { messages: [
    { from_session: '通信欧', created_at: '2026-11-22 16:00:00', content: '[通信欧] **已合入** main' },
  ] },
});
ck('#5429 latestMessageByAgent strips self [alias] prefix automatically',
  byAgentSelf['通信欧']?.text === '已合入 main',
  JSON.stringify(byAgentSelf['通信欧']));

const rowWithSelfPrefix = agentRowModel(
  { alias: '通信欧', status: 'idle', task: null },
  { latest: { at: Date.parse('2026-11-22T16:00:00Z'), text: '[通信欧] 收到任务' } },
);
ck('#5429 agentRowModel strips duplicate [alias] prefix even from pre-built LatestMessage',
  rowWithSelfPrefix.preview === '收到任务',
  JSON.stringify(rowWithSelfPrefix.preview));

ck('#5429 stripDuplicateAliasPrefix strips [alias] without space and preserves whitespace-only prefix',
  stripDuplicateAliasPrefix('[通信欧]已审合并入 main', '通信欧') === '已审合并入 main'
  && stripDuplicateAliasPrefix('[通信欧]   ', '通信欧') === '[通信欧]   ');

ck('#5429 previewText strips self-prefix before Markdown fences/headings so raw markers never leak',
  previewText('【通信欧】```text\n第一行日志\n```', 80, '通信欧') === '第一行日志'
  && previewText('[通信欧]```text\n第一行日志\n```', 80, '通信欧') === '第一行日志'
  && previewText('[通信欧] ### 巡检完成\n- 项 1', 80, '通信欧') === '巡检完成 • 项 1'
  && previewText('**[通信欧]** ### 巡检完成', 80, '通信欧') === '巡检完成',
  JSON.stringify([
    previewText('【通信欧】```text\n第一行日志\n```', 80, '通信欧'),
    previewText('[通信欧]```text\n第一行日志\n```', 80, '通信欧'),
    previewText('[通信欧] ### 巡检完成\n- 项 1', 80, '通信欧'),
    previewText('**[通信欧]** ### 巡检完成', 80, '通信欧'),
  ]));

const longBoldPreview = previewText(`**这是一段很长的加粗正文${'字'.repeat(600)}**`, 80, '通信欧');
const longCodePreview = previewText(`请执行 \`git rebase origin/main ${'a'.repeat(600)}\``, 80, '通信欧');
ck('#5429 previewText strips GFM strikethrough, inline fences, multiline bold & truncated markers',
  previewText('~~旧方案~~ **新方案**', 80, '通信欧') === '旧方案 新方案'
  && previewText('日志如下：```text\nCI 21/21\n```', 80, '通信欧') === '日志如下： CI 21/21'
  && previewText('**第一行\n第二行**', 80, '通信欧') === '第一行 第二行'
  && longBoldPreview.startsWith('这是一段很长的加粗正文') && !longBoldPreview.includes('**')
  && longCodePreview.startsWith('请执行 git rebase origin/main') && !longCodePreview.includes('`'),
  JSON.stringify({ longBoldPreview, longCodePreview }));

ck('#5429 previewText preserves normal math, power operator, snake_case and other-agent tags',
  previewText('2 * 3 * 4 = 24', 80, '通信欧') === '2 * 3 * 4 = 24'
  && previewText('2 ** 3 = 8', 80, '通信欧') === '2 ** 3 = 8'
  && previewText('foo_bar_baz 正常保留', 80, '通信欧') === 'foo_bar_baz 正常保留'
  && previewText('[通信鸽] **已完成** 任务', 80, '通信欧') === '[通信鸽] 已完成 任务');

const chatFenceLatest = latestChatMessage([
  { created_at: '2026-11-22 16:00:00', result: '【通信欧】```text\n构建通过\n```', completed_at: '2026-11-22 16:00:05' },
]);
const resolvedFence = latestForAgentRow(
  {},
  chatFenceLatest ? { [chatLatestKey('通信欧', 'net_A')]: chatFenceLatest } : undefined,
  '通信欧',
  'net_A',
);
ck('#5429 latestChatMessage → latestForAgentRow strips self-prefix + fence without raw backticks',
  resolvedFence?.text === '构建通过',
  JSON.stringify(resolvedFence));

console.log(`${p}/${t} passed`);
process.exit(p === t ? 0 : 1);
