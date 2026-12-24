// #6113 — Guard ios-build.yml run-name/concurrency and modelscope-mirror.yml dispatch-ios dedup
// when main has moved ahead of the release commit.
//   run: bun run src/ios-dispatch-dedup.test.ts
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';

const iosWorkflow = readFileSync(new URL('../.github/workflows/ios-build.yml', import.meta.url), 'utf8').replace(/\r\n?/g, '\n');
const mirrorWorkflow = readFileSync(new URL('../.github/workflows/modelscope-mirror.yml', import.meta.url), 'utf8').replace(/\r\n?/g, '\n');

const SHA_RELEASE = '6a4b1fb900000000000000000000000000000685';
const SHA_MAIN_HEAD = '5dcd8edf00000000000000000000000000001952';
const SHA_NEXT_RELEASE = '9f8e7d6c00000000000000000000000000000686';

// ── 1) ios-build.yml: run-name carries target commit SHA & concurrency never cancels same release ──
assert.match(
  iosWorkflow,
  /^run-name:\s*ios-build \$\{\{\s*inputs\.commit \|\| github\.sha\s*\}\}\s*$/m,
  'ios-build.yml must set run-name with inputs.commit || github.sha so display_title carries the target 40-char commit SHA',
);

const concurrencyBlock = iosWorkflow.match(/^concurrency:\n(?:[ \t]+.*\n)+/m)?.[0] ?? '';
assert.ok(concurrencyBlock.length > 0, 'ios-build.yml must declare a concurrency block');
assert.match(
  concurrencyBlock,
  /group:\s*ios-build-\$\{\{\s*inputs\.commit \|\| github\.sha\s*\}\}/,
  'ios-build.yml concurrency group must be scoped by target commit (inputs.commit || github.sha)',
);
assert.match(
  concurrencyBlock,
  /cancel-in-progress:\s*false/,
  'ios-build.yml must set cancel-in-progress: false so a re-dispatch never cancels an active or approved macos-signing build',
);

// ── 2) modelscope-mirror.yml: dispatch-ios dedup jq filter & explicit commit dispatch ──
const dispatchJobIdx = mirrorWorkflow.indexOf('dispatch-ios:');
assert.ok(dispatchJobIdx >= 0, 'modelscope-mirror.yml must contain dispatch-ios job');
const dispatchSection = mirrorWorkflow.slice(dispatchJobIdx);

assert.match(
  dispatchSection,
  /gh workflow run ios-build\.yml --repo "\$\{\{ github\.repository \}\}" --ref main \\\n\s+-f "commit=\$sha" -f "upload_testflight=true"/,
  'dispatch-ios must keep passing explicit -f "commit=$sha" when dispatching ios-build.yml',
);

// Extract the exact --jq expression from the `already=$(gh api ... --jq "...")` command.
const jqMatch = dispatchSection.match(/already=\$\(gh api "repos\/\$\{\{ github\.repository \}\}\/actions\/workflows\/ios-build\.yml\/runs\?[^"]*" \\\n\s+--jq "((?:\\.|[^"\\])+)"\)/);
assert.ok(jqMatch, 'dispatch-ios must query ios-build.yml workflow_dispatch runs with --jq');

const rawJqTemplate = jqMatch[1]!.replace(/\\"/g, '"');
assert.ok(rawJqTemplate.includes('.display_title'), 'dedup jq must inspect display_title');
assert.ok(rawJqTemplate.includes('.head_sha'), 'dedup jq must keep legacy head_sha fallback');
assert.ok(
  rawJqTemplate.includes('.status != "completed"') && rawJqTemplate.includes('.conclusion == "success"'),
  'dedup jq must only skip active (status != "completed") or succeeded (conclusion == "success") runs',
);

interface WorkflowRunFixture {
  head_sha: string;
  display_title?: string | null;
  status: string;
  conclusion: string | null;
}

// Mirror of the workflow dedup semantics for platforms without jq in PATH.
function jsDedupCount(runs: WorkflowRunFixture[], sha: string): number {
  return runs.filter(run => {
    const title = run.display_title ?? '';
    const matchesTarget = title.includes(sha) || (run.head_sha === sha && !/[0-9a-f]{40}/.test(title));
    const activeOrSucceeded = run.status !== 'completed' || run.conclusion === 'success';
    return matchesTarget && activeOrSucceeded;
  }).length;
}

const jqCheck = spawnSync('jq', ['--version'], { encoding: 'utf8' });
const hasJq = jqCheck.status === 0;

function evalDedupCount(runs: WorkflowRunFixture[], sha: string): number {
  const jsCount = jsDedupCount(runs, sha);
  if (!hasJq) return jsCount;
  const filter = rawJqTemplate.replace(/\$sha/g, sha);
  const res = spawnSync('jq', ['-r', filter], {
    input: JSON.stringify({ workflow_runs: runs }),
    encoding: 'utf8',
  });
  assert.equal(res.status, 0, `jq execution failed for filter ${filter}: ${res.stderr}`);
  const jqCount = Number(res.stdout.trim());
  assert.equal(jqCount, jsCount, `jq result (${jqCount}) diverged from JS expectation (${jsCount}) for filter: ${filter}`);
  return jqCount;
}

// ── 3) Regression scenarios (#6113) ──
// Scenario A: main moved ahead of release commit (head_sha != $sha), active run has display_title with $sha -> SKIP
assert.equal(
  evalDedupCount([
    { head_sha: SHA_MAIN_HEAD, display_title: `ios-build ${SHA_RELEASE}`, status: 'waiting', conclusion: null },
  ], SHA_RELEASE),
  1,
  'waiting (macos-signing approval) run with main HEAD != release commit must dedup via display_title',
);

assert.equal(
  evalDedupCount([
    { head_sha: SHA_MAIN_HEAD, display_title: `ios-build ${SHA_RELEASE}`, status: 'in_progress', conclusion: null },
  ], SHA_RELEASE),
  1,
  'in_progress run with main HEAD != release commit must dedup via display_title',
);

assert.equal(
  evalDedupCount([
    { head_sha: SHA_MAIN_HEAD, display_title: `ios-build ${SHA_RELEASE}`, status: 'completed', conclusion: 'success' },
  ], SHA_RELEASE),
  1,
  'completed success run with main HEAD != release commit must dedup via display_title',
);

// Scenario B: legacy run before run-name existed (display_title = "ios-build", head_sha == $sha) -> SKIP
assert.equal(
  evalDedupCount([
    { head_sha: SHA_RELEASE, display_title: 'ios-build', status: 'completed', conclusion: 'success' },
  ], SHA_RELEASE),
  1,
  'legacy run without commit in display_title must still dedup via head_sha',
);

// Scenario C: previous run failed or was cancelled -> ALLOW re-dispatch (count = 0)
assert.equal(
  evalDedupCount([
    { head_sha: SHA_MAIN_HEAD, display_title: `ios-build ${SHA_RELEASE}`, status: 'completed', conclusion: 'cancelled' },
    { head_sha: SHA_MAIN_HEAD, display_title: `ios-build ${SHA_RELEASE}`, status: 'completed', conclusion: 'failure' },
    { head_sha: SHA_RELEASE, display_title: 'ios-build', status: 'completed', conclusion: 'timed_out' },
  ], SHA_RELEASE),
  0,
  'cancelled, failed, or timed_out previous runs must allow re-dispatch',
);

// Scenario D: new release commit $SHA_NEXT_RELEASE must dispatch even if older release succeeded
// AND even if the older release happened to be dispatched when main HEAD was already $SHA_NEXT_RELEASE!
assert.equal(
  evalDedupCount([
    { head_sha: SHA_NEXT_RELEASE, display_title: `ios-build ${SHA_RELEASE}`, status: 'completed', conclusion: 'success' },
  ], SHA_NEXT_RELEASE),
  0,
  'newer release commit must NOT be blocked by an older release run whose head_sha happened to equal the newer main HEAD',
);

// Scenario E: missing/null display_title does not crash jq and falls back safely
assert.equal(
  evalDedupCount([
    { head_sha: SHA_MAIN_HEAD, display_title: null, status: 'in_progress', conclusion: null },
  ], SHA_RELEASE),
  0,
  'null display_title with non-matching head_sha must safely return 0',
);

console.log(`PASS #6113: ios-build run-name/concurrency and modelscope-mirror dispatch-ios dedup verified (jq=${hasJq ? 'live' : 'js-fallback'})`);
