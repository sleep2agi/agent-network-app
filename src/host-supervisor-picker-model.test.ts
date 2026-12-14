// #6160 — Unit tests for host-supervisor-picker-model.ts and 10-palette WCAG contrast matrix.
// Self-executing under `bun src/host-supervisor-picker-model.test.ts` (run by `npm test`).

import { readFileSync } from 'node:fs';
import type { HostSupervisorDaemon } from './api';
import {
  buildHostPickerRows,
  clearHostPickerRestoreState,
  createHostPickerGuard,
  createHostPickerLoadGate,
  ensureUiContrast,
  filterHostPickerRows,
  HOST_PICKER_SEARCH_THRESHOLD,
  hostPickerRestoreKey,
  isHostDaemonEnterable,
  isHostPickerAuthLossError,
  loadHostPickerRestoreState,
  readyHostCounts,
  middleTruncate,
  saveHostPickerRestoreState,
  selectEnterableHostDaemon,
  shouldShowHostPickerSearch,
  stripLeadingDaemonPrefix,
  summarizeDaemonRuntimes,
  summarizeDaemonSecretKeys,
  wcagContrastRatio,
} from './host-supervisor-picker-model';
import { resolvePalette, THEME_STYLE_IDS, type ThemeMode } from './theme';

let passed = 0;
let total = 0;
function check(name: string, cond: boolean, detail?: string) {
  total++;
  if (cond) {
    passed++;
    console.log(`  ✓ ${name}`);
  } else {
    console.error(`  ✗ ${name}${detail ? ` — ${detail}` : ''}`);
  }
}

const NOW = Date.UTC(2026, 11, 12, 23, 30, 0);
const RECENT = new Date(NOW - 5_000).toISOString();

function makeDaemon(overrides: Partial<HostSupervisorDaemon> & { daemon_node_id: string }): HostSupervisorDaemon {
  return {
    alias: 'daemon-box',
    hostname: 'box.local',
    online: true,
    last_seen_at: RECENT,
    can_create_nodes: true,
    create_capability_observed_ms_ago: 1_000,
    host_telemetry: { alert_level: 'green', cpu_cores: 16, mem_gb: 31 },
    runtimes_supported: ['claude-code-cli', 'codex-app-server'],
    ...overrides,
  };
}

// #6256 — Count hosts rather than probes, and only when a daemon could create the runtime.
{
  const ready = { ok: true, state: 'ready' };
  const ids = ['codex-app-server', 'codex-sdk', 'claude-code-cli', 'antigravity-acp', 'opencode-cli'];
  const base = { runtime_readiness: Object.fromEntries(ids.map(id => [id, ready])), runtimes_supported: ids };
  const stale = makeDaemon({ ...base, daemon_node_id: 'windows', host_platform: 'win32',
    runtimes_supported: ['codex-app-server'], windows_runtime_boundaries: {
      'codex-app-server': { runtime: 'codex-app-server', kind: 'cli_only', daemon_create_supported: false, cli_path_available: true, reason: 'CLI only' },
    } });
  const rows = buildHostPickerRows([
    makeDaemon({ ...base, daemon_node_id: 'a', alias: 'daemon-studio' }),
    makeDaemon({ ...base, daemon_node_id: 'b', runtimes_supported: ['opencode-cli'] }),
    makeDaemon({ ...base, daemon_node_id: 'c', online: false }),
    makeDaemon({ ...base, daemon_node_id: 'd', can_create_nodes: false, create_nodes_blocked_reason: 'no_permission' }),
    makeDaemon({ ...base, daemon_node_id: 'e', runtime_readiness: undefined }),
    makeDaemon({ ...base, daemon_node_id: 'f', runtime_readiness: { 'codex-sdk': { state: 'ready', ok: false } } }),
    makeDaemon({ ...base, daemon_node_id: 'g', can_create_nodes: undefined }),
    stale,
  ], NOW, { hasOnPicked: true });
  const totals = readyHostCounts(rows);
  check('two Codex backends count as one host', totals.get('codex') === 1 && totals.get('opencode') === 2);
  check('runtime and host queries compose', filterHostPickerRows(rows, 'STUDIO', 'opencode').length === 1 && !filterHostPickerRows(rows, 'other', 'codex').length);
  check('only positive, declared, creatable probes qualify', filterHostPickerRows(rows, '', 'codex').map(r => r.id).join(',') === 'a');
  check('Windows explicit deny overrides positive ready probe', !rows.find(r => r.id === 'windows')?.readyBrands.length);
  check('OpenCode CLI is searchable by backend ID', filterHostPickerRows(rows, 'opencode-cli').length === 2);
  for (const query of ['codex', 'Claude Code', 'AGY', '反重力', 'codex-app-server']) {
    check('ready alias ' + query + ' is searchable', filterHostPickerRows(rows, query).map(r => r.id).join(',') === 'a');
  }
  check('ready brand names are read aloud', rows.some(r => r.id === 'a' && r.accessibilityLabel.includes('Codex')));
}

// 1. Display name stripping, fallback, disambiguation, middle truncation (never mutates original daemon)
{
  check('stripLeadingDaemonPrefix strips system daemon- once only', stripLeadingDaemonPrefix('daemon-vansins-Mac-mini') === 'vansins-Mac-mini');
  check('stripLeadingDaemonPrefix preserves second daemon- if doubled', stripLeadingDaemonPrefix('daemon-daemon-prod') === 'daemon-prod');
  check('stripLeadingDaemonPrefix keeps bare daemon-', stripLeadingDaemonPrefix('daemon-') === 'daemon-');
  check('middleTruncate keeps identifiable tail segment', (() => {
    const out = middleTruncate('very-long-production-cluster-us-west-2-node-09', 26);
    return Array.from(out).length <= 26 && out.includes('…') && out.endsWith('node-09');
  })());

  const d1 = makeDaemon({ daemon_node_id: 'n_1111aaaa', alias: 'daemon-mac-mini', hostname: 'mini-a.local' });
  const d2 = makeDaemon({ daemon_node_id: 'n_2222bbbb', alias: 'daemon-mac-mini', hostname: 'mini-b.local' });
  const d3 = makeDaemon({ daemon_node_id: 'n_3333cccc', alias: 'daemon-mac-mini', hostname: 'mini-b.local' });
  const dEmptyAlias = makeDaemon({ daemon_node_id: 'n_4444dddd', alias: '  ', hostname: 'fallback-host' });
  const dEmptyAll = makeDaemon({ daemon_node_id: 'n_5555eeee9999', alias: '', hostname: '' });
  const dUnique = makeDaemon({ daemon_node_id: 'n_6666ffff', alias: 'daemon-vansins-Mac-mini', hostname: 'vansins-Mac-mini.local' });

  const rows = buildHostPickerRows([d1, d2, d3, dEmptyAlias, dEmptyAll, dUnique], NOW, { hasOnPicked: true, maxNameChars: 48 });
  check('unique server strips daemon- and does not append hostname', rows[5].displayName === 'vansins-Mac-mini', rows[5].displayName);
  check('original daemon object is untouched and preserved by reference', rows[5].daemon === dUnique && dUnique.alias === 'daemon-vansins-Mac-mini');
  check('duplicate name adds distinct hostname', rows[0].displayName === 'mac-mini (mini-a.local)', rows[0].displayName);
  check('still-duplicate name + same hostname reveals unique short ID suffix',
    rows[1].displayName.includes('mini-b.local') && rows[2].displayName.includes('mini-b.local') && rows[1].displayName !== rows[2].displayName,
    `${rows[1].displayName} vs ${rows[2].displayName}`);
  check('empty alias falls back to hostname', rows[3].displayName === 'fallback-host', rows[3].displayName);
  check('empty alias & hostname falls back to short ID', rows[4].displayName === 'eeee9999', rows[4].displayName);

  // Long duplicate names sharing the same trailing hostname domain must stay distinguishable after truncation
  const longA = makeDaemon({
    daemon_node_id: 'n_long_aaaa',
    alias: 'daemon-very-long-production-cluster-us-west',
    hostname: 'cluster-node-01.internal.corp',
  });
  const longB = makeDaemon({
    daemon_node_id: 'n_long_bbbb',
    alias: 'daemon-very-long-production-cluster-us-west',
    hostname: 'cluster-node-02.internal.corp',
  });
  const longRows = buildHostPickerRows([longA, longB], NOW, { hasOnPicked: true, maxNameChars: 28 });
  check('long duplicate names with shared domain tail stay distinct after truncation',
    longRows[0].displayName !== longRows[1].displayName,
    `${longRows[0].displayName} vs ${longRows[1].displayName}`);
}

// 2. Runtime readiness & secret keys compact summaries
{
  const mixedReady = makeDaemon({
    daemon_node_id: 'd_rt_1',
    runtimes_supported: ['a', 'a', 'b', 'c', 'd'],
    runtime_readiness: {
      a: { ok: true, state: 'ready' },
      b: { ok: true, state: 'ready' },
      c: { ok: false, state: 'unknown', reason: 'timeout' },
      d: { ok: false, state: 'missing_cli', reason: 'no cli' },
      e: { ok: true, state: 'ready' },
    },
  });
  check('readiness counts ONLY deduped ready entries (unknown/blocked excluded)', summarizeDaemonRuntimes(mixedReady) === '3 种运行时就绪', String(summarizeDaemonRuntimes(mixedReady)));

  const zeroReady = makeDaemon({
    daemon_node_id: 'd_rt_0',
    runtimes_supported: ['a', 'b'],
    runtime_readiness: {
      a: { ok: false, state: 'unknown' },
      b: { ok: false, state: 'missing_cli' },
    },
  });
  check('readiness with 0 ready does not claim ready', summarizeDaemonRuntimes(zeroReady) === '暂无就绪运行时', String(summarizeDaemonRuntimes(zeroReady)));

  const declaredOnly = makeDaemon({
    daemon_node_id: 'd_rt_decl',
    runtimes_supported: ['claude-code-cli', 'codex-app-server', 'claude-code-cli'],
    runtime_readiness: undefined,
  });
  check('declared-only runtimes renders 支持 N 种运行时 (deduped)', summarizeDaemonRuntimes(declaredOnly) === '支持 2 种运行时', String(summarizeDaemonRuntimes(declaredOnly)));

  const noRt = makeDaemon({ daemon_node_id: 'd_rt_none', runtimes_supported: [], runtime_readiness: undefined });
  check('missing runtimes omits runtime segment', summarizeDaemonRuntimes(noRt) === null);

  const emptyMapWithDeclared = makeDaemon({
    daemon_node_id: 'd_rt_empty_map',
    runtimes_supported: ['claude-code-cli', 'codex-app-server'],
    runtime_readiness: {},
  });
  check('empty runtime_readiness {} falls back to 支持 N 种运行时 without claiming ready',
    summarizeDaemonRuntimes(emptyMapWithDeclared) === '支持 2 种运行时',
    String(summarizeDaemonRuntimes(emptyMapWithDeclared)));

  const kUnknown = summarizeDaemonSecretKeys(undefined);
  const kEmpty = summarizeDaemonSecretKeys([]);
  const kSome = summarizeDaemonSecretKeys(['OPENAI_API_KEY', 'GITHUB_TOKEN', 'OPENAI_API_KEY']);
  check('secret keys: unknown keeps 3-state kind & omits note', kUnknown.view.kind === 'unknown' && kUnknown.note === null);
  check('secret keys: empty [] keeps kind=none & omits anxious text', kEmpty.view.kind === 'none' && kEmpty.note === null);
  check('secret keys: some keeps kind=some & compact count note', kSome.view.kind === 'some' && kSome.note === '已授权 2 项密钥', String(kSome.note));
}

// 3. Availability, unknown capability, offline, no-permission, blocked, browse-only (!hasOnPicked)
{
  const dReady = makeDaemon({
    daemon_node_id: 'd_ok',
    alias: 'daemon-vansins-Mac-mini',
    host_telemetry: { alert_level: 'green', cpu_cores: 16, mem_gb: 31 },
    runtime_readiness: {
      r1: { state: 'ready' }, r2: { state: 'ready' }, r3: { state: 'ready' }, r4: { state: 'ready' },
      r5: { state: 'ready' }, r6: { state: 'ready' }, r7: { state: 'ready' }, r8: { state: 'ready' },
    },
    allowed_secret_keys: [],
  });
  const dUnknown = makeDaemon({
    daemon_node_id: 'd_unk',
    alias: 'daemon-legacy-box',
    can_create_nodes: undefined,
    create_capability_observed_ms_ago: undefined,
    runtimes_supported: ['claude-agent-sdk', 'codex-sdk'],
  });
  const dOffline = makeDaemon({ daemon_node_id: 'd_off', alias: 'daemon-off', online: false });
  const dNoPerm = makeDaemon({
    daemon_node_id: 'd_noperm',
    alias: 'daemon-locked',
    can_create_nodes: false,
    create_nodes_blocked_reason: 'permission_denied',
  });
  const dBlocked = makeDaemon({
    daemon_node_id: 'd_blk',
    alias: 'daemon-broken',
    can_create_nodes: false,
    create_nodes_blocked_reason: 'anet_bin_missing',
  });
  const dOldVer = makeDaemon({
    daemon_node_id: 'd_old',
    alias: 'daemon-oldver',
    can_create_nodes: false,
    create_nodes_blocked_reason: 'unsupported_version',
  });

  const rows = buildHostPickerRows([dReady, dUnknown, dOffline, dNoPerm, dBlocked, dOldVer], NOW, { hasOnPicked: true });
  check('ready row matches spec subtitle & has interactive=true',
    rows[0].subtitle === '在线 · 16 核 · 31 GB · 8 种运行时就绪' && rows[0].interactive && rows[0].secretNote === null,
    rows[0].subtitle);
  check('unknown capability is NOT false: enterable=true, shows 创建能力未上报, never claims ready or old version',
    rows[1].statusKind === 'unknown_capability' && rows[1].enterable && rows[1].interactive && rows[1].subtitle.includes('创建能力未上报') && !rows[1].subtitle.includes('旧版') && !rows[1].subtitle.includes('就绪'),
    rows[1].subtitle);
  check('offline row is readonly with 离线 · 等待重新连接',
    !rows[2].enterable && !rows[2].interactive && rows[2].subtitle === '离线 · 等待重新连接',
    rows[2].subtitle);
  check('no-permission row is readonly with 无创建权限 · 请联系管理员',
    !rows[3].enterable && !rows[3].interactive && rows[3].subtitle === '无创建权限 · 请联系管理员',
    rows[3].subtitle);
  check('blocked row is readonly with 暂不可创建 · 请检查服务器 and preserves diagnosticDetail',
    !rows[4].enterable && !rows[4].interactive && rows[4].subtitle === '暂不可创建 · 请检查服务器' && !!rows[4].diagnosticDetail?.includes('anet_bin_missing'),
    `${rows[4].subtitle} | ${rows[4].diagnosticDetail}`);
  check('explicit unsupported version blocked row shows 暂不可创建 · 请升级服务器',
    !rows[5].enterable && rows[5].subtitle === '暂不可创建 · 请升级服务器',
    rows[5].subtitle);

  // Browse-only host (no onPicked callback): ALL rows are static (interactive=false)
  const staticRows = buildHostPickerRows([dReady, dUnknown], NOW, { hasOnPicked: false });
  check('browse-only host (!hasOnPicked) renders static rows (interactive=false)', staticRows.every((r) => !r.interactive));
  check('isHostDaemonEnterable matches row enterability',
    isHostDaemonEnterable(dReady, NOW) && isHostDaemonEnterable(dUnknown, NOW) && !isHostDaemonEnterable(dOffline, NOW) && !isHostDaemonEnterable(dBlocked, NOW) && !isHostDaemonEnterable(dNoPerm, NOW));

  // DoD #2 click re-verification & rapid double-click guard
  const liveList = [dReady, dUnknown, dOffline, dNoPerm, dBlocked, dOldVer];
  check('selectEnterableHostDaemon returns exact original object for ready & unknown',
    selectEnterableHostDaemon('d_ok', liveList, NOW, true) === dReady
    && selectEnterableHostDaemon('d_unk', liveList, NOW, true) === dUnknown);
  check('selectEnterableHostDaemon rejects offline, no-permission, blocked, vanished, and no-callback host',
    selectEnterableHostDaemon('d_off', liveList, NOW, true) === null
    && selectEnterableHostDaemon('d_noperm', liveList, NOW, true) === null
    && selectEnterableHostDaemon('d_blk', liveList, NOW, true) === null
    && selectEnterableHostDaemon('d_vanished', liveList, NOW, true) === null
    && selectEnterableHostDaemon('d_ok', liveList, NOW, false) === null);

  const guard = createHostPickerGuard(600);
  const firstPick = guard.tryPick('d_ok', liveList, NOW, true);
  const rapidSecondPick = guard.tryPick('d_ok', liveList, NOW + 80, true);
  const afterCooldownPick = guard.tryPick('d_ok', liveList, NOW + 650, true);
  check('createHostPickerGuard fires once on rapid double-click and unlocks after cooldown',
    firstPick === dReady && rapidSecondPick === null && afterCooldownPick === dReady);

  // Out-of-order concurrent load race guard (A slow, B fast) — #88032
  // Case 1: B finishes first with 401 auth loss -> clears daemonsRef; stale success A arrives late -> discarded, onPicked=0
  {
    const gate = createHostPickerLoadGate();
    let currentDaemons: HostSupervisorDaemon[] = [dReady];
    let pickedCount = 0;
    const ticketA = gate.begin();
    const ticketB = gate.begin();
    // B arrives first (401 auth loss)
    if (gate.isCurrent(ticketB)) currentDaemons = [];
    // A arrives late with stale 200 payload containing dReady
    if (gate.isCurrent(ticketA)) currentDaemons = [dReady];
    if (selectEnterableHostDaemon('d_ok', currentDaemons, NOW, true)) pickedCount++;
    check('race A-slow B-fast (B=401 auth loss): stale A discarded, list stays empty, onPicked=0',
      currentDaemons.length === 0 && pickedCount === 0);
  }
  // Case 2: B finishes first with d_ok removed -> stale success A arrives late -> discarded, d_ok not restored, onPicked=0
  {
    const gate = createHostPickerLoadGate();
    let currentDaemons: HostSupervisorDaemon[] = [dReady, dUnknown];
    let pickedCount = 0;
    const ticketA = gate.begin();
    const ticketB = gate.begin();
    // B arrives first with d_ok removed
    if (gate.isCurrent(ticketB)) currentDaemons = [dUnknown];
    // A arrives late with stale list still containing d_ok
    if (gate.isCurrent(ticketA)) currentDaemons = [dReady, dUnknown];
    if (selectEnterableHostDaemon('d_ok', currentDaemons, NOW, true)) pickedCount++;
    check('race A-slow B-fast (B removes target): stale A discarded, removed row not restored, onPicked=0',
      currentDaemons.length === 1 && currentDaemons[0] === dUnknown && pickedCount === 0);
  }
  // Case 3: scope change / unmount invalidates in-flight tickets
  {
    const gate = createHostPickerLoadGate();
    const ticketOldScope = gate.begin();
    gate.invalidate();
    check('loadGate.invalidate discards in-flight tickets from prior cfg/network scope', !gate.isCurrent(ticketOldScope));
  }
}

// 4. Search threshold (4 vs 5), local matching (displayName / alias / hostname, case & trim), auth loss, restore cache
{
  check('search threshold is 5 (4 hidden, 5 shown)', HOST_PICKER_SEARCH_THRESHOLD === 5 && !shouldShowHostPickerSearch(4) && shouldShowHostPickerSearch(5));
  const daemons = [
    makeDaemon({ daemon_node_id: 'd1', alias: 'daemon-Mac-Studio', hostname: 'studio-01.lan' }),
    makeDaemon({ daemon_node_id: 'd2', alias: 'daemon-gpu-box', hostname: 'h100-east.internal' }),
  ];
  const rows = buildHostPickerRows(daemons, NOW, { hasOnPicked: true });
  check('search matches displayName ignoring case & spaces', filterHostPickerRows(rows, '  mac-studio ').length === 1);
  check('search matches original daemon- alias', filterHostPickerRows(rows, 'DAEMON-GPU').length === 1);
  check('search matches hostname', filterHostPickerRows(rows, 'h100-east').length === 1);
  check('search returns 0 on non-matching query', filterHostPickerRows(rows, 'does-not-exist').length === 0);

  check('isHostPickerAuthLossError detects 401/403/unauthorized/forbidden',
    isHostPickerAuthLossError('HTTP 401') && isHostPickerAuthLossError('HTTP 403') && isHostPickerAuthLossError('unauthorized') && !isHostPickerAuthLossError('HTTP 500') && !isHostPickerAuthLossError('network timeout'));

  const key = hostPickerRestoreKey('http://hub.local', 'net_1');
  clearHostPickerRestoreState();
  saveHostPickerRestoreState(key, { query: 'mac', scrollOffset: 240, focusedDaemonId: 'd1' });
  const restored = loadHostPickerRestoreState(key);
  check('restore cache saves & loads query/scrollOffset/focusedDaemonId', restored?.query === 'mac' && restored?.scrollOffset === 240 && restored?.focusedDaemonId === 'd1');
  clearHostPickerRestoreState(key);
  check('clearHostPickerRestoreState clears key', loadHostPickerRestoreState(key) === null);
}

// 5. DoD #5: 5 themes x light/dark (10 palettes) WCAG 2.1 contrast verification
{
  const modes: readonly ThemeMode[] = ['light', 'dark'];
  for (const style of THEME_STYLE_IDS) {
    for (const mode of modes) {
      const p = resolvePalette(mode, style);
      const label = `${style}/${mode}`;
      check(`${label} text on card >= 4.5 (${wcagContrastRatio(p.text, p.card).toFixed(2)})`, wcagContrastRatio(p.text, p.card) >= 4.5);
      check(`${label} textSecondary on card >= 4.5 (${wcagContrastRatio(p.textSecondary, p.card).toFixed(2)})`, wcagContrastRatio(p.textSecondary, p.card) >= 4.5);
      check(`${label} text on subtleFill >= 4.5 (${wcagContrastRatio(p.text, p.subtleFill).toFixed(2)})`, wcagContrastRatio(p.text, p.subtleFill) >= 4.5);
      check(`${label} textSecondary on subtleFill >= 4.5 (${wcagContrastRatio(p.textSecondary, p.subtleFill).toFixed(2)})`, wcagContrastRatio(p.textSecondary, p.subtleFill) >= 4.5);
      check(`${label} text on rowHover >= 4.5 (${wcagContrastRatio(p.text, p.rowHover).toFixed(2)})`, wcagContrastRatio(p.text, p.rowHover) >= 4.5);
      check(`${label} textSecondary on rowHover >= 4.5 (${wcagContrastRatio(p.textSecondary, p.rowHover).toFixed(2)})`, wcagContrastRatio(p.textSecondary, p.rowHover) >= 4.5);

      for (const [dotName, rawDot] of [
        ['running', p.running],
        ['blocked', p.blocked],
        ['failed', p.failed],
        ['rest', p.rest],
      ] as const) {
        const eff = ensureUiContrast(rawDot, [p.card, p.rowHover], p.text, 3.0);
        const minR = Math.min(wcagContrastRatio(eff, p.card), wcagContrastRatio(eff, p.rowHover));
        check(`${label} dot(${dotName}) >= 3.0 on card & rowHover (${minR.toFixed(2)}, ${eff})`, minR >= 3.0);
      }
      const chev = ensureUiContrast(p.textSecondary, [p.card, p.rowHover], p.text, 3.0);
      check(`${label} chevron >= 3.0 on card & rowHover`, Math.min(wcagContrastRatio(chev, p.card), wcagContrastRatio(chev, p.rowHover)) >= 3.0);
      const clr = ensureUiContrast(p.textSecondary, [p.subtleFill, p.rowHover, p.card], p.text, 3.0);
      check(`${label} clear icon >= 3.0 on subtleFill, rowHover & card`, Math.min(wcagContrastRatio(clr, p.subtleFill), wcagContrastRatio(clr, p.rowHover), wcagContrastRatio(clr, p.card)) >= 3.0);
      const ring = ensureUiContrast(p.accent, [p.card, p.rowHover, p.subtleFill, p.bg], p.text, 3.0);
      check(`${label} 2px focus ring >= 3.0 on card/rowHover/subtleFill/bg`, Math.min(wcagContrastRatio(ring, p.card), wcagContrastRatio(ring, p.rowHover), wcagContrastRatio(ring, p.subtleFill), wcagContrastRatio(ring, p.bg)) >= 3.0);
      const copyDone = ensureUiContrast(p.running, [p.subtleFill], p.text, 4.5);
      check(`${label} copy-done label >= 4.5 on subtleFill`, wcagContrastRatio(copyDone, p.subtleFill) >= 4.5);
    }
  }
}

// 6. Source-level invariants on HostSupervisorPickerScreen.tsx (#88025)
{
  const src = readFileSync(new URL('./HostSupervisorPickerScreen.tsx', import.meta.url), 'utf8');
  check('picker removes duplicate 选择服务器 subtitle, radio, Footer, and 下一步',
    !src.includes('选择服务器（') && !src.includes('daemon-radio') && !src.includes('picker-next') && !src.includes('function Footer'));
  check('picker removes 机器 ID footnote and readiness chips/+N',
    !src.includes('机器 ID') && !src.includes('readiness-chip-') && !src.includes('readiness-more'));
  check('picker removes Alert.alert placeholder popup', !src.includes('Alert.alert'));
  check('picker never dims disabled/readonly rows via opacity', !src.includes('opacity: 0.5') && !src.includes('opacity: 0.4'));
  check('picker preserves LocalDaemonSetupCard desktop Local Hub gate',
    src.includes("cfg.profileId === LOCAL_HUB_PROFILE_ID && isTauriDesktop() ? <LocalDaemonSetupCard"));
  check('picker guards concurrent load() with scope + monotonic sequence gate (#88032)',
    src.includes('createHostPickerLoadGate()') && src.includes('loadGateRef.current.isCurrent(ticket)'));
  check('picker searchInput has >=44px direct hit height (#88032)',
    /searchInput:\s*\{[\s\S]*?height:\s*44/.test(src));
}

console.log(`\n${passed}/${total} passed`);
process.exit(passed === total ? 0 : 1);
