import fs from 'node:fs';

const app = fs.readFileSync(new URL('../App.tsx', import.meta.url), 'utf8');

const frame = fs.readFileSync(new URL('./EntryGuide.tsx', import.meta.url), 'utf8');
const checks: Array<[string, boolean]> = [
  ['first run and login share one entry surface, without decorative glows (Vincent 2026-09-14: 简洁)', (app.match(/makeEntryStyles/g) || []).length >= 3 && !app.includes('entryStyles.glow')],
  ['first run keeps a single identity and a direct choice', (frame.match(/<BrandMark /g) || []).length === 1 && frame.includes('>ANet</Text>') && app.includes('你想怎么开始？') && !app.includes('开箱即用') && !app.includes('YOUR AI WORKSPACE')],
  ['remote login remains a distinct secondary action', app.includes('使用已有 Hub 登录') && frame.includes('globe-outline') && frame.includes("'entry-local' : 'entry-remote'")],
  ['login uses visible translated labels, independent of placeholders', ['Hub 地址', '用户名', '密码'].every(label =>
    app.split('\n').some(line => line.includes('<Text style={loginStyles.label}>') && line.includes(label)))],
  ['password visibility control is accessible', app.includes("passwordVisible ? '隐藏密码' : '显示密码'") && app.includes('secureTextEntry={!passwordVisible}')],
  ['login remains keyboard-safe and scrollable on compact screens', app.includes('<KeyboardAvoidingView') && app.includes('keyboardShouldPersistTaps="handled"')],
  ['first run remains scrollable in short compact windows', /testID="first-run-local-hub"[\s\S]*?<ScrollView/.test(app) && frame.includes('width < 520') && frame.includes('tight ? 18 : 28')],
  ['login failures remain announced and structurally classified', app.includes('testID={`login-error-${failKind}`}') && app.includes('accessibilityRole="alert"')],
  ['busy and disabled states remain explicit', app.includes('testID="login-busy"') && app.includes('disabled={!ready}') && app.includes('!!serverUrl.trim() && !!username.trim() && !!password && !busy') && app.includes('if (!ready) return;')],
];

for (const [name, ok] of checks) {
  if (!ok) throw new Error(`FAIL: ${name}`);
  console.log(`PASS: ${name}`);
}

console.log(`RESULT: ${checks.length}/${checks.length}`);
