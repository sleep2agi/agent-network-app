// 0.2.83 设置页「左栏分类 + 右栏行式选项 + 搜索」的纯模型。
import { readFileSync } from 'fs';
import { SETTINGS_CATEGORIES, activeCategoryKey, filterSettings, rememberSettingsCategory, rememberSettingsScroll, rememberedSettingsView, resetSettingsViewMemory, rowMatches, visibleRowKeys } from './settings-model';

let p = 0, t = 0;
const ck = (n: string, c: boolean) => { t++; if (c) { p++; console.log(`  ✓ ${n}`); } else console.log(`  ✗ ${n}`); };
const norm = (f: string) => readFileSync(new URL(f, import.meta.url), 'utf-8').replace(/\r\n?/g, '\n');

for (const q of ['文件存储', 'S3', 'OSS', 'ModelScope']) {
  const hit = (storage?: boolean) => visibleRowKeys(q, filterSettings(q, { storage, users: true }))?.has('account.storage');
  ck(`存储搜索仅按当前网络的中转管理权限显示 · ${q}`, !!hit(true) && !hit() && !hit(false));
}

// —— 结构:每类非空、键不重复、图标都给了 ——
{
  const keys = SETTINGS_CATEGORIES.map((c) => c.key);
  ck('分类键不重复', new Set(keys).size === keys.length);
  ck('每个分类至少一行', SETTINGS_CATEGORIES.every((c) => c.rows.length > 0));
  ck('每个分类都有图标名', SETTINGS_CATEGORIES.every((c) => typeof c.icon === 'string' && c.icon.length > 0));
  for (const c of SETTINGS_CATEGORIES) {
    const rk = c.rows.map((r) => r.key);
    ck(`「${c.label}」行键不重复`, new Set(rk).size === rk.length);
  }
  ck('本地 Hub 是条件分类(没装本地工作区就不出现)', SETTINGS_CATEGORIES.find((c) => c.key === 'localHub')?.conditional === true);
}

// —— 搜索:按标签与关键词,跨分类 ——
{
  const all = filterSettings('', { localHub: true, users: true });
  ck('空查询 = 全部分类', all.length === SETTINGS_CATEGORIES.length);
  const noLocal = filterSettings('', {});
  ck('本地 Hub 未装 → 该类不出现', !noLocal.some((c) => c.key === 'localHub'));
  // 2026-11-14「组织与权限」:人人有这个入口(部门与 Agent);成员管理那几行只给管理员(adminOnly)。
  const memberOrg = noLocal.find(c => c.key === 'users');
  ck('普通成员也有「组织与权限」入口,但只有「部门与 Agent」一行', !!memberOrg && JSON.stringify(memberOrg.rows.map(r => r.key)) === JSON.stringify(['org']));
  const adminOrg = filterSettings('', { users: true }).find(c => c.key === 'users');
  ck('管理员多出成员管理与新建用户两行', JSON.stringify(adminOrg?.rows.map(r => r.key)) === JSON.stringify(['org', 'members', 'newUser']));
  ck('不再有独立的「Agent 组织架构」分类', !SETTINGS_CATEGORIES.some(c => (c.key as string) === 'agentTeams'));
  ck('组织入口支持英文搜索', filterSettings('organization', {}).some(c => c.key === 'users'));
  ck('组织架构 / department / owner / 旧名 都能搜到入口', ['组织架构', 'department', 'owner', '部门', 'Agent 组织架构'].every(q => filterSettings(q, {}).some(c => c.key === 'users')));
  ck('普通成员搜「新建用户」搜不到(adminOnly 行不漏给非管理员)', !filterSettings('新建用户', {}).some(c => c.key === 'users'));
  ck('管理员搜「用户管理」(旧名)仍能找到成员行', filterSettings('用户管理', { users: true }).find(c => c.key === 'users')?.rows.some(r => r.key === 'members') === true);

  const r = filterSettings('提示音', { localHub: true });
  ck('搜「提示音」只剩通知类', r.length === 1 && r[0].key === 'notifications');
  ck('且只剩那一行', r[0].rows.length === 1 && r[0].rows[0].key === 'sound');

  for (const q of ['模型显示', '隐藏模型', '模型名称', '模型标识', '隐私', '演示', 'model', 'model display', 'hide model', 'privacy', 'Show model info']) {
    ck(`外观能搜到模型显示: ${q}`, visibleRowKeys(q, filterSettings(q, {}))?.has('appearance.modelDisplay') === true);
  }
  const kw = filterSettings('dark', { localHub: true });
  ck('英文关键词也能搜到主题', kw.length === 1 && kw[0].key === 'appearance' && kw[0].rows[0].key === 'theme');

  const multi = filterSettings('版本', { localHub: true });
  ck('「版本」跨两个分类命中(本地 Hub 版本 + 关于·版本)', multi.map((c) => c.key).sort().join(',') === 'about,localHub');

  ck('大小写/首尾空格不影响', filterSettings('  UPDATE ', {}).some((c) => c.key === 'about'));
  ck('没命中 → 空数组', filterSettings('这个词肯定没有', { localHub: true }).length === 0);
  ck('rowMatches 空查询恒真', rowMatches({ key: 'x', label: 'y' }, ''));
}

// —— 可见行键与选中分类的切换 ——
{
  ck('不在搜索时 visibleRowKeys 为 null(全显示)', visibleRowKeys('', filterSettings('', {})) === null);
  const f = filterSettings('提示音', { localHub: true });
  const keys = visibleRowKeys('提示音', f);
  ck('搜索中 visibleRowKeys 只含命中行', keys !== null && keys.size === 1 && keys.has('notifications.sound'));

  ck('当前分类仍有命中 → 保持', activeCategoryKey('notifications', f) === 'notifications');
  ck('当前分类没命中 → 切到第一个有命中的', activeCategoryKey('account', f) === 'notifications');
  ck('什么都没命中 → 保持原选中', activeCategoryKey('about', []) === 'about');
}

// —— 契约:SettingsScreen 真的用了这套模型 + 两栏布局 ——
{
  const src = norm('./SettingsScreen.tsx');
  ck('SettingsScreen 从模型取分类与筛选', src.includes("from './settings-model'") && src.includes('filterSettings('));
  ck('左栏(分类列表)', src.includes('testID="settings-sidebar"'));
  ck('右栏(内容面板)', src.includes('testID="settings-pane"'));
  ck('搜索框', src.includes("accessibilityLabel={tr('settings.copy.3')}"));
  ck('桌面:组织与权限一页,两页签挂部门与 Agent / 成员', src.includes("sectionsToRender.includes('users') ? (") && src.includes('<OrgAccessPage') && src.includes('<AgentOrgScreen cfg={cfg} networkId={me.networkId || cfg.networkId} phone={false} canManageStructure={usersAvailable} fullWidth title={tr(\'agentOrg.settingsTitle\')} />') && src.replace(/\s+/g, ' ').includes('renderMembers={() => <UserManagementPanel key={orgAccessScope} cfg={cfg} me={authMe} networkId={me.networkId} onChangePassword={canChangePassword ?'));
  ck('手机:组织与权限页签挂部门与 Agent / 成员', src.includes('renderAgentOrg: () => <AgentOrgScreen cfg={cfg} networkId={me.networkId || cfg.networkId} phone canManageStructure={usersAvailable} />') && norm('./SettingsPhonePages.tsx').includes('<OrgAccessPage phone canManageMembers={ctx.usersAvailable} scope={ctx.orgAccessScope} detailOpen={!!detail} renderOrg={ctx.renderAgentOrg} renderMembers={() => ctx.renderUsers(detail)} />'));
  ck('手机列表行仍会打开子页', src.includes('onPress={() => openPage(cat.key)}'));
  const org = norm('./AgentOrgScreen.tsx');
  ck('组织页换账号和网络时重挂', org.includes('key={JSON.stringify([p.cfg.serverUrl, p.cfg.profileId, p.cfg.username, p.cfg.token, p.networkId])}') && org.includes('testID="agent-org-page"') && !org.includes('return null'));
  ck('关闭按钮(仅传了 onClose 时)', src.includes("accessibilityLabel={tr('settings.copy.2')}"));
  ck('分类按钮按模型渲染并翻译', src.includes("accessibilityLabel={tr('settings.copy.178', { v0: settingsText(cat.label) })}"));
  ck('右栏标题 = 当前分类名', src.includes('<Text style={styles.paneTitle}>'));
  ck('删除本地工作区放在单独的危险区', src.includes('testID="settings-danger-zone"'));
  // 开关统一走 AppSwitch（一处定颜色）；它里面才是原生 Switch。
  ck('提示音 / 免打扰用真正的开关', src.includes('<SettingsSwitchRow') && norm('./settings-kit.tsx').includes('<AppSwitch')
    && norm('./AppSwitch.tsx').includes('<Switch'));
}

// 0.2.87:切主题整棵重挂后,设置分类与滚动位置要从模块级记忆恢复(不回到「账号」)。
{
  const m = { rememberSettingsCategory, rememberSettingsScroll, rememberedSettingsView, resetSettingsViewMemory };
  m.resetSettingsViewMemory();
  ck('默认记忆 = 账号、顶部', m.rememberedSettingsView().category === 'account' && m.rememberedSettingsView().scrollY === 0);
  m.rememberSettingsCategory('appearance');
  ck('选了外观后记忆为外观', m.rememberedSettingsView().category === 'appearance');
  m.rememberSettingsScroll(240.6);
  ck('记住右栏滚动位置(取整)', m.rememberedSettingsView().scrollY === 241);
  m.rememberSettingsCategory('appearance');
  ck('再点同一分类不清滚动位置', m.rememberedSettingsView().scrollY === 241);
  m.rememberSettingsCategory('notifications');
  ck('换分类把滚动位置归零', m.rememberedSettingsView().category === 'notifications' && m.rememberedSettingsView().scrollY === 0);
  m.rememberSettingsScroll(-5); ck('负数滚动位置按 0 记', m.rememberedSettingsView().scrollY === 0);
  m.rememberSettingsScroll(Number.NaN); ck('非数字滚动位置按 0 记', m.rememberedSettingsView().scrollY === 0);
  const ret = m.rememberedSettingsView(); (ret as { category: string }).category = 'about';
  ck('返回的是副本,外部改不到记忆', m.rememberedSettingsView().category === 'notifications');
  m.resetSettingsViewMemory();
  const src = norm('./SettingsScreen.tsx');
  ck('SettingsScreen 用记忆初始化分类(不是写死 account)', src.includes('useState<SettingsCategoryKey>(() => rememberedSettingsView().category)') && !src.includes("useState<SettingsCategoryKey>('account')"));
  ck('切分类写入记忆', /const setCategory = \(key: SettingsCategoryKey\) => \{ rememberSettingsCategory\(key\);/.test(src));
  ck('右栏滚动写入记忆并在挂载时恢复', src.includes('onScroll={e => rememberSettingsScroll(e.nativeEvent.contentOffset.y)}') && src.includes('paneScrollRef.current?.scrollTo({ y: scrollY, animated: false })'));
  ck('桌面换主题时在绘制前恢复原滚动位置', /useLayoutEffect\(\(\) => \{\s*const \{ scrollY \} = rememberedSettingsView\(\);/.test(src)
    && /if \(Platform.OS === 'web'\) \{\s*restore\(\);\s*return;\s*\}/.test(src));
  ck('原生端离开设置页后清理待执行的滚动恢复', src.includes('return () => cancelAnimationFrame(frame)'));
}

console.log(`${p}/${t} passed`);
process.exit(p === t ? 0 : 1);
