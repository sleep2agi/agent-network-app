// #6242 — 空会话首次对话一键只读验证短任务定义与显示/首回判定（纯逻辑，零 react-native 依赖）。

export interface FirstChatStarterSpec {
  readonly badge: string;
  readonly title: string;
  readonly subtitle: string;
  readonly taskPreviewTitle: string;
  readonly taskPreviewBody: string;
  readonly ctaLabel: string;
  readonly footnote: string;
  /** 点击一键发送时实际发出的只读验证短任务（明确不改文件、任意空目录可执行）。 */
  readonly prompt: string;
}

export const READONLY_STARTER_PROMPT_ZH =
  '【只读验证】请不要修改、创建或删除任何文件。直接检查当前工作目录状态（是否为空目录）并确认你的运行时与基础环境信息，用 3 条简短要点回复我，让我确认连接已就绪。';

export const READONLY_STARTER_PROMPT_EN =
  '[Read-only check] Do not modify, create, or delete any files. Check the current working directory status (including whether it is empty) and confirm your runtime and basic environment info, then reply in 3 short bullet points so I can verify everything is ready.';

export function starterTaskForLanguage(lang: 'zh' | 'en', alias: string): FirstChatStarterSpec {
  const safeAlias = alias.trim() || 'Agent';
  if (lang === 'en') {
    return {
      badge: 'Read-only · No file edits · Works in empty folders',
      title: `Start your first chat with ${safeAlias}`,
      subtitle: 'Run a quick read-only check in any empty directory and get your first verified reply in ~10 seconds.',
      taskPreviewTitle: 'Quick read-only verification task',
      taskPreviewBody: 'Inspects current working directory status & runtime info without changing any files, and replies in 3 short bullets.',
      ctaLabel: 'Send read-only check',
      footnote: 'Or type any message below to start right away.',
      prompt: READONLY_STARTER_PROMPT_EN,
    };
  }
  return {
    badge: '只读验证 · 不改文件 · 空目录可用',
    title: `和 ${safeAlias} 开始首次对话`,
    subtitle: '无需准备代码仓库，在任意空目录都能一键验证，约 10 秒拿到首条有效回复。',
    taskPreviewTitle: '只读环境验证短任务',
    taskPreviewBody: '核查当前工作目录状态（含空目录）与运行时环境信息，明确不修改任何文件，并用 3 条简短要点回复。',
    ctaLabel: '一键发送只读验证任务',
    footnote: '也可以直接在下方输入框发送任何内容。',
    prompt: READONLY_STARTER_PROMPT_ZH,
  };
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
  if (replyText.length > 0 && (item.status === 'completed' || item.status === 'done' || !item.status)) {
    return true;
  }
  // 3) Agent 另发的消息行（from_name === agentAlias 且非空白）
  if (agentAlias && item.from_name === agentAlias && (item.content ?? '').trim().length > 0) {
    return true;
  }
  return false;
}
