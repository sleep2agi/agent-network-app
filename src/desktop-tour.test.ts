import assert from 'node:assert/strict';
import { offerDesktopTour, TOUR_KEY, tourCorner, tourPlan, tourSelector, tourText, type TourStep } from './desktop-tour';

const entries = new Map<string, string>();
const storage = {
  getItem: (key: string) => entries.get(key) ?? null,
  setItem: (key: string, value: string) => { entries.set(key, value); },
};
assert.equal(offerDesktopTour(true, storage), true);
assert.equal(offerDesktopTour(true, storage), false, 'skip and completion both stay dismissed');
assert.deepEqual([...entries], [[TOUR_KEY, 'seen']]);
entries.clear();
assert.equal(offerDesktopTour(false, storage), false, 'existing users get manual replay only');
assert.equal(offerDesktopTour(true, storage), false, 'do not prompt an existing user on later login');
entries.clear();
assert.equal(offerDesktopTour(true, { ...storage, setItem() { throw Error('denied'); } }), false);

function plan(page: string, ...ids: TourStep[]) {
  const steps = tourPlan(page, id => ids.includes(id));
  assert(steps.length <= 5);
  assert.equal(new Set(steps).size, steps.length);
  for (const id of steps) {
    assert(ids.includes(id) && tourSelector(id).startsWith('[data-testid'));
    assert.match(tourText(id, false).body, /[\u4e00-\u9fff]/);
    assert.doesNotMatch(tourText(id, true).body, /[\u4e00-\u9fff]/);
  }
  return steps;
}

assert.deepEqual(plan('agents', 'agents', 'create', 'example', 'add', 'tasks', 'settings'), ['agents', 'create', 'example', 'tasks', 'settings']);
assert.deepEqual(plan('agents', 'agents', 'invite', 'example', 'settings'), ['agents', 'invite', 'example', 'settings']);
assert.deepEqual(plan('agents', 'agents', 'find', 'tabs', 'add', 'tasks', 'open', 'settings'), ['agents', 'find', 'tabs', 'add', 'open']);
assert.deepEqual(plan('chat', 'model', 'write', 'file', 'send', 'tasks'), ['model', 'write', 'file', 'send', 'tasks']);
assert.deepEqual(plan('chat', 'write', 'file', 'send', 'agents'), ['write', 'file', 'send', 'agents']);
assert.deepEqual(plan('picker', 'repair', 'failure', 'offline', 'host', 'agents'), ['failure', 'repair', 'offline', 'agents']);
assert.deepEqual(plan('picker', 'host', 'runtime', 'agents'), ['host', 'runtime', 'agents']);
assert.deepEqual(plan('quickCreate', 'tool', 'computer', 'name', 'confirm'), ['computer', 'tool', 'name', 'confirm']);
assert.deepEqual(plan('settings', 'agents', 'settings'), ['agents', 'settings']);
assert.deepEqual(plan('chat'), []);

const corner = (left: number, top: number) => tourCorner({ left, top, width: 110, height: 42 }, 920, 610, 388, 267);
assert.deepEqual(corner(225, 535), { top: false, left: false });
assert.deepEqual(corner(760, 535), { top: true, left: false });
assert.deepEqual(tourCorner({ left: 650, top: 245, width: 75, height: 92 }, 920, 570, 388, 267), { top: false, left: true });
console.log('desktop tour OK');
