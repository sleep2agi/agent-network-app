import { readFileSync } from 'node:fs';
import {
  CODEX_REJECT_ERROR_MAX_LEN,
  codexChangeStatus,
  codexEffortOptions,
  codexEffortsForModel,
  codexModelChoices,
  formatCodexChangeNotice,
  formatCodexRejectedError,
  isCodexModelPaletteRuntime,
  isCodexReasoningEffort,
  parseCodexModelEfforts,
} from './codex-reasoning-effort';
import { chatTranslations } from './i18n-chat';

let passed = 0, total = 0;
const ck = (name: string, ok: boolean, detail?: unknown) => {
  total++;
  if (ok) { passed++; console.log('✅', name); }
  else { console.error('❌', name, detail ?? ''); }
};

ck('extended effort tiers accepted', ['max', 'ultra', 'persistent'].every(v => isCodexReasoningEffort(v)));
ck('invalid effort rejected', !isCodexReasoningEffort('turbo') && !isCodexReasoningEffort(''));

ck('codex palette runtime matcher covers codex-app-server and codex-sdk',
  isCodexModelPaletteRuntime('codex-app-server')
  && isCodexModelPaletteRuntime('codex-app-server-sdk')
  && isCodexModelPaletteRuntime('codex-sdk')
  && !isCodexModelPaletteRuntime('claude-agent-sdk')
  && !isCodexModelPaletteRuntime('opencode-cli'));

const effortMap = parseCodexModelEfforts([
  'gpt-6.3-astra=low,medium,high,xhigh,max,ultra,persistent',
  'gpt-6.2-sol=low,high,max',
  'malformed-no-equals',
]);
ck('parses per-model effort tiers cleanly',
  JSON.stringify(effortMap['gpt-6.3-astra']) === JSON.stringify(['low', 'medium', 'high', 'xhigh', 'max', 'ultra', 'persistent'])
  && JSON.stringify(effortMap['gpt-6.2-sol']) === JSON.stringify(['low', 'high', 'max']));

ck('codexEffortsForModel returns reported tiers for matching model',
  JSON.stringify(codexEffortsForModel('gpt-6.3-astra', ['gpt-6.3-astra=low,high,max,ultra,persistent']))
    === JSON.stringify(['low', 'high', 'max', 'ultra', 'persistent']));

ck('codexEffortsForModel falls back to 6 legacy tiers when unreported',
  JSON.stringify(codexEffortsForModel('gpt-5.5', null))
    === JSON.stringify(['none', 'minimal', 'low', 'medium', 'high', 'xhigh']));

ck('codexModelChoices deduplicates and keeps current model visible',
  JSON.stringify(codexModelChoices(['gpt-6.3-astra', 'gpt-6.2-sol', 'gpt-6.3-astra'], 'gpt-custom'))
    === JSON.stringify(['gpt-custom', 'gpt-6.3-astra', 'gpt-6.2-sol']));

const tiers = effortMap['gpt-6.3-astra'];
const on = codexEffortOptions(tiers, 'persistent', 'max');
ck('persistent is a separate switch, never an extra chip',
  on.visible && on.on && on.resume === 'max' && !on.regular.includes('persistent'));
ck('ordinary models never offer unsupported persistent effort',
  !codexEffortOptions(effortMap['gpt-6.2-sol'], 'high').visible);
ck('legacy read-only persistent can be turned off to a valid tier',
  codexEffortOptions(['medium', 'high'], 'persistent', 'max').resume === 'medium');
ck('fall back to low on re-opening when available', codexEffortOptions(tiers, 'persistent').resume === 'low');
ck('do not guess a replacement when only persistent is available',
  !codexEffortOptions(['persistent'], 'persistent').resume);
ck('model slugs cannot select object prototype entries', codexEffortsForModel('constructor', []).length === 6);
const expected = { nodeId: 'a', revision: 5, target: { effort: 'persistent' as const }, hot: true, updateId: 'b' };
const last = { update_id: 'b', status: 'applied', terminal: true };
const view = { node_id: 'a', config_revision: 5, flags: { modelReasoningEffort: 'persistent' }, last_update: last };
ck('hot write acknowledged in same revision', codexChangeStatus(view, expected) === 'applied');
ck('restart must advance revision', codexChangeStatus(view, { ...expected, hot: false }) === 'pending'
  && codexChangeStatus({ ...view, config_revision: 6 }, { ...expected, hot: false }) === 'applied');
for (const [name, patch] of Object.entries({
  otherNode: { node_id: 'wrong' }, stale: { config_revision: 4 }, noFlags: { flags: {} },
  otherUpdate: { last_update: { ...last, update_id: 'x' } },
  pending: { last_update: { ...last, status: 'pending' } },
  nonterminal: { last_update: { ...last, terminal: false } },
})) ck('never infer success on ' + name, codexChangeStatus({ ...view, ...patch }, expected) === 'pending');
ck('readback detects rejection', codexChangeStatus({ ...view, last_update: { ...last, status: 'rejected' } }, expected) === 'rejected');
ck('newer unrelated change can refresh without claiming success', codexChangeStatus({
  ...view, config_revision: 6, last_update: { ...last, update_id: 'newer' },
}, expected) === 'superseded');
ck('model field is also required on a model switch', codexChangeStatus({ ...view, config_revision: 6, model: 'a' },
  { ...expected, target: { model: 'b' } }) === 'pending');

const paletteSrc = readFileSync(new URL('./ComposerModelPalette.tsx', import.meta.url), 'utf8');
ck('ComposerModelPalette renders Codex model + effort panel',
  paletteSrc.includes('model-palette-codex') && paletteSrc.includes('model-palette-codex-effort'));

const reasoningSrc = readFileSync(new URL('./NodeCodexReasoningSection.tsx', import.meta.url), 'utf8');
ck('NodeCodexReasoningSection enables hot apply when codex_hot_config_capable',
  reasoningSrc.includes('hotModel: codexHotCapable') && reasoningSrc.includes('codexEffortsForModel'));

// #7028: surface sanitized/truncated Hub last_update.error when rejected
ck('formatCodexRejectedError returns empty string for null/empty/whitespace',
  formatCodexRejectedError(null) === ''
  && formatCodexRejectedError(undefined) === ''
  && formatCodexRejectedError('   \n\t\r  ') === '');

ck('formatCodexRejectedError collapses newlines/control chars and masks URLs',
  formatCodexRejectedError('  unsupported\n\tlevel\u0000 from https://hub.example.com:9300/api/secret  ')
    === 'unsupported level from https://h.e****.com:9300/****');

const longRaw = '错'.repeat(CODEX_REJECT_ERROR_MAX_LEN + 25);
const truncated = formatCodexRejectedError(longRaw);
ck('formatCodexRejectedError truncates overlong errors cleanly within max length',
  Array.from(truncated).length === CODEX_REJECT_ERROR_MAX_LEN && truncated.endsWith('…'));

const noticeCopy = {
  notApplied: () => 'GENERIC_NOT_APPLIED',
  notAppliedWithReason: (reason: string) => `REASON:${reason}`,
  conflict: () => 'CONFLICT',
};
ck('formatCodexChangeNotice surfaces last_update.error when rejected',
  formatCodexChangeNotice('rejected', 'model gpt-9 does not support ultra', noticeCopy)
    === 'REASON:model gpt-9 does not support ultra');
ck('formatCodexChangeNotice falls back to generic copy when error is empty',
  formatCodexChangeNotice('rejected', '  \n ', noticeCopy) === 'GENERIC_NOT_APPLIED'
  && formatCodexChangeNotice('rejected', null, noticeCopy) === 'GENERIC_NOT_APPLIED');
ck('formatCodexChangeNotice keeps conflict copy on superseded even if error is set',
  formatCodexChangeNotice('superseded', 'ignored error', noticeCopy) === 'CONFLICT');

const reasonCopy = chatTranslations['chat.persist.notAppliedReason'];
ck('i18n defines zh/en chat.persist.notAppliedReason with {reason}',
  Array.isArray(reasonCopy) && reasonCopy[0].includes('{reason}') && reasonCopy[1].includes('{reason}'));

const composerChangeSrc = readFileSync(new URL('./use-codex-composer-change.ts', import.meta.url), 'utf8');
ck('use-codex-composer-change wires fresh.last_update?.error into formatCodexChangeNotice',
  composerChangeSrc.includes('formatCodexChangeNotice')
  && composerChangeSrc.includes('fresh.last_update?.error')
  && composerChangeSrc.includes("'chat.persist.notAppliedReason'")
  && composerChangeSrc.includes("'chat.persist.notApplied'"));

console.log(`codex catalog ui: ${passed}/${total} checks passed`);
if (passed !== total) process.exit(1);
