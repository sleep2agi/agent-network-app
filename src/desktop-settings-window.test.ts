// 桌面设置单独开窗口。ck 风格，自执行。run: bun src/desktop-settings-window.test.ts
import { readFileSync } from 'node:fs';
import {
  SETTINGS_SESSION_EVENT,
  SETTINGS_WINDOW_LABEL,
  requestedSettingsCategory,
  requestedSettingsWindow,
  sameSessionSnapshot,
  settingsWindowUrl,
  shouldApplySessionEvent,
} from './desktop-settings-window';

let p = 0, t = 0;
const ck = (name: string, cond: boolean) => { t++; if (cond) { p++; console.log(`PASS: ${name}`); } else console.log(`FAIL: ${name}`); };
const read = (f: string) => readFileSync(f, 'utf8').replace(/\r\n?/g, '\n');

ck('地址只在 settings=1 时算设置窗', requestedSettingsWindow('?settings=1') && !requestedSettingsWindow('?chat=a'));
ck('分类写进地址，认不出的丢掉', settingsWindowUrl('voice') === '/?settings=1&category=voice' && settingsWindowUrl('nope') === '/?settings=1');
ck('从地址读回分类', requestedSettingsCategory('?settings=1&category=voice') === 'voice' && requestedSettingsCategory('?settings=1&category=nope') === null);
ck('窗口标签是固定的 settings', SETTINGS_WINDOW_LABEL === 'settings');
ck('会话事件名稳定', SETTINGS_SESSION_EVENT === 'anet-session-changed');

// #6803: bidirectional session sync loop guards
const snapA = { profileId: 'p1', serverUrl: 'https://hub.example.com', token: 'tok_1', networkId: 'net_1' };
const snapA2 = { profileId: 'p1', serverUrl: 'https://hub.example.com', token: 'tok_1', networkId: 'net_1' };
const snapTokenChanged = { ...snapA, token: 'tok_2' };
const snapNetChanged = { ...snapA, networkId: 'net_2' };
ck('相同会话快照短路防自激', sameSessionSnapshot(snapA, snapA2) && sameSessionSnapshot(null, undefined));
ck('令牌或网络变化必须识别为不同会话', !sameSessionSnapshot(snapA, snapTokenChanged) && !sameSessionSnapshot(snapA, snapNetChanged) && !sameSessionSnapshot(snapA, null));
ck('忽略本窗口发出的会话事件，接收另一侧窗口或旧格式事件',
  !shouldApplySessionEvent('settings', { source: 'settings' })
  && !shouldApplySessionEvent('main', { source: 'main' })
  && shouldApplySessionEvent('settings', { source: 'main' })
  && shouldApplySessionEvent('main', { source: 'settings' })
  && shouldApplySessionEvent('settings', undefined));

const app = read('App.tsx');
const winMod = read('src/desktop-settings-window.ts');
const caps = JSON.parse(read('src-tauri/capabilities/default.json')) as { windows: string[] };
ck('主窗口的设置按钮打开独立窗口，没有桌面壳才留在主窗口', app.includes('void openSettingsWindow().then(opened => { if (!opened) setScreen({ name: \'settings\' }); })') && !app.includes("onPress={() => setScreen({ name: DESKTOP_SETTINGS_TAB.key })}"));
ck('⌘, 也走独立窗口', app.includes("action.screen === 'settings'") && app.includes('void openSettingsWindow()'));
ck('桌面「去设置语音」把分类交给新窗口', app.includes("void openSettingsWindow('voice')"));
ck('设置窗只画设置页', app.includes('testID="dedicated-settings-window"') && app.includes('<SettingsScreen'));
ck('能力表放行这个窗口', caps.windows.includes('settings'));
ck('#6803: 主窗口与独立设置窗双向监听 SETTINGS_SESSION_EVENT 并过滤来源与相等短路',
  app.includes('if (!trayWindow && !settingsWindow) return;')
  && app.includes('if (!shouldApplySessionEvent(myLabel, event.payload)) return;')
  && app.includes('if (sameSessionSnapshot(cfgRef.current, next)) return;'));
ck('#6803: 复用已有设置窗唤醒时同步派发 SETTINGS_SESSION_EVENT',
  winMod.includes("await emit(SETTINGS_SESSION_EVENT, { source: 'main' });"));

console.log(`\ndesktop-settings-window: ${p}/${t} passed`);
if (p !== t) process.exit(1);
