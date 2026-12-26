import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { mock } from 'bun:test';
import { createElement as h } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { setLanguagePreference, t } from './i18n';
import './i18n-studio';
import { StudioAppearance } from './studio-appearance';
import { studioPalette } from './studio-palette';
import { buildStudioTopology } from './studio-canvas-model';
import type { StudioMember, StudioMetrics } from './studio-model';

let passed = 0;
let total = 0;
const ck = (name: string, cond: boolean, detail = '') => {
  total++;
  if (cond) {
    passed++;
    console.log(`PASS: ${name}`);
  } else {
    console.log(`FAIL: ${name}${detail ? ` (${detail})` : ''}`);
  }
};

// Interactive host capturing onPress handlers by testID for real click assertions.
const pressHandlers = new Map<string, (ev?: any) => void>();
function host({ children, testID, accessibilityLabel, accessibilityState, onPress }: any) {
  if (testID && typeof onPress === 'function') pressHandlers.set(testID, onPress);
  const props: Record<string, string> = {};
  if (testID) props['data-testid'] = testID;
  if (accessibilityLabel) props['aria-label'] = accessibilityLabel;
  if (accessibilityState?.selected !== undefined) props['aria-selected'] = String(accessibilityState.selected);
  return h('div', Object.keys(props).length ? props : null, typeof children === 'function' ? children({ pressed: false, hovered: false, focused: false }) : children ?? null);
}

mock.module('react-native', () => ({
  Platform: { OS: 'web' },
  View: host,
  Pressable: host,
  Modal: host,
  FlatList: host,
  ScrollView: host,
  ActivityIndicator: host,
  Image: host,
  AccessibilityInfo: { addEventListener: () => ({ remove: () => {} }), isReduceMotionEnabled: async () => true },
  Animated: { View: host, Value: class { constructor(public v: number) {} }, timing: () => ({ start: () => {}, stop: () => {} }) },
  StyleSheet: { create: (x: any) => x, absoluteFillObject: { position: 'absolute', left: 0, top: 0, right: 0, bottom: 0 } },
}));
mock.module('./StudioTransferLights', () => ({ StudioTransferLights: () => null }));
mock.module('./safe-area-runtime', () => ({ useModalSafePadding: () => ({}) }));
mock.module('./ModalKeyboardAvoider', () => ({ default: host }));
mock.module('./use-studio-zoom', () => ({ useStudioZoom: () => ({ scale: 1, zoomIn: () => {}, zoomOut: () => {}, reset: () => {}, scrollRef: { current: null }, contentRef: { current: null }, onWheel: () => {} }) }));
mock.module('./ui-text', () => ({ Text: host, TextInput: host }));
mock.module('./icons', () => ({ Ionicons: ({ name }: any) => h('span', { 'data-icon': name }) }));
mock.module('react-native-svg', () => ({
  default: host,
  Circle: host,
  Defs: host,
  G: host,
  Line: host,
  LinearGradient: host,
  Path: host,
  Pattern: host,
  Polygon: host,
  RadialGradient: host,
  Rect: host,
  Stop: host,
}));
mock.module('./StudioPersonMark', () => ({
  StudioPersonMark: () => h('span', null),
  StudioPortrait: () => h('span', null),
}));
mock.module('./StudioHandoffLine', () => ({ StudioHandoffLine: () => h('span', null) }));
mock.module('./use-studio-frame', () => ({ useStudioFrame: () => ({ frameState: 'loaded', denied: false, source: null, key: 'k', onLoad: () => {}, onError: () => {}, retry: () => {} }) }));

const { default: StudioRightHud } = await import('./StudioRightHud');
const { default: StudioTopologyCanvas } = await import('./StudioTopologyCanvas');
const { StudioCallLauncher } = await import('./StudioCallLauncher');

const members: StudioMember[] = [
  {
    nodeId: 'n_cmd',
    alias: 'cmd-lead',
    displayName: '指挥官',
    status: 'working',
    departmentId: 'dept_cmd',
    runtime: 'codex-app-server',
    model: 'gpt-5',
    progressPct: 60,
    isCommander: true,
    code: 'CMD',
  },
  {
    nodeId: 'n_online',
    alias: 'dev-alpha',
    displayName: '研发一号',
    status: 'online',
    departmentId: 'dept_rd',
    runtime: 'antigravity-sdk',
    model: 'gpt-5',
    progressPct: 40,
    code: 'RD-1',
  },
  {
    nodeId: 'n_offline',
    alias: 'dev-offline',
    displayName: '离线节点',
    status: 'offline',
    departmentId: 'dept_rd',
    runtime: 'codex-app-server',
    model: 'gpt-5',
    progressPct: 0,
    code: 'RD-2',
  },
];
const metrics: StudioMetrics = {
  totalMembers: 3,
  onlineCount: 2,
  workingCount: 1,
  activeItems: 2,
  doneItems: 1,
  collabEvents: 0,
};
const topology = buildStudioTopology({
  members,
  requirements: [],
  metrics,
  orgData: null,
  selectedOrgId: 'all',
  liveFlowEvents: [],
  liveFlowEdges: [],
  defaultGroupName: '研发部',
});

setLanguagePreference('zh');

// ── 1. StudioRightHud Employee Inspector call button ────────────────────────
{
  let calledCount = 0;
  pressHandlers.clear();
  const html = renderToStaticMarkup(
    h(StudioAppearance.Provider, { value: studioPalette('dark') },
      h(StudioRightHud, {
        width: 420,
        wide: true,
        degraded: false,
        orgLabel: '研发部',
        topology,
        requirements: [],
        liveFlowEvents: [],
        metrics,
        externalSnapshot: null,
        selectedMemberId: 'n_online',
        onSelectMember: () => {},
        onChat: () => {},
        onCall: () => { calledCount++; },
        activeCallNodeId: null,
        onSelectBoardCard: () => {},
        onOpenScreenPreview: () => {},
      }),
    ),
  );
  ck('Inspector renders studio-inspector-call beside studio-inspector-chat', html.includes('studio-inspector-chat') && html.includes('studio-inspector-call') && html.includes('语音通话'));
  ck('Empty task hint appears once without a duplicate zero heading',
    html.split('暂无关联任务卡').length === 2 && !html.includes('关联任务 (0)') && !html.includes('关联任务卡 (0)'));
  ck('No fabricated current task for idle employee', !html.includes('studio-inspector-current'));
  ck('Runtime brand stays out of the team line and exposes the full adapter on hover',
    html.includes('title="antigravity-sdk">Antigravity</span>') && !html.includes(' · antigravity-sdk'));
  pressHandlers.get('studio-inspector-call')?.();
  ck('Clicking studio-inspector-call invokes onCall directly', calledCount === 1);

  const working = renderToStaticMarkup(
    h(StudioAppearance.Provider, { value: studioPalette('dark') },
      h(StudioRightHud, {
        width: 360, wide: true, degraded: false, orgLabel: '研发部', topology, requirements: [],
        liveFlowEvents: [], metrics, externalSnapshot: null, selectedMemberId: 'n_cmd', onChat: () => {},
        onSelectMember: () => {}, onSelectBoardCard: () => {}, onOpenScreenPreview: () => {},
      }),
    ),
  );
  ck('Current work appears between employee name and dispatch without repeating the heading',
    working.includes('指挥官') && working.indexOf('指挥官') < working.indexOf('studio-inspector-current') &&
    working.indexOf('studio-inspector-current') < working.indexOf('studio-inspector-chat') && !working.includes('正在工作'));
  ck('Working employee shows the same compact Codex brand as the detail screen',
    working.includes('title="codex-app-server">Codex</span>'));
  const activeHtml = renderToStaticMarkup(
    h(StudioAppearance.Provider, { value: studioPalette('light') },
      h(StudioRightHud, {
        width: 420,
        wide: true,
        degraded: false,
        orgLabel: '研发部',
        topology,
        requirements: [],
        liveFlowEvents: [],
        metrics,
        externalSnapshot: null,
        selectedMemberId: 'n_online',
        onSelectMember: () => {},
        onChat: () => {},
        onCall: () => {},
        activeCallNodeId: 'n_online',
        onSelectBoardCard: () => {},
        onOpenScreenPreview: () => {},
      }),
    ),
  );
  ck('Inspector highlights active call state when activeCallNodeId matches', activeHtml.includes('studio-inspector-call') && activeHtml.includes('通话中') && activeHtml.includes('aria-selected="true"'));

  // #6852: dialing is neutral ("呼叫中…", NOT selected/green); failed is non-green ("重试") and retries on tap
  const dialingHtml = renderToStaticMarkup(
    h(StudioAppearance.Provider, { value: studioPalette('light') },
      h(StudioRightHud, {
        width: 420,
        wide: true,
        degraded: false,
        orgLabel: '研发部',
        topology,
        requirements: [],
        liveFlowEvents: [],
        metrics,
        externalSnapshot: null,
        selectedMemberId: 'n_online',
        onSelectMember: () => {},
        onChat: () => {},
        onCall: () => {},
        activeCallNodeId: 'n_online',
        activeCallStatus: 'dialing',
        onSelectBoardCard: () => {},
        onOpenScreenPreview: () => {},
      }),
    ),
  );
  ck('#6852 Inspector shows neutral dialing state without premature connected/green selection', (
    dialingHtml.includes('studio-inspector-call')
    && dialingHtml.includes('呼叫中…')
    && !dialingHtml.includes('通话中')
    && !dialingHtml.includes('aria-selected="true"')
  ));

  let retryClicked = 0;
  pressHandlers.clear();
  const failedHtml = renderToStaticMarkup(
    h(StudioAppearance.Provider, { value: studioPalette('dark') },
      h(StudioRightHud, {
        width: 420,
        wide: true,
        degraded: false,
        orgLabel: '研发部',
        topology,
        requirements: [],
        liveFlowEvents: [],
        metrics,
        externalSnapshot: null,
        selectedMemberId: 'n_online',
        onSelectMember: () => {},
        onChat: () => {},
        onCall: () => { retryClicked++; },
        activeCallNodeId: 'n_online',
        activeCallStatus: 'failed',
        onSelectBoardCard: () => {},
        onOpenScreenPreview: () => {},
      }),
    ),
  );
  pressHandlers.get('studio-inspector-call')?.();
  ck('#6852 Inspector shows non-green retry state on failed call and invokes retry on tap', (
    failedHtml.includes('studio-inspector-call')
    && failedHtml.includes('重试')
    && !failedHtml.includes('通话中')
    && !failedHtml.includes('aria-selected="true"')
    && retryClicked === 1
  ));

  const blockedHtml = renderToStaticMarkup(
    h(StudioAppearance.Provider, { value: studioPalette('dark') },
      h(StudioRightHud, {
        width: 420,
        wide: true,
        degraded: false,
        orgLabel: '研发部',
        topology,
        requirements: [],
        liveFlowEvents: [],
        metrics,
        externalSnapshot: null,
        selectedMemberId: 'n_offline',
        onSelectMember: () => {},
        onChat: () => {},
        onCall: undefined,
        onSelectBoardCard: () => {},
        onOpenScreenPreview: () => {},
      }),
    ),
  );
  ck('Inspector hides studio-inspector-call when node is not callable', !blockedHtml.includes('studio-inspector-call'));

  const extHtml = renderToStaticMarkup(
    h(StudioAppearance.Provider, { value: studioPalette('dark') },
      h(StudioRightHud, {
        width: 420,
        wide: true,
        degraded: false,
        orgLabel: '研发部',
        topology,
        requirements: [],
        liveFlowEvents: [],
        metrics,
        externalSnapshot: { source: 'external', adapterId: 'mes', events: [] },
        selectedMemberId: 'n_online',
        onSelectMember: () => {},
        onChat: () => {},
        onCall: () => {},
        onSelectBoardCard: () => {},
        onOpenScreenPreview: () => {},
      }),
    ),
  );
  ck('Inspector hides studio-inspector-call in externalSnapshot read-only mode', !extHtml.includes('studio-inspector-call'));
}

// ── 2. StudioTopologyCanvas one-click node call buttons ─────────────────────
{
  const callableSet = new Set(['n_cmd', 'n_online']);
  const calledIds: string[] = [];
  const selectedIds: Array<string | null> = [];
  pressHandlers.clear();

  const canvasHtml = renderToStaticMarkup(
    h(StudioAppearance.Provider, { value: studioPalette('dark') },
      h(StudioTopologyCanvas, {
        topology,
        selectedMemberId: null,
        onSelectMember: id => selectedIds.push(id),
        orgLabel: '研发部',
        canCallNode: id => callableSet.has(id),
        activeCallNodeId: 'n_online',
        onCallNode: id => calledIds.push(id),
      }),
    ),
  );

  ck('Topology renders call button for callable specialist node', canvasHtml.includes('studio-node-call-n_online'));
  ck('Topology preserves studio-node-label-n_online cleanly', canvasHtml.includes('studio-node-label-n_online'));
  ck('Topology hides call button for offline/non-callable node', !canvasHtml.includes('studio-node-call-n_offline'));
  if (topology.hub) {
    ck('Topology LeftHubCard renders call button for callable commander', canvasHtml.includes(`studio-node-call-${topology.hub.node.nodeId}`));
  }

  let stopped = false;
  pressHandlers.get('studio-node-call-n_online')?.({ stopPropagation: () => { stopped = true; } });
  ck('Clicking topology node call button stops propagation and dials node directly without selecting', (
    stopped === true
    && calledIds.length === 1
    && calledIds[0] === 'n_online'
    && selectedIds.length === 0
  ));
}

// ── 3. StudioScreen wiring, persistence across view switches & scope cleanup ─
const screenSrc = readFileSync(new URL('./StudioScreen.tsx', import.meta.url), 'utf8').replace(/\r\n?/g, '\n');
ck('StudioScreen imports and mounts StudioNodeCallPanel', screenSrc.includes("import { StudioNodeCallPanel } from './StudioNodeCallPanel'") && screenSrc.includes('<StudioNodeCallPanel'));
ck('StudioScreen uses studio-node-call state transitions', (
  screenSrc.includes('dialStudioNode')
  && screenSrc.includes('hangupStudioNode')
  && screenSrc.includes('redialStudioNode')
  && screenSrc.includes('dismissStudioCall')
  && screenSrc.includes('canCallStudioNode')
));
ck('StudioScreen auto-dismisses active call when network/account/externalSnapshot scope changes', (
  screenSrc.includes('callScopeKey')
  && screenSrc.includes('dismissStudioCall')
));
ck('StudioScreen wires onCall/activeCallNodeId into StudioRightHud', screenSrc.includes('onCall={') && screenSrc.includes('activeCallNodeId={activeCallNodeId}'));
ck('StudioScreen wires canCallNode/onCallNode into StudioTopologyCanvas', screenSrc.includes('canCallNode={canCallNode}') && screenSrc.includes('onCallNode={startNodeCall}'));
ck('StudioScreen mounts StudioNodeCallPanel above view switch (keeps call live across views)', (
  screenSrc.indexOf('<StudioNodeCallPanel') > 0
  && screenSrc.indexOf('<StudioNodeCallPanel') < screenSrc.indexOf('<StudioPanoramaCanvas')
));

// The toolbar keeps an explicit call entry without taking over the polling status.
{
  setLanguagePreference('zh');
  let opens = 0;
  let dials = 0;
  const renderLauncher = (compact: boolean, active: boolean) => renderToStaticMarkup(
    h(StudioAppearance.Provider, { value: studioPalette(compact ? 'light' : 'dark') },
      h(StudioCallLauncher, {
        members, aliases: new Map(), teams: new Map(), selectedId: null, loading: false, compact,
        activeTarget: active ? { nodeId: 'n_online', alias: 'dev-alpha', displayName: '研发一号', networkId: 'net' } : null,
        onOpen: () => { opens++; }, onCall: () => { dials++; },
      }),
    ),
  );
  const idle = renderLauncher(false, false);
  ck('Idle launcher has an outlined handset and full label', idle.includes('data-icon="call-outline"') && idle.includes('语音通话'));
  pressHandlers.get('studio-call-launcher')?.();
  ck('The launcher opens the picker without dialing', opens === 1 && dials === 0);
  const compact = renderLauncher(true, true);
  ck('Compact active launcher keeps its accessible name', compact.includes('data-icon="call"')
    && compact.includes('aria-label="语音通话"') && compact.includes('>通话<'));

  const dialingLauncher = renderToStaticMarkup(
    h(StudioAppearance.Provider, { value: studioPalette('dark') },
      h(StudioCallLauncher, {
        members, aliases: new Map(), teams: new Map(), selectedId: null, loading: false, compact: false,
        activeTarget: { nodeId: 'n_online', alias: 'dev-alpha', displayName: '研发一号', networkId: 'net' },
        activeStatus: 'dialing',
        onOpen: () => {}, onCall: () => {},
      }),
    ),
  );
  const failedLauncher = renderToStaticMarkup(
    h(StudioAppearance.Provider, { value: studioPalette('dark') },
      h(StudioCallLauncher, {
        members, aliases: new Map(), teams: new Map(), selectedId: null, loading: false, compact: false,
        activeTarget: { nodeId: 'n_online', alias: 'dev-alpha', displayName: '研发一号', networkId: 'net' },
        activeStatus: 'failed',
        onOpen: () => {}, onCall: () => {},
      }),
    ),
  );
  ck('#6852 Launcher distinguishes dialing (outline + 呼叫中…) and failed (refresh + 重试) from connected green state', (
    dialingLauncher.includes('data-icon="call-outline"') && dialingLauncher.includes('呼叫中…')
    && failedLauncher.includes('data-icon="refresh-outline"') && failedLauncher.includes('重试')
  ));
}

// ── 4. Bilingual call trigger copy ──────────────────────────────────────────
setLanguagePreference('zh');
const zhCall = t('studio.call.voiceCall');
const zhLabel = t('studio.call.callNode', { name: '研发一号' });
setLanguagePreference('en');
const enCall = t('studio.call.voiceCall');
const enLabel = t('studio.call.callNode', { name: 'Dev 1' });
setLanguagePreference('system');
ck('studio.call.voiceCall has distinct zh/en copy', zhCall === '语音通话' && enCall === 'Voice call', `${zhCall}/${enCall}`);
ck('studio.call.callNode interpolates node name in zh/en', zhLabel.includes('研发一号') && enLabel.includes('Dev 1'), `${zhLabel}/${enLabel}`);

console.log(`\nstudio-call-wiring: ${passed}/${total} passed`);
assert.equal(passed, total);
