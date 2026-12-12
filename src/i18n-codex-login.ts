import { registerTranslations } from './i18n';

// #6138 (父卡 #6131 PR 3) — 节点详情 Codex 脱敏账号卡与单节点 Device Code 登录弹窗。
export const codexLoginTranslations = {
  'codex.card.title': ['Codex 账号', 'Codex account'],
  'codex.state.logged_in': ['已登录', 'Signed in'],
  'codex.state.expired': ['已过期', 'Expired'],
  'codex.state.needs_login': ['需要登录', 'Sign-in required'],
  'codex.account.none': ['尚未绑定 Codex 登录账号', 'No Codex account signed in'],
  'codex.account.expiredHint': ['登录态已过期，请重新登录以恢复工作', 'Session expired — sign in again to resume'],
  'codex.account.upgradeHint': ['升级节点版本后支持在此一键登录', 'Upgrade agent-node to sign in from here'],
  'codex.action.login': ['登录', 'Sign in'],
  'codex.action.relogin': ['重新登录', 'Sign in again'],
  'codex.action.switch': ['切换账号', 'Switch account'],
  'codex.modal.title': ['Codex 设备码登录', 'Codex Device Sign-In'],
  'codex.modal.switchTitle': ['切换 Codex 账号', 'Switch Codex Account'],
  'codex.modal.starting': ['正在向节点请求设备验证码…', 'Requesting device code from node…'],
  'codex.modal.instruction': ['复制下方验证码并打开 OpenAI 官方授权页完成登录。', 'Copy the code below and open the official OpenAI verification page to finish signing in.'],
  'codex.modal.copyCode': ['复制验证码', 'Copy code'],
  'codex.modal.copied': ['已复制', 'Copied'],
  'codex.modal.openUrl': ['打开 OpenAI 授权页', 'Open OpenAI verification page'],
  'codex.modal.waiting': ['等待在浏览器完成授权…', 'Waiting for authorization in browser…'],
  'codex.modal.expiresIn': ['验证码有效期剩余 {time}', 'Code expires in {time}'],
  'codex.modal.success': ['登录成功，正在刷新节点状态…', 'Signed in — refreshing node status…'],
  'codex.modal.successAccount': ['已登录：{account}', 'Signed in as {account}'],
  'codex.modal.cancel': ['取消', 'Cancel'],
  'codex.modal.close': ['关闭', 'Close'],
  'codex.modal.retry': ['重试', 'Retry'],
  'codex.error.invalidChallenge': ['节点返回的授权信息未通过安全校验，已中止', 'Verification data failed security validation and was blocked'],
  'codex.error.expired': ['验证码已过期，请点击重试重新获取', 'Device code expired — tap Retry to generate a new one'],
  'codex.error.forbidden': ['当前账号无权为此节点发起登录', 'You do not have permission to sign in this node'],
  'codex.error.unsupported': ['当前 Hub 或节点暂不支持远程设备码登录', 'Remote device sign-in is not supported by this Hub or node'],
  'codex.error.failed': ['登录未能完成：{reason}', 'Sign-in failed: {reason}'],
} as const;

registerTranslations(codexLoginTranslations);
