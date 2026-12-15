// #5924 项 1(admin 2026-12-01「手机端没有看到密钥的设置」):手机 / 平板「服务器 → 操作」进密钥授权、密钥库,并能一层层返回。
import { readFileSync } from 'node:fs';
import { navActiveKey, navChromeFor, serverLeafBackTarget } from './nav-chrome';

let p = 0, t = 0;
const ck = (n: string, c: boolean) => { t++; if (c) { p++; console.log(`PASS: ${n}`); } else console.log(`FAIL: ${n}`); };
const read = (rel: string) => readFileSync(new URL(rel, import.meta.url), 'utf8').replace(/\r\n?/g, '\n');

for (const s of ['hubEnv', 'hubTokens', 'hubProviders']) {
  ck(`phone: ${s} is a leaf`, navChromeFor('phone', s) === 'none');
  ck(`two-pane: ${s} keeps the rail, 服务器 lit`, navChromeFor('twoPane', s) === 'rail' && navActiveKey(s) === 'server');
}
for (const s of ['hubEnv', 'hubTokens', 'hubProviders', 'logs', 'serverDaemon']) ck(`back from ${s} → server`, serverLeafBackTarget({ name: s })?.name === 'server');
const settings = { name: 'settings' };
for (const name of ['hubEnv', 'hubTokens', 'hubProviders']) {
  ck(`settings → ${name} → settings`, serverLeafBackTarget({ name, back: settings }) === settings);
}
for (const back of [settings, undefined]) {
  const grant = { name: 'hubEnv', back };
  ck('vault restores the original grant page', serverLeafBackTarget({ name: 'hubTokens', back: grant }) === grant);
  ck('grant page remembers the root', serverLeafBackTarget(grant)?.name === (back?.name ?? 'server'));
}
const caller = { name: 'chat', alias: 'demo', networkId: 'demo-net' };
ck('provider opened from chat restores alias and network', serverLeafBackTarget({ name: 'hubProviders', back: caller }) === caller);
for (const s of ['server', 'agents', 'chat', 'settings', 'wizard']) ck(`${s} is not a server leaf`, serverLeafBackTarget({ name: s }) === null);

const app = read('../App.tsx');
const start = app.indexOf('testID="nav-shell"'), end = app.indexOf('function DesktopWorkspace(');
const shell = app.slice(start, end), desk = app.slice(end);
ck('collection: both shells found', start > 0 && end > start && desk.length > 1000);
const server = shell.match(/<ServerScreen\b[\s\S]*?\/>/)?.[0] ?? '';
ck('server page opens both pages', server.includes("onOpenSecrets={() => setScreen({ name: 'hubEnv' })}") && server.includes("onOpenTokens={() => setScreen({ name: 'hubTokens' })}"));
const env = shell.match(/<HubSecretsPane\b.*\/>/)?.[0] ?? '', vault = shell.match(/<HubTokenManagementScreen\b.*\/>/)?.[0] ?? '';
ck('phone-only settings shortcuts preserve the entry screen', shell.includes("onOpenHubTool={layout === 'phone' ? name => setScreen({ name, back: screen }) : undefined}") && !desk.includes('onOpenHubTool='));
ck('密钥授权: 添加密钥 remembers where it came from', env.includes("setScreen({ name: 'hubTokens', back: screen })"));
ck('the three headers share the server back resolver', [env, vault, shell.match(/<HubProviderManagementScreen\b.*\/>/)?.[0] ?? ''].every(el => el.includes('onBack={backFromHubTool}')) && app.includes('const backFromHubTool = () => setScreen(serverLeafBackTarget<Screen>(screen)'));
const sysBack = app.slice(app.indexOf("addEventListener('hardwareBackPress'"), app.indexOf('return () => sub.remove();'));
ck('system back uses the same rule', /const serverBack = serverLeafBackTarget<Screen>\(screen\);\s*if \(serverBack\) \{\s*setScreen\(serverBack\);\s*return true;/.test(sysBack));
ck('desktop: neither page gets a back arrow or the server tiles', !/<HubSecretsPane\b[^>]*onBack/.test(desk) && !/<HubTokenManagementScreen\b[^>]*onBack/.test(desk) && !/onOpenSecrets=/.test(desk));
for (const f of ['./HubSecretsPane.tsx', './HubTokenManagementScreen.tsx']) {
  const s = read(f);
  ck(`${f}: back arrow only with onBack; taps work with the keyboard open`, /\{onBack \? <Pressable testID=\{PANE_BACK_TEST_ID\}/.test(s) && s.includes('keyboardShouldPersistTaps="handled" automaticallyAdjustKeyboardInsets'));
}
const screen = read('./ServerScreen.tsx');
ck('tiles wired', screen.includes('onPress: onOpenSecrets') && screen.includes('onPress: onOpenTokens'));

console.log(`${p}/${t} passed`);
process.exit(p === t ? 0 : 1);
