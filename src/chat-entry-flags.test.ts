// ck-style (self-executing; run by scripts/run-tests.mjs).
// 0.2.105 (Vincent): the ⚡ priority toggle and the BTW entries are hidden in the chat UI
// on every platform. The features stay: `/btw` still opens the drawer, priority send
// still works end to end (task-priority-send.test.ts). Flip the flags to bring them back.
import { strict as assert } from 'node:assert';
import { readFileSync } from 'node:fs';

const { SHOW_BTW_ENTRY, SHOW_BOLT_ENTRY, showHeaderCallEntry } = await import('./chat-entry-flags');
const { plusPanelItems } = await import('./composer-plus-panel');

let ck = 0;
const check = (cond: boolean, msg: string) => { assert.ok(cond, msg); ck++; };

check(SHOW_BTW_ENTRY === false, 'BTW entries hidden (SHOW_BTW_ENTRY = false)');
check(SHOW_BOLT_ENTRY === false, '⚡ entry hidden (SHOW_BOLT_ENTRY = false)');
check(showHeaderCallEntry(true), 'desktop header has a call entry');
check(!showHeaderCallEntry(false), 'mobile header omits the call entry');

const { callEntryLayout } = await import('./agent-call');
for (const width of [420, 840, 859]) {
  const narrow = callEntryLayout(false, false, width, 8, 100, showHeaderCallEntry(true));
  check(!narrow.labeled && narrow.button >= 44 && narrow.remaining === width - narrow.button - 8,
    `narrow desktop at ${width}px reserves one icon and its gap`);
  const touch = callEntryLayout(false, false, width, 8, 100, showHeaderCallEntry(false));
  check(touch.button === 0 && touch.remaining === width, `touch at ${width}px keeps the full header width`);
}

for (const os of ['android', 'ios', 'web']) {
  check(
    plusPanelItems({ os, desktop: false, attachEnabled: true, agentCall: true }).some(i => i.key === 'call'),
    `mobile + panel keeps 语音通话 entry (${os})`,
  );
}

for (const env of [
  { os: 'android', desktop: false, attachEnabled: true },
  { os: 'ios', desktop: false, attachEnabled: true },
  { os: 'web', desktop: false, attachEnabled: true },
  { os: 'web', desktop: true, attachEnabled: true },
]) {
  check(!plusPanelItems(env).some(i => i.key === 'btw'), `no 旁路提问 cell (${env.os}${env.desktop ? ', desktop' : ''})`);
}

const chat = readFileSync(new URL('./ChatScreen.tsx', import.meta.url), 'utf8').replace(/\r\n?/g, '\n');
const count = (needle: string) => chat.split(needle).length - 1;

// Every entry-point JSX is behind its flag (source contract).
{
  // Since 聊天信息 (chat-info-model.ts) the header has a single ⋯; the BTW entry is a panel row
  // that exists only when the flag says so.
  check(/btw: SHOW_BTW_ENTRY,/.test(chat), 'the 聊天信息 BTW row is fed by SHOW_BTW_ENTRY');
  check(!chat.includes('accessibilityLabel="打开 BTW 旁路线程"'), 'no BTW button left in the chat header');
}
check(count('{SHOW_BOLT_ENTRY ? (') === 2, 'both ⚡ buttons (desktop toolbar chip + mobile composer row) are gated');
for (const glyph of [">{t('chat.priority')}</Text>", '>⚡</Text>']) {
  const at = chat.indexOf(glyph);
  check(at > 0 && chat.lastIndexOf('{SHOW_BOLT_ENTRY ? (', at) > chat.lastIndexOf(') : null}', at), `${glyph} sits inside a SHOW_BOLT_ENTRY block`);
}
check(count("onPress={() => setSendPriority(value => value === 'high' ? 'normal' : 'high')}") === 2, 'no other ⚡ toggle outside the gated blocks');
check(count('打开 BTW 旁路线程') === 0 && count("case 'btw': setInfoOpen(false); runPlusItem('btw'); return;") === 1, 'BTW is reachable only through the flag-gated 聊天信息 row');

// Hiding the toggle must not break sending: priority still defaults to normal and flows to sendTask.
check(chat.includes("useState<'high' | 'normal'>('normal')"), 'send priority defaults to normal');
check(chat.includes('sendTask(cfg, alias, outgoing, attachments, priority,'), 'priority still passed to sendTask');
{
  const at = chat.indexOf('testID="chat-header-call"');
  check(chat.includes('const pointer = pointerUi(desktop)') && chat.includes('const showHeaderCall = showHeaderCallEntry(pointer)'),
    'a narrow Tauri main window keeps the call entry below the two-column breakpoint');
  check(at > 0 && chat.lastIndexOf('{showHeaderCall ? (', at) > chat.lastIndexOf(') : null}', at), 'header call uses platform visibility');
  check(chat.includes('callEntryLayout(desktop, !!windowChrome, paneWidth || windowWidth, spacing.md, ds(100), showHeaderCall)'), 'layout reserves width exactly when rendered');
  check(chat.includes('callEntry.button > 0 && !moreInToolRail ? spacing.md : 0'), 'trailingWidth only adds inter-button gap when both call button and header more button are rendered');
}

console.log(`chat entry flags: ${ck}/${ck} checks passed`);
