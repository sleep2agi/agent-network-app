import { registerTranslations } from './i18n';

// 数字员工个人名片（#6140）。中文在前、英文在后，与仓内其它 i18n 表一致。
export const profileCardTranslations: Record<string, readonly [string, string]> = {
  'profileCard.open': ['查看 {{name}} 的名片', "Open {{name}}'s card"],
  'profileCard.close': ['关闭', 'Close'],
  'profileCard.copy': ['复制', 'Copy'],
  'profileCard.copied': ['已复制', 'Copied'],
  'profileCard.asset': ['绑定资产', 'Bound asset'],
  'profileCard.humanSponsor': ['人类主管', 'Human sponsor'],
  'profileCard.performance': ['绩效复盘', 'Performance'],
  'profileCard.fpy': ['一次通过率', 'First-pass yield'],
  'profileCard.audit': ['独立抽检', 'Audit'],
  'profileCard.weekly': ['周五复盘', 'Weekly review'],
  'profileCard.duties': ['岗位职责', 'Responsibilities'],
  'profileCard.mission': ['使命', 'Mission'],
  'profileCard.dos': ['做什么', 'What they do'],
  'profileCard.donts': ['不做什么', 'What they do not do'],
  'profileCard.contract': ['契约', 'Contract'],
  'profileCard.redline': ['红线', 'Red lines'],
  'profileCard.okrs': ['OKR', 'OKRs'],
  'profileCard.viewRules': ['查看原始 AGENTS.md', 'View raw AGENTS.md'],
  'profileCard.message': ['发消息', 'Message'],
  'profileCard.degradedNoProfile': ['该节点还没有受管的岗位资料，仅显示基础信息', 'This node has no managed profile yet; showing basic info only'],
  'profileCard.degradedNotFound': ['没有取到岗位资料，仅显示基础信息', 'Profile data is unavailable; showing basic info only'],
};

registerTranslations(profileCardTranslations);

export default profileCardTranslations;
