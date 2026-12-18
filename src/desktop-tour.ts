// A device hint, never part of a Hub profile or a server-side preference.
export const TOUR_KEY = 'anet.desktop.guide.v1';

export function offerDesktopTour(fresh: boolean, store?: Pick<Storage, 'getItem' | 'setItem'>): boolean {
  try {
    const storage = store ?? window.localStorage;
    if (storage.getItem(TOUR_KEY)) return false;
    storage.setItem(TOUR_KEY, 'seen');
    return fresh;
  } catch {
    // With persistent storage disabled, keep manual replay available without nagging.
    return false;
  }
}

// Selectors identify controls only. Never read text, drafts, account IDs or model names.
const steps = {
  agents: ['desktop-rail-agents', '从 Agent 开始', 'Agent 是替你在电脑上执行任务的 AI 助手。这里可以查看你能使用的 Agent。', 'Start with Agents', 'Agents work on the computers they run on. This list shows the Agents you can reach with this account.'],
  find: ['agents-search', '找到要协作的 Agent', '输入名字缩小范围。清空搜索框，就能回到完整列表。', 'Find an Agent', 'Type part of a name to narrow down the list. Clear the search to see all Agents again.'],
  tabs: ['conversation-tabs', '跟进对话', '切到「进行中」跟进正在执行的任务，切到「未读」查看新回复。', 'Catch up on conversations', 'Use the filters to see work in progress or read new replies.'],
  add: ['agents-create-node', '添加自己的 Agent', '想添加助手时，点加号选择电脑和 AI 工具。已有可用的 Agent，可以直接开始对话。', 'Add your own Agent', 'Use the plus button to choose a computer and AI tool. You can also chat with an existing Agent.'],
  create: ['setup-add-agent', '创建第一个 Agent', '点「添加 Agent」，选择运行它的电脑，再选你常用的 AI 工具，例如 Codex。', 'Create your first Agent', 'Choose an online computer and an AI tool you’ve set up there, such as Codex.'],
  invite: ['setup-refresh-agents', '找管理员分配 Agent', '请管理员给当前账号分配一个 Agent。分配完成后点刷新，就可以打开对话。', 'Get access to an Agent', 'Ask an admin to assign an Agent to your account, then refresh the list to open a chat.'],
  example: ['setup-template-entry', '用模板拆解任务', '还没准备好 Agent？先选一个模板，填入目标，把想做的事整理成任务清单。', 'Plan a task', 'No Agent yet? Start with a template and turn your goal into a checklist.'],
  open: ['[data-testid^="agent-row-"][aria-selected]', '试着打个招呼', '打开一个在线 Agent 的对话，问它「你能帮我做什么？先不要修改文件。」', 'Start a conversation', 'Open a chat with an online Agent and ask “What can you help with? Please don’t change any files yet.”'],
  failure: ['local-daemon-initial-failure', '本机服务还没准备好', '本地工作区已经建好了。先看这里的失败原因，修复后可以继续安装，无需重新创建工作区。', 'Finish local setup', 'Your workspace is ready. Check what stopped the local service here. You can retry without recreating the workspace.'],
  repair: ['local-daemon-retry-inplace', '继续安装本机服务', '点「原地重试」只补齐未完成的步骤。按钮不可用时，先按下方提示检查本地 Hub。', 'Retry setup', 'Retry only runs the remaining steps. If unavailable, check the local Hub using the message below.'],
  computer: ['quick-create-host-row', '确认在哪台电脑上工作', '这里显示 Agent 所在的电脑。想让它处理本机的文件，就选这台电脑。', 'Check the computer', 'Your Agent runs on the selected computer. Choose this computer to work with local files.'],
  connect: ['quick-create-start-local-daemon', '先连接这台电脑', '启动本机服务，等这台电脑上线后再选择 AI 工具。', 'Connect this computer', 'Start the local service and wait for this computer to come online before selecting an AI tool.'],
  tool: ['quick-create-runtime-list', '选择 AI 工具', '选择这台电脑上可用的工具，例如 Codex。暂时不可用时，先查看对应的提示。', 'Choose an AI tool', 'Pick an available tool such as Codex. Check the note for any option that is not ready.'],
  name: ['quick-create-name-input', '给 Agent 起个名字', '用你一眼能认出来的名字，比如「文案助手」。以后就用这个名字找到它。', 'Name your Agent', 'Choose a name you will recognise in the list, like “Writing assistant”.'],
  confirm: ['quick-create-submit', '确认下一步', '工具准备好后就能创建 Agent。如需安装或登录，这个按钮会提示下一步。', 'Check the next step', 'Create your Agent once the tool is ready. This button will tell you if you need to install it or sign in first.'],
  host: ['[data-testid^="daemon-card-"][role="button"]', '选一台电脑运行 Agent', '选中一台在线且允许创建的电脑。任务会在你选的电脑上执行。', 'Pick a computer', 'Choose an available computer that lets you create an Agent. Your tasks will run on that computer.'],
  runtime: ['picker-runtime-filters', '按运行时找电脑', '想用 Codex 或 Claude Code？用这里的筛选项，查看哪些电脑装了对应的运行时。', 'Filter by runtime', 'Choose a runtime, such as Codex or Claude Code, to see which computers have it installed.'],
  refresh: ['picker-empty-refresh', '让电脑连上 Hub', '确认电脑上的守护进程已启动并连接到当前 Hub，然后点刷新。', 'Connect your computer', 'Make sure the daemon on your computer is running and connected to this Hub, then refresh.'],
  retry: ['picker-retry', '重新加载电脑列表', '检查当前设备和 Hub 的连接，再点重试。', 'Reload your computers', 'Check your connection to the Hub and try again.'],
  offline: ['picker-refresh', '检查电脑是否就绪', '查看列表中的连接与权限提示。电脑上线或权限调整后，点这里刷新。', 'Check availability', 'Check the connection and access details in the list. Refresh after a computer comes online or access changes.'],
  model: ['composer-model-entry', '选择合适的模型', '点这里查看当前 Agent 的模型选项。第一次试用，保留默认设置就可以。', 'Choose a model', 'Click the model name to see options for this Agent. You can keep the default for your first task.'],
  write: ['[data-testid="desktop-composer-card"] textarea', '说清楚想要的结果', '试试输入「读一下项目说明，列出三个启动步骤，先不要修改文件。」', 'Describe the result you want', 'Try “Read the project guide and give me three steps to get started. Don’t edit any files yet.”'],
  file: ['composer-desktop-plus', '附上需要的材料', '用加号选择文件或图片，再告诉 Agent 需要重点看哪里。', 'Add context', 'Use the plus button to attach a file or image. Tell the Agent what to look for.'],
  send: ['desktop-composer-send', '确认后再发送', '输入内容后点发送。你可以在这段对话中跟进进度、补充要求和查看结果。', 'Send when ready', 'Enter a message and click Send. Follow progress, add instructions and read the result in this chat.'],
  tasks: ['desktop-rail-tasks', '集中查看任务', '在任务列表里查看进度。打开一条任务，查看详情和后续更新。', 'Track tasks', 'Check progress in the task list. Open a task to see its details and updates.'],
  settings: ['desktop-rail-settings', '按自己的习惯设置', '在设置中调整外观、语言和快捷键。', 'Make it yours', 'Change appearance, language and keyboard shortcuts in Settings.'],
} as const;

export type TourStep = keyof typeof steps;
export function tourSelector(id: TourStep): string {
  const target = steps[id][0];
  return target.startsWith('[') ? target : `[data-testid="${target}"]`;
}
export function tourText(id: TourStep, en: boolean) {
  const [, title, body, enTitle, enBody] = steps[id];
  return en ? { title: enTitle, body: enBody } : { title, body };
}

export function tourPlan(page: string, visible: (id: TourStep) => boolean): TourStep[] {
  let choices: TourStep[];
  if (page === 'chat') {
    choices = ['model', 'write', 'file', 'send', 'tasks', 'agents', 'settings'];
  } else if (page === 'quickCreate') {
    choices = ['computer', 'connect', 'tool', 'name', 'confirm', 'agents', 'tasks'];
  } else if (page === 'picker' && visible('failure')) {
    choices = ['failure', 'repair', 'offline', 'agents'];
  } else if (page === 'picker') {
    choices = ['host', 'runtime', 'refresh', 'retry', 'offline', 'agents', 'tasks', 'settings'];
  } else if (page === 'agents' && (visible('create') || visible('invite'))) {
    choices = ['agents', 'create', 'invite', 'example', 'tasks', 'settings'];
  } else if (page === 'agents') {
    choices = ['agents', 'find', 'tabs', 'add', 'tasks', 'open', 'settings'];
  } else {
    choices = ['agents', 'tasks', 'settings'];
  }
  const available = choices.filter(visible);
  // Leave the user at the next concrete action, even in a list with every filter.
  if (page === 'agents' && available.includes('open')) {
    return [...available.filter(id => id !== 'open').slice(0, 4), 'open'];
  }
  return available.slice(0, 5);
}

export type TargetBox = { left: number; top: number; width: number; height: number };

// Prefer the lower right, but move above the composer or across from the target.
export function tourCorner(box: TargetBox, width: number, height: number, cardWidth: number, cardHeight: number) {
  const right = width - cardWidth - 24, bottom = height - cardHeight - 24;
  const overlap = box.left + box.width > right && box.top + box.height > bottom;
  return {
    top: overlap && box.top >= cardHeight + 24,
    left: overlap && box.top < cardHeight + 24 && box.left >= 320,
  };
}
