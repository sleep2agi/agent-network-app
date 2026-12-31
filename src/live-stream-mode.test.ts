import assert from 'node:assert/strict';
import {
  LIVE_STREAM_PREF_KEY, isMirrorStreamFresh, mirrorAliasForTarget,
  mergeLiveTurnPreservingThinking, mirrorToProcessTurn, parseMirrorOutput, readLiveStreamPref, subscribeLiveStreamPref, writeLiveStreamPref,
} from './live-stream-mode.ts';

let passed = 0;
function test(name: string, check: () => void) {
  check();
  passed++;
  console.log('PASS:', name);
}

const nowMs = Date.parse('2026-01-01T00:00:00Z');
const sample = {
  src: '插件鸽', taskId: 'relay-id', seq: 12, active: true, ts: new Date(nowMs - 1000).toISOString(),
  thinking: '公开进度摘要', text: '**正文**', tools: ['读取文件'],
};

function withStorage(value: unknown, run: () => void) {
  const original = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
  try {
    Object.defineProperty(globalThis, 'localStorage', { value, configurable: true });
    run();
  } finally {
    if (original) Object.defineProperty(globalThis, 'localStorage', original);
    else Reflect.deleteProperty(globalThis, 'localStorage');
  }
}

test('missing storage defaults to classic mode', () => {
  withStorage(undefined, () => assert.equal(readLiveStreamPref(), false));
});

test('preferences persist only 1/0 and listeners unsubscribe independently', () => {
  const db = new Map([[LIVE_STREAM_PREF_KEY, 'true']]);
  withStorage({ getItem: db.get.bind(db), setItem: db.set.bind(db) }, () => {
    assert.equal(readLiveStreamPref(), false);
    const a: boolean[] = [], b: boolean[] = [];
    const off = subscribeLiveStreamPref(v => a.push(v));
    const off2 = subscribeLiveStreamPref(v => b.push(v));
    try {
      writeLiveStreamPref(true);
      assert.equal(db.get('anet_live_stream_output_v1'), '1');
      assert.equal(readLiveStreamPref(), true);
      off();
      writeLiveStreamPref(false);
      assert.equal(db.get(LIVE_STREAM_PREF_KEY), '0');
      assert.deepEqual(a, [true]);
      assert.deepEqual(b, [true, false]);
    } finally { off(); off2(); }
  });
});

test('storage denial does not block notifications', () => {
  const deny = () => { throw Error('unavailable'); };
  withStorage({ getItem: deny, setItem: deny }, () => {
    let enabled = false;
    const off = subscribeLiveStreamPref(v => { enabled = v; });
    try {
      assert.equal(readLiveStreamPref(), false);
      writeLiveStreamPref(true);
      assert.equal(enabled, true);
    } finally { off(); }
  });
});

test('mirror identity', () => {
  assert.equal(mirrorAliasForTarget(' 插件牛 '), 'stream-插件牛');
});

test('invalid or non-object payloads are rejected', () => {
  for (const raw of [null, undefined, '', '  ', 'not JSON', 'null', '[]', '123', '"str"', { output: 123 }]) {
    assert.equal(parseMirrorOutput(raw), null);
  }
});

test('raw output and session row parse identically', () => {
  const output = JSON.stringify(sample);
  assert.deepEqual(parseMirrorOutput(output), { ...sample, turnStartedAtMs: null });
  assert.deepEqual(parseMirrorOutput({ output }), { ...sample, turnStartedAtMs: null });
});

test('wrong field types default safely and tool previews are bounded', () => {
  const tools = [0, 'a'.repeat(55), {}, 'b', 'c', 'd'];
  assert.deepEqual(parseMirrorOutput(JSON.stringify({
    active: 'false', seq: '10', tools, thinking: 1, text: {}, src: 2, ts: false,
  })), {
    src: '', taskId: null, ts: null, turnStartedAtMs: null, seq: 0, active: false, thinking: '', text: '',
    tools: ['a'.repeat(40), 'b', 'c'],
  });
});

test('native remote turn binds the executing Hub task and preserves Markdown', () => {
  const turn = mirrorToProcessTurn({ targetAlias: sample.src, targetTaskId: 'hub-id', mirror: sample, nowMs });
  assert.equal(turn.taskId, 'hub-id');
  assert.equal(turn.source, 'remote_stage');
  assert.equal(turn.status, 'running');
  assert.equal(turn.headline, '正在输出');
  assert.equal(turn.startedAtMs, nowMs - 1000);
  assert.equal(turn.streamedText, sample.text);
  assert.equal(turn.steps.length, 2);
  assert.deepEqual(turn.steps[0], {
    id: 'live-thinking', kind: 'thinking', detail: sample.thinking, label: '思考过程',
    status: 'running', startedAtMs: nowMs - 1000, durationMs: null,
  });
  assert.equal(turn.steps[1].kind, 'tool');
});

test('text and tools only never fabricate a thinking step', () => {
  for (const thinking of ['', '  ']) {
    const mirror = { ...sample, src: '插件牛', thinking, ts: null };
    const turn = mirrorToProcessTurn({ targetAlias: mirror.src, targetTaskId: null, mirror, nowMs });
    assert.equal(turn.taskId, sample.taskId);
    assert.equal(turn.startedAtMs, nowMs);
    assert.equal(turn.streamedText, sample.text);
    assert.deepEqual(turn.steps.map(s => [s.kind, s.label, s.status]), [['tool', '调用 读取文件', 'done']]);
  }
});

test('inactive mirror completes the process panel', () => {
  const mirror = { ...sample, active: false };
  const turn = mirrorToProcessTurn({ targetAlias: mirror.src, targetTaskId: null, mirror, nowMs });
  assert.equal(turn.status, 'completed');
  assert.equal(turn.headline, '已思考');
  assert.equal(turn.steps[0].status, 'done');
  assert.equal(turn.endedAtMs, nowMs);
});

test('redaction precedes truncation and survives direct turn construction', () => {
  const secrets = ['utok_', 'ntok_', 'sk-'].map(p => p + 'fixture123456');
  const tail = 'x'.repeat(50000) + ' ' + secrets.join(' ') + ' 尾';
  const raw = { ...sample, thinking: tail, text: tail, tools: secrets };
  const parsed = parseMirrorOutput(JSON.stringify(raw));
  assert.ok(parsed);
  const turn = mirrorToProcessTurn({ targetAlias: sample.src, targetTaskId: null, mirror: raw, nowMs });
  for (const value of [parsed.thinking, parsed.text, turn.streamedText, turn.steps[0].detail!]) {
    assert.equal(value.length, 12000);
    assert.ok(value.endsWith('<redacted> <redacted> <redacted> 尾'));
  }
  for (const secret of secrets) assert.ok(!JSON.stringify([parsed, turn]).includes(secret));
});

test('freshness accepts exact threshold and unknown timestamps, rejects expired snapshots', () => {
  assert.equal(isMirrorStreamFresh(null, nowMs), false);
  assert.equal(isMirrorStreamFresh(sample, nowMs), true);
  assert.equal(isMirrorStreamFresh(sample, nowMs + 19000), true);
  assert.equal(isMirrorStreamFresh(sample, nowMs + 19001), false);
  assert.equal(isMirrorStreamFresh(sample, nowMs, 999), false);
  assert.equal(isMirrorStreamFresh({ ...sample, ts: 'unknown' }, nowMs), true);
});

function fromSegments(segments: unknown, active = true) {
  const mirror = parseMirrorOutput(JSON.stringify({ ...sample, segments, active }));
  assert.ok(mirror);
  return mirrorToProcessTurn({ targetAlias: sample.src, targetTaskId: 'hub-id', mirror, nowMs });
}

test('ordered segments alternate without duplicating the legacy fields', () => {
  const turn = fromSegments([
    { kind: 'thinking', text: '思考1' },
    { kind: 'tool', label: '工具1', status: 'done', call_id: 42, detail: '完成' },
    { kind: 'thinking', text: '思考2' },
    { kind: 'tool', label: '工具2', status: 'running', detail: '参数' },
  ]);
  const steps = turn.steps;
  assert.deepEqual(steps.map(s => s.kind), ['thinking', 'tool', 'thinking', 'tool']);
  assert.deepEqual(steps.map(s => s.status), ['done', 'done', 'running', 'running']);
  assert.deepEqual(steps.filter(s => s.kind === 'thinking').map(s => s.detail), ['思考1', '思考2']);
  assert.deepEqual(steps.map(s => s.id), ['live-seg-0', 'live-seg-1', 'live-seg-2', 'live-seg-3']);
  assert.equal(steps[1].toolCallId, '42');
  assert.equal(steps[1].argsSummary, '完成');
  assert.equal(steps[3].argsSummary, '参数');
  assert.equal(turn.taskId, 'hub-id');
  assert.equal(turn.source, 'remote_stage');
  assert.equal(turn.streamedText, sample.text);
});

test('skip malformed and blank segments, retain named tools and string tools in order', () => {
  const turn = fromSegments([
    null, {}, 12, { kind: 'thinking', text: '  ' }, '工具A',
    { kind: 'thinking', text: '有效摘要' }, { kind: 'thinking', text: 123 },
    { kind: 'tool', name: '工具B', id: 0, status: 'failed', detail: '失败详情' },
    { kind: 'tool', label: '' }, { kind: 'thinking', text: '\n' },
  ]);
  assert.deepEqual(turn.steps.map(s => s.kind), ['tool', 'thinking', 'tool']);
  assert.deepEqual(turn.steps.map(s => s.status), ['done', 'running', 'error']);
  assert.equal(turn.steps[0].targetLabel, '工具A');
  assert.equal(turn.steps[2].targetLabel, '工具B');
  assert.equal(turn.steps[2].toolCallId, '0');
  assert.equal(turn.steps[2].argsSummary, '失败详情');
});

test('missing, invalid or empty segments preserve the legacy thinking and tools', () => {
  for (const segments of [undefined, null, 'bad', [], [null, { kind: 'thinking', text: '  ' }]]) {
    const turn = fromSegments(segments);
    assert.deepEqual(turn.steps.map(s => s.id), ['live-thinking', 'live-tool-0']);
    assert.equal(turn.steps[0].detail, sample.thinking);
    assert.equal(turn.steps[1].targetLabel, sample.tools[0]);
  }
});

test('an active empty frame shows a running header before the Hub row has an id', () => {
  const mirror = parseMirrorOutput('{"active":true,"segments":[]}');
  assert.ok(mirror);
  const turn = mirrorToProcessTurn({ targetAlias: '插件牛', targetTaskId: null, mirror, nowMs });
  assert.equal(turn.headline, '正在思考');
  assert.equal(turn.status, 'running');
  assert.equal(turn.taskId, '');
  assert.equal(turn.streamedText, '');
  assert.deepEqual(turn.steps, []);
});

test('the most recent 20 usable segments fit field limits and redact before clipping', () => {
  const secret = 'ntok_' + 'fixture123456';
  const segments = [
    ...Array.from({ length: 24 }, (_, i) => 'step-' + i),
    { kind: 'thinking', text: '长'.repeat(4000) + secret },
    { kind: 'tool', label: secret + '工'.repeat(200), detail: secret + '详'.repeat(500),
      id: secret, status: secret },
    null, {}, '',
  ];
  const parsed = parseMirrorOutput(JSON.stringify({ segments }));
  assert.equal(parsed?.segments?.length, 20);
  const { steps } = fromSegments(segments);
  assert.equal(steps.length, 20);
  assert.equal(steps[0].targetLabel, 'step-6');
  assert.equal(steps[18].detail?.length, 3000);
  assert.ok(steps[18].detail?.endsWith('<redacted>'));
  assert.equal(steps[19].targetLabel?.length, 100);
  assert.equal(steps[19].argsSummary?.length, 400);
  assert.equal(steps[19].toolCallId, '<redacted>');
  assert.ok(!JSON.stringify([parsed, steps]).includes(secret));
});

test('inactive frame closes running tools and preserves errors', () => {
  const segments = [
    { kind: 'thinking', text: '摘要' },
    { kind: 'tool', label: '工具A', status: 'running' },
    { kind: 'tool', label: '工具B', status: 'error' },
    { kind: 'tool', label: '工具C', status: 'unknown' },
  ];
  assert.deepEqual(fromSegments(segments, false).steps.map(s => s.status), ['done', 'done', 'error', 'done']);
});

test('separate tool summaries and show only the latest Markdown segment', () => {
  const turn = fromSegments([
    { kind: 'thinking', text: '思1' },
    { kind: 'tool', id: 't1', name: 'command', args: 'ls -la', output: 'stdout内容', status: 'done', durationMs: 41 },
    { kind: 'text', text: '过程解说' },
    { kind: 'thinking', text: '思2' },
    { kind: 'tool', id: 't2', name: 'command', args: 'echo hi', output: 'hi', status: 'running' },
    { kind: 'text', text: '最终回答' },
  ]);
  assert.deepEqual(turn.steps.map(s => s.kind), ['thinking', 'tool', 'thinking', 'tool']);
  assert.equal(new Set(turn.steps.map(s => s.id)).size, 4);
  const [, first, , second] = turn.steps;
  assert.equal(first.label, '执行 ls -la');
  assert.equal(first.actionLabel, '执行');
  assert.equal(first.toolCallId, 't1');
  assert.equal(first.argsSummary, 'ls -la');
  assert.equal(first.outputSummary, 'stdout内容');
  assert.equal(first.durationMs, 41);
  assert.equal(first.status, 'done');
  assert.equal(second.toolCallId, 't2');
  assert.equal(second.status, 'running');
  assert.equal(second.durationMs, null);
  assert.equal(turn.streamedText, '最终回答');
});

test('text-only updates do not replay old aggregate tools, thinking or commentary', () => {
  for (const text of ['**最新**', '  缩进\n', '']) {
    const turn = fromSegments([{ kind: 'text', text: '旧内容' }, { kind: 'text', text }]);
    assert.deepEqual(turn.steps, []);
    assert.equal(turn.streamedText, text);
    assert.equal(turn.headline, text ? '正在输出' : '正在思考');
  }
  const trailingTool = fromSegments([{ kind: 'text', text: '最近段' }, { kind: 'tool', name: 'read' }]);
  assert.equal(trailingTool.streamedText, '最近段');
  assert.equal(trailingTool.steps.length, 1);
});

test('strip legacy completion suffixes and prefer clean names to legacy labels', () => {
  const dirty = 'command(completed 41ms): --- base/src/Ch';
  const turn = fromSegments([
    dirty, { kind: 'tool', label: dirty }, { kind: 'tool', name: 'read', label: dirty },
    { kind: 'tool', name: dirty, args: 'params', detail: 'old', output: 'actual', durationMs: '41' },
  ]);
  assert.deepEqual(turn.steps.map(s => s.label), ['执行 command', '执行 command', '读取 read', '执行 params']);
  for (const step of turn.steps) assert.equal(step.label, step.actionLabel + ' ' + step.targetLabel);
  assert.equal(turn.steps[3].argsSummary, 'params');
  assert.equal(turn.steps[3].outputSummary, 'actual');
  assert.equal(turn.steps[3].durationMs, 41);
  const mirror = { ...sample, tools: [dirty] };
  const legacy = mirrorToProcessTurn({ targetAlias: sample.src, targetTaskId: null, mirror, nowMs });
  assert.equal(legacy.steps[1].label, '执行 command');
  assert.equal(legacy.streamedText, sample.text);
});

test('tool field conversion, redaction and bounds apply to all three segment kinds', () => {
  const secret = 'ntok_' + 'fixture123456';
  const segments = [
    ...Array.from({ length: 24 }, (_, i) => 'item-' + i),
    { kind: 'tool', name: 'tool', id: 0, args: 7, output: 0, durationMs: -1, status: 'failed' },
    { kind: 'tool', name: secret, args: secret + ' ' + 'a'.repeat(500), output: secret + ' ' + 'b'.repeat(500),
      id: secret, detail: secret, status: secret, durationMs: 'bad' },
    { kind: 'text', text: 'z'.repeat(50000) + secret },
    { kind: 'text', text: false },
  ];
  const parsed = parseMirrorOutput({ output: JSON.stringify({ segments }) });
  const turn = fromSegments(segments);
  assert.equal(parsed?.segments?.length, 20);
  assert.equal(turn.steps.length, 19);
  assert.equal(turn.steps[0].targetLabel, 'item-7');
  assert.equal(turn.steps[17].toolCallId, '0');
  assert.equal(turn.steps[17].argsSummary, '7');
  assert.equal(turn.steps[17].outputSummary, '0');
  assert.equal(turn.steps[17].durationMs, null);
  assert.equal(turn.steps[17].status, 'error');
  assert.equal(turn.steps[18].argsSummary?.length, 400);
  assert.equal(turn.steps[18].outputSummary?.length, 400);
  assert.equal(turn.steps[18].durationMs, null);
  assert.equal(turn.streamedText.length, 12000);
  assert.ok(turn.streamedText.endsWith('<redacted>'));
  assert.ok(!JSON.stringify([parsed, turn]).includes(secret));
});

function snapshot(frame: Record<string, unknown>, at = nowMs) {
  const mirror = parseMirrorOutput({ output: JSON.stringify(frame) });
  assert.ok(mirror);
  return mirrorToProcessTurn({ targetAlias: sample.src, targetTaskId: 'hub-id', mirror, nowMs: at });
}

test('epoch and ISO turn starts stay fixed across successive heartbeats', () => {
  const start = nowMs - 12000;
  for (const turnStartedAt of [start, new Date(start).toISOString()]) {
    for (const at of [nowMs, nowMs + 5000]) {
      const turn = snapshot({ turnStartedAt, ts: new Date(at).toISOString(), active: true }, at);
      assert.equal(turn.startedAtMs, start);
      assert.equal(turn.status, 'running');
      assert.equal(turn.durationMs, null);
      assert.equal(turn.endedAtMs, null);
      assert.equal(turn.headline, '正在思考');
    }
  }
});

test('invalid or absent turn starts fall back to ts and then the local clock', () => {
  for (const turnStartedAt of [undefined, null, {}, true, 'invalid', '123', 1e20]) {
    const frame = { turnStartedAt, ts: sample.ts };
    assert.equal(parseMirrorOutput(JSON.stringify(frame))?.turnStartedAtMs, null);
    assert.equal(snapshot(frame).startedAtMs, nowMs - 1000);
    assert.equal(snapshot({ turnStartedAt }).startedAtMs, nowMs);
  }
});

test('completed turns provide native collapse state, fixed elapsed duration and no spinners', () => {
  const frame = {
    turnStartedAt: nowMs - 12000, ts: new Date(nowMs).toISOString(),
    segments: [
      { kind: 'thinking', text: '进度' },
      { kind: 'tool', name: 'command', args: 'echo test', status: 'running' },
      { kind: 'tool', name: 'read', args: 'file', status: 'failed' },
    ],
  };
  const active = snapshot({ ...frame, active: true });
  assert.equal(active.headline, '正在执行');
  assert.equal(active.steps[1].actionLabel, '正在执行');
  const done = snapshot({ ...frame, active: false });
  assert.equal(done.status, 'completed');
  assert.equal(done.headline, '已思考');
  assert.equal(done.endedAtMs, nowMs);
  assert.equal(done.durationMs, 12000);
  assert.deepEqual(done.steps.map(s => s.status), ['done', 'done', 'error']);
  assert.equal(done.steps[1].actionLabel, '执行');
  assert.equal(snapshot({ active: false, turnStartedAt: nowMs + 1000 }).durationMs, 500);
});

test('native command title unwraps the shell, keeping arguments, output and duration separate', () => {
  for (const args of ["/bin/bash -lc 'echo alpha-one'", 'bash -c "echo alpha-one"']) {
    const turn = fromSegments([{
      kind: 'tool', id: 'c1', name: 'command(completed 41ms): STDOUT_ONLY',
      args, output: 'STDOUT_ONLY', status: 'done', durationMs: 41,
    }]);
    const step = turn.steps[0];
    assert.equal(step.actionLabel, '执行');
    assert.equal(step.targetLabel, 'echo alpha-one');
    assert.equal(step.label, '执行 echo alpha-one');
    assert.ok(!step.label.includes('STDOUT_ONLY'));
    assert.equal(step.argsSummary, args);
    assert.equal(step.outputSummary, 'STDOUT_ONLY');
    assert.equal(step.toolCallId, 'c1');
    assert.equal(step.durationMs, 41);
  }
});

test('action verbs, compact targets and MCP fallback use the official pair of fields', () => {
  for (const [name, verb] of [
    ['bash', '执行'], ['execute', '执行'], ['file_change', '修改'], ['edit', '修改'],
    ['write', '修改'], ['read', '读取'], ['web_search', '搜索'], ['search', '搜索'], ['MCP Tool send_reply', '调用'],
  ]) {
    for (const status of ['running', 'done']) {
      const step = fromSegments([{ kind: 'tool', name, status, args: 'a \n b' }]).steps[0];
      const action = (status === 'running' ? '正在' : '') + verb;
      assert.equal(step.actionLabel, action);
      assert.equal(step.targetLabel, 'a b');
      assert.equal(step.label, action + ' a b');
    }
  }
  const step = fromSegments([{ kind: 'tool', name: 'MCP Tool send_reply', output: 'hidden' }]).steps[0];
  assert.equal(step.label, '调用 MCP Tool send_reply');
  const long = fromSegments([{ kind: 'tool', name: 'read', args: 'a'.repeat(300) }]).steps[0];
  assert.equal(long.targetLabel?.length, 140);
  assert.equal(long.argsSummary?.length, 300);
});

test('relay cleanup retains alternating summaries and uses the newest tools and text', () => {
  const prev = fromSegments([
    { kind: 'thinking', text: '摘要一' },
    { kind: 'tool', id: 'a', name: 'read', status: 'done' },
    { kind: 'thinking', text: '摘要二' },
    { kind: 'tool', id: 'b', name: 'command', status: 'running' },
    { kind: 'text', text: '早期正文' },
  ]);
  const next = fromSegments([
    { kind: 'tool', id: 'a', name: 'read', status: 'done' },
    { kind: 'tool', id: 'b', name: 'command', status: 'done', durationMs: 41, output: '成功' },
    { kind: 'text', text: '最新正文' },
  ], false);
  const merged = mergeLiveTurnPreservingThinking(prev, next);
  assert.deepEqual(merged.steps.map(s => s.kind), ['thinking', 'tool', 'thinking', 'tool']);
  assert.equal(new Set(merged.steps.map(s => s.id)).size, 4);
  assert.deepEqual(merged.steps.filter(s => s.kind === 'thinking').map(s => s.detail), ['摘要一', '摘要二']);
  assert.equal(merged.steps[3].durationMs, 41);
  assert.equal(merged.steps[3].outputSummary, '成功');
  assert.ok(merged.steps.every(s => s.status === 'done'));
  assert.equal(merged.streamedText, '最新正文');
  assert.equal(merged.status, 'completed');
  assert.deepEqual(mergeLiveTurnPreservingThinking(merged, next), merged);
});

test('a different task never inherits text or summaries, first snapshot is returned directly', () => {
  const prev = fromSegments([{ kind: 'thinking', text: '任务甲' }]);
  const next = { ...prev, taskId: 'task-b', steps: [], streamedText: '' };
  assert.equal(mergeLiveTurnPreservingThinking(null, next), next);
  assert.equal(mergeLiveTurnPreservingThinking(prev, next), next);
});

test('empty frame preserves visible text and summaries without mutating either input', () => {
  const prev = fromSegments([{ kind: 'thinking', text: '已显示摘要' }, { kind: 'text', text: '保留正文' }]);
  const next = { ...fromSegments([{ kind: 'text', text: '' }], false), endedAtMs: nowMs + 100 };
  const original = structuredClone({ prev, next });
  const merged = mergeLiveTurnPreservingThinking(prev, next);
  assert.notEqual(merged, next);
  assert.equal(merged.steps[0].detail, '已显示摘要');
  assert.equal(merged.streamedText, '保留正文');
  assert.equal(merged.endedAtMs, next.endedAtMs);
  assert.equal(merged.headline, next.headline);
  assert.deepEqual({ prev, next }, original);
});

test('fresh summary replaces old steps without resurrecting removed tools', () => {
  const prev = fromSegments([{ kind: 'thinking', text: '前' }, '旧工具']);
  const next = fromSegments([{ kind: 'thinking', text: '前后' }, { kind: 'text', text: '' }]);
  const merged = mergeLiveTurnPreservingThinking(prev, next);
  assert.deepEqual(merged.steps, next.steps);
  assert.equal(merged.streamedText, prev.streamedText);
  assert.equal(merged.steps[0].detail, '前后');
});

console.log(passed + ' live-stream checks passed');
