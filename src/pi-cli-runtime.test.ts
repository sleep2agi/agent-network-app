// Pi Coding Agent (`pi-cli`) 客户端运行时识别、品牌展示、创建向导与就绪探测契约单测
import { readFileSync } from 'node:fs';
import type { HostSupervisorDaemon } from './api';
import { buildCreateNodeSpec, wizardParamsFor } from './create-node-request';
import { wizardSteps } from './create-node-steps';
import { buildDaemonOverview, RUNTIME_GUIDE } from './daemon-overview';
import { filterHostPickerRows, buildHostPickerRows, readyHostCounts } from './host-supervisor-picker-model';
import { setLanguagePreference, t } from './i18n';
import './i18n-daemon';
import {
  classifyRuntimesForDaemon,
  pickRecommendedRuntime,
  QUICK_CREATE_RUNTIMES,
  resolveQuickCreatePrimaryAction,
  suggestDefaultNodeName,
} from './local-quick-create';
import { checkNodeName } from './node-name';
import { RUNTIME_MODEL_SUGGESTIONS, suggestedModels } from './runtime-catalog';
import {
  formatNodeIdentitySubline,
  formatRuntimeBrandLabel,
  resolveRuntimeBrand,
  runtimeBrandMeta,
  runtimeBrandTooltip,
} from './runtime-brand';
import { unavailableGuidanceFor } from './runtime-install-model';
import { readinessFor } from './runtime-readiness';
import { runtimeSupportEntries } from './runtime-support';
import { unavailableAiCommand } from './unavailable-ai-reason';

let passed = 0;
let total = 0;
function ck(name: string, ok: boolean, detail?: unknown) {
  total++;
  if (ok) {
    passed++;
    console.log(`PASS: ${name}`);
  } else {
    console.error(`FAIL: ${name}`, detail ?? '');
  }
}

// 1. Runtime brand recognition (aliases + negative guards)
ck('resolveRuntimeBrand recognizes pi-cli, pi, pi-coding-agent (case-insensitive)',
  resolveRuntimeBrand('pi-cli') === 'pi'
  && resolveRuntimeBrand('pi') === 'pi'
  && resolveRuntimeBrand('pi-coding-agent') === 'pi'
  && resolveRuntimeBrand('PI-CLI') === 'pi'
  && resolveRuntimeBrand('pi · v0.73.1') === 'pi');

ck('resolveRuntimeBrand does not false-match unrelated substrings containing pi',
  resolveRuntimeBrand('api') === null
  && resolveRuntimeBrand('copilot') === null
  && resolveRuntimeBrand('rapid-runner') === null
  && resolveRuntimeBrand('custom-runner-v1') === null);

ck('runtimeBrandMeta(pi) provides Pi label and valid light/dark hex colors', (() => {
  const m = runtimeBrandMeta('pi' as any);
  return !!m && m.brand === 'pi' && m.label === 'Pi'
    && /^#[0-9a-fA-F]{6}$/.test(m.colorLight)
    && /^#[0-9a-fA-F]{6}$/.test(m.colorDark);
})());

ck('formatRuntimeBrandLabel, formatNodeIdentitySubline, and tooltip format Pi cleanly',
  formatRuntimeBrandLabel('pi-cli') === 'Pi'
  && formatRuntimeBrandLabel('pi') === 'Pi'
  && formatRuntimeBrandLabel('pi-coding-agent') === 'Pi'
  && formatNodeIdentitySubline({ runtime: 'pi-cli', model: 'anthropic/claude-sonnet-4' }).text === 'Pi · anthropic/claude-sonnet-4'
  && runtimeBrandTooltip('pi-cli') === 'Pi (pi-cli)'
  && runtimeBrandTooltip('pi') === 'Pi');

// 2. RuntimeLogo & UI wiring guards
{
  const logo = readFileSync(new URL('./RuntimeLogo.tsx', import.meta.url), 'utf8');
  const picker = readFileSync(new URL('./HostSupervisorPickerScreen.tsx', import.meta.url), 'utf8');
  const studioTopo = readFileSync(new URL('./StudioTopologyCanvas.tsx', import.meta.url), 'utf8');
  const studioScreen = readFileSync(new URL('./StudioScreen.tsx', import.meta.url), 'utf8');
  const supportScreen = readFileSync(new URL('./RuntimeSupportScreen.tsx', import.meta.url), 'utf8');
  const wizard = readFileSync(new URL('./CreateNodeWizardScreen.tsx', import.meta.url), 'utf8');
  const funnel = readFileSync(new URL('./onboarding-funnel.ts', import.meta.url), 'utf8');

  ck('RuntimeLogo renders an SVG mark for pi', logo.includes("case 'pi':"));
  ck('HostSupervisorPickerScreen includes pi in BRAND_ORDER', /BRAND_ORDER[\s\S]*?'pi'/.test(picker));
  ck('StudioTopologyCanvas & StudioScreen format member runtime via formatRuntimeBrandLabel',
    studioTopo.includes('formatRuntimeBrandLabel(node.member.runtime)')
    && studioScreen.includes('formatRuntimeBrandLabel(node.member.runtime)'));
  ck('RuntimeSupportScreen formats extra runtime titles via formatRuntimeBrandLabel',
    supportScreen.includes('formatRuntimeBrandLabel(entry.id)'));
  ck('CreateNodeWizardScreen registers pi-cli in RUNTIMES with label Pi',
    /id:\s*'pi-cli',\s*label:\s*'Pi'/.test(wizard));
  ck('onboarding-funnel registers pi-cli runtime', funnel.includes("'pi-cli'"));
}

// 3. Host picker filter & ready counts include Pi
{
  const piDaemon: HostSupervisorDaemon = {
    daemon_node_id: 'd_pi_1',
    alias: 'pi-box',
    hostname: 'pi.local',
    online: true,
    can_create_nodes: true,
    runtimes_supported: ['pi-cli'],
    runtime_readiness: {
      'pi-cli': { ok: true, state: 'ready', cli: 'found', version: '0.73.1' },
    },
  };
  const rows = buildHostPickerRows([piDaemon], Date.now(), {});
  const counts = readyHostCounts(rows);
  ck('host picker surfaces pi in readyBrands, counts, and filter',
    rows[0]?.readyBrands.includes('pi' as any) === true
    && counts.get('pi' as any) === 1
    && filterHostPickerRows(rows, 'Pi').length === 1
    && filterHostPickerRows(rows, '', 'pi' as any).length === 1);
}

// 4. Create wizard catalog, steps, and create_node payload passthrough
ck('runtime-catalog registers pi-cli and accepts pi / pi-coding-agent aliases',
  Array.isArray(RUNTIME_MODEL_SUGGESTIONS['pi-cli'])
  && RUNTIME_MODEL_SUGGESTIONS['pi-cli'].length === 0
  && suggestedModels('pi-cli').length === 0
  && suggestedModels('pi').length === 0
  && suggestedModels('pi-coding-agent').length === 0);

ck('wizardParamsFor and wizardSteps for pi-cli skip empty model/params steps',
  wizardParamsFor('pi-cli').length === 0
  && JSON.stringify(wizardSteps('pi-cli', [])) === JSON.stringify(['name', 'runtime', 'confirm']));

{
  const spec = buildCreateNodeSpec({
    name: 'Pi助手1',
    runtimeId: 'pi-cli',
    model: '',
    runtimeModels: [],
    permissionMode: 'default',
    maxTurns: '',
    budget: '',
    workdirField: { workdir: '/srv/pi-1' },
  });
  ck('buildCreateNodeSpec emits clean pi-cli payload without empty model or flags',
    spec.name === 'Pi助手1'
    && spec.runtime === 'pi-cli'
    && spec.workdir === '/srv/pi-1'
    && !('model' in spec)
    && !('flags' in spec));
}

// 5. Quick create + readiness + missing_cli install hint + legacy daemon compatibility
ck('QUICK_CREATE_RUNTIMES includes pi-cli and suggests valid Pi助手1 default name',
  QUICK_CREATE_RUNTIMES.some(r => r.id === 'pi-cli' && r.label === 'Pi')
  && suggestDefaultNodeName('pi-cli', []) === 'Pi助手1'
  && checkNodeName(suggestDefaultNodeName('pi-cli', [])).ok);

ck('unavailableAiCommand returns npm i -g @mariozechner/pi-coding-agent for missing_cli and pi for not_logged_in',
  unavailableAiCommand('pi-cli', 'missing_cli') === 'npm i -g @mariozechner/pi-coding-agent'
  && unavailableAiCommand('pi', 'missing_cli') === 'npm i -g @mariozechner/pi-coding-agent'
  && unavailableAiCommand('pi-coding-agent', 'missing_cli') === 'npm i -g @mariozechner/pi-coding-agent'
  && unavailableAiCommand('pi-cli', 'not_logged_in') === 'pi');

{
  const missingDaemon: HostSupervisorDaemon = {
    daemon_node_id: 'd_missing',
    alias: 'box-no-pi',
    online: true,
    can_create_nodes: true,
    runtimes_supported: ['pi-cli'],
    runtime_readiness: {
      'pi-cli': { ok: false, state: 'missing_cli', cli: 'missing', reason: '未找到 pi 命令，请运行 npm i -g @mariozechner/pi-coding-agent' },
    },
  };
  const rMissing = readinessFor(missingDaemon, 'pi-cli');
  const guide = unavailableGuidanceFor({
    runtimeId: 'pi-cli',
    state: 'missing_cli',
    supported: true,
    daemon: missingDaemon,
    auth: { allowed: false },
  });
  const classifiedMissing = classifyRuntimesForDaemon(missingDaemon);
  const recovery = resolveQuickCreatePrimaryAction({ classified: classifiedMissing, daemon: missingDaemon });
  ck('missing_cli surfaces install hint npm i -g @mariozechner/pi-coding-agent in wizard & quick-create',
    rMissing.state === 'missing_cli'
    && !rMissing.selectable
    && guide.command === 'npm i -g @mariozechner/pi-coding-agent'
    && recovery.kind === 'install'
    && recovery.steps.some(s => s.runtimeId === 'pi-cli' && s.command === 'npm i -g @mariozechner/pi-coding-agent'));

  // Legacy daemon without runtime_readiness & without pi-cli in runtimes_supported
  const legacyNoReadiness: HostSupervisorDaemon = {
    daemon_node_id: 'd_old_1',
    alias: 'old-box',
    online: true,
    can_create_nodes: true,
  };
  const rLegacy = readinessFor(legacyNoReadiness, 'pi-cli');
  const legacyPartialReadiness: HostSupervisorDaemon = {
    daemon_node_id: 'd_old_2',
    alias: 'old-box-2',
    online: true,
    can_create_nodes: true,
    runtimes_supported: ['codex-app-server'],
    runtime_readiness: {
      'codex-app-server': { ok: true, state: 'ready', cli: 'found' },
    },
  };
  const rOmitted = readinessFor(legacyPartialReadiness, 'pi-cli');
  const classifiedOld = classifyRuntimesForDaemon(legacyPartialReadiness);
  const piOldRow = classifiedOld.find(r => r.def.id === 'pi-cli');
  ck('legacy daemon without runtime_readiness or without pi-cli entry degrades gracefully without error',
    !rLegacy.measured && rLegacy.selectable
    && rOmitted.measured && rOmitted.state === 'unknown' && rOmitted.selectable
    && piOldRow?.supported === false
    && pickRecommendedRuntime(classifiedOld)?.def.id === 'codex-app-server');
}

// 6. Daemon overview guide, bilingual i18n, and runtime-support extra entry
ck('daemon-overview RUNTIME_GUIDE includes pi-cli install & login commands',
  RUNTIME_GUIDE['pi-cli']?.install === 'npm i -g @mariozechner/pi-coding-agent'
  && RUNTIME_GUIDE['pi-cli']?.login === 'pi');

{
  setLanguagePreference('zh');
  const zh = t('daemon.overview.runtime.pi-cli');
  setLanguagePreference('en');
  const en = t('daemon.overview.runtime.pi-cli');
  setLanguagePreference('system');
  ck('daemon.overview.runtime.pi-cli has distinct non-key zh and en translations',
    zh !== 'daemon.overview.runtime.pi-cli'
    && en !== 'daemon.overview.runtime.pi-cli'
    && zh.includes('Pi')
    && en.includes('Pi'));

  const overview = buildDaemonOverview({
    nowMs: Date.parse('2026-12-29T09:00:00Z'),
    hostsLoaded: true,
    sessions: [],
    alias: 'daemon-pi',
    nodeId: 'node_d_pi',
    supervisor: {
      daemon_node_id: 'node_d_pi',
      alias: 'daemon-pi',
      hostname: 'pi-host',
      online: true,
      can_create_nodes: true,
      runtimes_supported: ['pi-cli'],
      runtime_readiness: {
        'pi-cli': { ok: false, state: 'missing_cli', cli: 'missing', reason: 'pi not found' },
      },
    },
    listing: 'listed',
    daemonVersion: '2.5.0',
    localScan: null,
    scanned: false,
  });
  const piGap = overview.gaps.find(g => g.id === 'pi-cli');
  ck('daemon overview emits copy-install gap with npm i -g @mariozechner/pi-coding-agent when pi-cli missing',
    piGap?.primary === 'copy-install'
    && piGap?.command === 'npm i -g @mariozechner/pi-coding-agent');

  const supportRows = runtimeSupportEntries({
    kind: 'daemon',
    daemon: {
      runtimes_supported: ['pi-cli'],
      runtime_readiness: { 'pi-cli': { ok: true, state: 'ready', version: '0.73.1' } },
    },
  });
  ck('runtime-support dynamically exposes pi-cli host badge when daemon reports it',
    supportRows.some(r => r.id === 'pi-cli' && r.hostBadge === 'ready'));
}

console.log(`\n${passed}/${total} passed`);
if (passed !== total) process.exit(1);
