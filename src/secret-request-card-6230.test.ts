// @ts-nocheck -- repository test scripts run directly under Bun.
// #6230 R0 (#88646) — SecretRequestCard 苹果极简重做 + Hub 保险库全量搜索一键映射 + 真实回执与 10 主题对比度回归。
// run: bun src/secret-request-card-6230.test.ts
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  buildVaultCatalogEntries,
  chatSecretCardScopeKey,
  filterVaultCatalogEntries,
  secretCardHeading,
  secretSavedAfter,
  secretSavedMessage,
  secretSaveErrorText,
  validateManualSecretDraft,
} from './chat-secret-request';
import {
  __resetChatSecretSavedMemoryForTest,
  chatSecretCardStatusText,
  isChatSecretSavedLocally,
  markChatSecretSavedLocally,
  runChatSecretAutoApply,
  type ChatSecretApplyState,
} from './chat-secret-auto-apply';
import { mixHex, resolvePalette, THEME_STYLE_IDS } from './theme';
import { pickAccessibleColor, wcagContrastRatio } from './codex-quota-model';

let passed = 0;
let failed = 0;
function ck(name: string, cond: boolean, detail?: unknown) {
  if (cond) {
    passed += 1;
    console.log(`PASS: ${name}`);
  } else {
    failed += 1;
    console.error(`FAIL: ${name}`, detail ?? '');
  }
}

async function main() {
  // ── 1. Section A: Heading dedup & fallback ──
  ck('A: secretCardHeading strips duplicate (KEY) from label',
    secretCardHeading({ key: 'DASHSCOPE_API_KEY', label: '闻星音色可用的百炼 API Key (DASHSCOPE_API_KEY)' }) === '闻星音色可用的百炼 API Key');
  ck('A: secretCardHeading falls back to 需要密钥 when label is missing or only equals key',
    secretCardHeading({ key: 'DASHSCOPE_API_KEY' }) === '需要密钥'
    && secretCardHeading({ key: 'DASHSCOPE_API_KEY', label: '(DASHSCOPE_API_KEY)' }) === '需要密钥'
    && secretCardHeading({ key: 'DASHSCOPE_API_KEY', label: 'DASHSCOPE_API_KEY' }) === '需要密钥');

  // ── 2. Section C: Full vault catalog ordering (NO 3-item truncation), dedup, confusable hints & local search ──
  {
    const rawItems = [
      { key: 'HUB_ALI_BAILIAN', description: '阿里百炼通用 API Key' },
      { key: 'OPENAI_API_KEY', description: 'OpenAI 密钥' },
      { key: 'DASHSCOPE_EXTRA_1', description: '相近 1' },
      { key: 'DASHSCOPE_EXTRA_2', description: '相近 2' },
      { key: 'DASHSCOPE_EXTRA_3', description: '相近 3' },
      { key: 'DASHSCOPE_EXTRA_4', description: '相近 4（不能被 3 条推荐截断）' },
      { key: 'TMPAT', description: '旧命名' },
      { key: 'TM_PAT', description: '新命名' },
      { key: 'HUB_ALI_BAILIAN', description: '重复项应去重' },
      { key: 'bad-key-name', description: '非法名应丢弃' },
      { key: 'Z_OTHER_KEY_1', description: '其他 1' },
      { key: 'Z_OTHER_KEY_2', description: '其他 2' },
    ];
    const entries = buildVaultCatalogEntries('DASHSCOPE_API_KEY', rawItems);
    const keys = entries.map(e => e.key);
    ck('C: buildVaultCatalogEntries keeps ALL valid deduped keys (never truncated to 3) and rejects invalid names',
      entries.length === 10
      && keys.includes('HUB_ALI_BAILIAN')
      && keys.includes('DASHSCOPE_EXTRA_4')
      && !keys.includes('bad-key-name'),
      keys);
    ck('C: suggested keys rank before other keys, including >3 suggested items',
      entries.slice(0, 4).every(e => e.tier === 'suggested')
      && entries[4].tier === 'other',
      entries.map(e => `${e.key}:${e.tier}`));
    const tmpat = entries.find(e => e.key === 'TMPAT');
    const tmPat = entries.find(e => e.key === 'TM_PAT');
    ck('C: confusable names (TMPAT / TM_PAT) are preserved separately with non-merging reminder',
      Boolean(tmpat && tmPat && tmpat.confusableWith?.includes('TM_PAT') && tmPat.confusableWith?.includes('TMPAT')),
      { tmpat, tmPat });

    const withExact = buildVaultCatalogEntries('DASHSCOPE_API_KEY', [
      ...rawItems,
      { key: 'DASHSCOPE_API_KEY', description: '精确同名' },
    ]);
    ck('C: exact match pins first with tier=exact',
      withExact[0]?.key === 'DASHSCOPE_API_KEY' && withExact[0]?.tier === 'exact');

    // Local search finds zero-similarity HUB_ALI_BAILIAN by key name or safe Chinese description
    const hitByName = filterVaultCatalogEntries(entries, 'bailian');
    const hitByDesc = filterVaultCatalogEntries(entries, '百炼');
    const hitNone = filterVaultCatalogEntries(entries, 'nonexistent_xyz_999');
    ck('C: local search finds zero-similarity HUB_ALI_BAILIAN over full catalog and handles no-match cleanly',
      hitByName.length === 1 && hitByName[0].key === 'HUB_ALI_BAILIAN'
      && hitByDesc.length === 1 && hitByDesc[0].key === 'HUB_ALI_BAILIAN'
      && hitNone.length === 0,
      { hitByName, hitByDesc, hitNone });
  }

  // ── 3. Section D: Manual validation, scope isolation & wake message (no hardcoded 下次启动) ──
  {
    ck('D: validateManualSecretDraft rejects empty, whitespace, NUL, >8192 UTF-8 bytes, and preserves valid raw values',
      !validateManualSecretDraft('DASHSCOPE_API_KEY', '').ok
      && !validateManualSecretDraft('DASHSCOPE_API_KEY', '   ').ok
      && !validateManualSecretDraft('DASHSCOPE_API_KEY', 'abc\0def').ok
      && !validateManualSecretDraft('DASHSCOPE_API_KEY', 'a'.repeat(8193)).ok
      && !validateManualSecretDraft('DASHSCOPE_API_KEY', '中'.repeat(2731)).ok // 8193 UTF-8 bytes
      && validateManualSecretDraft('DASHSCOPE_API_KEY', '  sk-raw-untrimmed-value  ').ok);

    const k1 = chatSecretCardScopeKey({ serverUrl: 'https://hub.a/', profileId: 'p1', token: 'tok_secret_A', networkId: 'net1', nodeId: 'n1', cardId: 'task_1' });
    const k2 = chatSecretCardScopeKey({ serverUrl: 'https://hub.a', profileId: 'p1', token: 'tok_secret_A', networkId: 'net1', nodeId: 'n1', cardId: 'task_2' });
    const k3 = chatSecretCardScopeKey({ serverUrl: 'https://hub.a', profileId: null, token: 'tok_secret_B', networkId: 'net1', nodeId: 'n1', cardId: 'task_1' });
    ck('D: scope key isolates Hub/account/network/node/cardId without leaking raw token',
      k1 !== k2 && k1 !== k3 && !k1.includes('tok_secret') && !k3.includes('tok_secret'),
      { k1, k2, k3 });

    __resetChatSecretSavedMemoryForTest();
    markChatSecretSavedLocally(k1, 'n1', 'DASHSCOPE_API_KEY', 'task_1');
    ck('D: key-rotation card (task_2, same key) does NOT inherit task_1 local saved state',
      isChatSecretSavedLocally(k1, 'n1', 'DASHSCOPE_API_KEY', 'task_1')
      && !isChatSecretSavedLocally(k2, 'n1', 'DASHSCOPE_API_KEY', 'task_2'));
    __resetChatSecretSavedMemoryForTest();

    const msg = secretSavedMessage({ key: 'DASHSCOPE_API_KEY', label: '闻星音色可用的百炼 API Key' });
    const legacyMsg = '🔑 已在卡片里保存「闻星音色可用的百炼 API Key」（DASHSCOPE_API_KEY），下次启动后作为环境变量 DASHSCOPE_API_KEY 可用。';
    ck('D: secretSavedMessage removes hardcoded 下次启动, omits vault source/query/value, and stays compatible with secretSavedAfter',
      !msg.includes('下次启动')
      && msg.startsWith('🔑 已在卡片里保存')
      && msg.includes('（DASHSCOPE_API_KEY）')
      && secretSavedAfter([{ content: msg, at: '2026-12-14T05:05:00Z', own: true }], 'DASHSCOPE_API_KEY', '2026-12-14T05:00:00Z')
      && secretSavedAfter([{ content: legacyMsg, at: '2026-12-14T05:05:00Z', own: true }], 'DASHSCOPE_API_KEY', '2026-12-14T05:00:00Z'),
      msg);

    ck('D: error texts for vault_mapping_unsupported, vault_key_missing, unconfirmed are human-readable',
      secretSaveErrorText('vault_mapping_unsupported').includes('异名映射')
      && secretSaveErrorText('vault_key_missing').includes('刷新目录')
      && secretSaveErrorText('unconfirmed').includes('保存结果待确认'));
  }

  // ── 4. Section D: Auto-apply offline / null / poll-exhaustion MUST NOT fake success or wake! ──
  {
    // 4a. hot_pending_idle with offline & null probes exhausting polls -> unconfirmed, 0 wake!
    const states1: ChatSecretApplyState[] = [];
    let wakes1 = 0;
    let restarts1 = 0;
    const probes1 = [null, { status: 'offline', inFlightCount: 0 }, { status: 'working', inFlightCount: 1 }, null];
    let idx1 = 0;
    const res1 = await runChatSecretAutoApply({
      activation: 'hot_pending_idle',
      signal: new AbortController().signal,
      pollMs: 0,
      maxBusyPolls: 4,
      onState: s => states1.push(s),
      restartNode: async () => { restarts1 += 1; return { ok: true }; },
      readNodeStatus: async () => probes1[idx1++] ?? null,
      onApplied: () => { wakes1 += 1; },
    });
    ck('D (#88646): hot_pending_idle NEVER treats null/offline/exhausted polls as applied (0 wake, 0 restart, ends unconfirmed)',
      res1 === 'unconfirmed' && wakes1 === 0 && restarts1 === 0 && states1.at(-1) === 'unconfirmed',
      { res1, wakes1, restarts1, states1 });

    // 4b. next_start restart accepted, but node stays offline / null through maxOnlinePolls -> unconfirmed, 0 wake!
    const states2: ChatSecretApplyState[] = [];
    let wakes2 = 0;
    const res2 = await runChatSecretAutoApply({
      activation: 'next_start',
      signal: new AbortController().signal,
      restartSettleMs: 0,
      onlinePollMs: 0,
      maxOnlinePolls: 3,
      onState: s => states2.push(s),
      restartNode: async () => ({ ok: true }),
      readNodeStatus: async () => ({ status: 'offline', inFlightCount: 0 }),
      onApplied: () => { wakes2 += 1; },
    });
    ck('D (#88646): finishAfterRestartAccepted NEVER treats offline/exhausted polls as applied (0 wake, ends unconfirmed)',
      res2 === 'unconfirmed' && wakes2 === 0 && states2.at(-1) === 'unconfirmed',
      { res2, wakes2, states2 });

    // 4c. hot_pending_idle recovers after offline blip -> only wakes once online idle is confirmed!
    let wakes3 = 0;
    let pollIdx3 = 0;
    const probes3 = [{ status: 'working', inFlightCount: 1 }, null, { status: 'offline' }, { status: 'idle', inFlightCount: 0 }];
    const res3 = await runChatSecretAutoApply({
      activation: 'hot_pending_idle',
      signal: new AbortController().signal,
      pollMs: 0,
      maxBusyPolls: 6,
      onState: () => {},
      restartNode: async () => ({ ok: true }),
      readNodeStatus: async () => probes3[pollIdx3++] ?? null,
      onApplied: () => { wakes3 += 1; },
    });
    ck('D (#88646): hot_pending_idle waits through null/offline and wakes exactly once when online idle returns',
      res3 === 'applied' && wakes3 === 1 && pollIdx3 === 4,
      { res3, wakes3, pollIdx3 });

    ck('D: chatSecretCardStatusText matches R0 #88646 copies',
      chatSecretCardStatusText('applied', 'hot_applied') === '已生效'
      && chatSecretCardStatusText('waiting_idle', 'hot_pending_idle') === '已保存，节点空闲后生效'
      && chatSecretCardStatusText('shadowed', 'shadowed').includes('同名启动配置覆盖')
      && chatSecretCardStatusText('unconfirmed', null).includes('保存结果待确认'));
  }

  // ── 5. DoD 4: 10-theme WCAG 2.1 contrast math across all states ──
  {
    const fails: string[] = [];
    for (const style of THEME_STYLE_IDS) {
      for (const mode of ['light', 'dark'] as const) {
        const p = resolvePalette(mode, style);
        const onAcc = pickAccessibleColor(p.onAccent, p.accent, 4.5, p.onAccent);
        const pressedBg = mixHex(p.accent, p.onAccent.toLowerCase() === '#ffffff' ? '#000000' : '#ffffff', 0.14);
        const checks: [string, number, number][] = [
          ['textPrimary/card', wcagContrastRatio(pickAccessibleColor(p.text, p.card, 4.5, p.text), p.card), 4.5],
          ['textSecondary/card', wcagContrastRatio(pickAccessibleColor(p.textSecondary, p.card, 4.5, p.text), p.card), 4.5],
          ['insetTextSecondary/subtle', wcagContrastRatio(pickAccessibleColor(p.textSecondary, p.subtleFill, 4.5, p.text), p.subtleFill), 4.5],
          ['onAccent/accent', wcagContrastRatio(onAcc, p.accent), 4.5],
          ['onAccent/pressed', wcagContrastRatio(onAcc, pressedBg), 4.5],
          ['errorText/card', wcagContrastRatio(pickAccessibleColor(p.failed, p.card, 4.5, p.text), p.card), 4.5],
          ['errorIcon/card', wcagContrastRatio(pickAccessibleColor(p.failed, p.card, 3.0, p.text), p.card), 3.0],
          ['successText/card', wcagContrastRatio(pickAccessibleColor(p.running, p.card, 4.5, p.text), p.card), 4.5],
          ['warningText/card', wcagContrastRatio(pickAccessibleColor(p.blocked, p.card, 4.5, p.text), p.card), 4.5],
          ['focusRing/card', wcagContrastRatio(pickAccessibleColor(p.accent, p.card, 3.0, p.text), p.card), 3.0],
          ['focusRing/input', wcagContrastRatio(pickAccessibleColor(p.accent, p.inputBg, 3.0, p.text), p.inputBg), 3.0],
          ['focusRing/tonal', wcagContrastRatio(pickAccessibleColor(p.accent, p.tonalBg, 3.0, p.text), p.tonalBg), 3.0],
          // #6230 R1 DoD 4: solid primary button offset focus ring (gap vs solid accent AND outer ring vs card surface)
          ['solidPrimaryGap/accent', wcagContrastRatio(p.card, p.accent), 3.0],
          ['solidPrimaryRing/card', wcagContrastRatio(pickAccessibleColor(p.accent, p.card, 3.0, p.text), p.card), 3.0],
        ];
        for (const [label, ratio, min] of checks) {
          if (ratio < min) fails.push(`${style}/${mode} ${label}=${ratio.toFixed(2)}<${min}`);
        }
      }
    }
    ck('DoD 4: all 5 themes × light/dark (10 combos) pass WCAG 2.1 contrast across default/pressed/focus/solid-primary-focus/error/success/warning',
      fails.length === 0, fails.join('; '));
  }

  // ── 6. Source wiring checks ──
  {
    const dir = import.meta.dir;
    const chatCardSrc = readFileSync(join(dir, 'ChatSecretCard.tsx'), 'utf8');
    const cardSrc = readFileSync(join(dir, 'SecretRequestCard.tsx'), 'utf8');
    const chatScreenSrc = readFileSync(join(dir, 'ChatScreen.tsx'), 'utf8');
    ck('Wiring: ChatSecretCard uses synchronous submittingRef mutex, buildVaultCatalogEntries (full catalog), and fetchHubNode by nodeId',
      chatCardSrc.includes('submittingRef.current')
      && chatCardSrc.includes('buildVaultCatalogEntries(')
      && chatCardSrc.includes('fetchHubNode(cfg, { nodeId: request.nodeId })')
      && !chatCardSrc.includes('matchVaultKeysForRequest('));
    ck('Wiring: ChatSecretCard preserves applyState & vaultNote on live alreadySaved flip and avoids catalog refetch across saving/error',
      chatCardSrc.includes('}, [scopeKey, request.nodeId, request.key, cardId, normalizedTargetNodeId]);')
      && chatCardSrc.includes('const needCatalog = phase !== \'saved\' && !readOnly && Boolean(cfg.networkId);')
      && chatCardSrc.includes('}, [cfg.serverUrl, cfg.token, cfg.networkId, catalogScopeKey, catalogAttempt, needCatalog]);'));
    ck('Wiring (R1 DoD 1/3): ChatSecretCard enters same-scope nodeForbidden read-only on forbidden, blocks targetNodeId conflict, and matches status strictly by node_id',
      chatCardSrc.includes('const [nodeForbidden, setNodeForbidden] = useState(false);')
      && chatCardSrc.includes('const nodeTargetConflict = Boolean(normalizedTargetNodeId && normalizedTargetNodeId !== request.nodeId);')
      && chatCardSrc.includes('if (listed.kind === \'forbidden\') {')
      && chatCardSrc.includes('if (put.kind === \'forbidden\') {')
      && chatCardSrc.includes('const hit = (sessions ?? []).find(s => s.node_id === request.nodeId);')
      && !chatCardSrc.includes('s.node_id ? s.node_id === request.nodeId : Boolean(alias'));
    ck('Wiring (R1 DoD 2/4): SecretRequestCard clears value immediately on submit, resets all state on scopeKey change, uses solid primary offset focus ring & fixed desktop submit width',
      cardSrc.includes('setValue(\'\');\n    setShown(false);\n    onSave(toSubmit);')
      && cardSrc.includes('const webSolidPrimaryFocusRing =')
      && cardSrc.includes('width: 112, minWidth: 112, flexShrink: 0')
      && cardSrc.includes('const fullScopeResetKey ='));
    ck('Wiring: ChatScreen passes cardId, targetNodeId, matched alias, desktop, availableWidth & conflict-safe canWriteNode to ChatSecretCard',
      chatScreenSrc.includes('cardId={msgKey(item)}')
      && chatScreenSrc.includes('targetNodeId={targetNode?.node_id ?? wantedNodeId ?? null}')
      && chatScreenSrc.includes('availableWidth={Math.max(1, replyCap.maxWidth')
      && chatScreenSrc.includes('alias={(targetNode?.node_id ?? wantedNodeId ?? null) === secretCard.nodeId ? alias : undefined}'));
  }

  console.log(`\nsecret-request-card-6230: ${passed}/${passed + failed} passed`);
  if (failed > 0) process.exit(1);
}

void main();
