import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const directory = mkdtempSync(join(tmpdir(), 'anet-packaged-audit-'));
const logs = join(directory, 'nested');
const file = join(logs, 'commhub.log');
const prefix = '[08:09:10] AUTH_REJECTED time=2026-12-24T08:09:10.034Z status=401 branch=auth '
  + 'reason=invalid_token error=invalid_token method=GET path=/api/auth/me token_id=- token_hint=';
const example = 'SYNTHETIC_TEST_ONLY';
let checks = 0;
function check(paths: string[], allowed: boolean) {
  const result = spawnSync('node', ['scripts/check-packaged-hub-logs.mjs', ...paths],
    { encoding: 'utf8', timeout: 5000 });
  assert.equal(result.status, allowed ? 0 : 1);
  assert(!result.stdout.includes(example) && !result.stderr.includes(example));
  checks++;
}

try {
  mkdirSync(logs);
  check([], false);
  check([directory], false);
  writeFileSync(file, 'ordinary log\n');
  check([file, join(directory, 'missing')], false);
  check([directory], true);
  for (const family of ['utok_', 'atok_', 'ntok_']) {
    const masked = prefix + family + '***';
    writeFileSync(file, 'ordinary log\r\n' + masked + '\r\n' + masked + '\n');
    check([directory], true);
    for (const line of [
      prefix + family + example, masked + example, prefix + family + '**',
      'token_hint=' + family + '***', masked.replace('401', '200'),
      masked.replace('/api/auth/me', '/' + family + example),
      masked.replace('token_id=-', 'token_id=local-hub-bootstrap-password'),
      masked + '\n\0' + family + example, masked + ' ' + family + example,
    ]) {
      writeFileSync(file, line);
      check([directory], false);
    }
  }
  const clean = join(directory, 'clean.log');
  writeFileSync(clean, prefix + 'present');
  writeFileSync(file, 'local-hub-bootstrap-password ' + example);
  check([clean, file], false);

  const workflow = readFileSync('.github/workflows/release-desktop-auto-update.yml', 'utf8');
  assert(workflow.includes('node scripts/check-packaged-hub-logs.mjs'));
  assert(!workflow.includes("grep -R -E 'local-hub-bootstrap-password"));
  console.log('PASS packaged log audit (' + checks + ' CLI cases)');
} finally {
  rmSync(directory, { force: true, recursive: true });
}
