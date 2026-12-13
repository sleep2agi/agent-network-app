// 0.2.83:macOS 深色主题下顶部拖动区是白的。两层修法各自钉住:组件订阅主题、窗口底色跟主题。
import { readFileSync } from 'fs';
import { WINDOW_BACKGROUND, hexToRgb, windowBackgroundFor } from './window-background';

let p = 0, t = 0;
const ck = (n: string, c: boolean) => { t++; if (c) { p++; console.log(`  ✓ ${n}`); } else console.log(`  ✗ ${n}`); };
const norm = (f: string) => readFileSync(new URL(f, import.meta.url), 'utf-8').replace(/\r\n?/g, '\n');

// —— 纯函数 ——
ck('默认（warm-glow）dark → 暖光深色地面', windowBackgroundFor('dark') === '#141210');
ck('默认（warm-glow）light → 暖光浅色地面', windowBackgroundFor('light') === '#faf6f0');
ck('neutral dark → 中性深色地面', windowBackgroundFor('dark', 'neutral') === '#111113');
ck('neutral light → 中性浅色地面', windowBackgroundFor('light', 'neutral') === '#f6f7f9');
ck('hex → rgb', JSON.stringify(hexToRgb('#111113')) === '[17,17,19]');
ck('非法 hex 回落到深色(宁黑勿白)', JSON.stringify(hexToRgb('white')) === '[17,17,19]');

// —— 底色表与 theme.ts 调色板逐字一致(改一处必须改另一处) ——
{
  const theme = norm('./theme.ts');
  const dark = /const DARK = \{\s*bg: '([^']+)'/.exec(theme)?.[1];
  const light = /const LIGHT: typeof DARK = \{\s*bg: '([^']+)'/.exec(theme)?.[1];
  ck('WINDOW_BACKGROUND.dark == DARK.bg', !!dark && WINDOW_BACKGROUND.dark === dark);
  ck('WINDOW_BACKGROUND.light == LIGHT.bg', !!light && WINDOW_BACKGROUND.light === light);
}

// —— 窗口静态底色:默认主题是深色,窗口在 webview 画出来之前也不能是白的 ——
{
  const conf = JSON.parse(norm('../src-tauri/tauri.conf.json'));
  const main = conf.app.windows[0];
  ck('tauri.conf 主窗口 backgroundColor = 深色地面', main.backgroundColor === WINDOW_BACKGROUND.dark);
  const caps = JSON.parse(norm('../src-tauri/capabilities/default.json'));
  ck('capability 允许运行时改窗口底色', (caps.permissions as string[]).includes('core:window:allow-set-background-color'));
}

// —— 顶部两条(mac 拖动区 / Windows 标题栏)挂在 AppRoot 外面,必须自己订阅主题 ——
{
  const mac = norm('./mac-title-strip.tsx');
  ck('MacTitleStrip 订阅主题(否则主题翻了它不重画)', mac.includes('useSyncExternalStore(onThemeChange, themeMode, themeMode)'));
  // 2026-11-19 起拖动带透明，底下是最外层的整窗渐变（window-glow-root.tsx）；仍不允许写死颜色字面量。
  ck('MacTitleStrip 透明、不写死颜色（底由整窗渐变提供）', mac.includes("backgroundColor: 'transparent'") && !/backgroundColor:\s*'#/.test(mac));
  const win = norm('./win-title-bar.tsx');
  ck('WinTitleBar 订阅主题', win.includes('useSyncExternalStore(onThemeChange, themeMode, themeMode)'));
  // 2026-11-24 起 Windows 标题栏与 MacTitleStrip 一致透明，底由最外层整窗渐变提供；仍不允许写死颜色字面量。
  ck('WinTitleBar 透明、不写死颜色（底由整窗渐变提供）', win.includes("backgroundColor: 'transparent'") && !/backgroundColor:\s*'#/.test(win));
  const app = norm('../App.tsx');
  ck('主题变化时同步窗口底色', app.includes('applyWindowBackground('));
}

console.log(`${p}/${t} passed`);
process.exit(p === t ? 0 : 1);
