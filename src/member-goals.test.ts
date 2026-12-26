// #6769 人类成员「近期目标与 OKR」单测：REST 契约解析、长度/8 条 KR/0-100 进度校验、
// 老 Hub 404/405/非 JSON 静默降级、切号/切网缓存隔离、双语 i18n 与双入口挂载契约。
import { readFileSync } from 'node:fs';
import { setLanguagePreference, t } from './i18n';
import './i18n-member-goals';
import './i18n-settings';
import {
  clearMemberGoalsCache,
  fetchMemberGoal,
  fetchNetworkMemberGoals,
  getCachedMemberGoal,
  getCachedNetworkMemberGoals,
  hasMemberGoalContent,
  MEMBER_GOAL_OKR_TEXT_MAX,
  MEMBER_GOAL_OKRS_MAX,
  MEMBER_GOAL_PERIOD_MAX,
  MEMBER_GOAL_TEXT_MAX,
  MemberGoalRequestError,
  memberGoalScopeKey,
  parseMemberGoalDetailResponse,
  parseMemberGoalsMapResponse,
  parseProgressInput,
  putMemberGoal,
  subscribeMemberGoals,
  validateMemberGoalInput,
  type MemberGoalFetchLike,
} from './member-goals';
import { filterSettings, visibleRowKeys } from './settings-model';

let p = 0;
let n = 0;
const ck = (name: string, ok: boolean, extra = '') => {
  n++;
  if (ok) {
    p++;
    console.log(`  ✓ ${name}`);
  } else {
    console.log(`  ✗ ${name}${extra ? ` (${extra})` : ''}`);
  }
};
const read = (rel: string) => readFileSync(new URL(rel, import.meta.url), 'utf8').replace(/\r\n?/g, '\n');

const mockJson = (status: number, body: unknown): MemberGoalFetchLike => async () => ({
  ok: status >= 200 && status < 300,
  status,
  text: async () => (typeof body === 'string' ? body : JSON.stringify(body)),
});

console.log('# 1 REST 解析与字段校验');
{
  const listRes = parseMemberGoalsMapResponse({
    ok: true,
    network_id: 'net_1',
    self_user_id: 'u_alice',
    self_can_edit: true,
    items: {
      u_alice: {
        user_id: 'u_alice',
        period: '2026-Q4',
        goal: '完成三端 OKR 闭环',
        okrs: [
          { id: 'kr_1', text: 'Hub REST 上线', progress: 100 },
          { id: 'kr_2', text: '客户端双入口通过 CI', progress: 80 },
        ],
        updated_at: '2026-12-24T12:00:00Z',
      },
    },
  }, 'net_1');
  ck('解析 member-goals 映射成功', listRes.supported && listRes.selfUserId === 'u_alice' && listRes.selfCanEdit === true && listRes.items.u_alice?.okrs.length === 2);

  const wrongNet = parseMemberGoalsMapResponse({ ok: true, network_id: 'net_other', self_user_id: 'u_1', self_can_edit: true, items: {} }, 'net_1');
  ck('network_id 不匹配时降级为 supported=false', !wrongNet.supported);

  const detailRes = parseMemberGoalDetailResponse({
    ok: true,
    network_id: 'net_1',
    user_id: 'u_alice',
    period: '本月',
    goal: '聚焦稳定性',
    okrs: [{ id: 'k1', text: '零线上 P0', progress: null }],
    updated_at: '2026-12-24T12:10:00Z',
    viewer_can: { edit: true },
  }, 'net_1');
  ck('解析单人 detail 与 viewer_can.edit', detailRes.supported && detailRes.detail.user_id === 'u_alice' && detailRes.detail.viewer_can.edit === true && detailRes.detail.okrs[0].progress === null);

  ck('hasMemberGoalContent: 全空为 false', !hasMemberGoalContent({ period: null, goal: null, okrs: [] }));
  ck('hasMemberGoalContent: 仅有 goal 为 true', hasMemberGoalContent({ period: null, goal: '推进发版', okrs: [] }));
  ck('hasMemberGoalContent: 仅有 okrs 为 true', hasMemberGoalContent({ period: null, goal: null, okrs: [{ id: '1', text: 'KR1', progress: 50 }] }));
}

console.log('# 2 长度 / 8 条 KR / 0-100 进度校验');
{
  ck('period 32 字通过', validateMemberGoalInput({ period: 'a'.repeat(MEMBER_GOAL_PERIOD_MAX), goal: 'ok', okrs: [] }).ok);
  const pOver = validateMemberGoalInput({ period: 'a'.repeat(MEMBER_GOAL_PERIOD_MAX + 1), goal: 'ok', okrs: [] });
  ck('period 33 字被拒', !pOver.ok && pOver.errorKey === 'memberGoals.error.periodTooLong');

  ck('goal 200 字通过', validateMemberGoalInput({ goal: '目'.repeat(MEMBER_GOAL_TEXT_MAX) }).ok);
  const gOver = validateMemberGoalInput({ goal: '目'.repeat(MEMBER_GOAL_TEXT_MAX + 1) });
  ck('goal 201 字被拒', !gOver.ok && gOver.errorKey === 'memberGoals.error.goalTooLong');

  const eightOkrs = Array.from({ length: MEMBER_GOAL_OKRS_MAX }, (_, i) => ({ text: `KR ${i + 1}`, progress: i * 10 }));
  const v8 = validateMemberGoalInput({ period: '2026-Q4', goal: '交付', okrs: [...eightOkrs, { text: '   ', progress: '' }] });
  ck('8 条有效 KR + 1 条空行清理后通过', v8.ok && v8.body.okrs.length === 8);

  const nineOkrs = Array.from({ length: MEMBER_GOAL_OKRS_MAX + 1 }, (_, i) => ({ text: `KR ${i + 1}`, progress: null }));
  const v9 = validateMemberGoalInput({ okrs: nineOkrs });
  ck('9 条 KR 被拒', !v9.ok && v9.errorKey === 'memberGoals.error.tooManyOkrs');

  const krOver = validateMemberGoalInput({ okrs: [{ text: 'x'.repeat(MEMBER_GOAL_OKR_TEXT_MAX + 1), progress: 50 }] });
  ck('单条 KR > 200 字被拒', !krOver.ok && krOver.errorKey === 'memberGoals.error.okrTooLong');

  ck('progress 空串 → null', (() => { const r = parseProgressInput('  '); return r.ok && r.value === null; })());
  ck('progress "0" → 0', (() => { const r = parseProgressInput('0'); return r.ok && r.value === 0; })());
  ck('progress "100%" → 100', (() => { const r = parseProgressInput('100%'); return r.ok && r.value === 100; })());
  ck('progress "101" 被拒', !parseProgressInput('101').ok);
  ck('progress "-1" 被拒', !parseProgressInput('-1').ok);
  ck('progress "50.5" 被拒', !parseProgressInput('50.5').ok);
  const badProg = validateMemberGoalInput({ okrs: [{ text: 'KR1', progress: '120' }] });
  ck('validateMemberGoalInput 拒绝越界进度', !badProg.ok && badProg.errorKey === 'memberGoals.error.invalidProgress');
}

console.log('# 3 老 Hub 404/405/非 JSON 静默降级');
{
  clearMemberGoalsCache();
  const cfg = { serverUrl: 'https://old.example.com', profileId: 'p_old', token: 'tok_old' };
  const r404 = await fetchNetworkMemberGoals(cfg, 'net_1', mockJson(404, { error: 'not found' }));
  ck('list 404 → supported=false 零报错', !r404.supported && Object.keys(r404.items).length === 0);

  const r405 = await fetchMemberGoal(cfg, 'net_1', 'me', mockJson(405, { error: 'method not allowed' }));
  ck('single 405 → supported=false 零报错', !r405.supported && r405.detail === null);

  const rHtml = await fetchNetworkMemberGoals(cfg, 'net_2', mockJson(200, '<!doctype html><html>old spa</html>'));
  ck('200 非 JSON HTML → supported=false 零报错', !rHtml.supported);

  const rSingleHtml = await fetchMemberGoal(cfg, 'net_2', 'me', mockJson(200, '<html>fallback</html>'));
  ck('single 200 非 JSON → supported=false 零报错', !rSingleHtml.supported);

  let got403 = false;
  try {
    await putMemberGoal(cfg, 'net_1', 'u_other', { goal: 'test' }, mockJson(403, { ok: false, error: 'forbidden' }));
  } catch (e) {
    got403 = e instanceof MemberGoalRequestError && e.status === 403;
  }
  ck('PUT 403 抛出 MemberGoalRequestError(403)', got403);
}

console.log('# 4 切号 / 切网严格隔离与跨入口同步');
{
  clearMemberGoalsCache();
  const cfgA = { serverUrl: 'https://hub.example.com', profileId: 'p_a', token: 'tok_a' };
  const cfgB = { serverUrl: 'https://hub.example.com', profileId: 'p_b', token: 'tok_b' };
  ck('scope key 按 [serverUrl, profileId, token, networkId] 区分',
    memberGoalScopeKey(cfgA, 'net_1') !== memberGoalScopeKey(cfgB, 'net_1')
    && memberGoalScopeKey(cfgA, 'net_1') !== memberGoalScopeKey(cfgA, 'net_2'));

  await fetchNetworkMemberGoals(cfgA, 'net_1', mockJson(200, {
    ok: true,
    network_id: 'net_1',
    self_user_id: 'u_a',
    self_can_edit: true,
    items: { u_a: { user_id: 'u_a', period: '2026-Q4', goal: 'A 的目标', okrs: [], updated_at: null } },
  }));
  await fetchNetworkMemberGoals(cfgB, 'net_1', mockJson(200, {
    ok: true,
    network_id: 'net_1',
    self_user_id: 'u_b',
    self_can_edit: true,
    items: { u_b: { user_id: 'u_b', period: '本月', goal: 'B 的目标', okrs: [], updated_at: null } },
  }));

  ck('账号 A 缓存不被账号 B 污染', getCachedNetworkMemberGoals(cfgA, 'net_1')?.items.u_a?.goal === 'A 的目标' && !getCachedNetworkMemberGoals(cfgA, 'net_1')?.items.u_b);
  ck('账号 B 缓存不被账号 A 污染', getCachedNetworkMemberGoals(cfgB, 'net_1')?.items.u_b?.goal === 'B 的目标' && !getCachedNetworkMemberGoals(cfgB, 'net_1')?.items.u_a);
  ck('不同网络 net_2 无缓存残留', getCachedNetworkMemberGoals(cfgA, 'net_2') === undefined);

  let notifyA = 0;
  let notifyB = 0;
  const unsubA = subscribeMemberGoals(cfgA, 'net_1', () => { notifyA++; });
  const unsubB = subscribeMemberGoals(cfgB, 'net_1', () => { notifyB++; });

  let capturedPath = '';
  let capturedBody = '';
  const putMock: MemberGoalFetchLike = async (url, init) => {
    capturedPath = url;
    capturedBody = String(init?.body ?? '');
    return {
      ok: true,
      status: 200,
      text: async () => JSON.stringify({
        ok: true,
        network_id: 'net_1',
        user_id: 'u_a',
        period: '2026-Q4',
        goal: 'A 更新后的目标',
        okrs: [{ id: 'kr_1', text: '完成 PR2', progress: 90 }],
        updated_at: '2026-12-24T12:30:00Z',
        viewer_can: { edit: true },
      }),
    };
  };

  const saved = await putMemberGoal(cfgA, 'net_1', 'me', {
    period: ' 2026-Q4 ',
    goal: ' A 更新后的目标 ',
    okrs: [{ text: '完成 PR2', progress: 90 }],
  }, putMock);
  unsubA();
  unsubB();

  ck('PUT URL 与 body 符合 REST 契约', capturedPath === 'https://hub.example.com/api/networks/net_1/member-goals/me' && capturedBody.includes('"period":"2026-Q4"') && capturedBody.includes('"progress":90'));
  ck('PUT 保存后更新 A 的 list/single 缓存且仅通知 A 作用域',
    saved.goal === 'A 更新后的目标'
    && getCachedNetworkMemberGoals(cfgA, 'net_1')?.items.u_a?.goal === 'A 更新后的目标'
    && getCachedMemberGoal(cfgA, 'net_1', 'me')?.detail?.okrs.length === 1
    && notifyA === 1
    && notifyB === 0);

  clearMemberGoalsCache();
  ck('clearMemberGoalsCache 清空全部作用域', getCachedNetworkMemberGoals(cfgA, 'net_1') === undefined && getCachedNetworkMemberGoals(cfgB, 'net_1') === undefined);
}

console.log('# 5 双语 i18n 与设置搜索 / 双入口挂载契约');
{
  const i18nSrc = read('./i18n-member-goals.ts');
  const keys = [...i18nSrc.matchAll(/'(memberGoals\.[^']+)'\s*:/g)].map(m => m[1]);
  ck(`memberGoals i18n 键覆盖完整 (${keys.length} 条)`, keys.length >= 30);
  const badFooterWords: string[] = [];
  for (const lang of ['zh', 'en'] as const) {
    setLanguagePreference(lang);
    for (const k of keys) {
      const val = t(k, { n: 2, max: 8, name: 'Alex', period: '2026-Q4' });
      if (val === k || /下面|下方|以下|below/i.test(val)) badFooterWords.push(`${lang}:${k}`);
    }
  }
  setLanguagePreference('zh');
  ck('全部 memberGoals 双语文案均已注册且不含禁用方位词', badFooterWords.length === 0, badFooterWords.join(', '));

  for (const q of ['OKR', 'okr', '近期目标', '目标', 'goals', 'key result']) {
    const filtered = filterSettings(q, {});
    ck(`设置搜索「${q}」命中账号分类下的 goals 行`, visibleRowKeys(q, filtered)?.has('account.goals') === true);
  }

  const settingsSrc = read('./SettingsScreen.tsx');
  const phoneSrc = read('./SettingsPhonePages.tsx');
  const editorSrc = read('./UserGoalOkrEditor.tsx');
  const orgSrc = read('./OrgChart.tsx');

  ck('SettingsScreen 紧邻 UserAvatarEditor 下方挂载 UserGoalOkrEditor',
    /<UserAvatarEditor cfg=\{cfg\} \/> : null\}\s*\{show\('account', 'goals'\) \? <UserGoalOkrEditor cfg=\{cfg\} networkId=\{me\.networkId \|\| cfg\.networkId\} \/> : null\}/.test(settingsSrc));
  ck('SettingsPhonePages 紧邻 UserAvatarEditor 下方挂载 UserGoalOkrEditor',
    /<UserAvatarEditor cfg=\{cfg\} \/> : null\}\s*\{show\('account', 'goals'\) \? <UserGoalOkrEditor cfg=\{cfg\} networkId=\{ctx\.me\.networkId \|\| cfg\.networkId\} \/> : null\}/.test(phoneSrc));
  ck('UserGoalOkrEditor 走单行 SettingsGroup+SettingsRow、DialogFrame、ui-text、onThemeChange 且无原始 Modal',
    editorSrc.includes('<SettingsGroup testID="user-goal-okr-editor">')
    && editorSrc.includes('<SettingsRow')
    && editorSrc.includes('<DialogFrame')
    && !/<Modal\b/.test(editorSrc)
    && editorSrc.includes("from './ui-text'")
    && editorSrc.includes('onThemeChange(() => { styles = makeStyles(); });'));
  ck('OrgChart 挂载我的目标快捷条、成员行目标摘要/OKR 徽章与成员详情/编辑弹窗',
    orgSrc.includes('testID="org-my-goal-strip"')
    && orgSrc.includes('testID="org-phone-my-goal-strip"')
    && orgSrc.includes('testID="org-member-goal-dialog"')
    && orgSrc.includes('testID="org-sheet-member-goals"')
    && orgSrc.includes('<MemberGoalOkrDialog'));
}

console.log('# 6 P1 评审回归守卫（#94030：防误删清空、32 字长周期不溢出、44×44 触控盒）');
{
  const editorSrc = read('./UserGoalOkrEditor.tsx');
  const orgSrc = read('./OrgChart.tsx');

  // P1-1：「清空」仅清空草稿并提示，不直接调用 submitPayload / putMemberGoal
  const clearBlock = editorSrc.slice(editorSrc.indexOf('const handleClear ='), editorSrc.indexOf('const footer ='));
  ck('P1-1: handleClear 只清空本地草稿，不直接提交服务端',
    clearBlock.includes("setPeriod('')")
    && clearBlock.includes("setGoal('')")
    && clearBlock.includes('setClearedDraft(true)')
    && !clearBlock.includes('submitPayload')
    && !clearBlock.includes('putMemberGoal'));
  ck('P1-1: 清空草稿后展示需点保存才生效的提示条',
    editorSrc.includes('testID="member-goal-clear-hint"')
    && editorSrc.includes("t('memberGoals.draftClearedHint')"));

  // 验证模拟清空草稿后直接保存仅发起 1 次 PUT { period: null, goal: null, okrs: [] }
  clearMemberGoalsCache();
  const cfgC = { serverUrl: 'https://hub.example.com', profileId: 'p_clear', token: 'tok_clear' };
  let putCalls = 0;
  let lastPutBody = '';
  const clearPutMock: MemberGoalFetchLike = async (_url, init) => {
    putCalls++;
    lastPutBody = String(init?.body ?? '');
    return {
      ok: true,
      status: 200,
      text: async () => JSON.stringify({
        ok: true,
        network_id: 'net_clear',
        user_id: 'u_clear',
        period: null,
        goal: null,
        okrs: [],
        updated_at: '2026-12-26T02:20:00Z',
        viewer_can: { edit: true },
      }),
    };
  };
  await fetchNetworkMemberGoals(cfgC, 'net_clear', mockJson(200, {
    ok: true,
    network_id: 'net_clear',
    self_user_id: 'u_clear',
    self_can_edit: true,
    items: {
      u_clear: {
        user_id: 'u_clear',
        period: 'W'.repeat(32),
        goal: '原目标',
        okrs: Array.from({ length: 8 }, (_, i) => ({ id: `k${i + 1}`, text: `KR ${i + 1}`, progress: i * 10 })),
        updated_at: '2026-12-25T00:00:00Z',
      },
    },
  }));
  // 取消/关闭零写入：缓存中 8 条 KR 仍完好
  ck('P1-1: 未点保存前 0 次 PUT 且原 8 条 KR 缓存完好',
    putCalls === 0 && getCachedNetworkMemberGoals(cfgC, 'net_clear')?.items.u_clear?.okrs.length === 8);
  // 显式点保存提交清空：仅 1 次 PUT 且清空缓存条目
  await putMemberGoal(cfgC, 'net_clear', 'me', { period: null, goal: null, okrs: [] }, clearPutMock);
  ck('P1-1: 显式保存清空仅发起 1 次 PUT 并移除空条目',
    putCalls === 1
    && lastPutBody === '{"period":null,"goal":null,"okrs":[]}'
    && getCachedNetworkMemberGoals(cfgC, 'net_clear')?.items.u_clear === undefined);
  clearMemberGoalsCache();

  // P1-2：32 字合法长 period 在快捷条单行省略不压编辑钮，在详情面板可换行不撑破 390px
  const stripBlock = orgSrc.slice(orgSrc.indexOf('function MyGoalQuickStrip'), orgSrc.indexOf('function PersonLine'));
  ck('P1-2: MyGoalQuickStrip 周期徽章限宽、可收缩并单行尾部省略，不挤压编辑钮',
    stripBlock.includes('testID={`${testID}-period`}')
    && stripBlock.includes('flexShrink: 1')
    && stripBlock.includes('minWidth: 0')
    && stripBlock.includes("overflow: 'hidden'")
    && stripBlock.includes('ellipsizeMode="tail"'));
  ck('P1-2: MemberGoalDetailBody 详情卡片与周期徽章支持折行、maxWidth 100% 与长词断行',
    /detailHeaderRow:\s*\{[^}]*flexWrap:\s*'wrap'/.test(editorSrc)
    && /periodBadge:\s*\{[^}]*maxWidth:\s*'100%'[^}]*minWidth:\s*0[^}]*flexShrink:\s*1/.test(editorSrc)
    && /periodBadgeText:\s*\{[\s\S]*?overflowWrap:\s*'anywhere'/.test(editorSrc));
  ck('P1-2: 设置行摘要对 32 字长周期自动截断以保留 KR 计数',
    editorSrc.includes("periodChars.length > 14 ? `${periodChars.slice(0, 12).join('')}…` : rawPeriod"));

  // P1-3：删除钮与底栏三按钮真实触控盒 ≥ 44×44，不只依赖 hitSlop
  ck('P1-3: KR 删除按钮真实尺寸 ≥ 44×44 且不靠 hitSlop',
    /removeBtn:\s*\{[^}]*width:\s*44,[^}]*height:\s*44,[^}]*minWidth:\s*44,[^}]*minHeight:\s*44/.test(editorSrc)
    && !editorSrc.includes('hitSlop={6}'));
  ck('P1-3: 弹窗底栏 清空/取消/保存 三按钮实际尺寸 ≥ 44×44',
    /ghostBtn:\s*\{[^}]*minWidth:\s*44,[^}]*minHeight:\s*44/.test(editorSrc)
    && /cancelBtn:\s*\{[^}]*minWidth:\s*44,[^}]*minHeight:\s*44/.test(editorSrc)
    && /saveBtn:\s*\{[^}]*minWidth:\s*44,[^}]*minHeight:\s*44/.test(editorSrc));
}

console.log(`\n${p}/${n} passed`);
process.exit(p === n ? 0 : 1);
