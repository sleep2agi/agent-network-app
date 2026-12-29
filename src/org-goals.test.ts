// @ts-nocheck -- repository test scripts run directly under Bun.
// #6761 / #6763 — 组织近期大目标 REST 契约、老 Hub 404 静默降级、上级继承、200 字校验、右键菜单新旧兼容、
// 账号/网络缓存隔离、同步在线 Agent 筛选与 AgentOrgScreen / OrgGoalCard 接线完整单测。
// run: bun src/org-goals.test.ts
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  applyOrgGoalDetailToSnapshot,
  buildOrgGoalBroadcast,
  canEditOrgGoal,
  clearOrgGoalsCache,
  createOrgGoalDetailReader,
  DEFAULT_ORG_GOAL_TEMPLATE,
  deriveOrgGoalAncestors,
  fetchOrgGoalDetail,
  fetchOrgGoals,
  isOrgGoalForbiddenError,
  isSameOrgGoalSession,
  ORG_GOAL_DOC_MAX_CHARS,
  ORG_GOAL_MAX_CHARS,
  ORG_ROOT_SCOPE_ID,
  peekOrgGoals,
  putOrgGoal,
  resolveFreshOrgGoalDetail,
  resolveOrgGoalSavePayload,
  selectOrgGoalSyncTargets,
  shouldLoadOrgGoalDocForEditor,
  validateOrgGoalInput,
  type OrgGoalsSnapshot,
} from './org-goals';
import { clearSwrMemoryCaches } from './swr-cache';
import { DEPT_MENU_LABEL_KEY, deptMenuActions } from './agent-org-dept-menu';
import { agentOrgTranslations } from './i18n-agent-org';
import type { Department } from './org-model';
import type { PlacedAgent } from './agent-org-model';
import type { HubConfig } from './api';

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

const dept = (id: string, name: string, parent_id: string | null = null, extra: Partial<Department> = {}): Department => ({
  id, name, parent_id, leader_user_id: null, sort: 0, member_count: 0, ...extra,
});

const cfgA: HubConfig = { serverUrl: 'https://hub-a.example', token: 'utok_a', networkId: 'net_1' };
const cfgB: HubConfig = { serverUrl: 'https://hub-a.example', token: 'utok_b', networkId: 'net_1' };

// 1. Old Hub 404 / 405 / non-JSON graceful null downgrade + account/network cache isolation
{
  clearOrgGoalsCache();
  const prevFetch = globalThis.fetch;
  const requests: Array<{ url: string; method: string; body?: string }> = [];

  try {
    // 404 -> null
    globalThis.fetch = (async (url: string, init?: RequestInit) => {
      requests.push({ url: String(url), method: init?.method ?? 'GET', body: init?.body ? String(init.body) : undefined });
      return new Response('Not Found', { status: 404, headers: { 'Content-Type': 'text/plain' } });
    }) as any;
    const old404 = await fetchOrgGoals(cfgA, 'net_1');
    const oldDetail404 = await fetchOrgGoalDetail(cfgA, 'net_1', 'root');

    // 405 & non-JSON 200 -> null
    globalThis.fetch = (async () => new Response('<html>legacy</html>', { status: 200, headers: { 'Content-Type': 'text/html' } })) as any;
    const nonJson = await fetchOrgGoals(cfgA, 'net_1');

    ck('老 Hub 返回 404 / 非 JSON 时 fetchOrgGoals 与 fetchOrgGoalDetail 优雅返回 null 零报错',
      old404 === null && oldDetail404 === null && nonJson === null
      && peekOrgGoals(cfgA, 'net_1') === null);

    // Valid Hub response + strict [serverUrl, token, networkId] cache isolation
    globalThis.fetch = (async (url: string, init?: RequestInit) => {
      const u = String(url);
      if (init?.method === 'PUT') {
        const parsed = JSON.parse(String(init.body ?? '{}'));
        return new Response(JSON.stringify({
          ok: true,
          network_id: 'net_1',
          scope_id: 'dept_tmai',
          goal: parsed.goal,
          doc: parsed.doc,
          has_doc: Boolean(parsed.doc),
          updated_at: '2026-12-24T12:20:00Z',
          ancestors: [{ scope_id: 'root', name: '全网组织', goal: '全网 Q4 提效' }],
          viewer_can: { edit: true },
        }), { status: 200, headers: { 'Content-Type': 'application/json' } });
      }
      if (u.endsWith('/org-goals/dept_tmai')) {
        return new Response(JSON.stringify({
          ok: true,
          network_id: 'net_1',
          scope_id: 'dept_tmai',
          goal: '交付多端体验闭环',
          doc: '## 1. 近期核心目标\n- 闭环验收',
          has_doc: true,
          updated_at: '2026-12-24T12:10:00Z',
          ancestors: [{ scope_id: 'root', name: '全网组织', goal: '全网 Q4 提效' }],
          viewer_can: { edit: true },
        }), { status: 200, headers: { 'Content-Type': 'application/json' } });
      }
      return new Response(JSON.stringify({
        ok: true,
        network_id: 'net_1',
        root: { scope_id: 'root', goal: '全网 Q4 提效', has_doc: false, updated_at: '2026-12-24T12:00:00Z', viewer_can: { edit: true } },
        departments: {
          dept_tmai: { scope_id: 'dept_tmai', goal: '交付多端体验闭环', has_doc: true, updated_at: '2026-12-24T12:10:00Z', viewer_can: { edit: true } },
        },
      }), { status: 200, headers: { 'Content-Type': 'application/json' } });
    }) as any;

    const snapA = await fetchOrgGoals(cfgA, 'net_1');
    const detailA = await fetchOrgGoalDetail(cfgA, 'net_1', 'dept_tmai');
    const updated = await putOrgGoal(cfgA, 'net_1', 'dept_tmai', { goal: '新目标：客户端丝滑交付', doc: DEFAULT_ORG_GOAL_TEMPLATE });

    ck('正常 REST 读写成功并刷新本账号缓存，切换账号或网络严格隔离不串数据',
      snapA?.root.goal === '全网 Q4 提效'
      && detailA?.doc?.includes('闭环验收')
      && updated.goal === '新目标：客户端丝滑交付'
      && peekOrgGoals(cfgA, 'net_1')?.departments.dept_tmai?.goal === '新目标：客户端丝滑交付'
      && peekOrgGoals(cfgB, 'net_1') === null
      && peekOrgGoals(cfgA, 'net_2') === null);

    // PUT error (403 / ok:false) rejects without polluting cache
    globalThis.fetch = (async () => new Response(JSON.stringify({ ok: false, error: 'forbidden' }), { status: 403 })) as any;
    let rejected = false;
    try {
      await putOrgGoal(cfgA, 'net_1', 'dept_tmai', { goal: '越权修改', doc: null });
    } catch {
      rejected = true;
    }
    ck('PUT 403 / ok=false 严格抛错且不污染已缓存的目标状态',
      rejected && peekOrgGoals(cfgA, 'net_1')?.departments.dept_tmai?.goal === '新目标：客户端丝滑交付');
  } finally {
    globalThis.fetch = prevFetch;
    clearOrgGoalsCache();
  }
}

// 2. Multi-level ancestor goal inheritance (root -> TMAI -> client -> sub-team)
{
  const departments: Department[] = [
    dept('tmai', 'TMAI', null),
    dept('client', '客户端团队', 'tmai'),
    dept('ios', 'iOS 小组', 'client'),
  ];
  const snapshot: OrgGoalsSnapshot = {
    network_id: 'net_1',
    root: { scope_id: 'root', goal: '全网冲刺 Q4 交付', has_doc: false, updated_at: null },
    departments: {
      tmai: { scope_id: 'tmai', goal: 'TMAI 打造全端 Agent 协作体验', has_doc: true, updated_at: null },
      client: { scope_id: 'client', goal: null, has_doc: false, updated_at: null },
      ios: { scope_id: 'ios', goal: 'iOS 原生体验零卡顿', has_doc: false, updated_at: null },
    },
  };

  const rootAnc = deriveOrgGoalAncestors({ scopeId: ORG_ROOT_SCOPE_ID, snapshot, departments, rootLabel: '全网组织' });
  const tmaiAnc = deriveOrgGoalAncestors({ scopeId: 'tmai', snapshot, departments, rootLabel: '全网组织' });
  const iosAnc = deriveOrgGoalAncestors({ scopeId: 'ios', snapshot, departments, rootLabel: '全网组织' });

  ck('上级目标继承推导正确：根无上级，多级子部门按根→上级跳过空部门继承非空目标',
    rootAnc.length === 0
    && tmaiAnc.length === 1 && tmaiAnc[0].name === '全网组织' && tmaiAnc[0].goal === '全网冲刺 Q4 交付'
    && iosAnc.length === 2
    && iosAnc[0].scope_id === 'root'
    && iosAnc[1].scope_id === 'tmai' && iosAnc[1].name === 'TMAI' && iosAnc[1].goal === 'TMAI 打造全端 Agent 协作体验');

  const patched = applyOrgGoalDetailToSnapshot(snapshot, {
    network_id: 'net_1',
    scope_id: 'root',
    goal: '更新后的总目标',
    doc: null,
    has_doc: false,
    updated_at: '2026-12-24T12:25:00Z',
    ancestors: [],
  });
  ck('applyOrgGoalDetailToSnapshot 精确更新 root 而不覆盖部门摘要',
    patched.root.goal === '更新后的总目标' && patched.departments.tmai.goal === 'TMAI 打造全端 Agent 协作体验');
}

// 3. Validation (200 chars code-point counting + 20,000 doc limit) & edit permission derivation
{
  const ok200 = validateOrgGoalInput('😀'.repeat(ORG_GOAL_MAX_CHARS), '  ## 方向\r\n- A  ');
  const fail201 = validateOrgGoalInput('😀'.repeat(ORG_GOAL_MAX_CHARS + 1), '');
  const failDoc = validateOrgGoalInput('合规目标', 'a'.repeat(ORG_GOAL_DOC_MAX_CHARS + 1));
  const emptyClear = validateOrgGoalInput('  \n\t ', '   ');

  ck('目标按码点严格校验 ≤ 200 字、正文 ≤ 20,000 字，空白输入归一化为 null',
    ok200.ok && ok200.goal?.length === '😀'.repeat(ORG_GOAL_MAX_CHARS).length && ok200.doc === '## 方向\n- A'
    && !fail201.ok && fail201.error === 'goal_too_long'
    && !failDoc.ok && failDoc.error === 'doc_too_long'
    && emptyClear.ok && emptyClear.goal === null && emptyClear.doc === null);

  ck('canEditOrgGoal 优先采信服务端 viewer_can.edit，缺省时按 root/manage 兜底',
    canEditOrgGoal({ scopeId: 'tmai', summary: { scope_id: 'tmai', goal: null, has_doc: false, updated_at: null, viewer_can: { edit: false } }, dept: dept('tmai', 'TMAI', null, { viewer_can: { manage: true } }), canManageStructure: true }) === false
    && canEditOrgGoal({ scopeId: 'tmai', summary: null, dept: dept('tmai', 'TMAI', null, { viewer_can: { manage: true } }), canManageStructure: false }) === true
    && canEditOrgGoal({ scopeId: 'root', summary: null, dept: null, canManageStructure: false }) === false
    && canEditOrgGoal({ scopeId: 'root', summary: null, dept: null, canManageStructure: true }) === true);
}

// 4. Context menu backwards-compatibility + orgGoalsSupported entries
{
  const dManage = dept('tmai', 'TMAI', null, { viewer_can: { manage: true, create_child: true } });
  const dNoManage = dept('tmai', 'TMAI', null, { viewer_can: { manage: false, create_child: true } });

  ck('deptMenuActions 默认 orgGoalsSupported=false 完全保持旧行为（零回归）',
    JSON.stringify(deptMenuActions(dManage, true)) === JSON.stringify(['createChild', 'rename', 'reparent', 'delete', 'createRoot'])
    && JSON.stringify(deptMenuActions(null, true)) === JSON.stringify(['createRoot']));

  ck('orgGoalsSupported=true 时有 manage 权限的部门展示 editGoal，空白处管理员展示 editRootGoal，无权部门不展示',
    deptMenuActions(dManage, false, true, true).includes('editGoal')
    && !deptMenuActions(dManage, false, true, true).includes('editRootGoal')
    && !deptMenuActions(dNoManage, true, true, true).includes('editGoal')
    && deptMenuActions(null, true, true, true).includes('editRootGoal')
    && !deptMenuActions(null, false, true, true).includes('editRootGoal'));

  const dict = agentOrgTranslations as Record<string, readonly [string, string]>;
  ck('新菜单词条具备中英双语且中文 ≤ 6 字适配左栏右键菜单宽度',
    ['editGoal', 'editRootGoal'].every(k => {
      const key = DEPT_MENU_LABEL_KEY[k as keyof typeof DEPT_MENU_LABEL_KEY];
      return Boolean(dict[key]?.[0] && dict[key]?.[1] && [...dict[key][0]].length <= 6);
    }));
}

// 5. Online Agent sync target filtering (root / inclusive / direct) & broadcast content
{
  const departments: Department[] = [
    dept('tmai', 'TMAI', null),
    dept('client', '客户端', 'tmai'),
    dept('other', '其他部', null),
  ];
  const now = Date.parse('2026-12-24T12:00:00Z');
  const fresh = '2026-12-24T11:55:00Z';
  const stale = '2026-12-01T00:00:00Z';
  const placed: PlacedAgent[] = [
    { nodeId: 'n1', alias: '直属在线', ownerUserId: null, ownerName: null, sourceDepartmentId: 'tmai', departmentId: 'tmai', demo: false, updatedAt: fresh, lifecycleState: 'active' },
    { nodeId: 'n2', alias: '直属离线', ownerUserId: null, ownerName: null, sourceDepartmentId: 'tmai', departmentId: 'tmai', demo: false, updatedAt: stale, lifecycleState: 'stopped' },
    { nodeId: 'n3', alias: '子部门在线', ownerUserId: null, ownerName: null, sourceDepartmentId: 'client', departmentId: 'client', demo: false, updatedAt: fresh, lifecycleState: 'active' },
    { nodeId: 'n4', alias: '跨部门在线', ownerUserId: null, ownerName: null, sourceDepartmentId: 'other', departmentId: 'other', demo: false, updatedAt: fresh, lifecycleState: 'active' },
  ];
  const statusMap = new Map<string, string>([
    ['直属在线', 'idle'],
    ['直属离线', 'offline'],
    ['子部门在线', 'working'],
    ['跨部门在线', 'idle'],
  ]);

  const direct = selectOrgGoalSyncTargets({ placed, departments, scopeId: 'tmai', mode: 'direct', statusByAlias: statusMap, now });
  const inclusive = selectOrgGoalSyncTargets({ placed, departments, scopeId: 'tmai', mode: 'inclusive', statusByAlias: statusMap, now });
  const rootAll = selectOrgGoalSyncTargets({ placed, departments, scopeId: 'root', mode: 'inclusive', statusByAlias: statusMap, now });
  const broadcast = buildOrgGoalBroadcast({
    scopeId: 'client',
    scopeName: '客户端',
    goal: '完成近期大目标 UI',
    doc: DEFAULT_ORG_GOAL_TEMPLATE,
    ancestors: [{ scope_id: 'tmai', name: 'TMAI', goal: '打造全端协作体验' }],
  });

  ck('同步目标筛选精确区分全网 / 含下级在线 / 仅直属在线，自动排除离线 Agent',
    JSON.stringify(direct.map(a => a.alias)) === JSON.stringify(['直属在线'])
    && JSON.stringify(inclusive.map(a => a.alias)) === JSON.stringify(['直属在线', '子部门在线'])
    && JSON.stringify(rootAll.map(a => a.alias)) === JSON.stringify(['跨部门在线', '直属在线', '子部门在线']));

  ck('同步消息包含本级目标、上级目标、模板重点及 org_whoami 查阅指引',
    broadcast.includes('【组织近期大目标同步 · 客户端】')
    && broadcast.includes('上级目标（TMAI）：打造全端协作体验')
    && broadcast.includes('近期大目标：完成近期大目标 UI')
    && broadcast.includes('org_whoami'));
}

// 6. Wiring checks in AgentOrgScreen & OrgGoalCard (DialogFrame, ui-text, zero raw Modal)
{
  const screenSrc = readFileSync(join(import.meta.dir, 'AgentOrgScreen.tsx'), 'utf8');
  const cardSrc = readFileSync(join(import.meta.dir, 'OrgGoalCard.tsx'), 'utf8');
  const paneSrc = readFileSync(join(import.meta.dir, 'OrgGoalEditorPane.tsx'), 'utf8');

  ck('AgentOrgScreen 已接入 loadOrgGoals、根/部门 OrgGoalCard 挂载及右键 editGoal/editRootGoal 联动',
    screenSrc.includes('loadOrgGoals(p.cfg, p.networkId)')
    && screenSrc.includes('deptMenuActions(dept, p.canManageStructure, treeApi, orgGoalsSupported)')
    && screenSrc.includes("action === 'editRootGoal'")
    && screenSrc.includes("action === 'editGoal'")
    && screenSrc.includes('<OrgGoalCard'));

  ck('OrgGoalCard 遵守全仓规范：复用 DialogFrame 与 ./ui-text，零裸 <Modal> / <ModalKeyboardAvoider>',
    cardSrc.includes("import { Text } from './ui-text'")
    && paneSrc.includes("import { Text, TextInput } from './ui-text'")
    && cardSrc.includes('<DialogFrame')
    && !cardSrc.includes('<Modal')
    && !paneSrc.includes('<Modal')
    && cardSrc.includes('testID="org-goal-card"')
    && cardSrc.includes('testID="org-goal-editor-dialog"')
    && cardSrc.includes('testID="org-goal-sync-dialog"'));
}

// 7. #94029 P1-1: Guard existing Markdown doc during slow load / error + preserve on goal-only edit + explicit clear
{
  const summaryWithDoc = { scope_id: 'dept_tmai', goal: '旧目标', has_doc: true, updated_at: '2026-12-26T01:00:00Z' };
  const summaryNoDoc = { scope_id: 'dept_tmai', goal: '旧目标', has_doc: false, updated_at: '2026-12-26T01:00:00Z' };
  const loadedDetail = {
    network_id: 'net_1',
    scope_id: 'dept_tmai',
    goal: '旧目标',
    doc: '## 1. 近期核心目标\n- 原样保留旧纲领',
    has_doc: true,
    updated_at: '2026-12-26T01:00:00Z',
    ancestors: [],
  };
  const otherScopeDetail = { ...loadedDetail, scope_id: 'dept_other' };
  const staleDetail = { ...loadedDetail, updated_at: '2026-12-25T00:00:00Z' };

  ck('P1-1 shouldLoadOrgGoalDocForEditor 准确识别 has_doc=true 未加载、跨范围或过期详情必须等待拉取',
    shouldLoadOrgGoalDocForEditor({ scopeId: 'dept_tmai', summary: summaryNoDoc, detail: null }) === false
    && shouldLoadOrgGoalDocForEditor({ scopeId: 'dept_tmai', summary: summaryWithDoc, detail: null }) === true
    && shouldLoadOrgGoalDocForEditor({ scopeId: 'dept_tmai', summary: summaryWithDoc, detail: otherScopeDetail }) === true
    && shouldLoadOrgGoalDocForEditor({ scopeId: 'dept_tmai', summary: summaryWithDoc, detail: staleDetail }) === true
    && shouldLoadOrgGoalDocForEditor({ scopeId: 'dept_tmai', summary: summaryWithDoc, detail: loadedDetail }) === false);

  const blockedLoading = resolveOrgGoalSavePayload({
    goalDraft: '测试新目标',
    docDraft: '',
    docState: 'loading',
    goalTouched: true,
    docTouched: false,
  });
  const blockedError = resolveOrgGoalSavePayload({
    goalDraft: '测试新目标',
    docDraft: '',
    docState: 'error',
    goalTouched: true,
    docTouched: false,
  });
  const goalOnlyKeepDoc = resolveOrgGoalSavePayload({
    goalDraft: '测试新目标',
    docDraft: loadedDetail.doc,
    docState: 'ready',
    goalTouched: true,
    docTouched: false,
  });
  const explicitClearDoc = resolveOrgGoalSavePayload({
    goalDraft: '测试新目标',
    docDraft: '   \n  ',
    docState: 'ready',
    goalTouched: true,
    docTouched: true,
  });

  ck('P1-1 慢加载/读取失败期间禁止保存；加载后仅改一句话省略 doc 以保留服务端最新值；用户主动删空正文才提交 doc: null',
    !blockedLoading.ok && blockedLoading.error === 'doc_not_ready'
    && !blockedError.ok && blockedError.error === 'doc_not_ready'
    && goalOnlyKeepDoc.ok && goalOnlyKeepDoc.changes.goal === '测试新目标' && !('doc' in goalOnlyKeepDoc.changes)
    && explicitClearDoc.ok && explicitClearDoc.changes.goal === '测试新目标' && explicitClearDoc.changes.doc === null);

  ck('P1-1 异步回包绑定 [scopeKey, epoch]，切范围或新编辑轮次自动丢弃旧回包',
    isSameOrgGoalSession({ scopeKey: 's1', epoch: 2 }, { scopeKey: 's1', epoch: 2 }) === true
    && isSameOrgGoalSession({ scopeKey: 's1', epoch: 2 }, { scopeKey: 's2', epoch: 2 }) === false
    && isSameOrgGoalSession({ scopeKey: 's1', epoch: 2 }, { scopeKey: 's1', epoch: 3 }) === false);

  const cardSrc = readFileSync(join(import.meta.dir, 'OrgGoalCard.tsx'), 'utf8');
  const paneSrc = readFileSync(join(import.meta.dir, 'OrgGoalEditorPane.tsx'), 'utf8');
  const combinedSrc = `${cardSrc}\n${paneSrc}`;
  ck('P1-1 OrgGoalCard 编辑器在详情读完前锁定模板/正文/保存，提供加载与失败重试态并绑定范围和轮次',
    cardSrc.includes('shouldLoadOrgGoalDocForEditor')
    && cardSrc.includes('resolveOrgGoalSavePayload')
    && cardSrc.includes('isSameOrgGoalSession')
    && paneSrc.includes('testID="org-goal-doc-loading"')
    && paneSrc.includes('testID="org-goal-doc-load-error"')
    && paneSrc.includes('testID="org-goal-doc-retry"')
    && paneSrc.includes('editable={!editorDocLocked}')
    && paneSrc.includes('disabled={editorDocLocked}')
    && combinedSrc.includes('editorDocLocked'));
}

// 8. #94029 P1-2: Phone actual touch box >= 44x44 & wrap layout
{
  const cardSrc = readFileSync(join(import.meta.dir, 'OrgGoalCard.tsx'), 'utf8');
  const paneSrc = readFileSync(join(import.meta.dir, 'OrgGoalEditorPane.tsx'), 'utf8');
  const combinedSrc = `${cardSrc}\n${paneSrc}`;
  const hasMin44 = /minHeight:\s*44/.test(cardSrc) && /minWidth:\s*44/.test(cardSrc)
    && /minHeight:\s*44/.test(paneSrc) && /minWidth:\s*44/.test(paneSrc);
  const touchButtons = [
    'org-goal-toggle-doc',
    'org-goal-edit-btn',
    'org-goal-sync-btn',
    'org-goal-expand-retry',
    'org-goal-write-btn',
    'org-goal-template-btn',
    'org-goal-doc-retry',
    'org-goal-cancel-btn',
    'org-goal-save-btn',
    'org-goal-sync-cancel',
    'org-goal-sync-confirm',
    'org-goal-sync-mode-${m}',
  ];
  const allWiredTouch = touchButtons.every(id => {
    const idx = combinedSrc.indexOf(id);
    if (idx < 0) return false;
    const closeIdx = combinedSrc.indexOf('</Pressable>', idx);
    if (closeIdx < 0) return false;
    const snippet = combinedSrc.slice(idx, closeIdx);
    return snippet.includes('touchActionBtn') || snippet.includes('touchRowBtn');
  });

  ck('P1-2 手机态全部卡片与弹窗按钮实际容器盒尺寸 >= 44x44（非仅靠 hitSlop），支持换行不横溢',
    hasMin44
    && cardSrc.includes('useWindowDimensions')
    && paneSrc.includes('useWindowDimensions')
    && cardSrc.includes('compact={isCompact}')
    && allWiredTouch);
}

// 9. #94024 Hardening: clearMemoryCache hook & owner/admin required 403 matching
{
  const prevFetch = globalThis.fetch;
  try {
    globalThis.fetch = (async () => new Response(JSON.stringify({
      ok: true,
      network_id: 'net_1',
      root: { scope_id: 'root', goal: '登出应清空', has_doc: false, updated_at: null },
      departments: {},
    }), { status: 200, headers: { 'Content-Type': 'application/json' } })) as any;

    await fetchOrgGoals(cfgA, 'net_1');
    const beforeClear = peekOrgGoals(cfgA, 'net_1');
    clearSwrMemoryCaches();
    const afterClear = peekOrgGoals(cfgA, 'net_1');

    ck('#94024 clearOrgGoalsCache 已接入 registerClearMemoryCacheHook，登出清缓存即刻生效',
      beforeClear?.root.goal === '登出应清空' && afterClear === null);
  } finally {
    globalThis.fetch = prevFetch;
    clearOrgGoalsCache();
  }

  ck('#94024 isOrgGoalForbiddenError 兼容 forbidden / 403 / denied 及根组织 owner/admin required',
    isOrgGoalForbiddenError(new Error('forbidden')) === true
    && isOrgGoalForbiddenError(new Error('HTTP 403')) === true
    && isOrgGoalForbiddenError(new Error('owner/admin required')) === true
    && isOrgGoalForbiddenError(new Error('Owner/Admin required')) === true
    && isOrgGoalForbiddenError(new Error('HTTP 500')) === false);
}

// 10. #94046 P1: Cross-client v2(has_doc=false, T2) -> v3(has_doc=true, T3) stale detail invalidation & forced reload
{
  const detailV2 = {
    network_id: 'net_1',
    scope_id: 'dept_tmai',
    goal: 'v2 目标',
    doc: null,
    has_doc: false,
    updated_at: '2026-12-26T02:00:00Z',
    ancestors: [],
  };
  const summaryV2 = {
    scope_id: 'dept_tmai',
    goal: 'v2 目标',
    has_doc: false,
    updated_at: '2026-12-26T02:00:00Z',
  };
  const summaryV3 = {
    scope_id: 'dept_tmai',
    goal: 'v2 目标',
    has_doc: true,
    updated_at: '2026-12-26T02:05:00Z',
  };
  const summarySameSecHasDoc = {
    scope_id: 'dept_tmai',
    goal: 'v2 目标',
    has_doc: true,
    updated_at: '2026-12-26T02:00:00Z',
  };
  const detailV3 = {
    network_id: 'net_1',
    scope_id: 'dept_tmai',
    goal: 'v2 目标',
    doc: '  ## v3 新纲领\r\n- 跨端新增必须保留  ',
    has_doc: true,
    updated_at: '2026-12-26T02:05:00Z',
    ancestors: [],
  };
  const detailV4 = {
    ...detailV3,
    goal: 'v4 刚拉回',
    updated_at: '2026-12-26T02:06:00Z',
  };

  ck('#94046 resolveFreshOrgGoalDetail 先比较版本/has_doc/goal：v2(has_doc=false) 遇到 v3(has_doc=true) 立即失效返回 null',
    resolveFreshOrgGoalDetail({ scopeId: 'dept_tmai', summary: summaryV2, detail: detailV2 }) === detailV2
    && resolveFreshOrgGoalDetail({ scopeId: 'dept_tmai', summary: summaryV3, detail: detailV2 }) === null
    && resolveFreshOrgGoalDetail({ scopeId: 'dept_tmai', summary: summarySameSecHasDoc, detail: detailV2 }) === null
    && resolveFreshOrgGoalDetail({ scopeId: 'dept_tmai', summary: { ...summaryV2, goal: '远端改过目标' }, detail: detailV2 }) === null
    && resolveFreshOrgGoalDetail({ scopeId: 'dept_tmai', summary: { ...summaryV3, updated_at: 'v3' }, detail: { ...detailV2, updated_at: 'v2' } }) === null
    && resolveFreshOrgGoalDetail({ scopeId: 'dept_tmai', summary: summaryV3, detail: detailV3 }) === detailV3
    && resolveFreshOrgGoalDetail({ scopeId: 'dept_tmai', summary: summaryV3, detail: detailV4 }) === detailV4);

  ck('#94046 shouldLoadOrgGoalDocForEditor 在 v2(has_doc=false, T2) -> v3(has_doc=true, T3) 时必须返回 true 强制重读',
    shouldLoadOrgGoalDocForEditor({ scopeId: 'dept_tmai', summary: summaryV3, detail: detailV2 }) === true
    && shouldLoadOrgGoalDocForEditor({ scopeId: 'dept_tmai', summary: summarySameSecHasDoc, detail: detailV2 }) === true
    && shouldLoadOrgGoalDocForEditor({ scopeId: 'dept_tmai', summary: summaryV2, detail: detailV2 }) === false
    && shouldLoadOrgGoalDocForEditor({ scopeId: 'dept_tmai', summary: summaryV3, detail: detailV3 }) === false);

  // Full v2 -> v3 -> 503 locked -> retry success -> goal-only PUT retains v3 doc verbatim
  const prevFetch = globalThis.fetch;
  const puts: Array<{ goal?: string | null; doc?: string | null }> = [];
  let getAttempt = 0;
  try {
    globalThis.fetch = (async (_url: string, init?: RequestInit) => {
      if (init?.method === 'PUT') {
        const body = JSON.parse(String(init.body ?? '{}'));
        puts.push(body);
        return new Response(JSON.stringify({
          ok: true,
          network_id: 'net_1',
          scope_id: 'dept_tmai',
          goal: body.goal,
          doc: 'doc' in body ? body.doc : detailV3.doc,
          has_doc: Boolean('doc' in body ? body.doc : detailV3.doc),
          updated_at: '2026-12-26T02:10:00Z',
          ancestors: [],
        }), { status: 200, headers: { 'Content-Type': 'application/json' } });
      }
      getAttempt += 1;
      if (getAttempt === 1) {
        return new Response(JSON.stringify({ ok: false, error: 'service_unavailable' }), { status: 503 });
      }
      return new Response(JSON.stringify({ ok: true, ...detailV3 }), { status: 200, headers: { 'Content-Type': 'application/json' } });
    }) as any;

    const needsReload = shouldLoadOrgGoalDocForEditor({ scopeId: 'dept_tmai', summary: summaryV3, detail: detailV2 });
    const blockedDuringLoading = resolveOrgGoalSavePayload({ goalDraft: 'only-goal', docDraft: '', docState: 'loading', goalTouched: true, docTouched: false });
    const firstGet = await fetchOrgGoalDetail(cfgA, 'net_1', 'dept_tmai');
    const blockedAfter503 = resolveOrgGoalSavePayload({ goalDraft: 'only-goal', docDraft: '', docState: firstGet ? 'ready' : 'error', goalTouched: true, docTouched: false });
    const retryGet = await fetchOrgGoalDetail(cfgA, 'net_1', 'dept_tmai');
    const finalPayload = resolveOrgGoalSavePayload({
      goalDraft: 'only-goal',
      docDraft: retryGet?.doc ?? '',
      docState: retryGet ? 'ready' : 'error',
      goalTouched: true,
      docTouched: false,
    });
    const saved = finalPayload.ok && await putOrgGoal(cfgA, 'net_1', 'dept_tmai', finalPayload.changes);

    const cardSrc = readFileSync(join(import.meta.dir, 'OrgGoalCard.tsx'), 'utf8');
    ck('#94046 v2->v3 慢读/503 期间零 PUT，重试拉回 v3 后仅改 goal 只提交一次并原样保留 v3 纲领',
      needsReload === true
      && !blockedDuringLoading.ok && blockedDuringLoading.error === 'doc_not_ready'
      && firstGet === null
      && !blockedAfter503.ok && blockedAfter503.error === 'doc_not_ready'
      && retryGet?.doc === detailV3.doc
      && puts.length === 1
      && puts[0].goal === 'only-goal'
      && !('doc' in puts[0]) && saved.doc === detailV3.doc
      && cardSrc.includes('resolveFreshOrgGoalDetail({ scopeId: p.scopeId, summary, detail })'));
  } finally {
    globalThis.fetch = prevFetch;
    clearOrgGoalsCache();
  }
}

// 11. #6909 One visible department, one read for expand, edit and sync.
{
  const prevFetch = globalThis.fetch;
  const summary = { scope_id: 'plant', goal: '齐套', has_doc: true, updated_at: '2026-12-28T00:00:00Z' };
  const data = { ...summary, network_id: 'net_1', doc: '## 排产表' };
  const create = () => createOrgGoalDetailReader(cfgA, 'net_1', 'plant', summary);
  const requests: { signal: AbortSignal; reply: (data: unknown, status?: number) => void }[] = [];
  try {
    globalThis.fetch = (_url, opts) => new Promise(resolve => {
      // Intentionally allow the transport to complete after cancellation.
      requests.push({ signal: opts.signal, reply: (obj, status = 200) => resolve(Response.json(obj, { status })) });
    });
    const empty = createOrgGoalDetailReader(cfgA, 'net_1', 'plant', { ...summary, has_doc: false });
    const passed = create();
    empty.schedule();
    passed.schedule();
    passed.cancel();
    const visible = create();
    visible.schedule();
    await new Promise(resolve => setTimeout(resolve, 160));
    ck('#6909 仅停留的有正文部门预读，快速切走和空正文零请求', requests.length === 1);
    const first = visible.read();
    const next = visible.read();
    requests[0].reply(data);
    ck('#6909 展开、编辑、同步共享在途读取，成功后展开可直接取正文',
      first === next && (await first)?.doc === data.doc && visible.peek()?.doc === data.doc
      && (await visible.read())?.doc === data.doc && requests.length === 1);
    visible.cancel();
    ck('#6909 切走或保存清掉预读', visible.peek() === null);

    const reader = create();
    const late = reader.read();
    reader.cancel();
    const current = reader.read();
    requests[1].reply({ ...data, doc: '上一轮' });
    ck('#6909 旧响应迟到不会覆盖新一轮，也不会移除它的在途请求',
      requests[1].signal.aborted && await late === null && !reader.peek() && current === reader.read());
    requests[2].reply(data);
    ck('#6909 取消后新请求正常读取', (await current)?.doc === data.doc);
    reader.cancel();

    for (const [name, answer, status] of [
      ['无权访问', {}, 403], ['服务失败', {}, 503],
      ['跨网络', { ...data, network_id: 'net_2' }], ['跨部门', { ...data, scope_id: 'qa' }],
      ['缺正文', { ...data, doc: null }], ['旧版本', { ...data, updated_at: '2026-12-20T00:00:00Z' }],
    ]) {
      const attempt = reader.read();
      requests.at(-1)!.reply(answer, status);
      ck('#6909 ' + name + ' 不缓存，可再次读取', await attempt === null && reader.peek() === null);
    }
    const retry = reader.read();
    requests.at(-1)!.reply(data);
    ck('#6909 重试成功', (await retry)?.doc === data.doc);
    reader.cancel();
  } finally {
    globalThis.fetch = prevFetch;
  }
}

// 12. A second editor may change or clear either field while a preview is on screen.
{
  const prevFetch = globalThis.fetch;
  const writes = [];
  try {
    let remote = { goal: '新标题', doc: '他人已更新的正文' };
    globalThis.fetch = async (_url, init) => {
      const delta = JSON.parse(init.body);
      writes.push(delta);
      remote = { ...remote, ...delta };
      return Response.json({ ok: true, network_id: 'net_1', scope_id: 'plant', ...remote, has_doc: !!remote.doc });
    };
    const draft = { goalDraft: '本次标题', docDraft: '之前读到的正文', docState: 'ready', goalTouched: true, docTouched: false };
    const titleOnly = resolveOrgGoalSavePayload(draft);
    const kept = await putOrgGoal(cfgA, 'net_1', 'plant', titleOnly.changes);
    remote.doc = null;
    const cleared = await putOrgGoal(cfgA, 'net_1', 'plant', titleOnly.changes);
    ck('#6909 只改标题不会回滚他人更新或恢复已删除的正文',
      writes.every(w => !('doc' in w)) && kept.doc === '他人已更新的正文' && cleared.doc === null);
    remote.goal = '他人已更新的标题';
    const docOnly = resolveOrgGoalSavePayload({ ...draft, goalTouched: false, docTouched: true, docDraft: '新正文' });
    const edited = await putOrgGoal(cfgA, 'net_1', 'plant', docOnly.changes);
    const clear = resolveOrgGoalSavePayload({ ...draft, goalTouched: false, docTouched: true, docDraft: '' });
    const removed = await putOrgGoal(cfgA, 'net_1', 'plant', clear.changes);
    ck('#6909 只改正文保留最新标题，显式清空传 null',
      !('goal' in writes[2]) && edited.goal === '他人已更新的标题' && edited.doc === '新正文'
      && !('goal' in writes[3]) && writes[3].doc === null && removed.doc === null);
    ck('#6909 未更改任何字段无需提交',
      Object.keys(resolveOrgGoalSavePayload({ ...draft, goalTouched: false }).changes).length === 0);
  } finally {
    globalThis.fetch = prevFetch;
    clearOrgGoalsCache();
  }
}

console.log(`\nSUMMARY: ${pass}/${total} passed`);
if (pass !== total) process.exit(1);
