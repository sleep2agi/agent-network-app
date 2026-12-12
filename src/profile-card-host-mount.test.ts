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

const checks: Array<[string, boolean]> = [
  // 单一宿主变量 + 三个挂载点：独立聊天窗、桌面主窗口、默认分支。
  ['AppRoot 只构造一份名片宿主', (app.match(/const profileCardHost = cfg \?/g) ?? []).length === 1],
  ['名片宿主挂在独立聊天窗分支', detached.includes('{profileCardHost}')],
  ['名片宿主挂在桌面主窗口分支', desk.includes('{profileCardHost}')],
  ['三个窗口分支都挂上（不含重复实例）', hostCount === 3],
  ['默认分支不再内联第二个宿主', !app.includes('<ProfileCardHost cfg={cfg} onMessage')],

  // P1：窄屏组织树（PhoneDepartmentList 行）也要能点头像。
  // 头像包在 Pressable 里：requestProfileCard 在 phoneAgentAvatar **之前**（包裹关系）。
  ['窄屏组织树头像接入名片', /requestProfileCard\(a\.alias, a\.nodeId\)[\s\S]{0,200}?styles\.phoneAgentAvatar/.test(org)],
  ['窄屏组织树头像拦截冒泡', /stopPropagation[\s\S]{0,120}?requestProfileCard\(a\.alias, a\.nodeId\)/.test(org)],

  // P2：入栈后 Esc 仍可关闭（window 级监听，不依赖焦点还在 dialog 里）。
  ['名片浮层在 window 上监听 Escape', /Escape[\s\S]{0,200}?addEventListener\('keydown'/.test(card)],
  ['Escape 走最新的 onClose（入栈换页后不回旧引用）', card.includes('onCloseRef.current = actions.onClose')],

  // P2：无障碍标签走 i18n，不再硬编码中文。
  ['列表头像标签走 i18n', agents.includes("t('profileCard.open', { name: item.alias })")],
  ['矩阵头像标签走 i18n', matrix.includes("t('profileCard.open', { name: item.agent.alias })")],
  ['源码里没有残留的硬编码名片标签', !/查看 \$\{[^}]+\} 的名片/.test(agents + matrix + org)],
];

let failed = 0;
for (const [name, ok] of checks) {
  if (ok) console.log(`PASS: ${name}`);
  else { failed++; console.log(`FAIL: ${name}`); }
}
console.log(`profile-card host mount: ${checks.length - failed}/${checks.length} passed`);
if (failed) process.exit(1);
