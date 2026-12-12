import { registerTranslations } from './i18n';

// #6143 — 聊天消息「只看与我相关（Only Me）」过滤开关与防误解空态双语文案。
export const chatOnlyMeTranslations = {
  'chat.onlyMe.label': ['只看与我相关', 'Only me'],
  'chat.onlyMe.short': ['只看我', 'Only me'],
  'chat.onlyMe.a11yOn': ['只看与我相关，开', 'Only me, on'],
  'chat.onlyMe.a11yOff': ['只看与我相关，关', 'Only me, off'],
  'chat.onlyMe.hintOn': ['已开启只看与我相关，点击显示全部消息', 'Showing only your messages. Tap to show all'],
  'chat.onlyMe.hintOff': ['只看我发送的、发给我的以及相关回复，隐藏定时任务与他人消息', 'Show only messages from or to you and their replies, hiding scheduled jobs and others'],
  'chat.onlyMe.emptyTitle': ['已开启「只看与我相关」', 'Showing only your messages'],
  'chat.onlyMe.emptyBody': ['当前暂无与你直接收发的消息，其余 {count} 条定时任务或他人消息已隐藏。', 'No direct messages with you yet. {count} scheduled or other messages are hidden.'],
  'chat.onlyMe.showAll': ['显示全部消息', 'Show all messages'],
} as const;

registerTranslations(chatOnlyMeTranslations);
