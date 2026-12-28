import assert from 'node:assert/strict';
import { commandBody, commanderPath, readCommand } from './command-entry';

const draft = { network_id: 'n', text: 'test', scope: { team_id: 't', project_id: 'p' }, client_request_id: 'r' };
const challenge = { error: 'confirmation_required', confirm_token: 'fixture', commander: { alias: 'lead' },
  risk_reasons: ['production_change'], expires_at: new Date(240000).toISOString() };
const gate = readCommand({ status: 428, data: challenge }, 0);
assert(gate.kind === 'confirm');
assert.equal(gate.until, 120000);
assert.deepEqual(commandBody(draft, gate, 119999), { ...draft, confirm_token: 'fixture' });
assert.equal(commandBody(draft, gate, 120000), null);
assert.equal(commandBody({ ...draft, text: ' ' }), null);
assert(!('confirm_token' in commandBody(draft)!));
assert.equal(commanderPath('a/b'), '/api/networks/a%2Fb/commander');
for (const override of [{ commander: null }, { confirm_token: '' }, { expires_at: 'bad' }, { risk_reasons: [] }]) {
  assert.equal(readCommand({ status: 428, data: { ...challenge, ...override } }, 0).kind, 'invalid');
}
for (const [status, data, expected] of [
  [200, { ok: true, task_id: 'root' }, 'sent'], [200, { ok: true }, 'invalid'],
  [202, { ok: false, queued: true, task_id: 'root' }, 'queued'], [202, { queued: true }, 'invalid'],
  [409, { error: 'commander_not_configured' }, 'missing'], [409, { error: 'idempotency_conflict' }, 'conflict'],
  [403, {}, 'denied'], [404, { error: 'alias_not_found' }, 'absent'], [404, { error: 'network_not_found' }, 'absent'],
  [404, null, 'legacy'], [405, {}, 'legacy'], [503, {}, 'offline'],
] as const) assert.equal(readCommand({ status, data }).kind, expected);
