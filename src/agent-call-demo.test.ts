import { strict as assert } from 'node:assert';
import { callStep, callView, initialCall, type DemoState } from './agent-call-demo';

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
