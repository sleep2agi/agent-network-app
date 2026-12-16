// 任务页搜索的纯逻辑(不 import react-native —— task-search.test.ts 直接引)。
//
// Owner 2026-09-30(平板横屏截图):「这个任务是不是可以加一下搜索的功能啊?我有时候我想找那些任务,可能找不到」。
// 本机读到的行先搜一遍;Hub 支持 search 时再问服务端(?q=,一页一页读,「加载更多」接着翻),本机没读到的更老的卡并进来。
// 「包含已归档」默认开(Owner 2026-10-01「经常…搜不到那个历史任务」:做完的卡常被归档,默认不搜就找不到),
// 归档的卡在结果里标「已归档」;搜索选项里可以关掉。
//
//   · 搜:标题、描述、负责人 / 负责 Agent / 参与人的显示名、旧 Hub 的 assignee 文本、项目名、标签
//   · 大小写不敏感;全角字母数字按半角算(NFKC);中文按子串,不分词
//   · 空格隔开的几个词是「且」:每个词都要在上面某一个字段里出现(可以是不同字段)
//   · 和筛选叠加:先搜后筛、先筛后搜结果一样(两个都是逐行判断),各视图都用 visibleTasks 这一个入口
import { applyFilter, personName, type BoardFilter } from './task-board-model';
import type { Requirement, RequirementProject } from './requirements-model';
import { matchesTaskId } from './task-short-id';
import type { RequirementPerson } from './requirement-people';

export interface TaskSearch {
  /** 输入框里的原文(已经过去抖)。 */
  q: string;
  /** 「包含已归档」:只在有搜索词时生效。默认开。 */
  archived: boolean;
  /** 仅在用户点选「只看 #N」时生效。输入新词自动退回全文检索。 */
  seqOnly?: boolean;
}

export const EMPTY_SEARCH: TaskSearch = { q: '', archived: true };

/** 输入去抖(毫秒):打字停下这么久才重新筛。 */
export const SEARCH_DEBOUNCE_MS = 120;

export interface SearchContext {
  people: readonly RequirementPerson[];
  projects: readonly RequirementProject[] | null;
}

/** 单个字符的归一:NFKC(全角 → 半角)再转小写。 */
const fold = (s: string): string => s.normalize('NFKC').toLocaleLowerCase();

/** 搜索词:归一后按空白切开,去重、去空。 */
export function searchTerms(q: string): string[] {
  return [...new Set(fold(q).split(/\s+/).filter(Boolean))];
}

export const searching = (search: Pick<TaskSearch, 'q'>): boolean => searchTerms(search.q).length > 0;

/** 裸数字和 #N 默认同时搜索文字。单独的编号筛选对应 Hub 的 seq 参数。 */
export function searchSequence(q: string): number | null {
  const n = /^#?(\d{1,15})$/.exec(taskIdQuery(q));
  return n && Number(n[1]) > 0 ? Number(n[1]) : null;
}

/** 只比较一次插入、删除或替换。候选词均为短 ASCII 单词。 */
function oneEdit(a: string, b: string): boolean {
  if (Math.abs(a.length - b.length) > 1 || a === b) return false;
  let i = 0;
  while (i < a.length && a[i] === b[i]) i++;
  return a.slice(i + Number(a.length >= b.length)) === b.slice(i + Number(b.length >= a.length));
}

/** 结果确实为空才调用。只用当前列表可见的标题给出唯一候选，既不上传近似词，也不自动替换。 */
export function titleSuggestion(items: readonly Requirement[], q: string): string | null {
  const words = q.trim().split(/\s+/);
  if (words.length > 8 || q.length > 128) return null;
  const terms = words.map(fold);
  if (!terms.some(t => /^[a-z]{5,40}$/.test(t))) return null;
  let suggestion: string | null = null;
  for (const { name } of items) {
    const title = fold(name);
    const missing = terms.filter(t => !title.includes(t));
    if (missing.length !== 1 || !/^[a-z]{5,40}$/.test(missing[0])) continue;
    for (const word of name.normalize('NFKC').match(/[a-z]+/gi) ?? []) {
      if (!oneEdit(missing[0], fold(word))) continue;
      const next = words.map((s, i) => terms[i] === missing[0] ? word : s).join(' ');
      if (suggestion && fold(suggestion) !== fold(next)) return null;
      suggestion = next;
    }
  }
  return suggestion;
}

/** 描述是 markdown:图片 / 链接的地址不参与搜索(否则搜「api」会命中所有带截图的任务),链接文字保留。 */
export function descriptionText(md: string | undefined): string {
  if (!md) return '';
  return md
    .replace(/!\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/<[^>]+>/g, ' ');
}

/** 一张卡能被搜到的所有文字。字段之间用换行隔开 —— 一个词不会跨两个字段拼出来。 */
export function searchFields(item: Requirement, ctx: SearchContext): string[] {
  const refs = [item.owner, item.agentOwner, ...(item.participants ?? [])].filter((r): r is NonNullable<typeof r> => !!r);
  const project = item.projectId ? ctx.projects?.find(p => p.id === item.projectId)?.name : undefined;
  return [
    item.name,
    descriptionText(item.description),
    ...refs.map(r => personName(r, ctx.people)),
    item.assignee,
    project ?? '',
    ...(item.tags ?? []),
  ].filter(Boolean);
}

export type NumberMatch = 'seq' | 'description' | 'tag' | 'details';

/** 全文检索数字时，标题已高亮，其他命中标明来源。不在结果行泄露描述原文。 */
export function numberMatch(item: Requirement, q: string, hit?: Requirement): NumberMatch | undefined {
  const seq = searchSequence(q);
  if (!seq) return;
  if (item.seq === seq) return 'seq';
  const term = taskIdQuery(q);
  if (fold(item.name).includes(term)) return;
  if (item.tags?.some(t => fold(t).includes(term))) return 'tag';
  const md = item.description ?? (hit?.id === item.id ? hit.description : undefined);
  if (fold(descriptionText(md)).includes(term)) return 'description';
  return 'details';
}

export function matchesSearch(item: Requirement, terms: readonly string[], ctx: SearchContext): boolean {
  if (!terms.length) return true;
  const hay = fold(searchFields(item, ctx).join('\n'));
  return terms.every(t => hay.includes(t));
}

/**
 * 参与搜索的行:本机读到的 + (有搜索词且勾了「包含已归档」时)归档的那些。
 * 同一个 id 两边都有时用本机的(刚取消归档的卡)。
 */
export function searchPool(items: readonly Requirement[], archived: readonly Requirement[], search: TaskSearch): readonly Requirement[] {
  if (!search.archived || !searching(search) || !archived.length) return items;
  const have = new Set(items.map(i => i.id));
  return [...items, ...archived.filter(a => !have.has(a.id))];
}

/**
 * 只按搜索挑(还没筛):看板的列要在这上面再按筛选分组(boardColumns 自己会筛)。
 * serverHits = 服务端搜索(本机的表被截断时)找到的、本机没读到的更老的卡:服务端已经按同样的语义匹配过,直接并进来。
 */
export function searchedTasks(items: readonly Requirement[], archived: readonly Requirement[], search: TaskSearch, ctx: SearchContext, serverHits: readonly Requirement[] = []): readonly Requirement[] {
  const terms = searchTerms(search.q);
  if (!terms.length) return items;
  // 任务 ID(#563):整句当一个 ID 去对(「#12」「12」对短号,完整 id / 8 位以上前缀对主键),和文字匹配「或」——
  // 「#12 portal」不把 ID 和文字拆开「且」。全角「＃１２」先归一成半角。
  const idQuery = taskIdQuery(search.q);
  const only = search.seqOnly ? searchSequence(search.q) : null;
  const local = searchPool(items, archived, search).filter(item =>
    only ? item.seq === only : (!!idQuery && matchesTaskId(item, idQuery)) || matchesSearch(item, terms, ctx));
  if (!serverHits.length) return local;
  const have = new Set(local.map(i => i.id));
  const known = new Map(items.map(i => [i.id, i]));
  // 本机表里有、但本机判定不匹配的卡(比如刚改过名还没同步到服务端)不从服务端结果里带回来 ——
  // 除非本机那一行是精简行(board-sync.ts,没有描述正文,本机判定不了):那就信服务端,并进来的是本机那一行。
  const extra: Requirement[] = [];
  for (const h of serverHits) {
    // 旧 Hub 可能忽略 seq 或归档范围，客户端也按当前请求收窄。
    if (have.has(h.id) || (!search.archived && h.archived) || (only && h.seq !== only)) continue;
    const mine = known.get(h.id);
    if (!mine) extra.push(h);
    else if (mine.summary && mine.description === undefined) extra.push(mine);
  }
  return [...local, ...extra];
}

/** 喂给 matchesTaskId 的整句:去掉首尾空白,全角 ＃ / 数字 / 字母归一成半角(NFKC;ID 本身都是 ASCII)。 */
export const taskIdQuery = (q: string): string => q.trim().normalize('NFKC');

/**
 * 要不要问服务端:Hub 支持搜索且有搜索词。不再只在「本机的表被截断」时问 —— 归档的卡、精简行的描述正文本机都没有,
 * 本机的结果从来不是全部。
 */
export const needsServerSearch = (capabilities: readonly string[], search: Pick<TaskSearch, 'q'>): boolean =>
  capabilities.includes('search') && searching(search);

/**
 * 看板轮询和全文结果各有一份数据。远端归档/删除后，主列表移除了卡，旧的命中却会被当作
 * 「本机没加载的历史卡」合并回来。只在命中的成员关系改变时作废；Hub 会重放游标边界行。
 * 整读缺少归档和删除标记，只能对比前后两次确实在表内的卡，不能把截断之外的卡当作删除。
 */
export function searchMembershipChanged(
  hits: readonly Requirement[], pending: boolean,
  before: readonly Requirement[], after: readonly Requirement[],
  delta?: { rows: readonly Requirement[]; deleted: readonly string[] },
): boolean {
  if (delta) {
    if (!delta.rows.length && !delta.deleted.length) return false;
    const archived = new Map(hits.map(h => [h.id, !!h.archived]));
    return delta.deleted.some(id => pending || archived.has(id))
      || delta.rows.some(r => (pending && r.archived) || (archived.has(r.id) && archived.get(r.id) !== !!r.archived));
  }
  if (before === after) return false;
  const current = new Set(after.map(r => r.id));
  const previous = new Set(before.map(r => r.id));
  return (pending && before.some(r => !current.has(r.id)))
    || hits.some(r => r.archived ? current.has(r.id) : previous.has(r.id) && !current.has(r.id));
}

/** 搜到了、但被看板的筛选(负责人 / 状态 / 项目 / 只看顶层…)挡住的有几个:搜索条上说出来,点一下清掉筛选。 */
export const filterHiddenCount = (searched: readonly Requirement[], visible: readonly Requirement[]): number =>
  Math.max(0, searched.length - visible.length);

/** 各视图(列表 / 看板 / 甘特图 / 日历)共用的入口:搜索 + 筛选。 */
export function visibleTasks(items: readonly Requirement[], archived: readonly Requirement[], filter: BoardFilter, search: TaskSearch, ctx: SearchContext, serverHits: readonly Requirement[] = []): Requirement[] {
  return applyFilter(searchedTasks(items, archived, search, ctx, serverHits), filter);
}

/**
 * 标题里要高亮的区间 [起, 止)(原文的 UTF-16 下标),按位置排好、重叠 / 相邻的合并。
 * 逐个码点归一再比,归一改变长度(全角、连字)时下标仍然落在原文上。
 */
export function highlightRanges(text: string, terms: readonly string[]): [number, number][] {
  if (!text || !terms.length) return [];
  let folded = '';
  const start: number[] = []; // folded 的每个 UTF-16 单元 → 原文里那个码点的起点
  const end: number[] = [];   // … → 原文里那个码点的终点
  for (let i = 0; i < text.length;) {
    const cp = text.codePointAt(i)!;
    const len = cp > 0xffff ? 2 : 1;
    const f = fold(String.fromCodePoint(cp));
    for (let k = 0; k < f.length; k++) { start.push(i); end.push(i + len); }
    folded += f;
    i += len;
  }
  const raw: [number, number][] = [];
  for (const t of terms) {
    for (let at = folded.indexOf(t); at >= 0; at = folded.indexOf(t, at + 1)) raw.push([start[at], end[at + t.length - 1]]);
  }
  raw.sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  const out: [number, number][] = [];
  for (const r of raw) {
    const last = out[out.length - 1];
    if (last && r[0] <= last[1]) last[1] = Math.max(last[1], r[1]);
    else out.push([r[0], r[1]]);
  }
  return out;
}

/** 把标题切成「普通 / 命中」几段,依次画出来。 */
export function highlightSegments(text: string, terms: readonly string[]): { text: string; hit: boolean }[] {
  const ranges = highlightRanges(text, terms);
  if (!ranges.length) return [{ text, hit: false }];
  const out: { text: string; hit: boolean }[] = [];
  let at = 0;
  for (const [a, b] of ranges) {
    if (a > at) out.push({ text: text.slice(at, a), hit: false });
    out.push({ text: text.slice(a, b), hit: true });
    at = b;
  }
  if (at < text.length) out.push({ text: text.slice(at), hit: false });
  return out;
}

/** 焦点在哪:普通位置 / 输入框(input、textarea)/ 富文本编辑器(contentEditable,描述编辑器里 Ctrl+K 是插入链接)。 */
export type FocusKind = 'none' | 'input' | 'rich';

/**
 * 键盘:「/」(不在输入框里时)或「搜索」快捷键(设置 → 快捷键的 nav.search,默认 ⌘/Ctrl+K;
 * 富文本编辑器里不接 —— 描述编辑器里 Ctrl+K 是插入链接)聚焦任务搜索框。
 */
export function isSearchShortcut(e: { key?: string; ctrlKey?: boolean; metaKey?: boolean; altKey?: boolean }, focus: FocusKind, navSearchCombo: boolean): boolean {
  if (navSearchCombo) return focus !== 'rich';
  return e.key === '/' && !e.ctrlKey && !e.metaKey && !e.altKey && focus === 'none';
}

/** 键盘事件目标 → FocusKind(web DOM;原生上没有 document,不会走到这里)。 */
export function focusKindOf(target: { tagName?: string; isContentEditable?: boolean } | null | undefined): FocusKind {
  if (!target) return 'none';
  if (target.isContentEditable) return 'rich';
  const tag = (target.tagName || '').toUpperCase();
  return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' ? 'input' : 'none';
}
