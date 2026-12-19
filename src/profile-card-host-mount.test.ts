// #6140 回归：名片必须在**每个**窗口分支都能打开（2026-12-12 实机验收 FAIL）。
//
// 缺陷本体：桌面主窗口（width >= 860）与独立聊天窗在 AppRoot 里是**提前 return** 的分支，
// 而 <ProfileCardHost /> 只挂在默认（窄屏/手机）分支 —— 桌面端点头像完全没反应，
// 又因为头像 onPress 里 stopPropagation，连"点行切会话"也被吃掉。
//
// 这类缺陷纯模型测试永远抓不到（模型与组件都对，差的是挂载位置），只能钉源码结构。
import fs from 'node:fs';

const read = (rel: string) => fs.readFileSync(new URL(rel, import.meta.url), 'utf8').replace(/\r\n?/g, '\n');

const app = read('../App.tsx');
const org = read('./AgentOrgScreen.tsx');
const card = read('./ProfileCard.tsx');
const agents = read('./AgentsScreen.tsx');
const matrix = read('./OrgMatrixView.tsx');
const showcase = read('./OrgShowcase.tsx');

/** 取 AppRoot 里某个提前 return 分支的源码块（从分支头到下一个分支头）。 */
function branch(from: string, to: string): string {
  const i = app.indexOf(from);
  if (i < 0) return '';
  const j = app.indexOf(to, i + from.length);
  return app.slice(i, j < 0 ? undefined : j);
}

const detached = branch('if (dedicatedChatWindow && cfg', 'if (settingsWindow && cfg');
const desk = branch("if (desktop && cfg && screen.name !== 'login')", 'return (\n    <SafeAreaView key={workspaceKey}');
const hostCount = (app.match(/\{profileCardHost\}/g) ?? []).length;

/** 取 AgentLine 的非 fill（< 860px 窄屏/手机部门钻取详情）分支源码。 */
const agentLineStart = org.indexOf('function AgentLine(');
const agentLineEnd = org.indexOf('function DeptContextMenu(', agentLineStart);
const agentLine = agentLineStart >= 0 ? org.slice(agentLineStart, agentLineEnd > agentLineStart ? agentLineEnd : undefined) : '';
const narrowAgentLine = agentLine.includes('const hasQuickActions')
  ? agentLine.slice(agentLine.indexOf('const hasQuickActions'))
  : '';

const checks: Array<[string, boolean]> = [
  // 单一宿主变量 + 三个挂载点：独立聊天窗、桌面主窗口、默认分支。
  ['AppRoot 只构造一份名片宿主', (app.match(/const profileCardHost = cfg \?/g) ?? []).length === 1],
  ['名片宿主挂在独立聊天窗分支', detached.includes('{profileCardHost}')],
  ['名片宿主挂在桌面主窗口分支', desk.includes('{profileCardHost}')],
  ['三个窗口分支都挂上（不含重复实例）', hostCount === 3],
  ['默认分支不再内联第二个宿主', !app.includes('<ProfileCardHost cfg={cfg} onMessage')],

  // P1：窄屏组织树（PhoneDepartmentList 行）与 < 860px 窄屏部门钻取详情（AgentLine !p.fill 分支）都要能点头像并透传锚点事件。
  // 头像包在 Pressable 里：requestProfileCard 在 phoneAgentAvatar **之前**（包裹关系）。
  ['窄屏组织树头像接入名片', /requestProfileCard\(a\.alias, a\.nodeId(?:, e)?\)[\s\S]{0,260}?styles\.phoneAgentAvatar/.test(org)],
  ['窄屏组织树头像拦截冒泡', /stopPropagation[\s\S]{0,120}?requestProfileCard\(a\.alias, a\.nodeId(?:, e)?\)/.test(org)],
  ['窄屏部门钻取 AgentLine (!fill) 头像包 Pressable 触发名片并拦截冒泡',
    /testID=\{`agent-org-avatar-\$\{agent\.nodeId\}`\}[\s\S]{0,360}?stopPropagation[\s\S]{0,80}?requestProfileCard\(agent\.alias, agent\.nodeId(?:, e)?\)[\s\S]{0,300}?<AliasAvatar alias=\{agent\.alias\} size=\{36\} \/>/.test(narrowAgentLine)],
  ['窄屏部门钻取 AgentLine (!fill) 头像具备 44x44 热区、i18n 标签与键盘焦点环',
    narrowAgentLine.includes("accessibilityLabel={t('profileCard.open', { name: agent.alias })}")
    && narrowAgentLine.includes('hitSlop={4}')
    && narrowAgentLine.includes('styles.agentAvatarHit')
    && narrowAgentLine.includes('focused && styles.agentAvatarFocused')
    && /agentAvatarHit:\s*\{\s*width:\s*44,\s*height:\s*44,/.test(org)],
  ['窄屏部门钻取头像 testID 不与 agent-org-agent-* 冲突',
    !org.includes('agent-org-agent-${agent.nodeId}-avatar')],
  ['架构图节点墙 OrgShowcase 头像接入名片并拦截冒泡',
    showcase.includes("import './i18n-profile-card';")
    && /testID=\{`org-showcase-avatar-\$\{agent\.nodeId\}`\}[\s\S]{0,360}?stopPropagation[\s\S]{0,80}?requestProfileCard\(agent\.alias, agent\.nodeId(?:, e)?\)[\s\S]{0,300}?<AliasAvatar alias=\{agent\.alias\} size=\{44\} \/>/.test(showcase)],

  // #6140 名片结构与主题
  ['名片复用真实 AliasAvatar（不再双分支退化为单字圆圈）', card.includes("import AliasAvatar from './AliasAvatar'") && card.includes('<AliasAvatar')],
  ['桌面端采用透明背景轻量 Popover（绝不整屏压黑遮罩）', /backdropDesktop:\s*\{\s*flex:\s*1,\s*backgroundColor:\s*'transparent'/.test(card)],
  ['名片使用主题浮层底色、统一阴影和复制链接按钮', card.includes('colors.floatingBg') && card.includes("shadowOnly('floating')") && card.includes('testID="profile-card-share"')],
  ['折叠顺序严格为 OKR → 岗位职责 → 绩效复盘 → 个人链接',
    card.indexOf('testID="profile-card-row-okr"') > 0
    && card.indexOf('testID="profile-card-row-okr"') < card.indexOf('testID="profile-card-row-duties"')
    && card.indexOf('testID="profile-card-row-duties"') < card.indexOf('testID="profile-card-row-perf"')
    && card.indexOf('testID="profile-card-row-perf"') < card.indexOf('testID="profile-card-row-link"')],
  ['performance 为空时保留「绩效复盘」占位行（首期考评待生成）', card.includes("t('profileCard.perfPending')")],
  ['底部操作栏使用主题强调色与浅底，保留消息和 AGENTS.md',
    card.includes('palette.tonalBg') && card.includes('palette.accent') && card.includes("t('profileCard.messageAction')") && card.includes("t('profileCard.rulesShort')")],
  ['一期不含运行底座展示行', !card.replace(/\/\/[^\n]*/g, '').includes('运行底座')],

  // P2：入栈后 Esc 仍可关闭（window 级监听，不依赖焦点还在 dialog 里）。
  ['名片浮层在 window 上监听 Escape', /Escape[\s\S]{0,200}?addEventListener\('keydown'/.test(card)],
  ['Escape 走最新的 onClose（入栈换页后不回旧引用）', card.includes('onCloseRef.current = actions.onClose')],

  // P2：无障碍标签走 i18n，不再硬编码中文。
  ['列表头像标签走 i18n', agents.includes("t('profileCard.open', { name: item.alias })")],
  ['矩阵头像标签走 i18n', matrix.includes("t('profileCard.open', { name: item.agent.alias })")],
  ['架构图头像标签走 i18n', showcase.includes("t('profileCard.open', { name: agent.alias })")],
  ['源码里没有残留的硬编码名片标签', !/查看 \$\{[^}]+\} 的名片/.test(agents + matrix + org + showcase)],
];

let failed = 0;
for (const [name, ok] of checks) {
  if (ok) console.log(`PASS: ${name}`);
  else { failed++; console.log(`FAIL: ${name}`); }
}
console.log(`profile-card host mount: ${checks.length - failed}/${checks.length} passed`);
if (failed) process.exit(1);
