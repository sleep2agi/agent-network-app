// #6242 / #6408 — empty chat actions. Only the explicit read-only check sends a task.
import { statusGroupOf } from './agent-list-grouping';

export const READONLY_STARTER_PROMPT_ZH =
  '【只读验证】请不要修改、创建或删除任何文件。直接检查当前工作目录状态（是否为空目录）并确认你的运行时与基础环境信息，用 3 条简短要点回复我，让我确认连接已就绪。';

export const READONLY_STARTER_PROMPT_EN =
  '[Read-only check] Do not modify, create, or delete any files. Check the current working directory status (including whether it is empty) and confirm your runtime and basic environment info, then reply in 3 short bullet points so I can verify everything is ready.';

export function starterTaskForLanguage(lang: 'zh' | 'en', alias: string) {
  const name = alias.trim() || 'Agent';
  return lang === 'en' ? {
    title: `Chat with ${name}`,
    subtitle: 'Pick an example to edit, then send it when ready.',
    viewer: 'You have read-only access. Ask an admin for permission to send messages.',
    editing: 'Describe what you need and the format you want. Send it when ready.',
    offline: 'This Agent is unavailable. Check that its computer is on and connected to the Hub, or draft a message for later.',
    busy: 'This Agent is busy. You can draft a message while you wait.',
    examples: [
      { id: 'plan', label: 'Plan a project', text: 'Help me plan a product launch. List three steps and the result of each step.' },
      { id: 'write', label: 'Draft a post', text: 'Draft a post about using ANet to control a computer from a phone. Do not publish.' },
    ],
    ctaLabel: 'Send read-only check',
    preview: 'Ask about the working folder and runtime without changing files.',
    prompt: READONLY_STARTER_PROMPT_EN,
  } : {
    title: `和 ${name} 聊聊`,
    subtitle: '点一个示例填入输入框，改好后再发送。',
    viewer: '你的账号只能查看对话。想发消息，请联系管理员开通权限。',
    editing: '说清想做什么、希望得到什么结果，确认后再发送。',
    offline: '节点暂不可用。请检查电脑是否开机、节点是否连上 Hub。你可以先写好草稿。',
    busy: '节点正在忙，可以先写好草稿，等它忙完再发。',
    examples: [
      { id: 'plan', label: '拆解任务', text: '我要准备一场产品发布会。请拆成 3 个步骤，列出每一步要交付什么。' },
      { id: 'write', label: '写公众号', text: '写一段公众号开场白，介绍如何用手机指挥电脑上的 AI。只写草稿，不发布。' },
    ],
    ctaLabel: '发送只读检查',
    preview: '让它报告工作目录和运行环境，要求不改文件。',
    prompt: READONLY_STARTER_PROMPT_ZH,
  };
}

export type StarterAccess = 'pending' | 'viewer' | 'ready';

export function starterActions(status: string, composing: boolean, access: StarterAccess = 'ready') {
  if (access === 'viewer') return { hint: 'viewer', examples: false, check: false } as const;
  const group = statusGroupOf(status);
  const offline = group === '离线' || group === '异常';
  return {
    hint: offline ? 'offline' : group === '正在工作' ? 'busy' : composing ? 'editing' : 'subtitle',
    examples: !composing,
    check: access === 'ready' && !composing && group === '在线',
  } as const;
}

/**
 * 仅在会话已加载且确实为空会话时展示新手引导；
 * - 未加载（骨架屏）不展示；
 * - 已有任意消息（含乐观回显）立刻隐藏，绝不重复打扰；
 * - `onlyMe` 仅影响已有消息被筛空时的 `ChatOnlyMeEmptyState`，当 `messageCount === 0` 时仍允许展示首次对话引导。
 */
export function shouldShowFirstChatStarter(input: {
  loaded: boolean;
  messageCount: number;
  onlyMe?: boolean;
}): boolean {
  return input.loaded === true && input.messageCount === 0;
}

export interface ReplyCandidateLike {
  task_id?: string;
  status?: string;
  from_name?: string;
  to_name?: string;
  content?: string;
  result?: string | null;
  reply?: string | null;
  _proactive?: boolean;
  _failed?: boolean;
  _pending?: boolean;
  recalled_at?: string | null;
}

/**
 * 判断消息列表中是否已出现来自目标 Agent 的有效回复（仅返回 boolean，绝不读取留存正文内容）。
 */
export function isValidFirstReplyMessage(item: ReplyCandidateLike | null | undefined, agentAlias: string): boolean {
  if (!item || item._failed || item.recalled_at) return false;
  if (item.status === 'recalled' || item.status === 'cancelled' || item.status === 'failed') return false;
  // 1) 主动消息（from_name === agentAlias 且带正文/结果）
  if (item._proactive) {
    const text = (item.result ?? item.reply ?? item.content ?? '').trim();
    return text.length > 0;
  }
  // 2) 普通任务回执：挂在任务上的非空 result / reply
  const replyText = (item.result ?? item.reply ?? '').trim();
  if (replyText.length > 0 && (item.status === 'replied' || item.status === 'completed' || item.status === 'done' || !item.status)) {
    return true;
  }
  // 3) Agent 另发的消息行（from_name === agentAlias 且非空白）
  if (agentAlias && item.from_name === agentAlias && (item.content ?? '').trim().length > 0) {
    return true;
  }
  return false;
}
