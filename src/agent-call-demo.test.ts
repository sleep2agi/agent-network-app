import { strict as assert } from 'node:assert';
import { callEntryLayout, callStep, callView, initialCall, type DemoState } from './agent-call-demo';

assert.deepEqual(callEntryLayout(false, false, 390, 12, 98), { labeled: false, button: 0, remaining: 390 });
assert.deepEqual(callEntryLayout(true, false, 920, 12, 98), { labeled: true, button: 98, remaining: 810 });
assert.deepEqual(callEntryLayout(true, true, 920, 12, 98), { labeled: false, button: 36, remaining: 872 });
assert.deepEqual(callEntryLayout(true, false, 420, 12, 98), { labeled: false, button: 36, remaining: 372 });
assert.equal(callEntryLayout(true, false, 860, 12, 128).labeled, false);
const advance = (s: DemoState) => callStep(s, { elapsed: s.phase });
assert.equal(callStep(initialCall, 'talk'), initialCall);
const listening = advance(initialCall);
assert.equal(listening.phase, 'listening');
const muted = callStep(listening, 'mute');
assert.equal(callView(muted).status, 'muted');
assert.equal(callStep(muted, 'talk'), muted);
assert.deepEqual(callStep(muted, 'mute'), listening);

const asking = callStep(listening, 'talk');
assert.equal(callView(asking).caption, 'question');
assert.equal(callStep(asking, 'talk'), asking);
assert.deepEqual(callStep(asking, 'mute'), muted);
assert.equal(callStep(muted, { elapsed: 'asking' }), muted);

const thinking = advance(asking);
assert.equal(thinking.phase, 'thinking');
const speaking = advance(thinking);
assert.equal(callView(speaking).caption, 'answer');
assert.equal(callStep(speaking, 'mute').phase, 'speaking');
assert.equal(callView(advance(callStep(speaking, 'mute'))).status, 'muted');
for (const s of [thinking, speaking]) {
  assert.equal(callView(s).action, 'interrupt');
  const next = callStep(s, 'talk');
  assert.equal(callView(next).caption, 'nextQuestion');
  assert.equal(callStep(next, { elapsed: s.phase }), next);
  assert.equal(callView(advance(advance(next))).caption, 'nextAnswer');
}
const again = advance(speaking);
assert.equal(callView(again).action, 'followUp');
assert.deepEqual(callStep(again, 'talk'), callStep(speaking, 'talk'));
assert.deepEqual(advance(advance(advance(callStep(again, 'talk')))), listening);
console.log('Call demo passed: simulated turn, mute, interruption, late callbacks and follow-up');
