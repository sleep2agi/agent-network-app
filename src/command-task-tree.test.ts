import assert from 'node:assert/strict';
import { parseTree, treeReader, permissions } from './command-task-tree';

const root = { task_id: 'r', network_id: 'n', status: 'replied', depth: 0, content: 'raw', to_name:'Token\nAgent' };
const child = { ...root, task_id: 'a', parent_task_id: 'r', depth: 1, result_preview: 'token=fixture' };
const data = { ok: true, root, children: [child, { ...child, task_id: 'b' },
  { ...child, depth: 2, task_id: 'c', parent_task_id: 'a', status: 'running' }],
  summary: { total: 3, terminal: 2, truncated: true } };
const tree = parseTree(data, 'r', 'n');
assert(tree.kind === 'ready');
assert.equal(tree.rows[0].alias, 'TokenAgent');
const at = new Date().toISOString(), receipt_id = '00000000-1234-1234-1234-000000000000';
const queue = { version:1, phase:'not_started', guarded:true, receipt_id, actions:['retry','transfer'], queued_at:at, reported_at:at, deadline_at:at };
const failed = { status:'failed', queue };
assert.deepEqual(permissions(failed),{retry:receipt_id,transfer:receipt_id});
assert(permissions({status:'created'}).recall);
for (const patch of [{status:'replied'},{status:'uncertain'},{uncertain:true},{started_at:at},{runtime_submitted_at:at},
  {queue:{...queue,outcome:'transferred'}},{queue:{...queue,guarded:false}},{queue:{...queue,actions:[]}}, {queue:{...queue,phase:'uncertain'}}]) {
  const allowed = permissions({...failed,...patch}); assert(!allowed.retry && !allowed.transfer && !allowed.recall);
}
assert.deepEqual(tree.rows.map(r => r.id), ['r','a','c','b']);
assert(!/raw|fixture/.test(JSON.stringify(tree)));
assert.equal(parseTree(data, 'r', 'other').kind, 'error');
assert.equal(parseTree(data, 'other').kind, 'error');
for (const change of [{network_id:'x'}, {task_id:'r'}, {parent_task_id:'x'}, {depth:4}]) {
  assert.equal(parseTree({...data, children:[{...child,...change}, ...data.children.slice(1)]}, 'r').kind, 'error');
}
const empty = parseTree({...data, children:[], summary:{total:0, terminal:0, truncated:false}}, 'r');
assert(empty.kind === 'ready' && !empty.total && !empty.terminal);
const original = globalThis.fetch;
let status = 200;
const tags: (string|null)[] = [];
globalThis.fetch = (async (_url: string, init: RequestInit) => {
  tags.push(new Headers(init.headers).get('if-none-match'));
  return new Response(status === 304 ? null : JSON.stringify(data), {status, headers:{etag:'"one"'}});
}) as typeof fetch;
try {
  const read = treeReader({serverUrl:'https://fixture.invalid', token:'local', networkId:'n'}, 'r');
  const first = read(); assert.equal(first, read());
  const result = await first; assert.equal(result.kind, 'ready');
  status = 304; assert.equal(await read(), result);
  status = 503; assert.equal((await read()).kind,'error');
  status = 304; assert.equal(await read(),result);
  status = 403; assert.equal((await read()).kind,'hidden');
  status = 304; assert.equal((await read()).kind,'error');
  assert.deepEqual(tags,[null,'"one"','"one"','"one"','"one"',null]);
  for (status of [404,405,501]) assert.equal((await read()).kind,'legacy');
  let aborted = false;
  globalThis.fetch = (async (_url: string, init: RequestInit) => new Promise<Response>((_, reject) => {
    init.signal?.addEventListener('abort',()=>{aborted=true; reject(Error());});
  })) as typeof fetch;
  const late = read(); read.cancel(); await late; assert(aborted);
} finally { globalThis.fetch = original; }
