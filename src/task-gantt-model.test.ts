// 甘特图(任务页第三个视图)的纯逻辑。ck 风格自执行(scripts/run-tests.mjs 逐个跑),不是 bun:test。
// 时区用固定偏移时钟(东八区),结果不随跑测试的机器变。
import { readFileSync } from 'node:fs';
import { fixedOffsetClock } from './due-time';
import {
  GANTT_DAY_PX, GANTT_MAX_BACK_DAYS, GANTT_START_SOURCE, NO_AGENT_GROUP, NO_PROJECT_GROUP,
  agentOf, barGeometry, barOverdue, dayDiff, firstCurrentWeek, ganttBar, ganttEnd, ganttGroups, ganttRange, ganttStart, ganttTicks, ganttWeeks,
  initialGanttScrollX, initialGanttScrollY, mondayOf, plusDays, todayX, weekStrip, weekdayOf, clampDragDays, dragDays, shiftedDue, pinnedMonth,
  type GanttLine,
} from './task-gantt-model';
import { requirementFromHub } from './requirements-hub';
import type { Requirement, RequirementProject } from './requirements-model';
import { t, setLanguagePreference } from './i18n';
import './i18n-tasks';
import { colors, setThemeMode, setThemeStyle } from './theme';
import { THEME_STYLE_IDS } from './theme-styles';

let p = 0, tt = 0;
const ck = (n: string, c: boolean, extra = '') => { tt++; if (c) { p++; console.log(`  ✓ ${n}`); } else console.log(`  ✗ ${n}${extra ? ` (${extra})` : ''}`); };
const src = (f: string) => readFileSync(new URL(f, import.meta.url), 'utf8').replace(/\r\n?/g, '\n');
const cst = fixedOffsetClock(480);
const R = (id: string, o: Partial<Requirement> = {}): Requirement => ({
  id, name: `任务${id}`, priority: 'normal', assignee: '', due: '', column: 'pool', createdAt: '2026-09-20T02:00:00Z', owner: null, participants: [], ...o,
});

console.log('\n日期运算');
ck('dayDiff 跨月', dayDiff('2026-09-28', '2026-10-02') === 4);
ck('plusDays 跨年', plusDays('2026-12-30', 3) === '2027-01-02');
ck('2026-09-30 是周三(周一 = 0)', weekdayOf('2026-09-30') === 2);
ck('mondayOf 周日 → 前一个周一', mondayOf('2026-10-04') === '2026-09-28');
ck('mondayOf 周一 → 自己', mondayOf('2026-09-28') === '2026-09-28');

console.log('\n开始 / 结束');
ck('开始来源写明是创建时间(STEP 1:Hub 没有开始字段)', GANTT_START_SOURCE === 'createdAt');
ck('开始 = 创建时间的本地日期(UTC 16:30 = 东八区次日)', ganttStart(R('a', { createdAt: '2026-09-20T16:30:00Z' }), cst) === '2026-09-21');
ck('创建时间读不出 = null', ganttStart(R('a', { createdAt: '' }), cst) === null);
ck('全天期限 = 那一天', ganttEnd(R('a', { due: '2026-10-01' }), cst) === '2026-10-01');
ck('带时刻的期限按本地日期', ganttEnd(R('a', { due: '2026-09-30T17:00:00Z' }), cst) === '2026-10-01');
ck('没有期限 = null', ganttEnd(R('a'), cst) === null && ganttBar(R('a'), cst) === null);
const normal = ganttBar(R('a', { due: '2026-10-01' }), cst)!;
ck('正常的条:创建日 → 期限日', normal.start === '2026-09-20' && normal.end === '2026-10-01' && !normal.collapsed);
const late = ganttBar(R('a', { createdAt: '2026-10-05T00:00:00Z', due: '2026-10-01' }), cst)!;
ck('创建晚于期限:只画期限那一天,不画倒着的条', late.start === '2026-10-01' && late.end === '2026-10-01' && late.collapsed);
const noCreated = ganttBar(R('a', { createdAt: '', due: '2026-10-01' }), cst)!;
ck('没有创建时间:只画期限那一天', noCreated.start === noCreated.end && noCreated.collapsed);

console.log('\n分组');
const projects: RequirementProject[] = [
  { id: 'p2', name: '乙', color: '#22aa55', sort: 2, archived: false },
  { id: 'p1', name: '甲', color: '#2255aa', sort: 1, archived: false },
];
const items: Requirement[] = [
  R('a', { due: '2026-10-03', projectId: 'p2', agentOwner: { kind: 'node', id: 'n_b' } }),
  R('b', { due: '2026-10-01', projectId: 'p1', createdAt: '2026-09-25T00:00:00Z', agentOwner: { kind: 'node', id: 'n_a' } }),
  R('c', { due: '2026-10-02', projectId: null, owner: { kind: 'node', id: 'n_a' } }),
  R('d', { due: '2026-10-01', projectId: 'p1', createdAt: '2026-09-10T00:00:00Z' }),
  R('e', { projectId: 'p1', createdAt: '2026-09-01T00:00:00Z' }),
  R('f', { projectId: 'p1', createdAt: '2026-09-02T00:00:00Z' }),
  R('g', { due: '2026-10-04', projectId: 'gone' }),
];
const byProject = ganttGroups(items, { groupBy: 'project', projects, clock: cst });
ck('按项目:项目排序 → 已删项目 → 无项目最后', byProject.groups.map(g => g.key).join(',') === `p1,p2,gone,${NO_PROJECT_GROUP}`, byProject.groups.map(g => g.key).join(','));
ck('组内按开始 → 结束', byProject.groups[0].bars.map(b => b.item.id).join('') === 'db');
ck('已删项目的组没有 project 对象(界面按「无项目」的名字画)', byProject.groups[2].kind === 'project' && byProject.groups[2].project === undefined);
ck('没有期限的不进组,进「未设期限」,新建的在前', byProject.undated.map(i => i.id).join('') === 'fe');
ck('每张有期限的卡正好出现一次', byProject.groups.flatMap(g => g.bars).length === 5);
const names: Record<string, string> = { n_a: '乙节点', n_b: '甲节点' };
const byAgent = ganttGroups(items, { groupBy: 'agent', projects, clock: cst, nameOf: ref => names[ref.id] ?? ref.id });
ck('按 Agent:按名字排,无负责 Agent 最后', byAgent.groups.map(g => g.key).join(',') === `node:n_b,node:n_a,${NO_AGENT_GROUP}`, byAgent.groups.map(g => g.key).join(','));
ck('旧 Hub(负责人是节点)也归到那个 Agent', byAgent.groups[1].bars.map(b => b.item.id).sort().join('') === 'bc');
ck('agentOf:负责 Agent 优先;人类负责人不算 Agent', agentOf(R('x', { owner: { kind: 'user', id: 'u' } })) === null && agentOf(R('x', { owner: { kind: 'node', id: 'n' }, agentOwner: { kind: 'node', id: 'm' } }))?.id === 'm');
const oldHub = ganttGroups(items, { groupBy: 'project', projects: null, clock: cst });
ck('旧 Hub 没有项目:按项目分组退化成一整组', oldHub.groups.length === 1 && oldHub.groups[0].kind === 'none' && oldHub.groups[0].bars.length === 5);

console.log('\n范围 / 位置');
const today = '2026-09-30';
const bars = byProject.groups.flatMap(g => g.bars);
const range = ganttRange(bars, today);
ck('范围从周一开始、到周日结束', weekdayOf(range.start) === 0 && weekdayOf(plusDays(range.start, range.days - 1)) === 6, `${range.start}+${range.days}`);
ck('范围包含最早的开始和今天', range.start <= '2026-09-10' && dayDiff(range.start, today) > 0);
ck('今天之后至少留三周', dayDiff(today, plusDays(range.start, range.days - 1)) >= 21);
const ancient = ganttBar(R('z', { createdAt: '2025-01-01T00:00:00Z', due: '2026-10-01' }), cst)!;
const r2 = ganttRange([ancient], today);
ck(`很早建的卡:最多往回 ${GANTT_MAX_BACK_DAYS} 天(+对齐)`, dayDiff(r2.start, today) <= GANTT_MAX_BACK_DAYS + 10 && dayDiff(r2.start, today) >= GANTT_MAX_BACK_DAYS);
const geoA = barGeometry(ancient, r2, 10);
ck('被截断的条从 0 画起并标记', geoA.x === 0 && geoA.clippedLeft && geoA.w === (dayDiff(r2.start, '2026-10-01') + 1) * 10);
const geo = barGeometry(normal, range, GANTT_DAY_PX.day);
ck('条宽 = 天数(含两头) × 每天宽', geo.w === 12 * GANTT_DAY_PX.day && geo.x === dayDiff(range.start, '2026-09-20') * GANTT_DAY_PX.day && !geo.clippedLeft);
ck('一天的条也有一整天宽', barGeometry(late, range, 32).w === 32);
ck('今天线在那一天的中间', todayX(range, today, 32) === dayDiff(range.start, today) * 32 + 16);
ck('今天不在范围里 = null', todayX({ start: '2026-01-05', days: 7 }, today, 32) === null);

console.log('\n刻度');
const days = ganttTicks(range, 'day');
ck('日刻度:每天一格', days.length === range.days && days[1].x === 32);
ck('日刻度:第一格和每月 1 日标月份', days[0].monthStart && days.filter(t => t.monthStart).every((t, i) => i === 0 || t.day === 1));
ck('日刻度:周六周日标周末', days.filter(t => t.weekend).every(t => weekdayOf(t.date) >= 5) && days.filter(t => t.weekend).length === range.days / 7 * 2);
const weeks = ganttTicks(range, 'week');
ck('周刻度:每个周一一格,x 间隔 7 × 10', weeks.length === range.days / 7 && weeks.every(t => weekdayOf(t.date) === 0) && weeks[1].x - weeks[0].x === 70);
ck('周刻度:换月的那一周标月份(且只有它)', weeks.every((t, i) => t.monthStart === (i === 0 || weeks[i - 1].month !== t.month)) && weeks.some((t, i) => i > 0 && t.monthStart));

console.log('\n钉住的月份(Owner:左边 9 月的日子头上只看得到 10 月)');
const r3 = { start: '2026-08-31', days: 70 };
const pm0 = pinnedMonth(r3, 0, 32);
ck('最左边是 8 月 31 日 → 8 月,9 月 1 日在 32px 之后', pm0.month === 8 && pm0.year === 2026 && pm0.nextIn === 32);
const pm1 = pinnedMonth(r3, 24 * 32 + 10, 32);
ck('滚到 9 月 24 日 → 9 月;10 月 1 日还有 7 天 − 10px', pm1.month === 9 && pm1.nextIn === 7 * 32 - 10);
ck('跨年:12 月 → 下个月是次年 1 月', pinnedMonth({ start: '2026-12-28', days: 14 }, 0, 10).nextIn === 4 * 10);
ck('偏移超出范围夹在两端', pinnedMonth(r3, -50, 32).month === 8 && pinnedMonth(r3, 1e9, 32).month === 11);
{
  // 周刻度(#5424):滚动月份标签落在每月第一个周一(2026-09-07 @ x=840, 2026-10-05 @ x=1120, 2026-11-02 @ x=1400)。
  // 当左边界落在 1 日与首个周一之间(如 9月6日 x=830 或 10月4日 x=1110)时，钉住月份必须停在上月并向左推出，
  // 绝不能提前切到新月与右侧滚动标签重叠(避免出现「92026年9月」「102026年10月」)。
  const rw = { start: '2026-06-15', days: 161 };
  const sepPre = pinnedMonth(rw, 830, 10, 'week');
  const sepAt = pinnedMonth(rw, 840, 10, 'week');
  const octPre = pinnedMonth(rw, 1110, 10, 'week');
  const octAt = pinnedMonth(rw, 1120, 10, 'week');
  ck('周刻度 pinnedMonth: 9月6日(首个周一前1天)仍钉住8月并按首个周一(840)推出(nextIn=10)',
    sepPre.month === 8 && sepPre.nextIn === 10, JSON.stringify(sepPre));
  ck('周刻度 pinnedMonth: 9月7日(首个周一)切到9月并距10月首个周一(1120)280px',
    sepAt.month === 9 && sepAt.nextIn === 280, JSON.stringify(sepAt));
  ck('周刻度 pinnedMonth: 10月4日(首个周一前1天)仍钉住9月并按首个周一(1120)推出(nextIn=10)',
    octPre.month === 9 && octPre.nextIn === 10, JSON.stringify(octPre));
  ck('周刻度 pinnedMonth: 10月5日(首个周一)切到10月并距11月首个周一(1400)280px',
    octAt.month === 10 && octAt.nextIn === 280, JSON.stringify(octAt));
}

console.log('\n逾期');
ck('期限已过且没完成 = 逾期', barOverdue(ganttBar(R('o', { due: '2026-09-29' }), cst)!, today));
ck('期限是今天不算逾期', !barOverdue(ganttBar(R('o', { due: today }), cst)!, today));
ck('完成的不算逾期', !barOverdue(ganttBar(R('o', { due: '2026-09-29', column: 'done' }), cst)!, today));

console.log('\n手机:按周列表');
const wk = ganttWeeks([
  R('a', { due: '2026-10-06' }),
  R('b', { due: '2026-09-22' }),
  R('c', { due: '2026-10-01' }),
  R('d', { due: '2026-09-28', createdAt: '2026-09-27T00:00:00Z' }),
  R('e'),
], today, cst);
ck('按期限所在的周分组,按时间先后', wk.weeks.map(w => `${w.monday}:${w.offset}`).join(' ') === '2026-09-21:-1 2026-09-28:0 2026-10-05:1', wk.weeks.map(w => `${w.monday}:${w.offset}`).join(' '));
ck('周内按期限', wk.weeks[1].bars.map(b => b.item.id).join('') === 'dc');
ck('没有期限的单独一组', wk.undated.map(i => i.id).join('') === 'e');
ck('打开时先到本周', firstCurrentWeek(wk.weeks) === 1);
ck('都在过去就停在最后一组', firstCurrentWeek(wk.weeks.slice(0, 1)) === 0 && firstCurrentWeek([]) === 0);
const d = wk.weeks[1].bars[0];
ck('七格小条:周日开始、周一结束 → 只亮周一', weekStrip(d, '2026-09-28').map(Number).join('') === '1000000');
ck('七格小条:跨整周 → 全亮', weekStrip(ganttBar(R('x', { due: '2026-10-20' }), cst)!, '2026-09-28').every(Boolean));

console.log('\n开始字段(Hub start_date)');
ck('设了开始就用开始,不用创建时间', ganttStart(R('s', { start: '2026-09-25', createdAt: '2026-09-01T00:00:00Z' }), cst) === '2026-09-25');
ck('开始是时刻:按本地日期', ganttStart(R('s', { start: '2026-09-24T17:00:00Z' }), cst) === '2026-09-25');
ck('开始为空(没设)退回创建时间', ganttStart(R('s', { start: '', createdAt: '2026-09-01T00:00:00Z' }), cst) === '2026-09-01');
const fromHub = requirementFromHub({ id: 'h', name: 'x', start: '2026-09-25', due: '2026-10-01', createdAt: '2026-09-01T00:00:00Z' });
const badStart = requirementFromHub({ id: 'h', name: 'x', start: 'nope' });
const oldHub2 = requirementFromHub({ id: 'h', name: 'x' });
ck('从 Hub 读 start;坏值当没设;旧 Hub 没这个字段 = undefined', fromHub?.start === '2026-09-25' && badStart?.start === '' && oldHub2 !== null && !('start' in oldHub2));

console.log('\n拖动改期限');
ck('拖动像素 → 天数(四舍五入)', dragDays(47, 32) === 1 && dragDays(-96, 32) === -3 && dragDays(-81, 32) === -3 && dragDays(15, 32) === 0 && dragDays(NaN, 32) === 0);
ck('往左拖不早于开始那天', clampDragDays(normal, -30) === -11 && clampDragDays(normal, -3) === -3);
ck('只画一天的条(没有真实开始)不限', clampDragDays(late, -5) === -5);
ck('全天期限挪几天还是全天', shiftedDue('2026-10-01', 3, cst) === '2026-10-04' && shiftedDue('2026-10-01', -1, cst) === '2026-09-30');
ck('带时刻的期限保留本地时刻,输出 Hub 的规范形状', shiftedDue('2026-09-30T10:30:00Z', 2, cst) === '2026-10-02T10:30:00Z');
ck('挪 0 天或读不懂 = 不发请求', shiftedDue('2026-10-01', 0, cst) === null && shiftedDue('', 2, cst) === null);

console.log('\n接线');
const board = src('./RequirementBoard.tsx');
const store = src('./task-board-store.ts');
ck('任务页分段有第三项「甘特图」,紧跟看板', /key: 'board'[^\n]*\n[^\n]*\n\s*\{ key: 'gantt', label: tr\('gantt\.view'\) \}/.test(board));
ck('TaskSection 有 gantt', /TaskSection = [^;]*'gantt'/.test(store));
ck('甘特图吃筛选后的 visible、点条打开现有详情、手机走 narrow', /<TaskGantt items=\{visible\}[^>]*onOpen=\{openDetail\}[^>]*phone=\{narrow\}/.test(board));
const gantt = src('./TaskGantt.tsx');
ck('甘特图自己不写 Hub:改期限交给 RequirementBoard.setDue', !/updateRequirementOnHub|moveRequirementOnHub|PATCH/.test(gantt));
ck('setDue 只发 { due }(描述等别的字段不动),失败退回原值', /const setDue = async[\s\S]*?saveEdit\(id, \{ due \}\)[\s\S]*?due: prev\.due/.test(board));
ck('只有鼠标(pointer)才能拖;手机 / 触屏不传 onDue', /onDue=\{pointer \? /.test(board) && !/GanttWeekList[^\n]*onDue/.test(gantt));
ck('把手是条的兄弟节点(松手不会被当成点条)', /testID=\{`gantt-bar-\$\{bar\.item\.id\}`\}\s*\/>\s*\{onDue \?/.test(gantt));
ck('工具栏写明开始 = 创建时间', /gantt\.startNote/.test(gantt));
ck('日期头:任务数旁边写出没画的(未设期限)条数', /gantt\.undatedCount', \{ n: undated\.length \}/.test(gantt));
ck('日期头:最左边的月份钉住(PinnedMonth)', /<PinnedMonth subscribe=/.test(gantt));
for (const lang of ['zh', 'en'] as const) {
  setLanguagePreference(lang);
  ck(`${lang}:甘特图文案都有翻译`, ['gantt.view', 'gantt.startNote', 'gantt.undated', 'gantt.byProject', 'gantt.byAgent', 'gantt.thisWeek'].every(k => t(k) !== k));
}
setLanguagePreference('zh');
ck('中文分段名就是「甘特图」', t('gantt.view') === '甘特图');

console.log('\n视口定位与 Android 防裁切(#5424)');
ck('initialGanttScrollX: 正常定位今天在可视区左 30%', (() => {
  const sx = initialGanttScrollX(range, today, 32, 600);
  const txVal = todayX(range, today, 32)!;
  return sx === Math.max(0, Math.min(range.days * 32 - 600, txVal - 180));
})());
ck('initialGanttScrollX: 范围短于视口或未量宽时返回 0（不出现负偏移）',
  initialGanttScrollX({ start: '2026-09-28', days: 7 }, today, 32, 800) === 0
  && initialGanttScrollX(range, today, 32, 0) === 0
  && initialGanttScrollX({ start: '2026-01-05', days: 7 }, today, 32, 600) === 0);

const oldBar = ganttBar(R('old', { createdAt: '2026-07-01T00:00:00Z', due: '2026-07-10' }), cst)!;
const activeBar = ganttBar(R('act', { createdAt: '2026-09-28T00:00:00Z', due: '2026-10-03' }), cst)!;
const activeRange = ganttRange([oldBar, activeBar], today);
const activeScrollX = initialGanttScrollX(activeRange, today, 32, 600);
const topActiveLines: GanttLine[] = [
  { kind: 'group', group: { key: 'g1', kind: 'none', bars: [activeBar] } },
  { kind: 'bar', bar: activeBar },
];
ck('initialGanttScrollY: 首屏顶部已有今天附近活跃任务时不滚动(返回 0)',
  initialGanttScrollY(topActiveLines, activeRange, 32, activeScrollX, 600, { groupH: 34, rowH: 36, viewportH: 360 }) === 0);

const buriedActiveLines: GanttLine[] = [
  { kind: 'group', group: { key: 'g1', kind: 'none', bars: Array.from({ length: 12 }, () => oldBar) } },
  ...Array.from({ length: 12 }, () => ({ kind: 'bar' as const, bar: oldBar })),
  { kind: 'group', group: { key: 'g2', kind: 'none', bars: [activeBar] } },
  { kind: 'bar', bar: activeBar },
];
const expectedGroup2Y = 34 + 12 * 36;
ck('initialGanttScrollY: 顶部全是历史离线任务时，默认定位到今天附近活跃任务所在分组',
  initialGanttScrollY(buriedActiveLines, activeRange, 32, activeScrollX, 600, { groupH: 34, rowH: 36, viewportH: 360 }) === expectedGroup2Y);

ck('TaskGantt 顶部日期刻度不用 scrollEnabled={false} 的 ScrollView，且 gantt-head-strip 显式定高与 minWidth: 0',
  !gantt.includes('scrollEnabled={false}')
  && /testID="gantt-head-strip"/.test(gantt)
  && /minWidth:\s*0,\s*height:\s*HEAD_H/.test(gantt));
ck('TaskGantt 任务条直接挂载在定高画布下（用 Fragment 而非 0 高度 View 包裹，防 Android 裁切与丢点击）',
  /<Fragment key=\{`b-\$\{bar\.item\.id\}`\}>/.test(gantt)
  && !/<View key=\{`b-\$\{bar\.item\.id\}`\}>/.test(gantt));
ck('TaskGantt 横向滚动监听 onContentSizeChange 并通过 initialGanttScrollX 同步表头与正文',
  gantt.includes('onContentSizeChange') && gantt.includes('initialGanttScrollX('));
ck('TaskGantt 纵向滚动接入 initialGanttScrollY 默认定位今天附近活跃任务',
  gantt.includes('initialGanttScrollY(') && gantt.includes('didAutoScrollY'));
ck('TaskGantt 吸顶表头与钉住月份标 data-glass-opaque 保持实底（防 GlassContent 下滚透出底层任务条）',
  /testID="gantt-head"[\s\S]{0,80}?glassOpaque:\s*'true'/.test(gantt)
  && /testID="gantt-pinned-month"[\s\S]{0,80}?glassOpaque:\s*'true'/.test(gantt));
ck('TaskGantt PinnedMonth 传入当前 scale（周刻度与首个周一月份标签零重叠）',
  /<PinnedMonth subscribe=\{subscribeScroll\} range=\{range\} px=\{px\} scale=\{scale\} g=\{g\} \/>/.test(gantt)
  && gantt.includes('pinnedMonth(range, x, px, scale)'));
{
  const lum = (hex: string) => {
    const c = hex.replace('#', '').slice(0, 6);
    const ch = (i: number) => {
      const v = parseInt(c.slice(i, i + 2), 16) / 255;
      return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4);
    };
    return 0.2126 * ch(0) + 0.7152 * ch(2) + 0.0722 * ch(4);
  };
  const cr = (a: string, b: string) => {
    const la = lum(a), lb = lum(b);
    return (Math.max(la, lb) + 0.05) / (Math.min(la, lb) + 0.05);
  };
  const fails: string[] = [];
  for (const style of THEME_STYLE_IDS) {
    for (const mode of ['light', 'dark'] as const) {
      setThemeStyle(style);
      setThemeMode(mode);
      const bg = mode === 'dark' ? colors.rowActive : colors.card;
      const band = mode === 'dark' ? colors.card : colors.subtleFill;
      const pairs: Array<[string, string, string]> = [
        ['headText', colors.textMuted, bg],
        ['month/tick', colors.textSecondary, bg],
        ['todayPill', colors.onAccent, colors.accent],
        ['groupText', colors.text, band],
      ];
      for (const [label, fg, surface] of pairs) {
        const r = cr(fg, surface);
        if (r < 4.5) fails.push(`${style}/${mode}:${label}=${r.toFixed(2)}`);
      }
    }
  }
  setThemeStyle('neutral');
  setThemeMode('light');
  ck('甘特图顶部日期刻度在 5 套主题 × 浅深色(10组)下对比度全部 ≥ 4.5:1', fails.length === 0, fails.join('; '));
}

console.log(`\n${p}/${tt} passed`);
if (p !== tt) process.exit(1);
