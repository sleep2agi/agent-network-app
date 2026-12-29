// #6990: 组织「成员」页右上角直达「新增账号 / 改密码」入口的权限门控、回调穿透与交互规范守护。
import { readFileSync } from 'node:fs';
import { setLanguagePreference, t } from './i18n';
import { agentOrgTranslations } from './i18n-agent-org';
import { canShowAccountsShortcut, resolveAccountsShortcut } from './org-dept-people-shortcut';

let pass = 0;
const fails: string[] = [];
const ck = (name: string, ok: boolean) => { if (ok) pass += 1; else fails.push(name); };

// 1. i18n bilingual copy exists and resolves under zh / en
const pair = agentOrgTranslations['agentOrg.people.openAccounts'];
ck('i18n key agentOrg.people.openAccounts has zh and en', Array.isArray(pair) && pair[0] === '新增账号 / 改密码' && pair[1] === 'Accounts & Password');
setLanguagePreference('zh');
ck('t() returns zh label for openAccounts', t('agentOrg.people.openAccounts') === '新增账号 / 改密码');
setLanguagePreference('en');
ck('t() returns en label for openAccounts', t('agentOrg.people.openAccounts') === 'Accounts & Password');
setLanguagePreference('system');

// 2. Runtime behavior: authorized + callback renders shortcut and invokes navigation to members view
let activeView: 'dept' | 'members' | 'chart' = 'dept';
const openAccounts = () => { activeView = 'members'; };
const authorized = resolveAccountsShortcut({ canManage: true, onOpenAccounts: openAccounts });
ck('authorized with callback shows shortcut', authorized.visible && authorized.labelKey === 'agentOrg.people.openAccounts');
if (authorized.visible) authorized.onPress();
ck('clicking shortcut callback switches view to members (UserManagementPanel)', activeView === 'members');

// 3. Runtime permission gate (fail-closed): unauthorized, omitted canManage, or missing callback hides shortcut
let leaked = false;
ck('canManage=false hides shortcut even when callback is passed',
  !canShowAccountsShortcut({ canManage: false, onOpenAccounts: () => { leaked = true; } })
  && !resolveAccountsShortcut({ canManage: false, onOpenAccounts: () => { leaked = true; } }).visible
  && !leaked);
ck('canManage=undefined hides shortcut fail-closed even when callback is passed',
  !canShowAccountsShortcut({ canManage: undefined, onOpenAccounts: () => { leaked = true; } })
  && !resolveAccountsShortcut({ onOpenAccounts: () => { leaked = true; } }).visible
  && !leaked);
ck('missing callback hides shortcut even when canManage=true',
  !canShowAccountsShortcut({ canManage: true, onOpenAccounts: undefined })
  && !resolveAccountsShortcut({ canManage: true }).visible);
ck('both omitted hides shortcut', !resolveAccountsShortcut({}).visible);

// 4. Component & wiring guards: AgentOrgScreen -> OrgWorkspace -> OrgDeptPeople
const agentOrg = readFileSync(new URL('./AgentOrgScreen.tsx', import.meta.url), 'utf8');
const orgWorkspace = readFileSync(new URL('./OrgWorkspace.tsx', import.meta.url), 'utf8');
const orgDeptPeople = readFileSync(new URL('./OrgDeptPeople.tsx', import.meta.url), 'utf8');

ck('AgentOrgScreen threads renderMembers-gated setView(members) callback into renderPeople',
  agentOrg.includes("people={p.fill && p.renderPeople && deptTab === 'people' ? p.renderPeople(focus ?? null, id => focusDept(id), p.renderMembers ? () => setView('members') : undefined) : null}"));
ck('OrgWorkspace preserves canManage gate when forwarding onOpenAccounts to OrgDeptPeople',
  orgWorkspace.includes('renderPeople={canManage && networkId ? (deptId, onSelect, onOpenAccounts) => <OrgDeptPeople key={scope} cfg={cfg} networkId={networkId} networkName={networkName} deptId={deptId} onSelect={onSelect} canManage={canManage} onOpenAccounts={canManage ? onOpenAccounts : undefined} /> : undefined}'));
ck('OrgDeptPeopleToolbar gates rendering on resolveAccountsShortcut and returns null when hidden',
  orgDeptPeople.includes('const shortcut = resolveAccountsShortcut(p);')
  && orgDeptPeople.includes('if (!shortcut.visible) return null;'));
ck('OrgDeptPeople button has >=44px hit target, theme tokens, and narrow-screen safe wrapping',
  orgDeptPeople.includes('testID="org-dept-people-open-accounts"')
  && orgDeptPeople.includes('minHeight: 44')
  && orgDeptPeople.includes('minWidth: 44')
  && orgDeptPeople.includes("flexWrap: 'wrap'")
  && orgDeptPeople.includes("maxWidth: '100%'")
  && orgDeptPeople.includes('colors.accent')
  && orgDeptPeople.includes('colors.card')
  && orgDeptPeople.includes('colors.border')
  && orgDeptPeople.includes('colors.rowHover'));

console.log(`org-dept-people-accounts-shortcut: ${pass}/${pass + fails.length} passed`);
if (fails.length) { console.error('FAILED:', fails.join(' | ')); process.exit(1); }
