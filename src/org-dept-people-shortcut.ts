// Pure gate & descriptor for the「新增账号 / 改密码」shortcut on Organization → People (#6990).
export type AccountsShortcutInput = {
  canManage?: boolean;
  onOpenAccounts?: () => void;
};

export type AccountsShortcutModel =
  | { visible: false }
  | { visible: true; labelKey: 'agentOrg.people.openAccounts'; onPress: () => void };

export function canShowAccountsShortcut(input: AccountsShortcutInput): boolean {
  return input.canManage !== false && typeof input.onOpenAccounts === 'function';
}

export function resolveAccountsShortcut(input: AccountsShortcutInput): AccountsShortcutModel {
  if (!canShowAccountsShortcut(input)) return { visible: false };
  return { visible: true, labelKey: 'agentOrg.people.openAccounts', onPress: input.onOpenAccounts! };
}
