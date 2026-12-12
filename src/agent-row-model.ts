// One agent row in the phone / Android two-pane list (WeChat-style conversation list).
// Pure: no React / react-native, so agent-row-model.test.ts imports it directly.
//
// 0.2.106 — Vincent on 0.2.104 (unfolded foldable): the list rows were ~70 dp cards with
// an 8 dp gap and a green 「在线」 word on every row. Rows are now flat, 68 dp, and every
// piece of text on them has to carry information:
//   - online / offline is the dot on the avatar — the 「在线」 word said the same thing again;
//   - a word label appears only for a state the dot cannot tell apart (工作中 / 异常 / 阻塞);
//   - the right column is the last message time + the unread badge.

import type { HubMessage, HubUserMessage, Session } from './api';
import { hubTimeMs } from './agent-unread-counts';
import { markdownToPlainText } from './markdown-plain-text';

/** Row height (dp): 12 + 44 avatar + 12. WeChat's list row is 64–72. */
export const AGENT_ROW_HEIGHT = 68;
export const AGENT_ROW_AVATAR = 44;
/** Online dot on the avatar's bottom-right corner (incl. its 2 dp ring). */
export const AGENT_ROW_DOT = 12;
export const AGENT_ROW_PAD_X = 16;
export const AGENT_ROW_GAP = 12;
/**
 * Vertical padding (dp, density-scaled). The row is max(minHeight, text + 2 × this): at 标准 /
 * 宽松 the 68 / 78 dp minHeight still decides; at 紧凑 / 更紧凑 the two text lines do, and the old
 * (height − avatar) / 2 padding (10.5 dp at 紧凑) made those rows 63 dp instead of 58.
 */
export const AGENT_ROW_PAD_Y = 8;
/** No row is ever shorter than this, whatever the density or font (touch target). */
export const AGENT_ROW_TOUCH_MIN = 44;

/** Every size of one list row + its group header, in dp (already density-resolved). */
export interface AgentRowGeometry {
  height: number; // row minHeight
  avatar: number;
  dot: number;
  padX: number;
  padY: number;
  gap: number; // avatar ↔ text
  bodyGap: number; // name line ↔ preview line
  lineMin: number;
  groupPadTop: number;
  groupPadBottom: number;
  /** The separator overlaps the row above instead of adding height, so the row pitch is exactly the row height. */
  separatorOverlap: boolean;
}

/**
 * 更紧凑 (the Android wide default) in the nav rail's scale family (0.2.116): a 28 dp avatar next to
 * the rail's 18 dp icon in a 39×23 pill, a 44 dp row = the touch minimum, tight padding. Two lines
 * of 14/18 + 12/16 text + 2 dp + 2 × 4 dp = 44 dp at OS font 1.0, so text and touch target agree.
 */
export const AGENT_ROW_DENSER: Omit<AgentRowGeometry, 'separatorOverlap'> = {
  height: AGENT_ROW_TOUCH_MIN, avatar: 28, dot: 9, padX: 12, padY: 4, gap: 10, bodyGap: 2, lineMin: 16, groupPadTop: 6, groupPadBottom: 2,
};

/**
 * 紧凑 / 标准 / 宽松: the design sizes × the density factor, rounded exactly like ui-scale's ds()
 * and scaledSpacing() — i.e. what those levels rendered before 更紧凑 got its own table.
 */
export function agentRowGeometry(dense: boolean, factor: number): AgentRowGeometry {
  if (dense) return { ...AGENT_ROW_DENSER, separatorOverlap: true };
  const f = Number.isFinite(factor) && factor > 0 ? factor : 1;
  const d = (n: number, floor = 0) => Math.max(floor, Math.round(n * f));
  return {
    height: d(AGENT_ROW_HEIGHT, AGENT_ROW_TOUCH_MIN),
    avatar: d(AGENT_ROW_AVATAR),
    dot: d(AGENT_ROW_DOT),
    padX: d(AGENT_ROW_PAD_X),
    padY: d(AGENT_ROW_PAD_Y),
    gap: d(AGENT_ROW_GAP),
    bodyGap: d(3),
    lineMin: d(20),
    groupPadTop: d(12, 1), // spacing.md
    groupPadBottom: d(4, 1), // spacing.xs
    separatorOverlap: false,
  };
}
/** Hairline separators start under the text, not under the avatar (WeChat). */
export const AGENT_ROW_SEPARATOR_INSET = AGENT_ROW_PAD_X + AGENT_ROW_AVATAR + AGENT_ROW_GAP;

/** Theme colour key for the avatar dot (theme.ts `colors[...]`). */
export type DotTone = 'running' | 'failed' | 'blocked' | 'rest';

export interface RowStatus {
  /** false ⇒ the dot is grey and the avatar is dimmed. */
  online: boolean;
  dot: DotTone;
  /** A word only when the dot alone does not tell the state apart. */
  label: string | null;
  labelTone: DotTone | null;
}

export function rowStatus(status?: string | null): RowStatus {
  switch (status) {
    case 'working':
    case 'running':
      return { online: true, dot: 'running', label: '工作中', labelTone: 'running' };
    case 'error':
    case 'failed':
      return { online: true, dot: 'failed', label: '异常', labelTone: 'failed' };
    case 'blocked':
      return { online: true, dot: 'blocked', label: '阻塞', labelTone: 'blocked' };
    case 'offline':
    case '':
    case undefined:
    case null:
      return { online: false, dot: 'rest', label: null, labelTone: null };
    default:
      // idle and any other live state: the green dot says "online"; no word.
      return { online: true, dot: 'running', label: null, labelTone: null };
  }
}

const pad2 = (n: number) => String(n).padStart(2, '0');
const WEEKDAYS = ['周日', '周一', '周二', '周三', '周四', '周五', '周六'];
const startOfDay = (d: Date) => new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();

/**
 * Short time for the right column, device-local, WeChat's scheme:
 * < 1 min → 刚刚 · today → HH:MM · yesterday → 昨天 · within the week → 周X ·
 * this year → M/D · older → YYYY/M/D. 0 / invalid → '' (the column stays empty).
 * A time slightly in the future (clock skew between hub and phone) reads as 刚刚.
 */
export function formatRowTime(ms: number, nowMs: number = Date.now()): string {
  if (!Number.isFinite(ms) || ms <= 0) return '';
  if (nowMs - ms < 60_000) return '刚刚';
  const d = new Date(ms);
  const now = new Date(nowMs);
  const days = Math.round((startOfDay(now) - startOfDay(d)) / 86_400_000);
  if (days <= 0) return `${pad2(d.getHours())}:${pad2(d.getMinutes())}`;
  if (days === 1) return '昨天';
  if (days < 7) return WEEKDAYS[d.getDay()];
  if (d.getFullYear() === now.getFullYear()) return `${d.getMonth() + 1}/${d.getDate()}`;
  return `${d.getFullYear()}/${d.getMonth() + 1}/${d.getDate()}`;
}

export interface LatestMessage { at: number; text: string }

const escapeRegExp = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/**
 * Strip a redundant leading `[alias]` / `【alias】` self-prefix from a row preview when it
 * duplicates the row's own agent name (`#5429`). Preserves other agents' tags and never
 * empties a message consisting solely of the prefix. Multiline-safe so it can run before
 * Markdown block parsing (e.g. `【alias】```text\n...` or `[alias] ### heading`).
 */
export function stripDuplicateAliasPrefix(preview: string, alias?: string | null): string {
  const name = typeof alias === 'string' ? alias.trim() : '';
  if (!preview || !name) return preview;
  const trimmed = preview.trimStart();
  const escaped = escapeRegExp(name);
  const re = new RegExp(`^(?:\\[${escaped}\\]|【${escaped}】)(?:\\s*[:：]\\s*|\\s*)([\\s\\S]*\\S[\\s\\S]*)$`);
  const m = re.exec(trimmed);
  return m ? m[1].trim() : preview;
}

/**
 * Strip residual Markdown tokens that can survive `markdownToPlainText` in a single-line
 * list preview (`#5429`): GFM strikethrough (`~~...~~`), inline/mid-line code fences
 * (```` ```text ```` / `~~~`), bold/code spans split across newlines, or orphaned leading
 * `**` / `` ` `` severed by the `PREVIEW_PARSE_CHARS` prefix slice.
 */
function stripResidualPreviewMarkdown(text: string): string {
  let s = text;
  s = s.replace(/~~([^~]+?)~~/g, '$1');
  s = s.replace(/(?:`{3,}|~{3,})[A-Za-z0-9_+.-]*/g, ' ');
  s = s.replace(/\*\*([^*]+?)\*\*/g, '$1');
  s = s.replace(/`([^`]+?)`/g, '$1');
  s = s.replace(/(^|[\s:：([（【])\*\*(?=\S)/g, '$1');
  s = s.replace(/(\S)\*\*(?=[\s.,;:!?，。；：！？)\]}）】]|$)/g, '$1');
  if ((s.match(/`/g)?.length ?? 0) % 2 === 1) {
    s = s.replace(/(^|[\s:：([（【])`(?=\S)/g, '$1');
  }
  return s.replace(/\s+/g, ' ').trim();
}

/** One preview line: Markdown rendered to the words the bubble shows, whitespace collapsed.
 *  0.2.618(#5429):以前只合并空白,列表预览里露出 `**加粗**`、```` ```text ```` 这些记号(安卓真机报告 BUG-08)。
 *  只解析开头一段(PREVIEW_PARSE_CHARS):列表每行都调,长消息整段解析不划算。 */
const PREVIEW_PARSE_CHARS = 600;
export const previewText = (raw: unknown, max = 80, selfAlias?: string | null): string => {
  if (typeof raw !== 'string') return '';
  const sliced = raw.slice(0, PREVIEW_PARSE_CHARS);
  const preStripped = selfAlias ? stripDuplicateAliasPrefix(sliced, selfAlias) : sliced;
  let plain = preStripped;
  try { plain = markdownToPlainText(preStripped); } catch { /* 解析失败就用原文 */ }
  const collapsed = stripResidualPreviewMarkdown(plain.replace(/\s+/g, ' ').trim());
  let one = selfAlias ? stripDuplicateAliasPrefix(collapsed, selfAlias) : collapsed;
  if (one !== collapsed) {
    one = one.replace(/^(?:#{1,6}\s+|>\s+)/, '').trim();
  }
  return one.length > max ? one.slice(0, max) : one;
};

export interface ChatLatestItem {
  content?: string | null;
  result?: string | null;
  reply?: string | null;
  created_at?: string | null;
  completed_at?: string | null;
  _proactive?: boolean;
  _failed?: boolean;
  _localId?: string;
}

/**
 * Derive the newest visible event (time + preview text) from a ChatScreen's loaded rows.
 * Matches what the chat pane renders (ChatScreen.tsx):
 *   - sent/foreign prompt: created_at + content (skipped for _proactive rows, which render on the reply side)
 *   - reply/proactive:     (completed_at ?? created_at) + (result ?? reply)
 * Failed or unconfirmed local echoes are ignored so unsent drafts never overwrite the sidebar.
 */
export function latestChatMessage(items: readonly ChatLatestItem[] | null | undefined): LatestMessage | null {
  if (!Array.isArray(items) || items.length === 0) return null;
  let best: LatestMessage | null = null;
  const consider = (atRaw: unknown, textRaw: unknown, preferTie: boolean) => {
    const ms = hubTimeMs(atRaw);
    if (!ms) return;
    const text = previewText(textRaw);
    if (!best || ms > best.at || (ms === best.at && ((preferTie && !!text) || (!!text && !best.text)))) {
      best = { at: ms, text };
    }
  };
  for (const item of items) {
    if (!item || item._failed || item._localId) continue;
    if (!item._proactive) consider(item.created_at, item.content, false);
    const reply = item.result || item.reply;
    if (reply) consider(item.completed_at ?? item.created_at, reply, true);
  }
  return best;
}

/** Scope key for ChatScreen → sidebar latest-activity sync: isolates same-alias nodes across networks. */
export function chatLatestKey(alias: string, networkId?: string | null): string {
  const net = typeof networkId === 'string' ? networkId.trim() : '';
  return `${net}\u0000${alias}`;
}

/**
 * Resolve the latest message for one `(networkId, alias)` agent row.
 * Merges network-scoped `chatLatest` observed by ChatScreen with `byAlias`
 * (user_inbox / replyRows). Entries recorded under a different networkId are
 * never read, so same-alias nodes across networks cannot leak into each other.
 */
export function latestForAgentRow(
  byAlias: Readonly<Record<string, LatestMessage>>,
  chatLatest: Readonly<Record<string, LatestMessage>> | undefined,
  alias: string,
  networkId?: string | null,
): LatestMessage | undefined {
  const base = byAlias[alias];
  const scoped = chatLatest?.[chatLatestKey(alias, networkId)];
  if (!scoped || !Number.isFinite(scoped.at) || scoped.at <= 0) return base;
  const text = previewText(scoped.text, 80, alias);
  if (!base || scoped.at > base.at || (scoped.at === base.at && !!text)) {
    return { at: scoped.at, text };
  }
  return base;
}

/**
 * Latest message each agent sent the signed-in user — same two sources, same filter as
 * agent-unread-counts.ts `latestMessageAtByAgent` (which the 新消息 group sorts by), plus
 * the text for the preview line. Network-scoped ChatScreen observations are merged per row
 * via `latestForAgentRow` so same-alias nodes in different networks stay isolated.
 */
export function latestMessageByAgent(snap: {
  serverBody: unknown;
  replyRows?: readonly unknown[];
  replyUsername?: string;
}): Record<string, LatestMessage> {
  const out: Record<string, LatestMessage> = {};
  const bump = (alias: unknown, at: unknown, text: unknown) => {
    if (typeof alias !== 'string' || !alias) return;
    const ms = hubTimeMs(at);
    if (!ms || ms <= (out[alias]?.at ?? 0)) return;
    out[alias] = { at: ms, text: previewText(text, 80, alias) };
  };
  const body = snap.serverBody as { messages?: HubUserMessage[] } | null;
  for (const m of Array.isArray(body?.messages) ? body!.messages! : []) bump(m?.from_session, m?.created_at, m?.content || m?.title);
  for (const r of (snap.replyRows ?? []) as readonly HubMessage[]) {
    if (snap.replyUsername && r?.to_alias === snap.replyUsername) bump(r.from_alias, r.created_at, r.content);
  }
  return out;
}

export interface AgentRowModel {
  alias: string;
  status: RowStatus;
  /** Second line: the last message, else what the agent reports it is doing, else ''. */
  preview: string;
  /** Right column, top. Always the time of the event the preview line shows. */
  time: string;
  /** Which event `preview` / `time` describe (null ⇒ no activity data; no time). */
  source: ActivitySource;
  /** 这行的第二行画的是 hub 的 session.task(agent 在做的事),不是一条消息 —— 渲染时要标出来,
   *  否则状态一变看起来就像「来了新消息但聊天面板没显示」(2026-11-20)。`source` 只在有时间时非空,
   *  这个字段与时间无关。 */
  showingTask: boolean;
  /** ms of that event (0 when unknown) — the value `sortByActivity` orders by. */
  activityAt: number;
  pinned: boolean;
}

export type ActivitySource = 'message' | 'task' | null;

/**
 * The row's activity: the preview text and the time of the SAME event.
 *   - if the session's current task has a known `taskAt` strictly newer than `latest.at`,
 *     use that task activity (time = `taskAt`, preview = '' — never leak `session.task`
 *     raw text, and never pair a stale old message with a newer task time);
 *   - else a last message with text → that message, at its time;
 *   - else the session's task activity (at `taskAt`, or 0 when no hub row matches);
 *   - else a last message with no text → no preview, the message time.
 */
export function rowActivity(
  session: Pick<Session, 'task'>,
  latest?: LatestMessage,
  taskAt = 0,
): { preview: string; source: ActivitySource; at: number } {
  // 2026-11-20（负责人定）：session.task 是节点**自己上报**的当前任务/进度，协同时甚至
  // 就是本机 TUI 里打的提示词 —— 别的用户不该看到正文。这里只保留「这条活动的来源与时间」，
  // 正文一律不回传（行上只画状态词，如「工作中」）。
  const task = previewText(session.task);
  if (task && taskAt > 0 && taskAt > (latest?.at ?? 0)) {
    return { preview: '', source: 'task', at: taskAt };
  }
  if (latest?.text) return { preview: latest.text, source: 'message', at: latest.at };
  if (task) return { preview: '', source: taskAt > 0 ? 'task' : null, at: taskAt > 0 ? taskAt : 0 };
  if (latest) return { preview: '', source: 'message', at: latest.at };
  return { preview: '', source: null, at: 0 };
}

/**
 * 🔴 The time is never `session.updated_at`: the hub bumps updated_at on every heartbeat (its
 * stale sweeper marks a session offline when it stops moving), so it would print "刚刚" on every
 * online row. It is the time of whatever the preview line shows (rowActivity).
 */
export function agentRowModel(
  session: Pick<Session, 'alias' | 'status' | 'task'>,
  opts: { latest?: LatestMessage; taskAt?: number; pinned?: boolean; nowMs?: number } = {},
): AgentRowModel {
  const act = rowActivity(session, opts.latest, opts.taskAt);
  return {
    alias: session.alias,
    status: rowStatus(session.status),
    preview: stripDuplicateAliasPrefix(act.preview, session.alias),
    time: act.at ? formatRowTime(act.at, opts.nowMs) : '',
    source: act.source,
    showingTask: act.source === 'task' || (!opts.latest?.text && !!previewText(session.task)),
    activityAt: act.at,
    pinned: !!opts.pinned,
  };
}
