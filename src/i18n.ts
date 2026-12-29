/** UI copy only. Never pass message bodies, aliases or other user content to t(). */
export type LanguagePreference = 'system' | 'zh' | 'en';
export type Language = 'zh' | 'en';
export type TranslationTable = Record<string, readonly [string, string]>;
export const LANGUAGE_STORAGE_KEY = 'anet.language.v1';
const tables: TranslationTable = {
  'teams.title': ['Agent 组织', 'Agent teams'],
  'teams.loadFailed': ['无法读取团队，请重试', 'Could not load teams. Please retry.'],
  'teams.retry': ['重试', 'Retry'],
  'language.label': ['语言', 'Language'],
  'language.system': ['跟随系统', 'Follow system'],
  'nav.agents': ['Agent', 'Agents'],
  'nav.messages': ['协作动态', 'Activity'],
  // 2026-11-15 管理员「移到一级啊」:组织与权限进桌面左侧一级栏。
  'nav.org': ['组织', 'Org'],
  'nav.studio': ['协同作战台', 'Studio'],
  'nav.room': ['作战室', 'Studio'],
  'nav.unread': ['{label}，{count} 条未读', '{label}, {count} unread'],
  'nav.tasks': ['任务', 'Tasks'],
  'nav.tasksUpdated': ['{count} 个任务有新动态', '{count} tasks updated'],
  'nav.tasksUnread': ['{label}，{count} 个任务有新动态', '{label}, {count} tasks updated'],
  'nav.settings': ['设置', 'Settings'],
  'nav.fullscreenEnter': ['全屏 ({shortcut})', 'Fullscreen ({shortcut})'],
  'nav.fullscreenExit': ['退出全屏 ({shortcut})', 'Exit fullscreen ({shortcut})'],
  'nav.server': ['服务器', 'Server'],
  'nav.scheduled': ['定时任务', 'Schedules'],
  'chat.empty': ['选择一个 agent 开始聊天', 'Select an agent to start chatting'],
  'chat.emptyHint': ['从左侧打开 Agent，选一个示例或直接告诉它你的目标。', 'Open an Agent on the left, then choose an example or describe your goal.'],
  'chat.reportedModel': ['节点上报：{model}', 'Node-reported: {model}'],
  'chat.modelCatalogSeeBelow': ['模型目录见下方「节点模型」区（同一份受权读取，不重复查询）', 'Model catalog is in the node-model section below (same authorized read, no duplicate query)'],
  'chat.forkNoNodeId': ['此会话尚未关联可配置的节点，暂时无法切换模型', 'This session is not linked to a configurable node yet. Model switching is unavailable.'],
  'chat.forkNodeMissing': ['当前账号无法访问此会话的节点，请确认账号和网络后重试', 'This account cannot access the session’s node. Check your account and network, then retry.'],
  'chat.forkNodeAmbiguous': ['此会话关联了 {count} 条冲突的节点记录，暂时无法修改，请联系管理员', 'This session has {count} conflicting node records. Changes are unavailable; contact your administrator.'],
  'chat.modelSessionLoadFailed': ['会话信息加载失败，请检查网络后重试', 'Could not load session information. Check your connection and retry.'],
  'chat.switchDisabled': ['切换未启用：{reason}', 'Switch disabled: {reason}'],
  'chat.switchLoading': ['切换未启用：正在读取该节点的受权详情…', 'Switch disabled: reading this node authorized detail…'],
  'chat.variantSuffix': [' · 档位 {value}', ' · variant {value}'],
  'chat.variantUnknownShort': ['未知', 'unknown'],
  'chat.variantDefaultShort': ['默认', 'default'],
  'chat.variantPillUnknown': ['思考 · 未获取', 'Thinking · Not loaded'],
  'chat.variantPill.prefix': ['思考 · {value}', 'Thinking · {value}'],
  'chat.variantPill.loading': ['读取中', 'Loading'],
  'chat.variantPill.unfetched': ['未获取', 'Not loaded'],
  'chat.variantPill.unavailable': ['不可用', 'Unavailable'],
  'chat.variantLevel.default': ['默认', 'Default'],
  'chat.variantLevel.defaultSub': ['由模型决定', 'Decided by model'],
  'chat.variantLevel.none': ['无', 'None'],
  'chat.variantLevel.low': ['低', 'Low'],
  'chat.variantLevel.medium': ['中', 'Medium'],
  'chat.variantLevel.high': ['高', 'High'],
  'chat.variantLevel.xhigh': ['超高', 'Extra high'],
  'chat.variantLevel.max': ['极高', 'Max'],
  'chat.variantStatus.waiting': ['等待节点确认', 'Waiting for node confirmation'],
  'chat.variantStatus.rejected': ['未切换，仍为{value}', 'Not switched, still {value}'],
  'chat.variantStatus.unconfirmed': ['尚未确认 · 刷新状态', 'Unconfirmed · Refresh'],
  'chat.variantStatus.unconfirmedShort': ['尚未确认', 'Unconfirmed'],
  'chat.variantStatus.refresh': ['刷新状态', 'Refresh'],
  'chat.variantStatus.stale': ['上次读取', 'Last read'],
  'chat.variantStatus.readOnlyTag': ['只读', 'Read-only'],
  'chat.variantStatus.reselectPrompt': ['请重新选择思考档位', 'Please reselect thinking level'],
  'chat.variantPicker.title': ['思考档位', 'Thinking level'],
  'chat.variantPicker.readOnlyHint': ['当前仅支持查看，暂不能修改思考档位', 'View only; thinking level cannot be changed here'],
  'chat.variantPicker.unfetchedHint': ['暂未获取到当前档位，点击重新读取', 'Current level not loaded yet; select to reload'],
  'chat.variantPicker.optionsUnknownHint': ['当前模型未上报可选档位，暂不能切换', 'Available levels are unknown for this model'],
  'chat.variantPicker.noOptionsHint': ['当前模型没有可选思考档位', 'This model has no selectable thinking levels'],
  'chat.variantPicker.unauthorizedHint': ['当前账号暂不能修改此节点的思考档位', 'Not authorized to change this node’s thinking level'],
  'chat.variantPicker.loadingOptions': ['正在读取可选档位…', 'Loading available levels…'],
  'chat.variantPicker.pendingHint': ['等待节点确认，当前聊天可正常发送', 'Waiting for node confirmation; you can keep chatting'],
  'chat.variantA11y.pending': ['思考档位：{value}，等待节点确认', 'Thinking level: {value}, waiting for node confirmation'],
  'chat.variantA11y.readOnly': ['思考档位：{value}，只读', 'Thinking level: {value}, read-only'],
  'chat.variantA11y.stale': ['思考档位：{value}，上次读取，点击刷新', 'Thinking level: {value}, last read, select to refresh'],
  'chat.variantA11y.unfetched': ['思考档位：未获取，点击重新读取', 'Thinking level: not loaded, select to reload'],
  'chat.variantA11y.loading': ['思考档位：读取中', 'Thinking level: loading'],
  'chat.variantA11y.unavailable': ['思考档位：不可用', 'Thinking level: unavailable'],
  'chat.modelSheetOpen': ['查看当前模型与可用模型目录', 'Show current model and catalog'],
  'chat.modelEntryA11y': ['当前模型：{value}，点击切换模型', 'Current model: {value}, select to switch model'],
  'chat.modelPicker.title': ['选择模型', 'Select model'],
  'chat.modelPicker.moreSettings': ['更多设置', 'More settings'],
  'chat.modelUnknown': ['模型未知或已过期', 'Model unknown or stale'],
  // #573：文案按「能不能换模型」分两种，不再用一个灰色报错样子。
  'chat.modelSelect': ['选择模型', 'Select model'],
  'chat.modelFixed': ['模型由节点决定', 'Model set by the node'],
  'server.overview': ['概览', 'Overview'],
  'server.nodes': ['节点', 'Nodes'],
  'server.create': ['新建节点', 'Create node'],
  'server.logs': ['事件与日志', 'Events and logs'],
  'server.current': ['当前 Hub', 'Current Hub'],
  'server.connecting': ['正在连接', 'Connecting'],
  'server.connected': ['已连接', 'Connected'],
  'server.failed': ['连接失败', 'Connection failed'],
  'server.online': ['{online}/{total} 在线', '{online}/{total} online'],
  'server.management': ['Hub 管理', 'Hub management'],
  'server.hub': ['Hub', 'Hub'],
  'server.hub.skills': ['技能', 'Skills'],
  'server.hub.tokens': ['令牌', 'Tokens'],
  'server.hub.env': ['环境变量', 'Environment'],
  'server.hub.usage': ['Token 用量', 'Token usage'],
  'server.hub.providers': ['模型服务商', 'Model providers'],
  'server.navLabel': ['Hub：{label}', 'Hub: {label}'],
  'server.network': ['网络', 'Network'],
  'server.integrations': ['Hub 域集成', 'Hub integrations'],
  'server.integrations.daemon': ['Daemon', 'Daemon'],
  'server.pendingTitle.skills': ['技能', 'Skills'],
  'server.pendingTitle.tokens': ['令牌', 'Tokens'],
  'server.pendingTitle.provider': ['Provider', 'Provider'],
  'server.pendingTitle.runtime': ['Runtime 支持', 'Runtime support'],
};
export function registerTranslations(table: TranslationTable): void { Object.assign(tables, table); }
export function parseLanguagePreference(raw: unknown): LanguagePreference {
  return raw === 'zh' || raw === 'en' ? raw : 'system';
}
export function resolveLanguage(preference: LanguagePreference, locale: string): Language {
  return preference === 'system' ? (/^zh(?:[-_]|$)/i.test(locale) ? 'zh' : 'en') : preference;
}
function systemLocale(): string {
  try { return Intl.DateTimeFormat().resolvedOptions().locale; } catch { return 'en'; }
}
let preference: LanguagePreference = 'system';
let locale = systemLocale();
let revision = 0;
let writer: ((value: string) => void) | undefined;
const listeners = new Set<() => void>();
try { preference = parseLanguagePreference(globalThis.localStorage?.getItem(LANGUAGE_STORAGE_KEY)); } catch { /* Memory-only if storage is unavailable. */ }
export const languagePreference = () => preference;
export const currentLanguage = () => resolveLanguage(preference, locale);
export const languageSnapshot = () => `${preference}:${currentLanguage()}`;
export function subscribeLanguage(listener: () => void): () => void {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}
function notify(): void { listeners.forEach(listener => listener()); }
export function refreshSystemLanguage(next = systemLocale()): void {
  const before = languageSnapshot();
  locale = next;
  if (before !== languageSnapshot()) notify();
}
export function setLanguagePreference(next: LanguagePreference): void {
  preference = parseLanguagePreference(next);
  revision++;
  try { globalThis.localStorage?.setItem(LANGUAGE_STORAGE_KEY, preference); } catch { /* Session preference still works. */ }
  writer?.(preference);
  notify();
}
/** A late native storage read must not replace a selection already made by the user. */
export async function hydrateLanguage(read: () => Promise<string | null>, write: (value: string) => void): Promise<void> {
  const atStart = revision;
  writer = write;
  let raw: string | null = null;
  try { raw = await read(); } catch { /* Follow system for missing/unreadable storage. */ }
  if (revision !== atStart) return;
  preference = parseLanguagePreference(raw);
  notify();
}
export function acceptLanguageStorage(raw: string | null): void {
  preference = parseLanguagePreference(raw);
  revision++;
  notify();
}
export function t(key: string, values: Record<string, string | number> = {}): string {
  const entry = tables[key];
  const text = entry ? entry[currentLanguage() === 'zh' ? 0 : 1] : key;
  return text.replace(/\{(\w+)\}/g, (match, name: string) => Object.prototype.hasOwnProperty.call(values, name) ? String(values[name]) : match);
}
