// #6688 — 协同作战台（Studio）组织架构 587 人规模可读性、统计去重、子团队忙闲分层与员工分组单测。
//   run: bun run src/studio-org-readability-6688.test.ts
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { setLanguagePreference, t } from './i18n';
import './i18n-studio';
import type { Department, OrgData } from './org-model';
import type { StudioMember, StudioMemberStatus } from './studio-model';
import {
  describeTeamHierarchyMeta,
  groupStudioRosterByStatus,
  orderStudioRosterByStatus,
  orderStudioTeamsForReadability,
  studioOrganization,
  studioTeamDensity,
  summarizeMembersStatus,
  summarizeStudioOrganization,
} from './studio-organization';

const dept = (id: string, name: string, parent_id: string | null = null, sort = 0): Department => ({
  id,
  name,
  parent_id,
  sort,
  member_count: 999,
  leader_user_id: null,
});

const mkMember = (
  nodeId: string,
  departmentId: string | null,
  status: StudioMemberStatus,
  opts: { grade?: string; detail?: string; displayName?: string } = {},
): StudioMember => ({
  nodeId,
  alias: nodeId,
  displayName: opts.displayName ?? nodeId,
  departmentId,
  status,
  runtime: 'codex',
  model: 'gpt-5',
  progressPct: status === 'working' ? 50 : 0,
  grade: opts.grade,
  statusDetail: opts.detail ?? null,
});

// ── Build a realistic 587-employee multi-level organization fixture ───────────
const org587: OrgData = {
  departments: [
    dept('hq', '核心研发中心', null, 0),
    dept('empty_root', '预留事业部', null, 1),
    dept('dept_quiet', '归档工具组', 'hq', 0),
    dept('dept_ready', '基础平台组', 'hq', 1),
    dept('dept_busy', 'ANet 客户端组', 'hq', 2),
    dept('dept_sub', '多端交互小组', 'dept_busy', 0),
    dept('dept_empty', '筹建小组', 'hq', 3),
  ],
  members: [],
};

const members587: StudioMember[] = [];
let seq = 0;
const pushMany = (
  count: number,
  departmentId: string | null,
  status: StudioMemberStatus,
  opts: { grade?: string; detail?: string } = {},
) => {
  for (let i = 0; i < count; i += 1) {
    seq += 1;
    members587.push(mkMember(`emp_${seq}`, departmentId, status, opts));
  }
};

// Total = 587:
// - hq direct: 20 (2 working, 8 online, 5 idle, 5 offline)
pushMany(2, 'hq', 'working', { grade: 'D3', detail: '统筹版本发布' });
pushMany(8, 'hq', 'online', { grade: 'D2' });
pushMany(5, 'hq', 'idle', { grade: 'D1' });
pushMany(5, 'hq', 'offline', { grade: 'D1' });
// - dept_quiet: 60 (all offline)
pushMany(60, 'dept_quiet', 'offline', { grade: 'D1' });
// - dept_ready: 150 (0 working, 80 online, 40 idle, 30 offline)
pushMany(80, 'dept_ready', 'online', { grade: 'D2' });
pushMany(40, 'dept_ready', 'idle', { grade: 'D1' });
pushMany(30, 'dept_ready', 'offline', { grade: 'D1' });
// - dept_busy direct: 120 (14 working, 66 online, 20 idle, 20 offline)
pushMany(14, 'dept_busy', 'working', { grade: 'D2', detail: '精修协同作战台组织架构' });
pushMany(66, 'dept_busy', 'online', { grade: 'D2' });
pushMany(20, 'dept_busy', 'idle', { grade: 'D1' });
pushMany(20, 'dept_busy', 'offline', { grade: 'D1' });
// - dept_sub (under dept_busy): 100 (8 working, 52 online, 20 idle, 20 offline)
pushMany(8, 'dept_sub', 'working', { grade: 'D3', detail: '优化 587 人规模卡片密度' });
pushMany(52, 'dept_sub', 'online', { grade: 'D2' });
pushMany(20, 'dept_sub', 'idle', { grade: 'D1' });
pushMany(20, 'dept_sub', 'offline', { grade: 'D1' });
// - ungrouped: 137 (3 working, 44 online, 30 idle, 60 offline)
pushMany(3, null, 'working', { grade: 'D2', detail: '临时应急值守' });
pushMany(44, null, 'online', { grade: 'D1' });
pushMany(30, null, 'idle', { grade: 'D1' });
pushMany(60, null, 'offline', { grade: 'D1' });

assert.equal(members587.length, 587, 'fixture must contain exactly 587 employees');

// Add a duplicate nodeId to verify deduplication never double-counts
const tree = studioOrganization(org587, [...members587, members587[0]!], '未分组');

// ── 1) 顶部汇总：587 人精确不重计，四态闭环 ─────────────────────────────────
{
  const summary = summarizeStudioOrganization(tree);
  assert.equal(summary.total, 587);
  assert.equal(summary.working, 27);
  assert.equal(summary.ready, 365); // (8+5)+(80+40)+(66+20)+(52+20)+(44+30) = 13+120+86+72+74 = 365
  assert.equal(summary.offline, 195); // 5+60+30+20+20+60 = 195
  assert.equal(summary.working + summary.ready + summary.offline, summary.total, 'status counts must partition total with zero overlap');
  assert.equal(summary.ungroupedCount, 137);
  assert.equal(summary.teamCount, 7);
  assert.equal(summary.busyTeamCount, 3, 'hq, dept_busy, dept_sub have working members');
}

// ── 2) 大团队密度比例条有界收敛（替代 500 点阵）──────────────────────────────
{
  const hq = tree.teams.get('hq')!;
  const density = studioTeamDensity(hq);
  assert.equal(density.total, 450);
  assert.equal(density.tier, 'busy');
  assert.ok(density.workingPct >= 4 && density.workingPct <= 100, `working slice must stay visible even in 450-person team: ${density.workingPct}`);
  assert.ok(density.workingPct + density.readyPct + density.offlinePct <= 100.01, 'density segments must stay bounded within 100%');

  const quiet = tree.teams.get('dept_quiet')!;
  assert.equal(studioTeamDensity(quiet).tier, 'quiet');
  assert.equal(studioTeamDensity(quiet).workingPct, 0);
  assert.equal(studioTeamDensity(quiet).offlinePct, 100);

  const empty = tree.teams.get('dept_empty')!;
  assert.equal(studioTeamDensity(empty).tier, 'empty');
  assert.equal(studioTeamDensity(empty).total, 0);
}

// ── 3) 子团队按忙闲与活跃度排序 + 层级/直属元数据清晰区分 ──────────────────
{
  const hq = tree.teams.get('hq')!;
  const ordered = orderStudioTeamsForReadability(hq.children);
  assert.deepEqual(
    ordered.map(c => c.id),
    ['dept_busy', 'dept_ready', 'dept_quiet', 'dept_empty'],
    'subteams must rank busy -> ready -> quiet -> empty so active work stands out immediately',
  );

  const busyMeta = describeTeamHierarchyMeta(tree.teams.get('dept_busy')!);
  assert.equal(busyMeta.total, 220);
  assert.equal(busyMeta.directCount, 120);
  assert.equal(busyMeta.subteamCount, 1);
  assert.equal(busyMeta.working, 22);
  assert.equal(busyMeta.ready, 158);
  assert.equal(busyMeta.offline, 40);
  assert.equal(busyMeta.working + busyMeta.ready + busyMeta.offline, busyMeta.total);
  assert.ok(busyMeta.activeTaskPreview?.includes('优化') || busyMeta.activeTaskPreview?.includes('精修'));
}

// A task belongs to its actual worker, not an idle lead or a sibling.
{
  const supervisor = { ...mkMember('supervisor', 'hq', 'online'), isCommander: true };
  const worker = mkMember('owner', 'hq', 'working', { detail: '[scheduled by agent] **Review**' });
  const crew = studioOrganization(org587, [supervisor, worker], 'Other').teams.get('hq')!;
  const preview = describeTeamHierarchyMeta(crew);
  assert.equal(preview.activeMember?.nodeId, worker.nodeId);
  assert.equal(preview.activeTaskPreview, 'Review');
  assert.equal(preview.scheduled, true);
  worker.statusDetail = '[scheduled by agent assistant (n_';
  assert.equal(describeTeamHierarchyMeta(crew).activeTaskPreview, null);
  assert.equal(describeTeamHierarchyMeta(crew).scheduled, true);
  worker.status = 'online';
  assert.equal(describeTeamHierarchyMeta(crew).activeMember, null);
}

// ── 4) 员工按忙闲分组可读性（工作中优先 → 空闲待命 → 离线，组内保留职级）───
{
  const ungroupedOrdered = orderStudioRosterByStatus(tree.other.people);
  assert.equal(ungroupedOrdered.length, 137);
  assert.equal(ungroupedOrdered[0]?.status, 'working');
  assert.equal(ungroupedOrdered[2]?.status, 'working');
  assert.equal(ungroupedOrdered[3]?.status, 'online');
  assert.equal(ungroupedOrdered[ungroupedOrdered.length - 1]?.status, 'offline');

  const groups = groupStudioRosterByStatus(ungroupedOrdered);
  assert.deepEqual(groups.map(g => [g.key, g.members.length]), [
    ['working', 3],
    ['ready', 74],
    ['offline', 60],
  ]);

  const counts = summarizeMembersStatus(ungroupedOrdered);
  assert.equal(counts.working + counts.ready + counts.offline, 137);
}

// ── 5) 中英双语 i18n 文案完备（无缺键、无中英雷同）──────────────────────────
{
  const keys = [
    'studio.orgOnePerson',
    'studio.orgPeople',
    'studio.orgScheduled',
    'studio.orgReady',
    'studio.orgOffline',
    'studio.orgSummaryReady',
    'studio.orgSummaryOffline',
    'studio.orgSummaryUngrouped',
    'studio.orgDirectShort',
    'studio.orgSubteamsShort',
    'studio.orgEmptyTeam',
    'studio.orgGroupWorking',
    'studio.orgGroupReady',
    'studio.orgGroupOffline',
    'studio.orgScopeTotal',
    'studio.orgPageInfo',
  ];
  for (const key of keys) {
    setLanguagePreference('zh');
    const zh = t(key, { n: 5, current: 1, total: 3 });
    setLanguagePreference('en');
    const en = t(key, { n: 5, current: 1, total: 3 });
    assert.ok(zh && zh !== key, `missing zh translation for ${key}`);
    assert.ok(en && en !== key, `missing en translation for ${key}`);
    assert.notEqual(zh, en, `zh/en copy should differ for ${key}`);
    assert.ok(!/[\u4e00-\u9fff]/.test(en), `en copy must not contain Chinese: ${key} -> ${en}`);
  }
  setLanguagePreference('zh');
}

// ── 6) StudioOrganization.tsx 结构与兼容性守卫 ──────────────────────────────
{
  const src = readFileSync(new URL('./StudioOrganization.tsx', import.meta.url), 'utf8');
  assert.ok(!src.includes('function PeopleMarks('), 'old 500-dot PeopleMarks SVG matrix must be replaced by bounded density bars');
  assert.ok(!src.includes('function Trunk('), 'old 35px dead Trunk SVG connector must be removed');
  assert.ok(src.includes('summarizeStudioOrganization('), 'must render consolidated single-source top summary');
  assert.ok(src.includes('orderStudioTeamsForReadability('), 'must rank subteams by busyness & activity');
  assert.ok(src.includes('orderStudioRosterByStatus(') && src.includes('groupStudioRosterByStatus('), 'must group employee roster by busy/ready/offline');
  // Preserve every required testID for existing drill-down, filter, collaboration & employee detail tests
  for (const tid of [
    'studio-organization',
    'studio-org-count',
    'studio-root-',
    'studio-breadcrumb-',
    'studio-org-working',
    'studio-org-open',
    'studio-child-',
    'studio-branch-person-',
    'studio-org-prev',
    'studio-org-next',
    'studio-employee-',
  ]) {
    assert.ok(src.includes(tid), `must preserve existing testID "${tid}"`);
  }
}

console.log('PASS #6688: 587-employee Studio org summary dedup, density bars, subteam hierarchy & status grouping verified');
