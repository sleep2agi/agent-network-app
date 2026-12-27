import assert from 'node:assert/strict';
import { scrollFeed, updateFeed } from './studio-feed-anchor';

const row = (i: number) => ({ id: `event-${i}`, rawAt: new Date(1700000000000 + i * 1000).toISOString() });
const page = (head: number) => Array.from({ length: 40 }, (_, i) => row(head - i));
const rows = page(40);
assert.equal(scrollFeed(null, rows, -12), null);
assert.equal(scrollFeed(null, rows, 12), null);
assert.equal(scrollFeed(null, [], 180), null);
assert.equal(updateFeed(null, page(41)), null);

const reading = scrollFeed(null, rows, 180)!;
assert.equal(scrollFeed(reading, page(41), 200), reading);
assert.equal(updateFeed(reading, [...rows].reverse()), reading);
assert.equal(updateFeed(reading, [row(0), ...rows]), reading);
assert.equal(updateFeed(reading, [{ ...row(40), id: 'same-second' }, ...rows])?.unread, 1);
const first = updateFeed(reading, page(42))!;
assert.equal(first.unread, 2);
assert.equal(first.rows, rows);
assert.equal(updateFeed(first, page(42)), first);
assert.equal(updateFeed(first, [row(43), row(43), ...rows])?.unread, 3);
const second = updateFeed(first, page(45))!;
assert.equal(second.unread, 5);
assert.equal(second.rows[39].id, 'event-1');
assert.equal(updateFeed(second, page(85))?.unread, 45);
assert.equal(updateFeed(second, []), null);
assert.equal(scrollFeed(second, page(45), 0), null);
assert.equal(scrollFeed(null, page(45), 30)?.unread, 0);
console.log('studio-feed-anchor: passed');
