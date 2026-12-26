import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { mock } from 'bun:test';
import { createElement as h } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import type { HubConfig } from './api';
import { initialLive } from './call-session';
import { setLanguagePreference } from './i18n';
import './i18n-call';
import './i18n-studio';
import type { OrgData } from './org-model';
import { StudioAppearance } from './studio-appearance';
import { buildStudioTopology } from './studio-canvas-model';
import type { StudioMember, StudioMetrics } from './studio-model';
import { INITIAL_STUDIO_CALL_STATE, dialStudioNode, hangupStudioNode } from './studio-node-call';
import { studioPalette } from './studio-palette';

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

type FlatStyle = Record<string, any>;
function flattenStyle(style: any): FlatStyle {
  if (!style) return {};
  if (typeof style === 'function') return flattenStyle(style({ pressed: false, hovered: false, focused: false }));
  if (Array.isArray(style)) return Object.assign({}, ...style.map(flattenStyle));
  return typeof style === 'object' ? { ...style } : {};
}

const capturedStyles = new Map<string, FlatStyle>();
const pressHandlers = new Map<string, (ev?: any) => void>();

function host({ children, testID, accessibilityLabel, accessibilityState, onPress, style }: any) {
  if (testID) {
    capturedStyles.set(testID, flattenStyle(style));
    if (typeof onPress === 'function') pressHandlers.set(testID, onPress);
  }
  const props: Record<string, string> = {};
  if (testID) props['data-testid'] = testID;
  if (accessibilityLabel) props['aria-label'] = accessibilityLabel;
  if (accessibilityState?.selected !== undefined) props['aria-selected'] = String(accessibilityState.selected);
  return h(
    'div',
    Object.keys(props).length ? props : null,
    typeof children === 'function' ? children({ pressed: false, hovered: false, focused: false }) : children ?? null,
  );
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
  StyleSheet: { create: (x: any) => x, absoluteFill: { position: 'absolute', left: 0, top: 0, right: 0, bottom: 0 }, absoluteFillObject: { position: 'absolute', left: 0, top: 0, right: 0, bottom: 0 } },
}));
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
mock.module('./StudioTransferLights', () => ({ StudioTransferLights: () => null }));
mock.module('./safe-area-runtime', () => ({ useModalSafePadding: () => ({}) }));
mock.module('./ModalKeyboardAvoider', () => ({ default: host }));
mock.module('./use-studio-zoom', () => ({
  useStudioZoom: () => ({
    scale: 1, max: 3, min: 0.4, step: () => {}, fit: () => {}, surface: { current: null },
    vertical: { current: null }, horizontal: { current: null }, offset: { current: { x: 0, y: 0 } }, native: {},
  }),
}));
mock.module('./use-studio-frame', () => ({
  useStudioFrame: () => ({ frameState: 'loaded', denied: false, source: null, key: 'k', onLoad: () => {}, onError: () => {}, retry: () => {} }),
}));
mock.module('./useAgentCall', () => ({
  useAgentCall: () => { throw new Error('useCallHook override required'); },
}));

const studioLayoutMod = await import('./studio-layout');
const { default: StudioTopologyCanvas } = await import('./StudioTopologyCanvas');
const { default: StudioTeamMap } = await import('./StudioTeamMap');
const { default: StudioOrganization } = await import('./StudioOrganization');
const { StudioCallLauncher } = await import('./StudioCallLauncher');
const { StudioNodeCallPanel } = await import('./StudioNodeCallPanel');

const orgData: OrgData = {
  departments: [
    { id: 'dept_root', name: 'ANet', parent_id: null, leader_user_id: null, sort: 1, member_count: 1 },
    { id: 'dept_sub', name: '客户端组', parent_id: 'dept_root', leader_user_id: null, sort: 2, member_count: 2 },
  ],
  members: [],
};
const members: StudioMember[] = [
  {
    nodeId: 'n_cmd',
    alias: 'cmd-lead',
    displayName: '总控官',
    status: 'working',
    departmentId: 'dept_root',
    runtime: 'codex-app-server',
    model: 'gpt-5',
    progressPct: 70,
    isCommander: true,
    code: 'CMD',
  },
  {
    nodeId: 'n_dev',
    alias: 'client-dev',
    displayName: '客户端小鸽',
    status: 'online',
    departmentId: 'dept_sub',
    runtime: 'codex-app-server',
    model: 'gpt-5',
    progressPct: 50,
    code: 'CLI-1',
  },
];
const metrics: StudioMetrics = {
  totalMembers: 2, onlineCount: 2, workingCount: 1, activeItems: 1, doneItems: 0, collabEvents: 0,
};
const topology = buildStudioTopology({
  members,
  requirements: [],
  metrics,
  orgData,
  selectedOrgId: 'all',
  liveFlowEvents: [],
  liveFlowEdges: [],
  defaultGroupName: 'ANet',
});
const cfg: HubConfig = {
  serverUrl: 'https://hub.example.com',
  token: 'tok_demo',
  username: 'admin',
  profileId: 'prof_1',
  networkId: 'net_default',
};

setLanguagePreference('zh');

// ── 1. Pure viewport / touch separation predicate & constants ───────────────
{
  const fn = (studioLayoutMod as any).shouldSeparateCanvasCallAction;
  const minTouch = (studioLayoutMod as any).STUDIO_CALL_TOUCH_TARGET;
  const minGap = (studioLayoutMod as any).STUDIO_CALL_ACTION_GAP;
  ck('Exports STUDIO_CALL_TOUCH_TARGET >= 44 and STUDIO_CALL_ACTION_GAP >= 8', minTouch >= 44 && minGap >= 8, `${minTouch}/${minGap}`);
  ck('Exports shouldSeparateCanvasCallAction helper', typeof fn === 'function');
  if (typeof fn === 'function') {
    ck('390×844 phone separates canvas call action', fn(390, 844, false) === true);
    ck('840×590 tablet/split separates canvas call action', fn(840, 590, false) === true);
    ck('Touch pointer separates canvas call action even on wider screen', fn(1280, 800, true) === true);
    ck('Desktop 1280×800 and 1440×900 keep direct canvas call actions', fn(1280, 800, false) === false && fn(1440, 900, false) === false);
  }
}

// ── 2. Dense canvas select-vs-call separation (dark & light) ────────────────
for (const mode of ['dark', 'light'] as const) {
  const called: string[] = [];
  const selected: Array<string | null> = [];
  capturedStyles.clear();
  pressHandlers.clear();

  const html = renderToStaticMarkup(
    h(StudioAppearance.Provider, { value: studioPalette(mode) },
      h(StudioTopologyCanvas as any, {
        topology,
        selectedMemberId: null,
        onSelectMember: (id: string | null) => selected.push(id),
        orgLabel: 'ANet',
        canCallNode: () => true,
        activeCallNodeId: null,
        onCallNode: (id: string) => called.push(id),
        separateCanvasCall: true,
      }),
    ),
  );
  ck(`StudioTopologyCanvas (${mode}) hides tiny node call buttons when separateCanvasCall=true`, (
    !html.includes('studio-node-call-n_cmd')
    && !html.includes('studio-node-call-n_dev')
  ));
  pressHandlers.get('studio-node-n_dev')?.();
  ck(`StudioTopologyCanvas (${mode}) tapping card selects member without mis-calling`, (
    selected[0] === 'n_dev' && called.length === 0
  ));

  capturedStyles.clear();
  pressHandlers.clear();
  const teamHtml = renderToStaticMarkup(
    h(StudioAppearance.Provider, { value: studioPalette(mode) },
      h(StudioTeamMap as any, {
        topology,
        selectedMemberId: 'n_dev',
        onSelectMember: (id: string | null) => selected.push(id),
        orgLabel: 'ANet',
        canCallNode: () => true,
        activeCallNodeId: null,
        onCallNode: (id: string) => called.push(id),
        separateCanvasCall: true,
      }),
    ),
  );
  ck(`StudioTeamMap (${mode}) hides mini node call buttons when separateCanvasCall=true`, (
    !teamHtml.includes('studio-team-call-n_dev')
    && !teamHtml.includes('studio-team-call-n_cmd')
  ));
}

// ── 3. StudioOrganization list call buttons occupy independent ≥44×44 box ───
for (const mode of ['dark', 'light'] as const) {
  capturedStyles.clear();
  pressHandlers.clear();
  renderToStaticMarkup(
    h(StudioAppearance.Provider, { value: studioPalette(mode) },
      h(StudioOrganization, {
        org: orgData,
        members,
        expanded: 'dept_root',
        selected: null,
        onExpand: () => {},
        onEmployee: () => {},
        onEnter: () => {},
        canCallNode: () => true,
        activeCallNodeId: null,
        onCallNode: () => {},
      }),
    ),
  );
  for (const id of ['studio-org-call-n_cmd', 'studio-org-call-n_dev']) {
    const st = capturedStyles.get(id);
    const w = Math.max(Number(st?.width ?? 0), Number(st?.minWidth ?? 0));
    const hPx = Math.max(Number(st?.height ?? 0), Number(st?.minHeight ?? 0));
    ck(`StudioOrganization (${mode}) ${id} has independent >=44×44 touch box`, w >= 44 && hPx >= 44, `${w}×${hPx}`);
  }
}

// ── 4. StudioCallLauncher button height >= 44px (dark & light, compact/wide) ─
for (const [mode, compact] of [['dark', true], ['light', true], ['dark', false], ['light', false]] as const) {
  capturedStyles.clear();
  renderToStaticMarkup(
    h(StudioAppearance.Provider, { value: studioPalette(mode) },
      h(StudioCallLauncher, {
        members,
        aliases: new Map([['n_dev', 'client-dev']]),
        teams: new Map([['dept_sub', '客户端组']]),
        selectedId: null,
        activeTarget: null,
        loading: false,
        compact,
        onOpen: () => {},
        onCall: () => {},
      }),
    ),
  );
  const st = capturedStyles.get('studio-call-launcher');
  const hPx = Math.max(Number(st?.height ?? 0), Number(st?.minHeight ?? 0));
  const wPx = Number(st?.minWidth ?? st?.width ?? 0);
  ck(`StudioCallLauncher (${mode}, compact=${compact}) height >= 44px and minWidth >= 44px`, hPx >= 44 && wPx >= 44, `h=${hPx}, minW=${wPx}`);
}

// ── 5. StudioNodeCallPanel buttons >= 44px and gap >= 8px (390×844 & 840×590)
for (const [mode, compact] of [['dark', true], ['light', true], ['dark', false], ['light', false]] as const) {
  const dialing = dialStudioNode(INITIAL_STUDIO_CALL_STATE, {
    member: members[1],
    chatAliases: new Map([['n_dev', 'client-dev']]),
    externalSnapshot: null,
    resolvedNetworkId: 'net_default',
  });
  const liveHook = () => ({
    stage: 'live' as const,
    live: { ...initialLive, since: Date.now() - 5000 },
    level: 0.4,
    start: async () => {},
    end: () => {},
    retry: () => {},
    settings: () => {},
    session: { mute: () => {} },
  });

  capturedStyles.clear();
  renderToStaticMarkup(
    h(StudioAppearance.Provider, { value: studioPalette(mode) },
      h(StudioNodeCallPanel, {
        cfg,
        state: dialing,
        compact,
        onHangup: () => {},
        onRedial: () => {},
        onClose: () => {},
        onOpenChat: () => {},
        useCallHook: liveHook as any,
      }),
    ),
  );
  const actionsSt = capturedStyles.get('studio-call-actions');
  const muteSt = capturedStyles.get('studio-call-mute');
  const chatSt = capturedStyles.get('studio-call-chat');
  const hangupSt = capturedStyles.get('studio-call-hangup');
  ck(`StudioNodeCallPanel live (${mode}, compact=${compact}) actions gap >= 8px`, Number(actionsSt?.gap ?? 0) >= 8, `gap=${actionsSt?.gap}`);
  ck(`StudioNodeCallPanel live (${mode}, compact=${compact}) mute/chat/hangup minHeight >= 44px`, (
    Number(muteSt?.minHeight ?? 0) >= 44
    && Number(chatSt?.minHeight ?? 0) >= 44
    && Number(hangupSt?.minHeight ?? 0) >= 44
  ), `mute=${muteSt?.minHeight}, chat=${chatSt?.minHeight}, hangup=${hangupSt?.minHeight}`);

  const ended = hangupStudioNode(dialing, { callSeq: dialing.callSeq, since: Date.now() - 8000, now: Date.now() });
  capturedStyles.clear();
  renderToStaticMarkup(
    h(StudioAppearance.Provider, { value: studioPalette(mode) },
      h(StudioNodeCallPanel, {
        cfg,
        state: ended,
        compact,
        onHangup: () => {},
        onRedial: () => {},
        onClose: () => {},
        useCallHook: liveHook as any,
      }),
    ),
  );
  const endedActionsSt = capturedStyles.get('studio-call-actions');
  const redialSt = capturedStyles.get('studio-call-redial');
  const closeSt = capturedStyles.get('studio-call-close');
  ck(`StudioNodeCallPanel ended (${mode}, compact=${compact}) gap >= 8px and redial/close >= 44px`, (
    Number(endedActionsSt?.gap ?? 0) >= 8
    && Number(redialSt?.minHeight ?? 0) >= 44
    && Number(closeSt?.minHeight ?? 0) >= 44
  ), `gap=${endedActionsSt?.gap}, redial=${redialSt?.minHeight}, close=${closeSt?.minHeight}`);
}

// ── 6. Source checks for Panorama drawer, Overview & StudioScreen search ────
{
  const panoramaSrc = readFileSync(new URL('./StudioPanoramaCanvas.tsx', import.meta.url), 'utf8').replace(/\r\n?/g, '\n');
  ck('StudioPanoramaCanvas callNodeBtn uses >=44px STUDIO_CALL_TOUCH_TARGET', (
    panoramaSrc.includes('STUDIO_CALL_TOUCH_TARGET')
    && panoramaSrc.includes('STUDIO_CALL_ACTION_GAP')
  ));

  const overviewSrc = readFileSync(new URL('./StudioOverview.tsx', import.meta.url), 'utf8').replace(/\r\n?/g, '\n');
  ck('StudioOverview supports separateCanvasCall to hide mini canvas call buttons on touch/compact', (
    overviewSrc.includes('separateCanvasCall?: boolean')
    && overviewSrc.includes('shouldSeparateCanvasCallAction')
  ));

  const screenSrc = readFileSync(new URL('./StudioScreen.tsx', import.meta.url), 'utf8').replace(/\r\n?/g, '\n');
  ck('StudioScreen computes separateCanvasCall and forwards it to dense canvas views', (
    screenSrc.includes('shouldSeparateCanvasCallAction')
    && (screenSrc.match(/separateCanvasCall=\{separateCanvasCall\}/g) ?? []).length >= 3
  ));
  ck('StudioScreen search result call button uses STUDIO_CALL_TOUCH_TARGET (>=44px)', (
    screenSrc.includes('STUDIO_CALL_TOUCH_TARGET')
    && screenSrc.includes('studio-search-call-${node.nodeId}')
  ));
}

setLanguagePreference('system');
console.log(`\nstudio-touch-targets: ${passed}/${total} passed`);
assert.equal(passed, total);
