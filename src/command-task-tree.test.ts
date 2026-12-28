import assert from 'node:assert/strict';
import { parseTree, treeReader } from './command-task-tree';

const root = { task_id: 'r', network_id: 'n', status: 'replied', depth: 0, content: 'raw' };
const child = { ...root, task_id: 'a', parent_task_id: 'r', depth: 1, result_preview: 'token=fixture' };
const data = { ok: true, root, children: [child, { ...child, task_id: 'b' },
  { ...child, depth: 2, task_id: 'c', parent_task_id: 'a', status: 'running' }],
  summary: { total: 3, terminal: 2, truncated: true } };
const tree = parseTree(data, 'r', 'n');
assert(tree.kind === 'ready');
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
  status = 403; assert.equal((await read()).kind,'hidden');
  status = 304; assert.equal((await read()).kind,'error');
  assert.deepEqual(tags,[null,'"one"','"one"',null]);
  for (status of [404,405,501]) assert.equal((await read()).kind,'legacy');
} finally { globalThis.fetch = original; }
