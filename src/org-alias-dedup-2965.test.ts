// #2965: Org page aggregates same (network_id, alias) multi-node registrations & folds 0-session prior rows.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { parseDirectoryPage } from './agent-org-api';
import {
  formatPriorRegistrationMeta,
  matchesPlacedAgentQuery,
  placeAgents,
  type AgentOrgData,
} from './agent-org-model';
import { setLanguagePreference, t } from './i18n';
import './i18n-agent-org';
import { phoneSearch } from './org-phone-list';

const read = (rel: string) => readFileSync(new URL(rel, import.meta.url), 'utf8');

function makeOrg(partial: Partial<AgentOrgData>): AgentOrgData {
  return {
    departments: [{ id: 'd_eng', name: '工程', parent_id: null, leader_user_id: null, sort: 0, member_count: 1 }],
    owners: [],
    unowned: [],
    directory: true,
    departmentsApi: true,
    agentDepartmentSupported: true,
    ...partial,
  };
}

function run() {
  // 1) Same (network_id, alias): 1 active session + 2 zero-session prior rows -> 1 primary + 2 folded priors.
  const org = makeOrg({
    owners: [{
      userId: 'u1',
      username: 'alice',
      displayName: 'Alice',
      departmentId: 'd_eng',
      agents: [
        {
          nodeId: 'n_ac5275c1',
          alias: 'TM客户端基建牛',
          networkId: 'net_main',
          departmentId: 'd_eng',
          createdAt: '2026-10-01T08:00:00Z',
          updatedAt: null,
          lastSeenAt: null,
          sessionCount: 0,
          lifecycleState: 'stopped',
        },
        {
          nodeId: 'n_d704e3b0',
          alias: 'TM客户端基建牛',
          networkId: 'net_main',
          departmentId: 'd_eng',
          createdAt: '2026-10-15T08:00:00Z',
          updatedAt: null,
          lastSeenAt: null,
          sessionCount: 0,
          lifecycleState: 'stopped',
        },
        {
          nodeId: 'n_860f3e8b93',
          alias: 'TM客户端基建牛',
          networkId: 'net_main',
          departmentId: 'd_eng',
          createdAt: '2026-10-20T08:00:00Z',
          updatedAt: '2026-10-29T05:00:00Z',
          lastSeenAt: '2026-10-29T05:00:00Z',
          sessionCount: 1,
          lifecycleState: 'active',
        },
      ],
    }],
  });

  const placed = placeAgents(org, [], { recentDays: 0 });
  assert.equal(placed.length, 1, '3 same-network same-alias rows collapse into 1 entry');
  assert.equal(placed[0].nodeId, 'n_860f3e8b93', 'active-session node wins as primary');
  assert.deepEqual(placed[0].duplicateNodeIds, ['n_d704e3b0', 'n_ac5275c1'], 'newer prior registration ordered before older');
  assert.equal(placed[0].priorRegistrations?.length, 2, '2 prior registrations retained for expandable details');
  assert.equal(placed[0].priorRegistrations?.[0].createdAt, '2026-10-15T08:00:00Z');
  assert.equal(placed[0].priorRegistrations?.[0].sessionCount, 0);

  // 2) All 0-session / never-online rows -> deterministic newest createdAt winner.
  const allZero = placeAgents(makeOrg({
    unowned: [
      { nodeId: 'n_older', alias: '全空节点', networkId: 'net_main', departmentId: null, createdAt: '2026-09-01T00:00:00Z', sessionCount: 0 },
      { nodeId: 'n_newer', alias: '全空节点', networkId: 'net_main', departmentId: null, createdAt: '2026-10-25T00:00:00Z', sessionCount: 0 },
    ],
  }), [], { recentDays: 0 });
  assert.equal(allZero.length, 1);
  assert.equal(allZero[0].nodeId, 'n_newer', 'newest createdAt wins deterministically when all are 0-session');
  assert.deepEqual(allZero[0].priorRegistrations?.map(r => r.nodeId), ['n_older']);

  // 3) Cross-network isolation: identical alias in different network_ids NEVER merges.
  const crossNet = placeAgents(makeOrg({
    unowned: [
      { nodeId: 'n_net_a', alias: 'Mac打包狗', networkId: 'net_A', departmentId: 'd_eng', updatedAt: '2026-10-29T01:00:00Z', sessionCount: 1 },
      { nodeId: 'n_net_b', alias: 'Mac打包狗', networkId: 'net_B', departmentId: 'd_eng', updatedAt: '2026-10-29T02:00:00Z', sessionCount: 1 },
    ],
  }), [], { recentDays: 0 });
  assert.equal(crossNet.length, 2, 'different network_id rows with same alias stay strictly isolated');
  assert.equal(crossNet[0].priorRegistrations, undefined);
  assert.equal(crossNet[1].priorRegistrations, undefined);

  // 4) parseDirectoryPage preserves network_id (fallback or row), created_at, last_seen_at, session_count.
  const page = parseDirectoryPage({
    agent_department_supported: true,
    people: [],
    agents_without_owner: [
      { node_id: 'n_1', alias: 'A', created_at: '2026-10-01 01:00:00', last_seen_at: null, session_count: 0 },
      { node_id: 'n_2', alias: 'A', network_id: 'net_explicit', updated_at: '2026-10-29T02:00:00Z', active_sessions: 2 },
    ],
  }, 'net_fallback');
  assert.equal(page.unowned[0].networkId, 'net_fallback');
  assert.equal(page.unowned[0].createdAt, '2026-10-01 01:00:00');
  assert.equal(page.unowned[0].sessionCount, 0);
  assert.equal(page.unowned[1].networkId, 'net_explicit');
  assert.equal(page.unowned[1].sessionCount, 2);

  // 5) Search deduplication: searching alias OR folded historical node_id returns exactly 1 aggregated agent.
  const byAlias = phoneSearch(org, placed, 'TM客户端基建牛');
  assert.equal(byAlias?.agents.length, 1, 'searching alias yields 1 aggregated entry, not 3');
  assert.equal(byAlias?.agents[0].nodeId, 'n_860f3e8b93');
  assert.equal(matchesPlacedAgentQuery(placed[0], 'n_ac5275c1'), true, 'searching folded historical node_id matches aggregated entry');
  const byOldId = phoneSearch(org, placed, 'n_ac5275c1');
  assert.equal(byOldId?.agents.length, 1);

  // 6) Bilingual zh/en formatting & i18n keys.
  for (const lang of ['zh', 'en'] as const) {
    setLanguagePreference(lang);
    const toggle = t('agentOrg.priorRegistrations', { count: 2 });
    const collapse = t('agentOrg.priorRegistrationsCollapse');
    assert.ok(toggle.includes('2') && toggle !== 'agentOrg.priorRegistrations', `${lang} badge copy present`);
    assert.notEqual(collapse, 'agentOrg.priorRegistrationsCollapse', `${lang} collapse copy present`);
    const meta = formatPriorRegistrationMeta(placed[0].priorRegistrations![0], {
      zeroSessions: t('agentOrg.priorZeroSessions'),
      sessionsCount: count => t('agentOrg.priorSessionsCount', { count }),
      neverOnline: t('agentOrg.priorNeverOnline'),
      createdAt: date => t('agentOrg.priorCreatedAt', { date }),
      lastSeen: date => t('agentOrg.priorLastSeen', { date }),
    });
    assert.ok(meta.includes('2026-10-15'), `${lang} meta includes creation date: ${meta}`);
    if (lang === 'zh') {
      assert.ok(meta.includes('0 会话') && meta.includes('从未上线'), `zh meta: ${meta}`);
    } else {
      assert.ok(meta.includes('0 sessions') && meta.includes('Never online'), `en meta: ${meta}`);
    }
  }
  setLanguagePreference('zh');

  // 7) AgentOrgScreen UI wiring & hygiene guard.
  const screenSrc = read('./AgentOrgScreen.tsx');
  assert.ok(screenSrc.includes('testID={`agent-org-prior-toggle-${agent.nodeId}`}'), 'AgentOrgScreen renders collapsible prior badge');
  assert.ok(screenSrc.includes('testID={`agent-org-prior-list-${agent.nodeId}`}'), 'AgentOrgScreen renders expandable prior list');
  assert.ok(screenSrc.includes('testID={`agent-org-prior-item-${reg.nodeId}`}'), 'AgentOrgScreen renders each prior registration node_id');
  assert.ok(screenSrc.includes('matchesPlacedAgentQuery(agent, needle)'), 'DepartmentDetail search uses matchesPlacedAgentQuery');
  assert.ok(!/\bconsole\.(log|info|warn|error|debug)\b/.test(read('./agent-org-model.ts')), 'agent-org-model.ts has zero console.* calls');

  console.log('PASS #2965: org (network_id, alias) deduplication, 0-session prior fold/expand, search & zh/en i18n verified');
}

run();
