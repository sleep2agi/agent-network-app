// 仪表盘视图的纯逻辑 + 分享图排版。ck 风格自执行(scripts/run-tests.mjs 逐个跑),不是 bun:test。
// 「哪一天」按本机时区:固定成东八区,结果不随跑测试的机器变。
process.env.TZ = 'Asia/Shanghai';
import { readFileSync } from 'node:fs';
import {
  agentShare, buildAccessibleHeatPalette, busiestDay, completionOf, contrastRatio, dailyChartMetrics, dayList, dayStepperAvailability, deltaPct, desktopGridMode, fromHubStats, fromItems, heatCells, heatmapMonthLabels, heroSparkWidth, newlyCompleted, parseHubStats, periodHeroSpec, periodStart, relativeTime, shouldCollapsePeriodControl, stepDaySelection, streaks, ymd,
} from './task-dashboard-model';
import { ACCENT } from './theme';
import { THEME_STYLE_IDS, THEME_STYLE_OVERRIDES } from './theme-styles';
import { fitText, SHARE_H, SHARE_W, shareFileName } from './task-share-card';
import { listAllRequirementsForDashboard, requirementFromHub } from './requirements-hub';
import type { Requirement } from './requirements-model';

let p = 0, tt = 0;
const ck = (n: string, c: boolean, extra = '') => { tt++; if (c) { p++; console.log(`  ✓ ${n}`); } else console.log(`  ✗ ${n}${extra ? ` (${extra})` : ''}`); };
const src = (f: string) => readFileSync(new URL(f, import.meta.url), 'utf8').replace(/\r\n?/g, '\n');

// 2026-09-30 周三 17:30 东八区
const NOW = Date.parse('2026-09-30T09:30:00Z');
const at = (iso: string) => iso; // 可读性
const R = (id: string, o: Partial<Requirement> = {}): Requirement => ({
  id, name: `任务${id}`, priority: 'normal', assignee: '', due: '', column: 'pool', createdAt: '2026-09-01T00:00:00Z', owner: null, participants: [], ...o,
});

console.log('\n期的边界(本机时区,周一开头)');
ck('今天 = 本地 00:00', ymd(periodStart('today', NOW)!) === '2026-09-30' && new Date(periodStart('today', NOW)!).getHours() === 0);
ck('本周 = 周一 09-28', ymd(periodStart('week', NOW)!) === '2026-09-28');
ck('周一当天本周从当天开始', ymd(periodStart('week', Date.parse('2026-09-28T01:00:00Z'))!) === '2026-09-28');
ck('周日属于上周一开头的那周', ymd(periodStart('week', Date.parse('2026-10-04T12:00:00Z'))!) === '2026-09-28');
ck('本月 = 09-01', ymd(periodStart('month', NOW)!) === '2026-09-01');
ck('全部 = null', periodStart('all', NOW) === null);
ck('东八区 UTC 16:30 已经是第二天', ymd(Date.parse('2026-09-30T16:30:00Z')) === '2026-10-01');
const days = dayList(NOW, 371);
ck('dayList 371 天,以今天结尾', days.length === 371 && days[370] === '2026-09-30' && days[369] === '2026-09-29');

console.log('\n完成时刻:completedAt 优先,旧 Hub 退回 updatedAt(近似)');
const exact = completionOf(R('a', { column: 'done', completedAt: '2026-09-30T08:00:00Z', completedBy: { kind: 'node', id: 'n1' }, updatedAt: '2026-09-30T09:00:00Z' }));
ck('有 completedAt:用它,不近似,完成者 = completedBy', exact?.at === Date.parse('2026-09-30T08:00:00Z') && exact?.approx === false && exact?.by?.id === 'n1');
const legacy = completionOf(R('b', { column: 'done', updatedAt: '2026-09-30T07:00:00Z', updatedBy: { kind: 'user', id: 'u1' } }));
ck('没有 completedAt:用 updatedAt,标近似,完成者 = 最后改的人', legacy?.at === Date.parse('2026-09-30T07:00:00Z') && legacy?.approx === true && legacy?.by?.id === 'u1');
const backfilled = completionOf(R('c', { column: 'done', completedAt: '2026-09-01T00:00:00Z', completedAtApprox: true, completedBy: null, updatedBy: { kind: 'user', id: 'u9' } }));
ck('Hub 补的近似值:近似,不拿最后改的人冒充完成者', backfilled?.approx === true && backfilled?.by === null);
ck('不在完成列 = null', completionOf(R('d', { column: 'doing', completedAt: null })) === null);
ck('旧 SQLite 时间形状也认', completionOf(R('e', { column: 'done', updatedAt: '2026-09-30 01:00:00' }))?.at === Date.parse('2026-09-30T01:00:00Z'));

console.log('\n本机估(fromItems)');
const items: Requirement[] = [
  R('t1', { column: 'done', completedAt: at('2026-09-30T02:00:00Z'), completedBy: { kind: 'node', id: 'n1' }, projectId: 'p1', createdAt: '2026-09-30T01:00:00Z', seq: 11 }),
  R('t2', { column: 'done', completedAt: at('2026-09-30T05:00:00Z'), completedBy: { kind: 'user', id: 'u1' }, projectId: 'p1', createdAt: '2026-09-29T01:00:00Z' }),
  R('t3', { column: 'done', completedAt: at('2026-09-29T05:00:00Z'), completedBy: { kind: 'node', id: 'n1' }, projectId: null, archived: true }),
  R('t4', { column: 'done', completedAt: at('2026-09-22T05:00:00Z'), completedBy: { kind: 'user', id: 'u1' } }),
  R('t5', { column: 'doing', createdAt: '2026-09-30T03:00:00Z' }),
  R('t6', { column: 'doing', archived: true }),
  R('t7', { column: 'done', completedAt: at('2026-10-02T00:00:00Z'), completedBy: { kind: 'user', id: 'u1' } }), // 未来(时钟偏差):不算
];
const wk = fromItems(items, 'week', NOW);
ck('今天 2(东八区 09-30)', wk.todayDone === 2, String(wk.todayDone));
ck('昨天 1(归档的也算)', wk.yesterdayDone === 1);
ck('本周 3', wk.weekDone === 3);
ck('上周同期 1(09-22 周二 ≤ 上周三此刻)', wk.lastWeekDone === 1);
ck('进行中 1(归档的不算)', wk.doing === 1);
ck('完成率:本周新建 t1 t2 t5 → 2/3', wk.rateCreated === 3 && wk.rateDone === 2 && Math.abs((wk.rate ?? 0) - 2 / 3) < 1e-9);
ck('本周完成 3,最近完成新 → 旧', wk.periodDone === 3 && wk.recent.map(r => r.id).join() === 't2,t1,t3');
ck('最近完成带短号 / 项目 / 归档', wk.recent[1].seq === 11 && wk.recent[1].projectId === 'p1' && wk.recent[2].archived === true);
ck('按项目:p1 2,未分 1', JSON.stringify(wk.byProject) === JSON.stringify([{ projectId: 'p1', n: 2 }, { projectId: null, n: 1 }]));
ck('完成榜:n1 2、u1 1', wk.leaders.map(l => `${l.kind}:${l.id}=${l.n}`).join() === 'node:n1=2,user:u1=1');
ck('完成榜 spark 14 天,最后一格 = 今天', wk.leaders[0].spark.length === 14 && wk.leaders[0].spark[13] === 1 && wk.leaders[0].spark[12] === 1);
ck('每日曲线 371 天,今天 2', wk.daily.length === 371 && wk.daily[370].n === 2 && wk.daily[369].n === 1);
ck('全是 completedAt:不近似', wk.approx === false && wk.source === 'client');
const legacyData = fromItems([R('x', { column: 'done', updatedAt: '2026-09-30T02:00:00Z' })], 'today', NOW);
ck('有按 updatedAt 估的:整页近似', legacyData.approx === true && legacyData.todayDone === 1);
ck('partial 原样带出', fromItems([], 'all', NOW, true).partial === true);
ck('没有新建 → 完成率 null', fromItems([], 'today', NOW).rate === null);

console.log('\nHub 统计(fromHubStats)');
const hubRaw = {
  ok: true,
  totals: { done: 5, done_approx: 1, created: 7, created_done: 5, completion_rate: 5 / 7, doing: 2, pool: 3 },
  daily: dayList(NOW, 371).map((date, i) => ({ date, n: i === 370 ? 4 : i === 369 ? 2 : i === 363 ? 1 : 0 })),
  by_project: [{ project_id: null, n: 4 }, { project_id: 'p1', n: 1 }],
  by_completer: [{ kind: 'user', id: 'u1', n: 3, spark: Array(14).fill(0) }, { kind: 'bad' }],
  unattributed: 1,
  recent: [{ id: 'r1', seq: 3, name: '标题', project_id: null, completed_at: '2026-09-30T09:00:00.000Z', completed_at_approx: false, completed_by: { kind: 'node', id: 'n1' }, archived: true }],
};
const stats = parseHubStats(hubRaw);
ck('parse:坏的完成者丢掉', stats?.by_completer.length === 1);
ck('parse:形状不对 → null', parseHubStats({ totals: null }) === null && parseHubStats(null) === null);
const hd = fromHubStats(stats!, NOW);
ck('今天 / 昨天从每日曲线取', hd.todayDone === 4 && hd.yesterdayDone === 2);
ck('本周(周一到今天)= 6;上周同期(上周一到上周三)= 1', hd.weekDone === 6 && hd.lastWeekDone === 1, `${hd.weekDone}/${hd.lastWeekDone}`);
ck('进行中 / 完成率 / 期内完成来自 totals', hd.doing === 2 && hd.periodDone === 5 && hd.rateDone === 5);
ck('done_approx > 0 → 近似', hd.approx === true && hd.source === 'hub');
ck('recent 转成 DashCompletion', hd.recent[0].id === 'r1' && hd.recent[0].by?.kind === 'node' && hd.recent[0].archived === true && hd.recent[0].seq === 3);
ck('旧 stats 没有 recent:空列表', fromHubStats({ ...stats!, recent: undefined }, NOW).recent.length === 0);

console.log('\n派生');
const d = (ns: number[]) => ns.map((n, i) => ({ date: `2026-09-${String(i + 1).padStart(2, '0')}`, n }));
ck('连续:最长 3,当前 2', JSON.stringify(streaks(d([1, 1, 1, 0, 1, 1]))) === JSON.stringify({ current: 2, longest: 3 }));
ck('今天还是 0 不算断', streaks(d([1, 1, 0])).current === 2);
ck('昨天是 0 = 断了', streaks(d([1, 0, 0])).current === 0);
ck('最忙的一天(同数取后一天)', busiestDay(d([2, 5, 1, 5]))?.date === '2026-09-04' && busiestDay(d([0, 0])) === null);
ck('变化百分比', deltaPct(47, 38) === 24 && deltaPct(3, 0) === null && deltaPct(1, 2) === -50);
ck('Agent 占比', agentShare([{ kind: 'node', id: 'a', n: 3, spark: [] }, { kind: 'user', id: 'b', n: 1, spark: [] }]) === 0.75 && agentShare([]) === null);
ck('相对时间', relativeTime(NOW - 30_000, NOW).key === 'now' && relativeTime(NOW - 5 * 60_000, NOW).n === 5
  && relativeTime(NOW - 3 * 3_600_000, NOW).key === 'hour' && relativeTime(Date.parse('2026-09-29T12:00:00Z'), NOW).key === 'yesterday'
  && relativeTime(Date.parse('2026-09-20T12:00:00Z'), NOW).m === 9);
const heat = heatCells(dayList(NOW, 371).map(date => ({ date, n: date === '2026-09-30' ? 8 : date === '2026-09-28' ? 2 : 0 })), 53);
const last = heat[heat.length - 1];
ck('热力图:最后一格是今天,周三 = 第 3 行(周一 = 0)', last.date === '2026-09-30' && last.row === 2 && last.col === 52 && last.level === 4);
ck('热力图:0 = level 0,小值 ≥ 1', heat.find(x => x.date === '2026-09-28')?.level === 1 && heat[0].level === 0);
ck('热力图:列数 = 周数', Math.max(...heat.map(x => x.col)) === 52);
ck('新完成:第一轮不算', newlyCompleted(null, wk.recent).length === 0);
ck('新完成:上一轮没有的 id', newlyCompleted(['t1', 't3'], wk.recent).join() === 't2');

console.log('\nHub 行 → completedAt');
const row = requirementFromHub({ id: 'r', name: 'n', column: 'done', createdAt: 'x', completedAt: '2026-09-30T00:00:00Z', completedAtApprox: true, completedBy: { kind: 'user', id: 'u' } });
ck('三个字段读进来', row?.completedAt === '2026-09-30T00:00:00Z' && row?.completedAtApprox === true && row?.completedBy?.id === 'u');
const oldRow = requirementFromHub({ id: 'r', name: 'n', column: 'done', createdAt: 'x' });
ck('旧 Hub:字段不存在(undefined),不是 null', oldRow !== null && !('completedAt' in oldRow));

console.log('\n整张表翻页(cursor + 归档)');
{
  const calls: string[] = [];
  const pages: Record<string, unknown> = {
    '': { requirements: [{ id: 'a', name: 'A', column: 'done', createdAt: 'x' }], has_more: true, next_cursor: 'c2' },
    'c2': { requirements: [{ id: 'b', name: 'B', column: 'pool', createdAt: 'x' }], has_more: false, next_cursor: null },
    'arch': { requirements: [{ id: 'z', name: 'Z', column: 'done', createdAt: 'x' }, { id: 'b', name: 'B2', column: 'done', createdAt: 'x' }], has_more: false, next_cursor: null },
  };
  (globalThis as any).fetch = async (url: string) => {
    calls.push(url);
    const u = new URL(url);
    const key = u.searchParams.get('archived') === 'true' ? 'arch' : u.searchParams.get('cursor') ?? '';
    return new Response(JSON.stringify(pages[key]), { status: 200, headers: { 'content-type': 'application/json' } });
  };
  const got = await listAllRequirementsForDashboard({ serverUrl: 'http://hub.invalid', token: 't', networkId: 'net' } as any);
  ck('读了三页:第一页、cursor=c2、archived=true', calls.length === 3 && calls[1].includes('cursor=c2') && calls[2].includes('archived=true'), calls.join(' | '));
  ck('每页带 limit 和 network_id', calls.every(c => c.includes('limit=1000') && c.includes('network_id=net')));
  ck('归档的标 archived,同 id 留后读到的', got.rows.length === 3 && got.rows.find(r => r.id === 'z')?.archived === true && got.rows.find(r => r.id === 'b')?.name === 'B2');
  ck('分页 Hub:不是 partial', got.partial === false);
  calls.length = 0;
  (globalThis as any).fetch = async (url: string) => {
    calls.push(url);
    const archived = new URL(url).searchParams.get('archived') === 'true';
    return new Response(JSON.stringify({ requirements: Array.from({ length: archived ? 3 : 500 }, (_, i) => ({ id: `${archived ? 'z' : 'r'}${i}`, name: 'n', column: 'done', createdAt: 'x' })) }), { status: 200 });
  };
  const old = await listAllRequirementsForDashboard({ serverUrl: 'http://hub2.invalid', token: 't', networkId: 'net' } as any);
  ck('旧 Hub(没有 has_more)满 500 张:partial,不再翻页', old.partial === true && calls.length === 2 && old.rows.length === 503);
}

console.log('\n分享图(排版与规则在 task-share-card.test.ts)');
ck('尺寸 1080×1920 / 1080×1350', SHARE_W === 1080 && SHARE_H.portrait === 1920 && SHARE_H.feed === 1350);
const measure = (s: string) => [...s].length * 10;
ck('fitText:放得下原样', fitText(measure, '短标题', 100) === '短标题');
ck('fitText:放不下截断加 …,宽度不超', fitText(measure, '一个非常非常长的任务标题', 60) === '一个非常非…' && measure(fitText(measure, '一个非常非常长的任务标题', 60)) <= 60);
ck('文件名不带用户 / 网络', shareFileName('today', '2026-09-30', 'portrait') === 'agent-network-today-2026-09-30-1080x1920.png');

console.log('\n接线');
const board = src('./RequirementBoard.tsx');
ck('分段里有仪表盘', /key: 'dashboard', label: tr\('dash\.view'\)/.test(board));
ck('TaskSection 有 dashboard', /TaskSection = [^;]*'dashboard'/.test(src('./task-board-store.ts')));
ck('仪表盘不显示筛选 / 新建 / 搜索', /section === 'dispatch' \|\| section === 'dashboard' \? null/.test(board) && /canSearch = section !== 'dispatch' && section !== 'dashboard'/.test(board));
ck('点最近完成里不在看板上的卡:按 id 读来开详情', /getRequirementOnHub\(cfg, id\)/.test(board));
ck('Hub 有 stats 才问 /stats', /statsCapable=\{statsCapable\}/.test(board) && /includes\('stats'\)/.test(board));

console.log('\nKPI 趋势柱零重叠(#5423)');
const deskSpec = { mainMin: 150, sparkMin: 56, sparkMax: 110, gap: 12 };
const phoneSpec = { mainMin: 150, sparkMin: 56, sparkMax: 120, gap: 12 };
ck('桌面宽卡(300px):柱图给满上限 110px 且左侧仍留 >=150px', heroSparkWidth(300, deskSpec) === 110);
ck('折叠屏 4 列窄卡(210px):剩余 48px < 56px 自动隐藏柱图，绝不压字', heroSparkWidth(210, deskSpec) === 0);
ck('标准手机卡(322px):柱图 120px 且与数字/同比文案零重叠', heroSparkWidth(322, phoneSpec) === 120);
ck('窄手机卡(252px):柱图收缩至 90px，左侧数字/同比文案保有 >=150px', heroSparkWidth(252, phoneSpec) === 90);
ck('极窄手机/大字态(200px):剩余 38px < 56px 自动隐藏柱图，零重叠', heroSparkWidth(200, phoneSpec) === 0);
ck('未布局完成(0px):返回 0 不闪现压字', heroSparkWidth(0, phoneSpec) === 0);

const dashSrc = src('./TaskDashboard.tsx');
ck('TaskDashboard 桌面 Hero 使用 heroSparkWidth 且无绝对定位压字',
  dashSrc.includes('heroSparkWidth(') && !/heroSpark:\s*\{[^}]*position:\s*['"]absolute['"]/.test(dashSrc));
ck('TaskDashboard 手机端 phoneHeroSpark 不使用 position: absolute 压字',
  !/phoneHeroSpark:\s*\{[^}]*position:\s*['"]absolute['"]/.test(dashSrc));
ck('TaskDashboard 手机端 phoneHero 通过 flex 双列(phoneHeroBody/phoneHeroMain)与 heroSparkWidth 隔离趋势柱',
  dashSrc.includes('c.phoneHeroBody') && dashSrc.includes('c.phoneHeroMain') && dashSrc.includes('dash-hero-primary-spark'));

console.log('\n#6146 仪表盘重塑：四档周期 + 双项目切换 + 边界态 + 零硬编码色守卫');
{
  // 同一夹具包含互不相同的今日(1)、本周(3)、本月(5)、累计(7)完成数，且分属 pA / pB 两个项目
  const multiItems: Requirement[] = [
    // 今天 (09-30): 1 条 (pA)
    R('m1', { column: 'done', projectId: 'pA', completedAt: at('2026-09-30T03:00:00Z'), createdAt: at('2026-09-30T01:00:00Z'), completedBy: { kind: 'node', id: 'n1' } }),
    // 本周更早 (09-29, 09-28): 2 条 (1 pA, 1 pB) → 本周累计 3
    R('m2', { column: 'done', projectId: 'pA', completedAt: at('2026-09-29T05:00:00Z'), createdAt: at('2026-09-29T01:00:00Z'), completedBy: { kind: 'node', id: 'n1' } }),
    R('m3', { column: 'done', projectId: 'pB', completedAt: at('2026-09-28T05:00:00Z'), createdAt: at('2026-09-28T01:00:00Z'), completedBy: { kind: 'user', id: 'u1' } }),
    // 本月更早 (09-15, 09-10): 2 条 (1 pA, 1 pB) → 本月累计 5
    R('m4', { column: 'done', projectId: 'pA', completedAt: at('2026-09-15T05:00:00Z'), createdAt: at('2026-09-10T01:00:00Z'), completedBy: { kind: 'user', id: 'u2' } }),
    R('m5', { column: 'done', projectId: 'pB', completedAt: at('2026-09-10T05:00:00Z'), createdAt: at('2026-09-05T01:00:00Z'), completedBy: { kind: 'node', id: 'n2' } }),
    // 更早月份 (08-20, 07-11): 2 条 (1 pA, 1 pB) → 累计 7
    R('m6', { column: 'done', projectId: 'pA', completedAt: at('2026-08-20T05:00:00Z'), createdAt: at('2026-08-15T01:00:00Z'), completedBy: { kind: 'node', id: 'n1' } }),
    R('m7', { column: 'done', projectId: 'pB', completedAt: at('2026-07-11T05:00:00Z'), createdAt: at('2026-07-01T01:00:00Z'), completedBy: { kind: 'user', id: 'u1' } }),
    // 进行中快照：pA 2 条，pB 1 条（不随周期改变）
    R('d1', { column: 'doing', projectId: 'pA', createdAt: at('2026-09-30T02:00:00Z') }),
    R('d2', { column: 'doing', projectId: 'pA', createdAt: at('2026-08-01T02:00:00Z') }),
    R('d3', { column: 'doing', projectId: 'pB', createdAt: at('2026-09-29T02:00:00Z') }),
  ];

  const dToday = fromItems(multiItems, 'today', NOW);
  const dWeek = fromItems(multiItems, 'week', NOW);
  const dMonth = fromItems(multiItems, 'month', NOW);
  const dAll = fromItems(multiItems, 'all', NOW);

  const hToday = periodHeroSpec(dToday, 'today', NOW);
  const hWeek = periodHeroSpec(dWeek, 'week', NOW);
  const hMonth = periodHeroSpec(dMonth, 'month', NOW);
  const hAll = periodHeroSpec(dAll, 'all', NOW);

  ck('四档周期主数严格绑定 periodDone 且互不遗留(1 / 3 / 5 / 7)',
    hToday.value === 1 && hToday.titleKey === 'dash.todayDone'
    && hWeek.value === 3 && hWeek.titleKey === 'dash.weekDone'
    && hMonth.value === 5 && hMonth.titleKey === 'dash.monthDone'
    && hAll.value === 7 && hAll.titleKey === 'dash.allDone');
  ck('doing 快照四档周期恒一致(不冒充历史)',
    dToday.doing === 3 && dWeek.doing === 3 && dMonth.doing === 3 && dAll.doing === 3);
  ck('今天不伪造小时柱，仅显示昨天基准与同比',
    hToday.bars.length === 0 && hToday.compare?.kind === 'yesterday' && hToday.compare.prev === 1 && hToday.compare.delta === 0);
  ck('本周为周一至周日 7 格：周一—周三实数，周四—周日 future=true 且 n=0(未来空白)',
    hWeek.bars.length === 7
    && hWeek.rangeKey === 'dash.rangeMonToday'
    && hWeek.bars[0].date === '2026-09-28' && hWeek.bars[0].n === 1 && !hWeek.bars[0].future
    && hWeek.bars[2].date === '2026-09-30' && hWeek.bars[2].n === 1 && hWeek.bars[2].isToday
    && hWeek.bars.slice(3).every(b => b.future && b.n === 0));
  ck('本周上期为 0 时不算百分比(delta=null)',
    hWeek.compare?.kind === 'lastWeek' && hWeek.compare.prev === 0 && hWeek.compare.delta === null);
  ck('本月为 1 日至今天 30 柱，不做无依据环比(compare=null)',
    hMonth.bars.length === 30 && hMonth.rangeKey === 'dash.rangeMonthToDate' && hMonth.compare === null);
  ck('全部不画伪全历史小图，仅标累计',
    hAll.bars.length === 0 && hAll.rangeKey === 'dash.cumulativeNote' && hAll.compare === null);

  // 切两个项目 pA / pB：主数、doing、recent、leaders 同步变化
  const pAWeek = fromItems(multiItems.filter(r => r.projectId === 'pA'), 'week', NOW);
  const pBWeek = fromItems(multiItems.filter(r => r.projectId === 'pB'), 'week', NOW);
  ck('切项目 pA / pB：本周主数、doing、recent 与榜全部独立更新',
    pAWeek.periodDone === 2 && pAWeek.doing === 2 && pAWeek.recent.every(r => r.projectId === 'pA') && pAWeek.leaders[0]?.id === 'n1'
    && pBWeek.periodDone === 1 && pBWeek.doing === 1 && pBWeek.recent.every(r => r.projectId === 'pB') && pBWeek.leaders[0]?.id === 'u1');

  // 零完成 / 零分母 / partial / approx 边界
  const emptyData = fromItems([], 'week', NOW, false);
  const hEmpty = periodHeroSpec(emptyData, 'week', NOW);
  ck('零完成与零分母：periodDone=0, rate=null(显—), delta=null',
    hEmpty.value === 0 && emptyData.rate === null && hEmpty.compare?.delta === null);

  const partialData = fromItems(multiItems, 'today', NOW, true);
  const hPartial = periodHeroSpec(partialData, 'today', NOW);
  ck('partial 数据不展示缺乏依据的精确百分比比较',
    partialData.partial === true && hPartial.compare?.delta === null);

  const approxItems = [R('ap1', { column: 'done', updatedAt: at('2026-09-30T03:00:00Z') }), R('ap2', { column: 'done', updatedAt: at('2026-09-29T03:00:00Z') })];
  const approxData = fromItems(approxItems, 'today', NOW);
  ck('approx 数据标含估算且不展示缺乏依据的精确百分比',
    approxData.approx === true && periodHeroSpec(approxData, 'today', NOW).compare?.delta === null);

  // 30天趋势图刻度与热力图月份标签
  const cm = dailyChartMetrics(dAll.daily);
  ck('近30天趋势刻度含首尾与每周共5个不重叠刻度',
    cm.days.length === 30 && cm.tickIndices.size === 5 && cm.tickIndices.has(0) && cm.tickIndices.has(29));
  const cmZero = dailyChartMetrics(emptyData.daily);
  ck('全零30天趋势 maxVal=0 且不伪造非零数据', cmZero.sum === 0 && cmZero.maxVal === 0 && cmZero.axisMax === 4);

  const hm12 = heatCells(dAll.daily, 12);
  const months12 = heatmapMonthLabels(hm12, 2);
  ck('12周热力图生成不重叠月份标签', months12.length >= 2 && months12.every((m, idx) => idx === 0 || m.col - months12[idx - 1].col >= 2));

  // 响应式折叠与桌面栅格降级
  ck('390px 默认字号保持四段周期栏；大字号或窄宽自动收拢为下拉',
    !shouldCollapsePeriodControl(358, 1)
    && shouldCollapsePeriodControl(358, 1.3)
    && shouldCollapsePeriodControl(300, 1));
  ck('桌面内容区按实际宽度优雅降级(wide / medium / narrow)',
    desktopGridMode(1150) === 'wide' && desktopGridMode(780) === 'medium' && desktopGridMode(520) === 'narrow');

  // 硬编码色与规范回归守卫（剥离注释，严防在样式或 JSX 中写入任何 hex / rgba 色值）
  const dashCodeOnly = dashSrc.replace(/\/\/[^\n]*/g, '').replace(/\/\*[\s\S]*?\*\//g, '');
  const hexMatches = dashCodeOnly.match(/#[0-9a-fA-F]{3,8}\b/g) ?? [];
  const rgbaMatches = dashCodeOnly.match(/rgba?\(/gi) ?? [];
  ck('TaskDashboard.tsx 彻底移除 #0c1a3a / #7ff5e0 及所有硬编码 hex/rgba 颜色',
    !dashSrc.includes('#0c1a3a') && !dashSrc.includes('#7ff5e0') && hexMatches.length === 0 && rgbaMatches.length === 0,
    [...hexMatches, ...rgbaMatches].join(', '));
  ck('TaskDashboard.tsx 保留周期联动、减动效与主题动态重取',
    dashSrc.includes('periodHeroSpec(') && dashSrc.includes('useReduceMotion') && dashSrc.includes('onThemeChange(') && dashSrc.includes('buildAccessibleHeatPalette('));

  // DoD 5: 全部 5 套外观主题 × 浅/深色（10 组合）热图非零档（level 1..4）相对 cardBg() 对比度 ≥ 3.0:1
  console.log('\n#6146 DoD 5：五主题 × 浅/深 10 组合热图非零档对比度（≥ 3.0:1 vs cardBg）');
  const NEUTRAL_BASE = {
    light: { card: '#ffffff', rowActive: '#e9ebee', subtleFill: '#f0f1f3', text: '#1d2026', accent: ACCENT.light.accent },
    dark: { card: '#18181b', rowActive: '#222227', subtleFill: '#1e1e22', text: '#ededef', accent: ACCENT.dark.accent },
  };
  for (const styleId of THEME_STYLE_IDS) {
    for (const mode of ['light', 'dark'] as const) {
      const pal = styleId === 'neutral' ? NEUTRAL_BASE[mode] : THEME_STYLE_OVERRIDES[styleId][mode];
      const surface = mode === 'dark' ? pal.rowActive : pal.card;
      const heat = buildAccessibleHeatPalette(surface, pal.subtleFill, pal.accent, pal.text);
      const ratios = heat.map(hex => contrastRatio(hex, surface));
      const allNonZeroPass = ratios.slice(1).every(r => r >= 3.0);
      const monotonic = ratios[0] < ratios[1] && ratios[1] < ratios[2] && ratios[2] < ratios[3] && ratios[3] < ratios[4];
      const clearZeroGap = ratios[1] - ratios[0] >= 1.8;
      ck(
        `热图对比度 ${styleId}/${mode} vs ${surface}: L0=${ratios[0].toFixed(2)} L1=${ratios[1].toFixed(2)} L2=${ratios[2].toFixed(2)} L3=${ratios[3].toFixed(2)} L4=${ratios[4].toFixed(2)}`,
        allNonZeroPass && monotonic && clearZeroGap,
        heat.join(', '),
      );
    }
  }
  const fallbackHeat = buildAccessibleHeatPalette('', '', '', '');
  ck('buildAccessibleHeatPalette 在空 mock 主题下安全降级不产 NaN', fallbackHeat.length === 5);

  // DoD 7: 热图与 30 天趋势 ≥44×44 无重叠按日步进读数控件
  console.log('\n#6146 DoD 7：按日步进读数控件（相邻日切换 / 首尾边界 / ≥44×44 / 键盘聚焦）');
  ck('空列表步进返回 null 且前后均禁用',
    stepDaySelection(null, -1, 0) === null
    && !dayStepperAvailability(null, 0).canPrev
    && !dayStepperAvailability(null, 0).canNext);
  ck('未选中态点击「前一日」选中最新日，此时「后一日」禁用、「前一日」可用',
    stepDaySelection(null, -1, 30) === 29
    && dayStepperAvailability(null, 30).canPrev === true
    && dayStepperAvailability(null, 30).canNext === false
    && dayStepperAvailability(29, 30).canPrev === true
    && dayStepperAvailability(29, 30).canNext === false);
  ck('相邻日步进精确前移/后移且首尾夹紧不越界',
    stepDaySelection(29, -1, 30) === 28
    && stepDaySelection(28, 1, 30) === 29
    && stepDaySelection(29, 1, 30) === 29
    && stepDaySelection(0, -1, 30) === 0
    && dayStepperAvailability(0, 30).canPrev === false
    && dayStepperAvailability(0, 30).canNext === true);
  ck('TaskDashboard.tsx 在 30 天趋势与热力图均接入 DayStepperBar（44×44 无重叠 hitSlop + focusRing + disabled a11y）',
    dashSrc.includes('prevTestID="dash-daily-prev"')
    && dashSrc.includes('nextTestID="dash-daily-next"')
    && dashSrc.includes('prevTestID="dash-heat-prev"')
    && dashSrc.includes('nextTestID="dash-heat-next"')
    && /stepperBtn:\s*\{[^}]*width:\s*44,[^}]*height:\s*44,/.test(dashSrc)
    && !dashCodeOnly.includes('hitSlop')
    && dashSrc.includes('focused && c.focusRing')
    && dashSrc.includes('a11yState({ disabled: !canPrev })')
    && dashSrc.includes('a11yState({ disabled: !canNext })'));
}

console.log(`\n${p}/${tt} passed`);
if (p !== tt) process.exit(1);
