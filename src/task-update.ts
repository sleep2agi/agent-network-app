import type { MyTask } from './chat-my-tasks';
import { nodeTaskProgress } from './node-task-progress';
import { parseHubTime, relativeTime } from './node-task-view';
import { queueDisplay } from './task-queue-receipt';

export interface TaskUpdate {
  now: string;
  next: string;
  review?: boolean;
}

/** A card's status is a receipt, never a guess based on an idle node or elapsed time. */
export function taskUpdate({ row, state }: MyTask, clock: Date, lang: 'zh' | 'en'): TaskUpdate {
  const say = (zh: string, en: string) => lang === 'zh' ? zh : en;
  const q = row.queue;
  const terminal = (now: string, review = false) => ({ now, next: '', review });
  if (state === 'failed') return terminal(say('打开原消息查看原因', 'Open the message for details'), true);
  if (state === 'stale') return {
    now: say('超过一天没有进度更新', 'No progress update for a day'),
    next: say('先核对原消息，避免重复提交', 'Check the message before sending again'), review: true,
  };
  if (state === 'held') {
    const retry = q && queueDisplay(q, clock.getTime()).replacement;
    const full = q?.reason === 'queue_full' || q?.reason === 'sender_limit';
    return {
      now: full ? say('队列已满，没有开始执行', 'Queue full. Work did not start.') : say('已退出排队，没有开始执行', 'Left the queue without starting'),
      next: retry ? say('到原消息确认是否重发', 'Review the original message to retry') : say('不会自动重发', 'No automatic retry'),
      review: true,
    };
  }
  if (state === 'queued' && q) {
    const display = queueDisplay(q, clock.getTime());
    if (display.verify) return {
      now: say('排队已到时，等节点确认是否开工', 'Wait expired. Checking whether work started.'),
      next: say('先不要重复发送', 'Avoid sending a duplicate'), review: true,
    };
    const ahead = q.waiting_ahead;
    const position = ahead != null && ahead > 0 ? say(` · 上次更新时前面还有 ${ahead} 项`, ` · ${ahead} ahead at last update`) : '';
    const wait = display.minutes ? say(`已等 ${display.minutes} 分钟`, `Waiting ${display.minutes} min`) : say('刚进入队列', 'Just queued');
    const next = display.waitingTransfer ? say('可在原消息中选择换节点', 'Open the message to change nodes')
      : display.time === 'next' ? say(`预计 ${display.clock} 更新进度`, `Next update expected at ${display.clock}`)
        : say('等节点更新排队情况', 'Waiting for a queue update');
    return { now: wait + position, next, review: !!display.waitingTransfer };
  }
  if (state === 'queued' || state === 'waiting') {
    if (row.runtimeSubmittedAt) return terminal(say('已交给模型，等待开工', 'Sent to the model. Waiting for it to start.'));
    if (row.deliveredAt) return terminal(say('对方已收到，尚未确认开工', 'Received by the node. Start unconfirmed.'));
    return terminal(say('还在等对方接收', 'Waiting for the node to receive it'));
  }
  if (state !== 'running') return terminal('');
  const age = clock.getTime() - parseHubTime(row.stageUpdatedAt || row.consumedAt);
  const stamp = !(age >= 0) ? '' : lang === 'zh' ? relativeTime(row.stageUpdatedAt || row.consumedAt, clock)
    : age < 60_000 ? 'just now' : age < 3600_000 ? `${Math.floor(age / 60_000)} min ago` : `${Math.floor(age / 3600_000)} h ago`;
  const current = lang === 'zh' ? nodeTaskProgress(row, clock) : {
    thinking: 'Thinking', responding: 'Writing a reply', tool: 'Using a tool', starting: 'Started. Waiting for an update.',
  }[row.stage || 'starting'];
  return { now: current, next: stamp ? say(`${stamp}更新`, `Updated ${stamp}`) : '' };
}
