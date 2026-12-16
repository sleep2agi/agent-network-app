// agy 登录弹层：只在节点上报能力时出现；没有能力就保留「复制命令」那条路。
import { readFileSync } from 'node:fs';
import { agyLoginProblem, agyLoginSession } from './agy-login-model';
let p = 0, t = 0;
const ck = (n: string, ok: boolean) => { t++; if (ok) { p++; console.log('✅', n); } else console.log('❌', n); };

const detail = readFileSync(new URL('./NodeDetailScreen.tsx', import.meta.url), 'utf8');
const chat = readFileSync(new URL('./ChatScreen.tsx', import.meta.url), 'utf8');
const card = readFileSync(new URL('./AgyLoginCard.tsx', import.meta.url), 'utf8');
ck('只在 config_snapshot.agy_login_capable 为真时渲染', /agy_login_capable === true/.test(detail) && /<AgyLoginCard/.test(detail));
ck('能力缺失时不渲染（同一条件里没有兜底 true）', !/agy_login_capable \|\| true/.test(detail));
ck('走 hub 三个工具：start / submit / get_rules_file_result', /start_agy_login|startAgyLogin/.test(card) && /submitAgyLoginCode/.test(card) && /fetchAgyLoginResult/.test(card));
ck('弹层里有授权码输入与打开链接', /testID="agy-login-code"/.test(card) && /openExternal\(url\)/.test(card));
ck('提示码不经模型、不落日志', /不经过对话模型、不落日志/.test(card));
ck('登录成功后回调节点页刷新（onDone）', /onDone=\{\(\) => \{ void load\(\); \}\}/.test(detail));
ck('支持已登录态切换账号文案与受控一键拉起', /agy\.login\.switchTitle/.test(card) && /hideTrigger/.test(card) && /controlledOpen/.test(card));
ck('聊天「⋯」面板为具备能力的节点提供一键切号入口', /case 'agyLogin':/.test(chat) && /<AgyLoginCard/.test(chat));

const url = 'https://accounts.google.com/o/oauth2/auth?fixture=1';
const raw = { url, login_id: 'lab', expires_at: 123456 };
ck('读取节点登录链接、会话及过期时间', agyLoginSession('start', JSON.stringify(raw))?.expiresAt === 123456);
ck('拒绝畸形响应和非 Google 登录页', agyLoginSession('start', '{') === null &&
  agyLoginSession('start', { ...raw, url: 'https://accounts.google.com.example.org/' }) === null);
ck('旧 Hub alias 异常转换为升级提示，服务端细节不展示', agyLoginProblem('alias is not defined: fixture', 'submit') === 'agy.login.upgrade' &&
  agyLoginProblem('unknown: fixture', 'submit') === 'agy.login.submitFailed');
ck('过期、无效授权码与超时提示区分', agyLoginProblem('agy login submit failed: expired', 'submit') === 'agy.login.expired' &&
  agyLoginProblem('agy login submit failed: invalid_code', 'submit') === 'agy.login.invalid' &&
  agyLoginProblem('timeout', 'start') === 'agy.login.timeout');
ck('授权码默认遮盖并禁用自动填充', /secureTextEntry/.test(card) && /autoComplete="off"/.test(card));
console.log(`agy-login-card: ${p}/${t} passed`);
process.exit(p === t ? 0 : 1);
