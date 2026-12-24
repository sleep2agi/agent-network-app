import assert from 'node:assert/strict';
import { mock } from 'bun:test';
import { createElement as h } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { setLanguagePreference } from './i18n';
import './i18n-studio';
import type { OrgLiveFlowEvent } from './org-live-flow';
import { StudioAppearance } from './studio-appearance';
import { studioPalette } from './studio-palette';
import { buildStudioTopology } from './studio-canvas-model';
import {
  STUDIO_FEED_MAX_PREVIEW,
  STUDIO_FEED_MAX_VISIBLE,
  studioHandoffPreview,
  studioRightRailPreviewLimit,
} from './studio-hud-board-model';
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

// ── 1. Pure height-adaptive preview sizing ──────────────────────────────────
const fallback = studioRightRailPreviewLimit({ railHeight: 0, basePreviewSize: 3, visibleWorkingCount: 3, roomy: true });
ck('unmeasured railHeight falls back to basePreviewSize', fallback === 3, String(fallback));

const fhd = studioRightRailPreviewLimit({ railHeight: 960, basePreviewSize: 4, visibleWorkingCount: 4, roomy: true });
const qhd = studioRightRailPreviewLimit({ railHeight: 1360, basePreviewSize: 5, visibleWorkingCount: 5, roomy: true });
const uhd = studioRightRailPreviewLimit({ railHeight: 2060, basePreviewSize: 5, visibleWorkingCount: 5, roomy: true });
const idleFhd = studioRightRailPreviewLimit({ railHeight: 960, basePreviewSize: 4, visibleWorkingCount: 0, roomy: true });

ck('1080p tall rail expands preview beyond old 3-5 cap', fhd >= 7, String(fhd));
ck('2K rail shows more rows than 1080p rail', qhd > fhd && qhd >= 12, `${fhd} -> ${qhd}`);
ck('4K rail scales up and caps at STUDIO_FEED_MAX_PREVIEW', uhd > qhd && uhd <= STUDIO_FEED_MAX_PREVIEW, String(uhd));
ck('zero working members releases extra space for recent handoffs', idleFhd > fhd, `${fhd} -> ${idleFhd}`);
ck('visible feed ceiling supports tall monitors (>= 30)', STUDIO_FEED_MAX_VISIBLE >= 30 && STUDIO_FEED_MAX_VISIBLE >= STUDIO_FEED_MAX_PREVIEW);

// ── 2. studioHandoffPreview supports >5 limit while preserving ×N grouping ──
const sampleEntries = Array.from({ length: 18 }, (_, i) => ({
  id: `ev-${i}`,
  sourceId: `n${(i % 4) + 1}`,
  targetId: `n${((i + 1) % 4) + 1}`,
  fromLabel: `A${i}`,
  toLabel: `B${i}`,
  phase: 'task' as const,
  action: 'dispatch' as const,
  summary: `Task ${i}`,
  timeLabel: '10:00',
  rawAt: new Date(Date.UTC(2026, 11, 24, 2, 30 - i, 0)).toISOString(),
}));
ck('studioHandoffPreview honors limit=12 without capping at 5', studioHandoffPreview(sampleEntries, 12).length === 12);
const dupEntries = [
  { ...sampleEntries[0], id: 'dup-1', rawAt: '2026-12-24T02:30:00Z' },
  { ...sampleEntries[0], id: 'dup-2', rawAt: '2026-12-24T02:29:00Z' },
];
const collapsed = studioHandoffPreview(dupEntries, 12);
ck('studioHandoffPreview still collapses consecutive identical receipts with count=2', collapsed.length === 1 && collapsed[0].count === 2);

// ── 3. StudioRightHud rendered output across normal / degraded / external ───
function host({ children, testID, accessibilityLabel }: any) {
  const props: Record<string, string> = {};
  if (testID) props['data-testid'] = testID;
  if (accessibilityLabel) props['aria-label'] = accessibilityLabel;
  return h('div', Object.keys(props).length ? props : null, typeof children === 'function' ? children({ pressed: false, hovered: false, focused: false }) : children ?? null);
}
mock.module('react-native', () => ({
  Platform: { OS: 'web' },
  View: host,
  Pressable: host,
  ScrollView: host,
  ActivityIndicator: host,
}));
mock.module('./ui-text', () => ({ Text: host }));
mock.module('./icons', () => ({ Ionicons: ({ name }: any) => h('span', { 'data-icon': name }) }));
mock.module('react-native-svg', () => ({
  default: host,
  Circle: host,
  Defs: host,
  LinearGradient: host,
  Path: host,
  Stop: host,
}));
mock.module('./StudioPersonMark', () => ({
  StudioPersonMark: () => h('span', { 'data-mark': 'person' }),
  StudioPortrait: ({ alias }: { alias: string }) => h('span', { 'data-portrait': alias }),
  StudioMiniPortrait: ({ label }: { label: string }) => h('span', { 'data-portrait': label }),
}));
mock.module('./StudioTopologyCanvas', () => ({ StudioOpenArcAvatar: () => h('span', null) }));

const { default: StudioRightHud } = await import('./StudioRightHud');

const members: StudioMember[] = Array.from({ length: 5 }, (_, i) => ({
  nodeId: `n${i + 1}`,
  alias: `agent-${i + 1}`,
  displayName: `员工${i + 1}`,
  departmentId: 'dept-1',
  departmentName: '研发部',
  status: i < 3 ? 'working' : 'idle',
  statusDetail: i < 3 ? `处理任务 #${i + 1}` : null,
  avatarUrl: null,
  role: '工程师',
  lastSeenAt: '2026-12-24T03:00:00Z',
}));
const liveFlowEvents: OrgLiveFlowEvent[] = Array.from({ length: 24 }, (_, i) => ({
  id: `flow-${i}`,
  task_id: `task-${i}`,
  from_node_id: `n${(i % 5) + 1}`,
  to_node_id: `n${((i + 1) % 5) + 1}`,
  from_name: `员工${(i % 5) + 1}`,
  to_name: `员工${((i + 1) % 5) + 1}`,
  status: i % 2 === 0 ? 'replied' : 'delivered',
  message_preview: `协作内容 ${i}`,
  reply_preview: i % 2 === 0 ? `完成回报 ${i}` : '',
  deliverables: [],
  created_at: new Date(Date.UTC(2026, 11, 24, 3, 0, -i * 20)).toISOString(),
  updated_at: new Date(Date.UTC(2026, 11, 24, 3, 0, -i * 20)).toISOString(),
}));
const metrics: StudioMetrics = {
  totalMembers: 5,
  onlineCount: 5,
  workingCount: 3,
  activeItems: 100,
  doneItems: 395,
  collabEvents: liveFlowEvents.length,
};
const topology = buildStudioTopology({
  members,
  requirements: [],
  metrics,
  orgData: null,
  selectedOrgId: 'all',
  liveFlowEvents,
  liveFlowEdges: [],
  defaultGroupName: '研发部',
});

function renderHud(overrides: Partial<Parameters<typeof StudioRightHud>[0]> = {}, mode: 'dark' | 'light' = 'dark') {
  return renderToStaticMarkup(
    h(
      StudioAppearance.Provider,
      { value: studioPalette(mode) },
      h(StudioRightHud, {
        width: 420,
        height: 1380,
        previewSize: 5,
        wide: true,
        degraded: false,
        orgLabel: '全部团队',
        topology,
        requirements: [],
        liveFlowEvents,
        metrics,
        snapshotAt: Date.UTC(2026, 11, 24, 3, 5, 0),
        externalSnapshot: null,
        selectedMemberId: null,
        onSelectMember: () => {},
        onSelectBoardCard: () => {},
        onOpenScreenPreview: () => {},
        ...overrides,
      }),
    ),
  );
}

setLanguagePreference('zh');

// Normal readingRail on 2K display (dark & light)
for (const mode of ['dark', 'light'] as const) {
  const html = renderHud({}, mode);
  ck(`${mode} normal readingRail removes redundant studio-hud-org-status table`, !html.includes('studio-hud-org-status') && !html.includes('studio-summary-toggle') && !html.includes('studio-summary-details'));
  ck(`${mode} normal readingRail has no redundant debug labels`, !html.includes('团队数据') && !html.includes('实时事件') && !html.includes('活跃连线'));
  ck(`${mode} normal readingRail does not render degraded notice`, !html.includes('studio-hud-degraded-notice'));
  const row = html.split('data-testid="studio-event-')[1] ?? '';
  const sender = row.indexOf('data-testid="studio-flow-sender"');
  const receiver = row.indexOf('data-testid="studio-flow-recipient"');
  const time = row.indexOf('data-testid="studio-flow-time"');
  ck(`${mode} handoff reads from sender to recipient, then timestamp`,
    sender >= 0 && receiver > sender && time > receiver && row.slice(sender, receiver).includes('→'));
  ck(`${mode} both portraits, phase and description remain in the handoff`,
    (row.match(/data-portrait=/g) ?? []).length === 2 && /studio-flow-(reply|task)/.test(row)
    && /完成回报|协作内容/.test(row));
  const eventCount = (html.match(/data-testid="studio-event-/g) ?? []).length;
  ck(`${mode} 2K readingRail expands recent collaboration rows to fill height (>= 12)`, eventCount >= 12, `rendered=${eventCount}`);
  ck(`${mode} still provides studio-handoffs-expand when more events exist`, html.includes('studio-handoffs-expand'));
}

// Degraded readingRail shows concise notice without 6-cell debug grid
const degradedHtml = renderHud({ degraded: true });
ck('degraded readingRail shows lightweight studio-hud-degraded-notice', degradedHtml.includes('studio-hud-degraded-notice'));
ck('degraded readingRail does not resurrect studio-hud-org-status 6-cell table', !degradedHtml.includes('studio-hud-org-status') && !degradedHtml.includes('studio-summary-toggle'));

// External offline/error recovery card remains intact
const offlineHtml = renderHud({ externalStatus: 'offline', onRetryExternal: () => {} });
ck('externalStatus=offline recovery card & retry button remain intact', offlineHtml.includes('studio-hud-screens-offline') && offlineHtml.includes('studio-hud-screens-retry'));

// External snapshot non-readingRail mode keeps org-status card intact when no screens
const extHtml = renderHud({
  externalSnapshot: { source: 'external', adapterId: 'mes', events: [] },
  externalStatus: 'live',
});
ck('externalSnapshot non-readingRail preserves studio-hud-org-status card', extHtml.includes('studio-hud-org-status'));

setLanguagePreference('system');

console.log(`\nstudio-right-rail-cleanup: ${passed}/${total} passed`);
assert.equal(passed, total);
