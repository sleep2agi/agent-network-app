import { registerTranslations } from './i18n';

export const executionTranslations = {
  'executionCounts.active': ['执行中', 'Running'],
  'executionCounts.queued': ['排队中', 'Queued'],
  'executionCounts.waiting': ['待确认', 'Unconfirmed'],
  'executionCounts.visible': ['仅可见范围', 'Visible only'],
  'executionCounts.title': ['实时任务', 'Live tasks'],
  'executionCounts.network': ['全网', 'Network'],
  'executionCounts.nodes': ['正在执行任务的节点', 'Nodes running tasks'],
  'executionCounts.none': ['目前没有确认在执行的任务', 'No confirmed running tasks'],
  'executionCounts.close': ['关闭任务统计', 'Close task summary'],
  'executionCounts.range': ['统计近 24 小时有活动且未结束的任务。', 'Open tasks active in the last 24 hours, grouped by receiving node.'],
  'executionCounts.recent': ['下方显示最近 {count} 条记录', 'Latest {count} records below'],
  'executionCounts.partial': ['仅统计部分任务，数字为下限。', 'Only part of the data is available. Counts are lower bounds.'],
} as const;

registerTranslations(executionTranslations);
