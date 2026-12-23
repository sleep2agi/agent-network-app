// profile-card-model 的单测（#6140）。跑法同仓内其它 ck 风格脚本：node/bun 直接执行。
import {
  parseProfileCard,
  degradedProfileCard,
  departmentTrail,
  supervisorOf,
  performanceBadge,
  performanceView,
  hasDuties,
  hasPerformanceDetails,
  isProfileOnlineStatus,
  formatDimensionWeight,
  buildProfileNodeLink,
  computeProfilePopoverPosition,
} from './profile-card-model';
import { extractAnchorRect } from './profile-card-bus';

let pass = 0;
let total = 0;
function ck(name: string, ok: boolean, extra?: unknown) {
  total++;
  if (ok) {
    pass++;
    console.log('✅', name);
  } else {
    console.log('❌', name, extra === undefined ? '' : JSON.stringify(extra));
  }
}

const full = {
  ok: true,
  node_id: 'n_1',
  alias: '编程牛',
  status: 'idle',
  avatar_url: 'https://example.com/a.png',
  department_id: 'd_1',
  department_path: '知识库团队 / 工程 / 前端',
  has_managed_profile: true,
  profile_source: 'rules_live',
  governance: {
    rev: 'abc123',
    employee_id: 'A-1024',
    standard_name: '前端工程师',
    category: 'DE',
    category_label: '开发工程师',
    grade: 'P6',
    grade_line: 'P6 · 中级',
    asset_id: null,
    human_sponsor: '文森',
    supervisor_emp_id: 'A-1001',
    supervisor_alias: '通信牛',
    supervisor_node_id: 'n_2',
    mission: '把客户端做到能每天发版',
    dos: ['按周发版', '保持回归'],
    donts: ['不擅自改产品范围'],
    contract: '交付前自查',
    redline: '不碰生产密钥',
    okrs: [{ id: 'o1', text: '发布 6 版' }],
  },
  performance: {
    period: '2026-W50',
    score: 92,
    tier: 'A',
    fpy: 0.88,
    dimensions: [{ name: '质量', weight: 0.5, score: 95 }, { name: '速度', weight: 0.5, score: 89 }],
    audit_summary: '两次抽检通过',
    weekly_review_patch: '继续收敛假红',
    updated_at: '2026-12-12T00:00:00Z',
  },
  raw_rules_available: true,
};

const v = parseProfileCard(full);
ck('managed：kind=managed 且不降级', v.kind === 'managed' && v.degraded === false);
ck('基础字段映射', v.alias === '编程牛' && v.nodeId === 'n_1' && v.status === 'idle');
ck('部门路径拆成逐段', v.departmentPath.length === 3 && v.departmentPath[0] === '知识库团队', v.departmentPath);
ck('岗位/职级/工号', v.standardName === '前端工程师' && v.gradeLine === 'P6 · 中级' && v.employeeId === 'A-1024');
ck('DE 不展示资产号', v.assetId === undefined);
ck('上级可点击（有 alias/node_id）', v.supervisor?.clickable === true && v.supervisor?.label === 'A-1001');
ck('职责列表非空', v.dos.length === 2 && v.donts.length === 1);
ck('OKR 映射', v.okrs.length === 1 && v.okrs[0].text === '发布 6 版');
ck('绩效徽章 = tier · score', v.performance?.badge === 'A · 92', v.performance?.badge);
ck('绩效有明细可展开', hasPerformanceDetails(v) === true);
ck('默认三个折叠区都在', v.collapsed.okrs && v.collapsed.duties && v.collapsed.performanceDetails);
ck('职责区块可渲染', hasDuties(v) === true);

// ME 节点才展示资产号
const me = parseProfileCard({
  ...full,
  governance: { ...full.governance, category: 'ME', asset_id: 'ASSET-77' },
});
ck('ME 展示绑定资产号', me.assetId === 'ASSET-77');

// 绩效为 null → 不渲染徽章
const noPerf = parseProfileCard({ ...full, performance: null });
ck('performance=null 时不渲染绩效', noPerf.performance === null);

// 绩效只有 grade 没有明细 → 有徽章但不可展开
const badgeOnly = parseProfileCard({
  ...full,
  performance: { tier: 'B', score: 80, dimensions: [] },
});
ck('只有徽章时不可展开明细', badgeOnly.performance?.badge === 'B · 80' && hasPerformanceDetails(badgeOnly) === false);

// 老 Hub：has_managed_profile=false → 基础名片，O/职责/绩效都不渲染
const legacy = parseProfileCard(
  { ok: true, alias: '旧节点', status: 'online', has_managed_profile: false, profile_source: 'none', governance: null, performance: null },
  { alias: '旧节点' },
);
ck('老 Hub 降级为基础名片', legacy.kind === 'basic' && legacy.degraded === true);
ck('降级原因 = no_profile', legacy.degradedReason === 'no_profile');
ck('降级后无可渲染职责/绩效', hasDuties(legacy) === false && legacy.performance === null && legacy.okrs.length === 0);
ck('降级后不抛错且保留别名', legacy.alias === '旧节点');

// 404：调用方用 degradedProfileCard
const notFound = degradedProfileCard('not_found', { alias: '不存在', avatarUrl: 'x' });
ck('404 降级带原因与兜底字段', notFound.degradedReason === 'not_found' && notFound.alias === '不存在' && notFound.avatarUrl === 'x');

// 脏数据：不抛错
ck('null 输入不抛错', parseProfileCard(null).kind === 'basic');
ck('字符串输入不抛错', parseProfileCard('oops' as unknown).kind === 'basic');
ck('governance 非对象不抛错', parseProfileCard({ has_managed_profile: true, governance: 3 as unknown }).kind === 'basic');
ck('dos 混入非字符串被过滤', parseProfileCard({ ...full, governance: { ...full.governance, dos: ['a', 1, null, ' '] } }).dos.length === 1);

// department_path 形态兼容
ck('数组形态', departmentTrail(['A', 'B ']).join('|') === 'A|B');
ck('斜杠形态', departmentTrail('A / B / C').join('|') === 'A|B|C');
ck('箭头形态', departmentTrail('A>B>C').join('|') === 'A|B|C');
ck('null → 空数组', departmentTrail(null).length === 0);

// 上级只有工号（不可点）时不制造死链
const supOnlyEmp = supervisorOf({ supervisor_emp_id: 'A-9' });
ck('上级仅工号时不可点击', supOnlyEmp?.clickable === false && supOnlyEmp?.label === 'A-9');

// 绩效徽章边界
ck('无 tier 无 score → 空徽章', performanceBadge({}) === '');
ck('只有 tier', performanceBadge({ tier: 'S' }) === 'S');
ck('只有 score', performanceBadge({ score: 100 }) === '100');
ck('维度存在但无徽章 → 仍生成视图', performanceView({ dimensions: [{ name: '质量', score: 1 }] })?.badge === '—');

// #6140 1:1 飞书重构补充断言
ck('grade 字段独立保留供 Header 副标展示', v.grade === 'P6' && v.gradeLine === 'P6 · 中级');
ck('departmentId 与飞书风格部门路径保留', v.departmentId === 'd_1' && v.departmentDisplay === '知识库团队-工程-前端');
const realDashPath = parseProfileCard({ ...full, department_path: 'TMAI-知识库团队（样板间）-产品设计组' });
ck('现网连字符部门路径原样保留', realDashPath.departmentDisplay === 'TMAI-知识库团队（样板间）-产品设计组');
ck('直属上级 displayName 优先取岗位名 alias', v.supervisor?.displayName === '通信牛' && v.supervisor?.label === 'A-1001');
ck('在线态判定：online/idle/working 为绿，offline/空 为灰',
  isProfileOnlineStatus('online')
  && isProfileOnlineStatus('idle')
  && isProfileOnlineStatus('working')
  && !isProfileOnlineStatus('offline')
  && !isProfileOnlineStatus(null),
);
const strPerf = performanceView({ tier: 'A', score: 88.5, fpy: '92%', dimensions: [{ name: '产出', weight: 35, score: 90 }] });
ck('fpy 兼容字符串 "92%" 与权重整数 35', strPerf?.fpyLabel === '92%' && formatDimensionWeight(35) === '35%' && formatDimensionWeight(0.35) === '35%');
ck('fpy 兼容小数 0.88 转 "88%"', v.performance?.fpyLabel === '88%');
ck('个人链接格式对齐 anet://node/:id?emp=:empId', buildProfileNodeLink(v) === 'anet://node/n_1?emp=A-1024');

// 桌面 Popover 锚定几何
const pRight = computeProfilePopoverPosition({ viewportWidth: 1280, viewportHeight: 840, anchorRect: { x: 320, y: 400, width: 32, height: 32 } });
ck('桌面 Popover 优先贴头像右侧', pRight.placement === 'right' && pRight.left === 362 && pRight.width === 416 && pRight.top >= 12);
const pLeft = computeProfilePopoverPosition({ viewportWidth: 1280, viewportHeight: 840, anchorRect: { x: 1180, y: 200, width: 32, height: 32 } });
ck('右侧空间不足自动翻到左侧', pLeft.placement === 'left' && pLeft.left === 754);
const pBottom = computeProfilePopoverPosition({ viewportWidth: 1280, viewportHeight: 840, anchorRect: { x: 320, y: 780, width: 32, height: 32 } });
ck('头像靠底时 Popover 自动上移避免裁切', pBottom.top + pBottom.maxHeight <= 828 && pBottom.maxHeight >= 400);
const pCenter = computeProfilePopoverPosition({ viewportWidth: 1280, viewportHeight: 840, anchorRect: null });
ck('无 anchorRect 时居中回退且宽度 416', pCenter.placement === 'center' && pCenter.left === 432 && pCenter.width === 416);

// 基础名片没有可展开的岗位资料。短窗口也要贴近被点的头像。
const basicCard = { viewportWidth: 1092, viewportHeight: 716, topSafe: 24, bottomSafe: 24, cardWidth: 320, cardHeight: 124 };
const beside = computeProfilePopoverPosition({ ...basicCard, anchorRect: { x: 88, y: 226, width: 34, height: 34 } });
ck('基础名片贴头像，无需预留 680px', beside.top === 210 && beside.left === 132 && beside.width === 320);
const bottomLeft = computeProfilePopoverPosition({ ...basicCard, anchorRect: { x: 1010, y: 680, width: 34, height: 34 } });
ck('右下角翻转后实测高度留在安全区', bottomLeft.placement === 'left' && bottomLeft.top + basicCard.cardHeight === 692);

const compact = (cardHeight: number) => computeProfilePopoverPosition({
  viewportWidth: 660, viewportHeight: 570, margin: 8, cardWidth: 360, cardHeight,
  anchorRect: { x: 12, y: 440, width: 36, height: 36 },
});
ck('发送者预览贴近头像，不为未加载的详情预留空白', compact(82).top === 424 && compact(82).left === 58);
ck('部门和托管名片加载后重新避让底边', compact(420).top + 420 === 562);
const narrow = computeProfilePopoverPosition({
  viewportWidth: 310, viewportHeight: 260, margin: 8, cardWidth: 262, cardHeight: 220,
  anchorRect: { x: 250, y: 210, width: 36, height: 36 },
});
ck('窄窗按实测宽高夹紧名片', narrow.left + narrow.width <= 302 && narrow.top + 220 <= 252);

// 锚点提取
ck('extractAnchorRect 支持显式 rect / DOM currentTarget / pageX 回退',
  extractAnchorRect({ x: 10, y: 20, width: 30, height: 30 })?.x === 10
  && extractAnchorRect({ currentTarget: { getBoundingClientRect: () => ({ left: 50, top: 60, width: 32, height: 32 }) } })?.x === 50
  && extractAnchorRect({ nativeEvent: { pageX: 100, pageY: 200 } })?.x === 82
  && extractAnchorRect(null) === null,
);

console.log(`profile-card-model: ${pass}/${total} passed`);
process.exit(pass === total ? 0 : 1);
