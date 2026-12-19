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
export type EntryPage = 'welcome' | 'login' | 'register';
export function isEntryPage(page: string): page is EntryPage {
  return page === 'welcome' || page === 'login' || page === 'register';
}

const steps = {
  local: ['entry-local', '第一次用，先在本机试试', '无需注册。首次准备环境可能需要 1–3 分钟。进入后选一个 AI 工具，创建你的第一个 Agent。', 'Try it on this computer', 'No account needed. First setup can take 1–3 minutes. Then pick an AI tool to create your first Agent.'],
  team: ['entry-remote', '已经有团队或自己的服务器？', '用已有 Hub 登录。准备好 Hub 地址和这个工作区的账号，就能看到分配给你的 Agent。', 'Already have a Hub?', 'Use your team’s Hub or a server you set up. Sign in with the Hub address and account to see your assigned Agents.'],
  address: ['entry-address', '先填工作区的地址', '向管理员要 Hub 地址。公网推荐 HTTPS，局域网可填电脑的 IP 和端口。这里不用填模型的 API 地址。', 'Start with your Hub URL', 'Ask your admin for the Hub URL. Use HTTPS online, or the computer’s IP and port on a local network. Model API URLs go elsewhere.'],
  account: ['entry-username', '使用这个 Hub 的账号', '输入管理员给你的用户名和密码。还没有账号？如果管理员开放了注册，可以在下方注册。', 'Use your Hub account', 'Enter the username and password for this Hub. If your admin allows sign-ups, you can register below.'],
  signup: ['entry-username', '为这个 Hub 创建账号', '设置用户名和密码。注册后请管理员把 Agent 分配给你，显示名称可以稍后再填。', 'Create a Hub account', 'Choose a username and password. The display name is optional. Ask your admin to assign Agents after registration.'],
  signin: ['login-submit', '登录后就能开始', '填完三项再点登录。进入工作区后，选择一个 Agent，发出第一条消息。', 'Sign in when ready', 'Fill in all three fields and sign in. Then choose an Agent and send your first message.'],
  join: ['login-submit', '确认注册', '确认地址属于你要加入的工作区，再点「注册并登录」。', 'Check before registering', 'Make sure this is the Hub you want to join, then choose Register and sign in.'],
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
  providers: ['server-nav-hubProviders', 'Provider 是模型服务商', '用 Codex 或 Antigravity 的已有登录时，可跳过这一步。想接入 MiniMax、DeepSeek 等模型，先选团队已有配置。新建时选服务商预设，填入它提供的 API Key。', 'Choose a model provider', 'Use an existing Codex or Antigravity login. For MiniMax or DeepSeek, choose a saved team provider. To add one, pick its preset and enter the API key from the provider.'],
  tokens: ['server-nav-hubTokens', '密钥是访问服务的凭证', '例如，让节点访问 GitHub 时，先在「密钥库」保存令牌，再到「密钥授权」选需要它的节点。不要把密钥发到聊天里。', 'Keep API keys private', 'For example, to let an agent use GitHub, save a token in Key vault. Then use Grant keys to select only the agents that need it. Never paste keys into chat.'],
  env: ['server-nav-hubEnv', '只授权给需要的节点', '选中一条密钥，检查要使用它的节点和授权期限。任务结束后，可以在这里收回授权。', 'Limit access to a key', 'Choose a saved key, check the target agents and review the grant duration. Revoke access here when the work is done.'],
  settings: ['desktop-rail-settings', '按自己的习惯设置', '在设置中调整外观、语言和快捷键。', 'Make it yours', 'Change appearance, language and keyboard shortcuts in Settings.'],
} as const;

export type TourStep = keyof typeof steps;
export type TourHubStep = 'providers' | 'tokens' | 'env';
export function isHubStep(id: TourStep): id is TourHubStep {
  return id === 'providers' || id === 'tokens' || id === 'env';
}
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
  if (page === 'welcome') {
    choices = ['local', 'team'];
  } else if (page === 'login' || page === 'register') {
    choices = page === 'register' ? ['address', 'signup', 'join'] : ['address', 'account', 'signin'];
  } else if (['server', 'hubTokens', 'hubEnv', 'hubProviders', 'hubSkills', 'hubUsage'].includes(page)) {
    choices = ['providers', 'tokens', 'env', 'agents', 'tasks'];
  } else if (page === 'chat') {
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
  // Keep the initial task path short. Reserve space for both Hub topics even
  // with every composer control mounted. Never interrupt login or a create form.
  const topics: TourStep[] = page === 'agents' || page === 'chat'
    ? (['providers', 'tokens'] as const).filter(visible) : [];
  if (page === 'agents' && available.includes('open')) {
    return [...available.filter(id => id !== 'open').slice(0, 4), ...topics, 'open'];
  }
  return [...available.slice(0, 5), ...topics];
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

// Login controls are in the center or the right column. Keep the guide beside the
// form where possible. On a short or narrow screen give the larger free side to the card.
export function entryTourPosition(box: TargetBox, width: number, height: number, inset: { top: number; right: number; bottom: number; left: number }) {
  const left = inset.left + 12, right = width - inset.right - 12;
  const top = inset.top + 12, bottom = height - inset.bottom - 12;
  const side = box.left - left - 18;
  if (side >= 304) {
    const w = Math.min(344, side);
    return { width: w, left: box.left - 18 - w, top, bottom: height - bottom, marginBlock: 'auto', height: 'fit-content', maxHeight: bottom - top };
  }
  const w = Math.min(350, right - left);
  const above = box.top - top - 14, below = bottom - box.top - box.height - 14;
  return { width: w, left: (left + right - w) / 2, maxHeight: Math.max(above, below),
    ...(above > below ? { bottom: height - box.top + 14 } : { top: box.top + box.height + 14 }) };
}
