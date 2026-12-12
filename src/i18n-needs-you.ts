import { registerTranslations } from './i18n';

// #6134 / #6158 — 桌面 + 手机端「Needs You（需要你）」聚合顶栏（折叠看总量，展开只筛一次）。
export const needsYouTranslations = {
  'needsYou.title': ['需要你', 'Needs you'],
  'needsYou.totalCount': ['{count} 项', '{count} items'],
  'needsYou.kind.all': ['全部', 'All'],
  'needsYou.kind.reply': ['待回复', 'Replies'],
  'needsYou.kind.alert': ['节点异常', 'Alerts'],
  'needsYou.kind.approval': ['待审技能', 'Approvals'],
  'needsYou.kind.failed_task': ['失败任务', 'Failed'],
  'needsYou.showAll': ['展开更多（共 {count} 项）', 'Show more ({count} total)'],
  'needsYou.showLess': ['收起更多', 'Show less'],
  'needsYou.expand': ['展开需要你，共 {count} 项', 'Expand Needs you, {count} items'],
  'needsYou.collapse': ['收起需要你，共 {count} 项', 'Collapse Needs you, {count} items'],
  'needsYou.filterLabel': ['按分类筛选需要你', 'Filter Needs you by category'],
  'needsYou.filterItemA11y': ['{kind}，{count} 项', '{kind}, {count} items'],
  'needsYou.filterPrev': ['查看上一组分类', 'Previous categories'],
  'needsYou.filterNext': ['查看下一组分类', 'Next categories'],
  'needsYou.loadingKind': ['正在加载{kind}…', 'Loading {kind}…'],
  'needsYou.updatingKind': ['正在更新{kind}…', 'Updating {kind}…'],
  'needsYou.loadError': ['加载失败，请重试', 'Failed to load. Please try again.'],
  'needsYou.legacyMissing': ['有 {count} 项{kind}，最近返回的列表里没有这些记录。', 'There are {count} {kind} items, but they are not in the latest list.'],
  'needsYou.reload': ['重新加载', 'Reload'],
  'needsYou.viewAll': ['查看全部', 'View all'],
  'needsYou.kindClearedAnnouncement': ['{kind}已全部处理，已切换回全部', '{kind} cleared; switched back to All'],
} as const;

registerTranslations(needsYouTranslations);
