// ck-style (self-executing; run by scripts/run-tests.mjs). Mobile composer footer: model + thinking-level pills.
// Pills sit in the text-box column ABOVE the input row (admin 2026-11-10: under「按住 说话」they were mis-tapped),
// the bottom safe area pads the input row, unknown variant
// shows the control's name while the accessibility label still says unknown.
import { strict as assert } from 'node:assert';
import fs from 'node:fs';
import {
  composerModelRowInset,
  composerModelShortLabel,
  composerShowsVariantControl,
  composerVariantLabel,
  composerVariantPillA11y,
  composerVariantPillHasChevron,
  composerVariantPillLabel,
  composerVariantPillText,
} from './composer-model-label';
import { setLanguagePreference } from './i18n';

let n = 0;
const ck = (name: string, cond: boolean, extra = '') => {
  n += 1;
  assert.ok(cond, `${name}${extra ? ` — ${extra}` : ''}`);
  console.log(`PASS: ${name}`);
};

setLanguagePreference('zh');
ck('unknown variant pill uses fixed prefix + 未获取', composerVariantPillLabel(undefined) === '思考 · 未获取');
ck('unknown variant pill never shows a level', !['默认', '未知', 'high', '思考 · 默认'].includes(composerVariantPillLabel(undefined)));
ck('a11y value for unknown stays explicit', composerVariantLabel(undefined) === '未知');
ck('explicit default pill uses fixed prefix + 默认', composerVariantPillLabel(null) === '思考 · 默认');
ck('selected high pill uses fixed prefix + 高', composerVariantPillLabel('high') === '思考 · 高');
ck('all six levels + unknown enum map accurately',
  composerVariantPillText({ kind: 'loading' }) === '思考 · 读取中'
  && composerVariantPillText({ kind: 'value', value: 'none' }) === '思考 · 无'
  && composerVariantPillText({ kind: 'value', value: 'low' }) === '思考 · 低'
  && composerVariantPillText({ kind: 'value', value: 'medium' }) === '思考 · 中'
  && composerVariantPillText({ kind: 'value', value: 'high' }) === '思考 · 高'
  && composerVariantPillText({ kind: 'value', value: 'xhigh' }) === '思考 · 超高'
  && composerVariantPillText({ kind: 'value', value: 'max' }) === '思考 · 极高'
  && composerVariantPillText({ kind: 'value', value: 'turbo_x' }) === '思考 · turbo_x'
  && composerVariantPillText({ kind: 'unfetched' }) === '思考 · 未获取'
  && composerVariantPillText({ kind: 'unavailable' }) === '思考 · 不可用');
ck('unavailable hides chevron while other states show chevron',
  !composerVariantPillHasChevron({ kind: 'unavailable' })
  && composerVariantPillHasChevron({ kind: 'unfetched' })
  && composerVariantPillHasChevron({ kind: 'value', value: null }));
ck('short model label strips only recognized first provider segment',
  composerModelShortLabel('openai/gpt-6.3-astra') === 'gpt-6.3-astra'
  && composerModelShortLabel('openrouter/anthropic/claude-sonnet-4.5:free') === 'anthropic/claude-sonnet-4.5:free'
  && composerModelShortLabel('custom-org/v2/my-model') === 'custom-org/v2/my-model'
  && composerModelShortLabel('custom-org/v2/my-model', new Set(['custom-org'])) === 'v2/my-model');
ck('a11y text carries readOnly / pending / stale / unfetched / unavailable semantics',
  composerVariantPillA11y({ kind: 'value', value: 'high', pending: true }).includes('等待节点确认')
  && composerVariantPillA11y({ kind: 'value', value: null, readOnly: true }).includes('只读')
  && composerVariantPillA11y({ kind: 'value', value: 'high', stale: true }).includes('上次读取')
  && composerVariantPillA11y({ kind: 'unfetched' }).includes('未获取')
  && composerVariantPillA11y({ kind: 'unavailable' }).includes('不可用'));
setLanguagePreference('en');
ck('english unknown pill', composerVariantPillLabel(undefined) === 'Thinking · Not loaded');
ck('english default pill', composerVariantPillLabel(null) === 'Thinking · Default');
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
ck('footer aligns cleanly with 12px horizontal padding and 8px gap (#6159)',
  !row.includes('paddingLeft: modelRowInset.left')
  && chat.includes("composerModelRow: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm, paddingHorizontal: spacing.md, marginTop: spacing.xs, marginBottom: spacing.sm }"));
ck('long model names truncate to one line', /numberOfLines=\{1\} ellipsizeMode="middle" testID="composer-model"/.test(row));
ck('mobile variant pill renders fixed-prefix variant state', row.includes('{composerVariantPillText(variantPillState)}'));
ck('a11y label uses composerVariantPillA11y', row.includes('composerVariantPillA11y(variantPillState)'));
ck('model pill toggles model palette and variant pill opens standalone variant picker',
  row.includes('onPress={toggleModelPalette}') && row.includes('onPress={openVariantPicker}'));
const styles = chat.slice(chat.indexOf('  composerModelTouch: {'), chat.indexOf('  headerIdentity: {'));
ck('model pill shrinks, variant pill does not, outer touch targets >=44x44',
  /composerModelTouch: \{[^}]*minHeight: 44, minWidth: 44[^}]*flexShrink: 1/.test(styles)
  && /composerVariantTouch: \{[^}]*minHeight: 44, minWidth: 44[^}]*flexShrink: 0/.test(styles)
  && /composerModelPill: \{[^}]*flexShrink: 1, minWidth: 0/.test(styles)
  && /composerVariantPill: \{[^}]*flexShrink: 0/.test(styles));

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
