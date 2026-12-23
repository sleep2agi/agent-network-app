import { readFileSync } from 'node:fs';
import {
  buildNodeInboxPath,
  canRetryInboxResult,
  createNodeInboxRequestGuard,
  fetchNodeInbox,
  hasNoticeMessages,
  nodeInboxScopeKey,
  normalizeInboxPreview,
  parseNodeInboxResponse,
  readSessionInboxPending,
  shortInboxMessageId,
} from './node-inbox';
import { nodeInboxTranslations } from './i18n-node-inbox';
import { setLanguagePreference, t } from './i18n';

let passed = 0;
let total = 0;
const ck = (name: string, ok: boolean, detail?: unknown) => {
  total++;
  if (ok) {
    passed++;
    console.log(`PASS: ${name}`);
  } else {
    console.error(`FAIL: ${name}`, detail ?? '');
  }
};

async function run() {
  // 1. URL & query encoding
  const encodedPath = buildNodeInboxPath('通信鸽 4号/测试', 30);
  ck(
    'buildNodeInboxPath encodes alias and defaults limit=30',
    encodedPath === '/api/inbox?alias=%E9%80%9A%E4%BF%A1%E9%B8%BD+4%E5%8F%B7%2F%E6%B5%8B%E8%AF%95&limit=30'
      || encodedPath === '/api/inbox?alias=%E9%80%9A%E4%BF%A1%E9%B8%BD%204%E5%8F%B7%2F%E6%B5%8B%E8%AF%95&limit=30',
    encodedPath,
  );
  const netPath = buildNodeInboxPath('node-a', 500, 'net_123');
  ck(
    'buildNodeInboxPath clamps limit<=200 and appends optional network_id',
    netPath === '/api/inbox?alias=node-a&limit=200&network_id=net_123',
    netPath,
  );

  // 2. pending > 0 with both task (is_task=true) and notice (is_task=false)
  const seenCalls: { url: string; auth: string | null }[] = [];
  const resWithItems = await fetchNodeInbox('https://hub.example.test/', 'utok_secret_123', '通信鸽4号', {
    networkId: 'net_alpha',
    fetchImpl: (async (input, init) => {
      const headers = new Headers(init?.headers);
      seenCalls.push({ url: String(input), auth: headers.get('Authorization') });
      return new Response(
        JSON.stringify({
          ok: true,
          alias: '通信鸽4号',
          pending: 5,
          returned: 2,
          scope: 'delegated',
          messages: [
            {
              id: 'msg_1234567890abcdef',
              from: '通信鸽',
              at: '2026-12-23T16:40:00.000Z',
              preview: '请执行   #4987\n客户端收件箱入口补齐',
              acked: false,
              is_task: true,
            },
            {
              id: 'msg_notice_99',
              from: '运维欧',
              at: '2026-12-23T16:39:00.000Z',
              preview: '这是一条知会消息，只投递收件箱不触发回合',
              acked: false,
              is_task: false,
            },
          ],
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      );
    }) as typeof fetch,
  });

  ck(
    'fetchNodeInbox sends Bearer Authorization and normalized URL',
    seenCalls.length === 1
      && seenCalls[0].url === 'https://hub.example.test/api/inbox?alias=%E9%80%9A%E4%BF%A1%E9%B8%BD4%E5%8F%B7&limit=30&network_id=net_alpha'
      && seenCalls[0].auth === 'Bearer utok_secret_123',
    seenCalls,
  );
  ck(
    'pending > 0 parses exact pending/returned/scope and distinguishes task vs notice',
    resWithItems.kind === 'ok'
      && resWithItems.data.pending === 5
      && resWithItems.data.returned === 2
      && resWithItems.data.scope === 'delegated'
      && resWithItems.data.messages.length === 2
      && resWithItems.data.messages[0].is_task === true
      && resWithItems.data.messages[0].from === '通信鸽'
      && resWithItems.data.messages[0].preview === '请执行 #4987 客户端收件箱入口补齐'
      && resWithItems.data.messages[1].is_task === false
      && hasNoticeMessages(resWithItems.data.messages) === true,
    resWithItems,
  );
  ck(
    'hasNoticeMessages returns false when all items are tasks',
    resWithItems.kind === 'ok' && hasNoticeMessages([resWithItems.data.messages[0]]) === false,
  );

  // 3. Preview truncation ≤ 200 code points + short id
  const longText = '测'.repeat(215);
  const clipped = normalizeInboxPreview(longText);
  ck(
    'normalizeInboxPreview clips >200 code points with single ellipsis',
    Array.from(clipped).length === 201 && clipped.endsWith('…'),
    Array.from(clipped).length,
  );
  ck('shortInboxMessageId shortens long id cleanly', shortInboxMessageId('msg_1234567890abcdef') === 'msg_1234');

  // 4. pending === 0 empty state (explicitly distinct from forbidden)
  const resEmpty = await fetchNodeInbox('https://hub.example.test', 'utok_secret_123', 'node-empty', {
    fetchImpl: (async () =>
      new Response(
        JSON.stringify({ ok: true, alias: 'node-empty', pending: 0, returned: 0, scope: 'self', messages: [] }),
        { status: 200 },
      )) as typeof fetch,
  });
  ck(
    'pending === 0 returns ok with pending=0 and empty messages',
    resEmpty.kind === 'ok' && resEmpty.data.pending === 0 && resEmpty.data.messages.length === 0 && resEmpty.data.scope === 'self',
    resEmpty,
  );

  // 5. HTTP 403 inbox_identity_mismatch / permission_denied NEVER disguised as 0 items & no retry
  const res403 = await fetchNodeInbox('https://hub.example.test', 'utok_member', 'other-node', {
    fetchImpl: (async () =>
      new Response(JSON.stringify({ ok: false, error: 'inbox_identity_mismatch' }), { status: 403 })) as typeof fetch,
  });
  ck(
    'HTTP 403 inbox_identity_mismatch maps strictly to forbidden (never 0 items) and disables retry',
    res403.kind === 'forbidden' && res403.error === 'inbox_identity_mismatch' && res403.status === 403 && !canRetryInboxResult(res403),
    res403,
  );

  const resPermDenied = parseNodeInboxResponse(403, { ok: false, error: 'permission_denied' }, 'other-node');
  ck(
    'HTTP 403 permission_denied maps strictly to forbidden and disables retry',
    resPermDenied.kind === 'forbidden' && resPermDenied.error === 'permission_denied' && !canRetryInboxResult(resPermDenied),
    resPermDenied,
  );

  // Defensive: even if a proxy returns HTTP 200 with { ok: false, error: 'inbox_identity_mismatch' }, NEVER treat as 0 items
  const res200Mismatch = parseNodeInboxResponse(200, { ok: false, error: 'inbox_identity_mismatch' }, 'other-node');
  ck(
    'HTTP 200 with ok:false inbox_identity_mismatch still maps to forbidden (never 0 items)',
    res200Mismatch.kind === 'forbidden' && !canRetryInboxResult(res200Mismatch),
    res200Mismatch,
  );

  // 6. Older Hub 404/501 vs transient 500/network error
  const res404 = parseNodeInboxResponse(404, { ok: false, error: 'not_found' }, 'node-old');
  ck('HTTP 404 maps to unsupported and disables retry', res404.kind === 'unsupported' && !canRetryInboxResult(res404), res404);

  const res500 = await fetchNodeInbox('https://hub.example.test', 'utok_1', 'node-err', {
    fetchImpl: (async () => new Response(JSON.stringify({ ok: false, error: 'internal_error' }), { status: 500 })) as typeof fetch,
  });
  ck('HTTP 500 maps to retryable error', res500.kind === 'error' && canRetryInboxResult(res500), res500);

  const resNetErr = await fetchNodeInbox('https://hub.example.test', 'utok_1', 'node-err', {
    fetchImpl: (async () => {
      throw new Error('network down');
    }) as typeof fetch,
  });
  ck('network exception maps to retryable error without throwing', resNetErr.kind === 'error' && resNetErr.error === 'network down' && canRetryInboxResult(resNetErr), resNetErr);

  // 7. readSessionInboxPending helper
  ck('readSessionInboxPending reads valid non-negative integer', readSessionInboxPending({ alias: 'a', inbox_pending: 3 }) === 3);
  ck('readSessionInboxPending ignores missing/negative/non-number values', readSessionInboxPending({ alias: 'a' }) === null && readSessionInboxPending({ inbox_pending: -1 }) === null && readSessionInboxPending(null) === null);

  // 8. Node-switch anti-contamination guard (切节点防串台)
  const guard = createNodeInboxRequestGuard('node-A');
  const reqA = guard.begin('node-A');
  ck('reqA is current before switching nodes', guard.isCurrent(reqA));
  guard.invalidate('node-B');
  ck('reqA becomes stale immediately after switching to node-B', !guard.isCurrent(reqA));
  const reqB = guard.begin('node-B');
  ck('reqB is current while late reqA remains rejected', guard.isCurrent(reqB) && !guard.isCurrent(reqA));
  ck(
    'nodeInboxScopeKey differs across aliases and networks',
    nodeInboxScopeKey('https://h', 'tok1', 'node-A', 'net1') !== nodeInboxScopeKey('https://h', 'tok1', 'node-B', 'net1')
      && nodeInboxScopeKey('https://h', 'tok1', 'node-A', 'net1') !== nodeInboxScopeKey('https://h', 'tok1', 'node-A', 'net2'),
  );

  // 9. Bilingual zh / en translation completeness
  const keys = Object.keys(nodeInboxTranslations);
  ck('all nodeInbox i18n keys have non-empty distinct zh and en copy', keys.length >= 16 && keys.every(k => {
    const pair = nodeInboxTranslations[k as keyof typeof nodeInboxTranslations];
    return typeof pair[0] === 'string' && pair[0].trim().length > 0 && typeof pair[1] === 'string' && pair[1].trim().length > 0 && pair[0] !== pair[1];
  }));
  setLanguagePreference('zh');
  const zhForbidden = t('nodeInbox.forbidden');
  const zhEmpty = t('nodeInbox.empty');
  const zhBadge = t('nodeInbox.countBadge', { count: 3 });
  setLanguagePreference('en');
  const enForbidden = t('nodeInbox.forbidden');
  const enEmpty = t('nodeInbox.empty');
  const enBadge = t('nodeInbox.countBadge', { count: 3 });
  setLanguagePreference('system');
  ck(
    'zh/en forbidden and empty translations render distinctly with placeholders interpolated',
    zhForbidden.includes('无权查看') && zhEmpty.includes('0 条待处理') && zhBadge === '3 条待处理'
      && enForbidden.includes('No permission') && enEmpty.includes('0 pending') && enBadge === '3 pending',
    { zhForbidden, zhEmpty, zhBadge, enForbidden, enEmpty, enBadge },
  );

  // 10. NodeDetailScreen wiring check (mounts NodeInboxSection cleanly without modifying api.ts)
  const detailSrc = readFileSync('src/NodeDetailScreen.tsx', 'utf8');
  const sectionSrc = readFileSync('src/NodeInboxSection.tsx', 'utf8');
  ck(
    'NodeDetailScreen imports and mounts NodeInboxSection with alias + initialPending',
    detailSrc.includes("import NodeInboxSection from './NodeInboxSection'")
      && detailSrc.includes('<NodeInboxSection')
      && detailSrc.includes('initialPending={readSessionInboxPending(s)}'),
  );
  ck(
    'NodeInboxSection uses makeStyles() for live theme updates and hides refresh/retry on forbidden',
    sectionSrc.includes('const makeStyles = () => StyleSheet.create(')
      && sectionSrc.includes('const showRefresh = !isForbidden && !isUnsupported')
      && sectionSrc.includes('canRetryInboxResult(result)'),
  );

  console.log(`\n${passed}/${total} passed`);
  if (passed !== total) process.exit(1);
}

run().catch(err => {
  console.error(err);
  process.exit(1);
});
