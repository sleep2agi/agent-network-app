// 设置页重新设计 v1(#427,Vincent「设置页面的账号挺丑的，设置页面其他也挺丑的」)的静态守卫。ck 风格,自执行。
// 量框的那一半在 tests/test-settings-redesign/drive.mjs。
//   1. 宽屏右栏每一段都画在设置积木的卡片里(SettingsGroup / WideCard),不再是整页细线;
//   2. 账号段:当前账号单独一组置顶(highlight)、账号行是 SettingsAccountRow(头像 · ⋯),行尾没有文字按钮;
//      危险操作(移除当前账号)在这一段最后;
//   3. 手机账号子页同一套(当前置顶、⋯ 交给 SettingsScreen 出底部动作面板);
//   4. ⋯ 菜单:Esc 走 escape-close,菜单项来自 accountRowActions(+ 切换)。
import { readFileSync } from 'node:fs';
import { accountMenuItems } from './account-row-actions';
import { setLanguagePreference, t } from './i18n';
import './i18n-settings';
import './i18n-accounts';
import './i18n-users';

let p = 0, n = 0;
const ck = (name: string, ok: boolean, extra = '') => { n++; if (ok) { p++; console.log(`  ✓ ${name}`); } else console.log(`  ✗ ${name}${extra ? ` (${extra})` : ''}`); };
const read = (f: string) => readFileSync(new URL(f, import.meta.url), 'utf8').replace(/\r\n?/g, '\n');
const code = (src: string) => src.replace(/\{\/\*[\s\S]*?\*\/\}/g, '').replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:'"`])\/\/.*$/gm, '$1');

const settings = code(read('./SettingsScreen.tsx'));
const phone = code(read('./SettingsPhonePages.tsx'));
const kit = code(read('./settings-kit.tsx'));
const actions = code(read('./AccountRowActions.tsx'));

console.log('# 1 宽屏右栏:每一段都在卡片里');
{
  // 取集:按 sectionsToRender.includes('<分类>') 切段 —— 先证明切到了全部分类,再判每段。
  const marks = [...settings.matchAll(/sectionsToRender\.includes\('(\w+)'\)/g)].map(m => ({ key: m[1], at: m.index! }));
  const keys = [...new Set(marks.map(m => m.key))];
  ck(`取集:切到全部分类(${keys.join(',')})`, ['account', 'users', 'localHub', 'appearance', 'notifications', 'voice', 'shortcuts', 'about'].every(k => keys.includes(k)));
  const bare: string[] = [];
  marks.forEach((m, i) => {
    const body = settings.slice(m.at, i + 1 < marks.length ? marks[i + 1].at : settings.indexOf('</ScrollView>', m.at));
    // 自己画成设置积木卡片的组件(VoiceSettingsSection / UserManagementPanel)直接放在段里,不再套 WideCard。
    if (!/<WideCard>|<SettingsGroup|<VoiceSettingsSection |<UserManagementPanel |<AgentOrgScreen /.test(body)) bare.push(m.key);
  });
  ck('每一段都画在 WideCard / SettingsGroup 里', bare.length === 0, bare.join(','));
  ck('设置分类挂只读组织架构页', /<AgentOrgScreen /.test(settings) && /<SettingsGroup/.test(code(read('./AgentOrgScreen.tsx'))));
  ck('管理员用户管理仍挂 Agent 团队编辑器', /<AgentTeamsSection /.test(code(read('./UserManagementPanel.tsx'))) && /<SettingsGroup title="Agent 组织"/.test(code(read('./AgentTeams.tsx'))));
  ck('WideCard = SettingsGroup 卡片(不自带分隔,旧行自己画),空的不画', /function WideCard[\s\S]*?if \(!Children\.toArray\(children\)\.length\) return null;[\s\S]*?<SettingsGroup separators=\{false\}/.test(settings));
  ck('登录设备子页也在卡片里', /testID="settings-section-devices">\s*<WideCard>/.test(settings));
  ck('右栏内容收成居中一列(最宽 760)', /content: \{[^}]*maxWidth: 760, alignSelf: 'center'/.test(settings));
  ck('语言和模型显示各自成组，不套进别的卡片', /<\/SettingsGroup>\s*\{show\('appearance', 'language'\) \? <LanguageSettings \/> : null\}\s*\{show\('appearance', 'modelDisplay'\) \? <ModelDisplaySetting cfg=\{cfg\} \/> : null\}\s*\{!compact && Platform\.OS === 'web' && show\('appearance', 'rail'\)/.test(settings));
  ck('缩放和字号在主题上面', /<DesktopZoomSettings \/>[\s\S]*?<UiScaleSettings [\s\S]*?testID="settings-theme-row"/.test(settings) && /<DesktopZoomSettings \/>[\s\S]*?testID="settings-font-size-row"[\s\S]*?testID="settings-theme-row"/.test(phone));
  ck('那两个组件确实自己画成积木卡片', /<SettingsGroup/.test(code(read('./VoiceSettingsSection.tsx'))) && /<SettingsGroup/.test(code(read('./UserManagementPanel.tsx'))));
}

console.log('# 2 宽屏账号段');
{
  const a = settings.slice(settings.indexOf("sectionsToRender.includes('account') && !showWideDevices"), settings.indexOf("sectionsToRender.includes('users')"));
  // 2026-11-15 账号页重排:当前账号改成主色身份卡(SettingsProfileCard + ⋯),其他账号按 Hub 分组(account-groups.ts)。
  ck('当前账号 = 置顶的主色身份卡,带 ⋯', /<SettingsProfileCard[\s\S]{0,900}onMore=\{el => openProfileMore\(currentProfile, el\)\}/.test(a) && a.indexOf('SettingsProfileCard') < a.indexOf('groupProfilesByHub'));
  ck('其他账号按 Hub 分组', /groupProfilesByHub\(otherProfiles\)\.map/.test(a));
  ck('账号行 = SettingsAccountRow(头像 · 名字 · 当前 · ⋯)', /<SettingsAccountRow[\s\S]*?current=\{isCurrent \?[\s\S]*?onMore=\{el => openProfileMore\(profile, el\)\}/.test(settings));
  ck('行尾不再有文字按钮(复制 / 编辑 / 新窗口 / 移除)', !/tr\('accounts\.copy'\)|tr\('accounts\.edit'\)|tr\('settings\.copy\.16'\)|tr\('settings\.copy\.17'\)/.test(a) && !settings.includes('styles.inlineButton'));
  const danger = a.indexOf('testID="settings-account-danger"');
  ck('危险操作在这一段最后(在其他所有组后面)', danger > 0 && ['settings-account-current', 'settings-account-others', 'settings-account-security', 'settings-account-local-data'].every(id => a.indexOf(id) > 0 && a.indexOf(id) < danger));
  ck('移除当前账号是独立的整宽红字按钮，先二次确认',
    a.includes(`<SettingsButton variant="destructive" label={tr('settings.copy.22')} onPress={() => requestExit('remove')}`)
    && settings.includes('testID="settings-logout-confirm"'));
}

console.log('# 3 手机账号子页');
{
  const page = phone.slice(phone.indexOf('function AccountPage'), phone.indexOf('function LoginDevicesPage') > 0 ? phone.indexOf('function LoginDevicesPage') : undefined);
  ck('当前账号单独一组置顶', /<SettingsGroup title=\{tr\('accounts\.groupCurrent'\)\} highlight/.test(page));
  ck('其他账号每行 ⋯ → SettingsScreen(手指 = 底部动作面板)', page.includes('onMore={el => ctx.onProfileMore(profile, el)}') && /if \(!pointer \|\| !el\?\.measureInWindow\) \{ setSheetTarget\(profile\); return; \}/.test(settings));
  ck('「管理账号」三级页没了(动作都在 ⋯ 里)', !phone.includes('ManageAccountsPage') && !read('./settings-model.ts').includes('manageAccounts'));
}

console.log('# 4 积木与菜单');
{
  ck('SettingsAccountRow:头像 / 图标放进同一宽度的行首格子(文字左边缘对齐)', /export const SETTINGS_LEAD = 48;/.test(kit) && (kit.match(/styles\.lead, \{ width: ds\(SETTINGS_LEAD\) \}/g) ?? []).length === 2);
  ck('⋯ 和 › / ✓ 在同一列', /testID=\{`\$\{id\}-more`\}[\s\S]*?style=\{\(\{ pressed, hovered \}: any\) => \[styles\.accessory/.test(kit));
  ck('⋯ 菜单 Esc 走 escape-close', /export function AccountMoreMenu[\s\S]*?listenEscapeClose\(onClose\)/.test(actions));
  ck('菜单:别的账号 = 切换 · 新窗口 · 复制 · 编辑 · 移除', accountMenuItems(['copy', 'edit', 'openWindow', 'remove'], { current: false }).join() === 'switch,openWindow,copy,edit,remove');
  ck('菜单:当前账号没有「切换」', !accountMenuItems(['copy', 'edit', 'openWindow', 'remove'], { current: true }).includes('switch'));
  ck('菜单:要重新登录的账号没有「切换」(点行去验证)', !accountMenuItems(['copy', 'edit', 'remove'], { current: false, requiresReauth: true }).includes('switch'));
  ck('菜单:本地工作区只有切换 · 新窗口 · 复制', accountMenuItems(['copy', 'openWindow'], { current: false }).join() === 'switch,openWindow,copy');
}

console.log('# 5 v2:其他分类的行也是设置积木(#427 v2)');
{
  // 右栏不再有自画的「标签 + 值」「标签 + 按钮」「标签 + 开关」行:都换成 SettingsRow / SettingsActionRow / SettingsSwitchRow /
  // SettingsControlRow,标签列、右侧控件列、52 行高都由积木给。
  ck('ValueRow / ActionRow 已删除', !/function ValueRow|function ActionRow|<ValueRow|<ActionRow/.test(settings));
  ck('SettingsScreen 不再直接画 <Switch>(开关只在 SettingsSwitchRow 里)', !/<Switch\b/.test(settings));
  const kitRows = (body: string) => (body.match(/<Settings(Row|ActionRow|SwitchRow|ControlRow|ChoiceRow)\b/g) ?? []).length;
  const slice = (key: string) => { const a = settings.indexOf(`sectionsToRender.includes('${key}')`); const b = settings.indexOf('sectionsToRender.includes(', a + 10); return settings.slice(a, b > 0 ? b : settings.indexOf('</ScrollView>', a)); };
  for (const [key, min] of [['localHub', 8], ['notifications', 10], ['about', 5], ['appearance', 1]] as const) {
    ck(`${key}:至少 ${min} 个积木行`, kitRows(slice(key)) >= min, String(kitRows(slice(key))));
  }
  const voice = code(read('./VoiceSettingsSection.tsx'));
  ck('语音:识别模型是单选积木行(不再是大卡片单选)', voice.includes('<SettingsChoiceRow') && !/styles\.option\b/.test(voice));
  ck('语音:测试是 SettingsActionRow,按钮保留旧 id voice-test', /<SettingsActionRow[\s\S]*?buttonTestID="voice-test"/.test(voice));
  ck('右栏旧样式的行(快捷键 / 字体大小 / 登录设备)和积木同一套尺寸', /row: \{[^}]*paddingHorizontal: SETTINGS_ROW_PAD_X,[^}]*minHeight: settingsRowMinHeight\(\),/.test(settings) && /divider: \{ height: StyleSheet\.hairlineWidth, backgroundColor: colors\.border, marginLeft: SETTINGS_ROW_PAD_X \}/.test(settings));
  ck('积木:SettingsControlRow / SettingsActionRow 的控件都在右侧同一列(marginLeft auto)', /control: \{ marginLeft: 'auto'/.test(kit) && /styles\.control, styles\.actionButton/.test(kit));
  const list = settings.slice(settings.indexOf('const phoneList = ('), settings.indexOf('const listHeader = ('));
  ck('手机设置首页:每个分类一行 SettingsRow(带图标),分组 = SettingsGroup', /<SettingsGroup key=\{group\.title/.test(list) && /<SettingsRow\s+key=\{cat\.key\}[\s\S]*?icon=\{SETTINGS_CATEGORIES\.find/.test(list) && !/styles\.phoneRow\b/.test(list));
  // #4093 v3:两块整宽按钮合成一组两行;顶部账号换成身份卡;每个分类有自己的图标色。
  ck('手机设置首页:切换账号 / 退出登录 = 一组两行(主色 / 红色)', /<SettingsGroup testID="settings-group-session">/.test(list) && (list.match(/<SettingsRow centered tone="(accent|danger)"/g) ?? []).length === 2 && !/<SettingsButton/.test(list));
  ck('手机设置首页:账号 = 顶部身份卡', /<SettingsProfileCard\s+testID="settings-row-account"/.test(list));
  ck('手机设置首页:分类行带各自的图标色', /iconColor=\{PHONE_ICON_COLOR\[cat\.key\]\}/.test(list));
}

console.log('# 6 footer 在卡片下面:不许说「下面 / below」(那会指空)');
{
  // v2 重新分组后 通知诊断 的「把下面的信息复制给维护者」跑到了卡片下面(team-lead 2026-10-02)。指向卡片内容的话
  // 放 caption(标题下、卡片上);footer 里只能说「上面」或不带方向。取集:这几个文件里每个 footer={…} 用到的翻译键,两种语言都查。
  const files = ['./SettingsScreen.tsx', './VoiceSettingsSection.tsx', './SettingsPhonePages.tsx', './UserManagementPanel.tsx', './MicDeviceSetting.tsx', './SettingsEditPages.tsx', './LanguageSettings.tsx'];
  const keys = new Set<string>();
  for (const f of files) {
    for (const m of code(read(f)).matchAll(/footer=\{([^\n]*)/g)) for (const k of m[1].matchAll(/tr\('([\w.]+)'/g)) keys.add(k[1]);
  }
  ck(`取集:找到 footer 用到的翻译键(${keys.size} 个,含 settings.copy.193)`, keys.size >= 15 && keys.has('settings.copy.193'));
  const bad: string[] = [];
  for (const lang of ['zh', 'en'] as const) {
    setLanguagePreference(lang);
    for (const k of keys) if (/下面|下方|以下|below/i.test(t(k))) bad.push(`${lang}:${k}`);
  }
  setLanguagePreference('zh');
  ck('没有 footer 说「下面 / below」', bad.length === 0, bad.join(','));
  ck('通知诊断的说明是 caption(卡片上方)', /<SettingsGroup title=\{tr\('settings\.copy\.73'\)\} caption=\{tr\('settings\.copy\.74'\)\}/.test(settings));
  // 自检:把旧写法喂给同一个判据,必须判红。
  setLanguagePreference('zh');
  ck('判据自检:settings.copy.74 本身说「下面」(放 footer 会红)', /下面/.test(t('settings.copy.74')));
}

console.log(`\n${p}/${n} passed`);
if (p !== n) process.exit(1);
