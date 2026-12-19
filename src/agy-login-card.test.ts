// agy 登录弹层：只在节点上报能力时出现；没有能力就保留「复制命令」那条路。
import { readFileSync } from 'node:fs';
import { AGY_TERMINAL_LOGIN, agyLoginConfirmed, agyLoginProblem, agyLoginRecovery, agyLoginSession, currentAgyLoginTarget } from './agy-login-model';
let p = 0, t = 0;
const ck = (n: string, ok: boolean) => { t++; if (ok) { p++; console.log('✅', n); } else console.log('❌', n); };

const detail = readFileSync(new URL('./NodeDetailScreen.tsx', import.meta.url), 'utf8');
const chat = readFileSync(new URL('./ChatScreen.tsx', import.meta.url), 'utf8');
const card = readFileSync(new URL('./AgyLoginCard.tsx', import.meta.url), 'utf8');
const scope = {};
const target = { scope, nodeId: 'original' };
ck('未主动打开或已关闭时，能力恢复也不自动发起登录', currentAgyLoginTarget(null, scope, 'original') === null);
ck('回前台读数缺一帧仍绑定原节点', currentAgyLoginTarget(target, scope, null) === target);
ck('相同节点刷新保留登录', currentAgyLoginTarget(target, scope, 'original') === target);
ck('同名异节点、切换身份时不转移旧授权', !currentAgyLoginTarget(target, scope, 'replacement')
  && !currentAgyLoginTarget(target, {}, 'original') && !currentAgyLoginTarget(target, {}, null));
ck('旧 Hub 的别名登录不会变成另一个节点的请求', !currentAgyLoginTarget({ scope, nodeId: null }, scope, 'new'));
ck('确认凭据、Hub、账户、网络与会话共同界定授权范围',
  card.includes('[cfg.serverUrl, cfg.profileId, cfg.username, cfg.token, cfg.networkId, alias]'));
ck('只在 config_snapshot.agy_login_capable 为真时渲染', /agy_login_capable === true/.test(detail) && /<AgyLoginCard/.test(detail));
ck('能力缺失时不渲染（同一条件里没有兜底 true）', !/agy_login_capable \|\| true/.test(detail));
ck('走 hub 三个工具：start / submit / get_rules_file_result', /start_agy_login|startAgyLogin/.test(card) && /submitAgyLoginCode/.test(card) && /fetchAgyLoginResult/.test(card));
ck('弹层里有授权码输入与打开链接', /testID="agy-login-code"/.test(card) && /openExternal\(url\)/.test(card));
ck('提示码不经模型、不落日志', /不经过对话模型、不落日志/.test(card));
ck('登录成功后回调节点页刷新（onDone）', /onDone=\{\(\) => \{\s*if \(agySnapshot\) setAgySwitch\([^;]+;\s*void load\(\);\s*\}\}/.test(detail));
ck('支持已登录态切换账号文案与受控一键拉起', /agy\.login\.switchTitle/.test(card) && /hideTrigger/.test(card) && /controlledOpen/.test(card));
ck('聊天「⋯」面板为具备能力的节点提供一键切号入口', /case 'agyLogin':/.test(chat) && /<AgyLoginCard/.test(chat));

const url = 'https://accounts.google.com/o/oauth2/auth?fixture=1';
const ack = { ok: true, status: 'done', op: 'agy_login_submit', request_id: 'confirm', error: null };
ck('仅认可本次提交的成功回执，兼容不回传标识的旧 Hub', agyLoginConfirmed('confirm', ack)
  && agyLoginConfirmed('confirm', { status: 'done' }) && !agyLoginConfirmed(undefined, ack)
  && !agyLoginConfirmed('other', ack) && !agyLoginConfirmed('confirm', { ...ack, op: 'agy_login_start' }));
ck('在途、超时、异常或矛盾回执均不报登录成功', ['pending', 'in_progress', 'timeout', 'failed']
  .every(status => !agyLoginConfirmed('confirm', { ...ack, status }))
  && !agyLoginConfirmed('confirm', { ...ack, ok: false })
  && !agyLoginConfirmed('confirm', { ...ack, error: 'invalid_code' }));
const raw = { url, login_id: 'lab', expires_at: 123456 };
ck('读取节点登录链接、会话及过期时间', agyLoginSession('start', JSON.stringify(raw))?.expiresAt === 123456);
ck('拒绝畸形响应和非 Google 登录页', agyLoginSession('start', '{') === null &&
  agyLoginSession('start', { ...raw, url: 'https://accounts.google.com.example.org/' }) === null);
ck('旧 Hub alias 异常转换为升级提示，服务端细节不展示', agyLoginProblem('alias is not defined: fixture', 'submit') === 'agy.login.upgrade' &&
  agyLoginProblem('unknown: fixture', 'submit') === 'agy.login.submitFailed');
ck('过期、无效授权码与超时提示区分', agyLoginProblem('agy login submit failed: expired', 'submit') === 'agy.login.expired' &&
  agyLoginProblem('agy login submit failed: invalid_code', 'submit') === 'agy.login.invalid' &&
  agyLoginProblem('timeout', 'start') === 'agy.login.timeout');
const action = (message: string, stage: 'start' | 'submit' | 'confirm') => agyLoginRecovery(agyLoginProblem(message, stage));
ck('只在提交尚未入队时报 alias 缺失才确定需升级 Hub', action('ReferenceError: alias is not defined', 'submit') === 'hub' &&
  agyLoginProblem('alias is not defined', 'start') === 'agy.login.startFailed' &&
  action('alias is not defined', 'confirm') === 'check');
ck('工具缺失、HTTP 404、响应不兼容不武断要求升级', ['unknown tool', 'HTTP 404', '当前 Hub 不支持节点规则文件，请先升级 Hub',
  '当前 Hub 未返回兼容的响应'].every(error => agyLoginProblem(error, 'start') === 'agy.login.unavailable'));
ck('授权不足不提供终端命令或重试', ['HTTP 401', 'HTTP 403', 'permission_denied', 'cross_network_node', 'rules_write_not_granted']
  .every(error => action(error, 'start') === 'permission'));
ck('过期或无效才换链接', ['expired', 'login_request_not_found', 'invalid_code', 'invalid_login_code_payload']
  .every(error => action(error, 'submit') === 'renew'));
ck('离线、取链接超时可重试，提交后结果不明先核对状态', agyLoginProblem('node_offline', 'start') === 'agy.login.offline' &&
  agyLoginProblem('Hub 10 秒内没有返回完整响应', 'start') === 'agy.login.timeout' &&
  action('timeout', 'start') === 'retry' && action('timeout', 'submit') === 'check' &&
  action('timeout', 'confirm') === 'check' && action('request_in_flight', 'start') === 'check');
ck('终端命令固定，不拼接内容或身份', AGY_TERMINAL_LOGIN === 'agy login --no-browser');
ck('授权码默认遮盖并禁用自动填充', /secureTextEntry/.test(card) && /autoComplete="off"/.test(card));
console.log(`agy-login-card: ${p}/${t} passed`);
process.exit(p === t ? 0 : 1);
