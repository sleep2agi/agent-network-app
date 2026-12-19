// Public activity only. A command summary can contain paths, env vars, flags,
// or user input. Recognize the operation, never interpolate those arguments.
export interface PublicToolAction {
  action: string;
  target?: string;
}

const commands: readonly [RegExp, string][] = [
  [/^(?:(?:npm|bun|pnpm|yarn)(?: run)? (?:test(?::[\w-]+)?|e2e)|(?:npx )?(?:vitest|jest|playwright test)|pytest|python3? -m (?:pytest|unittest)|(?:go|cargo|bun) test|bun \S+\.test\.tsx?)(?:\s|$)/i, '运行测试'],
  [/^(?:(?:npm|bun|pnpm|yarn)(?: run)? type-?check|(?:npx )?tsc|cargo check)(?:\s|$)/i, '检查类型'],
  [/^(?:(?:npm|bun|pnpm|yarn)(?: run)? lint|(?:npx )?eslint)(?:\s|$)/i, '检查代码规范'],
  [/^(?:(?:npm|bun|pnpm|yarn|go|cargo|docker)(?: run)? build|(?:npx )?expo export)(?:\s|$)/i, '构建项目'],
  [/^(?:npm|bun|pnpm|yarn) (?:ci|install|i|add)(?:\s|$)/i, '安装依赖'],
  [/^(?:rg|grep|git grep|ripgrep)(?:\s|$)/i, '搜索代码'],
  [/^(?:ls|find|fd|tree|pwd|git ls-files)(?:\s|$)/i, '查看目录'],
  [/^(?:cat|less|head|tail|wc|sed -n)(?:\s|$)/i, '查看文件'],
  [/^git (?:diff|status)(?:\s|$)/i, '检查改动'],
  [/^git (?:log|show|blame)(?:\s|$)/i, '查看提交记录'],
  [/^git (?:fetch|pull|clone)(?:\s|$)/i, '获取代码'],
  [/^git commit(?:\s|$)/i, '提交改动'],
  [/^git push(?:\s|$)/i, '推送改动'],
  [/^gh pr create(?:\s|$)/i, '创建合并请求'],
  [/^gh (?:pr checks|run (?:view|list|watch))(?:\s|$)/i, '查看持续集成状态'],
  [/^gh pr (?:view|list|diff)(?:\s|$)/i, '查看合并请求'],
  [/^(?:curl|wget)(?:\s|$)/i, '请求网络接口'],
];

export function commandAction(summary: unknown): PublicToolAction {
  const line = typeof summary === 'string'
    ? summary.trim().slice(0, 180)
      .replace(/^(?:\/(?:usr\/)?bin\/)?(?:ba|z)?sh -l?c ['"]?/, '')
      .replace(/^cd [\w./~-]+ (?:&&|;)\s+/, '')
      .replace(/^timeout \d+s?\s+/, '')
    : '';
  for (const [pattern, action] of commands) {
    if (pattern.test(line)) return { action };
  }
  // Plain script basename only, with no directory, argument or environment.
  const script = /^(?:python3?|node|bun) ([\p{L}\p{N}_-]{1,48}\.(?:py|m?js|ts))$/u.exec(line);
  if (script && !/secret|password|credential|token|key/i.test(script[1]!)) {
    return { action: '运行脚本', target: script[1] };
  }
  return { action: '执行命令' };
}

const hubActions: Readonly<Record<string, string>> = {
  requirements_list: '查看需求列表',
  requirements_get: '查看需求',
  requirements_events: '查看需求动态',
  requirements_comment: '记录需求进展',
  requirements_create: '创建需求',
  requirements_update: '更新需求',
  requirements_checklist_toggle: '更新检查项',
  requirements_upsert_by_external_ref: '同步需求',
  get_session_status: '查看节点状态',
  get_all_status: '查看节点列表',
  list_host_supervisors: '查看服务器状态',
  get_task: '查看任务',
  list_tasks: '查看任务列表',
  send_task: '分派任务',
  send_message: '发送消息',
  send_reply: '回复消息',
  send_peer_reply: '回复协作节点',
  report_status: '上报进度',
  get_inbox: '查看收件箱',
  ack_inbox: '确认收件',
  list_providers: '查看模型服务',
  list_skills: '查看技能列表',
};

export function collaborationAction(name: string, target?: string | null): PublicToolAction | null {
  const key = name.toLowerCase().replace(/^default_api:/, '').replace(/^(?:mcp__)?commhub(?:__|[./:])/, '');
  if (!Object.prototype.hasOwnProperty.call(hubActions, key)) {
    return /commhub|requirements_|send_?(?:task|message)/i.test(name) ? { action: '同步协作信息' } : null;
  }
  const issue = key.startsWith('requirements_') && target && /^#\d{1,10}$/.test(target) ? target : undefined;
  return { action: hubActions[key]!, ...(issue ? { target: issue } : {}) };
}
