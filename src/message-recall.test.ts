import { readFileSync } from 'node:fs';
import { canReeditMessage, isRecalledTask, markTaskRecalled, recallEligibility, reeditContentOf } from './message-recall';
import { messageMenuGroups, messageMenuKeys } from './message-menu-model';
import { selectMenuItems } from './message-select-model';
import { setLanguagePreference, t as translate } from './i18n';
import './i18n-chat';

let p = 0, t = 0;
const ck = (name: string, ok: boolean) => { t++; if (ok) p++; console.log(`${ok ? '✓' : '✗'} ${name}`); };

ck('isRecalledTask reads meta object and meta_json string',
  isRecalledTask({ meta: { recalled: true } })
  && isRecalledTask({ meta_json: '{"recalled":true,"recalled_at":"2026-11-25T00:00:00Z"}' })
  && !isRecalledTask({ meta_json: '{"recalled":false}' })
  && !isRecalledTask({}));

ck('queued own sent task is recallable without interrupt', (() => {
  const r = recallEligibility({ item: { task_id: 't1', status: 'delivered', content: 'hi' }, kind: 'sent', isMine: true, canInterrupt: false });
  return r.allowed && !r.needsInterrupt;
})());

ck('running own sent task requires interrupt capability', (() => {
  const noInt = recallEligibility({ item: { task_id: 't2', status: 'running', content: 'hi' }, kind: 'sent', isMine: true, canInterrupt: false });
  const withInt = recallEligibility({ item: { task_id: 't2', status: 'running', content: 'hi' }, kind: 'sent', isMine: true, canInterrupt: true });
  return !noInt.allowed && withInt.allowed && withInt.needsInterrupt;
})());

ck('replied, reply bubble, local echo, or already recalled are not recallable',
  !recallEligibility({ item: { task_id: 't3', status: 'replied', result: 'ok' }, kind: 'sent', isMine: true, canInterrupt: true }).allowed
  && !recallEligibility({ item: { task_id: 't4', status: 'delivered' }, kind: 'reply', isMine: true, canInterrupt: true }).allowed
  && !recallEligibility({ item: { task_id: 't5', status: 'delivered', _localId: 'loc1' }, kind: 'sent', isMine: true, canInterrupt: true }).allowed
  && !recallEligibility({ item: { task_id: 't6', status: 'cancelled', meta_json: '{"recalled":true}' }, kind: 'sent', isMine: true, canInterrupt: true }).allowed
  && !recallEligibility({ item: { task_id: 't7', status: 'delivered' }, kind: 'sent', isMine: false, canInterrupt: true }).allowed);

ck('markTaskRecalled preserves existing metadata and marks cancelled + recalled', (() => {
  const marked = markTaskRecalled({ task_id: 't1', status: 'delivered', meta_json: '{"client_request_id":"c1"}' }, '2026-11-25T00:00:00Z');
  const parsed = JSON.parse(marked.meta_json!);
  return marked.status === 'cancelled' && parsed.recalled === true && parsed.client_request_id === 'c1' && isRecalledTask(marked);
})());

ck('reeditContentOf strips quote prefix and keeps editable body',
  reeditContentOf('「@通信鸽: 旧消息」\n新的正文内容') === '新的正文内容'
  && reeditContentOf('  直接发的正文  ') === '直接发的正文');

ck('canReeditMessage allows own sent messages in queued/running/replied/local-echo states',
  canReeditMessage({ item: { task_id: 't1', status: 'delivered', content: 'hi' }, kind: 'sent', isMine: true })
  && canReeditMessage({ item: { task_id: 't2', status: 'running', content: 'working' }, kind: 'sent', isMine: true })
  && canReeditMessage({ item: { task_id: 't3', status: 'replied', content: 'done', result: 'ok' }, kind: 'sent', isMine: true })
  && canReeditMessage({ item: { _localId: 'loc1', status: 'failed', content: 'retry me' }, kind: 'sent', isMine: true })
  && canReeditMessage({ item: { task_id: 't4', status: 'replied', content: '「@助手: 旧」\n新内容' }, kind: 'sent', isMine: true }));

ck('canReeditMessage rejects replies, foreign senders, proactive, recalled, and empty text',
  !canReeditMessage({ item: { task_id: 't1', status: 'replied', content: 'hi', result: 'reply' }, kind: 'reply', isMine: true, text: 'reply' })
  && !canReeditMessage({ item: { task_id: 't2', status: 'delivered', content: 'hi' }, kind: 'sent', isMine: false })
  && !canReeditMessage({ item: { task_id: 't3', status: 'delivered', content: 'hi', _proactive: true }, kind: 'sent', isMine: true })
  && !canReeditMessage({ item: { task_id: 't4', status: 'cancelled', content: 'hi', meta_json: '{"recalled":true}' }, kind: 'sent', isMine: true })
  && !canReeditMessage({ item: { task_id: 't5', status: 'replied', content: '   ' }, kind: 'sent', isMine: true, text: '   ' }));

ck('desktop and touch menus include reedit only when hasText & canReedit (and menu phase on touch)',
  JSON.stringify(messageMenuGroups({ hasText: true, canReedit: true })[0].map(i => i.key)) === JSON.stringify(['copy', 'quote', 'reedit'])
  && JSON.stringify(messageMenuGroups({ hasText: true, canReedit: true, canRecall: true })[0].map(i => i.key)) === JSON.stringify(['copy', 'quote', 'reedit', 'recall'])
  && !messageMenuKeys({ hasText: true, canReedit: false }).includes('reedit')
  && !messageMenuKeys({ hasText: false, canReedit: true }).includes('reedit')
  && selectMenuItems({ hasText: true, phase: 'menu', canReedit: true }).some(i => i.key === 'reedit')
  && !selectMenuItems({ hasText: true, phase: 'menu', canReedit: false }).some(i => i.key === 'reedit')
  && !selectMenuItems({ hasText: true, phase: 'select', canReedit: true }).some(i => i.key === 'reedit'));

setLanguagePreference('zh');
const reeditZh = [translate('chat.menu.reedit'), translate('chat.select.reedit')];
setLanguagePreference('en');
const reeditEn = [translate('chat.menu.reedit'), translate('chat.select.reedit')];
setLanguagePreference('zh');
ck('chat.menu.reedit and chat.select.reedit exist in zh and en',
  reeditZh.every(s => s === '重新编辑') && reeditEn.every(s => s === 'Re-edit'));

ck('desktop and touch menus include recall only when canRecall=true',
  messageMenuKeys({ hasText: true, canRecall: true }).includes('recall')
  && !messageMenuKeys({ hasText: true, canRecall: false }).includes('recall')
  && selectMenuItems({ hasText: true, phase: 'menu', canRecall: true }).some(i => i.key === 'recall')
  && !selectMenuItems({ hasText: true, phase: 'menu', canRecall: false }).some(i => i.key === 'recall')
  && !selectMenuItems({ hasText: true, phase: 'select', canRecall: true }).some(i => i.key === 'recall'));

const chatScreen = readFileSync(new URL('./ChatScreen.tsx', import.meta.url), 'utf8');
ck('ChatScreen wires recallTask, chat-recalled-row, chat-recalled-reedit, and menu reedit action',
  chatScreen.includes('recallTask')
  && chatScreen.includes('chat-recalled-row')
  && chatScreen.includes('chat-recalled-reedit')
  && chatScreen.includes('canReedit: canReeditFor(menuFor)')
  && chatScreen.includes("if (key === 'reedit') { setMenuFor(null); fillComposerForReedit(selection.text); return; }")
  && chatScreen.includes("if (key === 'reedit') { fillComposerForReedit(selection.text); return; }")
  && chatScreen.includes('canReedit={canReeditFor(selectFor?.selection)}'));

console.log(`${p}/${t} passed`);
process.exit(p === t ? 0 : 1);
