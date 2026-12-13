import { readFileSync } from 'node:fs';
import {
  codexEffortsForModel,
  codexModelChoices,
  isCodexModelPaletteRuntime,
  isCodexReasoningEffort,
  parseCodexModelEfforts,
} from './codex-reasoning-effort';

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

const paletteSrc = readFileSync(new URL('./ComposerModelPalette.tsx', import.meta.url), 'utf8');
ck('ComposerModelPalette renders Codex model + effort panel',
  paletteSrc.includes('model-palette-codex') && paletteSrc.includes('model-palette-codex-effort'));

const reasoningSrc = readFileSync(new URL('./NodeCodexReasoningSection.tsx', import.meta.url), 'utf8');
ck('NodeCodexReasoningSection enables hot apply when codex_hot_config_capable',
  reasoningSrc.includes('hotModel: codexHotCapable') && reasoningSrc.includes('codexEffortsForModel'));

console.log(`codex catalog ui: ${passed}/${total} checks passed`);
if (passed !== total) process.exit(1);
