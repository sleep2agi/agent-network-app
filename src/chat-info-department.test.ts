// #4863 —— 「聊天信息」里的「所属部门」行（通信欧 11-15 定）：
//   1) 未归属**必须有这一行**（admin 就是因为这行不存在才找不到入口）；
//   2) testID 走既有 chat-info 命名族（`chat-info-row-department`），别另起一套；
//   3) 点开复用同一个 picker（NodeDepartmentPicker），保存仍走 moveAgentDepartment。

import { readFileSync } from 'node:fs';
import { chatInfoGroups } from './chat-info-model';
import { setLanguagePreference, t as tr } from './i18n';
import './i18n-agent-org';
import {
  DEPARTMENT_READONLY_REASON_KEY,
  departmentDisplayLabel,
  departmentOptions,
  departmentReadonlyReasonKey,
  nodeDepartmentsVersion,
  notifyNodeDepartmentChanged,
  subscribeNodeDepartments,
} from './node-department-edit';

let p = 0, t = 0;
const ck = (name: string, ok: boolean) => { t++; if (ok) p++; console.log(`${ok ? '✓' : '✗'} ${name}`); };

const base = {
  alias: 'a1',
  canOpenNode: true,
  hasRulesTarget: false,
  skillsCapable: false,
  secretsCapable: false,
};

// 1) 未归属也出现
{
  const groups = chatInfoGroups({ ...base, department: { label: '未归属' } });
  const first = groups[0] ?? [];
  const row = first.find(r => r.key === 'department');
  ck('未归属时「所属部门」行存在', !!row);
  ck('该行显示「未归属」', row?.detail === '未归属');
  ck('该行紧跟在头像行之后', first[0]?.key === 'node' && first[1]?.key === 'department');
}

// 2) 已归属显示完整路径
{
  const groups = chatInfoGroups({ ...base, department: { label: '天马 / 研发 / 客户端' } });
  const row = (groups[0] ?? []).find(r => r.key === 'department');
  ck('已归属显示完整路径', row?.detail === '天马 / 研发 / 客户端');
}

// 3) 不传 department 时不出这一行（旧调用方兼容），但节点页那条是常显的（另测）
{
  const groups = chatInfoGroups({ ...base });
  ck('未提供 department ⇒ 不强行造行', !(groups[0] ?? []).some(r => r.key === 'department'));
}

// 3b) 只读态：行上标「（只读）」+ readonly 标记 + 带出原因 note（沿用 agentOrg.saveForbidden）
{
  const g = chatInfoGroups({
    ...base,
    department: { label: '天马 / 研发', editable: false, note: '只有管理员或部门负责人能调整' },
  });
  const row = (g[0] ?? []).find(r => r.key === 'department');
  ck('只读时行上标「（只读）」', row?.detail === '天马 / 研发（只读）');
  ck('只读时带 readonly=true 与原因 note', row?.readonly === true && row?.note === '只有管理员或部门负责人能调整');
  const g2 = chatInfoGroups({ ...base, department: { label: '未归属', editable: false } });
  ck('只读 + 未归属 也显示这一行', (g2[0] ?? []).some(r => r.key === 'department'));
  const gEn = chatInfoGroups({
    ...base,
    department: { label: 'Unassigned', editable: false, readonlySuffix: ' (Read-only)', note: 'Only an admin or department head can change this' },
  });
  const rowEn = (gEn[0] ?? []).find(r => r.key === 'department');
  ck('英文环境只读后缀与原因透传正确', rowEn?.detail === 'Unassigned (Read-only)' && rowEn?.note === 'Only an admin or department head can change this');
}

// 3c) 双语文案、只读原因 key 与跨视图同步广播
{
  const orgWithDepts = { departments: [{ id: 'd1', name: '研发', parent_id: null }] } as any;
  ck('有部门但无权限时只读原因沿用 agentOrg.saveForbidden', departmentReadonlyReasonKey(orgWithDepts) === DEPARTMENT_READONLY_REASON_KEY && DEPARTMENT_READONLY_REASON_KEY === 'agentOrg.saveForbidden');
  ck('无部门表时只读原因返回 nodeDepartment.noDepartments', departmentReadonlyReasonKey({ departments: [] }) === 'nodeDepartment.noDepartments');

  setLanguagePreference('en');
  ck('英文未归属标签与副标题走双语 i18n',
    departmentDisplayLabel(orgWithDepts, null, tr('nodeDepartment.unassigned')) === 'Unassigned' &&
    departmentOptions(orgWithDepts, { unassignedLabel: tr('nodeDepartment.unassigned'), unassignedSubtitle: tr('nodeDepartment.unassignedSubtitle') })[0].subtitle === 'Do not place in any department' &&
    tr('nodeDepartment.readonlySuffix') === ' (Read-only)' &&
    tr(DEPARTMENT_READONLY_REASON_KEY) === 'Only an admin or department head can change this');
  setLanguagePreference('zh');
  ck('中文未归属标签与只读原因完整',
    tr('nodeDepartment.unassigned') === '未归属' &&
    tr('nodeDepartment.readonlySuffix') === '（只读）' &&
    tr(DEPARTMENT_READONLY_REASON_KEY) === '只有管理员或部门负责人能调整');

  let hits = 0;
  const v0 = nodeDepartmentsVersion();
  const off = subscribeNodeDepartments(() => { hits++; });
  notifyNodeDepartmentChanged();
  ck('部门变更广播递增版本号并触发订阅者', hits === 1 && nodeDepartmentsVersion() === v0 + 1);
  off();
  notifyNodeDepartmentChanged();
  ck('退订后不再触发', hits === 1);
}

// 4) 源码级接线（聊天信息 + 节点页 + 侧栏即时同步 + 写接口广播）
{
  const screen = readFileSync(new URL('./ChatScreen.tsx', import.meta.url), 'utf8');
  ck('ChatScreen 汇总里带上 department', /department:\s*deptInfo\s*\?/.test(screen));
  ck('可编辑时点击该行打开同一个 picker', /case 'department':[\s\S]{0,220}if \(deptInfo\?\.editable\) setDeptPickerOpen\(true\)/.test(screen));
  ck('不可编辑时不弹选择器且保持面板展开展示只读原因',
    /case 'department':[\s\S]{0,220}if \(!deptInfo\?\.editable\)\s*\{[\s\S]{0,120}setDeptNote\([\s\S]{0,80}return;/.test(screen) && /不可编辑时\*\*不弹选择器/.test(screen));
  ck('ChatScreen 无权限态默认向聊天信息行传入只读原因 note', /departmentReadonlyReasonKey\(deptInfo\.org\)/.test(screen));
  ck('渲染 NodeDepartmentPicker（复用同一组件）', /<NodeDepartmentPicker/.test(screen));
  ck('保存成功后重新取归属（不靠本地猜）', /void fetchHubNodes\(cfg(?:,\s*\{\s*light:\s*true\s*\})?\)\.then\(r =>/.test(screen));
  ck('失败时带出 Hub 原文', /Hub：\$\{detail\}/.test(screen));

  const panel = readFileSync(new URL('./ChatInfoPanel.tsx', import.meta.url), 'utf8');
  ck('link 行渲染 detail（右侧附注）', /row\.detail \?/.test(panel));
  ck('detail 的 testID 在 chat-info 族里', /testID=\{`\$\{testID\}-detail`\}/.test(panel));
  ck('行 testID 仍是 chat-info-row-* 族', /chat-info-row-\$\{key\.replace/.test(panel));
  ck('ChatInfoPanel 渲染只读原因 note 并在只读态隐藏跳转箭头',
    /testID=\{`\$\{testID\}-note`\}/.test(panel) && /row\.readonly \? null : <Ionicons name="chevron-forward"/.test(panel));

  const detail = readFileSync(new URL('./NodeDetailScreen.tsx', import.meta.url), 'utf8');
  ck('NodeDetailScreen 保存部门后强制回读节点刷新显示', /<NodeDepartmentPicker[\s\S]{0,520}fetchHubNode\(effectiveCfg,[\s\S]{0,120}force:\s*true/.test(detail));
  ck('NodeDetailScreen 无权限态常显 agentOrg.saveForbidden 只读原因', /departmentReadonlyReasonKey\(orgTree\)/.test(detail));

  const agents = readFileSync(new URL('./AgentsScreen.tsx', import.meta.url), 'utf8');
  ck('AgentsScreen 订阅部门变更并在侧栏分组 effect 中响应刷新',
    /useSyncExternalStore\(subscribeNodeDepartments,\s*nodeDepartmentsVersion/.test(agents) &&
    /\[org,\s*cfg,\s*orgNetworkId,\s*deptVersion\]/.test(agents));

  const orgApi = readFileSync(new URL('./agent-org-api.ts', import.meta.url), 'utf8');
  ck('moveAgentDepartment 成功时广播部门变更（统一驱动侧栏与聊天信息刷新）',
    /notifyNodeDepartmentChanged\(\);\s*return\s*\{\s*ok:\s*true\s*\}/.test(orgApi));
}

console.log(`${p}/${t} checks passed`);
process.exit(p === t ? 0 : 1);
