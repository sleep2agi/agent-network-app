// #7003 — Unit & contract tests for Hub data export/import client module & Server UI wiring.
// Run: bun src/hub-transfer.test.ts
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { HubConfig } from './api';
import {
  canUseHubTransfer,
  exportHubBundle,
  formatShortSha256,
  formatTransferBytes,
  HUB_TRANSFER_MAX_BYTES,
  importHubBundle,
  parseExportFilename,
  validateHubBundleBytes,
} from './hub-transfer';

const cfg: HubConfig = {
  serverUrl: 'https://hub.example.com/',
  token: 'utok_secret_demo',
  username: 'admin',
  networkId: 'net_main',
  profileId: 'p1',
};

// ── 1. Permission gating: Hub admin & network owner/admin only ────────────
{
  assert.equal(canUseHubTransfer(null, 'net_main'), false);
  assert.equal(canUseHubTransfer({ user: { role: 'admin' }, networks: [] }, 'net_main'), true);
  assert.equal(canUseHubTransfer({ user: { role: 'user' }, networks: [{ network_id: 'net_main', member_role: 'owner' }] }, 'net_main'), true);
  assert.equal(canUseHubTransfer({ user: { role: 'user' }, networks: [{ network_id: 'net_main', member_role: 'admin' }] }, 'net_main'), true);
  assert.equal(canUseHubTransfer({ user: { role: 'user' }, networks: [{ network_id: 'net_main', member_role: 'member' }] }, 'net_main'), false);
  assert.equal(canUseHubTransfer({ user: { role: 'user' }, networks: [{ network_id: 'net_main', member_role: 'viewer' }] }, 'net_main'), false);
  assert.equal(canUseHubTransfer({ user: { role: 'user' }, networks: [{ network_id: 'net_other', member_role: 'owner' }] }, 'net_main'), false);
}

// ── 2. Pure helpers: size guard (>50 MiB / empty), filename, sha256 ───────
{
  assert.equal(HUB_TRANSFER_MAX_BYTES, 50 * 1024 * 1024);
  assert.deepEqual(validateHubBundleBytes(new Uint8Array(0)), { ok: false, code: 'empty', size: 0 });
  const over = { byteLength: HUB_TRANSFER_MAX_BYTES + 1 } as Uint8Array;
  assert.deepEqual(validateHubBundleBytes(over), { ok: false, code: 'too_large', size: HUB_TRANSFER_MAX_BYTES + 1 });
  assert.deepEqual(validateHubBundleBytes(new Uint8Array([1, 2, 3])), { ok: true, size: 3 });

  assert.equal(parseExportFilename('attachment; filename="hub-net_main-2026.anet-hub.json.gz"', 'net_main'), 'hub-net_main-2026.anet-hub.json.gz');
  assert.equal(parseExportFilename("attachment; filename*=UTF-8''backup%20v1.anet-hub.json.gz", 'net_main'), 'backup v1.anet-hub.json.gz');
  assert.equal(parseExportFilename(null, 'net_main'), 'anet-hub-net_main.anet-hub.json.gz');

  const sha = 'a1b2c3d4e5f60718293a4b5c6d7e8f90a1b2c3d4e5f60718293a4b5c6d7e8f90';
  assert.equal(formatShortSha256(sha), 'a1b2c3d4e5f6…6d7e8f90');
  assert.equal(formatTransferBytes(512), '512 B');
  assert.equal(formatTransferBytes(2048), '2.0 KB');
  assert.equal(formatTransferBytes(2 * 1024 * 1024), '2.00 MB');
}

// ── 3. Export: POST /api/hub/export + Bearer + Content-Disposition + SHA-256 ─
{
  const payloadBytes = new Uint8Array([0x1f, 0x8b, 0x08, 0x00, 1, 2, 3, 4]);
  const calls: Array<{ url: string; init?: RequestInit }> = [];
  const fetchImpl = (async (url: string, init?: RequestInit) => {
    calls.push({ url, init });
    return new Response(payloadBytes, {
      status: 200,
      headers: {
        'Content-Disposition': 'attachment; filename="anet-export.anet-hub.json.gz"',
        'X-ANet-Bundle-Sha256': 'deadbeef'.repeat(8),
      },
    });
  }) as unknown as typeof fetch;

  const res = await exportHubBundle(cfg, { networkId: 'net_main', includeTasks: true, fetchImpl });
  assert.equal(res.ok, true);
  if (res.ok) {
    assert.equal(res.filename, 'anet-export.anet-hub.json.gz');
    assert.equal(res.sha256, 'deadbeef'.repeat(8));
    assert.equal(res.size, payloadBytes.byteLength);
  }
  assert.equal(calls.length, 1);
  assert.equal(calls[0].url, 'https://hub.example.com/api/hub/export');
  assert.equal((calls[0].init?.headers as Record<string, string>).Authorization, 'Bearer utok_secret_demo');
  assert.deepEqual(JSON.parse(String(calls[0].init?.body)), { network_id: 'net_main', include_tasks: true, gzip: true });
}

// ── 4. Two-step import: dry_run=1 preview -> dry_run=0 apply (merge & replace) ─
{
  const gzBytes = new Uint8Array([0x1f, 0x8b, 0x08, 0x00, 9, 8, 7]);
  const urls: string[] = [];
  const fetchImpl = (async (url: string, init?: RequestInit) => {
    urls.push(url);
    assert.equal((init?.headers as Record<string, string>).Authorization, 'Bearer utok_secret_demo');
    assert.equal((init?.headers as Record<string, string>)['Content-Type'], 'application/gzip');
    if (url.includes('dry_run=1')) {
      return new Response(JSON.stringify({
        summary: { nodes: 4, departments: 2, tasks: 12 },
        plan: { create_nodes: 3, update_nodes: 1 },
        conflicts: ['alias_overlap: bot-a'],
        warnings: ['legacy metadata ignored'],
        secret_keys_to_refill: ['OPENAI_API_KEY', 'GITHUB_TOKEN'],
      }), { status: 200, headers: { 'Content-Type': 'application/json' } });
    }
    return new Response(JSON.stringify({
      imported: { nodes: 4, departments: 2, tasks: 12 },
      skipped: { nodes: 1 },
      warnings: [],
      secret_keys_to_refill: ['OPENAI_API_KEY', 'GITHUB_TOKEN'],
    }), { status: 200, headers: { 'Content-Type': 'application/json' } });
  }) as unknown as typeof fetch;

  const preview = await importHubBundle(cfg, { bytes: gzBytes, filename: 'b.anet-hub.json.gz', dryRun: true, mode: 'merge', networkId: 'net_main', fetchImpl });
  assert.equal(preview.ok, true);
  if (preview.ok && preview.dryRun) {
    assert.deepEqual(preview.summary, { nodes: 4, departments: 2, tasks: 12 });
    assert.deepEqual(preview.conflicts, ['alias_overlap: bot-a']);
    assert.deepEqual(preview.secretKeysToRefill, ['OPENAI_API_KEY', 'GITHUB_TOKEN']);
  }

  const applied = await importHubBundle(cfg, { bytes: gzBytes, filename: 'b.anet-hub.json.gz', dryRun: false, mode: 'replace', networkId: 'net_main', fetchImpl });
  assert.equal(applied.ok, true);
  if (applied.ok && !applied.dryRun) {
    assert.deepEqual(applied.imported, { nodes: 4, departments: 2, tasks: 12 });
    assert.deepEqual(applied.skipped, { nodes: 1 });
    assert.deepEqual(applied.secretKeysToRefill, ['OPENAI_API_KEY', 'GITHUB_TOKEN']);
  }
  assert.equal(urls[0], 'https://hub.example.com/api/hub/import?dry_run=1&mode=merge&network_id=net_main');
  assert.equal(urls[1], 'https://hub.example.com/api/hub/import?dry_run=0&mode=replace&network_id=net_main');
}

// ── 5. Client-side >50 MiB block never hits network ────────────────────────
{
  let fetchCalled = 0;
  const fetchImpl = (async () => { fetchCalled++; return new Response('', { status: 200 }); }) as unknown as typeof fetch;
  const tooBig = { byteLength: HUB_TRANSFER_MAX_BYTES + 10 } as Uint8Array;
  const res = await importHubBundle(cfg, { bytes: tooBig, dryRun: true, mode: 'merge', fetchImpl });
  assert.equal(res.ok, false);
  if (!res.ok) assert.equal(res.code, 'too_large');
  assert.equal(fetchCalled, 0, '>50 MiB bundle rejected before network request');
}

// ── 6. Legacy Hub 404 graceful degradation & 403 forbidden ────────────────
{
  const fetch404 = (async () => new Response('Not Found', { status: 404 })) as unknown as typeof fetch;
  const exp404 = await exportHubBundle(cfg, { includeTasks: true, fetchImpl: fetch404 });
  assert.equal(exp404.ok, false);
  if (!exp404.ok) assert.equal(exp404.code, 'unsupported');

  const imp404 = await importHubBundle(cfg, { bytes: new Uint8Array([123, 125]), filename: 'x.json', dryRun: true, mode: 'merge', fetchImpl: fetch404 });
  assert.equal(imp404.ok, false);
  if (!imp404.ok) assert.equal(imp404.code, 'unsupported');

  const fetch403 = (async () => new Response('Forbidden', { status: 403 })) as unknown as typeof fetch;
  const exp403 = await exportHubBundle(cfg, { includeTasks: false, fetchImpl: fetch403 });
  assert.equal(exp403.ok, false);
  if (!exp403.ok) assert.equal(exp403.code, 'forbidden');
}

// ── 7. UI wiring & hygiene contracts ──────────────────────────────────────
{
  const root = join(import.meta.dir, '..');
  const read = (rel: string) => readFileSync(join(root, rel), 'utf8').replace(/\r\n?/g, '\n');
  const transferSrc = read('src/hub-transfer.ts');
  const cardSrc = read('src/HubDataTransferCard.tsx');
  const serverSrc = read('src/ServerScreen.tsx');
  const sidebarSrc = read('src/ServerSidebar.tsx');

  assert.equal(/console\./.test(transferSrc), false, 'hub-transfer.ts has zero console.*');
  assert.equal(/console\./.test(cardSrc), false, 'HubDataTransferCard.tsx has zero console.*');
  assert.ok(cardSrc.includes('canUseHubTransfer'), 'HubDataTransferCard gates entry via canUseHubTransfer');
  assert.ok(cardSrc.includes('hub-transfer-replace-confirm'), 'replace mode requires explicit secondary confirmation');
  assert.ok(cardSrc.includes('a11yChecked'), 'checked controls use a11yChecked');
  assert.ok(serverSrc.includes('<HubDataTransferEntry'), 'ServerScreen mounts HubDataTransferEntry');
  assert.ok(sidebarSrc.includes('<HubDataTransferEntry'), 'ServerSidebar mounts HubDataTransferEntry');
}

console.log('PASS #7003: Hub data export/import API, dry_run -> apply, >50 MiB guard, 404 legacy hint, admin gate & wiring verified');
