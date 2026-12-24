import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { RELEASE_BODY_BUDGET, prependReleaseArchive, splitReleaseBody, trimReleaseBody } from '../scripts/release-body-budget.mjs';
import { combinedReleaseBody } from '../scripts/changelog-bundle.mjs';

let passed = 0, total = 0;
function check(name, fn) {
  total++;
  try { fn(); passed++; console.log(`PASS: ${name}`); }
  catch (error) { console.error(`FAIL: ${name}: ${error.message}`); }
}

const indent = '            ';
const workflow = (sections) => [
  'jobs:',
  '  build:',
  '    steps:',
  '      - uses: tauri-apps/tauri-action@v0',
  '        with:',
  '          releaseBody: |-',
  `            ANet 桌面版有 macOS（Apple Silicon）与 Windows（x64）安装包。`,
  '',
  ...sections.map(s => `${indent}What's new in ${s.version}:\n${indent}- ${s.note}\n`),
  '          tagName: desktop-v0.0.1',
  '          releaseName: ANet Desktop',
  '',
].join('\n');

const sections = (count, noteSize = 20) => Array.from({ length: count }, (_, i) => ({
  version: `0.9.${count - i}`,
  note: 'x'.repeat(noteSize),
}));

check('splits preamble from version sections', () => {
  const text = `ANet 桌面版有 macOS（Apple Silicon）与 Windows（x64）安装包。\n\nWhat's new in 0.2.2:\n- b\n\nWhat's new in 0.2.1:\n- a\n`;
  const { preamble, sections: parsed } = splitReleaseBody(text);
  assert.equal(preamble.filter(l => l.trim()).length, 1);
  assert.deepEqual(parsed.map(s => s.version), ["What's new in 0.2.2:", "What's new in 0.2.1:"]);
});

check('a body inside the budget is left untouched', () => {
  const raw = workflow(sections(3));
  const { text, dropped } = trimReleaseBody(raw, RELEASE_BODY_BUDGET);
  assert.deepEqual(dropped, []);
  assert.equal(text, raw);
});

check('an oversized body keeps the newest sections and drops the oldest', () => {
  const raw = workflow(sections(50, 100));
  const { text, dropped } = trimReleaseBody(raw, 2_000);
  assert(dropped.length > 0, 'expected drops');
  assert(dropped[dropped.length - 1] < dropped[0], 'oldest dropped first, in version order');
  const body = /releaseBody: \|-\n([\s\S]*?)\n {10}tagName:/.exec(text)[1]
    .split('\n').map(l => l.trim()).filter(Boolean).join('\n');
  assert(body.length <= 2_000, `body still ${body.length} chars`);
  assert(body.includes("What's new in 0.9.50:"), 'newest version survives');
  assert(!body.includes('What\'s new in 0.9.1:'), 'oldest version is gone');
});

check('sections moved by the budget survive offline in order, for LF and CRLF', () => {
  const raw = workflow(sections(8, 80));
  const header = '# Archive\n\n> Earlier updates\n\n';
  const existing = "What's new in 0.9.0:\n- 初始版本\n";
  for (const eol of ['\n', '\r\n']) {
    const archive = (header + existing).replaceAll('\n', eol);
    const result = trimReleaseBody(raw.replaceAll('\n', eol), 350);
    assert(result.archived.length > 1);
    const next = prependReleaseArchive(archive, result.archived);
    assert(next.startsWith(header.replaceAll('\n', eol)));
    assert(next.endsWith(existing.replaceAll('\n', eol)));
    if (eol === '\r\n') assert(!next.replaceAll(eol, '').includes('\n'));
    assert.equal(combinedReleaseBody(liveBody(result.text), next), combinedReleaseBody(liveBody(raw), archive));
    assert.equal(prependReleaseArchive(next, trimReleaseBody(result.text, 350).archived), next);
    assert.throws(() => prependReleaseArchive(next, result.archived), /Duplicate changelog version/);
    assert.throws(() => prependReleaseArchive(header, result.archived), /No release headings/);
  }
});

check('trimming preserves the preamble and every other workflow key', () => {
  const raw = workflow(sections(50, 100));
  const { text } = trimReleaseBody(raw, 2_000);
  assert(text.includes('ANet 桌面版有 macOS（Apple Silicon）与 Windows（x64）安装包。'));
  assert(text.includes('tagName: desktop-v0.0.1'));
  assert(text.includes('releaseName: ANet Desktop'));
  assert(text.startsWith('jobs:\n  build:\n    steps:'));
  assert(text.endsWith('\n'), 'file keeps its trailing newline');
});

check('a CRLF checkout is trimmed without rewriting its line endings', () => {
  const raw = workflow(sections(50, 100)).replace(/\n/g, '\r\n');
  const { text, dropped } = trimReleaseBody(raw, 2_000);
  assert(dropped.length > 0);
  assert(text.includes('\r\n'), 'CRLF is preserved');
  assert(!/[^\r]\n/.test(text), 'no bare LF introduced into a CRLF file');
  assert(liveBody(text).length <= 2_000);
});

check('trimming stays stable if applied twice', () => {
  const raw = workflow(sections(50, 100));
  const once = trimReleaseBody(raw, 2_000).text;
  const twice = trimReleaseBody(once, 2_000).text;
  assert.equal(twice, once);
});

function liveBody(text) {
  // Windows checkouts are CRLF; the assertions care about content, not line endings.
  const body = /releaseBody: \|-\n([\s\S]*?)\n {10}\S/.exec(text.replace(/\r\n/g, '\n'))[1];
  return body.split('\n').map(l => l.trim()).join('\n').trim();
}

check('the live workflow body fits the budget today', () => {
  const raw = readFileSync('.github/workflows/release-desktop-auto-update.yml', 'utf8');
  const size = liveBody(raw).length;
  assert(size <= RELEASE_BODY_BUDGET,
    `releaseBody is ${size} chars, over the ${RELEASE_BODY_BUDGET} budget — run the trim before shipping`);
  assert(size < 125_000, 'GitHub rejects a release body over 125k chars');
});

check('the trim brings any oversized body back inside the budget', () => {
  const raw = readFileSync('.github/workflows/release-desktop-auto-update.yml', 'utf8');
  const { text } = trimReleaseBody(raw);
  assert(liveBody(text).length <= RELEASE_BODY_BUDGET);
});

console.log(`${passed}/${total} passed`);
process.exit(passed === total ? 0 : 1);
