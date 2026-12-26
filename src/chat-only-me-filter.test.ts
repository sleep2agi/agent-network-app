// @ts-nocheck -- repository test scripts run directly under Bun.
// #6143 — 聊天消息「只看与我相关（Only Me）」纯过滤模型、回复链路归属、排除 scheduler/他人/peer 节点、
// 按账号隔离持久化、1v1 私信处理、防误解空态与 UI 接线完整单测
// run: bun src/chat-only-me-filter.test.ts
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  filterOnlyMeMessages,
  hydrateOnlyMe,
  isSentByCurrentUser,
  isSentToCurrentUser,
  onlyMeAccountScope,
  onlyMeStorageKey,
  parseStoredOnlyMe,
  persistOnlyMe,
  readOnlyMeSync,
  resetOnlyMeMemoryForTest,
  supportsOnlyMeFilter,
  type OnlyMeFilterContext,
  type OnlyMeMessageLike,
} from './chat-only-me-filter';
import { setLanguagePreference, t } from './i18n';
import './i18n-chat-only-me';

let pass = 0;
let total = 0;
const ck = (name: string, cond: boolean, detail?: unknown) => {
  total++;
  if (cond) {
    pass++;
    console.log('✅', name);
  } else {
    console.error('❌', name, detail ?? '');
  }
};

const ctxTang: OnlyMeFilterContext = {
  alias: '通信鸽',
  currentUsername: 'tang',
  currentUserId: 'u_tang',
};

// 1. Direct sent-by-me & sent-to-me classification
{
  ck('识别当前用户发出的任务（from_name / from_username / from_user_id / _localId / 历史 api）',
    isSentByCurrentUser({ task_id: 't1', from_name: 'tang', to_name: '通信鸽' }, ctxTang)
    && isSentByCurrentUser({ task_id: 't2', from_username: 'tang', to_name: '通信鸽' }, ctxTang)
    && isSentByCurrentUser({ task_id: 't3', from_user_id: 'u_tang', from_name: 'display-alias', to_name: '通信鸽' }, ctxTang)
    && isSentByCurrentUser({ _localId: 'loc-1', from_name: 'anything', to_name: '通信鸽' }, ctxTang)
    && isSentByCurrentUser({ task_id: 't4', from_name: 'api', to_name: '通信鸽' }, ctxTang));

  ck('严格排除 scheduler、hub、其他同事、带 from_node_id 节点与出站 peer 行',
    !isSentByCurrentUser({ task_id: 's1', from_name: 'scheduler', to_name: '通信鸽', content: '[scheduled by agent] check' }, ctxTang)
    && !isSentByCurrentUser({ task_id: 's2', from_name: 'tang', to_name: '通信鸽', content: '[scheduled by agent] check' }, ctxTang)
    && !isSentByCurrentUser({ task_id: 's3', from_name: 'tang', to_name: '通信鸽', meta: { scheduled: true } }, ctxTang)
    && !isSentByCurrentUser({ task_id: 'h1', from_name: 'hub', to_name: '通信鸽' }, ctxTang)
    && !isSentByCurrentUser({ task_id: 'o1', from_name: 'admin', to_name: '通信鸽' }, ctxTang)
    && !isSentByCurrentUser({ task_id: 'o2', from_user_id: 'u_admin', from_name: 'tang', to_name: '通信鸽' }, ctxTang)
    && !isSentByCurrentUser({ task_id: 'n1', from_node_id: 'n_peer', from_name: 'tang', to_name: '通信鸽' }, ctxTang)
    && !isSentByCurrentUser({ task_id: 'out1', from_name: '通信鸽', to_name: '通信鸽2号' }, ctxTang));

  ck('识别直接发送给我的消息（_proactive / to_name / to_username / to_user_id），排除发给节点的 to_node_id',
    isSentToCurrentUser({ task_id: 'dm_1', _proactive: true, from_name: '通信鸽', to_name: 'tang' }, ctxTang)
    && isSentToCurrentUser({ task_id: 'to_1', from_name: '通信鸽', to_name: 'tang' }, ctxTang)
    && isSentToCurrentUser({ task_id: 'to_2', from_name: '通信鸽', to_username: 'tang' }, ctxTang)
    && isSentToCurrentUser({ task_id: 'to_3', from_name: '通信鸽', to_user_id: 'u_tang' }, ctxTang)
    && !isSentToCurrentUser({ task_id: 'to_node', from_name: '通信鸽', to_name: 'tang', to_node_id: 'n_fake' }, ctxTang)
    && !isSentToCurrentUser({ task_id: 'to_other', from_name: '通信鸽', to_name: 'admin' }, ctxTang));
}

// 2. Full timeline filtering: preserves order, keeps replies/turns, excludes scheduler/others/shared-thread peer turns
{
  const timeline: OnlyMeMessageLike[] = [
    // index 0 (newest): scheduler cron — MUST BE EXCLUDED
    { task_id: 't_sched', from_name: 'scheduler', to_name: '通信鸽', content: '[scheduled by agent] 巡检', thread_id: 'shared_thr' },
    // index 1: colleague admin's task — MUST BE EXCLUDED
    { task_id: 't_admin', from_name: 'admin', to_name: '通信鸽', content: 'admin 的任务', turn_id: 'turn_admin', thread_id: 'shared_thr' },
    // index 2: reply to admin's task — MUST BE EXCLUDED
    { task_id: 'r_admin', from_node_id: 'n_pigeon', from_name: '通信鸽', to_name: 'admin', in_reply_to: 't_admin', turn_id: 'turn_admin' },
    // index 3: peer agent -> agent outgoing — MUST BE EXCLUDED
    { task_id: 't_peer', from_name: '通信鸽', to_name: '通信鸽2号', content: '派单给2号', thread_id: 'shared_thr' },
    // index 4: follow-up reply linked to my reply via multi-hop in_reply_to — MUST BE KEPT
    { task_id: 'r_tang_2', from_node_id: 'n_pigeon', from_name: '通信鸽', meta_json: JSON.stringify({ in_reply_to: 'r_tang_1' }) },
    // index 5: process/reply row linked via in_reply_to + turn_id to my task — MUST BE KEPT
    { task_id: 'r_tang_1', from_node_id: 'n_pigeon', from_name: '通信鸽', in_reply_to: 't_tang_1', turn_id: 'turn_tang' },
    // index 6: proactive report directly to me — MUST BE KEPT
    { task_id: 'dm_proactive', _proactive: true, from_name: '通信鸽', to_name: 'tang', content: '' },
    // index 7: my task to 通信鸽 — MUST BE KEPT (carries its own result/attachments/steps)
    { task_id: 't_tang_1', from_name: 'tang', to_name: '通信鸽', content: '帮我查一下', turn_id: 'turn_tang', thread_id: 'shared_thr' },
    // index 8 (oldest): local optimistic echo — MUST BE KEPT
    { _localId: 'loc_99', from_name: '我', to_name: '通信鸽', content: '刚发出的消息' },
  ];

  const kept = filterOnlyMeMessages(timeline, ctxTang);
  const keptIds = kept.map(m => m.task_id ?? m._localId);
  ck('过滤精确保留我发出、发给我、以及多跳回复链路，严格排除 scheduler/同事/peer 转发，且 100% 保持原顺序',
    JSON.stringify(keptIds) === JSON.stringify(['r_tang_2', 'r_tang_1', 'dm_proactive', 't_tang_1', 'loc_99']),
    keptIds);

  // Empty result when conversation only contains scheduler & other people's messages
  const onlyOthers = filterOnlyMeMessages(timeline.slice(0, 4), ctxTang);
  ck('仅含 scheduler 与他人消息时返回空数组（触发防误解空态）', onlyOthers.length === 0);
}

// 3. Identity-pending safety ('我'): still excludes scheduler, hub, nodes, and outgoing rows
{
  const pendingCtx: OnlyMeFilterContext = { alias: '通信鸽', currentUsername: '我' };
  const rows: OnlyMeMessageLike[] = [
    { task_id: 's1', from_name: 'scheduler', to_name: '通信鸽' },
    { task_id: 'n1', from_node_id: 'n_2', from_name: '通信鸽2号', to_name: '通信鸽' },
    { task_id: 'o1', from_name: '通信鸽', to_name: '通信鸽2号' },
    { task_id: 'other_human', from_name: 'admin', to_name: '通信鸽' },
    { task_id: 'dm1', _proactive: true, from_name: '通信鸽' },
    { _localId: 'loc1', from_name: '我', to_name: '通信鸽' },
  ];
  const kept = filterOnlyMeMessages(rows, pendingCtx).map(r => r.task_id ?? r._localId);
  ck('用户名尚未就绪（"我"）时仍严格屏蔽 scheduler/节点/他人，仅保留本地回显与个人主动消息',
    JSON.stringify(kept) === JSON.stringify(['dm1', 'loc1']), kept);
}

// 4. 1v1 DM support check
{
  ck('仅共享 Agent 会话展示「只看与我相关」开关，1v1 人类私信平滑隐藏',
    supportsOnlyMeFilter('agent') === true
    && supportsOnlyMeFilter('dm') === false);
}

// 5. Account-scoped persistence: default false, persists across reload, zero cross-account leakage
{
  resetOnlyMeMemoryForTest();
  const backing = new Map<string, string>();
  const store = {
    getItem: async (k: string) => backing.get(k) ?? null,
    setItem: async (k: string, v: string) => { backing.set(k, v); },
  };
  const scopeTang = onlyMeAccountScope({ profileId: 'prof_tang', serverUrl: 'https://hub.a', username: 'tang' });
  const scopeAdmin = onlyMeAccountScope({ profileId: 'prof_admin', serverUrl: 'https://hub.a', username: 'admin' });

  ck('未保存时默认关闭 false，非法值安全解析为 false',
    readOnlyMeSync(scopeTang) === false
    && parseStoredOnlyMe(null) === false
    && parseStoredOnlyMe('0') === false
    && parseStoredOnlyMe('invalid') === false
    && parseStoredOnlyMe('1') === true);

  await persistOnlyMe(scopeTang, true, store);
  ck('tang 开启后同步缓存与持久化生效，切到 admin 账号绝不串状态',
    readOnlyMeSync(scopeTang) === true
    && readOnlyMeSync(scopeAdmin) === false
    && onlyMeStorageKey(scopeTang) !== onlyMeStorageKey(scopeAdmin));

  // Simulate cold restart: clear in-memory cache and re-hydrate from backing store
  resetOnlyMeMemoryForTest();
  const hydratedTang = await hydrateOnlyMe(scopeTang, store);
  const hydratedAdmin = await hydrateOnlyMe(scopeAdmin, store);
  ck('模拟重启后按账号精确恢复：tang=true，admin=false',
    hydratedTang === true && hydratedAdmin === false);

  await persistOnlyMe(scopeTang, false, store);
  resetOnlyMeMemoryForTest();
  ck('关闭并持久化后重启恢复为 false', (await hydrateOnlyMe(scopeTang, store)) === false);
}

// 6. Bilingual i18n copy & interpolation check
{
  setLanguagePreference('zh');
  const zhBody = t('chat.onlyMe.emptyBody', { count: 12 });
  const zhLabel = t('chat.onlyMe.label');
  const zhA11yOn = t('chat.onlyMe.a11yOn');
  const zhA11yOff = t('chat.onlyMe.a11yOff');
  setLanguagePreference('en');
  const enBody = t('chat.onlyMe.emptyBody', { count: 12 });
  const enLabel = t('chat.onlyMe.label');
  const enA11yOn = t('chat.onlyMe.a11yOn');
  const enA11yOff = t('chat.onlyMe.a11yOff');
  setLanguagePreference('zh');
  ck('中英双语文案与开/关读屏标签完整且 {count} 正常插值无残余花括号',
    zhLabel === '只看与我相关'
    && zhA11yOn === '只看与我相关，开'
    && zhA11yOff === '只看与我相关，关'
    && enLabel === 'Only me'
    && enA11yOn === 'Only me, on'
    && enA11yOff === 'Only me, off'
    && zhBody.includes('12') && !zhBody.includes('{')
    && enBody.includes('12') && !enBody.includes('{'));
}

// 7. Source-level UI wiring guards
{
  const chatSrc = readFileSync(join(import.meta.dir, 'ChatScreen.tsx'), 'utf8').replace(/\r\n?/g, '\n');
  const ctrlSrc = readFileSync(join(import.meta.dir, 'ChatOnlyMeControl.tsx'), 'utf8').replace(/\r\n?/g, '\n');
  const dmSrc = readFileSync(join(import.meta.dir, 'DmChatScreen.tsx'), 'utf8').replace(/\r\n?/g, '\n');

  ck('ChatScreen 接入 ChatOnlyMeToggle、ChatOnlyMeEmptyState、visibleMessages、按账号持久化与时间分组/搜索对齐，且分离窗不破坏标题栏拖动/居中',
    chatSrc.includes("{!windowChrome && (headerLayout.onlyMeMode !== 'info' || onlyMe) ? (\n          <ChatOnlyMeToggle")
    && chatSrc.includes("onlyMe: headerLayout.onlyMeMode === 'info' ? onlyMe : undefined")
    && chatSrc.includes("case 'onlyMe': setInfoOpen(false); toggleOnlyMe(!onlyMe); return;")
    && chatSrc.includes('testID="chat-only-me-popout-bar"')
    && chatSrc.includes('<ChatOnlyMeEmptyState hiddenCount={messages.length} onShowAll={() => toggleOnlyMe(false)} />')
    && chatSrc.includes('data={visibleMessages}')
    && chatSrc.includes('visibleMessages[index + 1]?.created_at')
    && chatSrc.includes('onlyMeAccountScope(')
    && chatSrc.includes('loadChatOnlyMe(onlyMeScope)')
    && chatSrc.includes('saveChatOnlyMe(onlyMeScope, next)'));

  ck('ChatOnlyMeControl 具备 switch 角色、iconOnly 44×44 带勾人像 + tonalBg 非纯色区分、读屏开关态、一键显示全部按钮且无裸 Modal',
    ctrlSrc.includes('testID="chat-only-me-toggle"')
    && ctrlSrc.includes('iconOnly = false')
    && ctrlSrc.includes('testID="chat-only-me-icon-off"')
    && ctrlSrc.includes('testID="chat-only-me-icon-on"')
    && ctrlSrc.includes('testID="chat-only-me-check-badge"')
    && ctrlSrc.includes("t(enabled ? 'chat.onlyMe.a11yOn' : 'chat.onlyMe.a11yOff')")
    && ctrlSrc.includes('Math.max(44, ds(44))')
    && ctrlSrc.includes('testID="chat-only-me-empty"')
    && ctrlSrc.includes('testID="chat-only-me-show-all"')
    && !/<Modal[\s>]/.test(ctrlSrc));

  ck('DmChatScreen 1v1 私信保持干净无多余「只看我」开关',
    !dmSrc.includes('ChatOnlyMeToggle'));
}

console.log(`\nSUMMARY: ${pass}/${total} passed`);
if (pass !== total) process.exit(1);
