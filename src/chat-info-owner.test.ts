// #7052 —— 「聊天信息」首屏紧邻「所属部门」的「人类负责人」快捷入口与弹窗选择器单测。
// @ts-expect-error app tsconfig 不带 node 类型(其余读源码的 ck 测试同样处理);运行时由 bun 提供。
import { readFileSync } from 'node:fs';
import { chatInfoGroups, chatInfoRowVisual } from './chat-info-model';
import { chatTranslations } from './i18n-chat';

let p = 0, t = 0;
const ck = (name: string, ok: boolean, detail?: unknown) => {
  t++;
  if (ok) { p++; console.log(`✓ ${name}`); }
  else { console.log(`✗ ${name}${detail === undefined ? '' : ` (${JSON.stringify(detail)})`}`); }
};

const base = {
  alias: 'a1',
  canOpenNode: true,
  hasRulesTarget: false,
  skillsCapable: false,
  secretsCapable: false,
};

// 1) Row placement: immediately after department in top card
{
  const groups = chatInfoGroups({
    ...base,
    department: { label: 'ANet / 客户端团队' },
    owner: { label: '小华', editable: true },
    codexLogin: { state: 'logged_in', account: 'a***@x.com', detail: '已登录' },
  });
  const head = groups[0] ?? [];
  const deptIdx = head.findIndex(r => r.key === 'department');
  const ownerIdx = head.findIndex(r => r.key === 'owner');
  const ownerRow = head[ownerIdx];
  ck('「人类负责人」行紧邻「所属部门」之后且位于账号行之前',
    deptIdx === 1 && ownerIdx === 2 && head[3]?.key === 'codexLogin',
    head.map(r => r.key));
  ck('可编辑态「人类负责人」行显示名称且不标 readonly（带右箭头）',
    ownerRow?.kind === 'link' && ownerRow.detail === '小华' && ownerRow.readonly !== true);
}

// 2) Unassigned + saved note
{
  const groups = chatInfoGroups({
    ...base,
    department: { label: '未归属' },
    owner: { label: '未指定', editable: true, note: '已保存' },
  });
  const row = (groups[0] ?? []).find(r => r.key === 'owner');
  ck('未指定时展示「未指定」且透传保存反馈 note',
    row?.detail === '未指定' && row?.note === '已保存' && row?.readonly !== true);
}

// 3) Read-only state (old Hub without node_owner_assign or non-admin member)
{
  const groups = chatInfoGroups({
    ...base,
    department: { label: 'ANet / 客户端团队', editable: false },
    owner: { label: 'Vansin', editable: false },
  });
  const row = (groups[0] ?? []).find(r => r.key === 'owner');
  ck('只读态（旧 Hub 或普通成员）设置 readonly=true 隐藏右箭头并保持简洁文案',
    row?.detail === 'Vansin' && row?.readonly === true);
}

// 4) Omitted owner produces no row (legacy callers unaffected)
{
  const groups = chatInfoGroups({ ...base, department: { label: '未归属' } });
  ck('未传 owner 时不强行造行（向后兼容）', !(groups[0] ?? []).some(r => r.key === 'owner'));
}

// 5) Visual icon & i18n
{
  const vis = chatInfoRowVisual('owner');
  ck('owner 行使用与 department 一致的 accent 线性图标样式',
    vis.icon === 'person-outline' && vis.tone === 'accent', vis);
  const tr = (chatTranslations as Record<string, readonly [string, string]>)['chat.info.owner'];
  ck('i18n-chat 定义中英文 chat.info.owner',
    Array.isArray(tr) && tr[0] === '人类负责人' && tr[1] === 'Human owner', tr);
}

// 6) Source wiring contracts (normalize CRLF for Windows checkouts)
{
  const normalizeEol = (raw: string) => raw.replace(/\r\n?/g, '\n');
  const rawScreen = readFileSync(new URL('./ChatScreen.tsx', import.meta.url), 'utf8');
  const screen = normalizeEol(rawScreen);
  const modal = normalizeEol(readFileSync(new URL('./NodeOwnerPickerModal.tsx', import.meta.url), 'utf8'));
  const ownerCaseRe = /case 'owner':[\s\S]{0,160}if \(!ownerInfo\?\.editable\) return;[\s\S]{0,360}setOwnerPickerOpen\(true\)/;

  ck('ChatScreen 复用 supportsNodeOwnerAssign / canAssignNodeOwner / resolveCurrentOwnerDisplay 并在 infoGroups 中传入 owner',
    screen.includes('supportsNodeOwnerAssign')
    && screen.includes('canAssignNodeOwner')
    && screen.includes('resolveCurrentOwnerDisplay')
    && /owner:\s*ownerInfo\s*\?/.test(screen));
  ck('ChatScreen 处理 case \'owner\' 且只读态不弹选择器（兼容 LF 与 Windows CRLF）',
    ownerCaseRe.test(screen)
    && ownerCaseRe.test(normalizeEol(screen.replace(/\n/g, '\r\n'))));
  ck('ChatScreen 挂载 NodeOwnerPickerModal 并在保存后立即同步 ownerUserId 与「已保存」提示',
    screen.includes('<NodeOwnerPickerModal')
    && screen.includes("t('nodePerm.simple.saved')")
    && /suppressDismiss=\{[^}]*ownerPickerOpen/.test(screen));
  ck('NodeOwnerPickerModal 使用 DialogFrame、过滤非只读成员、支持搜索与清除负责人',
    modal.includes('DialogFrame')
    && modal.includes('fetchNetworkMembers')
    && modal.includes('assignableOwnerMembers')
    && modal.includes('filterOwnerChoices')
    && modal.includes('NODE_OWNER_SEARCH_THRESHOLD')
    && modal.includes('putNodeOwner')
    && modal.includes('ownerAssignErrorText')
    && modal.includes('testID="node-owner-modal-clear"'));
}

console.log(`\nchat info owner: ${p}/${t} passed`);
process.exit(p === t ? 0 : 1);
