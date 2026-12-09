// ck-style (self-executing; run by scripts/run-tests.mjs). Mobile composer footer: model + thinking-level pills.
// Pills sit in the text-box column ABOVE the input row (admin 2026-11-10: under「按住 说话」they were mis-tapped),
// the bottom safe area pads the input row, unknown variant
// shows the control's name while the accessibility label still says unknown.
import { strict as assert } from 'node:assert';
import fs from 'node:fs';
import { composerModelRowInset, composerShowsVariantControl, composerVariantLabel, composerVariantPillLabel } from './composer-model-label';
import { setLanguagePreference } from './i18n';

let n = 0;
const ck = (name: string, cond: boolean, extra = '') => {
  n += 1;
  assert.ok(cond, `${name}${extra ? ` — ${extra}` : ''}`);
  console.log(`PASS: ${name}`);
};

setLanguagePreference('zh');
ck('unknown variant pill names the control', composerVariantPillLabel(undefined) === '思考档位');
ck('unknown variant pill never shows a level', !['默认', '未知', 'high'].includes(composerVariantPillLabel(undefined)));
ck('a11y value for unknown stays explicit', composerVariantLabel(undefined) === '未知');
ck('explicit default pill', composerVariantPillLabel(null) === '默认');
ck('selected pill', composerVariantPillLabel('high') === 'high');
setLanguagePreference('en');
ck('english unknown pill', composerVariantPillLabel(undefined) === 'Thinking');
setLanguagePreference('zh');

ck('inset with left column lines up with the text box', JSON.stringify(composerModelRowInset(true, 40, 12, 8)) === JSON.stringify({ left: 60, right: 60 }));
ck('inset without left column', JSON.stringify(composerModelRowInset(false, 40, 12, 8)) === JSON.stringify({ left: 12, right: 60 }));

const chat = fs.readFileSync(new URL('./ChatScreen.tsx', import.meta.url), 'utf8').replace(/\r\n?/g, '\n');
const rowAt = chat.indexOf('testID="composer-model-row"');
const row = chat.slice(chat.lastIndexOf('<View', rowAt), chat.indexOf('<View style={[styles.inputRow,', rowAt));
const inputRow = chat.slice(chat.indexOf('<View style={[styles.inputRow,'), chat.indexOf('onLayout={event => setInputRowLocalTop'));
ck('found the mobile model row', rowAt > 0 && row.includes('composer-variant-entry'));
ck('model row sits above the input row', rowAt > 0 && rowAt < chat.indexOf('<View style={[styles.inputRow,'));
ck('input row carries the bottom safe-area inset', inputRow.includes('paddingBottom: spacing.sm + (plusMenuOpen ? 0 : composerInset)'));
ck('model row no longer carries the inset', !row.includes('composerInset'));
ck('footer aligns cleanly with composer horizontal edges (no stepped inset mismatch)', !row.includes('paddingLeft: modelRowInset.left') && chat.includes('composerModelRow: { flexDirection: \'row\', alignItems: \'center\', gap: spacing.xs, paddingHorizontal: spacing.md'));
ck('long model names truncate to one line', /numberOfLines=\{1\} ellipsizeMode="middle" testID="composer-model"/.test(row));
ck('mobile pill shows the placeholder label', row.includes('{composerVariantPillLabel(footerVariant)}'));
ck('a11y label keeps the explicit unknown', row.includes("t('chat.modelPicker.variantA11y', { value: composerVariantLabel(footerVariant) })"));
ck('behavior unchanged: model pill toggles, variant pill opens', row.includes('onPress={() => setModelSheetOpen(v => !v)}') && row.includes('onPress={() => setModelSheetOpen(true)}'));
const styles = chat.slice(chat.indexOf('  composerModelPill: {'), chat.indexOf('  headerIdentity: {'));
ck('model pill shrinks, variant pill does not', /composerModelPill: \{[^}]*flexShrink: 1, minWidth: 0/.test(styles) && /composerVariantPill: \{[^}]*flexShrink: 0/.test(styles));

// 思考档位按钮只在支持独立 modelVariant 的 runtime（OpenCode V2）下展示；
// antigravity-sdk/acp（模型 ID 自带 -low/-medium/-high/-xhigh）、grok-build-acp、claude-code 等隐藏，避免冲突。
ck('variant button hidden for antigravity-sdk / antigravity-acp', !composerShowsVariantControl({ runtime: 'antigravity-sdk' }) && !composerShowsVariantControl({ runtime: 'antigravity-acp' }));
ck('variant button hidden for grok-build-acp / claude-code / codex-sdk', !composerShowsVariantControl({ runtime: 'grok-build-acp' }) && !composerShowsVariantControl({ runtime: 'claude-code' }) && !composerShowsVariantControl({ runtime: 'codex-sdk' }));
ck('variant button hidden for agent-node:antigravity without runtime field', !composerShowsVariantControl({ agent: 'agent-node:antigravity' }));
ck('variant button hidden for opencode v1', !composerShowsVariantControl({ runtime: 'opencode-cli', generation: 'v1' }));
ck('variant button shown for opencode-cli / opencode-sdk', composerShowsVariantControl({ runtime: 'opencode-cli' }) && composerShowsVariantControl({ runtime: 'opencode-sdk' }));
ck('variant button shown for agent-node:opencode fallback', composerShowsVariantControl({ agent: 'agent-node:opencode' }));
ck('variant button shown whenever explicit variant readback exists', composerShowsVariantControl({ runtime: 'antigravity-sdk', variant: 'high' }) && composerShowsVariantControl({ variant: null }));
ck('ChatScreen gates both desktop and mobile variant pills with showVariantControl',
  chat.includes('const showVariantControl = composerShowsVariantControl(') && (chat.match(/\{showVariantControl \?/g)?.length ?? 0) === 2);

console.log(`${n}/${n} passed`);
process.exit(0);
