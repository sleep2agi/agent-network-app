// 纯逻辑单测(bun/node 可跑)。run: bun src/messages-view-state.test.ts
// Messages 三态空态选择器(App战线① PR2)。核心=三态不许合成一种(通信龙 补充要求2)。
import { messagesViewState, filterMessages, messagePreview } from './messages-view-state';

let p = 0, t = 0;
const ck = (n: string, c: boolean) => { t++; if (c) { p++; console.log('✅', n); } else console.log('❌', n); };

// ── 🔴 说谎陷阱:失败+无数据 绝不能渲染成「暂无消息」──────────────────────────────
ck('🔴 加载失败+无数据 → failed(不是 empty——连不上≠没有消息)', messagesViewState(true, 0, true) === 'failed');
ck('🔴 加载成功+无数据 → empty(这时才允许说「暂无消息」)', messagesViewState(true, 0, false) === 'empty');
ck('两者互斥:同输入不可能同时是 failed 和 empty', messagesViewState(true, 0, true) !== messagesViewState(true, 0, false));

// ── 首载优先:没结果前什么都不声称 ─────────────────────────────────────────────
ck('未加载完 → loading(即使曾失败)', messagesViewState(false, 0, true) === 'loading');
ck('未加载完 → loading(即使已有旧数据)', messagesViewState(false, 5, false) === 'loading');

// ── 有数据就展示;陈旧性归全局横幅(PR1),本页不造第二份失败 UI ─────────────────
ck('有数据+最近刷新失败 → list(不清空不遮挡·横幅声明陈旧)', messagesViewState(true, 7, true) === 'list');
ck('有数据+正常 → list', messagesViewState(true, 7, false) === 'list');

const assignment = { id: 'task', from_alias: 'Product', to_alias: 'Design', content: '请核对 **宽屏** 布局', type: 'task' };
const reminder = { id: 'auto', from_alias: 'scheduler', to_alias: 'Design', type: 'task', priority: 'high',
  content: '[scheduled by agent Design (n_example)]\n# 每日巡检\n请查看 [报告](https://example.invalid/report)' };
const receipt = { id: 'return', from_alias: 'Design', to_alias: 'scheduler', content: '[Design] **巡检结束**', type: 'reply' };
const post = { ...assignment, id: 'news', from_alias: 'scheduler', type: 'broadcast', content: '全组周报' };
const quote = { ...assignment, id: 'quote', content: reminder.content };
const rows = [assignment, reminder, receipt, post, quote];
const team = filterMessages(rows, 'team', '');
ck('双向定时消息独立计数，广播与引用的标头仍留在协作中', team.counts.team === 3 && team.counts.scheduled === 2 &&
  team.visible.map(m => m.id).join() === 'task,news,quote');
ck('定时任务与回执均可找回，保留优先级与原顺序', filterMessages(rows, 'scheduled', '').visible[0] === reminder &&
  filterMessages(rows, 'scheduled', '').visible[1] === receipt);
ck('搜索发送方和接收方，忽略首尾空格与大小写', filterMessages(rows, 'all', ' design ').visible.length === 5 &&
  filterMessages(rows, 'team', 'PRODuct').visible.length === 2);
ck('正文按原文搜索，跨筛选显示命中数', filterMessages(rows, 'team', '巡检').counts.scheduled === 2 &&
  filterMessages(rows, 'team', '巡检').visible.length === 1 && filterMessages(rows, 'all', '无匹配').counts.all === 0);
ck('预览折叠 Markdown、调度头和重复别名，原消息不变', messagePreview(assignment) === '请核对 宽屏 布局' &&
  messagePreview(reminder) === '每日巡检 请查看 报告' && messagePreview(receipt) === '巡检结束' &&
  reminder.content.startsWith('[scheduled') && messagePreview(quote).includes('scheduled by agent'));
ck('兼容只有 ID 的旧消息', messagePreview({ id: 'empty' }) === '' &&
  filterMessages([{ id: 'empty' }], 'all', 'none').visible.length === 0);

console.log(`\n${p}/${t} passed`);
if (p !== t) { if (typeof process !== 'undefined') process.exit(1); }
