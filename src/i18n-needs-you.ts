import { registerTranslations } from './i18n';

// #6134 (父卡 #6130 PR 2) — 桌面 + 手机端「Needs You（需要你）」零噪音待拍板聚合顶栏。
export const needsYouTranslations = {
  'needsYou.title': ['需要你', 'Needs you'],
  'needsYou.kind.all': ['全部', 'All'],
  'needsYou.kind.reply': ['待回复', 'Replies'],
  'needsYou.kind.alert': ['节点异常', 'Alerts'],
  'needsYou.kind.approval': ['待审技能', 'Approvals'],
  'needsYou.kind.failed_task': ['失败任务', 'Failed'],
  'needsYou.showAll': ['查看全部 ({count})', 'Show all ({count})'],
  'needsYou.showLess': ['收起更多', 'Show less'],
  'needsYou.expand': ['展开需要你待办列表', 'Expand Needs You list'],
  'needsYou.collapse': ['收起需要你待办列表', 'Collapse Needs You list'],
} as const;

registerTranslations(needsYouTranslations);
