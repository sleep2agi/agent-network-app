// Regression guard: ensure `npm run typecheck` and CI web export steps run with >= 4096 MiB
// V8 old-space heap limit across macOS/Linux/Windows so release builds never hit exit 134 OOM.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

let pass = 0;
let total = 0;
const ck = (name: string, ok: boolean, extra = '') => {
  total++;
  if (ok) {
    pass++;
    console.log(`  ✓ ${name}`);
  } else {
    console.log(`  ✗ ${name}${extra ? ` (${extra})` : ''}`);
  }
};

const ROOT = join(import.meta.dir, '..');
const read = (rel: string) => readFileSync(join(ROOT, rel), 'utf8').replace(/\r\n?/g, '\n');

const pkg = JSON.parse(read('package.json')) as { scripts?: Record<string, string> };
const typecheckScript = pkg.scripts?.typecheck ?? '';

const heapMatch = typecheckScript.match(/--max-old-space-size=(\d+)/);
const heapMb = heapMatch ? Number(heapMatch[1]) : 0;

ck(
  'package.json scripts.typecheck sets --max-old-space-size >= 4096 via cross-platform node CLI',
  /^node\s+--max-old-space-size=\d+\s+\.\/node_modules\/typescript\/bin\/tsc\s+--noEmit\s+-p\s+tsconfig\.build\.json$/.test(typecheckScript)
    && heapMb >= 4096,
  typecheckScript,
);
ck(
  'package.json scripts.typecheck avoids POSIX-only inline env syntax and third-party wrappers',
  !/^\s*NODE_OPTIONS=/.test(typecheckScript) && !typecheckScript.includes('cross-env'),
);

function countStepsWithHeapEnv(workflowRel: string, commandPattern: RegExp): { total: number; guarded: number } {
  const src = read(workflowRel);
  const lines = src.split('\n');
  let found = 0;
  let guarded = 0;
  for (let i = 0; i < lines.length; i++) {
    if (!commandPattern.test(lines[i])) continue;
    found++;
    // Scan the same YAML step block (upward to step `- ` header and downward before next `- ` step).
    let start = i;
    while (start > 0 && !/^\s+-\s+/.test(lines[start])) start--;
    let end = i + 1;
    while (end < lines.length && !/^\s+-\s+/.test(lines[end]) && !/^\s{2}[a-zA-Z0-9_-]+:\s*$/.test(lines[end])) end++;
    const stepBlock = lines.slice(start, end).join('\n');
    const m = stepBlock.match(/NODE_OPTIONS:\s*['"]?[^'"\n]*--max-old-space-size=(\d+)/);
    if (m && Number(m[1]) >= 4096) guarded++;
  }
  return { total: found, guarded };
}

const checks: Array<{ file: string; label: string; re: RegExp; expected: number }> = [
  { file: '.github/workflows/release-desktop-auto-update.yml', label: 'release-desktop typecheck', re: /^\s*(?:-\s+)?run:\s*npm run typecheck\b/, expected: 1 },
  { file: '.github/workflows/release-desktop-auto-update.yml', label: 'release-desktop expo export', re: /^\s*(?:-\s+)?run:\s*npx expo export -p web\b/, expected: 1 },
  { file: '.github/workflows/unit-tests.yml', label: 'unit-tests typecheck (ubuntu + windows)', re: /^\s*(?:-\s+)?run:\s*npm run typecheck\b/, expected: 2 },
  { file: '.github/workflows/desktop-tauri.yml', label: 'desktop-tauri typecheck (mac + windows)', re: /^\s*(?:-\s+)?run:\s*npm run typecheck\b/, expected: 2 },
  { file: '.github/workflows/desktop-tauri.yml', label: 'desktop-tauri expo export (mac + windows)', re: /^\s*(?:-\s+)?run:\s*npx expo export -p web\b/, expected: 2 },
  { file: '.github/workflows/release-macos.yml', label: 'release-macos expo export', re: /^\s*(?:-\s+)?run:\s*npx expo export -p web\b/, expected: 1 },
];

for (const c of checks) {
  const res = countStepsWithHeapEnv(c.file, c.re);
  ck(
    `${c.label} has NODE_OPTIONS --max-old-space-size>=4096 (${res.guarded}/${res.total})`,
    res.total === c.expected && res.guarded === c.expected,
    `expected ${c.expected}, got ${res.guarded}/${res.total}`,
  );
}

console.log(`\nci-typecheck-heap: ${pass}/${total} passed`);
if (pass !== total) process.exit(1);
