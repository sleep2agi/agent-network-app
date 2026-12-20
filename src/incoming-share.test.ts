import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { appendSharedText, fitsDraft, openShareInbox, type ShareItem, type ShareSource } from './incoming-share';
import type { PickedImage } from './attach';

const file: PickedImage = { uri: 'file:///cache/one/0.pdf', fileName: '合同.pdf', mimeType: 'application/pdf' };
const image: PickedImage = { uri: 'file:///cache/one/1.jpg', fileName: '1.jpg', mimeType: 'image/jpeg' };
const pair = [file, { ...file, uri: 'file:///cache/one/2.pdf' }];
const payload = { files: pair, text: '请核对' };

async function run() {
  const { android } = JSON.parse(readFileSync(new URL('../app.json', import.meta.url), 'utf8')).expo;
  for (const action of ['SEND', 'SEND_MULTIPLE']) {
    const filters = android.intentFilters.filter((f: { action: string }) => f.action === action);
    assert.equal(filters.length, 1);
    assert.deepEqual(filters[0].category, ['DEFAULT']);
    assert.deepEqual(filters[0].data, [{ mimeType: '*/*' }]);
  }

  let next = 'cold';
  const removed: string[] = [];
  const views: Array<ShareItem | null> = [];
  type Payload = Awaited<ReturnType<ShareSource['takeAsync']>>;
  let resolve!: (data: Payload) => void;
  const source: ShareSource = {
    pendingId: () => next || null,
    async takeAsync(id) {
      assert.equal(id, next);
      next = '';
      if (id.startsWith('wait')) return new Promise<Payload>(r => { resolve = r; });
      if (id === 'bad') throw Error('do not show raw provider URI');
      if (id === 'large') return { error: 'size' };
      if (id === 'ten') return { files: Array(10).fill(image), text: '' };
      if (id === 'text') return { text: 'https://example.invalid', files: [] };
      return payload;
    },
    async discardAsync(id) { removed.push(id); },
  };
  const inbox = openShareInbox(source, v => views.push(v));
  await inbox.receive();
  assert.deepEqual(views.at(-1), { id: 'cold', ...payload });
  await inbox.receive();
  assert.equal(views.length, 2);
  assert.equal(inbox.claim('another'), null);
  assert.deepEqual(inbox.claim('cold')?.files, pair);
  assert.equal(inbox.claim('cold'), null);
  assert.deepEqual(removed, []);
  next = 'warm';
  await inbox.receive();
  inbox.cancel('warm');
  assert.equal(inbox.claim('warm'), null);
  assert.deepEqual(removed, ['warm']);

  next = 'wait-1';
  const slow = inbox.receive();
  next = 'text';
  await inbox.receive();
  resolve(payload);
  await slow;
  assert.equal(removed.at(-1), 'wait-1');
  assert.equal(inbox.claim('text')?.text, 'https://example.invalid');
  for (const [id, error] of [['bad', 'read'], ['large', 'size'], ['ten', 'images']]) {
    next = id;
    await inbox.receive();
    assert.deepEqual(views.at(-1), { id, error });
    assert.equal(inbox.claim(id), null);
  }
  assert.equal(removed.at(-1), 'ten');

  next = 'wait-cancel';
  const cancel = inbox.receive();
  inbox.cancel('wait-cancel');
  resolve(payload);
  await cancel;
  assert.equal(views.at(-1), null);
  assert.equal(removed.at(-1), 'wait-cancel');

  next = 'wait-logout';
  const account = inbox.receive();
  const before = views.length;
  inbox.close();
  resolve(payload);
  await account;
  assert.equal(views.length, before);
  assert.equal(inbox.claim('wait-logout'), null);
  assert.equal(removed.at(-1), 'wait-logout');

  assert.equal(appendSharedText('未发送的草稿', payload.text), '未发送的草稿\n请核对');
  assert.equal(appendSharedText('a\n', 'b'), 'a\nb');
  assert.equal(appendSharedText('a', ''), 'a');
  assert.equal(fitsDraft(Array(18).fill(file), pair), true);
  assert.equal(fitsDraft(Array(19).fill(file), pair), false);
  assert.equal(fitsDraft(Array(9).fill(image), [image]), false);
  console.log('incoming share: cold, warm, same-name, once, cancel, replace, sign-out, errors and draft limits OK');
}
void run().catch(error => { console.error(error); process.exitCode = 1; });
