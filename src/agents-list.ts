// 节点列表的纯逻辑层(分组 / 过滤 / 排序)—— 无 RN 依赖,bun/node 可直跑。
// 从 App.tsx 的 AgentsScreen 抽出,配 agents-list.test.ts。
//
// 抽出的动机:这段逻辑决定 199 个节点在手机上以什么顺序、分到哪个组、
// 搜什么词能命中 —— 全是可以用纯数据钉住的行为,却混在一个 RN 组件的
// useMemo 里没法测。抽出来之后,排序改动才有可执行的断言。

import type { Session } from './api';

/** 组名 = 别名的团队前缀。逐字保留自 App.tsx 的原实现(#1094 分组)。 */
export function teamOf(alias: string): string {
  const a = (alias || '').trim();
  if (!a) return '其他';
  // explicit separator wins (e.g. "team/role" → "team")
  const seg = a.split(/[\s/_\-:|·]+/)[0];
  if (seg && seg !== a) return seg;
  // coarse team = leading 2 chars: the fleet's <team><role> aliases share a
  // 2-char team prefix (通信龙 / 通信N站马 / 通信测试牛 → 通信; 工程马 → 工程;
  // N站牛 → N站). Keeps groups few + findable rather than one-per-agent.
  return a.length <= 2 ? a : a.slice(0, 2);
}

export const isOffline = (s: Session) => s.status === 'offline';
export const isWorking = (s: Pick<Session, 'status'>) => s.status === 'working' || s.status === 'running';

export type AgentSection = {
  title: string;
  data: Session[];
  online: number;
  total: number;
};

/** 匹配器:默认按子串匹配;调用方可注入拼音匹配器替换它。 */
export type Matcher = (text: string, filter: string) => boolean;
/** 取出 `key=值` 写法的值(2026-11-05):诊断行里贴出去的是 `model=` / `runtime=` / `status=` /
 *  `node_id=`,拿回搜索框里照着打却搜不到自己那一行。带前缀时按「用户已经明确指定字段」处理:
 *  值可以短(不做 3 字下限),但空值仍然不匹配。 */
function prefixedValue(query: string, key: string): string | null {
  const m = new RegExp(`^${key}=(.+)$`, 'i').exec(query.trim());
  return m ? m[1].trim() : null;
}

/**
 * 搜索命中 runtime 的判定（2026-11-03）：运维常问「哪些是 codex、哪些是 opencode」。
 * 与模型一致，1–2 个字符不参与（"op" 会把所有 opencode 都带出来，噪声太大）。
 */
export function matchesRuntime(
  session: { runtime?: string | null },
  query: string,
  match: Matcher,
): boolean {
  const tagged = prefixedValue(query, 'runtime');
  const q = tagged ?? query.trim();
  if (!tagged && q.length < 3) return false;
  if (!q) return false;
  const rt = (session.runtime ?? '').trim();
  if (!rt) return false;
  return match(rt, q);
}

/**
 * 搜索命中「状态」的判定（2026-11-03）：运维最常找的是「哪些节点掉线了」。
 * 只认明确的状态词（中英文都收），不做模糊匹配 —— 否则搜 "on" 会把所有在线节点都拉出来。
 */
const STATUS_TOKENS: Record<string, string[]> = {
  offline: ['offline', '离线', '掉线', '不在线'],
  working: ['working', '工作', '在跑', '运行中'],
  idle: ['idle', '空闲', '闲置'],
  error: ['error', '错误', '失败', '异常'],
  waiting: ['waiting', '等待', '待答'],
  blocked: ['blocked', '受阻'],
};

export function matchesStatus(session: { status?: string | null }, query: string): boolean {
  const q = (prefixedValue(query ?? '', 'status') ?? query ?? '').trim().toLowerCase();
  if (!q) return false;
  const status = (session.status ?? '').trim().toLowerCase();
  if (!status) return false;
  const words = STATUS_TOKENS[status];
  if (!words) return false;
  return words.some((w) => w.toLowerCase() === q);
}

/**
 * 搜索命中「agent 版本」的判定（2026-11-04）：发版后常要问「还有谁在旧版本上」。
 * 诊断行里报的是 `agent=<version>`，搜索认同一个写法：`agent=2.4.` 命中所有 2.4.x。
 * 必须带前缀，且比较用前缀匹配（版本号太长，用户一般只记得前几位）。
 */
export function matchesAgentVersion(
  session: { version?: string | null },
  query: string,
): boolean {
  const q = (query ?? '').trim();
  const m = /^agent=(.+)$/i.exec(q);
  if (!m) return false;
  const want = m[1].trim().toLowerCase();
  if (!want) return false;
  const ver = (session.version ?? '').trim().toLowerCase();
  return ver.length > 0 && ver.includes(want);
}

/**
 * 搜索命中「网络」的判定（2026-11-04）：多网络用户手里同一批节点分属不同网络，
 * 诊断行里已经带 `net=`，那就让搜索也认同一个写法——`net=12` 只留那个网络的节点。
 * 必须带前缀：纯数字会误命中名称/模型里的数字。
 */
export function matchesNetwork(
  session: { network_id?: string | null },
  query: string,
): boolean {
  const q = (query ?? '').trim();
  const m = /^net=(.+)$/i.exec(q);
  if (!m) return false;
  const want = m[1].trim();
  if (!want) return false;
  const net = session.network_id == null ? '' : String(session.network_id);
  return net === want;
}

/**
 * 搜索命中「有没有上报模型清单」的判定（2026-11-03）：诊断行里会出现
 * `catalog=reported(N)` / `catalog=missing`，运维想反过来找出「谁没上报」，
 * 只能靠人肉逐条看。这里让 missing / 未上报 / 缺清单 这类词直接筛出它们。
 */
const CATALOG_MISSING_WORDS = ['missing', '未上报', '没上报', '缺清单', '没有清单'];
const CATALOG_REPORTED_WORDS = ['reported', '已上报', '有清单'];

export function matchesCatalog(
  session: {
    opencode_catalog?: readonly string[] | null;
    opencode_catalog_state?: 'reported' | 'reported_empty' | 'not_reported' | 'unreported' | 'unsupported_runtime' | string | null;
  },
  query: string,
): boolean {
  const q = (query ?? '').trim().toLowerCase();
  if (!q) return false;
  const state = typeof session.opencode_catalog_state === 'string'
    ? session.opencode_catalog_state.trim().toLowerCase()
    : '';
  // #5367 — 新 Hub `/api/nodes?light=1` 省略 opencode_catalog 数组、保留 opencode_catalog_state；
  // 老 Hub（如 0.9.3）无该标量字段时无缝回退读原数组。
  let reported: boolean;
  if (state === 'reported') {
    reported = true;
  } else if (state === 'reported_empty' || state === 'not_reported' || state === 'unreported' || state === 'unsupported_runtime') {
    reported = false;
  } else {
    reported = Array.isArray(session.opencode_catalog) && session.opencode_catalog.length > 0;
  }
  if (CATALOG_MISSING_WORDS.includes(q)) return !reported;
  if (CATALOG_REPORTED_WORDS.includes(q)) return reported;
  return false;
}

/**
 * 搜索命中「当前模型」的判定（2026-11-02）：多节点运维时，常见需求是「谁在跑 deepseek」。
 * 只对有意义的查询生效 —— 1-2 个字符会命中一大片模型名，反而把别名搜索搞乱。
 */
export function matchesModel(
  session: { model?: string | null },
  query: string,
  match: Matcher,
): boolean {
  const tagged = prefixedValue(query, 'model');
  const q = tagged ?? query.trim();
  if (!tagged && q.length < 3) return false;
  if (!q) return false;
  const model = (session.model ?? '').trim();
  if (!model) return false;
  return match(model, q);
}

/** 搜索命中 node_id 的判定:缺字段/空串一律不匹配,避免把「搜空」变成「全中」。 */
export function matchesNodeId(
  session: { node_id?: string | null },
  query: string,
  match: Matcher,
): boolean {
  const id = (session.node_id ?? '').trim();
  // `node_id=n_xxx`(复制诊断行的原样写法)也要能搜:带前缀时把前缀去掉再比。
  const q = prefixedValue(query, 'node_id') ?? query.trim();
  if (!id || !q) return false;
  return match(id, q);
}

export const substringMatch: Matcher = (text, filter) =>
  text.toLowerCase().includes(filter.toLowerCase());

/**
 * 组内排序键。
 *
 * 🔴 与 web `/nodes` 的关系:web 的比较器是
 *   `pin > online(SSE + 60s 迟滞) > lastActivityAt`
 * 三级的数据源在 web **全是浏览器本地状态**:
 *   - pin           = localStorage('anet_chat_pin_v1')
 *   - online        = SSE 实时态 + lastOnlineRef 的 60 秒迟滞 (R29)
 *   - lastActivityAt= useChatUnread(),**这台设备**最后看到消息的时间
 * App 一个都没有对应物,所以这里是**语义等价的移植,不是同一份数据**:
 *   - pinned        : 桌面端 localStorage('anet_chat_pin_v1')
 *   - online        : 用 status 判定,可由调用方注入 60s 迟滞(recentlyOnline)
 *   - recency       : 用**服务端** session.updated_at,语义 ≠ web 的本地活动时间
 * 不要在别处把这段写成"和 web 一致"——那会让人拿 web 的行为去推断 App 的。
 */
export type SortContext = {
  /** 桌面端注入持久化的置顶集合；移动端省略。 */
  pinned?: (alias: string) => boolean;
  /** R29 语义的迟滞:60s 内出现过在线即视为在线。默认只看当前 status。 */
  recentlyOnline?: (alias: string) => boolean;
  /**
   * 组内按行上显示的那个活动时间排序(agent-row-model.ts rowActivity:最后一条消息 /
   * 当前任务的派发时间),而不是 session.updated_at(心跳每次都会顶它)。
   * 只有 sortByActivity 为 true 且给了 activityAt 时才生效;组间顺序不受影响。
   */
  sortByActivity?: boolean;
  /** 行的活动时间(ms);0 = 没有活动数据,排在有活动的行之后。 */
  activityAt?: (alias: string) => number;
};

/**
 * 按活动时间排序 —— 已打开(owner 2026-09-26「就先根据那个时间进行活跃吧,然后也把这个时间显示出来」)。
 * 关掉只需改这一行:AgentsScreen 把它传给 SortContext.sortByActivity。
 */
export const SORT_BY_ACTIVITY = true;

const ts = (s: Session): number => {
  const t = Date.parse(s.updated_at ?? '');
  return Number.isFinite(t) ? t : 0;
};

/**
 * 组内比较器。
 *   sortByActivity 关:pinned > online > updated_at > 别名字母序(原规则)。
 *   sortByActivity 开:pinned > 有时间的行在前 > 活动时间新的在前 > online > 别名字母序。
 *     没有时间的行排在有时间的行之后,保持原规则去掉 updated_at 那一级(online > 别名)——
 *     updated_at 每次心跳都会动,留着它心跳就会让这些行来回跳。
 */
export function compareInTeam(a: Session, b: Session, ctx: SortContext = {}): number {
  const pin = (s: Session) => (ctx.pinned?.(s.alias) ? 1 : 0);
  const on = (s: Session) =>
    ctx.recentlyOnline ? (ctx.recentlyOnline(s.alias) ? 1 : 0) : (isOffline(s) ? 0 : 1);
  if (ctx.sortByActivity && ctx.activityAt) {
    // 没有时间 = 0,降序里天然排在所有有时间的行之后。
    const at = (s: Session) => { const v = ctx.activityAt!(s.alias); return Number.isFinite(v) && v > 0 ? v : 0; };
    return (
      pin(b) - pin(a) ||
      at(b) - at(a) ||
      on(b) - on(a) ||
      a.alias.localeCompare(b.alias)
    );
  }
  return (
    pin(b) - pin(a) ||
    on(b) - on(a) ||
    ts(b) - ts(a) ||
    a.alias.localeCompare(b.alias)
  );
}

export const NEW_MESSAGES_TITLE = '新消息';
export const PINNED_TITLE = '置顶';

/**
 * 「新消息」组的输入(Vincent 2026-09-25「有消息的那些节点,你要置顶」)。
 *
 * 🔴 count 必须来自 agent-unread-counts.ts 的 agentUnreadCounts —— 托盘角标用的同一个函数。
 *    这里只收一个查询函数,不自己算未读,免得列表和托盘数出两组会话。
 */
export type UnreadContext = {
  /** 该会话的未读数;> 0 即进「新消息」组。 */
  count: (alias: string) => number;
  /** 该会话最近一条消息的时间(ms);读不到(0/缺省)时退回 session.updated_at。 */
  lastMessageAt?: (alias: string) => number;
};

/** 「新消息」组内:最近一条消息新的在前 → 别名字母序(稳定,不随轮询抖动)。 */
export function compareNewMessages(a: Session, b: Session, u: UnreadContext): number {
  const at = (s: Session) => u.lastMessageAt?.(s.alias) || ts(s);
  return at(b) - at(a) || a.alias.localeCompare(b.alias);
}

/**
 * 用户正在列表上移动指针/滚动时,「新消息」组的输入先按住上一份,停手后再换成最新的 ——
 * 否则行会在光标底下跳走(点到的不是想点的那个)。没被按住或还没有上一份时直接用最新的。
 */
export function holdWhileActive<T>(prev: T | null, live: T, active: boolean): T {
  return active && prev !== null ? prev : live;
}

/**
 * 分组 + 过滤 + 排序。组间顺序保持原有规则(有人在线的团队优先 → 在线人数
 * 多者优先 → 组名字母序),只有**组内**顺序改用 compareInTeam。
 */
export function buildSections(
  sessions: Session[],
  query: string,
  opts: { match?: Matcher; sort?: SortContext; unread?: UnreadContext
    showModelInfo?: boolean
    /** 分组标题(部门):给了就按 Hub 的真实归属分,拿不到返回 undefined 则该行退回 alias 前缀。
     *  admin 2026-10-26「军团里面能分组吗…明显的划分区」—— 部门是有数据的,不用猜前缀。 */
    teamOf?: (alias: string) => string | undefined
    /** 分区的固定顺序(0.477):给了就按它的返回值排,不再按「在线人数」排。
     *  按在线态分区时必须给 —— 否则「离线」与「未上报」在线人数都是 0,会退化成按标题拼音排,
     *  离线节点可能浮到上面。不给 = 保持原有「有在线成员的组在上」的行为。 */
    teamOrder?: (title: string) => number } = {},
): AgentSection[] {
  const q = query.trim();
  const match = opts.match ?? substringMatch;
  // 搜索除了别名,也认 node_id(2026-11-02):「复制节点诊断」给出的就是 `node_id=n_xxx`,
  // 拿到那串只能靠别名回忆是谁。命中 node_id 也算匹配,空/缺字段不参与。
  const filtered = q
    ? sessions.filter(s => match(s.alias, q) || matchesNodeId(s, q, match) || (opts.showModelInfo !== false && matchesModel(s, q, match)) || matchesRuntime(s, q, match) || matchesStatus(s, q) || matchesCatalog(s as { opencode_catalog?: readonly string[] | null; opencode_catalog_state?: string | null }, q) || matchesNetwork(s, q) || matchesAgentVersion(s, q))
    : sessions.slice();
  // 「新消息」组:有未读的会话整体上浮到最顶(在「置顶」之上),**搬走**而不是复制;
  // 读完(未读→0)下一次计算时自然回到原来的组。搜索时不浮动,保持搜索结果原有的顺序。
  const floating = !q && opts.unread ? filtered.filter(s => opts.unread!.count(s.alias) > 0) : [];
  if (floating.length) floating.sort((a, b) => compareNewMessages(a, b, opts.unread!));
  const floatSet = new Set(floating.map(s => s.alias));
  const rest = floatSet.size ? filtered.filter(s => !floatSet.has(s.alias)) : filtered;
  const pinned = opts.sort?.pinned
    ? rest.filter(s => opts.sort!.pinned!(s.alias)).sort((a, b) => compareInTeam(a, b, opts.sort))
    : [];
  const unpinned = pinned.length ? rest.filter(s => !opts.sort!.pinned!(s.alias)) : rest;

  const groups = new Map<string, Session[]>();
  for (const s of unpinned) {
    const key = opts.teamOf?.(s.alias) ?? teamOf(s.alias);
    const bucket = groups.get(key);
    if (bucket) bucket.push(s);
    else groups.set(key, [s]);
  }

  const grouped = [...groups.entries()]
    .map(([title, items]) => {
      items.sort((a, b) => compareInTeam(a, b, opts.sort));
      const online = items.filter(s => !isOffline(s)).length;
      return { title, data: items, online, total: items.length };
    })
    .sort(
      (a, b) =>
        // 「未归属」永远排最后:它不是部门,是待整理的那一堆(admin 2026-10-26 按部门分区之后)。
        (a.title === '未归属' ? 1 : 0) - (b.title === '未归属' ? 1 : 0) ||
        (opts.teamOrder ? opts.teamOrder(a.title) - opts.teamOrder(b.title) : 0) ||
        (b.online > 0 ? 1 : 0) - (a.online > 0 ? 1 : 0) ||
        b.online - a.online ||
        a.title.localeCompare(b.title),
    );
  const head: AgentSection[] = [];
  if (floating.length) head.push(sectionOf(NEW_MESSAGES_TITLE, floating));
  if (pinned.length) head.push(sectionOf(PINNED_TITLE, pinned));
  return head.length ? [...head, ...grouped] : grouped;
}

const sectionOf = (title: string, data: Session[]): AgentSection =>
  ({ title, data, online: data.filter(s => !isOffline(s)).length, total: data.length });

export const countShown = (sections: AgentSection[]): number =>
  sections.reduce((n, g) => n + g.data.length, 0);

// ── collapsible group headers (0.2.106) ──
//
// A header tap folds its group; the folded titles are persisted per device
// (agent-list-prefs.ts). Two groups never fold:
//   - 新消息: folding it would hide exactly the rows that want attention;
//   - any group while searching: a search shows every match, folded or not.

export type ShownSection = AgentSection & { collapsed: boolean; collapsible: boolean };

export const isCollapsible = (title: string): boolean => title !== NEW_MESSAGES_TITLE;

export function applyCollapsed(
  sections: AgentSection[],
  collapsed: readonly string[],
  query: string,
): ShownSection[] {
  const searching = query.trim() !== '';
  const folded = new Set(collapsed);
  return sections.map(s => {
    const collapsible = !searching && isCollapsible(s.title);
    const isFolded = collapsible && folded.has(s.title);
    return { ...s, data: isFolded ? [] : s.data, collapsed: isFolded, collapsible };
  });
}

/** Toggle one title in the folded set (returns a new array; order is not meaningful). */
export function toggleCollapsed(collapsed: readonly string[], title: string): string[] {
  return collapsed.includes(title) ? collapsed.filter(t => t !== title) : [...collapsed, title];
}

/** Persisted value → folded titles. Anything malformed reads as "nothing folded". */
export function parseCollapsed(raw: unknown): string[] {
  let v = raw;
  if (typeof v === 'string') {
    try { v = JSON.parse(v); } catch { return []; }
  }
  return Array.isArray(v) ? [...new Set(v.filter((t): t is string => typeof t === 'string' && t !== ''))] : [];
}
