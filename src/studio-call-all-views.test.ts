import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { mock } from 'bun:test';
import { createElement as h } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { setLanguagePreference } from './i18n';
import './i18n-studio';
import type { OrgData } from './org-model';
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
  ScrollView: host,
  ActivityIndicator: host,
  Image: host,
  AccessibilityInfo: { addEventListener: () => ({ remove: () => {} }), isReduceMotionEnabled: async () => true },
  Animated: { View: host, Value: class { constructor(public v: number) {} }, timing: () => ({ start: () => {}, stop: () => {} }) },
  StyleSheet: { create: (x: any) => x, absoluteFillObject: { position: 'absolute', left: 0, top: 0, right: 0, bottom: 0 } },
}));
mock.module('./ui-text', () => ({ Text: host }));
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
mock.module('./use-studio-zoom', () => ({
  useStudioZoom: () => ({
    scale: 1, max: 3, step: () => {}, fit: () => {}, surface: { current: null },
    vertical: { current: null }, horizontal: { current: null }, offset: { current: { x: 0, y: 0 } }, native: {},
  }),
}));
mock.module('./use-studio-frame', () => ({
  useStudioFrame: () => ({ frameState: 'loaded', denied: false, source: null, key: 'k', onLoad: () => {}, onError: () => {}, retry: () => {} }),
}));

const { default: StudioOrganization } = await import('./StudioOrganization');
const { default: StudioTeamMap } = await import('./StudioTeamMap');

const orgData: OrgData = {
  departments: [
    { id: 'dept_root', name: 'ANet', parent_id: null, leader_user_id: null, sort: 1, member_count: 1 },
    { id: 'dept_sub', name: '客户端组', parent_id: 'dept_root', leader_user_id: null, sort: 2, member_count: 2 },
  ],
  members: [],
};
const members: StudioMember[] = [
  {
    nodeId: 'n_root_ok',
    alias: 'lead-anet',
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
    nodeId: 'n_sub_ok',
    alias: 'client-dev',
    displayName: '客户端小鸽',
    status: 'online',
    departmentId: 'dept_sub',
    runtime: 'codex-app-server',
    model: 'gpt-5',
    progressPct: 50,
    code: 'CLI-1',
  },
  {
    nodeId: 'n_sub_off',
    alias: 'client-off',
    displayName: '离线小鸽',
    status: 'offline',
    departmentId: 'dept_sub',
    runtime: 'codex-app-server',
    model: 'gpt-5',
    progressPct: 0,
    code: 'CLI-2',
  },
];
const metrics: StudioMetrics = {
  totalMembers: 3, onlineCount: 2, workingCount: 1, activeItems: 2, doneItems: 1, collabEvents: 0,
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
const callable = new Set(['n_root_ok', 'n_sub_ok']);

setLanguagePreference('zh');

// ── 1. StudioOrganization member cards & branch rows ────────────────────────
{
  const called: string[] = [];
  const selected: Array<string | null> = [];
  pressHandlers.clear();

  const html = renderToStaticMarkup(
    h(StudioAppearance.Provider, { value: studioPalette('dark') },
      h(StudioOrganization, {
        org: orgData,
        members,
        expanded: 'dept_root',
        selected: null,
        onExpand: () => {},
        onEmployee: id => selected.push(id),
        onEnter: () => {},
        canCallNode: id => callable.has(id),
        activeCallNodeId: 'n_root_ok',
        onCallNode: id => called.push(id),
      }),
    ),
  );
  ck('StudioOrganization renders studio-org-call on direct member card', html.includes('studio-org-call-n_root_ok'));
  ck('StudioOrganization highlights active call node with aria-selected=true', html.includes('data-testid="studio-org-call-n_root_ok"') && html.includes('aria-selected="true"'));
  ck('StudioOrganization renders studio-org-call on callable branch member row', html.includes('studio-org-call-n_sub_ok'));
  ck('StudioOrganization hides studio-org-call on offline branch member row', !html.includes('studio-org-call-n_sub_off'));

  let stopped = false;
  pressHandlers.get('studio-org-call-n_sub_ok')?.({ stopPropagation: () => { stopped = true; } });
  ck('Clicking studio-org-call stops propagation and dials without selecting member', stopped && called[0] === 'n_sub_ok' && selected.length === 0);
}

// ── 2. StudioTeamMap node & commander call entries ──────────────────────────
{
  const called: string[] = [];
  const selected: Array<string | null> = [];
  pressHandlers.clear();

  const html = renderToStaticMarkup(
    h(StudioAppearance.Provider, { value: studioPalette('light') },
      h(StudioTeamMap, {
        topology,
        selectedMemberId: 'n_sub_ok',
        onSelectMember: id => selected.push(id),
        orgLabel: 'ANet',
        canCallNode: id => callable.has(id),
        activeCallNodeId: 'n_sub_ok',
        onCallNode: id => called.push(id),
      }),
    ),
  );
  ck('StudioTeamMap renders call button for callable focus/commander node', html.includes('studio-team-call-n_sub_ok') || html.includes('studio-team-call-n_root_ok'));
  ck('StudioTeamMap hides call button for offline node', !html.includes('studio-team-call-n_sub_off'));

  const targetTestId = pressHandlers.has('studio-team-call-n_sub_ok') ? 'studio-team-call-n_sub_ok' : 'studio-team-call-n_root_ok';
  let stopped = false;
  pressHandlers.get(targetTestId)?.({ stopPropagation: () => { stopped = true; } });
  ck('Clicking StudioTeamMap call button stops propagation and dials node directly', stopped && called.length === 1 && selected.length === 0);
}

// ── 3. StudioOverview, StudioPanoramaCanvas & StudioScreen full-view wiring ─
const overviewSrc = readFileSync(new URL('./StudioOverview.tsx', import.meta.url), 'utf8').replace(/\r\n?/g, '\n');
ck('StudioOverview accepts canCallNode/activeCallNodeId/onCallNode and renders studio-overview-call buttons', (
  overviewSrc.includes('canCallNode?: (nodeId: string) => boolean')
  && overviewSrc.includes('onCallNode?: (nodeId: string) => void')
  && overviewSrc.includes('studio-overview-call-${commander.nodeId}')
  && overviewSrc.includes('studio-overview-call-${node.nodeId}')
));

const panoramaSrc = readFileSync(new URL('./StudioPanoramaCanvas.tsx', import.meta.url), 'utf8').replace(/\r\n?/g, '\n');
ck('StudioPanoramaCanvas wires panorama-call-<nodeId> across drawer members, commander & hover card', (
  panoramaSrc.includes('canCallNode?: (nodeId: string) => boolean')
  && panoramaSrc.includes('onCallNode?: (nodeId: string) => void')
  && panoramaSrc.includes('panorama-call-${')
  && panoramaSrc.includes('e?.stopPropagation?.()')
));

const screenSrc = readFileSync(new URL('./StudioScreen.tsx', import.meta.url), 'utf8').replace(/\r\n?/g, '\n');
ck('StudioScreen forwards call props to StudioPanoramaCanvas, StudioOrganization, StudioOverview & TeamCanvas', (
  (screenSrc.match(/onCallNode=\{startNodeCall\}/g) ?? []).length >= 5
  && (screenSrc.match(/canCallNode=\{canCallNode\}/g) ?? []).length >= 5
));
ck('StudioScreen adds studio-search-call-<nodeId> inside topbar search results', (
  screenSrc.includes('studio-search-call-${node.nodeId}')
  && screenSrc.includes('canCallNode(node.nodeId)')
));

setLanguagePreference('system');
console.log(`\nstudio-call-all-views: ${passed}/${total} passed`);
assert.equal(passed, total);
