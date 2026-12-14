// 密钥卡片的守护断言（#6230 R0 #88646）：值不进任何文案/无障碍标签，单层气泡 + 分段切源 + 透明底禁用态。
import { readFileSync } from 'node:fs';

let p = 0, t = 0;
const ck = (name: string, ok: boolean, extra?: unknown) => {
  t++;
  if (ok) { p++; console.log('✅', name); } else console.log('❌', name, extra === undefined ? '' : JSON.stringify(extra));
};

const card = readFileSync(new URL('./SecretRequestCard.tsx', import.meta.url), 'utf8');

ck('输入框是密码样式', /secureTextEntry/.test(card));
ck('卡片写明内容不进聊天且不笼统承诺进程读不到', card.includes('密钥值不会发到聊天里') && card.includes('不显示密钥值'));
ck('保存后保留单条已保存状态回落', /已保存。`/.test(card));
ck('提交按钮的可读标签只含 key', /accessibilityLabel=\{`保存 \$\{request\.key\}`\}/.test(card));
ck('值只在输入框与 onSave 参数里且零日志打印', /onSave\(/.test(card) && !/console\.(log|info|warn|error)/.test(card));
ck('testID 稳定（drive 用）', /secret-request-card/.test(card) && /-input`/.test(card) && /-submit`/.test(card));
ck('单层气泡无第二层底板，提供等宽分段切源（避免双主按钮打架）',
  card.includes('-tab-${seg.mode}') && card.includes("mode: 'manual'") && card.includes("mode: 'vault'") && !card.includes('minWidth: 280'));
ck('空态保存按钮为透明底次色禁用，聚焦单层 2px 焦环不叠默认环',
  card.includes("backgroundColor: saving") && card.includes("'transparent'") && card.includes('inset 0 0 0 2px'));
ck('变量名等宽展示，不再用中间省略截断', !/ellipsizeMode="middle"/.test(card) && /fontFamily:\s*MONO/.test(card));

console.log(`secret-request-card: ${p}/${t} passed`);
process.exit(p === t ? 0 : 1);
