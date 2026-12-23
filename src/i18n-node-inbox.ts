import { registerTranslations } from './i18n';

// #4987 —— 节点详情页「收件箱待处理」双语文案（严格区分 0 条待处理与 403 无权限）。
export const nodeInboxTranslations = {
  'nodeInbox.title': ['收件箱待处理', 'Pending inbox'],
  'nodeInbox.countBadge': ['{count} 条待处理', '{count} pending'],
  'nodeInbox.empty': ['0 条待处理消息', '0 pending messages'],
  'nodeInbox.loading': ['正在读取收件箱…', 'Loading inbox…'],
  'nodeInbox.expand': ['展开列表', 'Show messages'],
  'nodeInbox.collapse': ['收起列表', 'Hide messages'],
  'nodeInbox.refresh': ['刷新', 'Refresh'],
  'nodeInbox.type.task': ['任务', 'Task'],
  'nodeInbox.type.notice': ['知会', 'Notice'],
  'nodeInbox.unknownSender': ['未知发送方', 'Unknown sender'],
  'nodeInbox.emptyPreview': ['（无正文摘要）', '(No message preview)'],
  'nodeInbox.noticeHint': [
    '知会（send_message）仅投递收件箱，不触发对话回合；派活请发任务（send_task）。',
    'Notices (send_message) are delivered to the inbox without starting a turn; use send_task to assign work.',
  ],
  'nodeInbox.truncated': [
    '仅展示最新 {returned} / {pending} 条待处理消息',
    'Showing latest {returned} of {pending} pending messages',
  ],
  'nodeInbox.forbidden': [
    '无权查看该节点的收件箱（仅节点所有者或网络管理员可见）',
    'No permission to view this node’s inbox (visible only to the node owner or network admins).',
  ],
  'nodeInbox.unsupported': [
    '当前 Hub 版本暂不支持查看收件箱列表',
    'This Hub version does not support listing inbox messages yet.',
  ],
  'nodeInbox.loadFailed': [
    '暂时无法读取收件箱，请稍后刷新',
    'Unable to load inbox right now. Please refresh.',
  ],
  'nodeInbox.loadFailedDetail': [
    '暂时无法读取收件箱（{detail}）',
    'Unable to load inbox ({detail})',
  ],
  'nodeInbox.delegatedTag': ['代读', 'Delegated'],
  'nodeInbox.a11yToggle': [
    '收件箱待处理，{summary}',
    'Pending inbox, {summary}',
  ],
} as const;

registerTranslations(nodeInboxTranslations);
